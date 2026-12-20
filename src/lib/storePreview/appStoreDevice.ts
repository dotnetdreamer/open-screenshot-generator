/**
 * The App Store listing as App Store Connect's device preview lays it out:
 * the devices it offers, their screens in points, and the numbers that change
 * with the width of the screen (page margins, columns, header height).
 *
 * Read from that preview itself (an app version in App Store Connect, Device
 * Preview) on 13 December 2026: its style sheets, its script, and the layout
 * of every device, orientation and page, with a test header and search art
 * uploaded to a draft version and removed again. Names in quotes are the ones
 * the preview's script uses, so a later check against a newer build can find
 * them.
 */

import type { ArtboardState, Size } from '@/types/artboard';
import { placementCropFor, type CreativePlacement, type PixelRect } from '@/lib/creative/specs';
import { isWatchScreenshotSize } from '@/lib/deviceRegistry';

export type AppStoreDevice = 'iphone' | 'duo' | 'ipad';
/** iPhone Duo folds: the outer screen is the one you see when it is shut. */
export type DuoScreen = 'outer' | 'inner';
export type Orientation = 'portrait' | 'landscape';

export interface AppStoreView {
  device: AppStoreDevice;
  /** Read for iPhone Duo only. */
  screen: DuoScreen;
  /** iPhone is always portrait: the preview offers no landscape for it. */
  orientation: Orientation;
}

export const APP_STORE_DEVICES: readonly { id: AppStoreDevice; label: string }[] = [
  { id: 'iphone', label: 'iPhone' },
  { id: 'duo', label: 'iPhone Duo' },
  { id: 'ipad', label: 'iPad' },
];

/** Each screen held upright, in points. */
const PORTRAIT_SIZE = {
  iphone: { width: 393, height: 852 },
  'duo-outer': { width: 466, height: 678 },
  'duo-inner': { width: 669, height: 951 },
  ipad: { width: 1024, height: 1366 },
} as const;

/**
 * Screenshot sizes App Store Connect keeps upright on iPhone Duo, one per
 * screen. The preview names them by size alone ("ne").
 */
const DUO_SHOT_SIZES: readonly Size[] = [
  { width: 1398, height: 2034 },
  { width: 2007, height: 2853 },
];

export function canRotate(device: AppStoreDevice): boolean {
  return device !== 'iphone';
}

export function viewSize(view: AppStoreView): Size {
  const portrait =
    view.device === 'duo' ? PORTRAIT_SIZE[view.screen === 'inner' ? 'duo-inner' : 'duo-outer'] : PORTRAIT_SIZE[view.device];
  return view.orientation === 'landscape' && canRotate(view.device)
    ? { width: portrait.height, height: portrait.width }
    : { width: portrait.width, height: portrait.height };
}

/** The six widths the preview lays out by ("sizeClass", 1 to 6). */
export type WidthBand = 1 | 2 | 3 | 4 | 5 | 6;

/** Where bands 2 to 6 start, in points ("ke"). */
const BAND_STARTS = [375, 501, 727, 982, 1195] as const;

export function widthBand(width: number): WidthBand {
  let band = 1;
  for (const start of BAND_STARTS) if (width >= start) band += 1;
  return band as WidthBand;
}

export type DuoPose = 'outer-portrait' | 'outer-landscape' | 'inner-portrait' | 'inner-landscape';

/** The margin at each side of the page ("lf"). */
const PAGE_MARGIN: Record<WidthBand, number> = { 1: 16, 2: 20, 3: 20, 4: 34, 5: 52, 6: 52 };

export interface AppStoreLayout {
  view: AppStoreView;
  width: number;
  height: number;
  band: WidthBand;
  /**
   * Bands 1 to 3. The tab bar runs along the bottom and the back and share
   * buttons float on their own. Wider screens put the tabs at the top.
   */
  compact: boolean;
  /**
   * The bigger lockup, and search media boxed to 16:9 (14:9 on iPad): iPad
   * and the open iPhone Duo.
   */
  regular: boolean;
  pose: DuoPose | null;
  margin: number;
  /** How far down the buttons at the top of the product page sit. */
  chromeTop: number;
  /** The same on the search page. */
  searchChromeTop: number;
  /**
   * iPhone Duo's upright bar of buttons and tabs at the right edge: how far
   * in its middle runs, and how much of the page it keeps clear. Null when
   * the tabs sit at the bottom or the top.
   */
  sideBar: { center: number; clearance: number } | null;
}

