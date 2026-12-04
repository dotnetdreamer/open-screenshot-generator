// Sends what's due: new runs of scheduled posts, tries again, follow-ups and
// plug checks. Imported by the port (senderPort.ts) only when something is
// due, and by the Social view for "Post now" and "Retry".
//
// The rules, from plan.video's own:
// - One record per run per account (a Delivery), written before the network
//   is called, so nothing goes out twice. When the answer never comes back
//   the record says "unsure" and the person checks, rather than the app
//   sending a second copy.
// - A send that might work later gets 4 tries over about 40 minutes.
// - A run more than 24 hours late isn't sent; it fails with that reason,
//   unless the person asked for it (Post now, a new time).
// - A follow-up that fails stops the ones after it on that account.
// - Plugs look at a post 6, 12 and 18 hours after it went out, once each.
//
// One sender runs at a time across tabs (a Web Lock); a project tab moved to
// its own window never runs one (the layout doesn't enable the port there).

import { loadConnector } from './connectors';
import { isPageAccount, signedInOnSite } from './connectors/site';
import { SocialSendError, idIn, type Connector, type ConnectorContext, type Published, type UploadFile } from './connectors/types';
import { deliveryId, newId, socialDb, type SocialDatabase } from './db';
import { announceSocial } from './events';
import { socialFetch } from './http';
import { filesForNetwork, type SourceFile } from './mediaPrep';
import { NETWORKS, settingsFor } from './networks';
import { DAY, HOUR, MINUTE, followUpTimes, isTooLate, nextTryAt, plugCheckTimes, plugChecksDue, repeatRuns } from './schedule';
import { announceNotice, setSocialBadge, setSocialDue } from './senderPort';
import { sendsHere, type Sender } from './syncRules';
import { syncDevice } from '@/lib/sync/device';
import { isTauri } from '@/lib/desktop';
import type { Delivery, FollowUpDelivery, NetworkId, NoticeKind, PlugRun, PostMedia, SocialAccount, SocialNotice, SocialPost } from './types';
import { asSent, canSearchFor, captionFor, mediaFor, sendBlocker, takesPost, validatePost, type MediaInfo } from './validate';

/** How far back the sender looks for runs it hasn't dealt with. Older ones show as Missed. */
const LOOK_BACK = 7 * DAY;
/** A record still "sending" after this long was cut off (the app closed mid-send). */
const STALE_SENDING = 10 * MINUTE;
const UPKEEP_EVERY = 12 * HOUR;
/** Warn this long before a sign-in runs out. */
const EXPIRY_WARNING = 7 * DAY;

/**
 * Which workspaces this computer sends: those whose sender (in `meta`, see
 * syncRules.senderKey) is this computer, or nobody (they never synced).
 * syncRules.sendsHere says why, so two of the person's computers never send
 * the same post.
 */
async function sentHere(db: SocialDatabase): Promise<(workspaceId: string) => boolean> {
  const device = syncDevice();
  const senders = new Map((await db.meta.where('key').startsWith('sender:').toArray()).map((row) => [row.key.slice('sender:'.length), row.value as Sender]));
  return (workspaceId) => sendsHere(senders.get(workspaceId), device);
}

async function withSenderLock(work: () => Promise<void>): Promise<boolean> {
  const locks = typeof navigator !== 'undefined' ? (navigator as Navigator & { locks?: LockManager }).locks : undefined;
  if (!locks) {
    await work();
    return true;
  }
  let ran = false;
  await locks.request('osg-social-sender', { ifAvailable: true }, async (lock) => {
    if (!lock) return;
    ran = true;
    await work();
  });
  return ran;
}

function contextFor(db: SocialDatabase, account: SocialAccount, delivery?: Delivery): ConnectorContext {
  let lastBeat = Date.now();
  return {
    fetch: socialFetch(),
    async saveSecrets(values) {
      const current = await db.secrets.get(account.id);
      await db.secrets.put({ accountId: account.id, values: { ...(current?.values ?? {}), ...values } });
    },
    progress() {
      // A long upload keeps its record fresh, so it isn't taken for one cut off.
      if (!delivery || Date.now() - lastBeat < 30_000) return;
      lastBeat = Date.now();
      void db.deliveries.update(delivery.id, { updatedAt: lastBeat });
    },
  };
}

export async function addNotice(db: SocialDatabase, notice: Omit<SocialNotice, 'id' | 'createdAt' | 'read'>): Promise<SocialNotice> {
  const row: SocialNotice = { ...notice, id: newId('notice'), createdAt: Date.now(), read: false };
  await db.notices.put(row);
  // The layout shows it as a toast, whichever view is on screen.
  announceNotice({ kind: row.kind, title: row.title, body: row.body });
  return row;
}

function networkName(network: NetworkId): string {
  return NETWORKS[network].name;
}

/** The files of one network's part of a post, ready to upload. Only the post's own workspace's files are ever read. */
async function filesFor(db: SocialDatabase, workspaceId: string, network: NetworkId, media: PostMedia[]): Promise<UploadFile[]> {
  const items: Array<{ source: SourceFile; media: PostMedia }> = [];
  for (const entry of media) {
    const [row, blob] = await Promise.all([db.media.get(entry.mediaId), db.blobs.get(entry.mediaId)]);
    if (!row) throw new SocialSendError('A picture or video in this post is no longer in the media library');
    // Only sync leaves a row without its bytes: the file was too big for the place, or hasn't come yet.
    if (!blob) throw new SocialSendError("A picture or video in this post hasn't reached this computer. If the file is too big to sync, add it again here or send the post from the computer it was added on");
    if (row.workspaceId !== workspaceId) throw new SocialSendError('A picture or video in this post belongs to another workspace. Add it again in this one');
    items.push({ source: { name: row.name, kind: row.kind, type: row.type, width: row.width, height: row.height, duration: row.duration, blob: blob.blob }, media: entry });
  }
  return filesForNetwork(network, items);
}

/**
 * Instagram and Threads fetch pictures from a web address. The
 * app puts each picture on a connected Facebook Page as an unpublished photo
 * and passes that photo's address on.
 */
