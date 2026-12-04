import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import { runInNewContext } from 'node:vm';
import type { build as Esbuild } from 'esbuild';
import { failureCode, type WorkerRequest } from '@/lib/intake/worker/semanticProtocol';
import { DownloadStoppedError, MissingFileError, NoRoomError } from '@/lib/intake/semanticStore';
import { BANK_SCHEMA, DESCRIPTOR_VERSION, MATCHING, QUERY_PREFIX, catalogFingerprint, encodeVector } from '@/lib/intake/templateSemantics';
import { SEMANTIC_MODEL } from '@/lib/intake/semanticModel';

const { build } = createRequire(path.join(process.cwd(), 'package.json'))('esbuild') as { build: typeof Esbuild };

// The real controller, with the model's file store controlled by each test.
// The module, and the engine's own engineHere beside it as the background
// remover calls it, in the same page: one copy of src/lib/onnxEngine.ts for both.
const source = build({
  stdin: {
    contents: "export * from './src/lib/intake/semanticMatching'; export { engineHere } from './src/lib/onnxEngine';",
    resolveDir: process.cwd(),
    loader: 'ts',
    sourcefile: 'matching-test-entry.ts',
  },
  absWorkingDir: process.cwd(),
  bundle: true,
  format: 'cjs',
  platform: 'node',
  write: false,
  alias: { '@': path.join(process.cwd(), 'src') },
  plugins: [{
    name: 'matching-test-store',
    setup(builder) {
      builder.onResolve({ filter: /^\.\/semanticStore$/ }, () => ({ path: 'store', namespace: 'matching-test' }));
      builder.onLoad({ filter: /.*/, namespace: 'matching-test' }, () => ({
        contents: [
          'export async function storedState(files) { globalThis.testState.reads++; const total = files.reduce((s, f) => s + f.bytes, 0); return { complete: globalThis.testState.complete, received: globalThis.testState.complete ? total : 0, total }; }',
          'export async function storedBytes() { globalThis.testState.reads++; return globalThis.testState.complete ? 1000 : 0; }',
          'export async function deleteAllFiles() { globalThis.testState.deleted++; globalThis.testState.complete = false; }',
        ].join('\n'),
        loader: 'js',
      }));
    },
  }],
}).then((result) => result.outputFiles![0].text);

const DIMS = MATCHING.dims;
const CATALOG = [
  { id: 'template_budget', hash: 'aaaaaaaa' },
  { id: 'template_sleep', hash: 'bbbbbbbb' },
  { id: 'template_fitness', hash: 'cccccccc' },
];

/** A unit vector pointing at one axis, so similarities are easy to read. */
function axis(i: number): number[] {
  const v = new Array(DIMS).fill(0);
  v[i] = 1;
  return v;
}