export function appStoreLayout(view: AppStoreView): AppStoreLayout {
  const fixed: AppStoreView = canRotate(view.device) ? view : { ...view, orientation: 'portrait' };
  const { width, height } = viewSize(fixed);
  const band = widthBand(width);
  const duo = fixed.device === 'duo';
  const pose: DuoPose | null = duo ? `${fixed.screen}-${fixed.orientation}` : null;
  const innerPortrait = pose === 'inner-portrait';
  return {
    view: fixed,
    width,
    height,
    band,
    compact: band <= 3,
    regular: duo ? fixed.screen === 'inner' : band >= 4,
    pose,
    margin: PAGE_MARGIN[band],
    chromeTop: duo ? (innerPortrait ? 22 : 27) : fixed.device === 'ipad' ? 32 : 61,
    searchChromeTop: duo ? (innerPortrait ? 20 : 23) : fixed.device === 'ipad' ? 32 : 61,
    // Centred on the outer camera's line, 48 points in, and the page keeps
    // 10 points clear of the bar's 48-point width. The inner screen in
    // landscape puts the bar on the same line.
    sideBar: duo && !innerPortrait ? { center: 48, clearance: 82 } : null,
  };
}

// --- the device around the screen ---------------------------------------------

type Corners<T> = [T, T, T, T];

export interface DeviceFrame {
  bezel: number;
  /** Top left, top right, bottom right, bottom left. */
  screenRadii: Corners<number>;
  frameRadii: Corners<number>;
  /** iPhone Duo's pale rim. Corners on the hinge are square. */
  rim: { width: number; square: Corners<boolean> } | null;
  /** The camera, its middle in points from the frame's top left corner. */
  camera: { shape: 'pill' | 'circle'; x: number; y: number; width: number; height: number } | null;
}

/** Corners as they land once the device is turned on its side ("ae"). */
function turned<T>(corners: Corners<T>): Corners<T> {
  return [corners[3], corners[0], corners[1], corners[2]];
}

export function deviceFrame(layout: AppStoreLayout): DeviceFrame {
  const { device, screen, orientation } = layout.view;
  if (device === 'ipad') {
    return { bezel: 24, screenRadii: [38, 38, 38, 38], frameRadii: [62, 62, 62, 62], rim: null, camera: null };
  }
  if (device === 'iphone') {
    return {
      bezel: 12,
      screenRadii: [65, 65, 65, 65],
      frameRadii: [78, 78, 78, 78],
      rim: null,
      camera: { shape: 'pill', x: layout.width / 2 + 12, y: 42.5, width: 126, height: 37 },
    };
  }
  const outer = screen === 'outer';
  const landscape = orientation === 'landscape';
  const turn = <T,>(corners: Corners<T>) => (landscape ? turned(corners) : corners);
  const frameWidth = layout.width + 24;
  const frameHeight = layout.height + 24;
  return {
    bezel: 12,
    screenRadii: turn<number>(outer ? [5, 59, 59, 5] : [55, 55, 55, 55]),
    frameRadii: turn<number>(outer ? [17, 71, 71, 17] : [67, 67, 67, 67]),
    rim: { width: 4.8, square: turn<boolean>(outer ? [true, false, false, true] : [false, false, false, false]) },
    camera: outer
      ? { shape: 'circle', x: frameWidth - 60, y: landscape ? frameHeight - 60 : 60, width: 36, height: 36 }
      : null,
  };
}

/** The whole device as drawn, rim included, in points. */
export function deviceOuterSize(layout: AppStoreLayout): Size {
  const frame = deviceFrame(layout);
  const edge = frame.bezel + (frame.rim?.width ?? 0);
  return { width: layout.width + edge * 2, height: layout.height + edge * 2 };
}

// --- the header ---------------------------------------------------------------

/** Points of mirrored, blurred art above the header on iPhone and iPad ("--uber-bg-extension"). */
export const HEADER_MIRROR = 60;

const DUO_HEADER_HEIGHT: Record<DuoPose, number> = {
  'outer-portrait': 200,
  'outer-landscape': 178.8,
  'inner-portrait': 350,
  'inner-landscape': 350,
};

/** The header's height on this screen ("--hero-height"). */
export function headerHeight(layout: AppStoreLayout): number {
  if (layout.pose) return DUO_HEADER_HEIGHT[layout.pose];
  if (layout.width <= 650) return 200;
  return layout.view.device === 'iphone' ? 178.8 : 350;
}