async function withPublicAddresses(db: SocialDatabase, workspaceId: string, network: NetworkId, files: UploadFile[]): Promise<UploadFile[]> {
  const needs = NETWORKS[network].mediaFromUrl;
  if (!needs || !files.some((file) => (file.kind === 'image' ? needs.images : needs.video))) return files;
  const host = await pictureHost(db, workspaceId);
  if (!host) return files;
  const { hostPictureOnPage } = await import('./connectors/facebook');
  const context = contextFor(db, host.account);
  const out: UploadFile[] = [];
  for (const file of files) {
    if (file.kind !== 'image' || !needs.images || file.url) {
      out.push(file);
      continue;
    }
    try {
      out.push({ ...file, url: await hostPictureOnPage(host.account, host.secrets, file, context) });
    } catch (caught) {
      // The Page is what failed, not the account the post goes to: it's the Page that needs signing in again.
      const error = plainError(caught, 'facebook');
      if (error.signIn) {
        await db.accounts.update(host.account.id, { status: 'needs-sign-in', statusReason: error.message });
        await addNotice(db, { workspaceId, kind: 'sign-in', title: `Sign in to the Facebook Page ${host.account.name} again`, body: `It holds the pictures for ${networkName(network)}. ${error.message}`, accountId: host.account.id });
      }
      throw new SocialSendError(`The pictures couldn't go through your Facebook Page ${host.account.name}: ${error.message}`, { retry: error.retry });
    }
  }
  return out;
}

/** The Facebook Page that hosts pictures for the workspace, when one is connected and allowed to. */
export async function pictureHost(db: SocialDatabase, workspaceId: string): Promise<{ account: SocialAccount; secrets: Record<string, string> } | null> {
  const setting = (await db.meta.get(`pictureHost:${workspaceId}`))?.value as string | null | undefined;
  if (setting === null) return null;
  // A Page through the Graph API: a profile signed in on facebook.com has no Page token to hold pictures with.
  const pages = (await db.accounts.where('workspaceId').equals(workspaceId).toArray()).filter((account) => isPageAccount(account) && account.status === 'ok');
  const page = (setting && pages.find((account) => account.id === setting)) || pages[0];
  if (!page) return null;
  const secrets = (await db.secrets.get(page.id))?.values;
  return secrets ? { account: page, secrets } : null;
}

/**
 * Any error as a SocialSendError. `afterCreate`: the request that makes the
 * post (or reply) had gone out when it happened, so an error the connector
 * didn't explain (an answer it couldn't read) may hide a post that is up:
 * that is "unsure", never a try again that could post it twice.
 */
export function plainError(error: unknown, network: NetworkId, afterCreate = false): SocialSendError {
  if (error instanceof SocialSendError) return error;
  console.error(`Social: sending to ${networkName(network)} broke`, error);
  if (afterCreate) return new SocialSendError(`${networkName(network)} gave an answer the app couldn't read, so the post may be there`, { unsure: true });
  return new SocialSendError(`Something went wrong sending to ${networkName(network)}. Try again`, { retry: true });
}

interface SendTarget {
  post: SocialPost;
  runAt: number;
  account: SocialAccount;
}

/**
 * The record of a run that is on the network now: its address, and what
 * still has to follow it there (the follow-ups, a plug's checks). Used when
 * a send succeeds and when Check again finds the post, so a found post keeps
 * its thread.
 */
async function afterPosted(db: SocialDatabase, post: SocialPost, account: SocialAccount, record: Delivery, published: Published, postedAt: number): Promise<Delivery> {
  const network = account.network;
  const done: Delivery = { ...record, status: 'posted', remoteId: published.remoteId, remoteRef: published.remoteRef, url: published.url, postedAt, error: undefined, nextTryAt: undefined, pressedAt: undefined, updatedAt: Date.now() };
  const rules = NETWORKS[network].followUps;
  // The follow-ups as they were when this send started; a record from before that copy was kept has the post's,
  // unless the post is waiting for approval, when it gets none.
  const followUps = record.sent?.followUps ?? (post.approval ? [] : post.followUps);
  if (rules && post.kind === 'post' && followUps.length > 0) {
    const times = followUpTimes(postedAt, followUps);
    done.followUps = followUps.map((followUp, index) => ({
      status: rules.as === 'comment' && !followUp.text.trim() ? 'skipped' : 'waiting',
      dueAt: times[index],
      text: followUp.text,
      media: followUp.media,
    }));
  }
  const plug = NETWORKS[network].plugs ? (await db.plugs.where('accountId').equals(account.id).toArray()).find((entry) => entry.on && entry.createdAt <= postedAt) : undefined;
  if (plug) done.plug = { plugId: plug.id, checks: [], status: 'waiting' };
  done.pendingAt = pendingOf(done);
  return done;
}

/**
 * Claims a run for the network at the last moment before it goes: the post
 * is read again in the transaction that writes the run's record as sending.
 * An edit, an approval request, a pause or a deletion saved before then
 * stops the send (null: the next look reads the post afresh). A save after
 * it finds the run on its way: savePost turns a one-off's down, and a
 * series' change is for the runs after this one.
 */
async function claimRun(db: SocialDatabase, target: SendTarget, existing: Delivery | undefined, record: Delivery): Promise<Delivery | null> {
  return db.transaction('rw', [db.posts, db.deliveries], async () => {
    const post = await db.posts.get(target.post.id);
    if (!post || changedSince(target.post, post) || runStopped(post, target.runAt, Date.now(), target.account.id)) return null;
    const current = await db.deliveries.get(record.id);
    // A try is sent only as it was read; a new run only when nothing else made its record meanwhile.
    if (existing && (current?.status !== existing.status || current.updatedAt !== existing.updatedAt)) return null;
    if (!existing && current) return null;
    if (!existing && !post.repeat) {
      const out = await db.deliveries.where('postId').equals(post.id).filter((other) => other.accountId === target.account.id && other.status !== 'failed').count();
      if (out > 0) return null;
    }
    const claimed: Delivery = { ...record, updatedAt: Date.now() };
    await db.deliveries.put(claimed);
    return claimed;
  });
}

/** The title a send gives the post where Check again looks for it by one: a Pin's ('' for none). */
function titleFor(post: Pick<SocialPost, 'networks'>, network: NetworkId): string | undefined {
  return network === 'pinterest' ? (settingsFor('pinterest', post.networks.pinterest?.settings).title ?? '').trim() : undefined;
}

