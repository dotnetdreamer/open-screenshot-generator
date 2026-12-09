// The scores beside each keyword (keywordScores.ts): the popularity estimate
// and when Apple's own score replaces it, difficulty, opportunity, what kind
// of search a keyword is, visibility and share of voice, and volatility.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { VoiceBar } from '@/components/open-screenshot-generator/growth/GrowthKeywordScores';
import type { KeywordDay, KeywordSearch, SearchApp } from '@/lib/growth/keywords';
import type { KeywordPopularity } from '@/lib/growth/popularity';
import type { SuggestReach } from '@/lib/growth/storeSuggest';
import {
  ADS_UNLISTED_CAP,
  brandAppOf,
  brandName,
  brandOf,
  difficultyOf,
  difficultyValue,
  estimateFrom,
  keywordKindOf,
  nameCarries,
  opportunityFrom,
  opportunityOf,
  placeWeight,
  popularityFor,
  popularitySignals,
  reachValue,
  shareOfVoice,
  shuffleBetween,
  visibilityNow,
  visibilityOf,
  voiceForAgent,
  voiceState,
  volatilityOf,
} from '@/lib/growth/keywordScores';

function app(id: string, name: string, ratingCount: number | null, extra: Partial<SearchApp> = {}): SearchApp {
  return { id, name, developer: '', rating: 4.5, ratingCount, genre: 'Games', iconUrl: null, priceLabel: 'Free', screenshots: [], ...extra };
}

function search(term: string, apps: SearchApp[], extra: Partial<KeywordSearch> = {}): KeywordSearch {
  return { term, country: 'US', at: 1, ids: apps.map((entry) => entry.id), top: apps.slice(0, 10), rest: apps.slice(10), ...extra };
}

function reach(term: string, typed: number | null, continuations: number, extra: Partial<SuggestReach> = {}): SuggestReach {
  return { store: 'appstore', country: 'US', term, at: 1, typed, place: typed === null ? null : 0, continuations: Array.from({ length: continuations }, (_, index) => `${term} ${index}`), ...extra };
}

const strongPage = (term: string) =>
  search(
    term,
    Array.from({ length: 25 }, (_, index) => app(String(index + 1), `${term} pro ${index}`, 2_000_000 - index * 50_000))
  );
const weakPage = (term: string) =>
  search(
    term,
    Array.from({ length: 25 }, (_, index) => app(String(index + 1), `Other app ${index}`, 3 + index))
  );

test('reach is 1 for a phrase offered after its first letter, lower the more of it is typed, and 0 when never offered', () => {
  assert.ok(reachValue(reach('instagram', 1, 10)) > 0.9);
  assert.ok(reachValue(reach('instagram', 3, 10)) < reachValue(reach('instagram', 1, 10)));
  assert.equal(reachValue(reach('ludo wala', null, 0)), 0);
  // Offered only once typed in full is still offered.
  assert.ok(Math.abs(reachValue(reach('vpn', 3, 0)) - 0.15) < 1e-9);
  // A lower place in the list counts a little less.
  assert.ok(reachValue(reach('chess', 2, 0, { place: 6 })) < reachValue(reach('chess', 2, 0)));
  // Never offered as itself, but many searches start with it, as Apple does with "games".
  const games = reachValue(reach('games', null, 8));
  assert.ok(games > 0.5 && games < 0.6, String(games));
});

test('the estimate rises with every signal and keeps to 1 to 100', () => {
  const head = estimateFrom(popularitySignals(strongPage('photo editor'), reach('photo editor', 2, 10), 'photo editor'))!;
  const middle = estimateFrom(popularitySignals(strongPage('photo editor'), reach('photo editor', 9, 3), 'photo editor'))!;
  const tail = estimateFrom(popularitySignals(weakPage('ludo wala game'), reach('ludo wala game', null, 0), 'ludo wala game'))!;
  assert.ok(head > middle && middle > tail, `${head} > ${middle} > ${tail}`);
  assert.ok(head <= 100 && tail >= 1);
  assert.ok(tail <= 5, `a phrase never offered with weak apps is near the floor: ${tail}`);
  assert.equal(estimateFrom({ reach: null, continuations: null, depth: null, leader: null, brandLeader: false }), null);
});

