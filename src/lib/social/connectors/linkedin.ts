// LinkedIn, through the versioned REST API (api.linkedin.com/rest, one
// LinkedIn-Version on every call) for posts, pictures, videos and comments,
// and OpenID Connect's userinfo for who the member is. Posting needs the
// person's own app at linkedin.com/developers with the Share on LinkedIn and
// Sign In with LinkedIn using OpenID Connect products. Two ways to connect:
//
// - token: an access token made for the person's own account with the
//   developer portal's OAuth token tool, scopes openid, profile and
//   w_member_social. Its real end date isn't known here, so it is taken as 60
//   days from when it was pasted, the life LinkedIn gives every token.
// - oauth: 3-legged OAuth through the browser with the app's Client ID and
//   Client Secret, desktop app only.
//
// Tokens last 60 days. LinkedIn gives refresh tokens only to some partner
// apps; when one comes back it is kept with the Client Secret it needs, and
// refresh() uses it. Otherwise the account has to be connected again before
// the end date, which the app warns about.
//
// Either way, the person picks their profile or their company Pages. A Page
// account posts, uploads and comments as the organization
// (urn:li:organization:<id>): every Page the member may post for (an approved
// Administrator or Content administrator, from organizationAcls) becomes an
// account. That needs the scopes w_organization_social, r_organization_social
// (to read the Page's own feed for Analytics) and rw_organization_admin, which
// come with LinkedIn's Community Management API product: LinkedIn reviews each
// app for it and gives it to registered organizations only (learn.microsoft.com,
// Community Management overview and app review, read 2026-11-29). Not tried
// against a live Page.
//
// details: auth ('token' or 'oauth'), person (urn:li:person:<sub>), clientId
// for oauth, and organization (urn:li:organization:<id>) for a Page.
// secrets: accessToken, and with a refresh token also refreshToken,
// refreshExpiresAt (milliseconds, as text) and clientSecret.
//
// A post's commentary is LinkedIn's "little" text: ( ) [ ] { } < > @ | ~ _ *
// \ and a # that doesn't start a hashtag need a backslash in front, or
// LinkedIn cuts the post short or turns it down. Comments are plain text.
//
// Checked against learn.microsoft.com/linkedin (Marketing, November 2026,
// version 202611) on 2026-11-28. There are no recent() and followers():
// reading a member's posts needs r_member_social, which LinkedIn keeps for
// apps it approves, and none of the three scopes reads follower counts. Not
// confirmed there:
// - stats() reads socialMetadata, which LinkedIn lists under
//   r_member_social_feed (approved apps only). With the three scopes LinkedIn
//   is expected to refuse, and the error says why.
// - Commenting: the Comments API page lists w_member_social_feed, while the
//   Posts API page says w_member_social covers comments.
// - The Videos API doesn't say a post has to wait for the video; the wait
//   here needs a token that may read videos (w_member_social can't read
//   pictures). When LinkedIn refuses the read, the post goes out at once.
// - LinkedIn's OAuth guide asks for https return addresses; whether it takes
//   the http://127.0.0.1 one the desktop app listens on.

import type { LinkedInSettings } from '../types';
import { SOCIAL_REDIRECT_URI, formBody, randomState, signInInBrowser } from './oauth';
import { signedInOnSite } from './site';
import {
  SocialSendError,
  pause,
  readJson,
  sendRequest,
  type ConnectedAccount,
  type Connector,
  type ConnectorContext,
  type RemotePost,
  type UploadFile,
} from './types';

const NAME = 'LinkedIn';
const API = 'https://api.linkedin.com';
/** The Marketing API version every /rest call names (YYYYMM). LinkedIn supports each one for at least a year. */
export const LINKEDIN_VERSION = '202611';
const AUTHORIZE_URL = 'https://www.linkedin.com/oauth/v2/authorization';
const TOKEN_URL = 'https://www.linkedin.com/oauth/v2/accessToken';
export const LINKEDIN_SCOPES = ['openid', 'profile', 'w_member_social'];
/**
 * For company Pages: posting as the organization, and listing the Pages the
 * member manages and their names. These come with LinkedIn's Community
 * Management API product, which LinkedIn reviews and gives only to
 * registered organizations.
 */
