// Blob storage for large media behind the App Preview video feature and, since
// the issue #19 memory work, uploaded images too. Blobs live in the Dexie
// `media` table; elements store only a reference (video: a `mediaId` field,
// images: an `asset:<id>` string in their src prop). This module owns the
// id -> objectURL cache so every consumer (canvas <video>/<img>, the export
// engine) shares one URL per asset instead of leaking a new objectURL per
// render.

import { useEffect, useState, useSyncExternalStore } from 'react';
import { db } from '@/database';
import { writeForCall, type McpCall } from '@/lib/mcp/call';

/**
 * Prefix that marks an element image source (imageSrc, screenshotSrc,
 * customFrameSrc, posterSrc) as a reference into the media table instead of a
 * URL that carries the bytes itself. Same scheme the MCP upload_asset tool
 * hands out, so an agent-supplied ref and an editor upload are the same thing.
 */
export const ASSET_REF_PREFIX = 'asset:';

/** True for a string that references the media table rather than holding image data. */
export function isAssetRef(value: unknown): value is string {
  return typeof value === 'string' && value.trim().startsWith(ASSET_REF_PREFIX);
}

/** The media-table row id inside an `asset:<id>` reference. */
export function assetIdFromRef(ref: string): string {
  return ref.trim().slice(ASSET_REF_PREFIX.length);
}

export interface MediaAsset {
  id: string;
  blob: Blob;
  name: string;
  mimeType: string;
  width?: number;
  height?: number;
  duration?: number; // seconds
  createdAt: Date;
}

/**
 * The blob, with the row's type when the blob has none. A blob: URL or a data
 * URL takes its type from the blob, and an SVG with no type draws nothing (a
 * PNG still draws: browsers tell it by its bytes). Projects the desktop app
 * opened from Google Drive were stored with such blobs, because its downloads
 * came back with no type until desktopFetch.ts kept it. Opening a project
 * again keeps the rows it has, so they are fixed here, where they are read.
 */
export function typedBlob(blob: Blob, mimeType: string | undefined): Blob {
  return blob.type || !mimeType ? blob : blob.slice(0, blob.size, mimeType);
}

export interface VideoProbeResult {
  width: number;
  height: number;
  duration: number; // seconds
}

const urlCache = new Map<string, string>();

/**
 * Rows can now appear from somewhere other than a user action.
 *
 * A live editing session pulls down the blobs a peer's document references (see
 * lib/collab/session.ts), which lands a row for an id something on screen is
 * ALREADY showing as missing. `useMediaUrl` resolves once per id, so without a
 * nudge that element stays blank until the next unrelated re-render. This is
 * the nudge: one counter, and every resolver re-runs.
 */
let mediaRevision = 0;
const mediaListeners = new Set<() => void>();

/** Tell every mounted resolver that the media table has changed underneath it. */
export function notifyMediaChanged(): void {
  mediaRevision += 1;
  mediaListeners.forEach((listener) => listener());
}

/** Bumped whenever rows land from somewhere other than a user action. */
export function getMediaRevision(): number {
  return mediaRevision;
}

export function subscribeMedia(listener: () => void): () => void {
  mediaListeners.add(listener);
  return () => {
    mediaListeners.delete(listener);
  };
}

/**
 * How long a loaded recording or sound runs, in seconds, or 0 when the
 * browser cannot tell.
 *
 * A recording made in a browser (MediaRecorder) does not write its length
 * into the file, and the element says Infinity until it has read to the end.
 * Sent far past the end, it reads there and learns the length. Taken as 0, a
 * sound had no place on the timeline (audioClipRange) and never played, and a
 * video had a 0.1 second clip and exported as one still picture.
 *
 * Leaves the element at its end. A file that never says, or fails on the way,
 * comes back as 0, after five seconds at most.
 */
export function settleDuration(media: HTMLMediaElement): Promise<number> {
  if (Number.isFinite(media.duration)) return Promise.resolve(media.duration);
  return new Promise((resolve) => {
    const finish = () => {
      window.clearTimeout(timer);
      media.removeEventListener('durationchange', settled);
      media.removeEventListener('error', finish);
      resolve(Number.isFinite(media.duration) ? media.duration : 0);
    };
    const settled = () => {
      if (Number.isFinite(media.duration)) finish();
    };
    const timer = window.setTimeout(finish, 5000);
    media.addEventListener('durationchange', settled);
    media.addEventListener('error', finish);
    media.currentTime = Number.MAX_SAFE_INTEGER;
  });
}

/** Read a video blob's dimensions and duration via a throwaway <video>. */
export function probeVideoBlob(blob: Blob): Promise<VideoProbeResult> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const video = document.createElement('video');
    video.preload = 'metadata';
    video.muted = true;
    const cleanup = () => {
      video.onloadedmetadata = null;
      video.onerror = null;
      video.removeAttribute('src');
      video.load();
      URL.revokeObjectURL(url);
    };
    video.onloadedmetadata = () => {
      // Read: from here an error only costs the length (settleDuration).
      video.onerror = null;
      const width = video.videoWidth;
      const height = video.videoHeight;
      void settleDuration(video).then((duration) => {
        cleanup();
        resolve({ width, height, duration });
      });
    };
    video.onerror = () => {
      cleanup();
      reject(new Error('Could not read this video file. Use an MP4, MOV or WebM recording.'));
    };
    video.src = url;
  });
}

/**
 * Accepted recording containers. MOV is what iPhones produce; the browser
 * plays it as long as the codec is H.264/HEVC-in-MP4-compatible.
 */
export const VIDEO_ACCEPT = 'video/mp4,video/quicktime,video/webm,.mp4,.mov,.webm';

