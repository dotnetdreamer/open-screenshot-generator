// The account dialog's Download button and its search (account/AccountDialog.tsx,
// cloud/CloudProjectsPanel.tsx, account/useProjectFileDownload.ts).
//
// Download saves a project kept in GitHub gists, Google Drive or our cloud as
// one project file, the same one Export project writes, without opening it.
// The search at the top right finds projects in every list the dialog has.
//
// GitHub and Drive answer from stand-ins: routes on the web, and the mocked
// HTTP plugin on the desktop, where both providers send their requests. The
// cloud box is a page route on both. A build with no NEXT_PUBLIC_DISCOVER_URL
// has no cloud list, so the cloud tests skip there.
import fs from 'node:fs';
import type { BrowserContext, Locator, Page, Route } from '@playwright/test';
import { test, expect } from '../fixtures/test';
import type { TauriHttpRule } from '../fixtures/tauri-runtime';
import { Editor } from '../helpers/editor';

/** A 1 by 1 PNG, the smallest picture a project can carry. */
const PIXEL_PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
const PICTURE_META = { id: 'media_pic', name: 'pixel.png', mimeType: 'image/png', size: 68, createdAt: '2026-12-01T10:00:00.000Z' };

/**
 * A saved project as its project.json holds it. `pictures` are the media ids
 * its one artboard shows, each as an image layer; only `media_pic` has a file.
 */
function manifest(id: string, name: string, pictures: string[] = []) {
  return {
    formatVersion: 1,
    id,
    name,
    timestamp: '2026-12-01T10:00:00.000Z',
    projectData: [
      {
        id: `${id}_board`,
        name: `${name} board`,
        size: { width: 1024, height: 500 },
        backgroundColor: '#e0f2fe',
        zoom: 1,
        position: { x: 50, y: 50 },
        elements: [
          {
            id: `${id}_rect`,
            type: 'shape',
            shapeType: 'rectangle',
            name: 'Rectangle',
            position: { x: 100, y: 120 },
            size: { width: 400, height: 200 },
            rotation: 0,
            scale: 1,
            fillColor: '#111827',
            strokeColor: '#000000',
            strokeWidth: 0,
          },
          ...pictures.map((media, index) => ({
            id: `${id}_pic${index}`,
            type: 'image',
            name: 'Picture',
            imageSrc: `asset:${media}`,
            position: { x: 600 + index * 120, y: 120 },
            size: { width: 100, height: 100 },
            rotation: 0,
            scale: 1,
          })),
        ],
      },
    ],
    media: pictures.includes('media_pic') ? [PICTURE_META] : [],
  };
}

/** The file Download should save for a project whose only file is `media_pic`. */
function expectedFile(project: ReturnType<typeof manifest>): string {
  const withPicture = project.media.length > 0;
  return JSON.stringify({ ...project, ...(withPicture ? { mediaData: { media_pic: PIXEL_PNG } } : {}) }, null, 2);
}

const MAC = manifest('proj_mac', 'Longcord App Store (Mac)', ['media_pic']);
// Shows a picture the copy has no file for, so its download goes without it.
const IPAD = manifest('proj_ipad', 'Longcord App Store (iPad 13")', ['media_gone']);
const KANCHE = manifest('proj_kanche', 'Kanche App Store (app in use)');
const STORED = [MAC, IPAD, KANCHE];

const json = (value: unknown) => JSON.stringify(value);
/** `'` in a Drive query, as the page or the HTTP plugin may have encoded it. */
const QUOTE = "(?:'|%27)";

// --- GitHub gists -------------------------------------------------------------

const GIST_IDS = { proj_mac: 'gist_mac', proj_ipad: 'gist_ipad', proj_kanche: 'gist_kanche' } as const;

function gist(project: ReturnType<typeof manifest>, full: boolean) {
  const id = GIST_IDS[project.id as keyof typeof GIST_IDS];
  const files: Record<string, unknown> = {
    'project.json': full
      ? { filename: 'project.json', content: json(project), truncated: false }
      : { filename: 'project.json', size: json(project).length },
  };
  if (full && project.media.length) {
    files['media-media_pic.b64'] = { filename: 'media-media_pic.b64', content: PIXEL_PNG, truncated: false };
  }
  return { id, description: `${project.name} [open-screenshot-generator]#${project.id}`, updated_at: '2026-12-01T10:00:00Z', files };
}

