// App Preview video export: renders an artboard to an H.264 MP4 entirely
// client-side. Static elements are rasterized ONCE (html-to-image sprites at
// full artboard resolution), then every output frame is composited on a canvas
// (sprites + seeked video frames + procedural gestures + animation transforms)
// and encoded with WebCodecs, muxed by mp4-muxer. No server, no ffmpeg.
//
// Deliberate limits, matching what the canvas renders:
// - Screen recordings composite into FLAT device frames only. 3D / perspective
//   devices export as static sprites (their screenshot, or an empty screen).
// - Output always carries an AAC track: the board's sound layers and the sound
//   of every recording with keepAudio, mixed down, or silence when there is
//   none. App Store Connect rejects a preview with no audio track at all: "Your
//   app preview contains unsupported or corrupted audio."

import { captureNodeToPng } from '@/lib/exportRaster';
import { resolveFontEmbedCss } from '@/lib/fontEmbed';
import { Muxer, ArrayBufferTarget } from 'mp4-muxer';
import type {
  ArtboardState,
  ArtboardElement,
  AudioElementProps,
  GestureElementProps,
  VideoElementProps,
  VideoDeviceElementProps,
} from '@/types/artboard';
import { deviceScreenRectLocal } from './deviceScreen';
import { gestureOnStoreFootage, shownPart } from '@/lib/storePreview/posterFrame';
import { assetIdFromRef, getMediaAsset, getMediaUrl, isAssetRef, settleDuration } from '@/lib/mediaStore';
import { ARTBOARD_BACKING, artboardBackgroundImageBox, artboardPaint, normalizeGradient } from '@/lib/artboardBackground';
import { imageTint } from '@/lib/elementStyle';
import { withBasePath } from '@/lib/basePath';
import { loadTemplatePicture } from '@/lib/templatePictures';
import { animationStateAt, animationEndTime, slideDistanceFor } from './animation';
import { drawGesture, gesturePhaseAt, gestureEndTime } from './gestures';
import { audioClipRange } from './audio';
import { decodeRecordingAudio, loadRecordingBlob } from './recordingAudio';
import { normalizeAacDescription } from './mp4Audio';
import { computeSpill, NO_SPILL, paintLayers, paintOverspill, spillFor, type BoardSpill } from '@/lib/spanArtboards';
import { letterRoom } from '@/lib/textLean';

export interface VideoExportSettings {
  fps: number; // 30 or 60
  durationSeconds: number; // 1..30 (Apple accepts 15-30)
  width: number; // output px; forced even for H.264
  height: number;
  bitrate?: number; // default 12 Mbps (Apple's H.264 target range)
  // App Store safe mode: only the first screen recording, full-bleed, no
  // frames or backgrounds — what Review Guideline 2.3.4 asks for ("previews
  // may only use video screen captures of the app itself").
  rawRecordingOnly?: boolean;
  // ...but the same guideline allows overlays: "You can add narration and
  // video or textual overlays to help explain anything that isn't clear from
  // the video alone." With this on, the store-safe render keeps the text and
  // the gesture hints (and their animations) over the footage. Ignored unless
  // rawRecordingOnly is set.
  keepOverlays?: boolean;
  // No recording on the board yet: stand the recording mockup's poster in for
  // the footage so the store-safe layout can be proofed before the capture
  // exists. The file that comes out is a still under the overlays, so it is a
  // rehearsal, not something to upload. Ignored unless rawRecordingOnly is set.
  allowPosterFallback?: boolean;
  // Encode to the letter of Apple's App Preview specification, for a file that
  // goes straight to App Store Connect rather than to disk. Apple caps previews
  // at 30 fps and asks for High Profile 4.0 and 256 kbps AAC; the editor's
  // ordinary output is free to be nicer than that, and a rejected upload is a
  // worse outcome than a slightly smaller file.
  // https://developer.apple.com/help/app-store-connect/reference/app-preview-specifications/
  forStoreUpload?: boolean;
  // Elements of neighbouring artboards that continue onto this one (see
  // src/lib/spanArtboards.ts), stacked where the canvas stacks them. Unset
  // draws the board's own elements only. The store-safe cut never takes them:
  // it is the recording and the board's own overlays.
  spill?: BoardSpill;
  onProgress?: (done: number, total: number) => void;
  signal?: AbortSignal;
}

export interface ArtboardVideoInfo {
  hasVideo: boolean; // any recording of the board's own present (video element or device screen)
  hasMotion: boolean; // the board's own gestures, enter/exit animations or sound layers
  // An element of a neighbouring artboard continuing onto this one moves or
  // plays a recording. The styled export draws it, so the board has something
  // to animate even when nothing of its own does. The store-safe cut leaves
  // such copies out, which is why this stays apart from the two above.
  hasSpanMotion: boolean;
  contentEndSeconds: number; // when the last recording/animation finishes
  suggestedDuration: number; // contentEnd rounded up, clamped to 1..30
}

/**
 * What on this artboard needs a video export, and how long it runs. `spill`
 * is what neighbouring artboards continue onto it (see spanArtboards.ts).
 */
export async function analyzeArtboardForVideo(
  ab: ArtboardState,
  spill: BoardSpill = NO_SPILL
): Promise<ArtboardVideoInfo> {
  let hasVideo = false;
  let hasMotion = false;
  let hasSpanMotion = false;
  let end = 0;
  for (const layer of paintLayers(ab.elements, spill)) {
    const el = layer.element;
    const own = layer.kind === 'own';
    if (el.type === 'video' && (el.mediaId || el.videoSrc)) {
      if (own) hasVideo = true;
      else hasSpanMotion = true;
      let duration = el.durationSeconds ?? 0;
      if (!duration && el.mediaId) duration = (await getMediaAsset(el.mediaId))?.duration ?? 0;
      const start = el.trimStart ?? 0;
      // A trim end past the end of the clip stops at the clip, as the export does (loadVideoSource).
      const stop = Math.min(el.trimEnd ?? duration, duration || Infinity);
      end = Math.max(end, Math.max(0, stop - start));
    } else if (el.type === 'video-device' && (el.mediaId || el.videoSrc)) {
      if (own) hasVideo = true;
      else hasSpanMotion = true;
      const duration =
        el.durationSeconds ?? (el.mediaId ? (await getMediaAsset(el.mediaId))?.duration ?? 0 : 0);
      const start = el.trimStart ?? 0;
      const stop = Math.min(el.trimEnd ?? duration, duration || Infinity);
      end = Math.max(end, Math.max(0, stop - start));
    } else if (el.type === 'gesture') {
      if (own) hasMotion = true;
      else hasSpanMotion = true;
      if (!el.gestureRepeat) end = Math.max(end, gestureEndTime(el));
    } else if (el.type === 'audio') {
      const range = audioClipRange(el);
      if (range) {
        hasMotion = true;
        end = Math.max(end, range.end);
      }
    }
    if (el.animation) {
      if (own) hasMotion = true;
      else hasSpanMotion = true;
      end = Math.max(end, animationEndTime(el.animation));
    }
  }
  return {
    hasVideo,
    hasMotion,
    hasSpanMotion,
    contentEndSeconds: end,
    suggestedDuration: Math.min(30, Math.max(1, Math.ceil(end) || 15)),
  };
}

