import { generateKeyPairSync } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { test, expect, type Page } from '../fixtures/test';
import type { TauriHttpRule } from '../fixtures/tauri-runtime';
import { FakeAppStore, playListing, playShot } from '../helpers/appStore';
import { TEST_ACCOUNT_RULES, TEST_APP, connectTestAccount, gateOf, growthMeta, openGrowth, putGrowthRows, section } from '../helpers/growth';

// Charts, featuring readiness, conversion per product page and the ratings
// goal. Apple's chart feed answers any web page, so Charts is tried in the web
// build, where the page's own fetch reaches the routes below. Google Play's
// charts and App Store Connect are reached through the desktop shell, where
// the Tauri harness answers from `tauriConfig.http`.

const YOU = 6797975644;
const KING = 993090598;
const CARROM = 1109608830;
const NEWCOMER = 6450000001;
const GONE = 6450000002;

const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');

const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

interface FeedApp {
  id: number;
  name: string;
}

/** An answer of Apple's chart feed, with the fields Growth reads, as the feed sent them on 2026-12-04. */
function feed(apps: FeedApp[]): string {
  return JSON.stringify({
    feed: {
      title: { label: 'iTunes Store: Top Free Applications in Board' },
      entry: apps.map((app) => ({
        'im:name': { label: app.name },
        'im:image': [{ label: `https://is1-ssl.mzstatic.com/image/thumb/e2e/icon-${app.id}/100x100bb.png`, attributes: { height: '100' } }],
        'im:price': { label: 'Get', attributes: { amount: '0.00', currency: 'USD' } },
        id: { label: `https://apps.apple.com/us/app/id${app.id}`, attributes: { 'im:id': String(app.id) } },
        'im:artist': { label: 'E2E Games' },
        category: { attributes: { 'im:id': '6014', label: 'Games' } },
      })),
    },
  });
}

/** One app in a stored capture, as chartWatch.ts keeps it. */
const kept = (app: FeedApp) => ({ id: String(app.id), name: app.name, developer: 'E2E Games', iconUrl: null, priceLabel: 'Free', rating: null, genre: 'Games' });

const you = { id: YOU, name: 'Ludo Wala: 3D & Action' };
const king = { id: KING, name: 'Ludo King' };
const carrom = { id: CARROM, name: 'Carrom Pool' };
const newcomer = { id: NEWCOMER, name: 'Ludo Blitz' };
const gone = { id: GONE, name: 'Snakes and Ladders' };

/** Apple's lookup: the user's app is a free board game, the others are games too. */
function lookupAnswer(url: string): string {
  const ids = (new URL(url).searchParams.get('id') ?? '').split(',');
  const rows = ids.map((id) => ({
    kind: 'software',
    wrapperType: 'software',
    trackId: Number(id),
    trackName: id === String(YOU) ? you.name : id === String(KING) ? king.name : 'An app',
    artistName: 'E2E Games',
    primaryGenreId: 6014,
    primaryGenreName: 'Games',
    genreIds: ['6014', '7004'],
    price: 0,
    formattedPrice: 'Free',
    version: '1.0',
    currentVersionReleaseDate: '2026-11-01T08:00:00Z',
    averageUserRating: 4.5,
    userRatingCount: 1200,
    screenshotUrls: [],
    ipadScreenshotUrls: [],
  }));
  return JSON.stringify({ resultCount: rows.length, results: rows });
}

/** Apple, as the web build's fetch reaches it: pictures, the lookup, and the chart feed for each chart. */
async function routeApple(page: Page, charts: (url: string) => { status?: number; body: string }) {
  await page.route(/^https:\/\/(is\d-ssl\.mzstatic\.com|play-lh\.googleusercontent\.com)\//, (route) =>
    route.fulfill({ status: 200, contentType: 'image/png', headers: { 'access-control-allow-origin': '*' }, body: PIXEL })
  );
  await page.route(/^https:\/\/itunes\.apple\.com\//, (route) => {
    const url = route.request().url();
    if (/\/rss\/top(free|paid|grossing)applications\//.test(url)) {
      const answer = charts(url);
      return route.fulfill({ status: answer.status ?? 200, contentType: 'text/javascript', headers: { 'access-control-allow-origin': '*' }, body: answer.body });
    }
    if (/\/lookup\?/.test(url)) return route.fulfill({ status: 200, contentType: 'text/javascript', headers: { 'access-control-allow-origin': '*' }, body: lookupAnswer(url) });
    return route.fulfill({ status: 200, contentType: 'text/javascript', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ resultCount: 0, results: [] }) });
  });
}