const GITHUB_RULES: TauriHttpRule[] = [
  { match: '^GET https://api\\.github\\.com/gists\\?per_page=100&page=1$', body: json(STORED.map((project) => gist(project, false))) },
  ...STORED.map((project) => ({
    match: `^GET https://api\\.github\\.com/gists/${GIST_IDS[project.id as keyof typeof GIST_IDS]}$`,
    body: json(gist(project, true)),
  })),
];

// --- Google Drive -------------------------------------------------------------

const DRIVE = 'https://www\\.googleapis\\.com/drive/v3/files';
const DRIVE_RULES: TauriHttpRule[] = [
  // The app's folder at the top of Drive.
  { match: `^GET ${DRIVE}\\?q=name%20%3D%20${QUOTE}Open%20Screenshot%20Generator${QUOTE}`, body: json({ files: [{ id: 'drive_root' }] }) },
  {
    match: `^GET ${DRIVE}\\?q=${QUOTE}drive_root${QUOTE}%20in%20parents`,
    body: json({
      files: STORED.map((project) => ({
        id: `drive_${project.id}`,
        name: project.name,
        modifiedTime: '2026-12-01T10:00:00.000Z',
        appProperties: { absProjectId: project.id },
      })),
    }),
  },
  ...STORED.flatMap((project): TauriHttpRule[] => [
    {
      match: `^GET ${DRIVE}\\?q=${QUOTE}drive_${project.id}${QUOTE}%20in%20parents`,
      body: json({
        files: [
          { id: `drive_${project.id}_doc`, name: 'project.json' },
          ...(project.media.length ? [{ id: `drive_${project.id}_pic`, name: 'media__media_pic' }] : []),
        ],
      }),
    },
    { match: `^GET ${DRIVE}/drive_${project.id}_doc\\?alt=media`, body: json(project) },
    { match: `^GET ${DRIVE}/drive_${project.id}_pic\\?alt=media`, bodyBase64: PIXEL_PNG, headers: { 'content-type': 'image/png' } },
  ]),
];

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, PATCH, DELETE, OPTIONS',
  'access-control-allow-headers': 'authorization, accept, content-type, x-github-api-version, cache-control, pragma',
};

/**
 * GitHub and Drive for the web project, from the rules the desktop project's
 * HTTP plugin answers from. Every request is kept in `seen`, in order.
 */
async function serveStorage(context: BrowserContext, seen: string[]): Promise<void> {
  const rules = [...GITHUB_RULES, ...DRIVE_RULES];
  await context.route(/^https:\/\/(api\.github\.com|www\.googleapis\.com)\//, async (route: Route) => {
    const request = route.request();
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    const key = `${request.method()} ${request.url()}`;
    seen.push(key);
    const rule = rules.find((candidate) => new RegExp(candidate.match).test(key));
    if (!rule) {
      return route.fulfill({ status: 404, headers: CORS, contentType: 'application/json', body: '{"message":"Not Found"}' });
    }
    return route.fulfill({
      status: rule.status ?? 200,
      headers: { ...CORS, ...(rule.headers ?? { 'content-type': 'application/json' }) },
      body: rule.bodyBase64 ? Buffer.from(rule.bodyBase64, 'base64') : rule.body ?? '',
    });
  });
}

// --- our cloud ----------------------------------------------------------------

const WATCH = manifest('proj_watch', 'Longcord App Store (Watch)', ['media_pic']);
const PAWDIVE = manifest('proj_pawdive', 'Pawdive Diving Log');
const CLOUD = [WATCH, PAWDIVE];

function cloudRow(project: ReturnType<typeof manifest>, withAssets: boolean) {
  return {
    id: `rec_${project.id}`,
    projectId: project.id,
    name: project.name,
    boards: 1,
    docBytes: 900,
    assetBytes: project.media.length ? 68 : 0,
    formatVersion: 1,
    docEncoding: 'none',
    visibility: 'private',
    created: '2026-12-01 10:00:00.000Z',
    updated: '2026-12-01 10:00:00.000Z',
    ...(withAssets
      ? { assets: project.media.map((meta) => ({ assetId: meta.id, kind: 'media', size: 68, meta })) }
      : {}),
  };
}

