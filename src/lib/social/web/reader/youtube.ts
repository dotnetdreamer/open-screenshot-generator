/**
 * Reads YouTube Studio (studio.youtube.com) and youtube.com for Social's
 * YouTube window (../youtube.ts), changing nothing. Studio's upload window
 * is built from named elements with ids of their own (ytcp-uploads-dialog,
 * #title-textarea, #next-button, the PUBLIC, UNLISTED and PRIVATE radio
 * buttons), which stay put across languages, so those are what this looks
 * for.
 */

import type { Box, BoxTarget, PageArticle, PageMe, PageProfile, PageState } from '../protocol';
import { all, alerts, boxOf, editorText, first, one, pathTo, plainState, shortCount, switchOf, visible, words } from './common';

/** The video id in an address: youtu.be/<id>, /watch?v=<id>, /shorts/<id>, /video/<id>/edit. */
export function videoIdOf(href: string | null | undefined): string {
  const match = /(?:youtu\.be\/|[?&]v=|\/shorts\/|\/video\/)([A-Za-z0-9_-]{11})(?![A-Za-z0-9_-])/.exec(href ?? '');
  return match ? match[1] : '';
}

/** The channel id in Studio's address: /channel/UC.... */
export function channelOf(href: string | null | undefined): string {
  const match = /\/channel\/(UC[A-Za-z0-9_-]{22})/.exec(href ?? '');
  return match ? match[1] : '';
}

const dialog = () => first(document, ['ytcp-uploads-dialog tp-yt-paper-dialog', 'ytcp-uploads-dialog']);

function titleBox(): HTMLElement | null {
  return first(dialog(), ['#title-textarea #textbox', 'ytcp-social-suggestions-textbox#title-textarea [contenteditable="true"]', '#title-textarea [contenteditable="true"]']);
}

function descriptionBox(): HTMLElement | null {
  return first(dialog(), ['#description-textarea #textbox', '#description-textarea [contenteditable="true"]']);
}

/** Which of the upload window's steps shows: details, elements, checks, visibility. */
function stepOf(scope: HTMLElement | null): string {
  if (!scope) return one(document, 'ytcp-uploads-file-picker, #select-files-button') ? 'pick' : 'none';
  if (first(scope, ['ytcp-uploads-review', '#privacy-radios'])) return 'visibility';
  if (first(scope, ['ytcp-uploads-checks'])) return 'checks';
  if (first(scope, ['ytcp-uploads-video-elements'])) return 'elements';
  if (first(scope, ['ytcp-uploads-details', '#title-textarea'])) return 'details';
  return first(scope, ['ytcp-uploads-file-picker', '#select-files-button']) ? 'pick' : 'other';
}

/**
 * The one video the links `selector` finds in `scope` go to, drawn ones only
 * (Studio keeps the windows of earlier videos in the page, closed): '' for
 * none, and for links to two videos, which can't say which one is meant.
 */
function oneVideoIn(scope: ParentNode | null, selector: string): string {
  if (!scope) return '';
  const ids = new Set(
    all<HTMLAnchorElement>(scope, selector)
      .filter(visible)
      .map((anchor) => videoIdOf(anchor.getAttribute('href') || anchor.textContent || ''))
      .filter(Boolean)
  );
  return ids.size === 1 ? [...ids][0] : '';
}

/** The video the upload window is on: its own link, which Studio shows in the window as soon as the upload starts. */
const uploadVideo = (scope: HTMLElement | null) => oneVideoIn(scope, 'ytcp-video-info a[href], .video-url-fadeable a[href], a.ytcp-video-info[href]');

/** The video Studio says it published: the link in its "Video published" window on screen, or in the one saying it goes out once processed. */
function publishedVideo(): string {
  const shown = all<HTMLElement>(document, 'ytcp-video-share-dialog, ytcp-uploads-still-processing-dialog').filter((window) => all(window, 'tp-yt-paper-dialog').some(visible));
  const ids = new Set(shown.map((window) => oneVideoIn(window, 'a[href], #share-url')).filter(Boolean));
  return ids.size === 1 ? [...ids][0] : '';
}

/** Studio's upload line: "Uploading 45%", "Upload complete", "Checks complete". */
function progressOf(): { uploading: boolean; progress?: number; text: string } {
  const line = first(document, ['ytcp-video-upload-progress .progress-label', 'ytcp-video-upload-progress', '.progress-label']);
  const text = words(line);
  const percent = /(\d{1,3})\s*%/.exec(text);
  const bar = one(document, 'ytcp-video-upload-progress tp-yt-paper-progress, ytcp-video-upload-progress [role="progressbar"]');
  const value = Number(bar?.getAttribute('aria-valuenow') ?? (percent ? percent[1] : NaN));
  // Studio says it's still sending while a percentage shows and isn't 100.
  const uploading = !!percent && Number(percent[1]) < 100;
  return { uploading, progress: Number.isFinite(value) ? value / 100 : undefined, text };
}

