// The page's side of the background remover: one worker per window
// (worker/cutoutWorker.ts), which model this computer uses, whether it is
// downloaded, and the cut itself.
//
// A cut comes in up to two steps. On a Mac with macOS 14 or later, Apple's
// subject lifting answers first, in a few hundredths of a second (vision.ts);
// then BiRefNet's mask replaces it once the model is downloaded and loaded,
// which takes a few seconds on a GPU. Anywhere else the model's mask is the
// first and only step. A picture on a plain colour is cut by colour too
// (colorKey.ts), so a logo comes out right even before the model is here.
//
// The engine that runs the model (onnxruntime-web's WebAssembly) is downloaded
// the first time too in the desktop app, outside the App Store
// (src/lib/onnxEngine.ts). A model download is done once both are here, Stop
// stops both, and the engine is made sure of before the worker loads a model.
//
// Apple's WebKit never runs the model (`onnxRunsHere`): the Mac app cuts with
// Apple's subject cut-out alone, and Safari, iPhones and iPads with the colour
// cut, with no download offered. A model downloaded there before stays unused.

import { useSyncExternalStore } from 'react';
import { withBasePath } from '@/lib/basePath';
import { isTauri } from '@/lib/desktop';
import { ENGINE_BYTES, engineHere, engineKept, onEngineKept, onnxRunsHere } from '@/lib/onnxEngine';
import { FIRST_BYTES_MS } from './agentWords';
import { modelFor, type CutoutModelSpec } from './models';
import { deleteModel, hasModel, PIECE_MISSING, storedModels } from './modelStore';
import { scaleRgba, workingSize, type WorkingPicture } from './picture';
import { VISION_SIDE, visionAvailable, visionMask } from './vision';
import type { CutDone, CutoutEngine, LoadDone, RenderDone, RenderSettings, WorkerRequest, WorkerResponse } from './worker/protocol';

export type { CutoutEngine, RenderSettings } from './worker/protocol';

export type ModelPhase = 'unknown' | 'missing' | 'downloading' | 'loading' | 'ready' | 'failed';

export interface CutoutStatus {
  phase: ModelPhase;
  /** The model this computer uses, once known. */
  model: CutoutModelSpec | null;
  /** Where the loaded model runs. */
  device: 'webgpu' | 'wasm' | null;
  /** Apple's subject cut-out is here (Mac, macOS 14 and later). */
  vision: boolean;
  /** Of `total`, the bytes downloaded so far. */
  received: number;
  /**
   * What the download takes: the model unless it's stored, and in the desktop
   * app its engine unless that's kept (src/lib/onnxEngine.ts).
   */
  total: number;
  /** Why the model is not ready, in words for the user. */
  error: string | null;
}

let status: CutoutStatus = { phase: 'unknown', model: null, device: null, vision: false, received: 0, total: 0, error: null };
const listeners = new Set<() => void>();

function setStatus(patch: Partial<CutoutStatus>): void {
  status = { ...status, ...patch };
  listeners.forEach((listener) => listener());
}

export function getCutoutStatus(): CutoutStatus {
  return status;
}

export function subscribeCutoutStatus(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const SERVER_STATUS: CutoutStatus = { phase: 'unknown', model: null, device: null, vision: false, received: 0, total: 0, error: null };

/** The model's state, live. */
export function useCutoutStatus(): CutoutStatus {
  return useSyncExternalStore(subscribeCutoutStatus, getCutoutStatus, () => SERVER_STATUS);
}

// --- the worker ------------------------------------------------------------------

let worker: Worker | null = null;
let nextId = 1;
const pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void; progress?: (received: number, total: number) => void }>();

/** A failure the worker reported, kept apart from one this side made. */
export class CutoutWorkerError extends Error {
  constructor(message: string, readonly stopped = false) {
    super(message);
    this.name = 'CutoutWorkerError';
  }
}

