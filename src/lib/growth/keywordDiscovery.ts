// Discovery: phrases the user's app already ranks for that the user does not
// track yet, found by a weekly job, per keyword list and country.
//
// The candidates come from four places, as the stores would read them:
//
//   listing       phrases of one to three words from the store page fields the
//                 country reads (App Store: name, subtitle, keywords; Google
//                 Play: title and short description), and pairs of words from
//                 two fields, since the App Store puts words from its fields
//                 together
//   suggestions   what the store suggests as the tracked keywords are typed
//                 (storeSuggest.ts, the desktop app only)
//   reviews       phrases repeated in bad reviews of the app and of the apps
//                 followed (reviewPhrases.ts)
//   competitors   the words and phrases in the names of the apps followed
//
// Each candidate costs one store search, so a country spends at most
// DISCOVERY_WEEKLY_SEARCHES a week, and the searches go through the same
// pacing as the keyword checks (lookupTurn, playTurn). A found phrase is
// checked again after RECHECK_AFTER_DAYS. What the job found is kept in the
// growth database (`keywords:discovery:<owner>:<country>`), which "Remove the
// data" keeps, as it keeps every `keywords:` row: no store can say again what
// ranked last month. The user tracks or dismisses each phrase; a dismissed
// phrase is never searched again.
//
// One job runs at a time in the whole browser (a Web Lock), like the keyword
// checks. The background pass skips when another window runs one; Look now
// waits for it. Three failures in a row end a run, and the pass waits an hour.

import { addDays, today as todayOf, weekStart } from './dates';
import { lockOptions, throwIfAborted } from './http';
import { readListing, readMeta, readReviews, writeMeta } from './db';
import { listingLocaleFor, nameIdeas, normalizeTerm, rankIn, type KeywordList, type KeywordSearch } from './keywords';
import { allKeywordLists, keywordAppOf, readKeywordList, sameStore, searchFor } from './keywordWatch';
import { splitKeywords, wordsOf, writtenWithoutSpaces } from './listingChecks';
import { readPublicReviews } from './publicReviews';
import { fromPublicReview, fromStoreReview, reviewPhrases, type PhraseReview } from './reviewPhrases';
import { readRivalList } from './rivalWatch';
import { storeOf, type GrowthStore } from './stores';
import { canSuggest, storeSuggestions } from './storeSuggest';
import { listingLanguageFor } from './territories';
import type { DayString, ListingLocale, StoreReview } from './types';
import { noteUserStop, stoppedLately } from './userStops';

/** Searches one country may spend a week. Apple asks for 20 a minute, so this is a minute and a half. */
export const DISCOVERY_WEEKLY_SEARCHES = 30;
/** A phrase checked this long ago is checked again when the week's searches allow. */
export const RECHECK_AFTER_DAYS = 28;
/** Candidates kept waiting per country. */
const MAX_WAITING = 120;
/**
 * Phrases kept per country. New candidates get their room before they join:
 * the oldest not found phrases go first, then the oldest dismissed or ranked
 * ones, then the oldest still waiting. A tracked phrase stays.
 */
export const MAX_KEPT = 400;
/** Dismissed phrases remembered by name after they made room, so they never come back as candidates. */
const MAX_PAST_DISMISSED = 2000;
/** Tracked keywords asked about for store suggestions per run. */
const SUGGEST_SEEDS = 5;
const FAILURES_IN_A_ROW = 3;
const RETRY_AFTER_FAILURE_MS = 3_600_000;

export type DiscoverySource = 'listing' | 'suggestions' | 'reviews' | 'competitors';
export type DiscoveryState = 'waiting' | 'ranked' | 'not-found' | 'dismissed' | 'tracked';

/** Where a phrase came from, for the chip beside it. */
export const DISCOVERY_SOURCE_LABELS: Record<DiscoverySource, string> = {
  listing: 'Your store page',
  suggestions: 'Store suggestions',
  reviews: 'Reviews',
  competitors: 'Competitors',
};

export interface DiscoveredTerm {
  term: string;
  sources: DiscoverySource[];
  state: DiscoveryState;
  /** When it became a candidate, in ms. */
  addedAt: number;
  /** From the newest search: 1 is first, null not found. Absent before the first search. */
  rank?: number | null;
  /** How many apps that search listed. */
  total?: number;
  /** When that search was answered, in ms. */
  checkedAt?: number;
  /** The app the search put first. */
  first?: { id: string; name: string } | null;
}

