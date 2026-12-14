// The scores Keywords puts beside each keyword: how popular it is, how hard
// its first ten are to join, how good a target it is, what kind of search it
// is, how visible the user's app is across its keywords, and how much each
// search's first ten move from day to day. All of it is worked out here from
// what the stores show anyone, with formulas of our own, and every score says
// what it was built from.
//
// Popularity: Apple Ads' own score when Apple Ads is connected and lists the
// keyword (popularity.ts). Otherwise an estimate from three public signs:
//
//   reach          how early the store suggests the phrase while it is typed
//                  (storeSuggest.ts). Stores suggest what many people search,
//                  so a long phrase offered after two letters is searched a
//                  lot, and one never offered is searched little.
//   continuations  how many longer searches the store offers once the phrase
//                  and a space are typed: a popular word has many.
//   strength       how big the apps that rank are (ratings on the App Store,
//                  installs on Google Play): popular searches draw big apps.
//
// The estimate is on a 1 to 100 scale like Apple's, but it is not Apple's
// number and the screens never call it a number of searches. It has not been
// fitted to Apple's scores: no Apple Ads account was at hand to compare with.
// Each estimate carries its confidence and its signals for the screen.

import { headOf, normalizeTerm, type KeywordDay, type KeywordSearch, type SearchApp, type SearchAppLean } from './keywords';
import { stem, writtenWithoutSpaces } from './listingChecks';
import { latestPoint, type KeywordPopularity } from './popularity';
import type { GrowthStore } from './stores';
import type { SuggestReach } from './storeSuggest';
import { listingLanguageFor } from './territories';

// --- words ---------------------------------------------------------------------------------

/** Scripts written without spaces between words, for a keyword typed in one outside its own countries. */
const UNSPACED_SCRIPT = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Hangul}]/u;

function words(text: string): string[] {
  return text
    .normalize('NFC')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

/**
 * Whether an app name carries every word of a phrase, whole words with a
 * plural matching its singular ("photo" in "Photos"), never a word inside
 * another ("map" is not in "Roadmap"). A language written without spaces is
 * matched as one stretch of text.
 */
export function nameCarries(name: string, term: string, country: string): boolean {
  if (writtenWithoutSpaces(listingLanguageFor(country)) || UNSPACED_SCRIPT.test(term)) {
    const compact = (value: string) => value.normalize('NFC').toLowerCase().replace(/\s+/g, '');
    return compact(term).length > 0 && compact(name).includes(compact(term));
  }
  const have = new Set(words(name).map(stem));
  const wanted = words(term).map(stem);
  return wanted.length > 0 && wanted.every((word) => have.has(word));
}

// --- strength of the apps that rank -----------------------------------------------------------

/**
 * One app's weight in a search, 0 to 1. App Store: its ratings on a log
 * scale, 1 at a million. Google Play: its installs on a log scale, 0 at a
 * thousand and 1 at a billion. Null when the store showed neither.
 */
export function appStrength(app: Pick<SearchAppLean, 'ratingCount' | 'installs'>, store: GrowthStore): number | null {
  if (store === 'playstore') {
    if (typeof app.installs !== 'number') return null;
    return clamp((Math.log10(1 + app.installs) - 3) / 6, 0, 1);
  }
  if (typeof app.ratingCount !== 'number') return null;
  return clamp(Math.log10(1 + app.ratingCount) / 6, 0, 1);
}

function clamp(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value));
}

