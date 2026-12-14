// Sign in with an emailed code (account/SignInScreen.tsx and
// src/lib/discover/session.ts), against a fake community box.
//
// The email door only exists in a build with NEXT_PUBLIC_DISCOVER_URL, and
// CI's e2e run does not set it. So each test first checks that the app asked
// the fake box which doors it has open, and skips when it never asked: that
// build has no box. The real routes are in infra/vps/pb-hooks/045_email_auth.pb.js.
import { createHash, randomBytes } from 'node:crypto';
import { deflateSync } from 'node:zlib';
import type { Locator, Page, Route } from '@playwright/test';
import { test as base, expect } from '../fixtures/test';
import { Editor } from '../helpers/editor';

interface BoxCall {
  method: string;
  path: string;
  /** The query string, `?` included, or ''. */
  query: string;
  body: unknown;
  auth: string | null;
}

interface Answer {
  status: number;
  body: unknown;
  /** Drop the connection instead of answering, as a request lost on the way would. */
  drop?: boolean;
}

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type',
};

/** Stands in for the box's /api/openscreengen routes and records what reached them. */
class FakeBox {
  readonly calls: BoxCall[] = [];
  private readonly queued = new Map<string, Answer[]>();
  private readonly held = new Map<string, Promise<void>>();
  /** Set once the box has answered which doors are open. */
  methodsAnswered = false;
  /** What /auth/methods says about the email door, read at each answer. */
  emailDoor: boolean;
  /** Seconds until a door shut by a mail outage opens again, or null. */
  emailRetryAfter: number | null = null;
  /** /auth/methods cannot be reached: each request to it fails as a dropped connection. */
  methodsOutOfReach = false;

  constructor(email: boolean) {
    this.emailDoor = email;
  }

  /** Holds every request to `METHOD /path` until the returned function is called. */
  hold(key: string): () => void {
    let release = () => {};
    this.held.set(key, new Promise<void>((resolve) => {
      release = resolve;
    }));
    return () => {
      this.held.delete(key);
      release();
    };
  }

  /** Answers for the next requests to `METHOD /path`, in order. The last one repeats. */
  answer(key: string, ...answers: Answer[]): void {
    this.queued.set(key, answers);
  }

  callsTo(key: string): BoxCall[] {
    return this.calls.filter((call) => `${call.method} ${call.path}` === key);
  }

  async handle(route: Route): Promise<void> {
    const request = route.request();
    if (request.method() === 'OPTIONS') {
      await route.fulfill({ status: 204, headers: CORS });
      return;
    }
    let body: unknown = null;
    try {
      body = request.postDataJSON();
    } catch {
      body = request.postData();
    }
    const call: BoxCall = {
      method: request.method(),
      path: new URL(request.url()).pathname.replace(/^\/api\/openscreengen/, ''),
      query: new URL(request.url()).search,
      body,
      auth: request.headers()['authorization'] ?? null,
    };
    this.calls.push(call);

    const key = `${call.method} ${call.path}`;
    const gate = this.held.get(key);
    if (gate) await gate;
    if (key === 'GET /auth/methods' && this.methodsOutOfReach) {
      await route.abort('connectionfailed');
      return;
    }
    let answer: Answer;
    if (key === 'GET /auth/methods') {
      answer = {
        status: 200,
        body: {
          enabled: true, writes: true, signin: true, google: true, github: true, githubPat: false,
          email: this.emailDoor, emailRetryAfter: this.emailRetryAfter, cloudProjectLimit: 5,
        },
      };
    } else {
      const queue = this.queued.get(key) ?? [];
      answer = (queue.length > 1 ? queue.shift() : queue[0]) ?? { status: 503, body: { error: 'not part of this test' } };
    }
    if (answer.drop) {
      await route.abort('connectionfailed');
      return;
    }
    await route.fulfill({
      status: answer.status,
      contentType: 'application/json',
      headers: CORS,
      body: JSON.stringify(answer.body),
    });
    if (key === 'GET /auth/methods') this.methodsAnswered = true;
  }
}

const test = base.extend<{ emailDoor: boolean; box: FakeBox }>({
  emailDoor: [true, { option: true }],
  box: async ({ page, emailDoor }, use) => {
    const box = new FakeBox(emailDoor);
    await page.route('**/api/openscreengen/**', (route) => box.handle(route));
    await use(box);
  },
  // The base fixture's editor, booted only after the box is routed in: the app
  // asks the box which doors are open once per page load and keeps the answer.
  app: async ({ page, box }, use) => {
    void box;
    const editor = new Editor(page);
    await editor.goto();
    await use(editor);
  },
});

const SESSION_KEY = 'open-screenshot-generator.discover.session';
const VIEWER = { id: 'u1234567890abcd', handle: 'maker1234', name: 'maker1234', followers: 0 };

function dialogTitled(page: Page, title: string): Locator {
  return page.getByRole('dialog').filter({ has: page.getByRole('heading', { name: title, exact: true }) });
}

/** Opens the sign-in screen, or skips the test in a build with no box. */
async function openSignIn(app: Editor, page: Page, box: FakeBox): Promise<Locator> {
  await app.dismissStartDialog();
  await app.sidebarButton('Account').click();
  const dialog = dialogTitled(page, 'Sign in');
  await expect(dialog).toBeVisible();
  const asked = await expect
    .poll(() => box.methodsAnswered, { timeout: 5_000 })
    .toBe(true)
    .then(() => true, () => false);
  test.skip(!asked, 'this build has no NEXT_PUBLIC_DISCOVER_URL, so it has no email sign-in');
  return dialog;
}

async function storedSession(page: Page): Promise<Record<string, unknown> | null> {
  return page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? 'null'), SESSION_KEY);
}

const LAPSED_KEY = 'open-screenshot-generator.discover.lapsed';
const ACCOUNT_KEY = 'open-screenshot-generator.account';
const DAY = 24 * 60 * 60 * 1000;
const SENT: Answer = { status: 200, body: { ok: true, resendAfter: 0, expiresIn: 600, digits: 6 } };
/** GitHub connected for storage: a different account on the box from the email one. */
const GITHUB_STORAGE = { provider: 'github', account: { id: 'octo-cat', name: 'Octo Cat' }, accessToken: 'gho_e2e_token' };

function emailSession(token: string, issuedAt: number) {
  return {
    token, viewer: { ...VIEWER, name: 'Sam Rivera' }, provider: 'email', accountId: VIEWER.id,
    email: 'sam@example.com', needsName: false, issuedAt,
  };
}

/** localStorage as a returning person left it, written before the app's first script, on the first load only. */
async function seedStorage(page: Page, values: Record<string, unknown>): Promise<void> {
  await page.addInitScript((entries) => {
    if (sessionStorage.getItem('e2e-seeded')) return;
    sessionStorage.setItem('e2e-seeded', '1');
    for (const [key, value] of Object.entries(entries)) localStorage.setItem(key, JSON.stringify(value));
  }, values);
}

/** A GitHub account with no projects in it, for the storage tab's list. */
async function emptyGithub(page: Page): Promise<void> {
  await page.route('https://api.github.com/**', (route) =>
    route.fulfill({
      status: route.request().method() === 'OPTIONS' ? 204 : 200,
      contentType: 'application/json',
      headers: { ...CORS, 'Access-Control-Allow-Headers': 'Authorization, Content-Type, Accept, X-GitHub-Api-Version' },
      body: '[]',
    }));
}

/** GitHub taking one token, `good-token`, for Octo Cat, and turning down every other. */
async function githubWithToken(page: Page): Promise<void> {
  await page.route('https://api.github.com/**', (route) => {
    const headers = { ...CORS, 'Access-Control-Allow-Headers': 'Authorization, Content-Type, Accept, X-GitHub-Api-Version' };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    if (new URL(route.request().url()).pathname !== '/user') {
      return route.fulfill({ status: 200, contentType: 'application/json', headers, body: '[]' });
    }
    const good = route.request().headers()['authorization'] === 'Bearer good-token';
    return route.fulfill({
      status: good ? 200 : 401,
      contentType: 'application/json',
      headers,
      body: JSON.stringify(good ? { id: 42, login: 'octo-cat', name: 'Octo Cat' } : { message: 'Bad credentials' }),
    });
  });
}

/** Boots the editor after seeding, or skips the test in a build with no box. */
async function boot(page: Page, box: FakeBox): Promise<Editor> {
  const app = new Editor(page);
  await app.goto();
  await app.dismissStartDialog();
  const asked = await expect
    .poll(() => box.methodsAnswered, { timeout: 5_000 })
    .toBe(true)
    .then(() => true, () => false);
  test.skip(!asked, 'this build has no NEXT_PUBLIC_DISCOVER_URL, so it has no email sign-in');
  return app;
}

async function stored(page: Page, key: string): Promise<string | null> {
  return page.evaluate((name) => localStorage.getItem(name), key);
}

/**
 * A human check the way pb-hooks/lib/humanCheck.js issues one, with a known
 * answer, so a test can see the app found it. Small, so it solves at once,
 * unless `maxNumber` and a large `number` make the device work for a while.
 */
function puzzle(number: number, options: { door?: 'send' | 'code'; checkbox?: boolean; maxNumber?: number } = {}) {
  const maxNumber = options.maxNumber ?? 5_000;
  const salt =
    `${randomBytes(12).toString('hex')}.${options.door ?? 'send'}.${'0f'.repeat(16)}.` +
    `${Math.floor(Date.now() / 1000) + 600}.${maxNumber}.`;
  return {
    algorithm: 'SHA-256',
    challenge: createHash('sha256').update(salt + String(number)).digest('hex'),
    salt,
    maxNumber,
    signature: 'e'.repeat(64),
    checkbox: options.checkbox === true,
  };
}

/** The box asking for the check, and why the last answer was not taken when there was one. */
function askedFor(challenge: ReturnType<typeof puzzle>, check?: string): Answer {
  return {
    status: 428,
    body: { error: 'Confirm you are a person to go on', reason: 'captcha', challenge, ...(check ? { check } : {}) },
  };
}

/** The answer the app should send for a puzzle. */
function solved(challenge: ReturnType<typeof puzzle>, number: number) {
  return { algorithm: 'SHA-256', challenge: challenge.challenge, salt: challenge.salt, number, signature: challenge.signature };
}

/** A 200 by 150 PNG in two colours: a picture of the person's own, stored as a file. */
function picturePng(): Buffer {
  const width = 200;
  const height = 150;
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (bytes: Buffer) => {
    let c = 0xffffffff;
    for (const byte of bytes) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const sum = Buffer.alloc(4);
    sum.writeUInt32BE(crc(body));
    return Buffer.concat([length, body, sum]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  const rows = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const at = y * (width * 3 + 1) + 1 + x * 3;
      const inside = Math.hypot(x - 100, y - 75) < 50;
      rows[at] = inside ? 40 : 250;
      rows[at + 1] = inside ? 90 : 250;
      rows[at + 2] = inside ? 210 : 250;
    }
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(rows)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** A box that keeps every document and turns every file down for size, as a full plan does. */
async function cloudTurnsFilesDown(page: Page): Promise<{ manifests: Array<Array<{ id: string; kind: string; size?: number }>>; uploads: number }> {
  const seen = { manifests: [] as Array<Array<{ id: string; kind: string; size?: number }>>, uploads: 0 };
  const project = {
    id: 'rec0000000saved', projectId: 'p-local', name: 'Untitled project', boards: 1, docBytes: 100, assetBytes: 0,
    formatVersion: 1, docEncoding: 'gzip', visibility: 'private', created: '2026-12-07 10:00:00.000Z', updated: '2026-12-07 10:00:00.000Z',
  };
  await page.route('**/api/openscreengen/projects', async (route) => {
    const request = route.request();
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    if (request.method() === 'GET') {
      return route.fulfill({ status: 200, contentType: 'application/json', headers: CORS, body: JSON.stringify({ projects: [], limit: 5, page: 1, more: false }) });
    }
    const body = request.postDataBuffer()?.toString('latin1') ?? '';
    const field = /name="manifest_assets"\r\n\r\n([^\r]*)\r\n/.exec(body);
    const manifest = field ? JSON.parse(field[1]) : [];
    seen.manifests.push(manifest);
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: CORS,
      body: JSON.stringify({ project, missing: manifest.map((entry: { id: string; kind: string }) => ({ id: entry.id, kind: entry.kind })) }),
    });
  });
  await page.route('**/api/openscreengen/projects/*/assets', (route) => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    seen.uploads += 1;
    return route.fulfill({
      status: 413,
      contentType: 'application/json',
      headers: CORS,
      body: JSON.stringify({ error: 'your cloud storage is full. Delete a project to free some space' }),
    });
  });
  return seen;
}

