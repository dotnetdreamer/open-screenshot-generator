// Growth's ratings and reviews: the ratings history and the new ratings it
// works out, the star counts and reviews on a Google Play page, Apple's
// public reviews feed, the review inbox (states, filters, tags, templates,
// carried rating changes, reply numbers, CSV), the review summary's checks
// on the AI's answer, and the new review alerts.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { StarBreakdown } from '@/components/open-screenshot-generator/growth/GrowthRatingCharts';
import { readPlayPage, readPlayReviews } from '@/lib/growth/playPage';
import { mergePublicReviews, readReviewFeed, type PublicReview } from '@/lib/growth/publicReviews';
import {
  countryRows,
  mergePoint,
  newestStars,
  playSteps,
  ratingBuckets,
  reviewBuckets,
  stepsOf,
  versionRatings,
  wholeAppCounts,
  withReadings,
} from '@/lib/growth/ratingHistory';
import { isSlackWebhook, newReviews, slackMessage, wanted } from '@/lib/growth/reviewAlerts';
import {
  DEFAULT_FILTER,
  carryReviewHistory,
  changeAfterReply,
  fillTemplate,
  filterReviews,
  markedDone,
  replyStats,
  reviewerName,
  reviewsCsv,
  reviewsFromFile,
  statusCounts,
  statusOf,
  toggledTag,
  withTag,
} from '@/lib/growth/reviewInbox';
import { MAX_SUMMARY_REVIEWS, readSummaryAnswer, summaryLines, themeStars, type SummaryReview } from '@/lib/growth/reviewSummary';
import type { RatingDay, RatingPoint, ReviewMark, StoreReview, TerritoryRating } from '@/lib/growth/types';

const APP = '6797975644';

function day(appId: string, date: string, territories: Record<string, Partial<RatingPoint> & { average: number; count: number | null }>): RatingDay {
  const full: Record<string, RatingPoint> = {};
  for (const [code, point] of Object.entries(territories)) full[code] = { at: Date.parse(`${date}T12:00:00Z`), ...point };
  return { key: `${appId}|${date}`, appId, date, territories: full };
}

function review(id: string, overrides: Partial<StoreReview> = {}): StoreReview {
  return {
    id,
    appId: APP,
    rating: 5,
    title: `Title ${id}`,
    body: `Body of ${id}`,
    nickname: 'Mia',
    createdDate: '2026-11-10T10:00:00Z',
    territory: 'US',
    ...overrides,
  };
}

// --- the ratings history ---------------------------------------------------------------

test('new ratings per star are the difference of two readings of the store page, and exact', () => {
  const steps = stepsOf(
    [
      { date: '2026-11-13', point: { average: 4.6, count: 2300, stars: [100, 60, 140, 400, 1600], at: 1 } },
      { date: '2026-11-14', point: { average: 4.6, count: 2310, stars: [101, 60, 141, 402, 1606], at: 2 } },
    ],
    'US'
  );
  assert.equal(steps.length, 1);
  assert.deepEqual(steps[0].newStars, [1, 0, 1, 2, 6]);
  assert.equal(steps[0].newCount, 10);
  assert.equal(steps[0].newSum, 1 + 3 + 8 + 30);
  assert.equal(steps[0].since, '2026-11-13');
});

test('without stars, a small app gets the average of its new ratings from the two averages', () => {
  const [step] = stepsOf(
    [
      { date: '2026-11-13', point: { average: 4.5, count: 20, at: 1 } },
      { date: '2026-11-14', point: { average: 4.40909, count: 22, at: 2 } },
    ],
    'PK'
  );
  assert.equal(step.newCount, 2);
  // 4.40909 * 22 - 4.5 * 20 = 7.0: two ratings of 3.5 on average, within Apple's rounding.
  assert.ok(Math.abs(step.newSum! / step.newCount - 3.5) < 0.01);
});

test('with millions of ratings, Apple’s rounded average is too rough for the new ratings, so they get no average', () => {
  const [step] = stepsOf(
    [
      { date: '2026-11-13', point: { average: 4.69054, count: 29_712_923, at: 1 } },
      { date: '2026-11-14', point: { average: 4.69055, count: 29_713_923, at: 2 } },
    ],
    'US'
  );
  assert.equal(step.newCount, 1000);
  assert.equal(step.newSum, null);
});

test('a count that falls below half is a reset, and a small fall is not new ratings', () => {
  const [reset] = stepsOf(
    [
      { date: '2026-11-01', point: { average: 4.1, count: 900, at: 1 } },
      { date: '2026-11-02', point: { average: 4.8, count: 12, at: 2 } },
    ],
    'US'
  );
  assert.equal(reset.reset, true);
  assert.equal(reset.newCount, 12);
  const [fall] = stepsOf(
    [
      { date: '2026-11-01', point: { average: 4.1, count: 900, at: 1 } },
      { date: '2026-11-02', point: { average: 4.1, count: 895, at: 2 } },
    ],
    'US'
  );
  assert.equal(fall.reset, false);
  assert.equal(fall.newCount, 0);
  assert.equal(fall.newSum, null);
});

test('when stars went down and up, the count still gives the new ratings, without per-star counts', () => {
  const [step] = stepsOf(
    [
      { date: '2026-11-01', point: { average: 4, count: 10, stars: [1, 1, 1, 3, 4], at: 1 } },
      { date: '2026-11-02', point: { average: 4.2, count: 11, stars: [0, 1, 1, 3, 6], at: 2 } },
    ],
    'US'
  );
  assert.equal(step.newCount, 1);
  assert.equal(step.newStars, null);
});

