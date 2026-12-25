"use client";

// Send the finished artboards straight to App Store Connect or Google Play.
//
// The dialog is one screen rather than a wizard because every field except the
// credentials is a dropdown with a sensible default: pick the store, confirm
// where it lands, tick the boards, upload. Rendering happens at upload time
// through the callback the editor passes in, since only the layout can reach
// the live canvas DOM (and can convert the canvas to another App Store size
// first, exactly like the export dialog does).
//
// An artboard carrying a recording is an App Preview, and goes up as a VIDEO
// rather than as a still of its first frame. That takes a second capture
// callback, because a preview is encoded rather than photographed: minutes of
// work per board instead of milliseconds, its own accepted sizes, and Apple's
// 15 to 30 second rule. Google Play has no video upload at all (its listing
// takes a YouTube link, typed into the Play console), so preview boards are
// blocked there rather than flattened.
//
// Desktop only. api.appstoreconnect.apple.com sends no CORS headers, so a
// browser tab cannot call it at all; the Tauri build goes out through Rust.

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangleIcon,
  CheckCircle2Icon,
  ClapperboardIcon,
  ExternalLinkIcon,
  KeyRoundIcon,
  LanguagesIcon,
  Loader2Icon,
  MonitorDownIcon,
  RefreshCwIcon,
  TrendingUpIcon,
  UploadCloudIcon,
} from 'lucide-react';
import { recordScreenshotUpload } from '@/lib/growth/events';
import { setGrowthSettings } from '@/lib/growth/settings';
import { playAppId } from '@/lib/growth/stores';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { Progress } from '@/components/ui/progress';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { openExternal } from '@/lib/desktop';
import { uploadFontWarning } from '@/lib/exportNotice';
import { DEVICE_FORMAT_PRESETS, detectArtboardsFormat, type DeviceFormat } from '@/lib/deviceRegistry';
import { localeLabel } from '@/lib/i18n/locales';
import { analyzeArtboardForVideo } from '@/lib/video/videoExport';
import { projectHasVideoContent } from '@/lib/video/content';
import { isStoreVideoBoard } from '@/lib/storePreview/posterFrame';
import { sizeOnDevice } from '@/lib/deviceSets/sets';
import { getBaseLocale, getProjectLocales } from '@/lib/i18n/localization';
import { projectArtboards } from '@/lib/i18n/project';
import type { ArtboardState, Size } from '@/types/artboard';
import { uploadAppStoreScreenshotsForLocales } from '@/lib/publish/appStoreConnect';
import { uploadPlayScreenshotsForLanguages } from '@/lib/publish/googlePlay';
import {
  appleLocaleFor,
  appleUploadDevice,
  defaultAppStoreUploadSize,
  isAppleWatchSize,
  localeForAppleLocale,
  localeForPlayLanguage,
  missesRequiredIphoneSlot,
  playLanguageFor,
  uploadSizeApplies,
} from '@/lib/publish/storeTargets';
import {
  MAX_PREVIEWS_PER_SET,
  MAX_SCREENSHOTS_PER_SET,
  PLAY_IMAGE_TARGETS,
  PREVIEW_MAX_SECONDS,
  PREVIEW_MIN_SECONDS,
  StoreAuthError,
  appleDisplayAwaitingUpload,
  appleTargetForSize,
  isPlayFoldableSize,
  isStorePublishingAvailable,
  listAppStoreApps,
  listAppStoreLocalizations,
  listAppStoreVersions,
  listPlayLanguages,
  nearestAppleSizes,
  previewRenderSizeFor,
  serviceAccountEmail,
  suggestPlayImageType,
  uploadAppStoreScreenshots,
  uploadPlayScreenshots,
  useStoreCredentials,
  validatePlayImage,
  type AppStoreApp,
  type AppStoreLocalization,
  type AppStoreVersion,
  type PlayListing,
  type PublishImage,
  type PublishProgress,
  type PublishResult,
  type PublishVideo,
  type StoreId,
} from '@/lib/publish';
import { AppStoreCredentialsForm, PlayCredentialsForm } from './StoreCredentialsForms';

const DESKTOP_DOWNLOAD_URL = 'https://openscrgen.app';

/** "Current canvas" plus the store's own sizes, reusing the export presets. */
const FORMAT_CHOICES: Record<StoreId, DeviceFormat[]> = {
  appstore: ['ios', 'ipad-pro-13', 'ipad-11'],
  playstore: ['android', 'tablet-7', 'tablet-10'],
};

/** Why Replace waits for a moment after the dialog opens. Said in the footer only, since nothing is wrong. */
const MEASURING = 'Measuring the App Previews';

const STORE_LABELS: Record<StoreId, string> = {
  appstore: 'App Store Connect',
  playstore: 'Google Play',
};

/** "9 screenshots and 2 App Previews", counting only what there is. */
function uploadedSummary(result: PublishResult): string {
  const videos = result.uploadedVideos ?? 0;
  const images = result.uploaded - videos;
  const parts: string[] = [];
  if (images > 0) parts.push(`${images} screenshot${images === 1 ? '' : 's'}`);
  if (videos > 0) parts.push(`${videos} App Preview${videos === 1 ? '' : 's'}`);
  return parts.length > 0 ? parts.join(' and ') : 'Nothing';
}

/**
 * Both stores show the uploaded file name and nothing else, and the editor
 * names a board "01_Feature_One.png", so five languages arrive looking
 * identical and a converted size is indistinguishable from the original.
 * Tokens are appended, never substituted, and only when the name does not
 * already carry them.
 */
function describeImage(image: PublishImage, locale: string | null): PublishImage {
  const stem = image.fileName.replace(/\.png$/i, '');
  const size = `${image.width}x${image.height}`;
  const parts = [stem];
  if (locale && !stem.includes(locale)) parts.push(locale);
  if (!stem.includes(size)) parts.push(size);
  return { ...image, locale: locale ?? undefined, fileName: `${parts.join('_')}.png` };
}

/** The same for a preview, whose name has to survive next to its stills. */
function describeVideo(video: PublishVideo, locale: string | null): PublishVideo {
  const stem = video.fileName.replace(/\.mp4$/i, '');
  const size = `${video.width}x${video.height}`;
  const parts = [stem];
  if (locale && !stem.includes(locale)) parts.push(locale);
  if (!stem.includes(size)) parts.push(size);
  return { ...video, locale: locale ?? undefined, fileName: `${parts.join('_')}.mp4` };
}

export interface PublishDialogProps {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  /** The BASE document, every language. The project's locales are read off it. */
  artboards: ArtboardState[];
  /** The language the editor is showing, null for the base language. */
  activeLocale?: string | null;
  /**
   * Render the chosen artboards to PNG bytes. `formatId` null keeps the canvas
   * as it is; a preset converts it in memory first and restores afterwards.
   * `locale` null renders the base language, anything else renders that
   * language's projection, which is the whole point of uploading per language.
   */
  onCapture: (
    artboardIds: string[],
    formatId: DeviceFormat | null,
    locale?: string | null
  ) => Promise<PublishImage[]>;
  /**
   * Encode the chosen App Preview boards to MP4 bytes, in memory.
   *
   * Separate from onCapture because the work is different in kind: the boards
   * have to be mounted and played through frame by frame, at the sizes Apple
   * takes for video, which are not the screenshot sizes. Absent on a build
   * that cannot encode, in which case preview boards are blocked with a reason.
   */
  onCaptureVideos?: (
    artboardIds: string[],
    options: {
      locale?: string | null;
      /** The chosen size, applied to a preview exactly as it is to a screenshot. */
      formatId?: DeviceFormat | null;
      platform?: string | null;
      keepOverlays: boolean;
      onProgress?: (progress: {
        boardName: string;
        boardIndex: number;
        boardCount: number;
        frame: number;
        totalFrames: number;
      }) => void;
      /** Aborts the encode in flight. Encoding a board runs for minutes. */
      signal?: AbortSignal;
    }
  ) => Promise<{ videos: PublishVideo[]; warnings: string[] }>;
  /**
   * The project being uploaded, for the Growth timeline: an App Store upload
   * is recorded there with the version it went to, so the conversion before
   * and after that version can be compared and the project opened again.
   */
  projectId?: string | null;
  projectName?: string;
  /** Open Growth on the timeline, from the success panel. */
  onOpenGrowth?: () => void;
}

/** What the dialog needs to know about one App Preview board before uploading. */
interface PreviewInfo {
  /** What the encoder will actually produce, which Apple holds to 15 to 30 seconds. */
  durationSeconds: number;
  /** False when the board has motion but no recording, which is not uploadable. */
  hasVideo: boolean;
}

