// When things happen: the runs of a repeating post, Auto-schedule's next free
// time, the tries a send gets, follow-ups and plug checks. All pure, so the
// calendar, the post form, Bulk tools and the sender agree.

import { addCalendarDays, daysInMonth, fromZoned, weekdayOf, zoned } from './tz';
import type { FollowUp, RepeatRule, SocialPost, WeeklySlot } from './types';

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

/** A post more than this late isn't sent; it moves to Failed. */
export const LATE_LIMIT = DAY;

/** The waits between the 4 tries a send gets, about 40 minutes in all. */
export const RETRY_WAITS = [5 * MINUTE, 10 * MINUTE, 25 * MINUTE];
export const MAX_TRIES = RETRY_WAITS.length + 1;

/** Plugs look at a post this long after it went out. */
export const PLUG_CHECKS = [6 * HOUR, 12 * HOUR, 18 * HOUR];

/** Next free time looks this far ahead, in months. */
export const NEXT_FREE_MONTHS = 2;

/** The key two posts share when they go out in the same minute. */
export function minuteKey(utc: number): number {
  return Math.floor(utc / MINUTE);
}

/** When the next try is due after `tries` tries, or null when there are no tries left. */
export function nextTryAt(tries: number, lastTry: number): number | null {
  const wait = RETRY_WAITS[tries - 1];
  return wait === undefined ? null : lastTry + wait;
}

export function isTooLate(runAt: number, now: number): boolean {
  return now - runAt > LATE_LIMIT;
}

/** When each follow-up is due: each one its delay after the one before, the first after the post. */
export function followUpTimes(postedAt: number, followUps: Pick<FollowUp, 'delay'>[]): number[] {
  const times: number[] = [];
  let at = postedAt;
  for (const followUp of followUps) {
    at += Math.max(0, Math.min(24 * 60, followUp.delay)) * MINUTE;
    times.push(at);
  }
  return times;
}

export function plugCheckTimes(postedAt: number): number[] {
  return PLUG_CHECKS.map((wait) => postedAt + wait);
}

/**
 * The plug checks a look at `now` answers: every check due and not yet made
 * (after time away only the likes now matter, and a check left behind would
 * never be made). `done` is how many checks there are after this look,
 * `latest` the newest one's time. Null when none is due.
 */
export function plugChecksDue(postedAt: number, made: number, now: number): { done: number; latest: number } | null {
  const times = plugCheckTimes(postedAt);
  let done = made;
  while (done < times.length && times[done] <= now) done += 1;
  return done === made ? null : { done, latest: times[done - 1] };
}

export interface Run {
  at: number;
  /** Skipped one at a time, or while the series was paused. */
  skipped: boolean;
  /** Falls while the series is paused. */
  paused: boolean;
}

/**
 * The runs of a repeating post between `from` and `to` (both included), at
 * the wall-clock time of its first run in its own zone. Every weekday runs
 * Monday to Friday; every N months keeps the day of the month, or the last
 * day of a shorter month.
 */
export function repeatRuns(post: Pick<SocialPost, 'at' | 'timeZone' | 'repeat'>, from: number, to: number, limit = 1000): Run[] {
  if (post.at === null) return [];
  const rule = post.repeat;
  if (!rule) return post.at >= from && post.at <= to ? [{ at: post.at, skipped: false, paused: false }] : [];
  const zone = post.timeZone;
  const start = zoned(post.at, zone);
  const interval = Math.max(1, Math.floor(rule.interval || 1));
  const skipped = new Set(rule.skipped.map(minuteKey));
  const runs: Run[] = [];
  const push = (at: number) => {
    if (rule.endedAt !== undefined && at >= rule.endedAt) return false;
    if (at > to) return false;
    if (at >= from) {
      const paused = rule.paused && rule.pausedAt !== undefined && at >= rule.pausedAt;
      runs.push({ at, skipped: skipped.has(minuteKey(at)) || paused, paused });
    }
    return runs.length < limit;
  };
  const at = (date: { year: number; month: number; day: number }) => fromZoned({ ...date, hour: start.hour, minute: start.minute }, zone);

  if (rule.every === 'month') {
    for (let step = 0; step < 12 * 200; step += interval) {
      const index = start.year * 12 + (start.month - 1) + step;
      const year = Math.floor(index / 12);
      const month = (index % 12) + 1;
      const day = Math.min(start.day, daysInMonth(year, month));
      if (!push(at({ year, month, day }))) break;
    }
    return runs;
  }

  const stepDays = rule.every === 'week' ? 7 * interval : rule.every === 'day' ? interval : 1;
  // Jump close to `from` rather than walking years of days one at a time.
  let offset = 0;
  if (from > post.at) {
    const days = Math.floor((from - post.at) / DAY) - 2;
    if (days > 0) offset = Math.floor(days / stepDays) * stepDays;
  }
  for (let guard = 0; guard < 100_000; guard += 1) {
    const date = addCalendarDays(start, offset);
    offset += stepDays;
    if (rule.every === 'weekday') {
      const weekday = weekdayOf(date);
      if (weekday === 0 || weekday === 6) continue;
    }
    if (!push(at(date))) break;
  }
  return runs;
}

