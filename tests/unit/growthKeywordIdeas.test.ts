// Keyword ideas from outside the store's search: phrases people repeat in bad
// reviews (reviewPhrases.ts), in English, German, French, Spanish and
// Japanese, and the seasonal calendar (seasonal.ts), its dates checked against
// the days these events fell or fall on.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  LOW_STARS,
  clauseWords,
  fromPublicReview,
  fromStoreReview,
  guessLanguage,
  phrasesIn,
  reviewIdeas,
  reviewPhrases,
  type PhraseReview,
} from '@/lib/growth/reviewPhrases';
import { SEASONAL_LEAD_DAYS, easterSunday, nthWeekday, seasonalDay, seasonalIdeas } from '@/lib/growth/seasonal';
import type { StoreReview } from '@/lib/growth/types';

let next = 0;
function review(body: string, rating = 2, appId = 'own', extra: Partial<PhraseReview> = {}): PhraseReview {
  next += 1;
  return { id: `r${next}`, appId, rating, title: '', body, territory: 'US', ...extra };
}

const terms = (phrases: Array<{ phrase: string }>) => phrases.map((entry) => entry.phrase);

// --- review phrases ------------------------------------------------------------------

test('a phrase repeated in bad reviews is counted once per review, and good reviews are left out', () => {
  const found = reviewPhrases([
    review('Please add a dark mode. Dark mode would help my eyes.'),
    review('No dark mode in 2026?', 1),
    review('Needs dark mode', 3),
    review('Love the dark mode', 5),
  ]);
  const dark = found.find((entry) => entry.phrase === 'dark mode');
  assert.ok(dark, 'dark mode is a phrase');
  assert.equal(dark.reviews, 3, 'three reviews of 3 stars or fewer, the one written twice counted once');
  assert.equal(dark.stars, 2);
  assert.equal(LOW_STARS, 3);
});

test('function words, filler and opinions never start or end a phrase, and "app" never stands alone', () => {
  const found = terms(
    reviewPhrases([
      review('The app keeps crashing on startup. Really bad app.'),
      review('Honestly the app keeps crashing on startup!!'),
      review('Great budget app but crashing on startup'),
      review('Best budget app ever, too many ads'),
    ])
  );
  assert.ok(found.includes('crashing on startup'), found.join(', '));
  assert.ok(found.includes('budget app'));
  for (const bad of ['app', 'keeps', 'keeps crashing', 'the app', 'really', 'bad app', 'too many ads', 'great budget app']) {
    assert.ok(!found.includes(bad), `"${bad}" is not a phrase`);
  }
  const weak = terms(reviewPhrases([review('Terrible app.'), review('Worst app ever'), review('app crashes'), review('App crashes daily')]));
  assert.ok(!weak.includes('app') && !weak.includes('app crashes'), `a weak word starts no phrase: ${weak.join(', ')}`);
  assert.ok(weak.includes('crashes'));
});

test('a phrase never crosses a sentence, a comma, the title and the text, or a version number', () => {
  const words = clauseWords('Love the music. Game freezes, sadly since 2.3.1 update widget broke', 'en');
  assert.deepEqual(words, [['love', 'the', 'music'], ['game', 'freezes'], ['sadly', 'since'], ['update', 'widget', 'broke']]);
  const titled = reviewPhrases([
    { id: 'a', appId: 'own', rating: 1, title: 'Dark', body: 'mode is missing' },
    { id: 'b', appId: 'own', rating: 1, title: 'Dark', body: 'mode is missing' },
  ]);
  assert.ok(!terms(titled).includes('dark mode'), 'the title runs into the text nowhere');
  assert.ok(!terms(reviewPhrases([review('crashes on v2 launch'), review('crashes on v2 launch')])).includes('crashes on v2'));
});

test('contractions read as their words, and French elisions keep the word', () => {
  assert.deepEqual(phrasesIn(clauseWords("can't open it", 'en')[0], 'en'), [['open']]);
  assert.deepEqual(clauseWords("L'application ne s'ouvre pas", 'fr'), [['application', 'ne', 'ouvre', 'pas']]);
  assert.deepEqual(clauseWords('It’s the developer’s fault', 'en'), [['it', 'the', 'developer', 'fault']]);
});

