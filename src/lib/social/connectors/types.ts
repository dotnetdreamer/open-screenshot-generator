// What every network's connector does, so the sender, the connect forms and
// Analytics treat them all alike. One file per network sits beside this one.
//
// A connector never touches the database. It gets the account, its secrets
// and a fetch that works where it runs (the desktop app's has no CORS), does
// the network's calls, and hands back what the network said. Errors are
// thrown as SocialSendError with a sentence a person can act on; the network's
// own words go to the console.

import type { NetworkId, NetworkSettingsMap, PostKind, SocialAccount } from '../types';

export interface UploadFile {
  blob: Blob;
  type: string;
  name: string;
  kind: 'image' | 'video';
  width: number;
  height: number;
  /** Milliseconds, videos only. */
  duration?: number;
  alt?: string;
  /** A video's cover, in milliseconds into it. */
  coverAt?: number;
  /** A public https address of the same bytes, for the networks that only fetch files (Instagram, Threads). */
  url?: string;
}

export interface ConnectorContext {
  fetch: typeof fetch;
  signal?: AbortSignal;
  /** Keeps tokens a connector refreshed on the way, so the next send uses them. */
  saveSecrets(values: Record<string, string>): Promise<void>;
  /** For big uploads: how far along, from 0 to 1. */
  progress?(share: number): void;
  /**
   * Called just before a request that may make the post goes out (sendRequest
   * with unsureOnTimeout), or a site's Post is pressed. From then on the post
   * may exist, so the sender treats an error it can't explain as "unsure",
   * never as a try again. Waited for before the request or the press: the
   * sender writes down when it was, so a send the app closes in the middle of
   * still knows.
   */
  createSending?(): void | Promise<void>;
}

export interface Published {
  remoteId: string;
  /** A second id some networks need later: Bluesky's cid, a LinkedIn share's URN. */
  remoteRef?: string;
  url?: string;
}

export interface AccountRequest {
  account: SocialAccount;
  secrets: Record<string, string>;
}

export interface PublishRequest<N extends NetworkId = NetworkId> extends AccountRequest {
  kind: PostKind;
  text: string;
  media: UploadFile[];
  settings: NetworkSettingsMap[N];
}

export interface ReplyRequest extends AccountRequest {
  /** The post or follow-up this one goes under. */
  parent: Published;
  /** The first post of the thread. */
  root: Published;
  text: string;
  media: UploadFile[];
}

export interface RemotePost {
  remoteId: string;
  url?: string;
  text: string;
  postedAt: number;
  thumb?: string;
  views?: number;
  likes?: number;
  comments?: number;
  reposts?: number;
}

/** An account as a network reported it after connecting. */
export interface ConnectedAccount {
  remoteId: string;
  handle: string;
  name: string;
  avatar?: string;
  details: Record<string, string>;
  secrets: Record<string, string>;
  expiresAt?: number;
  premium?: boolean;
}

export interface Board {
  id: string;
  name: string;
}

export interface Connector {
  network: NetworkId;
  publish(request: PublishRequest, context: ConnectorContext): Promise<Published>;
  /** A follow-up: a reply on X and Bluesky, a comment on LinkedIn. */
  reply?(request: ReplyRequest, context: ConnectorContext): Promise<Published>;
  repost?(request: AccountRequest & { target: Published }, context: ConnectorContext): Promise<void>;
  /** The numbers of posts sent from here. */
  stats?(request: AccountRequest & { posts: Published[] }, context: ConnectorContext): Promise<RemotePost[]>;
  /** The account's own recent posts, made here or in the network's app, with their numbers. */
  recent?(request: AccountRequest & { since: number }, context: ConnectorContext): Promise<RemotePost[]>;
  followers?(request: AccountRequest, context: ConnectorContext): Promise<number | null>;
  /**
   * Looks for a post the network may already have, for "Check again" after an
   * unclear send. `ref` is the network's own id for a post it was still making
   * (SocialSendError.ref), when it gave one. 'pending' means the network is
   * still working on it, so nobody can say yet; 'unknown' that the search
   * can't tell this post from another, so only the person can. null is a real
   * "not there", which offers another send: never answer it on a guess.
   * `title` is the title the send gave the post, where it has one (a Pin's),
   * and `privacy` who it asked to let see it, where a network can hold a
   * post back from that (YouTube's public, unlisted or private).
   */
  find?(request: AccountRequest & { text: string; after: number; ref?: string; title?: string; privacy?: string }, context: ConnectorContext): Promise<Published | null | 'pending' | 'unknown'>;
  /** Pinterest's boards. */
  boards?(request: AccountRequest, context: ConnectorContext): Promise<Board[]>;
  /** Fresh tokens before they run out, or null when nothing needed doing. */
  refresh?(request: AccountRequest, context: ConnectorContext): Promise<{ secrets: Record<string, string>; expiresAt?: number } | null>;
}

