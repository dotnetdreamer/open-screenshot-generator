// Keeping Social the same on every computer the person signs in on, through
// their Google Drive or GitHub, or the app's cloud when it is on
// (src/lib/sync picks). Each computer writes one document with every row it
// has and reads everybody else's (src/lib/sync/records.ts): the newest change
// to each row wins, deletions included. The files' bytes travel as blobs,
// within what the place holds.
//
// Some things never travel: account sign-ins and how each one stands, which
// stay on the computer they were made on, and the choice of which workspace
// is on screen. And one computer per workspace sends its posts
// (syncRules.sendsHere): the first to sync names itself, and another takes
// over only when it hands over, so no post goes out from two. That computer
// also has the last word on what went out (syncRules.guardPlan).
//
// A sync talks to the place without the sender's lock, so a slow place never
// holds up a post, and every request has a deadline that calls it off. Only
// the part that writes here, from what was read, runs under the lock, so it
// never interleaves with a send. One sync runs at a time across tabs.
//
// Social here belongs to the account it was first kept with, from the moment
// a sync with it first moves anything. Signed in to another, a sync waits for
// the person to say it may copy it there.

import { AccountAuthError } from '@/lib/account';
import { SyncTimeoutError, currentSyncRemote, deviceOfDocument, documentName, loadComputerName, nextSyncStamp, readDocument, sawSyncStamp, stillWritten, syncDevice, syncDeviceName, within, SyncRefusedError, SyncSignInError, type DeviceDocument, type MergePlan, type SyncFolder, type SyncRemote, type SyncedRow, type Tombstone } from '@/lib/sync';
import { FROM_SYNC, SYNCED_TABLES, deletionOnItsWay, socialDb, syncDeleting, type MediaRow, type MetaRow, type SocialDatabase } from './db';
import { announceSocial } from './events';
import { addNotice, refreshPort } from './sender';
import { filesInUse } from './store';
import { SOCIAL_NAMESPACE, filesToFetch, guardPlan, handoverKey, mergeSocial, planFiles, senderChanges, senderKey, sharedPart, socialKeyOf, untouchedWorkspaces, withLocalPart, writesDocument, type Handover, type LastWrite, type Sender } from './syncRules';
import { markSynced, readSyncStatus, setSyncHolder, socialSyncOn, syncHolder, syncedOwner, writeSyncStatus, type SyncStatus } from './syncState';

/** Bytes fetched in one sync at most; the rest come with the next. A bigger file still comes, alone. */
const FETCH_BUDGET = 300 * 1024 * 1024;
/** How long one request to the place may take before the sync stops and tries again later. */
const REQUEST_WAIT = 2 * 60_000;
/** And one file: as long again as it takes at 200 KB a second. */
const fileWait = (bytes: number) => REQUEST_WAIT + (bytes / (200 * 1024)) * 1000;

/** Files that failed to come down, by media id: how many times running. They wait behind the rest (filesToFetch). */
const fetchFailures = new Map<string, number>();

interface LocalRows {
  tables: Record<string, SyncedRow[]>;
  deleted: Tombstone[];
}

/** Every row that travels, as it goes into this computer's document, and every deletion noted here. */
async function readLocal(db: SocialDatabase): Promise<LocalRows> {
  const tables: Record<string, SyncedRow[]> = {};
  for (const name of SYNCED_TABLES) {
    const rows = (await db.table(name).toArray()) as SyncedRow[];
    tables[name] = rows.filter((row) => socialKeyOf(name, row) !== null).map((row) => sharedPart(name, row));
  }
  const deleted = (await db.tombstones.toArray()).map(({ table, id, at }) => ({ table, id, at }));
  return { tables, deleted };
}

/** Whether this computer has anything of its own to sync: more than the untouched workspace it started with. */
function worthSyncing(local: LocalRows): boolean {
  if (local.deleted.length > 0) return true;
  const untouched = new Set(untouchedWorkspaces(local.tables));
  return Object.entries(local.tables).some(([table, rows]) => (table === 'workspaces' ? rows.some((row) => !untouched.has(String(row.id))) : rows.length > 0));
}

