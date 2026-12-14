// Measuring: Get taps per product page view from the Detailed engagement report
// (its columns as Apple's documentation lists them, read 2026-12-04), the
// ratings goal's arithmetic, and the featuring readiness checklist, with App
// Store Connect played by a fake fetch that answers the way the real one did
// for the account's apps that day.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { DEFAULT_PAGE, ProductPagesUnreadable, isProductPagesReport, pageTitleKey, parseProductPagesReport } from '@/lib/growth/analyticsReport';
import { combinePageDays, coveredDays, mergePageFile, pageWindow, pagesCardState, productPageRows, splitTooThin, standardPageViews, type ProductPagesRecord } from '@/lib/growth/productPages';
import { defaultTarget, neededFor, noRatingsYet, paceText, ratingsGoal, shownAverage } from '@/lib/growth/ratingsGoal';
import { fetchFeaturingFacts, readinessCounts, readinessRows, type FeaturingFacts, type ReadinessInput } from '@/lib/growth/featuring';
import { analyticsBatch } from '@/lib/growth/sync';
import type { DayRecord, DayString, ListingSnapshot, RatingDay, RatingPoint } from '@/lib/growth/types';
import { addDays } from '@/lib/growth/dates';

// --- product pages -------------------------------------------------------------------------

const HEADER = [
  'Date',
  'App Name',
  'App Apple Identifier',
  'Event',
  'Page Type',
  'Page Title',
  'Source Type',
  'Source Info',
  'Campaign',
  'Engagement Type',
  'Device',
  'Platform Version',
  'Territory',
  'Counts',
  'Unique Counts',
];

function detailed(rows: Array<Partial<Record<(typeof HEADER)[number], string>>>): string {
  const lines = rows.map((row) => HEADER.map((column) => row[column] ?? '').join('\t'));
  return [HEADER.join('\t'), ...lines].join('\n');
}

const APP = '6797975644';
const row = (date: string, event: string, page: string, title: string, counts: number, engagement = '', app = APP) => ({
  Date: date,
  'App Apple Identifier': app,
  Event: event,
  'Page Type': page,
  'Page Title': title,
  'Engagement Type': engagement,
  Territory: 'US',
  Counts: String(counts),
  'Unique Counts': String(counts),
});

test('the Detailed engagement report is the one read for pages, never the Standard one', () => {
  assert.equal(isProductPagesReport('App Store Discovery and Engagement Detailed'), true);
  assert.equal(isProductPagesReport('App Store Discovery and Engagement Standard'), false);
  assert.equal(isProductPagesReport('App Store Downloads Detailed'), false);
});

test('page titles: the default page, a custom page as named, and no page at all', () => {
  assert.equal(pageTitleKey('Default Product Page'), DEFAULT_PAGE);
  assert.equal(pageTitleKey('  Holiday  Sale '), 'Holiday Sale');
  assert.equal(pageTitleKey('No Page'), null);
  assert.equal(pageTitleKey('null'), null);
  assert.equal(pageTitleKey(''), null);
  assert.equal(pageTitleKey(undefined), null);
});

test('page views and Get taps per page and day, product page rows only', () => {
  const text = detailed([
    row('2026-11-01', 'Page view', 'Product page', 'Default Product Page', 100),
    row('2026-11-01', 'Page view', 'Product page', 'Holiday', 40),
    row('2026-11-01', 'Tap', 'Product page', 'Default Product Page', 10, 'Get'),
    row('2026-11-01', 'Tap', 'Product page', 'Holiday', 6, 'Get'),
    // Not a Get: an Open tap, and a Get from a search result (no page).
    row('2026-11-01', 'Tap', 'Product page', 'Holiday', 3, 'Open'),
    row('2026-11-01', 'Tap', 'No page', 'No Page', 50, 'Get'),
    // Another page of the app, an impression, and another app's row.
    row('2026-11-01', 'Page view', 'App privacy', 'Default Product Page', 7),
    row('2026-11-01', 'Impression', 'No page', 'No Page', 900),
    row('2026-11-01', 'Page view', 'Product page', 'Default Product Page', 999, '', '111'),
    // Segments repeat a page on the same day: they add up.
    row('2026-11-01', 'Page view', 'Product page', 'Holiday', 2),
    // A day with rows, none of them a page view or a Get.
    row('2026-11-02', 'Impression', 'No page', 'No Page', 30),
  ]);
  const days = parseProductPagesReport(text, { appId: APP });
  assert.deepEqual(days.get('2026-11-01'), {
    [DEFAULT_PAGE]: { views: 100, gets: 10 },
    Holiday: { views: 42, gets: 6 },
  });
  assert.deepEqual(days.get('2026-11-02'), {}, 'a day the file has rows for is still a day it answers for');
});

