"use client";

// Quick start's matching by meaning, the page's half: the download and when
// it runs, the worker's life, and the requests that turn a search and the
// screenshots into similarities for fuseSemantic.
//
// On by default, with the switch in Settings only. Off means nothing happens:
// no worker, no fetch of the bank, the runtime or the model, no inference.
//
// On, the model downloads in the background as soon as the app is open with
// its designs loaded (setMatchingApp), so it is there by the time someone
// opens Quick start. The question to the GPU waits for the page to be in
// front and for a moment without a click, key or wheel anywhere on the page;
// the download then runs while the user works anywhere in the app, minimized
// too, and holds still only for Quick start: while it reads files or builds
// a project, and a moment after input there. A held download carries on from
// where it was. Requests to the model start in Quick start only, in front and
// at a quiet moment, and one still running when the page goes to the
// background stops there and runs again once the page is back. Leaving Quick
// start ends the worker once no download needs it, which frees the model's
// memory, and the files stay on the device until removed.

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { withBasePath } from '@/lib/basePath';
import { ENGINE_BYTES, engineHere, engineKept, onEngineKept } from '@/lib/onnxEngine';
import { readPreference, subscribePreferences, writePreference } from '@/lib/editorPreferences';
import { hash32 } from '@/lib/i18n/hash';
import { TEXT_FILES, VISION_FILES, totalBytes } from './semanticModel';
import { deleteAllFiles, storedBytes, storedState } from './semanticStore';
import type { Project } from '@/types/artboard';
import { BANK_PATH, MATCHING, QUERY_PREFIX, checkBank, querySimilarities, shotSimilarities, templateDescriptor, templateHash, type Similarities, type TemplateBank } from './templateSemantics';
import { templateIndexOf } from './templateIndex';
import type { WorkerRequest, WorkerResponse } from './worker/semanticProtocol';

/** The files this version downloads: the tokenizer, the text model and the vision encoder. */
export const MODEL_FILES = [...TEXT_FILES, ...VISION_FILES];
export const MODEL_BYTES = totalBytes(MODEL_FILES);

/**
 * Set when a download starts here, so Settings still finds the files to
 * remove after matching is turned off, without opening (and so creating) the
 * database for someone who never downloaded anything.
 */
export const STORED_KEY = 'osg.template-matching.stored';
/**
 * Another address tried first for the model files, `<url>` in localStorage:
 * a mirror, or the e2e suite's own server. Safe to point anywhere, because
 * the SHA-256 still decides.
 */
export const MIRROR_KEY = 'osg.template-matching.mirror';

/**
 * Lets the model run in a browser engine it has not been measured in, `1` in
 * localStorage: for trying it on a Mac (WKWebView) or in Safari or Firefox.
 */
export const ANY_ENGINE_KEY = 'osg.template-matching.any-engine';

/** No click, key or wheel for this long before work starts or goes on. */
export const QUIET_MS = 1500;

export type MatchingPhase =
  /** Turned off in Settings, or on and not yet looked at since Quick start opened. */
  | 'off'
  /** Working out whether this device can run the model and what is stored. */
  | 'checking'
  /** The model can't be used here (the browser, the GPU, the design data): ordinary matching only. */
  | 'unsupported'
  /** Files missing; they download at the app's next idle moment. */
  | 'waiting'
  | 'downloading'
  /** Paused by the user. */
  | 'paused'
  /** Every file is here and passed its check. */
  | 'ready'
  | 'failed';

export interface MatchingStatus {
  phase: MatchingPhase;
  received: number;
  total: number;
  /** Why a download is waiting or slow, when the user can see why. */
  waitReason: 'offline' | 'save-data' | 'elsewhere' | null;
  /** The model in the worker: not loaded, starting, loaded, or failed. */
  model: 'idle' | 'loading' | 'ready' | 'failed';
  /** Whether the shipped template vectors fit this catalog, checked before anything downloads. */
  bank: 'unchecked' | 'ok' | 'stale' | 'unreachable';
  /**
   * Words for the user when something failed or cannot run. With the phase
   * 'unsupported' or a failed model this is the reason alone, and
   * MatchingControl adds what the designs are matched by meanwhile.
   */
  error: string | null;
}

const OFF: MatchingStatus = { phase: 'off', received: 0, total: MODEL_BYTES, waitReason: null, model: 'idle', bank: 'unchecked', error: null };
let status: MatchingStatus = OFF;
const listeners = new Set<() => void>();

function setStatus(patch: Partial<MatchingStatus>): void {
  const keys = Object.keys(patch) as Array<keyof MatchingStatus>;
  if (keys.every((key) => status[key] === patch[key])) return;
  status = { ...status, ...patch };
  listeners.forEach((listener) => listener());
}

export function getMatchingStatus(): MatchingStatus {
  return status;
}

