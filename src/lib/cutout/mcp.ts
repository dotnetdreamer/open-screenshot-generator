// The background remover for the agents and MCP clients: remove_background,
// list_my_images, save_to_my_images and delete_my_image
// (src/lib/mcp/desktopMcpServer.ts). The layout's MCP api calls these, which
// keeps the MCP module's own imports as they were (the CLI lists its tools by
// loading that module in Node).

import { withBasePath } from '@/lib/basePath';
import { ASSET_REF_PREFIX, assetIdFromRef, getMediaAsset } from '@/lib/mediaStore';
import { DOWNLOAD_SILENT, DOWNLOAD_STARTED, stillDownloading } from './agentWords';
import { cutoutDownloadWanted, getCutoutStatus, startCutoutDownload } from './engine';
import { megabytes } from './models';
import { addLibraryImageFromMedia, deleteLibraryImage, getLibraryImage, listLibraryImages, markLibraryImagePlaced, refOf, type LibraryImageRow } from './library';
import { addPictureBlob } from './add';
import { cutPictureFile } from './queue';
import { encodeRgba } from './picture';
import { db } from '@/database';
import { writeForCall, type McpCall } from '@/lib/mcp/call';

export interface McpMyImage {
  id: string;
  name: string;
  /** Pass this as imageSrc. Null while the picture is still being cut. */
  ref: string | null;
  width?: number;
  height?: number;
  state: LibraryImageRow['state'];
  /** How the background was removed, when it was. */
  engine?: string;
  createdAt: string;
}

export interface McpCutout {
  ref: string;
  width: number;
  height: number;
  engine: string;
  myImageId?: string;
  replaced?: { artboardId: string; elementId: string };
  note?: string;
}

function summarize(row: LibraryImageRow): McpMyImage {
  return {
    id: row.id,
    name: row.name,
    ref: row.state === 'ready' || row.state === 'plain' ? refOf(row) : null,
    width: row.width,
    height: row.height,
    state: row.state,
    engine: row.engine,
    createdAt: new Date(row.createdAt).toISOString(),
  };
}

/**
 * `call`: the agent's tool call, which marks nothing once it ran out of time:
 * the refs never reach the agent then (src/lib/mcp/call.ts).
 */
export async function listMyImagesForMcp(call?: McpCall): Promise<McpMyImage[]> {
  const rows = await listLibraryImages();
  // The refs go to an agent, which may place them: see markLibraryImagePlaced.
  for (const row of rows) if (!row.placed && refOf(row) && (row.state === 'ready' || row.state === 'plain')) await markLibraryImagePlaced(row.id, call);
  return rows.map(summarize);
}

/** A picture from an asset ref, a data: URL, an http(s) link or a path the app serves. */
export async function pictureFromSource(source: string): Promise<Blob> {
  const trimmed = source.trim();
  if (!trimmed) throw new Error('source must be an asset ref, a data: URL or an image link');
  if (trimmed.startsWith(ASSET_REF_PREFIX)) {
    const asset = await getMediaAsset(assetIdFromRef(trimmed));
    if (!asset) throw new Error(`No asset "${assetIdFromRef(trimmed)}". Call list_assets or list_my_images for a ref that exists.`);
    return asset.blob;
  }
  const url = trimmed.startsWith('/') ? withBasePath(trimmed) : trimmed;
  if (!/^(data:|https?:|blob:|\/)/i.test(url)) throw new Error('source must be an asset ref, a data: URL or an http(s) image link');
  const response = await fetch(url);
  if (!response.ok) throw new Error(`That picture could not be fetched (HTTP ${response.status})`);
  return response.blob();
}

/** `call`: the agent's tool call, which writes nothing once it ran out of time (src/lib/mcp/call.ts). */
export async function saveToMyImagesForMcp(input: { source: string; name?: string }, call?: McpCall): Promise<McpMyImage> {
  const blob = await pictureFromSource(input.source);
  const row = await addPictureBlob(blob, input.name?.trim() || 'Picture', { cut: false, call });
  await markLibraryImagePlaced(row.id, call);
  return summarize(row);
}

export async function deleteMyImageForMcp(id: string, call?: McpCall): Promise<boolean> {
  const row = await getLibraryImage(id);
  if (!row || row.deletedAt) return false;
  await deleteLibraryImage(id, call);
  return true;
}

export interface ElementPicture {
  boardId: string;
  elementId: string;
  src: string;
  name?: string;
}

/**
 * Cuts the subject out. `findImage` reads an image element from the newest
 * document and `replaceImage` writes the cut into it (the layout supplies
 * both), so an element changed while the cut ran is never overwritten.
 */
