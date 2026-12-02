/**
 * Reads tiktok.com for Social's TikTok window (../tiktok.ts), changing
 * nothing. Posting goes through TikTok Studio's upload page
 * (/tiktokstudio/upload), whose parts TikTok marks with data-e2e names that
 * stay put across languages; where one is missing this goes by structure.
 * Video ids carry the time they were made in their top 32 bits.
 */

import type { Box, BoxTarget, PageArticle, PageMe, PageProfile, PageState } from '../protocol';
import { all, alerts, boxOf, chromeHandle, dialogs, editorText, first, one, pathTo, plainState, pressables, shortCount, shown, switchOf, words } from './common';

/** When a TikTok video was posted, from its id: the top 32 bits are seconds since 1970. */
export function timeOfVideo(id: string): number {
  if (!/^\d{15,20}$/.test(id)) return 0;
  const seconds = Number(BigInt(id) >> BigInt(32));
  return seconds > Date.UTC(2016, 0, 1) / 1000 && seconds < Date.UTC(2100, 0, 1) / 1000 ? seconds * 1000 : 0;
}

/** The video id in an address: /@user/video/<id> or /photo/<id>. */
export function videoOf(href: string | null | undefined): string {
  const match = /\/(?:video|photo)\/(\d{15,20})/.exec(href ?? '');
  return match ? match[1] : '';
}

const CAPTION = ['[data-e2e="caption_container"] [contenteditable="true"]', '.caption-editor [contenteditable="true"]', 'div.public-DraftEditor-content[contenteditable="true"]', '[contenteditable="true"][role="combobox"]', '[contenteditable="true"]'];

function uploadForm(): HTMLElement | null {
  const caption = first(document, CAPTION);
  if (!caption) return null;
  let area: HTMLElement | null = caption.parentElement;
  while (area && area !== document.body && !area.querySelector('button[data-e2e="post_video_button"], button[type="submit"]')) area = area.parentElement;
  return area && area !== document.body ? area : (document.body as HTMLElement);
}

function postButton(): HTMLElement | null {
  const marked = first(document, ['button[data-e2e="post_video_button"]', '[data-e2e="post_video_button"] button']);
  if (marked) return marked;
  const form = uploadForm();
  if (!form) return null;
  // The form ends with Discard and Post; Post is the one on the right.
  const footer = pressables(form).filter((button) => !!words(button) && button.getBoundingClientRect().width > 80);
  return footer.reduce<HTMLElement | null>((best, button) => {
    if (!best) return button;
    const a = button.getBoundingClientRect();
    const b = best.getBoundingClientRect();
    return a.bottom > b.bottom + 4 || (Math.abs(a.bottom - b.bottom) <= 4 && a.right > b.right) ? button : best;
  }, null);
}

/** A question TikTok puts over the page after Post ("Continue to post?", with "Post now"): its main button. */
function confirmButton(): HTMLElement | null {
  const open = dialogs();
  const front = open[open.length - 1];
  if (!front) return null;
  const buttons = pressables(front).filter((button) => !!words(button));
  const named = buttons.find((button) => /post now|post|continue/i.test(words(button)));
  return named ?? buttons[buttons.length - 1] ?? null;
}

function fileInput(): HTMLInputElement | null {
  return all<HTMLInputElement>(document, 'input[type="file"]').find((input) => /video/.test(input.accept || 'video')) ?? null;
}

/** How far the upload is, from the page's own progress ("Uploaded", a percentage, or a bar). */
function uploadProgress(): { uploading: boolean; done: boolean; progress?: number } {
  const status = first(document, ['[data-e2e="upload_status_container"]', '.info-status', '[class*="upload-progress"]', '[role="progressbar"]']);
  if (!status) return { uploading: false, done: false };
  const text = words(status);
  const value = Number(status.getAttribute('aria-valuenow') ?? /(\d{1,3})\s*%/.exec(text)?.[1] ?? NaN);
  const done = /success|uploaded|100\s*%/i.test(`${status.className} ${text}`) || value === 100;
  return { uploading: !done, done, progress: Number.isFinite(value) ? value / 100 : undefined };
}

