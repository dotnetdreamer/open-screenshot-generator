import type { BrowserContext, Locator, Page } from '@playwright/test';
import { test, expect } from '../fixtures/test';
import { Editor } from '../helpers/editor';

/**
 * Quick start's matching with the on-device model
 * (src/lib/intake/semanticMatching.ts), on by default with its only switch in
 * Settings, and downloading its model from the moment the app opens.
 *
 * The real worker downloads 300 MB and needs WebGPU, so these tests serve a
 * stand-in for template-matching-worker.js that speaks the same messages: it
 * reports download progress, marks the files as stored in the feature's own
 * IndexedDB database, and answers each search or screenshot with the shipped
 * vector of a template the test names. The schedule, the bank check, the
 * fusion and the deck are the app's own. The real model is checked by hand
 * (docs/TEMPLATE-MATCHING.md).
 *
 * The suite's fixture turns matching off for every other spec; setUp gives
 * these the app's own default back unless a test asks for it off.
 */

test.use({ actionTimeout: 30_000 });
test.describe.configure({ timeout: 240_000 });

interface Stand {
  /** Download steps before it is done. */
  steps?: number;
  /** How long each step takes; 120 ms unless said. */
  stepMs?: number;
  /** Stop at this step until a stop arrives. */
  holdAt?: number;
  failDownload?: boolean;
  /** A word in the search, and the template whose vector answers it. */
  queryPicks?: Record<string, string>;
  /** Words whose answer comes this many milliseconds late. */
  slowWords?: Record<string, number>;
  /** Words the model fails to read. */
  failWords?: string[];
  /**
   * The template whose vector answers every screenshot, or 'none' for a vector
   * at right angles to every design's: each scores the same, so the model's
   * order is the plain one.
   */
  shotPick?: string;
  /** Each screenshot's answer comes this many milliseconds late. */
  slowShots?: number;
  /** Each screenshot's answer waits until the test lets the answers go (Run.release). */
  holdShots?: boolean;
}

/** The stand-in worker, as JavaScript. */
function standInWorker(stand: Stand): string {
  return `
const stand = ${JSON.stringify(stand)};
const log = (entry) => fetch('/__e2e/matching-log', { method: 'POST', body: JSON.stringify(entry) }).catch(() => {});
let vectors = null;
async function loadVectors() {
  if (vectors) return vectors;
  const bank = await (await fetch('/data/ai/template-embeddings.json')).json();
  vectors = new Map(bank.templates.map((t) => {
    const bin = atob(t.vector);
    const v = new Float32Array(bin.length);
    let n = 0;
    for (let i = 0; i < bin.length; i++) { v[i] = ((bin.charCodeAt(i) << 24) >> 24) * t.scale; n += v[i] * v[i]; }
    n = Math.sqrt(n);
    for (let i = 0; i < v.length; i++) v[i] /= n;
    return [t.id, v];
  }));
  return vectors;
}
const unit = (v) => {
  let n = 0;
  for (const x of v) n += x * x;
  n = Math.sqrt(n);
  return v.map((x) => x / n);
};
// A vector at right angles to every design's (Gram-Schmidt in doubles): every
// design scores the same against it.
let flat = null;
async function flatVector() {
  if (flat) return flat;
  const all = [...(await loadVectors()).values()];
  const dot = (a, b) => { let d = 0; for (let i = 0; i < a.length; i++) d += a[i] * b[i]; return d; };
  const basis = [];
  const away = (v) => { for (const b of basis) { const d = dot(v, b); for (let i = 0; i < v.length; i++) v[i] -= d * b[i]; } return Math.sqrt(dot(v, v)); };
  for (const vector of all) {
    const v = Float64Array.from(vector);
    const n = away(v);
    if (n > 1e-9) basis.push(v.map((x) => x / n));
  }
  for (let axis = 0; axis < all[0].length; axis++) {
    const r = new Float64Array(all[0].length);
    r[axis] = 1;
    const n = away(r);
    if (n > 0.1) return (flat = Float32Array.from(r, (x) => x / n));
  }
  throw new Error('the designs fill every direction');
}
// The templates' descriptions all read alike, so a template's own vector is
// close to many others. Its difference from the average is close to it alone.
async function vectorFor(id) {
  if (id === 'none') return flatVector();
  const all = await loadVectors();
  const first = all.values().next().value;
  const mean = new Float32Array(first.length);
  for (const v of all.values()) for (let i = 0; i < v.length; i++) mean[i] += v[i] / all.size;
  if (id && all.has(id)) return unit(all.get(id).map((x, i) => x - mean[i]));
  return unit(mean);
}
function markStored(files) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('OpenScreenshotGeneratorTemplateMatching', 1);
    open.onupgradeneeded = () => {
      const db = open.result;
      if (!db.objectStoreNames.contains('files')) db.createObjectStore('files', { keyPath: 'path' });
      if (!db.objectStoreNames.contains('pieces')) db.createObjectStore('pieces', { keyPath: 'key' });
    };
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction('files', 'readwrite');
      for (const f of files) tx.objectStore('files').put({ path: f.path, bytes: f.bytes, sha256: f.sha256, pieces: 1, complete: true, savedAt: Date.now() });
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onerror = () => reject(tx.error);
    };
    open.onerror = () => reject(open.error);
  });
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const stopped = new Set();
const held = new Set();
self.onmessage = async (event) => {
  const r = event.data;
  log({ type: r.type, texts: r.texts, target: r.target, held: r.held });
  const done = (result) => self.postMessage({ id: r.id, type: 'done', result });
  const fail = (error, code) => self.postMessage({ id: r.id, type: 'failed', error, code });
  try {
    if (r.type === 'download') {
      const total = r.files.reduce((sum, f) => sum + f.bytes, 0);
      const steps = stand.steps ?? 3;
      for (let step = 1; step <= steps; step++) {
        await sleep(stand.stepMs ?? 120);
        // Held: no progress until let go, as the real store reads nothing more.
        while (held.has(r.id) && !stopped.has(r.id)) await sleep(30);
        if (stopped.has(r.id)) return fail('The download was paused', 'stopped');
        self.postMessage({ id: r.id, type: 'progress', received: Math.round((total * step) / (steps + 1)), total });
        if (stand.holdAt === step) {
          while (!stopped.has(r.id)) await sleep(50);
          return fail('The download was paused', 'stopped');
        }
      }
      if (stand.failDownload) return fail('Server answered 500');
      await markStored(r.files);
      return done(null);
    }
    if (r.type === 'stop') { stopped.add(r.target); return done(null); }
    if (r.type === 'hold') { if (r.held) held.add(r.target); else held.delete(r.target); return done(null); }
    if (r.type === 'load') { await sleep(50); return done({ ms: 50 }); }
    if (r.type === 'texts') {
      const out = [];
      for (const text of r.texts) {
        if ((stand.failWords ?? []).some((word) => text.includes(word))) return fail('The model could not read this');
        const slow = Object.keys(stand.slowWords ?? {}).find((word) => text.includes(word));
        if (slow) await sleep(stand.slowWords[slow]);
        const pick = Object.keys(stand.queryPicks ?? {}).find((word) => text.includes(word));
        out.push(await vectorFor(pick ? stand.queryPicks[pick] : null));
      }
      return done(out);
    }
    if (r.type === 'image') {
      if (stand.slowShots) await sleep(stand.slowShots);
      if (stand.holdShots) while (!(await (await fetch('/__e2e/matching-release')).json()).go) await sleep(100);
      return done(await vectorFor(stand.shotPick ?? null));
    }
    return done(null);
  } catch (error) {
    fail(String(error));
  }
};`;
}

