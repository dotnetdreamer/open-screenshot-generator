// Which slot a rendered artboard belongs in, on each store.
//
// Apple is strict: every screenshot lives in an "app screenshot set" tagged
// with a ScreenshotDisplayType, and the pixel dimensions have to be one of the
// sizes that display type accepts, exactly. Getting this wrong does not fail
// the upload, it fails asynchronously during asset processing hours later, so
// we resolve the display type from the real pixel size and refuse to guess.
//
// Google Play is loose: the image type is a slot name, not a size contract,
// and any image inside the size bounds is accepted in any screenshot slot. So
// Apple gets a lookup table and Play gets a suggestion plus an override.
//
// Sizes are Apple's published screenshot specifications:
// https://developer.apple.com/help/app-store-connect/reference/screenshot-specifications/

import { LOCALES } from '@/lib/i18n/locales';

export interface AppleDisplayTarget {
  /** ScreenshotDisplayType, the value the API stores on the set. */
  displayType: string;
  label: string;
  /** Accepted sizes in the target's natural orientation. */
  sizes: Array<{ width: number; height: number }>;
  /**
   * Whether the same set also accepts the rotated size. True for iPhone and
   * iPad (both orientations are allowed); false for Mac, TV, Vision and Watch,
   * which are one orientation only.
   */
  allowRotated: boolean;
  /** Shown next to the picker so the user knows what Apple does with it. */
  note?: string;
}

/** The iPhone Duo's screenshot sizes, for its outer and inner display, held upright. */
export const IPHONE_DUO_SCREENSHOT_SIZES: Array<{ width: number; height: number }> = [
  { width: 1398, height: 2034 },
  { width: 2007, height: 2853 },
];

/**
 * Order matters: the first entry whose sizes match wins, and 2048x2732 is
 * valid for two iPad types. The modern one is listed first on purpose.
 */
export const APPLE_DISPLAY_TARGETS: AppleDisplayTarget[] = [
  {
    displayType: 'APP_IPHONE_67',
    label: 'iPhone with Dynamic Island (large display)',
    sizes: [
      { width: 1290, height: 2796 },
      { width: 1260, height: 2736 },
      { width: 1320, height: 2868 },
    ],
    allowRotated: true,
    note: 'Optional',
  },
  {
    displayType: 'APP_IPHONE_65',
    label: 'iPhone 6.5-inch',
    sizes: [
      { width: 1242, height: 2688 },
      { width: 1284, height: 2778 },
    ],
    allowRotated: true,
  },
  {
    displayType: 'APP_IPHONE_61',
    label: 'iPhone with Dynamic Island (medium display)',
    sizes: [
      { width: 1206, height: 2622 },
      { width: 1179, height: 2556 },
    ],
    allowRotated: true,
    note: 'Required for every iPhone app',
  },
  {
    displayType: 'APP_IPHONE_55',
    label: 'iPhone 5.5-inch',
    sizes: [{ width: 1242, height: 2208 }],
    allowRotated: true,
  },
  {
    displayType: 'APP_IPHONE_47',
    label: 'iPhone 4.7-inch',
    sizes: [{ width: 750, height: 1334 }],
    allowRotated: true,
  },
  {
    displayType: 'APP_IPHONE_40',
    label: 'iPhone 4-inch',
    sizes: [
      { width: 640, height: 1096 },
      { width: 640, height: 1136 },
    ],
    allowRotated: true,
  },
  {
    displayType: 'APP_IPHONE_35',
    label: 'iPhone 3.5-inch',
    sizes: [
      { width: 640, height: 920 },
      { width: 640, height: 960 },
    ],
    allowRotated: true,
  },
  {
    // Not in the API's published ScreenshotDisplayType list yet, but the API
    // took this set and a screenshot at each size, outer and inner display,
    // in a write test on 13 December 2026. The website names it the same way.
    displayType: 'APP_IPHONE_DUO',
    label: 'iPhone Duo',
    sizes: IPHONE_DUO_SCREENSHOT_SIZES,
    allowRotated: true,
    note: 'Required from April 2027 for apps built with the iOS 27.1 SDK',
  },
  {
    displayType: 'APP_IPAD_PRO_3GEN_129',
    label: 'iPad 13-inch',
    sizes: [
      { width: 2064, height: 2752 },
      { width: 2048, height: 2732 },
    ],
    allowRotated: true,
    note: 'Required if the app runs on iPad',
  },
  {
    displayType: 'APP_IPAD_PRO_3GEN_11',
    label: 'iPad 11-inch',
    sizes: [
      { width: 1668, height: 2420 },
      { width: 1668, height: 2388 },
    ],
    allowRotated: true,
    note: 'Optional, Apple scales the 13-inch shots down when this is empty',
  },
  {
    displayType: 'APP_IPAD_105',
    label: 'iPad 10.5-inch',
    sizes: [{ width: 1668, height: 2224 }],
    allowRotated: true,
  },
  {
    displayType: 'APP_IPAD_97',
    label: 'iPad 9.7-inch',
    sizes: [{ width: 1536, height: 2048 }],
    allowRotated: true,
  },
  {
    displayType: 'APP_DESKTOP',
    label: 'Mac',
    sizes: [
      { width: 2560, height: 1600 },
      { width: 2880, height: 1800 },
      { width: 1440, height: 900 },
      { width: 1280, height: 800 },
    ],
    allowRotated: false,
  },
  {
    displayType: 'APP_WATCH_ULTRA',
    label: 'Apple Watch Ultra',
    // The App Store Connect website's own size table takes the Ultra 3's
    // 422 x 514 here too (read 13 December 2026).
    sizes: [
      { width: 410, height: 502 },
      { width: 422, height: 514 },
    ],
    allowRotated: false,
  },
  {
    displayType: 'APP_WATCH_SERIES_10',
    label: 'Apple Watch Series 10',
    sizes: [{ width: 416, height: 496 }],
    allowRotated: false,
  },
  {
    displayType: 'APP_WATCH_SERIES_7',
    label: 'Apple Watch Series 7',
    sizes: [{ width: 396, height: 484 }],
    allowRotated: false,
  },
  {
    displayType: 'APP_WATCH_SERIES_4',
    label: 'Apple Watch Series 4',
    sizes: [{ width: 368, height: 448 }],
    allowRotated: false,
  },
  {
    displayType: 'APP_WATCH_SERIES_3',
    label: 'Apple Watch Series 3',
    sizes: [{ width: 312, height: 390 }],
    allowRotated: false,
  },
  {
    displayType: 'APP_APPLE_TV',
    label: 'Apple TV',
    sizes: [
      { width: 1920, height: 1080 },
      { width: 3840, height: 2160 },
    ],
    allowRotated: false,
  },
  {
    displayType: 'APP_APPLE_VISION_PRO',
    label: 'Apple Vision Pro',
    sizes: [{ width: 3840, height: 2160 }],
    allowRotated: false,
  },
];

