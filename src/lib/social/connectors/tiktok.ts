// TikTok, through Login Kit for Desktop and the Content Posting API with the
// person's own TikTok developer app. Desktop app only.
//
// Connecting: the person makes an app on developers.tiktok.com with Login Kit
// and the Content Posting API (Direct Post switched on), registers
// SOCIAL_REDIRECT_URI as a desktop redirect URI, and pastes the client key and
// client secret. TikTok's desktop sign-in wants the PKCE challenge as hex.
// The scopes asked for are the ones in SCOPES; username needs
// user.info.profile, so that one is asked for as well.
//
// What an account keeps:
//   details  openId, scopes (what the person allowed, comma separated)
//   secrets  clientKey, clientSecret, accessToken, refreshToken, expiresAt
//            (when the access token runs out, in milliseconds)
//
// A video goes out as a Direct Post to the profile, or to the TikTok app's
// inbox for the person to finish there. A Direct Post reads the creator info
// first (TikTok asks apps to offer only its privacy options and to keep to
// its length limit), then an init call returns an upload URL, the file goes
// in PUTs of 10 MB with the rest in the last one as TikTok's chunk rules ask,
// and the status is polled until the post is out. TikTok pulls photos from
// public addresses, so photos need the app's Picture links, and the domain
// or URL prefix has to be verified in the person's TikTok developer app.
//
// Worth knowing:
// - Until TikTok has reviewed the person's app, its posts are private and
//   only go to private accounts; TikTok answers anything else with
//   unaudited_client_can_only_post_to_private_accounts.
// - The status lists a post's id only once the post is public and past
//   moderation, so a post can start out with its publish id. stats() looks
//   such posts up again and answers under the id it was given; the video's
//   own id is in the url, the same one recent() gives.
// - Post ids are bigger than a JavaScript number holds exactly, so they are
//   read from the answer's text.
// - TikTok's cover image links last 6 hours.
// - Every refresh hands back a new refresh token and the old one stops
//   working, so the new one is saved straight away.
//
// Checked on 2026-11-28 against developers.tiktok.com/doc: login-kit-desktop,
// oauth-get-a-user-access-token, oauth-refresh-a-user-access-token,
// oauth-error-handling, tiktok-api-v2-get-user-info, the Content Posting API
// references (query-creator-info, direct-post, upload-video, photo-post,
// get-video-status), content-posting-api-media-transfer-guide,
// content-sharing-guidelines, tiktok-api-v2-video-list, -video-query and
// -video-object. Not confirmed there: the HTTP status of a refused token
// request (read either way), how long an access token lasts (one page says 2
// hours, another's example 24, so expires_in decides), and how much one chunk
// may be over 64 MB in practice (the connector stays well under).

import { formatDuration } from '../networks';
import type { SocialAccount, TikTokSettings } from '../types';
import { formBody, pkcePair, randomState, signInInBrowser } from './oauth';
import {
  FIND_SLACK,
  SocialSendError,
  allRows,
  bearer,
  idIn,
  onlyMatch,
  pause,
  readJson,
  sendRequest,
  type AccountRequest,
  type ConnectedAccount,
  type Connector,
  type ConnectorContext,
  type ListedSince,
  type Published,
  type PublishRequest,
  type RemotePost,
  type UploadFile,
} from './types';

const NAME = 'TikTok';
const AUTHORIZE_URL = 'https://www.tiktok.com/v2/auth/authorize/';
const API = 'https://open.tiktokapis.com/v2';
const SCOPES = ['user.info.basic', 'user.info.profile', 'user.info.stats', 'video.publish', 'video.upload', 'video.list'];
/** Bytes per PUT. TikTok takes 5 MB to 64 MB a chunk, and up to 128 MB in the last one. */
const CHUNK_BYTES = 10_000_000;
const VIDEO_FIELDS = 'id,title,video_description,create_time,cover_image_url,share_url,view_count,like_count,comment_count,share_count';
/** How long TikTok gets to finish a post before the send is marked unsure. */
const POST_WAIT_MS = 10 * 60_000;
const PHOTO_LINKS = 'TikTok only takes photos from a web address. Set that up in Settings under Picture links';
const UNAUDITED = "Your TikTok app needs TikTok's review to post publicly. Until then, TikTok only takes private posts on a private account";
const SIGN_IN_AGAIN = 'TikTok needs you to connect the account again';
const UNCONFIRMED = "TikTok didn't say whether the post went out. Look on TikTok before sending again";