export async function removeBackgroundForMcp(
  input: { source?: string; elementId?: string; artboardId?: string; name?: string; trim?: boolean; saveToMyImages?: boolean; download?: boolean },
  host: {
    findImage: (elementId: string, artboardId?: string) => ElementPicture;
    replaceImage: (target: ElementPicture, ref: string, detail: string) => { artboardId: string; elementId: string };
  },
  call?: McpCall
): Promise<McpCutout> {
  const target = input.elementId ? host.findImage(input.elementId, input.artboardId) : null;
  const source = target?.src ?? input.source;
  if (!source) throw new Error('Pass source (a picture) or elementId (an image element)');
  const blob = await pictureFromSource(source);
  // The picture can take a while to come: a call that ran out of time
  // meanwhile cuts nothing and starts no download.
  call?.check();
  // In place the picture keeps its frame, so the subject stays where it was.
  const trim = target ? false : input.trim !== false;
  const cut = () => cutPictureFile(blob, { settings: { trim }, download: !!input.download });
  const files = await cut().catch(async (error) => {
    const message = error instanceof Error ? error.message : String(error);
    if ((error as { stopped?: boolean })?.stopped) throw error;
    // A tool call does not wait minutes for a download: when the cut failed
    // for want of the model (`needsModel`), it starts it and says to call
    // again. The panel's button already waited for it. Anything else, a file
    // that isn't a picture or a picture with nothing showing, is the cut's
    // own word: a damaged PNG had started a 98.5 MB download. `needsModel`
    // comes from the cut itself, not from the model's state before it: a
    // model the app called ready is forgotten during the cut when a piece of
    // it is gone, and that state had the agent told to download it by hand.
    const needsModel = !!(error as { needsModel?: boolean })?.needsModel;
    if (input.download || !needsModel) throw new Error(message);
    const currentStatus = getCutoutStatus();
    // No model to fetch here (Apple's WebKit, a browser without SIMD): the cut's own word.
    if (!currentStatus.model) throw new Error(currentStatus.error ?? message);
    // The model and its engine both here and the cut failed anyway, a model
    // that wouldn't load say: a download would fetch nothing.
    if (!(await cutoutDownloadWanted())) throw new Error(message);
    call?.check();
    // A download under way isn't waited for (modelReady): how far it got.
    const running = getCutoutStatus();
    if (running.phase === 'downloading' && running.total > 0) throw new Error(stillDownloading(megabytes(running.received), megabytes(running.total)));
    await startCutoutDownload();
    const started = getCutoutStatus();
    // Done already, on a fast line: the cut it was wanted for.
    if (started.phase === 'ready') return cut();
    // It ended before a byte came, offline say: its own words, not a download said to be coming.
    if (started.phase !== 'downloading') throw new Error(started.error ?? message);
    // Under way with nothing yet after 15 seconds: said so, not called coming.
    throw new Error(started.received > 0 ? DOWNLOAD_STARTED : DOWNLOAD_SILENT);
  });
  const name = input.name?.trim() || target?.name || 'Cut-out';
  let myImageId: string | undefined;
  const mediaId = `asset_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  // The cut can take a while: an agent's call that ran out of time meanwhile
  // keeps nothing of it.
  await writeForCall(call, db, [db.media], () =>
    db.media.put({ id: mediaId, blob: files.picture, name, mimeType: 'image/png', width: files.width, height: files.height, createdAt: new Date() })
  );
  const ref = `asset:${mediaId}`;
  if (input.saveToMyImages !== false) {
    const source = await encodeRgba(files.source.rgba, files.source.width, files.source.height, files.source.hasAlpha ? 'image/png' : 'image/jpeg', 0.92);
    // Nothing has the picture yet when it cannot be kept (no room), so it goes too.
    const row = await addLibraryImageFromMedia({
      name,
      mediaId,
      width: files.width,
      height: files.height,
      thumb: files.thumb,
      engine: files.engine,
      placed: true,
      cut: {
        source,
        sourceWidth: files.source.width,
        sourceHeight: files.source.height,
        mask: files.mask,
        settings: files.settings,
        rect: files.rect,
      },
      call,
    }).catch(async (error) => {
      await db.media.delete(mediaId).catch(() => undefined);
      throw error;
    });
    myImageId = row.id;
  }
  const replaced = target ? host.replaceImage(target, ref, name) : undefined;
  const notes: string[] = [];
  if (files.engine === 'existing') notes.push('The picture already had a transparent background, so it was kept as it was.');
  return {
    ref,
    width: files.width,
    height: files.height,
    engine: files.engine,
    ...(myImageId ? { myImageId } : {}),
    ...(replaced ? { replaced } : {}),
    ...(notes.length ? { note: notes.join(' ') } : {}),
  };
}
