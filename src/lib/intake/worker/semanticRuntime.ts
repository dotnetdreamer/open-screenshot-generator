// The matching model itself, loaded by the worker only when a match is asked
// for: onnxruntime-web (the build the background remover uses), the model's
// tokenizer, and EmbeddingGemma 2's processing written out here.
//
// Bundled apart from the worker (scripts/build-template-matching.mjs), so a
// download never loads the runtime, and a window that never matches never
// fetches it.
//
// The processing follows Transformers.js 4.3.2's EmbeddingGemma2Processor and
// EmbeddingGemma2Model.forward. Measured in November 2026 on the export's own
// examples: the text scores are the model card's to three decimals, and the
// card's image scores are within 0.002 (the card resizes on a canvas; this
// resizes with Pillow's bicubic filter, which the model was trained with, and
// which gives the same pixels in every browser).

import * as ort from 'onnxruntime-web/webgpu';
import { Tokenizer } from '@huggingface/tokenizers';
import { readStoredFile } from '../semanticStore';
import { TEXT_FILES, VISION_FILES, type SemanticModelFile } from '../semanticModel';

/** The model's word width inside the text model, which empty media inputs need. */
const HIDDEN = 512;
/** The vision encoder reads 16 pixel squares and pools them three by three. */
const PATCH = 16;
const POOL = 3;
// BigInt() rather than literals: the project's TypeScript target predates them.
const ZERO = BigInt(0);
const ONE = BigInt(1);
const PADDED = BigInt(-1);

export class NoGpuError extends Error {
  constructor() {
    super("This browser can't run the model. It needs WebGPU");
    this.name = 'NoGpuError';
  }
}

export interface ImageInput {
  /** A data URL or a same-origin URL of the picture. */
  src: string;
}

export interface SemanticRuntime {
  embedTexts(texts: string[]): Promise<Float32Array[]>;
  embedImage(image: ImageInput, softTokens: number): Promise<Float32Array>;
  dispose(): Promise<void>;
}

function fileOf(files: SemanticModelFile[], path: string): SemanticModelFile {
  const found = files.find((f) => f.path === path);
  if (!found) throw new Error(`The model has no file ${path}`);
  return found;
}

async function jsonOf(path: string): Promise<unknown> {
  const bytes = await readStoredFile(fileOf(TEXT_FILES, path));
  return JSON.parse(new TextDecoder().decode(bytes));
}

async function session(files: SemanticModelFile[], name: string): Promise<ort.InferenceSession> {
  const graph = await readStoredFile(fileOf(files, `onnx/${name}_q4.onnx`));
  let data: Uint8Array | null = await readStoredFile(fileOf(files, `onnx/${name}_q4.onnx_data`));
  try {
    return await ort.InferenceSession.create(graph, {
      executionProviders: ['webgpu'],
      externalData: [{ path: `${name}_q4.onnx_data`, data }],
      graphOptimizationLevel: 'all',
      logSeverityLevel: 3,
    });
  } finally {
    // The runtime has its own copy now; this one can go.
    data = null;
  }
}

async function gpuAdapter(): Promise<boolean> {
  const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<unknown> } }).gpu;
  if (!gpu) return false;
  try {
    return !!(await gpu.requestAdapter());
  } catch {
    return false;
  }
}

// --- images ---------------------------------------------------------------------------

/** The size the processor resizes to: as many 48 pixel steps as the budget allows, keeping the shape. */
export function targetSize(height: number, width: number, maxPatches: number): [number, number] {
  const factor = Math.sqrt((maxPatches * PATCH * PATCH) / (height * width));
  const side = POOL * PATCH;
  let h = Math.floor((factor * height) / side) * side;
  let w = Math.floor((factor * width) / side) * side;
  const maxSide = Math.floor(maxPatches / POOL ** 2) * side;
  if (h === 0 && w === 0) throw new Error('The picture is too small to read');
  if (h === 0) {
    h = side;
    w = Math.min(Math.floor(width / height) * side, maxSide);
  } else if (w === 0) {
    w = side;
    h = Math.min(Math.floor(height / width) * side, maxSide);
  }
  return [h, w];
}

/** Pillow's bicubic kernel (a = -0.5). */
function cubic(x: number): number {
  const a = -0.5;
  const t = Math.abs(x);
  if (t < 1) return ((a + 2) * t - (a + 3)) * t * t + 1;
  if (t < 2) return (((t - 5) * t + 8) * t - 4) * a;
  return 0;
}

