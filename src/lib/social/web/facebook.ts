// Facebook through the person's own signed-in facebook.com, in a window of
// the app (social_web.rs): no developer app, no Page token. Posts go to the
// signed-in profile's timeline with the audience Facebook uses for that
// profile's new posts (shown in the post window as "Public", "Friends",
// "Only me"...). The Graph API (connectors/facebook.ts) is still the way to
// post to a Page.
//
// A post: the home page's "What's on your mind?" opens Facebook's "Create
// post" window; the words are typed into its text box, the pictures or video
// put into its own file box, and its Post pressed. Facebook brings back an
// unsent draft in that window, so whatever it holds goes first.
//
// Facebook doesn't say where a new post is, and leaves each post's own link
// empty until the pointer passes over its date (reader/facebook.ts). So the
// post is confirmed on the profile: found by its words, then its date passed
// over with the pointer, the way a person's would, to read its address.
// Facebook spells its dates with hidden letters, so Check again can say a
// post is there, never that it isn't.

import { SocialSendError, type ConnectedAccount, type ConnectorContext, type Published, type RemotePost, type UploadFile } from '../connectors/types';
import type { PageArticle, PageProfile } from './protocol';
import {
  addressOf,
  boxOf,
  checkSignIn,
  clearBox,
  connectInWindow,
  goTo,
  inWindow,
  pageReady,
  pageState,
  plainWords,
  press,
  pressWhenThere,
  profileOf as siteProfileOf,
  putFiles,
  sameWords,
  showSiteWindow,
  stageMedia,
  typeWords,
  waitForFiles,
  type Account,
  type SiteFlow,
} from './site';
import { samePath } from './site';
import { SITES } from './sites';
import { act, openWindow, read, sleep, unstage, waitFor, WindowClosedError } from './window';

const HOME = 'https://www.facebook.com/';
const ME = 'https://www.facebook.com/me';

/** facebook.com/me goes on to the profile's own address: any profile page is it. */
export function samePage(current: string, wanted: string): boolean {
  if (/^https:\/\/www\.facebook\.com\/me\/?$/.test(wanted)) return !!profileAddress(current);
  return samePath(current, wanted);
}

export const FACEBOOK_SITE: SiteFlow = { ...SITES.facebook, samePage };

/** The account's profile page: its own address, kept when it connected, else /me. */
const profilePage = (account: Account) => profileAddress(account.details.profileUrl) || ME;

const profileOf = (secrets: Record<string, string>) => siteProfileOf(FACEBOOK_SITE, secrets);
const postsOf = async (profile: string) => (await read<PageArticle[]>(profile, { q: 'articles' })) ?? [];

/** The account's page: its vanity address (facebook.com/<name>) or its numbered one (profile.php?id=). */
export function profileAddress(url: string | null | undefined): string {
  let parsed: URL;
  try {
    parsed = new URL(url ?? '');
  } catch {
    return '';
  }
  if (!/(^|\.)facebook\.com$/.test(parsed.hostname)) return '';
  if (parsed.pathname === '/profile.php' && /^\d+$/.test(parsed.searchParams.get('id') ?? '')) return `https://www.facebook.com/profile.php?id=${parsed.searchParams.get('id')}`;
  const name = /^\/([A-Za-z0-9.]{5,50})\/?$/.exec(parsed.pathname)?.[1] ?? '';
  const facebookPages = new Set(['me', 'home', 'login', 'watch', 'groups', 'marketplace', 'friends', 'gaming', 'reel', 'reels', 'stories', 'notifications', 'messages', 'settings', 'checkpoint', 'bookmarks', 'events', 'pages', 'profile.php']);
  return name && !facebookPages.has(name.toLowerCase()) ? `https://www.facebook.com/${name}` : '';
}

/** The handle shown for an account: its vanity name, or its id for a numbered address. */
export function handleOf(address: string, userId: string): string {
  const id = /[?&]id=(\d+)/.exec(address)?.[1];
  if (id) return id;
  return /facebook\.com\/([A-Za-z0-9.]+)/.exec(address)?.[1] ?? userId;
}