/** The display type a given pixel size belongs to, or null when Apple takes none. */
export function appleTargetForSize(width: number, height: number): AppleDisplayTarget | null {
  for (const target of APPLE_DISPLAY_TARGETS) {
    for (const size of target.sizes) {
      if (size.width === width && size.height === height) return target;
      if (target.allowRotated && size.width === height && size.height === width) return target;
    }
  }
  return null;
}

/** Whether a size is one of the Apple Watch screenshot sizes App Store Connect takes. */
export function isAppleWatchSize(width: number, height: number): boolean {
  return appleTargetForSize(width, height)?.displayType.startsWith('APP_WATCH_') ?? false;
}

/** Whether a size is an iPhone Duo screenshot size, either way up. */
export function isIphoneDuoSize(width: number, height: number): boolean {
  return IPHONE_DUO_SCREENSHOT_SIZES.some(
    (size) => (size.width === width && size.height === height) || (size.width === height && size.height === width)
  );
}

/**
 * Displays App Store Connect takes screenshots for on its website that the
 * App Store Connect API can't upload yet. A board at one of these sizes is a
 * real store screenshot that goes up by hand, which is a different thing to
 * tell someone than "not an App Store size". Move an entry into
 * APPLE_DISPLAY_TARGETS once the API takes its display type.
 *
 * Empty since 13 December 2026, when the iPhone Duo moved there: the API took
 * its set (APP_IPHONE_DUO) and both of its sizes in a write test, though its
 * published ScreenshotDisplayType list still left it out.
 */
export const APPLE_DISPLAYS_AWAITING_UPLOAD: Array<Omit<AppleDisplayTarget, 'displayType'>> = [];

/** The display Apple lists a pixel size for but App Store Connect cannot take yet, or null. */
export function appleDisplayAwaitingUpload(width: number, height: number): Omit<AppleDisplayTarget, 'displayType'> | null {
  for (const target of APPLE_DISPLAYS_AWAITING_UPLOAD) {
    for (const size of target.sizes) {
      if (size.width === width && size.height === height) return target;
      if (target.allowRotated && size.width === height && size.height === width) return target;
    }
  }
  return null;
}

