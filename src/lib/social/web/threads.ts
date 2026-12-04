// Threads through the person's own signed-in threads.com, in a window of the
// app (social_web.rs): no Meta app, no tester invite. Words, pictures and
// videos. A topic and who can reply still need the Threads API
// (connectors/threads.ts).
//
// A post: Threads' own "post" link (threads.com/intent/post) opens its post
// window over the feed; the words are typed, the files go into its own file
// box, and Post is pressed. Threads says "Posted" with a link to the post;
// failing that, the post is found on the profile by its words. A post's
// shortcode carries the time it was made, so Check again can tell how far
// back it looked.
//
// Built from threads.com as it was in 2025; not yet checked on a live
// account (reader/meta.ts).

import { type SiteConnector } from '../connectors/site';
import { SocialSendError, type ConnectedAccount, type ConnectorContext, type Published, type RemotePost, type UploadFile } from '../connectors/types';
import type { Box, PageArticle, PageProfile, PageState } from './protocol';
import { timeOfCode } from './reader/meta';
import {
  afterRefusal,
  bringIntoView,
  checkSignIn,
  connectInWindow,
  emptyOfFiles,
  goTo,
  hasWords,
  holdsFiles,
  holdsWords,
  inWindow,
  lookIn,
  newToast,
  stateAfter,
  pageReady,
  pageState,
  plainWords,
  PressWords,
  pressWhenThere,
  profileOf as siteProfileOf,
  putFiles,
  readBack,
  readyToPress,
  setWords,
  showSiteWindow,
  stageMedia,
  waitForFiles,
  type Account,
  type Expected,
  type SiteFlow,
} from './site';
import { SITES } from './sites';
import { act, openWindow, read, sleep, unstage, waitFor, WindowClosedError } from './window';

// Its cookie may name no one on threads.com: then a post first checks the profile link Threads' menu shows (isAccount).
const SITE: SiteFlow = { ...SITES.threads, isAccount: (profile, account, signal) => isAccount(profile, account, signal) };
const COMPOSE = 'https://www.threads.com/intent/post';

/**
 * Whether the window is signed in as this account, from the profile link in
 * Threads' own menu (reader/meta.ts, never a feed's), on the page loaded for
 * this, not the one before it.
 */
async function isAccount(profile: string, account: Account, signal?: AbortSignal): Promise<boolean> {
  const handle = await stateAfter(SITE, profile, 'https://www.threads.com/', 'Checking Threads', (state) => state.handle, { timeout: 30_000, signal, late: "Threads didn't say which account this window is signed in to. The app tries again in a few minutes", retry: true });
  return handle.toLowerCase() === account.handle.toLowerCase();
}

const profileOf = (secrets: Record<string, string>) => siteProfileOf(SITE, secrets);
const postsOf = async (profile: string) => (await read<PageArticle[]>(profile, { q: 'articles' })) ?? [];

export function postUrl(handle: string, code: string): string {
  return `https://www.threads.com/@${handle}/post/${code}`;
}

/**
 * Looks for the post on the profile: the account's own, made since `after`,
 * with its words and links (madeSince), read back past `after` or to the end
 * of the list (readBack). 'unknown' when two would do, or when the account's
 * own posts listed don't reach back that far (lookIn).
 */
async function lookOnProfile(profile: string, account: Account, text: string, after: number, signal?: AbortSignal): Promise<Published | null | 'unknown'> {
  await goTo(SITE, profile, `https://www.threads.com/@${account.handle}`, 'Checking Threads', signal);
  await pageReady(SITE, profile, () => true, signal, "Threads' profile didn't open in time. Try again in a few minutes");
  // A profile shows the posts the account reposted too, under their own authors.
  const mine = (post: PageArticle) => !post.handle || post.handle.toLowerCase() === account.handle.toLowerCase();
  const listed = await readBack(profile, () => read<PageArticle[]>(profile, { q: 'articles' }), after, mine, { signal });
  const found = lookIn(listed.posts, text, after, mine, listed);
  return found && found !== 'unknown' ? { remoteId: found.id, url: postUrl(account.handle, found.id) } : found;
}

