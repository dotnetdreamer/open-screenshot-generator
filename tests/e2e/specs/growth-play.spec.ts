import { generateKeyPairSync } from 'node:crypto';
import { test, expect, type Page } from '../fixtures/test';
import type { TauriHttpRule } from '../fixtures/tauri-runtime';
import type { TauriHarness } from '../fixtures/tauri';
import { FakeAppStore, playListing, playShot, type PlayListing } from '../helpers/appStore';
import { TEST_ACCOUNT_RULES, TEST_APP, TEST_KEY, backToEditor, growthMetaKeys, openGrowth, openGrowthSection, putGrowthRows, section } from '../helpers/growth';

// Growth for a Google Play app on the desktop build, against answers shaped
// like Google's: a service account token, the store page read through an
// edit (opened, read and deleted), the Reviews API, and the monthly report
// files in Cloud Storage, written as Google writes them (UTF-16 with a byte
// order mark) with the headers seen in real buckets. tauri-plugin-http is
// answered by the harness, so nothing leaves the machine.

test.skip(({ isDesktop }) => !isDesktop, 'Google Play is reached through the desktop shell only');

const PACKAGE = 'com.example.pebble';
const APP_ID = `play:${PACKAGE}`;
const BUCKET = 'pubsite_prod_rev_01234567890987654321';

