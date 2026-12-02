// The Social view (src/lib/social) in e2e: opening it, and a stand-in
// Bluesky answering the AT Protocol calls the connector makes. In the browser
// the calls go through the page's own fetch, so page.route answers them (with
// the CORS headers Bluesky sends); in the desktop app they go through
// tauri-plugin-http, so the Tauri stand-in's rules answer them.

import { expect, type BrowserContext, type Locator, type Page, type Route } from '@playwright/test';
import type { TauriHttpRule } from '../fixtures/tauri-runtime';

export const SOCIAL_BUTTON = 'Social: plan and post to Instagram, TikTok, YouTube, X and more';

export const HANDLE = 'pebble.bsky.social';
export const DID = 'did:plc:pebblee2e';
export const PDS = 'https://pds.e2e.example';

function base64Url(value: string): string {
  return Buffer.from(value).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** A token that runs out in the year 2100, so the connector never refreshes it. */
export const ACCESS_JWT = `${base64Url('{"alg":"none"}')}.${base64Url('{"exp":4102444800,"sub":"did:plc:pebblee2e"}')}.sig`;

/** The session Bluesky gives the account: its tokens and the server its posts live on. */
export const SESSION = {
  accessJwt: ACCESS_JWT,
  refreshJwt: `${base64Url('{"alg":"none"}')}.${base64Url('{"exp":4102444800}')}.refresh`,
  handle: HANDLE,
  did: DID,
  didDoc: { service: [{ id: '#atproto_pds', type: 'AtprotoPersonalDataServer', serviceEndpoint: PDS }] },
  active: true,
};

const PROFILE = { did: DID, handle: HANDLE, displayName: 'Pebble Notes', followersCount: 1234 };

/** cut: Bluesky takes the post and answers 200, but the connection drops partway through the answer. */
export type CreateMode = 'ok' | 'refuse' | 'lost' | 'cut';

/** The start of an answer that never arrives whole. */
const CUT_ANSWER = '{"uri":"at://did:plc:pebblee2e/app.bsky.feed.post/3lcut","ci';
/** hang: a reply (a follow-up) never gets an answer, as when the app closes while it's on its way. */
export type ReplyMode = 'ok' | 'hang';

export interface CreatedRecord {
  collection: string;
  record: {
    text?: string;
    facets?: Array<{ index: { byteStart: number; byteEnd: number }; features: Array<{ $type: string; uri?: string; tag?: string }> }>;
    reply?: { root: { uri: string; cid: string }; parent: { uri: string; cid: string } };
  };
}

export const POST_URI = `at://${DID}/app.bsky.feed.post/3lpebble`;

export interface BlueskyStandIn {
  /** The records the app asked Bluesky to create, newest last. */
  records(): Promise<CreatedRecord[]>;
  /** How createRecord answers from now on. */
  setCreate(mode: CreateMode): Promise<void>;
  /** How a reply is answered from now on; anything else follows setCreate. */
  setReplies(mode: ReplyMode): Promise<void>;
  /** The author feed Check again reads. */
  setFeed(texts: string[]): Promise<void>;
  /** Keeps Bluesky's answer to each post whose body matches `pattern` until releasePosts(), as a slow upload would. */
  holdPosts(pattern: string): Promise<void>;
  releasePosts(): Promise<void>;
}

export const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': '*',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
};