test("Apple Ads' score replaces the estimate, and a keyword Apple lists no score for is held low", () => {
  const ads: KeywordPopularity = { term: 'chess', country: 'US', at: 1, granularity: 'week', points: [{ week: '2026-11-22', score: 63, tier: 4 }] } as unknown as KeywordPopularity;
  assert.deepEqual(popularityFor({ term: 'chess', search: strongPage('chess'), reach: reach('chess', 1, 10), ads, adsConnected: true }), { value: 63, source: 'apple-ads', confidence: 'high' });
  const unlisted = { ...ads, points: [] } as KeywordPopularity;
  const capped = popularityFor({ term: 'chess', search: strongPage('chess'), reach: reach('chess', 1, 10), ads: unlisted, adsConnected: true })!;
  assert.equal(capped.source, 'estimate');
  assert.equal(capped.value, ADS_UNLISTED_CAP);
  assert.equal(capped.capped, true);
  // An estimate already under the cap keeps its value and still says Apple listed nothing.
  const quiet = popularityFor({ term: 'zzqx', search: weakPage('zzqx'), ads: { ...unlisted, term: 'zzqx' }, adsConnected: true })!;
  assert.ok(quiet.value < ADS_UNLISTED_CAP, `a weak keyword estimates under the cap: ${quiet.value}`);
  assert.equal(quiet.value, popularityFor({ term: 'zzqx', search: weakPage('zzqx') })!.value);
  assert.equal(quiet.capped, true);
  // Not asked yet is not the same as unlisted.
  assert.ok(popularityFor({ term: 'chess', search: strongPage('chess'), reach: reach('chess', 1, 10), ads: null, adsConnected: true })!.value > ADS_UNLISTED_CAP);
  assert.equal(popularityFor({ term: 'chess' }), null);
});

test('an estimate without the store suggestions has low confidence, a full one high', () => {
  assert.equal(popularityFor({ term: 'chess', search: strongPage('chess') })!.confidence, 'low');
  assert.equal(popularityFor({ term: 'chess', search: strongPage('chess'), reach: reach('chess', 2, 8) })!.confidence, 'high');
  assert.equal(popularityFor({ term: 'chess', search: strongPage('chess'), reach: reach('chess', 2, 8, { partial: true }) })!.confidence, 'medium');
});

test('difficulty follows how big the first ten are and how many name the keyword', () => {
  const hard = difficultyOf(strongPage('chess'), 'chess');
  const easy = difficultyOf(weakPage('chess'), 'chess');
  assert.ok(hard.value! > 80, `strong apps that all name it: ${hard.value}`);
  assert.ok(easy.value! < 15, `weak apps that don't: ${easy.value}`);
  assert.equal(hard.targeting, 1);
  assert.equal(easy.targeting, 0);
  // A short list is easier in proportion.
  const short = search('chess', strongPage('chess').top.slice(0, 4));
  assert.ok(difficultyOf(short, 'chess').value! < hard.value! / 2);
});

test('a search with no apps has no difficulty and no opportunity, in Look up as for a tracked keyword (ninth audit)', () => {
  // Look up made an opportunity of 10 from the 0 a search with no apps had, while
  // the same keyword tracked said Not known. Both now read difficultyValue.
  const none = difficultyOf(search('zz osg none', []), 'zz osg none');
  assert.equal(none.listed, 0);
  assert.equal(none.value, null);
  assert.equal(difficultyValue(none), null);
  assert.equal(opportunityFrom({ value: 1 }, none), null);
  // A look-up kept from before holds 0 for it.
  const kept = { ...none, value: 0 };
  assert.equal(difficultyValue(kept), null);
  assert.equal(opportunityFrom({ value: 1 }, kept), null);
  // Apps listed with none of their sizes read: no number either.
  assert.equal(opportunityFrom({ value: 60 }, { ...none, listed: 3, value: null }), null);
  // Known on both sides, the opportunity is the one opportunityOf gives.
  const hard = difficultyOf(strongPage('chess'), 'chess');
  assert.equal(difficultyValue(hard), hard.value);
  assert.equal(opportunityFrom({ value: 60 }, hard), opportunityOf(60, hard.value!));
  assert.equal(opportunityFrom(null, hard), null);
  assert.equal(opportunityFrom({ value: 60 }, null), null);
});

