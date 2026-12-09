// Top charts: reading Apple's chart feed and Google Play's chart answer (both
// cut down from what the stores sent on 2026-12-04: Pakistan's top free apps,
// and the top free board games in the US), the requests, the user's own
// charts, how apps moved between two captures, and what the daily pass keeps.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { build as Esbuild } from 'esbuild';
import {
  APP_STORE_ALL,
  APP_STORE_CATEGORIES,
  CHART_SIZES,
  ChartUnreadable,
  PLAY_CATEGORIES,
  appStoreChartUrl,
  appStoreOwnCharts,
  askedFor,
  askedForFewer,
  chartKey,
  chartMoves,
  chartTitle,
  droppedOut,
  moveCounts,
  parseChartKey,
  playCategoryFromName,
  playChartRequest,
  playOwnCharts,
  rankIn,
  readAppStoreChart,
  readChartFacts,
  readPlayChart,
  type ChartCapture,
  type ChartEntry,
  type ChartRef,
} from '@/lib/growth/charts';
import { NO_CATEGORY_RETRY_MS, captureDue, chartsDue, currentOwners, nextCaptures, ownChartsReusable, rankOwnersOf, waitingStores, withRank, type OwnCharts, type RankBook } from '@/lib/growth/chartWatch';
import type { GrowthStore } from '@/lib/growth/stores';

const fixture = (name: string) => fs.readFileSync(path.join(process.cwd(), 'tests', 'unit', 'fixtures', 'charts', name), 'utf8');

function entry(id: string): ChartEntry {
  return { id, name: id, developer: '', iconUrl: null, priceLabel: 'Free', rating: null, genre: '' };
}

function capture(ids: string[], date: string, at: number, key = 'appstore|US|all|free'): ChartCapture {
  return { key, at, date, entries: ids.map(entry) };
}

// --- the App Store ---------------------------------------------------------------------

test("Apple's feed is read in order, with the app's id, name, developer, icon, price and genre", () => {
  const entries = readAppStoreChart(JSON.parse(fixture('apple-top-free-pk.json')));
  assert.deepEqual(
    entries.map((app) => app.name),
    ['myABL 2.0', 'ChatGPT', 'CapCut: Video & Photo Editor']
  );
  const first = entries[0];
  assert.equal(first.id, '6761371734');
  assert.equal(first.developer, 'AlliedBank');
  assert.equal(first.priceLabel, 'Free', 'an amount of 0.00 is free, whatever the feed prints ("Get")');
  assert.equal(first.genre, 'Finance');
  assert.match(first.iconUrl ?? '', /^https:\/\/is\d-ssl\.mzstatic\.com\/.+\/100x100bb\.png$/, 'the largest picture the feed lists');
  assert.equal(first.rating, null, "Apple's feed has no rating");
});

test("a feed with no entry is a chart with no apps, and an answer with no feed is not a chart", () => {
  assert.deepEqual(readAppStoreChart({ feed: { title: { label: 'iTunes Store: Top Free Applications in Catalogs' } } }), []);
  assert.throws(() => readAppStoreChart({ results: [] }), ChartUnreadable);
  assert.throws(() => readAppStoreChart(null), ChartUnreadable);
  // Rows that all lost their ids: a change to the feed, never an empty chart.
  assert.throws(() => readAppStoreChart({ feed: { entry: [{ 'im:name': { label: 'An app' } }] } }), ChartUnreadable);
  // One row Growth can't place, or one app listed twice, and every place below
  // it would be wrong, so the chart is unreadable too (the eighth audit's review).
  const real = JSON.parse(fixture('apple-top-free-pk.json'));
  const oneLost = structuredClone(real);
  oneLost.feed.entry[1].id.attributes['im:id'] = 'id6448311069';
  assert.throws(() => readAppStoreChart(oneLost), ChartUnreadable);
  const twice = structuredClone(real);
  twice.feed.entry[2] = structuredClone(twice.feed.entry[0]);
  assert.throws(() => readAppStoreChart(twice), ChartUnreadable);
});

