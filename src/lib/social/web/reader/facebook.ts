/**
 * Reads facebook.com for Social's Facebook window (../facebook.ts), changing
 * nothing. Facebook's classes are scrambled and its labels follow the
 * person's language, so this goes by structure, as checked on the live site
 * (December 2026):
 * - "What's on your mind?" sits in a region of the page with a file box of
 *   its own (input type=file, images and videos). Pressing it opens the
 *   "Create post" window.
 * - That window is the dialog holding the Lexical text box
 *   (contenteditable, role=textbox). Its own file box takes pictures and
 *   videos, which show from the files themselves (blob: addresses). Its Post
 *   button is the lowest button with words, as wide as the window. Close is
 *   the button with no words at the top right.
 * - Closing a window with words in it asks whether to keep a draft: a small
 *   dialog over it, with no text box.
 */

import type { Box, BoxTarget, PageArticle, PageMe, PageProfile, PageState } from '../protocol';
import { all, alerts, attachedIn, boxOf, countIn, dialogs, editorText, holdsLink, one, pathTo, plainState, pressables, rightmost, richText, shortCount, shown, switchOf, visible, words } from './common';

const EDITOR = '[contenteditable="true"][role="textbox"]';

/** The "Create post" window: the dialog in front that holds the text box. */
function composer(): HTMLElement | null {
  const open = dialogs();
  for (let index = open.length - 1; index >= 0; index -= 1) {
    if (all(open[index], EDITOR).some(visible)) return open[index];
  }
  return null;
}

/** A dialog in front of the post window that has no text box: Facebook asking something ("Save this post as a draft?"). */
function question(over: HTMLElement | null): HTMLElement | null {
  if (!over) return null;
  const open = dialogs();
  const front = open[open.length - 1];
  return front && front !== over && !front.contains(over) && !all(front, EDITOR).some(visible) && pressables(front).length > 0 ? front : null;
}

function editorIn(scope: ParentNode | null): HTMLElement | null {
  return scope ? (all<HTMLElement>(scope, EDITOR).find(visible) ?? null) : null;
}

/** The lowest button with words in the window: Post (or Next, when Facebook adds a step before Post). */
function postButtonIn(scope: HTMLElement | null): HTMLElement | null {
  if (!scope) return null;
  const withWords = pressables(scope).filter((button) => !!words(button) && button.getBoundingClientRect().width > 120);
  return withWords.reduce<HTMLElement | null>((lowest, button) => (!lowest || button.getBoundingClientRect().bottom > lowest.getBoundingClientRect().bottom ? button : lowest), null);
}

/** The button with no words at the window's top right: Close. */
function closeButtonIn(scope: HTMLElement | null): HTMLElement | null {
  if (!scope) return null;
  const frame = scope.getBoundingClientRect();
  return rightmost(pressables(scope).filter((button) => !words(button) && button.getBoundingClientRect().top - frame.top < 70));
}

/** Leaving a draft behind: the question's button that isn't its main one. Facebook draws the main one filled, to the right. */
function discardIn(asking: HTMLElement | null): HTMLElement | null {
  if (!asking) return null;
  const withWords = pressables(asking).filter((button) => !!words(button));
  const named = withWords.find((button) => /delete|discard|leave/i.test(`${button.getAttribute('aria-label') ?? ''} ${words(button)}`));
  if (named) return named;
  if (withWords.length < 2) return null;
  // The two answers sit side by side; keeping the draft is the right one.
  return withWords.reduce((left, button) => (button.getBoundingClientRect().left < left.getBoundingClientRect().left ? button : left));
}

/** Taking a picture back out: the button with no words at the top right of the pictures. */
function removeMediaIn(scope: HTMLElement | null): HTMLElement | null {
  if (!scope) return null;
  const media = all<HTMLElement>(scope, '[role="group"]').find((group) => !!group.querySelector('img[src^="blob:"], video') && visible(group));
  if (!media) return null;
  const frame = media.getBoundingClientRect();
  return rightmost(pressables(media).filter((button) => !words(button) && button.getBoundingClientRect().top - frame.top < 60));
}

/**
 * The page's own "What's on your mind?": the small area around a file box
 * outside any dialog that also holds a button with words.
 */
