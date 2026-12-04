import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import { runInNewContext } from 'node:vm';
import type { build as Esbuild } from 'esbuild';
import type { WorkerRequest } from '@/lib/cutout/worker/protocol';

const { build } = createRequire(path.join(process.cwd(), 'package.json'))('esbuild') as { build: typeof Esbuild };

// Run the real engine with a worker and storage controlled by each test.
const engineSource = build({
  entryPoints: ['src/lib/cutout/engine.ts'],
  absWorkingDir: process.cwd(),
  bundle: true,
  format: 'cjs',
  platform: 'node',
  write: false,
  alias: { '@': path.join(process.cwd(), 'src') },
  plugins: [{
    name: 'cutout-test-io',
    setup(builder) {
      builder.onResolve({ filter: /^\.\/modelStore$/ }, () => ({ path: 'store', namespace: 'cutout-test' }));
      builder.onResolve({ filter: /^\.\/vision$/ }, () => ({ path: 'vision', namespace: 'cutout-test' }));
      builder.onLoad({ filter: /.*/, namespace: 'cutout-test' }, ({ path: name }) => ({
        contents: name === 'store'
          ? "export const PIECE_MISSING = 'Part of the download is missing. Download it again'; export async function hasModel() { return globalThis.testState.cached; } export async function storedModels() { return []; } export async function deleteModel() { globalThis.testState.cached = false; globalThis.testState.deleted = (globalThis.testState.deleted ?? 0) + 1; }"
          : 'export const VISION_SIDE = 2048; export async function visionAvailable() { return globalThis.testState.vision; } export async function visionMask() { return { mask: new Uint8Array([255]), width: 1, height: 1 }; }',
        loader: 'js',
      }));
    },
  }],
}).then((result) => result.outputFiles![0].text);