export function subscribeMatchingStatus(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The matching state, live. */
export function useMatchingStatus(): MatchingStatus {
  return useSyncExternalStore(subscribeMatchingStatus, getMatchingStatus, () => OFF);
}

const UNSUPPORTED = "This browser can't run the model";
const NOT_YET = "The model isn't available in this browser yet";
const STALE = 'The design list changed after the model data was made';
const BANK_UNREACHABLE = "The design data for matching didn't load. Check your connection and try again";
const MODEL_FAILED = "The model couldn't read this";
const MODEL_OFFLINE = "The model couldn't start while you're offline";
const MODEL_STOPPED = 'The model stopped working';
const ENGINE_MISSING = 'The model needs a one-time download to start. Connect to the internet and try again';

// --- the worker ---------------------------------------------------------------------------

/** A request the page gave up on (Quick start closed, the switch went off). */
export class MatchingCancelled extends Error {
  constructor() {
    super('Matching stopped');
    this.name = 'MatchingCancelled';
  }
}

export class MatchingWorkerError extends Error {
  constructor(message: string, readonly code?: string) {
    super(message);
    this.name = 'MatchingWorkerError';
  }
}

/**
 * A request to the model stopped because the page went to the background.
 * It never reaches whoever asked: modelStep runs it again once the page is in
 * front again.
 */
class MatchingInterrupted extends Error {
  constructor() {
    super('The page went to the background');
    this.name = 'MatchingInterrupted';
  }
}

type Progress = (message: Extract<WorkerResponse, { type: 'progress' }>) => void;

let worker: Worker | null = null;
let nextId = 1;
/** Requests in the worker; `model` marks the ones that run the model (load, texts, image). */
const pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void; progress?: Progress; model: boolean }>();

function workerOf(): Worker {
  if (worker) return worker;
  // A prebuilt file in public/ (scripts/build-template-matching.mjs), not a
  // module for the bundler; Turbopack reports any `new Worker(` whose address
  // it cannot work out, so the constructor goes by another name.
  const WorkerFile = globalThis.Worker;
  const created = new WorkerFile(withBasePath('/template-matching/template-matching-worker.js'), { type: 'module', name: 'template-matching' });
  created.onmessage = (event: MessageEvent<WorkerResponse>) => {
    const message = event.data;
    const entry = pending.get(message.id);
    if (!entry) return;
    if (message.type === 'progress') {
      entry.progress?.(message);
      return;
    }
    pending.delete(message.id);
    if (message.type === 'done') entry.resolve(message.result);
    else entry.reject(new MatchingWorkerError(message.error, message.code));
  };
  created.onerror = (event) => {
    console.error('The matching worker failed', event.message);
    // Offline, the worker's own script may not load at all (a browser keeps
    // it only so long); that is said as such, and tried again back online.
    const message = navigator.onLine === false ? MODEL_OFFLINE : MODEL_STOPPED;
    endWorker(new MatchingWorkerError(message));
    setStatus({ model: 'failed', error: message });
  };
  worker = created;
  return created;
}

type Body = WorkerRequest extends infer R ? (R extends WorkerRequest ? Omit<R, 'id'> : never) : never;

function ask<T>(body: Body, progress?: Progress): { id: number; promise: Promise<T> } {
  const id = nextId++;
  const model = body.type === 'load' || body.type === 'texts' || body.type === 'image';
  const promise = new Promise<T>((resolve, reject) => {
    pending.set(id, { resolve: resolve as (value: unknown) => void, reject, progress, model });
    workerOf().postMessage({ ...body, id } as WorkerRequest);
  });
  return { id, promise };
}

/** Ends the worker and with it the model's memory. Every open request rejects. */
function endWorker(reason: Error = new MatchingCancelled()): void {
  requestGeneration++;
  if (!worker) return;
  worker.terminate();
  worker = null;
  modelLoaded = false;
  pending.forEach((entry) => entry.reject(reason));
  pending.clear();
  if (status.model !== 'failed') setStatus({ model: 'idle' });
}

/**
 * Lets go of the model when the page goes to the background, loaded and
 * waiting for the next match or mid-request: the model holds 1.5 to 3 GB, and
 * a browser ends a page behind other windows sooner (WebKit at 3 GB plus 1 GB
 * a page). Ending the worker is the only way to stop a load or a reading
 * already under way (onnxruntime can't be interrupted).
 * Unlike endWorker, the answers still count: each request runs again, model
 * load included, once the page is back in front (modelStep), and the next
 * match loads the model again. A worker with a download in it is left alone;
 * the model runs only once every file is here, so the two are never in it
 * together.
 */
function interruptModel(): void {
  if (!worker || job) return;
  worker.terminate();
  worker = null;
  modelLoaded = false;
  const stopped = [...pending.values()];
  pending.clear();
  stopped.forEach((entry) => entry.reject(new MatchingInterrupted()));
  if (status.model !== 'failed') setStatus({ model: 'idle' });
}

// --- when work may run ------------------------------------------------------------------------

export type CatalogItem = { id: string; hash: string };

/** The app: open (the editor's window, its designs loaded), and the designs' bank hashes for the check before a download. */
const app: { open: boolean; catalog: CatalogItem[] | null } = { open: false, catalog: null };

/** Quick start: on screen, and busy reading files or building a project. */
const screen: { active: boolean; busy: boolean; lastInput: number } = {
  active: false,
  busy: false,
  lastInput: 0,
};

function quietNow(): boolean {
  return Date.now() - screen.lastInput >= QUIET_MS;
}

/** Where a step may run: the GPU question and the download anywhere in the open app, the model in Quick start only. */
type Place = 'app' | 'quickstart';

function placeOpen(place: Place): boolean {
  return place === 'app' ? app.open : screen.active;
}

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** The browser's next idle moment, or now where there is no requestIdleCallback (Safari). */
function idleMoment(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(() => resolve(), { timeout: 2000 });
    else resolve();
  });
}