/** Stands in for the box's /api/openscreengen routes. */
class FakeBox {
  /** Set once the editor asked the box which doors are open. */
  asked = false;
  /** False answers as a box with cloud projects switched off does. */
  cloudProjects = true;
  /** Asset downloads answer with a server error while this is set. */
  failAssets = false;

  async handle(route: Route): Promise<void> {
    const request = route.request();
    const headers = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    };
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    const path = new URL(request.url()).pathname.replace(/^.*\/api\/openscreengen/, '');
    const answer = (status: number, body: unknown, contentType = 'application/json') =>
      route.fulfill({ status, headers, contentType, body: typeof body === 'string' || Buffer.isBuffer(body) ? body : json(body) });

    if (request.method() === 'GET' && path === '/auth/methods') {
      this.asked = true;
      return answer(200, {
        enabled: true, writes: true, signin: true, google: true, github: true, githubPat: false,
        email: false, cloudProjects: this.cloudProjects, cloudProjectLimit: 5,
      });
    }
    if (!this.cloudProjects || request.method() !== 'GET') return answer(404, { error: 'not part of this test' });
    if (path === '/projects') return answer(200, { projects: CLOUD.map((project) => cloudRow(project, false)), limit: 5 });
    const one = path.match(/^\/projects\/rec_([^/]+)(\/doc|\/assets\/(.+))?$/);
    const project = one && CLOUD.find((entry) => entry.id === one[1]);
    if (!one || !project) return answer(404, { error: 'no such project' });
    if (!one[2]) return answer(200, { project: cloudRow(project, true) });
    if (one[2] === '/doc') return answer(200, json(project));
    if (this.failAssets) return answer(500, { error: 'storage is down' });
    return answer(200, Buffer.from(PIXEL_PNG, 'base64'), 'image/png');
  }
}

// --- the app ------------------------------------------------------------------

const ACCOUNT_KEY = 'open-screenshot-generator.account';
const SESSION_KEY = 'open-screenshot-generator.discover.session';

/** localStorage as somebody signed in left it, written before the app's first script, on the first load only. */
async function signIn(page: Page, provider: 'github' | 'google', withCloud: boolean): Promise<void> {
  await page.addInitScript(
    ({ provider, withCloud, accountKey, sessionKey }) => {
      if (sessionStorage.getItem('e2e-seeded')) return;
      sessionStorage.setItem('e2e-seeded', '1');
      const id = provider === 'github' ? 'octo-e2e' : 'google-e2e';
      localStorage.setItem(
        accountKey,
        JSON.stringify({
          provider,
          account: { id, name: 'E2E Tester', email: provider === 'google' ? 'e2e@example.com' : undefined },
          accessToken: 'e2e-token',
          // A Google token the app takes as fresh, so it asks nobody for a new one.
          expiresAt: provider === 'google' ? Date.now() + 3_600_000 : undefined,
        })
      );
      // The box's own session for the same account, as signing in leaves it.
      if (withCloud) {
        localStorage.setItem(
          sessionKey,
          JSON.stringify({ token: 'box-token', viewer: { id: 'viewer_e2e', handle: 'e2e', name: 'E2E Tester' }, provider, accountId: id })
        );
      }
      // The open project would go up to the box on its own otherwise.
      localStorage.setItem('open-screenshot-generator.cloud-auto-save', '0');
    },
    { provider, withCloud, accountKey: ACCOUNT_KEY, sessionKey: SESSION_KEY }
  );
}

async function boot(page: Page): Promise<Editor> {
  const app = new Editor(page);
  await app.goto();
  await app.dismissStartDialog();
  return app;
}

async function openAccount(page: Page): Promise<Locator> {
  // Signed in, the Account button is named after the account.
  await page.getByRole('button', { name: /E2E Tester$/ }).first().click();
  const dialog = page.getByRole('dialog').filter({ has: page.getByRole('heading', { name: 'Your account', exact: true }) });
  await expect(dialog).toBeVisible();
  return dialog;
}

