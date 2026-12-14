// An app preview as the App Store shows it in a listing: its poster frame,
// and the frames it plays.

import { animationStateAt, slideDistanceFor } from '@/lib/video/animation';
import { gesturePhaseAt } from '@/lib/video/gestures';
import { isCreativeBoard } from '@/lib/creative/specs';
import { PREVIEW_MAX_FPS, previewFrameStart } from '@/lib/publish/storeTargets';
import { deviceScreenRectLocal } from '@/lib/video/deviceScreen';
import type { ArtboardElement, ArtboardState, VideoDeviceElementProps, VideoElementProps } from '@/types/artboard';

/**
 * Apple's default poster frame: the frame 5 seconds into the video (App
 * preview specifications in App Store Connect Help). The timeline bar picks
 * another one, and the upload sends it (previewPosterSeconds).
 */
export const POSTER_FRAME_SECONDS = 5;

/**
 * The second the poster frame comes from: where the encoded frame starts that
 * shows the second picked, or 5 seconds in, and no later than the last frame.
 * The upload names that frame, and the listing draws it at the same second.
 * `length` is how long the preview runs, its set length unless given.
 */
export function posterFrameTime(
  board: Pick<ArtboardState, 'previewDurationSeconds' | 'previewPosterSeconds'>,
  length = board.previewDurationSeconds
): number {
  const picked = board.previewPosterSeconds ?? POSTER_FRAME_SECONDS;
  return previewFrameStart(length && length > 0 ? Math.min(picked, Math.max(0, length - 1 / PREVIEW_MAX_FPS)) : picked);
}

type Recording = VideoElementProps | VideoDeviceElementProps;

/**
 * The recording an app preview upload plays: the first one on the board that
 * is shown and has footage, the one the store-safe cut picks
 * (rawRecordingOnly in src/lib/video/videoExport.ts).
 */
export function storeRecording(board: Pick<ArtboardState, 'elements'>): Recording | undefined {
  for (const el of board.elements) {
    if (el.hidden) continue;
    if (el.type !== 'video' && el.type !== 'video-device') continue;
    const recording = el as Recording;
    if (recording.mediaId || recording.videoSrc) return recording;
  }
  return undefined;
}

interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

type Shape = { width: number; height: number };

/** Where a picture of this shape lands in `box`, drawn the way objectFit draws it (drawFitted in videoExport.ts). */
function fitInto(shape: Shape, box: Rect, fit: 'contain' | 'cover' | 'fill'): Rect {
  if (fit === 'fill' || !(shape.width > 0) || !(shape.height > 0)) return box;
  const scale =
    fit === 'cover'
      ? Math.max(box.width / shape.width, box.height / shape.height)
      : Math.min(box.width / shape.width, box.height / shape.height);
  const width = shape.width * scale;
  const height = shape.height * scale;
  return { x: box.x + (box.width - width) / 2, y: box.y + (box.height - height) / 2, width, height };
}

/**
 * The part of the board a video of `output`'s shape shows. The encoder fills
 * its output with the board, centred (videoExport.ts), and the listing draws
 * the poster the same way, so a board of another shape loses the same edges
 * in both. The whole board when no output is given.
 */
export function shownPart(board: Shape, output?: Shape): Rect {
  const whole = { x: 0, y: 0, width: board.width, height: board.height };
  if (!output || !(output.width > 0) || !(output.height > 0)) return whole;
  const scale = Math.max(output.width / board.width, output.height / board.height);
  const width = output.width / scale;
  const height = output.height / scale;
  return { x: (board.width - width) / 2, y: (board.height - height) / 2, width, height };
}

/** The recording's own width and height, when the editor has read them off the file. */
function recordingShape(recording: Recording): Shape | undefined {
  const { naturalVideoWidth: width, naturalVideoHeight: height } = recording;
  return width && height ? { width, height } : undefined;
}

/**
 * Where the recording's picture is on the board as designed: the element, or
 * the screen of the frame it plays in, filled the way the element fills it.
 * Null for a turned recording, which no straight move follows.
 */
function recordingPicture(recording: Recording, shape: Shape | undefined): Rect | null {
  if (recording.rotation) return null;
  const scale = recording.scale || 1;
  let box: Rect = {
    x: recording.position.x,
    y: recording.position.y,
    width: recording.size.width * scale,
    height: recording.size.height * scale,
  };
  if (recording.type === 'video-device') {
    const screen = deviceScreenRectLocal(recording);
    box = { x: box.x + screen.x, y: box.y + screen.y, width: screen.width, height: screen.height };
  }
  if (!(box.width > 0) || !(box.height > 0)) return null;
  return fitInto(shape ?? box, box, recording.objectFit ?? 'cover');
}

/**
 * A gesture hint moved from the recording as the board shows it to the
 * recording filling the frame, as the App Store gets it, so a tap still
 * lands on the button it was put on. Moved and scaled about its centre, the
 * way the recording moves and scales. `shape` is the recording's own size
 * when the caller has the file open; otherwise the size the editor read off
 * it, or failing that the shape of where it plays. `output` is the shape of
 * the video, where the recording fills the part of the board it shows
 * (shownPart).
 */
