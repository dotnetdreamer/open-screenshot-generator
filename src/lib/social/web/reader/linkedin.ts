/**
 * Reads linkedin.com for Social's LinkedIn window (../linkedin.ts), changing
 * nothing. LinkedIn's pages are built from its design system's named parts
 * (share-box, ql-editor, artdeco-toast, feed-shared-update-v2), which stay
 * put across languages, so those are what this looks for; a post's id is its
 * activity URN, whose top bits are the time it was made.
 */

import type { Box, BoxTarget, PageArticle, PageProfile, PageState } from '../protocol';
import { all, alerts, attachedIn, boxOf, editorText, first, frontDialog, holdsLink, isOff, one, pathTo, plainState, visible, words } from './common';

/** When a LinkedIn post was made, from its activity id: the top bits are milliseconds since 1970. */
export function timeOfActivity(id: string): number {
  if (!/^\d{1,20}$/.test(id)) return 0;
  const made = Number(BigInt(id) >> BigInt(22));
  // Before LinkedIn's activity ids carried a time, or not an id at all.
  return made > Date.UTC(2010, 0, 1) && made < Date.UTC(2100, 0, 1) ? made : 0;
}

/** The activity id in a post's address or URN: urn:li:activity:7123..., or one of a share or a ugcPost's own page. */
export function activityOf(text: string | null | undefined): string {
  const match = /urn(?::|%3A)li(?::|%3A)activity(?::|%3A)(\d{15,20})/i.exec(text ?? '');
  return match ? match[1] : '';
}

const SHARE_EDITOR = ['.share-creation-state__text-editor .ql-editor[contenteditable="true"]', '.share-box .ql-editor[contenteditable="true"]', '.ql-editor[contenteditable="true"]', '[contenteditable="true"][role="textbox"]'];
/** Where LinkedIn's post window shows the files going out, besides the files' own pictures (attachedIn). */
const PREVIEWS = '.share-creation-state__media-preview img, .share-images__image, .share-video-preview, .share-creation-state__preview-container img, .image-sharing-detour-container img';
const COMMENT_EDITOR = ['.comments-comment-box__form .ql-editor[contenteditable="true"]', '.comments-comment-texteditor .ql-editor[contenteditable="true"]', '.comments-comment-box [contenteditable="true"]'];

/** The share window in front: LinkedIn's post window with its editor or its media editor. */
function shareDialog(): HTMLElement | null {
  return frontDialog((dialog) => !!dialog.querySelector('.ql-editor, .share-box, .share-creation-state, .media-editor, .share-media-editor, input[type="file"]'));
}

function editorIn(scope: ParentNode | null): HTMLElement | null {
  return first(scope, SHARE_EDITOR);
}

/**
 * The post window's Post: only while its editor shows. LinkedIn draws its
 * media editor's Next in the same place with the same look, and that is
 * never taken for Post.
 */
function postButtonIn(scope: ParentNode | null): HTMLElement | null {
  if (!editorIn(scope)) return null;
  return first(scope, ['button.share-actions__primary-action', '.share-box_actions button.artdeco-button--primary', 'button.share-box-footer__primary-btn:last-child']);
}

/**
 * The media editor's Next (or Done), which takes the pictures back to the
 * post window: only while the media editor shows and the post window's
 * editor doesn't, so it is never the post window's own Post, which LinkedIn
 * draws in the same place.
 */
function nextButtonIn(scope: ParentNode | null): HTMLElement | null {
  if (!scope || editorIn(scope)) return null;
  if (!one(scope, '.media-editor, .share-media-editor, .image-sharing-detour-container, .share-box-footer')) return null;
  return first(scope, ['.share-box-footer__primary-btn', 'footer button.artdeco-button--primary', 'button.artdeco-button--primary']);
}

function mediaButtonIn(scope: ParentNode | null): HTMLElement | null {
  return first(scope, ['button.share-promoted-detour-button[aria-label]', '.share-creation-state__promoted-detour-button-item button', 'button[aria-label*="media" i]', 'button[aria-label*="photo" i]']);
}

function fileBoxIn(scope: ParentNode | null): HTMLInputElement | null {
  if (!scope) return null;
  return one<HTMLInputElement>(scope, 'input[type="file"]') ?? one<HTMLInputElement>(document, 'input[type="file"][id*="media-editor" i], input[type="file"][class*="media-editor" i], input[type="file"]');
}

/** LinkedIn's last toast: "Post successful. View post", with the post its link goes to. */
function toast(): PageState['toast'] {
  const items = all<HTMLElement>(document, '.artdeco-toast-item, [data-test-artdeco-toast-item-type], .artdeco-toasts_toasts li').filter(visible);
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const text = words(items[index]);
    if (!text) continue;
    const link = all<HTMLAnchorElement>(items[index], 'a[href]').map((anchor) => anchor.getAttribute('href') ?? '').find((href) => !!activityOf(href));
    return { text: text.slice(0, 300), status: link ? activityOf(link) : '', href: link ?? '', linked: holdsLink(items[index]) };
  }
  return null;
}

