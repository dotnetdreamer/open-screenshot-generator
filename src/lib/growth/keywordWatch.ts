// Keywords' storage and checks: the lists of keywords tracked, the newest
// search per keyword and country, and the ranks day by day. Lists and
// searches live in the growth database's meta table (db.ts) under
// `keywords:` keys; the ranks in its keywordDays table. It all works the same
// in the web build and the desktop app, since Apple's search needs no key.
//
// A check asks Apple once per keyword per country (keywords.ts) and writes
// each answer as it comes, so the screen fills in while the check runs. The
// background pass owes a list only the searches it has no row for today, so
// a check that was stopped or cut short carries on where it ended, and a day
// that has every row asks Apple nothing. Check now asks again for every
// keyword, but a search answered in the last hour is used as it is: Apple's
// servers would send the same copy.
//
// One check runs at a time in the whole browser: a lock covers every window
// of the app, so two editor windows never ask Apple twice for one list. A
// check the user asks for waits for one running in another window; the
// background pass skips instead.
//
// A Google Play app's list is checked the same way in the desktop app, from
// Google Play's search page (playSearch.ts), its searches kept under keys of
// their own. The web build cannot read that page, so there a Google Play
// app has nothing to rank (keywordAppOf).

import { readKeywordDays, readMeta, readMetaWithPrefix, updateKeywordDays, writeKeywordDays, writeMeta } from './db';
import { addDays, today } from './dates';
import {
  MAX_KEYWORD_COUNTRIES,
  MAX_KEYWORDS,
  dayFromSearch,
  normalizeTerm,
  rankIn,
  searchKeyword,
  searchesDue,
  type KeywordDay,
  type KeywordList,
  type KeywordSearch,
  type KeywordSource,
} from './keywords';
import { lockOptions, requestLock, throwIfAborted } from './http';
import type { KeywordKind } from './keywordScores';
import { canSearchGooglePlay, searchPlay } from './playSearch';
import type { DayString } from './types';
import { readRivalList } from './rivalWatch';
import { isPlayApp, storeOf, type GrowthStore } from './stores';
import { canSuggest, reachOf, readReach } from './storeSuggest';
import { TERRITORY_CODES } from './territories';
import { noteUserStop, stoppedHere, stoppedLately } from './userStops';

export const keywordKeys = {
  list: (owner: string) => `keywords:list:${owner}`,
  search: (country: string, term: string) => `keywords:search:${country}:${term}`,
  playSearch: (country: string, term: string) => `keywords:search:play:${country}:${term}`,
};

/** Where the newest search of a keyword is kept, by store. */
export function searchKey(store: GrowthStore, country: string, term: string): string {
  return store === 'playstore' ? keywordKeys.playSearch(country, term) : keywordKeys.search(country, term);
}

const LIST_PREFIX = 'keywords:list:';
/** After a check that got no answer at all, or left searches unanswered, the background pass waits this long. */
const RETRY_AFTER_FAILURE_MS = 3_600_000;
/** A search answered this recently is used again rather than asked again. */
const REUSE_SEARCH_MS = 3_600_000;
/** Requests that fail one after another before a check gives up on Apple for now. */
const FAILURES_IN_A_ROW = 3;

// --- telling the screens -------------------------------------------------------------

export type KeywordsEvent = 'data' | 'progress';

const listeners = new Set<(event: KeywordsEvent) => void>();

