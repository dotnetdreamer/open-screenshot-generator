// Keywords on Google Play: reading the search page (its ds:4 block, cut down
// from the real US page for "ludo" on 2026-12-04), the installs the store
// prints in each country's way, and the suggestion answers of both stores
// (real answers for "lud" in the US, saved the same day).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { PlaySearchUnreadable, installsFloor, playSearchUrl, readPlaySearch, searchPlay } from '@/lib/growth/playSearch';
import { appStoreFront, continues, readAppleHints, readPlaySuggestions, typedSteps } from '@/lib/growth/storeSuggest';
import { dayFromSearch, headOf, rankIn } from '@/lib/growth/keywords';

const fixture = (...parts: string[]) => fs.readFileSync(path.join(process.cwd(), 'tests', 'unit', 'fixtures', ...parts), 'utf8');
const SEARCH = fixture('googlePlay', 'search-ludo-us.html');

test('the search page gives every app in order, as play: ids', () => {
  const search = readPlaySearch(SEARCH, 'ludo', 'US', 1_000);
  assert.equal(search.store, 'playstore');
  assert.equal(search.ids.length, 12);
  assert.deepEqual(search.ids.slice(0, 3), ['play:com.ludo.king', 'play:com.moonfrog.ludo.club', 'play:com.superking.ludo.star']);
  assert.equal(rankIn(search, 'play:com.yalla.yallagames'), 4);
  assert.equal(rankIn(search, 'play:com.example.decoy'), null, 'a block of another shape is never read as results');
});

test('the first ten carry what a search result shows, the rest what the scores read', () => {
  const search = readPlaySearch(SEARCH, 'ludo', 'US', 1_000);
  assert.equal(search.top.length, 10);
  assert.equal(search.rest?.length, 2);
  const king = search.top[0];
  assert.equal(king.name, 'Ludo King®');
  assert.equal(king.developer, 'Gametion');
  assert.equal(king.installs, 1_000_000_000);
  assert.equal(king.installsLabel, '1,000,000,000+');
  assert.equal(king.ratingCount, null, 'the search page shows no number of ratings');
  assert.ok(typeof king.rating === 'number' && king.rating > 3 && king.rating < 5);
  assert.ok(king.iconUrl?.startsWith('https://play-lh.googleusercontent.com/'));
  assert.equal(king.screenshots.length, 3);
  assert.equal(king.genre, 'Board');
  assert.deepEqual(headOf(search, 12).map((app) => app.id).slice(10), ['play:com.miniclip.ludo', 'play:com.eternovatech.ludo']);
});

