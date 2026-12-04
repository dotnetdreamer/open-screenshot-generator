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
import type { Box, PageArticle, PageProfile, PageState } from './protocol';
import {
  addressAfter,
  afterRefusal,
  boxOf,
  bringIntoView,
  checkSignIn,
  connectInWindow,
  earlierOf,
  earlierRef,
  emptyOfFiles,
  goTo,
  hasWords,
  holdsFiles,
  holdsWords,
  idKey,
  inWindow,
  madeSinceIn,
  NO_ID_BEFORE,
  NO_ID_NOW,
  pageReady,
  pageState,
  plainWords,
  press,
  PressWords,
  pressWhenThere,
  profileOf as siteProfileOf,
  putFiles,
  readyToPress,
  samePost,
  setWords,
  showSiteWindow,
  stageMedia,
  waitForFiles,
  wordsKey,
  type Account,
  type Earlier,
  type Expected,
  type SiteFlow,
} from './site';
import { samePath } from './site';
import { SITES } from './sites';
import { act, read, sleep, unstage, waitFor, WindowClosedError } from './window';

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
  // Nothing in the post window before the post's own files (openPostWindow took a draft's out): every file it shows
  // after is one of them.
  await emptyOfFiles(FACEBOOK_SITE, profile, () => true, context.signal);
  await putFiles(FACEBOOK_SITE, profile, paths);
  await waitForFiles(FACEBOOK_SITE, profile, media, context, (state) => state.attached >= media.length && !state.uploading && state.postButton === 'enabled');
}

/** How many of the profile's first posts are read before Post is pressed (Earlier): past a pinned post or a life event kept on top. */
const BEFORE = 6;

/**
 * The profile's first posts, in the order it lists them: scrolling until
 * `want` show, or two scrolls bring no more (the profile has no more, or
 * Facebook stopped loading). A short list is what was read, never more.
 */
async function profilePosts(profile: string, account: Account, signal?: AbortSignal, want = BEFORE): Promise<PageArticle[]> {
  await goTo(FACEBOOK_SITE, profile, profilePage(account), 'Checking Facebook', signal);
  await pageReady(FACEBOOK_SITE, profile, () => true, signal, "Facebook's profile didn't open in time. Try again in a few minutes");
  const scroll = async () => {
    const state = await pageState(profile);
    await act(profile, [{ do: 'wheel', x: (state?.width ?? 1000) / 2, y: (state?.height ?? 760) / 2, dy: 600 }]);
    await sleep(900, signal);
  };
  // The profile lists its posts below its header: scroll until some show.
  let posts: PageArticle[] = [];
  for (let step = 0; step < 6 && posts.length === 0; step += 1) {
    posts = await waitFor(profile, async () => {
      const found = await postsOf(profile);
      return found.length > 0 ? found : null;
    }, { timeout: 4000, signal, late: 'none' }).catch(() => []);
    if (posts.length === 0) await scroll();
  }
  // Then on, until enough show: Facebook adds posts below as the page scrolls.
  for (let still = 0; posts.length > 0 && posts.length < want && still < 2; ) {
    await scroll();
    const more = await postsOf(profile);
    if (more.length > posts.length) {
      posts = more;
      still = 0;
    } else {
      still += 1;
    }
  }
  return posts;
}

/** A post the new one could be taken for: the same words and links, or for a post without words, one without. */
const alike = (post: PageArticle, text: string) => (hasWords(text) ? samePost(post.text, text) : !post.text.trim());

/**
 * A post that could be the new one though the page didn't show it as alike:
 * for a post with words, one that shows none (its words not drawn yet, or
 * cut to nothing).
 */
const unread = (post: PageArticle, text: string) => hasWords(text) && !hasWords(post.text);

/**
 * A post's own address: given, or filled in by Facebook when the pointer
 * passes over its date (reader/facebook.ts), as it does for a person. null
 * when Facebook doesn't give it.
 */
