// The rules of Quick edit, as plan.video has it: trim a video's ends, crop it
// to 9:16, 16:9, 1:1 or 4:3, or mute it. The edited video is a new file in
// the media library and the post uses it; the untouched original stays, so
// the edit can be changed or reset. videoEdit.ts makes the file; this module
// is the maths and bookkeeping, pure so it can be tested.

import type { Delivery, PostMedia, SocialPost, VideoEditSettings } from './types';

export type VideoShape = VideoEditSettings['shape'];
export const VIDEO_SHAPES: VideoShape[] = ['original', '9:16', '16:9', '1:1', '4:3'];

const RATIOS: Record<Exclude<VideoShape, 'original'>, number> = { '9:16': 9 / 16, '16:9': 16 / 9, '1:1': 1, '4:3': 4 / 3 };
/** The shortest clip a trim leaves, in seconds. */
export const SHORTEST_CLIP = 0.5;

function clamp(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value));
}

/** The part of the frame a shape keeps, in the source's pixels: as big as fits, slid by x and y. */
export function cropRect(width: number, height: number, shape: VideoShape, x = 0.5, y = 0.5): { x: number; y: number; width: number; height: number } {
  if (shape === 'original') return { x: 0, y: 0, width, height };
  const ratio = RATIOS[shape];
  let w = width;
  let h = Math.round(width / ratio);
  if (h > height) {
    h = height;
    w = Math.round(height * ratio);
  }
  return { x: Math.round((width - w) * clamp(x, 0, 1)), y: Math.round((height - h) * clamp(y, 0, 1)), width: w, height: h };
}

/** The size the new video comes out at: the crop scaled down to fit 1080p (never up), in even numbers as H.264 needs. */
export function outputSize(width: number, height: number): { width: number; height: number } {
  const portrait = height > width;
  const scale = Math.min(1, (portrait ? 1080 : 1920) / width, (portrait ? 1920 : 1080) / height);
  const even = (value: number) => Math.max(2, Math.round((value * scale) / 2) * 2);
  return { width: even(width), height: even(height) };
}

/** A trim kept inside the video and at least SHORTEST_CLIP long. */
export function clampTrim(start: number, end: number, duration: number): { start: number; end: number } {
  const total = Math.max(SHORTEST_CLIP, duration);
  const from = clamp(start, 0, total - SHORTEST_CLIP);
  return { start: from, end: clamp(end, from + SHORTEST_CLIP, total) };
}

/** Whether the settings change anything: an edit that keeps the whole video as it was makes no new file. */
export function changesVideo(edit: Omit<VideoEditSettings, 'original'>, duration: number): boolean {
  return edit.start > 0.05 || edit.end < duration - 0.05 || edit.shape !== 'original' || edit.mute;
}

/**
 * Where a video's cover frame lands when its edit changes, in milliseconds
 * of the video the post now uses: the same moment of the original, or none
 * when the trim cut that moment out (each network then picks its own).
 * `before` is the edit the cover was picked on, `after` the new one; either
 * is left out for the untouched video.
 */
export function coverAfterEdit(coverAt: number | undefined, before: Pick<VideoEditSettings, 'start'> | undefined, after: Pick<VideoEditSettings, 'start' | 'end'> | undefined): number | undefined {
  if (coverAt === undefined) return undefined;
  const moment = coverAt + (before ? before.start * 1000 : 0);
  if (!after) return Math.round(moment);
  const at = moment - after.start * 1000;
  return at >= 0 && at <= (after.end - after.start) * 1000 ? Math.round(at) : undefined;
}

/** Every media item of a post: its own, each network's, and its follow-ups'. */
export function mediaItemsOf(post: SocialPost): PostMedia[] {
  const items = [...post.media];
  for (const part of Object.values(post.networks)) items.push(...(part?.media ?? []));
  for (const followUp of post.followUps) items.push(...followUp.media);
  return items;
}

/** The files a post keeps in the app: what it sends, and the original each Quick edit came from. */
export function filesKeptBy(post: SocialPost): string[] {
  const ids = new Set<string>();
  for (const item of mediaItemsOf(post)) {
    ids.add(item.mediaId);
    if (item.videoEdit) ids.add(item.videoEdit.original);
  }
  return Array.from(ids);
}

/**
 * Files follow-ups still to go out will send: each keeps the pictures it had
 * when its post went out, and a send whose outcome isn't known yet (sending,
 * or unsure until Check again finds it) keeps the follow-ups it carried.
 */
export function filesWaitingIn(deliveries: Array<Partial<Pick<Delivery, 'followUps' | 'sent' | 'status'>>>): string[] {
  const ids = new Set<string>();
  for (const delivery of deliveries) {
    for (const item of delivery.followUps ?? []) {
      if (item.status !== 'waiting' && item.status !== 'sending') continue;
      for (const media of item.media ?? []) ids.add(media.mediaId);
    }
    if (delivery.status === 'sending' || delivery.status === 'unsure') {
      for (const followUp of delivery.sent?.followUps ?? []) for (const media of followUp.media) ids.add(media.mediaId);
    }
  }
  return Array.from(ids);
}

/** Quick edit videos the saved post used and the new version doesn't: those edits were changed or reset. */
export function editsDropped(before: SocialPost | undefined, after: SocialPost): string[] {
  if (!before) return [];
  const kept = new Set(filesKeptBy(after));
  const dropped = new Set<string>();
  for (const item of mediaItemsOf(before)) if (item.videoEdit && !kept.has(item.mediaId)) dropped.add(item.mediaId);
  return Array.from(dropped);
}
