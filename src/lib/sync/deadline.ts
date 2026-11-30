// How long a request to a place may take before a sync gives up on it.

/** A request to the place took too long. It was called off, and the sync stops for now. */
export class SyncTimeoutError extends Error {}

/**
 * `work`, or a SyncTimeoutError after `ms`. `work` gets a signal that calls
 * its requests off at that moment, so a slow upload stops rather than going
 * on unseen. A write called off can still land at the place later: a sync
 * checks what its document there says before trusting it
 * (src/lib/social/sync.ts).
 */
export function within<T>(work: (signal: AbortSignal) => Promise<T>, ms: number): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new SyncTimeoutError('The place took too long to answer'));
      controller.abort();
    }, ms);
  });
  return Promise.race([work(controller.signal), deadline]).finally(() => clearTimeout(timer));
}
