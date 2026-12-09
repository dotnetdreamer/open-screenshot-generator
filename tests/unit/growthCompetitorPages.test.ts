// Competitors' second look at each app: its App Store web page (the pages of
// Ludo King, Pokémon GO and Duolingo as apps.apple.com sent them on
// 2026-12-04, cut down to the parts Growth reads), what a check records as a
// change, where the user's app shows under You Might Also Like, which pages a
// check owes, the words Keywords reads, and which lines Vision read on a
// screenshot are its caption (the lines it read that day on ten real
// screenshots of Ludo King, Pokémon GO, Duolingo and Peacock TV).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { AppStorePageRefused, AppStorePageUnreadable, appStorePageUrl, fetchAppStorePage, readAppStorePage, type AppStorePage } from '@/lib/growth/appStorePage';
import { captionLanguagesFor, captionLines, captionPictureAddress, captionText, type TextLine } from '@/lib/growth/captions';
import { readPlayPage } from '@/lib/growth/playPage';
import {
  PAGE_HOME_EVERY_MS,
  PAGE_OTHER_EVERY_MS,
  captionSetChange,
  captionsDue,
  captionsOf,
  diffAppStorePage,
  nextPresence,
  pagesDue,
  presenceCount,
  presenceIn,
  pruneCaptions,
  storePageText,
  type AppCaptions,
  type StorePageRecord,
} from '@/lib/growth/rivalPages';
import { assetKey, diffStorefront, readStorefront, type RivalStorefront } from '@/lib/growth/rivals';

const fixture = (folder: string, name: string) => fs.readFileSync(path.join(process.cwd(), 'tests', 'unit', 'fixtures', folder, `${name}.html`), 'utf8');
const KING_PAGE = fixture('appStorePages', 'ludo-king-us');
const GO_PAGE = fixture('appStorePages', 'pokemon-go-us');
const DUOLINGO_PAGE = fixture('appStorePages', 'duolingo-us');
const KING_ID = '993090598';
const GO_ID = '1094591345';

/** A page's HTML with its data changed, as a change to Apple's pages would. */
function withData(html: string, change: (data: { data: Array<{ intent: Record<string, unknown>; data: Record<string, unknown> }> }) => void): string {
  const match = /(<script[^>]*id="serialized-server-data"[^>]*>)([\s\S]*?)(<\/script>)/.exec(html)!;
  const data = JSON.parse(match[2]);
  change(data);
  return html.replace(match[0], `${match[1]}${JSON.stringify(data)}${match[3]}`);
}

function shelves(data: { data: Array<{ data: Record<string, unknown> }> }): Record<string, unknown> {
  return data.data[0].data.shelfMapping as Record<string, unknown>;
}

function page(overrides: Partial<AppStorePage> = {}): AppStorePage {
  return {
    id: KING_ID,
    territory: 'US',
    readAt: 1_000,
    name: 'Ludo King',
    subtitle: 'Recall your childhood!',
    description: 'Play with friends.',
    editorsChoice: false,
    chart: null,
    events: [],
    stories: [],
    recommends: [],
    screenshots: [],
    ...overrides,
  };
}