interface Run {
  app: Editor;
  /** Messages the stand-in worker received, in order. */
  log: Array<{ type: string; texts?: string[]; held?: boolean }>;
  /** Requests for the worker, the runtime, the vectors or the model files. */
  requests: string[];
  /** How often the page asked for a GPU adapter. */
  adapterCalls: () => Promise<number>;
  /** Hides or shows the page as the browser would for a tab in the background. */
  setHidden: (hidden: boolean) => Promise<void>;
  /** Lets the answers held by `holdShots` go, and every later one at once. */
  release: () => void;
}

interface SetUpOptions {
  gpu?: boolean;
  bank?: (raw: Record<string, unknown>) => unknown;
  /** The app's own default (on), or turned off as the Settings switch does. */
  matching?: 'default' | 'off';
}

async function setUp(page: Page, context: BrowserContext, stand: Stand, options: SetUpOptions = {}): Promise<Run> {
  const log: Run['log'] = [];
  const requests: string[] = [];
  context.on('request', (request) => {
    const url = request.url();
    if (/template-matching|template-embeddings|huggingface|hf\.co/.test(url)) requests.push(url);
  });
  await context.route('**/template-matching/template-matching-worker.js', (route) =>
    route.fulfill({ status: 200, contentType: 'text/javascript', body: standInWorker(stand) })
  );
  await context.route('**/__e2e/matching-log', (route) => {
    log.push(route.request().postDataJSON());
    return route.fulfill({ status: 204, body: '' });
  });
  let released = false;
  await context.route('**/__e2e/matching-release', (route) => route.fulfill({ json: { go: released } }));
  if (options.bank) {
    const change = options.bank;
    await context.route('**/data/ai/template-embeddings.json', async (route) => {
      const response = await route.fetch();
      await route.fulfill({ response, json: change(await response.json()) });
    });
  }
  await context.addInitScript(({ gpu, matching }: { gpu: boolean; matching: 'default' | 'off' }) => {
    const w = window as unknown as { __adapterCalls: number; __hidden: boolean };
    w.__adapterCalls = 0;
    w.__hidden = false;
    // WebGPU as the page sees it: an adapter that answers, or none at all.
    const adapter = async () => {
      w.__adapterCalls++;
      return {};
    };
    Object.defineProperty(navigator, 'gpu', { configurable: true, value: gpu ? { requestAdapter: adapter } : undefined });
    // A tab in the background, as far as the page can tell.
    Object.defineProperty(Document.prototype, 'visibilityState', { configurable: true, get: () => (w.__hidden ? 'hidden' : 'visible') });
    try {
      // The model is measured in Chromium only; the stand-in runs in every engine.
      window.localStorage.setItem('osg.template-matching.any-engine', '1');
      // This runs after the fixture's own script, which turned matching off.
      if (matching === 'default') window.localStorage.removeItem('open-screenshot-generator.template-matching');
    } catch {
      // No storage: the tests that need it fail on their own.
    }
  }, { gpu: options.gpu !== false, matching: options.matching ?? 'default' });
  const app = new Editor(page);
  await app.goto();
  return {
    app,
    log,
    requests,
    adapterCalls: () => page.evaluate(() => (window as unknown as { __adapterCalls: number }).__adapterCalls),
    setHidden: (hidden) =>
      page.evaluate((hidden) => {
        (window as unknown as { __hidden: boolean }).__hidden = hidden;
        document.dispatchEvent(new Event('visibilitychange'));
      }, hidden),
    release: () => {
      released = true;
    },
  };
}

