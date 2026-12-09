// Google Play search for Keywords: where a Google Play app shows up when
// people search Google Play, read from the search page a browser gets. Google
// offers no search API, so Growth reads the page the way open source scrapers
// do, and this file is the one place that knows how the page is built.
//
// Measured on 2026-12-04, searching "ludo" in six countries:
//
//   - play.google.com/store/search?q=&c=apps&hl=&gl= answers with no CORS
//     header, so only the desktop app reads it, through its own HTTP client
//     (bridgeFetch). The web build shows the reason instead.
//   - The results are one list in the page's ds:4 AF_initDataCallback block,
//     at data[0][1][n][22][0]. The section n was 0 in the US, Japan, India,
//     Saudi Arabia and Brazil, and 1 in Germany, where another section without
//     apps came first, so the list is found by its shape (resultList), never
//     by one fixed path.
//   - The first page lists 11 to 50 apps: 30 in the US and Germany, 50 in
//     Brazil, 21 in India, 14 in Japan, 11 in Saudi Arabia. That is as deep as
//     a Google Play rank goes, and an app further down reads as Not found,
//     with the number of apps the page listed beside it.
//   - A search that names an app ("ludo king", "whatsapp") shows that app in
//     a card of its own above the list, at data[0][1][n][23], and leaves it
//     out of the list; the card's app is first in search (featuredApp). Its
//     array is the app page's (name [0][0], developer [68][0], rating
//     [51][0][1], ratings [51][2][1], installs [13][0], icon [95][0][3][2])
//     but holds the package only in its details link. Measured on the US
//     pages for "ludo king" and "whatsapp".
//   - A search with no results answers 200 with one section whose marker
//     ([3][0], base64) decodes to zero_results_cluster and whose [25] holds
//     the headings ("No results for ...", then suggested apps), and no list.
//     That is an empty search (noResults), never an unreadable page.
//   - Each entry's [0] holds the package ([0][0]), the name ([3]), the average
//     rating ([4][1], missing for an app with too few ratings), the developer
//     ([14]), the installs as the store prints them ([15]: "1,000,000,000+",
//     "1.000.000.000+" in Brazil, "+1,000,000,000" in Saudi Arabia), the genre
//     ([5]), the icon ([1][3][2]) and screenshots ([2][n][3][2]). The page
//     shows no number of ratings.
//   - hl sets the language and gl the country, as on app pages (playLanguage).
//   - A page is about 1.3 MB, so searches take their turn with app pages
//     (playTurn), one every two seconds.

import { bridgeFetch, dropBody } from '@/lib/account/transport';
import { throwIfAborted } from './http';
import { TOP_KEPT, REST_KEPT, type KeywordSearch, type SearchApp, type SearchAppLean } from './keywords';
import { canReadGooglePlay, playLanguage, playTurn } from './playPage';
import { playAppId } from './stores';

/** A search page that came back without its list of apps where Growth reads it. */
export class PlaySearchUnreadable extends Error {
  constructor(term: string) {
    super(`The Google Play search page for "${term}" did not have its list of apps where Growth reads it`);
    this.name = 'PlaySearchUnreadable';
  }
}

/** Whether this build can search Google Play: the desktop app only (no CORS header). */
export function canSearchGooglePlay(): boolean {
  return canReadGooglePlay();
}

/** The search page a shopper in `country` gets for `term`, apps only. */
export function playSearchUrl(term: string, country: string): string {
  const params = new URLSearchParams({ q: term, c: 'apps', hl: playLanguage(country), gl: country.toUpperCase() });
  return `https://play.google.com/store/search?${params.toString()}`;
}

const BLOCK = /AF_initDataCallback\(\{key: 'ds:\d+'[\s\S]*?data:([\s\S]*?), sideChannel: \{\}\}\);/g;
const PACKAGE = /^[a-zA-Z][\w]*(\.[\w]+)+$/;
const SHOTS_KEPT = 3;

