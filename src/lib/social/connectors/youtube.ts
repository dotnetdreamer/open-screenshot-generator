// YouTube, through the YouTube Data API v3 with the person's own Google Cloud
// project. Desktop app only: Google's sign-in comes back to a loopback
// address, and the upload's Location header has to be readable.
//
// Connecting: the person makes an OAuth client of the "Desktop app" type in
// their Google Cloud project, turns on the YouTube Data API v3 there and
// pastes the client ID and secret. Google sends the code back to
// SOCIAL_REDIRECT_URI (a desktop client takes any loopback port), PKCE guards
// the exchange, and access_type=offline with prompt=consent gets a refresh
// token every time.
//
// What an account keeps:
//   details  channelId, uploads (the channel's uploads playlist)
//   secrets  clientId, clientSecret, accessToken, refreshToken, expiresAt
//            (when the access token runs out, in milliseconds)
//
// A video goes up as a resumable upload. A POST with the title, description,
// tags and privacy opens a session; the bytes follow in PUTs of 8 MiB (a
// multiple of the 256 KiB Google asks for), each answered 308 with the bytes
// YouTube has so far, until the last one answers with the video. When an
// answer is lost or YouTube has a hiccup, the connector asks how far the
// upload got and goes on from there, so a lost last answer can still end
// with the video.
//
// Worth knowing:
// - A project whose consent screen is still in "Testing" gets refresh tokens
//   that stop working after 7 days. Publishing the consent screen lifts that.
// - YouTube's revision history says that since 2 November 2026 videos
//   uploaded from unverified API projects are no longer kept private until
//   the project passes YouTube's audit. The connector still reads the privacy
//   YouTube answers with, and says so when a public or unlisted video came
//   back private.
// - videos.insert has a quota bucket of its own; the method's page lists 100
//   calls a day.
// - A square or vertical video up to 3 minutes is a Short, linked as
//   youtube.com/shorts/<id>.
//
// Checked on 2026-11-28 against developers.google.com: youtube/v3/docs
// (videos.insert, videos, channels), youtube/v3/guides/using_resumable_upload_protocol,
// youtube/v3/revision_history and identity/protocols/oauth2/native-app. Not
// confirmed there: that a desktop client takes the /callback path on the
// loopback address (Google's examples have no path), and what the insert
// answer looks like for a video YouTube keeps private, so that check reads
// status.privacyStatus.

import type { SocialAccount, YouTubeSettings } from '../types';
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
  readSince,
  sendRequest,
  timeIn,
  type ConnectedAccount,
  type Connector,
  type ConnectorContext,
  type ListedSince,
  type Published,
  type RemotePost,
  type UploadFile,
} from './types';

const NAME = 'YouTube';
const AUTHORIZE_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const API = 'https://www.googleapis.com/youtube/v3';
const UPLOAD_URL = 'https://www.googleapis.com/upload/youtube/v3/videos';
const UPLOAD_SCOPE = 'https://www.googleapis.com/auth/youtube.upload';
const READ_SCOPE = 'https://www.googleapis.com/auth/youtube.readonly';
/** Bytes per PUT: 32 times the 256 KiB that every chunk but the last has to be a multiple of. */
export const YOUTUBE_CHUNK_BYTES = 32 * 256 * 1024;
const SHORT_MAX_MS = 3 * 60_000;
const FORM = { 'Content-Type': 'application/x-www-form-urlencoded' };
const SIGN_IN_AGAIN = 'YouTube needs you to connect the account again';
const UNCONFIRMED = "YouTube didn't confirm the upload. Look on the channel before sending the video again";
const KEPT_PRIVATE = 'YouTube kept the video private. Make the video public in YouTube Studio, then check again';

interface GoogleError {
  error?: string | { code?: number; message?: string; errors?: Array<{ reason?: string; message?: string }> };
  error_description?: string;
}