function weights(inSize: number, outSize: number) {
  const scale = inSize / outSize;
  const filterScale = Math.max(scale, 1);
  const support = 2 * filterScale;
  const size = Math.ceil(support) * 2 + 1;
  const kernel = new Float64Array(outSize * size);
  const start = new Int32Array(outSize);
  const count = new Int32Array(outSize);
  for (let o = 0; o < outSize; o++) {
    const center = (o + 0.5) * scale;
    const lo = Math.max(0, Math.floor(center - support + 0.5));
    const n = Math.min(inSize, Math.floor(center + support + 0.5)) - lo;
    let sum = 0;
    for (let k = 0; k < n; k++) {
      const w = cubic((k + lo - center + 0.5) / filterScale);
      kernel[o * size + k] = w;
      sum += w;
    }
    if (sum !== 0) for (let k = 0; k < n; k++) kernel[o * size + k] /= sum;
    start[o] = lo;
    count[o] = n;
  }
  return { kernel, size, start, count };
}

const toByte = (v: number) => (v <= 0 ? 0 : v >= 255 ? 255 : Math.round(v));

/**
 * Resizes RGBA to RGB the way Pillow's antialiased bicubic does: across, then
 * down, rounding to bytes in between. Plain arithmetic, so every browser gives
 * the same pixels, which a canvas resize does not.
 */
export function resizeRgb(rgba: Uint8ClampedArray, width: number, height: number, toWidth: number, toHeight: number): Uint8ClampedArray {
  const across = weights(width, toWidth);
  const mid = new Uint8ClampedArray(height * toWidth * 3);
  for (let y = 0; y < height; y++) {
    const row = y * width * 4;
    for (let x = 0; x < toWidth; x++) {
      const base = x * across.size;
      const lo = across.start[x];
      let r = 0;
      let g = 0;
      let b = 0;
      for (let k = 0; k < across.count[x]; k++) {
        const w = across.kernel[base + k];
        const p = row + (lo + k) * 4;
        r += rgba[p] * w;
        g += rgba[p + 1] * w;
        b += rgba[p + 2] * w;
      }
      const o = (y * toWidth + x) * 3;
      mid[o] = toByte(r);
      mid[o + 1] = toByte(g);
      mid[o + 2] = toByte(b);
    }
  }
  const down = weights(height, toHeight);
  const out = new Uint8ClampedArray(toHeight * toWidth * 3);
  for (let y = 0; y < toHeight; y++) {
    const base = y * down.size;
    const lo = down.start[y];
    for (let x = 0; x < toWidth; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      for (let k = 0; k < down.count[y]; k++) {
        const w = down.kernel[base + k];
        const p = ((lo + k) * toWidth + x) * 3;
        r += mid[p] * w;
        g += mid[p + 1] * w;
        b += mid[p + 2] * w;
      }
      const o = (y * toWidth + x) * 3;
      out[o] = toByte(r);
      out[o + 1] = toByte(g);
      out[o + 2] = toByte(b);
    }
  }
  return out;
}

/** 16 pixel squares in reading order, scaled to 0 to 1, padded to the budget; positions are -1 where padded. */
export function patchify(rgb: Uint8ClampedArray, height: number, width: number, maxPatches: number) {
  const rows = Math.floor(height / PATCH);
  const cols = Math.floor(width / PATCH);
  const dim = PATCH * PATCH * 3;
  const patches = new Float32Array(maxPatches * dim);
  const positions = new BigInt64Array(maxPatches * 2).fill(PADDED);
  let o = 0;
  for (let a = 0; a < rows; a++) {
    for (let b = 0; b < cols; b++) {
      for (let dy = 0; dy < PATCH; dy++) {
        const row = (a * PATCH + dy) * width * 3 + b * PATCH * 3;
        for (let dx = 0; dx < PATCH; dx++) {
          const src = row + dx * 3;
          patches[o++] = rgb[src] / 255;
          patches[o++] = rgb[src + 1] / 255;
          patches[o++] = rgb[src + 2] / 255;
        }
      }
    }
  }
  let q = 0;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      positions[q++] = BigInt(c);
      positions[q++] = BigInt(r);
    }
  }
  return { patches, positions, softTokens: Math.floor((rows * cols) / POOL ** 2) };
}

