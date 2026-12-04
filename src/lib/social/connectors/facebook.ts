// Facebook Pages, through the Graph API with a Page access token, or a
// person's own profile through their signed-in facebook.com in a window of
// the app (details.auth 'browser', in ../web/facebook.ts), which needs no
// Meta app.
//
// Connecting: the person makes an access token for their own Meta app in the
// Graph API Explorer and pastes it here. A User token lists the Pages the
// person can post to (/me/accounts), each with a Page token of its own, and
// every Page becomes an account; a Page token connects that one Page. A Page
// token made from a long-lived User token never runs out. One made from a
// short-lived User token (the Explorer's default, about an hour) runs out
// with it, so the expiry Meta's token debugger gives is kept. Extending the
// User token in Meta's Access Token Debugger before pasting it gives Page
// tokens that last.
//
// Posting needs pages_manage_posts, pages_read_engagement and
// pages_show_list, and the CREATE_CONTENT task on the Page:
// - words: POST /{page-id}/feed with message.
// - pictures: each goes to /{page-id}/photos unpublished (published=false,
//   the bytes as `source`), then one /{page-id}/feed post attaches them all
//   as attached_media[n]={"media_fbid":...}. Meta deletes unpublished
//   pictures nobody posts within about a day.
// - a video: one multipart POST to /{page-id}/videos with `source` and
//   `description`. Above 100 MB or 20 minutes it goes in pieces instead,
//   with upload_phase start, transfer and finish.
// - a story: a picture is uploaded unpublished, then posted with
//   /{page-id}/photo_stories; a video starts at /{page-id}/video_stories,
//   sends its bytes to the upload_url Meta gives and finishes there.
// hostPictureOnPage puts a picture on the Page unpublished and returns the
// web address of its biggest copy, for Instagram and Threads, which only
// fetch files from a web address.
//
// Numbers: reactions, comments and shares from each post, and views from the
// post_media_view insight, which replaced post_impressions in November 2025
// (it needs read_insights; without it views stay empty). Followers from the
// Page's followers_count, or fan_count.
//
// Account details: pageId, category. Secrets: pageToken.
//
// Checked on 2026-11-28 against developers.facebook.com/docs/pages-api/posts,
// /docs/graph-api/reference/page/photos, /page/feed, /page/videos, /page,
// /user/accounts, /post, /object/reactions, /debug_token,
// /docs/video-api/overview, /docs/video-api/guides/publishing,
// /docs/video-api/guides/reels-publishing, /docs/page-stories-api and
// /documentation/pages-api/platforminsights/page/deprecated-metrics.
// Not confirmed there:
// - Meta's Video API overview calls graph-video.facebook.com deprecated for
//   uploads and sends them to graph.facebook.com, while its publishing guide
//   still shows graph-video. This file uses graph.facebook.com.
// - The size and length limits of a one-request video upload aren't in the
//   current docs (they used to be 1 GB and 20 minutes).
// - That a Page token asking for /me/accounts gets error 100 is how Graph
//   has answered, not something the docs say.
// - A video's id is kept for the post. stats() reads post fields, which a
//   video id lacks, so it skips a video sent from here; recent() still lists
//   that video, as a post with an id of its own.

import { NETWORKS } from '../networks';
import { notOnSite, signedInOnSite } from './site';
import { FIND_SLACK, SocialSendError, bearer, idIn, onlyMatch, type AccountRequest, type ConnectedAccount, type Connector, type ConnectorContext, type ListedSince, type Published, type RemotePost, type UploadFile } from './types';
import {
  FACEBOOK_GRAPH,
  GRAPH_VERSION,
  RUPLOAD,
  connectProblem,
  debugExpiry,
  endsTheRun,
  form,
  graphCall,
  graphTime,
  idFrom,
  listPages,
  listSince,
  metricValue,
  untilRefused,
  uploadBytes,
  uploadUrl,
  type CallOptions,
  type GraphPage,
  type InsightList,
} from './meta';

