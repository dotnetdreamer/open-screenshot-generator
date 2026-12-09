// The background remover's model download in the desktop app, where its engine
// (onnxruntime's WebAssembly) downloads the first time too (src/lib/onnxEngine.ts):
// the download is done only once both are here, an engine that can't be had
// fails it with a plain message, and Stop ends the engine's download with the
// model's, in the app's own download as well (abs_web_files_stop). Runs the
// real src/lib/cutout/engine.ts with its worker, model store and the desktop
// bridge stood in for.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import { runInNewContext } from 'node:vm';
import type { build as Esbuild } from 'esbuild';

const { build } = createRequire(path.join(process.cwd(), 'package.json'))('esbuild') as { build: typeof Esbuild };
const ENGINE = '/cutout/ort/ort-wasm-simd-threaded.asyncify.wasm';
const ENGINE_BYTES = 28_747_738;

// The module, and the engine's own engineHere beside it as Quick start calls
// it, in the same page: one copy of src/lib/onnxEngine.ts for both.
const source = build({
  stdin: {
    contents: "export * from './src/lib/cutout/engine'; export { engineHere } from './src/lib/onnxEngine';",
    resolveDir: process.cwd(),
    loader: 'ts',
    sourcefile: 'cutout-test-entry.ts',
  },
  absWorkingDir: process.cwd(),
  bundle: true,
  format: 'cjs',
  platform: 'node',
  write: false,
  alias: { '@': path.join(process.cwd(), 'src') },
  plugins: [{
    name: 'cutout-test-stubs',
    setup(builder) {
      builder.onResolve({ filter: /^\.\/(modelStore|vision)$/ }, (args) => ({ path: args.path, namespace: 'cutout-test' }));
      builder.onLoad({ filter: /modelStore$/, namespace: 'cutout-test' }, () => ({
        contents: [
          'export async function hasModel() { return globalThis.testState.stored; }',
          'export async function storedModels() { return []; }',
          'export async function deleteModel() {}',
          "export const PIECE_MISSING = 'Part of the download is missing. Download it again';",
        ].join('\n'),
        loader: 'js',
      }));
      builder.onLoad({ filter: /vision$/, namespace: 'cutout-test' }, () => ({
        contents: 'export const VISION_SIDE = 2048; export async function visionAvailable() { return false; } export async function visionMask() { throw new Error("none"); }',
        loader: 'js',
      }));
    },
  }],
}).then((result) => result.outputFiles![0].text);

type EngineApi = typeof import('@/lib/cutout/engine') & Pick<typeof import('@/lib/onnxEngine'), 'engineHere'>;

/**
 * The real engine module in the desktop app, its engine download `held`,
 * `offline` or `here`, and the model `stored` already when it says so.
 */