function escape(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function feedBody(texts: string[]): string {
  return JSON.stringify({
    feed: texts.map((text, index) => ({
      post: {
        uri: `${POST_URI}${index}`,
        cid: `bafyfeed${index}`,
        author: { did: DID, handle: HANDLE },
        record: { text, createdAt: new Date().toISOString() },
        likeCount: 3,
        replyCount: 1,
        repostCount: 0,
        quoteCount: 0,
      },
    })),
  });
}

const CREATE_RECORD = `^POST ${escape(PDS)}/xrpc/com\\.atproto\\.repo\\.createRecord$`;

function rules(mode: CreateMode, feed: string[], replies: ReplyMode = 'ok', held: string | null = null): TauriHttpRule[] {
  const create: TauriHttpRule =
    mode === 'ok'
      ? { match: CREATE_RECORD, body: JSON.stringify({ uri: POST_URI, cid: 'bafypost' }) }
      : mode === 'refuse'
        ? { match: CREATE_RECORD, status: 400, body: JSON.stringify({ error: 'InvalidRequest', message: 'Record/text must not be longer than 300 graphemes' }) }
        : mode === 'cut'
          ? { match: CREATE_RECORD, body: CUT_ANSWER, cutBody: true }
          : { match: CREATE_RECORD, fail: 'connection reset' };
  return [
    { match: '^POST https://bsky\\.social/xrpc/com\\.atproto\\.server\\.createSession$', body: JSON.stringify(SESSION) },
    { match: '^GET https://public\\.api\\.bsky\\.app/xrpc/app\\.bsky\\.actor\\.getProfile', body: JSON.stringify(PROFILE) },
    { match: '^GET https://public\\.api\\.bsky\\.app/xrpc/com\\.atproto\\.identity\\.resolveHandle', status: 400, body: JSON.stringify({ error: 'InvalidRequest', message: 'Unable to resolve handle' }) },
    { match: '^GET https://public\\.api\\.bsky\\.app/xrpc/app\\.bsky\\.feed\\.getAuthorFeed', body: feedBody(feed) },
    { match: '^GET https://public\\.api\\.bsky\\.app/xrpc/app\\.bsky\\.feed\\.getPosts', body: JSON.stringify({ posts: [{ uri: `${POST_URI}0`, cid: 'bafyfeed0', author: { did: DID, handle: HANDLE }, record: { text: feed[0] ?? '' } }] }) },
    // Held until the page goes away: releaseHttp is never called.
    ...(replies === 'hang' ? [{ match: CREATE_RECORD, bodyMatch: '"reply"\\s*:', hold: true, body: JSON.stringify({ uri: `${POST_URI}reply`, cid: 'bafyreply' }) }] : []),
    // Answered once the test calls releasePosts (releaseHttp).
    ...(held ? [{ match: CREATE_RECORD, bodyMatch: held, hold: true, body: JSON.stringify({ uri: POST_URI, cid: 'bafypost' }) }] : []),
    create,
  ];
}

export async function serveBluesky(page: Page, isDesktop: boolean, initial: CreateMode = 'ok'): Promise<BlueskyStandIn> {
  let mode = initial;
  let replies: ReplyMode = 'ok';
  let feed: string[] = [];
  let held: string | null = null;
  let waiting: Array<() => void> = [];
  const created: Array<{ collection: string; record: Record<string, unknown> }> = [];

  const apply = async () => {
    if (!isDesktop) return;
    await page.evaluate((next) => {
      (window as unknown as { __E2E_TAURI__: { config: { http: unknown[] } } }).__E2E_TAURI__.config.http = next;
    }, rules(mode, feed, replies, held));
  };

  if (!isDesktop) {
    const answer = async (route: Route) => {
      const request = route.request();
      if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
      const key = `${request.method()} ${request.url()}`;
      if (/createRecord$/.test(request.url())) {
        const body = JSON.parse(request.postData() ?? '{}') as { collection: string; record: Record<string, unknown> };
        created.push({ collection: body.collection, record: body.record });
        // Never answered: the request is still open when the page goes away.
        if (replies === 'hang' && body.record?.reply) return;
        if (held && new RegExp(held).test(request.postData() ?? '')) await new Promise<void>((resolve) => waiting.push(resolve));
        if (mode === 'lost') return route.abort('connectionreset');
        // The page is promised a longer body than comes, as when the connection drops partway through the answer.
        if (mode === 'cut') return route.fulfill({ status: 200, headers: { ...CORS, 'content-type': 'application/json', 'content-length': '400' }, body: CUT_ANSWER });
      }
      const rule = rules(mode, feed).find((candidate) => new RegExp(candidate.match).test(key));
      if (!rule) return route.fulfill({ status: 404, headers: { ...CORS, 'content-type': 'application/json' }, body: '{"error":"NotFound"}' });
      return route.fulfill({ status: rule.status ?? 200, headers: { ...CORS, 'content-type': 'application/json' }, body: rule.body ?? '' });
    };
    await page.route('https://bsky.social/**', answer);
    await page.route('https://public.api.bsky.app/**', answer);
    await page.route(`${PDS}/**`, answer);
  } else {
    await apply();
  }

  return {
    async records() {
      if (!isDesktop) return created as never;
      const requests = await page.evaluate(() => (window as unknown as { __E2E_TAURI__: { httpRequests: Array<{ method: string; url: string; body: string | null }> } }).__E2E_TAURI__.httpRequests);
      return requests.filter((request) => /createRecord$/.test(request.url) && request.body).map((request) => JSON.parse(request.body!)) as never;
    },
    async setCreate(next) {
      mode = next;
      await apply();
    },
    async setReplies(next) {
      replies = next;
      await apply();
    },
    async setFeed(texts) {
      feed = texts;
      await apply();
    },
    async holdPosts(pattern) {
      held = pattern;
      await apply();
    },
    async releasePosts() {
      held = null;
      if (isDesktop) {
        await page.evaluate(() => (window as unknown as { __E2E_TAURI__: { releaseHttp(): void } }).__E2E_TAURI__.releaseHttp());
        await apply();
        return;
      }
      for (const resolve of waiting) resolve();
      waiting = [];
    },
  };
}

/** The Social view, from the activity bar, with the start dialog out of the way. */
export async function openSocial(page: Page, app: { dismissStartDialog(): Promise<void> }): Promise<Locator> {
  await app.dismissStartDialog();
  await page.getByRole('navigation', { name: 'Views' }).getByRole('button', { name: SOCIAL_BUTTON, exact: true }).click();
  const view = page.getByTestId('social-view');
  // A cold dev server compiles the view's code on its first open, which can take longer than an expect's 15 seconds.
  await expect(view).toBeVisible({ timeout: 60_000 });
  await expect(view.getByTestId('social-calendar')).toBeVisible({ timeout: 60_000 });
  return view;
}

/** A section's button. Inbox and Accounts carry a count when there's news, so the name only has to start with `name`. */
export function section(view: Locator, name: string): Locator {
  return view.getByRole('navigation', { name: 'Social sections' }).getByRole('button', { name: new RegExp(`^${escape(name)}(\\s|$)`) });
}

export const NO_BLOBS = 'Playwright WebKit cannot store a Blob in IndexedDB (tests/e2e/README.md); the web project runs this';

/** Whether this browser can put a Blob in IndexedDB, as the media library does. The same probe capture.spec.ts uses. */
export function canStoreBlobsInIndexedDb(page: Page): Promise<boolean> {
  return page.evaluate(
    () =>
      new Promise<boolean>((resolve) => {
        const name = 'e2e-social-blob-probe';
        const open = indexedDB.open(name, 1);
        open.onupgradeneeded = () => open.result.createObjectStore('probe');
        open.onerror = () => resolve(false);
        open.onsuccess = () => {
          const db = open.result;
          try {
            const tx = db.transaction('probe', 'readwrite');
            tx.oncomplete = () => {
              db.close();
              indexedDB.deleteDatabase(name);
              resolve(true);
            };
            tx.onerror = () => {
              db.close();
              resolve(false);
            };
            tx.objectStore('probe').put(new Blob(['probe']), 'key');
          } catch {
            db.close();
            resolve(false);
          }
        };
      })
  );
}

/** Connects the stand-in Bluesky account through the Accounts section. */
export async function connectBluesky(page: Page, view: Locator): Promise<void> {
  await section(view, 'Accounts').click();
  await view.getByRole('button', { name: 'Connect Bluesky' }).click();
  const dialog = page.getByRole('dialog', { name: /Connect Bluesky/ });
  await dialog.getByLabel('Handle').fill(HANDLE);
  await dialog.getByLabel('App password').fill('abcd-efgh-ijkl-mnop');
  await dialog.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(dialog).toBeHidden({ timeout: 20_000 });
  await expect(view.getByTestId('social-network-bluesky')).toContainText(`@${HANDLE}`);
}

/** A small PNG, `width` by `height`, for uploads. */
export function png(width = 64, height = 64): Buffer {
  // A one-colour PNG made by hand: IHDR, one IDAT of filtered rows, IEND.
  const zlib = require('node:zlib') as typeof import('node:zlib');
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(width * 3, 0x7f)]);
  const raw = Buffer.concat(Array.from({ length: height }, () => row));
  const chunk = (type: string, data: Buffer) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body) >>> 0);
    return Buffer.concat([length, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

function crc32(data: Buffer): number {
  let crc = ~0;
  for (const byte of data) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return ~crc;
}

/** Every row of one table in the Social database, read straight from IndexedDB. */
export function socialRows<T = Record<string, unknown>>(page: Page, table: string): Promise<T[]> {
  return page.evaluate(
    (name) =>
      new Promise<unknown[]>((resolve, reject) => {
        const open = indexedDB.open('OpenScreenshotGeneratorSocial');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const read = db.transaction(name, 'readonly').objectStore(name).getAll();
          read.onsuccess = () => {
            db.close();
            resolve(read.result);
          };
          read.onerror = () => {
            db.close();
            reject(read.error);
          };
        };
      }),
    table
  ) as Promise<T[]>;
}

/**
 * Makes every delivery look `by` milliseconds older, and the ones with work
 * left due now, as if the app had been closed that long. The sender looks
 * as soon as the page loads again.
 */
export async function ageDeliveries(page: Page, by: number): Promise<void> {
  await page.evaluate(
    (by) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('OpenScreenshotGeneratorSocial');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const tx = db.transaction('deliveries', 'readwrite');
          const store = tx.objectStore('deliveries');
          const all = store.getAll();
          all.onsuccess = () => {
            for (const row of all.result as Array<{ updatedAt: number; pendingAt?: number }>) {
              store.put({ ...row, updatedAt: row.updatedAt - by, pendingAt: row.pendingAt === undefined ? undefined : Date.now() - 1000 });
            }
          };
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => {
            db.close();
            reject(tx.error);
          };
        };
      }),
    by
  );
  // The sender port's due time (SOCIAL_DUE_KEY in src/lib/social/senderPort.ts).
  await page.evaluate(() => localStorage.setItem('open-screenshot-generator.social.due', String(Date.now())));
}

