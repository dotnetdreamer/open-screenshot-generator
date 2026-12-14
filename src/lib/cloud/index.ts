// Saving a project to the cloud, opening one, and sharing one by link.
//
// Everything above `cloudApi` is transport; everything here is the four things a
// person actually does. The rule this file exists to keep is the one in
// links.ts: IndexedDB stays the source of truth for the open project, and
// nothing in here writes to `db.projects` except through `importBundle`, which
// is the same door the local .json import already uses.
//
// The bundle format is shared with bring-your-own-storage on purpose
// (src/lib/account/projectBundle.ts). A project saved to Drive, exported to a
// file and saved here are the same document, so a fix to how recordings or
// imported fonts travel lands in all three at once.

import { db } from '@/database';
import { BASE_PATH } from '@/lib/basePath';
import { ensureUniqueElementIds, normalizeLocalization } from '@/lib/i18n/localization';
import { migrateVideoDevices } from '@/lib/video/migrateVideoDevices';
import {
  collectFontFamilies,
  collectMediaIds,
  importBundle,
  installBundleFiles,
  projectFileOf,
  serializeProject,
  splitProgress,
  type ProjectFile,
} from '@/lib/account/projectBundle';
import { notifyMediaChanged } from '@/lib/mediaStore';
import { packJson, unpackJson } from '@/lib/compressJson';
import type {
  BundledFont,
  BundledFontMeta,
  BundledMedia,
  BundledMediaMeta,
  ProgressFn,
  ProjectBundle,
  ProjectManifest,
} from '@/lib/account/types';
import type { Project } from '@/types/artboard';
import { cloudApi } from './api';
import {
  deleteCloudLink,
  deleteCloudLinkByRecord,
  getCloudLink,
  putCloudLink,
  setCloudLinkSharing,
} from './links';
import type { DiscoverSession } from '@/lib/discover/session';
import {
  CLOUD_FILE_LIMIT,
  CloudDisabledError,
  CloudRequestError,
  CloudSignInRequiredError,
  cloudSentence,
  type CloudAssetSummary,
  type CloudProject,
  type CloudSaveResult,
  type CloudVisibility,
} from './types';

export * from './types';
export { cloudApi } from './api';
export {
  getCloudLink,
  listCloudLinks,
  deleteCloudLink,
  setCloudLinkCollabKey,
  type CloudProjectLink,
} from './links';

/**
 * Something is already up there for this project and it is not what this device
 * last pushed. Carries the remote row so the prompt can name a date, and the
 * local project and account the save was for, since an answer to the prompt
 * only holds for those.
 */
export class CloudConflictError extends Error {
  readonly remote: CloudProject;
  readonly projectId: string;
  readonly accountId: string;
  constructor(remote: CloudProject, projectId: string, accountId: string) {
    super('There is a newer copy of this project in the cloud.');
    this.name = 'CloudConflictError';
    this.remote = remote;
    this.projectId = projectId;
    this.accountId = accountId;
  }
}

// The document is gzipped on its way up and read back by whichever encoding the
// record says it was stored in. Shared with the local version history, which
// stores the same document the same way: see src/lib/compressJson.ts.

// ---------------------------------------------------------------------------
// saving
// ---------------------------------------------------------------------------

export interface SaveToCloudOptions {
  onProgress?: ProgressFn;
  /**
   * Write over this copy: the one the conflict prompt showed and the person
   * chose to replace. Only that one. If another device saved again since, the
   * box refuses and the save asks again with the newer copy.
   *
   * The save refuses by default when the remote row has moved since this device
   * last wrote it, because that means another device saved in between and one of
   * the two copies is about to be lost. The prompt this throws for is the only
   * place that decides which.
   */
  replace?: CloudProject | null;
  /**
   * The account to save as. Taken when the save starts if not given; a caller
   * that makes more requests after the save (a share link) passes the one it
   * took, so all of them go to the same account.
   */
  session?: DiscoverSession | null;
}

