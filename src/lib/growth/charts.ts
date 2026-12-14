// Top charts: the apps the App Store (100) or Google Play (200) ranks first in
// one country, category and kind (free, paid, grossing), read from each
// store's public sources, and how apps moved between two captures of the same
// chart.
//
// Measured on 2026-12-04:
//
//   App Store   Apple's RSS feed, itunes.apple.com/<cc>/rss/<kind>/limit=100
//               /genre=<id>/json. It answers any web page (CORS *), so App
//               Store charts work in the web build. It sends 100 apps at most
//               (limit=200 still gave 100). The chart with no genre is the App
//               Store's Apps chart: the US free one had no game among its 100.
//               Every genre in APP_STORE_CATEGORIES answered with apps; 6022
//               Catalogs, 6025 Stickers, 7007 Dice and 7008 Educational
//               answered with none and are left out. The feed is the lookup's
//               server, so it waits its turn with the lookup and the keyword
//               search (lookupTurn).
//   Google Play the request Google Play's own pages make for a chart
//               (batchexecute, rpc vyAe2), with the category as Google Play
//               names it and topselling_free, topselling_paid or topgrossing.
//               It sends no CORS header, so only the desktop app can ask.
//               Every category in PLAY_CATEGORIES answered, most with 100 apps
//               (Comics 87, Libraries & Demo 56; paid board games 17). Asked
//               for 200 on 2026-12-05 it sent 200 different apps, the first
//               100 the same as the 100 chart's in the same order, and asked
//               for 500 it still sent 200; a smaller chart sends what it has
//               (28 paid apps in Germany, 87 grossing games in Pakistan). `gl`
//               picks the country: the free board games of the US and of
//               Pakistan shared 5 of their first 20. The apps sit in the
//               answer at another place than on the search page, so the list
//               is found by its shape (playChartEntries), and an answer
//               without that shape throws ChartUnreadable.
//
// This file holds the parts without storage. chartWatch.ts keeps the charts
// followed, the captures and the user's ranks, and runs the daily pass.

import { bridgeFetch, dropBody } from '@/lib/account/transport';
import { dayOf } from './dates';
import { throwIfAborted } from './http';
import { AppleAnswerUnreadable, appleRows, lookupTurn } from './itunes';
import { canReadGooglePlay, playLanguage, playTurn } from './playPage';
import { playAppId, type GrowthStore } from './stores';
import type { DayString } from './types';

export type ChartKind = 'free' | 'paid' | 'grossing';

export const CHART_KINDS: ChartKind[] = ['free', 'paid', 'grossing'];

export const CHART_KIND_LABELS: Record<ChartKind, string> = { free: 'Free', paid: 'Paid', grossing: 'Grossing' };

/** The apps a capture asks for: all Apple's feed sends, and all Google Play sends. */
export const CHART_SIZES: Record<GrowthStore, number> = { appstore: 100, playstore: 200 };

/** What a capture made before Google Play charts went to 200 asked for. */
const OLD_CHART_SIZE = 100;

/** How many apps a capture asked for: a chart can list fewer, never more. */
export function askedFor(capture: Pick<ChartCapture, 'size'>): number {
  return capture.size ?? OLD_CHART_SIZE;
}

/** A capture that asked for fewer apps than the store's chart has now: a Google Play capture of 100 from before charts went to 200. */
export function askedForFewer(capture: Pick<ChartCapture, 'size'>, store: GrowthStore): boolean {
  return askedFor(capture) < CHART_SIZES[store];
}

/** One store, country, category and kind. */
export interface ChartRef {
  store: GrowthStore;
  /** Two letter code, upper case. */
  country: string;
  /** App Store: a genre id, or `all` for the Apps chart. Google Play: its category id. */
  category: string;
  kind: ChartKind;
}

export interface ChartCategory {
  id: string;
  name: string;
  /** Games and their genres, which the pickers list apart from the apps. */
  games?: boolean;
}

/** The App Store's chart with no genre: its Apps chart, which has no games. */
export const APP_STORE_ALL = 'all';
export const APP_STORE_GAMES = '6014';