/**
 * Writes what a merge brought. A row keeps the time it changed elsewhere, an
 * account keeps this computer's own sign-in state, and a file's bytes or an
 * account's sign-in go with their row. The rows here are read again as they
 * are written (records.stillWritten): one changed here since the merge read
 * them stays as it is now, and one deleted here meanwhile stays deleted, its
 * deletion noted or still on its way. `seen` holds the rows as the merge read
 * them here, by table and key, and `deletedAt` the deletions it knew of.
 */
async function apply(db: SocialDatabase, put: Record<string, SyncedRow[]>, remove: Record<string, string[]>, deletedAt: Map<string, number>, seen: Map<string, Map<string, SyncedRow>>): Promise<void> {
  const names = Array.from(new Set([...Object.keys(put), ...Object.keys(remove)])).filter((name) => (put[name]?.length ?? 0) + (remove[name]?.length ?? 0) > 0);
  if (names.length === 0) return;
  const marked = Object.entries(remove).flatMap(([table, keys]) => keys.map((key) => `${table}\u0000${key}`));
  for (const key of marked) syncDeleting.add(key);
  const tables = [...names.map((name) => db.table(name)), db.tombstones, ...(remove.media?.length ? [db.blobs] : []), ...(remove.accounts?.length ? [db.secrets] : [])];
  try {
    await db.transaction('rw', tables, async () => {
      for (const [name, rows] of Object.entries(put)) {
        if (rows.length === 0) continue;
        const keys = rows.map((row) => socialKeyOf(name, row) as string);
        const current = (await db.table(name).bulkGet(keys)) as Array<SyncedRow | undefined>;
        const noted = await db.tombstones.bulkGet(keys.map((key) => `${name}\u0000${key}`));
        const fresh = rows.flatMap((row, index) => {
          const deleted = [noted[index]?.at, deletionOnItsWay(name, keys[index])].filter((at): at is number => at !== undefined);
          const kept = stillWritten(row, current[index], seen.get(name)?.get(keys[index]), deleted.length > 0 ? Math.max(...deleted) : undefined);
          return kept ? [{ ...withLocalPart(name, row, current[index]), [FROM_SYNC]: true }] : [];
        });
        if (fresh.length > 0) await db.table(name).bulkPut(fresh);
      }
      for (const [name, keys] of Object.entries(remove)) {
        if (keys.length === 0) continue;
        const current = (await db.table(name).bulkGet(keys)) as Array<SyncedRow | undefined>;
        const going = keys.filter((key, index) => {
          const now = current[index];
          return !now || (typeof now.syncAt === 'number' ? now.syncAt : 0) <= (deletedAt.get(`${name}\u0000${key}`) ?? Infinity);
        });
        if (going.length === 0) continue;
        await db.table(name).bulkDelete(going);
        if (name === 'media') await db.blobs.bulkDelete(going);
        if (name === 'accounts') await db.secrets.bulkDelete(going);
      }
    });
  } finally {
    for (const key of marked) syncDeleting.delete(key);
  }
}

const prefixed = async <T>(db: SocialDatabase, prefix: string): Promise<Map<string, T>> =>
  new Map((await db.meta.where('key').startsWith(prefix).toArray()).map((row: MetaRow) => [row.key.slice(prefix.length), row.value as T]));

/** Who sends each workspace, from `meta` rows, with a merge's changes when given. */
function sendersOf(meta: SyncedRow[], plan?: MergePlan): Map<string, Sender> {
  const rows = new Map(meta.map((row) => [String(row.key), row]));
  for (const row of plan?.put.meta ?? []) rows.set(String(row.key), row);
  for (const key of plan?.remove.meta ?? []) rows.delete(key);
  const senders = new Map<string, Sender>();
  for (const [key, row] of rows) if (key.startsWith('sender:')) senders.set(key.slice('sender:'.length), row.value as Sender);
  return senders;
}

