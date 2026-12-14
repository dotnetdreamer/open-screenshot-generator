// Turning a stored project into something portable, and back again.
//
// A project row in Dexie is only part of the document. Two other tables hold
// things elements only reference:
//   - screen recordings in `media`, pointed at by row id (src/lib/mediaStore.ts)
//   - imported fonts in `fonts`, pointed at by family name
//     (src/services/customFonts.ts)
// Serializing just the row is what the old JSON export did, which is why moving
// a project to another machine left video elements blank. Everything here
// carries the binaries along.
//
// Two shapes come out of the same bundle:
//   - Drive: manifest as project.json + one file per blob (no size ceiling).
//   - A single local .json file: blobs inlined as base64, so an export stays
//     one file and we avoid pulling in a zip dependency.

import { db } from '@/database';
import { isAssetRef, assetIdFromRef, typedBlob } from '@/lib/mediaStore';
import { canOpenAsProject } from '@/lib/projectCanvas';
import {
  getCustomFontRows,
  installCustomFont,
  type CustomFontFormat,
} from '@/services/customFonts';
import type { Project, ArtboardState } from '@/types/artboard';
import { fontsNotHere, rememberFontsNotHere } from './fontsNotHere';
import type {
  BundledFont,
  BundledFontMeta,
  BundledMedia,
  BundledMediaMeta,
  ProjectBundle,
  ProjectManifest,
  ProgressFn,
} from './types';

/** Element fields that hold a Dexie media row id, including the legacy one. */
const MEDIA_ID_KEYS = ['mediaId', 'screenVideoMediaId'] as const;

/**
 * Element/override fields that can hold an `asset:<id>` image reference
 * (uploaded screenshots and images since the issue #19 memory work). Their
 * blobs live in the same media table, so the bundle must carry them exactly
 * like recordings or a moved project opens with empty frames.
 */
const ASSET_SRC_KEYS = [
  'imageSrc',
  'screenshotSrc',
  'customFrameSrc',
  'posterSrc',
  // Board-level, not an element prop: the artboard's own background picture
  // (see the walk below, which visits the board as well as its elements).
  'backgroundImage',
] as const;

/**
 * Every locale override row on a board, flattened. The locale overlay stores a
 * per-language recording under `localized[locale][elementId].mediaId` and a
 * per-language typeface under `.fontFamily`, so both collectors below have to
 * walk it as well as the elements themselves. Miss it and a German screen
 * recording or an imported Arabic font is dropped from the bundle, which is
 * silent until the copy is reopened with a dead reference.
 */
function localeOverridesOf(artboard: ArtboardState): Record<string, unknown>[] {
  const rows: Record<string, unknown>[] = [];
  for (const byElement of Object.values(artboard.localized ?? {})) {
    for (const override of Object.values(byElement ?? {})) {
      if (override) rows.push(override as unknown as Record<string, unknown>);
    }
  }
  return rows;
}

/**
 * Every screenshot added for another device in the Every device view
 * (`deviceSets[format].screens[elementId]`, and each language's own under
 * `.localized`). They are `screenshotSrc` records like an element's, so the
 * same keys find them.
 */
function deviceSetShotsOf(artboard: ArtboardState): Record<string, unknown>[] {
  const rows: Record<string, unknown>[] = [];
  for (const set of Object.values(artboard.deviceSets ?? {})) {
    for (const screen of Object.values(set?.screens ?? {})) {
      if (!screen) continue;
      rows.push(screen as unknown as Record<string, unknown>);
      for (const shot of Object.values(screen.localized ?? {})) {
        if (shot) rows.push(shot as unknown as Record<string, unknown>);
      }
    }
  }
  return rows;
}

/**
 * Every media row the project references. Walks elements generically rather
 * than narrowing by element type so legacy `screenVideoMediaId` devices (see
 * src/lib/video/migrateVideoDevices.ts) are picked up too.
 */
export function collectMediaIds(projectData: ArtboardState[]): string[] {
  return walkMediaIds(projectData, { videos: true, images: true, sounds: true });
}