/**
 * Resolves when work may run at `place`: the app open (or Quick start, for
 * the model), the page in front, nothing being read or built, no input for
 * QUIET_MS, at an idle moment. `stop` throws once the work is no longer wanted.
 */
async function whenFree(stop: () => void, place: Place = 'quickstart'): Promise<void> {
  for (;;) {
    stop();
    if (!placeOpen(place) || screen.busy || document.visibilityState !== 'visible') {
      await pause(250);
      continue;
    }
    const wait = screen.lastInput + QUIET_MS - Date.now();
    if (wait > 0) {
      await pause(wait);
      continue;
    }
    await idleMoment();
    stop();
    if (placeOpen(place) && !screen.busy && document.visibilityState === 'visible' && quietNow()) return;
  }
}

// --- the switch, the files and when they download ------------------------------------------

let userPaused = false;
let dataSaverOverride = false;
let checking: Promise<void> | null = null;
/** The download in the worker, and whether it is held still. */
let job: { id: number; held: boolean } | null = null;
/** Whether the model's files are all on the device, as last looked. */
let filesComplete = false;
/**
 * The engine's download, the model's last part in the desktop app
 * (src/lib/onnxEngine.ts): this download's want of it, aborted to stop it.
 */
let engineJob: AbortController | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
let idle: number | null = null;
let watching = false;
let listening = false;

function enabled(): boolean {
  return readPreference('templateMatching');
}

function saveData(): boolean {
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
  return !!connection?.saveData && !dataSaverOverride;
}

/**
 * Whether the model runs in this browser engine: only Chromium (Chrome, Edge,
 * the Windows app's WebView2). Loading it adds 600 to 900 MB to the page's
 * process there (the tokenizer alone is about 350 MB while it is built).
 * Apple's WebKit was let in for a day and measured in the Mac app with its
 * window in front (December 2026): after the first match, WebKit's optimizing
 * WebAssembly compiler kept working on onnxruntime's code, after the worker
 * had ended too, and took the page to 8.5 GB, where WebKit ended it
 * (`onnxRunsHere` in onnxEngine.ts; docs/TEMPLATE-MATCHING-NOTES.md). Safari,
 * the Mac app, iPads, Firefox and WebKitGTK keep ordinary matching;
 * ANY_ENGINE_KEY lets it run anyway, to measure it.
 */
function engineMeasured(): boolean {
  try {
    if (window.localStorage.getItem(ANY_ENGINE_KEY) === '1') return true;
  } catch {
    // No storage: the measured engines only.
  }
  const brands = (navigator as Navigator & { userAgentData?: { brands?: Array<{ brand: string }> } }).userAgentData?.brands;
  return !!brands?.some((entry) => /chromium/i.test(entry.brand));
}

async function gpuUsable(): Promise<boolean> {
  const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<unknown> } }).gpu;
  if (!gpu) return false;
  try {
    const adapter = await Promise.race([gpu.requestAdapter(), new Promise<null>((resolve) => setTimeout(() => resolve(null), 3000))]);
    return !!adapter;
  } catch {
    return false;
  }
}

function watchPage(): void {
  if (watching || typeof window === 'undefined') return;
  watching = true;
  subscribePreferences(() => reconcile());
  document.addEventListener('visibilitychange', () => reconcile());
  window.addEventListener('online', () => backOnline());
  window.addEventListener('offline', () => reconcile());
}

/**
 * Notes input anywhere on the page once matching is on, so a download or a
 * request to the model waits for the user rather than the other way round.
 * The user scrolls with the wheel, a key, a finger or the scroll bar, all
 * caught here; a `scroll` listener would also catch scrolling the page does
 * by itself, and anything that scrolls without end would stop matching.
 */
function listenForInput(): void {
  if (listening || typeof window === 'undefined') return;
  listening = true;
  const options = { capture: true, passive: true };
  for (const name of ['pointerdown', 'keydown', 'wheel']) window.addEventListener(name, noteMatchingInput, options);
}

/** Back online: what failed for want of a connection is tried again, once. */
function backOnline(): void {
  if (status.phase === 'failed' && status.bank === 'unreachable') {
    retryMatching();
    return;
  }
  if (status.model === 'failed' && (status.error === MODEL_OFFLINE || status.error === ENGINE_MISSING)) setStatus({ model: 'idle', error: null });
  reconcile();
}

/**
 * Works out what matching being on means on this device right now: the
 * browser, whether the shipped template vectors fit this catalog, the files,
 * and last the GPU.
 *
 * It runs once the app is open with its designs loaded, Quick start or not.
 * The design data is checked first, against the designs the app loaded,
 * because a download is pointless without it. The GPU is asked only before a
 * download, so no one fetches 300 MB for a GPU that cannot run them, and only
 * with the page in front and things quiet: the first such question in a
 * browser session holds the browser's frames for about 1.7 s while WebGPU
 * starts (measured on an Intel UHD in Chrome, on an empty page too). It is not
 * asked when the files are already here: loading the model asks anyway, and
 * reports a GPU that cannot run it.
 *
 * Matching turned off or the app closed during any of these waits ends the
 * check right there, so nothing after it runs: not the look at the files, not
 * the question to the GPU.
 */
