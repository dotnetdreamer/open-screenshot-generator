// YouTube through the person's own signed-in YouTube Studio, in a window of
// the app (social_web.rs): no Google Cloud project, no OAuth consent screen,
// and none of the API's rule that keeps videos from unchecked projects
// private. Videos only, as on the API.
//
// A video: Studio's upload window (…/videos/upload?d=ud) takes the file in its
// own file box; the title, the description and "made for kids" are filled in
// on its Details step, the tags under Show more; Next goes through Video
// elements and Checks to Visibility, where Public, Unlisted or Private is
// picked; Done publishes. Studio shows the video's own link as soon as the
// upload starts, so its id is known before anything is published.
//
// Signing in is Google's own page. Google may turn away a sign-in in a window
// it doesn't take for a browser; the person then connects YouTube through
// its API.
//
// Built from YouTube Studio as it was in 2025; not yet checked on a live
// account (reader/youtube.ts).

import { type SiteConnector } from '../connectors/site';
import { SocialSendError, type ConnectedAccount, type ConnectorContext, type Published, type RemotePost, type UploadFile } from '../connectors/types';
import type { YouTubeSettings } from '../types';
import type { Box, PageArticle, PageProfile, PageState, WebAction } from './protocol';
import { channelOf, videoIdOf } from './reader/youtube';
import {
  addressAfter,
  bringIntoView,
  checkSignIn,
  connectInWindow,
  emptyOfFiles,
  goTo,
  holdsFiles,
  holdsWords,
  inWindow,
  NEXT_AGAIN,
  loadedSince,
  pageNow,
  pageReady,
  pageState,
  plainWords,
  press,
  pressWhenThere,
  profileOf as siteProfileOf,
  putFiles,
  readyToPress,
  setWords,
  showSiteWindow,
  stageMedia,
  typeWords,
  uploadWait,
  type Account,
  type Expected,
  type SiteFlow,
} from './site';
import { SITES } from './sites';
import { act, openWindow, read, sleep, unstage, waitFor, windowInfo, WindowClosedError } from './window';

// No cookie names the channel, so a video first checks Studio stays on the account's channel (isAccount).
const SITE: SiteFlow = { ...SITES.youtube, isAccount: (profile, account, signal) => isAccount(profile, account, signal) };
const TITLE_LIMIT = 100;

const profileOf = (secrets: Record<string, string>) => siteProfileOf(SITE, secrets);
const channelId = (account: Account) => account.details.channelId || account.remoteId;

/**
 * Whether the window can post as this channel: Studio opened at the channel
 * stays there when the signed-in Google account has it, and goes on to
 * another channel when it doesn't. Read from the window's address once the
 * page has settled.
 */
async function isAccount(profile: string, account: Account, signal?: AbortSignal): Promise<boolean> {
  const wanted = channelId(account);
  // The page loaded for this, not the Studio page before it, which may be at this very channel.
  const before = await pageNow(SITE, profile, signal);
  await openWindow(profile, 'youtube', `https://studio.youtube.com/channel/${wanted}`, { show: false, title: 'Checking YouTube' });
  const loaded = await waitFor(profile, async () => {
    const state = await pageState(profile);
    return loadedSince(state, before) && state.ready === 'complete' && state.signedIn !== null ? state : null;
  }, { timeout: 45_000, signal, late: "YouTube Studio didn't open in time. The app tries again in a few minutes", retry: true });
  // Studio sends a channel the account doesn't have on to one it has, after the page has loaded: the channel that
  // counts is the one shown once the same page has stood for two seconds.
  let seen = loaded.since;
  for (let looks = 0; looks < 5; looks += 1) {
    await sleep(2000, signal);
    const now = await pageState(profile);
    if (now && now.since === seen) return channelOf((await windowInfo(profile)).url) === wanted;
    seen = now?.since;
  }
  throw new SocialSendError("YouTube Studio kept loading. The app tries again in a few minutes", { retry: true });
}
const uploadPage = (account: Account) => `https://studio.youtube.com/channel/${channelId(account)}/videos/upload?d=ud`;
const contentPage = (account: Account) => `https://studio.youtube.com/channel/${channelId(account)}/videos/upload`;

export function videoUrl(id: string): string {
  return `https://youtu.be/${id}`;
}

