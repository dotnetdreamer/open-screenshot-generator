// The copies of the editor's settings (src/lib/settingsBackup/sync.ts): saved
// by hand, restored, undone, and kept current as settings change. What they
// must never do is write over a copy another computer saved, or create
// anything in the user's own storage unasked.
// Our cloud and GitHub are a fake fetch: the cloud refuses a write the way the
// box does (infra/vps/pb-hooks/110_settings.pb.js), and GitHub keeps gists.

import { afterEach, beforeEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';

// Read when the Discover module loads.
process.env.NEXT_PUBLIC_DISCOVER_URL = 'https://box.test';

const stored = new Map<string, string>();
/**
 * The timers set since the test began, the only ones passed on to be
 * cleared. Clearing a timer an earlier test set makes Node's mock clock drop
 * one of this test's timers instead, where a browser does nothing.
 */
const timers = new Set<unknown>();
const page = new EventTarget();
const doc = Object.assign(new EventTarget(), { visibilityState: 'visible' });
Object.assign(globalThis, {
  window: {
    localStorage: {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => void stored.set(key, value),
      removeItem: (key: string) => void stored.delete(key),
    },
    addEventListener: page.addEventListener.bind(page),
    removeEventListener: page.removeEventListener.bind(page),
    dispatchEvent: page.dispatchEvent.bind(page),
    fetch: (...args: Parameters<typeof fetch>) => globalThis.fetch(...args),
    // Looked up at each call, for the clock the tests stand in for.
    setTimeout: (...args: Parameters<typeof setTimeout>) => {
      const id = globalThis.setTimeout(...args);
      timers.add(id);
      return id;
    },
    clearTimeout: (id: Parameters<typeof clearTimeout>[0]) => {
      if (timers.delete(id)) globalThis.clearTimeout(id);
    },
    setInterval: (...args: Parameters<typeof setInterval>) => {
      const id = globalThis.setInterval(...args);
      timers.add(id);
      return id;
    },
    clearInterval: (id: Parameters<typeof clearInterval>[0]) => {
      if (timers.delete(id)) globalThis.clearInterval(id);
    },
  },
  document: doc,
});
Object.assign(globalThis, { localStorage: (globalThis as { window: { localStorage: unknown } }).window.localStorage });

const { saveSettingsTo, restoreSettingsFrom, settingsPlaces, startSettingsSync, declineOffer, lookAt } = await import(
  '@/lib/settingsBackup/sync'
);
const { SettingsConflictError } = await import('@/lib/settingsBackup/places');
const { AccountCancelledError } = await import('@/lib/account/types');
const { makeSettingsFile, settingsFingerprint } = await import('@/lib/settingsBackup/settingsFile');
const { readPreference, writePreference } = await import('@/lib/editorPreferences');
const { setSession } = await import('@/lib/account/store');
const { setDiscoverSession } = await import('@/lib/discover/session');

// --- the places -----------------------------------------------------------------

type Mode = 'up' | 'down' | 'answer-lost' | 'missing';
const cloud = { file: null as string | null, mode: 'up' as Mode, reads: 0, writes: 0 };
const gists = new Map<string, { id: string; description: string; public: boolean; files: Record<string, { filename: string; content: string }> }>();
/**
 * `refused`: every request answers 401, as for a token that was revoked.
 * `closed`: every request ends as a sign-in window closed by the person would.
 * `gate`: requests wait for it before they answer, `held` of them so far.
 */
const github = { writes: 0, asked: 0, refused: false, closed: false, gate: null as Promise<void> | null, held: 0 };

const answer = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

globalThis.fetch = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
  const url = new URL(String(input));
  const method = init.method ?? 'GET';
  if (url.host === 'box.test') {
    assert.equal(url.pathname, '/api/openscreengen/settings');
    if (method === 'GET') cloud.reads += 1;
    else cloud.writes += 1;
    if (cloud.mode === 'missing') return answer(404, { status: 404, message: "The requested resource wasn't found." });
    if (cloud.mode === 'down') return answer(503, {});
    if (method === 'GET') return answer(200, { file: cloud.file });
    const { file, replaces } = JSON.parse(String(init.body)) as { file: string; replaces: string | null };
    if (replaces !== null && cloud.file && JSON.parse(cloud.file).id !== replaces) {
      return answer(409, { error: 'another copy is there', file: cloud.file });
    }
    cloud.file = file;
    if (cloud.mode === 'answer-lost') throw new TypeError('Failed to fetch');
    return answer(200, { ok: true });
  }
  assert.equal(url.host, 'api.github.com');
  github.asked += 1;
  if (github.gate) {
    github.held += 1;
    await github.gate;
  }
  if (github.refused) return answer(401, { message: 'Bad credentials' });
  if (github.closed) throw new AccountCancelledError();
  if (method !== 'GET') github.writes += 1;
  if (url.pathname === '/gists' && method === 'GET') return answer(200, [...gists.values()]);
  if (url.pathname === '/gists' && method === 'POST') {
    const body = JSON.parse(String(init.body)) as { description: string; public: boolean; files: Record<string, { content: string }> };
    const gist = {
      id: `g${gists.size + 1}`,
      description: body.description,
      public: body.public,
      files: Object.fromEntries(Object.entries(body.files).map(([name, file]) => [name, { filename: name, content: file.content }])),
    };
    gists.set(gist.id, gist);
    return answer(201, gist);
  }
  const gist = gists.get(url.pathname.split('/')[2]);
  if (!gist) return answer(404, {});
  if (method === 'PATCH') {
    const body = JSON.parse(String(init.body)) as { files: Record<string, { content: string }> };
    for (const [name, file] of Object.entries(body.files)) gist.files[name] = { filename: name, content: file.content };
  }
  return answer(200, gist);
}) as typeof fetch;

