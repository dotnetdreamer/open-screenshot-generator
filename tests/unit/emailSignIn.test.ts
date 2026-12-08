// The client half of sign-in by emailed code (src/lib/discover/session.ts):
// what it sends, how it reads the box's refusals, and how a code session lives
// beside a storage account without being replaced by it.
//
// The box is a fake fetch. The real routes are in
// infra/vps/pb-hooks/045_email_auth.pb.js and were tested against PocketBase.
import { afterEach, beforeEach, test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';

// Read when the module loads, so it is set before the import below.
process.env.NEXT_PUBLIC_DISCOVER_URL = 'https://box.test/';

const session = await import('@/lib/discover/session');
const account = await import('@/lib/account/store');
const clocks = await import('@/lib/discover/clocks');

interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
}

let calls: Call[] = [];
let answer: (call: Call) => Response | Promise<Response> = () => json(500, {});
const realFetch = globalThis.fetch;

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

beforeEach(() => {
  calls = [];
  // On purpose, so no test starts with a lapsed email sign-in left by the last.
  session.signOutOfDiscover();
  account.clearSession();
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const call: Call = {
      url: String(input),
      method: init?.method ?? 'GET',
      headers: (init?.headers as Record<string, string>) ?? {},
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    };
    calls.push(call);
    return answer(call);
  }) as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

const viewer = { id: 'u1234567890abcd', handle: 'maker1234', name: 'maker1234', followers: 0 };

test('a code request goes to the box with the address trimmed and in lower case', async () => {
  answer = () => json(200, { ok: true, resendAfter: 30, expiresIn: 600, digits: 6 });
  const sent = await session.requestEmailCode('  Someone@Example.COM ');
  assert.deepEqual(sent, { resendAfter: 30, expiresIn: 600, digits: 6 });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://box.test/api/openscreengen/auth/email/code');
  assert.equal(calls[0].method, 'POST');
  assert.deepEqual(calls[0].body, { email: 'someone@example.com' });
});

test('the box refusing a code is read into a reason and a wait', async () => {
  const cases: Array<[Response | null, string, number]> = [
    [json(429, { reason: 'address', retryAfter: 3594 }), 'address', 3594],
    [json(429, { reason: 'wait' }, { 'Retry-After': '21' }), 'wait', 21],
    [json(400, { reason: 'invalid' }), 'invalid', 0],
    [json(503, { error: 'sign-in is switched off' }), 'off', 0],
    [json(502, { reason: 'send' }), 'send', 0],
    [json(403, { error: 'banned' }), 'banned', 0],
    [json(500, { error: 'could not start the sign-in' }), 'unknown', 0],
    [null, 'network', 0],
  ];
  for (const [response, reason, retryAfter] of cases) {
    answer = () => (response ? response : Promise.reject(new TypeError('offline')));
    await assert.rejects(session.requestEmailCode('a@b.co'), (error: unknown) => {
      assert.ok(error instanceof session.EmailSignInError);
      assert.equal(error.reason, reason);
      assert.equal(error.retryAfter, retryAfter);
      return true;
    });
  }
});

test('the right code becomes a stored email session', async () => {
  answer = () => json(200, { token: 'tok-1', record: viewer, isNew: true, needsName: true });
  const before = Date.now();
  const result = await session.signInWithEmailCode('Someone@Example.com', '123 456');

  assert.deepEqual(calls[0].body, { email: 'someone@example.com', code: '123456' });
  assert.equal(result.isNew, true);
  assert.equal(result.needsName, true);
  const stored = session.getDiscoverSession();
  assert.ok(stored);
  assert.equal(stored.provider, 'email');
  assert.equal(stored.token, 'tok-1');
  assert.equal(stored.accountId, viewer.id);
  assert.equal(stored.email, 'someone@example.com');
  assert.equal(stored.needsName, true);
  assert.ok((stored.issuedAt ?? 0) >= before);
});

