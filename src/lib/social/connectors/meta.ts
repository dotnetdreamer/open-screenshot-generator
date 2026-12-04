// Graph API helpers that the Facebook, Instagram and Threads connectors
// share: the API version and hosts, Graph's error answers as sentences, lists
// that run over several pages, a file's bytes sent to Meta's upload host,
// waiting for a media container, and renewing a long-lived token.
//
// A failed Graph call answers { error: { message, code, error_subcode,
// error_user_msg, is_transient } }. Code 190 or 102 (or HTTP 401) means the
// token stopped working, so the account needs a new one. The rate limit codes
// and is_transient mean a later try may work. error_user_msg is written for
// people and is shown as Meta wrote it; any other message becomes
// "Instagram said: ...". The upload host answers a failed upload with
// { debug_info: { retriable, type, message } } instead.
//
// v27.0 is the newest Graph API version (released 2026-11-04), checked on
// 2026-11-28 at developers.facebook.com/docs/graph-api/changelog. Threads has
// a version of its own (v1.0), in threads.ts.

import { SocialSendError, allRows, bearer, pause, readJson, readSince, sendRequest, type ConnectorContext, type ListedSince, type SendErrorOptions, type UploadFile } from './types';

export const GRAPH_VERSION = 'v27.0';
export const FACEBOOK_GRAPH = `https://graph.facebook.com/${GRAPH_VERSION}`;
export const INSTAGRAM_GRAPH = `https://graph.instagram.com/${GRAPH_VERSION}`;
/** Meta's host for a file's bytes. A token only ever goes to it and to the Graph hosts. */
export const RUPLOAD = 'https://rupload.facebook.com';

/** How long a container may take to be ready: a video is converted first, pictures and words are quick. */
export const VIDEO_WAIT = 10 * 60_000;
export const QUICK_WAIT = 3 * 60_000;

const DAY = 86_400_000;

export interface GraphProblem {
  message?: string;
  code?: number;
  subcode?: number;
  /** Meta's own sentence for people, when it gives one. */
  userMessage?: string;
  /** Meta says a later try may work. */
  transient?: boolean;
}

/** A Graph error as the person reads it, and whether a later try or a new token would help. */
export interface Verdict {
  message: string;
  retry?: boolean;
  signIn?: boolean;
}

/** A connector's reading of the errors only its network gives. Null hands the error to explainGraph. */
export type Explain = (problem: GraphProblem) => Verdict | null;

/** A SocialSendError that keeps Graph's error code, for a caller that acts on one. */
export class MetaError extends SocialSendError {
  readonly code?: number;
  readonly subcode?: number;

  constructor(message: string, problem: GraphProblem | null, options: SendErrorOptions) {
    super(message, options);
    this.code = problem?.code;
    this.subcode = problem?.subcode;
  }
}

function toNumber(value: unknown): number | undefined {
  const number = typeof value === 'string' && value.trim() ? Number(value) : value;
  return typeof number === 'number' && Number.isFinite(number) ? number : undefined;
}

function words(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value : undefined;
}

/** Graph's error, or the upload host's, from the body of a failed answer. */
export function graphProblem(body: unknown): GraphProblem | null {
  if (!body || typeof body !== 'object') return null;
  const { error, debug_info: debug } = body as { error?: unknown; debug_info?: unknown };
  if (error && typeof error === 'object') {
    const fields = error as Record<string, unknown>;
    return {
      message: words(fields.message),
      code: toNumber(fields.code),
      subcode: toNumber(fields.error_subcode),
      userMessage: words(fields.error_user_msg),
      transient: fields.is_transient === true,
    };
  }
  if (debug && typeof debug === 'object') {
    const fields = debug as Record<string, unknown>;
    return { message: words(fields.message) ?? words(fields.type), transient: fields.retriable === true };
  }
  return null;
}