test('a reading merges into the day: the lookup and the page each bring their fields, and stale stars go', () => {
  const lookup: RatingPoint = { average: 4.6, count: 2310, version: '2.4', at: 1 };
  const page: RatingPoint = { average: 4.6, count: 2310, stars: [101, 60, 141, 402, 1606], at: 2 };
  const merged = mergePoint(lookup, page);
  assert.equal(merged.version, '2.4');
  assert.deepEqual(merged.stars, [101, 60, 141, 402, 1606]);
  // A later lookup with another count drops the stars read for the old count.
  const later = mergePoint(merged, { average: 4.6, count: 2312, at: 3 });
  assert.equal(later.stars, undefined);
  // Google Play's files bring no count. The page's average, count and stars
  // stay one reading, and the files add the day's average.
  const page2: RatingPoint = { average: 4.1, count: 900, stars: [50, 40, 90, 200, 520], at: 1 };
  const play = mergePoint(page2, { average: 4.31, count: null, dayAverage: 3.9, at: 2 });
  assert.deepEqual(play, { ...page2, dayAverage: 3.9 });
  // The page read after the files that day is the reading, with the files' day average kept.
  assert.deepEqual(mergePoint({ average: 4.31, count: null, dayAverage: 3.9, at: 1 }, page2), { ...page2, dayAverage: 3.9 });
  const row = withReadings(undefined, APP, '2026-11-14', { US: lookup });
  assert.equal(row.key, `${APP}|2026-11-14`);
});

test('buckets add up every country, carry a country’s last reading forward, and split known and unknown stars', () => {
  const rows = [
    day(APP, '2026-11-12', { US: { average: 4.6, count: 2300, stars: [100, 60, 140, 400, 1600] }, GB: { average: 4.5, count: 640 } }),
    // Only the US was read on the 13th: Great Britain stays at its last reading.
    day(APP, '2026-11-13', { US: { average: 4.6, count: 2310, stars: [101, 60, 141, 402, 1606] } }),
    day(APP, '2026-11-14', { GB: { average: 4.5, count: 642 } }),
  ];
  const buckets = ratingBuckets(rows, { territory: 'all', granularity: 'day', window: { from: '2026-11-12', to: '2026-11-14' } });
  assert.deepEqual(
    buckets.map((bucket) => bucket.count),
    [2940, 2950, 2952]
  );
  assert.deepEqual(buckets[1].newStars, [1, 0, 1, 2, 6]);
  assert.equal(buckets[1].newUnknown, 0);
  assert.equal(buckets[2].newCount, 2);
  assert.equal(buckets[2].newStars, null);
  assert.equal(buckets[2].newUnknown, 2);
  // Great Britain's step began on the 12th, before the 14th's bucket starts.
  assert.equal(buckets[2].spansGap, true);
  const weeks = ratingBuckets(rows, { territory: 'US', granularity: 'week', window: { from: '2026-11-09', to: '2026-11-15' } });
  assert.equal(weeks.length, 1);
  assert.equal(weeks[0].newCount, 10);
});

test('on Google Play, all countries is the whole app’s row from the files, with the day’s average', () => {
  const play = 'play:com.example.notes';
  const rows = [
    day(play, '2026-11-01', { ZZ: { average: 4.2, count: null, dayAverage: 4.0 }, DE: { average: 4.0, count: null, dayAverage: 3.0 } }),
    day(play, '2026-11-02', { ZZ: { average: 4.21, count: null, dayAverage: 4.5 }, DE: { average: 4.0, count: null } }),
  ];
  const [bucket] = ratingBuckets(rows, { territory: 'all', granularity: 'month', window: { from: '2026-11-01', to: '2026-11-30' } });
  assert.equal(bucket.count, null);
  assert.equal(bucket.average, 4.21);
  assert.equal(bucket.dayAverage, 4.25);
  assert.equal(bucket.newCount, 0);
});

// Measured on Ludo King's Google Play pages, 2026-12-05: every country's page
// gives the whole app's count with that country's own average.
const LUDO = 'play:com.ludo.king';
const ludo = [
  day(LUDO, '2026-12-04', {
    ZZ: { average: 4.0, count: null, dayAverage: 4.2 },
    US: { average: 4.1258793, count: 10_345_284, stars: [1_380_000, 260_000, 520_000, 1_330_000, 6_855_284], at: 1 },
    GB: { average: 3.5957918, count: 10_345_284, stars: [2_600_000, 520_000, 780_000, 1_300_000, 5_145_284], at: 2 },
    IN: { average: 3.9615333, count: 10_345_286, at: 3 },
  }),
  day(LUDO, '2026-12-05', {
    ZZ: { average: 4.01, count: null, dayAverage: 4.4 },
    US: { average: 4.13, count: 10_345_380, at: 4 },
    GB: { average: 3.6, count: 10_345_384, at: 5 },
  }),
];
const DEC = { from: '2026-12-04', to: '2026-12-05' };

