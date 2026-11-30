// Numbers for the Analytics section: the best times to post, how each post
// did against the account's average, totals for a period against the one
// before it, and the series the charts draw. Pure, over the stored PostStat
// rows.
//
// Best times follow plan.video's rule: each weekday and hour is ranked by
// the middle post's number over the last six months, so one post that took
// off doesn't decide it, and hours with two or more posts rank first. Views
// are used where the network reports them; Bluesky and LinkedIn profiles
// report none, so their posts are ranked by likes, replies and reposts.

import { addCalendarDays, dayKey, fromZoned, startOfWeek, zoned } from './tz';
import type { PostStat } from './types';

export type Metric = 'views' | 'likes' | 'comments' | 'reposts';

export const SIX_MONTHS = 183 * 24 * 60 * 60 * 1000;

/** The number a post is ranked by: views where there are any, otherwise everything people did. */
export function scoreOf(stat: PostStat): number | null {
  if (typeof stat.views === 'number' && stat.views > 0) return stat.views;
  const engaged = (stat.likes ?? 0) + (stat.comments ?? 0) + (stat.reposts ?? 0);
  return stat.likes === undefined && stat.comments === undefined && stat.reposts === undefined ? null : engaged;
}

export function scoreLabel(stats: PostStat[]): 'views' | 'interactions' {
  return stats.some((stat) => typeof stat.views === 'number' && stat.views > 0) ? 'views' : 'interactions';
}

export function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

export interface BestTime {
  weekday: number;
  hour: number;
  posts: number;
  /** The middle post's number. */
  median: number;
}

/** Every weekday and hour with a post in the last six months, best first. */
export function bestTimes(stats: PostStat[], zone: string, now: number): BestTime[] {
  const buckets = new Map<string, { weekday: number; hour: number; scores: number[] }>();
  for (const stat of stats) {
    if (stat.postedAt < now - SIX_MONTHS || stat.postedAt > now) continue;
    const score = scoreOf(stat);
    if (score === null) continue;
    const time = zoned(stat.postedAt, zone);
    const key = `${time.weekday}:${time.hour}`;
    const bucket = buckets.get(key) ?? { weekday: time.weekday, hour: time.hour, scores: [] };
    bucket.scores.push(score);
    buckets.set(key, bucket);
  }
  return Array.from(buckets.values())
    .map((bucket) => ({ weekday: bucket.weekday, hour: bucket.hour, posts: bucket.scores.length, median: median(bucket.scores) }))
    .sort((a, b) => Number(b.posts >= 2) - Number(a.posts >= 2) || b.median - a.median || b.posts - a.posts);
}

export interface RankedPost {
  stat: PostStat;
  score: number;
  /** The post's number over the account's average: 2 is twice as good. */
  times: number;
}

/** Each post against its own account's average, best first. */
export function rankPosts(stats: PostStat[]): RankedPost[] {
  const byAccount = new Map<string, number[]>();
  for (const stat of stats) {
    const score = scoreOf(stat);
    if (score === null) continue;
    const list = byAccount.get(stat.accountId) ?? [];
    list.push(score);
    byAccount.set(stat.accountId, list);
  }
  const averages = new Map<string, number>();
  for (const [account, scores] of byAccount) averages.set(account, scores.reduce((sum, value) => sum + value, 0) / scores.length);
  const ranked: RankedPost[] = [];
  for (const stat of stats) {
    const score = scoreOf(stat);
    if (score === null) continue;
    const average = averages.get(stat.accountId) ?? 0;
    ranked.push({ stat, score, times: average > 0 ? score / average : 0 });
  }
  return ranked.sort((a, b) => b.times - a.times || b.score - a.score);
}

export interface Totals {
  posts: number;
  views: number;
  likes: number;
  comments: number;
  reposts: number;
  /** Whether any post in the period reports views. */
  hasViews: boolean;
}

