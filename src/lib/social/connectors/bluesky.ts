// Bluesky, through the AT Protocol's own HTTP API (XRPC). It takes calls from
// a web page, so it works in the browser build as well as the desktop app,
// and it needs no developer app: the person makes an app password in
// Bluesky's settings and types it here with their handle.
//
// A post is a record in the person's repository: pictures are uploaded as
// blobs first, a video goes through Bluesky's video service (which hands
// back a blob once it has processed the file), and links, @mentions and
// #tags are marked as facets by their byte positions, or Bluesky shows them
// as plain words. Numbers come from the public AppView, which needs no
// sign-in; Bluesky reports no views.

import { graphemes } from '../counting';
import {
  FIND_SLACK,
  SocialSendError,
  allRows,
  idIn,
  onlyMatch,
  pause,
  readJson,
  readSince,
  sendRequest,
  timeIn,
  type AccountRequest,
  type ConnectedAccount,
  type Connector,
  type ConnectorContext,
  type ListedSince,
  type Published,
  type RemotePost,
  type UploadFile,
} from './types';

const NAME = 'Bluesky';
const DEFAULT_SERVICE = 'https://bsky.social';
const PUBLIC_API = 'https://public.api.bsky.app';
const VIDEO_SERVICE = 'https://video.bsky.app';

interface Session {
  accessJwt: string;
  refreshJwt: string;
  handle: string;
  did: string;
  didDoc?: { service?: Array<{ id: string; type: string; serviceEndpoint: string }> };
  active?: boolean;
  status?: string;
}

interface BlobRef {
  $type: 'blob';
  ref: { $link: string };
  mimeType: string;
  size: number;
}

function describe(body: unknown): string | null {
  if (!body || typeof body !== 'object') return null;
  const { error, message } = body as { error?: string; message?: string };
  if (error === 'AuthenticationRequired' || error === 'AuthFactorTokenRequired') return 'Bluesky turned the handle or app password down. Check both and try again';
  if (error === 'AccountTakedown') return 'Bluesky has taken this account down';
  if (error === 'RateLimitExceeded') return 'Bluesky says too many posts went out at once. The app tries again in a few minutes';
  if (error === 'BlobTooLarge') return 'Bluesky says a file is too big';
  if (message && /too long|grapheme/i.test(message)) return 'The post is too long for Bluesky';
  return message ? `Bluesky said: ${message}` : null;
}

function normalizeHandle(handle: string): string {
  return handle.trim().replace(/^@/, '').toLowerCase();
}

function normalizeService(service: string | undefined): string {
  const value = (service ?? '').trim().replace(/\/+$/, '');
  if (!value) return DEFAULT_SERVICE;
  return /^https?:\/\//i.test(value) ? value : `https://${value}`;
}

/** The personal data server from the account's DID document, where its posts live. */
function pdsOf(session: Session, fallback: string): string {
  const entry = session.didDoc?.service?.find((service) => service.id === '#atproto_pds' || service.type === 'AtprotoPersonalDataServer');
  return entry?.serviceEndpoint?.replace(/\/+$/, '') || fallback;
}

function tokenExpiry(jwt: string): number | null {
  try {
    const payload = JSON.parse(atob(jwt.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))) as { exp?: number };
    return typeof payload.exp === 'number' ? payload.exp * 1000 : null;
  } catch {
    return null;
  }
}

async function xrpc<T>(context: ConnectorContext, base: string, method: string, init: RequestInit & { query?: Record<string, string> } = {}, options: { unsure?: boolean } = {}): Promise<T> {
  const query = init.query ? `?${new URLSearchParams(init.query).toString()}` : '';
  const response = await sendRequest(context, NAME, `${base}/xrpc/${method}${query}`, init, { unsureOnTimeout: options.unsure });
  return readJson<T>(response, NAME, describe);
}