export interface SaveToCloudResult {
  project: CloudProject;
  /** Blobs that did not make it. Empty on a clean save. */
  failedAssets: string[];
  /**
   * The ones among them the cloud turned down for size (a 413: the plan's
   * storage, the project's size limit, or one file over the upload cap).
   * Saving again does not change that, so these are reported apart.
   */
  refusedAssets: string[];
  /** The cloud's reason for the first of those, as a sentence. Empty when none. */
  refusedReason: string;
  /**
   * Files the project uses that went nowhere: not on this device, and not in
   * the copy up there. The copy opens without them until they're added again,
   * which saving again doesn't do, so they're reported apart from failedAssets.
   */
  absentAssets: string[];
  /**
   * The account the save went to: the one signed in when it began, whoever is
   * signed in by the time it ends.
   */
  accountId: string;
  /** The local project that was saved. */
  projectId: string;
}

/**
 * Push the local project and everything it references.
 *
 * Two phases, matching the two routes: the document goes first and comes back
 * with the list of blobs the server does not have, then those go one request
 * each. A blob that fails is reported rather than fatal — the document is
 * saved, the project reopens, and the next save retries exactly what is missing.
 */
export async function saveProjectToCloud(
  projectId: string,
  options: SaveToCloudOptions = {}
): Promise<SaveToCloudResult> {
  // One account for the whole save, the one signed in when it was asked for,
  // even if it waits for another save to finish first.
  const asked = { ...options, session: options.session || cloudApi.session() };
  const before = savesRunning.get(projectId);
  const turn = (async () => {
    if (before) await before.catch(() => undefined);
    return saveInTurn(projectId, asked);
  })();
  savesRunning.set(projectId, turn);
  try {
    return await turn;
  } finally {
    if (savesRunning.get(projectId) === turn) savesRunning.delete(projectId);
  }
}

/**
 * The save of each project still running in this tab. A save moves the cloud
 * copy's `updated` with its document and again with every file, and this tab
 * learns the last stamp only when the save ends. A second save that started
 * before then would find the stamp moved and take this tab's own save for
 * another device's, so it waits its turn instead: an auto save and a save by
 * hand, or a save and a share link.
 */
const savesRunning = new Map<string, Promise<unknown>>();