test("on Google Play the count is the whole app's, from one country's page, never every country's page added up", () => {
  // GB and US were read on both days, India on one: GB comes first by code,
  // so its page gives the count each day and the steps. Its page rose 100
  // and the US page 96, but India's page was 2 ahead of both on the 4th, so
  // 2 of GB's 100 were there already: 98 new ratings.
  assert.deepEqual(
    wholeAppCounts(ludo).map((entry) => [entry.date, entry.point.count]),
    [
      ['2026-12-04', 10_345_284],
      ['2026-12-05', 10_345_384],
    ]
  );
  const all = ratingBuckets(ludo, { territory: 'all', granularity: 'day', window: DEC, play: true });
  assert.deepEqual(
    all.map((bucket) => bucket.count),
    [10_345_284, 10_345_384]
  );
  assert.deepEqual(
    all.map((bucket) => [bucket.newCount, bucket.newUnknown, bucket.newStars, bucket.newAverage]),
    [
      [0, 0, null, null],
      [98, 98, null, null],
    ]
  );
  // The whole app's average and day averages are the files' row.
  assert.deepEqual(
    all.map((bucket) => [bucket.average, bucket.dayAverage]),
    [
      [4.0, 4.2],
      [4.01, 4.4],
    ]
  );
  // A country picked on its own has its average and nothing to count.
  const us = ratingBuckets(ludo, { territory: 'US', granularity: 'day', window: DEC, play: true });
  assert.deepEqual(
    us.map((bucket) => [bucket.average, bucket.count, bucket.newCount]),
    [
      [4.1258793, null, 0],
      [4.13, null, 0],
    ]
  );
  // A competitor has no files' row: its average is its countries' side by side, and its count still one page's.
  const rival = ludo.map((row) => ({ ...row, territories: Object.fromEntries(Object.entries(row.territories).filter(([code]) => code !== 'ZZ')) }));
  const [first] = ratingBuckets(rival, { territory: 'all', granularity: 'day', window: DEC, play: true });
  assert.equal(first.count, 10_345_284);
  assert.ok(Math.abs(first.average! - (4.1258793 + 3.5957918 + 3.9615333) / 3) < 1e-9);
  // Steps from Google Play pages have no stars, even when both readings have bars.
  const withBars = [
    day(LUDO, '2026-12-04', { US: ludo[0].territories.US }),
    day(LUDO, '2026-12-05', { US: { ...ludo[1].territories.US, stars: [1_380_010, 260_000, 520_000, 1_330_000, 6_855_370] } }),
  ];
  assert.deepEqual(
    playSteps(withBars).map((step) => [step.territory, step.newCount, step.newSum, step.newStars]),
    [['US', 96, null, null]]
  );
});

test("on Google Play new ratings are the count's rise, since a page's star bars don't add up to its count", () => {
  // Ludo King's page in Japan as the desktop app read it on 2026-11-14 and
  // 15: the bars hold about 47,000 fewer ratings than the page's count, and
  // each bar grew, by 194 in all, while the count grew by 195.
  const jp14: RatingPoint = { average: 3.75, count: 10_339_357, stars: [2_348_260, 502_364, 502_364, 911_265, 6_028_370], at: 1 };
  const jp15: RatingPoint = { average: 3.75, count: 10_339_552, stars: [2_348_305, 502_373, 502_373, 911_282, 6_028_484], at: 2 };
  const rows = [day(LUDO, '2026-11-14', { JP: jp14 }), day(LUDO, '2026-11-15', { JP: jp15 })];
  assert.deepEqual(
    playSteps(rows).map((step) => [step.newCount, step.newSum, step.newStars]),
    [[195, null, null]]
  );
  const buckets = ratingBuckets(rows, { territory: 'all', granularity: 'day', window: { from: '2026-11-14', to: '2026-11-15' }, play: true });
  assert.deepEqual(buckets.map((bucket) => bucket.newCount), [0, 195]);
});

test("on Google Play two countries' pages a little apart give no new ratings, whichever page was read last each day", () => {
  // The audit's case: India's and Japan's pages, read within a second, 144
  // apart, and neither page's count moved in three days. Only which page
  // answered last changed from day to day.
  const india = (at: number): RatingPoint => ({ average: 3.96, count: 10_345_400, at });
  const japan = (at: number): RatingPoint => ({ average: 3.75, count: 10_345_256, at });
  const rows = [
    day(LUDO, '2026-12-01', { IN: india(1), JP: japan(2) }),
    day(LUDO, '2026-12-02', { JP: japan(3), IN: india(4) }),
    day(LUDO, '2026-12-03', { IN: india(5), JP: japan(6) }),
  ];
  const window = { from: '2026-12-01', to: '2026-12-03' };
  const buckets = ratingBuckets(rows, { territory: 'all', granularity: 'day', window, play: true });
  assert.deepEqual(buckets.map((bucket) => bucket.newCount), [0, 0, 0]);
  // The count shown stays on one page.
  assert.deepEqual(buckets.map((bucket) => bucket.count), [10_345_400, 10_345_400, 10_345_400]);
  const [month] = ratingBuckets(rows, { territory: 'all', granularity: 'month', window: { from: '2026-12-01', to: '2026-12-31' }, play: true });
  assert.equal(month.newCount, 0);
});

test("on Google Play a rise counted on one country's page isn't counted again when another country's page catches up", () => {
  // The fourth audit's replay: India's page read on the 1st and 2nd, Japan's
  // on the 2nd and 3rd. India rose by 144 and Japan caught up a day later.
  // The two steps only touch, so both are taken, and each counted 144.
  const india = (count: number, at: number): RatingPoint => ({ average: 3.96, count, at });
  const japan = (count: number, at: number): RatingPoint => ({ average: 3.75, count, at });
  const rows = [
    day(LUDO, '2026-12-01', { IN: india(10_345_178, 1) }),
    day(LUDO, '2026-12-02', { IN: india(10_345_322, 2), JP: japan(10_345_178, 3) }),
    day(LUDO, '2026-12-03', { JP: japan(10_345_322, 4) }),
  ];
  assert.deepEqual(
    playSteps(rows).map((step) => [step.territory, step.since, step.date, step.newCount]),
    [
      ['IN', '2026-12-01', '2026-12-02', 144],
      ['JP', '2026-12-02', '2026-12-03', 0],
    ]
  );
  const window = { from: '2026-12-01', to: '2026-12-03' };
  assert.deepEqual(
    ratingBuckets(rows, { territory: 'all', granularity: 'day', window, play: true }).map((bucket) => bucket.newCount),
    [0, 144, 0]
  );
  const [month] = ratingBuckets(rows, { territory: 'all', granularity: 'month', window: { from: '2026-12-01', to: '2026-12-31' }, play: true });
  assert.equal(month.newCount, 144);
  // India 144 ahead on the first day and never read again: Japan catching up
  // is no new ratings, and only what goes past India's count is.
  const ahead = [
    day(LUDO, '2026-12-01', { IN: india(10_345_322, 1), JP: japan(10_345_178, 2) }),
    day(LUDO, '2026-12-02', { JP: japan(10_345_322, 3) }),
    day(LUDO, '2026-12-03', { JP: japan(10_345_378, 4) }),
  ];
  assert.deepEqual(
    playSteps(ahead).map((step) => [step.territory, step.date, step.newCount]),
    [
      ['JP', '2026-12-02', 0],
      ['JP', '2026-12-03', 56],
    ]
  );
});