/** A session good for the next few minutes: refreshed when the access token is about to run out, or already has. */
async function session(account: { details: Record<string, string> }, secrets: Record<string, string>, context: ConnectorContext): Promise<{ pds: string; did: string; access: string }> {
  const pds = account.details.pds || DEFAULT_SERVICE;
  const did = account.details.did;
  const expiry = secrets.accessJwt ? tokenExpiry(secrets.accessJwt) : null;
  if (secrets.accessJwt && expiry !== null && expiry - Date.now() > 5 * 60_000) return { pds, did, access: secrets.accessJwt };
  if (!secrets.refreshJwt) throw new SocialSendError('Bluesky needs you to connect the account again', { signIn: true });
  let fresh: Session;
  try {
    fresh = await xrpc<Session>(context, pds, 'com.atproto.server.refreshSession', { method: 'POST', headers: { Authorization: `Bearer ${secrets.refreshJwt}` } });
  } catch (error) {
    if (error instanceof SocialSendError && !error.retry) throw new SocialSendError('Bluesky needs you to connect the account again', { signIn: true });
    throw error;
  }
  await context.saveSecrets({ accessJwt: fresh.accessJwt, refreshJwt: fresh.refreshJwt });
  return { pds, did: fresh.did || did, access: fresh.accessJwt };
}

const encoder = new TextEncoder();

function byteIndex(text: string, charIndex: number): number {
  return encoder.encode(text.slice(0, charIndex)).length;
}

interface Facet {
  index: { byteStart: number; byteEnd: number };
  features: Array<{ $type: string; uri?: string; did?: string; tag?: string }>;
}