/** Meta's words as one sentence of ours: no "(#100)" in front, no full stop at the end. */
export function sentence(text: string): string {
  return text.trim().replace(/^\(#\d+\)\s*/, '').replace(/\.$/, '');
}

const SIGN_IN_CODES = new Set([102, 190]);
/** Graph's rate limits: the app's, the person's, the Page's, a custom one, Feed actions, and the Page and Instagram business limits. */
const BUSY_CODES = new Set([4, 17, 32, 341, 613, 80001, 80002]);

/** The sentence for a Graph error any of the three networks can give, or null to keep readJson's own. */
export function explainGraph(network: string, problem: GraphProblem, status: number): Verdict | null {
  const { code, subcode } = problem;
  const said = problem.message ?? '';
  if (status === 401 || (code !== undefined && SIGN_IN_CODES.has(code))) {
    if (subcode === 463 || /expired/i.test(said)) return { message: `The ${network} token has run out. Make a new token and connect the account again`, signIn: true };
    if (subcode === 460) return { message: `The ${network} password changed after the token was made. Make a new token and connect the account again`, signIn: true };
    return { message: `${network} turned the token down. Make a new token and connect the account again`, signIn: true };
  }
  if (code !== undefined && BUSY_CODES.has(code)) return { message: `${network} says the app made too many requests. The app tries again in a few minutes`, retry: true };
  if (code === 10 || (code !== undefined && code >= 200 && code <= 299)) {
    const permission = /\b((?:pages|instagram|threads|publish|read|business)_[a-z_]+)/.exec(said)?.[1];
    return {
      message: permission
        ? `${network} says the token needs the ${permission} permission. Make a new token with that permission and connect the account again`
        : `${network} says the token is missing a permission. Make a new token that can post and connect the account again`,
    };
  }
  if (code === 368) return { message: `${network} has blocked posting from the account for now. Open ${network} to see why` };
  if (code === 506) return { message: `${network} turned the post down because it matches one posted a moment ago` };
  if (problem.transient || code === 1 || code === 2) return { message: `${network} had a problem on its side. The app tries again in a few minutes`, retry: true };
  if (problem.userMessage) return { message: sentence(problem.userMessage) };
  if (said) return { message: `${network} said: ${sentence(said)}` };
  return null;
}

/** readJson, plus Graph's error codes: a turned-down token means connecting again, a rate limit means trying later. */
export async function readGraph<T>(response: Response, network: string, explain?: Explain): Promise<T> {
  const seen: { problem: GraphProblem | null; verdict: Verdict | null } = { problem: null, verdict: null };
  try {
    return await readJson<T>(response, network, (body, status) => {
      seen.problem = graphProblem(body);
      seen.verdict = seen.problem ? (explain?.(seen.problem) ?? explainGraph(network, seen.problem, status)) : null;
      return seen.verdict?.message ?? null;
    });
  } catch (error) {
    if (!(error instanceof SocialSendError) || !seen.verdict) throw error;
    const signIn = error.signIn || seen.verdict.signIn === true;
    throw new MetaError(error.message, seen.problem, { signIn, retry: !signIn && (seen.verdict.retry ?? error.retry) });
  }
}

export interface CallOptions {
  /** The call that makes the post: a lost answer means the post may be up already. */
  unsure?: boolean;
  /** The caller reads the container after a server error (publishOnce), so the error comes back as a try again. */
  containerCheck?: boolean;
  explain?: Explain;
}

export async function graphCall<T>(context: ConnectorContext, network: string, url: string, init: RequestInit = {}, options: CallOptions = {}): Promise<T> {
  const response = await sendRequest(context, network, url, init, { unsureOnTimeout: options.unsure, unsureOnServerError: options.unsure && !options.containerCheck });
  return readGraph<T>(response, network, options.explain);
}

/** A form body of the values that are set. True and false go as words. */
export function form(values: Record<string, string | number | boolean | null | undefined>): URLSearchParams {
  const body = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined || value === null || value === '') continue;
    body.set(key, String(value));
  }
  return body;
}

/**
 * The id in a Graph answer. An answer without one to the call that makes the
 * post is unsure, since Meta may have posted it; to any other call it is
 * tried again later.
 */
export function idFrom(body: unknown, network: string, publishing = false): string {
  const id = body && typeof body === 'object' ? (body as { id?: unknown }).id : undefined;
  if ((typeof id === 'string' && id) || typeof id === 'number') return String(id);
  console.error(`Social: ${network} answered without an id`, body);
  if (publishing) throw new SocialSendError(`${network} didn't confirm the post. Check the ${network} account before sending the post again`, { unsure: true });
  throw new SocialSendError(`${network} gave an answer the app couldn't read. The app tries again in a few minutes`, { retry: true });
}

