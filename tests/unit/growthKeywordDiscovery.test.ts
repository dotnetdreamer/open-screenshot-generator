// Keyword discovery (keywordDiscovery.ts): the phrases a store page can rank
// for, how candidates from four sources take turns, the weekly search budget
// and each phrase's state, and a country's run end to end, with a search and
// storage of the test's own (runDiscoveryCountry). Gap analysis against the
// apps followed (keywordGaps.ts), and how ranks moved after each change to the
// store page (rankImpact.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addDays, today, weekStart } from '@/lib/growth/dates';
import {
  DISCOVERY_WEEKLY_SEARCHES,
  MAX_KEPT,
  RECHECK_AFTER_DAYS,
  discoveryCandidates,
  discoveryCounts,
  discoveryPlan,
  discoverySearch,
  dueTerms,
  emptyDiscovery,
  isDiscoveryDue,
  listingCombos,
  mergeCandidates,
  nextWeek,
  remainingSearches,
  runDiscoveryCountry,
  shownState,
  withQuietRun,
  withSearch,
  withState,
  type DiscoveredTerm,
  type DiscoveryRecord,
  type DiscoverySearch,
  type DiscoverySources,
  type DiscoveryStorage,
} from '@/lib/growth/keywordDiscovery';
import { GAP_LIST_LABELS, gapCounts, gapRows, gapSize, gapView, gapWords, gapsCsv, noBestWords } from '@/lib/growth/keywordGaps';
import { changeDays, rankImpacts } from '@/lib/growth/rankImpact';
import type { KeywordDay, KeywordSearch, SearchApp } from '@/lib/growth/keywords';
import type { TimelineEvent } from '@/lib/growth/types';

const LUDO = { locale: 'en-US', name: 'Ludo Wala: Board Game', subtitle: 'Play ludo with friends', keywords: 'dice,multiplayer,offline game,classic' };

// --- the store page's phrases ----------------------------------------------------------

test('a store page gives its written phrases first, then its keywords, then pairs across fields', () => {
  const combos = listingCombos(LUDO, 'appstore', 200);
  assert.deepEqual(combos.slice(0, 6), ['ludo', 'ludo wala', 'wala', 'board', 'board game', 'game']);
  for (const phrase of ['play ludo', 'friends', 'dice', 'offline game', 'classic']) assert.ok(combos.includes(phrase), phrase);
  assert.ok(combos.indexOf('dice') < combos.indexOf('ludo dice'), 'keywords as written come before pairs');
  assert.ok(combos.includes('ludo dice') && combos.includes('play multiplayer'), 'pairs from two fields');
  assert.ok(!combos.includes('wala board'), 'no phrase across the colon');
  assert.ok(!combos.includes('ludo ludo'));
  assert.ok(!combos.some((phrase) => phrase.split(' ').includes('with')), 'stopwords are left out');
});

test('a Google Play page reads only its title and short description', () => {
  const combos = listingCombos(LUDO, 'playstore', 200);
  assert.ok(combos.includes('ludo wala') && combos.includes('play ludo'));
  assert.ok(!combos.includes('dice') && !combos.includes('multiplayer'), 'Google Play has no keywords field');
});

test('a Japanese page gives its parts and keywords as written', () => {
  const combos = listingCombos({ locale: 'ja', name: '家計簿: お金の管理', subtitle: '', keywords: '節約,貯金' }, 'appstore');
  assert.deepEqual(combos, ['家計簿', 'お金の管理', '節約', '貯金']);
});

test('candidates take turns by source, each once, and tracked keywords are never candidates', () => {
  const candidates = discoveryCandidates({
    locale: LUDO,
    store: 'appstore',
    language: 'en-US',
    suggestions: ['ludo king', 'ludo star', 'Ludo'],
    reviewPhrases: ['offline mode'],
    competitorNames: ['Ludo King', 'Ludo STAR'],
    tracked: new Set(['ludo wala']),
  });
  const terms = candidates.map((candidate) => candidate.term);
  assert.deepEqual(terms.slice(0, 6), ['ludo', 'wala', 'ludo king', 'ludo star', 'offline mode', 'king']);
  assert.ok(!terms.includes('ludo wala'), 'tracked already');
  assert.deepEqual(candidates.find((candidate) => candidate.term === 'ludo')?.sources, ['listing', 'suggestions', 'competitors']);
  assert.equal(new Set(terms).size, terms.length, 'each term once');
});

test('without a store page the app name still gives candidates', () => {
  const candidates = discoveryCandidates({ locale: null, appName: 'Habit Garden', store: 'appstore', language: 'en-US', tracked: new Set() });
  assert.deepEqual(
    candidates.map((candidate) => candidate.term),
    ['habit', 'habit garden', 'garden']
  );
});

// --- the record --------------------------------------------------------------------------