/** What discovery keeps for one list in one country. */
export interface DiscoveryRecord {
  owner: string;
  country: string;
  /** The Monday of the week `used` counts for. */
  week: DayString;
  /** Searches spent that week. */
  used: number;
  /** By term. */
  terms: Record<string, DiscoveredTerm>;
  /** When a run last finished, in ms. */
  ranAt?: number;
  /** When a run last got no answer, so the next one waits an hour. */
  failedAt?: number;
  /** A run stopped before it searched everything it planned, so the pass carries on this week. */
  unfinished?: boolean;
  /** Dismissed phrases that left `terms` to make room, oldest first: never candidates again. */
  pastDismissed?: string[];
}

export function emptyDiscovery(owner: string, country: string, day: DayString): DiscoveryRecord {
  return { owner, country, week: weekStart(day), used: 0, terms: {} };
}

// --- candidates ------------------------------------------------------------------------

/** Separators inside a field: "Ludo King: Board Game" is two phrases, never "king board". */
const PARTS = /[:|\u{2022}\u{B7},()[\]!?/\\\u{2013}\u{2014}+&\u{30FB}\u{FF65}\u{FF5C}\u{FF1A}\u{FF0C}\u{3001}]+|\s-\s/u;

/** Phrases of one to three consecutive words of a field, never across a separator. */
function fieldPhrases(text: string, locale: string): string[][] {
  const out: string[][] = [];
  for (const part of text.split(PARTS)) {
    const words = wordsOf(part, locale).filter((word) => !/^\d+$/.test(word));
    for (let start = 0; start < words.length; start += 1) {
      for (let length = 1; length <= 3 && start + length <= words.length; length += 1) out.push(words.slice(start, start + length));
    }
  }
  return out;
}

/**
 * The phrases a store page can rank for, natural ones first: phrases written
 * in the name or subtitle (title or short description on Google Play), each
 * entry of the keywords field, then pairs of words from two fields, which the
 * App Store matches too. Pairs keep the order their words first appear in.
 */
export function listingCombos(locale: Pick<ListingLocale, 'locale' | 'name' | 'subtitle' | 'keywords'>, store: GrowthStore, limit = 80): string[] {
  const out: string[] = [];
  const add = (term: string) => {
    const clean = normalizeTerm(term);
    if (clean && /[\p{L}]/u.test(clean) && !out.includes(clean)) out.push(clean);
  };
  const entries = store === 'appstore' ? splitKeywords(locale.keywords) : [];
  if (writtenWithoutSpaces(locale.locale)) {
    // No words to pair up: the field's own phrases, as written.
    for (const field of [locale.name, locale.subtitle]) for (const part of field.split(PARTS)) if (Array.from(part.trim()).length >= 2) add(part);
    entries.forEach(add);
    return out.slice(0, limit);
  }
  for (const field of [locale.name, locale.subtitle]) for (const phrase of fieldPhrases(field, locale.locale)) add(phrase.join(' '));
  entries.forEach(add);
  const fields = [locale.name, locale.subtitle, ...(store === 'appstore' ? [locale.keywords] : [])].map((text) =>
    Array.from(new Set(wordsOf(text, locale.locale).filter((word) => !/^\d+$/.test(word))))
  );
  for (let a = 0; a < fields.length; a += 1) {
    for (let b = a + 1; b < fields.length; b += 1) {
      for (const first of fields[a]) {
        for (const second of fields[b]) if (first !== second) add(`${first} ${second}`);
      }
    }
  }
  return out.slice(0, limit);
}

/** A listing combination as a keyword idea, with the fields its words come from. */
export interface ComboIdea {
  term: string;
  why: string;
}

/**
 * The store page's combinations the user does not track yet, for the Ideas
 * list: each says which fields its words are in ("From your name and
 * keywords"). A field holds a word when the field's words include it.
 */
export function combinationIdeas(
  locale: Pick<ListingLocale, 'locale' | 'name' | 'subtitle' | 'keywords'>,
  store: GrowthStore,
  exclude: Set<string>,
  limit = 12
): ComboIdea[] {
  const fields: Array<[string, string]> =
    store === 'appstore'
      ? [
          ['name', locale.name],
          ['subtitle', locale.subtitle],
          ['keywords', locale.keywords],
        ]
      : [
          ['title', locale.name],
          ['short description', locale.subtitle],
        ];
  const spaced = !writtenWithoutSpaces(locale.locale);
  const words = fields.map(([label, text]) => ({ label, text: text.toLowerCase(), words: new Set(spaced ? wordsOf(text, locale.locale) : []) }));
  return listingCombos(locale, store, 200)
    .filter((term) => !exclude.has(term))
    .slice(0, limit)
    .map((term) => {
      const parts = spaced ? term.split(' ') : [term];
      const from = words.filter((field) => parts.some((part) => (spaced ? field.words.has(part) : field.text.includes(part)))).map((field) => field.label);
      const named = from.length <= 1 ? from[0] ?? 'store page' : `${from.slice(0, -1).join(', ')} and ${from[from.length - 1]}`;
      return { term, why: `From your ${named}` };
    });
}

