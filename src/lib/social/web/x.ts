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
// siteSignInWorksHere).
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
import type { SocialAccount } from '../types';
import type { Box, BoxTarget, PageArticle, PageProfile, PageState } from './protocol';
import { act, closeWindow, forgetProfile, isProfile, newProfile, openWindow, read, signedIn, sleep, stageFile, unstage, waitFor, windowInfo, withProfile, WindowClosedError } from './window';
import { timeOfId } from './reader';

const HOME = 'https://x.com/home';
const SIGN_IN = 'https://x.com/i/flow/login';
const COMPOSE = 'https://x.com/compose/post';
const NO_BREAK = String.fromCharCode(0xa0);
const ZERO_WIDTH = String.fromCharCode(0x200b);
const ELLIPSIS = String.fromCharCode(0x2026);

type Account = Pick<SocialAccount, 'handle' | 'remoteId' | 'details'>;

export function postUrl(handle: string, id: string): string {
  return handle ? `https://x.com/${handle}/status/${id}` : `https://x.com/i/status/${id}`;
}

function profileOf(secrets: Record<string, string>): string {
  const profile = secrets.profile;
  if (!isProfile(profile)) throw new SocialSendError('Sign in to X again from Accounts: the sign-in on this computer is missing', { signIn: true });
  return profile;
}

const pageState = (profile: string) => read<PageState>(profile, { q: 'state' });
const boxOf = (profile: string, target: BoxTarget, id?: string) => read<Box>(profile, { q: 'box', target, id });
const articlesOf = async (profile: string) => (await read<PageArticle[]>(profile, { q: 'articles' })) ?? [];

/** Words made comparable the way X's post box shows them: plain spaces, no spaces at line ends. */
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
 * A post's words as compared with one on X's page: links out (the page shows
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

/** Signed in, as this account, and nothing X wants checked first. Reads the cookies, then the page. */
async function checkSignIn(profile: string, account: Account): Promise<void> {
  const session = await signedIn(profile, 'x');
  if (!session.signedIn) throw new SocialSendError(`X signed @${account.handle} out on this computer. Sign in again from Accounts`, { signIn: true });
  const id = account.details.userId || account.remoteId;
  if (session.userId && id && session.userId !== id) throw new SocialSendError(`The X window is signed in to another account. Sign in to @${account.handle} again from Accounts`, { signIn: true });
}

/** Waits for the page to be ready for the work, or to show it can't be. */
async function pageReady(profile: string, ready: (state: PageState) => boolean, signal: AbortSignal | undefined, late: string): Promise<PageState> {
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
  if (found.locked) throw new SocialSendError('X wants you to check the account before it posts again. Click Open X in Accounts and do what X asks', { signIn: true });
  if (found.signedIn === false) throw new SocialSendError('X signed this account out on this computer. Sign in again from Accounts', { signIn: true });
  return found;
}

/**
 * Presses what `target` names. One out of sight, or under something of X's
 * (a cookie banner along the bottom, a prompt), is scrolled up the page
 * first. Never presses what a click would land on instead: false when the
 * target isn't there or stays covered.
 */
async function press(profile: string, target: BoxTarget, id?: string): Promise<boolean> {
  let found = await boxOf(profile, target, id);
  if (!found?.found) return false;
  for (let attempt = 0; attempt < 2 && !(found?.inView && found.clear); attempt += 1) {
    const state = await pageState(profile);
    // Up near the top, where banners and prompts don't sit.
    await act(profile, [{ do: 'wheel', x: (state?.width ?? 1000) / 2, y: (state?.height ?? 760) / 2, dy: Math.round(found!.y - 220) }, { do: 'pause', ms: 500 }]);
    found = await boxOf(profile, target, id);
    if (!found?.found) return false;
  }
  if (!found.inView || !found.clear) return false;
  await act(profile, [{ do: 'click', x: found.x, y: found.y }]);
  return true;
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

/**
 * Sends the window to `url` and waits until it's there. Until the new page
 * takes over, reads still see the old one, so nothing is read before.
 */
async function goTo(profile: string, url: string, title: string, signal?: AbortSignal): Promise<void> {
  await openWindow(profile, 'x', url, { show: false, title });
  await waitFor(
    profile,
    async () => {
      const state = await pageState(profile);
      // A sign-in page or a locked account is for pageReady to say.
      return state && ((samePage(state.url, url) && state.ready !== 'loading') || state.signedIn === false || state.locked) ? true : null;
    },
    { timeout: 30_000, every: 300, signal, late: "X's page didn't open in time. The app tries again in a few minutes", retry: true }
  );
}

/**
 * Work in the profile's window, opened hidden at `url`. A window the person
 * has on screen is used as it is and stays open; one opened for the work
 * closes after it.
 */
async function inWindow<T>(profile: string, title: string, url: string, work: () => Promise<T>): Promise<T> {
  return withProfile(profile, async () => {
    const before = await windowInfo(profile).catch(() => ({ open: false, visible: false, url: null }));
    try {
      await goTo(profile, url, title);
      return await work();
    } finally {
      if (!before.visible) await closeWindow(profile).catch(() => {});
    }
  });
}

async function typeWords(profile: string, text: string, signal?: AbortSignal): Promise<void> {
  const wanted = plainWords(text);
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const before = await pageState(profile);
    if (!(await press(profile, 'editor'))) throw new SocialSendError("X's post box isn't on the page. The app tries again in a few minutes", { retry: true });
    // Whatever is in the box goes first, so the words aren't added to something else.
    if (attempt > 0 || before?.text.trim()) await act(profile, [{ do: 'key', key: 'select-all' }, { do: 'key', key: 'backspace' }, { do: 'pause', ms: 200 }]);
    await act(profile, [{ do: 'text', text }]);
    const end = Date.now() + 5000;
    while (Date.now() < end) {
      await sleep(250, signal);
      const state = await pageState(profile).catch(() => null);
      if (state && plainWords(state.text) === wanted) return;
    }
  }
  throw new SocialSendError("X's post box didn't take the words. The app tries again in a few minutes", { retry: true });
}

/** How long X may take to take the files: a slow line sends about 50 kB a second. */
function uploadWait(bytes: number): number {
  return Math.min(30 * 60_000, 90_000 + Math.ceil(bytes / 50_000) * 1000);
}

const EXTENSIONS: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'video/mp4': 'mp4', 'video/quicktime': 'mov' };