export function onKeywordsChange(listener: (event: KeywordsEvent) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function announce(event: KeywordsEvent): void {
  listeners.forEach((listener) => listener(event));
}

/** A list's check in this window, for its screen's progress bar and Stop. */
export interface KeywordCheckState {
  owner: string;
  done: number;
  total: number;
  /** Waiting for another check to end: one in another window, or this window's check of another list. */
  waiting?: boolean;
  /** The check waited for has ended, and this one reads the list before its first search. */
  starting?: boolean;
}

/**
 * By list: one list's check can wait while another list's runs, and a single
 * state let the running check's count replace the waiting one's.
 */
const checks = new Map<string, KeywordCheckState>();

export function keywordCheckState(owner: string): KeywordCheckState | null {
  return checks.get(owner) ?? null;
}

function setChecking(owner: string, state: Omit<KeywordCheckState, 'owner'> | null): void {
  if (state) checks.set(owner, { owner, ...state });
  else checks.delete(owner);
  announce('progress');
}

// --- lists ---------------------------------------------------------------------------

function webLocks(): LockManager | null {
  return typeof navigator !== 'undefined' && navigator.locks ? navigator.locks : null;
}

let listWrites: Promise<unknown> = Promise.resolve();

/** A list is changed by the screen (a keyword, a country) and by a check (its times), maybe in two windows at once: one at a time. */
function withListLock<T>(task: () => Promise<T>): Promise<T> {
  const locks = webLocks();
  if (locks) return locks.request('osg-growth-keyword-lists', () => task());
  const next = listWrites.then(task, task);
  listWrites = next.catch(() => undefined);
  return next;
}

function cleanList(value: KeywordList | undefined, owner: string): KeywordList | null {
  if (!value || typeof value !== 'object' || !Array.isArray(value.keywords)) return null;
  return { ...value, owner, countries: Array.isArray(value.countries) ? value.countries : [] };
}

export async function readKeywordList(owner: string): Promise<KeywordList | null> {
  return cleanList(await readMeta<KeywordList>(keywordKeys.list(owner)), owner);
}

export async function allKeywordLists(): Promise<KeywordList[]> {
  const rows = await readMetaWithPrefix<KeywordList>(LIST_PREFIX);
  return rows.map((row) => cleanList(row.value, row.key.slice(LIST_PREFIX.length))).filter((list): list is KeywordList => !!list);
}

function validCountries(countries: string[]): string[] {
  return Array.from(new Set(countries.map((code) => code.toUpperCase()).filter((code) => TERRITORY_CODES.includes(code)))).slice(0, MAX_KEYWORD_COUNTRIES);
}

async function changeList(owner: string, change: (list: KeywordList) => KeywordList, create?: () => KeywordList): Promise<KeywordList | null> {
  const result = await withListLock(async () => {
    const current = (await readKeywordList(owner)) ?? (create ? create() : null);
    if (!current) return null;
    const next = change(current);
    await writeMeta(keywordKeys.list(owner), next);
    return next;
  });
  announce('data');
  return result;
}

/**
 * Track keywords. A list that does not exist yet starts with `countries`.
 * Keywords already tracked are left as they are; past MAX_KEYWORDS the rest
 * are refused, and `refused` says how many.
 */
export async function trackKeywords(
  owner: string,
  terms: string[],
  options: { source: KeywordSource; countries: string[] }
): Promise<{ added: string[]; refused: number }> {
  const outcome = { added: [] as string[], refused: 0 };
  await changeList(
    owner,
    (current) => withTerms(current, terms, options.source, outcome),
    () => ({ owner, keywords: [], countries: validCountries(options.countries.length ? options.countries : ['US']) })
  );
  return outcome;
}

/** The list with `terms` tracked as trackKeywords says, and in `outcome` what went on and how many were refused. */
function withTerms(current: KeywordList, terms: string[], source: KeywordSource, outcome: { added: string[]; refused: number }): KeywordList {
  const have = new Set(current.keywords.map((keyword) => keyword.term));
  const keywords = [...current.keywords];
  const now = Date.now();
  for (const raw of terms) {
    const term = normalizeTerm(raw);
    if (!term || have.has(term)) continue;
    if (keywords.length >= MAX_KEYWORDS) {
      outcome.refused += 1;
      continue;
    }
    have.add(term);
    keywords.push({ term, addedAt: now, source });
    outcome.added.push(term);
  }
  return { ...current, keywords };
}

/**
 * A file's keywords and the countries it names, in one write, so both go on
 * the list or neither does. The seventh audit found the countries written
 * first: when the keywords' write then failed, the list checked the new
 * countries without the keywords they came with.
 */
export async function importKeywords(owner: string, terms: string[], countries: string[], options: { startWith: string[] }): Promise<{ added: string[]; refused: number }> {
  const outcome = { added: [] as string[], refused: 0 };
  await changeList(
    owner,
    (current) => withTerms(countries.length > 0 ? withCountries(current, (codes) => [...codes, ...countries], options.startWith) : current, terms, 'import', outcome),
    () => ({ owner, keywords: [], countries: validCountries(options.startWith) })
  );
  return outcome;
}

/** Stop tracking a keyword. Its past ranks stay in the database, so tracking it again brings them back. */
export async function untrackKeyword(owner: string, term: string): Promise<void> {
  await changeList(owner, (current) => ({ ...current, keywords: current.keywords.filter((keyword) => keyword.term !== term) }));
}

/** Say what kind of search a keyword is, over Growth's own guess. Null goes back to the guess. */
export async function setKeywordKind(owner: string, term: string, kind: KeywordKind | null): Promise<void> {
  await changeList(owner, (current) => ({
    ...current,
    keywords: current.keywords.map((keyword) => {
      if (keyword.term !== term) return keyword;
      const next = { ...keyword };
      if (kind) next.kind = kind;
      else delete next.kind;
      return next;
    }),
  }));
}

/** Change the countries a list checks, on the stored list in its turn. A list keeps one country at least. */
export async function changeKeywordCountries(owner: string, change: (countries: string[]) => string[], startWith: string[]): Promise<void> {
  await changeList(owner, (current) => withCountries(current, change, startWith), () => ({ owner, keywords: [], countries: validCountries(startWith) }));
}

function withCountries(current: KeywordList, change: (countries: string[]) => string[], startWith: string[]): KeywordList {
  const next = validCountries(change(current.countries.length ? current.countries : startWith));
  return next.length > 0 ? { ...current, countries: next } : current;
}

/** An App Store app id: all digits. */
export function isAppStoreId(id: string | null | undefined): id is string {
  return !!id && /^\d+$/.test(id);
}

/** A Google Play app id: `play:` and a package. */
export function isPlayId(id: string | null | undefined): id is string {
  return !!id && /^play:[A-Za-z]\w*(\.\w+)+$/.test(id);
}

/** An app of the same store as `appId`, so a search of that store lists it. */
export function sameStore(appId: string, other: string): boolean {
  return isPlayApp(appId) ? isPlayId(other) : isAppStoreId(other);
}

/**
 * The app a list ranks: its owner when that is an App Store app, or a Google
 * Play app in the desktop app, which can read Google Play's search; for a
 * list with no Growth app, the App Store app the user named as theirs on
 * Competitors. Null when no app is named yet, and for a Google Play app in
 * the web build.
 */
export async function keywordAppOf(owner: string): Promise<string | null> {
  if (isAppStoreId(owner)) return owner;
  if (isPlayId(owner)) return canSearchGooglePlay() ? owner : null;
  if (owner) return null;
  const named = (await readRivalList(''))?.yourApp?.id;
  return isAppStoreId(named) ? named : null;
}

// --- reading -------------------------------------------------------------------------

/** The newest search of each keyword in each country in one store, by `${country}|${term}`. */
export async function readKeywordSearches(countries: string[], terms: string[], store: GrowthStore = 'appstore'): Promise<Map<string, KeywordSearch>> {
  const pairs = countries.flatMap((country) => terms.map((term) => ({ country, term })));
  const rows = await Promise.all(pairs.map((pair) => readMeta<KeywordSearch>(searchKey(store, pair.country, pair.term))));
  const out = new Map<string, KeywordSearch>();
  rows.forEach((row, index) => {
    if (row && Array.isArray(row.ids) && Array.isArray(row.top)) out.set(`${pairs[index].country}|${pairs[index].term}`, row);
  });
  return out;
}

/** An app's ranks in these countries over the last `days` days. */
export async function readKeywordHistory(appId: string, countries: string[], days: number): Promise<KeywordDay[]> {
  const from = addDays(today(), -days);
  const rows = await Promise.all(countries.map((country) => readKeywordDays(appId, country, from)));
  return rows.flat();
}

// --- checks --------------------------------------------------------------------------

export interface KeywordCheckResult {
  /** Searches Apple answered. */
  searches: number;
  /** Searches left without an answer, failed or never asked after Apple stopped answering. */
  failed: number;
  /** Every search had a row for today already. */
  upToDate?: boolean;
  /** Another window was checking, and this call did not wait for it. */
  skipped?: boolean;
}

export interface KeywordCheckOptions {
  signal?: AbortSignal;
  /** Search this country first: the one on screen. */
  first?: string;
  /** Wait for a check running in another window rather than skip. The background pass does not wait. */
  wait?: boolean;
  /** Ask again for searches that have a row for today. Check now does. */
  again?: boolean;
  /** These keywords only, or these countries only: a keyword or a country just added. */
  only?: { terms?: string[]; countries?: string[] };
  /**
   * A check nobody pressed Check now for: the screen's when Keywords shows,
   * or the background pass's. Once it holds the lock it looks again whether
   * the list still wants it (stillWaiting).
   */
  onItsOwn?: boolean;
}

const NOTHING: KeywordCheckResult = { searches: 0, failed: 0 };

const running = new Map<string, { work: Promise<KeywordCheckResult>; stop: AbortController }>();

export function isCheckingKeywords(owner: string): boolean {
  return running.has(owner);
}

/** Stop presses by list, so a call waiting its turn behind a check ends with that check. */
const stopsOf = new Map<string, number>();

/**
 * Stop the check of this list running in this window, and any call waiting
 * its turn. What came back so far is kept, and nothing checks the list again
 * on its own for an hour (userStops.ts).
 */
export function stopKeywordCheck(owner: string): void {
  stopsOf.set(owner, (stopsOf.get(owner) ?? 0) + 1);
  noteUserStop('keywords', owner);
  running.get(owner)?.stop.abort();
}

function isAbort(error: unknown, signal?: AbortSignal): boolean {
  return (error as Error)?.name === 'AbortError' || !!signal?.aborted;
}

/**
 * Search a list's keywords in its countries. A second call in this window
 * waits for the check running and then runs, so a keyword added during a
 * check is still searched; Stop keeps what came back.
 */
export function checkKeywords(owner: string, options: KeywordCheckOptions = {}): Promise<KeywordCheckResult> {
  const existing = running.get(owner);
  if (existing) {
    // A Stop pressed while this call waited its turn ends it too. Before, the
    // call started searching the moment the stopped check ended: a keyword
    // added during a check was searched after Stop (the eighth audit's review).
    const stops = stopsOf.get(owner) ?? 0;
    return existing.work
      .catch(() => undefined)
      .then(() => {
        if ((stopsOf.get(owner) ?? 0) !== stops) throw new DOMException('The keyword check was stopped', 'AbortError');
        return checkKeywords(owner, options);
      });
  }
  // A caller that stopped while it waited: its signal fired before the listener below.
  if (options.signal?.aborted) return Promise.reject(new DOMException('The keyword check was stopped', 'AbortError'));
  const stop = new AbortController();
  const onAbort = () => stop.abort();
  options.signal?.addEventListener('abort', onAbort, { once: true });
  const locks = webLocks();
  const task = async (): Promise<KeywordCheckResult> => {
    if (options.onItsOwn && !(await stillWaiting(owner))) return { ...NOTHING, skipped: true };
    return runCheck(owner, stop.signal, options);
  };
  const work = (
    locks
      ? requestLock(
          locks,
          'osg-growth-keyword-check',
          // Waiting shows on the screen, with Stop, then starting once the
          // other check ends, until this check's own count replaces it. The
          // screen said it was waiting all through the start (tenth audit).
          {
            wait: options.wait,
            signal: stop.signal,
            waiting: () => setChecking(owner, { done: 0, total: 0, waiting: true }),
            started: () => setChecking(owner, { done: 0, total: 0, starting: true }),
          },
          (lock) => (lock ? task() : Promise.resolve<KeywordCheckResult>({ ...NOTHING, skipped: true }))
        )
      : task()
  ).finally(() => {
    options.signal?.removeEventListener('abort', onAbort);
    running.delete(owner);
    // Stopped while it waited or started, or nothing left to search once it could start.
    const state = checks.get(owner);
    if (state?.waiting || state?.starting) setChecking(owner, null);
  });
  running.set(owner, { work, stop });
  return work;
}

/**
 * The check Keywords starts when it shows, as the background pass would: none
 * for a list waiting after a failure, or one the user stopped within the
 * hour in any window. Before, a Stop held only until Keywords showed again.
 */
export async function checkKeywordsIfWaiting(owner: string, options: KeywordCheckOptions = {}): Promise<KeywordCheckResult> {
  if (await stoppedLately('keywords', owner)) return { ...NOTHING, skipped: true };
  const list = await readKeywordList(owner);
  if (!list || !isKeywordListWaiting(list)) return { ...NOTHING, skipped: true };
  return checkKeywords(owner, { ...options, onItsOwn: true });
}

/**
 * For a check that starts on its own, once it holds the lock: whether the
 * list still waits for one. Not if the user stopped a check of it within the
 * hour, in any window. Keywords and the background pass looked only before
 * they asked for the lock, so a Stop in another window in between was missed,
 * and the check searched on (the twelfth audit).
 */
async function stillWaiting(owner: string): Promise<boolean> {
  if (await stoppedLately('keywords', owner)) return false;
  const list = await readKeywordList(owner);
  return !!list && isKeywordListWaiting(list);
}

/** A search for an idea, or for a check: the stored one when Apple answered it within the hour, a new one otherwise. */
export async function freshSearch(term: string, country: string, signal?: AbortSignal): Promise<KeywordSearch> {
  return searchFor('appstore', term, country, signal);
}

/**
 * A search in either store: the stored one when the store answered it within
 * the hour, a new one otherwise, kept as the keyword's newest search. Google
 * Play needs the desktop app. `keep: false` uses a stored search the same way
 * but stores no new one: discovery looks up many phrases nobody tracks, and
 * each search is 8 to 12 KB.
 */
export async function searchFor(
  store: GrowthStore,
  term: string,
  country: string,
  signal?: AbortSignal,
  options: { keep?: boolean } = {}
): Promise<KeywordSearch> {
  const key = searchKey(store, country, term);
  // A Stop ends the call wherever it comes, a stored search included. The
  // eighth audit stopped a check while a stored search was being read, and
  // the check went on to save three more ranks from the store.
  throwIfAborted(signal);
  const stored = await readMeta<KeywordSearch>(key);
  throwIfAborted(signal);
  if (stored && Array.isArray(stored.ids) && Date.now() - stored.at < REUSE_SEARCH_MS) return stored;
  const search = store === 'playstore' ? await searchPlay(term, country, { signal }) : await searchKeyword(term, country, { signal });
  throwIfAborted(signal);
  if (options.keep === false) return search;
  await writeMeta(key, search);
  announce('data');
  return search;
}

/**
 * Give today's rows the ranks of apps followed since the rows were written.
 * A search lists every app, so each row takes them from the very search it
 * was read from (same answer time), and nothing is asked again; a row whose
 * search was replaced or is gone keeps what it has, and its app shows as not
 * checked rather than as not found.
 */
async function fillRivalRanks(appId: string, countries: string[], date: DayString, rivalIds: string[], signal?: AbortSignal): Promise<number> {
  let filled = 0;
  for (const country of countries) {
    const rows = (await readKeywordDays(appId, country, date)).filter((row) => row.date === date);
    const short = rows.filter((row) => rivalIds.some((id) => id !== appId && !(id in row.rivals)));
    if (short.length === 0) continue;
    const searches = await readKeywordSearches([country], short.map((row) => row.term), storeOf(appId));
    // Nothing is written after a Stop. A Stop while a check read the list,
    // as one that waited for another check does when that one ends, still
    // wrote these ranks: runCheck looked for a Stop only later (tenth audit).
    // The write looks again for one after each row it reads (eleventh audit).
    throwIfAborted(signal);
    filled += await updateKeywordDays(
      short.map((row) => row.key),
      (row) => {
        const search = searches.get(`${country}|${row.term}`);
        if (!search || search.at !== row.at) return null;
        const missing = rivalIds.filter((id) => id !== appId && !(id in row.rivals));
        if (missing.length === 0) return null;
        const rivals = { ...row.rivals };
        for (const id of missing) rivals[id] = rankIn(search, id);
        return { ...row, rivals };
      },
      signal
    );
  }
  if (filled > 0) announce('data');
  return filled;
}

/** The apps followed on a list that a search of the ranked app's store lists. */
async function followedIn(owner: string, appId: string): Promise<string[]> {
  return ((await readRivalList(owner))?.rivals ?? []).map((rival) => rival.id).filter((id) => sameStore(appId, id));
}

/** After a follow on Competitors: today's ranks of a list take in the apps it follows now. */
export async function refreshRivalRanks(owner: string): Promise<void> {
  const [list, appId] = await Promise.all([readKeywordList(owner), keywordAppOf(owner)]);
  if (!list || !appId || list.keywords.length === 0) return;
  const rivalIds = await followedIn(owner, appId);
  if (rivalIds.length === 0) return;
  await fillRivalRanks(appId, list.countries.length > 0 ? list.countries : ['US'], today(), rivalIds);
}

async function runCheck(owner: string, signal: AbortSignal, options: KeywordCheckOptions): Promise<KeywordCheckResult> {
  const list = await readKeywordList(owner);
  if (!list || list.keywords.length === 0) return NOTHING;
  const appId = await keywordAppOf(owner);
  if (!appId) return NOTHING;
  const store = storeOf(appId);
  const rivalIds = await followedIn(owner, appId);

  const listCountries = list.countries.length > 0 ? list.countries : ['US'];
  const wantedCountries = options.only?.countries ? listCountries.filter((code) => options.only!.countries!.includes(code)) : listCountries;
  const countries =
    options.first && wantedCountries.includes(options.first)
      ? [options.first, ...wantedCountries.filter((code) => code !== options.first)]
      : wantedCountries;
  const allTerms = list.keywords.map((keyword) => keyword.term);
  const terms = options.only?.terms ? allTerms.filter((term) => options.only!.terms!.includes(term)) : allTerms;
  const date = today();
  // Apps followed since today's rows were written get their ranks from the same searches.
  await fillRivalRanks(appId, countries, date, rivalIds, signal);
  const done = new Set<string>();
  if (!options.again) {
    for (const country of countries) {
      for (const row of await readKeywordDays(appId, country, date)) if (row.date === date) done.add(`${country}|${row.term}`);
    }
  }
  const due = searchesDue(terms, countries, done);
  if (due.length === 0) return { ...NOTHING, upToDate: true };

  let answered = 0;
  let unanswered = 0;
  let inARow = 0;
  let lastError: unknown = null;
  let stopped: unknown = null;
  setChecking(owner, { done: 0, total: due.length });
  try {
    for (const [index, pair] of due.entries()) {
      if (signal.aborted) {
        stopped = signal.reason;
        break;
      }
      if (inARow >= FAILURES_IN_A_ROW) {
        unanswered += due.length - index;
        break;
      }
      try {
        const search = await searchFor(store, pair.term, pair.country, signal);
        // An answer that lands after Stop is not saved: Stop keeps only what came before it.
        throwIfAborted(signal);
        await writeKeywordDays([dayFromSearch(search, appId, rivalIds, date)]);
        answered += 1;
        inARow = 0;
        announce('data');
      } catch (error) {
        if (isAbort(error, signal)) {
          // The Stop's own AbortError, whatever the request failed with after it.
          stopped = signal.aborted ? signal.reason : error;
          break;
        }
        console.error(`Searching ${store === 'playstore' ? 'Google Play' : 'the App Store'} for "${pair.term}" in ${pair.country} failed`, error);
        lastError = error;
        unanswered += 1;
        inARow += 1;
      }
      setChecking(owner, { done: index + 1, total: due.length });
    }

    const now = Date.now();
    // A Stop is no failure. With nothing back the list stays as it was; with
    // ranks back it says when they came, as a check that ran to its end does.
    // The seventh audit found a stopped check left "Not checked yet" over the
    // ranks it had found. The searches a Stop left go in a later check.
    if (answered > 0 || !stopped) {
      await changeList(owner, (current) => {
        const next = { ...current };
        if (answered > 0) {
          next.checkedAt = now;
          delete next.failedAt;
        } else {
          next.failedAt = now;
        }
        if (unanswered > 0) next.trouble = { at: now, searches: unanswered };
        else delete next.trouble;
        return next;
      });
    }
  } finally {
    // After the list is written, so the line above the tabs goes from the
    // count straight to the time the ranks came, with no "Not checked yet"
    // in between.
    setChecking(owner, null);
  }
  if (stopped) throw stopped;
  if (answered === 0 && lastError) throw lastError;
  return { searches: answered, failed: unanswered };
}

/**
 * Whether the background pass should look at a list now: it tracks something,
 * no failure is under an hour old, and the user did not stop a check of it in
 * this window within the hour (the pass also reads the Stops stored).
 */
export function isKeywordListWaiting(list: KeywordList, now = Date.now()): boolean {
  if (list.keywords.length === 0) return false;
  if (stoppedHere('keywords', list.owner, now)) return false;
  if (list.failedAt && now - list.failedAt < RETRY_AFTER_FAILURE_MS) return false;
  if (list.trouble && now - list.trouble.at < RETRY_AFTER_FAILURE_MS) return false;
  return true;
}

// --- reach -------------------------------------------------------------------------------

/** The reach refresh running in this window, for the screens' line. */
let reaching: { owner: string; done: number; total: number } | null = null;

export function reachRefreshState(): { owner: string; done: number; total: number } | null {
  return reaching;
}

/**
 * Work out again how early the store suggests each keyword of a list, in
 * each of its countries, where the stored reach is a week old or missing
 * (storeSuggest.ts). Desktop only, and only in countries the store's
 * suggestions can be read for. `skip` leaves out keywords that need no
 * estimate, such as ones Apple Ads scores. One refresh runs per browser,
 * and three failures in a row end it until the next pass.
 */
export async function refreshReaches(owner: string, options: { signal?: AbortSignal; wait?: boolean; skip?: (country: string, term: string) => boolean } = {}): Promise<number> {
  const [list, appId] = await Promise.all([readKeywordList(owner), keywordAppOf(owner)]);
  if (!list || !appId || list.keywords.length === 0) return 0;
  const store = storeOf(appId);
  const countries = (list.countries.length > 0 ? list.countries : ['US']).filter((country) => canSuggest(store, country));
  if (countries.length === 0) return 0;
  const run = async (): Promise<number> => {
    const due: Array<{ country: string; term: string }> = [];
    for (const country of countries) {
      for (const keyword of list.keywords) {
        if (options.skip?.(country, keyword.term)) continue;
        if (!(await readReach(store, keyword.term, country))) due.push({ country, term: keyword.term });
      }
    }
    if (due.length === 0) return 0;
    let done = 0;
    let tried = 0;
    let inARow = 0;
    reaching = { owner, done: 0, total: due.length };
    announce('progress');
    try {
      for (const pair of due) {
        if (options.signal?.aborted) break;
        try {
          await reachOf(store, pair.term, pair.country, { signal: options.signal });
          inARow = 0;
          done += 1;
          announce('data');
        } catch (error) {
          if (isAbort(error, options.signal)) break;
          console.error(`Reading the store's suggestions for "${pair.term}" in ${pair.country} failed`, error);
          inARow += 1;
          if (inARow >= FAILURES_IN_A_ROW) break;
        }
        tried += 1;
        reaching = { owner, done: tried, total: due.length };
        announce('progress');
      }
    } finally {
      reaching = null;
      announce('progress');
    }
    return done;
  };
  const locks = webLocks();
  if (!locks) return run();
  return locks.request('osg-growth-keyword-reach', lockOptions(options.wait, options.signal), (lock) => (lock ? run() : 0)).catch((error) => {
    // Stopped while another refresh held the lock: nothing was done, and a
    // stopped refresh returns what it did rather than failing.
    if (isAbort(error, options.signal)) return 0;
    throw error;
  });
}

/** One background pass: every list fills in the ranks it has no row for today, one list after another. */
export async function runKeywordPass(options: { signal?: AbortSignal } = {}): Promise<void> {
  const now = Date.now();
  for (const list of await allKeywordLists()) {
    if (options.signal?.aborted) return;
    if (!isKeywordListWaiting(list, now) || (await stoppedLately('keywords', list.owner))) continue;
    try {
      await checkKeywords(list.owner, { signal: options.signal, onItsOwn: true });
    } catch (error) {
      if (isAbort(error, options.signal)) return;
      console.error('The keywords check failed', error);
    }
  }
}