test('a Standard file read by mistake is refused, never read as a file with no pages', () => {
  const standard = ['Date\tEvent\tPage Type\tCounts', '2026-11-01\tPage view\tProduct page\t5'].join('\n');
  assert.throws(() => parseProductPagesReport(standard), (error: unknown) => error instanceof ProductPagesUnreadable && /Page Title, Engagement Type/.test((error as Error).message));
});

test('a file without the Engagement Type column is refused, never read as pages with no Get taps', () => {
  const text = detailed([
    row('2026-11-01', 'Page view', 'Product page', 'Default Product Page', 100),
    row('2026-11-01', 'Tap', 'Product page', 'Default Product Page', 10, 'Get'),
  ]).replace('Engagement Type', 'Engagement');
  assert.throws(() => parseProductPagesReport(text, { appId: APP }), (error: unknown) => error instanceof ProductPagesUnreadable && /no Engagement Type column/.test((error as Error).message));
});

test('a sync reads the Standard files first: the Detailed ones fill the room left, and one left over never holds up the totals', () => {
  const item = (instanceId: string, processingDate: string, kind: 'engagement' | 'downloads' | 'pages', snapshot = false) => ({ instanceId, processingDate, kind, snapshot });
  const queue = [
    item('pages-1', '2026-10-01', 'pages'),
    item('pages-2', '2026-10-02', 'pages'),
    item('engagement-2', '2026-11-02', 'engagement'),
    item('downloads-1', '2026-11-01', 'downloads'),
    item('snapshot-1', '2026-11-01', 'engagement', true),
  ];
  const room = analyticsBatch(queue, 4);
  assert.deepEqual(room.batch.map((entry) => entry.instanceId), ['snapshot-1', 'downloads-1', 'engagement-2', 'pages-1']);
  assert.equal(room.standardLeft, 0, 'a Detailed file left for the next sync is not a Standard file waiting');
  const full = analyticsBatch(queue, 2);
  assert.deepEqual(full.batch.map((entry) => entry.instanceId), ['snapshot-1', 'downloads-1']);
  assert.equal(full.standardLeft, 1);
});

test("a file replaces the days it reports, and fills a covered day without rows only where nothing is stored", () => {
  const record: ProductPagesRecord = {
    appId: APP,
    days: {
      '2026-11-01': { [DEFAULT_PAGE]: { views: 1, gets: 1 } },
      '2026-11-02': { [DEFAULT_PAGE]: { views: 5, gets: 2 } },
    },
  };
  const file = combinePageDays([
    new Map([['2026-11-01', { [DEFAULT_PAGE]: { views: 100, gets: 10 } }]]),
    new Map([['2026-11-01', { [DEFAULT_PAGE]: { views: 20, gets: 2 }, Holiday: { views: 4, gets: 1 } }]]),
  ]);
  const merged = mergePageFile(record, file, ['2026-11-01', '2026-11-02', '2026-11-03']);
  assert.deepEqual(merged.days['2026-11-01'], { [DEFAULT_PAGE]: { views: 120, gets: 12 }, Holiday: { views: 4, gets: 1 } }, 'replaced, never added to the stored 1');
  assert.deepEqual(merged.days['2026-11-02'], { [DEFAULT_PAGE]: { views: 5, gets: 2 } }, 'a covered day another file stored is kept');
  assert.deepEqual(merged.days['2026-11-03'], {}, 'a covered day with nothing stored is an empty day');
});

