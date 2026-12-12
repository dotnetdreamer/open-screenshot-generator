import type { Locator, Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { test, expect } from '../fixtures/test';
import { waitForProject } from '../fixtures/db';
import { Editor } from '../helpers/editor';

/**
 * The editor's settings as one file (src/lib/settingsBackup): saved to a file
 * and opened again, and kept in the user's own GitHub, whose API is answered
 * here. Copies in our cloud and in Google Drive follow the same code; the
 * timing of the ones kept up to date, and everything that can go wrong with
 * them, is in tests/unit/settingsSync.test.ts.
 */

const WHEEL_ZOOM = 'open-screenshot-generator.wheel-zoom';
const ACCOUNT = { provider: 'github', account: { id: '42', name: 'Test Person' }, accessToken: 'e2e-token' };

interface SettingsFile {
  kind: string;
  id: string;
  device: string;
  settings: { theme?: string; switches?: Record<string, boolean>; layout?: { panels: Record<string, { size: string }>; barOrder: string[] | null } };
}

/** What another computer saved: dark, no wheel zoom, the palette in one column and Growth first on the bar. */
const FROM_ANOTHER = {
  kind: 'open-screenshot-generator-settings',
  formatVersion: 1,
  id: 'saved-by-another',
  savedAt: '2026-11-03T14:02:00.000Z',
  device: 'Mac app',
  settings: {
    theme: 'dark',
    switches: { wheelZoom: false },
    layout: {
      panels: { editor: { size: 'narrow', lastOpen: 'narrow' } },
      barOrder: ['growth', 'editor', 'capture', 'cutout', 'compliance', '|', 'discover', 'website', 'seo'],
    },
  },
};

/** The gists of one GitHub account, by id, each with one file. */
class Gists {
  readonly all = new Map<string, { id: string; description: string; public: boolean; content: string }>();
  /** Every request that changes something. */
  readonly writes: string[] = [];
  /** Answers 401 to everything, slowly enough to see the row at work, as for a token that was revoked. */
  refused = false;

  hold(content: object): void {
    this.all.set('g1', { id: 'g1', description: 'Open Screenshot Generator settings [open-screenshot-generator-settings]', public: false, content: JSON.stringify(content) });
  }

  get file(): SettingsFile | null {
    const gist = this.all.get('g1');
    return gist ? (JSON.parse(gist.content) as SettingsFile) : null;
  }

  async answer(page: Page): Promise<void> {
    await page.route('https://api.github.com/**', async (route) => {
      const request = route.request();
      const { pathname } = new URL(request.url());
      const json = (status: number, body: unknown) =>
        route.fulfill({ status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }, body: JSON.stringify(body) });
      const shown = (id: string) => {
        const { content, ...gist } = this.all.get(id)!;
        return { ...gist, updated_at: '2026-11-03T14:02:00Z', files: { 'settings.json': { filename: 'settings.json', content } } };
      };
      const id = /^\/gists\/(\w+)$/.exec(pathname)?.[1];
      if (request.method() === 'OPTIONS') return json(200, {});
      if (this.refused) {
        await new Promise((resolve) => setTimeout(resolve, 1_500));
        return json(401, { message: 'Bad credentials' });
      }
      if (pathname === '/gists' && request.method() === 'GET') return json(200, [...this.all.keys()].map(shown));
      if (pathname === '/gists' && request.method() === 'POST') {
        const body = request.postDataJSON() as { description: string; public: boolean; files: Record<string, { content: string }> };
        this.writes.push('POST');
        this.all.set('g1', { id: 'g1', description: body.description, public: body.public, content: body.files['settings.json'].content });
        return json(201, shown('g1'));
      }
      if (id && this.all.has(id) && request.method() === 'PATCH') {
        const body = request.postDataJSON() as { files: Record<string, { content: string }> };
        this.writes.push('PATCH');
        this.all.get(id)!.content = body.files['settings.json'].content;
        return json(200, shown(id));
      }
      if (id && this.all.has(id)) return json(200, shown(id));
      return json(404, {});
    });
  }
}

