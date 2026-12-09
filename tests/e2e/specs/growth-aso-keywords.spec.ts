import { generateKeyPairSync } from 'node:crypto';
import { test, expect, type Page } from '../fixtures/test';
import { FakeAppStore, shotUrl, storeRow, type StoreRow } from '../helpers/appStore';
import { growthMeta, openGrowth, openGrowthSection, putGrowthRows, section } from '../helpers/growth';

// Keywords' scores and its other parts (keywordScores.ts, keywordInspect.ts,
// the discovery screens): Growth's estimate of each keyword's popularity in
// the web build, where no store suggestions can be read, the difficulty of
// its first ten, what kind of search it is (and the user's own pick of it),
// the app's visibility across its keywords and its share of voice against a
// followed app, the look-up of a keyword before it is tracked, and the tabs
// for what Growth found, the gaps and the ranks after a change.

const YOUR_ID = 6797975644;
const KING_ID = 993090598;
const STAR_ID = 1198143062;

const you = (overrides: Partial<StoreRow> = {}) =>
  storeRow({ trackId: YOUR_ID, trackName: 'Ludo Wala: 3D & Action', artistName: 'Idrees Khan', userRatingCount: 1, averageUserRating: 5, screenshotUrls: [1, 2, 3].map((n) => shotUrl(`you-${n}`)), ...overrides });
const king = (overrides: Partial<StoreRow> = {}) =>
  storeRow({ trackId: KING_ID, trackName: 'Ludo King', artistName: 'Gametion', userRatingCount: 19090, averageUserRating: 3.73, screenshotUrls: [1, 2, 3].map((n) => shotUrl(`king-${n}`)), ...overrides });
const star = (overrides: Partial<StoreRow> = {}) =>
  storeRow({ trackId: STAR_ID, trackName: 'Ludo STAR', artistName: 'Gameberry Labs', userRatingCount: 105175, averageUserRating: 4.5, ...overrides });

/** Two keywords tracked in the United States for the app named on Competitors, with Ludo King followed. */
const LISTS = [
  {
    key: 'rivals:list:',
    value: {
      owner: '',
      rivals: [{ id: String(KING_ID), name: 'Ludo King', developer: 'Gametion', iconUrl: null, addedAt: 1 }],
      countries: ['US'],
      yourApp: { id: String(YOUR_ID), name: 'Ludo Wala: 3D & Action', developer: 'Idrees Khan', iconUrl: null, addedAt: 1 },
      checkedAt: Date.now(),
    },
  },
  {
    key: 'keywords:list:',
    value: {
      owner: '',
      keywords: [
        { term: 'ludo', addedAt: 1 },
        { term: 'ludo king', addedAt: 2 },
      ],
      countries: ['US'],
    },
  },
];

async function setUp(page: Page, isDesktop: boolean): Promise<FakeAppStore> {
  const store = new FakeAppStore(page, isDesktop);
  await store.install();
  await store.sell('us', [you(), king(), star()]);
  await store.searchLists('us', 'ludo', [king(), star(), you()]);
  // Ludo King is the one big app named after this search: another app's brand.
  await store.searchLists('us', 'ludo king', [king(), you()]);
  await store.searchLists('us', 'ludo star', [star(), king()]);
  await putGrowthRows(page, { meta: LISTS });
  return store;
}

function screen(page: Page) {
  return page.getByTestId('growth-keywords');
}

/**
 * Waits out the check that opening Keywords starts. What it finds makes the
 * summary taller and moves everything below it, so a click there while it
 * runs can land on the wrong spot.
 */
async function checked(page: Page) {
  await expect(screen(page).getByRole('status').filter({ hasText: /^Checked / })).toBeVisible({ timeout: 30_000 });
}

/**
 * Holds the growth database's first read (`get`) or save (`put`) of the meta
 * row `key` after the rank of `after` is saved (at once when `after` is
 * null), until `__heldRead.release()`. Dexie takes the answer to either in
 * the request's `onsuccess`, so that handler is called late.
 * `__heldRead.held` turns true once it is held.
 */
async function holdStored(page: Page, op: 'get' | 'put', key: string, after: string | null): Promise<void> {
  const install = ({ op, key, after }: { op: 'get' | 'put'; key: string; after: string | null }) => {
    const target = window as unknown as { __heldRead?: { armed: boolean; held: boolean; release(): void } };
    if (target.__heldRead) return;
    let open = () => {};
    const gate = new Promise<void>((resolve) => (open = resolve));
    const hold = { armed: after === null, held: false, release: () => open() };
    target.__heldRead = hold;
    const delay = (request: IDBRequest) => {
      hold.held = true;
      let handler: ((this: IDBRequest, event: Event) => unknown) | null = null;
      Object.defineProperty(request, 'onsuccess', { configurable: true, get: () => handler, set: (value) => (handler = value) });
      request.addEventListener('success', (event) => void gate.then(() => handler?.call(request, event)));
    };
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (this: IDBObjectStore, ...args: Parameters<IDBObjectStore['put']>) {
      const request = put.apply(this, args);
      const row = args[0] as { term?: string; key?: string } | undefined;
      if (this.name === 'keywordDays' && row?.term === after) hold.armed = true;
      else if (op === 'put' && this.name === 'meta' && row?.key === key && hold.armed && !hold.held) delay(request);
      return request;
    };
    const get = IDBObjectStore.prototype.get;
    IDBObjectStore.prototype.get = function (this: IDBObjectStore, query: IDBValidKey | IDBKeyRange) {
      const request = get.call(this, query);
      if (op === 'get' && this.name === 'meta' && query === key && hold.armed && !hold.held) delay(request);
      return request;
    };
  };
  await page.addInitScript(install, { op, key, after });
  await page.evaluate(install, { op, key, after });
}

/**
 * Holds the next read of a keywordDays row inside a readwrite transaction
 * (updateKeywordDays) until `__heldDay.release()`. The transaction stays open
 * meanwhile: small reads on it follow one another, and Dexie gets the row
 * inside the last of them, so the rest of the transaction runs in it as it
 * would have. `__heldDay.held` turns true once a read is held.
 */
async function holdDayRead(page: Page): Promise<void> {
  await page.evaluate(() => {
    type Hold = { armed: boolean; held: boolean; released: boolean; release(): void };
    const target = window as unknown as { __heldDay?: Hold; __dayReadsPatched?: boolean };
    const hold: Hold = { armed: true, held: false, released: false, release: () => void (hold.released = true) };
    target.__heldDay = hold;
    if (target.__dayReadsPatched) return;
    target.__dayReadsPatched = true;
    const get = IDBObjectStore.prototype.get;
    IDBObjectStore.prototype.get = function (this: IDBObjectStore, query: IDBValidKey | IDBKeyRange) {
      const request = get.call(this, query);
      const current = target.__heldDay;
      if (!current?.armed || this.name !== 'keywordDays' || this.transaction.mode !== 'readwrite') return request;
      current.armed = false;
      current.held = true;
      let handler: ((this: IDBRequest, event: Event) => unknown) | null = null;
      Object.defineProperty(request, 'onsuccess', { configurable: true, get: () => handler, set: (value) => (handler = value) });
      const store = this;
      request.addEventListener('success', (event) => {
        const spin = () => {
          if (current.released) return void handler?.call(request, event);
          store.count().onsuccess = spin;
        };
        spin();
      });
      return request;
    };
  });
}

/** Adds an app to the followed list in the database, as a follow made in another window does. */
async function followInDatabase(page: Page, rival: { id: number; name: string; developer: string }): Promise<void> {
  await page.evaluate((rival) => {
    const open = indexedDB.open('OpenScreenshotGeneratorGrowth');
    return new Promise<void>((resolve, reject) => {
      open.onsuccess = () => {
        const tx = open.result.transaction('meta', 'readwrite');
        const meta = tx.objectStore('meta');
        const get = meta.get('rivals:list:');
        get.onsuccess = () => {
          const list = get.result.value;
          meta.put({ ...get.result, value: { ...list, rivals: [...list.rivals, { id: String(rival.id), name: rival.name, developer: rival.developer, iconUrl: null, addedAt: 2 }] } });
        };
        tx.oncomplete = () => {
          open.result.close();
          resolve();
        };
        tx.onerror = () => reject(tx.error);
      };
      open.onerror = () => reject(open.error);
    });
  }, rival);
}

