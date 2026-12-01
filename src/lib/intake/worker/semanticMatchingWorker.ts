// The matching worker. Downloads and keeps the model's files, and runs the
// model once Quick start asks for a match, all off the page's thread.
//
// The model runtime is a separate file (template-matching-runtime.js) loaded
// on the first match, so downloading never brings in onnxruntime and a window
// that never matches never fetches it. Both are written into
// public/template-matching/ by scripts/build-template-matching.mjs; the
// runtime's WebAssembly is the background remover's copy in public/cutout/ort/,
// the same onnxruntime-web version.

import { deleteAllFiles, downloadFiles, DownloadStoppedError, storedState, type DownloadGate } from '../semanticStore';
import { fileUrl, type SemanticModelFile } from '../semanticModel';
import type { SemanticRuntime } from './semanticRuntime';
import { failureCode, type LoadDone, type WorkerRequest, type WorkerResponse } from './semanticProtocol';

// The DOM library has no worker scope type; this is the part used here.
declare const self: {
  location: Location;
  postMessage(message: unknown, transfer?: Transferable[]): void;
  onmessage: ((event: MessageEvent<WorkerRequest>) => void) | null;
};

interface LockManagerLike {
  request<T>(name: string, options: { ifAvailable?: boolean }, callback: (lock: unknown) => Promise<T>): Promise<T>;
  request<T>(name: string, callback: (lock: unknown) => Promise<T>): Promise<T>;
}

const DOWNLOAD_LOCK = 'osg-template-matching-download';
/**
 * Progress goes to the page at most this often. Once per network chunk was
 * thousands of messages, each one drawing Quick start again: frames took
 * 135 ms instead of 17 for the whole download.
 */
const PROGRESS_MS = 300;

/** A download in progress: how to stop it, and whether the page has it held still. */
interface Running {
  controller: AbortController;
  held: boolean;
  release: (() => void) | null;
}
const downloads = new Map<number, Running>();
let runtime: Promise<SemanticRuntime> | null = null;

function gateOf(running: Running): DownloadGate {
  return {
    held: () => running.held,
    released: () =>
      running.held
        ? new Promise<void>((resolve) => {
            const before = running.release;
            running.release = () => {
              before?.();
              resolve();
            };
          })
        : Promise.resolve(),
  };
}

function post(message: WorkerResponse, transfer: Transferable[] = []): void {
  self.postMessage(message, transfer);
}

function loadRuntime(): Promise<SemanticRuntime> {
  runtime ??= (async () => {
    const url = new URL('./template-matching-runtime.js', self.location.href).href;
    const module = (await import(/* webpackIgnore: true */ url)) as typeof import('./semanticRuntime');
    return module.createRuntime(new URL('../cutout/ort/', self.location.href).href);
  })();
  return runtime.catch((error) => {
    runtime = null;
    throw error;
  });
}

/** The first `dims` numbers, made unit length again, as the model card says to. */
function truncate(vector: Float32Array, dims: number): Float32Array {
  const out = vector.slice(0, Math.min(dims, vector.length));
  let sum = 0;
  for (let i = 0; i < out.length; i++) sum += out[i] * out[i];
  const norm = Math.sqrt(sum);
  if (!(norm > 0) || !Number.isFinite(norm)) throw new Error('The model gave an empty answer');
  for (let i = 0; i < out.length; i++) out[i] /= norm;
  return out;
}

async function download(request: Extract<WorkerRequest, { type: 'download' }>, running: Running): Promise<void> {
  const signal = running.controller.signal;
  const urlsFor = (spec: SemanticModelFile) => {
    const mirror = request.mirror ? `${request.mirror.replace(/\/$/, '')}/${spec.path}` : null;
    return mirror ? [mirror, fileUrl(spec.path)] : [fileUrl(spec.path)];
  };
  let last = 0;
  const run = () =>
    downloadFiles(request.files, {
      urlsFor,
      signal,
      gate: gateOf(running),
      onProgress: ({ received, total }) => {
        const now = performance.now();
        if (received < total && now - last < PROGRESS_MS) return;
        last = now;
        post({ id: request.id, type: 'progress', received, total });
      },
    });
  const locks = (navigator as Navigator & { locks?: LockManagerLike }).locks;
  if (!locks?.request) return run();
  // One window downloads; another one waits for it and then finds the files
  // already here, rather than fetching the same 300 MB twice.
  const ran = await locks.request(DOWNLOAD_LOCK, { ifAvailable: true }, async (lock) => {
    if (!lock) return false;
    await run();
    return true;
  });
  if (ran) return;
  const state = await storedState(request.files);
  post({ id: request.id, type: 'progress', received: state.received, total: state.total, elsewhere: true });
  await new Promise<void>((resolve, reject) => {
    const stop = () => reject(new DownloadStoppedError());
    signal.addEventListener('abort', stop, { once: true });
    locks.request(DOWNLOAD_LOCK, async () => {
      signal.removeEventListener('abort', stop);
      if (signal.aborted) return reject(new DownloadStoppedError());
      try {
        await run();
        resolve();
      } catch (error) {
        reject(error);
      }
    }).catch(reject);
  });
}

function failure(id: number, error: unknown): WorkerResponse {
  const message = error instanceof Error ? error.message : String(error);
  return { id, type: 'failed', error: message, code: failureCode(error) };
}

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const request = event.data;
  try {
    switch (request.type) {
      case 'state':
        post({ id: request.id, type: 'done', result: await storedState(request.files) });
        return;
      case 'download': {
        const running: Running = { controller: new AbortController(), held: false, release: null };
        downloads.set(request.id, running);
        try {
          await download(request, running);
        } finally {
          downloads.delete(request.id);
        }
        post({ id: request.id, type: 'done', result: null });
        return;
      }
      case 'stop':
        downloads.get(request.target)?.controller.abort();
        post({ id: request.id, type: 'done', result: null });
        return;
      case 'hold': {
        const running = downloads.get(request.target);
        if (running) {
          running.held = request.held;
          if (!request.held) {
            const release = running.release;
            running.release = null;
            release?.();
          }
        }
        post({ id: request.id, type: 'done', result: null });
        return;
      }
      case 'remove': {
        downloads.forEach((running) => running.controller.abort());
        const loaded = runtime;
        runtime = null;
        await (await loaded?.catch(() => null))?.dispose();
        await deleteAllFiles();
        post({ id: request.id, type: 'done', result: null });
        return;
      }
      case 'load': {
        const started = performance.now();
        await loadRuntime();
        post({ id: request.id, type: 'done', result: { ms: Math.round(performance.now() - started) } satisfies LoadDone });
        return;
      }
      case 'texts': {
        const model = await loadRuntime();
        const vectors = (await model.embedTexts(request.texts)).map((v) => truncate(v, request.dims));
        post({ id: request.id, type: 'done', result: vectors }, vectors.map((v) => v.buffer as ArrayBuffer));
        return;
      }
      case 'image': {
        const model = await loadRuntime();
        const vector = truncate(await model.embedImage({ src: request.src }, request.softTokens), request.dims);
        post({ id: request.id, type: 'done', result: vector }, [vector.buffer as ArrayBuffer]);
        return;
      }
      case 'dispose': {
        const loaded = runtime;
        runtime = null;
        await (await loaded?.catch(() => null))?.dispose();
        post({ id: request.id, type: 'done', result: null });
        return;
      }
    }
  } catch (error) {
    post(failure(request.id, error));
  }
};