test("difficulty is not known when the store showed none of the first ten's sizes, never easy from their names alone", () => {
  // Ten apps that all name the keyword, none with a size Growth reads (the
  // eighth audit's review): the old sum gave 30, "easy", for any ten apps.
  const unsized = search(
    'ludo',
    Array.from({ length: 10 }, (_, index) => app(`play:ludo.app${index}`, `Ludo ${index}`, null, { installs: null })),
    { store: 'playstore' }
  );
  const unknown = difficultyOf(unsized, 'ludo');
  assert.equal(unknown.value, null);
  assert.equal(unknown.counted, 0);
  assert.equal(unknown.listed, 10);
  // One app with a size is enough to go on.
  unsized.top[3] = { ...unsized.top[3], installs: 100_000_000 };
  assert.equal(typeof difficultyOf(unsized, 'ludo').value, 'number');
});

test('Google Play strength comes from installs', () => {
  const play = search(
    'ludo',
    [app('play:a.b', 'Ludo King', null, { installs: 1_000_000_000 }), app('play:c.d', 'Ludo Club', null, { installs: 100_000_000 })],
    { store: 'playstore' }
  );
  const difficulty = difficultyOf(play, 'ludo');
  assert.equal(difficulty.counted, 2);
  assert.ok(difficulty.strength > 0.8);
});

test('names carry whole words and plurals, never a word inside another', () => {
  assert.ok(nameCarries('Google Maps', 'map', 'US'));
  assert.ok(!nameCarries('Roadmap Planner', 'map', 'US'));
  assert.ok(nameCarries('Photo Editor: Collage', 'photos editor', 'US'));
  assert.ok(nameCarries('パズルゲーム 無料', 'ゲーム', 'JP'));
  assert.ok(nameCarries('最好的游戏', '游戏', 'US'), 'a phrase in a script without spaces is matched as text anywhere');
});

test('opportunity needs both people searching and a weak first ten', () => {
  assert.equal(opportunityOf(60, 40), 60);
  assert.ok(opportunityOf(90, 95) < 25);
  assert.ok(opportunityOf(5, 5) < 25);
  assert.equal(opportunityOf(0, 0), 0);
});

test('a brand is the part of a name before its first separator', () => {
  assert.equal(brandOf('Duolingo: Learn Languages'), 'duolingo');
  assert.equal(brandOf('Ludo King®'), 'ludo king');
  assert.equal(brandOf('Ludo Club - Fun Dice Game'), 'ludo club');
  assert.equal(brandOf('Spotify (Music)'), 'spotify');
});

test('a keyword is the own brand, another big app the only one with the name, or a general search', () => {
  const duolingo = search('duolingo', [app('1', 'Duolingo: Learn Languages', 4_000_000), app('2', 'Language Drops', 50_000), app('3', 'Babbel', 300_000)]);
  assert.equal(keywordKindOf('duolingo', { ownName: 'Ludo Wala', search: duolingo, ownId: '9' }), 'competitor-brand');
  assert.equal(keywordKindOf('duolingo', { ownName: 'Duolingo: Learn Languages', search: duolingo, ownId: '1' }), 'own-brand');
  // Every app puts "ludo" in its name, so it is a general search though one app is just called that.
  const ludo = search('ludo', [app('1', 'Ludo', 900_000), app('2', 'Ludo King', 800_000), app('3', 'Ludo Club', 500_000), app('4', 'Ludo Star', 400_000)]);
  assert.equal(keywordKindOf('ludo', { ownName: 'Ludo Wala', search: ludo, ownId: '9' }), 'generic');
  assert.equal(keywordKindOf('ludo wala online', { ownName: 'Ludo Wala', search: ludo, ownId: '9' }), 'own-brand');
  // A small app named after the keyword is no brand people search for.
  const small = search('pebble', [app('1', 'Pebble', 40)]);
  assert.equal(keywordKindOf('pebble', { ownName: 'Ludo Wala', search: small, ownId: '9' }), 'generic');
  assert.equal(keywordKindOf('ludo', { ownName: 'Ludo Wala', search: ludo, override: 'competitor-brand' }), 'competitor-brand');
});

