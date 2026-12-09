import { test, expect, type Page } from '../fixtures/test';
import { FakeAppStore, shotUrl, storeRow, type AppStoreWebPage, type StoreRow } from '../helpers/appStore';
import { growthMeta, openGrowth, putGrowthRows, section } from '../helpers/growth';

// Competitors' second look at each App Store app, through the App Store's web
// page (src/lib/growth/appStorePage.ts, rivalPages.ts): the subtitle, the
// Editors' Choice badge, the chart place, the stories, the in-app events and
// where the user's app shows under You Might Also Like, and the caption text
// the desktop app reads on the screenshots (captions.ts, ocr.rs). Both need
// the desktop app: apps.apple.com sends no CORS header, and only a Mac has
// the text recognition. FakeAppStore serves the pages to the Tauri harness,
// and the harness answers the text recognition from `responses`.

const YOUR_ID = 6797975644;
const KING_ID = 993090598;
const STAR_ID = 1198143062;

const you = (overrides: Partial<StoreRow> = {}) =>
  storeRow({ trackId: YOUR_ID, trackName: 'Ludo Wala: 3D & Action', artistName: 'Idrees Khan', screenshotUrls: [1, 2, 3].map((n) => shotUrl(`you-${n}`)), ...overrides });
const king = (overrides: Partial<StoreRow> = {}) =>
  storeRow({
    trackId: KING_ID,
    trackName: 'Ludo King',
    artistName: 'Gametion',
    version: '10.7.424',
    currentVersionReleaseDate: '2026-11-04T04:31:17Z',
    screenshotUrls: [1, 2, 3].map((n) => shotUrl(`king-${n}`)),
    ...overrides,
  });

const yourPage: AppStoreWebPage = { id: YOUR_ID, name: 'Ludo Wala: 3D & Action', subtitle: 'Ludo with friends', recommends: [] };
const kingPage = (overrides: Partial<AppStoreWebPage> = {}): AppStoreWebPage => ({
  id: KING_ID,
  name: 'Ludo King',
  subtitle: 'Recall your childhood!',
  editorsChoice: true,
  chart: { category: 'Family', position: 18 },
  stories: [{ id: '1489151401', heading: 'GAMES WE LOVE', title: 'Ludo King' }],
  recommends: [
    { id: STAR_ID, name: 'Ludo STAR', subtitle: 'Play Ludo & Make New Friends' },
    { id: YOUR_ID, name: 'Ludo Wala: 3D & Action' },
    { id: 1534980678, name: 'Ludo Classic' },
  ],
  ...overrides,
});

/** A list with no Growth app, following Ludo King in the United States, last checked long enough ago to be due. */
async function followedList(page: Page) {
  await putGrowthRows(page, {
    meta: [
      {
        key: 'rivals:list:',
        value: {
          owner: '',
          rivals: [{ id: String(KING_ID), name: 'Ludo King', developer: 'Gametion', iconUrl: null, addedAt: 1 }],
          countries: ['US'],
          yourApp: { id: String(YOUR_ID), name: 'Ludo Wala: 3D & Action', developer: 'Idrees Khan', iconUrl: null, addedAt: 1 },
          checkedAt: Date.now() - 13 * 3_600_000,
        },
      },
    ],
  });
}

async function openCompetitors(page: Page) {
  const view = await openGrowth(page);
  await section(view, 'Competitors').click();
  return page.getByTestId('growth-competitors');
}

function kingRow(page: Page) {
  return page.getByTestId('growth-competitor-compare').getByTestId('growth-competitor-row').filter({ hasText: 'Ludo King' });
}

/** Ludo King's page as read in the United States is due again, as it is a day later. */
async function pageDueAgain(page: Page) {
  const record = await growthMeta<{ askedAt: Record<string, number> }>(page, `rivals:page:${KING_ID}`);
  expect(record).toBeTruthy();
  await putGrowthRows(page, { meta: [{ key: `rivals:page:${KING_ID}`, value: { ...record, askedAt: { US: Date.now() - 25 * 3_600_000 } } }] });
}