/** The first run of a series still to come at or after `now`, skipped ones left out. */
export function nextRun(post: Pick<SocialPost, 'at' | 'timeZone' | 'repeat'>, now: number): number | null {
  if (post.at === null) return null;
  if (!post.repeat) return post.at >= now ? post.at : null;
  const horizon = now + 3 * 366 * DAY;
  const runs = repeatRuns(post, now, horizon, 400);
  return runs.find((run) => !run.skipped)?.at ?? null;
}

/**
 * Auto-schedule's next free times, earliest first: a weekly time, read in
 * `zone`, at least a minute from now and at most two months ahead, that no
 * other post holds at that minute. `held` takes minute keys and is not
 * changed. Asking for several gives each one a different time, as Bulk tools
 * needs.
 */
export function nextFreeTimes(slots: WeeklySlot[], held: ReadonlySet<number>, now: number, zone: string, count = 1): number[] {
  if (slots.length === 0 || count <= 0) return [];
  const earliest = now + MINUTE;
  const today = zoned(now, zone);
  const lastDate = (() => {
    const index = today.year * 12 + (today.month - 1) + NEXT_FREE_MONTHS;
    const year = Math.floor(index / 12);
    const month = (index % 12) + 1;
    return { year, month, day: Math.min(today.day, daysInMonth(year, month)) };
  })();
  const latest = fromZoned({ ...lastDate, hour: today.hour, minute: today.minute }, zone);
  const byDay = new Map<number, number[]>();
  for (const slot of slots) {
    const minutes = byDay.get(slot.day) ?? [];
    if (!minutes.includes(slot.minute)) minutes.push(slot.minute);
    byDay.set(slot.day, minutes);
  }
  for (const minutes of byDay.values()) minutes.sort((a, b) => a - b);
  const taken = new Set(held);
  const found: number[] = [];
  for (let offset = 0; offset <= 31 * (NEXT_FREE_MONTHS + 1); offset += 1) {
    const date = addCalendarDays(today, offset);
    const minutes = byDay.get(weekdayOf(date));
    if (!minutes) continue;
    for (const minute of minutes) {
      const at = fromZoned({ ...date, hour: Math.floor(minute / 60), minute: minute % 60 }, zone);
      if (at < earliest) continue;
      if (at > latest) return found;
      const key = minuteKey(at);
      if (taken.has(key)) continue;
      taken.add(key);
      found.push(at);
      if (found.length >= count) return found;
    }
  }
  return found;
}

/** Every minute held by a workspace's posts between `from` and `to`: set times and repeat runs alike. Drafts hold nothing. */
export function heldMinutes(posts: Array<Pick<SocialPost, 'id' | 'state' | 'at' | 'timeZone' | 'repeat'>>, from: number, to: number, except?: string): Set<number> {
  const held = new Set<number>();
  for (const post of posts) {
    if (post.state !== 'scheduled' || post.at === null || post.id === except) continue;
    for (const run of repeatRuns(post, from, to, 2000)) if (!run.skipped) held.add(minuteKey(run.at));
  }
  return held;
}

