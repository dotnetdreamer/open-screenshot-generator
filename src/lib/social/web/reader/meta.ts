/**
 * Reads instagram.com and threads.com for Social's Instagram and Threads
 * windows (../instagram.ts, ../threads.ts), changing nothing. Meta's pages
 * have no stable markers and their labels change with the person's
 * language, so this goes by structure: the post window is the dialog in
 * front, its words are the one text box, its buttons sit in its header
 * (Instagram) or along its foot (Threads), and posts are known by their own
 * links (/p/<code>, /reel/<code>, /@user/post/<code>). English labels are
 * tried first where Meta draws an icon and nothing else.
 *
 * Built from Meta's pages as they were in 2025; not yet checked on a live
 * account.
 */

import type { Box, BoxTarget, PageArticle, PageProfile, PageState } from '../protocol';
import { all, alerts, attachedIn, boxOf, chromeHandle, claimedElsewhere, dialogs, editorText, first, frontDialog, holdsLink, isOff, one, pathTo, plainState, pressables, richText, rightmost, shortCount, shown, visible, words } from './common';

type Host = 'instagram' | 'threads';

const TEXTBOX = ['[contenteditable="true"][role="textbox"]', 'div[contenteditable="true"]', 'textarea'];

/** The post window: the front dialog with a file box, a text box or the files being posted (a picture, a video, or a box drawn with one). */
function postWindow(): HTMLElement | null {
  return frontDialog((dialog) => !!dialog.querySelector('input[type="file"], [contenteditable="true"], img[src^="blob:"], video, [style*="blob:"]'));
}

/** A dialog in front of the post window that isn't the post window. */
function inFront(): HTMLElement | null {
  const open = dialogs();
  const front = open[open.length - 1];
  const window = postWindow();
  return front && window && front !== window ? front : null;
}

/**
 * Instagram's notice in front of the post window that only asks to be
 * acknowledged: "Video posts are now shared as reels", with one button, OK.
 * Nothing else in front is ever answered, not even with its only button: a
 * dialog with a choice in it (Discard or Cancel), or one whose one button
 * does something (Remove video), stops the post instead (blocked).
 */
function question(): HTMLElement | null {
  const front = inFront();
  if (!front) return null;
  const buttons = pressables(front).filter((button) => !!words(button));
  return /\bshared as reels?\b/i.test(spacedWords(front)) && buttons.length === 1 && /^ok$/i.test(words(buttons[0])) ? front : null;
}

/** The words `element` shows, each piece of text apart from the next: its textContent runs a line into the button after it ("reelsOK"). */
function spacedWords(element: Element): string {
  const pieces: string[] = [];
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) pieces.push(node.textContent ?? '');
  return pieces.join(' ').replace(/\s+/g, ' ').trim();
}

/**
 * Instagram's post window keeps Back on the left of its header and Next (or
 * Share) on the right: the clickable at the far right of the header row,
 * with words on it.
 */
function headerRight(dialog: HTMLElement | null): HTMLElement | null {
  if (!dialog) return null;
  const frame = dialog.getBoundingClientRect();
  return rightmost(
    pressables(dialog).filter((element) => {
      const rect = element.getBoundingClientRect();
      return rect.top - frame.top < 64 && rect.left > frame.left + frame.width / 2 && !!words(element);
    })
  );
}

/** Threads' Post button: the last clickable with words along the foot of the post window. */
function footRight(dialog: HTMLElement | null): HTMLElement | null {
  if (!dialog) return null;
  const frame = dialog.getBoundingClientRect();
  return rightmost(
    pressables(dialog).filter((element) => {
      const rect = element.getBoundingClientRect();
      return frame.bottom - rect.bottom < 90 && rect.left > frame.left + frame.width / 2 && !!words(element);
    })
  );
}

/** The shortcode of a post, from its address: /p/<code>/, /reel/<code>/, or Threads' /@user/post/<code>. */
export function codeOf(href: string | null | undefined): string {
  const match = /\/(?:p|reel|reels|tv)\/([A-Za-z0-9_-]{5,})/.exec(href ?? '') ?? /\/@[^/]+\/post\/([A-Za-z0-9_-]{5,})/.exec(href ?? '');
  return match ? match[1] : '';
}

/**
 * When an Instagram or Threads post was made, from its shortcode: the code is
 * the media id in base 64, and the id's top bits are milliseconds since
 * Instagram's epoch (2011-08-24), like X's.
 */