/** PNGs at an iPhone's screenshot size, each with its own pattern so none is a duplicate. */
async function phoneShots(page: Page, count: number): Promise<Array<{ name: string; mimeType: string; buffer: Buffer }>> {
  const urls = await page.evaluate((n) => {
    const out: string[] = [];
    for (let i = 0; i < n; i++) {
      const canvas = document.createElement('canvas');
      canvas.width = 1179;
      canvas.height = 2556;
      const context = canvas.getContext('2d')!;
      context.fillStyle = '#f4f1ea';
      context.fillRect(0, 0, 1179, 2556);
      context.fillStyle = ['#1e3a5f', '#7a2e4d', '#2e6b4a', '#6b4f1e'][i % 4];
      context.fillRect(80 + i * 120, 300 + i * 260, 700, 900);
      out.push(canvas.toDataURL('image/png'));
    }
    return out;
  }, count);
  return urls.map((url, i) => ({ name: `screen-${i + 1}.png`, mimeType: 'image/png', buffer: Buffer.from(url.split(',')[1], 'base64') }));
}

async function openQuickStart(app: Editor, page: Page, shots: number): Promise<Locator> {
  await app.startDialog.getByRole('button', { name: /Drop your screenshots/i }).click();
  const dialog = page.getByRole('dialog').filter({ hasText: 'Start from your screenshots' });
  await expect(dialog).toBeVisible();
  if (shots > 0) {
    const chooser = page.waitForEvent('filechooser');
    await dialog.getByRole('button', { name: 'Choose files', exact: true }).click();
    await (await chooser).setFiles(await phoneShots(page, shots));
    await expect(dialog.getByText('Your screenshots, in these designs')).toBeVisible({ timeout: 60_000 });
  }
  return dialog;
}

// A match lifts the template it names and the ones closest to it by the same
// points, and the plain score orders that group (templateSemantics.ts), so
// the tests ask for a design of the kind named rather than for one template.
const MONEY = ['Kassa Money', 'CrypTix', 'Finexa Crypto', 'Coinly Crypto', 'Stockio Invest', 'Plumfolio Invest', 'Budgetly Finance', 'Paylark Benefits', 'Owedly Settlements'];
const inGroup = (group: string[]) => new RegExp(`^(${group.map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})$`);

const FEATURE = 'Match designs to your kind of app';
const statusIn = (dialog: Locator) => dialog.getByRole('status').filter({ hasText: /./ }).last();
const firstCard = (dialog: Locator) => dialog.getByRole('heading', { level: 4 }).first();
const names = (dialog: Locator) => dialog.getByRole('heading', { level: 4 }).allTextContents();
/** Whether the model's database exists, asked the browser's way, which opens nothing. */
const modelDatabase = (page: Page) =>
  page.evaluate(async () => (await indexedDB.databases()).some((db) => db.name === 'OpenScreenshotGeneratorTemplateMatching'));

