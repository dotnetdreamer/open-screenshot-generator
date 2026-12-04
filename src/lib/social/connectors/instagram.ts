// Instagram professional accounts, through Meta's Instagram API in either of
// its two forms, kept in the account's details as `login`:
// - instagram: a token made under "API setup with Instagram business login"
//   in the app dashboard (it starts with IG). Calls go to graph.instagram.com
//   as /me. Meta says dashboard tokens last 60 days, and refresh() renews
//   one with ig_refresh_token once it's a day old.
// - facebook: a Facebook Page token, or a User token whose Pages have an
//   Instagram account linked. Calls go to graph.facebook.com with that
//   Page's token, as Meta's host table says, and the Instagram account's id.
//   A Page token made from a long-lived User token doesn't run out.
//
// Posting makes a media container, waits until Instagram reports FINISHED,
// then publishes it with media_publish. Instagram fetches pictures itself, so
// each needs file.url (a JPEG); Settings under Picture links sets that up.
// Through a Page a video's bytes go up as a resumable upload
// (upload_type=resumable, then a POST to rupload.facebook.com/ig-api-upload/
// with an OAuth header and offset and file_size headers). Meta documents that
// upload for Facebook Login only, so with an Instagram token a video needs
// file.url too. One video is a Reel (share_to_feed from the settings, the
// cover from coverAt as thumb_offset); two to 10 files are a carousel; a
// story is one picture or video (media_type=STORIES), with no caption.
// Collaborators (up to 3 usernames) go on feed pictures, Reels and
// carousels. Meta allows 100 posts a day through the API for each account.
//
// Numbers: like_count and comments_count from the media, views from its
// insights (the views metric; impressions and plays give errors for media
// made after 2024-07-02). Followers from followers_count.
//
// Account details: login ('instagram' or 'facebook'), igUserId, pageId
// (through a Page). Secrets: accessToken.
//
// Checked on 2026-11-28 against developers.facebook.com/docs/instagram-platform/
// content-publishing, /instagram-api-with-instagram-login/content-publishing,
// /instagram-api-with-instagram-login/get-started, /business-login (refresh),
// /instagram-graph-api/reference/ig-user/media, /reference/ig-container,
// /reference/instagram-media, /reference/instagram-media/insights, the error
// codes reference and the changelog.
// Not confirmed there:
// - The IG Media reference marks caption "for Instagram API with Facebook
//   Login only", in a sentence that may be about the @ symbol. stats() and
//   recent() read the caption with both kinds of token.
// - A failed container's status is "an error subcode" with no example, so
//   any 2207xxx number in it is read.
// - The carousel limit: the reference says 20 items, the error reference 10.
//   This file keeps to networks.ts (10).

import { LIMITS, NETWORKS } from '../networks';
import type { InstagramSettings } from '../types';
import { FIND_SLACK, SocialSendError, bearer, idIn, onlyMatch, type AccountRequest, type ConnectedAccount, type Connector, type ConnectorContext, type ListedSince, type Published, type RemotePost, type UploadFile } from './types';
import {
  FACEBOOK_GRAPH,
  GRAPH_VERSION,
  INSTAGRAM_GRAPH,
  QUICK_WAIT,
  RUPLOAD,
  VIDEO_WAIT,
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
  publishOnce,
  publishedState,
  refreshDue,
  refreshLongLived,
  untilRefused,
  uploadBytes,
  uploadUrl,
  waitForReady,
  type CallOptions,
  type GraphPage,
  type GraphProblem,
  type InsightList,
  type Verdict,
} from './meta';

const NAME = 'Instagram';
const REFRESH_URL = 'https://graph.instagram.com/refresh_access_token';
const LOGIN_FIELDS = 'user_id,username,name,profile_picture_url,followers_count,account_type';
const LINKED_FIELDS = 'id,username,name,profile_picture_url,followers_count';
const MEDIA_FIELDS = 'id,caption,timestamp,permalink,media_type,media_url,thumbnail_url,like_count,comments_count';

const NEEDS_PICTURE_URL = 'Instagram only takes pictures from a web address. Set that up in Settings under Picture links';
const NEEDS_VIDEO_URL = 'With an Instagram token, Instagram only takes videos from a web address. Set that up in Settings under Picture links, or connect Instagram through a Facebook Page';

type Login = 'instagram' | 'facebook';