const NAME = 'Facebook';
/** Bigger or longer videos go up in pieces. */
const ONE_REQUEST_BYTES = 100_000_000;
const ONE_REQUEST_MS = 20 * 60_000;
const PAGE_FIELDS = 'id,name,username,category,picture.type(large){url}';
const POST_FIELDS = 'id,message,created_time,permalink_url,full_picture,shares,reactions.summary(total_count).limit(0),comments.summary(total_count).limit(0)';

interface Page {
  pageId: string;
  token: string;
}

interface FacebookPost {
  id: string;
  message?: string;
  created_time?: string;
  permalink_url?: string;
  full_picture?: string;
  shares?: { count?: number };
  reactions?: { summary?: { total_count?: number } };
  comments?: { summary?: { total_count?: number } };
}

function call<T>(context: ConnectorContext, token: string, path: string, init: { method?: string; body?: BodyInit } = {}, options: CallOptions = {}): Promise<T> {
  return graphCall<T>(context, NAME, `${FACEBOOK_GRAPH}/${path}`, { ...init, headers: bearer(token) }, options);
}

function pageOf(request: Pick<AccountRequest, 'secrets'> & { account: { remoteId: string; details: Record<string, string> } }): Page {
  const token = request.secrets.pageToken;
  if (!token) throw new SocialSendError('Facebook needs you to connect the Page again', { signIn: true });
  return { pageId: request.account.details.pageId || request.account.remoteId, token };
}

function postUrl(id: string): string {
  return `https://www.facebook.com/${id}`;
}

function videoUrl(pageId: string, videoId: string): string {
  return `https://www.facebook.com/${pageId}/videos/${videoId}`;
}

/** Puts a picture on the Page without posting it, and gives back its photo id. */
async function uploadPhoto(context: ConnectorContext, page: Page, file: UploadFile): Promise<string> {
  const body = new FormData();
  body.set('source', file.blob, file.name || 'picture.jpg');
  body.set('published', 'false');
  if (file.alt?.trim()) body.set('alt_text_custom', file.alt.trim());
  return idFrom(await call<unknown>(context, page.token, `${page.pageId}/photos`, { method: 'POST', body }), NAME);
}

async function publishPictures(context: ConnectorContext, page: Page, pictures: UploadFile[], text: string): Promise<Published> {
  const ids: string[] = [];
  for (const picture of pictures) {
    ids.push(await uploadPhoto(context, page, picture));
    context.progress?.(ids.length / (pictures.length + 1));
  }
  const body = form({ message: text.trim() ? text : undefined });
  ids.forEach((id, index) => body.set(`attached_media[${index}]`, JSON.stringify({ media_fbid: id })));
  const id = idFrom(await call<unknown>(context, page.token, `${page.pageId}/feed`, { method: 'POST', body }, { unsure: true }), NAME, true);
  return { remoteId: id, url: postUrl(id) };
}

async function publishVideo(context: ConnectorContext, page: Page, file: UploadFile, text: string): Promise<Published> {
  if (file.blob.size > ONE_REQUEST_BYTES || (file.duration ?? 0) > ONE_REQUEST_MS) return publishVideoInPieces(context, page, file, text);
  const body = new FormData();
  body.set('source', file.blob, file.name || 'video.mp4');
  if (text.trim()) body.set('description', text);
  const id = idFrom(await call<unknown>(context, page.token, `${page.pageId}/videos`, { method: 'POST', body }, { unsure: true }), NAME, true);
  return { remoteId: id, url: videoUrl(page.pageId, id) };
}