test('an App Store web page gives the subtitle, the chart place, the badge, the stories, the events and You Might Also Like', () => {
  assert.equal(appStorePageUrl(KING_ID, 'US'), 'https://apps.apple.com/us/app/id993090598');

  const king = readAppStorePage(KING_PAGE, KING_ID, 'us', 5_000);
  assert.equal(king.territory, 'US');
  assert.equal(king.readAt, 5_000);
  assert.equal(king.name, 'Ludo King');
  assert.equal(king.subtitle, 'Recall your childhood!');
  assert.ok(king.description?.startsWith('Recall Your Childhood!\n\n*THIS IS OFFICIAL LUDO KING® GAME'));
  // The page has badges, none of them Editors' Choice.
  assert.equal(king.editorsChoice, false);
  assert.deepEqual(king.chart, { category: 'Family', position: 18 });
  assert.deepEqual(king.events, []);
  assert.deepEqual(king.stories, []);
  assert.equal(king.recommends?.length, 10);
  assert.deepEqual(king.recommends?.[0], { id: '1198143062', name: 'Ludo STAR', subtitle: 'Play Ludo & Make New Friends' });
  assert.equal(king.screenshots.length, 10);
  assert.match(king.screenshots[0], /^https:\/\/is1-ssl\.mzstatic\.com\/image\/thumb\/.+\/1242x2688bb\.jpg$/);

  const go = readAppStorePage(GO_PAGE, GO_ID, 'US', 5_000);
  assert.equal(go.subtitle, 'Epic AR adventure & online RPG');
  assert.equal(go.editorsChoice, true);
  assert.deepEqual(go.chart, { category: 'Roleplaying', position: 3 });
  assert.deepEqual(
    go.events.map((event) => [event.id, event.title, event.kind, event.start, event.end]),
    [
      ['6832109409', 'Catch a New Language', 'SPECIAL EVENT', '2026-11-17T18:00:00.000Z', '2026-12-18T18:00:00.000Z'],
      ['6836485272', 'Daydream Destinations', 'NEW SEASON', go.events[1].start, go.events[1].end],
    ]
  );
  assert.equal(go.events[0].subtitle, 'Practice your language skills in Pokémon GO!');
  assert.equal(go.stories.length, 5);
  assert.deepEqual(go.stories[0], { id: '1489151401', heading: 'GAMES WE LOVE', title: 'Pokémon GO', url: 'https://apps.apple.com/us/iphone/story/id1489151401' });
  assert.deepEqual(go.recommends?.[0], { id: '1512321575', name: 'Pokémon UNITE', subtitle: 'Choose a Pokémon and team up!' });
  // Eight media items, the first a preview video: seven screenshots.
  assert.equal(go.screenshots.length, 7);

  const duolingo = readAppStorePage(DUOLINGO_PAGE, '570060128', 'US', 5_000);
  assert.equal(duolingo.subtitle, 'Spanish, French, Chess & Math');
  assert.deepEqual(duolingo.chart, { category: 'Education', position: 1 });
  assert.deepEqual(duolingo.stories.map((story) => [story.heading, story.title]), [['TRY NOW', '5 Tips for Duolingo Domination']]);
});

test('a page Growth cannot read says so, rather than show an app with no subtitle and no events', () => {
  const unreadable = (html: string, id = KING_ID, country = 'US') => assert.throws(() => readAppStorePage(html, id, country, 1), AppStorePageUnreadable);
  unreadable('<!doctype html><html><body>Sorry</body></html>');
  unreadable(KING_PAGE.replace('id="serialized-server-data">', 'id="serialized-server-data">{'));
  // Another app's page, or the page of another storefront than the one asked for.
  unreadable(KING_PAGE, GO_ID);
  unreadable(KING_PAGE, KING_ID, 'GB');
  // No name where Growth reads it.
  unreadable(
    withData(KING_PAGE, (data) => {
      (data.data[0].data.lockup as Record<string, unknown>).title = '';
      data.data[0].data.title = '';
    })
  );
  unreadable(withData(KING_PAGE, (data) => delete data.data[0].data.shelfMapping));

  // A page with no badges says nothing about Editors' Choice, and one with no
  // You Might Also Like has no list, which is not an empty list.
  const bare = readAppStorePage(
    withData(GO_PAGE, (data) => {
      delete shelves(data).informationRibbon;
      delete shelves(data).similarItems;
      delete shelves(data).description;
    }),
    GO_ID,
    'US',
    1
  );
  assert.equal(bare.editorsChoice, null);
  assert.equal(bare.chart, null);
  assert.equal(bare.recommends, null);
  assert.equal(bare.description, null);
  assert.equal(bare.subtitle, 'Epic AR adventure & online RPG');
});

