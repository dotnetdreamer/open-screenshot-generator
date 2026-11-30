// The Social view's own Dexie database, beside the project database rather
// than inside it: nothing here belongs to a project, so a project export, a
// cloud save or a version snapshot never carries an account's token or the
// posting calendar, and a change here never puts a migration in front of
// somebody's designs.
//
// The bytes of each file sit in a table of their own (`blobs`), so listing
// the media library, or the posts that use it, never reads a video.
//
// Only code loaded with the Social view (or the sender, when a post is due)
// imports this file.

import Dexie, { type Table } from 'dexie';
import { LOCAL_CHANGE_EVENT } from './syncState';
import { socialKeyOf } from './syncRules';
import { nextSyncStamp, sawSyncStamp } from '@/lib/sync/clock';
import { syncDevice } from '@/lib/sync/device';
import type {
  AccountGroup,
  AccountSecrets,
  Delivery,
  FollowerDay,
  MediaItem,
  Plug,
  PostStat,
  PostTemplate,
  SocialAccount,
  SocialNotice,
  SocialPost,
  VaultItem,
  Workspace,
} from './types';

/** A media item without its bytes, which live in `blobs`. */
export type MediaRow = Omit<MediaItem, 'blob'>;

export interface BlobRow {
  id: string;
  blob: Blob;
}

export interface MetaRow {
  key: string;
  value: unknown;
}

/** A row deleted here, so a sync deletes it on the person's other computers too (src/lib/social/sync.ts). */
export interface TombstoneRow {
  /** `${table}\u0000${id}` */
  key: string;
  table: string;
  id: string;
  at: number;
}

/**
 * The tables that sync. Sign-ins (`secrets`) never leave the computer, and
 * the files' bytes (`blobs`) travel apart from the rows, as blobs.
 */
export const SYNCED_TABLES = ['workspaces', 'groups', 'accounts', 'posts', 'deliveries', 'media', 'templates', 'vault', 'plugs', 'notices', 'stats', 'followers', 'meta'] as const;
export type SyncedTable = (typeof SYNCED_TABLES)[number];

/** A row a sync writes carries this, so the hooks keep the time it last changed on the computer it came from. */
export const FROM_SYNC = '__fromSync';
/** Rows a sync is deleting right now (`${table}\u0000${key}`): it notes those deletions itself, with their own times. */
export const syncDeleting = new Set<string>();

let notedDeletions: TombstoneRow[] = [];
let noteTimer: ReturnType<typeof setTimeout> | undefined;
let changeQueued = false;

/** When a row was deleted in this window, while its deletion is still on its way to `tombstones`. */
export function deletionOnItsWay(table: string, id: string): number | undefined {
  const key = `${table}\u0000${id}`;
  let at: number | undefined;
  for (const row of notedDeletions) if (row.key === key && (at === undefined || row.at > at)) at = row.at;
  return at;
}

const stampOfRow = (row: unknown) => (row && typeof (row as { syncAt?: unknown }).syncAt === 'number' ? (row as { syncAt: number }).syncAt : undefined);

/** Tells the sync port something changed here, once for a run of writes. A sync's own writes don't count. */
function changedHere(): void {
  if (changeQueued || typeof window === 'undefined') return;
  changeQueued = true;
  setTimeout(() => {
    changeQueued = false;
    window.dispatchEvent(new Event(LOCAL_CHANGE_EVENT));
  }, 0);
}

/**
 * Every write to a synced table stamps the row with when it changed
 * (`syncAt`, from the sync clock: never before the version it replaces) and
 * the computer that changed it (`syncBy`), and every delete is noted in
 * `tombstones`, without any of the code that writes knowing about sync. A
 * sync's own writes keep both as they came, and the clock notes their stamps.
 * `syncBy` is how a sync tells the sending computer's record of a send from an
 * older copy (syncRules.guardPlan).
 */