/** The title Studio gets: the one the post has, else the caption's first line, cut to YouTube's 100 characters. */
export function titleFor(settings: Partial<YouTubeSettings> | undefined, text: string): string {
  const own = (settings?.title ?? '').trim();
  const first = plainWords(text).split('\n').find((line) => line.trim()) ?? '';
  const title = (own || first || 'Video').replace(/[<>]/g, '');
  return [...title].slice(0, TITLE_LIMIT).join('').trim();
}

/** Picks one of Studio's radio buttons by its name and waits until the page says it's picked. */
async function pick(profile: string, name: string, picked: (state: PageState) => boolean, signal?: AbortSignal): Promise<void> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const state = await pageState(profile);
    if (state && picked(state)) return;
    const box = await read<Box>(profile, { q: 'box', target: 'setting', name });
    if (box?.found && box.inView && box.clear) await act(profile, [{ do: 'click', x: box.x, y: box.y }]);
    else if (box?.found) {
      const now = await pageState(profile);
      await act(profile, [{ do: 'wheel', x: (now?.width ?? 1000) / 2, y: (now?.height ?? 760) / 2, dy: Math.round(box.y - 300) }, { do: 'pause', ms: 400 }]);
    }
    await sleep(500, signal);
  }
  const state = await pageState(profile);
  if (!state || !picked(state)) throw new SocialSendError(`YouTube Studio didn't take ${name.toLowerCase().replace(/_/g, ' ')}. The app tries again in a few minutes`, { retry: true });
}

/**
 * Next, until the upload window reaches `step`. Next is pressed once a step,
 * and on the same step again only when it still shows NEXT_AGAIN later: a
 * press Studio is still taking would otherwise land on what the next step
 * draws in Next's place, Publish (Done) on Visibility. Pressed where it was
 * read, with the window read again with it still on the same step.
 */
async function nextUntil(profile: string, step: string, signal?: AbortSignal): Promise<void> {
  let pressedOn = '';
  let pressedAt = 0;
  await waitFor(profile, async () => {
    const state = await pageState(profile);
    if (!state) return null;
    if (state.step === step) return true;
    if (state.nextButton !== 'enabled' || (state.step === pressedOn && Date.now() - pressedAt < NEXT_AGAIN)) return null;
    const next = await bringIntoView(profile, 'next');
    const now = await pageState(profile);
    if (!next?.inView || !next.clear || !now || now.step !== state.step) return null;
    pressedOn = state.step ?? '';
    pressedAt = Date.now();
    await act(profile, [{ do: 'click', x: next.x, y: next.y }]);
    return null;
  }, { timeout: 90_000, every: 600, signal, late: "YouTube Studio's upload window didn't get to Visibility in time. The app tries again in a few minutes", retry: true });
}

export interface WindowPost {
  account: Account;
  secrets: Record<string, string>;
  text: string;
  media: UploadFile[];
  settings?: Partial<YouTubeSettings>;
}