const MONDAY = '2026-11-30';
const NOW = Date.parse('2026-12-02T10:00:00Z');
const DAY = '2026-12-02';
const DAY_MS = 86_400_000;

function app(id: string, name = id): SearchApp {
  return { id, name, developer: '', iconUrl: null, rating: null, ratingCount: null, priceLabel: '', genre: '', screenshots: [] };
}

function search(ids: string[], at = NOW): Pick<KeywordSearch, 'ids' | 'top' | 'at'> {
  return { ids, top: ids.slice(0, 10).map((id) => app(id, `App ${id}`)), at };
}

test('new candidates wait, tracked ones are tracked, and a phrase no longer tracked goes back to its search', () => {
  let record = emptyDiscovery('owner', 'US', DAY);
  assert.equal(record.week, MONDAY);
  record = mergeCandidates(record, [{ term: 'ludo', sources: ['listing'] }, { term: 'dice', sources: ['listing'] }], new Set(['dice']), NOW);
  assert.equal(record.terms.ludo.state, 'waiting');
  assert.equal(record.terms.dice.state, 'tracked');
  record = withSearch(record, 'ludo', search(['1', '2', 'me']), 'me', DAY);
  assert.equal(record.terms.ludo.state, 'ranked');
  assert.equal(record.terms.ludo.rank, 3);
  assert.equal(record.terms.ludo.total, 3);
  assert.deepEqual(record.terms.ludo.first, { id: '1', name: 'App 1' });
  record = mergeCandidates(record, [{ term: 'ludo', sources: ['reviews'] }], new Set(), NOW);
  assert.deepEqual(record.terms.ludo.sources, ['listing', 'reviews']);
  assert.equal(record.terms.dice.state, 'waiting', 'untracked before any search: waiting again');
  record = withSearch(record, 'dice', search(['1']), 'me', DAY);
  assert.equal(record.terms.dice.state, 'not-found');
  assert.equal(record.terms.dice.rank, null);
});

test('the week has a budget, a new week starts again, and the user\'s choice outlives a search', () => {
  let record: DiscoveryRecord = { ...emptyDiscovery('owner', 'US', DAY), used: DISCOVERY_WEEKLY_SEARCHES - 2 };
  const candidates = ['a', 'b', 'c', 'd'].map((term) => ({ term, sources: ['listing' as const] }));
  record = mergeCandidates(record, candidates, new Set(), NOW);
  assert.deepEqual(dueTerms(record, candidates, DAY, NOW), ['a', 'b'], 'two searches left this week');
  assert.deepEqual(dueTerms(record, candidates, '2026-12-07', NOW), ['a', 'b', 'c', 'd'], 'Monday brings the budget back');
  assert.equal(remainingSearches(record, DAY), 2);
  assert.equal(nextWeek(DAY), '2026-12-07');

  record = withState(record, 'a', 'dismissed');
  assert.deepEqual(dueTerms(record, candidates, DAY, NOW), ['b', 'c'], 'a dismissed phrase is never searched');
  record = withSearch(record, 'a', search(['me']), 'me', DAY);
  assert.equal(record.terms.a.state, 'dismissed', 'dismissed while its search was out: it stays dismissed');
  record = withState(record, 'a', 'restored');
  assert.equal(record.terms.a.state, 'ranked');
  assert.equal(record.used, DISCOVERY_WEEKLY_SEARCHES - 1);
  record = withSearch(record, 'b', search(['x']), 'me', '2026-12-08');
  assert.equal(record.week, '2026-12-07');
  assert.equal(record.used, 1, 'a search in a new week starts its count again');
});

test('a phrase searched four weeks ago or more is searched again, oldest first, after the waiting ones', () => {
  const old = NOW - RECHECK_AFTER_DAYS * 86_400_000;
  const record: DiscoveryRecord = {
    ...emptyDiscovery('owner', 'US', DAY),
    terms: {
      fresh: { term: 'fresh', sources: ['listing'], state: 'ranked', rank: 4, addedAt: 0, checkedAt: NOW - 86_400_000 },
      older: { term: 'older', sources: ['listing'], state: 'not-found', rank: null, addedAt: 0, checkedAt: old - 5 },
      oldest: { term: 'oldest', sources: ['listing'], state: 'ranked', rank: 9, addedAt: 0, checkedAt: old - 10 },
      next: { term: 'next', sources: ['reviews'], state: 'waiting', addedAt: 0 },
    },
  };
  assert.deepEqual(dueTerms(record, [], DAY, NOW), ['next', 'oldest', 'older']);
});