function escape(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const API = `https://androidpublisher\\.googleapis\\.com/androidpublisher/v3/applications/${escape(PACKAGE)}`;
const STORAGE = `https://storage\\.googleapis\\.com/storage/v1/b/${BUCKET}`;

function utcDay(offset: number): string {
  return new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
}

/** The day the report files have reached: Google posts each day about a week late. */
const DAY = utcDay(-8);
const MONTH = DAY.slice(0, 7).replace('-', '');
const NEXT_MONTH = new Date(Date.UTC(Number(DAY.slice(0, 4)), Number(DAY.slice(5, 7)), 1)).toISOString().slice(0, 7).replace('-', '');

/** A 1x1 PNG, standing in for the images Play Console hands out. */
const PIXEL_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const PIXEL = `data:image/png;base64,${PIXEL_BASE64}`;
/** Where Play Console's images live. Its server refuses the web view's own requests, so the app fetches them. */
const IMAGE = (name: string) => `https://lh3.googleusercontent.com/e2e-${name}`;

const PRIVATE_KEY = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const SERVICE_ACCOUNT = JSON.stringify({
  type: 'service_account',
  project_id: 'pebble-play',
  client_email: 'growth@pebble-play.iam.gserviceaccount.com',
  private_key: PRIVATE_KEY,
  token_uri: 'https://oauth2.googleapis.com/token',
});

function cell(value: string): string {
  return /[",\n\r]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

/** A report file as Google writes it: UTF-16LE with a byte order mark and CRLF line ends. */
function reportFile(rows: string[][]): string {
  const text = rows.map((row) => row.map(cell).join(',')).join('\r\n') + '\r\n';
  return Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')]).toString('base64');
}

const FILES: Record<string, string> = {
  [`stats/installs/installs_${PACKAGE}_${MONTH}_country.csv`]: reportFile([
    ['Date', 'Package name', 'Country', 'Daily Device Installs', 'Daily Device Uninstalls', 'Daily Device Upgrades', 'Total User Installs', 'Daily User Installs', 'Daily User Uninstalls', 'Active Device Installs', 'Install events', 'Update events', 'Uninstall events'],
    [DAY, PACKAGE, 'US', '33', '0', '0', '0', '30', '4', '1200', '34', '50', '5'],
    [DAY, PACKAGE, 'DE', '11', '0', '0', '0', '10', '1', '400', '11', '5', '1'],
  ]),
  [`stats/store_performance/store_performance_${PACKAGE}_${MONTH}_country.csv`]: reportFile([
    ['Date', 'Package name', 'Country / region', 'Store listing acquisitions', 'Store listing visitors', 'Store listing conversion rate'],
    [DAY, PACKAGE, 'US', '30', '300', '0.1'],
    [DAY, PACKAGE, 'DE', '10', '100', '0.1'],
  ]),
  [`stats/store_performance/store_performance_${PACKAGE}_${MONTH}_traffic_source.csv`]: reportFile([
    ['Date', 'Package name', 'Traffic source', 'Search term', 'UTM source', 'UTM campaign', 'Store listing acquisitions', 'Store listing visitors', 'Store listing conversion rate'],
    [DAY, PACKAGE, 'Google Play search', 'notes', 'No UTM source specified', 'No UTM campaign specified', '25', '250', '0.1'],
    // Google files every search but one for the app's own name under Explore.
    [DAY, PACKAGE, 'Google Play explore', 'note taking', 'No UTM source specified', 'No UTM campaign specified', '6', '60', '0.1'],
    [DAY, PACKAGE, 'Google Play explore', 'No search terms specified', 'No UTM source specified', 'No UTM campaign specified', '9', '90', '0.1'],
  ]),
  [`stats/ratings/ratings_${PACKAGE}_${MONTH}_overview.csv`]: reportFile([
    ['Date', 'Package Name', 'Daily Average Rating', 'Total Average Rating'],
    [DAY, PACKAGE, '4.00', '4.31'],
  ]),
  [`stats/ratings/ratings_${PACKAGE}_${MONTH}_country.csv`]: reportFile([
    ['Date', 'Package Name', 'Country', 'Daily Average Rating', 'Total Average Rating'],
    [DAY, PACKAGE, 'US', '4.00', '4.40'],
    [DAY, PACKAGE, 'DE', '0.0', '3.90'],
  ]),
  [`reviews/reviews_${PACKAGE}_${MONTH}.csv`]: reportFile([
    ['Package Name', 'App Version Code', 'App Version Name', 'Reviewer Language', 'Device', 'Review Submit Date and Time', 'Review Submit Millis Since Epoch', 'Review Last Update Date and Time', 'Review Last Update Millis Since Epoch', 'Star Rating', 'Review Title', 'Review Text', 'Developer Reply Date and Time', 'Developer Reply Millis Since Epoch', 'Developer Reply Text', 'Review Link'],
    [PACKAGE, '30', '3.0', 'de', 'pixel8', `${DAY}T09:00:00Z`, String(Date.parse(`${DAY}T09:00:00Z`)), `${DAY}T09:00:00Z`, String(Date.parse(`${DAY}T09:00:00Z`)), '4', '', 'Gute App,\nnur die Suche fehlt.', `${DAY}T12:00:00Z`, String(Date.parse(`${DAY}T12:00:00Z`)), 'Danke, die Suche kommt.', `https://play.google.com/console/developers/1/app/2/user-feedback/review-details?reviewId=gp:old-1&corpus=PUBLISHED_REVIEWS`],
    [PACKAGE, '30', '3.0', 'en', 'pixel8', `${DAY}T10:00:00Z`, String(Date.parse(`${DAY}T10:00:00Z`)), `${DAY}T10:00:00Z`, String(Date.parse(`${DAY}T10:00:00Z`)), '5', '', '', '', '', '', ''],
  ]),
};

const json = (value: unknown) => JSON.stringify(value);
const now = Math.floor(Date.now() / 1000);

/**
 * The report bucket holding `files`: one listing per folder, then each file's
 * download. `updated` gives a file a later change time, and a file named in
 * `failing` answers 500, as Cloud Storage sometimes does.
 */
function storageRules(files: Record<string, string>, updated: Record<string, string> = {}, failing: string[] = []): TauriHttpRule[] {
  return [
    ...['stats/installs/', 'stats/store_performance/', 'stats/ratings/', 'reviews/'].map((folder) => ({
      match: `^GET ${STORAGE}/o\\?prefix=${escape(encodeURIComponent(folder))}`,
      body: json({
        kind: 'storage#objects',
        items: [
          ...Object.keys(files)
            .filter((name) => name.startsWith(folder))
            .map((name) => ({ name, updated: updated[name] ?? `${DAY}T23:00:00Z`, size: '4096' })),
          // A breakdown Growth does not read.
          ...(folder === 'stats/installs/' ? [{ name: `stats/installs/installs_${PACKAGE}_${MONTH}_device.csv`, updated: `${DAY}T23:00:00Z`, size: '100' }] : []),
        ],
      }),
    })),
    ...Object.entries(files).map(([name, bodyBase64]): TauriHttpRule => {
      const match = `^GET ${STORAGE}/o/${escape(encodeURIComponent(name))}\\?alt=media$`;
      return failing.includes(name)
        ? { match, status: 500, body: json({ error: { code: 500, message: 'Backend Error' } }) }
        : { match, headers: { 'content-type': 'text/csv; charset=utf-16le' }, bodyBase64 };
    }),
  ];
}

const RULES: TauriHttpRule[] = [
  { match: '^POST https://oauth2\\.googleapis\\.com/token$', body: json({ access_token: 'ya29.test-token', expires_in: 3600, token_type: 'Bearer' }) },
  // The store page, through an edit that is deleted again.
  { match: `^POST ${API}/edits$`, body: json({ id: 'edit-1', expiryTimeSeconds: String(now + 3600) }) },
  { match: `^GET ${API}/edits/edit-1/details$`, body: json({ defaultLanguage: 'en-US', contactEmail: 'hi@example.com' }) },
  {
    match: `^GET ${API}/edits/edit-1/listings$`,
    body: json({
      kind: 'androidpublisher#listingsListResponse',
      listings: [
        { language: 'en-US', title: 'Pebble Notes', shortDescription: 'Calm notes and lists', fullDescription: 'Pebble keeps your notes in one calm place.' },
        { language: 'de-DE', title: 'Pebble Notizen', shortDescription: '', fullDescription: 'Pebble bewahrt deine Notizen an einem ruhigen Ort auf.' },
      ],
    }),
  },
  { match: `^GET ${API}/edits/edit-1/listings/en-US/phoneScreenshots$`, body: json({ images: ['s1', 's2', 's3', 's4'].map((id) => ({ id, url: IMAGE(id) })) }) },
  { match: `^GET ${API}/edits/edit-1/listings/de-DE/phoneScreenshots$`, body: json({}) },
  { match: `^GET ${API}/edits/edit-1/listings/en-US/icon$`, body: json({ images: [{ id: 'i1', url: IMAGE('icon') }] }) },
  // Answered through tauri-plugin-http only: the browser's own request for this host is aborted offline.
  { match: '^GET https://lh3\\.googleusercontent\\.com/e2e-', headers: { 'content-type': 'image/png' }, bodyBase64: PIXEL_BASE64 },
  { match: `^DELETE ${API}/edits/edit-1$`, body: '' },
  // A store page change the user applies.
  { match: `^PATCH ${API}/edits/edit-1/listings/en-US$`, body: json({ language: 'en-US' }) },
  { match: `^POST ${API}/edits/edit-1:validate$`, body: json({ id: 'edit-1' }) },
  { match: `^POST ${API}/edits/edit-1:commit$`, body: json({ id: 'edit-1' }) },
  // Reviews written or changed in the last week, and a reply.
  {
    match: `^GET ${API}/reviews\\?`,
    body: json({
      reviews: [
        {
          reviewId: 'gp:new-1',
          authorName: 'Kai',
          comments: [{ userComment: { text: 'Lost my notes\tThe sync deleted a week of notes.', starRating: 1, lastModified: { seconds: String(now - 3600) }, reviewerLanguage: 'en_GB', appVersionName: '3.0' } }],
        },
      ],
      tokenPagination: {},
    }),
  },
  {
    match: `^POST ${API}/reviews/gp%3Anew-1:reply$`,
    body: json({ result: { replyText: 'Sorry about that. Version 3.1 fixes the sync.', lastEdited: { seconds: String(now) } } }),
  },
  // The monthly report files: one listing per folder, then each file.
  ...storageRules(FILES),
];

test.use({ tauriConfig: { http: RULES } });

async function connect(page: Page, settings: Record<string, unknown> = {}) {
  await page.evaluate(
    ({ serviceAccountJson, packageName, settings, bucket }) => {
      localStorage.setItem('open-screenshot-generator.store-credentials', JSON.stringify({ playstore: { serviceAccountJson, packageName } }));
      localStorage.setItem('open-screenshot-generator.growth', JSON.stringify({ playReportsUri: `gs://${bucket}/stats/installs/`, ...settings }));
    },
    { serviceAccountJson: SERVICE_ACCOUNT, packageName: PACKAGE, settings, bucket: BUCKET }
  );
}

interface Request {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: string | null;
}

function requests(page: Page): Promise<Request[]> {
  return page.evaluate(() => (window as unknown as { __E2E_TAURI__: { httpRequests: Request[] } }).__E2E_TAURI__.httpRequests);
}

/** The harness's answers from now on: `rules` in place of the ones it has. */
async function useRules(page: Page, rules: TauriHttpRule[]): Promise<void> {
  await page.evaluate((next) => {
    (window as unknown as { __E2E_TAURI__: { config: { http: unknown[] } } }).__E2E_TAURI__.config.http = next;
  }, rules);
}

/** The answers, with the report file `name`'s download held until releaseHeld(). */
function holdingFile(name: string): TauriHttpRule[] {
  const others = RULES.filter((rule) => !rule.match.startsWith(`^GET ${STORAGE}`));
  const file = escape(encodeURIComponent(name));
  return [...others, ...storageRules(FILES).map((rule) => (rule.match.includes(file) ? { ...rule, hold: true } : rule))];
}

function heldCount(page: Page): Promise<number> {
  return page.evaluate(() => (window as unknown as { __E2E_TAURI__: { httpHeld: unknown[] } }).__E2E_TAURI__.httpHeld.length);
}

/** Answers held go on held no more, for the next refresh. */
async function releaseHeld(page: Page): Promise<void> {
  await page.evaluate(() => {
    for (const rule of (window as unknown as { __E2E_TAURI__: { config: { http: Array<{ hold?: boolean }> } } }).__E2E_TAURI__.config.http) rule.hold = false;
  });
}

async function downloads(page: Page, name: string): Promise<number> {
  return (await requests(page)).filter((request) => request.url.includes(encodeURIComponent(name)) && request.url.endsWith('?alt=media')).length;
}

/**
 * Open Growth and wait for the first sync to end. The report files' ratings
 * line is not its last step: the app's own Google Play pages are read after
 * it, so the sync is over when the header offers Refresh again.
 */
async function syncOnce(page: Page) {
  const view = await openGrowth(page);
  await section(view, 'Setup').click();
  await expect(view.getByText('4.3 stars on average, ratings from 2 countries')).toBeVisible({ timeout: 90_000 });
  await expect(view.locator('header').getByRole('button', { name: 'Refresh', exact: true })).toBeVisible({ timeout: 90_000 });
  return view;
}

/** Put a timeline event in the growth database before the app reads it, as the upload dialog would have. */
async function seedEvent(page: Page, event: Record<string, unknown>) {
  await putGrowthRows(page, { events: [event] });
}

async function readEvent(page: Page, id: string): Promise<Record<string, unknown> | undefined> {
  return page.evaluate(async (id) => {
    const open = indexedDB.open('OpenScreenshotGeneratorGrowth');
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    const request = db.transaction('events').objectStore('events').get(id);
    const row = await new Promise<Record<string, unknown> | undefined>((resolve, reject) => {
      request.onsuccess = () => resolve(request.result as Record<string, unknown> | undefined);
      request.onerror = () => reject(request.error);
    });
    db.close();
    return row;
  }, id);
}

/** A row of the growth database, as the app stored it. */
async function readRow(page: Page, store: string, key: string): Promise<Record<string, unknown> | undefined> {
  return page.evaluate(
    async ({ store, key }) => {
      const open = indexedDB.open('OpenScreenshotGeneratorGrowth');
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        open.onsuccess = () => resolve(open.result);
        open.onerror = () => reject(open.error);
      });
      const request = db.transaction(store).objectStore(store).get(key);
      const row = await new Promise<Record<string, unknown> | undefined>((resolve, reject) => {
        request.onsuccess = () => resolve(request.result as Record<string, unknown> | undefined);
        request.onerror = () => reject(request.error);
      });
      db.close();
      return row;
    },
    { store, key }
  );
}

let mcpCalls = 0;

async function mcpCall(tauri: TauriHarness, name: string, args: Record<string, unknown>) {
  const id = ++mcpCalls;
  const callId = `growth-play-call-${id}`;
  await tauri.emitFromBackend('abs-mcp-request', {
    callId,
    nonce: 'e2e-bridge-nonce',
    agent: true,
    message: { jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } },
  });
  const reply = async () => (await tauri.callsTo('abs_mcp_respond')).find((call) => call.args.callId === callId);
  await expect.poll(async () => !!(await reply()), { timeout: 30_000, message: `${name} was never answered` }).toBe(true);
  const response = (await reply())!.args.response as { result?: { isError?: boolean; content?: Array<{ text?: string }> } };
  return { isError: response.result?.isError === true, text: response.result?.content?.[0]?.text ?? '' };
}