test('a contraction of "not" ends a phrase, in whatever language the review is read as', () => {
  assert.deepEqual(clauseWords("Sync doesn't work", 'en'), [['sync'], ['work']]);
  assert.deepEqual(clauseWords('sync doesnt work', 'en'), [['sync'], ['work']], 'typed without the apostrophe');
  assert.deepEqual(clauseWords('Sync doesn’t work', 'de'), [['sync'], ['work']], 'English in a review read as German');
  assert.deepEqual(clauseWords("La synchro n'enregistre rien", 'fr'), [['la', 'synchro'], ['rien']]);
  assert.deepEqual(clauseWords("Nessun'altra app funziona", 'it'), [['app', 'funziona']]);
  assert.deepEqual(clauseWords('dont work', 'fr'), [['dont', 'work']], '"dont" is a French word');

  const found = terms(
    reviewPhrases([
      review("Sync doesn't work"),
      review("sync doesn't work again"),
      review('Sync doesnt work'),
      review('sync doesnt work!!'),
      review("Backup won't load", 1, 'own', { territory: 'DE' }),
      review("backup won't load", 2, 'own', { territory: 'DE' }),
    ])
  );
  assert.ok(found.includes('sync') && found.includes('backup'), found.join(', '));
  assert.ok(!found.some((phrase) => /n't|\bdoesnt\b/.test(phrase)), found.join(', '));
});

test('the language guess reads a contraction without its apostrophe', () => {
  assert.equal(guessLanguage("Sync doesn't work, it's broken", 'de-DE'), 'en');
  assert.equal(guessLanguage('Sync doesn’t work', 'de-DE'), 'en', 'a curly apostrophe too');
});

test('a shorter phrase that longer phrases cover in every review is left out', () => {
  const found = terms(
    reviewPhrases([
      review('Where is dark mode'),
      review('dark mode missing'),
      review('offline mode broken'),
      review('offline mode please'),
    ])
  );
  assert.ok(found.includes('dark mode') && found.includes('offline mode'));
  assert.ok(!found.includes('mode'), 'every review that says "mode" says "dark mode" or "offline mode"');
  const ads = terms(reviewPhrases([review('Too many ads'), review('ads popping up everywhere'), review('ads popping up again')]));
  assert.ok(ads.includes('ads'), '"too many ads" says ads with no longer phrase');
  assert.ok(ads.includes('ads popping'));
});

test('German, French, Spanish and Japanese reviews are read in their own language', () => {
  assert.equal(guessLanguage('Leider stürzt die App ständig ab und der Offline Modus fehlt'), 'de');
  assert.equal(guessLanguage("L'application plante tout le temps"), 'fr');
  assert.equal(guessLanguage('No funciona el modo sin conexión'), 'es');
  assert.equal(guessLanguage('アプリが落ちる'), 'ja');
  assert.equal(guessLanguage('crash', 'de-DE'), 'de', 'no function word: the store language decides');

  const german = terms(
    reviewPhrases([
      review('Leider kein Offline Modus. Stürzt dauernd ab.', 1, 'own', { territory: 'DE' }),
      review('Der Offline Modus fehlt, stürzt ab', 2, 'own', { territory: 'DE' }),
    ])
  );
  assert.ok(german.includes('offline modus'), german.join(', '));
  assert.ok(!german.some((phrase) => /^(kein|der|leider)\b/.test(phrase)));

  const french = terms(reviewPhrases([review("L'application plante sans arrêt", 1, 'own', { territory: 'FR' }), review('Elle plante sans arrêt', 2, 'own', { territory: 'FR' })]));
  assert.ok(french.includes('plante sans arrêt'), french.join(', '));

  const spanish = terms(reviewPhrases([review('Falta el modo sin conexión', 1, 'own', { territory: 'ES' }), review('Necesito modo sin conexión ya', 2, 'own', { territory: 'ES' })]));
  assert.ok(spanish.includes('modo sin conexión'), spanish.join(', '));

  const japanese = terms(reviewPhrases([review('広告が多すぎる', 1, 'own', { territory: 'JP' }), review('広告が邪魔です', 2, 'own', { territory: 'JP' })]));
  assert.ok(japanese.includes('広告'), japanese.join(', '));
  assert.ok(!japanese.includes('が'));
});

test('review ideas say whose reviews a phrase comes from, and tracked keywords are left out', () => {
  const reviews = [
    review('No offline mode', 1, 'own'),
    review('offline mode missing', 2, 'own'),
    review('Needs offline mode', 2, '123'),
    review('Widget please', 1, '123'),
    review('Home widget is missing', 2, '456'),
  ];
  const phrases = reviewPhrases(reviews, { exclude: new Set(['home widget']) });
  const ideas = reviewIdeas(phrases, 'own');
  assert.deepEqual(
    ideas.map((idea) => [idea.term, idea.why]),
    [
      ['offline mode', 'In 3 reviews, including 2 for your app'],
      ['widget', 'In 2 reviews of apps you follow'],
    ]
  );
  assert.deepEqual(reviewIdeas(reviewPhrases([review('crashes', 1, 'own'), review('crashes', 1, 'own')]), 'own')[0].why, 'In 2 of your reviews');
});

test('a review read twice counts once, and a review with no stars is left out', () => {
  const twice = review('Sync broken again', 1);
  const found = reviewPhrases([twice, { ...twice }, review('sync stopped working', 3), review('sync broken', 0)]);
  const sync = found.find((entry) => entry.phrase === 'sync');
  assert.equal(sync?.reviews, 2);
  assert.equal(sync?.stars, 2, 'one and three stars, the copy left out');
  assert.deepEqual(sync?.byApp, { own: 2 });
});

test('store and public reviews become phrase reviews with their language hint', () => {
  const store: StoreReview = { id: 's1', appId: 'play:com.x', rating: 2, title: 'Mal', body: 'Muy lento', nickname: 'n', createdDate: '2026-11-01', territory: 'ZZ', language: 'es-ES' };
  assert.deepEqual(fromStoreReview(store), { id: 's1', appId: 'play:com.x', rating: 2, title: 'Mal', body: 'Muy lento', territory: 'ZZ', language: 'es-ES' });
  assert.equal(
    fromPublicReview({ id: 'p1', appId: '42', territory: 'GB', rating: 1, title: 't', body: 'b', author: 'a', date: '2026-11-01T00:00:00Z' }).territory,
    'GB'
  );
});

// --- seasonal --------------------------------------------------------------------------

test('Easter falls on the days the calendars give', () => {
  assert.deepEqual(
    [2024, 2025, 2026, 2027, 2028, 2029, 2030].map(easterSunday),
    ['2024-03-31', '2025-04-20', '2026-04-05', '2027-03-28', '2028-04-16', '2029-04-01', '2030-04-21']
  );
});

test('nth and last weekdays of a month', () => {
  assert.equal(nthWeekday(2026, 11, 4, 4), '2026-11-26', 'US Thanksgiving 2026');
  assert.equal(nthWeekday(2026, 5, 0, -1), '2026-05-31', 'last Sunday of May 2026');
  assert.equal(nthWeekday(2027, 2, 1, -1), '2027-02-22', 'last Monday of February 2027');
});

test("each country's Mother's and Father's Day, Thanksgiving and Black Friday", () => {
  const days: Array<[string, string, number, string]> = [
    ['mothers-day', 'US', 2026, '2026-05-10'],
    ['mothers-day', 'GB', 2026, '2026-03-15'],
    ['mothers-day', 'FR', 2026, '2026-05-31'],
    // Pentecost fell on the last Sunday of May in 2023, so the French day moved to June 4.
    ['mothers-day', 'FR', 2023, '2023-06-04'],
    ['mothers-day', 'ES', 2026, '2026-05-03'],
    ['mothers-day', 'MX', 2026, '2026-05-10'],
    ['mothers-day', 'AR', 2026, '2026-10-18'],
    ['mothers-day', 'EG', 2026, '2026-03-21'],
    ['fathers-day', 'US', 2026, '2026-06-21'],
    ['fathers-day', 'DE', 2026, '2026-05-14'],
    ['fathers-day', 'IT', 2026, '2026-03-19'],
    ['fathers-day', 'BR', 2026, '2026-08-09'],
    ['fathers-day', 'AU', 2026, '2026-09-06'],
    ['fathers-day', 'CH', 2026, '2026-06-07'],
    ['thanksgiving', 'US', 2026, '2026-11-26'],
    ['thanksgiving', 'CA', 2026, '2026-10-12'],
    ['black-friday', 'US', 2026, '2026-11-27'],
    ['black-friday', 'DE', 2027, '2027-11-26'],
    ['carnival', 'BR', 2026, '2026-02-17'],
    ['easter', 'IT', 2027, '2027-03-28'],
    ['diwali', 'IN', 2026, '2026-11-08'],
    ['lunar-new-year', 'SG', 2027, '2027-02-06'],
    ['ramadan', 'SA', 2026, '2026-03-20'],
    ['hanukkah', 'US', 2027, '2028-01-01'],
  ];
  for (const [event, country, year, expected] of days) {
    if (event === 'hanukkah') {
      // A span listed under the year it starts in, ending in the next.
      assert.equal(seasonalIdeas(country, '2027-12-24').find((idea) => idea.event === 'hanukkah')?.day, expected);
      continue;
    }
    assert.equal(seasonalDay(event, country, year), expected, `${event} in ${country}, ${year}`);
  }
  assert.equal(seasonalDay('thanksgiving', 'DE', 2026), null, 'Germany keeps no Thanksgiving');
});

test('ideas show from three weeks before an event to its end, running events first, in the country language', () => {
  const us = seasonalIdeas('US', '2026-11-10');
  const events = Array.from(new Set(us.map((idea) => idea.event)));
  assert.equal(events[0], 'diwali', 'Diwali runs on Nov 10 and comes first');
  for (const event of ['thanksgiving', 'black-friday', 'christmas', 'hanukkah']) assert.ok(events.includes(event), event);
  assert.ok(!events.includes('halloween'), 'Halloween ended on Oct 31');
  const christmas = us.find((idea) => idea.term === 'christmas')!;
  assert.equal(christmas.now, false);
  assert.equal(christmas.startsIn, SEASONAL_LEAD_DAYS, 'Christmas searches start on Dec 1, 21 days later');
  assert.equal(us.find((idea) => idea.term === 'black friday')?.why, 'Black Friday, Nov 27');

  const germany = seasonalIdeas('DE', '2026-12-05').map((idea) => idea.term);
  assert.ok(germany.includes('weihnachten') && germany.includes('silvester') && germany.includes('kalender 2027'), germany.join(', '));
  assert.ok(!germany.includes('christmas'), 'no English in Germany');

  const brazil = seasonalIdeas('BR', '2026-06-01').map((idea) => idea.term);
  assert.ok(brazil.includes('dia dos namorados') && brazil.includes('copa do mundo'), brazil.join(', '));
  assert.ok(!brazil.includes('san valentino'));

  assert.deepEqual(seasonalIdeas('JP', '2026-12-10'), [], 'no keywords in Japanese');
});

test('each region gets its own wording', () => {
  const britain = seasonalIdeas('GB', '2026-03-01').map((idea) => idea.term);
  assert.ok(britain.includes('mothering sunday') && britain.includes('gifts for mum'), britain.join(', '));
  assert.ok(!britain.includes('gifts for mom'));
  assert.ok(seasonalIdeas('ES', '2026-09-05').some((idea) => idea.term === 'vuelta al cole'));
  assert.ok(seasonalIdeas('MX', '2026-08-20').some((idea) => idea.term === 'regreso a clases'));
  assert.ok(seasonalIdeas('PT', '2026-12-10').some((idea) => idea.term === 'pai natal'));
  assert.ok(seasonalIdeas('BR', '2026-12-10').some((idea) => idea.term === 'papai noel'));
  assert.ok(seasonalIdeas('US', '2026-06-01').some((idea) => idea.term === 'soccer scores'));
  assert.ok(seasonalIdeas('GB', '2026-06-01').some((idea) => idea.term === 'football scores'));
});

test('Ramadan says about, the south has summer in January, and tracked keywords are left out', () => {
  const ramadan = seasonalIdeas('PK', '2026-02-20').find((idea) => idea.term === 'ramadan');
  assert.equal(ramadan?.why, 'Ramadan, about Feb 18 to Mar 20');
  assert.ok(seasonalIdeas('AU', '2026-01-10').some((idea) => idea.event === 'summer-holidays'));
  assert.ok(!seasonalIdeas('US', '2026-01-10').some((idea) => idea.event === 'summer-holidays'));
  const left = seasonalIdeas('US', '2026-10-20', { exclude: new Set(['halloween']) }).map((idea) => idea.term);
  assert.ok(!left.includes('halloween') && left.includes('halloween costumes'));
  assert.ok(seasonalIdeas('SG', '2026-02-01').some((idea) => idea.term === 'year of the horse'));
});