/** The editor, signed in to GitHub, with a blank project on the canvas. `path` opens it as another window. */
async function signedIn(page: Page, gists: Gists, stored: Record<string, string> = {}, path = '/'): Promise<Editor> {
  await gists.answer(page);
  await page.addInitScript(
    ([account, rest]) => {
      localStorage.setItem('open-screenshot-generator.account', account as string);
      for (const [key, value] of Object.entries(rest as Record<string, string>)) localStorage.setItem(key, value);
    },
    [JSON.stringify(ACCOUNT), stored] as const
  );
  const app = new Editor(page);
  await app.goto(path);
  await app.startBlankProject();
  await waitForProject(page, () => true);
  return app;
}

const row = (app: Editor): Locator => app.settingsDialog.locator('[data-settings-place="github"]');
const rowStatus = (app: Editor): Locator => row(app).locator('[aria-live]');
const offer = (page: Page): Locator => page.getByTestId('settings-offer');
/** The app's one toast. An open dialog hides it from role queries. */
const toast = (page: Page): Locator => page.locator('[data-toast-viewport]');

/**
 * The contrast of a text against the first background under it that is not
 * see-through, by the WCAG formula. Waits out the dialog's colour change
 * first: a theme switch fades its background.
 */
async function contrast(text: Locator): Promise<number> {
  return text.evaluate(async (element) => {
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const fading = (element.closest('[role="dialog"]') ?? element).getAnimations({ subtree: true }).filter((animation) => animation instanceof CSSTransition);
    await Promise.all(fading.map((animation) => animation.finished.catch(() => undefined)));
    const channels = (color: string) => (color.match(/[\d.]+/g) ?? []).map(Number);
    const luminance = (color: string) => {
      const [r, g, b] = channels(color).slice(0, 3).map((value) => {
        const c = value / 255;
        return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    let under: Element | null = element;
    let background = 'rgb(255, 255, 255)';
    for (; under; under = under.parentElement) {
      const color = getComputedStyle(under).backgroundColor;
      if (channels(color)[3] !== 0) {
        background = color;
        break;
      }
    }
    const [light, dark] = [luminance(getComputedStyle(element).color), luminance(background)].sort((a, b) => b - a);
    return (light + 0.05) / (dark + 0.05);
  });
}

/** The settings these tests change, as they are on the page now. */
async function now(page: Page) {
  const order = await page
    .getByTestId('activity-bar')
    .locator('[data-bar-item]')
    .evaluateAll((items) => items.slice(0, 2).map((item) => item.getAttribute('data-bar-item')));
  const panel = await page.locator('[data-side-panel="editor"]').getAttribute('data-panel-state');
  const rest = await page.evaluate((key) => ({ dark: document.documentElement.classList.contains('dark'), wheelZoom: localStorage.getItem(key) !== '0' }), WHEEL_ZOOM);
  return { ...rest, panel, order };
}
const FRESH = { dark: false, wheelZoom: true, panel: 'wide', order: ['editor', 'capture'] };
const RESTORED = { dark: true, wheelZoom: false, panel: 'narrow', order: ['growth', 'editor'] };

test('every setting is in reach in a short window', async ({ app, page }) => {
  await app.startBlankProject();
  await page.setViewportSize({ width: 1280, height: 560 });
  await app.openSettings();
  const dialog = app.settingsDialog;
  const box = (await dialog.boundingBox())!;
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height).toBeLessThanOrEqual(560);
  const last = dialog.getByRole('button', { name: 'View tips' });
  await expect(last).not.toBeInViewport();
  await page.keyboard.press('End');
  await expect(last).toBeInViewport({ ratio: 1 });
  // The title and Close stay where they are.
  await expect(dialog.getByRole('heading', { name: 'Settings', exact: true })).toBeInViewport({ ratio: 1 });
  await expect(dialog.getByRole('button', { name: 'Close', exact: true })).toBeInViewport({ ratio: 1 });
});

test('a settings file brings the theme, the switches, the panels and the buttons back', async ({ app, page, isDesktop, tauri }) => {
  await app.startBlankProject();
  await waitForProject(page, () => true);
  expect(await now(page)).toEqual(FRESH);

  await page.locator('[data-panel-handle="editor"]').dblclick();
  const growth = page.getByTestId('activity-bar').locator('[data-bar-item="growth"] button');
  await growth.focus();
  for (let place = 0; place < 3; place++) await page.keyboard.press('Alt+ArrowUp');
  await app.openSettings();
  const settings = app.settingsDialog;
  await settings.getByRole('radio', { name: 'Dark', exact: true }).click();
  await settings.getByLabel('Zoom with the mouse wheel').click();
  await expect.poll(() => now(page)).toEqual(RESTORED);

  let text: string;
  const save = settings.getByRole('button', { name: 'Save a file', exact: true });
  if (isDesktop) {
    await save.click();
    expect((await tauri.waitForFiles(1)).map((file) => file.path)).toEqual(['/tmp/osg-e2e/Open Screenshot Generator settings.json']);
    // What it wrote is not kept there, so a file with the same settings stands in.
    text = JSON.stringify(FROM_ANOTHER);
  } else {
    const downloaded = page.waitForEvent('download');
    await save.click();
    const download = await downloaded;
    expect(download.suggestedFilename()).toBe('Open Screenshot Generator settings.json');
    text = await readFile((await download.path())!, 'utf8');
    expect(JSON.parse(text)).toMatchObject({ kind: 'open-screenshot-generator-settings', formatVersion: 1, settings: { theme: 'dark', switches: { wheelZoom: false } } });
  }

  // Another computer, or this one after the settings were changed.
  await settings.getByRole('radio', { name: 'Light', exact: true }).click();
  await settings.getByLabel('Zoom with the mouse wheel').click();
  await settings.getByRole('button', { name: 'Put back' }).click();
  await expect.poll(() => now(page)).toEqual(FRESH);

  const picker = settings.getByLabel('Open a settings file');
  await picker.setInputFiles({ name: 'settings.json', mimeType: 'application/json', buffer: Buffer.from(text) });
  await expect(toast(page).getByText('Your settings are restored', { exact: true })).toBeVisible();
  await expect.poll(() => now(page)).toEqual(RESTORED);
  // The switch in the open dialog moved too.
  await expect(settings.getByLabel('Zoom with the mouse wheel')).not.toBeChecked();

  await toast(page).getByText('Undo', { exact: true }).click();
  await expect.poll(() => now(page)).toEqual(FRESH);

  // Right in everything but whose it is.
  const another = JSON.stringify({ ...JSON.parse(text), kind: 'another-app-settings' });
  await picker.setInputFiles({ name: 'another.json', mimeType: 'application/json', buffer: Buffer.from(another) });
  await expect(toast(page).getByText('Those settings could not be used', { exact: true })).toBeVisible();
  expect(await now(page)).toEqual(FRESH);
});

test('a file saved at the defaults puts the defaults back, and the open dialog shows them', async ({ app, page, isDesktop }) => {
  test.skip(isDesktop, 'the desktop app writes the file through Tauri, and the stand-in keeps no copy of it');
  await app.startBlankProject();
  await waitForProject(page, () => true);
  // The fixture turns the tips off: back to a new install's, where nothing is stored.
  await page.evaluate(() => localStorage.removeItem('open-screenshot-generator.show-startup-tips'));
  await app.openSettings();
  const settings = app.settingsDialog;
  const tips = settings.getByLabel('Show tips at startup');
  await expect(tips).toBeChecked();
  const downloaded = page.waitForEvent('download');
  await settings.getByRole('button', { name: 'Save a file', exact: true }).click();
  const text = await readFile((await (await downloaded).path())!, 'utf8');
  expect(JSON.parse(text).settings).toMatchObject({ rightPanel: { open: true, tab: 'properties' }, timeline: { open: true }, startupTips: true });

  await tips.click();
  await expect(tips).not.toBeChecked();
  await settings.getByRole('button', { name: 'Close', exact: true }).click();
  await page.getByRole('button', { name: 'Collapse right panel' }).click();
  await expect(page.getByRole('button', { name: 'Expand right panel' })).toBeVisible();

  await app.openSettings();
  await settings.getByLabel('Open a settings file').setInputFiles({ name: 'settings.json', mimeType: 'application/json', buffer: Buffer.from(text) });
  await expect(toast(page).getByText('Your settings are restored', { exact: true })).toBeVisible();
  await expect(tips).toBeChecked();
  await settings.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Collapse right panel' })).toBeVisible();
});

/** Google's sign-in script as it acts while the person's Google session lasts: a new token at once, no window. */
const RENEWING_SIGN_IN = `window.google = { accounts: { oauth2: {
  initTokenClient: (config) => ({ callback: config.callback, requestAccessToken: () => setTimeout(() => config.callback({ access_token: 'renewed', expires_in: 3600 })) }),
  revoke: (token, done) => done(),
} } };`;

/**
 * Signed in to Google in a browser whose sign-in ran out, with a copy saved
 * there by hand once and kept up to date, and other settings here now. Google
 * itself is never reached: the requests made to it are returned. Given
 * `there`, a stand-in for Google's sign-in script renews the sign-in without
 * a window, and Drive holds that file, saved by another computer; any other
 * request is still refused.
 */
async function lapsedGoogle(page: Page, there?: object): Promise<string[]> {
  const id = 'g-42';
  const google: string[] = [];
  await page.route(/^https:\/\/(www\.googleapis\.com|accounts\.google\.com)\//, (route) => {
    const request = route.request();
    google.push(`${request.method()} ${request.url()}`);
    const { pathname, searchParams } = new URL(request.url());
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
    const json = (body: unknown) => route.fulfill({ headers, contentType: 'application/json', body: JSON.stringify(body) });
    if (!there) return route.abort();
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 200, headers });
    if (pathname === '/gsi/client') return route.fulfill({ contentType: 'text/javascript', body: RENEWING_SIGN_IN });
    if (request.method() !== 'GET') return route.abort();
    if (pathname === '/drive/v3/files' && searchParams.get('q')?.includes('absSettings')) return json({ files: [{ id: 'drive-copy' }] });
    if (pathname === '/drive/v3/files/drive-copy' && searchParams.get('alt') === 'media') return json(there);
    return route.abort();
  });
  await page.addInitScript(
    ([session, known]) => {
      localStorage.setItem('open-screenshot-generator.account', session);
      localStorage.setItem('open-screenshot-generator.settings-copies', known);
      localStorage.setItem('open-screenshot-generator.settings-account-sync', '1');
    },
    [
      JSON.stringify({ provider: 'google', account: { id, name: 'Test Person' }, accessToken: 'ran-out', expiresAt: Date.now() - 60_000 }),
      // Saved there by hand once, with other settings than these.
      JSON.stringify({ [`google:${id}`]: { copy: { id: 'saved-here', savedAt: '2026-12-01T10:00:00.000Z', device: 'Chrome on Mac' }, fingerprint: 'other settings' } }),
    ] as const
  );
  return google;
}

