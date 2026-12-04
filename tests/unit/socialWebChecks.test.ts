// What keeps a post going through a network's website honest about what
// happened (src/lib/social/web): a post found on the account's page is the
// one the send made (made since Post was pressed, with the same words and
// links, and on Facebook not one the profile already had), a window signed in
// as someone else posts nothing, Sign in again takes only the same account,
// YouTube counts a video as posted only once Studio says so, and a sign-in
// isn't lost when its window closes right after it. Each runs against a
// stand-in window behind a stand-in Tauri, on a clock the test moves.

import { after, beforeEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { SocialSendError, type ConnectorContext, type UploadFile } from '@/lib/social/connectors/types';
import type { Box, BoxTarget, PageArticle, PageProfile, PageState, ReadQuery, WebAction } from '@/lib/social/web/protocol';
import { CLOCK_ALLOWANCE, earlierOf, earlierRef, idKey, linksIn, lookIn, madeSince, madeSinceIn, NO_ID_BEFORE, NO_ID_NOW, reachesBack, samePost, sameWords, wordsKey } from '@/lib/social/web/site';
import { findInWindow as findOnFacebook, publishInWindow as postToFacebook } from '@/lib/social/web/facebook';
import { findInWindow as findOnYouTube, publishInWindow as postToYouTube } from '@/lib/social/web/youtube';
import { findInWindow as findOnInstagram, publishInWindow as postToInstagram } from '@/lib/social/web/instagram';
import { commentInWindow as commentOnLinkedIn, publishInWindow as postToLinkedIn } from '@/lib/social/web/linkedin';
import { findInWindow as findOnPinterest, publishInWindow as postToPinterest, siteConnector as pinterestSite } from '@/lib/social/web/pinterest';
import { findInWindow as findOnThreads, publishInWindow as postToThreads } from '@/lib/social/web/threads';
import { findInWindow as findOnTikTok, publishInWindow as postToTikTok } from '@/lib/social/web/tiktok';
import { connectXInWindow, publishInWindow as postToX } from '@/lib/social/web/x';
import { checkAgainBlocker, validatePost, type MediaInfo } from '@/lib/social/validate';
import { refusesPictures, sayingPictureRefusals } from '@/lib/ai/translateStrings';
import type { SocialAccount, SocialPost, YouTubeSettings } from '@/lib/social/types';

const PROFILE = 'feedfacefeedfacefeedfacefeedface';

// --- the clock ----------------------------------------------------------------------

/** Lets what is already due run: the promise jobs queued so far, a few rounds deep. */
async function settle(): Promise<void> {
  for (let i = 0; i < 12; i += 1) await new Promise<void>((resolve) => setImmediate(resolve));
}

/** Runs `work` to its end, moving the clock a quarter of a second at a time. */
async function finish<T>(work: Promise<T>, limit = 15 * 60_000): Promise<T> {
  let done = false;
  let value: T | undefined;
  let failure: unknown;
  work.then(
    (result) => {
      done = true;
      value = result;
    },
    (error) => {
      done = true;
      failure = error ?? new Error('failed');
    }
  );
  for (let spent = 0; spent < limit; spent += 250) {
    await settle();
    if (done) break;
    mock.timers.tick(250);
  }
  await settle();
  if (!done) throw new Error('The flow never ended');
  if (failure) throw failure;
  return value as T;
}

let clock = Date.UTC(2026, 11, 2, 12);

// --- a stand-in window behind a stand-in Tauri ----------------------------------------

/** What a test's page does: where an address goes, what the page shows, and what a press or the pointer does there. */
interface Script {
  go?(url: string): string;
  state?(url: string): Partial<PageState>;
  /** The posts a page lists; `since` tells the page shown before a navigation from the one after it at the same address. null: the page didn't answer. */
  articles?(url: string, since: number): PageArticle[] | null;
  /** Whether `target` (with its id or name) is on the page. */
  has?(target: BoxTarget, key: string): boolean;
  press?(target: BoxTarget, key: string): void;
  hover?(target: BoxTarget, key: string): void;
  typed?(text: string): void;
  key?(key: string): void;
  profile?(): PageProfile;
  /** Where `target` is drawn when it isn't simply in view and clear: out of view, or under something. */
  where?(target: BoxTarget, key: string): Partial<Box> | undefined;
  /** What a scroll of the page does (it can bring a target into view, or make the site change a box). */
  wheel?(dy: number): void;
}

class StandIn {
  open = false;
  visible = false;
  url = '';
  session = true;
  userId = '';
  script: Script = {};
  /** What ran in the window, in order. */
  calls: string[] = [];
  forgotten: string[] = [];
  private spots: string[] = [];

  /** The spot on the page a target is drawn at: its own, the same for as long as the test runs. */
  spot(key: string): [number, number] {
    let at = this.spots.indexOf(key);
    if (at < 0) at = this.spots.push(key) - 1;
    return [100 + (at % 8) * 100, 100 + Math.floor(at / 8) * 60];
  }

  private keyAt(x: number, y: number): string | undefined {
    return this.spots.find((key) => {
      const [sx, sy] = this.spot(key);
      return sx === x && sy === y;
    });
  }

  /** The document the window shows, as its performance.timeOrigin: a new one with every address it's sent to. */
  since = 0;
  /** How many reads after the window is sent somewhere still see the page before, as a real window does while the new one loads. */
  lag = 0;
  private behind: { url: string; since: number; reads: number } | null = null;

  navigate(url: string) {
    // The page on screen stays until a new one takes over, however many are asked for meanwhile.
    if (this.lag > 0 && this.url) this.behind = { ...this.shown(), reads: this.lag };
    this.url = this.script.go?.(url) ?? url;
    this.since += 1;
  }

  /** The page the window shows: the one before, while the new one loads. */
  shown(): { url: string; since: number } {
    return this.behind ?? { url: this.url, since: this.since };
  }

  state(): PageState {
    const shown = this.shown();
    if (this.behind && --this.behind.reads <= 0) this.behind = null;
    return {
      url: shown.url,
      since: shown.since,
      ready: 'complete',
      visibility: 'visible',
      automated: false,
      signedIn: true,
      handle: '',
      locked: false,
      composer: false,
      inDialog: false,
      text: '',
      postButton: null,
      attached: 0,
      uploading: false,
      alerts: [],
      toast: null,
      width: 1000,
      height: 760,
      // A page short enough to show its end, with nothing over it and nothing loading, unless a test says otherwise:
      // as the reader's dispatcher says of every page, each in so many words. No menu open, as a page with none says.
      atBottom: true,
      covered: false,
      loadingMore: false,
      menus: 0,
      ...this.script.state?.(shown.url),
    };
  }

  box(target: BoxTarget, id?: string, name?: string): Box {
    const key = `${target}${id ?? name ? `:${id ?? name}` : ''}`;
    const found = this.script.has?.(target, id ?? name ?? '') ?? false;
    const [x, y] = this.spot(key);
    return { found, x, y, width: 40, height: 20, inView: true, clear: true, ...(found ? this.script.where?.(target, id ?? name ?? '') : {}) };
  }

  /** Until when (by the test's clock) the page answers nothing: busy, or between two documents. */
  silentUntil = 0;

  read(query: ReadQuery): unknown {
    this.calls.push(`read:${query.q}`);
    if (Date.now() < this.silentUntil) return null;
    switch (query.q) {
      case 'state':
        return this.state();
      case 'box':
        return this.box(query.target, query.id, query.name);
      case 'articles': {
        const listed = this.script.articles?.(this.shown().url, this.shown().since);
        return listed === undefined ? [] : listed;
      }
      case 'file-box':
        // With the page as that same read finds it, as reader.ts answers since round 11.
        return { selector: 'html > body:nth-child(2) > input:nth-child(1)', state: this.state() };
      case 'profile':
        return this.script.profile?.() ?? { found: true, name: 'Pine Studio' };
      default:
        return null;
    }
  }

  act(action: WebAction) {
    this.calls.push(`act:${action.do}`);
    const split = (key: string): [BoxTarget, string] => {
      const at = key.indexOf(':');
      return at < 0 ? [key as BoxTarget, ''] : [key.slice(0, at) as BoxTarget, key.slice(at + 1)];
    };
    if (action.do === 'click' || action.do === 'hover') {
      const key = this.keyAt(action.x, action.y);
      if (!key) return;
      const [target, rest] = split(key);
      if (action.do === 'click') this.script.press?.(target, rest);
      else this.script.hover?.(target, rest);
    } else if (action.do === 'text') {
      this.script.typed?.(action.text);
    } else if (action.do === 'key') {
      this.script.key?.(action.key);
    } else if (action.do === 'wheel') {
      this.script.wheel?.(action.dy);
    }
  }
}

let page = new StandIn();
const callbacks = new Map<number, (message: unknown) => void>();
let nextCallback = 1;

function emit(payload: unknown) {
  for (const callback of callbacks.values()) callback({ event: 'abs-social-web', id: 0, payload });
}

const tauri = {
  transformCallback(callback: (message: unknown) => void) {
    const id = nextCallback++;
    callbacks.set(id, callback);
    return id;
  },
  async invoke(name: string, args: Record<string, unknown> | Uint8Array = {}) {
    const named = args as Record<string, unknown>;
    switch (name) {
      case 'plugin:event|listen':
        return 1;
      case 'abs_social_web_open':
        page.open = true;
        page.visible = page.visible || named.show === true;
        page.navigate(String(named.url));
        page.calls.push(`open:${page.url}`);
        return null;
      case 'abs_social_web_info':
        // The window's own address is the page it shows: the one before, until the new one takes over.
        return { open: page.open, visible: page.open && page.visible, url: page.open ? page.shown().url : null };
      case 'abs_social_web_close':
        if (page.open) {
          page.open = false;
          page.visible = false;
          emit({ type: 'closed', profile: named.profile });
        }
        return null;
      case 'abs_social_web_forget':
        page.forgotten.push(String(named.profile));
        page.open = false;
        return null;
      case 'abs_social_web_signed_in':
        if (!page.open) throw new Error('The sign-in window is closed');
        page.calls.push('cookies');
        return { signedIn: page.session, userId: page.session ? page.userId : '' };
      case 'abs_social_web_read':
        if (!page.open) throw new Error('The sign-in window is closed');
        return JSON.stringify(page.read(JSON.parse(String(named.query)) as ReadQuery) ?? null);
      case 'abs_social_web_act':
        if (!page.open) throw new Error('The sign-in window is closed');
        for (const action of JSON.parse(String(named.actions)) as WebAction[]) page.act(action);
        return null;
      case 'abs_social_web_stage':
        return 'C:/staged/1-file';
      case 'abs_social_web_unstage':
      case 'abs_social_web_show':
        return null;
      default:
        throw new Error(`unknown command ${name}`);
    }
  },
};

const windowDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'window');
Object.defineProperty(globalThis, 'window', { value: { __TAURI_INTERNALS__: tauri }, configurable: true });
const stored = new Map<string, string>();
Object.defineProperty(globalThis, 'localStorage', {
  value: { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => stored.set(key, value), removeItem: (key: string) => stored.delete(key) },
  configurable: true,
});
after(() => {
  mock.timers.reset();
  if (windowDescriptor) Object.defineProperty(globalThis, 'window', windowDescriptor);
  else Reflect.deleteProperty(globalThis, 'window');
});

beforeEach(() => {
  clock += 3_600_000;
  mock.timers.reset();
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: clock });
  page = new StandIn();
  stored.clear();
});

function context(extra: Partial<ConnectorContext> = {}): ConnectorContext & { sending: number } {
  const made = {
    sending: 0,
    fetch: (async () => {
      throw new Error('The window path must not call the API');
    }) as typeof fetch,
    saveSecrets: async () => undefined,
    createSending() {
      made.sending += 1;
    },
    ...extra,
  };
  return made;
}

const article = (extra: Partial<PageArticle> & { id: string }): PageArticle => ({ handle: '', text: '', links: [], postedAt: 0, replies: 0, reposts: 0, likes: 0, reposted: false, pinned: false, ...extra });

/** How many times the window was scrolled since it last went to a page: a site's list shows one more page with each. */
function scrolls(): number {
  const last = page.calls.map((call) => call.startsWith('open:')).lastIndexOf(true);
  return page.calls.slice(last + 1).filter((call) => call === 'act:wheel').length;
}

const video: UploadFile = { blob: new Blob([new Uint8Array(64)], { type: 'video/mp4' }), type: 'video/mp4', name: 'clip.mp4', kind: 'video', width: 1080, height: 1920 };
const picture: UploadFile = { blob: new Blob([new Uint8Array(64)], { type: 'image/png' }), type: 'image/png', name: 'shot.png', kind: 'image', width: 1290, height: 2796 };

// --- matching a post to the one a send made ---------------------------------------------

test("two posts that differ only by their link aren't taken for each other; a link a page cut short still matches", () => {
  assert.equal(samePost('Pebble 2.0 is out example.com/v1', 'Pebble 2.0 is out https://example.com/v2'), false);
  assert.equal(samePost('Pebble 2.0 is out example.com/v2', 'Pebble 2.0 is out https://www.example.com/v2/'), true);
  assert.equal(samePost('Pebble 2.0 is out example.com/release-no…', 'Pebble 2.0 is out https://example.com/release-notes/2.0'), true);
  assert.equal(samePost('Pebble 2.0 is out other.com/release-no…', 'Pebble 2.0 is out https://example.com/release-notes/2.0'), false);
  // A post with a link isn't the one without, and the other way round.
  assert.equal(samePost('Pebble 2.0 is out example.com/v1', 'Pebble 2.0 is out'), false);
  // A page that turns the link into a card shows none of it: then only the words can say.
  assert.equal(samePost('Pebble 2.0 is out', 'Pebble 2.0 is out https://example.com/v2'), true);
  assert.deepEqual(linksIn('See https://Example.com/A. And www.x.com/b…'), [{ key: 'example.com/A', cut: false }, { key: 'x.com/b', cut: true }]);
});

test('a post that is only a link is the one showing that link and nothing else', () => {
  assert.equal(samePost('https://pinestudio.app/launch', 'https://pinestudio.app/launch'), true);
  assert.equal(samePost('pinestudio.app/launch', 'https://www.pinestudio.app/launch/'), true);
  // Cut short by the page, as X and LinkedIn show a long link.
  assert.equal(samePost('pinestudio.app/launch-no…', 'https://pinestudio.app/launch-notes/2.0'), true);
  assert.equal(samePost('https://pinestudio.app/other', 'https://pinestudio.app/launch'), false);
  // Words around the link make it another post, and a page that showed none of it can't say.
  assert.equal(samePost('Out now https://pinestudio.app/launch', 'https://pinestudio.app/launch'), false);
  assert.equal(samePost('', 'https://pinestudio.app/launch'), false);
  assert.equal(samePost('', ''), false);
  // A post of the account's own made since that shows only a link has something to tell it by: it isn't an unread one.
  const pressed = Date.UTC(2026, 11, 2, 15);
  const own = (post: PageArticle) => post.handle === 'pine';
  const match = article({ id: 'match', handle: 'pine', text: 'Launch day', postedAt: pressed + 2000 });
  const older = article({ id: 'older', handle: 'pine', text: 'Old', postedAt: pressed - 9e7 });
  assert.equal(lookIn([article({ id: 'link', handle: 'pine', text: 'pinestudio.app/launch', postedAt: pressed + 1000 }), match, older], 'Launch day', pressed, own), match);
});

test('the post a send made is the account\'s own, made since Post was pressed (give or take the clock), and two that would do are "two"', () => {
  const pressed = Date.UTC(2026, 11, 2, 15);
  const own = (post: PageArticle) => post.handle === 'pine';
  const posts = [
    article({ id: 'old', handle: 'pine', text: 'Launch day', postedAt: pressed - CLOCK_ALLOWANCE - 1000 }),
    article({ id: 'theirs', handle: 'someone', text: 'Launch day', postedAt: pressed + 1000 }),
  ];
  assert.equal(madeSince(posts, 'Launch day', pressed, own), null);
  const mine = article({ id: 'new', handle: 'pine', text: 'Launch day', postedAt: pressed + 2000 });
  assert.equal(madeSince([...posts, mine], 'Launch day', pressed, own), mine);
  assert.equal(madeSince([...posts, mine, { ...mine, id: 'again' }], 'Launch day', pressed, own), 'two');
  // Reaching back takes one of the account's own posts from before, never a pinned one or someone else's.
  assert.equal(reachesBack([article({ id: 'a', handle: 'someone', postedAt: pressed - 9e6 })], pressed, own), false);
  assert.equal(reachesBack([article({ id: 'b', handle: 'pine', postedAt: pressed - 9e6, pinned: true })], pressed, own), false);
  assert.equal(reachesBack([article({ id: 'c', handle: 'pine', postedAt: pressed - 9e6 })], pressed, own), true);
  assert.deepEqual(earlierOf(earlierRef({ listed: [idKey('pfbid1'), wordsKey('A quiet  Tuesday…')] })), { listed: ['id:pfbid1', 'words:a quiet tuesday'] });
  assert.equal(earlierOf('8723409234'), null);
  // A list kept by an older version can't place the posts from before, so it counts as none.
  assert.equal(earlierOf(JSON.stringify({ earlier: ['pfbid1'], complete: true })), null);
});

test("a whole link that is only the start of the post's is another link; a list reaches back by the last of the account's own posts", () => {
  assert.equal(samePost('Try it at example.com/app', 'Try it at https://example.com/application'), false);
  assert.equal(samePost('Try it at example.com/applic…', 'Try it at https://example.com/application'), true);
  const pressed = Date.UTC(2026, 11, 2, 15);
  const own = (post: PageArticle) => post.handle === 'pine';
  // A reply shows the older post it answers above it: an old post of the account's own above a newer one isn't reaching back.
  const parent = article({ id: 'parent', handle: 'pine', text: 'The thread', postedAt: pressed - 9e6 });
  const reply = article({ id: 'reply', handle: 'pine', text: 'Something else', postedAt: pressed + 1000 });
  const older = article({ id: 'older', handle: 'pine', text: 'Old', postedAt: pressed - 9e7 });
  assert.equal(reachesBack([parent, reply], pressed, own), false);
  assert.equal(reachesBack([parent, reply, older], pressed, own), true);
  // A post of the account's own made since whose words the page didn't give may be the one: never "not there".
  assert.equal(lookIn([article({ id: 'blank', handle: 'pine', text: '', postedAt: pressed + 1000 }), older], 'Launch day', pressed, own), 'unknown');
  assert.equal(lookIn([reply, older], 'Launch day', pressed, own), null);
  assert.equal(lookIn([reply], 'Launch day', pressed, own), 'unknown');
});

test('words a page shows whole are the whole post: a shorter caption is another post, unless the page shows it cut the post short', () => {
  const sent = 'Pebble Notes turns voice memos into tidy notes, and now it reads them back to you';
  const start = 'Pebble Notes turns voice memos into tidy notes';
  assert.equal(sameWords(start, sent), false);
  assert.equal(samePost(start, sent), false);
  // Folded: an ellipsis, or the page's "See more" after the words.
  assert.equal(sameWords(`${start}…`, sent), true);
  assert.equal(sameWords(`${start}... See more`, sent), true);
  assert.equal(sameWords(`${start} See more`, sent), true);
  // A bare "more" at the end can be the post's own last word.
  assert.equal(sameWords(`${start} more`, `${start} more coffee for the team this week`), false);
  // A fold too short to say anything is no match.
  assert.equal(sameWords('Pebble…', sent), false);
});

test("a match beside a post of the account's own made since whose words weren't read is \"can't tell\": that one could be it", () => {
  const pressed = Date.UTC(2026, 11, 2, 15);
  const own = (post: PageArticle) => post.handle === 'pine';
  const match = article({ id: 'match', handle: 'pine', text: 'Launch day', postedAt: pressed + 2000 });
  const blank = article({ id: 'blank', handle: 'pine', text: '', postedAt: pressed + 4000 });
  const older = article({ id: 'older', handle: 'pine', text: 'Old', postedAt: pressed - 9e7 });
  assert.equal(lookIn([blank, match, older], 'Launch day', pressed, own), 'unknown');
  assert.equal(lookIn([match, older], 'Launch day', pressed, own), match);
  // Someone else's post without words says nothing about the account's.
  assert.equal(lookIn([{ ...blank, handle: 'someone' }, match, older], 'Launch day', pressed, own), match);
});

test('a post made since a list was taken is above the posts it had, or under one the page marks as kept on top; any other place between them is "can\'t tell", and below them is older', () => {
  const earlier = { listed: ['words:pinned', 'words:b', 'words:c'] };
  // Above them all.
  assert.deepEqual(madeSinceIn(['id:new', 'words:pinned', 'words:b', 'words:c', 'id:late'], earlier), { since: [0], between: [] });
  // Under the first of them: a new post under a pinned one when the page marks it so...
  const pinned = (index: number) => index === 0;
  assert.deepEqual(madeSinceIn(['words:pinned', 'id:new', 'words:b', 'words:c'], earlier, pinned), { since: [1], between: [] });
  // ...and otherwise as likely an older post that loaded late, which can sit anywhere between them.
  assert.deepEqual(madeSinceIn(['words:pinned', 'id:new', 'words:b', 'words:c'], earlier), { since: [], between: [1] });
  assert.deepEqual(madeSinceIn(['words:pinned', 'words:b', 'id:old', 'words:c'], earlier, pinned), { since: [], between: [2] });
  // Below them: an older post that loaded late, never one made since.
  assert.deepEqual(madeSinceIn(['words:pinned', 'words:b', 'words:c', 'id:late'], earlier), { since: [], between: [] });
  // Every one of them kept on top: a new post would show below them, where an older one can too.
  assert.deepEqual(madeSinceIn(['words:p1', 'words:p2', 'id:new'], { listed: ['words:p1', 'words:p2'] }, () => true), { since: [], between: [2] });
  // One of them gone, or not loaded that far: nothing can be said.
  assert.equal(madeSinceIn(['id:new', 'words:pinned', 'words:b'], earlier), null);
  assert.equal(madeSinceIn(['words:pinned', 'words:c'], earlier), null);
  // Placed two ways (a post made since with the same words as one from before): nothing can be said.
  assert.equal(madeSinceIn(['words:b', 'id:new', 'words:b'], { listed: ['words:b'] }), null);
  assert.deepEqual(madeSinceIn(['words:x', 'words:b', 'words:y'], { listed: ['words:b', 'words:y'] }), { since: [0], between: [] });
  // Nothing read before: nothing to place by.
  assert.equal(madeSinceIn(['id:new'], { listed: [] }), null);
  // A post that gave no id then or now matches nothing.
  assert.equal(madeSinceIn([NO_ID_NOW, 'words:b'], { listed: [NO_ID_BEFORE, 'words:b'] }), null);
});

// --- Facebook: dates it never shows, so what the profile had before counts --------------

const facebookAccount = { handle: 'pine.studio', remoteId: '7', details: { auth: 'browser', userId: '7', profileUrl: 'https://www.facebook.com/pine.studio' } } as unknown as SocialAccount;

interface FacebookPost {
  place: string;
  text: string;
  /** Its own address, which Facebook fills in once the pointer passes over its date; none when it never does. */
  permalink?: string;
  /** Marked by the page as kept on top. */
  pinned?: boolean;
}

/** Facebook's profile and home page: posts whose links fill in on hover, and a post window that closes on Post. */
function facebookPage(posts: FacebookPost[], onPost: (posts: FacebookPost[]) => void = () => {}) {
  const filled = new Set<string>();
  let composer = false;
  let text = '';
  page.session = true;
  page.userId = '7';
  page.script = {
    go(url) {
      filled.clear();
      composer = new URL(url).pathname === '/';
      text = '';
      return url;
    },
    state: () => ({ composer, inDialog: composer, text, postButton: composer ? (text ? 'enabled' : 'disabled') : null }),
    articles: (url) =>
      new URL(url).pathname.startsWith('/pine.studio')
        ? posts.map((post) =>
            filled.has(post.place) && post.permalink
              ? article({ id: post.permalink, text: post.text, url: `https://www.facebook.com/pine.studio/posts/${post.permalink}`, place: post.place, pinned: !!post.pinned })
              : article({ id: `#${post.place}`, text: post.text, place: post.place, pinned: !!post.pinned })
          )
        : [],
    has: (target, key) => (target === 'permalink' ? posts.some((post) => post.place === key) : target === 'editor' || target === 'post' ? composer : false),
    hover: (target, key) => {
      if (target === 'permalink') filled.add(key);
    },
    press: (target) => {
      if (target === 'post' && composer && text) {
        composer = false;
        onPost(posts);
      }
    },
    typed: (words) => {
      text += words;
    },
    key: (key) => {
      if (key === 'backspace') text = '';
    },
  };
  return {
    /** Puts words in the post window's box, as Facebook putting a draft back would. */
    put(words: string) {
      text = words;
    },
  };
}

