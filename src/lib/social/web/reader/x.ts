/**
 * Reads x.com for Social's X window (../x.ts), changing nothing.
 *
 * X's markup changes. Its 2026 site dropped the data-testid markers it had
 * for years, so each lookup here tries those first (older pages still have
 * them) and then the 2026 structure: the post box is a textarea, buttons are
 * its design system's (data-slot="xds-button"), and a post's buttons sit in a
 * role="group" in a fixed order. Nothing is found by its words, which change
 * with the person's language.
 */

import type { Box, BoxTarget, PageArticle, PageMe, PageProfile, PageState } from '../protocol';
import { all, boxOf, countIn, drawn, editorText, holdsLink, one, pathTo, richText, shortCount, shown, visible, words } from './common';

/** X's ids are snowflakes: the time they were made, in milliseconds since this, shifted 22 bits. */
const X_EPOCH = BigInt('1288834974657');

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

const fileBoxIn = (scope: ParentNode) => one<HTMLInputElement>(scope, 'input[type="file"]');

export function fileBox(): { selector: string } {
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
 * Only one drawn bigger than a pixel: X keeps 1x1 live regions for screen
 * readers that announce each page it opens ("Home / X", December 2026).
 */
function toast(): PageState['toast'] {
  const boxes = all(document, '[data-testid="toast"], [role="alertdialog"], [role="status"], [role="alert"], [aria-live="polite"], [aria-live="assertive"]').filter(drawn);
  let said: PageState['toast'] = null;
  for (let index = boxes.length - 1; index >= 0; index -= 1) {
    const text = words(boxes[index]);
    if (!text) continue;
    const link = all<HTMLAnchorElement>(boxes[index], 'a[href*="/status/"]')
      .map((anchor) => anchor.getAttribute('href') ?? '')
      .find((href) => !!statusOf(href));
    if (link) return { text: text.slice(0, 300), status: statusOf(link), href: link, linked: true };
    said ??= { text: text.slice(0, 300), status: '', href: '', linked: holdsLink(boxes[index]) };
  }
  return said;
}

/** The menus X shows open: its Repost menu, its More menu, the account menu. */
function openMenus(): Element[] {
  return all(document, '[role="menu"]').filter(shown);
}

/** The signed-in handle: older pages mark the profile link; the 2026 site names it in the account menu button ("Name@handle"). */
function signedInHandle(): string {
  const legacy = one<HTMLAnchorElement>(document, 'a[data-testid="AppTabBar_Profile_Link"]');
  if (legacy) return (legacy.getAttribute('href') ?? '').replace(/^\//, '').split(/[/?#]/)[0];
  const menu = all(document, 'button[aria-haspopup="menu"]').find((button) => /@[A-Za-z0-9_]{1,15}$/.test(words(button)));
  const match = menu ? /@([A-Za-z0-9_]{1,15})$/.exec(words(menu)) : null;
  return match ? match[1] : '';
}

export function state(): PageState {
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
    loadingMore: loadingMore(),
    menus: openMenus().length,
  };
}

/**
 * X's spinner in the page's list, outside any post or window: more posts are
 * on their way. The 2026 site draws it as a status box of its own under the
 * last post (role="status", aria-label "Loading" in English), older pages as a
 * progressbar. Only one that takes room counts: the site also keeps an empty
 * status bar along the top, and a screen reader's status line has no height.
 */
function loadingMore(): boolean {
  return all(document, 'main [role="progressbar"], main [role="status"]').some((bar) => !bar.closest('article, [role="dialog"]') && visible(bar) && bar.getBoundingClientRect().height >= 16);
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
function actionsOf(article: HTMLElement): { reply: HTMLElement | null; repost: HTMLElement | null; like: HTMLElement | null; group: HTMLElement | null; views: Element | null; reposts: boolean; undoes: boolean } {
  const groups = all<HTMLElement>(article, '[role="group"]');
  const group = groups[groups.length - 1] ?? null;
  const buttons = group ? all<HTMLElement>(group, 'button') : [];
  const action = (name: string) => one<HTMLElement>(article, `[data-engagement-action="${name}"] button`) ?? one<HTMLElement>(article, `button[data-engagement-action="${name}"]`);
  const marked = action('retweet') ?? one<HTMLElement>(article, '[data-testid="retweet"]');
  const unmarked = action('unretweet') ?? one<HTMLElement>(article, '[data-testid="unretweet"]');
  const repost = marked ?? unmarked ?? buttons[1] ?? null;
  const pressed = repost?.getAttribute('aria-pressed');
  return {
    reply: action('reply') ?? one<HTMLElement>(article, '[data-testid="reply"]') ?? buttons[0] ?? null,
    repost,
    like: action('like') ?? one<HTMLElement>(article, '[data-testid="like"]') ?? one<HTMLElement>(article, '[data-testid="unlike"]') ?? buttons[2] ?? null,
    group,
    // In the buttons' row on a timeline; above it, beside the time, on a post's own page.
    views: one(article, 'a[href$="/analytics"]'),
    // Undo repost: the button X marks as one that takes a repost back, or says it is pressed.
    undoes: !!unmarked || pressed === 'true',
    // Repost: only the button X marks as one that reposts, never one found by its place in the row.
    reposts: !!marked && !unmarked && pressed !== 'true',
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

/**
 * A post's own words. They carry their language (lang="en"; older pages mark
 * them tweetText). A post it quotes is drawn inside it in a link box of its
 * own, on the 2026 site as an article of its own too: words there are the
 * quoted post's, never this one's, even when this one has none. The post's
 * own words sit in no link box, or in the one X draws around the whole post
 * (seen on x.com, December 2026).
 */
function textBoxOf(article: HTMLElement): HTMLElement | null {
  const own = (element: Element) => {
    if (element === article || element.closest('article') !== article) return false;
    const box = element.closest('[role="link"]');
    return !box || box === article || !article.contains(box);
  };
  const legacy = all<HTMLElement>(article, '[data-testid="tweetText"]').find(own);
  if (legacy) return legacy;
  return all<HTMLElement>(article, '[lang]').find(own) ?? null;
}

export function articles(): PageArticle[] {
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
        reposted: actions.undoes,
        repostable: actions.reposts,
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

/**
 * Repost in the menu the Repost button of the post `id` opened: the one menu
 * open, and only while that button says its menu is open where X says so
 * (aria-expanded: the 2026 site's Repost button is a menu trigger, December
 * 2026) and names no other menu as its own (aria-controls). Older pages mark
 * the item; new ones list it first. None in a menu older pages mark as Undo
 * repost's, in two menus at once, or in a menu another post's button opened
 * (its first item may be Undo repost).
 */
function repostConfirm(id?: string): Element | null {
  const menus = openMenus();
  if (menus.length !== 1) return null;
  const menu = menus[0];
  const article = id ? articleOf(id) : null;
  const button = article ? actionsOf(article).repost : null;
  if (!button) return null;
  if (button.getAttribute('aria-expanded') === 'false') return null;
  const controls = button.getAttribute('aria-controls');
  if (controls && menu.id && controls.split(/\s+/).indexOf(menu.id) < 0) return null;
  const legacy = one(menu, '[data-testid="retweetConfirm"]');
  if (legacy) return legacy;
  if (one(menu, '[data-testid="unretweetConfirm"]')) return null;
  return all(menu, '[role="menuitem"]').find(shown) ?? null;
}

export function box(target: BoxTarget, id?: string): Box {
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
      return boxOf(repostConfirm(id));
    default:
      return boxOf(null);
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

export function profile(handle: string): PageProfile {
  const legacy = one(document, '[data-testid="UserName"]');
  const followers = all<HTMLAnchorElement>(document, 'a[href$="/followers"], a[href$="/verified_followers"]').find((anchor) => (anchor.getAttribute('href') ?? '').toLowerCase().startsWith(`/${handle.toLowerCase()}/`));
  const avatar = one<HTMLImageElement>(document, `[data-testid="UserAvatar-Container-${handle}"] img`) ?? one<HTMLImageElement>(document, `a[href="/${handle}/photo"] img`) ?? one<HTMLImageElement>(document, 'a[href$="/photo"] img');
  const name = (legacy ? words(legacy.querySelector('span') ?? legacy).replace(/@\S+$/, '').trim() : '') || nameInTitle(document.title, handle);
  return { found: !!name, name, avatar: bigAvatar(avatar?.src), followers: followers ? shortCount(words(followers)) : undefined };
}

export function me(): PageMe {
  const handle = signedInHandle();
  const menu = all(document, 'button[aria-haspopup="menu"]').find((button) => handle && words(button).endsWith(`@${handle}`));
  const legacy = one(document, '[data-testid="SideNav_AccountSwitcher_Button"]');
  const button = legacy ?? menu ?? null;
  const avatar = button ? one<HTMLImageElement>(button, 'img') : null;
  const name = button ? words(button).replace(new RegExp(`@${handle}$`), '').trim() : '';
  return { handle, name, avatar: bigAvatar(avatar?.src) };
}