interface Api {
  login: Login;
  base: string;
  /** The account in a path: me with an Instagram token, the Instagram account's id through a Page. */
  owner: string;
  token: string;
}

interface IgMedia {
  id: string;
  caption?: string;
  timestamp?: string;
  permalink?: string;
  media_type?: string;
  media_url?: string;
  thumbnail_url?: string;
  like_count?: number;
  comments_count?: number;
}

interface IgUser {
  id: string;
  username?: string;
  name?: string;
  profile_picture_url?: string;
}

/** Instagram's own error subcodes, from its error code reference. */
const SUBCODES: Record<number, Verdict> = {
  2207001: { message: 'Instagram had a problem on its side. The app tries again in a few minutes', retry: true },
  2207003: { message: 'Instagram took too long to fetch the file. The app tries again in a few minutes', retry: true },
  2207004: { message: 'The picture is too big for Instagram. Pictures need to be under 8 MB' },
  2207005: { message: 'Instagram only takes JPEG pictures' },
  2207006: { message: "Instagram couldn't find the upload. The app tries again in a few minutes", retry: true },
  2207008: { message: 'Instagram lost track of the upload. The app tries again in a few minutes', retry: true },
  2207009: { message: 'Instagram takes pictures from 4:5 tall to 1.91:1 wide. Crop the picture to fit' },
  2207010: { message: 'The caption is too long for Instagram, or has more than 30 hashtags or 20 mentions' },
  2207020: { message: 'The upload expired on Instagram. The app tries again in a few minutes', retry: true },
  2207026: { message: "Instagram can't use the video's format. Use an MP4 or MOV video" },
  2207027: { message: "Instagram hasn't finished with the upload yet. The app tries again in a few minutes", retry: true },
  2207028: { message: 'An Instagram carousel needs 2 to 10 pictures or videos' },
  2207032: { message: "Instagram couldn't make the post. The app tries again in a few minutes", retry: true },
  2207042: { message: "Instagram's daily limit on posts from apps is used up. Try again tomorrow" },
  2207050: { message: 'Instagram says the account is restricted. Open the Instagram app and follow its steps' },
  2207051: { message: "Instagram held the post back to protect its community. If that's a mistake, tell Instagram in its app" },
  2207052: { message: "Instagram couldn't fetch the file from its web address. Check Settings under Picture links" },
  2207053: { message: 'Instagram had a problem with the upload. The app tries again in a few minutes', retry: true },
  2207057: { message: "The video's cover is set past the end of the video" },
};

function explainInstagram(problem: GraphProblem): Verdict | null {
  return problem.subcode !== undefined ? (SUBCODES[problem.subcode] ?? null) : null;
}

function apiFor(request: AccountRequest): Api {
  const token = request.secrets.accessToken;
  if (!token) throw new SocialSendError('Instagram needs you to connect the account again', { signIn: true });
  if (request.account.details.login === 'facebook') return { login: 'facebook', base: FACEBOOK_GRAPH, owner: request.account.details.igUserId || request.account.remoteId, token };
  return { login: 'instagram', base: INSTAGRAM_GRAPH, owner: 'me', token };
}

function call<T>(context: ConnectorContext, api: Api, path: string, init: { method?: string; body?: BodyInit } = {}, options: CallOptions = {}): Promise<T> {
  return graphCall<T>(context, NAME, `${api.base}/${path}`, { ...init, headers: bearer(api.token) }, { explain: explainInstagram, ...options });
}

/** Instagram fetches pictures itself, and videos too with an Instagram token, so each needs a web address before anything is sent. */
function checkSources(api: Api, files: UploadFile[]): void {
  if (files.some((file) => file.kind === 'image' && !file.url)) throw new SocialSendError(NEEDS_PICTURE_URL);
  if (api.login === 'instagram' && files.some((file) => file.kind === 'video' && !file.url)) throw new SocialSendError(NEEDS_VIDEO_URL);
}

async function create(context: ConnectorContext, api: Api, params: Record<string, string | number | boolean | undefined>): Promise<{ id: string; uri?: string }> {
  const body = await call<{ id?: string; uri?: string } | null>(context, api, `${api.owner}/media`, { method: 'POST', body: form(params) });
  return { id: idFrom(body, NAME), uri: body?.uri };
}