/** Who a send asks the network to let see the post, where the network can hold it back from that: a YouTube video's visibility. */
function privacyFor(post: Pick<SocialPost, 'networks'>, network: NetworkId): string | undefined {
  return network === 'youtube' ? settingsFor('youtube', post.networks.youtube?.settings).privacy || 'public' : undefined;
}

/** What a send carries to `network`, kept with its record from the moment it starts (Delivery.sent). */
export function sentOf(post: Pick<SocialPost, 'kind' | 'caption' | 'networks' | 'followUps'>, network: NetworkId): NonNullable<Delivery['sent']> {
  return { text: post.kind === 'story' ? '' : captionFor(post, network), title: titleFor(post, network), privacy: privacyFor(post, network), followUps: structuredClone(post.followUps) };
}

/**
 * What Check again looks for: the words, title and visibility the send
 * carried (not the post's now: a series can have been edited since), from
 * when Post was pressed; a record kept before that was noted says only when
 * it ended, so from an hour before. A record made before the send kept one of
 * them is asked with the post as it is only while nobody has saved the post
 * since the run's time: the send read the post at that time or after, and a
 * save between its read and the press (a series can be edited while its files
 * upload) went out as it was read, not as saved. null once someone has, as
 * what went out can't be told.
 */
export function searchFor(
  delivery: Pick<Delivery, 'sent' | 'pressedAt' | 'updatedAt' | 'runAt'>,
  post: Pick<SocialPost, 'caption' | 'networks' | 'updatedAt'>,
  network: NetworkId
): { text: string; after: number; title?: string; privacy?: string } | null {
  const { sent } = delivery;
  const asSentThen = post.updatedAt <= delivery.runAt;
  const nowTitle = titleFor(post, network);
  const nowPrivacy = privacyFor(post, network);
  const text = sent ? sent.text : asSentThen ? captionFor(post, network) : null;
  const title = sent?.title ?? (nowTitle === undefined || asSentThen ? nowTitle : null);
  // Who the send asked the network to let see it: a video held back from that isn't posted as the send meant it.
  const privacy = sent?.privacy ?? (nowPrivacy === undefined || asSentThen ? nowPrivacy : null);
  if (text === null || title === null || privacy === null) return null;
  const after = delivery.pressedAt ?? delivery.updatedAt - HOUR;
  return { text, after, ...(title !== undefined ? { title } : {}), ...(privacy !== undefined ? { privacy } : {}) };
}

/**
 * Sends one run to one account, writing the record before and after: as
 * sending once the files are ready, as the post is read for the last time
 * (claimRun). Null when the post changed or stopped first, and nothing went.
 */
async function sendRun(db: SocialDatabase, target: SendTarget, existing: Delivery | undefined, now: number): Promise<Delivery | null> {
  const { post, runAt, account } = target;
  const network = account.network;
  const attempts = (existing?.attempts ?? 0) + 1;
  let record: Delivery = {
    ...(existing ?? {}),
    id: deliveryId(post.id, runAt, account.id),
    postId: post.id,
    workspaceId: post.workspaceId,
    runAt,
    accountId: account.id,
    network,
    status: 'sending',
    attempts,
    nextTryAt: undefined,
    pendingAt: undefined,
    error: undefined,
    updatedAt: now,
    sent: sentOf(post, network),
  };
  let createSent = false;
  // When the network's Post was pressed: Check again looks only at posts made since.
  let pressedAt: number | undefined;
  try {
    const secrets = (await db.secrets.get(account.id))?.values;
    if (!secrets) throw new SocialSendError(`Connect ${networkName(network)} again: its sign-in is missing`, { signIn: true });
    if (account.status === 'needs-sign-in') throw new SocialSendError(`Sign in to @${account.handle} on ${networkName(network)} again`, { signIn: true });
    if (NETWORKS[network].desktopOnly && !isTauri()) throw new SocialSendError(`Posting to ${networkName(network)} works in the desktop app. Open the app to send this post`);
    const connector = await loadConnector(network);
    const own = await filesFor(db, post.workspaceId, network, post.kind === 'story' ? mediaFor(post, network).slice(0, 1) : mediaFor(post, network));
    // An account signed in on the network's site uploads the files itself: no web address needed.
    const files = signedInOnSite(account) ? own : await withPublicAddresses(db, post.workspaceId, network, own);
    const claimed = await claimRun(db, target, existing, record);
    if (!claimed) return null;
    record = claimed;
    announceSocial();
    const published = await connector.publish(
      {
        account,
        secrets,
        kind: post.kind,
        text: post.kind === 'story' ? '' : captionFor(post, network),
        media: files,
        settings: settingsFor(network, post.networks[network]?.settings as never),
      },
      {
        ...contextFor(db, account, record),
        createSending: async () => {
          if (pressedAt !== undefined) return;
          const at = Date.now();
          // Written before the request or the press it comes just before (the connector waits for it): if the app
          // closes before the send ends, Check again still knows when Post was pressed. A write that fails, or
          // finds the record gone, stops the send before anything goes out.
          const kept = await db.deliveries.update(record.id, { pressedAt: at }).catch((error) => {
            console.error('Social: the time Post was pressed could not be kept', error);
            return 0;
          });
          if (!kept) throw new SocialSendError("The app couldn't save its note of this post before sending it, so nothing went out. The app tries again in a few minutes", { retry: true });
          pressedAt = at;
          createSent = true;
        },
      }
    );
    // A send that says it posted names the post: one with no id the app can keep is unsure, never posted.
    if (!idIn(published?.remoteId)) throw new SocialSendError(`${networkName(network)} took the post but didn't say where it is, so it may be there`, { unsure: true });
    const done = await afterPosted(db, post, account, record, published, Date.now());
    await db.deliveries.put(done);
    return done;
  } catch (caught) {
    const error = plainError(caught, network, createSent);
    const failedAt = Date.now();
    if (error.signIn) {
      await db.accounts.update(account.id, { status: 'needs-sign-in', statusReason: error.message });
      await addNotice(db, { workspaceId: post.workspaceId, kind: 'sign-in', title: `Sign in to @${account.handle} on ${networkName(network)} again`, body: error.message, accountId: account.id, postId: post.id, runAt });
    }
    const retryAt = error.retry && !error.unsure ? nextTryAt(attempts, failedAt) : null;
    const status: Delivery['status'] = error.unsure ? 'unsure' : retryAt !== null ? 'retrying' : 'failed';
    // An unsure send keeps what Check again asks with: the network's own id for the post when it gave one (TikTok's
    // publish id), or what the account already had (Facebook), and when Post was pressed (else when this send began).
    const unsure = status === 'unsure';
    const failed: Delivery = { ...record, status, error: error.message, nextTryAt: retryAt ?? undefined, pendingAt: retryAt ?? undefined, pendingRef: unsure ? error.ref : undefined, pressedAt: unsure ? (pressedAt ?? record.updatedAt) : undefined, updatedAt: failedAt };
    await db.deliveries.put(failed);
    if (status !== 'retrying' && !error.signIn) {
      await addNotice(db, {
        workspaceId: post.workspaceId,
        kind: status === 'unsure' ? 'unsure' : 'failed',
        title: status === 'unsure' ? `A post to ${networkName(network)} may not have gone out` : `A post to ${networkName(network)} didn't go out`,
        body: status === 'unsure' ? `${error.message}. Look on ${networkName(network)}, then press Check again.` : error.message,
        postId: post.id,
        runAt,
        accountId: account.id,
      });
    }
    return failed;
  }
}