test('the card: the default page first with no ratio, then custom pages by views, each against the default', () => {
  const record: ProductPagesRecord = {
    appId: APP,
    days: {
      '2026-11-27': { [DEFAULT_PAGE]: { views: 600, gets: 60 }, Holiday: { views: 100, gets: 15 }, Tiny: { views: 0, gets: 0 } },
      '2026-11-28': { [DEFAULT_PAGE]: { views: 400, gets: 40 }, Sport: { views: 300, gets: 15 } },
      // Outside the window.
      '2026-10-01': { Holiday: { views: 1000, gets: 1000 } },
    },
  };
  const window = pageWindow('2026-11-28');
  assert.deepEqual(window, { from: '2026-11-01', to: '2026-11-28' });
  const rows = productPageRows(record, window);
  assert.deepEqual(
    rows.map((entry) => entry.key),
    [DEFAULT_PAGE, 'Sport', 'Holiday', 'Tiny']
  );
  const [base, sport, holiday, tiny] = rows;
  assert.equal(base.tapRate, 0.1);
  assert.equal(base.ratio, null);
  assert.equal(sport.tapRate, 0.05);
  assert.equal(sport.ratio, 0.5);
  assert.ok(Math.abs((holiday.ratio ?? 0) - 1.5) < 1e-9);
  assert.equal(tiny.tapRate, null, 'no views, no rate');
  assert.equal(tiny.ratio, null);
  assert.equal(coveredDays(record, window), 2);
  assert.deepEqual(productPageRows(null, window), []);
});

test('the card holds the split by page up against the Standard page views, and calls it too thin under half', () => {
  const day = (date: DayString, pageViews: number, feeds: DayRecord['feeds'] = { engagement: 1 }): DayRecord => ({
    key: `${APP}|${date}`,
    appId: APP,
    date,
    territories: { US: { pageViews: pageViews - 10 }, DE: { pageViews: 10 } },
    sources: {},
    feeds,
  });
  const window = pageWindow('2026-11-28');
  const byDate = new Map<DayString, DayRecord>(
    [
      day('2026-11-27', 60),
      day('2026-11-28', 44),
      // Outside the window.
      day('2026-10-01', 5000),
      // Only the downloads feed has reported this day, so it has no page views to add.
      day('2026-11-20', 999, { downloads: 1 }),
    ].map((record) => [record.date, record])
  );
  const covering = (...dates: DayString[]): ProductPagesRecord => ({ appId: APP, days: Object.fromEntries(dates.map((date) => [date, {}])) });
  assert.equal(standardPageViews(byDate, window, covering('2026-11-27', '2026-11-28', '2026-10-01', '2026-11-20')), 104);
  // Only the days the split covers count.
  assert.equal(standardPageViews(byDate, window, covering('2026-11-28')), 44);
  assert.equal(standardPageViews(new Map(), window, covering('2026-11-28')), null, 'no Standard days, nothing to hold the split against');
  assert.equal(standardPageViews(byDate, window, null), null, 'no split, nothing to hold');

  const split = (views: number) => productPageRows({ appId: APP, days: { '2026-11-28': { [DEFAULT_PAGE]: { views, gets: 6 }, Holiday: { views: 0, gets: 3 } } } }, window);
  // What the live account's Detailed files held: no page views, a few Get taps.
  assert.equal(splitTooThin(split(0), 104), true);
  assert.equal(splitTooThin(split(51), 104), true);
  assert.equal(splitTooThin(split(52), 104), false, 'half the views is enough to show the table');
  assert.equal(splitTooThin(split(0), null), false, 'without Standard numbers the card cannot say the split is thin');
  assert.equal(splitTooThin(split(0), 0), false);
});

test('a split of seven days that matches the Standard report shows its table: it is held against those seven days, not all 28', () => {
  const window = pageWindow('2026-11-28');
  // The Standard report has 100 page views on each of the 28 days.
  const standardDay = (date: DayString): DayRecord => ({ key: `${APP}|${date}`, appId: APP, date, territories: { US: { pageViews: 100 } }, sources: {}, feeds: { engagement: 1 } });
  const byDate = new Map<DayString, DayRecord>(Array.from({ length: 28 }, (_, index) => addDays('2026-11-01', index)).map((date) => [date, standardDay(date)]));
  // Apple's split covers the last seven, with the same 100 a day.
  const last = Array.from({ length: 7 }, (_, index) => addDays('2026-11-22', index));
  const record: ProductPagesRecord = { appId: APP, days: Object.fromEntries(last.map((date) => [date, { [DEFAULT_PAGE]: { views: 100, gets: 10 } }])) };
  const rows = productPageRows(record, window);
  assert.equal(coveredDays(record, window), 7);
  assert.equal(standardPageViews(byDate, window, record), 700);
  assert.equal(pagesCardState(rows, coveredDays(record, window), standardPageViews(byDate, window, record)), 'table');
});