async function addFiles(profile: string, media: UploadFile[], context: ConnectorContext): Promise<void> {
  const paths: string[] = [];
  for (const [index, file] of media.entries()) {
    const extension = EXTENSIONS[file.type] ?? (file.kind === 'video' ? 'mp4' : 'jpg');
    paths.push(await stageFile(profile, file.blob, `${index + 1}-${file.kind}.${extension}`));
    context.progress?.(((index + 1) / media.length) * 0.3);
  }
  // The post box's own file box, by its exact place on the page: X keeps a hidden window with another one.
  const box = await read<{ selector: string }>(profile, { q: 'file-box' });
  if (!box?.selector) throw new SocialSendError("X's post box has no place for pictures right now. The app tries again in a few minutes", { retry: true });
  await act(profile, [{ do: 'files', selector: box.selector, paths }]);
  const bytes = media.reduce((total, file) => total + file.blob.size, 0);
  const started = Date.now();
  await waitFor(
    profile,
    async () => {
      const state = await pageState(profile);
      if (!state) return null;
      context.progress?.(0.3 + Math.min(0.6, ((Date.now() - started) / uploadWait(bytes)) * 0.6));
      if (state.attached > 0 && !state.uploading && state.postButton === 'enabled') return state;
      // X said why it didn't take them, and nothing is on its way.
      const said = state.toast?.text || state.alerts[0];
      if (state.attached === 0 && !state.uploading && said && Date.now() - started > 6000) throw new SocialSendError(`X didn't take the files: ${said}`);
      return null;
    },
    { timeout: uploadWait(bytes), every: 1000, signal: context.signal, late: "X didn't finish taking the pictures or video in time. The app tries again in a few minutes", retry: true }
  );
}

/**
 * Looks on the account's own timeline for a post with these words, made since
 * `after`. With `tries`, looks again a few seconds apart, for a post X is
 * still putting up.
 */
async function lookOnTimeline(profile: string, account: Account, text: string, after: number, signal?: AbortSignal, tries = 1): Promise<Published | null | 'unknown'> {
  const wanted = comparableWords(text);
  if (!wanted) return 'unknown';
  let answer: Published | null | 'unknown' = 'unknown';
  for (let attempt = 0; attempt < tries; attempt += 1) {
    if (attempt > 0) await sleep(4000, signal);
    // X lists an account's posts and its replies on two tabs, so both are read. "Not there" needs both
    // to reach back past the send without it; anything less proves nothing.
    let reachedBack = true;
    for (const tab of ['', '/with_replies']) {
      // Loaded afresh each time, so a post just made shows.
      await goTo(profile, `https://x.com/${account.handle}${tab}`, 'Checking X', signal);
      const seen = await readTimeline(profile, account, (posts) => posts.some((post) => !post.pinned && post.postedAt < after - 60_000), 4, signal);
      const match = [...seen.values()].find((post) => own(post, account) && post.postedAt >= after - 60_000 && comparableWords(post.text) === wanted);
      if (match) return { remoteId: match.id, url: postUrl(account.handle, match.id) };
      if (![...seen.values()].some((post) => !post.pinned && post.postedAt && post.postedAt < after - 60_000)) reachedBack = false;
    }
    answer = reachedBack ? null : 'unknown';
  }
  return answer;
}