/**
 * Just the recordings, without reading a single blob.
 *
 * The split falls out of how elements reference things rather than out of the
 * media rows: a recording is pointed at by a `mediaId` field, a picture by an
 * `asset:<id>` string in a src prop (see src/lib/mediaStore.ts). So "does this
 * project contain video" is answerable from the document alone, which is what
 * lets the gist path refuse recordings without paying to load every blob in
 * IndexedDB first. The provider still checks the real mimeType on the bundle it
 * is handed, so a row that does not match its reference is caught there.
 *
 * Sound layers use the same `mediaId` field but are left out: a sound is small
 * enough for a gist, and counting it here would block GitHub sync for nothing.
 */
export function collectVideoMediaIds(projectData: ArtboardState[]): string[] {
  return walkMediaIds(projectData, { videos: true, images: false, sounds: false });
}

/** Just the pictures: uploaded screenshots, frames, posters, board backgrounds. */
export function collectImageAssetIds(projectData: ArtboardState[]): string[] {
  return walkMediaIds(projectData, { videos: false, images: true, sounds: false });
}

function walkMediaIds(
  projectData: ArtboardState[],
  { videos, images, sounds }: { videos: boolean; images: boolean; sounds: boolean }
): string[] {
  const ids = new Set<string>();
  const take = (record: Record<string, unknown>) => {
    if (record.type === 'audio' ? sounds : videos) {
      for (const key of MEDIA_ID_KEYS) {
        const value = record[key];
        if (typeof value === 'string' && value) ids.add(value);
      }
    }
    if (images) {
      for (const key of ASSET_SRC_KEYS) {
        const value = record[key];
        if (isAssetRef(value)) ids.add(assetIdFromRef(value));
      }
    }
  };
  for (const artboard of projectData ?? []) {
    // The board itself first: its background picture is an asset reference like
    // any element's, and a manifest that misses it does not merely fail to
    // upload the blob, it tells the server and Drive to DELETE the one already
    // there (the manifest is the whole list, never a diff).
    take(artboard as unknown as Record<string, unknown>);
    for (const element of artboard.elements ?? []) {
      take(element as unknown as Record<string, unknown>);
    }
    for (const override of localeOverridesOf(artboard)) take(override);
    for (const shot of deviceSetShotsOf(artboard)) take(shot);
  }
  return [...ids];
}

/**
 * Every font family the project's text elements ask for. Built-ins are in here
 * too; `getCustomFontRows` is what narrows it to the ones that need carrying.
 */
export function collectFontFamilies(projectData: ArtboardState[]): string[] {
  const families = new Set<string>();
  const take = (family: unknown) => {
    if (typeof family === 'string' && family.trim()) families.add(family.trim());
  };
  for (const artboard of projectData ?? []) {
    for (const element of artboard.elements ?? []) {
      if (element.type !== 'text') continue;
      take((element as { fontFamily?: unknown }).fontFamily);
    }
    // Not narrowed to text elements: an override row carries no type, and only
    // text elements can hold a fontFamily override in the first place.
    for (const override of localeOverridesOf(artboard)) take(override.fontFamily);
  }
  return [...families];
}

