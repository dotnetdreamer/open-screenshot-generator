// Files in and out of the media library, in the browser.
//
// In: a picture or video the person adds is read for its size, length and
// a small thumbnail. Pictures that aren't JPG or PNG are turned into JPEGs,
// since most networks take nothing else, and pictures over the library's
// 8 MB are shrunk to fit rather than turned away.
//
// Out: before a post goes to a network, each picture gets the post's own edit
// (turn, flip, crop) and is turned into a type that network takes and shrunk
// under its limit (Bluesky refuses anything over 1,000,000 bytes). Videos go
// as they are: the browser can't re-encode them.

import { LIMITS, NETWORKS, formatBytes } from './networks';
import type { UploadFile } from './connectors/types';
import type { ImageEdit, MediaKind, NetworkId, PostMedia } from './types';

export class MediaError extends Error {}

const THUMB_SIDE = 360;

function loadImage(blob: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const image = new Image();
    image.onload = () => {
      URL.revokeObjectURL(url);
      resolve(image);
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new MediaError("That picture can't be read here. Use a JPG or PNG"));
    };
    image.src = url;
  });
}

function canvasBlob(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new MediaError("The picture couldn't be saved"))), type, quality);
  });
}

function drawScaled(source: CanvasImageSource, width: number, height: number, maxSide: number): HTMLCanvasElement {
  const scale = Math.min(1, maxSide / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const context = canvas.getContext('2d');
  if (!context) throw new MediaError("The picture couldn't be drawn");
  context.imageSmoothingQuality = 'high';
  context.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas;
}

export interface VideoInfo {
  width: number;
  height: number;
  /** Milliseconds. */
  duration: number;
}

/**
 * Resolves once the page can be seen. WebKit hands back blank frames from a
 * video while its page is hidden (another Space, a locked screen, a
 * minimised window), so frames are only read on screen.
 */
export function whenVisible(signal?: AbortSignal): Promise<void> {
  if (typeof document === 'undefined' || document.visibilityState !== 'hidden') return Promise.resolve();
  return new Promise((resolve, reject) => {
    const check = () => {
      if (document.visibilityState === 'hidden') return;
      document.removeEventListener('visibilitychange', check);
      signal?.removeEventListener('abort', stop);
      resolve();
    };
    const stop = () => {
      document.removeEventListener('visibilitychange', check);
      reject(new DOMException('Stopped', 'AbortError'));
    };
    document.addEventListener('visibilitychange', check);
    signal?.addEventListener('abort', stop, { once: true });
  });
}

/** A video's size and length, and a frame for its thumbnail. */
function readVideo(blob: Blob, at?: number): Promise<VideoInfo & { frame: HTMLCanvasElement | null }> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const video = document.createElement('video');
    video.preload = 'auto';
    video.muted = true;
    video.playsInline = true;
    let settled = false;
    const finish = (error: Error | null, frame: HTMLCanvasElement | null = null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const info = { width: video.videoWidth, height: video.videoHeight, duration: Number.isFinite(video.duration) ? Math.round(video.duration * 1000) : 0 };
      video.removeAttribute('src');
      video.load();
      URL.revokeObjectURL(url);
      if (error) reject(error);
      else resolve({ ...info, frame });
    };
    // Past this the file goes in without a thumbnail (the tile shows a film icon).
    const timer = setTimeout(() => finish(null), 15_000);
    let seekTo = 0;
    video.onloadedmetadata = () => {
      const duration = Number.isFinite(video.duration) ? video.duration : 0;
      seekTo = at !== undefined ? Math.min(Math.max(0, at / 1000), Math.max(0, duration - 0.05)) : Math.min(1, duration * 0.1);
    };
    // WebKit draws a blank frame for a seek made before there is picture data, and for any frame
    // while the page can't be seen, so the seek waits for both (measured in the desktop's WebKit).
    video.onloadeddata = () => void whenVisible().then(() => (video.currentTime = seekTo));
    video.onseeked = () => {
      // Hidden while it seeked: wait, and seek again for a frame that isn't blank.
      if (document.visibilityState === 'hidden') {
        void whenVisible().then(() => (video.currentTime = seekTo));
        return;
      }
      try {
        finish(null, video.videoWidth > 0 ? drawScaled(video, video.videoWidth, video.videoHeight, THUMB_SIDE) : null);
      } catch {
        finish(null);
      }
    };
    video.onerror = () => finish(new MediaError("That video can't be read here. Use an MP4 or MOV"));
    video.src = url;
  });
}

