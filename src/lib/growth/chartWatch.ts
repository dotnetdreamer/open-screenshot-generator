// Charts' storage and checks: the charts the user follows, the newest capture
// of each chart and the one from the day before it, and where the user's apps
// stood in their charts day by day. Everything lives in the growth database's
// meta table under `charts:` keys, in the web build as in the desktop app.
//
// A capture is the chart one request answered (charts.ts). Each chart keeps
// two: `latest`, and `previous`, the newest capture from an earlier UTC day,
// so a move always compares with another day and a second look the same day
// never turns every move to "same".
//
// A rank is kept only for a chart that means something to the app: one of
// its own (its category and the chart over it, free or paid by price, and
// grossing; `ownCharts`) or a chart the user follows in the app's store. A
// chart the user only looks at keeps its captures and no ranks. "Remove the
// data" keeps every `charts:` key (db.ts): no store keeps past chart places.
//
// The daily pass (`runChartPass`, from useChartWatch in the main window) works
// out each app's own charts once a day and captures every chart owed a
// capture today, one request at a time in each store's turn. Three failures in
// a row end it, and the next pass waits an hour. One pass runs in the whole
// browser at a time; a pass that finds another running skips.

import { dayOf } from './dates';
import { deleteMeta, readMeta, readMetaWithPrefix, writeMeta } from './db';
import { throwIfAborted } from './http';
import {
  appStoreOwnCharts,
  askedFor,
  askedForFewer,
  canReadCharts,
  chartKey,
  fetchChart,
  lookupChartFacts,
  parseChartKey,
  playCategoryFromName,
  playOwnCharts,
  rankIn,
  type ChartCapture,
  type ChartRef,
} from './charts';
import { isRivalAppId, type RivalList, type RivalSnapshot, type RivalStorefront } from './rivals';
import { fetchPlayPage } from './playPage';
import { packageOf, storeOf, type GrowthStore } from './stores';
import type { DayString } from './types';

export const chartKeys = {
  follows: 'charts:follows',
  latest: (key: string) => `charts:latest:${key}`,
  previous: (key: string) => `charts:previous:${key}`,
  ranks: (appId: string) => `charts:ranks:${appId}`,
  own: (appId: string) => `charts:own:${appId}`,
  state: 'charts:state',
};

/** Charts the user may follow. Each one is a request a day. */
export const MAX_FOLLOWED_CHARTS = 12;
/** A capture this young is shown as it is rather than asked for again. */
export const CHART_FRESH_MS = 3_600_000;
/** Check now asks again only for a capture older than this. */
const CHECK_AGAIN_MS = 5 * 60_000;
/** Days of ranks kept per chart. */
const RANK_DAYS_KEPT = 400;
/** A chart nobody follows or owns is forgotten this long after its last capture. */
const FORGET_AFTER_MS = 14 * 86_400_000;
/** After a pass that ended on failures, the next one waits this long. */
const RETRY_AFTER_FAILURE_MS = 3_600_000;
const FAILURES_IN_A_ROW = 3;

// --- telling the screens -------------------------------------------------------------

const listeners = new Set<() => void>();

export function onChartsChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function announce(): void {
  listeners.forEach((listener) => listener());
}

function webLocks(): LockManager | null {
  return typeof navigator !== 'undefined' && navigator.locks ? navigator.locks : null;
}

let writes: Promise<unknown> = Promise.resolve();

/** Follows, captures and ranks are changed by the screen and by the pass, maybe in two windows at once: one at a time. */
function withChartLock<T>(task: () => Promise<T>): Promise<T> {
  const locks = webLocks();
  if (locks) return locks.request('osg-growth-charts', () => task());
  const next = writes.then(task, task);
  writes = next.catch(() => undefined);
  return next;
}

// --- follows -------------------------------------------------------------------------

export interface ChartFollow {
  key: string;
  addedAt: number;
}

function cleanFollows(value: unknown): ChartFollow[] {
  if (!Array.isArray(value)) return [];
  return value.filter((entry): entry is ChartFollow => !!entry && typeof entry.key === 'string' && !!parseChartKey(entry.key));
}