function mean(values: number[]): number | null {
  return values.length > 0 ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function storeOfSearch(search: Pick<KeywordSearch, 'store'>): GrowthStore {
  return search.store ?? 'appstore';
}

// --- difficulty --------------------------------------------------------------------------------

export interface Difficulty {
  /**
   * 1 to 100: how hard it is to get into the first ten. Null for a search
   * with no apps (`listed` 0), and when the store showed the size of none of
   * the first ten: worked out from their names alone it read as easy,
   * whatever their size (the eighth audit's review). Read it through
   * difficultyValue, which also covers look-ups kept from before, where a
   * search with no apps has 0.
   */
  value: number | null;
  /** The first ten's strength, 0 to 1. */
  strength: number;
  /** Share of the first ten whose names carry every word of the keyword. */
  targeting: number;
  /** Apps whose strength the store showed, of the first ten. */
  counted: number;
  /** Apps the search listed. */
  listed: number;
}

/**
 * How hard the first ten of a search are to join: mostly how big those apps
 * are, then how many of them name the keyword. A page of big apps that all
 * carry the words is the hardest; a short list is easier in proportion.
 */
export function difficultyOf(search: KeywordSearch, term: string): Difficulty {
  const store = storeOfSearch(search);
  const first = search.top.slice(0, 10);
  const listed = search.ids.length;
  // No apps, or none of the first ten to read: no number to give. A search
  // with no apps had 0 here, and Look up turned that into an opportunity of 10
  // (ninth audit).
  if (listed === 0 || first.length === 0) return { value: null, strength: 0, targeting: 0, counted: 0, listed };
  const strengths = first.map((app) => appStrength(app, store)).filter((value): value is number => value !== null);
  const strength = mean(strengths);
  const targeting = first.filter((app) => nameCarries(app.name, term, search.country)).length / first.length;
  if (strength === null) return { value: null, strength: 0, targeting, counted: 0, listed };
  const fullness = Math.min(1, listed / 10);
  const value = Math.round(clamp(100 * (0.7 * strength + 0.3 * targeting) * fullness, 1, 100));
  return { value, strength, targeting, counted: strengths.length, listed };
}

// --- popularity ----------------------------------------------------------------------------------

export type ScoreConfidence = 'high' | 'medium' | 'low';

export interface PopularitySignals {
  /** 0 to 1, from how early the store suggests the phrase. Null when no suggestions were read. */
  reach: number | null;
  /** 0 to 1, from how many longer searches the store offers after it. Null with `reach`. */
  continuations: number | null;
  /** 0 to 1, the middle strength of the first 25 apps. */
  depth: number | null;
  /** 0 to 1, the strongest of the first five. */
  leader: number | null;
  /** The first app is named after the keyword and is a big app: people search for it by name. */
  brandLeader: boolean;
}

export interface PopularityScore {
  /** 1 to 100. */
  value: number;
  source: 'apple-ads' | 'estimate';
  confidence: ScoreConfidence;
  /** What the estimate read. Absent for Apple's own score. */
  signals?: PopularitySignals;
  /**
   * Apple Ads is connected and lists no score for this keyword, so the
   * estimate is held at or under ADS_UNLISTED_CAP, and its tooltip says why.
   */
  capped?: boolean;
  /** Some of the store's suggestions could not be read. */
  partial?: boolean;
  /** Apps of the first ten whose size the store showed, when fewer than five: too few to judge the search by. */
  fewApps?: number;
}

/**
 * The highest an estimate goes for a keyword Apple Ads lists no score for:
 * Apple lists the words with at least 500 searches a week, so one it leaves
 * out is searched little.
 */
export const ADS_UNLISTED_CAP = 15;

/** Most suggestions each store gives at once. */
const SUGGESTIONS_AT_MOST: Record<GrowthStore, number> = { appstore: 10, playstore: 5 };

/**
 * 0 to 1: 1 for a phrase offered after its first letter, falling as more of
 * it has to be typed. A phrase never offered as itself scores from the longer
 * searches offered after it instead: Apple offers "games 2 player" and "games
 * for kids" but never "games" itself (measured 2026-12-04, US), and a word
 * that many searches start with is searched a lot. Never offered and never
 * carried on is 0.
 */
export function reachValue(reach: Pick<SuggestReach, 'typed' | 'place' | 'term' | 'continuations' | 'store'>): number {
  if (reach.typed === null) return clamp(0.6 * continuationValue(reach), 0, 1);
  const length = Array.from(reach.term).length;
  const untyped = length > 0 ? Math.max(0, length - reach.typed) / length : 0;
  const lower = 1 - 0.03 * Math.min(reach.place ?? 0, 9);
  return clamp((0.15 + 0.85 * untyped) * lower, 0, 1);
}

function continuationValue(reach: Pick<SuggestReach, 'continuations' | 'store'>): number {
  const most = SUGGESTIONS_AT_MOST[reach.store];
  return clamp(Math.log(1 + reach.continuations.length) / Math.log(1 + most), 0, 1);
}

/** The signals an estimate reads from a search and a reach. */
export function popularitySignals(search: KeywordSearch | null | undefined, reach: SuggestReach | null | undefined, term: string): PopularitySignals {
  const store = search ? storeOfSearch(search) : reach?.store ?? 'appstore';
  const head = search ? headOf(search, 25) : [];
  const strengths = head.map((app) => appStrength(app, store));
  const known = strengths.filter((value): value is number => value !== null);
  const firstFive = strengths.slice(0, 5).filter((value): value is number => value !== null);
  const leaderApp = search?.top[0];
  const leaderStrength = leaderApp ? appStrength(leaderApp, store) : null;
  return {
    reach: reach ? reachValue(reach) : null,
    continuations: reach ? continuationValue(reach) : null,
    depth: known.length >= 3 ? median(known) : null,
    leader: firstFive.length > 0 ? Math.max(...firstFive) : null,
    brandLeader: !!leaderApp && leaderStrength !== null && leaderStrength >= 0.8 && brandOf(leaderApp.name) === normalizeTerm(term),
  };
}

const WEIGHTS = { reach: 0.4, continuations: 0.15, depth: 0.25, leader: 0.1, brandLeader: 0.1 };

/**
 * The estimate from its signals: their weighted sum over the signals there
 * are, bent so most keywords sit low and only the most searched near 100,
 * as Apple's own scale does. Null with no signal at all.
 */
export function estimateFrom(signals: PopularitySignals): number | null {
  let sum = 0;
  let weight = 0;
  const add = (value: number | null, share: number) => {
    if (value === null) return;
    sum += value * share;
    weight += share;
  };
  add(signals.reach, WEIGHTS.reach);
  add(signals.continuations, WEIGHTS.continuations);
  add(signals.depth, WEIGHTS.depth);
  add(signals.leader, WEIGHTS.leader);
  if (weight === 0) return null;
  add(signals.brandLeader ? 1 : 0, WEIGHTS.brandLeader);
  const score = sum / weight;
  return Math.round(clamp(1 + 99 * Math.pow(score, 1.6), 1, 100));
}

export interface PopularityInputs {
  term: string;
  search?: KeywordSearch | null;
  reach?: SuggestReach | null;
  /** Apple Ads' record for the keyword and country, when Apple Ads is connected and was asked. */
  ads?: KeywordPopularity | null;
  /** Apple Ads is connected, so a keyword without a record from it is one Apple does not list. */
  adsConnected?: boolean;
}

/**
 * A keyword's popularity in one country: Apple Ads' score when it lists the
 * keyword, else the estimate. Null when there is nothing to go on yet (no
 * search and no reach).
 */
export function popularityFor(inputs: PopularityInputs): PopularityScore | null {
  const point = latestPoint(inputs.ads);
  if (point) return { value: point.score, source: 'apple-ads', confidence: 'high' };
  const signals = popularitySignals(inputs.search, inputs.reach, inputs.term);
  const estimate = estimateFrom(signals);
  if (estimate === null) return null;
  const counted = inputs.search ? headOf(inputs.search, 10).filter((app) => appStrength(app, storeOfSearch(inputs.search!)) !== null).length : 0;
  const partial = !!inputs.reach?.partial;
  const confidence: ScoreConfidence = signals.reach === null ? 'low' : partial || counted < 5 ? 'medium' : 'high';
  const notes = { ...(partial ? { partial: true } : {}), ...(counted < 5 ? { fewApps: counted } : {}) };
  // Apple Ads answered for this keyword and listed no score: it is searched too little for Apple's list.
  const unlisted = !!inputs.adsConnected && !!inputs.ads && !point;
  if (unlisted) return { value: Math.min(estimate, ADS_UNLISTED_CAP), source: 'estimate', confidence, signals, capped: true, ...notes };
  return { value: estimate, source: 'estimate', confidence, signals, ...notes };
}

/** A popularity in a word, for screens and screen readers. */
export function popularityWords(value: number): string {
  if (value >= 70) return 'Very high';
  if (value >= 45) return 'High';
  if (value >= 25) return 'Medium';
  if (value >= 10) return 'Low';
  return 'Very low';
}

/** A difficulty in a word. */
export function difficultyWords(value: number): string {
  if (value >= 75) return 'Very hard';
  if (value >= 55) return 'Hard';
  if (value >= 35) return 'Medium';
  if (value >= 15) return 'Easy';
  return 'Very easy';
}

// --- opportunity ---------------------------------------------------------------------------------

/**
 * 0 to 100: high when many people search a keyword and its first ten are
 * weak, low when few search it or the first ten are strong. The geometric
 * mean of popularity and how open the first ten are, so a keyword needs both.
 */
export function opportunityOf(popularity: number, difficulty: number): number {
  return Math.round(Math.sqrt(clamp(popularity, 0, 100) * clamp(100 - difficulty, 0, 100)));
}

/**
 * The difficulty a screen shows and scores with, or null: no app ranks for
 * the search, or the store showed the size of none of the first ten.
 * Look-ups kept before the ninth audit hold 0 for a search with no apps, so
 * `listed` is checked as well as `value`.
 */
export function difficultyValue(difficulty: Difficulty | null | undefined): number | null {
  return difficulty && difficulty.listed > 0 ? difficulty.value : null;
}

/**
 * A keyword's opportunity, or null when its popularity or its difficulty
 * isn't known. Look up, the tracked keywords, their export and the agents'
 * tools all take it from here: Look up had a rule of its own and gave a
 * search with no apps an opportunity of 10, which the same keyword, tracked,
 * showed as Not known (ninth audit).
 */
export function opportunityFrom(popularity: { value: number } | null | undefined, difficulty: Difficulty | null | undefined): number | null {
  const value = difficultyValue(difficulty);
  return popularity && value !== null ? opportunityOf(popularity.value, value) : null;
}

// --- what kind of search it is --------------------------------------------------------------------

export type KeywordKind = 'own-brand' | 'competitor-brand' | 'generic';

const NAME_PARTS = /[:|•·()[\]!?/\\–—+&・･｜：]+|\s-\s|,/u;

/** The brand part of an app name: what comes before the first ":", " - ", "|" or bracket, as a keyword. */
export function brandOf(name: string): string {
  const first = name.split(NAME_PARTS)[0] ?? '';
  return normalizeTerm(first.replace(/[®™©]/g, ''));
}

/** The brand part of an app name as the store prints it: "Ludo King" for "Ludo King® - Dice Board Game". */
export function brandName(name: string): string {
  return (name.split(NAME_PARTS)[0] ?? '').replace(/[®™©]/g, '').trim() || name;
}

function startsWithBrand(term: string, brand: string): boolean {
  return !!brand && (term === brand || term.startsWith(`${brand} `));
}

/**
 * Whether a keyword is the user's own brand, another app's brand, or a
 * generic search. Own brand: the keyword is the brand part of the user's app
 * name, or starts with it. Another app's: it is, or starts with, the brand
 * part of one of the first three apps, a big one (strength 0.6 or more), and
 * at most two other apps in the first ten carry its words: a word every app
 * puts in its name ("ludo") is a generic search even when one app is called
 * just that. `override` is the user's own pick, which always wins.
 */
export function keywordKindOf(
  term: string,
  options: { ownName?: string | null; search?: KeywordSearch | null; ownId?: string | null; override?: KeywordKind | null }
): KeywordKind {
  if (options.override) return options.override;
  if (options.ownName && startsWithBrand(normalizeTerm(term), brandOf(options.ownName))) return 'own-brand';
  return brandAppOf(term, options) ? 'competitor-brand' : 'generic';
}

/** The other app a keyword is the brand of, by the rule keywordKindOf reads it with, or null. */
export function brandAppOf(term: string, options: { search?: KeywordSearch | null; ownId?: string | null }): SearchApp | null {
  const search = options.search;
  if (!search) return null;
  const clean = normalizeTerm(term);
  const store = storeOfSearch(search);
  const first = search.top.slice(0, 10);
  for (const app of first.slice(0, 3)) {
    if (app.id === options.ownId) continue;
    if (!startsWithBrand(clean, brandOf(app.name))) continue;
    if ((appStrength(app, store) ?? 0) < 0.6) continue;
    const others = first.filter((other) => other.id !== app.id && nameCarries(other.name, clean, search.country)).length;
    if (others <= 2) return app;
  }
  return null;
}

export const KIND_WORDS: Record<KeywordKind, string> = {
  'own-brand': 'Your brand',
  'competitor-brand': "Another app's brand",
  generic: 'General search',
};

// --- visibility and share of voice ------------------------------------------------------------------

/**
 * How much of a search's attention a place gets, 1 for first place: a smooth
 * fall, about 0.6 at 2, 0.26 at 5, 0.13 at 10, 0.06 at 20 and 0.02 at 50.
 */
export function placeWeight(rank: number | null | undefined): number {
  if (typeof rank !== 'number' || rank < 1) return 0;
  return 1 / Math.pow(1 + 0.6 * (rank - 1), 1.1);
}

export interface VisibilityKeyword {
  term: string;
  /** The rank in the reading the visibility is for: a number, null for not found. */
  rank: number | null;
  /** The keyword's popularity, 1 to 100. */
  weight: number;
}

/**
 * 0 to 100: the app's places across its keywords, each keyword weighted by
 * its popularity, against first place in every one of them. Null without a
 * keyword to count.
 */
export function visibilityOf(keywords: VisibilityKeyword[]): number | null {
  const counted = keywords.filter((keyword) => keyword.weight > 0);
  if (counted.length === 0) return null;
  const total = counted.reduce((sum, keyword) => sum + keyword.weight, 0);
  const earned = counted.reduce((sum, keyword) => sum + keyword.weight * placeWeight(keyword.rank), 0);
  return Math.round((earned / total) * 1000) / 10;
}

export interface VisibilityInput {
  term: string;
  /** Oldest first. */
  rows: KeywordDay[];
  weight: number;
}

export interface VisibilityNow {
  /** 0 to 100, from each keyword's latest reading. */
  value: number;
  /** The same keywords from their readings about a week and a month earlier, when every keyword has one. */
  weekAgo: number | null;
  monthAgo: number | null;
  /** Keywords counted. */
  keywords: number;
}

function readingNear(rows: KeywordDay[], date: string, before: number, after: number): KeywordDay | undefined {
  // The newest reading from `before` days to `after` days back from `date`.
  const from = shiftDay(date, -before);
  const to = shiftDay(date, -after);
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    if (rows[index].date <= to && rows[index].date >= from) return rows[index];
  }
  return undefined;
}

