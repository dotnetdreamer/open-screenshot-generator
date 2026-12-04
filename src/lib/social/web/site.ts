// What every network's flow through its own website shares (x.ts,
// linkedin.ts, facebook.ts and the rest): the account's window, waits that
// end when the work is stopped or the window closes, presses that never land
// on something covering their target, words typed and checked, files put
// into the site's own file box, and signing in, where nothing runs in the
// site's page until its cookies say the person is in.
//
// Each network's flow names its site (SiteFlow) and its own pages; the reader
// (reader.ts) knows which site it is on from the page's address.

import { SocialSendError, type ConnectedAccount, type ConnectorContext, type Published, type UploadFile } from '../connectors/types';
import { possessive } from '../networks';
import type { SocialAccount } from '../types';
import type { Box, BoxTarget, PageState, SignedIn } from './protocol';
import {
  act,
  closeWindow,
  forgetProfile,
  isProfile,
  newProfile,
  openWindow,
  read,
  showWindow,
  signedIn,
  sleep,
  stageFile,
  waitFor,
  windowInfo,
  withProfile,
  WindowClosedError,
  type WebNetwork,
} from './window';

const NO_BREAK = String.fromCharCode(0xa0);
const ZERO_WIDTH = String.fromCharCode(0x200b);
const ELLIPSIS = String.fromCharCode(0x2026);

export type Account = Pick<SocialAccount, 'handle' | 'remoteId' | 'details'>;

/**
 * How far this computer's clock may be from a network's. A post's time comes
 * from the network (its id), the time Post was pressed from this computer, so
 * a post counts as made since a moment from this long before it.
 */
export const CLOCK_ALLOWANCE = 30_000;

/** A network's website, as its flow knows it. */
export interface SiteFlow {
  network: WebNetwork;
  /** The network's name as people say it: "LinkedIn". */
  name: string;
  /** The page the account's window shows when the person opens it. */
  home: string;
  /** Where signing in starts. */
  signIn: string;
  /** Whether the window at `current` is the page `wanted` asked for, when the site sends some pages on. */
  samePage?(current: string, wanted: string): boolean;
  /**
   * For a site whose cookies don't name the account: whether the window is
   * signed in as `account`, from the site's own pages. Asked before anything
   * goes out, and it may leave the window on another page.
   */
  isAccount?(profile: string, account: Account, signal?: AbortSignal): Promise<boolean>;
}

export function profileOf(site: SiteFlow, secrets: Record<string, string>): string {
  const profile = secrets.profile;
  if (!isProfile(profile)) throw new SocialSendError(`Sign in to ${site.name} again from Accounts: the sign-in on this computer is missing`, { signIn: true });
  return profile;
}

export const pageState = (profile: string) => read<PageState>(profile, { q: 'state' });
export const boxOf = (profile: string, target: BoxTarget, id?: string) => read<Box>(profile, { q: 'box', target, id });

/** Words made comparable the way a site's post box shows them: plain spaces, no spaces at line ends. */
export function plainWords(text: string): string {
  return text
    .split(NO_BREAK).join(' ')
    .split(ZERO_WIDTH).join('')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/\s+$/, ''))
    .join('\n')
    .trim();
}

/**
 * A post's words as compared with one on a site's page: links out (pages show
 * them shortened), spaces squeezed. Empty when nothing else is left, and then
 * the words can't tell one post from another.
 */