const radio = (name: string) => first(dialog(), [`tp-yt-paper-radio-button[name="${name}"]`, `[name="${name}"][role="radio"]`]);
const checked = (element: Element | null) => !!element && (element.getAttribute('aria-checked') === 'true' || element.hasAttribute('checked') || element.classList.contains('iron-selected'));

/**
 * What Studio shows once Publish (Done) has taken a video: its "Video
 * published" window with the share link, or the one saying it will be
 * published once processing ends. Named elements, in every language.
 */
function publishedShown(): boolean {
  // Studio keeps these windows in the page when they're closed: only one on screen counts.
  return all(document, 'ytcp-video-share-dialog tp-yt-paper-dialog, ytcp-uploads-still-processing-dialog tp-yt-paper-dialog').some(visible);
}

/** The tags the Details step holds, one chip each, under Show more. */
function tagsShown(scope: HTMLElement | null): string[] {
  return all(scope ?? document, '#tags-container ytcp-chip, ytcp-form-input-container#tags-container ytcp-chip').map((chip) => words(first(chip, ['#chip-text', '#text']) ?? chip)).filter(Boolean);
}

/** Every radio button by its name in `scope`, drawn or not. */
const radiosNamed = (scope: HTMLElement, name: string) => all(scope, `tp-yt-paper-radio-button[name="${name}"], [name="${name}"][role="radio"]`);

/**
 * What the upload window's Details step holds, read on any step: Studio
 * keeps that step in the window, hidden, once it moves on to Visibility, so
 * its boxes are read whether they're drawn or not. Said (`held` 'yes') only
 * when the window holds one title box, one description box and one pair of
 * "made for kids" buttons; their words, the tags' chips, and which of the
 * pair is picked (`heldKids` 'yes' or 'no', '' for neither or both), drawn
 * or not.
 */
function heldIn(scope: HTMLElement | null): Record<string, string> {
  if (!scope) return {};
  const titles = all<HTMLElement>(scope, '#title-textarea #textbox');
  const descriptions = all<HTMLElement>(scope, '#description-textarea #textbox');
  const forKids = radiosNamed(scope, 'VIDEO_MADE_FOR_KIDS_MFK');
  const notForKids = radiosNamed(scope, 'VIDEO_MADE_FOR_KIDS_NOT_MFK');
  if (titles.length !== 1 || descriptions.length !== 1 || forKids.length !== 1 || notForKids.length !== 1) return {};
  const tags = all(scope, '#tags-container ytcp-chip').map((chip) => words(chip.querySelector('#chip-text, #text') ?? chip)).filter(Boolean);
  const yes = checked(forKids[0]);
  const no = checked(notForKids[0]);
  return { held: 'yes', heldTitle: editorText(titles[0]), heldDescription: editorText(descriptions[0]), heldTags: tags.join('\n'), heldKids: yes === no ? '' : yes ? 'yes' : 'no' };
}

export function state(): PageState {
  const scope = dialog();
  const title = titleBox();
  const description = descriptionBox();
  const next = first(scope, ['#next-button', 'ytcp-button#next-button']);
  const done = first(scope, ['#done-button', 'ytcp-button#done-button']);
  const step = publishedShown() ? 'published' : stepOf(scope);
  // The video the upload window is on; once Studio says it published one, that one.
  const video = uploadVideo(scope);
  const published = step === 'published' ? publishedVideo() : '';
  const upload = progressOf();
  const privacy = ['PUBLIC', 'UNLISTED', 'PRIVATE'].find((name) => checked(radio(name))) ?? '';
  const kids = checked(radio('VIDEO_MADE_FOR_KIDS_MFK')) ? 'yes' : checked(radio('VIDEO_MADE_FOR_KIDS_NOT_MFK')) ? 'no' : '';
  const signedIn = /accounts\.google\.com$/.test(location.hostname) ? false : location.hostname === 'studio.youtube.com' ? true : null;
  return {
    ...plainState(),
    signedIn,
    handle: channelOf(location.href),
    composer: !!title,
    inDialog: !!scope,
    text: description ? editorText(description) : '',
    postButton: switchOf(done ?? null),
    attached: video || upload.text ? 1 : 0,
    uploading: upload.uploading,
    progress: upload.progress,
    alerts: alerts(),
    toast: video || published ? { text: upload.text, status: video || published, href: `https://youtu.be/${video || published}` } : null,
    step,
    nextButton: switchOf(next ?? null),
    settings: { title: title ? editorText(title) : '', privacy, kids, tags: tagsShown(scope).join('\n'), published, ...heldIn(scope) },
  };
}