function watchForSync(db: SocialDatabase, name: SyncedTable): void {
  const table = db.table(name);
  // Of `meta`, only the rows that travel (syncRules.socialKeyOf): this computer's settings never start a sync.
  const travels = (key: unknown) => name !== 'meta' || socialKeyOf('meta', { key }) !== null;
  table.hook('creating', (key, row: Record<string, unknown>) => {
    if (row[FROM_SYNC] === true) {
      delete row[FROM_SYNC];
      sawSyncStamp(row.syncAt);
      return;
    }
    if (!travels(key ?? row.key)) return;
    row.syncAt = nextSyncStamp();
    row.syncBy = syncDevice();
    changedHere();
  });
  table.hook('updating', (changes: object, key: unknown, current: unknown) => {
    // Only a sync's own write says true. A row a sync wrote keeps the marker's key, emptied, so a later save
    // here that replaces the whole row shows it in its changes as removed: that is a change made here.
    if ((changes as Record<string, unknown>)[FROM_SYNC] === true) {
      sawSyncStamp((changes as Record<string, unknown>).syncAt);
      return { [FROM_SYNC]: undefined };
    }
    if (!travels(key)) return undefined;
    changedHere();
    return { syncAt: nextSyncStamp(stampOfRow(current)), syncBy: syncDevice() };
  });
  table.hook('deleting', function (this: { onsuccess?: () => void }, key: unknown, current: unknown) {
    const id = String(key);
    if (syncDeleting.has(`${name}\u0000${id}`) || !travels(key)) return;
    // After the version it deletes, so it takes that version out on the other computers too.
    const at = nextSyncStamp(stampOfRow(current));
    this.onsuccess = () => {
      changedHere();
      notedDeletions.push({ key: `${name}\u0000${id}`, table: name, id, at });
      // Written apart from the delete's own transaction, which needn't include this table. Each stays in
      // `notedDeletions` until it is written, so a sync writing meanwhile still sees it (deletionOnItsWay).
      noteTimer ??= setTimeout(() => {
        noteTimer = undefined;
        const rows = notedDeletions.slice();
        const written = () => {
          notedDeletions = notedDeletions.filter((row) => !rows.includes(row));
        };
        void db.tombstones.bulkPut(rows).then(written, (error: unknown) => {
          written();
          console.error('Social: a deletion could not be noted for sync', error);
        });
      }, 0);
    };
  });
}

export class SocialDatabase extends Dexie {
  workspaces!: Table<Workspace, string>;
  groups!: Table<AccountGroup, string>;
  accounts!: Table<SocialAccount, string>;
  secrets!: Table<AccountSecrets, string>;
  posts!: Table<SocialPost, string>;
  deliveries!: Table<Delivery, string>;
  media!: Table<MediaRow, string>;
  blobs!: Table<BlobRow, string>;
  templates!: Table<PostTemplate, string>;
  vault!: Table<VaultItem, string>;
  plugs!: Table<Plug, string>;
  notices!: Table<SocialNotice, string>;
  stats!: Table<PostStat, string>;
  followers!: Table<FollowerDay, string>;
  meta!: Table<MetaRow, string>;
  tombstones!: Table<TombstoneRow, string>;

  constructor() {
    super('OpenScreenshotGeneratorSocial');
    this.version(1).stores({
      workspaces: 'id',
      groups: 'id, workspaceId',
      accounts: 'id, workspaceId, network',
      secrets: 'accountId',
      posts: 'id, workspaceId, state, at',
      deliveries: 'id, postId, workspaceId, accountId, status, pendingAt',
      media: 'id, workspaceId, createdAt',
      blobs: 'id',
      templates: 'id, workspaceId',
      vault: 'id, workspaceId',
      plugs: 'id, workspaceId, accountId',
      notices: 'id, workspaceId, createdAt, postId',
      stats: 'key, accountId, workspaceId, postedAt',
      followers: 'key, accountId',
      meta: 'key',
    });
    // Sync: deletions are remembered, so the person's other computers make them too.
    this.version(2).stores({ tombstones: 'key, at' });
    for (const name of SYNCED_TABLES) watchForSync(this, name);
  }
}

let instance: SocialDatabase | null = null;

export function socialDb(): SocialDatabase {
  if (!instance) instance = new SocialDatabase();
  return instance;
}

export function newId(prefix: string): string {
  const random =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${random}`;
}

export function deliveryId(postId: string, runAt: number, accountId: string): string {
  return `${postId}|${runAt}|${accountId}`;
}