/** Read the project row + its blobs out of Dexie. */
export async function serializeProject(
  project: Project,
  onProgress?: ProgressFn
): Promise<ProjectBundle> {
  const mediaIds = collectMediaIds(project.projectData);
  const media: BundledMedia[] = [];
  const missingMedia: string[] = [];

  for (const [index, id] of mediaIds.entries()) {
    onProgress?.(`Reading media ${index + 1} of ${mediaIds.length}`, index / mediaIds.length);
    const asset = await db.media.get(id);
    // A missing row means the blob was cleared (site data wiped) while the
    // element kept pointing at it. Skip rather than fail the whole save, but
    // say so: a bundle that quietly forgets a recording looks identical to one
    // whose project never had it, and a provider that sweeps what the bundle
    // omits would then delete the remote copy this device can no longer
    // replace. `syncProjectToAccount` refuses on a non-empty list.
    if (!asset) {
      missingMedia.push(id);
      continue;
    }
    media.push({
      meta: {
        id: asset.id,
        name: asset.name,
        mimeType: asset.mimeType,
        width: asset.width,
        height: asset.height,
        duration: asset.duration,
        createdAt: toIso(asset.createdAt),
        size: asset.blob.size,
      },
      // A form upload, as our cloud's, sends the blob's own type.
      blob: typedBlob(asset.blob, asset.mimeType),
    });
  }

  onProgress?.('Reading fonts', 1);
  const families = collectFontFamilies(project.projectData);
  const fonts: BundledFont[] = (await getCustomFontRows(families)).map((row) => ({
    meta: {
      id: row.id,
      family: row.family,
      fileName: row.fileName,
      format: row.format,
      mimeType: row.mimeType,
      createdAt: toIso(row.createdAt),
      size: row.blob.size,
    },
    blob: row.blob,
  }));
  // Imported fonts the text uses that the project came here without. The
  // family alone reads like one of the app's own, so only the record knows.
  const missingFonts = await fontsNotHere(
    project.id,
    families,
    fonts.map((font) => font.meta.family)
  );

  const manifest: ProjectManifest = {
    formatVersion: 1,
    id: project.id,
    name: project.name,
    timestamp: toIso(project.timestamp),
    projectData: project.projectData,
    media: media.map((m) => m.meta),
    // Left off entirely when unused, so a project on built-in fonts writes the
    // same file it wrote before fonts travelled.
    ...(fonts.length ? { fonts: fonts.map((f) => f.meta) } : {}),
  };

  return { manifest, media, fonts, missingMedia, missingFonts };
}

/**
 * The fonts a bundle names and doesn't carry: on its list without a file (the
 * download failed, or the copy it came from hadn't got it), or ones the project
 * it was made from came without (`missingFonts`). One per id.
 */
function fontsNotCarried(bundle: ProjectBundle): BundledFontMeta[] {
  const carried = new Set((bundle.fonts ?? []).map((font) => font.meta.id));
  const named = [...(bundle.manifest.fonts ?? []), ...(bundle.missingFonts ?? [])];
  const fonts: BundledFontMeta[] = [];
  for (const meta of named) {
    if (!meta?.id || carried.has(meta.id)) continue;
    carried.add(meta.id);
    fonts.push(meta);
  }
  return fonts;
}

/**
 * One progress bar for a multi phase open.
 *
 * Downloading a remote project and then writing its blobs to this device are
 * separate loops that each count 0 to 1. Reported raw, the bar restarts halfway
 * through the wait. Here the download fills the bar up to `downloadTo` and the
 * local write carries it to `installTo`, with the last slice left for whatever
 * the caller does afterwards (the editor builds the artboards), so the bar only
 * ever moves forward.
 */
export function splitProgress(
  onProgress: ProgressFn | undefined,
  { downloadTo = 0.7, installTo = 0.95 }: { downloadTo?: number; installTo?: number } = {}
): { download?: ProgressFn; install?: ProgressFn } {
  if (!onProgress) return {};
  return {
    download: (step, ratio) => onProgress(step, ratio == null ? undefined : ratio * downloadTo),
    install: (step, ratio) =>
      onProgress(step, downloadTo + (ratio ?? 0) * (installTo - downloadTo)),
  };
}

/**
 * Write a bundle into Dexie and return the project row.
 * Blobs are restored under their original ids so element references resolve
 * without rewriting the document.
 */