test('on Google Play a page that falls behind and catches up counts only what goes past its highest count', () => {
  const rows = [
    day(LUDO, '2026-12-01', { IN: { average: 3.96, count: 1_000, at: 1 } }),
    day(LUDO, '2026-12-02', { IN: { average: 3.96, count: 856, at: 2 } }),
    day(LUDO, '2026-12-03', { IN: { average: 3.96, count: 1_000, at: 3 } }),
    day(LUDO, '2026-12-04', { IN: { average: 3.96, count: 1_030, at: 4 } }),
  ];
  assert.deepEqual(
    playSteps(rows).map((step) => [step.date, step.newCount]),
    [
      ['2026-12-02', 0],
      ['2026-12-03', 0],
      ['2026-12-04', 30],
    ]
  );
});

test('on Google Play another country fills only the days the most read country left out', () => {
  // US read on four days, then no more; India from the third day on. Both
  // were read on the 3rd and the 4th, so India takes over from the 4th.
  const rows = [
    day(LUDO, '2026-12-01', { US: { average: 4.1, count: 100, at: 1 } }),
    day(LUDO, '2026-12-02', { US: { average: 4.1, count: 110, at: 2 } }),
    day(LUDO, '2026-12-03', { US: { average: 4.1, count: 120, at: 3 }, IN: { average: 3.9, count: 260, at: 4 } }),
    day(LUDO, '2026-12-04', { US: { average: 4.1, count: 125, at: 5 }, IN: { average: 3.9, count: 265, at: 6 } }),
    day(LUDO, '2026-12-05', { IN: { average: 3.9, count: 280, at: 7 } }),
  ];
  assert.deepEqual(
    playSteps(rows).map((step) => [step.territory, step.since, step.date, step.newCount]),
    [
      ['US', '2026-12-01', '2026-12-02', 10],
      ['US', '2026-12-02', '2026-12-03', 10],
      ['US', '2026-12-03', '2026-12-04', 5],
      ['IN', '2026-12-04', '2026-12-05', 15],
    ]
  );
  assert.deepEqual(
    wholeAppCounts(rows).map((entry) => entry.point.count),
    [100, 110, 120, 125, 280]
  );
});

test("on Google Play a country has no count or new ratings in the table, and the stars are one page's mix", () => {
  const rows = countryRows(ludo, [], DEC, { play: true });
  assert.deepEqual(
    rows.map((row) => [row.territory, row.count, row.newCount]),
    [
      ['GB', null, 0],
      ['IN', null, 0],
      ['US', null, 0],
      ['ZZ', null, 0],
    ]
  );
  // Every country: the newest day's first page read, not three pages added up.
  assert.deepEqual(newestStars(ludo, 'all', { play: true }), { stars: ludo[0].territories.US.stars, territories: ['US'] });
  assert.deepEqual(newestStars(ludo, 'GB', { play: true }), { stars: ludo[0].territories.GB.stars, territories: ['GB'] });
  // The App Store's stars are each country's own, so every country adds them up.
  const added = newestStars(ludo, 'all');
  assert.equal(added?.stars.reduce((a, b) => a + b, 0), 2 * 10_345_284);
});

test('the country table takes the newest reading and says how the average moved over the window', () => {
  const rows = [
    day(APP, '2026-10-01', { US: { average: 4.4, count: 2000 } }),
    day(APP, '2026-11-14', { US: { average: 4.6, count: 2310 } }),
  ];
  const current: TerritoryRating[] = [{ key: `${APP}|US`, appId: APP, territory: 'US', average: 4.6, count: 2310, checkedAt: Date.parse('2026-11-14T12:00:00Z') }];
  const [row, ...others] = countryRows(
    [...rows, day(APP, '2026-11-14', { US: { average: 4.6, count: 2310 }, PK: { average: 0, count: 0 } })],
    current,
    { from: '2026-10-16', to: '2026-11-14' }
  );
  // A country with no ratings yet is kept in the history, not shown in the table.
  assert.deepEqual(others, []);
  assert.equal(row.territory, 'US');
  assert.equal(row.newCount, 310);
  assert.ok(Math.abs(row.change! - 0.2) < 1e-9);
});

test('new ratings are put to the version on sale when they were read', () => {
  const rows = [
    day(APP, '2026-11-01', { US: { average: 4, count: 100, stars: [10, 5, 10, 25, 50], version: '2.3' } }),
    day(APP, '2026-11-05', { US: { average: 4, count: 110, stars: [10, 5, 10, 25, 60], version: '2.3' } }),
    day(APP, '2026-11-09', { US: { average: 4, count: 114, stars: [14, 5, 10, 25, 60], version: '2.4' } }),
  ];
  const versions = versionRatings(rows);
  assert.deepEqual(
    versions.map((entry) => [entry.version, entry.newCount, entry.newAverage]),
    [
      ['2.4', 4, 1],
      ['2.3', 10, 5],
    ]
  );
});

