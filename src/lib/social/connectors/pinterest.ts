// Pinterest, through API v5 with the person's own Pinterest developer app.
// Desktop app only.
//
// Connecting takes either an access token the person generates in their
// Pinterest app (no refresh token, so it works until Pinterest ends it), or
// a sign-in through the browser with the app's ID and secret key, which also
// gives a refresh token. The app registers SOCIAL_REDIRECT_URI as a redirect
// URI. Pinterest's API description lists boards:write among the scopes for
// creating a Pin, so PINTEREST_SCOPES has it next to boards:read, pins:read,
// pins:write and user_accounts:read; a hand made token needs the same ones.
//
// What an account keeps:
//   details  accountType (BUSINESS or PINNER)
//   secrets  accessToken; after a browser sign-in also clientId,
//            clientSecret, refreshToken and expiresAt (when the access token
//            runs out, in milliseconds)
//
// A Pin is one call with its board, title, description, link and alt text.
// One picture goes as image_base64, 2 to 5 as multiple_image_base64 (a
// carousel). A video is registered with POST /v5/media, uploaded to the
// address Pinterest gives back along with its form fields, and polled until
// Pinterest has processed it; the Pin then names the media id and takes its
// cover from a key frame, given in seconds.
//
// Worth knowing:
// - Pins made by an app with Trial access only show to the person who made
//   them. Posting for everyone needs Standard access from Pinterest.
// - Refresh tokens last 60 days and every refresh hands back a new one
//   (continuous refresh), so the new one is saved straight away.
// - Pin analytics reach 90 days back, so saves count from the Pin's first
//   day or the last 90 days, whichever is shorter. Views, likes and comments
//   are the Pin's lifetime numbers.
//
// Checked on 2026-11-28 against developers.pinterest.com (set up
// authentication and authorization, create boards and pins, access tiers,
// sandbox) and Pinterest's OpenAPI description 5.32.0
// (github.com/pinterest/api-description). Not confirmed there: that Pinterest
// takes an http loopback address as a redirect URI, and that a video Pin
// takes cover_image_key_frame_time with no cover_image_url (the description
// makes both optional; the guide's example sends a URL).

import type { PinterestSettings } from '../types';
import { formBody, randomState, signInInBrowser } from './oauth';
import {
  FIND_SLACK,
  SocialSendError,
  allRows,
  bearer,
  blobToBase64,
  idIn,
  onlyMatch,
  pause,
  readJson,
  readSince,
  sendRequest,
  timeIn,
  type Board,
  type ConnectedAccount,
  type Connector,
  type ConnectorContext,
  type ListedSince,
  type RemotePost,
  type UploadFile,
} from './types';

const NAME = 'Pinterest';
const AUTHORIZE_URL = 'https://www.pinterest.com/oauth/';
const API = 'https://api.pinterest.com/v5';
export const PINTEREST_SCOPES = ['boards:read', 'boards:write', 'pins:read', 'pins:write', 'user_accounts:read'];
const DAY = 86_400_000;
const SIGN_IN_AGAIN = 'Pinterest needs you to connect the account again';