async function saveInTurn(projectId: string, options: SaveToCloudOptions): Promise<SaveToCloudResult> {
  const { onProgress, replace } = options;

  // The link below is written for this account, so the check, the document
  // and every file go out as it too, even when somebody switches accounts
  // while the files are uploading.
  const session = options.session;
  const accountId = session?.viewer?.id ?? null;
  if (!session || !accountId) throw new CloudSignInRequiredError();

  const project = await db.projects.get(projectId);
  if (!project) throw new Error('This project is not in your local library yet.');

  const { expectUpdated, copy } = await assertNoUnexpectedRemote(projectId, accountId, replace ?? null, session);

  onProgress?.('Packaging project', 0);
  const bundle = await serializeProject(project, onProgress);
  const upThere = await filesOnlyUpThere(project, bundle, copy, session);
  for (const asset of upThere) {
    const meta = { ...asset.meta, id: asset.assetId };
    if (asset.kind === 'font') bundle.manifest.fonts = [...(bundle.manifest.fonts ?? []), meta as unknown as BundledFontMeta];
    else bundle.manifest.media = [...bundle.manifest.media, meta as unknown as BundledMediaMeta];
  }
  // An imported font the project uses that it came here without, and that the
  // copy up there hasn't got under its family either: a copy opened without
  // it, or a shared project. Its family alone reads like one of the app's own,
  // so the document lists it, for the next device to say it's missing, and
  // the box asks for it, so the save says so too.
  const familiesUpThere = new Set(upThere.filter((asset) => asset.kind === 'font').map(fontFamilyOf));
  const fontsNowhere = (bundle.missingFonts ?? []).filter(
    (meta) => !familiesUpThere.has(meta.family.trim().toLowerCase())
  );
  if (fontsNowhere.length) bundle.manifest.fonts = [...(bundle.manifest.fonts ?? []), ...fontsNowhere];

  onProgress?.('Compressing', 0.4);
  const { blob: doc, encoding } = await packJson(JSON.stringify(bundle.manifest));

  // With each file's size, so a save the plan cannot take is refused before the
  // box deletes the files this one replaces. The box deletes every file the
  // list leaves out, so it also names the files the project uses that this
  // device doesn't have: the ones only up there, and any picture or imported
  // font the project uses that this device lacks (the box keeps it if it has
  // it). Those aren't sent, so they add nothing.
  const manifestAssets = [
    ...bundle.media.map((item) => ({ id: item.meta.id, kind: 'media' as const, size: item.blob.size })),
    ...bundle.fonts.map((font) => ({ id: font.meta.id, kind: 'font' as const, size: font.blob.size })),
    ...upThere.map((asset) => ({ id: asset.assetId, kind: asset.kind, size: 0 })),
    ...bundle.missingMedia
      .filter((id) => !upThere.some((asset) => asset.assetId === id))
      .map((id) => ({ id, kind: 'media' as const, size: 0 })),
    ...fontsNowhere.map((meta) => ({ id: meta.id, kind: 'font' as const, size: 0 })),
  ];
  // Refused here before anything is sent. The box refuses a longer list too,
  // and one from before December 2026 cut it short and deleted the files it
  // cut, the ones only up there among them (they're listed last).
  if (manifestAssets.length > CLOUD_FILE_LIMIT) {
    throw new CloudRequestError(
      `this project uses ${manifestAssets.length} files, and a cloud copy can hold up to ${CLOUD_FILE_LIMIT}`,
      413
    );
  }

  onProgress?.('Saving project', 0.5);
  let saved: CloudSaveResult;
  try {
    saved = await cloudApi.saveProject(
      {
        projectId,
        name: project.name || 'Untitled project',
        boards: project.projectData?.length ?? 0,
        formatVersion: bundle.manifest.formatVersion,
        doc,
        docEncoding: encoding,
        manifestAssets,
        // Packaging a big project takes a while after the check, and another
        // device can save in that time. The box compares this with its copy.
        expectUpdated,
      },
      session
    );
  } catch (error) {
    // It did: the box refused and sent the copy it has now, so this asks the
    // way the check does. Its other 409, the plan's project limit, has none.
    const current = error instanceof CloudRequestError && error.status === 409 ? error.body.project : null;
    if (current && typeof current === 'object') {
      throw new CloudConflictError(current as CloudProject, projectId, accountId);
    }
    throw error;
  }

  // Uploading only what the server asked for is the whole reason a re-save of a
  // project with a 90MB recording costs a few hundred kilobytes.
  const failedAssets: string[] = [];
  const refusedAssets: string[] = [];
  const absentAssets: string[] = [];
  let refusedReason = '';
  const wanted = saved.missing;
  // Each upload restates `asset_bytes` on the project row and so moves its
  // `updated`. The link has to end up holding the LAST stamp, or the next save
  // compares against one from before the uploads and reports a conflict with
  // itself.
  let updated = saved.project.updated;
  for (const [index, entry] of wanted.entries()) {
    const source =
      entry.kind === 'font'
        ? bundle.fonts.find((font) => font.meta.id === entry.id)
        : bundle.media.find((item) => item.meta.id === entry.id);
    if (!source) {
      // Used by the document, but not on this device (it didn't download, or
      // it was cleared), and the box asks for it, so the copy up there hasn't
      // got it either. Nothing to upload, and the copy is without it.
      absentAssets.push(entry.id);
      continue;
    }
    onProgress?.(`Uploading file ${index + 1} of ${wanted.length}`, 0.5 + (0.5 * index) / wanted.length);
    try {
      const stamp = await cloudApi.uploadAsset(
        saved.project.id,
        {
          assetId: entry.id,
          kind: entry.kind,
          blob: source.blob,
          meta: source.meta as unknown as Record<string, unknown>,
        },
        session
      );
      if (stamp) updated = stamp;
    } catch (error) {
      // One failed recording must not cost the save. It is recorded on the link
      // so the UI can say the copy is partial, and the next save retries it.
      console.error(`Could not upload ${entry.id} to the cloud`, error);
      failedAssets.push(entry.id);
      if (error instanceof CloudSignInRequiredError) throw error;
      if (error instanceof CloudRequestError && error.status === 413) {
        refusedAssets.push(entry.id);
        if (!refusedReason) refusedReason = cloudSentence(error.message);
      }
    }
  }

  const stored: CloudProject = { ...saved.project, updated };
  await putCloudLink(projectId, accountId, stored, failedAssets, absentAssets);
  onProgress?.('Saved', 1);
  return { project: stored, failedAssets, refusedAssets, refusedReason, absentAssets, accountId, projectId };
}