function check(): Promise<void> {
  checking ??= (async () => {
    const stop = () => {
      if (!enabled() || !app.open) throw new MatchingCancelled();
    };
    setStatus({ phase: 'checking', error: null });
    if (!engineMeasured()) {
      setStatus({ phase: 'unsupported', error: NOT_YET });
      return;
    }
    const bank = await bankFor(app.catalog ?? []);
    stop();
    if (bank === 'stale' || bank === 'unreachable') {
      noteBank(bank);
      return;
    }
    setStatus({ bank: 'ok' });
    const state = await storedState(MODEL_FILES);
    stop();
    filesComplete = state.complete;
    // In the desktop app the model's engine is a download of its own
    // (src/lib/onnxEngine.ts), and the model is ready only with it.
    const kept = await engineKept();
    stop();
    if (state.complete && kept) {
      setStatus({ phase: 'ready', received: state.received, total: state.total });
      return;
    }
    if (state.complete) {
      // The GPU took the model when its files downloaded: only the engine is left.
      setStatus({ phase: userPaused ? 'paused' : 'waiting', received: state.received, total: state.total + ENGINE_BYTES });
      return;
    }
    await whenFree(stop, 'app');
    const usable = await gpuUsable();
    stop();
    if (!usable) {
      setStatus({ phase: 'unsupported', error: UNSUPPORTED });
      return;
    }
    setStatus({ phase: userPaused ? 'paused' : 'waiting', received: state.received, total: state.total + (kept ? 0 : ENGINE_BYTES) });
  })()
    .catch((error: unknown) => {
      // The app closed or matching was turned off while the check waited:
      // start again the next time it opens or is turned on.
      if (error instanceof MatchingCancelled) {
        setStatus({ phase: 'off' });
        return;
      }
      console.error('Checking the matching model failed', error);
      setStatus({ phase: 'failed', error: "Matching couldn't start. Try again" });
    })
    .finally(() => {
      checking = null;
      // Also when matching was turned off meanwhile: reconcile puts it back to off.
      reconcile();
    });
  return checking;
}

function noteBank(answer: 'stale' | 'unreachable'): void {
  if (answer === 'stale') setStatus({ phase: 'unsupported', bank: 'stale', error: STALE });
  else setStatus({ phase: 'failed', bank: 'unreachable', error: BANK_UNREACHABLE });
}

type Blocker = 'closed' | 'offline' | 'save-data' | 'busy';

/**
 * Why a download cannot go on now, or null when it can. A hidden page is not
 * a reason: the download is a worker's network and disk, and the point of
 * starting it with the app is that it is done before anyone needs it.
 */
function blocker(): Blocker | null {
  if (!app.open) return 'closed';
  if (navigator.onLine === false) return 'offline';
  if (saveData()) return 'save-data';
  if (screen.active && screen.busy) return 'busy';
  return null;
}

/** What ends a running download. A busy Quick start only holds it still until it is done. */
const ENDS: ReadonlySet<Blocker> = new Set(['closed', 'offline', 'save-data']);

/**
 * Whether input holds the download: only in Quick start, where the designs
 * are drawn live and the user is choosing one. Anywhere else in the app it
 * goes on, or it would stop at every click while somebody edits.
 */
function inputHolds(): boolean {
  return screen.active;
}

function cancelScheduled(): void {
  if (timer !== null) clearTimeout(timer);
  timer = null;
  if (idle !== null && typeof window.cancelIdleCallback === 'function') window.cancelIdleCallback(idle);
  idle = null;
}

/**
 * At the browser's next idle moment (in Quick start, once things have also
 * been quiet), starts the download or lets a held one carry on, checking
 * everything again first.
 */
function scheduleGo(): void {
  if (timer !== null || idle !== null) return;
  const wait = inputHolds() ? Math.max(0, screen.lastInput + QUIET_MS - Date.now()) : 0;
  timer = setTimeout(() => {
    timer = null;
    const go = () => {
      idle = null;
      if (userPaused || blocker() || (inputHolds() && !quietNow())) {
        reconcile();
        return;
      }
      if (job) holdJob(false);
      else if (status.phase === 'waiting') startDownload();
    };
    // Where there is no requestIdleCallback (Safari) the same checks run at once.
    if (typeof window.requestIdleCallback === 'function') idle = window.requestIdleCallback(go, { timeout: 4000 });
    else go();
  }, wait);
}

function mirror(): string | null {
  try {
    return window.localStorage.getItem(MIRROR_KEY);
  } catch {
    return null;
  }
}

