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

/**
 * TikTok's question after Post while its checks of the video are still
 * running ("Continue to post?", with Cancel and Post now): the dialog in
 * front asking that. TikTok marks it with nothing that stays put across
 * languages, so it is known by its English words only, and any other dialog
 * (one asking to remove the upload, say), or this one in another language,
 * is never taken for it: nothing is pressed there.
 */
function postQuestion(): HTMLElement | null {
  const open = dialogs();
  const front = open[open.length - 1];
  return front && /continue to post/i.test(words(front)) ? front : null;
}

/** That question's Post now: the one button saying exactly that, never another of its buttons. */
function confirmButton(): HTMLElement | null {
  const question = postQuestion();
  if (!question) return null;
  const named = pressables(question).filter((button) => /^post now$/i.test(words(button)));
  return named.length === 1 ? named[0] : null;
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
  const asking = !!confirmButton();
  // A video on its way or in: TikTok's upload line (sending or done), its preview of the file (marked, or drawn from
  // the file itself), or with the details form, any video it shows. Any of them means the page holds a video already,
  // its details drawn or not yet. It counts as in (`attached`) only once nothing says it is still being sent: a video
  // on its way is `uploading`, which an empty page (site.ts emptyOfFiles) and a page ready to post (holdsFiles) both
  // need to be false.
  const preview = !!one(document, '[data-e2e="video_preview"], video[src^="blob:"], video source[src^="blob:"], img[src^="blob:"]');
  const holds = upload.uploading || upload.done || preview || (!!caption && !!one(document, 'video'));
  return {
    ...plainState(),
    signedIn: /^\/login(\/|$)/.test(path) ? false : signedInHandle() || /^\/tiktokstudio/.test(path) ? true : null,
    handle: signedInHandle(),
    locked: false,
    composer: !!caption,
    inDialog: false,
    text: caption ? editorText(caption) : '',
    postButton: switchOf(button),
    attached: holds && !upload.uploading ? 1 : 0,
    uploading: upload.uploading,
    progress: upload.progress,
    alerts: alerts(),
    toast: null,
    // Asking for the video only with its file box there and no video on its way or in: an upload page that shows one
    // (another video still sending, its details not drawn yet) isn't asking.
    step: !caption ? (fileInput() && !holds ? 'pick' : 'none') : 'details',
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

/**
 * On a video's own page, the block TikTok draws that video in. The page lists
 * more videos under it, each in a block of its own with the same markers, so
 * the block is found by its player, which TikTok names after the video's id
 * (xgwrapper-0-<id>, as of 2026).
 */
function videoBlock(id: string): Element | null {
  const named = all(document, `[id$="-${id}"]`);
  const player = named.find((element) => element.id.startsWith('xgwrapper-')) ?? named[0];
  return player?.closest('[data-e2e="recommend-list-item-container"], article') ?? null;
}

/**
 * A caption as it was written: TikTok shows a mention by the person's name
 * ("@NBC's The Voice") linking to their handle, which is what was typed
 * (@nbcthevoice), so a mention is read back from its link.
 */
function captionText(node: Node): string {
  let out = '';
  node.childNodes.forEach((child) => {
    if (child.nodeType === Node.TEXT_NODE) out += child.textContent ?? '';
    else if (child.nodeName === 'BR') out += '\n';
    else if (child.nodeName === 'IMG') out += (child as HTMLImageElement).alt ?? '';
    else if (child.nodeType === Node.ELEMENT_NODE) {
      const mention = child.nodeName === 'A' ? /^\/@([A-Za-z0-9._]{1,30})\/?$/.exec((child as HTMLAnchorElement).getAttribute('href') ?? '') : null;
      out += mention ? `@${mention[1]}` : captionText(child);
    }
  });
  return out;
}

/**
 * The videos on a profile or in TikTok Studio's list of posts, by their own
 * links; each one's text there is its picture's alt text (cut short, or with
 * "created by" and the sound added), or the words beside it. On a video's own
 * page, that video too, with the caption its own block shows (`drawn` once the
 * block shows who posted it), in place of any tile that links to it.
 */
export function articles(): PageArticle[] {
  const seen = tiles();
  const own = videoOf(location.pathname);
  if (own) {
    const block = videoBlock(own);
    const caption = block ? one(block, '[data-e2e="video-desc"]') : null;
    const author = block ? one(block, '[data-e2e="video-author-avatar"]') : null;
    seen.set(own, {
      id: own,
      handle: /^\/@([^/]+)\//.exec(location.pathname)?.[1] ?? '',
      text: caption ? captionText(caption).replace(/[ \t]+\n/g, '\n').trim() : '',
      links: [],
      postedAt: timeOfVideo(own),
      replies: 0,
      reposts: 0,
      likes: 0,
      reposted: false,
      pinned: false,
      url: location.href.split(/[?#]/)[0],
      drawn: !!author && shown(author),
    });
  }
  return [...seen.values()];
}

function tiles(): Map<string, PageArticle> {
  const seen = new Map<string, PageArticle>();
  all<HTMLAnchorElement>(document, 'a[href*="/video/"], a[href*="/photo/"]').forEach((anchor) => {
    const href = anchor.getAttribute('href') ?? '';
    const id = videoOf(href);
    if (!id || seen.has(id) || !shown(anchor)) return;
    const tile = (anchor.closest('[data-e2e="user-post-item"], [data-e2e="user-post-item-list"] > div, tr, [role="row"], li') as HTMLElement | null) ?? anchor;
    const picture = one<HTMLImageElement>(tile, 'img');
    const views = one(tile, '[data-e2e="video-views"], strong');
    const place = tile.getBoundingClientRect();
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
      top: place.top,
      bottom: place.bottom,
    });
  });
  return seen;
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