/** A blank project with one picture from the Custom tab on it, or a skip in a build with no box. */
async function projectWithPicture(page: Page, box: FakeBox): Promise<Editor> {
  const app = new Editor(page);
  await app.goto();
  const asked = await expect
    .poll(() => box.methodsAnswered, { timeout: 5_000 })
    .toBe(true)
    .then(() => true, () => false);
  test.skip(!asked, 'this build has no NEXT_PUBLIC_DISCOVER_URL, so it has no cloud');
  await app.startBlankProject();
  await app.ensurePaletteOpen();
  await page.getByRole('tab', { name: 'Custom', exact: true }).click();
  const panel = page.locator('[role="tabpanel"][data-state="active"]');
  await panel.getByTestId('custom-file-input').setInputFiles({ name: 'badge.png', mimeType: 'image/png', buffer: picturePng() });
  await panel.getByRole('button', { name: /^Add badge \(custom:img_/ }).click();
  await expect(app.artboards.first().locator('[data-element-id] img').last()).toBeVisible();
  return app;
}

interface CloudCall {
  method: string;
  path: string;
  auth: string;
}

/**
 * The box's project routes for one project, each answer set by the test and
 * every call recorded with the account it went out as.
 */
async function fakeCloud(page: Page) {
  const updated = '2026-12-07 10:00:00.000Z';
  // Shared by link once the share route has run, which later saves keep, as the box does.
  let shared = false;
  const row = (projectId: string) => ({
    id: 'rec0000000saved', projectId, name: 'Untitled project', boards: 1, docBytes: 100, assetBytes: 0,
    formatVersion: 1, docEncoding: 'gzip', visibility: shared ? 'link' : 'private',
    shareSlug: shared ? 'e2eshare12345678' : '', created: updated, updated,
  });
  const cloud = {
    calls: [] as CloudCall[],
    /** The local id the last document was saved under. */
    projectId: '',
    /** 'refuse' turns every file down for size, as a full plan does. */
    uploads: 'ok' as 'ok' | 'refuse',
    /** 'fail' makes the look-up of the saved project fail, 'gone' answers that it was deleted. */
    lookup: 'ok' as 'ok' | 'fail' | 'gone',
    /** The look-up answers that another device saved the project since. */
    newer: false,
    /** The list, page by page. */
    list: (pageNumber: number): { status: number; body: unknown } => ({
      status: 200,
      body: { projects: [], limit: 5, page: pageNumber, more: false },
    }),
    /** While set, the document save waits for it. */
    saveGate: null as Promise<void> | null,
    /** While set, turning the link on waits for it. */
    shareGate: null as Promise<void> | null,
    /** What each document save said it was checked against: a copy's `updated`, `none`, or nothing. */
    expects: [] as string[],
    /**
     * Another device saved: the box holds a copy with this `updated`, the look-up
     * answers with it, and a save checked against anything else is refused with a
     * 409 carrying it, as the box does. A save that names no copy goes through,
     * like one from an old editor. Cleared by the next save let through.
     */
    movedTo: null as string | null,
    /** Another device saves this `updated` after the check, just before the next document save lands. */
    beatenBy: null as string | null,
    /** Document saves let through. */
    written: 0,
    /** The project as the box hands it back. */
    row,
  };
  await page.route('**/api/openscreengen/projects**', async (route) => {
    const request = route.request();
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    const url = new URL(request.url());
    const path = url.pathname.replace(/^\/api\/openscreengen/, '');
    cloud.calls.push({ method: request.method(), path, auth: request.headers()['authorization'] ?? '' });
    const reply = (status: number, body: unknown) =>
      route.fulfill({ status, contentType: 'application/json', headers: CORS, body: JSON.stringify(body) });
    if (request.method() === 'GET' && path === '/projects') {
      const answer = cloud.list(Number(url.searchParams.get('page') || '1'));
      return reply(answer.status, answer.body);
    }
    if (request.method() === 'POST' && path === '/projects') {
      const body = request.postDataBuffer()?.toString('latin1') ?? '';
      const field = (name: string) => new RegExp(`name="${name}"\\r\\n\\r\\n([^\\r]*)\\r\\n`).exec(body)?.[1] ?? '';
      const manifest = JSON.parse(field('manifest_assets') || '[]') as Array<{ id: string; kind: string }>;
      cloud.projectId = field('project_id');
      const expected = field('expect_updated');
      cloud.expects.push(expected);
      if (cloud.saveGate) await cloud.saveGate;
      if (cloud.beatenBy) {
        cloud.movedTo = cloud.beatenBy;
        cloud.beatenBy = null;
      }
      if (cloud.movedTo && expected && expected !== cloud.movedTo) {
        return reply(409, {
          error: 'this project was saved from another device since this save began',
          project: { ...row(cloud.projectId), updated: cloud.movedTo },
        });
      }
      cloud.movedTo = null;
      cloud.written += 1;
      return reply(200, { project: row(cloud.projectId), missing: manifest.map((entry) => ({ id: entry.id, kind: entry.kind })) });
    }
    if (request.method() === 'POST' && path.endsWith('/assets')) {
      if (cloud.uploads === 'refuse') {
        return reply(413, { error: 'your cloud storage is full. Delete a project to free some space' });
      }
      return reply(200, { assetId: 'asset', size: 1, assetBytes: 1, updated });
    }
    if (request.method() === 'GET' && /^\/projects\/[^/]+$/.test(path)) {
      if (cloud.lookup === 'fail') return reply(500, { error: 'that project could not be read' });
      if (cloud.lookup === 'gone') return reply(404, { error: 'no such project' });
      const stamp = cloud.movedTo ?? (cloud.newer ? '2026-12-07 12:00:00.000Z' : updated);
      return reply(200, { project: { ...row(cloud.projectId), updated: stamp } });
    }
    if (request.method() === 'PUT' && path.endsWith('/share')) {
      if (cloud.shareGate) await cloud.shareGate;
      shared = true;
      return reply(200, { visibility: 'link', shareSlug: 'e2eshare12345678', updated });
    }
    return reply(503, { error: 'not part of this test' });
  });
  return cloud;
}

/** One row of this browser's project database, read the way the app stores it. */
async function localRow<T>(page: Page, store: 'projects' | 'cloudLinks', key?: string): Promise<T | T[] | null> {
  return page.evaluate(async ({ store, key }) => {
    const open = indexedDB.open('ProjectDatabase');
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    try {
      const objects = db.transaction(store).objectStore(store);
      const request = key === undefined ? objects.getAll() : objects.get(key);
      return await new Promise<T | T[] | null>((resolve, reject) => {
        request.onsuccess = () => resolve((request.result as T | T[] | undefined) ?? null);
        request.onerror = () => reject(request.error);
      });
    } finally {
      db.close();
    }
  }, { store, key });
}

/** The id of the project made last in this browser. */
async function newestProjectId(page: Page): Promise<string> {
  const rows = ((await localRow<{ id: string; timestamp?: number }>(page, 'projects')) ?? []) as Array<{ id: string; timestamp?: number }>;
  return [...rows].sort((a, b) => (b.timestamp ?? 0) - (a.timestamp ?? 0))[0]?.id ?? '';
}

/**
 * Keeps the page off the live session relay, a real server a dev build can
 * point at, and answers with what tried to reach it. The offline guard in the
 * fixture aborts other hosts' requests but lets WebSockets through.
 */
async function blockRelay(page: Page): Promise<string[]> {
  const tried: string[] = [];
  await page.route('https://mcp.openscrgen.app/**', (route) => {
    tried.push(route.request().url());
    return route.abort();
  });
  await page.routeWebSocket(/mcp\.openscrgen\.app/, (socket) => {
    tried.push(socket.url());
    socket.close();
  });
  return tried;
}

/** Asks for a live session's invite link from the share menu. Only a build with a relay URL offers one. */
async function askForInvite(app: Editor, page: Page): Promise<void> {
  await app.shareButton.click();
  const item = page.getByRole('menuitem', { name: 'Edit together, live' }).first();
  const offered = await item.waitFor({ timeout: 5_000 }).then(() => true, () => false);
  test.skip(!offered, 'this build has no NEXT_PUBLIC_COLLAB_URL or NEXT_PUBLIC_MCP_RELAY_URL, so it has no live sessions');
  await item.click();
  await page.getByRole('button', { name: 'Create the invite link', exact: true }).click();
}

/**
 * Puts a known line on the clipboard and answers with it. Chromium keeps its
 * clipboard from one test to the next in a worker's browser, so a test that
 * checks nothing was copied compares with this, not with an empty clipboard.
 */
async function markClipboard(page: Page): Promise<string> {
  const marker = `nothing copied by this test ${Date.now()}`;
  await page.evaluate((text) => navigator.clipboard.writeText(text), marker);
  return marker;
}

/**
 * Makes the app's reads of its stored share links wait until releaseLinkReads.
 * IndexedDB runs a read after any read/write transaction on the same table that
 * began before it, so one is kept open here: a transaction that has nothing
 * left to do ends, so it always has one more count to do.
 */
async function holdLinkReads(page: Page): Promise<void> {
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('ProjectDatabase');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const links = db.transaction('cloudLinks', 'readwrite').objectStore('cloudLinks');
          let held = true;
          (window as unknown as { __releaseLinkReads?: () => void }).__releaseLinkReads = () => {
            held = false;
          };
          const keepOpen = () => {
            if (held) links.count().onsuccess = keepOpen;
            else db.close();
          };
          keepOpen();
          resolve();
        };
      })
  );
}

async function releaseLinkReads(page: Page): Promise<void> {
  await page.evaluate(() => (window as unknown as { __releaseLinkReads?: () => void }).__releaseLinkReads?.());
}