function workerOf(): Worker {
  if (worker) return worker;
  // The worker is a prebuilt file in public/ (scripts/build-cutout.mjs), not a
  // module for the bundler to follow, and Turbopack reports any `new Worker(`
  // whose address it cannot work out, so the constructor goes by another name.
  const WorkerFile = globalThis.Worker;
  const created = new WorkerFile(withBasePath('/cutout/cutout-worker.js'), { type: 'module', name: 'cutout' });
  created.onmessage = (event: MessageEvent<WorkerResponse>) => {
    const message = event.data;
    const entry = pending.get(message.id);
    if (!entry) return;
    if (message.type === 'progress') {
      entry.progress?.(message.received, message.total);
      return;
    }
    pending.delete(message.id);
    if (message.type === 'done') entry.resolve(message.result);
    else entry.reject(new CutoutWorkerError(message.error, message.stopped));
  };
  created.onerror = (event) => {
    console.error('The cut-out worker failed', event.message);
    const error = new CutoutWorkerError('The background remover stopped working. Reload the window and try again');
    pending.forEach((entry) => entry.reject(error));
    pending.clear();
    worker = null;
    setStatus({ phase: status.phase === 'downloading' ? 'missing' : 'unknown', device: null });
  };
  worker = created;
  return created;
}

/** A request without its id, kept apart per kind (a plain Omit of the union would merge them). */
type Body = WorkerRequest extends infer R ? (R extends WorkerRequest ? Omit<R, 'id'> : never) : never;

function ask<T>(body: Body, transfer: Transferable[] = [], progress?: (received: number, total: number) => void): { id: number; promise: Promise<T> } {
  const id = nextId++;
  const promise = new Promise<T>((resolve, reject) => {
    pending.set(id, { resolve: resolve as (value: unknown) => void, reject, progress });
    workerOf().postMessage({ ...body, id } as WorkerRequest, transfer);
  });
  return { id, promise };
}

// --- which model, and getting it ready ---------------------------------------------

const GPU_FAILED_KEY = 'osg.cutout.gpu-failed';

function gpuFailedBefore(): boolean {
  try {
    return window.localStorage.getItem(GPU_FAILED_KEY) === '1';
  } catch {
    return false;
  }
}

function noteGpuFailed(): void {
  try {
    window.localStorage.setItem(GPU_FAILED_KEY, '1');
  } catch {
    // Private mode: it is found out again next time.
  }
}

interface GpuAdapterLike {
  features?: { has(name: string): boolean };
  limits?: { maxStorageBuffersPerShaderStage?: number };
}

/**
 * Whether WebGPU can run the 1024 model here: half precision in shaders (the
 * model is fp16; headless Chromium's adapter has none and refuses the session)
 * and the 7 storage buffers a shader stage the rewritten export needs. Asked
 * before anything is downloaded, so a GPU that cannot run it never costs the
 * 118 MB it would have fetched.
 */
async function hasUsableGpu(): Promise<boolean> {
  if (gpuFailedBefore()) return false;
  const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<GpuAdapterLike | null> } }).gpu;
  if (!gpu) return false;
  try {
    const adapter = await Promise.race([
      gpu.requestAdapter(),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 3000)),
    ]);
    return !!adapter && !!adapter.features?.has('shader-f16') && (adapter.limits?.maxStorageBuffersPerShaderStage ?? 8) >= 8;
  } catch {
    return false;
  }
}

function hasWasmSimd(): boolean {
  try {
    return typeof WebAssembly !== 'undefined' && WebAssembly.validate(new Uint8Array([
      0, 97, 115, 109, 1, 0, 0, 0, 1, 4, 1, 96, 0, 0, 3, 2, 1, 0, 10, 30, 1, 28, 0, 65, 0, 253, 15, 253, 12, 0, 0, 0,
      0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 253, 186, 1, 26, 11,
    ]));
  } catch {
    return false;
  }
}

let detecting: Promise<void> | null = null;

/** Why a photo can't be cut where Apple's WebKit runs the page, in words for the user. */
function noModelHere(vision: boolean): string | null {
  if (vision) return null;
  return isTauri()
    ? 'Removing backgrounds from photos needs macOS 14 or later. Plain backgrounds, like a logo on one colour, still come off'
    : "This browser can't remove backgrounds from photos yet. Plain backgrounds, like a logo on one colour, still come off. For photos, use Chrome or Edge on a computer, or the Mac app";
}

