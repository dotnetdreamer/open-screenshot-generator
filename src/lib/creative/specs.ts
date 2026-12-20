/**
 * App Store creative art (iOS 27): what each placement is, how big it is,
 * which part of it every device shows, and which part an iPhone shows.
 *
 * This is the ONLY registration site. The add dialog, the canvas overlay, the
 * store preview, the rules check, the export filenames and the MCP presets all
 * read this list, so an In-App Event card would be one more entry here.
 *
 * Sources:
 *   - Sizes, formats and video limits: "Creative assets specifications" in the
 *     App Store Connect help, checked on 31 October 2026.
 *   - `safe`: the "Art Safe Area" rectangle in Apple's own templates. The
 *     Sketch file and all three Photoshop files agree to the pixel. It is the
 *     part that survives on every device and orientation, which makes it far
 *     smaller than what an iPhone shows.
 *   - The iPhone windows (IPHONE_WINDOW_ASPECT, the header buttons): read
 *     off the Device Preview in App Store Connect on 13 December 2026, from
 *     the sizes its page lays out, then checked by uploading a test header and
 *     search art made in this editor to a draft version and measuring what the
 *     preview showed of them. Apple publishes no crop numbers, so these are
 *     what App Store Connect draws.
 *   - The universal image's cut for each placement (UNIVERSAL_BAND): read
 *     from the same preview's script, which asks Apple's image server for the
 *     "UAS.ApGCL01" crop of it, then measured by asking that server for the
 *     crop of three pictures of different sizes in six shapes.
 *     The device renders on Apple's "App Store asset best practices" page show
 *     a far tighter crop, about the width of the safe area, which the preview
 *     does not bear out.
 */

import type { ArtboardState, CreativeAssetKind, DeviceFrameElementProps, Size } from '@/types/artboard';
import { boardFileToken } from '@/lib/fileNames';
import { ICON_SIZE, isIconBoard } from '@/lib/appIcon/specs';

export interface PixelRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Where the art is shown. A universal asset fills both. */
export type CreativePlacement = 'header' | 'search';

export interface CreativeAssetSpec {
  kind: CreativeAssetKind;
  /** Apple's name for it, as App Store Connect shows it. */
  label: string;
  /** What a new artboard of this kind is called on the canvas. */
  boardName: string;
  /** Size and shape, written the way the add dialog shows it. */
  sizeLabel: string;
  width: number;
  height: number;
  /** Apple's art safe area at width x height: the part every device shows. */
  safe: PixelRect;
  placements: CreativePlacement[];
  /** Image formats App Store Connect takes for this kind. */
  imageFormats: ('PNG' | 'JPEG')[];
  /** Video limits, or null when this kind takes no video. */
  video: { width: number; height: number; minSeconds: number; maxSeconds: number; fps: number[] } | null;
  /** Start of the exported file's name. */
  fileTag: string;
  /** Size preset id, so the MCP create_artboard tool can make one. */
  presetId: string;
}

export const CREATIVE_ASSETS: readonly CreativeAssetSpec[] = [
  {
    kind: 'header',
    label: 'Product page header',
    boardName: 'Product page header',
    sizeLabel: '3840 x 1646, 21:9',
    width: 3840,
    height: 1646,
    safe: { x: 1097, y: 493, width: 1646, height: 661 },
    placements: ['header'],
    // App Store Connect's header picker takes PNG images, and video.
    imageFormats: ['PNG'],
    video: { width: 3840, height: 1646, minSeconds: 5, maxSeconds: 30, fps: [30, 60] },
    fileTag: 'AppStore_Header',
    presetId: 'appstore-header',
  },
  {
    kind: 'search',
    label: 'Search results',
    boardName: 'Search result',
    sizeLabel: '3840 x 2560, 3:2',
    width: 3840,
    height: 2560,
    safe: { x: 836, y: 765, width: 2168, height: 1030 },
    placements: ['search'],
    imageFormats: ['PNG', 'JPEG'],
    video: { width: 3840, height: 2560, minSeconds: 5, maxSeconds: 30, fps: [30, 60] },
    fileTag: 'AppStore_SearchResult',
    presetId: 'appstore-search',
  },
  {
    kind: 'universal',
    label: 'Universal',
    boardName: 'Universal header and search',
    sizeLabel: '5244 x 2950, 16:9',
    width: 5244,
    height: 2950,
    // Apple's universal safe area sits above the middle of the canvas.
    safe: { x: 1921, y: 660, width: 1402, height: 962 },
    placements: ['header', 'search'],
    // The 16:9 size is PNG only, and there is no universal video size.
    imageFormats: ['PNG'],
    video: null,
    fileTag: 'AppStore_Universal',
    presetId: 'appstore-universal',
  },
];

