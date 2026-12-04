// Instagram through the person's own signed-in instagram.com, in a window of
// the app (social_web.rs): no professional account, no Facebook Page, no Meta
// app. Feed posts with pictures (one or a carousel) and videos, which
// Instagram shares as Reels. Stories and collaborators still need Instagram's
// API (connectors/instagram.ts): instagram.com can't make a story.
//
// A post: Create in the side menu opens Instagram's "Create new post"
// window; the files go into its own file box, its Next is pressed through the
// crop and edit steps, the caption is typed, and Share is pressed. Instagram
// says the post was shared without saying where, so the post is found on the
// profile's grid: its shortcode, whose first part carries the time it was
// made, and its caption on its own page.
//
// Built from instagram.com as it was in 2025; not yet checked on a live
// account (reader/meta.ts).

import { notOnSite, type SiteConnector } from '../connectors/site';
import { SocialSendError, type ConnectedAccount, type ConnectorContext, type Published, type RemotePost, type UploadFile } from '../connectors/types';
import type { Box, PageArticle, PageProfile, PageState } from './protocol';
import { timeOfCode } from './reader/meta';
import {
  bringIntoView,
  byOwnPage,
  checkSignIn,
  CLOCK_ALLOWANCE,
  connectInWindow,
  emptyOfFiles,
  goTo,
  holdsFiles,
  holdsWords,
  inWindow,
  NEXT_AGAIN,
  pageReady,
  pageState,
  plainWords,
  pressWhenThere,
  profileOf as siteProfileOf,
  putFiles,
  readBack,
  readyToPress,
  setWords,
  showSiteWindow,
  stageMedia,
  stateAfter,
  uploadWait,
  type Account,
  type Expected,
} from './site';
import { SITES } from './sites';
import { act, openWindow, read, sleep, unstage, waitFor, WindowClosedError } from './window';

const SITE = SITES.instagram;
const HOME = 'https://www.instagram.com/';

const profileOf = (secrets: Record<string, string>) => siteProfileOf(SITE, secrets);
const postsOf = async (profile: string) => (await read<PageArticle[]>(profile, { q: 'articles' })) ?? [];

export function postUrl(code: string): string {
  return `https://www.instagram.com/p/${code}/`;
}

/** How long something of Instagram's may show in front of the post window before the post stops (it may be on its way out). */
const BLOCKED_FOR = 5000;

/**
 * Waits for the post window's caption step, pressing Next through the crop
 * and edit steps on the way: once a step (by its heading, stepKey), and on
 * the same step again only when it still shows NEXT_AGAIN later, so a press
 * Instagram is still taking never lands on Share, which the caption step
 * draws in Next's place. Each press is read with the window still on the
 * step it was meant for, and clicked where it was read. Anything else of
 * Instagram's in front of the window for BLOCKED_FOR stops the post: nothing
 * is pressed under it, nor in it.
 */
async function untilCaption(profile: string, signal?: AbortSignal): Promise<PageState> {
  let pressedOn = '';
  let pressedAt = 0;
  let blockedSince = 0;
  const stepOf = (state: PageState) => `${state.asking ? 'notice' : state.step}:${state.stepKey ?? ''}`;
  return waitFor(profile, async () => {
    const state = await pageState(profile);
    if (!state) return null;
    if (state.blocked) {
      blockedSince ||= Date.now();
      if (Date.now() - blockedSince > BLOCKED_FOR) throw new SocialSendError("Something of Instagram's shows in front of its post window. Click Open Instagram in Accounts and close what Instagram shows", { retry: true });
      return null;
    }
    blockedSince = 0;
    if (state.step === 'caption') return state;
    // A video asks first whether it may be a Reel: a notice with one button, which acknowledges it.
    if (!state.asking && (state.step !== 'media' || state.nextButton !== 'enabled')) return null;
    const step = stepOf(state);
    if (step === pressedOn && Date.now() - pressedAt < NEXT_AGAIN) return null;
    const next = await bringIntoView(profile, 'next');
    const now = await pageState(profile);
    if (!next?.inView || !next.clear || !now || stepOf(now) !== step) return null;
    pressedOn = step;
    pressedAt = Date.now();
    await act(profile, [{ do: 'click', x: next.x, y: next.y }]);
    return null;
  }, { timeout: 120_000, every: 700, signal, late: "Instagram's post window didn't get to the caption in time. The app tries again in a few minutes", retry: true });
}