test('a page that answers 403 is asked once more, since Apple keeps a refusal for a second or two, and two 403s are a refusal', async () => {
  const asked: string[] = [];
  const answers: Array<{ status: number; body: string }> = [];
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      __TAURI_INTERNALS__: {
        invoke: async (name: string, args: { url: string }) => {
          asked.push(`${name} ${args.url}`);
          return answers.shift();
        },
      },
    },
  });
  try {
    answers.push({ status: 403, body: '' }, { status: 200, body: KING_PAGE });
    const page = await fetchAppStorePage(KING_ID, 'us', { retryMs: 0 });
    assert.equal(page?.subtitle, 'Recall your childhood!');
    assert.deepEqual(asked, Array(2).fill('abs_app_store_page https://apps.apple.com/us/app/id993090598'));

    answers.push({ status: 403, body: '' }, { status: 403, body: '' });
    await assert.rejects(fetchAppStorePage(KING_ID, 'us', { retryMs: 0 }), AppStorePageRefused);
    assert.equal(asked.length, 4);

    // A missing app is not asked twice.
    answers.push({ status: 404, body: '' });
    assert.equal(await fetchAppStorePage('1', 'us', { retryMs: 0 }), null);
    assert.equal(asked.length, 5);
  } finally {
    Reflect.deleteProperty(globalThis, 'window');
  }
});

test('a second reading of a page records a new subtitle, events that started and ended, a new story and the Editors\' Choice badge', () => {
  // The first reading only sets what later ones compare with.
  assert.deepEqual(diffAppStorePage(undefined, page()), []);
  assert.deepEqual(diffAppStorePage(null, page()), []);
  assert.deepEqual(diffAppStorePage(page(), page({ readAt: 2_000 })), []);

  assert.deepEqual(diffAppStorePage(page(), page({ subtitle: 'Play with friends' })), [
    { territory: 'US', kind: 'subtitle', before: ['Recall your childhood!'], after: ['Play with friends'] },
  ]);
  // Spaces are not words.
  assert.deepEqual(diffAppStorePage(page(), page({ subtitle: 'Recall  your childhood! ' })), []);

  const winter = { id: 'e1', title: 'Winter Cup', subtitle: 'Play for the trophy', kind: 'CHALLENGE', start: null, end: null };
  const spring = { id: 'e2', title: 'Spring Party', subtitle: '', kind: 'LIVE EVENT', start: null, end: null };
  assert.deepEqual(diffAppStorePage(page({ events: [winter] }), page({ events: [spring] })), [
    { territory: 'US', kind: 'event-started', before: [], after: ['Spring Party'], notes: 'LIVE EVENT' },
    { territory: 'US', kind: 'event-ended', before: ['Winter Cup'], after: [], notes: 'CHALLENGE: Play for the trophy' },
  ]);

  // A story that starts featuring the app is news; one that leaves the page is not.
  const loved = { id: 's1', heading: 'GAMES WE LOVE', title: 'Ludo King', url: null };
  const tips = { id: 's2', heading: 'TRY NOW', title: '5 Tips for Ludo', url: null };
  assert.deepEqual(diffAppStorePage(page({ stories: [loved] }), page({ stories: [tips] })), [
    { territory: 'US', kind: 'featured', before: [], after: ['5 Tips for Ludo'], notes: 'TRY NOW' },
  ]);

  assert.deepEqual(diffAppStorePage(page(), page({ editorsChoice: true })), [{ territory: 'US', kind: 'editors-choice', before: ['false'], after: ['true'] }]);
  assert.deepEqual(diffAppStorePage(page({ editorsChoice: true }), page({ editorsChoice: false })), [{ territory: 'US', kind: 'editors-choice', before: ['true'], after: ['false'] }]);
  // A page with no badges says nothing either way.
  assert.deepEqual(diffAppStorePage(page({ editorsChoice: true }), page({ editorsChoice: null })), []);
  assert.deepEqual(diffAppStorePage(page({ editorsChoice: null }), page({ editorsChoice: true })), []);
});