test("the app a keyword is the brand of is the one the kind was read from, and its name is printed as the store does", () => {
  const duolingo = search('duolingo', [app('1', 'Duolingo: Learn Languages', 4_000_000, { iconUrl: 'https://example.com/duo.png' }), app('2', 'Language Drops', 50_000)]);
  // The keyword table puts this app's icon beside the keyword.
  assert.equal(brandAppOf('duolingo', { search: duolingo, ownId: '9' })?.iconUrl, 'https://example.com/duo.png');
  // The user's own app is never another app's brand, and a general search names no app.
  assert.equal(brandAppOf('duolingo', { search: duolingo, ownId: '1' }), null);
  const ludo = search('ludo', [app('1', 'Ludo', 900_000), app('2', 'Ludo King', 800_000), app('3', 'Ludo Club', 500_000), app('4', 'Ludo Star', 400_000)]);
  assert.equal(brandAppOf('ludo', { search: ludo, ownId: '9' }), null);
  assert.equal(brandAppOf('duolingo', { search: null }), null);
  assert.equal(brandName('Ludo King® - Dice Board Game'), 'Ludo King');
  assert.equal(brandName('Duolingo: Learn Languages'), 'Duolingo');
  assert.equal(brandName('(Beta)'), '(Beta)', 'a name that is all separators is kept whole');
});

function row(term: string, date: string, rank: number | null, rivals: Record<string, number | null> = {}, top?: string[]): KeywordDay {
  return { key: `${term}|${date}`, appId: 'me', term, country: 'US', date, rank, total: 200, rivals, at: 1, ...(top ? { top } : {}) };
}

test('places count less the further down they are', () => {
  assert.equal(placeWeight(1), 1);
  assert.ok(Math.abs(placeWeight(2) - 0.596) < 0.01);
  assert.ok(placeWeight(10) > 0.1 && placeWeight(10) < 0.15);
  assert.ok(placeWeight(50) < 0.03);
  assert.equal(placeWeight(null), 0);
});

test('visibility weighs each keyword by its popularity and compares the same keywords a week and a month back', () => {
  assert.equal(visibilityOf([{ term: 'a', rank: 1, weight: 50 }]), 100);
  assert.equal(visibilityOf([{ term: 'a', rank: null, weight: 50 }]), 0);
  assert.equal(visibilityOf([]), null);
  // A popular keyword at the top counts for more than a rare one there.
  const popularTop = visibilityOf([{ term: 'a', rank: 1, weight: 80 }, { term: 'b', rank: null, weight: 10 }])!;
  const rareTop = visibilityOf([{ term: 'a', rank: null, weight: 80 }, { term: 'b', rank: 1, weight: 10 }])!;
  assert.ok(popularTop > rareTop);
  const now = visibilityNow([
    { term: 'a', weight: 50, rows: [row('a', '2026-10-30', 30), row('a', '2026-11-26', 10), row('a', '2026-12-04', 1)] },
    { term: 'b', weight: 50, rows: [row('b', '2026-10-31', null), row('b', '2026-11-25', 20), row('b', '2026-12-04', 5)] },
  ])!;
  assert.ok(now.value > now.weekAgo! && now.weekAgo! > now.monthAgo!);
  assert.equal(now.keywords, 2);
  // Without a reading a week back for every keyword there is no week to compare.
  const partial = visibilityNow([
    { term: 'a', weight: 50, rows: [row('a', '2026-11-26', 10), row('a', '2026-12-04', 1)] },
    { term: 'b', weight: 50, rows: [row('b', '2026-12-04', 5)] },
  ])!;
  assert.equal(partial.weekAgo, null);
});