test('on by default: the model downloads from the moment the app opens, Quick start shows how far it got with no switch, then the kind of app it sees comes first', async ({ page, context }) => {
  const { app, log, requests } = await setUp(page, context, { steps: 40, stepMs: 300, shotPick: 'template_kassa-money' });
  // The app is open on its start window, Quick start not opened yet.
  await expect.poll(() => log.map((entry) => entry.type), { timeout: 20_000 }).toContain('download');
  // No screenshots yet, so Quick start opens while the download is under way
  // (WebKit takes seconds to read and draw three).
  const dialog = await openQuickStart(app, page, 0);
  await page.mouse.move(2, 2);
  await expect(statusIn(dialog)).toContainText('Downloading the model', { timeout: 30_000 });
  await expect(dialog.getByText(FEATURE, { exact: true })).toBeVisible();
  await expect(statusIn(dialog).getByRole('progressbar')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
  await expect(dialog.getByRole('switch', { name: FEATURE })).toHaveCount(0);
  // The designs answer while it downloads.
  const chooser = page.waitForEvent('filechooser');
  await dialog.getByRole('button', { name: 'Choose files', exact: true }).click();
  await (await chooser).setFiles(await phoneShots(page, 3));
  await expect(dialog.getByText('Your screenshots, in these designs')).toBeVisible({ timeout: 60_000 });
  await dialog.getByLabel('App name').fill('Nightly');
  await expect(dialog.getByLabel('App name')).toHaveValue('Nightly');
  await expect(dialog.getByRole('heading', { level: 4 }).first()).toBeVisible();

  await page.mouse.move(2, 2);
  await expect(statusIn(dialog)).toHaveText('Designs made for apps like yours come first', { timeout: 60_000 });
  await expect(firstCard(dialog)).toHaveText(inGroup(MONEY));
  const types = log.map((entry) => entry.type);
  expect(types.filter((type) => type === 'download')).toHaveLength(1);
  expect(types.indexOf('load')).toBeGreaterThan(types.indexOf('download'));
  expect(types.filter((type) => type === 'image')).toHaveLength(3);
  expect(requests.some((url) => /huggingface|hf\.co/.test(url))).toBe(false);
});

test('turned off in Settings, Quick start asks for no model and has no row for it', async ({ page, context }) => {
  const { app, requests, log, adapterCalls } = await setUp(page, context, {}, { matching: 'off' });
  const dialog = await openQuickStart(app, page, 3);
  await dialog.getByLabel('App category or keywords').fill('zqx calm');
  await page.waitForTimeout(2500);
  await expect(dialog.getByText(FEATURE)).toHaveCount(0);
  expect(requests).toEqual([]);
  expect(log).toEqual([]);
  expect(await adapterCalls()).toBe(0);
});

test('pause stops the download, resume carries on, and leaving Quick start keeps it going', async ({ page, context }) => {
  const { app, log } = await setUp(page, context, { steps: 6, holdAt: 2 });
  const dialog = await openQuickStart(app, page, 0);
  await page.mouse.move(2, 2);
  await expect(statusIn(dialog)).toContainText('Downloading the model', { timeout: 30_000 });

  await dialog.getByRole('button', { name: 'Pause', exact: true }).click();
  await expect(statusIn(dialog)).toContainText('Download paused at');
  expect(log.map((entry) => entry.type)).toContain('stop');

  await dialog.getByRole('button', { name: 'Resume', exact: true }).click();
  await page.mouse.move(2, 2);
  await expect.poll(() => log.filter((entry) => entry.type === 'download').length, { timeout: 15_000 }).toBe(2);
  await expect(statusIn(dialog)).toContainText('Downloading the model');

  // The download belongs to the app now, not to Quick start.
  const stops = log.filter((entry) => entry.type === 'stop').length;
  await dialog.getByRole('button', { name: 'Back', exact: true }).click();
  await page.waitForTimeout(2500);
  expect(log.filter((entry) => entry.type === 'stop').length).toBe(stops);
});

test('a late answer never replaces a newer search', async ({ page, context }) => {
  const { app } = await setUp(page, context, {
    queryPicks: { zqxa: 'template_lotus-calm', zqxb: 'template_kassa-money' },
    slowWords: { zqxa: 2000 },
  });
  const dialog = await openQuickStart(app, page, 0);
  await page.mouse.move(2, 2);
  await expect(statusIn(dialog)).toHaveText('Add screenshots or words to match designs to your app', { timeout: 30_000 });

  const search = dialog.getByLabel('App category or keywords');
  await search.fill('zqxa');
  await page.waitForTimeout(700);
  await search.fill('zqxb');
  await expect(firstCard(dialog)).toHaveText(inGroup(MONEY), { timeout: 15_000 });
  // The slow answer for the earlier search has arrived by now and changed nothing.
  await page.waitForTimeout(3000);
  await expect(firstCard(dialog)).toHaveText(inGroup(MONEY));
});

test('a design picked before the answer arrives keeps its place until asked', async ({ page, context }) => {
  // An answer late enough to pick a design first, even in WebKit, where a
  // click on the live designs can take seconds.
  const { app } = await setUp(page, context, { steps: 30, shotPick: 'template_kassa-money', slowShots: 2500 });
  const dialog = await openQuickStart(app, page, 3);
  const before = await names(dialog);
  expect(before[0]).not.toMatch(inGroup(MONEY));
  // Cards are the buttons that carry aria-pressed; their Use buttons do not.
  // Picked with the keyboard (a click on the live designs took WebKit 19 s,
  // longer than the answer), then the focus leaves, so only the pick holds.
  const picked = dialog.locator('[role="button"][aria-pressed]').filter({ has: page.getByRole('heading', { name: before[1], level: 4, exact: true }) });
  await picked.focus();
  await page.keyboard.press('Enter');
  await expect(picked).toHaveAttribute('aria-pressed', 'true');
  await dialog.getByLabel('App name').focus();
  await page.mouse.move(2, 2);
  await expect(dialog.getByRole('button', { name: 'Show the new order' })).toBeVisible({ timeout: 30_000 });
  await expect(statusIn(dialog)).toHaveText('A new order is ready to show');
  expect((await names(dialog)).slice(0, 5)).toEqual(before.slice(0, 5));

  await dialog.getByRole('button', { name: 'Show the new order' }).click();
  await expect(firstCard(dialog)).toHaveText(inGroup(MONEY));
  await expect(dialog.locator('[role="button"][aria-pressed="true"]').getByRole('heading', { level: 4 })).toHaveText(before[1]);
});

test('a download that fails says so and keeps ordinary matching', async ({ page, context }) => {
  const { app } = await setUp(page, context, { failDownload: true });
  const dialog = await openQuickStart(app, page, 3);
  await page.mouse.move(2, 2);
  await expect(statusIn(dialog)).toHaveText("The download didn't work. Try again", { timeout: 30_000 });
  await expect(dialog.getByRole('button', { name: 'Try again', exact: true })).toBeVisible();
  await expect(dialog.getByRole('heading', { level: 4 }).first()).toBeVisible();
});

test('without WebGPU it downloads nothing, keeps nothing on the device, and Quick start has no row for the model', async ({ page, context }) => {
  const { app, log, requests } = await setUp(page, context, {}, { gpu: false });
  const dialog = await openQuickStart(app, page, 3);
  const before = await names(dialog);
  await page.mouse.move(2, 2);
  // The design data is read first; the GPU is asked once things are quiet.
  await expect.poll(() => requests.some((url) => /template-embeddings/.test(url)), { timeout: 15_000 }).toBe(true);
  await page.waitForTimeout(3000);
  await expect(dialog.getByText(FEATURE)).toHaveCount(0);
  expect(log.map((entry) => entry.type)).not.toContain('download');
  expect(await names(dialog)).toEqual(before);
  // The look at what is stored, on the way to the GPU, created nothing.
  expect(await modelDatabase(page)).toBe(false);
});

test('turned off while the design data is still loading, matching stops there: no download, no question to the GPU, nothing kept on the device', async ({ page, context }) => {
  let release!: () => void;
  const arrives = new Promise<void>((resolve) => (release = () => resolve()));
  let asked = 0;
  await context.route('**/data/ai/template-embeddings.json', async (route) => {
    asked++;
    await arrives;
    await route.continue();
  });
  const { app, log, adapterCalls } = await setUp(page, context, { steps: 2 });
  // The app asked for the design data as it opened; it hasn't arrived.
  await expect.poll(() => asked, { timeout: 20_000 }).toBeGreaterThan(0);
  await app.dismissStartDialog();
  await app.openSettings();
  const toggle = app.settingsDialog.getByRole('switch', { name: FEATURE });
  await expect(toggle).toBeChecked();
  await toggle.click();
  await expect(toggle).not.toBeChecked();
  release();
  await page.waitForTimeout(2500);
  expect(log).toEqual([]);
  expect(await adapterCalls()).toBe(0);
  // Settings asked how much is stored, and the check had the files to look at.
  expect(await modelDatabase(page)).toBe(false);
});

test('vectors made for another catalog turn matching off with a note, before anything downloads', async ({ page, context }) => {
  const { app, log, adapterCalls } = await setUp(page, context, { shotPick: 'template_lotus-calm' }, {
    bank: (raw) => {
      const templates = raw.templates as Array<{ hash: string }>;
      templates[0] = { ...templates[0], hash: '00000000' };
      return raw;
    },
  });
  const dialog = await openQuickStart(app, page, 3);
  const before = await names(dialog);
  await page.mouse.move(2, 2);
  await expect(statusIn(dialog)).toHaveText('The design list changed after the model data was made. Designs are matched by size and colour', { timeout: 30_000 });
  await page.waitForTimeout(2500);
  expect(await names(dialog)).toEqual(before);
  expect(log).toEqual([]);
  expect(await adapterCalls()).toBe(0);
});

test('typing in Quick start while the model downloads holds the download, and it carries on once things are quiet', async ({ page, context }) => {
  // Long enough to still be going once Quick start is open: it started with the app.
  const { app, log } = await setUp(page, context, { steps: 60, stepMs: 200 });
  const dialog = await openQuickStart(app, page, 0);
  await page.mouse.move(2, 2);
  await expect(statusIn(dialog)).toContainText('Downloading the model', { timeout: 30_000 });

  // The click that opened Quick start held the download a moment: wait for
  // it to carry on, then count holds from now, this test's typing only.
  const all = () => log.filter((entry) => entry.type === 'hold').map((entry) => entry.held);
  await expect.poll(() => all().length === 0 || all().at(-1) === false, { timeout: 10_000 }).toBe(true);
  const earlier = all().length;
  const holds = () => all().slice(earlier);
  const search = dialog.getByLabel('App category or keywords');
  await search.click();
  await page.keyboard.type('meditation', { delay: 60 });
  await expect.poll(holds).toEqual([true]);
  // While held the download stands still.
  const heldAt = await statusIn(dialog).textContent();
  await page.waitForTimeout(800);
  await expect(statusIn(dialog)).toHaveText(heldAt!);
  // A moment after the last key it carries on, the same download, and finishes.
  await expect.poll(holds, { timeout: 10_000 }).toEqual([true, false]);
  await expect(statusIn(dialog)).not.toContainText('Downloading', { timeout: 30_000 });
  expect(log.filter((entry) => entry.type === 'download')).toHaveLength(1);
  expect(log.map((entry) => entry.type)).not.toContain('stop');
});

test('a hidden page keeps the download going and asks nothing of the model until it is in front again', async ({ page, context }) => {
  // Long enough to still be going once Quick start is open: it started with the app.
  const { app, log, setHidden } = await setUp(page, context, { steps: 60, stepMs: 250, shotPick: 'template_kassa-money' });
  const dialog = await openQuickStart(app, page, 3);
  await page.mouse.move(2, 2);
  await expect(statusIn(dialog)).toContainText('Downloading the model', { timeout: 30_000 });
  const types = () => log.map((entry) => entry.type);
  const holds = () => log.filter((entry) => entry.type === 'hold').map((entry) => entry.held);
  const earlier = holds().length;
  await setHidden(true);
  // Hidden, nothing holds the download and it runs to the end...
  await expect(statusIn(dialog)).not.toContainText('Downloading', { timeout: 30_000 });
  expect(holds().slice(earlier)).not.toContain(true);
  // ...and nothing is asked of the model until the page is back.
  await page.waitForTimeout(2000);
  expect(types()).not.toContain('load');
  expect(types()).not.toContain('image');
  await setHidden(false);
  await expect(statusIn(dialog)).toHaveText('Designs made for apps like yours come first', { timeout: 30_000 });

  // Ready, and hidden again: a new search waits for the page to come back.
  const asked = types().length;
  await setHidden(true);
  await dialog.getByLabel('App category or keywords').fill('money');
  await page.waitForTimeout(3000);
  expect(types().slice(asked)).not.toContain('texts');
  await setHidden(false);
  await expect.poll(() => types().slice(asked), { timeout: 15_000 }).toContain('texts');
});

test('a screenshot being read when the page goes to the background stops there, the designs stay put, and it is read again once the page is back', async ({ page, context }) => {
  // One screenshot: its answer is the last step, the one that would reorder
  // the designs. The answer waits for the test, so the page is hidden while
  // the request is in the worker however slow the browser is.
  const { app, log, setHidden, release } = await setUp(page, context, { steps: 2, shotPick: 'template_kassa-money', holdShots: true });
  const dialog = await openQuickStart(app, page, 1);
  const before = await names(dialog);
  expect(before[0]).not.toMatch(inGroup(MONEY));
  await page.mouse.move(2, 2);
  const count = (type: string) => log.filter((entry) => entry.type === type).length;
  await expect.poll(() => count('image'), { timeout: 30_000 }).toBe(1);
  await setHidden(true);
  // The answer that request would give: a worker still running gives it now.
  release();
  await page.waitForTimeout(3000);
  expect(await names(dialog)).toEqual(before);
  expect(count('image')).toBe(1);
  await setHidden(false);
  await expect(firstCard(dialog)).toHaveText(inGroup(MONEY), { timeout: 30_000 });
  // A new worker: the model loaded again and the screenshot read again.
  expect(count('load')).toBe(2);
  expect(count('image')).toBe(2);
});

test('a model left loaded after a match is let go when the page goes to the background, and loads again for the next search', async ({ page, context }) => {
  const { app, log, setHidden } = await setUp(page, context, { steps: 2, shotPick: 'template_kassa-money' });
  const dialog = await openQuickStart(app, page, 1);
  await page.mouse.move(2, 2);
  await expect(firstCard(dialog)).toHaveText(inGroup(MONEY), { timeout: 30_000 });
  const count = (type: string) => log.filter((entry) => entry.type === type).length;
  expect(count('load')).toBe(1);
  await page.evaluate(() => {
    const w = window as unknown as { __ended: number };
    w.__ended = 0;
    const end = Worker.prototype.terminate;
    Worker.prototype.terminate = function (this: Worker) {
      w.__ended++;
      return end.call(this);
    };
  });
  await setHidden(true);
  // Behind other windows WebKit ends a page at a lower mark, and the model is most of it.
  expect(await page.evaluate(() => (window as unknown as { __ended: number }).__ended), 'the loaded model stays in memory in the background').toBe(1);
  await setHidden(false);
  await dialog.getByLabel('App category or keywords').fill('money');
  await expect.poll(() => count('texts'), { timeout: 15_000 }).toBe(1);
  expect(count('load'), 'the model loaded again, in a new worker').toBe(2);
});

test('when the model fails after leaving the order as it was, the line names no button that is not there', async ({ page, context }) => {
  // Screenshots answered by a vector no design is closer to than another.
  const { app } = await setUp(page, context, { steps: 2, shotPick: 'none', failWords: ['zqxfail'] });
  const dialog = await openQuickStart(app, page, 3);
  await page.mouse.move(2, 2);
  await expect(statusIn(dialog)).toHaveText('Designs made for apps like yours come first', { timeout: 30_000 });
  const matched = await names(dialog);
  // A design picked holds the order. With the keyboard, then the focus
  // leaves the designs, so only the pick holds (a click on the live designs
  // can take WebKit seconds).
  const pick = dialog.locator('[role="button"][aria-pressed]').nth(2);
  await pick.focus();
  await page.keyboard.press('Enter');
  await expect(pick).toHaveAttribute('aria-pressed', 'true');
  await dialog.getByLabel('App name').focus();
  await page.mouse.move(2, 2);
  await dialog.getByLabel('App category or keywords').fill('zqxfail');
  await expect(statusIn(dialog)).toHaveText("The model couldn't read this. Designs are matched by size and colour", { timeout: 15_000 });
  await expect(dialog.getByRole('button', { name: 'Show the new order' })).toHaveCount(0);
  expect(await names(dialog)).toEqual(matched);
});

test('on by default, the model downloads as soon as the app opens without Quick start, and the Settings switch stops and starts it', async ({ page, context }) => {
  const { app, log, requests, adapterCalls } = await setUp(page, context, { steps: 200, stepMs: 100 });
  const downloads = () => log.filter((entry) => entry.type === 'download').length;
  // The start window is on the templates; Quick start is never opened here.
  await expect.poll(downloads, { timeout: 20_000 }).toBe(1);
  expect(await adapterCalls()).toBe(1);
  expect(requests.some((url) => /template-embeddings/.test(url))).toBe(true);
  expect(requests.some((url) => /huggingface|hf\.co/.test(url))).toBe(false);

  await app.dismissStartDialog();
  await app.openSettings();
  const toggle = app.settingsDialog.getByRole('switch', { name: FEATURE });
  await expect(toggle).toBeChecked();
  // Off ends the worker, and its download with it, and nothing starts again.
  await toggle.click();
  await expect(toggle).not.toBeChecked();
  await page.waitForTimeout(2500);
  expect(downloads()).toBe(1);
  // On again: the download starts over in the background once things are quiet.
  await toggle.click();
  await expect(toggle).toBeChecked();
  await expect.poll(downloads, { timeout: 20_000 }).toBe(2);
});

test('keyboard focus on a design holds the order after the pointer leaves the designs', async ({ page, context }) => {
  // A search the model answers late, so the focus is on a design by then.
  const { app } = await setUp(page, context, { steps: 2, queryPicks: { zqxm: 'template_kassa-money' }, slowWords: { zqxm: 3000 } });
  const dialog = await openQuickStart(app, page, 0);
  await page.mouse.move(2, 2);
  await expect(statusIn(dialog)).toHaveText('Add screenshots or words to match designs to your app', { timeout: 30_000 });
  const before = await names(dialog);
  expect(before[0]).not.toMatch(inGroup(MONEY));
  // The pointer rests on a design, the search changes, the design takes the
  // focus (WebKit takes seconds to hover over the live designs, so the hover
  // comes first), and then the pointer leaves the designs.
  const card = dialog.locator('[role="button"][aria-pressed]').nth(1);
  await card.hover();
  await dialog.getByLabel('App category or keywords').fill('zqxm');
  await card.focus();
  await page.mouse.move(2, 2);
  await expect(dialog.getByRole('button', { name: 'Show the new order' })).toBeVisible({ timeout: 30_000 });
  await expect(statusIn(dialog)).toHaveText('A new order is ready to show');
  await expect(card).toBeFocused();
  // A word nothing matches leaves the plain order as it was.
  expect((await names(dialog)).slice(0, 6)).toEqual(before.slice(0, 6));
  // The focus leaves the designs: the order follows.
  await dialog.getByLabel('App name').focus();
  await expect(firstCard(dialog)).toHaveText(inGroup(MONEY));
  await expect(dialog.getByRole('button', { name: 'Show the new order' })).toBeHidden();
});

test('the picked design stays on screen with its Use button when the new order would push it out', async ({ page, context }) => {
  const { app } = await setUp(page, context, { steps: 2, shotPick: 'template_kassa-money', failWords: ['zqxfail'] });
  const dialog = await openQuickStart(app, page, 3);
  const cards = dialog.locator('[role="button"][aria-pressed]');
  await page.mouse.move(2, 2);
  await expect(statusIn(dialog)).toHaveText('Designs made for apps like yours come first', { timeout: 30_000 });
  await expect(cards).toHaveCount(36);
  const matched = await names(dialog);
  // A search the model can't read brings back the plain order, nothing held.
  const search = dialog.getByLabel('App category or keywords');
  await search.fill('zqxfail');
  await expect(statusIn(dialog)).toHaveText("The model couldn't read this. Designs are matched by size and colour", { timeout: 15_000 });
  const plain = await names(dialog);
  // A design the model's order leaves out of the 36 shown: pick it.
  const name = plain.find((n) => !matched.includes(n));
  expect(name, 'the model leaves at least one design out').toBeTruthy();
  const picked = cards.filter({ has: page.getByRole('heading', { name: name!, level: 4, exact: true }) });
  await picked.scrollIntoViewIfNeeded();
  await picked.click();
  await expect(picked).toHaveAttribute('aria-pressed', 'true');
  // The model's order again, held for the button while a design is picked.
  await search.fill('');
  await dialog.getByRole('button', { name: 'Try again', exact: true }).click();
  await page.mouse.move(2, 2);
  await dialog.getByRole('button', { name: 'Show the new order' }).click({ timeout: 30_000 });
  await expect(firstCard(dialog)).toHaveText(inGroup(MONEY));
  // The new order ranks it below the 36 shown, and it is still there, still picked.
  await expect(cards).toHaveCount(37);
  await expect(cards.last().getByRole('heading', { level: 4 })).toHaveText(name!);
  await expect(cards.last()).toHaveAttribute('aria-pressed', 'true');
  await expect(cards.last().getByRole('button', { name: 'Use', exact: true })).toBeVisible();
});

test('when the model fails the plain order comes back, at once or from the button while a design is picked', async ({ page, context }) => {
  // An answer late enough to read the plain order first, even in WebKit.
  const { app } = await setUp(page, context, { steps: 10, shotPick: 'template_kassa-money', failWords: ['zqxfail'], slowShots: 3000 });
  const dialog = await openQuickStart(app, page, 3);
  const before = await names(dialog);
  await page.mouse.move(2, 2);
  await expect(statusIn(dialog)).toHaveText('Designs made for apps like yours come first', { timeout: 30_000 });
  await expect(firstCard(dialog)).toHaveText(inGroup(MONEY));

  // Nothing held: the plain order at once, and the line says so.
  const search = dialog.getByLabel('App category or keywords');
  await search.fill('zqxfail');
  await expect(statusIn(dialog)).toHaveText("The model couldn't read this. Designs are matched by size and colour", { timeout: 15_000 });
  expect(await names(dialog)).toEqual(before);
  await expect(dialog.getByRole('button', { name: 'Try again', exact: true })).toBeVisible();

  // Matched again, then a design picked and the model fails: the order holds,
  // the line says how to get the plain one, and the button gives it.
  await search.fill('');
  await dialog.getByRole('button', { name: 'Try again', exact: true }).click();
  await page.mouse.move(2, 2);
  await expect(statusIn(dialog)).toHaveText('Designs made for apps like yours come first', { timeout: 30_000 });
  const matched = await names(dialog);
  // In view first: WebKit's click on a card below the fold never reached it.
  const pick = dialog.locator('[role="button"][aria-pressed]').nth(2);
  await pick.scrollIntoViewIfNeeded();
  await pick.click();
  await expect(pick).toHaveAttribute('aria-pressed', 'true');
  await page.mouse.move(2, 2);
  await search.fill('zqxfail');
  await expect(statusIn(dialog)).toHaveText("The model couldn't read this. Show the new order to match designs by size and colour", { timeout: 15_000 });
  expect(await names(dialog)).toEqual(matched);
  await dialog.getByRole('button', { name: 'Show the new order' }).click();
  await expect(statusIn(dialog)).toHaveText("The model couldn't read this. Designs are matched by size and colour");
  expect((await names(dialog)).slice(0, 36)).toEqual(before);
});

test('removing the model turns matching off and keeps the projects and their screenshots', async ({ page, context }) => {
  const { app } = await setUp(page, context, { shotPick: 'template_lotus-calm' });
  const dialog = await openQuickStart(app, page, 3);
  await page.mouse.move(2, 2);
  await expect(statusIn(dialog)).toHaveText('Designs made for apps like yours come first', { timeout: 30_000 });
  // The first card's own Use button (the colour swatches are named "Use #... as the accent colour").
  await dialog.locator('[role="button"][aria-pressed]').first().getByRole('button', { name: 'Use', exact: true }).click();
  await expect(app.artboards.first()).toBeVisible({ timeout: 60_000 });

  const counts = () =>
    page.evaluate(
      () =>
        new Promise<{ projects: number; media: number; files: number }>((resolve) => {
          const out = { projects: -1, media: -1, files: -1 };
          const project = indexedDB.open('ProjectDatabase');
          project.onsuccess = () => {
            const db = project.result;
            const tx = db.transaction(['projects', 'media']);
            const projects = tx.objectStore('projects').count();
            const media = tx.objectStore('media').count();
            tx.oncomplete = () => {
              out.projects = projects.result;
              out.media = media.result;
              db.close();
              const model = indexedDB.open('OpenScreenshotGeneratorTemplateMatching');
              model.onsuccess = () => {
                const mdb = model.result;
                const files = mdb.objectStoreNames.contains('files') ? mdb.transaction('files').objectStore('files').count() : null;
                if (!files) {
                  out.files = 0;
                  mdb.close();
                  resolve(out);
                  return;
                }
                files.onsuccess = () => {
                  out.files = files.result;
                  mdb.close();
                  resolve(out);
                };
              };
            };
          };
        })
    );
  // The project is written a moment after it opens.
  await expect.poll(async () => (await counts()).projects, { timeout: 15_000 }).toBeGreaterThan(0);
  const before = await counts();
  expect(before.files).toBeGreaterThan(0);

  await app.openSettings();
  const toggle = app.settingsDialog.getByRole('switch', { name: FEATURE });
  await expect(toggle).toBeChecked();
  const remove = app.settingsDialog.getByRole('button', { name: 'Remove', exact: true });
  await expect(remove).toBeVisible();
  await remove.click();
  await expect(remove).toBeHidden({ timeout: 15_000 });
  // Off, or the model would download again the next time Quick start opens.
  await expect(toggle).not.toBeChecked();

  const after = await counts();
  expect(after.files).toBe(0);
  expect(after.projects).toBe(before.projects);
  expect(after.media).toBe(before.media);
});