const SIGN_IN_TO_UPDATE = 'Sign in again to keep this copy up to date';

test('a Google sign-in that ran out says so on its row and on the Settings button', async ({ app, page, isDesktop }) => {
  test.skip(isDesktop, "a desktop Google sign-in renews itself, and the stand-in answers the page's own requests");
  const google = await lapsedGoogle(page);
  await app.goto();
  await app.startBlankProject();
  const settingsButton = page.getByTestId('activity-bar').getByRole('button', { name: 'Settings', exact: true });
  await expect(page.getByTestId('settings-alert')).toBeVisible({ timeout: 45_000 });
  await expect(settingsButton).toHaveAttribute('title', 'Sign in again to keep your settings copy up to date');
  expect(google).toEqual([]);

  await app.openSettings();
  const drive = app.settingsDialog.locator('[data-settings-place="google"]');
  const ask = drive.getByTestId('settings-place-status');
  await expect(ask).toHaveText(SIGN_IN_TO_UPDATE);
  // Small text, so 4.5:1 at least, in both themes.
  const light = await contrast(ask);
  await app.settingsDialog.getByRole('radio', { name: 'Dark', exact: true }).click();
  await expect(page.locator('html')).toHaveClass(/\bdark\b/);
  const dark = await contrast(ask);
  test.info().annotations.push({ type: 'contrast', description: `light ${light.toFixed(2)}:1, dark ${dark.toFixed(2)}:1` });
  expect(light).toBeGreaterThanOrEqual(4.5);
  expect(dark).toBeGreaterThanOrEqual(4.5);
  await expect(ask).toHaveText(SIGN_IN_TO_UPDATE);
  // Google cannot answer here, so the click ends on the sign-in screen, where Google is connected again.
  await drive.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(app.settingsDialog).toHaveCount(0);
  await expect(page.getByRole('dialog', { name: 'Sign in' }).getByRole('button', { name: 'Continue with Google' })).toBeVisible();
});