/** The next time the sender has work on this record, or undefined when it's finished. */
export function pendingOf(delivery: Delivery): number | undefined {
  const times: number[] = [];
  if (delivery.status === 'retrying' && delivery.nextTryAt) times.push(delivery.nextTryAt);
  if (delivery.status === 'posted') {
    // One still sending is looked at again once it's clearly cut off; the ones after it wait for it.
    if (delivery.followUps?.some((followUp) => followUp.status === 'sending')) times.push(delivery.updatedAt + STALE_SENDING);
    else {
      const waiting = delivery.followUps?.find((followUp) => followUp.status === 'waiting');
      if (waiting) times.push(waiting.dueAt);
    }
    if (delivery.plug?.status === 'sending') times.push(delivery.updatedAt + STALE_SENDING);
    if (delivery.plug?.status === 'waiting' && delivery.postedAt) {
      const next = plugCheckTimes(delivery.postedAt)[delivery.plug.checks.length];
      if (next !== undefined) times.push(next);
    }
  }
  return times.length > 0 ? Math.min(...times) : undefined;
}

function mediaInfos(rows: Array<{ id: string; name: string; kind: 'image' | 'video'; type: string; size: number; width: number; height: number; duration?: number }>): Map<string, MediaInfo> {
  return new Map(rows.map((row) => [row.id, row]));
}

/** The accounts a run goes to: picked, still connected, and able to take this kind of post. */
async function targetsOf(db: SocialDatabase, post: SocialPost, accounts: Map<string, SocialAccount>): Promise<SocialAccount[]> {
  const out: SocialAccount[] = [];
  const mediaIds = new Set<string>(post.media.map((item) => item.mediaId));
  for (const part of Object.values(post.networks)) for (const item of part?.media ?? []) mediaIds.add(item.mediaId);
  const rows = await db.media.bulkGet(Array.from(mediaIds));
  const infos = mediaInfos(rows.filter((row): row is NonNullable<typeof row> => !!row));
  for (const id of post.accountIds) {
    const account = accounts.get(id);
    // Only the post's own workspace: one brand's post never reaches another brand's account.
    if (!account || account.workspaceId !== post.workspaceId) continue;
    const kinds = mediaFor(post, account.network)
      .map((item) => infos.get(item.mediaId)?.kind)
      .filter((kind): kind is 'image' | 'video' => !!kind);
    if (takesPost(account.network, post.kind, kinds)) continue;
    out.push(account);
  }
  return out;
}

/** The checks again at send time: something may have changed since the post was queued. */
async function blockingIssue(db: SocialDatabase, post: SocialPost, account: SocialAccount): Promise<string | null> {
  const ids = new Set<string>(mediaFor(post, account.network).map((item) => item.mediaId));
  const rows = (await db.media.bulkGet(Array.from(ids))).filter((row): row is NonNullable<typeof row> => !!row);
  // Picture links are only there when a Page can host them now (Settings can turn them off).
  const publicMedia = (await pictureHost(db, post.workspaceId)) !== null;
  const issues = validatePost(post, { accounts: [account], media: mediaInfos(rows), now: Date.now(), desktop: isTauri(), publicMedia, scheduling: true });
  return sendBlocker(issues, account.network)?.message ?? null;
}

async function failWithout(db: SocialDatabase, target: SendTarget, reason: string, kind: NoticeKind, now: number): Promise<void> {
  const record: Delivery = {
    id: deliveryId(target.post.id, target.runAt, target.account.id),
    postId: target.post.id,
    workspaceId: target.post.workspaceId,
    runAt: target.runAt,
    accountId: target.account.id,
    network: target.account.network,
    status: 'failed',
    attempts: 0,
    error: reason,
    updatedAt: now,
  };
  await db.deliveries.put(record);
  await addNotice(db, {
    workspaceId: target.post.workspaceId,
    kind,
    title: kind === 'late' ? `A post to ${networkName(target.account.network)} was more than a day late` : `A post to ${networkName(target.account.network)} didn't go out`,
    body: reason,
    postId: target.post.id,
    runAt: target.runAt,
    accountId: target.account.id,
  });
}

/**
 * The earliest run the sender still deals with. A series looks back a week,
 * so a long time away doesn't bury the Inbox in its old runs. A one-off post
 * is always dealt with however late, so it gets its record, its notice and
 * Post now, rather than only showing as missed.
 */
export function lookFrom(post: SocialPost, now: number): number {
  const after = (post.sentThrough ?? -Infinity) + 1;
  return post.repeat ? Math.max(now - LOOK_BACK, after) : after;
}

/**
 * Whether a post is no longer as it was when a look began (the sender's own
 * sentThrough aside, and what sync stamps on every write: when and where): deleted,
 * moved, edited, skipped, paused or ended.
 */
export function changedSince(before: SocialPost, current: SocialPost | undefined): boolean {
  if (!current) return true;
  const plain = (post: SocialPost) => JSON.stringify({ ...post, sentThrough: undefined, syncAt: undefined, syncBy: undefined });
  return plain(before) !== plain(current);
}