// --- helpers ----------------------------------------------------------------------

const held = () => (cloud.file ? (JSON.parse(cloud.file) as { id: string; device: string; settings: { switches: Record<string, boolean> } }) : null);
const gistFile = () => {
  const gist = [...gists.values()][0];
  return gist ? (JSON.parse(gist.files['settings.json'].content) as { settings: { switches: Record<string, boolean> } }) : null;
};
const statusOf = (place: 'cloud' | 'google' | 'github') => settingsPlaces().find((view) => view.place === place)!.status;

/** A copy as another computer would leave it, with the wheel zoom switched the other way. */
function otherComputersCopy(): string {
  const file = makeSettingsFile();
  return JSON.stringify({
    ...file,
    id: `other${Math.random().toString(36).slice(2)}`,
    device: 'Windows app',
    settings: { ...file.settings, switches: { ...file.settings.switches, wheelZoom: !readPreference('wheelZoom') } },
  });
}

/** Lets every promise already under way finish. */
async function settle(): Promise<void> {
  for (let turn = 0; turn < 20; turn += 1) await new Promise((resolve) => setImmediate(resolve));
}

/** Moves the clock on in steps, so a timer set by another one runs too. */
async function pass(ms: number): Promise<void> {
  for (let left = ms; left > 0; left -= 1_000) {
    mock.timers.tick(Math.min(1_000, left));
    await settle();
  }
}

let account = 0;
let stop: () => void = () => {};
/** Each test's clock starts an hour after the last one's: the module remembers when it last wrote to a place. */
let clock = Date.now();

beforeEach(() => {
  // Every test on a clock it moves, so no timer a save sets outlives it.
  clock += 3_600_000;
  mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: clock });
  timers.clear();
  stored.clear();
  cloud.file = null;
  cloud.mode = 'up';
  cloud.reads = 0;
  cloud.writes = 0;
  gists.clear();
  github.writes = 0;
  github.asked = 0;
  github.refused = false;
  github.closed = false;
  github.gate = null;
  github.held = 0;
  // A new account every time: what is known of a copy and its status are kept per account.
  account += 1;
  setSession(null);
  signIn(`viewer${account}`);
  for (const name of ['wheelZoom', 'settingsCloudSync'] as const) writePreference(name, true);
  writePreference('settingsAccountSync', false);
  mock.method(console, 'error', () => {});
});

afterEach(() => {
  stop();
  stop = () => {};
  mock.timers.reset();
  mock.restoreAll();
});

/** Starts keeping the copies current, as the editor's main window does. */
function start(): void {
  stop = startSettingsSync();
}

/** Holds GitHub's answers until the returned function lets them go. */
function holdGithub(): () => void {
  let letGo!: () => void;
  github.gate = new Promise((resolve) => (letGo = resolve));
  return () => {
    github.gate = null;
    letGo();
  };
}