/**
 * Writes rows straight into one table of the Social database, as if the app
 * had saved them long ago, and asks the sender to look as soon as the page
 * loads again.
 */
export async function putSocialRows(page: Page, table: string, rows: Array<Record<string, unknown>>): Promise<void> {
  await page.evaluate(
    ({ table, rows }) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('OpenScreenshotGeneratorSocial');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const tx = db.transaction(table, 'readwrite');
          for (const row of rows) tx.objectStore(table).put(row);
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => {
            db.close();
            reject(tx.error);
          };
        };
      }),
    { table, rows }
  );
  await page.evaluate(() => localStorage.setItem('open-screenshot-generator.social.due', String(Date.now())));
}

export interface GistStandIn {
  /** The gists of the account a token belongs to (every account's without one), with their files' contents. */
  gists(token?: string): Array<{ id: string; description: string; public: boolean; files: Record<string, { content: string }> }>;
  /** How many times a computer's sync document was written: each is a gist revision GitHub keeps. */
  documentWrites(): number;
  /** How many times a gist was read whole (GET /gists/{id}), by its description. */
  wholeReads(description: string): number;
  /** Puts a gist in the token's account as if it had been made `ago` milliseconds before. Returns its id. */
  seed(token: string, gist: { description: string; public?: boolean; files: Record<string, string>; ago?: number }): string;
  /** Holds every answer whose address matches `pattern` until release(), as a slow or stuck GitHub would. */
  hold(pattern: RegExp): void;
  release(): void;
  /** How many answers are held now. */
  heldCount(): number;
  /** Marks a gist as changed just now, as another computer's write would, so GitHub lists it first. */
  touch(id: string): void;
  /** Answers every request whose method and address match `pattern` ("PATCH https://...") with an error, until fail(null). */
  fail(pattern: RegExp | null, status?: number): void;
  /**
   * Calls off every write (PATCH) to a gist whose address matches, until callOff(null): the page's request
   * fails as one cut off at its deadline would, and GitHub keeps the first one to finish later (land()).
   */
  callOff(pattern: RegExp | null): void;
  /** Finishes the first write called off, now, over whatever came since; the ones after it never reached GitHub. */
  land(): void;
}

