/**
 * What every site's reader shares (reader.ts and the files beside this one):
 * finding what a person can see, where it is and whether a click there would
 * land on it, the words in a post box, and the developer questions (outline,
 * html, markers, probe, links) that show what a page has when a site
 * changes. Nothing here changes the page.
 */

import type { Box, PageState } from '../protocol';

const NO_BREAK = String.fromCharCode(0xa0);
const ZERO_WIDTH = String.fromCharCode(0x200b);

export const one = <T extends Element>(scope: ParentNode, selector: string) => scope.querySelector<T>(selector);
export const all = <T extends Element>(scope: ParentNode, selector: string) => Array.from(scope.querySelectorAll<T>(selector));
export const words = (element: Element | null | undefined) => (element?.textContent ?? '').replace(/\s+/g, ' ').trim();
export const plainSpaces = (text: string) => text.split(NO_BREAK).join(' ').split(ZERO_WIDTH).join('');

export const shown = (element: Element) => {
  const rect = element.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
};

/**
 * On the page for a person to see, if they scrolled to it. Sites keep
 * windows they aren't showing in the page, and those must never be typed in.
 */
export const visible = (element: Element) =>
  shown(element) && getComputedStyle(element).visibility !== 'hidden' && !element.closest('[aria-hidden="true"], [inert], [hidden]');

/**
 * On the page for a person to see, and bigger than a pixel each way: sites
 * keep 1x1 boxes for screen readers (X announces each page it opens in one,
 * "Home / X"), and those are no one's toast.
 */
export const drawn = (element: Element) => {
  const rect = element.getBoundingClientRect();
  return visible(element) && rect.width > 1 && rect.height > 1;
};

/** The ids an element names in one of its ARIA links (aria-controls, aria-labelledby), in order. */
export const idsIn = (element: Element | null | undefined, attribute: string) => (element?.getAttribute(attribute) ?? '').split(/\s+/).filter(Boolean);

/**
 * Whether a link of the trigger's or the menu's says the menu is another
 * trigger's: the trigger names the menus it controls (aria-controls) and
 * this isn't one, or the menu is labelled (aria-labelledby) by an element
 * that opens menus of its own (aria-haspopup) and isn't `trigger`: another
 * post's button. A plain label (a heading) says nothing either way.
 */
export function claimedElsewhere(trigger: Element | null, menu: Element): boolean {
  const controls = idsIn(trigger, 'aria-controls');
  if (controls.length > 0 && !(menu.id && controls.includes(menu.id))) return true;
  return idsIn(menu, 'aria-labelledby').some((id) => {
    const element = menu.ownerDocument.getElementById(id);
    return !!element && element !== trigger && element.hasAttribute('aria-haspopup');
  });
}

/**
 * Whether `menu` is the one `trigger` opened, as the two say in their own
 * ARIA links: the trigger says its menu is open (aria-expanded="true"), and
 * names this menu among the ones it controls (aria-controls), or the menu
 * names the trigger as what labels it (aria-labelledby); and no link says
 * the menu is another trigger's (claimedElsewhere). Base UI, which x.com's
 * menus are built on, draws both links on an open menu: the trigger's
 * aria-controls, and the menu's aria-labelledby naming the trigger unless the
 * site labels it itself (Base UI 1.0 to 1.9, read in its source, December
 * 2026).
 */
export function opened(trigger: Element, menu: Element): boolean {
  if (trigger.getAttribute('aria-expanded') !== 'true') return false;
  if (claimedElsewhere(trigger, menu)) return false;
  const controlsIt = !!menu.id && idsIn(trigger, 'aria-controls').includes(menu.id);
  const labelledByIt = !!trigger.id && idsIn(menu, 'aria-labelledby').includes(trigger.id);
  return controlsIt || labelledByIt;
}

/**
 * Whether a toast holds a link of any kind, even one with no address yet: a
 * toast that offers to take the person somewhere tells them about something
 * the site did ("Your post was sent. View"), never why it said no.
 */
export function holdsLink(box: Element): boolean {
  return !!box.querySelector('a, [role="link"]');
}

/**
 * Whether `element` is part of the page's own menus (a bar kept on screen,
 * fixed or sticky, outside the page's main content), not something the page
 * lists: a post, an author's picture in a feed, a dialog.
 */