const signIn = (id: string) =>
  setDiscoverSession({
    token: `token-${id}`,
    viewer: { id, name: 'Test Person' },
    provider: 'email',
    accountId: id,
    email: 'someone@example.test',
    issuedAt: Date.now(),
  } as Parameters<typeof setDiscoverSession>[0]);

// --- by hand ------------------------------------------------------------------------

test('a save makes the copy, and the next one goes over it', async () => {
  await saveSettingsTo('cloud');
  const first = held()!;
  assert.equal(first.settings.switches.wheelZoom, true);
  assert.equal(statusOf('cloud').other, false);
  writePreference('wheelZoom', false);
  await saveSettingsTo('cloud');
  assert.notEqual(held()!.id, first.id);
  assert.equal(held()!.settings.switches.wheelZoom, false);
});

test('a copy another computer saved is written over only when that was asked for', async () => {
  cloud.file = otherComputersCopy();
  const theirs = cloud.file;
  await assert.rejects(saveSettingsTo('cloud'), (error) => error instanceof SettingsConflictError);
  assert.equal(cloud.file, theirs);
  assert.equal(statusOf('cloud').other, true);
  assert.equal(statusOf('cloud').copy?.device, 'Windows app');
  await saveSettingsTo('cloud', { replace: true });
  assert.notEqual(cloud.file, theirs);
  assert.equal(statusOf('cloud').other, false);
});

test('a copy saved over since this computer last did stops the next save too', async () => {
  await saveSettingsTo('cloud');
  cloud.file = otherComputersCopy();
  await assert.rejects(saveSettingsTo('cloud'), (error) => error instanceof SettingsConflictError);
});

test('restoring puts the settings in place, and undo puts back the settings and not the copy', async () => {
  cloud.file = otherComputersCopy();
  const theirs = cloud.file;
  const restored = await restoreSettingsFrom('cloud');
  assert.equal(readPreference('wheelZoom'), false);
  assert.equal(statusOf('cloud').other, false);
  restored!.undo();
  assert.equal(readPreference('wheelZoom'), true);
  assert.equal(statusOf('cloud').other, true);
  await assert.rejects(saveSettingsTo('cloud'), (error) => error instanceof SettingsConflictError);
  assert.equal(cloud.file, theirs);
});

test('with no copy there, restoring answers null', async () => {
  assert.equal(await restoreSettingsFrom('cloud'), null);
  assert.equal(statusOf('cloud').copy, null);
});

test("a save whose answer never came is known for this computer's own", async () => {
  cloud.mode = 'answer-lost';
  await assert.rejects(saveSettingsTo('cloud'));
  await assert.rejects(saveSettingsTo('cloud'));
  const landed = held()!.id;
  cloud.mode = 'up';
  await lookAt('cloud');
  assert.equal(statusOf('cloud').other, false);
  await saveSettingsTo('cloud');
  assert.notEqual(held()!.id, landed);
});

// --- kept current ---------------------------------------------------------------------

test('the copy in the cloud is made and kept on its own, a few seconds after a change', async () => {
  start();
  await pass(45_000);
  assert.equal(held()?.settings.switches.wheelZoom, true);
  assert.equal(cloud.writes, 1);
  writePreference('wheelZoom', false);
  await pass(2_000);
  assert.equal(cloud.writes, 1);
  await pass(4_000);
  assert.equal(held()?.settings.switches.wheelZoom, false);
  await pass(120_000);
  assert.equal(cloud.writes, 2, 'nothing more is sent while nothing changes');
});

test('with its switch off nothing is sent', async () => {
  writePreference('settingsCloudSync', false);
  start();
  writePreference('wheelZoom', false);
  await pass(60_000);
  assert.equal(cloud.writes, 0);
});