function startArea(): HTMLElement | null {
  for (const input of all<HTMLInputElement>(document, 'input[type="file"]')) {
    if (input.closest('[role="dialog"]')) continue;
    let area: HTMLElement | null = input.parentElement;
    for (let depth = 0; area && area !== document.body && depth < 12; depth += 1) {
      const rect = area.getBoundingClientRect();
      if (rect.height > 260) break;
      if (rect.height > 0 && visible(area) && pressables(area).some((button) => !!words(button))) return area;
      area = area.parentElement;
    }
  }
  return null;
}

function startButton(): HTMLElement | null {
  const area = startArea();
  return area ? (pressables(area).find((button) => !!words(button)) ?? null) : null;
}

/** The id and address of a post a link goes to: /posts/<id>, ?story_fbid=<id>, /permalink/<id>, /videos/<id>, /photo/?fbid=<id>, /reel/<id>. */
export function postOf(href: string | null | undefined): { id: string; url: string } | null {
  if (!href) return null;
  let url: URL;
  try {
    url = new URL(href, 'https://www.facebook.com');
  } catch {
    return null;
  }
  if (!/(^|\.)facebook\.com$/.test(url.hostname)) return null;
  const path = url.pathname;
  const story = url.searchParams.get('story_fbid') ?? url.searchParams.get('fbid');
  const match = /\/(?:posts|permalink|videos|reel)\/([A-Za-z0-9_]+)/.exec(path);
  const id = match?.[1] ?? story ?? '';
  if (!id || id.length < 5) return null;
  const clean = new URL(url.origin + path);
  if (story && !match) clean.searchParams.set(url.searchParams.has('story_fbid') ? 'story_fbid' : 'fbid', story);
  if (url.searchParams.get('id') && /permalink\.php|story\.php/.test(path)) clean.searchParams.set('id', url.searchParams.get('id')!);
  return { id, url: clean.toString() };
}

/** Facebook's last toast or notice, with the post its link goes to. */
function toast(): PageState['toast'] {
  const boxes = all<HTMLElement>(document, '[role="alert"], [role="status"], [aria-live="polite"], [aria-live="assertive"]').filter((box) => visible(box) && !!words(box));
  for (let index = boxes.length - 1; index >= 0; index -= 1) {
    const link = all<HTMLAnchorElement>(boxes[index], 'a[href]').map((anchor) => postOf(anchor.getAttribute('href'))).find(Boolean);
    return { text: words(boxes[index]).slice(0, 300), status: link?.id ?? '', href: link?.url ?? '', linked: holdsLink(boxes[index]) };
  }
  return null;
}

/** The signed-in profile's address, from the post window's picture link or the page's own profile link. */
function profileLink(): string {
  const window = composer();
  const inWindow = window ? one<HTMLAnchorElement>(window, 'a[href*="facebook.com/"][role="link"], a[href^="/"][role="link"]') : null;
  return inWindow?.getAttribute('href') ?? '';
}

export function state(): PageState {
  const path = location.pathname;
  const loginForm = !!one(document, 'form input[name="pass"], form#login_form, input[name="email"][type="text"] ~ input[name="pass"]');
  const signInPage = /^\/(login|login\.php|two_step_verification|auth_platform|recover)(\/|$)/.test(path) || loginForm;
  const signedInPage = !!one(document, 'input[type="search"][role="combobox"], [role="navigation"] [aria-haspopup="dialog"]') && !loginForm;
  const window = composer();
  const editor = editorIn(window);
  const button = postButtonIn(window);
  const asking = question(window);
  return {
    ...plainState(),
    signedIn: signInPage ? false : signedInPage ? true : null,
    handle: '',
    locked: /^\/(checkpoint|nt\/screen|confirmemail)(\/|$)/.test(path),
    composer: !!editor,
    inDialog: !!window,
    text: editor ? editorText(editor) : '',
    postButton: switchOf(button),
    attached: attachedIn(window),
    uploading: !!(window && all(window, '[role="progressbar"]').some(shown)),
    alerts: alerts(),
    toast: toast(),
    step: window ? 'compose' : startButton() ? 'page' : 'none',
    asking: !!asking,
  };
}

