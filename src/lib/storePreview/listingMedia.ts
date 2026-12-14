/**
 * Which boards the App Store listing preview shows on each device, in what
 * order, and which of them a search result leads with.
 *
 * Read from App Store Connect's device preview (its script, 13 December 2026)
 * and checked against Ludo Wala's live listing, whose screenshots are in the
 * 6.3-inch set and whose video is alone in the 6.9-inch set:
 *
 * - Each platform has its sets in a fixed order, the biggest iPhone first
 *   (APP_STORE_SET_ORDER). An iPhone Duo looks in the Duo's own set first.
 * - The product page shows the videos of the first set that has videos, then
 *   the screenshots of the first set that has screenshots, so one size of
 *   screenshot only. Ludo's page shows its video, then its 6.3-inch
 *   screenshots. Only the device's own platform shows videos; the rows for
 *   the other platforms are screenshots.
 * - A search result with no search art leads with that first video only when
 *   it is in the same set as those screenshots, or when there are no
 *   screenshots. Ludo's search shows three screenshots and no video.
 * - On an iPhone or an iPhone Duo, a video joins the row only when its shape
 *   is within 0.01 of a screenshot's there. The others move down the page to
 *   "A Closer Look" (O and A_CLOSER_LOOK in its script). An iPad keeps them
 *   all in the row.
 *
 * Boards are put in the set the upload would put them in, at the size the
 * publish dialog uploads them at, so the preview shows what the store would.
 */

import type { ArtboardState, Size } from '@/types/artboard';
import type { DeviceFormat } from '@/lib/deviceRegistry';
import type { BoardSpill } from '@/lib/spanArtboards';
import {
  MAX_PREVIEWS_PER_SET,
  PREVIEW_MAX_SECONDS,
  PREVIEW_MIN_SECONDS,
  appleTargetForSize,
  previewRenderSizeFor,
} from '@/lib/publish/storeTargets';
import { MEDIA_PLATFORMS, isDuoShotSize, mediaPlatformOf, type AppStoreDevice, type MediaPlatform } from './appStoreDevice';
import { shownPart, storeRecording } from './posterFrame';

/**
 * Each platform's screenshot sets, in the order App Store Connect looks
 * through them (C in its script, by the names its API uses). A video's set is
 * APP_ and its preview type: IPHONE_67 is APP_IPHONE_67.
 */
export const APP_STORE_SET_ORDER: Record<MediaPlatform, readonly string[]> = {
  iphone: [
    'APP_IPHONE_67',
    'APP_IPHONE_65',
    'APP_IPHONE_61',
    'APP_IPHONE_58',
    'APP_IPHONE_55',
    'APP_IPHONE_47',
    'APP_IPHONE_40',
    'APP_IPHONE_35',
  ],
  ipad: ['APP_IPAD_PRO_3GEN_129', 'APP_IPAD_PRO_3GEN_11', 'APP_IPAD_PRO_129', 'APP_IPAD_105', 'APP_IPAD_97'],
  watch: ['APP_WATCH_SERIES_10', 'APP_WATCH_ULTRA', 'APP_WATCH_SERIES_7', 'APP_WATCH_SERIES_4', 'APP_WATCH_SERIES_3'],
};

/**
 * The iPhone Duo's own set, which only an iPhone Duo shows, ahead of the others
 * (deviceTypesToPrefer). Its screenshots and its videos both go up in it.
 */
export const DUO_SET = 'APP_IPHONE_DUO';

/** Boards at a size no App Store set takes. They come last, so they show only when nothing else does. */
export const NO_SET = 'NONE';

/** How each set is named to people. */
const SET_SIZES: Record<string, string> = {
  APP_IPHONE_67: '6.9-inch',
  APP_IPHONE_65: '6.5-inch',
  APP_IPHONE_61: '6.3-inch',
  APP_IPHONE_58: '5.8-inch',
  APP_IPHONE_55: '5.5-inch',
  APP_IPHONE_47: '4.7-inch',
  APP_IPHONE_40: '4-inch',
  APP_IPHONE_35: '3.5-inch',
  APP_IPAD_PRO_3GEN_129: '13-inch',
  APP_IPAD_PRO_3GEN_11: '11-inch',
  APP_IPAD_PRO_129: '12.9-inch',
  APP_IPAD_105: '10.5-inch',
  APP_IPAD_97: '9.7-inch',
};

/** A set's size as people say it, such as "6.9-inch", or null for a set without one. */
export function setSizeName(set: string): string | null {
  return SET_SIZES[set] ?? null;
}

/** A board on its way to App Store Connect. */
export interface ListingBoard {
  /** As the store gets it: laid out again at the upload size when the upload converts it. */
  board: ArtboardState;
  /** What it shows of its neighbours, worked out over its own set. */
  spill: BoardSpill;
  /** An app preview: drawn at its poster frame, under a play button. */
  video: boolean;
  /** A video's length in seconds, as Publish measures it. */
  seconds?: number;
}

