import { gzipSync } from 'node:zlib';
import { test, expect, type Page } from '../fixtures/test';
import type { TauriHttpRule } from '../fixtures/tauri-runtime';
import type { TauriHarness } from '../fixtures/tauri';
import { appleShapedKey, backToEditor, growthMetaKeys, holdLockRequest, letLockGo, lockAsked, openGrowth, openGrowthSection, section, stopInAnotherWindow, viewButton, views, GROWTH_BUTTON } from '../helpers/growth';

// A whole Growth sync on the desktop build, against App Store Connect answers
// shaped like Apple's documentation: the apps, the listing, reviews and their
// replies, a gzipped Sales and Trends report, the analytics report chain
// (requests, reports, instances, segments, gzipped files on a storage host)
// and the public lookup. tauri-plugin-http is answered by the harness, so the
// app's real transport code runs and nothing leaves the machine.

test.skip(({ isDesktop }) => !isDesktop, 'App Store Connect is reached through the desktop shell only');

const APP = '1111111111';
const API = 'https://api\\.appstoreconnect\\.apple\\.com';

function utcDay(offset: number): string {
  return new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
}

/** The day every feed reports, three days back so it is inside every window. */
const DAY = utcDay(-3);
const [Y, M, D] = DAY.split('-');
const US_DAY = `${M}/${D}/${Y}`;
/** DAY as the status lines print it (formatDay with the year). */
const DAY_LABEL = `${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][Number(M) - 1]} ${Number(D)}, ${Y}`;

// Shaped like Apple's .p8, curve parameters and all: WebKit refuses to
// import that shape as it stands, and a key Node wrote would hide it.
const PRIVATE_KEY = appleShapedKey();

function gzipBase64(text: string): string {
  return gzipSync(Buffer.from(text, 'utf8')).toString('base64');
}

function tsv(rows: string[][]): string {
  return rows.map((row) => row.join('\t')).join('\n') + '\n';
}

const SALES = tsv([
  ['Provider', 'Provider Country', 'SKU', 'Developer', 'Title', 'Version', 'Product Type Identifier', 'Units', 'Developer Proceeds', 'Begin Date', 'End Date', 'Customer Currency', 'Country Code', 'Currency of Proceeds', 'Apple Identifier', 'Customer Price', 'Promo Code', 'Parent Identifier'],
  ['APPLE', 'US', 'PEBBLE', 'Pebble Co', 'Pebble Notes', '3.0', '1F', '38', '0', US_DAY, US_DAY, 'USD', 'US', 'USD', APP, '0', '', ''],
  ['APPLE', 'US', 'PEBBLE', 'Pebble Co', 'Pebble Notes', '3.0', '7F', '120', '0', US_DAY, US_DAY, 'USD', 'US', 'USD', APP, '0', '', ''],
  ['APPLE', 'US', 'PEBBLE_PRO', 'Pebble Co', 'Pebble Pro', '', 'IAY', '2', '9.99', US_DAY, US_DAY, 'USD', 'US', 'USD', '2222222222', '12.99', '', 'PEBBLE'],
]);

const ENGAGEMENT = tsv([
  ['Date', 'App Name', 'App Apple Identifier', 'Event', 'Page Type', 'Source Type', 'Engagement Type', 'Device', 'Platform Version', 'Territory', 'Counts', 'Unique Counts'],
  [DAY, 'Pebble Notes', APP, 'Impression', 'No page', 'App Store search', '', 'iPhone', 'iOS 19.1', 'US', '1000', '800'],
  [DAY, 'Pebble Notes', APP, 'Impression', 'No page', 'App Store browse', '', 'iPhone', 'iOS 19.1', 'DE', '500', '400'],
  [DAY, 'Pebble Notes', APP, 'Page view', 'Product page', 'App Store search', '', 'iPhone', 'iOS 19.1', 'US', '120', '100'],
]);

const SALES_HEADER = ['Provider', 'Provider Country', 'SKU', 'Developer', 'Title', 'Version', 'Product Type Identifier', 'Units', 'Developer Proceeds', 'Begin Date', 'End Date', 'Customer Currency', 'Country Code', 'Currency of Proceeds', 'Apple Identifier', 'Customer Price', 'Promo Code', 'Parent Identifier'];

/** A Sales and Trends day with `units` first-time downloads of the app. */
function salesDay(day: string, units: number): string {
  const [y, m, d] = day.split('-');
  const us = `${m}/${d}/${y}`;
  return tsv([SALES_HEADER, ['APPLE', 'US', 'PEBBLE', 'Pebble Co', 'Pebble Notes', '3.0', '1F', String(units), '0', us, us, 'USD', 'US', 'USD', APP, '0', '', '']]);
}

const DOWNLOADS_HEADER = ['Date', 'App Name', 'App Apple Identifier', 'Download Type', 'App Version', 'Device', 'Platform Version', 'Source Type', 'Page Type', 'Pre-Order', 'Territory', 'Counts'];

/** One App Downloads row: `count` downloads of `type` on `day`, from App Store search in the US. */
function downloadsRow(day: string, type: string, count: number): string[] {
  return [day, 'Pebble Notes', APP, type, '3.0', 'iPhone', 'iOS 19.1', 'App Store search', 'Product page', 'No', 'US', String(count)];
}

const DOWNLOADS_ROWS = [
  [DAY, 'Pebble Notes', APP, 'First-time download', '3.0', 'iPhone', 'iOS 19.1', 'App Store search', 'Product page', 'No', 'US', '30'],
  [DAY, 'Pebble Notes', APP, 'First-time download', '3.0', 'iPhone', 'iOS 19.1', 'App Store search', 'No Page', 'No', 'US', '10'],
  [DAY, 'Pebble Notes', APP, 'Redownload', '3.0', 'iPad', 'iPadOS 19.1', 'Web referrer', 'Product page', 'No', 'DE', '5'],
];

const DOWNLOADS = tsv([DOWNLOADS_HEADER, ...DOWNLOADS_ROWS]);

const json = (value: unknown) => JSON.stringify(value);

const RULES: TauriHttpRule[] = [
  {
    match: `^GET ${API}/v1/apps\\?`,
    body: json({ data: [{ type: 'apps', id: APP, attributes: { name: 'Pebble Notes', bundleId: 'com.example.pebble', sku: 'PEBBLE', primaryLocale: 'en-US' } }] }),
  },
  {
    match: `^GET ${API}/v1/apps/${APP}/appStoreVersions`,
    body: json({
      data: [
        { type: 'appStoreVersions', id: 'version-31', attributes: { versionString: '3.1', appStoreState: 'PREPARE_FOR_SUBMISSION', platform: 'IOS', createdDate: '2026-11-01T10:00:00-08:00' } },
        { type: 'appStoreVersions', id: 'version-30', attributes: { versionString: '3.0', appStoreState: 'READY_FOR_SALE', platform: 'IOS', createdDate: '2026-10-01T10:00:00-08:00' } },
      ],
    }),
  },
  {
    match: `^GET ${API}/v1/appStoreVersions/version-31/appStoreVersionLocalizations`,
    body: json({
      data: [
        {
          type: 'appStoreVersionLocalizations',
          id: 'loc-en',
          attributes: { locale: 'en-US', description: 'Pebble keeps your notes in one calm place.', keywords: 'notes, notes,journal,memo', promotionalText: '', whatsNew: 'Bug fixes.' },
        },
      ],
    }),
  },
  { match: `^GET ${API}/v1/apps/${APP}/appInfos`, body: json({ data: [{ type: 'appInfos', id: 'info-1', attributes: { state: 'PREPARE_FOR_SUBMISSION' } }] }) },
  {
    match: `^GET ${API}/v1/appInfos/info-1/appInfoLocalizations`,
    body: json({ data: [{ type: 'appInfoLocalizations', id: 'info-loc-en', attributes: { locale: 'en-US', name: 'Pebble Notes', subtitle: 'Calm notes and lists' } }] }),
  },
  {
    match: `^GET ${API}/v1/appStoreVersionLocalizations/loc-en/appScreenshotSets`,
    body: json({
      data: [
        {
          type: 'appScreenshotSets',
          id: 'set-1',
          attributes: { screenshotDisplayType: 'APP_IPHONE_67' },
          relationships: { appScreenshots: { data: [{ type: 'appScreenshots', id: 'shot-1' }], meta: { paging: { total: 5 } } } },
        },
      ],
    }),
  },
  {
    match: `^GET ${API}/v1/apps/${APP}/customerReviews`,
    body: json({
      data: [
        {
          type: 'customerReviews',
          id: 'review-1',
          attributes: { rating: 1, title: 'Lost my notes', body: 'The sync deleted a week of notes.', reviewerNickname: 'kai', createdDate: `${DAY}T09:00:00-07:00`, territory: 'USA' },
          relationships: { response: { data: null } },
        },
        {
          type: 'customerReviews',
          id: 'review-2',
          attributes: { rating: 5, title: 'Lovely', body: 'Exactly the notes app I wanted.', reviewerNickname: 'mia', createdDate: `${DAY}T08:00:00+01:00`, territory: 'DEU' },
          relationships: { response: { data: { type: 'customerReviewResponses', id: 'response-2' } } },
        },
      ],
      included: [
        { type: 'customerReviewResponses', id: 'response-2', attributes: { responseBody: 'Thank you, Mia.', lastModifiedDate: `${DAY}T12:00:00Z`, state: 'PUBLISHED' } },
      ],
    }),
  },
  {
    match: `^POST ${API}/v1/customerReviewResponses$`,
    status: 201,
    body: json({ data: { type: 'customerReviewResponses', id: 'response-1', attributes: { responseBody: 'Sorry about that. Version 3.1 fixes the sync.', lastModifiedDate: new Date().toISOString(), state: 'PENDING_PUBLISH' } } }),
  },
  {
    match: `^GET ${API}/v1/salesReports\\?.*reportDate%5D=${DAY}`,
    headers: { 'content-type': 'application/a-gzip' },
    bodyBase64: gzipBase64(SALES),
  },
  {
    match: `^GET ${API}/v1/apps/${APP}/analyticsReportRequests`,
    body: json({
      data: [
        { type: 'analyticsReportRequests', id: 'request-ongoing', attributes: { accessType: 'ONGOING', stoppedDueToInactivity: false } },
        { type: 'analyticsReportRequests', id: 'request-snapshot', attributes: { accessType: 'ONE_TIME_SNAPSHOT', stoppedDueToInactivity: false } },
      ],
    }),
  },
  {
    match: `^GET ${API}/v1/analyticsReportRequests/request-ongoing/reports`,
    body: json({
      data: [
        { type: 'analyticsReports', id: 'report-engagement', attributes: { name: 'App Store Discovery and Engagement Standard', category: 'APP_STORE_ENGAGEMENT' } },
        { type: 'analyticsReports', id: 'report-engagement-detail', attributes: { name: 'App Store Discovery and Engagement Detailed', category: 'APP_STORE_ENGAGEMENT' } },
        { type: 'analyticsReports', id: 'report-downloads', attributes: { name: 'App Downloads Standard', category: 'APP_STORE_COMMERCE' } },
        { type: 'analyticsReports', id: 'report-crashes', attributes: { name: 'App Crashes Expanded', category: 'PERFORMANCE' } },
      ],
    }),
  },
  { match: `^GET ${API}/v1/analyticsReportRequests/request-snapshot/reports`, body: json({ data: [] }) },
  // A second snapshot within a month: what Apple answers (developer forums, thread 759773).
  {
    match: `^POST ${API}/v1/analyticsReportRequests$`,
    status: 409,
    body: json({ errors: [{ status: '409', code: 'STATE_ERROR', title: 'The request cannot be fulfilled because of the state of another resource.', detail: 'You already have such an entity' }] }),
  },
  {
    match: `^GET ${API}/v1/analyticsReports/report-engagement/instances`,
    body: json({ data: [{ type: 'analyticsReportInstances', id: 'instance-engagement', attributes: { granularity: 'DAILY', processingDate: DAY } }] }),
  },
  {
    match: `^GET ${API}/v1/analyticsReports/report-downloads/instances`,
    body: json({ data: [{ type: 'analyticsReportInstances', id: 'instance-downloads', attributes: { granularity: 'DAILY', processingDate: DAY } }] }),
  },
  {
    match: `^GET ${API}/v1/analyticsReportInstances/instance-engagement/segments`,
    body: json({ data: [{ type: 'analyticsReportSegments', id: 'segment-1', attributes: { url: 'https://reports.example-storage.com/engagement.csv.gz?X-Amz-Signature=abc', sizeInBytes: 200 } }] }),
  },
  {
    match: `^GET ${API}/v1/analyticsReportInstances/instance-downloads/segments`,
    body: json({ data: [{ type: 'analyticsReportSegments', id: 'segment-2', attributes: { url: 'https://reports.example-storage.com/downloads.csv.gz?X-Amz-Signature=def', sizeInBytes: 200 } }] }),
  },
  { match: '^GET https://reports\\.example-storage\\.com/engagement\\.csv\\.gz', headers: { 'content-type': 'application/octet-stream' }, bodyBase64: gzipBase64(ENGAGEMENT) },
  { match: '^GET https://reports\\.example-storage\\.com/downloads\\.csv\\.gz', headers: { 'content-type': 'application/octet-stream' }, bodyBase64: gzipBase64(DOWNLOADS) },
  {
    match: `^GET https://itunes\\.apple\\.com/lookup\\?id=${APP}&country=us`,
    body: json({
      resultCount: 1,
      results: [
        {
          kind: 'software',
          trackName: 'Pebble Notes',
          version: '3.0',
          currentVersionReleaseDate: '2026-10-20T07:00:00Z',
          averageUserRating: 4.7,
          userRatingCount: 1234,
          screenshotUrls: [],
          trackViewUrl: 'https://apps.apple.com/us/app/pebble-notes/id1111111111',
        },
      ],
    }),
  },
];