export const LINKEDIN_PAGE_SCOPES = ['openid', 'profile', 'w_organization_social', 'r_organization_social', 'rw_organization_admin'];
/** The Page roles that may post for it, as the role table and the Posts API page spell them. */
const POSTING_ROLES = new Set(['ADMINISTRATOR', 'CONTENT_ADMINISTRATOR', 'CONTENT_ADMIN']);
const DAY = 86_400_000;
/** How long LinkedIn's access tokens last. */
const TOKEN_LIFE = 60 * DAY;
/** refresh() leaves a token with more than this left alone. */
const REFRESH_WITHIN = 14 * DAY;

/**
 * A post's words as LinkedIn's "little" text. Reserved characters get a
 * backslash so they show as typed. A # stays bare only where it starts a
 * hashtag (at the start or after a space, before a letter or digit), which
 * LinkedIn then links.
 */
export function escapeLittleText(text: string): string {
  return text.replace(/[\\|{}@[\]()<>*_~#]/g, (char: string, offset: number) => {
    if (char === '#' && (offset === 0 || /\s/.test(text[offset - 1])) && /^[\p{L}\p{N}]/u.test(text.slice(offset + 1, offset + 3))) return char;
    return `\\${char}`;
  });
}

function restHeaders(token: string, json = false): Record<string, string> {
  const headers: Record<string, string> = { Authorization: `Bearer ${token}`, 'LinkedIn-Version': LINKEDIN_VERSION, 'X-Restli-Protocol-Version': '2.0.0' };
  if (json) headers['Content-Type'] = 'application/json';
  return headers;
}

type Action = 'post' | 'comment' | 'read';

function describeFor(action: Action) {
  return (body: unknown, status: number): string | null => {
    if (status === 401 || status === 429 || status >= 500) return null;
    const { message, code } = (body && typeof body === 'object' ? body : {}) as { message?: string; code?: string };
    const said = message ?? '';
    if (/duplicate/i.test(said)) return "LinkedIn turned this down because it's the same as a recent post. Change a few words";
    if (code === 'FIELD_LENGTH_TOO_LONG' || /too long/i.test(said)) return action === 'comment' ? 'The comment is too long for LinkedIn' : 'The post is too long for LinkedIn';
    if (status === 403) {
      if (action === 'comment') return "LinkedIn didn't let the app comment on the post. Check the products your LinkedIn app has in the developer portal";
      if (action === 'read') return 'LinkedIn shares likes and comment counts only with apps it has approved to read posts';
      return "LinkedIn didn't let the app post. Add Share on LinkedIn to your LinkedIn app, then connect the account again";
    }
    return said ? `LinkedIn said: ${said}` : null;
  };
}

function sessionOf(account: { remoteId?: string; details: Record<string, string> }, secrets: Record<string, string>): { token: string; author: string } {
  const token = secrets.accessToken;
  // A company Page posts, uploads and comments as the organization; a profile as the member.
  const author = account.details.organization || account.details.person || (account.remoteId ? `urn:li:person:${account.remoteId}` : '');
  if (!token || !author) throw new SocialSendError('LinkedIn needs you to connect the account again', { signIn: true });
  return { token, author };
}

async function rest<T>(context: ConnectorContext, token: string, path: string, options: { json?: unknown; action?: Action } = {}): Promise<T> {
  const init: RequestInit = options.json === undefined ? { headers: restHeaders(token) } : { method: 'POST', headers: restHeaders(token, true), body: JSON.stringify(options.json) };
  const response = await sendRequest(context, NAME, `${API}${path}`, init);
  return readJson<T>(response, NAME, describeFor(options.action ?? 'post'));
}

function postUrl(urn: string): string {
  return `https://www.linkedin.com/feed/update/${urn}/`;
}

// Media

async function uploadPicture(context: ConnectorContext, token: string, author: string, file: UploadFile): Promise<string> {
  const started = await rest<{ value?: { uploadUrl?: string; image?: string } } | null>(context, token, '/rest/images?action=initializeUpload', {
    json: { initializeUploadRequest: { owner: author } },
  });
  const uploadUrl = started?.value?.uploadUrl;
  const image = started?.value?.image;
  if (!uploadUrl || !image) throw new SocialSendError("LinkedIn didn't give the picture a place to go. The app tries again in a few minutes", { retry: true });
  // A picture's upload carries the token; a video's doesn't.
  const response = await sendRequest(context, NAME, uploadUrl, { method: 'PUT', headers: { Authorization: `Bearer ${token}`, 'Content-Type': file.type || 'application/octet-stream' }, body: file.blob });
  if (!response.ok) await readJson(response, NAME, describeFor('post'));
  return image;
}

