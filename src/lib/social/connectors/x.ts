// X, through its v2 API, with the person's own developer app from
// developer.x.com, or through the person's own signed-in x.com in a window of
// the app (details.auth 'browser', in ../web/x.ts), which needs no developer
// app and no API plan. Two ways to connect through the API:
//
// - keys: the app's API Key and API Key Secret, and the Access Token and
//   Access Token Secret the developer portal makes for the app owner's own
//   account. Every call is signed with OAuth 1.0a (HMAC-SHA1 through
//   WebCrypto). These keys don't run out.
// - oauth: OAuth 2.0 with PKCE through the browser, with the app's Client ID
//   and, for a confidential app, its Client Secret. An access token lasts two
//   hours; offline.access brings a refresh token, and a call refreshes first
//   when the token is about to run out, or once after X answers 401.
//
// details: auth ('keys' or 'oauth'), userId, and clientId for oauth.
// secrets for keys: apiKey, apiSecret, accessToken, accessSecret.
// secrets for oauth: accessToken, refreshToken, accessExpiresAt (milliseconds,
// as text), and clientSecret when the app has one.
//
// Pictures go up one request each (POST /2/media/upload). A video goes up in
// 4 MB pieces (initialize, append, finalize), then the post waits while X
// processes it. Descriptions are set with POST /2/media/metadata.
//
// Checked against docs.x.com on 2026-11-28. Not confirmed there:
// - The generated API reference calls the field list post.fields and the
//   counts repost_count and post_count; the guides and the June 2026
//   changelog use tweet.fields, retweet_count and tweet_count. This file sends
//   tweet.fields and reads either count.
// - Whether X's February 2026 rule for replies from apps (only when the
//   post's author mentioned or quoted the account) lets a thread reply go
//   under the account's own post. Developers report that it does.
// - The wording of the duplicate post and out of credits answers, which comes
//   from developers' reports.
// - Whether X keeps a description on a video. A description X refuses never
//   holds the post back.
// - Whether a refresh token changes on each use: a new one is kept whenever X
//   sends one.

import type { XSettings } from '../types';
import { communityIdFromUrl } from '../validate';
import { formBody, pkcePair, randomState, signInInBrowser } from './oauth';
import {
  FIND_SLACK,
  SocialSendError,
  onlyMatch,
  pause,
  readJson,
  sendRequest,
  timeIn,
  type ConnectedAccount,
  type Connector,
  type ConnectorContext,
  type Published,
  type RemotePost,
  type UploadFile,
} from './types';

const NAME = 'X';
const API = 'https://api.x.com';
const AUTHORIZE_URL = 'https://x.com/i/oauth2/authorize';
const TOKEN_URL = `${API}/2/oauth2/token`;
export const X_SCOPES = ['tweet.read', 'tweet.write', 'users.read', 'offline.access', 'media.write'];
/** Video pieces. X asks for 5 MB at most. */
const CHUNK_BYTES = 4 * 1024 * 1024;
/** An OAuth 2.0 token this close to its end is refreshed before a call. */
const REFRESH_MARGIN = 2 * 60_000;
const USER_FIELDS = 'public_metrics,profile_image_url,verified_type,subscription_type';
const POST_FIELDS = { 'tweet.fields': 'created_at,public_metrics,attachments,note_tweet', expansions: 'attachments.media_keys', 'media.fields': 'preview_image_url,url' };
/** The earliest start_time X takes. */
const EARLIEST = Date.UTC(2010, 10, 6, 0, 0, 1);

const REPLY_SETTINGS: Record<XSettings['replySettings'], string | undefined> = {
  everyone: undefined,
  following: 'following',
  mentionedUsers: 'mentionedUsers',
};

// OAuth 1.0a

export interface XKeys {
  apiKey: string;
  apiSecret: string;
  accessToken: string;
  accessSecret: string;
}

const encoder = new TextEncoder();