function describe(body: unknown, status: number): string | null {
  if (!body || typeof body !== 'object') return null;
  const { error, error_description: details } = body as GoogleError;
  if (typeof error === 'string') {
    if (error === 'invalid_client' || error === 'unauthorized_client') return 'Google turned the client ID or client secret down. Check both and try again';
    if (error === 'redirect_uri_mismatch') return 'Google turned the sign-in address down. Make the OAuth client a Desktop app';
    if (error === 'invalid_grant') return 'Google turned the sign-in down. Connect YouTube again';
    return details ? `Google said: ${details}` : null;
  }
  const reason = error?.errors?.[0]?.reason ?? '';
  const message = error?.message ?? '';
  if (reason === 'quotaExceeded' || reason === 'dailyLimitExceeded') return "Your Google Cloud project has used up today's YouTube quota. Try again tomorrow";
  if (reason === 'uploadLimitExceeded') return 'YouTube says the channel has uploaded as many videos as it can for now. Try again tomorrow';
  if (reason === 'youtubeSignupRequired') return 'This Google account has no YouTube channel yet. Make one on YouTube, then connect again';
  if (reason === 'accessNotConfigured' || /has not been used in project|is disabled/i.test(message)) return 'Turn on the YouTube Data API v3 in your Google Cloud project, then try again';
  if (reason === 'insufficientPermissions' || /insufficient.*scope/i.test(message)) return "Google didn't give permission for that. Connect YouTube again and tick every box on Google's page";
  if (reason === 'invalidTitle') return 'YouTube turned the title down. Keep the title to 100 characters, without < or >';
  if (reason === 'invalidDescription') return 'YouTube turned the description down. Keep the description to 5,000 bytes, without < or >';
  if (reason === 'invalidTags') return 'YouTube turned the tags down. Keep the tags to 500 characters together';
  if (reason === 'forbiddenPrivacySetting') return "YouTube didn't take that privacy setting for this channel";
  if (reason === 'rateLimitExceeded' || reason === 'userRateLimitExceeded') return 'YouTube says too many requests went out at once. Try again in a few minutes';
  if (status === 401 || status === 429 || status >= 500) return null;
  return message ? `YouTube said: ${message}` : null;
}

function stopped(error: unknown): boolean {
  return error instanceof SocialSendError && error.message === 'Stopped';
}

async function call<T>(context: ConnectorContext, url: string, init: RequestInit = {}): Promise<T> {
  const response = await sendRequest(context, NAME, url, init);
  return readJson<T>(response, NAME, describe);
}

interface TokenAnswer {
  access_token?: string;
  expires_in?: number;
  refresh_token?: string;
  refresh_token_expires_in?: number;
  scope?: string;
}

function tokenValues(answer: TokenAnswer): Record<string, string> {
  if (!answer?.access_token) throw new SocialSendError("Google didn't finish the sign-in. Try again");
  const values: Record<string, string> = { accessToken: answer.access_token, expiresAt: String(Date.now() + (answer.expires_in ?? 3600) * 1000) };
  if (answer.refresh_token) values.refreshToken = answer.refresh_token;
  return values;
}

function signInEnds(answer: TokenAnswer): number | undefined {
  return answer.refresh_token_expires_in ? Date.now() + answer.refresh_token_expires_in * 1000 : undefined;
}