test('counts and states shown follow the list as it is now', () => {
  const record: DiscoveryRecord = {
    ...emptyDiscovery('owner', 'US', DAY),
    terms: {
      a: { term: 'a', sources: [], state: 'ranked', rank: 4, addedAt: 0 },
      b: { term: 'b', sources: [], state: 'tracked', rank: null, addedAt: 0 },
      c: { term: 'c', sources: [], state: 'dismissed', rank: 2, addedAt: 0 },
      d: { term: 'd', sources: [], state: 'waiting', addedAt: 0 },
    },
  };
  assert.deepEqual(discoveryCounts(record, new Set(['a'])), { ranked: 0, notFound: 1, waiting: 1, dismissed: 1, tracked: 1 });
  assert.equal(shownState(record.terms.b, new Set()), 'not-found', 'no longer tracked: what its search said');
});

test('the background pass runs a country in a new week, or after a run cut short, never within an hour of a failure', () => {
  assert.equal(isDiscoveryDue(null, DAY, NOW), true);
  const ran: DiscoveryRecord = { ...emptyDiscovery('owner', 'US', DAY), used: 10, ranAt: NOW };
  assert.equal(isDiscoveryDue(ran, DAY, NOW), false, 'ran this week');
  assert.equal(isDiscoveryDue(ran, '2026-12-07', NOW), true, 'a new week');
  assert.equal(isDiscoveryDue({ ...ran, unfinished: true }, DAY, NOW), true, 'cut short with searches left');
  assert.equal(isDiscoveryDue({ ...ran, unfinished: true, used: DISCOVERY_WEEKLY_SEARCHES }, DAY, NOW), false, 'no searches left');
  assert.equal(isDiscoveryDue({ ...ran, unfinished: true, failedAt: NOW - 60_000 }, DAY, NOW), false, 'failed a minute ago');
});

test('a run with nothing to search notes the week, so the pass leaves the country until Monday', () => {
  const lastWeek: DiscoveryRecord = { ...emptyDiscovery('owner', 'US', '2026-11-25'), used: 12, ranAt: NOW - 7 * DAY_MS };
  assert.equal(isDiscoveryDue(lastWeek, DAY, NOW), true, 'a new week');
  const quiet = withQuietRun(lastWeek, DAY, NOW);
  assert.equal(quiet.week, MONDAY);
  assert.equal(quiet.used, 0, "last week's searches are not this week's");
  assert.equal(quiet.ranAt, NOW);
  assert.equal(isDiscoveryDue(quiet, DAY, NOW + 30 * 60_000), false, 'half an hour later');
  assert.equal(isDiscoveryDue(quiet, '2026-12-07', NOW + 5 * DAY_MS), true, 'Monday');
  assert.equal(withQuietRun({ ...emptyDiscovery('owner', 'US', DAY), used: 7, unfinished: true }, DAY, NOW).used, 7, "this week's searches stay counted");
});

test('new candidates get their room before they join: the oldest not found, dismissed and ranked phrases make it, never a tracked one', () => {
  const terms: Record<string, DiscoveredTerm> = {};
  const put = (term: string, state: DiscoveredTerm['state'], daysOld: number) => {
    const searched = state === 'waiting' ? {} : { rank: state === 'not-found' ? null : 5, total: 50, checkedAt: NOW - DAY_MS };
    terms[term] = { term, sources: ['listing'], state, addedAt: NOW - daysOld * DAY_MS, ...searched };
  };
  // "ranked 0" is the oldest, 400 days old.
  for (let index = 0; index < 380; index += 1) put(`ranked ${index}`, 'ranked', 400 - index);
  put('old dismissed', 'dismissed', 500);
  put('tracked long ago', 'tracked', 900);
  for (let index = 0; index < 10; index += 1) put(`waiting ${index}`, 'waiting', 2);
  let record: DiscoveryRecord = { ...emptyDiscovery('owner', 'US', DAY), terms };
  assert.equal(Object.keys(record.terms).length, 392);

  const fresh = Array.from({ length: 20 }, (_, index) => ({ term: `new ${index}`, sources: ['reviews' as const] }));
  record = mergeCandidates(record, fresh, new Set(['tracked long ago']), NOW);
  assert.equal(Object.keys(record.terms).length, MAX_KEPT);
  for (const { term } of fresh) assert.equal(record.terms[term]?.state, 'waiting', `${term} joined and stayed`);
  for (let index = 0; index < 10; index += 1) assert.ok(record.terms[`waiting ${index}`], `waiting ${index} stays`);
  assert.equal(record.terms['tracked long ago']?.state, 'tracked', 'a tracked phrase stays, however old');
  assert.equal(record.terms['old dismissed'], undefined, 'the oldest phrase made room first');
  for (let index = 0; index <= 10; index += 1) assert.equal(record.terms[`ranked ${index}`], undefined, `ranked ${index} made room`);
  assert.ok(record.terms['ranked 11'], 'only as many as the new ones needed');
  assert.deepEqual(record.pastDismissed, ['old dismissed']);

  record = mergeCandidates(record, [{ term: 'old dismissed', sources: ['listing'] }], new Set(), NOW);
  assert.equal(record.terms['old dismissed'], undefined, 'a dismissed phrase that made room never comes back');
  assert.equal(Object.keys(record.terms).length, MAX_KEPT);
});