test("another computer's copy is offered on a new computer, and never written over", async () => {
  cloud.file = otherComputersCopy();
  const theirs = cloud.file;
  start();
  await pass(12_000);
  assert.equal(statusOf('cloud').offer, true);
  writePreference('wheelZoom', false);
  await pass(90_000);
  assert.equal(cloud.file, theirs);
  assert.equal(cloud.writes, 0);

  declineOffer('cloud');
  assert.equal(statusOf('cloud').offer, undefined);
  // Somebody else signs in here and out again, so the app looks afresh.
  signIn(`guest${account}`);
  await lookAt('cloud');
  signIn(`viewer${account}`);
  writePreference('wheelZoom', true);
  await pass(60_000);
  assert.equal(statusOf('cloud').other, true);
  assert.equal(statusOf('cloud').offer, undefined, 'turned down is turned down');
  assert.equal(cloud.file, theirs);
});

test('a copy another computer saved later is met at the next change, and offered', async () => {
  start();
  await pass(45_000);
  cloud.file = otherComputersCopy();
  const theirs = cloud.file;
  writePreference('wheelZoom', false);
  await pass(6_000);
  assert.equal(cloud.file, theirs);
  assert.equal(statusOf('cloud').offer, true);
  assert.equal(statusOf('cloud').copy?.device, 'Windows app');
  const asked = cloud.writes;
  await pass(120_000);
  assert.equal(cloud.writes, asked, 'it waits for the person rather than asking again');
});

test('a box that is down is asked less and less often', async () => {
  cloud.mode = 'down';
  start();
  await pass(600_000);
  const tried = cloud.writes;
  assert.ok(tried >= 3 && tried <= 6, `asked ${tried} times in ten minutes`);
  cloud.mode = 'up';
  await pass(700_000);
  assert.ok(held(), 'the copy is made once the box answers');
  assert.equal(statusOf('cloud').problem, undefined);
});

test("in the user's own storage nothing is made unasked, and a copy saved by hand is kept", async () => {
  setDiscoverSession(null);
  setSession({ provider: 'github', accessToken: 'token', account: { id: `gh${account}`, name: 'Test Person' } });
  writePreference('settingsAccountSync', true);
  start();
  writePreference('wheelZoom', false);
  await pass(200_000);
  assert.equal(github.writes, 0);

  await saveSettingsTo('github');
  assert.equal(gists.size, 1);
  const gist = [...gists.values()][0];
  assert.equal(gist.public, false);
  assert.ok(!gist.description.includes('[open-screenshot-generator]'), 'the list of projects must not take it for one');
  assert.equal(gistFile()!.settings.switches.wheelZoom, false);

  // The first change goes after a few seconds, and those in the next minute together.
  const before = github.writes;
  writePreference('wheelZoom', true);
  await pass(10_000);
  writePreference('appIconGuides', false);
  await pass(10_000);
  writePreference('confirmTabClose', false);
  await pass(120_000);
  const { switches } = gistFile()!.settings;
  assert.deepEqual([switches.wheelZoom, switches.appIconGuides, switches.confirmTabClose], [true, false, false]);
  assert.equal(gists.size, 1);
  assert.equal(github.writes - before, 2);
  writePreference('appIconGuides', true);
  writePreference('confirmTabClose', true);
});

test("with its switch off a copy in the user's own storage stays as it was saved", async () => {
  setDiscoverSession(null);
  setSession({ provider: 'github', accessToken: 'token', account: { id: `gh${account}`, name: 'Test Person' } });
  await saveSettingsTo('github');
  const before = github.writes;
  start();
  writePreference('wheelZoom', false);
  await pass(200_000);
  assert.equal(github.writes, before);
});

test("a copy another computer saved in the user's own storage is not written over either", async () => {
  setDiscoverSession(null);
  setSession({ provider: 'github', accessToken: 'token', account: { id: `gh${account}`, name: 'Test Person' } });
  await saveSettingsTo('github');
  const gist = [...gists.values()][0];
  const theirs = otherComputersCopy();
  gist.files['settings.json'].content = theirs;
  await assert.rejects(saveSettingsTo('github'), (error) => error instanceof SettingsConflictError);
  // One this build cannot read is somebody's too.
  gist.files['settings.json'].content = JSON.stringify({ ...JSON.parse(theirs), formatVersion: 99 });
  await assert.rejects(saveSettingsTo('github'), (error) => error instanceof SettingsConflictError);
  assert.equal(JSON.parse(gist.files['settings.json'].content).formatVersion, 99);
  await saveSettingsTo('github', { replace: true });
  assert.equal(gistFile()!.settings.switches.wheelZoom, true);
});

