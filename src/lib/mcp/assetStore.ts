// Reusable image assets: the blob side of `asset:<id>` references.
//
// Originally built for the MCP tools (sending the same 250KB app icon as a
// data URL on every add_element was the single most expensive thing an agent
// did over that server); since the issue #19 memory work the SAME references
// are what editor uploads produce and what elements hold in imageSrc /
// screenshotSrc / customFrameSrc / posterSrc. Renderers resolve them through
// useImageSrc (src/lib/mediaStore.ts) and the export bundle carries the blobs
// (src/lib/account/projectBundle.ts), so a reference never has to be expanded
// back into base64 inside project state — which is exactly what made undo
// history, autosave and the recent-projects list balloon into the WKWebView
// memory ceiling.
//
// Storage is the Dexie `media` table — the same place App Preview recordings
// live — because it holds Blobs natively instead of re-serialising base64 into
// the project row.

import { db } from '@/database';
import { writeForCall, type McpCall } from '@/lib/mcp/call';
import { withBasePath } from '@/lib/basePath';
import { waitForPicture } from '@/lib/templatePictures';
import { ASSET_REF_PREFIX, isAssetRef, assetIdFromRef, typedBlob, type MediaAsset } from '@/lib/mediaStore';

export { ASSET_REF_PREFIX, isAssetRef } from '@/lib/mediaStore';
const ASSET_ID_PREFIX = 'asset_';

export interface StoredAsset {
  assetId: string;
  name: string;
  mimeType: string;
  width?: number;
  height?: number;
  /** Size of the stored blob in bytes. */
  bytes: number;
  createdAt: string;
  /** Pass this wherever an image source is expected. */
  ref: string;
}

function summarize(row: MediaAsset): StoredAsset {
  return {
    assetId: row.id,
    name: row.name,
    mimeType: row.mimeType,
    width: row.width,
    height: row.height,
    bytes: row.blob.size,
    createdAt: (row.createdAt instanceof Date ? row.createdAt : new Date(row.createdAt)).toISOString(),
    ref: `${ASSET_REF_PREFIX}${row.id}`,
  };
}

/** Natural pixel size of an image blob; zeroes when it cannot be decoded. */
function probeImageBlob(blob: Blob): Promise<{ width: number; height: number }> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    const done = (width: number, height: number) => {
      URL.revokeObjectURL(url);
      resolve({ width, height });
    };
    img.onload = () => done(img.naturalWidth, img.naturalHeight);
    img.onerror = () => done(0, 0);
    img.src = url;
  });
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Could not read the stored asset.'));
    reader.readAsDataURL(blob);
  });
}

/**
 * Store an image blob and return its reference. This is what the editor's own
 * upload buttons call (they hold a File already), and what saveImageAsset and
 * the load-time migration (src/lib/externalizeInlineMedia.ts) build on.
 * `strict: false` skips the must-decode check — the migration must never throw
 * away a user's image just because a dimension probe failed (e.g. an SVG with
 * no intrinsic size).
 */