/**
 * Refuse a save that would silently overwrite somebody else's newer copy.
 *
 * Two cases, and they read differently to the person in front of it:
 *   - this device has saved before and the remote row has moved since, so
 *     another device wrote in between
 *   - this device has never saved this project, or the copy it saved was
 *     deleted since, and there is one up there under the same id, which is
 *     the same project saved from a laptop
 *
 * Both raise CloudConflictError so the caller can ask once and retry with
 * `replace`, naming the copy the person saw. A remote row that matches what we
 * last wrote is not a conflict and costs one small request to confirm.
 *
 * Answers with the copy it found: its `updated`, or `none` when there is no
 * copy. The save sends that along and the box refuses it if its copy has moved
 * since, which closes the gap between this check and the save. Also answers
 * with the copy itself, with its list of files when it read one.
 *
 * A check that cannot be made stops the save. The copy it could not see may be
 * exactly the newer one, as when the second page of the list fails and the
 * project was on it, and writing over it unasked is the one thing this is for.
 */
async function assertNoUnexpectedRemote(
  projectId: string,
  accountId: string,
  replace: CloudProject | null,
  session: DiscoverSession
): Promise<{ expectUpdated: string; copy: CloudProject | null }> {
  if (replace) return { expectUpdated: replace.updated, copy: replace };

  const link = await getCloudLink(projectId, accountId);
  if (link) {
    let remote: CloudProject | null = null;
    try {
      remote = await cloudApi.getProject(link.recordId, session);
    } catch (error) {
      throw uncheckedCopy(error);
    }
    if (remote) {
      if (remote.updated !== link.remoteUpdated) throw new CloudConflictError(remote, projectId, accountId);
      return { expectUpdated: remote.updated, copy: remote };
    }
    // The copy the link names was deleted elsewhere, so the link goes. Another
    // device may have saved the project again since, as a new copy under the
    // same id, and the box would write this save over that one. The list below
    // finds it. With none there, saving recreates the project, which is what
    // the user asked for.
    await deleteCloudLink(projectId);
  }

  let listed: CloudProject[] = [];
  try {
    listed = (await cloudApi.listProjects(session)).projects;
  } catch (error) {
    throw uncheckedCopy(error);
  }
  const existing = listed.find((entry) => entry.projectId === projectId);
  if (existing) throw new CloudConflictError(existing, projectId, accountId);
  return { expectUpdated: 'none', copy: null };
}

/**
 * The files of the copy up there that the project still uses and this device
 * doesn't have: a picture or an imported font that didn't download when the
 * project was opened here, or that went with the browser's data since. The
 * box deletes every file a save doesn't list, so a save that left these off
 * would lose them for good while the document still uses them.
 *
 * The copy's list of files is what the check before the save read. A copy
 * named by the conflict prompt comes without one, so it's read here, and only
 * when something is missing here. A list that can't be read stops the save,
 * as the check does.
 */
async function filesOnlyUpThere(
  project: Project,
  bundle: ProjectBundle,
  copy: CloudProject | null,
  session: DiscoverSession
): Promise<CloudAssetSummary[]> {
  if (!copy) return [];
  const fontsHere = new Set(bundle.fonts.map((font) => font.meta.family.toLowerCase()));
  const fontsNotHere = new Set(
    collectFontFamilies(project.projectData)
      .map((family) => family.toLowerCase())
      .filter((family) => !fontsHere.has(family))
  );
  // A family with no font here is usually one of the app's own, not an
  // imported font that went missing, so only the copy's list can tell.
  if (bundle.missingMedia.length === 0 && fontsNotHere.size === 0) return [];
  let assets = copy.assets;
  if (!assets) {
    try {
      assets = (await cloudApi.getProject(copy.id, session))?.assets ?? [];
    } catch (error) {
      throw uncheckedFiles(error);
    }
  }
  const pictures = new Set(bundle.missingMedia);
  return assets.filter((asset) => {
    if (asset.kind === 'font') {
      const family = fontFamilyOf(asset);
      return !!family && fontsNotHere.has(family);
    }
    return pictures.has(asset.assetId);
  });
}

/** The family of a font the box holds, lower case, or '' when its details lack one. */
function fontFamilyOf(asset: CloudAssetSummary): string {
  return typeof asset.meta?.family === 'string' ? asset.meta.family.trim().toLowerCase() : '';
}

