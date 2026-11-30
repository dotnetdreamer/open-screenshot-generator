// Where this computer syncs to right now.
//
// The places: the app's cloud when this build has one, the person is signed
// in to it and it keeps synced data (its cloud is switched on); the Google
// Drive or GitHub they connected under Account; nowhere when they are signed
// in to neither.
//
// A computer keeps to the place it last synced with while that place is still
// there (`lastOwner`, the owner it synced as). Otherwise switching the cloud on
// would move a computer signed in to it, while the person's other computer,
// signed in to their own storage only, stayed: two halves that never meet. A
// computer that hasn't synced yet, with both places open to it, goes where
// the person's other computers already are, and to the cloud when none are.

import { getSession, withFreshSession, type AccountSession } from '@/lib/account';
import { githubSyncRemote } from '@/lib/account/providers/github';
import { googleDriveSyncRemote } from '@/lib/account/providers/googleDrive';
import { serverSyncRemote } from '@/lib/cloud/syncRemote';
import type { SyncRemote } from './types';

function ownStorage(session: AccountSession): SyncRemote {
  return session.provider === 'github' ? githubSyncRemote(session) : googleDriveSyncRemote(session);
}

export async function currentSyncRemote(namespace: string, lastOwner?: string | null, signal?: AbortSignal): Promise<SyncRemote | null> {
  const session = getSession();
  const own = async () => (session ? ownStorage(await withFreshSession(session)) : null);
  // The owner the person's own storage syncs as (githubSyncRemote and googleDriveSyncRemote), known without asking it.
  if (session && lastOwner === `${session.provider}:${session.account.id}`) return own();
  const server = await serverSyncRemote(namespace, signal);
  if (!server) return own();
  if (!session || lastOwner === server.owner) return server;
  const storage = await own();
  return storage && (await storage.read(namespace, signal)) ? storage : server;
}

export * from './types';
export * from './records';
export { nextSyncStamp, sawSyncStamp } from './clock';
export { SyncTimeoutError, within } from './deadline';
export { loadComputerName, syncDevice, syncDeviceName } from './device';