function bank(catalog = CATALOG) {
  return {
    schema: BANK_SCHEMA,
    descriptorVersion: DESCRIPTOR_VERSION,
    model: {
      model: SEMANTIC_MODEL.model,
      modelRevision: SEMANTIC_MODEL.modelRevision,
      export: SEMANTIC_MODEL.export,
      exportRevision: SEMANTIC_MODEL.exportRevision,
      dtype: SEMANTIC_MODEL.dtype,
    },
    runtime: 'test',
    dims: DIMS,
    queryPrefix: QUERY_PREFIX,
    encoding: 'int8',
    catalog: catalogFingerprint(catalog),
    templates: catalog.map((item, i) => ({ id: item.id, hash: item.hash, ...encodeVector(axis(i)) })),
  };
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const flush = () => new Promise<void>((resolve) => setImmediate(resolve));
async function until(condition: () => boolean, what: string, ms = 1000): Promise<void> {
  for (let i = 0; i < ms / 5; i++) {
    if (condition()) return;
    await wait(5);
  }
  assert.fail(`timed out waiting for ${what}`);
}

interface Options {
  /** The Settings switch: on, off, or never touched (the default, which is on). */
  enabled?: boolean;
  complete?: boolean;
  gpu?: boolean;
  /** The engine's brand, as navigator.userAgentData reports it; null for an engine without one. */
  engine?: string | null;
  /** navigator.userAgent, for an engine without userAgentData (Safari, Firefox). */
  userAgent?: string;
  /** navigator.maxTouchPoints: an iPad says it is a Mac, and has these. */
  touchPoints?: number;
  online?: boolean;
  hidden?: boolean;
  /** Downloads answer only when the test says so. */
  holdDownload?: boolean;
  /** Requests to the model of these kinds answer only when the test says so (answerModel). */
  holdModel?: Array<'load' | 'texts' | 'image'>;
  /** The design data arrives only when the test says so (releaseBank). */
  holdBank?: boolean;
  bankFile?: unknown;
  /** How the server and the browser's store answer for the bank, by cache mode: a body, or 'fail'. */
  bankFetch?: (cache: string | undefined) => unknown;
  /** The worker fails to start (its script did not load) when the model is asked for. */
  workerFails?: () => boolean;
  /** A model load answers that it failed, as onnxruntime's does when its engine didn't load. */
  loadFails?: () => boolean;
  /**
   * The desktop app, where onnxruntime's engine is downloaded the first time
   * (src/lib/onnxEngine.ts): 'here' once kept, 'offline' while it can't be had,
   * 'held' while its download waits for releaseEngine. The test changes it
   * with setEngine.
   */
  desktop?: 'here' | 'offline' | 'held';
  /** The browser's Data Saver is on. */
  saveData?: boolean;
}

async function controller(options: Options = {}) {
  const state = { complete: !!options.complete, reads: 0, deleted: 0, adapterCalls: 0 };
  const stored = new Map<string, string>();
  if (options.enabled !== undefined) stored.set('open-screenshot-generator.template-matching', options.enabled ? '1' : '0');
  const requests: WorkerRequest[] = [];
  const workers: TestWorker[] = [];
  let desktopEngine = options.desktop;
  const engineFetches: string[] = [];
  let releaseEngine: () => void = () => undefined;
  const engineArrives = new Promise<void>((resolve) => (releaseEngine = () => resolve()));
  /** The commands sent to the desktop app, and whether an engine request was ended. */
  const invokes: string[] = [];
  let engineAborted = false;
  /** While set, the desktop app's answer to which engine files are missing waits for answerMissing. */
  let missingHeld = false;
  const missingWaiters: Array<() => void> = [];
  const fetches: Array<{ url: string; cache?: string }> = [];
  let finishDownload: (() => void) | undefined;
  const heldAnswers: Array<() => void> = [];
  let releaseBank: () => void = () => undefined;
  const bankArrives = options.holdBank ? new Promise<void>((resolve) => (releaseBank = () => resolve())) : Promise.resolve();

  class TestWorker {
    onmessage: ((event: { data: unknown }) => void) | null = null;
    onerror: ((event: { message: string }) => void) | null = null;
    terminated = false;
    private heldDownload: number | null = null;
    constructor(readonly url: string) {
      workers.push(this);
    }
    terminate() {
      this.terminated = true;
    }
    private reply(data: unknown) {
      queueMicrotask(() => {
        if (!this.terminated) this.onmessage?.({ data });
      });
    }
    /** A request to the model answers now, or once the test says so for a kind it holds. A worker that ended by then says nothing. */
    private model(type: 'load' | 'texts' | 'image', answer: () => void) {
      if (options.holdModel?.includes(type)) heldAnswers.push(answer);
      else answer();
    }
    postMessage(request: WorkerRequest) {
      requests.push(request);
      const done = (result: unknown) => this.reply({ id: request.id, type: 'done', result });
      switch (request.type) {
        case 'download':
          this.reply({ id: request.id, type: 'progress', received: 10, total: 100 });
          finishDownload = () => {
            state.complete = true;
            done(null);
          };
          this.heldDownload = request.id;
          if (!options.holdDownload) finishDownload();
          break;
        case 'stop':
          if (this.heldDownload !== null) this.reply({ id: this.heldDownload, type: 'failed', error: 'The download was paused', code: 'stopped' });
          done(null);
          break;
        case 'load':
          if (options.loadFails?.()) {
            this.reply({ id: request.id, type: 'failed', error: 'no available backend found' });
            break;
          }
          if (options.workerFails?.()) {
            queueMicrotask(() => this.onerror?.({ message: 'net::ERR_INTERNET_DISCONNECTED' }));
            break;
          }
          this.model('load', () => done({ ms: 1 }));
          break;
        case 'texts':
          // The query "money" lands on the first template, anything else on the second.
          this.model('texts', () => done(request.texts.map((t) => new Float32Array(axis(t.includes('money') ? 0 : 1)))));
          break;
        case 'image':
          this.model('image', () => done(new Float32Array(axis(2))));
          break;
        default:
          done(null);
      }
    }
  }

  const listeners: Record<string, Array<() => void>> = {};
  const listen = (name: string, listener: () => void) => void (listeners[name] ??= []).push(listener);
  const fire = (name: string) => (listeners[name] ?? []).forEach((listener) => listener());
  const window: Record<string, unknown> = {
    localStorage: {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => void stored.set(key, value),
      removeItem: (key: string) => void stored.delete(key),
    },
    addEventListener: listen,
  };
  if (options.desktop) {
    window.__TAURI_INTERNALS__ = {
      invoke: async (cmd: string) => {
        invokes.push(cmd);
        if (cmd === 'abs_web_files_missing' && missingHeld) await new Promise<void>((answer) => missingWaiters.push(answer));
        return cmd === 'abs_web_files_missing' && desktopEngine !== 'here' ? ['/cutout/ort/ort-wasm-simd-threaded.asyncify.wasm'] : cmd === 'abs_web_files_missing' ? [] : null;
      },
    };
  }
  const document = { visibilityState: options.hidden ? 'hidden' : 'visible', addEventListener: listen };
  const navigator: Record<string, unknown> = { onLine: options.online ?? true };
  if (options.gpu !== false) {
    navigator.gpu = {
      requestAdapter: async () => {
        state.adapterCalls++;
        return {};
      },
    };
  }
  const engine = options.engine === undefined ? 'Chromium' : options.engine;
  if (engine) navigator.userAgentData = { brands: [{ brand: 'Not A;Brand' }, { brand: engine }] };
  if (options.userAgent) navigator.userAgent = options.userAgent;
  if (options.touchPoints !== undefined) navigator.maxTouchPoints = options.touchPoints;
  if (options.saveData) navigator.connection = { saveData: true };

  const module = { exports: {} as Record<string, unknown> };
  const context = {
    module,
    exports: module.exports,
    process,
    console,
    queueMicrotask,
    setTimeout,
    clearTimeout,
    Float32Array,
    Worker: TestWorker,
    window,
    document,
    navigator,
    AbortController,
    fetch: async (url: string, init?: { cache?: string; signal?: AbortSignal }) => {
      if (url.endsWith('/cutout/ort/ort-wasm-simd-threaded.asyncify.wasm')) {
        engineFetches.push(url);
        if (desktopEngine === 'held') {
          await new Promise<void>((resolve, reject) => {
            void engineArrives.then(resolve);
            init?.signal?.addEventListener('abort', () => {
              engineAborted = true;
              reject(new Error('aborted'));
            });
          });
          desktopEngine = 'here';
        }
        if (desktopEngine !== 'here') throw new TypeError('Failed to fetch');
        return { ok: true, arrayBuffer: async () => new ArrayBuffer(4) };
      }
      fetches.push({ url, cache: init?.cache });
      await bankArrives;
      const body = options.bankFetch ? options.bankFetch(init?.cache) : options.bankFile === undefined ? bank() : options.bankFile;
      if (body === 'fail') throw new TypeError('Failed to fetch');
      return { ok: body !== null, json: async () => body };
    },
    atob,
    btoa,
    testState: state,
  };
  runInNewContext(await source, context);
  const api = module.exports as typeof import('@/lib/intake/semanticMatching');
  const setHidden = (hidden: boolean) => {
    document.visibilityState = hidden ? 'hidden' : 'visible';
    fire('visibilitychange');
  };
  return {
    api,
    state,
    stored,
    requests,
    workers,
    fetches,
    fire,
    setHidden,
    navigator,
    types: () => requests.map((r) => r.type),
    holds: () => requests.filter((r): r is Extract<WorkerRequest, { type: 'hold' }> => r.type === 'hold').map((r) => r.held),
    finishDownload: () => finishDownload?.(),
    engineFetches,
    invokes,
    engineAborted: () => engineAborted,
    /** The desktop app's engine: kept now, or out of reach. */
    setEngine: (state: 'here' | 'offline') => {
      desktopEngine = state;
    },
    /** The held engine download finishes, and the engine is kept. */
    releaseEngine: () => releaseEngine(),
    /** From now on the desktop app answers which engine files are missing only at answerMissing. */
    holdMissing: () => {
      missingHeld = true;
    },
    answerMissing: () => {
      missingHeld = false;
      missingWaiters.splice(0).forEach((answer) => answer());
    },
    /** Answers the held requests to the model; one whose worker ended meanwhile stays unanswered. */
    answerModel: () => heldAnswers.splice(0).forEach((answer) => answer()),
    releaseBank: () => releaseBank(),
    /** The app open with its designs, as the layout reports it, and nothing else. */
    appOpen: () => api.setMatchingApp({ open: true, catalog: CATALOG }),
    /** The app open with its designs, and Quick start on screen, as the hook reports it. */
    open: () => {
      api.setMatchingApp({ open: true, catalog: CATALOG });
      api.setMatchingScreen({ active: true, busy: false });
    },
  };
}

test("the worker reads a failure by its name, so the runtime's own copy of the store still means a file to download again", () => {
  // The runtime is a bundle of its own: its MissingFileError is another class
  // with the same name, which `instanceof` in the worker never matched.
  class RuntimeCopy extends Error {
    constructor() {
      super('Part of the model is missing from this device. Download it again');
      this.name = 'MissingFileError';
    }
  }
  assert.equal(new RuntimeCopy() instanceof MissingFileError, false);
  assert.equal(failureCode(new RuntimeCopy()), 'missing');
  assert.equal(failureCode(new MissingFileError('onnx/model_q4.onnx_data')), 'missing');
  assert.equal(failureCode(new DownloadStoppedError()), 'stopped');
  assert.equal(failureCode(new NoRoomError()), 'no-room');
  assert.equal(failureCode(Object.assign(new Error('no adapter'), { name: 'NoGpuError' })), 'no-gpu');
  assert.equal(failureCode(new Error('something else')), undefined);
  assert.equal(failureCode(null), undefined);
});

test('off, nothing happens: no worker, no fetch, no storage', async () => {
  const { api, workers, fetches, state, open } = await controller({ enabled: false });
  open();
  await wait(30);
  assert.equal(workers.length, 0);
  assert.equal(fetches.length, 0);
  assert.equal(state.reads, 0);
  assert.equal(api.getMatchingStatus().phase, 'off');
  assert.equal(await api.matchingBytesStored(), 0);
  assert.equal(state.reads, 0, 'asking how much is stored opened nothing either');
});

test('on by default, nothing happens until the app is open with its designs, then the model downloads without Quick start', async () => {
  const { api, workers, state, fetches, types, appOpen } = await controller();
  // Quick start mounted behind another view says so, as the hook does, and
  // the app is open with its designs still loading.
  api.setMatchingScreen({ active: false, busy: false });
  api.setMatchingApp({ open: true, catalog: null });
  await wait(30);
  assert.equal(workers.length, 0);
  assert.equal(state.reads, 0, 'not even the files were looked at');
  assert.equal(fetches.length, 0);
  assert.equal(api.getMatchingStatus().phase, 'off');
  appOpen();
  await until(() => api.getMatchingStatus().phase === 'ready', 'the download, done', 3000);
  assert.deepEqual(types(), ['download']);
  await flush();
  assert.equal(workers[0].terminated, true, 'no Quick start, so the worker ends with the download');
});

test('turned on in Settings, the model downloads in the background once things are quiet after the click', async () => {
  const { api, workers, state, types, appOpen } = await controller({ enabled: false });
  appOpen();
  await wait(60);
  assert.equal(workers.length, 0, 'off: nothing at all');
  assert.equal(state.reads, 0);
  api.enableMatching();
  await wait(api.QUIET_MS - 500);
  assert.equal(state.adapterCalls, 0, 'not straight after the click');
  await until(() => types().includes('download'), 'the download', 3000);
  assert.equal(state.adapterCalls, 1);
});

test('the app closing stops the download and ends the worker', async () => {
  const { api, types, workers, appOpen } = await controller({ enabled: true, holdDownload: true });
  appOpen();
  await until(() => types().includes('download'), 'the download');
  api.setMatchingApp({ open: false });
  await until(() => types().includes('stop'), 'the stop');
  await until(() => workers[0].terminated, 'the worker ending');
});

test('turned off or closed while the design data loads, the check ends there: the files are not looked at and the GPU is not asked', async () => {
  for (const how of ['turned off', 'closed'] as const) {
    const { api, state, workers, fetches, appOpen, releaseBank } = await controller({ holdBank: true });
    appOpen();
    await until(() => fetches.length === 1, 'the design data, asked for');
    if (how === 'turned off') api.disableMatching();
    else api.setMatchingApp({ open: false });
    releaseBank();
    await wait(api.QUIET_MS / 3);
    // Looking at the files opens their database, which creates it.
    assert.equal(state.reads, 0, `${how}: the files were looked at`);
    assert.equal(state.adapterCalls, 0, `${how}: the GPU was asked`);
    assert.equal(workers.length, 0, `${how}: a worker started`);
    assert.equal(api.getMatchingStatus().phase, 'off', how);
  }
});

test('the GPU is asked only with the page in front and a moment after the last input, Quick start or not', async () => {
  const { api, state, setHidden, appOpen } = await controller({ enabled: true, hidden: true });
  appOpen();
  await until(() => api.getMatchingStatus().phase === 'checking', 'checking');
  await wait(400);
  assert.equal(state.adapterCalls, 0, 'not while the page is hidden');
  api.noteMatchingInput();
  setHidden(false);
  await wait(api.QUIET_MS - 400);
  assert.equal(state.adapterCalls, 0, 'not straight after input');
  await until(() => state.adapterCalls === 1, 'the question to the GPU', 2000);
});

test('a download finishes on the device and the model is not loaded until a match is asked', async () => {
  const { api, types, open } = await controller({ enabled: true });
  open();
  await until(() => api.getMatchingStatus().phase === 'ready', 'ready');
  await wait(20);
  assert.deepEqual(types(), ['download']);
  assert.equal(api.getMatchingStatus().model, 'idle');
});

test('on by default, the model downloads without asking, and Settings still finds it once matching is off', async () => {
  const { api, types, stored, state, appOpen } = await controller();
  appOpen();
  await until(() => api.getMatchingStatus().phase === 'ready', 'ready', 3000);
  assert.deepEqual(types(), ['download']);
  assert.equal(stored.get(api.STORED_KEY), '1');
  api.disableMatching();
  const reads = state.reads;
  assert.equal(await api.matchingBytesStored(), 1000);
  assert.ok(state.reads > reads, 'the files were looked up');
});

test('without WebGPU it says so and starts nothing', async () => {
  const { api, workers, open } = await controller({ enabled: true, gpu: false });
  open();
  await until(() => api.getMatchingStatus().phase === 'unsupported', 'unsupported');
  assert.equal(workers.length, 0);
  assert.match(api.getMatchingStatus().error ?? '', /can't run the model/);
});

test('an engine it was not measured in keeps ordinary matching, unless asked to try', async () => {
  const { api, workers, state, fetches, open } = await controller({ enabled: true, engine: null });
  open();
  await until(() => api.getMatchingStatus().phase === 'unsupported', 'unsupported');
  assert.match(api.getMatchingStatus().error ?? '', /isn't available in this browser yet/);
  assert.equal(workers.length, 0);
  assert.equal(state.reads, 0);
  assert.equal(fetches.length, 0);

  const tried = await controller({ enabled: true, engine: null });
  tried.stored.set(tried.api.ANY_ENGINE_KEY, '1');
  tried.open();
  await until(() => tried.types().includes('download'), 'the download');
});

test("Safari, the Mac app, an iPad saying it is a Mac and Firefox keep ordinary matching: WebKit's compiler runs out of memory on the model", async () => {
  const agents = {
    'Safari on a Mac': ['Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.5 Safari/605.1.15', 0],
    "the Mac app's web view": ['Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)', 0],
    'an iPad': ['Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.5 Safari/605.1.15', 5],
    'Firefox on a Mac': ['Mozilla/5.0 (Macintosh; Intel Mac OS X 15.7; rv:146.0) Gecko/20100101 Firefox/146.0', 0],
  } as const;
  for (const [who, [userAgent, touchPoints]] of Object.entries(agents)) {
    const { api, types, open } = await controller({ enabled: true, engine: null, userAgent, touchPoints });
    open();
    await until(() => api.getMatchingStatus().phase === 'unsupported', `${who}: unsupported`);
    assert.match(api.getMatchingStatus().error ?? '', /isn't available in this browser yet/, who);
    assert.deepEqual(types(), [], `${who}: no worker, nothing downloaded`);
  }
});

test('offline it waits and says why', async () => {
  const { api, types, open } = await controller({ enabled: true, online: false });
  open();
  await until(() => api.getMatchingStatus().waitReason === 'offline', 'the offline note');
  assert.equal(api.getMatchingStatus().phase, 'waiting');
  assert.deepEqual(types(), []);
});

test('pause stops the download, resume starts it again', async () => {
  const { api, types, open } = await controller({ enabled: true, holdDownload: true });
  open();
  await until(() => types().includes('download'), 'the download');
  api.pauseDownload();
  await until(() => api.getMatchingStatus().phase === 'paused', 'paused');
  assert.deepEqual(types(), ['download', 'stop']);
  api.resumeDownload();
  await until(() => types().filter((t) => t === 'download').length === 2, 'the second download');
});

test('input holds a running download still, and it carries on once things are quiet', async () => {
  const { api, types, holds, open } = await controller({ enabled: true, holdDownload: true });
  open();
  await until(() => types().includes('download'), 'the download');
  api.noteMatchingInput();
  await flush();
  assert.deepEqual(holds(), [true]);
  // More input while held sends nothing more, and moves the moment it goes on.
  await wait(api.QUIET_MS / 2);
  api.noteMatchingInput();
  await wait(api.QUIET_MS - 200);
  assert.deepEqual(holds(), [true], 'still held a moment after the last input');
  await until(() => holds().length === 2, 'the release', 1500);
  assert.deepEqual(holds(), [true, false]);
  assert.equal(types().includes('stop'), false, 'held, never ended');
  assert.equal(api.getMatchingStatus().phase, 'downloading');
});

test('a busy Quick start holds the download; leaving Quick start keeps it going, and the worker ends once it is done', async () => {
  const { api, types, holds, workers, open, finishDownload } = await controller({ enabled: true, holdDownload: true });
  open();
  await until(() => types().includes('download'), 'the download');
  api.setMatchingScreen({ busy: true });
  await flush();
  assert.deepEqual(holds(), [true]);
  api.setMatchingScreen({ busy: false });
  await until(() => holds().length === 2, 'the release', 2500);
  assert.equal(workers[0].terminated, false, 'holding keeps the worker');
  api.setMatchingScreen({ active: false });
  await wait(50);
  assert.equal(types().includes('stop'), false, 'leaving Quick start keeps the download');
  assert.equal(workers[0].terminated, false);
  finishDownload();
  await until(() => api.getMatchingStatus().phase === 'ready', 'ready');
  await until(() => workers[0].terminated, 'the worker ending, with no Quick start to need it');
});

test('outside Quick start neither input nor a hidden page holds the download', async () => {
  const { api, types, holds, setHidden, appOpen } = await controller({ enabled: true, holdDownload: true });
  appOpen();
  await until(() => types().includes('download'), 'the download');
  api.noteMatchingInput();
  setHidden(true);
  await wait(api.QUIET_MS / 2);
  assert.deepEqual(holds(), []);
  assert.equal(types().includes('stop'), false);
  assert.equal(api.getMatchingStatus().phase, 'downloading');
});

test('switching off mid-download ends the worker and keeps the files', async () => {
  const { api, workers, state, types, open } = await controller({ enabled: true, holdDownload: true });
  open();
  await until(() => types().includes('download'), 'the download');
  api.disableMatching();
  await flush();
  assert.equal(workers[0].terminated, true);
  assert.equal(api.getMatchingStatus().phase, 'off');
  assert.equal(state.deleted, 0);
});

test('removing deletes the model and turns matching off, nothing else', async () => {
  const { api, state, stored, open } = await controller({ enabled: true, complete: true });
  open();
  await until(() => api.getMatchingStatus().phase === 'ready', 'ready');
  await api.removeMatchingModel();
  assert.equal(state.deleted, 1);
  assert.equal(stored.get(api.STORED_KEY), undefined);
  assert.equal(stored.get('open-screenshot-generator.template-matching'), '0');
  assert.equal(api.getMatchingStatus().phase, 'off');
});

test('a match reads the search and at most three screenshots spread over the set', async () => {
  const { api, requests, open } = await controller({ enabled: true, complete: true });
  open();
  await until(() => api.getMatchingStatus().phase === 'ready', 'ready');
  const shots = ['a', 'b', 'c', 'd', 'e'].map((key) => ({ key, src: `data:image/jpeg;base64,${key}` }));
  const signals = (await api.computeSignals({ query: 'money app', shots, catalog: CATALOG }))!;
  assert.deepEqual(requests.map((r) => r.type), ['load', 'texts', 'image', 'image', 'image']);
  assert.deepEqual(requests.filter((r) => r.type === 'image').map((r) => (r as { src: string }).src.slice(-1)), ['a', 'c', 'e']);
  assert.equal((requests.find((r) => r.type === 'texts') as { texts: string[] }).texts[0], `${QUERY_PREFIX}money app`);
  assert.ok(signals.query!.get('template_budget')! > 0.99);
  assert.ok(signals.shots!.get('template_fitness')! > 0.99);
  assert.equal(signals.forQuery, 'money app');
  assert.equal(signals.forShots, 'a|c|e');
  // The same search and screenshots again are answered from memory.
  await api.computeSignals({ query: 'money app', shots, catalog: CATALOG });
  assert.equal(requests.length, 5);
});

test('nothing is asked of the model while the page is hidden or straight after input', async () => {
  const { api, types, setHidden, open } = await controller({ enabled: true, complete: true });
  open();
  await until(() => api.getMatchingStatus().phase === 'ready', 'ready');
  setHidden(true);
  const hidden = api.computeSignals({ query: 'money', shots: [], catalog: CATALOG });
  await wait(600);
  assert.deepEqual(types(), [], 'not while hidden');
  api.noteMatchingInput();
  setHidden(false);
  await wait(api.QUIET_MS - 300);
  assert.deepEqual(types(), [], 'not straight after input');
  await hidden;
  assert.deepEqual(types(), ['load', 'texts']);
  // A busy screen (files being read, a project being built) waits too.
  api.setMatchingScreen({ busy: true });
  const busy = api.computeSignals({ query: 'sleep', shots: [], catalog: CATALOG });
  await wait(400);
  assert.deepEqual(types(), ['load', 'texts']);
  api.setMatchingScreen({ busy: false });
  await busy;
  assert.deepEqual(types(), ['load', 'texts', 'texts']);
});

test('a model load under way when the page goes to the background stops there, and loads again once the page is back', async () => {
  const { api, types, workers, setHidden, open, answerModel } = await controller({ enabled: true, complete: true, holdModel: ['load'] });
  open();
  await until(() => api.getMatchingStatus().phase === 'ready', 'ready');
  let answered = false;
  const asked = api.computeSignals({ query: 'money', shots: [], catalog: CATALOG }).finally(() => (answered = true));
  await until(() => types().includes('load'), 'the load');
  assert.equal(api.getMatchingStatus().model, 'loading');
  setHidden(true);
  // Ending the worker is what stops a load under way, and frees its memory.
  assert.equal(workers[0].terminated, true, 'the load goes on in the background');
  assert.equal(api.getMatchingStatus().model, 'idle');
  answerModel();
  await wait(600);
  assert.equal(answered, false);
  assert.deepEqual(types(), ['load'], 'nothing else is asked while hidden');
  setHidden(false);
  await until(() => types().length === 2, 'the load again, in a new worker');
  assert.equal(workers.length, 2);
  answerModel();
  const signals = await asked;
  assert.deepEqual(types(), ['load', 'load', 'texts']);
  assert.ok(signals!.query!.get('template_budget')! > 0.99);
});

test("a screenshot being read when the page goes to the background stops there, that answer never counts, and it is read again once the page is back", async () => {
  const { api, types, workers, setHidden, open, answerModel } = await controller({ enabled: true, complete: true, holdModel: ['image'] });
  open();
  await until(() => api.getMatchingStatus().phase === 'ready', 'ready');
  const asked = api.computeSignals({ query: '', shots: [{ key: 'x', src: 'data:,' }], catalog: CATALOG });
  await until(() => types().includes('image'), 'the screenshot, asked for');
  setHidden(true);
  assert.equal(workers[0].terminated, true, 'the model goes on in the background');
  // The answer the ended worker would have given: it never arrives.
  answerModel();
  await wait(600);
  assert.deepEqual(types(), ['load', 'image']);
  setHidden(false);
  await until(() => types().length === 4, 'the model loaded again and the screenshot asked for again');
  assert.deepEqual(types(), ['load', 'image', 'load', 'image']);
  answerModel();
  const signals = await asked;
  assert.ok(signals!.shots!.get('template_fitness')! > 0.99);
});

test('a model left loaded after a match is let go when the page goes to the background, and loads again for the next match', async () => {
  const { api, types, workers, setHidden, open } = await controller({ enabled: true, complete: true });
  open();
  await until(() => api.getMatchingStatus().phase === 'ready', 'ready');
  await api.computeSignals({ query: 'money', shots: [], catalog: CATALOG });
  assert.equal(api.getMatchingStatus().model, 'ready');
  assert.equal(workers[0].terminated, false, 'kept for the next match while the page is in front');
  setHidden(true);
  // Behind other windows WebKit ends a page at a lower mark, and the model is most of it.
  assert.equal(workers[0].terminated, true, 'the loaded model stays in memory behind other windows');
  assert.equal(api.getMatchingStatus().model, 'idle');
  setHidden(false);
  const signals = await api.computeSignals({ query: 'sleep', shots: [], catalog: CATALOG });
  assert.equal(workers.length, 2);
  assert.deepEqual(types(), ['load', 'texts', 'load', 'texts']);
  assert.ok(signals!.query!.get('template_sleep')! > 0.99);
});

test('with Quick start open, a hidden page stops only the model: a download goes on', async () => {
  const { api, types, holds, workers, setHidden, open } = await controller({ enabled: true, holdDownload: true });
  open();
  await until(() => types().includes('download'), 'the download');
  setHidden(true);
  await wait(100);
  assert.equal(workers[0].terminated, false);
  assert.deepEqual(holds(), []);
  assert.equal(types().includes('stop'), false);
  assert.equal(api.getMatchingStatus().phase, 'downloading');
});

test('an answer that arrives after Quick start closed never counts', async () => {
  const { api, open } = await controller({ enabled: true, complete: true });
  open();
  await until(() => api.getMatchingStatus().phase === 'ready', 'ready');
  const late = api.computeSignals({ query: 'sleep', shots: [{ key: 'x', src: 'data:,' }], catalog: CATALOG });
  api.setMatchingScreen({ active: false });
  await assert.rejects(late, (error: Error) => error.name === 'MatchingCancelled');
  let cancelled = false;
  open();
  const dropped = api.computeSignals({ query: 'another', shots: [], catalog: CATALOG }, () => cancelled);
  cancelled = true;
  await assert.rejects(dropped, (error: Error) => error.name === 'MatchingCancelled');
});

test('template vectors made for another catalog stop matching before anything downloads', async () => {
  const edited = CATALOG.map((item, i) => (i === 0 ? { ...item, hash: 'changed!' } : item));
  for (const complete of [false, true]) {
    const { api, types, state, open } = await controller({ enabled: true, complete, bankFile: bank(edited) });
    open();
    await until(() => api.getMatchingStatus().phase === 'unsupported', 'unsupported');
    assert.equal(api.getMatchingStatus().bank, 'stale');
    assert.match(api.getMatchingStatus().error ?? '', /design list changed/);
    await wait(50);
    assert.deepEqual(types(), [], 'nothing downloaded and nothing asked of the model');
    assert.equal(state.adapterCalls, 0);
    assert.equal(await api.computeSignals({ query: 'money', shots: [], catalog: CATALOG }), null);
  }
});

test('offline, the copy of the design data the browser kept still counts', async () => {
  const { api, fetches, open } = await controller({
    enabled: true,
    complete: true,
    bankFetch: (cache) => (cache === 'force-cache' ? bank() : 'fail'),
  });
  open();
  await until(() => api.getMatchingStatus().phase === 'ready', 'ready');
  assert.equal(api.getMatchingStatus().bank, 'ok');
  assert.deepEqual(fetches.map((f) => f.cache), ['no-cache', 'force-cache']);
  const signals = await api.computeSignals({ query: 'money', shots: [], catalog: CATALOG });
  assert.ok(signals!.query!.get('template_budget')! > 0.99);
});

test('offline, a model that cannot start says so, and starts again back online', async () => {
  let online = true;
  const { api, navigator, fire, types, open } = await controller({ enabled: true, complete: true, workerFails: () => !online });
  open();
  await until(() => api.getMatchingStatus().phase === 'ready', 'ready');
  online = false;
  navigator.onLine = false;
  await assert.rejects(api.computeSignals({ query: 'money', shots: [], catalog: CATALOG }));
  assert.equal(api.getMatchingStatus().model, 'failed');
  assert.match(api.getMatchingStatus().error ?? '', /offline/);
  online = true;
  navigator.onLine = true;
  fire('online');
  assert.equal(api.getMatchingStatus().model, 'idle', 'cleared for the next request');
  assert.equal(api.getMatchingStatus().error, null);
  const signals = await api.computeSignals({ query: 'money', shots: [], catalog: CATALOG });
  assert.ok(signals!.query!.get('template_budget')! > 0.99);
  assert.deepEqual(types().filter((t) => t === 'load'), ['load', 'load']);
});

test('design data that cannot be read at all says so, and is tried again back online', async () => {
  let online = false;
  const { api, fire, types, open } = await controller({
    enabled: true,
    bankFetch: () => (online ? bank() : 'fail'),
  });
  open();
  await until(() => api.getMatchingStatus().phase === 'failed', 'failed');
  assert.equal(api.getMatchingStatus().bank, 'unreachable');
  assert.match(api.getMatchingStatus().error ?? '', /didn't load/);
  assert.deepEqual(types(), [], 'no download without the design data');
  online = true;
  fire('online');
  await until(() => types().includes('download'), 'the download', 3000);
  assert.equal(api.getMatchingStatus().bank, 'ok');
});

/** How a search ends within `ms`: answered, refused, or still waiting (bounded, so a search stuck on a download fails here). */
function searchedWithin(api: typeof import('@/lib/intake/semanticMatching'), ms: number): Promise<string> {
  return Promise.race([
    api.computeSignals({ query: 'money app', shots: [], catalog: CATALOG }).then(
      () => 'answered',
      () => 'refused'
    ),
    wait(ms).then(() => 'still waiting'),
  ]);
}

test('in the desktop app a model without its engine is not ready: offline nothing downloads, back online the engine does, then it loads', async () => {
  const { api, types, open, engineFetches, releaseEngine, navigator, fire } = await controller({ enabled: true, complete: true, desktop: 'held', online: false });
  open();
  await until(() => api.getMatchingStatus().waitReason === 'offline', 'waiting, offline');
  assert.equal(api.getMatchingStatus().phase, 'waiting', 'not ready with the files alone');
  // A search meanwhile neither downloads the engine nor starts the model: it
  // answers at once.
  assert.equal(await searchedWithin(api, 2_000), 'refused');
  assert.equal(engineFetches.length, 0);
  assert.deepEqual(types(), []);

  navigator.onLine = true;
  fire('online');
  await until(() => engineFetches.length === 1, 'the engine downloads back online', 3000);
  assert.equal(api.getMatchingStatus().phase, 'downloading');
  releaseEngine();
  await until(() => api.getMatchingStatus().phase === 'ready', 'ready once the engine is here');
  await api.computeSignals({ query: 'money app', shots: [], catalog: CATALOG });
  assert.deepEqual(types(), ['load', 'texts']);
});

test('with Data Saver on, a search downloads no engine; it downloads when told to', async () => {
  const { api, types, open, engineFetches, releaseEngine } = await controller({ enabled: true, complete: true, desktop: 'held', saveData: true });
  open();
  await until(() => api.getMatchingStatus().waitReason === 'save-data', 'waiting for Data Saver');
  assert.equal(await searchedWithin(api, 2_000), 'refused', 'the search answers at once');
  await wait(300);
  assert.equal(engineFetches.length, 0, 'the first search requested nothing');
  assert.deepEqual(types(), []);

  api.downloadDespiteDataSaver();
  await until(() => engineFetches.length === 1, 'the engine once told to', 3000);
  releaseEngine();
  await until(() => api.getMatchingStatus().phase === 'ready', 'ready');
});

test('switching matching off or pausing stops the engine download, in the desktop app too', async () => {
  for (const how of ['off', 'pause'] as const) {
    const { api, open, engineFetches, invokes, engineAborted } = await controller({ enabled: true, complete: true, desktop: 'held' });
    open();
    await until(() => engineFetches.length === 1, `the engine download (${how})`, 3000);
    assert.equal(api.getMatchingStatus().phase, 'downloading');
    if (how === 'off') api.disableMatching();
    else api.pauseDownload();
    await until(() => invokes.includes('abs_web_files_stop'), `the desktop app told to stop (${how})`);
    assert.equal(engineAborted(), true, `the request was ended (${how})`);
    assert.equal(api.getMatchingStatus().phase, how === 'off' ? 'off' : 'paused');
  }
});

test('Pause or Data Saver just as the files finish keeps the engine from downloading, until they allow it', async () => {
  for (const how of ['pause', 'save-data'] as const) {
    const { api, types, open, engineFetches, finishDownload, navigator, releaseEngine } = await controller({ enabled: true, desktop: 'held', holdDownload: true });
    open();
    await until(() => types().includes('download'), `the files download (${how})`);
    finishDownload();
    // At once, before the end of the files' download is handled.
    if (how === 'pause') api.pauseDownload();
    else navigator.connection = { saveData: true };
    await wait(600);
    assert.equal(engineFetches.length, 0, `no engine request (${how})`);
    if (how === 'pause') {
      assert.equal(api.getMatchingStatus().phase, 'paused');
      api.resumeDownload();
    } else {
      assert.equal(api.getMatchingStatus().waitReason, 'save-data');
      api.downloadDespiteDataSaver();
    }
    await until(() => engineFetches.length === 1, `the engine once allowed (${how})`, 3000);
    releaseEngine();
    await until(() => api.getMatchingStatus().phase === 'ready', `ready (${how})`);
  }
});

test('matching switched off while the engine is looked up, as the files finish, downloads no engine', async () => {
  const { api, types, open, engineFetches, finishDownload, invokes, holdMissing, answerMissing } = await controller({ enabled: true, desktop: 'held', holdDownload: true });
  open();
  await until(() => types().includes('download'), 'the files download');
  const lookups = () => invokes.filter((cmd) => cmd === 'abs_web_files_missing').length;
  const before = lookups();
  holdMissing();
  finishDownload();
  await until(() => lookups() > before, 'the engine looked up once the files are here');
  api.disableMatching();
  answerMissing();
  await wait(600);
  assert.equal(engineFetches.length, 0, 'no engine request');
  assert.ok(!invokes.includes('abs_web_files_resume'), 'and no word to the desktop app that it is wanted');
  assert.equal(api.getMatchingStatus().phase, 'off');
});

test("a model whose files are here is ready once the background remover has brought the engine, with nothing more asked of it", async () => {
  // Data Saver keeps Quick start from fetching the engine itself.
  const { api, open, engineFetches, releaseEngine } = await controller({ enabled: true, complete: true, desktop: 'held', saveData: true });
  open();
  await until(() => api.getMatchingStatus().waitReason === 'save-data', 'waiting, with the engine to come');
  assert.equal(api.getMatchingStatus().phase, 'waiting');
  // The background remover downloads it, in the same page.
  const remover = (api as unknown as { engineHere: () => Promise<boolean> }).engineHere();
  await until(() => engineFetches.length === 1, "the remover's download");
  releaseEngine();
  assert.equal(await remover, true);
  await until(() => api.getMatchingStatus().phase === 'ready', 'ready');
  assert.equal(engineFetches.length, 1, 'Quick start asked for nothing');
});

test('the download counts the engine, so it does not show done while the engine is still to come', async () => {
  const { api, types, open, engineFetches, finishDownload, releaseEngine } = await controller({ enabled: true, desktop: 'held', holdDownload: true });
  open();
  await until(() => types().includes('download'), 'the files download');
  finishDownload();
  await until(() => engineFetches.length === 1, 'the engine');
  const { received, total } = api.getMatchingStatus();
  assert.equal(total - received, 28_747_738, 'the engine is what is left');
  releaseEngine();
  await until(() => api.getMatchingStatus().phase === 'ready', 'ready');
});

test('a model download that finishes brings its engine in the same go, so a search works offline after', async () => {
  const { api, types, open, engineFetches, releaseEngine, finishDownload, navigator, fire } = await controller({ enabled: true, desktop: 'held', holdDownload: true });
  open();
  await until(() => types().includes('download'), 'the files download');
  finishDownload();
  await until(() => engineFetches.length === 1, 'the engine after the files');
  assert.equal(api.getMatchingStatus().phase, 'downloading', 'not ready with the files alone');
  releaseEngine();
  await until(() => api.getMatchingStatus().phase === 'ready', 'ready');
  navigator.onLine = false;
  fire('offline');
  await api.computeSignals({ query: 'money app', shots: [], catalog: CATALOG });
  assert.ok(types().includes('load'), 'the model loaded offline');
});

test('a model load that failed gets a new worker on the next try, since onnxruntime never starts again in the old one', async () => {
  let failing = true;
  const { api, open, workers, types } = await controller({ enabled: true, complete: true, loadFails: () => failing });
  open();
  await until(() => api.getMatchingStatus().phase === 'ready', 'ready');
  await assert.rejects(api.computeSignals({ query: 'money app', shots: [], catalog: CATALOG }));
  const first = workers.at(-1)!;
  assert.equal(first.terminated, true, 'the worker the load failed in was ended');

  failing = false;
  await api.computeSignals({ query: 'money app', shots: [], catalog: CATALOG });
  assert.notEqual(workers.at(-1), first, 'the next load ran in a new worker');
  assert.deepEqual(types().slice(-2), ['load', 'texts']);
});
