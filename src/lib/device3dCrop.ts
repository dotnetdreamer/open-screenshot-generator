// Which part of a 3D device's box can show on its artboard, so the device's
// WebGL canvas draws that part alone (both 3D renderers, through boardCrop.ts).
//
// An artboard clips what it holds, and a renderer used to draw its device's
// whole box. A big phone that runs off its board, or on across the boards
// beside it (one renderer per board), was drawn whole every time: Roamo eSIM's
// phone is 7.8 million pixels at the artboard's own size, three renderers drew
// it, and a fifth of that showed. In the Mac app that took the page past
// 4.5 GB, and making an iPad project from the template ended it (21 Dec 2026).
//
// "Can show" counts the device's shadow and blur: they carry pixels from past
// the board's edge onto it, so the part drawn reaches that far beyond the edge.
//
// Pure geometry in board pixels, so the unit tests can check it without a
// browser. The renderer reads the numbers off the page.

/** A rectangle in a box's own pixels: 0,0 is the box's top left corner. */
export interface CropRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** An element's box on its board, in board pixels, turned `rotation` degrees clockwise about its middle. */
export interface PlacedBox {
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
}

interface Point {
  x: number;
  y: number;
}

/** Keeps the part of a convex polygon on the side of a line where `inside` holds (Sutherland-Hodgman, one edge). */
function clipPolygon(points: Point[], inside: (p: Point) => boolean, cross: (a: Point, b: Point) => Point): Point[] {
  const out: Point[] = [];
  points.forEach((current, i) => {
    const previous = points[(i + points.length - 1) % points.length];
    const inNow = inside(current);
    const inBefore = inside(previous);
    if (inNow) {
      if (!inBefore) out.push(cross(previous, current));
      out.push(current);
    } else if (inBefore) {
      out.push(cross(previous, current));
    }
  });
  return out;
}

/** Where the segment a-b meets the vertical line x = at. */
function atX(a: Point, b: Point, at: number): Point {
  const t = (at - a.x) / (b.x - a.x);
  return { x: at, y: a.y + t * (b.y - a.y) };
}

/** Where the segment a-b meets the horizontal line y = at. */
function atY(a: Point, b: Point, at: number): Point {
  const t = (at - a.y) / (b.y - a.y);
  return { x: a.x + t * (b.x - a.x), y: at };
}

/**
 * The part of `box` to draw for a `boardWidth` by `boardHeight` board, as the
 * smallest rectangle in the box's own (unturned) pixels that holds it.
 *
 * The board is grown by `margin` board pixels on every side before the box is
 * clipped to it. A shadow or a blur carries pixels from past the board's edge
 * onto it (filterReach), so a box wholly off the board can still show there,
 * and a turned box needs more of its length than a margin added after the clip
 * would give. Null when none of the box comes within `margin` of the board.
 * All of the box when the margin has no end: an effect nobody can measure.
 */
export function partOnBoard(box: PlacedBox, boardWidth: number, boardHeight: number, margin = 0): CropRect | null {
  const { width: w, height: h } = box;
  if (!(w > 0 && h > 0 && boardWidth > 0 && boardHeight > 0)) return null;
  if (!Number.isFinite(margin)) return { left: 0, top: 0, width: w, height: h };
  const m = Math.max(0, margin);
  // The grown board's corners in the box's own frame: undo the shift to its
  // middle and the turn about it.
  const turn = (-box.rotation * Math.PI) / 180;
  const cos = Math.cos(turn);
  const sin = Math.sin(turn);
  const cx = box.x + w / 2;
  const cy = box.y + h / 2;
  const local = (x: number, y: number): Point => {
    const dx = x - cx;
    const dy = y - cy;
    return { x: w / 2 + dx * cos - dy * sin, y: h / 2 + dx * sin + dy * cos };
  };
  let board: Point[] = [local(-m, -m), local(boardWidth + m, -m), local(boardWidth + m, boardHeight + m), local(-m, boardHeight + m)];
  // What of the grown board falls inside the box.
  board = clipPolygon(board, (p) => p.x >= 0, (a, b) => atX(a, b, 0));
  board = clipPolygon(board, (p) => p.x <= w, (a, b) => atX(a, b, w));
  board = clipPolygon(board, (p) => p.y >= 0, (a, b) => atY(a, b, 0));
  board = clipPolygon(board, (p) => p.y <= h, (a, b) => atY(a, b, h));
  if (board.length < 3) return null;
  const xs = board.map((p) => p.x);
  const ys = board.map((p) => p.y);
  const left = Math.max(0, Math.min(...xs));
  const top = Math.max(0, Math.min(...ys));
  const right = Math.min(w, Math.max(...xs));
  const bottom = Math.min(h, Math.max(...ys));
  if (right - left < 1e-6 || bottom - top < 1e-6) return null;
  return { left, top, width: right - left, height: bottom - top };
}