test("discovery's searches store nothing of their own", async () => {
  const calls: unknown[][] = [];
  const searchIn: NonNullable<Parameters<typeof discoverySearch>[1]> = async (...args) => {
    calls.push(args);
    return { term: args[1], country: args[2], at: NOW, ids: [], top: [] };
  };
  const signal = new AbortController().signal;
  await discoverySearch('playstore', searchIn)('ludo', 'GB', signal);
  assert.deepEqual(calls, [['playstore', 'ludo', 'GB', signal, { keep: false }]]);
});

// --- a run, end to end ------------------------------------------------------------------

/** Storage in memory, with the keyword list and the candidates' sources a test sets. */
function memory(start: DiscoveryRecord | null, list: string[], sources: Partial<DiscoverySources> = {}) {
  let record = start;
  const state = { list: [...list], sourceReads: 0 };
  const storage: DiscoveryStorage = {
    read: async () => (record ? structuredClone(record) : null),
    change: async (owner, country, change) => {
      record = change(record ? structuredClone(record) : emptyDiscovery(owner, country, today()));
      return structuredClone(record);
    },
    tracked: async () => [...state.list],
    sources: async () => {
      state.sourceReads += 1;
      return { locale: null, appName: 'Habit Garden', competitorNames: [], reviewPhrases: [], ...sources };
    },
  };
  return { storage, state, record: () => record };
}

/** A store search that lists the user's app ("me") at the rank given for a term, and not at all for any other. */
function fakeSearch(ranks: Record<string, number>, during?: (term: string) => Promise<void>) {
  const asked: string[] = [];
  const search: DiscoverySearch = async (term, country) => {
    asked.push(term);
    await during?.(term);
    const ids = Array.from({ length: 20 }, (_, index) => `other${index}`);
    if (ranks[term]) ids.splice(ranks[term] - 1, 0, 'me');
    return { term, country, at: Date.now(), ids, top: ids.slice(0, 10).map((id) => app(id)) };
  };
  return { search, asked };
}

test("a country's run searches each candidate once, writes what it found, and the pass leaves the country alone after it", async () => {
  const day = today();
  const store = memory(null, ['habit tracker'], { reviewPhrases: ['streak reminder'] });
  const { search, asked } = fakeSearch({ habit: 3, garden: 12 });
  const suggested: string[] = [];
  const signal = new AbortController().signal;
  const run = (onlyDue: boolean) =>
    runDiscoveryCountry({
      owner: 'owner',
      appId: 'me',
      country: 'US',
      tracked: ['habit tracker'],
      search,
      suggest: async (typed) => {
        suggested.push(typed);
        return ['habit tracker', 'habit tracker app'];
      },
      onlyDue,
      signal,
      storage: store.storage,
    });

  assert.deepEqual(await run(true), { searches: 5, failed: 0, ran: true });
  assert.deepEqual(suggested, ['habit tracker'], 'the store is asked about the tracked keyword');
  assert.deepEqual(asked, ['habit', 'habit garden', 'habit tracker app', 'streak reminder', 'garden'], 'the sources take turns, and the tracked keyword is no candidate');
  const record = store.record()!;
  assert.equal(record.week, weekStart(day));
  assert.equal(record.used, 5);
  assert.equal(record.unfinished, false);
  assert.deepEqual(
    Object.values(record.terms).map((entry) => [entry.term, entry.state, entry.rank]),
    [
      ['habit', 'ranked', 3],
      ['habit garden', 'not-found', null],
      ['habit tracker app', 'not-found', null],
      ['streak reminder', 'not-found', null],
      ['garden', 'ranked', 12],
    ]
  );
  assert.deepEqual(record.terms['habit tracker app'].sources, ['suggestions']);

  assert.deepEqual(await run(true), { searches: 0, failed: 0, ran: false }, 'the week is done');
  assert.equal(store.state.sourceReads, 1, 'nothing read again');
  assert.equal(suggested.length, 1, 'and the store not asked again');
  assert.equal(asked.length, 5);
});