async function engine(
  options: {
    cached?: boolean;
    flat?: boolean;
    simd?: boolean;
    vision?: boolean;
    holdDownload?: boolean;
    /** WebGPU with half precision, so the 1024 model is the one used. */
    gpu?: boolean;
    /** Where the model's mask says nothing: on the GPU only, or on both. */
    unsureOn?: 'webgpu' | 'all';
    /** navigator.userAgent: Apple's WebKit never runs the model (onnxRunsHere). */
    userAgent?: string;
    /** The desktop app, as isTauri() sees it. */
    desktop?: boolean;
    /** Engines whose mask keeps nothing: Vision finding no subject, say. */
    nothingFrom?: Array<'vision' | 'model' | 'color'>;
    /** The picture is see-through already, at this alpha: the worker hands back its own transparency. */
    existing?: number;
    /** Its transparency in full, for a picture bigger than one pixel. */
    existingMask?: { alpha: Uint8Array; width: number; height: number };
    /** What the Vision and model masks hold, 0 to 255. */
    maskValue?: number;
    /** The colour cut's mask in full, for a picture bigger than one pixel. */
    colorMask?: { mask: Uint8Array; width: number; height: number };
    /** Vision's and the model's masks in full, for a picture bigger than one pixel. */
    subjectMask?: { mask: Uint8Array; width: number; height: number };
    /** The model's record says whole and a piece of it is gone, until it's downloaded again. */
    piecesMissing?: boolean;
    /** The worker's download fails at once with this, before a byte: offline, say. */
    failDownload?: string;
    /** The engine's timers, in place of the real ones. */
    setTimeout?: (run: () => void, ms: number) => unknown;
  } = {}
) {
  const state: { cached: boolean; vision: boolean; deleted?: number; piecesMissing: boolean } = { cached: !!options.cached, vision: !!options.vision, piecesMissing: !!options.piecesMissing };
  const requests: string[] = [];
  const stored = new Map<string, string>();
  let device: 'webgpu' | 'wasm' | null = null;
  let finishDownload: (() => void) | undefined;
  let sendProgress: ((received: number) => void) | undefined;
  let announceDownload: (() => void) | undefined;
  const downloadStarted = new Promise<void>((resolve) => { announceDownload = resolve; });
  class TestWorker {
    onmessage: ((event: { data: unknown }) => void) | null = null;
    stopDownload: (() => void) | undefined;
    postMessage(request: WorkerRequest) {
      requests.push(request.type);
      const done = (result: unknown) => queueMicrotask(() => this.onmessage?.({ data: { id: request.id, type: 'done', result } }));
      const fail = (error: string) => queueMicrotask(() => this.onmessage?.({ data: { id: request.id, type: 'failed', error } }));
      if (request.type === 'download') {
        if (options.failDownload) {
          fail(options.failDownload);
          return;
        }
        sendProgress = (received) => queueMicrotask(() => this.onmessage?.({ data: { id: request.id, type: 'progress', received, total: 98_484_532 } }));
        finishDownload = () => { state.cached = true; state.piecesMissing = false; done(null); };
        this.stopDownload = () => queueMicrotask(() => this.onmessage?.({ data: { id: request.id, type: 'failed', error: 'The download was stopped', stopped: true } }));
        announceDownload?.();
        if (!options.holdDownload) finishDownload();
      } else if (request.type === 'stop') {
        this.stopDownload?.();
        done(null);
      } else if (request.type === 'load') {
        device = request.gpu ? 'webgpu' : 'wasm';
        if (state.cached && state.piecesMissing) fail('Part of the download is missing. Download it again');
        else if (state.cached) done({ device, ms: 0 });
        else fail('Model download is incomplete');
      } else if (request.type === 'cut') {
        const unsure = request.useModel && (options.unsureOn === 'all' || (options.unsureOn === 'webgpu' && device === 'webgpu'));
        const existing = !request.useModel && !request.hint && options.existing !== undefined;
        const engine = existing ? 'existing' : request.useModel ? 'model' : request.hint ? 'vision' : 'color';
        const nothing = options.nothingFrom?.includes(engine as 'vision' | 'model' | 'color');
        const value = existing ? options.existing! : nothing ? 0 : unsure ? 128 : engine === 'color' ? 255 : options.maskValue ?? 255;
        if (!existing && !request.useModel && !request.hint && !options.flat) fail('NO_ENGINE');
        else if (existing && options.existingMask) done({ mask: options.existingMask.alpha.slice().buffer, width: options.existingMask.width, height: options.existingMask.height, engine, flat: false, ms: 0 });
        else if (engine === 'color' && options.colorMask) done({ mask: options.colorMask.mask.slice().buffer, width: options.colorMask.width, height: options.colorMask.height, engine, flat: true, ms: 0 });
        else if ((engine === 'vision' || engine === 'model') && options.subjectMask) done({ mask: options.subjectMask.mask.slice().buffer, width: options.subjectMask.width, height: options.subjectMask.height, engine, flat: false, ms: 0 });
        else done({ mask: new Uint8Array([value]).buffer, width: 1, height: 1, engine, flat: !!options.flat, ...(unsure ? { unsure } : {}), ms: 0 });
      }
    }
  }
  const module = { exports: {} };
  runInNewContext(await engineSource, {
    module,
    exports: module.exports,
    process,
    console,
    queueMicrotask,
    AbortController,
    setTimeout: options.setTimeout ?? setTimeout,
    clearTimeout,
    Uint8Array,
    Uint8ClampedArray,
    DOMException,
    Worker: TestWorker,
    navigator: {
      ...(options.gpu
        ? { gpu: { requestAdapter: async () => ({ features: { has: (name: string) => name === 'shader-f16' }, limits: { maxStorageBuffersPerShaderStage: 10 } }) } }
        : {}),
      ...(options.userAgent ? { userAgent: options.userAgent, maxTouchPoints: 0 } : {}),
    },
    window: {
      localStorage: { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => stored.set(key, value) },
      ...(options.desktop ? { __TAURI_INTERNALS__: {} } : {}),
    },
    WebAssembly: options.simd === false ? { validate: () => false } : WebAssembly,
    testState: state,
  });
  const api = module.exports as typeof import('@/lib/cutout/engine');
  const picture = { rgba: new Uint8ClampedArray([20, 30, 40, 255]), width: 1, height: 1, hasAlpha: false };
  return {
    api,
    requests,
    picture,
    stored,
    state,
    downloadStarted,
    finishDownload: () => finishDownload?.(),
    sendProgress: (received: number) => sendProgress?.(received),
  };
}

test('a GPU whose mask says nothing hands the photo, and the ones after it, to the CPU model', async () => {
  const { api, picture, requests, stored } = await engine({ cached: true, gpu: true, unsureOn: 'webgpu' });
  const first = await api.cutPicture('photo', picture);
  assert.equal(first.engine, 'model');
  assert.equal(first.mask[0], 255, "the CPU model's mask, not the GPU's grey");
  assert.deepEqual(requests, ['load', 'cut', 'load', 'cut'], 'the GPU model, then the CPU model');
  assert.equal(api.getCutoutStatus().model?.device, 'cpu');
  assert.equal(api.getCutoutStatus().device, 'wasm');
  assert.equal(stored.get('osg.cutout.gpu-failed'), '1', 'remembered for the next time the app opens');

  await api.cutPicture('next', picture);
  assert.deepEqual(requests.slice(4), ['cut'], 'the next photo goes straight to the CPU model');
});

test('a photo the model finds nothing in fails with words, rather than being called cut', async () => {
  const { api, picture } = await engine({ cached: true, gpu: true, unsureOn: 'all' });
  await assert.rejects(api.cutPicture('photo', picture), (error: Error) => error.message === api.EMPTY_MASK);
});

test('a photo on a plain colour that the model finds nothing in is still cut by its colour', async () => {
  const { api, picture } = await engine({ cached: true, unsureOn: 'all', flat: true });
  assert.equal((await api.cutPicture('logo', picture)).engine, 'color');
});