const BY_KIND = new Map<CreativeAssetKind, CreativeAssetSpec>(
  CREATIVE_ASSETS.map((spec) => [spec.kind, spec])
);

export function creativeSpec(kind: CreativeAssetKind): CreativeAssetSpec {
  const spec = BY_KIND.get(kind);
  if (!spec) throw new Error(`Unknown creative asset: ${kind}`);
  return spec;
}

export function creativeSpecForPreset(presetId: string | undefined): CreativeAssetSpec | undefined {
  return presetId ? CREATIVE_ASSETS.find((spec) => spec.presetId === presetId) : undefined;
}

/** The kinds a tag can hold, for reading a value that came from outside. */
export function isCreativeAssetKind(value: unknown): value is CreativeAssetKind {
  return typeof value === 'string' && BY_KIND.has(value as CreativeAssetKind);
}

export function isCreativeBoard(board: Pick<ArtboardState, 'creativeAsset'>): boolean {
  return isCreativeAssetKind(board.creativeAsset);
}

/**
 * Whether an artboard is a screenshot: neither header or search art nor the
 * app icon (src/lib/appIcon/). Anything that treats every artboard as a
 * screenshot (the canvas size, the device sets, the spans, the numbering, the
 * upload) asks this, so a new kind of artboard is one more test here.
 */
export function isScreenshotBoard(board: Pick<ArtboardState, 'creativeAsset' | 'appIcon'>): boolean {
  return !isCreativeBoard(board) && !isIconBoard(board);
}

/** The artboards that are screenshots, in canvas order. */
export function screenshotBoards<T extends Pick<ArtboardState, 'creativeAsset' | 'appIcon'>>(boards: T[]): T[] {
  return boards.every(isScreenshotBoard) ? boards : boards.filter(isScreenshotBoard);
}

export function creativeBoards<T extends Pick<ArtboardState, 'creativeAsset'>>(boards: T[]): T[] {
  return boards.filter(isCreativeBoard);
}

/**
 * Screen art that ships with the feature graphic templates. A design puts it in
 * a phone when the project has no screen of its own, and it is not the app.
 */
export const EXAMPLE_SCREENS = {
  light: '/data/projects/fg-screens/fg-cards-light.png',
  dark: '/data/projects/fg-screens/fg-cards-dark.png',
} as const;

/** The folder of those and of the other stock screens the templates share. None of them is anyone's app. */
const STOCK_SCREENS = '/data/projects/fg-screens/';

type Screen = Pick<DeviceFrameElementProps, 'screenshotSrc' | 'naturalScreenshotWidth' | 'naturalScreenshotHeight'>;

/**
 * What a phone shows: no picture, a stock screen, or one that can be the app.
 * A picture a few pixels across is none. A template keeps one of those as a
 * solid colour, with the screen drawn in layers over it.
 */
export function screenOf(device: Screen): 'none' | 'stock' | 'own' {
  const src = device.screenshotSrc?.trim();
  const tiny = (side: number | undefined) => side !== undefined && side < 16;
  if (!src || tiny(device.naturalScreenshotWidth) || tiny(device.naturalScreenshotHeight)) return 'none';
  return src.includes(STOCK_SCREENS) ? 'stock' : 'own';
}