test('turning off the Google copy takes the ask to sign in away at once', async ({ app, page, isDesktop }) => {
  test.skip(isDesktop, "a desktop Google sign-in renews itself, and the stand-in answers the page's own requests");
  const google = await lapsedGoogle(page);
  await app.goto();
  await app.startBlankProject();
  const alert = page.getByTestId('settings-alert');
  await expect(alert).toBeVisible({ timeout: 45_000 });

  await app.openSettings();
  const drive = app.settingsDialog.locator('[data-settings-place="google"]');
  const ask = drive.getByTestId('settings-place-status');
  await expect(ask).toHaveText(SIGN_IN_TO_UPDATE);
  await drive.getByRole('switch', { name: 'Keep this copy up to date' }).click();
  await expect(ask).not.toHaveText(SIGN_IN_TO_UPDATE, { timeout: 1_000 });
  await expect(drive.getByRole('button', { name: 'Sign in', exact: true })).toHaveCount(0, { timeout: 1_000 });
  await expect(alert).toHaveCount(0, { timeout: 1_000 });

  await app.settingsDialog.getByRole('button', { name: 'Close', exact: true }).click();
  // The change still waits here, but nothing is to be sent: past the next update round, nothing asks again.
  await page.waitForTimeout(6_000);
  await expect(alert).toHaveCount(0);
  await expect(page.getByTestId('activity-bar').getByRole('button', { name: 'Settings', exact: true })).not.toHaveAttribute(
    'title',
    'Sign in again to keep your settings copy up to date'
  );
  expect(google).toEqual([]);
});