/**
 * Whether Apple takes an App Preview this long: 15 to 30 seconds, counted the
 * way Publish counts them, to the nearest second.
 */
export function previewLengthFits(seconds: number): boolean {
  const whole = Math.round(seconds);
  return whole >= PREVIEW_MIN_SECONDS && whole <= PREVIEW_MAX_SECONDS;
}

/** A board in the set it goes up to. */
export interface ListingEntry extends ListingBoard {
  /** A screenshot display type such as APP_IPHONE_61, DUO_SET or NO_SET. */
  set: string;
  /** What App Store Connect gets, which is the shape of its place in the listing: a screenshot's own size, a video's encoded size. */
  size: Size;
  platform: MediaPlatform;
}

export interface ListingShot extends ListingEntry {
  /** Unique within the listing. The screen's observer and the 3D budget go by it. */
  index: number;
}

export type ListingMedia = Record<MediaPlatform, ListingShot[]>;

export const NO_MEDIA: ListingMedia = { iphone: [], ipad: [], watch: [] };

function platformOfSet(set: string): MediaPlatform | null {
  if (set === DUO_SET) return 'iphone';
  return MEDIA_PLATFORMS.find((platform) => APP_STORE_SET_ORDER[platform].includes(set)) ?? null;
}

/**
 * Each board in the App Store set the upload puts it in. A video goes in its
 * preview type's set at the size it is encoded at: an iPhone Duo board's in
 * the Duo's set, at 886 x 1920 like any iPhone's. A recording on an Apple
 * Watch board is left out, because Apple takes no Watch previews, and so is
 * one Publish turns down for its length.
 */
export function listingEntries(boards: ListingBoard[]): ListingEntry[] {
  const entries: ListingEntry[] = [];
  for (const item of boards) {
    const { width, height } = item.board.size;
    if (item.video) {
      if (item.seconds !== undefined && !previewLengthFits(item.seconds)) continue;
      const render = previewRenderSizeFor(width, height, 'IOS');
      if (!render) continue;
      const set = `APP_${render.target.previewType}`;
      const size = { width: render.width, height: render.height };
      entries.push({ ...item, set, size, platform: platformOfSet(set) ?? mediaPlatformOf(size) });
      continue;
    }
    const target = appleTargetForSize(width, height)?.displayType;
    const set = target && platformOfSet(target) ? target : NO_SET;
    entries.push({ ...item, set, size: item.board.size, platform: platformOfSet(set) ?? mediaPlatformOf(item.board.size) });
  }
  return entries;
}

/** How close two shapes (width over height) must be to count as one, App Store Connect's 0.01 ("gw"). */
const SAME_SHAPE = 0.01;

/**
 * Whether a video at `video` joins the row of screenshots at `shots` on an
 * iPhone, rather than moving down to "A Closer Look": when its shape is
 * within 0.01 of one of theirs, or there are none. Once any screenshot is
 * upright, one on its side counts as turned upright, except an iPhone Duo
 * size, as the row draws them (shelfItems).
 */
export function videoJoinsRow(video: Size, shots: readonly Size[]): boolean {
  if (shots.length === 0) return true;
  const upright = shots.some((size) => size.height >= size.width);
  const shape = video.width / video.height;
  return shots.some((size) => {
    const aspect = !upright || size.height >= size.width || isDuoShotSize(size) ? size.width / size.height : size.height / size.width;
    return Math.abs(shape - aspect) < SAME_SHAPE;
  });
}

/** The sets a device looks through for one platform, in order. */
export function setOrder(platform: MediaPlatform, device: AppStoreDevice): string[] {
  return [...(platform === 'iphone' && device === 'duo' ? [DUO_SET] : []), ...APP_STORE_SET_ORDER[platform], NO_SET];
}

/** What a device shows of the listing: each platform's row on the product page and its search result. */
export interface DeviceListing {
  media: ListingMedia;
  search: ListingMedia;
  /**
   * The videos the product page shows under "A Closer Look", after the
   * description: on an iPhone or an iPhone Duo, those whose shape matches no
   * screenshot in the row (videoJoinsRow).
   */
  closerLook: ListingShot[];
  /** The set each platform's first video is in, whether or not search shows it. */
  videoSets: Record<MediaPlatform, string | null>;
}

