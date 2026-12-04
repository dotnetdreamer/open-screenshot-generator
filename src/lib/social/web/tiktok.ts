// TikTok through the person's own signed-in tiktok.com, in a window of the
// app (social_web.rs): no developer app and no audit, so a video goes out
// for everyone to see, where an unaudited app's would be private. Videos
// only, as on the API.
//
// A video: TikTok Studio's upload page (/tiktokstudio/upload) takes the file
// in its own file box, the caption is typed over the file name TikTok puts
// there (a video without one goes with the box emptied), and Post is pressed
// once the upload is done (with "Post now" when TikTok asks first). The video
// then shows on the profile; its id carries the time it was posted, so the
// app can tell it from older ones.
//
// The upload page's own settings are left as TikTok has them: who can watch
// is TikTok's setting for the account (Everyone, unless the account is
// private; New post says so), and comments, Duet and Stitch are on. A post
// that asks for anything else, or says it promotes a brand, isn't sent this
// way: it needs TikTok's API. The cover is the one TikTok picks.
//
// Built from TikTok Studio as it was in 2025; not yet checked on a live
// account (reader/tiktok.ts).

import { type SiteConnector } from '../connectors/site';
import { SocialSendError, type ConnectedAccount, type ConnectorContext, type Published, type RemotePost, type UploadFile } from '../connectors/types';
import type { TikTokSettings } from '../types';
import type { Box, PageArticle, PageProfile, PageState } from './protocol';
import { timeOfVideo } from './reader/tiktok';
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
  pageReady,
  pageState,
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
  type SiteFlow,
} from './site';
import { SITES } from './sites';
import { act, openWindow, read, sleep, unstage, waitFor, WindowClosedError } from './window';

// Its multi_sids cookie names the account; for one connected without it, a post first checks the page (isAccount).
const SITE: SiteFlow = { ...SITES.tiktok, isAccount: (profile, account, signal) => isAccount(profile, account, signal) };
const UPLOAD = 'https://www.tiktok.com/tiktokstudio/upload?from=webapp';

const profileOf = (secrets: Record<string, string>) => siteProfileOf(SITE, secrets);

export function videoUrl(handle: string, id: string): string {
  return `https://www.tiktok.com/@${handle}/video/${id}`;
}

/** What a post asks of TikTok that its upload page isn't set to do here, in words; empty when it can go this way. */
export function notOnTheUploadPage(settings: Partial<TikTokSettings> | undefined): string[] {
  const asks: string[] = [];
  if (settings?.privacy && settings.privacy !== 'PUBLIC_TO_EVERYONE') asks.push('who can watch other than Everyone');
  if (settings && (settings.allowComments === false || settings.allowDuet === false || settings.allowStitch === false)) asks.push('turning off comments, Duet or Stitch');
  if (settings?.yourBrand || settings?.brandedContent) asks.push('saying the video promotes a brand');
  if (settings?.destination === 'inbox') asks.push("sending it to TikTok's inbox");
  return asks;
}

/** How many of the profile's videos made since the send are opened to read their captions; more than that can't be told apart. */
const CAPTIONS_READ = 6;

/**
 * A video's caption, from its own page: its words; '' once the page has
 * drawn the video and shows none; null when the page didn't say either way
 * in time.
 */
async function captionOf(profile: string, video: PageArticle, account: Account, signal?: AbortSignal): Promise<string | null> {
  await goTo(SITE, profile, video.url ?? videoUrl(account.handle, video.id), 'Checking TikTok', signal);
  // The page's own video, not a tile linking to it (reader/tiktok.ts marks its own with `drawn`).
  const own = async () => ((await read<PageArticle[]>(profile, { q: 'articles' })) ?? []).find((entry) => entry.id === video.id && entry.drawn !== undefined);
  const page = await waitFor(profile, async () => {
    const found = await own();
    return found && (!!found.text || found.drawn) ? found : null;
  }, { timeout: 15_000, signal, late: 'no caption' }).catch(() => null);
  if (!page) return null;
  if (page.text) return page.text;
  // Drawn without a caption: a moment more, for a caption that comes in after the rest.
  await sleep(1500, signal);
  const again = await own();
  return again ? again.text : null;
}

