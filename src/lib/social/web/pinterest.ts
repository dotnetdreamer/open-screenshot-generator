// Pinterest through the person's own signed-in pinterest.com, in a window of
// the app (social_web.rs): no developer app and no wait for API access. One
// picture or one video per Pin, as Pinterest's own Pin creation tool makes
// them.
//
// A Pin: the Pin creation tool (pinterest.com/pin-creation-tool/) takes the
// file in its own file box; the title, description and link are typed into
// their boxes, the board is picked by its name in the board picker, and
// Publish is pressed. Pinterest's "Your Pin has been published" toast links
// to the new Pin. A board is known by its name here: the picker shows no ids.
//
// Built from Pinterest's Pin creation tool as it was in 2025; not yet checked
// on a live account (reader/pinterest.ts).

import { type SiteConnector } from '../connectors/site';
import { SocialSendError, type Board, type ConnectedAccount, type ConnectorContext, type Published, type RemotePost, type UploadFile } from '../connectors/types';
import type { PinterestSettings } from '../types';
import type { Box, PageArticle, PageProfile, PageState } from './protocol';
import {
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
  newToast,
  pageReady,
  pageState,
  plainWords,
  pressWhenThere,
  profileOf as siteProfileOf,
  putFiles,
  readyToPress,
  samePost,
  sameWords,
  setWords,
  showSiteWindow,
  stageMedia,
  stateAfter,
  type Account,
  type BoxWords,
  type Expected,
  type SiteFlow,
} from './site';
import { SITES } from './sites';
import { act, read, sleep, unstage, waitFor, WindowClosedError } from './window';

// No cookie names the account, so a Pin first checks who the window is signed in as (isAccount).
const SITE: SiteFlow = { ...SITES.pinterest, isAccount: (profile, account, signal) => isAccount(profile, account, signal) };
const CREATE = 'https://www.pinterest.com/pin-creation-tool/';
/** How many of the account's newest Pins, and one more, are noted before a Pin goes out (Earlier). */
const NEWEST = 10;

const profileOf = (secrets: Record<string, string>) => siteProfileOf(SITE, secrets);
const createdPage = (account: Account) => `https://www.pinterest.com/${encodeURIComponent(account.handle)}/_created/`;

/** Whether the window is signed in as this account, from the profile link Pinterest's header shows. */
async function isAccount(profile: string, account: Account, signal?: AbortSignal): Promise<boolean> {
  const handle = await stateAfter(SITE, profile, 'https://www.pinterest.com/', 'Checking Pinterest', (state) => state.handle, { timeout: 30_000, signal, late: "Pinterest didn't say which account this window is signed in to. The app tries again in a few minutes", retry: true });
  return handle.toLowerCase() === account.handle.toLowerCase();
}

/**
 * The Pin a send made, by what its own page shows: the title it was given
 * (when it was given one: Pinterest may show its own in that place for a Pin
 * without), and its words and links, or none for a Pin sent without. A
 * profile's tile shows only the picture's alt text, which may be anyone's
 * words, so it's never taken for either.
 */
const samePin = (pin: { title: string; text: string }, text: string, title: string) =>
  (!plainWords(title) || sameWords(pin.title, title)) && (hasWords(text) ? samePost(pin.text, text) : !plainWords(pin.text));

/** A Pin the new one could be taken for: the same title, or the same words, or both. */
const alike = (pin: { title: string; text: string }, text: string, title: string) =>
  (!!plainWords(title) && sameWords(pin.title, title)) || (hasWords(text) && samePost(pin.text, text)) || samePin(pin, text, title);

/** How many Pins that may be the new one are opened to read; more than that can't be told apart. */
const PAGES_READ = 6;

/** The Pin creation tool's boxes, with what each holds. */
const TITLE_BOX: BoxWords = { target: 'title', shows: (state) => state.settings?.title ?? '', called: "Pinterest's title box" };
const DESCRIPTION_BOX: BoxWords = { target: 'description', called: "Pinterest's description box" };
const LINK_BOX: BoxWords = { target: 'link', shows: (state) => state.settings?.link ?? '', called: "Pinterest's link box" };

/** A Pin's title and words, from its own page; null when the page didn't show the Pin in time. */
async function pinPage(profile: string, id: string, signal?: AbortSignal): Promise<{ title: string; text: string } | null> {
  await goTo(SITE, profile, pinUrl(id), 'Checking Pinterest', signal);
  // The page's own Pin, not a tile linking to it (reader/pinterest.ts marks its own with `drawn`).
  const own = async () => ((await read<PageArticle[]>(profile, { q: 'articles' })) ?? []).find((pin) => pin.id === id && pin.drawn);
  const page = await waitFor(profile, async () => (await own()) ?? null, { timeout: 15_000, signal, late: 'no pin' }).catch(() => null);
  if (!page) return null;
  // Its words can come in a moment after the picture.
  await sleep(1500, signal);
  const again = (await own()) ?? page;
  return { title: again.title ?? '', text: again.text };
}