async function desktopCutout(engine: 'held' | 'offline' | 'here', options: { stored?: boolean; modelFails?: boolean } = {}) {
  let failModel: () => void = () => undefined;
  const state = { stored: !!options.stored };
  const requests: string[] = [];
  const invokes: Array<{ cmd: string; args: unknown }> = [];
  const signals: AbortSignal[] = [];
  let kept = engine === 'here';
  /** How the engine's download goes now; the test can bring it online (setEngine). */
  let mode = engine;
  let releaseEngine = () => {};
  const engineArrives = new Promise<void>((done) => {
    releaseEngine = done;
  });

  class TestWorker {
    onmessage: ((event: { data: unknown }) => void) | null = null;
    onerror: ((event: { message: string }) => void) | null = null;
    constructor(readonly url: string) {}
    terminate() {}
    postMessage(request: { id: number; type: string }) {
      requests.push(request.type);
      if (request.type === 'download' && options.modelFails) {
        // Fails when the test says so, after the engine's download has begun.
        failModel = () => this.onmessage?.({ data: { id: request.id, type: 'failed', error: 'The connection dropped', stopped: false } });
        return;
      }
      if (request.type === 'download') state.stored = true;
      queueMicrotask(() => this.onmessage?.({ data: { id: request.id, type: 'done', result: null } }));
    }
  }

  const window = {
    localStorage: { getItem: () => null, setItem: () => undefined, removeItem: () => undefined },
    __TAURI_INTERNALS__: {
      invoke: async (cmd: string, args: unknown) => {
        invokes.push({ cmd, args });
        return cmd === 'abs_web_files_missing' ? (kept ? [] : [ENGINE]) : null;
      },
    },
  };
  const module = { exports: {} as Record<string, unknown> };
  runInNewContext(await source, {
    module,
    exports: module.exports,
    process,
    console,
    queueMicrotask,
    setTimeout,
    clearTimeout,
    AbortController,
    WebAssembly,
    Worker: TestWorker,
    window,
    navigator: { onLine: true },
    testState: state,
    fetch: async (url: string, init?: { signal?: AbortSignal }) => {
      assert.ok(url.endsWith(ENGINE), `only the engine is fetched here, not ${url}`);
      if (init?.signal) signals.push(init.signal);
      if (mode === 'offline') throw new TypeError('Failed to fetch');
      await new Promise<void>((resolve, reject) => {
        void engineArrives.then(resolve);
        init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
      });
      kept = true;
      return { arrayBuffer: async () => new ArrayBuffer(4) };
    },
  });
  return {
    api: module.exports as unknown as EngineApi,
    requests,
    invokes,
    signals,
    releaseEngine: () => releaseEngine(),
    failModel: () => failModel(),
    setEngine: (next: 'held' | 'offline') => {
      mode = next;
    },
    /** Another window has downloaded the engine: the app keeps it now. */
    keepElsewhere: () => {
      kept = true;
    },
  };
}

async function flush(rounds = 20) {
  for (let i = 0; i < rounds; i++) await new Promise((done) => setImmediate(done));
}

test('the model download is done only once the engine is here too', async () => {
  const { api, releaseEngine } = await desktopCutout('held');
  const download = api.downloadCutoutModel();
  await flush();
  assert.equal(api.getCutoutStatus().phase, 'downloading', 'the model alone is not ready');
  releaseEngine();
  await download;
  assert.equal(api.getCutoutStatus().phase, 'ready');
});

test('an engine that cannot be had leaves the download failed, with a plain message', async () => {
  const { api } = await desktopCutout('offline');
  await assert.rejects(api.downloadCutoutModel(), /one-time download/);
  assert.equal(api.getCutoutStatus().phase, 'failed');
  assert.match(api.getCutoutStatus().error ?? '', /Connect to the internet and try again/);
});

test("Stop ends the engine's download with the model's, here and in the app", async () => {
  const { api, invokes, signals } = await desktopCutout('held');
  const download = api.downloadCutoutModel();
  await flush();
  api.stopCutoutDownload();
  // Bounded, so an engine download that carries on fails here instead of hanging.
  const ended = await Promise.race([
    download.then(() => 'finished', () => 'ended'),
    new Promise<string>((done) => setTimeout(() => done('still downloading'), 2_000)),
  ]);
  assert.equal(ended, 'ended', 'the download ended at Stop');
  await flush();
  assert.ok(signals[0]?.aborted, "the page's request for the engine was ended");
  assert.ok(
    invokes.some(({ cmd, args }) => cmd === 'abs_web_files_stop' && JSON.stringify(args).includes(ENGINE)),
    "the app's own download of the engine was told to stop"
  );
  assert.equal(api.getCutoutStatus().phase, 'missing', 'Download shows again, with nothing half done');
});

test('with the engine kept, the download is ready as soon as the model is', async () => {
  const { api, signals } = await desktopCutout('here');
  await api.downloadCutoutModel();
  assert.equal(api.getCutoutStatus().phase, 'ready');
  assert.equal(signals.length, 0, 'nothing was fetched');
});

test('a stored model without its engine is not ready, and Download fetches only the engine', async () => {
  // A restart after the engine's download was stopped or failed offline.
  const { api, requests, signals, releaseEngine } = await desktopCutout('held', { stored: true });
  await api.detectCutout();
  assert.equal(api.getCutoutStatus().phase, 'missing', 'not "Everything needed is on this computer"');
  assert.equal(api.getCutoutStatus().total, ENGINE_BYTES, 'the download it offers is the engine alone');

  const download = api.downloadCutoutModel();
  await flush();
  assert.equal(api.getCutoutStatus().phase, 'downloading');
  assert.equal(signals.length, 1, 'the engine was asked for');
  assert.deepEqual(requests, [], 'the stored model is not downloaded again');
  releaseEngine();
  await download;
  assert.equal(api.getCutoutStatus().phase, 'ready');
  assert.equal(api.getCutoutStatus().received, ENGINE_BYTES);
});