/** A video container: its bytes uploaded through a Page, or fetched from file.url with an Instagram token. */
async function videoContainer(context: ConnectorContext, api: Api, file: UploadFile, params: Record<string, string | number | boolean | undefined>): Promise<string> {
  if (api.login === 'facebook') {
    const created = await create(context, api, { ...params, upload_type: 'resumable' });
    await uploadBytes(context, NAME, uploadUrl(created.uri, `${RUPLOAD}/ig-api-upload/${GRAPH_VERSION}/${created.id}`), api.token, file, explainInstagram);
    return created.id;
  }
  return (await create(context, api, { ...params, video_url: file.url })).id;
}

/** The cover frame in milliseconds, kept inside the video, as Instagram asks. */
function thumbOffset(file: UploadFile): number | undefined {
  if (typeof file.coverAt !== 'number' || file.coverAt <= 0) return undefined;
  const last = typeof file.duration === 'number' && file.duration > 0 ? file.duration - 1 : file.coverAt;
  return Math.round(Math.min(file.coverAt, last));
}

function collaboratorsOf(settings: InstagramSettings | undefined): string | undefined {
  const names = (settings?.collaborators ?? []).map((name) => name.trim().replace(/^@/, '')).filter(Boolean).slice(0, LIMITS.instagramCollaborators);
  return names.length > 0 ? JSON.stringify(names) : undefined;
}

function nounOf(files: UploadFile[]): string {
  if (files.length > 1) return 'post';
  return files[0]?.kind === 'video' ? 'video' : 'picture';
}

function containerFailure(status: string | undefined, noun: string): SocialSendError {
  const subcode = /\b22070\d{2}\b/.exec(status ?? '')?.[0];
  const known = subcode ? SUBCODES[Number(subcode)] : undefined;
  return known ? new SocialSendError(known.message, { retry: known.retry }) : new SocialSendError(`Instagram couldn't use the ${noun}`);
}

async function waitForContainer(context: ConnectorContext, api: Api, id: string, noun: string, limitMs: number): Promise<void> {
  await waitForReady(
    context,
    async () => {
      const container = await call<{ status_code?: string; status?: string } | null>(context, api, `${id}?${new URLSearchParams({ fields: 'status_code,status' })}`);
      const code = container?.status_code;
      if (code === 'FINISHED' || code === 'PUBLISHED') return true;
      if (code === 'ERROR') {
        console.error('Social: Instagram could not use the media', container);
        throw containerFailure(container?.status, noun);
      }
      if (code === 'EXPIRED') throw new SocialSendError('The upload expired on Instagram before it went out. The app tries again in a few minutes', { retry: true });
      return false;
    },
    limitMs,
    () => new SocialSendError(`Instagram is taking too long with the ${noun}. The app tries again in a few minutes`, { retry: true })
  );
}

/** Two to 10 pictures and videos: a container for each, then one for the carousel that carries the caption. */
async function carouselContainer(context: ConnectorContext, api: Api, files: UploadFile[], shared: Record<string, string | undefined>): Promise<string> {
  const children: string[] = [];
  for (const file of files) {
    children.push(
      file.kind === 'video'
        ? await videoContainer(context, api, file, { media_type: 'VIDEO', is_carousel_item: true, thumb_offset: thumbOffset(file) })
        : (await create(context, api, { image_url: file.url, is_carousel_item: true, alt_text: file.alt?.trim() || undefined })).id
    );
  }
  for (const [index, file] of files.entries()) if (file.kind === 'video') await waitForContainer(context, api, children[index], 'video', VIDEO_WAIT);
  return (await create(context, api, { media_type: 'CAROUSEL', children: children.join(','), ...shared })).id;
}

async function permalinkOf(context: ConnectorContext, api: Api, mediaId: string): Promise<string | undefined> {
  try {
    const media = await call<{ permalink?: string } | null>(context, api, `${mediaId}?${new URLSearchParams({ fields: 'permalink' })}`);
    return media?.permalink;
  } catch {
    // The post is up; its link is only for show.
    return undefined;
  }
}

function toRemote(media: IgMedia, views: number | undefined): RemotePost {
  return {
    remoteId: media.id,
    url: media.permalink,
    text: media.caption ?? '',
    postedAt: graphTime(media.timestamp) ?? Date.now(),
    thumb: media.media_type === 'VIDEO' ? (media.thumbnail_url ?? media.media_url) : (media.media_url ?? media.thumbnail_url),
    views,
    likes: media.like_count,
    comments: media.comments_count,
  };
}