test('Look now works before anything is tracked: the store page gives the phrases and the seeds for the suggestions', async () => {
  assert.deepEqual(discoveryPlan(null), { tracked: [], countries: ['US'] }, 'no list saved yet');
  assert.deepEqual(discoveryPlan(null, ['GB']), { tracked: [], countries: ['GB'] });
  assert.deepEqual(discoveryPlan({ keywords: [{ term: 'ludo', addedAt: 1 }], countries: ['DE', 'US'] }), { tracked: ['ludo'], countries: ['DE', 'US'] });

  const store = memory(null, [], { locale: LUDO, appName: undefined });
  const { search, asked } = fakeSearch({ ludo: 4 });
  const suggested: string[] = [];
  const result = await runDiscoveryCountry({
    owner: 'owner',
    appId: 'me',
    country: 'US',
    tracked: [],
    search,
    suggest: async (typed) => {
      suggested.push(typed);
      return [`${typed} online`];
    },
    signal: new AbortController().signal,
    storage: store.storage,
  });
  assert.equal(result.ran, true);
  assert.ok(result.searches > 0, 'searches ran');
  assert.deepEqual(suggested, listingCombos(LUDO, 'appstore').slice(0, 5), "the store is asked about the store page's first phrases");
  assert.ok(asked.includes('ludo'));
  assert.equal(store.record()!.terms.ludo.rank, 4);
});

test('a quiet week is noted, so the pass does not run the country again every half hour', async () => {
  const day = today();
  const searched = (term: string): DiscoveredTerm => ({ term, sources: ['listing'], state: 'ranked', rank: 4, total: 20, addedAt: Date.now() - 20 * DAY_MS, checkedAt: Date.now() - 3 * DAY_MS });
  const start: DiscoveryRecord = {
    owner: 'owner',
    country: 'US',
    week: addDays(weekStart(day), -7),
    used: 12,
    ranAt: Date.now() - 3 * DAY_MS,
    terms: { habit: searched('habit'), 'habit garden': searched('habit garden'), garden: searched('garden') },
  };
  const store = memory(start, []);
  const { search, asked } = fakeSearch({});
  const signal = new AbortController().signal;
  const pass = () => runDiscoveryCountry({ owner: 'owner', appId: 'me', country: 'US', tracked: [], search, suggest: null, onlyDue: true, signal, storage: store.storage });

  assert.deepEqual(await pass(), { searches: 0, failed: 0, ran: true }, 'a new week: the pass runs it and finds nothing due');
  assert.equal(store.record()!.week, weekStart(day));
  assert.equal(store.record()!.used, 0);
  assert.deepEqual(await pass(), { searches: 0, failed: 0, ran: false }, 'the next pass leaves it alone');
  assert.equal(store.state.sourceReads, 1);
  assert.deepEqual(asked, []);
});

test('a phrase dismissed or tracked while a run goes on is not searched', async () => {
  const store = memory(null, []);
  const { search, asked } = fakeSearch({ habit: 2 }, async (term) => {
    if (term !== 'habit') return;
    // While "habit" is out, the user dismisses "garden" and tracks "habit garden".
    await store.storage.change('owner', 'US', (record) => withState(record, 'garden', 'dismissed'));
    store.state.list.push('habit garden');
  });
  const result = await runDiscoveryCountry({ owner: 'owner', appId: 'me', country: 'US', tracked: [], search, suggest: null, signal: new AbortController().signal, storage: store.storage });
  assert.deepEqual(asked, ['habit']);
  assert.equal(result.searches, 1);
  assert.equal(store.record()!.used, 1, 'one search spent');
  assert.equal(store.record()!.terms.garden.state, 'dismissed');
});

// The eighth audit stopped a rank check while a stored search was read: the
// read came back, and the check saved it and went on through the rest. These
// are the same Stop in discovery, where a search kept within the hour or a
// stored suggestion answers without the network.

test('Stop while a search is answered from storage ends the run: the late answer is not saved and no other phrase is searched', async () => {
  const store = memory(null, []);
  const stop = new AbortController();
  const { search, asked } = fakeSearch({ habit: 2, garden: 5 }, async (term) => {
    // The stored answer comes back after Stop, as a database read does.
    if (term === 'habit') stop.abort();
  });
  await assert.rejects(
    runDiscoveryCountry({ owner: 'owner', appId: 'me', country: 'US', tracked: [], search, suggest: null, signal: stop.signal, storage: store.storage }),
    { name: 'AbortError' }
  );
  assert.deepEqual(asked, ['habit']);
  assert.notEqual(store.record()!.terms.habit.state, 'ranked', 'the answer that came after Stop is not saved');
  assert.equal(store.record()!.used, 0, 'and no search is counted');
  assert.equal(store.record()!.unfinished, true);
});

test('Stop while a found rank is being saved keeps that rank and starts no other search', async () => {
  const base = memory(null, []);
  const stop = new AbortController();
  const storage: DiscoveryStorage = {
    ...base.storage,
    change: async (owner, country, change) => {
      const next = await base.storage.change(owner, country, change);
      if (next.terms.habit?.state === 'ranked') stop.abort();
      return next;
    },
  };
  const { search, asked } = fakeSearch({ habit: 2, garden: 5 });
  await assert.rejects(runDiscoveryCountry({ owner: 'owner', appId: 'me', country: 'US', tracked: [], search, suggest: null, signal: stop.signal, storage }), { name: 'AbortError' });
  assert.deepEqual(asked, ['habit'], 'the next phrase is not searched');
  assert.equal(base.record()!.terms.habit.rank, 2, 'what came before Stop is kept');
});