export async function importBundle(
  bundle: ProjectBundle,
  options: {
    projectId?: string;
    name?: string;
    onProgress?: ProgressFn;
    /**
     * Runs before anything is written, with the id the project is about to be
     * stored under. The editor takes the project's lock here (projectLocks.ts),
     * so a project open in another window is not written over; throw to stop.
     */
    beforeWrite?: (projectId: string, name: string) => Promise<void>;
    /**
     * Runs the write of the project row, which comes last. The editor passes
     * one that refuses once a tab of the project has left for another window
     * (while the fonts and media went in), so this window never writes a
     * project another window has open. Throw to stop.
     */
    guardRowWrite?: (write: () => Promise<unknown>) => Promise<unknown>;
    /**
     * False stores no project row, only the fonts and media. Import project
     * passes it: the editor's open stores the project once it has read the
     * artboards (openProjectData), so a file that cannot open leaves nothing
     * in Recent projects.
     */
    writeRow?: boolean;
  } = {}
): Promise<Project> {
  const { onProgress } = options;
  await options.beforeWrite?.(
    options.projectId ?? bundle.manifest.id,
    options.name ?? bundle.manifest.name ?? 'Untitled project'
  );
  await installBundleFiles(bundle.media, bundle.fonts ?? [], onProgress);

  onProgress?.('Writing the project', 1);
  const project: Project = {
    id: options.projectId ?? bundle.manifest.id,
    name: options.name ?? bundle.manifest.name ?? 'Untitled project',
    timestamp: new Date(),
    // Deep copy so the caller's in-memory canvas state never aliases the row.
    projectData: JSON.parse(JSON.stringify(bundle.manifest.projectData)),
  };
  // The fonts the project came here without, kept under its id so a cloud
  // save can say the copy is without them (fontsNotHere.ts). After the row, so
  // an open the guard turns down leaves the record as it was.
  const notCarried = fontsNotCarried(bundle);
  if (options.writeRow === false) {
    await rememberFontsNotHere(project.id, notCarried);
    return project;
  }
  const write = () => db.projects.put(project);
  await (options.guardRowWrite ? options.guardRowWrite(write) : write());
  await rememberFontsNotHere(project.id, notCarried);
  return project;
}

/**
 * Write a bundle's fonts and pictures to this device, without the project row.
 * Returns how many pictures went in. A picture already here under the same id
 * stays as it is, and so does a font family already here (installCustomFont).
 */
export async function installBundleFiles(
  media: BundledMedia[],
  bundledFonts: BundledFont[],
  onProgress?: ProgressFn
): Promise<number> {
  // Writing the blobs is the slow half of opening a remote project: a screen
  // recording is tens of megabytes and every one of them is a separate IndexedDB
  // write. It reports the same way the download half does so the editor can show
  // one bar across both.
  const steps = bundledFonts.length + media.length;
  let done = 0;
  let written = 0;

  for (const font of bundledFonts) {
    onProgress?.('Installing fonts', steps ? done / steps : undefined);
    done += 1;
    try {
      await installCustomFont({
        id: font.meta.id,
        family: font.meta.family,
        fileName: font.meta.fileName,
        format: font.meta.format as CustomFontFormat,
        mimeType: font.meta.mimeType,
        size: font.meta.size,
        createdAt: fromIso(font.meta.createdAt),
        blob: font.blob,
      });
    } catch (error) {
      // One unreadable face must not cost the user the whole project. The text
      // falls back to the browser default, which is what would have happened
      // before fonts travelled at all.
      console.error(`Could not install the font "${font.meta.family}"`, error);
    }
  }

  for (const [index, item] of media.entries()) {
    onProgress?.(
      `Saving media ${index + 1} of ${media.length}`,
      steps ? done / steps : undefined
    );
    done += 1;
    // Keep whatever is already there: a same-id row is the same recording, and
    // rewriting it would churn a potentially huge blob for nothing.
    const existing = await db.media.get(item.meta.id);
    if (existing) continue;
    await db.media.put({
      id: item.meta.id,
      // The manifest's type when the download gave the blob none, as the
      // desktop app's did (typedBlob in mediaStore.ts says why it matters).
      blob: typedBlob(item.blob, item.meta.mimeType),
      name: item.meta.name,
      mimeType: item.meta.mimeType,
      width: item.meta.width,
      height: item.meta.height,
      duration: item.meta.duration,
      createdAt: fromIso(item.meta.createdAt),
    });
    written += 1;
  }
  return written;
}

// --- single-file JSON (local export/import) ---------------------------------

/** Manifest plus base64 blobs, for the one-file local export. */
interface InlineBundleFile extends ProjectManifest {
  /** base64 payloads keyed by media id. Absent when the project has no media. */
  mediaData?: Record<string, string>;
  /** base64 payloads keyed by font id. Absent when no font was imported. */
  fontData?: Record<string, string>;
}

/**
 * base64 font payloads keyed by id. Shared with the gist provider, which keeps
 * them in their own file rather than inline in the manifest.
 */
export async function encodeFontPayloads(fonts: BundledFont[]): Promise<Record<string, string>> {
  const payloads: Record<string, string> = {};
  for (const font of fonts) payloads[font.meta.id] = await blobToBase64(font.blob);
  return payloads;
}