/** Links, @mentions and #tags as Bluesky marks them. Mentions of handles that don't resolve stay plain words. */
export async function facetsFor(text: string, context: ConnectorContext): Promise<Facet[]> {
  const facets: Facet[] = [];
  const add = (start: number, end: number, feature: Facet['features'][number]) =>
    facets.push({ index: { byteStart: byteIndex(text, start), byteEnd: byteIndex(text, end) }, features: [feature] });

  for (const match of text.matchAll(/(^|[\s(])((?:https?:\/\/)[^\s<>"]+)/giu)) {
    const url = match[2].replace(/[.,;:!?)\]}'"]+$/u, '');
    const start = (match.index ?? 0) + match[1].length;
    add(start, start + url.length, { $type: 'app.bsky.richtext.facet#link', uri: url });
  }
  for (const match of text.matchAll(/(^|[\s(])#([^\s#.,;:!?()[\]{}"']*[^\d\s#.,;:!?()[\]{}"'][^\s#.,;:!?()[\]{}"']*)/gu)) {
    const tag = match[2];
    if (graphemes(tag).length > 64) continue;
    const start = (match.index ?? 0) + match[1].length;
    add(start, start + tag.length + 1, { $type: 'app.bsky.richtext.facet#tag', tag });
  }
  const mentions = Array.from(text.matchAll(/(^|[\s(])@([a-zA-Z0-9][a-zA-Z0-9.-]*\.[a-zA-Z]{2,})/g));
  for (const match of mentions) {
    const handle = match[2].replace(/\.+$/, '');
    try {
      const resolved = await xrpc<{ did: string }>(context, PUBLIC_API, 'com.atproto.identity.resolveHandle', { query: { handle } });
      const start = (match.index ?? 0) + match[1].length;
      add(start, start + handle.length + 1, { $type: 'app.bsky.richtext.facet#mention', did: resolved.did });
    } catch {
      // Not a Bluesky handle: left as words.
    }
  }
  return facets.sort((a, b) => a.index.byteStart - b.index.byteStart);
}

async function uploadBlob(context: ConnectorContext, pds: string, access: string, file: UploadFile): Promise<BlobRef> {
  const result = await xrpc<{ blob: BlobRef }>(context, pds, 'com.atproto.repo.uploadBlob', {
    method: 'POST',
    headers: { Authorization: `Bearer ${access}`, 'Content-Type': file.type },
    body: file.blob,
  });
  return result.blob;
}

interface JobStatus {
  jobId: string;
  state: string;
  blob?: BlobRef;
  error?: string;
  message?: string;
  progress?: number;
}

/** A video through Bluesky's video service, which checks and converts it and hands back the blob for the post. */
async function uploadVideo(context: ConnectorContext, pds: string, did: string, access: string, file: UploadFile): Promise<BlobRef> {
  const host = new URL(pds).host;
  const auth = await xrpc<{ token: string }>(context, pds, 'com.atproto.server.getServiceAuth', {
    headers: { Authorization: `Bearer ${access}` },
    query: { aud: `did:web:${host}`, lxm: 'com.atproto.repo.uploadBlob', exp: String(Math.floor(Date.now() / 1000) + 30 * 60) },
  });
  const name = `${Date.now()}.${file.type.includes('quicktime') ? 'mov' : 'mp4'}`;
  const response = await sendRequest(context, NAME, `${VIDEO_SERVICE}/xrpc/app.bsky.video.uploadVideo?${new URLSearchParams({ did, name })}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${auth.token}`, 'Content-Type': file.type || 'video/mp4' },
    body: file.blob,
  });
  // An upload the service already has answers 409 with the same job.
  let job: JobStatus;
  if (response.status === 409) {
    const body = (await response.json().catch(() => ({}))) as { jobId?: string };
    if (!body.jobId) throw new SocialSendError('Bluesky already has this video but did not say where');
    job = { jobId: body.jobId, state: 'JOB_STATE_CREATED' };
  } else {
    const body = await readJson<JobStatus | { jobStatus: JobStatus }>(response, NAME, describe);
    job = 'jobStatus' in body ? body.jobStatus : body;
  }
  const deadline = Date.now() + 10 * 60_000;
  while (!job.blob) {
    if (job.state === 'JOB_STATE_FAILED') throw new SocialSendError(job.message ? `Bluesky couldn't use the video: ${job.message}` : "Bluesky couldn't use the video");
    if (Date.now() > deadline) throw new SocialSendError('Bluesky took too long with the video. The app tries again in a few minutes', { retry: true });
    if (typeof job.progress === 'number') context.progress?.(Math.min(0.95, job.progress / 100));
    await pause(1500, context.signal);
    const status = await xrpc<{ jobStatus: JobStatus }>(context, VIDEO_SERVICE, 'app.bsky.video.getJobStatus', { query: { jobId: job.jobId } });
    job = status.jobStatus;
  }
  return job.blob;
}

async function embedFor(context: ConnectorContext, pds: string, did: string, access: string, media: UploadFile[]): Promise<Record<string, unknown> | undefined> {
  if (media.length === 0) return undefined;
  const video = media.find((file) => file.kind === 'video');
  if (video) {
    const blob = await uploadVideo(context, pds, did, access, video);
    return {
      $type: 'app.bsky.embed.video',
      video: blob,
      aspectRatio: { width: video.width, height: video.height },
      ...(video.alt ? { alt: video.alt } : {}),
    };
  }
  const images = [];
  for (const file of media.slice(0, 4)) {
    const blob = await uploadBlob(context, pds, access, file);
    images.push({ alt: file.alt ?? '', image: blob, aspectRatio: { width: file.width, height: file.height } });
  }
  return { $type: 'app.bsky.embed.images', images };
}

function postUrl(handle: string, uri: string): string {
  const rkey = uri.split('/').pop() ?? '';
  return `https://bsky.app/profile/${handle}/post/${rkey}`;
}

async function createPost(
  context: ConnectorContext,
  account: { handle: string; details: Record<string, string> },
  secrets: Record<string, string>,
  text: string,
  media: UploadFile[],
  extra: { reply?: { root: Published; parent: Published }; languages?: string[] }
): Promise<Published> {
  const { pds, did, access } = await session(account, secrets, context);
  const embed = await embedFor(context, pds, did, access, media);
  const facets = await facetsFor(text, context);
  const record: Record<string, unknown> = {
    $type: 'app.bsky.feed.post',
    text,
    createdAt: new Date().toISOString(),
  };
  if (facets.length > 0) record.facets = facets;
  if (embed) record.embed = embed;
  if (extra.languages && extra.languages.length > 0) record.langs = extra.languages.slice(0, 3);
  if (extra.reply) {
    record.reply = {
      root: { uri: extra.reply.root.remoteId, cid: extra.reply.root.remoteRef },
      parent: { uri: extra.reply.parent.remoteId, cid: extra.reply.parent.remoteRef },
    };
  }
  const created = await xrpc<{ uri?: unknown; cid?: unknown } | null>(
    context,
    pds,
    'com.atproto.repo.createRecord',
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${access}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ repo: did, collection: 'app.bsky.feed.post', record }),
    },
    { unsure: true }
  );
  // An answer without the post's address may still mean the post is there: Check again finds out, never a second send.
  const uri = typeof created?.uri === 'string' ? created.uri : '';
  const cid = typeof created?.cid === 'string' ? created.cid : '';
  if (!uri.startsWith('at://') || !cid) throw new SocialSendError("Bluesky took the post but didn't say where it is. Look on Bluesky before sending it again", { unsure: true });
  return { remoteId: uri, remoteRef: cid, url: postUrl(account.handle, uri) };
}

interface FeedPost {
  uri: string;
  cid: string;
  author: { did: string; handle: string };
  record: { text?: string; createdAt?: string };
  embed?: { $type?: string; images?: Array<{ thumb?: string }>; thumbnail?: string; media?: { images?: Array<{ thumb?: string }>; thumbnail?: string } };
  likeCount?: number;
  repostCount?: number;
  replyCount?: number;
  quoteCount?: number;
  indexedAt?: string;
}

function toRemote(post: FeedPost): RemotePost {
  const embed = post.embed;
  const thumb = embed?.images?.[0]?.thumb ?? embed?.thumbnail ?? embed?.media?.images?.[0]?.thumb ?? embed?.media?.thumbnail;
  return {
    remoteId: post.uri,
    url: postUrl(post.author.handle, post.uri),
    text: post.record.text ?? '',
    postedAt: Date.parse(post.record.createdAt ?? post.indexedAt ?? '') || Date.now(),
    thumb,
    likes: post.likeCount ?? 0,
    comments: post.replyCount ?? 0,
    reposts: (post.repostCount ?? 0) + (post.quoteCount ?? 0),
  };
}

/** Signs in with a handle and app password, and reads the profile. */
export async function connectBluesky(input: { handle: string; password: string; service?: string }, context: ConnectorContext): Promise<ConnectedAccount> {
  const service = normalizeService(input.service);
  const identifier = normalizeHandle(input.handle);
  if (!identifier) throw new SocialSendError('Type your Bluesky handle, such as you.bsky.social');
  if (!input.password.trim()) throw new SocialSendError('Paste the app password you made in Bluesky');
  const created = await xrpc<Session>(context, service, 'com.atproto.server.createSession', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier, password: input.password.trim() }),
  });
  if (created.active === false) throw new SocialSendError(`Bluesky says this account is ${created.status ?? 'not active'}`);
  const pds = pdsOf(created, service);
  let profile: { displayName?: string; avatar?: string } = {};
  try {
    profile = await xrpc(context, PUBLIC_API, 'app.bsky.actor.getProfile', { query: { actor: created.did } });
  } catch {
    // The profile is for show only.
  }
  return {
    remoteId: created.did,
    handle: created.handle,
    name: profile.displayName?.trim() || created.handle,
    avatar: profile.avatar,
    details: { did: created.did, pds },
    secrets: { accessJwt: created.accessJwt, refreshJwt: created.refreshJwt },
  };
}