test('Facebook, Check again: a post found is one the profile didn\'t have before the send, never an older one with the same words', async () => {
  const ref = earlierRef({ listed: [idKey('pfbidOLD2024')] });
  // Only the post from 2024 with these words: the new one never showed.
  facebookPage([{ place: '1', text: 'Launch day is here', permalink: 'pfbidOLD2024' }]);
  assert.equal(await finish(findOnFacebook(facebookAccount, { profile: PROFILE }, 'Launch day is here', clock, context(), ref)), 'unknown');
  // Without the list the send kept, any post found could be an older one.
  assert.equal(await finish(findOnFacebook(facebookAccount, { profile: PROFILE }, 'Launch day is here', clock, context())), 'unknown');
  // The new one above it: found, by its own address.
  facebookPage([
    { place: '1', text: 'Launch day is here', permalink: 'pfbidNEW' },
    { place: '2', text: 'Launch day is here', permalink: 'pfbidOLD2024' },
  ]);
  assert.deepEqual(await finish(findOnFacebook(facebookAccount, { profile: PROFILE }, 'Launch day is here', clock, context(), ref)), { remoteId: 'pfbidNEW', url: 'https://www.facebook.com/pine.studio/posts/pfbidNEW' });
  // A post whose address Facebook never gives can't be told from an older one: no id is made up for it, whether
  // the posts from before show below it or not.
  facebookPage([{ place: '1', text: 'Launch day is here' }]);
  assert.equal(await finish(findOnFacebook(facebookAccount, { profile: PROFILE }, 'Launch day is here', clock, context(), ref)), 'unknown');
  facebookPage([
    { place: '1', text: 'Launch day is here' },
    { place: '2', text: 'Launch day is here', permalink: 'pfbidOLD2024' },
  ]);
  assert.equal(await finish(findOnFacebook(facebookAccount, { profile: PROFILE }, 'Launch day is here', clock, context(), ref)), 'unknown');
  // Two new posts with these words: which one the send made can't be told.
  facebookPage([
    { place: '1', text: 'Launch day is here', permalink: 'pfbidNEW1' },
    { place: '2', text: 'Launch day is here', permalink: 'pfbidNEW2' },
    { place: '3', text: 'Launch day is here', permalink: 'pfbidOLD2024' },
  ]);
  assert.equal(await finish(findOnFacebook(facebookAccount, { profile: PROFILE }, 'Launch day is here', clock, context(), ref)), 'unknown');
});

test("Facebook: a post window that closes with no new post on the profile is unsure, and an older post with the same words isn't taken for it", async () => {
  facebookPage([{ place: '1', text: 'Launch day is here', permalink: 'pfbidOLD2024' }]);
  const ctx = context();
  await assert.rejects(
    finish(postToFacebook({ account: facebookAccount, secrets: { profile: PROFILE }, text: 'Launch day is here', media: [] }, ctx)),
    (error: SocialSendError) => error.unsure && !!error.ref && earlierOf(error.ref)?.listed.includes(idKey('pfbidOLD2024')) === true
  );
  assert.equal(ctx.sending, 1);
  // Posted for real: the new post above the old one is the answer.
  facebookPage([{ place: '1', text: 'Launch day is here', permalink: 'pfbidOLD2024' }], (posts) => {
    posts.forEach((post, index) => (post.place = String(index + 2)));
    posts.unshift({ place: '1', text: 'Launch day is here', permalink: 'pfbidNEW' });
  });
  assert.deepEqual(await finish(postToFacebook({ account: facebookAccount, secrets: { profile: PROFILE }, text: 'Launch day is here', media: [] }, context())), {
    remoteId: 'pfbidNEW',
    url: 'https://www.facebook.com/pine.studio/posts/pfbidNEW',
  });
});

test('Facebook: an older post with the same words that loads only after the list was taken is never the new one; a new post under a pinned one is', async () => {
  // Before Post the profile loads two posts; an older one with the same words is further down and loads only later.
  facebookPage(
    [
      { place: '1', text: 'A quiet Tuesday at the studio', permalink: 'pfbidTUESDAY' },
      { place: '2', text: 'Coffee is ready', permalink: 'pfbidCOFFEE' },
    ],
    (posts) => posts.push({ place: '3', text: 'Launch day is here', permalink: 'pfbidOLD2019' })
  );
  let kept = '';
  await assert.rejects(finish(postToFacebook({ account: facebookAccount, secrets: { profile: PROFILE }, text: 'Launch day is here', media: [] }, context())), (error: SocialSendError) => {
    kept = error.ref ?? '';
    return error.unsure;
  });
  assert.equal(await finish(findOnFacebook(facebookAccount, { profile: PROFILE }, 'Launch day is here', clock, context(), kept)), 'unknown');
  // A pinned post stays on top, so the new one shows under it: taken when the page marks the pinned one, and
  // otherwise "can't tell", as an older post can load there too.
  const pinnedProfile = (marked: boolean) =>
    facebookPage(
      [
        { place: '1', text: 'Pinned: how the studio started', permalink: 'pfbidPINNED', pinned: marked },
        { place: '2', text: 'A quiet Tuesday at the studio', permalink: 'pfbidTUESDAY' },
        { place: '3', text: 'Coffee is ready', permalink: 'pfbidCOFFEE' },
        { place: '4', text: 'Launch day is here', permalink: 'pfbidOLD2019' },
      ],
      (posts) => {
        posts.splice(1, 0, { place: '', text: 'Launch day is here', permalink: 'pfbidNEW' });
        posts.forEach((post, index) => (post.place = String(index + 1)));
      }
    );
  pinnedProfile(true);
  assert.deepEqual(await finish(postToFacebook({ account: facebookAccount, secrets: { profile: PROFILE }, text: 'Launch day is here', media: [] }, context())), {
    remoteId: 'pfbidNEW',
    url: 'https://www.facebook.com/pine.studio/posts/pfbidNEW',
  });
  pinnedProfile(false);
  await assert.rejects(finish(postToFacebook({ account: facebookAccount, secrets: { profile: PROFILE }, text: 'Launch day is here', media: [] }, context())), (error: SocialSendError) => error.unsure);
});

test('Facebook: Post that made nothing, then an older post with the same words loading between the ones read before, is unsure, never posted', async () => {
  facebookPage(
    [
      { place: '1', text: 'A quiet Tuesday at the studio', permalink: 'pfbidTUESDAY' },
      { place: '2', text: 'Coffee is ready', permalink: 'pfbidCOFFEE' },
      { place: '3', text: 'Lunch with the team', permalink: 'pfbidLUNCH' },
    ],
    (posts) => {
      // Nothing new: Facebook shows an older post with these words between two of the posts from before.
      posts.splice(1, 0, { place: '', text: 'Launch day is here', permalink: 'pfbidOLD2019' });
      posts.forEach((post, index) => (post.place = String(index + 1)));
    }
  );
  let kept = '';
  await assert.rejects(finish(postToFacebook({ account: facebookAccount, secrets: { profile: PROFILE }, text: 'Launch day is here', media: [] }, context())), (error: SocialSendError) => {
    kept = error.ref ?? '';
    // Said as it is: a post with these words is there, and which one it is can't be told.
    return error.unsure && /couldn't tell the new post apart from the profile's earlier ones/.test(error.message);
  });
  // Check again on the same profile: still "can't tell", never the older post.
  assert.equal(await finish(findOnFacebook(facebookAccount, { profile: PROFILE }, 'Launch day is here', clock, context(), kept)), 'unknown');
});

test("Facebook: a match beside a new post whose words didn't show is \"can't tell\": that one could be it", async () => {
  // Before the send the profile had one post; after it, two new ones above it: one with the words, one showing none.
  const ref = earlierRef({ listed: [wordsKey('An older post')] });
  const profile = (blank: boolean) =>
    facebookPage([
      ...(blank ? [{ place: '', text: '', permalink: 'pfbidBLANK' }] : []),
      { place: '', text: 'Launch day is here', permalink: 'pfbidNEW' },
      { place: '', text: 'An older post', permalink: 'pfbidOLD' },
    ].map((post, index) => ({ ...post, place: String(index + 1) })));
  profile(true);
  assert.equal(await finish(findOnFacebook(facebookAccount, { profile: PROFILE }, 'Launch day is here', clock, context(), ref)), 'unknown');
  profile(false);
  assert.deepEqual(await finish(findOnFacebook(facebookAccount, { profile: PROFILE }, 'Launch day is here', clock, context(), ref)), { remoteId: 'pfbidNEW', url: 'https://www.facebook.com/pine.studio/posts/pfbidNEW' });
});

test('Facebook: a post that is only a link is the one with that link, never a new post without words', async () => {
  const link = 'https://pinestudio.app/launch';
  const sent = (extra: FacebookPost[]) =>
    facebookPage([{ place: '1', text: 'A quiet Tuesday at the studio', permalink: 'pfbidTUESDAY' }], (posts) => {
      posts.unshift({ place: '', text: link, permalink: 'pfbidLINK' }, ...extra);
      posts.forEach((post, index) => (post.place = String(index + 1)));
    });
  // A picture posted without words since, beside the link: which one is new from here can't be told, and the picture is never it.
  sent([{ place: '', text: '', permalink: 'pfbidPHOTO' }]);
  await assert.rejects(finish(postToFacebook({ account: facebookAccount, secrets: { profile: PROFILE }, text: link, media: [] }, context())), (error: SocialSendError) => error.unsure);
  // The link alone: it.
  sent([]);
  assert.deepEqual(await finish(postToFacebook({ account: facebookAccount, secrets: { profile: PROFILE }, text: link, media: [] }, context())), {
    remoteId: 'pfbidLINK',
    url: 'https://www.facebook.com/pine.studio/posts/pfbidLINK',
  });
});

// --- YouTube: posted only once Studio says so --------------------------------------------

const CHANNEL = 'UCpinestudio0000000000aa';
const youtubeAccount = { handle: 'pinestudio', remoteId: CHANNEL, details: { auth: 'browser', channelId: CHANNEL } } as unknown as SocialAccount;
const VIDEO = 'abcDEF12345';

/**
 * YouTube Studio's upload window, step by step. `publishes` says what Done
 * does; `tagsAs`, what its chips make of the tags typed; `keepsTags`, that
 * Backspace in the tags box leaves its chips; `onVisibility`, what Studio
 * does to the Details step's boxes once the window gets to Visibility.
 * Whatever the step, the window says what the Details step holds (reader:
 * Studio keeps that step in the page).
 */
function studio(options: { publishes: boolean; takesTags?: boolean; channel?: string; tagsAs?: (typed: string[]) => string[]; keepsTags?: boolean; onVisibility?: (held: { description: string; tags: string[] }) => void; forgets?: boolean }) {
  const studioState = { step: 'pick', title: '', description: '', kids: '', privacy: '', tags: [] as string[], focus: '', showMore: false, published: false, pressedPublish: 0 };
  page.session = true;
  page.script = {
    go: (url) => {
      const path = new URL(url).pathname;
      // Studio opened at a channel the Google account doesn't have goes on to its own.
      if (options.channel && path.startsWith(`/channel/${CHANNEL}`)) return `https://studio.youtube.com/channel/${options.channel}/videos`;
      return url;
    },
    state: (url) => ({
      signedIn: true,
      handle: '',
      composer: studioState.step !== 'pick' && !studioState.published,
      inDialog: !studioState.published,
      text: studioState.description,
      step: studioState.published ? 'published' : studioState.step,
      postButton: studioState.step === 'visibility' ? 'enabled' : null,
      nextButton: ['details', 'elements', 'checks'].includes(studioState.step) ? 'enabled' : null,
      // The video in the window once its link shows (reader: the link or Studio's upload line).
      attached: studioState.step === 'pick' ? 0 : 1,
      toast: studioState.step === 'pick' ? null : { text: 'Upload complete', status: VIDEO, href: `https://youtu.be/${VIDEO}` },
      settings: {
        title: studioState.title,
        kids: studioState.kids,
        privacy: studioState.privacy,
        tags: studioState.tags.join('\n'),
        // Studio's "Video published" window names the video by its link (reader/youtube.ts publishedVideo).
        published: studioState.published ? VIDEO : '',
        // `forgets`: once on Visibility, the window no longer says what its Details step holds.
        ...(studioState.step === 'pick' || (options.forgets && studioState.step === 'visibility') ? {} : { held: 'yes', heldTitle: studioState.title, heldDescription: studioState.description, heldTags: studioState.tags.join('\n'), heldKids: studioState.kids }),
      },
      url,
    }),
    has: (target) =>
      target === 'title' || target === 'description' || target === 'setting' || target === 'next' || target === 'post' || target === 'option' ? studioState.step !== 'pick' : target === 'link' ? studioState.showMore : false,
    press: (target, key) => {
      if (target === 'title' || target === 'description') studioState.focus = target;
      if (target === 'link') studioState.focus = 'tags';
      if (target === 'option') studioState.showMore = true;
      if (target === 'setting') {
        if (key.startsWith('VIDEO_MADE_FOR_KIDS')) studioState.kids = key.endsWith('NOT_MFK') ? 'no' : 'yes';
        else studioState.privacy = key;
      }
      if (target === 'next') {
        studioState.step = ({ details: 'elements', elements: 'checks', checks: 'visibility' } as Record<string, string>)[studioState.step] ?? studioState.step;
        if (studioState.step === 'visibility') options.onVisibility?.(studioState);
      }
      if (target === 'post') {
        studioState.pressedPublish += 1;
        if (options.publishes) studioState.published = true;
      }
    },
    typed: (text) => {
      if (studioState.focus === 'title') studioState.title += text;
      else if (studioState.focus === 'description') studioState.description += text;
      else if (studioState.focus === 'tags' && options.takesTags) studioState.tags.push(...(options.tagsAs ?? ((typed) => typed))(text.split(',').map((tag) => tag.trim()).filter(Boolean)));
    },
    key: (key) => {
      if (key === 'backspace' && studioState.focus === 'title') studioState.title = '';
      if (key === 'backspace' && studioState.focus === 'description') studioState.description = '';
      // Backspace in the empty tags box takes its last chip.
      if (key === 'backspace' && studioState.focus === 'tags' && !options.keepsTags) studioState.tags.pop();
    },
  };
  // Files go into the upload window's file box: the Details step, with the video's own link.
  const act = page.act.bind(page);
  page.act = (action: WebAction) => {
    act(action);
    if (action.do === 'files') studioState.step = 'details';
  };
  return studioState;
}

test('YouTube: Publish pressed with the upload window still on Visibility is unsure, never posted, and keeps the video id for Check again', async () => {
  const shown = studio({ publishes: false });
  await assert.rejects(
    finish(postToYouTube({ account: youtubeAccount, secrets: { profile: PROFILE }, text: 'Launch day', media: [video], settings: { title: 'Launch day', privacy: 'public', madeForKids: false, tags: [] } }, context())),
    (error: SocialSendError) => error.unsure && error.ref === VIDEO && /didn't say the video was published/.test(error.message)
  );
  assert.equal(shown.pressedPublish, 1);
  // Studio saying it's published: posted, with that id.
  studio({ publishes: true });
  assert.deepEqual(
    await finish(postToYouTube({ account: youtubeAccount, secrets: { profile: PROFILE }, text: 'Launch day', media: [video], settings: { title: 'Launch day', privacy: 'public', madeForKids: false, tags: [] } }, context())),
    { remoteId: VIDEO, url: `https://youtu.be/${VIDEO}` }
  );
});

test("YouTube: tags Studio doesn't take stop the video before Publish; tags it takes go out with it", async () => {
  const refused = studio({ publishes: true, takesTags: false });
  await assert.rejects(
    finish(postToYouTube({ account: youtubeAccount, secrets: { profile: PROFILE }, text: 'Launch day', media: [video], settings: { title: 'Launch day', privacy: 'public', madeForKids: false, tags: ['launch', 'notes'] } }, context())),
    (error: SocialSendError) => !error.unsure && /didn't take the tags/.test(error.message)
  );
  assert.equal(refused.pressedPublish, 0);
  const taken = studio({ publishes: true, takesTags: true });
  await finish(postToYouTube({ account: youtubeAccount, secrets: { profile: PROFILE }, text: 'Launch day', media: [video], settings: { title: 'Launch day', privacy: 'public', madeForKids: false, tags: ['launch', 'notes'] } }, context()));
  assert.deepEqual(taken.tags, ['launch', 'notes']);
  // As many chips as tags, but one of them isn't the post's: stopped too.
  const otherwise = studio({ publishes: true, takesTags: true, tagsAs: (typed) => typed.map((tag) => (tag === 'notes' ? 'notez' : tag)) });
  await assert.rejects(
    finish(postToYouTube({ account: youtubeAccount, secrets: { profile: PROFILE }, text: 'Launch day', media: [video], settings: { title: 'Launch day', privacy: 'public', madeForKids: false, tags: ['launch', 'notes'] } }, context())),
    (error: SocialSendError) => !error.unsure && /didn't take the tags/.test(error.message)
  );
  assert.equal(otherwise.pressedPublish, 0);
});

test("YouTube: a video sent without a description goes without one, whatever the channel's upload defaults put in Studio's box", async () => {
  const shown = studio({ publishes: true });
  shown.description = 'Links to everything we make';
  await finish(postToYouTube({ account: youtubeAccount, secrets: { profile: PROFILE }, text: '', media: [video], settings: { title: 'Launch day', privacy: 'public', madeForKids: false, tags: [] } }, context()));
  assert.equal(shown.published, true);
  assert.equal(shown.description, '');
  assert.equal(shown.title, 'Launch day');
});

