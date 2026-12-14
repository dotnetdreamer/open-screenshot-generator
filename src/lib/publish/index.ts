// Direct-to-store publishing: the public surface.
//
// The two stores are different enough that there is no useful common
// interface (Apple needs app + version + locale + a per-size set, Play needs a
// package + language + one slot), so unlike src/lib/account there is no
// provider abstraction here. The dialog talks to whichever client it needs and
// this file is the single import site.

import { isTauri } from '@/lib/desktop';

export * from './types';
export {
  APPLE_DISPLAYS_AWAITING_UPLOAD,
  APPLE_DISPLAY_TARGETS,
  APPLE_PREVIEW_TARGETS,
  PLAY_FOLDABLE_SIZES,
  PLAY_IMAGE_TARGETS,
  LOCALE_TARGETS,
  MAX_PREVIEWS_PER_SET,
  PREVIEW_MAX_FPS,
  PREVIEW_MAX_SECONDS,
  PREVIEW_MIN_SECONDS,
  appleDeviceKind,
  appleDisplayAwaitingUpload,
  appleTargetForSize,
  applePreviewTargetForSize,
  appleUploadDevice,
  nearestAppleSizes,
  nearestApplePreviewSizes,
  previewFrameTimeCode,
  previewRenderSizeFor,
  uploadSizeApplies,
  isPlayFoldableSize,
  suggestPlayImageType,
  validatePlayImage,
  appleLocaleFor,
  playLanguageFor,
  localeForAppleLocale,
  localeForPlayLanguage,
  localeTargetFor,
  type AppleDisplayTarget,
  type ApplePreviewTarget,
  type ApplePlatform,
  type AppleUploadDevice,
  type PlayImageTarget,
  type LocaleTarget,
} from './storeTargets';
export {
  getStoreCredentials,
  setAppStoreCredentials,
  setPlayCredentials,
  clearStoreCredentials,
  subscribeToStoreCredentials,
  useStoreCredentials,
} from './credentials';
export {
  MAX_SCREENSHOTS_PER_SET,
  forgetAppStoreToken,
  listAppStoreApps,
  listAppStoreLocalizations,
  listAppStoreVersions,
  planAppStoreUpload,
  uploadAppStoreScreenshots,
  uploadAppStoreScreenshotsForLocales,
  type AppStoreApp,
  type AppStoreLocalization,
  type AppStoreVersion,
  type AppStoreUploadOptions,
  type AppStoreLocaleUpload,
  type AppStoreBatchUploadOptions,
  type PlannedAppStoreSet,
} from './appStoreConnect';
export {
  forgetPlayToken,
  listPlayLanguages,
  parseServiceAccount,
  planPlayUpload,
  serviceAccountEmail,
  uploadPlayScreenshots,
  uploadPlayScreenshotsForLanguages,
  verifyPlayAccess,
  type PlannedPlayEntry,
  type PlayListing,
  type PlayUploadOptions,
  type PlayUploadEntry,
  type PlayBatchUploadOptions,
} from './googlePlay';

/**
 * Store uploads are desktop only, and not as a product decision:
 * api.appstoreconnect.apple.com serves no CORS headers, so a browser tab
 * physically cannot call it. The desktop build routes these requests through
 * tauri-plugin-http, which goes out through Rust and never sees CORS.
 */
export function isStorePublishingAvailable(): boolean {
  return isTauri();
}

/** data: URL from html-to-image to raw bytes, without a round trip through fetch. */
export function decodeDataUrl(dataUrl: string): Uint8Array {
  const comma = dataUrl.indexOf(',');
  const binary = atob(comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}
