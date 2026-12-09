// The Website view's GitHub sign-in and Cancel: a Cancel that comes while
// GitHub's answer about the token is still being read keeps no token, even
// from a fetch that goes on reading after Stop.

import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { readWebsiteGithub, signInForWebsite } from '@/lib/website/github';
import { AccountCancelledError } from '@/lib/account/types';

const windowDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'window');

afterEach(() => {
  if (windowDescriptor) Object.defineProperty(globalThis, 'window', windowDescriptor);
  else Reflect.deleteProperty(globalThis, 'window');
});

function memoryStorage() {
  const items = new Map<string, string>();
  return {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, String(value)),
    removeItem: (key: string) => void items.delete(key),
  };
}

const user = JSON.stringify({ id: 7, login: 'octo', name: 'Octo Cat' });

test("a Cancel while GitHub's answer about the token is read keeps no token", { timeout: 5_000 }, async () => {
  // The account's sign-in reads the pasted token's owner through window.fetch.
  Object.defineProperty(globalThis, 'window', {
    value: { fetch: async () => new Response(user, { headers: { 'content-type': 'application/json' } }), localStorage: memoryStorage() },
    configurable: true,
  });
  // The token check's answer: headers at once, the body when release() says,
  // and the signal never looked at, as a fetch that misses a Stop would.
  let release!: () => void;
  let readStarted = false;
  const fetchImpl = (async () => {
    const body = new ReadableStream<Uint8Array>({
      async pull(controller) {
        readStarted = true;
        await new Promise<void>((resolve) => (release = resolve));
        controller.enqueue(new TextEncoder().encode(user));
        controller.close();
      },
    });
    return new Response(body, { headers: { 'content-type': 'application/json', 'x-oauth-scopes': 'gist, public_repo' } });
  }) as typeof fetch;
  const stop = new AbortController();
  const signingIn = signInForWebsite({ token: 'ghp_pasted', signal: stop.signal, fetchImpl });
  for (let attempt = 0; attempt < 100 && !readStarted; attempt++) await new Promise((resolve) => setTimeout(resolve, 5));
  assert.ok(readStarted, 'the token check never started reading its answer');
  stop.abort();
  release();
  await assert.rejects(signingIn, AccountCancelledError);
  assert.equal(readWebsiteGithub(), null);
});