/** Works out the model and whether it is downloaded, once a window. */
export function detectCutout(): Promise<void> {
  detecting ??= (async () => {
    const [gpu, vision] = await Promise.all([hasUsableGpu(), visionAvailable()]);
    if (!onnxRunsHere()) {
      // No model at all: nothing offers a download or loads one (onnxEngine.ts).
      const error = noModelHere(vision);
      setStatus({ model: null, vision, phase: error ? 'failed' : 'missing', device: null, received: 0, total: 0, error });
      return;
    }
    if (!hasWasmSimd()) {
      setStatus({
        model: null, vision, phase: 'failed', device: null, received: 0, total: 0,
        error: 'This browser cannot run the cut-out model. Update your browser or operating system to remove backgrounds from photos',
      });
      return;
    }
    const model = modelFor(gpu);
    setStatus({ model, vision, ...(await readiness(model)), received: 0, error: null });
  })().catch((error) => {
    detecting = null;
    setStatus({ phase: 'failed', error: error instanceof Error ? error.message : String(error) });
  });
  return detecting;
}

/**
 * Whether `model` can run without a download, and what one would take. The
 * model alone isn't enough: in the desktop app its engine is a download of
 * its own, which a stop, a failure offline or a cleared folder can leave out
 * while the model is stored.
 */
async function readiness(model: CutoutModelSpec): Promise<{ phase: 'ready' | 'missing'; total: number }> {
  const [stored, kept] = await Promise.all([hasModel(model), engineKept()]);
  const total = (stored ? 0 : model.bytes) + (kept ? 0 : ENGINE_BYTES);
  return { phase: total === 0 ? 'ready' : 'missing', total };
}

/**
 * Whether the remover failed for want of a piece (its model's download, or
 * the engine, failed or couldn't be had offline), rather than for a model
 * that wouldn't run: a piece can come since, from Quick start or another
 * window.
 */
let failedForWant = false;

/**
 * The model's state again, when something else may have downloaded the engine
 * meanwhile (the desktop app's launch download, Quick start's model, another
 * window). A failure for want of a piece is asked again too, and once both
 * are here it's ready: Try again would have nothing left to fetch.
 */
export async function recheckCutout(): Promise<void> {
  const model = status.model;
  const waiting = () => status.phase === 'missing' || (status.phase === 'failed' && failedForWant);
  if (!model || !waiting() || downloading) return;
  const now = await readiness(model);
  if (status.model !== model || !waiting() || downloading) return;
  if (status.phase === 'missing') setStatus(now);
  else if (now.phase === 'ready') setStatus({ phase: 'ready', received: 0, total: 0, error: null });
  else setStatus({ total: now.total });
}

// Quick start's model brings the same engine: once it's here, the remover
// offers only what's left, without waiting for the panel to ask again.
onEngineKept(() => void recheckCutout());

/**
 * A model download under way; `stopped` once Stop was chosen during it. `id`
 * is the worker's download, null when only the engine was missing.
 * `engine` is this download's want of the engine (onnxEngine.ts), aborted
 * when it no longer wants it.
 */
interface ModelDownload {
  id: number | null;
  promise: Promise<void>;
  stopped: boolean;
  engine: AbortController;
}
let downloading: ModelDownload | null = null;
let automaticDownloadsStopped = false;

function pausedDownloadError(): CutoutWorkerError {
  return new CutoutWorkerError('The model download is paused. Choose Download to continue', true);
}

/**
 * Whether a download would fetch anything now: the model or its engine isn't
 * on this device, or a download is under way. False with both here, as for a
 * model that wouldn't load: then no download is coming.
 */
export async function cutoutDownloadWanted(): Promise<boolean> {
  await detectCutout();
  const model = status.model;
  if (!model) return false;
  return !!downloading || (await readiness(model)).phase === 'missing';
}