/** Every App Store chart that answered with apps on 2026-12-04. */
export const APP_STORE_CATEGORIES: ChartCategory[] = [
  { id: APP_STORE_ALL, name: 'All apps' },
  { id: '6018', name: 'Books' },
  { id: '6000', name: 'Business' },
  { id: '6026', name: 'Developer Tools' },
  { id: '6017', name: 'Education' },
  { id: '6016', name: 'Entertainment' },
  { id: '6015', name: 'Finance' },
  { id: '6023', name: 'Food & Drink' },
  { id: '6027', name: 'Graphics & Design' },
  { id: '6013', name: 'Health & Fitness' },
  { id: '6012', name: 'Lifestyle' },
  { id: '6021', name: 'Magazines & Newspapers' },
  { id: '6020', name: 'Medical' },
  { id: '6011', name: 'Music' },
  { id: '6010', name: 'Navigation' },
  { id: '6009', name: 'News' },
  { id: '6008', name: 'Photo & Video' },
  { id: '6007', name: 'Productivity' },
  { id: '6006', name: 'Reference' },
  { id: '6024', name: 'Shopping' },
  { id: '6005', name: 'Social Networking' },
  { id: '6004', name: 'Sports' },
  { id: '6003', name: 'Travel' },
  { id: '6002', name: 'Utilities' },
  { id: '6001', name: 'Weather' },
  { id: APP_STORE_GAMES, name: 'All games', games: true },
  { id: '7001', name: 'Action games', games: true },
  { id: '7002', name: 'Adventure games', games: true },
  { id: '7004', name: 'Board games', games: true },
  { id: '7005', name: 'Card games', games: true },
  { id: '7006', name: 'Casino games', games: true },
  { id: '7003', name: 'Casual games', games: true },
  { id: '7009', name: 'Family games', games: true },
  { id: '7011', name: 'Music games', games: true },
  { id: '7012', name: 'Puzzle games', games: true },
  { id: '7013', name: 'Racing games', games: true },
  { id: '7014', name: 'Role playing games', games: true },
  { id: '7015', name: 'Simulation games', games: true },
  { id: '7016', name: 'Sports games', games: true },
  { id: '7017', name: 'Strategy games', games: true },
  { id: '7018', name: 'Trivia games', games: true },
  { id: '7019', name: 'Word games', games: true },
];

export const PLAY_ALL_APPS = 'APPLICATION';
export const PLAY_ALL_GAMES = 'GAME';

/** Every Google Play category that answered on 2026-12-04, with the name its pages use in English. */
export const PLAY_CATEGORIES: ChartCategory[] = [
  { id: PLAY_ALL_APPS, name: 'All apps' },
  { id: 'ART_AND_DESIGN', name: 'Art & Design' },
  { id: 'AUTO_AND_VEHICLES', name: 'Auto & Vehicles' },
  { id: 'BEAUTY', name: 'Beauty' },
  { id: 'BOOKS_AND_REFERENCE', name: 'Books & Reference' },
  { id: 'BUSINESS', name: 'Business' },
  { id: 'COMICS', name: 'Comics' },
  { id: 'COMMUNICATION', name: 'Communication' },
  { id: 'DATING', name: 'Dating' },
  { id: 'EDUCATION', name: 'Education' },
  { id: 'ENTERTAINMENT', name: 'Entertainment' },
  { id: 'EVENTS', name: 'Events' },
  { id: 'FINANCE', name: 'Finance' },
  { id: 'FOOD_AND_DRINK', name: 'Food & Drink' },
  { id: 'HEALTH_AND_FITNESS', name: 'Health & Fitness' },
  { id: 'HOUSE_AND_HOME', name: 'House & Home' },
  { id: 'FAMILY', name: 'Kids' },
  { id: 'LIBRARIES_AND_DEMO', name: 'Libraries & Demo' },
  { id: 'LIFESTYLE', name: 'Lifestyle' },
  { id: 'MAPS_AND_NAVIGATION', name: 'Maps & Navigation' },
  { id: 'MEDICAL', name: 'Medical' },
  { id: 'MUSIC_AND_AUDIO', name: 'Music & Audio' },
  { id: 'NEWS_AND_MAGAZINES', name: 'News & Magazines' },
  { id: 'PARENTING', name: 'Parenting' },
  { id: 'PERSONALIZATION', name: 'Personalization' },
  { id: 'PHOTOGRAPHY', name: 'Photography' },
  { id: 'PRODUCTIVITY', name: 'Productivity' },
  { id: 'SHOPPING', name: 'Shopping' },
  { id: 'SOCIAL', name: 'Social' },
  { id: 'SPORTS', name: 'Sports' },
  { id: 'TOOLS', name: 'Tools' },
  { id: 'TRAVEL_AND_LOCAL', name: 'Travel & Local' },
  { id: 'VIDEO_PLAYERS', name: 'Video Players & Editors' },
  { id: 'WATCH_FACE', name: 'Watch faces' },
  { id: 'WEATHER', name: 'Weather' },
  { id: PLAY_ALL_GAMES, name: 'All games', games: true },
  { id: 'GAME_ACTION', name: 'Action games', games: true },
  { id: 'GAME_ADVENTURE', name: 'Adventure games', games: true },
  { id: 'GAME_ARCADE', name: 'Arcade games', games: true },
  { id: 'GAME_BOARD', name: 'Board games', games: true },
  { id: 'GAME_CARD', name: 'Card games', games: true },
  { id: 'GAME_CASINO', name: 'Casino games', games: true },
  { id: 'GAME_CASUAL', name: 'Casual games', games: true },
  { id: 'GAME_EDUCATIONAL', name: 'Educational games', games: true },
  { id: 'GAME_MUSIC', name: 'Music games', games: true },
  { id: 'GAME_PUZZLE', name: 'Puzzle games', games: true },
  { id: 'GAME_RACING', name: 'Racing games', games: true },
  { id: 'GAME_ROLE_PLAYING', name: 'Role playing games', games: true },
  { id: 'GAME_SIMULATION', name: 'Simulation games', games: true },
  { id: 'GAME_SPORTS', name: 'Sports games', games: true },
  { id: 'GAME_STRATEGY', name: 'Strategy games', games: true },
  { id: 'GAME_TRIVIA', name: 'Trivia games', games: true },
  { id: 'GAME_WORD', name: 'Word games', games: true },
];