export async function readFollows(): Promise<ChartFollow[]> {
  return cleanFollows(await readMeta<ChartFollow[]>(chartKeys.follows));
}

/** Follow a chart. Past MAX_FOLLOWED_CHARTS it refuses, and says so with false. */
export async function followChart(ref: ChartRef): Promise<boolean> {
  const key = chartKey(ref);
  const added = await withChartLock(async () => {
    const follows = await readFollows();
    if (follows.some((entry) => entry.key === key)) return true;
    if (follows.length >= MAX_FOLLOWED_CHARTS) return false;
    await writeMeta(chartKeys.follows, [...follows, { key, addedAt: Date.now() }]);
    return true;
  });
  announce();
  return added;
}

/** Stop following a chart. Its ranks stay, so following it again brings them back. */
export async function unfollowChart(key: string): Promise<void> {
  await withChartLock(async () => {
    const follows = await readFollows();
    await writeMeta(
      chartKeys.follows,
      follows.filter((entry) => entry.key !== key)
    );
  });
  announce();
}

// --- captures ------------------------------------------------------------------------

function cleanCapture(value: ChartCapture | undefined, key: string): ChartCapture | null {
  if (!value || value.key !== key || !Array.isArray(value.entries) || typeof value.at !== 'number') return null;
  return value;
}

export interface StoredChart {
  latest: ChartCapture | null;
  /** The newest capture from a day before the latest one's. */
  previous: ChartCapture | null;
}

export async function readChart(key: string): Promise<StoredChart> {
  const [latest, previous] = await Promise.all([readMeta<ChartCapture>(chartKeys.latest(key)), readMeta<ChartCapture>(chartKeys.previous(key))]);
  return { latest: cleanCapture(latest, key), previous: cleanCapture(previous, key) };
}

/** Where `capture` goes: latest, with the latest before it moved to previous when it is from an earlier day. */
export function nextCaptures(stored: StoredChart, capture: ChartCapture): StoredChart {
  const latest = stored.latest;
  // An answer older than the capture already kept (two windows, a slow request) changes nothing.
  if (latest && latest.at > capture.at) return stored;
  if (latest && latest.date < capture.date) return { latest: capture, previous: latest };
  return { latest: capture, previous: stored.previous };
}

// --- ranks ---------------------------------------------------------------------------

/** One day's place of an app in one chart: null when the chart did not list it. */
export interface RankPoint {
  date: DayString;
  rank: number | null;
  /** When the capture was answered, in ms. */
  at: number;
  /** How many apps the capture asked for, so a null rank reads "not in the top 100" or "200". Absent before Google Play charts went to 200: 100. */
  size?: number;
}

/** An app's places by chart key, each oldest first. */
export type RankBook = Record<string, RankPoint[]>;

export async function readRankBook(appId: string): Promise<RankBook> {
  const value = await readMeta<RankBook>(chartKeys.ranks(appId));
  if (!value || typeof value !== 'object') return {};
  const out: RankBook = {};
  for (const [key, points] of Object.entries(value)) {
    if (parseChartKey(key) && Array.isArray(points)) out[key] = points;
  }
  return out;
}

/**
 * A book with this capture's place for `appId` in it, one point a day: a
 * later capture of the same day replaces the day's point, an earlier one
 * (two windows, a slow answer) changes nothing. At most RANK_DAYS_KEPT days.
 */
export function withRank(book: RankBook, capture: ChartCapture, appId: string): RankBook {
  const points = book[capture.key] ?? [];
  const sameDay = points.find((point) => point.date === capture.date);
  if (sameDay && sameDay.at > capture.at) return book;
  const next = [...points.filter((point) => point.date !== capture.date), { date: capture.date, rank: rankIn(capture, appId), at: capture.at, size: askedFor(capture) }];
  next.sort((a, b) => a.date.localeCompare(b.date));
  return { ...book, [capture.key]: next.slice(-RANK_DAYS_KEPT) };
}