export const bluesky: Connector = {
  network: 'bluesky',

  async publish(request, context) {
    const settings = request.settings as { languages?: string[] };
    return createPost(context, request.account, request.secrets, request.text, request.media, { languages: settings.languages });
  },

  async reply(request, context) {
    return createPost(context, request.account, request.secrets, request.text, request.media, { reply: { root: request.root, parent: request.parent } });
  },

  async repost(request, context) {
    const { pds, did, access } = await session(request.account, request.secrets, context);
    await xrpc(
      context,
      pds,
      'com.atproto.repo.createRecord',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${access}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          repo: did,
          collection: 'app.bsky.feed.repost',
          record: { $type: 'app.bsky.feed.repost', subject: { uri: request.target.remoteId, cid: request.target.remoteRef }, createdAt: new Date().toISOString() },
        }),
      },
      { unsure: true }
    );
  },

  async stats(request, context) {
    const out: RemotePost[] = [];
    const uris = request.posts.map((post) => post.remoteId).filter((uri) => uri.startsWith('at://'));
    for (let index = 0; index < uris.length; index += 25) {
      const params = new URLSearchParams();
      for (const uri of uris.slice(index, index + 25)) params.append('uris', uri);
      const response = await sendRequest(context, NAME, `${PUBLIC_API}/xrpc/app.bsky.feed.getPosts?${params}`, {});
      const body = await readJson<{ posts: FeedPost[] }>(response, NAME, describe);
      out.push(...body.posts.map(toRemote));
    }
    return out;
  },

  async recent(request, context) {
    return (await postsSince(request, context)).items.map(toRemote);
  },

  async followers(request, context) {
    const profile = await xrpc<{ followersCount?: number }>(context, PUBLIC_API, 'app.bsky.actor.getProfile', { query: { actor: request.account.details.did || request.account.remoteId } });
    return typeof profile.followersCount === 'number' ? profile.followersCount : null;
  },

  async find(request, context) {
    if (!request.text.trim()) return 'unknown';
    const listed = await postsSince({ ...request, since: request.after - FIND_SLACK }, context);
    const found = onlyMatch(listed, request.text, request.after, { text: (post) => post.record?.text ?? '', time: madeAt, id: (post) => idIn(post.uri) });
    if (!found || found === 'unknown') return found;
    // The feed's own post carries its cid, which replies under it need.
    return { remoteId: found.uri, remoteRef: found.cid, url: postUrl(found.author?.handle || request.account.handle, found.uri) };
  },
};

