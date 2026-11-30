// Sync to the app's own server (src/lib/cloud/syncRemote.ts): a sync keeps
// the sign-in it started with for every request, so one that started as one
// account never writes as another signed in halfway through (the fifth
// outside audit), and a sign-in that stopped working drops only itself.

import { next, requests } from './helpers/discoverBox';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { serverSyncRemote } from '@/lib/cloud/syncRemote';
import { getDiscoverSession, setDiscoverSession, type DiscoverSession } from '@/lib/discover/session';
import { SyncSignInError } from '@/lib/sync/types';

const person = (token: string, accountId: string, name: string): DiscoverSession => ({
  token,
  provider: 'github',
  accountId,
  viewer: { id: `user-${accountId}`, handle: name.toLowerCase(), name, followers: 0 },
});

test('a sync that started as one account writes as that account, even when another signs in halfway', async () => {
  setDiscoverSession(person('token-a', 'a', 'Person A'));
  const remote = await serverSyncRemote('social');
  assert.ok(remote);
  assert.equal(remote.owner, 'server:github:a');
  // Somebody else signs in while the sync runs.
  setDiscoverSession(person('token-b', 'b', 'Person B'));
  const folder = await remote.read('social');
  assert.ok(folder);
  await folder.writeDocument('device-c1.json', { formatVersion: 1, device: 'c1', tables: {} });
  assert.deepEqual(
    requests.map((request) => [request.method, request.authorization]),
    [
      ['GET', 'Bearer token-a'],
      ['POST', 'Bearer token-a'],
    ]
  );
  // What it wrote is kept by the box's time for it, so reading it back downloads nothing.
  const before = requests.length;
  assert.deepEqual(await folder.readDocument('device-c1.json'), { formatVersion: 1, device: 'c1', tables: {} });
  assert.equal(requests.length, before);
});

test("a sign-in the box turns down is dropped only if it is still the one signed in", async () => {
  setDiscoverSession(person('token-a', 'a', 'Person A'));
  const remote = await serverSyncRemote('social');
  assert.ok(remote);
  // The first read is the answer that made the remote; the next one asks the box.
  await remote.read('social');
  setDiscoverSession(person('token-b', 'b', 'Person B'));
  next.status = 401;
  await assert.rejects(remote.read('social'), SyncSignInError);
  // Person B's sign-in stays.
  assert.equal(getDiscoverSession()?.token, 'token-b');
  // Turned down while still signed in: dropped.
  const own = await serverSyncRemote('social');
  assert.ok(own);
  await own.read('social');
  next.status = 401;
  await assert.rejects(own.read('social'), SyncSignInError);
  assert.equal(getDiscoverSession(), null);
});