test('a flat logo needs no model download, including an agent call', async () => {
  for (const download of [true, false]) {
    const { api, picture, requests } = await engine({ flat: true });
    const result = await api.cutPicture('logo', picture, { download });
    assert.equal(result.engine, 'color');
    assert.equal(result.final, true);
    assert.deepEqual(requests, ['cut']);
  }
});

test('a cached model refines a logo without another download', async () => {
  const { api, picture, requests } = await engine({ flat: true, cached: true });
  assert.equal((await api.cutPicture('logo', picture)).engine, 'model');
  assert.deepEqual(requests, ['load', 'cut']);
});

test('a photo downloads its model before loading it', async () => {
  const { api, picture, requests } = await engine();
  assert.equal((await api.cutPicture('photo', picture)).engine, 'model');
  assert.deepEqual(requests, ['cut', 'download', 'load', 'cut']);
});

test('a photo waits for a download already under way, and an agent call, which may not download, answers at once', async () => {
  // The panel and the library's line: the cut waits for the model, then uses it.
  const fixture = await engine({ holdDownload: true });
  const downloading = fixture.api.downloadCutoutModel();
  await fixture.downloadStarted;
  const cutting = fixture.api.cutPicture('photo', fixture.picture, { download: true });
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.deepEqual(fixture.requests, ['download', 'cut']);
  fixture.finishDownload();
  await downloading;
  assert.equal((await cutting).engine, 'model');
  assert.deepEqual(fixture.requests, ['download', 'cut', 'load', 'cut']);

  // An agent's call has 170 seconds and the download can take longer: it
  // fails now, for want of the model, while the download goes on.
  const agent = await engine({ holdDownload: true });
  const held = agent.api.downloadCutoutModel();
  await agent.downloadStarted;
  const answered = await Promise.race([
    agent.api.cutPicture('photo', agent.picture, { download: false }).then(
      () => 'a cut',
      (error: Error & { needsModel?: boolean }) => (error.needsModel ? 'wants the model' : error.message)
    ),
    new Promise<string>((resolve) => setTimeout(() => resolve('still waiting after 5 seconds'), 5_000).unref()),
  ]);
  assert.equal(answered, 'wants the model');
  assert.ok(!agent.requests.includes('load'), agent.requests.join(', '));
  assert.equal(agent.api.getCutoutStatus().phase, 'downloading');
  agent.finishDownload();
  await held;
  assert.equal(agent.api.getCutoutStatus().phase, 'ready');
});

test("an agent's download start waits for the first bytes, and ends with the failure when none came", async () => {
  const settle = async () => {
    for (let i = 0; i < 20; i++) await new Promise<void>((resolve) => setImmediate(resolve));
  };
  // Marked under way before the worker has asked for anything: not yet an answer.
  const fixture = await engine({ holdDownload: true });
  let answered = false;
  const starting = fixture.api.startCutoutDownload().then(() => {
    answered = true;
  });
  await fixture.downloadStarted;
  await settle();
  assert.equal(fixture.api.getCutoutStatus().phase, 'downloading');
  assert.equal(answered, false, 'at 0 bytes');
  fixture.sendProgress(1_000_000);
  await starting;
  assert.equal(fixture.api.getCutoutStatus().received, 1_000_000);
  fixture.finishDownload();

  // Offline: it fails before a byte, and the start ends with the failure, not "under way".
  const offline = await engine({ failDownload: 'Failed to fetch' });
  await offline.api.startCutoutDownload();
  assert.equal(offline.api.getCutoutStatus().phase, 'failed');
  // In words, not the browser's: a request that got no answer, or Chromium's for a connection dropped part way.
  assert.equal(offline.api.getCutoutStatus().error, "The download didn't work. Check your internet connection and try again");
  const dropped = await engine({ failDownload: 'network error' });
  await dropped.api.startCutoutDownload();
  assert.equal(dropped.api.getCutoutStatus().error, "The download didn't work. Check your internet connection and try again");
});

test("an agent's download start with nothing back answers after 15 seconds, the download still under way at 0 bytes", async () => {
  const settle = async () => {
    for (let i = 0; i < 20; i++) await new Promise<void>((resolve) => setImmediate(resolve));
  };
  const timers: Array<{ run: () => void; ms: number }> = [];
  const fixture = await engine({ holdDownload: true, setTimeout: (run, ms) => timers.push({ run, ms }) });
  let answered = false;
  const starting = fixture.api.startCutoutDownload().then(() => {
    answered = true;
  });
  await fixture.downloadStarted;
  await settle();
  assert.equal(answered, false, 'no bytes yet, and 15 seconds not gone');
  const wait = timers.find((timer) => timer.ms === 15_000);
  assert.ok(wait, 'a 15 second wait');
  wait.run();
  await starting;
  assert.equal(fixture.api.getCutoutStatus().phase, 'downloading');
  assert.equal(fixture.api.getCutoutStatus().received, 0);
  fixture.finishDownload();
});