/** True for a phone that shows no screenshot of the app: no picture, or a stock screen. */
export function showsNoScreenshot(device: Screen): boolean {
  return screenOf(device) !== 'own';
}

/**
 * The artboard App Store Connect would show in a placement: the first one made
 * for it, otherwise the first universal one.
 */
export function boardForPlacement<T extends Pick<ArtboardState, 'creativeAsset'>>(
  boards: T[],
  placement: CreativePlacement
): T | undefined {
  return (
    boards.find((board) => board.creativeAsset === placement) ??
    boards.find((board) => board.creativeAsset === 'universal')
  );
}

/**
 * Search results art may be any 3:2 size from 1920 x 1280 to 3840 x 2560. The
 * header and the universal size are exact.
 */
export function acceptsSize(kind: CreativeAssetKind, size: Size): boolean {
  const spec = creativeSpec(kind);
  if (kind !== 'search') return size.width === spec.width && size.height === spec.height;
  return (
    size.width >= 1920 &&
    size.width <= 3840 &&
    size.width * 2 === size.height * 3
  );
}

/**
 * What creative art an image of this size could be, judged by size alone,
 * which is all an exported file has to go on. The CLI's `osg verify` uses it
 * so a header PNG is not failed as a screenshot of an unknown size.
 */
export function creativeSpecForSize(width: number, height: number): CreativeAssetSpec | undefined {
  return CREATIVE_ASSETS.find((spec) => acceptsSize(spec.kind, { width, height }));
}

/** A rect drawn for the spec's own size, moved onto a board of another size. */
function scaleRect(rect: PixelRect, spec: CreativeAssetSpec, size: Size): PixelRect {
  const sx = size.width / spec.width;
  const sy = size.height / spec.height;
  if (sx === 1 && sy === 1) return rect;
  return { x: rect.x * sx, y: rect.y * sy, width: rect.width * sx, height: rect.height * sy };
}

/** Apple's art safe area on this artboard, or null for a screenshot. */
export function safeAreaFor(board: Pick<ArtboardState, 'creativeAsset' | 'size'>): PixelRect | null {
  if (!isCreativeAssetKind(board.creativeAsset)) return null;
  const spec = creativeSpec(board.creativeAsset);
  return scaleRect(spec.safe, spec, board.size);
}

/** The biggest rect of a shape, width over height, that fits in `region`, centred in it. */
function centredIn(region: PixelRect, aspect: number): PixelRect {
  if (region.width > region.height * aspect) {
    const width = region.height * aspect;
    return { x: region.x + (region.width - width) / 2, y: region.y, width, height: region.height };
  }
  const height = region.width / aspect;
  return { x: region.x, y: region.y + (region.height - height) / 2, width: region.width, height };
}

/**
 * The part of a universal image App Store Connect keeps, at Apple's size: a
 * band from 416 pixels below the top to 1085 pixels above the bottom, the
 * full width. That is the safe area with 244 pixels to spare above and below
 * it. Each placement then gets the biggest cut of its shape from the middle
 * of the band (UNIVERSAL_ASPECT).
 */
export const UNIVERSAL_BAND = { top: 416, bottom: 1085, imageHeight: 2950 };

/** The shape of the picture each placement gets from a universal image: a 2950:900 strip for the header, 3:2 for search. */
export const UNIVERSAL_ASPECT: Record<CreativePlacement, number> = { header: 2950 / 900, search: 3 / 2 };

/**
 * The part of an artboard that App Store Connect turns into a placement's
 * picture: all of header or search art, and a cut of a universal image. Every
 * device fills its box with that picture. A universal board of another size
 * has the band scaled with it.
 */
export function placementCropFor(board: Pick<ArtboardState, 'creativeAsset' | 'size'>, placement: CreativePlacement): PixelRect {
  const whole = { x: 0, y: 0, width: board.size.width, height: board.size.height };
  if (board.creativeAsset !== 'universal') return whole;
  const scale = board.size.height / UNIVERSAL_BAND.imageHeight;
  const band = {
    x: 0,
    y: UNIVERSAL_BAND.top * scale,
    width: board.size.width,
    height: board.size.height - (UNIVERSAL_BAND.top + UNIVERSAL_BAND.bottom) * scale,
  };
  return centredIn(band, UNIVERSAL_ASPECT[placement]);
}