test('the user\'s app under You Might Also Like: its place, when it was first and last listed, and a new country starting again', () => {
  const OWN = '6797975644';
  const listing = (place: number | null, readAt: number, territory = 'US', size = 10) =>
    page({
      readAt,
      territory,
      recommends: Array.from({ length: size }, (_, index) => ({ id: index + 1 === place ? OWN : String(100 + index), name: `App ${index}`, subtitle: '' })),
    });

  const first = nextPresence(undefined, listing(3, 1_000), OWN);
  assert.deepEqual(first, { territory: 'US', readAt: 1_000, place: 3, size: 10, firstSeen: 1_000, lastSeen: 1_000 });
  const again = nextPresence(first, listing(5, 2_000), OWN);
  assert.deepEqual(again, { territory: 'US', readAt: 2_000, place: 5, size: 10, firstSeen: 1_000, lastSeen: 2_000 });
  const gone = nextPresence(again, listing(null, 3_000), OWN);
  assert.deepEqual(gone, { territory: 'US', readAt: 3_000, place: null, size: 10, firstSeen: 1_000, lastSeen: 2_000 });
  // The list's first country changed: what Germany shows starts a record of its own.
  assert.deepEqual(nextPresence(gone, listing(null, 4_000, 'DE'), OWN), { territory: 'DE', readAt: 4_000, place: null, size: 10, firstSeen: null, lastSeen: null });
  // A page with no such list.
  const none = nextPresence(undefined, page({ recommends: null, readAt: 5_000 }), OWN);
  assert.deepEqual(none, { territory: 'US', readAt: 5_000, place: null, size: null, firstSeen: null, lastSeen: null });

  // Out of the pages read: a page not read yet and a page with no list are not counted.
  assert.deepEqual(presenceCount({ a: first, b: gone, c: none }, ['a', 'b', 'c', 'd'], 'US'), { listed: 1, read: 2 });
  assert.deepEqual(presenceCount(null, ['a'], 'US'), { listed: 0, read: 0 });
  // Germany is first now: the readings from the United States are not Germany's.
  assert.deepEqual(presenceCount({ a: first, b: gone, c: none }, ['a', 'b', 'c'], 'DE'), { listed: 0, read: 0 });
  assert.equal(presenceIn({ a: first }, 'a', 'DE'), undefined);
  assert.equal(presenceIn({ a: first }, 'a', 'US'), first);
});

test('a check owes each app\'s page in the first country once a day and in the Keywords countries once a week, oldest first', () => {
  const now = 100 * 86_400_000;
  const record = (id: string, askedAt: Record<string, number>): StorePageRecord => ({ id, countries: {}, askedAt });
  const records = new Map([
    ['a', record('a', { US: now - 3_600_000, DE: now - PAGE_OTHER_EVERY_MS })],
    ['b', record('b', { US: now - PAGE_HOME_EVERY_MS, DE: now - 86_400_000 })],
  ]);
  assert.deepEqual(pagesDue(['a', 'b', 'c'], records, 'US', ['DE', 'US', 'FR'], now), [
    // The first country first: c never read, then b a day ago.
    { id: 'c', territory: 'US' },
    { id: 'b', territory: 'US' },
    // Then the weekly ones, never read first; a's Germany is a week old, b's a day old.
    { id: 'c', territory: 'DE' },
    { id: 'a', territory: 'FR' },
    { id: 'b', territory: 'FR' },
    { id: 'c', territory: 'FR' },
    { id: 'a', territory: 'DE' },
  ]);
  assert.deepEqual(pagesDue(['a', 'b', 'c'], records, 'US', [], now, 1), [{ id: 'c', territory: 'US' }]);
  assert.deepEqual(pagesDue([], records, 'US', ['DE'], now), []);
});