export interface Candidate {
  term: string;
  sources: DiscoverySource[];
}

export interface CandidateInputs {
  /** The store page language the country reads, when Growth has the store page. */
  locale: Pick<ListingLocale, 'locale' | 'name' | 'subtitle' | 'keywords'> | null;
  /** The app's name, for a list without a store page (the web build). */
  appName?: string;
  store: GrowthStore;
  /** The language words are split by when there is no store page. */
  language: string;
  suggestions?: string[];
  reviewPhrases?: string[];
  competitorNames?: string[];
  /** Keywords tracked now, which are never candidates. */
  tracked: Set<string>;
}

/** Sources in the order a phrase's chips show them. */
const SOURCE_ORDER: DiscoverySource[] = ['listing', 'suggestions', 'reviews', 'competitors'];

/**
 * Every candidate once, the sources taking turns so one source never fills a
 * week's searches: two new phrases from the store page, two suggestions, one
 * review phrase, one competitor phrase, and round again. A phrase another
 * source gave already only gains that source.
 */
/** The store page's phrases, or the app name's without a store page. */
function listingPhrases(inputs: Pick<CandidateInputs, 'locale' | 'appName' | 'store' | 'language'>): string[] {
  if (inputs.locale) return listingCombos(inputs.locale, inputs.store);
  return inputs.appName ? listingCombos({ locale: inputs.language, name: inputs.appName, subtitle: '', keywords: '' }, inputs.store) : [];
}

export function discoveryCandidates(inputs: CandidateInputs): Candidate[] {
  const pools: Record<DiscoverySource, string[]> = {
    listing: listingPhrases(inputs),
    suggestions: (inputs.suggestions ?? []).map(normalizeTerm),
    reviews: (inputs.reviewPhrases ?? []).map(normalizeTerm),
    competitors: nameIdeas(inputs.competitorNames ?? [], inputs.locale?.locale ?? inputs.language, new Set(), 1, 40).map((idea) => idea.term),
  };
  const turns: Array<[DiscoverySource, number]> = [
    ['listing', 2],
    ['suggestions', 2],
    ['reviews', 1],
    ['competitors', 1],
  ];
  const byTerm = new Map<string, Candidate>();
  const order: string[] = [];
  /** Adds the phrase, and says whether it was new. */
  const take = (source: DiscoverySource, term: string): boolean => {
    if (!term || inputs.tracked.has(term)) return false;
    const known = byTerm.get(term);
    if (known) {
      if (!known.sources.includes(source)) known.sources = SOURCE_ORDER.filter((each) => each === source || known.sources.includes(each));
      return false;
    }
    byTerm.set(term, { term, sources: [source] });
    order.push(term);
    return true;
  };
  const cursor: Record<DiscoverySource, number> = { listing: 0, suggestions: 0, reviews: 0, competitors: 0 };
  let more = true;
  while (more) {
    more = false;
    for (const [source, count] of turns) {
      let added = 0;
      while (added < count && cursor[source] < pools[source].length) {
        if (take(source, pools[source][cursor[source]])) added += 1;
        cursor[source] += 1;
      }
      if (cursor[source] < pools[source].length) more = true;
    }
  }
  return order.map((term) => byTerm.get(term)!);
}

// --- the record ------------------------------------------------------------------------

/** Searches spent in the week of `day`. */
export function usedThisWeek(record: Pick<DiscoveryRecord, 'week' | 'used'>, day: DayString): number {
  return record.week === weekStart(day) ? record.used : 0;
}

export function remainingSearches(record: Pick<DiscoveryRecord, 'week' | 'used'>, day: DayString, budget = DISCOVERY_WEEKLY_SEARCHES): number {
  return Math.max(0, budget - usedThisWeek(record, day));
}

/** The state a phrase goes back to when the user restores or stops tracking it. */
function checkedState(entry: Pick<DiscoveredTerm, 'rank'>): DiscoveryState {
  return entry.rank === undefined ? 'waiting' : entry.rank === null ? 'not-found' : 'ranked';
}

/** The order phrases make room in, lowest first, the oldest first within each. A tracked phrase never does. */
const ROOM_ORDER: Record<DiscoveryState, number> = { 'not-found': 0, dismissed: 1, ranked: 1, waiting: 2, tracked: 3 };

/**
 * New candidates join as waiting, and known ones gain the sources they came
 * from again. Phrases tracked now turn tracked; ones tracked before and not
 * now go back to what their search said. At most MAX_WAITING candidates wait
 * at once. Room under MAX_KEPT is made before the new ones join, so a merge
 * never drops what it adds. A dismissed phrase that makes room is remembered
 * by name, and no source brings it back.
 */