/**
 * Starts the model's download, as an agent's tool call does, and resolves
 * once its first bytes have come, it has ended, or 15 seconds went by
 * (FIRST_BYTES_MS): the call then says which. A download is marked under way
 * before the worker asks for anything, and offline it ended a moment later,
 * at 0 bytes, with the agent told it was coming.
 */
export function startCutoutDownload(): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(done, FIRST_BYTES_MS);
    const stop = subscribeCutoutStatus(() => {
      if (status.phase === 'downloading' && status.received > 0) done();
    });
    function done() {
      stop();
      clearTimeout(timer);
      resolve();
    }
    downloadCutoutModel({ automatic: true }).then(done, done);
  });
}

/** Downloads this computer's model. Resolves when it is stored. */
export async function downloadCutoutModel(options: { automatic?: boolean } = {}): Promise<void> {
  if (options.automatic && automaticDownloadsStopped) throw pausedDownloadError();
  if (!options.automatic) automaticDownloadsStopped = false;
  await detectCutout();
  const model = status.model;
  if (!model) throw new Error(status.error ?? 'The background remover is not available here');
  if (status.phase === 'loading') return;
  if (downloading) return downloading.promise;
  // Asked again rather than taken from the phase: ready only means both were
  // here when last looked, and the engine can have gone since.
  const [stored, kept] = await Promise.all([hasModel(model), engineKept()]);
  // Another Download can have started while those were asked.
  const started = downloading as ModelDownload | null;
  if (started) return started.promise;
  if (stored && kept) {
    if (status.phase !== 'ready') setStatus({ phase: 'ready', received: 0, total: 0, error: null });
    return;
  }
  const total = (stored ? 0 : model.bytes) + (kept ? 0 : ENGINE_BYTES);
  // The engine's bytes count once it's here: the desktop app hands it over
  // whole, so there is nothing to show before that.
  let modelBytes = 0;
  let engineBytes = 0;
  const show = () => setStatus({ received: Math.min(total, modelBytes + engineBytes) });
  setStatus({ phase: 'downloading', received: 0, total, error: null });
  const wantEngine = new AbortController();
  // The engine downloads beside the model, and the download is done only when
  // both are here: the model alone can't remove a background.
  const engine = kept
    ? Promise.resolve(true)
    : engineHere(wantEngine.signal).then((here) => {
        if (here) engineBytes = ENGINE_BYTES;
        show();
        return here;
      });
  // Ended without everything: what's left is what the card offers next, not
  // what this download set out to fetch.
  const end = async (phase: 'missing' | 'failed', error: string | null) => {
    const left = await readiness(model).catch(() => ({ phase: 'missing' as const, total }));
    if (downloading === entry) downloading = null;
    failedForWant = phase === 'failed';
    setStatus(left.phase === 'ready' ? { phase: 'ready', received: 0, total: 0, error: null } : { phase, received: 0, total: left.total, error });
  };
  const job = stored
    ? null
    : ask<null>({ type: 'download', spec: model }, [], (received) => {
        modelBytes = received;
        show();
      });
  const entry: ModelDownload = {
    id: job?.id ?? null,
    stopped: false,
    engine: wantEngine,
    promise: (job?.promise ?? Promise.resolve(null)).then(
      async () => {
        if (!stored) modelBytes = model.bytes;
        show();
        // A try that failed at the start (offline then) is made again now.
        const here = (await engine) || (!entry.stopped && (await engineHere(wantEngine.signal)));
        if (!here) {
          await end(entry.stopped ? 'missing' : 'failed', entry.stopped ? null : new EngineMissingError().message);
          throw entry.stopped ? pausedDownloadError() : new EngineMissingError();
        }
        downloading = null;
        setStatus({ phase: 'ready', received: total });
      },
      async (error: CutoutWorkerError) => {
        // The model's download ended without the model, so the engine's
        // stops with it: nothing goes on downloading behind the card.
        wantEngine.abort();
        await end(error.stopped ? 'missing' : 'failed', error.stopped ? null : friendlyDownloadError(error));
        throw error;
      }
    ),
  };
  downloading = entry;
  return entry.promise;
}