test.describe('sign in with an emailed code', () => {
  test('a new account gets a code, gets past a wrong one, names itself and signs out', async ({ app, page, box }) => {
    box.answer('POST /auth/email/code',
      { status: 200, body: { ok: true, resendAfter: 30, expiresIn: 600, digits: 6 } },
      { status: 429, body: { reason: 'wait', retryAfter: 3 } });
    box.answer('POST /auth/email',
      { status: 400, body: { reason: 'wrong', attemptsLeft: 4 } },
      { status: 200, body: { token: 'tok-1', record: VIEWER, isNew: true, needsName: true } });
    box.answer('PATCH /me', { status: 200, body: { record: { ...VIEWER, name: 'Sam Rivera' } } });

    const start = await openSignIn(app, page, box);
    await start.getByRole('textbox', { name: 'Email address', exact: true }).fill('  Sam@Example.COM ');
    await start.getByRole('button', { name: 'Send code', exact: true }).click();

    const codeStep = dialogTitled(page, 'Enter code');
    await expect(codeStep).toContainText('Enter the 6-digit code sent to sam@example.com');
    expect(box.callsTo('POST /auth/email/code').map((call) => call.body)).toEqual([{ email: 'sam@example.com' }]);
    await expect(codeStep.getByRole('button', { name: /^Resend in \d+ seconds?$/ })).toBeDisabled();
    await expect(codeStep.getByRole('textbox', { name: 'Sign-in code', exact: true })).toBeFocused();

    // Closing the dialog to go and read the mail keeps the code step.
    await page.keyboard.press('Escape');
    await expect(codeStep).toBeHidden();
    await app.sidebarButton('Account').click();
    await expect(codeStep).toContainText('Enter the 6-digit code sent to sam@example.com');

    // Asking again too soon still lands on the code step, counting down.
    await codeStep.getByRole('button', { name: 'Back to sign-in options', exact: true }).click();
    await dialogTitled(page, 'Sign in').getByRole('textbox', { name: 'Email address', exact: true }).fill('sam@example.com');
    await dialogTitled(page, 'Sign in').getByRole('button', { name: 'Send code', exact: true }).click();
    await expect(codeStep.getByRole('button', { name: /^Resend in [1-3] seconds?$/ })).toBeDisabled();
    expect(box.callsTo('POST /auth/email/code')).toHaveLength(2);

    // Opened only to connect storage, the dialog offers storage. The code step
    // is back at the next ordinary opening, with the wait that ran out while it
    // was hidden over.
    await page.keyboard.press('Escape');
    await expect(codeStep).toBeHidden();
    await page.getByTitle('Save this project, or upload it to a store').click();
    await page.getByRole('menuitem', { name: /^To your own storage/ }).click();
    const storageOnly = dialogTitled(page, 'Sign in');
    await expect(storageOnly).toContainText('Connect Google Drive or GitHub to save this project');
    await expect(storageOnly.getByRole('button', { name: 'Continue with Google', exact: true })).toBeVisible();
    await expect(storageOnly.getByRole('textbox', { name: 'Email address', exact: true })).toHaveCount(0);
    await expect(storageOnly.getByRole('textbox', { name: 'Sign-in code', exact: true })).toHaveCount(0);
    await page.waitForTimeout(3_500);
    await page.keyboard.press('Escape');
    await expect(storageOnly).toBeHidden();
    await app.sidebarButton('Account').click();
    await expect(codeStep).toContainText('Enter the 6-digit code sent to sam@example.com');
    await expect(codeStep.getByRole('button', { name: 'Resend code', exact: true })).toBeEnabled();

    // Six digits send themselves.
    const code = codeStep.getByRole('textbox', { name: 'Sign-in code', exact: true });
    await code.fill('000000');
    await expect(codeStep.getByRole('alert')).toHaveText('Wrong code, 4 tries left');
    expect(await storedSession(page)).toBeNull();
    await code.fill('123456');

    const nameStep = dialogTitled(page, 'Your name');
    await expect(nameStep.getByRole('textbox', { name: 'Your name', exact: true })).toBeFocused();
    expect(box.callsTo('POST /auth/email').map((call) => call.body)).toEqual([
      { email: 'sam@example.com', code: '000000' },
      { email: 'sam@example.com', code: '123456' },
    ]);
    await nameStep.getByRole('textbox', { name: 'Your name', exact: true }).fill('Sam Rivera');
    await nameStep.getByRole('button', { name: 'Save name', exact: true }).click();

    const account = dialogTitled(page, 'Your account');
    await expect(account).toContainText('Sam Rivera');
    await expect(account).toContainText('sam@example.com');
    expect(box.callsTo('PATCH /me').map((call) => [call.auth, call.body])).toEqual([['Bearer tok-1', { name: 'Sam Rivera' }]]);
    expect(await storedSession(page)).toMatchObject({ provider: 'email', token: 'tok-1', email: 'sam@example.com', needsName: false });

    // The rail names the account, and Sign out from there ends the session.
    await page.keyboard.press('Escape');
    await expect(account).toBeHidden();
    await page.getByRole('button', { name: 'Account, Sam Rivera', exact: true }).first().click();
    await account.getByRole('button', { name: 'Sign out', exact: true }).click();
    await expect(dialogTitled(page, 'Sign in')).toBeVisible();
    expect(await storedSession(page)).toBeNull();
    await page.keyboard.press('Escape');
    await expect(app.sidebarButton('Account')).toBeVisible();
  });

  test('a resend that fails says the last code still works', async ({ app, page, box }) => {
    box.answer('POST /auth/email/code',
      SENT,
      { status: 502, body: { error: 'Could not send your code', reason: 'send' } },
      { status: 503, body: { error: 'Email sign-in is unavailable right now', reason: 'off', retryAfter: 300 } });
    box.answer('POST /auth/email', { status: 200, body: { token: 'tok-1', record: { ...VIEWER, name: 'Sam Rivera' }, needsName: false } });

    const start = await openSignIn(app, page, box);
    await start.getByRole('textbox', { name: 'Email address', exact: true }).fill('sam@example.com');
    await start.getByRole('button', { name: 'Send code', exact: true }).click();
    const codeStep = dialogTitled(page, 'Enter code');
    const resend = codeStep.getByRole('button', { name: 'Resend code', exact: true });

    // The mail for one address bounced.
    await resend.click();
    await expect.poll(() => box.callsTo('POST /auth/email/code').length).toBe(2);
    await expect(resend).toBeEnabled();
    await expect(codeStep.getByRole('status')).toHaveText("Couldn't send a new code. Your last code still works");
    await expect(codeStep.getByRole('alert')).toHaveCount(0);

    // The mail server is down altogether, so the box pauses sending: Resend
    // waits for the pause, and the last code still works meanwhile.
    await resend.click();
    await expect.poll(() => box.callsTo('POST /auth/email/code').length).toBe(3);
    // The note comes back only once the answer is in. Resend is off while a
    // send is in flight too, so it is checked after.
    await expect(codeStep.getByRole('status')).toHaveText("Couldn't send a new code. Your last code still works");
    await expect(resend).toBeDisabled();
    await expect(codeStep.getByRole('alert')).toHaveCount(0);

    await codeStep.getByRole('textbox', { name: 'Sign-in code', exact: true }).fill('123456');
    await expect(dialogTitled(page, 'Your account')).toContainText('Sam Rivera');
    expect(box.callsTo('POST /auth/email').map((call) => call.body)).toEqual([{ email: 'sam@example.com', code: '123456' }]);
  });

  test('a mail server that is down hides the form and points to Google and GitHub', async ({ app, page, box }) => {
    box.answer('POST /auth/email/code',
      { status: 503, body: { error: 'Email sign-in is unavailable right now', reason: 'off', retryAfter: 4 } },
      SENT);

    const start = await openSignIn(app, page, box);
    await start.getByRole('textbox', { name: 'Email address', exact: true }).fill('sam@example.com');
    await start.getByRole('button', { name: 'Send code', exact: true }).click();
    await expect(start.getByRole('status')).toHaveText("Email sign-in isn't working right now. Use Google or GitHub, or try again later");
    await expect(start.getByRole('textbox', { name: 'Email address', exact: true })).toHaveCount(0);
    await expect(start.getByRole('button', { name: 'Continue with Google', exact: true })).toBeVisible();
    await expect(start.getByRole('button', { name: /^Continue with GitHub/ })).toBeVisible();
    expect(box.callsTo('POST /auth/email/code')).toHaveLength(1);

    // The form is back once the box's pause is over, with the dialog still open.
    const address = start.getByRole('textbox', { name: 'Email address', exact: true });
    await expect(address).toBeVisible({ timeout: 8_000 });
    await expect(start.getByRole('status')).toHaveCount(0);
    await address.fill('sam@example.com');
    await start.getByRole('button', { name: 'Send code', exact: true }).click();
    await expect(dialogTitled(page, 'Enter code')).toContainText('Enter the 6-digit code sent to sam@example.com');
    expect(box.callsTo('POST /auth/email/code')).toHaveLength(2);
  });

  test('an email sign-in that runs out asks for a new code, never for the GitHub account beside it', async ({ page, box }) => {
    await emptyGithub(page);
    await seedStorage(page, {
      [SESSION_KEY]: emailSession('tok-old', Date.now() - 2 * DAY),
      [ACCOUNT_KEY]: GITHUB_STORAGE,
    });
    box.answer('POST /auth/refresh', { status: 401, body: { error: 'bad token' } });
    // Would be a different account on the box. Never asked for.
    box.answer('POST /auth/github', { status: 200, body: { token: 'tok-gh', record: { ...VIEWER, id: 'ugithub00000000', name: 'Octo Cat' } } });
    box.answer('POST /auth/email/code', SENT,
      { status: 429, body: { reason: 'wait', retryAfter: 1 } },
      { status: 502, body: { error: 'Could not send your code', reason: 'send' } });
    box.answer('POST /auth/email', { status: 200, body: { token: 'tok-new', record: { ...VIEWER, name: 'Sam Rivera' }, needsName: false } });

    const app = await boot(page, box);
    // The day-old token is traded in, and the box no longer takes it.
    await expect.poll(() => box.callsTo('POST /auth/refresh').length).toBe(1);
    await expect.poll(() => stored(page, LAPSED_KEY)).not.toBeNull();
    expect(await storedSession(page)).toBeNull();

    const account = dialogTitled(page, 'Your account');
    await page.getByRole('button', { name: 'Account, Octo Cat', exact: true }).first().click();
    await expect(account).toContainText('Your email sign-in ended');
    await expect(account).toContainText('Send a new code to sam@example.com to get back to your cloud projects');
    await expect(account.getByRole('button', { name: 'Delete account', exact: true })).toHaveCount(0);

    // Reloading does not switch to the GitHub account either.
    await page.keyboard.press('Escape');
    await app.goto();
    await app.dismissStartDialog();
    await page.getByRole('button', { name: 'Account, Octo Cat', exact: true }).first().click();
    await expect(account).toContainText('Your email sign-in ended');
    await page.waitForTimeout(1_000);
    expect(box.callsTo('POST /auth/github')).toHaveLength(0);
    expect(await storedSession(page)).toBeNull();

    // A new code, and leaving the code step goes back to the account.
    await account.getByRole('button', { name: 'Send code', exact: true }).click();
    const codeStep = dialogTitled(page, 'Enter code');
    await expect(codeStep).toContainText('Enter the 6-digit code sent to sam@example.com');
    await codeStep.getByRole('button', { name: 'Back to your account', exact: true }).click();
    await expect(account).toContainText('Your email sign-in ended');

    // Asking again too soon lands on the code step too. This view never learned
    // how long that code lasts, so a resend that bounces does not say it works.
    await account.getByRole('button', { name: 'Send code', exact: true }).click();
    const resend = codeStep.getByRole('button', { name: 'Resend code', exact: true });
    await resend.click();
    await expect(codeStep.getByRole('alert')).toHaveText("Couldn't send a code. Try again or use Google or GitHub");
    await expect(codeStep.getByRole('status')).toHaveCount(0);

    await codeStep.getByRole('textbox', { name: 'Sign-in code', exact: true }).fill('123456');
    await expect(account).toContainText('sam@example.com');
    await expect(account).not.toContainText('Your email sign-in ended');
    expect(box.callsTo('POST /auth/email/code').map((call) => call.body)).toEqual([
      { email: 'sam@example.com' },
      { email: 'sam@example.com' },
      { email: 'sam@example.com' },
    ]);
    expect(box.callsTo('POST /auth/email').map((call) => call.body)).toEqual([{ email: 'sam@example.com', code: '123456' }]);
    expect(await storedSession(page)).toMatchObject({ provider: 'email', token: 'tok-new', email: 'sam@example.com' });
    expect(await stored(page, LAPSED_KEY)).toBeNull();
    expect(box.callsTo('POST /auth/github')).toHaveLength(0);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('button', { name: 'Account, Sam Rivera', exact: true }).first()).toBeVisible();
  });

  test('Delete account deletes it on the server and signs this device out', async ({ page, box }) => {
    await emptyGithub(page);
    await seedStorage(page, {
      [SESSION_KEY]: emailSession('tok-1', Date.now()),
      [ACCOUNT_KEY]: GITHUB_STORAGE,
    });
    box.answer('DELETE /account',
      { status: 503, body: { error: 'writes are paused' } },
      { status: 200, body: { ok: true } });

    const app = await boot(page, box);
    await page.getByRole('button', { name: 'Account, Sam Rivera', exact: true }).first().click();
    const account = dialogTitled(page, 'Your account');
    await account.getByRole('button', { name: 'Delete account', exact: true }).click();
    const confirm = page.getByRole('alertdialog').filter({ has: page.getByRole('heading', { name: 'Delete your account?', exact: true }) });
    await expect(confirm).toContainText('Sam Rivera');
    await expect(confirm).toContainText('sam@example.com');
    await expect(confirm).toContainText('Projects on this device and in your Google Drive or GitHub stay');

    // A server that says no leaves everything as it was.
    await confirm.getByRole('button', { name: 'Delete account', exact: true }).click();
    await expect(page.getByText("Couldn't delete your account", { exact: true })).toBeVisible();
    await expect(page.getByText('Account changes are paused on our server. Try again later', { exact: true })).toBeVisible();
    await expect(confirm).toBeVisible();
    expect(await storedSession(page)).toMatchObject({ token: 'tok-1' });

    await confirm.getByRole('button', { name: 'Delete account', exact: true }).click();
    await expect(page.getByText('Account deleted', { exact: true })).toBeVisible();
    await expect(confirm).toBeHidden();
    await expect(account).toBeHidden();
    expect(box.callsTo('DELETE /account').map((call) => [call.auth, call.query])).toEqual([
      ['Bearer tok-1', `?account=${VIEWER.id}`],
      ['Bearer tok-1', `?account=${VIEWER.id}`],
    ]);
    expect(await storedSession(page)).toBeNull();
    expect(await stored(page, LAPSED_KEY)).toBeNull();
    expect(await stored(page, ACCOUNT_KEY)).toBeNull();
    await expect(app.sidebarButton('Account')).toBeVisible();
    expect(box.callsTo('POST /auth/github')).toHaveLength(0);
  });

  test('Delete account during a switch of GitHub accounts waits for the account on screen, never deleting the one before', async ({ page, box }) => {
    await emptyGithub(page);
    await seedStorage(page, {
      // Still the session of the GitHub account connected before Octo Cat.
      [SESSION_KEY]: {
        token: 'tok-previous', viewer: { ...VIEWER, id: 'uprevious000000', name: 'Previous Account' },
        provider: 'github', accountId: 'previous-account',
      },
      [ACCOUNT_KEY]: GITHUB_STORAGE,
    });
    const finishSwitch = box.hold('POST /auth/github');
    box.answer('POST /auth/github', { status: 200, body: { token: 'tok-octo', record: { ...VIEWER, id: 'uoctocat0000000', name: 'Octo Cat' } } });
    box.answer('DELETE /account', { status: 200, body: { ok: true } });

    await boot(page, box);
    // The switch is under way: the box has been asked for Octo Cat's session.
    await expect.poll(() => box.callsTo('POST /auth/github').length).toBe(1);
    expect(await storedSession(page)).toMatchObject({ token: 'tok-previous' });

    await page.getByRole('button', { name: 'Account, Octo Cat', exact: true }).first().click();
    const account = dialogTitled(page, 'Your account');
    // The previous account's session is no way to reach Octo Cat's account on
    // the box, so there is nothing to delete until Octo Cat's own arrives.
    await expect(account.getByRole('button', { name: 'Sign out', exact: true })).toBeVisible();
    await page.waitForTimeout(1_000);
    await expect(account.getByRole('button', { name: 'Delete account', exact: true })).toHaveCount(0);

    finishSwitch();
    await account.getByRole('button', { name: 'Delete account', exact: true }).click();
    const confirm = page.getByRole('alertdialog').filter({ has: page.getByRole('heading', { name: 'Delete your account?', exact: true }) });
    await expect(confirm).toContainText('Octo Cat');
    await confirm.getByRole('button', { name: 'Delete account', exact: true }).click();
    await expect(page.getByText('Account deleted', { exact: true })).toBeVisible();
    expect(box.callsTo('DELETE /account').map((call) => [call.auth, call.query])).toEqual([
      ['Bearer tok-octo', '?account=uoctocat0000000'],
    ]);
    expect(box.callsTo('POST /auth/github')).toHaveLength(1);
    expect(await storedSession(page)).toBeNull();
    expect(await stored(page, ACCOUNT_KEY)).toBeNull();
  });

  test('a refused delete is never retried on a new account the same GitHub login stands for', async ({ page, box }) => {
    await emptyGithub(page);
    const confirmed = { ...VIEWER, id: 'uoctocat0000001', name: 'Octo Cat' };
    await seedStorage(page, {
      [SESSION_KEY]: { token: 'tok-octo-1', viewer: confirmed, provider: 'github', accountId: 'octo-cat' },
      [ACCOUNT_KEY]: GITHUB_STORAGE,
    });
    // The account went meanwhile, deleted from another device: its token is
    // refused, and signing in with the same login makes a new, empty account.
    box.answer('DELETE /account', { status: 401, body: { error: 'bad token' } }, { status: 200, body: { ok: true } });
    box.answer('POST /auth/github', {
      status: 200,
      body: { token: 'tok-octo-2', record: { ...VIEWER, id: 'uoctocat0000002', name: 'Octo Cat' } },
    });

    await boot(page, box);
    await page.getByRole('button', { name: 'Account, Octo Cat', exact: true }).first().click();
    const account = dialogTitled(page, 'Your account');
    await account.getByRole('button', { name: 'Delete account', exact: true }).click();
    const confirm = page.getByRole('alertdialog').filter({ has: page.getByRole('heading', { name: 'Delete your account?', exact: true }) });
    await confirm.getByRole('button', { name: 'Delete account', exact: true }).click();

    await expect(page.getByText("Couldn't delete your account", { exact: true })).toBeVisible();
    await expect(page.getByText('The signed-in account changed. Check it and try again', { exact: true })).toBeVisible();
    await page.waitForTimeout(1_000);
    expect(box.callsTo('DELETE /account').map((call) => [call.auth, call.query])).toEqual([
      ['Bearer tok-octo-1', '?account=uoctocat0000001'],
    ]);
    // Nothing was signed out: GitHub stays connected, now with the new account's session.
    expect(await stored(page, ACCOUNT_KEY)).not.toBeNull();
    expect(await storedSession(page)).toMatchObject({ token: 'tok-octo-2' });
    await expect(page.getByText('Account deleted', { exact: true })).toHaveCount(0);
  });

  test('a code already sent still goes in when Account opens during a mail pause, with Resend off', async ({ app, page, box }) => {
    box.answer('POST /auth/email/code', SENT,
      { status: 502, body: { error: 'Could not send your code', reason: 'send' } });
    box.answer('POST /auth/email', { status: 200, body: { token: 'tok-1', record: { ...VIEWER, name: 'Sam Rivera' }, needsName: false } });

    const start = await openSignIn(app, page, box);
    await start.getByRole('textbox', { name: 'Email address', exact: true }).fill('sam@example.com');
    await start.getByRole('button', { name: 'Send code', exact: true }).click();
    const codeStep = dialogTitled(page, 'Enter code');
    await expect(codeStep).toContainText('Enter the 6-digit code sent to sam@example.com');
    await codeStep.getByRole('button', { name: 'Resend code', exact: true }).click();
    await expect(codeStep.getByRole('status')).toHaveText("Couldn't send a new code. Your last code still works");

    // Meanwhile the box's mail server fails, and it pauses sending for five minutes.
    box.emailDoor = false;
    box.emailRetryAfter = 300;
    await page.keyboard.press('Escape');
    await expect(codeStep).toBeHidden();
    // An answer a few seconds old is reused; an older one is asked for again.
    await page.waitForTimeout(5_500);
    const asked = box.callsTo('GET /auth/methods').length;
    await app.sidebarButton('Account').click();
    await expect.poll(() => box.callsTo('GET /auth/methods').length).toBe(asked + 1);

    // Sending waits for the pause; the code in the inbox does not.
    await expect(codeStep.getByRole('button', { name: 'Resend code', exact: true })).toBeDisabled();
    await expect(codeStep.getByRole('textbox', { name: 'Sign-in code', exact: true })).toBeVisible();
    await codeStep.getByRole('textbox', { name: 'Sign-in code', exact: true }).fill('123456');
    await expect(page.getByText('Signed in', { exact: true })).toBeVisible();
    expect(box.callsTo('POST /auth/email').map((call) => call.body)).toEqual([{ email: 'sam@example.com', code: '123456' }]);
    expect(box.callsTo('POST /auth/email/code')).toHaveLength(2);
  });

  test('a tab opened while mail was down offers the form once the box says it is back', async ({ page, box }) => {
    box.emailDoor = false;
    box.emailRetryAfter = 2;
    const app = await boot(page, box);
    await app.sidebarButton('Account').click();
    const start = dialogTitled(page, 'Sign in');
    await expect(start.getByRole('button', { name: 'Continue with Google', exact: true })).toBeVisible();
    await expect(start.getByRole('textbox', { name: 'Email address', exact: true })).toHaveCount(0);
    await expect(start.getByRole('status')).toHaveText("Email sign-in isn't working right now. Use Google or GitHub, or try again later");

    // Mail goes out again. The box is asked again when it said, with the dialog still open.
    box.emailDoor = true;
    box.emailRetryAfter = null;
    await expect(start.getByRole('textbox', { name: 'Email address', exact: true })).toBeVisible({ timeout: 8_000 });
    await expect(start.getByRole('status')).toHaveCount(0);
  });

  test('a check that fails as a mail pause ends keeps the note, and the box is asked again within seconds', async ({ page, box }) => {
    // A fake clock from the first script on, so five minutes can pass at once.
    await page.clock.install();
    box.emailDoor = false;
    box.emailRetryAfter = 300;
    const app = await boot(page, box);
    await app.sidebarButton('Account').click();
    const start = dialogTitled(page, 'Sign in');
    const note = start.getByRole('status');
    const emailField = start.getByRole('textbox', { name: 'Email address', exact: true });
    await expect(note).toHaveText("Email sign-in isn't working right now. Use Google or GitHub, or try again later");

    // When the pause ends the box is out of reach. The note stays, since the
    // form is still away.
    box.methodsOutOfReach = true;
    const asked = box.callsTo('GET /auth/methods').length;
    await page.clock.fastForward('05:02');
    await expect.poll(() => box.callsTo('GET /auth/methods').length).toBeGreaterThan(asked);
    await page.clock.fastForward(1_000);
    await expect(note).toHaveText("Email sign-in isn't working right now. Use Google or GitHub, or try again later");
    await expect(emailField).toHaveCount(0);

    // Mail goes out again, and the next check is seconds away, not five minutes.
    box.methodsOutOfReach = false;
    box.emailDoor = true;
    box.emailRetryAfter = null;
    await page.clock.fastForward(6_000);
    await expect(emailField).toBeVisible();
    await expect(note).toHaveCount(0);
  });

  test('a clock set back an hour during a mail pause does not hold the next check for an hour', async ({ page, box }) => {
    await page.clock.install();
    box.emailDoor = false;
    box.emailRetryAfter = 300;
    const app = await boot(page, box);
    await app.sidebarButton('Account').click();
    const start = dialogTitled(page, 'Sign in');
    const note = start.getByRole('status');
    const emailField = start.getByRole('textbox', { name: 'Email address', exact: true });
    await expect(note).toHaveText("Email sign-in isn't working right now. Use Google or GitHub, or try again later");

    // Two minutes in, the computer's clock is set back an hour. When the pause
    // ends, the box is out of reach.
    await page.clock.fastForward('02:00');
    await page.clock.setSystemTime(await page.evaluate(() => Date.now() - 3_600_000));
    box.methodsOutOfReach = true;
    const asked = box.callsTo('GET /auth/methods').length;
    await page.clock.fastForward('03:02');
    await expect.poll(() => box.callsTo('GET /auth/methods').length).toBeGreaterThan(asked);
    await page.clock.fastForward(1_000);
    await expect(note).toHaveText("Email sign-in isn't working right now. Use Google or GitHub, or try again later");
    await expect(emailField).toHaveCount(0);

    // Mail goes out again, and the next check is seconds away, not an hour.
    box.methodsOutOfReach = false;
    box.emailDoor = true;
    box.emailRetryAfter = null;
    await page.clock.fastForward(6_000);
    await expect(emailField).toBeVisible();
    await expect(note).toHaveCount(0);
  });

  test('a clock set back an hour stretches none of the waits on the code step', async ({ page, box }) => {
    await page.clock.install();
    box.answer('POST /auth/email/code',
      { status: 200, body: { ok: true, resendAfter: 30, expiresIn: 60, digits: 6 } },
      { status: 503, body: { error: 'Email sign-in is unavailable right now', reason: 'off', retryAfter: 60 } });
    const setClockBack = async () =>
      page.clock.setSystemTime(await page.evaluate(() => Date.now() - 3_600_000));
    const app = await boot(page, box);
    await app.sidebarButton('Account').click();
    const start = dialogTitled(page, 'Sign in');
    await start.getByRole('textbox', { name: 'Email address', exact: true }).fill('sam@example.com');
    await start.getByRole('button', { name: 'Send code', exact: true }).click();
    const codeStep = dialogTitled(page, 'Enter code');
    await expect(codeStep).toContainText('Enter the 6-digit code sent to sam@example.com');

    // The computer's clock is set back an hour. Resend still counts down from
    // half a minute, not from an hour and a half.
    await setClockBack();
    await page.clock.fastForward(1_000);
    await expect(codeStep.getByRole('button', { name: /^Resend in (2\d|30) seconds$/ })).toBeDisabled();
    await page.clock.fastForward(30_000);
    const resend = codeStep.getByRole('button', { name: 'Resend code', exact: true });
    await expect(resend).toBeEnabled();

    // The code's minute is over, and the box pauses sending for five minutes.
    // Account opened again says to try later, not that the last code works.
    await page.clock.fastForward(30_000);
    box.emailDoor = false;
    box.emailRetryAfter = 300;
    await page.keyboard.press('Escape');
    await expect(codeStep).toBeHidden();
    await app.sidebarButton('Account').click();
    await expect(codeStep.getByRole('status')).toHaveText('Sending new codes is paused. Try again later');
    await expect(resend).toBeDisabled();

    // Mail is back when the pause ends. A resend then finds it down again,
    // and the box pauses sending for a minute.
    box.emailDoor = true;
    box.emailRetryAfter = null;
    await page.clock.fastForward('05:02');
    await expect(resend).toBeEnabled();
    await resend.click();
    await expect(codeStep.getByRole('alert')).toHaveText('Email sign-in is unavailable. Use Google or GitHub');
    await expect(codeStep.getByRole('status')).toHaveCount(0);
    await expect(resend).toBeDisabled();

    // The clock is set back another hour during that minute. Resend is back
    // after the minute all the same.
    await setClockBack();
    await page.clock.fastForward(61_000);
    await expect(resend).toBeEnabled();
    expect(box.callsTo('POST /auth/email/code')).toHaveLength(2);
  });

  test('a resend that fails says the last code works only as long as the box said it would', async ({ page, box }) => {
    await page.clock.install();
    box.answer('POST /auth/email/code',
      { status: 200, body: { ok: true, resendAfter: 0, expiresIn: 90, digits: 6 } },
      { status: 502, body: { error: 'Could not send your code', reason: 'send' } });
    const app = await boot(page, box);
    await app.sidebarButton('Account').click();
    const start = dialogTitled(page, 'Sign in');
    await start.getByRole('textbox', { name: 'Email address', exact: true }).fill('sam@example.com');
    // The box takes 15 seconds to answer. Its 90 seconds can start any time
    // before it answers, so the screen counts them from the moment it asked.
    const answer = box.hold('POST /auth/email/code');
    const askedAt = await page.evaluate(() => Date.now());
    await start.getByRole('button', { name: 'Send code', exact: true }).click();
    await expect.poll(() => box.callsTo('POST /auth/email/code').length).toBe(1);
    await page.clock.fastForward(15_000);
    answer();
    const codeStep = dialogTitled(page, 'Enter code');
    await expect(codeStep).toContainText('Enter the 6-digit code sent to sam@example.com');
    await codeStep.getByRole('button', { name: 'Help with email codes', exact: true }).click();
    await expect(page.getByRole('tooltip')).toContainText('Only the latest code works. It expires after 90 seconds');

    // The mail bounces. The code already sent works for its 90 seconds, and the
    // note says so until then, not until the next whole minute.
    const resend = codeStep.getByRole('button', { name: 'Resend code', exact: true });
    await resend.click();
    const note = codeStep.getByRole('status');
    await expect(note).toHaveText("Couldn't send a new code. Your last code still works");
    // From here the page's clock moves only when the test moves it, so a check
    // that waits cannot carry it on to a later end.
    await page.clock.pauseAt(askedAt + 80_000);
    await expect(note).toHaveText("Couldn't send a new code. Your last code still works");
    await page.clock.runFor(12_000);
    await expect(codeStep.getByRole('alert')).toHaveText("Couldn't send a code. Try again or use Google or GitHub");
    await expect(note).toHaveCount(0);
    await expect(resend).toBeEnabled();
  });

  test('the last code is not taken as working past its life after a second send or a sleep', async ({ page, box }) => {
    await page.clock.install();
    box.answer('POST /auth/email/code',
      { status: 200, body: { ok: true, resendAfter: 60, expiresIn: 600, digits: 6 } },
      { status: 429, body: { reason: 'wait', retryAfter: 40 } },
      { status: 502, body: { error: 'Could not send your code', reason: 'send' } });
    const app = await boot(page, box);
    await app.sidebarButton('Account').click();
    const start = dialogTitled(page, 'Sign in');
    await start.getByRole('textbox', { name: 'Email address', exact: true }).fill('sam@example.com');
    await start.getByRole('button', { name: 'Send code', exact: true }).click();
    const codeStep = dialogTitled(page, 'Enter code');
    await expect(codeStep).toContainText('Enter the 6-digit code sent to sam@example.com');

    // Twenty seconds on, the same address is sent again. The box says to wait,
    // and the code step is back for the first code, which keeps its own ten minutes.
    await page.clock.fastForward(20_000);
    await codeStep.getByRole('button', { name: 'Back to sign-in options', exact: true }).click();
    await start.getByRole('button', { name: 'Send code', exact: true }).click();
    await expect(codeStep.getByRole('button', { name: /^Resend in (39|40) seconds$/ })).toBeDisabled();

    // A resend after the wait bounces, so the first code is still the one to type.
    await page.clock.fastForward(41_000);
    const resend = codeStep.getByRole('button', { name: 'Resend code', exact: true });
    await resend.click();
    await expect(codeStep.getByRole('status')).toHaveText("Couldn't send a new code. Your last code still works");

    // The dialog is closed and the computer sleeps past that code's ten minutes:
    // its clock moves on, the page's own clock and timers do not. Account opened
    // again no longer says the code works.
    await page.keyboard.press('Escape');
    await expect(codeStep).toBeHidden();
    await page.clock.setSystemTime(await page.evaluate(() => Date.now() + 540_000));
    await app.sidebarButton('Account').click();
    await expect(codeStep.getByRole('alert')).toHaveText("Couldn't send a code. Try again or use Google or GitHub");
    await expect(codeStep.getByRole('status')).toHaveCount(0);
    expect(box.callsTo('POST /auth/email/code')).toHaveLength(3);
  });

  test('a code step left open while the computer sleeps catches up within a minute of waking', async ({ page, box }) => {
    await page.clock.install();
    box.answer('POST /auth/email/code',
      { status: 200, body: { ok: true, resendAfter: 0, expiresIn: 600, digits: 6 } },
      { status: 502, body: { error: 'Could not send your code', reason: 'send' } });
    const app = await boot(page, box);
    await app.sidebarButton('Account').click();
    const start = dialogTitled(page, 'Sign in');
    await start.getByRole('textbox', { name: 'Email address', exact: true }).fill('sam@example.com');
    await start.getByRole('button', { name: 'Send code', exact: true }).click();
    const codeStep = dialogTitled(page, 'Enter code');
    await codeStep.getByRole('button', { name: 'Resend code', exact: true }).click();
    await expect(codeStep.getByRole('status')).toHaveText("Couldn't send a new code. Your last code still works");

    // An hour asleep with the dialog open: the computer's clock moves on, the
    // page's own clock and timers do not. A minute after waking, the note no
    // longer says the code works.
    await page.clock.setSystemTime(await page.evaluate(() => Date.now() + 3_600_000));
    await page.clock.fastForward(61_000);
    await expect(codeStep.getByRole('alert')).toHaveText("Couldn't send a code. Try again or use Google or GitHub");
    await expect(codeStep.getByRole('status')).toHaveCount(0);
  });

  test('a resend turned down for a mail pause stops saying so when the pause ends', async ({ page, box }) => {
    await page.clock.install();
    box.answer('POST /auth/email/code',
      { status: 200, body: { ok: true, resendAfter: 0, expiresIn: 120, digits: 6 } },
      { status: 503, body: { error: 'Email sign-in is unavailable right now', reason: 'off', retryAfter: 30 } });
    const app = await boot(page, box);
    await app.sidebarButton('Account').click();
    const start = dialogTitled(page, 'Sign in');
    await start.getByRole('textbox', { name: 'Email address', exact: true }).fill('sam@example.com');
    await start.getByRole('button', { name: 'Send code', exact: true }).click();
    const codeStep = dialogTitled(page, 'Enter code');
    const resend = codeStep.getByRole('button', { name: 'Resend code', exact: true });
    await resend.click();
    await expect(codeStep.getByRole('status')).toHaveText("Couldn't send a new code. Your last code still works");
    await expect(resend).toBeDisabled();

    // The pause ends before the code's two minutes do: Resend is back, and the
    // note about the pause goes with it.
    await page.clock.fastForward(31_000);
    await expect(resend).toBeEnabled();
    await expect(codeStep.getByRole('status')).toHaveCount(0);
    await expect(codeStep.getByRole('alert')).toHaveCount(0);
  });

  test('a code the box may have ended is not said to work when a resend fails', async ({ page, box }) => {
    // Each round: a code is typed, the box answers, and a resend bounces. Only a
    // wrong code with tries left shows the code in the inbox still works. Any
    // other answer may mean the box locked that code, spent it or let it run
    // out (045_email_auth.pb.js spends a code before it looks at the account).
    const rounds: { label: string; answer: Answer; works: boolean }[] = [
      { label: 'a wrong code with tries left', works: true,
        answer: { status: 400, body: { error: 'This code is incorrect', reason: 'wrong', attemptsLeft: 3 } } },
      { label: 'a locked code', works: false,
        answer: { status: 400, body: { error: 'Too many tries for this code', reason: 'locked', attemptsLeft: 0 } } },
      { label: 'a wrong code with no tries left', works: false,
        answer: { status: 400, body: { error: 'Too many tries for this code', reason: 'wrong', attemptsLeft: 0 } } },
      { label: 'a used code', works: false,
        answer: { status: 400, body: { error: 'This code has already been used', reason: 'used' } } },
      { label: 'an expired code', works: false,
        answer: { status: 400, body: { error: 'This code has expired', reason: 'expired' } } },
      { label: 'a code spent on an account that opens with Google', works: false,
        answer: { status: 409, body: { error: 'Continue with Google to open this account', reason: 'google_account' } } },
      { label: 'a code spent on a banned account', works: false,
        answer: { status: 403, body: { error: 'banned' } } },
      { label: 'a server error', works: false,
        answer: { status: 500, body: { error: 'Could not check your code' } } },
      { label: 'a dropped connection', works: false,
        answer: { status: 0, body: null, drop: true } },
    ];
    const fresh: Answer = { status: 200, body: { ok: true, resendAfter: 0, expiresIn: 600, digits: 6 } };
    const bounce: Answer = { status: 502, body: { error: 'Could not send your code', reason: 'send' } };
    box.answer('POST /auth/email/code', fresh, ...rounds.flatMap(() => [bounce, fresh]));
    box.answer('POST /auth/email',
      ...rounds.map((round) => round.answer),
      { status: 400, body: { error: 'Too many tries for this code', reason: 'locked', attemptsLeft: 0 } });

    const app = await boot(page, box);
    await app.sidebarButton('Account').click();
    const start = dialogTitled(page, 'Sign in');
    await start.getByRole('textbox', { name: 'Email address', exact: true }).fill('sam@example.com');
    await start.getByRole('button', { name: 'Send code', exact: true }).click();
    const codeStep = dialogTitled(page, 'Enter code');
    const codeBox = codeStep.getByRole('textbox', { name: 'Sign-in code', exact: true });
    const resend = codeStep.getByRole('button', { name: 'Resend code', exact: true });
    const alert = codeStep.getByRole('alert');
    const note = codeStep.getByRole('status');

    for (const [index, round] of rounds.entries()) {
      await codeBox.fill(String(index + 1).repeat(6));
      await expect.poll(() => box.callsTo('POST /auth/email').length, round.label).toBe(index + 1);
      await expect(alert, round.label).toBeVisible();
      await resend.click();
      if (round.works) {
        await expect(note, `after ${round.label}`).toHaveText("Couldn't send a new code. Your last code still works");
        await expect(alert, `after ${round.label}`).toHaveCount(0);
      } else {
        await expect(alert, `after ${round.label}`).toHaveText("Couldn't send a code. Try again or use Google or GitHub");
        await expect(note, `after ${round.label}`).toHaveCount(0);
      }
      // A new code that arrives starts the next round.
      await resend.click();
      await expect(note, `the new code after ${round.label}`).toHaveText('Check your inbox for the new code');
    }

    // The help tip gives the code its life only while nothing has ended it.
    const tip = codeStep.getByRole('button', { name: 'Help with email codes', exact: true });
    await tip.click();
    await expect(page.getByRole('tooltip')).toContainText('Only the latest code works. It expires after 10 minutes');
    await codeBox.fill('000000');
    await expect(alert).toHaveText('Too many tries. Choose Resend code');
    await tip.click();
    await expect(page.getByRole('tooltip')).toContainText('Only the latest code works');
    await expect(page.getByRole('tooltip')).not.toContainText('expires');
  });

  test('a box that turned email sign-in back on is asked again when Account opens again', async ({ page, box }) => {
    box.emailDoor = false;
    const app = await boot(page, box);
    await app.sidebarButton('Account').click();
    const start = dialogTitled(page, 'Sign in');
    await expect(start.getByRole('button', { name: 'Continue with Google', exact: true })).toBeVisible();
    await expect(start.getByRole('textbox', { name: 'Email address', exact: true })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(start).toBeHidden();

    box.emailDoor = true;
    // An answer a few seconds old is reused; an older one is asked for again.
    await page.waitForTimeout(5_500);
    await app.sidebarButton('Account').click();
    await expect(start.getByRole('textbox', { name: 'Email address', exact: true })).toBeVisible();
  });

  test('a GitHub attempt that does not connect keeps the ended email sign-in, and one that connects ends it', async ({ page, box, isDesktop }) => {
    test.skip(isDesktop, 'the GitHub token field is only in the web build');
    await githubWithToken(page);
    await seedStorage(page, { [LAPSED_KEY]: { email: 'sam@example.com', accountId: VIEWER.id, name: 'Sam Rivera' } });
    box.answer('POST /auth/github', { status: 200, body: { token: 'tok-octo', record: { ...VIEWER, id: 'uoctocat0000000', name: 'Octo Cat' } } });

    const app = await boot(page, box);
    await app.sidebarButton('Account').click();
    const start = dialogTitled(page, 'Sign in');
    const address = start.getByRole('textbox', { name: 'Email address', exact: true });
    await expect(start).toContainText('Your sign-in ended. Sign in again to see your cloud projects');
    await expect(address).toHaveValue('sam@example.com');

    const tokenField = start.getByLabel('GitHub token', { exact: true });
    const openTokenField = async () => {
      const link = start.getByRole('button', { name: 'Use a GitHub access token', exact: true });
      if (await link.isVisible()) await link.click();
      else await start.getByRole('button', { name: /^Continue with GitHub/ }).click();
      await expect(tokenField).toBeVisible();
    };

    // A token GitHub turns down connects nothing, so nothing is forgotten.
    await openTokenField();
    await tokenField.fill('bad-token');
    await tokenField.press('Enter');
    await expect(page.getByText('Could not connect to GitHub', { exact: true })).toBeVisible();
    expect(await stored(page, LAPSED_KEY)).not.toBeNull();

    // The close button, as Escape would close the toast above the dialog first.
    await start.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(start).toBeHidden();
    await app.sidebarButton('Account').click();
    await expect(start).toContainText('Your sign-in ended. Sign in again to see your cloud projects');
    await expect(address).toHaveValue('sam@example.com');
    expect(box.callsTo('POST /auth/github')).toHaveLength(0);

    // A token that connects is the person choosing GitHub: the ended email
    // sign-in goes, and the box signs in GitHub's account at once.
    await openTokenField();
    await tokenField.fill('good-token');
    await tokenField.press('Enter');
    await expect(dialogTitled(page, 'Your account')).toContainText('Octo Cat');
    await expect.poll(() => box.callsTo('POST /auth/github').length).toBe(1);
    await expect.poll(async () => (await storedSession(page))?.token).toBe('tok-octo');
    expect(await stored(page, LAPSED_KEY)).toBeNull();
  });

  test('after too many tries the device solves the check, and the same try goes again with the answer', async ({ app, page, box }) => {
    const first = puzzle(4_321);
    const raised = puzzle(1_234);
    box.answer('POST /auth/email/code', askedFor(first), askedFor(raised, 'weak'), SENT);
    const atCode = puzzle(777, { door: 'code' });
    box.answer('POST /auth/email',
      askedFor(atCode),
      { status: 200, body: { token: 'tok-1', record: { ...VIEWER, name: 'Sam Rivera' }, needsName: false } });

    const start = await openSignIn(app, page, box);
    await start.getByRole('textbox', { name: 'Email address', exact: true }).fill('sam@example.com');
    await start.getByRole('button', { name: 'Send code', exact: true }).click();

    // The box asked: the panel says why, and the device works on it.
    const panel = page.getByTestId('human-check');
    await expect(panel).toContainText('One more step');
    await expect(panel).toContainText('There have been a lot of sign-in tries, so your device is solving a short puzzle');
    await expect(start.getByRole('button', { name: 'Sending code', exact: true })).toBeDisabled();

    // Solved twice: the box raised the work meanwhile and asked again.
    const codeStep = dialogTitled(page, 'Enter code');
    await expect(codeStep).toContainText('Enter the 6-digit code sent to sam@example.com');
    expect(box.callsTo('POST /auth/email/code').map((call) => call.body)).toEqual([
      { email: 'sam@example.com' },
      { email: 'sam@example.com', captcha: solved(first, 4_321) },
      { email: 'sam@example.com', captcha: solved(raised, 1_234) },
    ]);
    await expect(panel).toHaveCount(0);

    // The code door asks too. The code stays as typed and goes again with the answer.
    const code = codeStep.getByRole('textbox', { name: 'Sign-in code', exact: true });
    const release = box.hold('POST /auth/email');
    await code.fill('123456');
    await expect.poll(() => box.callsTo('POST /auth/email').length).toBe(1);
    release();
    await expect.poll(() => box.callsTo('POST /auth/email').length).toBe(2);
    await expect(dialogTitled(page, 'Your account')).toContainText('Sam Rivera');
    expect(box.callsTo('POST /auth/email').map((call) => call.body)).toEqual([
      { email: 'sam@example.com', code: '123456' },
      { email: 'sam@example.com', code: '123456', captcha: solved(atCode, 777) },
    ]);
  });

  test('a check that wants a tick waits for it, and going back ends it without a request', async ({ app, page, box }) => {
    const ticked = puzzle(2_024, { checkbox: true });
    box.answer('POST /auth/email/code', SENT, askedFor(puzzle(1, { checkbox: true })), askedFor(ticked), SENT);

    const start = await openSignIn(app, page, box);
    await start.getByRole('textbox', { name: 'Email address', exact: true }).fill('sam@example.com');
    await start.getByRole('button', { name: 'Send code', exact: true }).click();
    const codeStep = dialogTitled(page, 'Enter code');
    await expect(codeStep).toContainText('Enter the 6-digit code sent to sam@example.com');

    // Resend meets a check that wants a tick. Nothing more is sent until it comes.
    await codeStep.getByRole('button', { name: 'Resend code', exact: true }).click();
    const panel = page.getByTestId('human-check');
    const tick = panel.getByRole('checkbox', { name: "I'm a person", exact: true });
    await expect(tick).toBeVisible();
    await expect(panel).toContainText('Tick the box and your device solves a short puzzle');
    await expect(panel.getByRole('progressbar')).toHaveCount(0);
    await page.waitForTimeout(500);
    expect(box.callsTo('POST /auth/email/code')).toHaveLength(2);

    // Going back ends the wait: no request, and the form is ready again.
    await codeStep.getByRole('button', { name: 'Back to sign-in options', exact: true }).click();
    const again = dialogTitled(page, 'Sign in');
    await expect(again.getByRole('button', { name: 'Send code', exact: true })).toBeEnabled();
    await expect(panel).toHaveCount(0);
    expect(box.callsTo('POST /auth/email/code')).toHaveLength(2);

    // Sent again, asked again, ticked: solved and sent with the answer.
    await again.getByRole('button', { name: 'Send code', exact: true }).click();
    await expect(tick).toBeVisible();
    // A click, not check(): the box gives way to the progress bar at once, so
    // there is no ticked box left to see.
    await tick.click();
    await expect(codeStep).toContainText('Enter the 6-digit code sent to sam@example.com');
    expect(box.callsTo('POST /auth/email/code').map((call) => call.body).slice(2)).toEqual([
      { email: 'sam@example.com' },
      { email: 'sam@example.com', captcha: solved(ticked, 2_024) },
    ]);
  });

  test('closing Account while the check runs sends no answer, and the code typed still works after', async ({ app, page, box }) => {
    const first = puzzle(3_141, { door: 'code', checkbox: true });
    const second = puzzle(2_718, { door: 'code', checkbox: true });
    box.answer('POST /auth/email/code', SENT);
    box.answer('POST /auth/email',
      askedFor(first),
      askedFor(second),
      { status: 200, body: { token: 'tok-1', record: { ...VIEWER, name: 'Sam Rivera' }, needsName: false } });

    const start = await openSignIn(app, page, box);
    await start.getByRole('textbox', { name: 'Email address', exact: true }).fill('sam@example.com');
    await start.getByRole('button', { name: 'Send code', exact: true }).click();
    const codeStep = dialogTitled(page, 'Enter code');
    const code = codeStep.getByRole('textbox', { name: 'Sign-in code', exact: true });
    await code.fill('123456');

    // Ticked, and closed while the device solves it: the screen shows the
    // check for at least 700 ms, so Escape lands while it runs.
    const panel = page.getByTestId('human-check');
    const tick = panel.getByRole('checkbox', { name: "I'm a person", exact: true });
    await tick.click();
    await expect(panel).toHaveAttribute('data-phase', /working|done/);
    await page.keyboard.press('Escape');
    await expect(codeStep).toHaveCount(0);

    // Well past the time the check takes: the answer was never sent, and
    // nobody is signed in.
    await page.waitForTimeout(2_000);
    expect(box.callsTo('POST /auth/email')).toHaveLength(1);
    expect(await storedSession(page)).toBeNull();

    // Back again: the same code step, the same six digits, nothing in red.
    await app.sidebarButton('Account').click();
    await expect(codeStep).toBeVisible();
    await expect(code).toHaveValue('123456');
    await expect(codeStep.getByRole('alert')).toHaveCount(0);

    // Pressed now, the code goes with a new check and signs in.
    await codeStep.getByRole('button', { name: 'Sign in', exact: true }).click();
    await tick.click();
    await expect(dialogTitled(page, 'Your account')).toContainText('Sam Rivera');
    expect(box.callsTo('POST /auth/email').map((call) => call.body)).toEqual([
      { email: 'sam@example.com', code: '123456' },
      { email: 'sam@example.com', code: '123456' },
      { email: 'sam@example.com', code: '123456', captcha: solved(second, 2_718) },
    ]);
  });

  test('a box that keeps asking ends in words, and the code typed stays for the next press', async ({ app, page, box }) => {
    box.answer('POST /auth/email/code', SENT);
    box.answer('POST /auth/email',
      askedFor(puzzle(10, { door: 'code' })),
      askedFor(puzzle(20, { door: 'code' }), 'spent'),
      askedFor(puzzle(30, { door: 'code' }), 'expired'),
      askedFor(puzzle(40, { door: 'code' }), 'invalid'),
      { status: 200, body: { token: 'tok-1', record: { ...VIEWER, name: 'Sam Rivera' }, needsName: false } });

    const start = await openSignIn(app, page, box);
    await start.getByRole('textbox', { name: 'Email address', exact: true }).fill('sam@example.com');
    await start.getByRole('button', { name: 'Send code', exact: true }).click();
    const codeStep = dialogTitled(page, 'Enter code');
    const code = codeStep.getByRole('textbox', { name: 'Sign-in code', exact: true });
    await code.fill('123456');

    // One try and three answers, then the screen says so and stops.
    await expect(codeStep.getByRole('alert')).toHaveText("The check didn't go through. Try again in a moment");
    expect(box.callsTo('POST /auth/email')).toHaveLength(4);
    await expect(code).toHaveValue('123456');
    await expect(page.getByTestId('human-check')).toHaveCount(0);

    // The code was never looked at, so the box's word on how long it lasts still holds.
    await codeStep.getByRole('button', { name: 'Help with email codes', exact: true }).click();
    await expect(page.getByRole('tooltip')).toContainText('Only the latest code works. It expires after 10 minutes');

    // Nor is it a wrong code: typed again, the same six digits send themselves.
    await code.fill('12345');
    await code.fill('123456');
    await expect(dialogTitled(page, 'Your account')).toContainText('Sam Rivera');
    expect(box.callsTo('POST /auth/email')).toHaveLength(5);
    expect(box.callsTo('POST /auth/email').at(-1)?.body).toEqual({ email: 'sam@example.com', code: '123456' });
  });

  test('the sign-in card stays in the middle of the window while it opens and closes', async ({ app, page, box }) => {
    // The card's centre against the window's on every frame, from before it
    // opens until it is gone. A press made during the animation only lands on
    // the card if the card never leaves the middle.
    await page.evaluate(() => {
      const state = window as unknown as { cardFrames: Array<[number, number]>; cardDone?: boolean };
      state.cardFrames = [];
      const tick = () => {
        const card = [...document.querySelectorAll('[role="dialog"]')].find(
          (node) => node.querySelector('h2')?.textContent === 'Sign in'
        );
        if (card) {
          const rect = card.getBoundingClientRect();
          const view = document.documentElement;
          state.cardFrames.push([rect.left + rect.width / 2 - view.clientWidth / 2, rect.top + rect.height / 2 - view.clientHeight / 2]);
        }
        if (!state.cardDone) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });

    const start = await openSignIn(app, page, box);
    await expect(start.getByRole('button', { name: 'Send code', exact: true })).toBeVisible();
    await page.waitForTimeout(400);
    await page.keyboard.press('Escape');
    await expect(start).toHaveCount(0);

    const frames = await page.evaluate(() => {
      const state = window as unknown as { cardFrames: Array<[number, number]>; cardDone?: boolean };
      state.cardDone = true;
      return state.cardFrames;
    });
    expect(frames.length).toBeGreaterThan(10);
    expect(frames.filter(([x, y]) => Math.abs(x) > 1 || Math.abs(y) > 1)).toEqual([]);
  });

  test('a code typed on the keyboard signs in with no tooltip over Sign out', async ({ app, page, box }) => {
    box.answer('POST /auth/email/code', SENT);
    box.answer('POST /auth/email', { status: 200, body: { token: 'tok-1', record: { ...VIEWER, name: 'Sam Rivera' }, needsName: false } });

    const start = await openSignIn(app, page, box);
    await expect(start.getByRole('textbox', { name: 'Email address', exact: true })).toBeFocused();
    await page.keyboard.type('sam@example.com');
    await page.keyboard.press('Enter');
    const codeStep = dialogTitled(page, 'Enter code');
    await expect(codeStep.getByRole('textbox', { name: 'Sign-in code', exact: true })).toBeFocused();
    await page.keyboard.type('123456');

    // After typing, the browser treats any focus as keyboard focus, and the
    // account view has the (i) beside its description near the top. So the
    // view focuses itself, and no tooltip opens over Sign out.
    const account = dialogTitled(page, 'Your account');
    await expect(account).toContainText('Sam Rivera');
    await expect(account).toBeFocused();
    await page.waitForTimeout(300);
    await expect(page.getByRole('tooltip')).toHaveCount(0);

    // Tab goes to the search box first, which has no tooltip. The next Tab
    // reaches the (i) and shows its words, and the one after hides them.
    await page.keyboard.press('Tab');
    await expect(account.getByRole('textbox', { name: 'Search saved projects', exact: true })).toBeFocused();
    await expect(page.getByRole('tooltip')).toHaveCount(0);
    await page.keyboard.press('Tab');
    await expect(account.getByRole('button', { name: 'Where projects are saved', exact: true })).toBeFocused();
    await expect(page.getByRole('tooltip')).toContainText('Cloud projects are stored by Open Screenshot Generator');
    await page.keyboard.press('Tab');
    await expect(page.getByRole('tooltip')).toHaveCount(0);

    await account.getByRole('button', { name: 'Sign out', exact: true }).click();
    await expect(dialogTitled(page, 'Sign in')).toBeVisible();
    expect(await storedSession(page)).toBeNull();
  });

  test('the (i) buttons on the sign-in card line up with what is beside them', async ({ app, page, box }) => {
    box.answer('POST /auth/email/code', SENT);
    const middle = (rect: { y: number; height: number } | null) => (rect ? rect.y + rect.height / 2 : NaN);

    const start = await openSignIn(app, page, box);
    await expect(start.getByRole('button', { name: 'Send code', exact: true })).toBeVisible();
    // Measured once the card has finished opening.
    await page.waitForTimeout(400);

    // The (i) under the buttons: its icon ends level with their right edge.
    const storageInfo = start.getByRole('button', { name: 'What Google Drive and GitHub can save', exact: true });
    const github = await start.getByRole('button', { name: /^Continue with GitHub/ }).boundingBox();
    const icon = await storageInfo.locator('svg').boundingBox();
    expect(github).not.toBeNull();
    expect(icon).not.toBeNull();
    expect(Math.abs(icon!.x + icon!.width - (github!.x + github!.width))).toBeLessThanOrEqual(1);
    // A web build with GitHub sign-in puts it on the line of the token link.
    // Without that link it has a line of its own under the buttons.
    const tokenLink = start.getByRole('button', { name: 'Use a GitHub access token', exact: true });
    const info = await storageInfo.boundingBox();
    if (await tokenLink.isVisible()) {
      expect(Math.abs(middle(info) - middle(await tokenLink.boundingBox()))).toBeLessThanOrEqual(1);
    } else {
      expect(info!.y).toBeGreaterThanOrEqual(github!.y + github!.height);
    }

    // The (i) on the code step sits in the middle of the first line of the words.
    await start.getByRole('textbox', { name: 'Email address', exact: true }).fill('sam@example.com');
    await start.getByRole('button', { name: 'Send code', exact: true }).click();
    const codeStep = dialogTitled(page, 'Enter code');
    await expect(codeStep.getByRole('textbox', { name: 'Sign-in code', exact: true })).toBeVisible();
    await page.waitForTimeout(400);
    const firstLine = await codeStep.locator('p', { hasText: 'Enter the 6-digit code sent to' }).evaluate((words) => {
      const { top } = words.getBoundingClientRect();
      return { y: top, height: parseFloat(getComputedStyle(words).lineHeight) };
    });
    const help = await codeStep.getByRole('button', { name: 'Help with email codes', exact: true }).boundingBox();
    expect(Math.abs(middle(help) - middle(firstLine))).toBeLessThanOrEqual(1);
  });

  test('with the check working, the sign-in card fits a short window without scrolling', async ({ app, page, box }) => {
    // Enough work to keep the device busy for a second or more, so the panel is
    // measured in its tallest state, with the line that says why.
    const atSend = puzzle(3_000_000, { maxNumber: 4_000_000 });
    const atCode = puzzle(3_000_000, { door: 'code', maxNumber: 4_000_000 });
    box.answer('POST /auth/email/code', askedFor(atSend), SENT);
    box.answer('POST /auth/email',
      askedFor(atCode),
      { status: 200, body: { token: 'tok-1', record: { ...VIEWER, name: 'Sam Rivera' }, needsName: false } });

    // The app's smallest window, then a 1440 by 880 window at 125%.
    const sizes = [{ width: 1024, height: 680 }, { width: 1152, height: 704 }];
    const fits = async (title: string) => {
      for (const size of sizes) {
        await page.setViewportSize(size);
        const measured = await dialogTitled(page, title).evaluate((card) => {
          const rect = card.getBoundingClientRect();
          return {
            phase: card.querySelector('[data-testid="human-check"]')?.getAttribute('data-phase') ?? null,
            hiddenBelow: card.scrollHeight - card.clientHeight,
            top: rect.top,
            bottom: rect.bottom,
            windowHeight: document.documentElement.clientHeight,
          };
        });
        expect(measured, `${title} at ${size.width} by ${size.height}`).toMatchObject({ phase: 'working', hiddenBelow: 0 });
        expect(measured.top).toBeGreaterThanOrEqual(0);
        expect(measured.bottom).toBeLessThanOrEqual(measured.windowHeight);
      }
    };

    const start = await openSignIn(app, page, box);
    await start.getByRole('textbox', { name: 'Email address', exact: true }).fill('sam@example.com');
    await start.getByRole('button', { name: 'Send code', exact: true }).click();
    const panel = page.getByTestId('human-check');
    await expect(panel).toHaveAttribute('data-phase', 'working');
    await fits('Sign in');

    const codeStep = dialogTitled(page, 'Enter code');
    await expect(codeStep).toContainText('Enter the 6-digit code sent to sam@example.com');
    await codeStep.getByRole('textbox', { name: 'Sign-in code', exact: true }).fill('123456');
    await expect(panel).toHaveAttribute('data-phase', 'working');
    await fits('Enter code');

    await expect(dialogTitled(page, 'Your account')).toContainText('Sam Rivera');
    expect(box.callsTo('POST /auth/email').at(-1)?.body).toEqual({ email: 'sam@example.com', code: '123456', captcha: solved(atCode, 3_000_000) });
  });

  test('Cloud lists the account on screen, and a list still coming for the account before a switch is dropped', async ({ page, box }) => {
    await emptyGithub(page);
    await seedStorage(page, {
      // Still the session of the GitHub account connected before Octo Cat.
      [SESSION_KEY]: {
        token: 'tok-previous', viewer: { ...VIEWER, id: 'uprevious000000', name: 'Previous Account' },
        provider: 'github', accountId: 'previous-account',
      },
      [ACCOUNT_KEY]: GITHUB_STORAGE,
    });
    const finishSwitch = box.hold('POST /auth/github');
    box.answer('POST /auth/github', { status: 200, body: { token: 'tok-octo', record: { ...VIEWER, id: 'uoctocat0000000', name: 'Octo Cat' } } });

    // Each account's own list. The previous account's waits until Octo Cat's is on screen.
    let releasePrevious = () => {};
    const previousHeld = new Promise<void>((resolve) => {
      releasePrevious = resolve;
    });
    const listedAs: string[] = [];
    const listed = (name: string) => ({
      id: `rec${name.replace(/\W/g, '').toLowerCase().padEnd(12, '0').slice(0, 12)}`,
      projectId: `p-${name}`, name, boards: 1, docBytes: 100, assetBytes: 0, formatVersion: 1,
      docEncoding: 'none', visibility: 'private', created: '2026-12-01 10:00:00.000Z', updated: '2026-12-01 10:00:00.000Z',
    });
    await page.route('**/api/openscreengen/projects', async (route) => {
      if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
      const auth = route.request().headers()['authorization'] ?? '';
      listedAs.push(auth);
      const previous = auth === 'Bearer tok-previous';
      if (previous) await previousHeld;
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: CORS,
        body: JSON.stringify({ projects: [listed(previous ? 'Previous account project' : 'Octo Cat project')], limit: 5, page: 1, more: false }),
      });
    });

    await boot(page, box);
    await expect.poll(() => box.callsTo('POST /auth/github').length).toBe(1);
    await page.getByRole('button', { name: 'Account, Octo Cat', exact: true }).first().click();
    const account = dialogTitled(page, 'Your account');
    await account.getByRole('tab', { name: 'Cloud', exact: true }).click();
    await expect.poll(() => listedAs.includes('Bearer tok-previous')).toBe(true);

    finishSwitch();
    await expect(account.getByText('Octo Cat project', { exact: true })).toBeVisible();
    releasePrevious();
    await page.waitForTimeout(1_000);
    await expect(account.getByText('Previous account project', { exact: true })).toHaveCount(0);
    await expect(account.getByText('Octo Cat project', { exact: true })).toBeVisible();
    expect(await storedSession(page)).toMatchObject({ token: 'tok-octo' });
  });

  test('the toast says when the cloud turns a file down for size, and the save sent its size', async ({ page, box }) => {
    await seedStorage(page, { [SESSION_KEY]: emailSession('tok-sam', Date.now()) });
    // Auto save off, so the only save is the one pressed here.
    await page.addInitScript(() => localStorage.setItem('open-screenshot-generator.cloud-auto-save', '0'));
    const seen = await cloudTurnsFilesDown(page);
    const app = await projectWithPicture(page, box);

    await app.chooseFromMenu(app.saveButton, 'To the cloud');
    await expect(page.getByText('Saved, but a file did not fit', { exact: true })).toBeVisible();
    await expect(
      page.getByText('"Untitled project" is saved without that file. Your cloud storage is full. Delete a project to free some space', { exact: true })
    ).toBeVisible();
    await expect(page.getByText(/Save again to finish/)).toHaveCount(0);
    expect(seen.uploads).toBe(1);
    // The save named the picture with its size, so a box can check the whole save first.
    const manifest = seen.manifests.at(-1) ?? [];
    expect(manifest).toHaveLength(1);
    expect(manifest[0].kind).toBe('media');
    expect(Number.isInteger(manifest[0].size) && (manifest[0].size ?? 0) > 0).toBe(true);
  });

  test('auto save stops at a file the cloud turns down for size, and says why', async ({ page, box }) => {
    await seedStorage(page, { [SESSION_KEY]: emailSession('tok-sam', Date.now()) });
    const seen = await cloudTurnsFilesDown(page);
    await projectWithPicture(page, box);

    const chip = page.getByRole('button', { name: 'Cloud auto save: Auto save paused', exact: true });
    await expect(chip).toBeVisible({ timeout: 60_000 });
    await expect(chip).toHaveAttribute('title', 'A file did not fit. Your cloud storage is full. Delete a project to free some space');
    // Paused: the same file is not sent again on its own.
    const sent = seen.uploads;
    await page.waitForTimeout(4_000);
    expect(seen.uploads).toBe(sent);
  });

  test('a save running when the account changes sends its files as the account it began with', async ({ page, box }) => {
    await emptyGithub(page);
    await seedStorage(page, {
      // Still the session of the GitHub account connected before Octo Cat.
      [SESSION_KEY]: {
        token: 'tok-previous', viewer: { ...VIEWER, id: 'uprevious000000', name: 'Previous Account' },
        provider: 'github', accountId: 'previous-account',
      },
      [ACCOUNT_KEY]: GITHUB_STORAGE,
    });
    await page.addInitScript(() => localStorage.setItem('open-screenshot-generator.cloud-auto-save', '0'));
    const finishSwitch = box.hold('POST /auth/github');
    box.answer('POST /auth/github', { status: 200, body: { token: 'tok-octo', record: { ...VIEWER, id: 'uoctocat0000000', name: 'Octo Cat' } } });
    const cloud = await fakeCloud(page);
    let releaseSave = () => {};
    cloud.saveGate = new Promise<void>((resolve) => {
      releaseSave = resolve;
    });
    const app = await projectWithPicture(page, box);

    await app.chooseFromMenu(app.saveButton, 'To the cloud');
    await expect.poll(() => cloud.calls.filter((call) => call.method === 'POST' && call.path === '/projects').length).toBe(1);
    // The other account signs in while the document is still on its way.
    finishSwitch();
    await expect.poll(async () => (await storedSession(page))?.token).toBe('tok-octo');
    releaseSave();

    // It went to the account the save began with, and the toast says so.
    await expect(page.getByText('Saved to the account you started with', { exact: true })).toBeVisible();
    await expect(
      page.getByText('"Untitled project" went to the account you were signed in to when the save started', { exact: true })
    ).toBeVisible();
    await expect(page.getByText('Saved to the cloud', { exact: true })).toHaveCount(0);
    const save = cloud.calls.filter((call) => call.method === 'POST');
    expect(save.map((call) => call.path)).toEqual(['/projects', '/projects/rec0000000saved/assets']);
    expect(save.map((call) => call.auth)).toEqual(['Bearer tok-previous', 'Bearer tok-previous']);
    const link = (await localRow<{ accountId: string }>(page, 'cloudLinks', cloud.projectId)) as { accountId: string } | null;
    expect(link?.accountId).toBe('uprevious000000');
  });

  test('a save stops when the cloud cannot say whether it has a newer copy, rather than write over it', async ({ page, box }) => {
    await seedStorage(page, { [SESSION_KEY]: emailSession('tok-sam', Date.now()) });
    await page.addInitScript(() => localStorage.setItem('open-screenshot-generator.cloud-auto-save', '0'));
    const cloud = await fakeCloud(page);
    const app = await projectWithPicture(page, box);
    const projectId = await newestProjectId(page);
    expect(projectId).not.toBe('');

    // This device has no link to it, and the cloud holds a copy saved from
    // another one, on the first page of a list whose second page fails.
    cloud.list = (pageNumber) =>
      pageNumber === 1
        ? {
            status: 200,
            body: {
              projects: [{
                id: 'rec0000elsewhere', projectId, name: 'Untitled project', boards: 3, docBytes: 100, assetBytes: 0,
                formatVersion: 1, docEncoding: 'gzip', visibility: 'private',
                created: '2026-12-06 09:00:00.000Z', updated: '2026-12-06 09:00:00.000Z',
              }],
              limit: null, page: 1, more: true,
            },
          }
        : { status: 500, body: { error: 'those could not be listed' } };
    const stopped = 'The cloud could not say whether it has a newer copy of this project, so nothing was saved';
    const posts = () => cloud.calls.filter((call) => call.method === 'POST').length;

    await app.chooseFromMenu(app.saveButton, 'To the cloud');
    await expect(page.getByText('Could not save to the cloud', { exact: true })).toBeVisible();
    await expect(page.getByText(stopped, { exact: true })).toBeVisible();
    expect(cloud.calls.filter((call) => call.method === 'GET').map((call) => call.path)).toEqual(['/projects', '/projects']);
    expect(posts()).toBe(0);

    // With a link, the look-up of the copy it points at is the check. One
    // that fails stops the save the same way.
    cloud.list = (pageNumber) => ({ status: 200, body: { projects: [], limit: 5, page: pageNumber, more: false } });
    await app.chooseFromMenu(app.saveButton, 'To the cloud');
    await expect(page.getByText('Saved to the cloud', { exact: true })).toBeVisible();
    const saved = posts();
    cloud.lookup = 'fail';
    await app.chooseFromMenu(app.saveButton, 'Update the cloud copy');
    await expect(page.getByText(stopped, { exact: true })).toBeVisible();
    expect(posts()).toBe(saved);
  });

  test('a save by hand that leaves a file out shows on the auto save chip instead of Saved', async ({ page, box }) => {
    await seedStorage(page, { [SESSION_KEY]: emailSession('tok-sam', Date.now()) });
    const cloud = await fakeCloud(page);
    const app = await projectWithPicture(page, box);
    const chip = (label: string) => page.getByRole('button', { name: `Cloud auto save: ${label}`, exact: true });
    // Auto save's own push, with every file in.
    await expect(chip('Saved')).toBeVisible({ timeout: 60_000 });

    cloud.uploads = 'refuse';
    await app.chooseFromMenu(app.saveButton, 'Update the cloud copy');
    await expect(page.getByText('Saved, but a file did not fit', { exact: true })).toBeVisible();
    await expect(chip('Auto save paused')).toBeVisible();
    await expect(chip('Auto save paused')).toHaveAttribute(
      'title',
      'A file did not fit. Your cloud storage is full. Delete a project to free some space'
    );
    await expect(chip('Saved')).toHaveCount(0);
  });

  test('a share link made by a save that left a file out says the copy opens without it', async ({ page, box }) => {
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    await seedStorage(page, { [SESSION_KEY]: emailSession('tok-sam', Date.now()) });
    await page.addInitScript(() => localStorage.setItem('open-screenshot-generator.cloud-auto-save', '0'));
    const cloud = await fakeCloud(page);
    cloud.uploads = 'refuse';
    const app = await projectWithPicture(page, box);

    await app.chooseFromMenu(app.shareButton, 'Get a link to share');
    await expect(page.getByText('Link copied, with a file missing', { exact: true })).toBeVisible();
    await expect(
      page.getByText(
        'Anyone with this link can open a copy of this project. Turn it off from Your cloud projects. One file did not reach the cloud, so the copy opens without it',
        { exact: true }
      )
    ).toBeVisible();
    expect(cloud.calls.some((call) => call.method === 'PUT' && call.path.endsWith('/share'))).toBe(true);

    const shares = () => cloud.calls.filter((call) => call.method === 'PUT' && call.path.endsWith('/share')).length;
    const projectSaves = () => cloud.calls.filter((call) => call.method === 'POST' && call.path === '/projects').length;
    const missing = page.getByText('Link copied, with a file missing', { exact: true });

    // Copied again with nothing sent in between: the file is still missing, so the toast still says so.
    await page.locator('[toast-close]').first().click();
    await expect(missing).toHaveCount(0);
    const saves = projectSaves();
    await app.chooseFromMenu(app.shareButton, 'Copy the project link');
    await expect(missing).toBeVisible();
    await expect(
      page.getByText(
        'Anyone with this link can open a copy of this project. Turn it off from Your cloud projects. One file did not reach the cloud, so the copy opens without it',
        { exact: true }
      )
    ).toBeVisible();
    expect(projectSaves()).toBe(saves);
    expect(shares()).toBe(1);

    // Once a save gets the file up, a copy has nothing missing to report.
    cloud.uploads = 'ok';
    await app.chooseFromMenu(app.saveButton, 'Update the cloud copy');
    await expect(page.getByText('Saved to the cloud', { exact: true })).toBeVisible();
    await app.chooseFromMenu(app.shareButton, 'Copy the project link');
    await expect(page.getByText('Link copied', { exact: true })).toBeVisible();
    await expect(
      page.getByText('Anyone with this link can open a copy of this project. Turn it off from Your cloud projects', { exact: true })
    ).toBeVisible();
    await expect(missing).toHaveCount(0);
  });

  test('a save asks before it writes over a copy saved again after the one this device knew was deleted', async ({ page, box }) => {
    await seedStorage(page, { [SESSION_KEY]: emailSession('tok-sam', Date.now()) });
    await page.addInitScript(() => localStorage.setItem('open-screenshot-generator.cloud-auto-save', '0'));
    const cloud = await fakeCloud(page);
    const app = await projectWithPicture(page, box);
    const projectSaves = () => cloud.calls.filter((call) => call.method === 'POST' && call.path === '/projects').length;

    await app.chooseFromMenu(app.saveButton, 'To the cloud');
    await expect(page.getByText('Saved to the cloud', { exact: true })).toBeVisible();
    expect(projectSaves()).toBe(1);

    // Deleted from another device and not saved since: saving puts it back.
    cloud.lookup = 'gone';
    await app.chooseFromMenu(app.saveButton, 'Update the cloud copy');
    await expect.poll(projectSaves).toBe(2);

    // Deleted, then saved again from another device: a new copy of the same project.
    cloud.list = (pageNumber) => ({
      status: 200,
      body: {
        projects: [{ ...cloud.row(cloud.projectId), id: 'rec00000recreate', updated: '2026-12-07 11:00:00.000Z' }],
        limit: 5, page: pageNumber, more: false,
      },
    });
    await app.chooseFromMenu(app.saveButton, 'Update the cloud copy');
    const conflict = dialogTitled(page, 'There is already a copy in the cloud');
    await expect(conflict).toBeVisible();
    expect(projectSaves()).toBe(2);
    await conflict.getByRole('button', { name: 'Replace it', exact: true }).click();
    await expect.poll(projectSaves).toBe(3);
    await expect(conflict).toHaveCount(0);
  });

  test('a share link asks before its save writes over a newer copy, and Replace goes on to make the link', async ({ page, box }) => {
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    await seedStorage(page, { [SESSION_KEY]: emailSession('tok-sam', Date.now()) });
    await page.addInitScript(() => localStorage.setItem('open-screenshot-generator.cloud-auto-save', '0'));
    const cloud = await fakeCloud(page);
    const app = await projectWithPicture(page, box);
    const projectSaves = () => cloud.calls.filter((call) => call.method === 'POST' && call.path === '/projects').length;
    const shares = () => cloud.calls.filter((call) => call.method === 'PUT' && call.path.endsWith('/share')).length;

    await app.chooseFromMenu(app.saveButton, 'To the cloud');
    await expect(page.getByText('Saved to the cloud', { exact: true })).toBeVisible();

    // Another device saved the project since. The copy up there is still private.
    cloud.newer = true;
    await app.chooseFromMenu(app.shareButton, 'Get a link to share');
    const conflict = dialogTitled(page, 'There is already a copy in the cloud');
    await expect(conflict).toBeVisible();
    expect(projectSaves()).toBe(1);
    expect(shares()).toBe(0);

    await conflict.getByRole('button', { name: 'Replace it', exact: true }).click();
    await expect(page.getByText('Link copied', { exact: true })).toBeVisible();
    await expect(
      page.getByText('Anyone with this link can open a copy of this project. Turn it off from Your cloud projects', { exact: true })
    ).toBeVisible();
    expect(projectSaves()).toBe(2);
    expect(shares()).toBe(1);
    await expect(conflict).toHaveCount(0);
  });

  test('auto save that ends after a change of account does not call the new account saved', async ({ page, box }) => {
    await emptyGithub(page);
    await seedStorage(page, {
      // Still the session of the GitHub account connected before Octo Cat.
      [SESSION_KEY]: {
        token: 'tok-previous', viewer: { ...VIEWER, id: 'uprevious000000', name: 'Previous Account' },
        provider: 'github', accountId: 'previous-account',
      },
      [ACCOUNT_KEY]: GITHUB_STORAGE,
    });
    const finishSwitch = box.hold('POST /auth/github');
    box.answer('POST /auth/github', { status: 200, body: { token: 'tok-octo', record: { ...VIEWER, id: 'uoctocat0000000', name: 'Octo Cat' } } });
    const cloud = await fakeCloud(page);
    let releasePrevious = () => {};
    cloud.saveGate = new Promise<void>((resolve) => {
      releasePrevious = resolve;
    });
    await projectWithPicture(page, box);
    const chip = (label: string) => page.getByRole('button', { name: `Cloud auto save: ${label}`, exact: true });
    const savesAs = (token: string) =>
      cloud.calls.filter((call) => call.method === 'POST' && call.path === '/projects' && call.auth === `Bearer ${token}`).length;

    // Auto save's push goes out as the account signed in, and waits there.
    await expect.poll(() => savesAs('tok-previous'), { timeout: 60_000 }).toBe(1);
    finishSwitch();
    await expect.poll(async () => (await storedSession(page))?.token).toBe('tok-octo');
    // The new account's own push waits too, so a Saved on screen can only come from the old push.
    let releaseOcto = () => {};
    cloud.saveGate = new Promise<void>((resolve) => {
      releaseOcto = resolve;
    });
    releasePrevious();
    await expect
      .poll(() => cloud.calls.some((call) => call.path.endsWith('/assets') && call.auth === 'Bearer tok-previous'))
      .toBe(true);
    await page.waitForTimeout(3_000);
    await expect(chip('Saved')).toHaveCount(0);

    // The new account gets the project with a save of its own, and only that one says Saved.
    await expect.poll(() => savesAs('tok-octo'), { timeout: 60_000 }).toBe(1);
    await expect(chip('Saved')).toHaveCount(0);
    releaseOcto();
    await expect(chip('Saved')).toBeVisible({ timeout: 30_000 });
  });

  test('a share link started before a change of account makes no link', async ({ page, box }) => {
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    await emptyGithub(page);
    await seedStorage(page, {
      [SESSION_KEY]: {
        token: 'tok-previous', viewer: { ...VIEWER, id: 'uprevious000000', name: 'Previous Account' },
        provider: 'github', accountId: 'previous-account',
      },
      [ACCOUNT_KEY]: GITHUB_STORAGE,
    });
    await page.addInitScript(() => localStorage.setItem('open-screenshot-generator.cloud-auto-save', '0'));
    const finishSwitch = box.hold('POST /auth/github');
    box.answer('POST /auth/github', { status: 200, body: { token: 'tok-octo', record: { ...VIEWER, id: 'uoctocat0000000', name: 'Octo Cat' } } });
    const cloud = await fakeCloud(page);
    let releaseSave = () => {};
    cloud.saveGate = new Promise<void>((resolve) => {
      releaseSave = resolve;
    });
    const app = await projectWithPicture(page, box);

    await app.chooseFromMenu(app.shareButton, 'Get a link to share');
    await expect.poll(() => cloud.calls.filter((call) => call.method === 'POST' && call.path === '/projects').length).toBe(1);
    finishSwitch();
    await expect.poll(async () => (await storedSession(page))?.token).toBe('tok-octo');
    releaseSave();

    await expect(page.getByText('No link made', { exact: true })).toBeVisible();
    await expect(
      page.getByText('"Untitled project" went to the account you were signed in to when the save started', { exact: true })
    ).toBeVisible();
    expect(cloud.calls.filter((call) => call.method === 'PUT')).toHaveLength(0);
    await expect(page.getByText(/^Link copied/)).toHaveCount(0);
  });

  test('a save that another device beats to the cloud after the check asks, and writes nothing', async ({ page, box }) => {
    await seedStorage(page, { [SESSION_KEY]: emailSession('tok-sam', Date.now()) });
    await page.addInitScript(() => localStorage.setItem('open-screenshot-generator.cloud-auto-save', '0'));
    const cloud = await fakeCloud(page);
    const app = await projectWithPicture(page, box);

    await app.chooseFromMenu(app.saveButton, 'To the cloud');
    await expect(page.getByText('Saved to the cloud', { exact: true })).toBeVisible();
    // The first save found no copy up there, and said so.
    expect(cloud.expects).toEqual(['none']);
    await page.locator('[toast-close]').click();

    // The check finds the copy this device wrote, then another device saves
    // while this one packages the project.
    cloud.beatenBy = '2026-12-07 13:00:00.000Z';
    await app.chooseFromMenu(app.saveButton, 'Update the cloud copy');
    const conflict = dialogTitled(page, 'There is already a copy in the cloud');
    await expect(conflict).toBeVisible();
    expect(cloud.expects).toEqual(['none', '2026-12-07 10:00:00.000Z']);
    expect(cloud.written).toBe(1);

    // Replace names the copy the dialog showed, which is still the one up there.
    await conflict.getByRole('button', { name: 'Replace it', exact: true }).click();
    await expect.poll(() => cloud.written).toBe(2);
    expect(cloud.expects[2]).toBe('2026-12-07 13:00:00.000Z');
    await expect(conflict).toHaveCount(0);
    await expect(page.getByText('Saved to the cloud', { exact: true })).toBeVisible();
  });

  test('Replace writes over only the copy it showed, and asks again about one saved since', async ({ page, box }) => {
    await seedStorage(page, { [SESSION_KEY]: emailSession('tok-sam', Date.now()) });
    await page.addInitScript(() => localStorage.setItem('open-screenshot-generator.cloud-auto-save', '0'));
    const cloud = await fakeCloud(page);
    const app = await projectWithPicture(page, box);

    await app.chooseFromMenu(app.saveButton, 'To the cloud');
    await expect(page.getByText('Saved to the cloud', { exact: true })).toBeVisible();

    cloud.newer = true;
    await app.chooseFromMenu(app.saveButton, 'Update the cloud copy');
    const conflict = dialogTitled(page, 'There is already a copy in the cloud');
    await expect(conflict).toBeVisible();

    // Another device saves again while the dialog is open.
    cloud.movedTo = '2026-12-07 13:00:00.000Z';
    await conflict.getByRole('button', { name: 'Replace it', exact: true }).click();
    await expect.poll(() => cloud.expects.length).toBe(2);
    expect(cloud.expects[1]).toBe('2026-12-07 12:00:00.000Z');
    const newest = await page.evaluate(() => new Date(Date.parse('2026-12-07T13:00:00.000Z')).toLocaleString());
    await expect(conflict).toContainText(newest);
    expect(cloud.written).toBe(1);

    await conflict.getByRole('button', { name: 'Replace it', exact: true }).click();
    await expect.poll(() => cloud.written).toBe(2);
    expect(cloud.expects[2]).toBe('2026-12-07 13:00:00.000Z');
    await expect(conflict).toHaveCount(0);
  });

  test('Replace after another project was opened replaces nothing', async ({ page, box }) => {
    await seedStorage(page, { [SESSION_KEY]: emailSession('tok-sam', Date.now()) });
    await page.addInitScript(() => localStorage.setItem('open-screenshot-generator.cloud-auto-save', '0'));
    const cloud = await fakeCloud(page);
    const app = await projectWithPicture(page, box);
    const projectSaves = () => cloud.calls.filter((call) => call.method === 'POST' && call.path === '/projects');

    await app.chooseFromMenu(app.saveButton, 'To the cloud');
    await expect(page.getByText('Saved to the cloud', { exact: true })).toBeVisible();
    await page.locator('[toast-close]').click();

    // Another device saves while this save is out, and a new project is open
    // by the time the box answers.
    cloud.beatenBy = '2026-12-07 13:00:00.000Z';
    let releaseSave = () => {};
    cloud.saveGate = new Promise<void>((resolve) => {
      releaseSave = resolve;
    });
    await app.chooseFromMenu(app.saveButton, 'Update the cloud copy');
    await expect.poll(() => projectSaves().length).toBe(2);
    await page.locator('[data-project-tabs]').getByRole('button', { name: 'New tab', exact: true }).click();
    await app.startBlankProject();
    await expect(page.locator('[data-project-tabs] [role="tab"]')).toHaveCount(2);
    releaseSave();

    const conflict = dialogTitled(page, 'There is already a copy in the cloud');
    await expect(conflict).toBeVisible();
    await conflict.getByRole('button', { name: 'Replace it', exact: true }).click();
    await expect(page.getByText('Nothing replaced', { exact: true })).toBeVisible();
    await expect(conflict).toHaveCount(0);
    expect(projectSaves()).toHaveLength(2);
  });

  test('a save by hand waits for the auto save that is sending, and does not ask about it', async ({ page, box }) => {
    await seedStorage(page, { [SESSION_KEY]: emailSession('tok-sam', Date.now()) });
    const cloud = await fakeCloud(page);
    let releaseAuto = () => {};
    cloud.saveGate = new Promise<void>((resolve) => {
      releaseAuto = resolve;
    });
    const app = await projectWithPicture(page, box);
    const projectSaves = () => cloud.calls.filter((call) => call.method === 'POST' && call.path === '/projects');

    // Auto save's first push of the new project goes out and waits there.
    await expect.poll(() => projectSaves().length, { timeout: 60_000 }).toBe(1);
    const callsBefore = cloud.calls.length;
    await app.chooseFromMenu(app.saveButton, /^(To the cloud|Update the cloud copy)$/);
    // The save by hand waits its turn. Looking for a copy now would find the
    // stamp the auto save is about to move.
    await page.waitForTimeout(3_000);
    expect(cloud.calls.slice(callsBefore)).toEqual([]);

    cloud.saveGate = null;
    releaseAuto();
    await expect(page.getByText('Saved to the cloud', { exact: true })).toBeVisible();
    await expect(dialogTitled(page, 'There is already a copy in the cloud')).toHaveCount(0);
    expect(projectSaves()).toHaveLength(2);
    // Checked against the copy the auto save left.
    expect(cloud.expects).toEqual(['none', '2026-12-07 10:00:00.000Z']);
  });

  test('a save by hand that waits its turn goes to the account it was asked in', async ({ page, box }) => {
    await emptyGithub(page);
    await seedStorage(page, {
      [SESSION_KEY]: {
        token: 'tok-previous', viewer: { ...VIEWER, id: 'uprevious000000', name: 'Previous Account' },
        provider: 'github', accountId: 'previous-account',
      },
      [ACCOUNT_KEY]: GITHUB_STORAGE,
    });
    const finishSwitch = box.hold('POST /auth/github');
    box.answer('POST /auth/github', { status: 200, body: { token: 'tok-octo', record: { ...VIEWER, id: 'uoctocat0000000', name: 'Octo Cat' } } });
    const cloud = await fakeCloud(page);
    let releaseAuto = () => {};
    cloud.saveGate = new Promise<void>((resolve) => {
      releaseAuto = resolve;
    });
    const app = await projectWithPicture(page, box);
    const projectSaves = () => cloud.calls.filter((call) => call.method === 'POST' && call.path === '/projects');

    // Auto save is sending, the save by hand waits behind it, and the account
    // changes before its turn comes.
    await expect.poll(() => projectSaves().length, { timeout: 60_000 }).toBe(1);
    await app.chooseFromMenu(app.saveButton, /^(To the cloud|Update the cloud copy)$/);
    finishSwitch();
    await expect.poll(async () => (await storedSession(page))?.token).toBe('tok-octo');
    cloud.saveGate = null;
    releaseAuto();

    await expect(page.getByText('Saved to the account you started with', { exact: true })).toBeVisible();
    expect(projectSaves()[1].auth).toBe('Bearer tok-previous');
  });

  for (const choice of [
    { title: 'Replace after a change of account replaces nothing', button: 'Replace it', toast: 'Nothing replaced' },
    { title: 'Open the cloud copy after a change of account opens nothing', button: 'Open the cloud copy instead', toast: 'Nothing opened' },
  ]) {
    test(choice.title, async ({ page, box }) => {
      await emptyGithub(page);
      await seedStorage(page, {
        [SESSION_KEY]: {
          token: 'tok-previous', viewer: { ...VIEWER, id: 'uprevious000000', name: 'Previous Account' },
          provider: 'github', accountId: 'previous-account',
        },
        [ACCOUNT_KEY]: GITHUB_STORAGE,
      });
      await page.addInitScript(() => localStorage.setItem('open-screenshot-generator.cloud-auto-save', '0'));
      const finishSwitch = box.hold('POST /auth/github');
      box.answer('POST /auth/github', { status: 200, body: { token: 'tok-octo', record: { ...VIEWER, id: 'uoctocat0000000', name: 'Octo Cat' } } });
      const cloud = await fakeCloud(page);
      const app = await projectWithPicture(page, box);
      const projectSaves = () => cloud.calls.filter((call) => call.method === 'POST' && call.path === '/projects');

      await app.chooseFromMenu(app.saveButton, 'To the cloud');
      await expect(page.getByText('Saved to the cloud', { exact: true })).toBeVisible();
      cloud.newer = true;
      await app.chooseFromMenu(app.saveButton, 'Update the cloud copy');
      const conflict = dialogTitled(page, 'There is already a copy in the cloud');
      await expect(conflict).toBeVisible();

      // The account changes while the dialog is open.
      finishSwitch();
      await expect.poll(async () => (await storedSession(page))?.token).toBe('tok-octo');
      await conflict.getByRole('button', { name: choice.button, exact: true }).click();

      await expect(page.getByText(choice.toast, { exact: true })).toBeVisible();
      await expect(
        page.getByText('The account or the open project changed after this was asked. Save again to check the cloud copy', { exact: true })
      ).toBeVisible();
      await expect(conflict).toHaveCount(0);
      expect(projectSaves()).toHaveLength(1);
      expect(projectSaves()[0].auth).toBe('Bearer tok-previous');
      expect(cloud.calls.filter((call) => call.path.endsWith('/doc'))).toHaveLength(0);
    });
  }

  test('a share link that ends after a change of account is not copied', async ({ page, box }) => {
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    await emptyGithub(page);
    await seedStorage(page, {
      [SESSION_KEY]: {
        token: 'tok-previous', viewer: { ...VIEWER, id: 'uprevious000000', name: 'Previous Account' },
        provider: 'github', accountId: 'previous-account',
      },
      [ACCOUNT_KEY]: GITHUB_STORAGE,
    });
    await page.addInitScript(() => localStorage.setItem('open-screenshot-generator.cloud-auto-save', '0'));
    const finishSwitch = box.hold('POST /auth/github');
    box.answer('POST /auth/github', { status: 200, body: { token: 'tok-octo', record: { ...VIEWER, id: 'uoctocat0000000', name: 'Octo Cat' } } });
    const cloud = await fakeCloud(page);
    let releaseShare = () => {};
    cloud.shareGate = new Promise<void>((resolve) => {
      releaseShare = resolve;
    });
    const app = await projectWithPicture(page, box);
    const shares = () => cloud.calls.filter((call) => call.method === 'PUT' && call.path.endsWith('/share'));

    const marker = await markClipboard(page);
    await app.chooseFromMenu(app.shareButton, 'Get a link to share');
    await expect.poll(() => shares().length).toBe(1);
    finishSwitch();
    await expect.poll(async () => (await storedSession(page))?.token).toBe('tok-octo');
    releaseShare();

    await expect(page.getByText('Link not copied', { exact: true })).toBeVisible();
    await expect(
      page.getByText('The link is for the account you were signed in to when you asked. Switch back to that account to copy it', { exact: true })
    ).toBeVisible();
    // Made in the account the save went to.
    expect(shares()[0].auth).toBe('Bearer tok-previous');
    await expect(page.getByText(/^Link copied/)).toHaveCount(0);
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(marker);
  });

  test('a link copied again as the account changes is not copied', async ({ page, box }) => {
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    await emptyGithub(page);
    await seedStorage(page, {
      [SESSION_KEY]: {
        token: 'tok-previous', viewer: { ...VIEWER, id: 'uprevious000000', name: 'Previous Account' },
        provider: 'github', accountId: 'previous-account',
      },
      [ACCOUNT_KEY]: GITHUB_STORAGE,
    });
    await page.addInitScript(() => localStorage.setItem('open-screenshot-generator.cloud-auto-save', '0'));
    const finishSwitch = box.hold('POST /auth/github');
    box.answer('POST /auth/github', { status: 200, body: { token: 'tok-octo', record: { ...VIEWER, id: 'uoctocat0000000', name: 'Octo Cat' } } });
    const cloud = await fakeCloud(page);
    const app = await projectWithPicture(page, box);
    const shares = () => cloud.calls.filter((call) => call.method === 'PUT' && call.path.endsWith('/share'));

    // Shared while the first account is still the one signed in.
    await app.chooseFromMenu(app.shareButton, 'Get a link to share');
    await expect(page.getByText('Link copied', { exact: true })).toBeVisible();
    await page.locator('[toast-close]').first().click();
    await expect(page.getByText('Link copied', { exact: true })).toHaveCount(0);

    // Copying it again starts with a read of the stored link. The account
    // changes while that read waits.
    const marker = await markClipboard(page);
    await holdLinkReads(page);
    await app.chooseFromMenu(app.shareButton, 'Copy the project link');
    finishSwitch();
    await expect.poll(async () => (await storedSession(page))?.token).toBe('tok-octo');
    await releaseLinkReads(page);

    await expect(page.getByText('Link not copied', { exact: true })).toBeVisible();
    await expect(page.getByText(/^Link copied/)).toHaveCount(0);
    expect(shares()).toHaveLength(1);
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(marker);
  });

  test('a live session that starts as the account changes is not started, and copies no invite', async ({ page, box }) => {
    // The relay is a real server: nothing in this test may reach it, and a
    // session that is not started never asks it for a ticket.
    const relay = await blockRelay(page);
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    await emptyGithub(page);
    await seedStorage(page, {
      [SESSION_KEY]: {
        token: 'tok-previous', viewer: { ...VIEWER, id: 'uprevious000000', name: 'Previous Account' },
        provider: 'github', accountId: 'previous-account',
      },
      [ACCOUNT_KEY]: GITHUB_STORAGE,
    });
    await page.addInitScript(() => localStorage.setItem('open-screenshot-generator.cloud-auto-save', '0'));
    const finishSwitch = box.hold('POST /auth/github');
    box.answer('POST /auth/github', { status: 200, body: { token: 'tok-octo', record: { ...VIEWER, id: 'uoctocat0000000', name: 'Octo Cat' } } });
    const cloud = await fakeCloud(page);
    let releaseShare = () => {};
    cloud.shareGate = new Promise<void>((resolve) => {
      releaseShare = resolve;
    });
    const app = await projectWithPicture(page, box);
    const shares = () => cloud.calls.filter((call) => call.method === 'PUT' && call.path.endsWith('/share'));

    const marker = await markClipboard(page);
    await askForInvite(app, page);
    await expect.poll(() => shares().length).toBe(1);
    finishSwitch();
    await expect.poll(async () => (await storedSession(page))?.token).toBe('tok-octo');
    releaseShare();

    await expect(page.getByText('Session not started', { exact: true })).toBeVisible();
    await expect(
      page.getByText('You changed accounts while the session was starting. Start it again from this account', { exact: true })
    ).toBeVisible();
    expect(shares()[0].auth).toBe('Bearer tok-previous');
    await expect(page.getByText('Invite link copied', { exact: true })).toHaveCount(0);
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(marker);
    expect(relay.filter((url) => url.includes('/collab'))).toEqual([]);
  });

  test('a live session that the account changes under as it connects is closed, and copies no invite', async ({ page, box }) => {
    // The relay is a real server, so its ticket comes from here, held until the
    // account has changed, and the socket after it is closed unopened.
    const tickets: string[] = [];
    let releaseTicket = () => {};
    const ticketGate = new Promise<void>((resolve) => {
      releaseTicket = resolve;
    });
    await page.route('https://mcp.openscrgen.app/**', async (route) => {
      const request = route.request();
      if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
      if (!request.url().endsWith('/collab/ticket')) return route.abort();
      tickets.push(request.headers()['authorization'] ?? '');
      await ticketGate;
      return route.fulfill({ status: 200, contentType: 'application/json', headers: CORS, body: JSON.stringify({ ticket: 'e2e-ticket' }) });
    });
    await page.routeWebSocket(/mcp\.openscrgen\.app/, (socket) => socket.close());
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    await emptyGithub(page);
    await seedStorage(page, {
      [SESSION_KEY]: {
        token: 'tok-previous', viewer: { ...VIEWER, id: 'uprevious000000', name: 'Previous Account' },
        provider: 'github', accountId: 'previous-account',
      },
      [ACCOUNT_KEY]: GITHUB_STORAGE,
    });
    await page.addInitScript(() => localStorage.setItem('open-screenshot-generator.cloud-auto-save', '0'));
    const finishSwitch = box.hold('POST /auth/github');
    box.answer('POST /auth/github', { status: 200, body: { token: 'tok-octo', record: { ...VIEWER, id: 'uoctocat0000000', name: 'Octo Cat' } } });
    await fakeCloud(page);
    const app = await projectWithPicture(page, box);

    const marker = await markClipboard(page);
    await askForInvite(app, page);
    await expect.poll(() => tickets.length).toBe(1);
    finishSwitch();
    await expect.poll(async () => (await storedSession(page))?.token).toBe('tok-octo');
    releaseTicket();

    await expect(page.getByText('Session not started', { exact: true })).toBeVisible();
    expect(tickets[0]).toBe('Bearer tok-previous');
    await expect(page.getByText('Invite link copied', { exact: true })).toHaveCount(0);
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(marker);
  });

  test('a live session whose save ends after a change of account shares nothing', async ({ page, box }) => {
    const relay = await blockRelay(page);
    await emptyGithub(page);
    await seedStorage(page, {
      [SESSION_KEY]: {
        token: 'tok-previous', viewer: { ...VIEWER, id: 'uprevious000000', name: 'Previous Account' },
        provider: 'github', accountId: 'previous-account',
      },
      [ACCOUNT_KEY]: GITHUB_STORAGE,
    });
    await page.addInitScript(() => localStorage.setItem('open-screenshot-generator.cloud-auto-save', '0'));
    const finishSwitch = box.hold('POST /auth/github');
    box.answer('POST /auth/github', { status: 200, body: { token: 'tok-octo', record: { ...VIEWER, id: 'uoctocat0000000', name: 'Octo Cat' } } });
    const cloud = await fakeCloud(page);
    let releaseSave = () => {};
    cloud.saveGate = new Promise<void>((resolve) => {
      releaseSave = resolve;
    });
    const app = await projectWithPicture(page, box);
    const projectSaves = () => cloud.calls.filter((call) => call.method === 'POST' && call.path === '/projects');

    await askForInvite(app, page);
    await expect.poll(() => projectSaves().length).toBe(1);
    finishSwitch();
    await expect.poll(async () => (await storedSession(page))?.token).toBe('tok-octo');
    releaseSave();

    await expect(page.getByText('Session not started', { exact: true })).toBeVisible();
    expect(projectSaves()[0].auth).toBe('Bearer tok-previous');
    // The copy the save made stays private: its link is not turned on.
    expect(cloud.calls.filter((call) => call.method === 'PUT' && call.path.endsWith('/share'))).toHaveLength(0);
    await expect(page.getByText('Invite link copied', { exact: true })).toHaveCount(0);
    expect(relay.filter((url) => url.includes('/collab'))).toEqual([]);
  });

  test('a share that ends after a change of account leaves the link the new account saved alone', async ({ page, box }) => {
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    await emptyGithub(page);
    await seedStorage(page, {
      [SESSION_KEY]: {
        token: 'tok-previous', viewer: { ...VIEWER, id: 'uprevious000000', name: 'Previous Account' },
        provider: 'github', accountId: 'previous-account',
      },
      [ACCOUNT_KEY]: GITHUB_STORAGE,
    });
    await page.addInitScript(() => localStorage.setItem('open-screenshot-generator.cloud-auto-save', '0'));
    const finishSwitch = box.hold('POST /auth/github');
    box.answer('POST /auth/github', { status: 200, body: { token: 'tok-octo', record: { ...VIEWER, id: 'uoctocat0000000', name: 'Octo Cat' } } });
    const cloud = await fakeCloud(page);
    let releaseShare = () => {};
    cloud.shareGate = new Promise<void>((resolve) => {
      releaseShare = resolve;
    });
    const app = await projectWithPicture(page, box);
    const shares = () => cloud.calls.filter((call) => call.method === 'PUT' && call.path.endsWith('/share'));

    await app.chooseFromMenu(app.shareButton, 'Get a link to share');
    await expect.poll(() => shares().length).toBe(1);
    finishSwitch();
    await expect.poll(async () => (await storedSession(page))?.token).toBe('tok-octo');
    // The new account saves the project while the first account's share is
    // out. One link is kept per project, so its row takes the first one's place.
    const theirs = {
      projectId: cloud.projectId, recordId: 'rec00000000octo', accountId: 'uoctocat0000000',
      remoteUpdated: '2026-12-07 10:00:00.000Z', visibility: 'private', shareSlug: '', pendingAssets: [],
    };
    await page.evaluate(async (row) => {
      const open = indexedDB.open('ProjectDatabase');
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        open.onsuccess = () => resolve(open.result);
        open.onerror = () => reject(open.error);
      });
      try {
        const write = db.transaction('cloudLinks', 'readwrite');
        write.objectStore('cloudLinks').put({ ...row, savedAt: new Date() });
        await new Promise<void>((resolve, reject) => {
          write.oncomplete = () => resolve();
          write.onerror = () => reject(write.error);
        });
      } finally {
        db.close();
      }
    }, theirs);
    releaseShare();

    await expect(page.getByText('Link not copied', { exact: true })).toBeVisible();
    // The share was for the first account's copy, so it wrote nothing here.
    expect(await localRow(page, 'cloudLinks', cloud.projectId)).toMatchObject(theirs);

    // The new account asks for a link to its own copy and gets one made as it,
    // not the first account's link.
    await page.locator('[toast-close]').click();
    cloud.shareGate = null;
    await app.chooseFromMenu(app.shareButton, 'Get a link to share');
    await expect(page.getByText(/^Link copied/)).toBeVisible();
    expect(shares()).toHaveLength(2);
    expect(shares()[1].auth).toBe('Bearer tok-octo');
  });

  test.describe('when the server reports email sign-in is disabled', () => {
    test.use({ emailDoor: false });

    test('only Google and GitHub are offered', async ({ app, page, box }) => {
      const dialog = await openSignIn(app, page, box);
      await expect(dialog.getByRole('button', { name: 'Continue with Google', exact: true })).toBeVisible();
      await expect(dialog.getByRole('button', { name: /^Continue with GitHub/ })).toBeVisible();
      // The answer is in; give the screen a moment to act on it before
      // checking that nothing appeared.
      await page.waitForTimeout(1_000);
      await expect(dialog.getByRole('textbox', { name: 'Email address', exact: true })).toHaveCount(0);
      expect(box.callsTo('POST /auth/email/code')).toHaveLength(0);
    });
  });
});