function shiftDay(date: string, days: number): string {
  const time = Date.parse(`${date}T00:00:00Z`) + days * 86_400_000;
  return new Date(time).toISOString().slice(0, 10);
}

/**
 * The user's visibility in one country now, and a week and a month back
 * (readings 7 to 10 and 30 to 37 days before each keyword's latest, as the
 * rank moves are taken), counted over the same keywords. `rankOf` picks whose
 * rank a reading holds: the user's (`row.rank`) or a followed app's.
 */
export function visibilityNow(inputs: VisibilityInput[], rankOf: (row: KeywordDay) => number | null | undefined = (row) => row.rank): VisibilityNow | null {
  const withReading = inputs.filter((input) => input.rows.length > 0 && input.weight > 0);
  const latest = withReading
    .map((input) => {
      const row = input.rows[input.rows.length - 1];
      const rank = rankOf(row);
      return rank === undefined ? null : { term: input.term, rank, weight: input.weight };
    })
    .filter((entry): entry is VisibilityKeyword => entry !== null);
  const value = visibilityOf(latest);
  if (value === null) return null;
  const back = (before: number, after: number): number | null => {
    const entries: VisibilityKeyword[] = [];
    for (const input of withReading) {
      const last = input.rows[input.rows.length - 1];
      const row = readingNear(input.rows, last.date, before, after);
      const rank = row ? rankOf(row) : undefined;
      if (!row || rank === undefined) return null;
      entries.push({ term: input.term, rank, weight: input.weight });
    }
    return visibilityOf(entries);
  };
  return { value, weekAgo: back(10, 7), monthAgo: back(37, 30), keywords: latest.length };
}