/** RFC 3986 encoding, which OAuth 1.0a signs with. encodeURIComponent leaves ! ' ( ) * as they are. */
export function percentEncode(value: string): string {
  return encodeURIComponent(value).replace(/[!'()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
}

function byCode(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * What OAuth 1.0a signs: the method, the address without its query, and every
 * parameter (the oauth_ ones, any form fields, and the query) encoded and
 * sorted by name, then by value.
 */
export function signatureBaseString(method: string, url: string, params: Array<[string, string]>): string {
  const address = new URL(url);
  const pairs = [...params, ...Array.from(address.searchParams.entries())]
    .map(([key, value]) => [percentEncode(key), percentEncode(value)] as const)
    .sort(([keyA, valueA], [keyB, valueB]) => byCode(keyA, keyB) || byCode(valueA, valueB));
  const joined = pairs.map(([key, value]) => `${key}=${value}`).join('&');
  return [method.toUpperCase(), percentEncode(`${address.protocol}//${address.host}${address.pathname}`), percentEncode(joined)].join('&');
}

/** HMAC-SHA1 of the base string, keyed with both secrets, in base64. */
export async function oauth1Signature(method: string, url: string, params: Array<[string, string]>, consumerSecret: string, tokenSecret: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', encoder.encode(`${percentEncode(consumerSecret)}&${percentEncode(tokenSecret)}`), { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
  const signature = new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(signatureBaseString(method, url, params))));
  let binary = '';
  for (const byte of signature) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function nonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * The Authorization header for one call signed with the four keys. JSON and
 * multipart bodies aren't part of the signature; form fields would be, and
 * `form` takes those.
 */
export async function oauth1Header(method: string, url: string, keys: XKeys, options: { nonce?: string; timestamp?: string; form?: Array<[string, string]> } = {}): Promise<string> {
  const oauth: Array<[string, string]> = [
    ['oauth_consumer_key', keys.apiKey],
    ['oauth_nonce', options.nonce ?? nonce()],
    ['oauth_signature_method', 'HMAC-SHA1'],
    ['oauth_timestamp', options.timestamp ?? String(Math.floor(Date.now() / 1000))],
    ['oauth_token', keys.accessToken],
    ['oauth_version', '1.0'],
  ];
  const signature = await oauth1Signature(method, url, [...oauth, ...(options.form ?? [])], keys.apiSecret, keys.accessSecret);
  const fields: Array<[string, string]> = [...oauth, ['oauth_signature', signature]];
  fields.sort(([a], [b]) => byCode(a, b));
  return `OAuth ${fields.map(([key, value]) => `${percentEncode(key)}="${percentEncode(value)}"`).join(', ')}`;
}

// Errors

interface XProblem {
  title?: string;
  detail?: string;
  type?: string;
  reason?: string;
  errors?: Array<{ message?: string; detail?: string }>;
}

function describe(body: unknown, status: number): string | null {
  if (status === 401 || status >= 500) return null;
  const problem = (body && typeof body === 'object' ? body : {}) as XProblem;
  const first = problem.errors?.[0];
  const said = problem.detail || first?.message || first?.detail || problem.title || '';
  const all = [problem.title, problem.detail, problem.type, problem.reason, ...(problem.errors ?? []).flatMap((entry) => [entry.message, entry.detail])].filter(Boolean).join(' ');
  if (/duplicate/i.test(all)) return "X turned this down because it's the same as a recent post. Change a few words";
  if (/video longer than|video is too long/i.test(all)) return 'The video is longer than X lets this account post';
  if (/too long|shorter/i.test(all)) return 'The post is too long for X';
  if (status === 402 || /credits/i.test(all)) return 'X says the developer account is out of credits. Add credits in the X developer portal';
  if (/usage.?cap/i.test(all)) return 'X says the developer app has used up its plan for now. Check the plan in the X developer portal';
  if (status === 429) return null;
  if (/oauth1.?(app )?permissions/i.test(all)) return 'X says the app can only read. In the X developer portal set its permissions to Read and write, then make a new Access Token and Secret';
  if (/client-not-enrolled|client-forbidden/i.test(all)) return "X's plan for this developer app doesn't allow posting. Check the app in the X developer portal";
  if (status === 403 && /repl(y|ies)/i.test(all)) return 'X only lets apps reply when the author of the post mentioned or quoted the account';
  if (status === 403 && /not permitted|permission/i.test(all)) return "X didn't let the app post. Check that the app can read and write in the X developer portal";
  return said ? `X said: ${said}` : null;
}

// Tokens

interface TokenAnswer {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  error?: string;
  error_description?: string;
}

type Tokens = TokenAnswer & { access_token: string };

function describeToken(withSecret: boolean) {
  return (body: unknown, status: number): string | null => {
    if (status === 429 || status >= 500) return null;
    const { error, error_description: about } = (body && typeof body === 'object' ? body : {}) as TokenAnswer;
    if (status === 401 || error === 'unauthorized_client' || error === 'invalid_client') {
      return withSecret ? 'X turned the Client ID or Client Secret down. Check both and try again' : "X wants the app's Client Secret too. Paste it and try again";
    }
    if (error === 'invalid_request' || error === 'invalid_grant') return "X didn't accept the sign-in. Try again";
    return about ? `X said: ${about}` : null;
  };
}

async function tokenRequest(context: ConnectorContext, values: Record<string, string>, clientId: string, clientSecret?: string): Promise<Tokens> {
  const headers: Record<string, string> = { 'Content-Type': 'application/x-www-form-urlencoded' };
  // A confidential app proves itself with a Basic header; a public one names its Client ID in the form.
  if (clientSecret) headers.Authorization = `Basic ${btoa(`${encodeURIComponent(clientId)}:${encodeURIComponent(clientSecret)}`)}`;
  const response = await sendRequest(context, NAME, TOKEN_URL, { method: 'POST', headers, body: formBody({ ...values, client_id: clientSecret ? undefined : clientId }) });
  const tokens = await readJson<TokenAnswer | null>(response, NAME, describeToken(Boolean(clientSecret)));
  if (!tokens?.access_token) throw new SocialSendError("X didn't send a sign-in back. Try again");
  return tokens as Tokens;
}

function tokenSecrets(tokens: Tokens, previousRefresh?: string): Record<string, string> {
  const values: Record<string, string> = { accessToken: tokens.access_token, accessExpiresAt: String(Date.now() + (tokens.expires_in ?? 7200) * 1000) };
  const refreshToken = tokens.refresh_token ?? previousRefresh;
  if (refreshToken) values.refreshToken = refreshToken;
  return values;
}

async function refreshTokens(context: ConnectorContext, clientId: string | undefined, secrets: Record<string, string>): Promise<Record<string, string>> {
  if (!clientId || !secrets.refreshToken) throw new SocialSendError('X needs you to connect the account again', { signIn: true });
  try {
    const tokens = await tokenRequest(context, { grant_type: 'refresh_token', refresh_token: secrets.refreshToken }, clientId, secrets.clientSecret);
    return tokenSecrets(tokens, secrets.refreshToken);
  } catch (error) {
    if (error instanceof SocialSendError && !error.retry && error.message !== 'Stopped') throw new SocialSendError('X needs you to connect the account again', { signIn: true });
    throw error;
  }
}

function closeToEnd(value: string | undefined, margin = REFRESH_MARGIN): boolean {
  const at = Number(value);
  return at > 0 && at - Date.now() < margin;
}

// Calls

interface Session {
  userId: string;
  authorize(method: string, url: string): Promise<string>;
  /** After a 401: fresh OAuth 2.0 tokens when there's a refresh token. False when there's nothing to try. */
  renew(): Promise<boolean>;
}

function keysOf(secrets: Record<string, string>): XKeys | null {
  const { apiKey, apiSecret, accessToken, accessSecret } = secrets;
  return apiKey && apiSecret && accessToken && accessSecret ? { apiKey, apiSecret, accessToken, accessSecret } : null;
}

async function sessionFor(account: { remoteId?: string; details: Record<string, string> }, secrets: Record<string, string>, context: ConnectorContext): Promise<Session> {
  const userId = account.details.userId || account.remoteId || '';
  if (account.details.auth !== 'oauth') {
    const keys = keysOf(secrets);
    if (!keys) throw new SocialSendError('X needs you to connect the account again', { signIn: true });
    return { userId, authorize: (method, url) => oauth1Header(method, url, keys), renew: async () => false };
  }
  const renew = async (): Promise<boolean> => {
    if (!secrets.refreshToken) return false;
    const fresh = await refreshTokens(context, account.details.clientId, secrets);
    // The caller often hands the same secrets to its next call (a plug reads the numbers, then reposts), so they change in place as well as in storage.
    Object.assign(secrets, fresh);
    await context.saveSecrets(fresh);
    return true;
  };
  if (!secrets.accessToken || closeToEnd(secrets.accessExpiresAt)) {
    if (!(await renew()) && !secrets.accessToken) throw new SocialSendError('X needs you to connect the account again', { signIn: true });
  }
  return { userId, authorize: async () => `Bearer ${secrets.accessToken}`, renew };
}

interface CallOptions {
  method?: string;
  query?: Record<string, string>;
  json?: unknown;
  form?: FormData;
  /** The call that makes the post: an answer that never comes back may mean it went out. */
  unsure?: boolean;
  describe?: (body: unknown, status: number) => string | null;
}

async function call<T>(context: ConnectorContext, session: Session, path: string, options: CallOptions = {}): Promise<T> {
  const method = options.method ?? (options.json !== undefined || options.form ? 'POST' : 'GET');
  const url = `${API}${path}${options.query ? `?${new URLSearchParams(options.query)}` : ''}`;
  for (let attempt = 0; ; attempt += 1) {
    const headers: Record<string, string> = { Authorization: await session.authorize(method, url) };
    let body: BodyInit | undefined;
    if (options.json !== undefined) {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(options.json);
    } else if (options.form) {
      body = options.form;
    }
    const response = await sendRequest(context, NAME, url, { method, headers, body }, { unsureOnTimeout: options.unsure });
    // A 401 means nothing happened, so with fresh tokens the same call is safe to make again.
    if (response.status === 401 && attempt === 0 && (await session.renew())) continue;
    return readJson<T>(response, NAME, options.describe ?? describe);
  }
}

// Media

interface MediaAnswer {
  data?: {
    id?: string;
    processing_info?: { state?: string; check_after_secs?: number; progress_percent?: number; error?: { message?: string } };
  };
}

function mediaId(answer: MediaAnswer | null): string {
  const id = answer?.data?.id;
  if (!id) throw new SocialSendError("X didn't take the file. The app tries again in a few minutes", { retry: true });
  return id;
}

async function uploadPicture(context: ConnectorContext, session: Session, file: UploadFile): Promise<string> {
  const form = new FormData();
  form.append('media', file.blob, file.name || 'picture');
  form.append('media_category', 'tweet_image');
  return mediaId(await call<MediaAnswer>(context, session, '/2/media/upload', { form }));
}

/** A video in pieces, then X's processing, which the post has to wait for. */
async function uploadVideo(context: ConnectorContext, session: Session, file: UploadFile): Promise<string> {
  const total = file.blob.size;
  const id = mediaId(
    await call<MediaAnswer>(context, session, '/2/media/upload/initialize', { json: { media_type: file.type || 'video/mp4', total_bytes: total, media_category: 'tweet_video' } })
  );
  for (let index = 0; index * CHUNK_BYTES < total; index += 1) {
    const form = new FormData();
    form.append('segment_index', String(index));
    form.append('media', file.blob.slice(index * CHUNK_BYTES, (index + 1) * CHUNK_BYTES), file.name || 'video');
    await call(context, session, `/2/media/upload/${id}/append`, { form });
    context.progress?.(Math.min(1, ((index + 1) * CHUNK_BYTES) / total) * 0.8);
  }
  let answer = await call<MediaAnswer | null>(context, session, `/2/media/upload/${id}/finalize`, { method: 'POST' });
  const deadline = Date.now() + 10 * 60_000;
  for (let info = answer?.data?.processing_info; info && info.state !== 'succeeded'; info = answer?.data?.processing_info) {
    if (info.state === 'failed') {
      console.error('Social: X could not process the video', info.error);
      throw new SocialSendError(info.error?.message ? `X couldn't use the video: ${info.error.message}` : "X couldn't use the video");
    }
    if (Date.now() > deadline) throw new SocialSendError('X took too long with the video. The app tries again in a few minutes', { retry: true });
    if (typeof info.progress_percent === 'number') context.progress?.(0.8 + Math.min(100, info.progress_percent) / 500);
    await pause(Math.min(30, Math.max(0, info.check_after_secs ?? 2)) * 1000, context.signal);
    answer = await call<MediaAnswer | null>(context, session, '/2/media/upload', { query: { command: 'STATUS', media_id: id } });
  }
  return id;
}

async function describeFile(context: ConnectorContext, session: Session, id: string, alt: string): Promise<void> {
  try {
    await call(context, session, '/2/media/metadata', { json: { id, metadata: { alt_text: { text: alt } } } });
  } catch (error) {
    if (error instanceof SocialSendError && error.message === 'Stopped') throw error;
    // A description X won't take is no reason to hold the post back.
    console.error('Social: X did not take a description', error);
  }
}

/** Up to 4 pictures, or one video, in the order given. */
async function uploadAll(context: ConnectorContext, session: Session, media: UploadFile[]): Promise<string[]> {
  const video = media.find((file) => file.kind === 'video');
  const files = video ? [video] : media.filter((file) => file.kind === 'image').slice(0, 4);
  const ids: string[] = [];
  for (const file of files) {
    const id = file.kind === 'video' ? await uploadVideo(context, session, file) : await uploadPicture(context, session, file);
    const alt = file.alt?.trim();
    if (alt) await describeFile(context, session, id, alt);
    ids.push(id);
  }
  return ids;
}

// Posts

function postUrl(handle: string, id: string): string {
  return handle ? `https://x.com/${handle}/status/${id}` : `https://x.com/i/status/${id}`;
}

async function createPost(
  context: ConnectorContext,
  account: { remoteId?: string; handle: string; details: Record<string, string> },
  secrets: Record<string, string>,
  text: string,
  media: UploadFile[],
  extra: { settings?: Partial<XSettings>; replyTo?: string }
): Promise<Published> {
  const body: Record<string, unknown> = {};
  if (text.trim()) body.text = text;
  if (extra.replyTo) body.reply = { in_reply_to_tweet_id: extra.replyTo };
  const replySettings = extra.settings?.replySettings ? REPLY_SETTINGS[extra.settings.replySettings] : undefined;
  if (replySettings) body.reply_settings = replySettings;
  const community = extra.settings?.communityUrl?.trim();
  if (community) {
    const id = communityIdFromUrl(community);
    if (!id) throw new SocialSendError("That doesn't look like an X community link");
    body.community_id = id;
  }
  const session = await sessionFor(account, secrets, context);
  const ids = await uploadAll(context, session, media);
  if (ids.length > 0) body.media = { media_ids: ids };
  const created = await call<{ data?: { id?: string } } | null>(context, session, '/2/tweets', { json: body, unsure: true });
  const id = created?.data?.id;
  if (!id) throw new SocialSendError("X took the post but didn't say where it is. Look on X before sending it again", { unsure: true });
  return { remoteId: id, url: postUrl(account.handle, id) };
}

/** A link in a post as X lists it: the t.co address in the text, the real one, and media_key for a picture or video. */
export interface XUrl {
  url?: string;
  expanded_url?: string;
  display_url?: string;
  media_key?: string;
}

interface XPost {
  id: string;
  text?: string;
  created_at?: string;
  entities?: { urls?: XUrl[] };
  note_tweet?: { text?: string; entities?: { urls?: XUrl[] } };
  attachments?: { media_keys?: string[] };
  public_metrics?: { impression_count?: number; like_count?: number; reply_count?: number; retweet_count?: number; repost_count?: number; quote_count?: number };
}

interface XPage {
  data?: XPost[];
  includes?: { media?: Array<{ media_key: string; url?: string; preview_image_url?: string }> };
  meta?: { result_count?: number; next_token?: string };
  /** What X couldn't give in an answer it still sent as a success (partial errors): the list may be missing some. */
  errors?: Array<{ title?: string; detail?: string; type?: string }>;
}

/**
 * Whether an answer is a page of X's post list as X sends one: an object
 * with its meta, which counts the posts on the page (an empty list is
 * `{"meta":{"result_count":0}}`), exactly as many posts listed as it counts
 * (none listed when it counts none), each one with its id and its words, and
 * its next page's token a string when there is one. An answer short of any
 * of that says nothing of what the list holds or where it ends.
 */
function isPage(body: unknown): body is XPage & { meta: { result_count: number; next_token?: string } } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return false;
  const page = body as XPage;
  if (!page.meta || typeof page.meta !== 'object' || Array.isArray(page.meta)) return false;
  const count = page.meta.result_count;
  if (typeof count !== 'number' || !Number.isInteger(count) || count < 0) return false;
  if (page.data !== undefined && !Array.isArray(page.data)) return false;
  const posts: unknown[] = page.data ?? [];
  if (posts.length !== count) return false;
  if (!posts.every((post) => isPost(post))) return false;
  return page.meta.next_token === undefined || typeof page.meta.next_token === 'string';
}

/** A post as X lists one: its id (a number in digits) and its words, which X always sends. */
function isPost(value: unknown): value is XPost {
  if (!value || typeof value !== 'object') return false;
  const post = value as XPost;
  return typeof post.id === 'string' && /^\d{1,19}$/.test(post.id) && typeof post.text === 'string';
}

function toRemotes(page: XPage | null, handle: string): RemotePost[] {
  const thumbs = new Map((page?.includes?.media ?? []).map((item) => [item.media_key, item.preview_image_url ?? item.url]));
  return (page?.data ?? []).map((post) => {
    const metrics = post.public_metrics ?? {};
    const key = post.attachments?.media_keys?.[0];
    return {
      remoteId: post.id,
      url: postUrl(handle, post.id),
      text: post.note_tweet?.text ?? post.text ?? '',
      postedAt: Date.parse(post.created_at ?? '') || Date.now(),
      thumb: key ? thumbs.get(key) : undefined,
      views: metrics.impression_count,
      likes: metrics.like_count ?? 0,
      comments: metrics.reply_count ?? 0,
      reposts: (metrics.retweet_count ?? metrics.repost_count ?? 0) + (metrics.quote_count ?? 0),
    };
  });
}

/** X's time format, to the second. */
function xTime(ms: number): string {
  return new Date(Math.max(ms, EARLIEST)).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

/** A link as compared: no scheme, no www., no slash at the end, the host in lower case. The query and the # part stay. */
function linkKey(url: string): string {
  try {
    const parsed = new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`);
    return `${parsed.host.replace(/^www\./i, '').toLowerCase()}${parsed.pathname.replace(/\/+$/, '')}${parsed.search}${parsed.hash}`;
  } catch {
    return url.toLowerCase();
  }
}

/**
 * Text made comparable: entities decoded, spaces squeezed, and every link as
 * its address. Links stay in the comparison: two posts made only of
 * different links must never look the same.
 *
 * `links`, for a post as X gives it back: its t.co links with their real
 * addresses, which are put back, while a t.co link X doesn't explain (the
 * one it adds for a picture or video) goes. Without it the text is the one
 * sent, and every link in it is the person's own, t.co ones too.
 */
export function comparableX(text: string, links?: XUrl[]): string {
  const real = new Map((links ?? []).filter((link) => link.url).map((link) => [link.url!, link.media_key || /^pic\./i.test(link.display_url ?? '') ? '' : (link.expanded_url ?? '')]));
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/https?:\/\/\S+?(?=[.,!?;:'")\]]*(?:\s|$))/g, (url) => {
      const address = real.get(url);
      if (address !== undefined) return address ? ` ${linkKey(address)} ` : ' ';
      return links && /^https?:\/\/t\.co\//i.test(url) ? ' ' : ` ${linkKey(url)} `;
    })
    .replace(/\s+/g, ' ')
    .trim();
}

// The account

interface XUser {
  id: string;
  username: string;
  name?: string;
  profile_image_url?: string;
  verified_type?: string;
  subscription_type?: string;
  public_metrics?: { followers_count?: number };
}

async function readMe(context: ConnectorContext, session: Session, describeWith = describe): Promise<XUser> {
  const me = await call<{ data?: XUser } | null>(context, session, '/2/users/me', { query: { 'user.fields': USER_FIELDS }, describe: describeWith });
  if (!me?.data?.id) throw new SocialSendError("X didn't say which account this is. Try again");
  return me.data;
}

/** Every X Premium tier, Basic included, allows long posts. Unknown when X says nothing, so a choice made by hand stays. */
function premiumOf(user: XUser): boolean | undefined {
  if (user.subscription_type) return user.subscription_type.toLowerCase() !== 'none';
  if (user.verified_type === 'blue') return true;
  if (user.verified_type === 'none') return false;
  return undefined;
}

function connected(user: XUser, details: Record<string, string>, secrets: Record<string, string>): ConnectedAccount {
  return {
    remoteId: user.id,
    handle: user.username,
    name: user.name?.trim() || user.username,
    // X's address for the same picture at 400 by 400 instead of 48.
    avatar: user.profile_image_url?.replace('_normal.', '_400x400.'),
    details: { ...details, userId: user.id },
    secrets,
    premium: premiumOf(user),
  };
}

function query(values: Record<string, string>): string {
  return Object.entries(values)
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`)
    .join('&');
}

/** Connects with the four keys of the person's own X app, and reads the account they belong to. */
export async function connectXWithKeys(input: XKeys, context: ConnectorContext): Promise<ConnectedAccount> {
  const keys: XKeys = { apiKey: input.apiKey.trim(), apiSecret: input.apiSecret.trim(), accessToken: input.accessToken.trim(), accessSecret: input.accessSecret.trim() };
  if (!keys.apiKey || !keys.apiSecret) throw new SocialSendError('Paste the API Key and API Key Secret from your X app');
  if (!keys.accessToken || !keys.accessSecret) throw new SocialSendError('Paste the Access Token and Access Token Secret from your X app');
  const secrets: Record<string, string> = { ...keys };
  const session = await sessionFor({ details: { auth: 'keys' } }, secrets, context);
  const user = await readMe(context, session, (body, status) => (status === 401 ? 'X turned those keys down. Check all four and try again' : describe(body, status)));
  return connected(user, { auth: 'keys' }, secrets);
}

/** Signs in through the browser with the person's own X app (OAuth 2.0 with PKCE), desktop app only. */
export async function connectXWithOAuth(input: { clientId: string; clientSecret?: string }, context: ConnectorContext): Promise<ConnectedAccount> {
  const clientId = input.clientId.trim();
  const clientSecret = input.clientSecret?.trim() || undefined;
  if (!clientId) throw new SocialSendError('Paste the Client ID of your X app');
  const state = randomState();
  const pkce = await pkcePair();
  const { code, redirectUri } = await signInInBrowser(
    (redirect) =>
      `${AUTHORIZE_URL}?${query({ response_type: 'code', client_id: clientId, redirect_uri: redirect, scope: X_SCOPES.join(' '), state, code_challenge: pkce.challenge, code_challenge_method: 'S256' })}`,
    { expectedState: state, signal: context.signal }
  );
  const tokens = await tokenRequest(context, { grant_type: 'authorization_code', code, redirect_uri: redirectUri, code_verifier: pkce.verifier }, clientId, clientSecret);
  const secrets = tokenSecrets(tokens);
  if (clientSecret) secrets.clientSecret = clientSecret;
  const details = { auth: 'oauth', clientId };
  const user = await readMe(context, await sessionFor({ details }, secrets, context));
  return connected(user, details, secrets);
}

/** Signed in on x.com in a window of the app, not through the API. */
export function inWindow(account: { details: Record<string, string> }): boolean {
  return account.details.auth === 'browser';
}

/** The window's code, loaded the first time an account signed in that way posts. */
const web = () => import('../web/x');

export const x: Connector = {
  network: 'x',

  async publish(request, context) {
    if (inWindow(request.account)) return (await web()).publishInWindow(request, context);
    return createPost(context, request.account, request.secrets, request.text, request.media, { settings: request.settings as Partial<XSettings> | undefined });
  },

  async reply(request, context) {
    if (inWindow(request.account)) return (await web()).publishInWindow(request, context, request.parent.remoteId);
    return createPost(context, request.account, request.secrets, request.text, request.media, { replyTo: request.parent.remoteId });
  },

  async repost(request, context) {
    if (inWindow(request.account)) return (await web()).repostInWindow(request.account, request.secrets, request.target, context);
    const session = await sessionFor(request.account, request.secrets, context);
    await call(context, session, `/2/users/${session.userId}/retweets`, { json: { tweet_id: request.target.remoteId }, unsure: true });
  },

  async stats(request, context) {
    if (inWindow(request.account)) return (await web()).statsInWindow(request.account, request.secrets, request.posts, context);
    const ids = request.posts.map((post) => post.remoteId).filter((id) => /^\d{1,19}$/.test(id));
    if (ids.length === 0) return [];
    const session = await sessionFor(request.account, request.secrets, context);
    const out: RemotePost[] = [];
    for (let index = 0; index < ids.length; index += 100) {
      const page = await call<XPage | null>(context, session, '/2/tweets', { query: { ids: ids.slice(index, index + 100).join(','), ...POST_FIELDS } });
      out.push(...toRemotes(page, request.account.handle));
    }
    return out;
  },

  async recent(request, context) {
    if (inWindow(request.account)) return (await web()).recentInWindow(request.account, request.secrets, request.since, context);
    const session = await sessionFor(request.account, request.secrets, context);
    const out: RemotePost[] = [];
    let token: string | undefined;
    // Five pages of 100 reach back about 500 posts.
    for (let page = 0; page < 5; page += 1) {
      const params: Record<string, string> = { max_results: '100', start_time: xTime(request.since), exclude: 'replies,retweets', ...POST_FIELDS };
      if (token) params.pagination_token = token;
      const body = await call<XPage | null>(context, session, `/2/users/${session.userId}/tweets`, { query: params });
      out.push(...toRemotes(body, request.account.handle));
      token = body?.meta?.next_token;
      if (!token) break;
    }
    return out;
  },

  async followers(request, context) {
    if (inWindow(request.account)) return (await web()).followersInWindow(request.account, request.secrets, context);
    const session = await sessionFor(request.account, request.secrets, context);
    const me = await call<{ data?: XUser } | null>(context, session, '/2/users/me', { query: { 'user.fields': 'public_metrics' } });
    const count = me?.data?.public_metrics?.followers_count;
    return typeof count === 'number' ? count : null;
  },

  async find(request, context) {
    if (inWindow(request.account)) return (await web()).findInWindow(request.account, request.secrets, request.text, request.after, context);
    const session = await sessionFor(request.account, request.secrets, context);
    // Replies stay in: an unclear send may have been a follow-up.
    const wanted = comparableX(request.text);
    // Nothing to tell this post from another by (only a picture or video): only the person can say.
    if (!wanted) return 'unknown';
    // Every post made since, ten pages at most: X gives none from before start_time, so the list is whole once it
    // has no next page. Each page must be one further on (readSince's rule): a post read before, or a next page
    // already asked for, is X giving a page again, which says nothing of where the list ends.
    const items: XPost[] = [];
    const ids = new Set<string>();
    const asked = new Set<string>();
    let whole = false;
    let token: string | undefined;
    for (let page = 0; page < 10 && !whole; page += 1) {
      const params: Record<string, string> = { max_results: '100', start_time: xTime(request.after - FIND_SLACK), exclude: 'retweets', 'tweet.fields': 'created_at,note_tweet,entities' };
      if (token) {
        params.pagination_token = token;
        asked.add(token);
      }
      const body = await call<XPage | null>(context, session, `/2/users/${session.userId}/tweets`, { query: params });
      // X can answer a success that says some of it went wrong (its partial errors): such a page may be missing
      // posts, so neither "posted" nor "not there" can come from it. Nor can an answer that isn't a page of X's at
      // all (no answer, an empty one): only a page with its meta says the list ends there.
      if (body?.errors?.length) {
        console.error('Social: X answered the post list with errors', body.errors);
        return 'unknown';
      }
      if (!isPage(body)) {
        console.error('Social: X answered the post list with something that is not a page of posts', body);
        return 'unknown';
      }
      const posts = body.data ?? [];
      const readBefore = posts.some((post) => {
        if (ids.has(post.id)) return true;
        ids.add(post.id);
        return false;
      });
      if (readBefore || (body.meta.next_token !== undefined && asked.has(body.meta.next_token))) {
        console.error('Social: X gave a page of the post list again');
        return 'unknown';
      }
      items.push(...posts);
      token = body.meta.next_token;
      whole = !token;
    }
    const found = onlyMatch({ items, whole }, wanted, request.after, {
      text: (post) => comparableX(post.note_tweet?.text ?? post.text ?? '', (post.note_tweet?.text ? post.note_tweet.entities?.urls : post.entities?.urls) ?? []),
      time: (post) => timeIn(post.created_at),
      id: (post) => (typeof post?.id === 'string' && /^\d{1,19}$/.test(post.id) ? post.id : ''),
      same: (shown, words) => shown === words,
    });
    return found && found !== 'unknown' ? { remoteId: found.id, url: postUrl(request.account.handle, found.id) } : found;
  },

  async refresh(request, context) {
    const { account, secrets } = request;
    // A sign-in on x.com lasts as long as X keeps it; there's nothing to refresh.
    if (account.details.auth !== 'oauth' || !secrets.refreshToken) return null;
    if (!closeToEnd(secrets.accessExpiresAt, 10 * 60_000)) return null;
    const fresh = await refreshTokens(context, account.details.clientId, secrets);
    return { secrets: { ...secrets, ...fresh } };
  },
};