export interface SendErrorOptions {
  /** Trying again later may work: the network was down, busy or slow. */
  retry?: boolean;
  /** The post may have gone out anyway (the answer never came back). */
  unsure?: boolean;
  /** The saved sign-in no longer works. */
  signIn?: boolean;
  /** With unsure: the network's own id for the post it may still be making (TikTok's publish id), for Check again. */
  ref?: string;
}

export class SocialSendError extends Error {
  readonly retry: boolean;
  readonly unsure: boolean;
  readonly signIn: boolean;
  readonly ref?: string;

  constructor(message: string, options: SendErrorOptions = {}) {
    super(message);
    this.name = 'SocialSendError';
    this.retry = options.retry ?? false;
    this.unsure = options.unsure ?? false;
    this.signIn = options.signIn ?? false;
    this.ref = options.ref;
  }
}

/**
 * Reads a network's answer, and turns a failed one into a SocialSendError
 * that says whether to try again: 429 and 5xx yes, 401 means signing in
 * again, anything else is the post itself and trying again won't help.
 */
export async function readJson<T>(response: Response, network: string, describe?: (body: unknown, status: number) => string | null): Promise<T> {
  const text = await response.text().catch(() => '');
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  if (response.ok) return body as T;
  console.error(`Social: ${network} answered ${response.status}`, body);
  const told = describe?.(body, response.status) ?? null;
  if (response.status === 401) throw new SocialSendError(told ?? `${network} turned the sign-in down. Connect the account again`, { signIn: true });
  if (response.status === 429) throw new SocialSendError(told ?? `${network} says too many posts went out at once. The app tries again in a few minutes`, { retry: true });
  if (response.status >= 500) throw new SocialSendError(told ?? `${network} had a problem on its side. The app tries again in a few minutes`, { retry: true });
  throw new SocialSendError(told ?? `${network} turned the post down (error ${response.status})`);
}

/** A call with no answer after this long is taken as lost, so one stuck connection can't hold up every post after it. */
const ANSWER_WAIT = 2 * 60_000;
/** A big body gets longer: a slow line sends about 50 kB a second. */
const SLOW_LINE_BYTES_PER_SECOND = 50_000;

function bodyBytes(body: BodyInit | null | undefined): number {
  if (!body) return 0;
  if (typeof body === 'string') return body.length;
  if (typeof Blob !== 'undefined' && body instanceof Blob) return body.size;
  if (body instanceof ArrayBuffer) return body.byteLength;
  if (ArrayBuffer.isView(body)) return body.byteLength;
  if (typeof URLSearchParams !== 'undefined' && body instanceof URLSearchParams) return body.toString().length;
  if (typeof FormData !== 'undefined' && body instanceof FormData) {
    let total = 0;
    body.forEach((value) => {
      total += typeof value === 'string' ? value.length : value.size;
    });
    return total;
  }
  return 0;
}

/** Statuses that never carry a body; a Response made with one throws. */
const NO_BODY = new Set([101, 103, 204, 205, 304]);

/** How long a call waits for its whole answer, body included. */
export function answerWait(init: Pick<RequestInit, 'body'>): number {
  return ANSWER_WAIT + Math.ceil((bodyBytes(init.body) / SLOW_LINE_BYTES_PER_SECOND) * 1000);
}

/**
 * One network call. With `unsureOnTimeout` (the call that creates the post,
 * reply or comment), a call that never answered, or answered with a server
 * error, may have made the post anyway: a gateway can fail after the network
 * saved it. That is "unsure", which the person checks, never a try again
 * that could post twice. `unsureOnServerError: false` hands a server error
 * back as an answer, for a caller that can look on the network itself
 * whether the post went up (Instagram and Threads read their container).
 * The whole answer, body included, is read before this returns: one still
 * not in after answerWait() counts as no answer, and one cut off partway as
 * an answer that never came (unsure for the call that makes the post).
 */