export function inChrome(element: Element, kept = true): boolean {
  if (element.closest('main, [role="main"], article, [role="article"], [role="dialog"], [role="feed"]')) return false;
  if (!kept) return true;
  for (let node: Element | null = element; node && node !== document.body; node = node.parentElement) {
    const position = getComputedStyle(node).position;
    if (position === 'fixed' || position === 'sticky') return true;
  }
  return false;
}

/** A link to the site's home page, as a site's menu has (its logo, its Home). */
function linksHome(scope: Element): boolean {
  return all<HTMLAnchorElement>(scope, 'a[href]').some((anchor) => {
    const href = anchor.getAttribute('href') ?? '';
    if (href === '/') return true;
    try {
      const url = new URL(href, location.href);
      return url.origin === location.origin && url.pathname === '/';
    } catch {
      return false;
    }
  });
}

/**
 * The page's own menu around `element`: the bar kept on screen (fixed or
 * sticky, outside the page's main content) that holds it, when that bar also
 * links to the site's home page, as a site's menu does. null for anything
 * else: a column of suggested accounts kept on screen is a list of other
 * people, not the menu.
 */
export function menuOf(element: Element): Element | null {
  if (element.closest('main, [role="main"], article, [role="article"], [role="dialog"], [role="feed"]')) return null;
  for (let node: Element | null = element; node && node !== document.body; node = node.parentElement) {
    const position = getComputedStyle(node).position;
    if (position === 'fixed' || position === 'sticky') return linksHome(node) ? node : null;
  }
  return null;
}

/**
 * The signed-in account's handle, from the profile links in the page's own
 * menu (menuOf): the one handle they agree on. '' when the menu links to no
 * profile, or the links can't be told apart. A profile link anywhere else
 * names someone the page lists: whoever wrote a post in a feed, or an
 * account a column suggests. `kept: false` for links the site itself marks as
 * its menu's, which then needn't sit in a bar kept on screen.
 */
export function chromeHandle(anchors: HTMLAnchorElement[], handleOf: (href: string) => string, kept = true): string {
  const handles = new Set(
    anchors
      .filter((anchor) => visible(anchor) && (kept ? !!menuOf(anchor) : inChrome(anchor, false)))
      .map((anchor) => handleOf(anchor.getAttribute('href') ?? '').toLowerCase())
      .filter(Boolean)
  );
  return handles.size === 1 ? [...handles][0] : '';
}

/** Words as a person reads them, with emoji drawn as pictures read back from their alt text, and a line break as a new line. */
export function richText(element: Node): string {
  let out = '';
  element.childNodes.forEach((node) => {
    if (node.nodeType === Node.TEXT_NODE) out += node.textContent ?? '';
    else if (node.nodeName === 'IMG') out += (node as HTMLImageElement).alt ?? '';
    else if (node.nodeName === 'BR') out += '\n';
    else if (node.nodeType === Node.ELEMENT_NODE) out += richText(node);
  });
  return plainSpaces(out);
}

/**
 * The words of a post box as a person reads them: one line each, spaces
 * plain. Editors made of blocks (Draft's data-block, Lexical's and Quill's
 * paragraphs) put each line in a block of its own; a line break inside one is
 * a new line too.
 */
export function editorText(editor: HTMLElement): string {
  if (editor.localName === 'textarea' || editor.localName === 'input') return plainSpaces((editor as HTMLTextAreaElement).value).replace(/\r\n?/g, '\n');
  const draft = all<HTMLElement>(editor, '[data-block="true"]');
  const blocks = draft.length > 0 ? draft : all<HTMLElement>(editor, 'p').filter((p) => !p.parentElement?.closest('p'));
  const raw = blocks.length > 0 ? blocks.map((block) => richText(block).replace(/\n$/, '')).join('\n') : richText(editor);
  return plainSpaces(raw).replace(/\r\n?/g, '\n');
}

