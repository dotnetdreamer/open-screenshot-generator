// Listing the account's cloud projects (src/lib/cloud/api.ts listProjects):
// the box answers 200 a page and says `more` while another page follows
// (infra/vps/pb-hooks/060_projects.pb.js), since a plan with no project limit
// can keep more than one page. Every page goes out as the account the listing
// began with, and a 401 signs out only the session it was refused with, so a
// switch of accounts half way neither mixes two lists nor signs out the new
// account. A save and an open hand one session to every request they make, so
// they too stay with one account. The box is a fake fetch.
import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';

// Read when the module loads, so it is set before the imports below.
process.env.NEXT_PUBLIC_DISCOVER_URL = 'https://box.test/';

const session = await import('@/lib/discover/session');
const { cloudApi } = await import('@/lib/cloud/api');
const { CloudRequestError, cloudSentence } = await import('@/lib/cloud/types');

let calls: string[] = [];
/** The Authorization header each call carried, in the same order. */
let auths: (string | null)[] = [];
let answer: (url: string) => Response = () => json(500, {});
const realFetch = globalThis.fetch;

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function project(n: number) {
  return { id: `rec${String(n).padStart(12, '0')}`, projectId: `p-${n}`, name: `Project ${n}`, boards: 1 };
}

const viewer = { id: 'u1234567890abcd', handle: 'maker1234', name: 'Sam', followers: 0 };
const other = { id: 'u0987654321dcba', handle: 'alex5678', name: 'Alex', followers: 0 };

/** Another account signs in, as a change of the storage account behind the session does. */
function switchAccounts(): void {
  session.setDiscoverSession({ token: 'tok-2', viewer: other, provider: 'email', accountId: other.id, email: 'alex@example.com' });
}

beforeEach(async () => {
  calls = [];
  auths = [];
  session.signOutOfDiscover();
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push(url);
    auths.push(((init?.headers ?? {}) as Record<string, string>).Authorization ?? null);
    return answer(url);
  }) as typeof fetch;
  // A signed-in session, as a code sign-in leaves one.
  answer = () => json(200, { token: 'tok-1', record: viewer, needsName: false });
  await session.signInWithEmailCode('sam@example.com', '123456');
  calls = [];
  auths = [];
});

afterEach(() => {
  globalThis.fetch = realFetch;
  session.signOutOfDiscover();
});

test('every page is read while the box says more, and the first page asks for no page', async () => {
  const all = Array.from({ length: 450 }, (_, i) => project(i));
  answer = (url) => {
    const page = Number(new URL(url).searchParams.get('page') || '1');
    const rows = all.slice((page - 1) * 200, page * 200);
    return json(200, { projects: rows, limit: null, page, more: page * 200 < all.length });
  };
  const listed = await cloudApi.listProjects();
  assert.equal(listed.projects.length, 450);
  assert.deepEqual(
    listed.projects.map((item) => item.id),
    all.map((item) => item.id)
  );
  assert.deepEqual(calls, [
    'https://box.test/api/openscreengen/projects',
    'https://box.test/api/openscreengen/projects?page=2',
    'https://box.test/api/openscreengen/projects?page=3',
  ]);
});

test('a box from before paging sends no more, and its one page is the list', async () => {
  answer = () => json(200, { projects: [project(1), project(2)], limit: 5 });
  const listed = await cloudApi.listProjects();
  assert.equal(listed.projects.length, 2);
  assert.equal(listed.limit, 5);
  assert.equal(calls.length, 1);
});

test('a project that moved between pages is listed once', async () => {
  // Saved from another device between the two reads: it shows on both pages.
  answer = (url) =>
    new URL(url).searchParams.get('page') === '2'
      ? json(200, { projects: [project(3), project(4)], limit: null, more: false })
      : json(200, { projects: [project(1), project(2), project(3)], limit: null, more: true });
  const listed = await cloudApi.listProjects();
  assert.deepEqual(
    listed.projects.map((item) => item.projectId),
    ['p-1', 'p-2', 'p-3', 'p-4']
  );
});

test('a box that never stops saying more is read to the cap and no further', async () => {
  answer = (url) => {
    const page = Number(new URL(url).searchParams.get('page') || '1');
    return json(200, { projects: [project(page)], limit: null, more: true });
  };
  const listed = await cloudApi.listProjects();
  assert.equal(calls.length, 50);
  assert.equal(listed.projects.length, 50);
});

test('a page that fails fails the listing, so a part list never looks whole', async () => {
  answer = (url) =>
    new URL(url).searchParams.get('page') === '2'
      ? json(500, { error: 'those could not be listed' })
      : json(200, { projects: [project(1)], limit: null, more: true });
  await assert.rejects(cloudApi.listProjects(), /could not be listed/);
});

test('every page goes out as the account the listing began with, when another signs in half way', async () => {
  answer = (url) => {
    const page = Number(new URL(url).searchParams.get('page') || '1');
    if (page === 1) switchAccounts();
    return json(200, { projects: [project(page)], limit: null, more: page < 3 });
  };
  const listed = await cloudApi.listProjects();
  assert.deepEqual(auths, ['Bearer tok-1', 'Bearer tok-1', 'Bearer tok-1']);
  assert.equal(listed.accountId, viewer.id);
  assert.equal(listed.projects.length, 3);
  assert.equal(session.getDiscoverSession()?.token, 'tok-2');
});

test('a list says whose it is', async () => {
  answer = () => json(200, { projects: [project(1)], limit: 5, more: false });
  assert.equal((await cloudApi.listProjects()).accountId, viewer.id);
  session.signOutOfDiscover();
  assert.deepEqual(await cloudApi.listProjects(), { projects: [], limit: 0, accountId: null });
});