test('a page whose results moved to another section is still read, and one without results is refused', () => {
  // Germany's page had a section without apps before the results.
  const moved = SEARCH.replace(/data:(\[\[null,\[)/, 'data:$1[null,null,null,[1],null],');
  assert.deepEqual(readPlaySearch(moved, 'ludo', 'DE', 1).ids.slice(0, 2), ['play:com.ludo.king', 'play:com.moonfrog.ludo.club']);
  const empty = SEARCH.replace(/AF_initDataCallback\(\{key: 'ds:4'[\s\S]*?\}\);/, '');
  assert.throws(() => readPlaySearch(empty, 'ludo', 'US', 1), PlaySearchUnreadable);
});

/** `html` with `row` put at `at` in the list of apps of its ds:4 block, as a page Google changed would have it. */
function withRow(html: string, at: number, row: unknown): string {
  const block = /AF_initDataCallback\(\{key: 'ds:4'[\s\S]*?data:([\s\S]*?), sideChannel: \{\}\}\);/.exec(html)!;
  const data = JSON.parse(block[1]);
  const section = (data[0][1] as unknown[][]).find((each) => Array.isArray((each?.[22] as unknown[] | undefined)?.[0]))!;
  (section[22] as unknown[][])[0].splice(at, 0, row);
  return html.replace(block[1], JSON.stringify(data));
}

test('a list with rows of another shape among its apps makes the page unreadable, with a featured card or without', () => {
  // The seventh audit put one such row in the US page for "ludo king": the list was passed over, and the featured
  // card's app was all the search found, so the eight apps below it would show as not found.
  const king = fixture('googlePlay', 'search-ludo-king-us.html');
  assert.equal(readPlaySearch(king, 'ludo king', 'US', 1).ids.length, 9);
  assert.throws(() => readPlaySearch(withRow(king, 4, [null, null, ['an unfamiliar row']]), 'ludo king', 'US', 1), PlaySearchUnreadable);
  assert.throws(() => readPlaySearch(withRow(SEARCH, 0, ['x']), 'ludo', 'US', 1), PlaySearchUnreadable);
});

/** `html` with the ds:4 block's data changed by `change`. */
function withData(html: string, change: (data: unknown[][][][]) => void): string {
  const block = /AF_initDataCallback\(\{key: 'ds:4'[\s\S]*?data:([\s\S]*?), sideChannel: \{\}\}\);/.exec(html)!;
  const data = JSON.parse(block[1]);
  change(data);
  return html.replace(block[1], JSON.stringify(data));
}

test('a list with no app Growth can read, a card it cannot read and a card with no list each make the page unreadable', () => {
  const king = fixture('googlePlay', 'search-ludo-king-us.html');
  const sections = (data: unknown[][][][]) => data[0][1] as unknown[][];
  const listOf = (data: unknown[][][][]) => (sections(data).find((each) => Array.isArray((each?.[22] as unknown[] | undefined)?.[0]))![22] as unknown[][])[0];
  // The eighth audit changed the shape of every row: the card's app was then all the search found, and the
  // eight apps below it would have been saved as not found.
  const changed = withData(king, (data) => {
    const list = listOf(data);
    list.splice(0, list.length, ...list.map((row) => [null, row]));
  });
  assert.throws(() => readPlaySearch(changed, 'ludo king', 'US', 1), PlaySearchUnreadable);
  // The same without a card: a list of anything but apps is never passed over for a later one.
  const before = withData(SEARCH, (data) => {
    const other: unknown[] = Array(23).fill(null);
    other[22] = [[['ludo star'], ['ludo club']]];
    sections(data).unshift(other);
  });
  assert.throws(() => readPlaySearch(before, 'ludo', 'US', 1), PlaySearchUnreadable);
  // A card whose app moved: the search's first app would be missing.
  const card = withData(king, (data) => {
    const section = sections(data).find((each) => each?.[23] != null)!;
    (section[23] as unknown[])[16] = null;
  });
  assert.throws(() => readPlaySearch(card, 'ludo king', 'US', 1), PlaySearchUnreadable);
  // A card with no list below it.
  const alone = withData(king, (data) => {
    for (const section of sections(data)) if (section?.[22] != null) section[22] = null;
  });
  assert.throws(() => readPlaySearch(alone, 'ludo king', 'US', 1), PlaySearchUnreadable);
  // A card whose list moved to a later block: read from there, the search would lose the card's app, its first.
  let list: unknown = null;
  const cardOnly = withData(king, (data) => {
    list = sections(data).find((each) => Array.isArray((each?.[22] as unknown[] | undefined)?.[0]))![22];
    for (const section of sections(data)) if (section?.[22] != null) section[22] = null;
  });
  const later: unknown[] = Array(23).fill(null);
  later[22] = list;
  const moved = `${cardOnly}<script>AF_initDataCallback({key: 'ds:5', hash: '5', data:${JSON.stringify([[null, [later]]])}, sideChannel: {}});</script>`;
  assert.throws(() => readPlaySearch(moved, 'ludo king', 'US', 1), PlaySearchUnreadable);
  // The page as Google sent it is still read whole.
  assert.equal(readPlaySearch(king, 'ludo king', 'US', 1).ids.length, 9);
});

test('a refused search lets go of the page it got, which nothing reads', async () => {
  // The seventh audit: a 503 of 65 KB stayed open in the desktop app, which reads only 64 KB ahead.
  let cancelled = false;
  const root = globalThis as unknown as { window?: unknown };
  root.window = {
    fetch: async () =>
      new Response(new ReadableStream({ pull: (each) => each.enqueue(new Uint8Array(65 * 1024)), cancel: () => void (cancelled = true) }, { highWaterMark: 0 }), { status: 503 }),
  };
  try {
    await assert.rejects(searchPlay('ludo', 'US'), /answered HTTP 503/);
    assert.equal(cancelled, true);
  } finally {
    delete root.window;
  }
});

test('Stop ends a search Google has not answered yet', async () => {
  // window.fetch that never answers and fails when its signal stops it, as a browser's fetch does.
  const calls: Array<RequestInit | undefined> = [];
  const root = globalThis as unknown as { window?: unknown };
  root.window = {
    fetch: (_url: string, init?: RequestInit) => {
      calls.push(init);
      return new Promise<Response>((_, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true });
      });
    },
  };
  try {
    const stop = new AbortController();
    const search = searchPlay('ludo', 'US', { signal: stop.signal });
    const until = Date.now() + 10_000;
    while (calls.length === 0 && Date.now() < until) await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.signal, stop.signal);
    stop.abort();
    await assert.rejects(search, { name: 'AbortError' });
  } finally {
    delete root.window;
  }
});

