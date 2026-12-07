// Waits that setting the computer's clock cannot stretch.
//
// A wait kept as a time on the computer's clock (Date.now) lasts an hour longer
// when that clock is set back an hour, by a person or by the network putting it
// right. The time since this page loaded (performance.now) does not move with
// the computer's clock, but it can stand still while the computer sleeps. So a
// moment is kept on both clocks, and it has come once either clock says so. A
// wait can then end early, when the computer's clock jumps ahead, but never
// late. The box keeps its own time and turns down anything sent too soon.

/** One moment on both clocks, in milliseconds. */
export interface Moment {
  /** On the computer's clock: milliseconds since 1970 (Date.now). */
  readonly wall: number;
  /** Since this page loaded (performance.now). */
  readonly page: number;
}

/** A moment long gone: no wait at all. */
export const LONG_AGO: Moment = Object.freeze({ wall: -Infinity, page: -Infinity });

/** Now, on both clocks. */
export function readClocks(): Moment {
  return { wall: Date.now(), page: performance.now() };
}

/** The moment `ms` after `from`. One Infinity after it never comes. */
export function momentAfter(ms: number, from: Moment = readClocks()): Moment {
  return { wall: from.wall + ms, page: from.page + ms };
}

/** Milliseconds from `now` until `moment`: zero or less once either clock says it has come. */
export function msUntil(moment: Moment, now: Moment = readClocks()): number {
  return Math.min(moment.wall - now.wall, moment.page - now.page);
}