export function mergeCandidates(record: DiscoveryRecord, candidates: Candidate[], tracked: Set<string>, now: number): DiscoveryRecord {
  const terms: Record<string, DiscoveredTerm> = {};
  for (const [term, entry] of Object.entries(record.terms)) {
    const isTracked = tracked.has(term);
    const state = isTracked ? 'tracked' : entry.state === 'tracked' ? checkedState(entry) : entry.state;
    terms[term] = { ...entry, sources: [...entry.sources], state };
  }
  const pastDismissed = [...(record.pastDismissed ?? [])];
  const skip = new Set(pastDismissed);
  const fresh: Candidate[] = [];
  for (const candidate of candidates) {
    const known = terms[candidate.term];
    if (known) {
      known.sources = SOURCE_ORDER.filter((source) => known.sources.includes(source) || candidate.sources.includes(source));
    } else if (!skip.has(candidate.term)) {
      skip.add(candidate.term);
      fresh.push(candidate);
    }
  }
  const waiting = Object.values(terms).filter((entry) => entry.state === 'waiting').length;
  const adding = fresh.slice(0, Math.max(0, MAX_WAITING - waiting));
  const over = Object.keys(terms).length + adding.length - MAX_KEPT;
  if (over > 0) {
    const drop = Object.values(terms)
      .filter((entry) => entry.state !== 'tracked')
      .sort((a, b) => ROOM_ORDER[a.state] - ROOM_ORDER[b.state] || a.addedAt - b.addedAt)
      .slice(0, over);
    for (const entry of drop) {
      delete terms[entry.term];
      if (entry.state === 'dismissed') pastDismissed.push(entry.term);
    }
  }
  // With only tracked phrases left to make room, fewer join.
  for (const candidate of adding.slice(0, Math.max(0, MAX_KEPT - Object.keys(terms).length))) {
    terms[candidate.term] = { term: candidate.term, sources: [...candidate.sources], state: tracked.has(candidate.term) ? 'tracked' : 'waiting', addedAt: now };
  }
  const next: DiscoveryRecord = { ...record, terms };
  if (pastDismissed.length > 0) next.pastDismissed = pastDismissed.slice(-MAX_PAST_DISMISSED);
  return next;
}

/**
 * What a run searches, within the week's searches left: candidates never
 * searched, in their order; then any other waiting phrase; then phrases last
 * searched RECHECK_AFTER_DAYS ago or more, oldest first.
 */
export function dueTerms(record: DiscoveryRecord, candidates: Candidate[], day: DayString, now: number, budget = DISCOVERY_WEEKLY_SEARCHES): string[] {
  const left = remainingSearches(record, day, budget);
  if (left === 0) return [];
  const out: string[] = [];
  const add = (term: string) => {
    if (out.length < left && !out.includes(term)) out.push(term);
  };
  for (const candidate of candidates) if (record.terms[candidate.term]?.state === 'waiting') add(candidate.term);
  for (const entry of Object.values(record.terms)) if (entry.state === 'waiting') add(entry.term);
  const old = now - RECHECK_AFTER_DAYS * 86_400_000;
  Object.values(record.terms)
    .filter((entry) => (entry.state === 'ranked' || entry.state === 'not-found') && (entry.checkedAt ?? 0) <= old)
    .sort((a, b) => (a.checkedAt ?? 0) - (b.checkedAt ?? 0))
    .forEach((entry) => add(entry.term));
  return out;
}

/** A search's answer for a phrase, and one more search spent this week. */
export function withSearch(record: DiscoveryRecord, term: string, search: Pick<KeywordSearch, 'ids' | 'top' | 'at'>, appId: string, day: DayString): DiscoveryRecord {
  const week = weekStart(day);
  const used = (record.week === week ? record.used : 0) + 1;
  const entry = record.terms[term] ?? { term, sources: [], state: 'waiting' as const, addedAt: search.at };
  const rank = rankIn(search, appId);
  const first = search.top[0] ? { id: search.top[0].id, name: search.top[0].name } : null;
  // Tracked or dismissed while the search was out: the user's choice stays.
  const state: DiscoveryState = entry.state === 'tracked' || entry.state === 'dismissed' ? entry.state : rank === null ? 'not-found' : 'ranked';
  return {
    ...record,
    week,
    used,
    terms: { ...record.terms, [term]: { ...entry, state, rank, total: search.ids.length, checkedAt: search.at, first } },
  };
}