/**
 * The window an iPhone shows each placement through, as width over height.
 * The placement's picture fills the window and is centred in it: a picture
 * wider than the window loses its two sides evenly, and one taller than it
 * loses its top and bottom evenly.
 *
 * The header window is 393 by 200 points, so an iPhone shows a header's full
 * height and about 84% of its width. Search art is shown whole, at 3:2. Above
 * the header, behind the status bar and the buttons, App Store Connect draws a
 * 60 point mirror image of the art's top edge.
 */
export const IPHONE_WINDOW_ASPECT: Record<CreativePlacement, number> = { header: 393 / 200, search: 3 / 2 };

/** The part of an artboard that an iPhone shows in one placement. */
function iphoneWindow(board: Pick<ArtboardState, 'creativeAsset' | 'size'>, placement: CreativePlacement): PixelRect {
  return centredIn(placementCropFor(board, placement), IPHONE_WINDOW_ASPECT[placement]);
}

/** What an iPhone shows of this artboard in one placement, or null if it does not fill it. */
export function iphoneCropFor(
  board: Pick<ArtboardState, 'creativeAsset' | 'size'>,
  placement: CreativePlacement
): PixelRect | null {
  if (!isCreativeAssetKind(board.creativeAsset)) return null;
  if (!creativeSpec(board.creativeAsset).placements.includes(placement)) return null;
  return iphoneWindow(board, placement);
}

/**
 * What an iPhone shows of this artboard wherever the art is used: the one
 * window for header or search art, and for a universal image the part both
 * windows keep. Null for a screenshot.
 */
export function iphoneAreaFor(board: Pick<ArtboardState, 'creativeAsset' | 'size'>): PixelRect | null {
  if (!isCreativeAssetKind(board.creativeAsset)) return null;
  let area: PixelRect | null = null;
  for (const placement of creativeSpec(board.creativeAsset).placements) {
    const crop = iphoneWindow(board, placement);
    if (!area) {
      area = crop;
      continue;
    }
    const x = Math.max(area.x, crop.x);
    const y = Math.max(area.y, crop.y);
    area = {
      x,
      y,
      width: Math.min(area.x + area.width, crop.x + crop.width) - x,
      height: Math.min(area.y + area.height, crop.y + crop.height) - y,
    };
  }
  return area;
}

function rounded(rect: PixelRect): PixelRect {
  return {
    x: Math.round(rect.x),
    y: Math.round(rect.y),
    width: Math.round(rect.width),
    height: Math.round(rect.height),
  };
}

/**
 * What the MCP tools say about a creative artboard on top of its size: its
 * kind, its safe area and what an iPhone shows of it, because an agent cannot
 * see the canvas guides. Empty for a screenshot, so a screenshot's summary is
 * unchanged.
 */
export function creativeSummary(
  board: Pick<ArtboardState, 'creativeAsset' | 'size'>
): { creativeAsset?: CreativeAssetKind; safeArea?: PixelRect; iphoneArea?: PixelRect } {
  const safe = safeAreaFor(board);
  const iphone = iphoneAreaFor(board);
  if (!safe || !iphone || !isCreativeAssetKind(board.creativeAsset)) return {};
  return { creativeAsset: board.creativeAsset, safeArea: rounded(safe), iphoneArea: rounded(iphone) };
}

/**
 * How wide each placement is on the 393 point iPhone that App Store Connect
 * previews: the header runs edge to edge, the search card sits inside the
 * 20 point page margins.
 */
export const IPHONE_PLACEMENT_POINTS: Record<CreativePlacement, number> = { header: 393, search: 353 };

/**
 * The back and share buttons iOS 27 floats over the top corners of the header
 * art, in points from the art's top left on that phone, as App Store Connect's
 * preview draws them. Both sit well clear of the art safe area.
 */