test('Download with the model stored and the engine out of reach fails plainly instead of saying it is done', async () => {
  const { api } = await desktopCutout('offline', { stored: true });
  await assert.rejects(api.downloadCutoutModel(), /one-time download/);
  assert.equal(api.getCutoutStatus().phase, 'failed');
});

test('the download offered counts the engine when it is missing, and not when it is kept', async () => {
  const both = await desktopCutout('held');
  await both.api.detectCutout();
  const model = both.api.getCutoutStatus().model!;
  assert.equal(both.api.getCutoutStatus().total, model.bytes + ENGINE_BYTES);
  const modelOnly = await desktopCutout('here');
  await modelOnly.api.detectCutout();
  assert.equal(modelOnly.api.getCutoutStatus().total, model.bytes);
  const neither = await desktopCutout('here', { stored: true });
  await neither.api.detectCutout();
  assert.equal(neither.api.getCutoutStatus().phase, 'ready');
});

test("a model download that fails stops the engine's too, so nothing goes on behind the card", async () => {
  const { api, invokes, signals, failModel } = await desktopCutout('held', { modelFails: true });
  const download = api.downloadCutoutModel();
  await flush();
  assert.equal(signals.length, 1, "the engine's download is under way");
  failModel();
  await assert.rejects(download);
  await flush();
  assert.equal(api.getCutoutStatus().phase, 'failed');
  assert.ok(signals[0]?.aborted, "the page's request for the engine was ended");
  assert.ok(invokes.some(({ cmd }) => cmd === 'abs_web_files_stop'), "and the app's own download of it");
});

test('Stop after the model is in offers only what is left: the engine', async () => {
  const { api } = await desktopCutout('held');
  const download = api.downloadCutoutModel();
  await flush();
  // The model is in; the engine is still on its way.
  api.stopCutoutDownload();
  await assert.rejects(download);
  assert.equal(api.getCutoutStatus().phase, 'missing');
  assert.equal(api.getCutoutStatus().total, ENGINE_BYTES, 'the card offers the engine alone');
});

test("the remover stops offering the engine once Quick start's model has brought it, with nothing more asked of the network", async () => {
  const { api, invokes, releaseEngine } = await desktopCutout('held', { stored: true });
  await api.detectCutout();
  assert.equal(api.getCutoutStatus().phase, 'missing');
  assert.equal(api.getCutoutStatus().total, ENGINE_BYTES, 'only the engine to download');
  // Quick start downloads the engine, in the same page.
  const quickStart = api.engineHere();
  await flush();
  releaseEngine();
  assert.equal(await quickStart, true);
  await flush();
  assert.equal(api.getCutoutStatus().phase, 'ready', 'nothing left to offer');
  assert.equal(invokes.filter((call) => call.cmd === 'abs_web_files_resume').length, 1, "one download, Quick start's");
});

test('a remover that failed for want of the engine is ready once Quick start brings it, or another window has', async () => {
  for (const how of ['Quick start in this page', 'another window'] as const) {
    const cutout = await desktopCutout('offline', { stored: true });
    await cutout.api.detectCutout();
    await assert.rejects(cutout.api.downloadCutoutModel(), (error: Error) => error.name === 'EngineMissingError', how);
    assert.equal(cutout.api.getCutoutStatus().phase, 'failed', `${how}: Try again`);
    if (how === 'Quick start in this page') {
      cutout.setEngine('held');
      const quickStart = cutout.api.engineHere();
      await flush();
      cutout.releaseEngine();
      assert.equal(await quickStart, true);
    } else {
      cutout.keepElsewhere();
      // As the panel asks each time it opens.
      await cutout.api.recheckCutout();
    }
    await flush();
    assert.equal(cutout.api.getCutoutStatus().phase, 'ready', `${how}: nothing left to fetch`);
  }
});