/**
 * analyzeArtboardForVideo for each artboard, with what its neighbours continue
 * onto it, keyed by id. An artboard that can't be read is left out, so an
 * export passes over it.
 */
export async function analyzeArtboardsForVideo(boards: ArtboardState[]): Promise<Record<string, ArtboardVideoInfo>> {
  const infos: Record<string, ArtboardVideoInfo> = {};
  const spill = computeSpill(boards);
  for (const ab of boards) {
    try {
      infos[ab.id] = await analyzeArtboardForVideo(ab, spillFor(spill, ab.id));
    } catch (error) {
      console.warn('Video analysis failed for artboard', ab.name, error);
    }
  }
  return infos;
}

// ---------------------------------------------------------------------------
// Frame plan: one entry per element, in z (array) order.

interface VideoSource {
  video: HTMLVideoElement;
  trimStart: number;
  trimEnd: number; // absolute seconds in the source
}

/**
 * A rasterized element. `pad` is how many artboard px of margin the capture
 * carries on every side for a shadow or blur that paints outside the element
 * box, so the compositor knows to draw it back at the negative offset.
 */
interface Sprite {
  image: HTMLImageElement;
  pad: number;
}

/**
 * The recording mockup's poster as an <img>, for the store-safe rehearsal
 * render (see allowPosterFallback). Resolves the same `asset:<id>` references
 * the canvas renderers do, plus public paths and data: URLs.
 */
async function loadPosterImage(posterSrc: string): Promise<HTMLImageElement | null> {
  let url: string | null = posterSrc;
  if (isAssetRef(posterSrc)) url = await getMediaUrl(assetIdFromRef(posterSrc));
  else if (!/^(data:|blob:|https?:)/.test(posterSrc)) url = withBasePath(posterSrc);
  if (!url) return null;
  // A template picture that can't load stops the export (MissingPicturesError)
  // rather than leave the picture out; anything else degrades as before.
  return loadTemplatePicture(url);
}

// ---------------------------------------------------------------------------
// Audio track.
//
// Apple's spec asks for AAC, and App Store Connect treats a MISSING audio track
// as a broken one ("unsupported or corrupted audio"), so every export carries
// 48kHz stereo: the board's sound layers and recording sound mixed down, or
// silence. AAC-LC is
// 'mp4a.40.2'; 1024 frames is its native packet size, so encoding in
// 1024-frame chunks avoids any resampling.

const AUDIO_SAMPLE_RATE = 48000;
const AUDIO_CHANNELS = 2;
const AUDIO_FRAMES_PER_CHUNK = 1024;

interface AudioTrack {
  encodeInto(muxer: Muxer<ArrayBufferTarget>): Promise<void>;
}

/**
 * A recording whose own sound goes into the mix. It always starts the board,
 * so its sound runs from second 0 over the same trim as its picture, and stops
 * where the picture freezes on its last frame.
 */
interface RecordingSound {
  el: VideoElementProps | VideoDeviceElementProps;
  trimStart: number;
  trimEnd: number;
}

/**
 * Every sound layer and recording sound mixed into `seconds` of planar PCM, one
 * Float32Array per channel, or null when there is nothing to mix. Rendered
 * offline, so a 30 second preview mixes in well under a second instead of
 * playing in real time.
 *
 * A file that will not decode throws with its name, rather than exporting a
 * video that is quietly missing its soundtrack. A recording that simply has no
 * sound adds nothing.
 */
async function mixAudio(
  layers: AudioElementProps[],
  recordings: RecordingSound[],
  seconds: number
): Promise<Float32Array[] | null> {
  const clips = layers.flatMap((el) => {
    const range = audioClipRange(el);
    return range && range.start < seconds ? [{ el, range }] : [];
  });
  if ((clips.length === 0 && recordings.length === 0) || typeof OfflineAudioContext === 'undefined') return null;

  const length = Math.max(1, Math.ceil(seconds * AUDIO_SAMPLE_RATE));
  const context = new OfflineAudioContext(AUDIO_CHANNELS, length, AUDIO_SAMPLE_RATE);
  const play = (buffer: AudioBuffer, volume: number | undefined, when: number, offset: number, duration: number | null) => {
    const source = context.createBufferSource();
    source.buffer = buffer;
    const gain = context.createGain();
    gain.gain.value = Math.max(0, Math.min(1, volume ?? 1));
    source.connect(gain).connect(context.destination);
    if (duration === null) source.start(when, offset);
    else if (duration > 0) source.start(when, offset, duration);
  };
  for (const { el, range } of clips) {
    const asset = await getMediaAsset(el.mediaId!);
    if (!asset) {
      throw new Error(`The sound "${el.name || 'Sound'}" is missing from this browser. Upload it again.`);
    }
    let buffer: AudioBuffer;
    try {
      buffer = await context.decodeAudioData(await asset.blob.arrayBuffer());
    } catch {
      throw new Error(`The sound "${asset.name}" could not be read. Use an MP3, M4A or WAV file.`);
    }
    play(buffer, el.volume, range.start, range.sourceStart, range.end - range.start);
  }
  for (const { el, trimStart, trimEnd } of recordings) {
    // Nothing past the end of the export is decoded, however long the file is.
    const end = Math.min(trimEnd > trimStart ? trimEnd : Infinity, trimStart + seconds);
    const name = el.name || 'Recording';
    const blob = await loadRecordingBlob(el);
    if (!blob) continue; // the picture already fell back to a placeholder
    let audio;
    try {
      audio = await decodeRecordingAudio(blob, context, trimStart, end);
    } catch (error) {
      console.error('Recording sound could not be decoded', error);
      throw new Error(`The sound in "${name}" could not be read. Turn off its sound in Properties to export without it.`);
    }
    if (!audio) continue;
    play(audio.buffer, el.volume, audio.lead, audio.offset, audio.duration);
  }
  const rendered = await context.startRendering();
  return Array.from({ length: AUDIO_CHANNELS }, (_, i) =>
    rendered.getChannelData(Math.min(i, rendered.numberOfChannels - 1))
  );
}

/**
 * An AAC track `seconds` long carrying `mix` (silence when null), or null when
 * this browser cannot encode one. Never throws: a missing track is worth far
 * less than a failed export, and the caller simply muxes video only.
 */