/** New runs of scheduled posts. */
async function sendNewRuns(db: SocialDatabase, now: number, here: (workspaceId: string) => boolean): Promise<void> {
  const posts = await db.posts.where('state').equals('scheduled').toArray();
  const accounts = new Map((await db.accounts.toArray()).map((account) => [account.id, account]));
  for (const post of posts) {
    // Waiting for approval: nothing goes out until it's approved (approval.ts).
    if (post.at === null || post.approval || !here(post.workspaceId)) continue;
    const runs = repeatRuns(post, lookFrom(post, now), now, 100).filter((run) => !run.skipped);
    if (runs.length === 0) continue;
    const targets = await targetsOf(db, post, accounts);
    let changed = false;
    for (const run of runs) {
      for (const listed of targets) {
        // A send can take minutes, and meanwhile the post can be deleted, moved, edited or skipped, or the
        // account taken off it: both are read again right before each send. A post that changed is left
        // for the next look, which reads it afresh (and doesn't count this run as dealt with).
        const [current, account] = await Promise.all([db.posts.get(post.id), db.accounts.get(listed.id)]);
        if (!current || changedSince(post, current)) {
          changed = true;
          break;
        }
        if (!account || account.workspaceId !== current.workspaceId) continue;
        const id = deliveryId(post.id, run.at, account.id);
        const existing = await db.deliveries.get(id);
        if (existing) continue;
        // A one-off post goes out once to each account. A copy changed on another computer before it heard the
        // post went out can carry a new time: sync keeps the old one (syncRules.guardPlan), and this makes sure.
        const before = current.repeat ? 0 : await db.deliveries.where('postId').equals(post.id).filter((other) => other.accountId === account.id && other.status !== 'failed').count();
        if (before > 0) {
          console.error('Social: a one-off post that already went out to this account was not sent again', post.id, account.id);
          continue;
        }
        const target = { post: current, runAt: run.at, account };
        if (isTooLate(run.at, now)) {
          await failWithout(db, target, "It was more than a day late, because the app wasn't open at the time. Post it now or pick a new time.", 'late', now);
          continue;
        }
        const issue = await blockingIssue(db, current, account);
        if (issue) {
          await failWithout(db, target, issue, 'failed', now);
          continue;
        }
        // Changed or stopped while its files got ready: left for the next look, as above.
        if (!(await sendRun(db, target, undefined, now))) {
          changed = true;
          break;
        }
      }
      if (changed) break;
      await db.posts.update(post.id, { sentThrough: run.at });
      announceSocial();
    }
  }
}

/**
 * Why a run waiting for a try no longer goes out, in plain words, or null
 * when it still does. With `accountId`, the account must still be on the post.
 */
export function runStopped(post: SocialPost, runAt: number, now: number, accountId?: string): string | null {
  if (post.state !== 'scheduled') return 'The post was turned back into a draft before it went out';
  // A change waiting for an OK isn't approved yet: a try waits too, whichever computer the change came from.
  if (post.approval) return 'The post was waiting for approval before it went out';
  if (accountId !== undefined && !post.accountIds.includes(accountId)) return 'The account was taken off the post before it went out';
  if (!post.repeat) return null;
  // Pausing or ending a series stops a try that is still waiting too, not only the runs after it.
  if (post.repeat.paused) return 'The series was paused before this run went out';
  if (post.repeat.endedAt !== undefined && post.repeat.endedAt <= now) return 'The series was ended before this run went out';
  const [run] = repeatRuns(post, runAt, runAt, 1);
  if (!run) return 'The series changed before this run went out';
  if (run.paused) return 'The series was paused before this run went out';
  if (run.skipped) return 'This run was skipped before it went out';
  return null;
}

/** Tries again, follow-ups and plug checks that are due. */
async function sendPending(db: SocialDatabase, now: number, here: (workspaceId: string) => boolean): Promise<void> {
  const due = await db.deliveries.where('pendingAt').belowOrEqual(now).toArray();
  for (const listed of due) {
    if (!here(listed.workspaceId)) continue;
    // An earlier send in this pass can take minutes, and meanwhile a try can be moved to another time or
    // dealt with: the record is read again, and only one still due now is worked on.
    const delivery = await db.deliveries.get(listed.id);
    if (!delivery || delivery.pendingAt === undefined || delivery.pendingAt > now) continue;
    const [post, account] = await Promise.all([db.posts.get(delivery.postId), db.accounts.get(delivery.accountId)]);
    if (!post || !account) {
      await db.deliveries.update(delivery.id, { pendingAt: undefined });
      continue;
    }
    if (delivery.status === 'retrying') {
      // A run skipped, paused, ended or turned back into a draft while it waited for a try doesn't go out,
      // nor one whose account was taken off the post (or belongs to another workspace).
      const stopped = account.workspaceId !== post.workspaceId ? 'The account was taken off the post before it went out' : runStopped(post, delivery.runAt, now, delivery.accountId);
      if (stopped) {
        await db.deliveries.update(delivery.id, { status: 'failed', pendingAt: undefined, nextTryAt: undefined, error: stopped, updatedAt: now });
        continue;
      }
      // The 24 hour rule counts from the run, or from the time the person picked for this try.
      if (isTooLate(delivery.lateFrom ?? delivery.runAt, now)) {
        await db.deliveries.update(delivery.id, { status: 'failed', pendingAt: undefined, nextTryAt: undefined, error: 'It was more than a day late after the tries. Post it now or pick a new time.', updatedAt: now });
        continue;
      }
      await sendRun(db, { post, runAt: delivery.runAt, account }, delivery, now);
      continue;
    }
    if (delivery.status === 'posted') {
      await sendFollowUps(db, post, account, delivery, now);
      const fresh = (await db.deliveries.get(delivery.id)) ?? delivery;
      await checkPlug(db, post, account, fresh, now);
    }
    // A record still due after a turn that changed nothing would wake the sender every few seconds: nothing
    // here can move it on (no address to reply under), so its next time is worked out again, or it stops.
    // One that changed keeps its time, so the next look does the next thing.
    const after = await db.deliveries.get(delivery.id);
    if (after?.pendingAt !== undefined && after.pendingAt <= now && after.updatedAt === delivery.updatedAt) {
      const next = pendingOf(after);
      await db.deliveries.update(after.id, { pendingAt: next !== undefined && next > now ? next : undefined });
    }
  }
}