interface StoredGist {
  id: string;
  owner: string;
  description: string;
  public: boolean;
  created_at: string;
  updated_at: string;
  files: Record<string, { content: string; rev: number }>;
}

/**
 * A stand-in for GitHub's gist API, shared by several browser contexts (each
 * one a computer), so what one writes another reads, as the person's real
 * account would. Each token is an account of its own. Answers the calls
 * src/lib/account/providers/github.ts makes: list, read, make and change
 * gists, and each file's raw address, which names its revision.
 */
export async function serveGists(contexts: BrowserContext[]): Promise<GistStandIn> {
  const gists = new Map<string, StoredGist>();
  let next = 1;
  let documentWrites = 0;
  const wholeReads = new Map<string, number>();
  let held: RegExp | null = null;
  let waiting: Array<() => void> = [];
  let failing: { pattern: RegExp; status: number } | null = null;
  let callingOff: RegExp | null = null;
  let calledOff: Array<{ id: string; files: Record<string, { content: string } | null> }> = [];
  // As GitHub's, a raw address names the file's revision, and serves that revision's text for good.
  let revision = 0;
  const contents = new Map<string, string>();
  const stored = (id: string, name: string, content: string) => {
    revision += 1;
    contents.set(`${id}/${revision}/${name}`, content);
    return { content, rev: revision };
  };
  const make = (owner: string, description: string, files: Record<string, string>, options: { public?: boolean; ago?: number } = {}) => {
    const id = `gist${next++}`;
    const at = new Date(Date.now() - (options.ago ?? 0)).toISOString();
    const gist: StoredGist = { id, owner, description, public: options.public ?? false, created_at: at, updated_at: at, files: Object.fromEntries(Object.entries(files).map(([name, content]) => [name, stored(id, name, content)])) };
    gists.set(id, gist);
    return gist;
  };
  const patch = (gist: StoredGist, files: Record<string, { content: string } | null>) => {
    if (Object.keys(files).some((name) => /^device-.+\.json$/.test(name))) documentWrites += 1;
    for (const [name, file] of Object.entries(files)) {
      if (file === null) delete gist.files[name];
      else gist.files[name] = stored(gist.id, name, file.content);
    }
    gist.updated_at = new Date().toISOString();
  };
  const headers = { 'content-type': 'application/json', 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET, POST, PATCH, DELETE, OPTIONS' };
  const view = (gist: StoredGist, withContent: boolean) => ({
    id: gist.id,
    description: gist.description,
    public: gist.public,
    created_at: gist.created_at,
    updated_at: gist.updated_at,
    files: Object.fromEntries(Object.entries(gist.files).map(([name, file]) => [name, { filename: name, size: file.content.length, truncated: false, raw_url: `https://gist.githubusercontent.com/e2e/${gist.id}/raw/${file.rev}/${encodeURIComponent(name)}`, ...(withContent ? { content: file.content } : {}) }])),
  });
  const answer = async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    const method = request.method();
    const json = (status: number, body: unknown) => route.fulfill({ status, headers, body: JSON.stringify(body) });
    if (method === 'OPTIONS') return route.fulfill({ status: 204, headers });
    if (held && held.test(request.url())) await new Promise<void>((resolve) => waiting.push(resolve));
    if (failing && failing.pattern.test(`${method} ${request.url()}`)) return json(failing.status, { message: 'Server Error' });
    if (url.hostname === 'gist.githubusercontent.com') {
      const [, , id, , rev, name] = url.pathname.split('/');
      const content = contents.get(`${id}/${rev}/${decodeURIComponent(name ?? '')}`);
      return content !== undefined ? route.fulfill({ status: 200, headers: { ...headers, 'content-type': 'text/plain' }, body: content }) : json(404, { message: 'Not Found' });
    }
    const owner = (request.headers()['authorization'] ?? '').replace(/^Bearer\s+/i, '');
    if (!owner) return json(401, { message: 'Requires authentication' });
    // GitHub lists the most recently updated first.
    if (url.pathname === '/gists' && method === 'GET') return json(200, (url.searchParams.get('page') ?? '1') === '1' ? [...gists.values()].filter((gist) => gist.owner === owner).sort((a, b) => b.updated_at.localeCompare(a.updated_at)).map((gist) => view(gist, false)) : []);
    if (url.pathname === '/gists' && method === 'POST') {
      const body = JSON.parse(request.postData() ?? '{}') as { description?: string; public?: boolean; files?: Record<string, { content: string }> };
      const gist = make(owner, body.description ?? '', Object.fromEntries(Object.entries(body.files ?? {}).map(([name, file]) => [name, file.content])), { public: body.public ?? false });
      return json(201, view(gist, true));
    }
    const match = /^\/gists\/([^/]+)$/.exec(url.pathname);
    const gist = match ? gists.get(match[1]) : undefined;
    if (match && (!gist || gist.owner !== owner)) return json(404, { message: 'Not Found' });
    if (gist && method === 'GET') {
      wholeReads.set(gist.description, (wholeReads.get(gist.description) ?? 0) + 1);
      return json(200, view(gist, true));
    }
    if (gist && method === 'PATCH') {
      const body = JSON.parse(request.postData() ?? '{}') as { files?: Record<string, { content: string } | null> };
      if (callingOff && callingOff.test(request.url())) {
        calledOff.push({ id: gist.id, files: body.files ?? {} });
        return route.abort('timedout');
      }
      patch(gist, body.files ?? {});
      return json(200, view(gist, true));
    }
    return json(404, { message: 'Not Found' });
  };
  for (const context of contexts) {
    await context.route('https://api.github.com/**', answer);
    await context.route('https://gist.githubusercontent.com/**', answer);
  }
  return {
    gists: (token) =>
      [...gists.values()]
        .filter((gist) => token === undefined || gist.owner === token)
        .map((gist) => ({ id: gist.id, description: gist.description, public: gist.public, files: Object.fromEntries(Object.entries(gist.files).map(([name, file]) => [name, { content: file.content }])) })),
    documentWrites: () => documentWrites,
    wholeReads: (description) => [...wholeReads].filter(([text]) => text === description).reduce((sum, [, count]) => sum + count, 0),
    seed: (token, gist) => make(token, gist.description, gist.files, { public: gist.public, ago: gist.ago }).id,
    hold(pattern) {
      held = pattern;
    },
    release() {
      held = null;
      for (const resolve of waiting) resolve();
      waiting = [];
    },
    heldCount: () => waiting.length,
    touch(id) {
      const gist = gists.get(id);
      if (gist) gist.updated_at = new Date().toISOString();
    },
    fail(pattern, status = 500) {
      failing = pattern ? { pattern, status } : null;
    },
    callOff(pattern) {
      callingOff = pattern;
    },
    land() {
      const [first] = calledOff;
      calledOff = [];
      const gist = first && gists.get(first.id);
      if (gist) patch(gist, first.files);
    },
  };
}