export interface HeaderBox {
  /** Where the art starts, from the top of the screen. */
  top: number;
  width: number;
  height: number;
  /** The mirrored strip above it, 0 when there is none. */
  mirror: number;
}

/**
 * Where the header art sits on the page. iPhone and iPad start it under a
 * strip of the art's own top edge, mirrored; iPhone Duo starts it at the top
 * of the screen. In landscape the box keeps the art's shape up to its height.
 */
export function headerBox(layout: AppStoreLayout, art: Size): HeaderBox {
  const height = headerHeight(layout);
  const mirror = layout.view.device === 'duo' ? 0 : HEADER_MIRROR;
  const fitted =
    mirror > 0 && layout.view.orientation === 'landscape'
      ? Math.min((layout.width * art.height) / art.width, height)
      : height;
  return { top: mirror, width: layout.width, height: fitted, mirror };
}

/** The part of the art a box shows when the art covers it, centred. */
export function coverCrop(art: Size, box: Size): PixelRect {
  const scale = Math.max(box.width / art.width, box.height / art.height);
  const width = box.width / scale;
  const height = box.height / scale;
  return { x: (art.width - width) / 2, y: (art.height - height) / 2, width, height };
}

/**
 * The part of an artboard a box shows of a placement: App Store Connect
 * makes the placement's picture from the board (placementCropFor, a cut of a
 * universal image), and the box is filled with that picture, centred.
 */
export function placementView(board: Pick<ArtboardState, 'creativeAsset' | 'size'>, placement: CreativePlacement, box: Size): PixelRect {
  const image = placementCropFor(board, placement);
  const crop = coverCrop(image, box);
  return { ...crop, x: image.x + crop.x, y: image.y + crop.y };
}

/** Where the header sits on this screen, and the part of the artboard it shows. */
export function heroView(layout: AppStoreLayout, board: Pick<ArtboardState, 'creativeAsset' | 'size'>): { box: HeaderBox; crop: PixelRect } {
  const box = headerBox(layout, placementCropFor(board, 'header'));
  return { box, crop: placementView(board, 'header', box) };
}

/** Every way the preview shows a product page. */
const PAGE_VIEWS: readonly AppStoreView[] = [
  { device: 'iphone', screen: 'outer', orientation: 'portrait' },
  { device: 'duo', screen: 'outer', orientation: 'portrait' },
  { device: 'duo', screen: 'outer', orientation: 'landscape' },
  { device: 'duo', screen: 'inner', orientation: 'portrait' },
  { device: 'duo', screen: 'inner', orientation: 'landscape' },
  { device: 'ipad', screen: 'outer', orientation: 'portrait' },
  { device: 'ipad', screen: 'outer', orientation: 'landscape' },
];

/**
 * Where a header is clear of the page around it on every screen. What lies
 * above `top` shows upside down in the strip over the header on some device,
 * and what lies right of `right` is behind the side bar of an iPhone Duo.
 * Both in the artboard's pixels.
 */
export function headerClearance(board: Pick<ArtboardState, 'creativeAsset' | 'size'>): { top: number; right: number } {
  let top = 0;
  let right = board.size.width;
  for (const view of PAGE_VIEWS) {
    const layout = appStoreLayout(view);
    const { box, crop } = heroView(layout, board);
    const pixels = crop.width / box.width;
    if (box.mirror > 0) top = Math.max(top, crop.y + box.mirror * pixels);
    if (layout.sideBar) right = Math.min(right, crop.x + crop.width - layout.sideBar.clearance * pixels);
  }
  return { top, right };
}

// --- screenshots on the product page --------------------------------------------

/** The platforms a listing has screenshots for. */
export type MediaPlatform = 'iphone' | 'ipad' | 'watch';

/** App Store Connect lists the platforms in this order under the screenshots ("Oa"). */
export const MEDIA_PLATFORMS: readonly MediaPlatform[] = ['iphone', 'ipad', 'watch'];

interface Columns {
  columns: number;
  gutter: number;
}

const cols = (columns: number, gutter: number): Columns => ({ columns, gutter });