test('a row of the day keeps the first ten ids for how much the results move', () => {
  const search = readPlaySearch(SEARCH, 'ludo', 'US', 5_000);
  const day = dayFromSearch(search, 'play:com.ipyrrhictech.ludofunhouse', ['play:com.ludo.king', 'play:com.not.listed'], '2026-12-04');
  assert.equal(day.rank, 6);
  assert.equal(day.total, 12);
  assert.deepEqual(day.rivals, { 'play:com.ludo.king': 1, 'play:com.not.listed': null });
  assert.equal(day.top?.length, 10);
  assert.equal(day.top?.[0], 'play:com.ludo.king');
});

test("a search that names an app puts the featured card's app first, which the list leaves out", () => {
  const search = readPlaySearch(fixture('googlePlay', 'search-ludo-king-us.html'), 'ludo king', 'US', 1);
  assert.equal(search.ids[0], 'play:com.ludo.king');
  assert.equal(search.ids[1], 'play:com.ludo.king.tv');
  assert.equal(search.ids.length, 9);
  assert.equal(rankIn(search, 'play:com.ludo.king'), 1);
  const king = search.top[0];
  assert.equal(king.name, 'Ludo King®');
  assert.equal(king.developer, 'Gametion');
  assert.equal(king.installs, 1_000_000_000);
  assert.ok((king.ratingCount ?? 0) > 1_000_000, 'the card has the number of ratings the list lacks');
  assert.ok(king.iconUrl?.startsWith('https://'));
});