/** The keywords whose rows for today hold a rank for the app `id`, sorted. */
async function termsRankedFor(page: Page, id: number): Promise<string[]> {
  return page.evaluate(async (id) => {
    const open = indexedDB.open('OpenScreenshotGeneratorGrowth');
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    try {
      const request = db.transaction('keywordDays').objectStore('keywordDays').getAll();
      const rows = await new Promise<Array<{ term: string; rivals: Record<string, unknown> }>>((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      return rows.filter((row) => String(id) in (row.rivals ?? {})).map((row) => row.term).sort();
    } finally {
      db.close();
    }
  }, id);
}

/** The keywords with a rank saved, sorted. */
async function rankedTerms(page: Page): Promise<string[]> {
  return page.evaluate(async () => {
    const open = indexedDB.open('OpenScreenshotGeneratorGrowth');
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    try {
      const request = db.transaction('keywordDays').objectStore('keywordDays').getAll();
      const rows = await new Promise<Array<{ term: string }>>((resolve, reject) => {
        request.onsuccess = () => resolve(request.result as Array<{ term: string }>);
        request.onerror = () => reject(request.error);
      });
      return rows.map((row) => row.term).sort();
    } finally {
      db.close();
    }
  });
}

test.describe('growth keyword scores', () => {
  test("each keyword gets an estimated popularity, a difficulty and a kind, and the summary adds visibility and share of voice", async ({ app, page, isDesktop }) => {
    await setUp(page, isDesktop);
    await app.startBlankProject();
    const view = await openGrowth(page);
    await section(view, 'Keywords').click();
    const table = screen(page).getByTestId('growth-keyword-table');
    const row = (term: string) => table.locator(`tr[data-keyword="${term}"]`);
    await expect(row('ludo').locator('td').nth(1)).toHaveText('Rank 3', { timeout: 30_000 });
    await expect(row('ludo king').locator('td').nth(1)).toHaveText('Rank 2', { timeout: 30_000 });

    // Without Apple Ads, popularity is Growth's estimate, marked with a ~ and said in words to screen readers.
    const estimate = row('ludo').locator('[data-popularity-source="estimate"]');
    await expect(estimate).toHaveCount(1);
    // The web build reads no store suggestions; the desktop app adds them once it has read them.
    await expect(estimate).toHaveAttribute('aria-label', isDesktop ? /^About \d+ of 100, estimated by Growth from/ : /^About \d+ of 100, estimated by Growth from the search alone/);
    await expect(table.getByRole('columnheader', { name: /Difficulty/ })).toBeVisible();
    await expect(row('ludo').locator('[data-difficulty]')).toHaveCount(1);

    // "ludo king" is another app's name; "ludo" is a search every app takes part in.
    await expect(row('ludo king').locator('[data-keyword-kind="competitor-brand"]')).toHaveText("Another app's brand");
    await expect(row('ludo').locator('[data-keyword-kind]')).toHaveCount(0);

    // The summary: visibility over the keywords that aren't another app's name, and the share of voice with Ludo King.
    const visibility = screen(page).getByTestId('growth-keyword-visibility');
    await expect(visibility).toContainText('Visibility');
    await expect(visibility).not.toContainText('None');
    const voice = screen(page).getByTestId('growth-keyword-voice');
    await expect(voice).toContainText('Your app');
    await expect(voice).toContainText('Ludo King');

    // Up close: the four scores, and the kind of search can be set by hand.
    await row('ludo').getByRole('button', { name: 'ludo', exact: true }).click();
    const scores = screen(page).getByTestId('growth-keyword-scores');
    for (const label of ['Popularity', 'Difficulty', 'Opportunity', 'Movement']) await expect(scores).toContainText(label);
    await expect(scores).toContainText('After 4 checks in a row');
    await scores.getByRole('combobox', { name: 'Kind of search' }).click();
    await page.getByRole('option', { name: 'Your brand', exact: true }).click();
    await expect(row('ludo').locator('[data-keyword-kind="own-brand"]')).toHaveText('Your brand');
    // Back to Growth's guess.
    await scores.getByRole('combobox', { name: 'Kind of search' }).click();
    await page.getByRole('option', { name: "General search (Growth's guess)", exact: true }).click();
    await expect(row('ludo').locator('[data-keyword-kind]')).toHaveCount(0);

    // The map places the keywords by the estimate, no Apple Ads needed.
    await screen(page).getByRole('group', { name: 'Show as' }).getByRole('button', { name: 'Map', exact: true }).click();
    const map = screen(page).getByTestId('growth-keyword-map');
    await expect(map.locator('[data-map-keyword]').first()).toBeVisible();
    await expect(map.locator('circle[data-estimate]').first()).toBeAttached();
  });

  test('a search whose first apps show no size has no difficulty or opportunity, never a number made from nothing', async ({ app, page, isDesktop }) => {
    const store = new FakeAppStore(page, isDesktop);
    await store.install();
    await store.sell('us', [you(), king(), star()]);
    await store.searchLists('us', 'ludo', [king(), star(), you()]);
    // Apple left out every rating count of this one.
    const unsized = { userRatingCount: undefined };
    await store.searchLists('us', 'ludo party', [king(unsized), star(unsized), you(unsized)]);
    await putGrowthRows(page, {
      meta: [LISTS[0], { key: 'keywords:list:', value: { owner: '', keywords: [{ term: 'ludo', addedAt: 1 }, { term: 'ludo party', addedAt: 2 }], countries: ['US'] } }],
    });
    await app.startBlankProject();
    const view = await openGrowth(page);
    await section(view, 'Keywords').click();
    const table = screen(page).getByTestId('growth-keyword-table');
    const row = (term: string) => table.locator(`tr[data-keyword="${term}"]`);
    await expect(row('ludo party').locator('td').nth(1)).toHaveText('Rank 3', { timeout: 30_000 });
    await expect(row('ludo').locator('[data-difficulty]')).toHaveCount(1);
    await expect(row('ludo party').locator('[data-difficulty]')).toHaveCount(0);
    await expect(row('ludo party').getByTitle("The store didn't show how big the first 10 apps are")).toHaveText('Not known');

    await row('ludo party').getByRole('button', { name: 'ludo party', exact: true }).click();
    const scores = screen(page).getByTestId('growth-keyword-scores');
    await expect(scores).toContainText("DifficultyNot knownThe store didn't show how big the first 10 are");
    await expect(scores).toContainText("OpportunityNot knownThe store didn't show how big the first 10 are");

    await screen(page).getByRole('tab', { name: 'Look up', exact: true }).click();
    const lookup = screen(page).getByTestId('growth-keyword-lookup');
    await lookup.getByRole('textbox', { name: 'Keyword to look up' }).fill('ludo party');
    await lookup.getByRole('button', { name: 'Look up', exact: true }).click();
    await expect(lookup.getByRole('list', { name: 'Search results for ludo party' }).getByRole('listitem')).toHaveCount(3, { timeout: 30_000 });
    await expect(lookup).toContainText("DifficultyNot knownThe store didn't show how big the first 10 are");
    await expect(lookup).toContainText('OpportunityNot known');
  });

  test('a search with no apps has no difficulty and no opportunity, in Look up as in the tracked keyword', async ({ app, page, isDesktop }) => {
    // The ninth audit: Look up made an opportunity of 10 from it, beside
    // "None", while the same keyword tracked said Not known.
    const store = new FakeAppStore(page, isDesktop);
    await store.install();
    await store.sell('us', [you(), king(), star()]);
    await store.searchLists('us', 'ludo', [king(), star(), you()]);
    await store.searchLists('us', 'ludo zzqx', []);
    // A look-up kept before the fix holds a difficulty of 0 for its empty search, and Look up
    // works its opportunity out again from that, so only Look up's own rule keeps it unknown.
    const keptAt = Date.now() - 5 * 60_000;
    const keptLookup = {
      store: 'appstore',
      country: 'US',
      term: 'ludo qqzx',
      at: keptAt,
      search: { term: 'ludo qqzx', country: 'US', at: keptAt, ids: [], top: [], rest: [] },
      suggestions: [],
      reach: null,
      popularity: { value: 1, source: 'estimate', confidence: 'low' },
      difficulty: { value: 0, strength: 0, targeting: 0, counted: 0, listed: 0 },
      opportunity: 10,
      kind: 'generic',
    };
    await putGrowthRows(page, {
      meta: [
        LISTS[0],
        { key: 'keywords:list:', value: { owner: '', keywords: [{ term: 'ludo', addedAt: 1 }, { term: 'ludo zzqx', addedAt: 2 }], countries: ['US'] } },
        { key: 'keywords:lookup:appstore:US:ludo qqzx', value: { runs: [keptLookup] } },
      ],
    });
    await app.startBlankProject();
    const view = await openGrowth(page);
    await section(view, 'Keywords').click();
    const table = screen(page).getByTestId('growth-keyword-table');
    const row = (term: string) => table.locator(`tr[data-keyword="${term}"]`);
    await expect(row('ludo zzqx')).toContainText('No apps', { timeout: 30_000 });
    await expect(row('ludo').locator('td').nth(1)).toHaveText('Rank 3', { timeout: 30_000 });
    // Sorted easiest first, the search with no apps has no number and goes last, where a
    // difficulty of 0 put it first.
    await table.getByRole('button', { name: 'Difficulty', exact: true }).click();
    await expect(table.getByRole('columnheader', { name: /^Difficulty/ })).toHaveAttribute('aria-sort', 'ascending');
    await expect(table.locator('tr[data-keyword]')).toHaveCount(2);
    expect(await table.locator('tr[data-keyword]').evaluateAll((rows) => rows.map((tr) => tr.getAttribute('data-keyword')))).toEqual(['ludo', 'ludo zzqx']);
    await row('ludo zzqx').getByRole('button', { name: 'ludo zzqx', exact: true }).click();
    const scores = screen(page).getByTestId('growth-keyword-scores');
    await expect(scores).toContainText('DifficultyNoneNo app ranks for it');
    await expect(scores).toContainText('OpportunityNot knownNo app ranks for it');

    await screen(page).getByRole('tab', { name: 'Look up', exact: true }).click();
    const lookup = screen(page).getByTestId('growth-keyword-lookup');
    await lookup.getByRole('textbox', { name: 'Keyword to look up' }).fill('ludo zzqx');
    await lookup.getByRole('button', { name: 'Look up', exact: true }).click();
    await expect(lookup).toContainText('looked up just now', { timeout: 30_000 });
    // The desktop app reads the store's suggestions, so the search has a popularity, and an
    // opportunity made from a difficulty of nothing would show.
    if (isDesktop) await expect(lookup).toContainText(/Popularity.{0,12}Very low/);
    await expect(lookup).toContainText('DifficultyNoneNo app ranks for it');
    await expect(lookup).toContainText('OpportunityNot known');
    await expect(lookup).not.toContainText(/Opportunity\s*\d/);

    // The look-up kept before the fix, opened again from Looked up lately.
    await lookup.getByRole('button', { name: /^ludo qqzx US/ }).click();
    await expect(lookup).toContainText('"ludo qqzx"');
    await expect(lookup).toContainText(/Popularity.{0,12}Very low/);
    await expect(lookup).toContainText('DifficultyNoneNo app ranks for it');
    await expect(lookup).toContainText('OpportunityNot known');
    await expect(lookup).not.toContainText(/Opportunity\s*\d/);
  });

  test('a keyword can be looked up before it is tracked, and a second look-up says what moved', async ({ app, page, isDesktop }) => {
    const store = await setUp(page, isDesktop);
    await app.startBlankProject();
    const view = await openGrowth(page);
    await section(view, 'Keywords').click();
    await expect(screen(page).getByTestId('growth-keyword-table').locator('tr[data-keyword="ludo"] td').nth(1)).toHaveText('Rank 3', { timeout: 30_000 });

    await screen(page).getByRole('tab', { name: 'Look up', exact: true }).click();
    const lookup = screen(page).getByTestId('growth-keyword-lookup');
    await lookup.getByRole('textbox', { name: 'Keyword to look up' }).fill('Ludo Star');
    await lookup.getByRole('button', { name: 'Look up', exact: true }).click();
    const results = lookup.getByRole('list', { name: 'Search results for ludo star' });
    await expect(results.getByRole('listitem')).toHaveCount(2, { timeout: 30_000 });
    await expect(results.getByRole('listitem').nth(0)).toContainText('Ludo STAR');
    await expect(results.getByRole('listitem').nth(1)).toContainText('Ludo King');
    await expect(results.getByRole('listitem').nth(1)).toContainText('Following');
    await expect(lookup).toContainText('Popularity');
    await expect(lookup).toContainText('Difficulty');
    // The app isn't in this search.
    await expect(lookup.getByTitle(/^Not among the 2 apps/)).toBeVisible();
    // The store's suggestions need the desktop app.
    const longer = lookup.getByTestId('growth-lookup-suggestions');
    if (isDesktop) await expect(longer).not.toContainText('desktop app only');
    else await expect(longer).toContainText('The stores send their suggestions to the desktop app only');

    // Looked up again later: what moved since. A new app joins the first 10.
    await store.searchLists('us', 'ludo star', [star(), you(), king()]);
    await page.evaluate(() => {
      // The look-up reuses a search under an hour old, as checks do; an older one is asked again.
      const open = indexedDB.open('OpenScreenshotGeneratorGrowth');
      return new Promise<void>((resolve, reject) => {
        open.onsuccess = () => {
          const tx = open.result.transaction('meta', 'readwrite');
          const meta = tx.objectStore('meta');
          const get = meta.get('keywords:search:US:ludo star');
          get.onsuccess = () => {
            meta.put({ ...get.result, value: { ...get.result.value, at: get.result.value.at - 2 * 3_600_000 } });
          };
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        };
        open.onerror = () => reject(open.error);
      });
    });
    await lookup.getByRole('button', { name: 'Look up', exact: true }).click();
    const change = lookup.getByTestId('growth-lookup-change');
    await expect(change).toContainText('Since your last look-up', { timeout: 30_000 });
    await expect(change).toContainText('Your app: not found then, #2 now');
    await expect(change).not.toContainText('New in the first 10: Ludo Wala');

    // Tracked from here, it joins the list.
    await lookup.getByRole('button', { name: 'Track ludo star', exact: true }).click();
    await expect(lookup.getByText('Tracked', { exact: true })).toBeVisible();
    // The look-up stays in Looked up lately.
    await expect(lookup.getByRole('button', { name: /^ludo star/ })).toBeVisible();
    await screen(page).getByRole('tab', { name: 'Your keywords', exact: true }).click();
    await expect(screen(page).getByTestId('growth-keyword-table').locator('tr[data-keyword="ludo star"]')).toBeVisible();
  });

  test('a look-up stopped while its earlier look-ups are read is not kept', async ({ app, page, isDesktop }) => {
    await setUp(page, isDesktop);
    await app.startBlankProject();
    const view = await openGrowth(page);
    await section(view, 'Keywords').click();
    await expect(screen(page).getByTestId('growth-keyword-table').locator('tr[data-keyword="ludo"] td').nth(1)).toHaveText('Rank 3', { timeout: 30_000 });
    await holdStored(page, 'get', 'keywords:lookup:appstore:US:ludo star', null);
    await screen(page).getByRole('tab', { name: 'Look up', exact: true }).click();
    const lookup = screen(page).getByTestId('growth-keyword-lookup');
    const box = lookup.getByRole('textbox', { name: 'Keyword to look up' });
    await box.fill('Ludo Star');
    await lookup.getByRole('button', { name: 'Look up', exact: true }).click();
    await expect.poll(() => page.evaluate(() => (window as unknown as { __heldRead: { held: boolean } }).__heldRead.held), { timeout: 30_000 }).toBe(true);
    // Leaving the tab stops the look-up, whose earlier look-ups were still being read.
    await screen(page).getByRole('tab', { name: 'Your keywords', exact: true }).click();
    await expect(lookup).toBeHidden();
    await page.evaluate(() => (window as unknown as { __heldRead: { release(): void } }).__heldRead.release());
    // Then a look-up that runs to its end is kept, so the one stopped had its chance to be.
    await screen(page).getByRole('tab', { name: 'Look up', exact: true }).click();
    await box.fill('Ludo King');
    await lookup.getByRole('button', { name: 'Look up', exact: true }).click();
    await expect(lookup.getByRole('list', { name: 'Search results for ludo king' }).getByRole('listitem')).toHaveCount(2, { timeout: 30_000 });
    await expect.poll(() => growthMeta(page, 'keywords:lookup:appstore:US:ludo king')).toBeDefined();
    // The eighth audit's class: what a Stop cut short was saved all the same.
    expect(await growthMeta(page, 'keywords:lookup:appstore:US:ludo star')).toBeUndefined();
  });

  test('a kept look-up shows the rank of the app picked now, and a second look-up of the same search moves nothing', async ({ app, page, isDesktop }) => {
    const store = await setUp(page, isDesktop);
    await app.startBlankProject();
    let view = await openGrowth(page);
    await section(view, 'Keywords').click();
    await checked(page);
    await screen(page).getByRole('tab', { name: 'Look up', exact: true }).click();
    let lookup = screen(page).getByTestId('growth-keyword-lookup');
    await lookup.getByRole('textbox', { name: 'Keyword to look up' }).fill('ludo');
    await lookup.getByRole('button', { name: 'Look up', exact: true }).click();
    await expect(lookup.getByRole('list', { name: 'Search results for ludo' }).getByRole('listitem')).toHaveCount(3, { timeout: 30_000 });
    // Ludo Wala is third of Ludo King, Ludo STAR and Ludo Wala.
    await expect(lookup.getByTitle('Rank 3 of 3 apps')).toBeVisible();

    // Ludo STAR becomes the app on Competitors.
    const starApp = { id: String(STAR_ID), name: 'Ludo STAR', developer: 'Gameberry Labs', iconUrl: null, addedAt: 1 };
    await putGrowthRows(page, { meta: [{ ...LISTS[0], value: { ...LISTS[0].value, yourApp: starApp } }] });
    await app.goto();
    await app.dismissStartDialog();
    await store.install();
    view = await openGrowth(page);
    await section(view, 'Keywords').click();
    await screen(page).getByRole('tab', { name: 'Look up', exact: true }).click();
    lookup = screen(page).getByTestId('growth-keyword-lookup');
    await lookup.getByRole('button', { name: /^ludo US/ }).click();
    const results = lookup.getByRole('list', { name: 'Search results for ludo' });
    await expect(results.getByRole('listitem').nth(1)).toContainText('You');
    await expect(lookup.getByTitle('Rank 2 of 3 apps')).toBeVisible();
    await expect(lookup.getByTitle('Rank 3 of 3 apps')).toHaveCount(0);

    // Looked up again within the hour, from the same kept search: the rank is the same.
    await lookup.getByRole('button', { name: 'Look up', exact: true }).click();
    await expect(lookup.getByTestId('growth-lookup-change')).toContainText('Your app: #2 then, #2 now', { timeout: 30_000 });
  });

  test('the tabs stay where they are when a check starts and when it ends', async ({ app, page, isDesktop }) => {
    const store = await setUp(page, isDesktop);
    // Every search waits, so the check that opening Keywords starts is still going when the tabs are measured.
    await store.holdSearches();
    await app.startBlankProject();
    const view = await openGrowth(page);
    await section(view, 'Keywords').click();
    const lookUp = screen(page).getByRole('tab', { name: 'Look up', exact: true });
    const checking = screen(page).getByText(/^Checking \d+ of \d+ searches$/);
    const top = async () => (await lookUp.boundingBox())?.y;
    await expect(checking).toBeVisible({ timeout: 30_000 });
    const whileChecking = await top();
    // The sixth audit: the bar above the tabs went when the check ended, and a click on Look up landed 20 pixels below it.
    await store.releaseSearches();
    await expect(checking).toHaveCount(0, { timeout: 30_000 });
    expect(await top()).toBe(whileChecking);
    await store.holdSearches();
    await screen(page).getByRole('button', { name: 'Check now', exact: true }).click();
    await expect(checking).toBeVisible();
    expect(await top()).toBe(whileChecking);
    await store.releaseSearches();
    await expect(checking).toHaveCount(0, { timeout: 30_000 });
    expect(await top()).toBe(whileChecking);
    await lookUp.click();
    await expect(screen(page).getByTestId('growth-keyword-lookup')).toBeVisible();
  });

  test('nothing below the summary moves when a check fills it in, so a click there lands where it was aimed', async ({ app, page, isDesktop }) => {
    const store = await setUp(page, isDesktop);
    // Every search waits, so the check that opening Keywords starts is still going when the page is measured.
    await store.holdSearches();
    await app.startBlankProject();
    const view = await openGrowth(page);
    await section(view, 'Keywords').click();
    const table = screen(page).getByTestId('growth-keyword-table');
    await expect(screen(page).getByText(/^Checking \d+ of \d+ searches$/)).toBeVisible({ timeout: 30_000 });
    await expect(table.locator('tr[data-keyword="ludo king"]')).toBeVisible();
    const voice = screen(page).getByTestId('growth-keyword-voice');
    const atoz = screen(page).getByTestId('growth-keyword-ideas').getByRole('group', { name: 'Ideas from' }).getByRole('button', { name: 'A to z', exact: true });
    const measure = async () => ({
      summary: (await screen(page).getByTestId('growth-keyword-summary').boundingBox())?.height,
      atoz: (await atoz.boundingBox())?.y,
    });
    const legendWhileChecking = await voice.getByRole('listitem').allTextContents();
    const whileChecking = await measure();
    // The seventh audit: Share of voice appeared when the check ended, and the A to z button moved down under the pointer.
    await store.releaseSearches();
    await checked(page);
    await expect(table.locator('tr[data-keyword="ludo"] td').nth(1)).toHaveText('Rank 3');
    await expect(table.locator('tr[data-keyword="ludo king"] td').nth(1)).toHaveText('Rank 2');
    await expect(voice.getByRole('listitem')).toHaveText([/^Your app\s*\d+%$/, /^Ludo King\s*\d+%$/]);
    expect(await measure()).toEqual(whileChecking);
    // It was there from the start, each app waiting for the check.
    expect(legendWhileChecking).toEqual(['Your app not checked yet', 'Ludo King not checked yet']);
  });

  test("Stop ends a rank check at once while Apple hasn't answered, and calls off the search", async ({ app, page, isDesktop }) => {
    test.skip(!isDesktop, "the app's HTTP client is the desktop app's");
    const store = await setUp(page, isDesktop);
    await store.holdSearches();
    await app.startBlankProject();
    const view = await openGrowth(page);
    await section(view, 'Keywords').click();
    const checking = screen(page).getByText(/^Checking \d+ of \d+ searches$/);
    await expect(checking).toBeVisible({ timeout: 30_000 });
    const searches = () =>
      page.evaluate(() =>
        (window as unknown as { __E2E_TAURI__: { httpRequests: Array<{ url: string }> } }).__E2E_TAURI__.httpRequests
          .map((request) => request.url)
          .filter((url) => url.startsWith('https://itunes.apple.com/search?'))
      );
    await expect.poll(async () => (await searches()).length, { timeout: 30_000 }).toBe(1);
    await screen(page).getByTitle('Stop checking and keep the ranks found so far').click();
    // Before, the check waited for the held answer: a search went out without the signal.
    await expect(checking).toHaveCount(0, { timeout: 5_000 });
    await expect(screen(page).getByRole('button', { name: 'Check now', exact: true })).toBeVisible();
    const cancelled = await page.evaluate(() => (window as unknown as { __E2E_TAURI__: { httpCancelled: string[] } }).__E2E_TAURI__.httpCancelled);
    expect(cancelled).toEqual(await searches());
    await store.releaseSearches();
  });

  test('Stop after a rank came in keeps that rank and says when it was checked', async ({ app, page, isDesktop }) => {
    test.skip(!isDesktop, "a stopped request is the desktop app's to cancel; the web build's route would answer it later");
    const store = await setUp(page, isDesktop);
    // This week's suggestions are kept already, so no reading of them starts when the check ends, and the line
    // above the tabs shows what the list says, as it did in the desktop app.
    await putGrowthRows(page, {
      meta: ['ludo', 'ludo king'].map((term) => ({
        key: `keywords:reach:appstore:US:${term}`,
        value: { store: 'appstore', country: 'US', term, at: Date.now(), typed: 2, place: 0, continuations: [] },
      })),
    });
    // "ludo" answers and "ludo king" waits, so Stop comes after the first rank was saved.
    await store.holdSearches(['ludo king']);
    await app.startBlankProject();
    const view = await openGrowth(page);
    await section(view, 'Keywords').click();
    const table = screen(page).getByTestId('growth-keyword-table');
    await expect(table.locator('tr[data-keyword="ludo"] td').nth(1)).toHaveText('Rank 3', { timeout: 30_000 });
    await expect(screen(page).getByText('Checking 1 of 2 searches', { exact: true })).toBeVisible();
    // Every text the status lines show from here on, so a line that flashes by is caught too.
    await page.evaluate(() => {
      const root = document.querySelector('[data-testid=growth-keywords]')!;
      const seen: string[] = [];
      new MutationObserver(() => {
        for (const element of root.querySelectorAll('[role=status]')) {
          const text = (element.textContent ?? '').trim();
          if (text && seen[seen.length - 1] !== text) seen.push(text);
        }
      }).observe(root, { subtree: true, childList: true, characterData: true });
      (window as unknown as { __statusSeen: string[] }).__statusSeen = seen;
    });
    await screen(page).getByTitle('Stop checking and keep the ranks found so far').click();
    // The seventh audit: the rank stayed on screen, and the line above the tabs said Not checked yet.
    await expect(screen(page).getByRole('status').filter({ hasText: /^(Checked|Not checked)/ })).toHaveText('Checked just now');
    // Not even for a moment: the list is written before the count goes.
    const seen = await page.evaluate(() => (window as unknown as { __statusSeen: string[] }).__statusSeen);
    expect(seen).toContain('Checked just now');
    expect(seen).not.toContain('Not checked yet');
    await expect(table.locator('tr[data-keyword="ludo"] td').nth(1)).toHaveText('Rank 3');
    expect((await growthMeta<{ checkedAt?: number; failedAt?: number }>(page, 'keywords:list:'))?.checkedAt).toBeGreaterThan(0);
    // A Stop is no failure.
    expect((await growthMeta<{ failedAt?: number }>(page, 'keywords:list:'))?.failedAt).toBeUndefined();
    await store.releaseSearches();
  });

  test('Stop while a search kept from earlier is read ends the check there, and no rank after it is saved', async ({ app, page, isDesktop }) => {
    const store = await setUp(page, isDesktop);
    // Every search was answered within the hour, so the check reads all four from the database and asks the App Store nothing.
    const terms = ['ludo', 'ludo king', 'ludo star', 'ludo club'];
    const kept = (term: string, ids: number[]) => ({ term, country: 'US', at: Date.now(), ids: ids.map(String), top: [], rest: [], store: 'appstore' });
    await putGrowthRows(page, {
      meta: [
        { key: 'keywords:list:', value: { owner: '', keywords: terms.map((term, index) => ({ term, addedAt: index + 1 })), countries: ['US'] } },
        { key: 'keywords:search:US:ludo', value: kept('ludo', [KING_ID, STAR_ID, YOUR_ID]) },
        { key: 'keywords:search:US:ludo king', value: kept('ludo king', [KING_ID, YOUR_ID]) },
        { key: 'keywords:search:US:ludo star', value: kept('ludo star', [STAR_ID, KING_ID, YOUR_ID]) },
        { key: 'keywords:search:US:ludo club', value: kept('ludo club', [YOUR_ID]) },
        ...terms.map((term) => ({ key: `keywords:reach:appstore:US:${term}`, value: { store: 'appstore', country: 'US', term, at: Date.now(), typed: 2, place: 0, continuations: [] } })),
      ],
    });
    await store.holdSearches();
    await app.startBlankProject();
    await holdStored(page, 'get', 'keywords:search:US:ludo king', 'ludo');
    const view = await openGrowth(page);
    await section(view, 'Keywords').click();
    await expect.poll(() => page.evaluate(() => (window as unknown as { __heldRead: { held: boolean } }).__heldRead.held), { timeout: 30_000 }).toBe(true);
    await expect(screen(page).getByText('Checking 1 of 4 searches', { exact: true })).toBeVisible();
    await screen(page).getByTitle('Stop checking and keep the ranks found so far').click();
    await page.evaluate(() => (window as unknown as { __heldRead: { release(): void } }).__heldRead.release());
    await expect(screen(page).getByRole('status').filter({ hasText: /^(Checked|Not checked)/ })).toHaveText('Checked just now', { timeout: 10_000 });
    // The eighth audit: the read came back after Stop, and the check saved it and the two after it.
    expect(await rankedTerms(page)).toEqual(['ludo']);
    await expect(screen(page).getByTestId('growth-keyword-table').locator('tr[data-keyword="ludo"] td').nth(1)).toHaveText('Rank 3');
    expect((await store.requests()).filter((url) => url.pathname === '/search')).toEqual([]);
    await store.releaseSearches();
  });

  test('Stop while a search is being saved ends the check there, and the rank from it is not saved', async ({ app, page, isDesktop }) => {
    const store = await setUp(page, isDesktop);
    const terms = ['ludo', 'ludo king', 'ludo star', 'ludo club'];
    await putGrowthRows(page, {
      meta: [
        { key: 'keywords:list:', value: { owner: '', keywords: terms.map((term, index) => ({ term, addedAt: index + 1 })), countries: ['US'] } },
        ...terms.map((term) => ({ key: `keywords:reach:appstore:US:${term}`, value: { store: 'appstore', country: 'US', term, at: Date.now(), typed: 2, place: 0, continuations: [] } })),
      ],
    });
    await app.startBlankProject();
    // The App Store answers "ludo king", and Stop comes while that answer is being saved.
    await holdStored(page, 'put', 'keywords:search:US:ludo king', 'ludo');
    const view = await openGrowth(page);
    await section(view, 'Keywords').click();
    await expect.poll(() => page.evaluate(() => (window as unknown as { __heldRead: { held: boolean } }).__heldRead.held), { timeout: 30_000 }).toBe(true);
    await expect(screen(page).getByText('Checking 1 of 4 searches', { exact: true })).toBeVisible();
    await screen(page).getByTitle('Stop checking and keep the ranks found so far').click();
    await page.evaluate(() => (window as unknown as { __heldRead: { release(): void } }).__heldRead.release());
    await expect(screen(page).getByRole('status').filter({ hasText: /^(Checked|Not checked)/ })).toHaveText('Checked just now', { timeout: 10_000 });
    expect(await rankedTerms(page)).toEqual(['ludo']);
    expect((await store.requests()).filter((url) => url.pathname === '/search').map((url) => url.searchParams.get('term'))).toEqual(['ludo', 'ludo king']);
  });

  test('Check now while another window checks says it waits, with Stop, and Stop ends the wait with no search', async ({ app, page, isDesktop }) => {
    const store = await setUp(page, isDesktop);
    await app.startBlankProject();
    const view = await openGrowth(page);
    await section(view, 'Keywords').click();
    await checked(page);
    const checkNow = screen(page).getByRole('button', { name: 'Check now', exact: true });
    const stop = screen(page).getByRole('button', { name: 'Stop', exact: true });
    const waiting = screen(page).getByRole('status').filter({ hasText: 'Waiting for another check to finish' });
    type Page9 = { __statusLines: string[]; __releaseCheck(): void };
    // Every line the header shows from here on, so a line there for a moment counts too.
    await page.evaluate(() => {
      const target = window as unknown as Page9;
      target.__statusLines = [];
      const root = document.querySelector('[data-testid="growth-keywords"]')!;
      new MutationObserver(() => {
        for (const status of root.querySelectorAll('[role="status"]')) {
          const text = status.textContent ?? '';
          if (text && !target.__statusLines.includes(text)) target.__statusLines.push(text);
        }
      }).observe(root, { subtree: true, childList: true, characterData: true });
    });
    // Another window checking holds the check's lock as long as it runs.
    await page.evaluate(
      () =>
        new Promise<void>((granted) => {
          void navigator.locks.request('osg-growth-keyword-check', () => {
            const held = new Promise<void>((release) => ((window as unknown as Page9).__releaseCheck = release));
            granted();
            return held;
          });
        })
    );
    // The kept searches are made older than the hour a check reuses one for, so a check that
    // ran would search again, and the count of searches below shows whether one did.
    await page.evaluate(() => {
      const open = indexedDB.open('OpenScreenshotGeneratorGrowth');
      return new Promise<void>((resolve, reject) => {
        open.onsuccess = () => {
          const tx = open.result.transaction('meta', 'readwrite');
          const meta = tx.objectStore('meta');
          for (const key of ['keywords:search:US:ludo', 'keywords:search:US:ludo king']) {
            const get = meta.get(key);
            get.onsuccess = () => meta.put({ ...get.result, value: { ...get.result.value, at: get.result.value.at - 2 * 3_600_000 } });
          }
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        };
        open.onerror = () => reject(open.error);
      });
    });
    const searched = async () => (await store.requests()).filter((url) => url.pathname === '/search').length;
    const before = await searched();
    await checkNow.click();
    // The ninth audit: the screen still offered Check now and said when the last check ran.
    await expect(waiting).toBeVisible();
    await expect(stop).toBeVisible();
    await expect(checkNow).toHaveCount(0);
    await expect(screen(page).getByTestId('growth-keywords-progress')).toHaveCount(0);
    await stop.click();
    await expect(checkNow).toBeVisible({ timeout: 5_000 });
    await expect(waiting).toHaveCount(0);
    await page.evaluate(() => (window as unknown as Page9).__releaseCheck());
    await page.waitForTimeout(1_000);
    expect(await searched()).toBe(before);
    await expect(checkNow).toBeVisible();

    // With nothing else checking, the check starts at once and never says it waits, even for a
    // moment. Its searches wait, so its own count stays up until they are let go.
    await store.holdSearches();
    await page.evaluate(() => ((window as unknown as Page9).__statusLines = []));
    await checkNow.click();
    await expect(screen(page).getByRole('status').filter({ hasText: /^Checking \d+ of \d+ searches$/ })).toBeVisible({ timeout: 30_000 });
    await store.releaseSearches();
    await expect.poll(searched, { timeout: 30_000 }).toBeGreaterThan(before);
    await checked(page);
    const lines = await page.evaluate(() => (window as unknown as Page9).__statusLines);
    expect(lines.filter((line) => line.startsWith('Waiting')), lines.join(' | ')).toEqual([]);
  });

  test('Stop while a check that waited reads the list writes no rank, and the screen says the check starts', async ({ app, page, isDesktop }) => {
    const store = await setUp(page, isDesktop);
    await app.startBlankProject();
    const view = await openGrowth(page);
    await section(view, 'Keywords').click();
    await checked(page);
    // Ludo STAR is followed after today's ranks were written, so they have no
    // place for it yet: a check fills it in from today's searches, sending none.
    await page.evaluate((starId) => {
      const open = indexedDB.open('OpenScreenshotGeneratorGrowth');
      return new Promise<void>((resolve, reject) => {
        open.onsuccess = () => {
          const tx = open.result.transaction('meta', 'readwrite');
          const meta = tx.objectStore('meta');
          const get = meta.get('rivals:list:');
          get.onsuccess = () => {
            const list = get.result.value;
            meta.put({ ...get.result, value: { ...list, rivals: [...list.rivals, { id: String(starId), name: 'Ludo STAR', developer: 'Gameberry Labs', iconUrl: null, addedAt: 2 }] } });
          };
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        };
        open.onerror = () => reject(open.error);
      });
    }, STAR_ID);
    const starRanks = () =>
      page.evaluate(async (starId) => {
        const open = indexedDB.open('OpenScreenshotGeneratorGrowth');
        const db = await new Promise<IDBDatabase>((resolve, reject) => {
          open.onsuccess = () => resolve(open.result);
          open.onerror = () => reject(open.error);
        });
        try {
          const request = db.transaction('keywordDays').objectStore('keywordDays').getAll();
          const rows = await new Promise<Array<{ term: string; rivals: Record<string, unknown> }>>((resolve, reject) => {
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
          });
          return rows.filter((row) => String(starId) in (row.rivals ?? {})).map((row) => row.term);
        } finally {
          db.close();
        }
      }, STAR_ID);
    expect(await starRanks()).toEqual([]);
    const searched = async () => (await store.requests()).filter((url) => url.pathname === '/search').length;
    const before = await searched();

    const checkNow = screen(page).getByRole('button', { name: 'Check now', exact: true });
    type Page10 = { __releaseCheck(): void; __heldRead: { held: boolean; release(): void } };
    // Another window checking holds the check's lock as long as it runs.
    await page.evaluate(
      () =>
        new Promise<void>((granted) => {
          void navigator.locks.request('osg-growth-keyword-check', () => {
            const held = new Promise<void>((release) => ((window as unknown as Page10).__releaseCheck = release));
            granted();
            return held;
          });
        })
    );
    await checkNow.click();
    await expect(screen(page).getByRole('status').filter({ hasText: 'Waiting for another check to finish' })).toBeVisible();
    // The other check ends, and this one's first read of the list waits, so Stop comes while it starts.
    await holdStored(page, 'get', 'keywords:list:', null);
    await page.evaluate(() => (window as unknown as Page10).__releaseCheck());
    await expect.poll(() => page.evaluate(() => (window as unknown as Page10).__heldRead.held), { timeout: 10_000 }).toBe(true);
    // The tenth audit: the screen still said it was waiting for the other check.
    await expect(screen(page).getByRole('status').filter({ hasText: 'Starting the check' })).toBeVisible();
    await expect(screen(page).getByTestId('growth-keywords-progress')).toHaveCount(0);
    await screen(page).getByTitle('Stop checking and keep the ranks found so far').click();
    await page.evaluate(() => (window as unknown as Page10).__heldRead.release());
    await expect(checkNow).toBeVisible({ timeout: 10_000 });
    await expect(screen(page).getByRole('status').filter({ hasText: /^Checked / })).toBeVisible();
    // The tenth audit: the check wrote Ludo STAR's rank into today's rows before it looked for a Stop.
    await page.waitForTimeout(500);
    expect(await starRanks()).toEqual([]);
    expect(await searched()).toBe(before);
  });

  test('Stop while the write of ranks kept from earlier reads a row writes none of them', async ({ app, page, isDesktop }) => {
    const store = await setUp(page, isDesktop);
    await app.startBlankProject();
    const view = await openGrowth(page);
    await section(view, 'Keywords').click();
    await checked(page);
    const searched = async () => (await store.requests()).filter((url) => url.pathname === '/search').length;
    const before = await searched();
    const errors: string[] = [];
    page.on('console', (message) => void (message.type() === 'error' && errors.push(message.text())));
    const checkNow = screen(page).getByRole('button', { name: 'Check now', exact: true });
    const held = () => page.evaluate(() => (window as unknown as { __heldDay: { held: boolean } }).__heldDay.held);
    const release = () => page.evaluate(() => (window as unknown as { __heldDay: { release(): void } }).__heldDay.release());

    // Ludo STAR is followed after today's ranks were written: Check now fills
    // its ranks in from today's searches, in one transaction. A read held in it
    // keeps the transaction open, and with no Stop the write goes through.
    await followInDatabase(page, { id: STAR_ID, name: 'Ludo STAR', developer: 'Gameberry Labs' });
    await holdDayRead(page);
    await checkNow.click();
    await expect.poll(held, { timeout: 10_000 }).toBe(true);
    await release();
    await expect(checkNow).toBeVisible({ timeout: 10_000 });
    await expect.poll(() => termsRankedFor(page, STAR_ID)).toEqual(['ludo', 'ludo king']);
    expect(errors.filter((text) => /transaction|commit|keywords check failed/i.test(text))).toEqual([]);

    // Another app followed, and Stop while that write reads its first row. The
    // screen offers Stop while a check starts after waiting for another
    // window's, so that window holds the check's lock first. The eleventh
    // audit: the write looked for a Stop only before it began, so the ranks
    // were saved after the Stop.
    const CLUB_ID = 1530311224;
    await followInDatabase(page, { id: CLUB_ID, name: 'Ludo Club', developer: 'Moonfrog' });
    type Other = { __releaseCheck(): void };
    await page.evaluate(
      () =>
        new Promise<void>((granted) => {
          void navigator.locks.request('osg-growth-keyword-check', () => {
            const held = new Promise<void>((release) => ((window as unknown as Other).__releaseCheck = release));
            granted();
            return held;
          });
        })
    );
    await checkNow.click();
    await expect(screen(page).getByRole('status').filter({ hasText: 'Waiting for another check to finish' })).toBeVisible();
    await holdDayRead(page);
    await page.evaluate(() => (window as unknown as Other).__releaseCheck());
    await expect.poll(held, { timeout: 10_000 }).toBe(true);
    await expect(screen(page).getByRole('status').filter({ hasText: 'Starting the check' })).toBeVisible();
    await screen(page).getByTitle('Stop checking and keep the ranks found so far').click();
    await release();
    await expect(checkNow).toBeVisible({ timeout: 10_000 });
    await page.waitForTimeout(500);
    expect(await termsRankedFor(page, CLUB_ID)).toEqual([]);
    expect(await searched()).toBe(before);
  });

  test('after Stop, Keywords does not check the list on its own when it shows again or after a reload, and Check now still does', async ({ app, page, isDesktop }) => {
    test.skip(!isDesktop, "a stopped request is the desktop app's to cancel; the web build's route would answer it later");
    const store = await setUp(page, isDesktop);
    await store.holdSearches();
    await app.startBlankProject();
    let view = await openGrowth(page);
    await section(view, 'Keywords').click();
    const searched = async () => (await store.requests()).filter((url) => url.pathname === '/search').length;
    // Opening Keywords checks the list, which has no ranks yet.
    await expect.poll(searched, { timeout: 30_000 }).toBe(1);
    await screen(page).getByTitle('Stop checking and keep the ranks found so far').click();
    const checkNow = screen(page).getByRole('button', { name: 'Check now', exact: true });
    await expect(checkNow).toBeVisible({ timeout: 10_000 });
    await store.releaseSearches();

    // Another section and back.
    await section(view, 'Competitors').click();
    await section(view, 'Keywords').click();
    await expect(checkNow).toBeVisible();
    await page.waitForTimeout(2_000);
    expect(await searched(), 'Keywords checked again when it showed').toBe(1);

    // A reload forgets what this window knew: the Stop is stored. Before, the
    // Stop held only until Keywords showed again.
    await page.reload({ waitUntil: 'domcontentloaded' });
    await app.waitForBoot();
    await store.install();
    view = await openGrowth(page);
    await section(view, 'Keywords').click();
    await expect(checkNow).toBeVisible({ timeout: 30_000 });
    await page.waitForTimeout(3_000);
    expect(await searched(), 'Keywords checked again after a reload').toBe(0);
    expect(await growthMeta(page, 'growth:stopped:keywords:')).toEqual(expect.any(Number));

    // Check now is the user asking, so it checks.
    await checkNow.click();
    await checked(page);
    expect(await searched()).toBeGreaterThan(0);
  });

  test('Found for you looks up phrases before any keyword is tracked', async ({ app, page, isDesktop }) => {
    const store = new FakeAppStore(page, isDesktop);
    await store.install();
    await store.sell('us', [you(), king(), star()]);
    await store.searchLists('us', 'ludo', [king(), star(), you()]);
    // The app is named on Competitors, and no keyword list was ever saved.
    await putGrowthRows(page, { meta: [LISTS[0]] });
    await app.startBlankProject();
    const view = await openGrowth(page);
    await section(view, 'Keywords').click();
    await screen(page).getByRole('tab', { name: 'Found for you', exact: true }).click();
    const found = screen(page).getByTestId('growth-keyword-discovery');
    await expect(found).toContainText('0 of 30 searches this week');
    await found.getByRole('button', { name: 'Look now', exact: true }).click();
    await expect(found.getByText(/^[1-9]\d* of 30 searches this week$/)).toBeVisible({ timeout: 30_000 });
    await expect(found).not.toContainText('Nothing new to look up this week');
    await found.getByRole('group', { name: 'Show' }).getByRole('button', { name: /^Ranks/ }).click();
    await expect(found.locator('[data-discovered="ludo"]')).toContainText('Rank 3');
  });

  test('Stop ends Look now while another window holds the run, and a run stopped before its first search says nothing', async ({ app, page, isDesktop }) => {
    const store = new FakeAppStore(page, isDesktop);
    await store.install();
    await store.sell('us', [you(), king(), star()]);
    await store.searchLists('us', 'ludo', [king(), star(), you()]);
    await putGrowthRows(page, { meta: [LISTS[0]] });
    // Armed by hand below: the screen reads the keyword list too, and only the run's read is held.
    await holdStored(page, 'get', 'keywords:list:', 'armed by hand');
    await app.startBlankProject();
    const view = await openGrowth(page);
    await section(view, 'Keywords').click();
    await screen(page).getByRole('tab', { name: 'Found for you', exact: true }).click();
    const found = screen(page).getByTestId('growth-keyword-discovery');
    await expect(found).toContainText('0 of 30 searches this week');
    const lookNow = found.getByRole('button', { name: 'Look now', exact: true });
    const stop = found.getByTitle('Stop and keep the phrases looked up so far');
    type Held = { __releaseDiscovery(): void; __heldRead: { armed: boolean; held: boolean; release(): void } };
    // Another window running discovery holds its lock as long as it runs.
    const holdRun = () =>
      page.evaluate(
        () =>
          new Promise<void>((granted) => {
            void navigator.locks.request('osg-growth-keyword-discovery', () => {
              const held = new Promise<void>((release) => ((window as unknown as Held).__releaseDiscovery = release));
              granted();
              return held;
            });
          })
      );

    // Waiting its turn: before, the run went on waiting after Stop and ran once the other window was done.
    await holdRun();
    await lookNow.click();
    await expect(stop).toBeVisible();
    await stop.click();
    await expect(lookNow).toBeVisible({ timeout: 5_000 });
    await page.evaluate(() => (window as unknown as Held).__releaseDiscovery());
    await page.waitForTimeout(1_000);
    await expect(found).not.toContainText('Nothing new to look up this week');

    // Stopped after its turn came and before its first search: before, the
    // note said the week had nothing new to look up.
    await holdRun();
    await lookNow.click();
    await expect(stop).toBeVisible();
    await page.evaluate(() => {
      const target = window as unknown as Held;
      target.__heldRead.armed = true;
      target.__releaseDiscovery();
    });
    await expect.poll(() => page.evaluate(() => (window as unknown as Held).__heldRead.held), { timeout: 10_000 }).toBe(true);
    await stop.click();
    await page.evaluate(() => (window as unknown as Held).__heldRead.release());
    await expect(lookNow).toBeVisible({ timeout: 5_000 });
    await page.waitForTimeout(1_000);
    await expect(found).not.toContainText('Nothing new to look up this week');
    await expect(found).toContainText('0 of 30 searches this week');
    expect((await store.requests()).filter((url) => url.pathname === '/search')).toEqual([]);
  });

  test('after Stop the background pass leaves discovery alone for an hour', async ({ app, page, isDesktop }) => {
    // The background pass runs a minute after the editor opens, then every half
    // hour. Its timers keep real time here: skipping the page clock ahead moves
    // the date only. So the test waits for the first pass of each window.
    test.setTimeout(240_000);
    await page.clock.install();
    const store = await setUp(page, isDesktop);
    // The keywords' reach and the store's suggestions for them were read this
    // week, so the screen reads none, and the pass comes to discovery at once.
    const now = Date.now();
    await putGrowthRows(page, {
      meta: ['ludo', 'ludo king'].flatMap((term) => [
        { key: `keywords:reach:appstore:US:${term}`, value: { store: 'appstore', country: 'US', term, at: now, typed: 2, place: 0, continuations: [] } },
        { key: `keywords:suggest:appstore:US:${term}`, value: { at: now, terms: [] } },
      ]),
    });
    await app.startBlankProject();
    let view = await openGrowth(page);
    await section(view, 'Keywords').click();
    await checked(page);
    await screen(page).getByRole('tab', { name: 'Found for you', exact: true }).click();
    const found = screen(page).getByTestId('growth-keyword-discovery');
    await expect(found).toContainText('0 of 30 searches this week');
    const lookNow = found.getByRole('button', { name: 'Look now', exact: true });
    // Stopped while it waits its turn behind another window's run.
    type Held = { __releaseDiscovery(): void };
    await page.evaluate(
      () =>
        new Promise<void>((granted) => {
          void navigator.locks.request('osg-growth-keyword-discovery', () => {
            const held = new Promise<void>((release) => ((window as unknown as Held).__releaseDiscovery = release));
            granted();
            return held;
          });
        })
    );
    await lookNow.click();
    await found.getByTitle('Stop and keep the phrases looked up so far').click();
    await expect(lookNow).toBeVisible({ timeout: 5_000 });
    await page.evaluate(() => (window as unknown as Held).__releaseDiscovery());
    await page.waitForTimeout(1_000);
    const searched = async () => (await store.requests()).filter((url) => url.pathname === '/search').length;
    const before = await searched();

    // The eleventh audit's sweep: the pass ran the week's searches anyway. The
    // pass reads the stores' suggestions just before discovery, under its own
    // lock, so the test waits for that lock to be asked for, then looks.
    await page.evaluate(() => {
      const asked: string[] = [];
      (window as unknown as { __locksAsked: string[] }).__locksAsked = asked;
      const request = navigator.locks.request.bind(navigator.locks) as (...args: unknown[]) => Promise<unknown>;
      (navigator.locks as unknown as { request: (...args: unknown[]) => Promise<unknown> }).request = (name: unknown, ...rest: unknown[]) => {
        asked.push(String(name));
        return request(name, ...rest);
      };
    });
    const locksAsked = () => page.evaluate(() => (window as unknown as { __locksAsked: string[] }).__locksAsked);
    await page.clock.fastForward('01:05');
    await expect.poll(async () => (await locksAsked()).includes('osg-growth-keyword-reach'), { timeout: 120_000 }).toBe(true);
    await page.waitForTimeout(3_000);
    expect(await locksAsked(), 'the background pass started discovery after Stop').not.toContain('osg-growth-keyword-discovery');
    expect(await searched(), 'the background pass ran discovery after Stop').toBe(before);
    await expect(found).toContainText('0 of 30 searches this week');
    // Stored, so the main window's pass and a reloaded window keep to it too.
    expect(await growthMeta(page, 'growth:stopped:discovery:')).toEqual(expect.any(Number));

    // An hour and a half on, the first pass of a window opened then runs it,
    // with the Stop read from the database.
    await page.clock.fastForward('01:30:00');
    await page.reload({ waitUntil: 'domcontentloaded' });
    await app.waitForBoot();
    await store.install();
    view = await openGrowth(page);
    await section(view, 'Keywords').click();
    await screen(page).getByRole('tab', { name: 'Found for you', exact: true }).click();
    await expect(found.getByText(/^[1-9]\d* of 30 searches this week$/)).toBeVisible({ timeout: 120_000 });
  });

  test('the tabs for what Growth found, the gaps and the ranks after a change each open their part', async ({ app, page, isDesktop }) => {
    await setUp(page, isDesktop);
    await app.startBlankProject();
    const view = await openGrowth(page);
    await section(view, 'Keywords').click();
    await expect(screen(page).getByTestId('growth-keyword-table').locator('tr[data-keyword="ludo"] td').nth(1)).toHaveText('Rank 3', { timeout: 30_000 });

    await screen(page).getByRole('tab', { name: 'Found for you', exact: true }).click();
    await expect(screen(page).getByTestId('growth-keyword-discovery')).toBeVisible();
    await screen(page).getByRole('tab', { name: 'Gaps', exact: true }).click();
    const gaps = screen(page).getByTestId('growth-keyword-gaps');
    await expect(gaps).toBeVisible();
    // Ludo King, followed, ranks above the app for both keywords.
    const ahead = gaps.getByRole('group', { name: 'Show' }).getByRole('button', { name: /^Competitors ahead/ });
    await expect(ahead).toContainText('2');
    await ahead.click();
    await expect(gaps.locator('[data-gap]')).toHaveCount(2);
    await expect(gaps.locator('[data-gap="ludo"]')).toBeVisible();
    await screen(page).getByRole('tab', { name: 'After your changes', exact: true }).click();
    await expect(screen(page).getByTestId('growth-rank-impact')).toBeVisible();
    // The ideas from reviews, the seasons and the store page's own words are there too.
    await screen(page).getByRole('tab', { name: 'Your keywords', exact: true }).click();
    const ideas = screen(page).getByTestId('growth-keyword-ideas');
    for (const name of ['Your words', 'Reviews', 'Seasonal']) await expect(ideas.getByRole('group', { name: 'Ideas from' }).getByRole('button', { name, exact: true })).toBeVisible();
  });
});

type StoredList = { keywords: Array<{ term: string; source?: string }>; countries: string[] };

test.describe('growth keywords from a file', () => {
  test('a file is previewed first: what it adds, what is tracked already, what is left out and the countries it names', async ({ app, page, isDesktop }) => {
    await setUp(page, isDesktop);
    await app.startBlankProject();
    const view = await openGrowth(page);
    await section(view, 'Keywords').click();
    const table = screen(page).getByTestId('growth-keyword-table');
    await expect(table.locator('tr[data-keyword="ludo"]')).toBeVisible();
    await checked(page);

    // Semicolons, as Excel saves CSV in much of Europe, a quoted keyword with a comma in it, a flag for a country,
    // a keyword too long to be a search, and a country nobody sells in.
    const tooLong = Array.from({ length: 13 }, () => 'ludo').join(' ');
    const gb = String.fromCodePoint(0x1f1ec, 0x1f1e7);
    const csv = ['Keyword;Country', 'Ludo;US', 'ludo star;Germany', `"ludo club, offline";${gb}`, `${tooLong};US`, 'ludo star;Narnia', ''].join('\r\n');
    await screen(page).getByTestId('growth-keyword-file').setInputFiles({ name: 'rivals.csv', mimeType: 'text/csv', buffer: Buffer.from(csv, 'utf8') });

    const preview = screen(page).getByTestId('growth-keyword-import');
    await expect(preview).toContainText('rivals.csv');
    await expect(preview.getByTestId('growth-keyword-import-columns')).toHaveText('The first line names the columns: keywords come from "Keyword" and countries from "Country"');
    await expect(preview).toContainText('2 new keywords to track');
    // A cell is one keyword, its comma too.
    await expect(preview.getByRole('list', { name: 'New keywords' }).getByRole('listitem')).toHaveText(['ludo star', 'ludo club, offline']);
    await expect(preview).toContainText('1 keyword you track already');
    await expect(preview).toContainText('Line 5 is left out: a keyword can be 60 characters at most');
    await expect(preview).toContainText('Growth doesn\'t know the country "Narnia"');
    await expect(preview).toContainText('Add Germany and United Kingdom to the countries Growth checks');
    await expect(preview.getByRole('checkbox')).toBeChecked();
    // Nothing changes before the user says so.
    expect((await growthMeta<StoredList>(page, 'keywords:list:'))?.keywords.map((keyword) => keyword.term)).toEqual(['ludo', 'ludo king']);

    await preview.getByRole('button', { name: 'Track 2 keywords', exact: true }).click();
    await expect(preview).toBeHidden();
    for (const term of ['ludo star', 'ludo club, offline']) await expect(table.locator(`tr[data-keyword="${term}"]`)).toBeVisible();
    await expect.poll(async () => (await growthMeta<StoredList>(page, 'keywords:list:'))?.countries).toEqual(['US', 'DE', 'GB']);
    const list = await growthMeta<StoredList>(page, 'keywords:list:');
    expect(list?.keywords.filter((keyword) => keyword.source === 'import').map((keyword) => keyword.term)).toEqual(['ludo star', 'ludo club, offline']);
  });

  test('in a file with no column names, codes in small letters are keywords until the user reads them as countries, and back', async ({ app, page, isDesktop }) => {
    await setUp(page, isDesktop);
    await app.startBlankProject();
    const view = await openGrowth(page);
    await section(view, 'Keywords').click();
    const table = screen(page).getByTestId('growth-keyword-table');
    await expect(table.locator('tr[data-keyword="ludo"]')).toBeVisible();
    await checked(page);

    // ai, ar and id are searches here, and also the codes of Anguilla, Argentina and Indonesia.
    const csv = 'ai,chatbot\r\nar,room planner\r\nid,scanner\r\n';
    await screen(page).getByTestId('growth-keyword-file').setInputFiles({ name: 'ideas.csv', mimeType: 'text/csv', buffer: Buffer.from(csv, 'utf8') });
    const preview = screen(page).getByTestId('growth-keyword-import');
    const chips = preview.getByRole('list', { name: 'New keywords' }).getByRole('listitem');
    const column = preview.getByTestId('growth-keyword-import-country-column');
    const everyCell = ['ai', 'chatbot', 'ar', 'room planner', 'id', 'scanner'];
    await expect(chips).toHaveText(everyCell);
    await expect(column).toHaveText('The first column could be countries: Anguilla, Argentina and Indonesia. Read the first column as countries');
    await expect(preview.getByRole('checkbox')).toHaveCount(0);

    await column.getByRole('button', { name: 'Read the first column as countries', exact: true }).click();
    await expect(chips).toHaveText(['chatbot', 'room planner', 'scanner']);
    await expect(column).toHaveText('Growth read the first column as countries. Read the first column as keywords');
    await expect(preview).toContainText('Add Anguilla, Argentina and Indonesia to the countries Growth checks');
    await expect(preview.getByRole('checkbox')).toBeChecked();

    await column.getByRole('button', { name: 'Read the first column as keywords', exact: true }).click();
    await expect(chips).toHaveText(everyCell);
    await expect(preview.getByRole('checkbox')).toHaveCount(0);
    await preview.getByRole('button', { name: 'Track 6 keywords', exact: true }).click();
    await expect(preview).toBeHidden();
    for (const term of everyCell) await expect(table.locator(`tr[data-keyword="${term}"]`)).toBeVisible();
    await expect.poll(async () => (await growthMeta<StoredList>(page, 'keywords:list:'))?.keywords.filter((keyword) => keyword.source === 'import').map((keyword) => keyword.term)).toEqual(everyCell);
    expect((await growthMeta<StoredList>(page, 'keywords:list:'))?.countries).toEqual(['US']);
  });

  test('a semicolon or tab file with commas inside its quoted keywords is read at its own separator, with its countries', async ({ app, page, isDesktop }) => {
    await setUp(page, isDesktop);
    await app.startBlankProject();
    const view = await openGrowth(page);
    await section(view, 'Keywords').click();
    await expect(screen(page).getByTestId('growth-keyword-table').locator('tr[data-keyword="ludo"]')).toBeVisible();
    await checked(page);
    // The ninth audit's files. Read at the commas inside the quotes, they were
    // seven keywords with "us" and "gb" among them, or five with 'us "photo'.
    for (const [name, separator] of [
      ['keywords.csv', ';'],
      ['keywords.tsv', '\t'],
    ]) {
      const text = `US${separator}"photo, editor, camera"\r\nGB${separator}"video, editor, filters"\r\n`;
      await screen(page).getByTestId('growth-keyword-file').setInputFiles({ name, mimeType: 'text/csv', buffer: Buffer.from(text, 'utf8') });
      const preview = screen(page).getByTestId('growth-keyword-import');
      await expect(preview.getByRole('list', { name: 'New keywords' }).getByRole('listitem')).toHaveText(['photo, editor, camera', 'video, editor, filters']);
      await expect(preview).toContainText('Add United Kingdom to the countries Growth checks');
      await preview.getByRole('button', { name: 'Close the file' }).click();
      await expect(preview).toBeHidden();
    }
    expect((await growthMeta<StoredList>(page, 'keywords:list:'))?.keywords.map((keyword) => keyword.term)).toEqual(['ludo', 'ludo king']);
  });

  test('a column of numbers beside country codes is the keywords, and a column left out is named and can be added', async ({ app, page, isDesktop }) => {
    await setUp(page, isDesktop);
    await app.startBlankProject();
    const view = await openGrowth(page);
    await section(view, 'Keywords').click();
    const table = screen(page).getByTestId('growth-keyword-table');
    await expect(table.locator('tr[data-keyword="ludo"]')).toBeVisible();
    await checked(page);

    // The fourth audit's file: games named with numbers, and where to check them.
    await screen(page).getByTestId('growth-keyword-file').setInputFiles({ name: 'games.csv', mimeType: 'text/csv', buffer: Buffer.from('2048,US\r\n1111,GB\r\n', 'utf8') });
    const preview = screen(page).getByTestId('growth-keyword-import');
    const chips = preview.getByRole('list', { name: 'New keywords' }).getByRole('listitem');
    const column = preview.getByTestId('growth-keyword-import-country-column');
    const leftOut = preview.getByTestId('growth-keyword-import-left-out');
    await expect(chips).toHaveText(['2048', '1111']);
    await expect(column).toHaveText('Growth read the second column as countries. Read the second column as keywords');
    await expect(preview).toContainText('Add United Kingdom to the countries Growth checks');
    await expect(leftOut).toHaveCount(0);

    // Read as keywords, the codes are the keywords, and the numbers are named.
    await column.getByRole('button', { name: 'Read the second column as keywords', exact: true }).click();
    await expect(chips).toHaveText(['us', 'gb']);
    await expect(leftOut).toHaveText('Growth left out the first column: 2048 and 1111. Read the first column as keywords');
    await leftOut.getByRole('button', { name: 'Read the first column as keywords', exact: true }).click();
    await expect(chips).toHaveText(['2048', 'us', '1111', 'gb']);
    await expect(leftOut).toHaveText('Growth read the first column as keywords too. Leave the first column out');
    // Back to countries: the added column is the keywords again, and nothing is left out.
    await column.getByRole('button', { name: 'Read the second column as countries', exact: true }).click();
    await expect(chips).toHaveText(['2048', '1111']);
    await expect(leftOut).toHaveCount(0);
    await preview.getByRole('button', { name: 'Track 2 keywords', exact: true }).click();
    await expect(preview).toBeHidden();
    for (const term of ['2048', '1111']) await expect(table.locator(`tr[data-keyword="${term}"]`)).toBeVisible();
    await expect.poll(async () => (await growthMeta<StoredList>(page, 'keywords:list:'))?.countries).toEqual(['US', 'GB']);
  });

  test('a file of one line, such as the guide\'s "2048,US", is keywords and countries, and two countries on the line are both read', async ({ app, page, isDesktop }) => {
    await setUp(page, isDesktop);
    await app.startBlankProject();
    const view = await openGrowth(page);
    await section(view, 'Keywords').click();
    const table = screen(page).getByTestId('growth-keyword-table');
    await expect(table.locator('tr[data-keyword="ludo"]')).toBeVisible();
    await checked(page);
    const preview = screen(page).getByTestId('growth-keyword-import');
    const chips = preview.getByRole('list', { name: 'New keywords' }).getByRole('listitem');
    const column = preview.getByTestId('growth-keyword-import-country-column');
    const leftOut = preview.getByTestId('growth-keyword-import-left-out');

    // The guide's example, which the fifth audit found read as the keywords 2048 and us.
    await screen(page).getByTestId('growth-keyword-file').setInputFiles({ name: 'game.csv', mimeType: 'text/csv', buffer: Buffer.from('2048,US', 'utf8') });
    await expect(chips).toHaveText(['2048']);
    await expect(column).toHaveText('Growth read the second column as countries. Read the second column as keywords');
    await preview.getByRole('button', { name: 'Close the file', exact: true }).click();
    await expect(preview).toBeHidden();

    // A keyword field's "global" and "worldwide" are keywords: the sixth audit found them dropped without a word.
    await screen(page).getByTestId('growth-keyword-file').setInputFiles({ name: 'field.csv', mimeType: 'text/csv', buffer: Buffer.from('photo editor,global,worldwide', 'utf8') });
    await expect(chips).toHaveText(['photo editor', 'global', 'worldwide']);
    await expect(column).toHaveCount(0);
    await preview.getByRole('button', { name: 'Close the file', exact: true }).click();
    await expect(preview).toBeHidden();
    // Beside a country they are named, and each can be read as keywords with the country kept. The seventh audit
    // found this line offered photo editor in the country, or four keywords and no country, and nothing between.
    await screen(page).getByTestId('growth-keyword-file').setInputFiles({ name: 'field.csv', mimeType: 'text/csv', buffer: Buffer.from('photo editor,GB,global,worldwide', 'utf8') });
    await expect(chips).toHaveText(['photo editor']);
    await expect(column).toHaveText('Growth read the second column as countries. Read the second column as keywords');
    await expect(leftOut).toHaveText([
      'Growth left out the third column: global. Read the third column as keywords',
      'Growth left out the fourth column: worldwide. Read the fourth column as keywords',
    ]);
    await leftOut.getByRole('button', { name: 'Read the third column as keywords', exact: true }).click();
    await leftOut.getByRole('button', { name: 'Read the fourth column as keywords', exact: true }).click();
    await expect(chips).toHaveText(['photo editor', 'global', 'worldwide']);
    await expect(preview).toContainText('Add United Kingdom to the countries Growth checks');
    await preview.getByRole('button', { name: 'Close the file', exact: true }).click();
    await expect(preview).toBeHidden();
    // With no country column, a column of "Global" is named, and the preview can read it as keywords.
    await screen(page).getByTestId('growth-keyword-file').setInputFiles({ name: 'markets.csv', mimeType: 'text/csv', buffer: Buffer.from('photo editor,Global\r\ncamera,Global\r\n', 'utf8') });
    await expect(chips).toHaveText(['photo editor', 'camera']);
    await expect(leftOut).toHaveText('Growth left out the second column: Global. Read the second column as keywords');
    await leftOut.getByRole('button', { name: 'Read the second column as keywords', exact: true }).click();
    await expect(chips).toHaveText(['photo editor', 'global', 'camera']);
    await preview.getByRole('button', { name: 'Close the file', exact: true }).click();
    await expect(preview).toBeHidden();

    // Two countries on the line are both countries; read as keywords, they join 2048.
    await screen(page).getByTestId('growth-keyword-file').setInputFiles({ name: 'game.csv', mimeType: 'text/csv', buffer: Buffer.from('2048,GB,DE\r\n', 'utf8') });
    await expect(chips).toHaveText(['2048']);
    await expect(column).toHaveText('Growth read the second and third columns as countries. Read the second and third columns as keywords');
    await expect(preview).toContainText('Add United Kingdom and Germany to the countries Growth checks');
    await column.getByRole('button', { name: 'Read the second and third columns as keywords', exact: true }).click();
    await expect(chips).toHaveText(['2048', 'gb', 'de']);
    await expect(column).toHaveText('The second and third columns could be countries: United Kingdom and Germany. Read the second and third columns as countries');
    await column.getByRole('button', { name: 'Read the second and third columns as countries', exact: true }).click();
    await expect(chips).toHaveText(['2048']);
    await preview.getByRole('button', { name: 'Track 1 keyword', exact: true }).click();
    await expect(preview).toBeHidden();
    await expect(table.locator('tr[data-keyword="2048"]')).toBeVisible();
    await expect.poll(async () => (await growthMeta<StoredList>(page, 'keywords:list:'))?.countries).toEqual(['US', 'GB', 'DE']);
  });

  test("a file's keywords and countries are saved together, so a failed save changes nothing and the preview says so", async ({ app, page, isDesktop }) => {
    await setUp(page, isDesktop);
    await app.startBlankProject();
    const view = await openGrowth(page);
    await section(view, 'Keywords').click();
    const table = screen(page).getByTestId('growth-keyword-table');
    await expect(table.locator('tr[data-keyword="ludo"]')).toBeVisible();
    await checked(page);
    // The browser's storage turns down any write of the list with the file's keyword in it, as a full disk would.
    await page.evaluate(() => {
      const put = IDBObjectStore.prototype.put;
      (window as unknown as { __e2eRealPut: typeof put }).__e2eRealPut = put;
      IDBObjectStore.prototype.put = function (this: IDBObjectStore, value: unknown, key?: IDBValidKey) {
        const keywords = (value as { value?: { keywords?: Array<{ term: string }> } } | null)?.value?.keywords;
        if (Array.isArray(keywords) && keywords.some((keyword) => keyword.term === 'photo editor')) throw new DOMException('The disk is full', 'QuotaExceededError');
        return key === undefined ? put.call(this, value) : put.call(this, value, key);
      };
    });
    const preview = screen(page).getByTestId('growth-keyword-import');
    await screen(page).getByTestId('growth-keyword-file').setInputFiles({ name: 'field.csv', mimeType: 'text/csv', buffer: Buffer.from('photo editor,GB', 'utf8') });
    await expect(preview).toContainText('Add United Kingdom to the countries Growth checks');
    await preview.getByRole('button', { name: 'Track 1 keyword', exact: true }).click();
    // The seventh audit: the countries were saved first and stayed, and the message waited behind the open preview.
    await expect(preview.getByRole('alert')).toHaveText("Growth couldn't save the keywords, so nothing changed. Try again");
    expect(await growthMeta<StoredList>(page, 'keywords:list:')).toMatchObject({ countries: ['US'], keywords: [{ term: 'ludo' }, { term: 'ludo king' }] });
    // With room again, the same button saves both, and the preview closes.
    await page.evaluate(() => {
      IDBObjectStore.prototype.put = (window as unknown as { __e2eRealPut: IDBObjectStore['put'] }).__e2eRealPut;
    });
    await preview.getByRole('button', { name: 'Track 1 keyword', exact: true }).click();
    await expect(preview).toBeHidden();
    await expect(table.locator('tr[data-keyword="photo editor"]')).toBeVisible();
    await expect.poll(async () => (await growthMeta<StoredList>(page, 'keywords:list:'))?.countries).toEqual(['US', 'GB']);
  });

  test('a list can start from a file, and a spreadsheet saved in its own format is turned away with what to do', async ({ app, page, isDesktop }) => {
    const store = new FakeAppStore(page, isDesktop);
    await store.install();
    await store.sell('us', [you(), king(), star()]);
    await store.searchLists('us', 'ludo', [king(), star(), you()]);
    // The app is named on Competitors, and no keyword list was ever saved.
    await putGrowthRows(page, { meta: [LISTS[0]] });
    await app.startBlankProject();
    const view = await openGrowth(page);
    await section(view, 'Keywords').click();
    const start = screen(page).getByTestId('growth-keyword-start');
    await expect(start).toBeVisible();

    // An .xlsx is a zip archive.
    await start.getByTestId('growth-keyword-file').setInputFiles({ name: 'keywords.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x06, 0x00]) });
    await expect(start.getByRole('alert')).toHaveText('That is a spreadsheet file. Save it as CSV in your spreadsheet app, then import the CSV');

    // A plain list, one keyword on each line, as UTF-16 with its byte order mark the way Excel saves Unicode text.
    // Its first line, "search", could name a column, and is a keyword all the same.
    const utf16 = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('search\r\nludo\r\nludo king\r\n\r\nludo star\r\n', 'utf16le')]);
    await start.getByTestId('growth-keyword-file').setInputFiles({ name: 'keywords.txt', mimeType: 'text/plain', buffer: utf16 });
    await expect(start.getByRole('alert')).toBeHidden();
    const preview = start.getByTestId('growth-keyword-import');
    await expect(preview.getByRole('list', { name: 'New keywords' }).getByRole('listitem')).toHaveText(['search', 'ludo', 'ludo king', 'ludo star']);
    await expect(preview.getByTestId('growth-keyword-import-columns')).toHaveCount(0);
    await expect(preview.getByRole('checkbox')).toHaveCount(0);
    await preview.getByRole('button', { name: 'Track 4 keywords', exact: true }).click();

    const table = screen(page).getByTestId('growth-keyword-table');
    for (const term of ['search', 'ludo', 'ludo king', 'ludo star']) await expect(table.locator(`tr[data-keyword="${term}"]`)).toBeVisible();
    await expect(table.locator('tr[data-keyword="ludo"] td').nth(1)).toHaveText('Rank 3', { timeout: 30_000 });
  });
});

test.describe('growth keyword ideas, a to z', () => {
  test.skip(({ isDesktop }) => !isDesktop, 'The stores send their suggestions to the desktop app only');

  test('a look a to z collects what the App Store suggests for a word and each letter after it, best place first, tracked ones left out', async ({ app, page, isDesktop }) => {
    const store = await setUp(page, isDesktop);
    await store.appleSuggests('ludo', ['ludo', 'ludo king', 'ludo star']);
    await store.appleSuggests('ludo ', ['ludo king', 'ludo club', 'ludo party']);
    await store.appleSuggests('ludo a', ['ludo app', 'ludo adventure']);
    await store.appleSuggests('ludo b', ['ludo board game', 'ludo club']);
    const now = Date.now();
    // The rest of the alphabet was answered this week, so it isn't asked again; only "ludo z" suggested anything.
    const kept = Array.from('cdefghijklmnopqrstuvwxyz').map((letter) => ({ key: `keywords:suggest:appstore:US:ludo ${letter}`, value: { at: now, terms: letter === 'z' ? ['ludo zone'] : [] } }));
    // Both keywords' reach was read this week too, so the screen asks for no suggestions of its own.
    const reaches = ['ludo', 'ludo king'].map((term) => ({ key: `keywords:reach:appstore:US:${term}`, value: { store: 'appstore', country: 'US', term, at: now, typed: 4, place: 0, continuations: [] } }));
    await putGrowthRows(page, { meta: [...kept, ...reaches] });
    await app.startBlankProject();
    const view = await openGrowth(page);
    await section(view, 'Keywords').click();
    await checked(page);

    const ideas = screen(page).getByTestId('growth-keyword-ideas');
    await ideas.getByRole('group', { name: 'Ideas from' }).getByRole('button', { name: 'A to z', exact: true }).click();
    // The first keyword is the word to start from.
    await expect(ideas.getByRole('textbox', { name: 'Word to look into' })).toHaveValue('ludo');
    await ideas.getByRole('button', { name: 'Look a to z', exact: true }).click();
    const summary = ideas.getByTestId('growth-deep-summary');
    await expect(summary).toHaveText('The App Store suggests 7 searches you don\'t track for "ludo". Checked just now', { timeout: 30_000 });
    // What each letter's answer put first comes first; "ludo king" is tracked already.
    const order = await ideas.locator('[data-idea]').evaluateAll((items) => items.map((item) => item.getAttribute('data-idea')));
    expect(order).toEqual(['ludo app', 'ludo board game', 'ludo zone', 'ludo club', 'ludo adventure', 'ludo star', 'ludo party']);
    await expect(ideas.locator('[data-idea="ludo zone"]')).toContainText('The App Store suggests it for "ludo z"');
    const asked = await page.evaluate(() =>
      ((window as unknown as { __E2E_TAURI__: { httpRequests: Array<{ url: string }> } }).__E2E_TAURI__.httpRequests)
        .map((request) => request.url)
        .filter((url) => url.includes('MZSearchHints'))
        .map((url) => decodeURIComponent(new URL(url).searchParams.get('term') ?? ''))
    );
    expect(asked.sort()).toEqual(['ludo', 'ludo ', 'ludo a', 'ludo b']);

    // Tracking an idea takes it off the list; the look is kept for the next visit.
    await ideas.locator('[data-idea="ludo zone"]').getByRole('button', { name: 'Track ludo zone', exact: true }).click();
    await expect(summary).toContainText('suggests 6 searches');
    await page.reload({ waitUntil: 'domcontentloaded' });
    await app.waitForBoot();
    await store.install();
    const again = await openGrowth(page);
    await section(again, 'Keywords').click();
    const after = screen(page).getByTestId('growth-keyword-ideas');
    await after.getByRole('group', { name: 'Ideas from' }).getByRole('button', { name: 'A to z', exact: true }).click();
    await expect(after.getByTestId('growth-deep-summary')).toContainText('suggests 6 searches you don\'t track for "ludo"');
    await expect(after.locator('[data-idea]')).toHaveCount(6);
  });

  test('a reach refresh waiting for another window ends when Keywords closes, and nothing is logged as failed', async ({ app, page, isDesktop }) => {
    await setUp(page, isDesktop);
    const errors: string[] = [];
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text());
    });
    await app.startBlankProject();
    // Another window reading the store's suggestions holds this lock while it reads.
    await page.evaluate(
      () =>
        new Promise<void>((granted) => {
          void navigator.locks.request('osg-growth-keyword-reach', () => {
            const held = new Promise<void>((release) => ((window as unknown as { __releaseReach(): void }).__releaseReach = release));
            granted();
            return held;
          });
        })
    );
    const waiting = () => page.evaluate(async () => ((await navigator.locks.query()).pending ?? []).filter((lock) => lock.name === 'osg-growth-keyword-reach').length);
    const view = await openGrowth(page);
    await section(view, 'Keywords').click();
    await expect.poll(waiting, { timeout: 30_000 }).toBeGreaterThan(0);
    // Leaving Keywords stops the screen's refresh. Before, it went on waiting
    // and started once the other window was done.
    await section(view, 'Competitors').click();
    await expect.poll(waiting, { timeout: 5_000 }).toBe(0);
    await page.evaluate(() => (window as unknown as { __releaseReach(): void }).__releaseReach());
    await page.waitForTimeout(1_000);
    expect(errors.filter((text) => text.includes("Reading the store's suggestions failed"))).toEqual([]);
  });
});