export function timeOfCode(code: string): number {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  // A code longer than an id's 11 characters carries more after it; only the id's part counts.
  const id = code.slice(0, 11);
  if (!/^[A-Za-z0-9_-]{5,11}$/.test(id)) return 0;
  let value = BigInt(0);
  for (const character of id) value = value * BigInt(64) + BigInt(alphabet.indexOf(character));
  const made = Number(value >> BigInt(23)) + 1314220021721;
  return made > Date.UTC(2011, 7, 1) && made < Date.UTC(2100, 0, 1) ? made : 0;
}

/**
 * The signed-in account's handle, from its profile link in the site's own
 * menu (chromeHandle), never from a feed, where every post links to whoever
 * wrote it. '' when the menu can't say.
 */
function signedInHandle(host: Host): string {
  if (host === 'threads') {
    return chromeHandle(all<HTMLAnchorElement>(document, 'a[href^="/@"]'), (href) => (/^\/@([A-Za-z0-9._]{1,30})\/?$/.exec(href) ?? [])[1] ?? '');
  }
  // Instagram's menu links to the profile with its picture in it.
  const links = all<HTMLAnchorElement>(document, 'a[href^="/"]').filter((anchor) => !!anchor.querySelector('img'));
  return chromeHandle(links, (href) => (/^\/([A-Za-z0-9._]{1,30})\/$/.exec(href) ?? [])[1] ?? '');
}

/** Instagram's Create in its side menu: its English label, else the menu item just above the profile link. */
function instagramCreate(): HTMLElement | null {
  for (const label of ['New post', 'Create']) {
    const icon = all<SVGElement>(document, `svg[aria-label="${label}"]`).find(visible);
    const clickable = icon?.closest('a, [role="link"], [role="button"], button') as HTMLElement | null;
    if (clickable) return clickable;
  }
  const handle = signedInHandle('instagram');
  const items = all<HTMLElement>(document, 'a[href], [role="link"], [role="button"]')
    .filter((element) => visible(element) && element.getBoundingClientRect().left < 260 && !!element.querySelector('svg, img') && !element.parentElement?.closest('a[href], [role="link"], [role="button"]'))
    .sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top);
  const index = items.findIndex((element) => element.getAttribute('href') === `/${handle}/`);
  return index > 0 ? items[index - 1] : null;
}

/** Threads' way into a new post: its "What's new?" at the top of the feed, else Create in its side menu. */
function threadsStart(): HTMLElement | null {
  for (const label of ['Create', 'New thread', 'Create a post']) {
    const icon = all<SVGElement>(document, `svg[aria-label="${label}"]`).find(visible);
    const clickable = icon?.closest('a, [role="link"], [role="button"], button') as HTMLElement | null;
    if (clickable) return clickable;
  }
  return null;
}

/** The menus the page shows open. */
function openMenus(): HTMLElement[] {
  return all<HTMLElement>(document, '[role="menu"], [role="listbox"]').filter(visible);
}

/** What Instagram's Create menu draws an item as: a link or a button, outermost. */
const MENU_ITEM = 'a, [role="link"], [role="button"], button, [role="menuitem"], [role="option"]';

/**
 * Post, in what Instagram's Create has just opened (Create can offer a short
 * menu first: Post, Live video, AI, in whatever order Instagram draws them).
 * Only the item named Post (its icon's label or title, or its own words, in
 * English: Instagram marks its items with nothing else that stays put across
 * languages), never an item by its place: another one can come first. Only
 * the one such item, inside the one menu open (none was before Create was
 * pressed: instagram.ts), and never in a menu that a link says is another
 * trigger's (claimedElsewhere). With no menu open (Create's short menu drawn
 * as a box of its own), the one item named Post anywhere but in a post. null
 * when there is none, or more than one.
 */
function createPost(): HTMLElement | null {
  const menus = openMenus();
  if (menus.length > 1) return null;
  const menu = menus[0] ?? null;
  if (menu && claimedElsewhere(instagramCreate(), menu)) return null;
  const named = (item: Element) =>
    words(item) === 'Post' || all(item, 'svg').some((icon) => icon.getAttribute('aria-label') === 'Post' || words(one(icon, 'title')) === 'Post');
  const items = all<HTMLElement>(menu ?? document, MENU_ITEM).filter(
    (item) => visible(item) && !item.parentElement?.closest(MENU_ITEM) && !item.closest('article, [role="article"]') && named(item)
  );
  return items.length === 1 ? items[0] : null;
}