/**
 * The new Pin among `candidates` (the Pins made since the send noted the ones
 * it had, and any that sit between those), by each one's own page: the one
 * Pin with the title and words the send gave it (samePin). 'unknown' when a
 * Pin between the ones from before is alike (an older one that loaded late
 * can't be told from a new one under a Pin kept on top), when a page couldn't
 * be read or shows neither a title nor words (that Pin could be the one,
 * unread), when there are more than PAGES_READ, or when two are alike, even
 * if only one has both the title and the words.
 */
async function onlyPinAlike(profile: string, candidates: PageArticle[], between: string[], text: string, title: string, signal?: AbortSignal): Promise<Published | 'unknown'> {
  if (candidates.length > PAGES_READ) return 'unknown';
  const found: Array<{ pin: PageArticle; same: boolean }> = [];
  for (const pin of candidates) {
    const page = await pinPage(profile, pin.id, signal);
    if (!page) return 'unknown';
    if ((!!plainWords(title) || hasWords(text)) && !plainWords(page.title) && !hasWords(page.text)) return 'unknown';
    if (!alike(page, text, title)) continue;
    if (between.includes(pin.id)) return 'unknown';
    found.push({ pin, same: samePin(page, text, title) });
  }
  return found.length === 1 && found[0].same ? { remoteId: found[0].pin.id, url: pinUrl(found[0].pin.id) } : 'unknown';
}

/**
 * The account's newest Pins, from its Created page, newest first: scrolling
 * until `want` show, or two scrolls bring no more. A short list is what was
 * read, never more. `shown` names the Pins the last read showed: a Pin found
 * must be one of them, as one the page took away since may be gone.
 */
async function newestPins(profile: string, account: Account, signal?: AbortSignal, want = NEWEST + 1): Promise<{ pins: PageArticle[]; shown: string[] }> {
  await goTo(SITE, profile, createdPage(account), 'Checking Pinterest', signal);
  const state = await pageReady(SITE, profile, () => true, signal, "Pinterest's profile didn't open in time. Try again in a few minutes");
  const listed = async () => (await read<PageArticle[]>(profile, { q: 'articles' })) ?? [];
  let pins = await waitFor(profile, async () => {
    const found = await listed();
    return found.length > 0 ? found : null;
  }, { timeout: 20_000, signal, late: 'none' }).catch(() => [] as PageArticle[]);
  let shown = pins.map((pin) => pin.id);
  for (let still = 0; pins.length > 0 && pins.length < want && still < 2; ) {
    await act(profile, [{ do: 'wheel', x: state.width / 2, y: state.height / 2, dy: Math.round(state.height * 0.8) }]);
    await sleep(1200, signal);
    const more = await listed();
    shown = more.map((pin) => pin.id);
    if (more.length > pins.length) {
      pins = more;
      still = 0;
    } else {
      still += 1;
    }
  }
  return { pins, shown };
}

export function pinUrl(id: string): string {
  return `https://www.pinterest.com/pin/${id}/`;
}

/** Opens the board picker and picks the board by its name. */
async function pickBoard(profile: string, name: string, signal?: AbortSignal): Promise<void> {
  const wanted = name.trim().toLowerCase();
  if ((await pageState(profile))?.settings?.board?.trim().toLowerCase() === wanted) return;
  if (!(await pressWhenThere(profile, 'board', 15_000, signal))) throw new SocialSendError("Pinterest's board picker isn't on the page. The app tries again in a few minutes", { retry: true });
  const picked = await waitFor(profile, async () => {
    const box = await read<{ found: boolean; x: number; y: number; inView: boolean; clear: boolean }>(profile, { q: 'box', target: 'option', name });
    if (!box?.found) return null;
    if (!box.inView || !box.clear) {
      await act(profile, [{ do: 'wheel', x: box.x, y: Math.max(200, Math.min(box.y, 600)), dy: Math.round(box.y - 400) }]);
      return null;
    }
    await act(profile, [{ do: 'click', x: box.x, y: box.y }]);
    return true;
  }, { timeout: 20_000, signal, late: 'no board' }).catch(() => false);
  if (!picked) throw new SocialSendError(`Pinterest has no board called "${name}" for this account. Pick another board in the post`);
  await waitFor(profile, async () => ((await pageState(profile))?.settings?.board?.trim().toLowerCase() === wanted ? true : null), { timeout: 8000, signal, late: "Pinterest didn't take the board. The app tries again in a few minutes", retry: true });
}