export interface LibraryFile {
  blob: Blob;
  name: string;
  kind: MediaKind;
  type: string;
  size: number;
  width: number;
  height: number;
  duration?: number;
  thumb: string;
}

const VIDEO_TYPES = ['video/mp4', 'video/quicktime'];

function kindOf(file: { type: string; name: string }): MediaKind | null {
  if (file.type.startsWith('image/')) return 'image';
  if (file.type.startsWith('video/')) return 'video';
  if (/\.(jpe?g|png|webp|gif|heic|heif)$/i.test(file.name)) return 'image';
  if (/\.(mp4|mov|m4v)$/i.test(file.name)) return 'video';
  return null;
}

/** Reads a file for the media library: the checks, the conversions and the thumbnail. */
export async function readLibraryFile(file: File | Blob, name: string): Promise<LibraryFile> {
  const kind = kindOf({ type: file.type, name });
  if (!kind) throw new MediaError(`${name} isn't a picture or a video`);
  if (kind === 'video') {
    const type = file.type || (/\.mov$/i.test(name) ? 'video/quicktime' : 'video/mp4');
    if (!VIDEO_TYPES.includes(type) && !/\.(mp4|mov|m4v)$/i.test(name)) throw new MediaError(`${name} is a kind of video most networks don't take. Use an MP4 or MOV`);
    if (file.size > LIMITS.libraryVideoBytes) throw new MediaError(`${name} is ${formatBytes(file.size)}. Videos can be up to ${formatBytes(LIMITS.libraryVideoBytes)}`);
    const info = await readVideo(file);
    if (!info.width || !info.height) throw new MediaError(`${name} can't be played here. Use an MP4 or MOV`);
    return {
      blob: file,
      name,
      kind,
      type: VIDEO_TYPES.includes(type) ? type : 'video/mp4',
      size: file.size,
      width: info.width,
      height: info.height,
      duration: info.duration,
      thumb: info.frame ? info.frame.toDataURL('image/jpeg', 0.8) : '',
    };
  }
  const image = await loadImage(file);
  let blob: Blob = file;
  let type = file.type || 'image/jpeg';
  if (type !== 'image/jpeg' && type !== 'image/png') {
    blob = await canvasBlob(drawScaled(image, image.naturalWidth, image.naturalHeight, 8192), 'image/jpeg', 0.92);
    type = 'image/jpeg';
  }
  if (blob.size > LIMITS.libraryImageBytes) {
    const fitted = await shrinkUnder(image, image.naturalWidth, image.naturalHeight, LIMITS.libraryImageBytes);
    blob = fitted;
    type = 'image/jpeg';
  }
  return {
    blob,
    name,
    kind,
    type,
    size: blob.size,
    width: image.naturalWidth,
    height: image.naturalHeight,
    thumb: drawScaled(image, image.naturalWidth, image.naturalHeight, THUMB_SIDE).toDataURL('image/jpeg', 0.8),
  };
}

/** A JPEG under `maxBytes`: quality first, then size. */
async function shrinkUnder(source: CanvasImageSource, width: number, height: number, maxBytes: number, maxSide = 8192): Promise<Blob> {
  let side = Math.min(maxSide, Math.max(width, height));
  for (let round = 0; round < 8; round += 1) {
    const canvas = drawScaled(source, width, height, side);
    for (const quality of [0.92, 0.85, 0.75]) {
      const blob = await canvasBlob(canvas, 'image/jpeg', quality);
      if (blob.size <= maxBytes) return blob;
    }
    side = Math.round(side * 0.8);
  }
  throw new MediaError(`The picture couldn't be made smaller than ${formatBytes(maxBytes)}`);
}