test('share of voice compares every app over the same keywords, and leaves out an app not checked yet', () => {
  const inputs = [
    { term: 'a', weight: 50, rows: [row('a', '2026-12-04', 1, { rival: 2, other: null })] },
    { term: 'b', weight: 50, rows: [row('b', '2026-12-04', 3, { rival: 1, other: null })] },
  ];
  const voice = shareOfVoice(['me', 'rival', 'other'], inputs, 'me');
  assert.equal(voice.shares.length, 3);
  assert.equal(voice.keywords, 2);
  assert.ok(Math.abs(voice.shares.reduce((sum, entry) => sum + entry.share, 0) - 1) < 1e-9);
  assert.equal(voice.shares.find((entry) => entry.appId === 'other')!.share, 0, 'checked and not found is 0');
  // The reviewer's case: "late" was checked on "b" only, where it is first. Judged on "b" alone it would beat the
  // user, who is first on "a". Only keywords every app was checked on count, so here that is "b" alone for all.
  const partial = [
    { term: 'a', weight: 50, rows: [row('a', '2026-12-04', 1, {})] },
    { term: 'b', weight: 50, rows: [row('b', '2026-12-04', 3, { late: 1 })] },
  ];
  const fair = shareOfVoice(['me', 'late'], partial, 'me');
  assert.equal(fair.keywords, 1);
  assert.ok(fair.shares.find((entry) => entry.appId === 'late')!.share > fair.shares.find((entry) => entry.appId === 'me')!.share);
  // An app no latest reading has a rank for is not compared at all, and never counted as 0.
  const fresh = shareOfVoice(['me', 'rival', 'new'], inputs, 'me');
  assert.deepEqual(fresh.unchecked, ['new']);
  assert.deepEqual(fresh.shares.map((entry) => entry.appId), ['me', 'rival']);
  assert.equal(fresh.keywords, 2);
});