/** The user's app named on Competitors, with Ludo King followed, as the web build keeps them with no Growth app. */
function namedApp() {
  const now = Date.now();
  return {
    key: 'rivals:list:',
    value: {
      owner: '',
      rivals: [{ id: String(KING), name: king.name, developer: 'Gametion', iconUrl: null, addedAt: now }],
      countries: ['US'],
      yourApp: { id: String(YOU), name: you.name, developer: 'E2E Games', iconUrl: null, addedAt: now },
    },
  };
}

async function openCharts(page: Page) {
  const view = await openGrowth(page);
  await section(view, 'Charts').click();
  return view.getByTestId('growth-charts');
}

test.describe('growth charts on the web', () => {
  test.skip(({ isDesktop }) => isDesktop, "Apple's chart feed is reached by the page's fetch in the web build");

  test("Charts opens on your app's own chart, shows the moves since the day before, and keeps a chart you follow", async ({ app, page }) => {
    const board = 'appstore|US|7004|free';
    await routeApple(page, (url) =>
      /genre=7004/.test(url) && /topfreeapplications/.test(url) ? { body: feed([king, you, carrom, newcomer]) } : { body: feed([carrom, king]) }
    );
    await app.startBlankProject();
    await putGrowthRows(page, {
      meta: [
        namedApp(),
        // Yesterday's capture of the board games chart.
        { key: `charts:latest:${board}`, value: { key: board, at: Date.now() - 26 * 3_600_000, date: day(-1), entries: [you, king, carrom, gone].map(kept) } },
      ],
    });

    const charts = await openCharts(page);
    await expect(charts.getByRole('heading', { name: 'Top free board games in United States' })).toBeVisible();
    const list = charts.getByTestId('growth-chart-list');
    await expect(list.locator('[data-chart-app]')).toHaveCount(4);
    await expect(list.locator('[data-chart-app]').first()).toHaveAttribute('data-chart-app', String(KING));

    // Moves since yesterday: Ludo King up one, the user's app down one, Carrom the same, one new, one out.
    const row = (id: number) => list.locator(`[data-chart-app="${id}"]`);
    await expect(row(KING).getByTitle('Up 1')).toBeVisible();
    await expect(row(YOU).getByTitle('Down 1')).toBeVisible();
    await expect(row(CARROM).getByTitle('Same place')).toBeVisible();
    await expect(row(NEWCOMER)).toContainText('New');
    await expect(row(YOU)).toContainText('Your app');
    await expect(row(KING)).toContainText('Following');
    await expect(charts.getByTestId('growth-chart-counts')).toHaveText('1 up, 1 down, 1 new, 1 out');
    await expect(charts.getByText(/^1 app dropped out since /)).toBeVisible();

    // Your app's place, and its own charts worked out from Apple's lookup.
    const yours = charts.getByTestId('growth-chart-your-app');
    await expect(yours.getByTestId('growth-chart-your-rank')).toHaveText('#2');
    await expect(yours).toContainText('Top free board games');
    await expect(yours).toContainText('Top grossing games');
    const ranks = await growthMeta<Record<string, Array<{ date: string; rank: number | null }>>>(page, `charts:ranks:${YOU}`);
    expect(ranks?.[board]?.at(-1)).toMatchObject({ date: day(0), rank: 2 });

    // Following keeps the chart for the daily check, and a reload shows it again.
    await charts.getByRole('button', { name: 'Follow this chart' }).click();
    await expect(charts.getByRole('button', { name: 'Following', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(charts.getByTestId('growth-chart-follows')).toContainText('Top free board games in United States, App Store');
    expect((await growthMeta<Array<{ key: string }>>(page, 'charts:follows'))?.map((entry) => entry.key)).toEqual([board]);

    // Google Play charts need the desktop app, which the web build says rather than showing nothing.
    await charts.getByRole('group', { name: 'Store' }).getByRole('button', { name: 'Google Play' }).click();
    await expect(charts.getByText('Google Play charts need the desktop app').first()).toBeVisible();
    await expect(gateOf(charts.getByRole('button', { name: 'Check now' }))).toHaveAttribute('data-gated-reason', 'Google Play charts need the desktop app');
    await expect(charts.getByTestId('growth-chart-other-store')).toHaveText("Your app is on the App Store, so this Google Play chart can't list it.");
  });

  test("a chart Growth can't read says so, and Try again loads it once Apple sends it", async ({ app, page }) => {
    let broken = true;
    await routeApple(page, () => (broken ? { body: JSON.stringify({ oops: true }) } : { body: feed([carrom, king]) }));
    await app.startBlankProject();
    const charts = await openCharts(page);
    const alert = charts.getByRole('alert');
    await expect(alert).toContainText("This chart didn't load");
    await expect(alert).toContainText("The App Store sent this chart in a form Growth can't read yet");
    broken = false;
    await alert.getByRole('button', { name: 'Try again' }).click();
    await expect(charts.getByTestId('growth-chart-list').locator('[data-chart-app]')).toHaveCount(2);
    // No app of the user's here, and the screen says where to name one.
    await expect(charts.getByText('Name your app on Competitors to see where it ranks in its charts.')).toBeVisible();
  });
});

const PLAY_CHART = fs.readFileSync(path.join(process.cwd(), 'tests', 'unit', 'fixtures', 'charts', 'play-top-free-board-us.txt'), 'utf8');
const PLAY_CHART_RULE: TauriHttpRule = {
  match: '^POST https://play\\.google\\.com/_/PlayStoreUi/data/batchexecute\\?rpcids=vyAe2',
  body: PLAY_CHART,
  headers: { 'content-type': 'application/json; charset=utf-8' },
};

/** A Google Play app connected with a key of its own, refreshed a moment ago so no refresh runs. */
async function connectPlayApp(page: Page, packageName: string) {
  const serviceAccountJson = JSON.stringify({
    type: 'service_account',
    project_id: 'pebble-play',
    client_email: 'growth@pebble-play.iam.gserviceaccount.com',
    private_key: generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    token_uri: 'https://oauth2.googleapis.com/token',
  });
  await page.evaluate(
    ({ serviceAccountJson, packageName }) => {
      localStorage.setItem('open-screenshot-generator.store-credentials', JSON.stringify({ playstore: { serviceAccountJson, packageName } }));
    },
    { serviceAccountJson, packageName }
  );
  await putGrowthRows(page, { meta: [{ key: `sync:last:play:${packageName}`, value: Date.now() }] });
}

/** The Google Play chart requests the app sent, each as [list, chart, category]: [2, 'topselling_free', 'GAME_BOARD']. */
async function playChartsAsked(page: Page): Promise<unknown[]> {
  const sent = await page.evaluate(() =>
    ((window as unknown as { __E2E_TAURI__: { httpRequests: Array<{ url: string; body: string | null }> } }).__E2E_TAURI__.httpRequests).filter((request) => request.url.includes('rpcids=vyAe2'))
  );
  return sent.map((request) => JSON.parse(JSON.parse(new URLSearchParams(request.body ?? '').get('f.req') ?? 'null')[0][0][1])[0][2]);
}

test.describe('growth charts in the desktop app', () => {
  test.skip(({ isDesktop }) => !isDesktop, 'Google Play charts are read through the desktop shell only');
  test.use({ tauriConfig: { http: [PLAY_CHART_RULE] } });

  test("a Google Play app's own charts come from the category id on its page, in any language", async ({ app, page }) => {
    const packageName = 'com.example.pebble';
    const store = new FakeAppStore(page, true, [PLAY_CHART_RULE]);
    await store.install();
    // The list's first country is Germany, where the page calls the category "Brettspiele".
    await store.showOnPlay('DE', [playListing({ packageName, name: 'Pebble Board', genre: { name: 'Brettspiele', id: 'GAME_BOARD' }, screenshots: [playShot('pebble-1')] })]);
    await connectPlayApp(page, packageName);
    await putGrowthRows(page, { meta: [{ key: `keywords:list:play:${packageName}`, value: { owner: `play:${packageName}`, keywords: [], countries: ['DE'] } }] });
    await app.goto();
    await app.dismissStartDialog();
    await store.install();

    const charts = await openCharts(page);
    await expect(charts.getByRole('button', { name: /^Top free board games in Germany/ })).toBeVisible({ timeout: 30_000 });
    await expect(charts).not.toContainText("Growth doesn't know your app's Google Play category yet");
  });

  test("a Google Play app's own charts come from its page when nothing is on Competitors yet", async ({ app, page }) => {
    const packageName = 'com.example.pebble';
    const store = new FakeAppStore(page, true, [PLAY_CHART_RULE]);
    await store.install();
    // The page names its category: Board, GAME_BOARD.
    // A Google Play page always has screenshots; Growth reads a page without them as one it can't read.
    await store.showOnPlay('US', [playListing({ packageName, name: 'Pebble Board', screenshots: [playShot('pebble-1')] })]);
    const serviceAccountJson = JSON.stringify({
      type: 'service_account',
      project_id: 'pebble-play',
      client_email: 'growth@pebble-play.iam.gserviceaccount.com',
      private_key: generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
      token_uri: 'https://oauth2.googleapis.com/token',
    });
    await page.evaluate(
      ({ serviceAccountJson, packageName }) => {
        localStorage.setItem('open-screenshot-generator.store-credentials', JSON.stringify({ playstore: { serviceAccountJson, packageName } }));
      },
      { serviceAccountJson, packageName }
    );
    // Refreshed a moment ago, so no refresh runs: no Competitors snapshot, no stars from the page.
    await putGrowthRows(page, { meta: [{ key: `sync:last:play:${packageName}`, value: Date.now() }] });
    await app.goto();
    await app.dismissStartDialog();
    await store.install();

    const charts = await openCharts(page);
    await expect(charts.getByRole('button', { name: /^Top free board games in United States/ })).toBeVisible({ timeout: 30_000 });
    await expect(charts).not.toContainText("Growth doesn't know your app's Google Play category yet");
    const asked = await page.evaluate(() =>
      ((window as unknown as { __E2E_TAURI__: { httpRequests: Array<{ url: string }> } }).__E2E_TAURI__.httpRequests).map((request) => request.url)
    );
    expect(asked.some((url) => url.startsWith(`https://play.google.com/store/apps/details?id=${packageName}&`) && url.endsWith('&gl=US'))).toBe(true);
  });

  test("a Google Play chart comes from Google Play's own request, in its order", async ({ app, page }) => {
    await page.route(/^https:\/\/(is\d-ssl\.mzstatic\.com|play-lh\.googleusercontent\.com)\//, (route) =>
      route.fulfill({ status: 200, contentType: 'image/png', headers: { 'access-control-allow-origin': '*' }, body: PIXEL })
    );
    await app.startBlankProject();
    const charts = await openCharts(page);
    await charts.getByRole('group', { name: 'Store' }).getByRole('button', { name: 'Google Play' }).click();
    const list = charts.getByTestId('growth-chart-list');
    await expect(list.locator('[data-chart-app]')).toHaveCount(3);
    await expect(list.locator('[data-chart-app]').nth(0)).toContainText('Vita Mahjong');
    await expect(list.locator('[data-chart-app]').nth(2)).toHaveAttribute('data-chart-app', 'play:com.chess');
    const sent = await page.evaluate(() =>
      ((window as unknown as { __E2E_TAURI__: { httpRequests: Array<{ method: string; url: string; body: string | null }> } }).__E2E_TAURI__.httpRequests).filter(
        (request) => request.url.includes('rpcids=vyAe2')
      )
    );
    expect(sent.length).toBeGreaterThan(0);
    const freq = JSON.parse(new URLSearchParams(sent[sent.length - 1].body ?? '').get('f.req') ?? 'null');
    expect(JSON.parse(freq[0][0][1])[0][2]).toEqual([2, 'topselling_free', 'APPLICATION']);
  });
});

test.describe('growth charts in the desktop app, when Google Play does not answer', () => {
  test.skip(({ isDesktop }) => !isDesktop, 'Google Play charts are read through the desktop shell only');
  test.use({ tauriConfig: { http: [{ ...PLAY_CHART_RULE, status: 500, body: 'Server error' }] } });

  test('a capture of 100 from before Google Play charts went to 200 is asked for again, and says top 100 while it is shown', async ({ app, page }) => {
    const packageName = 'com.example.pebble';
    const key = 'playstore|US|GAME_BOARD|free';
    await connectPlayApp(page, packageName);
    const at = Date.now() - 60_000;
    const entry = (id: string, name: string) => ({ id, name, developer: '', iconUrl: null, priceLabel: 'Free', rating: null, genre: 'Board' });
    await putGrowthRows(page, {
      meta: [
        { key: `charts:own:play:${packageName}`, value: { appId: `play:${packageName}`, store: 'playstore', country: 'US', charts: [key], at: Date.now() } },
        // A minute old, from before captures said how many apps they asked for: 100.
        { key: `charts:latest:${key}`, value: { key, at, date: new Date(at).toISOString().slice(0, 10), entries: [entry('play:com.ludo.king', 'Ludo King'), entry('play:com.chess', 'Chess')] } },
      ],
    });
    await app.goto();
    await app.dismissStartDialog();

    const charts = await openCharts(page);
    await expect(charts.getByRole('button', { name: /^Top free board games in United States/ })).toBeVisible({ timeout: 30_000 });
    // Asked again although it is under an hour old: it holds 100 of the 200 the chart has now.
    await expect.poll(() => playChartsAsked(page), { timeout: 30_000 }).toContainEqual([2, 'topselling_free', 'GAME_BOARD']);
    // Google Play didn't answer, so the old capture stays, and says how far it went.
    await expect(charts.getByTestId('growth-chart-your-rank')).toHaveText('Not in the top 100');
  });
});

// --- App Store Connect, for the cards of a connected account ---------------------------------

const ASC = 'https://api\\.appstoreconnect\\.apple\\.com';
const asc = (match: string, body: unknown): TauriHttpRule => ({ match: `^GET ${ASC}${match}`, body: JSON.stringify(body) });

function featuringRules(): TauriHttpRule[] {
  const at = (offset: number) => `${day(offset)}T09:00:00Z`;
  return [
    asc('/v1/nominations\\?filter(\\[|%5B)state(\\]|%5D)=SUBMITTED', {
      data: [{ id: 'nom-1', type: 'nominations', attributes: { name: 'Spring update', type: 'APP_ENHANCEMENTS', submittedDate: at(-5), publishStartDate: at(30), publishEndDate: at(40) } }],
      links: {},
    }),
    asc('/v1/nominations\\?filter(\\[|%5B)state(\\]|%5D)=DRAFT', { data: [], links: {} }),
    asc(`/v1/apps/${TEST_APP.id}/appEvents`, {
      data: [{ id: 'event-1', type: 'appEvents', attributes: { referenceName: 'Streak week', eventState: 'PUBLISHED', badge: 'CHALLENGE', territorySchedules: [{ territories: ['USA'], eventStart: at(-2), eventEnd: at(10), publishStart: at(-4) }] } }],
      links: {},
    }),
    asc(`/v1/apps/${TEST_APP.id}/appStoreVersions`, {
      data: [{ id: 'version-24', type: 'appStoreVersions', attributes: { versionString: '2.4', appStoreState: 'READY_FOR_SALE', platform: 'IOS', createdDate: at(-30) } }],
      links: {},
    }),
    asc('/v1/appStoreVersions/version-24/appStoreVersionLocalizations', {
      data: [
        { id: 'loc-en', type: 'appStoreVersionLocalizations', attributes: { locale: 'en-US', promotionalText: 'Weekly goals are here' } },
        { id: 'loc-de', type: 'appStoreVersionLocalizations', attributes: { locale: 'de-DE', promotionalText: '' } },
      ],
      links: {},
    }),
    // The live version's screenshots: the sample store page is version 2.5, still being prepared, with 6.
    asc('/v1/appStoreVersionLocalizations/loc-en/appScreenshotSets', {
      data: [{ id: 'shots-1', type: 'appScreenshotSets', attributes: { screenshotDisplayType: 'APP_IPHONE_67' }, relationships: { appScreenshots: { meta: { paging: { total: 4 } } } } }],
      links: {},
    }),
    asc('/v1/appStoreVersionLocalizations/loc-en/appPreviewSets', {
      data: [{ id: 'set-1', type: 'appPreviewSets', attributes: { previewType: 'IPHONE_67' }, relationships: { appPreviews: { meta: { paging: { total: 2 } } } } }],
      links: {},
    }),
  ];
}

/**
 * Two pages a day for 70 days: the default one converts at 10%, "Holiday" at
 * 16%. At the default scale the split holds 29,400 page views in the card's
 * 28 days, about two thirds of the sample app's Standard ones (42,981 on
 * 2026-12-05); at scale 1 it holds 4,200, the thin split a small app gets.
 */
function pageDays(scale = 7) {
  const days: Record<string, Record<string, { views: number; gets: number }>> = {};
  for (let offset = -70; offset <= 0; offset += 1) {
    days[day(offset)] = { 'default product page': { views: 100 * scale, gets: 10 * scale }, Holiday: { views: 50 * scale, gets: 8 * scale } };
  }
  return { key: `pages:days:${TEST_APP.id}`, value: { appId: TEST_APP.id, days } };
}

test.describe('growth measuring on a connected account', () => {
  test.skip(({ isDesktop }) => !isDesktop, 'App Store Connect is reached through the desktop shell only');
  test.use({ tauriConfig: { http: [...TEST_ACCOUNT_RULES, ...featuringRules()] } });

  test.beforeEach(async ({ app, page }) => {
    await connectTestAccount(page);
    await putGrowthRows(page, { meta: [pageDays()] });
    await app.goto();
    await app.startBlankProject();
  });

  test('the Store page checks featuring readiness, asking for nominations one state at a time and writing nothing', async ({ page }) => {
    const view = await openGrowth(page);
    await section(view, 'Store page').click();
    const card = view.getByTestId('growth-featuring');
    await expect(card.locator('[data-readiness]')).toHaveCount(8);
    await expect(card.locator('[data-readiness="nominations"]')).toHaveAttribute('data-readiness-state', 'pass');
    await expect(card.locator('[data-readiness="nominations"]')).toContainText('Submitted: "Spring update", app update for');
    await expect(card.locator('[data-readiness="events"]')).toHaveAttribute('data-readiness-state', 'pass');
    await expect(card.locator('[data-readiness="events"]')).toContainText('1 event on your page now: "Streak week"');
    await expect(card.locator('[data-readiness="promo"]')).toHaveAttribute('data-readiness-state', 'work');
    await expect(card.locator('[data-readiness="promo"]')).toContainText('1 of 2 languages has none: German');
    // Version 2.4 is live with English and German; version 2.5 is still being prepared.
    await expect(card.locator('[data-readiness="screenshots"]')).toContainText('4 in English. Version 2.5 has 6 when it comes out');
    await expect(card.locator('[data-readiness="languages"]')).toContainText('Your page is in 2 languages: English, German. Growth counts 5 or more as a pass. Version 2.5 adds');
    await expect(card.locator('[data-readiness="previews"]')).toContainText('2 videos in English');

    const requests = await page.evaluate(() =>
      ((window as unknown as { __E2E_TAURI__: { httpRequests: Array<{ method: string; url: string }> } }).__E2E_TAURI__.httpRequests).map((request) => `${request.method} ${request.url}`)
    );
    const nominations = requests.filter((request) => request.includes('/v1/nominations'));
    expect(nominations.map((request) => decodeURIComponent(request).match(/filter\[state\]=([A-Z,]+)/)?.[1])).toEqual(['SUBMITTED', 'DRAFT']);
    expect(requests.filter((request) => !request.startsWith('GET '))).toEqual([]);
  });

  test('the Overview compares each custom product page with the default one', async ({ page }) => {
    const view = await openGrowth(page);
    await section(view, 'Overview').click();
    const card = view.getByTestId('growth-product-pages');
    await expect(card.locator('[data-product-page]')).toHaveCount(2);
    const base = card.locator('[data-product-page="default"]');
    await expect(base).toContainText('Default product page');
    // 19,600 page views and 1,960 Get taps; Growth writes counts from 10,000 up in thousands.
    await expect(base).toContainText('19.6K1,960');
    await expect(base).toContainText('10.0%');
    await expect(base).toContainText('Baseline');
    await expect(card.getByRole('columnheader', { name: 'Get tap rate', exact: true })).toHaveAttribute('title', "Get taps out of page views, not App Store Connect's conversion rate");
    const holiday = card.locator('[data-product-page="Holiday"]');
    await expect(holiday).toContainText('9,8001,568');
    await expect(holiday).toContainText('16.0%');
    await expect(holiday).toContainText('+60%');
    await expect(card.getByTestId('growth-product-pages-thin')).toHaveCount(0);
  });

  test("the Overview says when Apple's split by page has too few page views to compare pages", async ({ page }) => {
    await putGrowthRows(page, { meta: [pageDays(1)] });
    const view = await openGrowth(page);
    await section(view, 'Overview').click();
    const card = view.getByTestId('growth-product-pages');
    const thin = card.getByTestId('growth-product-pages-thin');
    await expect(thin).toContainText(/^Apple's split by page has 4,200 of your [\d.,]+K? page views in these days, too few to compare your pages\. Apple leaves small numbers out/);
    // The sample app's Standard page views, which Growth writes in thousands from 10,000 up.
    const written = (await thin.textContent())?.match(/of your ([\d.,]+)(K?) page views/);
    const standard = Number(written?.[1].replace(/,/g, '')) * (written?.[2] === 'K' ? 1_000 : 1);
    expect(standard).toBeGreaterThan(2 * 4_200);
    await expect(card.locator('[data-product-page]')).toHaveCount(0);
  });

  test("the Overview says so when Apple's split by page names no page at all", async ({ page }) => {
    // Every day covered, with no row for any page: what a small app's Detailed files can hold.
    const days = Object.fromEntries(Array.from({ length: 71 }, (_, index) => [day(index - 70), {}]));
    await putGrowthRows(page, { meta: [{ key: `pages:days:${TEST_APP.id}`, value: { appId: TEST_APP.id, days } }] });
    const view = await openGrowth(page);
    await section(view, 'Overview').click();
    const card = view.getByTestId('growth-product-pages');
    await expect(card.getByTestId('growth-product-pages-thin')).toContainText(/^Apple's split by page has 0 of your [\d.,]+K? page views in these days, too few to compare your pages\./);
    await expect(card.locator('[data-product-page]')).toHaveCount(0);
  });

  test('the ratings goal counts the five-star ratings it takes, and says when the target is reached', async ({ page }) => {
    const view = await openGrowth(page);
    await section(view, 'Ratings').click();
    const card = view.getByTestId('growth-ratings-goal');
    await expect(card.getByTestId('growth-ratings-goal-result')).toContainText(/five-star rating/);
    await card.getByLabel('Show this average').fill('1');
    await expect(card.getByTestId('growth-ratings-goal-result')).toContainText('already, which is 1.0 or more');
    await card.getByLabel('Show this average').fill('5');
    await expect(card.getByTestId('growth-ratings-goal-result')).toContainText(/five-star ratings/);
  });

  test('an app with no ratings yet needs its first five-star rating, not another refresh', async ({ app, page }) => {
    // What a sync leaves for an app with no ratings: Apple answers each
    // country with 0 from 0, which the ratings history keeps, and the
    // ratings table gets no row.
    await page.evaluate(async () => {
      const open = indexedDB.open('OpenScreenshotGeneratorGrowth');
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        open.onsuccess = () => resolve(open.result);
        open.onerror = () => reject(open.error);
      });
      const tx = db.transaction('ratings', 'readwrite');
      tx.objectStore('ratings').clear();
      await new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      db.close();
    });
    const none = { average: 0, count: 0, at: Date.now() };
    await putGrowthRows(page, { ratingDays: [{ key: `${TEST_APP.id}|${day(-1)}`, appId: TEST_APP.id, date: day(-1), territories: { US: none, GB: none } }] });
    await app.goto();
    await app.startBlankProject();

    const view = await openGrowth(page);
    await section(view, 'Ratings').click();
    const card = view.getByTestId('growth-ratings-goal');
    await expect(card.getByTestId('growth-ratings-goal-result')).toHaveText('1 five-star rating');
    await expect(card).toContainText('Your app has no ratings yet, so the first five-star rating makes 5.0.');
    await expect(card).not.toContainText('Refresh to load your ratings first');
  });
});