/** Names this computer the sender of every workspace that names nobody, and hands over the ones another computer asked for. */
async function settleSenders(db: SocialDatabase): Promise<void> {
  const device = syncDevice();
  const workspaces = await db.workspaces.toArray();
  const senders = await prefixed<Sender>(db, 'sender:');
  const handovers = await prefixed<Handover>(db, 'handover:');
  const { claim, handOver } = senderChanges(workspaces.map((workspace) => workspace.id), senders, handovers, device);
  for (const id of claim) await db.meta.put({ key: senderKey(id), value: { device, name: syncDeviceName(), since: Date.now() } satisfies Sender });
  for (const { workspaceId, to } of handOver) {
    await db.meta.put({ key: senderKey(workspaceId), value: { device: to.device, name: to.name, since: Date.now() } satisfies Sender });
    const workspace = workspaces.find((entry) => entry.id === workspaceId);
    await addNotice(db, { workspaceId, kind: 'sync', title: `Posts in ${workspace?.name ?? 'this workspace'} go out from ${to.name} now`, body: `${to.name} asked to send them. What this computer sent shows in the history there too.` });
  }
  // This computer's name as the others read it, kept up to date: a renamed computer, or a name read from the system since.
  const name = syncDeviceName();
  for (const [workspaceId, sender] of senders) {
    if (sender.device === device && sender.name !== name && !handOver.some((entry) => entry.workspaceId === workspaceId)) await db.meta.put({ key: senderKey(workspaceId), value: { ...sender, name } satisfies Sender });
  }
}

/** Adds deletions to the ones noted here, the newest per row. Never replaces them: one made here during a sync is in the table only. */
async function noteDeletions(db: SocialDatabase, deleted: Tombstone[]): Promise<void> {
  if (deleted.length === 0) return;
  await db.transaction('rw', db.tombstones, async () => {
    const keys = deleted.map((entry) => `${entry.table}\u0000${entry.id}`);
    const known = await db.tombstones.bulkGet(keys);
    const newer = deleted.flatMap((entry, index) => (known[index] && known[index]!.at >= entry.at ? [] : [{ key: keys[index], ...entry }]));
    if (newer.length > 0) await db.tombstones.bulkPut(newer);
  });
}

/**
 * The part of a sync that writes here, from the documents read: under the
 * sender's lock, with this computer's rows read now, so a send or an edit
 * made while the documents came in is part of it. Returns this computer's
 * document as it is afterwards.
 */
async function mergeHere(db: SocialDatabase, remote: SyncRemote, others: DeviceDocument[]): Promise<DeviceDocument> {
  const device = syncDevice();
  // Every stamp that came, so whatever is written here from now on comes after it (src/lib/sync/clock.ts).
  for (const document of others) {
    for (const rows of Object.values(document.tables)) for (const row of rows) sawSyncStamp(row.syncAt);
    for (const entry of document.deleted) sawSyncStamp(entry.at);
  }
  const now = nextSyncStamp();
  const local = await readLocal(db);
  // A first sync here, when the person's other computers already have workspaces: the untouched one this
  // computer started with goes, rather than showing as a second "My workspace" everywhere. Never one the
  // others have: after a first sync that stopped halfway, those came from them.
  if (syncedOwner() !== remote.owner && others.some((document) => (document.tables.workspaces ?? []).length > 0)) {
    const elsewhere = new Set(others.flatMap((document) => (document.tables.workspaces ?? []).map((row) => String(row.id))));
    for (const id of untouchedWorkspaces(local.tables)) if (!elsewhere.has(id)) local.deleted.push({ table: 'workspaces', id, at: now });
  }

  const merged = mergeSocial(local, others);
  const before = sendersOf(local.tables.meta ?? []);
  const after = sendersOf(local.tables.meta ?? [], merged);
  const plan = guardPlan({
    put: merged.put,
    remove: merged.remove,
    posts: local.tables.posts ?? [],
    deliveries: local.tables.deliveries ?? [],
    device,
    senderBefore: (workspaceId) => before.get(workspaceId)?.device,
    senderAfter: (workspaceId) => after.get(workspaceId)?.device,
    now,
  });
  const deletedAt = new Map(merged.deleted.map((entry) => [`${entry.table}\u0000${entry.id}`, entry.at]));
  const seen = new Map(Object.entries(local.tables).map(([table, rows]) => [table, new Map(rows.map((row) => [socialKeyOf(table, row) as string, row]))]));
  // A file another computer let go of stays while this one still uses it (a post here, or a form open
  // here): decided once the rest is written, from the posts as they are then.
  const filesGoing = plan.remove.media ?? [];
  await apply(db, plan.put, { ...plan.remove, media: [] }, deletedAt, seen);
  const inUse = filesGoing.length > 0 ? await filesInUse(db) : new Set<string>();
  await apply(db, {}, { media: filesGoing.filter((id) => !inUse.has(id)) }, deletedAt, seen);
  const restamp = { ...plan.restamp, media: filesGoing.filter((id) => inUse.has(id)) };
  // Kept as they are here: stamped anew (by db.ts, after every stamp that came), so this version wins on the other computers too.
  for (const [table, ids] of Object.entries(restamp)) for (const id of ids) await db.table(table).update(id, { syncAt: nextSyncStamp() });
  for (const postId of plan.late) {
    const post = await db.posts.get(postId);
    if (post) await addNotice(db, { workspaceId: post.workspaceId, kind: 'sync', title: 'A change reached a post after it went out', body: "The change came from another computer that hadn't heard yet, and wasn't used. The post stays as it went out. Use Post again for a copy you can change.", postId });
  }
  await settleSenders(db);
  await noteDeletions(db, merged.deleted);

  const written = await readLocal(db);
  return { formatVersion: 1, device, deviceName: syncDeviceName(), writtenAt: Date.now(), tables: written.tables, deleted: written.deleted };
}