test('a browser without SIMD refuses a photo before downloading a model', async () => {
  const { api, picture, requests } = await engine({ simd: false });
  await assert.rejects(api.cutPicture('photo', picture), /Update your browser or operating system/);
  assert.equal(api.getCutoutStatus().model, null);
  assert.ok(!requests.includes('download'));
  assert.ok(!requests.includes('load'));
});

test('a browser without SIMD still cuts a flat logo or uses Vision', async () => {
  for (const options of [{ flat: true, vision: false }, { flat: false, vision: true }]) {
    const { api, picture, requests } = await engine({ ...options, simd: false });
    const result = await api.cutPicture('picture', picture);
    assert.equal(result.engine, options.flat ? 'color' : 'vision');
    assert.equal(result.final, true);
    assert.ok(!requests.includes('download'));
    assert.ok(!requests.includes('load'));
  }
});

const MAC_APP = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)';
const SAFARI = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.5 Safari/605.1.15';
const CHROME_MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36';

test("the Mac app cuts a photo with the Mac's own subject cut-out alone: no download offered, and a model downloaded before stays unused", async () => {
  for (const cached of [false, true]) {
    const { api, picture, requests } = await engine({ vision: true, cached, gpu: true, userAgent: MAC_APP, desktop: true });
    const steps: boolean[] = [];
    const result = await api.cutPicture('photo', picture, { onStep: (step) => steps.push(step.final) });
    assert.equal(result.engine, 'vision', `cached: ${cached}`);
    assert.equal(result.final, true);
    assert.deepEqual(steps, [true], `cached: ${cached}: handed over once, as the last word`);
    const status = api.getCutoutStatus();
    assert.equal(status.model, null, 'no model, so no download card');
    assert.equal(status.error, null);
    assert.equal(status.vision, true);
    assert.ok(!requests.includes('download') && !requests.includes('load'), `cached: ${cached}: ${requests.join(', ')}`);
    await assert.rejects(api.downloadCutoutModel(), /not available here/);
  }
});