type Privacy = Exclude<TikTokSettings['privacy'], ''>;
const PRIVACY: Privacy[] = ['PUBLIC_TO_EVERYONE', 'MUTUAL_FOLLOW_FRIENDS', 'FOLLOWER_OF_CREATOR', 'SELF_ONLY'];

/** fail_reason and error codes in plain words. */
const REASONS: Record<string, string> = {
  file_format_check_failed: "TikTok couldn't read the video's format. MP4 with H.264 works best",
  duration_check_failed: 'The video is too long or too short for TikTok',
  frame_rate_check_failed: "TikTok doesn't take the video's frame rate",
  picture_size_check_failed: "TikTok doesn't take pictures or videos of that size",
  internal: 'TikTok had a problem on its side. The app tries again in a few minutes',
  video_pull_failed: "TikTok couldn't download the video. The app tries again in a few minutes",
  photo_pull_failed: "TikTok couldn't download the photos from their web address. The app tries again in a few minutes",
  publish_cancelled: 'The TikTok post was cancelled',
  auth_removed: "The TikTok account took back the app's permission. Connect the account again",
  spam_risk_too_many_posts: 'TikTok says the account has posted too often from apps today. Try again tomorrow',
  spam_risk_user_banned_from_posting: 'TikTok has stopped the account from posting',
  spam_risk_text: 'TikTok turned the caption down as spam',
  spam_risk: 'TikTok turned the post down as spam',
  spam_risk_too_many_pending_share: 'TikTok holds up to 5 unfinished posts from apps a day. Finish or delete some in the TikTok app first',
  reached_active_user_cap: 'Your TikTok app has reached its daily limit of people posting. Try again tomorrow',
  privacy_level_option_mismatch: "TikTok doesn't offer that choice of who can watch for this account. Pick another one",
  url_ownership_unverified: "TikTok needs proof that the picture links' domain is yours. Verify the domain in your TikTok developer app",
  scope_not_authorized: "TikTok didn't give permission for that. Connect TikTok again and allow every permission",
  scope_permission_missed: "TikTok didn't give permission for that. Connect TikTok again and allow every permission",
  app_version_check_failed: 'Update the TikTok app on your phone, then try again',
  unaudited_client_can_only_post_to_private_accounts: UNAUDITED,
};

/** A failed post that trying again later may fix. */
const RETRY_REASONS = new Set(['internal', 'video_pull_failed', 'photo_pull_failed']);

interface TikTokError {
  code?: string;
  message?: string;
  log_id?: string;
}

interface Envelope<T> {
  data?: T;
  error?: TikTokError;
}

function describe(body: unknown, status: number): string | null {
  if (!body || typeof body !== 'object') return null;
  const { error, error_description: details } = body as { error?: string | TikTokError; error_description?: string };
  // The sign-in endpoint names the error in a string.
  if (typeof error === 'string') {
    if (error === 'invalid_client') return 'TikTok turned the client key or client secret down. Check both and try again';
    if (error === 'invalid_grant') return 'TikTok turned the sign-in down. Connect TikTok again';
    if (error === 'invalid_scope') return "TikTok turned the permissions down. Add Login Kit and the Content Posting API to your TikTok app";
    return details ? `TikTok said: ${details}` : null;
  }
  const code = error?.code ?? '';
  if (REASONS[code]) return REASONS[code];
  if (status === 401 || status === 429 || status >= 500) return null;
  return error?.message ? `TikTok said: ${error.message}` : null;
}

function stopped(error: unknown): boolean {
  return error instanceof SocialSendError && error.message === 'Stopped';
}

interface CallOptions {
  method?: 'GET' | 'POST';
  query?: Record<string, string>;
  body?: unknown;
  /** The call that makes the post: a lost answer is unsure, not tried again. */
  unsure?: boolean;
}

