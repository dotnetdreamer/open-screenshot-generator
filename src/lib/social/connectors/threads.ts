// Threads, through the Threads API at graph.threads.com. Meta's changelog
// (2025-06-06) says graph.threads.net answers too; the current docs use .com.
//
// Connecting: the person makes a Threads user token for their own Meta app
// (they need to be one of its Threads testers) and pastes it here. A
// long-lived token lasts 60 days, and refresh() renews it with
// th_refresh_token once a week after it's a day old. A short-lived one (an
// hour) can't be renewed. The expiry comes from /debug_token, which takes a
// tester's own token.
//
// Posting makes a container (POST /{user-id}/threads), waits until its status
// is FINISHED, then publishes it with threads_publish. Words alone are a TEXT
// post. Threads fetches pictures and videos itself, so each needs file.url;
// two to 20 files are a carousel. The topic (one tag, sent without the #)
// goes in topic_tag and who can reply in reply_control. Tokens go as the
// access_token parameter, the way every Threads example sends them.
//
// Numbers: views, likes, replies, reposts and quotes from each post's
// insights (threads_manage_insights is needed), followers from the
// followers_count user insight.
//
// Account details: userId. Secrets: accessToken.
//
// Checked on 2026-11-28 against developers.facebook.com/docs/threads/posts,
// /docs/threads/reference/publishing, /reply-management, /troubleshooting,
// /insights, /threads-profiles, /threads-media,
// /get-started/long-lived-tokens, /documentation/threads/troubleshooting/
// debug-access-token and the changelog.
// Not confirmed there: Meta marks the views and shares insights "in
// development", and how followers_count answers (a total_value is read, as
// for the other total metrics).

import { NETWORKS } from '../networks';
import type { ThreadsSettings } from '../types';
import { FIND_SLACK, SocialSendError, idIn, onlyMatch, type AccountRequest, type ConnectedAccount, type Connector, type ConnectorContext, type ListedSince, type Published, type RemotePost, type UploadFile } from './types';
import {
  QUICK_WAIT,
  VIDEO_WAIT,
  connectProblem,
  endsTheRun,
  expiryFrom,
  form,
  graphCall,
  graphTime,
  idFrom,
  listSince,
  metricValue,
  publishOnce,
  publishedState,
  refreshDue,
  refreshLongLived,
  untilRefused,
  waitForReady,
  type CallOptions,
  type GraphProblem,
  type InsightList,
  type Verdict,
} from './meta';

const NAME = 'Threads';
const HOST = 'https://graph.threads.com';
const API = `${HOST}/v1.0`;
const MEDIA_FIELDS = 'id,text,timestamp,permalink,media_type,media_url,thumbnail_url';

interface ThreadsAccount {
  userId: string;
  token: string;
}

interface ThreadsMedia {
  id: string;
  text?: string;
  timestamp?: string;
  permalink?: string;
  media_type?: string;
  media_url?: string;
  thumbnail_url?: string;
}

interface ThreadsUser {
  id?: string;
  username?: string;
  name?: string;
  threads_profile_picture_url?: string;
}

interface Numbers {
  views?: number;
  likes?: number;
  replies?: number;
  reposts?: number;
  quotes?: number;
}

/** What a failed container's error_message means, from Meta's troubleshooting page. */
const FAILURES: Record<string, string> = {
  FAILED_DOWNLOADING_VIDEO: "Threads couldn't fetch the video from its web address. Check Settings under Picture links",
  FAILED_PROCESSING_AUDIO: "Threads couldn't use the video's sound",
  FAILED_PROCESSING_VIDEO: "Threads couldn't use the video",
  INVALID_ASPEC_RATIO: 'The picture or video is too wide or too tall for Threads',
  INVALID_ASPECT_RATIO: 'The picture or video is too wide or too tall for Threads',
  INVALID_BIT_RATE: "Threads can't use the video's bit rate. Export the video again as a standard MP4",
  INVALID_DURATION: 'The video is too long or too short for Threads',
  INVALID_FRAME_RATE: "Threads can't use the video's frame rate",
  INVALID_AUDIO_CHANNELS: "Threads can't use the video's sound. Use mono or stereo sound",
  INVALID_AUDIO_CHANNEL_LAYOUT: "Threads can't use the video's sound. Use mono or stereo sound",
};

function explainThreads(problem: GraphProblem): Verdict | null {
  if (/LINK_LIMIT/.test(`${problem.message ?? ''} ${problem.userMessage ?? ''}`)) return { message: `Threads takes up to ${NETWORKS.threads.links} links in a post` };
  return null;
}

function accountOf(request: AccountRequest): ThreadsAccount {
  const token = request.secrets.accessToken;
  if (!token) throw new SocialSendError('Threads needs you to connect the account again', { signIn: true });
  return { userId: request.account.details.userId || request.account.remoteId, token };
}