test('the words of a store page for Keywords: an App Store app needs its page read in that country, a Google Play app its check', () => {
  const lookup = { name: 'Ludo King', seenAt: 7, description: 'From the lookup' } as RivalStorefront;
  assert.deepEqual(storePageText('appstore', lookup, page({ readAt: 9 })), {
    title: 'Ludo King',
    subtitle: 'Recall your childhood!',
    shortDescription: '',
    description: 'From the lookup',
    at: 9,
  });
  // Without the lookup's description, the page's.
  assert.equal(storePageText('appstore', { ...lookup, description: undefined }, page())?.description, 'Play with friends.');
  // No page in that country, no subtitle to tell: nothing rather than a blank subtitle.
  assert.equal(storePageText('appstore', lookup, undefined), null);
  assert.equal(storePageText('appstore', lookup, null), null);

  const play = { name: 'Ludo King', seenAt: 11, shortDescription: 'A fun dice game.', description: 'Ludo for everyone' } as RivalStorefront;
  assert.deepEqual(storePageText('playstore', play, undefined), { title: 'Ludo King', subtitle: '', shortDescription: 'A fun dice game.', description: 'Ludo for everyone', at: 11 });
  assert.equal(storePageText('playstore', null, undefined), null);
});

// What Vision read on the real screenshots, at 740 by 1600 pixels: y and height
// are shares of the height, from the top. Copied from its output that day.
const line = (y: number, height: number, x: number, width: number, confidence: number, text: string): TextLine => ({ text, x, y, width, height, confidence });
const READ: Record<string, TextLine[]> = {
  'ludo king 1': [
    line(0.086, 0.0131, 0.1, 0.08, 1, '16,950'), line(0.109, 0.016, 0.13, 0.09, 1, 'India'), line(0.208, 0.0169, 0.08, 0.09, 1, 'Jenny'),
    line(0.769, 0.0121, 0.09, 0.1, 1, 'Seema'), line(0.858, 0.0724, 0.06, 0.87, 1, 'Real Time Voice Chat'),
  ],
  'ludo king 2': [
    line(0.036, 0.0227, 0.5, 0.12, 1, '16,570'), line(0.099, 0.0756, 0.31, 0.37, 0.5, 'AUDR'), line(0.216, 0.0197, 0.09, 0.17, 1, 'EXPLORE'),
    line(0.479, 0.0253, 0.02, 0.29, 1, 'Happy Friends'), line(0.761, 0.0242, 0.02, 0.19, 0.5, 'SnakeEyez'), line(0.789, 0.016, 0.57, 0.24, 1, 'ADULTS |GIRLS ONLY'),
    line(0.854, 0.0458, 0.22, 0.65, 1, 'CREATE OR JOIN'), line(0.888, 0.0564, 0.33, 0.33, 1, 'ADDA'),
  ],
  'pokemon go 2': [
    line(0.138, 0.0451, 0.42, 0.18, 1, 'GO'), line(0.18, 0.0436, 0.37, 0.14, 1, '10"'), line(0.224, 0.0218, 0.35, 0.31, 1, 'ANNIVERSARY'),
    line(0.317, 0.048, 0.27, 0.44, 1, 'TWILIGHT'), line(0.366, 0.0509, 0.33, 0.33, 1, 'TRAILS'),
  ],
  'pokemon go 3': [
    line(0.028, 0.0843, 0.23, 0.54, 1, 'WIN'), line(0.121, 0.0552, 0.09, 0.82, 1, 'MAX BATTLES'), line(0.214, 0.0174, 0.78, 0.06, 1, '29'),
    line(0.237, 0.0107, 0.73, 0.11, 1, 'Remaining'), line(0.885, 0.0133, 0.4, 0.2, 1, 'FLASH CANNON'),
  ],
  'peacock 1': [
    line(0.042, 0.0542, 0.21, 0.59, 1, 'MUST SEE'), line(0.103, 0.0422, 0.42, 0.16, 1, 'TV'), line(0.296, 0.0129, 0.27, 0.09, 1, 'Movies'),
    line(0.555, 0.0518, 0.28, 0.43, 1, 'love island'), line(0.544, 0.0305, 0.81, 0.02, 0.3, 'E tE'), line(0.881, 0.0203, 0.56, 0.04, 0.5, 'Q'),
    line(0.932, 0.0305, 0.01, 0.1, 1, 'St.'), line(0.964, 0.0202, 0.05, 0.19, 1, 'MEDICA'),
  ],
  'peacock 2': [
    line(0.046, 0.048, 0.21, 0.58, 1, 'SO MUCH'), line(0.098, 0.0492, 0.32, 0.36, 1, 'MORE'), line(0.241, 0.0206, 0.41, 0.16, 1, 'New sir'),
    line(0.818, 0.0305, 0.75, 0.25, 1, 'MARRIED!'), line(0.846, 0.0345, 0.75, 0.24, 1, 'FIRST SIG'), line(0.943, 0.0552, 0, 0.21, 0.5, 'GLE'),
    line(0.937, 0.0221, 0.35, 0.28, 1, 'Housewives'),
  ],
  'duolingo 1': [
    line(0.031, 0.0247, 0.07, 0.06, 0.3, 'X'), line(0.034, 0.0168, 0.42, 0.16, 1, 'Courses'), line(0.113, 0.023, 0.24, 0.16, 1, 'Spanish'),
    line(0.804, 0.0451, 0.26, 0.51, 1, 'learn 40+'), line(0.856, 0.0447, 0.24, 0.5, 1, 'languages'), line(0.904, 0.0412, 0.32, 0.35, 1, 'for free'),
    line(0.661, 0.0276, 0.86, 0.04, 1, '>'),
  ],
  'duolingo 2': [
    line(0.029, 0.0262, 0.05, 0.11, 0.5, 'X C'), line(0.092, 0.0278, 0.05, 0.65, 1, 'Select the correct image'), line(0.422, 0.0189, 0.23, 0.08, 1, 'tea'),
    line(0.846, 0.0439, 0.15, 0.68, 1, 'fun, bite-sized'), line(0.9, 0.0334, 0.32, 0.35, 1, 'lessons'),
  ],
  'duolingo 3': [
    line(0.092, 0.0262, 0.05, 0.44, 1, 'Solve the puzzle'), line(0.032, 0.0211, 0.82, 0.14, 1, '4 • 24'), line(0.226, 0.0215, 0.42, 0.26, 1, 'checkmate.'),
    line(0.847, 0.0349, 0.38, 0.25, 1, 'solve'), line(0.893, 0.0547, 0.18, 0.64, 1, 'chess puzzles'),
  ],
};