/**
 * Looks for the video on the profile: the account's own, made since `after`
 * (its id says when), whose own page shows its words (a tile's picture text
 * is alt text, never taken for the caption), or for a video without words,
 * the one whose page shows none. The profile is read back past `after`, or to
 * its end (readBack): a video is the answer only once every one made since is
 * listed. 'unknown' when two would do, when a new video's caption couldn't be
 * read, when the account's own videos listed don't reach back that far, or
 * when the video found isn't among the tiles the profile's last read showed
 * (ReadBack.shown: one that went out of sight above, which the profile may
 * have taken away since).
 */
async function lookOnProfile(profile: string, account: Account, text: string, after: number, signal?: AbortSignal): Promise<Published | null | 'unknown'> {
  await goTo(SITE, profile, `https://www.tiktok.com/@${account.handle}`, 'Checking TikTok', signal);
  await pageReady(SITE, profile, () => true, signal, "TikTok's profile didn't open in time. Try again in a few minutes");
  const mine = (video: PageArticle) => !video.handle || video.handle.toLowerCase() === account.handle.toLowerCase();
  const listed = await readBack(profile, () => read<PageArticle[]>(profile, { q: 'articles' }), after, mine, { signal });
  const fresh = listed.posts.filter((video) => mine(video) && !video.pinned && video.postedAt >= after - CLOCK_ALLOWANCE);
  const match = await byOwnPage(fresh, text, (video) => captionOf(profile, video, account, signal), CAPTIONS_READ);
  if (match === 'two' || match === 'unread') return 'unknown';
  if (match) return (listed.reachedBack || listed.ended) && listed.shown.includes(match.id) ? { remoteId: match.id, url: videoUrl(account.handle, match.id) } : 'unknown';
  return listed.reachedBack ? null : 'unknown';
}

/** For an account whose cookie gave no id: whether the window is signed in as it, from the profile link TikTok's menu shows. */
async function isAccount(profile: string, account: Account, signal?: AbortSignal): Promise<boolean> {
  const handle = await stateAfter(SITE, profile, 'https://www.tiktok.com/', 'Checking TikTok', (state) => state.handle, { timeout: 30_000, signal, late: "TikTok didn't say which account this window is signed in to. The app tries again in a few minutes", retry: true });
  return handle.toLowerCase() === account.handle.toLowerCase();
}

export interface WindowPost {
  account: Account;
  secrets: Record<string, string>;
  text: string;
  media: UploadFile[];
  settings?: Partial<TikTokSettings>;
}