test('written reviews in buckets count each star', () => {
  const reviews = [review('a', { rating: 5, createdDate: '2026-11-03T08:00:00Z' }), review('b', { rating: 1, createdDate: '2026-11-03T09:00:00Z' }), review('c', { rating: 4, createdDate: '2026-11-10T09:00:00Z', territory: 'DE' })];
  const weeks = reviewBuckets(reviews, { territory: 'all', granularity: 'week', window: { from: '2026-11-02', to: '2026-11-15' } });
  assert.deepEqual(weeks.map((bucket) => bucket.stars), [[1, 0, 0, 0, 1], [0, 0, 0, 1, 0]]);
  assert.equal(weeks[0].average, 3);
  const germany = reviewBuckets(reviews, { territory: 'DE', granularity: 'week', window: { from: '2026-11-02', to: '2026-11-15' } });
  assert.equal(germany[1].count, 1);
  assert.equal(germany[0].count, 0);
});

// --- the store pages ---------------------------------------------------------------------

test('a Google Play page gives the stars per country, one star first, and they add up to its average', () => {
  const html = fs.readFileSync(path.join(process.cwd(), 'tests', 'unit', 'fixtures', 'googlePlay', 'ludo-king-us.html'), 'utf8');
  const storefront = readPlayPage(html, 'com.ludo.king', 'US', 1);
  assert.deepEqual(storefront.stars, [1629244, 298231, 417628, 715860, 7277480]);
  const stars = storefront.stars!;
  const total = stars.reduce((sum, value) => sum + value, 0);
  const average = stars.reduce((sum, value, index) => sum + value * (index + 1), 0) / total;
  assert.ok(Math.abs(average - storefront.rating!) < 0.01);
});

/** A Google Play page's review block, in the shape measured on 2026-11-14. */
function playReviewPage(rows: unknown[]): string {
  return `<script>AF_initDataCallback({key: 'ds:10', hash: '7', data:${JSON.stringify([rows, [null, 'token']])}, sideChannel: {}});</script>`;
}

test('a Google Play page gives the twenty reviews it shows, with the reply and the version', () => {
  const html = playReviewPage([
    ['9dae6d07', ['A Google user', [null, 2]], 4, null, 'pretty fun game, a couple of things to fix', [1554781885, 477000000], 2494, ['Gametion', 'Thanks for your feedback!', [1554800000, 0]], null, null, '4.5.0.101'],
    ['895c7742', ['Roger', [null, 2]], 3, null, 'The dice feel scripted.', [1600305335, 829000000], 9799, null, null, null, '5.2.0.163'],
    ['empty', ['Someone', [null, 2]], 5, null, '', [1600305335, 0], 0],
  ]);
  const reviews = readPlayReviews(html, 'com.ludo.king', 'US');
  assert.equal(reviews.length, 2);
  assert.deepEqual(
    { ...reviews[0] },
    {
      id: '9dae6d07',
      appId: 'play:com.ludo.king',
      territory: 'US',
      rating: 4,
      title: '',
      body: 'pretty fun game, a couple of things to fix',
      author: 'A Google user',
      version: '4.5.0.101',
      date: new Date(1554781885 * 1000).toISOString(),
      helpful: 2494,
      reply: { body: 'Thanks for your feedback!', date: new Date(1554800000 * 1000).toISOString() },
    }
  );
  assert.equal(readPlayReviews('<html></html>', 'com.ludo.king', 'US').length, 0);
});

// --- Apple's public reviews feed ------------------------------------------------------------

function feedEntry(id: string, rating: string, updated: string, extra: Record<string, unknown> = {}) {
  return {
    author: { uri: { label: 'https://itunes.apple.com/us/reviews/id1' }, name: { label: 'edesland' }, label: '' },
    updated: { label: updated },
    'im:rating': { label: rating },
    'im:version': { label: '455.0.0' },
    id: { label: id },
    title: { label: 'complain' },
    content: { label: 'I can’t change the password.', attributes: { type: 'text' } },
    'im:voteSum': { label: '3' },
    'im:voteCount': { label: '4' },
    ...extra,
  };
}

test('the reviews feed reads each entry, skips one without stars, and takes a single entry too', () => {
  const body = { feed: { entry: [feedEntry('14785061938', '1', '2026-11-13T03:57:47-07:00'), { id: { label: 'app' }, title: { label: 'Instagram' } }] } };
  const [first, ...rest] = readReviewFeed(body, '389801252', 'us');
  assert.equal(rest.length, 0);
  assert.deepEqual(first, {
    id: '14785061938',
    appId: '389801252',
    territory: 'US',
    rating: 1,
    title: 'complain',
    body: 'I can’t change the password.',
    author: 'edesland',
    version: '455.0.0',
    date: '2026-11-13T10:57:47.000Z',
    helpful: 3,
  });
  assert.equal(readReviewFeed({ feed: { entry: feedEntry('1', '5', '2026-11-01T00:00:00Z') } }, '1', 'GB').length, 1);
  // An app with no reviews in a country answers with no entry at all.
  assert.deepEqual(readReviewFeed({ feed: { author: {}, id: { label: 'x' } } }, '1', 'GB'), []);
  assert.throws(() => readReviewFeed({ error: 'x' }, '1', 'GB'));
});

