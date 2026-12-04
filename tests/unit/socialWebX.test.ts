// X through the person's own signed-in x.com in a window of the app
// (src/lib/social/web): whole posts, replies, sign-ins and checks against a
// stand-in X window behind a stand-in Tauri. The window answers the reader's
// questions and takes the browser input the way social_web.rs does, and
// records every call, so the tests can say what ran in X's page and when.

import { after, beforeEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { x as rawConnector } from '@/lib/social/connectors/x';
import { SocialSendError, type ConnectorContext, type UploadFile } from '@/lib/social/connectors/types';
import type { Box, BoxTarget, PageArticle, PageState, ReadQuery, WebAction } from '@/lib/social/web/protocol';
import * as flows from '@/lib/social/web/x';
import { comparableWords, handleIn, plainWords } from '@/lib/social/web/x';
import { countIn, nameInTitle, shortCount, statusOf, timeOfId, viewsIn } from '@/lib/social/web/reader';
import { isProfile } from '@/lib/social/web/window';
import type { SocialAccount } from '@/lib/social/types';

const PROFILE = '0123456789abcdef0123456789abcdef';

// --- the clock ------------------------------------------------------------------------------
// The flows wait on X the way they wait on a real page (a quiet timeline is
// read for seconds), so each runs on a clock the test moves, a quarter of a
// second at a time, and a minute of X's takes no time.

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

// The flows, each run on the moving clock.
const publishInWindow = (...args: Parameters<typeof flows.publishInWindow>) => finish(flows.publishInWindow(...args));
const findInWindow = (...args: Parameters<typeof flows.findInWindow>) => finish(flows.findInWindow(...args));
const statsInWindow = (...args: Parameters<typeof flows.statsInWindow>) => finish(flows.statsInWindow(...args));
const repostInWindow = (...args: Parameters<typeof flows.repostInWindow>) => finish(flows.repostInWindow(...args));
const connectXInWindow = (...args: Parameters<typeof flows.connectXInWindow>) => finish(flows.connectXInWindow(...args));
const xConnector = { publish: (...args: Parameters<typeof rawConnector.publish>) => finish(rawConnector.publish(...args)) };

/** An id as X makes one now: the time in its top bits. */
const freshId = () => ((BigInt(Date.now()) - BigInt('1288834974657')) << BigInt(22)).toString();

test("X's 2026 page is read by its numbers and addresses, never by its words: ids carry their time, a row's label its views", () => {
  // From a real post on x.com (27 Nov 2026, 15:37:02 UTC).
  assert.equal(new Date(timeOfId('2126339525265760442')).toISOString(), '2026-11-27T15:37:02.958Z');
  assert.equal(timeOfId('20'), 0);
  assert.equal(viewsIn('36 replies, 237 reposts, 2436 likes, 2920 bookmarks, 90177 views'), 90177);
  assert.equal(viewsIn('9 views'), 9);
  assert.equal(viewsIn('1.234 vues'), 1234);
  assert.equal(viewsIn(''), undefined);
  assert.equal(countIn('2436 Likes. Like'), 2436);
  assert.equal(countIn('1,204 reposts. Repost'), 1204);
  assert.equal(countIn('Bookmark'), 0);
  assert.equal(shortCount('60.5M Followers'), 60_500_000);
  assert.equal(shortCount('44 Followers'), 44);
  assert.equal(nameInTitle('Pine Studio (@pinestudio) / X', 'pinestudio'), 'Pine Studio');
  assert.equal(nameInTitle('Home / X', 'pinestudio'), '');
  assert.equal(statusOf('/pinestudio/status/2126339525265760442/analytics'), '2126339525265760442');
  assert.equal(handleIn('https://x.com/pinestudio'), 'pinestudio');
  assert.equal(handleIn('https://x.com/home'), '');
  assert.equal(handleIn('https://x.com/i/user/123456789'), '');
  assert.equal(handleIn('https://x.com/pinestudio/status/1'), '');
});

test("words compare the way X's post box and its timeline show them", () => {
  assert.equal(plainWords('Hello\u00a0world  \r\nsecond line \n\n'), 'Hello world\nsecond line');
  assert.equal(comparableWords('Pebble is out 🎉 https://example.com/pebble?x=1 now'), 'pebble is out 🎉 now');
  assert.equal(comparableWords('Pebble is out 🎉 example.com/pebble… now'), 'pebble is out 🎉 now');
  assert.equal(comparableWords('https://example.com/only-a-link'), '');
});

// --- a stand-in X window behind a stand-in Tauri -----------------------------------------

/** The exact place of the post box's own file box on the stand-in page. */
const FILE_BOX_PATH = 'html > body:nth-child(2) > div:nth-child(1) > div:nth-child(3) > input:nth-child(2)';

/** Where the stand-in page draws what the app presses. */
const SPOTS: Partial<Record<BoxTarget, [number, number]>> = { editor: [500, 300], post: [800, 600], reply: [100, 400], repost: [200, 400], 'repost-confirm': [300, 450] };
/** The first item of a menu another post's Repost button left open (round 9): its Undo repost. */
const OTHER_MENU_ITEM: [number, number] = [320, 700];

class StandInX {
  open = false;
  visible = false;
  url = '';
  /** The cookies: a session, and whose. */
  session = true;
  userId = '42';
  handle = 'pebble';
  locked = false;
  composer = false;
  inDialog = false;
  focused = false;
  text = '';
  attached = 0;
  uploading = 0;
  toast: PageState['toast'] = null;
  alerts: string[] = [];
  /** The id of the post the last press of Post made. */
  lastPost = '';
  /** How many reads after a page change still see the page before, as a real window does while the new one loads. */
  lag = 0;
  private behind: { url: string; since: number; timeline: PageArticle[]; reads: number } | null = null;
  /** The document the window shows, as its performance.timeOrigin: a new one with every address it's sent to. */
  since = 0;
  /** Whether x.com/i/user/<id> goes on to the profile. */
  resolves = true;
  /** What typing does: it goes in, or the box ignores it. */
  takesText = true;
  pressed = 0;
  /** What pressing Post does: by default, X makes the post and says so with a link. */
  onPost: (page: StandInX) => void = (page) => {
    page.composer = false;
    page.inDialog = false;
    page.lastPost = freshId();
    page.toast = { text: 'Your post was sent. View', status: page.lastPost, href: `/pebble/status/${page.lastPost}` };
  };
  /** Called when the sign-in page loads. */
  onSignInPage: (page: StandInX) => void = () => undefined;
  timeline: PageArticle[] = [];
  /** What the Replies tab lists, when it differs from the Posts tab: on X in 2026 it lists replies only. */
  replies: PageArticle[] | null = null;
  /** The Replies tab a page at a time, each scroll showing one more. */
  repliesPages: PageArticle[][] | null = null;
  /** The Posts tab a page at a time, the same way. */
  postsPages: PageArticle[][] | null = null;
  /** Words an earlier draft left, which X shows in the post box when it opens. */
  draft = '';
  /** Whether the page is scrolled to its end: a short page is, one a dialog keeps from moving isn't. */
  atBottom = true;
  /** Whether a dialog shows over the page (PageState.covered). */
  dialog = false;
  scrolls = 0;
  /** How long the page a scroll brings takes to show, and whether X's spinner shows below the list meanwhile. */
  pageDelay = 0;
  spinner = false;
  /** The tab ('' for Posts, '/with_replies') whose spinner shows for as long as the test runs: X still loading it. */
  loadingTab: string | null = null;
  /** Whether the page says if X is loading more (PageState.loadingMore), as the reader's dispatcher always does. */
  saysLoading = true;
  /** From which read on the page answers nothing for its posts (between two documents, or busy). */
  articlesSilentAfter = Infinity;
  private articleReads = 0;
  private scrolledAt: number[] = [];
  /** The pages the scrolls so far have brought in. */
  private pagesIn(): number {
    return this.scrolledAt.filter((at) => Date.now() - at >= this.pageDelay).length;
  }
  staged = new Map<string, { name: string; bytes: Uint8Array }>();
  calls: string[] = [];

  navigate(url: string) {
    // Until the new page takes over, the window still shows the old one.
    if (this.lag > 0 && this.url) this.behind = this.behind ? { ...this.behind, reads: this.lag } : { url: this.url, since: this.since, timeline: this.timeline, reads: this.lag };
    this.since += 1;
    this.url = url;
    this.composer = false;
    this.inDialog = false;
    this.text = '';
    this.attached = 0;
    this.toast = null;
    this.scrolls = 0;
    this.scrolledAt = [];
    const path = new URL(url).pathname;
    // X sends a user id's address on to the profile, as the page's own address.
    if (/^\/i\/user\/\d+$/.test(path) && this.session) {
      if (this.resolves) this.url = `https://x.com/${this.handle}`;
      return;
    }
    if (path === '/i/flow/login') {
      this.onSignInPage(this);
      return;
    }
    if (path === '/compose/post' && this.session) {
      this.composer = true;
      this.inDialog = true;
      this.text = this.draft;
      this.attached = this.draftFiles;
    }
    // A post's own page: the post, and its reply box under it.
    const status = /^\/i\/status\/(\d+)$/.exec(path);
    if (status && this.session) {
      this.composer = true;
      this.timeline = [{ id: status[1], handle: this.handle, text: 'The post replied under', links: [], postedAt: Date.now() - 60_000, replies: 0, reposts: 0, likes: 0, reposted: false, pinned: false, ...(this.repostable === undefined ? {} : { repostable: this.repostable }) }];
    }
  }

  /** Whether the page marks a post's Repost button as one that reposts (PageArticle.repostable); unset, it doesn't say. */
  repostable: boolean | undefined = undefined;
  /** The Repost menu is open, and how many times its Repost was clicked, and its Undo repost. */
  menu = false;
  reposts = 0;
  undos = 0;
  /**
   * Another post's Repost menu, left open (round 9): its first item is Undo repost of that post, and while it is
   * open a press of this post's Repost opens nothing (X's open menu takes the click). How many times its Undo
   * repost was pressed.
   */
  otherMenu = false;
  otherUndos = 0;
  /** Pictures an earlier draft left in the post box when it opens (round 9). */
  draftFiles = 0;
  /** Files put in the box that X drops: the box shows none of them (round 9). */
  drops = false;
  /** The timeline as each read finds it, when it changes from read to read (round 9): else `timeline`. */
  listing: (() => PageArticle[]) | null = null;

  /** Something of X's over the page, so presses at the covered spot land on it. */
  covered: BoxTarget | null = null;

  articleShown(id?: string) {
    return /\/i\/status\/(\d+)/.exec(this.url)?.[1] === id;
  }

  state(): PageState {
    if (this.uploading > 0) this.uploading -= 1;
    if (this.behind) {
      const old = this.behind;
      old.reads -= 1;
      if (old.reads <= 0) this.behind = null;
      return { ...this.fresh(), url: old.url, since: old.since };
    }
    return this.fresh();
  }

  private fresh(): PageState {
    const signInPage = new URL(this.url).pathname === '/i/flow/login';
    return {
      url: this.url,
      since: this.since,
      ready: 'complete',
      visibility: 'visible',
      automated: false,
      signedIn: this.session && !signInPage ? true : signInPage ? false : null,
      handle: this.session && !signInPage ? this.handle : '',
      locked: this.locked,
      composer: this.composer,
      inDialog: this.inDialog,
      text: this.text,
      postButton: this.composer ? (this.uploading === 0 && (this.text.trim() || this.attached > 0) ? 'enabled' : 'disabled') : null,
      attached: this.attached,
      uploading: this.uploading > 0,
      alerts: this.alerts,
      toast: this.toast,
      width: 1000,
      height: 760,
      ...(this.saysLoading ? { loadingMore: (this.loadingTab !== null && (new URL(this.url).pathname.endsWith('/with_replies') ? '/with_replies' : '') === this.loadingTab) || (this.spinner && this.scrolledAt.length > this.pagesIn()) } : {}),
      atBottom: this.atBottom,
      covered: this.dialog,
      menus: (this.menu ? 1 : 0) + (this.otherMenu ? 1 : 0),
    };
  }

  box(target: BoxTarget, id?: string): Box {
    if (target === 'repost-confirm') {
      // Asked for a post (as reader/x.ts answers since round 9): the item of the one menu open, which that post's
      // button opened. Asked for none (as it answered before): the first item of the last menu open, whoever's it is.
      const shown = /\/i\/status\/(\d+)/.exec(this.url)?.[1];
      if (id !== undefined) return { found: this.menu && !this.otherMenu && this.articleShown(id), x: SPOTS['repost-confirm']![0], y: SPOTS['repost-confirm']![1], width: 40, height: 20, inView: true, clear: this.covered !== target };
      if (this.menu && this.articleShown(shown)) return { found: true, x: SPOTS['repost-confirm']![0], y: SPOTS['repost-confirm']![1], width: 40, height: 20, inView: true, clear: this.covered !== target };
      return { found: this.otherMenu, x: OTHER_MENU_ITEM[0], y: OTHER_MENU_ITEM[1], width: 40, height: 20, inView: true, clear: true };
    }
    const there = (target === 'editor' || target === 'post') ? this.composer : target === 'reply' || target === 'repost' ? this.articleShown(id) : false;
    const [x, y] = SPOTS[target] ?? [0, 0];
    return { found: !!there, x, y, width: 40, height: 20, inView: true, clear: this.covered !== target };
  }

  read(query: ReadQuery): unknown {
    this.calls.push(`read:${query.q}${query.q === 'box' ? `:${query.target}` : ''}`);
    switch (query.q) {
      case 'state':
        return this.state();
      case 'box':
        return this.box(query.target, query.id);
      case 'articles':
        this.articleReads += 1;
        if (this.articleReads > this.articlesSilentAfter) return null;
        // A window still on the page before shows that page's posts: someone else's, on the home feed.
        if (this.behind) return this.behind.timeline;
        if (this.repliesPages && new URL(this.url).pathname.endsWith('/with_replies')) return this.repliesPages.slice(0, this.pagesIn() + 1).flat();
        if (this.replies && new URL(this.url).pathname.endsWith('/with_replies')) return this.replies;
        if (this.postsPages && /^\/[A-Za-z0-9_]+$/.test(new URL(this.url).pathname)) return this.postsPages.slice(0, this.pagesIn() + 1).flat();
        if (this.listing && /^\/[A-Za-z0-9_]+$/.test(new URL(this.url).pathname)) return this.listing();
        return /\/(i\/status\/\d+|[A-Za-z0-9_]+(\/with_replies)?)$/.test(new URL(this.url).pathname) ? this.timeline : [];
      case 'file-box':
        // With the page as that same read finds it, as reader.ts answers since round 11.
        return { selector: this.composer ? FILE_BOX_PATH : '', state: this.state() };
      case 'profile':
        return { found: true, name: 'Pebble Notes', avatar: 'https://pbs.twimg.com/a_400x400.jpg', followers: 310 };
      case 'me':
        return { handle: this.handle, name: 'Pebble Notes', avatar: 'https://pbs.twimg.com/a_400x400.jpg' };
    }
  }

  act(action: WebAction) {
    this.calls.push(`act:${action.do}`);
    switch (action.do) {
      case 'click': {
        if (this.otherMenu && action.x === OTHER_MENU_ITEM[0] && action.y === OTHER_MENU_ITEM[1]) {
          // Undo repost, of the post whose menu it is.
          this.otherUndos += 1;
          this.otherMenu = false;
          break;
        }
        const hit = (Object.entries(SPOTS) as Array<[BoxTarget, [number, number]]>).find(([, [x, y]]) => x === action.x && y === action.y)?.[0];
        if (hit === 'editor') this.focused = true;
        if (hit === 'post' && this.state().postButton === 'enabled') {
          this.pressed += 1;
          this.onPost(this);
        }
        if (hit === 'reply') {
          this.composer = true;
          this.inDialog = true;
        }
        // Another post's menu left open takes the click: this post's menu doesn't open.
        if (hit === 'repost' && !this.otherMenu) this.menu = true;
        if (hit === 'repost-confirm' && this.menu) {
          this.menu = false;
          // On a post X marks as reposted, the menu's first item is Undo repost.
          if (this.timeline.some((article) => article.reposted)) {
            this.undos += 1;
            this.timeline = this.timeline.map((article) => ({ ...article, reposted: false }));
          } else {
            this.reposts += 1;
            this.timeline = this.timeline.map((article) => ({ ...article, reposted: true }));
          }
        }
        break;
      }
      case 'text':
        if (this.focused && this.takesText) this.text += action.text;
        break;
      case 'key':
        if (action.key === 'backspace') this.text = '';
        break;
      case 'wheel':
        this.scrolls += 1;
        this.scrolledAt.push(Date.now());
        break;
      case 'files':
        // The post box's own file box, by its exact place, never just the first one on the page.
        assert.equal(action.selector, FILE_BOX_PATH);
        assert.ok(action.paths.every((path) => this.staged.has(path)), 'only staged files go into the page');
        // Added to what the box holds (a draft's pictures stay), unless X drops them.
        if (!this.drops) this.attached += action.paths.length;
        this.uploading = 2;
        break;
      default:
        break;
    }
  }
}

let page = new StandInX();
const callbacks = new Map<number, (message: unknown) => void>();
let nextCallback = 1;
const commands: Array<{ name: string; args?: unknown }> = [];

function emit(payload: unknown) {
  for (const callback of callbacks.values()) callback({ event: 'abs-social-web', id: 0, payload });
}

const tauri = {
  transformCallback(callback: (message: unknown) => void) {
    const id = nextCallback++;
    callbacks.set(id, callback);
    return id;
  },
  async invoke(name: string, args: Record<string, unknown> | Uint8Array = {}, options?: { headers?: Record<string, string> }) {
    commands.push({ name, args });
    const named = args as Record<string, unknown>;
    switch (name) {
      case 'plugin:event|listen':
        return 1;
      case 'abs_social_web_open':
        page.open = true;
        page.visible = page.visible || named.show === true;
        page.navigate(String(named.url));
        return null;
      case 'abs_social_web_info':
        return { open: page.open, visible: page.open && page.visible, url: page.open ? page.url : null };
      case 'abs_social_web_close':
      case 'abs_social_web_forget':
        if (page.open) {
          page.open = false;
          page.visible = false;
          emit({ type: 'closed', profile: named.profile });
        }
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
      case 'abs_social_web_stage': {
        const path = `C:/staged/${page.staged.size + 1}-${options?.headers?.['x-osg-name']}`;
        page.staged.set(path, { name: String(options?.headers?.['x-osg-name']), bytes: args as Uint8Array });
        return path;
      }
      case 'abs_social_web_unstage':
        page.calls.push('unstage');
        return null;
      case 'abs_social_web_show':
        page.visible = named.show === true;
        return null;
      default:
        throw new Error(`unknown command ${name}`);
    }
  },
};

const windowDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'window');
Object.defineProperty(globalThis, 'window', { value: { __TAURI_INTERNALS__: tauri }, configurable: true });
after(() => {
  mock.timers.reset();
  if (windowDescriptor) Object.defineProperty(globalThis, 'window', windowDescriptor);
  else Reflect.deleteProperty(globalThis, 'window');
});

