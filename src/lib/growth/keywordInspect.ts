// Look up any keyword before tracking it: the first 50 apps of its search,
// what the store suggests around it, its popularity, difficulty and
// opportunity, what kind of search it is, where the user's app ranks, and
// what changed since the last look-up of the same keyword. Each look-up is
// kept (the newest LOOKUPS_KEPT per keyword, store and country), so a second
// look-up can say what moved.
//
// A look-up is one search (keywordWatch.ts searchFor, which reuses a search
// under an hour old) and, in the desktop app, the store's suggestions for the
// keyword (storeSuggest.ts, reused for a week). Nothing here asks Apple Ads:
// its score is read from what popularityWatch.ts stored.
//
// A look-up keeps the store's answer, not the user's app in it: the user can
// pick another app before opening a look-up again, so the rank, the kind
// ("your brand") and the move since the last look-up are worked out from the
// kept search for the app picked now (lookupRank, lookupKind, lookupChange).

import { readMeta, readMetaWithPrefix, writeMeta } from './db';
import { throwIfAborted } from './http';
import { rankIn, type KeywordSearch, type SearchAppLean, headOf } from './keywords';
import { difficultyOf, difficultyValue, keywordKindOf, opportunityFrom, popularityFor, type Difficulty, type KeywordKind, type PopularityScore } from './keywordScores';
import { searchFor } from './keywordWatch';
import { readPopularity } from './popularityWatch';
import type { GrowthStore } from './stores';
import { canSuggest, continues, reachOf, storeSuggestions, type SuggestReach } from './storeSuggest';

/** Look-ups kept per keyword, store and country. */
export const LOOKUPS_KEPT = 5;
/** Apps a look-up lists. */
export const LOOKUP_DEPTH = 50;

const PREFIX = 'keywords:lookup:';

export const lookupKey = (store: GrowthStore, country: string, term: string) => `${PREFIX}${store}:${country}:${term}`;

export interface KeywordLookup {
  store: GrowthStore;
  country: string;
  term: string;
  /** When the look-up ran, in ms. */
  at: number;
  search: KeywordSearch;
  /** The searches the store offers when the keyword and a space are typed. Null where they can't be read. */
  suggestions: string[] | null;
  /** The store's suggestions could be read here but failed this time. */
  suggestionsFailed?: boolean;
  reach: SuggestReach | null;
  popularity: PopularityScore | null;
  difficulty: Difficulty;
  opportunity: number | null;
  /** The kind for the app picked when the look-up ran. The screen uses lookupKind, for the app picked now. */
  kind: KeywordKind;
}

interface StoredLookups {
  runs: KeywordLookup[];
}

export async function readLookups(store: GrowthStore, term: string, country: string): Promise<KeywordLookup[]> {
  const stored = await readMeta<StoredLookups>(lookupKey(store, country, term));
  return stored && Array.isArray(stored.runs) ? stored.runs : [];
}

/** The keywords looked up lately in one store, newest first, each with its newest look-up. */
export async function recentLookups(store: GrowthStore, limit = 12): Promise<KeywordLookup[]> {
  const rows = await readMetaWithPrefix<StoredLookups>(`${PREFIX}${store}:`);
  return rows
    .map((row) => row.value?.runs?.[0])
    .filter((run): run is KeywordLookup => !!run && typeof run.at === 'number')
    .sort((a, b) => b.at - a.at)
    .slice(0, limit);
}

export interface LookupOptions {
  /** The user's app, ranked in the search when it is of the same store. */
  appId?: string | null;
  appName?: string | null;
  adsConnected?: boolean;
  signal?: AbortSignal;
}

/**
 * Look a keyword up and keep the look-up. The store's suggestions are read
 * when this build can (canSuggest); a failure there leaves them out rather
 * than failing the look-up, since the search alone answers most of it.
 */