function send(context: ConnectorContext, token: string, path: string, options: CallOptions = {}): Promise<Response> {
  const method = options.method ?? 'POST';
  const query = options.query ? `?${new URLSearchParams(options.query)}` : '';
  const headers: Record<string, string> = bearer(token);
  if (method === 'POST') headers['Content-Type'] = 'application/json; charset=UTF-8';
  return sendRequest(
    context,
    NAME,
    `${API}${path}${query}`,
    { method, headers, body: options.body === undefined ? undefined : JSON.stringify(options.body) },
    { unsureOnTimeout: options.unsure }
  );
}

/** TikTok's data, or a SocialSendError for its error code: some codes, like the posting caps, come with a 200. */
async function unwrap<T>(response: Response): Promise<T> {
  const answer = await readJson<Envelope<T>>(response, NAME, describe);
  const code = answer?.error?.code;
  if (code && code !== 'ok') {
    console.error(`Social: TikTok answered ${code}`, answer?.error);
    throw new SocialSendError(describe(answer, response.status) ?? `TikTok turned the post down (${code})`);
  }
  return (answer?.data ?? {}) as T;
}

async function api<T>(context: ConnectorContext, token: string, path: string, options: CallOptions = {}): Promise<T> {
  return unwrap<T>(await send(context, token, path, options));
}

interface TokenAnswer {
  access_token?: string;
  expires_in?: number;
  refresh_token?: string;
  refresh_expires_in?: number;
  open_id?: string;
  scope?: string;
  error?: string;
  error_description?: string;
}

async function tokenRequest(context: ConnectorContext, values: Record<string, string | undefined>): Promise<TokenAnswer> {
  const response = await sendRequest(context, NAME, `${API}/oauth/token/`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: formBody(values),
  });
  const answer = await readJson<TokenAnswer>(response, NAME, describe);
  if (!answer?.access_token) {
    console.error('Social: TikTok gave no token', answer);
    throw new SocialSendError(describe(answer, response.status) ?? "TikTok didn't finish the sign-in. Try again");
  }
  return answer;
}

function tokenValues(answer: TokenAnswer): Record<string, string> {
  const values: Record<string, string> = { accessToken: answer.access_token ?? '', expiresAt: String(Date.now() + (answer.expires_in ?? 86_400) * 1000) };
  if (answer.refresh_token) values.refreshToken = answer.refresh_token;
  return values;
}

function signInEnds(answer: TokenAnswer): number | undefined {
  return answer.refresh_expires_in ? Date.now() + answer.refresh_expires_in * 1000 : undefined;
}

