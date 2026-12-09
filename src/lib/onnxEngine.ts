// onnxruntime-web's WebAssembly engine, which the background remover
// (src/lib/cutout) and Quick start's matching (src/lib/intake) both load from
// public/cutout/ort/. The desktop app downloads it the first time it's needed
// (scripts/desktop-files.mjs, src-tauri/src/web_files.rs); the App Store build
// carries it. A worker whose first load finds no engine keeps failing, since
// onnxruntime never starts again in it, so each makes sure of the engine with
// `engineHere` before it loads a model.

import { withBasePath } from '@/lib/basePath';
import { isTauri } from '@/lib/desktop';

/** The engine's file. */
export const ENGINE_PATH = '/cutout/ort/ort-wasm-simd-threaded.asyncify.wasm';

/**
 * Whether onnxruntime may run in this browser. Not in Apple's WebKit: Safari,
 * every browser on an iPhone or iPad, and the Mac app. Measured in the Mac app
 * on macOS 26.6 in December 2026: after the first cut or match, WebKit's
 * optimizing WebAssembly compiler worked for minutes on onnxruntime's largest
 * functions (up to 1.5 MB each), at full speed on one to three threads and on
 * after the worker had ended, and its memory took the page from 0.3 GB past
 * 7 GB, to the 8 GB mark where WebKit ends a page. A page can't turn that
 * compiler off. There the background remover uses Apple's subject cut-out
 * (the Mac app) or the colour cut, and Quick start sorts designs without
 * its model.
 */
export function onnxRunsHere(): boolean {
  if (typeof navigator === 'undefined') return true;
  const agent = navigator.userAgent ?? '';
  // Every browser on an iPhone or iPad is WebKit, whatever it calls itself.
  if (/\b(iPhone|iPad|iPod)\b/.test(agent)) return false;
  if (!/\bMacintosh\b/.test(agent)) return true;
  // An iPad can say it's a Mac; it has a touch screen.
  if ((navigator.maxTouchPoints ?? 0) > 1) return false;
  // `HeadlessChrome/` is Chrome too: the CLI runs the editor in it.
  return !/\bAppleWebKit\//.test(agent) || /\b(Chrome|HeadlessChrome|Chromium|Edg|OPR|Firefox)\//.test(agent);
}
/**
 * Its size, for the download the background remover shows. Kept in step with
 * the onnxruntime-web the app is built with by tests/unit/onnxEngine.test.ts.
 */
export const ENGINE_BYTES = 28_747_738;

/** The engine's download under way, shared by every caller that wants it. */
interface EngineFetch {
  promise: Promise<boolean>;
  abort: AbortController;
  /** Callers waiting for it. One without a signal waits until it ends. */
  wants: number;
}

let engineFetch: EngineFetch | null = null;

let pageName: Promise<string> | null = null;

/**
 * This page, as the desktop app names it (abs_web_files_page): a reload puts
 * a new page in the same window under a new name, and a word that arrives late
 * from an old page, even one asking for the engine, is ignored there
 * (web_files.rs `wanter`). Empty from a build that doesn't name pages.
 */
function thisPage(): Promise<string> {
  pageName ??= import('@tauri-apps/api/core')
    .then(({ invoke }) => invoke<unknown>('abs_web_files_page'))
    .then((name) => (typeof name === 'string' ? name : ''))
    .catch(() => '');
  return pageName;
}

const keptListeners = new Set<() => void>();

/**
 * Calls `listener` each time a download of the engine in this page ends with
 * it here, whoever asked for it: what Quick start downloads, the background
 * remover has too, and the other way round. Returns the way to stop.
 */
export function onEngineKept(listener: () => void): () => void {
  keptListeners.add(listener);
  return () => void keptListeners.delete(listener);
}

/**
 * The last download's word to the desktop app that its request ended
 * (abs_web_files_release). The next download's resume waits for it, so the
 * two can't arrive the other way round and leave this window wanting nothing.
 */
let released: Promise<unknown> = Promise.resolve();

/** Which of the engine's files the desktop app has still to download. */
async function stillMissing(): Promise<unknown[]> {
  const { invoke } = await import('@tauri-apps/api/core');
  const answer = await invoke<unknown>('abs_web_files_missing', { paths: [ENGINE_PATH] });
  return Array.isArray(answer) ? answer : [];
}

/**
 * Whether the engine is on this computer, without downloading it. False when
 * the desktop app can't say. Elsewhere, and in the App Store build, it is.
 */
