// Social: signing in through the browser on the one fixed port every network
// sends people back to (connectors/oauth.ts). The desktop app's listener
// (oauth.rs) is played by a stand-in with the same rules: one listener per
// port, cancel wakes the waiter with "sign-in cancelled", and a port that's
// taken can't be started again. However a sign-in ends, the next one must be
// able to start, and an older one ending late must leave a newer one alone.

import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { SOCIAL_REDIRECT_PORT, signInInBrowser } from '@/lib/social/connectors/oauth';
import { SocialSendError } from '@/lib/social/connectors/types';

interface Listener {
  resolve?: (value: { code?: string; state?: string; error?: string }) => void;
  reject?: (reason: string) => void;
}

/** The Rust side: what oauth.rs does with abs_oauth_start, _await and _cancel, and the opener plugin. */
class StandIn {
  listeners = new Map<number, Listener>();
  opened: string[] = [];
  openFails = false;

  invoke = async (command: string, args: Record<string, unknown> = {}): Promise<unknown> => {
    const port = Number(args.port);
    switch (command) {
      case 'abs_oauth_start':
        if (this.listeners.has(port)) throw `port ${port} is in use by another program, so sign-in can't start: Address already in use (os error 48)`;
        this.listeners.set(port, {});
        return { port, redirect_uri: `http://127.0.0.1:${port}` };
      case 'abs_oauth_await': {
        const listener = this.listeners.get(port);
        if (!listener) throw 'this sign-in is no longer waiting';
        return new Promise((resolve, reject) => {
          listener.resolve = (value) => {
            if (this.listeners.get(port) === listener) this.listeners.delete(port);
            resolve(value);
          };
          listener.reject = reject;
        });
      }
      case 'abs_oauth_cancel': {
        const listener = this.listeners.get(port);
        this.listeners.delete(port);
        // The waiting thread wakes a little later and its answer crosses back on its own, as in oauth.rs.
        setTimeout(() => listener?.reject?.('sign-in cancelled'), 5);
        return null;
      }
      case 'plugin:opener|open_url':
        if (this.openFails) throw 'No application knows how to open the URL';
        this.opened.push(String(args.url));
        return null;
      default:
        throw `unknown command ${command}`;
    }
  };

  /** The network sends the browser back with a code. */
  redirect(code: string, state: string): void {
    this.listeners.get(SOCIAL_REDIRECT_PORT)?.resolve?.({ code, state });
  }
}

let standIn: StandIn;
const quiet = console.error;

beforeEach(() => {
  standIn = new StandIn();
  (globalThis as unknown as { window: unknown }).window = { __TAURI_INTERNALS__: { invoke: (command: string, args: Record<string, unknown>) => standIn.invoke(command, args) } };
  console.error = () => {};
});

afterEach(() => {
  delete (globalThis as unknown as { window?: unknown }).window;
  console.error = quiet;
});

const tick = () => new Promise((resolve) => setImmediate(resolve));

async function rejection(work: Promise<unknown>): Promise<SocialSendError> {
  try {
    await work;
  } catch (error) {
    assert.ok(error instanceof SocialSendError, `a SocialSendError, not ${String(error)}`);
    return error;
  }
  assert.fail('it should have thrown');
}

test('a sign-in comes back with its code, and the port is free afterwards', async () => {
  const signIn = signInInBrowser((redirect) => `https://network.example/authorize?redirect_uri=${encodeURIComponent(redirect)}`, { expectedState: 'state-1' });
  await tick();
  assert.deepEqual(standIn.opened, [`https://network.example/authorize?redirect_uri=${encodeURIComponent(`http://127.0.0.1:${SOCIAL_REDIRECT_PORT}/callback`)}`]);
  standIn.redirect('the-code', 'state-1');
  assert.deepEqual(await signIn, { code: 'the-code', redirectUri: `http://127.0.0.1:${SOCIAL_REDIRECT_PORT}/callback` });
  await tick();
  assert.equal(standIn.listeners.size, 0);
});

test("a browser that doesn't open leaves the port free for the next sign-in", async () => {
  standIn.openFails = true;
  const failed = await rejection(signInInBrowser(() => 'https://network.example/authorize', { expectedState: 's' }));
  assert.equal(failed.message, "Sign-in didn't finish. Try again");
  await tick();
  assert.equal(standIn.listeners.size, 0, 'the listener was closed');
  // The next try starts at once rather than finding the port taken.
  standIn.openFails = false;
  const next = signInInBrowser(() => 'https://network.example/authorize', { expectedState: 's2' });
  await tick();
  standIn.redirect('code-2', 's2');
  assert.equal((await next).code, 'code-2');
});

test("a sign-in left waiting makes way for a new one, and ending late doesn't close the new one's listener", async () => {
  const first = signInInBrowser(() => 'https://network.example/first', { expectedState: 'a' });
  const firstEnded = rejection(first);
  await tick();
  // The person closed that dialog without finishing and pressed Connect again.
  const second = signInInBrowser(() => 'https://network.example/second', { expectedState: 'b' });
  assert.equal((await firstEnded).message, 'Sign-in was cancelled');
  await tick();
  await tick();
  assert.equal(standIn.listeners.size, 1, "the second sign-in's listener is still open");
  standIn.redirect('code-b', 'b');
  assert.equal((await second).code, 'code-b');
});

test('a port another program holds says so', async () => {
  // Another program: a listener the app itself never started, which cancel can't remove.
  standIn.invoke = (async (command: string, args: Record<string, unknown>) => {
    if (command === 'abs_oauth_start') throw `port ${args.port} is in use by another program, so sign-in can't start: Address already in use (os error 48)`;
    return null;
  }) as StandIn['invoke'];
  const failed = await rejection(signInInBrowser(() => 'https://network.example/authorize', { expectedState: 's' }));
  assert.equal(failed.message, `Another program is using port ${SOCIAL_REDIRECT_PORT}. Close it and try again`);
});

test('stopping a sign-in closes its listener', async () => {
  const stop = new AbortController();
  const signIn = rejection(signInInBrowser(() => 'https://network.example/authorize', { expectedState: 's', signal: stop.signal }));
  await tick();
  stop.abort();
  assert.equal((await signIn).message, 'Sign-in was cancelled');
  assert.equal(standIn.listeners.size, 0);
});
