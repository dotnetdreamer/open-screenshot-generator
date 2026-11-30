// Social sync's rules, pure so they are tested apart from any place or
// database. sync.ts reads the database, asks these, and writes.

import { mergeDocuments, type DeviceDocument, type MergePlan, type SyncedRow, type Tombstone } from '@/lib/sync/records';

export const SOCIAL_NAMESPACE = 'social';

/**
 * The computer that sends a workspace's posts, in a `meta` row of its own:
 * a change to the workspace (its name, its times) never overwrites it.
 */
export const senderKey = (workspaceId: string) => `sender:${workspaceId}`;
/** Another computer asking to send a workspace's posts from now on, in `meta`. */
export const handoverKey = (workspaceId: string) => `handover:${workspaceId}`;

export interface Sender {
  device: string;
  /** What the person knows it as: "Mac, desktop app". */
  name: string;
  /** When it started sending. A handover names this, so it answers only the sender it was meant for. */
  since: number;
}

export interface Handover {
  device: string;
  name: string;
  at: number;
  /** The `since` of the sender it asks to take over from. */
  from: number;
}

/** The `meta` rows that travel: which Page holds pictures, who sends, who asked to. The rest is this computer's own. */
const SHARED_META = ['pictureHost:', 'sender:', 'handover:'];

/** A row's key in its table, or null for a row that doesn't travel. */
export function socialKeyOf(table: string, row: SyncedRow): string | null {
  if (table === 'stats' || table === 'followers') return typeof row.key === 'string' ? row.key : null;
  if (table === 'meta') return typeof row.key === 'string' && SHARED_META.some((prefix) => (row.key as string).startsWith(prefix)) ? row.key : null;
  return typeof row.id === 'string' ? row.id : null;
}

/**
 * Whether this computer sends a workspace's posts: only the computer named
 * as its sender, so two never post the same thing twice. A workspace that
 * names none (it never synced) is sent from wherever it is. Turning sync off
 * doesn't change who sends: this computer still holds the other one's posts,
 * and would post them again. Only a handover moves it.
 */
export function sendsHere(sender: Pick<Sender, 'device'> | undefined, device: string): boolean {
  return !sender || sender.device === device;
}

/**
 * What this computer does about who sends, at a sync: it names itself the
 * sender of each workspace that names nobody, and hands a workspace it sends
 * over to the computer that asked. The sync runs under the sender's lock, so
 * nothing of its own is on its way then, and the same sync writes every
 * delivery it made: the new sender starts knowing all of them.
 */
export function senderChanges(workspaceIds: string[], senders: Map<string, Sender>, handovers: Map<string, Handover>, device: string): { claim: string[]; handOver: Array<{ workspaceId: string; to: Handover }> } {
  const claim: string[] = [];
  const handOver: Array<{ workspaceId: string; to: Handover }> = [];
  for (const id of workspaceIds) {
    const sender = senders.get(id);
    if (!sender) {
      claim.push(id);
      continue;
    }
    const asked = handovers.get(id);
    if (sender.device === device && asked && asked.device !== device && asked.from === sender.since) handOver.push({ workspaceId: id, to: asked });
  }
  return { claim, handOver };
}

/** Whether this computer asked to send a workspace's posts and is waiting for the computer that sends them to hand over. */
export function waitingForHandover(sender: Sender | undefined, handover: Handover | undefined, device: string): boolean {
  return !!sender && sender.device !== device && !!handover && handover.device === device && handover.from === sender.since;
}

/**
 * An account's sign-in on this computer: whether the network still takes it
 * and when it runs out. Each computer signs in on its own, so these stay on
 * it: one computer's fresh token mustn't hide that another's runs out.
 */
const ACCOUNT_LOCAL_FIELDS = ['status', 'statusReason', 'expiresAt'] as const;

/** A row as it goes into this computer's document. */
export function sharedPart(table: string, row: SyncedRow): SyncedRow {
  if (table !== 'accounts') return row;
  const shared = { ...row };
  for (const field of ACCOUNT_LOCAL_FIELDS) delete shared[field];
  return shared;
}

/** A row from elsewhere as it's written here: with this computer's own sign-in state, or a fresh one. */
export function withLocalPart(table: string, incoming: SyncedRow, here: SyncedRow | undefined): SyncedRow {
  if (table !== 'accounts') return incoming;
  const row: SyncedRow = { ...incoming, status: here?.status ?? 'ok' };
  for (const field of ['statusReason', 'expiresAt'] as const) {
    if (here?.[field] !== undefined) row[field] = here[field];
    else delete row[field];
  }
  return row;
}

/** What a change to a post can differ in without the person having changed it: sync's stamps, how far it was sent, its block's height on the calendar. */
const NOT_A_CHANGE = new Set(['syncAt', 'syncBy', 'sentThrough', 'length']);

/** How far a send got: what went out, or may have, outranks a try. */
const PROGRESS: Record<string, number> = { posted: 3, unsure: 2, sending: 1 };
const progress = (row: SyncedRow) => PROGRESS[String(row.status)] ?? 0;