function startDownload(): void {
  try {
    window.localStorage.setItem(STORED_KEY, '1');
  } catch {
    // Private mode: Settings finds the files while matching is on.
  }
  setStatus({ phase: 'downloading', waitReason: null, error: null });
  if (filesComplete) {
    fetchEngine();
    return;
  }
  const request = ask<null>({ type: 'download', files: MODEL_FILES, mirror: mirror() }, (message) =>
    setStatus({ received: message.received, total: message.total, waitReason: message.elsewhere ? 'elsewhere' : null })
  );
  job = { id: request.id, held: false };
  request.promise.then(
    async () => {
      job = null;
      const state = await storedState(MODEL_FILES);
      filesComplete = state.complete;
      // The engine comes last, in the same go, so a finished download works
      // offline, by the same rules as the files: paused, or Data Saver on or
      // offline since, it waits like any download.
      if (state.complete && enabled()) {
        const kept = await engineKept();
        // Matching switched off while that was looked up: nothing more
        // downloads, and reconcile shows it off.
        if (!enabled()) {
          reconcile();
          return;
        }
        if (kept) {
          setStatus({ phase: 'ready', received: state.received, total: state.total, waitReason: null });
          reconcile();
          return;
        }
        const why = blocker();
        if (userPaused || (why !== null && ENDS.has(why))) {
          setStatus({ phase: userPaused ? 'paused' : 'waiting', received: state.received, total: state.total + ENGINE_BYTES, waitReason: null });
          reconcile();
          return;
        }
        fetchEngine();
        return;
      }
      setStatus({ phase: 'waiting', received: state.received, total: state.total, waitReason: null });
      reconcile();
    },
    (error: Error) => {
      job = null;
      const code = (error as MatchingWorkerError).code;
      if (!enabled()) {
        // Switched off during the download: reconcile shows that.
      } else if (error instanceof MatchingCancelled || code === 'stopped') {
        setStatus({ phase: userPaused ? 'paused' : 'waiting', waitReason: null });
      } else if (code === 'no-room') {
        setStatus({ phase: 'failed', error: "There isn't enough free space on this device for the model" });
      } else {
        console.error('The matching model download failed', error);
        const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
        setStatus({ phase: 'failed', error: offline ? "You're offline. Connect to the internet and try again" : "The download didn't work. Try again" });
      }
      reconcile();
    }
  );
}

function stopDownload(): void {
  if (!job || !worker) return;
  void ask({ type: 'stop', target: job.id }).promise.catch(() => undefined);
}

/**
 * Downloads the engine, the model's last part in the desktop app, once its
 * files are here. Stopped where the files' download would be (stopEngineJob):
 * it is one request in the desktop app, so it can't hold still the way they do.
 */
function fetchEngine(): void {
  const want = new AbortController();
  engineJob = want;
  setStatus({ phase: 'downloading', waitReason: null, error: null });
  void (async () => {
    // Counted in the download, so it doesn't show done with the engine to come.
    const files = await storedState(MODEL_FILES);
    if (engineJob === want && !(await engineKept())) setStatus({ received: files.received, total: files.total + ENGINE_BYTES });
    return engineHere(want.signal);
  })().then(async (here) => {
    if (engineJob === want) engineJob = null;
    if (!enabled()) {
      // Switched off meanwhile: reconcile shows that.
    } else if (here) {
      const state = await storedState(MODEL_FILES);
      setStatus({ phase: 'ready', received: state.received, total: state.total, waitReason: null });
    } else if (want.signal.aborted) {
      // Paused, Data Saver, offline or the app closing: it starts again once that's over.
      setStatus({ phase: userPaused ? 'paused' : 'waiting', waitReason: null });
    } else {
      const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
      setStatus({ phase: 'failed', error: offline ? "You're offline. Connect to the internet and try again" : "The download didn't work. Try again" });
    }
    reconcile();
  });
}

// The background remover downloads the same engine: once it's here, a model
// whose files are all here is ready, with nothing left to ask for.
onEngineKept(() => {
  const waitingForEngine = () =>
    filesComplete && !job && !engineJob && enabled() && (status.phase === 'waiting' || status.phase === 'paused');
  if (!waitingForEngine()) return;
  void storedState(MODEL_FILES).then((state) => {
    if (!state.complete || !waitingForEngine()) return;
    setStatus({ phase: 'ready', received: state.received, total: state.total, waitReason: null });
    reconcile();
  });
});

function stopEngineJob(): void {
  const want = engineJob;
  engineJob = null;
  want?.abort();
}

/** Holds the running download still, or lets it carry on. Only a change is sent. */
function holdJob(held: boolean): void {
  if (!job || job.held === held || !worker) return;
  job.held = held;
  void ask({ type: 'hold', target: job.id, held }).promise.catch(() => undefined);
}

/**
 * Brings everything in line with the switch, the app, Quick start and the
 * page: starts, holds, lets go on or stops the download, and ends the worker
 * when nothing needs it.
 */
function reconcile(): void {
  if (typeof window === 'undefined') return;
  watchPage();
  if (!enabled()) {
    cancelScheduled();
    endWorker();
    job = null;
    stopEngineJob();
    if (status.phase !== 'off') setStatus({ ...OFF });
    return;
  }
  listenForInput();
  // In the background the model is let go, loaded or mid-request; the download goes on.
  if (document.visibilityState === 'hidden') interruptModel();
  if (status.phase === 'off') {
    // Once the app is open with its designs loaded, so the design data can be
    // checked against them before anything downloads.
    if (app.open && app.catalog) void check();
    return;
  }
  if (status.phase === 'checking') return;
  const why = blocker();
  if (engineJob) {
    if (userPaused || (why !== null && ENDS.has(why))) {
      cancelScheduled();
      stopEngineJob();
    }
  } else if (job) {
    if (userPaused || (why !== null && ENDS.has(why))) {
      cancelScheduled();
      stopDownload();
    } else if (why !== null) {
      cancelScheduled();
      holdJob(true);
    } else if (inputHolds() && !quietNow()) {
      holdJob(true);
      scheduleGo();
    } else if (job.held) {
      scheduleGo();
    }
  } else if (status.phase === 'waiting' && !why && !userPaused) {
    scheduleGo();
  } else {
    cancelScheduled();
    if (status.phase === 'waiting') setStatus({ waitReason: why === 'offline' || why === 'save-data' ? why : null });
  }
  if (!screen.active && !job) endWorker();
}