async function permalinkOf(profile: string, post: PageArticle): Promise<Published | null> {
  if (post.url && !post.id.startsWith('#')) return { remoteId: post.id, url: post.url };
  const place = post.id.slice(1);
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const date = await boxOf(profile, 'permalink', place);
    if (!date?.found) break;
    if (!date.inView) {
      const state = await pageState(profile);
      await act(profile, [{ do: 'wheel', x: (state?.width ?? 1000) / 2, y: (state?.height ?? 760) / 2, dy: Math.round(date.y - 240) }, { do: 'pause', ms: 500 }]);
      continue;
    }
    await act(profile, [{ do: 'hover', x: date.x, y: date.y }, { do: 'pause', ms: 900 }]);
    // The same post, at the same place in the list, now with its own address.
    const filled = (await postsOf(profile)).find((entry) => entry.place === place && !!entry.url && !entry.id.startsWith('#'));
    if (filled?.url) return { remoteId: filled.id, url: filled.url };
  }
  return null;
}

/**
 * How many posts a profile can keep above its newest one (a pinned post, a
 * life event). A post made since shows under those, so a list from before
 * that reaches no further down can't say a new post isn't there.
 */
const KEPT_ON_TOP = 2;

/**
 * The profile's posts in order, each by what tells it apart (Earlier): a
 * post the new one could be taken for by its address, found with the pointer
 * (NO_ID_BEFORE or NO_ID_NOW when Facebook gives none), any other by its
 * words, as Facebook's dates can't be read.
 */
async function keysOf(profile: string, posts: PageArticle[], text: string, missing: string): Promise<Array<{ key: string; found: Published | null }>> {
  const keys: Array<{ key: string; found: Published | null }> = [];
  for (const post of posts) {
    if (!alike(post, text)) {
      keys.push({ key: wordsKey(post.text), found: null });
      continue;
    }
    const found = await permalinkOf(profile, post);
    keys.push({ key: found ? idKey(found.remoteId) : missing, found });
  }
  return keys;
}

/** The profile's newest posts, read before Post is pressed (Earlier): a new post shows above them, an older one that loads late below them. */
async function earlierOnProfile(profile: string, account: Account, text: string, signal?: AbortSignal): Promise<Earlier> {
  const read = (await profilePosts(profile, account, signal)).slice(0, BEFORE);
  return { listed: (await keysOf(profile, read, text, NO_ID_BEFORE)).map((entry) => entry.key) };
}

/**
 * Finds the new post on the profile: alike in words, with an address, above
 * the posts read before it was sent (madeSinceIn). 'unknown' when that can't
 * be told: the posts from before don't show as they were, a post alike sits
 * between them (an older one that loaded late, or a new one under a pinned
 * post), a post that may be it gave no address, a post made since or between
 * them shows no words (it could be the one, unread, even beside one that
 * matches), or two new ones would do. null when none of that holds, none
 * above is alike, and the list from before reaches below the posts a profile
 * keeps on top (KEPT_ON_TOP), under which a new one would show.
 */
async function lookOnProfile(profile: string, account: Account, text: string, earlier: Earlier, signal?: AbortSignal): Promise<Published | null | 'unknown'> {
  // The posts from before, and a few made since.
  const listed = await profilePosts(profile, account, signal, earlier.listed.length + 3);
  const keys = await keysOf(profile, listed, text, NO_ID_NOW);
  const placed = madeSinceIn(keys.map((entry) => entry.key), earlier, (index) => listed[index].pinned);
  if (!placed) return 'unknown';
  if (placed.between.some((place) => alike(listed[place], text))) return 'unknown';
  if ([...placed.since, ...placed.between].some((place) => unread(listed[place], text))) return 'unknown';
  const fresh: Array<{ found: Published; post: PageArticle }> = [];
  for (const index of placed.since.filter((place) => alike(listed[place], text))) {
    const found = keys[index].found;
    if (!found) return 'unknown';
    fresh.push({ found, post: listed[index] });
  }
  if (fresh.length === 0) return earlier.listed.length > KEPT_ON_TOP ? null : 'unknown';
  // Two new posts with these words: which one the send made can't be told.
  if (fresh.length !== 1) return 'unknown';
  // Still on the profile as the page shows it now, by its address or at its place with its words: a post the page
  // listed and took away since (one it put up and dropped) is no answer.
  const { found, post } = fresh[0];
  const now = await postsOf(profile);
  return now.some((entry) => entry.id === found.remoteId || (!!post.place && entry.place === post.place && alike(entry, text))) ? found : 'unknown';
}