/** Metadata plus payloads back into bundled fonts. A meta with no payload is dropped. */
export function decodeFontPayloads(
  metas: BundledFontMeta[] | undefined,
  payloads: Record<string, string> | undefined
): BundledFont[] {
  const fonts: BundledFont[] = [];
  for (const meta of metas ?? []) {
    const encoded = payloads?.[meta.id];
    if (!encoded) continue;
    fonts.push({ meta, blob: base64ToBlob(encoded, meta.mimeType) });
  }
  return fonts;
}

export async function bundleToJson(
  bundle: ProjectBundle,
  onProgress?: ProgressFn
): Promise<string> {
  const mediaData: Record<string, string> = {};
  for (const [index, item] of bundle.media.entries()) {
    onProgress?.(`Encoding media ${index + 1} of ${bundle.media.length}`, index / bundle.media.length);
    mediaData[item.meta.id] = await blobToBase64(item.blob);
  }
  if (bundle.fonts.length) onProgress?.('Encoding fonts', 1);
  const fontData = await encodeFontPayloads(bundle.fonts);
  const file: InlineBundleFile = {
    ...bundle.manifest,
    ...(bundle.media.length ? { mediaData } : {}),
    ...(bundle.fonts.length ? { fontData } : {}),
  };
  return JSON.stringify(file, null, 2);
}

/** A saved project as one file to keep, and how many of its files it goes without. */
export interface ProjectFile {
  /** The file's text, the same JSON Export project writes. */
  text: string;
  /** Files the project uses that the file has no copy of. */
  missingFiles: number;
}

/**
 * How many files the project uses that the bundle has no copy of: pictures,
 * recordings and sounds its artboards point at, and imported fonts it lists.
 * A project made from the bundle opens with those left blank.
 */
export function filesNotInBundle(bundle: ProjectBundle): number {
  const media = new Set(bundle.media.map((item) => item.meta.id));
  const fonts = new Set(bundle.fonts.map((font) => font.meta.id));
  const noMedia = collectMediaIds(bundle.manifest.projectData).filter((id) => !media.has(id)).length;
  const noFonts = (bundle.manifest.fonts ?? []).filter((meta) => !fonts.has(meta.id)).length;
  return noMedia + noFonts;
}

/** A bundle as the file Export project writes, for a Download button. */
export async function projectFileOf(bundle: ProjectBundle, onProgress?: ProgressFn): Promise<ProjectFile> {
  return { text: await bundleToJson(bundle, onProgress), missingFiles: filesNotInBundle(bundle) };
}

/**
 * Why parsed JSON is not a project file at all, or null when it is shaped like
 * one. bundleFromJson refuses such a file with this message. A drop of several
 * files names it and goes on with the rest.
 */
export function notAProjectFile(parsed: unknown): string | null {
  if (!parsed || typeof parsed !== 'object') {
    return 'This file is not an Open Screenshot Generator project.';
  }
  if (!Array.isArray((parsed as { projectData?: unknown }).projectData)) {
    return 'This file is missing its artboard data.';
  }
  return null;
}

/**
 * Why an artboard of the project cannot open, or null when every one can.
 * The open reads each artboard's size and its list of layers, and stopped at
 * an artboard without them, a file with one artboard's layers cut out say.
 */
function damagedArtboard(projectData: unknown[]): string | null {
  const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);
  const index = projectData.findIndex(
    (board) =>
      !isRecord(board) || !isRecord(board.size) || !Array.isArray(board.elements) || !board.elements.every(isRecord)
  );
  if (index === -1) return null;
  const board = projectData[index];
  const name = isRecord(board) && typeof board.name === 'string' ? board.name.trim() : '';
  return `${name ? `The artboard "${name}"` : 'An artboard'} in this file is damaged. Export the project again, then import the new file.`;
}

/**
 * A .json file's text as a project: its bundle, or why it is none.
 * `notProject` is true for a file that is not a project file at all (some
 * other JSON, or no JSON), and false for a project file that cannot be opened.
 */