/**
 * The app says it is open, with the bank hashes of the designs it loaded
 * (matchingCatalogOf), or that it closed. Open, matching checks the device and
 * downloads the model in the background; Quick start need not be open.
 */
export function setMatchingApp(patch: Partial<typeof app>): void {
  Object.assign(app, patch);
  reconcile();
}

/** Quick start tells the controller whether it is on screen and busy. */
export function setMatchingScreen(patch: Partial<Omit<typeof screen, 'lastInput'>>): void {
  Object.assign(screen, patch);
  reconcile();
}

/**
 * A click, key or wheel: model work waits for things to go quiet, and in
 * Quick start a running download holds still until they do.
 */
export function noteMatchingInput(): void {
  screen.lastInput = Date.now();
  if (job && !job.held && inputHolds()) {
    holdJob(true);
    scheduleGo();
  }
}

/**
 * Every ranked design's bank hash, as scripts/gen-template-embeddings.mjs
 * embedded its text, which is how a stale vector is caught. Built once per
 * list of designs, for the app's check before a download and for Quick
 * start's requests alike.
 */
const catalogs = new WeakMap<Project[], CatalogItem[]>();
export function matchingCatalogOf(templates: Project[]): CatalogItem[] {
  const known = catalogs.get(templates);
  if (known) return known;
  const byId = new Map(templates.map((template) => [template.id, template]));
  const catalog = [...templateIndexOf(templates).values()].map((entry) => ({
    id: entry.id,
    hash: templateHash(templateDescriptor(byId.get(entry.id) ?? { name: entry.name }, entry)),
  }));
  catalogs.set(templates, catalog);
  return catalog;
}

/**
 * Turns matching back on from Settings. The device is looked at and the model
 * downloads in the background as at startup, once things are quiet after the
 * click on the switch.
 */
export function enableMatching(): void {
  // The click on the switch itself, which came before anything was listening.
  noteMatchingInput();
  userPaused = false;
  writePreference('templateMatching', true);
  reconcile();
}

/** Turns matching off. Downloaded files stay until removed. */
export function disableMatching(): void {
  writePreference('templateMatching', false);
  reconcile();
}

export function pauseDownload(): void {
  userPaused = true;
  cancelScheduled();
  if (job) stopDownload();
  else if (engineJob) stopEngineJob();
  else if (status.phase === 'waiting') setStatus({ phase: 'paused' });
}

export function resumeDownload(): void {
  userPaused = false;
  if (status.phase === 'paused') setStatus({ phase: 'waiting', error: null });
  reconcile();
}

/** Downloads even though the device asks to save data, because the user said so. */
export function downloadDespiteDataSaver(): void {
  dataSaverOverride = true;
  reconcile();
}

/** Tries again after a failure: the model, or the whole check from the start. */
export function retryMatching(): void {
  if (status.phase === 'failed' || status.phase === 'unsupported') {
    setStatus({ phase: 'off', bank: 'unchecked', model: 'idle', error: null });
  } else {
    setStatus({ model: 'idle', error: null });
  }
  reconcile();
}

/**
 * Bytes of model files on this device, finished or not. Opens the database
 * only when matching is on or a download started here, so asking creates
 * nothing for someone who turned matching off before it downloaded.
 */
export async function matchingBytesStored(): Promise<number> {
  let started = false;
  try {
    started = window.localStorage.getItem(STORED_KEY) !== null;
  } catch {
    started = false;
  }
  return started || enabled() ? storedBytes() : 0;
}

/**
 * Turns matching off and deletes its files and remembered answers. Nothing
 * else. Off, because matching is on by default and would download the model
 * again in the background straight away.
 */
export async function removeMatchingModel(): Promise<void> {
  writePreference('templateMatching', false);
  try {
    window.localStorage.removeItem(STORED_KEY);
  } catch {
    // Nothing to remove.
  }
  reconcile();
  queryCache.clear();
  shotCache.clear();
  await deleteAllFiles();
  filesComplete = false;
  setStatus({ ...OFF });
}

// --- matching -------------------------------------------------------------------------------

let modelLoaded = false;
/** Bumped whenever earlier answers stop counting: the switch, the screen, the worker. */
let requestGeneration = 0;
let chain: Promise<unknown> = Promise.resolve();

/** One request in the worker at a time; a request cancelled while it waited never goes. */
function exclusive<T>(generation: number, work: () => Promise<T>): Promise<T> {
  const next = chain.then(() => {
    if (generation !== requestGeneration) throw new MatchingCancelled();
    return work();
  });
  chain = next.catch(() => undefined);
  return next;
}

function remember<K, V>(cache: Map<K, V>, key: K, value: V, limit: number): void {
  cache.delete(key);
  cache.set(key, value);
  while (cache.size > limit) cache.delete(cache.keys().next().value as K);
}

/** Answers kept for this session's searches and screenshots, never written anywhere. */
const queryCache = new Map<string, Float32Array>();
const shotCache = new Map<string, Float32Array>();
const CACHE_LIMIT = 40;

/**
 * Loads the model in the worker. The first load of a session starts WebGPU,
 * which holds the browser's frames for a moment, so it waits like the rest.
 */