export interface VoiceShare {
  appId: string;
  visibility: number;
  /** Share of the visibility of every app counted, 0 to 1. 0 for every app when no app ranks: there is nothing to share then. */
  share: number;
  /** Keywords counted where the app ranks. */
  found: number;
}

export interface VoiceShares {
  /** The apps compared, the user's first as given. */
  shares: VoiceShare[];
  /** Apps no latest reading has a rank for yet (followed since the last check): left out, never counted as 0. */
  unchecked: string[];
  /** Keywords counted: those whose latest reading has a rank for every app compared. */
  keywords: number;
}

/**
 * What the share of voice can say: `none` with no keyword checked for every
 * app, or fewer than two apps to share between; `not-found` when no app ranks
 * for any keyword counted; `shares` otherwise. In the first two a share is
 * 0 out of 0, which the eighth audit found shown as 0% for every app.
 */
export function voiceState(voice: Pick<VoiceShares, 'shares' | 'keywords'>): 'none' | 'not-found' | 'shares' {
  if (voice.shares.length < 2 || voice.keywords === 0) return 'none';
  return voice.shares.some((entry) => entry.found > 0) ? 'shares' : 'not-found';
}

/**
 * The share of voice as the AI assistant's tools give it. A share is a
 * number in percent only when there is something to share; otherwise null,
 * with the state in words, as the screen shows it. Three significant
 * figures, so an app far down one search keeps a share above 0, where the
 * screen says "under 1%".
 */