test('reviews read again replace their old copy, newest first', () => {
  const old: PublicReview = { id: '1', appId: '9', territory: 'US', rating: 2, title: '', body: 'old text', author: 'a', date: '2026-11-01T00:00:00.000Z' };
  const fresh: PublicReview = { ...old, rating: 4, body: 'new text' };
  const newer: PublicReview = { ...old, id: '2', date: '2026-11-05T00:00:00.000Z' };
  assert.deepEqual(mergePublicReviews([old], [fresh, newer]).map((entry) => [entry.id, entry.rating]), [['2', 2], ['1', 4]]);
});

// --- the review inbox ------------------------------------------------------------------------

test('a review is to do, replied, or needs no reply', () => {
  const plain = review('a');
  const replied = review('b', { response: { id: 'r', body: 'Thanks', lastModified: '2026-11-11T10:00:00Z', state: 'PENDING_PUBLISH' } });
  const done: ReviewMark = { id: 'c', appId: APP, tags: [], doneAt: 1, updatedAt: 1 };
  assert.equal(statusOf(plain, undefined), 'todo');
  assert.equal(statusOf(replied, undefined), 'replied');
  assert.equal(statusOf(review('c'), done), 'done');
  // A reply wins over the mark: the review was answered after all.
  assert.equal(statusOf({ ...replied, id: 'c' }, done), 'replied');
  assert.deepEqual(statusCounts([plain, replied, review('c')], new Map([['c', done]])), { todo: 1, replied: 1, done: 1, all: 3 });
});

test('marks keep only what they hold, and lose their row when they hold nothing', () => {
  const target = { id: 'a', appId: APP };
  const tagged = toggledTag(undefined, target, 'bug', true)!;
  assert.deepEqual(tagged.tags, ['bug']);
  assert.equal(toggledTag(tagged, target, 'bug', false), null);
  const done = markedDone(tagged, target, true)!;
  assert.ok(done.doneAt);
  assert.deepEqual(done.tags, ['bug']);
  assert.equal(markedDone(undefined, target, false), null);
});

test('the filter goes by state, stars, tag, text in the reply too, and keeps a review just answered in view', () => {
  const reviews = [
    review('a', { rating: 1, createdDate: '2026-11-12T10:00:00Z' }),
    review('b', { rating: 5, createdDate: '2026-11-11T10:00:00Z', response: { id: 'r', body: 'We fixed the sync', lastModified: '2026-11-12T10:00:00Z', state: 'PUBLISHED' } }),
    review('c', { rating: 3, createdDate: '2026-11-10T10:00:00Z' }),
  ];
  const marks = new Map<string, ReviewMark>([['c', { id: 'c', appId: APP, tags: ['bug'], updatedAt: 1 }]]);
  const ids = (filter: Partial<typeof DEFAULT_FILTER>, options = {}) => filterReviews(reviews, marks, { ...DEFAULT_FILTER, ...filter }, 'newest', { now: '2026-11-14', ...options }).map((entry) => entry.id);
  assert.deepEqual(ids({}), ['a', 'c']);
  assert.deepEqual(ids({}, { keep: new Set(['b']) }), ['a', 'b', 'c']);
  assert.deepEqual(ids({ status: 'all', tag: 'bug' }), ['c']);
  assert.deepEqual(ids({ status: 'all', tag: 'none' }), ['a', 'b']);
  assert.deepEqual(ids({ status: 'all', query: 'fixed the sync' }), ['b']);
  assert.deepEqual(ids({ status: 'all', stars: 'low' }), ['a']);
  assert.deepEqual(ids({ status: 'all', ids: ['c', 'a'] }), ['a', 'c']);
  assert.deepEqual(filterReviews(reviews, marks, { ...DEFAULT_FILTER, status: 'all' }, 'lowest').map((entry) => entry.id), ['a', 'c', 'b']);
  assert.deepEqual(filterReviews(reviews, marks, { ...DEFAULT_FILTER, status: 'all' }, 'oldest').map((entry) => entry.id), ['c', 'b', 'a']);
});

test('a refresh carries the rating changes over, and records a new one with the store’s new date', () => {
  const stored = review('a', { rating: 2, createdDate: '2026-11-01T10:00:00Z', response: { id: 'r', body: 'Sorry, fixed in 2.5', lastModified: '2026-11-02T10:00:00Z', state: 'PUBLISHED' } });
  const fresh = { ...stored, rating: 5, createdDate: '2026-11-04T10:00:00Z' };
  const carried = carryReviewHistory(stored, fresh, 99);
  assert.deepEqual(carried.ratingChanges, [{ from: 2, to: 5, at: Date.parse('2026-11-04T10:00:00Z') }]);
  // A refresh with the same stars keeps the list as it is.
  assert.deepEqual(carryReviewHistory(carried, { ...fresh }).ratingChanges, carried.ratingChanges);
  // A store that keeps the date gets the time the refresh saw it.
  assert.equal(carryReviewHistory(stored, { ...stored, rating: 3 }, 1234).ratingChanges![0].at, 1234);
  assert.deepEqual(changeAfterReply(carried), { from: 2, to: 5, at: Date.parse('2026-11-04T10:00:00Z') });
  assert.equal(changeAfterReply({ ...carried, response: undefined }), null);
});

