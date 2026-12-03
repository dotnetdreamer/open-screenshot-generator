// X through the person's own signed-in x.com, in a window of the app
// (social_web.rs), for people who'd rather not have an X developer account:
// no API plan to pay for. The person signs in once; each post then goes out
// from a hidden window with that sign-in, the way they would post it: a click
// in the post box, the words typed, the pictures or video put in X's own file
// box, Post pressed. The id of the new post comes from X's own "Your post was
// sent" link, or else from the account's timeline.
//
// X runs as it would in any browser. Nothing is injected into its pages: the
// app watches the sign-in through the window's cookies and reads pages with a
// reader that only looks (reader.ts), and everything it does goes in through
// the browser's own input. That's on Windows for now (window.ts,
// siteSignInWorksHere). What every network's site shares is in site.ts.
//
// Threads and follow-ups press Reply under the post on its own page. Check
// again, Analytics and plugs read the account's own timeline. What the window
// can't do yet: who can reply, communities, and descriptions of pictures.
// Those need the X API.
//
// The account's details say auth 'browser'. Its secrets hold one thing, the
// profile (the window's browser storage on this computer), so the sign-in
// never leaves this computer and never syncs.

import { SocialSendError, type ConnectedAccount, type ConnectorContext, type Published, type RemotePost, type UploadFile } from '../connectors/types';
import type { Box, PageArticle, PageProfile, PageState } from './protocol';
import { act, read, sleep, unstage, waitFor, WindowClosedError } from './window';
import { timeOfId } from './reader';
import {
  addressAfter,
  checkSignIn,
  connectInWindow,
  goTo as goToPage,
  hasWords,
  holdsWords,
  inWindow as inSiteWindow,
  lookIn,
  pageReady as sitePageReady,
  pageState,
  plainWords,
  press,
  profileOf as siteProfileOf,
  putFiles,
  reachesBack,
  readyToPress,
  setWords,
  showSiteWindow,
  stageMedia,
  waitForFiles,
  type Account,
  type Expected,
  type SiteFlow,
} from './site';

export { comparableWords, plainWords } from './site';

const SIGN_IN = 'https://x.com/i/flow/login';
const COMPOSE = 'https://x.com/compose/post';

export function postUrl(handle: string, id: string): string {
  return handle ? `https://x.com/${handle}/status/${id}` : `https://x.com/i/status/${id}`;
}

const pathOf = (url: string) => {
  try {
    return new URL(url).pathname.replace(/\/+$/, '').toLowerCase();
  } catch {
    return '';
  }
};

/** Whether the page at `current` is the one `wanted` asked for. X sends /i/status/<id> on to /<handle>/status/<id>. */
export function samePage(current: string, wanted: string): boolean {
  const here = pathOf(current);
  const there = pathOf(wanted);
  const status = /\/status\/(\d+)$/.exec(there);
  return status ? here.endsWith(`/status/${status[1]}`) : here === there;
}

export const X_SITE: SiteFlow = { network: 'x', name: 'X', home: 'https://x.com/home', signIn: SIGN_IN, samePage };

const profileOf = (secrets: Record<string, string>) => siteProfileOf(X_SITE, secrets);
const articlesOf = async (profile: string) => (await read<PageArticle[]>(profile, { q: 'articles' })) ?? [];
const pageReady = (profile: string, ready: Parameters<typeof sitePageReady>[2], signal: AbortSignal | undefined, late: string) => sitePageReady(X_SITE, profile, ready, signal, late);
const goTo = (profile: string, url: string, title: string, signal?: AbortSignal) => goToPage(X_SITE, profile, url, title, signal);
const inWindow = <T>(profile: string, title: string, url: string, work: () => Promise<T>, posting?: { account: Account; signal?: AbortSignal }) => inSiteWindow(X_SITE, profile, title, url, work, posting);

async function addFiles(profile: string, media: UploadFile[], context: ConnectorContext): Promise<void> {
  const paths = await stageMedia(profile, media, context);
  // The post box's own file box, by its exact place on the page: X keeps a hidden window with another one.
  await putFiles(X_SITE, profile, paths);
  await waitForFiles(X_SITE, profile, media, context);
}