export const IPHONE_HEADER_BUTTONS_POINTS: readonly PixelRect[] = [
  { x: 16, y: 1, width: 48, height: 48 },
  { x: 329, y: 1, width: 48, height: 48 },
];

/** The header buttons over this artboard, in artboard pixels. Empty when it is never a header. */
export function iphoneHeaderButtonsFor(board: Pick<ArtboardState, 'creativeAsset' | 'size'>): PixelRect[] {
  const crop = iphoneCropFor(board, 'header');
  if (!crop) return [];
  const scale = crop.width / IPHONE_PLACEMENT_POINTS.header;
  return IPHONE_HEADER_BUTTONS_POINTS.map((button) => ({
    x: crop.x + button.x * scale,
    y: crop.y + button.y * scale,
    width: button.width * scale,
    height: button.height * scale,
  }));
}

/** Type smaller than this on an iPhone is hard to read at a glance. */
export const MIN_READABLE_POINTS = 11;

/**
 * iPhone points per artboard pixel, in whichever placement shows this board
 * smallest. Null for a screenshot.
 */
export function iphonePointsPerPixel(board: Pick<ArtboardState, 'creativeAsset' | 'size'>): number | null {
  if (!isCreativeAssetKind(board.creativeAsset)) return null;
  let smallest = Infinity;
  for (const placement of creativeSpec(board.creativeAsset).placements) {
    const crop = iphoneCropFor(board, placement);
    if (crop && crop.width > 0) smallest = Math.min(smallest, IPHONE_PLACEMENT_POINTS[placement] / crop.width);
  }
  return Number.isFinite(smallest) ? smallest : null;
}

/** The smallest glyph, in artboard pixels, that still reads on an iPhone. */
export function minReadableGlyph(board: Pick<ArtboardState, 'creativeAsset' | 'size'>): number {
  const scale = iphonePointsPerPixel(board);
  return scale ? MIN_READABLE_POINTS / scale : 0;
}

/**
 * The file name an exported artboard gets, without the extension. The board's
 * own name is added only when it is not the default one. Two boards can still
 * come out the same, so an export names them through creativeFileStems.
 */
export function creativeFileStem(board: Pick<ArtboardState, 'creativeAsset' | 'appIcon' | 'size' | 'name'>): string | null {
  // The icon is one design at Apple's size, exported as the App Store icon.
  if (isIconBoard(board)) return `AppIcon_${ICON_SIZE}x${ICON_SIZE}`;
  if (!isCreativeAssetKind(board.creativeAsset)) return null;
  const spec = creativeSpec(board.creativeAsset);
  const name = board.name.trim();
  // Letters and digits only, cut to the length any artboard name gets in a
  // file name: a browser cancels a download whose name is too long.
  const named =
    name && name !== spec.boardName ? `_${boardFileToken(name.replace(/[^\p{L}\p{N}]+/gu, '_').replace(/^_+|_+$/g, ''))}` : '';
  return `${spec.fileTag}${named}_${Math.round(board.size.width)}x${Math.round(board.size.height)}`;
}

/**
 * A file name for every header and search artboard, by id, none of them the
 * same. Adding the art twice to compare two designs gives two boards with one
 * name, and a desktop export writes them into one folder, where the second
 * file would replace the first. The later board in canvas order gets _2, _3.
 *
 * Compared without case, because the Mac and Windows file systems ignore it
 * too. Pass the whole canvas, not just what is being exported, so a board
 * keeps its name when it is exported on its own.
 */
export function creativeFileStems(
  boards: readonly Pick<ArtboardState, 'id' | 'creativeAsset' | 'appIcon' | 'size' | 'name'>[]
): Record<string, string> {
  const stems: Record<string, string> = {};
  const taken = new Set<string>();
  for (const board of boards) {
    const stem = creativeFileStem(board);
    if (!stem) continue;
    let unique = stem;
    for (let n = 2; taken.has(unique.toLowerCase()); n++) unique = `${stem}_${n}`;
    taken.add(unique.toLowerCase());
    stems[board.id] = unique;
  }
  return stems;
}