test('Safari cuts a plain background, and turns a photo down with where it can be cut, without downloading anything', async () => {
  for (const download of [true, false]) {
    const photo = await engine({ gpu: true, userAgent: SAFARI });
    await assert.rejects(photo.api.cutPicture('photo', photo.picture, { download }), /can't remove backgrounds from photos yet\. .*use Chrome or Edge on a computer, or the Mac app/);
    assert.equal(photo.api.getCutoutStatus().model, null);
    assert.ok(!photo.requests.includes('download') && !photo.requests.includes('load'), photo.requests.join(', '));
    const logo = await engine({ flat: true, gpu: true, userAgent: SAFARI });
    assert.equal((await logo.api.cutPicture('logo', logo.picture, { download })).engine, 'color');
  }
});

test('a Mac app without the subject cut-out says photos need macOS 14', async () => {
  const { api, picture, requests } = await engine({ vision: false, userAgent: MAC_APP, desktop: true });
  await assert.rejects(api.cutPicture('photo', picture), /needs macOS 14 or later/);
  assert.ok(!requests.includes('download'));
});

test("the Mac's subject cut-out finding no subject fails with words, and hands over no cut with nothing in it", async () => {
  const { api, picture, requests } = await engine({ vision: true, userAgent: MAC_APP, desktop: true, nothingFrom: ['vision'] });
  const steps: boolean[] = [];
  await assert.rejects(api.cutPicture('photo', picture, { onStep: (step) => steps.push(step.final) }), (error: Error) => error.message === api.EMPTY_MASK);
  assert.deepEqual(steps, [], 'no step, so nothing is shown, saved or put in place of a layer');
  assert.ok(!requests.includes('download'));
});

test('a model sure there is nothing to keep fails with words, and the GPU keeps the model', async () => {
  const { api, picture, requests, stored } = await engine({ cached: true, gpu: true, nothingFrom: ['model'] });
  await assert.rejects(api.cutPicture('photo', picture), (error: Error) => error.message === api.EMPTY_MASK);
  assert.equal(stored.get('osg.cutout.gpu-failed'), undefined, 'an empty photo says nothing against the GPU');
  // The model's cut, then the colour cut as the last try, and no CPU model.
  assert.deepEqual(requests, ['load', 'cut', 'cut']);
});

test('a picture the colour cut leaves nothing of fails with words when no model may be fetched', async () => {
  const { api, picture, requests } = await engine({ flat: true, nothingFrom: ['color'] });
  await assert.rejects(api.cutPicture('one colour', picture, { download: false }), (error: Error) => error.message === api.EMPTY_MASK);
  assert.ok(!requests.includes('load'));
});

test("a picture that's see-through already is kept as it is, a shape at 30 per cent opacity included", async () => {
  for (const alpha of [77, 191, 255]) {
    const { api, requests } = await engine({ existing: alpha, vision: true, userAgent: MAC_APP, desktop: true });
    const faint = { rgba: new Uint8ClampedArray([20, 30, 40, alpha]), width: 1, height: 1, hasAlpha: true };
    const result = await api.cutPicture('shape', faint);
    assert.equal(result.engine, 'existing', `alpha ${alpha}`);
    assert.equal(result.final, true);
    assert.deepEqual(requests, ['cut'], `alpha ${alpha}: nothing else asked`);
  }
});

test("a small shape on a big see-through picture counts, however little of the picture it is", async () => {
  const width = 300;
  const height = 300;
  const rgba = new Uint8ClampedArray(width * height * 4);
  const alpha = new Uint8Array(width * height);
  // Two pixels at 30 per cent, where one in ten thousand would be nine.
  for (const i of [100, 101]) {
    rgba[i * 4 + 3] = 77;
    alpha[i] = 77;
  }
  const { api } = await engine({ existing: 77, existingMask: { alpha, width, height } });
  const result = await api.cutPicture('dot', { rgba, width, height, hasAlpha: true }, { download: false });
  assert.equal(result.engine, 'existing');
});

test('a small icon on a big plain canvas is cut, however big the canvas', async () => {
  for (const side of [1024, 2048, 3072]) {
    const rgba = new Uint8ClampedArray(side * side * 4).fill(255);
    const mask = new Uint8Array(side * side);
    // A 16 by 16 icon: 256 pixels, where one in ten thousand of a 2048 canvas is 420.
    for (let y = 100; y < 116; y++) for (let x = 100; x < 116; x++) mask[y * side + x] = 255;
    const { api } = await engine({ flat: true, colorMask: { mask, width: side, height: side } });
    const result = await api.cutPicture('icon', { rgba, width: side, height: side, hasAlpha: false });
    assert.equal(result.engine, 'color', `${side} pixels`);
  }
});

test('a picture see-through all over fails at once: no engine is asked and no model downloads', async () => {
  for (const download of [true, false]) {
    const { api, requests } = await engine({ existing: 0, gpu: true });
    const nothing = { rgba: new Uint8ClampedArray([20, 30, 40, 0, 50, 60, 70, 0]), width: 2, height: 1, hasAlpha: true };
    await assert.rejects(api.cutPicture('empty', nothing, { download }), (error: Error) => error.message === api.NOTHING_TO_CUT);
    assert.deepEqual(requests, [], `download: ${download}`);
  }
});

test('on an opaque photo a mask has to keep a pixel at least half there', async () => {
  for (const [value, kept] of [[100, false], [127, false], [128, true], [255, true]] as const) {
    const { api, picture } = await engine({ vision: true, userAgent: MAC_APP, desktop: true, maskValue: value });
    const cutting = api.cutPicture('photo', picture);
    if (kept) assert.equal((await cutting).engine, 'vision', `mask ${value}`);
    else await assert.rejects(cutting, (error: Error) => error.message === api.EMPTY_MASK, `mask ${value}`);
  }
});

/** An opaque busy photo, `side` pixels square, its corners rounded off with soft edges. */
function roundedPhoto(side: number, radius: number): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(side * side * 4);
  for (let y = 0; y < side; y++) {
    for (let x = 0; x < side; x++) {
      const cx = Math.min(Math.max(x, radius), side - 1 - radius);
      const cy = Math.min(Math.max(y, radius), side - 1 - radius);
      const outside = Math.hypot(x - cx, y - cy) - radius;
      const at = (y * side + x) * 4;
      rgba.set([(x * 7) % 256, (y * 5) % 256, (x + y) % 256, Math.round(255 * Math.min(1, Math.max(0, 0.5 - outside)))], at);
    }
  }
  return rgba;
}

test('a mask that keeps the faint edge of a rounded corner and none of the subject fails with words', async () => {
  const side = 64;
  const rgba = roundedPhoto(side, 12);
  // Strongest 2 in 255, everywhere: half of what a faint corner pixel shows, and nothing of the subject.
  const mask = new Uint8Array(side * side).fill(2);
  for (const engineName of ['vision', 'model'] as const) {
    const options = engineName === 'vision' ? { vision: true, userAgent: MAC_APP, desktop: true } : { cached: true, gpu: true };
    const { api } = await engine({ ...options, subjectMask: { mask, width: side, height: side } });
    await assert.rejects(api.cutPicture('rounded', { rgba, width: side, height: side, hasAlpha: true }), (error: Error) => error.message === api.EMPTY_MASK, engineName);
  }
});

test('a cut keeps 16 pixels at least, unless the picture shows fewer', async () => {
  const side = 64;
  const rgba = new Uint8ClampedArray(side * side * 4).fill(255);
  for (const [count, kept] of [[1, false], [15, false], [16, true]] as const) {
    const mask = new Uint8Array(side * side);
    for (let i = 0; i < count; i++) mask[100 + i] = 255;
    const { api } = await engine({ vision: true, userAgent: MAC_APP, desktop: true, subjectMask: { mask, width: side, height: side } });
    const cutting = api.cutPicture('photo', { rgba, width: side, height: side, hasAlpha: false });
    if (kept) assert.equal((await cutting).engine, 'vision', `${count} pixels`);
    else await assert.rejects(cutting, (error: Error) => error.message === api.EMPTY_MASK, `${count} pixels`);
  }
});