export async function engineKept(): Promise<boolean> {
  if (!isTauri()) return true;
  try {
    return !(await stillMissing()).length;
  } catch {
    return false;
  }
}

function startEngineFetch(): EngineFetch {
  const abort = new AbortController();
  const shared: EngineFetch = { promise: Promise.resolve(false), abort, wants: 0 };
  shared.promise = (async () => {
    if (!(await stillMissing()).length) return true;
    const { invoke } = await import('@tauri-apps/api/core');
    // A stop holds the engine's download in the desktop app until it's asked
    // for again, here, and only while this download is still wanted: one
    // stopped while the engine was being looked up keeps the hold. Builds
    // before abs_web_files_resume had no hold to lift.
    if (abort.signal.aborted) return false;
    await released;
    const page = await thisPage();
    if (abort.signal.aborted) return false;
    await invoke('abs_web_files_resume', { paths: [ENGINE_PATH], page }).catch(() => undefined);
    if (abort.signal.aborted) return false;
    try {
      // Read to the end, so WebKit finishes its URL scheme task.
      await (await fetch(withBasePath(ENGINE_PATH), { cache: 'no-store', signal: abort.signal })).arrayBuffer();
    } catch {
      // Offline, refused or stopped: the check below says which way it went.
    }
    // The request ended. Unless a stop let go of the engine already, say so:
    // a window still counted as wanting it would keep another window's Stop
    // from ending a later download, and a download that goes on after its
    // page is going (a reload ends the request first) ends there.
    if (!abort.signal.aborted) {
      released = invoke('abs_web_files_release', { paths: [ENGINE_PATH], page }).catch(() => undefined);
    }
    const here = !abort.signal.aborted && !(await stillMissing()).length;
    if (here) {
      for (const listener of keptListeners) {
        try {
          listener();
        } catch (error) {
          console.warn('A listener for the engine failed', error);
        }
      }
    }
    return here;
  })()
    .catch(() => false)
    .finally(() => {
      if (engineFetch === shared) engineFetch = null;
    });
  engineFetch = shared;
  return shared;
}

/** Ends a download nobody wants any more, here and in the desktop app's own. */
function stopEngineFetch(shared: EngineFetch): void {
  if (engineFetch === shared) engineFetch = null;
  shared.abort.abort();
  void Promise.all([import('@tauri-apps/api/core'), thisPage()])
    .then(([{ invoke }, page]) => invoke('abs_web_files_stop', { paths: [ENGINE_PATH], page }))
    .catch(() => undefined);
}

/**
 * Whether the engine is on this computer, downloading it first in the desktop
 * app when it isn't. Callers share one download. `signal` says when a caller
 * no longer wants it, its Stop or matching switched off say: that caller gets
 * false at once, and the download stops when no caller wants it any more, in
 * the desktop app's download too, which then waits until the engine is asked
 * for again. A caller without a signal wants it until it ends. False also when
 * it can't be had, offline say. Elsewhere, and in the App Store build, the
 * engine is always here.
 */
export function engineHere(signal?: AbortSignal): Promise<boolean> {
  if (!isTauri()) return Promise.resolve(true);
  if (signal?.aborted) return Promise.resolve(false);
  const shared = engineFetch ?? startEngineFetch();
  shared.wants += 1;
  if (!signal) return shared.promise;
  return new Promise<boolean>((resolve) => {
    const leave = () => {
      shared.wants -= 1;
      if (shared.wants === 0) stopEngineFetch(shared);
      resolve(false);
    };
    signal.addEventListener('abort', leave, { once: true });
    void shared.promise.then((here) => {
      signal.removeEventListener('abort', leave);
      resolve(here);
    });
  });
}

/**
 * Downloads what saved work needs and the desktop app said it's missing
 * (abs_web_files_missing, at start-up): the pictures with `fetchPictures`,
 * and the engine through engineHere, so the app knows this page wants it and
 * ends its download when the window or page goes. `signal` lets go of the
 * engine.
 */
export async function prefetchSavedWork(
  missing: readonly unknown[],
  fetchPictures: (paths: string[]) => Promise<void>,
  signal?: AbortSignal
): Promise<void> {
  const pictures = missing.filter((path): path is string => typeof path === 'string' && path !== ENGINE_PATH);
  await Promise.all([fetchPictures(pictures), missing.includes(ENGINE_PATH) ? engineHere(signal) : null]);
}