test('a search that found nothing is a search with no apps, and a page of another shape is still unreadable', () => {
  const empty = readPlaySearch(fixture('googlePlay', 'search-no-results-us.html'), 'zzqqxxzzqqxxjjvvkk', 'US', 1);
  assert.deepEqual(empty.ids, []);
  assert.deepEqual(empty.top, []);
  const day = dayFromSearch(empty, 'play:com.example.pebble', [], '2026-12-04');
  assert.equal(day.rank, null);
  assert.equal(day.total, 0);
  // A section with no list, no card and no zero results marker says nothing about the search.
  const odd = '<script>AF_initDataCallback({key: \'ds:4\', hash: \'7\', data:[[null,[[null,null,null,["eA=="]]]]], sideChannel: {}});</script>';
  assert.throws(() => readPlaySearch(odd, 'x', 'US', 1), PlaySearchUnreadable);

  // Germany's page puts an "About these results" section first (2026-12-06):
  // still a search with no apps, which the old rule read as unreadable.
  assert.deepEqual(readPlaySearch(fixture('googlePlay', 'search-no-results-de.html'), 'zqxjvbnmwq', 'DE', 1).ids, []);
  // Headings alone, the marker alone, or two zero results sections: not the
  // page Google sends for no results (the eighth audit's review). Headings
  // beside a list that moved would otherwise read as no apps.
  const us = fixture('googlePlay', 'search-no-results-us.html');
  const usData = JSON.parse(/data:([\s\S]*?), sideChannel/.exec(us)![1]) as unknown[][][][];
  const page = (data: unknown) => `<script>AF_initDataCallback({key: 'ds:4', hash: '7', data:${JSON.stringify(data)}, sideChannel: {}});</script>`;
  const changed = (change: (sections: unknown[][]) => void) => {
    const data = structuredClone(usData);
    change(data[0][1] as unknown[][]);
    return page(data);
  };
  assert.deepEqual(readPlaySearch(changed(() => {}), 'x', 'US', 1).ids, [], 'the page rebuilt as sent still reads as no apps');
  const unmarked = changed((sections) => ((sections[0][3] as string[])[0] = 'eA=='));
  const noHeadings = changed((sections) => void (sections[0].length = 25));
  const twice = changed((sections) => void sections.push(structuredClone(sections[0])));
  // A section where the list goes, with nothing Growth reads in it: a list that moved.
  const withSection = (key: number, value: unknown) =>
    changed((sections) => {
      const section: unknown[] = [];
      section[key] = value;
      sections.push(section);
    });
  for (const odd of [unmarked, noHeadings, twice, withSection(22, [[]]), withSection(23, ['moved'])]) assert.throws(() => readPlaySearch(odd, 'x', 'US', 1), PlaySearchUnreadable);
});

test('installs are read in every way the store prints them, and nothing else is guessed', () => {
  assert.equal(installsFloor('1,000,000,000+'), 1_000_000_000);
  assert.equal(installsFloor('100.000.000+'), 100_000_000);
  assert.equal(installsFloor('+1,000,000,000'), 1_000_000_000);
  assert.equal(installsFloor('500 000+'), 500_000);
  assert.equal(installsFloor('10 Mio.+'), null);
  assert.equal(installsFloor(''), null);
});

test('the search asks in the country and its language', () => {
  assert.equal(playSearchUrl('ludo king', 'de'), 'https://play.google.com/store/search?q=ludo+king&c=apps&hl=de-DE&gl=DE');
  assert.equal(playSearchUrl('ludo', 'PK'), 'https://play.google.com/store/search?q=ludo&c=apps&hl=en-PK&gl=PK');
});

test("Apple's suggestions are read in order with their entities undone", () => {
  const terms = readAppleHints(fixture('stores', 'apple-hints-lud-us.xml'));
  assert.equal(terms.length, 10);
  assert.deepEqual(terms.slice(0, 4), ['ludo king', 'ludo star', 'ludo club', 'ludo']);
  assert.deepEqual(
    readAppleHints('<dict><key>hints</key><array><dict><key>term</key><string>tom &amp; jerry</string></dict><dict><key>term</key><string>caf&#233;</string></dict></array></dict>'),
    ['tom & jerry', 'café']
  );
  // No hints to give is an empty list; an answer without the list is an error, never "none".
  assert.deepEqual(readAppleHints('<plist><dict><key>title</key><string>Suggestions</string><key>hints</key><array></array></dict></plist>'), []);
  assert.throws(() => readAppleHints('<html><body>Service unavailable</body></html>'), /shape Growth does not read/);
  // A list whose hints Growth can't read is a list Apple changed, never fewer
  // hints or none: kept, it would be a week of phrases nobody searches (the
  // eighth audit's review).
  const real = fixture('stores', 'apple-hints-lud-us.xml');
  assert.throws(() => readAppleHints(real.replaceAll('<key>term</key>', '<key>label</key>')), /shape Growth does not read/);
  assert.throws(() => readAppleHints(real.replace('<key>term</key>', '<key>label</key>')), /shape Growth does not read/);
  assert.throws(() => readAppleHints(real.replace('<string>ludo star</string>', '<string> </string>')), /shape Growth does not read/);
  assert.deepEqual(readAppleHints('<dict><key>hints</key><array/></dict>'), []);
});

