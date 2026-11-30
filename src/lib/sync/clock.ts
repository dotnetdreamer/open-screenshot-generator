// The time a synced row last changed (`syncAt`) and a deletion was made, as
// every computer compares them (records.ts: the newest change wins).
//
// Two computers' clocks never agree exactly, and one can jump back when the
// network sets it right. By the wall clock alone, a change made after seeing
// another computer's version could then come out older than it and lose: a
// post's "went out", written after the try before it, losing to that try. So
// a stamp is never lower than one this computer has seen, from itself or from
// a sync, nor than the version it replaces: a change made after seeing a
// version always comes after it, whatever the clocks say.

const KEY = 'osg.sync.clock';
/** A stamp further ahead than this comes from a broken clock, and isn't followed. */
const FURTHEST = 366 * 24 * 60 * 60 * 1000;

const usable = (stamp: unknown): stamp is number => typeof stamp === 'number' && Number.isFinite(stamp) && stamp <= Date.now() + FURTHEST;

function load(): number {
  try {
    const stamp = Number(globalThis.localStorage?.getItem(KEY));
    return usable(stamp) ? stamp : 0;
  } catch {
    return 0;
  }
}

let latest = load();
let saving = false;

function save(): void {
  if (saving) return;
  saving = true;
  // Once for a run of writes. Lost with the window at worst: the next sync sees the stamps again.
  setTimeout(() => {
    saving = false;
    try {
      globalThis.localStorage?.setItem(KEY, String(latest));
    } catch {
      // Storage refused: this window still keeps it.
    }
  }, 0);
}

/** A stamp for a change made now: after every stamp seen here, and after `after`, the version it replaces. */
export function nextSyncStamp(after?: unknown): number {
  const stamp = Math.max(Date.now(), latest + 1, usable(after) ? after + 1 : 0);
  latest = stamp;
  save();
  return stamp;
}

/** Notes a stamp that came with a sync, so a change made here from now on comes after it. */
export function sawSyncStamp(stamp: unknown): void {
  if (!usable(stamp) || stamp <= latest) return;
  latest = stamp;
  save();
}