test('share of voice says when there is nothing to share, never 0% for every app', () => {
  const names = new Map([['rival', 'Ludo King'], ['star', 'Ludo STAR']]);
  const bar = (voice: ReturnType<typeof shareOfVoice>) => renderToStaticMarkup(React.createElement(VoiceBar, { voice, names, ownId: 'me' }));
  const segments = (html: string) => (html.match(/<span class="h-full"/g) ?? []).length;

  // The eighth audit's first case: each app was checked, but no keyword's latest check covered all three.
  const apart = shareOfVoice(
    ['me', 'rival', 'star'],
    [
      { term: 'a', weight: 50, rows: [row('a', '2026-12-04', 1, { rival: 2 })] },
      { term: 'b', weight: 50, rows: [row('b', '2026-12-04', null, { star: 1 })] },
    ],
    'me'
  );
  assert.equal(apart.shares.length, 3);
  assert.equal(apart.keywords, 0);
  assert.equal(voiceState(apart), 'none');
  const apartHtml = bar(apart);
  assert.match(apartHtml, /aria-label="Your app: nothing to compare yet, Ludo King: nothing to compare yet, Ludo STAR: nothing to compare yet"/);
  assert.doesNotMatch(apartHtml, /%/);
  assert.equal(segments(apartHtml), 0);

  // The second: both checked on the same keywords, and neither ranks in any of them.
  const unseen = shareOfVoice(
    ['me', 'rival'],
    [
      { term: 'a', weight: 50, rows: [row('a', '2026-12-04', null, { rival: null })] },
      { term: 'b', weight: 50, rows: [row('b', '2026-12-04', null, { rival: null })] },
    ],
    'me'
  );
  assert.equal(unseen.keywords, 2);
  assert.equal(voiceState(unseen), 'not-found');
  const unseenHtml = bar(unseen);
  assert.match(unseenHtml, /aria-label="Your app: not found, Ludo King: not found"/);
  assert.doesNotMatch(unseenHtml, /%/);
  assert.equal(segments(unseenHtml), 0);

  // One app far down one search of twenty: its visibility rounds to 0, but it ranks, so it has a share, and says so.
  const terms = Array.from({ length: 20 }, (_, index) => `t${index}`);
  const far = shareOfVoice(['me', 'rival'], terms.map((term, index) => ({ term, weight: 50, rows: [row(term, '2026-12-04', 1, { rival: index === 0 ? 200 : null })] })), 'me');
  const rival = far.shares.find((entry) => entry.appId === 'rival')!;
  assert.equal(rival.visibility, 0);
  assert.equal(rival.found, 1);
  assert.ok(rival.share > 0 && rival.share < 0.005);
  assert.equal(voiceState(far), 'shares');
  const farHtml = bar(far);
  assert.match(farHtml, /aria-label="Your app: 100%, Ludo King: under 1%"/);
  assert.equal(segments(farHtml), 2);

  // Shares when they mean something: both checked on the same keywords, one of them ranked.
  const fine = shareOfVoice(['me', 'rival'], [{ term: 'a', weight: 50, rows: [row('a', '2026-12-04', 1, { rival: null })] }], 'me');
  assert.equal(voiceState(fine), 'shares');
  assert.match(bar(fine), /aria-label="Your app: 100%, Ludo King: 0%"/);

  // The AI assistant's tools say the same: no 0% where there is nothing to share.
  const nameOf = (id: string) => (id === 'me' ? 'yours' : names.get(id) ?? id);
  const told = (voice: ReturnType<typeof shareOfVoice>) => voiceForAgent(voice, nameOf);
  assert.deepEqual(told(apart), {
    keywords: 0,
    state: 'nothing to compare yet',
    apps: [{ app: 'yours', share: null, keywordsRanked: 0 }, { app: 'Ludo King', share: null, keywordsRanked: 0 }, { app: 'Ludo STAR', share: null, keywordsRanked: 0 }],
    notCheckedYet: [],
  });
  assert.deepEqual(told(unseen).apps.map((entry) => entry.share), [null, null]);
  assert.equal(told(unseen).state, 'no app ranks for these keywords');
  assert.equal(told(far).state, 'shares');
  // Far down one search is a small share, not 0.
  assert.deepEqual(told(far).apps.map((entry) => [entry.share, entry.keywordsRanked]), [[100, 20], [0.0257, 1]]);
  assert.deepEqual(told(fine).apps.map((entry) => entry.share), [100, 0]);
});