test("Google Play's suggestions are read from inside their JSON string, and a refused or changed answer is never read as none", () => {
  assert.deepEqual(readPlaySuggestions(fixture('stores', 'play-suggest-lud-us.txt')), ['ludo', 'ludo star', 'ludex', 'ludo club', 'ludus']);
  // Nothing to suggest: the payload is there, its list is null.
  const none = JSON.stringify([['wrb.fr', 'IJ4APc', JSON.stringify([[null, ['CAhKAggD']]]), null, null, null, 'generic']]);
  assert.deepEqual(readPlaySuggestions(`)]}'\n\n${none.length}\n${none}\n`), []);
  // A refused request, as Google answered one on 2026-12-04: 200, and no payload.
  assert.throws(() => readPlaySuggestions(`)]}'\n\n52\n[["wrb.fr","IJ4APc",null,null,null,[3],"generic"]]\n`), /refused/);
  assert.throws(() => readPlaySuggestions(`)]}'\n\n20\n[["e",4,null,null,1023]]\n`), /shape Growth does not read/);
  // Entries whose text moved, one or all of them: a list Google changed, never
  // fewer suggestions or none (the eighth audit's review).
  const real = fixture('stores', 'play-suggest-lud-us.txt');
  const nested = (all: boolean) =>
    real
      .split('\n')
      .map((line) => {
        if (!line.trim().startsWith('[[')) return line;
        const rows = JSON.parse(line.trim()) as unknown[][];
        for (const row of rows) {
          if (row[0] !== 'wrb.fr' || row[1] !== 'IJ4APc') continue;
          const payload = JSON.parse(row[2] as string);
          payload[0][0] = payload[0][0].map((entry: unknown[], index: number) => (all || index === 2 ? [[entry[0]], ...entry.slice(1)] : entry));
          row[2] = JSON.stringify(payload);
        }
        return JSON.stringify(rows);
      })
      .join('\n');
  assert.throws(() => readPlaySuggestions(nested(true)), /shape Growth does not read/);
  assert.throws(() => readPlaySuggestions(nested(false)), /shape Growth does not read/);
});

test('the store ids are the published ones, and a country without one has none', () => {
  assert.equal(appStoreFront('us'), 143441);
  assert.equal(appStoreFront('GB'), 143444);
  assert.equal(appStoreFront('JP'), 143462);
  assert.equal(appStoreFront('PK'), 143477);
  assert.equal(appStoreFront('AF'), null);
});

test('a reach types the first letters one by one, then the whole phrase', () => {
  assert.deepEqual(typedSteps('ludo'), ['l', 'lu', 'lud', 'ludo']);
  // A step ending in a space asks what the one before it asked.
  assert.deepEqual(typedSteps('ai chat'), ['a', 'ai', 'ai c', 'ai ch', 'ai cha', 'ai chat']);
  assert.deepEqual(typedSteps('calorie counter'), ['c', 'ca', 'cal', 'calo', 'calor', 'calori', 'calorie', 'calorie counter']);
  assert.deepEqual(typedSteps('ゲーム'), ['ゲ', 'ゲー', 'ゲーム']);
  assert.ok(continues('ludo', 'ludo king'));
  assert.ok(!continues('ludo', 'ludo'));
  assert.ok(!continues('ludo', 'ludos'), 'a longer word is not a longer search');
});