test('Stop while stored suggestions are read ends the run before any candidate is written', async () => {
  const store = memory(null, ['habit tracker', 'garden planner']);
  const stop = new AbortController();
  const suggested: string[] = [];
  const { search, asked } = fakeSearch({});
  await assert.rejects(
    runDiscoveryCountry({
      owner: 'owner',
      appId: 'me',
      country: 'US',
      tracked: ['habit tracker', 'garden planner'],
      search,
      suggest: async (typed) => {
        suggested.push(typed);
        stop.abort();
        return [`${typed} app`];
      },
      signal: stop.signal,
      storage: store.storage,
    }),
    { name: 'AbortError' }
  );
  assert.deepEqual(suggested, ['habit tracker'], 'the second seed is not asked about');
  assert.equal(store.record(), null, 'no candidate is written');
  assert.deepEqual(asked, []);
});

test("Stop while the app's own words are read ends the run before any candidate is written", async () => {
  const base = memory(null, []);
  const stop = new AbortController();
  const storage: DiscoveryStorage = {
    ...base.storage,
    sources: async (...args) => {
      const sources = await base.storage.sources(...args);
      // The store page and reviews come back from the database after Stop.
      stop.abort();
      return sources;
    },
  };
  const { search, asked } = fakeSearch({ habit: 2 });
  await assert.rejects(runDiscoveryCountry({ owner: 'owner', appId: 'me', country: 'US', tracked: [], search, suggest: null, signal: stop.signal, storage }), { name: 'AbortError' });
  assert.equal(base.record(), null, 'no candidate is written');
  assert.deepEqual(asked, []);
});

// --- gaps --------------------------------------------------------------------------------

function row(term: string, date: string, rank: number | null, rivals: Record<string, number | null>, total = 200): KeywordDay {
  return { key: `me|US|${term}|${date}`, appId: 'me', term, country: 'US', date, rank, total, rivals, at: Date.parse(`${date}T08:00:00Z`) };
}

const TODAY = '2026-12-04';

test('each keyword lands in the lists its ranks say, with apps not checked left out', () => {
  const history = new Map<string, KeywordDay[]>([
    ['ludo board', [row('ludo board', TODAY, null, { r1: 5, r2: null })]],
    ['dice game', [row('dice game', TODAY, 20, { r1: 3, r2: 50 })]],
    ['classic ludo', [row('classic ludo', TODAY, 2, { r1: 10, r2: null })]],
    ['board offline', [row('board offline', TODAY, null, { r1: null, r2: null })]],
    ['ludo star', [row('ludo star', TODAY, 150, { r1: 25, r2: 120, r3: 60 })]],
    ['old one', [row('old one', '2026-11-20', 7, { r1: 9 })]],
  ]);
  const rows = gapRows([...history.keys(), 'never checked'], history, ['r1', 'r2', 'r3'], TODAY);
  const lists = Object.fromEntries(rows.map((entry) => [entry.term, entry.lists]));
  assert.deepEqual(lists, {
    'ludo board': ['only-them'],
    'dice game': ['behind'],
    'classic ludo': ['ahead'],
    'board offline': ['nobody'],
    'ludo star': ['only-them', 'behind'],
    'old one': ['ahead'],
  });
  assert.ok(!rows.some((entry) => entry.term === 'never checked'));
  assert.equal(rows.find((entry) => entry.term === 'old one')?.stale, true);
  assert.deepEqual(gapCounts(rows), { 'only-them': 2, behind: 2, ahead: 2, nobody: 1 });
  const dice = rows.find((entry) => entry.term === 'dice game')!;
  assert.deepEqual(dice.best, { id: 'r1', rank: 3 });
  assert.equal(dice.above, 1);
  assert.equal(dice.below, 1);
  assert.equal(gapSize(dice), 17);
  assert.deepEqual(rows.find((entry) => entry.term === 'ludo board')?.rivals, [{ id: 'r1', rank: 5 }, { id: 'r2', rank: null }]);
});