test('a wrong code says how many tries are left and stores nothing', async () => {
  answer = () => json(400, { reason: 'wrong', attemptsLeft: 3 });
  await assert.rejects(session.signInWithEmailCode('a@b.co', '000000'), (error: unknown) => {
    assert.ok(error instanceof session.EmailSignInError);
    assert.equal(error.reason, 'wrong');
    assert.equal(error.attemptsLeft, 3);
    return true;
  });
  assert.equal(session.getDiscoverSession(), null);
});

const puzzle = {
  algorithm: 'SHA-256',
  challenge: 'c'.repeat(64),
  salt: `${'a'.repeat(24)}.send.${'b'.repeat(32)}.1800000000.1000.`,
  maxNumber: 1000,
  signature: 'd'.repeat(64),
  checkbox: false,
};

test('a 428 asks for the human check, with the puzzle and why the last answer was not taken', async () => {
  for (const door of ['send', 'code'] as const) {
    const run = () =>
      door === 'send' ? session.requestEmailCode('a@b.co') : session.signInWithEmailCode('a@b.co', '123456');

    answer = () => json(428, { error: 'Confirm you are a person to go on', reason: 'captcha', challenge: puzzle, check: 'weak' });
    await assert.rejects(run(), (error: unknown) => {
      assert.ok(error instanceof session.EmailSignInError);
      assert.equal(error.reason, 'captcha');
      assert.equal(error.status, 428);
      assert.deepEqual(error.challenge, puzzle);
      assert.equal(error.check, 'weak');
      return true;
    });

    // A first ask has no refusal, and one the box never sends is dropped.
    for (const check of [undefined, 'nonsense']) {
      answer = () => json(428, { reason: 'captcha', challenge: { ...puzzle, checkbox: true }, check });
      await assert.rejects(run(), (error: unknown) => {
        assert.ok(error instanceof session.EmailSignInError);
        assert.equal(error.check, null);
        assert.equal(error.challenge?.checkbox, true);
        return true;
      });
    }

    // A puzzle this device cannot read is no use to it.
    answer = () => json(428, { reason: 'captcha', challenge: { ...puzzle, maxNumber: 0 } });
    await assert.rejects(run(), (error: unknown) => {
      assert.ok(error instanceof session.EmailSignInError);
      assert.equal(error.reason, 'unknown');
      assert.equal(error.challenge, null);
      return true;
    });
  }
  assert.equal(session.getDiscoverSession(), null);
});

test('a solved check goes with the next try, and only when there is one', async () => {
  const proof = {
    algorithm: 'SHA-256' as const,
    challenge: puzzle.challenge,
    salt: puzzle.salt,
    number: 42,
    signature: puzzle.signature,
  };
  answer = () => json(200, { ok: true, resendAfter: 30, expiresIn: 600, digits: 6 });
  await session.requestEmailCode(' A@B.co ', proof);
  await session.requestEmailCode('a@b.co', null);
  assert.deepEqual(calls[0].body, { email: 'a@b.co', captcha: proof });
  assert.deepEqual(calls[1].body, { email: 'a@b.co' });

  answer = () => json(200, { token: 'tok-1', record: viewer, needsName: false });
  await session.signInWithEmailCode('a@b.co', '123 456', proof);
  await session.signInWithEmailCode('a@b.co', '123456');
  assert.deepEqual(calls[2].body, { email: 'a@b.co', code: '123456', captcha: proof });
  assert.deepEqual(calls[3].body, { email: 'a@b.co', code: '123456' });
});

test('a code session survives having no storage account, and a fresh one costs no request', async () => {
  answer = () => json(200, { token: 'tok-1', record: viewer, needsName: false });
  await session.signInWithEmailCode('a@b.co', '123456');
  calls = [];

  const kept = await session.reconcileDiscoverSession();
  assert.equal(kept?.token, 'tok-1');
  assert.equal(session.getDiscoverSession()?.provider, 'email');
  assert.equal(calls.length, 0);
});