/** Signed in to GitHub only, with the copy there kept current. */
function useGithub(): void {
  setDiscoverSession(null);
  setSession({ provider: 'github', accessToken: 'token', account: { id: `gh${account}`, name: 'Test Person' } });
  writePreference('settingsAccountSync', true);
}

test("a save another computer's replaced moments later is found by reading back, and that copy is offered", async () => {
  useGithub();
  start();
  await saveSettingsTo('github');
  // The other computer read the same copy before this save, and its own save lands now.
  [...gists.values()][0].files['settings.json'].content = otherComputersCopy();
  assert.equal(statusOf('github').other, false);
  await pass(5_000);
  assert.equal(statusOf('github').other, true);
  assert.equal(statusOf('github').offer, true);
  assert.equal(statusOf('github').copy?.device, 'Windows app');
  // Nothing goes over it, whatever changes here.
  const before = github.writes;
  writePreference('wheelZoom', false);
  await pass(120_000);
  assert.equal(github.writes, before);
});

test('reading back the copy a save replaced, before the save shows, changes nothing', async () => {
  useGithub();
  start();
  await saveSettingsTo('github');
  await pass(5_000);
  const replaced = [...gists.values()][0].files['settings.json'].content;
  writePreference('wheelZoom', false);
  await saveSettingsTo('github');
  [...gists.values()][0].files['settings.json'].content = replaced;
  await pass(5_000);
  assert.equal(statusOf('github').other, false);
  assert.equal(statusOf('github').offer, undefined);
});

test("a save by hand that another computer's replaced is offered too, with the switch off", async () => {
  useGithub();
  writePreference('settingsAccountSync', false);
  start();
  await saveSettingsTo('github');
  [...gists.values()][0].files['settings.json'].content = otherComputersCopy();
  await pass(5_000);
  assert.equal(statusOf('github').other, true);
  assert.equal(statusOf('github').offer, true);
});

test('a look from Settings that finds the other copy before the read back offers it', async () => {
  useGithub();
  start();
  await saveSettingsTo('github');
  [...gists.values()][0].files['settings.json'].content = otherComputersCopy();
  await lookAt('github');
  assert.equal(statusOf('github').other, true);
  assert.equal(statusOf('github').offer, true);
  await pass(5_000);
  assert.equal(statusOf('github').offer, true, 'the read back leaves the offer standing');
  declineOffer('github');
  await lookAt('github');
  assert.equal(statusOf('github').other, true);
  assert.equal(statusOf('github').offer, undefined, 'turned down is turned down');
});

test('a copy turned down is not offered again, and a newer one is', async () => {
  useGithub();
  writePreference('settingsAccountSync', false);
  start();
  await saveSettingsTo('github');
  const gist = [...gists.values()][0];
  gist.files['settings.json'].content = otherComputersCopy();
  await pass(5_000);
  assert.equal(statusOf('github').offer, true);
  declineOffer('github');
  await lookAt('github');
  assert.equal(statusOf('github').other, true);
  assert.equal(statusOf('github').offer, undefined);
  gist.files['settings.json'].content = otherComputersCopy();
  await lookAt('github');
  assert.equal(statusOf('github').offer, true);
});

test('after Not now, the look every few minutes still finds a newer copy, and offers it', async () => {
  useGithub();
  start();
  await saveSettingsTo('github');
  const gist = [...gists.values()][0];
  gist.files['settings.json'].content = otherComputersCopy();
  await pass(5_000);
  assert.equal(statusOf('github').offer, true);
  declineOffer('github');
  const turnedDown = statusOf('github').copy?.id;
  // Work goes on here, with nothing sent over the other copy.
  writePreference('wheelZoom', false);
  gist.files['settings.json'].content = otherComputersCopy();
  await pass(340_000);
  assert.equal(statusOf('github').offer, true);
  assert.notEqual(statusOf('github').copy?.id, turnedDown);
  assert.equal(github.writes, 1, 'only the first save');
});

test('after Not now, the copy in our cloud is looked at every few minutes too', async () => {
  cloud.file = otherComputersCopy();
  start();
  await pass(12_000);
  assert.equal(statusOf('cloud').offer, true);
  declineOffer('cloud');
  cloud.file = otherComputersCopy();
  await pass(340_000);
  assert.equal(statusOf('cloud').offer, true);
  assert.equal(cloud.writes, 0);
});