test('a single entry comes as an object, not a list, and is read the same', () => {
  const body = JSON.parse(fixture('apple-top-free-pk.json'));
  body.feed.entry = body.feed.entry[1];
  assert.deepEqual(
    readAppStoreChart(body).map((app) => app.name),
    ['ChatGPT']
  );
});

test("the App Store's request: the kind's feed, 100 apps, and no genre for the Apps chart", () => {
  assert.equal(appStoreChartUrl({ country: 'DE', category: '7004', kind: 'grossing' }), 'https://itunes.apple.com/de/rss/topgrossingapplications/limit=100/genre=7004/json');
  assert.equal(appStoreChartUrl({ country: 'US', category: APP_STORE_ALL, kind: 'paid' }), 'https://itunes.apple.com/us/rss/toppaidapplications/limit=100/json');
});

test('the genres left out are the four that answered with no apps', () => {
  const ids = APP_STORE_CATEGORIES.map((category) => category.id);
  for (const empty of ['6022', '6025', '7007', '7008']) assert.ok(!ids.includes(empty), empty);
  assert.equal(new Set(ids).size, ids.length, 'no genre twice');
});

// --- Google Play -------------------------------------------------------------------------

test("Google Play's chart answer is read by its shape, in order, with ids that name the store", () => {
  const entries = readPlayChart(fixture('play-top-free-board-us.txt'));
  assert.deepEqual(
    entries.map((app) => app.id),
    ['play:com.vitastudio.mahjong', 'play:com.nebula.mahjongtile', 'play:com.chess']
  );
  const first = entries[0];
  assert.equal(first.name, 'Vita Mahjong');
  assert.equal(first.developer, 'Vita Studio.');
  assert.equal(first.genre, 'Board');
  assert.equal(first.priceLabel, 'Free');
  assert.ok(first.rating !== null && first.rating > 4 && first.rating <= 5);
  assert.match(first.iconUrl ?? '', /^https:\/\/play-lh\.googleusercontent\.com\//);
});

test('the list is found wherever the answer puts it', () => {
  const text = fixture('play-top-free-board-us.txt');
  const line = text.split('\n').find((row) => row.startsWith('[["wrb.fr"'))!;
  const chunk = JSON.parse(line);
  const inner = JSON.parse(chunk[0][2]);
  // Moved deeper, as the search page has it at another place.
  const moved = [[null, [[0, [[null, [inner[0][1][0][28]]]]]]]];
  chunk[0][2] = JSON.stringify(moved);
  const answer = text.replace(line, JSON.stringify(chunk));
  assert.equal(readPlayChart(answer).length, 3);
});

test('an answer without a list of apps is unreadable, never an empty chart', () => {
  assert.throws(() => readPlayChart(`)]}'\n\n40\n[["wrb.fr","vyAe2","[[null,[]]]",null,null,null,"generic"]]\n`), ChartUnreadable);
  assert.throws(() => readPlayChart('<html>Sorry</html>'), ChartUnreadable);
  assert.throws(() => readPlayChart(`)]}'\n\n20\n[["wrb.fr","vyAe2",null,null,null,[3],"generic"]]\n`), ChartUnreadable, 'an error answer');
});

test("Google Play's request names the kind, the category and the country", () => {
  const request = playChartRequest({ country: 'PK', category: 'GAME_BOARD', kind: 'grossing' });
  const url = new URL(request.url);
  assert.equal(url.origin + url.pathname, 'https://play.google.com/_/PlayStoreUi/data/batchexecute');
  assert.equal(url.searchParams.get('rpcids'), 'vyAe2');
  assert.equal(url.searchParams.get('gl'), 'PK');
  assert.equal(url.searchParams.get('hl'), 'en-PK');
  const freq = JSON.parse(new URLSearchParams(request.body).get('f.req')!);
  const inner = JSON.parse(freq[0][0][1]);
  assert.deepEqual(inner[0][2], [2, 'topgrossing', 'GAME_BOARD']);
  // Asked for 200 on 2026-12-05, Google Play sent 200 different apps; asked for 500, still 200.
  assert.deepEqual(inner[0][1][0], [8, [20, 200]]);
});

test('a Google Play category comes from the English name its page shows, and an unclear name gives none', () => {
  assert.equal(playCategoryFromName('Board'), 'GAME_BOARD');
  assert.equal(playCategoryFromName('Music & Audio'), 'MUSIC_AND_AUDIO');
  assert.equal(playCategoryFromName('Music'), 'GAME_MUSIC');
  assert.equal(playCategoryFromName('Educational'), 'GAME_EDUCATIONAL');
  assert.equal(playCategoryFromName('Education'), 'EDUCATION');
  assert.equal(playCategoryFromName('Sports'), null, 'an app category and a game genre share it');
  assert.equal(playCategoryFromName('Sports', true), 'GAME_SPORTS');
  assert.equal(playCategoryFromName('Sports', false), 'SPORTS');
  assert.equal(playCategoryFromName('Brettspiele'), null, 'a page read in German');
  assert.equal(playCategoryFromName(''), null);
});

// --- keys and titles ---------------------------------------------------------------------

test('a chart key holds no colon and reads back, and a key of an unknown chart reads as none', () => {
  const ref = { store: 'playstore' as const, country: 'de', category: 'GAME_BOARD', kind: 'free' as const };
  const key = chartKey(ref);
  assert.equal(key, 'playstore|DE|GAME_BOARD|free');
  assert.ok(!key.includes(':'));
  assert.deepEqual(parseChartKey(key), { ...ref, country: 'DE' });
  assert.equal(parseChartKey('playstore|DE|6014|free'), null, 'an App Store genre in a Google Play key');
  assert.equal(parseChartKey('appstore|USA|all|free'), null);
  assert.equal(parseChartKey('appstore|US|all|top'), null);
});

test('chart titles read like the stores word them', () => {
  assert.equal(chartTitle({ store: 'appstore', category: APP_STORE_ALL, kind: 'free' }), 'Top free apps');
  assert.equal(chartTitle({ store: 'playstore', category: 'GAME', kind: 'paid' }), 'Top paid games');
  assert.equal(chartTitle({ store: 'appstore', category: '7004', kind: 'grossing' }), 'Top grossing board games');
  assert.equal(chartTitle({ store: 'playstore', category: 'FINANCE', kind: 'free' }), 'Top free in Finance');
});

test('every Google Play category id is listed once', () => {
  const ids = PLAY_CATEGORIES.map((category) => category.id);
  assert.equal(new Set(ids).size, ids.length);
});

// --- the user's own charts ---------------------------------------------------------------

test("an App Store game's own charts: its game genre and All games, free and grossing", () => {
  const facts = readChartFacts({ resultCount: 1, results: [{ primaryGenreId: 6014, genreIds: ['6014', '7004', '6016'], price: 0 }] });
  assert.deepEqual(facts, { primaryGenreId: '6014', genreIds: ['6014', '7004', '6016'], price: 0 });
  assert.deepEqual(
    appStoreOwnCharts(facts!, 'pk').map(chartKey),
    ['appstore|PK|7004|free', 'appstore|PK|7004|grossing', 'appstore|PK|6014|free', 'appstore|PK|6014|grossing']
  );
});

test("a paid App Store app's own charts: its category and All apps, paid and grossing", () => {
  assert.deepEqual(
    appStoreOwnCharts({ primaryGenreId: '6015', genreIds: ['6015'], price: 2.99 }, 'US').map(chartKey),
    ['appstore|US|6015|paid', 'appstore|US|6015|grossing', 'appstore|US|all|paid', 'appstore|US|all|grossing']
  );
});

test('a game with no game genre Growth knows still has the All games charts, and a lookup with no app has none', () => {
  assert.deepEqual(
    appStoreOwnCharts({ primaryGenreId: '6014', genreIds: ['6014', '7007'], price: 0 }, 'US').map(chartKey),
    ['appstore|US|6014|free', 'appstore|US|6014|grossing']
  );
  assert.equal(readChartFacts({ resultCount: 0, results: [] }), null);
  // An answer of another shape is refused, not taken for an app not sold there (eighth audit).
  assert.throws(() => readChartFacts({ errorMessage: 'Invalid value(s) for key(s): [country]' }), { name: 'AppleAnswerUnreadable' });
  // The app Apple sent, without its genre: a row Growth can't read, never an
  // app not sold in the country (the eighth audit's review).
  assert.throws(() => readChartFacts({ resultCount: 1, results: [{ trackId: 6797975644, genreIds: ['6014'], price: 0 }] }), { name: 'AppleAnswerUnreadable' });
  assert.throws(() => readChartFacts({ resultCount: 1, results: ['not a row'] }), { name: 'AppleAnswerUnreadable' });
});

test("a Google Play app's own charts, and none for a category Growth does not know", () => {
  assert.deepEqual(
    playOwnCharts('GAME_BOARD', 'us', null).map(chartKey),
    ['playstore|US|GAME_BOARD|free', 'playstore|US|GAME_BOARD|grossing', 'playstore|US|GAME|free', 'playstore|US|GAME|grossing']
  );
  assert.deepEqual(
    playOwnCharts('FINANCE', 'DE', 4.99).map(chartKey),
    ['playstore|DE|FINANCE|paid', 'playstore|DE|FINANCE|grossing', 'playstore|DE|APPLICATION|paid', 'playstore|DE|APPLICATION|grossing']
  );
  assert.deepEqual(playOwnCharts('GAME_DICE', 'US', 0), []);
});

// --- moves -------------------------------------------------------------------------------

test('moves since the capture before: up, down, the same, and in for an app it did not list', () => {
  const before = capture(['a', 'b', 'c', 'd'], '2026-12-03', 1);
  const now = capture(['b', 'a', 'e', 'c'], '2026-12-04', 2);
  const moves = chartMoves(now, before);
  assert.deepEqual(moves.get('b'), { kind: 'up', places: 1 });
  assert.deepEqual(moves.get('a'), { kind: 'down', places: 1 });
  assert.deepEqual(moves.get('e'), { kind: 'entered', places: 0 });
  assert.deepEqual(moves.get('c'), { kind: 'down', places: 1 });
  assert.deepEqual(droppedOut(now, before), [{ entry: entry('d'), was: 4 }]);
  assert.deepEqual(moveCounts(now, before), { up: 1, down: 2, entered: 1, dropped: 1 });
  assert.equal(rankIn(now, 'e'), 3);
  assert.equal(rankIn(now, 'd'), null);
});

test('with no capture before, nothing moved and nothing came in', () => {
  const now = capture(['a', 'b'], '2026-12-04', 2);
  assert.deepEqual([...chartMoves(now, null).values()], [
    { kind: 'unknown', places: 0 },
    { kind: 'unknown', places: 0 },
  ]);
  assert.deepEqual(droppedOut(now, null), []);
});

// --- what the pass keeps -----------------------------------------------------------------

test('a capture from a later day moves the latest one to previous; one from the same day replaces only the latest', () => {
  const monday = capture(['a'], '2026-12-01', 100);
  const tuesday = capture(['b'], '2026-12-02', 200);
  const tuesdayAgain = capture(['c'], '2026-12-02', 300);
  const first = nextCaptures({ latest: null, previous: null }, monday);
  assert.deepEqual(first, { latest: monday, previous: null });
  const second = nextCaptures(first, tuesday);
  assert.deepEqual(second, { latest: tuesday, previous: monday });
  const third = nextCaptures(second, tuesdayAgain);
  assert.deepEqual(third, { latest: tuesdayAgain, previous: monday }, 'moves still compare with another day');
});

test('an answer older than the capture kept changes nothing', () => {
  const kept = { latest: capture(['b'], '2026-12-02', 300), previous: capture(['a'], '2026-12-01', 100) };
  assert.equal(nextCaptures(kept, capture(['z'], '2026-12-02', 250)), kept);
});

test('a rank book keeps one point a day, the newest capture of the day, null where the chart does not list the app', () => {
  const key = 'appstore|US|all|free';
  let book: RankBook = {};
  book = withRank(book, capture(['x', 'me'], '2026-12-01', 100), 'me');
  book = withRank(book, capture(['me'], '2026-12-02', 200), 'me');
  book = withRank(book, capture(['x', 'y', 'me'], '2026-12-02', 300), 'me');
  assert.deepEqual(book[key], [
    { date: '2026-12-01', rank: 2, at: 100, size: 100 },
    { date: '2026-12-02', rank: 3, at: 300, size: 100 },
  ]);
  // A slower answer for the same day loses to the newer one.
  assert.equal(withRank(book, capture(['me'], '2026-12-02', 250), 'me'), book);
  book = withRank(book, capture(['x'], '2026-12-03', 400), 'me');
  assert.deepEqual(book[key].at(-1), { date: '2026-12-03', rank: null, at: 400, size: 100 });
});

test('a Google Play chart asks for 200 apps, and a capture of 100 from before does not make places past 100 new', () => {
  assert.deepEqual(CHART_SIZES, { appstore: 100, playstore: 200 });
  const key = 'playstore|US|GAME_BOARD|free';
  const ids = Array.from({ length: 200 }, (_, index) => `app${index + 1}`);
  // Yesterday's capture was made when every chart asked for 100, so it has no size.
  const before = capture(ids.slice(0, 100), '2026-12-04', 1, key);
  assert.equal(askedFor(before), 100);
  // Today's asks for 200: "fresh" made the top 100, app100 went out of the 200, and app101 to app200 were past yesterday's reach.
  const now: ChartCapture = { ...capture([...ids.slice(0, 99), 'fresh', ...ids.slice(100)], '2026-12-05', 2, key), size: 200 };
  const moves = chartMoves(now, before);
  assert.deepEqual(moves.get('app5'), { kind: 'same', places: 0 });
  assert.deepEqual(moves.get('fresh'), { kind: 'entered', places: 0 });
  assert.deepEqual(moves.get('app150'), { kind: 'unknown', places: 0 }, 'a capture of 100 could not have listed it');
  assert.deepEqual(moveCounts(now, before), { up: 0, down: 0, entered: 1, dropped: 1 });
  // Between two captures of 200, place 150 is in reach.
  const later: ChartCapture = { ...capture([...ids.slice(0, 149), 'late', ...ids.slice(150)], '2026-12-06', 3, key), size: 200 };
  assert.deepEqual(chartMoves(later, now).get('late'), { kind: 'entered', places: 0 });
  // The rank book keeps the size, so a missing place reads "not in the top 200".
  assert.deepEqual(withRank({}, now, 'app150')[key], [{ date: '2026-12-05', rank: 150, at: 2, size: 200 }]);
});

test("the pass owes a chart today's capture once, and leaves out the ones this build cannot read", () => {
  const latest = new Map<string, { date: string; size?: number } | null>([
    ['appstore|US|all|free', { date: '2026-12-04' }],
    ['appstore|US|6014|free', { date: '2026-12-03' }],
    ['appstore|DE|6014|free', null],
    // Today's, but it asked for 50 apps of the 100 the chart has.
    ['appstore|JP|6014|free', { date: '2026-12-04', size: 50 }],
  ]);
  const keys = ['appstore|US|all|free', 'appstore|US|6014|free', 'appstore|DE|6014|free', 'appstore|DE|6014|free', 'appstore|JP|6014|free', 'playstore|US|GAME|free', 'nonsense'];
  const due = chartsDue(keys, latest, '2026-12-04');
  // Node has no Tauri, so Google Play charts are not this build's to read.
  assert.deepEqual(due.map(chartKey), ['appstore|US|6014|free', 'appstore|DE|6014|free', 'appstore|JP|6014|free']);
});

test('a Google Play capture of 100 from before charts went to 200 asked for fewer apps than the chart has now', () => {
  assert.equal(askedForFewer({}, 'playstore'), true);
  assert.equal(askedForFewer({ size: 100 }, 'playstore'), true);
  assert.equal(askedForFewer({ size: 200 }, 'playstore'), false);
  // The App Store's charts still have 100.
  assert.equal(askedForFewer({}, 'appstore'), false);
});

// --- whose charts, and failures ------------------------------------------------------------

const own = (appId: string, charts: string[], store: GrowthStore = 'appstore'): OwnCharts => ({ appId, store, country: 'US', charts, at: 1 });

test("an app that is no longer the user's has no chart captured for it and no place kept", () => {
  const rows = [
    { value: own('6797975644', ['appstore|US|7004|free']) },
    // The app named on Competitors before another one was: its record stays stored.
    { value: own('993090598', ['appstore|US|6014|free']) },
    { value: undefined },
  ];
  const owners = currentOwners(rows, ['6797975644']);
  assert.deepEqual(owners.map((entry) => entry.appId), ['6797975644']);
  assert.deepEqual(owners.flatMap((entry) => entry.charts), ['appstore|US|7004|free'], "the old app's chart is not owed a capture, and is forgotten once idle");
  assert.deepEqual(rankOwnersOf(owners, 'appstore|US|6014|free', 'appstore', true), ['6797975644'], 'a followed chart keeps places for the current apps of its store only');
  assert.deepEqual(rankOwnersOf(owners, 'appstore|US|6014|free', 'appstore', false), []);
  assert.deepEqual(rankOwnersOf(owners, 'appstore|US|7004|free', 'appstore', false), ['6797975644']);
});

test('three failures in a row stop only that store, and the other store is still captured', async (t) => {
  t.mock.method(console, 'error', () => {});
  const ref = (store: GrowthStore, category: string): ChartRef => ({ store, country: 'US', category, kind: 'free' });
  const due = [
    ref('appstore', '6014'),
    ref('playstore', 'GAME_BOARD'),
    ref('appstore', '7004'),
    ref('playstore', 'GAME_CARD'),
    ref('appstore', '7001'),
    ref('appstore', '7002'),
    ref('playstore', 'GAME_PUZZLE'),
  ];
  const tried: string[] = [];
  let playFailed = false;
  const outcome = await captureDue(due, async (item) => {
    tried.push(`${item.store} ${item.category}`);
    if (item.store === 'appstore') throw new Error('Apple did not answer');
    if (!playFailed) {
      playFailed = true;
      throw new Error('Google Play did not answer');
    }
  });
  // A Google Play failure between them does not add to the App Store's count, and a success clears its own.
  assert.deepEqual(tried, ['appstore 6014', 'playstore GAME_BOARD', 'appstore 7004', 'playstore GAME_CARD', 'appstore 7001', 'playstore GAME_PUZZLE']);
  assert.deepEqual(outcome.failed, ['appstore']);
  assert.match(String(outcome.lastError), /Apple did not answer/);
});

test('after a failed pass only the store that failed waits its hour, and a state kept before stores were told apart waits for both', () => {
  const now = 10 * 3_600_000;
  const failed = { trouble: { at: now - 600_000, message: 'Apple did not answer', stores: { appstore: now - 600_000 } } };
  assert.deepEqual([...waitingStores(failed, now)], ['appstore']);
  assert.deepEqual([...waitingStores(failed, now + 3_600_000)], [], 'an hour on, it is tried again');
  assert.deepEqual([...waitingStores({ trouble: { at: now - 600_000, message: 'The stores did not answer' } }, now)].sort(), ['appstore', 'playstore']);
  assert.deepEqual([...waitingStores({}, now)], []);
});

// The pass's storage swapped for a Map, to run its clean-up against a capture
// another window writes at the same moment. Only chartWatch.ts's own import of
// the database is swapped; Node has the Web Locks the windows share.
const STORAGE = `
  const test = () => globalThis.__chartsTest;
  export async function readMeta(key) { return test().meta.get(key); }
  export async function writeMeta(key, value) { test().meta.set(key, value); }
  export async function deleteMeta(keys) { for (const key of keys) test().meta.delete(key); }
  export async function readMetaWithPrefix(prefix) { return test().rows(prefix); }
`;

const chartPass: Promise<typeof import('@/lib/growth/chartWatch')> = (async () => {
  const { build } = createRequire(path.join(process.cwd(), 'package.json'))('esbuild') as { build: typeof Esbuild };
  const outfile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'osg-charts-')), 'chartWatch.mjs');
  const watch = path.join(process.cwd(), 'src', 'lib', 'growth', 'chartWatch.ts');
  await build({
    stdin: { contents: "export * from '@/lib/growth/chartWatch';", resolveDir: process.cwd(), loader: 'ts' },
    absWorkingDir: process.cwd(),
    bundle: true,
    format: 'esm',
    platform: 'node',
    outfile,
    alias: { '@': path.join(process.cwd(), 'src') },
    banner: { js: "import { createRequire as __osgCreateRequire } from 'node:module'; const require = __osgCreateRequire(import.meta.url);" },
    logLevel: 'error',
    plugins: [
      {
        name: 'charts-test-storage',
        setup(builder) {
          builder.onResolve({ filter: /^\.\/db$/ }, ({ importer }) => (importer === watch ? { path: 'db', namespace: 'charts-test' } : undefined));
          builder.onLoad({ filter: /.*/, namespace: 'charts-test' }, () => ({ contents: STORAGE, loader: 'js' }));
        },
      },
    ],
  });
  return import(pathToFileURL(outfile).href);
})();

