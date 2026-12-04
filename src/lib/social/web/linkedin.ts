// LinkedIn through the person's own signed-in linkedin.com, in a window of
// the app (social_web.rs): no developer app, no token to renew every 60 days.
// Posts go to the signed-in member's own profile. Posting for a company Page
// still needs LinkedIn's API (connectors/linkedin.ts).
//
// A post: the feed's share box opens ("Start a post"; the feed's
// ?shareActive=true opens it straight away), the words are typed into its
// editor, the pictures or video go into its own file box and through
// LinkedIn's media editor (its Next), and Post is pressed. LinkedIn says
// "Post successful" with a link to the post; failing that, the post is found
// on the member's recent activity by its words. A post's id is its activity
// URN, whose top bits are the time it was made, so Check again can tell how
// far back it looked.
//
// Follow-ups are comments, written in the comment box under the post on its
// own page.
//
// Built from LinkedIn's share box as it was in 2025; not yet checked on a
// live account (reader/linkedin.ts).

import { SocialSendError, type ConnectedAccount, type ConnectorContext, type Published, type RemotePost, type UploadFile } from '../connectors/types';
import type { Box, PageArticle, PageProfile, PageState } from './protocol';
import { activityOf, timeOfActivity, vanityIn } from './reader/linkedin';
import {
  addressAfter,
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
  NEXT_AGAIN,
  pageReady,
  pageState,
  plainWords,
  press,
  PressWords,
  pressWhenThere,
  profileOf as siteProfileOf,
  putFiles,
  readBack,
  readyToPress,
  setWords,
  showSiteWindow,
  stageMedia,
  typeWords,
  waitForFiles,
  type Account,
  type Expected,
  type SiteFlow,
} from './site';
import { SITES } from './sites';
import { act, read, sleep, unstage, waitFor, WindowClosedError } from './window';

// No cookie names the member, so a post first checks who the window is signed in as (isAccount).
const SITE: SiteFlow = { ...SITES.linkedin, isAccount: (profile, account, signal) => isAccount(profile, account, signal) };
const SHARE = 'https://www.linkedin.com/feed/?shareActive=true';

const profileOf = (secrets: Record<string, string>) => siteProfileOf(SITE, secrets);
const postsOf = async (profile: string) => (await read<PageArticle[]>(profile, { q: 'articles' })) ?? [];

export function activityUrl(id: string): string {
  return `https://www.linkedin.com/feed/update/urn:li:activity:${id}/`;
}

const activityPage = (account: Account) => `https://www.linkedin.com/in/${encodeURIComponent(account.handle)}/recent-activity/all/`;

/** Opens the share box, from the feed's own address or its "Start a post". */
async function openShareBox(profile: string, signal?: AbortSignal): Promise<void> {
  const shown = await pageReady(SITE, profile, (state) => state.composer || !!state.signedIn, signal, "LinkedIn's feed didn't open in time. The app tries again in a few minutes");
  if (!shown.composer || !shown.inDialog) {
    if (!(await pressWhenThere(profile, 'start', 20_000, signal))) throw new SocialSendError("LinkedIn's \"Start a post\" isn't on the page. The app tries again in a few minutes", { retry: true });
  }
  await pageReady(SITE, profile, (state) => state.composer && state.inDialog, signal, "LinkedIn's post window didn't open in time. The app tries again in a few minutes");
}