/** A failure that ends a run of reads: a turned-down token, a busy network, or a send that was stopped. */
export function endsTheRun(error: unknown, context: ConnectorContext): boolean {
  return context.signal?.aborted === true || (error instanceof SocialSendError && (error.signIn || error.retry));
}

export interface GraphList<T> {
  data?: T[];
  paging?: { next?: string; cursors?: { after?: string } };
}

/**
 * Every item of a Graph list, following paging.next for up to 10 pages and
 * stopping after the first page with an item `older` turns away. A next page
 * on another host is not followed, because the token would go with it.
 */
export async function listAll<T>(context: ConnectorContext, network: string, url: string, init: RequestInit, older: (item: T) => boolean, explain?: Explain): Promise<T[]> {
  const items: T[] = [];
  const origin = new URL(url).origin;
  let next: string | undefined = url;
  for (let page = 0; next && page < 10; page += 1) {
    const list: GraphList<T> | null = await graphCall<GraphList<T> | null>(context, network, next, init, { explain });
    let ended = false;
    for (const item of list?.data ?? []) {
      if (older(item)) ended = true;
      else items.push(item);
    }
    const following: unknown = list?.paging?.next;
    next = !ended && typeof following === 'string' && following.startsWith(`${origin}/`) ? following : undefined;
  }
  return items;
}

/**
 * The items of a Graph list made since `since` (by `madeAt`; an item whose
 * time can't be read is kept, as it may be new), following paging.next for
 * up to 10 pages, read the way readSince reads every network's list: each
 * item an object with its id (`id`), older ones too, and one page more read
 * past the first item made before `since`, holding only older ones. `whole`
 * once that holds, or Graph had no next page: a next page left unread (past
 * the tenth, or on another host) leaves the list short.
 */
export async function listSince<T>(context: ConnectorContext, network: string, url: string, init: RequestInit, madeAt: (item: T) => number | null, since: number, id: (item: T) => string, explain?: Explain): Promise<ListedSince<T>> {
  const origin = new URL(url).origin;
  return readSince<T>({
    since,
    madeAt,
    id,
    page: async (next) => {
      const list: GraphList<T> | null = await graphCall<GraphList<T> | null>(context, network, next ?? url, init, { explain });
      // A list as Graph sends one has its items in `data`, [] for none, each one an object: an answer without them (none
      // at all, an empty one) or with anything else in it says nothing of where the list ends.
      const following: unknown = list?.paging?.next;
      if (!Array.isArray(list?.data) || !allRows(list.data) || (following !== undefined && following !== null && typeof following !== 'string')) {
        console.error(`Social: ${network} answered the post list with something that is not a list`, list);
        return null;
      }
      // A next page on another host is never followed: the list is short of it.
      if (typeof following === 'string' && !following.startsWith(`${origin}/`)) return null;
      return { rows: list.data, next: typeof following === 'string' ? following : undefined };
    },
  });
}

export interface GraphPage {
  id: string;
  name?: string;
  username?: string;
  category?: string;
  access_token?: string;
  tasks?: string[];
  picture?: { data?: { url?: string } };
  instagram_business_account?: { id?: string; username?: string; name?: string; profile_picture_url?: string };
}

/**
 * The Pages a User token manages (/me/accounts), each with a Page token of
 * its own, or null when the token is a Page's own: a Page has no accounts
 * edge, and Graph answers error 100 when one is asked for.
 */
export async function listPages(context: ConnectorContext, network: string, token: string, fields: string): Promise<GraphPage[] | null> {
  const query = new URLSearchParams({ fields, limit: '100' });
  try {
    return await listAll<GraphPage>(context, network, `${FACEBOOK_GRAPH}/me/accounts?${query}`, { headers: bearer(token) }, () => false);
  } catch (error) {
    if (error instanceof MetaError && error.code === 100) return null;
    throw error;
  }
}