test('the caption of a screenshot is its big text, and the words inside the app\'s screen are left out', () => {
  assert.deepEqual(captionLines(READ['ludo king 1']), ['Real Time Voice Chat']);
  // "AUDR" is as large, but Vision was not sure of it.
  assert.deepEqual(captionLines(READ['ludo king 2']), ['CREATE OR JOIN', 'ADDA']);
  assert.deepEqual(captionLines(READ['pokemon go 3']), ['WIN', 'MAX BATTLES']);
  // A show's logo in the middle of the screen, and posters at its edge, are not the caption.
  assert.deepEqual(captionLines(READ['peacock 1']), ['MUST SEE', 'TV']);
  assert.deepEqual(captionLines(READ['peacock 2']), ['SO MUCH', 'MORE']);
  assert.deepEqual(captionLines(READ['duolingo 1']), ['learn 40+', 'languages', 'for free']);
  assert.deepEqual(captionLines(READ['duolingo 2']), ['fun, bite-sized', 'lessons']);
  assert.deepEqual(captionLines(READ['duolingo 3']), ['solve', 'chess puzzles']);
  // The one miss of the ten: event art drawn as large as a caption, near the top.
  assert.deepEqual(captionLines(READ['pokemon go 2']), ['GO', 'TWILIGHT', 'TRAILS']);

  // Only small text: the app's screen, no caption.
  assert.deepEqual(captionLines([line(0.1, 0.02, 0.1, 0.5, 1, 'Settings'), line(0.2, 0.015, 0.1, 0.5, 1, 'Account')]), []);
  assert.deepEqual(captionLines([]), []);
  // Two parts of one row read left to right, as one line.
  assert.deepEqual(captionLines([line(0.05, 0.05, 0.55, 0.3, 1, 'friends'), line(0.051, 0.05, 0.15, 0.35, 1, 'Play with')]), ['Play with friends']);
  // Japanese has no spaces and few characters: one character of it is a word.
  assert.deepEqual(captionLines([line(0.05, 0.06, 0.3, 0.4, 1, '友達と')]), ['友達と']);
  assert.equal(captionText(['learn 40+', 'languages', ' for  free']), 'learn 40+ languages for free');
});