test('a split that covers the days but names no page says so, rather than leaving the card out', () => {
  const window = pageWindow('2026-11-28');
  // A small app's Detailed files: every day covered, no row for any page.
  const record: ProductPagesRecord = { appId: APP, days: { '2026-11-27': {}, '2026-11-28': {} } };
  const rows = productPageRows(record, window);
  assert.deepEqual(rows, []);
  assert.equal(pagesCardState(rows, coveredDays(record, window), 265), 'thin');
  assert.equal(pagesCardState(rows, 0, 265), 'none', 'no Detailed file for these days yet');
  assert.equal(pagesCardState(rows, 2, null), 'none', 'no Standard page views to hold it against');
  assert.equal(pagesCardState(rows, 2, 0), 'none');
  const full = productPageRows({ appId: APP, days: { '2026-11-28': { [DEFAULT_PAGE]: { views: 200, gets: 20 } } } }, window);
  assert.equal(pagesCardState(full, 1, 265), 'table');
  assert.equal(pagesCardState(full, 1, null), 'table', 'without Standard numbers the split is shown as it is');
});

// --- ratings goal ----------------------------------------------------------------------------

test('the store rounds to one decimal: showing 4.5 means reaching 4.45', () => {
  assert.equal(neededFor(4.5), 4.45);
  assert.equal(neededFor(5), 4.95);
  assert.equal(shownAverage(4.449), 4.4);
  assert.equal(shownAverage(4.45), 4.5);
  assert.equal(defaultTarget(4.13), 4.2);
  assert.equal(defaultTarget(4.96), 5);
  assert.equal(defaultTarget(null), 4.5);
});

test('the five-star ratings it takes, the fewest that reach the target', () => {
  const goal = ratingsGoal({ average: 4.13, count: 1000, target: 4.2, days: 30 })!;
  assert.equal(goal.reached, false);
  assert.equal(goal.needed, 4.15);
  assert.equal(goal.fiveStars, 24);
  // 24 reach 4.15 and 23 do not.
  assert.ok((4.13 * 1000 + 5 * 24) / 1024 >= 4.15);
  assert.ok((4.13 * 1000 + 5 * 23) / 1023 < 4.15);
  assert.equal(paceText(goal), 'about one every 1.3 days');
});

test('the goal on the edges: reached already, no ratings yet, no count, and a fast pace', () => {
  assert.deepEqual(ratingsGoal({ average: 4.45, count: 80, target: 4.5, days: 30 }), { target: 4.5, needed: 4.45, reached: true, fiveStars: 0, perDay: 0 });
  assert.equal(ratingsGoal({ average: null, count: 0, target: 4.8, days: 10 })?.fiveStars, 1);
  assert.equal(ratingsGoal({ average: 3.9, count: null, target: 4.5, days: 30 }), null, "Google's files give no count");
  const fast = ratingsGoal({ average: 3, count: 1000, target: 4, days: 7 })!;
  // 1000 × (3.95 − 3) / (5 − 3.95) = 904.76, so 905.
  assert.equal(fast.fiveStars, 905);
  assert.ok((3 * 1000 + 5 * fast.fiveStars) / (1000 + fast.fiveStars) >= 3.95);
  assert.ok((3 * 1000 + 5 * (fast.fiveStars - 1)) / (1000 + fast.fiveStars - 1) < 3.95);
  assert.equal(paceText(fast), 'about 129 a day');
  assert.equal(paceText({ perDay: 1 }), 'about 1 a day');
  assert.equal(paceText({ perDay: 0.25 }), 'about one every 4 days');
});