function get<T>(context: ConnectorContext, token: string, path: string, params: Record<string, string> = {}): Promise<T> {
  return graphCall<T>(context, NAME, `${API}/${path}?${new URLSearchParams({ ...params, access_token: token })}`, {}, { explain: explainThreads });
}

function post<T>(context: ConnectorContext, token: string, path: string, params: Record<string, string | number | boolean | undefined>, options: CallOptions = {}): Promise<T> {
  return graphCall<T>(context, NAME, `${API}/${path}`, { method: 'POST', body: form({ ...params, access_token: token }) }, { explain: explainThreads, ...options });
}

async function create(context: ConnectorContext, account: ThreadsAccount, params: Record<string, string | number | boolean | undefined>): Promise<string> {
  return idFrom(await post<unknown>(context, account.token, `${account.userId}/threads`, params), NAME);
}

function mediaParams(file: UploadFile): Record<string, string | undefined> {
  const alt = file.alt?.trim() || undefined;
  return file.kind === 'video' ? { media_type: 'VIDEO', video_url: file.url, alt_text: alt } : { media_type: 'IMAGE', image_url: file.url, alt_text: alt };
}

function topicOf(settings: ThreadsSettings | undefined): string | undefined {
  return settings?.topic?.trim().replace(/^#+/, '').trim() || undefined;
}

async function waitForContainer(context: ConnectorContext, account: ThreadsAccount, id: string, noun: string): Promise<void> {
  await waitForReady(
    context,
    async () => {
      const container = await get<{ status?: string; error_message?: string } | null>(context, account.token, id, { fields: 'status,error_message' });
      const status = container?.status;
      if (status === 'FINISHED' || status === 'PUBLISHED') return true;
      if (status === 'ERROR') {
        console.error('Social: Threads could not use the media', container);
        throw new SocialSendError(FAILURES[container?.error_message ?? ''] ?? `Threads couldn't use the ${noun}`);
      }
      if (status === 'EXPIRED') throw new SocialSendError('The upload expired on Threads before it went out. The app tries again in a few minutes', { retry: true });
      return false;
    },
    noun === 'video' ? VIDEO_WAIT : QUICK_WAIT,
    () => new SocialSendError(`Threads is taking too long with the ${noun}. The app tries again in a few minutes`, { retry: true })
  );
}

async function permalinkOf(context: ConnectorContext, account: ThreadsAccount, mediaId: string): Promise<string | undefined> {
  try {
    const media = await get<{ permalink?: string } | null>(context, account.token, mediaId, { fields: 'permalink' });
    return media?.permalink;
  } catch {
    // The post is up; its link is only for show.
    return undefined;
  }
}

async function numbersOf(context: ConnectorContext, token: string, id: string): Promise<Numbers> {
  const body = await get<InsightList | null>(context, token, `${id}/insights`, { metric: 'views,likes,replies,reposts,quotes' });
  return { views: metricValue(body, 'views'), likes: metricValue(body, 'likes'), replies: metricValue(body, 'replies'), reposts: metricValue(body, 'reposts'), quotes: metricValue(body, 'quotes') };
}

function toRemote(item: ThreadsMedia, numbers: Numbers | undefined): RemotePost {
  const shared = numbers && (numbers.reposts !== undefined || numbers.quotes !== undefined) ? (numbers.reposts ?? 0) + (numbers.quotes ?? 0) : undefined;
  return {
    remoteId: item.id,
    url: item.permalink,
    text: item.text ?? '',
    postedAt: graphTime(item.timestamp) ?? Date.now(),
    thumb: item.media_type === 'VIDEO' ? (item.thumbnail_url ?? item.media_url) : (item.media_url ?? item.thumbnail_url),
    views: numbers?.views,
    likes: numbers?.likes,
    comments: numbers?.replies,
    reposts: shared,
  };
}

/**
 * The account's own posts made since `since`, newest first, and whether
 * that's all of them (listSince). Someone else's post the person reposted is
 * left out.
 */
async function threadsSince(request: AccountRequest & { since: number }, context: ConnectorContext): Promise<ListedSince<ThreadsMedia>> {
  const account = accountOf(request);
  const query = new URLSearchParams({ fields: MEDIA_FIELDS, limit: '50', since: String(Math.floor(request.since / 1000)), access_token: account.token });
  const listed = await listSince<ThreadsMedia>(context, NAME, `${API}/${account.userId}/threads?${query}`, {}, (item) => graphTime(item.timestamp), request.since, (item) => idIn(item.id), explainThreads);
  return { items: listed.items.filter((item) => item.media_type !== 'REPOST_FACADE'), whole: listed.whole };
}

async function recentThreads(request: AccountRequest & { since: number }, context: ConnectorContext): Promise<RemotePost[]> {
  const account = accountOf(request);
  const { items } = await threadsSince(request, context);
  const numbers = untilRefused((id: string) => numbersOf(context, account.token, id));
  const out: RemotePost[] = [];
  for (const item of items) out.push(toRemote(item, await numbers(item.id)));
  return out;
}

/** Connects with a Threads user token pasted from Meta's developer tools. */
export async function connectThreadsWithToken(input: { token: string }, context: ConnectorContext): Promise<ConnectedAccount> {
  const token = input.token.trim();
  if (!token) throw new SocialSendError("Paste the Threads access token you made in Meta's developer tools");
  let me: ThreadsUser | null;
  try {
    me = await get<ThreadsUser | null>(context, token, 'me', { fields: 'id,username,name,threads_profile_picture_url' });
  } catch (error) {
    throw connectProblem(error, NAME);
  }
  const id = me?.id;
  if (!me || !id) throw new SocialSendError("Threads didn't say which account the token is for");
  let expiresAt: number | undefined;
  try {
    const debug = await get<{ data?: { expires_at?: unknown } } | null>(context, token, 'debug_token', { input_token: token });
    expiresAt = expiryFrom(debug?.data?.expires_at);
  } catch {
    // The expiry is a nicety; renewing the token tells it later.
  }
  return {
    remoteId: id,
    handle: me.username || id,
    name: me.name?.trim() || me.username || id,
    avatar: me.threads_profile_picture_url,
    details: { userId: id },
    secrets: { accessToken: token },
    ...(expiresAt ? { expiresAt } : {}),
  };
}

export const threads: Connector = {
  network: 'threads',

  async publish(request, context) {
    const account = accountOf(request);
    const settings = request.settings as ThreadsSettings | undefined;
    const files = request.media.slice(0, NETWORKS.threads.maxImages);
    const missing = files.find((file) => !file.url);
    if (missing) throw new SocialSendError(`Threads only takes ${missing.kind === 'video' ? 'videos' : 'pictures'} from a web address. Set that up in Settings under Picture links`);
    const text = request.text.trim() ? request.text : undefined;
    const shared = { text, topic_tag: topicOf(settings), reply_control: settings?.replyControl || undefined };
    let containerId: string;
    let noun = 'post';
    if (files.length === 0) {
      if (!text) throw new SocialSendError('A Threads post needs words, a picture or a video');
      containerId = await create(context, account, { media_type: 'TEXT', ...shared });
    } else if (files.length === 1) {
      noun = files[0].kind === 'video' ? 'video' : 'picture';
      containerId = await create(context, account, { ...mediaParams(files[0]), ...shared });
    } else {
      const children: string[] = [];
      for (const file of files) children.push(await create(context, account, { ...mediaParams(file), is_carousel_item: true }));
      for (const [index, file] of files.entries()) if (file.kind === 'video') await waitForContainer(context, account, children[index], 'video');
      containerId = await create(context, account, { media_type: 'CAROUSEL', children: children.join(','), ...shared });
    }
    await waitForContainer(context, account, containerId, noun);
    const mediaId = await publishOnce(
      NAME,
      () => post<unknown>(context, account.token, `${account.userId}/threads_publish`, { creation_id: containerId }, { unsure: true, containerCheck: true }),
      async () => publishedState((await get<{ status?: string } | null>(context, account.token, containerId, { fields: 'status' }))?.status)
    );
    const published: Published = { remoteId: mediaId };
    const url = await permalinkOf(context, account, mediaId);
    if (url) published.url = url;
    return published;
  },

  async stats(request, context) {
    const account = accountOf(request);
    const numbers = untilRefused((id: string) => numbersOf(context, account.token, id));
    const out: RemotePost[] = [];
    for (const sent of request.posts) {
      let item: ThreadsMedia | null;
      try {
        item = await get<ThreadsMedia | null>(context, account.token, sent.remoteId, { fields: MEDIA_FIELDS });
      } catch (error) {
        if (endsTheRun(error, context)) throw error;
        // Deleted on Threads.
        continue;
      }
      if (item?.id) out.push(toRemote(item, await numbers(item.id)));
    }
    return out;
  },

  async recent(request, context) {
    return recentThreads(request, context);
  },

  async followers(request, context) {
    const account = accountOf(request);
    const body = await get<InsightList | null>(context, account.token, `${account.userId}/threads_insights`, { metric: 'followers_count' });
    return metricValue(body, 'followers_count') ?? null;
  },

  async find(request, context) {
    // Without words there's nothing to tell the post by: only the person can say.
    if (!request.text.trim()) return 'unknown';
    const listed = await threadsSince({ ...request, since: request.after - FIND_SLACK }, context);
    const found = onlyMatch(listed, request.text, request.after, { text: (item) => item.text ?? '', time: (item) => graphTime(item.timestamp), id: (item) => idIn(item.id) });
    return found && found !== 'unknown' ? { remoteId: found.id, url: found.permalink } : found;
  },

  async refresh(request, context) {
    if (!refreshDue(request.account)) return null;
    return refreshLongLived(context, NAME, `${HOST}/refresh_access_token`, 'th_refresh_token', request.secrets.accessToken);
  },
};
