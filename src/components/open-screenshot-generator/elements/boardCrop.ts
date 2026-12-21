// Drawing only the part of a 3D device's box that its artboard shows, for both
// 3D renderers (DeviceStudioRenderer and Device3DRenderer).
//
// An artboard clips what it holds, but a WebGL canvas costs its whole buffer
// whether it shows or not. src/lib/device3dCrop.ts has the geometry and the
// numbers behind it; this reads the element's place off the page and watches
// it, so a drag never shows a part that wasn't drawn.

import { filterReach, holds, partOnBoard, reachOnBoard, type CropRect, type PlacedBox } from '@/lib/device3dCrop';

/** The fewest pixels a read-only board's device gets for each of its own, however small the board is shown. */
export const PREVIEW_LEAST_RATIO = 0.25;
/** The most pixels a read-only board's device is drawn with. */
const PREVIEW_PIXELS = 4_000_000;
/** Drawn past the board's edge at rest, as a share of the board's longer side: room for a pixel's rounding. */
const EDGE_ROOM = 0.02;
/** Drawn past it while the element moves, so a drag draws again now and then rather than at every step. */
const MOVE_ROOM = 0.25;
/** How long a moved element waits before it is drawn again at just the part shown. */
const SETTLE_MS = 400;

/** An unset or `none` computed transform property. */
function unset(value: string | undefined): boolean {
  return !value || value === 'none';
}

/** The turn and shift of a computed `transform`, or null for a scale, a skew or a 3D one. */
export function turnOf(transform: string): { rotation: number; dx: number; dy: number } | null {
  if (unset(transform)) return { rotation: 0, dx: 0, dy: 0 };
  const m = /^matrix\(([^)]*)\)$/.exec(transform.trim());
  if (!m) return null;
  const [a, b, c, d, e, f] = m[1].split(',').map(Number);
  if (![a, b, c, d, e, f].every(Number.isFinite)) return null;
  if (Math.abs(a - d) > 1e-4 || Math.abs(b + c) > 1e-4 || Math.abs(a * a + b * b - 1) > 1e-3) return null;
  return { rotation: (Math.atan2(b, a) * 180) / Math.PI, dx: e, dy: f };
}

/** The shift of a computed `translate` (a group drag moves its followers by it), or null for a depth or a share. */
export function shiftOf(translate: string | undefined): { dx: number; dy: number } | null {
  if (unset(translate)) return { dx: 0, dy: 0 };
  const parts = translate!.trim().split(/\s+/);
  if (parts.length > 2 || !parts.every((part) => /^-?[\d.]+(e-?\d+)?px$/.test(part))) return null;
  return { dx: parseFloat(parts[0]), dy: parts[1] ? parseFloat(parts[1]) : 0 };
}

/**
 * The artboard that clips `mount` and the element's own box on it: the first
 * ancestor laid out against the board. The canvas (Artboard.tsx) and
 * StaticArtboard both set each element's box straight on its board.
 */
function boxOf(mount: HTMLElement): { box: HTMLElement; board: HTMLElement } | null {
  const board = mount.closest<HTMLElement>('[data-artboard-dom-id], [data-artboard-surface]');
  if (!board) return null;
  let node = mount;
  while (node.offsetParent !== board) {
    const parent = node.parentElement;
    if (!parent || parent === board) return null;
    node = parent;
  }
  return { box: node, board };
}

interface Placement {
  box: PlacedBox;
  boardWidth: number;
  boardHeight: number;
  /**
   * How far past the board's edge, in board pixels, the device's shadow and
   * blur carry its pixels back onto the board. Infinity for a filter nobody
   * can measure.
   */
  reach: number;
}

/**
 * Where the element holding `mount` sits on the artboard that clips it, in
 * board pixels. Null when the page holds it in a way this doesn't follow:
 * anything between the box and the device that moves, turns or scales it, a
 * box turned about another point, or scaled, skewed or turned in 3D. Then the
 * whole box is drawn, as before.
 */