/**
 * A follow-up as it goes out: the words and pictures it had when its post
 * went out. An edit made since, which may still be waiting for approval, is
 * for the runs after it. A record from before that was kept falls back to
 * the post as it is now, unless the post is waiting for approval.
 */
export function followUpToSend(item: FollowUpDelivery, post: SocialPost, index: number): { text: string; media: PostMedia[] } | null {
  if (item.text !== undefined) return { text: item.text, media: item.media ?? [] };
  if (post.approval) return null;
  const followUp = post.followUps[index];
  return followUp ? { text: followUp.text, media: followUp.media } : null;
}

/**
 * The follow-ups that are due, one at a time. Each is written as "sending"
 * before the network is called and written again as soon as it answers, so
 * the app closing halfway never sends one twice. A follow-up cut off that
 * way, or one that fails, stops the ones after it on that account.
 */
async function sendFollowUps(db: SocialDatabase, post: SocialPost, account: SocialAccount, delivery: Delivery, now: number): Promise<void> {
  if (!delivery.followUps || !delivery.remoteId) return;
  const root: Published = { remoteId: delivery.remoteId, remoteRef: delivery.remoteRef, url: delivery.url };
  const name = networkName(account.network);
  let connector: Connector | null = null;
  const list: FollowUpDelivery[] = delivery.followUps.map((item) => ({ ...item }));
  let current: Delivery = { ...delivery, followUps: list };
  const save = async () => {
    current = { ...current, followUps: list, updatedAt: Date.now() };
    current.pendingAt = pendingOf(current);
    await db.deliveries.put(current);
    announceSocial();
  };
  const stopAfter = (index: number, reason?: string) => {
    for (const rest of list.slice(index + 1)) {
      if (rest.status !== 'waiting') continue;
      rest.status = 'skipped';
      if (reason) rest.error = reason;
    }
  };

  const cut = list.findIndex((item) => item.status === 'sending');
  if (cut !== -1) {
    // Still fresh: another sender has it on the way.
    if (now - delivery.updatedAt < STALE_SENDING) return;
    list[cut] = { ...list[cut], status: 'failed', error: 'The app closed while this follow-up was being sent, so it may be there' };
    stopAfter(cut);
    await save();
    await addNotice(db, {
      workspaceId: post.workspaceId,
      kind: 'unsure',
      title: `A follow-up on ${name} may not have gone out`,
      body: `The app closed while it was being sent. Look on ${name}. The follow-ups after it were skipped.`,
      postId: post.id,
      runAt: delivery.runAt,
      accountId: account.id,
    });
    return;
  }

  for (let index = 0; index < list.length; index += 1) {
    const item = list[index];
    if (item.status !== 'waiting') continue;
    if (item.dueAt > now) break;
    // More than a day late, because the app was closed: the rest of the thread stays off the network.
    if (isTooLate(item.dueAt, now)) {
      item.status = 'skipped';
      item.error = 'More than a day late';
      stopAfter(index, 'More than a day late');
      await save();
      break;
    }
    const followUp = followUpToSend(item, post, index);
    if (!followUp) {
      item.status = 'skipped';
      if (post.approval) item.error = 'It changed and is waiting for approval';
      await save();
      continue;
    }
    const before = list.slice(0, index).reverse().find((entry) => entry.status === 'posted' && entry.remoteId);
    const parent: Published = before ? { remoteId: before.remoteId!, remoteRef: before.remoteRef, url: before.url } : root;
    item.status = 'sending';
    await save();
    let replySent = false;
    try {
      connector ??= await loadConnector(account.network);
      if (!connector.reply) throw new SocialSendError(`${name} can't take follow-ups`);
      const secrets = (await db.secrets.get(account.id))?.values ?? {};
      const rules = NETWORKS[account.network].followUps;
      const files = rules?.media ? await filesFor(db, post.workspaceId, account.network, followUp.media) : [];
      const context = {
        ...contextFor(db, account),
        createSending: () => {
          replySent = true;
        },
      };
      const sent = await connector.reply({ account, secrets, parent, root, text: followUp.text, media: files }, context);
      // Posted names the follow-up, which the next one answers: one with no id the app can keep is unsure.
      if (!idIn(sent?.remoteId)) throw new SocialSendError(`${name} took the follow-up but didn't say where it is`, { unsure: true });
      Object.assign(item, { status: 'posted', remoteId: sent.remoteId, remoteRef: sent.remoteRef, url: sent.url, error: undefined });
      await save();
    } catch (caught) {
      const error = plainError(caught, account.network, replySent);
      const tries = (item.tries ?? 0) + 1;
      if (error.retry && !error.unsure && tries < 3) {
        Object.assign(item, { status: 'waiting', tries, dueAt: now + 5 * MINUTE, error: error.message });
        await save();
        break;
      }
      // An unsure answer says the follow-up may be up, as the record is all a later look has (a plug says the same).
      const said = error.unsure && !/may be there/i.test(error.message) ? `${error.message.replace(/[.\s]+$/, '')}, so it may be there` : error.message;
      Object.assign(item, { status: 'failed', tries, error: said });
      stopAfter(index);
      await save();
      await addNotice(db, {
        workspaceId: post.workspaceId,
        kind: error.unsure ? 'unsure' : 'failed',
        title: error.unsure ? `A follow-up on ${name} may not have gone out` : `A follow-up on ${name} didn't go out`,
        body: `${error.message}. ${error.unsure ? `Look on ${name}. ` : ''}The follow-ups after it were skipped.`,
        postId: post.id,
        runAt: delivery.runAt,
        accountId: account.id,
      });
      break;
    }
  }
}

/**
 * A plug's check that is due. The repost or reply is written as "sending"
 * first, so the app closing halfway never runs a plug twice; a plug cut off
 * that way is marked as maybe run. A check more than a day late (the app
 * was closed) lets the moment go.
 */