/** Accepted sound files. WAV, MP3, AAC/M4A and OGG decode in every engine we ship. */
export const AUDIO_ACCEPT = 'audio/*,.mp3,.m4a,.aac,.wav,.ogg';

/** Read a sound file's duration via a throwaway <audio>. */
export function probeAudioBlob(blob: Blob): Promise<number> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const audio = document.createElement('audio');
    audio.preload = 'metadata';
    const cleanup = () => {
      audio.onloadedmetadata = null;
      audio.onerror = null;
      audio.removeAttribute('src');
      audio.load();
      URL.revokeObjectURL(url);
    };
    audio.onloadedmetadata = () => {
      // Read: from here an error only costs the length (settleDuration).
      audio.onerror = null;
      void settleDuration(audio).then((duration) => {
        cleanup();
        resolve(duration);
      });
    };
    audio.onerror = () => {
      cleanup();
      reject(new Error('Could not read this sound file. Use an MP3, M4A or WAV file.'));
    };
    audio.src = url;
  });
}

/** Store a sound file and return its media id and duration. */
export async function saveAudio(
  file: Blob,
  name: string
): Promise<{ id: string; duration: number }> {
  const duration = await probeAudioBlob(file);
  const id = `media_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const asset: MediaAsset = {
    id,
    blob: file,
    name,
    mimeType: file.type || 'audio/mpeg',
    duration,
    createdAt: new Date(),
  };
  await db.media.put(asset);
  return { id, duration };
}

/** Store a recording and return its media id (plus the probed metadata). */
/** `call`: an agent's tool call storing it, which writes nothing once it ran out of time (src/lib/mcp/call.ts). */
export async function saveMedia(
  file: Blob,
  name: string,
  call?: McpCall
): Promise<{ id: string; probe: VideoProbeResult }> {
  const probe = await probeVideoBlob(file);
  const id = `media_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const asset: MediaAsset = {
    id,
    blob: file,
    name,
    mimeType: file.type || 'video/mp4',
    width: probe.width,
    height: probe.height,
    duration: probe.duration,
    createdAt: new Date(),
  };
  await writeForCall(call, db, [db.media], () => db.media.put(asset));
  return { id, probe };
}

export async function getMediaAsset(id: string): Promise<MediaAsset | undefined> {
  return db.media.get(id);
}

/**
 * Object URL for a stored media row, cached per id for the session.
 * Returns null when the row is gone (e.g. cleared site data).
 */
export async function getMediaUrl(id: string): Promise<string | null> {
  const cached = urlCache.get(id);
  if (cached) return cached;
  const asset = await db.media.get(id);
  if (!asset) return null;
  const url = URL.createObjectURL(typedBlob(asset.blob, asset.mimeType));
  // Another caller may have raced us; keep the first minted URL.
  const winner = urlCache.get(id);
  if (winner) {
    URL.revokeObjectURL(url);
    return winner;
  }
  urlCache.set(id, url);
  return url;
}

export async function deleteMedia(id: string): Promise<void> {
  const url = urlCache.get(id);
  if (url) {
    URL.revokeObjectURL(url);
    urlCache.delete(id);
  }
  await db.media.delete(id);
}

/**
 * React hook: resolve a media id to a playable object URL.
 * Returns undefined while loading, null when the asset is missing.
 */
export function useMediaUrl(mediaId: string | undefined): string | null | undefined {
  const [url, setUrl] = useState<string | null | undefined>(mediaId ? undefined : null);
  // Re-resolves whenever a blob arrives from anywhere, which is what makes a
  // teammate's screenshot appear on this canvas without a reload.
  const revision = useSyncExternalStore(
    subscribeMedia,
    () => mediaRevision,
    () => 0
  );
  useEffect(() => {
    let cancelled = false;
    if (!mediaId) {
      setUrl(null);
      return;
    }
    setUrl(undefined);
    getMediaUrl(mediaId).then((resolved) => {
      if (!cancelled) setUrl(resolved);
    });
    return () => {
      cancelled = true;
    };
  }, [mediaId, revision]);
  return url;
}

/**
 * React hook: resolve an element image source to something an <img> can show.
 * `asset:<id>` references become a cached object URL over the Dexie blob;
 * every other shape (public path, http(s), data:) passes through untouched.
 * Returns undefined while a reference is still resolving, and also when the
 * referenced row is gone (cleared site data) — the element then shows its
 * empty-state placeholder, mirroring how a missing recording renders.
 */
export function useImageSrc(src: string | undefined): string | undefined {
  return useStoredPicture(src).src;
}

/**
 * Where a stored picture or recording on a board stands, when it isn't on
 * screen: still being read from this device, or gone from it (the browser's
 * data was cleared, or it didn't download when the project was opened). A
 * board element carries this as `data-stored-picture`, so a capture waits
 * while one is read and refuses one that's gone (templatePictures.ts), where
 * it used to export the element's empty-state placeholder and say nothing.
 */
export type StoredPictureState = 'reading' | 'gone';

/** The state of a media lookup by `useMediaUrl`: undefined while it's read, null once the row is known gone. */
export function storedState(id: string | undefined, url: string | null | undefined): StoredPictureState | undefined {
  if (!id) return undefined;
  return url === undefined ? 'reading' : url === null ? 'gone' : undefined;
}

/** useImageSrc, and the picture's StoredPictureState. */
export function useStoredPicture(src: string | undefined): { src: string | undefined; state: StoredPictureState | undefined } {
  const assetId = isAssetRef(src) ? assetIdFromRef(src) : undefined;
  const mediaUrl = useMediaUrl(assetId);
  if (!assetId) return { src, state: undefined };
  return { src: mediaUrl ?? undefined, state: storedState(assetId, mediaUrl) };
}