/** Opens Facebook's post window from the home page, and empties a draft Facebook brought back into it. */
async function openPostWindow(profile: string, signal?: AbortSignal): Promise<void> {
  const page = await pageReady(FACEBOOK_SITE, profile, (state) => state.composer || state.step === 'page', signal, "Facebook's page didn't show its post box in time. The app tries again in a few minutes");
  if (!page.composer) {
    if (!(await pressWhenThere(profile, 'start', 20_000, signal))) throw new SocialSendError("Facebook's \"What's on your mind?\" isn't on the page. The app tries again in a few minutes", { retry: true });
    await pageReady(FACEBOOK_SITE, profile, (state) => state.composer && state.inDialog, signal, "Facebook's post window didn't open in time. The app tries again in a few minutes");
  }
  // A draft Facebook kept: its pictures come out one by one (its words go when the post's are typed).
  for (let tries = 0; tries < 12; tries += 1) {
    const state = await pageState(profile);
    if (!state || state.attached === 0) break;
    if (!(await press(profile, 'remove-media'))) throw new SocialSendError("Facebook's post window holds pictures from an earlier draft that the app couldn't take out. Click Open Facebook in Accounts and empty it", { retry: true });
    await sleep(700, signal);
  }
}

async function addFiles(profile: string, media: UploadFile[], context: ConnectorContext): Promise<void> {
  const paths = await stageMedia(profile, media, context);
  await putFiles(FACEBOOK_SITE, profile, paths);
  await waitForFiles(FACEBOOK_SITE, profile, media, context, (state) => state.attached >= media.length && !state.uploading && state.postButton === 'enabled');
}

/**
 * Finds the post with these words among the first ones on the profile, made
 * since the send, and reads its address by passing the pointer over its date.
 * null when it isn't among them.
 */
async function lookOnProfile(profile: string, account: Account, text: string, signal?: AbortSignal): Promise<Published | null> {
  await goTo(FACEBOOK_SITE, profile, profilePage(account), 'Checking Facebook', signal);
  await pageReady(FACEBOOK_SITE, profile, () => true, signal, "Facebook's profile didn't open in time. Try again in a few minutes");
  // The profile lists its posts below its header: scroll until some show.
  let posts: PageArticle[] = [];
  for (let step = 0; step < 6 && posts.length === 0; step += 1) {
    posts = await waitFor(profile, async () => {
      const found = await postsOf(profile);
      return found.length > 0 ? found : null;
    }, { timeout: 4000, signal, late: 'none' }).catch(() => []);
    if (posts.length === 0) {
      const state = await pageState(profile);
      await act(profile, [{ do: 'wheel', x: (state?.width ?? 1000) / 2, y: (state?.height ?? 760) / 2, dy: 600 }]);
      await sleep(900, signal);
    }
  }
  // A new post is the first, or near it when the profile pins one or shows a life event first.
  const match = posts.slice(0, 4).find((post) => sameWords(post.text, text) || (!comparable(text) && !post.text));
  if (!match) return null;
  if (match.url && !match.id.startsWith('#')) return { remoteId: match.id, url: match.url };
  // Facebook fills the post's own link in when the pointer passes over its date.
  const place = match.id.slice(1);
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const date = await boxOf(profile, 'permalink', place);
    if (!date?.found) break;
    if (!date.inView) {
      const state = await pageState(profile);
      await act(profile, [{ do: 'wheel', x: (state?.width ?? 1000) / 2, y: (state?.height ?? 760) / 2, dy: Math.round(date.y - 240) }, { do: 'pause', ms: 500 }]);
      continue;
    }
    await act(profile, [{ do: 'hover', x: date.x, y: date.y }, { do: 'pause', ms: 900 }]);
    const filled = (await postsOf(profile)).find((post) => post.id !== match.id && sameWords(post.text, match.text) && !!post.url);
    if (filled?.url) return { remoteId: filled.id, url: filled.url };
  }
  // There, but Facebook didn't give its address: the profile is the best link there is, and the id says it's the app's own.
  return { remoteId: `site-${Date.now()}`, url: account.details.profileUrl || undefined };
}