/** Dismiss a phrase, or bring a dismissed one back to what its search said. */
export function withState(record: DiscoveryRecord, term: string, state: 'dismissed' | 'restored' | 'tracked'): DiscoveryRecord {
  const entry = record.terms[term];
  if (!entry) return record;
  const next: DiscoveryState = state === 'restored' ? checkedState(entry) : state;
  return { ...record, terms: { ...record.terms, [term]: { ...entry, state: next } } };
}

/**
 * A run that had nothing to search. The week is written down all the same,
 * with the searches spent in it, so the background pass leaves the country
 * alone until Monday instead of running it again every half hour.
 */
export function withQuietRun(record: DiscoveryRecord, day: DayString, now: number): DiscoveryRecord {
  return { ...record, week: weekStart(day), used: usedThisWeek(record, day), ranAt: now, unfinished: false };
}

export interface DiscoveryCounts {
  ranked: number;
  notFound: number;
  waiting: number;
  dismissed: number;
  tracked: number;
}

/** How many phrases are in each state, with `tracked` read from the list as it is now. */
export function discoveryCounts(record: DiscoveryRecord | null, tracked: Set<string>): DiscoveryCounts {
  const counts: DiscoveryCounts = { ranked: 0, notFound: 0, waiting: 0, dismissed: 0, tracked: 0 };
  for (const entry of Object.values(record?.terms ?? {})) {
    const state = shownState(entry, tracked);
    if (state === 'ranked') counts.ranked += 1;
    else if (state === 'not-found') counts.notFound += 1;
    else if (state === 'waiting') counts.waiting += 1;
    else if (state === 'dismissed') counts.dismissed += 1;
    else counts.tracked += 1;
  }
  return counts;
}

/** The state to show: a phrase the list tracks now is tracked, whatever the record last said. */
export function shownState(entry: DiscoveredTerm, tracked: Set<string>): DiscoveryState {
  if (tracked.has(entry.term)) return 'tracked';
  return entry.state === 'tracked' ? checkedState(entry) : entry.state;
}

/** Whether the background pass should run a country now: a new week, or a run cut short, and no failure in the last hour. */
export function isDiscoveryDue(record: DiscoveryRecord | null, day: DayString, now: number): boolean {
  if (!record) return true;
  if (record.failedAt && now - record.failedAt < RETRY_AFTER_FAILURE_MS) return false;
  if (record.week !== weekStart(day)) return true;
  return !!record.unfinished && remainingSearches(record, day) > 0;
}

/** The Monday a week's searches come back. */
export function nextWeek(day: DayString): DayString {
  return addDays(weekStart(day), 7);
}

// --- storage ---------------------------------------------------------------------------

export const discoveryKey = (owner: string, country: string) => `keywords:discovery:${owner}:${country}`;

export type DiscoveryEvent = 'data' | 'progress';
const listeners = new Set<(event: DiscoveryEvent) => void>();