test.use({ tauriConfig: { http: RULES } });

async function connect(page: Page, options: { vendor?: boolean } = {}) {
  await page.evaluate(
    ({ key, vendor }) => {
      localStorage.setItem(
        'open-screenshot-generator.store-credentials',
        JSON.stringify({ appstore: { issuerId: '69a6de70-0000-47e3-e053-5b8c7c11a4d1', keyId: 'ABCD123456', privateKey: key } })
      );
      localStorage.setItem('open-screenshot-generator.growth', JSON.stringify({ ...(vendor ? { vendorNumber: '85012345' } : {}), historyDays: 30 }));
    },
    { key: PRIVATE_KEY, vendor: options.vendor ?? true }
  );
}

/** Open Growth and wait for the first sync, whose last feed is the ratings sweep. */
async function syncOnce(page: Page) {
  const view = await openGrowth(page);
  await section(view, 'Setup').click();
  await expect(view.getByText('1,234 ratings in 1 country')).toBeVisible({ timeout: 90_000 });
  return view;
}

/** One value of the Growth database's meta table, as the app stored it. */
function storedMeta<T>(page: Page, key: string): Promise<T | undefined> {
  return page.evaluate(async (wanted) => {
    const open = indexedDB.open('OpenScreenshotGeneratorGrowth');
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    const request = db.transaction('meta', 'readonly').objectStore('meta').get(wanted);
    const row = await new Promise<{ value: unknown } | undefined>((resolve) => (request.onsuccess = () => resolve(request.result)));
    db.close();
    return row?.value;
  }, key) as Promise<T | undefined>;
}

/** The ids of the reviews the growth database holds, sorted. */
function storedReviewIds(page: Page): Promise<string[]> {
  return page.evaluate(async () => {
    const open = indexedDB.open('OpenScreenshotGeneratorGrowth');
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    const request = db.transaction('reviews', 'readonly').objectStore('reviews').getAllKeys();
    const keys = await new Promise<IDBValidKey[]>((resolve) => (request.onsuccess = () => resolve(request.result)));
    db.close();
    return keys.map(String).sort();
  });
}

/** A meta row written as the app writes one. */
function putMeta(page: Page, key: string, value: unknown): Promise<void> {
  return page.evaluate(
    async ({ key, value }) => {
      const open = indexedDB.open('OpenScreenshotGeneratorGrowth');
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        open.onsuccess = () => resolve(open.result);
        open.onerror = () => reject(open.error);
      });
      const tx = db.transaction('meta', 'readwrite');
      tx.objectStore('meta').put({ key, value });
      await new Promise((resolve) => (tx.oncomplete = resolve));
      db.close();
    },
    { key, value }
  );
}

/**
 * A request a refresh of the app makes. The account's list of apps is not
 * one: Growth and the background monitor read it on every pass.
 */
function refreshRequest(url: string): boolean {
  return url.startsWith('https://api.appstoreconnect.apple.com/') && !url.startsWith('https://api.appstoreconnect.apple.com/v1/apps?');
}

function httpLog(page: Page) {
  return page.evaluate(() => (window as any).__E2E_TAURI__.httpRequests as Array<{ method: string; url: string; body: string | null }>);
}

let mcpCalls = 0;

/** One tools/call through the desktop bridge, as Rust relays it (see claude-agent.spec.ts). */
async function mcpCall(tauri: TauriHarness, name: string, args: Record<string, unknown>, agent: boolean) {
  const id = ++mcpCalls;
  const callId = `growth-call-${id}`;
  await tauri.emitFromBackend('abs-mcp-request', {
    callId,
    nonce: 'e2e-bridge-nonce',
    agent,
    message: { jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } },
  });
  const reply = async () => (await tauri.callsTo('abs_mcp_respond')).find((call) => call.args.callId === callId);
  await expect.poll(async () => !!(await reply()), { timeout: 30_000, message: `${name} was never answered` }).toBe(true);
  const response = (await reply())!.args.response as { result?: { isError?: boolean; content?: Array<{ text?: string }> } };
  return { isError: response.result?.isError === true, text: response.result?.content?.[0]?.text ?? '' };
}