export async function publishInWindow(request: WindowPost, context: ConnectorContext): Promise<Published> {
  const profile = profileOf(request.secrets);
  const video = request.media.find((file) => file.kind === 'video');
  if (!video) throw new SocialSendError('A TikTok post needs a video');
  const asks = notOnTheUploadPage(request.settings);
  if (asks.length > 0) throw new SocialSendError(`This account posts through TikTok's website, which can't do ${asks.join(' or ')}. Change it in the post, or connect TikTok's API`);
  return inWindow(SITE, profile, 'Posting to TikTok', UPLOAD, async () => {
    try {
      await checkSignIn(SITE, profile, request.account);
      await pageReady(SITE, profile, (state) => state.step === 'pick' || state.step === 'details', context.signal, "TikTok's upload page didn't open in time. The app tries again in a few minutes");
      const paths = await stageMedia(profile, [video], context);
      // The page still asks for the video, holding none: another video's details (an upload left in the window) stop
      // the post, or its caption and Post would go to that video.
      const asking = (state: PageState) => state.step === 'pick';
      await emptyOfFiles(SITE, profile, asking, context.signal);
      await putFiles(SITE, profile, paths, asking);
      await waitFor(profile, async () => {
        const state = await pageState(profile);
        return state && state.step === 'details' && state.attached > 0 && !state.uploading ? state : null;
      }, { timeout: uploadWait(video.blob.size), every: 1000, signal: context.signal, late: "TikTok didn't finish taking the video in time. The app tries again in a few minutes", retry: true });
      // TikTok puts the file's name in the caption box: the caption goes over it, and a video without one goes
      // with the box emptied.
      await setWords(SITE, profile, request.text, context.signal, { called: "TikTok's caption box" });
      await pageReady(SITE, profile, (state) => state.postButton === 'enabled', context.signal, "TikTok's Post button stayed off. The app tries again in a few minutes");
      const caption = { called: "TikTok's caption box" };
      const check = (state: PageState | null, button: Box | null) => {
        if (state?.postButton !== 'enabled') throw new SocialSendError("TikTok's Post button stayed off. The app tries again in a few minutes", { retry: true });
        if (!button?.found || !button.inView || !button.clear) throw new SocialSendError("Something of TikTok's covers its Post button. Click Open TikTok in Accounts and close what TikTok shows", { retry: true });
        holdsWords(SITE, state, request.text, caption);
        holdsFiles(SITE, state, 1);
      };
      // Post sits at the foot of the upload page: in view before the last look, so nothing scrolls after it.
      await bringIntoView(profile, 'post');
      await readyToPress(profile, check);
      const pressedAt = Date.now();
      await context.createSending?.();
      // Read again once that's written: a caption TikTok changed meanwhile stops the post.
      const { state: ready, button } = await readyToPress(profile, check);
      try {
        await act(profile, [{ do: 'click', x: button.x, y: button.y }]);
        // TikTok may ask first ("Continue to post?"): its Post now goes ahead when the caption is still the post's,
        // read with the button itself, and is clicked where it was read, once: a question still showing after that
        // is left as it is, as a second click could post the video twice. Done when the upload page moves on.
        let answered = false;
        let unanswered = false;
        await waitFor(profile, async () => {
          const state = await pageState(profile);
          if (!state) return null;
          // A video TikTok is still sending: Post now waits until it's in, as Post did (holdsFiles).
          if (state.asking && !answered && state.uploading) return null;
          if (state.asking && !answered) {
            await bringIntoView(profile, 'next');
            // A caption TikTok changed by then stops it: the question goes unanswered.
            const { state: now, button: postNow } = await readyToPress(profile, (seen) => {
              if (!seen?.asking) return;
              holdsWords(SITE, seen, request.text, caption);
              // The page still holds exactly one video, wholly in, as the look before Post asked: Post now sends what
              // the page holds.
              holdsFiles(SITE, seen, 1);
            }, 'next');
            // The question gone (TikTok went on by itself), or Post now not clear yet: nothing pressed, looked at again.
            if (!now.asking || !postNow.found || !postNow.inView || !postNow.clear) return null;
            answered = true;
            await act(profile, [{ do: 'click', x: postNow.x, y: postNow.y }]);
            return null;
          }
          // Anything else over the page is left as it is: the app answers only TikTok's own question.
          unanswered = !!state.covered && !state.asking;
          return state.step !== 'details' || state.url !== ready.url ? true : null;
        }, { timeout: 3 * 60_000, every: 1000, late: 'timeout' }).catch((error) => {
          // A caption that changed by then: TikTok's question goes unanswered, so nothing more is pressed.
          if (error instanceof SocialSendError && error.retry) throw error;
        });
        for (let attempt = 0; attempt < 4; attempt += 1) {
          if (attempt > 0) await sleep(10_000, context.signal);
          const found = await lookOnProfile(profile, request.account, request.text, pressedAt, context.signal);
          if (found && found !== 'unknown') return found;
        }
        if (unanswered) throw new SocialSendError("TikTok showed something after Post that the app doesn't answer, so the video may not have gone out. Click Open TikTok in Accounts and look", { unsure: true });
        throw new SocialSendError("TikTok didn't show the video on the profile after Post was pressed, so it may be there", { unsure: true });
      } catch (error) {
        if (error instanceof SocialSendError && error.unsure) throw error;
        console.error('Social: the TikTok window stopped after Post', error);
        throw new SocialSendError('The TikTok window stopped before TikTok confirmed the video, so it may be there', { unsure: true });
      }
    } catch (error) {
      if (error instanceof WindowClosedError) throw new SocialSendError('The TikTok window closed before the video was ready. The app tries again in a few minutes', { retry: true });
      throw error;
    } finally {
      await unstage(profile).catch(() => {});
    }
  }, { account: request.account, signal: context.signal });
}