export async function publishInWindow(request: WindowPost, context: ConnectorContext): Promise<Published> {
  const profile = profileOf(request.secrets);
  const video = request.media.find((file) => file.kind === 'video');
  if (!video) throw new SocialSendError('A YouTube post needs a video');
  const settings = request.settings ?? {};
  const privacy = (settings.privacy ?? 'public').toUpperCase();
  return inWindow(SITE, profile, 'Posting to YouTube', uploadPage(request.account), async () => {
    try {
      await checkSignIn(SITE, profile, request.account);
      await pageReady(SITE, profile, (state) => state.step === 'pick' || state.step === 'details', context.signal, "YouTube Studio's upload window didn't open in time. The app tries again in a few minutes");
      const paths = await stageMedia(profile, [video], context);
      // The window still asks for the video, holding none: another video's details (an upload left in the window) stop
      // the post, or its title, description and Publish would go to that video.
      const asking = (state: PageState) => state.step === 'pick';
      await emptyOfFiles(SITE, profile, asking, context.signal);
      await putFiles(SITE, profile, paths, asking);
      // The Details step, with the video's own link: its id from here on.
      const details = await pageReady(SITE, profile, (state) => state.step === 'details' && !!state.toast?.status, context.signal, "YouTube Studio didn't take the video in time. The app tries again in a few minutes");
      const id = details.toast?.status ?? '';
      const title = titleFor(settings, request.text);
      const tags = settings.tags ?? [];
      const kids = settings.madeForKids ? 'yes' : 'no';
      await typeWords(SITE, profile, title, context.signal, { target: 'title', shows: (state) => state.settings?.title ?? '', called: "YouTube Studio's title box" });
      // A video without a description goes without one, whatever the channel's upload defaults put in the box.
      await setWords(SITE, profile, request.text, context.signal, { target: 'description', called: "YouTube Studio's description box" });
      await pick(profile, settings.madeForKids ? 'VIDEO_MADE_FOR_KIDS_MFK' : 'VIDEO_MADE_FOR_KIDS_NOT_MFK', (state) => state.settings?.kids === kids, context.signal);
      await setTags(profile, tags, context.signal);
      await nextUntil(profile, 'visibility', context.signal);
      await pick(profile, privacy, (state) => state.settings?.privacy === privacy, context.signal);
      // The whole video in before Publish: Studio takes Publish while it still uploads, and the upload stops when the
      // window closes after the post, so a video published while still on its way may never arrive.
      await waitFor(profile, async () => {
        const state = await pageState(profile);
        return state && !state.uploading ? true : null;
      }, { timeout: uploadWait(video.blob.size), every: 1000, signal: context.signal, late: "YouTube Studio didn't finish taking the video in time. The app tries again in a few minutes", retry: true });
      // Publish is steps after the boxes: everything the video holds is read again here, where Studio can have put its
      // upload defaults back, and again once the sender has noted the press, with Publish itself in view and clear.
      const ready = (state: PageState | null, button: Box | null) => {
        if (state?.postButton !== 'enabled' || !button?.found) throw new SocialSendError("YouTube Studio's Publish stayed off. The app tries again in a few minutes", { retry: true });
        if (!button.inView || !button.clear) throw new SocialSendError("Something of Studio's covers its Publish button. Click Open YouTube in Accounts and close what Studio shows", { retry: true });
        // On Visibility, with no window saying a video was published already: what follows the click is this video's.
        if (state.step !== 'visibility') throw new SocialSendError("YouTube Studio's upload window isn't on Visibility. The app tries again in a few minutes", { retry: true });
        if (state.settings?.held !== 'yes') throw new SocialSendError("YouTube Studio's upload window didn't show what the video holds. The app tries again in a few minutes", { retry: true });
        holdsWords(SITE, state, title, { shows: (found) => found.settings?.heldTitle ?? '', called: "YouTube Studio's title box" });
        holdsWords(SITE, state, request.text, { shows: (found) => found.settings?.heldDescription ?? '', called: "YouTube Studio's description box" });
        if (!sameTags(state.settings?.heldTags ?? '', tags)) throw new SocialSendError("YouTube Studio's tags aren't the post's. The app tries again in a few minutes", { retry: true });
        if (state.settings?.heldKids !== kids) throw new SocialSendError("YouTube Studio's \"made for kids\" isn't the post's. The app tries again in a few minutes", { retry: true });
        if (state.settings?.privacy !== privacy) throw new SocialSendError("YouTube Studio's visibility isn't the post's. The app tries again in a few minutes", { retry: true });
        holdsFiles(SITE, state, 1);
        // Still the video the post's file made: Publish goes to the one the window is on.
        if (state.toast?.status !== id) throw new SocialSendError("YouTube Studio's upload window shows another video than the post's. The app tries again in a few minutes", { retry: true });
      };
      await bringIntoView(profile, 'post');
      await readyToPress(profile, ready);
      // From Publish on, Check again asks about this video by its id.
      const ref = id || undefined;
      await context.createSending?.();
      // Read again once that's written, and Publish clicked where it was seen, with nothing in between.
      const { button } = await readyToPress(profile, ready);
      try {
        await act(profile, [{ do: 'click', x: button.x, y: button.y }]);
        // Published only once Studio says so: its "Video published" window, or the one saying it goes out when processing ends.
        // An upload window still open, or one that went without either, may have left the video a draft.
        const published = await waitFor(profile, async () => {
          const state = await pageState(profile);
          return state?.step === 'published' ? state : null;
        }, { timeout: 120_000, every: 1000, late: 'timeout' }).catch((error) => {
          if (error instanceof SocialSendError && error.message === 'timeout') return null;
          throw error;
        });
        if (!published) throw new SocialSendError("YouTube Studio didn't say the video was published, so it may still be a draft. Look in Studio", { unsure: true, ref });
        // Studio's window names the video it published, and only that one is the post's: a window naming another one, or
        // none or two (reader/youtube.ts publishedVideo), leaves the post's unknown.
        const said = published.settings?.published ?? '';
        if (!said) throw new SocialSendError("YouTube Studio didn't show which video it published, so the post's may still be a draft. Look in Studio", { unsure: true, ref });
        if (said !== id) throw new SocialSendError("YouTube Studio said it published another video than the post's, so the post's may still be a draft. Look in Studio", { unsure: true, ref });
        await press(profile, 'close').catch(() => false);
      } catch (error) {
        // Unsure as it is; anything else after the click may have published it, so it is never tried again on its own.
        if (error instanceof SocialSendError && error.unsure) throw error;
        throw new SocialSendError('The YouTube window stopped before Studio confirmed the video, so it may be there', { unsure: true, ref });
      }
      if (!id) throw new SocialSendError("YouTube Studio didn't show the video's link, so it may be there", { unsure: true });
      return { remoteId: id, url: videoUrl(id) };
    } catch (error) {
      if (error instanceof WindowClosedError) throw new SocialSendError('The YouTube window closed before the video was ready. The app tries again in a few minutes', { retry: true });
      throw error;
    } finally {
      await unstage(profile).catch(() => {});
    }
  }, { account: request.account, signal: context.signal });
}