async function createAudioTrack(
  seconds: number,
  mix: Float32Array[] | null,
  bitrate = 128_000
): Promise<AudioTrack | null> {
  if (typeof AudioEncoder === 'undefined' || typeof AudioData === 'undefined') return null;
  const config: AudioEncoderConfig = {
    codec: 'mp4a.40.2',
    sampleRate: AUDIO_SAMPLE_RATE,
    numberOfChannels: AUDIO_CHANNELS,
    bitrate,
  };
  try {
    const support = await AudioEncoder.isConfigSupported(config);
    if (!support.supported) return null;
  } catch {
    return null;
  }

  return {
    async encodeInto(muxer) {
      let failed = false;
      const encoder = new AudioEncoder({
        output: (chunk, meta) => {
          if (failed) return;
          // mp4-muxer writes the description into the esds as it is. WebKit's
          // is a whole ES_Descriptor, not the AudioSpecificConfig, and the MP4
          // it makes has an audio track nothing can read.
          const description = meta?.decoderConfig?.description;
          muxer.addAudioChunk(
            chunk,
            description && meta?.decoderConfig
              ? { ...meta, decoderConfig: { ...meta.decoderConfig, description: normalizeAacDescription(description) } }
              : meta
          );
        },
        error: () => {
          // A dead audio encoder must not take the video down with it.
          failed = true;
        },
      });
      try {
        encoder.configure(config);
        const total = Math.ceil(seconds * AUDIO_SAMPLE_RATE);
        // One reused chunk buffer: AudioData copies it on construction. Planar
        // layout, so channel c starts at c * count.
        const chunk = new Float32Array(AUDIO_FRAMES_PER_CHUNK * AUDIO_CHANNELS);
        for (let frame = 0; frame < total && !failed; frame += AUDIO_FRAMES_PER_CHUNK) {
          const count = Math.min(AUDIO_FRAMES_PER_CHUNK, total - frame);
          const samples = count === AUDIO_FRAMES_PER_CHUNK ? chunk : new Float32Array(count * AUDIO_CHANNELS);
          if (mix) {
            mix.forEach((channel, c) => samples.set(channel.subarray(frame, frame + count), c * count));
          }
          const data = new AudioData({
            format: 'f32-planar',
            sampleRate: AUDIO_SAMPLE_RATE,
            numberOfFrames: count,
            numberOfChannels: AUDIO_CHANNELS,
            timestamp: Math.round((frame / AUDIO_SAMPLE_RATE) * 1_000_000),
            data: samples,
          });
          encoder.encode(data);
          data.close();
        }
        if (!failed) await encoder.flush();
      } catch {
        failed = true;
      } finally {
        try {
          if (encoder.state !== 'closed') encoder.close();
        } catch {
          // already closed
        }
      }
    },
  };
}

/** Draw a padded sprite so its element box lands exactly on (0, 0, w, h). */
function drawSprite(ctx: CanvasRenderingContext2D, sprite: Sprite, w: number, h: number) {
  ctx.drawImage(sprite.image, -sprite.pad, -sprite.pad, w + sprite.pad * 2, h + sprite.pad * 2);
}

// `slide` overrides the board's slide distance for one layer: a copy of a
// neighbour's element travels as far as its own artboard makes it.
type Layer = { slide?: number } & (
  | { kind: 'sprite'; el: ArtboardElement; sprite: Sprite }
  | { kind: 'video'; el: VideoElementProps; source: VideoSource }
  | {
      kind: 'device-video';
      el: VideoDeviceElementProps;
      source: VideoSource;
      // Full frame with its normal (black) screen — drawn UNDER the video.
      chrome: Sprite;
      // Notch / island / punch-hole alone on transparency — drawn OVER the
      // video (null for devices without a cutout).
      notch: Sprite | null;
      // screen rect relative to the element box (unrotated px)
      screen: { x: number; y: number; width: number; height: number; radius: number; radiusBottom?: number };
    }
  | { kind: 'gesture'; el: GestureElementProps }
  // Poster standing in for absent footage (see allowPosterFallback).
  | { kind: 'still'; el: VideoElementProps; image: HTMLImageElement }
);

const SPRITE_FILTER = (node: Node) => {
  const el = node as HTMLElement;
  return !(
    el?.hasAttribute?.('data-export-exclude') ||
    el?.hasAttribute?.('data-interaction-handle') ||
    el?.hasAttribute?.('data-screen-video')
  );
};

/**
 * Web fonts, inlined ONCE per export.
 *
 * A capture resolves @font-face rules for whatever node it was handed, so a
 * board with 40 elements would rebuild the same font CSS 40 times, and every
 * sprite would carry a fresh copy of the same base64 faces. Resolve it once
 * against the whole board, hand the same string to every capture, and let the
 * images (all data: URLs or same-origin assets) come from the browser cache.
 */
// undefined, never '': html-to-image treats any non-null fontEmbedCSS as the
// complete font CSS, so an empty string would silently export every sprite in
// a fallback font instead of falling back to resolving fonts per capture.
let spriteFontEmbedCSS: string | undefined;

async function primeFontEmbedCSS(root: HTMLElement) {
  try {
    const css = await resolveFontEmbedCss(root);
    spriteFontEmbedCSS = css || undefined;
  } catch {
    spriteFontEmbedCSS = undefined; // let each capture resolve fonts itself
  }
}

async function dataUrlToImage(dataUrl: string): Promise<HTMLImageElement> {
  const img = new Image();
  img.src = dataUrl;
  await img.decode();
  return img;
}

function elementNode(root: HTMLElement, id: string): HTMLElement | null {
  // A copy of a neighbour's element continuing onto this board is marked with
  // the id of the element it continues. Ids are unique across the project, so
  // a board never holds both kinds of node for one id.
  return (root.querySelector(`[data-element-id="${id}"]`) ??
    root.querySelector(`[data-span-of="${id}"]`)) as HTMLElement | null;
}

/**
 * Rasterize one element wrapper at its layout size. The wrapper is placed with
 * left/top and rotated with a transform, and html-to-image copies both onto its
 * clone, which would move the artwork out of the sprite by the element's board
 * position. The capture's `style` option moves the clone to the sprite's padded
 * origin without the rotation, and the canvas compositor applies position and
 * rotation itself.
 */