test("a save by hand in a project's own window is read back there too, and a copy that replaced it offered", async () => {
  useGithub();
  // No start(): such a window does not keep copies current.
  await saveSettingsTo('github');
  [...gists.values()][0].files['settings.json'].content = otherComputersCopy();
  await pass(5_000);
  assert.equal(statusOf('github').other, true);
  assert.equal(statusOf('github').offer, true);
});

test('each start reads a copy this computer knows again, and offers one saved over it meanwhile', async () => {
  useGithub();
  writePreference('settingsAccountSync', false);
  const ours = makeSettingsFile();
  stored.set(
    'open-screenshot-generator.settings-copies',
    JSON.stringify({ [`github:gh${account}`]: { copy: { id: ours.id, savedAt: ours.savedAt, device: ours.device }, fingerprint: settingsFingerprint(ours.settings) } })
  );
  gists.set('g1', {
    id: 'g1',
    description: 'Open Screenshot Generator settings [open-screenshot-generator-settings]',
    public: false,
    files: { 'settings.json': { filename: 'settings.json', content: otherComputersCopy() } },
  });
  start();
  await pass(12_000);
  assert.equal(statusOf('github').other, true);
  assert.equal(statusOf('github').offer, true);
  assert.equal(github.writes, 0);
});

test("a copy kept current in the user's own storage is read again every few minutes", async () => {
  useGithub();
  start();
  await saveSettingsTo('github');
  await pass(5_000);
  [...gists.values()][0].files['settings.json'].content = otherComputersCopy();
  await pass(60_000);
  assert.equal(statusOf('github').other, false);
  await pass(300_000);
  assert.equal(statusOf('github').other, true);
  assert.equal(statusOf('github').offer, true);
});

test('a Google sign-in that ran out in a browser asks for a click once there is something to send', async () => {
  setDiscoverSession(null);
  const id = `go${account}`;
  setSession({ provider: 'google', accessToken: 'token', account: { id, name: 'Test Person' }, expiresAt: Date.now() - 1_000 });
  writePreference('settingsAccountSync', true);
  // A copy saved there by hand before the sign-in ran out, with the settings as they are.
  const file = makeSettingsFile();
  stored.set(
    'open-screenshot-generator.settings-copies',
    JSON.stringify({ [`google:${id}`]: { copy: { id: file.id, savedAt: file.savedAt, device: file.device }, fingerprint: settingsFingerprint(file.settings) } })
  );
  start();
  await pass(60_000);
  assert.equal(statusOf('google').problem, undefined);
  writePreference('wheelZoom', false);
  await pass(60_000);
  assert.deepEqual(statusOf('google').problem, { text: 'Sign in again to keep this copy up to date', signIn: true, waiting: true });
  // Changed back, nothing waits, and it stops asking.
  writePreference('wheelZoom', true);
  await pass(60_000);
  assert.equal(statusOf('google').problem, undefined);
});

/** Signed in to Google in a browser whose sign-in ran out, with a copy saved there by hand and kept current. */
function useLapsedGoogle(): void {
  setDiscoverSession(null);
  const id = `go${account}`;
  setSession({ provider: 'google', accessToken: 'token', account: { id, name: 'Test Person' }, expiresAt: Date.now() - 1_000 });
  writePreference('settingsAccountSync', true);
  const file = makeSettingsFile();
  stored.set(
    'open-screenshot-generator.settings-copies',
    JSON.stringify({ [`google:${id}`]: { copy: { id: file.id, savedAt: file.savedAt, device: file.device }, fingerprint: settingsFingerprint(file.settings) } })
  );
}

test('turning the switch off takes the ask to sign in away at once, and turned on again it asks again', async () => {
  useLapsedGoogle();
  start();
  writePreference('wheelZoom', false);
  await pass(60_000);
  assert.equal(statusOf('google').problem?.waiting, true);
  writePreference('settingsAccountSync', false);
  assert.equal(statusOf('google').problem, undefined);
  await pass(120_000);
  assert.equal(statusOf('google').problem, undefined, 'nothing waits while the switch is off');
  writePreference('settingsAccountSync', true);
  await pass(10_000);
  assert.equal(statusOf('google').problem?.waiting, true, 'the change is still to be sent');
});