export function voiceForAgent(voice: VoiceShares, nameOf: (appId: string) => string) {
  const state = voiceState(voice);
  return {
    keywords: voice.keywords,
    state: { none: 'nothing to compare yet', 'not-found': 'no app ranks for these keywords', shares: 'shares' }[state],
    apps: voice.shares.map((entry) => ({
      app: nameOf(entry.appId),
      share: state === 'shares' ? Number((entry.share * 100).toPrecision(3)) : null,
      keywordsRanked: entry.found,
    })),
    notCheckedYet: voice.unchecked.map(nameOf),
  };
}

/**
 * Share of voice: each app's visibility over the SAME keywords, as a share of
 * all of theirs together. A keyword counts only when its latest reading has a
 * rank (a number or not found) for every app compared, so no app is judged
 * on keywords the others were not checked on; an app no latest reading has a
 * rank for at all is not compared, and is listed as unchecked (rule 58m: an
 * app missing from a row was not checked, never not found).
 */
export function shareOfVoice(appIds: string[], inputs: VisibilityInput[], ownId: string): VoiceShares {
  const latest = inputs
    .filter((input) => input.rows.length > 0 && input.weight > 0)
    .map((input) => ({ input, row: input.rows[input.rows.length - 1] }));
  const rankIn = (row: KeywordDay, appId: string): number | null | undefined => (appId === ownId ? row.rank : appId in row.rivals ? row.rivals[appId] : undefined);
  const compared = appIds.filter((appId) => latest.some(({ row }) => rankIn(row, appId) !== undefined));
  const unchecked = appIds.filter((appId) => !compared.includes(appId));
  const common = latest.filter(({ row }) => compared.every((appId) => rankIn(row, appId) !== undefined));
  const entries = compared.map((appId) => {
    const keywords = common.map(({ input, row }) => ({ term: input.term, rank: rankIn(row, appId) as number | null, weight: input.weight }));
    return {
      appId,
      visibility: visibilityOf(keywords) ?? 0,
      // Unrounded, so an app far down every search still has its share: rounded, its visibility can be 0.
      earned: keywords.reduce((sum, keyword) => sum + keyword.weight * placeWeight(keyword.rank), 0),
      found: keywords.filter((keyword) => typeof keyword.rank === 'number').length,
    };
  });
  const total = entries.reduce((sum, entry) => sum + entry.earned, 0);
  return {
    shares: entries.map(({ appId, visibility, earned, found }) => ({ appId, visibility, share: total > 0 ? earned / total : 0, found })),
    unchecked,
    keywords: common.length,
  };
}