/** Runs `work` under the sender's lock, waiting for a send under way to finish. */
async function underSenderLock<T>(work: () => Promise<T>): Promise<T> {
  const locks = typeof navigator !== 'undefined' ? (navigator as Navigator & { locks?: LockManager }).locks : undefined;
  if (!locks) return work();
  return (await locks.request('osg-social-sender', work)) as T;
}

/** Sends and fetches the files' bytes. One that fails never stops the others; the next sync tries again. */
async function syncFiles(db: SocialDatabase, remote: SyncRemote, folder: SyncFolder, documents: DeviceDocument[], allRead: boolean): Promise<{ kept: number; coming: number }> {
  const media = (await db.media.toArray()) as MediaRow[];
  const byId = new Map(media.map((row) => [row.id, row]));
  const here = new Set((await db.blobs.toCollection().primaryKeys()) as string[]);
  const named = new Set(documents.flatMap((document) => (document.tables.media ?? []).map((row) => String(row.id))));
  const plan = planFiles({ media: media.map((row) => ({ id: row.id, size: row.size })), here, there: folder.blobs, named, maxBytes: remote.maxBlobBytes, maxCount: remote.maxBlobs });
  let kept = plan.kept.length;
  for (const id of plan.send) {
    const row = await db.blobs.get(id);
    if (!row) continue;
    try {
      await within((signal) => folder.putBlob(id, row.blob, signal), fileWait(row.blob.size));
    } catch (error) {
      if (isSignIn(error)) throw error;
      // One the place turns down stays here; one that failed goes up next time.
      console.error('Social sync: a file did not go up', id, error);
      if (error instanceof SyncRefusedError) kept += 1;
    }
  }
  const wanted = plan.fetch.flatMap((id) => {
    const row = byId.get(id);
    return row ? [{ id, size: row.size }] : [];
  });
  const now = filesToFetch(wanted, FETCH_BUDGET, fetchFailures);
  let coming = wanted.length - now.length;
  for (const id of now) {
    const row = byId.get(id)!;
    try {
      await db.blobs.put({ id, blob: await within((signal) => folder.getBlob(id, row.type, signal), fileWait(row.size)) });
      fetchFailures.delete(id);
    } catch (error) {
      if (isSignIn(error)) throw error;
      console.error('Social sync: a file did not come down; the next sync tries again', id, error);
      fetchFailures.set(id, (fetchFailures.get(id) ?? 0) + 1);
      coming += 1;
    }
  }
  // Nothing goes while a computer's document couldn't be read: it may still name the file.
  if (allRead && plan.remove.length > 0) await within((signal) => folder.removeBlobs(plan.remove, signal), REQUEST_WAIT);
  return { kept, coming };
}