test('only a cut that failed without the model, where one can be had, asks the agents for its download', async () => {
  const failure = async (options: Parameters<typeof engine>[0], picture?: { rgba: Uint8ClampedArray; width: number; height: number; hasAlpha: boolean }) => {
    const fixture = await engine(options);
    try {
      await fixture.api.cutPicture('photo', picture ?? fixture.picture, { download: false });
    } catch (error) {
      return error as Error & { needsModel?: boolean };
    }
    throw new Error('cut');
  };
  assert.equal((await failure({ gpu: true })).needsModel, true, 'Chrome, model not here yet');
  assert.equal((await failure({ cached: true, gpu: true, nothingFrom: ['model'] })).needsModel, undefined, 'the model was tried');
  assert.equal((await failure({ userAgent: SAFARI })).needsModel, undefined, 'no model in this browser');
  const clear = { rgba: new Uint8ClampedArray([0, 0, 0, 0]), width: 1, height: 1, hasAlpha: true };
  assert.equal((await failure({ gpu: true }, clear)).needsModel, undefined, 'nothing showing');
});

test('a picture too faint for any cut fails at once, and no model downloads for it', async () => {
  const side = 32;
  for (const download of [true, false]) {
    // Faded to 25 in 255 all over, its border included: not see-through already.
    const rgba = new Uint8ClampedArray(side * side * 4);
    for (let i = 0; i < side * side; i++) rgba.set([20, 90, 200, 25], i * 4);
    const { api, requests } = await engine({ gpu: true });
    await assert.rejects(api.cutPicture('faded', { rgba, width: side, height: side, hasAlpha: true }, { download }), (error: Error & { needsModel?: boolean }) =>
      error.message === api.TOO_FAINT && !error.needsModel
    );
    assert.ok(!requests.includes('download') && !requests.includes('load'), `download: ${download}: ${requests.join(', ')}`);
  }
});

test('a faded picture that is see-through already is kept as it is', async () => {
  const { api } = await engine({ existing: 25, gpu: true });
  const faded = { rgba: new Uint8ClampedArray([20, 90, 200, 25]), width: 1, height: 1, hasAlpha: true };
  assert.equal((await api.cutPicture('faded', faded)).engine, 'existing');
});

test('a model whose record says whole, with a piece gone, is downloaded again rather than called here', async () => {
  // An agents' call: told the model is needed, and the download is a real one.
  const agent = await engine({ cached: true, piecesMissing: true });
  const failure = (await agent.api.cutPicture('photo', agent.picture, { download: false }).then(
    () => null,
    (error: unknown) => error
  )) as (Error & { needsModel?: boolean }) | null;
  assert.equal(failure?.needsModel, true);
  assert.equal(agent.state.deleted, 1, 'the broken model forgotten');
  assert.equal(agent.api.getCutoutStatus().phase, 'missing');
  await agent.api.downloadCutoutModel();
  assert.ok(agent.requests.includes('download'), `a download that fetches it: ${agent.requests.join(', ')}`);
  assert.equal((await agent.api.cutPicture('photo', agent.picture)).engine, 'model');
  // The panel: the download and the cut in one go.
  const panel = await engine({ cached: true, piecesMissing: true });
  assert.equal((await panel.api.cutPicture('photo', panel.picture)).engine, 'model');
  assert.deepEqual(panel.requests, ['load', 'download', 'load', 'cut']);
});

test('Chrome on a Mac still downloads and runs the model', async () => {
  const { api, picture, requests } = await engine({ userAgent: CHROME_MAC });
  assert.equal((await api.cutPicture('photo', picture)).engine, 'model');
  assert.deepEqual(requests, ['cut', 'download', 'load', 'cut']);
});

test('Stop prevents later photos from restarting the download until Download is chosen', async () => {
  const fixture = await engine({ holdDownload: true });
  const first = fixture.api.cutPicture('first', fixture.picture);
  const stopped = assert.rejects(first, /Choose Download to continue/);
  await fixture.downloadStarted;
  fixture.api.stopCutoutDownload();
  await stopped;
  assert.equal(fixture.api.getCutoutStatus().phase, 'missing');

  await assert.rejects(fixture.api.cutPicture('next', fixture.picture), /Choose Download to continue/);
  await assert.rejects(fixture.api.downloadCutoutModel({ automatic: true }), /Choose Download to continue/);
  assert.equal(fixture.requests.filter((request) => request === 'download').length, 1);

  const resumed = fixture.api.downloadCutoutModel();
  await new Promise<void>((resolve) => setImmediate(resolve));
  fixture.finishDownload();
  await resumed;
  assert.equal((await fixture.api.cutPicture('next', fixture.picture)).engine, 'model');
  assert.equal(fixture.requests.filter((request) => request === 'download').length, 2);
});