// --- volatility ---------------------------------------------------------------------------------------

export interface Volatility {
  /** 0 to 100: how far the first ten moved between readings, on average. */
  value: number;
  /** Pairs of readings compared. */
  pairs: number;
}

/** How far the first ten moved from one reading to the next, 0 (same order) to 1 (all new). */
export function shuffleBetween(before: string[], after: string[]): number {
  const limit = 10;
  const place = (list: string[], id: string) => {
    const index = list.indexOf(id);
    return index >= 0 && index < limit ? index : limit;
  };
  const ids = new Set([...before.slice(0, limit), ...after.slice(0, limit)]);
  let moved = 0;
  for (const id of ids) moved += Math.abs(place(before, id) - place(after, id));
  // Ten new apps move the most: each old one leaves its place for 10 and each new one comes from 10.
  const most = 2 * Array.from({ length: limit }, (_, index) => limit - index).reduce((sum, value) => sum + value, 0);
  return clamp(moved / most, 0, 1);
}

/**
 * How much a search's first ten move: the average shuffle between readings
 * at most three days apart, over the last eight pairs. Null with fewer than
 * three such pairs.
 */
export function volatilityOf(rows: KeywordDay[]): Volatility | null {
  const kept = rows.filter((row) => Array.isArray(row.top) && row.top.length > 0);
  const shuffles: number[] = [];
  for (let index = kept.length - 1; index > 0 && shuffles.length < 8; index -= 1) {
    const after = kept[index];
    const before = kept[index - 1];
    const gap = (Date.parse(`${after.date}T00:00:00Z`) - Date.parse(`${before.date}T00:00:00Z`)) / 86_400_000;
    if (gap < 1 || gap > 3) continue;
    shuffles.push(shuffleBetween(before.top!, after.top!));
  }
  if (shuffles.length < 3) return null;
  return { value: Math.round((mean(shuffles) ?? 0) * 100), pairs: shuffles.length };
}

/** A volatility in a word. */
export function volatilityWords(value: number): string {
  if (value >= 40) return 'Moves a lot';
  if (value >= 15) return 'Moderate changes';
  return 'Steady';
}