/** Upright iPhone screenshots ("mt"). */
const IPHONE_PORTRAIT_COLUMNS: Record<WidthBand, Columns> = {
  1: cols(1.5, 8), 2: cols(1.5, 10), 3: cols(3, 20), 4: cols(4, 20), 5: cols(5, 24), 6: cols(6, 24),
};
/** Upright iPad screenshots ("ut"). */
const IPAD_PORTRAIT_COLUMNS: Record<WidthBand, Columns> = {
  1: cols(1.5, 8), 2: cols(1.5, 10), 3: cols(2, 20), 4: cols(2.5, 20), 5: cols(4, 24), 6: cols(5, 24),
};
/** Screenshots on their side, from an iPhone or an iPad, and the videos under "A Closer Look" ("It", also "eR"). */
const LANDSCAPE_COLUMNS: Record<WidthBand, Columns> = {
  1: cols(1, 8), 2: cols(1, 10), 3: cols(1.5, 20), 4: cols(2, 20), 5: cols(2.5, 24), 6: cols(3, 24),
};

/** App Store Connect counts a square as upright. */
const isUpright = (size: Size) => size.height >= size.width;

/** How much of the page width the side bar keeps clear on the product page. */
export function productInset(layout: AppStoreLayout): number {
  return layout.sideBar?.clearance ?? 0;
}

export interface MediaShelf {
  /** Each screenshot's width, in order. */
  widths: number[];
  /** Each screenshot's height, in order. */
  heights: number[];
  gutter: number;
  radius: number;
}

export interface ShelfItem {
  /** The screenshot's size as shown, turned when `turned` is set. */
  size: Size;
  /** Drawn a quarter turn anticlockwise, so it stands upright. */
  turned: boolean;
}

/**
 * How each screenshot stands in a row. Once any of them is upright, the ones
 * on their side are turned upright too, except iPhone Duo sizes, which keep
 * the way they were taken ("Wi").
 */
export function shelfItems(sizes: Size[]): ShelfItem[] {
  const anyUpright = sizes.some(isUpright);
  return sizes.map((size) =>
    !anyUpright || isUpright(size) || isDuoShotSize(size)
      ? { size, turned: false }
      : { size: { width: size.height, height: size.width }, turned: true }
  );
}

/**
 * How round a Watch screenshot's corners are, as a share of its width, by
 * the display type its size belongs to ("N"). App Store Connect has none for
 * the Series 3, which keeps the plain corner.
 */
const WATCH_CORNERS: readonly { size: Size; share: number }[] = [
  { size: { width: 416, height: 496 }, share: 108 / 416 }, // Series 10, "appleWatch_2024"
  { size: { width: 410, height: 502 }, share: 108 / 410 }, // Ultra, "appleWatch_2022"
  { size: { width: 422, height: 514 }, share: 108 / 410 }, // Ultra 3, the same "appleWatch_2022" set
  { size: { width: 396, height: 484 }, share: 55 / 396 }, // Series 7, "appleWatch_2021"
  { size: { width: 368, height: 448 }, share: 34 / 368 }, // Series 4, "appleWatch_2018"
];

/** The corner radius of a screenshot `width` points wide in a row. */
function shelfRadius(platform: MediaPlatform, size: Size | undefined, width: number): number {
  if (platform === 'iphone') return 25;
  const corner = platform === 'watch' && size ? WATCH_CORNERS.find((entry) => entry.size.width === size.width && entry.size.height === size.height) : undefined;
  return corner ? width * corner.share : 5;
}

/**
 * The carousel under the lockup, for screenshots as shelfItems shows them.
 * The screen holds a set number of columns, 1.5 on a phone so the next
 * screenshot always peeks in. Screenshots of mixed shapes share one height
 * instead, set by the narrowest. A Watch row takes the upright iPad columns
 * whatever its shape.
 */
export function mediaShelf(layout: AppStoreLayout, platform: MediaPlatform, sizes: Size[]): MediaShelf {
  const upright = sizes.some(isUpright);
  const table =
    platform === 'watch' ? IPAD_PORTRAIT_COLUMNS : upright ? (platform === 'ipad' ? IPAD_PORTRAIT_COLUMNS : IPHONE_PORTRAIT_COLUMNS) : LANDSCAPE_COLUMNS;
  const { columns, gutter } = table[layout.band];
  const content = layout.width - layout.margin * 2 - productInset(layout);
  const column = (content - gutter * Math.ceil(columns - 1)) / columns;
  const aspects = sizes.map((size) => size.width / size.height);
  const mixed = aspects.some((aspect) => Math.abs(aspect - aspects[0]) >= 0.01);
  if (!mixed) {
    const radius = shelfRadius(platform, sizes[0], column);
    return { widths: aspects.map(() => column), heights: aspects.map((aspect) => column / aspect), gutter, radius };
  }
  const height = Math.min(column / Math.min(...aspects), layout.height);
  const widths = aspects.map((aspect) => height * aspect);
  return { widths, heights: aspects.map(() => height), gutter, radius: shelfRadius(platform, sizes[0], widths[0]) };
}