/**
 * The iPhone set App Store Connect will not submit a listing without:
 * "iPhone with Dynamic Island (medium display)".
 */
export const REQUIRED_IPHONE_DISPLAY_TYPE = 'APP_IPHONE_61';

/**
 * True when a set of screenshot sizes has iPhone shots but none for the
 * required iPhone set. Every other iPhone size is valid but optional, so a set
 * made only at 1290x2796 (the app's default before Apple's change) uploads
 * without complaint and then cannot be submitted.
 */
export function missesRequiredIphoneSlot(sizes: ReadonlyArray<{ width: number; height: number }>): boolean {
  let iphone = false;
  for (const { width, height } of sizes) {
    const target = appleTargetForSize(width, height);
    if (!target || !target.displayType.startsWith('APP_IPHONE_')) continue;
    if (target.displayType === REQUIRED_IPHONE_DISPLAY_TYPE) return false;
    iphone = true;
  }
  return iphone;
}

/** The App Store devices an upload size in the publish dialog is made for. */
export type AppleUploadDevice = 'iphone' | 'ipad';

/** A board as the upload sorts it: its size, and whether it goes up as an App Preview. */
export interface AppleUploadBoard {
  width: number;
  height: number;
  /** A recording, which also counts as its device at an App Preview size. */
  video?: boolean;
}

/**
 * Which device a board at this size goes up for: an iPhone, an iPad, another
 * Apple display with a set of its own (Watch, Mac, Apple TV, Vision Pro,
 * iPhone Duo), or null for a size the App Store takes for nothing. A
 * recording at an App Preview size counts as the device that preview is for,
 * so the iPad preset's 1200x1600 is an iPad board.
 */
export function appleDeviceKind(width: number, height: number, video = false): AppleUploadDevice | 'other' | null {
  const type = appleTargetForSize(width, height)?.displayType;
  if (!type) {
    if (appleDisplayAwaitingUpload(width, height)) return 'other';
    const preview = video ? applePreviewTargetForSize(width, height, 'IOS') : null;
    if (!preview) return null;
    if (preview.previewType === 'IPHONE_DUO') return 'other';
    return preview.previewType.startsWith('IPAD_') ? 'ipad' : 'iphone';
  }
  if (type === 'APP_IPHONE_DUO') return 'other';
  if (type.startsWith('APP_IPHONE_')) return 'iphone';
  if (type.startsWith('APP_IPAD_')) return 'ipad';
  return 'other';
}

/** The device a publish dialog size is for, by its device format id, or null for a Google Play size. */
export function appleUploadDevice(formatId: string): AppleUploadDevice | null {
  if (formatId === 'ios' || formatId === 'ios-large') return 'iphone';
  if (formatId === 'ipad-pro-13' || formatId === 'ipad-11') return 'ipad';
  return null;
}

/**
 * Whether the upload size picked for `device` is the size a board goes up at.
 * It turns the boards of that device into it, and boards at a size the App
 * Store takes for nothing. A board for another device keeps its own size and
 * goes up in its own set: an iPad, Watch, Mac or iPhone Duo board is never
 * made into an iPhone screenshot. The one exception is a project with no
 * boards for the picked device, whose iPhone boards become iPad ones or the
 * other way round, which is how one device's set is made from another's.
 * `projectSizes` are the sizes of every board the dialog offers.
 */
export function uploadSizeApplies(
  board: AppleUploadBoard,
  device: AppleUploadDevice,
  projectSizes: ReadonlyArray<AppleUploadBoard>
): boolean {
  const kind = appleDeviceKind(board.width, board.height, board.video);
  if (kind === null || kind === device) return true;
  if (kind === 'other') return false;
  return !projectSizes.some((size) => appleDeviceKind(size.width, size.height, size.video) === device);
}

/**
 * The size the publish dialog starts on for an App Store upload. iPhone boards
 * at a size Apple does not require go up at the required one, so the listing
 * can be submitted; everything else goes up as it is (uploadSizeApplies).
 * `deviceFormat` is what detectArtboardsFormat reports for the boards. A
 * project whose only iPhone screenshots are iPhone Duo ones has nothing that
 * size would change, so it starts on the canvas size.
 */