export function comparableWords(text: string): string {
  return text
    .replace(/(?:https?:\/\/)?(?:[\w-]+\.)+[a-z]{2,}(?:\/\S*)?/gi, ' ')
    .split(ELLIPSIS).join(' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/**
 * How a page shows it folded a long post: an ellipsis at the end of what it
 * shows (with its "more" after it or not), or its "See more" or "Show more".
 * Words a page shows whole carry none of them; a bare "more" at the end can
 * be a post's own last word.
 */
const FOLDED = /(?:\.\.\.|…)\s*(?:(?:see|show) more|more)?\s*$|\s(?:see|show) more\s*$/i;

/**
 * Whether the words a page shows are the post's: the same, or the start of
 * them when the page shows it cut a long post short (FOLDED). Words shown
 * whole that are only the start of the post's are another post's.
 */
export function sameWords(shown: string, wanted: string): boolean {
  const a = comparableWords(shown);
  const b = comparableWords(wanted);
  if (!a || !b) return false;
  if (a === b) return true;
  if (!FOLDED.test(shown.trim())) return false;
  // A page that folds a long post shows its first part, then its ellipsis or "more".
  const cut = a.replace(/\s*(\.\.\.|…)?\s*((see|show) more|more|…)?$/i, '').trim();
  return cut.length >= 40 && b.startsWith(cut);
}

const LINK = /(?:https?:\/\/)?(?:[\w-]+\.)+[a-z]{2,}(?:\/\S*)?/gi;

/** A link as pages show it: no https:// or www., the host in small letters, nothing after its last character. */
function linkKey(raw: string): { key: string; cut: boolean } {
  const cut = /(?:\.\.\.|…)$/.test(raw);
  const link = raw
    .replace(/^https?:\/\//i, '')
    .replace(/^www\./i, '')
    .replace(/(?:\.\.\.|…|[.,;:!?)\]}'"])+$/u, '');
  const slash = link.indexOf('/');
  const host = (slash < 0 ? link : link.slice(0, slash)).toLowerCase();
  const path = slash < 0 ? '' : link.slice(slash).replace(/\/+$/, '');
  return { key: host + path, cut };
}

/** The links in a post's words, as compared: see linkKey. */
export function linksIn(text: string): Array<{ key: string; cut: boolean }> {
  return (text.split(NO_BREAK).join(' ').match(LINK) ?? []).map(linkKey).filter((link) => !!link.key);
}

/**
 * A link a page shows against the one the post has: the same, or, when the
 * page cut it short (it ends in an ellipsis), its start. A whole link that is
 * only the start of the post's (/app for /application) is another link.
 */
function sameLink(shown: { key: string; cut: boolean }, wanted: { key: string } | undefined): boolean {
  if (!wanted) return false;
  if (shown.key === wanted.key) return true;
  if (!shown.cut) return false;
  const host = (key: string) => key.split('/')[0];
  // A page that cuts a long link keeps its site whole and drops the end of its address.
  return host(shown.key) === host(wanted.key) && shown.key.length > host(shown.key).length && wanted.key.startsWith(shown.key);
}

/**
 * Whether a post's words can tell it from another: words besides its links,
 * or its links (a post that is only a link is told apart by it). False for a
 * post without words, and for a page that showed none of a post's.
 */
export function hasWords(text: string): boolean {
  return !!comparableWords(text) || linksIn(text).length > 0;
}

/**
 * Whether a post a page shows is this one: the same words (sameWords), and
 * the same links where the page shows them, so two posts that differ only by
 * their link aren't taken for each other. A page that turns a link into a
 * card shows none of it, and then only the words can say. A post that is
 * only links is the one showing those links and nothing else.
 */
export function samePost(shown: string, wanted: string): boolean {
  const seen = linksIn(shown);
  const asked = linksIn(wanted);
  if (!comparableWords(wanted)) return asked.length > 0 && !comparableWords(shown) && seen.length === asked.length && seen.every((link, index) => sameLink(link, asked[index]));
  if (!sameWords(shown, wanted)) return false;
  if (seen.length === 0) return true;
  // A long post the page folded shows only its first links.
  const whole = comparableWords(shown) === comparableWords(wanted);
  if (whole ? seen.length !== asked.length : seen.length > asked.length) return false;
  return seen.every((link, index) => sameLink(link, asked[index]));
}

/**
 * The post a send made, among the posts a page lists: one of the account's
 * own (`own`), made since `after` by the network's clock, with the post's
 * words and links. 'two' when more than one would do, so the app can't tell
 * which is its own; null when none does.
 */
export function madeSince<T extends { text: string; postedAt: number }>(posts: T[], text: string, after: number, own: (post: T) => boolean): T | 'two' | null {
  const found = posts.filter((post) => own(post) && post.postedAt >= after - CLOCK_ALLOWANCE && samePost(post.text, text));
  if (found.length > 1) return 'two';
  return found[0] ?? null;
}

/**
 * Whether what a page listed, newest first, reaches back past `after`: the
 * last of the account's own posts it lists (not a pinned one) was made before
 * then. Only then can a post that isn't among them be said not to be there.
 * Someone else's post (a reposted one) says nothing about the account's, and
 * an older post of the account's own can sit above a newer one (a reply
 * shows the post it answers above it), so the last one is what counts.
 */
export function reachesBack<T extends { postedAt: number; pinned: boolean }>(posts: T[], after: number, own: (post: T) => boolean): boolean {
  const listed = posts.filter((post) => own(post) && !post.pinned && post.postedAt > 0);
  const last = listed[listed.length - 1];
  return !!last && last.postedAt < after - CLOCK_ALLOWANCE;
}

/**
 * What a page's list, newest first, says about the post a send made. The
 * post (madeSince) only when it is the one post that would do among all the
 * account made since `after`: the list reaches back past then, or `ended`
 * says it showed the account's whole list (ReadBack), so no other one sits
 * further down. 'unknown' when two would do, when another post of the
 * account's own made since shows no words (it could be the one, unread), when
 * one of its own the page gives no time for has the words or none (it could
 * be the one too), when the list was still changing as it was read
 * (`settled` false), when the list may not hold all of them, or, given
 * `shown` (ReadBack), when the last read of the list no longer showed the
 * post (it went out of sight above the window, and may have been taken away
 * since); null, "not there", only when it reaches back and none of that holds
 * (an ended list never says "not there").
 */
export function lookIn<T extends { id?: string; text: string; postedAt: number; pinned: boolean }>(posts: T[], text: string, after: number, own: (post: T) => boolean, read: { ended?: boolean; settled?: boolean; shown?: readonly string[] } = {}): T | 'unknown' | null {
  if (read.settled === false) return 'unknown';
  const match = madeSince(posts, text, after, own);
  if (match === 'two') return 'unknown';
  const unread = posts.some((post) => post !== match && own(post) && post.postedAt >= after - CLOCK_ALLOWANCE && !hasWords(post.text));
  if (unread) return 'unknown';
  const undated = posts.some((post) => own(post) && !post.pinned && !(post.postedAt > 0) && (samePost(post.text, text) || !hasWords(post.text)));
  if (undated) return 'unknown';
  const back = reachesBack(posts, after, own);
  if (match) {
    if (read.shown && !(match.id !== undefined && read.shown.includes(match.id))) return 'unknown';
    return back || read.ended ? match : 'unknown';
  }
  return back ? null : 'unknown';
}

/** A post on a list, as the readers give it: what tells it apart, and what it shows. */
export interface ListedPost {
  id: string;
  postedAt: number;
  pinned: boolean;
  text?: string;
  handle?: string;
  links?: string[];
  /** Where the page drew it when it was read, in the window's pixels from its top (PageArticle.bottom). */
  bottom?: number;
}

/**
 * What a post on a list shows, to tell whether it changed between two reads:
 * its words, links, author, time and pin. Never its numbers, which a site
 * changes all the time (likes, views).
 */
export function postKey(post: ListedPost): string {
  return JSON.stringify([post.text ?? '', post.handle ?? '', post.postedAt, post.pinned, post.links ?? []]);
}

/**
 * What a list showed over the reads of it (readBack, X's readTimeline), in
 * the order it first showed each post: every post seen, and the ones it
 * showed and then took away. A site drops the posts scrolled past as it goes,
 * from the top. So a post that leaves the list went out of sight only from
 * above the first post still listed, and only when the read before showed it
 * wholly above the window (its `bottom`, where the reader gives one) or,
 * where the reader gives no place, in the read right after a scroll. Any
 * other post that leaves it was taken away: a row the site put up and
 * dropped (a post that didn't go, one it showed before it had it), or one
 * still in view. Such a post is no longer listed, unless it comes back.
 */
export class ListSeen<T extends ListedPost> {
  private readonly seen = new Map<string, T>();
  private readonly gone = new Set<string>();
  private last: string[] = [];
  /** The list was scrolled since the last read that answered: only that read may find posts gone out of sight with no place to go by. */
  private scrolled = false;

  /** How many posts a read shows that weren't seen before, changed, came back, or left the list; null when it couldn't be read. */
  take(listed: T[] | null | undefined): number | null {
    if (!listed) return null;
    let changed = 0;
    const now = new Set(listed.map((post) => post.id));
    // Below the first post still listed, nothing went out of sight.
    const firstKept = this.last.findIndex((id) => now.has(id));
    this.last.forEach((id, index) => {
      if (now.has(id) || this.gone.has(id)) return;
      const before = this.seen.get(id);
      const above = firstKept < 0 || index < firstKept;
      const outOfSight = above && (typeof before?.bottom === 'number' ? before.bottom <= 0 : this.scrolled);
      if (outOfSight) return;
      this.gone.add(id);
      changed += 1;
    });
    for (const post of listed) {
      const before = this.seen.get(post.id);
      if (!before || postKey(before) !== postKey(post) || this.gone.has(post.id)) changed += 1;
      this.gone.delete(post.id);
      this.seen.set(post.id, post);
    }
    this.last = listed.map((post) => post.id);
    this.scrolled = false;
    return changed;
  }

  /** The list was scrolled: the next read that answers may find posts gone out of sight from the top. */
  scroll(): void {
    this.scrolled = true;
  }

  /** The posts the list showed, in order, without the ones it took away. */
  posts(): T[] {
    return [...this.seen.values()].filter((post) => !this.gone.has(post.id));
  }

  /** The posts the list showed and took away. */
  taken(): T[] {
    return [...this.seen.values()].filter((post) => this.gone.has(post.id));
  }

  /** The ids of the posts the last read that answered showed: the ones the list still has for certain. */
  shown(): string[] {
    return [...this.last];
  }

  get size(): number {
    return this.seen.size;
  }
}

/**
 * Whether a list that took `taken` away can still say anything about the post
 * a send made: not when one of them could have been it (the account's own,
 * made since `after` or with no time), as a post put up and taken away again
 * is neither there nor known not to be.
 */
export function takenCouldBe<T extends ListedPost>(taken: T[], after: number, own: (post: T) => boolean): boolean {
  return taken.some((post) => own(post) && (!(post.postedAt > 0) || post.postedAt >= after - CLOCK_ALLOWANCE));
}

/** How long a list must show nothing new before it counts as read, and the most that's waited for that. */
const LIST_QUIET = 2500;
const LIST_QUIET_AT_MOST = 10_000;

/** A list read back (readBack), newest first. */
export interface ReadBack<T> {
  posts: T[];
  /**
   * The ids of the posts the last read of the list showed. A post among
   * `posts` that isn't here went out of sight above the window, and the page
   * no longer has it: it may have been taken away since, so it is never the
   * post found (lookIn).
   */
  shown: string[];
  /**
   * Every read of the list settled: it showed no new post and no post that
   * changed (words still filling in under a post already listed) or left it,
   * and the page said it wasn't loading more, for LIST_QUIET before
   * LIST_QUIET_AT_MOST ran out. A list still changing when the wait ran out
   * says nothing either way, and so does one whose page didn't answer: a read
   * that failed, or a page that didn't say whether it was loading, counts as
   * still changing. Nor does a list that took away a post that could have
   * been the one (ListSeen, takenCouldBe).
   */
  settled: boolean;
  /** The account's own posts listed reach back past `after` (reachesBack), with every read settled. */
  reachedBack: boolean;
  /**
   * Scrolling brought nothing more, with every read settled, no sign of the
   * site loading more, and the page at its bottom with nothing over it
   * (PageState.loadingMore, atBottom, covered): the list is all the account
   * has (or the site stopped giving more). Enough to take a post found as the
   * only one that would do, never to say one isn't there.
   */
  ended: boolean;
}

/**
 * The posts a page lists, newest first (`list`), as many as it takes to say
 * which of them the account made since `after`: each read waits until the
 * list has shown nothing new, and the site no sign of loading more, for
 * LIST_QUIET (a site fills a list in over a moment), and a list that doesn't
 * reach back is scrolled, up to `scrolls` times, until it does or two scrolls
 * bring nothing new. A post seen once stays listed in its place, for a site
 * that drops the ones scrolled past; one the list took away is no longer
 * listed (ListSeen), and one that could have been the post makes the list
 * say nothing either way. Nothing at all after `first` is an empty list,
 * never an ended one. `list` answers null when the page couldn't be read (it
 * was between two documents, or busy): that's never "nothing new".
 */
export async function readBack<T extends ListedPost>(
  profile: string,
  list: () => Promise<T[] | null>,
  after: number,
  own: (post: T) => boolean,
  options: { scrolls?: number; first?: number; signal?: AbortSignal } = {}
): Promise<ReadBack<T>> {
  const { signal } = options;
  const seen = new ListSeen<T>();
  let settled = true;
  /** How many posts the list shows that weren't seen before, changed (their words, say) or left it; null when it couldn't be read. */
  const take = async (): Promise<number | null> => seen.take(await list());
  /** Reads until the list has shown nothing new, changed or gone, and the page said it wasn't loading more, for LIST_QUIET, and says how many posts came, changed or went. */
  const settle = async () => {
    let added = 0;
    const end = Date.now() + LIST_QUIET_AT_MOST;
    let lastNew = Date.now();
    while (Date.now() - lastNew < LIST_QUIET) {
      if (Date.now() >= end) {
        settled = false;
        break;
      }
      await sleep(500, signal);
      const now = await take();
      added += now ?? 0;
      // A list or a page that didn't answer, or a page that didn't say whether it is loading more, may be changing.
      if (now === null || now > 0 || (await pageState(profile))?.loadingMore !== false) lastNew = Date.now();
    }
    return added;
  };
  const any = await waitFor(profile, async () => (((await take()) ?? 0) > 0 ? true : null), { timeout: options.first ?? 20_000, signal, late: 'none' }).catch((error) => {
    if (!(error instanceof SocialSendError && error.message === 'none')) throw error;
    return false;
  });
  if (!any) return { posts: [], shown: [], settled: false, reachedBack: false, ended: false };
  await settle();
  let still = 0;
  for (let scroll = 0; scroll < (options.scrolls ?? 3) && still < 2 && !reachesBack(seen.posts(), after, own); scroll += 1) {
    const state = await pageState(profile);
    await act(profile, [{ do: 'wheel', x: (state?.width ?? 1000) / 2, y: (state?.height ?? 760) / 2, dy: Math.round((state?.height ?? 760) * 0.9) }]);
    seen.scroll();
    still = (await settle()) === 0 ? still + 1 : 0;
  }
  const posts = seen.posts();
  // A post the list showed and took away, which could have been the one: the list can't say either way.
  if (takenCouldBe(seen.taken(), after, own)) settled = false;
  // A list still changing when a wait ran out may have shown another post a moment later, above or below.
  const reachedBack = settled && reachesBack(posts, after, own);
  // Scrolls that brought nothing say the list ended only with the page saying it is at its bottom, nothing is over it
  // and nothing is loading: a page a dialog covers (a cookie notice) never moved, and a spinner is more on its way.
  const last = settled && !reachedBack && still >= 2 ? await pageState(profile) : null;
  return { posts, shown: seen.shown(), settled, reachedBack, ended: listEnded(last) };
}

/** A page that says, each in so many words, that it is at its bottom with nothing over it and nothing loading. */
export function listEnded(state: PageState | null | undefined): boolean {
  return !!state && state.atBottom === true && state.covered === false && state.loadingMore === false;
}

/**
 * Which of `fresh` (the posts made since a send, newest first) is the one it
 * made, by what each one's own page shows as its caption (`captionOf`: the
 * words, '' for none, null when the page didn't say): the one with the
 * post's words and links, or for a post without words, the one with none. A
 * grid's picture text is alt text, which may be anyone's words, so only the
 * post's own page counts. 'two' when more than one would do; 'unread' when a
 * caption couldn't be read (that one could be it) or there are more than
 * `most`.
 */
export async function byOwnPage<T>(fresh: T[], text: string, captionOf: (post: T) => Promise<string | null>, most: number): Promise<T | 'two' | 'unread' | null> {
  const wordless = !plainWords(text);
  const matches: T[] = [];
  let unread = fresh.length > most;
  for (const post of fresh.slice(0, most)) {
    const caption = await captionOf(post);
    if (caption === null) unread = true;
    else if (wordless ? !plainWords(caption) : samePost(caption, text)) matches.push(post);
  }
  if (matches.length > 1) return 'two';
  // A post whose caption couldn't be read may be the one, even beside one that matches.
  if (unread) return 'unread';
  return matches[0] ?? null;
}

/**
 * What a send keeps for Check again on a site whose posts carry no time
 * (Facebook, Pinterest): the posts the account's page listed before the
 * send, newest first, each by what tells it apart there (idKey, wordsKey). A
 * post made since shows above them (or under a pinned one), and an older post
 * that loaded late shows anywhere below the first of them, so only the places
 * above it say a post is new (madeSinceIn). Empty when none was read.
 */
export interface Earlier {
  listed: string[];
}

/** A post by its id: what tells it apart where the page gives one. */
export const idKey = (id: string) => `id:${id}`;
/** A post by its words, where its id takes more than reading (Facebook's are found one by one with the pointer). */
export const wordsKey = (text: string) => `words:${comparableWords(text).slice(0, 160)}`;
/** A post that should have given its id and didn't, when the list was taken and later: it matches nothing, so nothing is guessed. */
export const NO_ID_BEFORE = '?before';
export const NO_ID_NOW = '?now';

export function earlierRef(earlier: Earlier): string {
  return JSON.stringify({ listed: earlier.listed.slice(0, 12) });
}

/** The list a send kept, or null for none, and for one kept before the list was (it can't place the posts from before). */
export function earlierOf(ref: string | undefined): Earlier | null {
  if (!ref) return null;
  try {
    const value = JSON.parse(ref) as { listed?: unknown };
    if (!Array.isArray(value.listed)) return null;
    return { listed: value.listed.filter((entry): entry is string => typeof entry === 'string') };
  } catch {
    return null;
  }
}

/**
 * Where a page's list (`keys`, newest first) can hold the posts made since
 * the list `earlier` was taken. The posts from before must all show, in their
 * order, and in one way only. A post made since shows above them, or under
 * the ones the page marks as kept on top (`kept`: a pinned post): those
 * places are `since`. Any other place between them is `between`: an older
 * post that loaded late, or a new one under a post kept on top that the page
 * doesn't mark, which can't be told apart. Below the last of them sit older
 * posts only, unless every one of them is kept on top (then `between` too).
 * null when the posts from before don't all show (one was deleted, the list
 * didn't load that far) or could be placed more than one way: then nothing
 * listed can be said to be new.
 */
export function madeSinceIn(keys: string[], earlier: Earlier, kept: (index: number) => boolean = () => false): { since: number[]; between: number[] } | null {
  const wanted = earlier.listed;
  if (wanted.length === 0) return null;
  // ways[i][j]: the ways the posts from wanted[i] on can sit among keys[j] on, counted to 2.
  const ways = Array.from({ length: wanted.length + 1 }, (_, i) => new Array<number>(keys.length + 1).fill(i === wanted.length ? 1 : 0));
  for (let i = wanted.length - 1; i >= 0; i -= 1) {
    for (let j = keys.length - 1; j >= 0; j -= 1) {
      ways[i][j] = Math.min(2, ways[i][j + 1] + (keys[j] === wanted[i] ? ways[i + 1][j + 1] : 0));
    }
  }
  if (ways[0][0] !== 1) return null;
  const theirs = new Set<number>();
  for (let i = 0, j = 0; i < wanted.length; i += 1, j += 1) {
    while (!(keys[j] === wanted[i] && ways[i + 1][j + 1] > 0)) j += 1;
    theirs.add(j);
  }
  const places = [...theirs].sort((a, b) => a - b);
  const last = places[places.length - 1];
  // The first post from before that isn't kept on top: a post made since is newer, so it shows above it.
  const regular = places.find((index) => !kept(index));
  const since: number[] = [];
  const between: number[] = [];
  keys.forEach((_, index) => {
    if (theirs.has(index)) return;
    if (index < (regular ?? places[0])) since.push(index);
    else if (regular === undefined || index < last) between.push(index);
  });
  return { since, between };
}

/**
 * Signed in, from the window's cookies, as this account when the site names
 * it there. With `page` (a post going out), whose window it is must be known:
 * when the cookies don't name the account (none of the site's does, the id
 * cookie is missing, or the account was connected without one), the site's
 * own pages are asked (SiteFlow.isAccount), and a site that has no way to say
 * posts nothing. Asking may move the window.
 */
export async function checkSignIn(site: SiteFlow, profile: string, account: Account, options: { page?: boolean; signal?: AbortSignal } = {}): Promise<SignedIn> {
  const session = await signedIn(profile, site.network);
  const handle = account.handle.startsWith('@') ? account.handle : `@${account.handle}`;
  if (!session.signedIn) throw new SocialSendError(`${site.name} signed ${handle} out on this computer. Sign in again from Accounts`, { signIn: true });
  const id = account.details.userId;
  const elsewhere = () => new SocialSendError(`The ${site.name} window is signed in to another account. Sign in to ${handle} again from Accounts`, { signIn: true });
  if (session.userId && id) {
    if (session.userId !== id) throw elsewhere();
    return session;
  }
  if (!options.page) return session;
  if (!site.isAccount) throw new SocialSendError(`${site.name} didn't say which account its window is signed in to. Sign in to ${handle} again from Accounts`, { signIn: true });
  if (!(await site.isAccount(profile, account, options.signal))) throw elsewhere();
  return session;
}

/** Waits for the page to be ready for the work, or to show it can't be. */
export async function pageReady(site: SiteFlow, profile: string, ready: (state: PageState) => boolean, signal: AbortSignal | undefined, late: string): Promise<PageState> {
  const found = await waitFor(
    profile,
    async () => {
      const state = await pageState(profile);
      if (!state) return null;
      if (state.locked || state.signedIn === false) return state;
      return ready(state) ? state : null;
    },
    { timeout: 60_000, signal, late, retry: true }
  );
  if (found.locked) throw new SocialSendError(`${site.name} wants you to check the account before it posts again. Click Open ${site.name} in Accounts and do what ${site.name} asks`, { signIn: true });
  if (found.signedIn === false) throw new SocialSendError(`${site.name} signed this account out on this computer. Sign in again from Accounts`, { signIn: true });
  return found;
}

/**
 * Scrolls what `target` names toward the top when it is out of sight or
 * under something of the site's (a cookie banner along the bottom, a
 * prompt), and presses nothing. Answers where it is then, or null when it
 * isn't on the page. A flow brings its Post button into view this way before
 * its last look (readyToPress), so nothing moves between that look and the
 * click: a scroll can make a site put words back.
 */
export async function bringIntoView(profile: string, target: BoxTarget, id?: string): Promise<Box | null> {
  let found = await boxOf(profile, target, id);
  for (let attempt = 0; attempt < 2 && found?.found && !(found.inView && found.clear); attempt += 1) {
    const state = await pageState(profile);
    // Up near the top, where banners and prompts don't sit.
    await act(profile, [{ do: 'wheel', x: (state?.width ?? 1000) / 2, y: (state?.height ?? 760) / 2, dy: Math.round(found.y - 220) }, { do: 'pause', ms: 500 }]);
    found = await boxOf(profile, target, id);
  }
  return found?.found ? found : null;
}

/**
 * How long the step a Next (a window of several steps) was pressed on may
 * still show before Next is pressed there again: the site hadn't taken it. A
 * flow presses Next once a step: a press the site is still taking would
 * otherwise land on what the next step draws in its place (Share, Post,
 * Publish).
 */
export const NEXT_AGAIN = 15_000;

/**
 * Presses what `target` names, brought into view first (bringIntoView).
 * Never presses what a click would land on instead: false when the target
 * isn't there or stays covered. For steps on the way to a post; the press
 * that posts looks at the page last (readyToPress) and clicks where it saw.
 */
export async function press(profile: string, target: BoxTarget, id?: string): Promise<boolean> {
  const found = await bringIntoView(profile, target, id);
  if (!found || !found.inView || !found.clear) return false;
  await act(profile, [{ do: 'click', x: found.x, y: found.y }]);
  return true;
}

/** Waits for `target` to show, then presses it. False when it never shows clear of anything. */
export async function pressWhenThere(profile: string, target: BoxTarget, timeout: number, signal?: AbortSignal, id?: string): Promise<boolean> {
  return waitFor(profile, async () => ((await press(profile, target, id)) ? true : null), { timeout, signal, late: 'not there' }).catch((error) => {
    if (error instanceof SocialSendError && error.message === 'not there') return false;
    throw error;
  });
}

const pathOf = (url: string) => {
  try {
    return new URL(url).pathname.replace(/\/+$/, '').toLowerCase();
  } catch {
    return '';
  }
};

/** The same page: the same path, whatever the query. */
export function samePath(current: string, wanted: string): boolean {
  return pathOf(current) === pathOf(wanted);
}

/** How long a window's page may stay silent before a navigation (between two documents, or busy) before the work stops. */
const SILENT_AT_MOST = 15_000;

/**
 * The document a profile's window shows now (its PageState.since), to tell a
 * page loaded after a navigation from the one before it. null only when the
 * window isn't open: then whatever it shows next is new. An open window whose
 * page doesn't say when it began stops the work (to be tried again): the page
 * that answers later could be that same one, a profile read a moment ago.
 */
export async function pageNow(site: SiteFlow, profile: string, signal?: AbortSignal): Promise<number | null> {
  if (!(await windowInfo(profile).catch(() => ({ open: false }))).open) return null;
  // Between two documents nothing answers for a moment: wait for one.
  const state = await waitFor(
    profile,
    async () => {
      const found = await pageState(profile);
      return found && typeof found.since === 'number' ? found : null;
    },
    { timeout: SILENT_AT_MOST, every: 250, signal, late: `${possessive(site.name)} page didn't answer. The app tries again in a few minutes`, retry: true }
  );
  return state.since as number;
}

/** Whether `state` is a document that began after `before` (pageNow), not the page that was there when a navigation was asked for. */
export function loadedSince(state: PageState | null | undefined, before: number | null): state is PageState {
  if (!state) return false;
  if (before === null) return true;
  return state.since !== undefined && state.since > before;
}

/**
 * Sends the window to `url` and waits until it's there: a page loaded since
 * (loadedSince), at that address. Until the new page takes over, reads still
 * see the old one, which may be at the same address (the page loaded again)
 * or at one that would do (a profile read just before), so nothing is read
 * before.
 */
export async function goTo(site: SiteFlow, profile: string, url: string, title: string, signal?: AbortSignal): Promise<void> {
  const before = await pageNow(site, profile, signal);
  await openWindow(profile, site.network, url, { show: false, title });
  const same = site.samePage ?? samePath;
  await waitFor(
    profile,
    async () => {
      const state = await pageState(profile);
      if (!loadedSince(state, before)) return null;
      // A sign-in page or a locked account is for pageReady to say.
      return (same(state.url, url) && state.ready !== 'loading') || state.signedIn === false || state.locked ? true : null;
    },
    { timeout: 30_000, every: 300, signal, late: `${possessive(site.name)} page didn't open in time. The app tries again in a few minutes`, retry: true }
  );
}

/**
 * Sends the window to `url` and answers what `wanted` makes of the address of
 * the page loaded since, read from the window itself once that page is there,
 * as `addressOf` does: for a page the site sends on to the account's own
 * (linkedin.com/in/me, facebook.com/me, x.com/i/user/<id>).
 */
export async function addressAfter<T>(site: SiteFlow, profile: string, url: string, title: string, wanted: (url: string) => T | null | undefined | '', timeout: number, signal: AbortSignal | undefined, late: string): Promise<T> {
  const before = await pageNow(site, profile, signal);
  await openWindow(profile, site.network, url, { show: false, title });
  return addressOf(profile, wanted, timeout, signal, late, before);
}

/**
 * Sends the window to `url` and waits for the page loaded since to answer
 * `wanted` from its state (the handle a site's menu shows, say).
 */
export async function stateAfter<T>(site: SiteFlow, profile: string, url: string, title: string, wanted: (state: PageState) => T | null | undefined | '', options: { timeout: number; signal?: AbortSignal; late: string; retry?: boolean }): Promise<T> {
  const before = await pageNow(site, profile, options.signal);
  await openWindow(profile, site.network, url, { show: false, title });
  return waitFor(
    profile,
    async () => {
      const state = await pageState(profile);
      return loadedSince(state, before) ? wanted(state) || null : null;
    },
    { timeout: options.timeout, every: 300, signal: options.signal, late: options.late, retry: options.retry }
  );
}

/**
 * Work in the profile's window, opened hidden at `url`. A window the person
 * has on screen is used as it is and stays open; one opened for the work
 * closes after it. With `posting`, the window must first be signed in as
 * that account, by its cookies or the site's own pages (checkSignIn): what
 * goes out never goes out from someone else's account.
 */
export async function inWindow<T>(site: SiteFlow, profile: string, title: string, url: string, work: () => Promise<T>, posting?: { account: Account; signal?: AbortSignal }): Promise<T> {
  return withProfile(profile, async () => {
    const before = await windowInfo(profile).catch(() => ({ open: false, visible: false, url: null }));
    try {
      if (posting && site.isAccount) {
        // A site that may need its own pages asked: its cookies are read from an open window at its home page, so
        // no page of the work loads before, and the work's page is opened after.
        if (!before.open) await openWindow(profile, site.network, site.home, { show: false, title });
        await checkSignIn(site, profile, posting.account, { page: true, signal: posting.signal });
        await goTo(site, profile, url, title);
      } else {
        await goTo(site, profile, url, title);
        // A site whose cookies must name the account says so here, before any of the work, or nothing goes out.
        if (posting) await checkSignIn(site, profile, posting.account, { page: true, signal: posting.signal });
      }
      return await work();
    } finally {
      if (!before.visible) await closeWindow(profile).catch(() => {});
    }
  });
}

/**
 * Types the post's words into the box `target` names (the post box unless
 * said), clearing whatever was in it first, and checks the box shows them.
 * `same` compares what the box shows with the words, for a site whose box
 * shows them its own way (a link turned into a card, say).
 */
export async function typeWords(site: SiteFlow, profile: string, text: string, signal?: AbortSignal, options: BoxWords & { same?: (shown: string, wanted: string) => boolean } = {}): Promise<void> {
  const target = options.target ?? 'editor';
  const wanted = plainWords(text);
  const same = options.same ?? ((shown: string, words: string) => plainWords(shown) === words);
  const shows = options.shows ?? ((state: PageState) => state.text);
  const called = options.called ?? `${possessive(site.name)} post box`;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const before = await pageState(profile);
    if (!(await press(profile, target))) throw new SocialSendError(`${called} isn't on the page. The app tries again in a few minutes`, { retry: true });
    await sleep(200, signal);
    // Whatever is in the box goes first, so the words aren't added to something else.
    if (attempt > 0 || (before && shows(before).trim())) await act(profile, [{ do: 'key', key: 'select-all' }, { do: 'key', key: 'backspace' }, { do: 'pause', ms: 200 }]);
    await act(profile, [{ do: 'text', text }]);
    const end = Date.now() + 5000;
    while (Date.now() < end) {
      await sleep(250, signal);
      const state = await pageState(profile).catch(() => null);
      if (state && same(shows(state), wanted)) return;
    }
  }
  throw new SocialSendError(`${called} didn't take the words. The app tries again in a few minutes`, { retry: true });
}

/** What typeWords, clearBox and setWords are told about the box: which, what it holds, and what it's called. */
export interface BoxWords {
  target?: BoxTarget;
  /** What the box holds, from the page's state: the post box's words unless said (a title box's are in its settings). */
  shows?: (state: PageState) => string;
  /** What the box is, for the error ("YouTube's title box"). */
  called?: string;
}

/** Empties the box `target` names (the post box unless said): what an earlier draft, or the site, put in it. */
export async function clearBox(site: SiteFlow, profile: string, signal?: AbortSignal, options: BoxWords = {}): Promise<void> {
  const target = options.target ?? 'editor';
  const shows = options.shows ?? ((state: PageState) => state.text);
  const called = options.called ?? `${possessive(site.name)} post box`;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (!(await press(profile, target))) throw new SocialSendError(`${called} isn't on the page. The app tries again in a few minutes`, { retry: true });
    await act(profile, [{ do: 'pause', ms: 150 }, { do: 'key', key: 'select-all' }, { do: 'key', key: 'backspace' }, { do: 'pause', ms: 300 }]);
    const state = await pageState(profile).catch(() => null);
    if (state && !plainWords(shows(state))) return;
    await sleep(300, signal);
  }
  throw new SocialSendError(`${called} kept words the post doesn't have. Click Open ${site.name} in Accounts and empty it`, { retry: true });
}

/**
 * Makes the box `target` names (the post box unless said) hold the post's
 * words and nothing else: typed over whatever is there (typeWords), or for a
 * post without words, emptied of what the site or an earlier draft put there
 * (TikTok fills its caption box with the file's name). A post never goes out
 * with words it doesn't have.
 */
export async function setWords(site: SiteFlow, profile: string, text: string, signal?: AbortSignal, options: BoxWords = {}): Promise<void> {
  if (plainWords(text)) return typeWords(site, profile, text, signal, options);
  const shows = options.shows ?? ((state: PageState) => state.text);
  const state = await pageState(profile);
  if (state && !plainWords(shows(state))) return;
  await clearBox(site, profile, signal, options);
}

/**
 * Whether the box holds the post's words and nothing else, read just before
 * the post goes: a site that put something back since setWords (its draft,
 * a file's name) stops the post, to be tried again.
 */
export function holdsWords(site: SiteFlow, state: PageState | null | undefined, text: string, options: BoxWords = {}): void {
  const shows = options.shows ?? ((found: PageState) => found.text);
  if (state && plainWords(shows(state)) === plainWords(text)) return;
  const called = options.called ?? `${possessive(site.name)} post box`;
  throw new SocialSendError(`${called} doesn't hold the post's words as they should go out. The app tries again in a few minutes`, { retry: true });
}

/**
 * The button `target` names and the page as they are now, which `check`
 * says are right to press (it throws when not: the button off, out of view
 * or covered, a box that doesn't hold what goes out). A flow brings the
 * button into view first (bringIntoView), asks this before the sender writes
 * down that Post is about to be pressed (createSending, which takes a
 * moment) and again once it has, then clicks where this saw the button,
 * straight away: nothing scrolls or waits in between, and something the page
 * changed while that was written stops the post, to be tried again.
 */
export async function readyToPress(profile: string, check: (state: PageState | null, button: Box | null) => void, target: BoxTarget = 'post'): Promise<{ state: PageState; button: Box }> {
  const button = await boxOf(profile, target);
  const state = await pageState(profile);
  check(state, button);
  if (!state || !button) throw new SocialSendError("The page didn't answer just before the post would go. The app tries again in a few minutes", { retry: true });
  return { state, button };
}

/**
 * The id of the post a site's toast links to ("Your post was sent. View"),
 * when it says the press made it: a toast none of the reads before the click
 * showed (`before`: every id they saw), for a post made since the press by
 * the network's clock where its id carries a time (`madeAt`, CLOCK_ALLOWANCE).
 * A toast already up when Post was pressed, or for an older post, is ''.
 */
export function newToast(state: PageState | null | undefined, before: ReadonlySet<string>, pressedAt: number, madeAt?: (id: string) => number): string {
  const id = state?.toast?.status ?? '';
  if (!id || before.has(id)) return '';
  if (madeAt && !(madeAt(id) >= pressedAt - CLOCK_ALLOWANCE)) return '';
  return id;
}

/**
 * Files the last look (readyToPress) finds in the post box against the
 * post's: exactly as many, each site's reader counting one for each picture
 * or video it shows, and none still on its way (`uploading`): a press while a
 * file is still being sent can send the post without it, or with a file cut
 * off when the window closes. More is a picture an earlier draft left; fewer,
 * a file the site dropped. Either way nothing is pressed.
 */
export function holdsFiles(site: SiteFlow, state: PageState | null | undefined, files: number): void {
  const attached = state?.attached ?? 0;
  if (attached > files) throw new SocialSendError(`${possessive(site.name)} post box holds a picture or video the post doesn't have (an earlier draft's). Click Open ${site.name} in Accounts and take it out`, { retry: true });
  if (attached < files) throw new SocialSendError(`${possessive(site.name)} post box lost some of the post's pictures or video. The app tries again in a few minutes`, { retry: true });
  if (state?.uploading) throw new SocialSendError(`${site.name} was still taking the post's pictures or video. The app tries again in a few minutes`, { retry: true });
}

/**
 * The words a site may have turned a post down with, in a look after the
 * click: an alert, or a toast with no link in it at all, that none of the
 * looks before the click showed (`before`: every such line they did), or ''
 * for none. A toast that links anywhere tells the person about something the
 * site did ("Your post was sent. View"), and so does any line that only says
 * its words again (messagesIn, `echoes`); a post box that just stays as it
 * was says nothing either way. Even these words make "didn't post it" only
 * once the account's own list says the post isn't there (afterRefusal): any
 * words can be a site's "sent".
 */
export function refusalIn(state: PageState, before: ReadonlySet<string>, echoes: Iterable<string> = []): string {
  return messagesIn(state, echoes).find((line) => !!line.trim() && !before.has(line)) ?? '';
}

/** A site's message as compared with another: its letters and digits only, in small letters, a space between words. */
export function messageWords(text: string): string {
  return text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

/** The words of the toast a look shows when it links anywhere (to a post, or with a link of any kind), as messageWords; '' for none. */
export function linkedSaid(state: PageState | null | undefined): string {
  const toast = state?.toast;
  return toast && (toast.status || toast.linked) ? messageWords(toast.text) : '';
}

/**
 * Every alert, and the toast when it has no link, that a look shows, for
 * refusalIn to set aside. The readers leave out alert areas that hold a link.
 * A line whose words are a run of the words of a toast that links (the same
 * words, in the same order, nothing between them; case and stops aside) is
 * that toast said again, and is left out too: a site may say its
 * "sent" in an alert as well, without the toast's "View" ("Your post was
 * sent." beside "Your post was sent. View"), or keep saying it once the toast
 * has gone. `echoes` are the words of every toast that links which the
 * press's looks saw (linkedSaid); this look's own counts too.
 */
export function messagesIn(state: PageState | null | undefined, echoes: Iterable<string> = []): string[] {
  if (!state) return [];
  const linked = linkedSaid(state);
  const heard = [...echoes, linked].filter(Boolean);
  const echo = (line: string) => {
    const said = messageWords(line);
    return !!said && heard.some((words) => ` ${words} `.includes(` ${said} `));
  };
  const toast = state.toast && !linked ? [state.toast.text] : [];
  return [...state.alerts, ...toast].filter((line) => !echo(line));
}

/**
 * What a site says around a press that may post (X, LinkedIn, Threads,
 * Facebook), look by look: before the click, every message it shows, which
 * is never its answer to the press; at every look, each toast that links
 * anywhere, whose words a line may only say again (messagesIn). After the
 * click (`click`), a look answers the words the site may have turned the
 * post down with (refusalIn), and `linkedSince` notes a toast that links
 * which no look before the click showed, and which may be about this press:
 * the site said it did something, so nothing it says makes "didn't post it"
 * (afterRefusal). A toast linking to a post the network's clock says was
 * made before the press (`madeAt`, CLOCK_ALLOWANCE) is about that earlier
 * post, and doesn't count.
 */
export class PressWords {
  private readonly before = new Set<string>();
  private readonly linkedBefore = new Set<string>();
  private readonly echoes = new Set<string>();
  private pressedAt: number | null = null;
  /** A toast that links showed after the click, one no look before it showed (by its words and the post it links to), about no earlier post. */
  linkedSince = false;

  constructor(private readonly madeAt?: (id: string) => number) {}

  /** Before the click: notes what the look shows, and answers ''. After it: the site's new words of refusal, or ''. */
  look(state: PageState | null | undefined): string {
    const linked = linkedSaid(state);
    if (linked) {
      this.echoes.add(linked);
      const status = state?.toast?.status ?? '';
      const key = `${status} ${linked}`;
      if (this.pressedAt === null) this.linkedBefore.add(key);
      else if (!this.linkedBefore.has(key) && !this.earlier(status)) this.linkedSince = true;
    }
    if (!state) return '';
    if (this.pressedAt === null) {
      for (const line of messagesIn(state, this.echoes)) this.before.add(line);
      return '';
    }
    return refusalIn(state, this.before, this.echoes);
  }

  /** The press, at `pressedAt`: every look from now on is after it. */
  click(pressedAt: number): void {
    this.pressedAt = pressedAt;
  }

  /** Whether the post a toast links to was made before the press, as its id says where it carries a time. */
  private earlier(status: string): boolean {
    if (!status || !this.madeAt || this.pressedAt === null) return false;
    const made = this.madeAt(status);
    return made > 0 && made < this.pressedAt - CLOCK_ALLOWANCE;
  }
}

/** How many times afterRefusal looks for the post, and how far apart. */
export const REFUSAL_LOOKS = 3;
const REFUSAL_LOOK_EVERY = 5000;

/**
 * What a site's words after the click (refusalIn), said with the post box
 * still holding the post, come to. The words alone never say "didn't post
 * it": they can be the site's "sent", and the post may be up. The post is
 * looked for on the account's own list (`look`, REFUSAL_LOOKS times a few
 * seconds apart): found in any look, it's that post. Only when every one of
 * the looks read it as not there (each list reached back past the press, every
 * read of it settled) did the site not post it, in its own words. A look that
 * couldn't tell, even one among looks that read it as not there, leaves it
 * unsure: it may be there (with `ref`, what Check again asks with). So does
 * `linkedSince` (PressWords): a toast that links showed after the click, so
 * the site said it did something, and a list that doesn't show the post yet
 * may only be slow.
 */
export async function afterRefusal(site: SiteFlow, said: string, look: () => Promise<Published | null | 'unknown'>, signal?: AbortSignal, ref?: string, linkedSince = false): Promise<Published> {
  let notThere = 0;
  for (let attempt = 0; attempt < REFUSAL_LOOKS; attempt += 1) {
    if (attempt > 0) await sleep(REFUSAL_LOOK_EVERY, signal);
    const answer = await look();
    if (answer && answer !== 'unknown') return answer;
    if (answer === null) notThere += 1;
  }
  if (notThere === REFUSAL_LOOKS && !linkedSince) throw new SocialSendError(`${site.name} didn't post it: ${said}`, { unsure: false });
  throw new SocialSendError(`${site.name} said "${said}" and the app couldn't tell from the profile whether the post went out, so it may be there`, { unsure: true, ...(ref ? { ref } : {}) });
}

/** How many times, and how far apart, the post box must show no file just before the post's files go in. */
export const EMPTY_READS = 3;
const EMPTY_EVERY = 500;

/**
 * The post box just before the post's files go in, after anything the flow
 * pressed to make a place for them (LinkedIn's Add media): it must show none,
 * and none on its way, in each of EMPTY_READS reads half a second apart, as a
 * site can bring a draft's pictures back a moment after that press. A picture
 * or video already in it (an earlier draft's, or an upload left in the site's
 * window) stops the post before anything goes in: the last look before the
 * press counts the files and can't tell them apart by what they show, so one
 * of those could stand in for a file of the post's that the site dropped.
 * `ready` is what else the page must show then (TikTok's and YouTube's upload
 * pages still asking for the file). putFiles reads it all once more, in the
 * same read that finds the file box.
 */
export async function emptyOfFiles(site: SiteFlow, profile: string, ready: (state: PageState) => boolean = () => true, signal?: AbortSignal): Promise<void> {
  for (let look = 0; look < EMPTY_READS; look += 1) {
    if (look > 0) await sleep(EMPTY_EVERY, signal);
    const state = await pageState(profile);
    if (!state) throw new SocialSendError(`${possessive(site.name)} page didn't answer before the post's files went in. The app tries again in a few minutes`, { retry: true });
    if (!emptyFor(state, ready)) throw notEmpty(site);
  }
}

/** A post box with no picture or video in it and none on its way, on a page `ready` takes. */
const emptyFor = (state: PageState, ready: (state: PageState) => boolean) => state.attached === 0 && !state.uploading && ready(state);

const notEmpty = (site: SiteFlow) =>
  new SocialSendError(`${possessive(site.name)} post box holds a picture or video the post doesn't have (an earlier draft's). Click Open ${site.name} in Accounts and take it out`, { retry: true });

/** How long a site may take to take the files: a slow line sends about 50 kB a second. */
export function uploadWait(bytes: number): number {
  return Math.min(30 * 60_000, 90_000 + Math.ceil(bytes / 50_000) * 1000);
}

const EXTENSIONS: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'video/mp4': 'mp4', 'video/quicktime': 'mov', 'video/webm': 'webm' };

/** Keeps a post's files where the site's file box can take them from. Answers with their paths, in order. */
export async function stageMedia(profile: string, media: UploadFile[], context: ConnectorContext, share = 0.3): Promise<string[]> {
  const paths: string[] = [];
  for (const [index, file] of media.entries()) {
    const extension = EXTENSIONS[file.type] ?? (file.kind === 'video' ? 'mp4' : 'jpg');
    paths.push(await stageFile(profile, file.blob, `${index + 1}-${file.kind}.${extension}`));
    context.progress?.(((index + 1) / media.length) * share);
  }
  return paths;
}

/** What the reader answers for `file-box`: the file box, and the page as it was in that same read. */
export interface FileBoxRead {
  selector: string;
  state?: PageState;
}

/**
 * Puts staged files into the site's file box, the one the reader points at
 * (`file-box`, by its exact place on the page), and only while the same read
 * that found it shows the post box empty (no picture or video, none on its
 * way) on a page `ready` takes, as emptyOfFiles asked a moment before: a
 * draft the site brought back while the box was being found stops the post.
 */
export async function putFiles(site: SiteFlow, profile: string, paths: string[], ready: (state: PageState) => boolean = () => true): Promise<void> {
  const box = await read<FileBoxRead>(profile, { q: 'file-box' });
  if (!box?.selector) throw new SocialSendError(`${possessive(site.name)} post box has no place for pictures right now. The app tries again in a few minutes`, { retry: true });
  if (!box.state) throw new SocialSendError(`${possessive(site.name)} page didn't answer before the post's files went in. The app tries again in a few minutes`, { retry: true });
  if (!emptyFor(box.state, ready)) throw notEmpty(site);
  await act(profile, [{ do: 'files', selector: box.selector, paths }]);
}

/**
 * Waits until the files are in and the site lets the post go, or says why
 * not: by default until the post box shows every one of them, which the last
 * look before the press asks for too (holdsFiles).
 */
export async function waitForFiles(site: SiteFlow, profile: string, media: UploadFile[], context: ConnectorContext, ready: (state: PageState) => boolean = (state) => state.attached >= media.length && !state.uploading && state.postButton === 'enabled'): Promise<PageState> {
  const bytes = media.reduce((total, file) => total + file.blob.size, 0);
  const started = Date.now();
  return waitFor(
    profile,
    async () => {
      const state = await pageState(profile);
      if (!state) return null;
      context.progress?.(0.3 + Math.min(0.6, ((Date.now() - started) / uploadWait(bytes)) * 0.6));
      if (ready(state)) return state;
      // The site said why it didn't take them, and nothing is on its way.
      const said = state.toast?.text || state.alerts[0];
      if (state.attached === 0 && !state.uploading && said && Date.now() - started > 6000) throw new SocialSendError(`${site.name} didn't take the files: ${said}`);
      return null;
    },
    { timeout: uploadWait(bytes), every: 1000, signal: context.signal, late: `${site.name} didn't finish taking the pictures or video in time. The app tries again in a few minutes`, retry: true }
  );
}

// Signing in ----------------------------------------------------------------------

/**
 * A window the person signed in to, kept when connecting stopped after the
 * sign-in, so the next try uses it and they don't sign in twice. One per
 * network.
 */
const pendingKey = (network: WebNetwork) => `osg-social-web-signed-in:${network}`;

function pendingProfile(network: WebNetwork): string | null {
  try {
    const value = localStorage.getItem(pendingKey(network));
    return isProfile(value) ? value : null;
  } catch {
    return null;
  }
}

function setPending(network: WebNetwork, profile: string | null): void {
  try {
    if (profile) localStorage.setItem(pendingKey(network), profile);
    else localStorage.removeItem(pendingKey(network));
  } catch {
    // No storage: the next try signs in again.
  }
}

/** The profiles stopped connects kept, which no account uses yet. Never delete them as unused. */
export function keptSignIns(networks: readonly WebNetwork[]): string[] {
  return networks.map(pendingProfile).filter((profile): profile is string => !!profile);
}

/** Who the window is signed in as, once the cookies say someone is. */
export interface Identity {
  remoteId: string;
  handle: string;
  name: string;
  avatar?: string;
  /** Kept with the account: what the flow needs to know it again (its id in the site's cookie). */
  details?: Record<string, string>;
}

export interface ConnectOptions {
  /** Says who signed in. The window is hidden and at a page of the flow's choosing by then. */
  identify(profile: string, session: SignedIn, signal?: AbortSignal): Promise<Identity>;
  /**
   * Whether the cookies alone say the person is in. Most sites set the
   * session cookie only once they are; a site that sets it earlier also
   * needs its id cookie.
   */
  signedIn?(session: SignedIn): boolean;
}

/** The account a Sign in again is for: whoever signs in must be it. */
export interface Expected {
  remoteId: string;
  handle: string;
}

/** Someone other than the account being signed in again signed in. Nothing about either account changes. */
class SomeoneElse extends SocialSendError {}

/**
 * Opens the site in a window of the app for the person to sign in, and
 * connects the account once they have. While they sign in nothing runs in
 * the site's page: the window's cookies say when they're in. With `given`,
 * the account's own window signs in again. Otherwise the window a stopped try
 * kept is used, or a new profile is made. A profile that never got signed in
 * to is deleted; one that did is never thrown away. With `expected` (Sign in
 * again), whoever signs in must be that account: anyone else is turned away,
 * and the window keeps their sign-in only if it was the account's own.
 */
export async function connectInWindow(site: SiteFlow, context: ConnectorContext, options: ConnectOptions, given?: string, expected?: Expected): Promise<ConnectedAccount> {
  // A window a stopped connect kept may hold anyone's sign-in: Sign in again for one account starts afresh instead.
  const kept = isProfile(given) || expected ? null : pendingProfile(site.network);
  const profile = isProfile(given) ? given : (kept ?? newProfile());
  const title = `Sign in to ${site.name}`;
  const isIn = options.signedIn ?? ((session: SignedIn) => session.signedIn);
  let signedInSeen = false;
  try {
    return await withProfile(profile, async () => {
      const reused = isProfile(given) || !!kept;
      // A kept or older window still signed in needn't be shown at all; one the site signed out of goes to its sign-in page.
      await openWindow(profile, site.network, reused ? site.home : site.signIn, { show: !reused, title });
      if (reused && !isIn(await signedIn(profile, site.network))) await openWindow(profile, site.network, site.signIn, { show: true, title });
      const session = await waitFor(
        profile,
        async () => {
          const found = await signedIn(profile, site.network);
          return isIn(found) ? found : null;
        },
        { timeout: 30 * 60_000, every: 1500, signal: context.signal, late: `The ${site.name} sign-in took too long. Try again` }
      ).catch(async (error) => {
        // Closed right after signing in, before the next look at the cookies: the profile still holds them.
        if (!(error instanceof WindowClosedError)) throw error;
        await openWindow(profile, site.network, site.home, { show: false, title });
        const last = await signedIn(profile, site.network);
        if (!isIn(last)) throw error;
        return last;
      });
      signedInSeen = true;
      // The person is done with the window: it hides while the app reads who they are.
      await showWindow(profile, false).catch(() => {});
      const user = await options.identify(profile, session, context.signal);
      await closeWindow(profile).catch(() => {});
      if (expected && user.remoteId !== expected.remoteId) {
        const own = isProfile(given);
        throw new SomeoneElse(
          own
            ? `The window for @${expected.handle} is signed in as @${user.handle}. Open it from Accounts, sign out of @${user.handle} there and sign in as @${expected.handle}`
            : `You signed in as @${user.handle}, not @${expected.handle}. Sign in again as @${expected.handle}, or connect @${user.handle} as an account of its own`
        );
      }
      if (kept === profile) setPending(site.network, null);
      return {
        remoteId: user.remoteId,
        handle: user.handle,
        name: user.name,
        avatar: user.avatar,
        details: { auth: 'browser', ...(session.userId ? { userId: session.userId } : {}), ...(user.details ?? {}) },
        secrets: { profile },
      };
    });
  } catch (error) {
    await closeWindow(profile).catch(() => {});
    if (error instanceof SomeoneElse) {
      // The account's own window stays as the person left it; a new one made for this try goes.
      if (!isProfile(given)) {
        await forgetProfile(profile).catch(() => {});
        if (kept === profile) setPending(site.network, null);
      }
      throw new SocialSendError(error.message);
    }
    if (signedInSeen) {
      // Signed in: the window keeps the sign-in for the next try.
      if (!isProfile(given)) setPending(site.network, profile);
      if (error instanceof SocialSendError && error.message === 'Stopped') throw error;
      const said = error instanceof Error && error.message ? error.message.replace(/[.\s]+$/, '') : `${site.name} didn't say which account this is`;
      throw new SocialSendError(`${said}. Click Sign in to ${site.name} again: you're still signed in, so it won't ask again`);
    }
    if (!isProfile(given)) {
      await forgetProfile(profile).catch(() => {});
      if (kept === profile) setPending(site.network, null);
    }
    if (error instanceof WindowClosedError) throw new SocialSendError(`The ${site.name} window was closed before you signed in`);
    throw error;
  }
}

/**
 * Waits for the window to reach an address `wanted` accepts, read from the
 * window itself (not the page), and answers what it gave. With `before`
 * (pageNow, taken before a navigation was asked for), only once a page loaded
 * since is there: until then the window still shows the page before, whose
 * address may be one `wanted` takes (another account's profile, read a
 * moment ago).
 */
export async function addressOf<T>(profile: string, wanted: (url: string) => T | null | undefined | '', timeout: number, signal: AbortSignal | undefined, late: string, before?: number | null): Promise<T> {
  return waitFor(
    profile,
    async () => {
      if (before !== undefined && !loadedSince(await pageState(profile), before)) return null;
      const url = (await windowInfo(profile)).url ?? '';
      return wanted(url) || null;
    },
    { timeout, every: 500, signal, late }
  );
}

/** Shows the account's window at the site's home page, for the person to look or do what the site asks. */
export async function showSiteWindow(site: SiteFlow, secrets: Record<string, string>): Promise<void> {
  const profile = profileOf(site, secrets);
  await openWindow(profile, site.network, site.home, { show: true, title: site.name });
}