/** How round the videos under "A Closer Look" are ("_video_1u88h_6" on iOS 26). */
export const CLOSER_LOOK_RADIUS = 22;
/** The space above and below "A Closer Look" ("_wrapper_1u88h_1"). */
export const CLOSER_LOOK_MARGIN = 30;

/**
 * The row under "A Closer Look": each video a column wide, as tall as its
 * shape makes it, in the columns of a row of screenshots on their side.
 */
export function closerLookShelf(layout: AppStoreLayout, sizes: Size[]): MediaShelf {
  const { columns, gutter } = LANDSCAPE_COLUMNS[layout.band];
  const content = layout.width - layout.margin * 2 - productInset(layout);
  const column = (content - gutter * Math.ceil(columns - 1)) / columns;
  return {
    widths: sizes.map(() => column),
    heights: sizes.map((size) => (column * size.height) / size.width),
    gutter,
    radius: CLOSER_LOOK_RADIUS,
  };
}

/**
 * Which device's screenshots a board is, by its shape and size. iPhone Duo
 * sizes are iPhone screenshots, and a Watch screenshot is small and nearly
 * square.
 */
export function mediaPlatformOf(size: Size): MediaPlatform {
  if (isDuoShotSize(size)) return 'iphone';
  if (isWatchScreenshotSize(size.width, size.height)) return 'watch';
  const ratio = Math.min(size.width, size.height) / Math.max(size.width, size.height);
  return ratio >= 0.65 && ratio <= 0.8 ? 'ipad' : 'iphone';
}

/**
 * The screenshots a product page shows first: the device's own, or on an
 * iPad the iPhone ones when there are no iPad ones. The rest wait behind the
 * row of platform names ("un").
 */
export function shelfPlatform(device: AppStoreDevice, has: Pick<Record<MediaPlatform, boolean>, 'ipad'>): 'iphone' | 'ipad' {
  return device === 'ipad' && has.ipad ? 'ipad' : 'iphone';
}

/** The app icon beside the name. */
export function lockupIconSize(layout: AppStoreLayout): number {
  if (!layout.regular) return 118;
  return layout.view.device === 'duo' && layout.width <= 834 ? 136 : 140;
}

export interface ProductChrome {
  /** Where the page starts under the buttons. A header pulls itself up over it. */
  contentInsetTop: number;
  /** How deep the tinted strip behind the buttons is once the page scrolls. */
  scrollBackdrop: number;
}

export function productChrome(layout: AppStoreLayout): ProductChrome {
  if (layout.view.device === 'duo') {
    return { contentInsetTop: layout.pose === 'inner-portrait' ? 72 : 13, scrollBackdrop: 82 };
  }
  return {
    contentInsetTop: layout.chromeTop + 50,
    scrollBackdrop: layout.width >= 727 ? layout.chromeTop / 2 + 6 : layout.chromeTop + 53,
  };
}

export interface SearchChrome {
  contentTop: number;
  contentBottom: number;
}

export function searchChrome(layout: AppStoreLayout): SearchChrome {
  if (layout.view.device === 'duo') return { contentTop: layout.searchChromeTop + 83, contentBottom: 60 };
  return { contentTop: layout.searchChromeTop + 73, contentBottom: layout.width >= 727 ? 0 : 72 };
}

export interface PlaceholderShape {
  count: number;
  /** Width over height. */
  aspect: number;
  /** Top left, top right, bottom right, bottom left. */
  radii: [number, number, number, number];
}

/**
 * The grey boxes standing in for screenshots in the search results under
 * yours: three tall ones on an iPhone, two at 3:4 on an iPad, and two shaped
 * like the outer screen on iPhone Duo ("placeholderShape").
 */
export function searchPlaceholders(device: AppStoreDevice): PlaceholderShape {
  if (device === 'ipad') return { count: 2, aspect: 3 / 4, radii: [12, 12, 12, 12] };
  if (device === 'duo') return { count: 2, aspect: 1398 / 2034, radii: [2, 25, 25, 2] };
  return { count: 3, aspect: 9 / 19.5, radii: [12, 12, 12, 12] };
}