export function defaultAppStoreUploadSize(
  screenshotSizes: ReadonlyArray<{ width: number; height: number }>,
  deviceFormat: string | null
): 'ios' | 'current' {
  const iphone = deviceFormat === null || deviceFormat === 'ios' || deviceFormat === 'ios-large';
  if (!iphone || !missesRequiredIphoneSlot(screenshotSizes)) return 'current';
  return screenshotSizes.some((size) => appleDeviceKind(size.width, size.height) === 'iphone') ? 'ios' : 'current';
}

/** Every size Apple would have accepted, for the "this will not upload" hint. */
export function nearestAppleSizes(width: number, height: number): string {
  const portrait = height >= width;
  const candidates = APPLE_DISPLAY_TARGETS.flatMap((target) =>
    target.sizes.map((size) => {
      const rotate = target.allowRotated && portrait !== size.height >= size.width;
      return rotate
        ? { width: size.height, height: size.width, label: target.label }
        : { width: size.width, height: size.height, label: target.label };
    })
  );
  const ratio = width / height;
  return candidates
    .map((candidate) => ({
      ...candidate,
      distance: Math.abs(candidate.width / candidate.height - ratio),
    }))
    .sort((a, b) => a.distance - b.distance)
    .slice(0, 2)
    .map((candidate) => `${candidate.width}x${candidate.height} (${candidate.label})`)
    .join(' or ');
}

// --- App Store previews -----------------------------------------------------
//
// An App Preview is a VIDEO, and on Apple's side it is a different resource
// from a screenshot in every way that matters here:
//
//   - The set is an appPreviewSet tagged with a PreviewType, and PreviewType is
//     not ScreenshotDisplayType under another name. It drops the APP_ prefix
//     (IPHONE_67, never APP_IPHONE_67), and the five Apple Watch types have no
//     preview member at all, because Apple takes no previews for watchOS.
//   - The pixel sizes are a separate, much smaller table. A large display
//     screenshot is 1290x2796; its preview is 886x1920. Uploading a screenshot-sized
//     video fails in processing, the same way a wrong-sized PNG does.
//
// Sizes are Apple's published App Preview specifications:
// https://developer.apple.com/help/app-store-connect/reference/app-preview-specifications/

export type ApplePlatform = 'IOS' | 'MAC_OS' | 'TV_OS' | 'VISION_OS';

export interface ApplePreviewTarget {
  /** PreviewType, the value the API stores on the set. */
  previewType: string;
  label: string;
  /** Accepted sizes in the target's natural orientation. */
  sizes: Array<{ width: number; height: number }>;
  allowRotated: boolean;
  /**
   * The appStoreVersions.platform this type belongs to. Previews need this and
   * screenshots do not: 1920x1080 is a legal preview size for an iPhone 5.5-inch
   * in landscape, for Mac and for Apple TV, and nothing about the file says
   * which. The version the user picked already knows its platform, so the
   * ambiguity is resolved from that rather than guessed from the pixels.
   */
  platform: ApplePlatform;
}

/**
 * Order matters, as in APPLE_DISPLAY_TARGETS: the first entry whose sizes match
 * wins. Every modern iPhone takes the same 886x1920, so the large display
 * leads. Apple falls back from the medium display to the Face ID large display
 * and from there to this one, so a preview here reaches every modern iPhone,
 * while one in the medium set would not reach the large displays.
 */