/** Meta's expires_at, in seconds, as milliseconds. 0 means the token never runs out. */
export function expiryFrom(seconds: unknown): number | undefined {
  return typeof seconds === 'number' && seconds > 0 ? seconds * 1000 : undefined;
}

/**
 * When a Facebook token stops working, from Graph's /debug_token: undefined
 * when it never does or the debugger won't say. Meta lets the developers of
 * an app inspect its tokens, so a User token can inspect the Page tokens it
 * made; a Page token often can't inspect itself.
 */
export async function debugExpiry(context: ConnectorContext, network: string, inputToken: string, inspector: string): Promise<number | undefined> {
  try {
    const body = await graphCall<{ data?: { expires_at?: unknown } } | null>(context, network, `${FACEBOOK_GRAPH}/debug_token?${new URLSearchParams({ input_token: inputToken })}`, { headers: bearer(inspector) });
    return expiryFrom(body?.data?.expires_at);
  } catch {
    return undefined;
  }
}

/** At connect, a turned-down token gets words about the token just pasted, not about connecting again. */
export function connectProblem(error: unknown, network: string): unknown {
  if (error instanceof SocialSendError && error.signIn) return new SocialSendError(`${network} turned the token down. Check the whole token was copied, or make a new token`, { signIn: true });
  return error;
}

/** The upload address Meta gave when it's on the upload host, otherwise the documented one. */
export function uploadUrl(given: unknown, fallback: string): string {
  return typeof given === 'string' && given.startsWith(`${RUPLOAD}/`) ? given : fallback;
}

/**
 * Sends a file's bytes to Meta's upload host in one request, the way the
 * Instagram resumable upload and the Page video story upload document it: the
 * token in an OAuth header, with offset and file_size headers.
 */
export async function uploadBytes(context: ConnectorContext, network: string, url: string, token: string, file: UploadFile, explain?: Explain): Promise<void> {
  const response = await sendRequest(context, network, url, {
    method: 'POST',
    headers: { Authorization: `OAuth ${token}`, offset: '0', file_size: String(file.blob.size), 'Content-Type': 'application/octet-stream' },
    body: file.blob,
  });
  const body = await readGraph<{ success?: boolean } | null>(response, network, explain);
  if (body && body.success === false) {
    console.error(`Social: ${network} did not take the upload`, body);
    throw new SocialSendError(`${network} didn't take the ${file.kind === 'video' ? 'video' : 'picture'}. The app tries again in a few minutes`, { retry: true });
  }
}

/** The waits between looks at a container: short at first, then every 30 seconds. */
const LOOK_WAITS = [1_000, 2_000, 3_000, 5_000, 10_000, 15_000, 30_000];

/**
 * Asks `look` until it says the container is ready, waiting longer between
 * looks each time, for `limitMs` at most. `look` throws when the container
 * failed. Meta suggests a look a minute; looking sooner at first lets a
 * picture post go out within a second or two.
 */
export async function waitForReady(context: ConnectorContext, look: () => Promise<boolean>, limitMs: number, late: () => SocialSendError): Promise<void> {
  const deadline = Date.now() + limitMs;
  for (let index = 0; ; index += 1) {
    if (await look()) return;
    if (Date.now() >= deadline) throw late();
    await pause(LOOK_WAITS[Math.min(index, LOOK_WAITS.length - 1)], context.signal);
  }
}

/**
 * Runs the call that publishes a container. When Meta answers it with a busy
 * or broken error, the container's own status says whether the post went up
 * anyway: up means unsure, since trying again would post it twice; plainly
 * not up means the error stands and the send is tried again later; a status
 * that can't be read means unsure too.
 */
/**
 * What a container's status says after a publish answered with an error:
 * up (true), plainly not up (false: ready and waiting, failed or expired, so
 * a new try can't make a second post), or not known (null: no status, or one
 * Meta added since).
 */
export function publishedState(status: unknown): boolean | null {
  if (status === 'PUBLISHED') return true;
  if (status === 'FINISHED' || status === 'ERROR' || status === 'EXPIRED') return false;
  return null;
}