async function checkPlug(db: SocialDatabase, post: SocialPost, account: SocialAccount, delivery: Delivery, now: number): Promise<void> {
  const run = delivery.plug;
  if (!run || !delivery.postedAt || !delivery.remoteId) return;
  let next: Delivery & { plug: PlugRun } = { ...delivery, plug: { ...run } };
  const save = async () => {
    next = { ...next, updatedAt: Date.now() };
    next.pendingAt = pendingOf(next);
    await db.deliveries.put(next);
    announceSocial();
  };
  if (run.status === 'sending') {
    if (now - delivery.updatedAt < STALE_SENDING) return;
    next.plug = { ...run, status: 'failed', error: 'The app closed while the plug was running, so it may have run' };
    await save();
    return;
  }
  if (run.status !== 'waiting') return;
  const times = plugCheckTimes(delivery.postedAt);
  // Every check that has come due is answered by this one look (plugChecksDue).
  const due = plugChecksDue(delivery.postedAt, run.checks.length, now);
  if (!due) return;
  const checkAt = due.latest;
  next.plug = { ...run, checks: [...run.checks, ...Array.from({ length: due.done - run.checks.length }, () => now)] };
  if (isTooLate(checkAt, now)) {
    next.plug.status = 'not-reached';
    next.plug.error = 'The app was closed when the plug was due to look';
    await save();
    return;
  }
  const plug = await db.plugs.get(run.plugId);
  if (!plug || !plug.on) {
    next.plug.status = 'not-reached';
    await save();
    return;
  }
  try {
    const connector = await loadConnector(account.network);
    const secrets = (await db.secrets.get(account.id))?.values ?? {};
    const target: Published = { remoteId: delivery.remoteId, remoteRef: delivery.remoteRef, url: delivery.url };
    const [stats] = connector.stats ? await connector.stats({ account, secrets, posts: [target] }, contextFor(db, account)) : [];
    const likes = stats?.likes ?? 0;
    next.plug.likes = likes;
    if (likes < plug.likes) {
      if (next.plug.checks.length >= times.length) next.plug.status = 'not-reached';
      await save();
      return;
    }
    next.plug.status = 'sending';
    await save();
    if (plug.action === 'repost' && connector.repost) await connector.repost({ account, secrets, target }, contextFor(db, account));
    else if (connector.reply) await connector.reply({ account, secrets, parent: target, root: target, text: plug.text, media: [] }, contextFor(db, account));
    next.plug = { ...next.plug, status: 'done', doneAt: Date.now() };
    await save();
    await addNotice(db, {
      workspaceId: post.workspaceId,
      kind: 'plug',
      title: `Your plug ran on ${networkName(account.network)}`,
      body: `The post reached ${likes} likes, so the app ${plug.action === 'repost' ? 'reposted it' : 'replied under it'}.`,
      postId: post.id,
      runAt: delivery.runAt,
      accountId: account.id,
    });
  } catch (caught) {
    const error = plainError(caught, account.network);
    next.plug = { ...next.plug, status: 'failed', error: error.unsure ? `${error.message}, so it may have run` : error.message };
    await save();
  }
}

/** Records still "sending" long after they started: the app closed mid-send, so nobody knows whether they went out. */
async function settleCutOff(db: SocialDatabase, now: number, here: (workspaceId: string) => boolean): Promise<void> {
  const sending = await db.deliveries.where('status').equals('sending').toArray();
  for (const delivery of sending) {
    // A send another computer has on its way arrives here by sync: only that computer knows how it ends.
    if (now - delivery.updatedAt < STALE_SENDING || !here(delivery.workspaceId)) continue;
    // When Post was pressed, kept the moment it was (sendRun's createSending); else, as nothing was pressed or
    // that write didn't land, when the send began: the earliest the post can have been made.
    await db.deliveries.update(delivery.id, { status: 'unsure', error: 'The app closed while this post was being sent', pendingAt: undefined, pressedAt: delivery.pressedAt ?? delivery.updatedAt });
    await addNotice(db, {
      workspaceId: delivery.workspaceId,
      kind: 'unsure',
      title: `A post to ${networkName(delivery.network)} may not have gone out`,
      body: `The app closed while the post was being sent. Look on ${networkName(delivery.network)}, then press Check again.`,
      postId: delivery.postId,
      runAt: delivery.runAt,
      accountId: delivery.accountId,
    });
  }
}

/** Fresh tokens before they run out, and a warning a week before one that can't be refreshed. */
async function upkeep(db: SocialDatabase, now: number): Promise<void> {
  // Sign-in windows no account here uses any more (web/cleanup.ts), once a session. It never waits on sending.
  if (isTauri()) {
    void db.secrets
      .toArray()
      .then((rows) => import('./web/cleanup').then(({ forgetUnusedSignIns }) => forgetUnusedSignIns(new Set(rows.map((row) => row.values.profile).filter((profile): profile is string => !!profile)))))
      .catch((error) => console.error('Social: unused sign-in windows could not be tidied', error));
  }
  const last = ((await db.meta.get('upkeepAt'))?.value as number | undefined) ?? 0;
  if (now - last < UPKEEP_EVERY) return;
  await db.meta.put({ key: 'upkeepAt', value: now });
  for (const account of await db.accounts.toArray()) {
    if (account.status !== 'ok' || !account.expiresAt) continue;
    const left = account.expiresAt - now;
    if (left > EXPIRY_WARNING * 2) continue;
    const secrets = (await db.secrets.get(account.id))?.values;
    if (!secrets) continue;
    try {
      const connector = await loadConnector(account.network);
      const fresh = connector.refresh ? await connector.refresh({ account, secrets }, contextFor(db, account)) : null;
      if (fresh) {
        await db.secrets.put({ accountId: account.id, values: { ...secrets, ...fresh.secrets } });
        await db.accounts.update(account.id, { expiresAt: fresh.expiresAt });
        continue;
      }
    } catch (error) {
      console.error('Social: a sign-in could not be refreshed', error);
    }
    const warned = (await db.meta.get(`expiryWarned:${account.id}`))?.value;
    if (left <= EXPIRY_WARNING && warned !== account.expiresAt) {
      await db.meta.put({ key: `expiryWarned:${account.id}`, value: account.expiresAt });
      const days = Math.max(0, Math.ceil(left / DAY));
      await addNotice(db, {
        workspaceId: account.workspaceId,
        kind: 'expiring',
        title: `The ${networkName(account.network)} sign-in for @${account.handle} runs out ${days <= 1 ? 'tomorrow' : `in ${days} days`}`,
        body: `Connect @${account.handle} again before then, or its posts won't go out.`,
        accountId: account.id,
      });
    }
  }
}