/** Whether `outer` holds all of `inner`, to within a hundredth of a pixel. */
export function holds(outer: CropRect, inner: CropRect): boolean {
  const e = 0.01;
  return (
    inner.left >= outer.left - e &&
    inner.top >= outer.top - e &&
    inner.left + inner.width <= outer.left + outer.width + e &&
    inner.top + inner.height <= outer.top + outer.height + e
  );
}

/**
 * How far a CSS Gaussian reaches past what it blurs, in multiples of the
 * length CSS gives it: a blur() length is one standard deviation, a
 * drop-shadow()'s blur is two, and a tail shows to about three deviations.
 * The span copies allow the same (GAUSSIAN_REACH in spanArtboards.ts), and a
 * unit test holds the two together.
 */
const GAUSSIAN_REACH = 3;

/** Filter functions that change each pixel where it is, so carry nothing past an edge. */
const IN_PLACE = new Set(['brightness', 'contrast', 'grayscale', 'hue-rotate', 'invert', 'opacity', 'saturate', 'sepia']);

/** The functions of one computed `filter` value, with what each holds, or null for one that doesn't read as a list of them. */
function filterFunctions(filter: string): { name: string; args: string }[] | null {
  const found: { name: string; args: string }[] = [];
  let at = 0;
  while (at < filter.length) {
    const open = filter.indexOf('(', at);
    if (open < 0) return filter.slice(at).trim() === '' ? found : null;
    const name = filter.slice(at, open).trim().toLowerCase();
    // Its closing bracket: a colour such as rgba(...) sits inside a shadow.
    let depth = 0;
    let close = open;
    for (; close < filter.length; close++) {
      if (filter[close] === '(') depth++;
      else if (filter[close] === ')' && --depth === 0) break;
    }
    if (!/^[a-z-]+$/.test(name) || depth !== 0) return null;
    found.push({ name, args: filter.slice(open + 1, close) });
    at = close + 1;
  }
  return found;
}

/**
 * How far the CSS `filter` values on a device and on the boxes round it carry
 * its pixels, in the box's own pixels along either side. A drop-shadow()
 * carries a copy by its offset and spreads it by its blur; a blur() spreads
 * the picture. Filters act one after another, each on what the last one made,
 * so their reaches add up. Infinity for a filter this can't measure, such as
 * an SVG filter by url(): the whole device is drawn then.
 */
export function filterReach(filters: readonly string[]): number {
  let reach = 0;
  for (const filter of filters) {
    if (filter.trim() === 'none') continue;
    const functions = filterFunctions(filter);
    if (!functions) return Infinity;
    for (const { name, args } of functions) {
      if (IN_PLACE.has(name)) continue;
      // Computed lengths are in px. A colour holds no px number, so it can
      // come first or last.
      const lengths = Array.from(args.matchAll(/(-?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)px/gi), (m) => Math.abs(Number(m[1])));
      if (name === 'blur') {
        reach += GAUSSIAN_REACH * (lengths[0] ?? 0);
      } else if (name === 'drop-shadow') {
        const [x = 0, y = 0, blur = 0] = lengths;
        reach += Math.max(x, y) + GAUSSIAN_REACH * blur;
      } else {
        return Infinity;
      }
    }
  }
  return reach;
}

/**
 * How far past the board's edge, in board pixels, a reach in a box's own
 * pixels goes once the box is turned `rotation` degrees. Filters work in the
 * box's frame, so a shadow cast straight down by a turned phone falls at a
 * slant, and the square it can land in is wider on the board.
 */
export function reachOnBoard(reach: number, rotation: number): number {
  const turn = (rotation * Math.PI) / 180;
  return reach * (Math.abs(Math.cos(turn)) + Math.abs(Math.sin(turn)));
}