async function viewsOf(context: ConnectorContext, api: Api, id: string): Promise<number | undefined> {
  const body = await call<InsightList | null>(context, api, `${id}/insights?${new URLSearchParams({ metric: 'views' })}`);
  return metricValue(body, 'views');
}

/** The account's posts made since `since`, newest first, and whether that's all of them (listSince). */
function mediaSince(request: AccountRequest & { since: number }, context: ConnectorContext): Promise<ListedSince<IgMedia>> {
  const api = apiFor(request);
  const query = new URLSearchParams({ fields: MEDIA_FIELDS, limit: '50', since: String(Math.floor(request.since / 1000)) });
  return listSince<IgMedia>(context, NAME, `${api.base}/${api.owner}/media?${query}`, { headers: bearer(api.token) }, (item) => graphTime(item.timestamp), request.since, (item) => idIn(item.id), explainInstagram);
}

async function recentMedia(request: AccountRequest & { since: number }, context: ConnectorContext): Promise<RemotePost[]> {
  const api = apiFor(request);
  const { items } = await mediaSince(request, context);
  const views = untilRefused((id: string) => viewsOf(context, api, id));
  const out: RemotePost[] = [];
  for (const item of items) out.push(toRemote(item, await views(item.id)));
  return out;
}

function igAccount(user: IgUser, login: Login, token: string, extra: { pageId?: string; expiresAt?: number } = {}): ConnectedAccount {
  return {
    remoteId: user.id,
    handle: user.username || user.id,
    name: user.name?.trim() || user.username || user.id,
    avatar: user.profile_picture_url,
    details: extra.pageId ? { login, igUserId: user.id, pageId: extra.pageId } : { login, igUserId: user.id },
    secrets: { accessToken: token },
    ...(extra.expiresAt ? { expiresAt: extra.expiresAt } : {}),
  };
}

async function connectInstagramLogin(context: ConnectorContext, token: string): Promise<ConnectedAccount> {
  const me = await graphCall<{ user_id?: string | number; id?: string; username?: string; name?: string; profile_picture_url?: string } | null>(
    context,
    NAME,
    `${INSTAGRAM_GRAPH}/me?${new URLSearchParams({ fields: LOGIN_FIELDS })}`,
    { headers: bearer(token) },
    { explain: explainInstagram }
  );
  // user_id is the professional account's id; id is only the app's own id for the person.
  const id = me?.user_id ?? me?.id;
  if (!me || id === undefined || id === '') throw new SocialSendError("Instagram didn't say which account the token is for");
  return igAccount({ ...me, id: String(id) }, 'instagram', token);
}

async function connectThroughPages(context: ConnectorContext, token: string): Promise<ConnectedAccount[]> {
  const pages = await listPages(context, NAME, token, `id,name,access_token,instagram_business_account{${LINKED_FIELDS}}`);
  if (pages) {
    const linked = pages.flatMap((page) => {
      const user = page.instagram_business_account;
      return page.access_token && user?.id ? [{ page, pageToken: page.access_token, user: { ...user, id: user.id } }] : [];
    });
    if (linked.length === 0) throw new SocialSendError("None of the Facebook Pages for this token has an Instagram account linked. Link the Instagram account in the Page's settings and try again");
    // Every Page token made from one User token lasts as long as the others.
    const expiresAt = await debugExpiry(context, NAME, linked[0].pageToken, token);
    return linked.map(({ page, pageToken, user }) => igAccount(user, 'facebook', pageToken, { pageId: page.id, expiresAt }));
  }
  const page = await graphCall<GraphPage | null>(context, NAME, `${FACEBOOK_GRAPH}/me?${new URLSearchParams({ fields: `id,name,instagram_business_account{${LINKED_FIELDS}}` })}`, { headers: bearer(token) });
  const user = page?.instagram_business_account;
  if (!page || !user?.id) throw new SocialSendError("The Facebook Page has no Instagram account linked. Link the Instagram account in the Page's settings and try again");
  return [igAccount({ ...user, id: user.id }, 'facebook', token, { pageId: page.id, expiresAt: await debugExpiry(context, NAME, token, token) })];
}

/**
 * Connects with a token pasted from Meta's developer tools. An Instagram
 * token (it starts with IG) is one account on graph.instagram.com. A Facebook
 * token (EA) gives every Page it reaches that has an Instagram account
 * linked, each posting with that Page's token.
 */