/**
 * Looks on the account's own timeline for the post a send made: the
 * account's own, made since `after` by X's clock, with these words and the
 * same links (madeSince). X lists posts and replies on two tabs, and both are
 * read. The post is the answer only when it is the one that would do among
 * all the account made since `after`: each tab read until X stopped loading,
 * back past `after` or to the end of its list. "Not there" needs each tab to
 * reach back. Anything less, or two that would do, is 'unknown'. With
 * `tries`, looks again a few seconds apart, for a post X is still putting up.
 */
async function lookOnTimeline(profile: string, account: Account, text: string, after: number, signal?: AbortSignal, tries = 1): Promise<Published | null | 'unknown'> {
  if (!hasWords(text)) return 'unknown';
  const mine = (post: PageArticle) => own(post, account);
  let answer: Published | null | 'unknown' = 'unknown';
  for (let attempt = 0; attempt < tries; attempt += 1) {
    if (attempt > 0) await sleep(4000, signal);
    // "Not there" needs both tabs to reach back past the send with the account's own posts. A post by
    // someone else (one it reposted, or the one a reply answers) says nothing about how far back the
    // account's own were read.
    let reachedBack = true;
    // A post found is the only one that would do once both tabs hold all the account made since: each
    // reaches back, or ends.
    let whole = true;
    const seen = new Map<string, PageArticle>();
    for (const tab of ['', '/with_replies']) {
      // Loaded afresh each time, so a post just made shows.
      await goTo(profile, `https://x.com/${account.handle}${tab}`, 'Checking X', signal);
      // Posts holds the post, or the one a follow-up answers: shown empty, it didn't load. Replies is empty until the
      // account first replies.
      const listed = await readTimeline(profile, account, (posts) => reachesBack(posts, after, mine), 4, signal, tab !== '');
      for (const [id, post] of listed.posts) seen.set(id, post);
      const back = reachesBack([...listed.posts.values()], after, mine);
      // A tab still loading when the wait ran out may show another post a moment later: it proves nothing.
      if (!listed.settled || !back) reachedBack = false;
      if (!listed.settled || !(back || listed.ended)) whole = false;
    }
    // Both tabs together for the post itself.
    const found = lookIn([...seen.values()], text, after, mine, { ended: true });
    if (found && found !== 'unknown') {
      if (whole) return { remoteId: found.id, url: postUrl(account.handle, found.id) };
      answer = 'unknown';
      continue;
    }
    answer = found === 'unknown' || !reachedBack ? 'unknown' : null;
  }
  return answer;
}