test('an App Store app the history reads at 0 ratings in every country has none yet; a count anywhere, or no reading, is not that', () => {
  const zero: RatingPoint = { average: 0, count: 0, at: 1 };
  const rated = (count: number | null): RatingPoint => ({ average: 4.2, count, at: 1 });
  assert.equal(noRatingsYet([{ date: '2026-12-03', territories: { US: zero, GB: zero } }]), true);
  // Each country at its newest reading: one read only on an older day still counts.
  assert.equal(noRatingsYet([{ date: '2026-12-01', territories: { DE: rated(3) } }, { date: '2026-12-03', territories: { US: zero } }]), false);
  // A rating summary reset with a new version starts again from 0.
  assert.equal(noRatingsYet([{ date: '2026-12-03', territories: { US: zero } }, { date: '2026-12-01', territories: { US: rated(3) } }]), true);
  assert.equal(noRatingsYet([]), false);
  assert.equal(noRatingsYet([{ date: '2026-12-03', territories: { US: rated(null) } }]), false, "Google Play's files give no count");
  assert.equal(ratingsGoal({ average: 0, count: 0, target: 4.5, days: 30 })?.fiveStars, 1);
});

test('a target past five or below a tenth is held to the stars there are', () => {
  assert.equal(ratingsGoal({ average: 4, count: 10, target: 7, days: 30 })?.target, 5);
  assert.equal(ratingsGoal({ average: 4, count: 10, target: 0, days: 30 })?.target, 0.1);
});

// --- featuring readiness --------------------------------------------------------------------

const TODAY = '2026-12-04';

function listing(overrides: Partial<ListingSnapshot['locales'][number]> = {}, count = 1): Pick<ListingSnapshot, 'locales' | 'primaryLocale'> {
  const base = { locale: 'en-US', name: 'Ludo Wala', subtitle: '', keywords: '', promotionalText: '', description: '', whatsNew: '', screenshotCounts: { APP_IPHONE_67: 6, APP_IPAD_PRO_3GEN_129: 4 } };
  const locales = Array.from({ length: count }, (_, index) => ({ ...base, ...overrides, locale: index === 0 ? 'en-US' : ['de-DE', 'fr-FR', 'ja', 'es-MX', 'it'][index - 1] }));
  return { locales, primaryLocale: 'en-US' };
}

function input(facts: Partial<FeaturingFacts> | null, extra: Partial<ReadinessInput> = {}): ReadinessInput {
  return {
    facts: facts
      ? {
          appId: APP,
          at: 1,
          nominations: [],
          events: [],
          promo: { version: '1.0.7', total: 2, missing: [] },
          previews: { locale: 'en-US', count: 1 },
          languages: { version: '1.0.7', locales: ['en-US', 'de-DE', 'fr-FR', 'ja', 'it'] },
          screenshots: { locale: 'en-US', counts: { APP_IPHONE_67: 6, APP_IPAD_PRO_3GEN_129: 4 } },
          ...facts,
        }
      : null,
    blocked: null,
    rating: { average: 4.6, count: 120 },
    lastRelease: '2026-11-20',
    listing: listing({}, 5),
    today: TODAY,
    ...extra,
  };
}

const rowOf = (rows: ReturnType<typeof readinessRows>, id: string) => rows.find((entry) => entry.id === id)!;

test('the rating row is judged on the average it prints: 3.96 shows as 4.0 and passes', () => {
  const pass = rowOf(readinessRows(input({}, { rating: { average: 3.96, count: 20 } })), 'rating');
  assert.equal(pass.state, 'pass');
  assert.equal(pass.evidence, '4.0 stars from 20 ratings');
  const work = rowOf(readinessRows(input({}, { rating: { average: 3.46, count: 20 } })), 'rating');
  assert.equal(work.state, 'work');
  assert.equal(work.evidence, '3.5 stars from 20 ratings (Growth recommends at least 4 stars)');
  assert.equal(rowOf(readinessRows(input({}, { rating: { average: 3.94, count: 20 } })), 'rating').state, 'work');
  assert.equal(rowOf(readinessRows(input({}, { rating: { average: 3.44, count: 20 } })), 'rating').state, 'fail');
});