/** A big video in the pieces Facebook asks for: it names the byte range of each next piece. */
async function publishVideoInPieces(context: ConnectorContext, page: Page, file: UploadFile, text: string): Promise<Published> {
  const size = file.blob.size;
  const path = `${page.pageId}/videos`;
  const started = await call<{ video_id?: string; upload_session_id?: string; start_offset?: string; end_offset?: string } | null>(context, page.token, path, {
    method: 'POST',
    body: form({ upload_phase: 'start', file_size: size }),
  });
  const videoId = started?.video_id;
  const session = started?.upload_session_id;
  if (!videoId || !session) throw new SocialSendError("Facebook didn't start the video upload. The app tries again in a few minutes", { retry: true });
  let from = Number(started?.start_offset ?? 0);
  let to = Number(started?.end_offset ?? 0);
  while (from < to) {
    const body = new FormData();
    body.set('upload_phase', 'transfer');
    body.set('upload_session_id', session);
    body.set('start_offset', String(from));
    body.set('video_file_chunk', file.blob.slice(from, to), file.name || 'video.mp4');
    const step = await call<{ start_offset?: string; end_offset?: string } | null>(context, page.token, path, { method: 'POST', body });
    const nextFrom = Number(step?.start_offset);
    const nextTo = Number(step?.end_offset);
    if (!Number.isFinite(nextFrom) || !Number.isFinite(nextTo) || nextFrom <= from) {
      throw new SocialSendError('Facebook stopped taking the video partway. The app tries again in a few minutes', { retry: true });
    }
    from = nextFrom;
    to = nextTo;
    context.progress?.(Math.min(0.95, from / size));
  }
  const finished = await call<{ success?: boolean } | null>(context, page.token, path, { method: 'POST', body: form({ upload_phase: 'finish', upload_session_id: session, description: text.trim() ? text : undefined }) }, { unsure: true });
  if (finished?.success === false) throw new SocialSendError("Facebook took the video but didn't post it");
  return { remoteId: videoId, url: videoUrl(page.pageId, videoId) };
}

async function publishStory(context: ConnectorContext, page: Page, file: UploadFile | undefined): Promise<Published> {
  if (!file) throw new SocialSendError('A Facebook story needs a picture or a video');
  if (file.kind === 'image') {
    const photoId = await uploadPhoto(context, page, file);
    const story = await call<{ success?: boolean; post_id?: string } | null>(context, page.token, `${page.pageId}/photo_stories`, { method: 'POST', body: form({ photo_id: photoId }) }, { unsure: true });
    if (story?.success === false) throw new SocialSendError("Facebook didn't post the story");
    return { remoteId: story?.post_id ? String(story.post_id) : photoId };
  }
  const path = `${page.pageId}/video_stories`;
  const started = await call<{ video_id?: string; upload_url?: string } | null>(context, page.token, path, { method: 'POST', body: form({ upload_phase: 'start' }) });
  const videoId = started?.video_id;
  if (!videoId) throw new SocialSendError("Facebook didn't start the story upload. The app tries again in a few minutes", { retry: true });
  await uploadBytes(context, NAME, uploadUrl(started?.upload_url, `${RUPLOAD}/video-upload/${GRAPH_VERSION}/${videoId}`), page.token, file);
  const story = await call<{ success?: boolean; post_id?: string } | null>(context, page.token, path, { method: 'POST', body: form({ upload_phase: 'finish', video_id: videoId }) }, { unsure: true });
  if (story?.success === false) throw new SocialSendError("Facebook didn't post the story");
  return { remoteId: story?.post_id ? String(story.post_id) : videoId };
}

/** The web address of the widest copy Facebook made of a picture. */
function largestImage(images: Array<{ width?: number; source?: string }> | undefined): string | undefined {
  let best: { width?: number; source?: string } | undefined;
  for (const image of images ?? []) if (image.source && (!best || (image.width ?? 0) > (best.width ?? 0))) best = image;
  return best?.source;
}

/**
 * Puts a picture on the Page without posting it and returns a public web
 * address of it, for the networks that only fetch pictures (Instagram,
 * Threads). Facebook deletes the picture within about a day, which is long
 * enough for them to fetch it.
 */