export async function connectInstagramWithToken(input: { token: string }, context: ConnectorContext): Promise<ConnectedAccount[]> {
  const token = input.token.trim();
  if (!token) throw new SocialSendError("Paste the access token you made in Meta's developer tools");
  try {
    if (/^EA/.test(token)) return await connectThroughPages(context, token);
    try {
      return [await connectInstagramLogin(context, token)];
    } catch (error) {
      // A token of neither known shape may still be a Facebook one.
      if (/^IG/.test(token)) throw error;
      return await connectThroughPages(context, token);
    }
  } catch (error) {
    throw connectProblem(error, NAME);
  }
}

export const instagram: Connector = {
  network: 'instagram',

  async publish(request, context) {
    const api = apiFor(request);
    const settings = request.settings as InstagramSettings | undefined;
    const story = request.kind === 'story';
    const files = story ? request.media.slice(0, 1) : request.media.slice(0, NETWORKS.instagram.maxImages);
    if (files.length === 0) throw new SocialSendError('Instagram needs a picture or a video');
    checkSources(api, files);
    const caption = request.text.trim() ? request.text : undefined;
    const collaborators = collaboratorsOf(settings);
    const noun = nounOf(files);
    const file = files[0];
    let containerId: string;
    if (story) {
      containerId = file.kind === 'video' ? await videoContainer(context, api, file, { media_type: 'STORIES' }) : (await create(context, api, { media_type: 'STORIES', image_url: file.url })).id;
    } else if (files.length > 1) {
      containerId = await carouselContainer(context, api, files, { caption, collaborators });
    } else if (file.kind === 'video') {
      containerId = await videoContainer(context, api, file, { media_type: 'REELS', caption, collaborators, share_to_feed: settings?.shareToFeed !== false, thumb_offset: thumbOffset(file) });
    } else {
      containerId = (await create(context, api, { image_url: file.url, caption, collaborators, alt_text: file.alt?.trim() || undefined })).id;
    }
    await waitForContainer(context, api, containerId, noun, files.some((item) => item.kind === 'video') ? VIDEO_WAIT : QUICK_WAIT);
    const mediaId = await publishOnce(
      NAME,
      () => call<unknown>(context, api, `${api.owner}/media_publish`, { method: 'POST', body: form({ creation_id: containerId }) }, { unsure: true, containerCheck: true }),
      async () => publishedState((await call<{ status_code?: string } | null>(context, api, `${containerId}?${new URLSearchParams({ fields: 'status_code' })}`))?.status_code)
    );
    const published: Published = { remoteId: mediaId };
    const url = await permalinkOf(context, api, mediaId);
    if (url) published.url = url;
    return published;
  },

  async stats(request, context) {
    const api = apiFor(request);
    const views = untilRefused((id: string) => viewsOf(context, api, id));
    const out: RemotePost[] = [];
    for (const sent of request.posts) {
      let media: IgMedia | null;
      try {
        media = await call<IgMedia | null>(context, api, `${sent.remoteId}?${new URLSearchParams({ fields: MEDIA_FIELDS })}`);
      } catch (error) {
        if (endsTheRun(error, context)) throw error;
        // Deleted on Instagram, or a story past its day.
        continue;
      }
      if (media?.id) out.push(toRemote(media, await views(media.id)));
    }
    return out;
  },

  async recent(request, context) {
    return recentMedia(request, context);
  },

  async followers(request, context) {
    const api = apiFor(request);
    const body = await call<{ followers_count?: number } | null>(context, api, `${api.owner}?${new URLSearchParams({ fields: 'followers_count' })}`);
    const count = body?.followers_count;
    return typeof count === 'number' ? count : null;
  },

  async find(request, context) {
    // Without a caption there's nothing to tell the post by: only the person can say.
    if (!request.text.trim()) return 'unknown';
    const listed = await mediaSince({ ...request, since: request.after - FIND_SLACK }, context);
    const found = onlyMatch(listed, request.text, request.after, { text: (item) => item.caption ?? '', time: (item) => graphTime(item.timestamp), id: (item) => idIn(item.id) });
    return found && found !== 'unknown' ? { remoteId: found.id, url: found.permalink } : found;
  },

  async refresh(request, context) {
    // A Page token made from a long-lived User token never runs out, and a short-lived one can't be renewed without the app's secret.
    if (request.account.details.login !== 'instagram' || !refreshDue(request.account)) return null;
    return refreshLongLived(context, NAME, REFRESH_URL, 'ig_refresh_token', request.secrets.accessToken);
  },
};