export async function publishOnce(network: string, publish: () => Promise<unknown>, wentUp: () => Promise<boolean | null>): Promise<string> {
  let answer: unknown;
  try {
    answer = await publish();
  } catch (error) {
    if (error instanceof SocialSendError && error.retry) {
      // Only a container that plainly isn't published lets the error stand as a try again. One that is, or whose
      // status can't be read either, may be a live post: sending again could put it up twice.
      const up = await wentUp().catch(() => null);
      if (up === true) throw new SocialSendError(`${network} answered with an error, but the post may be up. Check the ${network} account before sending the post again`, { unsure: true });
      if (up === null) throw new SocialSendError(`${network} answered with an error and the app couldn't check whether the post went up. Check the ${network} account before sending the post again`, { unsure: true });
    }
    throw error;
  }
  return idFrom(answer, network, true);
}

/** A Graph time such as 2026-11-28T09:30:00+0000, in milliseconds. */
export function graphTime(value: unknown): number | null {
  if (typeof value !== 'string' || !value) return null;
  const parsed = Date.parse(value.replace(/([+-]\d{2})(\d{2})$/, '$1:$2'));
  return Number.isFinite(parsed) ? parsed : null;
}

export interface InsightList {
  data?: Array<{ name?: string; values?: Array<{ value?: unknown }>; total_value?: { value?: unknown } }>;
}

/** One metric from an insights answer: the total where Meta gives one, otherwise the first value. */
export function metricValue(body: InsightList | null | undefined, name: string): number | undefined {
  const entry = body?.data?.find((item) => item.name === name);
  const value = entry?.total_value?.value ?? entry?.values?.[0]?.value;
  return typeof value === 'number' ? value : undefined;
}

/**
 * Wraps a read of one post's insights. A refused read gives no numbers. When
 * the first three are refused and none worked, the token most likely lacks
 * the insights permission, so the rest aren't asked. A turned-down token
 * still throws.
 */
export function untilRefused<T>(read: (id: string) => Promise<T>): (id: string) => Promise<T | undefined> {
  let worked = false;
  let refused = 0;
  return async (id) => {
    if (!worked && refused >= 3) return undefined;
    try {
      const value = await read(id);
      worked = true;
      return value;
    } catch (error) {
      if (error instanceof SocialSendError && error.signIn) throw error;
      refused += 1;
      return undefined;
    }
  };
}

/**
 * Whether a long-lived Instagram or Threads token should be renewed now.
 * Meta renews one that is a day old and hasn't run out, and asking once a
 * week keeps it 53 to 60 days from running out. A token that lasts under a
 * day is a short-lived one, and those can't be renewed.
 */
export function refreshDue(account: { expiresAt?: number; connectedAt: number }, now = Date.now()): boolean {
  if (account.expiresAt) return account.expiresAt - account.connectedAt >= DAY && account.expiresAt - now < 53 * DAY;
  return now - account.connectedAt >= DAY;
}

/**
 * Renews a long-lived Instagram or Threads token and keeps the new one. A
 * token Meta turns down means connecting again; any other failure keeps the
 * old token for another try.
 */
export async function refreshLongLived(context: ConnectorContext, network: string, url: string, grantType: string, token: string | undefined): Promise<{ secrets: Record<string, string>; expiresAt?: number } | null> {
  if (!token) throw new SocialSendError(`${network} needs you to connect the account again`, { signIn: true });
  let body: { access_token?: unknown; expires_in?: unknown } | null;
  try {
    const response = await sendRequest(context, network, `${url}?${new URLSearchParams({ grant_type: grantType, access_token: token })}`, {});
    body = await readGraph<{ access_token?: unknown; expires_in?: unknown } | null>(response, network);
  } catch (error) {
    if (context.signal?.aborted || (error instanceof SocialSendError && error.signIn)) throw error;
    console.error(`Social: ${network} did not renew the token`, error);
    return null;
  }
  const fresh = body && typeof body.access_token === 'string' ? body.access_token : '';
  if (!fresh) return null;
  const secrets = { accessToken: fresh };
  await context.saveSecrets(secrets);
  const lasts = body && typeof body.expires_in === 'number' && body.expires_in > 0 ? body.expires_in * 1000 : 0;
  return lasts ? { secrets, expiresAt: Date.now() + lasts } : { secrets };
}