function describe(body: unknown, status: number): string | null {
  if (!body || typeof body !== 'object') return null;
  const { message, error, error_description: details } = body as { code?: number; message?: string; error?: string; error_description?: string };
  const text = message ?? details ?? '';
  if (error === 'invalid_client') return 'Pinterest turned the app ID or app secret key down. Check both and try again';
  if (status === 401 || status === 429 || status >= 500) return null;
  if (/doesn't allow you to save Pins/i.test(text)) return "Pinterest doesn't take Pins that link to that site. Change the link";
  if (status === 404 && /board/i.test(text)) return "Pinterest can't find that board. Pick the board again";
  if (status === 403 && /scope|permission/i.test(text)) return "Pinterest says the sign-in can't do that. Connect Pinterest again and allow every permission";
  return text ? `Pinterest said: ${text}` : null;
}

function stopped(error: unknown): boolean {
  return error instanceof SocialSendError && error.message === 'Stopped';
}

interface CallOptions {
  method?: 'GET' | 'POST';
  query?: Record<string, string>;
  body?: unknown;
  /** The call that makes the Pin: a lost answer is unsure, not tried again. */
  unsure?: boolean;
}

async function api<T>(context: ConnectorContext, token: string, path: string, options: CallOptions = {}): Promise<T> {
  const query = options.query ? `?${new URLSearchParams(options.query)}` : '';
  const headers: Record<string, string> = bearer(token);
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  const response = await sendRequest(
    context,
    NAME,
    `${API}${path}${query}`,
    { method: options.method ?? (options.body === undefined ? 'GET' : 'POST'), headers, body: options.body === undefined ? undefined : JSON.stringify(options.body) },
    { unsureOnTimeout: options.unsure }
  );
  return readJson<T>(response, NAME, describe);
}

interface TokenAnswer {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  refresh_token_expires_in?: number;
  /** Seconds since 1970. */
  refresh_token_expires_at?: number;
  scope?: string;
}

/** Pinterest's token endpoint, with the app's ID and secret key as Basic auth. */
async function tokenRequest(context: ConnectorContext, clientId: string, clientSecret: string, values: Record<string, string>): Promise<TokenAnswer> {
  const response = await sendRequest(context, NAME, `${API}/oauth/token`, {
    method: 'POST',
    headers: { Authorization: `Basic ${btoa(`${clientId}:${clientSecret}`)}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: formBody(values),
  });
  const answer = await readJson<TokenAnswer>(response, NAME, describe);
  if (!answer?.access_token) {
    console.error('Social: Pinterest gave no token', answer);
    throw new SocialSendError("Pinterest didn't finish the sign-in. Try again");
  }
  return answer;
}

function tokenValues(answer: TokenAnswer): Record<string, string> {
  const values: Record<string, string> = { accessToken: answer.access_token ?? '' };
  if (answer.expires_in) values.expiresAt = String(Date.now() + answer.expires_in * 1000);
  if (answer.refresh_token) values.refreshToken = answer.refresh_token;
  return values;
}

function signInEnds(answer: TokenAnswer): number | undefined {
  if (answer.refresh_token_expires_at) return answer.refresh_token_expires_at * 1000;
  return answer.refresh_token_expires_in ? Date.now() + answer.refresh_token_expires_in * 1000 : undefined;
}

/** New tokens from the refresh token. Pinterest turning it down means signing in again. */
async function requestRefresh(secrets: Record<string, string>, context: ConnectorContext): Promise<{ values: Record<string, string>; expiresAt?: number }> {
  if (!secrets.refreshToken || !secrets.clientId || !secrets.clientSecret) throw new SocialSendError(SIGN_IN_AGAIN, { signIn: true });
  try {
    const answer = await tokenRequest(context, secrets.clientId, secrets.clientSecret, { grant_type: 'refresh_token', refresh_token: secrets.refreshToken });
    return { values: tokenValues(answer), expiresAt: signInEnds(answer) };
  } catch (error) {
    if (error instanceof SocialSendError && !error.retry && !stopped(error)) throw new SocialSendError(SIGN_IN_AGAIN, { signIn: true });
    throw error;
  }
}

interface Auth {
  secrets: Record<string, string>;
  /** A send refreshes the token once at most. */
  renewed: boolean;
}

function authFor(secrets: Record<string, string>): Auth {
  return { secrets: { ...secrets }, renewed: false };
}

/** Refreshes the tokens and saves them, once per send. False when that can't be done. */
async function renew(auth: Auth, context: ConnectorContext): Promise<boolean> {
  if (auth.renewed || !auth.secrets.refreshToken) return false;
  auth.renewed = true;
  const { values } = await requestRefresh(auth.secrets, context);
  auth.secrets = { ...auth.secrets, ...values };
  await context.saveSecrets(values);
  return true;
}

/** The saved access token, renewed first when it runs out within two minutes. */
async function accessToken(auth: Auth, context: ConnectorContext): Promise<string> {
  const expiresAt = Number(auth.secrets.expiresAt) || 0;
  if (expiresAt && expiresAt - Date.now() < 2 * 60_000) await renew(auth, context);
  if (!auth.secrets.accessToken) throw new SocialSendError(SIGN_IN_AGAIN, { signIn: true });
  return auth.secrets.accessToken;
}

/** Runs a call with the access token, and once more with a new one when Pinterest turns the saved one down. */
async function authorized<T>(auth: Auth, context: ConnectorContext, run: (token: string) => Promise<T>): Promise<T> {
  const token = await accessToken(auth, context);
  try {
    return await run(token);
  } catch (error) {
    if (error instanceof SocialSendError && error.signIn && (await renew(auth, context))) return run(auth.secrets.accessToken);
    throw error;
  }
}

function call<T>(context: ConnectorContext, auth: Auth, path: string, options: CallOptions = {}): Promise<T> {
  return authorized(auth, context, (token) => api<T>(context, token, path, options));
}

interface PinterestUser {
  id?: string;
  username?: string;
  business_name?: string | null;
  profile_image?: string;
  account_type?: string;
  follower_count?: number | null;
}

function toAccount(user: PinterestUser, secrets: Record<string, string>, expiresAt?: number): ConnectedAccount {
  const username = user.username ?? '';
  return {
    remoteId: user.id || username,
    handle: username,
    name: user.business_name?.trim() || username || 'Pinterest account',
    avatar: user.profile_image,
    details: user.account_type ? { accountType: user.account_type } : {},
    secrets,
    expiresAt,
  };
}

/** Connects with an access token made in the person's Pinterest app. */
export async function connectPinterestWithToken(input: { token: string }, context: ConnectorContext): Promise<ConnectedAccount> {
  const token = input.token.trim().replace(/^Bearer\s+/i, '');
  if (!token) throw new SocialSendError('Paste the access token from your Pinterest app');
  let user: PinterestUser;
  try {
    user = await api<PinterestUser>(context, token, '/user_account');
  } catch (error) {
    if (error instanceof SocialSendError && error.signIn) throw new SocialSendError('Pinterest turned the token down. Check the token and try again');
    throw error;
  }
  return toAccount(user, { accessToken: token });
}

/** Signs in through the browser with the person's own Pinterest app, and reads the account. */
export async function connectPinterestWithOAuth(input: { clientId: string; clientSecret: string }, context: ConnectorContext): Promise<ConnectedAccount> {
  const clientId = input.clientId.trim();
  const clientSecret = input.clientSecret.trim();
  if (!clientId) throw new SocialSendError('Paste the app ID of your Pinterest app');
  if (!clientSecret) throw new SocialSendError('Paste the app secret key of your Pinterest app');
  const state = randomState();
  const { code, redirectUri } = await signInInBrowser(
    (redirectUri) =>
      `${AUTHORIZE_URL}?${new URLSearchParams({ client_id: clientId, redirect_uri: redirectUri, response_type: 'code', scope: PINTEREST_SCOPES.join(','), state })}`,
    { expectedState: state, signal: context.signal }
  );
  let answer: TokenAnswer;
  try {
    // continuous_refresh matters only for apps made before 25 September 2025; newer ones always get it.
    answer = await tokenRequest(context, clientId, clientSecret, { grant_type: 'authorization_code', code, redirect_uri: redirectUri, continuous_refresh: 'true' });
  } catch (error) {
    if (error instanceof SocialSendError && error.signIn) throw new SocialSendError('Pinterest turned the app ID or app secret key down. Check both and try again');
    throw error;
  }
  const secrets: Record<string, string> = { clientId, clientSecret, ...tokenValues(answer) };
  const user = await api<PinterestUser>(context, secrets.accessToken, '/user_account');
  return toAccount(user, secrets, signInEnds(answer));
}

function imageType(file: UploadFile): 'image/jpeg' | 'image/png' {
  if (/png/i.test(file.type)) return 'image/png';
  if (/jpe?g/i.test(file.type)) return 'image/jpeg';
  throw new SocialSendError('Pinterest takes JPEG or PNG pictures');
}

interface MediaUpload {
  media_id?: string;
  upload_url?: string;
  upload_parameters?: Record<string, string>;
}

/** Registers a video, uploads it with the form fields Pinterest asks for, and waits until Pinterest has processed it. */
async function uploadVideo(context: ConnectorContext, auth: Auth, file: UploadFile): Promise<string> {
  const media = await call<MediaUpload>(context, auth, '/media', { body: { media_type: 'video' } });
  if (!media.media_id || !media.upload_url) {
    console.error('Social: Pinterest gave no upload address', media);
    throw new SocialSendError("Pinterest didn't say where to send the video. The app tries again in a few minutes", { retry: true });
  }
  context.progress?.(0.05);
  // The upload address takes the fields first and the file last, with no sign-in of its own.
  const form = new FormData();
  for (const [key, value] of Object.entries(media.upload_parameters ?? {})) form.append(key, value);
  form.append('file', file.blob, file.name || 'video.mp4');
  const response = await sendRequest(context, NAME, media.upload_url, { method: 'POST', body: form });
  if (!response.ok) {
    console.error(`Social: Pinterest's upload address answered ${response.status}`, await response.text().catch(() => ''));
    if (response.status >= 500) throw new SocialSendError('Pinterest had a problem taking the video. The app tries again in a few minutes', { retry: true });
    throw new SocialSendError('Pinterest turned the video down');
  }
  context.progress?.(0.7);
  const deadline = Date.now() + 10 * 60_000;
  for (let round = 0; ; round += 1) {
    await pause(round === 0 ? 2000 : 4000, context.signal);
    const state = await call<{ status?: string }>(context, auth, `/media/${encodeURIComponent(media.media_id)}`);
    if (state.status === 'succeeded') {
      context.progress?.(0.9);
      return media.media_id;
    }
    if (state.status === 'failed') throw new SocialSendError("Pinterest couldn't use the video");
    if (Date.now() > deadline) throw new SocialSendError('Pinterest took too long with the video. The app tries again in a few minutes', { retry: true });
  }
}

function pinUrl(id: string): string {
  return `https://www.pinterest.com/pin/${id}/`;
}

interface ImageDetails {
  url?: string;
}

interface Pin {
  id: string;
  title?: string | null;
  description?: string | null;
  created_at?: string;
  media?: {
    media_type?: string;
    images?: Record<string, ImageDetails | undefined>;
    cover_image_url?: string;
    items?: Array<{ images?: Record<string, ImageDetails | undefined> }>;
  };
  pin_metrics?: { lifetime_metrics?: Record<string, number | undefined> } | null;
}

function metric(values: Record<string, number | undefined> | undefined, name: string): number | undefined {
  return values?.[name] ?? values?.[name.toUpperCase()];
}

function toRemote(pin: Pin): RemotePost {
  const images = pin.media?.images ?? pin.media?.items?.[0]?.images;
  const lifetime = pin.pin_metrics?.lifetime_metrics ?? undefined;
  return {
    remoteId: pin.id,
    url: pinUrl(pin.id),
    text: pin.description?.trim() || pin.title?.trim() || '',
    postedAt: Date.parse(pin.created_at ?? '') || Date.now(),
    thumb: images?.['400x300']?.url ?? images?.['150x150']?.url ?? pin.media?.cover_image_url,
    views: metric(lifetime, 'impression'),
    likes: metric(lifetime, 'reaction'),
    comments: metric(lifetime, 'comment'),
  };
}

/**
 * The account's own Pins made since `since`, with any Pin Pinterest gave no
 * time for (it may be new), each with its id, read the way readSince reads
 * every network's list. Pinterest doesn't say in what order it lists Pins
 * (its list of a user's Pins has no order to ask for), so for Check again
 * (`toEnd`) the list is read to its end, ten pages of 250 at most, and is
 * `whole` only then: only then does a Pin missing from it say anything, or
 * one found say it's the only one. The account's numbers need no such
 * certainty, and read as far as a page past the first older Pin.
 */
async function pinsSince(context: ConnectorContext, auth: Auth, since: number, toEnd = false): Promise<ListedSince<Pin>> {
  return readSince<Pin>({
    since,
    madeAt: (pin) => timeIn(pin.created_at),
    id: (pin) => idIn(pin.id),
    toEnd,
    page: async (bookmark) => {
      const query: Record<string, string> = { page_size: '250', pin_metrics: 'true', pin_filter: 'exclude_repins' };
      if (bookmark) query.bookmark = bookmark;
      const body = await call<{ items?: Pin[]; bookmark?: string | null } | null>(context, auth, '/pins', { query });
      // A list as Pinterest sends one has its Pins in `items`, [] for none, each one an object, and its bookmark for
      // the next page, null on the last: an answer without them, or with anything else in it, says nothing of where
      // the list ends.
      if (!Array.isArray(body?.items) || !allRows(body.items) || (body.bookmark !== undefined && body.bookmark !== null && typeof body.bookmark !== 'string')) {
        console.error('Social: Pinterest answered the Pin list with something that is not a list', body);
        return null;
      }
      return { rows: body.items, next: body.bookmark || undefined };
    },
  });
}

function utcDay(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/** Saves over the last 90 days at most, the furthest Pin analytics reach. */
async function savesOf(context: ConnectorContext, auth: Auth, pin: Pin): Promise<number | undefined> {
  const now = Date.now();
  const start = Math.max(Date.parse(pin.created_at ?? '') || 0, now - 89 * DAY);
  const answer = await call<Record<string, { summary_metrics?: Record<string, number> } | undefined>>(context, auth, `/pins/${pin.id}/analytics`, {
    query: { start_date: utcDay(start), end_date: utcDay(now), metric_types: 'IMPRESSION,SAVE', app_types: 'ALL', split_field: 'NO_SPLIT' },
  });
  const all = answer.all ?? Object.values(answer)[0];
  return all?.summary_metrics?.SAVE;
}

export const pinterest: Connector = {
  network: 'pinterest',

  async publish(request, context) {
    const settings = request.settings as PinterestSettings;
    const boardId = (settings.boardId ?? '').trim();
    if (!boardId) throw new SocialSendError('Pick a board for Pinterest');
    const video = request.media.find((file) => file.kind === 'video');
    const images = request.media.filter((file) => file.kind === 'image');
    const first = video ?? images[0];
    if (!first) throw new SocialSendError('Pinterest posts need a picture or a video');
    const auth = authFor(request.secrets);
    let source: Record<string, unknown>;
    if (video) {
      const mediaId = await uploadVideo(context, auth, video);
      source = { source_type: 'video_id', media_id: mediaId, cover_image_key_frame_time: Math.max(0, Math.round((video.coverAt ?? 0) / 1000)) };
    } else if (images.length === 1) {
      source = { source_type: 'image_base64', content_type: imageType(images[0]), data: await blobToBase64(images[0].blob) };
    } else {
      const items: Array<{ content_type: string; data: string }> = [];
      for (const file of images.slice(0, 5)) items.push({ content_type: imageType(file), data: await blobToBase64(file.blob) });
      source = { source_type: 'multiple_image_base64', items };
    }
    const pin: Record<string, unknown> = { board_id: boardId, media_source: source };
    const title = (settings.title ?? '').trim();
    if (title) pin.title = title;
    if (request.text.trim()) pin.description = request.text;
    const link = (settings.link ?? '').trim();
    if (link) pin.link = link;
    const alt = (first.alt ?? '').trim();
    if (alt) pin.alt_text = alt;
    const created = await call<{ id?: string }>(context, auth, '/pins', { body: pin, unsure: true });
    if (!created.id) throw new SocialSendError("Pinterest made the Pin but didn't say where it is. Look on Pinterest before sending again", { unsure: true });
    context.progress?.(1);
    return { remoteId: created.id, url: pinUrl(created.id) };
  },

  async boards(request, context) {
    const auth = authFor(request.secrets);
    const out: Board[] = [];
    let bookmark: string | undefined;
    for (let page = 0; page < 20; page += 1) {
      const query: Record<string, string> = { page_size: '250' };
      if (bookmark) query.bookmark = bookmark;
      const body = await call<{ items?: Array<{ id: string; name?: string }>; bookmark?: string | null }>(context, auth, '/boards', { query });
      for (const board of body.items ?? []) out.push({ id: board.id, name: board.name ?? '' });
      if (!body.bookmark) break;
      bookmark = body.bookmark;
    }
    return out;
  },

  async stats(request, context) {
    const auth = authFor(request.secrets);
    const out: RemotePost[] = [];
    for (const post of request.posts) {
      if (!/^\d+$/.test(post.remoteId)) continue;
      let pin: Pin;
      try {
        pin = await call<Pin>(context, auth, `/pins/${post.remoteId}`, { query: { pin_metrics: 'true' } });
      } catch (error) {
        if (!(error instanceof SocialSendError) || error.signIn || error.retry || stopped(error)) throw error;
        // A Pin that was deleted, or no longer shows to the account.
        continue;
      }
      let saves: number | undefined;
      try {
        saves = await savesOf(context, auth, pin);
      } catch (error) {
        if (!(error instanceof SocialSendError) || error.signIn || stopped(error)) throw error;
        // Analytics may not be open to the app; the other numbers still count.
      }
      out.push({ ...toRemote(pin), url: post.url ?? pinUrl(pin.id), reposts: saves });
    }
    return out;
  },

  async recent(request, context) {
    return (await pinsSince(context, authFor(request.secrets), request.since)).items.map(toRemote);
  },

  async followers(request, context) {
    const auth = authFor(request.secrets);
    const user = await call<PinterestUser>(context, auth, '/user_account');
    return typeof user.follower_count === 'number' ? user.follower_count : null;
  },

  async find(request, context) {
    // Without words there's nothing to tell the Pin by: only the person can say.
    if (!request.text.trim()) return 'unknown';
    const title = request.title?.trim() ?? '';
    const listed = await pinsSince(context, authFor(request.secrets), request.after - FIND_SLACK, true);
    const found = onlyMatch(listed, request.text, request.after, { text: (pin) => pin.description ?? '', time: (pin) => timeIn(pin.created_at), id: (pin) => idIn(pin.id) });
    if (!found || found === 'unknown') return found;
    // The one Pin with these words, given another title than the send gave it: not that one, and no "not there" either.
    if (title && (found.title?.trim() ?? '') !== title) return 'unknown';
    return { remoteId: found.id, url: pinUrl(found.id) };
  },

  async refresh(request, context) {
    const { secrets } = request;
    if (!secrets.refreshToken || !secrets.clientId || !secrets.clientSecret) return null;
    const expiresAt = Number(secrets.expiresAt) || 0;
    if (expiresAt - Date.now() > 10 * 60_000) return null;
    const fresh = await requestRefresh(secrets, context);
    await context.saveSecrets(fresh.values);
    return { secrets: { ...secrets, ...fresh.values }, expiresAt: fresh.expiresAt };
  },
};
