// Competitors' storage and checks: the lists of followed apps, what each app
// showed in each country, the changes found, and which of those the user has
// seen. It all lives in the growth database's meta table (db.ts) under
// `rivals:` keys, and works the same in the web build and the desktop app.
//
// A check looks every app of a list up in every country of the list
// (rivals.ts), one country at a time, and writes each country as it comes, so
// the screen fills in while the check runs. In a country, the App Store apps
// take one lookup and each Google Play app its own page (playPage.ts, desktop
// app only). The two stores are counted apart, so a store that refuses or a
// Google Play page Growth cannot read stops that store's part of the check,
// not the other's.
//
// One check runs at a time in the whole browser: a lock covers every window
// of the app, so two editor windows never ask Apple twice for one list. A
// check the user asks for waits for one running in another window; the
// background pass skips instead.
//
// In the desktop app a check then reads the App Store web page of each App
// Store app (rivalPages.ts says how often) for the subtitle, in-app events,
// stories, the Editors' Choice badge and You Might Also Like, and on a Mac the
// caption text on each app's screenshots in the list's first country
// (captions.ts). Both come after the lookups, so a refusal or a slow page
// never holds back the screenshots and prices.
//
// Whatever check finds new screenshots, the background pass or the Check now
// button, says so through onRivalChangesFound, which is what the editor's
// alert listens to (useRivalWatch.ts).

import { AppStorePageRefused, AppStorePageUnreadable, canReadAppStorePages, fetchAppStorePage } from './appStorePage';
import { CAPTION_READER_VERSION, canReadCaptions, readCaption } from './captions';
import { deleteMeta, deleteRatingDays, readMeta, readMetaWithPrefix, writeMeta } from './db';
import { requestLock } from './http';
import { PlayPageUnreadable, canReadGooglePlay, fetchPlayPage } from './playPage';
import { forgetPublicReviews, savePublicReviews, type PublicReview } from './publicReviews';
import { recordRatings, todaysReadings } from './ratingHistory';
import {
  CAPTIONS_PER_CHECK,
  CAPTION_SHOTS,
  captionSetChange,
  captionsDue,
  captionsOf,
  diffAppStorePage,
  emptyCaptions,
  nextPresence,
  pagesDue,
  pruneCaptions,
  storePageText,
  type AppCaptions,
  type ShelfRecord,
  type StorePageRecord,
  type StorePageText,
} from './rivalPages';
import {
  DEFAULT_RIVAL_COUNTRIES,
  MAX_RIVAL_COUNTRIES,
  MAX_RIVALS,
  RIVAL_CHECK_EVERY_MS,
  assetKey,
  diffStorefront,
  entryOf,
  groupChanges,
  isRivalAppId,
  isScreenshotChange,
  lookupStorefronts,
  ownAppId,
  type CountryChange,
  type PageTrouble,
  type RivalCandidate,
  type RivalChange,
  type RivalList,
  type RivalSnapshot,
  type RivalStorefront,
  type StoreTrouble,
} from './rivals';
import { packageOf, storeOf, type GrowthStore } from './stores';
import { TERRITORY_CODES } from './territories';
import { noteUserStop, stoppedHere, stoppedLately } from './userStops';

export const rivalKeys = {
  list: (owner: string) => `rivals:list:${owner}`,
  app: (appId: string) => `rivals:app:${appId}`,
  changes: (appId: string) => `rivals:changes:${appId}`,
  seen: 'rivals:seen',
  /** An App Store app's web page, by country (StorePageRecord). */
  page: (appId: string) => `rivals:page:${appId}`,
  /** The caption text on an app's screenshots (AppCaptions). */
  captions: (appId: string) => `rivals:captions:${appId}`,
  /** Where the user's app shows under You Might Also Like on each followed app's page (ShelfRecord). */
  shelf: (ownId: string) => `rivals:shelf:${ownId}`,
};

const LIST_PREFIX = 'rivals:list:';
const MAX_CHANGES_KEPT = 100;
const MAX_SEEN_KEPT = 500;
/**
 * After a check that got no answer at all, the background pass waits this
 * long before trying again. A store that left gaps in a check has its apps
 * looked at again after the same wait (rivalRetryIds).
 */
const RETRY_AFTER_FAILURE_MS = 3_600_000;
/** Changes found longer ago than this no longer count as news. */
export const RIVAL_NEWS_DAYS = 30;
const DAY_MS = 86_400_000;

// --- telling the screens -----------------------------------------------------------

export type RivalsEvent = 'data' | 'progress';

const listeners = new Set<(event: RivalsEvent) => void>();