function friendlyDownloadError(error: Error): string {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return "You're offline. Connect to the internet and try again";
  if (/QuotaExceeded|quota/i.test(error.message)) return "There isn't enough free space on this computer";
  // Each browser's words for a request that got no answer (Chromium's, WebKit's,
  // Firefox's), and Chromium's for a connection that dropped part way, which
  // reached a one-off CLI command as "network error" at 93.9 of 117.5 MB.
  if (/Failed to fetch|Load failed|NetworkError|network error/i.test(error.message)) return "The download didn't work. Check your internet connection and try again";
  return error.message || "The download didn't work. Try again";
}

/** Stops automatic downloads until Download is chosen. Keeps the pieces already here. */
export function stopCutoutDownload(): void {
  automaticDownloadsStopped = true;
  if (!downloading) return;
  downloading.stopped = true;
  if (downloading.id !== null) void ask({ type: 'stop', target: downloading.id }).promise.catch(() => undefined);
  // The engine stops with the model, in the desktop app's download too,
  // unless Quick start's download wants it as well (onnxEngine.ts).
  downloading.engine.abort();
}

let loading: Promise<LoadDone> | null = null;

/**
 * This computer's GPU cannot run the 1024 model well: the CPU model is used
 * from now on, and downloaded when it is not here yet.
 */
async function useCpuModel(): Promise<void> {
  noteGpuFailed();
  const fallback = modelFor(false);
  setStatus({ model: fallback, ...(await readiness(fallback)), received: 0, device: null });
}

/** The engine couldn't be had, offline say. Shown to the user as it is. */
export class EngineMissingError extends Error {
  constructor() {
    super('Removing backgrounds needs a one-time download. Connect to the internet and try again');
    this.name = 'EngineMissingError';
  }
}

/** Loads the downloaded model into the worker. */
async function loadModel(): Promise<LoadDone> {
  const model = status.model;
  if (!model) throw new Error('The background remover is not available here');
  if (status.device) return { device: status.device, ms: 0 };
  loading ??= (async () => {
    setStatus({ phase: 'loading', error: null });
    try {
      if (!(await engineHere())) throw new EngineMissingError();
      const done = await ask<LoadDone>({ type: 'load', spec: model, gpu: model.device === 'gpu' }).promise;
      setStatus({ phase: 'ready', device: done.device });
      return done;
    } catch (error) {
      if (error instanceof EngineMissingError) {
        failedForWant = true;
        setStatus({ phase: 'failed', error: error.message });
        throw error;
      }
      if (error instanceof Error && error.message === PIECE_MISSING) {
        // Its record said whole and a piece wasn't there: forget the model, so
        // a download fetches it all again. Kept, a download called it here
        // already and fetched nothing, and the agents were told it was coming.
        await deleteModel(model.id).catch(() => undefined);
        setStatus({ ...(await readiness(model)), error: null });
        throw new Error('MODEL_GONE');
      }
      if (model.device === 'gpu') {
        // The GPU would not take the 1024 model: use the CPU model from now on.
        console.error('The GPU could not run the cut-out model', error);
        await useCpuModel();
        throw new Error('GPU_FALLBACK');
      }
      failedForWant = false;
      setStatus({ phase: 'failed', error: error instanceof Error ? error.message : String(error) });
      throw error;
    } finally {
      loading = null;
    }
  })();
  return loading;
}

/**
 * Downloads (when allowed) and loads the model. False when it cannot be had
 * now. Without leave to download, a download under way isn't waited for
 * either: an agent's call has 170 seconds (desktopMcpServer.ts), a 98.5 MB
 * download on a slow line takes longer, and the call ran out of time waiting.
 */