async function pressPost(profile: string, account: Account, text: string, media: UploadFile[], context: ConnectorContext): Promise<Published> {
  const ready = (state: PageState | null, button: Box | null) => {
    if (!button?.found || state?.postButton !== 'enabled') throw new SocialSendError("Threads' Post button stayed off. The app tries again in a few minutes", { retry: true });
    if (!button.inView || !button.clear) throw new SocialSendError("Something of Threads' covers its Post button. Click Open Threads in Accounts and close what Threads shows", { retry: true });
    holdsWords(SITE, state, text);
    holdsFiles(SITE, state, media.length);
  };
  await bringIntoView(profile, 'post');
  // Every toast the page shows before the click: none of them is the new post's. Nor is any alert or word of
  // Threads' shown before it Threads' answer to this post (PressWords).
  const toasts = new Set<string>();
  const words = new PressWords(timeOfCode);
  const first = await readyToPress(profile, ready);
  if (first.state.toast?.status) toasts.add(first.state.toast.status);
  words.look(first.state);
  const pressedAt = Date.now();
  await context.createSending?.();
  // Read again once that's written: words Threads put back meanwhile stop the post.
  const { state: last, button } = await readyToPress(profile, ready);
  if (last.toast?.status) toasts.add(last.toast.status);
  words.look(last);
  try {
    words.click(pressedAt);
    await act(profile, [{ do: 'click', x: button.x, y: button.y }]);
    let keptSince = 0;
    // "Posted. View": a toast no read before the click showed, linking to a post made since the press.
    let linked = '';
    const outcome = await waitFor(
      profile,
      async (): Promise<{ id: string } | { gone: true } | { refused: string } | null> => {
        const state = await pageState(profile);
        if (!state) return null;
        // Every look counts for what Threads says (PressWords): a toast that links, said again in an alert, is never a "no".
        const said = words.look(state);
        linked ||= newToast(state, toasts, pressedAt, timeOfCode);
        // It counts once the post window has closed: Threads has the post.
        if (linked && !state.inDialog) return { id: linked };
        if (!state.inDialog && Date.now() - pressedAt > 2500) return { gone: true };
        const kept = !linked && state.composer && state.postButton === 'enabled' && plainWords(state.text) === plainWords(text);
        if (!kept) {
          keptSince = 0;
          return null;
        }
        keptSince ||= Date.now();
        // Only Threads' own words, said after the click, can make it "didn't post it", and only once the profile says
        // the post isn't there (afterRefusal). A window that just stays as it was says nothing: the post may still be
        // on its way, so it is looked for once the wait ends.
        return Date.now() - keptSince > 20_000 && said ? { refused: said } : null;
      },
      { timeout: media.some((file) => file.kind === 'video') ? 10 * 60_000 : 2 * 60_000, every: 700, late: 'timeout' }
    ).catch((error) => {
      if (error instanceof SocialSendError && error.message === 'timeout') return { gone: true } as const;
      throw error;
    });
    if ('id' in outcome) return { remoteId: outcome.id, url: postUrl(account.handle, outcome.id) };
    if ('refused' in outcome) return await afterRefusal(SITE, outcome.refused, () => lookOnProfile(profile, account, text, pressedAt, context.signal), context.signal, undefined, words.linkedSince);
    for (let attempt = 0; attempt < 3; attempt += 1) {
      if (attempt > 0) await sleep(5000, context.signal);
      const found = await lookOnProfile(profile, account, text, pressedAt, context.signal);
      if (found && found !== 'unknown') return found;
    }
    throw new SocialSendError("Threads didn't show the post after Post was pressed, so it may be there", { unsure: true });
  } catch (error) {
    if (error instanceof SocialSendError && (error.unsure || /^Threads didn't post it/.test(error.message))) throw error;
    console.error('Social: the Threads window stopped after Post', error);
    throw new SocialSendError('The Threads window stopped before Threads confirmed the post, so it may be there', { unsure: true });
  }
}

export interface WindowPost {
  account: Account;
  secrets: Record<string, string>;
  text: string;
  media: UploadFile[];
}

export async function publishInWindow(request: WindowPost, context: ConnectorContext): Promise<Published> {
  const profile = profileOf(request.secrets);
  if (!request.text.trim() && request.media.length === 0) throw new SocialSendError('A Threads post needs words or a picture');
  return inWindow(SITE, profile, 'Posting to Threads', COMPOSE, async () => {
    try {
      await checkSignIn(SITE, profile, request.account);
      const shown = await pageReady(SITE, profile, (state) => state.composer || !!state.signedIn, context.signal, "Threads' page didn't open in time. The app tries again in a few minutes");
      if (!shown.composer && !(await pressWhenThere(profile, 'start', 20_000, context.signal))) throw new SocialSendError("Threads' post window didn't open. The app tries again in a few minutes", { retry: true });
      await pageReady(SITE, profile, (state) => state.composer && state.inDialog, context.signal, "Threads' post window didn't open in time. The app tries again in a few minutes");
      await setWords(SITE, profile, request.text, context.signal);
      if (request.media.length > 0) {
        const paths = await stageMedia(profile, request.media, context);
        // Nothing in the post window before the post's own files: every file it shows after is one of them.
        await emptyOfFiles(SITE, profile, () => true, context.signal);
        await putFiles(SITE, profile, paths);
        await waitForFiles(SITE, profile, request.media, context, (state) => state.attached >= request.media.length && !state.uploading && state.postButton === 'enabled');
      }
      return await pressPost(profile, request.account, request.text, request.media, context);
    } catch (error) {
      if (error instanceof WindowClosedError) throw new SocialSendError('The Threads window closed before the post was ready. The app tries again in a few minutes', { retry: true });
      throw error;
    } finally {
      await unstage(profile).catch(() => {});
    }
  }, { account: request.account, signal: context.signal });
}

export async function findInWindow(account: Account, secrets: Record<string, string>, text: string, after: number, context: ConnectorContext): Promise<Published | null | 'unknown'> {
  if (!hasWords(text)) return 'unknown';
  const profile = profileOf(secrets);
  return inWindow(SITE, profile, 'Checking Threads', `https://www.threads.com/@${account.handle}`, async () => {
    await checkSignIn(SITE, profile, account);
    return lookOnProfile(profile, account, text, after, context.signal);
  });
}

export async function recentInWindow(account: Account, secrets: Record<string, string>, since: number, context: ConnectorContext): Promise<RemotePost[]> {
  const profile = profileOf(secrets);
  return inWindow(SITE, profile, 'Reading Threads', `https://www.threads.com/@${account.handle}`, async () => {
    await checkSignIn(SITE, profile, account);
    const state = await pageReady(SITE, profile, () => true, context.signal, "Threads' profile didn't open in time. Try again in a few minutes");
    const seen = new Map<string, PageArticle>();
    for (let page = 0; page < 6; page += 1) {
      for (const post of await postsOf(profile)) seen.set(post.id, post);
      if ([...seen.values()].some((post) => post.postedAt && post.postedAt < since)) break;
      await act(profile, [{ do: 'wheel', x: state.width / 2, y: state.height / 2, dy: Math.round(state.height * 0.9) }]);
      await sleep(1500, context.signal);
    }
    return [...seen.values()].filter((post) => post.handle.toLowerCase() === account.handle.toLowerCase() && post.postedAt >= since).map((post) => ({ remoteId: post.id, url: postUrl(account.handle, post.id), text: post.text, postedAt: post.postedAt }));
  });
}

async function whoIs(profile: string, signal?: AbortSignal): Promise<{ handle: string; name: string; avatar?: string }> {
  const handle = await stateAfter(SITE, profile, 'https://www.threads.com/', 'Sign in to Threads', (state) => state.handle, { timeout: 30_000, signal, late: "Threads didn't say which account this is" });
  await openWindow(profile, 'threads', `https://www.threads.com/@${handle}`, { show: false, title: 'Sign in to Threads' });
  const page = await waitFor(profile, async () => {
    const found = await read<PageProfile>(profile, { q: 'profile', handle });
    return found?.found ? found : null;
  }, { timeout: 15_000, signal, late: 'no profile' }).catch(() => null);
  return { handle, name: page?.name || handle, avatar: page?.avatar };
}

export async function connectThreadsInWindow(context: ConnectorContext, given?: string, expected?: Expected): Promise<ConnectedAccount> {
  return connectInWindow(
    SITE,
    context,
    {
      identify: async (profile, session, signal) => {
        const user = await whoIs(profile, signal);
        return { remoteId: session.userId || user.handle, handle: user.handle, name: user.name, avatar: user.avatar };
      },
    },
    given,
    expected
  );
}

export async function showThreadsWindow(secrets: Record<string, string>): Promise<void> {
  await showSiteWindow(SITE, secrets);
}

/** What Threads' connector hands to this window for an account signed in on threads.com (connectors/site.ts). */
export const siteConnector: SiteConnector = {
  publish: (request, context) => publishInWindow(request, context),
  find: (request, context) => findInWindow(request.account, request.secrets, request.text, request.after, context),
  recent: (request, context) => recentInWindow(request.account, request.secrets, request.since, context),
};
