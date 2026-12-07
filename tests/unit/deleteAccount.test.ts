// Deleting the account on our server from the app (src/lib/discover/deleteAccount.ts):
// which session the delete goes out with, and above all which it never goes out
// with. The delete is for the account the confirmation named, down to its id on
// the box. It must not go out with a session left from the connection before,
// nor fall back from an email account to the Google or GitHub account connected
// beside it, nor land on a new account the same login stands for after the
// confirmed one went. Each request names the confirmed account, so the server
// can refuse a session for any other.
//
// The server is a fake fetch. The real route is DELETE /api/openscreengen/account
// in infra/vps/pb-hooks/040_auth.pb.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.NEXT_PUBLIC_DISCOVER_URL = 'https://box.test/';

const { deleteCommunityAccount, AccountDeleteError, ACCOUNT_CHANGED, SIGN_IN_AGAIN, UNREACHABLE } = await import(
  '@/lib/discover/deleteAccount'
);
type Deps = Parameters<typeof deleteCommunityAccount>[0];
type Target = Parameters<typeof deleteCommunityAccount>[1];
type Session = NonNullable<ReturnType<Deps['session']>>;

const viewer = (id: string) => ({ id, handle: 'maker1234', name: 'Sam', followers: 0 });
const emailSession: Session = { token: 'tok-email', viewer: viewer('uemail000000000'), provider: 'email', accountId: 'uemail000000000', email: 'sam@example.com' };
const githubSession: Session = { token: 'tok-gh-1', viewer: viewer('ugithub00000000'), provider: 'github', accountId: 'gh-42' };
/** The session for the GitHub account connected before the one on screen. */
const previousSession: Session = { token: 'tok-previous', viewer: viewer('uprevious000000'), provider: 'github', accountId: 'gh-41' };
const otherSession: Session = { token: 'tok-other', viewer: viewer('uother000000000'), provider: 'github', accountId: 'gh-43' };

/** The same GitHub login, standing for a new account on the box after the confirmed one went. */
const replacementSession: Session = { token: 'tok-gh-new', viewer: viewer('ureplaced000000'), provider: 'github', accountId: 'gh-42' };

const emailTarget: Target = { provider: 'email', accountId: 'uemail000000000', viewerId: 'uemail000000000' };
const githubTarget: Target = { provider: 'github', accountId: 'gh-42', viewerId: 'ugithub00000000' };

interface Fake {
  deps: Deps;
  deletes: string[];
  /** The account each delete named, from `?account=`. */
  named: string[];
  signIns: number;
  cleared: string[];
  refreshes: number;
}

/** Deps over a server that answers each DELETE from `statuses` in turn. */
function fake(options: {
  session: Session | null;
  lapsed?: boolean;
  statuses?: number[];
  signInGives?: Session | null;
  offline?: boolean;
}): Fake {
  let current = options.session;
  const statuses = [...(options.statuses ?? [200])];
  const state: Fake = {
    deletes: [],
    named: [],
    signIns: 0,
    cleared: [],
    refreshes: 0,
    deps: {
      url: 'https://box.test',
      fetch: async (input, init) => {
        if (options.offline) throw new TypeError('offline');
        assert.equal(init.method, 'DELETE');
        const url = new URL(input);
        assert.equal(`${url.origin}${url.pathname}`, 'https://box.test/api/openscreengen/account');
        state.deletes.push(String((init.headers as Record<string, string>).Authorization));
        state.named.push(url.searchParams.get('account') ?? '');
        return new Response('{}', { status: statuses.shift() ?? 200 });
      },
      session: () => current,
      lapsed: () => !!options.lapsed,
      signIn: async () => {
        state.signIns += 1;
        current = options.signInGives ?? null;
        return current;
      },
      clear: (refused) => {
        state.cleared.push(refused.token);
        if (current?.token === refused.token) current = null;
      },
      refresh: async () => {
        state.refreshes += 1;
      },
    },
  };
  return state;
}

async function refused(promise: Promise<unknown>, message: string): Promise<void> {
  await assert.rejects(promise, (error: unknown) => {
    assert.ok(error instanceof AccountDeleteError);
    assert.equal(error.message, message);
    return true;
  });
}

test('an email account is deleted with its own session, and the request names it', async () => {
  const box = fake({ session: emailSession });
  assert.equal(await deleteCommunityAccount(box.deps, emailTarget), 'uemail000000000');
  assert.deepEqual(box.deletes, ['Bearer tok-email']);
  assert.deepEqual(box.named, ['uemail000000000']);
  assert.equal(box.signIns, 0);
});

test('an email session the server refuses is never swapped for the storage account', async () => {
  const box = fake({ session: emailSession, statuses: [401], signInGives: githubSession });
  await refused(deleteCommunityAccount(box.deps, emailTarget), SIGN_IN_AGAIN);
  assert.deepEqual(box.deletes, ['Bearer tok-email']);
  assert.deepEqual(box.cleared, ['tok-email']);
  assert.equal(box.refreshes, 0);
  assert.equal(box.signIns, 0);
});

