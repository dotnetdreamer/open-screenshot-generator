// The Social view's state and every change it makes, over the database in
// db.ts. The view reads one snapshot (useSocial) of the workspace on screen;
// each change writes Dexie, reads the workspace again, and tells the sender's
// port when the next thing is due.

import { useSyncExternalStore } from 'react';
import { loadConnector } from './connectors';
import { isPageAccount } from './connectors/site';
import type { Board, ConnectedAccount, ConnectorContext } from './connectors/types';
import { newId, socialDb, type MediaRow, type SocialDatabase } from './db';
import { socialFetch } from './http';
import { announceSocial, onSocialChange } from './events';
import { readLibraryFile, editedImage, type LibraryFile } from './mediaPrep';
import { NETWORKS } from './networks';
import { heldMinutes, moveRefusal, nextFreeTimes, refusalToSave, resumeRepeat, scheduleFromAfterSave, sentThroughAfterSave, tidySlots } from './schedule';
import { approvePost, askForApproval, requestChanges, stopAsking } from './approval';
import { editsDropped, filesKeptBy, filesWaitingIn, mediaItemsOf } from './quickEdit';
import { refreshPort } from './sender';
import { handoverKey, senderKey, type Handover, type Sender } from './syncRules';
import { announceNotice } from './senderPort';
import { deviceTimeZone, isTimeZone } from './tz';
import type {
  AccountGroup,
  Delivery,
  ImageEdit,
  NetworkId,
  Plug,
  PostTemplate,
  SocialAccount,
  SocialNotice,
  SocialPost,
  SocialSettings,
  VaultItem,
  WeeklySlot,
  Workspace,
} from './types';
import { mediaFor, takesPost } from './validate';

export interface SocialState {
  loaded: boolean;
  settings: SocialSettings;
  /** The zone the calendar reads in. */
  zone: string;
  workspaces: Workspace[];
  workspace: Workspace | null;
  accounts: SocialAccount[];
  groups: AccountGroup[];
  posts: SocialPost[];
  deliveries: Delivery[];
  media: MediaRow[];
  templates: PostTemplate[];
  vault: VaultItem[];
  plugs: Plug[];
  notices: SocialNotice[];
  /** The Facebook Page that hosts pictures for Instagram and Threads: an id, null for none, undefined for the first Page. */
  pictureHost: string | null | undefined;
  /** Accounts signed in on this computer. Sign-ins never sync, so an account from another computer may not be. */
  signedInHere: string[];
  /** With sync, the computer that sends this workspace's posts (syncRules.ts); none before it ever synced. */
  sender?: Sender;
  /** A computer's request to send them from now on. */
  handover?: Handover;
}

const EMPTY: SocialState = {
  loaded: false,
  settings: { weekStartsOn: 1 },
  zone: 'UTC',
  workspaces: [],
  workspace: null,
  accounts: [],
  groups: [],
  posts: [],
  deliveries: [],
  media: [],
  templates: [],
  vault: [],
  plugs: [],
  notices: [],
  pictureHost: undefined,
  signedInHere: [],
};

let state: SocialState = EMPTY;
const listeners = new Set<() => void>();
let loading: Promise<void> | null = null;
let watching = false;