async function captureSprite(
  root: HTMLElement,
  el: ArtboardElement,
  extraFilter?: (node: Node) => boolean
): Promise<Sprite | null> {
  const node = elementNode(root, el.id);
  if (!node) return null;
  const boxW = el.size.width * (el.scale || 1);
  const boxH = el.size.height * (el.scale || 1);
  // A drop shadow, a blur or a letter that leans paints OUTSIDE the element
  // box, so capturing at exactly the box size would chop the shadow off and
  // end a glow in a hard edge. Grow the canvas by the overspill and shift the
  // node into the middle of it; the compositor draws the sprite back at the
  // negative offset. It is a whole number, so the pixels land where they would
  // without it, and zero for every element that stays inside its box.
  const pad = spriteOverspill(el);
  // Repositioning goes through the capture's `style` option, applied to the
  // CLONE. The live node used to be moved to the pad origin with its transform
  // stripped for the whole async capture, which visibly displaced the element
  // on the canvas per sprite and left it misplaced if a capture threw.
  const dataUrl = await captureNodeToPng(node, {
    width: Math.max(1, Math.round(boxW + pad * 2)),
    height: Math.max(1, Math.round(boxH + pad * 2)),
    pixelRatio: 1,
    // cacheBust would append a unique query to every fetched resource,
    // defeating the browser cache across dozens of captures.
    cacheBust: false,
    fontEmbedCSS: spriteFontEmbedCSS,
    filter: extraFilter ? (n: Node) => SPRITE_FILTER(n) && extraFilter(n) : SPRITE_FILTER,
    style: {
      // html-to-image copies the live element's computed style onto the
      // clone, logical insets included (inset-block-start and the other
      // three), and those hold the element's board position. Chromium and
      // WebKit both serialize the clone's style with `inset-block` and
      // `inset-inline` after the physical `inset`, so when they parse the
      // capture's SVG, those override left and top and the element lands
      // outside its own sprite. An empty string removes a declaration, which
      // leaves the physical insets set here as the only ones. Giving the
      // logical insets the pad instead would break a right-to-left wrapper,
      // where inset-inline-start is the right edge.
      left: `${pad}px`,
      top: `${pad}px`,
      right: 'auto',
      bottom: 'auto',
      insetBlockStart: '',
      insetBlockEnd: '',
      insetInlineStart: '',
      insetInlineEnd: '',
      // The element's own size. html-to-image sizes the clone's root to the
      // whole padded canvas, and in a right-to-left wrapper, where content
      // sits against the right edge, that would shift it across by twice the
      // pad. The logical sizes it copies already hold these numbers.
      width: `${boxW}px`,
      height: `${boxH}px`,
      transform: 'none',
    },
  });
  return { image: await dataUrlToImage(dataUrl), pad };
}

/**
 * How far past its own box an element paints, in artboard px: its shadow,
 * blur and text outline, composed the way elementStyle.ts and textOutline.ts
 * compose them, and for text the room any letter can need past its line
 * (letterRoom). The room is generous and only makes the picture bigger: which
 * artboards draw a copy of an element continuing across an edge, and so get
 * a video of their own, is paintRect's to decide.
 */
const spriteOverspill = (el: ArtboardElement) =>
  paintOverspill(el) + (el.type === 'text' ? Math.ceil(letterRoom(el) * (el.scale || 1)) : 0);

/**
 * Notch / island / punch-hole alone on transparency. The recording must sit
 * UNDER the cutout but OVER the frame's screen, and the frame's own
 * background paints behind the screen inset, so a "transparent screen" chrome
 * capture cannot work — instead the full chrome goes under the video and this
 * overlay goes on top. Ancestors are kept for layout but stripped of their
 * backgrounds; only the tagged notch div paints.
 */
async function captureNotchOverlay(
  root: HTMLElement,
  el: VideoDeviceElementProps
): Promise<Sprite | null> {
  const node = elementNode(root, el.id);
  if (!node) return null;
  const notch = node.querySelector('[data-device-notch]') as HTMLElement | null;
  if (!notch) return null;
  const frameDiv = node.querySelector(`[data-device-frame="${el.id}"]`) as HTMLElement | null;
  const screenDiv = node.querySelector(`[data-device-screen="${el.id}"]`) as HTMLElement | null;
  const prevFrame = frameDiv
    ? { background: frameDiv.style.backgroundColor, shadow: frameDiv.style.boxShadow, border: frameDiv.style.border }
    : null;
  const prevScreen = screenDiv?.style.backgroundColor;
  if (frameDiv) {
    frameDiv.style.backgroundColor = 'transparent';
    frameDiv.style.boxShadow = 'none';
    frameDiv.style.border = 'none';
  }
  if (screenDiv) screenDiv.style.backgroundColor = 'transparent';
  try {
    return await captureSprite(root, el, (n) => {
      if (!(n instanceof Element)) return true; // keep text nodes etc.
      return n === notch || n.contains(notch) || notch.contains(n);
    });
  } finally {
    if (frameDiv && prevFrame) {
      frameDiv.style.backgroundColor = prevFrame.background;
      frameDiv.style.boxShadow = prevFrame.shadow;
      frameDiv.style.border = prevFrame.border;
    }
    if (screenDiv && prevScreen !== undefined) screenDiv.style.backgroundColor = prevScreen;
  }
}

async function loadVideoSource(
  el: { mediaId?: string; videoSrc?: string },
  trimStart: number | undefined,
  trimEnd: number | undefined
): Promise<VideoSource | null> {
  let url: string | null = null;
  if (el.mediaId) url = await getMediaUrl(el.mediaId);
  else if (el.videoSrc) url = withBasePath(el.videoSrc);
  if (!url) return null;
  const video = document.createElement('video');
  video.muted = true;
  video.preload = 'auto';
  video.src = url;
  await new Promise<void>((resolve, reject) => {
    video.onloadedmetadata = () => resolve();
    video.onerror = () => reject(new Error('A recording failed to load for export.'));
  });
  // A browser's own recording does not say how long it is (settleDuration).
  // Taken as 0, every frame of the export showed its first picture.
  const duration = await settleDuration(video);
  const start = Math.max(0, trimStart ?? 0);
  // A length still unknown plays on to the end of the export.
  const stop = Math.min(duration || Infinity, trimEnd ?? (duration || Infinity));
  return { video, trimStart: start, trimEnd: Math.max(start, stop) };
}

async function seekVideo(video: HTMLVideoElement, t: number): Promise<void> {
  const max = Math.max(0, (video.duration || 0) - 0.001);
  const target = Math.min(Math.max(t, 0), max);
  if (Math.abs(video.currentTime - target) < 1 / 240 && video.readyState >= 2) return;
  await new Promise<void>((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      video.removeEventListener('seeked', finish);
      clearTimeout(timer);
      resolve();
    };
    // Seeks can silently never fire on some containers; a stale frame beats a
    // hung export.
    const timer = setTimeout(finish, 1000);
    video.addEventListener('seeked', finish);
    video.currentTime = target;
  });
}

/**
 * How far into an output frame a recording is read, as a share of the frame.
 * A quarter lands inside the recording's own frame for a 30 or 60 frames a
 * second recording, clear of both edges. The store listing's still frames
 * read their recording the same way (useTimelineVideo.ts).
 */
const RECORDING_FRAME_OFFSET = 0.25;

/** Source-local playback time for output time `t`: trims, then holds the last frame. */
function sourceTimeAt(source: VideoSource, t: number): number {
  const playable = Math.max(0, source.trimEnd - source.trimStart);
  return source.trimStart + Math.min(t, playable);
}

// ---------------------------------------------------------------------------
// Canvas drawing helpers (all in artboard space; ctx is pre-scaled).