const comparable = (text: string) => plainWords(text).trim();

/** Presses Post and waits for Facebook to take the post. From the press on, anything unclear means the post may be there. */
async function pressPost(profile: string, account: Account, text: string, media: UploadFile[], context: ConnectorContext): Promise<Published> {
  const before = await pageState(profile);
  const button = await boxOf(profile, 'post');
  if (!button?.found || before?.postButton !== 'enabled') throw new SocialSendError("Facebook's Post button stayed off. The app tries again in a few minutes", { retry: true });
  if (!button.inView || !button.clear) throw new SocialSendError("Something of Facebook's covers its Post button. Click Open Facebook in Accounts and close what Facebook shows", { retry: true });
  const pressedAt = Date.now();
  context.createSending?.();
  try {
    await act(profile, [{ do: 'click', x: button.x, y: button.y }]);
    const video = media.some((file) => file.kind === 'video');
    let keptSince = 0;
    const outcome = await waitFor(
      profile,
      async (): Promise<{ gone: true } | { refused: string } | null> => {
        const state = await pageState(profile);
        if (!state) return null;
        // The post window closes once Facebook has the post.
        if (!state.inDialog && !state.composer && Date.now() - pressedAt > 1500) return { gone: true };
        // Kept with the words and Post on again, for long enough that it isn't still sending: Facebook said no.
        const kept = state.composer && state.postButton === 'enabled' && plainWords(state.text) === plainWords(text) && !state.uploading;
        if (!kept) {
          keptSince = 0;
          return null;
        }
        keptSince ||= Date.now();
        return Date.now() - keptSince > 20_000 ? { refused: state.alerts[0] || state.toast?.text || 'Facebook kept the post in its window' } : null;
      },
      { timeout: video ? 10 * 60_000 : 2 * 60_000, every: 700, late: 'timeout' }
    ).catch((error) => {
      if (error instanceof SocialSendError && error.message === 'timeout') return { gone: true } as const;
      throw error;
    });
    if ('refused' in outcome) throw new SocialSendError(`Facebook didn't post it: ${outcome.refused}`);
    // Facebook shows a new post on the profile a moment after the window closes.
    for (let attempt = 0; attempt < 3; attempt += 1) {
      if (attempt > 0) await sleep(5000, context.signal);
      const found = await lookOnProfile(profile, account, text, context.signal);
      if (found) return found;
    }
    throw new SocialSendError("Facebook closed its post window but the post didn't show on the profile, so it may be there", { unsure: true });
  } catch (error) {
    if (error instanceof SocialSendError && (error.unsure || /^Facebook didn't post it/.test(error.message))) throw error;
    console.error('Social: the Facebook window stopped after Post', error);
    throw new SocialSendError('The Facebook window stopped before Facebook confirmed the post, so it may be there', { unsure: true });
  }
}

export interface WindowPost {
  account: Account;
  secrets: Record<string, string>;
  text: string;
  media: UploadFile[];
}

/** A post to the signed-in profile's timeline, from the account's window. */
export async function publishInWindow(request: WindowPost, context: ConnectorContext): Promise<Published> {
  const profile = profileOf(request.secrets);
  if (!request.text.trim() && request.media.length === 0) throw new SocialSendError('A Facebook post needs words or a picture');
  return inWindow(FACEBOOK_SITE, profile, 'Posting to Facebook', HOME, async () => {
    try {
      await checkSignIn(FACEBOOK_SITE, profile, request.account);
      await openPostWindow(profile, context.signal);
      // Whatever an earlier draft left in the box goes when the words are typed; with no words, it goes on its own.
      const state = await pageState(profile);
      if (request.text.trim()) await typeWords(FACEBOOK_SITE, profile, request.text, context.signal);
      else if (state?.text.trim()) await clearBox(FACEBOOK_SITE, profile, context.signal);
      if (request.media.length > 0) await addFiles(profile, request.media, context);
      return await pressPost(profile, request.account, request.text, request.media, context);
    } catch (error) {
      if (error instanceof WindowClosedError) throw new SocialSendError('The Facebook window closed before the post was ready. The app tries again in a few minutes', { retry: true });
      throw error;
    } finally {
      await unstage(profile).catch(() => {});
    }
  });
}

/**
 * Check again: looks for a post with these words among the newest on the
 * profile. Facebook's dates can't be read, so a post that isn't there is
 * 'unknown', never "not there": only the person can say.
 */
export async function findInWindow(account: Account, secrets: Record<string, string>, text: string, _after: number, context: ConnectorContext): Promise<Published | 'unknown'> {
  if (!comparable(text)) return 'unknown';
  const profile = profileOf(secrets);
  return inWindow(FACEBOOK_SITE, profile, 'Checking Facebook', profilePage(account), async () => {
    await checkSignIn(FACEBOOK_SITE, profile, account);
    return (await lookOnProfile(profile, account, text, context.signal)) ?? 'unknown';
  });
}

/** The numbers of the newest posts on the profile, for the ones the app sent. */
export async function statsInWindow(account: Account, secrets: Record<string, string>, posts: Published[], context: ConnectorContext): Promise<RemotePost[]> {
  const wanted = new Set(posts.map((post) => post.remoteId));
  if (wanted.size === 0) return [];
  const profile = profileOf(secrets);
  return inWindow(FACEBOOK_SITE, profile, 'Reading Facebook', profilePage(account), async () => {
    await checkSignIn(FACEBOOK_SITE, profile, account);
    await pageReady(FACEBOOK_SITE, profile, () => true, context.signal, "Facebook's profile didn't open in time. Try again in a few minutes");
    const seen = new Map<string, PageArticle>();
    for (let page = 0; page < 6; page += 1) {
      for (const post of await postsOf(profile)) if (!post.id.startsWith('#')) seen.set(post.id, post);
      if ([...wanted].every((id) => seen.has(id))) break;
      const state = await pageState(profile);
      await act(profile, [{ do: 'wheel', x: (state?.width ?? 1000) / 2, y: (state?.height ?? 760) / 2, dy: Math.round((state?.height ?? 760) * 0.9) }]);
      await sleep(1500, context.signal);
    }
    return [...wanted].flatMap((id) => {
      const post = seen.get(id);
      return post ? [{ remoteId: id, url: post.url, text: post.text, postedAt: 0, thumb: post.thumb, likes: post.likes, comments: post.replies, reposts: post.reposts }] : [];
    });
  });
}

/**
 * Who the window is signed in as: the id is the c_user cookie's, the address
 * is where facebook.com/me sends the window, read from the window itself,
 * and the name and picture are the profile page's.
 */
async function whoIs(profile: string, userId: string, signal?: AbortSignal): Promise<{ handle: string; name: string; avatar?: string; address: string }> {
  await openWindow(profile, 'facebook', ME, { show: false, title: 'Sign in to Facebook' });
  const address = await addressOf(profile, profileAddress, 30_000, signal, "Facebook didn't say which account this is");
  const page = await waitFor(profile, async () => {
    const found = await read<PageProfile>(profile, { q: 'profile', handle: '' });
    return found?.found ? found : null;
  }, { timeout: 15_000, signal, late: 'no profile' }).catch(() => null);
  const handle = handleOf(address, userId);
  return { handle, name: page?.name || handle, avatar: page?.avatar, address };
}

/** Opens Facebook in a window of the app for the person to sign in, and connects their profile once they have. */
export async function connectFacebookInWindow(context: ConnectorContext, given?: string): Promise<ConnectedAccount> {
  return connectInWindow(
    FACEBOOK_SITE,
    context,
    {
      signedIn: (session) => session.signedIn && !!session.userId,
      identify: async (profile, session, signal) => {
        const user = await whoIs(profile, session.userId, signal);
        return { remoteId: session.userId, handle: user.handle, name: user.name, avatar: user.avatar, details: { profileUrl: user.address } };
      },
    },
    given
  );
}

export async function showFacebookWindow(secrets: Record<string, string>): Promise<void> {
  await showSiteWindow(FACEBOOK_SITE, secrets);
}