// --- the user's own charts ---------------------------------------------------------------

/** The charts an app of the user's belongs in, worked out once a day. */
export interface OwnCharts {
  appId: string;
  store: GrowthStore;
  /** The country whose charts these are: the app's first country on Competitors or Keywords. */
  country: string;
  /** Chart keys. Empty when `reason` says why. */
  charts: string[];
  reason?: string;
  at: number;
}

export async function readOwnCharts(appId: string): Promise<OwnCharts | null> {
  const value = await readMeta<OwnCharts>(chartKeys.own(appId));
  return value && value.appId === appId && Array.isArray(value.charts) ? value : null;
}

/**
 * The app's country for its own charts: its first country on Competitors,
 * else on Keywords, else the United States. An app named as the user's on
 * Competitors without a Growth app has its lists under no app (`''`).
 */
export async function homeCountryOf(appId: string): Promise<string> {
  const [rivals, keywords, unowned] = await Promise.all([
    readMeta<RivalList>(`rivals:list:${appId}`),
    readMeta<{ countries?: string[] }>(`keywords:list:${appId}`),
    readMeta<RivalList>('rivals:list:'),
  ]);
  const named = unowned?.yourApp?.id === appId;
  const unownedKeywords = named ? await readMeta<{ countries?: string[] }>('keywords:list:') : undefined;
  return rivals?.countries?.[0] ?? keywords?.countries?.[0] ?? (named ? unowned?.countries?.[0] ?? unownedKeywords?.countries?.[0] : undefined) ?? 'US';
}

/** The category id a Google Play app's page names, when the page was read in a way that says it. Exported for tests. */
export function playCategoryOf(storefront: RivalStorefront | null | undefined): string | null {
  if (!storefront) return null;
  // The page names its category id beside the name (playPage.ts), the same in
  // every language; a storefront read before Growth kept the id has only the
  // name, which is matched in English.
  if (storefront.genreId) return storefront.genreId;
  return playCategoryFromName(storefront.genre);
}

/**
 * Work out the app's own charts now: a lookup for an App Store app; for a
 * Google Play app, the category its page names, from the Competitors snapshot
 * or else from its page read now. Competitors keeps a page only once the app
 * is named there, and the Google Play refresh keeps only the page's stars, so
 * a fresh app would otherwise never get its charts. A page that can't be read
 * throws, so the failure is not kept for the day.
 */
export async function findOwnCharts(appId: string, options: { signal?: AbortSignal; now?: number } = {}): Promise<OwnCharts> {
  const store = storeOf(appId);
  const country = await homeCountryOf(appId);
  const at = options.now ?? Date.now();
  if (store === 'appstore') {
    const facts = await lookupChartFacts(appId, country, options.signal);
    if (!facts) return { appId, store, country, charts: [], reason: 'not-sold', at };
    return { appId, store, country, charts: appStoreOwnCharts(facts, country).map(chartKey), at };
  }
  const snapshot = await readMeta<RivalSnapshot>(`rivals:app:${appId}`);
  let storefront = snapshot?.countries?.[country] ?? Object.values(snapshot?.countries ?? {}).find((entry) => !!entry) ?? null;
  const packageName = packageOf(appId);
  if (!playCategoryOf(storefront) && packageName) {
    const page = await fetchPlayPage(packageName, country, { signal: options.signal });
    if (!page) return { appId, store, country, charts: [], reason: 'not-sold', at };
    storefront = page.storefront;
  }
  const category = playCategoryOf(storefront);
  if (!category) return { appId, store, country, charts: [], reason: 'no-category', at };
  return { appId, store, country, charts: playOwnCharts(category, country, storefront?.price ?? null).map(chartKey), at };
}

const finding = new Map<string, Promise<OwnCharts | null>>();

/** How long "no category" is kept before the app's charts are worked out again. */
export const NO_CATEGORY_RETRY_MS = 3_600_000;

/**
 * Whether stored charts can be shown again rather than worked out: those from
 * today, except "no category", which is tried again after an hour, since the
 * app's page or Competitors may name the category by then.
 */