export async function saveImageBlobAsset(
  blob: Blob,
  options: {
    name?: string;
    mimeType?: string;
    strict?: boolean;
    /** Its size when the picture says so itself (an SVG's attributes), over what the browser measures. */
    size?: { width: number; height: number } | null;
    /** An agent's tool call storing it, which writes nothing once it ran out of time (src/lib/mcp/call.ts). */
    call?: McpCall;
  } = {}
): Promise<StoredAsset> {
  if (blob.size === 0) throw new Error('That image was empty.');
  const probed = await probeImageBlob(blob);
  const { width, height } = options.size ?? probed;
  if (probed.width === 0 && probed.height === 0 && options.strict !== false) {
    throw new Error('That data did not decode as an image (PNG, JPEG, WebP, GIF or SVG).');
  }

  const id = `${ASSET_ID_PREFIX}${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const row: MediaAsset = {
    id,
    blob,
    name: options.name?.trim() || `asset-${id.slice(ASSET_ID_PREFIX.length)}`,
    mimeType: blob.type || options.mimeType || 'image/png',
    width: width || undefined,
    height: height || undefined,
    createdAt: new Date(),
  };
  await writeForCall(options.call, db, [db.media], () => db.media.put(row));
  return summarize(row);
}

/**
 * Store an image and return its reference.
 * `source` is a data: URL, an http(s) URL the app can fetch, or bare base64
 * (in which case pass mimeType).
 */
export async function saveImageAsset(
  source: string,
  options: { name?: string; mimeType?: string; call?: McpCall } = {}
): Promise<StoredAsset> {
  const trimmed = source.trim();
  if (!trimmed) throw new Error('upload_asset needs a data: URL, an image URL, or base64 data.');

  let blob: Blob;
  if (trimmed.startsWith('data:') || /^https?:\/\//i.test(trimmed)) {
    const response = await fetch(trimmed);
    if (!response.ok) throw new Error(`Could not fetch that image (HTTP ${response.status}).`);
    blob = await response.blob();
  } else {
    // Bare base64: rebuild the data URL so the browser does the decoding.
    const mime = options.mimeType || 'image/png';
    const response = await fetch(`data:${mime};base64,${trimmed.replace(/\s+/g, '')}`);
    blob = await response.blob();
  }

  return saveImageBlobAsset(blob, options);
}

/** Every uploaded image asset, newest first. */
export async function listImageAssets(): Promise<StoredAsset[]> {
  const rows = await db.media.toArray();
  return rows
    .filter((row) => row.id.startsWith(ASSET_ID_PREFIX))
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
    .map(summarize);
}

export async function deleteImageAsset(assetId: string, call?: McpCall): Promise<boolean> {
  const id = assetId.startsWith(ASSET_REF_PREFIX) ? assetId.slice(ASSET_REF_PREFIX.length) : assetId;
  return writeForCall(call, db, [db.media], async () => {
    const row = await db.media.get(id);
    if (!row || !row.id.startsWith(ASSET_ID_PREFIX)) return false;
    await db.media.delete(id);
    return true;
  });
}

/** Resolve one `asset:<id>` reference to a data URL, for callers that must
 * hand the bytes somewhere the reference cannot follow (nothing in the app
 * itself: elements hold the reference and renderers resolve it to an object
 * URL via useImageSrc). */
export async function resolveAssetRef(ref: string): Promise<string> {
  const id = assetIdFromRef(ref);
  const row = await db.media.get(id);
  if (!row) throw new Error(`No asset "${id}". Call list_assets, or upload it again with upload_asset.`);
  return blobToDataUrl(typedBlob(row.blob, row.mimeType));
}

/**
 * How long a call waits for the library and template pictures it uses to
 * download, all of them together, counted from when it arrived: within the 10
 * seconds a tool call gets (desktopMcpServer.ts), so it answers in time with
 * what happened.
 */
export const AGENT_PICTURE_WAIT_MS = 8_000;

/**
 * Why a library or template picture can't go on an element yet, or null when
 * it can. The wait ends at `until` (Date.now() time), the call's own deadline.
 */
export async function webPictureProblem(src: string, until = Date.now() + AGENT_PICTURE_WAIT_MS): Promise<string | null> {
  const wait = await waitForPicture(src, Math.max(0, until - Date.now()));
  if (wait === 'ready') return null;
  if (wait === 'waiting') {
    return `"${src}" is still downloading: library and template pictures download the first time they're used. Nothing was changed, so send the call again in a moment.`;
  }
  return `"${src}" didn't load. Library and template pictures download the first time they're used, so check the internet connection and try again. If it keeps failing, the path may be wrong: list_library gives each picture's path.`;
}

/** Every element prop that can carry an image source. */
const IMAGE_SOURCE_PROPS = ['imageSrc', 'screenshotSrc', 'customFrameSrc', 'posterSrc', 'src'] as const;

/**
 * Check that every `asset:<id>` image source in a props bag points at a real
 * media row, so a typo'd reference fails the tool call with a useful message
 * instead of rendering an empty element. References are kept as-is — elements
 * hold them and renderers resolve them at draw time (src/lib/mediaStore.ts),
 * which is what keeps multi-MB base64 out of project state, undo history and
 * autosave (issue #19). A library or template picture is loaded first, which
 * downloads it in the desktop app, so an agent's call waits for it as a
 * palette click does and fails when it can't be had, instead of adding an
 * empty layer (templatePictures.ts).
 */
export async function validateAssetProps(
  props: Record<string, unknown>,
  until?: number
): Promise<Record<string, unknown>> {
  for (const key of IMAGE_SOURCE_PROPS) {
    const value = props[key];
    const problem = typeof value === 'string' ? await webPictureProblem(value, until) : null;
    if (problem) throw new Error(problem);
    if (!isAssetRef(value)) continue;
    const id = assetIdFromRef(value);
    const row = await db.media.get(id);
    if (!row) {
      throw new Error(`No asset "${id}" for ${key}. Call list_assets, or upload it again with upload_asset.`);
    }
  }
  return props;
}

/** The stored size of an `asset:<id>` picture, or null when it is not one or its size is unknown. */
export async function storedImageSize(ref: unknown): Promise<{ width: number; height: number } | null> {
  if (!isAssetRef(ref)) return null;
  const row = await db.media.get(assetIdFromRef(ref));
  return row?.width && row?.height ? { width: row.width, height: row.height } : null;
}

/**
 * A picture's size: an `asset:<id>`'s as stored, any other source (a data URL,
 * an http(s) URL, a path on this site) as it loads, for up to five seconds.
 * Null when it cannot be told. A path on this site is stored as it is given
 * ("/data/..."), and loads from under the deploy sub-path (withBasePath), the
 * way the frame draws it: asked at the domain root, it missed on a sub-path
 * deploy and the picture got no size.
 */
export async function pictureSize(src: unknown): Promise<{ width: number; height: number } | null> {
  if (isAssetRef(src)) return storedImageSize(src);
  if (typeof src !== 'string' || !src || typeof Image === 'undefined') return null;
  return new Promise((resolve) => {
    const image = new Image();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const done = (size: { width: number; height: number } | null) => {
      if (timer) clearTimeout(timer);
      image.onload = null;
      image.onerror = null;
      resolve(size);
    };
    timer = setTimeout(() => done(null), 5000);
    image.onload = () => done(image.naturalWidth && image.naturalHeight ? { width: image.naturalWidth, height: image.naturalHeight } : null);
    image.onerror = () => done(null);
    image.src = withBasePath(src);
  });
}