export function categoriesOf(store: GrowthStore): ChartCategory[] {
  return store === 'playstore' ? PLAY_CATEGORIES : APP_STORE_CATEGORIES;
}

export function categoryName(store: GrowthStore, id: string): string {
  return categoriesOf(store).find((category) => category.id === id)?.name ?? id;
}

/**
 * The chart's name as the stores word theirs: "Top free apps", "Top paid
 * games", "Top grossing board games", "Top free in Finance".
 */
export function chartTitle(ref: Pick<ChartRef, 'store' | 'category' | 'kind'>): string {
  const kind = CHART_KIND_LABELS[ref.kind].toLowerCase();
  if (ref.category === APP_STORE_ALL || ref.category === PLAY_ALL_APPS) return `Top ${kind} apps`;
  if (ref.category === APP_STORE_GAMES || ref.category === PLAY_ALL_GAMES) return `Top ${kind} games`;
  const name = categoryName(ref.store, ref.category);
  return / games$/.test(name) ? `Top ${kind} ${name.toLowerCase()}` : `Top ${kind} in ${name}`;
}

/** Whether this build can read the store's charts: Google Play's need the desktop app. */
export function canReadCharts(store: GrowthStore): boolean {
  return store === 'appstore' || canReadGooglePlay();
}

// --- keys -------------------------------------------------------------------------------

/** A chart's key: never a colon, so a key in a meta key cannot be read as an app id. */
export function chartKey(ref: ChartRef): string {
  return `${ref.store}|${ref.country.toUpperCase()}|${ref.category}|${ref.kind}`;
}

export function parseChartKey(key: string): ChartRef | null {
  const [store, country, category, kind] = key.split('|');
  if (store !== 'appstore' && store !== 'playstore') return null;
  if (!/^[A-Z]{2}$/.test(country ?? '') || !category || !CHART_KINDS.includes(kind as ChartKind)) return null;
  if (!categoriesOf(store).some((entry) => entry.id === category)) return null;
  return { store, country, category, kind: kind as ChartKind };
}

// --- what a capture keeps ----------------------------------------------------------------

/** One app in a chart, as the chart shows it. */
export interface ChartEntry {
  /** App Store digits, or `play:` and a package. */
  id: string;
  name: string;
  developer: string;
  iconUrl: string | null;
  /** As the store prints it: "Free", "$2.99". Empty when the chart does not say. */
  priceLabel: string;
  /** Google Play charts show a rating; Apple's feed does not. */
  rating: number | null;
  genre: string;
}

/** A chart as one request answered, in the store's order. */
export interface ChartCapture {
  key: string;
  /** When the store answered, in ms. */
  at: number;
  /** The UTC day of `at`. */
  date: DayString;
  entries: ChartEntry[];
  /** How many apps were asked for (CHART_SIZES). Absent from captures made when every chart asked for 100. */
  size?: number;
}