export const APPLE_PREVIEW_TARGETS: ApplePreviewTarget[] = [
  {
    previewType: 'IPHONE_67',
    label: 'iPhone with Dynamic Island (large display)',
    sizes: [{ width: 886, height: 1920 }],
    allowRotated: true,
    platform: 'IOS',
  },
  {
    previewType: 'IPHONE_65',
    label: 'iPhone 6.5-inch',
    sizes: [{ width: 886, height: 1920 }],
    allowRotated: true,
    platform: 'IOS',
  },
  {
    previewType: 'IPHONE_61',
    label: 'iPhone with Dynamic Island (medium display)',
    sizes: [{ width: 886, height: 1920 }],
    allowRotated: true,
    platform: 'IOS',
  },
  {
    previewType: 'IPHONE_55',
    label: 'iPhone 5.5-inch',
    sizes: [{ width: 1080, height: 1920 }],
    allowRotated: true,
    platform: 'IOS',
  },
  {
    previewType: 'IPHONE_47',
    label: 'iPhone 4.7-inch',
    sizes: [{ width: 750, height: 1334 }],
    allowRotated: true,
    platform: 'IOS',
  },
  {
    previewType: 'IPHONE_40',
    label: 'iPhone 4-inch',
    sizes: [{ width: 1080, height: 1920 }],
    allowRotated: true,
    platform: 'IOS',
  },
  {
    // After the other 886x1920 types, so a video found by its size alone goes
    // to the large display. Only an iPhone Duo board is sent here
    // (previewRenderSizeFor). The API took this type in a write test on 13
    // December 2026, and the website's own table takes 886x1920 for it.
    previewType: 'IPHONE_DUO',
    label: 'iPhone Duo',
    sizes: [{ width: 886, height: 1920 }],
    allowRotated: true,
    platform: 'IOS',
  },
  {
    previewType: 'IPAD_PRO_3GEN_129',
    label: 'iPad 13-inch',
    sizes: [{ width: 1200, height: 1600 }],
    allowRotated: true,
    platform: 'IOS',
  },
  {
    previewType: 'IPAD_PRO_3GEN_11',
    label: 'iPad 11-inch',
    sizes: [{ width: 1200, height: 1600 }],
    allowRotated: true,
    platform: 'IOS',
  },
  {
    previewType: 'IPAD_PRO_129',
    label: 'iPad Pro 12.9-inch (2nd generation)',
    sizes: [
      { width: 1200, height: 1600 },
      { width: 900, height: 1200 },
    ],
    allowRotated: true,
    platform: 'IOS',
  },
  {
    previewType: 'IPAD_105',
    label: 'iPad 10.5-inch',
    sizes: [{ width: 1200, height: 1600 }],
    allowRotated: true,
    platform: 'IOS',
  },
  {
    previewType: 'IPAD_97',
    label: 'iPad 9.7-inch',
    sizes: [{ width: 900, height: 1200 }],
    allowRotated: true,
    platform: 'IOS',
  },
  {
    previewType: 'DESKTOP',
    label: 'Mac',
    sizes: [{ width: 1920, height: 1080 }],
    allowRotated: false,
    platform: 'MAC_OS',
  },
  {
    previewType: 'APPLE_TV',
    label: 'Apple TV',
    sizes: [{ width: 1920, height: 1080 }],
    allowRotated: false,
    platform: 'TV_OS',
  },
  {
    previewType: 'APPLE_VISION_PRO',
    label: 'Apple Vision Pro',
    sizes: [{ width: 3840, height: 2160 }],
    allowRotated: false,
    platform: 'VISION_OS',
  },
];

/**
 * Everything Apple states about an App Preview file itself, as opposed to its
 * size. Enforced before a byte is uploaded, because all of it fails in
 * processing minutes later rather than at the reservation.
 */
export const PREVIEW_MIN_SECONDS = 15;
export const PREVIEW_MAX_SECONDS = 30;
/** Apple caps previews at 30 fps, whatever the editor offers for other output. */
export const PREVIEW_MAX_FPS = 30;
export const PREVIEW_MAX_BYTES = 500 * 1024 * 1024;
/** Apple's own cap per set, against 10 for screenshots. */
export const MAX_PREVIEWS_PER_SET = 3;

/**
 * Where the App Preview frame that shows second `seconds` starts, at the 30
 * frames a second the encoder writes. The encoder draws frame n at n / 30, so
 * this is the second it draws that frame at. The small allowance keeps a
 * second that is already a frame's start, such as 92 / 30, from landing on
 * the frame before through rounding.
 */
export function previewFrameStart(seconds: number): number {
  return Math.max(0, Math.floor(seconds * PREVIEW_MAX_FPS + 1e-6)) / PREVIEW_MAX_FPS;
}

/**
 * A second of an App Preview as Apple's preview frame time code, HH:MM:SS:FF
 * at the 30 frames a second the encoder writes: the frame that shows that
 * second, never the next one, which a scene change can make a different
 * picture. Apple took "00:00:05:00" in a test upload on 13 December 2026 and
 * stored the frame after it, 05:01.
 */
export function previewFrameTimeCode(seconds: number): string {
  const frames = Math.round(previewFrameStart(seconds) * PREVIEW_MAX_FPS);
  const two = (value: number) => String(value).padStart(2, '0');
  const hours = Math.floor(frames / (3600 * PREVIEW_MAX_FPS));
  const minutes = Math.floor(frames / (60 * PREVIEW_MAX_FPS)) % 60;
  const wholeSeconds = Math.floor(frames / PREVIEW_MAX_FPS) % 60;
  return `${two(hours)}:${two(minutes)}:${two(wholeSeconds)}:${two(frames % PREVIEW_MAX_FPS)}`;
}

/**
 * The preview type a pixel size belongs to, or null when Apple takes none.
 *
 * `platform` narrows the table to the version being published to. Without it
 * the iPhone rows shadow Mac and Apple TV, which share 1920x1080.
 */