/** Pictures or a video: into the share box's file box (after its Add media makes one), then through LinkedIn's media editor. */
async function addFiles(profile: string, media: UploadFile[], context: ConnectorContext): Promise<void> {
  const paths = await stageMedia(profile, media, context);
  let box = await read<{ selector: string }>(profile, { q: 'file-box' });
  if (!box?.selector) {
    // LinkedIn makes its file box when Add media is pressed; the system's file picker never opens (social_web.rs).
    if (!(await press(profile, 'media'))) throw new SocialSendError("LinkedIn's post window has no place for pictures right now. The app tries again in a few minutes", { retry: true });
    box = await waitFor(profile, async () => {
      const found = await read<{ selector: string }>(profile, { q: 'file-box' });
      return found?.selector ? found : null;
    }, { timeout: 10_000, signal: context.signal, late: "LinkedIn didn't open its file box. The app tries again in a few minutes", retry: true });
  }
  // Nothing in the post window right before the post's own files go in, after Add media (which can bring a draft's
  // pictures back into the media editor): every file it shows after is one of them.
  await emptyOfFiles(SITE, profile, () => true, context.signal);
  // The file box as it is now: LinkedIn can draw it afresh while the window settles.
  await putFiles(SITE, profile, paths);
  // LinkedIn shows the pictures in its media editor first: its Next takes them to the post. Pressed once, and again
  // only when the editor still shows NEXT_AGAIN later: a press LinkedIn is still taking would otherwise land on what
  // the post window draws in its place, Post.
  let pressedAt = 0;
  await waitFor(profile, async () => {
    const state = await pageState(profile);
    if (!state) return null;
    if (state.step === 'compose' && state.attached > 0) return state;
    if (state.step !== 'media' || state.nextButton !== 'enabled' || state.uploading || (pressedAt && Date.now() - pressedAt < NEXT_AGAIN)) return null;
    const next = await bringIntoView(profile, 'next');
    const now = await pageState(profile);
    if (!next?.inView || !next.clear || now?.step !== 'media') return null;
    pressedAt = Date.now();
    await act(profile, [{ do: 'click', x: next.x, y: next.y }]);
    return null;
  }, { timeout: 120_000, every: 1000, signal: context.signal, late: "LinkedIn's media editor didn't take the pictures in time. The app tries again in a few minutes", retry: true });
  await waitForFiles(SITE, profile, media, context);
}

/**
 * Looks for the post on the member's recent activity: their own, made since
 * `after`, with its words and links (madeSince), read back past `after` or to
 * the end of the list (readBack). 'unknown' when two would do, or when the
 * member's own posts listed don't reach back that far (lookIn).
 */
async function lookOnActivity(profile: string, account: Account, text: string, after: number, signal?: AbortSignal): Promise<Published | null | 'unknown'> {
  await goTo(SITE, profile, activityPage(account), 'Checking LinkedIn', signal);
  await pageReady(SITE, profile, () => true, signal, "LinkedIn's activity page didn't open in time. Try again in a few minutes");
  // The activity page lists what the member reposted too, by whoever wrote it.
  const mine = (post: PageArticle) => !post.handle || post.handle.toLowerCase() === account.handle.toLowerCase();
  const listed = await readBack(profile, () => read<PageArticle[]>(profile, { q: 'articles' }), after, mine, { signal });
  const found = lookIn(listed.posts, text, after, mine, listed);
  return found && found !== 'unknown' ? { remoteId: found.id, url: activityUrl(found.id) } : found;
}

/**
 * Whether the window is signed in as this member: linkedin.com/in/me goes on
 * to their own address, read once that page has loaded, never from the page
 * before it (which may be someone's profile, read a moment earlier).
 */
async function isAccount(profile: string, account: Account, signal?: AbortSignal): Promise<boolean> {
  const handle = await addressAfter(SITE, profile, 'https://www.linkedin.com/in/me/', 'Checking LinkedIn', vanityIn, 30_000, signal, "LinkedIn didn't say which account this window is signed in to. The app tries again in a few minutes").catch((error) => {
    throw error instanceof SocialSendError && error.message !== 'Stopped' ? new SocialSendError(error.message, { retry: true }) : error;
  });
  return handle.toLowerCase() === account.handle.toLowerCase();
}

