/**
 * Reads X's page for Social's windows on the networks' sites (social_web.rs),
 * and never changes it: no element, attribute, global or function of the
 * page is touched. On Windows it runs in a script world of its own, which
 * shares the page's elements but none of its scripts, so X's code can't see
 * it at all. Everything the app does in the page (a click, the words, the
 * files) goes in through the browser's own input, as a person's would.
 *
 * X's markup changes. Its 2026 site dropped the data-testid markers it had
 * for years, so each lookup here tries those first (older pages still have
 * them) and then the 2026 structure: the post box is a textarea, buttons are
 * its design system's (data-slot="xds-button"), and a post's buttons sit in a
 * role="group" in a fixed order. Nothing is found by its words, which change
 * with the person's language. When X changes again, the outline, markers and
 * html questions show what the page has now.
 *
 * Bundled to src-tauri/social-web/reader.js by `npm run build:social-web` as
 * `osgReader`, which Rust wraps in a function of its own, so even run in the
 * page's world it leaves nothing behind.
 */

import type { Box, BoxTarget, PageArticle, PageMe, PageProfile, PageState, ReadQuery } from './protocol';

const NO_BREAK = String.fromCharCode(0xa0);
const ZERO_WIDTH = String.fromCharCode(0x200b);
/** X's ids are snowflakes: the time they were made, in milliseconds since this, shifted 22 bits. */
const X_EPOCH = BigInt('1288834974657');

const one = <T extends Element>(scope: ParentNode, selector: string) => scope.querySelector<T>(selector);
const all = <T extends Element>(scope: ParentNode, selector: string) => Array.from(scope.querySelectorAll<T>(selector));
const words = (element: Element | null | undefined) => (element?.textContent ?? '').replace(/\s+/g, ' ').trim();
const plainSpaces = (text: string) => text.split(NO_BREAK).join(' ').split(ZERO_WIDTH).join('');
const shown = (element: Element) => {
  const rect = element.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
};

/**
 * On the page for a person to see, if they scrolled to it. X keeps windows it
 * isn't showing in the page (its compose window stays there, hidden, on
 * every page), and those must never be typed in.
 */
const visible = (element: Element) =>
  shown(element) && getComputedStyle(element).visibility !== 'hidden' && !element.closest('[aria-hidden="true"], [inert], [hidden]');