test('seen against one app, the lists are worked out again, biggest gap first', () => {
  const history = new Map<string, KeywordDay[]>([
    ['dice game', [row('dice game', TODAY, 20, { r1: 3, r2: 50 })]],
    ['ludo star', [row('ludo star', TODAY, 150, { r1: 25, r2: 120 })]],
    ['classic', [row('classic', TODAY, 40, { r1: 2 })]],
  ]);
  const rows = gapRows([...history.keys()], history, ['r1', 'r2'], TODAY);
  assert.deepEqual(
    gapView(rows, 'all').map((entry) => entry.term),
    ['ludo star', 'classic', 'dice game']
  );
  const r2 = gapView(rows, 'all', 'r2');
  assert.deepEqual(
    r2.map((entry) => [entry.term, entry.lists]),
    [
      ['ludo star', ['behind']],
      ['dice game', ['ahead']],
    ]
  );
  assert.deepEqual(gapView(rows, 'only-them').map((entry) => entry.term), ['ludo star']);
});

test('a keyword last checked before any app followed now says Not checked, never that no one was found', () => {
  const history = new Map<string, KeywordDay[]>([
    ['ludo', [row('ludo', TODAY, 4, {})]],
    ['dice', [row('dice', TODAY, null, {})]],
    ['board', [row('board', TODAY, 6, { r1: null })]],
    ['star', [row('star', TODAY, null, { r1: null })]],
  ]);
  const all = new Map(gapView(gapRows([...history.keys()], history, ['r1'], TODAY), 'all').map((entry) => [entry.term, entry]));
  for (const term of ['ludo', 'dice']) {
    const entry = all.get(term)!;
    assert.deepEqual(entry.lists, [], `${term} is in no list`);
    assert.deepEqual(gapWords(entry), { text: 'Not checked', tone: 'muted' }, term);
    assert.equal(noBestWords(entry), 'Not checked', term);
  }
  assert.deepEqual(gapWords(all.get('board')!), { text: 'Only your app ranks', tone: 'good' }, 'checked, and not found');
  assert.equal(noBestWords(all.get('board')!), 'Not found');
  assert.deepEqual(gapWords(all.get('star')!), { text: 'No apps rank', tone: 'muted' });
  assert.deepEqual(gapWords({ own: 20, best: { id: 'r1', rank: 3 }, rivals: [{ id: 'r1', rank: 3 }] }), { text: '17 places behind', tone: 'bad' });
  assert.deepEqual(gapWords({ own: 2, best: { id: 'r1', rank: 3 }, rivals: [{ id: 'r1', rank: 3 }] }), { text: '1 place ahead', tone: 'good' });
  assert.deepEqual(gapWords({ own: null, best: { id: 'r1', rank: 3 }, rivals: [{ id: 'r1', rank: 3 }] }), { text: "Your app is missing", tone: 'bad' });
});

test('the gaps as a CSV file name every app, and a rank not checked says so', () => {
  const history = new Map<string, KeywordDay[]>([
    ['a', [row('a', TODAY, null, { r1: 4 })]],
    ['b', [row('b', TODAY, 3, { r1: null, r2: 8 })]],
  ]);
  const csv = gapsCsv(gapRows(['a', 'b'], history, ['r1', 'r2'], TODAY), new Map([['r1', 'Ludo King'], ['r2', 'Ludo, Star']]), 'US');
  assert.equal(
    csv,
    [
      'Keyword,Country,Day,Your rank,Ludo King,"Ludo, Star",Lists',
      `a,United States,${TODAY},Not found,4,Not checked,${GAP_LIST_LABELS['only-them']}`,
      `b,United States,${TODAY},3,Not found,8,${GAP_LIST_LABELS.ahead}`,
      '',
    ].join('\r\n')
  );
});

// --- rank impact -------------------------------------------------------------------------

function event(id: string, date: string, kind: TimelineEvent['kind'], extra: Partial<TimelineEvent> = {}): TimelineEvent {
  return { id, appId: 'me', date, kind, title: id, origin: 'auto', createdAt: Date.parse(`${date}T12:00:00Z`), ...extra };
}

const EVENTS: TimelineEvent[] = [
  // A store page change waiting for version 2.0, which came out on Oct 10.
  event('page', '2026-10-05', 'listing', { version: '2.0', origin: 'listing' }),
  event('v2', '2026-10-10', 'release', { version: '2.0' }),
  event('shots', '2026-10-15', 'screenshots'),
  event('feature', '2026-10-12', 'featured'),
  event('held', '2026-10-20', 'screenshots', { waitsForReview: true }),
];

const HISTORY = new Map<string, KeywordDay[]>([
  [
    'ludo',
    [row('ludo', '2026-10-08', 30, {}), row('ludo', '2026-10-17', 20, {}), row('ludo', '2026-10-24', 15, {}), row('ludo', '2026-11-07', 12, {})],
  ],
  ['dice', [row('dice', '2026-10-09', null, {}), row('dice', '2026-10-18', 80, {}), row('dice', '2026-10-24', null, {}), row('dice', '2026-11-08', 70, {})]],
]);

