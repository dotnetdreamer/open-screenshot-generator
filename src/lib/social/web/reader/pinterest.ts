/**
 * Reads pinterest.com for Social's Pinterest window (../pinterest.ts),
 * changing nothing. Pinterest marks the parts of its pages with
 * data-test-id names, which stay put across languages: the Pin creation
 * tool's file box, title, description, link and board picker, its Publish
 * button, and the toast that links to the new Pin.
 */

import type { Box, BoxTarget, PageArticle, PageMe, PageProfile, PageState } from '../protocol';
import { all, alerts, boxOf, editorText, first, one, pathTo, plainState, shortCount, shown, switchOf, visible, words } from './common';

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
  return { text: words(box).slice(0, 300), status: pinOf(link), href: link };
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
  const pictures = all<HTMLElement>(document, '[data-test-id="storyboard-upload-preview"] img, [data-test-id="pin-draft-image"] img, img[src^="blob:"], video[src^="blob:"]').filter(shown).length;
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

/** The Pins a profile or a board shows, by their own links. */
export function articles(): PageArticle[] {
  const seen = new Map<string, PageArticle>();
  all<HTMLAnchorElement>(document, 'a[href*="/pin/"]').forEach((anchor) => {
    const id = pinOf(anchor.getAttribute('href'));
    if (!id || seen.has(id) || !shown(anchor)) return;
    const picture = one<HTMLImageElement>(anchor, 'img');
    seen.set(id, { id, handle: '', text: picture?.alt || anchor.getAttribute('aria-label') || '', links: [], postedAt: 0, replies: 0, reposts: 0, likes: 0, reposted: false, pinned: false, thumb: picture?.src || undefined, url: `https://www.pinterest.com/pin/${id}/` });
  });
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