function valueAt(value: unknown, path: number[]): unknown {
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

function number(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** An entry of the result list: [[package, _], icon, screenshots, name, rating, ...]. */
function isResult(entry: unknown): boolean {
  const app = valueAt(entry, [0]);
  const id = valueAt(app, [0, 0]);
  return Array.isArray(app) && typeof id === 'string' && PACKAGE.test(id) && typeof valueAt(app, [3]) === 'string';
}

/**
 * The list of results: data[0][1][n][22][0] for the first section n that has
 * one, which must be apps from first to last. A row Growth can't read makes
 * the page one it can't read (`unreadable`), whatever the other rows are: the
 * row may be an app, and leaving it out would show that app as not found and
 * rank the ones after it too high. The seventh audit found a list of apps and
 * other rows passed over, and the eighth a list with every row changed: on a
 * page with a featured card, the card's app was then all the search found.
 * No page measured had a list of anything but apps.
 */
function resultList(data: unknown): { list: unknown[] | null; unreadable: boolean } {
  const sections = valueAt(data, [0, 1]);
  if (!Array.isArray(sections)) return { list: null, unreadable: false };
  for (const section of sections) {
    const list = valueAt(section, [22, 0]);
    if (!Array.isArray(list) || list.length === 0) continue;
    return list.every(isResult) ? { list, unreadable: false } : { list: null, unreadable: true };
  }
  return { list: null, unreadable: false };
}

const DETAILS_LINK = /details\?id=([A-Za-z][\w]*(?:\.[\w]+)+)/;

/** The package a card's app array links to: the first details link in it. */
function linkedPackage(value: unknown, depth = 0): string | null {
  if (typeof value === 'string') return DETAILS_LINK.exec(value)?.[1] ?? null;
  if (!Array.isArray(value) || depth > 6) return null;
  for (const item of value) {
    const found = linkedPackage(item, depth + 1);
    if (found) return found;
  }
  return null;
}

/**
 * The app of the card a search that names an app shows above the list, with
 * its package. A card whose app Growth can't read makes the page unreadable,
 * as a row of the list does: that app is first in the search.
 */
function featuredApp(data: unknown): { featured: { packageName: string; app: unknown[] } | null; unreadable: boolean } {
  const sections = valueAt(data, [0, 1]);
  if (!Array.isArray(sections)) return { featured: null, unreadable: false };
  for (const section of sections) {
    if (valueAt(section, [23]) == null) continue;
    const app = valueAt(section, [23, 16, 2]);
    const packageName = Array.isArray(app) && typeof valueAt(app, [0, 0]) === 'string' ? linkedPackage(app) : null;
    if (!packageName || !PACKAGE.test(packageName)) return { featured: null, unreadable: true };
    return { featured: { packageName, app: app as unknown[] }, unreadable: false };
  }
  return { featured: null, unreadable: false };
}

function decodeMarker(value: unknown): string {
  if (typeof value !== 'string') return '';
  try {
    return atob(value.replace(/-/g, '+').replace(/_/g, '/'));
  } catch {
    return '';
  }
}

/**
 * A page that says the search found nothing: one section marked as the zero
 * results cluster, with headings, and no list or card in any section. Either
 * half alone is not enough (the eighth audit's review): headings beside a list
 * that moved would read as no apps. Measured 2026-12-06 on five live pages:
 * the US, Japan, Brazil and India pages are that section alone, and Germany's
 * has an "About these results" section before it, which the old rule (every
 * section marked or with headings) read as unreadable.
 */
function noResults(data: unknown): boolean {
  const sections = valueAt(data, [0, 1]);
  if (!Array.isArray(sections)) return false;
  if (sections.some((section) => valueAt(section, [22]) != null || valueAt(section, [23]) != null)) return false;
  const clusters = sections.filter(
    (section) => decodeMarker(valueAt(section, [3, 0])).includes('zero_results_cluster') && Array.isArray(valueAt(section, [25]))
  );
  return clusters.length === 1;
}

/** "1,000,000,000+", "1.000.000.000+" or "+1,000,000,000" as the number it starts from. Null for any other wording. */
export function installsFloor(label: string): number | null {
  const trimmed = label.replace(/[\u00a0\u202f]/g, ' ').trim();
  if (!/^\+?\s*\d[\d.,\s]*\+?$/.test(trimmed)) return null;
  const digits = trimmed.replace(/\D/g, '');
  const value = Number(digits);
  return digits && Number.isFinite(value) ? value : null;
}

function screenshotsOf(app: unknown): string[] {
  const entries = valueAt(app, [2]);
  if (!Array.isArray(entries)) return [];
  return entries
    .map((entry) => text(valueAt(entry, [3, 2])))
    .filter((url) => url.startsWith('https://'))
    .slice(0, SHOTS_KEPT);
}

function leanOf(app: unknown, id: string): SearchAppLean {
  const installsLabel = text(valueAt(app, [15]));
  return {
    id,
    name: text(valueAt(app, [3])),
    developer: text(valueAt(app, [14])),
    rating: number(valueAt(app, [4, 1])),
    ratingCount: null,
    installs: installsFloor(installsLabel),
    genre: text(valueAt(app, [5])),
  };
}

/** The featured card's app, with what a search result shows: the app page's layout, which also has the number of ratings. */
function featuredOf(app: unknown[], id: string): SearchApp {
  const icon = text(valueAt(app, [95, 0, 3, 2]));
  const installsLabel = text(valueAt(app, [13, 0]));
  const shots = valueAt(app, [78, 0]);
  return {
    id,
    name: text(valueAt(app, [0, 0])),
    developer: text(valueAt(app, [68, 0])),
    rating: number(valueAt(app, [51, 0, 1])),
    ratingCount: number(valueAt(app, [51, 2, 1])),
    installs: number(valueAt(app, [13, 1])) ?? installsFloor(installsLabel),
    genre: text(valueAt(app, [79, 0, 0, 0])),
    iconUrl: icon.startsWith('https://') ? icon : null,
    priceLabel: '',
    screenshots: Array.isArray(shots)
      ? shots
          .map((entry) => text(valueAt(entry, [3, 2])))
          .filter((url) => url.startsWith('https://'))
          .slice(0, SHOTS_KEPT)
      : [],
    installsLabel: installsLabel || undefined,
  };
}

function fullOf(app: unknown, id: string): SearchApp {
  const icon = text(valueAt(app, [1, 3, 2]));
  const installsLabel = text(valueAt(app, [15]));
  return {
    ...leanOf(app, id),
    iconUrl: icon.startsWith('https://') ? icon : null,
    priceLabel: '',
    genre: text(valueAt(app, [5])),
    screenshots: screenshotsOf(app),
    installsLabel: installsLabel || undefined,
  };
}

/**
 * A search page as Growth keeps a search: every app's id (`play:` and the
 * package) in the page's order, the app of a featured card first when the
 * search names one, the first TOP_KEPT apps with what a search result shows,
 * and the next REST_KEPT with what the scores read. A page that says it found
 * nothing is a search with no apps. Throws PlaySearchUnreadable when no block
 * holds a list or the no results section, when the list holds a row of
 * another shape, and when a card's app can't be read or comes with no list:
 * a search read in part would save the apps it missed as not found.
 */
export function readPlaySearch(html: string, term: string, country: string, at: number): KeywordSearch {
  for (const match of html.matchAll(BLOCK)) {
    let data: unknown;
    try {
      data = JSON.parse(match[1]);
    } catch {
      continue;
    }
    const card = featuredApp(data);
    const { list, unreadable } = resultList(data);
    if (unreadable || card.unreadable) throw new PlaySearchUnreadable(term);
    const { featured } = card;
    if (!list) {
      // A card always came with a list below it. A card alone means the list
      // moved, and the card's app would be all the search found.
      if (featured) throw new PlaySearchUnreadable(term);
      if (noResults(data)) return { term, country, at, ids: [], top: [], rest: [], store: 'playstore' };
      continue;
    }
    const ids: string[] = [];
    const top: SearchApp[] = [];
    const rest: SearchAppLean[] = [];
    const seen = new Set<string>();
    if (featured) {
      const id = playAppId(featured.packageName);
      seen.add(id);
      ids.push(id);
      top.push(featuredOf(featured.app, id));
    }
    for (const entry of list ?? []) {
      const app = valueAt(entry, [0]);
      const id = playAppId(text(valueAt(app, [0, 0])));
      if (seen.has(id)) continue;
      seen.add(id);
      ids.push(id);
      if (top.length < TOP_KEPT) top.push(fullOf(app, id));
      else if (rest.length < REST_KEPT) rest.push(leanOf(app, id));
    }
    return { term, country, at, ids, top, rest, store: 'playstore' };
  }
  throw new PlaySearchUnreadable(term);
}

/**
 * Search Google Play for `term` in `country`, after this window's turn at
 * Google Play (playTurn), which app pages share.
 */
export async function searchPlay(term: string, country: string, options: { signal?: AbortSignal; now?: number } = {}): Promise<KeywordSearch> {
  throwIfAborted(options.signal);
  await playTurn(options.signal);
  throwIfAborted(options.signal);
  const doFetch = await bridgeFetch();
  // The signal goes in, so Stop ends a search Google hasn't answered yet.
  const response = await doFetch(playSearchUrl(term, country), { method: 'GET', cache: 'no-store', signal: options.signal });
  throwIfAborted(options.signal);
  if (!response.ok) {
    dropBody(response);
    throw new Error(`Google Play search answered HTTP ${response.status}`);
  }
  return readPlaySearch(await response.text(), term, country, options.now ?? Date.now());
}