test('connecting storage under a code session does not swap the account', async () => {
  answer = () => json(200, { token: 'tok-1', record: viewer, needsName: false });
  await session.signInWithEmailCode('a@b.co', '123456');
  calls = [];

  account.setSession({
    provider: 'google',
    accessToken: 'google-access',
    account: { id: 'google-sub-1', name: 'Someone Else', email: 'else@example.com' },
  } as Parameters<typeof account.setSession>[0]);

  assert.equal((await session.signInToDiscover())?.token, 'tok-1');
  assert.equal((await session.reconcileDiscoverSession())?.token, 'tok-1');
  assert.equal(calls.filter((call) => call.url.endsWith('/auth/google')).length, 0);
});

test('a day-old code session is traded for a fresh token', async () => {
  answer = () => json(200, { token: 'tok-1', record: viewer, needsName: true });
  await session.signInWithEmailCode('a@b.co', '123456');
  const stale = session.getDiscoverSession()!;
  session.setDiscoverSession({ ...stale, issuedAt: Date.now() - 25 * 60 * 60 * 1000 });

  answer = () => json(200, { token: 'tok-2', record: { ...viewer, name: 'Sam' }, needsName: false });
  calls = [];
  const fresh = await session.keepEmailSessionFresh();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://box.test/api/openscreengen/auth/refresh');
  assert.equal(calls[0].headers.Authorization, 'Bearer tok-1');
  assert.equal(fresh?.token, 'tok-2');
  assert.equal(fresh?.viewer.name, 'Sam');
  assert.equal(fresh?.needsName, false);
  assert.equal(fresh?.email, 'a@b.co');

  // Fresh now, so the next call stays home.
  calls = [];
  await session.keepEmailSessionFresh();
  assert.equal(calls.length, 0);
});

test('a refused refresh signs out, and a box that is down keeps the session', async () => {
  const stale = async () => {
    answer = () => json(200, { token: 'tok-1', record: viewer, needsName: false });
    await session.signInWithEmailCode('a@b.co', '123456');
    session.setDiscoverSession({ ...session.getDiscoverSession()!, issuedAt: Date.now() - 2 * 24 * 60 * 60 * 1000 });
  };

  await stale();
  answer = () => Promise.reject(new TypeError('offline'));
  assert.equal((await session.keepEmailSessionFresh())?.token, 'tok-1');

  await stale();
  answer = () => json(503, { error: 'sign-in is switched off' });
  assert.equal((await session.keepEmailSessionFresh())?.token, 'tok-1');

  await stale();
  answer = () => json(401, { error: 'bad token' });
  assert.equal(await session.keepEmailSessionFresh(), null);
  assert.equal(session.getDiscoverSession(), null);

  await stale();
  answer = () => json(403, { error: 'banned' });
  assert.equal(await session.keepEmailSessionFresh(), null);
});

const githubStorage = {
  provider: 'github',
  accessToken: 'gho_storage_token_0123456789',
  account: { id: 'gh-42', name: 'Other Person', email: 'other@example.com' },
} as Parameters<typeof account.setSession>[0];

/** An email session a day and more old, with GitHub storage connected beside it. */
async function staleEmailSessionBesideGithub(): Promise<void> {
  answer = () => json(200, { token: 'tok-1', record: { ...viewer, name: 'Sam' }, needsName: false });
  await session.signInWithEmailCode('sam@example.com', '123456');
  session.setDiscoverSession({ ...session.getDiscoverSession()!, issuedAt: Date.now() - 2 * 24 * 60 * 60 * 1000 });
  account.setSession(githubStorage);
}

test('a code session the box stopped taking is kept as lapsed, and storage beside it signs nobody in', async () => {
  await staleEmailSessionBesideGithub();
  answer = (call) => (call.url.endsWith('/auth/refresh') ? json(401, { error: 'bad token' }) : json(200, { token: 'tok-gh', record: { ...viewer, id: 'gh0000000000000' } }));
  calls = [];

  assert.equal(await session.keepEmailSessionFresh(), null);
  assert.deepEqual(session.getLapsedEmailSignIn(), { email: 'sam@example.com', accountId: viewer.id, name: 'Sam' });

  // What a reload does next, and what Discover's own sign-in button does.
  assert.equal(await session.reconcileDiscoverSession(), null);
  assert.equal(await session.signInToDiscover(), null);
  assert.equal(session.getDiscoverSession(), null);
  assert.deepEqual(calls.map((call) => call.url.replace('https://box.test/api/openscreengen', '')), ['/auth/refresh']);
});