interface VideoStart {
  value?: {
    video?: string;
    uploadToken?: string;
    uploadInstructions?: Array<{ uploadUrl: string; firstByte: number; lastByte: number }>;
  };
}

/** Waits for LinkedIn to finish the video, as far as the token is allowed to look. */
async function waitForVideo(context: ConnectorContext, token: string, video: string): Promise<void> {
  const deadline = Date.now() + 10 * 60_000;
  for (;;) {
    const response = await sendRequest(context, NAME, `${API}/rest/videos/${encodeURIComponent(video)}`, { headers: restHeaders(token) });
    // A token that may only write can't read the video, and the post goes out without waiting.
    if (response.status === 403) return;
    const state = await readJson<{ status?: string; processingFailureReason?: string } | null>(response, NAME, describeFor('post'));
    if (!state?.status || state.status === 'AVAILABLE') return;
    if (state.status === 'PROCESSING_FAILED') {
      console.error('Social: LinkedIn could not process the video', state.processingFailureReason);
      throw new SocialSendError("LinkedIn couldn't use the video");
    }
    if (Date.now() > deadline) throw new SocialSendError('LinkedIn took too long with the video. The app tries again in a few minutes', { retry: true });
    await pause(5000, context.signal);
  }
}

/** A video in the pieces LinkedIn asks for, each put to its own address, then finalized with the ETag each piece came back with. */
async function uploadVideo(context: ConnectorContext, token: string, author: string, file: UploadFile): Promise<string> {
  const started = await rest<VideoStart | null>(context, token, '/rest/videos?action=initializeUpload', {
    json: { initializeUploadRequest: { owner: author, fileSizeBytes: file.blob.size, uploadCaptions: false, uploadThumbnail: false } },
  });
  const video = started?.value?.video;
  const parts = started?.value?.uploadInstructions ?? [];
  if (!video || parts.length === 0) throw new SocialSendError("LinkedIn didn't give the video a place to go. The app tries again in a few minutes", { retry: true });
  const etags: string[] = [];
  for (const [index, part] of parts.entries()) {
    const response = await sendRequest(context, NAME, part.uploadUrl, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: file.blob.slice(part.firstByte, part.lastByte + 1),
    });
    if (!response.ok) await readJson(response, NAME, describeFor('post'));
    const etag = response.headers.get('etag');
    if (!etag) throw new SocialSendError("LinkedIn didn't confirm a piece of the video. The app tries again in a few minutes", { retry: true });
    etags.push(etag.replace(/^"|"$/g, ''));
    context.progress?.(((index + 1) / parts.length) * 0.9);
  }
  await rest(context, token, '/rest/videos?action=finalizeUpload', {
    json: { finalizeUploadRequest: { video, uploadToken: started?.value?.uploadToken ?? '', uploadedPartIds: etags } },
  });
  await waitForVideo(context, token, video);
  return video;
}

/** One video, one picture, or 2 to 20 pictures as a multiImage post. */
async function contentFor(context: ConnectorContext, token: string, author: string, media: UploadFile[]): Promise<Record<string, unknown> | undefined> {
  const video = media.find((file) => file.kind === 'video');
  if (video) return { media: { id: await uploadVideo(context, token, author, video) } };
  const images: Array<{ id: string; altText?: string }> = [];
  for (const file of media.filter((entry) => entry.kind === 'image').slice(0, 20)) {
    const id = await uploadPicture(context, token, author, file);
    const alt = file.alt?.trim();
    images.push(alt ? { id, altText: alt } : { id });
  }
  if (images.length === 0) return undefined;
  return images.length === 1 ? { media: images[0] } : { multiImage: { images } };
}

// Signing in

interface Tokens {
  access_token: string;
  expires_in?: number;
  refresh_token?: string;
  refresh_token_expires_in?: number;
}