/** Sorted and without repeats, at most 70 a week, as Auto-schedule keeps them. */
export function tidySlots(slots: WeeklySlot[]): WeeklySlot[] {
  const seen = new Set<string>();
  const out: WeeklySlot[] = [];
  for (const slot of slots) {
    const day = ((Math.floor(slot.day) % 7) + 7) % 7;
    const minute = Math.max(0, Math.min(1439, Math.floor(slot.minute)));
    const key = `${day}:${minute}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ day, minute });
  }
  out.sort((a, b) => a.day - b.day || a.minute - b.minute);
  return out.slice(0, 70);
}

/** "Every weekday", "Every 2 weeks". */
export function describeRepeat(rule: Pick<RepeatRule, 'every' | 'interval'>): string {
  const n = Math.max(1, Math.floor(rule.interval || 1));
  if (rule.every === 'weekday') return 'Every weekday';
  const unit = rule.every === 'day' ? 'day' : rule.every === 'week' ? 'week' : 'month';
  return n === 1 ? `Every ${unit}` : `Every ${n} ${unit}s`;
}

type Saved = Pick<SocialPost, 'state' | 'at' | 'timeZone' | 'repeat' | 'sentThrough' | 'scheduleFrom'>;

function sameSchedule(before: Saved, after: Saved): boolean {
  return (
    before.state === after.state &&
    before.at === after.at &&
    before.timeZone === after.timeZone &&
    (before.repeat?.every ?? null) === (after.repeat?.every ?? null) &&
    (before.repeat?.interval ?? null) === (after.repeat?.interval ?? null)
  );
}

/**
 * The last run a post counts as dealt with once it is saved. A repeating
 * post saved with a new start, time or rhythm counts every run up to now as
 * dealt with: its first run may lie in the past (the date field keeps the
 * first run's day), and those runs must neither go out late nor fail as
 * missed. A single post starts afresh; the form only lets it be queued for
 * the future.
 */
export function sentThroughAfterSave(before: Saved | undefined, after: Saved, now: number): number | undefined {
  if (before && sameSchedule(before, after)) return before.sentThrough;
  if (!after.repeat) return undefined;
  return Math.max(before?.sentThrough ?? now, now);
}

/**
 * Why a post can't be saved, in plain words, or null when it can. A one-off
 * post that went out, is going out or may have gone out can't change: a new
 * time would send it again. The post as saved decides, so ticking Repeat in a
 * form opened before it went out can't send it again either. A one-off whose
 * every send failed can be fixed. A series can always change. Its pictures
 * and videos must belong to its own workspace (`owner`).
 */
export function refusalToSave(before: Pick<SocialPost, 'repeat'> | undefined, deliveries: Array<{ status: string }>, mediaWorkspaces: Array<string | undefined>, owner: string, accountWorkspaces: Array<string | undefined> = []): string | null {
  if (before && !before.repeat && deliveries.some((delivery) => delivery.status !== 'failed')) {
    return 'This post already went out, or is going out now. Use Post again for a copy you can change.';
  }
  if (mediaWorkspaces.some((workspace) => workspace !== undefined && workspace !== owner)) {
    return 'A picture or video in this post belongs to another workspace. Add it again in this one.';
  }
  if (accountWorkspaces.some((workspace) => workspace !== undefined && workspace !== owner)) {
    return 'An account in this post belongs to another workspace. Pick accounts from this one.';
  }
  return null;
}

/**
 * Why a calendar drag can't give a post a new time, or null when it can. A
 * series and a post that went out (or tried to) are locked; a scheduled post
 * can't land in the past, where on release it would go out at once or fail
 * as missed. A draft can sit anywhere.
 */
export function moveRefusal(post: Pick<SocialPost, 'state' | 'repeat'> | undefined, deliveries: number, at: number, now: number): 'past' | 'locked' | null {
  if (!post || post.repeat || deliveries > 0) return 'locked';
  if (post.state === 'scheduled' && at < now + MINUTE) return 'past';
  return null;
}

/** When a saved series' current times start counting (SocialPost.scheduleFrom): kept by a save that leaves them alone. */
export function scheduleFromAfterSave(before: Saved | undefined, after: Saved, now: number): number | undefined {
  if (before && sameSchedule(before, after)) return before.scheduleFrom;
  return after.repeat ? now : undefined;
}

/** A repeat with a new rhythm. What the person did to the series (skips, a pause, its end) stays. */
export function changeRepeat(existing: RepeatRule | null, every: RepeatRule['every'], interval: number): RepeatRule {
  const steps = Math.max(1, Math.min(99, Math.floor(interval) || 1));
  return existing ? { ...existing, every, interval: every === 'weekday' ? 1 : steps } : { every, interval: every === 'weekday' ? 1 : steps, paused: false, skipped: [] };
}

/** Turns a repeat back on: the runs that came due while it was paused stay skipped. */
export function resumeRepeat(post: Pick<SocialPost, 'at' | 'timeZone' | 'repeat'>, now: number): RepeatRule | null {
  const rule = post.repeat;
  if (!rule || !rule.paused) return rule;
  const missed = rule.pausedAt !== undefined ? repeatRuns({ ...post, repeat: { ...rule, paused: false } }, rule.pausedAt, now).map((run) => run.at) : [];
  return { ...rule, paused: false, pausedAt: undefined, skipped: Array.from(new Set([...rule.skipped, ...missed])) };
}