export function roundRectPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number, rBottom = r) {
  let radius = Math.max(0, Math.min(r, w / 2, h / 2));
  let bottom = radius;
  if (rBottom !== r) {
    radius = Math.max(0, r);
    bottom = Math.max(0, rBottom);
    const widest = Math.max(radius, bottom);
    const widthScale = widest > 0 ? w / (2 * widest) : 1;
    const heightScale = radius + bottom > 0 ? h / (radius + bottom) : 1;
    const factor = Math.max(0, Math.min(1, widthScale, heightScale));
    radius *= factor;
    bottom *= factor;
  }
  ctx.beginPath();
  if (typeof ctx.roundRect === 'function') {
    ctx.roundRect(x, y, w, h, bottom === radius ? radius : [radius, radius, bottom, bottom]);
    return;
  }
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, bottom);
  ctx.arcTo(x, y + h, x, y, bottom);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

export function drawFitted(
  ctx: CanvasRenderingContext2D,
  video: HTMLVideoElement | HTMLImageElement,
  x: number,
  y: number,
  w: number,
  h: number,
  fit: 'contain' | 'cover' | 'fill',
  radius: number,
  radiusBottom = radius
) {
  ctx.save();
  roundRectPath(ctx, x, y, w, h, radius, radiusBottom);
  ctx.clip();
  const isVideo = video instanceof HTMLVideoElement;
  const vw = isVideo ? video.videoWidth : video.naturalWidth;
  const vh = isVideo ? video.videoHeight : video.naturalHeight;
  if (!vw || !vh || fit === 'fill') {
    ctx.drawImage(video, x, y, w, h);
  } else {
    const scale = fit === 'cover' ? Math.max(w / vw, h / vh) : Math.min(w / vw, h / vh);
    const dw = vw * scale;
    const dh = vh * scale;
    ctx.drawImage(video, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
  }
  ctx.restore();
}

/** A colour the canvas understands, as red, green, blue (0 to 255) and alpha (0 to 1); null for one it doesn't. */
function canvasColour(ctx: CanvasRenderingContext2D, colour: string): [number, number, number, number] | null {
  // A colour the canvas can't read leaves fillStyle as it was.
  for (const before of ['#010203', '#040506']) {
    ctx.fillStyle = before;
    ctx.fillStyle = colour;
    const read = String(ctx.fillStyle);
    if (read === before) continue;
    const hex = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(read);
    if (hex) return [parseInt(hex[1], 16), parseInt(hex[2], 16), parseInt(hex[3], 16), 1];
    const rgba = /^rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?\)$/.exec(read);
    return rgba ? [Number(rgba[1]), Number(rgba[2]), Number(rgba[3]), rgba[4] === undefined ? 1 : Number(rgba[4])] : null;
  }
  return null;
}

/**
 * Stops for a canvas gradient from `from` to `to` that comes out as CSS draws
 * the same gradient on the board and in the PNG. CSS mixes the colours with
 * their alpha applied first; a canvas mixes them as written, so a red to
 * `transparent` gradient (black with no alpha) went through dark red in the
 * video and stayed light in the PNG. Mixed the CSS way at 32 steps, the canvas
 * comes within a unit of it.
 */
function cssGradientStops(ctx: CanvasRenderingContext2D, from: string, to: string): Array<[number, string]> {
  const a = canvasColour(ctx, from);
  const b = canvasColour(ctx, to);
  if (!a || !b) return [[0, from], [1, to]];
  const steps = 32;
  const stops: Array<[number, string]> = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const alpha = a[3] + (b[3] - a[3]) * t;
    const channel = (k: number) => {
      const mixed = a[k] * a[3] + (b[k] * b[3] - a[k] * a[3]) * t;
      return alpha > 0 ? Math.round(mixed / alpha) : 0;
    };
    stops.push([t, `rgba(${channel(0)}, ${channel(1)}, ${channel(2)}, ${alpha})`]);
  }
  return stops;
}

/**
 * The board's gradient as the browser paints it on the board and in the PNG,
 * drawn by its own CSS through an SVG image, once for the whole export. A
 * canvas gradient mixes colours its own way: with a Display-P3 or OKLCH stop,
 * which CSS mixes in another colour space, a see-through gradient came out
 * darker in the video than in the PNG. Null when there's no gradient, or when
 * the image can't be drawn and read back; the canvas gradient stands in then.
 */
async function cssGradientGround(ab: ArtboardState, board: HTMLElement | null): Promise<HTMLCanvasElement | null> {
  const { backgroundImage } = artboardPaint(ab);
  if (backgroundImage === 'none') return null;
  // The board's own values where it's on the page: a stop can be
  // `currentColor`, the board's text colour, which a gradient drawn on its own
  // took as black (near the first stop the PNG had 45, 41, 37 and the video
  // 8, 4, 0), and a custom property resolves only there.
  const style = board ? getComputedStyle(board) : null;
  const gradient = style && style.backgroundImage !== 'none' ? style.backgroundImage : backgroundImage;
  const width = Math.max(1, Math.round(ab.size.width));
  const height = Math.max(1, Math.round(ab.size.height));
  const attribute = (value: string) => value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  const colour = style?.color ? `color:${attribute(style.color)};` : '';
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">` +
    `<foreignObject x="0" y="0" width="100%" height="100%">` +
    `<div xmlns="http://www.w3.org/1999/xhtml" style="width:${width}px;height:${height}px;${colour}background-image:${attribute(gradient)}"></div>` +
    `</foreignObject></svg>`;
  try {
    const image = new Image();
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) return null;
    context.drawImage(image, 0, 0, width, height);
    // Throws where the image left the canvas unreadable, which a video frame can't be built from.
    context.getImageData(0, 0, 1, 1);
    return canvas;
  } catch (error) {
    console.warn("Couldn't draw the board's gradient as CSS does; the video mixes it itself", error);
    return null;
  }
}

/**
 * A solid board's colour as the board on the page has it, computed: a canvas
 * takes `currentColor` as black, where the board and its PNG show its text
 * colour (38, 38, 38 against the video's 0, 0, 0). Null for a gradient, or
 * with the board not on the page.
 */
function solidGround(ab: ArtboardState, board: HTMLElement | null): string | null {
  if (ab.backgroundType === 'gradient' || !board) return null;
  return getComputedStyle(board).backgroundColor || null;
}