/** A chart that came back without its apps where Growth reads them. */
export class ChartUnreadable extends Error {
  constructor(store: GrowthStore) {
    super(
      store === 'playstore'
        ? "Growth couldn't read the Google Play rankings"
        : "Growth couldn't read the App Store rankings"
    );
    this.name = 'ChartUnreadable';
  }
}

// --- the App Store -----------------------------------------------------------------------

const RSS_KIND: Record<ChartKind, string> = {
  free: 'topfreeapplications',
  paid: 'toppaidapplications',
  grossing: 'topgrossingapplications',
};

export function appStoreChartUrl(ref: Pick<ChartRef, 'country' | 'category' | 'kind'>): string {
  const genre = ref.category === APP_STORE_ALL ? '' : `/genre=${encodeURIComponent(ref.category)}`;
  return `https://itunes.apple.com/${ref.country.toLowerCase()}/rss/${RSS_KIND[ref.kind]}/limit=${CHART_SIZES.appstore}${genre}/json`;
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function label(value: unknown): string {
  const text = record(value)?.label;
  return typeof text === 'string' ? text.trim() : '';
}

function attributes(value: unknown): Record<string, unknown> {
  return record(record(value)?.attributes) ?? {};
}

/**
 * The apps of one RSS answer. A feed with no `entry` is a chart with no apps
 * (Apple sends that for a genre nobody ranks in); an answer with no `feed` is
 * not a chart at all.
 */
export function readAppStoreChart(body: unknown): ChartEntry[] {
  const feed = record(record(body)?.feed);
  if (!feed) throw new ChartUnreadable('appstore');
  const raw = feed.entry;
  const rows = Array.isArray(raw) ? raw : raw ? [raw] : [];
  const entries: ChartEntry[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    const id = attributes(record(row)?.id)['im:id'];
    // A place comes from the row's position, so a row Growth can't read, or
    // an app listed twice, makes the chart unreadable. Passed over, it moved
    // every app below it up a place and showed itself as dropped out (the
    // eighth audit's review). On 2026-12-06, 12 live charts (1,199 rows) had
    // a numeric id on every row and no id twice.
    if (typeof id !== 'string' || !/^\d+$/.test(id) || seen.has(id)) throw new ChartUnreadable('appstore');
    seen.add(id);
    const images = record(row)?.['im:image'];
    const icon = Array.isArray(images) ? label(images[images.length - 1]) : '';
    const price = record(record(row)?.['im:price']);
    const amount = Number(attributes(price).amount);
    entries.push({
      id,
      name: label(record(row)?.['im:name']),
      developer: label(record(row)?.['im:artist']),
      iconUrl: icon.startsWith('https://') ? icon : null,
      priceLabel: amount === 0 ? 'Free' : label(price),
      rating: null,
      genre: String(attributes(record(row)?.category).label ?? ''),
    });
  }
  return entries;
}

// --- Google Play -------------------------------------------------------------------------

const PLAY_KIND: Record<ChartKind, string> = {
  free: 'topselling_free',
  paid: 'topselling_paid',
  grossing: 'topgrossing',
};

const PLAY_RPC = 'vyAe2';

/**
 * The fields asked for each app. Copied from what Google Play's own chart
 * request asks for; an answer with fewer of them would still have the ones
 * Growth reads, since those come from the shape check, not from this list.
 */
const PLAY_FIELDS = [96, 108, 72, 100, 27, 183, 222, 8, 57, 169, 110, 11, 184, 16, 1, 139, 152, 194, 165, 68, 163, 211, 9, 71, 31, 195, 12, 64, 151, 150, 148, 113, 104, 55, 56, 145, 32, 34, 10, 122];

export function playChartRequest(ref: Pick<ChartRef, 'country' | 'category' | 'kind'>): { url: string; body: string } {
  const params = new URLSearchParams({
    rpcids: PLAY_RPC,
    'source-path': '/store/apps',
    hl: playLanguage(ref.country),
    gl: ref.country.toUpperCase(),
    authuser: '0',
    'soc-app': '121',
    'soc-platform': '1',
    'soc-device': '1',
    rt: 'c',
  });
  const inner = [[null, [[8, [20, CHART_SIZES.playstore]], true, null, PLAY_FIELDS], [2, PLAY_KIND[ref.kind], ref.category]]];
  const request = [[[PLAY_RPC, JSON.stringify(inner), null, 'generic']]];
  return {
    url: `https://play.google.com/_/PlayStoreUi/data/batchexecute?${params.toString()}`,
    body: new URLSearchParams({ 'f.req': JSON.stringify(request) }).toString(),
  };
}

const PACKAGE = /^[A-Za-z]\w*(\.\w+)+$/;

function at(value: unknown, path: number[]): unknown {
  let current = value;
  for (const index of path) {
    if (!Array.isArray(current)) return undefined;
    current = current[index];
  }
  return current;
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function numberOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** An app in a Google Play list: `[[package, 7], [_, _, _, [_, _, icon]], screenshots, name, ...]`. */
function isPlayApp(value: unknown): value is unknown[] {
  return Array.isArray(value) && PACKAGE.test(text(at(value, [0, 0]))) && typeof at(value, [3]) === 'string';
}

/** A list of apps: every item `[app]`. The longest one in the answer is the chart. */
function isPlayList(value: unknown): value is unknown[][] {
  return Array.isArray(value) && value.length > 0 && value.every((item) => Array.isArray(item) && isPlayApp(item[0]));
}

function findPlayList(value: unknown, depth: number): unknown[][] | null {
  if (!Array.isArray(value) || depth > 12) return null;
  if (isPlayList(value)) return value;
  let best: unknown[][] | null = null;
  for (const item of value) {
    const found = findPlayList(item, depth + 1);
    if (found && (!best || found.length > best.length)) best = found;
  }
  return best;
}

/** The answer's payload for our request: batchexecute sends `)]}'`, then chunks, one JSON array a line. */
function playPayload(answer: string): unknown {
  for (const line of answer.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('[[')) continue;
    let chunk: unknown;
    try {
      chunk = JSON.parse(trimmed);
    } catch {
      continue;
    }
    if (!Array.isArray(chunk)) continue;
    for (const item of chunk) {
      if (Array.isArray(item) && item[0] === 'wrb.fr' && item[1] === PLAY_RPC && typeof item[2] === 'string') {
        try {
          return JSON.parse(item[2]);
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

/** "$0.99" when the app costs something, "Free" when it is free, empty when the answer does not say. */
function playPrice(app: unknown[]): string {
  const micros = numberOrNull(at(app, [8, 1, 0, 0]));
  const printed = text(at(app, [8, 1, 0, 2])).trim();
  if (printed) return printed;
  return micros === 0 ? 'Free' : '';
}

/** The apps of a Google Play chart answer, in its order. Throws ChartUnreadable when no list of apps is in it. */
export function readPlayChart(answer: string): ChartEntry[] {
  const payload = playPayload(answer);
  const list = payload ? findPlayList(payload, 0) : null;
  if (!list) throw new ChartUnreadable('playstore');
  const entries: ChartEntry[] = [];
  const seen = new Set<string>();
  for (const item of list) {
    const app = item[0] as unknown[];
    const packageName = text(at(app, [0, 0]));
    if (seen.has(packageName)) continue;
    seen.add(packageName);
    const icon = text(at(app, [1, 3, 2]));
    entries.push({
      id: playAppId(packageName),
      name: text(at(app, [3])),
      developer: text(at(app, [14])),
      iconUrl: icon.startsWith('https://') ? icon : null,
      priceLabel: playPrice(app),
      rating: numberOrNull(at(app, [4, 1])),
      genre: text(at(app, [5])),
    });
  }
  return entries;
}

// --- fetching ----------------------------------------------------------------------------

/**
 * One chart as the store ranks it now, after this window's turn at the
 * store's servers: the lookup's turn for Apple's feed, Google Play's own for
 * Google's. Throws ChartUnreadable when the answer has no apps where Growth
 * reads them.
 */
export async function fetchChart(ref: ChartRef, options: { signal?: AbortSignal; now?: number } = {}): Promise<ChartCapture> {
  throwIfAborted(options.signal);
  const doFetch = await bridgeFetch();
  let entries: ChartEntry[];
  if (ref.store === 'appstore') {
    await lookupTurn(options.signal);
    // no-store: the browser would keep Apple's copy for the day its Cache-Control allows.
    // The signal goes in, so Stop cancels the request and lets go of an answer half read.
    const response = await doFetch(appStoreChartUrl(ref), { method: 'GET', cache: 'no-store', signal: options.signal });
    throwIfAborted(options.signal);
    if (!response.ok) {
      dropBody(response);
      throw new Error(`The App Store could not load this chart (HTTP ${response.status})`);
    }
    let body: unknown;
    try {
      // Apple sends it as text/javascript.
      body = JSON.parse(await response.text());
    } catch {
      throw new ChartUnreadable('appstore');
    }
    entries = readAppStoreChart(body);
  } else {
    if (!canReadGooglePlay()) throw new Error('Google Play charts need the desktop app');
    await playTurn(options.signal);
    const request = playChartRequest(ref);
    const response = await doFetch(request.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
      body: request.body,
      signal: options.signal,
    });
    throwIfAborted(options.signal);
    if (!response.ok) {
      dropBody(response);
      throw new Error(`Google Play could not load this chart (HTTP ${response.status})`);
    }
    entries = readPlayChart(await response.text());
  }
  const at = options.now ?? Date.now();
  return { key: chartKey(ref), at, date: dayOf(new Date(at)), entries, size: CHART_SIZES[ref.store] };
}

// --- the user's own app ------------------------------------------------------------------

/** What Apple's lookup says about an app's place in the charts: its genres and whether it is free. */
export interface AppStoreChartFacts {
  primaryGenreId: string;
  genreIds: string[];
  /** Null when the lookup gives no price. */
  price: number | null;
}

export function readChartFacts(body: unknown): AppStoreChartFacts | null {
  // An answer of another shape is refused, not taken for an app not sold there (appleRows).
  const rows = appleRows(body, 'lookup');
  if (rows.length === 0) return null;
  // The row Apple sent is the app, sold there. One without its genre is a
  // row Growth can't read, never an app not sold (the eighth audit's review).
  const row = record(rows[0]);
  const primary = row?.primaryGenreId;
  if (!row || primary === undefined || primary === null || primary === '') throw new AppleAnswerUnreadable('lookup');
  const genres = Array.isArray(row.genreIds) ? row.genreIds.map(String) : [];
  const price = typeof row.price === 'number' && Number.isFinite(row.price) ? row.price : null;
  return { primaryGenreId: String(primary), genreIds: genres, price };
}

/** The app's genres in `country`, from Apple's lookup in its turn. Null when the app is not sold there. */
export async function lookupChartFacts(appId: string, country: string, signal?: AbortSignal): Promise<AppStoreChartFacts | null> {
  throwIfAborted(signal);
  await lookupTurn(signal);
  const doFetch = await bridgeFetch();
  const url = `https://itunes.apple.com/lookup?id=${encodeURIComponent(appId)}&country=${country.toLowerCase()}&entity=software`;
  const response = await doFetch(url, { method: 'GET', cache: 'no-store', signal });
  throwIfAborted(signal);
  if (!response.ok) {
    dropBody(response);
    throw new Error(`The App Store could not load your app details (HTTP ${response.status})`);
  }
  return readChartFacts(JSON.parse(await response.text()));
}

/**
 * The charts an App Store app belongs in: its genre (a game's own genre,
 * Board for a board game, else its category) and the chart over it (All
 * games for a game, All apps otherwise), each in the free or paid chart its
 * price puts it in, and in the grossing one, which counts every app.
 */
export function appStoreOwnCharts(facts: AppStoreChartFacts, country: string): ChartRef[] {
  const known = new Set(APP_STORE_CATEGORIES.map((category) => category.id));
  const game = facts.primaryGenreId === APP_STORE_GAMES;
  const genre = game ? facts.genreIds.find((id) => id.startsWith('7') && known.has(id)) ?? APP_STORE_GAMES : facts.primaryGenreId;
  const over = game ? APP_STORE_GAMES : APP_STORE_ALL;
  const categories = Array.from(new Set([genre, over].filter((id) => known.has(id))));
  return ownChartRefs('appstore', country, categories, facts.price);
}

/**
 * The charts a Google Play app belongs in, from its category id
 * ("GAME_BOARD"): that chart and All games or All apps over it, free or paid
 * by price, and grossing.
 */
export function playOwnCharts(categoryId: string, country: string, price: number | null): ChartRef[] {
  if (!PLAY_CATEGORIES.some((category) => category.id === categoryId)) return [];
  const over = categoryId.startsWith('GAME') ? PLAY_ALL_GAMES : PLAY_ALL_APPS;
  return ownChartRefs('playstore', country, Array.from(new Set([categoryId, over])), price);
}

function ownChartRefs(store: GrowthStore, country: string, categories: string[], price: number | null): ChartRef[] {
  const sold: ChartKind = price !== null && price > 0 ? 'paid' : 'free';
  return categories.flatMap((category) => [
    { store, country: country.toUpperCase(), category, kind: sold },
    { store, country: country.toUpperCase(), category, kind: 'grossing' as ChartKind },
  ]);
}

/**
 * A Google Play category id from the name its page shows in English: the page
 * says "Board" for GAME_BOARD. Null for a name an app category and a game
 * genre share ("Sports") unless `games` says which side the app is on, and
 * null for a name in another language: a wrong guess would follow the wrong
 * chart every day.
 */
export function playCategoryFromName(name: string, games?: boolean): string | null {
  const wanted = name.trim().toLowerCase();
  if (!wanted) return null;
  const matches = PLAY_CATEGORIES.filter((category) => {
    if (category.id === PLAY_ALL_APPS || category.id === PLAY_ALL_GAMES) return false;
    const full = category.name.toLowerCase();
    return full === wanted || (category.games && full.replace(/ games$/, '') === wanted);
  });
  const pick = games === undefined ? matches : matches.filter((category) => !!category.games === games);
  return pick.length === 1 ? pick[0].id : null;
}

// --- reading two captures ----------------------------------------------------------------

/** Where an app is in a capture: 1 is first. Null when the chart does not list it. */
export function rankIn(capture: Pick<ChartCapture, 'entries'> | null | undefined, appId: string): number | null {
  if (!capture) return null;
  const index = capture.entries.findIndex((entry) => entry.id === appId);
  return index >= 0 ? index + 1 : null;
}

/** How an app moved since the capture before: `entered` when that capture did not list it. */
export interface ChartMove {
  kind: 'up' | 'down' | 'same' | 'entered' | 'unknown';
  places: number;
}

/**
 * Each app's move since `previous`, by id. With no earlier capture there is
 * nothing to compare with, and every move is `unknown`, never `entered`. An
 * app now below the places the earlier capture asked for (a Google Play chart
 * of 100 before it went to 200) is `unknown` too: that capture could not have
 * listed it.
 */
export function chartMoves(latest: Pick<ChartCapture, 'entries' | 'size'>, previous: Pick<ChartCapture, 'entries' | 'size'> | null | undefined): Map<string, ChartMove> {
  const before = new Map(previous?.entries.map((entry, index) => [entry.id, index + 1]) ?? []);
  const reach = previous ? askedFor(previous) : 0;
  const out = new Map<string, ChartMove>();
  latest.entries.forEach((entry, index) => {
    const now = index + 1;
    if (!previous) {
      out.set(entry.id, { kind: 'unknown', places: 0 });
      return;
    }
    const then = before.get(entry.id);
    if (then === undefined && now > reach) out.set(entry.id, { kind: 'unknown', places: 0 });
    else if (then === undefined) out.set(entry.id, { kind: 'entered', places: 0 });
    else if (then === now) out.set(entry.id, { kind: 'same', places: 0 });
    else out.set(entry.id, then > now ? { kind: 'up', places: then - now } : { kind: 'down', places: now - then });
  });
  return out;
}

/** The apps the capture before listed and this one does not, with the place each had. */
export function droppedOut(latest: Pick<ChartCapture, 'entries' | 'size'>, previous: Pick<ChartCapture, 'entries' | 'size'> | null | undefined): Array<{ entry: ChartEntry; was: number }> {
  if (!previous) return [];
  const now = new Set(latest.entries.map((entry) => entry.id));
  return previous.entries.flatMap((entry, index) => (now.has(entry.id) ? [] : [{ entry, was: index + 1 }]));
}

/** Counts for the summary over the list: how many climbed, fell, came in and went out. */
export function moveCounts(latest: Pick<ChartCapture, 'entries' | 'size'>, previous: Pick<ChartCapture, 'entries' | 'size'> | null | undefined): { up: number; down: number; entered: number; dropped: number } {
  const moves = Array.from(chartMoves(latest, previous).values());
  return {
    up: moves.filter((move) => move.kind === 'up').length,
    down: moves.filter((move) => move.kind === 'down').length,
    entered: moves.filter((move) => move.kind === 'entered').length,
    dropped: droppedOut(latest, previous).length,
  };
}