export interface WindowPost {
  account: Account;
  secrets: Record<string, string>;
  text: string;
  media: UploadFile[];
  settings?: Partial<PinterestSettings>;
}

export async function publishInWindow(request: WindowPost, context: ConnectorContext): Promise<Published> {
  const profile = profileOf(request.secrets);
  const file = request.media[0];
  if (!file) throw new SocialSendError('A Pin needs a picture or a video');
  const settings = request.settings ?? {};
  const board = (settings.boardName || settings.boardId || '').trim();
  if (!board) throw new SocialSendError('Pick a board for the Pin');
  const title = settings.title?.trim() ?? '';
  return inWindow(SITE, profile, 'Posting to Pinterest', createdPage(request.account), async () => {
    try {
      await checkSignIn(SITE, profile, request.account);
      // Pins show no dates: the newest ones are noted first, for Check again (Earlier). A new Pin shows above them,
      // an older one that loads late below them. A page that listed none may not have loaded, so it proves nothing.
      const pins = (await newestPins(profile, request.account, context.signal)).pins.slice(0, NEWEST + 1);
      const ref = earlierRef({ listed: pins.map((pin) => idKey(pin.id)) });
      await goTo(SITE, profile, CREATE, 'Posting to Pinterest', context.signal);
      await pageReady(SITE, profile, (state) => state.composer, context.signal, "Pinterest's Pin creation tool didn't open in time. The app tries again in a few minutes");
      const paths = await stageMedia(profile, [file], context);
      // The tool holds no picture yet (a draft's would otherwise stand in for one Pinterest dropped): every file it shows
      // after is the Pin's.
      await emptyOfFiles(SITE, profile, () => true, context.signal);
      await putFiles(SITE, profile, paths);
      await pageReady(SITE, profile, (state) => state.attached > 0 && !state.uploading, context.signal, "Pinterest didn't take the picture in time. The app tries again in a few minutes");
      // Each box holds what the Pin has and nothing else, whatever a draft left in it.
      const boxes: Array<[string, BoxWords]> = [
        [title, TITLE_BOX],
        [request.text, DESCRIPTION_BOX],
        [settings.link?.trim() ?? '', LINK_BOX],
      ];
      for (const [words, box] of boxes) await setWords(SITE, profile, words, context.signal, box);
      await pickBoard(profile, board, context.signal);
      const check = (state: PageState | null, button: Box | null) => {
        if (state?.postButton !== 'enabled' || !button?.found) throw new SocialSendError("Pinterest's Publish stayed off. The app tries again in a few minutes", { retry: true });
        if (!button.inView || !button.clear) throw new SocialSendError("Something of Pinterest's covers its Publish button. Click Open Pinterest in Accounts and close what Pinterest shows", { retry: true });
        for (const [words, box] of boxes) holdsWords(SITE, state, words, box);
        if (state.settings?.board?.trim().toLowerCase() !== board.toLowerCase()) throw new SocialSendError("Pinterest's board picker doesn't show the board the Pin goes to. The app tries again in a few minutes", { retry: true });
        holdsFiles(SITE, state, 1);
      };
      await bringIntoView(profile, 'post');
      // Every toast the page shows before the click: none of them is the new Pin's (a Pin's id carries no time to go by).
      const toasts = new Set<string>();
      const first = await readyToPress(profile, check);
      if (first.state.toast?.status) toasts.add(first.state.toast.status);
      await context.createSending?.();
      // Read again once that's written: a box or board Pinterest changed meanwhile stops the Pin.
      const { state: last, button } = await readyToPress(profile, check);
      if (last.toast?.status) toasts.add(last.toast.status);
      const pressedAt = Date.now();
      try {
        await act(profile, [{ do: 'click', x: button.x, y: button.y }]);
        const id = await waitFor(profile, async () => newToast(await pageState(profile), toasts, pressedAt) || null, { timeout: file.kind === 'video' ? 10 * 60_000 : 2 * 60_000, every: 800, late: 'timeout' }).catch(() => '');
        if (id) return { remoteId: id, url: pinUrl(id) };
        throw new SocialSendError("Pinterest didn't show the new Pin after Publish was pressed, so it may be there", { unsure: true, ref });
      } catch (error) {
        if (error instanceof SocialSendError && error.unsure) throw error;
        throw new SocialSendError('The Pinterest window stopped before Pinterest confirmed the Pin, so it may be there', { unsure: true, ref });
      }
    } catch (error) {
      if (error instanceof WindowClosedError) throw new SocialSendError('The Pinterest window closed before the Pin was ready. The app tries again in a few minutes', { retry: true });
      throw error;
    } finally {
      await unstage(profile).catch(() => {});
    }
  }, { account: request.account, signal: context.signal });
}