const WROTE_KEY = 'open-screenshot-generator.social.sync.wrote';

/** This computer's last write of its document (syncRules.writesDocument). */
function lastWrite(): LastWrite | null {
  try {
    const write = JSON.parse(localStorage.getItem(WROTE_KEY) ?? 'null') as LastWrite | null;
    return write && typeof write.owner === 'string' && typeof write.said === 'string' && typeof write.at === 'number' ? write : null;
  } catch {
    return null;
  }
}

function rememberWrite(write: LastWrite): void {
  try {
    localStorage.setItem(WROTE_KEY, JSON.stringify(write));
  } catch {
    // Storage refused: a sync right after this one may write once more than it needs to.
  }
}

/** What a computer's document says, apart from when it was written, as compared between here and the place. */
async function digestOf(document: DeviceDocument): Promise<string> {
  const text = JSON.stringify({ tables: document.tables, deleted: document.deleted, deviceName: document.deviceName });
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * What this computer's document says in the place now, or null when it can't
 * be read there: what this computer last wrote, unless a write that was
 * called off at its deadline landed after a newer one. The place keeps the
 * copy it was last given or sent (SyncFolder.readDocument), so this costs a
 * download only when something else changed it.
 */
async function ownDocumentThere(folder: SyncFolder, name: string): Promise<string | null> {
  if (!folder.documents.includes(name)) return null;
  try {
    const document = readDocument(await within((signal) => folder.readDocument(name, signal), REQUEST_WAIT));
    return document ? await digestOf(document) : null;
  } catch (error) {
    if (isSignIn(error) || error instanceof SyncTimeoutError) throw error;
    console.error("Social sync: this computer's document could not be read back, so it is written again", error);
    return null;
  }
}

function isSignIn(error: unknown): boolean {
  return error instanceof AccountAuthError || error instanceof SyncSignInError;
}

function finish(status: SyncStatus): SyncStatus {
  writeSyncStatus(status);
  return status;
}

function filesMessage(kept: number, coming: number, label: string): string | undefined {
  const parts: string[] = [];
  if (kept > 0) parts.push(`${kept === 1 ? '1 file is' : `${kept} files are`} too big for ${label} and stay${kept === 1 ? 's' : ''} on this computer`);
  if (coming > 0) parts.push(`${coming === 1 ? '1 file comes' : `${coming} files come`} with the next sync`);
  return parts.length > 0 ? parts.join('. ') : undefined;
}

async function run(): Promise<SyncStatus> {
  if (!socialSyncOn()) return finish({ state: 'off' });
  const db = socialDb();
  writeSyncStatus({ ...readSyncStatus(), state: 'syncing' });
  await loadComputerName();
  try {
    const remote = await within((signal) => currentSyncRemote(SOCIAL_NAMESPACE, syncedOwner(), signal), REQUEST_WAIT);
    if (!remote) return finish({ state: 'off', message: 'Sign in to Google Drive or GitHub under Account to keep Social the same on your computers' });
    const holder = syncHolder();
    if (holder && holder.owner !== remote.owner) {
      return finish({ state: 'choose', at: Date.now(), place: remote.label, owner: remote.owner, who: remote.who, before: holder.who, message: `Social on this computer is kept in sync with ${holder.who}. It won't copy to ${remote.who} on ${remote.label} unless you say so` });
    }
    const device = syncDevice();
    const read = await within((signal) => remote.read(SOCIAL_NAMESPACE, signal), REQUEST_WAIT);
    // Nothing to keep yet: no folder is made in the person's storage until there is.
    if (!read && !worthSyncing(await readLocal(db))) return finish({ state: 'done', at: Date.now(), place: remote.label });
    // From here on Social here and this account's are one, before anything moves either way: a sync that
    // stops halfway still has them together, so another account signed in next waits for the person.
    setSyncHolder({ owner: remote.owner, who: remote.who });
    const folder = read ?? (await within((signal) => remote.create(SOCIAL_NAMESPACE, signal), REQUEST_WAIT));

    const others: DeviceDocument[] = [];
    let allRead = true;
    for (const name of folder.documents) {
      const other = deviceOfDocument(name);
      if (!other || other === device) continue;
      try {
        const document = readDocument(await within((signal) => folder.readDocument(name, signal), REQUEST_WAIT));
        if (document) others.push(document);
        else allRead = false;
      } catch (error) {
        if (isSignIn(error) || error instanceof SyncTimeoutError) throw error;
        console.error("Social sync: a computer's document could not be read", name, error);
        allRead = false;
      }
    }
    const ownName = documentName(device);
    const there = await ownDocumentThere(folder, ownName);

    const mine = await underSenderLock(() => mergeHere(db, remote, others));
    markSynced(remote.owner);

    // This computer's document before its files, so no other computer takes a file out that it is about to name.
    // Written when the place's copy says something else, and only then: on GitHub every write is a revision
    // kept for good. Checked against the place rather than against what was last sent, so a write that landed
    // late, over a newer one, is put right here.
    const said = await digestOf(mine);
    if (writesDocument({ owner: remote.owner, said, there, last: lastWrite(), now: Date.now() })) {
      await within((signal) => folder.writeDocument(ownName, mine, signal), REQUEST_WAIT);
      rememberWrite({ owner: remote.owner, said, replaced: there, at: Date.now() });
    }
    const files = await syncFiles(db, remote, folder, [mine, ...others], allRead);

    await refreshPort(db);
    announceSocial();
    return finish({ state: 'done', at: Date.now(), place: remote.label, kept: files.kept, message: filesMessage(files.kept, files.coming, remote.label) });
  } catch (error) {
    if (isSignIn(error)) return finish({ state: 'sign-in', at: Date.now(), message: 'Sign in again under Account to keep Social in sync' });
    console.error('Social sync failed', error);
    return finish({ state: 'failed', at: Date.now(), message: error instanceof SyncRefusedError ? error.message : "Social couldn't sync just now. It tries again in a few minutes" });
  }
}

let running: Promise<SyncStatus> | null = null;

/** Syncs Social now. Calls while one runs wait for it, in this tab and the others. */
export function syncSocial(): Promise<SyncStatus> {
  if (running) return running;
  running = (async () => {
    try {
      const locks = typeof navigator !== 'undefined' ? (navigator as Navigator & { locks?: LockManager }).locks : undefined;
      if (!locks) return await run();
      return (await locks.request('osg-social-sync', () => run())) as SyncStatus;
    } finally {
      running = null;
    }
  })();
  return running;
}

/** Copies Social here to the account signed in now, as the person asked when it waited (`choose`), and syncs. */
export function syncWithThisAccount(owner: string, who: string): Promise<SyncStatus> {
  setSyncHolder({ owner, who });
  return syncSocial();
}

/**
 * Asks the computer that sends a workspace's posts to hand them to this one.
 * It does at its next sync, between sends, and this one starts at the sync
 * after that, knowing everything the other sent.
 */
export async function sendFromHere(workspaceId: string): Promise<SyncStatus> {
  await loadComputerName();
  const db = socialDb();
  const sender = (await db.meta.get(senderKey(workspaceId)))?.value as Sender | undefined;
  const device = syncDevice();
  if (sender && sender.device !== device) {
    await db.meta.put({ key: handoverKey(workspaceId), value: { device, name: syncDeviceName(), at: Date.now(), from: sender.since } satisfies Handover });
    announceSocial();
  }
  return syncSocial();
}

/**
 * Sends a workspace's posts from this computer at once, without waiting for
 * the one that sent them: for when that one is gone for good. While it still
 * runs and can't sync, a post can go out from both.
 */
export async function takeOverSending(workspaceId: string): Promise<SyncStatus> {
  await loadComputerName();
  const db = socialDb();
  await db.meta.put({ key: senderKey(workspaceId), value: { device: syncDevice(), name: syncDeviceName(), since: Date.now() } satisfies Sender });
  announceSocial();
  await refreshPort(db);
  return syncSocial();
}