/** Meta's toasts and confirmations ("Posted. View", "Your post has been shared."), with the post a link goes to. */
function toast(): PageState['toast'] {
  const boxes = all<HTMLElement>(document, '[role="alert"], [role="status"], [aria-live="polite"], [aria-live="assertive"]').filter(visible);
  for (let index = boxes.length - 1; index >= 0; index -= 1) {
    const text = words(boxes[index]);
    if (!text) continue;
    const link = all<HTMLAnchorElement>(boxes[index], 'a[href]').map((anchor) => anchor.getAttribute('href') ?? '').find((href) => !!codeOf(href));
    return { text: text.slice(0, 300), status: link ? codeOf(link) : '', href: link ?? '', linked: holdsLink(boxes[index]) };
  }
  return null;
}

export function state(host: Host): PageState {
  const path = location.pathname;
  const signInPage = host === 'instagram' ? /^\/(accounts\/(login|emailsignup|onetap)|challenge\/action)(\/|$)/.test(path) : /^\/(login|signup)(\/|$)/.test(path);
  const handle = signedInHandle(host);
  const window = postWindow();
  const editor = first(window, TEXTBOX);
  const file = window ? one<HTMLInputElement>(window, 'input[type="file"]') : null;
  const attached = attachedIn(window);
  const right = host === 'instagram' ? headerRight(window) : null;
  const post = host === 'threads' ? footRight(window) : right;
  const asking = !!question();
  const step =
    host === 'threads'
      ? !window ? 'none' : editor ? 'compose' : 'other'
      : !window
        ? 'none'
        : editor
          ? 'caption'
          : file && attached === 0 && !right
            ? 'pick'
            : right
              ? 'media'
              : 'busy';
  return {
    ...plainState(),
    signedIn: signInPage ? false : handle ? true : null,
    handle,
    locked: /^\/(challenge|accounts\/suspended|accounts\/disabled)(\/|$)/.test(path),
    composer: !!editor,
    inDialog: !!window,
    text: editor ? editorText(editor) : '',
    postButton: post ? (isOff(post) ? 'disabled' : 'enabled') : null,
    attached,
    uploading: !!(window && all(window, '[role="progressbar"]').some(shown)),
    alerts: alerts(),
    toast: toast(),
    step,
    // Instagram's crop and edit steps are both 'media': its heading tells one from the next, in any language.
    stepKey: window ? words(first(window, ['h1', 'h2', '[role="heading"]'])) : '',
    nextButton: right ? (isOff(right) ? 'disabled' : 'enabled') : null,
    asking,
    blocked: !asking && !!inFront(),
    menus: openMenus().length,
  };
}

/**
 * On an Instagram post's own page, its caption as Instagram drew it in 2026:
 * the first block under the post that names the post's author beside a time
 * that isn't a link (each comment's time links to the comment, and the date
 * under the post to the post), with the caption's words next to that. null
 * when the page shows no such block.
 */
function captionOnPage(): { text: string; time: string } | null {
  const main = one(document, 'main') ?? document.body;
  // The post's author: the first link to a profile the page draws, in the post's header. Accounts tagged in a
  // picture link from it too, but aren't drawn until someone taps the picture.
  const owner = all<HTMLAnchorElement>(main, 'a[href]')
    .filter(shown)
    .map((anchor) => /^\/([A-Za-z0-9._]{1,30})\/$/.exec(anchor.getAttribute('href') ?? '')?.[1] ?? '')
    .find((handle) => !!handle);
  const time = all(main, 'time[datetime]').find((element) => !element.closest('a[href]'));
  if (!owner || !time) return null;
  let header: Element | null = time;
  for (let depth = 0; depth < 5 && header && header !== main; depth += 1) {
    const beside: Element | null = header.nextElementSibling;
    if (beside && !beside.querySelector('time') && words(beside)) {
      const byAuthor = all<HTMLAnchorElement>(header, 'a[href]').some((anchor) => anchor.getAttribute('href') === `/${owner}/`);
      return byAuthor ? { text: richText(beside).trim(), time: time.getAttribute('datetime') ?? '' } : null;
    }
    header = header.parentElement;
  }
  return null;
}

/**
 * Whether the page itself says the post has a caption, from the title it
 * gives for link previews ('Pine on Instagram: "Launch day"'): true or false,
 * or null when it gives none or says it in a way that can't be read.
 */
function captionSaid(): boolean | null {
  const title = one(document, 'meta[property="og:title"]')?.getAttribute('content') ?? '';
  if (!title) return null;
  if (/:\s*["“„«][\s\S]*["”“»]\s*$/.test(title)) return true;
  return / on Instagram$/.test(title.trim()) ? false : null;
}

/** The box Threads draws each post in, a quoted post in one of its own inside it. */
const PRESSABLE = '[data-pressable-container="true"]';