test('any request the box refuses leaves a code session lapsed, but not a storage one', () => {
  session.setDiscoverSession({ token: 't', viewer, provider: 'email', accountId: viewer.id, email: 'sam@example.com' });
  session.clearDiscoverSession();
  assert.equal(session.getLapsedEmailSignIn()?.email, 'sam@example.com');

  session.signOutOfDiscover();
  session.setDiscoverSession({ token: 't', viewer, provider: 'github', accountId: 'gh-42' });
  session.clearDiscoverSession();
  assert.equal(session.getLapsedEmailSignIn(), null);
});

test('a new code, signing out, or choosing another way in each end a lapsed sign-in', async () => {
  const lapse = () => {
    session.setDiscoverSession({ token: 't', viewer, provider: 'email', accountId: viewer.id, email: 'sam@example.com' });
    session.clearDiscoverSession();
    assert.ok(session.getLapsedEmailSignIn());
  };

  lapse();
  answer = () => json(200, { token: 'tok-2', record: viewer, needsName: false });
  await session.signInWithEmailCode('sam@example.com', '123456');
  assert.equal(session.getLapsedEmailSignIn(), null);
  assert.equal(session.getDiscoverSession()?.token, 'tok-2');

  lapse();
  session.signOutOfDiscover();
  assert.equal(session.getLapsedEmailSignIn(), null);

  // Chosen on the sign-in screen: storage may sign in to the box again.
  lapse();
  account.setSession(githubStorage);
  session.forgetLapsedEmailSignIn();
  answer = () => json(200, { token: 'tok-gh', record: { ...viewer, id: 'gh0000000000000' } });
  calls = [];
  assert.equal((await session.reconcileDiscoverSession())?.token, 'tok-gh');
  assert.equal(calls.filter((call) => call.url.endsWith('/auth/github')).length, 1);
});

test('the box naming a Google account for an address is read as its own reason', async () => {
  answer = () => json(409, { error: 'Continue with Google to open this account', reason: 'google_account' });
  await assert.rejects(session.signInWithEmailCode('a@b.co', '123456'), (error: unknown) => {
    assert.ok(error instanceof session.EmailSignInError);
    assert.equal(error.reason, 'google_account');
    return true;
  });
});

test('a mail outage answer carries how long the form should stay away', async () => {
  answer = () => json(503, { error: 'Email sign-in is unavailable right now', reason: 'off', retryAfter: 300 });
  await assert.rejects(session.requestEmailCode('a@b.co'), (error: unknown) => {
    assert.ok(error instanceof session.EmailSignInError);
    assert.equal(error.reason, 'off');
    assert.equal(error.retryAfter, 300);
    return true;
  });
});

test('two refreshes at once send one request', async () => {
  answer = () => json(200, { token: 'tok-1', record: viewer, needsName: false });
  await session.signInWithEmailCode('a@b.co', '123456');
  session.setDiscoverSession({ ...session.getDiscoverSession()!, issuedAt: 0 });

  answer = () => json(200, { token: 'tok-2', record: viewer, needsName: false });
  calls = [];
  const [one, two] = await Promise.all([session.keepEmailSessionFresh(), session.keepEmailSessionFresh()]);
  assert.equal(calls.length, 1);
  assert.equal(one?.token, 'tok-2');
  assert.equal(two?.token, 'tok-2');
});