function drawArtboardBackground(
  ctx: CanvasRenderingContext2D,
  ab: ArtboardState,
  backgroundImage: HTMLImageElement | null,
  ground: HTMLCanvasElement | null = null,
  groundColour: string | null = null
) {
  ctx.save();
  // Under the board's own colour, so a see-through one comes out as the PNG
  // export and the editor show it rather than over the black frame.
  ctx.fillStyle = ARTBOARD_BACKING;
  ctx.fillRect(0, 0, ab.size.width, ab.size.height);
  if (ground) {
    ctx.drawImage(ground, 0, 0, ab.size.width, ab.size.height);
  } else if (ab.backgroundType === 'gradient') {
    // Normalised, so a half-filled gradient paints here exactly as it does on
    // the canvas instead of throwing off the colour stops.
    const { color1, color2, angle } = normalizeGradient(ab.backgroundGradient);
    // CSS angle: 0deg points up, 90deg right. Compute the gradient line
    // through the artboard center at that bearing.
    const rad = ((angle - 90) * Math.PI) / 180;
    const cx = ab.size.width / 2;
    const cy = ab.size.height / 2;
    const half =
      (Math.abs(ab.size.width * Math.cos(rad)) + Math.abs(ab.size.height * Math.sin(rad))) / 2;
    const grad = ctx.createLinearGradient(
      cx - Math.cos(rad) * half,
      cy - Math.sin(rad) * half,
      cx + Math.cos(rad) * half,
      cy + Math.sin(rad) * half
    );
    for (const [offset, colour] of cssGradientStops(ctx, color1, color2)) grad.addColorStop(offset, colour);
    ctx.fillStyle = grad;
  } else if (groundColour) {
    ctx.fillStyle = groundColour;
  } else {
    const bg = ab.backgroundColor;
    ctx.fillStyle = !bg || bg.toLowerCase().includes('var(') ? '#FFFFFF' : bg;
  }
  // The gradient drawn as CSS does is the ground already.
  if (!ground) ctx.fillRect(0, 0, ab.size.width, ab.size.height);
  // The picture goes OVER the ground, exactly as CSS paints background-image
  // over background-color, so a contained fit letterboxes onto the colour
  // instead of onto black. Mirrors ArtboardBackgroundImage: the box is the
  // whole span when the board is one slice of it, and the canvas clips.
  if (backgroundImage) {
    const { left, width, height } = artboardBackgroundImageBox(ab);
    // Clipped to the board the way the DOM clips it, so a slice cannot paint
    // past its own board's edge.
    ctx.beginPath();
    ctx.rect(0, 0, ab.size.width, ab.size.height);
    ctx.clip();
    drawFitted(
      ctx,
      backgroundImage,
      left,
      0,
      width,
      height,
      ab.backgroundImageFit || 'cover',
      0
    );
    // The scrim, over the picture and under every element: the same board wide
    // fill ArtboardBackgroundImage lays down, so the MP4 matches the canvas.
    const tint = imageTint(ab.backgroundImageTintColor, ab.backgroundImageTintOpacity);
    if (tint) {
      // globalAlpha, not an rgba() string: CSS opacity MULTIPLIES whatever
      // alpha the colour already carries, and this does the same without
      // having to parse every colour syntax.
      ctx.globalAlpha *= tint.opacity;
      ctx.fillStyle = tint.color;
      ctx.fillRect(0, 0, ab.size.width, ab.size.height);
    }
  }
  ctx.restore();
}

// Apply position/rotation/scale plus the animation state, then draw within the
// element's unrotated box.
function withElementTransform(
  ctx: CanvasRenderingContext2D,
  el: ArtboardElement,
  t: number,
  slideDistance: number,
  draw: (boxW: number, boxH: number) => void
) {
  const anim = animationStateAt(el.animation, t, slideDistance);
  if (!anim.visible || anim.opacity <= 0) return;
  const boxW = el.size.width * (el.scale || 1);
  const boxH = el.size.height * (el.scale || 1);
  ctx.save();
  ctx.globalAlpha *= anim.opacity;
  ctx.translate(el.position.x + boxW / 2 + anim.dx, el.position.y + boxH / 2 + anim.dy);
  if (el.rotation) ctx.rotate((el.rotation * Math.PI) / 180);
  if (anim.scale !== 1) ctx.scale(anim.scale, anim.scale);
  ctx.translate(-boxW / 2, -boxH / 2);
  draw(boxW, boxH);
  ctx.restore();
}

// Also importable from here, beside the drawing code that uses it.
export { deviceScreenRectLocal };

// ---------------------------------------------------------------------------
// Encoder

const H264_CODEC_CANDIDATES = [
  'avc1.640033', // High 5.1
  'avc1.64002A', // High 4.2 (60fps at preview sizes)
  'avc1.640028', // High 4.0 (Apple's stated preview profile ceiling)
  'avc1.4D0028', // Main 4.0
  'avc1.42E01F', // Constrained Baseline 3.1
];

/**
 * Apple names High Profile 4.0 for App Previews, so a store upload asks for
 * that first and falls back down, not up.
 */
const H264_STORE_CODEC_CANDIDATES = [
  'avc1.640028', // High 4.0
  'avc1.4D0028', // Main 4.0
  'avc1.42E01F', // Constrained Baseline 3.1
];

/**
 * Level 4.0 holds 8192 macroblocks per frame, which covers every preview size
 * except the Apple Vision Pro's 3840x2160 (32400 of them). Apple's profile line
 * is a floor on quality, not a reason to refuse to encode, so an output that
 * does not fit leads with 5.1 instead.
 */
const H264_LEVEL_40_MACROBLOCKS = 8192;

function storeCodecCandidatesFor(width: number, height: number): string[] {
  const macroblocks = Math.ceil(width / 16) * Math.ceil(height / 16);
  return macroblocks > H264_LEVEL_40_MACROBLOCKS
    ? ['avc1.640033', ...H264_STORE_CODEC_CANDIDATES] // High 5.1 first
    : H264_STORE_CODEC_CANDIDATES;
}

async function pickEncoderConfig(
  width: number,
  height: number,
  fps: number,
  bitrate: number,
  candidates: string[] = H264_CODEC_CANDIDATES
): Promise<VideoEncoderConfig> {
  if (typeof VideoEncoder === 'undefined') {
    throw new Error('This browser has no WebCodecs video encoder. Use the desktop app, Chrome or Edge.');
  }
  for (const codec of candidates) {
    const config: VideoEncoderConfig = {
      codec,
      width,
      height,
      bitrate,
      framerate: fps,
      latencyMode: 'quality',
      avc: { format: 'avc' },
    };
    try {
      const support = await VideoEncoder.isConfigSupported(config);
      if (support.supported) return support.config ?? config;
    } catch {
      // try the next profile
    }
  }
  throw new Error('This browser cannot encode H.264 MP4. Use the desktop app, Chrome or Edge.');
}

function throwIfAborted(signal?: AbortSignal) {
  if (signal?.aborted) throw new DOMException('Video export cancelled', 'AbortError');
}

// ---------------------------------------------------------------------------

/**
 * Render one artboard to an MP4 blob. The artboard must be mounted on the
 * canvas (sprites capture from its live DOM).
 */