test.describe('growth competitor pages', () => {
  test('the desktop app reads each App Store page: the subtitle, the badges, You Might Also Like, and a new subtitle and event as changes', async ({ app, page, isDesktop }) => {
    test.skip(!isDesktop, 'App Store web pages send no CORS header: the desktop app reads them');
    const store = new FakeAppStore(page, isDesktop);
    await store.install();
    await store.sell('us', [you(), king()]);
    await store.showWebPages('us', [yourPage, kingPage()]);
    await app.startBlankProject();
    await followedList(page);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await app.waitForBoot();
    await store.install();

    // Opening the screen checks the list, which is due: the lookup, then the pages.
    const screen = await openCompetitors(page);
    await expect(kingRow(page).getByTestId('growth-competitor-subtitle')).toHaveText('Recall your childhood!', { timeout: 60_000 });
    const badges = kingRow(page).getByTestId('growth-competitor-badges');
    await expect(badges).toContainText("Editors' Choice");
    await expect(badges).toContainText('#18 in Family');
    await expect(badges).toContainText('In 1 App Store story');
    const yours = page.getByTestId('growth-competitor-compare').getByTestId('growth-competitor-row').filter({ hasText: 'You' }).first();
    await expect(yours.getByTestId('growth-competitor-subtitle')).toHaveText('Ludo with friends');
    // Each page once, in the list's first country, by the app's id.
    const asked = (await store.webPageRequests()).map((url) => url.pathname).sort();
    expect(asked).toEqual([`/us/app/id${KING_ID}`, `/us/app/id${YOUR_ID}`].sort());

    // Ludo King's page lists the user's app second of three.
    const recommends = screen.getByTestId('growth-competitor-recommends');
    await expect(recommends.getByTestId('growth-recommends-summary')).toHaveText('On 1 of 1 page read');
    await expect(recommends.locator('[data-app-name="Ludo King"]')).toContainText('Place 2 of 3');
    // The first reading of a page is what later ones compare with: no change yet.
    await expect(screen.getByText('Ludo King changed its subtitle', { exact: false })).toHaveCount(0);

    // A day later the page has a new subtitle and an event, and no longer lists the user's app.
    await store.showWebPages('us', [
      yourPage,
      kingPage({
        subtitle: 'Play Ludo with friends',
        events: [{ id: 'e1', title: 'Winter Cup', subtitle: 'Play for the trophy', kind: 'CHALLENGE' }],
        recommends: [{ id: STAR_ID, name: 'Ludo STAR' }],
      }),
    ]);
    await pageDueAgain(page);
    await screen.getByRole('button', { name: 'Check now' }).click();
    const changes = screen.getByTestId('growth-competitor-changes');
    await expect(changes).toContainText('Ludo King changed its subtitle to "Play Ludo with friends"', { timeout: 60_000 });
    await expect(changes).toContainText('Was "Recall your childhood!"');
    await expect(changes).toContainText('Ludo King started an in-app event: Winter Cup');
    await expect(changes).toContainText('CHALLENGE: Play for the trophy');
    await expect(kingRow(page).getByTestId('growth-competitor-subtitle')).toHaveText('Play Ludo with friends');
    await expect(kingRow(page).getByTestId('growth-competitor-badges')).toContainText('1 in-app event');
    await expect(recommends.locator('[data-app-name="Ludo King"]')).toContainText('Not listed');
    await expect(recommends.getByTestId('growth-recommends-summary')).toHaveText('On 0 of 1 page read');

    // The pages are kept with when each was read, and go with the app.
    const kept = await growthMeta<{ countries: Record<string, { subtitle: string } | null>; askedAt: Record<string, number> }>(page, `rivals:page:${KING_ID}`);
    expect(kept?.countries.US?.subtitle).toBe('Play Ludo with friends');
    await screen.getByRole('button', { name: 'Stop following Ludo King' }).click();
    await expect.poll(() => growthMeta(page, `rivals:page:${KING_ID}`)).toBeUndefined();
  });

  test('a refused App Store page is told, and the check still shows what Apple\'s lookup answered', async ({ app, page, isDesktop }) => {
    test.skip(!isDesktop, 'App Store web pages send no CORS header: the desktop app reads them');
    const store = new FakeAppStore(page, isDesktop);
    await store.install();
    await store.sell('us', [you(), king()]);
    await store.refuseWebPages();
    await app.startBlankProject();
    await followedList(page);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await app.waitForBoot();
    await store.install();

    const screen = await openCompetitors(page);
    await expect(screen.getByTestId('growth-competitors-trouble')).toContainText(
      'The App Store refused to show its web pages to Growth in the last check, so subtitles, in-app events and stories wait for the next check',
      { timeout: 60_000 }
    );
    // One refused page stops the pages for this check: Growth asks for that page
    // once more after its 403, and not for every other page.
    const asked = (await store.webPageRequests()).map((url) => url.href);
    expect(asked).toHaveLength(2);
    expect(asked[1]).toBe(asked[0]);
    await expect(kingRow(page)).toContainText('Version 10.7.424');
    await expect(kingRow(page).getByTestId('growth-competitor-subtitle')).toHaveCount(0);
    await expect(screen.getByTestId('growth-competitor-recommends').getByTestId('growth-recommends-summary')).toHaveText('No page read yet');
  });

  test("You Might Also Like shows only what was read in the list's first country", async ({ app, page, isDesktop }) => {
    test.skip(!isDesktop, 'App Store web pages send no CORS header: the desktop app reads them');
    await app.startBlankProject();
    const hourAgo = Date.now() - 3_600_000;
    await putGrowthRows(page, {
      meta: [
        {
          key: 'rivals:list:',
          value: {
            owner: '',
            rivals: [{ id: String(KING_ID), name: 'Ludo King', developer: 'Gametion', iconUrl: null, addedAt: 1 }],
            // Germany was put first after Ludo King's page was read in the United States.
            countries: ['DE', 'US'],
            yourApp: { id: String(YOUR_ID), name: 'Ludo Wala: 3D & Action', developer: 'Idrees Khan', iconUrl: null, addedAt: 1 },
            checkedAt: Date.now(),
          },
        },
        { key: `rivals:shelf:${YOUR_ID}`, value: { [String(KING_ID)]: { territory: 'US', readAt: hourAgo, place: 2, size: 3, firstSeen: hourAgo, lastSeen: hourAgo } } },
      ],
    });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await app.waitForBoot();

    const screen = await openCompetitors(page);
    const recommends = screen.getByTestId('growth-competitor-recommends');
    await expect(recommends).toContainText('in Germany');
    await expect(recommends.getByTestId('growth-recommends-summary')).toHaveText('No page read yet');
    await expect(recommends.locator('[data-app-name="Ludo King"]')).toContainText('Not read yet');
    await expect(recommends).not.toContainText('Place 2 of 3');
  });

  test.describe('with the text recognition of a Mac', () => {
    test.use({
      tauriConfig: {
        responses: {
          abs_ocr_available: true,
          abs_ocr_text: [
            { text: 'Play with', x: 0.2, y: 0.05, width: 0.6, height: 0.06, confidence: 1 },
            { text: 'friends', x: 0.3, y: 0.12, width: 0.4, height: 0.06, confidence: 1 },
            { text: 'Settings', x: 0.1, y: 0.5, width: 0.3, height: 0.015, confidence: 1 },
          ],
        },
      },
    });

    test('the caption text shows under each screenshot, and new screenshots with other words are a change of captions', async ({ app, page, isDesktop }) => {
      test.skip(!isDesktop, 'Only the desktop app on a Mac reads the text on a picture');
      const store = new FakeAppStore(page, isDesktop);
      await store.install();
      await store.sell('us', [you(), king()]);
      await store.showWebPages('us', [yourPage, kingPage()]);
      await app.startBlankProject();
      await followedList(page);
      await page.reload({ waitUntil: 'domcontentloaded' });
      await app.waitForBoot();
      await store.install();

      const screen = await openCompetitors(page);
      // The big lines are the caption; the small one is the app's own screen.
      const captions = kingRow(page).getByTestId('growth-shot-caption');
      await expect(captions).toHaveCount(3, { timeout: 60_000 });
      await expect(captions.first()).toHaveText('Play with friends');
      // Vision misreads fancy lettering with full confidence, so the screen says the words are read from the pictures.
      await expect(page.getByTestId('growth-competitor-compare')).toContainText(
        'Your Mac reads the words under each screenshot from the picture, and can misread fancy lettering'
      );
      const kept = await growthMeta<{ pictures: Record<string, { lines: string[] }>; sets: Record<string, { keys: string[] }> }>(page, `rivals:captions:${KING_ID}`);
      expect(Object.values(kept?.pictures ?? {}).map((record) => record.lines)).toEqual([
        ['Play with', 'friends'],
        ['Play with', 'friends'],
        ['Play with', 'friends'],
      ]);
      expect(kept?.sets.US?.keys).toHaveLength(3);

      // A new version with new screenshots, whose captions read otherwise.
      await store.sell('us', [you(), king({ version: '10.8.0', currentVersionReleaseDate: '2026-11-12T08:00:00Z', screenshotUrls: [1, 2, 3].map((n) => shotUrl(`king-new-${n}`)) })]);
      await page.evaluate(() => {
        (window as unknown as { __E2E_TAURI__: { config: { responses: Record<string, unknown> } } }).__E2E_TAURI__.config.responses.abs_ocr_text = [
          { text: 'Win the', x: 0.2, y: 0.05, width: 0.6, height: 0.06, confidence: 1 },
          { text: 'tournament', x: 0.2, y: 0.12, width: 0.6, height: 0.06, confidence: 1 },
        ];
      });
      await screen.getByRole('button', { name: 'Check now' }).click();
      const changes = screen.getByTestId('growth-competitor-changes');
      await expect(changes).toContainText('Ludo King changed the words on its screenshots', { timeout: 60_000 });
      await changes.getByText('Show the words before and after').click();
      const text = changes.getByTestId('growth-change-text');
      await expect(text).toContainText('Play with friends');
      await expect(text).toContainText('Win the tournament');
      await expect(kingRow(page).getByTestId('growth-shot-caption').first()).toHaveText('Win the tournament');
    });

    test('Stop while a screenshot is read keeps the words read on the screenshots before it', async ({ app, page, isDesktop }) => {
      test.skip(!isDesktop, 'Only the desktop app on a Mac reads the text on a picture');
      const store = new FakeAppStore(page, isDesktop);
      await store.install();
      await store.sell('us', [you(), king()]);
      await store.showWebPages('us', [yourPage, kingPage()]);
      await app.startBlankProject();
      await followedList(page);
      await page.reload({ waitUntil: 'domcontentloaded' });
      await app.waitForBoot();
      await store.install();
      // Ludo King's second screenshot waits when it is fetched to read its words.
      let asked = false;
      let letGo = () => {};
      const held = new Promise<void>((resolve) => (letGo = resolve));
      await page.route(/\/e2e\/king-2\.png\/1600x1600bb\.jpg$/, async (route) => {
        asked = true;
        await held;
        await route.fallback().catch(() => undefined);
      });

      const screen = await openCompetitors(page);
      await expect.poll(() => asked, { timeout: 60_000 }).toBe(true);
      await screen.getByTitle('Stop checking and keep what came back').click();
      await expect(screen.getByRole('button', { name: 'Check now', exact: true })).toBeVisible({ timeout: 10_000 });
      letGo();
      // The tenth audit's sweep: an app's words were saved once all its
      // screenshots were read, so a Stop lost the ones read before it.
      const kept = await growthMeta<{ pictures: Record<string, { lines: string[] }>; sets?: Record<string, unknown> }>(page, `rivals:captions:${KING_ID}`);
      expect(Object.keys(kept?.pictures ?? {})).toEqual([expect.stringContaining('king-1')]);
      expect(Object.values(kept?.pictures ?? {})[0]?.lines).toEqual(['Play with', 'friends']);
      // Not all of its screenshots are read, so the set is not compared yet.
      expect(kept?.sets?.US).toBeUndefined();
    });
  });

  test('the web build says the App Store pages and the caption text need the desktop app, and asks Apple for no page', async ({ app, page, isDesktop }) => {
    test.skip(isDesktop, 'The web build only');
    const store = new FakeAppStore(page, isDesktop);
    await store.install();
    await store.sell('us', [you(), king()]);
    const webPages: string[] = [];
    page.on('request', (request) => {
      if (request.url().startsWith('https://apps.apple.com/')) webPages.push(request.url());
    });
    await app.startBlankProject();
    await followedList(page);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await app.waitForBoot();
    await store.install();

    const screen = await openCompetitors(page);
    await expect(screen.getByTestId('growth-competitors-checked')).toContainText('Checked just now', { timeout: 60_000 });
    await expect(screen.getByTestId('growth-competitor-recommends')).toContainText("The desktop app reads this from the App Store's web pages");
    await expect(page.getByTestId('growth-competitor-compare')).toContainText('Reading the words on screenshots needs the desktop app on a Mac');
    await expect(kingRow(page).getByTestId('growth-competitor-subtitle')).toHaveCount(0);
    expect(webPages).toEqual([]);
  });
});