test.describe('growth keyword ideas, a to z, before any keyword', () => {
  test.skip(({ isDesktop }) => !isDesktop, 'The stores send their suggestions to the desktop app only');

  test('a look a to z starts from a word before any keyword is tracked, and Stop ends it at once, cancelling the request in flight', async ({ app, page, isDesktop }) => {
    const store = new FakeAppStore(page, isDesktop);
    await store.install();
    await store.sell('us', [you(), king(), star()]);
    await store.appleSuggests('ludo', ['ludo', 'ludo king', 'ludo star']);
    // The second text's answer never comes on its own.
    await store.appleSuggests('ludo ', ['ludo club'], { hold: true });
    // The app is named on Competitors, and no keyword list was ever saved.
    await putGrowthRows(page, { meta: [LISTS[0]] });
    await app.startBlankProject();
    const view = await openGrowth(page);
    await section(view, 'Keywords').click();
    await expect(screen(page).getByTestId('growth-keyword-start')).toBeVisible();

    const ideas = screen(page).getByTestId('growth-keyword-ideas');
    await expect(ideas.getByRole('group', { name: 'Ideas from' }).getByRole('button', { name: 'A to z', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await ideas.getByRole('textbox', { name: 'Word to look into' }).fill('ludo');
    // A promise nothing catches, such as the HTTP plugin closing a body that was closed already.
    await page.evaluate(() => {
      const seen = window as unknown as { __rejections: string[] };
      seen.__rejections = [];
      window.addEventListener('unhandledrejection', (event) => seen.__rejections.push(String(event.reason)));
    });
    await ideas.getByRole('button', { name: 'Look a to z', exact: true }).click();
    const asked = () =>
      page.evaluate(() =>
        ((window as unknown as { __E2E_TAURI__: { httpRequests: Array<{ url: string }> } }).__E2E_TAURI__.httpRequests)
          .map((request) => request.url)
          .filter((url) => url.includes('MZSearchHints'))
          .map((url) => decodeURIComponent(new URL(url).searchParams.get('term') ?? ''))
      );
    await expect.poll(asked, { timeout: 30_000 }).toContain('ludo ');
    await ideas.getByRole('button', { name: 'Stop', exact: true }).click();
    // Stopped without the held answer: the request in flight was cancelled, and what came back is kept.
    await expect(ideas.getByRole('button', { name: 'Look a to z', exact: true })).toBeVisible({ timeout: 5_000 });
    await expect(ideas.getByTestId('growth-deep-summary')).toHaveText('The App Store suggests 2 searches you don\'t track for "ludo". Stopped after 1 of 28. Checked just now');
    const cancelled = await page.evaluate(() => (window as unknown as { __E2E_TAURI__: { httpCancelled: string[] } }).__E2E_TAURI__.httpCancelled);
    expect(cancelled.map((url) => decodeURIComponent(new URL(url).searchParams.get('term') ?? ''))).toEqual(['ludo ']);
    // Stop reached the request in flight only. The answer to "ludo" was read to
    // its end, which closed it, and the real plugin fails a second close with
    // "The resource id N is invalid", in a promise nothing catches.
    const invalid = await page.evaluate(() => (window as unknown as { __E2E_TAURI__: { httpInvalid: Array<{ cmd: string; rid: number }> } }).__E2E_TAURI__.httpInvalid);
    expect(invalid).toEqual([]);
    const rejections = await page.evaluate(() => (window as unknown as { __rejections: string[] }).__rejections);
    expect(rejections.filter((reason) => /resource id/i.test(reason))).toEqual([]);
    // Nothing after it was asked.
    expect(await asked()).not.toContain('ludo a');

    // Tracking the first idea puts the table in place of the start view, and Ideas stays on A to z with the other idea.
    const found = ideas.getByRole('list', { name: 'Keyword ideas' }).getByRole('listitem');
    await expect(found).toHaveCount(2);
    const first = (await found.first().getAttribute('data-idea'))!;
    const other = (await found.last().getAttribute('data-idea'))!;
    await found.first().getByRole('button', { name: `Track ${first}`, exact: true }).click();
    await expect(screen(page).getByTestId('growth-keyword-table').locator(`tr[data-keyword="${first}"]`)).toBeVisible();
    await expect(ideas.getByRole('group', { name: 'Ideas from' }).getByRole('button', { name: 'A to z', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(found).toHaveCount(1);
    await expect(found.first()).toHaveAttribute('data-idea', other);
  });

  test("Stop while an answer is still coming ends a look a to z at once, and closes that answer's body and its connection then", async ({ app, page, isDesktop }) => {
    test.skip(!isDesktop, "the app's HTTP client is the desktop app's");
    type Fake = {
      httpBodiesHeld: number[];
      httpBodiesCutShort: number[];
      httpCancelled: string[];
      httpInvalid: unknown[];
      httpOpen: Record<string, { kind: string }>;
      releaseHttp(): number;
    };
    // The held bodies, whether each is still open on the Rust side, and the ones whose read a close ended.
    const fake = () => page.evaluate(() => {
      const state = (window as unknown as { __E2E_TAURI__: Fake }).__E2E_TAURI__;
      return {
        held: state.httpBodiesHeld.map((rid) => state.httpOpen[rid]?.kind === 'body'),
        cutShort: state.httpBodiesCutShort.length,
        cancelled: state.httpCancelled,
        invalid: state.httpInvalid,
      };
    });
    const store = new FakeAppStore(page, isDesktop);
    await store.install();
    await store.sell('us', [you(), king(), star()]);
    await store.appleSuggests('ludo', ['ludo', 'ludo king', 'ludo star']);
    // The second text's answer comes, and its body waits.
    await store.appleSuggests('ludo ', ['ludo club'], { holdBody: true });
    await putGrowthRows(page, { meta: [LISTS[0]] });
    await app.startBlankProject();
    const view = await openGrowth(page);
    await section(view, 'Keywords').click();
    const ideas = screen(page).getByTestId('growth-keyword-ideas');
    await ideas.getByRole('textbox', { name: 'Word to look into' }).fill('ludo');
    await page.evaluate(() => {
      const seen = window as unknown as { __rejections: string[] };
      seen.__rejections = [];
      window.addEventListener('unhandledrejection', (event) => seen.__rejections.push(String(event.reason)));
    });
    await ideas.getByRole('button', { name: 'Look a to z', exact: true }).click();
    await expect.poll(async () => (await fake()).held, { timeout: 30_000 }).toEqual([true]);
    expect((await fake()).cutShort).toBe(0);
    await ideas.getByRole('button', { name: 'Stop', exact: true }).click();
    // Stopped without the rest of the body, and what came back before is kept.
    await expect(ideas.getByRole('button', { name: 'Look a to z', exact: true })).toBeVisible({ timeout: 5_000 });
    await expect(ideas.getByTestId('growth-deep-summary')).toHaveText('The App Store suggests 2 searches you don\'t track for "ludo". Stopped after 1 of 28. Checked just now');
    // The request had its answer, so there was nothing to cancel; its body was closed at Stop, which
    // ended the read still waiting for the server, and the connection with it (the fifth audit).
    await expect.poll(fake).toEqual({ held: [false], cutShort: 1, cancelled: [], invalid: [] });
    // Nothing is waiting any more.
    expect(await page.evaluate(() => (window as unknown as { __E2E_TAURI__: Fake }).__E2E_TAURI__.releaseHttp())).toBe(0);
    expect((await fake()).invalid).toEqual([]);
    const rejections = await page.evaluate(() => (window as unknown as { __rejections: string[] }).__rejections);
    expect(rejections.filter((reason) => /resource id/i.test(reason))).toEqual([]);
    // "ludo club" came after Stop, so it isn't an idea.
    await expect(ideas.getByRole('list', { name: 'Keyword ideas' }).getByRole('listitem')).toHaveCount(2);
  });

  test('Stop while a suggestion kept from earlier is read ends a look a to z there, and that answer is not used', async ({ app, page, isDesktop }) => {
    const store = new FakeAppStore(page, isDesktop);
    await store.install();
    await store.sell('us', [you(), king(), star()]);
    // Both first answers were kept within the week, so the look asks the App Store nothing for them.
    const kept = (terms: string[]) => ({ at: Date.now(), terms });
    await putGrowthRows(page, {
      meta: [
        LISTS[0],
        { key: 'keywords:suggest:appstore:US:ludo', value: kept(['ludo', 'ludo king', 'ludo star']) },
        { key: 'keywords:suggest:appstore:US:ludo ', value: kept(['ludo club']) },
      ],
    });
    await app.startBlankProject();
    await holdStored(page, 'get', 'keywords:suggest:appstore:US:ludo ', null);
    const view = await openGrowth(page);
    await section(view, 'Keywords').click();
    const ideas = screen(page).getByTestId('growth-keyword-ideas');
    await ideas.getByRole('textbox', { name: 'Word to look into' }).fill('ludo');
    await ideas.getByRole('button', { name: 'Look a to z', exact: true }).click();
    await expect.poll(() => page.evaluate(() => (window as unknown as { __heldRead: { held: boolean } }).__heldRead.held), { timeout: 30_000 }).toBe(true);
    await ideas.getByRole('button', { name: 'Stop', exact: true }).click();
    await page.evaluate(() => (window as unknown as { __heldRead: { release(): void } }).__heldRead.release());
    await expect(ideas.getByRole('button', { name: 'Look a to z', exact: true })).toBeVisible({ timeout: 5_000 });
    // The eighth audit's class: an answer read from the database after Stop went into the ideas.
    await expect(ideas.getByTestId('growth-deep-summary')).toHaveText('The App Store suggests 2 searches you don\'t track for "ludo". Stopped after 1 of 28. Checked just now');
    await expect(ideas.getByRole('list', { name: 'Keyword ideas' }).getByRole('listitem')).toHaveCount(2);
    const asked = await page.evaluate(() =>
      ((window as unknown as { __E2E_TAURI__: { httpRequests: Array<{ url: string }> } }).__E2E_TAURI__.httpRequests).filter((request) => request.url.includes('MZSearchHints')).length
    );
    expect(asked).toBe(0);
  });
});

const PACKAGE = 'com.example.pebble';
const PLAY_ID = `play:${PACKAGE}`;
const SERVICE_ACCOUNT = JSON.stringify({
  type: 'service_account',
  project_id: 'pebble-play',
  client_email: 'growth@pebble-play.iam.gserviceaccount.com',
  private_key: generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
  token_uri: 'https://oauth2.googleapis.com/token',
});

test.describe('growth keywords on Google Play', () => {
  test.skip(({ isDesktop }) => !isDesktop, "Google Play's search answers the desktop app only");

  test("a Google Play app is ranked from Google Play's search, with installs beside the apps, and Google Play's suggestions feed the estimate and the ideas", async ({ app, page, isDesktop }) => {
    const store = new FakeAppStore(page, isDesktop);
    await store.install();
    await store.searchPlay('US', 'notes', [
      { packageName: 'com.example.jotter', name: 'Jotter Notes', installs: '10,000,000+', rating: 4.6 },
      { packageName: PACKAGE, name: 'Pebble Notes', installs: '1,000+', rating: 4.9 },
      { packageName: 'com.example.lists', name: 'Lists and Notes', installs: '500,000+', rating: null },
    ]);
    await store.playSuggests(['notes app', 'notes widget']);
    await page.evaluate(
      ({ serviceAccountJson, packageName }) => {
        localStorage.setItem('open-screenshot-generator.store-credentials', JSON.stringify({ playstore: { serviceAccountJson, packageName } }));
      },
      { serviceAccountJson: SERVICE_ACCOUNT, packageName: PACKAGE }
    );
    await putGrowthRows(page, { meta: [{ key: `keywords:list:${PLAY_ID}`, value: { owner: PLAY_ID, keywords: [{ term: 'notes', addedAt: 1 }], countries: ['US'] } }] });
    await app.goto();
    await app.dismissStartDialog();
    // The harness's answers belong to the page, so the reload took them: give them again.
    await store.install();

    const view = await openGrowthSection(page, 'Keywords');
    const keywordsScreen = view.getByTestId('growth-keywords');
    await expect(keywordsScreen).toContainText('shows up when people search Google Play');
    const table = keywordsScreen.getByTestId('growth-keyword-table');
    await expect(table.locator('tr[data-keyword="notes"] td').nth(1)).toHaveText('Rank 2', { timeout: 30_000 });
    // The search went to Google Play's page, in the country and its language.
    const asked = (await store.playRequests()).filter((url) => url.pathname === '/store/search');
    expect(asked.map((url) => `${url.searchParams.get('q')} ${url.searchParams.get('gl')} ${url.searchParams.get('hl')}`)).toContain('notes US en-US');

    // Up close, the apps show their installs, the store's own count.
    await table.locator('tr[data-keyword="notes"]').getByRole('button', { name: 'notes', exact: true }).click();
    const detail = keywordsScreen.getByTestId('growth-keyword-detail');
    await detail.getByRole('button', { name: 'Search results', exact: true }).click();
    const results = detail.getByRole('list', { name: 'Search results for notes' });
    await expect(results.getByRole('listitem').nth(0)).toContainText('10,000,000+ installs');
    await expect(results.getByRole('listitem').nth(1)).toContainText('You');

    // Google Play's suggestions are read on their own, and the estimate says it used them.
    const estimate = table.locator('tr[data-keyword="notes"] [data-popularity-source="estimate"]');
    // Three apps are too few to judge a search by, and the tooltip says so.
    await expect(estimate).toHaveAttribute(
      'aria-label',
      /^About \d+ of 100, estimated by Growth from the search and the store suggestions, with only 3 apps in the search to judge by\. Google publishes no popularity for Google Play$/,
      { timeout: 60_000 }
    );
    // And they are ideas: the longer searches people make.
    const ideas = keywordsScreen.getByTestId('growth-keyword-ideas');
    await ideas.getByRole('group', { name: 'Ideas from' }).getByRole('button', { name: 'Google Play suggests', exact: true }).click();
    await expect(ideas.locator('[data-idea="notes app"]')).toContainText('Google Play suggests it after "notes"');
    await expect(ideas.locator('[data-idea="notes widget"]')).toBeVisible();
    // Google Play shows no rating counts, so the map runs across difficulty.
    await keywordsScreen.getByRole('group', { name: 'Show as' }).getByRole('button', { name: 'Map', exact: true }).click();
    await expect(keywordsScreen.getByTestId('growth-keyword-map')).toContainText('Further left, its top 10 is easier to join.');
  });
});