export async function exportArtboardVideo(
  artboard: ArtboardState,
  settings: VideoExportSettings
): Promise<Blob> {
  const { durationSeconds, onProgress, signal } = settings;
  // Apple's ceiling for an App Preview. Clamping beats encoding at 60 and
  // having the transcode reject it four minutes after the upload.
  const fps = settings.forStoreUpload ? Math.min(settings.fps, 30) : settings.fps;
  // Apple asks for 256 kbps AAC on a preview; everything else keeps the
  // smaller track, which is plenty for an ad or a website loop.
  const audioBitrate = settings.forStoreUpload ? 256_000 : 128_000;
  const outW = Math.max(2, Math.floor(settings.width / 2) * 2);
  const outH = Math.max(2, Math.floor(settings.height / 2) * 2);
  const bitrate = settings.bitrate ?? 12_000_000;
  const totalFrames = Math.max(1, Math.round(durationSeconds * fps));

  const root = document.querySelector(`[data-artboard-dom-id="${artboard.id}"]`) as HTMLElement | null;
  if (!root && !settings.rawRecordingOnly) {
    throw new Error('The artboard is not on the canvas.');
  }

  onProgress?.(0, totalFrames);

  // ---- Build the layer plan ----
  const layers: Layer[] = [];
  // Recordings whose own sound is kept, read from the ORIGINAL element: the
  // store-safe layers below are synthetic copies without keepAudio.
  const recordingSounds: RecordingSound[] = [];
  const keepSound = (el: VideoElementProps | VideoDeviceElementProps, source: VideoSource) => {
    if (el.keepAudio) recordingSounds.push({ el, trimStart: source.trimStart, trimEnd: source.trimEnd });
  };
  // Let the 3D device renderers re-render supersampled, same as PNG export.
  window.dispatchEvent(new CustomEvent('artboard:export', { detail: { phase: 'begin' } }));
  await new Promise((resolve) => setTimeout(resolve, 100));
  if (root) await primeFontEmbedCSS(root);
  let backgroundImage: HTMLImageElement | null = null;
  let ground: HTMLCanvasElement | null = null;
  let groundColour: string | null = null;
  try {
    // Decoded once for the whole export: drawArtboardBackground runs per frame,
    // and an asset:<id> is a Dexie read. Inside the try because the media read
    // can reject, and the finally below is what takes the 3D renderers back out
    // of supersampled mode. A failure degrades to the board's ground colour,
    // except a template picture that can't load, which stops the export.
    if (!settings.rawRecordingOnly && artboard.backgroundImage) {
      backgroundImage = await loadPosterImage(artboard.backgroundImage);
    }
    if (!settings.rawRecordingOnly) {
      ground = await cssGradientGround(artboard, root);
      groundColour = solidGround(artboard, root);
    }
    if (settings.rawRecordingOnly) {
      // The recording the cut plays and its own size, which the gesture
      // hints below move with (gestureOnStoreFootage).
      let played: { el: VideoElementProps | VideoDeviceElementProps; shape?: { width: number; height: number } } | null = null;
      const shapeOf = (width: number, height: number) => (width > 0 && height > 0 ? { width, height } : undefined);
      // The recording fills what the video shows of the board, and nothing
      // more: filled to the board first, a recording already the video's
      // shape on a board of another shape would lose its edges twice.
      const output = { width: outW, height: outH };
      const part = shownPart(artboard.size, output);
      const fullBleed = { position: { x: part.x, y: part.y }, size: { width: part.width, height: part.height } };
      // First recording only, full-bleed. Guideline-2.3.4-safe output.
      for (const el of artboard.elements) {
        // A recording hidden in the Layers panel is not the one to export.
        if (el.hidden) continue;
        if (el.type === 'video' && (el.mediaId || el.videoSrc)) {
          const source = await loadVideoSource(el, el.trimStart, el.trimEnd);
          if (source) {
            layers.push({ kind: 'video', el: { ...el, ...fullBleed, scale: 1, rotation: 0, borderRadius: 0, objectFit: 'cover', animation: undefined }, source });
            keepSound(el, source);
            played = { el, shape: shapeOf(source.video.videoWidth, source.video.videoHeight) };
            break;
          }
        }
        if (el.type === 'video-device' && (el.mediaId || el.videoSrc)) {
          const source = await loadVideoSource(
            { mediaId: el.mediaId, videoSrc: el.videoSrc },
            el.trimStart,
            el.trimEnd
          );
          if (source) {
            const full: VideoElementProps = {
              id: `${el.id}_raw`, type: 'video', ...fullBleed,
              rotation: 0, scale: 1, objectFit: 'cover',
            };
            layers.push({ kind: 'video', el: full, source });
            keepSound(el, source);
            played = { el, shape: shapeOf(source.video.videoWidth, source.video.videoHeight) };
            break;
          }
        }
      }
      if (layers.length === 0 && settings.allowPosterFallback) {
        // No capture yet. Stand the mockup's poster in for it so the overlays
        // can be proofed in the shape the store cut will actually take.
        for (const el of artboard.elements) {
          if (el.hidden || el.type !== 'video-device' || !el.posterSrc) continue;
          const image = await loadPosterImage(el.posterSrc);
          if (!image) continue;
          layers.push({
            kind: 'still',
            el: {
              id: `${el.id}_poster`, type: 'video', ...fullBleed,
              rotation: 0, scale: 1, objectFit: 'cover',
            },
            image,
          });
          played = { el, shape: shapeOf(image.naturalWidth, image.naturalHeight) };
          break;
        }
      }
      if (layers.length === 0) {
        throw new Error(
          settings.allowPosterFallback
            ? 'This artboard has no screen recording and no poster to stand in for one.'
            : 'No screen recording found on this artboard.'
        );
      }
      if (settings.keepOverlays) {
        // Explanatory overlays only: text and gesture hints, in canvas order,
        // over the full-bleed footage. Frames, backgrounds and decorative
        // artwork stay out — those are what make a preview "not a screen
        // capture" and get it rejected.
        for (const el of artboard.elements) {
          throwIfAborted(signal);
          if (el.hidden) continue;
          if (el.type === 'gesture') {
            // On the same spot of the app as on the board, where the recording fills the frame.
            layers.push({
              kind: 'gesture',
              el: played ? gestureOnStoreFootage(el, played.el, artboard.size, played.shape, output) : el,
            });
            continue;
          }
          if (el.type !== 'text') continue;
          const sprite = await captureSprite(root!, el);
          if (sprite) layers.push({ kind: 'sprite', el, sprite });
        }
      }
    } else {
      for (const painted of paintLayers(artboard.elements, settings.spill)) {
        throwIfAborted(signal);
        const el = painted.element;
        // A recording continuing onto this board from a neighbour is seen
        // here, but its sound belongs to the board it lives on.
        const keepLayerSound = painted.kind === 'own' ? keepSound : () => {};
        // And it slides as far as its own artboard makes it, so both halves
        // of it move together however tall each artboard is.
        const slide = painted.kind === 'span' ? slideDistanceFor(painted.copy.sourceSize.height) : undefined;
        const push = (layer: Layer) => layers.push(slide === undefined ? layer : { ...layer, slide });
        if (el.type === 'video' && (el.mediaId || el.videoSrc)) {
          const source = await loadVideoSource(el, el.trimStart, el.trimEnd);
          if (source) {
            push({ kind: 'video', el, source });
            keepLayerSound(el, source);
            continue;
          }
          // Missing media row: fall through to a static sprite (placeholder).
        }
        if (el.type === 'video-device' && (el.mediaId || el.videoSrc)) {
          const source = await loadVideoSource(
            { mediaId: el.mediaId, videoSrc: el.videoSrc },
            el.trimStart,
            el.trimEnd
          );
          if (source) {
            const chrome = await captureSprite(root!, el);
            if (chrome) {
              const notch = await captureNotchOverlay(root!, el);
              push({ kind: 'device-video', el, source, chrome, notch, screen: deviceScreenRectLocal(el) });
              keepLayerSound(el, source);
              continue;
            }
          }
          // Recording missing from this browser's media store: fall through to
          // a static sprite so the phone (and its poster) still renders.
        }
        if (el.type === 'gesture') {
          push({ kind: 'gesture', el });
          continue;
        }
        // Heard, not seen: mixed into the audio track below.
        if (el.type === 'audio') continue;
        const sprite = await captureSprite(root!, el);
        if (sprite) push({ kind: 'sprite', el, sprite });
      }
    }
  } finally {
    window.dispatchEvent(new CustomEvent('artboard:export', { detail: { phase: 'end' } }));
  }

  // ---- Encoder + muxer ----
  const config = await pickEncoderConfig(
    outW,
    outH,
    fps,
    bitrate,
    settings.forStoreUpload ? storeCodecCandidatesFor(outW, outH) : undefined
  );
  // App Store Connect refuses a preview with no audio track, so the file gets
  // one: the sound layers and kept recording sound mixed down, or silence.
  // Encoding is best-effort: if
  // this browser has no AudioEncoder (older WebViews), the export still
  // produces a valid video-only MP4 rather than failing. A sound that will not
  // decode does fail it, with the file's name.
  const soundLayers = artboard.elements.filter((el): el is AudioElementProps => el.type === 'audio');
  const mix = await mixAudio(soundLayers, recordingSounds, durationSeconds);
  const audio = await createAudioTrack(durationSeconds, mix, audioBitrate);
  const muxer = new Muxer({
    target: new ArrayBufferTarget(),
    video: { codec: 'avc', width: outW, height: outH },
    ...(audio
      ? { audio: { codec: 'aac', numberOfChannels: AUDIO_CHANNELS, sampleRate: AUDIO_SAMPLE_RATE } }
      : {}),
    fastStart: 'in-memory',
    firstTimestampBehavior: 'offset',
  });
  let encoderError: Error | null = null;
  const encoder = new VideoEncoder({
    output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
    error: (e) => {
      encoderError = e instanceof Error ? e : new Error(String(e));
    },
  });
  encoder.configure(config);

  // Encode the audio up front: it is a few hundred KB and keeps the frame loop
  // below untouched.
  const audioDone = audio ? audio.encodeInto(muxer) : Promise.resolve();

  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Could not create a drawing context.');

  // Artboard -> output mapping: cover + center so a 1290x2796 board still
  // fills an 886x1920 export edge to edge.
  const coverScale = Math.max(outW / artboard.size.width, outH / artboard.size.height);
  const offsetX = (outW - artboard.size.width * coverScale) / 2;
  const offsetY = (outH - artboard.size.height * coverScale) / 2;
  const slideDistance = slideDistanceFor(artboard.size.height);

  try {
    for (let i = 0; i < totalFrames; i++) {
      throwIfAborted(signal);
      if (encoderError) throw encoderError;
      const t = i / fps;

      // Seek every video to its frame before drawing, a quarter of a frame
      // in. At the frame's exact start, rounding in the recording's own
      // timestamps can hand back the frame before, which shows some frames
      // twice and skips others.
      for (const layer of layers) {
        if (layer.kind === 'video' || layer.kind === 'device-video') {
          await seekVideo(layer.source.video, sourceTimeAt(layer.source, t + RECORDING_FRAME_OFFSET / fps));
        }
      }

      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = 1;
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, outW, outH);
      ctx.setTransform(coverScale, 0, 0, coverScale, offsetX, offsetY);

      if (!settings.rawRecordingOnly) drawArtboardBackground(ctx, artboard, backgroundImage, ground, groundColour);

      for (const layer of layers) {
        const slide = layer.slide ?? slideDistance;
        switch (layer.kind) {
          case 'sprite':
            withElementTransform(ctx, layer.el, t, slide, (boxW, boxH) => {
              drawSprite(ctx, layer.sprite, boxW, boxH);
            });
            break;
          case 'still':
            withElementTransform(ctx, layer.el, t, slide, (boxW, boxH) => {
              drawFitted(ctx, layer.image, 0, 0, boxW, boxH, 'cover', 0);
            });
            break;
          case 'video':
            withElementTransform(ctx, layer.el, t, slide, (boxW, boxH) => {
              ctx.globalAlpha *= layer.el.opacity ?? 1;
              drawFitted(
                ctx,
                layer.source.video,
                0,
                0,
                boxW,
                boxH,
                layer.el.objectFit || 'cover',
                layer.el.borderRadius || 0
              );
            });
            break;
          case 'device-video':
            withElementTransform(ctx, layer.el, t, slide, (boxW, boxH) => {
              const s = layer.screen;
              // Frame (black screen) first, recording clipped into the screen
              // rect over it, cutout back on top — same stack as the DOM.
              drawSprite(ctx, layer.chrome, boxW, boxH);
              drawFitted(
                ctx,
                layer.source.video,
                s.x,
                s.y,
                s.width,
                s.height,
                layer.el.objectFit || 'cover',
                s.radius,
                s.radiusBottom
              );
              if (layer.notch) drawSprite(ctx, layer.notch, boxW, boxH);
            });
            break;
          case 'gesture': {
            const phase = gesturePhaseAt(layer.el, t);
            if (phase !== null) {
              withElementTransform(ctx, layer.el, t, slide, (boxW, boxH) => {
                drawGesture(ctx, layer.el, { x: 0, y: 0, width: boxW, height: boxH }, phase);
              });
            }
            break;
          }
        }
      }

      const frame = new VideoFrame(canvas, {
        timestamp: Math.round((i * 1_000_000) / fps),
        duration: Math.round(1_000_000 / fps),
      });
      encoder.encode(frame, { keyFrame: i % (fps * 2) === 0 });
      frame.close();

      // Backpressure: don't let raw frames pile up in the encoder queue.
      while (encoder.encodeQueueSize > 4) {
        await new Promise((resolve) => setTimeout(resolve, 5));
        if (encoderError) throw encoderError;
      }

      onProgress?.(i + 1, totalFrames);
    }

    await encoder.flush();
    if (encoderError) throw encoderError;
    await audioDone;
    muxer.finalize();
  } finally {
    try {
      if (encoder.state !== 'closed') encoder.close();
    } catch {
      // already closed
    }
    for (const layer of layers) {
      if (layer.kind === 'video' || layer.kind === 'device-video') {
        layer.source.video.removeAttribute('src');
        layer.source.video.load();
      }
    }
  }

  const buffer = (muxer.target as ArrayBufferTarget).buffer;
  return new Blob([buffer], { type: 'video/mp4' });
}