async function ensureModel(generation: number, stop: () => void): Promise<void> {
  if (modelLoaded) return;
  try {
    await exclusive(generation, async () => {
      await whenFree(stop);
      setStatus({ model: 'loading', error: null });
      // The desktop app downloads onnxruntime's engine with the model
      // (fetchEngine). Loading without it would leave the worker failed for
      // good, so it's looked for first. It isn't downloaded here: that goes
      // by the download's rules (Data Saver, paused, offline).
      if (!(await engineKept())) throw new MatchingWorkerError(ENGINE_MISSING, 'engine');
      // Quick start may have closed, the page gone to the background or
      // matching been switched off meanwhile, so the load waits for its turn
      // again, or ends when it's no longer wanted.
      await whenFree(stop);
      return ask<{ ms: number }>({ type: 'load' }).promise;
    });
  } catch (error) {
    if (!modelLoaded && status.model === 'loading') setStatus({ model: 'idle' });
    // onnxruntime keeps a failed start for as long as its worker lives, so
    // the next try gets a new worker. Only the load was in it: the model
    // loads once every file is here, never beside a download.
    if (error instanceof MatchingWorkerError && worker && !job) {
      worker.terminate();
      worker = null;
      const left = [...pending.values()];
      pending.clear();
      left.forEach((entry) => entry.reject(new MatchingWorkerError(MODEL_STOPPED)));
    }
    throw error;
  }
  modelLoaded = true;
  setStatus({ model: 'ready' });
}

/**
 * One request to the model, loaded first when it isn't. A request stopped
 * because the page went to the background (interruptModel) runs again, model
 * load and all, once the page is in front again: whenFree waits for that, so
 * nothing runs in between.
 */
async function modelStep<T>(generation: number, stop: () => void, body: Body): Promise<T> {
  for (;;) {
    try {
      await ensureModel(generation, stop);
      return await exclusive(generation, async () => {
        await whenFree(stop);
        return ask<T>(body).promise;
      });
    } catch (error) {
      if (!(error instanceof MatchingInterrupted)) throw error;
    }
  }
}

async function embedQuery(generation: number, query: string, stop: () => void): Promise<Float32Array> {
  const cached = queryCache.get(query);
  if (cached) return cached;
  const [vector] = await modelStep<Float32Array[]>(generation, stop, { type: 'texts', texts: [`${QUERY_PREFIX}${query}`], dims: MATCHING.dims });
  remember(queryCache, query, vector, CACHE_LIMIT);
  return vector;
}

async function embedShot(generation: number, shot: MatchingShot, stop: () => void): Promise<Float32Array> {
  const key = `${MATCHING.dims}:${MATCHING.shotBudget}:${shot.key}`;
  const cached = shotCache.get(key);
  if (cached) return cached;
  const vector = await modelStep<Float32Array>(generation, stop, { type: 'image', src: shot.src, softTokens: MATCHING.shotBudget, dims: MATCHING.dims });
  remember(shotCache, key, vector, CACHE_LIMIT);
  return vector;
}

// The bank, read once a session and checked against each catalog it is used with.
let bankFile: Promise<unknown | null> | null = null;
const bankChecks = new Map<string, TemplateBank | 'stale'>();

/**
 * The bank file. Fresh from the server when it answers, and otherwise the
 * browser's stored copy, so a session that starts offline still matches; the
 * check against the catalog decides whether an older copy is any use.
 */
async function readBank(): Promise<unknown | null> {
  for (const cache of ['no-cache', 'force-cache'] as const) {
    try {
      const response = await fetch(withBasePath(BANK_PATH), { cache });
      if (response.ok) return await response.json();
    } catch {
      // Offline, or not in the browser's store: the next way, or nothing.
    }
  }
  return null;
}

/** The bank for `catalog`, 'stale' when it was made for other designs, 'unreachable' when it could not be read. */
async function bankFor(catalog: CatalogItem[]): Promise<TemplateBank | 'stale' | 'unreachable'> {
  const key = hash32(catalog.map((t) => `${t.id}:${t.hash}`).join('\n'));
  const known = bankChecks.get(key);
  if (known !== undefined) return known;
  bankFile ??= readBank();
  const raw = await bankFile;
  if (raw === null) {
    // Ask again next time.
    bankFile = null;
    return 'unreachable';
  }
  const checked = checkBank(raw, catalog);
  if (!checked.ok) console.warn('Matching with the model is off: the template vectors do not fit this catalog', checked.reason);
  const answer = checked.ok ? checked.bank : 'stale';
  bankChecks.set(key, answer);
  return answer;
}

/** The screenshots read for a request: at most three, spread over the set, the same three every time. */
export function sampleShots<T>(shots: T[]): T[] {
  if (shots.length <= 3) return shots;
  return [shots[0], shots[Math.round((shots.length - 1) / 2)], shots[shots.length - 1]];
}

export interface MatchingShot {
  /** Stable for the same uploaded image: its id and content signals. */
  key: string;
  /** The small JPEG copy the intake keeps for models (aiDataUrl). */
  src: string;
}

export interface MatchingSignals {
  query: Similarities | null;
  shots: Similarities | null;
  /** What they were computed for: the search, and the read screenshots by key. */
  forQuery: string;
  forShots: string;
}

/**
 * Turns a search and screenshots into similarities with the model. Null when
 * the shipped vectors do not fit the catalog or could not be read (the status
 * says which); MatchingCancelled when the answer stopped counting while it
 * was being worked out (`isCancelled`, the switch, Quick start closing).
 */