test('a sign-in an update finds revoked asks at once, and a save that goes through ends it', async () => {
  useGithub();
  start();
  await saveSettingsTo('github');
  await pass(5_000);
  github.refused = true;
  writePreference('wheelZoom', false);
  await pass(5_000);
  assert.deepEqual(statusOf('github').problem, { text: 'Sign in again to keep this copy up to date', signIn: true, waiting: true });
  const asked = github.asked;
  await pass(300_000);
  assert.equal(github.asked, asked, 'nothing is tried there again on its own');
  // Changed back, nothing waits. Changed again, it asks again without trying.
  writePreference('wheelZoom', true);
  await pass(5_000);
  assert.equal(statusOf('github').problem, undefined);
  writePreference('wheelZoom', false);
  await pass(5_000);
  assert.equal(statusOf('github').problem?.waiting, true);
  assert.equal(github.asked, asked);

  // The row's Sign in saves, and here the save goes through.
  github.refused = false;
  await saveSettingsTo('github');
  assert.equal(statusOf('github').problem, undefined);
  const saved = github.writes;
  writePreference('wheelZoom', true);
  await pass(65_000);
  assert.equal(statusOf('github').problem, undefined);
  assert.equal(github.writes, saved + 1, 'kept current again without asking');
  assert.equal(gistFile()!.settings.switches.wheelZoom, true);
});

test('a look at a place whose sign-in an update found revoked keeps the ask, and one that reads sends the change', async () => {
  useGithub();
  start();
  await saveSettingsTo('github');
  await pass(5_000);
  github.refused = true;
  writePreference('wheelZoom', false);
  await pass(5_000);
  assert.equal(statusOf('github').problem?.waiting, true);
  // Settings opens, and its look is refused too.
  const letGo = holdGithub();
  const looking = lookAt('github');
  await settle();
  assert.equal(statusOf('github').busy, 'reading');
  assert.equal(statusOf('github').problem?.waiting, true, 'the dot stays on while it reads');
  letGo();
  await looking;
  assert.deepEqual(statusOf('github').problem, { text: 'Sign in again to keep this copy up to date', signIn: true, waiting: true });

  // Read again once the sign-in works: the ask goes, and the change goes at the next round.
  github.refused = false;
  const before = github.writes;
  await lookAt('github');
  assert.equal(statusOf('github').problem, undefined);
  await pass(65_000);
  assert.equal(github.writes, before + 1);
  assert.equal(gistFile()!.settings.switches.wheelZoom, false);
});

/** GitHub kept current, its token revoked, and a change here waiting for a sign-in. */
async function waitingForSignIn(): Promise<void> {
  useGithub();
  start();
  await saveSettingsTo('github');
  await pass(5_000);
  github.refused = true;
  writePreference('wheelZoom', false);
  await pass(5_000);
  assert.equal(statusOf('github').problem?.waiting, true);
}

test('a sign-in that works again and meets a newer copy asks no more, and offers that copy', async () => {
  await waitingForSignIn();
  // Meanwhile another computer saved, and the sign-in works again: the row's Sign in saves.
  [...gists.values()][0].files['settings.json'].content = otherComputersCopy();
  github.refused = false;
  await assert.rejects(saveSettingsTo('github'), (error) => error instanceof SettingsConflictError);
  assert.equal(statusOf('github').problem, undefined);
  assert.equal(statusOf('github').other, true);
  assert.equal(statusOf('github').offer, true);
  assert.equal(statusOf('github').copy?.device, 'Windows app');
  const writes = github.writes;
  await pass(120_000);
  assert.equal(statusOf('github').problem, undefined, 'nothing asks again');
  assert.equal(github.writes, writes, 'and nothing goes over it');
});

test('closing the sign-in window leaves the ask to sign in as it was', async () => {
  await waitingForSignIn();
  github.refused = false;
  github.closed = true;
  await assert.rejects(saveSettingsTo('github'), (error) => error instanceof AccountCancelledError);
  assert.deepEqual(statusOf('github').problem, { text: 'Sign in again to keep this copy up to date', signIn: true, waiting: true });
});