export function ownChartsReusable(known: Pick<OwnCharts, 'at' | 'reason'>, now = Date.now()): boolean {
  if (dayOf(new Date(known.at)) !== dayOf(new Date(now))) return false;
  return known.reason !== 'no-category' || now - known.at < NO_CATEGORY_RETRY_MS;
}

/**
 * The app's own charts for the screen: the stored ones from today, else
 * worked out now and stored, so the screen need not wait for the daily pass.
 * Null when this build cannot work them out (a Google Play app on the web).
 * Every screen that asks shares one read, so no single screen can stop it: a
 * screen that goes away (React mounts twice in development) would otherwise
 * fail the read for the screen that stays.
 */
export function ensureOwnCharts(appId: string): Promise<OwnCharts | null> {
  const running = finding.get(appId);
  if (running) return running;
  const work = (async () => {
    const known = await readOwnCharts(appId);
    if (known && ownChartsReusable(known)) return known;
    if (!canReadCharts(storeOf(appId))) return known;
    const found = await findOwnCharts(appId);
    await writeMeta(chartKeys.own(appId), found);
    announce();
    return found;
  })().finally(() => finding.delete(appId));
  finding.set(appId, work);
  return work;
}

/**
 * The user's apps whose charts the pass follows: every app Growth has
 * refreshed at least once (it has a `sync:last:` row, as the monitor asks),
 * and the app named as the user's on Competitors when Growth has no key.
 */
export async function ownChartApps(): Promise<string[]> {
  const [synced, unowned] = await Promise.all([readMetaWithPrefix<number>('sync:last:'), readMeta<RivalList>('rivals:list:')]);
  const ids = synced.map((row) => row.key.slice('sync:last:'.length)).filter(isRivalAppId);
  const named = unowned?.yourApp?.id;
  if (isRivalAppId(named)) ids.push(named);
  return Array.from(new Set(ids));
}

/**
 * The own-chart records that count now: those of the apps ownChartApps names.
 * A record stays stored after its app stops being the user's (another app named
 * on Competitors, Remove the data), and must not keep its charts captured.
 */
export function currentOwners(rows: Array<{ value: OwnCharts | undefined }>, current: string[]): OwnCharts[] {
  const wanted = new Set(current);
  return rows
    .map((row) => row.value)
    .filter((own): own is OwnCharts => !!own && typeof own.appId === 'string' && Array.isArray(own.charts) && wanted.has(own.appId));
}

/** The apps a capture of `key` keeps a place for: those whose own chart it is, and every app of its store when the chart is followed. */
export function rankOwnersOf(owners: OwnCharts[], key: string, store: GrowthStore, followed: boolean): string[] {
  return owners.filter((own) => own.charts.includes(key) || (followed && own.store === store)).map((own) => own.appId);
}

/**
 * Capture every chart due, oldest first as given, counting failures in a row
 * per store: three in a row stop that store's charts for this pass, and the
 * other store's charts are still captured. Answers with the stores that
 * stopped and the last error. Exported for tests.
 */
export async function captureDue(
  due: ChartRef[],
  capture: (ref: ChartRef) => Promise<unknown>,
  options: { signal?: AbortSignal } = {}
): Promise<{ failed: GrowthStore[]; lastError: unknown }> {
  const inARow: Record<GrowthStore, number> = { appstore: 0, playstore: 0 };
  let lastError: unknown = null;
  for (const ref of due) {
    if (options.signal?.aborted) break;
    if (inARow[ref.store] >= FAILURES_IN_A_ROW) continue;
    try {
      await capture(ref);
      inARow[ref.store] = 0;
    } catch (error) {
      if (isAbort(error, options.signal)) throw error;
      console.error(`Capturing the chart ${chartKey(ref)} failed`, error);
      lastError = error;
      inARow[ref.store] += 1;
    }
  }
  return { failed: (Object.keys(inARow) as GrowthStore[]).filter((store) => inARow[store] >= FAILURES_IN_A_ROW), lastError };
}

