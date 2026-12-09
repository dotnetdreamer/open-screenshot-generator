// Requests for Growth's store clients (asc.ts for Apple, play.ts for Google),
// with the sync's Stop wired into each one.

import { bridgeFetch } from '@/lib/account/transport';

export function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw new DOMException('The sync was stopped', 'AbortError');
}

/**
 * How a Growth run asks for its Web Lock: with `wait`, it waits for the lock
 * and Stop ends the wait; without, it takes the lock only if it is free. The
 * API refuses a signal beside ifAvailable, and a lock taken at once needs
 * none. Before, Stop pressed while another window held the lock did nothing
 * until that window's run ended (the eighth audit's review).
 */
export function lockOptions(wait: boolean | undefined, signal?: AbortSignal): LockOptions {
  if (!wait) return { ifAvailable: true };
  return signal ? { signal } : {};
}

/**
 * A run's Web Lock, taken as lockOptions says, with `waiting` called first
 * when another run holds it and this one is to wait for it, so its screen
 * can show the run as waiting, with its Stop. Before, a check waiting for
 * another window's showed nothing until it started, and its screen offered
 * Check now (ninth audit). `started` is called when that wait ends, before
 * the run: the screen said it was waiting until the run's first count
 * (tenth audit). A free lock is taken at once, without either call, so
 * nothing about waiting flashes on screen.
 */
export async function requestLock<T>(
  locks: LockManager,
  name: string,
  options: { wait?: boolean; signal?: AbortSignal; waiting: () => void; started?: () => void },
  task: (lock: Lock | null) => Promise<T>
): Promise<T> {
  if (!options.wait) return locks.request(name, lockOptions(false), task);
  // Stopped already: nothing runs, as a request with a stopped signal refuses at once.
  if (options.signal?.aborted) throw options.signal.reason ?? new DOMException('The run was stopped', 'AbortError');
  const busy = Symbol('busy');
  const free = await locks.request(name, { ifAvailable: true }, (lock) => (lock ? task(lock) : busy));
  if (free !== busy) return free as T;
  options.waiting();
  return locks.request(name, lockOptions(true, options.signal), (lock) => {
    options.started?.();
    return task(lock);
  });
}

/**
 * A call Stop can't cancel, such as a desktop command, made so Stop ends the
 * wait for it: the call goes on, and its answer is dropped when it comes.
 * Before, Stop on Competitors waited for an App Store page in flight, up to
 * 45 s (the eighth audit's review).
 */
export function untilStopped<T>(work: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return work;
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new DOMException('The sync was stopped', 'AbortError'));
    if (signal.aborted) {
      // The call's own failure, if it comes, has nobody left to tell.
      work.catch(() => undefined);
      onAbort();
      return;
    }
    signal.addEventListener('abort', onAbort, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
  });
}

/**
 * fetch with the sync's stop button wired in, until the answer's body has
 * been read: Stop then fails the read too. The signal goes straight to
 * bridgeFetch, whose desktop fetch lets go of it once a body is read to its
 * end (desktopFetch.ts).
 */
export async function fetchWithStop(url: string, init: RequestInit, signal?: AbortSignal): Promise<Response> {
  throwIfAborted(signal);
  const doFetch = await bridgeFetch();
  try {
    const response = await doFetch(url, { ...init, signal });
    throwIfAborted(signal);
    return response;
  } catch (error) {
    // A failed request after Stop is the Stop, whatever it failed with, so
    // it isn't reported as a failed feed.
    throwIfAborted(signal);
    throw error;
  }
}

/** A pause that the sync's Stop ends early. */
export function pause(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new DOMException('The sync was stopped', 'AbortError'));
    const timer = setTimeout(done, ms);
    function done() {
      signal?.removeEventListener('abort', stopped);
      resolve();
    }
    function stopped() {
      clearTimeout(timer);
      reject(new DOMException('The sync was stopped', 'AbortError'));
    }
    signal?.addEventListener('abort', stopped, { once: true });
  });
}

/** How long the server asks to wait, from Retry-After in seconds, within reason. */
export function retryAfter(response: Response, fallbackMs: number): number {
  const seconds = Number(response.headers.get('retry-after'));
  return Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds * 1000, 30_000) : fallbackMs;
}