export interface DriveFile {
  id: string;
  name: string;
  parents: string[];
  trashed: boolean;
  mimeType: string;
  appProperties?: Record<string, string>;
  body: Buffer;
  version: number;
  createdTime: string;
}

/**
 * A stand-in for Google Drive's files API, shared by several browser
 * contexts, as one person's Drive. Answers what src/lib/account/providers/
 * googleDrive.ts asks: files by query (parent, folder type, an app property,
 * a name), folders made, multipart uploads and replacements, downloads, and
 * files moved to the trash.
 */
export async function serveDrive(contexts: BrowserContext[]): Promise<{ files(): DriveFile[] }> {
  const files = new Map<string, DriveFile>();
  let next = 1;
  const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET, POST, PATCH, DELETE, OPTIONS' };
  const view = (file: DriveFile) => ({ id: file.id, name: file.name, mimeType: file.mimeType, size: String(file.body.length), appProperties: file.appProperties, version: String(file.version), createdTime: file.createdTime });
  const matches = (file: DriveFile, query: string) => {
    if (/trashed = false/.test(query) && file.trashed) return false;
    const parent = /'([^']+)' in parents/.exec(query)?.[1];
    if (parent && !file.parents.includes(parent)) return false;
    const mime = /mimeType = '([^']+)'/.exec(query)?.[1];
    if (mime && file.mimeType !== mime) return false;
    const property = /appProperties has \{ key='([^']+)' and value='([^']*)' \}/.exec(query);
    if (property && file.appProperties?.[property[1]] !== property[2]) return false;
    const name = /name = '([^']*)'/.exec(query)?.[1];
    return name === undefined || file.name === name;
  };
  const multipart = (route: Route) => {
    const request = route.request();
    const boundary = /boundary=([^;]+)/.exec(request.headers()['content-type'] ?? '')?.[1] ?? '';
    const buffer = request.postDataBuffer() ?? Buffer.alloc(0);
    const marker = Buffer.from(`--${boundary}`);
    const parts: Buffer[] = [];
    let start = buffer.indexOf(marker);
    while (start !== -1) {
      const end = buffer.indexOf(marker, start + marker.length);
      if (end === -1) break;
      parts.push(buffer.subarray(start + marker.length + 2, end - 2));
      start = end;
    }
    const [meta, media] = parts.map((part) => {
      const split = part.indexOf('\r\n\r\n');
      return { head: part.subarray(0, split).toString(), body: part.subarray(split + 4) };
    });
    return { metadata: JSON.parse(meta.body.toString()) as { name?: string; parents?: string[]; appProperties?: Record<string, string> }, body: Buffer.from(media.body), mimeType: /Content-Type: ([^\r\n]+)/i.exec(media.head)?.[1] ?? 'application/octet-stream' };
  };
  const answer = async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    const method = request.method();
    const json = (status: number, body: unknown) => route.fulfill({ status, headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify(body) });
    if (method === 'OPTIONS') return route.fulfill({ status: 204, headers });
    if (url.pathname === '/drive/v3/files' && method === 'GET') return json(200, { files: [...files.values()].filter((file) => matches(file, url.searchParams.get('q') ?? '')).map(view) });
    if (url.pathname === '/drive/v3/files' && method === 'POST') {
      const body = JSON.parse(request.postData() ?? '{}') as { name: string; mimeType?: string; parents?: string[]; appProperties?: Record<string, string> };
      const file: DriveFile = { id: `drive${next++}`, name: body.name, parents: body.parents ?? ['root'], trashed: false, mimeType: body.mimeType ?? 'application/octet-stream', appProperties: body.appProperties, body: Buffer.alloc(0), version: 1, createdTime: new Date().toISOString() };
      files.set(file.id, file);
      return json(200, view(file));
    }
    if (url.pathname === '/upload/drive/v3/files' && method === 'POST') {
      const { metadata, body, mimeType } = multipart(route);
      const file: DriveFile = { id: `drive${next++}`, name: metadata.name ?? 'Untitled', parents: metadata.parents ?? ['root'], trashed: false, mimeType, appProperties: metadata.appProperties, body, version: 1, createdTime: new Date().toISOString() };
      files.set(file.id, file);
      return json(200, view(file));
    }
    const replaced = /^\/upload\/drive\/v3\/files\/([^/]+)$/.exec(url.pathname);
    if (replaced && method === 'PATCH') {
      const file = files.get(replaced[1]);
      if (!file) return json(404, { error: { code: 404, message: 'File not found' } });
      const { metadata, body, mimeType } = multipart(route);
      Object.assign(file, { body, mimeType, version: file.version + 1 }, metadata.name ? { name: metadata.name } : {});
      return json(200, view(file));
    }
    const one = /^\/drive\/v3\/files\/([^/]+)$/.exec(url.pathname);
    const file = one ? files.get(one[1]) : undefined;
    if (one && !file) return json(404, { error: { code: 404, message: 'File not found' } });
    if (file && method === 'GET' && url.searchParams.get('alt') === 'media') return route.fulfill({ status: 200, headers: { ...headers, 'content-type': file.mimeType }, body: file.body });
    if (file && method === 'GET') return json(200, view(file));
    if (file && method === 'PATCH') {
      const body = JSON.parse(request.postData() ?? '{}') as { trashed?: boolean; name?: string };
      if (body.trashed !== undefined) file.trashed = body.trashed;
      if (body.name) file.name = body.name;
      file.version += 1;
      return json(200, view(file));
    }
    return json(404, { error: { code: 404, message: 'Not found' } });
  };
  for (const context of contexts) await context.route('https://www.googleapis.com/**', answer);
  return { files: () => [...files.values()] };
}