function describeToken(body: unknown, status: number): string | null {
  if (status === 429 || status >= 500) return null;
  const { error, error_description: about = '' } = (body && typeof body === 'object' ? body : {}) as { error?: string; error_description?: string };
  if (error === 'invalid_client' || /client/i.test(about)) return 'LinkedIn turned the Client ID or Client Secret down. Check both and try again';
  if (error === 'invalid_redirect_uri' || /redirect/i.test(about)) {
    return `LinkedIn didn't accept the sign-in. Check that ${SOCIAL_REDIRECT_URI} is listed under Authorized redirect URLs in your LinkedIn app, then try again`;
  }
  return error ? "LinkedIn didn't accept the sign-in. Try again" : null;
}

async function tokenRequest(context: ConnectorContext, values: Record<string, string>): Promise<Tokens> {
  const response = await sendRequest(context, NAME, TOKEN_URL, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: formBody(values) });
  const tokens = await readJson<Partial<Tokens> | null>(response, NAME, describeToken);
  if (!tokens?.access_token) throw new SocialSendError("LinkedIn didn't send a sign-in back. Try again");
  return tokens as Tokens;
}

function tokenSecrets(tokens: Tokens, clientSecret: string): Record<string, string> {
  const values: Record<string, string> = { accessToken: tokens.access_token };
  if (tokens.refresh_token) {
    values.refreshToken = tokens.refresh_token;
    values.clientSecret = clientSecret;
    if (tokens.refresh_token_expires_in) values.refreshExpiresAt = String(Date.now() + tokens.refresh_token_expires_in * 1000);
  }
  return values;
}

function endOf(tokens: Tokens): number {
  return Date.now() + (tokens.expires_in ? tokens.expires_in * 1000 : TOKEN_LIFE);
}

interface Member {
  sub?: string;
  name?: string;
  given_name?: string;
  family_name?: string;
  picture?: string;
}

function describeMember(pasted: boolean) {
  return (body: unknown, status: number): string | null => {
    if (status === 401) return pasted ? 'LinkedIn turned that token down. Make a new one and paste it here' : null;
    if (status === 403) {
      return pasted
        ? "LinkedIn says the token can't read your profile. Make it with the openid and profile scopes"
        : "LinkedIn says the app can't read your profile. Add Sign In with LinkedIn using OpenID Connect to your LinkedIn app";
    }
    return describeFor('read')(body, status);
  };
}

async function readMember(context: ConnectorContext, token: string, pasted: boolean): Promise<Member & { sub: string }> {
  const response = await sendRequest(context, NAME, `${API}/v2/userinfo`, { headers: { Authorization: `Bearer ${token}` } });
  const member = await readJson<Member | null>(response, NAME, describeMember(pasted));
  if (!member?.sub) throw new SocialSendError("LinkedIn didn't say whose sign-in this is. Make the token with the openid and profile scopes");
  return member as Member & { sub: string };
}

function connected(member: Member & { sub: string }, details: Record<string, string>, secrets: Record<string, string>, expiresAt: number): ConnectedAccount {
  const name = member.name?.trim() || [member.given_name, member.family_name].filter(Boolean).join(' ') || 'LinkedIn member';
  return {
    remoteId: member.sub,
    // A member has no handle these scopes can read, so the name stands in.
    handle: name,
    name,
    avatar: member.picture || undefined,
    details: { ...details, person: `urn:li:person:${member.sub}` },
    secrets,
    expiresAt,
  };
}

