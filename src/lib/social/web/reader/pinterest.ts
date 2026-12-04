/**
 * Reads pinterest.com for Social's Pinterest window (../pinterest.ts),
 * changing nothing. Pinterest marks the parts of its pages with
 * data-test-id names, which stay put across languages: the Pin creation
 * tool's file box, title, description, link and board picker, its Publish
 * button, and the toast that links to the new Pin.
 */

import type { Box, BoxTarget, PageArticle, PageMe, PageProfile, PageState } from '../protocol';
import { all, alerts, attachedIn, boxOf, editorText, first, holdsLink, one, pathTo, plainState, shortCount, shown, switchOf, visible, words } from './common';

/** The id of a Pin a link goes to: /pin/<id>/. */
export function pinOf(href: string | null | undefined): string {
  const match = /\/pin\/(\d{5,25})(?:[/?#]|$)/.exec(href ?? '');
  return match ? match[1] : '';
}

const TITLE = ['#storyboard-selector-title', '[data-test-id="pin-draft-title"] input', 'input[id*="title" i]', 'textarea[id*="title" i]'];
const DESCRIPTION = [
  '[data-test-id="storyboard-description-field-container"] [contenteditable="true"]',
  '[data-test-id="pin-draft-description"] [contenteditable="true"]',
  '#storyboard-selector-description',
  'textarea[id*="description" i]',
  '[contenteditable="true"][role="combobox"]',
  '[contenteditable="true"]',
];
const LINK = ['#WebsiteField', '[data-test-id="pin-draft-link"] input', 'input[id*="link" i]', 'input[type="url"]'];

function publishButton(): HTMLElement | null {
  return first(document, ['[data-test-id="storyboard-creation-nav-done"] button', 'button[data-test-id="storyboard-creation-nav-done"]', '[data-test-id="board-dropdown-save-button"]']);
}

function boardButton(): HTMLElement | null {
  return first(document, ['[data-test-id="board-dropdown-select-button"]', 'button[data-test-id="board-dropdown-select-button"]', '[data-test-id="storyboard-selector-board"] button']);
}

/** The board picker's rows, once it is open. */
function boardRows(): HTMLElement[] {
  return all<HTMLElement>(document, '[data-test-id^="board-row-"], [data-test-id="boardWithoutSection"], [role="listbox"] [role="option"], [data-test-id="board-picker"] [role="button"]').filter(visible);
}

const rowName = (row: HTMLElement) => (row.getAttribute('data-test-id') ?? '').replace(/^board-row-/, '') || words(one(row, '[title]') ?? row);

function toast(): PageState['toast'] {
  const boxes = all<HTMLElement>(document, '[data-test-id="toast"], [data-test-id*="toast" i], [role="alert"], [role="status"]').filter((box) => visible(box) && !!words(box));
  const box = boxes[boxes.length - 1];
  if (!box) return null;
  const link = all<HTMLAnchorElement>(box, 'a[href]').map((anchor) => anchor.getAttribute('href') ?? '').find((href) => !!pinOf(href)) ?? '';
  return { text: words(box).slice(0, 300), status: pinOf(link), href: link, linked: holdsLink(box) };
}

function signedInHandle(): string {
  const link = first<HTMLAnchorElement>(document, ['[data-test-id="header-profile"] a', 'a[data-test-id="header-profile"]', 'div[data-test-id="header-profile"] a[href]']);
  return link ? (link.getAttribute('href') ?? '').replace(/^\//, '').split('/')[0] : '';
}

export function state(): PageState {
  const path = location.pathname;
  const title = first<HTMLInputElement>(document, TITLE);
  const description = first(document, DESCRIPTION.filter((selector) => !selector.startsWith('[contenteditable')).concat(title ? DESCRIPTION.slice(-2) : []));
  const publish = publishButton();
  const board = boardButton();
  // Each file once, however many of Pinterest's previews show it.
  const pictures = attachedIn(document, '[data-test-id="storyboard-upload-preview"] img, [data-test-id="pin-draft-image"] img');
  return {
    ...plainState(),
    signedIn: /^\/(login|signup)(\/|$)/.test(path) ? false : signedInHandle() || !!publish ? true : null,
    handle: signedInHandle(),
    composer: !!title || !!description,
    inDialog: false,
    text: description ? editorText(description) : '',
    postButton: switchOf(publish),
    attached: pictures,
    uploading: !!one(document, '[data-test-id="storyboard-upload-progress"], [role="progressbar"]'),
    alerts: alerts(),
    toast: toast(),
    step: !title && !description ? 'none' : pictures > 0 ? 'details' : 'pick',
    settings: {
      title: title ? title.value : '',
      link: (first<HTMLInputElement>(document, LINK)?.value ?? ''),
      board: board ? words(board) : '',
      boardsOpen: boardRows().length > 0 ? 'yes' : '',
    },
  };
}

export function fileBox(): { selector: string } {
  const input = one<HTMLInputElement>(document, '#storyboard-upload-input, [data-test-id="storyboard-upload-input"]') ?? one<HTMLInputElement>(document, 'input[type="file"]');
  return { selector: input ? pathTo(input) : '' };
}

export function box(target: BoxTarget, _id?: string, name?: string): Box {
  switch (target) {
    case 'title':
      return boxOf(first(document, TITLE));
    case 'editor':
    case 'description':
      return boxOf(first(document, DESCRIPTION));
    case 'link':
      return boxOf(first(document, LINK));
    case 'board':
      return boxOf(boardButton());
    case 'option': {
      const wanted = (name ?? '').trim().toLowerCase();
      const rows = boardRows();
      return boxOf(rows.find((row) => rowName(row).trim().toLowerCase() === wanted) ?? null);
    }
    case 'post':
      return boxOf(publishButton());
    default:
      return boxOf(null);
  }
}

/** The boards the open board picker lists. */
export function boards(): Array<{ id: string; name: string }> {
  const names = new Set<string>();
  boardRows().forEach((row) => {
    const name = rowName(row).trim();
    if (name) names.add(name);
  });
  return [...names].map((name) => ({ id: name, name }));
}

/**
 * A Pin's own page: the close-up Pinterest draws the Pin in (closeup-body),
 * which holds its picture or video, title and words. Pinterest lists more
 * Pins and other things below it (recommendations, shop cards), each with
 * its own title and words, so only the close-up it marks as the Pin's is
 * read: a page without that mark says nothing about the Pin.
 */
const CLOSEUP_BODY = '[data-test-id="closeup-body"]';
/** What shows the Pin itself inside the close-up: its picture or video, as Pinterest marks them (an avatar's picture isn't the Pin). */
const CLOSEUP_PICTURE = ['[data-test-id="pin-closeup-image"]', '[data-test-id="closeup-image"]', '[data-test-id="visual-content-container"]', '[data-test-id="closeup-video"]'];
const PIN_TITLE = ['[data-test-id="pinTitle"] h1', '[data-test-id="closeup-title"] h1', '[data-test-id="closeup-title"]', 'h1'];
const PIN_WORDS = ['[data-test-id="truncated-description"]', '[data-test-id="pin-description"]', '[data-test-id="description-content-container"]', '[data-test-id="closeup-description"]'];

/** The one close-up the page shows: null for none, and for two (which one is this Pin's can't be told). */
function closeupBody(): HTMLElement | null {
  const bodies = all<HTMLElement>(document, CLOSEUP_BODY).filter((body) => visible(body) && !body.parentElement?.closest(CLOSEUP_BODY));
  return bodies.length === 1 ? bodies[0] : null;
}

/**
 * How Pinterest marks other Pins and ads it shows beside a Pin: never the
 * Pin's own part, whatever it holds (a recommendation can show the Pin's own
 * picture among its own).
 */
const OTHER_PINS = /recommend|related|similar|more-?ideas|promot|sponsor|carousel|(^|[-_])ads?([-_]|$)/i;
/** How it marks shopping parts: a product Pin's own close-up is one, when it holds the Pin's picture; any other is a product beside it. */
const SHOPPING = /shop|product/i;

/** Whether `element` sits in a part of the close-up `block` that Pinterest marks as another Pin's or an ad's (OTHER_PINS). */
function inOtherPins(element: Element, block: Element): boolean {
  for (let node: Element | null = element; node && node !== block; node = node.parentElement) if (OTHER_PINS.test(node.getAttribute('data-test-id') ?? '')) return true;
  return false;
}

/**
 * Whether `element`, inside the close-up `block`, belongs to something the
 * close-up shows beside the Pin (`own`) rather than to the Pin: it sits in a
 * link to another Pin, in a part Pinterest marks as another Pin's or an ad's
 * (OTHER_PINS, whatever that part holds), in a shopping part (SHOPPING) that
 * doesn't hold the Pin's own picture, or in a card with a picture of its own
 * (100 pixels wide or more, not the Pin's `picture`) drawn before it, as a
 * recommended item has.
 */
function besideThePin(element: Element, block: Element, own: string, picture: Element | null): boolean {
  for (let node: Element | null = element; node && node !== block; node = node.parentElement) {
    if (node.localName === 'a' && pinOf(node.getAttribute('href')) && pinOf(node.getAttribute('href')) !== own) return true;
    const mark = node.getAttribute('data-test-id') ?? '';
    if (OTHER_PINS.test(mark)) return true;
    if (picture && node.contains(picture)) continue;
    if (SHOPPING.test(mark)) return true;
    const card = all(node, 'img, video').some(
      (media) => media.getBoundingClientRect().width >= 100 && !picture?.contains(media) && !!(media.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING)
    );
    if (card) return true;
  }
  return false;
}

/**
 * Whether `element` holds anything the close-up shows beside the Pin (`own`):
 * a part Pinterest marks as another Pin's or an ad's (OTHER_PINS), a link to
 * another Pin, a shopping part that doesn't hold the Pin's own `picture`, or
 * a picture or video of its own (100 pixels wide or more, not the Pin's). A
 * box of words around one of those has that one's words in its text too.
 */
function holdsBeside(element: Element, own: string, picture: Element | null): boolean {
  return all(element, '*').some((inner) => {
    const mark = inner.getAttribute('data-test-id') ?? '';
    if (OTHER_PINS.test(mark)) return true;
    const pin = inner.localName === 'a' ? pinOf(inner.getAttribute('href')) : '';
    if (pin && pin !== own) return true;
    if (SHOPPING.test(mark) && !(picture && inner.contains(picture))) return true;
    return (inner.localName === 'img' || inner.localName === 'video') && inner.getBoundingClientRect().width >= 100 && !picture?.contains(inner);
  });
}

/**
 * The one text `selectors` find in `block`, read by `read`: '' when they find
 * none, and when they find more than one that differ, as then which is the
 * Pin's own can't be told (a part of the page the Pin shares with something
 * else's title or words). An element inside another one found is the same.
 */
function onlyText(block: Element, selectors: string[], read: (element: HTMLElement) => string): string {
  const found = selectors.flatMap((selector) => all<HTMLElement>(block, selector).filter(visible));
  const outer = found.filter((element) => !found.some((other) => other !== element && other.contains(element)));
  const texts = [...new Set(outer.map((element) => read(element).trim()).filter(Boolean))];
  return texts.length === 1 ? texts[0] : '';
}

/**
 * The Pins a profile or a board shows, by their own links; each one's text
 * there is its picture's alt text. On a Pin's own page, that Pin too, with
 * its title and its words as its close-up shows them (closeupBody), and only
 * where it shows one title and one set of words (onlyText). `drawn` once the
 * close-up shows the Pin itself; a page without the close-up's mark reads no
 * title or words and is never drawn, so the Pin can't be told from another.
 * It takes the place of any tile that links to it.
 */
export function articles(): PageArticle[] {
  const seen = new Map<string, PageArticle>();
  all<HTMLAnchorElement>(document, 'a[href*="/pin/"]').forEach((anchor) => {
    const id = pinOf(anchor.getAttribute('href'));
    if (!id || seen.has(id) || !shown(anchor)) return;
    const picture = one<HTMLImageElement>(anchor, 'img');
    seen.set(id, { id, handle: '', text: picture?.alt || anchor.getAttribute('aria-label') || '', links: [], postedAt: 0, replies: 0, reposts: 0, likes: 0, reposted: false, pinned: false, thumb: picture?.src || undefined, url: `https://www.pinterest.com/pin/${id}/` });
  });
  const own = pinOf(location.pathname);
  if (own) {
    const block = closeupBody();
    // The close-up's picture, outside any tile linking to another Pin and any part marked as another Pin's or an ad's.
    const picture = block ? (CLOSEUP_PICTURE.flatMap((selector) => all(block, selector)).find((element) => shown(element) && !element.closest('a[href*="/pin/"]') && !inOtherPins(element, block)) ?? null) : null;
    // Only the Pin's own title and words: never another Pin's, a recommendation's, a product's or an ad's beside it,
    // and never a box of words that holds one of those too.
    const pins = (read: (element: HTMLElement) => string) => (element: HTMLElement) => (block && (besideThePin(element, block, own, picture) || holdsBeside(element, own, picture)) ? '' : read(element));
    seen.set(own, {
      id: own,
      handle: '',
      title: block ? onlyText(block, PIN_TITLE, pins((element) => words(element))) : '',
      text: block ? onlyText(block, PIN_WORDS, pins((element) => element.innerText || words(element))) : '',
      links: [],
      postedAt: 0,
      replies: 0,
      reposts: 0,
      likes: 0,
      reposted: false,
      pinned: false,
      url: `https://www.pinterest.com/pin/${own}/`,
      drawn: !!picture,
    });
  }
  return [...seen.values()];
}

export function profile(): PageProfile {
  const name = words(first(document, ['[data-test-id="profile-name"]', 'h1']));
  const avatar = first<HTMLImageElement>(document, ['[data-test-id="gestalt-avatar-svg"] img', '[data-test-id="profile-image"] img', 'main img[alt]']);
  const followers = all(document, '[data-test-id="profile-followers-count"], [data-test-id="profile-following-count"] ~ *, div[data-test-id*="follower"]').map(words).find((text) => /\d/.test(text));
  return { found: !!name, name, avatar: avatar?.src || undefined, followers: followers ? shortCount(followers) : undefined };
}

export function me(): PageMe {
  return { handle: signedInHandle(), name: '', url: signedInHandle() ? `/${signedInHandle()}/` : '' };
}