test('a name is saved to the account and clears the prompt for one', async () => {
  answer = () => json(200, { token: 'tok-1', record: viewer, needsName: true });
  await session.signInWithEmailCode('a@b.co', '123456');

  answer = () => json(200, { record: { ...viewer, name: 'Sam Rivera' } });
  calls = [];
  const saved = await session.setDiscoverName('  Sam Rivera ');
  assert.equal(calls[0].url, 'https://box.test/api/openscreengen/me');
  assert.equal(calls[0].method, 'PATCH');
  assert.equal(calls[0].headers.Authorization, 'Bearer tok-1');
  assert.deepEqual(calls[0].body, { name: 'Sam Rivera' });
  assert.equal(saved.name, 'Sam Rivera');
  assert.equal(session.getDiscoverSession()?.needsName, false);
  assert.equal(session.getDiscoverSession()?.viewer.name, 'Sam Rivera');
});

test('the quick address check lets real addresses through and stops obvious slips', () => {
  for (const good of ['a@b.co', 'first.last+tag@sub.example.org', ' Someone@Example.COM ', 'x@xn--bcher-kva.example']) {
    assert.equal(session.looksLikeEmail(good), true, good);
  }
  for (const bad of ['', 'someone', 'someone@', '@example.com', 'someone@example', 'some one@example.com', 'a@b.c', 'a@@b.co']) {
    assert.equal(session.looksLikeEmail(bad), false, bad);
  }
});

const DOORS = { enabled: true, writes: true, signin: true, google: true, github: true, githubPat: false };

test('a box that shut the email door for a while is asked again when it said, and the new answer reaches every listener', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let door: Record<string, unknown> = { email: false, emailRetryAfter: 2 };
  answer = (call) => (call.url.endsWith('/auth/methods') ? json(200, { ...DOORS, ...door }) : json(500, {}));
  const heard: unknown[] = [];
  const stop = session.subscribeDiscoverCapabilities((value) => heard.push(value.email));
  try {
    assert.equal((await session.refreshDiscoverCapabilities()).email, false);
    assert.deepEqual(heard, [false]);

    // The mail server is back before the box's pause is over.
    door = { email: true, emailRetryAfter: null };
    t.mock.timers.tick(2_900);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(calls.filter((call) => call.url.endsWith('/auth/methods')).length, 1, 'not asked before the pause is over');
    t.mock.timers.tick(200);
    for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setImmediate(resolve));
    assert.equal(calls.filter((call) => call.url.endsWith('/auth/methods')).length, 2);
    assert.deepEqual(heard, [false, true]);
    assert.equal((await session.discoverCapabilities()).email, true);

    // An open door sets no timer of its own.
    t.mock.timers.tick(3_600_000);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(calls.filter((call) => call.url.endsWith('/auth/methods')).length, 2);
  } finally {
    stop();
  }
});

test('a fresh answer is reused, and a check that fails keeps the last answer', async () => {
  answer = (call) => (call.url.endsWith('/auth/methods') ? json(200, { ...DOORS, email: true }) : json(500, {}));
  assert.equal((await session.refreshDiscoverCapabilities()).email, true);
  assert.equal((await session.refreshDiscoverCapabilities(60_000)).email, true);
  assert.equal(calls.length, 1, 'an answer younger than the limit is not asked for again');

  answer = () => Promise.reject(new TypeError('offline'));
  const kept = await session.refreshDiscoverCapabilities();
  assert.equal(calls.length, 2);
  assert.equal(kept.email, true);
  assert.equal(kept.google, true);
});

/** Lets a check the clock started run to its end. */
async function settle(): Promise<void> {
  for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setImmediate(resolve));
}

/**
 * Both clocks (src/lib/discover/clocks.ts), moved by the test. Timers run on
 * the page's clock, as they do in a browser. The clocks start at the real time,
 * since the answers kept from the tests before are dated by it.
 */