test('a submitted nomination three weeks ahead passes; one sent late, a draft or none needs work', () => {
  const submitted = { id: 'n1', name: 'Winter update', type: 'APP_ENHANCEMENTS', state: 'SUBMITTED' as const, submittedDate: '2026-11-01T10:00:00Z', publishStartDate: '2026-12-10T00:00:00Z', publishEndDate: '2026-12-20T00:00:00Z' };
  const pass = rowOf(readinessRows(input({ nominations: [submitted] })), 'nominations');
  assert.equal(pass.state, 'pass');
  assert.match(pass.evidence, /^You submitted "Winter update" \(app update\) for Dec 10 to Dec 20, 2026$/);
  const late = rowOf(readinessRows(input({ nominations: [{ ...submitted, submittedDate: '2026-12-01T10:00:00Z' }] })), 'nominations');
  assert.equal(late.state, 'work');
  assert.match(late.evidence, /9 days of notice instead of the 3 weeks Apple requests/);
  const draft = rowOf(readinessRows(input({ nominations: [{ ...submitted, state: 'DRAFT', submittedDate: null }] })), 'nominations');
  assert.equal(draft.state, 'work');
  assert.match(draft.evidence, /Submit your draft "Winter update"/);
  const past = rowOf(readinessRows(input({ nominations: [{ ...submitted, publishStartDate: '2026-10-01T00:00:00Z', publishEndDate: '2026-10-05T00:00:00Z' }] })), 'nominations');
  assert.equal(past.state, 'work');
  assert.match(past.evidence, /last nomination expired/);
  const none = rowOf(readinessRows(input({})), 'nominations');
  assert.equal(none.state, 'work');
  assert.match(none.evidence, /nominate your app at least 3 weeks/);
  assert.ok(none.link?.url.startsWith('https://developer.apple.com/'));
});

test("a part the key can't read is not measured, with the reason, and the other rows still answer", () => {
  const rows = readinessRows(input({ nominations: { error: "Your key's role can't read featuring nominations" }, events: { error: 'App Store Connect did not answer' } }));
  assert.equal(rowOf(rows, 'nominations').state, 'unknown');
  assert.match(rowOf(rows, 'nominations').evidence, /role/);
  assert.equal(rowOf(rows, 'events').state, 'unknown');
  assert.equal(rowOf(rows, 'promo').state, 'pass');
  const blocked = readinessRows(input(null, { blocked: 'Growth needs the desktop app' }));
  assert.equal(rowOf(blocked, 'nominations').evidence, 'Growth needs the desktop app');
  assert.equal(rowOf(blocked, 'rating').state, 'pass', 'the rating comes from Growth itself');
});

test('in-app events: live passes, approved passes, in review needs work, past or none needs work', () => {
  const event = { id: 'e1', name: 'Diwali cup', state: 'PUBLISHED', badge: 'COMPETITION', eventStart: '2026-11-30T00:00:00Z', eventEnd: '2026-12-08T00:00:00Z' };
  assert.equal(rowOf(readinessRows(input({ events: [event] })), 'events').state, 'pass');
  const coming = rowOf(readinessRows(input({ events: [{ ...event, state: 'APPROVED', eventStart: '2026-12-15T00:00:00Z' }] })), 'events');
  assert.equal(coming.state, 'pass');
  assert.match(coming.evidence, /approved and starts Dec 15, 2026/);
  assert.equal(rowOf(readinessRows(input({ events: [{ ...event, state: 'IN_REVIEW' }] })), 'events').state, 'work');
  assert.equal(rowOf(readinessRows(input({ events: [{ ...event, eventEnd: '2026-12-01T00:00:00Z' }] })), 'events').state, 'work', 'a published event that ended');
  assert.equal(rowOf(readinessRows(input({ events: [] })), 'events').state, 'work');
});