export function fileBox(): { selector: string } {
  const window = composer();
  const input = window ? one<HTMLInputElement>(window, 'input[type="file"]') : (startArea()?.querySelector<HTMLInputElement>('input[type="file"]') ?? null);
  return { selector: input ? pathTo(input) : '' };
}

export function box(target: BoxTarget, id?: string): Box {
  const window = composer();
  switch (target) {
    case 'start':
      return boxOf(startButton());
    case 'editor':
      return boxOf(editorIn(window));
    case 'post':
      return boxOf(postButtonIn(window));
    case 'close':
      return boxOf(closeButtonIn(window));
    case 'discard':
      return boxOf(discardIn(question(window)));
    case 'remove-media':
      return boxOf(removeMediaIn(window));
    case 'permalink':
      return boxOf(permalinkBox(id));
    default:
      return boxOf(null);
  }
}

// Posts on the page ----------------------------------------------------------------

/** The posts the page lists, each a feed unit Facebook numbers with aria-posinset, outermost only. */
function cards(): HTMLElement[] {
  return all<HTMLElement>(document, '[aria-posinset]').filter((card) => shown(card) && !card.parentElement?.closest('[aria-posinset]'));
}

/** Where Facebook marks a post's words. */
const MESSAGE = '[data-ad-preview="message"], [data-ad-comet-preview="message"]';

/** Blocks of words in a post: drawn, outside links and buttons, with no such block inside. */
function wordBlocks(card: HTMLElement): HTMLElement[] {
  return all<HTMLElement>(card, 'div[dir="auto"]').filter((block) => shown(block) && !block.closest('a, [role="button"]') && !block.querySelector('div[dir="auto"]'));
}

/** Whether `element` is inside a post's words: the box Facebook marks as them, or a block of words with none inside it. */
function inWords(element: Element): boolean {
  if (element.closest(MESSAGE)) return true;
  const block = element.closest('div[dir="auto"]');
  return !!block && !block.querySelector('div[dir="auto"]');
}

/**
 * The pictures a person sees in `card`, at least 24 pixels a side (a verified
 * badge is smaller), outermost only, in the page's order: the first is the
 * poster's own, at the top of the post.
 */
function picturesIn(card: HTMLElement): Element[] {
  return all(card, 'img, svg, video').filter((picture) => {
    if (picture.localName === 'svg' && picture.parentElement?.closest('svg')) return false;
    if (picture.closest('button, [role="button"]')) return false;
    const box = picture.getBoundingClientRect();
    return box.width >= 24 && box.height >= 24;
  });
}

const NAME = 'h1, h2, h3, h4, h5, h6, [role="heading"], strong';

/** The names `card` shows as a heading or in bold, outside any post's words, outermost only: the first is the poster's. */
function namesIn(card: HTMLElement): Element[] {
  return all(card, NAME).filter((name) => shown(name) && !inWords(name) && !name.parentElement?.closest(NAME));
}

/**
 * Where what isn't the post's own words begins: the first of (in the page's
 * order) a second picture of the size a poster's has, linked or not (a photo
 * or video the post shows, or the picture of whoever wrote a post shared into
 * it, which may link nowhere); a second name drawn as a heading or in bold
 * (that poster's, linked or not); and the first link after the post's first
 * (its poster's picture or name) that holds a picture, goes to anyone else's
 * page, or goes to a post other than the one the post's own date links to
 * (any post at all while that date links nowhere yet: a shared post's own
 * date is never taken for the post's). Links inside words are left out: a
 * name or a post the words link to is part of them. Facebook's own posts
 * show nothing of these between their header and their words (December
 * 2026). null when nothing follows.
 */