/** Presses Post and reads what X says. From the press on, anything unclear means the post may be there. */
async function pressPost(profile: string, account: Account, text: string, media: UploadFile[], context: ConnectorContext): Promise<Published> {
  const ready = (state: PageState | null, button: Box | null) => {
    if (!button?.found || state?.postButton !== 'enabled') throw new SocialSendError("X's Post button stayed off. The app tries again in a few minutes", { retry: true });
    // Not under a banner or a prompt: a click there must land on Post, or nothing is pressed.
    if (!button.inView || !button.clear) throw new SocialSendError("Something of X's covers its Post button. Click Open X in Accounts and close what X shows", { retry: true });
    holdsWords(X_SITE, state, text);
  };
  const earlier = (await readyToPress(profile, ready)).state.toast?.status ?? '';
  const pressedAt = Date.now();
  await context.createSending?.();
  // Read again once that's written: words X put back meanwhile stop the post.
  const { state: before, button } = await readyToPress(profile, ready);
  // The compose window closes once X has made the post; a post's own reply box empties instead.
  const inDialog = before.inDialog;
  try {
    await act(profile, [{ do: 'click', x: button.x, y: button.y }]);
    const video = media.some((file) => file.kind === 'video');
    // Since when X has kept the words in the box with Post on again: how it says no.
    let keptSince = 0;
    const outcome = await waitFor(
      profile,
      async (): Promise<{ id: string } | { refused: string } | { gone: true } | null> => {
        const state = await pageState(profile);
        if (!state) return null;
        // X's link to the new post: this account's, and made after Post was pressed (give or take a clock's error).
        const link = state.toast;
        if (link?.status && link.status !== earlier && /^\/(i|[A-Za-z0-9_]{1,15})\/status\//.test(link.href) && (link.href.startsWith('/i/') || link.href.toLowerCase().startsWith(`/${account.handle.toLowerCase()}/`)) && timeOfId(link.status) >= pressedAt - 5 * 60_000) {
          return { id: link.status };
        }
        // Sent without a link to the post (the window closed, or X emptied the box): it is looked for on the timeline.
        const sent = (inDialog && !state.inDialog) || (!plainWords(state.text) && state.attached === 0);
        if (sent && Date.now() - pressedAt > 2500) return { gone: true };
        // Kept with the words and Post on again, for long enough that it isn't still sending: X said no.
        const kept = state.composer && state.inDialog === inDialog && state.postButton === 'enabled' && plainWords(state.text) === plainWords(text);
        if (!kept) {
          keptSince = 0;
          return null;
        }
        keptSince ||= Date.now();
        return Date.now() - keptSince > 15_000 ? { refused: state.alerts[0] || state.toast?.text || 'X kept the post in its box' } : null;
      },
      { timeout: video ? 5 * 60_000 : 2 * 60_000, every: 600, late: 'timeout' }
    ).catch((error) => {
      if (error instanceof SocialSendError && error.message === 'timeout') return { gone: true } as const;
      throw error;
    });
    if ('id' in outcome) return { remoteId: outcome.id, url: postUrl(account.handle, outcome.id) };
    if ('refused' in outcome) throw new SocialSendError(`X didn't post it: ${outcome.refused}`, { unsure: false });
    const found = await lookOnTimeline(profile, account, text, pressedAt, context.signal, 3);
    if (found && found !== 'unknown') return found;
    throw new SocialSendError("X didn't show the post after Post was pressed, so it may be there", { unsure: true });
  } catch (error) {
    if (error instanceof SocialSendError && (error.unsure || /^X didn't post it/.test(error.message))) throw error;
    throw new SocialSendError('The X window stopped before X confirmed the post, so it may be there', { unsure: true });
  }
}

export interface WindowPost {
  account: Account;
  secrets: Record<string, string>;
  text: string;
  media: UploadFile[];
}

/** A post, or with `replyTo` a reply under that post, from the account's window. */
export async function publishInWindow(request: WindowPost, context: ConnectorContext, replyTo?: string): Promise<Published> {
  const profile = profileOf(request.secrets);
  const { account } = request;
  if (replyTo && !/^\d{1,19}$/.test(replyTo)) throw new SocialSendError("The post to reply under isn't an X post");
  const url = replyTo ? `https://x.com/i/status/${replyTo}` : COMPOSE;
  return inWindow(profile, replyTo ? 'Replying on X' : 'Posting to X', url, async () => {
    try {
      await checkSignIn(X_SITE, profile, account);
      if (replyTo) {
        // A post's own page has its reply box under it: that's where a follow-up is written.
        await waitFor(profile, async () => ((await articlesOf(profile)).some((post) => post.id === replyTo) ? true : null), {
          timeout: 45_000,
          signal: context.signal,
          late: "The post to reply under didn't show on X. The app tries again in a few minutes",
          retry: true,
        });
        await pageReady(profile, (state) => state.composer, context.signal, "X's reply box didn't show in time. The app tries again in a few minutes");
      } else {
        await pageReady(profile, (state) => state.composer && state.inDialog, context.signal, "X's post box didn't open in time. The app tries again in a few minutes");
      }
      await setWords(X_SITE, profile, request.text, context.signal);
      if (request.media.length > 0) await addFiles(profile, request.media, context);
      return await pressPost(profile, account, request.text, request.media, context);
    } catch (error) {
      if (error instanceof WindowClosedError) throw new SocialSendError('The X window closed before the post was ready. The app tries again in a few minutes', { retry: true });
      throw error;
    } finally {
      await unstage(profile).catch(() => {});
    }
  }, { account, signal: context.signal });
}

/** Reposts a post from the account's window. */
export async function repostInWindow(account: Account, secrets: Record<string, string>, target: Published, context: ConnectorContext): Promise<void> {
  const profile = profileOf(secrets);
  if (!/^\d{1,19}$/.test(target.remoteId)) throw new SocialSendError("That isn't an X post");
  await inWindow(profile, 'Reposting on X', `https://x.com/i/status/${target.remoteId}`, async () => {
    await checkSignIn(X_SITE, profile, account);
    await pageReady(profile, () => true, context.signal, "X's page didn't open in time. The app tries again in a few minutes");
    const post = await waitFor(profile, async () => (await articlesOf(profile)).find((article) => article.id === target.remoteId) ?? null, {
      timeout: 45_000,
      signal: context.signal,
      late: "The post didn't show on X. The app tries again in a few minutes",
      retry: true,
    });
    if (post.reposted) return;
    if (!(await press(profile, 'repost', target.remoteId))) throw new SocialSendError("X's Repost button isn't on the page. The app tries again in a few minutes", { retry: true });
    await waitFor(profile, async () => (await press(profile, 'repost-confirm')) || null, { timeout: 10_000, late: "X's Repost menu didn't open. The app tries again in a few minutes", retry: true });
    await context.createSending?.();
    await waitFor(profile, async () => ((await articlesOf(profile)).find((article) => article.id === target.remoteId)?.reposted ? true : null), {
      timeout: 30_000,
      late: "X didn't show the repost in time, so it may be there",
      unsure: true,
    }).catch((error) => {
      throw error instanceof SocialSendError && error.unsure ? error : new SocialSendError("X didn't confirm the repost, so it may be there", { unsure: true });
    });
  }, { account, signal: context.signal });
}

// Reading the account's posts back

/** How long a timeline must show nothing new before what it shows counts as loaded, and the most it's waited for. */
const QUIET = 3000;
const QUIET_AT_MOST = 12_000;

/**
 * The posts the timeline on screen shows, in the order it lists them,
 * scrolling down until `enough` or `pages` run out. After the first posts and
 * after each scroll, the list is read until it has shown nothing new for
 * QUIET with X's spinner gone (loadingMore), as X fills a page in over a few
 * seconds. Once `enough` holds, one more page is read: a page can end on a
 * post the account answered, with its reply still below. `settled` is false
 * when a read ran out of time (QUIET_AT_MOST) with X still loading or posts
 * still coming: then what the timeline shows may not be all it has. `ended`
 * when the page ends there: two scrolls in a row brought nothing, or with
 * `emptyEnds` no post showed at all, and either way X shows no spinner, the
 * page is at its bottom and nothing is over it (PageState.loadingMore,
 * atBottom, covered: a dialog over a page never lets it move). The timeline
 * is then all the account has (or X stopped giving more). A tab that can't
 * be empty when the post is there (Posts) leaves `emptyEnds` off: nothing on
 * it proves nothing.
 */
async function readTimeline(profile: string, account: Account, enough: (posts: PageArticle[]) => boolean, pages: number, signal?: AbortSignal, emptyEnds = false): Promise<{ posts: Map<string, PageArticle>; settled: boolean; ended: boolean }> {
  await checkSignIn(X_SITE, profile, account);
  const state = await pageReady(profile, () => true, signal, "X's page didn't open in time. Try again in a few minutes");
  const seen = new Map<string, PageArticle>();
  let settled = true;
  const collect = async () => {
    const before = seen.size;
    for (const post of await articlesOf(profile)) seen.set(post.id, post);
    return seen.size - before;
  };
  /** Reads the list until it has shown nothing new, and no spinner, for QUIET (at most QUIET_AT_MOST), and says how many posts came. */
  const settle = async () => {
    let added = 0;
    const end = Date.now() + QUIET_AT_MOST;
    let lastNew = Date.now();
    while (Date.now() - lastNew < QUIET) {
      if (Date.now() >= end) {
        settled = false;
        break;
      }
      await sleep(500, signal);
      const now = await collect();
      added += now;
      if (now > 0 || (await pageState(profile))?.loadingMore) lastNew = Date.now();
    }
    return added;
  };
  // A profile with no posts never shows one: after a while, none is the answer.
  const any = await waitFor(profile, async () => ((await collect()) > 0 ? true : null), { timeout: 20_000, signal, late: 'none' }).catch((error) => {
    if (!(error instanceof SocialSendError && error.message === 'none')) throw error;
    return false;
  });
  if (any) await settle();
  let still = 0;
  let more = 1;
  for (let page = 1; seen.size > 0; page += 1) {
    if (enough([...seen.values()])) {
      if (more === 0) break;
      more -= 1;
    } else if (page >= pages) {
      break;
    }
    await act(profile, [{ do: 'wheel', x: state.width / 2, y: state.height / 2, dy: Math.round(state.height * 0.9) }]);
    if ((await settle()) === 0) {
      still += 1;
      if (still >= 2) break;
    } else {
      still = 0;
    }
  }
  const last = (any ? still >= 2 : emptyEnds) ? await pageState(profile) : null;
  return { posts: seen, settled, ended: last?.atBottom === true && !last.covered && !last.loadingMore };
}

function own(post: PageArticle, account: Account): boolean {
  return post.handle.toLowerCase() === account.handle.toLowerCase();
}

function remoteOf(post: PageArticle, handle: string): RemotePost {
  return {
    remoteId: post.id,
    url: postUrl(handle, post.id),
    text: post.text,
    postedAt: post.postedAt || Date.now(),
    thumb: post.thumb,
    views: post.views,
    likes: post.likes,
    comments: post.replies,
    reposts: post.reposts,
  };
}

/** The account's own posts since `since`, with their numbers. */
export async function recentInWindow(account: Account, secrets: Record<string, string>, since: number, context: ConnectorContext): Promise<RemotePost[]> {
  const profile = profileOf(secrets);
  return inWindow(profile, 'Reading X', `https://x.com/${account.handle}`, async () => {
    const { posts: seen } = await readTimeline(profile, account, (posts) => posts.some((post) => !post.pinned && post.postedAt < since), 12, context.signal);
    return [...seen.values()].filter((post) => own(post, account) && post.postedAt >= since).map((post) => remoteOf(post, account.handle));
  });
}

/**
 * The numbers of posts made here: from the account's posts, then its replies
 * (X lists them on two tabs), then each one still missing from its own page
 * (up to 10).
 */
export async function statsInWindow(account: Account, secrets: Record<string, string>, posts: Published[], context: ConnectorContext): Promise<RemotePost[]> {
  const profile = profileOf(secrets);
  const ids = [...new Set(posts.map((post) => post.remoteId).filter((id) => /^\d{1,19}$/.test(id)))];
  if (ids.length === 0) return [];
  return inWindow(profile, 'Reading X', `https://x.com/${account.handle}`, async () => {
    const { posts: seen } = await readTimeline(profile, account, (found) => ids.every((id) => found.some((post) => post.id === id)), 4, context.signal);
    if (!ids.every((id) => seen.has(id))) {
      await goTo(profile, `https://x.com/${account.handle}/with_replies`, 'Reading X', context.signal);
      for (const [id, post] of (await readTimeline(profile, account, (found) => ids.every((wanted) => seen.has(wanted) || found.some((post) => post.id === wanted)), 4, context.signal)).posts) seen.set(id, post);
    }
    const out = ids.flatMap((id) => {
      const post = seen.get(id);
      return post ? [remoteOf(post, account.handle)] : [];
    });
    for (const id of ids.filter((wanted) => !seen.has(wanted)).slice(0, 10)) {
      await goTo(profile, `https://x.com/i/status/${id}`, 'Reading X', context.signal).catch(() => {});
      const post = await waitFor(profile, async () => (await articlesOf(profile)).find((article) => article.id === id) ?? null, {
        timeout: 30_000,
        signal: context.signal,
        late: 'missing',
      }).catch(() => null);
      if (post) out.push(remoteOf(post, account.handle));
    }
    return out;
  });
}

export async function followersInWindow(account: Account, secrets: Record<string, string>, context: ConnectorContext): Promise<number | null> {
  const profile = profileOf(secrets);
  return inWindow(profile, 'Reading X', `https://x.com/${account.handle}`, async () => {
    await checkSignIn(X_SITE, profile, account);
    const found = await waitFor(profile, async () => {
      const page = await read<PageProfile>(profile, { q: 'profile', handle: account.handle });
      return page?.found && page.followers !== undefined ? page : null;
    }, { timeout: 30_000, signal: context.signal, late: "X's profile page didn't open in time. Try again in a few minutes", retry: true });
    return found.followers ?? null;
  });
}

/**
 * Check again: looks for a post with these words made after `after`, among
 * the account's posts and replies. 'unknown' when the posts seen don't reach
 * back that far, so not finding it proves nothing.
 */
export async function findInWindow(account: Account, secrets: Record<string, string>, text: string, after: number, context: ConnectorContext): Promise<Published | null | 'unknown'> {
  if (!hasWords(text)) return 'unknown';
  const profile = profileOf(secrets);
  return inWindow(profile, 'Checking X', `https://x.com/${account.handle}`, () => lookOnTimeline(profile, account, text, after, context.signal));
}

/** X's own pages, never an account's handle. */
const NOT_HANDLES = new Set(['i', 'home', 'explore', 'notifications', 'messages', 'settings', 'compose', 'search', 'login', 'logout', 'signup', 'account', 'tos', 'privacy', 'intent', 'share', 'jobs', 'premium', 'verified']);

/** The handle in a profile page's address, x.com/<handle>. */
export function handleIn(url: string | null | undefined): string {
  const match = /^https:\/\/(?:mobile\.)?(?:x|twitter)\.com\/([A-Za-z0-9_]{1,15})\/?(?:[?#]|$)/.exec(url ?? '');
  return match && !NOT_HANDLES.has(match[1].toLowerCase()) ? match[1] : '';
}

/**
 * Who the window is signed in as. The id is the cookie's; the handle is where
 * X sends x.com/i/user/<id>, read from the window's address, not the page;
 * the name and picture are the profile page's, when it shows them.
 */
async function whoIs(profile: string, userId: string, signal?: AbortSignal): Promise<{ handle: string; name: string; avatar?: string }> {
  const handle = await addressAfter(X_SITE, profile, `https://x.com/i/user/${userId}`, 'Sign in to X', handleIn, 30_000, signal, "X didn't say which account this is");
  const page = await waitFor(profile, async () => {
    const found = await read<PageProfile>(profile, { q: 'profile', handle });
    return found && (found.found || found.avatar) ? found : null;
  }, { timeout: 10_000, signal, late: 'no profile' }).catch(() => null);
  return { handle, name: page?.name || handle, avatar: page?.avatar };
}

/**
 * Opens X in a window of the app for the person to sign in, and connects the
 * account once they have (site.ts connectInWindow). With `given`, the
 * account's own window signs in again.
 */
export async function connectXInWindow(context: ConnectorContext, given?: string, expected?: Expected): Promise<ConnectedAccount> {
  return connectInWindow(
    X_SITE,
    context,
    {
      signedIn: (session) => session.signedIn && !!session.userId,
      identify: async (profile, session, signal) => {
        const user = await whoIs(profile, session.userId, signal);
        return { remoteId: session.userId, handle: user.handle, name: user.name, avatar: user.avatar };
      },
    },
    given,
    expected
  );
}

/** Shows the account's window at X's home page, for the person to look or do what X asks. */
export async function showXWindow(secrets: Record<string, string>): Promise<void> {
  await showSiteWindow(X_SITE, secrets);
}