test('promotional text, rating, update, languages, screenshots and previews', () => {
  const some = rowOf(readinessRows(input({ promo: { version: '1.0.7', total: 3, missing: ['de-DE'] } })), 'promo');
  assert.equal(some.state, 'work');
  assert.equal(some.evidence, 'You can add promotional text for German (1 of 3 languages) at any time');
  assert.match(rowOf(readinessRows(input({ promo: { version: '1.0.7', total: 3, missing: ['de-DE', 'fr-FR'] } })), 'promo').evidence, /^You can add promotional text for German, French \(2 of 3 languages\)/);
  const none = rowOf(readinessRows(input({ promo: { version: '1.0.7', total: 2, missing: ['en-US', 'de-DE'] } })), 'promo');
  assert.equal(none.state, 'fail');
  assert.equal(none.evidence, 'You can add promotional text for both languages at any time');
  // One language, as Ludo Wala's page on 2026-12-05: never "1 of 1 languages have none".
  assert.equal(rowOf(readinessRows(input({ promo: { version: '2.0.0', total: 1, missing: ['en-US'] } })), 'promo').evidence, 'You can add promotional text for English at any time');
  assert.equal(rowOf(readinessRows(input({ promo: null })), 'promo').state, 'unknown');

  assert.equal(rowOf(readinessRows(input({}, { rating: { average: 3.7, count: 20 } })), 'rating').state, 'work');
  assert.equal(rowOf(readinessRows(input({}, { rating: { average: 3.2, count: 20 } })), 'rating').state, 'fail');
  assert.equal(rowOf(readinessRows(input({}, { rating: { average: null, count: null } })), 'rating').state, 'unknown');

  assert.equal(rowOf(readinessRows(input({}, { lastRelease: '2026-07-01' })), 'update').state, 'work');
  assert.equal(rowOf(readinessRows(input({}, { lastRelease: '2026-01-01' })), 'update').state, 'fail');
  assert.equal(rowOf(readinessRows(input({}, { lastRelease: null })), 'update').state, 'unknown');

  assert.equal(rowOf(readinessRows(input({})), 'languages').state, 'pass');
  assert.equal(rowOf(readinessRows(input({ languages: { version: '1.0.7', locales: ['en-US', 'de-DE'] } })), 'languages').state, 'work');

  const shots = rowOf(readinessRows(input({})), 'screenshots');
  assert.equal(shots.state, 'pass');
  assert.equal(shots.evidence, '6 in English', 'the iPhone set, never the iPad one');
  assert.equal(rowOf(readinessRows(input({ screenshots: { locale: 'en-US', counts: { APP_IPHONE_67: 2 } } })), 'screenshots').state, 'work');
  assert.equal(rowOf(readinessRows(input({ screenshots: { locale: 'en-US', counts: { APP_IPAD_PRO_3GEN_129: 5 } } })), 'screenshots').state, 'fail');

  assert.equal(rowOf(readinessRows(input({ previews: { locale: 'en-US', count: 0 } })), 'previews').state, 'work');
  const counts = readinessCounts(readinessRows(input({})));
  assert.equal(counts.pass + counts.work + counts.fail + counts.unknown, 8);
});

test('languages and screenshots are the live version\'s; a version being prepared only adds what it will change', () => {
  // Version 1.1.0 is being prepared with four languages and two iPhone
  // screenshots; version 1.0.7 is live with two languages and six.
  const preparing = { ...listing({ screenshotCounts: { APP_IPHONE_67: 2 } }, 4), versionString: '1.1.0', editable: true };
  const live = { languages: { version: '1.0.7', locales: ['en-US', 'de-DE'] } };
  const rows = readinessRows(input(live, { listing: preparing }));
  const languages = rowOf(rows, 'languages');
  assert.equal(languages.state, 'work');
  assert.equal(languages.evidence, 'Growth suggests at least 5 languages and you have 2 (English, German), with 2 more in version 1.1.0 (French, Japanese)');
  const shots = rowOf(rows, 'screenshots');
  assert.equal(shots.state, 'pass', 'judged on what is live');
  assert.equal(shots.evidence, '6 in English, with 2 in version 1.1.0');

  // A store page that is the live version, or the same version, says nothing more.
  for (const page of [{ ...preparing, editable: false }, { ...preparing, versionString: '1.0.7' }]) {
    const quiet = readinessRows(input(live, { listing: page }));
    assert.equal(rowOf(quiet, 'languages').evidence, 'Growth suggests at least 5 languages and you have 2 (English, German)');
    assert.equal(rowOf(quiet, 'screenshots').evidence, '6 in English');
  }
  // Facts stored before Growth read the live version's languages and screenshots are not used as if they were.
  const old = input({ languages: undefined, screenshots: undefined }, { listing: preparing });
  assert.equal(rowOf(readinessRows(old), 'languages').state, 'unknown');
  assert.equal(rowOf(readinessRows(old), 'screenshots').state, 'unknown');
  // No live version, or a key that can't read it.
  assert.equal(rowOf(readinessRows(input({ languages: null, screenshots: null })), 'languages').evidence, 'Your app isn\'t on the App Store yet');
  assert.equal(rowOf(readinessRows(input({ screenshots: { error: "Your key's role can't read the live version's screenshots" } })), 'screenshots').state, 'unknown');
});