interface QueueState {
  paused: boolean;
  scans: number;
  attempts: number;
  rows: Array<{
    id: string;
    state: string;
    sourceMediaId?: string;
    error?: string;
    photoFails?: Error;
    /** The state write the database refuses for this picture. */
    refuseState?: string;
    /** The first save finds the picture changed under the cut. */
    changesOnce?: boolean;
    /** The picture's version, `mediaId`. */
    mediaId?: string;
    /** Another window saves this version while the picture is cut: a hand edit, so a finished one. */
    editedDuringCut?: string;
    /** The cut fails after another window saved a finished version. */
    failsAfterEdit?: string;
    /** Set when the queue's cut was saved. */
    savedByQueue?: boolean;
  }>;
}

/** The real queue, with the engine, the library and the canvas run by `state`. */
async function libraryQueue(state: QueueState) {
  const stubs: Record<string, string> = {
    './engine': `
      export class CutoutWorkerError extends Error { constructor() { super('Download paused'); this.stopped = true; } }
      export const DEFAULT_RENDER = {};
      export async function openPicture() {}
      export function forgetPicture() {}
      export async function cutPicture() {
        globalThis.testState.attempts++;
        if (globalThis.testState.paused) throw new CutoutWorkerError();
        const edited = globalThis.testState.rows.find(row => row.editedDuringCut);
        if (edited) {
          Object.assign(edited, { mediaId: edited.editedDuringCut, state: 'ready' });
          delete edited.editedDuringCut;
        }
        const failing = globalThis.testState.rows.find(row => row.failsAfterEdit);
        if (failing) {
          Object.assign(failing, { mediaId: failing.failsAfterEdit, state: 'ready' });
          delete failing.failsAfterEdit;
          throw new Error('NO_ENGINE');
        }
        return { mask: new Uint8Array([255]), width: 1, height: 1, engine: 'model' };
      }
      export async function renderCutout() { return { rgba: new ArrayBuffer(4), width: 1, height: 1, rect: {} }; }
    `,
    './library': `
      export async function getLibraryImage(id) { return globalThis.testState.rows.find(row => row.id === id); }
      export async function unfinishedLibraryImages() {
        if (++globalThis.testState.scans > 10) throw Error('The queue kept retrying after Stop');
        return globalThis.testState.rows.filter(row => row.state === 'waiting' || row.state === 'cutting');
      }
      export class PictureChangedError extends Error {}
      export async function setLibraryImageState(id, state, error) {
        const row = await getLibraryImage(id);
        if (row.refuseState === state) throw new Error('The database refused the write');
        Object.assign(row, { state, error });
      }
      const unfinished = (row) => !!row && !row.deletedAt && (row.state === 'waiting' || row.state === 'cutting');
      export async function stillUnfinished(id) { return unfinished(await getLibraryImage(id)); }
      export async function settleUnfinishedImage(id, state, error) {
        const row = await getLibraryImage(id);
        if (row.refuseState === state) throw new Error('The database refused the write');
        if (!unfinished(row)) return false;
        Object.assign(row, { state, error });
        return true;
      }
      export async function saveLibraryCut(id, cut) {
        const row = await getLibraryImage(id);
        if (!cut.photo) throw new Error('A save has to say which photo its mask is over');
        if (row.changesOnce) {
          row.changesOnce = false;
          throw new PictureChangedError();
        }
        // As the real one: a cut of a version the picture no longer is.
        if (!('basis' in cut) || cut.basis !== row.mediaId) throw new PictureChangedError();
        row.state = 'ready';
        row.savedByQueue = true;
      }
      export async function photoOf(id) {
        const row = await getLibraryImage(id);
        if (row?.photoFails) throw row.photoFails;
        // A copy, as a read from the database is.
        return row?.sourceMediaId ? { row: { ...row }, photo: { id: row.sourceMediaId, blob: new Blob() } } : null;
      }
      export function isOutOfRoom(error) { return error?.name === 'QuotaExceededError'; }
      export const OUT_OF_ROOM = 'Out of room';
    `,
    './picture': `
      export async function decodePicture() { return { rgba: new Uint8ClampedArray(4), width: 1, height: 1, hasAlpha: false }; }
      export async function encodeRgba() { return new Blob(); }
      export async function encodeMask() { return new Blob(); }
      export async function thumbnailOf() { return new Blob(); }
    `,
  };
  const result = await build({
    entryPoints: ['src/lib/cutout/queue.ts'],
    absWorkingDir: process.cwd(),
    bundle: true,
    format: 'cjs',
    platform: 'node',
    write: false,
    plugins: [{
      name: 'cutout-queue-test-io',
      setup(builder) {
        builder.onResolve({ filter: /.*/ }, ({ path: name }) => name in stubs ? { path: name, namespace: 'queue-test' } : undefined);
        builder.onLoad({ filter: /.*/, namespace: 'queue-test' }, ({ path: name }) => ({ contents: stubs[name], loader: 'js' }));
      },
    }],
  });
  const module = { exports: {} };
  runInNewContext(result.outputFiles![0].text, {
    module, exports: module.exports, testState: state, console: { ...console, error: () => {} }, navigator: {}, Blob,
  });
  return module.exports as typeof import('@/lib/cutout/queue');
}