test('connected again, the waiting change goes at once, not a minute after the try the sign-in turned away', async () => {
  await waitingForSignIn();
  const writes = github.writes;
  github.refused = false;
  // Connected again in the account window: a new session.
  setSession({ provider: 'github', accessToken: 'token-again', account: { id: `gh${account}`, name: 'Test Person' } });
  await pass(5_000);
  assert.equal(github.writes, writes + 1, 'the change goes once it has settled');
  assert.equal(statusOf('github').problem, undefined);
});

test("a sign-in turned away while another computer's copy waits asks only to reach it, with no dot", async () => {
  useGithub();
  start();
  await saveSettingsTo('github');
  await pass(5_000);
  [...gists.values()][0].files['settings.json'].content = otherComputersCopy();
  await lookAt('github');
  assert.equal(statusOf('github').other, true);
  // A change waits here, but nothing goes over the other copy, so nothing waits for a sign-in.
  writePreference('wheelZoom', !readPreference('wheelZoom'));
  github.refused = true;
  await lookAt('github');
  assert.deepEqual(statusOf('github').problem, { text: 'Sign in again to reach this copy', signIn: true });
  await pass(60_000);
  assert.deepEqual(statusOf('github').problem, { text: 'Sign in again to reach this copy', signIn: true });
});

test("connected again, the ask to reach another computer's copy ends at once, and nothing goes over that copy", async () => {
  useGithub();
  start();
  await saveSettingsTo('github');
  await pass(5_000);
  [...gists.values()][0].files['settings.json'].content = otherComputersCopy();
  await lookAt('github');
  writePreference('wheelZoom', !readPreference('wheelZoom'));
  github.refused = true;
  await lookAt('github');
  assert.deepEqual(statusOf('github').problem, { text: 'Sign in again to reach this copy', signIn: true });
  const writes = github.writes;
  github.refused = false;
  // Connected again in the account window: a new session. The next look of
  // its own is minutes away, so only the one after a sign-in can end the ask.
  setSession({ provider: 'github', accessToken: 'token-again', account: { id: `gh${account}`, name: 'Test Person' } });
  await pass(5_000);
  assert.equal(statusOf('github').problem, undefined);
  assert.equal(statusOf('github').other, true);
  assert.equal(github.writes, writes, 'nothing goes over the other copy');
});

test('an update its switch turned off on the way says nothing of a sign-in that turns out revoked', async () => {
  useGithub();
  start();
  await saveSettingsTo('github');
  await pass(5_000);
  github.refused = true;
  const letGo = holdGithub();
  writePreference('wheelZoom', false);
  await pass(5_000);
  assert.equal(github.held, 1, 'the update is under way');
  writePreference('settingsAccountSync', false);
  letGo();
  await settle();
  assert.equal(statusOf('github').problem, undefined);
  await pass(10_000);
  assert.equal(statusOf('github').problem, undefined);
  // On again with the change still waiting: the revoked sign-in asks, with nothing tried.
  const asked = github.asked;
  writePreference('settingsAccountSync', true);
  await pass(5_000);
  assert.equal(statusOf('github').problem?.waiting, true);
  assert.equal(github.asked, asked);
});

test('a Google sign-in that ran out in a browser is left alone until somebody clicks', async () => {
  setDiscoverSession(null);
  setSession({
    provider: 'google',
    accessToken: 'token',
    account: { id: `go${account}`, name: 'Test Person' },
    expiresAt: Date.now() - 1_000,
  });
  writePreference('settingsAccountSync', true);
  start();
  writePreference('wheelZoom', false);
  await pass(60_000);
  await lookAt('google');
  assert.deepEqual(statusOf('google'), {});
  assert.equal(settingsPlaces().find((view) => view.place === 'google')!.available, true);
});

test('signed out, nothing is asked anywhere', async () => {
  setDiscoverSession(null);
  start();
  writePreference('wheelZoom', false);
  await pass(90_000);
  assert.equal(cloud.reads + cloud.writes + github.writes, 0);
  assert.ok(settingsPlaces().every((view) => !view.available));
});

// Last: the place stays marked until the app starts again.
test('a box from before the settings routes is asked once', async () => {
  cloud.mode = 'missing';
  start();
  writePreference('wheelZoom', false);
  await pass(300_000);
  assert.equal(cloud.reads + cloud.writes, 1);
  const view = settingsPlaces().find((entry) => entry.place === 'cloud')!;
  assert.equal(view.available, false);
  assert.equal(view.supported, false);
});