test('a screenshot is read at a size the text recognition reads well, in the country\'s language and English', () => {
  assert.equal(
    captionPictureAddress('https://is3-ssl.mzstatic.com/image/thumb/PurpleSource211/v4/aa/bb/x.jpg/392x696bb.jpg'),
    'https://is3-ssl.mzstatic.com/image/thumb/PurpleSource211/v4/aa/bb/x.jpg/1600x1600bb.jpg'
  );
  assert.equal(captionPictureAddress('https://play-lh.googleusercontent.com/AbC=w526-h296-rw'), 'https://play-lh.googleusercontent.com/AbC=s1600');
  assert.deepEqual(captionLanguagesFor('JP'), ['ja-JP', 'en-US']);
  assert.deepEqual(captionLanguagesFor('us'), ['en-US']);
  assert.deepEqual(captionLanguagesFor('CN'), ['zh-Hans', 'en-US']);
  assert.deepEqual(captionLanguagesFor('TW'), ['zh-Hant', 'en-US']);
  assert.deepEqual(captionLanguagesFor('BR'), ['pt-BR', 'en-US']);
  assert.deepEqual(captionLanguagesFor('DE'), ['de-DE', 'en-US']);
  // A language Vision has no reader for: English only.
  assert.deepEqual(captionLanguagesFor('GR'), ['en-US']);
});

test('caption text is kept per picture, and a new set with other words is a change of captions', () => {
  const shot = (name: string) => `https://is1-ssl.mzstatic.com/image/thumb/PurpleSource211/v4/e2e/${name}.png/392x696bb.png`;
  const [a, b, c, d] = ['a', 'b', 'c', 'd'].map(shot);
  const captions: AppCaptions = {
    pictures: {
      [assetKey(a)]: { lines: ['Play with', 'friends'], readAt: 1, v: 1 },
      [assetKey(b)]: { lines: [], readAt: 1, v: 1 },
      [assetKey(c)]: { lines: ['Win the', 'tournament'], readAt: 2, v: 1 },
    },
    sets: { US: { keys: [assetKey(a), assetKey(b)], at: 1 } },
  };
  // The same picture at another size and host is the same picture.
  assert.deepEqual(captionsDue([a.replace('is1-ssl', 'is4-ssl'), c, d, d], captions, 1), [d]);
  // Read under an older rule: read again.
  assert.deepEqual(captionsDue([a], captions, 2), [a]);
  assert.deepEqual(captionsOf([a, b, d], captions, 1), [
    { url: a, text: 'Play with friends' },
    { url: b, text: '' },
  ]);
  assert.equal(captionsOf([d], captions, 1), null);
  assert.equal(captionsOf([a], null, 1), null);

  // A new set, every picture read, with other words.
  assert.deepEqual(captionSetChange([assetKey(a), assetKey(b)], [assetKey(c), assetKey(b)], captions, 'US', 1), {
    territory: 'US',
    kind: 'captions',
    before: ['Play with friends', ''],
    after: ['Win the tournament', ''],
  });
  // The same pictures, a set not all read, or the same words in another order: no change of captions.
  assert.equal(captionSetChange([assetKey(a), assetKey(b)], [assetKey(a), assetKey(b)], captions, 'US', 1), null);
  assert.equal(captionSetChange([assetKey(a)], [assetKey(d)], captions, 'US', 1), null);
  assert.equal(captionSetChange([assetKey(a), assetKey(b)], [assetKey(b), assetKey(a)], captions, 'US', 1), null);
  assert.equal(captionSetChange(undefined, [assetKey(a)], captions, 'US', 1), null);

  // Pictures no set shows are forgotten once they are old; those of a kept set stay.
  const later = 60 * 86_400_000;
  const pruned = pruneCaptions(captions, new Set([assetKey(c)]), later);
  assert.deepEqual(Object.keys(pruned.pictures).sort(), [assetKey(a), assetKey(b), assetKey(c)].sort());
  const dropped = pruneCaptions({ ...captions, sets: {} }, new Set([assetKey(c)]), later);
  assert.deepEqual(Object.keys(dropped.pictures), [assetKey(c)]);
});