test('the library queue keeps paused photos waiting and resumes them together', async () => {
  const state: QueueState = {
    paused: true,
    scans: 0,
    attempts: 0,
    rows: ['first', 'second'].map((id) => ({ id, state: 'waiting', sourceMediaId: id })),
  };
  const queue = await libraryQueue(state);
  await queue.drainLibraryQueue();
  assert.deepEqual(state.rows.map((row) => row.state), ['waiting', 'waiting']);
  assert.equal(state.attempts, 1);
  assert.equal(state.scans, 1);

  state.paused = false;
  await queue.drainLibraryQueue();
  assert.deepEqual(state.rows.map((row) => row.state), ['ready', 'ready']);
  assert.equal(state.attempts, 3);
});

test('a picture whose photo cannot be had fails on its own, and the next one is still cut', async () => {
  const full = Object.assign(new Error('The quota has been exceeded.'), { name: 'QuotaExceededError' });
  const state: QueueState = {
    paused: false,
    scans: 0,
    attempts: 0,
    rows: [
      { id: 'first', state: 'waiting', photoFails: full },
      { id: 'second', state: 'waiting' },
      { id: 'third', state: 'waiting', sourceMediaId: 'third' },
    ],
  };
  const queue = await libraryQueue(state);
  await queue.drainLibraryQueue();
  assert.deepEqual(state.rows.map((row) => [row.state, row.error]), [
    ['failed', 'Out of room'],
    ['failed', 'The photo is no longer on this device'],
    ['ready', undefined],
  ]);
});

test('a picture whose row will not take a write waits for the next run, and the pictures after it are still cut', async () => {
  const state: QueueState = {
    paused: false,
    scans: 0,
    attempts: 0,
    rows: [
      // Marking it as being cut fails.
      { id: 'first', state: 'waiting', sourceMediaId: 'first', refuseState: 'cutting' },
      // Its cut fails, and so does marking it failed.
      { id: 'second', state: 'waiting', photoFails: new Error('No photo'), refuseState: 'failed' },
      { id: 'third', state: 'waiting', sourceMediaId: 'third' },
    ],
  };
  const queue = await libraryQueue(state);
  await queue.drainLibraryQueue();
  assert.deepEqual(state.rows.map((row) => row.state), ['waiting', 'cutting', 'ready']);
  assert.equal(state.attempts, 1, 'only the third was cut, once');
  assert.ok(state.scans <= 3, `the run ended instead of trying them again and again (${state.scans} scans)`);

  // The next run tries them again.
  delete state.rows[0].refuseState;
  await queue.drainLibraryQueue();
  assert.equal(state.rows[0].state, 'ready');
});

test('a picture whose photo changes while it is cut is cut once more, from the new photo', async () => {
  const state: QueueState = {
    paused: false,
    scans: 0,
    attempts: 0,
    rows: [{ id: 'first', state: 'waiting', sourceMediaId: 'first', changesOnce: true }],
  };
  const queue = await libraryQueue(state);
  await queue.drainLibraryQueue();
  assert.equal(state.rows[0].state, 'ready');
  assert.equal(state.attempts, 2);
});

test('a picture saved in another window while it is cut keeps that version, and is not cut again over it', async () => {
  const state: QueueState = {
    paused: false,
    scans: 0,
    attempts: 0,
    rows: [{ id: 'first', state: 'waiting', sourceMediaId: 'first', mediaId: 'asset_1', editedDuringCut: 'asset_2' }],
  };
  const queue = await libraryQueue(state);
  await queue.drainLibraryQueue();
  assert.equal(state.rows[0].state, 'ready');
  assert.equal(state.rows[0].mediaId, 'asset_2', 'the edit is the picture');
  assert.equal(state.rows[0].savedByQueue, undefined, 'no cut was saved over it');
  assert.equal(state.attempts, 1, 'and none was started again');
});

test('a cut that fails after another window finished the picture leaves that version as it is', async () => {
  const state: QueueState = {
    paused: false,
    scans: 0,
    attempts: 0,
    rows: [{ id: 'first', state: 'waiting', sourceMediaId: 'first', mediaId: 'asset_1', failsAfterEdit: 'asset_2' }],
  };
  const queue = await libraryQueue(state);
  await queue.drainLibraryQueue();
  assert.equal(state.rows[0].state, 'ready', 'not marked failed');
  assert.equal(state.rows[0].error, undefined);
  assert.equal(state.rows[0].mediaId, 'asset_2');
});