/** New tokens from the refresh token. TikTok turning it down means signing in again. */
async function requestRefresh(secrets: Record<string, string>, context: ConnectorContext): Promise<{ values: Record<string, string>; expiresAt?: number }> {
  if (!secrets.refreshToken) throw new SocialSendError(SIGN_IN_AGAIN, { signIn: true });
  try {
    const answer = await tokenRequest(context, { client_key: secrets.clientKey, client_secret: secrets.clientSecret, grant_type: 'refresh_token', refresh_token: secrets.refreshToken });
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

/** Runs a call with the access token, and once more with a new one when TikTok turns the saved one down. */
async function authorized<T>(auth: Auth, context: ConnectorContext, run: (token: string) => Promise<T>): Promise<T> {
  const token = await accessToken(auth, context);
  try {
    return await run(token);
  } catch (error) {
    if (error instanceof SocialSendError && error.signIn && (await renew(auth, context))) return run(auth.secrets.accessToken);
    throw error;
  }
}

interface TikTokUser {
  open_id?: string;
  avatar_url?: string;
  display_name?: string;
  username?: string;
  follower_count?: number;
}

/** Signs in through the browser with the person's own TikTok app, and reads the profile. */
export async function connectTikTokWithOAuth(input: { clientKey: string; clientSecret: string }, context: ConnectorContext): Promise<ConnectedAccount> {
  const clientKey = input.clientKey.trim();
  const clientSecret = input.clientSecret.trim();
  if (!clientKey) throw new SocialSendError('Paste the client key of your TikTok app');
  if (!clientSecret) throw new SocialSendError('Paste the client secret of your TikTok app');
  const state = randomState();
  const pkce = await pkcePair('hex');
  const { code, redirectUri } = await signInInBrowser(
    (redirectUri) =>
      `${AUTHORIZE_URL}?${new URLSearchParams({
        client_key: clientKey,
        response_type: 'code',
        scope: SCOPES.join(','),
        redirect_uri: redirectUri,
        state,
        code_challenge: pkce.challenge,
        code_challenge_method: 'S256',
      })}`,
    { expectedState: state, signal: context.signal }
  );
  const answer = await tokenRequest(context, {
    client_key: clientKey,
    client_secret: clientSecret,
    code,
    grant_type: 'authorization_code',
    redirect_uri: redirectUri,
    code_verifier: pkce.verifier,
  });
  const granted = new Set((answer.scope ?? SCOPES.join(',')).split(',').map((scope) => scope.trim()));
  if (!granted.has('video.publish') && !granted.has('video.upload')) throw new SocialSendError("TikTok didn't give permission to post. Connect TikTok again and allow every permission");
  const secrets: Record<string, string> = { clientKey, clientSecret, ...tokenValues(answer) };
  // Each field needs its scope; asking for one the person didn't allow fails the whole call.
  const fields = ['open_id', 'avatar_url', 'display_name'];
  if (granted.has('user.info.profile')) fields.push('username');
  if (granted.has('user.info.stats')) fields.push('follower_count');
  const data = await api<{ user?: TikTokUser }>(context, secrets.accessToken, '/user/info/', { method: 'GET', query: { fields: fields.join(',') } });
  const user = data.user ?? {};
  const openId = user.open_id || answer.open_id || '';
  return {
    remoteId: openId,
    handle: user.username || user.display_name || openId,
    name: user.display_name?.trim() || user.username || 'TikTok account',
    avatar: user.avatar_url,
    details: { openId, scopes: Array.from(granted).join(',') },
    secrets,
    expiresAt: signInEnds(answer),
  };
}

/** What TikTok lets this account post right now, for the post form to show as TikTok's sharing guidelines ask. */
export interface TikTokCreatorInfo {
  nickname: string;
  username: string;
  avatar?: string;
  /** Who can watch, only from these. */
  privacyOptions: Privacy[];
  commentDisabled: boolean;
  duetDisabled: boolean;
  stitchDisabled: boolean;
  /** The longest video the account may post, in milliseconds. */
  maxVideoMs: number | null;
}

interface CreatorData {
  creator_avatar_url?: string;
  creator_username?: string;
  creator_nickname?: string;
  privacy_level_options?: string[];
  comment_disabled?: boolean;
  duet_disabled?: boolean;
  stitch_disabled?: boolean;
  max_video_post_duration_sec?: number;
}

async function creatorInfo(context: ConnectorContext, auth: Auth): Promise<TikTokCreatorInfo> {
  const data = await authorized(auth, context, (token) => api<CreatorData>(context, token, '/post/publish/creator_info/query/'));
  return {
    nickname: data.creator_nickname ?? '',
    username: data.creator_username ?? '',
    avatar: data.creator_avatar_url,
    privacyOptions: (data.privacy_level_options ?? []).filter((option): option is Privacy => PRIVACY.includes(option as Privacy)),
    commentDisabled: Boolean(data.comment_disabled),
    duetDisabled: Boolean(data.duet_disabled),
    stitchDisabled: Boolean(data.stitch_disabled),
    maxVideoMs: typeof data.max_video_post_duration_sec === 'number' ? data.max_video_post_duration_sec * 1000 : null,
  };
}

/** Reads the creator info. A refreshed token is saved through the context. */
export async function queryCreatorInfo(account: SocialAccount, secrets: Record<string, string>, context: ConnectorContext): Promise<TikTokCreatorInfo> {
  const info = await creatorInfo(context, authFor(secrets));
  return { ...info, username: info.username || account.handle };
}

function checkPrivacy(settings: TikTokSettings, creator: TikTokCreatorInfo): Privacy {
  const privacy = settings.privacy;
  if (!privacy) throw new SocialSendError('Pick who can watch on TikTok');
  if (creator.privacyOptions.length > 0 && !creator.privacyOptions.includes(privacy)) throw new SocialSendError(REASONS.privacy_level_option_mismatch);
  if (settings.brandedContent && privacy === 'SELF_ONLY') throw new SocialSendError("Branded content can't be private on TikTok");
  return privacy;
}

/** How TikTok wants the file cut: one piece under 10 MB, else 10 MB pieces with the rest in the last one. */
function chunkPlan(size: number): { chunkSize: number; count: number } {
  if (size < CHUNK_BYTES) return { chunkSize: size, count: 1 };
  return { chunkSize: CHUNK_BYTES, count: Math.floor(size / CHUNK_BYTES) };
}

function videoType(type: string): string {
  if (/quicktime|mov/i.test(type)) return 'video/quicktime';
  if (/webm/i.test(type)) return 'video/webm';
  return 'video/mp4';
}

/**
 * Sends the file in TikTok's chunks, in order. When the last chunk's answer
 * never comes back it stops there: the status says whether TikTok has it.
 */
async function sendChunks(context: ConnectorContext, uploadUrl: string, file: UploadFile, plan: { chunkSize: number; count: number }): Promise<void> {
  const size = file.blob.size;
  const type = videoType(file.type);
  for (let index = 0; index < plan.count; index += 1) {
    const start = index * plan.chunkSize;
    const last = index === plan.count - 1;
    const end = last ? size : start + plan.chunkSize;
    for (let attempt = 1; ; attempt += 1) {
      let response: Response;
      try {
        response = await sendRequest(
          context,
          NAME,
          uploadUrl,
          { method: 'PUT', headers: { 'Content-Type': type, 'Content-Range': `bytes ${start}-${end - 1}/${size}` }, body: file.blob.slice(start, end) },
          { unsureOnTimeout: last }
        );
      } catch (error) {
        if (last && error instanceof SocialSendError && error.unsure) return;
        if (attempt < 3 && error instanceof SocialSendError && error.retry) {
          await pause(2000 * attempt, context.signal);
          continue;
        }
        throw error;
      }
      // 206 for a chunk, 201 once TikTok has the whole file.
      if (response.ok) break;
      // A chunk sent again after a lost answer: TikTok already has it.
      if (response.status === 416 && attempt > 1) break;
      // TikTok's guide says to send a chunk again after a 5xx.
      if (response.status >= 500 && attempt < 3) {
        await pause(2000 * attempt, context.signal);
        continue;
      }
      if (response.status === 403) {
        console.error('Social: the TikTok upload link ran out', response.status);
        throw new SocialSendError("TikTok's upload link ran out. The app tries again in a few minutes", { retry: true });
      }
      await readJson(response, NAME, describe);
      throw new SocialSendError(`TikTok turned the video down (error ${response.status})`);
    }
    context.progress?.((end / size) * 0.9);
  }
}

interface PostStatus {
  status: string;
  failReason?: string;
  postIds: string[];
}

/** The post ids as written in the answer: they are bigger than a JavaScript number holds exactly. */
function postIdsIn(raw: string): string[] {
  const match = /"publicaly_available_post_id"\s*:\s*\[([^\]]*)\]/.exec(raw);
  if (!match) return [];
  return match[1]
    .split(',')
    .map((part) => part.trim().replace(/^"|"$/g, ''))
    .filter((part) => /^\d+$/.test(part));
}

async function statusOf(context: ConnectorContext, auth: Auth, publishId: string): Promise<PostStatus> {
  return authorized(auth, context, async (token) => {
    const response = await send(context, token, '/post/publish/status/fetch/', { body: { publish_id: publishId } });
    const raw = await response
      .clone()
      .text()
      .catch(() => '');
    const data = await unwrap<{ status?: string; fail_reason?: string }>(response);
    return { status: data.status ?? '', failReason: data.fail_reason, postIds: postIdsIn(raw) };
  });
}

function failure(reason: string | undefined): SocialSendError {
  console.error('Social: TikTok could not post', reason);
  const words = (reason && REASONS[reason]) || (reason ? `TikTok couldn't post: ${reason.replace(/_/g, ' ')}` : "TikTok couldn't post");
  return new SocialSendError(words, { retry: RETRY_REASONS.has(reason ?? ''), signIn: reason === 'auth_removed' });
}

/**
 * Polls the status until TikTok reaches one of `done`. Once the file is
 * TikTok's, the post may go out whatever happens here, so a status that
 * can't be read makes the send unsure.
 */
async function waitForPost(context: ConnectorContext, auth: Auth, publishId: string, done: string[]): Promise<string[]> {
  const deadline = Date.now() + POST_WAIT_MS;
  let misses = 0;
  for (let round = 0; ; round += 1) {
    // The status allows 30 calls a minute.
    await pause(round === 0 ? 2000 : 5000, context.signal);
    let state: PostStatus;
    try {
      state = await statusOf(context, auth, publishId);
      misses = 0;
    } catch (error) {
      if (stopped(error)) throw error;
      misses += 1;
      if (error instanceof SocialSendError && error.retry && misses < 5 && Date.now() < deadline) continue;
      console.error('Social: TikTok did not say how the post went', error);
      throw new SocialSendError(UNCONFIRMED, { unsure: true, ref: publishId });
    }
    if (done.includes(state.status)) {
      context.progress?.(1);
      return state.postIds;
    }
    if (state.status === 'FAILED') throw failure(state.failReason);
    if (Date.now() > deadline) throw new SocialSendError('TikTok is still working on the post. Check again in a few minutes', { unsure: true, ref: publishId });
  }
}

function videoLink(handle: string, id: string): string {
  return `https://www.tiktok.com/@${handle}/video/${id}`;
}

function toPublished(account: SocialAccount, publishId: string, postIds: string[]): Published {
  const id = postIds[0];
  const handle = account.handle;
  return {
    remoteId: id ?? publishId,
    remoteRef: publishId,
    url: id && handle ? videoLink(handle, id) : handle ? `https://www.tiktok.com/@${handle}` : undefined,
  };
}

interface VideoInit {
  publish_id?: string;
  upload_url?: string;
}

async function postVideo(request: PublishRequest, settings: TikTokSettings, video: UploadFile, auth: Auth, context: ConnectorContext): Promise<Published> {
  const size = video.blob.size;
  if (size === 0) throw new SocialSendError('The video file is empty');
  const plan = chunkPlan(size);
  const source = { source: 'FILE_UPLOAD', video_size: size, chunk_size: plan.chunkSize, total_chunk_count: plan.count };
  const inbox = settings.destination === 'inbox';
  let init: VideoInit;
  if (inbox) {
    init = await authorized(auth, context, (token) => api<VideoInit>(context, token, '/post/publish/inbox/video/init/', { body: { source_info: source } }));
  } else {
    const creator = await creatorInfo(context, auth);
    const privacy = checkPrivacy(settings, creator);
    if (video.duration && creator.maxVideoMs && video.duration > creator.maxVideoMs) {
      throw new SocialSendError(`TikTok lets this account post videos up to ${formatDuration(creator.maxVideoMs)}. This video is ${formatDuration(video.duration)}`);
    }
    const post = {
      ...(request.text ? { title: request.text } : {}),
      privacy_level: privacy,
      disable_comment: !settings.allowComments || creator.commentDisabled,
      disable_duet: !settings.allowDuet || creator.duetDisabled,
      disable_stitch: !settings.allowStitch || creator.stitchDisabled,
      brand_content_toggle: Boolean(settings.brandedContent),
      brand_organic_toggle: Boolean(settings.yourBrand),
      ...(typeof video.coverAt === 'number' ? { video_cover_timestamp_ms: Math.max(0, Math.round(video.coverAt)) } : {}),
    };
    init = await authorized(auth, context, (token) => api<VideoInit>(context, token, '/post/publish/video/init/', { body: { post_info: post, source_info: source } }));
  }
  if (!init.publish_id || !init.upload_url) {
    console.error('Social: TikTok gave no upload link', init);
    throw new SocialSendError("TikTok didn't say where to send the video. The app tries again in a few minutes", { retry: true });
  }
  await sendChunks(context, init.upload_url, video, plan);
  const postIds = await waitForPost(context, auth, init.publish_id, inbox ? ['SEND_TO_USER_INBOX', 'PUBLISH_COMPLETE'] : ['PUBLISH_COMPLETE']);
  return toPublished(request.account, init.publish_id, postIds);
}

async function postPhotos(request: PublishRequest, settings: TikTokSettings, photos: UploadFile[], auth: Auth, context: ConnectorContext): Promise<Published> {
  const urls = photos.slice(0, 35).map((file) => file.url ?? '');
  if (urls.some((url) => !/^https:\/\//i.test(url))) throw new SocialSendError(PHOTO_LINKS);
  const inbox = settings.destination === 'inbox';
  const title = (settings.title ?? '').trim();
  const post: Record<string, unknown> = {};
  if (title) post.title = title;
  if (request.text) post.description = request.text;
  if (!inbox) {
    const creator = await creatorInfo(context, auth);
    post.privacy_level = checkPrivacy(settings, creator);
    post.disable_comment = !settings.allowComments || creator.commentDisabled;
    post.brand_content_toggle = Boolean(settings.brandedContent);
    post.brand_organic_toggle = Boolean(settings.yourBrand);
  }
  const body = {
    media_type: 'PHOTO',
    post_mode: inbox ? 'MEDIA_UPLOAD' : 'DIRECT_POST',
    post_info: post,
    source_info: { source: 'PULL_FROM_URL', photo_images: urls, photo_cover_index: 0 },
  };
  const init = await authorized(auth, context, (token) => api<{ publish_id?: string }>(context, token, '/post/publish/content/init/', { body, unsure: true }));
  if (!init.publish_id) throw new SocialSendError(UNCONFIRMED, { unsure: true });
  const postIds = await waitForPost(context, auth, init.publish_id, inbox ? ['SEND_TO_USER_INBOX', 'PUBLISH_COMPLETE'] : ['PUBLISH_COMPLETE']);
  return toPublished(request.account, init.publish_id, postIds);
}

interface TikTokVideo {
  id: string;
  title?: string;
  video_description?: string;
  create_time?: number;
  cover_image_url?: string;
  share_url?: string;
  view_count?: number;
  like_count?: number;
  comment_count?: number;
  share_count?: number;
}

function toRemote(video: TikTokVideo, handle: string): RemotePost {
  return {
    remoteId: video.id,
    url: handle ? videoLink(handle, video.id) : video.share_url,
    text: video.video_description || video.title || '',
    postedAt: video.create_time ? video.create_time * 1000 : Date.now(),
    thumb: video.cover_image_url,
    views: video.view_count,
    likes: video.like_count,
    comments: video.comment_count,
    reposts: video.share_count,
  };
}

/** When TikTok says a video was made, or null when it doesn't say. */
function madeAt(video: TikTokVideo): number | null {
  return typeof video.create_time === 'number' && video.create_time > 0 ? video.create_time * 1000 : null;
}

/**
 * The account's videos made since `since`, newest first, ten pages at most,
 * with any TikTok gave no time for (it may be new). `whole` once a page
 * reached one made before, or TikTok had no more.
 */
async function videosSince(request: AccountRequest & { since: number }, context: ConnectorContext): Promise<ListedSince<TikTokVideo>> {
  const auth = authFor(request.secrets);
  const items: TikTokVideo[] = [];
  let cursor: number | undefined;
  for (let page = 0; page < 10; page += 1) {
    const body: Record<string, number> = { max_count: 20 };
    if (cursor !== undefined) body.cursor = cursor;
    const data = await authorized(auth, context, (token) =>
      api<{ videos?: TikTokVideo[]; cursor?: number; has_more?: boolean } | null>(context, token, '/video/list/', { query: { fields: VIDEO_FIELDS }, body })
    );
    // A list as TikTok sends one has its videos in `videos` ([] for none, each one an object) and says whether more
    // follow (`has_more`): an answer without both, or with anything else in the list, says nothing of where it ends.
    if (!data || !Array.isArray(data.videos) || !allRows(data.videos) || typeof data.has_more !== 'boolean') {
      console.error('Social: TikTok answered the video list with something that is not a list', data);
      return { items, whole: false };
    }
    let older = false;
    for (const video of data.videos) {
      const made = madeAt(video);
      if (made !== null && made < request.since) {
        older = true;
        continue;
      }
      items.push(video);
    }
    if (older || !data.has_more || typeof data.cursor !== 'number') return { items, whole: older || !data.has_more };
    cursor = data.cursor;
  }
  return { items, whole: false };
}

/** The same caption, allowing for TikTok cutting long ones short in what it reports. */
function sameText(reported: string, sent: string): boolean {
  const a = reported.trim();
  const b = sent.trim();
  return a === b || (a.length >= 100 && b.startsWith(a));
}

export const tiktok: Connector = {
  network: 'tiktok',

  async publish(request, context) {
    const settings = request.settings as TikTokSettings;
    const auth = authFor(request.secrets);
    const video = request.media.find((file) => file.kind === 'video');
    if (video) return postVideo(request, settings, video, auth, context);
    const photos = request.media.filter((file) => file.kind === 'image');
    if (photos.length > 0) return postPhotos(request, settings, photos, auth, context);
    throw new SocialSendError('TikTok posts need a video or photos');
  },

  async stats(request, context) {
    const auth = authFor(request.secrets);
    // The video's id, mapped to the id the post was saved under.
    const asked = new Map<string, string>();
    for (const post of request.posts) {
      if (/^\d+$/.test(post.remoteId)) {
        asked.set(post.remoteId, post.remoteId);
        continue;
      }
      try {
        const state = await statusOf(context, auth, post.remoteRef || post.remoteId);
        if (state.postIds[0]) asked.set(state.postIds[0], post.remoteId);
      } catch (error) {
        if (!(error instanceof SocialSendError) || error.signIn || stopped(error)) throw error;
        // TikTok no longer knows the publish id: no numbers for that post.
      }
    }
    const ids = Array.from(asked.keys());
    const out: RemotePost[] = [];
    for (let index = 0; index < ids.length; index += 20) {
      const data = await authorized(auth, context, (token) =>
        api<{ videos?: TikTokVideo[] }>(context, token, '/video/query/', { query: { fields: VIDEO_FIELDS }, body: { filters: { video_ids: ids.slice(index, index + 20) } } })
      );
      for (const video of data.videos ?? []) out.push({ ...toRemote(video, request.account.handle), remoteId: asked.get(video.id) ?? video.id });
    }
    return out;
  },

  async recent(request, context) {
    return (await videosSince(request, context)).items.map((video) => toRemote(video, request.account.handle));
  },

  async followers(request, context) {
    const auth = authFor(request.secrets);
    const data = await authorized(auth, context, (token) => api<{ user?: TikTokUser }>(context, token, '/user/info/', { method: 'GET', query: { fields: 'follower_count' } }));
    return typeof data.user?.follower_count === 'number' ? data.user.follower_count : null;
  },

  /**
   * With the publish id a send kept, TikTok's own status says how the post
   * went, inbox and private posts included: done, failed, or still being
   * worked on. Without one, the public video list can only find a video;
   * a video still processing isn't in it yet (checkDelivery knows that).
   */
  async find(request, context) {
    if (request.ref) {
      const state = await statusOf(context, authFor(request.secrets), request.ref);
      if (state.status === 'PUBLISH_COMPLETE' || state.status === 'SEND_TO_USER_INBOX') return toPublished(request.account, request.ref, state.postIds);
      if (state.status === 'FAILED') return null;
      return 'pending';
    }
    // Without words there's nothing to tell the video by: only the person can say.
    if (!request.text.trim()) return 'unknown';
    const listed = await videosSince({ ...request, since: request.after - FIND_SLACK }, context);
    const found = onlyMatch(listed, request.text, request.after, { text: (video) => video.video_description || video.title || '', time: madeAt, id: (video) => idIn(video.id), same: sameText });
    if (!found || found === 'unknown') return found;
    const remote = toRemote(found, request.account.handle);
    return { remoteId: remote.remoteId, url: remote.url };
  },

  async refresh(request, context) {
    const { secrets } = request;
    if (!secrets.refreshToken) return null;
    const expiresAt = Number(secrets.expiresAt) || 0;
    if (expiresAt - Date.now() > 10 * 60_000) return null;
    const fresh = await requestRefresh(secrets, context);
    await context.saveSecrets(fresh.values);
    return { secrets: { ...secrets, ...fresh.values }, expiresAt: fresh.expiresAt };
  },
};