test('a Google sign-in the click renews that meets a newer copy stops asking, and Restore and the offer come back', async ({ app, page, isDesktop }) => {
  test.skip(isDesktop, "a desktop Google sign-in renews itself, and the stand-in answers the page's own requests");
  const google = await lapsedGoogle(page, FROM_ANOTHER);
  await app.goto();
  await app.startBlankProject();
  const alert = page.getByTestId('settings-alert');
  await expect(alert).toBeVisible({ timeout: 45_000 });
  expect(google, 'nothing reaches Google before the click').toEqual([]);

  await app.openSettings();
  const drive = app.settingsDialog.locator('[data-settings-place="google"]');
  const status = drive.getByTestId('settings-place-status');
  await expect(status).toHaveText(SIGN_IN_TO_UPDATE);
  await drive.getByRole('button', { name: 'Sign in', exact: true }).click();
  const question = drive.getByRole('alert');
  await expect(question).toContainText('Replace it with the settings on this computer?');
  // As with GitHub: one read each, at the moment the newer copy is found.
  expect(await alert.count(), 'the dot goes when the newer copy is found').toBe(0);
  expect(await drive.getByRole('button', { name: 'Sign in', exact: true }).count(), 'Sign in gives way to Restore').toBe(0);
  await question.getByRole('button', { name: 'Cancel' }).click();
  await expect(status).toHaveText(/^Saved from Mac app, .* Restore to use it here, or Save to replace it$/);
  await expect(drive.getByRole('button', { name: 'Restore your settings from Google Drive' })).toBeEnabled();
  await expect(alert).toHaveCount(0);
  await app.settingsDialog.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(offer(page)).toBeVisible();
  expect(google.some((request) => request.endsWith('/gsi/client')), 'the click renewed the sign-in').toBe(true);
  expect(google.filter((request) => !/^(GET|OPTIONS) /.test(request)), 'nothing was written to Drive').toEqual([]);
});