interface SyncStatusLite {
  state?: string;
  at?: number;
  place?: string;
  message?: string;
}

function syncStatus(page: Page): Promise<SyncStatusLite> {
  return page.evaluate(() => JSON.parse(localStorage.getItem('open-screenshot-generator.social.sync.status') ?? '{}') as SyncStatusLite);
}

/**
 * Settings > Sync now, once no sync is under way, and waits until the one it
 * started has finished. Returns its status.
 */
export async function syncNow(page: Page, view: Locator): Promise<SyncStatusLite> {
  await section(view, 'Settings').click();
  const button = view.getByTestId('social-sync').getByRole('button', { name: 'Sync now' });
  await expect(button).toBeEnabled({ timeout: 30_000 });
  const before = (await syncStatus(page)).at ?? 0;
  await button.click();
  // The status as that sync left it: a sync in the background (15 seconds after a change) can start right after.
  let finished: SyncStatusLite = {};
  await expect.poll(async () => {
    finished = await syncStatus(page);
    return (finished.at ?? 0) > before && finished.state !== 'syncing';
  }, { timeout: 30_000 }).toBe(true);
  return finished;
}

/**
 * Makes the sender look now, without a reload: the due time is now, and the
 * port hears it (SOCIAL_PORT_EVENT; a change in the same window fires no
 * storage event).
 */