export async function hostPictureOnPage(account: { remoteId: string; details: Record<string, string> }, secrets: Record<string, string>, file: UploadFile, context: ConnectorContext): Promise<string> {
  if (file.kind !== 'image') throw new SocialSendError('Only pictures can get a web address through the Facebook Page');
  const page = pageOf({ account, secrets });
  const photoId = await uploadPhoto(context, page, file);
  const photo = await call<{ images?: Array<{ width?: number; source?: string }> } | null>(context, page.token, `${photoId}?${new URLSearchParams({ fields: 'images' })}`);
  const source = largestImage(photo?.images);
  if (!source) throw new SocialSendError("Facebook didn't give back a web address for the picture. The app tries again in a few minutes", { retry: true });
  return source;
}

function pageAccount(page: GraphPage, token: string, expiresAt: number | undefined): ConnectedAccount {
  return {
    remoteId: page.id,
    handle: page.username || page.id,
    name: page.name?.trim() || page.username || page.id,
    avatar: page.picture?.data?.url,
    details: page.category ? { pageId: page.id, category: page.category } : { pageId: page.id },
    secrets: { pageToken: token },
    ...(expiresAt ? { expiresAt } : {}),
  };
}

/**
 * Connects with an access token pasted from Meta's developer tools. A User
 * token gives one account per Page the person can post to, a Page token
 * gives that Page.
 */
export async function connectFacebookWithToken(input: { token: string }, context: ConnectorContext): Promise<ConnectedAccount[]> {
  const token = input.token.trim();
  if (!token) throw new SocialSendError("Paste the access token you made in Meta's developer tools");
  try {
    const pages = await listPages(context, NAME, token, `${PAGE_FIELDS},access_token,tasks`);
    if (pages) {
      const usable = pages.flatMap((page) => (page.access_token && (!page.tasks || page.tasks.includes('CREATE_CONTENT')) ? [{ page, pageToken: page.access_token }] : []));
      if (usable.length === 0) throw new SocialSendError("Facebook didn't list any Page this token can post to. Make a new token and pick your Page when Facebook asks");
      // Every Page token made from one User token lasts as long as the others.
      const expiresAt = await debugExpiry(context, NAME, usable[0].pageToken, token);
      return usable.map(({ page, pageToken }) => pageAccount(page, pageToken, expiresAt));
    }
    const page = await call<GraphPage | null>(context, token, `me?${new URLSearchParams({ fields: PAGE_FIELDS })}`);
    if (!page?.id) throw new SocialSendError("Facebook didn't say which Page the token is for");
    return [pageAccount(page, token, await debugExpiry(context, NAME, token, token))];
  } catch (error) {
    throw connectProblem(error, NAME);
  }
}

function toRemote(post: FacebookPost, views: number | undefined): RemotePost {
  return {
    remoteId: post.id,
    url: post.permalink_url || postUrl(post.id),
    text: post.message ?? '',
    postedAt: graphTime(post.created_time) ?? Date.now(),
    thumb: post.full_picture,
    views,
    likes: post.reactions?.summary?.total_count ?? 0,
    comments: post.comments?.summary?.total_count ?? 0,
    reposts: post.shares?.count ?? 0,
  };
}

async function viewsOf(context: ConnectorContext, token: string, id: string): Promise<number | undefined> {
  const body = await call<InsightList | null>(context, token, `${id}/insights?${new URLSearchParams({ metric: 'post_media_view' })}`);
  return metricValue(body, 'post_media_view');
}

/** The Page's posts made since `since`, newest first, and whether that's all of them (listSince). */
function postsSince(request: AccountRequest & { since: number }, context: ConnectorContext): Promise<ListedSince<FacebookPost>> {
  const page = pageOf(request);
  const query = new URLSearchParams({ fields: POST_FIELDS, limit: '100', since: String(Math.floor(request.since / 1000)) });
  return listSince<FacebookPost>(context, NAME, `${FACEBOOK_GRAPH}/${page.pageId}/posts?${query}`, { headers: bearer(page.token) }, (post) => graphTime(post.created_time), request.since, (post) => idIn(post.id));
}