export function applePreviewTargetForSize(
  width: number,
  height: number,
  platform?: string | null
): ApplePreviewTarget | null {
  for (const target of APPLE_PREVIEW_TARGETS) {
    if (platform && target.platform !== platform) continue;
    for (const size of target.sizes) {
      if (size.width === width && size.height === height) return target;
      if (target.allowRotated && size.width === height && size.height === width) return target;
    }
  }
  return null;
}

/** Every size Apple would have accepted, for the "this will not upload" hint. */
export function nearestApplePreviewSizes(
  width: number,
  height: number,
  platform?: string | null
): string {
  const portrait = height >= width;
  const candidates = APPLE_PREVIEW_TARGETS.filter(
    (target) => !platform || target.platform === platform
  ).flatMap((target) =>
    target.sizes.map((size) => {
      const rotate = target.allowRotated && portrait !== size.height >= size.width;
      return rotate
        ? { width: size.height, height: size.width, label: target.label }
        : { width: size.width, height: size.height, label: target.label };
    })
  );
  if (candidates.length === 0) return 'none for this platform';
  const ratio = width / height;
  // Same size can serve several types (886x1920 is every modern iPhone), and
  // repeating it twice in a hint helps nobody.
  const seen = new Set<string>();
  return candidates
    .map((candidate) => ({
      ...candidate,
      distance: Math.abs(candidate.width / candidate.height - ratio),
    }))
    .sort((a, b) => a.distance - b.distance)
    .filter((candidate) => {
      const key = `${candidate.width}x${candidate.height}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, 2)
    .map((candidate) => `${candidate.width}x${candidate.height} (${candidate.label})`)
    .join(' or ');
}

/**
 * The accepted preview size to render a board at, and the type it lands in.
 *
 * Preview boards are usually drawn at the project's SCREENSHOT size — a
 * 1290x2796 board is the normal case, because that is what the rest of the
 * project uses — and 1290x2796 is not an App Preview size at all. The encoder
 * rescales, so this only has to answer which accepted size to rescale to: same
 * orientation as the board, closest aspect among the sizes this platform takes.
 *
 * An iPhone Duo board is the exception. Its shape is closer to an iPad's, but
 * Apple takes the standard iPhone size for Duo previews, 886 x 1920 either
 * way up (App preview specifications), in the Duo's own set. It never goes
 * into an iPad set, and no other board goes into the Duo's.
 *
 * An Apple Watch board gets none. Apple takes no previews for Apple Watch,
 * and the nearest shape is an iPad's, where an upload set to replace would
 * delete the iPad previews.
 */
export function previewRenderSizeFor(
  width: number,
  height: number,
  platform?: string | null
): { width: number; height: number; target: ApplePreviewTarget } | null {
  if (isAppleWatchSize(width, height)) return null;
  const portrait = height >= width;
  const duo = isIphoneDuoSize(width, height);
  const candidates = APPLE_PREVIEW_TARGETS.filter(
    (target) => (!platform || target.platform === platform) && duo === (target.previewType === 'IPHONE_DUO')
  ).flatMap((target) =>
    target.sizes.map((size) => {
      const rotate = target.allowRotated && portrait !== size.height >= size.width;
      return rotate
        ? { width: size.height, height: size.width, target }
        : { width: size.width, height: size.height, target };
    })
  );
  if (candidates.length === 0) return null;

  const ratio = width / height;
  return candidates
    .map((candidate) => ({
      ...candidate,
      distance: Math.abs(candidate.width / candidate.height - ratio),
    }))
    .sort((a, b) => a.distance - b.distance)[0];
}

// --- Google Play ------------------------------------------------------------

export interface PlayImageTarget {
  /** AppImageType, the last path segment of the upload URL. */
  imageType: string;
  label: string;
  /** How many images Play keeps in this slot. Extras are rejected. */
  max: number;
  /** Feature graphic and icon are a single fixed size; screenshots are a range. */
  exactSize?: { width: number; height: number };
  note?: string;
}

export const PLAY_IMAGE_TARGETS: PlayImageTarget[] = [
  { imageType: 'phoneScreenshots', label: 'Phone screenshots', max: 8, note: 'At least 2 required' },
  { imageType: 'sevenInchScreenshots', label: '7-inch tablet screenshots', max: 8 },
  { imageType: 'tenInchScreenshots', label: '10-inch tablet screenshots', max: 8 },
  { imageType: 'wearScreenshots', label: 'Wear OS screenshots', max: 8 },
  { imageType: 'tvScreenshots', label: 'Android TV screenshots', max: 8 },
  {
    imageType: 'featureGraphic',
    label: 'Feature graphic',
    max: 1,
    exactSize: { width: 1024, height: 500 },
  },
  {
    imageType: 'icon',
    label: 'App icon',
    max: 1,
    exactSize: { width: 512, height: 512 },
  },
  {
    imageType: 'tvBanner',
    label: 'Android TV banner',
    max: 1,
    exactSize: { width: 1280, height: 720 },
  },
];

/**
 * Google Play's foldable screenshots. Play Console has had a Foldable
 * screenshots section on the store listing since November 2026, and from
 * April 2027 a new app or an update needs at least one 1:1 and one 4:3 of the
 * open inner screen and one 10:16 of the closed outer screen there. A game
 * needs the 1:1, a 4:3 or 3:4 open and a 16:10 or 10:16 closed, held the way
 * the game is played
 * (https://support.google.com/googleplay/android-developer/answer/9866151,
 * read 26 November 2026). AppImageType has no foldable value
 * (https://developers.google.com/android-publisher/api-ref/rest/v3/AppImageType),
 * so the API can't upload them: they go in by hand in Play Console.
 *
 * The first four are the sizes Google's capture guide makes
 * (https://developer.android.com/google/play/requirements/screenshots-android-cli).
 * 2016x2688 is its 4:3 inner screen held upright, for the 3:4 shot answer
 * 9866151 allows and the guide doesn't list. All five are the canvas's Google
 * Play Foldable presets. Play takes other sizes at these shapes too, but 10:16
 * and 16:10 are tablet shapes as well, so only these exact sizes are known to
 * be foldable shots. Without the check, a
 * foldable board was offered a tablet slot, and would have gone up
 * beside the tablet screenshots, or in their place.
 */
export const PLAY_FOLDABLE_SIZES: ReadonlyArray<{ width: number; height: number }> = [
  { width: 2106, height: 2106 },
  { width: 2688, height: 2016 },
  { width: 1260, height: 2016 },
  { width: 2016, height: 1260 },
  { width: 2016, height: 2688 },
];

export function isPlayFoldableSize(width: number, height: number): boolean {
  return PLAY_FOLDABLE_SIZES.some((size) => size.width === width && size.height === height);
}

/** Why a foldable shot can't go up from this app, and where it goes instead. */
export const PLAY_FOLDABLE_PROBLEM =
  'Google Play takes foldable screenshots only in Play Console. Add them there, under Foldable screenshots';

/**
 * A sensible default slot for a size, always overridable in the dialog. Play
 * does not tie sizes to slots, so this is a convenience, not a rule. Each of
 * the canvas's own Google Play sizes lands in the slot it is named for.
 */
export function suggestPlayImageType(width: number, height: number): string {
  const exact = PLAY_IMAGE_TARGETS.find(
    (target) =>
      target.exactSize && target.exactSize.width === width && target.exactSize.height === height
  );
  if (exact) return exact.imageType;
  const long = Math.max(width, height);
  const short = Math.min(width, height);
  // Wear OS takes only squares of 384 px and up, and a square that small is a watch screen.
  if (width === height && short >= 384 && long <= 600) return 'wearScreenshots';
  // Longer than 16:9 is a phone held either way (20:9 phones, the iPhone
  // canvas). No tablet or TV screen has that shape.
  if (long * 9 > short * 16) return 'phoneScreenshots';
  // 16:9 held sideways is a landscape game's phone shot as often as a TV's,
  // and every listing needs phone shots, while TV shots show only on Android
  // TV. Only a 4K one is taken for a TV's.
  if (width > height && long * 9 === short * 16 && short >= 2160) return 'tvScreenshots';
  // A tablet: 1200 px across is a 7-inch one, 1440 px and up a 10-inch one.
  if (short >= 1440) return 'tenInchScreenshots';
  if (short >= 1200) return 'sevenInchScreenshots';
  return 'phoneScreenshots';
}

/**
 * Play's published limits (answer 9866151, read 26 November 2026): PNG or
 * JPEG, every side 320 to 3840 px, and then one shape rule per slot.
 * - Phone and tablet: the long side at most 2.3 times the short one, which
 *   the page says "for standard phone and tablet screenshots". This check
 *   said twice before that, and Google's capture guide makes 20:9 phone shots.
 * - Wear OS: square, at least 384 x 384.
 * - Android TV: the page gives no shape, so the twice it gave for every
 *   screenshot before stays.
 * A foldable shot passes all of that but no API slot takes it.
 * Returns a sentence when something is off, null when the image is fine.
 */
export function validatePlayImage(
  width: number,
  height: number,
  imageType: string
): string | null {
  const target = PLAY_IMAGE_TARGETS.find((entry) => entry.imageType === imageType);
  if (target?.exactSize) {
    if (width !== target.exactSize.width || height !== target.exactSize.height) {
      return `${target.label} has to be exactly ${target.exactSize.width}x${target.exactSize.height}`;
    }
    return null;
  }
  if (isPlayFoldableSize(width, height)) return PLAY_FOLDABLE_PROBLEM;
  const long = Math.max(width, height);
  const short = Math.min(width, height);
  if (short < 320) return 'Play needs every side to be at least 320 px';
  if (long > 3840) return 'Play needs every side to be at most 3840 px';
  if (imageType === 'wearScreenshots') {
    if (width !== height) return 'Wear OS screenshots have to be square';
    if (short < 384) return 'Wear OS screenshots have to be at least 384x384';
    return null;
  }
  if (imageType === 'tvScreenshots') {
    if (long > short * 2) return 'Play needs the long side to be at most twice the short side';
    return null;
  }
  // In whole numbers: 2.3 has no exact binary form, and 1080 x 2484 is right on the line.
  if (long * 10 > short * 23) return 'Play needs the long side to be at most 2.3 times the short side';
  return null;
}

// --- Languages --------------------------------------------------------------

// A language is a store slot too: Apple keys a screenshot set by (version,
// locale, display type) and Play puts the language in the upload path, so a
// project locale that reaches an upload unmapped lands in whichever listing
// happened to be selected. That failure is invisible until Apple finishes
// processing hours later, which is exactly the reason the display type table
// above refuses to guess, so the language lookups live here beside it: one
// registration site for every store slot this app knows about.
//
// The three vocabularies differ on purpose (see src/lib/i18n/locales.ts): our
// key is 'zh-Hans', Apple says 'zh-Hans', Play says 'zh-CN'. Nothing here
// derives one from the other.

export interface LocaleTarget {
  /** Our editor locale code, the key the rest of the project uses. */
  code: string;
  /** What speakers call it, for the row label. */
  name: string;
  /** AppStoreLocalization.locale. Absent means Apple has no such localization. */
  appleLocale?: string;
  /** Play listing path segment. Absent means Play has no such listing. */
  playLanguage?: string;
}

export const LOCALE_TARGETS: LocaleTarget[] = LOCALES.map((locale) => ({
  code: locale.code,
  name: locale.nativeName,
  appleLocale: locale.appleLocale,
  playLanguage: locale.playLanguage,
}));

// Both stores return their codes in whatever case they feel like, and 'zh-hans'
// missing 'zh-Hans' would read to the user as "that language does not exist in
// App Store Connect". Matching is case-insensitive in both directions; the
// stored value is always the canonical one from the table.
const localeByCode = new Map(LOCALE_TARGETS.map((target) => [target.code.toLowerCase(), target]));
const localeByApple = new Map(
  LOCALE_TARGETS.filter((target) => target.appleLocale).map((target) => [
    target.appleLocale!.toLowerCase(),
    target,
  ])
);
const localeByPlay = new Map(
  LOCALE_TARGETS.filter((target) => target.playLanguage).map((target) => [
    target.playLanguage!.toLowerCase(),
    target,
  ])
);

export function localeTargetFor(code: string): LocaleTarget | null {
  return localeByCode.get(code.trim().toLowerCase()) ?? null;
}

/** Our code to Apple's. Null means Apple has no localization for it. */
export function appleLocaleFor(code: string): string | null {
  return localeTargetFor(code)?.appleLocale ?? null;
}

/** Our code to Play's. Null means Play has no listing language for it. */
export function playLanguageFor(code: string): string | null {
  return localeTargetFor(code)?.playLanguage ?? null;
}

/** Apple's code back to ours, so picking a localization can retarget the render. */
export function localeForAppleLocale(appleLocale: string): string | null {
  return localeByApple.get(appleLocale.trim().toLowerCase())?.code ?? null;
}

/** Play's code back to ours. 'iw-IL' and 'fil' only resolve through this table. */
export function localeForPlayLanguage(playLanguage: string): string | null {
  return localeByPlay.get(playLanguage.trim().toLowerCase())?.code ?? null;
}