function emit(next: SocialState): void {
  state = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useSocial(): SocialState {
  return useSyncExternalStore(subscribe, () => state, () => EMPTY);
}

export function getSocial(): SocialState {
  return state;
}

async function readSettings(): Promise<SocialSettings> {
  const row = await socialDb().meta.get('settings');
  const stored = (row?.value ?? {}) as Partial<SocialSettings>;
  return {
    weekStartsOn: stored.weekStartsOn === 0 ? 0 : 1,
    timeZone: stored.timeZone && isTimeZone(stored.timeZone) ? stored.timeZone : undefined,
    activeWorkspaceId: stored.activeWorkspaceId,
  };
}

async function writeSettings(settings: SocialSettings): Promise<void> {
  await socialDb().meta.put({ key: 'settings', value: settings });
}

/** Reads the workspace on screen again. */
async function reload(): Promise<void> {
  const db = socialDb();
  let workspaces = await db.workspaces.orderBy('id').toArray();
  if (workspaces.length === 0) {
    const first: Workspace = { id: newId('ws'), name: 'My workspace', slots: [], createdAt: Date.now() };
    await db.workspaces.put(first);
    workspaces = [first];
  }
  workspaces.sort((a, b) => a.createdAt - b.createdAt);
  const settings = await readSettings();
  const workspace = workspaces.find((entry) => entry.id === settings.activeWorkspaceId) ?? workspaces[0];
  const id = workspace.id;
  const [accounts, groups, posts, deliveries, media, templates, vault, plugs, notices, host, signedIn, sender, handover] = await Promise.all([
    db.accounts.where('workspaceId').equals(id).toArray(),
    db.groups.where('workspaceId').equals(id).toArray(),
    db.posts.where('workspaceId').equals(id).toArray(),
    db.deliveries.where('workspaceId').equals(id).toArray(),
    db.media.where('workspaceId').equals(id).toArray(),
    db.templates.where('workspaceId').equals(id).toArray(),
    db.vault.where('workspaceId').equals(id).toArray(),
    db.plugs.where('workspaceId').equals(id).toArray(),
    db.notices.where('workspaceId').equals(id).reverse().sortBy('createdAt'),
    db.meta.get(`pictureHost:${id}`),
    db.secrets.toCollection().primaryKeys() as Promise<string[]>,
    db.meta.get(senderKey(id)),
    db.meta.get(handoverKey(id)),
  ]);
  accounts.sort((a, b) => a.connectedAt - b.connectedAt);
  media.sort((a, b) => b.createdAt - a.createdAt);
  templates.sort((a, b) => a.name.localeCompare(b.name));
  vault.sort((a, b) => a.name.localeCompare(b.name));
  emit({
    loaded: true,
    settings,
    zone: settings.timeZone ?? deviceTimeZone(),
    workspaces,
    workspace,
    accounts,
    groups,
    posts,
    deliveries,
    media,
    templates,
    vault,
    plugs,
    notices,
    pictureHost: host ? (host.value as string | null) : undefined,
    signedInHere: signedIn,
    sender: sender?.value as Sender | undefined,
    handover: handover?.value as Handover | undefined,
  });
}

export function loadSocial(): Promise<void> {
  if (!watching) {
    watching = true;
    onSocialChange(() => void reload().catch((error) => console.error('Social: reading the database failed', error)));
    // Sign-in windows no account here uses any more (web/cleanup.ts), once a session. Nothing waits on it.
    if (typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window) {
      void socialDb()
        .secrets.toArray()
        .then((rows) => import('./web/cleanup').then(({ forgetUnusedSignIns }) => forgetUnusedSignIns(new Set(rows.map((row) => row.values.profile).filter((profile): profile is string => !!profile)))))
        .catch((error) => console.error('Social: unused sign-in windows could not be tidied', error));
    }
  }
  if (!loading) loading = reload().then(() => refreshPort());
  return loading;
}

/** After a change: read again, tell other tabs, and wake the sender at the right time. */
async function changed(): Promise<void> {
  await reload();
  announceSocial();
  await refreshPort();
}

function workspaceId(): string {
  const id = state.workspace?.id;
  if (!id) throw new Error('The Social view is still opening');
  return id;
}

// Settings

export async function updateSettings(patch: Partial<SocialSettings>): Promise<void> {
  await writeSettings({ ...state.settings, ...patch });
  await changed();
}

/**
 * Whether a connected Facebook Page can hold pictures for Instagram and Threads
 * right now: one is signed in and Settings hasn't turned
 * it off. The sender checks the same at send time (pictureHost in sender.ts).
 */
export function canHostPictures(snapshot: SocialState = state): boolean {
  return snapshot.pictureHost !== null && snapshot.accounts.some((account) => isPageAccount(account) && account.status === 'ok');
}

export { isPageAccount };

export async function setPictureHost(accountId: string | null | undefined): Promise<void> {
  const key = `pictureHost:${workspaceId()}`;
  if (accountId === undefined) await socialDb().meta.delete(key);
  else await socialDb().meta.put({ key, value: accountId });
  await changed();
}

// Workspaces

export async function createWorkspace(name: string, logo?: string): Promise<string> {
  const workspace: Workspace = { id: newId('ws'), name: name.trim() || 'New workspace', logo, slots: [], createdAt: Date.now() };
  await socialDb().workspaces.put(workspace);
  await writeSettings({ ...state.settings, activeWorkspaceId: workspace.id });
  await changed();
  return workspace.id;
}

export async function switchWorkspace(id: string): Promise<void> {
  await writeSettings({ ...state.settings, activeWorkspaceId: id });
  await changed();
}

export async function updateWorkspace(id: string, patch: Partial<Pick<Workspace, 'name' | 'logo' | 'agentsNeedApproval'>>): Promise<void> {
  await socialDb().workspaces.update(id, patch);
  await changed();
}

/** Deletes a workspace with everything in it. The last one stays. */
export async function deleteWorkspace(id: string): Promise<void> {
  const db = socialDb();
  if ((await db.workspaces.count()) <= 1) throw new Error('Keep at least one workspace');
  const accountIds = (await db.accounts.where('workspaceId').equals(id).primaryKeys()) as string[];
  const mediaIds = (await db.media.where('workspaceId').equals(id).primaryKeys()) as string[];
  await db.transaction('rw', [db.workspaces, db.accounts, db.secrets, db.groups, db.posts, db.deliveries, db.media, db.blobs, db.templates, db.vault, db.plugs, db.notices, db.stats, db.followers, db.meta], async () => {
    await db.workspaces.delete(id);
    await db.accounts.where('workspaceId').equals(id).delete();
    await db.secrets.bulkDelete(accountIds);
    await db.groups.where('workspaceId').equals(id).delete();
    await db.posts.where('workspaceId').equals(id).delete();
    await db.deliveries.where('workspaceId').equals(id).delete();
    await db.media.where('workspaceId').equals(id).delete();
    await db.blobs.bulkDelete(mediaIds);
    await db.templates.where('workspaceId').equals(id).delete();
    await db.vault.where('workspaceId').equals(id).delete();
    await db.plugs.where('workspaceId').equals(id).delete();
    await db.notices.where('workspaceId').equals(id).delete();
    await db.stats.where('workspaceId').equals(id).delete();
    for (const accountId of accountIds) await db.followers.where('accountId').equals(accountId).delete();
    await db.meta.bulkDelete([senderKey(id), handoverKey(id), `pictureHost:${id}`]);
  });
  if (state.settings.activeWorkspaceId === id) await writeSettings({ ...state.settings, activeWorkspaceId: undefined });
  await changed();
}

export async function setSlots(slots: WeeklySlot[]): Promise<void> {
  await socialDb().workspaces.update(workspaceId(), { slots: tidySlots(slots) });
  await changed();
}

// Accounts

/**
 * The account, in any workspace, whose sign-in window (web/window.ts) is
 * `profile`, other than `except`. One window holds one account's sign-in;
 * records written before that was checked may still share one.
 */
async function accountWithProfile(profile: string, except?: string): Promise<SocialAccount | undefined> {
  const db = socialDb();
  const row = (await db.secrets.toArray()).find((entry) => entry.values.profile === profile && entry.accountId !== except);
  return row ? db.accounts.get(row.accountId) : undefined;
}

/** Whether another account uses the sign-in window `profile` too, so signing in again must not reuse it. */
export async function siteProfileShared(profile: string, accountId: string): Promise<boolean> {
  return !!(await accountWithProfile(profile, accountId));
}

/**
 * Deletes a sign-in made in a window of the app (web/window.ts) that no
 * account uses any more. Desktop only; on the web there are none. A window
 * another account still uses stays.
 */
async function forgetSiteSignIn(profile: string | undefined): Promise<void> {
  if (!profile || (await accountWithProfile(profile))) return;
  void import('./web/window')
    .then(({ forgetProfile, isProfile }) => (isProfile(profile) ? forgetProfile(profile) : undefined))
    .catch((error) => console.error('Social: an old sign-in window could not be deleted', error));
}

/**
 * Adds an account, or brings an account connected before up to date with its
 * new sign-in. A sign-in window another account uses is refused: posts for
 * one account must never go out from another's sign-in. The look and the
 * write are one transaction, so two connects at once can't both take the same
 * window, nor both add the same account.
 */
export async function addAccount(network: NetworkId, connected: ConnectedAccount): Promise<SocialAccount> {
  const db = socialDb();
  const id = workspaceId();
  const { account, before } = await db.transaction('rw', [db.accounts, db.secrets, db.meta], async () => {
    const existing = (await db.accounts.where('workspaceId').equals(id).toArray()).find((entry) => entry.network === network && entry.remoteId === connected.remoteId);
    const profile = connected.secrets.profile;
    if (profile) {
      const other = await accountWithProfile(profile, existing?.id);
      if (other) throw new Error(`That ${NETWORKS[network].name} window is @${other.handle}'s. Sign in again, in a window of its own`);
    }
    const before = existing ? (await db.secrets.get(existing.id))?.values.profile : undefined;
    const account: SocialAccount = {
      id: existing?.id ?? newId('acct'),
      workspaceId: id,
      network,
      remoteId: connected.remoteId,
      handle: connected.handle,
      name: connected.name,
      avatar: connected.avatar,
      details: connected.details,
      premium: connected.premium ?? existing?.premium,
      expiresAt: connected.expiresAt,
      status: 'ok',
      connectedAt: existing?.connectedAt ?? Date.now(),
    };
    await db.accounts.put(account);
    await db.secrets.put({ accountId: account.id, values: connected.secrets });
    await db.meta.delete(`expiryWarned:${account.id}`);
    return { account, before };
  });
  // Connected again another way, or signed in again in a new window: the old window's sign-in goes, unless another account uses it.
  if (before && before !== connected.secrets.profile) await forgetSiteSignIn(before);
  await changed();
  return account;
}

/** The window sign-in an account uses on this computer (web/window.ts), when it was connected by signing in on the site. */
export async function siteProfileOf(accountId: string): Promise<string | undefined> {
  return (await socialDb().secrets.get(accountId))?.values.profile || undefined;
}

export async function updateAccount(id: string, patch: Partial<Pick<SocialAccount, 'premium' | 'name'>>): Promise<void> {
  await socialDb().accounts.update(id, patch);
  await changed();
}

/** Disconnects an account: its sign-in is forgotten and posts stop going to it. Posts and their history stay. */
export async function removeAccount(id: string): Promise<void> {
  const db = socialDb();
  const profile = (await db.secrets.get(id))?.values.profile;
  await db.transaction('rw', [db.accounts, db.secrets, db.groups, db.posts, db.plugs, db.templates], async () => {
    await db.accounts.delete(id);
    await db.secrets.delete(id);
    await db.groups.toCollection().modify((group) => {
      group.accountIds = group.accountIds.filter((entry) => entry !== id);
    });
    await db.posts.toCollection().modify((post) => {
      if (post.accountIds.includes(id) && post.state !== 'scheduled') post.accountIds = post.accountIds.filter((entry) => entry !== id);
    });
    await db.templates.toCollection().modify((template) => {
      template.accountIds = template.accountIds.filter((entry) => entry !== id);
    });
    await db.plugs.where('accountId').equals(id).delete();
  });
  // Looked at after the row is gone: only another account still using the window keeps it.
  await forgetSiteSignIn(profile);
  await changed();
}

export async function saveGroup(group: Omit<AccountGroup, 'id' | 'workspaceId' | 'createdAt'> & { id?: string }): Promise<void> {
  const row: AccountGroup = { id: group.id ?? newId('group'), workspaceId: workspaceId(), name: group.name.trim() || 'Group', accountIds: group.accountIds, createdAt: Date.now() };
  await socialDb().groups.put(row);
  await changed();
}

export async function deleteGroup(id: string): Promise<void> {
  await socialDb().groups.delete(id);
  await changed();
}

// Posts

export function blankPost(at: number | null = null): SocialPost {
  const now = Date.now();
  return {
    id: newId('post'),
    workspaceId: workspaceId(),
    state: 'draft',
    at,
    timeZone: state.zone,
    timing: 'set',
    kind: 'post',
    accountIds: [],
    caption: '',
    media: [],
    networks: {},
    followUps: [],
    repeat: null,
    createdAt: now,
    updatedAt: now,
  };
}

/** A post that can't be saved as asked, with a sentence for the person. */
export class PostRefusedError extends Error {}

/** Every picture and video a post sends: its own, each network's, and its follow-ups'. */
function mediaIdsOf(post: SocialPost): string[] {
  return Array.from(new Set(mediaItemsOf(post).map((item) => item.mediaId)));
}

/**
 * Saves a post as it is in the form.
 *
 * A one-off post that went out, is going out, or may have gone out to any
 * account can't be changed any more: a new time would send it again, and so
 * would ticking Repeat in a form opened before it went out, so the post as
 * saved decides, not the form. "Post again" makes a copy for that. A one-off
 * post whose every send failed can be fixed and saved: the failed records
 * go, and it goes out afresh. A series can be changed; what it sent stays.
 *
 * Its pictures and videos must belong to its own workspace: the sender reads
 * them by id, and one brand's files must never reach another brand's posts.
 */
export async function savePost(post: SocialPost): Promise<void> {
  const db = socialDb();
  const owner = post.workspaceId || workspaceId();
  const now = Date.now();
  // Checked and written in one transaction, as the sender claims a run in one (sender.ts claimRun): a send
  // that claimed the post first turns this save down, and one that comes after it sees this save and stops.
  const before = await db.transaction('rw', [db.posts, db.deliveries, db.notices, db.media, db.accounts], async () => {
    const before = await db.posts.get(post.id);
    const deliveries = before ? await db.deliveries.where('postId').equals(post.id).toArray() : [];
    const rows = await db.media.bulkGet(mediaIdsOf(post));
    const accountRows = await db.accounts.bulkGet(post.accountIds);
    const refusal = refusalToSave(before, deliveries, rows.map((row) => row?.workspaceId), owner, accountRows.map((row) => row?.workspaceId));
    if (refusal) throw new PostRefusedError(refusal);
    if (before && !before.repeat && deliveries.length > 0) {
      await db.deliveries.bulkDelete(deliveries.map((delivery) => delivery.id));
      await db.notices.where('postId').equals(post.id).modify({ read: true });
    }
    await db.posts.put({
      ...post,
      workspaceId: owner,
      sentThrough: sentThroughAfterSave(before, post, now),
      scheduleFrom: scheduleFromAfterSave(before, post, now),
      updatedAt: now,
    });
    return before;
  });
  await releaseEdits(editsDropped(before, post));
  await changed();
}

export async function deletePost(id: string): Promise<void> {
  const db = socialDb();
  await db.transaction('rw', [db.posts, db.deliveries, db.notices], async () => {
    await db.posts.delete(id);
    await db.deliveries.where('postId').equals(id).delete();
    await db.notices.where('postId').equals(id).modify({ read: true });
  });
  await changed();
}

// Approval (approval.ts). Only the person approves; an AI agent can only ask.

/**
 * Asks for approval on a post, or asks again after changes. An agent's
 * request also leaves a notice, so the person hears about it in the Inbox.
 */
export async function askApproval(post: SocialPost, by: 'you' | 'agent' = 'you'): Promise<SocialPost> {
  const asked = askForApproval(post, by, Date.now());
  await savePost(asked);
  if (by === 'agent') {
    const notice: SocialNotice = {
      id: newId('notice'),
      workspaceId: asked.workspaceId || workspaceId(),
      kind: 'approval',
      title: 'An AI agent asks you to approve a post',
      body: asked.caption.trim() ? `"${asked.caption.trim().slice(0, 140)}"` : 'Open it to see what it would post.',
      postId: asked.id,
      runAt: asked.at ?? undefined,
      createdAt: Date.now(),
      read: false,
    };
    await socialDb().notices.put(notice);
    announceNotice({ kind: notice.kind, title: notice.title, body: notice.body });
    await changed();
  }
  return asked;
}

/** Approves a post. True when it is now scheduled; false when its time passed while it waited and it needs a new one. */
export async function approve(id: string): Promise<boolean> {
  const post = await socialDb().posts.get(id);
  if (!post?.approval) return false;
  const { post: approved, scheduled } = approvePost(post, Date.now());
  await savePost(approved);
  return scheduled;
}

/** Sends a post back with a note, for changes before it is asked for again. */
export async function sendBack(id: string, note: string): Promise<void> {
  const post = await socialDb().posts.get(id);
  if (!post?.approval) return;
  await savePost(requestChanges(post, note, Date.now()));
}

/** Stops asking for approval: a plain draft again. */
export async function withdrawApproval(id: string): Promise<void> {
  const post = await socialDb().posts.get(id);
  if (!post?.approval) return;
  await savePost(stopAsking(post, 'you', Date.now()));
}

/** "Post again": the same post with every setting kept, as a draft with no time. */
export async function duplicatePost(id: string): Promise<SocialPost | null> {
  const original = await socialDb().posts.get(id);
  if (!original) return null;
  const now = Date.now();
  const copy: SocialPost = {
    ...structuredClone(original),
    id: newId('post'),
    state: 'draft',
    at: null,
    timing: 'set',
    repeat: original.repeat ? { ...original.repeat, paused: false, pausedAt: undefined, skipped: [], endedAt: undefined } : null,
    sentThrough: undefined,
    scheduleFrom: undefined,
    approval: undefined,
    approvalLog: undefined,
    createdAt: now,
    updatedAt: now,
  };
  await socialDb().posts.put(copy);
  await changed();
  return copy;
}

/** Drag on the calendar: a new time for a post that hasn't gone out. */
/**
 * Drag on the calendar: a new time for a post that hasn't gone out. A time
 * already past is refused for a scheduled post: on release it would go out
 * at once, or fail as missed. A draft can sit anywhere.
 */
export async function movePost(id: string, at: number): Promise<'moved' | 'past' | 'locked'> {
  const db = socialDb();
  const post = await db.posts.get(id);
  const refusal = moveRefusal(post, post ? await db.deliveries.where('postId').equals(id).count() : 0, at, Date.now());
  if (refusal) return refusal;
  await db.posts.update(id, { at, timing: 'set', sentThrough: undefined, updatedAt: Date.now() });
  await changed();
  return 'moved';
}

export async function setPostLength(id: string, minutes: number): Promise<void> {
  await socialDb().posts.update(id, { length: Math.max(15, Math.min(24 * 60, Math.round(minutes / 15) * 15)) });
  await changed();
}

/** "Skip this one": one run of a series stays on the calendar as skipped and doesn't go out. */
export async function skipRun(id: string, runAt: number): Promise<void> {
  const post = await socialDb().posts.get(id);
  if (!post?.repeat) return;
  await socialDb().posts.update(id, { repeat: { ...post.repeat, skipped: Array.from(new Set([...post.repeat.skipped, runAt])) } });
  await changed();
}

export async function unskipRun(id: string, runAt: number): Promise<void> {
  const post = await socialDb().posts.get(id);
  if (!post?.repeat) return;
  await socialDb().posts.update(id, { repeat: { ...post.repeat, skipped: post.repeat.skipped.filter((entry) => entry !== runAt) } });
  await changed();
}

export async function pauseSeries(id: string): Promise<void> {
  const post = await socialDb().posts.get(id);
  if (!post?.repeat || post.repeat.paused) return;
  await socialDb().posts.update(id, { repeat: { ...post.repeat, paused: true, pausedAt: Date.now() } });
  await changed();
}

export async function resumeSeries(id: string): Promise<void> {
  const post = await socialDb().posts.get(id);
  if (!post?.repeat) return;
  await socialDb().posts.update(id, { repeat: resumeRepeat(post, Date.now()) });
  await changed();
}

/** Ends a series: nothing goes out from `at` on. The runs before it stay. */
export async function endSeries(id: string, at = Date.now()): Promise<void> {
  const post = await socialDb().posts.get(id);
  if (!post?.repeat) return;
  await socialDb().posts.update(id, { repeat: { ...post.repeat, endedAt: at } });
  await changed();
}

/** Auto-schedule's next free times for the workspace on screen. `except` is a post being moved, whose own time doesn't count. */
export function freeTimes(count = 1, except?: string, now = Date.now()): number[] {
  const workspace = state.workspace;
  if (!workspace) return [];
  const held = heldMinutes(state.posts, now - 60_000, now + 70 * 24 * 60 * 60_000, except);
  return nextFreeTimes(workspace.slots, held, now, state.zone, count);
}

/** The accounts a post will reach: picked, and able to take this kind of post. */
export function sendingAccountIds(post: SocialPost, snapshot: SocialState = state): string[] {
  const kinds = new Map(snapshot.media.map((item) => [item.id, item.kind]));
  return post.accountIds.filter((id) => {
    const account = snapshot.accounts.find((entry) => entry.id === id);
    if (!account) return false;
    const mediaKinds = mediaFor(post, account.network)
      .map((item) => kinds.get(item.mediaId))
      .filter((kind): kind is 'image' | 'video' => !!kind);
    return !takesPost(account.network, post.kind, mediaKinds);
  });
}

// Media

/** How long a deleted file can still be brought back. */
const UNDO_WINDOW = 60_000;

export interface AddedMedia {
  added: MediaRow[];
  problems: string[];
}

/** Adds files to the media library. Files that can't be used are named in `problems`. */
export async function addMedia(files: Array<File | { blob: Blob; name: string }>, options: { fromProject?: string } = {}): Promise<AddedMedia> {
  const db = socialDb();
  const id = workspaceId();
  const added: MediaRow[] = [];
  const problems: string[] = [];
  for (const file of files) {
    const blob = file instanceof Blob ? file : file.blob;
    const name = file instanceof File ? file.name : (file as { name: string }).name;
    let read: LibraryFile;
    try {
      read = await readLibraryFile(blob, name);
    } catch (error) {
      problems.push(error instanceof Error ? error.message : `${name} couldn't be added`);
      continue;
    }
    const row: MediaRow = {
      id: newId('media'),
      workspaceId: id,
      name: read.name,
      kind: read.kind,
      type: read.type,
      size: read.size,
      width: read.width,
      height: read.height,
      duration: read.duration,
      thumb: read.thumb,
      inLibrary: true,
      createdAt: Date.now() + added.length,
      fromProject: options.fromProject,
    };
    await db.transaction('rw', [db.media, db.blobs], async () => {
      await db.media.put(row);
      await db.blobs.put({ id: row.id, blob: read.blob });
    });
    added.push(row);
  }
  await changed();
  return { added, problems };
}

/**
 * Files an open form (New post, the Bulk page) uses, by form. Nothing takes
 * them out of the library or deletes them while the form is open: it may be
 * the only thing using them, and it isn't saved yet.
 *
 * The media library is shared by every tab and window of the app, so the
 * holds are too: each is kept in localStorage with an end time this tab
 * pushes on while it lives, so a tab that closed or crashed lets go of its
 * files a couple of minutes later instead of never.
 */
const HOLD_KEY = 'open-screenshot-generator.social.hold:';
const HOLD_FOR = 2 * 60_000;
const heldHere = new Map<string, string[]>();
let renewing: ReturnType<typeof setInterval> | undefined;

function writeHold(form: string, ids: string[]): void {
  try {
    localStorage.setItem(HOLD_KEY + form, JSON.stringify({ ids, until: Date.now() + HOLD_FOR }));
  } catch (error) {
    // Storage full or blocked: this tab's own memory still holds them for its own cleanups.
    console.error('Social: a form could not note the files it holds', error);
  }
}

export function holdMedia(form: string, ids: string[]): void {
  heldHere.set(form, ids);
  writeHold(form, ids);
  if (renewing === undefined && typeof window !== 'undefined') {
    renewing = setInterval(() => {
      for (const [id, held] of heldHere) writeHold(id, held);
    }, HOLD_FOR / 4);
  }
}

export function letGoMedia(form: string): void {
  heldHere.delete(form);
  try {
    localStorage.removeItem(HOLD_KEY + form);
  } catch {
    // Nothing to take back.
  }
  if (heldHere.size === 0 && renewing !== undefined) {
    clearInterval(renewing);
    renewing = undefined;
  }
}

/** Every file an open form holds, in this tab or any other; old holds are cleared on the way. */
export function heldMedia(): Set<string> {
  const held = new Set<string>();
  for (const ids of heldHere.values()) for (const id of ids) held.add(id);
  if (typeof localStorage === 'undefined') return held;
  const now = Date.now();
  for (let index = localStorage.length - 1; index >= 0; index -= 1) {
    const key = localStorage.key(index);
    if (!key?.startsWith(HOLD_KEY)) continue;
    try {
      const hold = JSON.parse(localStorage.getItem(key) ?? '') as { ids?: unknown; until?: unknown };
      if (typeof hold.until === 'number' && hold.until > now && Array.isArray(hold.ids)) {
        for (const id of hold.ids) if (typeof id === 'string') held.add(id);
        continue;
      }
    } catch {
      // Unreadable: treated as gone.
    }
    localStorage.removeItem(key);
  }
  return held;
}

/**
 * Files that must stay: what saved posts keep (what they send, and the
 * original of each Quick edit), what waiting follow-ups will send, and what
 * open forms use. One workspace's, or every workspace's.
 */
export async function filesInUse(db: SocialDatabase, workspace?: string): Promise<Set<string>> {
  const [posts, deliveries] = workspace
    ? await Promise.all([db.posts.where('workspaceId').equals(workspace).toArray(), db.deliveries.where('workspaceId').equals(workspace).toArray()])
    : await Promise.all([db.posts.toArray(), db.deliveries.toArray()]);
  const used = new Set([...posts.flatMap(filesKeptBy), ...filesWaitingIn(deliveries)]);
  for (const id of heldMedia()) used.add(id);
  return used;
}

/**
 * Takes Quick edit videos out of the library when nothing uses them any more
 * (their edit was changed or reset), as Delete does: gone after a minute.
 */
async function releaseEdits(ids: string[]): Promise<boolean> {
  const db = socialDb();
  let released = false;
  for (const id of ids) {
    const row = await db.media.get(id);
    if (!row?.inLibrary) continue;
    if ((await filesInUse(db, row.workspaceId)).has(id)) continue;
    await db.media.update(id, { inLibrary: false, removedAt: Date.now() });
    setTimeout(() => void purgeUnused(id), UNDO_WINDOW);
    released = true;
  }
  return released;
}

/**
 * The Quick edit videos a form made or stopped using, when it closes: each
 * leaves the library unless something still uses it. Never while the form is
 * open, as another part of it (a network's own media, a follow-up) may use
 * the same video.
 */
export async function releaseEditedCopies(ids: string[]): Promise<void> {
  if (ids.length > 0 && (await releaseEdits(ids))) await changed();
}

/**
 * Takes a file out of the media library. Posts that use it keep it: the row
 * stays, out of the library, until no post does. `restoreMedia` undoes it.
 */
export async function deleteMedia(id: string): Promise<void> {
  // Kept for a minute out of the library, so Undo can bring it back, and for as long as a post uses it.
  await socialDb().media.update(id, { inLibrary: false, removedAt: Date.now() });
  setTimeout(() => void purgeUnused(id), UNDO_WINDOW);
  await changed();
}

export async function restoreMedia(id: string): Promise<void> {
  await socialDb().media.update(id, { inLibrary: true, removedAt: undefined });
  await changed();
}

/** Drops a file nobody uses any more, bytes and all. */
async function purgeUnused(id: string): Promise<void> {
  const db = socialDb();
  const row = await db.media.get(id);
  if (!row || row.inLibrary || Date.now() - (row.removedAt ?? 0) < UNDO_WINDOW) return;
  if ((await filesInUse(db, row.workspaceId)).has(id)) return;
  await db.transaction('rw', [db.media, db.blobs], async () => {
    await db.media.delete(id);
    await db.blobs.delete(id);
  });
  announceSocial();
}

/** Files out of the library that no post uses any more, gone for good. Runs when the view opens. */
export async function tidyMedia(): Promise<void> {
  const db = socialDb();
  const gone = (await db.media.where('workspaceId').equals(workspaceId()).toArray()).filter((row) => !row.inLibrary);
  if (gone.length === 0) return;
  const used = await filesInUse(db);
  for (const row of gone) if (!used.has(row.id)) await purgeUnused(row.id);
}

export async function mediaBlob(id: string): Promise<Blob | null> {
  return (await socialDb().blobs.get(id))?.blob ?? null;
}

/** "Save copy": the edited picture as a new file beside the original. */
export async function saveEditedCopy(id: string, edit: ImageEdit): Promise<MediaRow | null> {
  const db = socialDb();
  const [row, blob] = await Promise.all([db.media.get(id), db.blobs.get(id)]);
  if (!row || !blob || row.kind !== 'image') return null;
  const edited = await editedImage(blob.blob, edit, row.type);
  const stem = row.name.replace(/\.[^.]+$/, '');
  const result = await addMedia([{ blob: edited.blob, name: `${stem} copy.${row.type === 'image/png' ? 'png' : 'jpg'}` }]);
  return result.added[0] ?? null;
}

export async function renameMedia(id: string, name: string): Promise<void> {
  if (!name.trim()) return;
  await socialDb().media.update(id, { name: name.trim() });
  await changed();
}

// Templates and vault

export async function saveTemplate(template: Omit<PostTemplate, 'workspaceId' | 'createdAt' | 'updatedAt'> & { createdAt?: number }): Promise<void> {
  const now = Date.now();
  await socialDb().templates.put({ ...template, workspaceId: workspaceId(), createdAt: template.createdAt ?? now, updatedAt: now });
  await changed();
}

export async function deleteTemplate(id: string): Promise<void> {
  await socialDb().templates.delete(id);
  await changed();
}

/** A post's reusable parts as a template: never its media or its own time. */
export function templateFromPost(post: SocialPost, name: string, timing: PostTemplate['timing']): Omit<PostTemplate, 'workspaceId' | 'createdAt' | 'updatedAt'> {
  const networks: PostTemplate['networks'] = {};
  for (const [network, part] of Object.entries(post.networks) as Array<[NetworkId, NonNullable<SocialPost['networks'][NetworkId]>]>) {
    networks[network] = { caption: part.caption, settings: part.settings } as never;
  }
  return {
    id: newId('tpl'),
    name: name.trim() || 'Template',
    kind: post.kind,
    accountIds: post.accountIds,
    caption: post.caption,
    networks,
    followUps: post.followUps.map((followUp) => ({ text: followUp.text, delay: followUp.delay })),
    timing,
  };
}

export async function saveVaultItem(item: Omit<VaultItem, 'workspaceId' | 'createdAt' | 'updatedAt' | 'id'> & { id?: string; createdAt?: number }): Promise<void> {
  const now = Date.now();
  await socialDb().vault.put({ ...item, id: item.id ?? newId('vault'), name: item.name.trim() || 'Untitled', workspaceId: workspaceId(), createdAt: item.createdAt ?? now, updatedAt: now });
  await changed();
}

export async function deleteVaultItem(id: string): Promise<void> {
  await socialDb().vault.delete(id);
  await changed();
}

// Plugs

export async function savePlug(plug: Omit<Plug, 'workspaceId' | 'createdAt' | 'id'> & { id?: string; createdAt?: number }): Promise<void> {
  const account = state.accounts.find((entry) => entry.id === plug.accountId);
  if (!account || !NETWORKS[account.network].plugs) throw new Error('Plugs work on X and Bluesky');
  await socialDb().plugs.put({ ...plug, id: plug.id ?? newId('plug'), workspaceId: workspaceId(), createdAt: plug.createdAt ?? Date.now(), likes: Math.max(1, Math.round(plug.likes)) });
  await changed();
}

export async function deletePlug(id: string): Promise<void> {
  await socialDb().plugs.delete(id);
  await changed();
}

// Talking to a network for the forms

/** A connector context for one account, saving refreshed tokens as it goes. */
export async function accountContext(accountId: string): Promise<{ account: SocialAccount; secrets: Record<string, string>; context: ConnectorContext } | null> {
  const db = socialDb();
  const [account, secrets] = await Promise.all([db.accounts.get(accountId), db.secrets.get(accountId)]);
  if (!account || !secrets) return null;
  return {
    account,
    secrets: secrets.values,
    context: {
      fetch: socialFetch(),
      async saveSecrets(values) {
        const current = await db.secrets.get(accountId);
        await db.secrets.put({ accountId, values: { ...(current?.values ?? {}), ...values } });
      },
    },
  };
}

/** A Pinterest account's boards, for the post form's board picker. */
export async function pinterestBoards(accountId: string): Promise<Board[]> {
  const found = await accountContext(accountId);
  if (!found) return [];
  const connector = await loadConnector('pinterest');
  return connector.boards ? connector.boards({ account: found.account, secrets: found.secrets }, found.context) : [];
}

// Notices

export async function markNoticesRead(ids?: string[]): Promise<void> {
  const db = socialDb();
  if (ids) await db.notices.where('id').anyOf(ids).modify({ read: true });
  else await db.notices.where('workspaceId').equals(workspaceId()).modify({ read: true });
  await changed();
}

export async function clearNotices(): Promise<void> {
  await socialDb().notices.where('workspaceId').equals(workspaceId()).delete();
  await changed();
}