test('a new description is a change on both stores, and an answer without one changes nothing', () => {
  const row = (description: unknown) => ({ trackId: 1, kind: 'software', trackName: 'Ludo King', version: '1.0', currentVersionReleaseDate: '2026-11-01T00:00:00Z', description });
  const was = readStorefront(row('Play Ludo with friends.\n\nNew boards every week.'), 'US', 1)!;
  assert.equal(was.description, 'Play Ludo with friends.\n\nNew boards every week.');
  // An empty description is a part missing from the answer.
  assert.equal(readStorefront(row(''), 'US', 1)!.description, undefined);

  const now = readStorefront({ ...row('Play Ludo with family.'), version: '1.1', currentVersionReleaseDate: '2026-11-05T00:00:00Z' }, 'US', 2)!;
  const changed = diffStorefront(was, now);
  assert.deepEqual(changed.changes.filter((change) => change.kind === 'description'), [
    { territory: 'US', kind: 'description', before: ['Play Ludo with friends.\n\nNew boards every week.'], after: ['Play Ludo with family.'] },
  ]);
  // Line breaks and spaces are not words.
  assert.deepEqual(diffStorefront(was, { ...was, description: 'Play Ludo with friends. New boards every week. ' }).changes, []);
  // An answer kept from before Growth read descriptions compares with nothing, and keeps the new one.
  const before = { ...was, description: undefined };
  const first = diffStorefront(before, now);
  assert.equal(first.changes.some((change) => change.kind === 'description'), false);
  assert.equal(first.kept.description, 'Play Ludo with family.');
  // An answer without the text keeps the last one read for the next answer to compare with.
  const without = diffStorefront(was, { ...was, description: undefined, seenAt: 3 });
  assert.deepEqual(without.changes, []);
  assert.equal(without.kept.description, was.description);

  // Google Play's short description, and its description as plain text, from the page saved on 2026-11-14.
  const play = readPlayPage(fixture('googlePlay', 'ludo-king-us'), 'com.ludo.king', 'US', 1_000);
  assert.equal(play.shortDescription, 'Ludo King is a board game played between friends and family. A fun dice game.');
  assert.ok(play.description?.startsWith('*THIS IS OFFICIAL LUDO KING® GAME\n\n'));
  assert.equal(play.description?.includes('<br>'), false);
  const shorter = diffStorefront(play, { ...play, shortDescription: 'Ludo King: the dice game for friends and family.', seenAt: 2_000 });
  assert.deepEqual(shorter.changes, [
    {
      territory: 'US',
      kind: 'short-description',
      before: ['Ludo King is a board game played between friends and family. A fun dice game.'],
      after: ['Ludo King: the dice game for friends and family.'],
    },
  ]);
});