/** Opens "Create new post" from the side menu's Create, and its Post when Create offers a choice. */
async function openCreate(profile: string, signal?: AbortSignal): Promise<void> {
  await pageReady(SITE, profile, (state) => !!state.signedIn, signal, "Instagram's page didn't open in time. The app tries again in a few minutes");
  // No menu open before Create is pressed, so a menu open after it is Create's (reader/meta.ts createPost).
  if ((await pageState(profile))?.menus !== 0) throw new SocialSendError("Instagram shows a menu the app didn't open, so it didn't press Create. The app tries again in a few minutes", { retry: true });
  if (!(await pressWhenThere(profile, 'start', 20_000, signal))) throw new SocialSendError("Instagram's Create isn't on the page. The app tries again in a few minutes", { retry: true });
  const opened = await waitFor(profile, async () => ((await pageState(profile))?.step === 'pick' ? true : null), { timeout: 4000, signal, late: 'menu' }).catch(() => false);
  if (!opened) {
    // Create can open a short menu first (Post, Live video, AI, in any order): Post only by its name in it, never by its
    // place (reader/meta.ts createPost). A menu without one the app can name stops the post here.
    if (!(await pressWhenThere(profile, 'option', 5000, signal))) throw new SocialSendError("The app couldn't find Post in Instagram's Create menu. It reads that menu in English only, so post it on Instagram, or switch Instagram to English");
    await waitFor(profile, async () => ((await pageState(profile))?.step === 'pick' ? true : null), { timeout: 10_000, signal, late: "Instagram's Create new post window didn't open. The app tries again in a few minutes", retry: true });
  }
}

/** How many of the grid's posts made since the send are opened to read their captions; more than that can't be told apart. */
const CAPTIONS_READ = 8;
/**
 * A post without a caption is the one the send made only when Instagram made
 * it this soon after Share (a video takes a while); and until this long after
 * Share, a post that isn't on the grid yet may still be on its way.
 */
const CAPTIONLESS_WITHIN = 20 * 60_000;

/**
 * A post's caption, from its own page: its words; '' once the page has drawn
 * the post and shows none (it has no caption); null when the page didn't say
 * either way in time.
 */
async function captionOf(profile: string, code: string, signal?: AbortSignal): Promise<string | null> {
  await goTo(SITE, profile, postUrl(code), 'Checking Instagram', signal);
  const page = await waitFor(profile, async () => (await postsOf(profile)).find((post) => post.id === code && (!!post.text || post.drawn)) ?? null, { timeout: 15_000, signal, late: 'no caption' }).catch(() => null);
  if (!page) return null;
  if (page.text) return page.text;
  // Drawn without a caption: a moment more, for a caption that comes in after the rest.
  await sleep(1500, signal);
  const again = (await postsOf(profile)).find((post) => post.id === code);
  return again ? again.text : null;
}

/**
 * Finds the post a send made on the profile's grid: made since `after` (its
 * shortcode says when), whose own page shows these words and links as its
 * caption (a tile's picture text is alt text, never taken for the caption); a
 * post without words is the one post made within CAPTIONLESS_WITHIN of
 * `after` whose own page shows no caption. The grid is read back past
 * `after`, or to its end (readBack): a post is the answer only once every
 * post made since is on it. 'unknown' when two would do, when a new post's
 * caption couldn't be read (it could be the one, even beside one that
 * matches), when there are more new posts than are read, when the grid may
 * not hold them all, or when the post found isn't among the tiles the grid's
 * last read showed (ReadBack.shown: one that went out of sight above, which
 * the grid may have taken away since). "Not there" only when every new post
 * was read and none is it, the grid reaches back past `after`
 * (reachesBack), and Share was long enough ago for a post on its way to be
 * on the grid.
 */
async function lookOnGrid(profile: string, account: Account, text: string, after: number, signal?: AbortSignal): Promise<Published | null | 'unknown'> {
  await goTo(SITE, profile, `https://www.instagram.com/${account.handle}/`, 'Checking Instagram', signal);
  await pageReady(SITE, profile, () => true, signal, "Instagram's profile didn't open in time. Try again in a few minutes");
  const grid = await readBack(profile, () => read<PageArticle[]>(profile, { q: 'articles' }), after, () => true, { signal });
  const tiles = grid.posts;
  const wordless = !plainWords(text);
  // Without words, only a post made soon after Share can be the one; with them, any made since.
  const fresh = tiles.filter((tile) => tile.postedAt >= after - CLOCK_ALLOWANCE && (!wordless || tile.postedAt <= after + CAPTIONLESS_WITHIN));
  // The grid's picture text is alt text: each new post's caption is read on its own page.
  const match = await byOwnPage(fresh, text, (tile) => captionOf(profile, tile.id, signal), CAPTIONS_READ);
  if (match === 'two' || match === 'unread') return 'unknown';
  if (match) return (grid.reachedBack || grid.ended) && grid.shown.includes(match.id) ? { remoteId: match.id, url: postUrl(match.id) } : 'unknown';
  if (Date.now() - after < CAPTIONLESS_WITHIN) return 'unknown';
  return grid.reachedBack ? null : 'unknown';
}