/** The account's boards, from the board picker in the Pin creation tool. */
export async function boardsInWindow(account: Account, secrets: Record<string, string>, context: ConnectorContext): Promise<Board[]> {
  const profile = profileOf(secrets);
  return inWindow(SITE, profile, 'Reading Pinterest', CREATE, async () => {
    await checkSignIn(SITE, profile, account);
    await pageReady(SITE, profile, (state) => state.composer, context.signal, "Pinterest's Pin creation tool didn't open in time. Try again in a few minutes");
    if (!(await pressWhenThere(profile, 'board', 15_000, context.signal))) return [];
    const boards = await waitFor(profile, async () => {
      const found = (await read<Board[]>(profile, { q: 'boards' })) ?? [];
      return found.length > 0 ? found : null;
    }, { timeout: 15_000, signal: context.signal, late: 'none' }).catch(() => [] as Board[]);
    await act(profile, [{ do: 'key', key: 'escape' }]).catch(() => {});
    return boards;
  });
}

/**
 * Check again: the account's own Pins, newest first, by the title (`title`,
 * '' for none) and words the send gave the Pin, among the ones made since
 * the send noted the newest it had (`ref`, madeSinceIn). Pinterest shows no
 * dates there, so without that list a Pin found could be an older one, and a
 * Pin that isn't found is 'unknown'.
 */
export async function findInWindow(account: Account, secrets: Record<string, string>, text: string, _after: number, context: ConnectorContext, given?: string, ref?: string): Promise<Published | 'unknown'> {
  const earlier = earlierOf(ref);
  if (!earlier) return 'unknown';
  const profile = profileOf(secrets);
  const title = given?.trim() ?? '';
  return inWindow(SITE, profile, 'Checking Pinterest', createdPage(account), async () => {
    await checkSignIn(SITE, profile, account);
    // The Pins from before the send, and a few made since: only one made since can be the new Pin.
    const { pins: listed, shown } = await newestPins(profile, account, context.signal, earlier.listed.length + 3);
    const placed = madeSinceIn(listed.map((pin) => idKey(pin.id)), earlier);
    if (!placed) return 'unknown';
    // A Pin between the ones from before is an older one that loaded late, unless the profile keeps one on top.
    const found = await onlyPinAlike(profile, [...placed.since, ...placed.between].map((index) => listed[index]), placed.between.map((index) => listed[index].id), text, title, context.signal);
    // On the page's last read, as on every list: a Pin it took away since is no answer, whatever its own page shows.
    return found !== 'unknown' && !shown.includes(found.remoteId) ? 'unknown' : found;
  });
}

export async function recentInWindow(): Promise<RemotePost[]> {
  // Pinterest's profile shows no dates, so its Pins can't be told by when.
  return [];
}

async function whoIs(profile: string, signal?: AbortSignal): Promise<{ handle: string; name: string; avatar?: string }> {
  const handle = await stateAfter(SITE, profile, 'https://www.pinterest.com/', 'Sign in to Pinterest', (state) => state.handle, { timeout: 30_000, signal, late: "Pinterest didn't say which account this is" });
  await goTo(SITE, profile, `https://www.pinterest.com/${encodeURIComponent(handle)}/`, 'Sign in to Pinterest', signal).catch(() => {});
  const page = await waitFor(profile, async () => {
    const found = await read<PageProfile>(profile, { q: 'profile', handle });
    return found?.found ? found : null;
  }, { timeout: 15_000, signal, late: 'no profile' }).catch(() => null);
  return { handle, name: page?.name || handle, avatar: page?.avatar };
}

export async function connectPinterestInWindow(context: ConnectorContext, given?: string, expected?: Expected): Promise<ConnectedAccount> {
  return connectInWindow(
    SITE,
    context,
    {
      identify: async (profile, _session, signal) => {
        const user = await whoIs(profile, signal);
        return { remoteId: user.handle, handle: user.handle, name: user.name, avatar: user.avatar };
      },
    },
    given,
    expected
  );
}

export async function showPinterestWindow(secrets: Record<string, string>): Promise<void> {
  await showSiteWindow(SITE, secrets);
}

/** What Pinterest's connector hands to this window for an account signed in on pinterest.com (connectors/site.ts). */
export const siteConnector: SiteConnector = {
  publish: (request, context) => publishInWindow({ ...request, settings: request.settings as Partial<PinterestSettings> }, context),
  boards: (request, context) => boardsInWindow(request.account, request.secrets, context),
  find: (request, context) => findInWindow(request.account, request.secrets, request.text, request.after, context, request.title, request.ref),
  recent: () => recentInWindow(),
};