export async function wakeSender(page: Page): Promise<void> {
  await page.evaluate(() => {
    localStorage.setItem('open-screenshot-generator.social.due', String(Date.now()));
    window.dispatchEvent(new Event('osg-social-port'));
  });
}

/** Deletes rows from one table of the Social database, as Delete does for a post, behind the view's back. */
export async function deleteSocialRows(page: Page, table: string, ids: string[]): Promise<void> {
  await page.evaluate(
    ({ table, ids }) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('OpenScreenshotGeneratorSocial');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const tx = db.transaction(table, 'readwrite');
          for (const id of ids) tx.objectStore(table).delete(id);
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => {
            db.close();
            reject(tx.error);
          };
        };
      }),
    { table, ids }
  );
}

/**
 * A real MP4 made in the page with WebCodecs and mp4-muxer, as phones and
 * screen recorders write them: H.264 video, 640 by 360, the left half red
 * and the right half blue, and a 440 Hz tone as AAC sound. Only browsers
 * that encode H.264 and AAC can make it (Chromium on a secure origin).
 */
export async function mp4Clip(page: Page, seconds = 3): Promise<Buffer> {
  await page.addScriptTag({ path: 'node_modules/mp4-muxer/build/mp4-muxer.js' });
  const base64 = await page.evaluate(async (length) => {
    const { Muxer, ArrayBufferTarget } = (window as unknown as { Mp4Muxer: typeof import('mp4-muxer') }).Mp4Muxer;
    const width = 640;
    const height = 360;
    const fps = 30;
    const rate = 48_000;
    const target = new ArrayBufferTarget();
    const muxer = new Muxer({ target, fastStart: 'in-memory', video: { codec: 'avc', width, height, frameRate: fps }, audio: { codec: 'aac', numberOfChannels: 2, sampleRate: rate } });
    let failure: unknown = null;
    const video = new VideoEncoder({ output: (chunk, meta) => muxer.addVideoChunk(chunk, meta), error: (error) => (failure = error) });
    video.configure({ codec: 'avc1.42E028', width, height, bitrate: 2_000_000, framerate: fps, avc: { format: 'avc' } });
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext('2d')!;
    for (let index = 0; index < length * fps; index += 1) {
      context.fillStyle = 'rgb(220, 30, 30)';
      context.fillRect(0, 0, width / 2, height);
      context.fillStyle = 'rgb(30, 60, 220)';
      context.fillRect(width / 2, 0, width / 2, height);
      // A square that moves along the bottom, so no two frames are the same.
      context.fillStyle = 'white';
      context.fillRect((index * 7) % (width - 20), height - 24, 20, 20);
      const frame = new VideoFrame(canvas, { timestamp: Math.round((index * 1e6) / fps), duration: Math.round(1e6 / fps) });
      video.encode(frame, { keyFrame: index % fps === 0 });
      frame.close();
    }
    await video.flush();
    const audio = new AudioEncoder({ output: (chunk, meta) => muxer.addAudioChunk(chunk, meta), error: (error) => (failure = error) });
    audio.configure({ codec: 'mp4a.40.2', sampleRate: rate, numberOfChannels: 2, bitrate: 128_000 });
    const total = length * rate;
    for (let start = 0; start < total; start += 1024) {
      const count = Math.min(1024, total - start);
      const samples = new Float32Array(count * 2);
      for (let i = 0; i < count; i += 1) samples[i] = samples[count + i] = 0.4 * Math.sin((2 * Math.PI * 440 * (start + i)) / rate);
      const data = new AudioData({ format: 'f32-planar', sampleRate: rate, numberOfFrames: count, numberOfChannels: 2, timestamp: Math.round((start / rate) * 1e6), data: samples });
      audio.encode(data);
      data.close();
    }
    await audio.flush();
    if (failure) throw failure;
    muxer.finalize();
    const bytes = new Uint8Array(target.buffer);
    let binary = '';
    for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(binary);
  }, seconds);
  return Buffer.from(base64, 'base64');
}