/** The rows of the dialog's lists that are on screen, by project name. */
function rows(dialog: Locator): Locator {
  return dialog.locator('li:visible');
}

function row(dialog: Locator, name: string): Locator {
  return rows(dialog).filter({ hasText: name });
}

/**
 * The search box's top on every frame from just before `act` until half a
 * second after it, so a box that slides away and back is caught too.
 */
async function searchTopsWhile(page: Page, act: () => Promise<void>): Promise<number[]> {
  await page.evaluate(() => {
    const state = window as unknown as { searchTops: number[]; searchTopsEnd: number };
    const input = document.querySelector('input[aria-label="Search saved projects"]') as HTMLElement;
    state.searchTops = [];
    state.searchTopsEnd = Number.POSITIVE_INFINITY;
    const frame = () => {
      state.searchTops.push(input.getBoundingClientRect().top);
      if (performance.now() < state.searchTopsEnd) requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  });
  await act();
  await page.evaluate(() => {
    (window as unknown as { searchTopsEnd: number }).searchTopsEnd = performance.now() + 500;
  });
  await page.waitForTimeout(600);
  return page.evaluate(() => (window as unknown as { searchTops: number[] }).searchTops);
}

/** Whether the editor wrote a link to auto sync into a Drive or GitHub copy. */
function accountLinkCount(page: Page): Promise<number> {
  return page.evaluate(
    () =>
      new Promise<number>((resolve, reject) => {
        const open = indexedDB.open('ProjectDatabase');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const count = open.result.transaction('accountLinks').objectStore('accountLinks').count();
          count.onsuccess = () => resolve(count.result);
          count.onerror = () => reject(count.error);
        };
      })
  );
}

/** The project ids saved on this device. */
function localProjectIds(page: Page): Promise<string[]> {
  return page.evaluate(
    () =>
      new Promise<string[]>((resolve, reject) => {
        const open = indexedDB.open('ProjectDatabase');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const keys = open.result.transaction('projects').objectStore('projects').getAllKeys();
          keys.onsuccess = () => resolve(keys.result.map(String));
          keys.onerror = () => reject(keys.error);
        };
      })
  );
}

const box = new FakeBox();
const seen: string[] = [];

test.use({ tauriConfig: { http: [...GITHUB_RULES, ...DRIVE_RULES] } });

test.beforeEach(async ({ page, context }) => {
  Object.assign(box, new FakeBox());
  seen.length = 0;
  await page.route('**/api/openscreengen/**', (route) => box.handle(route));
  await serveStorage(context, seen);
});