/**
 * The version of a row that wins a merge whatever the stamps say
 * (records.mergeDocuments): a delivery that went out. Nothing ever moves one
 * back, so a copy that says otherwise is older, however it is stamped.
 */
export function socialRankOf(table: string, row: SyncedRow): number {
  return table === 'deliveries' && row.status === 'posted' ? 1 : 0;
}

/** Every other computer's document merged with this computer's Social rows, by Social's keys and ranks. */
export function mergeSocial(local: { tables: Record<string, SyncedRow[]>; deleted: Tombstone[] }, others: DeviceDocument[]): MergePlan {
  return mergeDocuments(local, others, socialKeyOf, socialRankOf);
}

export interface GuardedPlan {
  put: Record<string, SyncedRow[]>;
  remove: Record<string, string[]>;
  /** Rows kept as they are here against a change made elsewhere: stamped now, so this version wins there too. */
  restamp: Record<string, string[]>;
  /** One-off posts that had gone out when a change made elsewhere reached them. */
  late: string[];
}

const numberOr = (value: unknown, fallback: number) => (typeof value === 'number' ? value : fallback);
const meaningful = (row: SyncedRow) => JSON.stringify(Object.fromEntries(Object.entries(row).filter(([field]) => !NOT_A_CHANGE.has(field)).sort(([a], [b]) => a.localeCompare(b))));

/**
 * The merge's changes, checked against what only the computer that sends a
 * workspace knows: what went out. Another computer's copy can be minutes
 * old, and a change made on it then would undo a send.
 *
 * Every row says which computer last wrote it (`syncBy`, db.ts). A
 * workspace's deliveries are written only where its posts are sent, so the
 * record to believe is the one its sender wrote: the sender before this merge,
 * which is still the computer that handed over when a handover arrives with
 * its last records.
 *
 * - A delivery from elsewhere is taken when its sender wrote it, when it got
 *   further (what went out, or may have, beats a try, from anyone), or when
 *   nobody sent the workspace before. Otherwise the copy here stays. One that
 *   went out here never takes a copy that says it didn't, from anyone: that
 *   copy is older, whatever its stamp says.
 * - A delivery deleted elsewhere while its post stays, and not failed, stays
 *   on the computer that sends: something went out, or may have.
 * - A one-off post that went out, is going out or may have can't change on
 *   the computer that sends, as a save there wouldn't let it (refusalToSave):
 *   a change made elsewhere, by anyone but its sender, is turned down whole.
 * - How far a post was sent (`sentThrough`) only moves on.
 *
 * `senderBefore` and `senderAfter` name the computer that sends a workspace
 * before and after this merge. `posts` and `deliveries` are this computer's
 * rows as they are now.
 */
export function guardPlan(input: {
  put: Record<string, SyncedRow[]>;
  remove: Record<string, string[]>;
  posts: SyncedRow[];
  deliveries: SyncedRow[];
  device: string;
  senderBefore: (workspaceId: string) => string | undefined;
  senderAfter: (workspaceId: string) => string | undefined;
  now: number;
}): GuardedPlan {
  const { now, device } = input;
  const put: Record<string, SyncedRow[]> = { ...input.put };
  const remove: Record<string, string[]> = { ...input.remove };
  const restamp: Record<string, string[]> = {};
  const late: string[] = [];
  const keep = (table: string, id: string) => {
    const ids = (restamp[table] ??= []);
    if (!ids.includes(id)) ids.push(id);
  };
  const sendsHere = (workspaceId: string) => input.senderAfter(workspaceId) === device;
  const posts = new Map(input.posts.map((row) => [String(row.id), row]));
  const deliveries = new Map(input.deliveries.map((row) => [String(row.id), row]));
  const postsGoing = new Set(remove.posts ?? []);

  const taken: SyncedRow[] = [];
  if (put.deliveries) {
    put.deliveries = put.deliveries.filter((incoming) => {
      const here = deliveries.get(String(incoming.id));
      const workspace = String(here?.workspaceId ?? incoming.workspaceId);
      const sender = input.senderBefore(workspace);
      const backwards = !!here && socialRankOf('deliveries', here) > socialRankOf('deliveries', incoming);
      if (!backwards && (!here || sender === undefined || incoming.syncBy === sender || progress(incoming) > progress(here))) {
        taken.push(incoming);
        return true;
      }
      if (sendsHere(workspace)) keep('deliveries', String(here.id));
      return false;
    });
  }

  if (remove.deliveries) {
    remove.deliveries = remove.deliveries.filter((id) => {
      const here = deliveries.get(id);
      if (!here || here.status === 'failed' || !sendsHere(String(here.workspaceId))) return true;
      if (postsGoing.has(String(here.postId)) || !posts.has(String(here.postId))) return true;
      keep('deliveries', id);
      return false;
    });
  }

  // What went out, or may have, by what this computer will have once the merge is written.
  const wentOut = new Set([...input.deliveries.filter((row) => !taken.some((next) => next.id === row.id)), ...taken].filter((row) => row.status !== 'failed').map((row) => String(row.postId)));
  if (put.posts) {
    put.posts = put.posts.flatMap((incoming) => {
      const here = posts.get(String(incoming.id));
      if (!here) return [incoming];
      const workspace = String(here.workspaceId);
      if (!here.repeat && wentOut.has(String(here.id)) && sendsHere(workspace) && incoming.syncBy !== input.senderBefore(workspace)) {
        if (meaningful(here) !== meaningful(incoming)) late.push(String(here.id));
        keep('posts', String(here.id));
        return [];
      }
      const through = Math.max(numberOr(here.sentThrough, -Infinity), numberOr(incoming.sentThrough, -Infinity));
      if (through <= numberOr(incoming.sentThrough, -Infinity)) return [incoming];
      return [{ ...incoming, sentThrough: through, syncAt: now, syncBy: device }];
    });
  }

  return { put, remove, restamp, late };
}