export async function sendRequest(
  context: ConnectorContext,
  network: string,
  url: string,
  init: RequestInit,
  { unsureOnTimeout = false, unsureOnServerError = unsureOnTimeout }: { unsureOnTimeout?: boolean; unsureOnServerError?: boolean } = {}
): Promise<Response> {
  if (context.signal?.aborted) throw new SocialSendError('Stopped');
  // From here the post may be made, whatever happens next: written down before the call goes, and the time
  // limit starts once it is. A sender that writes nothing down goes on at once.
  if (unsureOnTimeout) {
    const writing = context.createSending?.();
    if (writing) await writing;
  }
  if (context.signal?.aborted) throw new SocialSendError('Stopped');
  const controller = new AbortController();
  // Stop still reaches the call, and the body read after it.
  context.signal?.addEventListener('abort', () => controller.abort(), { once: true });
  const wait = answerWait(init);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let timedOut = false;
  // A race, not the signal alone: not every fetch gives up when it's aborted.
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
      reject(new Error(`No answer in ${Math.round(wait / 1000)} seconds`));
    }, wait);
  });
  let stage: 'answer' | 'body' = 'answer';
  let response: Response;
  try {
    // A call that loses the race to the time limit may still fail later; nothing should hear about that.
    const fetching = context.fetch(url, { ...init, signal: controller.signal });
    fetching.catch(() => {});
    const answer = await Promise.race([fetching, late]);
    // The body is read inside the same time limit: a stalled or cut-off answer can't hold the sender's lock.
    stage = 'body';
    const reading = NO_BODY.has(answer.status) ? Promise.resolve(null) : answer.arrayBuffer();
    reading.catch(() => {});
    const body = await Promise.race([reading, late]);
    response = new Response(body, { status: answer.status, statusText: answer.statusText, headers: answer.headers });
  } catch (error) {
    console.error(`Social: ${network} could not be reached`, error);
    if (context.signal?.aborted) throw new SocialSendError('Stopped');
    const cutOff = stage === 'body' && !timedOut;
    if (unsureOnTimeout) {
      throw new SocialSendError(timedOut ? `${network} didn't answer in time while posting` : cutOff ? `${network}'s answer was cut off while posting` : `${network} didn't answer while posting`, { unsure: true });
    }
    throw new SocialSendError(
      timedOut
        ? `${network} didn't answer in time. The app tries again in a few minutes`
        : cutOff
          ? `${network}'s answer was cut off. The app tries again in a few minutes`
          : `${network} couldn't be reached. Check the internet connection. The app tries again in a few minutes`,
      { retry: true }
    );
  } finally {
    clearTimeout(timer);
  }
  if (unsureOnServerError && response.status >= 500) {
    console.error(`Social: ${network} answered ${response.status} while posting`, await response.clone().text().catch(() => ''));
    throw new SocialSendError(`${network} had a problem on its side while posting`, { unsure: true });
  }
  return response;
}

export function bearer(token: string): Record<string, string> {
  return { Authorization: `Bearer ${token}` };
}

/** Waits, unless the send is stopped first. */
export function pause(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        reject(new SocialSendError('Stopped'));
      },
      { once: true }
    );
  });
}

export async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  const chunk = 0x8000;
  for (let index = 0; index < bytes.length; index += chunk) binary += String.fromCharCode(...bytes.subarray(index, index + chunk));
  return btoa(binary);
}

/** How long before the press Check again over a network's API looks from, for the network's clock against this computer's. */
export const FIND_SLACK = 60_000;

/** A list of the account's posts a network gave, newest first, and whether it holds all of them made since it was asked from. */
export interface ListedSince<T> {
  items: T[];
  /** It reached a post made before then, or the network had no more to give. */
  whole: boolean;
}

/**
 * Check again over a network's own API: which of the account's posts the
 * network listed (newest first, from FIND_SLACK before `after` on) is the one
 * the send made. The one post with the words (`same`, trimmed text by
 * default) made since then, and only when the list holds all the account
 * made since (`whole`). 'unknown' when there are no words to look for, when
 * two posts would do, when a post the network gave no time for has the words
 * (it may be the new one), when the list may be missing some, or when any
 * post on it comes without its id (`id`, '' for none): an answer the app
 * can't place every post of says nothing, and a post found must have the
 * address the app keeps. Then neither "found" nor "not there" holds. null,
 * "not there", only for a whole list with none.
 */