test.describe('a copy in GitHub', () => {
  test.beforeEach(({ isDesktop }) => {
    test.skip(isDesktop, "the fake GitHub answers the page's own requests, and the desktop app's go through Tauri");
  });

  test('is saved when asked, in one private place, and restored', async ({ page }) => {
    const gists = new Gists();
    // Its switch is on, from settings restored from a file, say. Nobody saved here yet.
    const app = await signedIn(page, gists, { 'open-screenshot-generator.settings-account-sync': '1' });
    await app.openSettings();
    await expect(rowStatus(app)).toHaveText('No copy yet');
    await expect(row(app).getByRole('button', { name: 'Restore your settings from GitHub' })).toBeDisabled();
    const settings = app.settingsDialog;
    await settings.getByRole('radio', { name: 'Dark', exact: true }).click();
    // A switch is sent 4 seconds after it was flipped, where a copy is kept up to date.
    await settings.getByLabel('Zoom with the mouse wheel').click();
    await page.waitForTimeout(6_000);
    expect(gists.writes).toEqual([]);

    await row(app).getByRole('button', { name: 'Save your settings to GitHub' }).click();
    await expect(rowStatus(app)).toHaveText(/^Saved today at /);
    expect(gists.writes).toEqual(['POST']);
    expect(gists.all.get('g1')).toMatchObject({ public: false });
    expect(gists.file?.settings.theme).toBe('dark');

    await row(app).getByRole('button', { name: 'Save your settings to GitHub' }).click();
    await expect.poll(() => gists.writes).toEqual(['POST', 'PATCH']);

    await settings.getByRole('radio', { name: 'Light', exact: true }).click();
    await expect.poll(async () => (await now(page)).dark).toBe(false);
    await row(app).getByRole('button', { name: 'Restore your settings from GitHub' }).click();
    await expect.poll(async () => (await now(page)).dark).toBe(true);
  });

  test('from another computer is offered on a card, and Restore puts it in place', async ({ page }) => {
    const gists = new Gists();
    gists.hold(FROM_ANOTHER);
    await signedIn(page, gists);
    await expect(offer(page)).toBeVisible({ timeout: 30_000 });
    await expect(offer(page)).toContainText('Your settings are in GitHub');
    await expect(offer(page)).toContainText('Saved from Mac app');
    expect(await now(page)).toEqual(FRESH);

    await offer(page).getByRole('button', { name: 'Restore', exact: true }).click();
    await expect.poll(() => now(page)).toEqual(RESTORED);
    await expect(offer(page)).toHaveCount(0);
    await toast(page).getByText('Undo', { exact: true }).click();
    await expect.poll(() => now(page)).toEqual(FRESH);
    expect(gists.writes).toEqual([]);
  });

  test('from another computer that was turned down is not offered again, or written over unasked', async ({ page }) => {
    const gists = new Gists();
    gists.hold(FROM_ANOTHER);
    const app = await signedIn(page, gists);
    await expect(offer(page)).toBeVisible({ timeout: 30_000 });
    await offer(page).getByRole('button', { name: 'Not now' }).click();
    await expect(offer(page)).toHaveCount(0);
    expect(await now(page)).toEqual(FRESH);

    await page.reload({ waitUntil: 'domcontentloaded' });
    await app.waitForBoot();
    // It looks for one 10 seconds after the start.
    await page.waitForTimeout(14_000);
    await expect(offer(page)).toHaveCount(0);

    await app.openSettings();
    await expect(rowStatus(app)).toHaveText(/^Saved from Mac app, .* Restore to use it here, or Save to replace it$/);
    const save = row(app).getByRole('button', { name: 'Save your settings to GitHub' });
    await save.click();
    const question = row(app).getByRole('alert');
    await expect(question).toContainText('Replace it with the settings on this computer?');
    await question.getByRole('button', { name: 'Cancel' }).click();
    await expect(question).toHaveCount(0);
    expect(gists.writes).toEqual([]);
    expect(gists.file?.id).toBe('saved-by-another');

    await save.click();
    await question.getByRole('button', { name: 'Replace' }).click();
    await expect(rowStatus(app)).toHaveText(/^Saved today at /);
    expect(gists.writes).toEqual(['PATCH']);
    expect(gists.file?.settings.theme).toBe('system');
  });

  test("a save by hand that another computer's replaced is offered, with the switch off too", async ({ page }) => {
    const gists = new Gists();
    const app = await signedIn(page, gists);
    await app.openSettings();
    await expect(row(app).getByRole('switch', { name: 'Keep this copy up to date' })).not.toBeChecked();
    await row(app).getByRole('button', { name: 'Save your settings to GitHub' }).click();
    await expect(rowStatus(app)).toHaveText(/^Saved today at /);
    gists.hold(FROM_ANOTHER);
    await app.settingsDialog.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(offer(page)).toBeVisible({ timeout: 15_000 });
    await expect(offer(page)).toContainText('Saved from Mac app');
    expect(gists.writes).toEqual(['POST']);
  });

  test('another computer\'s copy found by opening Settings before the read back is offered too', async ({ page }) => {
    const gists = new Gists();
    const app = await signedIn(page, gists, { 'open-screenshot-generator.settings-account-sync': '1' });
    await app.openSettings();
    await row(app).getByRole('button', { name: 'Save your settings to GitHub' }).click();
    await expect(rowStatus(app)).toHaveText(/^Saved today at /);
    const saved = Date.now();
    gists.hold(FROM_ANOTHER);
    const close = app.settingsDialog.getByRole('button', { name: 'Close', exact: true });
    await close.click();
    await app.openSettings();
    await expect(rowStatus(app)).toHaveText(/^Saved from Mac app, .* Restore to use it here, or Save to replace it$/);
    // The save is read back 5 seconds after it went: this look came first.
    expect(Date.now() - saved).toBeLessThan(4_000);
    await close.click();
    await expect(offer(page)).toBeVisible({ timeout: 15_000 });
    expect(gists.writes).toEqual(['POST']);
  });

  test("a save by hand in a project's own window is read back there, and a copy that replaced it offered there", async ({ page }) => {
    const gists = new Gists();
    // A window a tab was moved into: it does not keep copies up to date, the main window does.
    const app = await signedIn(page, gists, {}, '/?tabwindow=e2esettings');
    await app.openSettings();
    await row(app).getByRole('button', { name: 'Save your settings to GitHub' }).click();
    await expect(rowStatus(app)).toHaveText(/^Saved today at /);
    gists.hold(FROM_ANOTHER);
    await app.settingsDialog.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(offer(page)).toBeVisible({ timeout: 15_000 });
    await expect(offer(page)).toContainText('Saved from Mac app');
    expect(gists.writes).toEqual(['POST']);
  });

  test('turned down, a newer copy from another computer is offered at the next start', async ({ page }) => {
    const gists = new Gists();
    gists.hold(FROM_ANOTHER);
    const app = await signedIn(page, gists);
    await expect(offer(page)).toBeVisible({ timeout: 30_000 });
    await offer(page).getByRole('button', { name: 'Not now' }).click();
    await expect(offer(page)).toHaveCount(0);
    // The other computer saves again.
    gists.hold({ ...FROM_ANOTHER, id: 'saved-by-another-later', savedAt: '2026-11-04T09:30:00.000Z' });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await app.waitForBoot();
    await expect(offer(page)).toBeVisible({ timeout: 30_000 });
    await expect(offer(page)).toContainText('Saved from Mac app');
    expect(gists.writes).toEqual([]);
  });

  test('a sign-in GitHub turns away keeps its ask and the dot when Settings looks again', async ({ page }) => {
    const gists = new Gists();
    const app = await signedIn(page, gists, { 'open-screenshot-generator.settings-account-sync': '1' });
    await app.openSettings();
    await row(app).getByRole('button', { name: 'Save your settings to GitHub' }).click();
    await expect(rowStatus(app)).toHaveText(/^Saved today at /);
    // The token is revoked, and a setting changes here.
    gists.refused = true;
    await app.settingsDialog.getByLabel('Zoom with the mouse wheel').click();
    await expect(rowStatus(app)).toHaveText(SIGN_IN_TO_UPDATE, { timeout: 15_000 });
    const alert = page.getByTestId('settings-alert');
    await expect(alert).toHaveCount(1);

    // Opened again, Settings looks at the copy, and GitHub turns that away too.
    const close = app.settingsDialog.getByRole('button', { name: 'Close', exact: true });
    await close.click();
    await app.openSettings();
    await expect(rowStatus(app)).toHaveText('Checking');
    // Read once, while it still checks: a retry would wait for the look to end.
    expect(await alert.count(), 'the dot stays on while Settings looks').toBe(1);
    await expect(rowStatus(app)).not.toHaveText('Checking', { timeout: 10_000 });
    expect(await rowStatus(app).textContent()).toBe(SIGN_IN_TO_UPDATE);
    await expect(alert).toHaveCount(1);
    await close.click();
    await expect(alert).toBeVisible();
  });

  test('a sign-in that works again and meets a newer copy stops asking, and Restore and the offer come back', async ({ page }) => {
    const gists = new Gists();
    const app = await signedIn(page, gists, { 'open-screenshot-generator.settings-account-sync': '1' });
    await app.openSettings();
    await row(app).getByRole('button', { name: 'Save your settings to GitHub' }).click();
    await expect(rowStatus(app)).toHaveText(/^Saved today at /);
    gists.refused = true;
    await app.settingsDialog.getByLabel('Zoom with the mouse wheel').click();
    await expect(rowStatus(app)).toHaveText(SIGN_IN_TO_UPDATE, { timeout: 15_000 });
    const alert = page.getByTestId('settings-alert');
    await expect(alert).toHaveCount(1);

    // Another computer saved meanwhile, and the token works again.
    gists.hold(FROM_ANOTHER);
    gists.refused = false;
    await row(app).getByRole('button', { name: 'Sign in', exact: true }).click();
    const question = row(app).getByRole('alert');
    await expect(question).toContainText('Replace it with the settings on this computer?');
    // The click found the newer copy, so the ask is over now. One read each:
    // the loop's next pass would clear it too, inside a retrying check.
    expect(await alert.count(), 'the dot goes when the newer copy is found').toBe(0);
    expect(await row(app).getByRole('button', { name: 'Sign in', exact: true }).count(), 'Sign in gives way to Restore').toBe(0);
    await question.getByRole('button', { name: 'Cancel' }).click();
    await expect(rowStatus(app)).toHaveText(/^Saved from Mac app, .* Restore to use it here, or Save to replace it$/);
    await expect(row(app).getByRole('button', { name: 'Restore your settings from GitHub' })).toBeEnabled();
    await expect(row(app).getByRole('button', { name: 'Sign in', exact: true })).toHaveCount(0);
    await expect(alert).toHaveCount(0);
    await app.settingsDialog.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(offer(page)).toBeVisible();
    expect(gists.writes).toEqual(['POST']);
    expect(gists.file?.id).toBe('saved-by-another');
  });

  test("a save another computer's replaced moments later is found, and that copy is offered", async ({ page }) => {
    const gists = new Gists();
    const app = await signedIn(page, gists, { 'open-screenshot-generator.settings-account-sync': '1' });
    await app.openSettings();
    await row(app).getByRole('button', { name: 'Save your settings to GitHub' }).click();
    await expect(rowStatus(app)).toHaveText(/^Saved today at /);
    // The other computer read the copy before this save, and its own lands now.
    gists.hold(FROM_ANOTHER);
    await expect(rowStatus(app)).toHaveText(/^Saved from Mac app, .* Restore to use it here, or Save to replace it$/, { timeout: 15_000 });
    await app.settingsDialog.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(offer(page)).toBeVisible();
    expect(gists.writes).toEqual(['POST']);
  });
});