async function pressShare(profile: string, account: Account, text: string, media: UploadFile[], context: ConnectorContext): Promise<Published> {
  const ready = (state: PageState | null, button: Box | null) => {
    if (!button?.found || state?.nextButton !== 'enabled') throw new SocialSendError("Instagram's Share button stayed off. The app tries again in a few minutes", { retry: true });
    if (!button.inView || !button.clear || state?.blocked) throw new SocialSendError("Something of Instagram's covers its Share button. Click Open Instagram in Accounts and close what Instagram shows", { retry: true });
    holdsWords(SITE, state, text, { called: "Instagram's caption box" });
    // Every one of the post's pictures or videos, wholly in, and nothing else: a file Instagram dropped, one from
    // before, or one still on its way, stops it.
    holdsFiles(SITE, state, media.length);
  };
  // The files wholly in before the last look, as every flow waits for them: a press while one is on its way is never made.
  const bytes = media.reduce((total, file) => total + file.blob.size, 0);
  await waitFor(profile, async () => {
    const state = await pageState(profile);
    return state && !state.uploading ? true : null;
  }, { timeout: uploadWait(bytes), every: 1000, signal: context.signal, late: "Instagram didn't finish taking the pictures or video in time. The app tries again in a few minutes", retry: true });
  await bringIntoView(profile, 'post');
  await readyToPress(profile, ready);
  const pressedAt = Date.now();
  await context.createSending?.();
  // Read again once that's written: a caption Instagram changed meanwhile stops the post.
  const { button } = await readyToPress(profile, ready);
  try {
    await act(profile, [{ do: 'click', x: button.x, y: button.y }]);
    // Shared: the caption box goes and the window says so, or closes.
    await waitFor(profile, async () => {
      const state = await pageState(profile);
      if (!state) return null;
      return !state.composer && Date.now() - pressedAt > 3000 && !state.uploading ? true : null;
    }, { timeout: media.some((file) => file.kind === 'video') ? 15 * 60_000 : 3 * 60_000, every: 1000, late: 'timeout' }).catch((error) => {
      if (!(error instanceof SocialSendError && error.message === 'timeout')) throw error;
    });
    await act(profile, [{ do: 'key', key: 'escape' }]).catch(() => {});
    for (let attempt = 0; attempt < 3; attempt += 1) {
      if (attempt > 0) await sleep(6000, context.signal);
      const found = await lookOnGrid(profile, account, text, pressedAt, context.signal);
      if (found && found !== 'unknown') return found;
    }
    throw new SocialSendError("Instagram didn't show the post on the profile after Share was pressed, so it may be there", { unsure: true });
  } catch (error) {
    if (error instanceof SocialSendError && error.unsure) throw error;
    console.error('Social: the Instagram window stopped after Share', error);
    throw new SocialSendError('The Instagram window stopped before Instagram confirmed the post, so it may be there', { unsure: true });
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
  if (request.media.length === 0) throw new SocialSendError('An Instagram post needs a picture or a video');
  return inWindow(SITE, profile, 'Posting to Instagram', HOME, async () => {
    try {
      await checkSignIn(SITE, profile, request.account);
      await openCreate(profile, context.signal);
      const paths = await stageMedia(profile, request.media, context);
      // The window still asks for the files, holding none: every file it shows after is one of the post's.
      const asking = (state: PageState) => state.step === 'pick';
      await emptyOfFiles(SITE, profile, asking, context.signal);
      await putFiles(SITE, profile, paths, asking);
      await untilCaption(profile, context.signal);
      await setWords(SITE, profile, request.text, context.signal, { called: "Instagram's caption box" });
      return await pressShare(profile, request.account, request.text, request.media, context);
    } catch (error) {
      if (error instanceof WindowClosedError) throw new SocialSendError('The Instagram window closed before the post was ready. The app tries again in a few minutes', { retry: true });
      throw error;
    } finally {
      await unstage(profile).catch(() => {});
    }
  }, { account: request.account, signal: context.signal });
}

/** Check again, on the profile's grid (lookOnGrid): by its words, or for a post without, as the one post made soon after Share. */
export async function findInWindow(account: Account, secrets: Record<string, string>, text: string, after: number, context: ConnectorContext): Promise<Published | null | 'unknown'> {
  const profile = profileOf(secrets);
  return inWindow(SITE, profile, 'Checking Instagram', `https://www.instagram.com/${account.handle}/`, async () => {
    await checkSignIn(SITE, profile, account);
    return lookOnGrid(profile, account, text, after, context.signal);
  });
}

/** The account's posts since `since`, from its grid (Instagram shows numbers only on each post's own page). */
export async function recentInWindow(account: Account, secrets: Record<string, string>, since: number, context: ConnectorContext): Promise<RemotePost[]> {
  const profile = profileOf(secrets);
  return inWindow(SITE, profile, 'Reading Instagram', `https://www.instagram.com/${account.handle}/`, async () => {
    await checkSignIn(SITE, profile, account);
    await pageReady(SITE, profile, () => true, context.signal, "Instagram's profile didn't open in time. Try again in a few minutes");
    const tiles = await waitFor(profile, async () => {
      const found = await postsOf(profile);
      return found.length > 0 ? found : null;
    }, { timeout: 20_000, signal: context.signal, late: 'none' }).catch(() => [] as PageArticle[]);
    return tiles.filter((tile) => tile.postedAt >= since).map((tile) => ({ remoteId: tile.id, url: postUrl(tile.id), text: tile.text, postedAt: tile.postedAt || timeOfCode(tile.id) || Date.now(), thumb: tile.thumb }));
  });
}

export async function followersInWindow(account: Account, secrets: Record<string, string>, context: ConnectorContext): Promise<number | null> {
  const profile = profileOf(secrets);
  return inWindow(SITE, profile, 'Reading Instagram', `https://www.instagram.com/${account.handle}/`, async () => {
    await checkSignIn(SITE, profile, account);
    const page = await waitFor(profile, async () => {
      const found = await read<PageProfile>(profile, { q: 'profile', handle: account.handle });
      return found?.found && found.followers !== undefined ? found : null;
    }, { timeout: 20_000, signal: context.signal, late: 'none' }).catch(() => null);
    return page?.followers ?? null;
  });
}

/** Who the window is signed in as: the id from the ds_user_id cookie, the handle from the side menu's profile link, the name from the profile page. */
async function whoIs(profile: string, signal?: AbortSignal): Promise<{ handle: string; name: string; avatar?: string }> {
  const handle = await stateAfter(SITE, profile, HOME, 'Sign in to Instagram', (state) => state.handle, { timeout: 30_000, signal, late: "Instagram didn't say which account this is" });
  await openWindow(profile, 'instagram', `https://www.instagram.com/${handle}/`, { show: false, title: 'Sign in to Instagram' });
  const page = await waitFor(profile, async () => {
    const found = await read<PageProfile>(profile, { q: 'profile', handle });
    return found?.found ? found : null;
  }, { timeout: 15_000, signal, late: 'no profile' }).catch(() => null);
  return { handle, name: page?.name || handle, avatar: page?.avatar };
}

export async function connectInstagramInWindow(context: ConnectorContext, given?: string, expected?: Expected): Promise<ConnectedAccount> {
  return connectInWindow(
    SITE,
    context,
    {
      signedIn: (session) => session.signedIn && !!session.userId,
      identify: async (profile, session, signal) => {
        const user = await whoIs(profile, signal);
        return { remoteId: session.userId, handle: user.handle, name: user.name, avatar: user.avatar };
      },
    },
    given,
    expected
  );
}

export async function showInstagramWindow(secrets: Record<string, string>): Promise<void> {
  await showSiteWindow(SITE, secrets);
}

/** What Instagram's connector hands to this window for an account signed in on instagram.com (connectors/site.ts). */
export const siteConnector: SiteConnector = {
  publish: (request, context) => {
    if (request.kind === 'story') throw notOnSite('Instagram', 'A story');
    return publishInWindow(request, context);
  },
  find: (request, context) => findInWindow(request.account, request.secrets, request.text, request.after, context),
  recent: (request, context) => recentInWindow(request.account, request.secrets, request.since, context),
  followers: (request, context) => followersInWindow(request.account, request.secrets, context),
};