export function onlyMatch<T>(
  listed: ListedSince<T>,
  wanted: string,
  after: number,
  read: { text: (item: T) => string; time: (item: T) => number | null; id: (item: T) => string; same?: (shown: string, wanted: string) => boolean }
): T | 'unknown' | null {
  if (!wanted.trim()) return 'unknown';
  if (listed.items.some((item) => !read.id(item))) return 'unknown';
  const same = read.same ?? ((shown: string, words: string) => shown.trim() === words.trim());
  const matches = listed.items.filter((item) => {
    const time = read.time(item);
    return (time === null || time >= after - FIND_SLACK) && same(read.text(item), wanted);
  });
  if (matches.length > 1 || matches.some((item) => read.time(item) === null) || !listed.whole) return 'unknown';
  return matches[0] ?? null;
}

/** A network's id for a post as it gave it: a string with something in it, else '' (none to keep, or link to). */
export function idIn(value: unknown): string {
  return typeof value === 'string' && value.trim() ? value : '';
}

/** One page of a network's list of posts: its rows as the network sent them, and where the next page is (none: the list ends there). */
export interface ListPage {
  rows: unknown;
  next?: string;
}

/**
 * A network's list of the account's posts, newest first, read page by page
 * (`page`, given where the last one said the next is; null for an answer that
 * isn't a list) back to `since`, for Check again (onlyMatch) and the
 * account's numbers:
 * - every row of every page read must be a post with its id: an object, with
 *   the id the app keeps (`id`). Rows made before `since` count too: a list
 *   with a row that isn't a post says nothing of where it ends.
 * - every page must be one further on: none of its posts read before (a post
 *   twice on one page too), and its next page none already asked for. A
 *   network that gives a page again (the first page's posts and its next
 *   page once more) says nothing of where its list ends, however its rows
 *   are dated.
 * - the list reaches back at a post made before `since` (`madeAt`), and one
 *   page more is read then, when the network has one: it must hold only
 *   posts made before then, and at least one, as a page with none of the
 *   account's posts on it shows nothing of their order (the next one is
 *   read). A post made since (or with no time) past that point means the
 *   network lists in another order than newest first, and the list says
 *   nothing.
 * - with `toEnd`, for a network that doesn't say in what order it lists, only
 *   the list's own end makes it whole.
 * `whole` when all of that holds and the list reached back or ended within
 * `pages`. `items` are the posts made since `since` or with no time, in
 * order; a row `skip` leaves out (a repost, listed by when it was reposted,
 * which may be a post listed already) counts only for its shape and id.
 */
export async function readSince<T>(read: {
  page: (next: string | undefined) => Promise<ListPage | null>;
  since: number;
  madeAt: (row: T) => number | null;
  id: (row: T) => string;
  skip?: (row: T) => boolean;
  toEnd?: boolean;
  pages?: number;
}): Promise<ListedSince<T>> {
  const items: T[] = [];
  /** Every post read so far, by its id, and every next page asked for. */
  const ids = new Set<string>();
  const asked = new Set<string>();
  let next: string | undefined;
  let reached = false;
  for (let page = 0; page < (read.pages ?? 10); page += 1) {
    if (next !== undefined) asked.add(next);
    const got = await read.page(next);
    if (!got || !Array.isArray(got.rows) || !allRows(got.rows)) return { items, whole: false };
    const rows = got.rows as T[];
    if (rows.some((row) => !read.id(row))) return { items, whole: false };
    // A page given again, or one that leads back to a page already asked for, is no page further on.
    if (got.next !== undefined && asked.has(got.next)) return { items, whole: false };
    // The page past the one where the list reached back: only older posts may show on it, and at least one must.
    const past = reached && !read.toEnd;
    let older = 0;
    for (const row of rows) {
      if (read.skip?.(row)) continue;
      const id = read.id(row);
      if (ids.has(id)) return { items, whole: false };
      ids.add(id);
      const made = read.madeAt(row);
      if (made !== null && made < read.since) {
        reached = true;
        older += 1;
        continue;
      }
      if (past) return { items, whole: false };
      items.push(row);
    }
    if (!got.next) return { items, whole: true };
    if (past && older > 0) return { items, whole: true };
    next = got.next;
  }
  return { items, whole: false };
}

/** Whether every item of a list a network gave is an object, as its posts are: anything else says nothing of the list. */
export function allRows(items: unknown[]): boolean {
  return items.every((item) => !!item && typeof item === 'object' && !Array.isArray(item));
}

/** A time a network gave as text (ISO 8601), or null for none it can be read from: never "now" in its place. */
export function timeIn(text: string | null | undefined): number | null {
  const time = Date.parse(text ?? '');
  return Number.isFinite(time) ? time : null;
}