export function readProjectFile(
  text: string
): { bundle: ProjectBundle } | { notProject: boolean; reason: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    // JSON.parse's own message names a token and a position, which helps
    // nobody holding the file.
    return { notProject: true, reason: 'It is not a project file exported from Open Screenshot Generator.' };
  }
  const notProject = notAProjectFile(parsed);
  if (notProject) return { notProject: true, reason: notProject };
  try {
    return { bundle: bundleFromJson(parsed) };
  } catch (error) {
    return {
      notProject: false,
      reason: error instanceof Error ? error.message : 'Part of it could not be read.',
    };
  }
}

/**
 * Parse an exported file back into a bundle.
 * Accepts every older shape, so files people already have on disk keep
 * importing: the pre-bundle export (`{ id, timestamp, projectData }`, no
 * media), and the pre-font one (media but no `fonts`/`fontData`).
 */
export function bundleFromJson(parsed: unknown): ProjectBundle {
  const notProject = notAProjectFile(parsed);
  if (notProject) throw new Error(notProject);
  const file = parsed as Partial<InlineBundleFile> & { projectData?: unknown };
  // The editor opens no project without an artboard (canOpenAsProject), or
  // with one it cannot read (damagedArtboard). Checked here, such a file is
  // turned down before anything of it is stored.
  if (!canOpenAsProject(file.projectData)) {
    throw new Error('This file has no artboards, so there is nothing to import.');
  }
  const damaged = damagedArtboard(file.projectData);
  if (damaged) throw new Error(damaged);

  const metas = Array.isArray(file.media) ? file.media : [];
  const media: BundledMedia[] = [];
  const missingMedia: string[] = [];
  for (const meta of metas) {
    const encoded = file.mediaData?.[meta.id];
    // Metadata without payload: nothing to restore, and the same hazard the
    // serialize side has, so it is reported the same way.
    if (!encoded) {
      missingMedia.push(meta.id);
      continue;
    }
    media.push({ meta, blob: base64ToBlob(encoded, meta.mimeType) });
  }

  const fontMetas = Array.isArray(file.fonts) ? file.fonts : [];
  const fonts = decodeFontPayloads(fontMetas, file.fontData);

  return {
    manifest: {
      formatVersion: 1,
      id: typeof file.id === 'string' ? file.id : `project_${Date.now()}`,
      name: typeof file.name === 'string' ? file.name : 'Imported project',
      timestamp: typeof file.timestamp === 'string' ? file.timestamp : new Date().toISOString(),
      projectData: file.projectData as ArtboardState[],
      media: metas,
      ...(fontMetas.length ? { fonts: fontMetas } : {}),
    },
    media,
    fonts,
    missingMedia,
  };
}

/** Total bytes of media, for the "this is big" warnings. */
export function mediaBytes(bundle: ProjectBundle): number {
  return bundle.media.reduce((sum, item) => sum + item.blob.size, 0);
}

/** Total bytes of imported fonts. */
export function fontBytes(bundle: ProjectBundle): number {
  return bundle.fonts.reduce((sum, font) => sum + font.blob.size, 0);
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

// --- helpers ----------------------------------------------------------------

function toIso(value: Date | string | undefined): string {
  if (!value) return new Date().toISOString();
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? new Date().toISOString() : date.toISOString();
}

function fromIso(value: string): Date {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? new Date() : date;
}

/** Blob -> base64 (no data: prefix). FileReader keeps big blobs off the stack. */
export function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result);
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(new Error('Could not read media data.'));
    reader.readAsDataURL(blob);
  });
}

/** base64 -> Blob, decoded in chunks so a 100MB recording does not blow the stack. */
export function base64ToBlob(base64: string, mimeType: string): Blob {
  const binary = atob(base64);
  const chunkSize = 64 * 1024;
  const parts: Uint8Array[] = [];
  for (let offset = 0; offset < binary.length; offset += chunkSize) {
    const slice = binary.slice(offset, offset + chunkSize);
    const bytes = new Uint8Array(slice.length);
    for (let i = 0; i < slice.length; i++) bytes[i] = slice.charCodeAt(i);
    parts.push(bytes);
  }
  return new Blob(parts, { type: mimeType || 'application/octet-stream' });
}
