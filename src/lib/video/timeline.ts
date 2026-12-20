// How long an artboard's App Preview timeline runs, computed synchronously
// from what is already on the elements.
//
// videoExport.analyzeArtboardForVideo answers the same question but has to
// await the media table for a recording's duration, which a render pass cannot
// do. Uploads write durationSeconds onto the element, so the numbers agree;
// when they cannot (an old project whose element never got probed) the
// recording simply does not extend the timeline here.

import type { ArtboardState } from '@/types/artboard';
import { NO_SPILL, type BoardSpill } from '@/lib/spanArtboards';
import { animationEndTime } from './animation';
import { gestureEndTime } from './gestures';
import { audioClipRange } from './audio';

/** Longest preview the UI will let a board run for. */
export const PREVIEW_DURATION_MAX = 60;

export interface ArtboardTimeline {
  /** Anything with motion: an animation, a gesture hint, a recording or a sound. */
  hasMotion: boolean;
  /** Seconds until the last recording/animation/gesture finishes. */
  contentEndSeconds: number;
  /** Playback (and suggested export) length: contentEnd rounded up, 1..30. */
  duration: number;
}

const EMPTY: ArtboardTimeline = { hasMotion: false, contentEndSeconds: 0, duration: 0 };

/**
 * `spill` is what neighbouring artboards continue onto this one (see
 * src/lib/spanArtboards.ts). Their copies play on this board too, so a board
 * whose only moving part arrives from a neighbour still has a timeline.
 */
export function artboardTimeline(
  ab: ArtboardState | null | undefined,
  spill: BoardSpill = NO_SPILL
): ArtboardTimeline {
  if (!ab) return EMPTY;
  let hasMotion = false;
  let end = 0;

  for (const el of ab.elements) {
    // Hidden in the Layers panel: it is not drawn, so it sets no length either.
    if (el.hidden) continue;
    if (el.type === 'video' || el.type === 'video-device') {
      // An empty recording mockup still makes this a preview board: you drop
      // the phone on first, and the timeline has to be there to animate the
      // rest of the layers against it.
      if (el.type === 'video-device') hasMotion = true;
      const hasRecording = !!(el.mediaId || el.videoSrc);
      if (hasRecording) {
        hasMotion = true;
        const duration = el.durationSeconds ?? 0;
        const start = el.trimStart ?? 0;
        // A trim end past the end of the clip stops at the clip, as the
        // canvas and the export do, so a trim with nothing of the clip in it
        // gives the board no length.
        const stop = Math.min(el.trimEnd ?? duration, duration || Infinity);
        end = Math.max(end, Math.max(0, stop - start));
      }
    } else if (el.type === 'audio') {
      // Like an empty recording mockup, a sound layer waiting for its file
      // still makes this a preview board.
      hasMotion = true;
      const range = audioClipRange(el);
      if (range) end = Math.max(end, range.end);
    } else if (el.type === 'gesture') {
      hasMotion = true;
      // A looping gesture plays for as long as the board does, so it never
      // decides the length on its own.
      if (!el.gestureRepeat) end = Math.max(end, gestureEndTime(el));
    }
    if (el.animation) {
      hasMotion = true;
      end = Math.max(end, animationEndTime(el.animation));
    }
  }

  // Copies count for what moves in them: an animation, a gesture or a playing
  // recording. An empty recording mockup arriving from a neighbour does not
  // turn this board into a preview the way one of its own would.
  for (const copy of [...spill.behind, ...spill.front]) {
    const el = copy.element;
    if ((el.type === 'video' || el.type === 'video-device') && (el.mediaId || el.videoSrc)) {
      hasMotion = true;
      const stop = Math.min(el.trimEnd ?? el.durationSeconds ?? 0, el.durationSeconds || Infinity);
      end = Math.max(end, Math.max(0, stop - (el.trimStart ?? 0)));
    } else if (el.type === 'gesture') {
      hasMotion = true;
      if (!el.gestureRepeat) end = Math.max(end, gestureEndTime(el));
    }
    if (el.animation) {
      hasMotion = true;
      end = Math.max(end, animationEndTime(el.animation));
    }
  }

  // An explicit length on the board wins: a preview can be stretched past what
  // its content needs (dead air at the end is a legitimate edit) or cut short.
  const override = ab.previewDurationSeconds;
  const duration =
    override !== undefined && override > 0
      ? Math.min(PREVIEW_DURATION_MAX, Math.max(1, override))
      : Math.min(30, Math.max(1, Math.ceil(end) || 15));

  return {
    hasMotion: hasMotion || override !== undefined,
    contentEndSeconds: end,
    duration: hasMotion || override !== undefined ? duration : 0,
  };
}
