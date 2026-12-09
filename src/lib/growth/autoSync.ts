// When Growth syncs an app without being asked.
//
// An app is due once its newest sync is older than the user's setting
// (refreshHours). Each sync that starts is noted, the user's own too, so a
// sync that keeps failing (an expired key, no network) is tried again an hour
// later rather than on every render, and so the Growth view and the
// background monitor (monitor.ts) never both start the same app. A sync the
// user stops counts as an attempt too, so Growth waits an hour before it
// starts that app again on its own. One stopped because its view went away is
// forgotten, so showing Growth again tries again.
//
// The note lives for the editor session only. An attempt from an earlier
// session is no reason to wait: the stored last sync time decides then.

const HOUR_MS = 3_600_000;
/** The longest wait a browser timer keeps. Past it, the timer fires at once. */
const LONGEST_TIMER_MS = 2_147_483_647;

const attempts = new Map<string, number>();

/**
 * When the app is due: once its newest sync is older than the setting, and
 * the hour after its last attempt is up. Null when the setting is off. A time
 * already past means it is due now.
 */
export function autoSyncDueAt(appId: string, lastSync: number | null | undefined, refreshHours: number): number | null {
  if (!(refreshHours > 0)) return null;
  const interval = refreshHours * HOUR_MS;
  const tried = attempts.get(appId);
  return Math.max(lastSync ? lastSync + interval : 0, tried !== undefined ? tried + Math.min(interval, HOUR_MS) : 0);
}

export function dueForAutoSync(
  appId: string,
  lastSync: number | null | undefined,
  refreshHours: number,
  now: number = Date.now()
): boolean {
  const at = autoSyncDueAt(appId, lastSync, refreshHours);
  return at !== null && now >= at;
}

/**
 * How long a screen waits to look again at `at`, when something that held an
 * app back ends: a second past it, so the hold is over when it looks.
 */
export function waitUntil(at: number, now: number = Date.now()): number {
  return Math.min(Math.max(0, at - now) + 1_000, LONGEST_TIMER_MS);
}

export function noteAutoSync(appId: string, now: number = Date.now()): void {
  attempts.set(appId, now);
}

export function forgetAutoSync(appId: string): void {
  attempts.delete(appId);
}

/** For tests. */
export function resetAutoSync(): void {
  attempts.clear();
}