/** The id of a post a link goes to, or ''. */
export function statusOf(href: string | null | undefined): string {
  const match = /\/status\/(\d{1,19})(?:[/?#]|$)/.exec(href ?? '');
  return match ? match[1] : '';
}

/** When a post was made, from its id. */
export function timeOfId(id: string): number {
  if (!/^\d{1,19}$/.test(id)) return 0;
  const made = (BigInt(id) >> BigInt(22)) + X_EPOCH;
  // Ids from before snowflakes (2010) carry no time.
  return made > X_EPOCH ? Number(made) : 0;
}

// The post box ---------------------------------------------------------------

/** The post box's words: the first one shown, so a hidden window's box is never taken. */
function editorIn(scope: ParentNode): HTMLElement | null {
  const legacy = all<HTMLElement>(scope, '[data-testid="tweetTextarea_0"]').find(visible);
  if (legacy) return legacy.isContentEditable || legacy.getAttribute('contenteditable') === 'true' ? legacy : (one<HTMLElement>(legacy, '[contenteditable="true"]') ?? legacy);
  return all<HTMLElement>(scope, 'textarea[aria-multiline="true"], textarea, [contenteditable="true"][role="textbox"]').find(visible) ?? null;
}

/**
 * The post box in front, with its toolbar: the compose or reply window when
 * one shows, else the page's own box (a post's page has one to reply in).
 * On the page it is the box's own area, the nearest one around the words that
 * holds the file box too, so nothing else on the page (a cookie banner's
 * buttons, say) is taken for its buttons.
 */
function composerScope(): ParentNode | null {
  const dialogs = all(document, '[role="dialog"]').filter(visible);
  for (let index = dialogs.length - 1; index >= 0; index -= 1) {
    if (editorIn(dialogs[index])) return dialogs[index];
  }
  const editor = editorIn(document);
  if (!editor) return null;
  let area: HTMLElement | null = editor.parentElement;
  while (area && area !== document.body && !area.querySelector('input[type="file"]')) area = area.parentElement;
  return area && area !== document.body ? area : document;
}

/** The words as a person reads them: one line each, spaces plain. */
export function editorText(editor: HTMLElement): string {
  if (editor.localName === 'textarea') return plainSpaces((editor as HTMLTextAreaElement).value).replace(/\r\n?/g, '\n');
  const blocks = all<HTMLElement>(editor, '[data-block="true"]');
  const raw = blocks.length > 0 ? blocks.map((block) => block.textContent ?? '').join('\n') : editor.innerText || editor.textContent || '';
  return plainSpaces(raw).replace(/\r\n?/g, '\n');
}

const fileBoxIn = (scope: ParentNode) => one<HTMLInputElement>(scope, 'input[type="file"]');

/**
 * An address for exactly this element, from the top of the page down, which
 * the browser can find again (DevTools' querySelector). For the post box's
 * own file box, when a hidden window keeps another one in the page.
 */
export function pathTo(element: Element): string {
  const steps: string[] = [];
  let node: Element | null = element;
  while (node && node !== document.documentElement) {
    const parent: Element | null = node.parentElement;
    if (!parent) break;
    steps.unshift(`${node.localName}:nth-child(${Array.prototype.indexOf.call(parent.children, node) + 1})`);
    node = parent;
  }
  return `html > ${steps.join(' > ')}`;
}

function fileBox(): { selector: string } {
  const scope = composerScope();
  const input = scope ? fileBoxIn(scope) : null;
  return { selector: input ? pathTo(input) : '' };
}

/**
 * Post (or Reply, in a reply window). Older pages mark it; on the 2026 site
 * it's the design-system button without a label at the right end of the post
 * box's toolbar, the row X's own file box sits in.
 */
function postButtonIn(scope: ParentNode): HTMLElement | null {
  const legacy = one<HTMLElement>(scope, '[data-testid="tweetButton"]') ?? one<HTMLElement>(scope, '[data-testid="tweetButtonInline"]');
  if (legacy) return legacy;
  const buttons = all<HTMLElement>(scope, 'button[data-slot="xds-button"]:not([aria-label])').filter((button) => visible(button) && !!words(button));
  const file = fileBoxIn(scope);
  if (file) {
    const row = file.getBoundingClientRect();
    const middle = row.top + row.height / 2;
    const inRow = buttons.filter((button) => {
      const rect = button.getBoundingClientRect();
      return Math.abs(rect.top + rect.height / 2 - middle) < 32;
    });
    if (inRow.length > 0) return inRow.reduce((right, button) => (button.getBoundingClientRect().left > right.getBoundingClientRect().left ? button : right));
  }
  return buttons[buttons.length - 1] ?? null;
}

const isOff = (button: HTMLElement) => button.getAttribute('aria-disabled') === 'true' || (button as HTMLButtonElement).disabled === true || button.hasAttribute('disabled');

/** Pictures and videos added to the post box: older pages mark them; new ones show them from the files themselves (blob: addresses). */
function attachedIn(scope: ParentNode): number {
  const legacy = one<HTMLElement>(scope, '[data-testid="attachments"]');
  const within: ParentNode = legacy ?? scope;
  const tiles = new Set<Element>();
  all<HTMLElement>(within, legacy ? 'img, video' : 'img[src^="blob:"], video, img[src^="data:image"]').forEach((element) => {
    if (!shown(element)) return;
    // A video shows a picture of itself too: one per tile.
    tiles.add(element.closest('[role="group"], li, [data-testid="attachments"] > div > div') ?? element);
  });
  return tiles.size;
}

/**
 * X's last word after an action ("Your post was sent. View"), with the post
 * its link goes to. Older pages mark the toast; the 2026 site puts toasts in
 * a live region of their own (aria-live), as an alert dialog or a status.
 */
function toast(): PageState['toast'] {
  const boxes = all(document, '[data-testid="toast"], [role="alertdialog"], [role="status"], [role="alert"], [aria-live="polite"], [aria-live="assertive"]');
  let said: PageState['toast'] = null;
  for (let index = boxes.length - 1; index >= 0; index -= 1) {
    const text = words(boxes[index]);
    if (!text) continue;
    const link = all<HTMLAnchorElement>(boxes[index], 'a[href*="/status/"]')
      .map((anchor) => anchor.getAttribute('href') ?? '')
      .find((href) => !!statusOf(href));
    if (link) return { text: text.slice(0, 300), status: statusOf(link), href: link };
    said ??= { text: text.slice(0, 300), status: '', href: '' };
  }
  return said;
}

/** The signed-in handle: older pages mark the profile link; the 2026 site names it in the account menu button ("Name@handle"). */
function signedInHandle(): string {
  const legacy = one<HTMLAnchorElement>(document, 'a[data-testid="AppTabBar_Profile_Link"]');
  if (legacy) return (legacy.getAttribute('href') ?? '').replace(/^\//, '').split(/[/?#]/)[0];
  const menu = all(document, 'button[aria-haspopup="menu"]').find((button) => /@[A-Za-z0-9_]{1,15}$/.test(words(button)));
  const match = menu ? /@([A-Za-z0-9_]{1,15})$/.exec(words(menu)) : null;
  return match ? match[1] : '';
}

function state(): PageState {
  const handle = signedInHandle();
  const path = location.pathname;
  const signInPage = /^\/(i\/flow\/(login|signup|single_sign_on)|i\/jf\/onboarding|login|logout|signup)(\/|$)/.test(path);
  // The side menu's Post link shows only to someone signed in.
  const signedInPage = !!handle || !!one(document, '#sidebar-compose-post, a[data-testid="SideNav_NewTweet_Button"]');
  const signedOutPage = !!one(document, '[data-testid="loginButton"], [data-testid="signupButton"]');
  const scope = composerScope();
  const editor = scope ? editorIn(scope) : null;
  const button = scope ? postButtonIn(scope) : null;
  return {
    url: location.href,
    ready: document.readyState,
    visibility: document.visibilityState,
    automated: navigator.webdriver === true,
    signedIn: signInPage || (signedOutPage && !signedInPage) ? false : signedInPage ? true : null,
    handle,
    locked: /^\/account\/access(\/|$)/.test(path),
    composer: !!editor,
    inDialog: !!scope && scope !== document,
    text: editor ? editorText(editor) : '',
    postButton: button ? (isOff(button) ? 'disabled' : 'enabled') : null,
    attached: scope ? attachedIn(scope) : 0,
    uploading: !!(scope && one(scope, '[role="progressbar"]')),
    alerts: all(document, '[role="alert"]')
      .map((element) => words(element))
      .filter(Boolean)
      .slice(0, 4)
      .map((line) => line.slice(0, 240)),
    toast: toast(),
    width: window.innerWidth,
    height: window.innerHeight,
  };
}

// Posts on the page --------------------------------------------------------------

/** Where a post links to itself: its box's own link, or a /handle/status/id link with nothing after it. */
function linkOf(article: HTMLElement): string {
  const holder = article.closest('[data-href*="/status/"]')?.getAttribute('data-href') ?? '';
  if (/^\/[A-Za-z0-9_]{1,15}\/status\/\d{1,19}$/.test(holder)) return holder;
  const timed = all<HTMLAnchorElement>(article, 'a[href*="/status/"]').find((anchor) => !!anchor.querySelector('time'));
  if (timed) return timed.getAttribute('href') ?? '';
  return all<HTMLAnchorElement>(article, 'a[href*="/status/"]')
    .map((anchor) => anchor.getAttribute('href') ?? '')
    .find((href) => /^\/[A-Za-z0-9_]{1,15}\/status\/\d{1,19}$/.test(href)) ?? '';
}

/**
 * A post's buttons. The 2026 site wraps each in data-engagement-action
 * (reply, retweet, like); older pages mark them with test ids; failing both,
 * X draws them in the same order on every post.
 */
function actionsOf(article: HTMLElement): { reply: HTMLElement | null; repost: HTMLElement | null; like: HTMLElement | null; group: HTMLElement | null; views: Element | null } {
  const groups = all<HTMLElement>(article, '[role="group"]');
  const group = groups[groups.length - 1] ?? null;
  const buttons = group ? all<HTMLElement>(group, 'button') : [];
  const action = (name: string) => one<HTMLElement>(article, `[data-engagement-action="${name}"] button`) ?? one<HTMLElement>(article, `button[data-engagement-action="${name}"]`);
  return {
    reply: action('reply') ?? one<HTMLElement>(article, '[data-testid="reply"]') ?? buttons[0] ?? null,
    repost: action('retweet') ?? one<HTMLElement>(article, '[data-testid="retweet"]') ?? one<HTMLElement>(article, '[data-testid="unretweet"]') ?? buttons[1] ?? null,
    like: action('like') ?? one<HTMLElement>(article, '[data-testid="like"]') ?? one<HTMLElement>(article, '[data-testid="unlike"]') ?? buttons[2] ?? null,
    group,
    // In the buttons' row on a timeline; above it, beside the time, on a post's own page.
    views: one(article, 'a[href$="/analytics"]'),
  };
}

/** A post's views: the last number of its buttons' row label ("36 replies, 237 reposts, 2436 likes, 90177 views"), which is exact. */
export function viewsIn(rowLabel: string | null | undefined): number | undefined {
  const numbers = (rowLabel ?? '').match(/\d[\d.,\s']*\d|\d/g);
  if (!numbers || numbers.length === 0) return undefined;
  return countIn(numbers[numbers.length - 1]);
}

/** A post on the page, by its id. */
function articleOf(id: string): HTMLElement | null {
  return all<HTMLElement>(document, 'article').find((article) => statusOf(linkOf(article)) === id) ?? null;
}

/** A post's words as written: X draws emoji as pictures with the emoji as their alt text, and links shortened. */
export function richText(element: Element): string {
  let out = '';
  element.childNodes.forEach((node) => {
    if (node.nodeType === Node.TEXT_NODE) out += node.textContent ?? '';
    else if (node.nodeName === 'IMG') out += (node as HTMLImageElement).alt ?? '';
    else if (node.nodeName === 'BR') out += '\n';
    else if (node.nodeType === Node.ELEMENT_NODE) out += richText(node as Element);
  });
  return plainSpaces(out);
}

/** The first whole number in a label such as "1,204 Likes. Like", digits only, in any language's grouping. */
export function countIn(label: string | null | undefined): number {
  const match = /\d[\d.,\s']*/.exec(label ?? '');
  if (!match) return 0;
  const digits = match[0].replace(/\D/g, '');
  return digits ? Number(digits) : 0;
}

/** A shortened count as X shows it on a profile ("1.2K", "3M"), close enough for a follower chart. */
export function shortCount(text: string): number | undefined {
  const match = /(\d+(?:[.,]\d+)?)\s*([KMB])?/i.exec(text);
  if (!match) return undefined;
  const value = Number(match[1].replace(',', '.'));
  const scale = { K: 1e3, M: 1e6, B: 1e9 }[(match[2] ?? '').toUpperCase() as 'K' | 'M' | 'B'] ?? 1;
  return Number.isFinite(value) ? Math.round(value * scale) : undefined;
}

function textBoxOf(article: HTMLElement): HTMLElement | null {
  const legacy = one<HTMLElement>(article, '[data-testid="tweetText"]');
  if (legacy) return legacy;
  // The words carry their language, as lang="en"; a post it quotes is a box of its own, after them.
  return all<HTMLElement>(article, '[lang]').find((element) => element !== article && !element.closest('[role="link"] [role="link"]')) ?? null;
}

function articles(): PageArticle[] {
  const found = all<HTMLElement>(document, 'article').flatMap((article): PageArticle[] => {
    // A post quoted inside another is read with it, not as one of the page's own.
    if (article.parentElement?.closest('article')) return [];
    const link = linkOf(article);
    const id = statusOf(link);
    if (!id) return [];
    const textBox = textBoxOf(article);
    const actions = actionsOf(article);
    const time = article.querySelector('time')?.getAttribute('datetime');
    const context = words(one(article, '[data-testid="socialContext"]'));
    return [
      {
        id,
        handle: link.replace(/^\//, '').split('/')[0],
        text: textBox ? richText(textBox) : '',
        links: all<HTMLAnchorElement>(textBox ?? article, 'a[href]')
          .map((anchor) => anchor.getAttribute('title') || anchor.getAttribute('href') || '')
          .filter((href) => /^https?:\/\//.test(href)),
        postedAt: (time ? Date.parse(time) : 0) || timeOfId(id),
        replies: countIn(actions.reply?.getAttribute('aria-label')),
        reposts: countIn(actions.repost?.getAttribute('aria-label')),
        likes: countIn(actions.like?.getAttribute('aria-label')),
        views: actions.views ? (viewsIn(actions.group?.getAttribute('aria-label')) ?? shortCount(words(actions.views))) : undefined,
        reposted: !!one(article, '[data-testid="unretweet"]') || actions.repost?.getAttribute('aria-pressed') === 'true',
        // The 2026 site draws a pin icon by "Pinned"; older pages say it in a marked line.
        pinned: /pinned/i.test(context) || !!(article.closest('[data-href]') ?? article).querySelector('use[href*="icon-pin"]'),
        thumb: (one<HTMLImageElement>(article, '[data-testid="tweetPhoto"] img') ?? one<HTMLImageElement>(article, 'a[href*="/photo/"] img'))?.src || undefined,
      },
    ];
  });
  // A profile's Posts tab runs newest first, so one at the top older than the next is pinned. Only there: on
  // the Replies tab each reply sits under the older post it answers, and a post's page shows it above its replies.
  if (/^\/[A-Za-z0-9_]{1,15}\/?$/.test(location.pathname) && found.length > 1 && found[0].postedAt && found[1].postedAt && found[0].postedAt < found[1].postedAt) found[0].pinned = true;
  return found;
}

function boxOf(element: Element | null): Box {
  if (!element) return { found: false, x: 0, y: 0, width: 0, height: 0, inView: false, clear: false };
  const rect = element.getBoundingClientRect();
  const x = rect.left + rect.width / 2;
  const y = rect.top + rect.height / 2;
  const inView = rect.width > 0 && rect.height > 0 && x >= 0 && y >= 0 && x <= window.innerWidth && y <= window.innerHeight;
  // What a click there would land on: the element itself, or something of X's over it (a cookie banner, a prompt).
  const top = inView ? document.elementFromPoint(x, y) : null;
  return { found: rect.width > 0 && rect.height > 0, x, y, width: rect.width, height: rect.height, inView, clear: !!top && (top === element || element.contains(top)) };
}

/** Repost in the menu the repost button opens: older pages mark it, new ones list it first. */
function repostConfirm(): Element | null {
  const legacy = one(document, '[data-testid="retweetConfirm"]');
  if (legacy) return legacy;
  const menus = all(document, '[role="menu"]').filter(shown);
  const menu = menus[menus.length - 1];
  return menu ? (all(menu, '[role="menuitem"]').find(shown) ?? null) : null;
}

function box(target: BoxTarget, id?: string): Box {
  const scope = composerScope();
  switch (target) {
    case 'editor':
      return boxOf(scope ? editorIn(scope) : null);
    case 'post':
      return boxOf(scope ? postButtonIn(scope) : null);
    case 'reply': {
      const article = id ? articleOf(id) : null;
      return boxOf(article ? actionsOf(article).reply : null);
    }
    case 'repost': {
      const article = id ? articleOf(id) : null;
      return boxOf(article ? actionsOf(article).repost : null);
    }
    case 'repost-confirm':
      return boxOf(repostConfirm());
  }
}

// Accounts -----------------------------------------------------------------------

function bigAvatar(src: string | undefined | null): string | undefined {
  if (!src) return undefined;
  return src.replace(/_(normal|bigger|mini|x96|200x200)\./, '_400x400.');
}

/** A profile page's title is "Name (@handle) / X". */
export function nameInTitle(title: string, handle: string): string {
  const escaped = handle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = new RegExp(`^(.*?)\\s*\\(@${escaped}\\)`, 'i').exec(title);
  return match ? match[1].trim() : '';
}

function profile(handle: string): PageProfile {
  const legacy = one(document, '[data-testid="UserName"]');
  const followers = all<HTMLAnchorElement>(document, 'a[href$="/followers"], a[href$="/verified_followers"]').find((anchor) => (anchor.getAttribute('href') ?? '').toLowerCase().startsWith(`/${handle.toLowerCase()}/`));
  const avatar = one<HTMLImageElement>(document, `[data-testid="UserAvatar-Container-${handle}"] img`) ?? one<HTMLImageElement>(document, `a[href="/${handle}/photo"] img`) ?? one<HTMLImageElement>(document, 'a[href$="/photo"] img');
  const name = (legacy ? words(legacy.querySelector('span') ?? legacy).replace(/@\S+$/, '').trim() : '') || nameInTitle(document.title, handle);
  return { found: !!name, name, avatar: bigAvatar(avatar?.src), followers: followers ? shortCount(words(followers)) : undefined };
}

function me(): PageMe {
  const handle = signedInHandle();
  const menu = all(document, 'button[aria-haspopup="menu"]').find((button) => handle && words(button).endsWith(`@${handle}`));
  const legacy = one(document, '[data-testid="SideNav_AccountSwitcher_Button"]');
  const button = legacy ?? menu ?? null;
  const avatar = button ? one<HTMLImageElement>(button, 'img') : null;
  const name = button ? words(button).replace(new RegExp(`@${handle}$`), '').trim() : '';
  return { handle, name, avatar: bigAvatar(avatar?.src) };
}

// For developers, when X changes its page ---------------------------------------------

/** The test ids and roles on the page, most common first. */
function markers(): { title: string; testids: Array<[string, number]>; roles: Array<[string, number]> } {
  const count = (attribute: string) => {
    const seen = new Map<string, number>();
    all(document, `[${attribute}]`).forEach((element) => {
      const value = element.getAttribute(attribute) ?? '';
      seen.set(value, (seen.get(value) ?? 0) + 1);
    });
    return [...seen.entries()].sort((a, b) => b[1] - a[1]).slice(0, 200);
  };
  return { title: document.title, testids: count('data-testid'), roles: count('role') };
}

/** What can be typed in, pressed or followed inside `root`, with the attributes a selector could use and where each one is. */
function outline(root?: string): Array<Record<string, unknown>> {
  const scope = (root ? document.querySelector(root) : document) ?? document;
  const wanted = 'input, textarea, [contenteditable], button, [role="button"], [role="textbox"], [role="menuitem"], [role="link"], a[href], [aria-label], [role="status"], [role="alert"], [role="progressbar"], article, time, [lang]';
  return all<HTMLElement>(scope, wanted)
    .slice(0, 160)
    .map((element) => {
      const rect = element.getBoundingClientRect();
      const attributes = Array.from(element.attributes)
        .filter((attribute) => !['class', 'style', 'd'].includes(attribute.name))
        .map((attribute) => `${attribute.name}=${attribute.value.slice(0, 60)}`);
      return { tag: element.localName, attributes, text: words(element).slice(0, 60), box: [Math.round(rect.left), Math.round(rect.top), Math.round(rect.width), Math.round(rect.height)] };
    });
}

/** The HTML of the first element `root` finds, cut short. */
function html(root: string): string {
  return (document.querySelector(root)?.outerHTML ?? '').replace(/\s(class|style|d)="[^"]*"/g, '').slice(0, 40_000);
}

export function read(query: ReadQuery): unknown {
  switch (query.q) {
    case 'state':
      return state();
    case 'file-box':
      return fileBox();
    case 'box':
      return box(query.target, query.id);
    case 'articles':
      return articles();
    case 'profile':
      return profile(query.handle);
    case 'me':
      return me();
    case 'markers':
      return markers();
    case 'outline':
      return outline(query.root);
    case 'html':
      return html(query.root);
    default:
      return null;
  }
}
