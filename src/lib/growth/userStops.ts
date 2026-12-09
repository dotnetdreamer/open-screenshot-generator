// A run the user stopped is not started again on its own for an hour: not by
// its screen when it shows, not by a background pass. Check now still runs it.
//
// Before, a stopped Competitors check saved what it had read, which reloaded
// the list on screen. The list still looked due, so the screen started the
// check again at once and asked every store a second time (the eleventh
// audit). A stopped keyword check came back the next time Keywords showed,
// and a stopped look for new keywords with the next background pass.
//
// The note is kept here at once, for this window, since the screen can reload
// before anything is written. It is also stored, so the main window's
// background pass and a reloaded window keep to it too. A stopped Growth
// refresh is held in this window by autoSync.ts, and in the others by the
// note here ('sync').
//
// A run that starts on its own reads the note twice: before it asks for its
// lock, and again once it holds it. Read only before, a Stop in another window
// could land in between, and the run went ahead (the twelfth audit).

import { readMeta, writeMeta } from './db';

const HOLD_MS = 3_600_000;

export type StoppedRun = 'rivals' | 'keywords' | 'discovery' | 'sync';

const notes = new Map<string, number>();

const storeKey = (run: StoppedRun, owner: string) => `growth:stopped:${run}:${owner}`;

/** The user pressed Stop on this run of this list. A note that can't be stored still holds in this window. */
export function noteUserStop(run: StoppedRun, owner: string, now: number = Date.now()): void {
  notes.set(storeKey(run, owner), now);
  void writeMeta(storeKey(run, owner), now).catch(() => undefined);
}

/** Whether the user stopped it within the hour in this window. For a screen deciding as it draws. */
export function stoppedHere(run: StoppedRun, owner: string, now: number = Date.now()): boolean {
  const at = notes.get(storeKey(run, owner));
  return at !== undefined && now - at < HOLD_MS;
}

/** Whether the user stopped it within the hour in any window. A stored note that can't be read holds nothing. */
export async function stoppedLately(run: StoppedRun, owner: string, now: number = Date.now()): Promise<boolean> {
  if (stoppedHere(run, owner, now)) return true;
  const at = await readMeta<number>(storeKey(run, owner)).catch(() => undefined);
  return typeof at === 'number' && now - at < HOLD_MS;
}

/**
 * When the hold of the user's latest Stop of it ends, in any window, or null
 * when nothing holds it. For a run that starts on its own and looks again
 * when the hour is up.
 */
export async function stopHeldUntil(run: StoppedRun, owner: string, now: number = Date.now()): Promise<number | null> {
  const here = notes.get(storeKey(run, owner));
  const stored = await readMeta<number>(storeKey(run, owner)).catch(() => undefined);
  const at = Math.max(here ?? -Infinity, typeof stored === 'number' ? stored : -Infinity);
  return now - at < HOLD_MS ? at + HOLD_MS : null;
}

/** For tests: forget the notes kept in this window. The stored ones go with the database. */
export function resetUserStops(): void {
  notes.clear();
}