test('changes are grouped by the day they went live, and featuring and held changes are left out', () => {
  const days = changeDays(EVENTS);
  assert.deepEqual(
    days.map((day) => [day.id, day.kinds]),
    [
      ['change:2026-10-15', ['screenshots']],
      ['change:2026-10-10', ['listing', 'release']],
    ]
  );
});

test('ranks 7, 14 and 28 days after a change, against the last reading before it', () => {
  const impacts = rankImpacts({
    events: EVENTS,
    history: HISTORY,
    terms: ['ludo', 'dice'],
    country: 'US',
    today: '2026-11-20',
    visibility: (keywords) => keywords.filter((keyword) => typeof keyword.rank === 'number').length * 50,
  });
  const v2 = impacts.find((impact) => impact.change.date === '2026-10-10')!;
  assert.equal(v2.baseline, '2026-10-09');
  const [week, fortnight, month] = v2.windows;
  assert.equal(week.status, 'measured');
  assert.deepEqual(
    week.moves.map((move) => [move.term, move.before, move.after, move.afterDate]),
    [
      ['ludo', 30, 20, '2026-10-17'],
      ['dice', null, 80, '2026-10-18'],
    ]
  );
  assert.equal(week.median, 10);
  assert.deepEqual([week.rose, week.fell, week.same, week.found, week.lost], [1, 0, 0, 1, 0]);
  assert.deepEqual(week.visibility, { before: 50, after: 100, change: 50 });
  assert.deepEqual(week.overlaps, ['change:2026-10-15'], 'the screenshots went live inside the first week');
  assert.equal(fortnight.median, 15);
  assert.deepEqual([fortnight.rose, fortnight.same], [1, 1], 'not found both times counts as the same');
  assert.equal(month.due, '2026-11-07');
  assert.deepEqual(
    month.moves.map((move) => [move.term, move.after]),
    [
      ['ludo', 12],
      ['dice', 70],
    ]
  );
});

test('a change that went live between the readings compared is named, before the change or after the window\'s day', () => {
  const impacts = rankImpacts({
    // A price cut the day after the first "ludo" reading, and a sale on the day "dice" was read a day late.
    events: [...EVENTS, event('cut', '2026-10-09', 'price'), event('sale', '2026-10-18', 'price')],
    history: HISTORY,
    terms: ['ludo', 'dice'],
    country: 'US',
    today: '2026-11-20',
  });
  const v2 = impacts.find((impact) => impact.change.date === '2026-10-10')!;
  const [week] = v2.windows;
  assert.deepEqual(
    week.moves.map((move) => [move.term, move.beforeDate, move.afterDate]),
    [
      ['ludo', '2026-10-08', '2026-10-17'],
      ['dice', '2026-10-09', '2026-10-18'],
    ]
  );
  assert.deepEqual(week.overlaps, ['change:2026-10-18', 'change:2026-10-15', 'change:2026-10-09']);
  // A window with no reading yet names what went live up to its day, as before.
  const sale = impacts.find((impact) => impact.change.date === '2026-10-18')!;
  assert.equal(sale.windows[0].due, '2026-10-25');
  assert.deepEqual(sale.windows[0].overlaps, []);
});

test('a window not reached yet waits, one with no reading says so, and a change with no reading before has no start', () => {
  const impacts = rankImpacts({
    events: [
      event('new', '2026-11-15', 'release', { version: '3.0' }),
      event('unchecked', '2026-11-18', 'price'),
      event('early', '2026-09-01', 'release', { version: '1.0' }),
      ...EVENTS,
    ],
    history: HISTORY,
    terms: ['ludo', 'dice'],
    country: 'US',
    today: '2026-11-20',
  });
  const latest = impacts.find((impact) => impact.change.date === '2026-11-15')!;
  assert.equal(latest.windows[0].status, 'waiting', 'Nov 22 has not come yet');
  assert.equal(latest.windows[0].median, null);
  const unchecked = impacts.find((impact) => impact.change.date === '2026-11-18')!;
  assert.deepEqual(
    unchecked.windows.map((window) => window.status),
    ['no-baseline', 'no-baseline', 'no-baseline'],
    'no reading in the week before: never measured, even before its days come'
  );
  const early = impacts.find((impact) => impact.change.date === '2026-09-01')!;
  assert.equal(early.baseline, null);
  assert.deepEqual(
    early.windows.map((window) => window.status),
    ['no-baseline', 'no-baseline', 'no-baseline']
  );
  const shots = impacts.find((impact) => impact.change.date === '2026-10-15')!;
  // Oct 22 to 25 has no reading (Oct 24 is one): the 7-day window measures Oct 24.
  assert.equal(shots.windows[0].moves[0].afterDate, '2026-10-24');
  // Oct 29 to Nov 1 has none at all, long past: no check.
  assert.equal(shots.windows[1].status, 'no-check');
  assert.equal(shots.windows[1].visibility, null);
});