function testClocks(t: TestContext) {
  const start = clocks.readClocks();
  let elapsed = 0;
  let shift = 0;
  t.mock.timers.enable({ apis: ['setTimeout'] });
  t.mock.method(Date, 'now', () => start.wall + elapsed + shift);
  t.mock.method(performance, 'now', () => start.page + elapsed);
  return {
    start,
    /** Milliseconds on the page's clock since the test began. */
    get elapsed() {
      return elapsed;
    },
    /** Time passes on both clocks, `step` at a time, and every check that comes due runs. */
    async pass(ms: number, step = 500): Promise<void> {
      for (let done = 0; done < ms; done += step) {
        elapsed += step;
        t.mock.timers.tick(step);
        await settle();
      }
    },
    /** The computer's clock is set back. The page's clock goes on as before. */
    setBack(ms: number): void {
      shift -= ms;
    },
    /**
     * The computer sleeps. Its clock moves on, while the page's clock, and the
     * timers on it, may stand still.
     */
    sleep(ms: number): void {
      shift += ms;
    },
  };
}

test('a moment comes once either clock says so', (t) => {
  const time = testClocks(t);
  const end = clocks.momentAfter(60_000);
  time.setBack(3_600_000);
  assert.equal(clocks.msUntil(end), 60_000, 'a clock set back an hour does not make it an hour later');
  time.sleep(3_600_000 + 61_000);
  assert.ok(clocks.msUntil(end) < 0, 'a computer asleep past it, its page clock standing still, finds it gone');
  assert.equal(clocks.msUntil(clocks.momentAfter(Number.POSITIVE_INFINITY)), Number.POSITIVE_INFINITY);
  assert.ok(clocks.msUntil(clocks.LONG_AGO) < 0);
});

test('a pause carries its end on both clocks, and a check that fails meanwhile does not move it', async (t) => {
  // The pause sets a recheck timer, and the clocks have to move between the two
  // checks. Both are mocked, so a failed assertion cannot leave a timer running.
  const time = testClocks(t);
  answer = (call) =>
    call.url.endsWith('/auth/methods') ? json(200, { ...DOORS, email: false, emailRetryAfter: 300 }) : json(500, {});
  const paused = await session.refreshDiscoverCapabilities();
  const end = paused.emailPausedUntil;
  assert.equal(paused.email, false);
  assert.deepEqual(end, { wall: time.start.wall + 300_000, page: time.start.page + 300_000 }, 'the pause ends five minutes on');

  // A minute later the box cannot be reached.
  await time.pass(60_000);
  answer = () => Promise.reject(new TypeError('offline'));
  const kept = await session.refreshDiscoverCapabilities();
  assert.equal(kept.emailPausedUntil, end, 'the last answer is kept as it was');

  answer = (call) =>
    call.url.endsWith('/auth/methods') ? json(200, { ...DOORS, email: true, emailRetryAfter: null }) : json(500, {});
  assert.equal((await session.refreshDiscoverCapabilities()).emailPausedUntil, undefined);
});

const methodsAsked = () => calls.filter((call) => call.url.endsWith('/auth/methods')).length;
const paused = (call: Call) =>
  call.url.endsWith('/auth/methods') ? json(200, { ...DOORS, email: false, emailRetryAfter: 300 }) : json(500, {});
const open = (call: Call) =>
  call.url.endsWith('/auth/methods') ? json(200, { ...DOORS, email: true, emailRetryAfter: null }) : json(500, {});

test('a check that fails during a pause still has the box asked again when the pause ends', async (t) => {
  const time = testClocks(t);
  answer = paused;
  await session.refreshDiscoverCapabilities();

  // Four minutes in, Account is opened and the box cannot be reached.
  await time.pass(240_000);
  answer = () => Promise.reject(new TypeError('offline'));
  await session.refreshDiscoverCapabilities();
  assert.equal(methodsAsked(), 2);

  // Mail goes out again. The next check is at the pause's end, not five
  // minutes after the one that failed.
  answer = open;
  await time.pass(60_000);
  assert.equal(methodsAsked(), 2, 'not before the pause is over');
  await time.pass(1_000);
  assert.equal(methodsAsked(), 3, 'asked again a second after the pause ends');
  assert.equal((await session.discoverCapabilities()).email, true);
});

/** Every check from now on fails, and when it was made, on the page's clock, goes in `times`. */
function outOfReach(time: ReturnType<typeof testClocks>, times: number[]): void {
  answer = () => {
    times.push(time.elapsed);
    return Promise.reject(new TypeError('offline'));
  };
}