/** The picture with a post's own turn, flip and crop. */
export async function editedImage(blob: Blob, edit: ImageEdit | undefined, type: string): Promise<{ blob: Blob; width: number; height: number }> {
  const image = await loadImage(blob);
  if (!edit || (edit.rotate === 0 && !edit.flipX && !edit.flipY && !edit.crop)) return { blob, width: image.naturalWidth, height: image.naturalHeight };
  const turned = edit.rotate === 90 || edit.rotate === 270;
  const fullWidth = turned ? image.naturalHeight : image.naturalWidth;
  const fullHeight = turned ? image.naturalWidth : image.naturalHeight;
  const whole = document.createElement('canvas');
  whole.width = fullWidth;
  whole.height = fullHeight;
  const context = whole.getContext('2d');
  if (!context) throw new MediaError("The picture couldn't be drawn");
  context.translate(fullWidth / 2, fullHeight / 2);
  context.rotate((edit.rotate * Math.PI) / 180);
  context.scale(edit.flipX ? -1 : 1, edit.flipY ? -1 : 1);
  context.drawImage(image, -image.naturalWidth / 2, -image.naturalHeight / 2);
  let out = whole;
  if (edit.crop) {
    const x = Math.round(edit.crop.x * fullWidth);
    const y = Math.round(edit.crop.y * fullHeight);
    const width = Math.max(1, Math.round(edit.crop.width * fullWidth));
    const height = Math.max(1, Math.round(edit.crop.height * fullHeight));
    out = document.createElement('canvas');
    out.width = width;
    out.height = height;
    out.getContext('2d')?.drawImage(whole, x, y, width, height, 0, 0, width, height);
  }
  const outType = type === 'image/png' ? 'image/png' : 'image/jpeg';
  return { blob: await canvasBlob(out, outType, 0.92), width: out.width, height: out.height };
}

/** A picture's size after an edit, without drawing it: what the post form's checks need. */
export function editedSize(width: number, height: number, edit: ImageEdit | undefined): { width: number; height: number } {
  if (!edit) return { width, height };
  const turned = edit.rotate === 90 || edit.rotate === 270;
  const fullWidth = turned ? height : width;
  const fullHeight = turned ? width : height;
  if (!edit.crop) return { width: fullWidth, height: fullHeight };
  return { width: Math.max(1, Math.round(edit.crop.width * fullWidth)), height: Math.max(1, Math.round(edit.crop.height * fullHeight)) };
}

export interface SourceFile {
  name: string;
  kind: MediaKind;
  type: string;
  width: number;
  height: number;
  duration?: number;
  blob: Blob;
}

/** The files for one network, edited, converted and shrunk to what it takes. */
export async function filesForNetwork(network: NetworkId, items: Array<{ source: SourceFile; media: PostMedia }>): Promise<UploadFile[]> {
  const rules = NETWORKS[network];
  const out: UploadFile[] = [];
  for (const { source, media } of items) {
    if (source.kind === 'video') {
      out.push({ blob: source.blob, type: source.type, name: source.name, kind: 'video', width: source.width, height: source.height, duration: source.duration, coverAt: media.coverAt, alt: media.alt });
      continue;
    }
    const edited = await editedImage(source.blob, media.edit, source.type);
    let blob = edited.blob;
    let type = blob.type || source.type;
    if (!rules.imageTypes.includes(type) || blob.size > rules.imageMaxBytes) {
      const image = await loadImage(blob);
      blob = await shrinkUnder(image, image.naturalWidth, image.naturalHeight, rules.imageMaxBytes, network === 'bluesky' ? 2000 : 8192);
      type = 'image/jpeg';
    }
    out.push({ blob, type, name: source.name, kind: 'image', width: edited.width, height: edited.height, alt: media.alt });
  }
  return out;
}

/** A video frame as a JPEG data URL, for picking a cover. */
export async function videoFrame(blob: Blob, at: number): Promise<string> {
  const info = await readVideo(blob, at);
  return info.frame ? info.frame.toDataURL('image/jpeg', 0.85) : '';
}