/** The stores whose charts wait after a failed pass: each for an hour after it failed. A state kept before stores were told apart waits for both. */
export function waitingStores(state: ChartPassState, now: number): Set<GrowthStore> {
  const out = new Set<GrowthStore>();
  const failedAt = state.trouble?.stores ?? (state.trouble ? { appstore: state.trouble.at, playstore: state.trouble.at } : {});
  for (const [store, at] of Object.entries(failedAt) as Array<[GrowthStore, number]>) {
    if (typeof at === 'number' && now - at < RETRY_AFTER_FAILURE_MS) out.add(store);
  }
  return out;
}

// --- capturing -----------------------------------------------------------------------

/**
 * Capture one chart and keep it, with the place in it of every app of the
 * user's that it means something to (see the header). Answers with the
 * stored chart after the write.
 */
export async function captureChart(ref: ChartRef, options: { signal?: AbortSignal; now?: number } = {}): Promise<StoredChart> {
  const capture = await fetchChart(ref, options);
  // A chart that lands after a Stop is not kept.
  throwIfAborted(options.signal);
  const key = capture.key;
  const result = await withChartLock(async () => {
    const stored = await readChart(key);
    const next = nextCaptures(stored, capture);
    if (next.latest !== stored.latest) await writeMeta(chartKeys.latest(key), next.latest);
    if (next.previous && next.previous !== stored.previous) await writeMeta(chartKeys.previous(key), next.previous);
    const followed = (await readFollows()).some((entry) => entry.key === key);
    const owners = currentOwners(await readMetaWithPrefix<OwnCharts>('charts:own:'), await ownChartApps());
    const apps = rankOwnersOf(owners, key, ref.store, followed);
    for (const appId of apps) {
      const book = await readRankBook(appId);
      const updated = withRank(book, capture, appId);
      if (updated !== book) await writeMeta(chartKeys.ranks(appId), updated);
    }
    return next;
  });
  announce();
  return result;
}

/**
 * A chart for the screen: the stored one when it is under an hour old, a new
 * capture otherwise. `again` (Check now) asks once more unless the stored one
 * is a few minutes old. A capture that asked for fewer apps than the chart
 * has now is captured again whatever its age.
 */
export async function chartForScreen(ref: ChartRef, options: { signal?: AbortSignal; again?: boolean } = {}): Promise<StoredChart> {
  const stored = await readChart(chartKey(ref));
  const age = stored.latest && !askedForFewer(stored.latest, ref.store) ? Date.now() - stored.latest.at : Infinity;
  if (age < (options.again ? CHECK_AGAIN_MS : CHART_FRESH_MS)) return stored;
  return captureChart(ref, options);
}

// --- the daily pass ------------------------------------------------------------------

/** What the last pass left, for the screen to say. */
export interface ChartPassState {
  checkedAt?: number;
  /**
   * A pass that ended on failures: when, in the store's words, and when each
   * store that stopped failed, so only that store's charts wait.
   */
  trouble?: { at: number; message: string; stores?: Partial<Record<GrowthStore, number>> };
}

export async function readChartPassState(): Promise<ChartPassState> {
  return (await readMeta<ChartPassState>(chartKeys.state)) ?? {};
}

/**
 * The charts the pass owes a capture: every own and followed chart that this
 * build can read with no capture from `day` yet, or one that asked for fewer
 * apps than the chart has now.
 */
export function chartsDue(keys: string[], latest: Map<string, Pick<ChartCapture, 'date' | 'size'> | null>, day: DayString): ChartRef[] {
  const out: ChartRef[] = [];
  for (const key of Array.from(new Set(keys))) {
    const ref = parseChartKey(key);
    if (!ref || !canReadCharts(ref.store)) continue;
    const capture = latest.get(key) ?? null;
    if (!capture || capture.date < day || askedForFewer(capture, ref.store)) out.push(ref);
  }
  return out;
}

function isAbort(error: unknown, signal?: AbortSignal): boolean {
  return (error as Error)?.name === 'AbortError' || !!signal?.aborted;
}

