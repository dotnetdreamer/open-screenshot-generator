// The on-device model behind Quick start's optional matching: which files it
// is, where they come from, and what a download costs.
//
// EmbeddingGemma 2 (Google DeepMind, Apache 2.0, see THIRD-PARTY-ASSETS.md),
// as the 4-bit ONNX export onnx-community published for browsers. Every file
// is pinned to one commit of that repository and to its SHA-256, and a file
// that does not match is refused rather than run. The export's commit and the
// official checkpoint's commit are recorded apart: the export does not say
// which checkpoint commit it was made from.
//
// The 4-bit export runs on WebGPU only. Its text model reads its word table
// with GatherBlockQuantized, which onnxruntime-web's WebAssembly backend does
// not have (measured with 1.31.1 and with the 1.31.0 build Transformers.js
// 4.3.2 pins, November 2026), so a computer without a working GPU adapter
// keeps the ordinary matching.
//
// Nothing here imports anything: the worker, the page and the generator all
// read it.

export const SEMANTIC_MODEL = {
  /** The checkpoint the export says it was made from. */
  model: 'google/embeddinggemma-2',
  modelRevision: 'f9972ac22e696a105c482202646979e33e4b5a1e',
  export: 'onnx-community/embeddinggemma-2-ONNX',
  exportRevision: 'daa72c51243991dfcaf9f9137d2c573d8f7790c0',
  dtype: 'q4',
  /** The width of the model's own output, before any truncation. */
  nativeDims: 768,
} as const;

export interface SemanticModelFile {
  /** Path inside the export's repository. */
  path: string;
  bytes: number;
  sha256: string;
}

const file = (path: string, bytes: number, sha256: string): SemanticModelFile => ({ path, bytes, sha256 });

/** What reading text needs: the tokenizer and the text model. */
export const TEXT_FILES: SemanticModelFile[] = [
  file('tokenizer.json', 32170510, '4d777ef5bdc1aa36227abdfb77c3e49e7b9c892d16e1b6bda41c393504828be4'),
  file('tokenizer_config.json', 1599, '17bd5d6e9364ca49a534e1502076593317c298d4a663623091ed45388f004874'),
  file('onnx/model_q4.onnx', 490742, 'f9eeba97acddf139b8ee2ddf04bc30dceafa88de93fadf74d7644e0d61a477a9'),
  file('onnx/model_q4.onnx_data', 174028800, 'c3975f2d1ab7a1878ae31a7d7a9b7804a827aff3800b60dfceafce21cac3df49'),
];

/** What reading screenshots adds: the vision encoder. */
export const VISION_FILES: SemanticModelFile[] = [
  file('onnx/vision_encoder_q4.onnx', 159400, '7ea284226d4938f0ad921ab091f1d80a9ca699aa802984ef5cd5eec4f4761d96'),
  file('onnx/vision_encoder_q4.onnx_data', 108957696, '0a9d6c927334f152a33dd90874f65d6ea5228999abe6a450d3f7813677fa704c'),
];

export function fileUrl(path: string): string {
  return `https://huggingface.co/${SEMANTIC_MODEL.export}/resolve/${SEMANTIC_MODEL.exportRevision}/${path}`;
}

export function totalBytes(files: SemanticModelFile[]): number {
  return files.reduce((sum, f) => sum + f.bytes, 0);
}
