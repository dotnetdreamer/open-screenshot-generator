// The ratings goal: how many five-star ratings it takes for the store to show
// a higher average, and how fast they need to come.
//
// The stores show an average to one decimal, so showing 4.5 means reaching
// 4.45 (`neededFor`). With n ratings averaging a, k more five-star ratings
// give (a·n + 5k) / (n + k), which reaches g when k ≥ n·(g − a) / (5 − g).
// The answer counts every new rating as five stars, so it is the fewest it
// can take.
//
// App Store only. The rating Google Play shows is "weighted towards more
// recent ratings" (Google's Play Console help, answer 138230), and its pages
// give the whole app's count beside each country's own average (measured on
// Ludo King's pages in the United States, the United Kingdom, India and
// Germany: 10,345,283 to 10,345,286 ratings, averages 3.60 to 4.13). No
// count goes with any Google Play average, so the sum above has nothing to
// start from there, and the card says so instead.

import type { RatingDay } from './types';

/** A target the goal takes: one tenth to five stars. */
export const MIN_TARGET = 0.1;
export const MAX_TARGET = 5;
/** Days the goal can be spread over. */
export const MIN_DAYS = 1;
export const MAX_DAYS = 365;
export const DEFAULT_DAYS = 30;

/** The average as the store prints it, to one decimal, half up. */
export function shownAverage(average: number): number {
  return Math.round(average * 10 + 1e-9) / 10;
}

/** What the average has to reach for the store to show `target`. */
export function neededFor(target: number): number {
  return Math.round((target - 0.05) * 1000) / 1000;
}

/** The next tenth above what the store shows now, five at most. */
export function defaultTarget(average: number | null): number {
  if (average === null) return 4.5;
  return Math.min(MAX_TARGET, Math.round((shownAverage(average) + 0.1) * 10) / 10);
}

export interface RatingsGoal {
  target: number;
  /** The average the target needs, before the store rounds it. */
  needed: number;
  /** The store shows the target already. */
  reached: boolean;
  /** Five-star ratings it takes. */
  fiveStars: number;
  /** How many a day that is over the days given. */
  perDay: number;
}

/** The pace in words: "about 3 a day", "about one every 4 days". */
export function paceText(goal: Pick<RatingsGoal, 'perDay'>): string {
  if (goal.perDay <= 0) return '';
  // Each rounding adds a hair, so a pace that lands on a half (24 in 30 days
  // is one every 1.25 days) rounds up even when the float sits just below it.
  if (goal.perDay >= 1) {
    const rounded = goal.perDay >= 10 ? Math.round(goal.perDay + 1e-9) : Math.round(goal.perDay * 10 + 1e-9) / 10;
    return `about ${rounded.toLocaleString('en-US')} a day`;
  }
  const every = Math.round((1 / goal.perDay) * 10 + 1e-9) / 10;
  return every === 1 ? 'about one a day' : `about one every ${every.toLocaleString('en-US')} days`;
}

/**
 * Whether the ratings history says an App Store app has no ratings at all:
 * every country it has read had 0 at its newest reading. Apple answers a
 * country with no ratings with 0 from 0 and the history keeps that, but the
 * sync keeps no ratings row for it, so the screen has no count to give.
 */
export function noRatingsYet(days: Array<Pick<RatingDay, 'date' | 'territories'>>): boolean {
  const newest = new Map<string, { date: string; count: number | null }>();
  for (const day of days) {
    for (const [territory, point] of Object.entries(day.territories ?? {})) {
      const seen = newest.get(territory);
      if (!seen || day.date > seen.date) newest.set(territory, { date: day.date, count: point.count });
    }
  }
  return newest.size > 0 && [...newest.values()].every((entry) => entry.count === 0);
}

/**
 * The goal for an average of `average` over `count` ratings. Null when the
 * count is not known: Google's report files give an average with no count.
 * An app with no ratings needs its first five-star one.
 */
export function ratingsGoal(input: { average: number | null; count: number | null; target: number; days: number }): RatingsGoal | null {
  const target = Math.min(MAX_TARGET, Math.max(MIN_TARGET, Math.round(input.target * 10) / 10));
  const days = Math.min(MAX_DAYS, Math.max(MIN_DAYS, Math.round(input.days)));
  const needed = neededFor(target);
  if (input.count === null) return null;
  let fiveStars: number;
  if (input.count === 0 || input.average === null) {
    fiveStars = 1;
  } else if (input.average >= needed) {
    return { target, needed, reached: true, fiveStars: 0, perDay: 0 };
  } else {
    const { average, count } = input;
    // The formula, then checked against the average itself: rounding in the
    // division must neither add a rating nor leave the average a hair short.
    const reaches = (k: number) => (average * count + 5 * k) / (count + k) >= needed - 1e-12;
    fiveStars = Math.max(1, Math.ceil((count * (needed - average)) / (5 - needed)));
    while (fiveStars > 1 && reaches(fiveStars - 1)) fiveStars -= 1;
    while (!reaches(fiveStars)) fiveStars += 1;
  }
  return { target, needed, reached: false, fiveStars, perDay: fiveStars / days };
}
