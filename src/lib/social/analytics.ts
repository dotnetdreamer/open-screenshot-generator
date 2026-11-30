// Reading the numbers back from the networks for Analytics: each account's
// recent posts (made here or in the network's own app) with their views,
// likes, comments and reposts, and its followers today. Stored in the
// Social database so the charts work offline and history builds up.

import { loadConnector } from './connectors';
import type { Published, RemotePost } from './connectors/types';
import { socialDb } from './db';
import { announceSocial } from './events';
import { NETWORKS } from './networks';
import { accountContext } from './store';
import { dayKey } from './tz';
import type { Delivery, FollowerDay, NetworkId, PostStat, SocialAccount, SocialPost } from './types';
import { captionFor } from './validate';

const SIX_MONTHS = 183 * 24 * 60 * 60 * 1000;

export interface AccountRefresh {
  accountId: string;
  posts: number;
  followers: number | null;
  /** In plain words, when the network said no. */
  error?: string;
}

/**
 * The words a delivery went out with: the copy kept when it was sent. Without
 * one, a one-off post's caption (it can't change once sent); a series'
 * caption may have changed since, so it gets none rather than a later edit's.
 */
export function sentWords(delivery: Pick<Delivery, 'sent'>, post: Pick<SocialPost, 'caption' | 'networks' | 'repeat'> | undefined, network: NetworkId): string | undefined {
  if (delivery.sent) return delivery.sent.text;
  return post && !post.repeat ? captionFor(post, network) : undefined;
}

/**
 * A post's numbers with its time and words taken from what was sent, where
 * the network gave none (LinkedIn's numbers come without them). Without a
 * time a post falls outside every date range.
 */
export function withWhatWasSent(remote: RemotePost, sent: { postedAt?: number; text?: string } | undefined): RemotePost {
  if (!sent) return remote;
  return { ...remote, postedAt: remote.postedAt || sent.postedAt || 0, text: remote.text || sent.text || '' };
}

function toStat(account: SocialAccount, remote: RemotePost, postId: string | undefined): PostStat {
  return {
    key: `${account.id}|${remote.remoteId}`,
    accountId: account.id,
    workspaceId: account.workspaceId,
    network: account.network,
    remoteId: remote.remoteId,
    url: remote.url,
    text: remote.text,
    thumb: remote.thumb,
    postedAt: remote.postedAt,
    views: remote.views,
    likes: remote.likes,
    comments: remote.comments,
    reposts: remote.reposts,
    fetchedAt: Date.now(),
    postId,
  };
}

/**
 * The same post can come back twice: TikTok keeps a post under its publish id
 * until it is public and then lists it under its video id. One per address.
 */
function oncePerPost(posts: RemotePost[]): RemotePost[] {
  const seen = new Map<string, RemotePost>();
  for (const post of posts) {
    const key = post.url || post.remoteId;
    if (!seen.has(key)) seen.set(key, post);
  }
  return Array.from(seen.values());
}

/**
 * Reads every account of the workspace again. One account failing doesn't
 * stop the others. Runs under the sender's lock: TikTok and Pinterest hand
 * out a new refresh token on every refresh, so two calls refreshing at once
 * would leave one of them holding a dead token.
 */
export async function refreshAnalytics(workspaceId: string, zone: string, onAccount?: (result: AccountRefresh) => void): Promise<AccountRefresh[]> {
  const locks = typeof navigator !== 'undefined' ? (navigator as Navigator & { locks?: LockManager }).locks : undefined;
  if (!locks) return readAll(workspaceId, zone, onAccount);
  return locks.request('osg-social-sender', () => readAll(workspaceId, zone, onAccount));
}

async function readAll(workspaceId: string, zone: string, onAccount?: (result: AccountRefresh) => void): Promise<AccountRefresh[]> {
  const db = socialDb();
  const accounts = (await db.accounts.where('workspaceId').equals(workspaceId).toArray()).filter((account) => account.status === 'ok');
  const results: AccountRefresh[] = [];
  for (const account of accounts) {
    const result: AccountRefresh = { accountId: account.id, posts: 0, followers: null };
    try {
      const found = await accountContext(account.id);
      if (!found) throw new Error('Connect the account again');
      const connector = await loadConnector(account.network);
      const deliveries = await db.deliveries.where('accountId').equals(account.id).toArray();
      const ours = new Map(deliveries.filter((delivery) => delivery.remoteId).map((delivery) => [delivery.remoteId!, delivery.postId]));
      const since = Date.now() - SIX_MONTHS;
      const remote: RemotePost[] = [];
      if (connector.recent) remote.push(...(await connector.recent({ account, secrets: found.secrets, since }, found.context)));
      // Posts sent from here that the account's feed didn't list (a network that can't read the feed, say).
      if (connector.stats) {
        const listed = new Set(remote.map((post) => post.remoteId));
        const missing: Published[] = deliveries.filter((delivery) => delivery.remoteId && !listed.has(delivery.remoteId) && (delivery.postedAt ?? 0) >= since).map((delivery) => ({ remoteId: delivery.remoteId!, remoteRef: delivery.remoteRef, url: delivery.url }));
        if (missing.length > 0) {
          const posts = new Map((await db.posts.bulkGet(Array.from(new Set(deliveries.map((delivery) => delivery.postId))))).flatMap((post) => (post ? [[post.id, post] as const] : [])));
          const sent = new Map(deliveries.filter((delivery) => delivery.remoteId).map((delivery) => {
            return [delivery.remoteId!, { postedAt: delivery.postedAt, text: sentWords(delivery, posts.get(delivery.postId), account.network) }] as const;
          }));
          const numbers = await connector.stats({ account, secrets: found.secrets, posts: missing }, found.context);
          remote.push(...numbers.map((post) => withWhatWasSent(post, sent.get(post.remoteId))));
        }
      }
      const unique = oncePerPost(remote);
      await db.stats.bulkPut(unique.map((post) => toStat(account, post, ours.get(post.remoteId))));
      result.posts = unique.length;
      if (connector.followers) {
        const followers = await connector.followers({ account, secrets: found.secrets }, found.context);
        if (typeof followers === 'number') {
          const row: FollowerDay = { key: `${account.id}|${dayKey(Date.now(), zone)}`, accountId: account.id, date: dayKey(Date.now(), zone), followers };
          await db.followers.put(row);
          result.followers = followers;
        }
      }
    } catch (error) {
      console.error(`Social: reading ${NETWORKS[account.network].name} numbers failed`, error);
      result.error = error instanceof Error ? error.message : `${NETWORKS[account.network].name} didn't send its numbers`;
    }
    results.push(result);
    onAccount?.(result);
  }
  await db.meta.put({ key: `analyticsAt:${workspaceId}`, value: Date.now() });
  announceSocial();
  return results;
}

export async function readAnalytics(workspaceId: string): Promise<{ stats: PostStat[]; followers: FollowerDay[]; refreshedAt: number | null }> {
  const db = socialDb();
  const accounts = (await db.accounts.where('workspaceId').equals(workspaceId).primaryKeys()) as string[];
  const [stats, followers, meta] = await Promise.all([
    db.stats.where('workspaceId').equals(workspaceId).toArray(),
    db.followers.where('accountId').anyOf(accounts.length > 0 ? accounts : ['none']).toArray(),
    db.meta.get(`analyticsAt:${workspaceId}`),
  ]);
  return { stats, followers, refreshedAt: (meta?.value as number | undefined) ?? null };
}