export function totals(stats: PostStat[], from: number, to: number): Totals {
  const sum: Totals = { posts: 0, views: 0, likes: 0, comments: 0, reposts: 0, hasViews: false };
  for (const stat of stats) {
    if (stat.postedAt < from || stat.postedAt >= to) continue;
    sum.posts += 1;
    sum.views += stat.views ?? 0;
    sum.likes += stat.likes ?? 0;
    sum.comments += stat.comments ?? 0;
    sum.reposts += stat.reposts ?? 0;
    if (typeof stat.views === 'number') sum.hasViews = true;
  }
  return sum;
}

/** The change from `before` to `now` as a share: 0.25 is up a quarter. Null when there was nothing before. */
export function change(now: number, before: number): number | null {
  if (before <= 0) return now > 0 ? null : 0;
  return (now - before) / before;
}

export type Bucket = 'hour' | 'day' | 'week' | 'month';

export interface SeriesPoint {
  /** The start of the bucket. */
  at: number;
  label: string;
  value: number;
  posts: number;
}

/** A metric summed per hour, day, week or month between `from` and `to`, with every empty bucket in it. */
export function series(stats: PostStat[], metric: Metric, bucket: Bucket, from: number, to: number, zone: string, weekStartsOn: 0 | 1): SeriesPoint[] {
  const points: SeriesPoint[] = [];
  const index = new Map<string, SeriesPoint>();
  const keyOf = (at: number): string => {
    const time = zoned(at, zone);
    if (bucket === 'hour') return `${dayKey(at, zone)} ${time.hour}`;
    if (bucket === 'day') return dayKey(at, zone);
    if (bucket === 'week') return dayKey(startOfWeek(at, zone, weekStartsOn), zone);
    return `${time.year}-${time.month}`;
  };
  const labelOf = (at: number): string => {
    const time = zoned(at, zone);
    const date = new Date(Date.UTC(time.year, time.month - 1, time.day));
    const short = date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' });
    if (bucket === 'hour') return `${short} ${String(time.hour).padStart(2, '0')}:00`;
    if (bucket === 'month') return date.toLocaleDateString(undefined, { month: 'short', year: 'numeric', timeZone: 'UTC' });
    return short;
  };
  // Walk the buckets from the first to the last so empty ones are drawn too.
  const first = zoned(from, zone);
  let cursor =
    bucket === 'week'
      ? startOfWeek(from, zone, weekStartsOn)
      : bucket === 'month'
        ? fromZoned({ year: first.year, month: first.month, day: 1, hour: 0, minute: 0 }, zone)
        : bucket === 'day'
          ? fromZoned({ year: first.year, month: first.month, day: first.day, hour: 0, minute: 0 }, zone)
          : fromZoned({ ...first, minute: 0 }, zone);
  for (let guard = 0; guard < 5000 && cursor < to; guard += 1) {
    const key = keyOf(cursor);
    if (!index.has(key)) {
      const point = { at: cursor, label: labelOf(cursor), value: 0, posts: 0 };
      index.set(key, point);
      points.push(point);
    }
    const time = zoned(cursor, zone);
    if (bucket === 'hour') cursor += 60 * 60 * 1000;
    else if (bucket === 'day') cursor = fromZoned({ ...addCalendarDays(time, 1), hour: 0, minute: 0 }, zone);
    else if (bucket === 'week') cursor = fromZoned({ ...addCalendarDays(time, 7), hour: 0, minute: 0 }, zone);
    else {
      const next = time.year * 12 + time.month;
      cursor = fromZoned({ year: Math.floor(next / 12), month: (next % 12) + 1, day: 1, hour: 0, minute: 0 }, zone);
    }
  }
  for (const stat of stats) {
    if (stat.postedAt < from || stat.postedAt >= to) continue;
    const point = index.get(keyOf(stat.postedAt));
    if (!point) continue;
    point.value += stat[metric] ?? 0;
    point.posts += 1;
  }
  return points;
}

/** The bucket a range reads best in: hours for a day or two, days up to two months, then weeks, then months. */
export function bucketFor(from: number, to: number): Bucket {
  const days = (to - from) / (24 * 60 * 60 * 1000);
  if (days <= 2) return 'hour';
  if (days <= 62) return 'day';
  if (days <= 366) return 'week';
  return 'month';
}

export const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