export function onRivalsChange(listener: (event: RivalsEvent) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function announce(event: RivalsEvent): void {
  listeners.forEach((listener) => listener(event));
}

const foundListeners = new Set<(changes: RivalChange[]) => void>();

/** Called with the screenshot changes each check finds, whoever started the check. */
export function onRivalChangesFound(listener: (changes: RivalChange[]) => void): () => void {
  foundListeners.add(listener);
  return () => foundListeners.delete(listener);
}

/** A list's check in this window, for its screen's progress line and Stop. */
export interface RivalCheckState {
  owner: string;
  done: number;
  total: number;
  /** Countries looked up (absent), App Store web pages read, or screenshots read for their caption text. */
  phase?: 'pages' | 'captions';
  /** Waiting for another check to end: one in another window, or this window's check of another list. */
  waiting?: boolean;
  /** The check waited for has ended, and this one reads the list before its first lookup. */
  starting?: boolean;
}

/**
 * By list: one list's check can wait while another list's runs, and a single
 * state let the running check's count replace the waiting one's.
 */
const checks = new Map<string, RivalCheckState>();

export function rivalCheckState(owner: string): RivalCheckState | null {
  return checks.get(owner) ?? null;
}

function setChecking(owner: string, state: Omit<RivalCheckState, 'owner'> | null): void {
  if (state) checks.set(owner, { owner, ...state });
  else checks.delete(owner);
  announce('progress');
}

// The list whose Competitors screen is on screen, if any: changes found for
// it are on that screen already, so the editor's alert leaves them out.
let onScreen: string | null = null;

export function setRivalsOnScreen(owner: string | null): void {
  onScreen = owner;
}

export function rivalsOnScreen(): string | null {
  return onScreen;
}

// --- lists -------------------------------------------------------------------------

function webLocks(): LockManager | null {
  return typeof navigator !== 'undefined' && navigator.locks ? navigator.locks : null;
}

let listWrites: Promise<unknown> = Promise.resolve();

/**
 * A list is read, changed and written back by the screen (follow, the
 * countries) and by a check (its time), maybe in two windows at once. Without
 * a turn each, a check could write back the list it read before a follow and
 * lose the new app.
 */
function withListLock<T>(task: () => Promise<T>): Promise<T> {
  const locks = webLocks();
  if (locks) return locks.request('osg-growth-rival-lists', () => task());
  const next = listWrites.then(task, task);
  listWrites = next.catch(() => undefined);
  return next;
}

function cleanList(value: RivalList | undefined, owner: string): RivalList | null {
  if (!value || typeof value !== 'object' || !Array.isArray(value.rivals)) return null;
  return { ...value, owner, countries: Array.isArray(value.countries) ? value.countries : [] };
}

export async function readRivalList(owner: string): Promise<RivalList | null> {
  return cleanList(await readMeta<RivalList>(rivalKeys.list(owner)), owner);
}

/** Every list, the ones with no Growth app too. */
export async function allRivalLists(): Promise<RivalList[]> {
  const rows = await readMetaWithPrefix<RivalList>(LIST_PREFIX);
  return rows
    .map((row) => cleanList(row.value, row.key.slice(LIST_PREFIX.length)))
    .filter((list): list is RivalList => !!list);
}

/** Change one list in its turn. `create` makes the list when there is none yet. */
async function changeList(owner: string, change: (list: RivalList) => RivalList, create?: () => RivalList): Promise<RivalList | null> {
  const result = await withListLock(async () => {
    const current = (await readRivalList(owner)) ?? (create ? create() : null);
    if (!current) return null;
    const next = change(current);
    await writeMeta(rivalKeys.list(owner), next);
    return next;
  });
  announce('data');
  return result;
}

function validCountries(countries: string[]): string[] {
  return Array.from(new Set(countries.map((code) => code.toUpperCase()).filter((code) => TERRITORY_CODES.includes(code)))).slice(
    0,
    MAX_RIVAL_COUNTRIES
  );
}

/**
 * Follow an app. A list that does not exist yet starts with `countries`.
 * Refused past MAX_RIVALS, and for the user's own app, which is in the
 * comparison already.
 */
export async function followRival(owner: string, candidate: RivalCandidate, countries: string[]): Promise<RivalList> {
  const outcome: { refusal?: string } = {};
  const list = await changeList(
    owner,
    (current) => {
      if (current.rivals.some((rival) => rival.id === candidate.id)) return current;
      if (ownAppId(current) === candidate.id) {
        outcome.refusal = 'That is your own app. Your app is already in the comparison';
        return current;
      }
      if (current.rivals.length >= MAX_RIVALS) {
        outcome.refusal = `You can follow ${MAX_RIVALS} apps. Stop following one first`;
        return current;
      }
      return { ...current, rivals: [...current.rivals, entryOf(candidate)] };
    },
    () => ({ owner, rivals: [], countries: validCountries(countries.length ? countries : DEFAULT_RIVAL_COUNTRIES) })
  );
  if (outcome.refusal) throw new Error(outcome.refusal);
  await seedSnapshot(candidate);
  return list!;
}

/**
 * What the search found for a newly followed app, kept as its answer for the
 * country searched, so that country shows the app before a check reaches it.
 * A country already answered keeps its own answer.
 */
async function seedSnapshot(candidate: RivalCandidate): Promise<void> {
  const territory = candidate.storefront.territory;
  const snapshot = (await readMeta<RivalSnapshot>(rivalKeys.app(candidate.id))) ?? { id: candidate.id, countries: {}, checkedAt: 0 };
  if (snapshot.countries[territory]) return;
  await writeMeta(rivalKeys.app(candidate.id), { ...snapshot, countries: { ...snapshot.countries, [territory]: candidate.storefront } });
  announce('data');
}

/** Stop following an app. What it showed is forgotten unless another list follows it too. */
export async function unfollowRival(owner: string, appId: string): Promise<void> {
  await changeList(owner, (current) => ({ ...current, rivals: current.rivals.filter((rival) => rival.id !== appId) }));
  await forgetUnfollowed([appId]);
}

/**
 * Change the countries a list checks. The change is applied to the stored
 * list in its turn, not to the copy on screen, which lags a write behind: two
 * quick removals would otherwise put the first one back. A list not made yet
 * starts from `startWith`.
 */
export async function changeRivalCountries(owner: string, change: (countries: string[]) => string[], startWith: string[]): Promise<void> {
  await changeList(
    owner,
    (current) => {
      const next = validCountries(change(current.countries.length ? current.countries : startWith));
      // A list keeps one country at least: a check needs somewhere to look.
      return next.length > 0 ? { ...current, countries: next } : current;
    },
    () => ({ owner, rivals: [], countries: validCountries(startWith) })
  );
}

/** Name the user's own app, on the App Store or Google Play, for a list with no Growth app. Null forgets it. */
export async function setYourApp(owner: string, candidate: RivalCandidate | null, countries: string[]): Promise<void> {
  const named: { before?: string } = {};
  await changeList(
    owner,
    (current) => {
      named.before = current.yourApp?.id;
      const next = { ...current, rivals: candidate ? current.rivals.filter((rival) => rival.id !== candidate.id) : current.rivals };
      if (candidate) next.yourApp = entryOf(candidate);
      else delete next.yourApp;
      return next;
    },
    () => ({ owner, rivals: [], countries: validCountries(countries.length ? countries : DEFAULT_RIVAL_COUNTRIES) })
  );
  if (candidate) await seedSnapshot(candidate);
  if (named.before && named.before !== candidate?.id) await forgetUnfollowed([named.before]);
}

/**
 * A Growth app with no list of its own takes over the list made before it was
 * connected, when that list named the same app as the user's: someone who
 * followed competitors in the desktop app before adding a key keeps them.
 */
export async function adoptRivalList(owner: string): Promise<void> {
  if (!isRivalAppId(owner)) return;
  const adopted = await withListLock(async () => {
    if (await readRivalList(owner)) return false;
    const unowned = await readRivalList('');
    if (!unowned || unowned.yourApp?.id !== owner) return false;
    const adoptedList: RivalList = { ...unowned, owner };
    delete adoptedList.yourApp;
    await writeMeta(rivalKeys.list(owner), adoptedList);
    await deleteMeta([rivalKeys.list('')]);
    return true;
  });
  if (adopted) announce('data');
}

/**
 * Move the apps followed with no Growth app (`''`) to this app's list, for a
 * list adoptRivalList could not match to an app because it named none. The
 * app's own list keeps its countries and its apps first; past MAX_RIVALS the
 * rest stay behind.
 */
export async function moveUnownedRivals(owner: string): Promise<void> {
  if (!owner) return;
  await withListLock(async () => {
    const unowned = await readRivalList('');
    if (!unowned || unowned.rivals.length === 0) return;
    const current = (await readRivalList(owner)) ?? { owner, rivals: [], countries: unowned.countries };
    const own = ownAppId(current);
    const taken = new Set(current.rivals.map((rival) => rival.id));
    const room = Math.max(0, MAX_RIVALS - current.rivals.length);
    const moving = unowned.rivals.filter((rival) => !taken.has(rival.id) && rival.id !== own).slice(0, room);
    const movingIds = new Set(moving.map((rival) => rival.id));
    const left = unowned.rivals.filter((rival) => !movingIds.has(rival.id) && !taken.has(rival.id) && rival.id !== own);
    await writeMeta(rivalKeys.list(owner), { ...current, rivals: [...current.rivals, ...moving], checkedAt: undefined });
    if (left.length > 0) await writeMeta(rivalKeys.list(''), { ...unowned, rivals: left });
    else await deleteMeta([rivalKeys.list('')]);
  });
  announce('data');
}

/** Drop what was kept about apps no list mentions any more. */
async function forgetUnfollowed(appIds: string[]): Promise<void> {
  const lists = await allRivalLists();
  const mentioned = new Set(lists.flatMap((list) => [...list.rivals.map((rival) => rival.id), ownAppId(list)]));
  const gone = appIds.filter((id) => !mentioned.has(id));
  await deleteMeta(gone.flatMap((id) => [rivalKeys.app(id), rivalKeys.changes(id), rivalKeys.page(id), rivalKeys.captions(id), rivalKeys.shelf(id)]));
  await forgetPublicReviews(gone);
  await deleteRatingDays(gone);
  if (gone.length) announce('data');
}

// --- what the apps showed ---------------------------------------------------------

export async function readSnapshots(ids: string[]): Promise<Map<string, RivalSnapshot>> {
  const rows = await Promise.all(ids.map((id) => readMeta<RivalSnapshot>(rivalKeys.app(id))));
  const snapshots = new Map<string, RivalSnapshot>();
  rows.forEach((row, index) => {
    if (row && typeof row === 'object' && row.countries) snapshots.set(ids[index], row);
  });
  return snapshots;
}

/** The App Store web pages read for these apps, by app id. */
export async function readStorePages(ids: string[]): Promise<Map<string, StorePageRecord>> {
  const rows = await Promise.all(ids.map((id) => readMeta<StorePageRecord>(rivalKeys.page(id))));
  const out = new Map<string, StorePageRecord>();
  rows.forEach((row, index) => {
    if (row && typeof row === 'object' && row.countries && typeof row.countries === 'object') out.set(ids[index], { ...row, askedAt: row.askedAt ?? {} });
  });
  return out;
}

/** The caption text read on these apps' screenshots, by app id. */
export async function readAppCaptions(ids: string[]): Promise<Map<string, AppCaptions>> {
  const rows = await Promise.all(ids.map((id) => readMeta<AppCaptions>(rivalKeys.captions(id))));
  const out = new Map<string, AppCaptions>();
  rows.forEach((row, index) => {
    if (row && typeof row === 'object' && row.pictures) out.set(ids[index], { pictures: row.pictures, sets: row.sets ?? {} });
  });
  return out;
}

/** Where the user's app shows under You Might Also Like on the followed apps' pages. */
export async function readShelf(ownId: string): Promise<ShelfRecord> {
  const row = await readMeta<ShelfRecord>(rivalKeys.shelf(ownId));
  return row && typeof row === 'object' ? row : {};
}

/**
 * The words of an app's store page in one country, as the competitors checks
 * read them: for the user's app and every followed app. Null when nothing was
 * read there yet. An App Store app's words need its web page read in that
 * country (desktop app), since only the page has the subtitle.
 */
export async function readStorePageText(appId: string, country: string): Promise<StorePageText | null> {
  const territory = country.toUpperCase();
  const [snapshot, pages] = await Promise.all([readMeta<RivalSnapshot>(rivalKeys.app(appId)), readStorePages([appId])]);
  return storePageText(storeOf(appId), snapshot?.countries?.[territory], pages.get(appId)?.countries[territory]);
}

/**
 * The caption text on an app's screenshots in one country, screenshot by
 * screenshot in the store's order: the pictures read so far, each with its
 * caption as one line (empty when the picture has none). Null when no
 * screenshot of that country's set has been read.
 */
export async function readCaptions(appId: string, country: string): Promise<Array<{ url: string; text: string }> | null> {
  const territory = country.toUpperCase();
  const [snapshot, captions] = await Promise.all([readMeta<RivalSnapshot>(rivalKeys.app(appId)), readAppCaptions([appId])]);
  const storefront = snapshot?.countries?.[territory];
  return storefront ? captionsOf(storefront.screenshots, captions.get(appId), CAPTION_READER_VERSION) : null;
}

/** The changes of these apps, newest first. */
export async function readRivalChanges(ids: string[]): Promise<RivalChange[]> {
  const rows = await Promise.all(ids.map((id) => readMeta<RivalChange[]>(rivalKeys.changes(id))));
  return rows
    .flatMap((row) => (Array.isArray(row) ? row : []))
    .sort((a, b) => b.foundAt - a.foundAt);
}

export async function readSeenRivalChanges(): Promise<Set<string>> {
  return new Set((await readMeta<string[]>(rivalKeys.seen)) ?? []);
}

/** The user has these changes in front of them. */
export async function markRivalChangesSeen(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  const stored = (await readMeta<string[]>(rivalKeys.seen)) ?? [];
  const seen = new Set(stored);
  const before = seen.size;
  ids.forEach((id) => seen.add(id));
  if (seen.size === before) return;
  await writeMeta(rivalKeys.seen, Array.from(seen).slice(-MAX_SEEN_KEPT));
  announce('data');
}

export interface RivalNews {
  owner: string;
  change: RivalChange;
  /** The app's name, as the list has it. */
  name: string;
}

/** New screenshots of followed apps that the user has not seen, newest first. */
export async function unseenRivalNews(now = Date.now()): Promise<RivalNews[]> {
  const [lists, seen] = await Promise.all([allRivalLists(), readSeenRivalChanges()]);
  const news: RivalNews[] = [];
  for (const list of lists) {
    for (const change of await readRivalChanges(list.rivals.map((rival) => rival.id))) {
      if (!isScreenshotChange(change) || seen.has(change.id) || now - change.foundAt > RIVAL_NEWS_DAYS * DAY_MS) continue;
      news.push({ owner: list.owner, change, name: list.rivals.find((rival) => rival.id === change.appId)?.name ?? '' });
    }
  }
  return news.sort((a, b) => b.change.foundAt - a.change.foundAt);
}

// --- checks --------------------------------------------------------------------------

export interface RivalCheckResult {
  changes: RivalChange[];
  /** Countries that answered, for one app at least. */
  countries: number;
  /**
   * Countries short of an answer from a store, for one app at least: those
   * where the store failed, and those left unasked after it stopped. The
   * same count the list keeps for each store (RivalList.trouble).
   */
  failed: number;
  /** The stores short of an answer somewhere. */
  failedStores: GrowthStore[];
  /** A Google Play page came back without the details where Growth reads them. */
  unreadable: boolean;
  /** Another window was checking, and this call did not wait for it. */
  skipped?: boolean;
}

export interface RivalCheckOptions {
  signal?: AbortSignal;
  /** Look this country up first: the one on screen. */
  first?: string;
  /** Wait for a check running in another window rather than skip. The background pass does not wait. */
  wait?: boolean;
  /**
   * Check these apps only, such as an app just followed or the apps of a
   * store that left gaps. Unless these are all the list's apps, the list's
   * time of check stays as it was, so the next full check comes when it
   * would have.
   */
  only?: string[];
  /**
   * A check nobody pressed Check now for: the screen's when the list is due,
   * or the background pass's. Once it holds the lock it looks again whether
   * the list still wants it (stillWanted).
   */
  onItsOwn?: boolean;
}

const NOTHING: RivalCheckResult = { changes: [], countries: 0, failed: 0, failedStores: [], unreadable: false };

const running = new Map<string, { work: Promise<RivalCheckResult>; stop: AbortController; only?: string[] }>();

/** Whether a check of this list runs in this window. */
export function isCheckingRivals(owner: string): boolean {
  return running.has(owner);
}

/** Stop presses by list, so a call waiting its turn behind a check ends with that check. */
const stopsOf = new Map<string, number>();

/**
 * Stop the check of this list running in this window, whoever started it, and
 * any call waiting its turn. What came back so far is kept, and nothing checks
 * the list again on its own for an hour (userStops.ts).
 */
export function stopRivalCheck(owner: string): void {
  stopsOf.set(owner, (stopsOf.get(owner) ?? 0) + 1);
  noteUserStop('rivals', owner);
  running.get(owner)?.stop.abort();
}

function isAbort(error: unknown, signal?: AbortSignal): boolean {
  return (error as Error)?.name === 'AbortError' || !!signal?.aborted;
}

/**
 * Look a list's apps up in its countries. A second call in this window joins
 * the check running when that check covers it, and runs after it otherwise;
 * Stop (stopRivalCheck, or the caller's signal) keeps what came back.
 */
export function checkRivals(owner: string, options: RivalCheckOptions = {}): Promise<RivalCheckResult> {
  const existing = running.get(owner);
  if (existing) {
    const narrow = existing.only;
    if (!narrow || options.only?.every((id) => narrow.includes(id))) return existing.work;
    // A Stop pressed while this call waited its turn ends it too (the eighth audit's review).
    const stops = stopsOf.get(owner) ?? 0;
    return existing.work
      .catch(() => undefined)
      .then(() => {
        if ((stopsOf.get(owner) ?? 0) !== stops) throw new DOMException('The competitor check was stopped', 'AbortError');
        return checkRivals(owner, options);
      });
  }
  // A caller that stopped while it waited: its signal fired before the listener below.
  if (options.signal?.aborted) return Promise.reject(new DOMException('The competitor check was stopped', 'AbortError'));
  const stop = new AbortController();
  const onAbort = () => stop.abort();
  options.signal?.addEventListener('abort', onAbort, { once: true });
  const locks = webLocks();
  const task = async (): Promise<RivalCheckResult> => {
    if (options.onItsOwn && !(await stillWanted(owner, options.only))) return { ...NOTHING, skipped: true };
    return runCheck(owner, stop.signal, options.first, options.only);
  };
  const work = (
    locks
      ? requestLock(
          locks,
          'osg-growth-rival-check',
          // Waiting shows on the screen, with Stop, then starting once the
          // other check ends, until this check's own count replaces it (tenth audit).
          {
            wait: options.wait,
            signal: stop.signal,
            waiting: () => setChecking(owner, { done: 0, total: 0, waiting: true }),
            started: () => setChecking(owner, { done: 0, total: 0, starting: true }),
          },
          (lock) => (lock ? task() : Promise.resolve<RivalCheckResult>({ ...NOTHING, skipped: true }))
        )
      : task()
  ).finally(() => {
    options.signal?.removeEventListener('abort', onAbort);
    running.delete(owner);
    // Stopped while it waited or started, or nothing to look up once it could start.
    const state = checks.get(owner);
    if (state?.waiting || state?.starting) setChecking(owner, null);
  });
  running.set(owner, { work, stop, only: options.only });
  return work;
}

/**
 * The check a screen starts because a list looks due. It joins a check of the
 * list running in this window, and otherwise reads the list again first. A
 * screen's copy of a list can be out of date: a read that began before a check
 * wrote its time can land after that check ended, and a check started on that
 * copy looks every app up a second time. A list the user stopped within the
 * hour waits, in any window.
 */
export async function checkRivalsIfDue(owner: string, options: RivalCheckOptions = {}): Promise<RivalCheckResult> {
  if (await stoppedLately('rivals', owner)) return { ...NOTHING, skipped: true };
  if (running.has(owner)) return checkRivals(owner, { ...options, onItsOwn: true });
  const list = await readRivalList(owner);
  if (!list || !isRivalListDue(list)) return { ...NOTHING, skipped: true };
  return checkRivals(owner, { ...options, onItsOwn: true });
}

/**
 * For a check that starts on its own, once it holds the lock: whether the
 * list still wants it. Not if the user stopped a check of it within the hour,
 * in any window, nor once another window has checked it. The screen and the
 * background pass looked only before they asked for the lock, so a Stop in
 * another window in between was missed, and the check went ahead (the twelfth
 * audit). `only` is a retry of the stores that left gaps.
 */
async function stillWanted(owner: string, only?: string[]): Promise<boolean> {
  if (await stoppedLately('rivals', owner)) return false;
  const list = await readRivalList(owner);
  if (!list || list.rivals.length === 0) return false;
  if (isRivalListDue(list)) return true;
  return !!only && rivalRetryIds(list).some((id) => only.includes(id));
}

/** One store's part of a check. */
interface StoreRun {
  ids: string[];
  /** Requests that got nothing, one after another. */
  inARow: number;
  /** Three in a row is a refusal (or pages Growth cannot read): the store is left alone for the rest of the check. */
  stopped: boolean;
  answered: number;
  /** Countries where the store answered for every app it was asked about. */
  complete: number;
  unreadable: boolean;
}

function storeRun(ids: string[]): StoreRun {
  return { ids, inARow: 0, stopped: ids.length === 0, answered: 0, complete: 0, unreadable: false };
}

/** Every app a list compares: the ones followed, and the user's own. */
function listedIds(list: RivalList): string[] {
  const own = ownAppId(list);
  return Array.from(new Set([...list.rivals.map((rival) => rival.id), ...(own ? [own] : [])]));
}

/** The stores this build can ask: Google Play pages need the desktop app's HTTP client (playPage.ts). */
function canAsk(store: GrowthStore): boolean {
  return store === 'appstore' || canReadGooglePlay();
}

async function runCheck(owner: string, signal: AbortSignal, first?: string, only?: string[]): Promise<RivalCheckResult> {
  const list = await readRivalList(owner);
  if (!list || list.rivals.length === 0) return NOTHING;
  const own = ownAppId(list);
  const listed = listedIds(list);
  const wanted = only ? listed.filter((id) => only.includes(id)) : listed;
  const apple = storeRun(wanted.filter((id) => storeOf(id) === 'appstore'));
  // The web build leaves Google Play apps unchecked.
  const play = storeRun(canAsk('playstore') ? wanted.filter((id) => storeOf(id) === 'playstore') : []);
  const ids = [...apple.ids, ...play.ids];
  if (ids.length === 0) return NOTHING;
  const listCountries = list.countries.length > 0 ? list.countries : DEFAULT_RIVAL_COUNTRIES;
  const countries = first && listCountries.includes(first) ? [first, ...listCountries.filter((code) => code !== first)] : listCountries;

  const snapshots = await readSnapshots(ids);
  for (const id of ids) if (!snapshots.has(id)) snapshots.set(id, { id, countries: {}, checkedAt: 0 });
  const found = new Map<string, CountryChange[]>();
  const startedAt = Date.now();
  let pages: PageStep | null = null;
  let answered = 0;
  /** Countries where every store asked answered for every app. */
  let complete = 0;
  let lastError: unknown = null;
  let changes: RivalChange[] = [];

  const failure = (run: StoreRun, error: unknown, what: string) => {
    console.error(what, error);
    if (error instanceof PlayPageUnreadable) run.unreadable = true;
    run.inARow += 1;
    lastError = error;
    if (run.inARow >= 3) run.stopped = true;
  };

  setChecking(owner, { done: 0, total: countries.length });
  try {
    for (const [index, territory] of countries.entries()) {
      if (apple.stopped && play.stopped) break;
      // Null: the store answered, without the app there.
      const answers = new Map<string, RivalStorefront | null>();
      // A Stop ends the asking but not what came back before it: the answers
      // in are saved below, then the Stop goes on. A country was saved only
      // once both stores had answered, so a Stop on a Google Play page lost
      // the App Store's answer (the tenth audit).
      let stoppedBy: unknown = null;
      let appleAnswered = false;
      if (!apple.stopped) {
        try {
          const sold = await lookupStorefronts(apple.ids, territory, { signal });
          for (const id of apple.ids) answers.set(id, sold.get(id) ?? null);
          apple.inARow = 0;
          apple.answered += 1;
          apple.complete += 1;
          appleAnswered = true;
        } catch (error) {
          if (isAbort(error, signal)) stoppedBy = error;
          else failure(apple, error, `Looking up the competitors in ${territory} failed`);
        }
      }
      let playGaps = 0;
      const playReviews = new Map<string, PublicReview[]>();
      for (const id of play.ids) {
        if (stoppedBy) break;
        if (play.stopped) {
          playGaps += 1;
          continue;
        }
        try {
          const page = await fetchPlayPage(packageOf(id)!, territory, { signal });
          answers.set(id, page?.storefront ?? null);
          if (page && page.reviews.length > 0) playReviews.set(id, page.reviews);
          play.inARow = 0;
          play.answered += 1;
        } catch (error) {
          if (isAbort(error, signal)) {
            stoppedBy = error;
            break;
          }
          failure(play, error, `Reading the Google Play page of ${packageOf(id)} in ${territory} failed`);
          playGaps += 1;
        }
      }
      if (play.ids.length > 0 && playGaps === 0) play.complete += 1;
      if (answers.size > 0) answered += 1;
      if ((apple.ids.length === 0 || appleAnswered) && playGaps === 0) complete += 1;
      const now = Date.now();
      for (const [id, next] of answers) {
        const snapshot = snapshots.get(id)!;
        const previous = snapshot.countries[territory];
        if (!next) {
          // Not there, as far as this answer goes. A country that had the
          // app keeps what it showed: seenAt says when that was.
          if (previous === undefined) snapshot.countries[territory] = null;
          else if (previous) snapshot.countries[territory] = { ...previous, missingAt: now };
          continue;
        }
        const result = diffStorefront(previous, next);
        snapshot.countries[territory] = result.kept;
        if (id !== own && result.changes.length > 0) found.set(id, [...(found.get(id) ?? []), ...result.changes]);
      }
      if (answers.size > 0) {
        await Promise.all(Array.from(answers.keys()).map((id) => writeMeta(rivalKeys.app(id), { ...snapshots.get(id)!, checkedAt: now })));
        // Each answer is also a day in the app's ratings history, and a Google
        // Play page brings the reviews it shows first.
        for (const [id, next] of answers) {
          if (next?.rating === null || next?.rating === undefined) continue;
          await recordRatings(
            id,
            todaysReadings({
              [territory]: {
                average: next.rating,
                count: next.ratingCount,
                ...(next.stars ? { stars: next.stars } : {}),
                ...(next.version ? { version: next.version } : {}),
                at: now,
              },
            })
          );
        }
        for (const [id, reviews] of playReviews) await savePublicReviews(id, territory, reviews, { pages: 1, complete: true, newest: true });
        announce('data');
      }
      if (stoppedBy) throw stoppedBy;
      setChecking(owner, { done: index + 1, total: countries.length });
    }
    // The App Store web pages and the caption text come after every lookup,
    // so neither holds back the screenshots and prices. Their home is the
    // list's first country, whichever one the screen shows.
    pages = await readPages(owner, apple.ids, own, listCountries[0], signal, found);
    await readCaptionsStep(owner, ids, own, listCountries[0], snapshots, signal, found);
  } finally {
    setChecking(owner, null);
    // Changes found before a Stop are kept: the answers they came from are written already.
    changes = await recordChanges(found, startedAt);
  }

  const now = Date.now();
  await changeList(owner, (current) => {
    const next = { ...current };
    // A check of a few apps leaves the list's time alone: the others were not looked at.
    if (wanted.length === listed.length) {
      if (answered > 0) {
        next.checkedAt = now;
        delete next.failedAt;
      } else {
        next.failedAt = now;
      }
    }
    // A store with a country short of an answer is asked again within the
    // hour (rivalRetryIds), even when the other store answered everywhere.
    // Its gaps are forgotten only after a check that asked about every app of
    // the store, in every country, and got every answer.
    const trouble: Partial<Record<GrowthStore, StoreTrouble>> = { ...current.trouble };
    for (const [store, run] of [['appstore', apple], ['playstore', play]] as const) {
      if (run.ids.length === 0) continue;
      const gaps = countries.length - run.complete;
      if (gaps > 0) trouble[store] = { at: now, countries: gaps, unreadable: run.unreadable };
      else if (listedIds(current).every((id) => storeOf(id) !== store || run.ids.includes(id))) delete trouble[store];
    }
    if (Object.keys(trouble).length > 0) next.trouble = trouble;
    else delete next.trouble;
    // Pages a check could not get are told until a check of every App Store
    // app gets every page it asks for; a check of one app adds its gaps only.
    if (pages && pages.failed > 0) {
      next.pageTrouble = { at: now, failed: pages.failed, refused: pages.refused, unreadable: pages.unreadable } satisfies PageTrouble;
    } else if (pages && wanted.length === listed.length) {
      delete next.pageTrouble;
    }
    return next;
  });
  // An app unfollowed while the check ran was written again above.
  await forgetUnfollowed(ids);
  if (answered === 0 && lastError) throw lastError;
  const short = (run: StoreRun) => run.ids.length > 0 && run.complete < countries.length;
  const failedStores: GrowthStore[] = [...(short(apple) ? (['appstore'] as const) : []), ...(short(play) ? (['playstore'] as const) : [])];
  // Countries never reached, when both stores stopped, are short of an answer too.
  return { changes, countries: answered, failed: countries.length - complete, failedStores, unreadable: play.unreadable };
}

// --- App Store web pages and caption text ----------------------------------------------

/** What a check's look at the App Store web pages came to. */
interface PageStep {
  /** Pages asked for. */
  asked: number;
  /** Pages asked for and not got, and those left unasked after the step stopped. */
  failed: number;
  refused: boolean;
  unreadable: boolean;
}

/**
 * The countries Keywords tracks for a list's app, other than `home`: where
 * the App Store web pages are read once a week. Read from the stored list
 * itself, since keywordWatch.ts imports this file.
 */
async function keywordCountries(owner: string, home: string): Promise<string[]> {
  const list = await readMeta<{ countries?: unknown }>(`keywords:list:${owner}`);
  const codes = Array.isArray(list?.countries) ? list.countries.filter((code): code is string => typeof code === 'string') : [];
  return Array.from(new Set(codes.map((code) => code.toUpperCase()))).filter((code) => code !== home && TERRITORY_CODES.includes(code));
}

/**
 * Read the App Store web pages a check owes (rivalPages.ts), record what
 * changed on the followed apps' pages, and where the user's App Store app
 * shows under their You Might Also Like. Desktop app only. A 403 stops the
 * step at once: the App Store refused, and asking again would not change that.
 */
async function readPages(
  owner: string,
  appleIds: string[],
  own: string | null,
  home: string,
  signal: AbortSignal,
  found: Map<string, CountryChange[]>
): Promise<PageStep | null> {
  if (!canReadAppStorePages() || appleIds.length === 0) return null;
  const records = await readStorePages(appleIds);
  const due = pagesDue(appleIds, records, home, await keywordCountries(owner, home), Date.now());
  const step: PageStep = { asked: 0, failed: 0, refused: false, unreadable: false };
  if (due.length === 0) return step;
  const ownApple = own && storeOf(own) === 'appstore' ? own : null;
  const shelf = ownApple ? await readShelf(ownApple) : null;
  let inARow = 0;
  try {
    for (const [index, { id, territory }] of due.entries()) {
      if (step.refused || inARow >= 3) {
        step.failed += due.length - index;
        break;
      }
      setChecking(owner, { done: index, total: due.length, phase: 'pages' });
      step.asked += 1;
      try {
        const page = await fetchAppStorePage(id, territory, { signal });
        const record = records.get(id) ?? { id, countries: {}, askedAt: {} };
        if (page && id !== own) {
          const changes = diffAppStorePage(record.countries[territory], page);
          if (changes.length > 0) found.set(id, [...(found.get(id) ?? []), ...changes]);
        }
        const next: StorePageRecord = { ...record, countries: { ...record.countries, [territory]: page }, askedAt: { ...record.askedAt, [territory]: Date.now() } };
        records.set(id, next);
        await writeMeta(rivalKeys.page(id), next);
        if (shelf && ownApple && page && territory === home && id !== ownApple) shelf[id] = nextPresence(shelf[id], page, ownApple);
        inARow = 0;
        announce('data');
      } catch (error) {
        if (isAbort(error, signal)) throw error;
        console.error(`Reading the App Store page of app ${id} in ${territory} failed`, error);
        step.failed += 1;
        inARow += 1;
        if (error instanceof AppStorePageRefused) step.refused = true;
        if (error instanceof AppStorePageUnreadable) step.unreadable = true;
      }
    }
  } finally {
    if (shelf && ownApple) await writeMeta(rivalKeys.shelf(ownApple), shelf);
  }
  return step;
}

/**
 * Read the caption text on the screenshots of every app in the list's first
 * country that are not read yet, the user's app first, up to
 * CAPTIONS_PER_CHECK pictures; then record a change of caption text for a
 * followed app whose new set is all read. A Mac in the desktop app only.
 */
async function readCaptionsStep(
  owner: string,
  ids: string[],
  own: string | null,
  home: string,
  snapshots: Map<string, RivalSnapshot>,
  signal: AbortSignal,
  found: Map<string, CountryChange[]>
): Promise<void> {
  if (ids.length === 0 || !(await canReadCaptions())) return;
  const stored = await readAppCaptions(ids);
  const order = own && ids.includes(own) ? [own, ...ids.filter((id) => id !== own)] : ids;
  const setOf = (id: string) => snapshots.get(id)?.countries[home]?.screenshots ?? [];
  const work = order
    .flatMap((id) => captionsDue(setOf(id), stored.get(id) ?? emptyCaptions(), CAPTION_READER_VERSION).map((url) => ({ id, url })))
    .slice(0, CAPTIONS_PER_CHECK);
  let done = 0;
  let inARow = 0;
  // The pictures read before a Stop are saved with their app's, as the
  // country answers are (the tenth audit's sweep): a Stop used to lose every
  // picture of the app being read.
  let stoppedBy: unknown = null;
  for (const id of order) {
    const shots = setOf(id);
    if (shots.length === 0) continue;
    const captions = stored.get(id) ?? emptyCaptions();
    for (const { url } of work.filter((item) => item.id === id)) {
      if (inARow >= 3) break;
      setChecking(owner, { done, total: work.length, phase: 'captions' });
      try {
        const lines = await readCaption(url, home, signal);
        captions.pictures[assetKey(url)] = { lines, readAt: Date.now(), v: CAPTION_READER_VERSION };
        inARow = 0;
      } catch (error) {
        if (isAbort(error, signal)) {
          stoppedBy = error;
          break;
        }
        console.error('Reading the text on a screenshot failed', error);
        inARow += 1;
      }
      done += 1;
    }
    // A set is compared once every picture of it is read.
    const keys = Array.from(new Set(shots.slice(0, CAPTION_SHOTS).map(assetKey).filter(Boolean)));
    if (keys.length > 0 && captionsDue(shots, captions, CAPTION_READER_VERSION).length === 0) {
      const change = captionSetChange(captions.sets[home]?.keys, keys, captions, home, CAPTION_READER_VERSION);
      if (change && id !== own) found.set(id, [...(found.get(id) ?? []), change]);
      captions.sets = { ...captions.sets, [home]: { keys, at: Date.now() } };
    }
    const showing = new Set(
      Object.values(snapshots.get(id)?.countries ?? {}).flatMap((storefront) => (storefront ? [...storefront.screenshots, ...storefront.ipadScreenshots].map(assetKey) : []))
    );
    await writeMeta(rivalKeys.captions(id), pruneCaptions(captions, showing, Date.now()));
    announce('data');
    if (stoppedBy) throw stoppedBy;
  }
}

async function recordChanges(found: Map<string, CountryChange[]>, foundAt: number): Promise<RivalChange[]> {
  const all: RivalChange[] = [];
  for (const [appId, list] of found) {
    const grouped = groupChanges(appId, list, foundAt);
    const kept = (await readMeta<RivalChange[]>(rivalKeys.changes(appId))) ?? [];
    await writeMeta(rivalKeys.changes(appId), [...grouped, ...kept].slice(0, MAX_CHANGES_KEPT));
    all.push(...grouped);
  }
  if (all.length > 0) {
    announce('data');
    const screenshots = all.filter(isScreenshotChange);
    if (screenshots.length > 0) foundListeners.forEach((listener) => listener(screenshots));
  }
  return all;
}

/**
 * Whether a list is due a check: it follows an app, and its last answers are
 * older than the check interval. Not for an hour after the user stopped a
 * check of it in this window; checkRivalsIfDue and the background pass also
 * read the Stop the other windows stored.
 */
export function isRivalListDue(list: RivalList, now = Date.now()): boolean {
  if (list.rivals.length === 0) return false;
  if (list.failedAt && now - list.failedAt < RETRY_AFTER_FAILURE_MS) return false;
  if (stoppedHere('rivals', list.owner, now)) return false;
  return !list.checkedAt || now - list.checkedAt >= RIVAL_CHECK_EVERY_MS;
}

/**
 * The apps to look at again because their store left gaps in the last check
 * of them, once RETRY_AFTER_FAILURE_MS has passed: that store's apps only,
 * so a store that answered everywhere is not asked twice. Empty when nothing
 * waits for a retry.
 */
export function rivalRetryIds(list: RivalList, now = Date.now()): string[] {
  const stores = (Object.keys(list.trouble ?? {}) as GrowthStore[]).filter((store) => {
    const trouble = list.trouble?.[store];
    return !!trouble && canAsk(store) && now - trouble.at >= RETRY_AFTER_FAILURE_MS;
  });
  return stores.length > 0 ? listedIds(list).filter((id) => stores.includes(storeOf(id))) : [];
}

/**
 * One background pass: check every list that is due, and retry the stores
 * that left gaps, one list after another. A list the user stopped within the
 * hour is left alone, retries too.
 */
export async function runRivalPass(options: { signal?: AbortSignal } = {}): Promise<void> {
  const now = Date.now();
  const work = (await allRivalLists())
    .map((list) => ({ list, retry: isRivalListDue(list, now) ? null : rivalRetryIds(list, now) }))
    .filter(({ list, retry }) => list.rivals.length > 0 && (!retry || retry.length > 0));
  for (const { list, retry } of work) {
    if (options.signal?.aborted) return;
    if (await stoppedLately('rivals', list.owner)) continue;
    try {
      await checkRivals(list.owner, { signal: options.signal, onItsOwn: true, ...(retry ? { only: retry } : {}) });
    } catch (error) {
      if (isAbort(error, options.signal)) return;
      console.error('The competitors check failed', error);
    }
  }
}