/** Presses Post and reads what X says. From the press on, anything unclear means the post may be there. */
async function pressPost(profile: string, account: Account, text: string, media: UploadFile[], context: ConnectorContext): Promise<Published> {
  const before = await pageState(profile);
  const earlier = before?.toast?.status ?? '';
  const button = await boxOf(profile, 'post');
  if (!button?.found || before?.postButton !== 'enabled') throw new SocialSendError("X's Post button stayed off. The app tries again in a few minutes", { retry: true });
  // Not under a banner or a prompt: a click there must land on Post, or nothing is pressed.
  if (!button.inView || !button.clear) throw new SocialSendError("Something of X's covers its Post button. Click Open X in Accounts and close what X shows", { retry: true });
  // The compose window closes once X has made the post; a post's own reply box empties instead.
  const inDialog = before.inDialog;
  const pressedAt = Date.now();
  context.createSending?.();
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
      await checkSignIn(profile, account);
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
      if (request.text.trim()) await typeWords(profile, request.text, context.signal);
      if (request.media.length > 0) await addFiles(profile, request.media, context);
      return await pressPost(profile, account, request.text, request.media, context);
    } catch (error) {
      if (error instanceof WindowClosedError) throw new SocialSendError('The X window closed before the post was ready. The app tries again in a few minutes', { retry: true });
      throw error;
    } finally {
      await unstage(profile).catch(() => {});
    }
  });
}

/** Reposts a post from the account's window. */
export async function repostInWindow(account: Account, secrets: Record<string, string>, target: Published, context: ConnectorContext): Promise<void> {
  const profile = profileOf(secrets);
  if (!/^\d{1,19}$/.test(target.remoteId)) throw new SocialSendError("That isn't an X post");
  await inWindow(profile, 'Reposting on X', `https://x.com/i/status/${target.remoteId}`, async () => {
    await checkSignIn(profile, account);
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
    context.createSending?.();
    await waitFor(profile, async () => ((await articlesOf(profile)).find((article) => article.id === target.remoteId)?.reposted ? true : null), {
      timeout: 30_000,
      late: "X didn't show the repost in time, so it may be there",
      unsure: true,
    }).catch((error) => {
      throw error instanceof SocialSendError && error.unsure ? error : new SocialSendError("X didn't confirm the repost, so it may be there", { unsure: true });
    });
  });
}

// Reading the account's posts back