test("a Google Play review file adds new reviews and newer copies, and gives a stored review only its build", () => {
  const stored = review('kept', { rating: 2, body: 'Edited in the app', appVersion: '1.4.65', createdDate: '2026-11-03T10:00:00Z', ratingChanges: [{ from: 1, to: 2, at: 5 }] });
  const older = review('older', { rating: 4, appVersion: '1.4.60', appBuild: '200', createdDate: '2026-11-01T10:00:00Z' });
  const changed = review('changed', { rating: 1, createdDate: '2026-11-02T10:00:00Z' });
  const known = new Map([stored, older, changed].map((entry) => [entry.id, entry]));
  const { write, added } = reviewsFromFile(
    known,
    [
      // The same copy as stored, from a file read again for builds: only the build is taken.
      { ...stored, body: 'Text from the file', ratingChanges: undefined, appBuild: '205' },
      // A stored review that has its build already is left alone.
      { ...older, appBuild: '201' },
      // Changed since: the newer copy, with the stored rating changes carried over.
      { ...changed, rating: 4, createdDate: '2026-11-05T10:00:00Z', appBuild: '204' },
      review('new', { appBuild: '205', appVersion: '1.4.65' }),
    ],
    99
  );
  assert.equal(added, 1);
  const byId = new Map(write.map((entry) => [entry.id, entry]));
  assert.deepEqual([...byId.keys()].sort(), ['changed', 'kept', 'new']);
  assert.deepEqual(byId.get('kept'), { ...stored, appBuild: '205' }, 'nothing else of the stored review changes');
  assert.deepEqual([byId.get('changed')!.rating, byId.get('changed')!.appBuild, byId.get('changed')!.ratingChanges], [4, '204', [{ from: 1, to: 4, at: Date.parse('2026-11-05T10:00:00Z') }]]);
});

test('the reply numbers: share with a reply, the middle time, what waits, and stars after a reply', () => {
  const reply = (at: string) => ({ id: 'r', body: 'Thanks', lastModified: at, state: 'PUBLISHED' });
  const reviews = [
    review('a', { createdDate: '2026-11-10T10:00:00Z', response: reply('2026-11-10T12:00:00Z') }),
    review('b', { createdDate: '2026-11-10T10:00:00Z', response: reply('2026-11-11T10:00:00Z') }),
    review('c', { createdDate: '2026-11-10T10:00:00Z', response: reply('2026-11-13T10:00:00Z'), rating: 4, ratingChanges: [{ from: 1, to: 4, at: Date.parse('2026-11-14T10:00:00Z') }] }),
    review('d', { createdDate: '2026-11-08T10:00:00Z' }),
    review('e', { createdDate: '2026-09-01T10:00:00Z' }),
  ];
  const stats = replyStats(reviews, new Map(), { from: '2026-11-01', to: '2026-11-14' });
  assert.equal(stats.reviews, 4);
  assert.equal(stats.replied, 3);
  assert.equal(stats.medianHours, 24);
  assert.equal(stats.waiting, 2);
  assert.equal(stats.oldestWaiting, '2026-09-01');
  assert.equal(stats.raised, 1);
  assert.equal(stats.lowered, 0);
});

test('a template fills the name and the app, and reads well without a name', () => {
  assert.equal(fillTemplate('Hi {name}, thanks for trying {app}!', { name: 'Mia', app: 'Ludo Wala' }), 'Hi Mia, thanks for trying Ludo Wala!');
  assert.equal(fillTemplate('Hi {name}, thanks for trying {app}!', { name: '', app: 'Ludo Wala' }), 'Hi, thanks for trying Ludo Wala!');
  assert.equal(reviewerName({ nickname: 'A Google user' }), '');
  assert.equal(reviewerName({ nickname: ' Mia ' }), 'Mia');
});

test('a new tag takes the next free colour, and a name already there is that tag', () => {
  const first = withTag([], '  Feature   request ', 'tag-1');
  assert.deepEqual(first.tag, { id: 'tag-1', name: 'Feature request', color: '1' });
  const second = withTag(first.tags, 'Bug', 'tag-2');
  assert.equal(second.tag!.color, '2');
  const again = withTag(second.tags, 'feature request', 'tag-3');
  assert.equal(again.tag!.id, 'tag-1');
  assert.equal(again.tags, second.tags);
  assert.equal(withTag([], '   ').tag, null);
});

test('the CSV has a row per review, quotes what needs quotes, and never starts a cell with a formula', () => {
  const reviews = [
    review('a', { title: '=HYPERLINK("http://example.com")', body: 'Line one\nline "two", three', rating: 1, ratingChanges: [{ from: 1, to: 2, at: 1 }] }),
    review('b', { appId: 'play:com.example.notes', territory: 'ZZ', language: 'de', title: '', body: 'Gut', rating: 4 }),
  ];
  const marks = new Map<string, ReviewMark>([['a', { id: 'a', appId: APP, tags: ['t1'], updatedAt: 1 }]]);
  const csv = reviewsCsv(reviews, marks, [{ id: 't1', name: 'Bug', color: '1' }], (appId) => (appId === APP ? 'Ludo Wala' : 'Notes'));
  const lines = csv.split('\r\n');
  assert.equal(lines[0], 'Date,App,Store,Country or language,Stars,Stars before,Title,Review,Reviewer,Version,Tags,Topics,Status,Reply,Reply date');
  assert.ok(csv.includes(`"'=HYPERLINK(""http://example.com"")"`));
  assert.ok(csv.includes('"Line one\nline ""two"", three"'));
  assert.ok(csv.includes(',Bug,'));
  assert.ok(lines.some((line) => line.startsWith('2026-11-10,Notes,Google Play,German,4,')));
});

// --- the review summary ----------------------------------------------------------------------

function summaryReviews(count: number): SummaryReview[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `review-${index}`,
    rating: (index % 5) + 1,
    title: '',
    body: `Review number ${index}`,
    place: 'United States',
    date: new Date(Date.UTC(2026, 10, 1) + index * 3_600_000).toISOString(),
  }));
}