// The page's own storage, where a connect that stopped after the sign-in keeps the window for the next try.
const stored = new Map<string, string>();
Object.defineProperty(globalThis, 'localStorage', {
  value: { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => stored.set(key, value), removeItem: (key: string) => stored.delete(key) },
  configurable: true,
});

beforeEach(() => {
  clock += 3_600_000;
  mock.timers.reset();
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: clock });
  page = new StandInX();
  commands.length = 0;
  stored.clear();
});

const account = (details: Record<string, string> = { auth: 'browser', userId: '42' }): SocialAccount => ({
  id: 'acct_x',
  workspaceId: 'ws',
  network: 'x',
  remoteId: '42',
  handle: 'pebble',
  name: 'Pebble Notes',
  details,
  status: 'ok',
  connectedAt: 0,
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

const picture = (bytes: number): UploadFile => ({
  blob: new Blob([new Uint8Array(bytes).map((_, index) => index % 251)], { type: 'image/png' }),
  type: 'image/png',
  name: 'shot.png',
  kind: 'image',
  width: 1290,
  height: 2796,
});

const opened = () => commands.filter((command) => command.name === 'abs_social_web_open').map((command) => [(command.args as Record<string, unknown>).url, (command.args as Record<string, unknown>).show]);
const post = (request: Partial<Parameters<typeof publishInWindow>[0]> = {}, ctx = context(), replyTo?: string) =>
  publishInWindow({ account: account(), secrets: { profile: PROFILE }, text: 'Pebble Notes turns voice memos into notes.\nTry it today.', media: [], ...request }, ctx, replyTo);

test('a post goes out from a hidden window: a click in the box, the words typed, the picture in X\'s own file box, one press of Post, and the id from X\'s link', async () => {
  const ctx = context();
  const image = picture(2_200_000);
  const published = await post({ media: [image] }, ctx);
  assert.deepEqual(published, { remoteId: page.lastPost, url: `https://x.com/pebble/status/${page.lastPost}` });
  assert.deepEqual(opened(), [['https://x.com/compose/post', false]]);
  assert.equal(page.pressed, 1);
  assert.equal(ctx.sending, 1);
  // The picture was staged whole, under a plain name with its type, for the file box.
  const [[path, staged]] = [...page.staged.entries()];
  assert.match(path, /1-image\.png$/);
  assert.deepEqual(Buffer.from(staged.bytes), Buffer.from(await image.blob.arrayBuffer()));
  // The sign-in was checked by cookie first, the staged files were deleted, and the window closed.
  assert.ok(page.calls.indexOf('cookies') >= 0 && page.calls.indexOf('cookies') < page.calls.findIndex((call) => call.startsWith('act:')), 'the sign-in is checked before anything is clicked or typed');
  assert.ok(page.calls.includes('unstage'));
  assert.equal(page.open, false);
});

test('Post is pressed only once the time it was pressed is written down, however long that takes', async () => {
  let pressedWhenWritten = -1;
  const ctx = context({
    createSending: async () => {
      // A slow disk: the time takes five seconds to write.
      await new Promise<void>((resolve) => setTimeout(resolve, 5000));
      pressedWhenWritten = page.pressed;
    },
  });
  const published = await post({}, ctx);
  assert.equal(published.remoteId, page.lastPost);
  assert.equal(pressedWhenWritten, 0, 'Post was pressed before the time was written');
  assert.equal(page.pressed, 1);
});

test("words X's box doesn't take never post", async () => {
  page.takesText = false;
  await assert.rejects(post(), (error: SocialSendError) => error.retry && !error.unsure && /didn't take the words/.test(error.message));
  assert.equal(page.pressed, 0);
});

test("X saying no and keeping the post box is a plain failure with X's words once the timeline shows the post isn't there; a timeline that can't say leaves it unsure (round 9)", async () => {
  // The timeline reaches back past the press without the post: X didn't post it, in its own words.
  page.timeline = [{ id: '1800000000000000000', handle: 'pebble', text: 'An old one', links: [], postedAt: Date.now() - 86_400_000, replies: 0, reposts: 0, likes: 0, reposted: false, pinned: false }];
  page.onPost = (stand) => {
    stand.toast = { text: 'Whoops! You already said that.', status: '', href: '' };
  };
  await assert.rejects(post(), (error: SocialSendError) => !error.unsure && error.message === "X didn't post it: Whoops! You already said that.");
  // The same words with a timeline that shows nothing (X failed to fill it, or the account has no posts): it may be there.
  page = new StandInX();
  page.onPost = (stand) => {
    stand.toast = { text: 'Whoops! You already said that.', status: '', href: '' };
  };
  await assert.rejects(post(), (error: SocialSendError) => error.unsure === true && /X said "Whoops! You already said that\." and the app couldn't tell/.test(error.message));
});

test('once Post is pressed, a window that closes before X answers leaves the post unsure', async () => {
  page.onPost = (stand) => {
    setTimeout(() => {
      stand.open = false;
      emit({ type: 'closed', profile: PROFILE });
    }, 50);
  };
  await assert.rejects(post(), (error: SocialSendError) => error.unsure === true);
});

test("a post box that closes with no link is looked for on the timeline: found is posted, and not found is unsure", async () => {
  const pressedAround = Date.now();
  page.onPost = (stand) => {
    stand.composer = false;
    stand.inDialog = false;
    stand.timeline = [
      { id: '1900000000000000009', handle: 'pebble', text: 'Pebble Notes turns voice memos into notes.\nTry it today.', links: [], postedAt: pressedAround + 1000, replies: 0, reposts: 0, likes: 0, reposted: false, pinned: false },
      { id: '1800000000000000000', handle: 'pebble', text: 'An old one', links: [], postedAt: pressedAround - 86_400_000, replies: 0, reposts: 0, likes: 0, reposted: false, pinned: false },
    ];
  };
  assert.equal((await post()).remoteId, '1900000000000000009');
  page = new StandInX();
  page.onPost = (stand) => {
    stand.composer = false;
    stand.inDialog = false;
    stand.timeline = [{ id: '1800000000000000000', handle: 'pebble', text: 'An old one', links: [], postedAt: pressedAround - 86_400_000, replies: 0, reposts: 0, likes: 0, reposted: false, pinned: false }];
  };
  await assert.rejects(post(), (error: SocialSendError) => error.unsure === true);
});

test('a window signed out, signed in as someone else, or locked asks for a sign-in and presses nothing', async () => {
  page.session = false;
  await assert.rejects(post(), (error: SocialSendError) => error.signIn && /signed @pebble out/.test(error.message));
  page = new StandInX();
  page.userId = '77';
  await assert.rejects(post(), (error: SocialSendError) => error.signIn && /another account/.test(error.message));
  page = new StandInX();
  page.locked = true;
  await assert.rejects(post(), (error: SocialSendError) => error.signIn && /check the account/.test(error.message));
  assert.equal(page.pressed, 0);
  await assert.rejects(publishInWindow({ account: account(), secrets: {}, text: 'Hi', media: [] }, context()), (error: SocialSendError) => error.signIn);
});

test("a follow-up is written in the reply box under the post on its own page", async () => {
  page.onPost = (stand) => {
    stand.text = '';
    stand.lastPost = freshId();
    stand.toast = { text: 'Your post was sent. View', status: stand.lastPost, href: `/pebble/status/${stand.lastPost}` };
  };
  const published = await post({ text: 'And a follow-up' }, context(), '1900000000000000001');
  assert.equal(published.remoteId, page.lastPost);
  assert.deepEqual(opened(), [['https://x.com/i/status/1900000000000000001', false]]);
  assert.equal(page.inDialog, false);
  assert.equal(page.pressed, 1);
});

test("a reply box that empties without a link is looked for on the timeline", async () => {
  const pressedAround = Date.now();
  page.onPost = (stand) => {
    stand.text = '';
    // The timeline the app reads next has the reply.
    setTimeout(() => {
      stand.timeline = [{ id: '1900000000000000003', handle: 'pebble', text: 'And a follow-up', links: [], postedAt: pressedAround + 500, replies: 0, reposts: 0, likes: 0, reposted: false, pinned: false }];
    }, 0);
  };
  const realNavigate = page.navigate.bind(page);
  page.navigate = (url: string) => {
    const kept = page.timeline;
    realNavigate(url);
    if (url.endsWith('/with_replies')) page.timeline = kept;
  };
  const published = await post({ text: 'And a follow-up' }, context(), '1900000000000000001');
  assert.equal(published.remoteId, '1900000000000000003');
});

test("a Post button under something of X's (a cookie banner) is never clicked", async () => {
  page.covered = 'post';
  await assert.rejects(post(), (error: SocialSendError) => error.retry && !error.unsure && /covers its Post button/.test(error.message));
  assert.equal(page.pressed, 0);
});

test('the X connector posts through the window for an account signed in on x.com, and through the API otherwise', async () => {
  const ctx = context();
  const published = await xConnector.publish({ account: account(), secrets: { profile: PROFILE }, kind: 'post', text: 'Through the window', media: [], settings: { replySettings: 'everyone', communityUrl: '' } }, ctx);
  assert.equal(published.remoteId, page.lastPost);
  commands.length = 0;
  await assert.rejects(xConnector.publish({ account: account({ auth: 'keys', userId: '42' }), secrets: { apiKey: 'a', apiSecret: 'b', accessToken: 'c', accessSecret: 'd' }, kind: 'post', text: 'Through the API', media: [], settings: { replySettings: 'everyone', communityUrl: '' } }, ctx));
  assert.equal(commands.length, 0);
});

test("signing in: a visible window on X's sign-in page, nothing read from the page until the cookies say the person is in, then the account", async () => {
  page.session = false;
  page.onSignInPage = (stand) => {
    setTimeout(() => {
      stand.session = true;
      stand.navigate('https://x.com/home');
    }, 2000);
  };
  const connected = await connectXInWindow(context());
  assert.deepEqual(opened()[0], ['https://x.com/i/flow/login', true]);
  // While the person signed in, the app only looked at the cookies.
  const firstRead = page.calls.findIndex((call) => call.startsWith('read:') || call.startsWith('act:'));
  assert.ok(page.calls.slice(0, firstRead).length >= 2 && page.calls.slice(0, firstRead).every((call) => call === 'cookies'));
  assert.equal(connected.remoteId, '42');
  assert.equal(connected.handle, 'pebble');
  assert.equal(connected.name, 'Pebble Notes');
  assert.equal(connected.avatar, 'https://pbs.twimg.com/a_400x400.jpg');
  assert.deepEqual(connected.details, { auth: 'browser', userId: '42' });
  assert.ok(isProfile(connected.secrets.profile));
  assert.deepEqual(Object.keys(connected.secrets), ['profile']);
  assert.equal(page.open, false);
});

test("a sign-in that worked is never thrown away: when naming the account fails, the next try uses the same window without asking again", async () => {
  page.session = false;
  page.resolves = false;
  page.onSignInPage = (stand) => {
    setTimeout(() => {
      stand.session = true;
      stand.navigate('https://x.com/home');
    }, 300);
  };
  await assert.rejects(connectXInWindow(context()), (error: Error) => /still signed in, so it won't ask again/.test(error.message));
  assert.equal(commands.some((command) => command.name === 'abs_social_web_forget'), false);
  const kept = (commands.find((command) => command.name === 'abs_social_web_open')?.args as Record<string, unknown>).profile;
  // The next try: the same window, at X's home page, signed in already, so it never comes up in front of the person.
  commands.length = 0;
  page.resolves = true;
  const connected = await connectXInWindow(context());
  assert.equal(connected.secrets.profile, kept);
  assert.deepEqual(opened()[0], ['https://x.com/home', false]);
  assert.equal(opened().some(([url]) => url === 'https://x.com/i/flow/login'), false);
  assert.equal(connected.handle, 'pebble');
  // Connected: nothing is kept for a next try.
  assert.equal(stored.size, 0);
});

test('a sign-in stopped before the person is in deletes the new profile, and one closed by the person says so', async () => {
  page.session = false;
  const stop = new AbortController();
  const waiting = connectXInWindow(context({ signal: stop.signal }));
  setTimeout(() => stop.abort(), 300);
  await assert.rejects(waiting, /Stopped/);
  assert.ok(commands.some((command) => command.name === 'abs_social_web_forget'));
  page = new StandInX();
  page.session = false;
  page.onSignInPage = (stand) => {
    setTimeout(() => {
      stand.open = false;
      emit({ type: 'closed', profile: 'whatever' });
    }, 300);
  };
  await assert.rejects(connectXInWindow(context()), (error: Error) => error.message === 'The X window was closed before you signed in');
});

test('Check again finds the post by its words, says "not there" only when it looked back far enough, and else "unknown"', async () => {
  const sentAt = Date.now() - 10 * 60_000;
  const made = (id: string, text: string, at: number, pinned = false): PageArticle => ({ id, handle: 'pebble', text, links: [], postedAt: at, replies: 0, reposts: 0, likes: 0, reposted: false, pinned });
  page.timeline = [made('1700000000000000000', 'Pinned and old', sentAt - 9e9, true), made('1900000000000000005', 'Something else', sentAt + 60_000), made('1900000000000000004', 'Pebble Notes is out 🎉 example.com/pebble…', sentAt + 5_000), made('1890000000000000000', 'Old post', sentAt - 3 * 3_600_000)];
  assert.deepEqual(await findInWindow(account(), { profile: PROFILE }, 'Pebble Notes is out 🎉 https://example.com/pebble', sentAt, context()), { remoteId: '1900000000000000004', url: 'https://x.com/pebble/status/1900000000000000004' });
  assert.equal(await findInWindow(account(), { profile: PROFILE }, 'Never posted', sentAt, context()), null);
  // Only a pinned old post and newer ones: the timeline didn't reach back to the send.
  page.timeline = [made('1700000000000000000', 'Pinned and old', sentAt - 9e9, true), made('1900000000000000005', 'Something else', sentAt + 60_000)];
  assert.equal(await findInWindow(account(), { profile: PROFILE }, 'Never posted', sentAt, context()), 'unknown');
  assert.equal(await findInWindow(account(), { profile: PROFILE }, 'https://example.com/only-a-link', sentAt, context()), 'unknown');
  // A post is looked for on Posts, where it shows: Replies is never read for it.
  assert.deepEqual(opened().at(-1), ['https://x.com/pebble', false]);
  assert.ok(!opened().some(([url]) => String(url).endsWith('/with_replies')));
});

test("Check again waits for the window to reach the timeline: a page still showing the home feed never answers \"not there\"", async () => {
  const sentAt = Date.now() - 10 * 60_000;
  const made = (id: string, handle: string, text: string, at: number): PageArticle => ({ id, handle, text, links: [], postedAt: at, replies: 0, reposts: 0, likes: 0, reposted: false, pinned: false });
  // The home feed: other people's posts, old enough to look like the timeline reached back.
  page.timeline = [made('1800000000000000001', 'someone', 'A post on the home feed', sentAt - 86_400_000)];
  page.url = 'https://x.com/home';
  page.open = true;
  page.lag = 4;
  const realNavigate = page.navigate.bind(page);
  page.navigate = (url: string) => {
    realNavigate(url);
    if (new URL(url).pathname === '/pebble') page.timeline = [made('1900000000000000004', 'pebble', 'Pebble Notes is out', sentAt + 5_000), made('1890000000000000000', 'pebble', 'Old post', sentAt - 3 * 3_600_000)];
  };
  assert.deepEqual(await findInWindow(account(), { profile: PROFILE }, 'Pebble Notes is out', sentAt, context()), { remoteId: '1900000000000000004', url: 'https://x.com/pebble/status/1900000000000000004' });
});

test('Check again reads the Posts tab, where a post shows: a reply with the same words is never taken for it, and "not there" needs Posts to reach back', async () => {
  const sentAt = Date.now() - 10 * 60_000;
  const made = (id: string, handle: string, text: string, at: number): PageArticle => ({ id, handle, text, links: [], postedAt: at, replies: 0, reposts: 0, likes: 0, reposted: false, pinned: false });
  // As on x.com in December 2026: the new post on Posts; Replies has only replies, around someone else's posts.
  page.timeline = [made('2128079454455144679', 'pebble', 'Test post. Please ignore', sentAt + 5_000), made('2122239362004078965', 'pebble', 'An older post', sentAt - 86_400_000)];
  page.replies = [made('2126316020201566593', 'midudev', 'Someone else', sentAt - 5 * 86_400_000), made('2126339525265760442', 'pebble', 'An older reply', sentAt - 4 * 86_400_000)];
  assert.deepEqual(await findInWindow(account(), { profile: PROFILE }, 'Test post. Please ignore', sentAt, context()), { remoteId: '2128079454455144679', url: 'https://x.com/pebble/status/2128079454455144679' });
  // A reply made since with the same words: a reply, never the post sent, so the post is still the one.
  page.replies = [made('2128079454455144681', 'pebble', 'Test post. Please ignore', sentAt + 7_000)];
  assert.deepEqual(await findInWindow(account(), { profile: PROFILE }, 'Test post. Please ignore', sentAt, context()), { remoteId: '2128079454455144679', url: 'https://x.com/pebble/status/2128079454455144679' });
  // Posts reaches back past the send without it: not there, whatever Replies shows.
  page.replies = [made('2128079454455144680', 'pebble', 'A newer reply', sentAt + 9_000)];
  assert.equal(await findInWindow(account(), { profile: PROFILE }, 'Never posted', sentAt, context()), null);
  // Posts shows only newer posts: not finding it proves nothing.
  page.timeline = [made('2128079454455144679', 'pebble', 'Test post. Please ignore', sentAt + 5_000)];
  page.atBottom = false;
  assert.equal(await findInWindow(account(), { profile: PROFILE }, 'Never posted', sentAt, context()), 'unknown');
  assert.ok(!opened().some(([url]) => String(url).endsWith('/with_replies')));
});

test('Check again never takes an earlier post that differs only by its link, and never picks between two that would both do', async () => {
  const sentAt = Date.now() - 10 * 60_000;
  const made = (id: string, text: string, at: number): PageArticle => ({ id, handle: 'pebble', text, links: [], postedAt: at, replies: 0, reposts: 0, likes: 0, reposted: false, pinned: false });
  const old = made('1890000000000000000', 'Old post', sentAt - 3 * 3_600_000);
  // A post made a few seconds before Post was pressed, with the same words and another link.
  page.timeline = [made('1900000000000000001', 'Pebble 2.0 is out example.com/v1', sentAt - 10_000), old];
  page.replies = [old];
  assert.equal(await findInWindow(account(), { profile: PROFILE }, 'Pebble 2.0 is out https://example.com/v2', sentAt, context()), null);
  // Nor is a post with a link the one without.
  assert.equal(await findInWindow(account(), { profile: PROFILE }, 'Pebble 2.0 is out', sentAt, context()), null);
  // Two of the account's own posts since the send would both do: which one is the app's can't be told.
  page.timeline = [made('1900000000000000003', 'Same words', sentAt + 5_000), made('1900000000000000002', 'Same words', sentAt + 2_000), old];
  assert.equal(await findInWindow(account(), { profile: PROFILE }, 'Same words', sentAt, context()), 'unknown');
});

test('"not there" needs the account\'s own posts to reach back: an older post by someone else (a repost) on Posts proves nothing', async () => {
  const sentAt = Date.now() - 10 * 60_000;
  const made = (id: string, handle: string, text: string, at: number): PageArticle => ({ id, handle, text, links: [], postedAt: at, replies: 0, reposts: 0, likes: 0, reposted: false, pinned: false });
  // Posts as far as it loaded: a newer post of the account's, and someone else's post from before the send it reposted.
  page.timeline = [made('2128079454455144680', 'pebble', 'A newer post', sentAt + 9_000), made('2126316020201566593', 'midudev', 'Someone else', sentAt - 5 * 86_400_000)];
  page.atBottom = false;
  assert.equal(await findInWindow(account(), { profile: PROFILE }, 'Never posted', sentAt, context()), 'unknown');
});

/** A follow-up whose reply box empties without X's link: X's Replies tab is read for it, a page at a time. */
function followUpTo(pages: PageArticle[][]) {
  page.onPost = (stand) => {
    stand.text = '';
  };
  page.repliesPages = pages;
}

test("a follow-up below an older post of the account's own that it answers is still read: the scan of Replies goes a page past where the list seems to reach back", async () => {
  const sentAt = Date.now();
  const made = (id: string, text: string, at: number): PageArticle => ({ id, handle: 'pebble', text, links: [], postedAt: at, replies: 0, reposts: 0, likes: 0, reposted: false, pinned: false });
  // Replies: its first page ends on the account's own older post the new follow-up answers; the follow-up is below it.
  followUpTo([
    [made('2122239362004078970', 'The thread it answers', sentAt - 2 * 86_400_000)],
    [made('2128079454455144690', 'Part two of the thread', sentAt + 5_000), made('2120000000000000000', 'An older reply', sentAt - 3 * 86_400_000)],
  ]);
  assert.equal((await post({ text: 'Part two of the thread' }, context(), '2122239362004078970')).remoteId, '2128079454455144690');
  assert.deepEqual(opened().at(-1), ['https://x.com/pebble/with_replies', false]);
});

test("a page of the timeline that takes seconds to show is waited for: two seconds after the scroll, longer while X's spinner shows", async () => {
  const sentAt = Date.now() - 10 * 60_000;
  const made = (id: string, text: string, at: number): PageArticle => ({ id, handle: 'pebble', text, links: [], postedAt: at, replies: 0, reposts: 0, likes: 0, reposted: false, pinned: false });
  // Posts: its first page holds only a newer post; the post and an older one come with the next.
  const pages = () => [
    [made('2128079454455144691', 'A newer post', sentAt + 9_000)],
    [made('2128079454455144690', 'Launch day is here', sentAt + 5_000), made('2120000000000000000', 'An older post', sentAt - 3 * 86_400_000)],
  ];
  page.postsPages = pages();
  page.pageDelay = 2000;
  assert.deepEqual(await findInWindow(account(), { profile: PROFILE }, 'Launch day is here', sentAt, context()), { remoteId: '2128079454455144690', url: 'https://x.com/pebble/status/2128079454455144690' });
  // Eight seconds, with X's spinner below the list all along.
  page = new StandInX();
  page.postsPages = pages();
  page.pageDelay = 8000;
  page.spinner = true;
  assert.deepEqual(await findInWindow(account(), { profile: PROFILE }, 'Launch day is here', sentAt, context()), { remoteId: '2128079454455144690', url: 'https://x.com/pebble/status/2128079454455144690' });
});

test("a timeline X is still loading when the wait runs out proves nothing: a post that shows a second later is never \"not there\"", async () => {
  const sentAt = Date.now() - 10 * 60_000;
  const made = (id: string, text: string, at: number): PageArticle => ({ id, handle: 'pebble', text, links: [], postedAt: at, replies: 0, reposts: 0, likes: 0, reposted: false, pinned: false });
  page.postsPages = [
    [made('2128079454455144691', 'A newer post', sentAt + 9_000)],
    [made('2128079454455144690', 'Launch day is here', sentAt + 5_000), made('2120000000000000000', 'An older post', sentAt - 3 * 86_400_000)],
  ];
  // Thirteen seconds for the page a scroll brings, with X's loading box below the list all along: one more than the
  // app waits.
  page.pageDelay = 13_000;
  page.spinner = true;
  assert.equal(await findInWindow(account(), { profile: PROFILE }, 'Launch day is here', sentAt, context()), 'unknown');
  assert.equal(await findInWindow(account(), { profile: PROFILE }, 'Never posted', sentAt, context()), 'unknown');
});

test("a post found while X is still loading its tab is never taken for the one sent: another with the same words may show once the wait is over", async () => {
  const sentAt = Date.now() - 10 * 60_000;
  const made = (id: string, text: string, at: number): PageArticle => ({ id, handle: 'pebble', text, links: [], postedAt: at, replies: 0, reposts: 0, likes: 0, reposted: false, pinned: false });
  // Posts shows the post on its first page, with X's loading box below it for as long as the app looks; what it would
  // show next has another post made since with the same words.
  page.postsPages = [[made('2128079454455144691', 'A newer post', sentAt + 9_000), made('2128079454455144690', 'Launch day is here', sentAt + 5_000)], [made('2128079454455144692', 'Launch day is here', sentAt + 2_000), made('2120000000000000000', 'An older post', sentAt - 3 * 86_400_000)]];
  page.pageDelay = 10 * 60_000;
  page.spinner = true;
  assert.equal(await findInWindow(account(), { profile: PROFILE }, 'Launch day is here', sentAt, context()), 'unknown');
  // X done loading, and nothing else with these words: it's the one.
  page = new StandInX();
  page.postsPages = [[made('2128079454455144691', 'A newer post', sentAt + 9_000), made('2128079454455144690', 'Launch day is here', sentAt + 5_000)], [made('2120000000000000000', 'An older post', sentAt - 3 * 86_400_000)]];
  page.pageDelay = 2000;
  assert.deepEqual(await findInWindow(account(), { profile: PROFILE }, 'Launch day is here', sentAt, context()), { remoteId: '2128079454455144690', url: 'https://x.com/pebble/status/2128079454455144690' });
});

test('a post found on a timeline read only part of the way back is never taken: another made since, with the same words, may sit further down', async () => {
  const sentAt = Date.now() - 3 * 86_400_000;
  const made = (n: number, text: string, at: number): PageArticle => ({ id: `21280794544551${10_000 + n}`, handle: 'pebble', text, links: [], postedAt: at, replies: 0, reposts: 0, likes: 0, reposted: false, pinned: false });
  // Five pages of the account's own posts since the send, three a page, newest first; the post is on the first.
  page.postsPages = [0, 1, 2, 3, 4].map((at) => [0, 1, 2].map((row) => made(at * 3 + row, at === 0 && row === 1 ? 'Launch day is here' : `Post ${at}-${row}`, sentAt + (100 - at * 3 - row) * 60_000)));
  page.replies = [made(99, 'An older reply', sentAt - 86_400_000)];
  assert.equal(await findInWindow(account(), { profile: PROFILE }, 'Launch day is here', sentAt, context()), 'unknown');
});

test("a new account's only post is found: its timeline ends, so nothing else made since can sit further down, and an ended timeline never says \"not there\"", async () => {
  const sentAt = Date.now() - 10 * 60_000;
  page.timeline = [{ id: '2128079454455144690', handle: 'pebble', text: 'Launch day is here', links: [], postedAt: sentAt + 5_000, replies: 0, reposts: 0, likes: 0, reposted: false, pinned: false }];
  page.replies = [];
  assert.deepEqual(await findInWindow(account(), { profile: PROFILE }, 'Launch day is here', sentAt, context()), { remoteId: '2128079454455144690', url: 'https://x.com/pebble/status/2128079454455144690' });
  assert.equal(await findInWindow(account(), { profile: PROFILE }, 'Never posted', sentAt, context()), 'unknown');
  // The same post, but something of X's over the page kept the scrolls from moving it: the timeline can't be said
  // to have ended, so the post can't be said to be the only one.
  page.atBottom = false;
  assert.equal(await findInWindow(account(), { profile: PROFILE }, 'Launch day is here', sentAt, context()), 'unknown');
  // A dialog over a page that says it's at its bottom all the while: the same.
  page.atBottom = true;
  page.dialog = true;
  assert.equal(await findInWindow(account(), { profile: PROFILE }, 'Launch day is here', sentAt, context()), 'unknown');
});

test("a post without words never goes out with words an earlier draft left in X's post box, nor with words X puts back before Post", async () => {
  const draft = 'Words from an earlier draft';
  page.draft = draft;
  let sent: string | null = null;
  const make = page.onPost;
  page.onPost = (stand) => {
    sent = stand.text;
    make(stand);
  };
  await post({ text: '', media: [picture(1000)] });
  assert.equal(sent, '');
  // X puts the draft back as the picture goes in: nothing is pressed.
  page = new StandInX();
  page.draft = draft;
  const act = page.act.bind(page);
  page.act = (action: WebAction) => {
    act(action);
    if (action.do === 'files') page.text = draft;
  };
  await assert.rejects(post({ text: '', media: [picture(1000)] }), (error: SocialSendError) => error.retry && !error.unsure && /doesn't hold the post's words/.test(error.message));
  assert.equal(page.pressed, 0);
});

test("a tab that shows no posts never counts as read to its end: Posts shown empty, loading, covered or as X's own failure looks, is \"can't tell\", and Replies is never read for a post", async () => {
  const sentAt = Date.now() - 10 * 60_000;
  const made = (id: string, text: string, at: number): PageArticle => ({ id, handle: 'pebble', text, links: [], postedAt: at, replies: 0, reposts: 0, likes: 0, reposted: false, pinned: false });
  const older = made('2120000000000000000', 'An older post', sentAt - 3 * 86_400_000);
  const found = { remoteId: '2128079454455144690', url: 'https://x.com/pebble/status/2128079454455144690' };
  // Round 6's audit case: Posts shows nothing while X is still loading it and a dialog covers it; Replies shows a post
  // made since with the words, reaching back past the send. A reply is never the post sent.
  page.timeline = [];
  page.replies = [made('2128079454455144690', 'Launch day is here', sentAt + 5_000), older];
  page.loadingTab = '';
  page.dialog = true;
  assert.equal(await findInWindow(account(), { profile: PROFILE }, 'Launch day is here', sentAt, context()), 'unknown');
  // Posts shown empty with X done loading and nothing over it (as X shows a tab it failed to fill): the post would be
  // there, so empty is X not showing it.
  page = new StandInX();
  page.timeline = [];
  page.replies = [made('2128079454455144690', 'Launch day is here', sentAt + 5_000), older];
  assert.equal(await findInWindow(account(), { profile: PROFILE }, 'Launch day is here', sentAt, context()), 'unknown');
  assert.equal(await findInWindow(account(), { profile: PROFILE }, 'Never posted', sentAt, context()), 'unknown');
  // Round 7's audit case: the post on Posts, and Replies empty because X failed to fill it, or still loading it, or
  // under a dialog: whatever Replies shows, the post is the one, as no reply can be the post sent.
  for (const replies of [{}, { loadingTab: '/with_replies' }, { dialog: true }]) {
    page = new StandInX();
    page.timeline = [made('2128079454455144690', 'Launch day is here', sentAt + 5_000), older];
    page.replies = [];
    Object.assign(page, replies);
    if ('dialog' in replies) {
      // The dialog over Replies only.
      Object.defineProperty(page, 'dialog', { get: () => new URL(page.url).pathname.endsWith('/with_replies') });
    }
    assert.deepEqual(await findInWindow(account(), { profile: PROFILE }, 'Launch day is here', sentAt, context()), found);
  }
  assert.ok(!opened().some(([url]) => String(url).endsWith('/with_replies')));
});

test("a follow-up is looked for on Replies, where it shows: Replies shown empty (or as X's own failure looks) never counts as read to its end, so the reply stays unsure", async () => {
  const pressedAround = Date.now();
  const made = (id: string, text: string, at: number): PageArticle => ({ id, handle: 'pebble', text, links: [], postedAt: at, replies: 0, reposts: 0, likes: 0, reposted: false, pinned: false });
  // The reply box empties without X's link; Replies shows nothing, at its end, nothing loading, nothing over it.
  followUpTo([[]]);
  // A post on Posts with the same words, made since: never taken for the reply.
  const realNavigate = page.navigate.bind(page);
  page.navigate = (url: string) => {
    realNavigate(url);
    if (new URL(url).pathname === '/pebble') page.timeline = [made('2128079454455144690', 'And a follow-up', pressedAround + 5_000), made('2120000000000000000', 'An older post', pressedAround - 86_400_000)];
  };
  await assert.rejects(post({ text: 'And a follow-up' }, context(), '2122239362004078970'), (error: SocialSendError) => error.unsure === true);
  assert.equal(page.pressed, 1);
  assert.ok(opened().some(([url]) => url === 'https://x.com/pebble/with_replies'));
  assert.ok(!opened().some(([url]) => url === 'https://x.com/pebble'));
});

test("a tab whose posts kept coming for longer than the app waits, with no spinner, then stopped, still proves nothing: a post found isn't taken", async () => {
  const sentAt = Date.now() - 10 * 60_000;
  const made = (id: string, text: string, at: number): PageArticle => ({ id, handle: 'pebble', text, links: [], postedAt: at, replies: 0, reposts: 0, likes: 0, reposted: false, pinned: false });
  const settled = [made('2128079454455144690', 'Launch day is here', sentAt + 5_000), made('2120000000000000000', 'An older post', sentAt - 3 * 86_400_000)];
  // Posts fills in with the account's newer posts above the post, one every 400 ms, for 13 seconds, one more than the
  // app waits, with no spinner; then nothing more, the page at its end, nothing over it.
  let began = 0;
  Object.defineProperty(page, 'timeline', {
    get: () => {
      began ||= Date.now();
      const count = Math.min(32, Math.floor((Date.now() - began) / 400) + 1);
      return [...Array.from({ length: count }, (_, index) => made(`21280794544551447${String(index).padStart(2, '0')}`, `A newer post ${index}`, sentAt + 60_000 + index * 1000)), ...settled];
    },
    set: () => undefined,
  });
  assert.equal(await findInWindow(account(), { profile: PROFILE }, 'Launch day is here', sentAt, context()), 'unknown');
});

test("words X puts in the post box while the app notes that Post is about to be pressed stop the post: the box is read again after that, just before the press", async () => {
  // The audit's case: the note takes a moment, and the box changes during it.
  const ctx = context({
    createSending: async () => {
      ctx.sending += 1;
      page.text = 'Words from an earlier draft';
    },
  });
  await assert.rejects(post({}, ctx), (error: SocialSendError) => error.retry && !error.unsure && /doesn't hold the post's words/.test(error.message));
  assert.equal(ctx.sending, 1, 'the note was made');
  assert.equal(page.pressed, 0, 'Post was never pressed');
});

test('Check again never takes a post whose whole words are only the start of the ones sent, nor a match beside a new post of its own it couldn\'t read', async () => {
  const sentAt = Date.now() - 10 * 60_000;
  const made = (id: string, text: string, at: number): PageArticle => ({ id, handle: 'pebble', text, links: [], postedAt: at, replies: 0, reposts: 0, likes: 0, reposted: false, pinned: false });
  const old = made('1890000000000000000', 'Old post', sentAt - 3 * 3_600_000);
  const sent = 'Pebble Notes turns voice memos into tidy notes, and now it reads them back to you';
  // A shorter post made since, shown whole: another post.
  page.timeline = [made('1900000000000000006', 'Pebble Notes turns voice memos into tidy notes', sentAt + 5_000), old];
  page.replies = [old];
  assert.equal(await findInWindow(account(), { profile: PROFILE }, sent, sentAt, context()), null);
  // The post, and beside it a post of the account's own since whose words X didn't show: that one could be it.
  page.timeline = [made('1900000000000000008', '', sentAt + 9_000), made('1900000000000000007', sent, sentAt + 5_000), old];
  assert.equal(await findInWindow(account(), { profile: PROFILE }, sent, sentAt, context()), 'unknown');
});

test("numbers of posts made here come from the account's own timeline", async () => {
  page.timeline = [{ id: '1900000000000000004', handle: 'pebble', text: 'Pebble Notes is out', links: [], postedAt: Date.now(), replies: 3, reposts: 2, likes: 12, views: 900, reposted: false, pinned: false }];
  const stats = await statsInWindow(account(), { profile: PROFILE }, [{ remoteId: '1900000000000000004' }], context());
  assert.deepEqual(stats.map((item) => [item.remoteId, item.likes, item.comments, item.reposts, item.views]), [['1900000000000000004', 12, 3, 2, 900]]);
});

// --- round 7: a toast counts only when the click made it; a repost only on a button marked as one ---------------

/** An id X made `ago` milliseconds before now. */
const idFrom = (ago: number) => ((BigInt(Date.now() - ago) - BigInt('1288834974657')) << BigInt(22)).toString();

test("the audit's case: an earlier post's toast that shows while the press is noted is never taken for the new post, and a click that made nothing is never posted", async () => {
  // For a post made two minutes before the press, and for one made five seconds before, which only the look before
  // the click can tell from the new one.
  for (const ago of [2 * 60_000, 5_000]) {
    page = new StandInX();
    const earlier = idFrom(ago);
    // The click makes nothing: X keeps the words in the box with Post on, and says nothing (round 8: that is unsure,
    // never "didn't post it").
    page.onPost = () => undefined;
    const ctx = context({
      createSending: async () => {
        ctx.sending += 1;
        page.toast = { text: 'Your post was sent. View', status: earlier, href: `/pebble/status/${earlier}` };
      },
    });
    await assert.rejects(post({}, ctx), (error: SocialSendError) => error.unsure === true && /may be there/.test(error.message), `a post from ${ago / 1000} s before`);
    assert.equal(page.pressed, 1);
  }
});

test("a toast that shows after the click for a post made before the press isn't the new post's either", async () => {
  const earlier = idFrom(2 * 60_000);
  page.onPost = (stand) => {
    stand.toast = { text: 'Your post was sent. View', status: earlier, href: `/pebble/status/${earlier}` };
  };
  await assert.rejects(post(), (error: SocialSendError) => error.unsure === true && /may be there/.test(error.message));
  // With X's own words of refusal after the click, and a timeline showing the post isn't there (round 9): X didn't post
  // it, with those words.
  page = new StandInX();
  page.timeline = [{ id: earlier, handle: 'pebble', text: 'An earlier post', links: [], postedAt: Date.now() - 2 * 60_000, replies: 0, reposts: 0, likes: 0, reposted: false, pinned: false }];
  page.onPost = (stand) => {
    stand.toast = { text: 'Your post was sent. View', status: earlier, href: `/pebble/status/${earlier}` };
    stand.alerts = ['Whoops! You already said that.'];
  };
  await assert.rejects(post(), (error: SocialSendError) => !error.unsure && error.message === "X didn't post it: Whoops! You already said that.");
});

test("X's link to a new post counts once the box has let the post go: with the words still in the box, nobody can say, so it is unsure", async () => {
  // The box lets go three seconds after the toast: the post, by X's link.
  page.onPost = (stand) => {
    stand.lastPost = freshId();
    stand.toast = { text: 'Your post was sent. View', status: stand.lastPost, href: `/pebble/status/${stand.lastPost}` };
    setTimeout(() => {
      stand.composer = false;
      stand.inDialog = false;
    }, 3000);
  };
  assert.equal((await post()).remoteId, page.lastPost);
  // The box keeps the words and Post on, under a toast for a new post: unsure, and never "X didn't post it".
  page = new StandInX();
  page.onPost = (stand) => {
    stand.lastPost = freshId();
    stand.toast = { text: 'Your post was sent. View', status: stand.lastPost, href: `/pebble/status/${stand.lastPost}` };
  };
  await assert.rejects(post(), (error: SocialSendError) => error.unsure === true);
  // The same with words of X's after the click as well (round 8): X linked to a new post, so still nobody can say.
  page = new StandInX();
  page.onPost = (stand) => {
    stand.lastPost = freshId();
    stand.toast = { text: 'Your post was sent. View', status: stand.lastPost, href: `/pebble/status/${stand.lastPost}` };
    stand.alerts = ['Something went wrong. Try reloading.'];
  };
  await assert.rejects(post(), (error: SocialSendError) => error.unsure === true);
});

test("an earlier post's toast shown while the press is noted never names the new post, even once the box has let the post go: the new post is found on the timeline (round 8)", async () => {
  // Made five seconds before the press: only the look before the click tells it from the new one.
  const earlier = idFrom(5_000);
  const old: PageArticle = { id: '1800000000000000000', handle: 'pebble', text: 'An old one', links: [], postedAt: Date.now() - 86_400_000, replies: 0, reposts: 0, likes: 0, reposted: false, pinned: false };
  page.timeline = [old];
  page.onPost = (stand) => {
    // X makes the post and closes the box, with no toast of its own: the earlier one stays up.
    stand.composer = false;
    stand.inDialog = false;
    stand.lastPost = freshId();
    stand.timeline = [{ ...old, id: stand.lastPost, text: 'Pebble Notes turns voice memos into notes.\nTry it today.', postedAt: Date.now() }, old];
  };
  const ctx = context({
    createSending: async () => {
      ctx.sending += 1;
      page.toast = { text: 'Your post was sent. View', status: earlier, href: `/pebble/status/${earlier}` };
    },
  });
  const published = await post({}, ctx);
  assert.notEqual(published.remoteId, earlier);
  assert.equal(published.remoteId, page.lastPost);
});

test("Repost is pressed only on a post whose button X marks as one that reposts: the menu's first item is Undo repost on a post reposted already", async () => {
  const target = { remoteId: '1900000000000000001', url: 'https://x.com/pebble/status/1900000000000000001' };
  // Not marked either way: nothing is pressed.
  await assert.rejects(repostInWindow(account(), { profile: PROFILE }, target, context()), (error: SocialSendError) => !error.retry && !error.unsure && /didn't show whether the post is reposted already/.test(error.message));
  assert.equal(page.reposts, 0);
  assert.equal(page.menu, false);
  // Marked: reposted, with the press noted before the click.
  page = new StandInX();
  page.repostable = true;
  const ctx = context();
  await repostInWindow(account(), { profile: PROFILE }, target, ctx);
  assert.equal(page.reposts, 1);
  assert.equal(ctx.sending, 1);
  // A note that can't be written stops it before the click.
  page = new StandInX();
  page.repostable = true;
  const failing = context({
    createSending: async () => {
      throw new SocialSendError("The app couldn't save its note of this post before sending it, so nothing went out. The app tries again in a few minutes", { retry: true });
    },
  });
  await assert.rejects(repostInWindow(account(), { profile: PROFILE }, target, failing), (error: SocialSendError) => error.retry === true);
  assert.equal(page.reposts, 0);
});

test("a picture X drops from the post box while the press is noted stops the post: the box is read again, files and all", async () => {
  const ctx = context({
    createSending: async () => {
      ctx.sending += 1;
      page.attached = 0;
    },
  });
  await assert.rejects(post({ media: [picture(1000)] }, ctx), (error: SocialSendError) => error.retry && !error.unsure && /lost some of the post's pictures/.test(error.message));
  assert.equal(page.pressed, 0);
});

// --- round 8: a repost only while X marks the post as not reposted, and exactly the post's files ---------------------

test("the audit's case: a post X marks as reposted while the press is noted is left as it is, and Undo repost, now where Repost was, is never pressed (round 8)", async () => {
  const target = { remoteId: '1900000000000000001', url: 'https://x.com/pebble/status/1900000000000000001' };
  page.repostable = true;
  const ctx = context({
    createSending: async () => {
      ctx.sending += 1;
      // Reposted meanwhile (in another tab of the person's): the menu's first item is now Undo repost.
      page.timeline = page.timeline.map((article) => ({ ...article, reposted: true, repostable: false }));
    },
  });
  await repostInWindow(account(), { profile: PROFILE }, target, ctx);
  assert.equal(page.undos, 0, 'Undo repost never pressed');
  assert.equal(page.reposts, 0);
  assert.ok(page.timeline.every((article) => article.reposted), 'still reposted');
  // The button X marks changing to one it no longer says reposts: nothing pressed, tried again.
  page = new StandInX();
  page.repostable = true;
  const changed = context({
    createSending: async () => {
      changed.sending += 1;
      page.timeline = page.timeline.map((article) => ({ ...article, repostable: false }));
    },
  });
  await assert.rejects(repostInWindow(account(), { profile: PROFILE }, target, changed), (error: SocialSendError) => error.retry === true && !error.unsure);
  assert.equal(page.undos + page.reposts, 0);
  // The menu gone by then: nothing pressed either.
  page = new StandInX();
  page.repostable = true;
  const closed = context({
    createSending: async () => {
      closed.sending += 1;
      page.menu = false;
    },
  });
  await assert.rejects(repostInWindow(account(), { profile: PROFILE }, target, closed), (error: SocialSendError) => error.retry === true && !error.unsure);
  assert.equal(page.undos + page.reposts, 0);
});

test("a post of two pictures never goes with one in X's box: X must show both (round 8)", async () => {
  // The audit's case: two asked for, one in the box when Post would be pressed.
  const act = page.act.bind(page);
  page.act = (action: WebAction) => {
    act(action);
    if (action.do === 'files') page.attached = 1;
  };
  await assert.rejects(post({ media: [picture(1000), picture(1000)] }), (error: SocialSendError) => error.retry === true && !error.unsure);
  assert.equal(page.pressed, 0);
  // Both in: posted.
  page = new StandInX();
  const published = await post({ media: [picture(1000), picture(1000)] });
  assert.equal(published.remoteId, page.lastPost);
  assert.equal(page.pressed, 1);
});

test("a second picture X shows a moment after the first is waited for: the post goes once the box shows both (round 8)", async () => {
  const act = page.act.bind(page);
  page.act = (action: WebAction) => {
    act(action);
    if (action.do !== 'files') return;
    // X shows the first picture at once, with Post on, and the second three seconds later.
    page.attached = 1;
    page.uploading = 0;
    setTimeout(() => (page.attached = 2), 3000);
  };
  const published = await post({ media: [picture(1000), picture(1000)] });
  assert.equal(published.remoteId, page.lastPost);
  assert.equal(page.pressed, 1);
});

test("X, Check again: a timeline whose posts' words are still changing hasn't settled, so a post with the words beside one still changing is never taken for the only one (round 8)", async () => {
  const sentAt = Date.now() - 10 * 60_000;
  const made = (id: string, text: string, at: number): PageArticle => ({ id, handle: 'pebble', text, links: [], postedAt: at, replies: 0, reposts: 0, likes: 0, reposted: false, pinned: false });
  const older = made('2120000000000000000', 'An older post', sentAt - 3 * 86_400_000);
  const earlier = made('2128079454455144690', 'Launch day is here', sentAt + 5_000);
  // The audit's case: a newer post whose words X fills in over nine seconds, under the same id: longer than X's
  // timeline takes to read a page and the one after it when only new posts count.
  let began = 0;
  Object.defineProperty(page, 'timeline', {
    get: () => {
      began ||= Date.now();
      const steps = ['Launch', 'Launch d', 'Launch day', 'Launch day i', 'Launch day is', 'Launch day is h', 'Launch day is here'];
      const words = steps[Math.min(steps.length - 1, Math.floor((Date.now() - began) / 1500))];
      return [made('2128079454455144700', words, sentAt + 60_000), earlier, older];
    },
    set: () => undefined,
    configurable: true,
  });
  // Read until it stops changing (or the wait runs out with it still changing): can't tell which one the send made.
  assert.equal(await findInWindow(account(), { profile: PROFILE }, 'Launch day is here', sentAt, context()), 'unknown');
  // Words that stay put: the one post with them is it.
  page = new StandInX();
  page.timeline = [made('2128079454455144700', 'Coffee is ready', sentAt + 60_000), earlier, older];
  assert.deepEqual(await findInWindow(account(), { profile: PROFILE }, 'Launch day is here', sentAt, context()), { remoteId: '2128079454455144690', url: 'https://x.com/pebble/status/2128079454455144690' });
});

test("an alert X showed before the click is never its answer to the post: a box that stays as it was under it is unsure (round 8)", async () => {
  // Up before the click, and still up after it: nothing X said about this post.
  page.alerts = ['Something went wrong. Try reloading.'];
  page.onPost = () => undefined;
  await assert.rejects(post(), (error: SocialSendError) => error.unsure === true && /may be there/.test(error.message));
  assert.equal(page.pressed, 1);
});

test("a timeline whose page never says whether X is loading more, or whose posts stop answering, never settles: Check again can't tell", async () => {
  const sentAt = Date.now() - 10 * 60_000;
  const made = (id: string, text: string, at: number): PageArticle => ({ id, handle: 'pebble', text, links: [], postedAt: at, replies: 0, reposts: 0, likes: 0, reposted: false, pinned: false });
  const posts = () => [made('2128079454455144690', 'Launch day is here', sentAt + 5_000), made('2120000000000000000', 'An older post', sentAt - 3 * 86_400_000)];
  // The audit's case: no read of the page says anything about X loading more.
  page.timeline = posts();
  page.saysLoading = false;
  assert.equal(await findInWindow(account(), { profile: PROFILE }, 'Launch day is here', sentAt, context()), 'unknown');
  assert.equal(await findInWindow(account(), { profile: PROFILE }, 'Never posted', sentAt, context()), 'unknown');
  // The posts answer once, then nothing.
  page = new StandInX();
  page.timeline = posts();
  page.articlesSilentAfter = 1;
  assert.equal(await findInWindow(account(), { profile: PROFILE }, 'Launch day is here', sentAt, context()), 'unknown');
  // Each said: found.
  page = new StandInX();
  page.timeline = posts();
  assert.deepEqual(await findInWindow(account(), { profile: PROFILE }, 'Launch day is here', sentAt, context()), { remoteId: '2128079454455144690', url: 'https://x.com/pebble/status/2128079454455144690' });
});

// --- round 9: only the menu this post's button opened, words of X's never a refusal on their own, only the post's files --

const target9 = { remoteId: '1900000000000000001', url: 'https://x.com/pebble/status/1900000000000000001' };

test("the audit's case: another post's Repost menu left open is never pressed, though its first item is where Repost would be: nothing is pressed, to be tried again (round 9)", async () => {
  page.repostable = true;
  page.otherMenu = true;
  await assert.rejects(repostInWindow(account(), { profile: PROFILE }, target9, context()), (error: SocialSendError) => error.retry === true && !error.unsure && /menu the app didn't open/.test(error.message));
  assert.equal(page.otherUndos, 0, "the other post's Undo repost was never pressed");
  assert.equal(page.reposts + page.undos, 0);
  // With no other menu open: this post's own menu, and Repost in it.
  page = new StandInX();
  page.repostable = true;
  await repostInWindow(account(), { profile: PROFILE }, target9, context());
  assert.equal(page.reposts, 1);
  assert.equal(page.otherUndos, 0);
});

test("a menu of another post's that opens while the press is noted makes two: the menu this post's button opened can't be told, so nothing is pressed (round 9)", async () => {
  page.repostable = true;
  const ctx = context({
    createSending: async () => {
      ctx.sending += 1;
      page.otherMenu = true;
    },
  });
  await assert.rejects(repostInWindow(account(), { profile: PROFILE }, target9, ctx), (error: SocialSendError) => error.retry === true && !error.unsure);
  assert.equal(page.otherUndos + page.reposts + page.undos, 0);
  // The post's own menu closes and another post's opens while the press is noted: one menu open, but not the one this
  // post's button opened, so its item is never pressed.
  page = new StandInX();
  page.repostable = true;
  const swapped = context({
    createSending: async () => {
      swapped.sending += 1;
      page.menu = false;
      page.otherMenu = true;
    },
  });
  await assert.rejects(repostInWindow(account(), { profile: PROFILE }, target9, swapped), (error: SocialSendError) => error.retry === true && !error.unsure);
  assert.equal(page.otherUndos + page.reposts + page.undos, 0);
});

test("the audit's case: X's \"Your post was sent. View\" with no address in its link, said while the box still shows the words, is never \"didn't post it\": the post is found on the timeline (round 9)", async () => {
  const old: PageArticle = { id: '1800000000000000000', handle: 'pebble', text: 'An old one', links: [], postedAt: Date.now() - 86_400_000, replies: 0, reposts: 0, likes: 0, reposted: false, pinned: false };
  page.timeline = [old];
  page.onPost = (stand) => {
    // X made the post and kept the words in the box, saying so in a toast whose link the page doesn't fill in.
    stand.lastPost = freshId();
    stand.toast = { text: 'Your post was sent. View', status: '', href: '' };
    stand.timeline = [{ ...old, id: stand.lastPost, text: 'Pebble Notes turns voice memos into notes.\nTry it today.', postedAt: Date.now() }, old];
  };
  const published = await post();
  assert.equal(published.remoteId, page.lastPost);
  // A toast that links anywhere is never words of refusal, even with the timeline showing no post: unsure, never
  // "didn't post it".
  page = new StandInX();
  page.timeline = [old];
  page.onPost = (stand) => {
    stand.toast = { text: 'Your post was sent. View', status: '', href: '', linked: true };
  };
  await assert.rejects(post(), (error: SocialSendError) => error.unsure === true && !/didn't post it/.test(error.message));
});

test("a post the timeline shows on one read and then no longer is never taken for the one sent: the timeline can't say (round 9)", async () => {
  const sentAt = Date.now() - 10 * 60_000;
  const made = (id: string, text: string, at: number): PageArticle => ({ id, handle: 'pebble', text, links: [], postedAt: at, replies: 0, reposts: 0, likes: 0, reposted: false, pinned: false });
  const older = made('2120000000000000000', 'An older post', sentAt - 3 * 86_400_000);
  const shown = made('2128079454455144690', 'Launch day is here', sentAt + 5_000);
  // The audit's case: a row with the words on the first read only, gone from every read after it.
  let reads = 0;
  page.listing = () => ((reads += 1) === 1 ? [shown, older] : [older]);
  assert.equal(await findInWindow(account(), { profile: PROFILE }, 'Launch day is here', sentAt, context()), 'unknown');
  // A row that stays: found.
  page = new StandInX();
  page.listing = () => [shown, older];
  assert.deepEqual(await findInWindow(account(), { profile: PROFILE }, 'Launch day is here', sentAt, context()), { remoteId: '2128079454455144690', url: 'https://x.com/pebble/status/2128079454455144690' });
  // Rows X dropped once they were scrolled out of sight: the post among them may have been taken away since, so the
  // timeline can't say (round 10; round 9 took it as found).
  page = new StandInX();
  const oldest = made('2110000000000000000', 'The oldest post', sentAt - 9 * 86_400_000);
  page.listing = () => (page.scrolls === 0 ? [shown, older] : [oldest]);
  assert.equal(await findInWindow(account(), { profile: PROFILE }, 'Launch day is here', sentAt, context()), 'unknown');
  // Rows X keeps above the window as it scrolls, as x.com does (December 2026): still listed, so found.
  page = new StandInX();
  page.listing = () => (page.scrolls === 0 ? [shown, older] : [shown, older, oldest]);
  assert.deepEqual(await findInWindow(account(), { profile: PROFILE }, 'Launch day is here', sentAt, context()), { remoteId: '2128079454455144690', url: 'https://x.com/pebble/status/2128079454455144690' });
});

test("with a timeline that reaches back past the press and doesn't show the post, a box that stays as it was, an alert from before the click, or words under X's link to a new post are still never \"didn't post it\" (rounds 7 and 8, kept under round 9)", async () => {
  const old: PageArticle = { id: '1800000000000000000', handle: 'pebble', text: 'An old one', links: [], postedAt: Date.now() - 86_400_000, replies: 0, reposts: 0, likes: 0, reposted: false, pinned: false };
  // A box that stays as it was, saying nothing.
  page.timeline = [old];
  page.onPost = () => undefined;
  await assert.rejects(post(), (error: SocialSendError) => error.unsure === true && !/didn't post it/.test(error.message), 'silent');
  // An alert already up before the click, and still up after it.
  page = new StandInX();
  page.timeline = [old];
  page.alerts = ['Something went wrong. Try reloading.'];
  page.onPost = () => undefined;
  await assert.rejects(post(), (error: SocialSendError) => error.unsure === true && !/didn't post it/.test(error.message), 'an alert from before the click');
  // Words of X's after the click, under X's link to a new post.
  page = new StandInX();
  page.timeline = [old];
  page.onPost = (stand) => {
    stand.lastPost = freshId();
    stand.toast = { text: 'Your post was sent. View', status: stand.lastPost, href: `/pebble/status/${stand.lastPost}` };
    stand.alerts = ['Something went wrong. Try reloading.'];
  };
  await assert.rejects(post(), (error: SocialSendError) => error.unsure === true && !/didn't post it/.test(error.message), "under X's link to a new post");
});

test("the audit's case: a picture an earlier draft left in X's box stops the post before the post's own go in, so one X drops is never made up for by it (round 9)", async () => {
  page.draftFiles = 1;
  page.drops = true;
  await assert.rejects(post({ media: [picture(1000)] }), (error: SocialSendError) => error.retry === true && !error.unsure && /an earlier draft's/.test(error.message));
  assert.equal(page.pressed, 0);
  assert.ok(!page.calls.includes('act:files'), "the post's files never went in beside it");
  // An empty box: the post's picture goes in, and the post goes.
  page = new StandInX();
  const published = await post({ media: [picture(1000)] });
  assert.equal(published.remoteId, page.lastPost);
});

test("the audit's case: a post the timeline shows on the first read after a scroll and no longer on a later one, with no scroll between, is never taken for the one sent (round 10)", async () => {
  const sentAt = Date.now() - 10 * 60_000;
  const made = (id: string, text: string, at: number): PageArticle => ({ id, handle: 'pebble', text, links: [], postedAt: at, replies: 0, reposts: 0, likes: 0, reposted: false, pinned: false });
  const shown = made('2128079454455144690', 'Launch day is here', sentAt + 5_000);
  const older = made('2120000000000000000', 'An older post', sentAt - 3 * 86_400_000);
  const oldest = made('2110000000000000000', 'The oldest post', sentAt - 9 * 86_400_000);
  // Round 9 kept the scroll for every read after it: gone from above the first post still listed, it read as out of
  // sight, and the post was found.
  let afterScroll = 0;
  page.listing = () => {
    if (page.scrolls === 0) return [shown, older];
    afterScroll += 1;
    return afterScroll === 1 ? [shown, older, oldest] : [older, oldest];
  };
  assert.equal(await findInWindow(account(), { profile: PROFILE }, 'Launch day is here', sentAt, context()), 'unknown');
  // With X's places: drawn in the window on the read before it left, so taken away, even right after the scroll.
  page = new StandInX();
  const placed = (entry: PageArticle, top: number): PageArticle => ({ ...entry, top, bottom: top + 300 });
  page.listing = () => (page.scrolls === 0 ? [placed(shown, 100), placed(older, 400)] : [placed(older, 0), placed(oldest, 300)]);
  assert.equal(await findInWindow(account(), { profile: PROFILE }, 'Launch day is here', sentAt, context()), 'unknown');
  // Kept on the page above the window, as x.com does (December 2026): found.
  page = new StandInX();
  page.listing = () => (page.scrolls === 0 ? [placed(shown, 100), placed(older, 400)] : [placed(shown, -584), placed(older, -284), placed(oldest, 16)]);
  assert.deepEqual(await findInWindow(account(), { profile: PROFILE }, 'Launch day is here', sentAt, context()), { remoteId: '2128079454455144690', url: 'https://x.com/pebble/status/2128079454455144690' });
  // A newer post of the account's above it that X drops in the read right after the scroll went out of sight: the post,
  // still on the page, is found.
  page = new StandInX();
  const newer = made('2128079454455199999', 'Coffee is ready', sentAt + 60_000);
  page.listing = () => (page.scrolls === 0 ? [newer, shown, older] : [shown, older, oldest]);
  assert.deepEqual(await findInWindow(account(), { profile: PROFILE }, 'Launch day is here', sentAt, context()), { remoteId: '2128079454455144690', url: 'https://x.com/pebble/status/2128079454455144690' });
});

test("the audit's case: X's \"Your post was sent. View\" said as both a toast that links and an alert is never \"didn't post it\", even with a timeline that reaches back without the post (round 10)", async () => {
  const old: PageArticle = { id: '1800000000000000000', handle: 'pebble', text: 'An old one', links: [], postedAt: Date.now() - 86_400_000, replies: 0, reposts: 0, likes: 0, reposted: false, pinned: false };
  page.timeline = [old];
  // The box stays as it was, and X's sent shows in its toast (its link's address not filled in) and in an alert.
  page.onPost = (stand) => {
    stand.toast = { text: 'Your post was sent. View', status: '', href: '', linked: true };
    stand.alerts = ['Your post was sent. View'];
  };
  await assert.rejects(post(), (error: SocialSendError) => error.unsure === true && !/didn't post it/.test(error.message));
});

// --- round 11: a "sent" said again is never a refusal, nor is anything said once a toast that links has shown ----------

test("X: a picture or video still on its way into the post box before the post's own go in stops the post, as one already in does: whose it is can't be told (round 11)", async () => {
  // An upload left going in the box: X shows its progress, with nothing drawn yet.
  page.uploading = 1000;
  await assert.rejects(post({ media: [picture(1000)] }), (error: SocialSendError) => error.retry === true && !error.unsure && /an earlier draft's/.test(error.message));
  assert.equal(page.pressed, 0);
  assert.ok(!page.calls.includes('act:files'), "the post's files never went in beside it");
});

/** The account's timeline, which shows the post a send made only a minute after Post was pressed (a slow list). */
function slowTimeline(old: PageArticle) {
  const sent = { at: 0, id: '' };
  page.timeline = [old];
  page.listing = () => (sent.at && Date.now() - sent.at > 60_000 ? [{ ...old, id: sent.id, text: 'Pebble Notes turns voice memos into notes.\nTry it today.', postedAt: sent.at + 1000 }, old] : [old]);
  return sent;
}

test("the audit's case: X's \"Your post was sent.\" in an alert beside its toast \"Your post was sent. View\" is never \"didn't post it\", with a timeline slow to show the post: it is found once it shows (round 11)", async () => {
  const old: PageArticle = { id: '1800000000000000000', handle: 'pebble', text: 'An old one', links: [], postedAt: Date.now() - 86_400_000, replies: 0, reposts: 0, likes: 0, reposted: false, pinned: false };
  const sent = slowTimeline(old);
  page.onPost = (stand) => {
    sent.at = Date.now();
    sent.id = freshId();
    // X made the post and kept the words in the box, saying so in a toast whose link it hasn't filled in, and in an
    // alert without the toast's View (round 10 left out only an alert with the very same words).
    stand.toast = { text: 'Your post was sent. View', status: '', href: '', linked: true };
    stand.alerts = ['Your post was sent.'];
  };
  const published = await post();
  assert.equal(published.remoteId, sent.id);
});

test("X: its \"sent\" said again in an alert once its toast has gone is never X's word against the post: the post is found once the timeline shows it (round 11)", async () => {
  const old: PageArticle = { id: '1800000000000000000', handle: 'pebble', text: 'An old one', links: [], postedAt: Date.now() - 86_400_000, replies: 0, reposts: 0, likes: 0, reposted: false, pinned: false };
  const sent = slowTimeline(old);
  page.onPost = (stand) => {
    sent.at = Date.now();
    sent.id = freshId();
    stand.toast = { text: 'Your post was sent. View', status: '', href: '', linked: true };
    // Three seconds on, the toast goes and the alert saying the same comes.
    setTimeout(() => {
      stand.toast = null;
      stand.alerts = ['Your post was sent.'];
    }, 3000);
  };
  const published = await post();
  assert.equal(published.remoteId, sent.id);
});

test("X: words of refusal after a toast that links, new after the click and about no earlier post, are never \"didn't post it\": X said it did something, and a timeline without the post may only be slow (round 11)", async () => {
  const old: PageArticle = { id: '1800000000000000000', handle: 'pebble', text: 'An old one', links: [], postedAt: Date.now() - 86_400_000, replies: 0, reposts: 0, likes: 0, reposted: false, pinned: false };
  page.timeline = [old];
  page.onPost = (stand) => {
    stand.toast = { text: 'Your post was sent. View', status: '', href: '', linked: true };
    stand.alerts = ['Something went wrong. Try reloading.'];
  };
  await assert.rejects(post(), (error: SocialSendError) => error.unsure === true && !/didn't post it/.test(error.message));
  // A toast linking to a post made before the press is about that one: X's words are its "no" to this post (round 9).
  const earlier = (BigInt(Date.now() - 2 * 60_000 - 1288834974657) << BigInt(22)).toString();
  page = new StandInX();
  page.timeline = [{ ...old, id: earlier, text: 'An earlier post', postedAt: Date.now() - 2 * 60_000 }];
  page.onPost = (stand) => {
    stand.toast = { text: 'Your post was sent. View', status: earlier, href: `/pebble/status/${earlier}` };
    stand.alerts = ['Something went wrong. Try reloading.'];
  };
  await assert.rejects(post(), (error: SocialSendError) => !error.unsure && error.message === "X didn't post it: Something went wrong. Try reloading.");
});