async function pixelsOf(src: string): Promise<{ rgba: Uint8ClampedArray; width: number; height: number }> {
  const blob = await (await fetch(src)).blob();
  // No colour conversion: the same bytes in every browser, as Pillow reads them.
  const bitmap = await createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  try {
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) throw new Error('This browser could not read the picture');
    context.drawImage(bitmap, 0, 0);
    return { rgba: context.getImageData(0, 0, bitmap.width, bitmap.height).data, width: bitmap.width, height: bitmap.height };
  } finally {
    bitmap.close();
  }
}

// --- the model ------------------------------------------------------------------------

export async function createRuntime(ortBase: string): Promise<SemanticRuntime> {
  if (!(await gpuAdapter())) throw new NoGpuError();
  ort.env.wasm.wasmPaths = ortBase;
  // Threads need a cross-origin isolated page, which the editor is not.
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.proxy = false;
  ort.env.logLevel = 'error';

  const config = (await jsonOf('tokenizer_config.json')) as Record<string, unknown>;
  const tokenizer = new Tokenizer(await jsonOf('tokenizer.json') as object, config);
  const padId = tokenizer.token_to_id(String(config.pad_token));
  const boi = String(config.boi_token);
  const imageToken = String(config.image_token);
  const eoi = String(config.eoi_token);
  if (typeof padId !== 'number') throw new Error('The model files do not match what the app expects');

  let text: ort.InferenceSession | null = await session(TEXT_FILES, 'model');
  let vision: ort.InferenceSession | null = null;
  // One request at a time: the sessions are not safe to run twice at once.
  let queue: Promise<unknown> = Promise.resolve();
  const inTurn = <T>(work: () => Promise<T>): Promise<T> => {
    const next = queue.then(work, work);
    queue = next.catch(() => undefined);
    return next;
  };

  function encode(texts: string[]) {
    const rows = texts.map((t) => tokenizer.encode(t, { add_special_tokens: true }).ids);
    const width = Math.max(...rows.map((r) => r.length));
    const ids = new BigInt64Array(texts.length * width);
    const mask = new BigInt64Array(texts.length * width);
    rows.forEach((row, i) => {
      for (let j = 0; j < width; j++) {
        ids[i * width + j] = BigInt(j < row.length ? row[j] : padId!);
        mask[i * width + j] = j < row.length ? ONE : ZERO;
      }
    });
    return {
      input_ids: new ort.Tensor('int64', ids, [texts.length, width]),
      attention_mask: new ort.Tensor('int64', mask, [texts.length, width]),
    };
  }

  const empty = () => new ort.Tensor('float32', new Float32Array(0), [0, HIDDEN]);

  async function runText(texts: string[], imageFeatures: ort.Tensor | null): Promise<Float32Array[]> {
    if (!text) throw new Error('The model was closed');
    const feeds: Record<string, ort.Tensor> = encode(texts);
    const media: Record<string, ort.Tensor> = { image_features: imageFeatures ?? empty(), video_features: empty(), audio_features: empty() };
    for (const name of text.inputNames) if (media[name]) feeds[name] = media[name];
    const out = await text.run(feeds);
    try {
      const embedding = out.sentence_embedding;
      const [n, d] = embedding.dims as number[];
      const data = (await embedding.getData()) as Float32Array;
      const vectors: Float32Array[] = [];
      for (let i = 0; i < n; i++) vectors.push(data.slice(i * d, (i + 1) * d));
      return vectors;
    } finally {
      for (const tensor of Object.values(out)) tensor.dispose();
    }
  }

  return {
    embedTexts: (texts) => inTurn(() => runText(texts, null)),
    embedImage: (image, softTokens) =>
      inTurn(async () => {
        vision ??= await session(VISION_FILES, 'vision_encoder');
        const { rgba, width, height } = await pixelsOf(image.src);
        const maxPatches = softTokens * POOL ** 2;
        const [h, w] = targetSize(height, width, maxPatches);
        const { patches, positions, softTokens: used } = patchify(resizeRgb(rgba, width, height, w, h), h, w, maxPatches);
        const out = await vision.run({
          pixel_values: new ort.Tensor('float32', patches, [1, maxPatches, PATCH * PATCH * 3]),
          pixel_position_ids: new ort.Tensor('int64', positions, [1, maxPatches, 2]),
        });
        try {
          const [vector] = await runText([boi + imageToken.repeat(used) + eoi], out.image_features);
          return vector;
        } finally {
          for (const tensor of Object.values(out)) tensor.dispose();
        }
      }),
    dispose: () =>
      inTurn(async () => {
        await text?.release().catch(() => undefined);
        await vision?.release().catch(() => undefined);
        text = null;
        vision = null;
      }),
  };
}