async function modelReady(download: boolean, stepOut?: <T>(slow: Promise<T>) => Promise<T>): Promise<boolean> {
  await detectCutout();
  for (let attempt = 0; attempt < 2; attempt++) {
    if (status.phase === 'missing' || status.phase === 'failed' || status.phase === 'downloading') {
      if (!download) return false;
      try {
        // Out of the line of cuts meanwhile (turns.ts), so the cuts behind
        // this one go on, an agent's call among them.
        const downloading = downloadCutoutModel({ automatic: true });
        await (stepOut ? stepOut(downloading) : downloading);
      } catch {
        return false;
      }
    }
    try {
      await loadModel();
      return true;
    } catch (error) {
      // Another go: with the CPU model, or with the model downloaded again.
      if (error instanceof Error && (error.message === 'GPU_FALLBACK' || error.message === 'MODEL_GONE')) continue;
      return false;
    }
  }
  return false;
}

/** The models kept on this device and the room they take. */
export async function cutoutModelsOnDevice(): Promise<{ bytes: number }> {
  const models = await storedModels();
  return { bytes: models.reduce((sum, model) => sum + model.bytes, 0) };
}

/** Removes every downloaded model from this device. */
export async function removeCutoutModels(): Promise<void> {
  stopCutoutDownload();
  for (const model of await storedModels()) await deleteModel(model.id);
  if (worker) {
    worker.terminate();
    worker = null;
    pending.forEach((entry) => entry.reject(new CutoutWorkerError('The model was removed')));
    pending.clear();
  }
  detecting = null;
  setStatus({ phase: 'unknown', device: null, received: 0 });
  await detectCutout();
}

// --- cutting -----------------------------------------------------------------------

export interface CutStep {
  mask: Uint8Array;
  width: number;
  height: number;
  engine: CutoutEngine;
  flat: boolean;
  /** No better mask is coming. */
  final: boolean;
}

/** Hands a picture to the worker under `key`. The page keeps its own copy. */
export async function openPicture(key: string, picture: WorkingPicture): Promise<void> {
  const copy = picture.rgba.slice();
  await ask({ type: 'image', key, rgba: copy.buffer, width: picture.width, height: picture.height }, [copy.buffer]).promise;
}

export function forgetPicture(key: string): void {
  if (worker) void ask({ type: 'forget', key }).promise.catch(() => undefined);
}

async function cutWith(key: string, useModel: boolean, hint: { mask: Uint8Array; width: number; height: number } | null): Promise<CutDone> {
  const hintBody = hint ? { mask: hint.mask.slice().buffer, width: hint.width, height: hint.height } : null;
  return ask<CutDone>({ type: 'cut', key, useModel, hint: hintBody }, hintBody ? [hintBody.mask] : []).promise;
}

/** The fewest pixels a cut keeps to count as one, unless the picture shows fewer. */
const KEPT_PIXELS = 16;
/** A tenth there: under it a pixel is next to invisible, whatever the picture shows there. */
const KEPT_FLOOR = 26;

/**
 * Whether a mask keeps nothing of `picture` worth having: under 16 pixels,
 * or every pixel the picture shows when that's fewer, kept at least a tenth
 * there and at least half of what the picture shows there (on an opaque photo,
 * at least half there). Apple's subject cut-out answers with an empty mask
 * when it finds no subject, a model can be sure of nothing too, and a picture
 * of one colour leaves the colour cut nothing; taken for a cut, any of them
 * put a picture with nothing to see in place of the layer the agents' tool
 * was asked to cut. A mask whose strongest pixel was 2 in 255, on the faint
 * edge of a rounded corner, did the same until a kept pixel had to be a tenth
 * there. The count never grows with the picture: a 16 pixel icon on a 2048
 * pixel canvas is a cut. A picture that's see-through already is its own cut,
 * and any pixel it shows counts, a shape at 30 per cent included.
 */