/**
 * Presses Post and waits for Facebook to take the post. From the press on,
 * anything unclear means the post may be there, and the posts the profile
 * had before (`earlier`) go with that answer for Check again.
 */
async function pressPost(profile: string, account: Account, text: string, media: UploadFile[], earlier: Earlier, context: ConnectorContext): Promise<Published> {
  const ref = earlierRef(earlier);
  const ready = (state: PageState | null, button: Box | null) => {
    if (!button?.found || state?.postButton !== 'enabled') throw new SocialSendError("Facebook's Post button stayed off. The app tries again in a few minutes", { retry: true });
    if (!button.inView || !button.clear) throw new SocialSendError("Something of Facebook's covers its Post button. Click Open Facebook in Accounts and close what Facebook shows", { retry: true });
    holdsWords(FACEBOOK_SITE, state, text);
    holdsFiles(FACEBOOK_SITE, state, media.length);
  };
  await bringIntoView(profile, 'post');
  // No alert or word of Facebook's shown before the click is Facebook's answer to this post (PressWords).
  const words = new PressWords();
  const first = await readyToPress(profile, ready);
  words.look(first.state);
  const pressedAt = Date.now();
  await context.createSending?.();
  // Read again once that's written: words Facebook put back meanwhile stop the post.
  const { state: last, button } = await readyToPress(profile, ready);
  words.look(last);
  try {
    words.click(pressedAt);
    await act(profile, [{ do: 'click', x: button.x, y: button.y }]);
    const video = media.some((file) => file.kind === 'video');
    let keptSince = 0;
    const outcome = await waitFor(
      profile,
      async (): Promise<{ gone: true } | { refused: string } | null> => {
        const state = await pageState(profile);
        if (!state) return null;
        // Every look counts for what Facebook says (PressWords): a toast that links, said again in an alert, is never a "no".
        const said = words.look(state);
        // The post window closes once Facebook has the post.
        if (!state.inDialog && !state.composer && Date.now() - pressedAt > 1500) return { gone: true };
        // Kept with the words and Post on again, for long enough that it isn't still sending: Facebook said no.
        const kept = state.composer && state.postButton === 'enabled' && plainWords(state.text) === plainWords(text) && !state.uploading;
        if (!kept) {
          keptSince = 0;
          return null;
        }
        keptSince ||= Date.now();
        // Facebook's own words, said after the click, are never "didn't post it" on their own: they can be its "sent".
        // The post is looked for on the profile (afterRefusal), and as Facebook's dates can't be read, the profile can
        // show it's there but never that it isn't. A window that just stays as it was says nothing either: the post may
        // still be on its way, so it is looked for once the wait ends.
        return Date.now() - keptSince > 20_000 && said ? { refused: said } : null;
      },
      { timeout: video ? 10 * 60_000 : 2 * 60_000, every: 700, late: 'timeout' }
    ).catch((error) => {
      if (error instanceof SocialSendError && error.message === 'timeout') return { open: true } as const;
      throw error;
    });
    if ('refused' in outcome) return await afterRefusal(FACEBOOK_SITE, outcome.refused, async () => (await lookOnProfile(profile, account, text, earlier, context.signal)) ?? 'unknown', context.signal, ref, words.linkedSince);
    // Facebook shows a new post on the profile a moment after the window closes. A window still open when the wait
    // ended said nothing either way, so the post is looked for there too.
    let seen: Published | null | 'unknown' = null;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      if (attempt > 0) await sleep(5000, context.signal);
      seen = await lookOnProfile(profile, account, text, earlier, context.signal);
      if (seen && seen !== 'unknown') return seen;
    }
    const window = 'open' in outcome ? "Facebook's post window stayed open without saying why" : 'Facebook closed its post window';
    throw new SocialSendError(
      seen === 'unknown'
        ? `${window}, and the app couldn't tell the new post apart from the profile's earlier ones, so it may be there`
        : `${window}, and the post didn't show on the profile, so it may be there`,
      { unsure: true, ref }
    );
  } catch (error) {
    if (error instanceof SocialSendError && (error.unsure || /^Facebook didn't post it/.test(error.message))) throw error;
    console.error('Social: the Facebook window stopped after Post', error);
    throw new SocialSendError('The Facebook window stopped before Facebook confirmed the post, so it may be there', { unsure: true, ref });
  }
}

export interface WindowPost {
  account: Account;
  secrets: Record<string, string>;
  text: string;
  media: UploadFile[];
}

/**
 * A post to the signed-in profile's timeline, from the account's window.
 * First the profile is read for posts the new one could be taken for, as
 * Facebook's dates can't be read; then the post is written from the home page.
 */
export async function publishInWindow(request: WindowPost, context: ConnectorContext): Promise<Published> {
  const profile = profileOf(request.secrets);
  if (!request.text.trim() && request.media.length === 0) throw new SocialSendError('A Facebook post needs words or a picture');
  return inWindow(FACEBOOK_SITE, profile, 'Posting to Facebook', profilePage(request.account), async () => {
    try {
      await checkSignIn(FACEBOOK_SITE, profile, request.account);
      const earlier = await earlierOnProfile(profile, request.account, request.text, context.signal);
      await goTo(FACEBOOK_SITE, profile, HOME, 'Posting to Facebook', context.signal);
      await openPostWindow(profile, context.signal);
      // Whatever an earlier draft left in the box goes when the words are typed; with no words, it goes on its own.
      await setWords(FACEBOOK_SITE, profile, request.text, context.signal);
      if (request.media.length > 0) await addFiles(profile, request.media, context);
      return await pressPost(profile, request.account, request.text, request.media, earlier, context);
    } catch (error) {
      if (error instanceof WindowClosedError) throw new SocialSendError('The Facebook window closed before the post was ready. The app tries again in a few minutes', { retry: true });
      throw error;
    } finally {
      await unstage(profile).catch(() => {});
    }
  }, { account: request.account, signal: context.signal });
}

/**
 * Check again: looks for the post among the newest on the profile, told from
 * the posts the profile had before the send by their addresses (`ref`, kept
 * by the send). Facebook's dates can't be read, so without that list a post
 * found could be an older one, and a post that isn't there is 'unknown',
 * never "not there": only the person can say.
 */
export async function findInWindow(account: Account, secrets: Record<string, string>, text: string, _after: number, context: ConnectorContext, ref?: string): Promise<Published | 'unknown'> {
  const earlier = earlierOf(ref);
  if (!hasWords(text) || !earlier) return 'unknown';
  const profile = profileOf(secrets);
  return inWindow(FACEBOOK_SITE, profile, 'Checking Facebook', profilePage(account), async () => {
    await checkSignIn(FACEBOOK_SITE, profile, account);
    return (await lookOnProfile(profile, account, text, earlier, context.signal)) ?? 'unknown';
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
  const address = await addressAfter(FACEBOOK_SITE, profile, ME, 'Sign in to Facebook', profileAddress, 30_000, signal, "Facebook didn't say which account this is");
  const page = await waitFor(profile, async () => {
    const found = await read<PageProfile>(profile, { q: 'profile', handle: '' });
    return found?.found ? found : null;
  }, { timeout: 15_000, signal, late: 'no profile' }).catch(() => null);
  const handle = handleOf(address, userId);
  return { handle, name: page?.name || handle, avatar: page?.avatar, address };
}

/** Opens Facebook in a window of the app for the person to sign in, and connects their profile once they have. */
export async function connectFacebookInWindow(context: ConnectorContext, given?: string, expected?: Expected): Promise<ConnectedAccount> {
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
    given,
    expected
  );
}

export async function showFacebookWindow(secrets: Record<string, string>): Promise<void> {
  await showSiteWindow(FACEBOOK_SITE, secrets);
}