export function fileBox(): { selector: string } {
  const input = one<HTMLInputElement>(document, 'input[type="file"][name="Filedata"]') ?? one<HTMLInputElement>(document, 'ytcp-uploads-file-picker input[type="file"], input[type="file"]');
  return { selector: input ? pathTo(input) : '' };
}

export function box(target: BoxTarget, _id?: string, name?: string): Box {
  const scope = dialog();
  switch (target) {
    case 'title':
      return boxOf(titleBox());
    case 'editor':
    case 'description':
      return boxOf(descriptionBox());
    case 'next':
      return boxOf(first(scope, ['#next-button']));
    case 'post':
      return boxOf(first(scope, ['#done-button']));
    case 'close':
      return boxOf(first(document, ['ytcp-video-share-dialog #close-button', 'ytcp-uploads-still-processing-dialog #close-button', 'ytcp-prechecks-warning-dialog #primary-action-button', '#close-button']));
    case 'setting':
      // A radio button by its name: PUBLIC, UNLISTED, PRIVATE, VIDEO_MADE_FOR_KIDS_MFK, VIDEO_MADE_FOR_KIDS_NOT_MFK.
      return boxOf(name ? radio(name) : null);
    case 'option':
      // Show more, where the tags are.
      return boxOf(first(scope, ['#toggle-button', 'ytcp-button#toggle-button']));
    case 'link':
      // The tags box, under Show more.
      return boxOf(first(scope, ['#tags-container input#text-input', 'ytcp-form-input-container#tags-container input', '#tags-container input']));
    default:
      return boxOf(null);
  }
}

/** The videos Studio lists on its Content page (or a channel page shows), by their own links. */
export function articles(): PageArticle[] {
  const seen = new Map<string, PageArticle>();
  all<HTMLElement>(document, 'ytcp-video-row, ytd-rich-item-renderer, ytd-grid-video-renderer, ytd-video-renderer').forEach((row) => {
    const link = all<HTMLAnchorElement>(row, 'a[href]').map((anchor) => anchor.getAttribute('href') ?? '').find((href) => !!videoIdOf(href));
    const id = videoIdOf(link);
    if (!id || seen.has(id)) return;
    const title = first(row, ['#video-title', 'a#video-title', '.video-title-wrapper', 'h3']);
    const cells = all<HTMLElement>(row, '.tablecell-views, .tablecell-comments, .tablecell-likes, [class*="tablecell-"]').map((cell) => words(cell));
    seen.set(id, {
      id,
      handle: '',
      text: words(title),
      links: [],
      postedAt: Date.parse(one(row, '.tablecell-date')?.textContent ?? '') || 0,
      replies: shortCount(cells.find((cell, index) => index === 1) ?? '') ?? 0,
      reposts: 0,
      likes: 0,
      views: shortCount(cells[0] ?? '') ?? undefined,
      reposted: false,
      pinned: false,
      thumb: one<HTMLImageElement>(row, 'img')?.src || undefined,
      url: `https://youtu.be/${id}`,
    });
  });
  return [...seen.values()];
}

export function profile(): PageProfile {
  const name = words(first(document, ['ytcp-navigation-drawer #entity-name', '#entity-name', 'yt-dynamic-text-view-model h1', '#channel-name #text']));
  const avatar = first<HTMLImageElement>(document, ['ytcp-navigation-drawer #img-avatar', 'ytcp-navigation-drawer img#img-avatar', '#avatar-btn img', 'yt-decorated-avatar-view-model img']);
  const handle = all(document, 'yt-content-metadata-view-model span, #channel-handle, ytcp-navigation-drawer .handle').map(words).find((text) => /^@[\w.-]{3,30}$/.test(text));
  const subscribers = all(document, 'yt-content-metadata-view-model span, #subscriber-count').map(words).find((text) => /subscriber/i.test(text));
  return { found: !!name, name, avatar: avatar?.src || undefined, followers: subscribers ? shortCount(subscribers) : undefined, handle: handle?.slice(1) };
}

export function me(): PageMe {
  const page = profile();
  return { handle: page.handle ?? channelOf(location.href), name: page.name, avatar: page.avatar };
}