/** A workspace's own rows, by the field that ties them to it. */
const OWNED: Record<string, string> = { groups: 'workspaceId', accounts: 'workspaceId', posts: 'workspaceId', media: 'workspaceId', templates: 'workspaceId', vault: 'workspaceId', plugs: 'workspaceId' };

/**
 * The untouched workspace every computer starts with: nothing in it but its
 * name. On a first sync, when the person's other computers already have
 * workspaces, it is let go rather than shown as a second "My workspace".
 */
export function untouchedWorkspaces(tables: Record<string, SyncedRow[]>): string[] {
  const workspaces = tables.workspaces ?? [];
  return workspaces
    .filter((workspace) => {
      const id = workspace.id;
      if (Array.isArray(workspace.slots) && workspace.slots.length > 0) return false;
      if (workspace.logo) return false;
      return Object.entries(OWNED).every(([table, field]) => !(tables[table] ?? []).some((row) => row[field] === id));
    })
    .map((workspace) => String(workspace.id));
}

/**
 * Which files come down in this sync, in order, within `budget` bytes. The
 * first always does, so a file bigger than the budget still comes, in a sync
 * of its own; the rest come with the next ones. A file that failed before
 * (`failures`, by id: how many times running) waits behind the ones that
 * didn't, fewest failures first, so one that keeps failing never holds up the
 * files behind it.
 */
export function filesToFetch(files: Array<{ id: string; size: number }>, budget: number, failures: ReadonlyMap<string, number> = new Map()): string[] {
  const failed = (id: string) => failures.get(id) ?? 0;
  const ordered = files.map((file, index) => ({ file, index })).sort((a, b) => failed(a.file.id) - failed(b.file.id) || a.index - b.index);
  const picked: string[] = [];
  let left = budget;
  for (const { file } of ordered) {
    if (picked.length > 0 && file.size > left) continue;
    picked.push(file.id);
    left -= file.size;
  }
  return picked;
}

/** What this computer last wrote as its document: for which account, digests of what it said and of the copy it replaced, and when. */
export interface LastWrite {
  owner: string;
  said: string;
  replaced: string | null;
  at: number;
}

/** How long after a write GitHub's list can still name the copy that write replaced. */
const LIST_CATCH_UP = 60_000;

/**
 * Whether this computer writes its document now: when the place's copy
 * (`there`, a digest, null when missing or unreadable) says something other
 * than this computer does (`said`). Not while that copy is the one this
 * computer's last write replaced, under a minute ago, with nothing new here
 * since: GitHub's list can name the replaced copy for a few seconds after a
 * write, and each write is a revision kept for good. A write that was called
 * off and landed later never looks like that copy, so it is put right at once.
 */
export function writesDocument(input: { owner: string; said: string; there: string | null; last: LastWrite | null; now: number }): boolean {
  const { owner, said, there, last, now } = input;
  if (said === there) return false;
  return !(last && last.owner === owner && last.said === said && last.replaced === there && now - last.at < LIST_CATCH_UP);
}

export interface FilePlan {
  /** Media whose bytes this computer has and the place doesn't: sent. */
  send: string[];
  /** Media the rows name, whose bytes the place has and this computer doesn't: fetched. */
  fetch: string[];
  /** Blobs in the place that no row anywhere names any more: taken out. */
  remove: string[];
  /** Media too big for the place, or past its file count: they stay on the computer they're on. */
  kept: string[];
}

/**
 * Which files go where. `media` is every media row after the merge, `here`
 * the ids whose bytes this computer has, `there` the place's blob keys, and
 * `named` every media id any computer's document names (this one's included),
 * so a file only one computer still uses is never taken out from under it.
 */
export function planFiles(input: { media: Array<{ id: string; size: number }>; here: Set<string>; there: Set<string>; named: Set<string>; maxBytes: number; maxCount: number }): FilePlan {
  const send: string[] = [];
  const kept: string[] = [];
  let count = input.there.size;
  for (const row of input.media) {
    if (!input.here.has(row.id) || input.there.has(row.id)) continue;
    if (row.size > input.maxBytes || count >= input.maxCount) {
      kept.push(row.id);
      continue;
    }
    send.push(row.id);
    count += 1;
  }
  const fetch = input.media.filter((row) => !input.here.has(row.id) && input.there.has(row.id)).map((row) => row.id);
  const remove = [...input.there].filter((key) => !input.named.has(key));
  return { send, fetch, remove, kept };
}