/** The signed-in member's own profile link in the top bar's Me menu, /in/<vanity>/. */
function signedInHandle(): string {
  const link = all<HTMLAnchorElement>(document, '.global-nav__me a[href*="/in/"], .global-nav__primary-link-me-menu-trigger, a.feed-identity-module__actor-meta, .profile-card-member-details a[href*="/in/"], a[href*="/in/"][data-control-name="identity_welcome_message"]').map((anchor) => anchor.getAttribute('href') ?? '').find((href) => /\/in\/[^/]+/.test(href));
  return link ? vanityIn(link) : '';
}

/** The vanity name in a profile address: linkedin.com/in/<vanity>/. */
export function vanityIn(url: string): string {
  const match = /\/in\/([^/?#]+)\/?/.exec(url);
  if (!match) return '';
  const vanity = decodeURIComponent(match[1]);
  return vanity.toLowerCase() === 'me' ? '' : vanity;
}

export function state(): PageState {
  const path = location.pathname;
  const signInPage = /^\/(login|uas\/login|checkpoint\/lg|signup|authwall|uas\/authenticate)(\/|$)/.test(path) || (path === '/' && !!one(document, 'form.sign-in-form, a.nav__button-secondary[href*="login"]'));
  const signedInPage = !!one(document, '#global-nav, .global-nav, header.global-nav');
  const dialog = shareDialog();
  const editor = editorIn(dialog) ?? editorIn(commentScope());
  const inShare = !!dialog && !!editorIn(dialog);
  const button = dialog ? postButtonIn(dialog) : commentButton();
  const next = nextButtonIn(dialog);
  return {
    ...plainState(),
    signedIn: signInPage ? false : signedInPage ? true : null,
    handle: signedInHandle(),
    locked: /^\/checkpoint\/(challenge|rp|restriction)/.test(path),
    composer: !!editor,
    inDialog: inShare,
    text: editor ? editorText(editor) : '',
    postButton: button ? (isOff(button) ? 'disabled' : 'enabled') : null,
    // Each file once, however many of LinkedIn's previews show it.
    attached: attachedIn(dialog, PREVIEWS),
    uploading: !!(dialog && one(dialog, '[role="progressbar"], .artdeco-loader, .share-media-upload-progress')),
    alerts: alerts(),
    toast: toast(),
    step: !dialog ? 'none' : inShare ? 'compose' : next ? 'media' : 'other',
    nextButton: next ? (isOff(next) ? 'disabled' : 'enabled') : null,
  };
}

// Comments under a post --------------------------------------------------------

function commentScope(): HTMLElement | null {
  const editor = first(document, COMMENT_EDITOR);
  return (editor?.closest('.comments-comment-box, form') as HTMLElement | null) ?? null;
}

function commentButton(): HTMLElement | null {
  const scope = commentScope();
  return first(scope, ['button.comments-comment-box__submit-button--cr', 'button.comments-comment-box__submit-button', 'button[type="submit"]']);
}

// Posts on the page ----------------------------------------------------------------

function countFrom(text: string): number {
  const match = /\d[\d.,\s']*/.exec(text);
  if (!match) return 0;
  const digits = match[0].replace(/\D/g, '');
  return digits ? Number(digits) : 0;
}

/**
 * A post shared into another, which LinkedIn draws inside the sharing post
 * with its own author and words: its mini update, or an update inside the
 * update.
 */
const SHARED = '.update-components-mini-update-v2, .feed-shared-mini-update-v2, .update-components-update-v2, .feed-shared-update-v2__update-content-wrapper';

/** Whether `element` is the card's own, not part of a post shared into it (SHARED) or of another card inside it. */
function ownPart(element: Element, card: Element): boolean {
  const shared = element.closest(SHARED);
  if (shared && shared !== card && card.contains(shared)) return false;
  const inner = element.closest('[data-urn*="urn:li:activity:"], [data-id*="urn:li:activity:"]');
  return !inner || inner === card;
}

/**
 * Whether `element` holds only the card's own: none of a post shared into
 * it (SHARED) and no other card. A box around the words that holds a shared
 * post too has that post's words in its text.
 */
function onlyOwn(element: Element, card: Element): boolean {
  return ownPart(element, card) && !all(element, `${SHARED}, [data-urn*="urn:li:activity:"], [data-id*="urn:li:activity:"]`).some((inner) => inner !== card);
}

/**
 * Who a post's author link names: the member's vanity name for a profile
 * (/in/<name>), else the link's own path (a company's page), so a post a
 * company wrote is never taken for one the member wrote. '' only when the
 * post shows no author link.
 */
function authorOf(href: string | null): string {
  if (!href) return '';
  const member = vanityIn(href);
  if (member) return member;
  try {
    return new URL(href, location.href).pathname.replace(/\/+$/, '') || href;
  } catch {
    return href;
  }
}

/** What LinkedIn marks a post's card with: its activity URN. */
const CARD = '[data-urn*="urn:li:activity:"], [data-id*="urn:li:activity:"]';

/**
 * The posts the page lists, each a card LinkedIn marks with its activity URN,
 * outermost only: a card inside another is a post shared into that one (or
 * the same post marked twice), read with it and never a post of the list's
 * own.
 */
export function posts(): PageArticle[] {
  const seen = new Set<string>();
  return all<HTMLElement>(document, CARD).flatMap((card): PageArticle[] => {
    const id = activityOf(card.getAttribute('data-urn') ?? card.getAttribute('data-id'));
    if (!id || seen.has(id) || card.parentElement?.closest(CARD)) return [];
    seen.add(id);
    // The card's own words and author, never those of a post shared into it: a share without words of its own reads
    // as one without, never with the shared post's, and a box of words that holds the shared post too is no one's.
    const textBox = ['.update-components-text', '.feed-shared-inline-show-more-text', '.feed-shared-text', '.update-components-update-v2__commentary'].flatMap((selector) => all<HTMLElement>(card, selector)).find((element) => visible(element) && onlyOwn(element, card)) ?? null;
    const actor = all<HTMLAnchorElement>(card, '.update-components-actor__meta-link, .update-components-actor__container a[href], a.app-aware-link[href*="/in/"]').find((anchor) => ownPart(anchor, card)) ?? null;
    const reactions = one(card, '.social-details-social-counts__reactions-count, [data-test-id="social-actions__reaction-count"], .social-details-social-counts__social-proof-fallback-number');
    const comments = all(card, '.social-details-social-counts__comments, li.social-details-social-counts__item button[aria-label]').map(words).find((text) => /\d/.test(text)) ?? '';
    const reposts = all(card, '.social-details-social-counts__item--right-aligned button, .social-details-social-counts__item:last-child button').map(words).find((text) => /\d/.test(text) && text !== comments) ?? '';
    const impressions = one(card, '.ca-entry-point__num-views, .analytics-entry-point strong');
    const place = card.getBoundingClientRect();
    return [
      {
        id,
        handle: authorOf(actor?.getAttribute('href') ?? null),
        text: textBox ? (textBox.innerText || words(textBox)).replace(/…\s*(more|see more)?$/i, '').trim() : '',
        links: all<HTMLAnchorElement>(textBox ?? card, 'a[href^="http"]').filter((anchor) => ownPart(anchor, card)).map((anchor) => anchor.href),
        postedAt: timeOfActivity(id),
        replies: countFrom(comments),
        reposts: countFrom(reposts),
        likes: reactions ? countFrom(words(reactions)) : 0,
        views: impressions ? countFrom(words(impressions)) : undefined,
        reposted: false,
        pinned: false,
        thumb: all<HTMLImageElement>(card, '.update-components-image img, .feed-shared-image img').find((image) => ownPart(image, card))?.src || undefined,
        top: place.top,
        bottom: place.bottom,
      },
    ];
  });
}

// Accounts ---------------------------------------------------------------------

export function profile(): PageProfile {
  const name = words(first(document, ['h1.text-heading-xlarge', 'main h1', 'h1'])) || document.title.replace(/^\(\d+\)\s*/, '').split('|')[0].trim();
  const avatar = first<HTMLImageElement>(document, ['img.pv-top-card-profile-picture__image--show', 'img.pv-top-card-profile-picture__image', '.pv-top-card__photo img', 'img.profile-photo-edit__preview', 'main img[class*="profile-picture"]']);
  const followers = all(document, 'main li, main span, main p').map(words).find((text) => /^[\d.,\s']+\s+\S*follow/i.test(text));
  return { found: !!name, name, avatar: avatar?.src || undefined, followers: followers ? countFrom(followers) : undefined };
}

export function fileBox(): { selector: string } {
  const input = fileBoxIn(shareDialog());
  return { selector: input ? pathTo(input) : '' };
}

export function box(target: BoxTarget): Box {
  const dialog = shareDialog();
  switch (target) {
    case 'start':
      return boxOf(first(document, ['button.share-box-feed-entry__trigger', '.share-box-feed-entry__top-bar button', '.share-box-feed-entry__closed-share-box button']));
    case 'editor':
      return boxOf(editorIn(dialog) ?? first(document, COMMENT_EDITOR));
    case 'post':
      return boxOf(dialog ? postButtonIn(dialog) : commentButton());
    case 'next':
      return boxOf(nextButtonIn(dialog));
    case 'media':
      return boxOf(mediaButtonIn(dialog));
    case 'comment-editor':
      return boxOf(first(document, COMMENT_EDITOR));
    case 'comment-post':
      return boxOf(commentButton());
    default:
      return boxOf(null);
  }
}