export function onDiscoveryChange(listener: (event: DiscoveryEvent) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function announce(event: DiscoveryEvent): void {
  listeners.forEach((listener) => listener(event));
}

function cleanRecord(value: DiscoveryRecord | undefined, owner: string, country: string): DiscoveryRecord | null {
  if (!value || typeof value !== 'object' || !value.terms || typeof value.terms !== 'object') return null;
  const pastDismissed = Array.isArray(value.pastDismissed) ? value.pastDismissed.filter((term): term is string => typeof term === 'string') : undefined;
  return { ...value, owner, country, used: Number(value.used) || 0, pastDismissed };
}

export async function readDiscovery(owner: string, country: string): Promise<DiscoveryRecord | null> {
  return cleanRecord(await readMeta<DiscoveryRecord>(discoveryKey(owner, country)), owner, country);
}

function webLocks(): LockManager | null {
  return typeof navigator !== 'undefined' && navigator.locks ? navigator.locks : null;
}

let writes: Promise<unknown> = Promise.resolve();

/** A record is changed by a run and by the screen, maybe in two windows: one change at a time, on the stored record. */
async function changeDiscovery(owner: string, country: string, change: (record: DiscoveryRecord) => DiscoveryRecord): Promise<DiscoveryRecord> {
  const task = async () => {
    const current = (await readDiscovery(owner, country)) ?? emptyDiscovery(owner, country, todayOf());
    const next = change(current);
    await writeMeta(discoveryKey(owner, country), next);
    return next;
  };
  const locks = webLocks();
  let result: DiscoveryRecord;
  if (locks) {
    result = await locks.request('osg-growth-keyword-discovery-record', task);
  } else {
    const next = writes.then(task, task);
    writes = next.catch(() => undefined);
    result = await next;
  }
  announce('data');
  return result;
}

/** Dismiss a phrase, bring it back, or note that the user tracked it. */
export async function setDiscoveredState(owner: string, country: string, term: string, state: 'dismissed' | 'restored' | 'tracked'): Promise<void> {
  await changeDiscovery(owner, country, (record) => withState(record, term, state));
}

// --- runs ------------------------------------------------------------------------------

/** A search of either store, as discovery asks one: `discoverySearch` by default. */
export type DiscoverySearch = (term: string, country: string, signal?: AbortSignal) => Promise<KeywordSearch>;
/** What the store suggests for typed text. */
export type DiscoverySuggest = (typed: string, country: string, signal?: AbortSignal) => Promise<string[]>;

/**
 * Discovery's searches in one store. They reuse a search the keyword checks
 * stored within the hour but store none of their own (`keep: false`): the
 * phrases are ones nobody tracks, and a stored search is 8 to 12 KB.
 */
export function discoverySearch(store: GrowthStore, searchIn: typeof searchFor = searchFor): DiscoverySearch {
  return (term, country, signal) => searchIn(store, term, country, signal, { keep: false });
}

/** Where a run's candidates come from, apart from the store's suggestions. */
export interface DiscoverySources {
  locale: CandidateInputs['locale'];
  appName?: string;
  competitorNames: string[];
  reviewPhrases: string[];
}

/** What a run reads and writes. The growth database, unless a unit test brings its own. */
export interface DiscoveryStorage {
  read: (owner: string, country: string) => Promise<DiscoveryRecord | null>;
  change: (owner: string, country: string, change: (record: DiscoveryRecord) => DiscoveryRecord) => Promise<DiscoveryRecord>;
  /** The keywords the list tracks now. */
  tracked: (owner: string) => Promise<string[]>;
  sources: (owner: string, appId: string, country: string, tracked: Set<string>) => Promise<DiscoverySources>;
}

export interface DiscoveryProgress {
  owner: string;
  country: string;
  done: number;
  total: number;
}

let progress: DiscoveryProgress | null = null;

export function discoveryProgress(): DiscoveryProgress | null {
  return progress;
}

function setProgress(next: DiscoveryProgress | null): void {
  progress = next;
  announce('progress');
}

export interface DiscoveryRunOptions {
  /** The countries to run, the list's own by default. */
  countries?: string[];
  signal?: AbortSignal;
  /** Wait for a run in another window rather than skip. Look now waits; the background pass does not. */
  wait?: boolean;
  search?: DiscoverySearch;
  /** Null asks the store for no suggestions. Unset uses storeSuggest.ts where this build can. */
  suggest?: DiscoverySuggest | null;
  /**
   * Only run a country the background pass owes (isDiscoveryDue). The pass's
   * run, so once it holds the lock it also leaves a list the user stopped
   * within the hour alone.
   */
  onlyDue?: boolean;
  budget?: number;
}

export interface DiscoveryRunResult {
  searches: number;
  failed: number;
  /** Nothing to run: no list, no app to rank, or every country had its week's searches. */
  idle?: boolean;
  /** Another window was running, and this call did not wait. */
  skipped?: boolean;
  /** Stop came before the run's end. What it found is kept; the count says nothing about the week. */
  stopped?: boolean;
}

const runs = new Map<string, AbortController>();

export function isDiscovering(owner: string): boolean {
  return runs.has(owner);
}

/**
 * Stop the run of this list in this window. What it found so far is kept, and
 * the background pass leaves the list alone for an hour (userStops.ts): before,
 * the next pass carried a stopped run on.
 */
export function stopDiscovery(owner: string): void {
  noteUserStop('discovery', owner);
  runs.get(owner)?.abort();
}

function isAbort(error: unknown, signal?: AbortSignal): boolean {
  return (error as Error)?.name === 'AbortError' || !!signal?.aborted;
}

/**
 * The reviews of an app and of the apps it follows in one country, as phrase
 * finding reads them. The user's own Google Play reviews carry no country, so
 * theirs are picked by the country's language instead.
 */
export async function phraseReviewsFor(appId: string, rivalIds: string[], country: string): Promise<PhraseReview[]> {
  const language = listingLanguageFor(country).split('-')[0];
  const own = (await readReviews(appId).catch(() => [] as StoreReview[])).filter((review) =>
    review.territory === 'ZZ' ? (review.language ?? '').toLowerCase().startsWith(language) : review.territory === country
  );
  const sets = await Promise.all(rivalIds.map((id) => readPublicReviews(id, country).catch(() => null)));
  return [...own.map(fromStoreReview), ...sets.flatMap((set) => set?.reviews.map(fromPublicReview) ?? [])];
}

const DATABASE: DiscoveryStorage = {
  read: readDiscovery,
  change: changeDiscovery,
  tracked: async (owner) => (await readKeywordList(owner))?.keywords.map((keyword) => keyword.term) ?? [],
  sources: async (owner, appId, country, tracked) => {
    const [listing, rivalList] = await Promise.all([readListing(appId).catch(() => undefined), readRivalList(owner)]);
    const rivals = (rivalList?.rivals ?? []).filter((rival) => rival.id !== appId && sameStore(appId, rival.id));
    const reviews = await phraseReviewsFor(appId, rivals.map((rival) => rival.id), country);
    return {
      locale: listing && listing.appId === appId ? listing.locales.find((entry) => entry.locale === listingLocaleFor(country, listing)) ?? null : null,
      appName: rivalList?.yourApp?.id === appId ? rivalList.yourApp.name : undefined,
      competitorNames: rivals.map((rival) => rival.name),
      reviewPhrases: reviewPhrases(reviews, { exclude: tracked, limit: 20 }).map((phrase) => phrase.phrase),
    };
  },
};

/** One country of a run. */
export interface CountryRun {
  owner: string;
  appId: string;
  country: string;
  /** The keywords the list tracked when the run began. */
  tracked: string[];
  search: DiscoverySearch;
  signal: AbortSignal;
  /** As in DiscoveryRunOptions. */
  suggest?: DiscoverySuggest | null;
  onlyDue?: boolean;
  budget?: number;
  /** The growth database when unset. */
  storage?: DiscoveryStorage;
}

/**
 * One country of a run: the candidates, then the searches due. runDiscovery
 * calls it inside its lock; the unit tests call it with storage of their own.
 */
export async function runDiscoveryCountry(run: CountryRun): Promise<{ searches: number; failed: number; ran: boolean }> {
  const { owner, appId, country, tracked, search, signal } = run;
  const storage = run.storage ?? DATABASE;
  const day = todayOf();
  const now = Date.now();
  const stored = await storage.read(owner, country);
  if (run.onlyDue && !isDiscoveryDue(stored, day, now)) return { searches: 0, failed: 0, ran: false };
  if (remainingSearches(stored ?? emptyDiscovery(owner, country, day), day, run.budget) === 0) return { searches: 0, failed: 0, ran: false };

  const store = storeOf(appId);
  const trackedSet = new Set(tracked);
  const sources = await storage.sources(owner, appId, country, trackedSet);

  const suggest = run.suggest === null ? null : run.suggest ?? (canSuggest(store, country) ? (typed: string, place: string, stop?: AbortSignal) => storeSuggestions(store, typed, place, { signal: stop }) : null);
  const suggestions: string[] = [];
  if (suggest) {
    // With nothing tracked yet, the store is asked about the store page's own phrases.
    const seeds = tracked.length > 0 ? tracked : listingPhrases({ ...sources, store, language: listingLanguageFor(country) });
    for (const seed of seeds.slice(0, SUGGEST_SEEDS)) {
      try {
        const answer = await suggest(seed, country, signal);
        throwIfAborted(signal);
        suggestions.push(...answer);
      } catch (error) {
        if (isAbort(error, signal)) throw error;
        // Suggestions only add candidates: without them the run goes on with the rest.
        console.error(`Reading the store's suggestions for "${seed}" failed`, error);
      }
    }
  }

  const candidates = discoveryCandidates({
    locale: sources.locale,
    appName: sources.appName,
    store,
    language: listingLanguageFor(country),
    suggestions,
    reviewPhrases: sources.reviewPhrases,
    competitorNames: sources.competitorNames,
    tracked: trackedSet,
  });
  // Stop ends the run before anything new is written, wherever it comes.
  throwIfAborted(signal);
  const merged = await storage.change(owner, country, (record) => mergeCandidates(record, candidates, trackedSet, now));
  const due = dueTerms(merged, candidates, day, now, run.budget);
  if (due.length === 0) {
    await storage.change(owner, country, (record) => withQuietRun(record, day, now));
    return { searches: 0, failed: 0, ran: true };
  }

  let searches = 0;
  let failed = 0;
  let inARow = 0;
  let lastError: unknown = null;
  setProgress({ owner, country, done: 0, total: due.length });
  try {
    for (const [index, term] of due.entries()) {
      throwIfAborted(signal);
      if (inARow >= FAILURES_IN_A_ROW) {
        failed += due.length - index;
        break;
      }
      // The user can dismiss or track a phrase while the run goes on, here or
      // in another window, so the record and the list are read again before
      // each search: a phrase dismissed or tracked by then is skipped.
      const [latest, trackedNow] = await Promise.all([storage.read(owner, country), storage.tracked(owner)]);
      const state = latest?.terms[term]?.state;
      if (state === 'dismissed' || state === 'tracked' || trackedNow.includes(term)) {
        setProgress({ owner, country, done: index + 1, total: due.length });
        continue;
      }
      try {
        const answer = await search(term, country, signal);
        throwIfAborted(signal);
        await storage.change(owner, country, (record) => withSearch(record, term, answer, appId, todayOf()));
        searches += 1;
        inARow = 0;
      } catch (error) {
        if (isAbort(error, signal)) throw error;
        console.error(`Searching for "${term}" in ${country} to discover keywords failed`, error);
        lastError = error;
        failed += 1;
        inARow += 1;
      }
      setProgress({ owner, country, done: index + 1, total: due.length });
    }
  } finally {
    setProgress(null);
    const at = Date.now();
    await storage
      .change(owner, country, (record) => ({
        ...record,
        ranAt: at,
        unfinished: searches + failed < due.length || failed > 0,
        ...(searches === 0 && failed > 0 ? { failedAt: at } : {}),
      }))
      .catch((error) => console.error('Saving the keyword discovery failed', error));
  }
  if (searches === 0 && lastError) throw lastError;
  return { searches, failed, ran: true };
}

/**
 * What a run works from: the keywords tracked and the countries. It needs no
 * list: with nothing tracked yet, the store page, the reviews and the
 * competitors still give phrases to look up, and that first look is when
 * Found for you helps most.
 */
export function discoveryPlan(list: Pick<KeywordList, 'keywords' | 'countries'> | null, countries?: string[]): { tracked: string[]; countries: string[] } {
  return {
    tracked: list?.keywords.map((keyword) => keyword.term) ?? [],
    countries: countries ?? (list && list.countries.length > 0 ? list.countries : ['US']),
  };
}

/**
 * Search the candidate phrases of a list that are due, in each country,
 * within each country's searches left this week. Stop keeps what was found.
 */
export async function runDiscovery(owner: string, options: DiscoveryRunOptions = {}): Promise<DiscoveryRunResult> {
  if (runs.has(owner)) return { searches: 0, failed: 0, skipped: true };
  // The listener below hears only a Stop still to come: one that came first
  // would have let the run search anyway (the tenth audit's sweep).
  if (options.signal?.aborted) return { searches: 0, failed: 0, stopped: true };
  const stop = new AbortController();
  const onAbort = () => stop.abort();
  options.signal?.addEventListener('abort', onAbort, { once: true });
  runs.set(owner, stop);
  announce('progress');
  const task = async (): Promise<DiscoveryRunResult> => {
    // The pass looked for a Stop before it asked for the lock. One in another
    // window in between was missed, and the run went ahead (the twelfth audit).
    if (options.onlyDue && (await stoppedLately('discovery', owner))) return { searches: 0, failed: 0, skipped: true };
    const appId = await keywordAppOf(owner);
    if (!appId) return { searches: 0, failed: 0, idle: true };
    const search = options.search ?? discoverySearch(storeOf(appId));
    const { tracked, countries } = discoveryPlan(await readKeywordList(owner), options.countries);
    let searches = 0;
    let failed = 0;
    let ran = false;
    for (const country of countries) {
      if (stop.signal.aborted) break;
      const result = await runDiscoveryCountry({
        owner,
        appId,
        country,
        tracked,
        search,
        signal: stop.signal,
        suggest: options.suggest,
        onlyDue: options.onlyDue,
        budget: options.budget,
      });
      searches += result.searches;
      failed += result.failed;
      ran ||= result.ran;
    }
    // Stopped before a search came back, the run used to read as a week with
    // nothing left to look up (the eighth audit's review).
    if (stop.signal.aborted) return { searches, failed, stopped: true };
    return { searches, failed, idle: !ran };
  };
  try {
    const locks = webLocks();
    if (!locks) return await task();
    return await locks.request('osg-growth-keyword-discovery', lockOptions(options.wait, stop.signal), (lock) =>
      lock ? task() : Promise.resolve<DiscoveryRunResult>({ searches: 0, failed: 0, skipped: true })
    );
  } finally {
    options.signal?.removeEventListener('abort', onAbort);
    runs.delete(owner);
    // The screens hear that the run ended, as they heard it start.
    announce('progress');
  }
}

/** The background pass: every list's countries that owe a weekly run, one list after another. */
export async function runDiscoveryPass(options: { signal?: AbortSignal; search?: (owner: string) => DiscoverySearch | undefined } = {}): Promise<void> {
  for (const list of await allKeywordLists()) {
    if (options.signal?.aborted) return;
    if (list.keywords.length === 0 || (await stoppedLately('discovery', list.owner))) continue;
    try {
      await runDiscovery(list.owner, { signal: options.signal, onlyDue: true, search: options.search?.(list.owner) });
    } catch (error) {
      if (isAbort(error, options.signal)) return;
      console.error('Discovering keywords failed', error);
    }
  }
}