// --- the search page ------------------------------------------------------------

interface SearchGrid {
  columns: number;
  margin: number;
  gutter: number;
  rowGap: number;
  /** One column, centred and no wider than this. */
  centered?: number;
}

const SEARCH_GRID: Record<WidthBand, SearchGrid> = {
  1: { columns: 1, margin: 16, gutter: 0, rowGap: 48 },
  2: { columns: 1, margin: 20, gutter: 0, rowGap: 48 },
  3: { columns: 1, margin: 34, gutter: 0, rowGap: 48 },
  4: { columns: 2, margin: 34, gutter: 40, rowGap: 40 },
  5: { columns: 2, margin: 52, gutter: 40, rowGap: 40 },
  6: { columns: 2, margin: 52, gutter: 40, rowGap: 40 },
};

/** iPhone Duo's outer screen on its side and inner screen upright get one centred column ("H", "G"). */
function centeredGrid(band: WidthBand, centered: number): SearchGrid {
  return { columns: 1, margin: band === 1 ? 16 : band === 2 ? 20 : 34, gutter: 0, rowGap: 48, centered };
}

export function searchGrid(layout: AppStoreLayout): SearchGrid {
  if (layout.pose === 'inner-portrait') return centeredGrid(layout.band, 463);
  if (layout.pose === 'outer-landscape') return centeredGrid(layout.band, 346);
  return SEARCH_GRID[layout.band];
}

/** How much of the page width the side bar keeps clear on the search page. */
export function searchInset(layout: AppStoreLayout): number {
  return layout.sideBar ? layout.sideBar.clearance + 16 : 0;
}

/** A search result is never wider than this. */
const SEARCH_CARD_MAX = 568;

export function searchCardWidth(layout: AppStoreLayout): number {
  const grid = searchGrid(layout);
  const inner = layout.width - grid.margin * 2 - searchInset(layout);
  const column = grid.centered ? Math.min(inner, grid.centered) : (inner - grid.gutter * (grid.columns - 1)) / grid.columns;
  return Math.min(column, SEARCH_CARD_MAX);
}

export function isDuoShotSize(size: Size): boolean {
  return DUO_SHOT_SIZES.some(
    (duo) =>
      (duo.width === size.width && duo.height === size.height) || (duo.width === size.height && duo.height === size.width)
  );
}

/**
 * How many screenshots a search result shows: one on its side, else three
 * on an iPhone and two on an iPad, and no more than two when any of them is
 * an iPhone Duo size ("U").
 */
export function searchSlots(device: AppStoreDevice, sizes: Size[]): number {
  const [first] = sizes;
  if (!first) return 0;
  if (first.width > first.height) return 1;
  const slots = device === 'ipad' ? 2 : 3;
  return sizes.some(isDuoShotSize) ? Math.min(slots, 2) : slots;
}

/** Gap between screenshots in a search result. */
export const SEARCH_GAP = 8;

/**
 * Each picture's size in a search result: the search art, or the first
 * screenshots. A phone fits them across the card. iPad and the open iPhone
 * Duo fit them into a 16:9 box, 14:9 on iPad, centred.
 */
export function searchMediaSizes(
  layout: AppStoreLayout,
  sizes: Size[],
  slots: number,
  options: { art?: boolean } = {}
): Size[] {
  const card = searchCardWidth(layout);
  const shown = sizes.slice(0, Math.max(1, slots));
  const aspects = shown.map((size) => size.width / size.height);
  if (aspects.length === 0) return [];
  const ipad = layout.view.device === 'ipad';
  if (layout.regular) {
    // A screenshot on its side runs the card's width, outside iPad.
    if (!options.art && !ipad && shown[0].width > shown[0].height) {
      return [{ width: card, height: card / aspects[0] }];
    }
    const height = (card * 9) / (ipad ? 14 : 16);
    return aspects.map((aspect) => ({ width: height * aspect, height }));
  }
  const count = aspects.length;
  const row = (count * (card - (slots - 1) * SEARCH_GAP)) / slots + (count - 1) * SEARCH_GAP;
  const height = (row - (count - 1) * SEARCH_GAP) / aspects.reduce((sum, aspect) => sum + aspect, 0);
  return aspects.map((aspect) => ({ width: height * aspect, height }));
}

/** The search art's shape in a result. */
export const SEARCH_ART_ASPECT = 3 / 2;