/** Why a save stopped when the copy's list of files couldn't be read: as uncheckedCopy. */
function uncheckedFiles(error: unknown): unknown {
  if (error instanceof CloudSignInRequiredError || error instanceof CloudDisabledError) return error;
  if (error instanceof CloudRequestError && error.status === 0) return error;
  console.error('Could not read which files the cloud copy of this project has', error);
  return new CloudRequestError(
    'the cloud could not say which files it has for this project, so nothing was saved',
    error instanceof CloudRequestError ? error.status : 0
  );
}

/**
 * Why a save stopped when the check for another copy failed. A lost connection
 * and a lapsed sign-in already say the right thing; anything else would say
 * only that a request failed, which is not why nothing was saved.
 */
function uncheckedCopy(error: unknown): unknown {
  if (error instanceof CloudSignInRequiredError || error instanceof CloudDisabledError) return error;
  if (error instanceof CloudRequestError && error.status === 0) return error;
  console.error('Could not check the cloud for another copy of this project', error);
  return new CloudRequestError(
    'the cloud could not say whether it has a newer copy of this project, so nothing was saved',
    error instanceof CloudRequestError ? error.status : 0
  );
}

// ---------------------------------------------------------------------------
// opening
// ---------------------------------------------------------------------------

/** Where a bundle's bytes come from: the owner's routes, or a share slug. */
interface BundleSource {
  doc(): Promise<Blob>;
  asset(assetId: string): Promise<Blob>;
}

/** The files of a cloud project that didn't download when it was opened here. */
export interface LeftBehind {
  media: BundledMediaMeta[];
  fonts: BundledFontMeta[];
}

/**
 * Rebuild a ProjectBundle from a stored document plus whichever blobs are there.
 *
 * A blob that will not load is skipped rather than fatal, matching how the Drive
 * provider and `bundleFromJson` both treat metadata with no payload: the project
 * comes back with that one element blank, which beats refusing to open it. The
 * ones that didn't download are listed in `notDownloaded`, so the open can say
 * so, and downloadLeftBehind can fetch them later: they are still up there.
 * The ones the document uses that aren't up there at all are in `notUpThere`.
 */