/** When a post was made, as its record says (else when Bluesky took it in), or null for neither. */
function madeAt(post: FeedPost): number | null {
  return timeIn(post.record?.createdAt) ?? timeIn(post.indexedAt);
}

/**
 * The account's own posts made since `since` (no replies, none it reposted),
 * newest first, ten pages at most, with any whose time can't be read (it may
 * be new). `whole` once a page reached a post made before, or Bluesky had no
 * more.
 */
async function postsSince(request: AccountRequest & { since: number }, context: ConnectorContext): Promise<ListedSince<FeedPost>> {
  type Entry = { post: FeedPost; reason?: unknown };
  const listed = await readSince<Entry>({
    since: request.since,
    madeAt: (entry) => (entry.post ? madeAt(entry.post) : null),
    id: (entry) => idIn(entry.post?.uri),
    // A post it reposted shows by when it was reposted, with its own older time: it says nothing of the account's.
    skip: (entry) => !!entry.reason,
    page: async (cursor) => {
      const query: Record<string, string> = { actor: request.account.details.did || request.account.remoteId, limit: '100', filter: 'posts_no_replies' };
      if (cursor) query.cursor = cursor;
      const body = await xrpc<{ feed: Entry[]; cursor?: string } | null>(context, PUBLIC_API, 'app.bsky.feed.getAuthorFeed', { query });
      // A feed as Bluesky sends one lists its posts in `feed`, [] for none, each entry an object holding its post: an
      // answer without them, or with anything else in it, says nothing of where the list ends.
      if (!Array.isArray(body?.feed) || !allRows(body.feed) || !allRows(body.feed.map((item) => item.post)) || (body.cursor !== undefined && body.cursor !== null && typeof body.cursor !== 'string')) {
        console.error('Social: Bluesky answered the post list with something that is not a list', body);
        return null;
      }
      return { rows: body.feed, next: body.cursor || undefined };
    },
  });
  return { items: listed.items.map((entry) => entry.post), whole: listed.whole };
}