/** The posts the timeline on screen shows, scrolling down until `enough` or `pages` run out. */
async function readTimeline(profile: string, account: Account, enough: (posts: PageArticle[]) => boolean, pages: number, signal?: AbortSignal): Promise<Map<string, PageArticle>> {
  await checkSignIn(profile, account);
  const state = await pageReady(profile, () => true, signal, "X's page didn't open in time. Try again in a few minutes");
  const seen = new Map<string, PageArticle>();
  const collect = async () => {
    const before = seen.size;
    for (const post of await articlesOf(profile)) seen.set(post.id, post);
    return seen.size - before;
  };
  // A profile with no posts never shows one: after a while, none is the answer.
  await waitFor(profile, async () => ((await collect()) > 0 ? true : null), { timeout: 20_000, signal, late: 'none' }).catch((error) => {
    if (!(error instanceof SocialSendError && error.message === 'none')) throw error;
  });
  let still = 0;
  for (let page = 1; page < pages && seen.size > 0 && !enough([...seen.values()]); page += 1) {
    await act(profile, [{ do: 'wheel', x: state.width / 2, y: state.height / 2, dy: Math.round(state.height * 0.9) }]);
    await sleep(1500, signal);
    if ((await collect()) === 0) {
      still += 1;
      if (still >= 2) break;
    } else {
      still = 0;
    }
  }
  return seen;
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
    const seen = await readTimeline(profile, account, (posts) => posts.some((post) => !post.pinned && post.postedAt < since), 12, context.signal);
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
    const seen = await readTimeline(profile, account, (found) => ids.every((id) => found.some((post) => post.id === id)), 4, context.signal);
    if (!ids.every((id) => seen.has(id))) {
      await goTo(profile, `https://x.com/${account.handle}/with_replies`, 'Reading X', context.signal);
      for (const [id, post] of await readTimeline(profile, account, (found) => ids.every((wanted) => seen.has(wanted) || found.some((post) => post.id === wanted)), 4, context.signal)) seen.set(id, post);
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
    await checkSignIn(profile, account);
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
  if (!comparableWords(text)) return 'unknown';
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
  await openWindow(profile, 'x', `https://x.com/i/user/${userId}`, { show: false, title: 'Sign in to X' });
  const handle = await waitFor(profile, async () => handleIn((await windowInfo(profile)).url), {
    timeout: 30_000,
    every: 500,
    signal,
    late: "X didn't say which account this is",
  });
  const page = await waitFor(profile, async () => {
    const found = await read<PageProfile>(profile, { q: 'profile', handle });
    return found && (found.found || found.avatar) ? found : null;
  }, { timeout: 10_000, signal, late: 'no profile' }).catch(() => null);
  return { handle, name: page?.name || handle, avatar: page?.avatar };
}

/**
 * A window the person signed in to, kept when connecting stopped after the
 * sign-in, so the next try uses it and they don't sign in twice.
 */
const PENDING = 'osg-social-web-signed-in:x';

function pendingProfile(): string | null {
  try {
    const value = localStorage.getItem(PENDING);
    return isProfile(value) ? value : null;
  } catch {
    return null;
  }
}

function setPending(profile: string | null): void {
  try {
    if (profile) localStorage.setItem(PENDING, profile);
    else localStorage.removeItem(PENDING);
  } catch {
    // No storage: the next try signs in again.
  }
}

/** The profile a stopped connect kept, which no account uses yet. Never delete it as unused. */
export function keptSignIn(): string | null {
  return pendingProfile();
}

/**
 * Opens X in a window of the app for the person to sign in, and connects the
 * account once they have. While they sign in nothing runs in X's page: the
 * window's cookies say when they're in. With `given`, the account's own
 * window signs in again. Otherwise the window a stopped try kept is used, or
 * a new profile is made. A profile that never got signed in to is deleted; one
 * that did is never thrown away.
 */
export async function connectXInWindow(context: ConnectorContext, given?: string): Promise<ConnectedAccount> {
  const kept = isProfile(given) ? null : pendingProfile();
  const profile = isProfile(given) ? given : (kept ?? newProfile());
  let signedInSeen = false;
  try {
    return await withProfile(profile, async () => {
      const reused = isProfile(given) || !!kept;
      await openWindow(profile, 'x', reused ? HOME : SIGN_IN, { show: true, title: 'Sign in to X' });
      // A kept or older window that X signed out of goes to the sign-in page.
      if (reused && !(await signedIn(profile, 'x')).signedIn) await openWindow(profile, 'x', SIGN_IN, { show: true, title: 'Sign in to X' });
      const session = await waitFor(
        profile,
        async () => {
          const found = await signedIn(profile, 'x');
          return found.signedIn && found.userId ? found : null;
        },
        { timeout: 30 * 60_000, every: 1500, signal: context.signal, late: 'The X sign-in took too long. Try again' }
      );
      signedInSeen = true;
      const user = await whoIs(profile, session.userId, context.signal);
      await closeWindow(profile).catch(() => {});
      if (kept === profile) setPending(null);
      return {
        remoteId: session.userId,
        handle: user.handle,
        name: user.name,
        avatar: user.avatar,
        details: { auth: 'browser', userId: session.userId },
        secrets: { profile },
      };
    });
  } catch (error) {
    await closeWindow(profile).catch(() => {});
    if (signedInSeen) {
      // Signed in: the window keeps the sign-in for the next try.
      if (!isProfile(given)) setPending(profile);
      if (error instanceof SocialSendError && error.message === 'Stopped') throw error;
      const said = error instanceof Error && error.message ? error.message.replace(/[.\s]+$/, '') : "X didn't say which account this is";
      throw new SocialSendError(`${said}. Click Sign in to X again: you're still signed in, so it won't ask again`);
    }
    if (!isProfile(given)) {
      await forgetProfile(profile).catch(() => {});
      if (kept === profile) setPending(null);
    }
    if (error instanceof WindowClosedError) throw new SocialSendError('The X window was closed before you signed in');
    throw error;
  }
}

/** Shows the account's window at X's home page, for the person to look or do what X asks. */
export async function showXWindow(secrets: Record<string, string>): Promise<void> {
  const profile = profileOf(secrets);
  await openWindow(profile, 'x', HOME, { show: true, title: 'X' });
}