async function fetchBundle(
  summary: CloudProject,
  source: BundleSource,
  onProgress?: ProgressFn
): Promise<ProjectBundle & { notDownloaded: LeftBehind; notUpThere: string[] }> {
  onProgress?.('Reading project', 0);
  const manifest = JSON.parse(
    await unpackJson(await source.doc(), summary.docEncoding)
  ) as ProjectManifest;

  if (!Array.isArray(manifest.projectData)) {
    throw new Error('That cloud project is missing its artboard data.');
  }

  // The manifest is the authority on what the document references; the server's
  // asset index is only consulted for the metadata of anything the manifest
  // somehow lacks. Keeps a restore identical to the local .json import.
  const byId = new Map<string, CloudAssetSummary>();
  for (const entry of summary.assets ?? []) byId.set(entry.assetId, entry);

  const mediaMetas: BundledMediaMeta[] = Array.isArray(manifest.media) ? [...manifest.media] : [];
  const fontMetas: BundledFontMeta[] = Array.isArray(manifest.fonts) ? [...manifest.fonts] : [];
  // What the manifest lacks: an editor from before December 2026 left a file
  // that this device didn't have off it when it saved, and the box keeps such
  // a file now (060_projects.pb.js). The box's list has its details, so it
  // comes down like the rest, as long as the document still uses it.
  // A file the document uses that isn't up there at all, listed or not, is
  // counted: its upload failed, or the device that saved didn't have it. The
  // open says so, since downloading again won't bring it.
  const notUpThere: string[] = [];
  const listedMedia = new Set(mediaMetas.map((meta) => meta.id));
  for (const id of collectMediaIds(manifest.projectData)) {
    if (listedMedia.has(id)) continue;
    const entry = byId.get(id);
    if (entry?.kind !== 'media' || !entry.meta) {
      notUpThere.push(id);
      continue;
    }
    mediaMetas.push({ ...(entry.meta as unknown as BundledMediaMeta), id });
    listedMedia.add(id);
  }
  const familiesUsed = new Set(collectFontFamilies(manifest.projectData).map((family) => family.toLowerCase()));
  const listedFonts = new Set(fontMetas.map((meta) => meta.id));
  const familiesListed = new Set(fontMetas.map((meta) => String(meta.family).toLowerCase()));
  for (const entry of byId.values()) {
    const family = typeof entry.meta?.family === 'string' ? entry.meta.family.toLowerCase() : '';
    if (entry.kind !== 'font' || listedFonts.has(entry.assetId) || !familiesUsed.has(family) || familiesListed.has(family)) continue;
    fontMetas.push({ ...(entry.meta as unknown as BundledFontMeta), id: entry.assetId });
    listedFonts.add(entry.assetId);
    familiesListed.add(family);
  }
  manifest.media = mediaMetas;
  if (fontMetas.length) manifest.fonts = fontMetas;

  const total = mediaMetas.length + fontMetas.length;
  let done = 0;
  const notDownloaded: LeftBehind = { media: [], fonts: [] };

  const media: BundledMedia[] = [];
  for (const meta of mediaMetas) {
    done += 1;
    onProgress?.(`Downloading media ${done} of ${total}`, total ? done / total : 1);
    if (!byId.has(meta.id)) {
      notUpThere.push(meta.id);
      continue;
    }
    try {
      media.push({ meta, blob: await source.asset(meta.id) });
    } catch (error) {
      console.error(`Could not download ${meta.id} from the cloud`, error);
      notDownloaded.media.push(meta);
    }
  }

  const fonts: BundledFont[] = [];
  for (const meta of fontMetas) {
    done += 1;
    onProgress?.(`Downloading fonts`, total ? done / total : 1);
    if (!byId.has(meta.id)) {
      notUpThere.push(meta.id);
      continue;
    }
    try {
      fonts.push({ meta, blob: await source.asset(meta.id) });
    } catch (error) {
      console.error(`Could not download the font ${meta.family}`, error);
      notDownloaded.fonts.push(meta);
    }
  }

  // Empty because nothing local was dropped here: this bundle is being read
  // back off the wire, and notUpThere is the server's copy being incomplete
  // rather than this device's. See ProjectBundle.missingMedia.
  return { manifest, media, fonts, missingMedia: [], notDownloaded, notUpThere };
}

/**
 * The same normalization the local load path runs.
 *
 * A project saved by an older build comes back on the current element shapes:
 * `ensureUniqueElementIds` repairs boards an older Duplicate Artboard aliased,
 * and `normalizeLocalization` re-stamps the language config and sweeps overrides
 * whose element or language is gone. Both return their input by reference when
 * there is nothing to fix.
 */
function normalize(bundle: ProjectBundle): ProjectBundle {
  bundle.manifest.projectData = normalizeLocalization(
    ensureUniqueElementIds(migrateVideoDevices(bundle.manifest.projectData))
  );
  return bundle;
}

/**
 * A local project id for a copy.
 *
 * Same millisecond-timestamp shape the editor mints for a new project, plus a
 * random tail: a copy is imported under this id, so a collision with an existing
 * local project would silently replace it.
 */