test.describe('growth on Google Play', () => {
  test('a sync reads the store page, the reviews and the report files, and every screen uses Google Play numbers', async ({ app, page, tauri }) => {
    await connect(page);
    await app.goto();
    await app.dismissStartDialog();

    const view = await openGrowthSection(page, 'Overview');
    // Named after its package until the store page has been read, then after its title.
    await expect(view.getByRole('combobox', { name: 'App' })).toContainText(/Pebble Notes|com\.example\.pebble/);

    const setup = await syncOnce(page);
    await expect(view.getByRole('combobox', { name: 'App' })).toContainText('Pebble Notes');
    await expect(setup.getByRole('heading', { name: 'Data from Google' })).toBeVisible();
    await expect(setup.getByText('2 languages')).toBeVisible();
    await expect(setup.getByText('2 written reviews', { exact: true })).toBeVisible();
    await expect(setup.getByText(/^Numbers up to /)).toBeVisible();
    await expect(setup.getByText(/Sales and Trends/)).toHaveCount(0);
    await expect(setup.getByRole('textbox', { name: 'Cloud Storage URI' })).toHaveValue(`gs://${BUCKET}/stats/installs/`);

    await section(view, 'Overview').click();
    await expect(view.getByRole('button', { name: /^Page visits 400/ })).toBeVisible();
    await expect(view.getByRole('button', { name: /^Download rate 10\.0%/ })).toBeVisible();
    await expect(view.getByRole('button', { name: /^New downloads 40/ })).toBeVisible();
    await expect(view.getByRole('button', { name: /^Updates 55/ })).toBeVisible();
    await expect(view.getByRole('button', { name: /^Rating 4\.3 Average of all ratings/ })).toBeVisible();
    await expect(view.getByRole('button', { name: /^Times seen/ })).toHaveCount(0);
    await expect(view.getByRole('button', { name: /^Earnings/ })).toHaveCount(0);
    await expect(view.getByText('Google Play search')).toBeVisible();

    await section(view, 'Countries').click();
    await expect(view.getByRole('button', { name: 'Sort by Page visits' })).toBeVisible();
    await expect(view.getByRole('button', { name: 'Sort by Times seen' })).toHaveCount(0);
    // Page visits, the download rate from them, downloads, and the main language the store page has.
    await expect(view.getByRole('row', { name: /^GermanyDE 100 10\.0% 10 German$/ })).toBeVisible();
    await expect(view.getByRole('row', { name: /^United StatesUS 300 10\.0% 30 English$/ })).toBeVisible();

    await section(view, 'Store page').click();
    await expect(view.getByText('Google Play store page')).toBeVisible();
    // Google Play's three fields, by Google's names, and nothing Apple has.
    await expect(view.getByRole('textbox', { name: 'Title' })).toHaveValue('Pebble Notes');
    await expect(view.getByRole('textbox', { name: 'Short description' })).toHaveValue('Calm notes and lists');
    await expect(view.getByRole('textbox', { name: 'Full description' })).toHaveValue('Pebble keeps your notes in one calm place.');
    await expect(view.locator('#growth-field-keywords')).toHaveCount(0);
    await expect(view.locator('#growth-field-promotionalText')).toHaveCount(0);
    await expect(view.getByRole('checkbox', { name: 'Short description' })).toBeChecked();
    await expect(view.getByText('Your phone screenshots in Play Console')).toBeVisible();
    const shots = view.getByRole('img', { name: /^Live screenshot / });
    await expect(shots).toHaveCount(4);
    // Each one fetched by the app and shown from memory, so each has pixels.
    await expect
      .poll(() => shots.evaluateAll((images) => images.map((image) => (image as HTMLImageElement).naturalWidth > 0 && (image as HTMLImageElement).src.startsWith('blob:'))))
      .toEqual([true, true, true, true]);
    await view.getByRole('tab', { name: /German/ }).click();
    await expect(view.getByText('No short description')).toBeVisible();

    await section(view, 'Reviews').click();
    // The review with a reply is under Replied, not To do.
    await view.getByRole('button', { name: /^All reviews/ }).click();
    await expect(view.locator('[data-review-id="gp:old-1"]')).toContainText('nur die Suche fehlt.');
    await expect(view.locator('[data-review-id="gp:old-1"]')).toContainText('Danke, die Suche kommt.');
    await expect(view.locator('[data-review-id="gp:new-1"]')).toContainText('in British English');
    await expect(view.getByRole('combobox', { name: 'Filter by language' })).toBeVisible();

    const sent = await requests(page);
    const toGoogle = sent.filter((request) => /^https:\/\/(androidpublisher|storage)\.googleapis\.com\//.test(request.url));
    expect(toGoogle.length).toBeGreaterThan(15);
    for (const request of toGoogle) expect(request.headers.authorization).toBe('Bearer ya29.test-token');
    // One token for the Play API and for reading the report files.
    const token = sent.find((request) => request.url === 'https://oauth2.googleapis.com/token');
    const assertion = new URLSearchParams(token!.body!).get('assertion')!;
    const claims = JSON.parse(Buffer.from(assertion.split('.')[1], 'base64url').toString());
    // One token for the Play Developer API, the report files and Android vitals (app health).
    expect(claims.scope).toBe('https://www.googleapis.com/auth/androidpublisher https://www.googleapis.com/auth/devstorage.read_only https://www.googleapis.com/auth/playdeveloperreporting');
    expect(claims.iss).toBe('growth@pebble-play.iam.gserviceaccount.com');
    // The store page was read through an edit that was deleted again, never committed.
    const opened = sent.filter((request) => request.method === 'POST' && /\/edits$/.test(request.url)).length;
    const deleted = sent.filter((request) => request.method === 'DELETE' && /\/edits\/edit-1$/.test(request.url)).length;
    expect(opened).toBeGreaterThan(0);
    expect(deleted).toBe(opened);
    expect(sent.some((request) => request.url.includes(':commit') || request.method === 'PATCH')).toBe(false);
    // The breakdown Growth does not read was never downloaded.
    expect(sent.some((request) => request.url.includes('_device.csv'))).toBe(false);
    expect(await tauri.unhandled()).toEqual([]);
  });

  test('Keywords lists the searches the report files name, the Explore ones with the Google Play search ones', async ({ app, page }) => {
    await connect(page);
    await putGrowthRows(page, { meta: [{ key: `keywords:list:${APP_ID}`, value: { owner: APP_ID, keywords: [{ term: 'pebble', addedAt: 1 }], countries: ['US'] } }] });
    await app.goto();
    await app.dismissStartDialog();
    const view = await syncOnce(page);

    await section(view, 'Keywords').click();
    const ideas = view.getByTestId('growth-keyword-ideas');
    await ideas.getByRole('group', { name: 'Ideas from' }).getByRole('button', { name: 'Searches that found you', exact: true }).click();
    await expect(ideas.locator('[data-idea]')).toHaveCount(2);
    await expect(ideas.locator('[data-idea="notes"]')).toContainText('25 installs from 250 visitors in the last 3 months');
    await expect(ideas.locator('[data-idea="note taking"]')).toContainText('6 installs from 60 visitors in the last 3 months');
  });

  test('a refresh that fails partway keeps the searches of the files it read before the failure', async ({ app, page }) => {
    await connect(page);
    await putGrowthRows(page, { meta: [{ key: `keywords:list:${APP_ID}`, value: { owner: APP_ID, keywords: [{ term: 'pebble', addedAt: 1 }], countries: ['US'] } }] });
    await app.goto();
    await app.dismissStartDialog();
    const view = await syncOnce(page);

    // Google rewrites the month's traffic file with one more search in it, and
    // lists next month's first file, whose download fails. The month's numbers
    // are read and marked read before that download, so the next refresh skips
    // the traffic file.
    const traffic = `stats/store_performance/store_performance_${PACKAGE}_${MONTH}_traffic_source.csv`;
    const next = `stats/installs/installs_${PACKAGE}_${NEXT_MONTH}_country.csv`;
    const files = {
      ...FILES,
      [traffic]: reportFile([
        ['Date', 'Package name', 'Traffic source', 'Search term', 'UTM source', 'UTM campaign', 'Store listing acquisitions', 'Store listing visitors', 'Store listing conversion rate'],
        [DAY, PACKAGE, 'Google Play search', 'notes', 'No UTM source specified', 'No UTM campaign specified', '25', '250', '0.1'],
        [DAY, PACKAGE, 'Google Play explore', 'note taking', 'No UTM source specified', 'No UTM campaign specified', '6', '60', '0.1'],
        [DAY, PACKAGE, 'Google Play explore', 'note app', 'No UTM source specified', 'No UTM campaign specified', '4', '40', '0.1'],
      ]),
      [next]: reportFile([
        ['Date', 'Package name', 'Country', 'Daily Device Installs', 'Daily Device Uninstalls', 'Daily Device Upgrades', 'Total User Installs', 'Daily User Installs', 'Daily User Uninstalls', 'Active Device Installs', 'Install events', 'Update events', 'Uninstall events'],
      ]),
    };
    const updated = { [traffic]: `${DAY}T23:30:00Z`, [next]: `${DAY}T23:30:00Z` };
    const others = RULES.filter((rule) => !rule.match.startsWith(`^GET ${STORAGE}`));
    const meta = async <T,>(key: string) => (await readRow(page, 'meta', key))?.value as T | undefined;
    const refresh = async (rules: TauriHttpRule[]) => {
      await page.evaluate((next) => {
        (window as unknown as { __E2E_TAURI__: { config: { http: unknown[] } } }).__E2E_TAURI__.config.http = next;
      }, rules);
      const before = await meta<number>(`sync:last:${APP_ID}`);
      await view.locator('header').getByRole('button', { name: 'Refresh', exact: true }).click();
      await expect.poll(() => meta<number>(`sync:last:${APP_ID}`), { timeout: 90_000 }).not.toBe(before);
      await expect(view.locator('header').getByRole('button', { name: 'Refresh', exact: true })).toBeVisible({ timeout: 90_000 });
      return (await meta<{ analytics?: { state?: string } }>(`sync:status:${APP_ID}`))?.analytics?.state;
    };

    expect(await refresh([...others, ...storageRules(files, updated, [next])])).toBe('error');
    // Google answers again.
    expect(await refresh([...others, ...storageRules(files, updated)])).toBe('ok');
    const stored = await meta<{ months: Record<string, Record<string, unknown>> }>(`play:search-terms:${APP_ID}`);
    expect(stored?.months[MONTH]?.['note app']).toEqual({ visitors: 40, acquisitions: 4 });

    await section(view, 'Keywords').click();
    const ideas = view.getByTestId('growth-keyword-ideas');
    await ideas.getByRole('group', { name: 'Ideas from' }).getByRole('button', { name: 'Searches that found you', exact: true }).click();
    await expect(ideas.locator('[data-idea="note app"]')).toContainText('4 installs from 40 visitors in the last 3 months');
  });

  test('a review stored before Growth kept builds gets its build from its month file, read again once, and keeps the rest', async ({ app, page }) => {
    await connect(page);
    await app.goto();
    await app.dismissStartDialog();
    const file = `reviews/reviews_${PACKAGE}_${MONTH}.csv`;
    await putGrowthRows(page, {
      // As an earlier sync stored it: the same copy as the file's, with no build.
      reviews: [
        { id: 'gp:old-1', appId: APP_ID, rating: 4, title: '', body: 'Stored before builds were kept.', nickname: '', createdDate: `${DAY}T09:00:00.000Z`, territory: 'ZZ', language: 'de', appVersion: '3.0' },
      ],
      // And the file marked as read, unchanged since.
      meta: [{ key: `play:files:${APP_ID}`, value: { [file]: `${DAY}T23:00:00Z` } }],
    });
    await app.goto();
    await app.dismissStartDialog();
    await syncOnce(page);
    await expect.poll(async () => (await readRow(page, 'reviews', 'gp:old-1'))?.appBuild).toBe('30');
    const stored = await readRow(page, 'reviews', 'gp:old-1');
    expect([stored?.body, stored?.appVersion, stored?.rating]).toEqual(['Stored before builds were kept.', '3.0', 4]);
    expect((await readRow(page, 'meta', `play:review-builds:${APP_ID}`))?.value).toBe(1);
    expect((await requests(page)).filter((request) => request.url.includes(encodeURIComponent(file)) && request.url.endsWith('?alt=media'))).toHaveLength(1);
  });

  test('a review file read again for its builds stays read when the refresh is stopped before the next one', async ({ app, page }) => {
    await connect(page);
    await app.goto();
    await app.dismissStartDialog();
    const first = `reviews/reviews_${PACKAGE}_${MONTH}.csv`;
    const second = `reviews/reviews_${PACKAGE}_${NEXT_MONTH}.csv`;
    const reviewsHeader = ['Package Name', 'App Version Code', 'App Version Name', 'Reviewer Language', 'Device', 'Review Submit Date and Time', 'Review Submit Millis Since Epoch', 'Review Last Update Date and Time', 'Review Last Update Millis Since Epoch', 'Star Rating', 'Review Title', 'Review Text', 'Developer Reply Date and Time', 'Developer Reply Millis Since Epoch', 'Developer Reply Text', 'Review Link'];
    const at = `${DAY}T11:00:00Z`;
    const files = { ...FILES, [second]: reportFile([reviewsHeader, [PACKAGE, '31', '3.1', 'en', 'pixel8', at, String(Date.parse(at)), at, String(Date.parse(at)), '5', '', 'Quick and simple.', '', '', '', '']]) };
    // Both month files read by a sync from before Growth kept builds, so this
    // sync reads them once more for their builds. The second one waits.
    await putGrowthRows(page, { meta: [{ key: `play:files:${APP_ID}`, value: { [first]: `${DAY}T23:00:00Z`, [second]: `${DAY}T23:00:00Z` } }] });
    await app.goto();
    await app.dismissStartDialog();
    const others = RULES.filter((rule) => !rule.match.startsWith(`^GET ${STORAGE}`));
    const secondFile = escape(encodeURIComponent(second));
    const rules = storageRules(files).map((rule) => (rule.match.includes(secondFile) ? { ...rule, hold: true } : rule));
    await page.evaluate((next) => {
      (window as unknown as { __E2E_TAURI__: { config: { http: unknown[] } } }).__E2E_TAURI__.config.http = next;
    }, [...others, ...rules]);
    const downloads = async (name: string) => (await requests(page)).filter((request) => request.url.includes(encodeURIComponent(name)) && request.url.endsWith('?alt=media')).length;
    const held = () => page.evaluate(() => (window as unknown as { __E2E_TAURI__: { httpHeld: unknown[] } }).__E2E_TAURI__.httpHeld.length);

    const view = await openGrowth(page);
    await section(view, 'Setup').click();
    await expect.poll(held, { timeout: 90_000 }).toBe(1);
    expect(await downloads(first)).toBe(1);
    const header = view.locator('header');
    await header.getByRole('button', { name: 'Stop', exact: true }).click();
    await expect(header.getByRole('button', { name: 'Refresh', exact: true })).toBeVisible({ timeout: 30_000 });
    expect((await readRow(page, 'meta', `play:first-reads:${APP_ID}`))?.value).toEqual({ builds: { v: 1, files: { [first]: `${DAY}T23:00:00Z` } } });

    // The next refresh reads the second file only. The eleventh audit's
    // sweep: the pass was marked done only at its end, so after a Stop it
    // read every file again.
    await page.evaluate(() => {
      for (const rule of (window as unknown as { __E2E_TAURI__: { config: { http: Array<{ hold?: boolean }> } } }).__E2E_TAURI__.config.http) rule.hold = false;
    });
    const before = (await readRow(page, 'meta', `play:review-builds:${APP_ID}`))?.value;
    expect(before).toBeUndefined();
    await header.getByRole('button', { name: 'Refresh', exact: true }).click();
    await expect.poll(async () => (await readRow(page, 'meta', `play:review-builds:${APP_ID}`))?.value, { timeout: 90_000 }).toBe(1);
    await expect(header.getByRole('button', { name: 'Refresh', exact: true })).toBeVisible({ timeout: 90_000 });
    expect(await downloads(first), 'the file read before the Stop was read again').toBe(1);
    expect(await downloads(second)).toBe(2);
    expect((await readRow(page, 'meta', `play:first-reads:${APP_ID}`))?.value).toEqual({});
    expect((await readRow(page, 'reviews', 'gp:old-1'))?.appBuild).toBe('30');
  });

  // --- the twelfth audit ------------------------------------------------------------

  test('a refresh stopped on the second file of the newest ratings does not download the first one again', async ({ app, page }) => {
    await connect(page);
    await app.goto();
    await app.dismissStartDialog();
    const country = `stats/ratings/ratings_${PACKAGE}_${MONTH}_country.csv`;
    const overview = `stats/ratings/ratings_${PACKAGE}_${MONTH}_overview.csv`;
    await useRules(page, holdingFile(overview));
    const view = await openGrowth(page);
    await section(view, 'Setup').click();
    await expect.poll(() => heldCount(page), { timeout: 90_000 }).toBe(1);
    // The country file is read first, and the overview waits.
    expect(await downloads(page, country)).toBe(1);
    const header = view.locator('header');
    await header.getByRole('button', { name: 'Stop', exact: true }).click();
    await expect(header.getByRole('button', { name: 'Refresh', exact: true })).toBeVisible({ timeout: 30_000 });

    await releaseHeld(page);
    await header.getByRole('button', { name: 'Refresh', exact: true }).click();
    // The average is the overview's, and the countries are the country file's.
    await expect(view.getByText('4.3 stars on average, ratings from 2 countries')).toBeVisible({ timeout: 90_000 });
    await expect(header.getByRole('button', { name: 'Refresh', exact: true })).toBeVisible({ timeout: 90_000 });
    // The twelfth audit: the newest ratings are written once all their files
    // are read, and the next refresh downloaded every one of them again.
    expect(await downloads(page, country), 'the file read before the Stop was downloaded again').toBe(1);
    expect(await downloads(page, overview)).toBe(2);
    expect(await growthMetaKeys(page, `growth:part:${APP_ID}:`)).toEqual([]);
  });

  test('a ratings file read before a Stop is not downloaded again when a newer month comes out before the next refresh', async ({ app, page }) => {
    await connect(page);
    await app.goto();
    await app.dismissStartDialog();
    const ratings = (month: string, kind: 'overview' | 'country') => `stats/ratings/ratings_${PACKAGE}_${month}_${kind}.csv`;
    const same = (month: string) => ({
      [ratings(month, 'overview')]: FILES[ratings(MONTH, 'overview')],
      [ratings(month, 'country')]: FILES[ratings(MONTH, 'country')],
    });
    const PREVIOUS = new Date(Date.UTC(Number(DAY.slice(0, 4)), Number(DAY.slice(5, 7)) - 2, 1)).toISOString().slice(0, 7).replace('-', '');
    const others = RULES.filter((rule) => !rule.match.startsWith(`^GET ${STORAGE}`));
    // The newest two months are this one and the one before. Its country file
    // is read first, and its overview waits.
    const twoMonths = { ...FILES, ...same(PREVIOUS) };
    const held = escape(encodeURIComponent(ratings(PREVIOUS, 'overview')));
    await useRules(page, [...others, ...storageRules(twoMonths).map((rule) => (rule.match.includes(held) ? { ...rule, hold: true } : rule))]);
    const view = await openGrowth(page);
    await section(view, 'Setup').click();
    await expect.poll(() => heldCount(page), { timeout: 90_000 }).toBe(1);
    expect(await downloads(page, ratings(PREVIOUS, 'country'))).toBe(1);
    const header = view.locator('header');
    await header.getByRole('button', { name: 'Stop', exact: true }).click();
    await expect(header.getByRole('button', { name: 'Refresh', exact: true })).toBeVisible({ timeout: 30_000 });

    // Google posts the next month before the next refresh, so the month
    // before drops out of the newest two and only goes into the history.
    await useRules(page, [...others, ...storageRules({ ...twoMonths, ...same(NEXT_MONTH) })]);
    await header.getByRole('button', { name: 'Refresh', exact: true }).click();
    await expect(view.getByText('4.3 stars on average, ratings from 2 countries')).toBeVisible({ timeout: 90_000 });
    await expect(header.getByRole('button', { name: 'Refresh', exact: true })).toBeVisible({ timeout: 90_000 });
    // The thirteenth audit: its days went into the history when it was read,
    // and the history downloaded it again.
    expect(await downloads(page, ratings(PREVIOUS, 'country')), 'the file read before the Stop was downloaded again').toBe(1);
    expect(await downloads(page, ratings(PREVIOUS, 'overview'))).toBe(2);
    expect(await downloads(page, ratings(NEXT_MONTH, 'country'))).toBe(1);
    expect(await growthMetaKeys(page, `growth:part:${APP_ID}:`)).toEqual([]);
  });

  test('a refresh stopped on the second file of a month of page visits does not download the first one again', async ({ app, page }) => {
    await connect(page);
    await app.goto();
    await app.dismissStartDialog();
    const byCountry = `stats/store_performance/store_performance_${PACKAGE}_${MONTH}_country.csv`;
    const bySource = `stats/store_performance/store_performance_${PACKAGE}_${MONTH}_traffic_source.csv`;
    await useRules(page, holdingFile(bySource));
    const view = await openGrowth(page);
    await section(view, 'Setup').click();
    await expect.poll(() => heldCount(page), { timeout: 90_000 }).toBe(1);
    expect(await downloads(page, byCountry)).toBe(1);
    const header = view.locator('header');
    await header.getByRole('button', { name: 'Stop', exact: true }).click();
    await expect(header.getByRole('button', { name: 'Refresh', exact: true })).toBeVisible({ timeout: 30_000 });

    await releaseHeld(page);
    await header.getByRole('button', { name: 'Refresh', exact: true }).click();
    await expect(view.getByText('4.3 stars on average, ratings from 2 countries')).toBeVisible({ timeout: 90_000 });
    await expect(header.getByRole('button', { name: 'Refresh', exact: true })).toBeVisible({ timeout: 90_000 });
    expect(await downloads(page, byCountry), 'the file read before the Stop was downloaded again').toBe(1);
    expect(await downloads(page, bySource)).toBe(2);
    expect(await growthMetaKeys(page, `growth:part:${APP_ID}:`)).toEqual([]);
    // Both files went into the month: the visits by country, and the searches by source.
    expect((await readRow(page, 'meta', `play:files:${APP_ID}`))?.value).toEqual(expect.objectContaining({ [byCountry]: `${DAY}T23:00:00Z`, [bySource]: `${DAY}T23:00:00Z` }));
  });

  test('a refresh stopped on the second page of reviews keeps the first page', async ({ app, page }) => {
    await connect(page);
    await app.goto();
    await app.dismissStartDialog();
    const comment = (text: string, stars: number, ago: number) => [{ userComment: { text, starRating: stars, lastModified: { seconds: String(now - ago) }, reviewerLanguage: 'en_GB', appVersionName: '3.0' } }];
    const firstPage: TauriHttpRule = {
      match: `^GET ${API}/reviews\\?`,
      body: json({ reviews: [{ reviewId: 'gp:new-1', authorName: 'Kai', comments: comment('Lost my notes\tThe sync deleted a week of notes.', 1, 3600) }], tokenPagination: { nextPageToken: 'two' } }),
    };
    const secondPage: TauriHttpRule = {
      match: `^GET ${API}/reviews\\?.*token=two`,
      hold: true,
      body: json({ reviews: [{ reviewId: 'gp:new-2', authorName: 'Ada', comments: comment('Older\tFrom the second page.', 4, 7200) }], tokenPagination: {} }),
    };
    await useRules(page, [secondPage, firstPage, ...RULES]);
    const view = await openGrowth(page);
    await section(view, 'Setup').click();
    await expect.poll(() => heldCount(page), { timeout: 90_000 }).toBe(1);
    const header = view.locator('header');
    await header.getByRole('button', { name: 'Stop', exact: true }).click();
    await expect(header.getByRole('button', { name: 'Refresh', exact: true })).toBeVisible({ timeout: 30_000 });
    // The twelfth audit: the reviews were stored once every page was read, so
    // a Stop on the second page lost the first.
    expect((await readRow(page, 'reviews', 'gp:new-1'))?.title).toBe('Lost my notes');
    expect(await readRow(page, 'reviews', 'gp:new-2')).toBeUndefined();
  });

  test('a reply goes to Google Play within its 350 characters, and a reply cannot be deleted there', async ({ app, page }) => {
    await connect(page);
    await app.goto();
    await app.dismissStartDialog();
    const view = await syncOnce(page);
    await section(view, 'Reviews').click();
    await view.getByRole('button', { name: /^All reviews/ }).click();

    await expect(view.locator('[data-review-id="gp:old-1"]').getByRole('button', { name: 'Edit' })).toBeVisible();
    await expect(view.locator('[data-review-id="gp:old-1"]').getByRole('button', { name: 'Delete' })).toHaveCount(0);

    const review = view.locator('[data-review-id="gp:new-1"]');
    await review.getByRole('button', { name: 'Reply' }).click();
    const box = review.getByRole('textbox', { name: 'Reply' });
    await box.fill('x'.repeat(351));
    await expect(review.getByText('351 / 350')).toBeVisible();
    await expect(review.getByRole('button', { name: 'Send reply' })).toBeDisabled();
    await box.fill('Sorry about that. Version 3.1 fixes the sync.');
    await expect(review.getByText('Replies are public. Google Play shows each reply under the review.')).toBeVisible();
    await review.getByRole('button', { name: 'Send reply' }).click();
    await expect(review.getByText('Published')).toBeVisible();

    const posted = (await requests(page)).find((request) => request.method === 'POST' && request.url.endsWith('/reviews/gp%3Anew-1:reply'));
    expect(JSON.parse(posted!.body!)).toEqual({ replyText: 'Sorry about that. Version 3.1 fixes the sync.' });
  });

  test('a store page change goes to Google Play in one commit, and lands on the timeline', async ({ app, page }) => {
    await connect(page);
    await app.goto();
    await app.dismissStartDialog();
    const view = await syncOnce(page);
    await section(view, 'Store page').click();

    await view.locator('#growth-field-subtitle').fill('Calm notes, lists and reminders');
    await expect(view.getByText('Changes to apply')).toBeVisible();
    await view.getByRole('button', { name: 'Apply in Play Console' }).click();
    await expect(view.getByText(/^Applied 1 change in Play Console\. Google checks the changes before people see the changes/)).toBeVisible();

    const sent = await requests(page);
    const patch = sent.find((request) => request.method === 'PATCH');
    expect(patch?.url).toMatch(/\/edits\/edit-1\/listings\/en-US$/);
    expect(JSON.parse(patch!.body!)).toEqual({ shortDescription: 'Calm notes, lists and reminders' });
    const after = sent.slice(sent.indexOf(patch!));
    expect(after.filter((request) => request.url.endsWith('edit-1:validate'))).toHaveLength(1);
    expect(after.filter((request) => request.url.endsWith('edit-1:commit'))).toHaveLength(1);

    await section(view, 'Timeline').click();
    await expect(view.getByText('Store page updated')).toBeVisible();
    await expect(view.getByText('short description in 1 language')).toBeVisible();
  });

  test('new screenshots Google Play holds for review wait for the day the user says they went live', async ({ app, page }) => {
    await connect(page);
    await app.goto();
    await app.dismissStartDialog();
    const uploaded = utcDay(-20);
    await seedEvent(page, {
      id: 'shots:play-held',
      appId: APP_ID,
      date: uploaded,
      kind: 'screenshots',
      title: 'New screenshots uploaded',
      detail: '4 screenshots in 1 language from "Spring"',
      origin: 'publish',
      locales: ['en-US'],
      screenshotCount: 4,
      waitsForReview: true,
      createdAt: Date.now(),
    });
    const view = await syncOnce(page);
    await section(view, 'Overview').click();
    const hero = view.getByTestId('growth-impact');
    await expect(hero).toContainText('Not on Google Play yet');
    await expect(hero).toContainText('Google Play holds the new screenshots until you send the changes for review in Play Console');

    const day = hero.getByLabel('Day the new screenshots went live');
    await day.fill(DAY);
    await hero.getByRole('button', { name: 'Save the day' }).click();
    await expect(hero).not.toContainText('Not on Google Play yet');
    await expect(hero).toContainText('on Google Play since');
    await expect(hero).toContainText('Growth compares your numbers before and after the day you set.');
    expect((await readEvent(page, 'shots:play-held'))?.liveDate).toBe(DAY);
  });

  test('the agent reads the Google Play app through the store tools', async ({ app, page, tauri }) => {
    await connect(page);
    await app.goto();
    await app.dismissStartDialog();
    await syncOnce(page);
    await backToEditor(page);

    const overview = await mcpCall(tauri, 'get_store_overview', {});
    expect(overview.isError, overview.text).toBe(false);
    const digest = JSON.parse(overview.text);
    expect(digest.app).toEqual({ id: APP_ID, name: 'Pebble Notes', store: 'Google Play' });
    expect(digest.totals.current.storeListingVisitors).toBe(400);
    expect(digest.totals.current.downloadRate).toBe(0.1);
    expect(digest.totals.current.newDownloads).toBe(40);
    expect(digest.listing.languages[0]).toMatchObject({ locale: 'en-US', title: 'Pebble Notes', shortDescription: 'Calm notes and lists' });

    const refused = await mcpCall(tauri, 'get_store_metrics', { metric: 'impressions' });
    expect(refused.isError).toBe(true);
    expect(refused.text).toContain('Google Play has no impressions for this app');

    const listing = JSON.parse((await mcpCall(tauri, 'get_store_listing', { locale: 'en-US' })).text);
    expect(listing.limits).toEqual({ title: 30, shortDescription: 80, fullDescription: 4000 });
    const reviews = JSON.parse((await mcpCall(tauri, 'list_store_reviews', { maxRating: 2 })).text);
    expect(reviews.reviews).toEqual([expect.objectContaining({ rating: 1, language: 'en-GB', title: 'Lost my notes' })]);
  });
});

test.describe('growth on Google Play, beside the App Store', () => {
  test.use({ tauriConfig: { http: [...TEST_ACCOUNT_RULES, ...RULES] } });

  test('with both keys the picker lists the App Store apps and the Google Play app apart', async ({ app, page }) => {
    await page.evaluate(
      ({ key, serviceAccountJson, packageName, appId, bucket }) => {
        localStorage.setItem(
          'open-screenshot-generator.store-credentials',
          JSON.stringify({
            appstore: { issuerId: '69a6de70-0000-47e3-e053-5b8c7c11a4d1', keyId: 'ABCD123456', privateKey: key },
            playstore: { serviceAccountJson, packageName },
          })
        );
        localStorage.setItem('open-screenshot-generator.growth', JSON.stringify({ appId, playReportsUri: `gs://${bucket}` }));
      },
      { key: TEST_KEY, serviceAccountJson: SERVICE_ACCOUNT, packageName: PACKAGE, appId: APP_ID, bucket: BUCKET }
    );
    await app.goto();
    await app.dismissStartDialog();
    const view = await syncOnce(page);
    await expect(view.getByText('Google Play', { exact: true }).first()).toBeVisible();

    await view.getByRole('combobox', { name: 'App' }).click();
    const list = page.getByRole('listbox');
    await expect(list.getByRole('group', { name: 'App Store' }).getByRole('option', { name: TEST_APP.name })).toBeVisible();
    await expect(list.getByRole('group', { name: 'Google Play' }).getByRole('option', { name: 'Pebble Notes' })).toBeVisible();
    await page.keyboard.press('Escape');
  });
});

test.describe('a Google Play upload from the editor', () => {
  // Google takes the screenshots only without sending them for review, as it
  // does for an app with changes rejected before: the upload commits again
  // with changesNotSentForReview, and the new screenshots wait in Play Console.
  test.use({
    tauriConfig: {
      http: [
        {
          match: `^POST ${API}/edits/edit-1:commit$`,
          status: 400,
          body: json({ error: { code: 400, message: 'Changes cannot be sent for review automatically. Please set the query parameter changesNotSentForReview to true.' } }),
        },
        { match: `^POST ${API}/edits/edit-1:commit\\?changesNotSentForReview=true$`, body: json({ id: 'edit-1' }) },
        {
          match: `^POST https://androidpublisher\\.googleapis\\.com/upload/androidpublisher/v3/applications/${escape(PACKAGE)}/edits/edit-1/listings/en-US/phoneScreenshots\\?uploadType=media$`,
          body: json({ image: { id: 'new-1', url: PIXEL } }),
        },
        ...RULES,
      ],
    },
  });

  test('lands on the Growth timeline, and the screenshots wait until the user says they went live', async ({ app, page }) => {
    await connect(page);
    await app.goto();
    await app.startBlankProject();
    await app.chooseFromMenu(app.saveButton, /To App Store Connect or Google Play/i);
    const dialog = page.getByRole('dialog').filter({ hasText: 'Upload to the store' });
    await dialog.getByRole('button', { name: 'Google Play', exact: true }).click();
    await expect(dialog.getByText(PACKAGE)).toBeVisible();
    // The editor's board is an iPhone size; Google Play takes it at a phone size it allows.
    await dialog.getByRole('combobox').filter({ hasText: 'Current canvas' }).click();
    await page.getByRole('option', { name: /^Android 1080x1920/ }).click();
    const upload = dialog.getByRole('button', { name: /^Upload \d/ });
    await expect(upload).toBeEnabled({ timeout: 30_000 });
    await upload.click();
    await expect(dialog.getByText(/Committed without sending for review/)).toBeVisible({ timeout: 90_000 });

    const sent = await requests(page);
    expect(sent.filter((request) => request.url.includes('/upload/androidpublisher/'))).toHaveLength(1);
    expect(sent.some((request) => request.url.endsWith(':commit?changesNotSentForReview=true'))).toBe(true);

    await dialog.getByRole('button', { name: 'See results in Growth' }).click();
    const view = page.getByTestId('growth-view');
    await expect(view).toBeVisible();
    await expect(view.getByRole('combobox', { name: 'App' })).toContainText(/Pebble Notes|com\.example\.pebble/);
    await section(view, 'Setup').click();
    await expect(view.getByText('4.3 stars on average, ratings from 2 countries')).toBeVisible({ timeout: 90_000 });
    await section(view, 'Overview').click();
    const hero = view.getByTestId('growth-impact');
    await expect(hero).toContainText('Not on Google Play yet');
    await expect(hero).toContainText('Google Play holds the new screenshots until you send the changes for review in Play Console');
    await expect(hero.getByLabel('Day the new screenshots went live')).toBeVisible();
  });

  test('a foldable board stays out of every Play slot until it is converted to a phone size', async ({ app, page }) => {
    await connect(page);
    await app.goto();
    await app.startBlankProject();
    await app.canvasSizeButton.click();
    await app.canvasSizeDialog.locator('#size-play-fold-square').click();
    await app.canvasSizeDialog.getByRole('button', { name: 'Apply', exact: true }).click();
    await expect(app.canvasSizeDialog).toBeHidden();
    await app.chooseFromMenu(app.saveButton, /To App Store Connect or Google Play/i);
    const dialog = page.getByRole('dialog').filter({ hasText: 'Upload to the store' });
    await dialog.getByRole('button', { name: 'Google Play', exact: true }).click();
    await expect(dialog.getByText(PACKAGE)).toBeVisible();

    // Play's API has no foldable slot, and a tablet slot would take the board and replace the tablet shots.
    const foldable = dialog.getByText('Google Play takes foldable screenshots only in Play Console. Add them there, under Foldable screenshots', { exact: true });
    await expect(foldable).toBeVisible();
    // The row names no slot: it would have said "2106x2106, 10-inch tablet screenshots".
    await expect(dialog.getByText('2106x2106', { exact: true })).toBeVisible();
    // Nor does the board pick the listing slot, which its size would have made the 10-inch tablet one.
    await expect(dialog.getByRole('combobox').filter({ hasText: 'Phone screenshots' })).toBeVisible();
    await expect(dialog.getByText('Nothing selected that this store accepts')).toBeVisible();
    await expect(dialog.getByRole('button', { name: /^Upload/ })).toBeDisabled();

    // At a phone size the same board is a phone screenshot again.
    await dialog.getByRole('combobox').filter({ hasText: 'Current canvas' }).click();
    await page.getByRole('option', { name: /^Android 1080x1920/ }).click();
    await expect(foldable).toHaveCount(0);
    await expect(dialog.getByRole('button', { name: /^Upload \d/ })).toBeEnabled({ timeout: 30_000 });
    const sent = await requests(page);
    expect(sent.filter((request) => request.url.includes('/upload/androidpublisher/'))).toHaveLength(0);
  });

  test('a 20:9 phone board starts in the phone slot, held either way', async ({ app, page }) => {
    await connect(page);
    await app.goto();
    await app.startBlankProject();
    const dialog = page.getByRole('dialog').filter({ hasText: 'Upload to the store' });
    // 1440 x 3200 is wide enough to be taken for a tablet by its width alone.
    for (const [width, height] of [[1080, 2400], [2400, 1080], [1440, 3200]]) {
      await app.canvasSizeButton.click();
      await app.canvasSizeDialog.locator('#size-custom').click();
      await app.canvasSizeDialog.locator('#canvas-custom-width').fill(String(width));
      await app.canvasSizeDialog.locator('#canvas-custom-height').fill(String(height));
      await app.canvasSizeDialog.getByRole('button', { name: 'Apply', exact: true }).click();
      await expect(app.canvasSizeDialog).toBeHidden();
      await app.chooseFromMenu(app.saveButton, /To App Store Connect or Google Play/i);
      await dialog.getByRole('button', { name: 'Google Play', exact: true }).click();
      await expect(dialog.getByText(PACKAGE)).toBeVisible();

      // These started in the 10-inch tablet, Android TV and 10-inch tablet slots before.
      await expect(dialog.getByText(`${width}x${height}, Phone screenshots`, { exact: true })).toBeVisible();
      await expect(dialog.getByRole('combobox').filter({ hasText: 'Phone screenshots' })).toBeVisible();
      await expect(dialog.getByRole('button', { name: /^Upload 1/ })).toBeEnabled({ timeout: 30_000 });
      // The slot keeps Play Console's capitals, and so does the sentence it starts.
      await expect(dialog).toContainText('the images currently in Phone screenshots are deleted first');
      await expect(dialog).toContainText('Phone screenshots holds 8 images in total');
      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();
    }
    const sent = await requests(page);
    expect(sent.filter((request) => request.url.includes('/upload/androidpublisher/'))).toHaveLength(0);
  });
});

test.describe('growth on Google Play, next to competitors', () => {
  test("on Google Play every country's page gives the whole app's count, so it counts once and the goal counts no five-star ratings", async ({ app, page }) => {
    const store = new FakeAppStore(page, true, RULES);
    await connect(page);
    await app.goto();
    await store.install();
    // As Google Play's pages do: the same whole-app count in each country,
    // with that country's own average and mix of stars.
    const pebble = (rating: number, stars: [number, number, number, number, number]) =>
      playListing({ packageName: PACKAGE, name: 'Pebble Notes', rating, ratingCount: 100, stars, screenshots: [playShot('pebble-1')] });
    await store.showOnPlay('US', [pebble(4.0, [5, 5, 10, 30, 50])]);
    await store.showOnPlay('DE', [pebble(3.5, [20, 10, 10, 20, 40])]);
    await app.dismissStartDialog();

    const view = await syncOnce(page);
    await section(view, 'Ratings').click();
    const ratings = view.getByTestId('growth-ratings');
    // 100 ratings, not 200 from two pages.
    await expect(ratings.getByText('100 ratings in every country')).toBeVisible();
    // One page's mix, the United States' (the busiest country, read first), as shares only.
    await expect(ratings.getByText('Ratings by stars in United States')).toBeVisible();
    await expect(ratings.getByRole('list', { name: 'Ratings by stars' }).getByRole('listitem').first()).toHaveText(/^5 stars\s*50%$/);
    // A country has its average and no count of its own.
    await expect(view.getByTestId('growth-ratings-countries').getByRole('columnheader', { name: 'Ratings', exact: true })).toHaveCount(0);

    const card = view.getByTestId('growth-ratings-goal');
    await expect(card.getByTestId('growth-ratings-goal-play')).toContainText("Google Play doesn't say how many ratings make up the average it shows");
    await expect(card.getByTestId('growth-ratings-goal-result')).toHaveCount(0);
    await expect(card.getByLabel('Show this average')).toHaveCount(0);
  });

  test("Stop while the app's own Google Play pages are read keeps the countries read before it", async ({ app, page }) => {
    const store = new FakeAppStore(page, true, RULES);
    await connect(page);
    await app.goto();
    await store.install();
    const pebble = (rating: number) => playListing({ packageName: PACKAGE, name: 'Pebble Notes', rating, ratingCount: 100, stars: [5, 5, 10, 30, 50], screenshots: [playShot('pebble-1')] });
    await store.showOnPlay('US', [pebble(4.0)]);
    await store.showOnPlay('DE', [pebble(3.5)]);
    // The United States' page answers, Germany's waits.
    await store.holdPlayPages(['DE']);
    await app.dismissStartDialog();
    const view = await openGrowth(page);
    await expect.poll(async () => (await store.playRequests()).map((url) => url.searchParams.get('gl')), { timeout: 90_000 }).toEqual(['US', 'DE']);
    const header = view.locator('header');
    const stop = header.getByRole('button', { name: 'Stop', exact: true });
    await stop.click();
    await expect(stop).toHaveCount(0, { timeout: 30_000 });
    // The tenth audit's sweep: the countries read waited in memory for the
    // last one, so a Stop lost all of them.
    const today = await readRow(page, 'ratingDays', `${APP_ID}|${utcDay(0)}`);
    const territories = (today?.territories ?? {}) as Record<string, { average: number }>;
    expect(territories.US?.average).toBe(4.0);
    expect(territories.DE).toBeUndefined();
    // Stop sticks. A stopped sync was forgotten as an automatic attempt, and
    // the view started the app again within two seconds, Google Play's pages too.
    await page.waitForTimeout(4_000);
    await expect(stop).toHaveCount(0);
    expect((await store.playRequests()).map((url) => url.searchParams.get('gl'))).toEqual(['US', 'DE']);
    await store.releaseLookups();
  });

  test("two countries' pages a little apart count no new ratings, whichever was read last, and a country's stars are shares", async ({ app, page }) => {
    await connect(page);
    await app.goto();
    // India's and Japan's pages 144 apart and unchanged for three days, the
    // page read last changing from day to day: what the audit replayed.
    const base = Date.now();
    const india = { average: 3.96, count: 10_345_400, stars: [1_800_000, 400_000, 700_000, 1_500_000, 5_900_000] };
    const japan = { average: 3.75, count: 10_345_256, stars: [2_300_000, 500_000, 500_000, 900_000, 6_000_000] };
    await putGrowthRows(page, {
      ratingDays: [-3, -2, -1].map((offset, index) => {
        const read = base + offset * 86_400_000;
        return {
          key: `${APP_ID}|${utcDay(offset)}`,
          appId: APP_ID,
          date: utcDay(offset),
          territories: { IN: { ...india, at: read + (index === 1 ? 2 : 1) }, JP: { ...japan, at: read + (index === 1 ? 1 : 2) } },
        };
      }),
      // Synced a moment ago, so opening Growth reads what is stored.
      meta: [{ key: `sync:last:${APP_ID}`, value: Date.now() }],
    });
    await app.dismissStartDialog();
    const view = await openGrowth(page);
    await section(view, 'Ratings').click();
    const ratings = view.getByTestId('growth-ratings');
    await expect(ratings.getByText('10,345,400 ratings in every country')).toBeVisible();
    await expect(ratings.getByTestId('growth-ratings-new')).toHaveText('0');
    // The bars' numbers are a country's mix, not counts: the tooltip gives shares, as the stars panel does.
    const indiaRow = view.getByTestId('growth-ratings-countries').locator('tbody tr').filter({ hasText: 'India' });
    await expect(indiaRow.locator('span[title]').first()).toHaveAttribute('title', '5 stars: 57%, 4 stars: 15%, 3 stars: 7%, 2 stars: 4%, 1 star: 17%');
  });

  test("a rise counted on one country's page is not counted again when another country's page catches up", async ({ app, page }) => {
    await connect(page);
    await app.goto();
    // The fourth audit's replay: India's page read on the first two days,
    // Japan's on the last two. India rose by 144, Japan caught up a day later.
    const base = Date.now();
    const india = (count: number) => ({ average: 3.96, count });
    const japan = (count: number) => ({ average: 3.75, count });
    const read = (offset: number) => base + offset * 86_400_000;
    const days: Array<[number, Record<string, { average: number; count: number }>]> = [
      [-3, { IN: india(10_345_178) }],
      [-2, { IN: india(10_345_322), JP: japan(10_345_178) }],
      [-1, { JP: japan(10_345_322) }],
    ];
    await putGrowthRows(page, {
      ratingDays: days.map(([offset, pages]) => ({
        key: `${APP_ID}|${utcDay(offset)}`,
        appId: APP_ID,
        date: utcDay(offset),
        territories: Object.fromEntries(Object.entries(pages).map(([code, point], index) => [code, { ...point, at: read(offset) + index }])),
      })),
      meta: [{ key: `sync:last:${APP_ID}`, value: Date.now() }],
    });
    await app.dismissStartDialog();
    const view = await openGrowth(page);
    await section(view, 'Ratings').click();
    const ratings = view.getByTestId('growth-ratings');
    await expect(ratings.getByText('10,345,322 ratings in every country')).toBeVisible();
    await expect(ratings.getByTestId('growth-ratings-new')).toHaveText('144');
  });

  test('Competitors reads the app\'s own Google Play page with the apps it follows, in each country', async ({ app, page }) => {
    // Google Play pages come from FakeAppStore, before this file's rules for the API and the reports.
    const store = new FakeAppStore(page, true, RULES);
    const own = (overrides: Partial<PlayListing> = {}) =>
      playListing({ packageName: PACKAGE, name: 'Pebble Notes', developer: 'Pebble Labs', rating: 4.6, ratingCount: 210, screenshots: [playShot('pebble-1'), playShot('pebble-2')], ...overrides });
    const rival = (overrides: Partial<PlayListing> = {}) =>
      playListing({ packageName: 'com.rival.notes', name: 'Rival Notes', developer: 'Rival Labs', rating: 3.9, ratingCount: 5400, screenshots: [1, 2, 3].map((n) => playShot(`rival-${n}`)), ...overrides });
    await connect(page);
    await app.goto();
    await store.install();
    await store.showOnPlay('US', [own(), rival()]);
    await store.showOnPlay('DE', [own({ rating: 4.1 }), rival({ rating: 3.5 })]);
    await app.dismissStartDialog();

    const view = await syncOnce(page);
    await section(view, 'Competitors').click();
    const screen = page.getByTestId('growth-competitors');
    // The United States and Germany only: each country is a page per app.
    // The list can still be taking in the app's busiest countries when it is first read, so it is read again until it settles.
    const countryList = screen.getByTestId('growth-competitor-country-list');
    await expect(async () => {
      for (const name of (await countryList.getByRole('listitem').allTextContents()).map((text) => text.trim())) {
        if (name !== 'United States' && name !== 'Germany') await countryList.getByRole('button', { name: `Stop checking ${name}` }).click();
      }
      await expect(countryList.getByRole('listitem')).toHaveText(['United States', 'Germany'], { timeout: 2_000 });
    }).toPass({ timeout: 30_000 });

    await screen.getByRole('textbox', { name: 'Find an app to follow' }).fill('https://play.google.com/store/apps/details?id=com.rival.notes');
    await screen.getByRole('list', { name: 'Apps found' }).getByRole('button', { name: 'Follow Rival Notes', exact: true }).click();
    await expect(screen.getByTestId('growth-competitors-checked')).toContainText('Checked just now', { timeout: 30_000 });

    // The app's own page is read with the competitor's, in each country.
    const asked = (await store.playRequests()).map((url) => `${url.searchParams.get('id')} ${url.searchParams.get('gl')}`);
    expect(asked).toEqual(expect.arrayContaining([`${PACKAGE} US`, `${PACKAGE} DE`, 'com.rival.notes US', 'com.rival.notes DE']));
    const rows = screen.getByTestId('growth-competitor-compare').getByTestId('growth-competitor-row');
    const yours = rows.filter({ hasText: 'You' }).first();
    await expect(yours).toHaveAttribute('data-app-name', 'Pebble Notes');
    // The two screenshots of the store page, not the four of the Growth refresh.
    await expect(yours.getByRole('img', { name: /^Pebble Notes, screenshot/ })).toHaveCount(2);
    await expect(rows.filter({ hasText: 'Rival Notes' }).getByRole('img', { name: /^Rival Notes, screenshot/ })).toHaveCount(3);
    const germany = screen.getByTestId('growth-competitor-countries').getByRole('row', { name: /^Germany/ });
    await expect(germany).toContainText('4.1 (210)');
    await expect(germany).toContainText('3.5 (5,400)');
  });
});