function query(values: Record<string, string>): string {
  return Object.entries(values)
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`)
    .join('&');
}

/** What to connect: the member's own profile, or every company Page they may post for. */
export type LinkedInTarget = 'profile' | 'page';

interface OrganizationAcl {
  role?: string;
  state?: string;
  /** The finder's own sample calls it organization; the docs' other samples organizationTarget. */
  organization?: string;
  organizationTarget?: string;
}

interface Organization {
  localizedName?: string;
  vanityName?: string;
}

const PAGES_REFUSED =
  "LinkedIn didn't let the app list your Pages. Your LinkedIn app needs the Community Management API, and the sign-in the w_organization_social, r_organization_social and rw_organization_admin scopes";

/** A Page's name: the admin lookup first, the public one if that is refused, its number if neither answers. */
async function pageName(context: ConnectorContext, token: string, id: string): Promise<Organization> {
  try {
    return (await rest<Organization | null>(context, token, `/rest/organizations/${id}`, { action: 'read' })) ?? {};
  } catch (error) {
    if (error instanceof SocialSendError && (error.signIn || error.message === 'Stopped')) throw error;
  }
  try {
    const found = await rest<{ results?: Record<string, Organization> } | null>(context, token, `/rest/organizationsLookup?ids=List(${id})`, { action: 'read' });
    return found?.results?.[id] ?? {};
  } catch (error) {
    if (error instanceof SocialSendError && (error.signIn || error.message === 'Stopped')) throw error;
    return {};
  }
}

/**
 * Every company Page the member may post for (an approved Administrator or
 * Content administrator), one account each, posting as the organization.
 */
async function readPages(context: ConnectorContext, token: string, member: Member & { sub: string }, details: Record<string, string>, secrets: Record<string, string>, expiresAt: number): Promise<ConnectedAccount[]> {
  let acls: { elements?: OrganizationAcl[] } | null;
  try {
    acls = await rest<{ elements?: OrganizationAcl[] } | null>(context, token, '/rest/organizationAcls?q=roleAssignee&state=APPROVED&count=100', { action: 'read' });
  } catch (error) {
    if (error instanceof SocialSendError && !error.signIn && !error.retry && error.message !== 'Stopped') throw new SocialSendError(PAGES_REFUSED);
    throw error;
  }
  const ids = new Set<string>();
  for (const acl of acls?.elements ?? []) {
    if (acl.state && acl.state !== 'APPROVED') continue;
    if (!POSTING_ROLES.has(acl.role ?? '')) continue;
    const urn = acl.organization ?? acl.organizationTarget ?? '';
    const id = /^urn:li:organization:(\d+)$/.exec(urn)?.[1];
    if (id) ids.add(id);
  }
  if (ids.size === 0) throw new SocialSendError("LinkedIn says you don't manage a Page you can post for. You need to be its admin or content admin");
  const pages: ConnectedAccount[] = [];
  for (const id of ids) {
    const page = await pageName(context, token, id);
    const name = page.localizedName?.trim() || `LinkedIn Page ${id}`;
    pages.push({
      remoteId: id,
      handle: page.vanityName?.trim() || name,
      name,
      details: { ...details, person: `urn:li:person:${member.sub}`, organization: `urn:li:organization:${id}` },
      secrets,
      expiresAt,
    });
  }
  return pages;
}

/** Connects with an access token from the developer portal's token tool, and reads whose it is (and, for Pages, which Pages). */
export async function connectLinkedInWithToken(input: { token: string; target?: LinkedInTarget }, context: ConnectorContext): Promise<ConnectedAccount | ConnectedAccount[]> {
  const token = input.token.trim().replace(/^Bearer\s+/i, '');
  if (!token) throw new SocialSendError('Paste the access token you made in the LinkedIn developer portal');
  const member = await readMember(context, token, true);
  if (input.target === 'page') return readPages(context, token, member, { auth: 'token' }, { accessToken: token }, Date.now() + TOKEN_LIFE);
  return connected(member, { auth: 'token' }, { accessToken: token }, Date.now() + TOKEN_LIFE);
}

/** Signs in through the browser with the person's own LinkedIn app, desktop app only. */
export async function connectLinkedInWithOAuth(input: { clientId: string; clientSecret: string; target?: LinkedInTarget }, context: ConnectorContext): Promise<ConnectedAccount | ConnectedAccount[]> {
  const clientId = input.clientId.trim();
  const clientSecret = input.clientSecret.trim();
  if (!clientId || !clientSecret) throw new SocialSendError('Paste the Client ID and Client Secret from your LinkedIn app');
  const scopes = input.target === 'page' ? LINKEDIN_PAGE_SCOPES : LINKEDIN_SCOPES;
  const state = randomState();
  const { code, redirectUri } = await signInInBrowser(
    (redirect) => `${AUTHORIZE_URL}?${query({ response_type: 'code', client_id: clientId, redirect_uri: redirect, state, scope: scopes.join(' ') })}`,
    { expectedState: state, signal: context.signal }
  );
  const tokens = await tokenRequest(context, { grant_type: 'authorization_code', code, redirect_uri: redirectUri, client_id: clientId, client_secret: clientSecret });
  const member = await readMember(context, tokens.access_token, false);
  if (input.target === 'page') return readPages(context, tokens.access_token, member, { auth: 'oauth', clientId }, tokenSecrets(tokens, clientSecret), endOf(tokens));
  return connected(member, { auth: 'oauth', clientId }, tokenSecrets(tokens, clientSecret), endOf(tokens));
}

interface SocialMetadata {
  reactionSummaries?: Record<string, { count?: number } | undefined>;
  commentSummary?: { count?: number };
}

interface PostsPage {
  elements?: Array<{ id?: string; commentary?: string; createdAt?: number; publishedAt?: number; lifecycleState?: string }>;
  /** LinkedIn's own word on whether there is more: a page can come back short and still have a next one. */
  paging?: { start?: number; count?: number; links?: Array<{ rel?: string; href?: string }> };
}

/** Posts read from a Page's feed: up to four pages of 50, newest first. */
const FEED_PAGE = 50;
const FEED_PAGES = 4;

/** Reactions of every kind count as likes. One post LinkedIn won't give numbers for gets none; a lost sign-in ends the read. */
async function numbersOf(context: ConnectorContext, token: string, urn: string): Promise<{ likes: number; comments: number } | null> {
  try {
    const numbers = await rest<SocialMetadata | null>(context, token, `/rest/socialMetadata/${encodeURIComponent(urn)}`, { action: 'read' });
    const likes = Object.values(numbers?.reactionSummaries ?? {}).reduce((sum, entry) => sum + (entry?.count ?? 0), 0);
    return { likes, comments: numbers?.commentSummary?.count ?? 0 };
  } catch (error) {
    if (error instanceof SocialSendError && (error.signIn || error.message === 'Stopped')) throw error;
    console.error('Social: LinkedIn gave no numbers for a post', urn, error);
    return null;
  }
}

/** The window's code for a member signed in on linkedin.com (../web/linkedin.ts), loaded the first time one posts. */
const web = () => import('../web/linkedin');

export const linkedin: Connector = {
  network: 'linkedin',

  async publish(request, context) {
    if (signedInOnSite(request.account)) return (await web()).publishInWindow(request, context);
    const { token, author } = sessionOf(request.account, request.secrets);
    const settings = request.settings as Partial<LinkedInSettings> | undefined;
    const content = await contentFor(context, token, author, request.media);
    const body = {
      author,
      commentary: escapeLittleText(request.text),
      visibility: settings?.visibility === 'CONNECTIONS' ? 'CONNECTIONS' : 'PUBLIC',
      distribution: { feedDistribution: 'MAIN_FEED', targetEntities: [], thirdPartyDistributionChannels: [] },
      ...(content ? { content } : {}),
      lifecycleState: 'PUBLISHED',
      isReshareDisabledByAuthor: false,
    };
    const response = await sendRequest(context, NAME, `${API}/rest/posts`, { method: 'POST', headers: restHeaders(token, true), body: JSON.stringify(body) }, { unsureOnTimeout: true });
    await readJson(response, NAME, describeFor('post'));
    const urn = response.headers.get('x-restli-id');
    if (!urn) throw new SocialSendError("LinkedIn took the post but didn't say where it is. Look on LinkedIn before sending it again", { unsure: true });
    return { remoteId: urn, remoteRef: urn, url: postUrl(urn) };
  },

  /** Every follow-up is a comment on the post itself, words only. */
  async reply(request, context) {
    if (signedInOnSite(request.account)) return (await web()).commentInWindow(request, request.root, context);
    const { token, author } = sessionOf(request.account, request.secrets);
    const post = request.root.remoteRef || request.root.remoteId;
    const text = request.text.trim();
    if (!text) throw new SocialSendError('A LinkedIn comment needs some words');
    const response = await sendRequest(
      context,
      NAME,
      `${API}/rest/socialActions/${encodeURIComponent(post)}/comments`,
      { method: 'POST', headers: restHeaders(token, true), body: JSON.stringify({ actor: author, object: post, message: { text } }) },
      { unsureOnTimeout: true }
    );
    const created = await readJson<{ id?: string; commentUrn?: string } | null>(response, NAME, describeFor('comment'));
    const id = created?.id || response.headers.get('x-restli-id') || '';
    const commentUrn = created?.commentUrn || (id ? `urn:li:comment:(${post},${id})` : '');
    if (!commentUrn) throw new SocialSendError("LinkedIn took the comment but didn't say where it is. Look on LinkedIn before sending it again", { unsure: true });
    return { remoteId: commentUrn, url: postUrl(post) };
  },

  /**
   * A company Page's own feed, posts made anywhere, with reactions and
   * comments. A profile's feed needs r_member_social, which LinkedIn gives to
   * approved partners only, so a profile has none: Analytics reads the posts
   * sent from here instead (stats).
   */
  async recent(request, context) {
    if (signedInOnSite(request.account)) return (await web()).recentInWindow(request.account, request.secrets, request.since, context);
    const organization = request.account.details.organization;
    if (!organization) return [];
    const { token } = sessionOf(request.account, request.secrets);
    const out: RemotePost[] = [];
    for (let page = 0; page < FEED_PAGES; page += 1) {
      const query = new URLSearchParams({ q: 'author', author: organization, count: String(FEED_PAGE), start: String(page * FEED_PAGE), sortBy: 'CREATED' });
      const body = await rest<PostsPage | null>(context, token, `/rest/posts?${query}`, { action: 'read' });
      const posts = body?.elements ?? [];
      let older = false;
      for (const post of posts) {
        const postedAt = post.publishedAt || post.createdAt || 0;
        if (postedAt < request.since) {
          older = true;
          continue;
        }
        if (!post.id || (post.lifecycleState && post.lifecycleState !== 'PUBLISHED')) continue;
        const numbers = await numbersOf(context, token, post.id);
        out.push({ remoteId: post.id, url: postUrl(post.id), text: post.commentary ?? '', postedAt, likes: numbers?.likes, comments: numbers?.comments });
      }
      // A short page isn't the end: LinkedIn leaves out posts it won't show and still links the next page.
      if (older || posts.length === 0 || !body?.paging?.links?.some((link) => link.rel === 'next')) break;
    }
    return out;
  },

  /** Reactions of every kind count as likes. LinkedIn gives member posts no views. */
  async stats(request, context) {
    if (signedInOnSite(request.account)) return (await web()).statsInWindow(request.account, request.secrets, request.posts, context);
    const { token } = sessionOf(request.account, request.secrets);
    const out: RemotePost[] = [];
    for (const post of request.posts) {
      const urn = post.remoteRef || post.remoteId;
      if (!/^urn:li:(share|ugcPost):/.test(urn)) continue;
      const numbers = await numbersOf(context, token, urn);
      if (!numbers) continue;
      // socialMetadata has only the numbers: Analytics fills in the words and the time from what was sent.
      out.push({ remoteId: post.remoteId, url: post.url ?? postUrl(urn), text: '', postedAt: 0, likes: numbers.likes, comments: numbers.comments });
    }
    return out;
  },

  /** Check again: a member signed in on linkedin.com is looked for on their recent activity. The API has no search for it. */
  async find(request, context) {
    if (signedInOnSite(request.account)) return (await web()).findInWindow(request.account, request.secrets, request.text, request.after, context);
    return 'unknown';
  },

  async refresh(request, context) {
    const { account, secrets } = request;
    // A sign-in on linkedin.com lasts as long as LinkedIn keeps it; there's nothing to refresh.
    if (signedInOnSite(account)) return null;
    const clientId = account.details.clientId;
    if (!secrets.refreshToken || !clientId || !secrets.clientSecret) return null;
    if (account.expiresAt && account.expiresAt - Date.now() > REFRESH_WITHIN) return null;
    // A refresh token keeps the end date it started with, so near that date a refresh no longer moves the account's.
    const refreshEnds = Number(secrets.refreshExpiresAt) || 0;
    if (refreshEnds && account.expiresAt && refreshEnds <= account.expiresAt + DAY) return null;
    let tokens: Tokens;
    try {
      tokens = await tokenRequest(context, { grant_type: 'refresh_token', refresh_token: secrets.refreshToken, client_id: clientId, client_secret: secrets.clientSecret });
    } catch (error) {
      if (error instanceof SocialSendError && !error.retry && error.message !== 'Stopped') throw new SocialSendError('LinkedIn needs you to connect the account again', { signIn: true });
      throw error;
    }
    return { secrets: { ...secrets, ...tokenSecrets(tokens, secrets.clientSecret) }, expiresAt: endOf(tokens) };
  },
};