export function newLocalProjectId(): string {
  return `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

export interface OpenFromCloudOptions {
  onProgress?: ProgressFn;
  /**
   * Import under a fresh local id instead of the project's own.
   *
   * The default is to restore over the local row, which is what "open my cloud
   * copy" means when the two are the same project. The dialog offers this when
   * the local copy is the newer of the two, so nobody loses today's work to
   * yesterday's backup.
   */
  asCopy?: boolean;
  /** Passed to importBundle: runs before the local row is written. */
  beforeWrite?: (projectId: string, name: string) => Promise<void>;
  /** Passed to importBundle: runs the write of the local row, and can refuse it. */
  guardRowWrite?: (write: () => Promise<unknown>) => Promise<unknown>;
}

/** What an open from the cloud brought, and the files it came without. */
export interface OpenedFromCloud {
  project: Project;
  /** Files that are up there but didn't download. */
  notDownloaded: number;
  /** Those files, for downloadLeftBehind. */
  leftBehind: LeftBehind;
  /** Files the document uses that the copy up there doesn't have. */
  notUpThere: number;
}

/** Pull one of the account's own cloud projects into the local library. */
export async function loadProjectFromCloud(
  recordId: string,
  options: OpenFromCloudOptions = {}
): Promise<OpenedFromCloud> {
  const { onProgress, asCopy, beforeWrite, guardRowWrite } = options;
  // One account for every read, the one the link below is written for.
  const session = cloudApi.session();
  const accountId = session?.viewer?.id ?? null;
  if (!session || !accountId) throw new CloudSignInRequiredError();

  const summary = await cloudApi.getProject(recordId, session);
  if (!summary) throw new CloudRequestError('That project is no longer in your cloud.', 404);

  // Downloading and then writing the blobs to this device are both slow enough
  // to be worth reporting, and splitProgress keeps them on one rising bar.
  const progress = splitProgress(onProgress);
  const fetched = await fetchBundle(
    summary,
    {
      doc: () => cloudApi.fetchDoc(recordId, session),
      asset: (assetId) => cloudApi.fetchAsset(recordId, assetId, session),
    },
    progress.download
  );
  const bundle = normalize(fetched);

  const localId = asCopy ? newLocalProjectId() : summary.projectId;
  const project = await importBundle(bundle, {
    projectId: localId,
    name: asCopy ? `${summary.name} copy` : summary.name,
    onProgress: progress.install,
    beforeWrite,
    guardRowWrite,
  });

  // A copy is a new project with no cloud row of its own. Only the in-place
  // restore inherits the link, and it inherits the remote's `updated` too, so
  // the next save from this device is not immediately a conflict with itself.
  // The files the copy up there doesn't have go on the link too, so a share
  // link copied from here says the copy is without them.
  if (!asCopy) await putCloudLink(localId, accountId, summary, [], fetched.notUpThere);
  return openedWith(project, fetched);
}

/**
 * One of the account's cloud projects as one project file, the same one Export
 * project writes, without opening it on this device.
 *
 * A file that is up there but fails to come down fails the whole download, so
 * a copy somebody keeps is never short of a picture without saying so. Files
 * the copy up there never had are counted in `missingFiles` instead, since
 * trying again won't bring them.
 */
export async function fetchCloudProjectFile(recordId: string, onProgress?: ProgressFn): Promise<ProjectFile> {
  const session = cloudApi.session();
  if (!session?.viewer?.id) throw new CloudSignInRequiredError();

  const summary = await cloudApi.getProject(recordId, session);
  if (!summary) throw new CloudRequestError('That project is no longer in your cloud.', 404);

  const fetched = await fetchBundle(
    summary,
    {
      doc: () => cloudApi.fetchDoc(recordId, session),
      asset: (assetId) => cloudApi.fetchAsset(recordId, assetId, session),
    },
    onProgress
  );
  const failed = fetched.notDownloaded.media.length + fetched.notDownloaded.fonts.length;
  if (failed) {
    throw new Error(`${failed} ${failed === 1 ? 'file' : 'files'} in this project didn't download. Try again`);
  }
  return projectFileOf(fetched);
}

function openedWith(project: Project, fetched: { notDownloaded: LeftBehind; notUpThere: string[] }): OpenedFromCloud {
  const leftBehind = fetched.notDownloaded;
  return {
    project,
    notDownloaded: leftBehind.media.length + leftBehind.fonts.length,
    leftBehind,
    notUpThere: fetched.notUpThere.length,
  };
}

/** Where downloadLeftBehind fetches from: one of the account's projects, or a share link. */
export type LeftBehindSource = { recordId: string } | { slug: string };

/**
 * Fetch the files an open from the cloud left behind, onto this device.
 *
 * Only the files: the project isn't written, so edits made since the open
 * stay. They land under the ids the document already uses, and the canvas
 * picks them up (notifyMediaChanged). Returns the ones that still didn't come.
 */