test("YouTube, Check again: the video the send uploaded, by its id, found once anyone with its link can watch it", async () => {
  const asked: string[] = [];
  const answering = (status: number) => context({ fetch: (async (url: string) => (asked.push(url), new Response('{}', { status }))) as unknown as typeof fetch });
  assert.deepEqual(await findOnYouTube(youtubeAccount, {}, 'Launch day', 0, answering(200), VIDEO), { remoteId: VIDEO, url: `https://youtu.be/${VIDEO}` });
  assert.equal(asked[0], `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(`https://www.youtube.com/watch?v=${VIDEO}`)}`);
  // Private, a draft, or still processing: from outside, the same.
  assert.equal(await findOnYouTube(youtubeAccount, {}, 'Launch day', 0, answering(401), VIDEO), 'unknown');
  // No id kept: a video with the same title could be an older one.
  asked.length = 0;
  assert.equal(await findOnYouTube(youtubeAccount, {}, 'Launch day', 0, answering(200)), 'unknown');
  assert.equal(asked.length, 0);
});

// --- Instagram: a post with no caption ----------------------------------------------------

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
function shortcode(at: number): string {
  let id = (BigInt(at - 1314220021721) << BigInt(23)) + BigInt(77);
  let code = '';
  while (id > BigInt(0)) {
    code = ALPHABET[Number(id % BigInt(64))] + code;
    id /= BigInt(64);
  }
  return code;
}

/**
 * Instagram's profile grid, and each post's own page: drawn with its caption
 * ('' for none), or, for a caption missing from `captions`, never drawn.
 */
function instagramPages(grid: () => PageArticle[], captions: Record<string, string>): Script['articles'] {
  return (url) => {
    const path = new URL(url).pathname;
    if (path === '/pine/') return grid();
    const code = /^\/p\/([^/]+)\/$/.exec(path)?.[1];
    return code && code in captions ? [article({ id: code, handle: 'pine', text: captions[code], drawn: true })] : [];
  };
}

test("Instagram: a post with no caption is the one new post on the grid since Share, not left unsure", async () => {
  const weekAgo = shortcode(clock - 7 * 86_400_000);
  let step = 'none';
  let shared = '';
  // When the shared post was made: the same in every read of the grid, as a real post's time is.
  let sharedAt = 0;
  // The files the window shows once they are in (round 8: Share asks for exactly the post's).
  let files = 0;
  page.session = true;
  page.userId = '9';
  page.script = {
    go: (url) => url,
    state: (url) => ({
      signedIn: true,
      composer: step === 'caption',
      inDialog: step !== 'none',
      step,
      nextButton: step === 'media' || step === 'caption' ? 'enabled' : null,
      attached: step === 'media' || step === 'caption' ? files : 0,
      url,
    }),
    articles: (url, since) =>
      instagramPages(
        () => [...(shared ? [article({ id: shared, handle: 'pine', postedAt: sharedAt })] : []), article({ id: weekAgo, handle: 'pine', text: 'Photo by Pine on a Monday', postedAt: clock - 7 * 86_400_000 })],
        shared ? { [shared]: '' } : {}
      )!(url, since),
    has: (target) => (target === 'start' ? step === 'none' : target === 'next' ? step === 'media' : target === 'post' ? step === 'caption' : false),
    press: (target) => {
      if (target === 'start') step = 'pick';
      else if (target === 'next') step = 'caption';
      else if (target === 'post') {
        step = 'none';
        shared = shortcode(Date.now() + 2000);
        sharedAt = Date.now();
      }
    },
  };
  const act = page.act.bind(page);
  page.act = (action: WebAction) => {
    act(action);
    if (action.do === 'files') {
      step = 'media';
      files = action.paths.length;
    }
  };
  const account = { handle: 'pine', remoteId: '9', details: { auth: 'browser', userId: '9' } } as unknown as SocialAccount;
  const posted = await finish(postToInstagram({ account, secrets: { profile: PROFILE }, text: '', media: [picture] }, context()));
  assert.equal(posted.remoteId, shared);
});

test('Instagram, Check again: a new post whose caption can\'t be read is "can\'t tell", and a post without a caption is the one made soon after Share', async () => {
  const instagram = { handle: 'pine', remoteId: '9', details: { auth: 'browser', userId: '9' } } as unknown as SocialAccount;
  page.session = true;
  page.userId = '9';
  const old = article({ id: shortcode(clock - 7 * 86_400_000), handle: 'pine', text: 'Old', postedAt: clock - 7 * 86_400_000 });
  const fresh = article({ id: shortcode(clock + 60_000), handle: 'pine', text: 'Photo by Pine', postedAt: clock + 60_000 });
  // The new post's own page never shows its caption.
  page.script = { articles: instagramPages(() => [fresh, old], {}) };
  assert.equal(await finish(findOnInstagram(instagram, { profile: PROFILE }, 'Launch day', clock, context())), 'unknown');
  // No caption: the one post made within twenty minutes of Share whose own page shows none is it; a later one isn't counted.
  const later = article({ id: shortcode(clock + 45 * 60_000), handle: 'pine', postedAt: clock + 45 * 60_000 });
  const soon = article({ id: shortcode(clock + 90_000), handle: 'pine', postedAt: clock + 90_000 });
  page.script = { articles: instagramPages(() => [later, soon, old], { [later.id]: '', [soon.id]: '' }) };
  assert.deepEqual(await finish(findOnInstagram(instagram, { profile: PROFILE }, '', clock, context())), { remoteId: soon.id, url: `https://www.instagram.com/p/${soon.id}/` });
  const also = { ...soon, id: shortcode(clock + 120_000), postedAt: clock + 120_000 };
  page.script = { articles: instagramPages(() => [later, soon, also, old], { [soon.id]: '', [also.id]: '' }) };
  assert.equal(await finish(findOnInstagram(instagram, { profile: PROFILE }, '', clock, context())), 'unknown');
});

test("Instagram, Check again: a post with a caption is never taken for one sent without; one unread caption makes it \"can't tell\"; \"not there\" needs the grid to reach back", async () => {
  const instagram = { handle: 'pine', remoteId: '9', details: { auth: 'browser', userId: '9' } } as unknown as SocialAccount;
  page.session = true;
  page.userId = '9';
  // Share was pressed half an hour ago.
  const shared = Date.now() - 30 * 60_000;
  const old = article({ id: shortcode(shared - 7 * 86_400_000), handle: 'pine', text: 'Old', postedAt: shared - 7 * 86_400_000 });
  const walk = article({ id: shortcode(shared + 5 * 60_000), handle: 'pine', text: 'Photo by Pine', postedAt: shared + 5 * 60_000 });
  // A post made five minutes after Share, with a caption of its own, isn't the one sent without one.
  page.script = { articles: instagramPages(() => [walk, old], { [walk.id]: 'Sunset walk by the river' }) };
  assert.equal(await finish(findOnInstagram(instagram, { profile: PROFILE }, '', shared, context())), null);
  // A match beside a new post whose caption never shows: the other could be it, so it can't be told.
  const match = article({ id: shortcode(shared + 60_000), handle: 'pine', text: 'Launch day is here', postedAt: shared + 60_000 });
  page.script = { articles: instagramPages(() => [walk, match, old], { [match.id]: 'Launch day is here' }) };
  assert.equal(await finish(findOnInstagram(instagram, { profile: PROFILE }, 'Launch day is here', shared, context())), 'unknown');
  page.script = { articles: instagramPages(() => [walk, match, old], { [walk.id]: 'Sunset walk by the river', [match.id]: 'Launch day is here' }) };
  assert.deepEqual(await finish(findOnInstagram(instagram, { profile: PROFILE }, 'Launch day is here', shared, context())), { remoteId: match.id, url: `https://www.instagram.com/p/${match.id}/` });
  // A tile whose picture's alt text has the words, on a post whose own caption is another: never taken for it.
  page.script = { articles: instagramPages(() => [match, old], { [match.id]: 'Sunset walk by the river' }) };
  assert.equal(await finish(findOnInstagram(instagram, { profile: PROFILE }, 'Launch day is here', shared, context())), null);
  // And when that post's own page never says, the alt text doesn't answer for it.
  page.script = { articles: instagramPages(() => [match, old], {}) };
  assert.equal(await finish(findOnInstagram(instagram, { profile: PROFILE }, 'Launch day is here', shared, context())), 'unknown');
  // Only a new post that isn't it, and nothing older on the grid: the grid didn't reach back to Share.
  page.script = { articles: instagramPages(() => [walk], { [walk.id]: 'Sunset walk by the river' }) };
  assert.equal(await finish(findOnInstagram(instagram, { profile: PROFILE }, 'Launch day is here', shared, context())), 'unknown');
  // Reaching back, it isn't there; but not while Share was only minutes ago, as a post can take that long to show.
  page.script = { articles: instagramPages(() => [walk, old], { [walk.id]: 'Sunset walk by the river' }) };
  assert.equal(await finish(findOnInstagram(instagram, { profile: PROFILE }, 'Launch day is here', shared, context())), null);
  assert.equal(await finish(findOnInstagram(instagram, { profile: PROFILE }, 'Launch day is here', Date.now() - 5 * 60_000, context())), 'unknown');
});

// --- TikTok and Pinterest: a post's own page, never its tile's alt text --------------------

/** A TikTok video id made at `at`: its top 32 bits are the second it was posted. */
const tiktokId = (at: number) => ((BigInt(Math.floor(at / 1000)) << BigInt(32)) + BigInt(777)).toString();

/**
 * TikTok's profile, and each video's own page: drawn with its caption ('' for
 * none) beside a tile for another video, or, for one missing from `captions`,
 * never drawn.
 */
function tiktokPages(grid: () => PageArticle[], captions: Record<string, string>): Script['articles'] {
  return (url) => {
    const path = new URL(url).pathname;
    if (path === '/@pine') return grid();
    const id = /^\/@pine\/video\/(\d+)$/.exec(path)?.[1];
    if (!id || !(id in captions)) return [];
    return [article({ id, handle: 'pine', text: captions[id], drawn: true }), article({ id: tiktokId(clock - 9 * 86_400_000), handle: 'someone', text: 'Recommended for you' })];
  };
}

test("TikTok, Check again: a video is the one sent by the caption its own page shows, never by its tile's alt text", async () => {
  const tiktok = { handle: 'pine', remoteId: 'pine', details: { auth: 'browser', userId: '5' } } as unknown as SocialAccount;
  page.session = true;
  page.userId = '5';
  const sent = Date.now() - 30 * 60_000;
  const tile = (at: number, alt: string) => article({ id: tiktokId(at), handle: 'pine', text: alt, postedAt: Math.floor(at / 1000) * 1000, url: `https://www.tiktok.com/@pine/video/${tiktokId(at)}` });
  const old = tile(sent - 7 * 86_400_000, 'An older video');
  // The tile's alt text adds who made it and the sound; the video's own page shows the caption as sent.
  const posted = tile(sent + 60_000, "Launch day is here created by Pine with Pine's original sound");
  page.script = { articles: tiktokPages(() => [posted, old], { [posted.id]: 'Launch day is here' }) };
  assert.deepEqual(await finish(findOnTikTok(tiktok, { profile: PROFILE }, 'Launch day is here', sent, context())), { remoteId: posted.id, url: `https://www.tiktok.com/@pine/video/${posted.id}` });
  // A tile whose alt text has the words, on a video whose own caption is another: never taken for it.
  const lookalike = tile(sent + 60_000, 'Launch day is here');
  page.script = { articles: tiktokPages(() => [lookalike, old], { [lookalike.id]: 'Sunset walk by the river' }) };
  assert.equal(await finish(findOnTikTok(tiktok, { profile: PROFILE }, 'Launch day is here', sent, context())), null);
  // A new video whose own page never shows its caption: it could be the one.
  page.script = { articles: tiktokPages(() => [lookalike, old], {}) };
  assert.equal(await finish(findOnTikTok(tiktok, { profile: PROFILE }, 'Launch day is here', sent, context())), 'unknown');
});

/** A Pinterest profile's Created Pins, and each Pin's own page with its title and words, or, for one missing from `pages`, never drawn. */
function pinterestPages(created: () => PageArticle[], pages: Record<string, { title: string; text: string }>): Script['articles'] {
  return (url) => {
    const path = new URL(url).pathname;
    if (path === '/pine/_created/') return created();
    const id = /^\/pin\/(\d+)\/$/.exec(path)?.[1];
    return id && id in pages ? [article({ id, title: pages[id].title, text: pages[id].text, drawn: true })] : [];
  };
}

test("Pinterest, Check again: the new Pin is above the Pins noted before the send, by its own page; one alike only by its picture's alt text, or between those Pins, is \"can't tell\"", async () => {
  const pinterest = { handle: 'pine', remoteId: 'pine', details: { auth: 'browser' } } as unknown as SocialAccount;
  page.session = true;
  const ref = earlierRef({ listed: [idKey('100001'), idKey('100002'), idKey('100003')] });
  const pin = (id: string, alt: string) => article({ id, text: alt, url: `https://www.pinterest.com/pin/${id}/` });
  const before = [pin('100001', 'Coffee is ready'), pin('100002', 'A quiet Tuesday'), pin('100003', 'Lunch with the team')];
  const look = () => finish(findOnPinterest(pinterest, { profile: PROFILE }, 'Launch day is here', clock, context(), undefined, ref));
  // Alike only by its picture's alt text: its own page has other words.
  page.script = { articles: pinterestPages(() => [pin('200001', 'Launch day is here'), ...before], { '200001': { title: 'Sunset', text: 'Sunset walk by the river' } }) };
  assert.equal(await look(), 'unknown');
  // An older Pin with the words that loaded between the ones noted before.
  page.script = { articles: pinterestPages(() => [before[0], pin('900001', 'Launch day is here'), before[1], before[2]], { '900001': { title: 'Launch', text: 'Launch day is here' } }) };
  assert.equal(await look(), 'unknown');
  // A new Pin above them whose own page has the words: it, whatever its picture's alt text says.
  page.script = { articles: pinterestPages(() => [pin('200001', 'This may contain: a phone on a desk'), ...before], { '200001': { title: 'Launch', text: 'Launch day is here' } }) };
  assert.deepEqual(await look(), { remoteId: '200001', url: 'https://www.pinterest.com/pin/200001/' });
});

test("Pinterest, Check again: the new Pin has the title the send gave it as well as its words; the connector Check again goes through hands that title on", async () => {
  const pinterest = { handle: 'pine', remoteId: 'pine', details: { auth: 'browser' } } as unknown as SocialAccount;
  page.session = true;
  const ref = earlierRef({ listed: [idKey('100001'), idKey('100002')] });
  const pin = (id: string) => article({ id, text: 'This may contain: a phone on a desk', url: `https://www.pinterest.com/pin/${id}/` });
  const created = () => [pin('200001'), pin('100001'), pin('100002')];
  const look = (title: string) => finish(pinterestSite.find!({ account: pinterest, secrets: { profile: PROFILE }, text: 'Launch day is here', after: clock, ref, title }, context()));
  // A new Pin with the words, under another title than the send gave: not the one sent.
  page.script = { articles: pinterestPages(created, { '200001': { title: 'Sunset', text: 'Launch day is here' } }) };
  assert.equal(await finish(findOnPinterest(pinterest, { profile: PROFILE }, 'Launch day is here', clock, context(), 'Launch', ref)), 'unknown');
  assert.equal(await look('Launch'), 'unknown');
  // With the title it was given: it.
  page.script = { articles: pinterestPages(created, { '200001': { title: 'Launch', text: 'Launch day is here' } }) };
  assert.deepEqual(await look('Launch'), { remoteId: '200001', url: 'https://www.pinterest.com/pin/200001/' });
  // Beside a new Pin whose page showed neither a title nor words: that one could be it.
  page.script = { articles: pinterestPages(() => [pin('200002'), ...created()], { '200002': { title: '', text: '' }, '200001': { title: 'Launch', text: 'Launch day is here' } }) };
  assert.equal(await look('Launch'), 'unknown');
});

test("Instagram and TikTok, Check again: a caption that is only a link is found by that link, never \"not there\"", async () => {
  const link = 'https://pinestudio.app/launch';
  page.session = true;
  page.userId = '9';
  const instagram = { handle: 'pine', remoteId: '9', details: { auth: 'browser', userId: '9' } } as unknown as SocialAccount;
  const shared = Date.now() - 30 * 60_000;
  const old = article({ id: shortcode(shared - 7 * 86_400_000), handle: 'pine', text: 'Old', postedAt: shared - 7 * 86_400_000 });
  const posted = article({ id: shortcode(shared + 60_000), handle: 'pine', text: 'Photo by Pine', postedAt: shared + 60_000 });
  page.script = { articles: instagramPages(() => [posted, old], { [posted.id]: link }) };
  assert.deepEqual(await finish(findOnInstagram(instagram, { profile: PROFILE }, link, shared, context())), { remoteId: posted.id, url: `https://www.instagram.com/p/${posted.id}/` });
  // TikTok, the same.
  page = new StandIn();
  page.session = true;
  page.userId = '5';
  const tiktok = { handle: 'pine', remoteId: 'pine', details: { auth: 'browser', userId: '5' } } as unknown as SocialAccount;
  const tile = (at: number, alt: string) => article({ id: tiktokId(at), handle: 'pine', text: alt, postedAt: Math.floor(at / 1000) * 1000, url: `https://www.tiktok.com/@pine/video/${tiktokId(at)}` });
  const video = tile(shared + 60_000, 'pinestudio.app');
  page.script = { articles: tiktokPages(() => [video, tile(shared - 7 * 86_400_000, 'An older video')], { [video.id]: link }) };
  assert.deepEqual(await finish(findOnTikTok(tiktok, { profile: PROFILE }, link, shared, context())), { remoteId: video.id, url: `https://www.tiktok.com/@pine/video/${video.id}` });
});

test("Instagram, Threads and TikTok, Check again: a post found on a list read only part of the way back is \"can't tell\"; a new account's only post is found", async () => {
  // Instagram: the grid shows more posts made since the send with each scroll, the one sent among the first.
  page.session = true;
  page.userId = '9';
  const instagram = { handle: 'pine', remoteId: '9', details: { auth: 'browser', userId: '9' } } as unknown as SocialAccount;
  const sent = Date.now() - 3 * 86_400_000;
  const tile = (minutes: number) => article({ id: shortcode(sent + minutes * 60_000), handle: 'pine', text: 'Photo by Pine', postedAt: sent + minutes * 60_000 });
  const grid = [[tile(600), tile(590)], [tile(580)], [tile(570)], [tile(560)], [tile(550)]];
  const captions = Object.fromEntries(grid.flat().map((post, index) => [post.id, index === 1 ? 'Launch day is here' : `Post ${index}`]));
  const growing = instagramPages(() => grid.slice(0, scrolls() + 1).flat(), captions)!;
  page.script = { articles: growing };
  assert.equal(await finish(findOnInstagram(instagram, { profile: PROFILE }, 'Launch day is here', sent, context())), 'unknown');
  // A new account: its one post, and nothing more however far down.
  page.script = { articles: instagramPages(() => [grid[0][1]], captions) };
  assert.deepEqual(await finish(findOnInstagram(instagram, { profile: PROFILE }, 'Launch day is here', sent, context())), { remoteId: grid[0][1].id, url: `https://www.instagram.com/p/${grid[0][1].id}/` });
  // Threads: the same.
  page = new StandIn();
  page.session = true;
  page.userId = 'pine-id';
  const threads = { handle: 'pine', remoteId: 'pine', details: { auth: 'browser', userId: 'pine-id' } } as unknown as SocialAccount;
  const made = (n: number, text: string) => article({ id: `DPOST${n}`, handle: 'pine', text, postedAt: sent + (600 - n * 10) * 60_000 });
  const pages = [0, 1, 2, 3, 4, 5].map((at) => [made(at * 2, at === 0 ? 'Something else' : `Post ${at}`), made(at * 2 + 1, at === 0 ? 'Launch day is here' : `More ${at}`)]);
  page.script = { articles: (url) => (new URL(url).pathname === '/@pine' ? pages.slice(0, scrolls() + 1).flat() : []) };
  assert.equal(await finish(findOnThreads(threads, { profile: PROFILE }, 'Launch day is here', sent, context())), 'unknown');
  page.script = { articles: (url) => (new URL(url).pathname === '/@pine' ? [pages[0][1]] : []) };
  assert.deepEqual(await finish(findOnThreads(threads, { profile: PROFILE }, 'Launch day is here', sent, context())), { remoteId: 'DPOST1', url: 'https://www.threads.com/@pine/post/DPOST1' });
  // The same profile under a dialog (Threads' cookie notice) that keeps the scrolls from moving it: it never got to
  // its end, so nothing more can be said than what it showed.
  page.script = { articles: (url) => (new URL(url).pathname === '/@pine' ? [pages[0][1]] : []), state: () => ({ atBottom: false }) };
  assert.equal(await finish(findOnThreads(threads, { profile: PROFILE }, 'Launch day is here', sent, context())), 'unknown');
  // As Threads shows it for real: the dialog over it, and the page saying it's at its bottom all the while.
  page.script = { articles: (url) => (new URL(url).pathname === '/@pine' ? [pages[0][1]] : []), state: () => ({ atBottom: true, covered: true }) };
  assert.equal(await finish(findOnThreads(threads, { profile: PROFILE }, 'Launch day is here', sent, context())), 'unknown');
  // A profile that keeps filling in for longer than the app waits for it, then shows no more: it never settled, so
  // it can't be said to have ended.
  let began = 0;
  page.script = {
    articles: (url) => {
      if (new URL(url).pathname !== '/@pine') return [];
      began ||= Date.now();
      const streamed = Math.min(30, Math.floor((Date.now() - began) / 400));
      return [pages[0][1], ...Array.from({ length: streamed }, (_, index) => article({ id: `DSTREAM${index}`, handle: 'pine', text: `Streamed ${index}`, postedAt: sent + (500 - index) * 60_000 }))];
    },
  };
  assert.equal(await finish(findOnThreads(threads, { profile: PROFILE }, 'Launch day is here', sent, context())), 'unknown');
  // TikTok: the same as Instagram, its profile showing more videos made since with each scroll.
  page = new StandIn();
  page.session = true;
  page.userId = '5';
  const tiktok = { handle: 'pine', remoteId: 'pine', details: { auth: 'browser', userId: '5' } } as unknown as SocialAccount;
  const clip = (minutes: number) => {
    const at = Math.floor((sent + minutes * 60_000) / 1000) * 1000;
    return article({ id: tiktokId(at), handle: 'pine', text: 'Pine Studio', postedAt: at, url: `https://www.tiktok.com/@pine/video/${tiktokId(at)}` });
  };
  const videos = [[clip(600), clip(590)], [clip(580)], [clip(570)], [clip(560)], [clip(550)]];
  const said = Object.fromEntries(videos.flat().map((entry, index) => [entry.id, index === 1 ? 'Launch day is here' : `Video ${index}`]));
  page.script = { articles: tiktokPages(() => videos.slice(0, scrolls() + 1).flat(), said) };
  assert.equal(await finish(findOnTikTok(tiktok, { profile: PROFILE }, 'Launch day is here', sent, context())), 'unknown');
});

test("a list still filling in when the wait runs out says nothing, found or not, even where it reaches back; nor does one whose spinner never stops, or a new account's ending with a spinner", async () => {
  page.session = true;
  page.userId = 'pine-id';
  const threads = { handle: 'pine', remoteId: 'pine', details: { auth: 'browser', userId: 'pine-id' } } as unknown as SocialAccount;
  const sent = Date.now() - 3 * 86_400_000;
  const post = article({ id: 'DPOST1', handle: 'pine', text: 'Launch day is here', postedAt: sent + 60 * 60_000 });
  const older = article({ id: 'DPOST0', handle: 'pine', text: 'An older post', postedAt: sent - 86_400_000 });
  // The audit's replay: the profile reaches back past the send at once, and goes on filling in, a row every 400 ms,
  // for longer than the app waits.
  const streaming = (first: PageArticle[]) => {
    let began = 0;
    return (url: string) => {
      if (new URL(url).pathname !== '/@pine') return [];
      began ||= Date.now();
      const streamed = Math.min(40, Math.floor((Date.now() - began) / 400));
      return [...first, ...Array.from({ length: streamed }, (_, index) => article({ id: `DSTREAM${index}`, handle: 'pine', text: `Streamed ${index}`, postedAt: sent - (index + 2) * 86_400_000 }))];
    };
  };
  page.script = { articles: streaming([post, older]) };
  assert.equal(await finish(findOnThreads(threads, { profile: PROFILE }, 'Launch day is here', sent, context())), 'unknown');
  // Nor "not there" from it.
  page = new StandIn();
  page.session = true;
  page.userId = 'pine-id';
  page.script = { articles: streaming([older]) };
  assert.equal(await finish(findOnThreads(threads, { profile: PROFILE }, 'Launch day is here', sent, context())), 'unknown');
  // Instagram's grid and TikTok's profile the same way, each post's own page showing its words.
  page = new StandIn();
  page.session = true;
  page.userId = '9';
  const instagram = { handle: 'pine', remoteId: '9', details: { auth: 'browser', userId: '9' } } as unknown as SocialAccount;
  const tile = article({ id: shortcode(sent + 60 * 60_000), handle: 'pine', text: 'Photo by Pine', postedAt: sent + 60 * 60_000 });
  const oldTile = article({ id: shortcode(sent - 86_400_000), handle: 'pine', text: 'Photo by Pine', postedAt: sent - 86_400_000 });
  let gridBegan = 0;
  const grid = () => {
    gridBegan ||= Date.now();
    const streamed = Math.min(40, Math.floor((Date.now() - gridBegan) / 400));
    return [tile, oldTile, ...Array.from({ length: streamed }, (_, index) => article({ id: shortcode(sent - (index + 2) * 86_400_000), handle: 'pine', text: 'Photo by Pine', postedAt: sent - (index + 2) * 86_400_000 }))];
  };
  page.script = { articles: instagramPages(grid, { [tile.id]: 'Launch day is here' }) };
  assert.equal(await finish(findOnInstagram(instagram, { profile: PROFILE }, 'Launch day is here', sent, context())), 'unknown');
  // A new account's grid filling in, a post made since every two seconds, for longer than the app waits, then
  // showing no more as it's scrolled: it never settled, so it can't be said to have ended either. (Few enough that
  // each one's own page is read, and each shows other words.)
  page = new StandIn();
  page.session = true;
  page.userId = '9';
  const later = Array.from({ length: 6 }, (_, index) => article({ id: shortcode(sent + (50 - index) * 60_000), handle: 'pine', text: 'Photo by Pine', postedAt: sent + (50 - index) * 60_000 }));
  let newBegan = 0;
  const newGrid = () => {
    newBegan ||= Date.now();
    return [tile, ...later.slice(0, Math.floor((Date.now() - newBegan) / 2000))];
  };
  page.script = { articles: instagramPages(newGrid, { [tile.id]: 'Launch day is here', ...Object.fromEntries(later.map((post, index) => [post.id, `Post ${index}`])) }) };
  assert.equal(await finish(findOnInstagram(instagram, { profile: PROFILE }, 'Launch day is here', sent, context())), 'unknown');
  page = new StandIn();
  page.session = true;
  page.userId = '5';
  const tiktok = { handle: 'pine', remoteId: 'pine', details: { auth: 'browser', userId: '5' } } as unknown as SocialAccount;
  const clipAt = (at: number) => article({ id: tiktokId(at), handle: 'pine', text: 'Pine Studio', postedAt: Math.floor(at / 1000) * 1000, url: `https://www.tiktok.com/@pine/video/${tiktokId(at)}` });
  const clip = clipAt(sent + 60 * 60_000);
  let videosBegan = 0;
  const videos = () => {
    videosBegan ||= Date.now();
    const streamed = Math.min(40, Math.floor((Date.now() - videosBegan) / 400));
    return [clip, clipAt(sent - 86_400_000), ...Array.from({ length: streamed }, (_, index) => clipAt(sent - (index + 2) * 86_400_000))];
  };
  page.script = { articles: tiktokPages(videos, { [clip.id]: 'Launch day is here' }) };
  assert.equal(await finish(findOnTikTok(tiktok, { profile: PROFILE }, 'Launch day is here', sent, context())), 'unknown');
  // The rows all in, but the page's spinner below them for as long as the app looks.
  page = new StandIn();
  page.session = true;
  page.userId = 'pine-id';
  page.script = { articles: (url) => (new URL(url).pathname === '/@pine' ? [post, older] : []), state: () => ({ loadingMore: true }) };
  assert.equal(await finish(findOnThreads(threads, { profile: PROFILE }, 'Launch day is here', sent, context())), 'unknown');
  // Quiet, and reaching back: found.
  page = new StandIn();
  page.session = true;
  page.userId = 'pine-id';
  page.script = { articles: (url) => (new URL(url).pathname === '/@pine' ? [post, older] : []) };
  assert.deepEqual(await finish(findOnThreads(threads, { profile: PROFILE }, 'Launch day is here', sent, context())), { remoteId: 'DPOST1', url: 'https://www.threads.com/@pine/post/DPOST1' });
  // A new account's only post, its spinner showing below it once the app scrolls: the list hasn't ended.
  const newAccount = (spinner: (readsSinceTwoScrolls: number) => boolean) => {
    page = new StandIn();
    page.session = true;
    page.userId = 'pine-id';
    let reads = 0;
    page.script = {
      articles: (url) => (new URL(url).pathname === '/@pine' ? [post] : []),
      state: () => {
        if (scrolls() >= 2) reads += 1;
        return { loadingMore: spinner(reads) || (scrolls() === 1 && spinner(-1)) };
      },
    };
    return finish(findOnThreads(threads, { profile: PROFILE }, 'Launch day is here', sent, context()));
  };
  assert.equal(await newAccount((reads) => reads === -1), 'unknown', 'a spinner while a scroll is read');
  // The spinner only on the last look, once the second scroll's read showed nothing for long enough (five reads in
  // half a second steps): the page says it's loading more, so the list hasn't ended there either.
  assert.equal(await newAccount((reads) => reads >= 6), 'unknown', 'a spinner on the last look');
  // No spinner at all: the account's whole list, and the post is it.
  assert.deepEqual(await newAccount(() => false), { remoteId: 'DPOST1', url: 'https://www.threads.com/@pine/post/DPOST1' });
});

test("an own post the page gives no time for, with the words or none to tell, could be the one sent: a match beside it is \"can't tell\"", () => {
  const pressed = clock;
  const own = (post: PageArticle) => post.handle === 'pine';
  const match = article({ id: 'match', handle: 'pine', text: 'Launch day is here', postedAt: pressed + 1000 });
  const older = article({ id: 'old', handle: 'pine', text: 'Old', postedAt: pressed - 86_400_000 });
  assert.equal(lookIn([match, older], 'Launch day is here', pressed, own), match);
  assert.equal(lookIn([match, article({ id: 'undated', handle: 'pine', text: 'Launch day is here', postedAt: 0 }), older], 'Launch day is here', pressed, own), 'unknown');
  assert.equal(lookIn([match, article({ id: 'undated', handle: 'pine', text: '', postedAt: 0 }), older], 'Launch day is here', pressed, own), 'unknown');
  // Other words, or someone else's: it isn't the one.
  assert.equal(lookIn([match, article({ id: 'undated', handle: 'pine', text: 'Something else', postedAt: 0 }), older], 'Launch day is here', pressed, own), match);
  assert.equal(lookIn([match, article({ id: 'undated', handle: 'someone', text: 'Launch day is here', postedAt: 0 }), older], 'Launch day is here', pressed, own), match);
  // A list still changing as it was read: nothing either way.
  assert.equal(lookIn([match, older], 'Launch day is here', pressed, own, { settled: false }), 'unknown');
  assert.equal(lookIn([older], 'Launch day is here', pressed, own, { settled: false }), 'unknown');
});

test("TikTok: a video sent without a caption goes with TikTok's caption box emptied, never with the file's name TikTok puts there", async () => {
  page.session = true;
  page.userId = '5';
  const tiktok = { handle: 'pine', remoteId: '5', details: { auth: 'browser', userId: '5' } } as unknown as SocialAccount;
  let step = 'pick';
  let caption = '';
  let postedWith: string | null = null;
  let posted = '';
  let postedAt = 0;
  const older = article({ id: tiktokId(clock - 9 * 86_400_000), handle: 'pine', text: 'An older video', postedAt: clock - 9 * 86_400_000 });
  page.script = {
    state: (url) =>
      new URL(url).pathname.startsWith('/tiktokstudio')
        ? { signedIn: true, composer: step === 'details', step, text: caption, postButton: step === 'details' ? 'enabled' : null, attached: step === 'details' ? 1 : 0, uploading: false }
        : { signedIn: true },
    articles: (url, since) => {
      const made = posted ? [article({ id: posted, handle: 'pine', text: 'pinestudio', postedAt, url: `https://www.tiktok.com/@pine/video/${posted}` })] : [];
      return tiktokPages(() => [...made, older], posted ? { [posted]: '' } : {})!(url, since);
    },
    has: (target) => (target === 'editor' || target === 'post') && step === 'details',
    press: (target) => {
      if (target !== 'post') return;
      postedWith = caption;
      step = 'none';
      postedAt = Math.floor((Date.now() + 1000) / 1000) * 1000;
      posted = tiktokId(postedAt);
    },
    typed: (words) => {
      caption += words;
    },
    key: (key) => {
      if (key === 'backspace') caption = '';
    },
  };
  const act = page.act.bind(page);
  page.act = (action: WebAction) => {
    act(action);
    // TikTok takes the file, and puts its name in the caption box.
    if (action.do === 'files') {
      step = 'details';
      caption = '1-video';
    }
  };
  const published = await finish(postToTikTok({ account: tiktok, secrets: { profile: PROFILE }, text: '', media: [video] }, context()));
  assert.equal(postedWith, '');
  assert.equal(published.remoteId, posted);
  // TikTok puts the file's name back as it turns Post on: nothing is pressed.
  page = new StandIn();
  page.session = true;
  page.userId = '5';
  step = 'pick';
  caption = '';
  postedWith = null;
  let onAt = 0;
  page.script = {
    state: (url) => {
      if (!new URL(url).pathname.startsWith('/tiktokstudio')) return { signedIn: true };
      const on = step === 'details' && !caption && onAt === 0 ? (onAt = Date.now() + 2000, false) : step === 'details' && onAt > 0 && Date.now() >= onAt;
      if (on && caption !== '1-video') caption = '1-video';
      return { signedIn: true, composer: step === 'details', step, text: caption, postButton: on ? 'enabled' : null, attached: step === 'details' ? 1 : 0, uploading: false };
    },
    has: (target) => (target === 'editor' || target === 'post') && step === 'details',
    press: (target) => {
      if (target === 'post') postedWith = caption;
    },
    key: (key) => {
      if (key === 'backspace') caption = '';
    },
  };
  const again = page.act.bind(page);
  page.act = (action: WebAction) => {
    again(action);
    if (action.do === 'files') {
      step = 'details';
      caption = '1-video';
    }
  };
  await assert.rejects(finish(postToTikTok({ account: tiktok, secrets: { profile: PROFILE }, text: '', media: [video] }, context())), (error: SocialSendError) => error.retry && /TikTok's caption box doesn't hold the post's words/.test(error.message));
  assert.equal(postedWith, null);
});

test("Pinterest: each box holds what the Pin has and nothing else: a title or a link a draft left is emptied before Publish", async () => {
  const pinterest = { handle: 'pine', remoteId: 'pine', details: { auth: 'browser' } } as unknown as SocialAccount;
  page.session = true;
  const boxes: Record<string, string> = { title: 'An earlier draft', description: '', link: 'https://earlier.example.com', board: '' };
  let focus = '';
  let attached = 0;
  let published: Record<string, string> | null = null;
  let toast: PageState['toast'] = null;
  page.script = {
    state: (url) => {
      const tool = new URL(url).pathname.startsWith('/pin-creation-tool');
      return { handle: 'pine', signedIn: true, composer: tool, text: tool ? boxes.description : '', postButton: tool && attached ? 'enabled' : null, attached, uploading: false, toast, settings: { title: boxes.title, link: boxes.link, board: boxes.board } };
    },
    articles: (url) => (new URL(url).pathname === '/pine/_created/' ? [article({ id: '100001', text: 'Coffee is ready', url: 'https://www.pinterest.com/pin/100001/' })] : []),
    has: (target, key) => ['title', 'description', 'editor', 'link', 'board', 'post'].includes(target) || (target === 'option' && key === 'Ideas'),
    press: (target, key) => {
      if (target === 'title' || target === 'link') focus = target;
      if (target === 'description' || target === 'editor') focus = 'description';
      if (target === 'option') boxes.board = key;
      if (target === 'post') {
        published = { ...boxes };
        toast = { text: 'Your Pin has been published. See it', status: '300001', href: '/pin/300001/' };
      }
    },
    typed: (words) => {
      if (focus) boxes[focus] += words;
    },
    key: (key) => {
      if (key === 'backspace' && focus) boxes[focus] = '';
    },
  };
  const act = page.act.bind(page);
  page.act = (action: WebAction) => {
    act(action);
    if (action.do === 'files') attached = 1;
  };
  const pinned = await finish(postToPinterest({ account: pinterest, secrets: { profile: PROFILE }, text: 'Launch day is here', media: [picture], settings: { boardId: 'Ideas', boardName: 'Ideas' } }, context()));
  assert.equal(pinned.remoteId, '300001');
  assert.deepEqual(published, { title: '', description: 'Launch day is here', link: '', board: 'Ideas' });
  // Picking the board brings the draft's title back: Publish isn't pressed.
  const script = page.script;
  page = new StandIn();
  page.session = true;
  Object.assign(boxes, { title: 'An earlier draft', description: '', link: '', board: '' });
  focus = '';
  attached = 0;
  published = null;
  toast = null;
  page.script = {
    ...script,
    press: (target, key) => {
      script.press?.(target, key);
      if (target === 'option') boxes.title = 'An earlier draft';
    },
  };
  const again = page.act.bind(page);
  page.act = (action: WebAction) => {
    again(action);
    if (action.do === 'files') attached = 1;
  };
  await assert.rejects(
    finish(postToPinterest({ account: pinterest, secrets: { profile: PROFILE }, text: 'Launch day is here', media: [picture], settings: { boardId: 'Ideas', boardName: 'Ideas' } }, context())),
    (error: SocialSendError) => error.retry && /Pinterest's title box doesn't hold the post's words/.test(error.message)
  );
  assert.equal(published, null);
});

// --- the last look before Post --------------------------------------------------------------

/** A context whose note that Post is about to be pressed takes a moment, during which the page changes (`change`). */
function changingWhileNoted(change: () => void): ConnectorContext & { sending: number } {
  const made: ConnectorContext & { sending: number } = context({
    createSending: async () => {
      made.sending += 1;
      change();
    },
  });
  return made;
}

/** A site's post window, open from the start (LinkedIn's share box, Threads' compose): its box, and what Post was pressed with. */
function composerPage(go?: (url: string) => string) {
  const box = { text: '', pressedWith: null as string | null };
  page.session = true;
  page.script = {
    go,
    state: () => ({ signedIn: true, handle: 'pine', composer: true, inDialog: true, text: box.text, postButton: 'enabled', step: 'compose' }),
    has: (target) => target === 'editor' || target === 'post' || target === 'start',
    press: (target) => {
      if (target === 'post') box.pressedWith = box.text;
    },
    typed: (words) => {
      box.text += words;
    },
    key: (key) => {
      if (key === 'backspace') box.text = '';
    },
  };
  return box;
}

test("LinkedIn, a follow-up comment: words put in the comment box while the app notes the press stop it; the comment goes once the box holds only its words", async () => {
  const linkedIn = { handle: 'pine', remoteId: 'pine', details: { auth: 'browser' } } as unknown as SocialAccount;
  const parent = { remoteId: 'urn:li:activity:7402986562019213313', url: 'https://www.linkedin.com/feed/update/urn:li:activity:7402986562019213313/' };
  const commentPage = () => {
    const box = { text: '', pressedWith: null as string | null };
    page = new StandIn();
    page.session = true;
    page.script = {
      go: (url) => (new URL(url).pathname === '/in/me/' ? 'https://www.linkedin.com/in/pine/' : url),
      // The comment box under the post, and its Comment button on once the box has words.
      state: () => ({ signedIn: true, handle: 'pine', composer: true, text: box.text, postButton: box.text ? 'enabled' : 'disabled' }),
      has: (target) => target === 'comment-editor' || target === 'comment-post',
      press: (target) => {
        if (target !== 'comment-post') return;
        box.pressedWith = box.text;
        box.text = '';
      },
      typed: (words) => {
        box.text += words;
      },
      key: (key) => {
        if (key === 'backspace') box.text = '';
      },
    };
    return box;
  };
  const changed = commentPage();
  const noted = changingWhileNoted(() => (changed.text = 'Words from an earlier draft'));
  await assert.rejects(finish(commentOnLinkedIn({ account: linkedIn, secrets: { profile: PROFILE }, text: 'More details here', media: [] }, parent, noted)), (error: SocialSendError) => error.retry && /comment box doesn't hold/.test(error.message));
  assert.equal(noted.sending, 1);
  assert.equal(changed.pressedWith, null);
  const kept = commentPage();
  await finish(commentOnLinkedIn({ account: linkedIn, secrets: { profile: PROFILE }, text: 'More details here', media: [] }, parent, context()));
  assert.equal(kept.pressedWith, 'More details here');
});

test("words a site puts in the post box while the app notes that Post is about to be pressed stop the post on LinkedIn, Threads and Facebook: the box is read again after", async () => {
  const draft = 'Words from an earlier draft';
  // LinkedIn: linkedin.com/in/me goes on to the member's own page.
  const linkedIn = { handle: 'pine', remoteId: 'pine', details: { auth: 'browser' } } as unknown as SocialAccount;
  const linkedInBox = composerPage((url) => (new URL(url).pathname === '/in/me/' ? 'https://www.linkedin.com/in/pine/' : url));
  const onLinkedIn = changingWhileNoted(() => (linkedInBox.text = draft));
  await assert.rejects(finish(postToLinkedIn({ account: linkedIn, secrets: { profile: PROFILE }, text: 'Launch day', media: [] }, onLinkedIn)), (error: SocialSendError) => error.retry && !error.unsure && /doesn't hold the post's words/.test(error.message));
  assert.equal(onLinkedIn.sending, 1);
  assert.equal(linkedInBox.pressedWith, null);
  // Threads, its cookie naming the account.
  page = new StandIn();
  page.userId = '5';
  const threads = { handle: 'pine', remoteId: '5', details: { auth: 'browser', userId: '5' } } as unknown as SocialAccount;
  const threadsBox = composerPage();
  const onThreads = changingWhileNoted(() => (threadsBox.text = draft));
  await assert.rejects(finish(postToThreads({ account: threads, secrets: { profile: PROFILE }, text: 'Launch day', media: [] }, onThreads)), (error: SocialSendError) => error.retry && !error.unsure && /doesn't hold the post's words/.test(error.message));
  assert.equal(onThreads.sending, 1);
  assert.equal(threadsBox.pressedWith, null);
  // Facebook.
  page = new StandIn();
  let pressed = false;
  const facebook = facebookPage([{ place: '1', text: 'A quiet Tuesday at the studio', permalink: 'pfbidTUESDAY' }], () => {
    pressed = true;
  });
  const onFacebook = changingWhileNoted(() => facebook.put(draft));
  await assert.rejects(finish(postToFacebook({ account: facebookAccount, secrets: { profile: PROFILE }, text: 'Launch day is here', media: [] }, onFacebook)), (error: SocialSendError) => error.retry && !error.unsure && /doesn't hold the post's words/.test(error.message));
  assert.equal(onFacebook.sending, 1);
  assert.equal(pressed, false);
});

test("a caption Instagram or TikTok changes while the app notes the press stops the post, and TikTok's \"Continue to post?\" is answered only with the caption still the post's", async () => {
  // Instagram's caption step, Share on, with the post's file.
  let step = 'none';
  let caption = '';
  let sharedWith: string | null = null;
  let files = 0;
  page.session = true;
  page.userId = '9';
  page.script = {
    go: (url) => url,
    state: (url) => ({ signedIn: true, composer: step === 'caption', inDialog: step !== 'none', step, text: caption, nextButton: step === 'media' || step === 'caption' ? 'enabled' : null, attached: step === 'media' || step === 'caption' ? files : 0, url }),
    has: (target) => (target === 'start' ? step === 'none' : target === 'next' ? step === 'media' : target === 'post' || target === 'editor' ? step === 'caption' : false),
    press: (target) => {
      if (target === 'start') step = 'pick';
      else if (target === 'next') step = 'caption';
      else if (target === 'post') sharedWith = caption;
    },
    typed: (words) => {
      caption += words;
    },
    key: (key) => {
      if (key === 'backspace') caption = '';
    },
  };
  const act = page.act.bind(page);
  page.act = (action: WebAction) => {
    act(action);
    if (action.do === 'files') {
      step = 'media';
      files = action.paths.length;
    }
  };
  const instagram = { handle: 'pine', remoteId: '9', details: { auth: 'browser', userId: '9' } } as unknown as SocialAccount;
  const onInstagram = changingWhileNoted(() => (caption = 'A caption Instagram put back'));
  await assert.rejects(finish(postToInstagram({ account: instagram, secrets: { profile: PROFILE }, text: 'Launch day', media: [picture] }, onInstagram)), (error: SocialSendError) => error.retry && !error.unsure && /caption box doesn't hold/.test(error.message));
  assert.equal(onInstagram.sending, 1);
  assert.equal(sharedWith, null);
  // TikTok's upload page: the audit's case, the file's name put back while the press is noted.
  page = new StandIn();
  page.session = true;
  page.userId = '5';
  let tiktokStep = 'pick';
  let tiktokCaption = '';
  let postedWith: string | null = null;
  let asking = false;
  let confirmedWith: string | null = null;
  page.script = {
    state: (url) =>
      new URL(url).pathname.startsWith('/tiktokstudio')
        ? { signedIn: true, composer: tiktokStep === 'details', step: tiktokStep, text: tiktokCaption, postButton: tiktokStep === 'details' ? 'enabled' : null, attached: tiktokStep === 'details' ? 1 : 0, uploading: false, asking }
        : { signedIn: true },
    has: (target) => (target === 'editor' || target === 'post' || target === 'next') && tiktokStep === 'details',
    press: (target) => {
      if (target === 'post') postedWith = tiktokCaption;
      if (target === 'next' && asking) confirmedWith = tiktokCaption;
    },
    typed: (words) => {
      tiktokCaption += words;
    },
    key: (key) => {
      if (key === 'backspace') tiktokCaption = '';
    },
  };
  const upload = page.act.bind(page);
  page.act = (action: WebAction) => {
    upload(action);
    if (action.do === 'files') {
      tiktokStep = 'details';
      tiktokCaption = '1-video';
    }
  };
  const tiktok = { handle: 'pine', remoteId: '5', details: { auth: 'browser', userId: '5' } } as unknown as SocialAccount;
  const onTikTok = changingWhileNoted(() => (tiktokCaption = '1-video'));
  await assert.rejects(finish(postToTikTok({ account: tiktok, secrets: { profile: PROFILE }, text: 'Launch day', media: [video] }, onTikTok)), (error: SocialSendError) => error.retry && !error.unsure && /caption box doesn't hold/.test(error.message));
  assert.equal(onTikTok.sending, 1);
  assert.equal(postedWith, null, 'Post was never pressed');
  // Post pressed, then TikTok asks "Continue to post?" with the file's name back in the box: not answered.
  tiktokStep = 'pick';
  tiktokCaption = '';
  postedWith = null;
  confirmedWith = null;
  page = new StandIn();
  page.session = true;
  page.userId = '5';
  page.script = {
    state: (url) =>
      new URL(url).pathname.startsWith('/tiktokstudio')
        ? { signedIn: true, composer: tiktokStep === 'details', step: tiktokStep, text: tiktokCaption, postButton: tiktokStep === 'details' ? 'enabled' : null, attached: tiktokStep === 'details' ? 1 : 0, uploading: false, asking }
        : { signedIn: true },
    has: (target) => (target === 'editor' || target === 'post' || target === 'next') && tiktokStep === 'details',
    press: (target) => {
      if (target === 'post') {
        postedWith = tiktokCaption;
        asking = true;
        tiktokCaption = '1-video';
      }
      if (target === 'next' && asking) confirmedWith = tiktokCaption;
    },
    typed: (words) => {
      tiktokCaption += words;
    },
    key: (key) => {
      if (key === 'backspace') tiktokCaption = '';
    },
  };
  const again = page.act.bind(page);
  page.act = (action: WebAction) => {
    again(action);
    if (action.do === 'files') {
      tiktokStep = 'details';
      tiktokCaption = '1-video';
    }
  };
  await assert.rejects(finish(postToTikTok({ account: tiktok, secrets: { profile: PROFILE }, text: 'Launch day', media: [video] }, context())), (error: SocialSendError) => error.unsure);
  assert.equal(postedWith, 'Launch day');
  assert.equal(confirmedWith, null, "TikTok's question went unanswered");
});

test("Pinterest: a box or the board Pinterest changes while the app notes the press stops the Pin", async () => {
  const pinterest = { handle: 'pine', remoteId: 'pine', details: { auth: 'browser' } } as unknown as SocialAccount;
  const run = async (change: (boxes: Record<string, string>) => void) => {
    page = new StandIn();
    page.session = true;
    const boxes: Record<string, string> = { title: '', description: '', link: '', board: '' };
    let focus = '';
    let attached = 0;
    let published: Record<string, string> | null = null;
    page.script = {
      state: (url) => {
        const tool = new URL(url).pathname.startsWith('/pin-creation-tool');
        return { handle: 'pine', signedIn: true, composer: tool, text: tool ? boxes.description : '', postButton: tool && attached ? 'enabled' : null, attached, uploading: false, toast: null, settings: { title: boxes.title, link: boxes.link, board: boxes.board } };
      },
      articles: (url) => (new URL(url).pathname === '/pine/_created/' ? [article({ id: '100001', text: 'Coffee is ready', url: 'https://www.pinterest.com/pin/100001/' })] : []),
      has: (target, key) => ['title', 'description', 'editor', 'link', 'board', 'post'].includes(target) || (target === 'option' && (key === 'Ideas' || key === 'Recipes')),
      press: (target, key) => {
        if (target === 'title' || target === 'link') focus = target;
        if (target === 'description' || target === 'editor') focus = 'description';
        if (target === 'option') boxes.board = key;
        if (target === 'post') published = { ...boxes };
      },
      typed: (words) => {
        if (focus) boxes[focus] += words;
      },
      key: (key) => {
        if (key === 'backspace' && focus) boxes[focus] = '';
      },
    };
    const act = page.act.bind(page);
    page.act = (action: WebAction) => {
      act(action);
      if (action.do === 'files') attached = 1;
    };
    const noted = changingWhileNoted(() => change(boxes));
    const outcome = await finish(postToPinterest({ account: pinterest, secrets: { profile: PROFILE }, text: 'Launch day is here', media: [picture], settings: { boardId: 'Ideas', boardName: 'Ideas', title: 'Launch' } }, noted)).catch((error: SocialSendError) => error);
    return { outcome, published, sending: noted.sending };
  };
  const words = await run((boxes) => (boxes.description = 'Words from an earlier draft'));
  assert.ok(words.outcome instanceof SocialSendError && words.outcome.retry && /description box doesn't hold/.test(words.outcome.message));
  assert.equal(words.published, null);
  assert.equal(words.sending, 1);
  const board = await run((boxes) => (boxes.board = 'Recipes'));
  assert.ok(board.outcome instanceof SocialSendError && board.outcome.retry && /board picker doesn't show the board/.test(board.outcome.message));
  assert.equal(board.published, null);
});

test("YouTube: a description or tags Studio puts back by Visibility stop the video before Publish, and the channel's default tags never go out with a post that has none", async () => {
  const send = (settings: Partial<YouTubeSettings>, ctx = context(), text = 'Launch day') =>
    finish(postToYouTube({ account: youtubeAccount, secrets: { profile: PROFILE }, text, media: [video], settings: { title: 'Launch day', privacy: 'public', madeForKids: false, tags: [], ...settings } }, ctx));
  // The audit's case: the upload defaults' description back on the Details step once the window gets to Visibility.
  const restored = studio({ publishes: true, takesTags: true, onVisibility: (held) => (held.description = 'Links to everything we make') });
  await assert.rejects(send({}, context(), ''), (error: SocialSendError) => error.retry && !error.unsure && /description box doesn't hold/.test(error.message));
  assert.equal(restored.pressedPublish, 0);
  // Its default tag put back the same way.
  const tagged = studio({ publishes: true, takesTags: true, onVisibility: (held) => (held.tags = ['defaults']) });
  await assert.rejects(send({}), (error: SocialSendError) => error.retry && /tags aren't the post's/.test(error.message));
  assert.equal(tagged.pressedPublish, 0);
  // Put back while the app notes the press: read again after, nothing pressed.
  const noted = studio({ publishes: true, takesTags: true });
  const ctx = changingWhileNoted(() => (noted.description = 'Links to everything we make'));
  await assert.rejects(send({}, ctx), (error: SocialSendError) => error.retry && /description box doesn't hold/.test(error.message));
  assert.equal(ctx.sending, 1);
  assert.equal(noted.pressedPublish, 0);
  // A default tag in the box from the start: taken out, and the video goes without tags.
  const defaults = studio({ publishes: true, takesTags: true });
  defaults.tags = ['defaults'];
  await send({});
  assert.equal(defaults.published, true);
  assert.deepEqual(defaults.tags, []);
  // With the post's own tags: the default goes, the post's stay.
  const mixed = studio({ publishes: true, takesTags: true });
  mixed.tags = ['defaults'];
  await send({ tags: ['launch'] });
  assert.deepEqual(mixed.tags, ['launch']);
  // A box that keeps its chips: stopped before Publish, saying where they come from.
  const kept = studio({ publishes: true, takesTags: true, keepsTags: true });
  kept.tags = ['defaults'];
  await assert.rejects(send({}), (error: SocialSendError) => !error.retry && /upload defaults/.test(error.message));
  assert.equal(kept.pressedPublish, 0);
  // A window that no longer says what its Details step holds once on Visibility: nothing is pressed on a guess.
  const forgot = studio({ publishes: true, takesTags: true, forgets: true });
  await assert.rejects(send({}), (error: SocialSendError) => error.retry && /didn't show what the video holds/.test(error.message));
  assert.equal(forgot.pressedPublish, 0);
});

// --- whose window it is -------------------------------------------------------------------

test('a window whose cookies name no one never posts: Threads asks its own page, X and Instagram post nothing', async () => {
  const typedOrPressed = () => page.calls.filter((call) => call.startsWith('act:'));
  // Threads, connected while its cookie named no one: its menu says who the window is signed in as.
  page.session = true;
  page.userId = '';
  page.script = { state: () => ({ handle: 'bee', signedIn: true, composer: true, inDialog: true }) };
  const threads = { handle: 'ant', remoteId: 'ant', details: { auth: 'browser' } } as unknown as SocialAccount;
  await assert.rejects(finish(postToThreads({ account: threads, secrets: { profile: PROFILE }, text: 'Launch day', media: [] }, context())), (error: SocialSendError) => error.signIn && /signed in to another account/.test(error.message));
  assert.deepEqual(typedOrPressed(), []);
  // X and Instagram, connected with their id cookie, which the window no longer has.
  for (const [post, network] of [[postToX, 'X'], [postToInstagram, 'Instagram']] as const) {
    page = new StandIn();
    page.session = true;
    page.userId = '';
    page.script = { state: () => ({ composer: true, inDialog: true, signedIn: true }) };
    const account = { handle: 'ant', remoteId: '1', details: { auth: 'browser', userId: '1' } } as unknown as SocialAccount;
    await assert.rejects(
      finish(post({ account, secrets: { profile: PROFILE }, text: 'Launch day', media: [picture] }, context())),
      (error: SocialSendError) => error.signIn && new RegExp(`${network} didn't say which account`).test(error.message)
    );
    assert.deepEqual(typedOrPressed(), [], network);
  }
});

test('LinkedIn, Pinterest and YouTube, whose cookies name no one: a window signed in as someone else posts nothing', async () => {
  const typedOrPressed = () => page.calls.filter((call) => call.startsWith('act:'));
  // LinkedIn: linkedin.com/in/me goes on to the member signed in.
  page.script = { go: (url) => (new URL(url).pathname === '/in/me/' ? 'https://www.linkedin.com/in/someone-else/' : url) };
  const linkedIn = { handle: 'pine-studio', remoteId: 'pine-studio', details: { auth: 'browser' } } as unknown as SocialAccount;
  await assert.rejects(finish(postToLinkedIn({ account: linkedIn, secrets: { profile: PROFILE }, text: 'Launch day', media: [] }, context())), (error: SocialSendError) => error.signIn && /signed in to another account/.test(error.message));
  assert.deepEqual(typedOrPressed(), []);
  assert.ok(!page.calls.some((call) => call.includes('shareActive')), "the share box never opened");
  // Pinterest: the profile link in its header.
  page = new StandIn();
  page.script = { state: () => ({ handle: 'someone' }) };
  const pinterest = { handle: 'pine', remoteId: 'pine', details: { auth: 'browser' } } as unknown as SocialAccount;
  await assert.rejects(
    finish(postToPinterest({ account: pinterest, secrets: { profile: PROFILE }, text: 'Launch day', media: [picture], settings: { boardId: 'Ideas', boardName: 'Ideas' } }, context())),
    (error: SocialSendError) => error.signIn
  );
  assert.deepEqual(typedOrPressed(), []);
  // YouTube: Studio opened at the channel goes on to another one.
  page = new StandIn();
  studio({ publishes: true, channel: 'UCsomeoneelse0000000000b' });
  await assert.rejects(
    finish(postToYouTube({ account: youtubeAccount, secrets: { profile: PROFILE }, text: 'Launch day', media: [video], settings: { title: 'Launch day', privacy: 'public', madeForKids: false, tags: [] } }, context())),
    (error: SocialSendError) => error.signIn
  );
  assert.deepEqual(typedOrPressed(), []);
});

test("a window still showing the page from before while the one asked for loads never says whose it is: LinkedIn's /in/me/, Threads' menu", async () => {
  const typedOrPressed = () => page.calls.filter((call) => call.startsWith('act:'));
  // LinkedIn: the window is on screen at the account's public profile, but signed in as someone else, so /in/me/
  // goes on to theirs. Until that page takes over, the window still shows the profile from before.
  page.open = true;
  page.visible = true;
  page.url = 'https://www.linkedin.com/in/pine-studio/';
  page.lag = 4;
  page.script = { go: (url) => (new URL(url).pathname === '/in/me/' ? 'https://www.linkedin.com/in/someone-else/' : url) };
  const linkedIn = { handle: 'pine-studio', remoteId: 'pine-studio', details: { auth: 'browser' } } as unknown as SocialAccount;
  await assert.rejects(finish(postToLinkedIn({ account: linkedIn, secrets: { profile: PROFILE }, text: 'Launch day', media: [] }, context())), (error: SocialSendError) => error.signIn && /signed in to another account/.test(error.message));
  assert.deepEqual(typedOrPressed(), []);
  // Threads: the page from before was loaded while the window was signed in as the account; it is now someone else's.
  page = new StandIn();
  page.open = true;
  page.visible = true;
  page.url = 'https://www.threads.com/@pine';
  page.lag = 4;
  page.script = { state: (url) => ({ handle: new URL(url).pathname === '/@pine' ? 'pine' : 'bee', signedIn: true, composer: true, inDialog: true }) };
  const threads = { handle: 'pine', remoteId: 'pine', details: { auth: 'browser' } } as unknown as SocialAccount;
  await assert.rejects(finish(postToThreads({ account: threads, secrets: { profile: PROFILE }, text: 'Launch day', media: [] }, context())), (error: SocialSendError) => error.signIn && /signed in to another account/.test(error.message));
  assert.deepEqual(typedOrPressed(), []);
});

test("a window whose page won't say when it began is never read after a navigation: the work stops before the post box opens", async () => {
  // On screen at the account's public profile, but signed in as someone else, and busy: nothing answers for 20
  // seconds, longer than the app waits. The page that answers after that could still be this one.
  page.open = true;
  page.visible = true;
  page.url = 'https://www.linkedin.com/in/pine-studio/';
  page.lag = 4;
  page.silentUntil = Date.now() + 20_000;
  page.script = { go: (url) => (new URL(url).pathname === '/in/me/' ? 'https://www.linkedin.com/in/someone-else/' : url) };
  const linkedIn = { handle: 'pine-studio', remoteId: 'pine-studio', details: { auth: 'browser' } } as unknown as SocialAccount;
  await assert.rejects(finish(postToLinkedIn({ account: linkedIn, secrets: { profile: PROFILE }, text: 'Launch day', media: [] }, context())), (error: SocialSendError) => error.retry && /^LinkedIn's page didn't answer/.test(error.message));
  assert.ok(!page.calls.some((call) => call.includes('shareActive')), 'the share box never opened');
  assert.deepEqual(page.calls.filter((call) => call.startsWith('act:')), []);
  // Busy for a few seconds only: the page it shows is known by then, and the one /in/me/ loads says whose window it is.
  page = new StandIn();
  page.open = true;
  page.visible = true;
  page.url = 'https://www.linkedin.com/in/pine-studio/';
  page.lag = 4;
  page.silentUntil = Date.now() + 3000;
  page.script = { go: (url) => (new URL(url).pathname === '/in/me/' ? 'https://www.linkedin.com/in/someone-else/' : url) };
  await assert.rejects(finish(postToLinkedIn({ account: linkedIn, secrets: { profile: PROFILE }, text: 'Launch day', media: [] }, context())), (error: SocialSendError) => error.signIn && /signed in to another account/.test(error.message));
  assert.ok(!page.calls.some((call) => call.includes('shareActive')), 'the share box never opened');
});

test('Check again reads the page loaded for it, never the one the window showed before at the same address', async () => {
  const sent = Date.now() - 10 * 60_000;
  const old = article({ id: 'DOLDpost', handle: 'pine', text: 'An older post', postedAt: sent - 86_400_000 });
  const post = article({ id: 'DNEWpost', handle: 'pine', text: 'Launch day is here', postedAt: sent + 5_000 });
  // On screen at the profile as it was before the send; the page loaded for Check again has the post.
  page.session = true;
  page.userId = 'pine-id';
  page.open = true;
  page.visible = true;
  page.url = 'https://www.threads.com/@pine';
  // The page from before stays on screen for twelve reads of the page, longer than a list read takes to settle on
  // it (the list reader reads the page on every look, for its spinner).
  page.lag = 12;
  page.script = { articles: (url, since) => (new URL(url).pathname === '/@pine' ? (since === 0 ? [old] : [post, old]) : []) };
  const threads = { handle: 'pine', remoteId: 'pine', details: { auth: 'browser', userId: 'pine-id' } } as unknown as SocialAccount;
  assert.deepEqual(await finish(findOnThreads(threads, { profile: PROFILE }, 'Launch day is here', sent, context())), { remoteId: 'DNEWpost', url: 'https://www.threads.com/@pine/post/DNEWpost' });
});

/** X: x.com/i/user/<id> goes on to that account's profile. */
function xWindow(accounts: Record<string, string>) {
  page.script = {
    go: (url) => {
      const id = /\/i\/user\/(\d+)$/.exec(new URL(url).pathname)?.[1];
      return id && accounts[id] ? `https://x.com/${accounts[id]}` : url;
    },
    profile: () => ({ found: true, name: 'Someone' }),
  };
}

test("Sign in again takes only the same account: someone else signed in is turned away, and the account's window is kept", async () => {
  page.session = true;
  page.userId = '2';
  xWindow({ '2': 'bee' });
  await assert.rejects(
    finish(connectXInWindow(context(), PROFILE, { remoteId: '1', handle: 'ant' })),
    (error: SocialSendError) => /The window for @ant is signed in as @bee/.test(error.message)
  );
  assert.deepEqual(page.forgotten, []);
  // The same account: connected again in its own window.
  page = new StandIn();
  page.session = true;
  page.userId = '1';
  xWindow({ '1': 'ant' });
  const again = await finish(connectXInWindow(context(), PROFILE, { remoteId: '1', handle: 'ant' }));
  assert.deepEqual([again.remoteId, again.handle, again.secrets.profile], ['1', 'ant', PROFILE]);
});

test('a sign-in is kept when its window closes right after it, before the app looked at the cookies again', async () => {
  page.session = false;
  page.userId = '2';
  xWindow({ '2': 'bee' });
  let looked = 0;
  const realInvoke = tauri.invoke.bind(tauri);
  tauri.invoke = async (name: string, args: Record<string, unknown> | Uint8Array = {}) => {
    const answer = await realInvoke(name, args);
    // The person signs in and closes the window between two looks at the cookies.
    if (name === 'abs_social_web_signed_in' && ++looked === 1) {
      page.session = true;
      page.open = false;
      emit({ type: 'closed', profile: (args as Record<string, unknown>).profile });
    }
    return answer;
  };
  try {
    const connected = await finish(connectXInWindow(context()));
    assert.equal(connected.handle, 'bee');
    assert.deepEqual(page.forgotten, []);
  } finally {
    tauri.invoke = realInvoke;
  }
});

// --- what New post and Check again say -------------------------------------------------------

function siteAccount(network: SocialAccount['network']): SocialAccount {
  return { id: `${network}-site`, workspaceId: 'w', network, remoteId: '1', handle: 'pine', name: 'Pine', details: { auth: 'browser' }, status: 'ok', connectedAt: 0 };
}

const media = new Map<string, MediaInfo>([['clip', { id: 'clip', name: 'clip.mp4', kind: 'video', type: 'video/mp4', size: 5_000_000, width: 1080, height: 1920, duration: 20_000 }]]);

function post(extra: Partial<SocialPost> = {}): SocialPost {
  return { id: 'p', workspaceId: 'w', state: 'scheduled', at: 2_000_000_000_000, timeZone: 'UTC', timing: 'set', kind: 'post', accountIds: [], caption: 'Hello', media: [], networks: {}, followUps: [], repeat: null, createdAt: 0, updatedAt: 0, ...extra };
}

test("TikTok's website: who can watch is said to be TikTok's own setting, Check again can look for it, and a cover picked here is said to be left out", () => {
  const issues = validatePost(post({ media: [{ mediaId: 'clip', coverAt: 1500 }] }), { accounts: [siteAccount('tiktok')], media, now: 1_900_000_000_000, desktop: true, publicMedia: true, scheduling: true });
  assert.ok(!issues.some((issue) => issue.code === 'tt-privacy'));
  assert.equal(issues.find((issue) => issue.code === 'tt-site-audience')?.level, 'info');
  assert.match(issues.find((issue) => issue.code === 'site-leaves-out')?.message ?? '', /the video's cover/);
  // With who can watch left as TikTok has it, the account's own profile still shows the video to Check again.
  assert.equal(checkAgainBlocker(post({ media: [{ mediaId: 'clip' }] }), 'tiktok', ['video'], false, true), null);
  assert.equal(checkAgainBlocker(post({ media: [{ mediaId: 'clip' }] }), 'tiktok', ['video'], false, false), 'TikTok only shows apps the videos everyone can see');
  // YouTube's website keeps the video's id: Check again asks about it, words or not.
  assert.equal(checkAgainBlocker(post({ caption: '' }), 'youtube', ['video'], true, true), null);
  for (const network of ['instagram', 'pinterest'] as const) {
    const left = validatePost(post({ media: [{ mediaId: 'clip', coverAt: 1500 }], networks: { pinterest: { settings: { boardId: 'Ideas', boardName: 'Ideas' } } } }), { accounts: [siteAccount(network)], media, now: 1_900_000_000_000, desktop: true, publicMedia: true, scheduling: true });
    assert.match(left.find((issue) => issue.code === 'site-leaves-out')?.message ?? '', /the video's cover/, network);
  }
});

test('a refusal of the pictures is said plainly whichever way the AI is reached, and other failures pass as they are', async () => {
  await assert.rejects(sayingPictureRefusals(Promise.reject(new Error('No endpoints found that support image input')), ['data:image/png;base64,AA']), /can't look at pictures/);
  await assert.rejects(sayingPictureRefusals(Promise.reject(new Error('No endpoints found that support image input')), []), /No endpoints/);
  await assert.rejects(sayingPictureRefusals(Promise.reject(new Error('Rate limit reached')), ['data:image/png;base64,AA']), /Rate limit/);
  assert.equal(await sayingPictureRefusals(Promise.resolve('fine'), ['data:image/png;base64,AA']), 'fine');
});

test("a model that can't look at pictures is told apart from other failures", () => {
  assert.equal(refusesPictures(new Error('No endpoints found that support image input')), true);
  assert.equal(refusesPictures(new Error('This model does not support images.')), true);
  assert.equal(refusesPictures(new Error('Invalid content type. image_url is only supported by certain models.')), true);
  assert.equal(refusesPictures(new Error('Image input is not supported for this model')), true);
  assert.equal(refusesPictures(new Error('The image is too large')), false);
  assert.equal(refusesPictures(new Error('Rate limit reached')), false);
});

// --- round 7: nothing between the last look and the click, only a site's own question answered, new toasts only ----

/**
 * TikTok's upload page, Post pressed: TikTok asks "Continue to post?" with Post now (`asking`), drawn out of view
 * until the page is scrolled when `away`; `scrollPutsBack` makes that scroll put the file's name back in the caption
 * box; `other` shows another dialog instead (one asking to remove the upload), which the reader never takes for it.
 */
function tiktokAsking(options: { away?: boolean; scrollPutsBack?: boolean; other?: boolean; postAway?: boolean } = {}) {
  page = new StandIn();
  page.session = true;
  page.userId = '5';
  const upload = { step: 'pick', caption: '', asking: false, other: false, nowInView: !options.away, postInView: !options.postAway, postedWith: null as string | null, confirmedWith: null as string | null, video: '', madeAt: 0, presses: [] as string[] };
  const older = article({ id: tiktokId(clock - 9 * 86_400_000), handle: 'pine', text: 'An older video', postedAt: clock - 9 * 86_400_000, url: `https://www.tiktok.com/@pine/video/${tiktokId(clock - 9 * 86_400_000)}` });
  page.script = {
    state: (url) =>
      new URL(url).pathname.startsWith('/tiktokstudio')
        ? { signedIn: true, composer: upload.step === 'details', step: upload.step, text: upload.caption, postButton: upload.step === 'details' ? 'enabled' : null, attached: upload.step === 'details' ? 1 : 0, uploading: false, asking: upload.asking, covered: upload.asking || upload.other }
        : { signedIn: true },
    articles: (url, since) => {
      const made = upload.video ? [article({ id: upload.video, handle: 'pine', text: 'Launch day', postedAt: upload.madeAt, url: `https://www.tiktok.com/@pine/video/${upload.video}` })] : [];
      return tiktokPages(() => [...made, older], upload.video ? { [upload.video]: 'Launch day' } : {})!(url, since);
    },
    has: (target) => (target === 'editor' || target === 'post' ? upload.step === 'details' : target === 'next' ? upload.asking : false),
    where: (target) => (target === 'next' && !upload.nowInView) || (target === 'post' && !upload.postInView) ? { inView: false, clear: false, y: 1400 } : undefined,
    wheel: () => {
      upload.postInView = true;
      if (!upload.asking) return;
      upload.nowInView = true;
      if (options.scrollPutsBack) upload.caption = '1-video';
    },
    press: (target) => {
      upload.presses.push(target);
      if (target === 'post') {
        upload.postedWith = upload.caption;
        if (options.other) upload.other = true;
        else upload.asking = true;
      }
      if (target === 'next' && upload.asking) {
        upload.confirmedWith = upload.caption;
        upload.asking = false;
        upload.step = 'none';
        upload.madeAt = Math.floor((Date.now() + 1000) / 1000) * 1000;
        upload.video = tiktokId(upload.madeAt);
      }
    },
    typed: (words) => {
      upload.caption += words;
    },
    key: (key) => {
      if (key === 'backspace') upload.caption = '';
    },
  };
  const act = page.act.bind(page);
  page.act = (action: WebAction) => {
    act(action);
    if (action.do === 'files') {
      upload.step = 'details';
      upload.caption = '1-video';
    }
  };
  return upload;
}

const tiktokAccount = { handle: 'pine', remoteId: '5', details: { auth: 'browser', userId: '5' } } as unknown as SocialAccount;

test("TikTok's \"Continue to post?\": Post now is clicked where the last look saw it, with the caption read with it; a scroll that puts the file's name back stops it", async () => {
  // The audit's case: Post now out of view, and the scroll to it puts the file's name back in the caption box.
  const restored = tiktokAsking({ away: true, scrollPutsBack: true });
  await assert.rejects(finish(postToTikTok({ account: tiktokAccount, secrets: { profile: PROFILE }, text: 'Launch day', media: [video] }, context())), (error: SocialSendError) => error.unsure === true);
  assert.equal(restored.postedWith, 'Launch day');
  assert.equal(restored.confirmedWith, null, 'Post now was never clicked with the caption put back');
  // Out of view, scrolled to with nothing changing: answered, and the video found.
  const kept = tiktokAsking({ away: true });
  const posted = await finish(postToTikTok({ account: tiktokAccount, secrets: { profile: PROFILE }, text: 'Launch day', media: [video] }, context()));
  assert.equal(kept.confirmedWith, 'Launch day');
  assert.equal(posted.remoteId, kept.video);
});

test("TikTok: another dialog after Post (one asking to remove the upload) is never answered, and the send says what it saw", async () => {
  const other = tiktokAsking({ other: true });
  await assert.rejects(
    finish(postToTikTok({ account: tiktokAccount, secrets: { profile: PROFILE }, text: 'Launch day', media: [video] }, context())),
    (error: SocialSendError) => error.unsure === true && /showed something after Post that the app doesn't answer/.test(error.message)
  );
  assert.equal(other.postedWith, 'Launch day');
  assert.deepEqual(other.presses.slice(other.presses.indexOf('post') + 1), [], 'nothing pressed after Post');
  assert.equal(other.confirmedWith, null);
});

test("TikTok: a Post button below the fold is scrolled into view before the last look, so nothing moves between that look and the click", async () => {
  const below = tiktokAsking({ postAway: true });
  // TikTok asks nothing this time.
  const press = page.script.press!;
  page.script.press = (target, key) => {
    press(target, key);
    if (target === 'post') {
      below.asking = false;
      below.step = 'none';
      below.madeAt = Math.floor((Date.now() + 1000) / 1000) * 1000;
      below.video = tiktokId(below.madeAt);
    }
  };
  const posted = await finish(postToTikTok({ account: tiktokAccount, secrets: { profile: PROFILE }, text: 'Launch day', media: [video] }, context()));
  assert.equal(below.postedWith, 'Launch day');
  assert.equal(posted.remoteId, below.video);
  assert.ok(page.calls.includes('act:wheel'), 'Post was scrolled into view');
});

test("YouTube: Publish is clicked where the last look saw it: a scroll to it that makes Studio put its description back stops the video", async () => {
  const send = (ctx = context()) => finish(postToYouTube({ account: youtubeAccount, secrets: { profile: PROFILE }, text: '', media: [video], settings: { title: 'Launch day', privacy: 'public', madeForKids: false, tags: [] } }, ctx));
  // The audit's case: Publish out of view on Visibility, and scrolling to it brings the upload defaults' description back.
  const restored = studio({ publishes: true });
  let away = true;
  page.script.where = (target) => (target === 'post' && away ? { inView: false, clear: false, y: 1300 } : undefined);
  page.script.wheel = () => {
    if (restored.step !== 'visibility') return;
    away = false;
    restored.description = 'Links to everything we make';
  };
  await assert.rejects(send(), (error: SocialSendError) => error.retry && !error.unsure && /description box doesn't hold/.test(error.message));
  assert.equal(restored.pressedPublish, 0);
  // Out of view, scrolled to with nothing put back: published.
  const kept = studio({ publishes: true });
  away = true;
  page.script.where = (target) => (target === 'post' && away ? { inView: false, clear: false, y: 1300 } : undefined);
  page.script.wheel = () => {
    if (kept.step === 'visibility') away = false;
  };
  assert.equal((await send()).remoteId, VIDEO);
  assert.equal(kept.pressedPublish, 1);
});

test("YouTube: \"made for kids\" is part of the last look: Studio changing it while the press is noted stops the video", async () => {
  const send = (ctx: ConnectorContext, madeForKids: boolean) => finish(postToYouTube({ account: youtubeAccount, secrets: { profile: PROFILE }, text: 'Launch day', media: [video], settings: { title: 'Launch day', privacy: 'public', madeForKids, tags: [] } }, ctx));
  // The audit's case: the audience changed during the press-time note.
  const noted = studio({ publishes: true });
  const ctx = changingWhileNoted(() => (noted.kids = 'yes'));
  await assert.rejects(send(ctx, false), (error: SocialSendError) => error.retry && /made for kids/.test(error.message));
  assert.equal(ctx.sending, 1);
  assert.equal(noted.pressedPublish, 0);
  // Back the other way, for a video made for kids.
  const other = studio({ publishes: true });
  const back = changingWhileNoted(() => (other.kids = 'no'));
  await assert.rejects(send(back, true), (error: SocialSendError) => error.retry && /made for kids/.test(error.message));
  assert.equal(other.pressedPublish, 0);
});

test("YouTube: a window saying a video was published already, up before Publish is pressed, stops it: what follows the click must be this video's", async () => {
  const early = studio({ publishes: true });
  // Studio's "Video published" window shows while the press is noted.
  const ctx = changingWhileNoted(() => (early.published = true));
  await assert.rejects(
    finish(postToYouTube({ account: youtubeAccount, secrets: { profile: PROFILE }, text: 'Launch day', media: [video], settings: { title: 'Launch day', privacy: 'public', madeForKids: false, tags: [] } }, ctx)),
    (error: SocialSendError) => error.retry && !error.unsure && /isn't on Visibility/.test(error.message)
  );
  assert.equal(ctx.sending, 1);
  assert.equal(early.pressedPublish, 0);
});

test("YouTube: Next is pressed once a step, so a press Studio is still taking never lands on Publish, which Visibility draws in its place", async () => {
  // Studio takes five seconds to move on after Next. A second click that comes meanwhile comes while it moves on: it
  // lands on whatever the next step draws there (Publish, on Visibility).
  const slow = studio({ publishes: true });
  let pending = 0;
  const advance = () => {
    pending = 0;
    slow.step = ({ details: 'elements', elements: 'checks', checks: 'visibility' } as Record<string, string>)[slow.step] ?? slow.step;
  };
  const state = page.script.state!;
  page.script.state = (url) => {
    if (pending && Date.now() - pending >= 5000) advance();
    return state(url);
  };
  let nexts = 0;
  const press = page.script.press!;
  page.script.press = (target, key) => {
    if (target !== 'next') return press(target, key);
    nexts += 1;
    if (pending) advance();
    // The click lands on Publish when Visibility is up by then.
    if (slow.step === 'visibility') return press('post', key);
    if (!pending) pending = Date.now();
  };
  const sent = await finish(postToYouTube({ account: youtubeAccount, secrets: { profile: PROFILE }, text: 'Launch day', media: [video], settings: { title: 'Launch day', privacy: 'public', madeForKids: false, tags: [] } }, context()));
  assert.equal(sent.remoteId, VIDEO);
  assert.equal(nexts, 3, 'Next once for each of the three steps');
  assert.equal(slow.pressedPublish, 1, 'Publish only by the last look, once');
});

/**
 * Instagram's post window, its crop and edit steps each a 'media' step with its own heading (stepKey), then the
 * caption step with Share where Next was. Instagram takes three seconds to move on after Next; a second click that
 * comes meanwhile comes while it moves on, and lands on what the next step draws there (Share, on the caption step).
 */
function instagramSteps() {
  page = new StandIn();
  page.session = true;
  page.userId = '9';
  const steps = ['Crop', 'Edit', 'Create new post'];
  // `files`: how many the window shows once they are in.
  const window = { at: -1, caption: '', pending: 0, shares: [] as string[], nexts: 0, code: '', files: 0 };
  const advance = () => {
    window.pending = 0;
    window.at = Math.min(window.at + 1, 2);
  };
  const old = article({ id: shortcode(clock - 7 * 86_400_000), handle: 'pine', text: 'Old', postedAt: clock - 7 * 86_400_000 });
  page.script = {
    go: (url) => url,
    state: (url) => {
      if (window.pending && Date.now() - window.pending >= 3000) advance();
      const step = window.at < 0 ? (window.at === -2 ? 'none' : 'pick') : window.at < 2 ? 'media' : 'caption';
      return { signedIn: true, composer: step === 'caption', inDialog: window.at > -2, step, stepKey: window.at >= 0 ? steps[window.at] : '', text: window.caption, nextButton: step === 'media' || step === 'caption' ? 'enabled' : null, attached: window.at >= 0 ? window.files : 0, url };
    },
    articles: instagramPages(() => [...(window.code ? [article({ id: window.code, handle: 'pine', postedAt: clock })] : []), old], {}),
    has: (target) => (target === 'start' ? window.at === -1 : target === 'next' || target === 'post' ? window.at >= 0 : target === 'editor' ? window.at === 2 : false),
    press: (target) => {
      if (target === 'next') {
        window.nexts += 1;
        if (window.pending) advance();
        // On the caption step the spot is Share's.
        if (window.at === 2) window.shares.push(window.caption);
        else if (!window.pending) window.pending = Date.now();
      }
      if (target === 'post' && window.at === 2) window.shares.push(window.caption);
    },
    typed: (words) => {
      window.caption += words;
    },
    key: (key) => {
      if (key === 'backspace') window.caption = '';
    },
  };
  const act = page.act.bind(page);
  page.act = (action: WebAction) => {
    act(action);
    if (action.do === 'files') {
      window.at = 0;
      window.files = action.paths.length;
    }
  };
  return window;
}

test("Instagram: Next is pressed once a step (by its heading), so a press Instagram is still taking never lands on Share before the caption is in", async () => {
  const window = instagramSteps();
  const instagram = { handle: 'pine', remoteId: '9', details: { auth: 'browser', userId: '9' } } as unknown as SocialAccount;
  await finish(postToInstagram({ account: instagram, secrets: { profile: PROFILE }, text: 'Launch day', media: [picture] }, context())).catch(() => undefined);
  assert.equal(window.nexts, 2, 'Next once on the crop step and once on the edit step');
  assert.deepEqual(window.shares, ['Launch day'], 'Share once, with the caption in, by the last look');
});

/** A toast for a post made two minutes before Post was pressed, shown while the press is noted: before the click. */
function earlierToast(status: string, href: string): PageState['toast'] {
  return { text: 'Posted. View', status, href };
}

test("Threads, LinkedIn and Pinterest: a toast already up before the click (an earlier post's) is never taken for the new post's, nor one for a post from before the press", async () => {
  const twoMinutesAgo = Date.now() - 2 * 60_000;
  const threads = { handle: 'pine', remoteId: '5', details: { auth: 'browser', userId: '5' } } as unknown as SocialAccount;
  const linkedIn = { handle: 'pine', remoteId: 'pine', details: { auth: 'browser' } } as unknown as SocialAccount;
  // An earlier post's toast shows while the press is noted, and the click makes nothing: the window keeps the words
  // with Post on. For a post made two minutes before the press, and for one made five seconds before, which only the
  // look before the click can tell from the new one. A window that only keeps the words says nothing (round 8): the
  // post is unsure, never taken for the earlier one. The site's own words after the click (`said`) make it "didn't
  // post it" only once the profile shows the post isn't there (round 9); a profile that shows nothing can't say, so
  // it is unsure too, with the site's words.
  for (const ago of [2 * 60_000, 5_000]) {
    for (const said of ['', 'Something went wrong. Try again.']) {
      const at = Date.now() - ago;
      // Threads' "Posted. View".
      page = new StandIn();
      page.userId = '5';
      const threadsBox = composerPage();
      let threadsToast: PageState['toast'] = null;
      const threadsState = page.script.state!;
      page.script.state = (url) => ({ ...threadsState(url), toast: threadsToast, alerts: threadsBox.pressedWith && said ? [said] : [] });
      const code = shortcode(at);
      const onThreads = changingWhileNoted(() => (threadsToast = earlierToast(code, `/@pine/post/${code}`)));
      const threadsOutcome = await finish(postToThreads({ account: threads, secrets: { profile: PROFILE }, text: 'Launch day', media: [] }, onThreads)).catch((error: SocialSendError) => error);
      assert.ok(
        threadsOutcome instanceof SocialSendError && threadsOutcome.unsure === true && (!said || threadsOutcome.message.includes(said)),
        `Threads, a post from ${ago / 1000} s before, ${said ? 'refused' : 'silent'}: never posted as it`
      );
      assert.equal(threadsBox.pressedWith, 'Launch day');
      // LinkedIn's "Post successful. View post".
      page = new StandIn();
      const linkedInBox = composerPage((url) => (new URL(url).pathname === '/in/me/' ? 'https://www.linkedin.com/in/pine/' : url));
      let linkedInToast: PageState['toast'] = null;
      const linkedInState = page.script.state!;
      page.script.state = (url) => ({ ...linkedInState(url), toast: linkedInToast, alerts: linkedInBox.pressedWith && said ? [said] : [] });
      const made = (BigInt(at) << BigInt(22)).toString();
      const onLinkedIn = changingWhileNoted(() => (linkedInToast = earlierToast(made, `/feed/update/urn:li:activity:${made}/`)));
      const linkedInOutcome = await finish(postToLinkedIn({ account: linkedIn, secrets: { profile: PROFILE }, text: 'Launch day', media: [] }, onLinkedIn)).catch((error: SocialSendError) => error);
      assert.ok(
        linkedInOutcome instanceof SocialSendError && linkedInOutcome.unsure === true && (!said || linkedInOutcome.message.includes(said)),
        `LinkedIn, a post from ${ago / 1000} s before, ${said ? 'refused' : 'silent'}: never posted as it`
      );
      assert.equal(linkedInBox.pressedWith, 'Launch day');
    }
  }
  const activity = (BigInt(twoMinutesAgo) << BigInt(22)).toString();
  // A toast that shows only after the click, for a post made before the press: not the new one either.
  page = new StandIn();
  const lateBox = composerPage((url) => (new URL(url).pathname === '/in/me/' ? 'https://www.linkedin.com/in/pine/' : url));
  let lateToast: PageState['toast'] = null;
  const lateState = page.script.state!;
  page.script.state = (url) => ({ ...lateState(url), toast: lateToast });
  const lateWindow = page.script.press!;
  page.script.press = (target, key) => {
    lateWindow(target, key);
    if (target === 'post') lateToast = earlierToast(activity, `/feed/update/urn:li:activity:${activity}/`);
  };
  const lateOutcome = await finish(postToLinkedIn({ account: linkedIn, secrets: { profile: PROFILE }, text: 'Launch day', media: [] }, context())).catch((error: SocialSendError) => error);
  assert.ok(lateOutcome instanceof SocialSendError);
  assert.equal(lateBox.pressedWith, 'Launch day');
  // Pinterest: a Pin's id carries no time, so only a toast no read before the click showed counts.
  const pinterest = { handle: 'pine', remoteId: 'pine', details: { auth: 'browser' } } as unknown as SocialAccount;
  page = new StandIn();
  page.session = true;
  const boxes: Record<string, string> = { title: '', description: '', link: '', board: '' };
  let focus = '';
  let attached = 0;
  let pinToast: PageState['toast'] = null;
  let published = 0;
  page.script = {
    state: (url) => {
      const tool = new URL(url).pathname.startsWith('/pin-creation-tool');
      return { handle: 'pine', signedIn: true, composer: tool, text: tool ? boxes.description : '', postButton: tool && attached ? 'enabled' : null, attached, uploading: false, toast: pinToast, settings: { title: boxes.title, link: boxes.link, board: boxes.board } };
    },
    articles: (url) => (new URL(url).pathname === '/pine/_created/' ? [article({ id: '100001', text: 'Coffee is ready', url: 'https://www.pinterest.com/pin/100001/' })] : []),
    has: (target, key) => ['title', 'description', 'editor', 'link', 'board', 'post'].includes(target) || (target === 'option' && key === 'Ideas'),
    press: (target, key) => {
      if (target === 'title' || target === 'link') focus = target;
      if (target === 'description' || target === 'editor') focus = 'description';
      if (target === 'option') boxes.board = key;
      // Publish makes nothing.
      if (target === 'post') published += 1;
    },
    typed: (words) => {
      if (focus) boxes[focus] += words;
    },
    key: (key) => {
      if (key === 'backspace' && focus) boxes[focus] = '';
    },
  };
  const act = page.act.bind(page);
  page.act = (action: WebAction) => {
    act(action);
    if (action.do === 'files') attached = 1;
  };
  const onPinterest = changingWhileNoted(() => (pinToast = { text: 'Your Pin has been published. See it', status: '100001', href: '/pin/100001/' }));
  await assert.rejects(
    finish(postToPinterest({ account: pinterest, secrets: { profile: PROFILE }, text: 'Launch day is here', media: [picture], settings: { boardId: 'Ideas', boardName: 'Ideas' } }, onPinterest)),
    (error: SocialSendError) => error.unsure === true
  );
  assert.equal(published, 1);
});

test("LinkedIn: a post without pictures never goes out with a picture an earlier draft left in the post window", async () => {
  const linkedIn = { handle: 'pine', remoteId: 'pine', details: { auth: 'browser' } } as unknown as SocialAccount;
  const box = composerPage((url) => (new URL(url).pathname === '/in/me/' ? 'https://www.linkedin.com/in/pine/' : url));
  const state = page.script.state!;
  page.script.state = (url) => ({ ...state(url), attached: 1 });
  await assert.rejects(finish(postToLinkedIn({ account: linkedIn, secrets: { profile: PROFILE }, text: 'Launch day', media: [] }, context())), (error: SocialSendError) => error.retry && !error.unsure && /picture or video the post doesn't have/.test(error.message));
  assert.equal(box.pressedWith, null);
});

test("LinkedIn, a follow-up comment: a comment box that goes after the click says nothing, and a window that closes after it leaves the comment unsure, never tried again", async () => {
  const linkedIn = { handle: 'pine', remoteId: 'pine', details: { auth: 'browser' } } as unknown as SocialAccount;
  const parent = { remoteId: 'urn:li:activity:7402986562019213313', url: 'https://www.linkedin.com/feed/update/urn:li:activity:7402986562019213313/' };
  const commentPage = (after: 'gone' | 'closed') => {
    const box = { text: '', there: true, pressedWith: null as string | null };
    page = new StandIn();
    page.session = true;
    page.script = {
      go: (url) => (new URL(url).pathname === '/in/me/' ? 'https://www.linkedin.com/in/pine/' : url),
      state: () => ({ signedIn: true, handle: 'pine', composer: box.there, text: box.there ? box.text : '', postButton: box.there && box.text ? 'enabled' : null }),
      has: (target) => (target === 'comment-editor' || target === 'comment-post') && box.there,
      press: (target) => {
        if (target !== 'comment-post') return;
        box.pressedWith = box.text;
        if (after === 'gone') box.there = false;
        else {
          page.open = false;
          emit({ type: 'closed', profile: PROFILE });
        }
      },
      typed: (words) => {
        box.text += words;
      },
      key: (key) => {
        if (key === 'backspace') box.text = '';
      },
    };
    return box;
  };
  const gone = commentPage('gone');
  await assert.rejects(finish(commentOnLinkedIn({ account: linkedIn, secrets: { profile: PROFILE }, text: 'More details here', media: [] }, parent, context())), (error: SocialSendError) => error.unsure === true);
  assert.equal(gone.pressedWith, 'More details here');
  const closed = commentPage('closed');
  await assert.rejects(finish(commentOnLinkedIn({ account: linkedIn, secrets: { profile: PROFILE }, text: 'More details here', media: [] }, parent, context())), (error: SocialSendError) => error.unsure === true && !error.retry);
  assert.equal(closed.pressedWith, 'More details here');
});

test("a list whose page never says whether it is loading, or which can't be read, never settles: Check again can't tell, found or not", async () => {
  const threads = { handle: 'pine', remoteId: '5', details: { auth: 'browser', userId: '5' } } as unknown as SocialAccount;
  const sent = Date.now() - 30 * 60_000;
  const posted = article({ id: shortcode(sent + 60_000), handle: 'pine', text: 'Launch day is here', postedAt: sent + 60_000 });
  const older = article({ id: shortcode(sent - 3 * 86_400_000), handle: 'pine', text: 'An older post', postedAt: sent - 3 * 86_400_000 });
  page.session = true;
  page.userId = '5';
  // The audit's case: every read of the page says nothing about loading more.
  page.script = { state: () => ({ handle: 'pine', loadingMore: undefined }), articles: () => [posted, older] };
  assert.equal(await finish(findOnThreads(threads, { profile: PROFILE }, 'Launch day is here', sent, context())), 'unknown');
  assert.equal(await finish(findOnThreads(threads, { profile: PROFILE }, 'Never posted', sent, context())), 'unknown');
  // The list itself answering nothing after its first read (the page busy, or between two documents).
  let reads = 0;
  page.script = { state: () => ({ handle: 'pine' }), articles: () => (reads++ === 0 ? [posted, older] : null) };
  assert.equal(await finish(findOnThreads(threads, { profile: PROFILE }, 'Launch day is here', sent, context())), 'unknown');
  // Each said as it should be: found.
  page.script = { state: () => ({ handle: 'pine' }), articles: () => [posted, older] };
  assert.deepEqual(await finish(findOnThreads(threads, { profile: PROFILE }, 'Launch day is here', sent, context())), { remoteId: posted.id, url: `https://www.threads.com/@pine/post/${posted.id}` });
});

test("LinkedIn and Threads: a toast for a new post while the post window stays open with the words in it is never taken as posted", async () => {
  const linkedIn = { handle: 'pine', remoteId: 'pine', details: { auth: 'browser' } } as unknown as SocialAccount;
  const threads = { handle: 'pine', remoteId: '5', details: { auth: 'browser', userId: '5' } } as unknown as SocialAccount;
  const run = async (network: 'linkedin' | 'threads') => {
    page = new StandIn();
    if (network === 'threads') page.userId = '5';
    const box = composerPage(network === 'linkedin' ? (url) => (new URL(url).pathname === '/in/me/' ? 'https://www.linkedin.com/in/pine/' : url) : undefined);
    let toast: PageState['toast'] = null;
    const state = page.script.state!;
    page.script.state = (url) => ({ ...state(url), toast });
    const press = page.script.press!;
    page.script.press = (target, key) => {
      press(target, key);
      if (target !== 'post') return;
      // A link to a post made just now, and the window open with the words all the while.
      const now = Date.now();
      toast = network === 'linkedin' ? { text: 'Post successful. View post', status: (BigInt(now) << BigInt(22)).toString(), href: `/feed/update/urn:li:activity:${(BigInt(now) << BigInt(22)).toString()}/` } : { text: 'Posted. View', status: shortcode(now), href: `/@pine/post/${shortcode(now)}` };
    };
    const outcome = await finish(network === 'linkedin' ? postToLinkedIn({ account: linkedIn, secrets: { profile: PROFILE }, text: 'Launch day', media: [] }, context()) : postToThreads({ account: threads, secrets: { profile: PROFILE }, text: 'Launch day', media: [] }, context())).catch((error: SocialSendError) => error);
    return { outcome, pressedWith: box.pressedWith };
  };
  for (const network of ['linkedin', 'threads'] as const) {
    const { outcome, pressedWith } = await run(network);
    assert.equal(pressedWith, 'Launch day', network);
    assert.ok(outcome instanceof SocialSendError && outcome.unsure, `${network}: unsure, never posted`);
  }
});

test("LinkedIn's media editor: Next is pressed once, so a press LinkedIn is still taking never lands on Post, which the post window draws in its place", async () => {
  const linkedIn = { handle: 'pine', remoteId: 'pine', details: { auth: 'browser' } } as unknown as SocialAccount;
  page = new StandIn();
  page.session = true;
  // The share box from the start; the picture goes to the media editor, whose Next takes it back to the post window
  // three seconds later. A second click that comes meanwhile comes while it moves on, and lands on Post.
  const share = { text: '', step: 'compose', attached: 0, pending: 0, posts: [] as string[], nexts: 0 };
  const advance = () => {
    share.pending = 0;
    share.step = 'compose';
    share.attached = 1;
  };
  page.script = {
    go: (url) => (new URL(url).pathname === '/in/me/' ? 'https://www.linkedin.com/in/pine/' : url),
    state: () => {
      if (share.pending && Date.now() - share.pending >= 3000) advance();
      return { signedIn: true, handle: 'pine', composer: share.step === 'compose', inDialog: true, text: share.text, postButton: share.step === 'compose' ? 'enabled' : null, step: share.step, nextButton: share.step === 'media' ? 'enabled' : null, attached: share.attached, uploading: false };
    },
    has: (target) => target === 'editor' || target === 'post' || target === 'start' || target === 'media' || target === 'next',
    press: (target) => {
      if (target === 'next') {
        share.nexts += 1;
        if (share.pending) advance();
        // Post is drawn where Next was.
        if (share.step === 'compose') share.posts.push(share.text);
        else if (!share.pending) share.pending = Date.now();
      }
      if (target === 'post' && share.step === 'compose') share.posts.push(share.text);
    },
    typed: (words) => {
      share.text += words;
    },
    key: (key) => {
      if (key === 'backspace') share.text = '';
    },
  };
  const act = page.act.bind(page);
  page.act = (action: WebAction) => {
    act(action);
    if (action.do === 'files') share.step = 'media';
  };
  await finish(postToLinkedIn({ account: linkedIn, secrets: { profile: PROFILE }, text: 'Launch day', media: [picture] }, context())).catch(() => undefined);
  assert.equal(share.nexts, 1, 'Next once');
  assert.deepEqual(share.posts, ['Launch day'], 'Post once, by the last look');
});

test("TikTok: a question that closes on its own between two looks is left alone, and the video is found as posted", async () => {
  const upload = tiktokAsking();
  // TikTok goes ahead by itself: at the look after the one that saw its question, the question is gone and the video made.
  let looks = 0;
  const state = page.script.state!;
  page.script.state = (url) => {
    if (upload.asking && ++looks > 1) {
      upload.asking = false;
      upload.step = 'none';
      upload.madeAt = Math.floor((Date.now() + 1000) / 1000) * 1000;
      upload.video = tiktokId(upload.madeAt);
    }
    return state(url);
  };
  const posted = await finish(postToTikTok({ account: tiktokAccount, secrets: { profile: PROFILE }, text: 'Launch day', media: [video] }, context()));
  assert.equal(posted.remoteId, upload.video);
  assert.equal(upload.confirmedWith, null, 'nothing pressed on a question that went');
});

// --- round 8: nothing pressed but what the flow knows, exactly the post's files, silence is no refusal --------------

const instagramAccount = { handle: 'pine', remoteId: '9', details: { auth: 'browser', userId: '9' } } as unknown as SocialAccount;

/**
 * Instagram's post window, Next taking it from the crop step to the caption,
 * where Share is. `shows`: how many files the window shows for those put in;
 * `blocked`: whether something of Instagram's the flow doesn't know shows in
 * front of the window (PageState.blocked); `draft`: how many pictures it shows
 * while it still asks for the files (round 9).
 */
function instagramWindow(options: { shows?: (files: number) => number; blocked?: () => boolean; draft?: number } = {}) {
  page = new StandIn();
  page.session = true;
  page.userId = '9';
  const window = { step: 'none', files: 0, caption: '', nexts: 0, shares: [] as string[] };
  page.script = {
    go: (url) => url,
    state: (url) => ({
      signedIn: true,
      composer: window.step === 'caption',
      inDialog: window.step !== 'none',
      step: window.step,
      stepKey: window.step === 'media' ? 'Crop' : window.step === 'caption' ? 'Create new post' : '',
      text: window.caption,
      nextButton: window.step === 'media' || window.step === 'caption' ? 'enabled' : null,
      attached: window.step === 'media' || window.step === 'caption' ? (options.shows ?? ((files: number) => files))(window.files) : window.step === 'pick' ? (options.draft ?? 0) : 0,
      blocked: options.blocked?.() ?? false,
      url,
    }),
    has: (target) => (target === 'start' ? window.step === 'none' : target === 'next' ? window.step === 'media' : target === 'post' || target === 'editor' ? window.step === 'caption' : false),
    press: (target) => {
      if (target === 'start') window.step = 'pick';
      else if (target === 'next' && window.step === 'media') {
        window.nexts += 1;
        window.step = 'caption';
      } else if (target === 'post' && window.step === 'caption') {
        // Shared: the window closes.
        window.shares.push(window.caption);
        window.step = 'none';
      }
    },
    typed: (words) => {
      window.caption += words;
    },
    key: (key) => {
      if (key === 'backspace') window.caption = '';
    },
  };
  const act = page.act.bind(page);
  page.act = (action: WebAction) => {
    act(action);
    if (action.do === 'files') {
      window.step = 'media';
      window.files = action.paths.length;
    }
  };
  return window;
}

test("Instagram: a dialog in front of the post window that isn't Instagram's own notice is never answered, and nothing under it is pressed: the post stops, to be tried again (round 8)", async () => {
  // The audit's case: a dialog with one button that does something (Remove video), in front for as long as it stays.
  const window = instagramWindow({ blocked: () => true });
  await assert.rejects(
    finish(postToInstagram({ account: instagramAccount, secrets: { profile: PROFILE }, text: 'Launch day', media: [video] }, context())),
    (error: SocialSendError) => error.retry === true && !error.unsure && /shows in front of its post window/.test(error.message)
  );
  assert.equal(window.nexts, 0, 'nothing pressed under it');
  assert.deepEqual(window.shares, []);
  // Shown only once the caption is in, by Share: Share isn't pressed under it either.
  let late: { caption: string } | null = null;
  const typed = instagramWindow({ blocked: () => !!late?.caption });
  late = typed;
  await assert.rejects(
    finish(postToInstagram({ account: instagramAccount, secrets: { profile: PROFILE }, text: 'Launch day', media: [video] }, context())),
    (error: SocialSendError) => error.retry === true && !error.unsure
  );
  assert.equal(typed.nexts, 1);
  assert.deepEqual(typed.shares, [], 'Share never pressed under it');
  // In front for a moment only (on its way out): the post goes on once it has gone.
  let until = 0;
  const brief = instagramWindow({ blocked: () => (until ||= Date.now() + 2000) > Date.now() });
  await finish(postToInstagram({ account: instagramAccount, secrets: { profile: PROFILE }, text: 'Launch day', media: [video] }, context())).catch(() => undefined);
  assert.equal(brief.nexts, 1);
  assert.deepEqual(brief.shares, ['Launch day']);
});

test("Instagram: Share goes only with exactly the post's pictures in the window: one dropped, none, or one more stops it (round 8)", async () => {
  // The audit's case, two pictures asked for and none in the window, and the others like it.
  for (const [label, shows] of [
    ['none', () => 0],
    ['one dropped', (files: number) => files - 1],
    ['one more than the post has', (files: number) => files + 1],
  ] as const) {
    const window = instagramWindow({ shows });
    await assert.rejects(
      finish(postToInstagram({ account: instagramAccount, secrets: { profile: PROFILE }, text: 'Launch day', media: [picture, picture] }, context())),
      (error: SocialSendError) => error.retry === true && !error.unsure,
      label
    );
    assert.deepEqual(window.shares, [], `${label}: Share never pressed`);
  }
  // Exactly the post's two: Share.
  const window = instagramWindow();
  await finish(postToInstagram({ account: instagramAccount, secrets: { profile: PROFILE }, text: 'Launch day', media: [picture, picture] }, context())).catch(() => undefined);
  assert.deepEqual(window.shares, ['Launch day']);
});

test("Facebook: a post window that keeps the words says nothing, with or without Facebook's words after the click: the profile can show a post is there, never that it isn't, so the post is unsure (rounds 8 and 9)", async () => {
  for (const said of ['', 'This post goes against our Community Standards']) {
    facebookPage([{ place: '1', text: 'Coffee is ready', permalink: 'pfbidCOFFEE' }]);
    let pressed = 0;
    const state = page.script.state!;
    const press = page.script.press!;
    // Post makes nothing: the window stays, with the words and Post on.
    page.script.press = (target, key) => {
      if (target === 'post') pressed += 1;
      else press(target, key);
    };
    page.script.state = (url) => ({ ...state(url), alerts: pressed && said ? [said] : [] });
    const outcome = await finish(postToFacebook({ account: facebookAccount, secrets: { profile: PROFILE }, text: 'Launch day is here', media: [] }, context())).catch((error: SocialSendError) => error);
    assert.equal(pressed, 1);
    // Round 9: Facebook's words are its answer only once the profile shows the post isn't there, which Facebook's
    // hidden dates never let it show; round 8 had them say "didn't post it" on their own.
    if (said) assert.ok(outcome instanceof SocialSendError && outcome.unsure === true && outcome.message.includes(said) && !!outcome.ref, 'refused');
    else assert.ok(outcome instanceof SocialSendError && outcome.unsure === true && /stayed open without saying why/.test(outcome.message), 'silent');
  }
});

test("LinkedIn, Threads and Facebook: an alert already up before the click is never the site's answer to the post: a window kept as it was under it is unsure (round 8)", async () => {
  const before = 'Your draft was saved';
  // Threads.
  page = new StandIn();
  page.userId = '5';
  const threadsBox = composerPage();
  const threadsState = page.script.state!;
  page.script.state = (url) => ({ ...threadsState(url), alerts: [before] });
  const threads = { handle: 'pine', remoteId: '5', details: { auth: 'browser', userId: '5' } } as unknown as SocialAccount;
  const threadsOutcome = await finish(postToThreads({ account: threads, secrets: { profile: PROFILE }, text: 'Launch day', media: [] }, context())).catch((error: SocialSendError) => error);
  assert.ok(threadsOutcome instanceof SocialSendError && threadsOutcome.unsure === true, 'Threads');
  assert.equal(threadsBox.pressedWith, 'Launch day');
  // LinkedIn.
  page = new StandIn();
  const linkedInBox = composerPage((url) => (new URL(url).pathname === '/in/me/' ? 'https://www.linkedin.com/in/pine/' : url));
  const linkedInState = page.script.state!;
  page.script.state = (url) => ({ ...linkedInState(url), alerts: [before] });
  const linkedIn = { handle: 'pine', remoteId: 'pine', details: { auth: 'browser' } } as unknown as SocialAccount;
  const linkedInOutcome = await finish(postToLinkedIn({ account: linkedIn, secrets: { profile: PROFILE }, text: 'Launch day', media: [] }, context())).catch((error: SocialSendError) => error);
  assert.ok(linkedInOutcome instanceof SocialSendError && linkedInOutcome.unsure === true, 'LinkedIn');
  assert.equal(linkedInBox.pressedWith, 'Launch day');
  // Facebook.
  page = new StandIn();
  facebookPage([{ place: '1', text: 'Coffee is ready', permalink: 'pfbidCOFFEE' }]);
  let pressed = 0;
  const facebookState = page.script.state!;
  const press = page.script.press!;
  page.script.press = (target, key) => {
    if (target === 'post') pressed += 1;
    else press(target, key);
  };
  page.script.state = (url) => ({ ...facebookState(url), alerts: [before] });
  const facebookOutcome = await finish(postToFacebook({ account: facebookAccount, secrets: { profile: PROFILE }, text: 'Launch day is here', media: [] }, context())).catch((error: SocialSendError) => error);
  assert.ok(facebookOutcome instanceof SocialSendError && facebookOutcome.unsure === true, 'Facebook');
  assert.equal(pressed, 1);
});

test("TikTok: \"Continue to post?\" is answered once, and a question still showing after Post now is left as it is, never pressed again (round 8)", async () => {
  page = new StandIn();
  page.session = true;
  page.userId = '5';
  let step = 'pick';
  let caption = '';
  let asking = false;
  let answers = 0;
  page.script = {
    state: (url) =>
      new URL(url).pathname.startsWith('/tiktokstudio')
        ? { signedIn: true, composer: step === 'details', step, text: caption, postButton: step === 'details' ? 'enabled' : null, attached: step === 'details' ? 1 : 0, uploading: false, asking }
        : { signedIn: true },
    has: (target) => (target === 'editor' || target === 'post' || target === 'next') && step === 'details',
    press: (target) => {
      if (target === 'post') asking = true;
      // The audit's case: TikTok keeps its question up after Post now, poll after poll.
      if (target === 'next' && asking) answers += 1;
    },
    typed: (words) => {
      caption += words;
    },
    key: (key) => {
      if (key === 'backspace') caption = '';
    },
  };
  const act = page.act.bind(page);
  page.act = (action: WebAction) => {
    act(action);
    if (action.do === 'files') {
      step = 'details';
      caption = '1-video';
    }
  };
  const tiktok = { handle: 'pine', remoteId: '5', details: { auth: 'browser', userId: '5' } } as unknown as SocialAccount;
  await assert.rejects(finish(postToTikTok({ account: tiktok, secrets: { profile: PROFILE }, text: 'Launch day', media: [video] }, context())), (error: SocialSendError) => error.unsure === true);
  assert.equal(answers, 1, 'Post now pressed once');
});

test("LinkedIn: a post of two pictures never goes with one in the box, a draft's or one of its own: the box must show both (round 8)", async () => {
  const linkedIn = { handle: 'pine', remoteId: 'pine', details: { auth: 'browser' } } as unknown as SocialAccount;
  const box = composerPage((url) => (new URL(url).pathname === '/in/me/' ? 'https://www.linkedin.com/in/pine/' : url));
  const state = page.script.state!;
  // The audit's case: the box shows one picture (an earlier draft's), whatever goes in.
  page.script.state = (url) => ({ ...state(url), attached: 1 });
  await assert.rejects(finish(postToLinkedIn({ account: linkedIn, secrets: { profile: PROFILE }, text: 'Launch day', media: [picture, picture] }, context())), (error: SocialSendError) => error.retry === true && !error.unsure);
  assert.equal(box.pressedWith, null, 'Post never pressed');
});

test("Threads, Check again: a list whose posts' words are still changing hasn't settled, so a post with the words beside one still changing is never taken for the only one (round 8)", async () => {
  page.session = true;
  page.userId = 'pine-id';
  const threads = { handle: 'pine', remoteId: 'pine', details: { auth: 'browser', userId: 'pine-id' } } as unknown as SocialAccount;
  const sent = Date.now() - 60 * 60_000;
  const older = article({ id: 'DPOST0', handle: 'pine', text: 'An older post', postedAt: sent - 86_400_000 });
  const earlier = article({ id: 'DPOST1', handle: 'pine', text: 'Launch day is here', postedAt: sent + 60_000 });
  // The audit's case: a newer post whose words Threads fills in over several seconds, under the same id.
  let began = 0;
  page.script = {
    articles: (url) => {
      if (new URL(url).pathname !== '/@pine') return [];
      began ||= Date.now();
      const words = ['Launch', 'Launch day', 'Launch day is', 'Launch day is here'][Math.min(3, Math.floor((Date.now() - began) / 1500))];
      return [article({ id: 'DPOST2', handle: 'pine', text: words, postedAt: sent + 5 * 60_000 }), earlier, older];
    },
  };
  // Read until it stops changing: both have the words, so which one the send made can't be told.
  assert.equal(await finish(findOnThreads(threads, { profile: PROFILE }, 'Launch day is here', sent, context())), 'unknown');
  // Still changing when the wait runs out: can't tell either.
  page = new StandIn();
  page.session = true;
  page.userId = 'pine-id';
  let tick = 0;
  page.script = {
    articles: (url) => (new URL(url).pathname === '/@pine' ? [article({ id: 'DPOST2', handle: 'pine', text: `Loading ${(tick += 1)}`, postedAt: sent + 5 * 60_000 }), earlier, older] : []),
  };
  assert.equal(await finish(findOnThreads(threads, { profile: PROFILE }, 'Launch day is here', sent, context())), 'unknown');
  // Words that stay put: the one post with them is it.
  page = new StandIn();
  page.session = true;
  page.userId = 'pine-id';
  page.script = { articles: (url) => (new URL(url).pathname === '/@pine' ? [article({ id: 'DPOST2', handle: 'pine', text: 'Coffee is ready', postedAt: sent + 5 * 60_000 }), earlier, older] : []) };
  assert.deepEqual(await finish(findOnThreads(threads, { profile: PROFILE }, 'Launch day is here', sent, context())), { remoteId: 'DPOST1', url: 'https://www.threads.com/@pine/post/DPOST1' });
});

// --- round 9: nothing in the box before the post's files, a site's words never a refusal on their own, a row put up and taken away never found --

const linkedIn9 = { handle: 'pine', remoteId: 'pine', details: { auth: 'browser' } } as unknown as SocialAccount;
const threads9 = { handle: 'pine', remoteId: '5', details: { auth: 'browser', userId: '5' } } as unknown as SocialAccount;
const toMe = (url: string) => (new URL(url).pathname === '/in/me/' ? 'https://www.linkedin.com/in/pine/' : url);
const draftsOf = (error: unknown) => error instanceof SocialSendError && error.retry === true && !error.unsure && /an earlier draft's/.test(error.message);

test("the audit's case: a picture an earlier draft left in the post window stops the post before the post's own go in, so one the site drops is never made up for by it: LinkedIn, Threads, Instagram, Facebook and Pinterest (round 9)", async () => {
  // LinkedIn: the share box brought back a draft's picture, and LinkedIn drops the post's own (the stand-in's file box
  // takes nothing).
  page = new StandIn();
  const linkedInBox = composerPage(toMe);
  const linkedInState = page.script.state!;
  page.script.state = (url) => ({ ...linkedInState(url), attached: 1 });
  assert.ok(draftsOf(await finish(postToLinkedIn({ account: linkedIn9, secrets: { profile: PROFILE }, text: 'Launch day', media: [picture] }, context())).catch((error) => error)), 'LinkedIn');
  assert.equal(linkedInBox.pressedWith, null);
  assert.ok(!page.calls.includes('act:files'), "LinkedIn: the post's files never went in beside it");
  // Threads.
  page = new StandIn();
  page.userId = '5';
  const threadsBox = composerPage();
  const threadsState = page.script.state!;
  page.script.state = (url) => ({ ...threadsState(url), attached: 1 });
  assert.ok(draftsOf(await finish(postToThreads({ account: threads9, secrets: { profile: PROFILE }, text: 'Launch day', media: [picture] }, context())).catch((error) => error)), 'Threads');
  assert.equal(threadsBox.pressedWith, null);
  // Instagram: its window shows a picture while it still asks for the files, and Instagram drops the post's own.
  const window = instagramWindow({ draft: 1, shows: () => 1 });
  assert.ok(draftsOf(await finish(postToInstagram({ account: instagramAccount, secrets: { profile: PROFILE }, text: 'Launch day', media: [picture] }, context())).catch((error) => error)), 'Instagram');
  assert.deepEqual(window.shares, []);
  // Facebook: the draft's picture shows once the words are in (after the draft's pictures were taken out).
  page = new StandIn();
  let pressed = 0;
  facebookPage([{ place: '1', text: 'Coffee is ready', permalink: 'pfbidCOFFEE' }], () => {
    pressed += 1;
  });
  const facebookState = page.script.state!;
  page.script.state = (url) => {
    const shown = facebookState(url);
    return { ...shown, attached: shown.composer && shown.text ? 1 : 0 };
  };
  assert.ok(draftsOf(await finish(postToFacebook({ account: facebookAccount, secrets: { profile: PROFILE }, text: 'Launch day is here', media: [picture] }, context())).catch((error) => error)), 'Facebook');
  assert.equal(pressed, 0);
  // Pinterest: the Pin creation tool shows a draft's picture, and Pinterest drops the Pin's own.
  page = new StandIn();
  page.session = true;
  const boxes: Record<string, string> = { title: '', description: '', link: '', board: '' };
  let focus = '';
  let published = 0;
  page.script = {
    state: (url) => {
      const tool = new URL(url).pathname.startsWith('/pin-creation-tool');
      return { handle: 'pine', signedIn: true, composer: tool, text: tool ? boxes.description : '', postButton: tool ? 'enabled' : null, attached: tool ? 1 : 0, uploading: false, settings: { title: boxes.title, link: boxes.link, board: boxes.board } };
    },
    articles: (url) => (new URL(url).pathname === '/pine/_created/' ? [article({ id: '100001', text: 'Coffee is ready', url: 'https://www.pinterest.com/pin/100001/' })] : []),
    has: (target, key) => ['title', 'description', 'editor', 'link', 'board', 'post'].includes(target) || (target === 'option' && key === 'Ideas'),
    press: (target, key) => {
      if (target === 'title' || target === 'link') focus = target;
      if (target === 'description' || target === 'editor') focus = 'description';
      if (target === 'option') boxes.board = key;
      if (target === 'post') published += 1;
    },
    typed: (words) => {
      if (focus) boxes[focus] += words;
    },
    key: (key) => {
      if (key === 'backspace' && focus) boxes[focus] = '';
    },
  };
  const pinterest = { handle: 'pine', remoteId: 'pine', details: { auth: 'browser' } } as unknown as SocialAccount;
  assert.ok(draftsOf(await finish(postToPinterest({ account: pinterest, secrets: { profile: PROFILE }, text: 'Launch day is here', media: [picture], settings: { boardId: 'Ideas', boardName: 'Ideas' } }, context())).catch((error) => error)), 'Pinterest');
  assert.equal(published, 0);
});

test("TikTok and YouTube: an upload page already showing another video's details stops the post before the video goes in, or its caption and Post would go to that video (round 9)", async () => {
  // YouTube: Studio's upload window on an earlier upload's Details step, with that video's link.
  const shown = studio({ publishes: true });
  shown.step = 'details';
  const youtubeOutcome = await finish(postToYouTube({ account: youtubeAccount, secrets: { profile: PROFILE }, text: 'Launch day', media: [video], settings: { title: 'Launch day', privacy: 'public', madeForKids: false, tags: [] } }, context())).catch((error) => error);
  assert.ok(draftsOf(youtubeOutcome), 'YouTube');
  assert.equal(shown.pressedPublish, 0);
  assert.equal(shown.title, '', "nothing typed into the other video's title");
  // TikTok: the upload page on another video's details, with its caption box and Post.
  page = new StandIn();
  page.session = true;
  page.userId = '5';
  let caption = 'An earlier video';
  let posted = 0;
  page.script = {
    state: (url) => (new URL(url).pathname.startsWith('/tiktokstudio') ? { signedIn: true, composer: true, step: 'details', text: caption, postButton: 'enabled', attached: 1, uploading: false } : { signedIn: true }),
    has: (target) => target === 'editor' || target === 'post',
    press: (target) => {
      if (target === 'post') posted += 1;
    },
    typed: (words) => {
      caption += words;
    },
    key: (key) => {
      if (key === 'backspace') caption = '';
    },
  };
  const tiktok = { handle: 'pine', remoteId: '5', details: { auth: 'browser', userId: '5' } } as unknown as SocialAccount;
  assert.ok(draftsOf(await finish(postToTikTok({ account: tiktok, secrets: { profile: PROFILE }, text: 'Launch day', media: [video] }, context())).catch((error) => error)), 'TikTok');
  assert.equal(posted, 0);
  assert.equal(caption, 'An earlier video', "the other video's caption untouched");
  // The other video's details before its video shows (still uploading): the page no longer asks for the file, so the
  // post stops all the same.
  page = new StandIn();
  page.session = true;
  page.userId = '5';
  let drawnVideo = false;
  let pressedPost = 0;
  page.script = {
    state: (url) => (new URL(url).pathname.startsWith('/tiktokstudio') ? { signedIn: true, composer: true, step: 'details', text: 'An earlier video', postButton: 'enabled', attached: drawnVideo ? 1 : 0, uploading: !drawnVideo } : { signedIn: true }),
    has: (target) => target === 'editor' || target === 'post',
    press: (target) => {
      if (target === 'post') pressedPost += 1;
    },
  };
  const act = page.act.bind(page);
  page.act = (action: WebAction) => {
    act(action);
    // The file box takes the video as another upload's: the page shows a video, not the post's.
    if (action.do === 'files') drawnVideo = true;
  };
  assert.ok(draftsOf(await finish(postToTikTok({ account: tiktok, secrets: { profile: PROFILE }, text: 'Launch day', media: [video] }, context())).catch((error) => error)), 'TikTok, still uploading');
  assert.equal(pressedPost, 0);
});

test("the audit's case: a post the profile shows on one read and never again is never taken for the one sent: Threads' Check again can't tell (round 9)", async () => {
  page.session = true;
  page.userId = 'pine-id';
  const threads = { handle: 'pine', remoteId: 'pine', details: { auth: 'browser', userId: 'pine-id' } } as unknown as SocialAccount;
  const sent = Date.now() - 60 * 60_000;
  const older = article({ id: 'DPOST0', handle: 'pine', text: 'An older post', postedAt: sent - 86_400_000 });
  const shown = article({ id: 'DPOST1', handle: 'pine', text: 'Launch day is here', postedAt: sent + 60_000 });
  // A row with the words on the first read only, gone from every read after it.
  let reads = 0;
  page.script = { articles: (url) => (new URL(url).pathname === '/@pine' ? ((reads += 1) === 1 ? [shown, older] : [older]) : []) };
  assert.equal(await finish(findOnThreads(threads, { profile: PROFILE }, 'Launch day is here', sent, context())), 'unknown');
  // A row put up and taken away under a post that stays, after the list was scrolled: taken away all the same.
  page = new StandIn();
  page.session = true;
  page.userId = 'pine-id';
  const newer = article({ id: 'DPOST2', handle: 'pine', text: 'Coffee is ready', postedAt: sent + 30 * 60_000 });
  let read = 0;
  page.script = { articles: (url) => (new URL(url).pathname === '/@pine' ? ((read += 1) <= 2 ? [newer, shown] : scrolls() > 0 ? [newer, older] : [newer, shown]) : []) };
  assert.equal(await finish(findOnThreads(threads, { profile: PROFILE }, 'Launch day is here', sent, context())), 'unknown');
  // Posts the page dropped once they were scrolled out of sight: the post among them may have been taken away since,
  // so the profile can't say (round 10; round 9 took it as found).
  page = new StandIn();
  page.session = true;
  page.userId = 'pine-id';
  page.script = { articles: (url) => (new URL(url).pathname === '/@pine' ? (scrolls() === 0 ? [newer, shown] : [older]) : []) };
  assert.equal(await finish(findOnThreads(threads, { profile: PROFILE }, 'Launch day is here', sent, context())), 'unknown');
  // Posts the page keeps above the window as it scrolls, as threads.com does (December 2026): still listed, so found.
  page = new StandIn();
  page.session = true;
  page.userId = 'pine-id';
  page.script = { articles: (url) => (new URL(url).pathname === '/@pine' ? (scrolls() === 0 ? [newer, shown] : [newer, shown, older]) : []) };
  assert.deepEqual(await finish(findOnThreads(threads, { profile: PROFILE }, 'Launch day is here', sent, context())), { remoteId: 'DPOST1', url: 'https://www.threads.com/@pine/post/DPOST1' });
  // An older post shown once and taken away, the only one reaching back past the send: what the list holds no longer
  // reaches back, so it can't say the post isn't there.
  page = new StandIn();
  page.session = true;
  page.userId = 'pine-id';
  let shownOnce = 0;
  page.script = { articles: (url) => (new URL(url).pathname === '/@pine' ? ((shownOnce += 1) === 1 ? [newer, older] : [newer]) : []) };
  assert.equal(await finish(findOnThreads(threads, { profile: PROFILE }, 'Launch day is here', sent, context())), 'unknown');
});

test("LinkedIn, Threads and Facebook, with a profile that reaches back past the press without the post: a window that stays as it was, or an alert from before the click, is still never \"didn't post it\" (round 8's rules, kept under round 9)", async () => {
  const dayBefore = Date.now() - 86_400_000;
  for (const before of ['', 'Your draft was saved']) {
    // LinkedIn: the window keeps the words; the activity page lists an older post only.
    page = new StandIn();
    const linkedInBox = composerPage(toMe);
    const linkedInState = page.script.state!;
    page.script.state = (url) => ({ ...linkedInState(url), alerts: before ? [before] : [] });
    page.script.articles = (url) => (new URL(url).pathname.startsWith('/in/pine/recent-activity') ? [article({ id: '7100000000000000000', handle: 'pine', text: 'An older post', postedAt: dayBefore })] : []);
    const linkedInOutcome = await finish(postToLinkedIn({ account: linkedIn9, secrets: { profile: PROFILE }, text: 'Launch day', media: [] }, context())).catch((error) => error);
    assert.ok(linkedInOutcome instanceof SocialSendError && linkedInOutcome.unsure === true && !/didn't post it/.test(linkedInOutcome.message), `LinkedIn, ${before || 'silent'}`);
    assert.equal(linkedInBox.pressedWith, 'Launch day');
    // Threads.
    page = new StandIn();
    page.userId = '5';
    composerPage();
    const threadsState = page.script.state!;
    page.script.state = (url) => ({ ...threadsState(url), alerts: before ? [before] : [] });
    page.script.articles = (url) => (new URL(url).pathname === '/@pine' ? [article({ id: 'DOLD1', handle: 'pine', text: 'An older post', postedAt: dayBefore })] : []);
    const threadsOutcome = await finish(postToThreads({ account: threads9, secrets: { profile: PROFILE }, text: 'Launch day', media: [] }, context())).catch((error) => error);
    assert.ok(threadsOutcome instanceof SocialSendError && threadsOutcome.unsure === true && !/didn't post it/.test(threadsOutcome.message), `Threads, ${before || 'silent'}`);
    // Facebook: its window stayed open without saying why, never in the words of an alert from before the click.
    page = new StandIn();
    facebookPage([{ place: '1', text: 'Coffee is ready', permalink: 'pfbidCOFFEE' }]);
    const facebookState = page.script.state!;
    const press = page.script.press!;
    page.script.press = (target, key) => {
      if (target !== 'post') press(target, key);
    };
    page.script.state = (url) => ({ ...facebookState(url), alerts: before ? [before] : [] });
    const facebookOutcome = await finish(postToFacebook({ account: facebookAccount, secrets: { profile: PROFILE }, text: 'Launch day is here', media: [] }, context())).catch((error) => error);
    assert.ok(facebookOutcome instanceof SocialSendError && facebookOutcome.unsure === true && /stayed open without saying why/.test(facebookOutcome.message), `Facebook, ${before || 'silent'}`);
  }
});

test("LinkedIn: an earlier post's toast shown while the press is noted never names the new post, even once the window has closed (round 7's rule, kept under round 9)", async () => {
  // Made five seconds before the press: only the look before the click tells it from the new one.
  const made = (BigInt(Date.now() - 5_000) << BigInt(22)).toString();
  const box = composerPage(toMe);
  let toast: PageState['toast'] = null;
  let closed = false;
  const state = page.script.state!;
  page.script.state = (url) => ({ ...state(url), toast, ...(closed ? { composer: false, inDialog: false } : {}) });
  const press = page.script.press!;
  page.script.press = (target, key) => {
    press(target, key);
    // LinkedIn closes its window, and makes no post.
    if (target === 'post') closed = true;
  };
  const noted = changingWhileNoted(() => (toast = { text: 'Post successful. View post', status: made, href: `/feed/update/urn:li:activity:${made}/` }));
  const outcome = await finish(postToLinkedIn({ account: linkedIn9, secrets: { profile: PROFILE }, text: 'Launch day', media: [] }, noted)).catch((error) => error);
  assert.equal(box.pressedWith, 'Launch day');
  assert.ok(outcome instanceof SocialSendError && outcome.unsure === true, 'never posted as the earlier post');
});

test("LinkedIn and Threads: words of the site's said after the click with the post window kept are looked into on the profile: the post found there is posted, never \"didn't post it\"; not there, it is (round 9)", async () => {
  // A day before: as stable from read to read as a real page's time.
  const dayBefore = Date.now() - 86_400_000;
  for (const shows of ['the post', 'no post'] as const) {
    // What the site says after the click: words of its "sent" when it made the post, of a refusal when it didn't.
    const said = shows === 'the post' ? 'Your post was shared.' : 'Something went wrong. Try again.';
    // LinkedIn: the post window keeps the words, LinkedIn says something new, and the activity page lists (or not) the post.
    page = new StandIn();
    const linkedInBox = composerPage(toMe);
    const linkedInState = page.script.state!;
    let pressedAt = 0;
    page.script.state = (url) => ({ ...linkedInState(url), alerts: linkedInBox.pressedWith ? [said] : [] });
    const linkedInPress = page.script.press!;
    page.script.press = (target, key) => {
      linkedInPress(target, key);
      if (target === 'post') pressedAt ||= Date.now();
    };
    const made = () => (BigInt(pressedAt + 2000) << BigInt(22)).toString();
    page.script.articles = (url) =>
      new URL(url).pathname.startsWith('/in/pine/recent-activity')
        ? [...(shows === 'the post' && pressedAt ? [article({ id: made(), handle: 'pine', text: 'Launch day', postedAt: pressedAt + 2000 })] : []), article({ id: '7100000000000000000', handle: 'pine', text: 'An older post', postedAt: dayBefore })]
        : [];
    const linkedInOutcome = await finish(postToLinkedIn({ account: linkedIn9, secrets: { profile: PROFILE }, text: 'Launch day', media: [] }, context())).catch((error) => error);
    if (shows === 'the post') assert.deepEqual(linkedInOutcome, { remoteId: made(), url: `https://www.linkedin.com/feed/update/urn:li:activity:${made()}/` }, 'LinkedIn: found');
    else assert.ok(linkedInOutcome instanceof SocialSendError && !linkedInOutcome.unsure && linkedInOutcome.message === `LinkedIn didn't post it: ${said}`, 'LinkedIn: not there');
    // Threads.
    page = new StandIn();
    page.userId = '5';
    const threadsBox = composerPage();
    const threadsState = page.script.state!;
    let threadsPressedAt = 0;
    page.script.state = (url) => ({ ...threadsState(url), alerts: threadsBox.pressedWith ? [said] : [] });
    const threadsPress = page.script.press!;
    page.script.press = (target, key) => {
      threadsPress(target, key);
      if (target === 'post') threadsPressedAt ||= Date.now();
    };
    page.script.articles = (url) =>
      new URL(url).pathname === '/@pine'
        ? [...(shows === 'the post' && threadsPressedAt ? [article({ id: 'DNEW1', handle: 'pine', text: 'Launch day', postedAt: threadsPressedAt + 2000 })] : []), article({ id: 'DOLD1', handle: 'pine', text: 'An older post', postedAt: dayBefore })]
        : [];
    const threadsOutcome = await finish(postToThreads({ account: threads9, secrets: { profile: PROFILE }, text: 'Launch day', media: [] }, context())).catch((error) => error);
    if (shows === 'the post') assert.deepEqual(threadsOutcome, { remoteId: 'DNEW1', url: 'https://www.threads.com/@pine/post/DNEW1' }, 'Threads: found');
    else assert.ok(threadsOutcome instanceof SocialSendError && !threadsOutcome.unsure && threadsOutcome.message === `Threads didn't post it: ${said}`, 'Threads: not there');
  }
});

// --- round 10: the box empty right before the files go in, every look before "didn't post it", a row seen to stay ---

/**
 * LinkedIn's post window whose file box shows only once Add media is pressed, which brings back an earlier draft's
 * picture (`draft`: from how long after the press, in milliseconds; null for none). The file box takes nothing: the
 * post's own picture is dropped.
 */
function linkedInAddMedia(draft: number | null) {
  page = new StandIn();
  const box = composerPage(toMe);
  let pressedAt = 0;
  const state = page.script.state!;
  page.script.state = (url) => ({ ...state(url), attached: draft !== null && pressedAt && Date.now() - pressedAt >= draft ? 1 : 0 });
  page.script.has = (target) => target === 'editor' || target === 'post' || target === 'start' || target === 'media';
  const press = page.script.press!;
  page.script.press = (target, key) => {
    press(target, key);
    if (target === 'media') pressedAt ||= Date.now();
  };
  const read = page.read.bind(page);
  page.read = (query: ReadQuery) => (query.q === 'file-box' && !pressedAt ? { selector: '' } : read(query));
  return box;
}

test("the audit's case: LinkedIn's Add media bringing back a draft's picture stops the post before the post's own goes in, as does one shown a moment later; the check is made after Add media (round 10)", async () => {
  // Round 9 looked before Add media: the draft's picture stood in for the dropped one, and Post was pressed.
  const restored = linkedInAddMedia(0);
  assert.ok(draftsOf(await finish(postToLinkedIn({ account: linkedIn9, secrets: { profile: PROFILE }, text: 'Launch day', media: [picture] }, context())).catch((error) => error)), 'with Add media');
  assert.equal(restored.pressedWith, null);
  assert.ok(!page.calls.includes('act:files'), "the post's files never went in beside it");
  // A moment after the file box shows: still caught, as the box is read three times.
  const later = linkedInAddMedia(700);
  assert.ok(draftsOf(await finish(postToLinkedIn({ account: linkedIn9, secrets: { profile: PROFILE }, text: 'Launch day', media: [picture] }, context())).catch((error) => error)), 'a moment later');
  assert.equal(later.pressedWith, null);
  assert.ok(!page.calls.includes('act:files'));
});

test("TikTok: \"Continue to post?\" is never answered while the page holds no video, as Post now sends what it holds (round 10)", async () => {
  page = new StandIn();
  page.session = true;
  page.userId = '5';
  let step = 'pick';
  let caption = '';
  let asking = false;
  let answers = 0;
  let held = 0;
  page.script = {
    state: (url) =>
      new URL(url).pathname.startsWith('/tiktokstudio')
        ? { signedIn: true, composer: step === 'details', step, text: caption, postButton: step === 'details' ? 'enabled' : null, attached: held, uploading: false, asking }
        : { signedIn: true },
    has: (target) => (target === 'editor' || target === 'post' || target === 'next') && step === 'details',
    press: (target) => {
      if (target === 'post') {
        asking = true;
        // The audit's case: the video gone from the page by the time TikTok asks.
        held = 0;
      }
      if (target === 'next' && asking) answers += 1;
    },
    typed: (words) => {
      caption += words;
    },
    key: (key) => {
      if (key === 'backspace') caption = '';
    },
  };
  const act = page.act.bind(page);
  page.act = (action: WebAction) => {
    act(action);
    if (action.do === 'files') {
      step = 'details';
      caption = '1-video';
      held = 1;
    }
  };
  const tiktok = { handle: 'pine', remoteId: '5', details: { auth: 'browser', userId: '5' } } as unknown as SocialAccount;
  await assert.rejects(finish(postToTikTok({ account: tiktok, secrets: { profile: PROFILE }, text: 'Launch day', media: [video] }, context())), (error: SocialSendError) => error.unsure === true);
  assert.equal(answers, 0, 'Post now never pressed');
});

test("the audit's case: YouTube's Publish goes only to the video the post's file made, and a video Studio says it published other than that one leaves the post unsure (round 10)", async () => {
  const settings = { title: 'Launch day', privacy: 'public' as const, madeForKids: false, tags: [] };
  const other = 'zzzOTHER123';
  // The upload window on another video by the time it gets to Visibility: Publish never pressed.
  const switched = studio({ publishes: true });
  const state = page.script.state!;
  page.script.state = (url) => {
    const shown = state(url);
    return switched.step === 'visibility' && shown.toast ? { ...shown, toast: { ...shown.toast, status: other, href: `https://youtu.be/${other}` } } : shown;
  };
  await assert.rejects(finish(postToYouTube({ account: youtubeAccount, secrets: { profile: PROFILE }, text: 'Launch day', media: [video], settings }, context())), (error: SocialSendError) => error.retry === true && !error.unsure && /another video/.test(error.message));
  assert.equal(switched.pressedPublish, 0);
  // Studio's "Video published" naming another video: unsure, with the post's own video for Check again.
  const published = studio({ publishes: true });
  const publishedState = page.script.state!;
  page.script.state = (url) => {
    const shown = publishedState(url);
    return published.published ? { ...shown, settings: { ...shown.settings, published: other } } : shown;
  };
  await assert.rejects(finish(postToYouTube({ account: youtubeAccount, secrets: { profile: PROFILE }, text: 'Launch day', media: [video], settings }, context())), (error: SocialSendError) => error.unsure === true && error.ref === VIDEO);
  assert.equal(published.pressedPublish, 1);
  // Naming the post's own video: posted.
  const same = studio({ publishes: true });
  const sameState = page.script.state!;
  page.script.state = (url) => {
    const shown = sameState(url);
    return same.published ? { ...shown, settings: { ...shown.settings, published: VIDEO } } : shown;
  };
  assert.deepEqual(await finish(postToYouTube({ account: youtubeAccount, secrets: { profile: PROFILE }, text: 'Launch day', media: [video], settings }, context())), { remoteId: VIDEO, url: `https://youtu.be/${VIDEO}` });
});

test("Instagram: Create is never pressed with a menu already open, so a menu open after it is Create's (round 10)", async () => {
  const window = instagramWindow();
  const state = page.script.state!;
  page.script.state = (url) => ({ ...state(url), menus: 1 });
  await assert.rejects(finish(postToInstagram({ account: instagramAccount, secrets: { profile: PROFILE }, text: 'Launch day', media: [picture] }, context())), (error: SocialSendError) => error.retry === true && !error.unsure && /menu the app didn't open/.test(error.message));
  assert.equal(window.step, 'none', 'Create never pressed');
  assert.deepEqual(window.shares, []);
});

test("the audit's case: a post Threads' profile shows on the first read after a scroll and no longer on a later one, with no scroll between, is never taken for the one sent (round 10)", async () => {
  page.session = true;
  page.userId = 'pine-id';
  const threads = { handle: 'pine', remoteId: 'pine', details: { auth: 'browser', userId: 'pine-id' } } as unknown as SocialAccount;
  const sent = Date.now() - 60 * 60_000;
  const newer = article({ id: 'DPOST2', handle: 'pine', text: 'Coffee is ready', postedAt: sent + 30 * 60_000 });
  const shown = article({ id: 'DPOST1', handle: 'pine', text: 'Launch day is here', postedAt: sent + 60_000 });
  const older = article({ id: 'DPOST0', handle: 'pine', text: 'An older post', postedAt: sent - 86_400_000 });
  const oldest = article({ id: 'DPOSTX', handle: 'pine', text: 'The oldest post', postedAt: sent - 9 * 86_400_000 });
  // Round 9 kept the scroll for every read after it: these two read as scrolled out of sight, and the post was found.
  let afterScroll = 0;
  page.script = {
    articles: (url) => {
      if (new URL(url).pathname !== '/@pine') return [];
      if (scrolls() === 0) return [newer, shown];
      afterScroll += 1;
      return afterScroll === 1 ? [newer, shown, older] : [older, oldest];
    },
  };
  assert.equal(await finish(findOnThreads(threads, { profile: PROFILE }, 'Launch day is here', sent, context())), 'unknown');
  // With the places Threads draws them at: in the window on the read before they left, so taken away.
  page = new StandIn();
  page.session = true;
  page.userId = 'pine-id';
  const placed = (post: PageArticle, top: number) => ({ ...post, top, bottom: top + 300 });
  page.script = {
    articles: (url) => (new URL(url).pathname !== '/@pine' ? [] : scrolls() === 0 ? [placed(newer, 100), placed(shown, 400)] : [placed(older, 50), placed(oldest, 350)]),
  };
  assert.equal(await finish(findOnThreads(threads, { profile: PROFILE }, 'Launch day is here', sent, context())), 'unknown');
  // Scrolled wholly above the window, then gone: out of sight, still listed, but no longer on the page to be found.
  page = new StandIn();
  page.session = true;
  page.userId = 'pine-id';
  let read = 0;
  page.script = {
    articles: (url) => {
      if (new URL(url).pathname !== '/@pine') return [];
      if (scrolls() === 0) return [placed(newer, 100), placed(shown, 400)];
      read += 1;
      return read === 1 ? [placed(newer, -584), placed(shown, -320), placed(older, 16)] : [placed(older, 16), placed(oldest, 316)];
    },
  };
  assert.equal(await finish(findOnThreads(threads, { profile: PROFILE }, 'Launch day is here', sent, context())), 'unknown');
  // Kept on the page above the window, as threads.com does: found.
  page = new StandIn();
  page.session = true;
  page.userId = 'pine-id';
  page.script = {
    articles: (url) => (new URL(url).pathname !== '/@pine' ? [] : scrolls() === 0 ? [placed(newer, 100), placed(shown, 400)] : [placed(newer, -584), placed(shown, -320), placed(older, 16), placed(oldest, 316)]),
  };
  assert.deepEqual(await finish(findOnThreads(threads, { profile: PROFILE }, 'Launch day is here', sent, context())), { remoteId: 'DPOST1', url: 'https://www.threads.com/@pine/post/DPOST1' });
  // With no places: the newer post dropped in the read right after the scroll went out of sight, and the post, still on
  // the page, is found.
  page = new StandIn();
  page.session = true;
  page.userId = 'pine-id';
  page.script = { articles: (url) => (new URL(url).pathname !== '/@pine' ? [] : scrolls() === 0 ? [newer, shown] : [shown, older]) };
  assert.deepEqual(await finish(findOnThreads(threads, { profile: PROFILE }, 'Launch day is here', sent, context())), { remoteId: 'DPOST1', url: 'https://www.threads.com/@pine/post/DPOST1' });
});

test("the audit's case: Threads' words after the click are \"didn't post it\" only when every look at the profile reads the post as not there: two that can't tell and one that does leave it unsure (round 10)", async () => {
  const dayBefore = Date.now() - 86_400_000;
  page = new StandIn();
  page.userId = '5';
  const box = composerPage();
  const state = page.script.state!;
  page.script.state = (url) => ({ ...state(url), alerts: box.pressedWith ? ['Something went wrong. Try again.'] : [] });
  // The profile shows nothing on the first two looks (each a page of its own), then reaches back without the post.
  const looks = new Set<number>();
  page.script.articles = (url, since) => {
    if (new URL(url).pathname !== '/@pine') return [];
    looks.add(since);
    return looks.size <= 2 ? [] : [article({ id: 'DOLD1', handle: 'pine', text: 'An older post', postedAt: dayBefore })];
  };
  const outcome = await finish(postToThreads({ account: threads9, secrets: { profile: PROFILE }, text: 'Launch day', media: [] }, context())).catch((error) => error);
  assert.ok(outcome instanceof SocialSendError && outcome.unsure === true && !/didn't post it/.test(outcome.message), 'unsure');
  assert.ok(looks.size >= 3, 'looked three times');
});

// --- round 11: the box empty in the very read that finds the file box, every file wholly in, a confirmation that names
// the post, a found post on the last read --------------------------------------------------------------------------------

test("the audit's case: LinkedIn bringing a draft's picture back while its file box is found, after the three empty reads, stops the post before the post's own goes in (round 11)", async () => {
  page = new StandIn();
  const box = composerPage(toMe);
  let mediaAt = 0;
  let draft = false;
  let statesSince = 0;
  const state = page.script.state!;
  // The file box drops the post's own picture (the audit's replay): the post box shows the draft's alone.
  page.script.state = (url) => ({ ...state(url), attached: draft ? 1 : 0 });
  page.script.has = (target) => target === 'editor' || target === 'post' || target === 'start' || target === 'media';
  const press = page.script.press!;
  page.script.press = (target, key) => {
    press(target, key);
    if (target === 'media') mediaAt ||= Date.now();
  };
  const read = page.read.bind(page);
  page.read = (query: ReadQuery) => {
    if (query.q === 'state' && mediaAt) statesSince += 1;
    // The draft comes back while the file box is being found, once the box has read empty three times (round 10's check).
    if (query.q === 'file-box' && mediaAt && statesSince >= 3) draft = true;
    return query.q === 'file-box' && !mediaAt ? { selector: '' } : read(query);
  };
  const outcome = await finish(postToLinkedIn({ account: linkedIn9, secrets: { profile: PROFILE }, text: 'Launch day', media: [picture] }, context())).catch((error) => error);
  assert.ok(draftsOf(outcome), 'stopped, as a draft');
  assert.ok(statesSince >= 3, 'the box read empty three times first');
  assert.equal(box.pressedWith, null, 'Post never pressed');
  assert.ok(!page.calls.includes('act:files'), "the post's files never went in beside it");
});

test("the audit's case: TikTok's Post now waits until the video is wholly in: never pressed while TikTok is still sending it (round 11)", async () => {
  page = new StandIn();
  page.session = true;
  page.userId = '5';
  let step = 'pick';
  let caption = '';
  let asking = false;
  let sendingUntil = 0;
  const answeredWhileSending: boolean[] = [];
  page.script = {
    state: (url) =>
      new URL(url).pathname.startsWith('/tiktokstudio')
        ? { signedIn: true, composer: step === 'details', step, text: caption, postButton: step === 'details' ? 'enabled' : null, attached: step === 'details' ? 1 : 0, uploading: Date.now() < sendingUntil, asking }
        : { signedIn: true },
    has: (target) => (target === 'editor' || target === 'post' || target === 'next') && step === 'details',
    press: (target) => {
      if (target === 'post' && !asking) {
        // The audit's case: TikTok asks with its one video still being sent.
        asking = true;
        sendingUntil = Date.now() + 8000;
      } else if (target === 'next' && asking) {
        answeredWhileSending.push(Date.now() < sendingUntil);
        asking = false;
        step = 'done';
      }
    },
    typed: (words) => {
      caption += words;
    },
    key: (key) => {
      if (key === 'backspace') caption = '';
    },
  };
  const act = page.act.bind(page);
  page.act = (action: WebAction) => {
    act(action);
    if (action.do === 'files') {
      step = 'details';
      caption = '1-video';
    }
  };
  const tiktok = { handle: 'pine', remoteId: '5', details: { auth: 'browser', userId: '5' } } as unknown as SocialAccount;
  await finish(postToTikTok({ account: tiktok, secrets: { profile: PROFILE }, text: 'Launch day', media: [video] }, context())).catch(() => undefined);
  assert.deepEqual(answeredWhileSending, [false], 'Post now pressed once, once the video was in');
});

test("the audit's case: YouTube Studio's window naming no video (none, or two) is never the post's: unsure, with its own video for Check again; and Publish waits until the whole video is in (round 11)", async () => {
  const settings = { title: 'Launch day', privacy: 'public' as const, madeForKids: false, tags: [] };
  // The audit's case: the "Video published" window names two videos, so the reader names none (round 10: posted).
  const none = studio({ publishes: true });
  const noneState = page.script.state!;
  page.script.state = (url) => {
    const shown = noneState(url);
    return none.published ? { ...shown, settings: { ...shown.settings, published: '' } } : shown;
  };
  await assert.rejects(finish(postToYouTube({ account: youtubeAccount, secrets: { profile: PROFILE }, text: 'Launch day', media: [video], settings }, context())), (error: SocialSendError) => error.unsure === true && error.ref === VIDEO && /didn't show which video/.test(error.message));
  assert.equal(none.pressedPublish, 1);
  // Studio still sending the video when the window gets to Visibility, for twenty seconds more: Publish waits for it.
  const sending = studio({ publishes: true });
  let sendingUntil = Infinity;
  const sendingState = page.script.state!;
  page.script.state = (url) => {
    const shown = sendingState(url);
    if (sending.step === 'visibility' && sendingUntil === Infinity) sendingUntil = Date.now() + 20_000;
    return { ...shown, uploading: sending.step !== 'pick' && Date.now() < sendingUntil };
  };
  const press = page.script.press!;
  const publishedWhileSending: boolean[] = [];
  page.script.press = (target, key) => {
    if (target === 'post') publishedWhileSending.push(Date.now() < sendingUntil);
    press(target, key);
  };
  assert.deepEqual(await finish(postToYouTube({ account: youtubeAccount, secrets: { profile: PROFILE }, text: 'Launch day', media: [video], settings }, context())), { remoteId: VIDEO, url: `https://youtu.be/${VIDEO}` });
  assert.deepEqual(publishedWhileSending, [false]);
});

test("the audit's case: Instagram's and TikTok's Check again never take a post the profile's last read no longer showed, though its own page shows the caption: it went out of sight above, and may have been taken away since (round 11)", async () => {
  const shared = Date.now() - 30 * 60_000;
  const placed = <T extends PageArticle>(post: T, top: number): T => ({ ...post, top, bottom: top + 200 });
  // Instagram: the post's tile drawn wholly above the window, then gone from the grid (round 10: found).
  const instagram = { handle: 'pine', remoteId: '9', details: { auth: 'browser', userId: '9' } } as unknown as SocialAccount;
  page.session = true;
  page.userId = '9';
  const old = article({ id: shortcode(shared - 7 * 86_400_000), handle: 'pine', text: 'Old', postedAt: shared - 7 * 86_400_000 });
  const match = article({ id: shortcode(shared + 60_000), handle: 'pine', text: 'Photo by Pine', postedAt: shared + 60_000 });
  let reads = 0;
  page.script = { articles: instagramPages(() => ((reads += 1) === 1 ? [placed(match, -400), placed(old, -150)] : [placed(old, -150)]), { [match.id]: 'Launch day is here' }) };
  assert.equal(await finish(findOnInstagram(instagram, { profile: PROFILE }, 'Launch day is here', shared, context())), 'unknown');
  // On the grid's last read: found.
  page = new StandIn();
  page.session = true;
  page.userId = '9';
  page.script = { articles: instagramPages(() => [placed(match, 100), placed(old, 350)], { [match.id]: 'Launch day is here' }) };
  assert.deepEqual(await finish(findOnInstagram(instagram, { profile: PROFILE }, 'Launch day is here', shared, context())), { remoteId: match.id, url: `https://www.instagram.com/p/${match.id}/` });
  // TikTok, the same way.
  const tiktok = { handle: 'pine', remoteId: 'pine', details: { auth: 'browser', userId: '5' } } as unknown as SocialAccount;
  const tile = (at: number, alt: string) => article({ id: tiktokId(at), handle: 'pine', text: alt, postedAt: Math.floor(at / 1000) * 1000, url: `https://www.tiktok.com/@pine/video/${tiktokId(at)}` });
  const older = tile(shared - 7 * 86_400_000, 'An older video');
  const posted = tile(shared + 60_000, 'Launch day');
  page = new StandIn();
  page.session = true;
  page.userId = '5';
  let tiktokReads = 0;
  page.script = { articles: tiktokPages(() => ((tiktokReads += 1) === 1 ? [placed(posted, -400), placed(older, -150)] : [placed(older, -150)]), { [posted.id]: 'Launch day is here' }) };
  assert.equal(await finish(findOnTikTok(tiktok, { profile: PROFILE }, 'Launch day is here', shared, context())), 'unknown');
  page = new StandIn();
  page.session = true;
  page.userId = '5';
  page.script = { articles: tiktokPages(() => [placed(posted, 100), placed(older, 350)], { [posted.id]: 'Launch day is here' }) };
  assert.deepEqual(await finish(findOnTikTok(tiktok, { profile: PROFILE }, 'Launch day is here', shared, context())), { remoteId: posted.id, url: `https://www.tiktok.com/@pine/video/${posted.id}` });
});

test("Pinterest, Check again: a new Pin found is the answer only while the Created page's last read still shows it, whatever its own page shows (round 11, the rule of the audit's fifth case)", async () => {
  const pinterest = { handle: 'pine', remoteId: 'pine', details: { auth: 'browser' } } as unknown as SocialAccount;
  page.session = true;
  const ref = earlierRef({ listed: [idKey('100001'), idKey('100002'), idKey('100003')] });
  const pin = (id: string, alt: string) => article({ id, text: alt, url: `https://www.pinterest.com/pin/${id}/` });
  const before = [pin('100001', 'Coffee is ready'), pin('100002', 'A quiet Tuesday'), pin('100003', 'Lunch with the team')];
  const fresh = pin('200001', 'This may contain: a phone on a desk');
  // On the first read only: gone from the list once it was scrolled.
  page.script = { articles: pinterestPages(() => (scrolls() === 0 ? [fresh, ...before] : before), { '200001': { title: 'Launch', text: 'Launch day is here' } }) };
  assert.equal(await finish(findOnPinterest(pinterest, { profile: PROFILE }, 'Launch day is here', clock, context(), undefined, ref)), 'unknown');
  // Still listed: it.
  page = new StandIn();
  page.session = true;
  page.script = { articles: pinterestPages(() => [fresh, ...before], { '200001': { title: 'Launch', text: 'Launch day is here' } }) };
  assert.deepEqual(await finish(findOnPinterest(pinterest, { profile: PROFILE }, 'Launch day is here', clock, context(), undefined, ref)), { remoteId: '200001', url: 'https://www.pinterest.com/pin/200001/' });
});

test("Facebook: a new post found by its address is the answer only while the profile still shows it as the page reads it then: one the page took away since is no answer (round 11, the rule of the audit's fifth case)", async () => {
  const ref = earlierRef({ listed: [wordsKey('An older post')] });
  const posts: FacebookPost[] = [
    { place: '1', text: 'Launch day is here', permalink: 'pfbidNEW' },
    { place: '2', text: 'An older post', permalink: 'pfbidOLD' },
  ];
  facebookPage(posts);
  // Taken away just after its address was read (a post the page put up and dropped).
  const articles = page.script.articles!;
  let read = false;
  page.script.articles = (url, since) => {
    const listed = articles(url, since);
    if (!read && listed?.some((entry) => entry.id === 'pfbidNEW')) {
      read = true;
      posts.splice(0, 1);
    }
    return listed;
  };
  assert.equal(await finish(findOnFacebook(facebookAccount, { profile: PROFILE }, 'Launch day is here', clock, context(), ref)), 'unknown');
  // Still shown: found.
  facebookPage([
    { place: '1', text: 'Launch day is here', permalink: 'pfbidNEW' },
    { place: '2', text: 'An older post', permalink: 'pfbidOLD' },
  ]);
  assert.deepEqual(await finish(findOnFacebook(facebookAccount, { profile: PROFILE }, 'Launch day is here', clock, context(), ref)), { remoteId: 'pfbidNEW', url: 'https://www.facebook.com/pine.studio/posts/pfbidNEW' });
});

test("Instagram: Share waits until every picture or video is wholly in, never pressed while Instagram still shows one on its way, as every other flow waits for its files (round 11)", async () => {
  const window = instagramWindow();
  let sendingUntil = Infinity;
  const state = page.script.state!;
  page.script.state = (url) => {
    const shown = state(url);
    if (window.step === 'caption' && sendingUntil === Infinity) sendingUntil = Date.now() + 10_000;
    return { ...shown, uploading: window.step === 'caption' && Date.now() < sendingUntil };
  };
  const press = page.script.press!;
  const sharedWhileSending: boolean[] = [];
  page.script.press = (target, key) => {
    if (target === 'post') sharedWhileSending.push(Date.now() < sendingUntil);
    press(target, key);
  };
  await finish(postToInstagram({ account: instagramAccount, secrets: { profile: PROFILE }, text: 'Launch day', media: [picture] }, context())).catch(() => undefined);
  assert.deepEqual(sharedWhileSending, [false]);
  assert.deepEqual(window.shares, ['Launch day']);
});

test("Instagram: Create's menu without an item the app can name as Post stops the post, saying what to do, and nothing in the menu is pressed (round 11)", async () => {
  const window = instagramWindow();
  let menuOpen = false;
  const press = page.script.press!;
  page.script.press = (target, key) => {
    // Create opens its short menu (Live video first, Post in another language): the post window doesn't open.
    if (target === 'start') menuOpen = true;
    else press(target, key);
  };
  const has = page.script.has!;
  page.script.has = (target, key) => (target === 'option' ? false : target === 'start' ? !menuOpen : has(target, key));
  await assert.rejects(
    finish(postToInstagram({ account: instagramAccount, secrets: { profile: PROFILE }, text: 'Launch day', media: [picture] }, context())),
    (error: SocialSendError) => !error.retry && !error.unsure && /couldn't find Post in Instagram's Create menu/.test(error.message)
  );
  assert.equal(window.step, 'none');
  assert.ok(!page.calls.includes('act:files'));
});

test("TikTok and YouTube: an upload page that moves on to another video's details in the very read that finds its file box never gets the post's video (round 11)", async () => {
  // TikTok: the details form drawn (no video shown yet) just as the file box is found.
  page = new StandIn();
  page.session = true;
  page.userId = '5';
  let details = false;
  page.script = {
    state: (url) =>
      new URL(url).pathname.startsWith('/tiktokstudio')
        ? { signedIn: true, composer: details, step: details ? 'details' : 'pick', text: details ? 'An earlier video' : '', postButton: details ? 'enabled' : null, attached: 0, uploading: false }
        : { signedIn: true },
    has: (target) => (target === 'editor' || target === 'post') && details,
  };
  const read = page.read.bind(page);
  page.read = (query: ReadQuery) => {
    if (query.q === 'file-box') details = true;
    return read(query);
  };
  const tiktok = { handle: 'pine', remoteId: '5', details: { auth: 'browser', userId: '5' } } as unknown as SocialAccount;
  assert.ok(draftsOf(await finish(postToTikTok({ account: tiktok, secrets: { profile: PROFILE }, text: 'Launch day', media: [video] }, context())).catch((error) => error)), 'TikTok');
  assert.ok(!page.calls.includes('act:files'), 'TikTok: the video never went in');
  // YouTube: Studio's upload window on an earlier upload's Details step (its video not shown yet) as the file box is found.
  const shown = studio({ publishes: true });
  const state = page.script.state!;
  page.script.state = (url) => ({ ...state(url), attached: 0, toast: null });
  const studioRead = page.read.bind(page);
  page.read = (query: ReadQuery) => {
    if (query.q === 'file-box') shown.step = 'details';
    return studioRead(query);
  };
  assert.ok(draftsOf(await finish(postToYouTube({ account: youtubeAccount, secrets: { profile: PROFILE }, text: 'Launch day', media: [video], settings: { title: 'Launch day', privacy: 'public', madeForKids: false, tags: [] } }, context())).catch((error) => error)), 'YouTube');
  assert.ok(!page.calls.includes('act:files'), 'YouTube: the video never went in');
  assert.equal(shown.pressedPublish, 0);
  // Instagram: the post window gone on to its next step (an earlier draft's crop) as the file box is found.
  const window = instagramWindow();
  const instagramRead = page.read.bind(page);
  page.read = (query: ReadQuery) => {
    if (query.q === 'file-box') window.step = 'media';
    return instagramRead(query);
  };
  assert.ok(draftsOf(await finish(postToInstagram({ account: instagramAccount, secrets: { profile: PROFILE }, text: 'Launch day', media: [picture] }, context())).catch((error) => error)), 'Instagram');
  assert.ok(!page.calls.includes('act:files'), 'Instagram: the pictures never went in');
});

test("LinkedIn and Threads: words of refusal after a toast that links, new after the click, are never \"didn't post it\": the site said it did something (round 11)", async () => {
  const dayBefore = Date.now() - 86_400_000;
  page = new StandIn();
  const linkedInBox = composerPage(toMe);
  const linkedInState = page.script.state!;
  page.script.state = (url) => ({ ...linkedInState(url), ...(linkedInBox.pressedWith ? { toast: { text: 'Post successful. View post', status: '', href: '', linked: true }, alerts: ['Something went wrong. Try again.'] } : {}) });
  page.script.articles = (url) => (new URL(url).pathname.startsWith('/in/pine/recent-activity') ? [article({ id: '7100000000000000000', handle: 'pine', text: 'An older post', postedAt: dayBefore })] : []);
  const linkedInOutcome = await finish(postToLinkedIn({ account: linkedIn9, secrets: { profile: PROFILE }, text: 'Launch day', media: [] }, context())).catch((error) => error);
  assert.ok(linkedInOutcome instanceof SocialSendError && linkedInOutcome.unsure === true && !/didn't post it/.test(linkedInOutcome.message), 'LinkedIn');
  page = new StandIn();
  page.userId = '5';
  const threadsBox = composerPage();
  const threadsState = page.script.state!;
  page.script.state = (url) => ({ ...threadsState(url), ...(threadsBox.pressedWith ? { toast: { text: 'Posted. View', status: '', href: '', linked: true }, alerts: ['Something went wrong. Try again.'] } : {}) });
  page.script.articles = (url) => (new URL(url).pathname === '/@pine' ? [article({ id: 'DOLD1', handle: 'pine', text: 'An older post', postedAt: dayBefore })] : []);
  const threadsOutcome = await finish(postToThreads({ account: threads9, secrets: { profile: PROFILE }, text: 'Launch day', media: [] }, context())).catch((error) => error);
  assert.ok(threadsOutcome instanceof SocialSendError && threadsOutcome.unsure === true && !/didn't post it/.test(threadsOutcome.message), 'Threads');
});

test("LinkedIn and Threads: a site's \"sent\" said again in an alert without its toast's link is never \"didn't post it\", even with a profile slow to show the post: it is found once it shows (round 11, the X audit's case on its siblings)", async () => {
  const dayBefore = Date.now() - 86_400_000;
  // LinkedIn: "Post successful. View post" with no address in its link, and "Post successful." in an alert.
  page = new StandIn();
  const linkedInBox = composerPage(toMe);
  const linkedInState = page.script.state!;
  let pressedAt = 0;
  page.script.state = (url) => ({ ...linkedInState(url), ...(linkedInBox.pressedWith ? { toast: { text: 'Post successful. View post', status: '', href: '', linked: true }, alerts: ['Post successful.'] } : {}) });
  const linkedInPress = page.script.press!;
  page.script.press = (target, key) => {
    linkedInPress(target, key);
    if (target === 'post') pressedAt ||= Date.now();
  };
  const made = () => (BigInt(pressedAt + 2000) << BigInt(22)).toString();
  // The activity page shows the post only a minute after the press.
  page.script.articles = (url) =>
    new URL(url).pathname.startsWith('/in/pine/recent-activity')
      ? [...(pressedAt && Date.now() - pressedAt > 60_000 ? [article({ id: made(), handle: 'pine', text: 'Launch day', postedAt: pressedAt + 2000 })] : []), article({ id: '7100000000000000000', handle: 'pine', text: 'An older post', postedAt: dayBefore })]
      : [];
  assert.deepEqual(await finish(postToLinkedIn({ account: linkedIn9, secrets: { profile: PROFILE }, text: 'Launch day', media: [] }, context())), { remoteId: made(), url: `https://www.linkedin.com/feed/update/urn:li:activity:${made()}/` });
  // Threads: "Posted. View" with no address, and "Posted." in an alert.
  page = new StandIn();
  page.userId = '5';
  const threadsBox = composerPage();
  const threadsState = page.script.state!;
  let threadsPressedAt = 0;
  page.script.state = (url) => ({ ...threadsState(url), ...(threadsBox.pressedWith ? { toast: { text: 'Posted. View', status: '', href: '', linked: true }, alerts: ['Posted.'] } : {}) });
  const threadsPress = page.script.press!;
  page.script.press = (target, key) => {
    threadsPress(target, key);
    if (target === 'post') threadsPressedAt ||= Date.now();
  };
  page.script.articles = (url) =>
    new URL(url).pathname === '/@pine'
      ? [...(threadsPressedAt && Date.now() - threadsPressedAt > 60_000 ? [article({ id: 'DNEW1', handle: 'pine', text: 'Launch day', postedAt: threadsPressedAt + 2000 })] : []), article({ id: 'DOLD1', handle: 'pine', text: 'An older post', postedAt: dayBefore })]
      : [];
  assert.deepEqual(await finish(postToThreads({ account: threads9, secrets: { profile: PROFILE }, text: 'Launch day', media: [] }, context())), { remoteId: 'DNEW1', url: 'https://www.threads.com/@pine/post/DNEW1' });
});