async function pressPost(profile: string, account: Account, text: string, media: UploadFile[], context: ConnectorContext): Promise<Published> {
  const ready = (state: PageState | null, button: Box | null) => {
    if (!button?.found || state?.postButton !== 'enabled') throw new SocialSendError("LinkedIn's Post button stayed off. The app tries again in a few minutes", { retry: true });
    if (!button.inView || !button.clear) throw new SocialSendError("Something of LinkedIn's covers its Post button. Click Open LinkedIn in Accounts and close what LinkedIn shows", { retry: true });
    // Nothing goes out with words or pictures the post doesn't have, such as a draft's.
    holdsWords(SITE, state, text);
    holdsFiles(SITE, state, media.length);
  };
  await bringIntoView(profile, 'post');
  // Every toast the page shows before the click: none of them is the new post's. Nor is any alert or word of
  // LinkedIn's shown before it LinkedIn's answer to this post (PressWords).
  const toasts = new Set<string>();
  const words = new PressWords(timeOfActivity);
  const first = await readyToPress(profile, ready);
  if (first.state.toast?.status) toasts.add(first.state.toast.status);
  words.look(first.state);
  const pressedAt = Date.now();
  await context.createSending?.();
  // Read again once that's written: words LinkedIn put back meanwhile stop the post.
  const { state: last, button } = await readyToPress(profile, ready);
  if (last.toast?.status) toasts.add(last.toast.status);
  words.look(last);
  try {
    words.click(pressedAt);
    await act(profile, [{ do: 'click', x: button.x, y: button.y }]);
    let keptSince = 0;
    // "Post successful. View post": a toast no read before the click showed, linking to a post made since the press.
    let linked = '';
    const outcome = await waitFor(
      profile,
      async (): Promise<{ id: string } | { gone: true } | { refused: string } | null> => {
        const state = await pageState(profile);
        if (!state) return null;
        // Every look counts for what LinkedIn says (PressWords): a toast that links, said again in an alert, is never a "no".
        const said = words.look(state);
        linked ||= newToast(state, toasts, pressedAt, timeOfActivity);
        // It counts once the post window has closed: LinkedIn has the post.
        if (linked && !state.inDialog) return { id: linked };
        if (!linked && !state.inDialog && Date.now() - pressedAt > 2500) return { gone: true };
        const kept = !linked && state.composer && state.inDialog && state.postButton === 'enabled' && plainWords(state.text) === plainWords(text);
        if (!kept) {
          keptSince = 0;
          return null;
        }
        keptSince ||= Date.now();
        // Only LinkedIn's own words, said after the click, can make it "didn't post it", and only once the member's
        // activity says the post isn't there (afterRefusal). A window that just stays as it was says nothing: the post
        // may still be on its way, so it is looked for once the wait ends.
        return Date.now() - keptSince > 20_000 && said ? { refused: said } : null;
      },
      { timeout: media.some((file) => file.kind === 'video') ? 10 * 60_000 : 2 * 60_000, every: 700, late: 'timeout' }
    ).catch((error) => {
      if (error instanceof SocialSendError && error.message === 'timeout') return { gone: true } as const;
      throw error;
    });
    if ('id' in outcome) return { remoteId: outcome.id, url: activityUrl(outcome.id) };
    if ('refused' in outcome) return await afterRefusal(SITE, outcome.refused, () => lookOnActivity(profile, account, text, pressedAt, context.signal), context.signal, undefined, words.linkedSince);
    // The toast may still come with the link a moment after the window closes: the same rule, with the window closed.
    const late = await waitFor(profile, async () => {
      const state = await pageState(profile);
      return state && !state.inDialog ? newToast(state, toasts, pressedAt, timeOfActivity) || null : null;
    }, { timeout: 6000, late: 'none' }).catch(() => '');
    if (late) return { remoteId: late, url: activityUrl(late) };
    for (let attempt = 0; attempt < 3; attempt += 1) {
      if (attempt > 0) await sleep(5000, context.signal);
      const found = await lookOnActivity(profile, account, text, pressedAt, context.signal);
      if (found && found !== 'unknown') return found;
    }
    throw new SocialSendError("LinkedIn didn't show the post after Post was pressed, so it may be there", { unsure: true });
  } catch (error) {
    if (error instanceof SocialSendError && (error.unsure || /^LinkedIn didn't post it/.test(error.message))) throw error;
    console.error('Social: the LinkedIn window stopped after Post', error);
    throw new SocialSendError('The LinkedIn window stopped before LinkedIn confirmed the post, so it may be there', { unsure: true });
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
  if (!request.text.trim() && request.media.length === 0) throw new SocialSendError('A LinkedIn post needs words or a picture');
  return inWindow(
    SITE,
    profile,
    'Posting to LinkedIn',
    SHARE,
    async () => {
      try {
        await checkSignIn(SITE, profile, request.account);
        await openShareBox(profile, context.signal);
        await setWords(SITE, profile, request.text, context.signal);
        if (request.media.length > 0) await addFiles(profile, request.media, context);
        return await pressPost(profile, request.account, request.text, request.media, context);
      } catch (error) {
        if (error instanceof WindowClosedError) throw new SocialSendError('The LinkedIn window closed before the post was ready. The app tries again in a few minutes', { retry: true });
        throw error;
      } finally {
        await unstage(profile).catch(() => {});
      }
    },
    { account: request.account, signal: context.signal }
  );
}

/** A comment under a post, written in the comment box on the post's own page. */
export async function commentInWindow(request: WindowPost, parent: Published, context: ConnectorContext): Promise<Published> {
  const profile = profileOf(request.secrets);
  const id = activityOf(parent.remoteId) || (/^\d{15,20}$/.test(parent.remoteId) ? parent.remoteId : '');
  if (!id) throw new SocialSendError("The post to comment under isn't a LinkedIn post the app can open");
  return inWindow(
    SITE,
    profile,
    'Commenting on LinkedIn',
    activityUrl(id),
    async () => {
      await checkSignIn(SITE, profile, request.account);
      await pageReady(SITE, profile, () => true, context.signal, "LinkedIn's post didn't open in time. The app tries again in a few minutes");
      if (!(await pressWhenThere(profile, 'comment-editor', 30_000, context.signal))) throw new SocialSendError("LinkedIn's comment box isn't under the post. The app tries again in a few minutes", { retry: true });
      await typeWords(SITE, profile, request.text, context.signal, { target: 'comment-editor' });
      const ready = (state: PageState | null, button: Box | null) => {
        if (!button?.found || !button.inView || !button.clear || state?.postButton !== 'enabled') throw new SocialSendError("LinkedIn's Comment button isn't there. The app tries again in a few minutes", { retry: true });
        holdsWords(SITE, state, request.text, { called: "LinkedIn's comment box" });
      };
      await bringIntoView(profile, 'comment-post');
      await readyToPress(profile, ready, 'comment-post');
      await context.createSending?.();
      // Read again once that's written: words LinkedIn changed meanwhile stop the comment.
      const { button } = await readyToPress(profile, ready, 'comment-post');
      try {
        await act(profile, [{ do: 'click', x: button.x, y: button.y }]);
        // LinkedIn empties its comment box once it has the comment, and keeps the box: a box that went, or a page
        // that no longer shows one, says nothing.
        await waitFor(profile, async () => {
          const state = await pageState(profile);
          return state?.composer && !plainWords(state.text) ? true : null;
        }, { timeout: 60_000, late: "LinkedIn didn't confirm the comment, so it may be there", unsure: true });
      } catch (error) {
        // From the click on, a comment that may be there is never tried again on its own.
        throw error instanceof SocialSendError && error.unsure ? error : new SocialSendError("The LinkedIn window stopped before LinkedIn confirmed the comment, so it may be there", { unsure: true });
      }
      return { remoteId: `${id}-comment-${Date.now()}`, url: activityUrl(id) };
    },
    { account: request.account, signal: context.signal }
  );
}

/** Check again, from the member's recent activity. */
export async function findInWindow(account: Account, secrets: Record<string, string>, text: string, after: number, context: ConnectorContext): Promise<Published | null | 'unknown'> {
  if (!hasWords(text)) return 'unknown';
  const profile = profileOf(secrets);
  return inWindow(SITE, profile, 'Checking LinkedIn', activityPage(account), async () => {
    await checkSignIn(SITE, profile, account);
    return lookOnActivity(profile, account, text, after, context.signal);
  });
}

function remoteOf(post: PageArticle): RemotePost {
  return { remoteId: post.id, url: activityUrl(post.id), text: post.text, postedAt: post.postedAt || Date.now(), thumb: post.thumb, views: post.views, likes: post.likes, comments: post.replies, reposts: post.reposts };
}

/** The member's posts since `since`, with their numbers, from their recent activity. */
export async function recentInWindow(account: Account, secrets: Record<string, string>, since: number, context: ConnectorContext): Promise<RemotePost[]> {
  const profile = profileOf(secrets);
  return inWindow(SITE, profile, 'Reading LinkedIn', activityPage(account), async () => {
    await checkSignIn(SITE, profile, account);
    const state = await pageReady(SITE, profile, () => true, context.signal, "LinkedIn's activity page didn't open in time. Try again in a few minutes");
    const seen = new Map<string, PageArticle>();
    for (let page = 0; page < 8; page += 1) {
      for (const post of await postsOf(profile)) seen.set(post.id, post);
      if ([...seen.values()].some((post) => post.postedAt && post.postedAt < since)) break;
      await act(profile, [{ do: 'wheel', x: state.width / 2, y: state.height / 2, dy: Math.round(state.height * 0.9) }]);
      await sleep(1500, context.signal);
    }
    return [...seen.values()].filter((post) => (!post.handle || post.handle.toLowerCase() === account.handle.toLowerCase()) && post.postedAt >= since).map(remoteOf);
  });
}

export async function statsInWindow(account: Account, secrets: Record<string, string>, posts: Published[], context: ConnectorContext): Promise<RemotePost[]> {
  const ids = posts.map((post) => post.remoteId).filter((id) => timeOfActivity(id) > 0);
  if (ids.length === 0) return [];
  const oldest = Math.min(...ids.map(timeOfActivity));
  const recent = await recentInWindow(account, secrets, oldest - 60_000, context);
  return recent.filter((post) => ids.includes(post.remoteId));
}

/** Who the window is signed in as: linkedin.com/in/me goes on to the member's own address, read from the window itself. */
async function whoIs(profile: string, signal?: AbortSignal): Promise<{ handle: string; name: string; avatar?: string }> {
  const handle = await addressAfter(SITE, profile, 'https://www.linkedin.com/in/me/', 'Sign in to LinkedIn', vanityIn, 30_000, signal, "LinkedIn didn't say which account this is");
  const page = await waitFor(profile, async () => {
    const found = await read<PageProfile>(profile, { q: 'profile', handle });
    return found?.found ? found : null;
  }, { timeout: 15_000, signal, late: 'no profile' }).catch(() => null);
  return { handle, name: page?.name || handle, avatar: page?.avatar };
}

export async function connectLinkedInInWindow(context: ConnectorContext, given?: string, expected?: Expected): Promise<ConnectedAccount> {
  return connectInWindow(
    SITE,
    context,
    {
      identify: async (profile, _session, signal) => {
        const user = await whoIs(profile, signal);
        return { remoteId: user.handle, handle: user.handle, name: user.name, avatar: user.avatar, details: { target: 'profile' } };
      },
    },
    given,
    expected
  );
}

export async function showLinkedInWindow(secrets: Record<string, string>): Promise<void> {
  await showSiteWindow(SITE, secrets);
}