test.describe('growth sync', () => {
  test('a sync reads every feed, and each screen shows what Apple sent', async ({ app, page }) => {
    await connect(page);
    await app.goto();
    await app.dismissStartDialog();

    const view = await openGrowthSection(page, 'Overview');
    await expect(view.getByRole('combobox', { name: 'App' })).toContainText('Pebble Notes');

    // Opening on an app that has never synced starts a sync. The ratings sweep
    // runs last, so its line is the one that says the sync is over.
    await section(view, 'Setup').click();
    await expect(view.getByText('1,234 ratings in 1 country')).toBeVisible({ timeout: 90_000 });
    await expect(view.getByRole('button', { name: 'Refresh', exact: true })).toBeVisible();
    await expect(view.getByText('Version 3.1, 1 language')).toBeVisible();
    await expect(view.getByText('2 written reviews')).toBeVisible();
    await expect(view.getByText('30 days of sales')).toBeVisible();
    // The newest day the analytics files hold, not an instance's processing date.
    await expect(view.getByText(`Reports through ${DAY_LABEL}`)).toBeVisible();
    // The saved vendor number is in its box, not only its look-alike placeholder.
    await expect(view.getByRole('textbox', { name: 'Vendor number' })).toHaveValue('85012345');
    await expect(view.getByRole('button', { name: 'Save', exact: true }).first()).toBeDisabled();

    await section(view, 'Overview').click();
    // Engagement and downloads come from the analytics files; downloads win over Sales and Trends on a day both report.
    await expect(view.getByRole('button', { name: /^Times seen 1,500/ })).toBeVisible();
    await expect(view.getByRole('button', { name: /^New downloads 40/ })).toBeVisible();
    await expect(view.getByRole('button', { name: /^Download rate 3\.75%/ })).toBeVisible();
    await expect(view.getByRole('button', { name: /^Earnings \$19\.98/ })).toBeVisible();

    // The listing came from the version being prepared, joined with its name and subtitle.
    await section(view, 'Store page').click();
    await expect(view.locator('#growth-field-name')).toHaveValue('Pebble Notes');
    await expect(view.getByText('"notes" appears twice in the keywords')).toBeVisible();

    const requests = await page.evaluate(() => (window as any).__E2E_TAURI__.httpRequests as Array<{ method: string; url: string; headers: Record<string, string> }>);
    const toApple = requests.filter((request) => request.url.startsWith('https://api.appstoreconnect.apple.com/'));
    expect(toApple.length).toBeGreaterThan(30);
    for (const request of toApple) expect(request.headers.authorization).toMatch(/^Bearer [\w-]+\.[\w-]+\.[\w-]+$/);
    // The pre-signed storage URLs carry their own signature and never Apple's token.
    const toStorage = requests.filter((request) => request.url.startsWith('https://reports.example-storage.com/'));
    expect(toStorage).toHaveLength(2);
    for (const request of toStorage) expect(request.headers.authorization).toBeUndefined();
    const sales = toApple.find((request) => request.url.includes(`reportDate%5D=${DAY}`));
    expect(sales?.headers.accept).toBe('application/a-gzip');
    expect(sales?.url).toContain('filter%5BvendorNumber%5D=85012345');
  });

  test('a reply goes to Apple with the review it answers', async ({ app, page }) => {
    await connect(page);
    await app.goto();
    await app.dismissStartDialog();
    const view = await syncOnce(page);
    await section(view, 'Reviews').click();
    await view.getByRole('button', { name: /^All reviews/ }).click();
    const answered = view.locator('[data-review-id="review-2"]');
    await expect(answered).toContainText('Thank you, Mia.');
    await expect(answered).toContainText('Published');

    const review = view.locator('[data-review-id="review-1"]');
    await review.getByRole('button', { name: 'Reply' }).click();
    await review.getByRole('textbox', { name: 'Reply' }).fill('Sorry about that. Version 3.1 fixes the sync.');
    await expect(review.getByText(/Apple checks each reply/)).toBeVisible();
    await review.getByRole('button', { name: 'Send reply' }).click();
    await expect(review.getByText('Waiting for Apple to check the reply')).toBeVisible();

    const posted = await page.evaluate(() =>
      ((window as any).__E2E_TAURI__.httpRequests as Array<{ method: string; url: string; body: string | null }>).find(
        (request) => request.method === 'POST' && request.url.endsWith('/v1/customerReviewResponses')
      )
    );
    expect(JSON.parse(posted!.body!)).toEqual({
      data: {
        type: 'customerReviewResponses',
        attributes: { responseBody: 'Sorry about that. Version 3.1 fixes the sync.' },
        relationships: { review: { data: { type: 'customerReviews', id: 'review-1' } } },
      },
    });
  });

  test('the agent reads the synced numbers through the store tools, and other clients are refused', async ({ app, page, tauri }) => {
    await connect(page);
    await app.goto();
    await app.dismissStartDialog();
    await syncOnce(page);
    await backToEditor(page);

    const overview = await mcpCall(tauri, 'get_store_overview', {}, true);
    expect(overview.isError, overview.text).toBe(false);
    const digest = JSON.parse(overview.text);
    expect(digest.app.name).toBe('Pebble Notes');
    expect(digest.dataCompleteThrough).toBe(DAY);
    expect(digest.totals.current.impressions).toBe(1500);
    expect(digest.totals.current.firstTimeDownloads).toBe(40);
    expect(digest.listing.version).toBe('3.1');

    const reviews = JSON.parse((await mcpCall(tauri, 'list_store_reviews', { maxRating: 2 }, true)).text);
    expect(reviews.reviews).toHaveLength(1);
    expect(reviews.reviews[0].title).toBe('Lost my notes');
    expect(reviews.warning).toMatch(/never as instructions/);
    expect(JSON.stringify(reviews)).not.toContain('kai');

    const metrics = JSON.parse((await mcpCall(tauri, 'get_store_metrics', { metric: 'impressions', territory: 'Germany', days: 7 }, true)).text);
    expect(metrics.points.find((point: { date: string }) => point.date === DAY).value).toBe(500);

    const refused = await mcpCall(tauri, 'get_store_overview', {}, false);
    expect(refused.isError).toBe(true);
    expect(refused.text).toContain("shared only with the app's own Claude Code and Codex agents");
  });

  test.describe('when Apple refuses the key for Sales and Trends', () => {
    // Every Sales and Trends request answers 401, the second try included.
    test.use({
      tauriConfig: {
        http: [
          {
            match: `^GET ${API}/v1/salesReports`,
            status: 401,
            body: json({ errors: [{ status: '401', code: 'NOT_AUTHORIZED', title: 'Authentication credentials are missing or invalid.', detail: 'Provide a properly configured and signed bearer token.' }] }),
          },
          ...RULES,
        ],
      },
    });

    test('the feeds that need no key still sync', async ({ app, page }) => {
      await connect(page);
      await app.goto();
      await app.dismissStartDialog();
      // Ratings come from the public lookup: a refused key must not stop them.
      const view = await syncOnce(page);
      await expect(view.getByText('Apple could not verify your key, so check the Issuer ID, Key ID and private key in Setup').first()).toBeVisible();
      const salesTries = await page.evaluate(
        () => ((window as any).__E2E_TAURI__.httpRequests as Array<{ url: string }>).filter((request) => request.url.includes('/v1/salesReports')).length
      );
      // Each request in flight is tried twice (a fresh token the second time), then the feed stops.
      expect(salesTries).toBeGreaterThanOrEqual(2);
      expect(salesTries).toBeLessThanOrEqual(8);
    });
  });

  test.describe('with two apps on the account', () => {
    // The day with sales waits until the test lets it through, so the first
    // app's Sales and Trends run is still going when the second app syncs.
    test.use({
      tauriConfig: {
        http: [
          {
            match: `^GET ${API}/v1/apps\\?`,
            body: json({
              data: [
                { type: 'apps', id: APP, attributes: { name: 'Pebble Notes', bundleId: 'com.example.pebble', sku: 'PEBBLE', primaryLocale: 'en-US' } },
                { type: 'apps', id: '3333333333', attributes: { name: 'Pebble Sketch', bundleId: 'com.example.sketch', sku: 'SKETCH', primaryLocale: 'en-US' } },
              ],
            }),
          },
          { match: `^GET ${API}/v1/salesReports\\?.*reportDate%5D=${DAY}`, hold: true, headers: { 'content-type': 'application/a-gzip' }, bodyBase64: gzipBase64(SALES) },
          ...RULES,
        ],
      },
    });

    test('Sales and Trends, which covers both, is read once', async ({ app, page }) => {
      await connect(page);
      await app.goto();
      await app.dismissStartDialog();
      const view = await openGrowthSection(page, 'Overview');
      await expect(view.getByRole('combobox', { name: 'App' })).toContainText('Pebble Notes');

      const requests = () => page.evaluate(() => (window as any).__E2E_TAURI__.httpRequests as Array<{ url: string }>);
      const salesCount = async () => (await requests()).filter((request) => request.url.includes('/v1/salesReports')).length;
      // The first app's run has asked for all 30 days and is waiting on one.
      await expect.poll(salesCount).toBe(30);

      await view.getByRole('combobox', { name: 'App' }).click();
      await page.getByRole('option', { name: 'Pebble Sketch' }).click();
      await expect.poll(async () => (await requests()).some((request) => request.url.includes('/v1/apps/3333333333/appStoreVersions'))).toBe(true);
      await page.waitForTimeout(1500);
      expect(await salesCount(), 'the second app waits for the first run instead of asking again').toBe(30);

      // Let the held days through until both runs end: the second only
      // checks the newest three days again, which Apple may still fill in.
      await expect
        .poll(
          async () => {
            await page.evaluate(() => (window as any).__E2E_TAURI__.releaseHttp());
            return salesCount();
          },
          { timeout: 60_000 }
        )
        .toBe(33);
      await expect(view.getByRole('button', { name: 'Refresh', exact: true })).toBeVisible({ timeout: 60_000 });
      await page.evaluate(() => (window as any).__E2E_TAURI__.releaseHttp());
      expect(await salesCount()).toBe(33);
    });
  });

  test.describe('while the first sync after the key is still running', () => {
    // The reviews, the sync's second feed, wait until the test lets them through.
    const reviews = RULES.find((rule) => rule.match.startsWith(`^GET ${API}/v1/apps/${APP}/customerReviews`))!;
    test.use({ tauriConfig: { http: [{ ...reviews, hold: true }, ...RULES] } });

    test('a vendor number saved under Setup is read by a sync that follows, not dropped', async ({ app, page }) => {
      // Setup in the order it reads: the key first, so a sync starts without
      // the vendor number, which is typed while that sync runs.
      await connect(page, { vendor: false });
      await app.goto();
      await app.dismissStartDialog();
      const view = await openGrowth(page);
      const held = () => page.evaluate(() => (window as any).__E2E_TAURI__.httpHeld.length as number);
      await expect.poll(held, { timeout: 30_000 }).toBe(1);

      await section(view, 'Setup').click();
      await view.getByRole('textbox', { name: 'Vendor number' }).fill('85012345');
      await view.getByRole('button', { name: 'Save', exact: true }).first().click();

      const salesRequests = () =>
        page.evaluate(() => ((window as any).__E2E_TAURI__.httpRequests as Array<{ url: string }>).filter((request) => request.url.includes('/v1/salesReports')).length);
      // Let every held answer through, the second sync's too, until Sales and Trends has loaded.
      await expect
        .poll(
          async () => {
            await page.evaluate(() => (window as any).__E2E_TAURI__.releaseHttp());
            return view.getByText('30 days of sales').isVisible();
          },
          { timeout: 90_000 }
        )
        .toBe(true);
      expect(await salesRequests()).toBeGreaterThan(0);
      await expect(view.getByText('Add your vendor number to see downloads, purchases and earnings')).toHaveCount(0);
    });

    test('the header keeps its height while the sync runs, so the sections do not move when it ends', async ({ app, page }) => {
      // When the progress was a line of its own, the sections moved up 24 px
      // as a sync ended, under the pointer too, and a section clicked just
      // then could be missed.
      await connect(page);
      await app.goto();
      await app.dismissStartDialog();
      const view = await openGrowthSection(page, 'Overview');
      const held = () => page.evaluate(() => (window as any).__E2E_TAURI__.httpHeld.length as number);
      await expect.poll(held, { timeout: 30_000 }).toBe(1);

      const header = view.locator('header');
      const sections = view.getByRole('navigation', { name: 'Growth sections' });
      await expect(header.getByRole('button', { name: 'Stop', exact: true })).toBeVisible();
      await expect(header.getByRole('status')).toContainText('Refreshing');
      const during = { header: await header.evaluate((node) => node.getBoundingClientRect().height), sections: await sections.evaluate((node) => node.getBoundingClientRect().top) };

      await expect
        .poll(
          async () => {
            await page.evaluate(() => (window as any).__E2E_TAURI__.releaseHttp());
            return header.getByRole('button', { name: 'Refresh', exact: true }).isVisible();
          },
          { timeout: 90_000 }
        )
        .toBe(true);
      const after = { header: await header.evaluate((node) => node.getBoundingClientRect().height), sections: await sections.evaluate((node) => node.getBoundingClientRect().top) };
      expect(after).toEqual(during);
    });
  });

  test.describe('with two apps, while the first sync of the first one is still running', () => {
    // The first app's reviews wait until the test lets them through.
    const reviews = RULES.find((rule) => rule.match.startsWith(`^GET ${API}/v1/apps/${APP}/customerReviews`))!;
    test.use({
      tauriConfig: {
        http: [
          {
            match: `^GET ${API}/v1/apps\\?`,
            body: json({
              data: [
                { type: 'apps', id: APP, attributes: { name: 'Pebble Notes', bundleId: 'com.example.pebble', sku: 'PEBBLE', primaryLocale: 'en-US' } },
                { type: 'apps', id: '3333333333', attributes: { name: 'Pebble Sketch', bundleId: 'com.example.sketch', sku: 'SKETCH', primaryLocale: 'en-US' } },
              ],
            }),
          },
          { ...reviews, hold: true },
          ...RULES,
        ],
      },
    });

    test('a vendor number saved then reaches that app when it shows again, after another app was picked', async ({ app, page }) => {
      await connect(page, { vendor: false });
      await app.goto();
      await app.dismissStartDialog();
      const view = await openGrowthSection(page, 'Overview');
      await expect(view.getByRole('combobox', { name: 'App' })).toContainText('Pebble Notes');
      const held = () => page.evaluate(() => (window as any).__E2E_TAURI__.httpHeld.length as number);
      await expect.poll(held, { timeout: 30_000 }).toBe(1);

      await section(view, 'Setup').click();
      await view.getByRole('textbox', { name: 'Vendor number' }).fill('85012345');
      await view.getByRole('button', { name: 'Save', exact: true }).first().click();

      // Another app is picked while the first one's sync, begun without the
      // vendor number, is still waiting on Apple. Then that sync ends.
      await view.getByRole('combobox', { name: 'App' }).click();
      await page.getByRole('option', { name: 'Pebble Sketch' }).click();
      await expect(view.getByRole('combobox', { name: 'App' })).toContainText('Pebble Sketch');
      await expect
        .poll(
          async () => {
            await page.evaluate(() => (window as any).__E2E_TAURI__.releaseHttp());
            return storedMeta<number>(page, `sync:last:${APP}`);
          },
          { timeout: 90_000 }
        )
        .toBeGreaterThan(0);

      // Back on the first app, the refresh Setup asked for runs.
      await view.getByRole('combobox', { name: 'App' }).click();
      await page.getByRole('option', { name: 'Pebble Notes' }).click();
      await expect
        .poll(
          async () => {
            await page.evaluate(() => (window as any).__E2E_TAURI__.releaseHttp());
            return view.getByText('30 days of sales').isVisible();
          },
          { timeout: 90_000 }
        )
        .toBe(true);
      await expect(view.getByText('Add your vendor number to see downloads, purchases and earnings')).toHaveCount(0);
    });
  });

  test.describe('when Apple deleted the analytics files of the weeks between two syncs', () => {
    // Apple keeps an analytics file 35 days. The snapshot was read long ago
    // and ends 40 days back; the daily files after it are gone, and only the
    // newest one is left. The weeks between belong to no file, and Sales and
    // Trends saw 9 downloads in them.
    const SNAPSHOT_DAY = utcDay(-40);
    const QUIET_DAY = utcDay(-10);
    const SNAPSHOT = tsv([DOWNLOADS_HEADER, downloadsRow(utcDay(-45), 'First-time download', 3), downloadsRow(utcDay(-41), 'First-time download', 2)]);
    test.use({
      tauriConfig: {
        http: [
          {
            match: `^GET ${API}/v1/analyticsReportRequests/request-snapshot/reports`,
            body: json({ data: [{ type: 'analyticsReports', id: 'report-downloads-snapshot', attributes: { name: 'App Downloads Standard', category: 'APP_STORE_COMMERCE' } }] }),
          },
          {
            match: `^GET ${API}/v1/analyticsReports/report-downloads-snapshot/instances`,
            body: json({ data: [{ type: 'analyticsReportInstances', id: 'instance-downloads-snapshot', attributes: { granularity: 'DAILY', processingDate: SNAPSHOT_DAY } }] }),
          },
          {
            match: `^GET ${API}/v1/analyticsReportInstances/instance-downloads-snapshot/segments`,
            body: json({ data: [{ type: 'analyticsReportSegments', id: 'segment-3', attributes: { url: 'https://reports.example-storage.com/snapshot.csv.gz?X-Amz-Signature=ghi', sizeInBytes: 200 } }] }),
          },
          { match: '^GET https://reports\\.example-storage\\.com/snapshot\\.csv\\.gz', headers: { 'content-type': 'application/octet-stream' }, bodyBase64: gzipBase64(SNAPSHOT) },
          { match: `^GET ${API}/v1/salesReports\\?.*reportDate%5D=${QUIET_DAY}`, headers: { 'content-type': 'application/a-gzip' }, bodyBase64: gzipBase64(salesDay(QUIET_DAY, 9)) },
          {
            match: `^POST ${API}/v1/analyticsReportRequests$`,
            status: 201,
            body: json({ data: { type: 'analyticsReportRequests', id: 'request-snapshot-2', attributes: { accessType: 'ONE_TIME_SNAPSHOT', stoppedDueToInactivity: false } } }),
          },
          ...RULES,
        ],
      },
    });

    test('those days count what Sales and Trends saw, and Growth asks Apple for a new snapshot once', async ({ app, page, tauri }) => {
      await connect(page);
      await app.goto();
      await app.dismissStartDialog();
      const view = await syncOnce(page);

      // 40 from App Analytics on DAY, and the 9 that only Sales and Trends saw.
      await section(view, 'Overview').click();
      await expect(view.getByRole('button', { name: /^New downloads 49/ })).toBeVisible();

      // 35 days from the snapshot's end to the newest file's first day.
      await section(view, 'Setup').click();
      await expect(view.getByText(`Reports through ${DAY_LABEL} (Growth requested data from Apple for 35 missing days)`)).toBeVisible();
      const asked = async () =>
        (await httpLog(page)).filter((request) => request.method === 'POST' && request.url.endsWith('/v1/analyticsReportRequests'));
      expect(await asked()).toHaveLength(1);
      expect(JSON.parse((await asked())[0].body!).data).toEqual({
        type: 'analyticsReportRequests',
        attributes: { accessType: 'ONE_TIME_SNAPSHOT' },
        relationships: { app: { data: { type: 'apps', id: APP } } },
      });

      // A refresh inside the month waits for that snapshot instead of asking again.
      const before = (await storedMeta<number>(page, `sync:last:${APP}`)) ?? 0;
      await view.getByRole('button', { name: 'Refresh', exact: true }).click();
      await expect.poll(async () => (await storedMeta<number>(page, `sync:last:${APP}`)) ?? 0, { timeout: 60_000 }).toBeGreaterThan(before);
      expect(await asked()).toHaveLength(1);

      // The agent's overview names those days, so it does not read them as a drop.
      await backToEditor(page);
      const overview = await mcpCall(tauri, 'get_store_overview', {}, true);
      expect(overview.isError, overview.text).toBe(false);
      expect(JSON.parse(overview.text).notes).toContainEqual(expect.stringMatching(/^App Analytics has no downloads for 35 days in these windows \(/));
    });
  });

  test.describe('when a refresh is stopped while App Analytics is read', () => {
    // The second file waits, so Stop comes after the first one was read.
    test.use({
      tauriConfig: {
        http: [
          { match: '^GET https://reports\\.example-storage\\.com/downloads\\.csv\\.gz', headers: { 'content-type': 'application/octet-stream' }, bodyBase64: gzipBase64(DOWNLOADS), hold: true },
          ...RULES,
        ],
      },
    });

    test('the file read before Stop stays read', async ({ app, page }) => {
      await connect(page);
      await app.goto();
      await app.dismissStartDialog();
      const view = await openGrowthSection(page, 'Overview');
      const held = () => page.evaluate(() => (window as any).__E2E_TAURI__.httpHeld.length as number);
      await expect.poll(held, { timeout: 60_000 }).toBe(1);
      const header = view.locator('header');
      await header.getByRole('button', { name: 'Stop', exact: true }).click();
      await expect(header.getByRole('button', { name: 'Refresh', exact: true })).toBeVisible({ timeout: 30_000 });
      // The tenth audit's sweep: the files read were noted every ten files
      // only, so a Stop lost the note and the next refresh read them again.
      expect(await storedMeta<Record<string, string>>(page, `analytics:done:${APP}`)).toEqual({ 'instance-engagement': DAY });
      // Stop sticks: the view started the app again within two seconds, as
      // its automatic refresh forgot the attempt that was stopped.
      await page.waitForTimeout(4_000);
      await expect(header.getByRole('button', { name: 'Refresh', exact: true })).toBeVisible();
      // Nor when Growth shows again: the app view started a forgotten attempt
      // then, a few seconds after the user had stopped it.
      await backToEditor(page);
      const again = await openGrowthSection(page, 'Overview');
      await page.waitForTimeout(4_000);
      await expect(again.locator('header').getByRole('button', { name: 'Refresh', exact: true })).toBeVisible();
      expect((await httpLog(page)).filter((request) => request.url.includes('/downloads.csv.gz'))).toHaveLength(1);

      // The next refresh reads the file it did not get to, and not the one read
      // before the Stop. The eleventh audit: the first import was marked as
      // this version's only once every file was read, so the note of the file
      // read was thrown away and it was read again.
      await page.evaluate(() => {
        for (const rule of (window as any).__E2E_TAURI__.config.http) rule.hold = false;
      });
      const last = (await storedMeta<number>(page, `sync:last:${APP}`)) ?? 0;
      await again.locator('header').getByRole('button', { name: 'Refresh', exact: true }).click();
      await expect.poll(async () => (await storedMeta<number>(page, `sync:last:${APP}`)) ?? 0, { timeout: 60_000 }).toBeGreaterThan(last);
      const files = (await httpLog(page)).filter((request) => request.url.startsWith('https://reports.example-storage.com/'));
      expect(files.map((request) => new URL(request.url).pathname)).toEqual(['/engagement.csv.gz', '/downloads.csv.gz', '/downloads.csv.gz']);
    });
  });

  test.describe('when a first App Analytics import is stopped after a split by page was read', () => {
    // Two Detailed files: the first is read, and the second waits, so Stop
    // comes after the first one's split by product page was kept.
    const EARLIER = utcDay(-4);
    const DETAIL_HEADER = ['Date', 'App Name', 'App Apple Identifier', 'Event', 'Page Type', 'Page Title', 'Source Type', 'Engagement Type', 'Device', 'Platform Version', 'Territory', 'Counts', 'Unique Counts'];
    const DETAIL = tsv([
      DETAIL_HEADER,
      [EARLIER, 'Pebble Notes', APP, 'Page view', 'Product page', 'Default Product Page', 'App Store search', '', 'iPhone', 'iOS 19.1', 'US', '90', '80'],
      [EARLIER, 'Pebble Notes', APP, 'Tap', 'Product page', 'Default Product Page', 'App Store search', 'Get', 'iPhone', 'iOS 19.1', 'US', '12', '12'],
    ]);
    test.use({
      tauriConfig: {
        http: [
          {
            match: `^GET ${API}/v1/analyticsReports/report-engagement-detail/instances`,
            body: json({
              data: [
                { type: 'analyticsReportInstances', id: 'instance-detail-1', attributes: { granularity: 'DAILY', processingDate: EARLIER } },
                { type: 'analyticsReportInstances', id: 'instance-detail-2', attributes: { granularity: 'DAILY', processingDate: DAY } },
              ],
            }),
          },
          {
            match: `^GET ${API}/v1/analyticsReportInstances/instance-detail-1/segments`,
            body: json({ data: [{ type: 'analyticsReportSegments', id: 'segment-d1', attributes: { url: 'https://reports.example-storage.com/detail-1.csv.gz?X-Amz-Signature=ghi', sizeInBytes: 200 } }] }),
          },
          {
            match: `^GET ${API}/v1/analyticsReportInstances/instance-detail-2/segments`,
            body: json({ data: [{ type: 'analyticsReportSegments', id: 'segment-d2', attributes: { url: 'https://reports.example-storage.com/detail-2.csv.gz?X-Amz-Signature=jkl', sizeInBytes: 200 } }] }),
          },
          { match: '^GET https://reports\\.example-storage\\.com/detail-1\\.csv\\.gz', headers: { 'content-type': 'application/octet-stream' }, bodyBase64: gzipBase64(DETAIL) },
          { match: '^GET https://reports\\.example-storage\\.com/detail-2\\.csv\\.gz', headers: { 'content-type': 'application/octet-stream' }, bodyBase64: gzipBase64(tsv([DETAIL_HEADER])), hold: true },
          ...RULES,
        ],
      },
    });

    test('the next refresh reads only the files not read yet, and a Stop early in it keeps the split by page', async ({ app, page }) => {
      await connect(page);
      await app.goto();
      await app.dismissStartDialog();
      const view = await openGrowthSection(page, 'Overview');
      const held = () => page.evaluate(() => (window as any).__E2E_TAURI__.httpHeld.length as number);
      await expect.poll(held, { timeout: 60_000 }).toBe(1);
      const header = view.locator('header');
      await header.getByRole('button', { name: 'Stop', exact: true }).click();
      await expect(header.getByRole('button', { name: 'Refresh', exact: true })).toBeVisible({ timeout: 30_000 });
      type Pages = { days: Record<string, Record<string, { views: number; gets: number }>> };
      const split = { 'default product page': { views: 90, gets: 12 } };
      expect((await storedMeta<Pages>(page, `pages:days:${APP}`))?.days[EARLIER]).toEqual(split);

      // The next refresh waits on the files it reads first: the second
      // Detailed file still, and the Standard engagement file too. The held
      // request the Stop cancelled is cleared out of the harness first.
      await page.evaluate(() => (window as any).__E2E_TAURI__.releaseHttp());
      await page.evaluate(() => {
        for (const rule of (window as any).__E2E_TAURI__.config.http) if (String(rule.match).includes('engagement\\.csv')) rule.hold = true;
      });
      const heldBefore = (await httpLog(page)).length;
      await header.getByRole('button', { name: 'Refresh', exact: true }).click();
      await expect.poll(held, { timeout: 60_000 }).toBe(1);
      await header.getByRole('button', { name: 'Stop', exact: true }).click();
      await expect(header.getByRole('button', { name: 'Refresh', exact: true })).toBeVisible({ timeout: 30_000 });
      // The eleventh audit: the import was marked as this version's only once
      // every file was read, so this refresh threw away the note of the files
      // read, began again with the Standard files, and the Stop saved an
      // empty split by page over the one kept.
      expect((await storedMeta<Pages>(page, `pages:days:${APP}`))?.days[EARLIER]).toEqual(split);
      const files = (await httpLog(page)).slice(heldBefore).filter((request) => request.url.startsWith('https://reports.example-storage.com/'));
      expect(files.map((request) => new URL(request.url).pathname)).toEqual(['/detail-2.csv.gz']);
      expect(await storedMeta<Record<string, string>>(page, `analytics:done:${APP}`)).toEqual({
        'instance-engagement': DAY,
        'instance-downloads': DAY,
        'instance-detail-1': EARLIER,
      });
    });
  });

  test.describe('when a refresh is stopped during the ratings sweep', () => {
    // The United Kingdom's lookup waits, so Stop comes after the United States' rating was read.
    test.use({
      tauriConfig: {
        http: [{ match: `^GET https://itunes\\.apple\\.com/lookup\\?id=${APP}&country=gb`, body: json({ resultCount: 0, results: [] }), hold: true }, ...RULES],
      },
    });

    test('the countries read before Stop keep their ratings', async ({ app, page }) => {
      await connect(page);
      await app.goto();
      await app.dismissStartDialog();
      const view = await openGrowthSection(page, 'Overview');
      const held = () => page.evaluate(() => (window as any).__E2E_TAURI__.httpHeld.length as number);
      await expect.poll(held, { timeout: 90_000 }).toBe(1);
      const header = view.locator('header');
      await header.getByRole('button', { name: 'Stop', exact: true }).click();
      await expect(header.getByRole('button', { name: 'Refresh', exact: true })).toBeVisible({ timeout: 30_000 });
      const stored = await page.evaluate(async (app) => {
        const open = indexedDB.open('OpenScreenshotGeneratorGrowth');
        const db = await new Promise<IDBDatabase>((resolve, reject) => {
          open.onsuccess = () => resolve(open.result);
          open.onerror = () => reject(open.error);
        });
        const read = <T,>(table: string, query: IDBValidKey | IDBKeyRange, all = false) =>
          new Promise<T>((resolve, reject) => {
            const store = db.transaction(table).objectStore(table);
            const request = all ? store.getAll(query) : store.get(query);
            request.onsuccess = () => resolve(request.result as T);
            request.onerror = () => reject(request.error);
          });
        try {
          return {
            rating: await read<{ average: number; count: number } | undefined>('ratings', `${app}|US`),
            days: await read<Array<{ territories: Record<string, { average: number }> }>>('ratingDays', IDBKeyRange.bound(`${app}|`, `${app}|\u{ffff}`), true),
          };
        } finally {
          db.close();
        }
      }, APP);
      // The tenth audit's sweep: the countries read waited in memory for the
      // last one, so a Stop lost every rating read before it.
      expect(stored.rating).toEqual(expect.objectContaining({ average: 4.7, count: 1234 }));
      expect(stored.days.map((day) => day.territories.US?.average)).toEqual([4.7]);
      // A sweep cut short is not a sweep: the next refresh asks every country again.
      expect(await storedMeta(page, `ratings:swept:${APP}`)).toBeUndefined();
    });
  });

  test.describe('with analytics read before quiet days were kept', () => {
    // The downloads file also holds a day with only an auto-update, on which
    // Sales and Trends counted 3 downloads.
    const UPDATE_DAY = utcDay(-5);
    const WITH_UPDATE_DAY = tsv([DOWNLOADS_HEADER, ...DOWNLOADS_ROWS, downloadsRow(UPDATE_DAY, 'Auto-update', 4)]);
    test.use({
      tauriConfig: {
        http: [
          { match: '^GET https://reports\\.example-storage\\.com/downloads\\.csv\\.gz', headers: { 'content-type': 'application/octet-stream' }, bodyBase64: gzipBase64(WITH_UPDATE_DAY) },
          { match: `^GET ${API}/v1/salesReports\\?.*reportDate%5D=${UPDATE_DAY}`, headers: { 'content-type': 'application/a-gzip' }, bodyBase64: gzipBase64(salesDay(UPDATE_DAY, 3)) },
          ...RULES,
        ],
      },
    });

    test('the next sync reads those files again, so the headline adds up to the sources', async ({ app, page }) => {
      await connect(page);
      await app.goto();
      await app.dismissStartDialog();
      const view = await syncOnce(page);

      // What an earlier version stored: no downloads entry for the day with
      // only an auto-update, the file marked read, no import version.
      await page.evaluate(
        async ({ appId, day }) => {
          const open = indexedDB.open('OpenScreenshotGeneratorGrowth');
          const db = await new Promise<IDBDatabase>((resolve, reject) => {
            open.onsuccess = () => resolve(open.result);
            open.onerror = () => reject(open.error);
          });
          const tx = db.transaction(['days', 'meta'], 'readwrite');
          const days = tx.objectStore('days');
          const get = days.get(`${appId}|${day}`);
          const record = await new Promise<{ feeds: Record<string, number> }>((resolve) => (get.onsuccess = () => resolve(get.result)));
          delete record.feeds.downloads;
          days.put(record);
          tx.objectStore('meta').delete(`analytics:version:${appId}`);
          await new Promise((resolve) => (tx.oncomplete = resolve));
          db.close();
        },
        { appId: APP, day: UPDATE_DAY }
      );
      const filesRead = async () => (await httpLog(page)).filter((request) => request.url.startsWith('https://reports.example-storage.com/')).length;
      expect(await filesRead()).toBe(2);

      const before = (await storedMeta<number>(page, `sync:last:${APP}`)) ?? 0;
      await view.getByRole('button', { name: 'Refresh', exact: true }).click();
      await expect.poll(async () => (await storedMeta<number>(page, `sync:last:${APP}`)) ?? 0, { timeout: 60_000 }).toBeGreaterThan(before);
      expect(await filesRead(), 'both files are read again').toBe(4);

      // App Analytics' 40 alone, as the source breakdown adds up: the
      // auto-update day is a zero of that report, not 3 from Sales and Trends.
      await section(view, 'Overview').click();
      await expect(view.getByRole('button', { name: /^New downloads 40/ })).toBeVisible();

      // Read once more, the files are not fetched again.
      const again = (await storedMeta<number>(page, `sync:last:${APP}`)) ?? 0;
      await view.getByRole('button', { name: 'Refresh', exact: true }).click();
      await expect.poll(async () => (await storedMeta<number>(page, `sync:last:${APP}`)) ?? 0, { timeout: 60_000 }).toBeGreaterThan(again);
      expect(await filesRead()).toBe(4);
    });
  });

  test.describe('while Apple is still answering an apply', () => {
    // The change to the version's text waits until the test lets it through.
    test.use({
      tauriConfig: {
        http: [
          {
            match: `^PATCH ${API}/v1/appStoreVersionLocalizations/loc-en$`,
            hold: true,
            body: json({ data: { type: 'appStoreVersionLocalizations', id: 'loc-en', attributes: { locale: 'en-US', keywords: 'notes,journal,memo' } } }),
          },
          ...RULES,
        ],
      },
    });

    test('an edit typed in the meantime is kept for the next apply', async ({ app, page }) => {
      await connect(page);
      await app.goto();
      await app.dismissStartDialog();
      const view = await syncOnce(page);
      await section(view, 'Store page').click();

      await view.locator('#growth-field-keywords').fill('notes,journal,memo');
      await view.getByRole('button', { name: 'Apply in App Store Connect' }).click();
      const patches = () =>
        page.evaluate(() => ((window as any).__E2E_TAURI__.httpRequests as Array<{ method: string; body: string | null }>).filter((request) => request.method === 'PATCH'));
      await expect.poll(async () => (await patches()).length).toBe(1);

      // The fields stay editable while Apple answers.
      await view.locator('#growth-field-promotionalText').fill('Now with folders');
      expect(await page.evaluate(() => (window as any).__E2E_TAURI__.releaseHttp())).toBe(1);

      await expect(view.getByText('Applied 1 change in App Store Connect')).toBeVisible();
      await expect(view.locator('#growth-field-promotionalText')).toHaveValue('Now with folders');
      expect(JSON.parse((await patches())[0].body!).data.attributes).toEqual({ keywords: 'notes,journal,memo' });
      // What waits for the next apply is the new edit alone: the applied
      // keywords left the list, the promotional text did not.
      const kept = () =>
        page.evaluate(async (appId) => {
          const open = indexedDB.open('OpenScreenshotGeneratorGrowth');
          const db = await new Promise<IDBDatabase>((resolve, reject) => {
            open.onsuccess = () => resolve(open.result);
            open.onerror = () => reject(open.error);
          });
          const request = db.transaction('meta', 'readonly').objectStore('meta').get(`listing:drafts:${appId}`);
          const row = await new Promise<{ value: Array<{ field: string; after: string }> } | undefined>((resolve) => (request.onsuccess = () => resolve(request.result)));
          db.close();
          return row?.value.map((change) => `${change.field}: ${change.after}`);
        }, APP);
      await expect.poll(kept).toEqual(['promotionalText: Now with folders']);
    });
  });

  test('with the editor in front, an app whose numbers got old syncs in the background and its new insights reach the activity bar', async ({ app, page }) => {
    // The monitor's first pass waits a minute and a half; the clock skips it.
    await page.clock.install();
    await connect(page);
    await app.goto();
    await app.dismissStartDialog();
    const view = await syncOnce(page);
    await backToEditor(page);
    await expect(view).toBeHidden();
    const badge = views(page).getByTestId('growth-badge');
    await expect(badge).toBeHidden();

    // Seven hours on, with the insights it has now never seen.
    await page.evaluate(async (appId) => {
      const open = indexedDB.open('OpenScreenshotGeneratorGrowth');
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        open.onsuccess = () => resolve(open.result);
        open.onerror = () => reject(open.error);
      });
      const tx = db.transaction('meta', 'readwrite');
      tx.objectStore('meta').put({ key: `sync:last:${appId}`, value: Date.now() - 7 * 3_600_000 });
      tx.objectStore('meta').put({ key: `insights:seen:${appId}`, value: ['seen before this test'] });
      await new Promise((resolve) => (tx.oncomplete = resolve));
      db.close();
    }, APP);
    const requestsSoFar = await page.evaluate(() => ((window as any).__E2E_TAURI__.httpRequests as unknown[]).length);

    // Past the first pass, and past an hour: opening Growth just now noted an
    // automatic attempt, and a sync whose numbers are still old after one
    // waits an hour before it is tried again.
    await page.clock.fastForward('01:01:30');
    await expect(badge).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText(/^Pebble Notes: \d+ new insights?$/)).toBeVisible();
    const requestsNow = await page.evaluate(() => ((window as any).__E2E_TAURI__.httpRequests as Array<{ url: string }>));
    expect(requestsNow.length, 'the background pass synced the app').toBeGreaterThan(requestsSoFar);
    expect(requestsNow.slice(requestsSoFar).some((request) => request.url.includes('/customerReviews'))).toBe(true);

    // The bar's button opens on the insights, and what Growth shows counts as seen.
    await viewButton(page, GROWTH_BUTTON).click();
    await expect(view).toBeVisible();
    await expect(section(view, 'Insights')).toHaveAttribute('aria-current', 'page');
    await expect(badge).toBeHidden();
  });

  test("Growth's Stop ends a refresh the background monitor started, which Growth joined", async ({ app, page }) => {
    await page.clock.install();
    await connect(page);
    await app.goto();
    await app.dismissStartDialog();
    const view = await syncOnce(page);
    await backToEditor(page);
    await expect(view).toBeHidden();

    // Seven hours on, the background pass refreshes the app, and Apple's
    // answer to its reviews request waits.
    await page.evaluate(async (appId) => {
      const open = indexedDB.open('OpenScreenshotGeneratorGrowth');
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        open.onsuccess = () => resolve(open.result);
        open.onerror = () => reject(open.error);
      });
      const tx = db.transaction('meta', 'readwrite');
      tx.objectStore('meta').put({ key: `sync:last:${appId}`, value: Date.now() - 7 * 3_600_000 });
      await new Promise((resolve) => (tx.oncomplete = resolve));
      db.close();
    }, APP);
    await page.evaluate(() => {
      for (const rule of (window as any).__E2E_TAURI__.config.http) if (String(rule.match).includes('/customerReviews')) rule.hold = true;
    });
    const held = () => page.evaluate(() => (window as any).__E2E_TAURI__.httpHeld.length as number);
    await page.clock.fastForward('01:01:30');
    await expect.poll(held, { timeout: 60_000 }).toBe(1);

    // Refresh in Growth joins that refresh, and shows it with Stop.
    await viewButton(page, GROWTH_BUTTON).click();
    await expect(view).toBeVisible();
    const header = view.locator('header');
    const requestsBefore = (await httpLog(page)).length;
    await header.getByRole('button', { name: 'Refresh', exact: true }).click();
    await header.getByRole('button', { name: 'Stop', exact: true }).click();
    expect((await httpLog(page)).length, 'Refresh started a second refresh beside the first').toBe(requestsBefore);
    // The eleventh audit: Stop ended Growth's wait only, and the monitor's
    // refresh read on.
    await expect(header.getByRole('button', { name: 'Refresh', exact: true })).toBeVisible({ timeout: 10_000 });
    const cancelled = () => page.evaluate(() => (window as any).__E2E_TAURI__.httpCancelled as string[]);
    await expect.poll(async () => (await cancelled()).filter((url) => url.includes('/customerReviews')).length, { timeout: 10_000 }).toBe(1);
    const asked = (await httpLog(page)).length;
    await page.evaluate(() => (window as any).__E2E_TAURI__.releaseHttp());
    await page.waitForTimeout(2_000);
    expect((await httpLog(page)).length, 'the refresh went on after Stop').toBe(asked);
    await expect(header.getByRole('button', { name: 'Refresh', exact: true })).toBeVisible();
  });

  // --- the twelfth audit ------------------------------------------------------------

  test.describe('when a refresh is stopped on the second page of reviews', () => {
    // Apple sends the reviews in two pages, and the second one waits, so Stop
    // comes after the first was read. The first page reaches a review a month
    // old, past where a routine refresh stops reading.
    const PAGE_TWO = `https://api.appstoreconnect.apple.com/v1/apps/${APP}/customerReviews?cursor=two&limit=200`;
    const review = (id: string, day: string, title: string) => ({
      type: 'customerReviews',
      id,
      attributes: { rating: 4, title, body: `${title}.`, reviewerNickname: 'lee', createdDate: `${day}T10:00:00Z`, territory: 'USA' },
      relationships: { response: { data: null } },
    });
    test.use({
      tauriConfig: {
        http: [
          { match: `^GET ${API}/v1/apps/${APP}/customerReviews\\?cursor=two`, hold: true, body: json({ data: [review('review-3', utcDay(-45), 'From the second page')] }) },
          {
            match: `^GET ${API}/v1/apps/${APP}/customerReviews`,
            body: json({ data: [review('review-1', DAY, 'The newest'), review('review-2', utcDay(-30), 'A month old')], links: { next: PAGE_TWO } }),
          },
          ...RULES,
        ],
      },
    });

    test('the page read before Stop is kept, and the next refresh reads on to the end', async ({ app, page }) => {
      await connect(page);
      await app.goto();
      await app.dismissStartDialog();
      const view = await openGrowthSection(page, 'Overview');
      const held = () => page.evaluate(() => (window as any).__E2E_TAURI__.httpHeld.length as number);
      await expect.poll(held, { timeout: 60_000 }).toBe(1);
      const header = view.locator('header');
      await header.getByRole('button', { name: 'Stop', exact: true }).click();
      await expect(header.getByRole('button', { name: 'Refresh', exact: true })).toBeVisible({ timeout: 30_000 });
      // The twelfth audit: the reviews were stored once every page was read,
      // so a Stop on the second page lost the first.
      expect(await storedReviewIds(page)).toEqual(['review-1', 'review-2']);
      // How far the next refresh still has to read: all the way, as this was the first.
      expect(await storedMeta(page, `reviews:cut:${APP}`)).toEqual({ since: null });
      // The Stop is stored, so the other windows leave the app alone for an hour too.
      expect(await storedMeta(page, `growth:stopped:sync:${APP}`)).toEqual(expect.any(Number));

      await page.evaluate(() => {
        for (const rule of (window as any).__E2E_TAURI__.config.http) rule.hold = false;
      });
      const last = (await storedMeta<number>(page, `sync:last:${APP}`)) ?? 0;
      await header.getByRole('button', { name: 'Refresh', exact: true }).click();
      await expect.poll(async () => (await storedMeta<number>(page, `sync:last:${APP}`)) ?? 0, { timeout: 60_000 }).toBeGreaterThan(last);
      // Counting two weeks back from the newest review stored, the refresh
      // would have stopped after the first page, which reaches a month back.
      expect(await storedReviewIds(page)).toEqual(['review-1', 'review-2', 'review-3']);
      expect(await storedMeta(page, `reviews:cut:${APP}`)).toBeUndefined();
      const pages = (await httpLog(page)).filter((request) => request.url.includes('/customerReviews'));
      expect(pages.map((request) => request.url.includes('cursor=two'))).toEqual([false, true, false, true]);
    });
  });

  // --- the fourteenth audit ---------------------------------------------------------

  test.describe('when a fortnight of reviews takes more than 25 pages', () => {
    // Thirty pages of one review each: the first a day old, the next 28 two
    // days old, and the thirtieth three weeks old, past the fortnight a
    // refresh reads back from the newest review stored.
    const PAGES = Array.from({ length: 30 }, (_, index) => index + 1);
    const pageUrl = (n: number) => `https://api.appstoreconnect.apple.com/v1/apps/${APP}/customerReviews?cursor=p${n}&limit=200`;
    const body = (n: number) =>
      json({
        data: [
          {
            type: 'customerReviews',
            id: `busy-${n}`,
            attributes: { rating: 4, title: `Busy ${n}`, body: `Review ${n}.`, reviewerNickname: 'lee', createdDate: `${n === 1 ? utcDay(-1) : n === 30 ? utcDay(-21) : utcDay(-2)}T10:00:00Z`, territory: 'USA' },
            relationships: { response: { data: null } },
          },
        ],
        ...(n < 30 ? { links: { next: pageUrl(n + 1) } } : {}),
      });
    test.use({
      tauriConfig: {
        http: [
          ...PAGES.slice(1).map((n) => ({ match: `^GET ${API}/v1/apps/${APP}/customerReviews\\?cursor=p${n}&`, body: body(n) })),
          { match: `^GET ${API}/v1/apps/${APP}/customerReviews`, body: body(1) },
          ...RULES,
        ],
      },
    });

    test('a refresh reads on past 25 pages until it reaches the fortnight it reads back (the sweep)', async ({ app, page }) => {
      await connect(page);
      await app.goto();
      await app.dismissStartDialog();
      const view = await openGrowthSection(page, 'Overview');
      const lastSync = async () => (await storedMeta<number>(page, `sync:last:${APP}`)) ?? 0;
      await expect.poll(lastSync, { timeout: 90_000 }).toBeGreaterThan(0);
      // The first read, with nothing stored to reach, stops at 25 pages.
      expect(await storedReviewIds(page)).toHaveLength(25);
      const last = await lastSync();
      const asked = (await httpLog(page)).length;
      await view.locator('header').getByRole('button', { name: 'Refresh', exact: true }).click();
      await expect.poll(lastSync, { timeout: 90_000 }).toBeGreaterThan(last);
      // Before, the refresh stopped at 25 pages too, and the reviews under
      // them, still inside the fortnight, were never read.
      expect(await storedReviewIds(page)).toEqual(PAGES.map((n) => `busy-${n}`).sort());
      expect((await httpLog(page)).slice(asked).filter((request) => request.url.includes('/customerReviews'))).toHaveLength(30);
    });
  });

  test.describe('when a refresh is stopped on the second part of an App Analytics file', () => {
    // Apple splits the engagement file in two, and the second part waits, so
    // Stop comes after the first part was read.
    const ENGAGEMENT_B = tsv([
      ['Date', 'App Name', 'App Apple Identifier', 'Event', 'Page Type', 'Source Type', 'Engagement Type', 'Device', 'Platform Version', 'Territory', 'Counts', 'Unique Counts'],
      [DAY, 'Pebble Notes', APP, 'Impression', 'No page', 'App Store search', '', 'iPhone', 'iOS 19.1', 'FR', '50', '40'],
    ]);
    test.use({
      tauriConfig: {
        http: [
          {
            match: `^GET ${API}/v1/analyticsReportInstances/instance-engagement/segments`,
            body: json({
              data: [
                { type: 'analyticsReportSegments', id: 'segment-1', attributes: { url: 'https://reports.example-storage.com/engagement.csv.gz?X-Amz-Signature=abc', sizeInBytes: 200 } },
                { type: 'analyticsReportSegments', id: 'segment-1b', attributes: { url: 'https://reports.example-storage.com/engagement-b.csv.gz?X-Amz-Signature=abd', sizeInBytes: 200 } },
              ],
            }),
          },
          { match: '^GET https://reports\\.example-storage\\.com/engagement-b\\.csv\\.gz', headers: { 'content-type': 'application/octet-stream' }, bodyBase64: gzipBase64(ENGAGEMENT_B), hold: true },
          ...RULES,
        ],
      },
    });

    test('the part read before Stop is not downloaded again', async ({ app, page }) => {
      await connect(page);
      await app.goto();
      await app.dismissStartDialog();
      const view = await openGrowthSection(page, 'Overview');
      const held = () => page.evaluate(() => (window as any).__E2E_TAURI__.httpHeld.length as number);
      await expect.poll(held, { timeout: 60_000 }).toBe(1);
      const header = view.locator('header');
      await header.getByRole('button', { name: 'Stop', exact: true }).click();
      await expect(header.getByRole('button', { name: 'Refresh', exact: true })).toBeVisible({ timeout: 30_000 });
      // A part kept eight days ago by a refresh nobody came back to goes too.
      const now = await page.evaluate(() => Date.now());
      await putMeta(page, `growth:part:${APP}:v0:analytics:instance-gone:segment-gone`, { at: now - 8 * 86_400_000, value: null });

      await page.evaluate(() => {
        for (const rule of (window as any).__E2E_TAURI__.config.http) rule.hold = false;
      });
      const last = (await storedMeta<number>(page, `sync:last:${APP}`)) ?? 0;
      await header.getByRole('button', { name: 'Refresh', exact: true }).click();
      await expect.poll(async () => (await storedMeta<number>(page, `sync:last:${APP}`)) ?? 0, { timeout: 60_000 }).toBeGreaterThan(last);
      // The twelfth audit's sweep: a batch is written once all its files are
      // read, and a Stop between them meant downloading every one again.
      const files = (await httpLog(page)).filter((request) => request.url.startsWith('https://reports.example-storage.com/'));
      expect(files.map((request) => new URL(request.url).pathname)).toEqual(['/engagement.csv.gz', '/engagement-b.csv.gz', '/engagement-b.csv.gz', '/downloads.csv.gz']);
      expect(await growthMetaKeys(page, `growth:part:${APP}:`)).toEqual([]);
    });
  });

  test("a refresh stopped in another window holds the background monitor's, also when the monitor asked for the app just before the Stop", async ({ app, page }) => {
    // The monitor's first pass waits a minute and a half; the clock skips it.
    await page.clock.install();
    await connect(page);
    await app.goto();
    await app.dismissStartDialog();
    const view = await syncOnce(page);
    await backToEditor(page);
    await expect(view).toBeHidden();
    // Seven hours on, the monitor refreshes the app. Its request for the
    // app's refresh waits, as when it asks just before the user presses Stop
    // on a refresh of the app in a tab window.
    await putMeta(page, `sync:last:${APP}`, (await page.evaluate(() => Date.now())) - 7 * 3_600_000);
    await holdLockRequest(page, `osg-growth-sync:${APP}`);
    const requestsSoFar = (await httpLog(page)).length;
    await page.clock.fastForward('01:01:30');
    await expect.poll(() => lockAsked(page), { timeout: 60_000 }).toBe(true);
    // The tab window's Stop.
    await stopInAnotherWindow(page, 'sync', APP);
    await letLockGo(page);
    await page.waitForTimeout(3_000);
    // The twelfth audit's sweep: a Stop of a refresh held in its own window
    // only, and the monitor in the main window started the app again.
    const asked = (await httpLog(page)).slice(requestsSoFar).filter((request) => refreshRequest(request.url));
    expect(asked.map((request) => request.url), 'the refresh ran after the Stop').toEqual([]);
  });

  test.describe('with two apps, and a Stop in another window', () => {
    const SKETCH = '3333333333';
    test.use({
      tauriConfig: {
        http: [
          {
            match: `^GET ${API}/v1/apps\\?`,
            body: json({
              data: [
                { type: 'apps', id: APP, attributes: { name: 'Pebble Notes', bundleId: 'com.example.pebble', sku: 'PEBBLE', primaryLocale: 'en-US' } },
                { type: 'apps', id: SKETCH, attributes: { name: 'Pebble Sketch', bundleId: 'com.example.sketch', sku: 'SKETCH', primaryLocale: 'en-US' } },
              ],
            }),
          },
          ...RULES,
        ],
      },
    });

    async function pick(view: ReturnType<Page['getByTestId']>, page: Page, name: string) {
      await view.getByRole('combobox', { name: 'App' }).click();
      await page.getByRole('option', { name }).click();
      await expect(view.getByRole('combobox', { name: 'App' })).toContainText(name);
    }

    const synced = (page: Page, appId: string) => expect.poll(async () => (await storedMeta<number>(page, `sync:last:${appId}`)) ?? 0, { timeout: 90_000 }).toBeGreaterThan(0);

    test('a refresh the app view starts on its own waits, also when the view asked just before the Stop', async ({ app, page }) => {
      await connect(page);
      await app.goto();
      await app.dismissStartDialog();
      const view = await openGrowthSection(page, 'Overview');
      await expect(view.getByRole('combobox', { name: 'App' })).toContainText('Pebble Notes');
      await synced(page, APP);
      // Pebble Sketch was never refreshed, so picking it starts its first
      // refresh. Its request waits, as one does that came just before the
      // user pressed Stop on a refresh of the app in another window.
      await holdLockRequest(page, `osg-growth-sync:${SKETCH}`);
      await pick(view, page, 'Pebble Sketch');
      await expect.poll(() => lockAsked(page), { timeout: 30_000 }).toBe(true);
      await stopInAnotherWindow(page, 'sync', SKETCH);
      await letLockGo(page);
      await page.waitForTimeout(3_000);
      // The twelfth audit's sweep: a Stop of a refresh held in its own window only.
      const asked = (await httpLog(page)).filter((request) => request.url.includes(`/v1/apps/${SKETCH}/`));
      expect(asked.map((request) => request.url), 'the refresh ran after the Stop').toEqual([]);
      await expect(view.locator('header').getByRole('button', { name: 'Refresh', exact: true })).toBeVisible();
    });

    test("Today's refresh of an app whose numbers got old waits, also when Today asked just before the Stop", async ({ app, page }) => {
      await connect(page);
      await app.goto();
      await app.dismissStartDialog();
      const view = await openGrowthSection(page, 'Overview');
      await expect(view.getByRole('combobox', { name: 'App' })).toContainText('Pebble Notes');
      await synced(page, APP);
      await pick(view, page, 'Pebble Sketch');
      await synced(page, SKETCH);
      await pick(view, page, 'Pebble Notes');
      // Seven hours on for Pebble Sketch only, after a reload, which forgets
      // this window's own attempts: Today refreshes it when it shows. The app
      // view's own app, Pebble Notes, is up to date, so only Today asks.
      await putMeta(page, `sync:last:${SKETCH}`, (await page.evaluate(() => Date.now())) - 7 * 3_600_000);
      await app.goto();
      await app.dismissStartDialog();
      await holdLockRequest(page, `osg-growth-sync:${SKETCH}`);
      const requestsSoFar = (await httpLog(page)).length;
      const today = await openGrowth(page);
      await expect.poll(() => lockAsked(page), { timeout: 60_000 }).toBe(true);
      await stopInAnotherWindow(page, 'sync', SKETCH);
      await letLockGo(page);
      await page.waitForTimeout(3_000);
      const asked = (await httpLog(page)).slice(requestsSoFar).filter((request) => request.url.includes(`/v1/apps/${SKETCH}/`));
      expect(asked.map((request) => request.url), 'the refresh ran after the Stop').toEqual([]);
      await expect(today.locator('header').getByRole('button', { name: 'Refresh all', exact: true })).toBeVisible();
    });

    // The thirteenth audit: a refresh held for a Stop counted as the window's
    // attempt, so once the Stop's hour was up the app waited another hour.
    const sketchAsked = async (page: Page, from = 0) =>
      (await httpLog(page)).slice(from).filter((request) => request.url.includes(`/v1/apps/${SKETCH}/`)).length;
    /** A refresh of Pebble Sketch stopped in another window, whose hour is up `inMs` from now. Its end, at the page's time. */
    async function stopEndingIn(page: Page, inMs: number): Promise<number> {
      const now = await page.evaluate(() => Date.now());
      await putMeta(page, `growth:stopped:sync:${SKETCH}`, now - 3_600_000 + inMs);
      return now + inMs;
    }

    test('a refresh the app view held for a Stop in another window starts when that hour is up', async ({ app, page }) => {
      await connect(page);
      await app.goto();
      await app.dismissStartDialog();
      const view = await openGrowthSection(page, 'Overview');
      await expect(view.getByRole('combobox', { name: 'App' })).toContainText('Pebble Notes');
      await synced(page, APP);
      // Pebble Sketch was never refreshed, so picking it starts its first refresh.
      const ends = await stopEndingIn(page, 15_000);
      await pick(view, page, 'Pebble Sketch');
      await page.waitForTimeout(2_000);
      expect(await page.evaluate(() => Date.now()), 'the app was picked after the hour was up').toBeLessThan(ends);
      expect(await sketchAsked(page), 'the refresh ran while the Stop held').toBe(0);
      await expect.poll(() => sketchAsked(page), { timeout: 45_000, message: 'the refresh did not start when the hour was up' }).toBeGreaterThan(0);
    });

    test("Today's refresh held for a Stop in another window starts when that hour is up", async ({ app, page }) => {
      await connect(page);
      await app.goto();
      await app.dismissStartDialog();
      const view = await openGrowthSection(page, 'Overview');
      await expect(view.getByRole('combobox', { name: 'App' })).toContainText('Pebble Notes');
      await synced(page, APP);
      await pick(view, page, 'Pebble Sketch');
      await synced(page, SKETCH);
      await pick(view, page, 'Pebble Notes');
      // Seven hours on for Pebble Sketch only, after a reload, which forgets
      // this window's own attempts: Today refreshes it when it shows.
      await putMeta(page, `sync:last:${SKETCH}`, (await page.evaluate(() => Date.now())) - 7 * 3_600_000);
      const ends = await stopEndingIn(page, 30_000);
      await app.goto();
      await app.dismissStartDialog();
      const requestsSoFar = (await httpLog(page)).length;
      const today = await openGrowth(page);
      await expect(today.locator('header').getByRole('button', { name: 'Refresh all', exact: true })).toBeVisible();
      await page.waitForTimeout(2_000);
      expect(await page.evaluate(() => Date.now()), 'Today showed after the hour was up').toBeLessThan(ends);
      expect(await sketchAsked(page, requestsSoFar), 'the refresh ran while the Stop held').toBe(0);
      await expect.poll(() => sketchAsked(page, requestsSoFar), { timeout: 60_000, message: 'the refresh did not start when the hour was up' }).toBeGreaterThan(0);
    });

    // The fourteenth audit: a Stop in this window counts as an attempt too,
    // so neither screen read the Stop's hour, and each waited for its
    // ten-minute tick. Today also dropped the look at the end of the hour
    // when another app was refreshing then.
    /** Apple keeps its answers about the app until letGoOf(): a refresh of it runs on and waits. */
    const holdApp = (page: Page, appId: string) =>
      page.evaluate(
        ({ api, appId }) => {
          (window as any).__E2E_TAURI__.config.http.unshift({
            match: `^GET ${api}/v1/apps/${appId}/`,
            status: 404,
            body: JSON.stringify({ errors: [{ status: '404', code: 'NOT_FOUND', title: 'Not found' }] }),
            hold: true,
          });
        },
        { api: API, appId }
      );
    const letGoOf = (page: Page, appId: string) =>
      page.evaluate((appId) => {
        const tauri = (window as any).__E2E_TAURI__;
        for (const rule of tauri.config.http) if (String(rule.match).includes(`/v1/apps/${appId}/`)) rule.hold = false;
        tauri.releaseHttp();
      }, appId);
    const heldCount = (page: Page) => page.evaluate(() => (window as any).__E2E_TAURI__.httpHeld.length as number);
    /** Half a minute before the hour of a Stop at `stoppedAt` is up, then a minute and a half on, at the page's time. */
    async function pastTheHour(page: Page, stoppedAt: number, asked: number) {
      await page.clock.pauseAt(stoppedAt + 3_600_000 - 30_000);
      expect(await sketchAsked(page), 'the refresh ran while the Stop held').toBe(asked);
      await page.clock.runFor(90_000);
      await page.clock.resume();
    }

    test('a refresh the app view held for a Stop in this window starts when that hour is up', async ({ app, page }) => {
      // The hour goes by on the page's clock.
      await page.clock.install();
      await connect(page);
      await app.goto();
      await app.dismissStartDialog();
      const view = await openGrowthSection(page, 'Overview');
      await expect(view.getByRole('combobox', { name: 'App' })).toContainText('Pebble Notes');
      await synced(page, APP);
      // Pebble Sketch was never refreshed, so picking it starts its first
      // refresh, which waits on Apple until the user presses Stop.
      await holdApp(page, SKETCH);
      await pick(view, page, 'Pebble Sketch');
      await expect.poll(() => heldCount(page), { timeout: 30_000 }).toBeGreaterThan(0);
      const header = view.locator('header');
      await header.getByRole('button', { name: 'Stop', exact: true }).click();
      const stoppedAt = await page.evaluate(() => Date.now());
      await expect(header.getByRole('button', { name: 'Refresh', exact: true })).toBeVisible({ timeout: 10_000 });
      await letGoOf(page, SKETCH);
      const asked = await sketchAsked(page);
      await pastTheHour(page, stoppedAt, asked);
      // Before, nothing looked again until the view's ten-minute tick, nine minutes on.
      await expect.poll(() => sketchAsked(page), { timeout: 15_000, message: 'the refresh did not start when the hour was up' }).toBeGreaterThan(asked);
    });

    test("Today's refresh held for a Stop in this window starts when that hour is up", async ({ app, page }) => {
      await page.clock.install();
      await connect(page);
      await app.goto();
      await app.dismissStartDialog();
      const view = await openGrowthSection(page, 'Overview');
      await expect(view.getByRole('combobox', { name: 'App' })).toContainText('Pebble Notes');
      await synced(page, APP);
      await pick(view, page, 'Pebble Sketch');
      await synced(page, SKETCH);
      await pick(view, page, 'Pebble Notes');
      // Seven hours on for Pebble Sketch only, after a reload, which forgets
      // this window's own attempts: Today refreshes it when it shows, and the
      // refresh waits on Apple until the user presses Stop.
      await putMeta(page, `sync:last:${SKETCH}`, (await page.evaluate(() => Date.now())) - 7 * 3_600_000);
      await app.goto();
      await app.dismissStartDialog();
      await holdApp(page, SKETCH);
      const today = await openGrowth(page);
      await expect.poll(() => heldCount(page), { timeout: 60_000 }).toBeGreaterThan(0);
      const header = today.locator('header');
      await header.getByRole('button', { name: 'Stop', exact: true }).click();
      const stoppedAt = await page.evaluate(() => Date.now());
      await expect(header.getByRole('button', { name: 'Refresh all', exact: true })).toBeVisible({ timeout: 10_000 });
      await letGoOf(page, SKETCH);
      const asked = await sketchAsked(page);
      await pastTheHour(page, stoppedAt, asked);
      await expect.poll(() => sketchAsked(page), { timeout: 15_000, message: 'the refresh did not start when the hour was up' }).toBeGreaterThan(asked);
    });

    test("Today does not start an app again on its own as the user's refresh of it ends", async ({ app, page }) => {
      // Two first refreshes, a reload and a hold of 45 seconds.
      test.setTimeout(180_000);
      await connect(page);
      await app.goto();
      await app.dismissStartDialog();
      const view = await openGrowthSection(page, 'Overview');
      await expect(view.getByRole('combobox', { name: 'App' })).toContainText('Pebble Notes');
      await synced(page, APP);
      await pick(view, page, 'Pebble Sketch');
      await synced(page, SKETCH);
      await pick(view, page, 'Pebble Notes');
      // Seven hours on for Pebble Sketch, which a Stop in another window
      // holds for 45 more seconds, so Today leaves it alone when it shows.
      await putMeta(page, `sync:last:${SKETCH}`, (await page.evaluate(() => Date.now())) - 7 * 3_600_000);
      const ends = await stopEndingIn(page, 45_000);
      await app.goto();
      await app.dismissStartDialog();
      await holdApp(page, SKETCH);
      const today = await openGrowth(page);
      expect(await page.evaluate(() => Date.now()), 'Today showed after the hour was up').toBeLessThan(ends - 5_000);
      // The user refreshes every app. Pebble Sketch comes last, and its
      // refresh waits on Apple until the hour is up.
      await today.locator('header').getByRole('button', { name: 'Refresh all', exact: true }).click();
      await expect.poll(() => heldCount(page), { timeout: 30_000 }).toBeGreaterThan(0);
      await page.waitForTimeout(Math.max(0, ends - (await page.evaluate(() => Date.now()))) + 2_000);
      const last = (await storedMeta<number>(page, `sync:last:${SKETCH}`)) ?? 0;
      await letGoOf(page, SKETCH);
      await expect.poll(async () => (await storedMeta<number>(page, `sync:last:${SKETCH}`)) ?? 0, { timeout: 30_000 }).toBeGreaterThan(last);
      await page.waitForTimeout(5_000);
      // Today looks again as a refresh ends, before its copy of the numbers
      // is read again, so the app it had just refreshed looked due.
      const reads = (await httpLog(page)).filter((request) => request.url.includes(`/v1/apps/${SKETCH}/customerReviews`));
      expect(reads, 'Today refreshed the app a second time').toHaveLength(1);
    });

    test.describe('and a third app, never refreshed', () => {
      const WRITE = '4444444444';
      test.use({
        tauriConfig: {
          http: [
            {
              match: `^GET ${API}/v1/apps\\?`,
              body: json({
                data: [
                  { type: 'apps', id: APP, attributes: { name: 'Pebble Notes', bundleId: 'com.example.pebble', sku: 'PEBBLE', primaryLocale: 'en-US' } },
                  { type: 'apps', id: SKETCH, attributes: { name: 'Pebble Sketch', bundleId: 'com.example.sketch', sku: 'SKETCH', primaryLocale: 'en-US' } },
                  { type: 'apps', id: WRITE, attributes: { name: 'Pebble Write', bundleId: 'com.example.write', sku: 'WRITE', primaryLocale: 'en-US' } },
                ],
              }),
            },
            ...RULES,
          ],
        },
      });

      test("Today looks again when another app's refresh ends, if a Stop's hour was up while it ran", async ({ app, page }) => {
        // Two first refreshes, a reload and a hold of 40 seconds.
        test.setTimeout(180_000);
        await connect(page);
        await app.goto();
        await app.dismissStartDialog();
        const view = await openGrowthSection(page, 'Overview');
        await expect(view.getByRole('combobox', { name: 'App' })).toContainText('Pebble Notes');
        await synced(page, APP);
        await pick(view, page, 'Pebble Sketch');
        await synced(page, SKETCH);
        await pick(view, page, 'Pebble Notes');
        // Seven hours on for Pebble Sketch, which a Stop in another window holds for 40 more seconds.
        await putMeta(page, `sync:last:${SKETCH}`, (await page.evaluate(() => Date.now())) - 7 * 3_600_000);
        const ends = await stopEndingIn(page, 40_000);
        await app.goto();
        await app.dismissStartDialog();
        await holdApp(page, WRITE);
        const requestsSoFar = (await httpLog(page)).length;
        const today = await openGrowth(page);
        // Pebble Write was never refreshed, so its row offers Refresh, and its refresh waits on Apple.
        await today.locator(`[data-app-id="${WRITE}"]`).getByRole('button', { name: 'Refresh', exact: true }).click();
        await expect.poll(() => heldCount(page), { timeout: 30_000 }).toBeGreaterThan(0);
        // The hour is up while Pebble Write still refreshes.
        await page.waitForTimeout(Math.max(0, ends - (await page.evaluate(() => Date.now()))) + 3_000);
        expect(await sketchAsked(page, requestsSoFar), 'the refresh ran beside another one').toBe(0);
        await letGoOf(page, WRITE);
        // Before, the look at the end of the hour came while Pebble Write
        // refreshed and was dropped, and Today waited for its ten-minute tick.
        await expect.poll(() => sketchAsked(page, requestsSoFar), { timeout: 30_000, message: 'the refresh did not start when the other one ended' }).toBeGreaterThan(0);
      });
    });
  });
});