test('an email account with only storage signed in beside it is not deleted, and neither is the storage one', async () => {
  const box = fake({ session: githubSession, signInGives: githubSession });
  await refused(deleteCommunityAccount(box.deps, emailTarget), SIGN_IN_AGAIN);
  assert.equal(box.deletes.length, 0);
  assert.equal(box.signIns, 0);
});

test('with an email sign-in run out, nothing is deleted until the person signs in again', async () => {
  const box = fake({ session: null, lapsed: true, signInGives: githubSession });
  await refused(deleteCommunityAccount(box.deps, githubTarget), SIGN_IN_AGAIN);
  assert.equal(box.deletes.length, 0);
  assert.equal(box.signIns, 0);
});

test('a storage account with no session yet signs in first, and a refused token is swapped once', async () => {
  const fresh = fake({ session: null, signInGives: githubSession });
  assert.equal(await deleteCommunityAccount(fresh.deps, githubTarget), 'ugithub00000000');
  assert.equal(fresh.signIns, 1);
  assert.deepEqual(fresh.deletes, ['Bearer tok-gh-1']);

  const renewed: Session = { ...githubSession, token: 'tok-gh-2' };
  const stale = fake({ session: githubSession, statuses: [401, 200], signInGives: renewed });
  assert.equal(await deleteCommunityAccount(stale.deps, githubTarget), 'ugithub00000000');
  assert.deepEqual(stale.deletes, ['Bearer tok-gh-1', 'Bearer tok-gh-2']);
  assert.deepEqual(stale.cleared, ['tok-gh-1']);
  assert.equal(stale.refreshes, 1);
});

test('a session left from the connection before is never used: the shown account gets its own', async () => {
  const box = fake({ session: previousSession, signInGives: githubSession });
  assert.equal(await deleteCommunityAccount(box.deps, githubTarget), 'ugithub00000000');
  assert.deepEqual(box.deletes, ['Bearer tok-gh-1']);
  assert.equal(box.signIns, 1);
});

test('when the connection has moved on again, nothing is deleted', async () => {
  const box = fake({ session: previousSession, signInGives: otherSession });
  await refused(deleteCommunityAccount(box.deps, githubTarget), ACCOUNT_CHANGED);
  assert.equal(box.deletes.length, 0);
});

test('a retry after a refused token stays with the confirmed account', async () => {
  const box = fake({ session: githubSession, statuses: [401, 200], signInGives: otherSession });
  await refused(deleteCommunityAccount(box.deps, githubTarget), ACCOUNT_CHANGED);
  assert.deepEqual(box.deletes, ['Bearer tok-gh-1']);
});

test('a retry whose sign-in lands on a new account behind the same login deletes nothing more', async () => {
  const box = fake({ session: githubSession, statuses: [401, 200], signInGives: replacementSession });
  await refused(deleteCommunityAccount(box.deps, githubTarget), ACCOUNT_CHANGED);
  assert.deepEqual(box.deletes, ['Bearer tok-gh-1']);
  assert.deepEqual(box.named, ['ugithub00000000']);
});

test('a stored session for the same login but another account on the box is not used', async () => {
  const box = fake({ session: replacementSession, signInGives: replacementSession });
  await refused(deleteCommunityAccount(box.deps, githubTarget), ACCOUNT_CHANGED);
  assert.equal(box.deletes.length, 0);
});

test('a server that says the session is for another account is believed, not retried', async () => {
  const box = fake({ session: githubSession, statuses: [409, 200], signInGives: githubSession });
  await refused(deleteCommunityAccount(box.deps, githubTarget), ACCOUNT_CHANGED);
  assert.deepEqual(box.deletes, ['Bearer tok-gh-1']);
  assert.equal(box.signIns, 0);
  assert.equal(box.cleared.length, 0);
});

test('every retry names the account confirmed first', async () => {
  const renewed: Session = { ...githubSession, token: 'tok-gh-2' };
  const box = fake({ session: githubSession, statuses: [401, 200], signInGives: renewed });
  assert.equal(await deleteCommunityAccount(box.deps, githubTarget), 'ugithub00000000');
  assert.deepEqual(box.named, ['ugithub00000000', 'ugithub00000000']);
});

test('a refusal or a missing server is put in words, and nothing is left half done', async () => {
  const cases: Array<[number, RegExp]> = [
    [403, /blocked/],
    [503, /paused/],
    [500, /couldn't delete/],
  ];
  for (const [status, words] of cases) {
    const box = fake({ session: emailSession, statuses: [status] });
    await assert.rejects(deleteCommunityAccount(box.deps, emailTarget), (error: unknown) => {
      assert.ok(error instanceof AccountDeleteError);
      assert.equal(error.status, status);
      assert.match(error.message, words);
      return true;
    });
    assert.equal(box.cleared.length, 0);
  }

  const offline = fake({ session: emailSession, offline: true });
  await refused(deleteCommunityAccount(offline.deps, emailTarget), UNREACHABLE);

  const nobody = fake({ session: null, signInGives: null });
  await assert.rejects(deleteCommunityAccount(nobody.deps, githubTarget), /Sign in first/);
});