/** Charts kept for no reason any more: not followed, not anybody's own, and last captured two weeks ago. Exported for tests. */
export async function forgetIdleCharts(keep: Set<string>, now: number): Promise<void> {
  // Read and deleted under the lock a capture writes under, so a chart another
  // window captures this moment is never deleted from under it.
  await withChartLock(async () => {
    const latest = await readMetaWithPrefix<ChartCapture>('charts:latest:');
    const gone = latest
      .filter((row) => {
        const key = row.key.slice('charts:latest:'.length);
        return !keep.has(key) && (typeof row.value?.at !== 'number' || now - row.value.at > FORGET_AFTER_MS);
      })
      .flatMap((row) => {
        const key = row.key.slice('charts:latest:'.length);
        return [chartKeys.latest(key), chartKeys.previous(key)];
      });
    if (gone.length > 0) await deleteMeta(gone);
  });
}

/** One pass: every app's own charts worked out once a day, then every chart owed today's capture. */
export async function runChartPass(options: { signal?: AbortSignal; now?: number } = {}): Promise<void> {
  const locks = webLocks();
  const task = () => passNow(options);
  if (!locks) return task();
  await locks.request('osg-growth-chart-pass', { ifAvailable: true }, (lock) => (lock ? task() : Promise.resolve()));
}

async function passNow(options: { signal?: AbortSignal; now?: number }): Promise<void> {
  const now = options.now ?? Date.now();
  const state = await readChartPassState();
  const waiting = waitingStores(state, now);
  if (waiting.size === 2) return;
  const day = dayOf(new Date(now));
  const current = await ownChartApps();

  // Each app's own charts, once a day.
  for (const appId of current) {
    if (options.signal?.aborted) return;
    const known = await readOwnCharts(appId);
    if (known && ownChartsReusable(known, now)) continue;
    if (storeOf(appId) === 'playstore' && !canReadCharts('playstore')) continue;
    try {
      await writeMeta(chartKeys.own(appId), await findOwnCharts(appId, { signal: options.signal, now }));
    } catch (error) {
      if (isAbort(error, options.signal)) return;
      console.error(`Working out the charts of ${appId} failed`, error);
    }
  }

  const follows = await readFollows();
  const owners = currentOwners(await readMetaWithPrefix<OwnCharts>('charts:own:'), current);
  const keys = [...follows.map((entry) => entry.key), ...owners.flatMap((own) => own.charts)];
  const latest = new Map<string, ChartCapture | null>();
  for (const key of new Set(keys)) latest.set(key, (await readChart(key)).latest ?? null);
  // A store that failed in the last hour waits; the other one is captured.
  const due = chartsDue(keys, latest, day).filter((ref) => !waiting.has(ref.store));

  let outcome: Awaited<ReturnType<typeof captureDue>>;
  try {
    outcome = await captureDue(due, (ref) => captureChart(ref, { signal: options.signal }), { signal: options.signal });
  } catch (error) {
    if (isAbort(error, options.signal)) return;
    throw error;
  }
  if (options.signal?.aborted) return;
  // Each store that stopped now fails from now; one still waiting keeps the time it failed.
  const stores: Partial<Record<GrowthStore, number>> = {};
  for (const store of waiting) stores[store] = state.trouble?.stores?.[store] ?? state.trouble?.at ?? now;
  for (const store of outcome.failed) stores[store] = now;
  const troubled = Object.keys(stores).length > 0;
  await writeMeta(chartKeys.state, {
    checkedAt: now,
    ...(troubled
      ? {
          trouble: {
            at: outcome.failed.length > 0 ? now : state.trouble?.at ?? now,
            message:
              outcome.failed.length > 0
                ? outcome.lastError instanceof Error
                  ? outcome.lastError.message
                  : 'The stores did not answer'
                : state.trouble?.message ?? 'The stores did not answer',
            stores,
          },
        }
      : {}),
  } satisfies ChartPassState);
  await forgetIdleCharts(new Set(keys), now);
  announce();
}