/** The listing as `device` shows it, numbered across the listing. */
export function listingFor(entries: ListingEntry[], device: AppStoreDevice): DeviceListing {
  const own: MediaPlatform = device === 'ipad' ? 'ipad' : 'iphone';
  const media: ListingMedia = { iphone: [], ipad: [], watch: [] };
  const search: ListingMedia = { iphone: [], ipad: [], watch: [] };
  const videoSets: Record<MediaPlatform, string | null> = { iphone: null, ipad: null, watch: null };
  let closerLook: ListingShot[] = [];
  let index = 0;
  for (const platform of MEDIA_PLATFORMS) {
    const order = setOrder(platform, device);
    const mine = entries.filter((entry) => entry.platform === platform);
    const first = (video: boolean) => order.find((set) => mine.some((entry) => entry.video === video && entry.set === set));
    const shotSet = first(false);
    const videoSet = first(true);
    const videos = mine
      .filter((entry) => entry.video && entry.set === videoSet)
      .slice(0, MAX_PREVIEWS_PER_SET)
      .map((entry) => ({ ...entry, index: index++ }));
    const shots = mine.filter((entry) => !entry.video && entry.set === shotSet).map((entry) => ({ ...entry, index: index++ }));
    if (platform === own) {
      const shotSizes = shots.map((shot) => shot.size);
      const joins = (video: ListingShot) => own !== 'iphone' || videoJoinsRow(video.size, shotSizes);
      media[platform] = [...videos.filter(joins), ...shots];
      closerLook = videos.filter((video) => !joins(video));
    } else {
      media[platform] = shots;
    }
    const leads = videos.length > 0 && (shotSet === undefined || shotSet === videoSet);
    search[platform] = leads ? [videos[0], ...shots] : shots;
    videoSets[platform] = videoSet ?? null;
  }
  return { media, search, closerLook, videoSets };
}

/**
 * How much of a board a video encoded at `size` leaves out, from 0 to 1. The
 * encoder scales the board to fill the video and centres it (videoExport.ts),
 * so it keeps all of one side and cuts the other to the video's shape.
 */
export function lostShare(board: Size, size: Size): number {
  const boardShape = board.width / board.height;
  const videoShape = size.width / size.height;
  return 1 - Math.min(boardShape, videoShape) / Math.max(boardShape, videoShape);
}

/**
 * What an App Preview encoded at `size` leaves out of a board. The recording
 * fills the part of the board the video shows (storeCut), so the recording
 * loses its sides, or its top and bottom, when its own shape is not the
 * video's. The board's shape stands in for it until the editor has read the
 * recording's size. Text stays where it is on the board, so a text box past
 * that part is cut too. Null when the video keeps all of them.
 */
export function videoLeavesOut(board: ArtboardState, size: Size): 'sides' | 'top and bottom' | 'text' | null {
  const recording = storeRecording(board);
  const own =
    recording?.naturalVideoWidth && recording.naturalVideoHeight
      ? { width: recording.naturalVideoWidth, height: recording.naturalVideoHeight }
      : board.size;
  if (lostShare(own, size) > 0.02) return own.width / own.height > size.width / size.height ? 'sides' : 'top and bottom';
  const part = shownPart(board.size, size);
  const past = board.elements.some((el) => {
    if (el.hidden || el.type !== 'text') return false;
    const scale = el.scale || 1;
    return (
      el.position.x < part.x - 1 ||
      el.position.y < part.y - 1 ||
      el.position.x + el.size.width * scale > part.x + part.width + 1 ||
      el.position.y + el.size.height * scale > part.y + part.height + 1
    );
  });
  return past ? 'text' : null;
}

/** The device a listing opens on: the iPhone, else the Duo or the iPad when only they have media. */
export function firstDevice(entries: ListingEntry[]): AppStoreDevice {
  const has = (sets: readonly string[]) => entries.some((entry) => sets.includes(entry.set));
  if (has(APP_STORE_SET_ORDER.iphone)) return 'iphone';
  if (has([DUO_SET])) return 'duo';
  if (has(APP_STORE_SET_ORDER.ipad)) return 'ipad';
  return 'iphone';
}

/** Whether a platform has screenshots in one of its own sets, which a stand-in set would otherwise fill. */
export function hasOwnScreenshots(entries: ListingEntry[], platform: 'iphone' | 'ipad'): boolean {
  return entries.some((entry) => !entry.video && APP_STORE_SET_ORDER[platform].includes(entry.set));
}

/**
 * The Every device sets that stand in for a platform the project has no
 * screenshots of, in App Store Connect's order of display types: 6.9-inch
 * before 6.3-inch, 13-inch before 11-inch. The export makes the sets the
 * project lists, so these are what would be uploaded.
 */
export const STAND_IN_SETS: Record<'iphone' | 'ipad', readonly DeviceFormat[]> = {
  iphone: ['ios-large', 'ios'],
  ipad: ['ipad-pro-13', 'ipad-11'],
};

/** The set the project makes for a platform it has no screenshots of, or null. */
export function standInSet(platform: 'iphone' | 'ipad', makes: readonly DeviceFormat[]): DeviceFormat | null {
  return STAND_IN_SETS[platform].find((format) => makes.includes(format)) ?? null;
}