test('a 401 for the account before a switch leaves the new account signed in', async () => {
  answer = () => {
    switchAccounts();
    return json(401, { error: 'bad token' });
  };
  await assert.rejects(cloudApi.listProjects(), { name: 'CloudSignInRequiredError' });
  assert.equal(session.getDiscoverSession()?.token, 'tok-2');
});

test('a 401 for the account still signed in signs it out', async () => {
  answer = () => json(401, { error: 'bad token' });
  await assert.rejects(cloudApi.getProject('rec000000000001'), { name: 'CloudSignInRequiredError' });
  assert.equal(session.getDiscoverSession(), null);
});

test('a file read refused for the account before a switch leaves the new account signed in', async () => {
  answer = () => {
    switchAccounts();
    return json(401, { error: 'bad token' });
  };
  await assert.rejects(cloudApi.fetchAsset('rec000000000001', 'asset-1'), { name: 'CloudSignInRequiredError' });
  assert.equal(session.getDiscoverSession()?.token, 'tok-2');
});

test('the community client also signs out only the account it was refused for', async () => {
  const { discoverApi } = await import('@/lib/discover/api');
  answer = () => {
    switchAccounts();
    return json(401, { error: 'bad token' });
  };
  await assert.rejects(discoverApi.setLike('post00000000001', true));
  assert.equal(auths.at(-1), 'Bearer tok-1');
  assert.equal(session.getDiscoverSession()?.token, 'tok-2');

  answer = () => json(401, { error: 'bad token' });
  await assert.rejects(discoverApi.setLike('post00000000001', true));
  assert.equal(session.getDiscoverSession(), null);
});

test('a save, its files and an open go out as the session handed to them, after a switch too', async () => {
  const pinned = cloudApi.session();
  switchAccounts();
  answer = (url) => {
    if (url.endsWith('/assets')) return json(200, { updated: '2026-12-07 10:00:01.000Z' });
    if (url.endsWith('/doc') || url.includes('/assets/')) return new Response('{}', { status: 200 });
    return json(200, { project: project(1), missing: [] });
  };
  await cloudApi.saveProject(
    { projectId: 'p-1', name: 'One', boards: 1, formatVersion: 1, doc: new Blob(['{}']), docEncoding: 'none', manifestAssets: [] },
    pinned
  );
  await cloudApi.uploadAsset('rec000000000001', { assetId: 'a1', kind: 'media', blob: new Blob(['x']), meta: {} }, pinned);
  await cloudApi.getProject('rec000000000001', pinned);
  await cloudApi.fetchDoc('rec000000000001', pinned);
  await cloudApi.fetchAsset('rec000000000001', 'a1', pinned);
  await cloudApi.listProjects(pinned);
  assert.deepEqual(auths, Array(6).fill('Bearer tok-1'));

  // Handed none, each goes out as whoever is signed in when it is sent.
  auths = [];
  await cloudApi.getProject('rec000000000001');
  await cloudApi.uploadAsset('rec000000000001', { assetId: 'a1', kind: 'media', blob: new Blob(['x']), meta: {} });
  assert.deepEqual(auths, ['Bearer tok-2', 'Bearer tok-2']);
});

test('a link turned on for a save goes out as the account that save went to, after a switch too', async () => {
  const { setCloudProjectShared } = await import('@/lib/cloud');
  const pinned = cloudApi.session();
  switchAccounts();
  answer = () => json(200, { visibility: 'link', shareSlug: 'slug12345678', updated: '2026-12-07 10:00:00.000Z' });
  const shared = await setCloudProjectShared('rec000000000001', null, true, pinned);
  assert.equal(shared.shareSlug, 'slug12345678');
  assert.deepEqual(auths, ['Bearer tok-1']);
  assert.match(calls[0], /\/projects\/rec000000000001\/share$/);

  // Handed none, it goes out as whoever is signed in when it is sent.
  auths = [];
  await setCloudProjectShared('rec000000000001', null, false);
  assert.deepEqual(auths, ['Bearer tok-2']);
});

test('a write handed no session asks for a sign-in and sends nothing', async () => {
  await assert.rejects(
    cloudApi.uploadAsset('rec000000000001', { assetId: 'a1', kind: 'media', blob: new Blob(['x']), meta: {} }, null),
    { name: 'CloudSignInRequiredError' }
  );
  assert.equal(calls.length, 0);
});

test('a refusal for size that comes without words from the box still says what it was', async () => {
  // As a proxy in front of the box answers a body over its own limit.
  answer = () => new Response('<html><body>413 Request Entity Too Large</body></html>', { status: 413, headers: { 'Content-Type': 'text/html' } });
  await assert.rejects(
    cloudApi.uploadAsset('rec000000000001', { assetId: 'a1', kind: 'media', blob: new Blob(['x']), meta: {} }),
    (error: unknown) =>
      error instanceof CloudRequestError && error.status === 413 && error.message === 'that is too large for cloud storage'
  );
  answer = () => new Response('<html>Bad gateway</html>', { status: 502, headers: { 'Content-Type': 'text/html' } });
  await assert.rejects(cloudApi.getProject('rec000000000001'), { message: 'That did not work.' });
});

test('a reason from the cloud reads as one sentence with no full stop of its own', () => {
  assert.equal(
    cloudSentence('your cloud storage is full. Delete a project to free some space'),
    'Your cloud storage is full. Delete a project to free some space'
  );
  assert.equal(cloudSentence('That did not work.'), 'That did not work');
  assert.equal(cloudSentence('  The cloud could not be reached. . '), 'The cloud could not be reached');
  assert.equal(cloudSentence('that is too large for cloud storage'), 'That is too large for cloud storage');
  assert.equal(cloudSentence(' . '), '');
  assert.equal(cloudSentence(''), '');
});