export async function downloadLeftBehind(from: LeftBehindSource, left: LeftBehind): Promise<LeftBehind> {
  let fetchAsset: (assetId: string) => Promise<Blob>;
  if ('slug' in from) {
    fetchAsset = (assetId) => cloudApi.fetchSharedAsset(from.slug, assetId);
  } else {
    const session = cloudApi.session();
    if (!session?.viewer?.id) throw new CloudSignInRequiredError();
    fetchAsset = (assetId) => cloudApi.fetchAsset(from.recordId, assetId, session);
  }
  const still: LeftBehind = { media: [], fonts: [] };
  const media: BundledMedia[] = [];
  const fonts: BundledFont[] = [];
  for (const meta of left.media) {
    try {
      media.push({ meta, blob: await fetchAsset(meta.id) });
    } catch (error) {
      console.error(`Could not download ${meta.id} from the cloud`, error);
      still.media.push(meta);
    }
  }
  for (const meta of left.fonts) {
    try {
      fonts.push({ meta, blob: await fetchAsset(meta.id) });
    } catch (error) {
      console.error(`Could not download the font ${meta.family}`, error);
      still.fonts.push(meta);
    }
  }
  if ((await installBundleFiles(media, fonts)) > 0) notifyMediaChanged();
  return still;
}

/**
 * Open a project somebody shared by link.
 *
 * Always a copy, always under a new local id, and never linked to the cloud row:
 * the recipient did not save this and must not be offered an overwrite of
 * somebody else's project. Works signed out, which is the point of a link.
 */
export async function openSharedProject(
  slug: string,
  onProgress?: ProgressFn
): Promise<OpenedFromCloud> {
  const summary = await cloudApi.getShared(slug);
  if (!summary) throw new CloudRequestError('That link is not valid any more.', 404);

  const progress = splitProgress(onProgress);
  const fetched = await fetchBundle(
    summary,
    {
      doc: () => cloudApi.fetchSharedDoc(slug),
      asset: (assetId) => cloudApi.fetchSharedAsset(slug, assetId),
    },
    progress.download
  );

  const project = await importBundle(normalize(fetched), {
    projectId: newLocalProjectId(),
    name: summary.name,
    onProgress: progress.install,
  });
  return openedWith(project, fetched);
}

// ---------------------------------------------------------------------------
// listing, deleting, sharing
// ---------------------------------------------------------------------------

/** The account's projects, and which account they are: see `cloudApi.listProjects`. */
export async function listCloudProjects(): Promise<{
  projects: CloudProject[];
  limit: number;
  accountId: string | null;
}> {
  return cloudApi.listProjects();
}

export async function deleteCloudProject(recordId: string): Promise<void> {
  await cloudApi.deleteProject(recordId);
  await deleteCloudLinkByRecord(recordId);
}

/**
 * Turn the shareable link on or off, and remember which.
 *
 * Turning it on always produces a NEW slug, including when it was already on.
 * That is the server's decision and it is the right one: "stop sharing" has to
 * be final, so a revoked URL can never be reissued.
 *
 * Goes out as `session` when given: the account a save just went to, so the
 * link is for that save's copy even if somebody changes accounts meanwhile.
 */
export async function setCloudProjectShared(
  recordId: string,
  localProjectId: string | null,
  on: boolean,
  session?: DiscoverSession | null
): Promise<{ visibility: CloudVisibility; shareSlug: string; updated: string; url: string }> {
  const result = await cloudApi.setShared(recordId, on, session || cloudApi.session());
  if (localProjectId) {
    await setCloudLinkSharing(localProjectId, recordId, result.visibility, result.shareSlug, result.updated);
  }
  return { ...result, url: result.shareSlug ? buildShareUrl(result.shareSlug) : '' };
}

/**
 * The URL a person copies.
 *
 * Built from where the editor is actually running rather than from a configured
 * origin: the same build serves editor.openscrgen.app, a GitHub Pages sub-path
 * and localhost, and a link that always pointed at production would be wrong on
 * two of the three.
 */
export function buildShareUrl(slug: string): string {
  if (typeof window === 'undefined') return '';
  return `${window.location.origin}${BASE_PATH}/?shared=${encodeURIComponent(slug)}`;
}

/** The `?shared=` slug on the current URL, if there is one. */
export function readSharedSlugFromUrl(): string | null {
  if (typeof window === 'undefined') return null;
  const slug = new URLSearchParams(window.location.search).get('shared');
  return slug && /^[a-z0-9]{22}$/.test(slug) ? slug : null;
}

/** Take `?shared=` back off the URL once it has been acted on. */
export function clearSharedSlugFromUrl(): void {
  if (typeof window === 'undefined') return;
  const url = new URL(window.location.href);
  if (!url.searchParams.has('shared')) return;
  url.searchParams.delete('shared');
  window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
}