async function recentPosts(request: AccountRequest & { since: number }, context: ConnectorContext): Promise<RemotePost[]> {
  const page = pageOf(request);
  const { items } = await postsSince(request, context);
  const views = untilRefused((id: string) => viewsOf(context, page.token, id));
  const out: RemotePost[] = [];
  for (const post of items) out.push(toRemote(post, await views(post.id)));
  return out;
}

/** The window's code for a profile signed in on facebook.com (../web/facebook.ts), loaded the first time one posts. */
const web = () => import('../web/facebook');

export const facebook: Connector = {
  network: 'facebook',

  async publish(request, context) {
    if (signedInOnSite(request.account)) {
      if (request.kind === 'story') throw notOnSite(NAME, 'A story');
      return (await web()).publishInWindow(request, context);
    }
    const page = pageOf(request);
    if (request.kind === 'story') return publishStory(context, page, request.media[0]);
    const video = request.media.find((file) => file.kind === 'video');
    if (video) return publishVideo(context, page, video, request.text);
    const pictures = request.media.filter((file) => file.kind === 'image').slice(0, NETWORKS.facebook.maxImages);
    if (pictures.length > 0) return publishPictures(context, page, pictures, request.text);
    if (!request.text.trim()) throw new SocialSendError('A Facebook post needs words, a picture or a video');
    const id = idFrom(await call<unknown>(context, page.token, `${page.pageId}/feed`, { method: 'POST', body: form({ message: request.text }) }, { unsure: true }), NAME, true);
    return { remoteId: id, url: postUrl(id) };
  },

  async stats(request, context) {
    if (signedInOnSite(request.account)) return (await web()).statsInWindow(request.account, request.secrets, request.posts, context);
    const page = pageOf(request);
    const views = untilRefused((id: string) => viewsOf(context, page.token, id));
    const out: RemotePost[] = [];
    for (const sent of request.posts) {
      let post: FacebookPost | null;
      try {
        post = await call<FacebookPost | null>(context, page.token, `${sent.remoteId}?${new URLSearchParams({ fields: POST_FIELDS })}`);
      } catch (error) {
        if (endsTheRun(error, context)) throw error;
        // Deleted on Facebook, or a video or story id, which has no post fields.
        continue;
      }
      if (post?.id) out.push(toRemote(post, await views(post.id)));
    }
    return out;
  },

  async recent(request, context) {
    // Facebook's website spells its dates with hidden letters, so a profile's own posts can't be told by when.
    if (signedInOnSite(request.account)) return [];
    return recentPosts(request, context);
  },

  async followers(request, context) {
    if (signedInOnSite(request.account)) return null;
    const page = pageOf(request);
    const body = await call<{ followers_count?: number; fan_count?: number } | null>(context, page.token, `${page.pageId}?${new URLSearchParams({ fields: 'followers_count,fan_count' })}`);
    const count = body?.followers_count ?? body?.fan_count;
    return typeof count === 'number' ? count : null;
  },

  async find(request, context) {
    if (signedInOnSite(request.account)) return (await web()).findInWindow(request.account, request.secrets, request.text, request.after, context, request.ref);
    // Without words there's nothing to tell the post by: only the person can say.
    if (!request.text.trim()) return 'unknown';
    const listed = await postsSince({ ...request, since: request.after - FIND_SLACK }, context);
    const found = onlyMatch(listed, request.text, request.after, { text: (post) => post.message ?? '', time: (post) => graphTime(post.created_time), id: (post) => idIn(post.id) });
    return found && found !== 'unknown' ? { remoteId: found.id, url: found.permalink_url || postUrl(found.id) } : found;
  },

  // A Page token made from a long-lived User token never runs out, and a
  // short-lived one can't be extended without the app's secret.
  async refresh() {
    return null;
  },
};