export async function lookUpKeyword(store: GrowthStore, term: string, country: string, options: LookupOptions = {}): Promise<{ run: KeywordLookup; previous: KeywordLookup | null }> {
  const search = await searchFor(store, term, country, options.signal);
  let reach: SuggestReach | null = null;
  let suggestions: string[] | null = null;
  let suggestionsFailed = false;
  if (canSuggest(store, country)) {
    try {
      reach = await reachOf(store, term, country, { signal: options.signal });
      suggestions = (await storeSuggestions(store, `${term} `, country, { signal: options.signal })).filter((entry) => entry !== term);
    } catch (error) {
      if ((error as Error)?.name === 'AbortError' || options.signal?.aborted) throw error;
      console.error(`Reading the store's suggestions for "${term}" failed`, error);
      suggestionsFailed = true;
    }
  }
  const ads = options.adsConnected && store === 'appstore' ? (await readPopularity([country], [term])).get(`${country}|${term}`) ?? null : null;
  const popularity = popularityFor({ term, search, reach, ads, adsConnected: options.adsConnected && store === 'appstore' });
  const difficulty = difficultyOf(search, term);
  const run: KeywordLookup = {
    store,
    country,
    term,
    at: Date.now(),
    search,
    suggestions,
    ...(suggestionsFailed ? { suggestionsFailed: true } : {}),
    reach,
    popularity,
    difficulty,
    opportunity: opportunityFrom(popularity, difficulty),
    kind: keywordKindOf(term, { ownName: options.appName, search, ownId: options.appId }),
  };
  const before = await readLookups(store, term, country);
  // A look-up stopped while the stored parts were read is not kept.
  throwIfAborted(options.signal);
  await writeMeta(lookupKey(store, country, term), { runs: [run, ...before].slice(0, LOOKUPS_KEPT) } satisfies StoredLookups);
  return { run, previous: before[0] ?? null };
}

/** The first apps of a look-up, as far as LOOKUP_DEPTH. */
export function lookupApps(run: Pick<KeywordLookup, 'search'>): SearchAppLean[] {
  return headOf(run.search, LOOKUP_DEPTH);
}

/** Where an app ranks in a look-up's search: undefined without an app, null when the store doesn't list it. */
export function lookupRank(run: Pick<KeywordLookup, 'search'>, appId: string | null | undefined): number | null | undefined {
  return appId ? rankIn(run.search, appId) : undefined;
}

/** What kind of search a look-up is for the app picked now: a keyword is "your brand" for one app only. */
export function lookupKind(run: Pick<KeywordLookup, 'term' | 'search'>, app: { id?: string | null; name?: string | null }): KeywordKind {
  return keywordKindOf(run.term, { ownName: app.name, search: run.search, ownId: app.id });
}

export interface LookupChange {
  /** The look-up compared with. */
  since: number;
  /** The picked app's rank then and now, both read from the kept searches; undefined without an app. */
  rank?: { before: number | null; after: number | null };
  popularity?: { before: number; after: number };
  difficulty?: { before: number; after: number };
  /** Apps in the first ten now that were not then, and the other way round. */
  joined: SearchAppLean[];
  left: SearchAppLean[];
}

/** What moved between two look-ups of the same keyword, for the app picked now. */
export function lookupChange(now: KeywordLookup, before: KeywordLookup, appId?: string | null): LookupChange {
  const firstTen = (run: KeywordLookup) => headOf(run.search, 10);
  const hardBefore = difficultyValue(before.difficulty);
  const hardNow = difficultyValue(now.difficulty);
  const nowIds = new Set(firstTen(now).map((app) => app.id));
  const beforeIds = new Set(firstTen(before).map((app) => app.id));
  return {
    since: before.at,
    ...(appId ? { rank: { before: rankIn(before.search, appId), after: rankIn(now.search, appId) } } : {}),
    ...(now.popularity && before.popularity && now.popularity.source === before.popularity.source
      ? { popularity: { before: before.popularity.value, after: now.popularity.value } }
      : {}),
    // A difficulty not known at either end, or a search with no apps, has
    // nothing to compare: a look-up kept with no apps holds 0, which read as
    // "Difficulty 0 to 35" (ninth audit).
    ...(hardBefore !== null && hardNow !== null ? { difficulty: { before: hardBefore, after: hardNow } } : {}),
    joined: firstTen(now).filter((app) => !beforeIds.has(app.id)),
    left: firstTen(before).filter((app) => !nowIds.has(app.id)),
  };
}

/** Searches the store offers that carry on from a keyword, without the keyword itself. */
export function longerSearches(term: string, suggestions: string[] | null): string[] {
  return (suggestions ?? []).filter((suggestion) => continues(term, suggestion));
}