function readPlacement(mount: HTMLElement): Placement | null {
  const found = boxOf(mount);
  if (!found) return null;
  const { box, board } = found;
  const filters: string[] = [];
  for (let node: HTMLElement = mount; node !== box; node = node.parentElement!) {
    const style = getComputedStyle(node);
    if (!unset(style.transform) || !unset(style.translate) || !unset(style.rotate) || !unset(style.scale)) return null;
    if (!unset(style.filter)) filters.push(style.filter);
  }
  const style = getComputedStyle(box);
  if (!unset(style.filter)) filters.push(style.filter);
  if (!unset(style.rotate) || !unset(style.scale)) return null;
  const turn = turnOf(style.transform);
  const shift = shiftOf(style.translate);
  if (!turn || !shift) return null;
  const width = box.clientWidth;
  const height = box.clientHeight;
  // The device fills its box...
  if (Math.abs(mount.clientWidth - width) > 1 || Math.abs(mount.clientHeight - height) > 1) return null;
  // ...and the box turns about its middle, as both set it.
  const [ox, oy] = style.transformOrigin.split(' ').map(parseFloat);
  if (turn.rotation !== 0 && !(Math.abs(ox - width / 2) <= 0.5 && Math.abs(oy - height / 2) <= 0.5)) return null;
  return {
    box: {
      x: box.offsetLeft + shift.dx + turn.dx,
      y: box.offsetTop + shift.dy + turn.dy,
      width,
      height,
      rotation: turn.rotation,
    },
    boardWidth: board.clientWidth,
    boardHeight: board.clientHeight,
    // The filters work in the box's own frame, which the box's turn tilts.
    reach: reachOnBoard(filterReach(filters), turn.rotation),
  };
}

/**
 * How many screen pixels each of the box's own covers. Read off the board when
 * the element sits on it without a scale of its own: a turned box's rectangle
 * on screen is wider than the box, so measuring the box itself put 9% more
 * pixels in each direction into Verda Eco's phones, turned 13 degrees.
 */
export function screenScale(mount: HTMLElement): number {
  const found = boxOf(mount);
  if (found && found.board.offsetWidth > 0 && readPlacement(mount)) {
    return found.board.getBoundingClientRect().width / found.board.offsetWidth;
  }
  const rect = mount.getBoundingClientRect();
  return mount.clientWidth > 0 ? rect.width / mount.clientWidth : 1;
}

/** Whether `mount` is on a read-only board (StaticArtboard: Every device, Preview, the store listing). */
export function onReadOnlyBoard(mount: HTMLElement): boolean {
  return !!mount.closest('[data-artboard-surface]');
}

/**
 * The ratio for a device on a read-only board, given the one it would get on
 * the canvas and the area it draws in its own pixels. Nothing captures a
 * read-only board (every capture takes a board of the canvas,
 * [data-artboard-dom-id]), so it goes down to a quarter, within a budget.
 */
export function readOnlyRatio(ratio: number, area: number): number {
  return Math.max(PREVIEW_LEAST_RATIO, Math.min(ratio, Math.sqrt(PREVIEW_PIXELS / Math.max(1, area))));
}

export interface BoardCrop {
  /** The part of a cw x ch box to draw now, in its own pixels, or null for all of it. Kept as the part drawn. */
  next(cw: number, ch: number): CropRect | null;
  /** The part drawn last, or null for all of it. */
  readonly drawn: CropRect | null;
  /** Stops watching. */
  dispose(): void;
}

interface BoardCropOptions {
  /** Whether to draw only what shows: the element's clipToBoard. */
  enabled: () => boolean;
  /** False while the renderer draws something else (a gesture of its own, an export); moves wait until it is back. */
  idle: () => boolean;
  /** Draws the device again, calling next(). */
  redraw: () => void;
}

/**
 * The part of the box at `mount` to draw, and a watch on the element. A drag
 * moves the element's box through its style (left and top, or a group drag's
 * translate), and a new shadow or blur restyles the wrapper inside the box
 * that the editor puts them on (DraggableElement). Neither tells the renderer,
 * so every node from the device up to its box is watched, and the board: a
 * change that shows a part the canvas didn't draw draws again at once, with
 * room to keep moving, and once the element has settled it is drawn again at
 * just the part shown.
 */