export interface VideoFacts {
  /** The MP4's track kinds, as its hdlr boxes name them: vide, soun. */
  tracks: string[];
  width: number;
  height: number;
  seconds: number;
  /** How loud the sound is (root mean square), 0 with none. */
  loudness: number;
  /** [red, green, blue] at each point asked for, half a second in. */
  colours: number[][];
}

/** What a video in the Social media library holds, read from its bytes as stored. */
export function videoFacts(page: Page, id: string, points: Array<[number, number]>): Promise<VideoFacts> {
  return page.evaluate(
    async ({ id, points }) => {
      const blob = await new Promise<Blob>((resolve, reject) => {
        const open = indexedDB.open('OpenScreenshotGeneratorSocial');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const read = db.transaction('blobs', 'readonly').objectStore('blobs').get(id);
          read.onsuccess = () => {
            db.close();
            resolve((read.result as { blob: Blob }).blob);
          };
          read.onerror = () => {
            db.close();
            reject(read.error);
          };
        };
      });
      const bytes = new Uint8Array(await blob.arrayBuffer());
      // The track kinds are in the moov box's hdlr boxes: after the box type, version and flags (zero),
      // a field that is zero or QuickTime's "mhlr" (mp4-muxer writes that), then the kind. The media
      // data comes after the moov and can hold the same letters by chance.
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const name = (at: number) => String.fromCharCode(...bytes.subarray(at, at + 4));
      let moov: [number, number] | null = null;
      for (let at = 0; at + 8 <= bytes.length; ) {
        const size = view.getUint32(at);
        if (size < 8) break;
        if (name(at + 4) === 'moov') moov = [at, at + size];
        at += size;
      }
      const tracks: string[] = [];
      if (moov) {
        for (let i = moov[0]; i + 16 < moov[1]; i += 1) {
          if (name(i) === 'hdlr' && view.getUint32(i + 4) === 0 && (view.getUint32(i + 8) === 0 || name(i + 8) === 'mhlr')) tracks.push(name(i + 12));
        }
      }
      let loudness = 0;
      try {
        const sound = await new OfflineAudioContext(2, 48_000, 48_000).decodeAudioData(bytes.slice().buffer);
        const channel = sound.getChannelData(0);
        let sum = 0;
        for (const value of channel) sum += value * value;
        loudness = Math.sqrt(sum / Math.max(1, channel.length));
      } catch {
        // No sound to decode.
      }
      const url = URL.createObjectURL(blob);
      const video = document.createElement('video');
      video.muted = true;
      video.src = url;
      await new Promise<void>((resolve, reject) => {
        video.onloadeddata = () => resolve();
        video.onerror = () => reject(new Error('The video would not open'));
      });
      await new Promise<void>((resolve) => {
        video.onseeked = () => resolve();
        video.currentTime = 0.5;
      });
      const canvas = document.createElement('canvas');
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      const context = canvas.getContext('2d')!;
      context.drawImage(video, 0, 0);
      const colours = points.map(([x, y]) => Array.from(context.getImageData(x, y, 1, 1).data.slice(0, 3)));
      URL.revokeObjectURL(url);
      return { tracks, width: video.videoWidth, height: video.videoHeight, seconds: video.duration, loudness, colours };
    },
    { id, points }
  );
}