/** The handle a link to someone's Threads profile goes to (/@handle), or '' for any other link. */
const profileIn = (href: string | null) => /^\/@([A-Za-z0-9._]{1,30})\/?(?:[?#]|$)/.exec(href ?? '')?.[1] ?? '';

/**
 * A Threads post's own words in its box: a block of words after the post's
 * own date link (`dated`, its header's last part: the poster's picture, name
 * and topic sit before it) and before anything that isn't the post's own,
 * whichever comes first: a post it quotes (a box of its own inside this one),
 * a link to another post, a picture (the post's photos, a link's card, a
 * quoted post's poster), or a link to another account's profile outside the
 * words (a quoted post's poster). Threads draws a post that way, its quoted
 * post in a box with its own link and time (threads.com/@zuck, December
 * 2026); a quoted post drawn without that box still begins with its poster's
 * link or picture, or its own link. A mention or a link inside the words is
 * part of them. Never a block inside the quoted post's box, or around it or
 * around any post's link and time, as its words hold the quoted post's too.
 * The longest such block, or null for none.
 */
function ownWords(box: HTMLElement, dated: HTMLAnchorElement, code: string, author: string): HTMLElement | null {
  const after = (element: Element) => !dated.contains(element) && !!(dated.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING);
  const starts = [
    all(box, '[data-pressable-container="true"]').find((holder) => holder !== box && after(holder)),
    all<HTMLAnchorElement>(box, 'a[href*="/post/"]').find((link) => after(link) && codeOf(link.getAttribute('href')) !== code),
    all(box, 'img, video').find((media) => {
      const size = media.getBoundingClientRect();
      return after(media) && size.width >= 24 && size.height >= 24;
    }),
    all<HTMLAnchorElement>(box, 'a[href^="/@"]').find((link) => {
      const handle = profileIn(link.getAttribute('href'));
      return after(link) && !!handle && handle.toLowerCase() !== author.toLowerCase();
    }),
  ].filter((start): start is Element => !!start);
  const end = starts.reduce<Element | null>((first, start) => (!first || start.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING ? start : first), null);
  // Before the end; or holding it as words hold a link (a mention), with no block of words of its own inside it:
  // a block around the words and what follows them holds the other post's words too, and one that holds a picture
  // or a quoted post's box holds more than words.
  const before = (element: Element) => {
    if (!end) return true;
    if (element.contains(end)) return end.localName === 'a' && !all(element, 'span[dir="auto"], div[dir="auto"]').some((inner) => !inner.closest('a'));
    return !!(element.compareDocumentPosition(end) & Node.DOCUMENT_POSITION_FOLLOWING);
  };
  const own = (element: Element) => {
    const holder = element.closest('[data-pressable-container="true"]');
    if (holder && holder !== box && box.contains(holder)) return false;
    if (element.querySelector('[data-pressable-container="true"]')) return false;
    return !all<HTMLAnchorElement>(element, 'a[href*="/post/"]').some((link) => !!link.querySelector('time'));
  };
  return (
    all<HTMLElement>(box, 'span[dir="auto"], div[dir="auto"]')
      .filter((element) => !element.closest('a') && words(element).length > 0 && after(element) && before(element) && own(element))
      .sort((a, b) => words(b).length - words(a).length)[0] ?? null
  );
}

/** The posts the page shows, by their own links. */
export function posts(host: Host): PageArticle[] {
  const seen = new Map<string, PageArticle>();
  if (host === 'instagram') {
    // A profile's grid: each tile links to its post. The words are in the tile's picture's alt text, when Instagram writes them there.
    all<HTMLAnchorElement>(document, 'main a[href*="/p/"], main a[href*="/reel/"]').forEach((anchor) => {
      const href = anchor.getAttribute('href') ?? '';
      const code = codeOf(href);
      if (!code || seen.has(code)) return;
      const picture = one<HTMLImageElement>(anchor, 'img');
      const place = anchor.getBoundingClientRect();
      seen.set(code, { id: code, handle: /^\/([A-Za-z0-9._]{1,30})\/(?:p|reel)\//.exec(href)?.[1] ?? '', text: picture?.alt ?? '', links: [], postedAt: timeOfCode(code), replies: 0, reposts: 0, likes: 0, reposted: false, pinned: false, thumb: picture?.src || undefined, top: place.top, bottom: place.bottom });
    });
    // A post's own page: its caption, read where Instagram draws it (captionOnPage). Said to be drawn only when the
    // caption was found, or when the page has drawn the post's comments or date and says itself that the post has no
    // caption (captionSaid). Otherwise it isn't drawn, so the post is "can't tell": a page that says it has a caption
    // the reader can't find, or says nothing either way, never reads as a post without one.
    const code = codeOf(location.pathname);
    if (code) {
      const caption = captionOnPage();
      const said = captionSaid();
      const shownTimes = all(document, 'main time[datetime]').length > 0;
      seen.set(code, {
        id: code,
        handle: '',
        text: caption?.text ?? '',
        links: [],
        postedAt: (caption?.time ? Date.parse(caption.time) : 0) || timeOfCode(code),
        replies: 0,
        reposts: 0,
        likes: 0,
        reposted: false,
        pinned: false,
        drawn: caption ? true : said === false && shownTimes,
      });
    }
    return [...seen.values()];
  }
  // Threads: each post holds a link to itself around its time. A post it quotes is drawn inside it, with its own link
  // and time, and is never one of the page's own: not one in a box inside another post's box (threads.com, December
  // 2026), nor one whose link comes after another post's own in the same box (a quoted post drawn without a box).
  all<HTMLAnchorElement>(document, 'a[href*="/post/"]').forEach((anchor) => {
    const href = anchor.getAttribute('href') ?? '';
    const code = codeOf(href);
    if (!code || seen.has(code) || !anchor.querySelector('time')) return;
    const holder = anchor.closest(PRESSABLE) as HTMLElement | null;
    if (holder?.parentElement?.closest(PRESSABLE)) return;
    const box = holder ?? (anchor.parentElement?.parentElement?.parentElement?.parentElement as HTMLElement | null);
    if (box && all<HTMLAnchorElement>(box, 'a[href*="/post/"]').find((link) => !!codeOf(link.getAttribute('href')) && !!link.querySelector('time')) !== anchor) return;
    const time = anchor.querySelector('time')?.getAttribute('datetime');
    const author = /^\/@([^/]+)\/post\//.exec(href)?.[1] ?? '';
    const textBox = box ? ownWords(box, anchor, code, author) : null;
    const place = (box ?? anchor).getBoundingClientRect();
    seen.set(code, {
      id: code,
      handle: author,
      text: textBox ? textBox.innerText || words(textBox) : '',
      links: [],
      postedAt: (time ? Date.parse(time) : 0) || timeOfCode(code),
      replies: 0,
      reposts: 0,
      likes: 0,
      reposted: false,
      pinned: false,
      top: place.top,
      bottom: place.bottom,
    });
  });
  return [...seen.values()];
}

export function profile(host: Host, handle: string): PageProfile {
  // "Name (@handle) • Instagram photos and videos", "Name (@handle) on Threads".
  const named = new RegExp(`^(.*?)\\s*\\(@${handle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\)`, 'i').exec(document.title);
  const name = named ? named[1].trim() : '';
  const avatar = first<HTMLImageElement>(document, host === 'instagram' ? ['header img', 'main img[alt*="profile" i]'] : ['main img[alt*="profile" i]', 'img[alt*="profile" i]']);
  const followers = all<HTMLElement>(document, host === 'instagram' ? 'header a[href$="/followers/"] span[title], header a[href$="/followers/"], header li' : 'main span, main div[role="button"] span')
    .map((element) => element.getAttribute('title') || words(element))
    .find((text) => /follow/i.test(text) || /^[\d.,]+$/.test(text));
  return { found: !!name, name, avatar: avatar?.src || undefined, followers: followers ? shortCount(followers) : undefined };
}

export function fileBox(): { selector: string } {
  const window = postWindow();
  const input = window ? one<HTMLInputElement>(window, 'input[type="file"]') : null;
  return { selector: input ? pathTo(input) : '' };
}

export function box(host: Host, target: BoxTarget): Box {
  const window = postWindow();
  const asking = question();
  switch (target) {
    case 'start':
      return boxOf(host === 'instagram' ? instagramCreate() : threadsStart());
    case 'option':
      return boxOf(createPost());
    case 'editor':
      return boxOf(first(window, TEXTBOX));
    case 'next':
      // A notice over the window is acknowledged with its one button first.
      if (asking) return boxOf(pressables(asking).find((button) => !!words(button)) ?? null);
      // Next, never Share or Post: the step with the text box draws those in Next's place.
      if (first(window, TEXTBOX)) return boxOf(null);
      return boxOf(host === 'threads' ? footRight(window) : headerRight(window));
    case 'post':
      return boxOf(host === 'threads' ? footRight(window) : headerRight(window));
    case 'close':
      return boxOf(window ? rightmost(pressables(window).filter((button) => !words(button) && button.getBoundingClientRect().top - window.getBoundingClientRect().top < 64)) : null);
    default:
      return boxOf(null);
  }
}