function keepsNothing(done: CutDone, picture: WorkingPicture): boolean {
  const mask = new Uint8Array(done.mask);
  const own = mask.length === picture.width * picture.height ? picture.rgba : null;
  const shown = (i: number) => (own ? own[i * 4 + 3] : 255);
  if (done.engine === 'existing') {
    for (let i = 0; i < mask.length; i++) if (mask[i] > 0) return false;
    return true;
  }
  let showing = 0;
  for (let i = 0; i < mask.length && showing < KEPT_PIXELS; i++) if (shown(i) > 0) showing++;
  const needed = Math.max(1, showing);
  let kept = 0;
  for (let i = 0; i < mask.length; i++) {
    if (mask[i] >= KEPT_FLOOR && mask[i] * 2 >= shown(i) && ++kept >= needed) return false;
  }
  return true;
}

/**
 * Whether any cut of `picture` could pass keepsNothing. A mask never keeps
 * more of a pixel than the picture shows there (the worker's cap), so a
 * picture without enough pixels a tenth there can't be cut by any engine: a
 * logo faded to 25 in 255 had started a model download that couldn't help.
 */
function keepable(picture: WorkingPicture): boolean {
  let showing = 0;
  let strong = 0;
  for (let i = 3; i < picture.rgba.length; i += 4) {
    const alpha = picture.rgba[i];
    if (alpha > 0 && showing < KEPT_PIXELS) showing++;
    if (alpha >= KEPT_FLOOR && ++strong >= KEPT_PIXELS) return true;
  }
  return strong >= Math.max(1, showing);
}

/** Whether any pixel of `picture` shows at all. */
function showsAnything(picture: WorkingPicture): boolean {
  for (let i = 3; i < picture.rgba.length; i += 4) if (picture.rgba[i] > 0) return true;
  return false;
}

/**
 * Cuts the picture opened under `key`, calling `onStep` with each mask as it
 * improves; resolves with the last one. `download` lets it fetch the model
 * when it is not on this device yet.
 */