export function gestureOnStoreFootage<T extends ArtboardElement>(
  el: T,
  recording: Recording,
  board: Shape,
  shape?: Shape,
  output?: Shape
): T {
  const own = shape ?? recordingShape(recording);
  const from = recordingPicture(recording, own);
  if (!from) return el;
  const to = fitInto(own ?? from, shownPart(board, output), 'cover');
  const kx = to.width / from.width;
  const ky = to.height / from.height;
  if (!(kx > 0) || !(ky > 0)) return el;
  const still = (a: number, b: number) => Math.abs(a - b) < 1e-6;
  if (still(kx, 1) && still(ky, 1) && still(to.x, from.x) && still(to.y, from.y)) return el;
  const scale = el.scale || 1;
  const centreX = to.x + (el.position.x + (el.size.width * scale) / 2 - from.x) * kx;
  const centreY = to.y + (el.position.y + (el.size.height * scale) / 2 - from.y) * ky;
  const next = scale * Math.sqrt(kx * ky);
  return {
    ...el,
    scale: next,
    position: { x: centreX - (el.size.width * next) / 2, y: centreY - (el.size.height * next) / 2 },
  };
}

/**
 * Whether the App Store gets this board as an app preview. Footage is what
 * makes one: the publish dialog uploads a board with a recording of its own
 * as a video, and a board that only moves (an entrance, a gesture hint, a
 * sound) as a screenshot, drawn without its motion.
 */
export function isStoreVideoBoard(board: Pick<ArtboardState, 'elements' | 'creativeAsset'>): boolean {
  return !isCreativeBoard(board) && !!storeRecording(board);
}

/**
 * A layer as the video shows it at second `t`: a layer that has left or
 * hasn't arrived yet is dropped, one on its way in or out keeps its fade and
 * slide, and one caught halfway through a pop or scale-up has the size it has
 * then, grown about its centre the way the encoder draws it
 * (withElementTransform in videoExport.ts).
 */
function atSecond(el: ArtboardElement, t: number, slide: number): ArtboardElement | null {
  if (!el.animation) return el;
  const state = animationStateAt(el.animation, t, slide);
  if (!state.visible || state.opacity <= 0 || state.scale <= 0.001) return null;
  const scale = el.scale || 1;
  const shrink = (1 - state.scale) / 2;
  return {
    ...el,
    animation: undefined,
    opacity: (el.opacity ?? 1) * state.opacity,
    scale: scale * state.scale,
    position: {
      x: el.position.x + state.dx + el.size.width * scale * shrink,
      y: el.position.y + state.dy + el.size.height * scale * shrink,
    },
  };
}

/** An app preview as the direct upload sends it, before its text and hints are put at a second. */
export interface StoreCut {
  /** The board with a black background and the footage alone. */
  board: ArtboardState;
  /** The same object at every second, so a preview playing in the listing never mounts its recording again. */
  footage: VideoElementProps;
  /** The text and gesture hints over the footage, back to front. */
  overlays: ArtboardElement[];
}

/**
 * The store-safe cut of an app preview: the recording fills the part of the
 * board a video of `output`'s shape shows, with the board's text and gesture
 * hints over it, and nothing else. Filled once, so a recording already the
 * video's shape goes up whole on a board of any shape. Frames, backgrounds,
 * pictures, shapes and anything spanned in from a neighbour stay out, as
 * they do in the cut the upload sends, because Apple rejects a preview that
 * is not a screen capture. Null for a board with no recording.
 */
export function storeCut(board: ArtboardState, output?: Shape): StoreCut | null {
  const recording = storeRecording(board);
  if (!recording) return null;
  const part = shownPart(board.size, output);
  const footage: VideoElementProps = {
    id: `${recording.id}_store`,
    type: 'video',
    position: { x: part.x, y: part.y },
    size: { width: part.width, height: part.height },
    rotation: 0,
    scale: 1,
    objectFit: 'cover',
    mediaId: recording.mediaId,
    videoSrc: recording.videoSrc,
    trimStart: recording.trimStart,
    trimEnd: recording.trimEnd,
    durationSeconds: recording.durationSeconds,
    naturalVideoWidth: recording.naturalVideoWidth,
    naturalVideoHeight: recording.naturalVideoHeight,
    // The cut keeps a bare recording's own opacity, and draws a mockup's
    // recording at full strength.
    ...(recording.type === 'video' && recording.opacity !== undefined ? { opacity: recording.opacity } : {}),
  };
  // A gesture hint points at the app, so it moves with the recording. Text
  // belongs to the frame and stays where it is.
  const overlays = board.elements
    .filter((el) => !el.hidden && (el.type === 'text' || el.type === 'gesture'))
    .map((el) => (el.type === 'gesture' ? gestureOnStoreFootage(el, recording, board.size, undefined, output) : el));
  return {
    board: {
      ...board,
      backgroundColor: '#000000',
      backgroundType: 'solid',
      backgroundGradient: undefined,
      backgroundImage: undefined,
      elements: [footage],
    },
    footage,
    overlays,
  };
}

/**
 * The cut as the video shows it at second `t`. Text keeps only what the
 * video shows then, and a gesture hint shows only while it plays. The
 * recording is put at that second through StillTimeContext.
 */
export function storeCutAt(cut: StoreCut, t: number): ArtboardState {
  const slide = slideDistanceFor(cut.board.size.height);
  const elements: ArtboardElement[] = [cut.footage];
  for (const el of cut.overlays) {
    if (el.type === 'gesture' && gesturePhaseAt(el, t) === null) continue;
    const shown = atSecond(el, t, slide);
    if (shown) elements.push(shown);
  }
  return { ...cut.board, elements };
}

/**
 * The app preview at its poster frame (storeCut at posterFrameTime), the
 * still the App Store shows before it plays. A board with no recording
 * comes back as it is.
 */
export function posterFrameBoard(board: ArtboardState): ArtboardState {
  const cut = storeCut(board);
  return cut ? storeCutAt(cut, posterFrameTime(board)) : board;
}