/**
 * The signed-in account's handle, from the profile link TikTok marks in its
 * own menu (nav-profile, profile-icon), never a link in the feed, where every
 * video links to whoever made it. '' when the menu can't say.
 */
function signedInHandle(): string {
  const links = all<HTMLAnchorElement>(document, 'a[data-e2e="nav-profile"], a[data-e2e="profile-icon"], [data-e2e="nav-profile"] a, [data-e2e="profile-icon"] a');
  return chromeHandle(links, (href) => (/^(?:https:\/\/www\.tiktok\.com)?\/@([A-Za-z0-9._]{1,30})\/?(?:[?#]|$)/.exec(href) ?? [])[1] ?? '', false);
}

export function state(): PageState {
  const path = location.pathname;
  const caption = first(document, CAPTION);
  const button = postButton();
  const upload = uploadProgress();
  const asking = dialogs().length > 0 && !!confirmButton();
  return {
    ...plainState(),
    signedIn: /^\/login(\/|$)/.test(path) ? false : signedInHandle() || /^\/tiktokstudio/.test(path) ? true : null,
    handle: signedInHandle(),
    locked: false,
    composer: !!caption,
    inDialog: false,
    text: caption ? editorText(caption) : '',
    postButton: switchOf(button),
    attached: caption && (upload.done || one(document, 'video, [data-e2e="video_preview"], img[src^="blob:"]')) ? 1 : 0,
    uploading: upload.uploading,
    progress: upload.progress,
    alerts: alerts(),
    toast: null,
    step: !caption ? (fileInput() ? 'pick' : 'none') : 'details',
    asking,
  };
}

export function fileBox(): { selector: string } {
  const input = fileInput();
  return { selector: input ? pathTo(input) : '' };
}

export function box(target: BoxTarget): Box {
  switch (target) {
    case 'editor':
      return boxOf(first(document, CAPTION));
    case 'post':
      return boxOf(postButton());
    case 'next':
      return boxOf(confirmButton());
    default:
      return boxOf(null);
  }
}

/** The videos on a profile or in TikTok Studio's list of posts, by their own links. */
export function articles(): PageArticle[] {
  const seen = new Map<string, PageArticle>();
  all<HTMLAnchorElement>(document, 'a[href*="/video/"], a[href*="/photo/"]').forEach((anchor) => {
    const href = anchor.getAttribute('href') ?? '';
    const id = videoOf(href);
    if (!id || seen.has(id) || !shown(anchor)) return;
    const tile = (anchor.closest('[data-e2e="user-post-item"], [data-e2e="user-post-item-list"] > div, tr, [role="row"], li') as HTMLElement | null) ?? anchor;
    const picture = one<HTMLImageElement>(tile, 'img');
    const views = one(tile, '[data-e2e="video-views"], strong');
    seen.set(id, {
      id,
      handle: /\/@([^/]+)\//.exec(href)?.[1] ?? '',
      text: picture?.alt || words(one(tile, '[data-e2e="video-desc"], [class*="desc"]')),
      links: [],
      postedAt: timeOfVideo(id),
      replies: 0,
      reposts: 0,
      likes: 0,
      views: views ? shortCount(words(views)) : undefined,
      reposted: false,
      pinned: !!one(tile, '[data-e2e="video-card-badge"]'),
      thumb: picture?.src || undefined,
      url: href.startsWith('http') ? href : `https://www.tiktok.com${href}`,
    });
  });
  return [...seen.values()];
}

export function profile(): PageProfile {
  const name = words(first(document, ['[data-e2e="user-subtitle"]', '[data-e2e="user-title"]', 'h1', 'h2']));
  const followers = one(document, '[data-e2e="followers-count"]');
  const avatar = first<HTMLImageElement>(document, ['[data-e2e="user-avatar"] img', 'img[class*="Avatar"]']);
  return { found: !!name, name, avatar: avatar?.src || undefined, followers: followers ? shortCount(words(followers)) : undefined };
}

export function me(): PageMe {
  const handle = signedInHandle();
  const avatar = first<HTMLImageElement>(document, ['[data-e2e="nav-profile"] img', '[data-e2e="profile-icon"] img']);
  return { handle, name: '', avatar: avatar?.src || undefined };
}