test('volatility is how far the first ten move between nearby readings', () => {
  const same = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10'];
  assert.equal(shuffleBetween(same, same), 0);
  assert.equal(shuffleBetween(same, ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j']), 1);
  const swapped = ['2', '1', '3', '4', '5', '6', '7', '8', '9', '10'];
  assert.ok(shuffleBetween(same, swapped) > 0 && shuffleBetween(same, swapped) < 0.05);
  const steady = ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04'].map((date) => row('a', date, 3, {}, same));
  assert.deepEqual(volatilityOf(steady), { value: 0, pairs: 3 });
  const churn = ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04'].map((date, index) => row('a', date, 3, {}, index % 2 ? same : [...same].reverse()));
  // The same ten in reverse order every day: each app travels, none is new.
  assert.equal(volatilityOf(churn)!.value, 45);
  // Readings far apart, or too few, say nothing.
  assert.equal(volatilityOf([row('a', '2026-11-01', 1, {}, same), row('a', '2026-11-20', 1, {}, same)]), null);
  assert.equal(volatilityOf(steady.slice(0, 3)), null);
});

test('a field holds the whole keyword, every word, some words or none', async () => {
  const { bestMatch, fieldMatch, whyRanks } = await import('@/lib/growth/keywordWhy');
  assert.deepEqual(fieldMatch('Ludo King: Board Games', 'ludo king', 'en-US'), { match: 'phrase', words: ['ludo', 'king'] });
  assert.equal(fieldMatch('King of Ludo', 'ludo king', 'en-US').match, 'all');
  assert.equal(fieldMatch('Ludo Club', 'ludo king', 'en-US').match, 'some');
  assert.equal(fieldMatch('Snakes and Ladders', 'ludo king', 'en-US').match, 'none');
  // Plurals count, words inside other words don't.
  assert.equal(fieldMatch('Photos and Video Editor', 'photo editor', 'en-US').match, 'all');
  assert.equal(fieldMatch('Roadmap', 'map', 'en-US').match, 'none');
  assert.equal(fieldMatch('パズルゲーム', 'ゲーム', 'ja').match, 'phrase');
  // The App Store's keyword field shows only when it is given (the user's own app).
  const own = whyRanks({ name: 'Ludo Wala', subtitle: 'Board game with friends', keywords: 'king,dice,classic' }, 'ludo king', 'appstore', 'en-US');
  assert.deepEqual(own.map((verdict) => [verdict.field, verdict.match]), [['name', 'some'], ['subtitle', 'none'], ['keywords', 'some']]);
  const other = whyRanks({ name: 'Ludo King', subtitle: 'Recall your childhood!' }, 'ludo king', 'appstore', 'en-US');
  assert.deepEqual(other.map((verdict) => verdict.field), ['name', 'subtitle']);
  assert.equal(bestMatch(other), 'phrase');
  const play = whyRanks({ name: 'Ludo', shortDescription: 'Play Ludo King style games', description: 'Classic board game' }, 'ludo king', 'playstore', 'en-US');
  assert.deepEqual(play.map((verdict) => [verdict.field, verdict.match]), [['name', 'some'], ['shortDescription', 'phrase'], ['description', 'none']]);
});

test('a kept look-up is read for the app picked now: its rank, its kind and the move since the last one', async () => {
  const { lookupChange, lookupKind, lookupRank } = await import('@/lib/growth/keywordInspect');
  const king = app('993090598', 'Ludo King', 9_000_000);
  const star = app('1198143062', 'Ludo STAR', 4_000_000);
  const club = app('555', 'Ludo Club', 2_000_000);
  // Looked up for Ludo King, then again an hour later from the same kept search with Ludo STAR picked.
  const kept = search('ludo', [club, star, king]);
  const run = (at: number) => ({
    store: 'appstore' as const,
    country: 'US',
    term: 'ludo',
    at,
    search: kept,
    suggestions: null,
    reach: null,
    popularity: null,
    difficulty: difficultyOf(kept, 'ludo'),
    opportunity: null,
    kind: 'generic' as const,
  });
  const before = run(1);
  const now = run(2);
  assert.equal(lookupRank(now, star.id), 2, "Ludo STAR's place, not the 3 Ludo King had");
  assert.equal(lookupRank(now, king.id), 3);
  assert.equal(lookupRank(now, '42'), null, 'not in the search');
  assert.equal(lookupRank(now, null), undefined, 'no app picked');
  assert.deepEqual(lookupChange(now, before, star.id).rank, { before: 2, after: 2 }, 'the same search, so nothing moved');
  assert.equal(lookupChange(now, before, null).rank, undefined);
  assert.deepEqual(lookupChange(now, before).difficulty, { before: now.difficulty.value, after: now.difficulty.value });
  // A difficulty not known at one end compares with nothing, not with a 0.
  const unknown = { ...before, difficulty: { ...before.difficulty, value: null } };
  assert.equal(lookupChange(now, unknown).difficulty, undefined);
  assert.equal(lookupChange(unknown, before).difficulty, undefined);
  // Nor does a search with no apps, kept from before with a 0: it read "Difficulty 0 to 35" (ninth audit).
  const empty = { ...before, search: search('ludo', []), difficulty: { value: 0, strength: 0, targeting: 0, counted: 0, listed: 0 } };
  assert.equal(lookupChange(now, empty).difficulty, undefined);
  assert.equal(lookupChange(empty, before).difficulty, undefined);
  // "ludo star" is the brand of Ludo STAR only.
  const named = { ...now, term: 'ludo star', search: search('ludo star', [star, king]) };
  assert.equal(lookupKind(named, { id: star.id, name: star.name }), 'own-brand');
  assert.notEqual(lookupKind(named, { id: king.id, name: king.name }), 'own-brand');
});