export async function findInWindow(account: Account, secrets: Record<string, string>, text: string, after: number, context: ConnectorContext): Promise<Published | null | 'unknown'> {
  const profile = profileOf(secrets);
  return inWindow(SITE, profile, 'Checking TikTok', `https://www.tiktok.com/@${account.handle}`, async () => {
    await checkSignIn(SITE, profile, account);
    return lookOnProfile(profile, account, text, after, context.signal);
  });
}

export async function recentInWindow(account: Account, secrets: Record<string, string>, since: number, context: ConnectorContext): Promise<RemotePost[]> {
  const profile = profileOf(secrets);
  return inWindow(SITE, profile, 'Reading TikTok', `https://www.tiktok.com/@${account.handle}`, async () => {
    await checkSignIn(SITE, profile, account);
    await pageReady(SITE, profile, () => true, context.signal, "TikTok's profile didn't open in time. Try again in a few minutes");
    const videos = await waitFor(profile, async () => {
      const found = (await read<PageArticle[]>(profile, { q: 'articles' })) ?? [];
      return found.length > 0 ? found : null;
    }, { timeout: 20_000, signal: context.signal, late: 'none' }).catch(() => [] as PageArticle[]);
    return videos.filter((video) => video.postedAt >= since).map((video) => ({ remoteId: video.id, url: videoUrl(account.handle, video.id), text: video.text, postedAt: video.postedAt || timeOfVideo(video.id), thumb: video.thumb, views: video.views }));
  });
}

export async function statsInWindow(account: Account, secrets: Record<string, string>, posts: Published[], context: ConnectorContext): Promise<RemotePost[]> {
  const ids = posts.map((post) => post.remoteId).filter((id) => timeOfVideo(id) > 0);
  if (ids.length === 0) return [];
  const recent = await recentInWindow(account, secrets, Math.min(...ids.map(timeOfVideo)) - 60_000, context);
  return recent.filter((post) => ids.includes(post.remoteId));
}

export async function followersInWindow(account: Account, secrets: Record<string, string>, context: ConnectorContext): Promise<number | null> {
  const profile = profileOf(secrets);
  return inWindow(SITE, profile, 'Reading TikTok', `https://www.tiktok.com/@${account.handle}`, async () => {
    await checkSignIn(SITE, profile, account);
    const page = await waitFor(profile, async () => {
      const found = await read<PageProfile>(profile, { q: 'profile', handle: account.handle });
      return found?.followers !== undefined ? found : null;
    }, { timeout: 20_000, signal: context.signal, late: 'none' }).catch(() => null);
    return page?.followers ?? null;
  });
}

/** Who signed in: the id from the multi_sids cookie, the handle from the site's own profile link, the rest from the profile page. */
async function whoIs(profile: string, signal?: AbortSignal): Promise<{ handle: string; name: string; avatar?: string }> {
  const handle = await stateAfter(SITE, profile, 'https://www.tiktok.com/', 'Sign in to TikTok', (state) => state.handle, { timeout: 30_000, signal, late: "TikTok didn't say which account this is" });
  await openWindow(profile, 'tiktok', `https://www.tiktok.com/@${handle}`, { show: false, title: 'Sign in to TikTok' });
  const page = await waitFor(profile, async () => {
    const found = await read<PageProfile>(profile, { q: 'profile', handle });
    return found?.found ? found : null;
  }, { timeout: 15_000, signal, late: 'no profile' }).catch(() => null);
  return { handle, name: page?.name || handle, avatar: page?.avatar };
}

export async function connectTikTokInWindow(context: ConnectorContext, given?: string, expected?: Expected): Promise<ConnectedAccount> {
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

export async function showTikTokWindow(secrets: Record<string, string>): Promise<void> {
  await showSiteWindow(SITE, secrets);
}

/** What TikTok's connector hands to this window for an account signed in on tiktok.com (connectors/site.ts). */
export const siteConnector: SiteConnector = {
  publish: (request, context) => publishInWindow({ ...request, settings: request.settings as Partial<TikTokSettings> }, context),
  find: (request, context) => findInWindow(request.account, request.secrets, request.text, request.after, context),
  recent: (request, context) => recentInWindow(request.account, request.secrets, request.since, context),
  stats: (request, context) => statsInWindow(request.account, request.secrets, request.posts, context),
  followers: (request, context) => followersInWindow(request.account, request.secrets, context),
};