test('the summary reads the newest reviews, each with a short id', () => {
  const { lines, byShortId } = summaryLines(summaryReviews(MAX_SUMMARY_REVIEWS + 50));
  assert.equal(lines.length, MAX_SUMMARY_REVIEWS);
  assert.equal(byShortId.get('r1')!.id, `review-${MAX_SUMMARY_REVIEWS + 49}`);
  assert.ok(lines[0].startsWith('[r1], '));
});

test('the AI’s themes keep only reviews it was given, once each, biggest theme first', () => {
  const { byShortId } = summaryLines(summaryReviews(10));
  const answer = `Here you go:\n\`\`\`json\n${JSON.stringify({
    headline: 'People like the board and miss online play',
    liked: [
      { theme: 'The 3D board', detail: 'People like how the board looks.', reviews: ['r1', 'r2', 'r2', 'r99'] },
      { theme: 'Made up', detail: 'Nothing.', reviews: ['r404'] },
      { theme: 'Quick games', detail: 'Games are short.', reviews: ['r3', 'r4', 'r5'] },
    ],
    disliked: [{ theme: 'Ads', detail: 'Too many ads.', reviews: ['r6'] }],
    requests: 'not a list',
    ideas: ['"A board that pops"!', 'x'.repeat(80)],
  })}\n\`\`\``;
  const result = readSummaryAnswer(answer, byShortId);
  assert.equal(result.headline, 'People like the board and miss online play');
  assert.deepEqual(result.groups.liked.map((theme) => [theme.theme, theme.reviewIds.length]), [['Quick games', 3], ['The 3D board', 2]]);
  assert.deepEqual(result.groups.liked[1].reviewIds, [byShortId.get('r1')!.id, byShortId.get('r2')!.id]);
  assert.deepEqual(result.groups.requests, []);
  assert.deepEqual(result.ideas, ['A board that pops']);
  const stars = themeStars(result.groups.disliked[0], new Map(Array.from(byShortId.values()).map((entry) => [entry.id, entry])));
  assert.equal(stars.average, byShortId.get('r6')!.rating);
  assert.throws(() => readSummaryAnswer('{"liked": [{"theme": "x", "reviews": ["r77"]}]}', byShortId), /could not group these reviews by topic/);
  assert.throws(() => readSummaryAnswer('no json here', byShortId));
});

// --- alerts ----------------------------------------------------------------------------------

test('the first look at an app tells about nothing, then only reviews no refresh told about, from the last two weeks', () => {
  const reviews = [review('a', { createdDate: '2026-11-13T10:00:00Z' }), review('b', { createdDate: '2026-11-12T10:00:00Z' }), review('old', { createdDate: '2026-09-01T10:00:00Z' })];
  assert.deepEqual(newReviews(reviews, null, '2026-11-14'), []);
  assert.deepEqual(newReviews(reviews, ['b'], '2026-11-14').map((entry) => entry.id), ['a']);
  assert.equal(wanted(review('x', { rating: 4 }), 'low'), false);
  assert.equal(wanted(review('x', { rating: 2 }), 'low'), true);
  assert.equal(wanted(review('x', { rating: 2 }), 'off'), false);
});

test('Slack gets a webhook of its own kind only, with what reviewers wrote escaped', () => {
  assert.equal(isSlackWebhook('https://hooks.slack.com/services/T000/B000/XXXX'), true);
  assert.equal(isSlackWebhook('https://example.com/services/T000'), false);
  assert.equal(isSlackWebhook('http://hooks.slack.com/services/T000'), false);
  const message = slackMessage('Ludo <Wala>', [review('a', { rating: 2, title: 'Bad & buggy', body: '<script>alert(1)</script>' })]);
  assert.ok(message.startsWith('*Ludo &lt;Wala&gt;* has a new review on App Store'));
  assert.ok(message.includes('★★☆☆☆ *Bad &amp; buggy* (United States)'));
  assert.ok(message.includes('&lt;script&gt;'));
  const many = slackMessage('Notes', Array.from({ length: 7 }, (_, index) => review(`r${index}`)));
  assert.ok(many.endsWith('And 2 more in Open Screenshot Generator'));
});

// --- summaries on a schedule -------------------------------------------------------------------

test('a scheduled summary is due a week (or a month) after the last one of its scope, give or take six hours', async () => {
  const { scheduledScope, summaryDue } = await import('@/lib/growth/reviewSchedule');
  const now = Date.parse('2026-11-14T12:00:00Z');
  const summary = (days: number, writtenAt: number) => ({ scope: { place: 'all', days, stars: 'all' as const }, writtenAt }) as Parameters<typeof summaryDue>[0][number];
  assert.deepEqual(scheduledScope('week'), { place: 'all', days: 7, stars: 'all' });
  assert.equal(summaryDue([], 'week', now), true);
  assert.equal(summaryDue([summary(7, now - 3 * 86_400_000)], 'week', now), false);
  assert.equal(summaryDue([summary(7, now - 7 * 86_400_000 + 3 * 3_600_000)], 'week', now), true);
  // A summary the user asked for with another scope does not count.
  assert.equal(summaryDue([summary(90, now - 3_600_000)], 'week', now), true);
  assert.equal(summaryDue([summary(30, now - 20 * 86_400_000)], 'month', now), false);
});

test('the stars of no ratings say so, never 0% five times', () => {
  // Found beside the eighth audit's share of voice: each share was 0 out of 0.
  const none = renderToStaticMarkup(React.createElement(StarBreakdown, { stars: [0, 0, 0, 0, 0] }));
  assert.match(none, />No stars to show yet</);
  assert.doesNotMatch(none, /%/);
  const some = renderToStaticMarkup(React.createElement(StarBreakdown, { stars: [1, 0, 0, 0, 3] }));
  assert.match(some, /aria-label="Ratings by stars"/);
  assert.match(some, />75%</);
});