/**
 * An address for exactly this element, from the top of the page down, which
 * the browser can find again (DevTools' querySelector): for a file box when
 * the page keeps more than one.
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

export const isOff = (button: Element) =>
  button.getAttribute('aria-disabled') === 'true' || (button as HTMLButtonElement).disabled === true || button.hasAttribute('disabled');

export const switchOf = (button: Element | null): 'enabled' | 'disabled' | null => (button ? (isOff(button) ? 'disabled' : 'enabled') : null);

/** Where an element is and whether a click on its middle lands on it, not on something over it (a banner, a prompt). */
export function boxOf(element: Element | null): Box {
  if (!element) return { found: false, x: 0, y: 0, width: 0, height: 0, inView: false, clear: false };
  const rect = element.getBoundingClientRect();
  const x = rect.left + rect.width / 2;
  const y = rect.top + rect.height / 2;
  const inView = rect.width > 0 && rect.height > 0 && x >= 0 && y >= 0 && x <= window.innerWidth && y <= window.innerHeight;
  const top = inView ? document.elementFromPoint(x, y) : null;
  return { found: rect.width > 0 && rect.height > 0, x, y, width: rect.width, height: rect.height, inView, clear: !!top && (top === element || element.contains(top)) };
}

/** The visible dialogs, front last. */
export function dialogs(): HTMLElement[] {
  return all<HTMLElement>(document, '[role="dialog"], dialog[open], [aria-modal="true"]').filter((dialog) => visible(dialog) && !dialog.parentElement?.closest('[role="dialog"], dialog[open], [aria-modal="true"]'));
}

/**
 * Whether the page is as far down as the app's wheel can take it: the
 * document is at its end, and so is every box that scrolls on its own under
 * the middle of the window, where the wheel goes. A site that keeps its list
 * in a box of its own scrolls that box, not the page, so the page alone being
 * at its end says nothing about the list.
 */
export function atBottom(): boolean {
  const page = document.scrollingElement ?? document.documentElement;
  if (page.scrollTop + window.innerHeight < page.scrollHeight - 4) return false;
  for (let element = document.elementFromPoint(window.innerWidth / 2, window.innerHeight / 2); element && element !== page && element !== document.body; element = element.parentElement) {
    const overflow = getComputedStyle(element).overflowY;
    if ((overflow === 'auto' || overflow === 'scroll' || overflow === 'overlay') && element.scrollTop + element.clientHeight < element.scrollHeight - 4) return false;
  }
  return true;
}

/**
 * The page's own sign that it is loading more: a progress bar, or a box it
 * marks busy or loading (Meta's sites mark their spinners
 * data-visualcompletion="loading-state"), outside any dialog or post, with
 * height (a screen reader's status line has none), and on screen. Threads
 * keeps a spinner at the foot of its list, below the screen, for as long as
 * it has more to give: it fills them in only once scrolled there, so until
 * then that spinner is a place, not loading.
 */
export function loadingShown(): boolean {
  return all(document, '[role="progressbar"], [aria-busy="true"], [data-visualcompletion="loading-state"]').some((element) => {
    if (element.closest('[role="dialog"], dialog, [aria-modal="true"], article, [role="article"]') || !visible(element)) return false;
    const box = element.getBoundingClientRect();
    return box.height >= 12 && box.bottom > 0 && box.top < window.innerHeight;
  });
}

/** The front visible dialog that `has` accepts. */
export function frontDialog(has?: (dialog: HTMLElement) => boolean): HTMLElement | null {
  const open = dialogs();
  for (let index = open.length - 1; index >= 0; index -= 1) {
    if (!has || has(open[index])) return open[index];
  }
  return null;
}

/** The first visible element `selectors` find, tried in order, inside `scope`. */
export function first<T extends HTMLElement = HTMLElement>(scope: ParentNode | null, selectors: string[]): T | null {
  if (!scope) return null;
  for (const selector of selectors) {
    const found = all<T>(scope, selector).find(visible);
    if (found) return found;
  }
  return null;
}

/** Buttons a person can press inside `scope`, as sites draw them: buttons and role=button elements, outermost only. */
export function pressables(scope: ParentNode): HTMLElement[] {
  return all<HTMLElement>(scope, 'button, [role="button"]').filter((element) => visible(element) && !element.parentElement?.closest('button, [role="button"]'));
}

/** Of `elements`, the one furthest right (and lowest, on a tie). */
export function rightmost<T extends Element>(elements: T[]): T | null {
  return elements.reduce<T | null>((best, element) => {
    if (!best) return element;
    const a = element.getBoundingClientRect();
    const b = best.getBoundingClientRect();
    return a.right > b.right + 1 || (Math.abs(a.right - b.right) <= 1 && a.bottom > b.bottom) ? element : best;
  }, null);
}