export function watchBoardCrop(mount: HTMLElement, options: BoardCropOptions): BoardCrop {
  let drawn: CropRect | null = null;
  let moving = false;
  let disposed = false;
  let watchFrame = 0;
  let settleTimer = 0;

  /**
   * What of the box to draw: the part its artboard shows, plus what its shadow
   * and blur carry onto the board from past the edge, snapped out to whole
   * pixels. Null for all of it: clipping is off, the page holds the element in
   * a way readPlacement doesn't follow, a filter can't be measured, or most of
   * the box shows anyway.
   */
  const shownPart = (cw: number, ch: number): CropRect | null => {
    if (!options.enabled()) return null;
    const placed = readPlacement(mount);
    if (!placed) return null;
    const room = placed.reach + (moving ? MOVE_ROOM : EDGE_ROOM) * Math.max(placed.boardWidth, placed.boardHeight);
    const part = partOnBoard({ ...placed.box, width: cw, height: ch }, placed.boardWidth, placed.boardHeight, room);
    // Neither the device nor its shadow shows: a corner pixel keeps the canvas
    // small until it's back.
    if (!part) return { left: 0, top: 0, width: 1, height: 1 };
    const left = Math.floor(part.left);
    const top = Math.floor(part.top);
    const width = Math.min(cw, Math.ceil(part.left + part.width)) - left;
    const height = Math.min(ch, Math.ceil(part.top + part.height)) - top;
    // Drawing all of a box that mostly shows saves a redraw as it moves.
    return width * height >= 0.9 * cw * ch ? null : { left, top, width, height };
  };

  const same = (a: CropRect | null, b: CropRect | null) =>
    a === b || (!!a && !!b && a.left === b.left && a.top === b.top && a.width === b.width && a.height === b.height);

  const check = () => {
    watchFrame = 0;
    if (disposed || !options.idle() || !options.enabled()) return;
    const cw = mount.clientWidth;
    const ch = mount.clientHeight;
    if (cw < 2 || ch < 2) return;
    if (drawn) {
      const placed = readPlacement(mount);
      // What shows now, with the pixels its shadow and blur carry onto the board.
      const shown = placed && partOnBoard({ ...placed.box, width: cw, height: ch }, placed.boardWidth, placed.boardHeight, placed.reach);
      // Moved where this can't follow, or a part now shows that wasn't drawn.
      if (!placed || (shown && !holds(drawn, shown))) {
        moving = true;
        options.redraw();
      }
    }
    window.clearTimeout(settleTimer);
    settleTimer = window.setTimeout(() => {
      moving = false;
      if (!disposed && options.idle() && !same(shownPart(mount.clientWidth, mount.clientHeight), drawn)) options.redraw();
    }, SETTLE_MS);
  };

  const observer = new MutationObserver(() => {
    if (!watchFrame) watchFrame = window.requestAnimationFrame(check);
  });
  const watched = boxOf(mount);
  if (watched) {
    // The nodes readPlacement reads. Watching the box alone missed a shadow
    // or blur changed on an element already cropped: the wrapper that holds
    // them is restyled, the box isn't, and the part the new shadow carries
    // onto the board stayed undrawn until something else drew the device. A
    // class can change a node's filter or transform as much as its style can.
    for (let node: HTMLElement = mount; ; node = node.parentElement!) {
      observer.observe(node, { attributes: true, attributeFilter: ['style', 'class'] });
      if (node === watched.box) break;
    }
    observer.observe(watched.board, { attributes: true, attributeFilter: ['style'] });
  }

  return {
    next(cw, ch) {
      drawn = shownPart(cw, ch);
      return drawn;
    },
    get drawn() {
      return drawn;
    },
    dispose() {
      disposed = true;
      observer.disconnect();
      if (watchFrame) window.cancelAnimationFrame(watchFrame);
      window.clearTimeout(settleTimer);
    },
  };
}