export function PublishDialog({
  isOpen,
  onOpenChange,
  artboards,
  activeLocale = null,
  onCapture,
  onCaptureVideos,
  projectId,
  projectName,
  onOpenGrowth,
}: PublishDialogProps) {
  const { credentials, saveAppStore, savePlay } = useStoreCredentials();
  const [mounted, setMounted] = useState(false);
  const [store, setStore] = useState<StoreId>('appstore');
  const [editingCredentials, setEditingCredentials] = useState(false);

  // App Store destination. Each list keeps the app or version it was read
  // for, and counts only while that app or version is the one picked. Until
  // the new one's list arrives there is none, so a version or language of the
  // app picked before can never be where an upload goes.
  const [apps, setApps] = useState<AppStoreApp[] | null>(null);
  const [appId, setAppId] = useState('');
  const [versionList, setVersionList] = useState<{ appId: string; list: AppStoreVersion[] } | null>(null);
  const [versionId, setVersionId] = useState('');
  const [localizationList, setLocalizationList] = useState<{
    versionId: string;
    list: AppStoreLocalization[];
  } | null>(null);
  const [localizationId, setLocalizationId] = useState('');
  // Counts presses of the reload button, which reads the lists below again.
  const [destinationReloads, setDestinationReloads] = useState(0);
  const versions = versionList && versionList.appId === appId ? versionList.list : null;
  const localizations =
    localizationList && localizationList.versionId === versionId ? localizationList.list : null;

  // Play destination
  const [languages, setLanguages] = useState<PlayListing[] | null>(null);
  const [language, setLanguage] = useState('en-US');
  const [imageType, setImageType] = useState('phoneScreenshots');
  // Until the user picks a slot themselves, the slot follows the board size.
  const [imageTypePicked, setImageTypePicked] = useState(false);

  // Which project language gets rendered, and whether every one of them goes up
  // in a single run. Both are inert on a project with no languages.
  const [captureLocale, setCaptureLocale] = useState<string>(
    () => activeLocale ?? getBaseLocale(artboards)
  );
  const [uploadAllLanguages, setUploadAllLanguages] = useState(false);

  const [formatId, setFormatId] = useState<DeviceFormat | 'current'>('current');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  // Off by default: adding is recoverable, deleting someone's live screenshots
  // is not. The user opts into the destructive path deliberately.
  const [replaceExisting, setReplaceExisting] = useState(false);

  // What each App Preview board will encode to in each project language, by
  // language code and then artboard id: a language can carry a recording of
  // its own, of its own length. Null until the analysis below has run, which
  // is async because recording lengths live in the media table.
  const [previewInfos, setPreviewInfos] = useState<Record<string, Record<string, PreviewInfo>> | null>(null);
  // On by default, matching the App Preview export dialog: guideline 2.3.4
  // allows text and gesture hints over the footage, and a preview stripped of
  // the words the board was designed around is rarely what the user meant.
  const [keepOverlays, setKeepOverlays] = useState(true);
  const [encoding, setEncoding] = useState<{ boardName: string; percent: number } | null>(null);
  // Encoding is the only stage long enough to be worth interrupting, so it is
  // the only one with a way out.
  const encodeAbortRef = useRef<AbortController | null>(null);
  // True while a run sends to the store, set and read without waiting for a
  // render (see dismiss).
  const sendingRef = useRef(false);

  const [loadingDestination, setLoadingDestination] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [progress, setProgress] = useState<PublishProgress | null>(null);
  const [result, setResult] = useState<PublishResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => setMounted(true), []);

  const storeCredentials = store === 'appstore' ? credentials.appstore : credentials.playstore;
  const hasCredentials = !!storeCredentials;

  // Fresh dialog, fresh outcome: a stale success panel from the previous run
  // would read as if this one had already finished. Replace deletes what the
  // listing holds, so every opening starts with it off and the user turns it
  // on for the upload in front of them. The language to render is set again
  // below, from the listing the dialog still points at.
  useEffect(() => {
    if (!isOpen) return;
    setResult(null);
    setError(null);
    setProgress(null);
    setSelectedIds(artboards.map((artboard) => artboard.id));
    setCaptureLocale(activeLocale ?? getBaseLocale(artboards));
    setUploadAllLanguages(false);
    setReplaceExisting(false);
    setEncoding(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  // Screenshot boards only: an App Preview board goes up as a video.
  const screenshotBoards = useMemo(
    () => artboards.filter((artboard) => !projectHasVideoContent([artboard])),
    [artboards]
  );
  const requiredIphoneMissing = useMemo(
    () => missesRequiredIphoneSlot(screenshotBoards.map((artboard) => artboard.size)),
    [screenshotBoards]
  );

  // The size starts where the store wants it. iPhone boards at a size App Store
  // Connect does not require go up at the required one, so the listing can be
  // submitted. Switching store starts that store over, which also keeps an App
  // Store size from staying picked on the Play side.
  useEffect(() => {
    if (!isOpen) return;
    setFormatId(
      store === 'appstore'
        ? defaultAppStoreUploadSize(
            screenshotBoards.map((artboard) => artboard.size),
            detectArtboardsFormat(screenshotBoards)
          )
        : 'current'
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, store]);

  /**
   * Work out how long each App Preview board runs in each language, so the
   * row can say whether Apple will take it BEFORE the user spends minutes
   * encoding one that gets rejected for being 8 seconds long.
   */
  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    (async () => {
      const codes = [getBaseLocale(artboards), ...getProjectLocales(artboards).map((entry) => entry.code)];
      // A board a language changes nothing on comes back as the same object,
      // so it is measured once for every language that shows it.
      const measured = new Map<ArtboardState, PreviewInfo>();
      const byLanguage: Record<string, Record<string, PreviewInfo>> = {};
      for (const code of codes) {
        const infos: Record<string, PreviewInfo> = {};
        for (const [index, board] of projectArtboards(artboards, code).entries()) {
          // A language that hides the recording still gets an entry, saying so.
          if (!projectHasVideoContent([artboards[index]]) && !projectHasVideoContent([board])) continue;
          let info = measured.get(board);
          if (!info) {
            try {
              const analysis = await analyzeArtboardForVideo(board);
              info = {
                durationSeconds: board.previewDurationSeconds ?? analysis.suggestedDuration,
                hasVideo: analysis.hasVideo,
              };
            } catch {
              // An unreadable recording should not take the dialog down; the
              // row falls back to "no recording yet", which is the safe answer.
              info = { durationSeconds: 0, hasVideo: false };
            }
            measured.set(board, info);
          }
          infos[board.id] = info;
        }
        byLanguage[code] = infos;
      }
      if (!cancelled) setPreviewInfos(byLanguage);
    })();
    return () => {
      cancelled = true;
    };
  }, [isOpen, artboards]);

  useEffect(() => {
    setEditingCredentials(false);
  }, [store]);

  const loadAppStoreDestination = useCallback(async () => {
    if (!credentials.appstore) return;
    setLoadingDestination(true);
    setError(null);
    try {
      const list = await listAppStoreApps(credentials.appstore);
      setApps(list);
      if (list.length && !list.some((app) => app.id === appId)) setAppId(list[0].id);
    } catch (loadError) {
      setApps(null);
      setError(loadError instanceof Error ? loadError.message : 'Could not reach App Store Connect.');
      if (loadError instanceof StoreAuthError) setEditingCredentials(true);
    } finally {
      setLoadingDestination(false);
    }
  }, [credentials.appstore, appId]);

  const loadPlayDestination = useCallback(async () => {
    if (!credentials.playstore) return;
    setLoadingDestination(true);
    setError(null);
    try {
      const list = await listPlayLanguages(credentials.playstore);
      setLanguages(list);
      if (list.length && !list.some((listing) => listing.language === language)) {
        setLanguage(list[0].language);
      }
    } catch (loadError) {
      setLanguages(null);
      setError(loadError instanceof Error ? loadError.message : 'Could not reach Google Play.');
      if (loadError instanceof StoreAuthError) setEditingCredentials(true);
    } finally {
      setLoadingDestination(false);
    }
  }, [credentials.playstore, language]);

  // Load the destination lists once the dialog is open with usable keys. Only
  // fires when there is nothing loaded yet, so reopening the dialog does not
  // re-hit the API on every render.
  useEffect(() => {
    if (!isOpen || !isStorePublishingAvailable() || editingCredentials) return;
    if (store === 'appstore' && credentials.appstore && apps === null) void loadAppStoreDestination();
    if (store === 'playstore' && credentials.playstore && languages === null) void loadPlayDestination();
  }, [
    isOpen,
    store,
    editingCredentials,
    credentials.appstore,
    credentials.playstore,
    apps,
    languages,
    loadAppStoreDestination,
    loadPlayDestination,
  ]);

  // Versions follow the app, localizations follow the version. Picking an app
  // or a version clears what was picked under it at once, before its list
  // is asked for, and an app with no version open for edits picks none.
  useEffect(() => {
    setVersionId('');
    setLocalizationId('');
    // A failure to read the last app's versions is not this one's.
    setError(null);
  }, [appId]);

  // The reload button reads the app's versions and the version's languages
  // again too, so a language added in App Store Connect since shows up. What
  // is picked stays picked while Apple still lists it.
  useEffect(() => {
    if (!appId || !credentials.appstore) return;
    let cancelled = false;
    (async () => {
      try {
        const list = await listAppStoreVersions(credentials.appstore!, appId);
        if (cancelled) return;
        setVersionList({ appId, list });
        // Only ever preselect a version Apple will actually accept screenshots
        // for. Falling back to list[0] would arm the Upload button against a
        // frozen version and turn a clear warning into a 409 mid-upload.
        const editable = list.find((version) => version.editable)?.id ?? '';
        setVersionId((current) =>
          list.some((version) => version.id === current && version.editable) ? current : editable
        );
      } catch (loadError) {
        if (!cancelled) {
          setError(loadError instanceof Error ? loadError.message : 'Could not list versions.');
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [appId, credentials.appstore, destinationReloads]);

  useEffect(() => {
    setLocalizationId('');
  }, [versionId]);

  useEffect(() => {
    if (!versionId || !credentials.appstore) return;
    let cancelled = false;
    (async () => {
      try {
        const list = await listAppStoreLocalizations(credentials.appstore!, versionId);
        if (cancelled) return;
        setLocalizationList({ versionId, list });
        const preferred = (list.find((entry) => entry.locale === 'en-US') ?? list[0])?.id ?? '';
        setLocalizationId((current) => (list.some((entry) => entry.id === current) ? current : preferred));
      } catch (loadError) {
        if (!cancelled) {
          setError(loadError instanceof Error ? loadError.message : 'Could not list languages.');
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [versionId, credentials.appstore, destinationReloads]);

  /** Each board's size, and whether it goes up as a recording, which is how its device is told. */
  const uploadBoards = useMemo(
    () => new Map(artboards.map((artboard) => [artboard.id, { ...artboard.size, video: isStoreVideoBoard(artboard) }])),
    [artboards]
  );

  /**
   * Whether the picked size is the one a board goes up at. On the App Store
   * side it applies to the boards of its own device (uploadSizeApplies), so
   * the iPad, Watch and iPhone Duo boards of a project uploaded at the iPhone
   * size keep theirs, recordings at an iPad App Preview size included.
   * Google Play takes one slot per upload, so there it applies to every board.
   */
  const converts = useCallback(
    (artboard: ArtboardState): boolean => {
      if (formatId === 'current') return false;
      const device = store === 'appstore' ? appleUploadDevice(formatId) : null;
      if (!device) return true;
      const board = uploadBoards.get(artboard.id) ?? artboard.size;
      return uploadSizeApplies(board, device, [...uploadBoards.values()]);
    },
    [formatId, store, uploadBoards]
  );

  /** The size each selected board will actually be uploaded at. */
  const targetSize = useCallback(
    (artboard: ArtboardState): Size => {
      if (formatId === 'current' || !converts(artboard)) return artboard.size;
      // As the capture lays it out: a landscape screenshot keeps its
      // orientation, and header art its own size.
      return sizeOnDevice(artboard, formatId, artboards);
    },
    [formatId, converts, artboards]
  );

  const selected = useMemo(
    () => artboards.filter((artboard) => selectedIds.includes(artboard.id)),
    [artboards, selectedIds]
  );

  // --- Languages ------------------------------------------------------------

  const baseLocale = useMemo(() => getBaseLocale(artboards), [artboards]);
  const projectLocales = useMemo(
    () => [baseLocale, ...getProjectLocales(artboards).map((entry) => entry.code)],
    [artboards, baseLocale]
  );
  const isMultiLanguage = projectLocales.length > 1;

  /**
   * Every project language, paired with the listing it would go into.
   *
   * `destinationId` null is the case worth showing: the language exists in the
   * editor but not in the store. There is no create-localization call in this
   * app (and Apple's is a separate resource with its own required fields), so
   * the only fix is adding it in the store console first.
   */
  const localeRows = useMemo(() => {
    return projectLocales.map((code) => {
      const storeCode = store === 'appstore' ? appleLocaleFor(code) : playLanguageFor(code);
      const lower = storeCode?.toLowerCase();
      const destinationId =
        !lower
          ? null
          : store === 'appstore'
            ? localizations?.find((entry) => entry.locale.toLowerCase() === lower)?.id ?? null
            : languages?.find((entry) => entry.language.toLowerCase() === lower)?.language ?? null;
      return { code, label: localeLabel(code), storeCode, destinationId };
    });
  }, [projectLocales, store, localizations, languages]);

  const matchedLocales = localeRows.filter((row) => row.destinationId);
  /** The listing list has not arrived yet, so "not set up" would be a guess. */
  const destinationsLoaded = store === 'appstore' ? localizations !== null : languages !== null;

  /** The store code the single-language path is currently pointed at. */
  const pickedStoreCode =
    store === 'appstore'
      ? localizations?.find((entry) => entry.id === localizationId)?.locale ?? null
      : language || null;

  // Picking a store language re-targets which language gets RENDERED, and
  // re-defaults the board selection with it. Without this, picking German and
  // pressing Upload sends the English pixels into the German set, and Apple
  // only reveals that hours later when asset processing finishes. It runs on
  // every opening too: the dialog keeps the listing it pointed at, and the
  // opening above starts the render language from the canvas.
  useEffect(() => {
    if (!isOpen || !isMultiLanguage || uploadAllLanguages || !pickedStoreCode) return;
    const mapped =
      store === 'appstore'
        ? localeForAppleLocale(pickedStoreCode)
        : localeForPlayLanguage(pickedStoreCode);
    if (!mapped || !projectLocales.includes(mapped)) return;
    setCaptureLocale(mapped);
    // Every board belongs to every language here: there is one layout and the
    // language is a projection over it. Re-selecting them all is what "the
    // boards for this language" means in this model, and it undoes any manual
    // unticking that was meant for the language the user just moved off.
    setSelectedIds(artboards.map((artboard) => artboard.id));
  }, [
    isOpen,
    isMultiLanguage,
    uploadAllLanguages,
    pickedStoreCode,
    store,
    projectLocales,
    artboards,
  ]);

  /**
   * The store language the user picked has no counterpart in this project, so
   * whatever is uploaded will be in the wrong language. Not a hard block: a
   * single-language project pointed at a German listing is a legitimate thing
   * to do on purpose.
   */
  const localeMismatch =
    isMultiLanguage &&
    !uploadAllLanguages &&
    pickedStoreCode &&
    !projectLocales.includes(
      (store === 'appstore'
        ? localeForAppleLocale(pickedStoreCode)
        : localeForPlayLanguage(pickedStoreCode)) ?? ''
    )
      ? pickedStoreCode
      : null;

  /**
   * The listing is in one of the project's languages and another one is
   * picked to render. The render language follows the listing, so only a
   * pick made in "Language to render" gets here. It is allowed, and said
   * plainly, since Replace would put those artboards in place of the
   * listing's own.
   */
  const renderMismatch = (() => {
    if (!isMultiLanguage || uploadAllLanguages || !pickedStoreCode || localeMismatch) return null;
    const rendered = store === 'appstore' ? appleLocaleFor(captureLocale) : playLanguageFor(captureLocale);
    if (rendered?.toLowerCase() === pickedStoreCode.toLowerCase()) return null;
    const own = store === 'appstore' ? localeForAppleLocale(pickedStoreCode) : localeForPlayLanguage(pickedStoreCode);
    return own ? { listing: pickedStoreCode, own } : null;
  })();

  // Suggest a Play slot from the first selected board, until the user picks one.
  // A foldable board has no slot here, so it never picks one: its size would
  // suggest a tablet slot.
  useEffect(() => {
    if (store !== 'playstore' || imageTypePicked || selected.length === 0) return;
    const size = selected.map(targetSize).find((entry) => !isPlayFoldableSize(entry.width, entry.height));
    if (size) setImageType(suggestPlayImageType(size.width, size.height));
  }, [store, selected, targetSize, imageTypePicked]);

  /**
   * The version the user picked, for its platform. Previews need it and
   * screenshots do not: 1920x1080 is a legal preview size for an iPhone in
   * landscape, for Mac and for Apple TV, and only the version says which.
   */
  const selectedVersion = useMemo(
    () => versions?.find((entry) => entry.id === versionId) ?? null,
    [versions, versionId]
  );
  const platform = selectedVersion?.platform ?? null;

  /**
   * The language whose recordings the rows describe: the one being uploaded,
   * or the main one when every language goes up. replaceBlocked below checks
   * every language of the run.
   */
  const rowLocale = isMultiLanguage && !uploadAllLanguages ? captureLocale : baseLocale;
  /** The languages the run renders, by code, for telling which ones have a recording. */
  const runCodes = useMemo(
    () => (uploadAllLanguages ? localeRows.filter((row) => row.destinationId).map((row) => row.code) : [rowLocale]),
    [uploadAllLanguages, localeRows, rowLocale]
  );

  const rows = useMemo(
    () =>
      artboards.map((artboard) => {
        const size = targetSize(artboard);
        const baseInfo = previewInfos?.[baseLocale]?.[artboard.id] ?? null;
        const info = previewInfos?.[rowLocale]?.[artboard.id] ?? null;
        // A language can have a recording of its own on a board whose main
        // language has none, and the board then goes up as that language's
        // App Preview.
        const recordedOnlyIn = baseInfo?.hasVideo
          ? undefined
          : runCodes.find((code) => previewInfos?.[code]?.[artboard.id]?.hasVideo);
        // projectHasVideoContent is the cheap sync test the PNG export uses,
        // and it says yes to a board that merely has an entrance animation. An
        // animated still is still a screenshot, so once the measurement has
        // come back, only a board with actual footage counts as a preview.
        // Before it comes back, assume preview: the row says "measuring" for a
        // moment rather than offering to upload a video board as a PNG.
        const isPreview = previewInfos
          ? !!baseInfo?.hasVideo || !!recordedOnlyIn
          : projectHasVideoContent([artboard]);
        // Read from the board's own size: an upload size picked for iPhones
        // would otherwise make a Watch recording an iPhone preview.
        const watchRecording = isPreview && isAppleWatchSize(artboard.size.width, artboard.size.height);
        const render = isPreview && !watchRecording ? previewRenderSizeFor(size.width, size.height, platform) : null;
        const seconds = Math.round(info?.durationSeconds ?? 0);

        const previewProblem = (): string | null => {
          if (store !== 'appstore') {
            return 'Google Play takes a YouTube link for a preview video, not an upload. Add it in the Play console';
          }
          if (!onCaptureVideos) return 'This build cannot encode an App Preview';
          if (watchRecording) return 'The App Store takes no App Previews for Apple Watch';
          if (!render) return 'The App Store takes no App Preview for this platform';
          // Every language of one run goes up with the same artboards as the
          // same kind of file, so a recording only one of them has waits for
          // a run of its own.
          if (uploadAllLanguages && recordedOnlyIn) {
            return `Has a recording in ${localeLabel(recordedOnlyIn)} only. Upload that language on its own`;
          }
          if (!info) return null; // Still measuring; the row says so.
          // Named only when the row is about a language other than the main one.
          const where = rowLocale === baseLocale ? '' : ` in ${localeLabel(rowLocale)}`;
          if (!info.hasVideo) return `Has no recording${where}`;
          if (seconds < PREVIEW_MIN_SECONDS || seconds > PREVIEW_MAX_SECONDS) {
            return `Runs ${seconds}s${where}. Apple takes App Previews between ${PREVIEW_MIN_SECONDS} and ${PREVIEW_MAX_SECONDS} seconds`;
          }
          return null;
        };

        const appleTarget = appleTargetForSize(size.width, size.height);
        const waiting = appleTarget ? null : appleDisplayAwaitingUpload(size.width, size.height);
        const imageProblem =
          store === 'appstore'
            ? appleTarget
              ? null
              : waiting
                ? `Upload ${waiting.label} screenshots on the App Store Connect website. This dialog can't send them yet`
                : `Not an App Store size. Closest: ${nearestAppleSizes(size.width, size.height)}`
            : validatePlayImage(size.width, size.height, imageType);

        return {
          artboard,
          size,
          /** Laid out again at the picked size before it is captured. */
          converted: converts(artboard),
          isPreview,
          /** What a preview encodes at, which is not the board size. */
          renderSize: render ? { width: render.width, height: render.height } : null,
          durationSeconds: info?.durationSeconds ?? 0,
          measured: !isPreview || !!info || !!recordedOnlyIn,
          /** The App Store set it goes in, for counting a set against its cap. */
          appleSet: isPreview ? render?.target.previewType ?? null : appleTarget?.displayType ?? null,
          slot: isPreview
            ? render
              ? `${render.target.label} App Preview`
              : null
            : store === 'appstore'
              ? appleTarget?.label ?? null
              : isPlayFoldableSize(size.width, size.height)
                ? null
                : PLAY_IMAGE_TARGETS.find((entry) => entry.imageType === imageType)?.label ?? null,
          problem: isPreview ? previewProblem() : imageProblem,
        };
      }),
    [
      artboards,
      targetSize,
      converts,
      store,
      imageType,
      previewInfos,
      platform,
      onCaptureVideos,
      baseLocale,
      rowLocale,
      runCodes,
      uploadAllLanguages,
    ]
  );

  const blockedCount = rows.filter(
    (row) => selectedIds.includes(row.artboard.id) && row.problem
  ).length;
  /** Selected boards that will go up as video, which changes the copy below. */
  const previewRows = rows.filter(
    (row) => row.isPreview && selectedIds.includes(row.artboard.id) && !row.problem
  );
  const readyCount = selected.length - blockedCount;

  /**
   * The first App Store set the ticked artboards give more than it holds.
   * The upload refuses the whole batch before sending anything then, so the
   * button waits until enough are unticked.
   */
  const overfullSet = (() => {
    if (store !== 'appstore') return null;
    const counts = new Map<string, { label: string; count: number; isPreview: boolean }>();
    for (const row of rows) {
      if (!selectedIds.includes(row.artboard.id) || row.problem || !row.appleSet || !row.slot) continue;
      const key = `${row.isPreview ? 'preview' : 'screenshot'}:${row.appleSet}`;
      const entry = counts.get(key) ?? { label: row.slot.replace(/ App Preview$/, ''), count: 0, isPreview: row.isPreview };
      entry.count += 1;
      counts.set(key, entry);
    }
    for (const entry of counts.values()) {
      const cap = entry.isPreview ? MAX_PREVIEWS_PER_SET : MAX_SCREENSHOTS_PER_SET;
      if (entry.count > cap) {
        const kind = entry.isPreview ? 'App Previews' : 'screenshots';
        return `${entry.label} holds ${cap} ${kind} and ${entry.count} are ticked. Untick ${entry.count - cap}`;
      }
    }
    return null;
  })();

  /**
   * The languages a run renders, in order: every one the store has a listing
   * for, or the one picked. `code` null renders a project with no languages.
   */
  const runLanguages: Array<{ code: string | null; label: string | null }> = uploadAllLanguages
    ? matchedLocales.map((row) => ({ code: row.code, label: row.label }))
    : [isMultiLanguage ? { code: captureLocale, label: localeLabel(captureLocale) } : { code: null, label: null }];

  /**
   * Why Replace can't run with what is ticked, or null. Replace deletes what
   * each App Store set holds before anything goes up, so every ticked
   * artboard has to pass these checks in every language the run renders. The
   * upload checks again before it renders anything.
   */
  const replaceBlocked = (() => {
    if (store !== 'appstore' || !replaceExisting) return null;
    for (const row of rows) {
      if (!selectedIds.includes(row.artboard.id)) continue;
      if (row.problem) {
        return `Replace needs every ticked artboard to go up. Untick "${row.artboard.name}" or turn off Replace`;
      }
      if (!row.isPreview) continue;
      for (const language of runLanguages) {
        const info = previewInfos?.[language.code ?? baseLocale]?.[row.artboard.id];
        // A moment after the dialog opens. The upload measures again anyway.
        if (!info) return MEASURING;
        const where = language.label ? ` in ${language.label}` : '';
        if (!info.hasVideo) {
          return `Replace needs every ticked artboard to go up, and "${row.artboard.name}" has no recording${where}. Untick it or turn off Replace`;
        }
        const seconds = Math.round(info.durationSeconds);
        if (seconds < PREVIEW_MIN_SECONDS || seconds > PREVIEW_MAX_SECONDS) {
          return `Replace needs every ticked artboard to go up, and "${row.artboard.name}" runs ${seconds}s${where}. Change its length, untick it or turn off Replace`;
        }
      }
    }
    return null;
  })();

  /**
   * Whether the picked place exists and belongs together: a version of the
   * app picked that Apple takes screenshots for, and that version's own
   * languages. Read from the lists of the current picks only (see above), so
   * a pick left over from another app or version is never enough.
   */
  const destinationReady = (() => {
    const hasKey = store === 'appstore' ? !!credentials.appstore : !!credentials.playstore;
    if (!hasKey) return false;
    if (store === 'appstore' && (!selectedVersion?.editable || !localizations)) return false;
    // Uploading every language needs at least one of them to exist in the
    // store, and nothing else: the per-language picker is not in play.
    if (uploadAllLanguages) return matchedLocales.length > 0;
    return store === 'appstore' ? localizations!.some((entry) => entry.id === localizationId) : true;
  })();

  /** Images per language times languages, which is what the button counts. */
  const localeMultiplier = uploadAllLanguages ? matchedLocales.length : 1;

  // Apple freezes screenshots the moment a version is submitted, so "no
  // editable version" is usually "it is sitting in review". Saying that beats
  // a greyed-out dropdown the user cannot explain. An app with no version
  // at all says the same thing as one with none open.
  const noEditableVersion = !!versions && !versions.some((v) => v.editable);
  const reviewBlocked = noEditableVersion && versions!.some((v) => v.inReview);

  const playSlot = PLAY_IMAGE_TARGETS.find((entry) => entry.imageType === imageType);
  // As Play Console writes it: "Wear OS" and "Android TV" keep their capitals.
  const playSlotLabel = playSlot?.label ?? 'this slot';
  const playSlotMax = playSlot?.max ?? 8;

  const toggle = (id: string) =>
    setSelectedIds((current) =>
      current.includes(id) ? current.filter((entry) => entry !== id) : [...current, id]
    );

  const handleUpload = async () => {
    setError(null);
    setResult(null);
    // The button waits for both, so this only answers a press from a screen
    // drawn just before the picks changed.
    if (!destinationReady || replaceBlocked) {
      setError(
        !destinationReady
          ? 'Pick an app, a version and a language above, then upload again.'
          : replaceBlocked === MEASURING
            ? 'The App Previews are still being measured. Upload again in a moment.'
            : replaceBlocked
      );
      return;
    }
    // This run's own controller, held here: Stop, or closing the dialog while
    // it encodes, aborts it, and the run checks it again after every render
    // and before the first request to the store.
    const run = new AbortController();
    encodeAbortRef.current = run;
    const stopIfStopped = () => {
      if (run.signal.aborted) throw new DOMException('The upload was stopped', 'AbortError');
    };
    setIsUploading(true);
    setProgress({ stage: 'preparing', message: 'Rendering the artboards' });
    try {
      const replacing = store === 'appstore' && replaceExisting;
      const ticked = rows.filter((row) => selectedIds.includes(row.artboard.id));
      // Replace deletes what each App Store set holds before the new files go
      // up, so every ticked artboard has to make it. One that can't stops the
      // run here rather than going missing from it.
      const refused = replacing ? ticked.find((row) => row.problem) : undefined;
      if (refused) {
        throw new Error(
          `"${refused.artboard.name}" can't go up: ${refused.problem}. With Replace on, every ticked artboard has to go up, since the old files are deleted first. Untick it or turn off Replace. Nothing in App Store Connect was changed.`
        );
      }
      const uploadable = ticked.filter((row) => !row.problem);
      const boardIds = uploadable.filter((row) => !row.isPreview).map((row) => row.artboard.id);
      const previewIds = uploadable.filter((row) => row.isPreview).map((row) => row.artboard.id);
      const format = formatId === 'current' ? null : formatId;
      const convertedIds = new Set(uploadable.filter((row) => row.converted).map((row) => row.artboard.id));

      /**
       * The boards the picked size applies to are laid out again at it, and
       * the rest are captured as they are. Two passes, put back in canvas
       * order, which is the order each set gets them in.
       */
      const inTwoPasses = async <T extends { artboardId: string }>(
        ids: string[],
        pass: (passIds: string[], passFormat: DeviceFormat | null) => Promise<T[]>
      ): Promise<T[]> => {
        const changed = ids.filter((id) => convertedIds.has(id));
        const kept = ids.filter((id) => !convertedIds.has(id));
        const out = [
          ...(changed.length > 0 ? await pass(changed, format) : []),
          ...(kept.length > 0 ? await pass(kept, null) : []),
        ];
        return out.sort((a, b) => ids.indexOf(a.artboardId) - ids.indexOf(b.artboardId));
      };

      // What the result says beside the upload: pictures and previews drawn
      // without a font, and previews that could not be encoded.
      const renderWarnings: string[] = [];

      // Every picked artboard has to make it in every language too, and a
      // language's own recording can be missing, or run shorter or longer
      // than the main one. Measured again here, before minutes of encoding,
      // and the upload checks every file again before its first request.
      if (replacing && previewIds.length > 0) {
        for (const { code, label } of runLanguages) {
          for (const board of projectArtboards(artboards, code).filter((entry) => previewIds.includes(entry.id))) {
            const analysis = await analyzeArtboardForVideo(board);
            const where = label ? ` in ${label}` : '';
            if (!analysis.hasVideo) {
              throw new Error(
                `"${board.name}" has no recording${where}. With Replace on, every artboard has to go up, since the old App Previews are deleted first. Add one or turn off Replace. Nothing in App Store Connect was changed.`
              );
            }
            const seconds = Math.round(board.previewDurationSeconds ?? analysis.suggestedDuration);
            if (seconds >= PREVIEW_MIN_SECONDS && seconds <= PREVIEW_MAX_SECONDS) continue;
            throw new Error(
              `"${board.name}" runs ${seconds} seconds${where}, and Apple takes App Previews between ${PREVIEW_MIN_SECONDS} and ${PREVIEW_MAX_SECONDS} seconds. With Replace on, every artboard has to go up, since the old App Previews are deleted first. Change that recording's length or turn off Replace. Nothing in App Store Connect was changed.`
            );
          }
        }
      }

      /** Stops a Replace run that is missing a picked artboard in one language. */
      const refuseIfMissing = (images: PublishImage[], videos: PublishVideo[], label: string | null) => {
        if (!replacing) return;
        const made = new Set([...images, ...videos].map((file) => file.artboardId));
        const missing = [...boardIds, ...previewIds].find((id) => !made.has(id));
        if (!missing) return;
        const name = rows.find((row) => row.artboard.id === missing)?.artboard.name ?? 'An artboard';
        const why = renderWarnings.find((warning) => warning.startsWith(`"${name}" could not be encoded`));
        throw new Error(
          `${why?.replace(/\.$/, '') ?? `"${name}" could not be made${label ? ` in ${label}` : ''}`}. With Replace on, every artboard has to go up, since the old files are deleted first. Try again or turn off Replace. Nothing in App Store Connect was changed.`
        );
      };

      /** Capture one language and label every image with what it actually is. */
      const capture = async (locale: string | null): Promise<PublishImage[]> => {
        if (boardIds.length === 0) return [];
        const images: PublishImage[] = await inTwoPasses(boardIds, (ids, passFormat) => onCapture(ids, passFormat, locale));
        for (const image of images) {
          if (!image.fontsLeftOut?.length) continue;
          const name = rows.find((row) => row.artboard.id === image.artboardId)?.artboard.name ?? image.fileName;
          renderWarnings.push(uploadFontWarning(name, image.locale ?? locale, image.fontsLeftOut));
        }
        return images.map((image) => describeImage(image, image.locale ?? locale));
      };

      /**
       * The same for the App Preview boards, which are encoded rather than
       * photographed. Minutes per board, so this drives its own progress line
       * instead of sitting inside the "rendering" one.
       */
      const captureVideos = async (locale: string | null): Promise<PublishVideo[]> => {
        if (previewIds.length === 0 || !onCaptureVideos) return [];
        try {
          const videos = await inTwoPasses(previewIds, async (ids, passFormat) => {
            const outcome = await onCaptureVideos(ids, {
              locale,
              formatId: passFormat,
              platform,
              keepOverlays,
              signal: run.signal,
              onProgress: ({ boardName, frame, totalFrames }) =>
                setEncoding({
                  boardName,
                  percent: totalFrames > 0 ? Math.round((frame / totalFrames) * 100) : 0,
                }),
            });
            renderWarnings.push(...outcome.warnings);
            return outcome.videos;
          });
          // An encode can finish after Stop was pressed, its last read still
          // in flight, and nothing it made may go anywhere then.
          stopIfStopped();
          return videos.map((video) => describeVideo(video, video.locale ?? locale));
        } finally {
          setEncoding(null);
        }
      };

      /**
       * The last point a run can be called off. From here the dialog stays
       * open until everything is sent, and the progress the uploader reports
       * says when only Apple's processing is left to wait on.
       */
      const startSending = () => {
        stopIfStopped();
        sendingRef.current = true;
      };
      const onSendProgress = (next: PublishProgress) => {
        if (next.stage === 'processing' || next.stage === 'done') sendingRef.current = false;
        setProgress(next);
      };

      let outcome: PublishResult;

      if (uploadAllLanguages) {
        // Rendering is serial because there is one canvas: each language is
        // projected onto it, photographed, and the next one takes its place.
        const captured: Array<{
          row: (typeof matchedLocales)[number];
          images: PublishImage[];
          videos: PublishVideo[];
        }> = [];
        for (const [index, row] of matchedLocales.entries()) {
          setProgress({
            stage: 'preparing',
            message: `Rendering ${row.label}`,
            current: index + 1,
            total: matchedLocales.length,
          });
          const images = await capture(row.code);
          stopIfStopped();
          if (previewIds.length > 0) {
            setProgress({
              stage: 'rendering',
              message: `Encoding the App Previews for ${row.label}`,
              current: index + 1,
              total: matchedLocales.length,
            });
          }
          const videos = await captureVideos(row.code);
          refuseIfMissing(images, videos, row.label);
          if (images.length > 0 || videos.length > 0) captured.push({ row, images, videos });
        }
        if (captured.length === 0) {
          throw new Error('Nothing was rendered, so there is nothing to upload.');
        }

        startSending();
        outcome =
          store === 'appstore'
            ? await uploadAppStoreScreenshotsForLocales(
                credentials.appstore!,
                {
                  sets: captured.map((entry) => ({
                    localizationId: entry.row.destinationId!,
                    images: entry.images,
                    videos: entry.videos,
                    label: entry.row.label,
                  })),
                  replaceExisting,
                  platform,
                  appId,
                },
                onSendProgress
              )
            : await uploadPlayScreenshotsForLanguages(
                credentials.playstore!,
                {
                  entries: captured.map((entry) => ({
                    language: entry.row.destinationId!,
                    imageType,
                    images: entry.images,
                  })),
                  replaceExisting,
                },
                onSendProgress
              );
      } else {
        const captureLocaleOrBase = isMultiLanguage ? captureLocale : null;
        const images = await capture(captureLocaleOrBase);
        stopIfStopped();
        if (previewIds.length > 0) {
          setProgress({ stage: 'rendering', message: 'Encoding the App Previews' });
        }
        const videos = await captureVideos(captureLocaleOrBase);
        refuseIfMissing(images, videos, runLanguages[0].label);
        if (images.length === 0 && videos.length === 0) {
          throw new Error('Nothing was rendered, so there is nothing to upload.');
        }

        startSending();
        outcome =
          store === 'appstore'
            ? await uploadAppStoreScreenshots(
                credentials.appstore!,
                { localizationId, images, videos, replaceExisting, platform, appId },
                onSendProgress
              )
            : await uploadPlayScreenshots(
                credentials.playstore!,
                { language, imageType, images, replaceExisting },
                onSendProgress
              );
      }
      setResult(
        renderWarnings.length > 0
          ? { ...outcome, warnings: [...renderWarnings, ...outcome.warnings] }
          : outcome
      );
      if (store === 'appstore' && outcome.uploaded > 0 && appId) {
        // On the Growth timeline, so the overview can say whether this set
        // sells better than the last one once its version is out. A failure
        // here costs the timeline entry, never the upload.
        const version = versions?.find((entry) => entry.id === versionId);
        const uploadedLocales = uploadAllLanguages
          ? matchedLocales.map((row) => row.storeCode).filter((code): code is string => !!code)
          : [localizations?.find((entry) => entry.id === localizationId)?.locale].filter((code): code is string => !!code);
        void recordScreenshotUpload({
          appId,
          versionString: version?.versionString,
          locales: uploadedLocales,
          screenshotCount: outcome.uploaded - (outcome.uploadedVideos ?? 0),
          previewCount: outcome.uploadedVideos ?? 0,
          projectId: projectId ?? undefined,
          projectName,
        })
          .then(() => setGrowthSettings({ appId }))
          .catch((recordError) => console.error('The Growth timeline entry could not be written', recordError));
      }
      if (store === 'playstore' && outcome.uploaded > 0 && credentials.playstore?.packageName.trim()) {
        // The same for Google Play, where the new screenshots go live once
        // Google has checked them, or wait in Play Console when Play would not
        // send them for review.
        const growthId = playAppId(credentials.playstore.packageName);
        const uploadedLanguages = uploadAllLanguages
          ? matchedLocales.map((row) => row.destinationId).filter((code): code is string => !!code)
          : [language];
        void recordScreenshotUpload({
          appId: growthId,
          locales: uploadedLanguages,
          screenshotCount: outcome.uploaded,
          sentForReview: outcome.sentForReview,
          projectId: projectId ?? undefined,
          projectName,
        })
          .then(() => setGrowthSettings({ appId: growthId }))
          .catch((recordError) => console.error('The Growth timeline entry could not be written', recordError));
      }
    } catch (uploadError) {
      // Stopping an encode is a choice, not a failure, so it leaves no error.
      const stopped = uploadError instanceof DOMException && uploadError.name === 'AbortError';
      if (!stopped) {
        setError(uploadError instanceof Error ? uploadError.message : 'The upload failed.');
        if (uploadError instanceof StoreAuthError) setEditingCredentials(true);
      }
    } finally {
      sendingRef.current = false;
      setIsUploading(false);
      setProgress(null);
      setEncoding(null);
    }
  };

  const available = mounted && isStorePublishingAvailable();

  // Why Upload is disabled, in the footer. A dead button with no explanation
  // sends people hunting, especially while the credential form is open and the
  // Save key button that unblocks it is below the fold in the scroll area.
  const blockedReason = (() => {
    if (!available) return '';
    if (!hasCredentials || editingCredentials) return 'Fill in the fields below, then Save key';
    if (!destinationReady) {
      if (uploadAllLanguages) {
        return `None of this project's languages exist in ${STORE_LABELS[store]} yet`;
      }
      return store === 'appstore'
        ? 'Pick an app, a version and a language above'
        : 'Pick a language above';
    }
    if (readyCount === 0) {
      return blockedCount > 0
        ? 'Nothing selected that this store accepts'
        : 'Tick at least one artboard';
    }
    if (overfullSet) return overfullSet;
    if (replaceBlocked) return replaceBlocked;
    // A blocked screenshot is always a size problem; a blocked preview can be a
    // length or a format one, so the reason is only named when it is the truth.
    const anyBlockedPreview = rows.some(
      (row) => row.isPreview && selectedIds.includes(row.artboard.id) && row.problem
    );
    const blocked = blockedCount
      ? `, ${blockedCount} cannot be uploaded${anyBlockedPreview ? '' : ' at this size'}`
      : '';
    const ready = `${readyCount} of ${artboards.length} ready${blocked}`;
    return uploadAllLanguages ? `${ready}, in ${matchedLocales.length} languages` : ready;
  })();
  const percent =
    progress?.total && progress.total > 0
      ? Math.round(((progress.current ?? 0) / progress.total) * 100)
      : undefined;

  // The dialog stays put mid-upload so a half-sent batch is not abandoned by a
  // stray Escape. The processing wait is the exception: by then every byte is
  // committed and we are only watching Apple's asset pipeline, which can take
  // a minute and a half, so walking away is allowed.
  const canLeaveWhileBusy = progress?.stage === 'processing' || progress?.stage === 'rendering';

  /**
   * Leaving the dialog. An encode is the one stage that is still doing work the
   * user can call off, so closing stops it rather than leaving it running
   * against a canvas nobody is watching. Once the run is sending, a press
   * from a screen drawn a moment earlier does nothing: the run can't be called
   * off then, and the dialog stays to say how it went.
   */
  const dismiss = () => {
    if (sendingRef.current) return;
    encodeAbortRef.current?.abort();
    onOpenChange(false);
  };
  const locked = isUploading && !canLeaveWhileBusy;

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(next) => {
        if (locked) return;
        if (!next) dismiss();
        else onOpenChange(next);
      }}
    >
      <DialogContent className="flex max-h-[85vh] flex-col sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <UploadCloudIcon className="h-5 w-5" />
            Upload to the store
          </DialogTitle>
          <DialogDescription>
            Choose a store for your screenshots. The app saves your store account
            details on this computer for your next upload.
          </DialogDescription>
        </DialogHeader>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto pr-1">
          {/* Segmented control. The selected half uses the primary fill, not
              `secondary`, which in this theme is indistinguishable from
              `outline` and left the focus ring as the only visible cue. */}
          <div className="grid grid-cols-2 gap-2">
            {(Object.keys(STORE_LABELS) as StoreId[]).map((id) => (
              <Button
                key={id}
                variant={store === id ? 'default' : 'outline'}
                aria-pressed={store === id}
                className="h-10 justify-center"
                onClick={() => setStore(id)}
                disabled={isUploading}
              >
                {STORE_LABELS[id]}
              </Button>
            ))}
          </div>

          {!available ? (
            <div className="space-y-3 rounded-md border p-4">
              <p className="flex items-center gap-2 text-sm font-medium">
                <MonitorDownIcon className="h-4 w-4" />
                Store uploads need the desktop app
              </p>
              <p className="text-sm text-muted-foreground">
                Apple and Google block browser tabs from calling their publishing APIs, so this
                has to run outside the browser. The desktop app is the same editor with a native
                shell around it, and your projects come with you.
              </p>
              <Button variant="outline" size="sm" onClick={() => void openExternal(DESKTOP_DOWNLOAD_URL)}>
                Get the desktop app
                <ExternalLinkIcon className="ml-1.5 h-3.5 w-3.5" />
              </Button>
            </div>
          ) : (
            <>
              {/* Credentials */}
              {editingCredentials || !hasCredentials ? (
                store === 'appstore' ? (
                  <AppStoreCredentialsForm
                    value={credentials.appstore}
                    onSave={(next) => {
                      saveAppStore(next);
                      setApps(null);
                      setEditingCredentials(false);
                      setError(null);
                    }}
                    onCancel={hasCredentials ? () => setEditingCredentials(false) : undefined}
                  />
                ) : (
                  <PlayCredentialsForm
                    value={credentials.playstore}
                    onSave={(next) => {
                      savePlay(next);
                      setLanguages(null);
                      setEditingCredentials(false);
                      setError(null);
                    }}
                    onCancel={hasCredentials ? () => setEditingCredentials(false) : undefined}
                  />
                )
              ) : (
                <div className="flex items-center gap-3 rounded-md border px-3 py-2 text-sm">
                  <KeyRoundIcon className="h-4 w-4 shrink-0 text-muted-foreground" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate">
                      {store === 'appstore'
                        ? `Key ${credentials.appstore?.keyId}`
                        : credentials.playstore?.packageName}
                    </p>
                    <p className="truncate text-xs text-muted-foreground">
                      {store === 'appstore'
                        ? `Issuer ${credentials.appstore?.issuerId}`
                        : serviceAccountEmail(credentials.playstore!) ?? 'Service account key'}
                    </p>
                  </div>
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={isUploading}
                    onClick={() => setEditingCredentials(true)}
                  >
                    Change
                  </Button>
                </div>
              )}

              {/* Destination */}
              {hasCredentials && !editingCredentials && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-medium">Where it goes</h3>
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={loadingDestination || isUploading}
                      onClick={() => {
                        if (store === 'playstore') {
                          void loadPlayDestination();
                          return;
                        }
                        setDestinationReloads((count) => count + 1);
                        void loadAppStoreDestination();
                      }}
                      title="Reload from the store"
                    >
                      {loadingDestination ? (
                        <Loader2Icon className="h-4 w-4 animate-spin" />
                      ) : (
                        <RefreshCwIcon className="h-4 w-4" />
                      )}
                    </Button>
                  </div>

                  {store === 'appstore' ? (
                    <div className="grid gap-3 sm:grid-cols-3">
                      <LabelledSelect
                        label="App"
                        value={appId}
                        onValueChange={setAppId}
                        disabled={isUploading || !apps?.length}
                        placeholder={apps ? 'Pick an app' : 'Loading'}
                        options={(apps ?? []).map((app) => ({ value: app.id, label: app.name }))}
                      />
                      <LabelledSelect
                        label="Version"
                        value={versionId}
                        onValueChange={setVersionId}
                        disabled={isUploading || !versions?.length}
                        placeholder={versions ? 'Pick a version' : 'Loading'}
                        options={(versions ?? []).map((version) => ({
                          value: version.id,
                          label: `${version.versionString || 'Version'} (${version.state
                            .toLowerCase()
                            .replace(/_/g, ' ')})`,
                          disabled: !version.editable,
                        }))}
                      />
                      <LabelledSelect
                        label="Language"
                        value={localizationId}
                        onValueChange={setLocalizationId}
                        disabled={isUploading || uploadAllLanguages || !localizations?.length}
                        placeholder={localizations ? 'Pick a language' : versionId ? 'Loading' : 'Pick a version first'}
                        options={(localizations ?? []).map((entry) => ({
                          value: entry.id,
                          label: entry.locale,
                        }))}
                      />
                    </div>
                  ) : null}

                  {store === 'appstore' && noEditableVersion && (
                    <p className="flex items-start gap-1.5 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs">
                      <AlertTriangleIcon className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      <span>
                        {reviewBlocked
                          ? 'This version is waiting for review or in review, and Apple locks screenshots once a version is submitted. Remove it from review in App Store Connect to change them, or add a new version.'
                          : 'This app has no version whose screenshots can be edited. Add a new version in App Store Connect first.'}
                      </span>
                    </p>
                  )}

                  {store === 'playstore' ? (
                    <div className="grid gap-3 sm:grid-cols-2">
                      <LabelledSelect
                        label="Language"
                        value={language}
                        onValueChange={setLanguage}
                        disabled={isUploading || uploadAllLanguages || !languages?.length}
                        placeholder={languages ? 'Pick a language' : 'Loading'}
                        options={(languages ?? []).map((entry) => ({
                          value: entry.language,
                          label: entry.title ? `${entry.language} (${entry.title})` : entry.language,
                        }))}
                      />
                      <LabelledSelect
                        label="Listing slot"
                        value={imageType}
                        onValueChange={(value) => {
                          setImageTypePicked(true);
                          setImageType(value);
                        }}
                        disabled={isUploading}
                        options={PLAY_IMAGE_TARGETS.map((entry) => ({
                          value: entry.imageType,
                          label: entry.label,
                        }))}
                      />
                    </div>
                  ) : null}

                  {/* Languages. Absent entirely until the project has some, so
                      a single-language project sees the dialog it always saw. */}
                  {isMultiLanguage && (
                    <div className="space-y-3 rounded-md border p-3">
                      <div className="flex items-start gap-2">
                        <Checkbox
                          id="publish-all-languages"
                          checked={uploadAllLanguages}
                          disabled={isUploading}
                          onCheckedChange={(value) => setUploadAllLanguages(value === true)}
                        />
                        <div className="grid gap-1 leading-none">
                          <Label
                            htmlFor="publish-all-languages"
                            className="flex items-center gap-1.5"
                          >
                            <LanguagesIcon className="h-3.5 w-3.5" />
                            Upload every language
                          </Label>
                          <p className="text-xs text-muted-foreground">
                            All {projectLocales.length} languages, rendered from this one layout
                            and sent to their own listings in a single run
                          </p>
                        </div>
                      </div>

                      {uploadAllLanguages ? (
                        <>
                          <ul className="space-y-1">
                            {localeRows.map((row) => {
                              const unmatched = destinationsLoaded && !row.destinationId;
                              return (
                                <li
                                  key={row.code}
                                  className={`flex items-center justify-between gap-3 rounded-md border px-3 py-1.5 text-xs ${
                                    unmatched ? 'border-amber-500/40 bg-amber-500/10' : ''
                                  }`}
                                >
                                  <span className="truncate">{row.label}</span>
                                  <span className="shrink-0 text-muted-foreground">
                                    {row.destinationId
                                      ? row.storeCode
                                      : !destinationsLoaded
                                        ? 'Checking'
                                        : row.storeCode
                                          ? `Not set up in ${STORE_LABELS[store]}`
                                          : `${STORE_LABELS[store]} has no such language`}
                                  </span>
                                </li>
                              );
                            })}
                          </ul>
                          {destinationsLoaded && matchedLocales.length < localeRows.length && (
                            <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
                              <AlertTriangleIcon className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                              <span>
                                A language has to exist in {STORE_LABELS[store]} before anything
                                can be written to it, and this app cannot create one. Add it
                                there, then press the reload button above
                              </span>
                            </p>
                          )}
                        </>
                      ) : (
                        <LabelledSelect
                          label="Language to render"
                          value={captureLocale}
                          onValueChange={setCaptureLocale}
                          disabled={isUploading}
                          options={localeRows.map((row) => ({
                            value: row.code,
                            label: row.label,
                          }))}
                        />
                      )}

                      {localeMismatch && (
                        <p className="flex items-start gap-1.5 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs">
                          <AlertTriangleIcon className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                          <span>
                            This project has no {localeMismatch} version, so{' '}
                            {localeLabel(captureLocale)} is what would be uploaded there. Add that
                            language in the editor first, or pick a different listing
                          </span>
                        </p>
                      )}

                      {renderMismatch && (
                        <p
                          data-render-mismatch
                          className="flex items-start gap-1.5 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs"
                        >
                          <AlertTriangleIcon className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                          <span>
                            The {renderMismatch.listing} listing gets the {localeLabel(captureLocale)}{' '}
                            artboards. To send {localeLabel(renderMismatch.own)}, pick it under
                            Language to render
                          </span>
                        </p>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* What gets uploaded */}
              {hasCredentials && !editingCredentials && (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <h3 className="text-sm font-medium">What gets uploaded</h3>
                    <div className="flex items-center gap-2">
                      <Label className="text-xs text-muted-foreground">Size</Label>
                      <Select
                        value={formatId}
                        onValueChange={(value) => setFormatId(value as DeviceFormat | 'current')}
                        disabled={isUploading}
                      >
                        <SelectTrigger className="h-9 w-56">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="current">Current canvas</SelectItem>
                          {FORMAT_CHOICES[store].map((id) => {
                            const preset = DEVICE_FORMAT_PRESETS.find((entry) => entry.id === id)!;
                            return (
                              <SelectItem key={preset.id} value={preset.id}>
                                {preset.label} {preset.artboard.width}x{preset.artboard.height}
                              </SelectItem>
                            );
                          })}
                        </SelectContent>
                      </Select>
                    </div>
                  </div>

                  {formatId !== 'current' && (
                    <p className="text-xs text-muted-foreground">
                      The canvas is converted in memory before capture, then restored. Your project
                      is not modified.
                    </p>
                  )}
                  {store === 'appstore' && requiredIphoneMissing && (
                    <p className="text-xs text-muted-foreground">
                      App Store Connect needs one iPhone set at 1206×2622 before it will submit. Your
                      canvas size only fills an optional set.
                    </p>
                  )}

                  <ul className="space-y-1">
                    {rows.map((row) => {
                      const checked = selectedIds.includes(row.artboard.id);
                      return (
                        <li
                          key={row.artboard.id}
                          className="flex items-start gap-2 rounded-md border px-3 py-2"
                        >
                          <Checkbox
                            id={`publish-${row.artboard.id}`}
                            className="mt-0.5"
                            checked={checked}
                            disabled={isUploading}
                            onCheckedChange={() => toggle(row.artboard.id)}
                          />
                          <div className="min-w-0 flex-1">
                            <Label
                              htmlFor={`publish-${row.artboard.id}`}
                              className="flex items-center gap-1.5 truncate font-normal"
                            >
                              {row.isPreview && (
                                <ClapperboardIcon className="h-3.5 w-3.5 shrink-0 opacity-70" />
                              )}
                              <span className="truncate">{row.artboard.name}</span>
                            </Label>
                            {/* A preview does not go up at the board's size:
                                it is encoded at one of Apple's video sizes, so
                                that is the number worth showing. */}
                            <p className="truncate text-xs text-muted-foreground">
                              {(row.isPreview
                                ? [
                                    row.renderSize
                                      ? `${row.renderSize.width}x${row.renderSize.height}`
                                      : null,
                                    row.slot,
                                    row.measured && row.durationSeconds
                                      ? `${Math.round(row.durationSeconds)}s`
                                      : null,
                                  ]
                                : [`${row.size.width}x${row.size.height}`, row.slot]
                              )
                                .filter(Boolean)
                                .join(', ')}
                            </p>
                            {checked && row.problem && (
                              <p className="mt-0.5 flex items-start gap-1 text-xs text-destructive">
                                <AlertTriangleIcon className="mt-0.5 h-3 w-3 shrink-0" />
                                <span>{row.problem}</span>
                              </p>
                            )}
                          </div>
                        </li>
                      );
                    })}
                  </ul>

                  {overfullSet && (
                    <p data-overfull-set className="flex items-start gap-1 text-xs text-destructive">
                      <AlertTriangleIcon className="mt-0.5 h-3 w-3 shrink-0" />
                      <span>{overfullSet}</span>
                    </p>
                  )}

                  {previewRows.length > 0 && (
                    <div className="flex items-start gap-2">
                      <Checkbox
                        id="publish-keep-overlays"
                        checked={keepOverlays}
                        disabled={isUploading}
                        onCheckedChange={(value) => setKeepOverlays(value === true)}
                      />
                      <div className="grid gap-1 leading-none">
                        <Label htmlFor="publish-keep-overlays">
                          Keep your text over the App Preview
                        </Label>
                        <p className="text-xs text-muted-foreground">
                          {keepOverlays
                            ? 'Your recording fills the frame, with the artboard text and gesture hints animating over it. Apple allows overlays that explain what the video alone does not'
                            : 'Your recording goes up on its own, resized to the size Apple takes, with nothing over it'}
                        </p>
                        <p className="text-xs text-muted-foreground/70">
                          {'The phone frame and the designed background are left out either way: an App Preview may only use a capture of the app itself'}
                        </p>
                      </div>
                    </div>
                  )}

                  {/* Both outcomes are spelled out, not just the active one:
                      the question this checkbox raises is "what happens if I
                      turn it off", and answering that should not require
                      toggling it to find out. */}
                  <div className="flex items-start gap-2">
                    <Checkbox
                      id="publish-replace"
                      checked={replaceExisting}
                      disabled={isUploading}
                      onCheckedChange={(value) => setReplaceExisting(value === true)}
                    />
                    <div className="grid gap-1 leading-none">
                      <Label htmlFor="publish-replace">Replace what is already there</Label>
                      <p className={replaceExisting ? 'text-xs' : 'text-xs text-muted-foreground/60'}>
                        <span className="font-medium">On:</span>{' '}
                        {store === 'appstore'
                          ? `the ${previewRows.length > 0 ? 'screenshots and App Previews' : 'screenshots'} currently on this version are deleted first, for each size you are uploading, and yours take their place. Nothing is deleted until every ticked artboard passes the checks here, but Apple can still turn a file down after that`
                          : `the images currently in ${playSlotLabel} are deleted first, and yours take their place`}
                      </p>
                      <p className={replaceExisting ? 'text-xs text-muted-foreground/60' : 'text-xs'}>
                        <span className="font-medium">Off:</span>{' '}
                        {store === 'appstore'
                          ? previewRows.length > 0
                            ? `yours are added alongside what is already there. The App Store holds ${MAX_SCREENSHOTS_PER_SET} screenshots and ${MAX_PREVIEWS_PER_SET} App Previews per size, and refuses the upload if either total would go over`
                            : `yours are added alongside the screenshots already there. The App Store holds ${MAX_SCREENSHOTS_PER_SET} per size and refuses the upload if the total would go over`
                          : `yours are added alongside the images already there. ${playSlot?.label ?? 'The slot'} holds ${playSlotMax} image${playSlotMax === 1 ? '' : 's'} in total`}
                      </p>
                    </div>
                  </div>

                  {replaceBlocked && replaceBlocked !== MEASURING && (
                    <p data-replace-blocked className="flex items-start gap-1 text-xs text-destructive">
                      <AlertTriangleIcon className="mt-0.5 h-3 w-3 shrink-0" />
                      <span>{replaceBlocked}</span>
                    </p>
                  )}
                </div>
              )}
            </>
          )}

          {error && (
            <p className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm">
              {error}
            </p>
          )}

          {result && (
            <div className="space-y-2 rounded-md border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-sm">
              <p className="flex items-center gap-2 font-medium">
                <CheckCircle2Icon className="h-4 w-4" />
                {uploadedSummary(result)} uploaded to {STORE_LABELS[store]}
              </p>
              {result.warnings.map((warning) => (
                <p key={warning} className="text-xs text-muted-foreground">
                  {warning}
                </p>
              ))}
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                {result.reviewUrl && (
                  <Button
                    variant="link"
                    size="sm"
                    className="h-auto p-0 text-xs"
                    onClick={() => void openExternal(result.reviewUrl!)}
                  >
                    Open {STORE_LABELS[store]}
                    <ExternalLinkIcon className="ml-1 h-3 w-3" />
                  </Button>
                )}
                {onOpenGrowth && (
                  <Button
                    variant="link"
                    size="sm"
                    className="h-auto p-0 text-xs"
                    onClick={() => {
                      onOpenChange(false);
                      onOpenGrowth();
                    }}
                    title="Growth compares your downloads before and after the new screenshots go live"
                  >
                    <TrendingUpIcon className="mr-1 h-3 w-3" />
                    See results in Growth
                  </Button>
                )}
              </div>
            </div>
          )}
        </div>

        {isUploading && progress && (
          <div className="space-y-1.5 pt-1">
            <p className="text-xs text-muted-foreground">
              {progress.message}
              {progress.total ? ` (${progress.current ?? 0} of ${progress.total})` : ''}
            </p>
            {/* Encoding is the one stage that runs for minutes, so it drives
                the bar itself rather than leaving it parked on the language
                count while nothing appears to happen. */}
            {encoding ? (
              <>
                <Progress value={encoding.percent} />
                <p className="text-xs text-muted-foreground">
                  {`${encoding.boardName}, ${encoding.percent}%`}
                </p>
              </>
            ) : (
              <Progress
                value={percent ?? undefined}
                className={percent === undefined ? 'opacity-60' : ''}
              />
            )}
          </div>
        )}

        <DialogFooter className="gap-2 sm:justify-between">
          <p className="hidden text-xs text-muted-foreground sm:block">{blockedReason}</p>
          <div className="flex gap-2">
            <Button variant="outline" disabled={locked} onClick={dismiss}>
              {progress?.stage === 'rendering'
                ? 'Stop encoding'
                : canLeaveWhileBusy
                  ? 'Stop waiting'
                  : result
                    ? 'Close'
                    : 'Cancel'}
            </Button>
            <Button
              onClick={handleUpload}
              disabled={
                !available ||
                isUploading ||
                editingCredentials ||
                !destinationReady ||
                readyCount === 0 ||
                !!overfullSet ||
                !!replaceBlocked
              }
            >
              {isUploading ? (
                <Loader2Icon className="mr-1.5 h-4 w-4 animate-spin" />
              ) : (
                <UploadCloudIcon className="mr-1.5 h-4 w-4" />
              )}
              Upload {readyCount > 0 ? readyCount * localeMultiplier : ''}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function LabelledSelect({
  label,
  value,
  onValueChange,
  options,
  placeholder,
  disabled,
}: {
  label: string;
  value: string;
  onValueChange: (value: string) => void;
  options: Array<{ value: string; label: string; disabled?: boolean }>;
  placeholder?: string;
  disabled?: boolean;
}) {
  return (
    <div className="space-y-1">
      <Label className="text-xs text-muted-foreground">{label}</Label>
      <Select value={value} onValueChange={onValueChange} disabled={disabled}>
        <SelectTrigger className="h-9">
          <SelectValue placeholder={placeholder ?? 'Select'} />
        </SelectTrigger>
        <SelectContent>
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value} disabled={option.disabled}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