test('a box out of reach when a pause ends is asked again within seconds, then less often', async (t) => {
  const time = testClocks(t);
  answer = paused;
  await session.refreshDiscoverCapabilities();

  // Every check from the pause's end on fails, for ten minutes.
  const times: number[] = [];
  outOfReach(time, times);
  await time.pass(900_000);
  const gaps = times.slice(1).map((at, i) => at - times[i]);
  assert.equal(times[0], 301_000, 'the first check is a second after the pause ends');
  assert.equal(gaps[0], 5_000, 'the next one five seconds after that');
  assert.ok(gaps.every((gap, i) => gap >= 5_000 && gap <= 60_000 && (i === 0 || gap >= gaps[i - 1])), `gaps ${gaps.join(', ')}`);
  assert.equal(gaps[gaps.length - 1], 60_000, 'and then once a minute');
  assert.ok(times.length < 25, `${times.length} checks in ten minutes`);
  assert.equal((await session.discoverCapabilities()).email, false, 'the last answer stays meanwhile');

  // The box answers at the next check, and that ends the checks.
  answer = open;
  await time.pass(60_000);
  assert.equal((await session.discoverCapabilities()).email, true);
  const asked = methodsAsked();
  await time.pass(3_600_000, 60_000);
  assert.equal(methodsAsked(), asked);
});

test('a clock set back an hour during a pause does not hold the checks after it for an hour', async (t) => {
  const time = testClocks(t);
  answer = paused;
  await session.refreshDiscoverCapabilities();

  // Two minutes in, the computer's clock is set back an hour, and the box goes
  // out of reach.
  await time.pass(120_000);
  time.setBack(3_600_000);
  const times: number[] = [];
  outOfReach(time, times);
  await time.pass(600_000);
  const gaps = times.slice(1).map((at, i) => at - times[i]);
  assert.equal(times[0], 301_000, 'the check at the end of the pause comes on time');
  assert.equal(gaps[0], 5_000, 'and the one after it five seconds later');
  assert.ok(gaps.every((gap) => gap <= 60_000), `gaps ${gaps.join(', ')}`);

  answer = open;
  await time.pass(60_000);
  assert.equal((await session.discoverCapabilities()).email, true, 'mail is back within a minute');
});

test('a computer asleep past a pause has the box asked again soon after it wakes', async (t) => {
  const time = testClocks(t);
  answer = paused;
  await session.refreshDiscoverCapabilities();

  // Asleep for an hour, two seconds into the pause. Account is opened on
  // waking, when the box cannot be reached yet.
  await time.pass(2_000);
  time.sleep(3_600_000);
  const times: number[] = [];
  outOfReach(time, times);
  await session.refreshDiscoverCapabilities(5_000);
  assert.deepEqual(times, [2_000], 'the answer from before the sleep is not reused');

  // The box's pause ended long ago by the computer's clock, though the page's
  // stood still: the next check is within a minute, not five minutes on.
  answer = open;
  await time.pass(60_000);
  assert.equal((await session.discoverCapabilities()).email, true);
});

test('a clock set back does not make an old answer look fresh', async (t) => {
  const time = testClocks(t);
  answer = open;
  await session.refreshDiscoverCapabilities();
  assert.equal(methodsAsked(), 1);

  // Ten seconds on, the clock is set back eight: the answer seems two seconds old.
  await time.pass(10_000);
  time.setBack(8_000);
  await session.refreshDiscoverCapabilities(5_000);
  assert.equal(methodsAsked(), 2, 'asked again, since the answer is ten seconds old');

  // An hour back: the last answer seems to come from the future.
  time.setBack(3_600_000);
  await session.refreshDiscoverCapabilities(5_000);
  assert.equal(methodsAsked(), 3, 'asked again, though the last answer seems an hour in the future');
  await session.refreshDiscoverCapabilities(5_000);
  assert.equal(methodsAsked(), 3, 'and that answer, a moment old, is reused');
});