test.describe('saved projects in GitHub', () => {
  test.beforeEach(async ({ page }) => {
    // One list, as in a build whose box keeps no projects.
    box.cloudProjects = false;
    await signIn(page, 'github', false);
  });

  test('the search finds projects by any of the words in their names', async ({ page }) => {
    await boot(page);
    const dialog = await openAccount(page);
    await expect(dialog.getByRole('heading', { name: 'Projects in your GitHub' })).toBeVisible();
    await expect(rows(dialog)).toHaveCount(3);

    const search = dialog.getByRole('textbox', { name: 'Search saved projects' });
    await search.fill('mac longcord');
    await expect(rows(dialog)).toHaveText([/Longcord App Store \(Mac\)/]);
    await search.fill('IPAD 13');
    await expect(rows(dialog)).toHaveText([/Longcord App Store \(iPad 13"\)/]);
    await search.fill('longcord');
    await expect(rows(dialog)).toHaveCount(2);
    await search.fill('pawdive');
    await expect(rows(dialog)).toHaveCount(0);
    await expect(dialog.getByText('No projects match "pawdive"')).toBeVisible();

    // The cross empties the search and leaves the cursor in it.
    await dialog.getByRole('button', { name: 'Clear search' }).click();
    await expect(search).toHaveValue('');
    await expect(search).toBeFocused();
    await expect(rows(dialog)).toHaveCount(3);

    // Escape empties a search first, and only then closes the dialog. A
    // closing dialog stays on screen for its 200 ms fade, so the check is on
    // its state, then again after the fade would have ended.
    await search.fill('kanche');
    await expect(rows(dialog)).toHaveCount(1);
    await page.keyboard.press('Escape');
    await expect(search).toHaveValue('');
    await expect(dialog).toHaveAttribute('data-state', 'open');
    await page.waitForTimeout(500);
    await expect(dialog).toBeVisible();
    await expect(rows(dialog)).toHaveCount(3);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();

    // A search left in the box is gone when the dialog opens again.
    let again = await openAccount(page);
    await again.getByRole('textbox', { name: 'Search saved projects' }).fill('kanche');
    await again.getByRole('button', { name: 'Close', exact: true }).last().click();
    await expect(again).toBeHidden();
    again = await openAccount(page);
    await expect(again.getByRole('textbox', { name: 'Search saved projects' })).toHaveValue('');
    await expect(rows(again)).toHaveCount(3);
  });

  test('the search box stays put while the list under it gets shorter', async ({ page }) => {
    await boot(page);
    const dialog = await openAccount(page);
    await expect(rows(dialog)).toHaveCount(3);
    // Measured once the dialog has finished opening, as somebody would start typing.
    await page.waitForTimeout(400);
    const search = dialog.getByRole('textbox', { name: 'Search saved projects' });
    const top = async (target: Locator) => (await target.boundingBox())!.y;
    const bottom = async () => {
      const box = (await dialog.boundingBox())!;
      return box.y + box.height;
    };
    const searchAt = await top(search);
    const dialogAt = await top(dialog);
    const fullBottom = await bottom();

    // The dialog sits in the middle of the window, so a shorter list would
    // move it, and the box being typed in with it. Its top stays instead, on
    // every frame: the dialog animates changes for 200 ms, and a slide down
    // and back would end in the right place too.
    const steady = async (act: () => Promise<void>) => {
      const tops = await searchTopsWhile(page, act);
      expect(tops.length).toBeGreaterThan(5);
      expect(Math.min(...tops)).toBeGreaterThanOrEqual(searchAt - 1);
      expect(Math.max(...tops)).toBeLessThanOrEqual(searchAt + 1);
    };
    await steady(() => search.fill('kanche'));
    await expect(rows(dialog)).toHaveCount(1);
    expect(await bottom()).toBeLessThan(fullBottom - 100);
    await steady(() => search.fill('pawdive'));
    await expect(dialog.getByText('No projects match "pawdive"')).toBeVisible();

    // With the search cleared the whole list is back, and so is the dialog's
    // place in the middle, the same place it had before.
    await steady(() => dialog.getByRole('button', { name: 'Clear search' }).click());
    await expect(rows(dialog)).toHaveCount(3);
    expect(Math.abs((await top(dialog)) - dialogAt)).toBeLessThanOrEqual(1);
    expect(Math.abs((await top(search)) - searchAt)).toBeLessThanOrEqual(1);
    expect(Math.abs((await bottom()) - fullBottom)).toBeLessThanOrEqual(1);
  });

  test('Download saves the project file with its picture inside, without opening it', async ({ page, isDesktop, tauri }) => {
    await boot(page);
    const dialog = await openAccount(page);
    const before = await localProjectIds(page);
    const download = row(dialog, 'Longcord App Store (Mac)').getByTitle('Download the project file');

    if (isDesktop) {
      await download.click();
      const saved = '/tmp/osg-e2e/Longcord App Store (Mac).json';
      await expect(page.getByText(`Saved to ${saved}`).first()).toBeVisible();
      const file = (await tauri.files()).find((written) => written.path === saved);
      expect(file).toEqual({ path: saved, bytes: Buffer.byteLength(expectedFile(MAC)), via: 'plugin:fs|write_file' });
    } else {
      const downloaded = page.waitForEvent('download');
      await download.click();
      const file = await downloaded;
      expect(file.suggestedFilename()).toBe('Longcord App Store (Mac).json');
      expect(fs.readFileSync((await file.path()) as string, 'utf8')).toBe(expectedFile(MAC));
    }
    await expect(page.getByText('Downloaded Longcord App Store (Mac)', { exact: true }).first()).toBeVisible();

    // Nothing was opened or linked: auto sync may only write to a copy that
    // Save or Open linked (AGENTS.md rule 25a).
    expect(await accountLinkCount(page)).toBe(0);
    expect(await localProjectIds(page)).toEqual(before);
    await expect(dialog).toBeVisible();
  });

  test('a download says how many files the project uses that its copy has no file for', async ({ page }) => {
    await boot(page);
    const dialog = await openAccount(page);
    await row(dialog, 'Longcord App Store (iPad 13")').getByTitle('Download the project file').click();
    await expect(page.getByText(/1 file the project uses isn't in the download/).first()).toBeVisible();
  });

  test('on the desktop the Save panel comes first, and closing it downloads nothing', async ({ page, isDesktop, tauri }) => {
    test.skip(!isDesktop, 'the Save panel is the desktop app\'s');
    await boot(page);
    const dialog = await openAccount(page);
    const download = row(dialog, 'Longcord App Store (Mac)').getByTitle('Download the project file');
    const gistReads = async () =>
      (await tauri.callsTo('plugin:http|fetch')).filter((call) =>
        String((call.args.clientConfig as { url?: string } | undefined)?.url).endsWith('/gists/gist_mac')
      ).length;

    await tauri.setSavePath(null);
    await download.click();
    await tauri.waitForCall('plugin:dialog|save');
    // The button is ready again, and nothing came down or was written.
    await expect(download).toBeEnabled();
    expect(await gistReads()).toBe(0);
    expect(await tauri.files()).toEqual([]);
    await expect(page.getByText('Downloaded Longcord App Store (Mac)', { exact: true })).toHaveCount(0);

    await tauri.setSavePath('/tmp/osg-e2e/');
    await download.click();
    await expect(page.getByText('Downloaded Longcord App Store (Mac)', { exact: true }).first()).toBeVisible();
    const calls = (await tauri.calls()).map((call) =>
      call.cmd === 'plugin:http|fetch' ? `fetch ${(call.args.clientConfig as { url: string }).url}` : call.cmd
    );
    const secondSave = calls.lastIndexOf('plugin:dialog|save');
    expect(calls.indexOf('fetch https://api.github.com/gists/gist_mac')).toBeGreaterThan(secondSave);
  });
});

test.describe('saved projects in Google Drive', () => {
  test.beforeEach(async ({ page }) => {
    box.cloudProjects = false;
    await signIn(page, 'google', false);
  });

  test('the search and Download work for Drive too', async ({ page, isDesktop, tauri }) => {
    await boot(page);
    const dialog = await openAccount(page);
    await expect(dialog.getByRole('heading', { name: 'Projects in your Google Drive' })).toBeVisible();
    await expect(rows(dialog)).toHaveCount(3);

    const search = dialog.getByRole('textbox', { name: 'Search saved projects' });
    await search.fill('kanche');
    await expect(rows(dialog)).toHaveText([/Kanche App Store \(app in use\)/]);
    await search.fill('long mac');
    await expect(rows(dialog)).toHaveCount(1);

    const download = row(dialog, 'Longcord App Store (Mac)').getByTitle('Download the project file');
    if (isDesktop) {
      await download.click();
      await expect(page.getByText('Downloaded Longcord App Store (Mac)', { exact: true }).first()).toBeVisible();
      const file = (await tauri.files()).find((written) => written.path === '/tmp/osg-e2e/Longcord App Store (Mac).json');
      expect(file?.bytes).toBe(Buffer.byteLength(expectedFile(MAC)));
    } else {
      const downloaded = page.waitForEvent('download');
      await download.click();
      const file = await downloaded;
      expect(fs.readFileSync((await file.path()) as string, 'utf8')).toBe(expectedFile(MAC));
      expect(seen.some((key) => key.includes('drive_proj_mac_pic?alt=media'))).toBe(true);
    }
    expect(await accountLinkCount(page)).toBe(0);
  });
});

test.describe('saved projects in the cloud and in GitHub', () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page, 'github', true);
  });

  /** Boots, or skips in a build with no box, which shows no cloud list. */
  async function bootWithBox(page: Page): Promise<void> {
    await boot(page);
    const asked = await expect
      .poll(() => box.asked, { timeout: 5_000 })
      .toBe(true)
      .then(() => true, () => false);
    test.skip(!asked, 'this build has no NEXT_PUBLIC_DISCOVER_URL, so it has no cloud list');
  }

  test('one search finds projects in both, each list under its own heading', async ({ page }) => {
    await bootWithBox(page);
    const dialog = await openAccount(page);
    const tabs = dialog.getByRole('tablist');
    await expect(tabs).toBeVisible();
    await expect(dialog.getByRole('heading', { name: /^Projects in the cloud/ })).toBeVisible();
    await expect(rows(dialog)).toHaveCount(2);

    const search = dialog.getByRole('textbox', { name: 'Search saved projects' });
    await search.fill('longcord');
    // The tabs step aside and both lists show their matches.
    await expect(tabs).toBeHidden();
    const cloudList = dialog.getByRole('tabpanel').filter({ has: page.getByRole('heading', { name: 'In the cloud' }) });
    const githubList = dialog.getByRole('tabpanel').filter({ has: page.getByRole('heading', { name: 'In GitHub' }) });
    await expect(rows(cloudList)).toHaveText([/Longcord App Store \(Watch\)/]);
    await expect(rows(githubList)).toHaveText([/Longcord App Store \(Mac\)/, /Longcord App Store \(iPad 13"\)/]);

    await search.fill('pawdive');
    await expect(rows(cloudList)).toHaveText([/Pawdive Diving Log/]);
    await expect(githubList.getByText('No projects match "pawdive"')).toBeVisible();
    await expect(rows(githubList)).toHaveCount(0);

    // Emptied, the dialog is back on the tab it showed.
    await search.fill('');
    await expect(tabs).toBeVisible();
    await expect(dialog.getByRole('heading', { name: /^Projects in the cloud/ })).toBeVisible();
    await expect(rows(dialog)).toHaveCount(2);

    // Started from the GitHub tab, a search still finds the cloud's projects.
    await dialog.getByRole('tab', { name: 'GitHub', exact: true }).click();
    await expect(rows(dialog)).toHaveCount(3);
    await search.fill('watch');
    await expect(rows(dialog)).toHaveText([/Longcord App Store \(Watch\)/]);
  });

  test('Download saves a cloud project as one project file', async ({ page, isDesktop, tauri }) => {
    await bootWithBox(page);
    const dialog = await openAccount(page);
    const download = row(dialog, 'Longcord App Store (Watch)').getByTitle('Download the project file');
    if (isDesktop) {
      await download.click();
      await expect(page.getByText('Saved to /tmp/osg-e2e/Longcord App Store (Watch).json').first()).toBeVisible();
      const file = (await tauri.files()).find((written) => written.path === '/tmp/osg-e2e/Longcord App Store (Watch).json');
      expect(file?.bytes).toBe(Buffer.byteLength(expectedFile(WATCH)));
    } else {
      const downloaded = page.waitForEvent('download');
      await download.click();
      const file = await downloaded;
      expect(file.suggestedFilename()).toBe('Longcord App Store (Watch).json');
      expect(fs.readFileSync((await file.path()) as string, 'utf8')).toBe(expectedFile(WATCH));
    }
    await expect(page.getByText('Downloaded Longcord App Store (Watch)', { exact: true }).first()).toBeVisible();
  });

  test('a cloud file that fails to come down fails the download, and nothing is saved', async ({ page, tauri }) => {
    await bootWithBox(page);
    box.failAssets = true;
    const dialog = await openAccount(page);
    let downloads = 0;
    page.on('download', () => (downloads += 1));
    await row(dialog, 'Longcord App Store (Watch)').getByTitle('Download the project file').click();
    await expect(page.getByText("Couldn't download Longcord App Store (Watch)", { exact: true }).first()).toBeVisible();
    await expect(page.getByText("1 file in this project didn't download. Try again").first()).toBeVisible();
    expect(downloads).toBe(0);
    expect(await tauri.files()).toEqual([]);
  });
});