/**
 * Messages the page shows in its own alert areas, newest last: only areas
 * drawn bigger than a pixel (drawn), and never one that holds a link
 * (holdsLink). A site may put its "Your post was sent. View" in an alert area
 * as well as in its toast, and a message that offers to take the person
 * somewhere says what the site did, never why it said no.
 */
export function alerts(): string[] {
  return all(document, '[role="alert"]')
    .filter((element) => drawn(element) && !holdsLink(element))
    .map((element) => words(element))
    .filter(Boolean)
    .slice(-4)
    .map((line) => line.slice(0, 240));
}

/** The blob: address a box draws as its background (Instagram draws its crop that way), or ''. */
function backgroundBlob(element: HTMLElement): string {
  return /url\(\s*["']?(blob:[^"')\s]+)/.exec(element.style.backgroundImage || '')?.[1] ?? '';
}

/**
 * How many pictures and videos a post box shows from the files themselves:
 * a picture, a video or a video's source with a blob: (or data:) address, or
 * a box drawn with one as its background, and with `also` the places a site
 * marks as its own previews. Every way a site draws one file counts once: two
 * marks are the same file when they show the same address, sit in the same
 * tile (a video and the picture of itself it shows), or one holds the other.
 */
export function attachedIn(scope: ParentNode | null, also?: string): number {
  if (!scope) return 0;
  const marks: Array<{ element: HTMLElement; address: string; tile: Element }> = [];
  const add = (element: HTMLElement, address: string) => {
    if (shown(element)) marks.push({ element, address, tile: element.closest('li, [role="listitem"], figure') ?? element });
  };
  all<HTMLImageElement>(scope, 'img[src^="blob:"], img[src^="data:image"]').forEach((image) => add(image, image.getAttribute('src') ?? ''));
  all<HTMLVideoElement>(scope, 'video').forEach((video) => {
    const own = video.getAttribute('src') ?? '';
    const address = own.startsWith('blob:') ? own : (one<HTMLSourceElement>(video, 'source[src^="blob:"]')?.getAttribute('src') ?? '');
    if (address) add(video, address);
  });
  all<HTMLElement>(scope, '[style*="blob:"]').forEach((element) => {
    const address = backgroundBlob(element);
    if (address) add(element, address);
  });
  if (also) all<HTMLElement>(scope, also).filter(visible).forEach((element) => add(element, element.getAttribute('src') || backgroundBlob(element)));
  // One group per file: marks joined by address, tile, or one holding the other.
  const group = marks.map((_, index) => index);
  const root = (index: number): number => (group[index] === index ? index : (group[index] = root(group[index])));
  marks.forEach((mark, index) => {
    for (let other = 0; other < index; other += 1) {
      const them = marks[other];
      const same = (!!mark.address && mark.address === them.address) || mark.tile === them.tile || mark.element.contains(them.element) || them.element.contains(mark.element);
      if (same) group[root(index)] = root(other);
    }
  });
  return new Set(marks.map((_, index) => root(index))).size;
}

/** The first whole number in words such as "1,204 Likes", digits only, in any language's grouping. */
export function countIn(label: string | null | undefined): number {
  const match = /\d[\d.,\s']*/.exec(label ?? '');
  if (!match) return 0;
  const digits = match[0].replace(/\D/g, '');
  return digits ? Number(digits) : 0;
}

/** A shortened count as sites show them ("1.2K", "3M", "12,345"), close enough for a follower chart. */
export function shortCount(text: string): number | undefined {
  const match = /(\d+(?:[.,]\d+)*)\s*([KMB])?/i.exec(text);
  if (!match) return undefined;
  const scale = { K: 1e3, M: 1e6, B: 1e9 }[(match[2] ?? '').toUpperCase() as 'K' | 'M' | 'B'];
  const value = scale ? Number(match[1].replace(',', '.')) * scale : Number(match[1].replace(/[.,]/g, ''));
  return Number.isFinite(value) ? Math.round(value) : undefined;
}

/** A page this reader doesn't know: where it is and nothing more. */
export function plainState(): PageState {
  return {
    url: location.href,
    // When this document began: a page loaded after a navigation was asked for has a later one than the page before.
    since: performance.timeOrigin,
    ready: document.readyState,
    visibility: document.visibilityState,
    automated: navigator.webdriver === true,
    signedIn: null,
    handle: '',
    locked: false,
    composer: false,
    inDialog: false,
    text: '',
    postButton: null,
    attached: 0,
    uploading: false,
    alerts: alerts(),
    toast: null,
    width: window.innerWidth,
    height: window.innerHeight,
  };
}

// For developers, when a site changes its page ---------------------------------------------

/** The test ids and roles on the page, most common first. */
export function markers(): { title: string; testids: Array<[string, number]>; roles: Array<[string, number]> } {
  const count = (attribute: string) => {
    const seen = new Map<string, number>();
    all(document, `[${attribute}]`).forEach((element) => {
      const value = `${attribute === 'data-testid' ? '' : `${attribute}:`}${element.getAttribute(attribute) ?? ''}`;
      seen.set(value, (seen.get(value) ?? 0) + 1);
    });
    return [...seen.entries()];
  };
  const ids = [...count('data-testid'), ...count('data-test-id'), ...count('data-e2e')].sort((a, b) => b[1] - a[1]).slice(0, 250);
  return { title: document.title, testids: ids, roles: count('role').sort((a, b) => b[1] - a[1]).slice(0, 200) };
}

function attributesOf(element: Element, long = 70): string[] {
  return Array.from(element.attributes)
    .filter((attribute) => !['style', 'd'].includes(attribute.name))
    .map((attribute) => `${attribute.name}=${attribute.value.slice(0, long)}`);
}

/** What can be typed in, pressed or followed inside `root`, with the attributes a selector could use and where each one is. */
export function outline(root?: string): Array<Record<string, unknown>> {
  const scope = (root ? document.querySelector(root) : document) ?? document;
  const wanted =
    'input, textarea, select, [contenteditable], button, [role="button"], [role="textbox"], [role="menuitem"], [role="option"], [role="radio"], [role="checkbox"], [role="switch"], [role="tab"], [role="link"], a[href], [aria-label], [role="status"], [role="alert"], [role="progressbar"], [role="dialog"], article, time, [lang], h1, h2, h3';
  return all<HTMLElement>(scope, wanted)
    .slice(0, 400)
    .map((element) => {
      const rect = element.getBoundingClientRect();
      return { tag: element.localName, attributes: attributesOf(element), text: words(element).slice(0, 70), box: [Math.round(rect.left), Math.round(rect.top), Math.round(rect.width), Math.round(rect.height)] };
    });
}

/** The HTML of the first element `root` finds, cut short. */
export function html(root: string): string {
  return (document.querySelector(root)?.outerHTML ?? '').replace(/\s(style|d)="[^"]*"/g, '').slice(0, 60_000);
}

/** The elements around the smallest one whose words hold `text`, from it up to the page, with their attributes and size. */
export function probe(text: string): Array<Record<string, unknown>> {
  const wanted = text.toLowerCase();
  // Pages keep their data in script tags too (Facebook's JSON): only what can be shown counts.
  const holders = all<HTMLElement>(document, 'body *').filter((element) => !element.closest('script, style, noscript, template') && (element.textContent ?? '').toLowerCase().includes(wanted));
  const smallest = holders.filter((element) => !Array.from(element.children).some((child) => (child.textContent ?? '').toLowerCase().includes(wanted)));
  const chains: Array<Record<string, unknown>> = [];
  smallest.slice(0, 3).forEach((start, index) => {
    let node: HTMLElement | null = start;
    let depth = 0;
    while (node && node !== document.body && depth < 40) {
      const rect = node.getBoundingClientRect();
      chains.push({ match: index, depth, tag: node.localName, attributes: attributesOf(node, 90), children: node.children.length, box: [Math.round(rect.left), Math.round(rect.top), Math.round(rect.width), Math.round(rect.height)] });
      node = node.parentElement;
      depth += 1;
    }
  });
  return chains;
}

/** Every link inside `root` (or the page) whose address holds `match`, with what it says and where it is. */
export function links(root?: string, match?: string): Array<Record<string, unknown>> {
  const scope = (root ? document.querySelector(root) : document) ?? document;
  return all<HTMLAnchorElement>(scope, 'a[href]')
    .filter((anchor) => !match || (anchor.getAttribute('href') ?? '').includes(match))
    .slice(0, 300)
    .map((anchor) => {
      const rect = anchor.getBoundingClientRect();
      return { href: anchor.getAttribute('href'), text: words(anchor).slice(0, 80), label: anchor.getAttribute('aria-label') ?? '', box: [Math.round(rect.left), Math.round(rect.top), Math.round(rect.width), Math.round(rect.height)] };
    });
}