test('nominations are asked for one state at a time, and a refusal of one part leaves the others', async () => {
  const privateKey = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const credentials = { issuerId: '69a6de70-0000-47e3-e053-5b8c7c11a4d1', keyId: 'FEATURE123', privateKey };
  const asked: string[] = [];
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  const root = globalThis as unknown as { window?: unknown };
  root.window = {
    fetch: async (url: string) => {
      asked.push(decodeURIComponent(url.replace('https://api.appstoreconnect.apple.com', '')));
      if (url.includes('/v1/nominations') && url.includes('SUBMITTED')) {
        return json({ data: [{ id: 'n1', type: 'nominations', attributes: { name: 'Launch', type: 'APP_LAUNCH', submittedDate: '2026-11-01T00:00:00Z', publishStartDate: '2026-12-20T00:00:00Z' } }], links: {} });
      }
      if (url.includes('/v1/nominations')) return json({ data: [], links: {} });
      if (url.includes('/appEvents')) return json({ errors: [{ status: '403', code: 'FORBIDDEN_ERROR', detail: 'This request is forbidden for security reasons' }] }, 403);
      if (url.includes('/appStoreVersions?')) {
        return json({ data: [{ id: 'v1', type: 'appStoreVersions', attributes: { versionString: '1.0.7', appStoreState: 'READY_FOR_SALE', platform: 'IOS', createdDate: '2026-11-01T00:00:00Z' } }], links: {} });
      }
      if (url.includes('/appStoreVersionLocalizations?')) {
        return json({ data: [{ id: 'l1', type: 'appStoreVersionLocalizations', attributes: { locale: 'en-US', promotionalText: 'Play now' } }, { id: 'l2', type: 'appStoreVersionLocalizations', attributes: { locale: 'de-DE', promotionalText: '' } }], links: {} });
      }
      if (url.includes('/appPreviewSets')) return json({ data: [{ id: 's1', type: 'appPreviewSets', relationships: { appPreviews: { meta: { paging: { total: 2 } } } } }], links: {} });
      if (url.includes('/v1/appStoreVersionLocalizations/l1/appScreenshotSets')) {
        return json({
          data: [
            { id: 'ss1', type: 'appScreenshotSets', attributes: { screenshotDisplayType: 'APP_IPHONE_67' }, relationships: { appScreenshots: { meta: { paging: { total: 5 } } } } },
            { id: 'ss2', type: 'appScreenshotSets', attributes: { screenshotDisplayType: 'APP_IPAD_PRO_3GEN_129' }, relationships: { appScreenshots: { data: [{ id: 'a', type: 'appScreenshots' }] } } },
          ],
          links: {},
        });
      }
      return json({ errors: [{ status: '404' }] }, 404);
    },
  };
  try {
    const facts = await fetchFeaturingFacts(credentials, { id: APP, primaryLocale: 'en-US' }, { now: 5 });
    const nominationAsks = asked.filter((path) => path.startsWith('/v1/nominations'));
    assert.deepEqual(
      nominationAsks.map((path) => new URLSearchParams(path.split('?')[1]).get('filter[state]')),
      ['SUBMITTED', 'DRAFT'],
      'one state a request: a list answers 400'
    );
    assert.ok(nominationAsks.every((path) => path.includes(`filter[relatedApps]=${APP}`)));
    assert.deepEqual(facts.nominations, [{ id: 'n1', name: 'Launch', type: 'APP_LAUNCH', state: 'SUBMITTED', submittedDate: '2026-11-01T00:00:00Z', publishStartDate: '2026-12-20T00:00:00Z', publishEndDate: null }]);
    assert.deepEqual(facts.events, { error: "Your key doesn't have permission to view app events" });
    assert.deepEqual(facts.promo, { version: '1.0.7', total: 2, missing: ['de-DE'] });
    assert.deepEqual(facts.previews, { locale: 'en-US', count: 2 });
    assert.deepEqual(facts.languages, { version: '1.0.7', locales: ['en-US', 'de-DE'] });
    assert.deepEqual(facts.screenshots, { locale: 'en-US', counts: { APP_IPHONE_67: 5, APP_IPAD_PRO_3GEN_129: 1 } }, 'the live version\'s main language');
    assert.equal(facts.at, 5);
  } finally {
    delete root.window;
  }
});