/** A tag as compared: no # in front, spaces squeezed, small letters. */
const tagKey = (tag: string) => tag.replace(/^#/, '').replace(/\s+/g, ' ').trim().toLowerCase();

/** Whether the chips (one tag a line, as the page says them) are the post's tags, no more and no fewer. */
export function sameTags(chips: string, tags: string[]): boolean {
  const shown = [...new Set(chips.split('\n').map(tagKey).filter(Boolean))].sort();
  const wanted = [...new Set(tags.map(tagKey).filter(Boolean))].sort();
  return shown.length === wanted.length && shown.every((tag, index) => tag === wanted[index]);
}

/**
 * The tags box under Show more holding the post's tags and no others: the
 * chips the channel's upload defaults put there are taken out (Backspace in
 * the empty box takes the last chip), and the post's tags typed, which makes
 * each one a chip. Checked by the chips' own words, so a post whose tags
 * Studio didn't take, took otherwise, or kept others beside, stops before
 * anything is published rather than going out with tags it doesn't have.
 */
async function setTags(profile: string, tags: string[], signal?: AbortSignal): Promise<void> {
  const held = (state: PageState | null) => state?.settings?.heldTags ?? state?.settings?.tags ?? '';
  const before = held(await pageState(profile));
  // Nothing to take out and nothing to put in: the box stays closed.
  if (!before.trim() && tags.length === 0) return;
  await press(profile, 'option');
  await sleep(800, signal);
  if (!(await pressWhenThere(profile, 'link', 5000, signal))) throw new SocialSendError("YouTube Studio's tags box isn't on the page. Take the tags out of the post, or connect YouTube's API");
  const chips = before.split('\n').filter((tag) => tag.trim()).length;
  if (chips > 0) await act(profile, [{ do: 'key', key: 'select-all' }, { do: 'key', key: 'backspace' }, ...Array.from({ length: chips }, (): WebAction => ({ do: 'key', key: 'backspace' })), { do: 'pause', ms: 300 }]);
  if (tags.length > 0) await act(profile, [{ do: 'text', text: `${tags.join(', ')},` }]);
  const taken = await waitFor(profile, async () => (sameTags(held(await pageState(profile)), tags) ? true : null), { timeout: 8000, signal, late: 'tags' }).catch((error) => {
    if (error instanceof SocialSendError && error.message === 'tags') return false;
    throw error;
  });
  if (taken) return;
  if (tags.length === 0) throw new SocialSendError("YouTube Studio keeps tags in the video that the post doesn't have (the channel's upload defaults). Take them out of the upload defaults in Studio's settings, or connect YouTube's API");
  throw new SocialSendError("YouTube Studio didn't take the tags. Take them out of the post, or connect YouTube's API");
}

/** The channel's videos from Studio's Content page. */
async function readContent(profile: string, account: Account, signal?: AbortSignal): Promise<PageArticle[]> {
  await goTo(SITE, profile, contentPage(account), 'Reading YouTube', signal);
  await pageReady(SITE, profile, () => true, signal, "YouTube Studio's Content page didn't open in time. Try again in a few minutes");
  return waitFor(profile, async () => {
    const found = (await read<PageArticle[]>(profile, { q: 'articles' })) ?? [];
    return found.length > 0 ? found : null;
  }, { timeout: 20_000, signal, late: 'none' }).catch(() => [] as PageArticle[]);
}

/**
 * Check again, for the video the send uploaded (`ref`, its id from Studio):
 * YouTube's public oEmbed answers only for a video anyone with its link can
 * watch, so an answer means it was published, public or unlisted. A private
 * video, a draft and one still processing all look the same from outside,
 * so anything else is 'unknown'. Without the id, a video found by its title
 * could be an older one with the same title: 'unknown' too.
 */
export async function findInWindow(_account: Account, _secrets: Record<string, string>, _text: string, _after: number, context: ConnectorContext, ref?: string): Promise<Published | 'unknown'> {
  const id = /^[A-Za-z0-9_-]{11}$/.test(ref ?? '') ? ref! : '';
  if (!id) return 'unknown';
  const watch = `https://www.youtube.com/watch?v=${id}`;
  const answer = await context.fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(watch)}`, { signal: context.signal }).catch(() => null);
  return answer?.ok ? { remoteId: id, url: videoUrl(id) } : 'unknown';
}

export async function statsInWindow(account: Account, secrets: Record<string, string>, posts: Published[], context: ConnectorContext): Promise<RemotePost[]> {
  const ids = new Set(posts.map((post) => post.remoteId));
  if (ids.size === 0) return [];
  const profile = profileOf(secrets);
  return inWindow(SITE, profile, 'Reading YouTube', contentPage(account), async () => {
    await checkSignIn(SITE, profile, account);
    const videos = await readContent(profile, account, context.signal);
    return videos.filter((video) => ids.has(video.id)).map((video) => ({ remoteId: video.id, url: videoUrl(video.id), text: video.text, postedAt: video.postedAt || 0, thumb: video.thumb, views: video.views, comments: video.replies, likes: video.likes }));
  });
}

/** Who signed in: Studio's address names the channel, and its menu the channel's name, picture and @handle. */
async function whoIs(profile: string, signal?: AbortSignal): Promise<{ channel: string; handle: string; name: string; avatar?: string }> {
  const channel = await addressAfter(SITE, profile, 'https://studio.youtube.com/', 'Sign in to YouTube', channelOf, 45_000, signal, "YouTube didn't say which channel this is. If it asked to make a channel, make one on youtube.com and try again");
  const page = await waitFor(profile, async () => {
    const found = await read<PageProfile>(profile, { q: 'profile', handle: '' });
    return found?.found ? found : null;
  }, { timeout: 20_000, signal, late: 'no profile' }).catch(() => null);
  return { channel, handle: page?.handle || channel, name: page?.name || page?.handle || channel, avatar: page?.avatar };
}

export async function connectYouTubeInWindow(context: ConnectorContext, given?: string, expected?: Expected): Promise<ConnectedAccount> {
  return connectInWindow(
    SITE,
    context,
    {
      identify: async (profile, _session, signal) => {
        const user = await whoIs(profile, signal);
        return { remoteId: user.channel, handle: user.handle, name: user.name, avatar: user.avatar, details: { channelId: user.channel } };
      },
    },
    given,
    expected
  );
}

export async function showYouTubeWindow(secrets: Record<string, string>): Promise<void> {
  await showSiteWindow(SITE, secrets);
}

export { videoIdOf };

/** What YouTube's connector hands to this window for a channel signed in on YouTube Studio (connectors/site.ts). */
export const siteConnector: SiteConnector = {
  publish: (request, context) => publishInWindow({ ...request, settings: request.settings as Partial<YouTubeSettings> }, context),
  find: (request, context) => findInWindow(request.account, request.secrets, request.text, request.after, context, request.ref),
  stats: (request, context) => statsInWindow(request.account, request.secrets, request.posts, context),
};