test('a chart another window captures while the pass forgets idle charts is kept', async () => {
  const { forgetIdleCharts } = await chartPass;
  const now = Date.parse('2026-12-04T12:00:00Z');
  const month = 30 * 86_400_000;
  const key = 'appstore|US|6014|free';
  const idle = 'appstore|US|7001|free';
  const meta = new Map<string, unknown>([
    [`charts:latest:${key}`, capture(['1'], '2026-11-04', now - month, key)],
    [`charts:previous:${key}`, capture(['1'], '2026-11-03', now - month - 86_400_000, key)],
    [`charts:latest:${idle}`, capture(['2'], '2026-11-04', now - month, idle)],
  ]);
  let other: Promise<unknown> | null = null;
  (globalThis as { __chartsTest?: unknown }).__chartsTest = {
    meta,
    async rows(prefix: string) {
      const rows = [...meta].filter(([name]) => name.startsWith(prefix)).map(([name, value]) => ({ key: name, value }));
      // As the rows are read, another window captures the chart under the lock a capture writes under.
      other ??= navigator.locks.request('osg-growth-charts', async () => {
        meta.set(`charts:latest:${key}`, capture(['1'], '2026-12-04', now, key));
      });
      await new Promise((resolve) => setTimeout(resolve, 20));
      return rows;
    },
  };
  await forgetIdleCharts(new Set(), now);
  await other;
  assert.equal((meta.get(`charts:latest:${key}`) as ChartCapture | undefined)?.at, now, 'the new capture is kept');
  assert.equal(meta.has(`charts:latest:${idle}`), false, 'an idle chart nobody captured is forgotten');
});

test("an app's charts are worked out once a day, but \"no category\" is tried again after an hour", () => {
  const noon = Date.parse('2026-12-05T12:00:00Z');
  assert.equal(ownChartsReusable({ at: noon - 5 * 3_600_000 }, noon), true, 'charts from this morning');
  assert.equal(ownChartsReusable({ at: noon - 13 * 3_600_000 }, noon), false, 'charts from yesterday');
  assert.equal(ownChartsReusable({ at: noon - 60_000, reason: 'no-category' }, noon), true, 'a minute ago');
  assert.equal(ownChartsReusable({ at: noon - NO_CATEGORY_RETRY_MS, reason: 'no-category' }, noon), false, 'an hour ago');
  assert.equal(ownChartsReusable({ at: noon - 5 * 3_600_000, reason: 'not-sold' }, noon), true, 'not sold holds for the day');
});