export async function cutPicture(
  key: string,
  picture: WorkingPicture,
  options: {
    onStep?: (step: CutStep) => void;
    download?: boolean;
    signal?: AbortSignal;
    preferVision?: boolean;
    /** Waits for something slow out of the line of cuts (turns.ts). */
    stepOut?: <T>(slow: Promise<T>) => Promise<T>;
  } = {}
): Promise<CutStep> {
  await detectCutout();
  const checkStopped = () => {
    if (options.signal?.aborted) throw new DOMException('Stopped', 'AbortError');
  };
  const emit = (done: CutDone, final: boolean): CutStep => {
    const step = { mask: new Uint8Array(done.mask), width: done.width, height: done.height, engine: done.engine, flat: done.flat, final };
    options.onStep?.(step);
    return step;
  };
  // Only where there is a model to fetch (none in Apple's WebKit).
  const download = (options.download ?? true) && status.model !== null;

  // A picture see-through all over has nothing in it for any engine: it
  // fails now, before a model is downloaded or asked about it.
  if (picture.hasAlpha && !showsAnything(picture)) throw new Error(NOTHING_TO_CUT);

  // Set once a step finds nothing to keep (keepsNothing): then the picture
  // fails with words, never as a cut with nothing in it.
  let empty = false;

  // A picture that already has no background needs no model at all.
  if (picture.hasAlpha) {
    const own = await cutWith(key, false, null).catch(() => null);
    if (own?.engine === 'existing') {
      if (!keepsNothing(own, picture)) return emit(own, true);
      empty = true;
    }
    if (!keepable(picture)) throw new Error(TOO_FAINT);
  }

  // A plain background needs no download. When the model is already here,
  // its mask refines the colour cut, including soft shadows.
  const modelHere = status.phase === 'ready' || status.device !== null;
  let first: CutStep | null = null;
  if (!modelHere) {
    const byColor = await cutWith(key, false, null).catch(() => null);
    if (byColor) {
      if (!keepsNothing(byColor, picture)) return emit(byColor, true);
      empty = true;
    }
  }

  if (status.vision && !first) {
    try {
      const size = workingSize(picture.width, picture.height, VISION_SIDE);
      const small = scaleRgba(picture.rgba, picture.width, picture.height, size.width, size.height);
      const hint = await visionMask(small, size.width, size.height);
      checkStopped();
      const modelComing = status.phase === 'ready' || status.device !== null || download;
      const hinted = await cutWith(key, false, hint);
      if (keepsNothing(hinted, picture)) {
        // No subject found: not a first step, and no last word.
        empty = true;
      } else {
        first = emit(hinted, !modelComing || !!options.preferVision);
        if (options.preferVision) return first;
      }
    } catch (error) {
      if ((error as Error)?.name === 'AbortError') throw error;
      console.error("Apple's subject cut-out failed", error);
    }
  }

  checkStopped();
  // The model's mask, unless it says nothing. A GPU that gets the model's
  // sums wrong answers with a flat grey mask (an Intel one did, until
  // models.ts kept five of its nodes on the CPU), and the CPU model cuts this
  // photo and every one after it then. When the CPU model's mask says nothing
  // too, the photo gives the model nothing to go on, and so does a mask the
  // model is sure is empty, which says nothing against the GPU.
  let modelTried = false;
  for (let attempt = 0; attempt < 2; attempt++) {
    if (!(await modelReady(download, options.stepOut))) break;
    checkStopped();
    modelTried = true;
    const done = await cutWith(key, true, null);
    if (!done.unsure) {
      if (!keepsNothing(done, picture)) return emit(done, true);
      empty = true;
      break;
    }
    if (status.device !== 'webgpu') {
      empty = true;
      break;
    }
    console.error('The GPU gave the cut-out model a mask with nothing in it, so the CPU model is used from now on');
    await useCpuModel();
    checkStopped();
  }
  if (first) {
    // Already handed over as the last word when no model was coming.
    if (first.final) return first;
    const done: CutStep = { ...first, final: true };
    options.onStep?.(done);
    return done;
  }
  if (automaticDownloadsStopped && status.phase === 'missing') throw pausedDownloadError();
  // Failed without the model, where one can be had: the agents' tool
  // downloads it and asks again. Nothing else is a reason to download it.
  const needsModel = !modelTried && status.model !== null;
  const failed = (message: string) => Object.assign(new Error(message), needsModel ? { needsModel } : {});
  try {
    const last = await cutWith(key, false, null);
    if (keepsNothing(last, picture)) throw failed(EMPTY_MASK);
    return emit(last, true);
  } catch (error) {
    if (error instanceof Error && error.message === 'NO_ENGINE') {
      if (empty) throw failed(EMPTY_MASK);
      // With no model here, the Mac's subject cut-out found nothing to keep.
      throw failed(status.error ?? (status.model ? 'Do the one-time download on the left first, then try again' : EMPTY_MASK));
    }
    throw error;
  }
}

/** Why a photo the model found nothing in was not cut, in words for the user. */
export const EMPTY_MASK = "The app couldn't tell what to keep in this photo. Use Erase to remove the background by hand.";

/** Why a picture see-through all over was not cut, in words for the user. */
export const NOTHING_TO_CUT = "Every pixel of this picture is see-through, so there's nothing to cut out.";

/** Why a picture too faint for any cut was not cut, in words for the user. */
export const TOO_FAINT = "Every part of this picture is almost see-through, so there's nothing to cut out.";

/** The finished picture for a mask: edges, colours and trim applied in the worker. */
export function renderCutout(key: string, mask: Uint8Array, settings: RenderSettings, maxSide?: number): Promise<RenderDone> {
  const copy = mask.slice();
  return ask<RenderDone>({ type: 'render', key, mask: copy.buffer, settings, maxSide }, [copy.buffer]).promise;
}

/** The mask with the edge controls applied, for the editor to show. */
export async function shapeMask(mask: Uint8Array, width: number, height: number, edge: number, softness: number): Promise<Uint8Array> {
  if (!edge && softness <= 0) return mask;
  const copy = mask.slice();
  const shaped = await ask<ArrayBuffer>({ type: 'shape', mask: copy.buffer, width, height, edge, softness }, [copy.buffer]).promise;
  return new Uint8Array(shaped);
}

export const DEFAULT_RENDER: RenderSettings = { edge: 0, softness: 0, cleanColors: true, trim: true };