export async function computeSignals(
  input: { query: string; shots: MatchingShot[]; catalog: CatalogItem[] },
  isCancelled: () => boolean = () => false
): Promise<MatchingSignals | null> {
  const generation = requestGeneration;
  const stop = () => {
    if (isCancelled() || generation !== requestGeneration) throw new MatchingCancelled();
  };
  const bank = await bankFor(input.catalog);
  stop();
  if (bank === 'stale' || bank === 'unreachable') {
    noteBank(bank);
    return null;
  }
  setStatus({ bank: 'ok' });
  const query = input.query.trim();
  const sampled = sampleShots(input.shots);
  const fromQuery = query ? querySimilarities(await embedQuery(generation, query, stop), bank) : null;
  stop();
  let fromShots: Similarities | null = null;
  if (sampled.length > 0) {
    const vectors: Float32Array[] = [];
    for (const shot of sampled) {
      vectors.push(await embedShot(generation, shot, stop));
      stop();
    }
    fromShots = shotSimilarities(vectors, bank);
  }
  return { query: fromQuery, shots: fromShots, forQuery: query, forShots: sampled.map((shot) => shot.key).join('|') };
}

export interface MatchingInput {
  /** Quick start is the view on screen. */
  active: boolean;
  /** Files are being read or a project is being built. */
  busy: boolean;
  query: string;
  shots: MatchingShot[];
  /** Every ranked template's id and bank hash (templateHash), in catalog order. */
  catalog: CatalogItem[] | null;
}

export interface MatchingResult {
  /**
   * The latest similarities, or null when there are none for what is on
   * screen or the model can't be used (failed, stale, files gone): the plain
   * order is the one to show then.
   */
  signals: MatchingSignals | null;
  /** A request is on its way. */
  working: boolean;
}

/** The model's files are here and it has not failed: matching can be asked for. */
function canMatch(): boolean {
  return status.phase === 'ready' && status.model !== 'failed';
}

/** What a failed request means for the status: no GPU, a file to fetch again, or a model that failed. */
function noteFailure(error: unknown): void {
  const code = (error as MatchingWorkerError).code;
  if (code === 'no-gpu') {
    endWorker();
    setStatus({ phase: 'unsupported', model: 'idle', error: UNSUPPORTED });
  } else if (code === 'engine') {
    // The engine went missing (its copy was cleared): download it again, by
    // the download's rules.
    filesComplete = true;
    setStatus({ phase: userPaused ? 'paused' : 'waiting', model: 'idle', error: null });
    void storedState(MODEL_FILES).then((state) => setStatus({ received: state.received, total: state.total + ENGINE_BYTES }));
    reconcile();
  } else if (code === 'missing') {
    // The browser cleared a file, or one no longer passes its check: download it again.
    endWorker();
    filesComplete = false;
    setStatus({ phase: 'waiting', model: 'idle' });
    void storedState(MODEL_FILES).then((state) => setStatus({ received: state.received, total: state.total }));
    reconcile();
  } else {
    console.error('Matching with the model failed', error);
    const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
    setStatus({ model: 'failed', error: offline ? MODEL_OFFLINE : MODEL_FAILED });
  }
}

/**
 * Quick start's side of matching. Tells the controller where the screen
 * stands and, while the model is on the device, keeps the similarities for
 * the search and the screenshots up to date, the newest request only.
 *
 * It listens to whether matching can run and nothing else: Quick start draws
 * dozens of live designs, and drawing them again for each progress step of a
 * download is what made its frames slow. MatchingControl reads the full state.
 */
export function useTemplateMatching(input: MatchingInput): MatchingResult {
  const ready = useSyncExternalStore(subscribeMatchingStatus, canMatch, () => false);
  const [signals, setSignals] = useState<MatchingSignals | null>(null);
  const [working, setWorking] = useState(false);
  const lastQuery = useRef<string | null>(null);

  useEffect(() => {
    setMatchingScreen({ active: input.active, busy: input.busy });
  }, [input.active, input.busy]);

  useEffect(() => () => setMatchingScreen({ active: false, busy: false }), []);

  const query = input.query.trim();
  const shotsKey = sampleShots(input.shots).map((shot) => shot.key).join('|');
  const catalogKey = input.catalog ? hash32(input.catalog.map((t) => `${t.id}:${t.hash}`).join('\n')) : '';

  useEffect(() => {
    if (!ready || !input.active || !input.catalog || (!query && !shotsKey)) {
      setWorking(false);
      setSignals(null);
      return;
    }
    let cancelled = false;
    // Typing waits for a pause; a new set of screenshots goes at once.
    const delay = lastQuery.current !== null && lastQuery.current !== query ? 400 : 0;
    lastQuery.current = query;
    const timeout = setTimeout(async () => {
      setWorking(true);
      try {
        const next = await computeSignals({ query, shots: input.shots, catalog: input.catalog! }, () => cancelled);
        if (!cancelled) setSignals(next);
      } catch (error) {
        if (cancelled || error instanceof MatchingCancelled) return;
        noteFailure(error);
        setSignals(null);
      } finally {
        if (!cancelled) setWorking(false);
      }
    }, delay);
    return () => {
      cancelled = true;
      clearTimeout(timeout);
    };
    // input.shots is described by shotsKey and input.catalog by catalogKey.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, input.active, query, shotsKey, catalogKey]);

  // The same render that learns the model can't be used shows the plain order.
  return { signals: ready ? signals : null, working };
}