/** New tokens from the refresh token. Google turning it down means signing in again. */
async function requestRefresh(secrets: Record<string, string>, context: ConnectorContext): Promise<{ values: Record<string, string>; expiresAt?: number }> {
  if (!secrets.refreshToken) throw new SocialSendError(SIGN_IN_AGAIN, { signIn: true });
  try {
    const answer = await call<TokenAnswer>(context, TOKEN_URL, {
      method: 'POST',
      headers: FORM,
      body: formBody({ client_id: secrets.clientId, client_secret: secrets.clientSecret, grant_type: 'refresh_token', refresh_token: secrets.refreshToken }),
    });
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

/** Runs a call with the access token, and once more with a new one when YouTube turns the saved one down. */
async function authorized<T>(auth: Auth, context: ConnectorContext, run: (token: string) => Promise<T>): Promise<T> {
  const token = await accessToken(auth, context);
  try {
    return await run(token);
  } catch (error) {
    if (error instanceof SocialSendError && error.signIn && (await renew(auth, context))) return run(auth.secrets.accessToken);
    throw error;
  }
}

function get<T>(context: ConnectorContext, auth: Auth, url: string): Promise<T> {
  return authorized(auth, context, (token) => call<T>(context, url, { headers: bearer(token) }));
}

type Thumbnails = Record<string, { url?: string } | undefined>;

interface Channel {
  id: string;
  snippet?: { title?: string; customUrl?: string; thumbnails?: Thumbnails };
  statistics?: { subscriberCount?: string; hiddenSubscriberCount?: boolean };
  contentDetails?: { relatedPlaylists?: { uploads?: string } };
}

interface Video {
  id?: string;
  snippet?: { title?: string; description?: string; publishedAt?: string; thumbnails?: Thumbnails };
  status?: { uploadStatus?: string; privacyStatus?: string; rejectionReason?: string; failureReason?: string };
  statistics?: { viewCount?: string; likeCount?: string; commentCount?: string };
}

interface PlaylistItem {
  snippet?: { publishedAt?: string; description?: string; resourceId?: { videoId?: string } };
  contentDetails?: { videoId?: string; videoPublishedAt?: string };
}

interface PlaylistPage {
  items?: PlaylistItem[];
  nextPageToken?: string;
}

/** When a video went into the channel's uploads, else when it was published, or null for neither. */
function uploadedAt(item: PlaylistItem): number | null {
  return timeIn(item.snippet?.publishedAt) ?? timeIn(item.contentDetails?.videoPublishedAt);
}

/** The id of the video an upload is, '' for none. */
function videoOf(item: PlaylistItem): string {
  return idIn(item.snippet?.resourceId?.videoId ?? item.contentDetails?.videoId);
}

/**
 * The channel's uploads made since `since`, newest first, ten pages at most,
 * with any whose time can't be read (it may be new), each with its video's
 * id, read the way readSince reads every network's list: `whole` once a page
 * past the first upload made before held only older ones, or YouTube had no
 * more.
 */
async function uploadsSince(account: SocialAccount, auth: Auth, context: ConnectorContext, since: number): Promise<ListedSince<PlaylistItem>> {
  const uploads = await uploadsOf(account, auth, context);
  return readSince<PlaylistItem>({
    since,
    madeAt: uploadedAt,
    id: videoOf,
    page: async (pageToken) => {
      const query = new URLSearchParams({ part: 'snippet,contentDetails', playlistId: uploads, maxResults: '50' });
      if (pageToken) query.set('pageToken', pageToken);
      const body = await get<PlaylistPage | null>(context, auth, `${API}/playlistItems?${query}`);
      // A list as YouTube sends one has its uploads in `items`, [] for none, each one an object, and a token for the
      // next page while there is one: an answer without them, or with anything else in it, says nothing of where the
      // list ends.
      if (!Array.isArray(body?.items) || !allRows(body.items) || (body.nextPageToken !== undefined && body.nextPageToken !== null && typeof body.nextPageToken !== 'string')) {
        console.error('Social: YouTube answered the upload list with something that is not a list', body);
        return null;
      }
      return { rows: body.items, next: body.nextPageToken || undefined };
    },
  });
}

function thumbOf(thumbnails: Thumbnails | undefined): string | undefined {
  return thumbnails?.medium?.url ?? thumbnails?.high?.url ?? thumbnails?.default?.url;
}

function count(value: string | undefined): number | undefined {
  return value === undefined ? undefined : Number(value) || 0;
}

/** Signs in through the browser with the person's own Google Cloud desktop client, and reads the channel. */
export async function connectYouTubeWithOAuth(input: { clientId: string; clientSecret: string }, context: ConnectorContext): Promise<ConnectedAccount> {
  const clientId = input.clientId.trim();
  const clientSecret = input.clientSecret.trim();
  if (!clientId) throw new SocialSendError('Paste the client ID from your Google Cloud project');
  if (!clientSecret) throw new SocialSendError('Paste the client secret from your Google Cloud project');
  const state = randomState();
  const pkce = await pkcePair();
  const { code, redirectUri } = await signInInBrowser(
    (redirectUri) =>
      `${AUTHORIZE_URL}?${new URLSearchParams({
        client_id: clientId,
        redirect_uri: redirectUri,
        response_type: 'code',
        scope: `${UPLOAD_SCOPE} ${READ_SCOPE}`,
        access_type: 'offline',
        prompt: 'consent',
        state,
        code_challenge: pkce.challenge,
        code_challenge_method: 'S256',
      })}`,
    { expectedState: state, signal: context.signal, path: '' }
  );
  const answer = await call<TokenAnswer>(context, TOKEN_URL, {
    method: 'POST',
    headers: FORM,
    body: formBody({ client_id: clientId, client_secret: clientSecret, code, code_verifier: pkce.verifier, grant_type: 'authorization_code', redirect_uri: redirectUri }),
  });
  const secrets: Record<string, string> = { clientId, clientSecret, ...tokenValues(answer) };
  // Google lets people untick scopes; both are needed.
  const granted = (answer.scope ?? `${UPLOAD_SCOPE} ${READ_SCOPE}`).split(' ');
  if (!granted.includes(UPLOAD_SCOPE) || !granted.includes(READ_SCOPE)) {
    throw new SocialSendError("Google didn't give permission to upload videos and read the channel. Connect YouTube again and tick every box on Google's page");
  }
  const list = await call<{ items?: Channel[] }>(context, `${API}/channels?${new URLSearchParams({ part: 'snippet,statistics,contentDetails', mine: 'true' })}`, { headers: bearer(secrets.accessToken) });
  const channel = list.items?.[0];
  if (!channel) throw new SocialSendError('This Google account has no YouTube channel yet. Make one on YouTube, then connect again');
  const details: Record<string, string> = { channelId: channel.id };
  const uploads = channel.contentDetails?.relatedPlaylists?.uploads;
  if (uploads) details.uploads = uploads;
  return {
    remoteId: channel.id,
    handle: (channel.snippet?.customUrl ?? '').replace(/^@/, '') || channel.id,
    name: channel.snippet?.title?.trim() || 'YouTube channel',
    avatar: channel.snippet?.thumbnails?.high?.url ?? thumbOf(channel.snippet?.thumbnails),
    details,
    secrets,
    expiresAt: signInEnds(answer),
  };
}

/** Opens a resumable upload with the video's details, and returns the address the bytes go to. */
async function startUpload(context: ConnectorContext, token: string, file: UploadFile, metadata: unknown): Promise<string> {
  const response = await sendRequest(context, NAME, `${UPLOAD_URL}?${new URLSearchParams({ uploadType: 'resumable', part: 'snippet,status' })}`, {
    method: 'POST',
    headers: {
      ...bearer(token),
      'Content-Type': 'application/json; charset=UTF-8',
      'X-Upload-Content-Length': String(file.blob.size),
      'X-Upload-Content-Type': file.type || 'video/*',
    },
    body: JSON.stringify(metadata),
  });
  if (!response.ok) await readJson(response, NAME, describe);
  const location = response.headers.get('Location');
  if (!location) {
    console.error('Social: YouTube opened an upload without a Location header', response.status);
    throw new SocialSendError("YouTube didn't say where to send the video. The app tries again in a few minutes", { retry: true });
  }
  return location;
}

type UploadState = { next: number } | { video: Video } | { gone: true };

/** The first byte YouTube doesn't have yet, from a 308's Range header such as "bytes=0-524287". */
function nextByte(range: string | null): number {
  const match = /bytes=\d+-(\d+)/.exec(range ?? '');
  return match ? Number(match[1]) + 1 : 0;
}

async function uploadState(response: Response): Promise<UploadState> {
  if (response.status === 308) return { next: nextByte(response.headers.get('Range')) };
  if (response.status === 404) {
    console.error('Social: YouTube no longer knows the upload session');
    return { gone: true };
  }
  return { video: await readJson<Video>(response, NAME, describe) };
}

/** Asks how much of the file YouTube has, the way Google's guide resumes an upload. */
async function askHowFar(context: ConnectorContext, auth: Auth, session: string, total: number): Promise<UploadState> {
  const response = await sendRequest(context, NAME, session, { method: 'PUT', headers: { ...bearer(auth.secrets.accessToken), 'Content-Range': `bytes */${total}` } });
  return uploadState(response);
}

/** A failed last chunk may still have made the video, so the send is unsure rather than tried again on its own. */
function lastWord(error: unknown, last: boolean): unknown {
  if (last && error instanceof SocialSendError && (error.retry || error.unsure)) return new SocialSendError(UNCONFIRMED, { unsure: true });
  return error;
}

/** Sends the file from wherever YouTube says it got to, and hands back the video YouTube made. */
async function sendBytes(context: ConnectorContext, auth: Auth, session: string, file: UploadFile): Promise<Video> {
  const total = file.blob.size;
  const type = file.type || 'video/*';
  let offset = 0;
  let setbacks = 0;
  let stalls = 0;
  for (;;) {
    const end = Math.min(total, offset + YOUTUBE_CHUNK_BYTES);
    const last = end === total;
    const headers: Record<string, string> = { ...bearer(auth.secrets.accessToken), 'Content-Type': type };
    // A file that fits one PUT goes without a range, unless it is being resumed.
    if (offset > 0 || !last) headers['Content-Range'] = `bytes ${offset}-${end - 1}/${total}`;
    let state: UploadState;
    try {
      const response = await sendRequest(context, NAME, session, { method: 'PUT', headers, body: file.blob.slice(offset, end) }, { unsureOnTimeout: last });
      state = await uploadState(response);
    } catch (error) {
      if (!(error instanceof SocialSendError) || stopped(error) || !(error.retry || error.unsure || error.signIn) || setbacks >= 3) throw lastWord(error, last);
      setbacks += 1;
      if (error.signIn && !(await renew(auth, context))) throw error;
      await pause(1000 * 2 ** setbacks, context.signal);
      try {
        state = await askHowFar(context, auth, session, total);
      } catch (again) {
        if (stopped(again)) throw again;
        throw lastWord(error, last);
      }
      // A session YouTube no longer knows after the last bytes failed may be gone because the video was made.
      if ('gone' in state && last) throw new SocialSendError(UNCONFIRMED, { unsure: true });
    }
    if ('gone' in state) throw new SocialSendError('YouTube lost the upload partway. The app tries again in a few minutes', { retry: true });
    if ('video' in state) {
      context.progress?.(1);
      return state.video;
    }
    stalls = state.next > offset ? 0 : stalls + 1;
    if (stalls > 3) throw new SocialSendError('YouTube stopped taking the upload. The app tries again in a few minutes', { retry: true });
    offset = Math.min(state.next, total);
    context.progress?.(offset / total);
  }
}

function rejectionWords(reason: string | undefined): string {
  switch (reason) {
    case 'duplicate':
      return 'YouTube turned the video down as a copy of one already on the channel';
    case 'claim':
    case 'copyright':
      return 'YouTube turned the video down over a copyright claim';
    case 'length':
      return 'YouTube turned the video down for its length. Verify the channel to post videos over 15 minutes';
    case 'legal':
    case 'trademark':
      return 'YouTube turned the video down for legal reasons';
    case 'uploaderAccountClosed':
    case 'uploaderAccountSuspended':
      return 'YouTube says the channel is closed or suspended';
    default:
      return 'YouTube turned the video down under its rules';
  }
}

function videoUrl(id: string, file: UploadFile): string {
  const short = file.width > 0 && file.height >= file.width && file.duration !== undefined && file.duration <= SHORT_MAX_MS;
  return short ? `https://www.youtube.com/shorts/${id}` : `https://youtu.be/${id}`;
}

/** Who can see a video, as YouTube names it. */
const PRIVACIES = new Set(['public', 'unlisted', 'private']);

/**
 * What a video's status says of a send that asked for `privacy`: posted (as
 * YouTube took it, still processing or not, seen by exactly whom the send
 * asked for), turned down under its rules, not made (its processing failed,
 * or it was deleted), seen by others than the send asked for (`other`:
 * YouTube kept it private, or showed it more widely), or can't tell
 * (`unread`: no status, or no privacy YouTube names). The send and Check
 * again go by the same reading.
 */
function verdictOf(video: Video, privacy: string): 'posted' | 'rejected' | 'failed' | 'aborted' | 'other' | 'unread' {
  const status = video.status;
  if (!status || typeof status !== 'object') return 'unread';
  if (status.uploadStatus === 'rejected') return 'rejected';
  if (status.uploadStatus === 'failed') return status.failureReason === 'uploadAborted' ? 'aborted' : 'failed';
  if (status.uploadStatus === 'deleted') return 'failed';
  if (!PRIVACIES.has(status.privacyStatus ?? '')) return 'unread';
  return status.privacyStatus === privacy ? 'posted' : 'other';
}

/** What the send says when YouTube shows the video to others than the post asked for (verdictOf's `other`). */
function otherPrivacy(shown: string, asked: string): string {
  if (shown === 'private') return asked === 'public' ? KEPT_PRIVATE : `YouTube kept the video private. Make the video ${asked} in YouTube Studio, then check again`;
  return `YouTube shows the video as ${shown}, not ${asked} as the post asked. Change it in YouTube Studio, then check again`;
}

function toPublished(video: Video, file: UploadFile, privacy: string): Published {
  if (!video?.id) throw new SocialSendError("YouTube took the video but didn't say where it is. Look on the channel before sending the video again", { unsure: true });
  const status = video.status ?? {};
  switch (verdictOf(video, privacy)) {
    case 'rejected':
      console.error('Social: YouTube rejected the video', status);
      throw new SocialSendError(rejectionWords(status.rejectionReason));
    case 'aborted':
      console.error('Social: YouTube could not process the video', status);
      throw new SocialSendError('The upload to YouTube stopped partway. The app tries again in a few minutes', { retry: true });
    case 'failed':
      console.error('Social: YouTube could not process the video', status);
      throw new SocialSendError("YouTube couldn't read the video file");
    case 'other':
      console.error('Social: YouTube shows the video to others than the post asked for', video.id, status.privacyStatus, privacy);
      // With its id, Check again asks about this very video.
      throw new SocialSendError(otherPrivacy(status.privacyStatus ?? '', privacy), { unsure: true, ref: video.id });
    case 'unread':
      console.error("Social: YouTube's answer to the upload says nothing of the video's state", video.id, video.status);
      throw new SocialSendError("YouTube made the video but didn't say who can see it. Look at it in YouTube Studio, then check again", { unsure: true, ref: video.id });
    default:
      return { remoteId: video.id, url: videoUrl(video.id, file) };
  }
}

/** The status of each of these videos, as their owner sees it (a private one too). */
async function statusesOf(context: ConnectorContext, auth: Auth, ids: string[]): Promise<Map<string, Video>> {
  const query = new URLSearchParams({ part: 'status', id: ids.join(',') });
  const body = await get<{ items?: Video[] } | null>(context, auth, `${API}/videos?${query}`);
  // A video missing from the answer (or an answer that lists none) says nothing of it: the caller can't tell.
  return new Map((Array.isArray(body?.items) ? body.items : []).flatMap((video): Array<[string, Video]> => (video?.id ? [[video.id, video]] : [])));
}

function toRemote(video: Video & { id: string }, url?: string): RemotePost {
  return {
    remoteId: video.id,
    url: url ?? `https://youtu.be/${video.id}`,
    text: video.snippet?.title ?? '',
    postedAt: Date.parse(video.snippet?.publishedAt ?? '') || Date.now(),
    thumb: thumbOf(video.snippet?.thumbnails),
    views: count(video.statistics?.viewCount),
    likes: count(video.statistics?.likeCount),
    comments: count(video.statistics?.commentCount),
  };
}

async function videosById(context: ConnectorContext, auth: Auth, ids: string[]): Promise<Array<Video & { id: string }>> {
  const out: Array<Video & { id: string }> = [];
  for (let index = 0; index < ids.length; index += 50) {
    const query = new URLSearchParams({ part: 'snippet,statistics', id: ids.slice(index, index + 50).join(',') });
    const body = await get<{ items?: Video[] }>(context, auth, `${API}/videos?${query}`);
    for (const video of body.items ?? []) if (video.id) out.push(video as Video & { id: string });
  }
  return out;
}

async function uploadsOf(account: SocialAccount, auth: Auth, context: ConnectorContext): Promise<string> {
  if (account.details.uploads) return account.details.uploads;
  const body = await get<{ items?: Channel[] }>(context, auth, `${API}/channels?${new URLSearchParams({ part: 'contentDetails', mine: 'true' })}`);
  const uploads = body.items?.[0]?.contentDetails?.relatedPlaylists?.uploads;
  if (!uploads) throw new SocialSendError("YouTube didn't say where the channel's videos are");
  return uploads;
}

export const youtube: Connector = {
  network: 'youtube',

  async publish(request, context) {
    const settings = request.settings as YouTubeSettings;
    const video = request.media.find((file) => file.kind === 'video');
    if (!video) throw new SocialSendError('YouTube posts need a video');
    const title = (settings.title ?? '').trim();
    if (!title) throw new SocialSendError('Add a title for YouTube');
    const privacy = settings.privacy || 'public';
    const tags = (settings.tags ?? []).map((tag) => tag.trim()).filter(Boolean);
    const metadata = {
      snippet: { title, description: request.text, ...(tags.length > 0 ? { tags } : {}), categoryId: '22' },
      status: { privacyStatus: privacy, selfDeclaredMadeForKids: Boolean(settings.madeForKids) },
    };
    const auth = authFor(request.secrets);
    const session = await authorized(auth, context, (token) => startUpload(context, token, video, metadata));
    const uploaded = await sendBytes(context, auth, session, video);
    return toPublished(uploaded, video, privacy);
  },

  async stats(request, context) {
    const auth = authFor(request.secrets);
    const urls = new Map(request.posts.map((post): [string, string | undefined] => [post.remoteId, post.url]));
    const ids = request.posts.map((post) => post.remoteId).filter((id) => /^[\w-]{11}$/.test(id));
    const videos = await videosById(context, auth, ids);
    return videos.map((video) => toRemote(video, urls.get(video.id)));
  },

  async recent(request, context) {
    const auth = authFor(request.secrets);
    const uploads = await uploadsOf(request.account, auth, context);
    const ids: string[] = [];
    let pageToken: string | undefined;
    for (let page = 0; page < 10; page += 1) {
      const query = new URLSearchParams({ part: 'contentDetails', playlistId: uploads, maxResults: '50' });
      if (pageToken) query.set('pageToken', pageToken);
      const body = await get<PlaylistPage>(context, auth, `${API}/playlistItems?${query}`);
      let older = false;
      for (const item of body.items ?? []) {
        const at = Date.parse(item.contentDetails?.videoPublishedAt ?? item.snippet?.publishedAt ?? '');
        if (at && at < request.since) {
          older = true;
          continue;
        }
        const id = item.contentDetails?.videoId;
        if (id) ids.push(id);
      }
      if (older || !body.nextPageToken) break;
      pageToken = body.nextPageToken;
    }
    const videos = await videosById(context, auth, ids);
    return videos.map((video) => toRemote(video));
  },

  async followers(request, context) {
    const auth = authFor(request.secrets);
    const body = await get<{ items?: Channel[] }>(context, auth, `${API}/channels?${new URLSearchParams({ part: 'statistics', mine: 'true' })}`);
    const subscribers = body.items?.[0]?.statistics?.subscriberCount;
    return subscribers === undefined ? null : Number(subscribers) || 0;
  },

  async find(request, context) {
    // Who the send asked to see the video can't be told (an older send, its post since changed: sender.ts): then no
    // video, found or not, says whether it went out as the send meant it.
    if (!request.privacy) return 'unknown';
    const auth = authFor(request.secrets);
    // The video the send made: by the id YouTube gave it (kept with a video it held back), else by its description.
    let id = /^[\w-]{11}$/.test(request.ref ?? '') ? request.ref! : '';
    if (!id) {
      // Without a description there's nothing to tell the video by: only the person can say.
      if (!request.text.trim()) return 'unknown';
      const listed = await uploadsSince(request.account, auth, context, request.after - FIND_SLACK);
      const found = onlyMatch(listed, request.text, request.after, { text: (item) => item.snippet?.description ?? '', time: uploadedAt, id: videoOf });
      if (!found || found === 'unknown') return found;
      id = videoOf(found);
      if (!id) return 'unknown';
    }
    // Posted only as the send itself would have counted it: a video seen by others than the post asked for (kept
    // private, or shown more widely), or with no status to read, stays "can't tell", as the send left it; one turned
    // down or not made isn't there. A video its owner can't see by its id says nothing: the sign-in may be another
    // channel's.
    const video = (await statusesOf(context, auth, [id])).get(id);
    if (!video) return 'unknown';
    switch (verdictOf(video, request.privacy)) {
      case 'posted':
        return { remoteId: id, url: `https://youtu.be/${id}` };
      case 'other':
      case 'unread':
        return 'unknown';
      default:
        return null;
    }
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