/** When the sender next has work, across every workspace. */
export async function nextDue(db: SocialDatabase, now = Date.now()): Promise<number | null> {
  // Only work this computer does: another computer's workspace would wake it every few seconds for nothing.
  const here = await sentHere(db);
  const times: number[] = [];
  for (const post of await db.posts.where('state').equals('scheduled').toArray()) {
    if (post.at === null || !here(post.workspaceId)) continue;
    const from = lookFrom(post, now);
    const run = repeatRuns(post, from, now + 400 * DAY, 50).find((entry) => !entry.skipped);
    if (run) times.push(Math.max(run.at, now));
  }
  const pending = await db.deliveries.orderBy('pendingAt').filter((delivery) => here(delivery.workspaceId)).first();
  if (pending?.pendingAt) times.push(pending.pendingAt);
  if (await db.deliveries.where('status').equals('sending').filter((delivery) => here(delivery.workspaceId)).count()) times.push(now + STALE_SENDING);
  if ((await db.accounts.filter((account) => !!account.expiresAt).count()) > 0) {
    const last = ((await db.meta.get('upkeepAt'))?.value as number | undefined) ?? 0;
    times.push(Math.max(now + MINUTE, last + UPKEEP_EVERY));
  }
  return times.length > 0 ? Math.min(...times) : null;
}

/** Notices nobody has read that need doing something: failures, checks, sign-ins, posts waiting for an OK. */
export async function badgeCount(db: SocialDatabase): Promise<number> {
  const acting = new Set(['failed', 'unsure', 'late', 'sign-in', 'expiring', 'approval']);
  return db.notices.filter((notice) => !notice.read && acting.has(notice.kind)).count();
}

/** Writes the next due time and the button's count for the port. */
export async function refreshPort(db = socialDb()): Promise<void> {
  const [due, badge] = await Promise.all([nextDue(db), badgeCount(db)]);
  // Never ask to be woken in the past: that would loop.
  setSocialDue(due === null ? null : Math.max(due, Date.now() + 5_000));
  setSocialBadge(badge);
}

let sending: Promise<void> | null = null;

/** Sends everything that's due now. Safe to call often; calls while one runs wait for it. */
export function sendDue(): Promise<void> {
  if (sending) return sending;
  sending = (async () => {
    const db = socialDb();
    try {
      await withSenderLock(async () => {
        const now = Date.now();
        const here = await sentHere(db);
        await settleCutOff(db, now, here);
        await sendNewRuns(db, now, here);
        await sendPending(db, Date.now(), here);
        await upkeep(db, Date.now());
      });
    } finally {
      await refreshPort(db).catch((error) => console.error('Social: the next due time could not be worked out', error));
      announceSocial();
      sending = null;
    }
  })();
  return sending;
}

/** Retry or Post now on a failed run: a try right away, or at `at`. */
export async function retryDelivery(id: string, at = Date.now()): Promise<void> {
  const db = socialDb();
  const delivery = await db.deliveries.get(id);
  if (!delivery || delivery.status === 'posted' || delivery.status === 'sending') return;
  // The 24 hour rule now counts from the time the person picked.
  await db.deliveries.update(id, { status: 'retrying', attempts: 0, nextTryAt: at, pendingAt: at, lateFrom: at, pendingRef: undefined, pressedAt: undefined, error: undefined, updatedAt: Date.now() });
  await db.notices.where('postId').equals(delivery.postId).modify((notice) => {
    if (notice.runAt === delivery.runAt && notice.accountId === delivery.accountId) notice.read = true;
  });
  await refreshPort(db);
  announceSocial();
}

/**
 * What Check again found: posted (it's there), not-found (it isn't, so it
 * can be sent again), pending (the network is still working on it),
 * not-listed (TikTok's list doesn't show it yet, which proves nothing), or
 * unknown (this post can't be looked up from here).
 */
export type CheckAnswer = 'posted' | 'not-found' | 'pending' | 'not-listed' | 'unknown';

/** Check again on an unsure run. Only a search that can see the post may answer "not there". */
export async function checkDelivery(id: string): Promise<CheckAnswer> {
  const db = socialDb();
  const delivery = await db.deliveries.get(id);
  if (!delivery || delivery.status !== 'unsure') return 'unknown';
  const [post, account] = await Promise.all([db.posts.get(delivery.postId), db.accounts.get(delivery.accountId)]);
  if (!post || !account) return 'unknown';
  // A search that can't see this post (no words, a story, a TikTok inbox upload) mustn't answer "not there": only the person can say.
  const rows = await db.media.bulkGet(mediaFor(post, account.network).map((item) => item.mediaId));
  const kinds = rows.flatMap((row) => (row ? [row.kind] : []));
  const ref = delivery.pendingRef;
  // Asked of the words the send carried, which the search looks for, not the post's words now.
  if (!canSearchFor(asSent(post, account.network, delivery.sent), account.network, kinds, !!ref, signedInOnSite(account))) return 'unknown';
  // What the send carried can't be told (a record from before sends kept it, the post saved since): only the person can say.
  const wanted = searchFor(delivery, post, account.network);
  if (!wanted) return 'unknown';
  const connector = await loadConnector(account.network);
  if (!connector.find) return 'unknown';
  const secrets = (await db.secrets.get(account.id))?.values ?? {};
  const found = await connector.find({ account, secrets, ref, ...wanted }, contextFor(db, account));
  if (found === 'pending' || found === 'unknown') return found;
  // A post found names itself: one with no id the app can keep says nothing.
  if (found && !idIn(found.remoteId)) return 'unknown';
  if (found) {
    // Found means it went out when it was sent, so its follow-ups and plug go on from there.
    await db.deliveries.put(await afterPosted(db, post, account, { ...delivery, pendingRef: undefined }, found, delivery.updatedAt));
    await refreshPort(db);
    announceSocial();
    return 'posted';
  }
  // TikTok lists a video only once it has finished processing it, so without the publish id not seeing it proves nothing.
  if (account.network === 'tiktok' && !ref) return 'not-listed';
  await db.deliveries.update(id, { status: 'failed', error: `The post isn't on ${networkName(account.network)}. Post it now to send it`, pendingRef: undefined, updatedAt: Date.now() });
  announceSocial();
  return 'not-found';
}