function contentStart(card: HTMLElement): Element | null {
  const anchors = all<HTMLAnchorElement>(card, 'a[href]').filter(shown);
  const poster = new Set(anchors.slice(0, 2).filter((anchor, index) => index === 0 || !holdsPicture(anchor)).map((anchor) => whoseLink(anchor.getAttribute('href') ?? '')));
  const date = dateLinkOf(card);
  const own = postOf(date?.getAttribute('href'))?.id ?? '';
  const starts: Element[] = [];
  for (const anchor of anchors.slice(1)) {
    if (anchor === date || inWords(anchor)) continue;
    const href = anchor.getAttribute('href') ?? '';
    const post = postOf(href)?.id ?? '';
    if (holdsPicture(anchor) || (post && post !== own) || (!post && !/^[?#]/.test(href) && !poster.has(whoseLink(href)))) {
      starts.push(anchor);
      break;
    }
  }
  const second = picturesIn(card)[1];
  if (second) starts.push(second);
  const name = namesIn(card)[1];
  if (name) starts.push(name);
  return starts.reduce<Element | null>((first, start) => (!first || start.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING ? start : first), null);
}

/**
 * A post's own words: the first message box Facebook marks before the post's
 * content begins (contentStart), else the longest block of words there that
 * isn't a link or its header. A post shared into this one has words of its
 * own, after its poster's picture or name: a share without words reads as
 * one, never with the shared post's.
 */
function messageOf(card: HTMLElement): string {
  const end = contentStart(card);
  const before = (element: Element) => !end || !!(element.compareDocumentPosition(end) & Node.DOCUMENT_POSITION_FOLLOWING);
  // A box that holds where the content begins holds what follows too (a shared post's picture and words): no one's.
  const holdsEnd = (element: Element) => !!end && element.contains(end);
  const marked = all<HTMLElement>(card, MESSAGE).filter((element) => !element.parentElement?.closest(MESSAGE));
  // Facebook marks every post's words: marks only past the start of the content are another post's.
  if (marked.length > 0) {
    const own = marked.find(before);
    return own && !holdsEnd(own) ? richText(own).trim() : '';
  }
  const top = card.getBoundingClientRect().top;
  const blocks = wordBlocks(card).filter((block) => before(block) && !holdsEnd(block) && block.getBoundingClientRect().top - top > 50);
  const longest = blocks.map((block) => richText(block).trim()).sort((a, b) => b.length - a.length)[0];
  return longest ?? '';
}

/** Whose page a link goes to: its path, or for profile.php the id it names. '' for one that can't be read. */
function whoseLink(href: string): string {
  try {
    const url = new URL(href, location.href);
    const path = url.pathname.replace(/\/+$/, '').toLowerCase();
    return path === '/profile.php' ? `id:${url.searchParams.get('id') ?? ''}` : path;
  } catch {
    return '';
  }
}

/** A link that holds a profile picture: one drawn at least 24 pixels a side (a verified badge is smaller). */
function holdsPicture(anchor: HTMLAnchorElement): boolean {
  return all(anchor, 'svg, img').some((picture) => {
    const box = picture.getBoundingClientRect();
    return box.width >= 24 && box.height >= 24;
  });
}

/** The nearest element that holds both `a` and `b`. */
function holderOf(a: Element, b: Element): Element | null {
  for (let node: Element | null = a; node; node = node.parentElement) if (node.contains(b)) return node;
  return null;
}

/**
 * Whether `scope` holds what a post's own header never does: words a person
 * sees outside its links and buttons (a post's own words, a date written
 * out, a post shared into it), or a picture as big as a post's. Words drawn
 * a pixel wide are for screen readers: Facebook's headers keep the date
 * written out and what a verified badge means that way (December 2026).
 */
function moreThanAHeader(scope: Element): boolean {
  const walker = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    // Letters or digits; a separator ("·") is a header's own.
    if (!/[\p{L}\p{N}]/u.test(node.textContent ?? '')) continue;
    const holder = node.parentElement;
    // A link's or a button's words (the poster's name, the date, Follow) are a header's own.
    if (!holder || holder.closest('a[href], button, [role="button"]')) continue;
    // An icon's title isn't drawn at all.
    const box = holder.getBoundingClientRect();
    if (box.width > 1 && box.height > 1) return true;
  }
  return all(scope, 'img, video, svg').some((picture) => picture.getBoundingClientRect().width >= 120);
}

/**
 * The date link at the top of a post, which is its own link. Facebook leaves
 * it pointing nowhere ("?__cft__...#?") until the pointer passes over it, and
 * spells its date with hidden letters, so it is found by its place: the
 * first link in the post's own header that goes to a post or nowhere yet,
 * with no picture in it. The header is the post's links in the page's order
 * from the poster's picture and name (the first link, and the second unless
 * it holds a picture too), up to the first that goes to anyone else's page (a
 * post shared into this one begins with its poster's), a second link that
 * holds a profile picture or a second that holds none (a post shared from the
 * same poster begins with its own picture or name), or the first 90 pixels or
 * more below the post's top; and the nearest element holding the post's
 * first link and the date link must be no more than a header
 * (moreThanAHeader): one that also holds words outside links, or a big
 * picture, reaches past the post's own header into the post. A post whose own
 * date isn't a link there has none: a shared post's date link below, or a
 * link to a post in its words, is never taken for it.
 */
function dateLinkOf(card: HTMLElement): HTMLAnchorElement | null {
  const top = card.getBoundingClientRect().top;
  const anchors = all<HTMLAnchorElement>(card, 'a[href]').filter(shown);
  const poster = new Set(anchors.slice(0, 2).filter((anchor, index) => index === 0 || !holdsPicture(anchor)).map((anchor) => whoseLink(anchor.getAttribute('href') ?? '')));
  let pictures = 0;
  let names = 0;
  for (const anchor of anchors) {
    if (anchor.getBoundingClientRect().top - top >= 90) return null;
    const href = anchor.getAttribute('href') ?? '';
    const picture = holdsPicture(anchor);
    if (!picture && (!!postOf(href) || /^[?#]/.test(href))) {
      const header = holderOf(anchors[0], anchor);
      return header && !moreThanAHeader(header) ? anchor : null;
    }
    if (!poster.has(whoseLink(href))) return null;
    if (picture ? (pictures += 1) > 1 : (names += 1) > 1) return null;
  }
  return null;
}

/**
 * The posts the page shows. Each one's id and address come from its own
 * link once Facebook has filled it in (see dateLinkOf), never from another
 * link inside it (a post shared into it has its own); until then the post is
 * listed by its place on the page ("#3"), and the flow passes the pointer
 * over its date to fill the link in.
 */
export function articles(): PageArticle[] {
  return cards().map((card) => {
    const place = card.getAttribute('aria-posinset') ?? '';
    const own = dateLinkOf(card);
    const post = postOf(own?.getAttribute('href'));
    const labels = all(card, '[aria-label]').map((element) => element.getAttribute('aria-label') ?? '');
    const picture = all<HTMLImageElement>(card, 'img').find((image) => image.getBoundingClientRect().width > 120);
    return {
      id: post?.id ?? `#${place}`,
      handle: '',
      text: messageOf(card),
      links: [],
      postedAt: 0,
      replies: countIn(labels.find((label) => /comment/i.test(label))),
      reposts: countIn(labels.find((label) => /share/i.test(label))),
      likes: countIn(labels.find((label) => /reaction|like/i.test(label))),
      reposted: false,
      pinned: false,
      thumb: picture?.src || undefined,
      url: post?.url,
      place,
    };
  });
}

/** The date link of the post listed at `place` (its aria-posinset), for the pointer to pass over. */
function permalinkBox(place: string | undefined): HTMLAnchorElement | null {
  const card = cards().find((found) => found.getAttribute('aria-posinset') === place);
  return card ? dateLinkOf(card) : null;
}

// Accounts -------------------------------------------------------------------------

export function profile(): PageProfile {
  const heading = all<HTMLElement>(document, '[role="main"] h1, h1').find(visible);
  const name = heading ? words(heading) : '';
  // Profile pictures are drawn as SVG images.
  const picture = one<SVGImageElement>(document, '[role="main"] svg image, [role="main"] a[href*="photo"] svg image');
  const avatar = picture?.getAttribute('xlink:href') ?? picture?.getAttribute('href') ?? undefined;
  const counts = all<HTMLAnchorElement>(document, '[role="main"] a[href*="followers"], [role="main"] a[href*="friends"]').map((anchor) => words(anchor));
  const followers = counts.find((text) => /follower/i.test(text)) ?? counts[0];
  return { found: !!name, name, avatar, followers: followers ? shortCount(followers) : undefined };
}

export function me(): PageMe {
  const href = profileLink();
  return { handle: '', name: '', url: href };
}
