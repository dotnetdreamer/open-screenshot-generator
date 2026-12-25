// A cord: one open line drawn across an artboard and off its side, with the
// design's pictures hung on it. Longcord's runs from the main phone through the
// knots the iPhone hangs from, and on into the next artboard. Scaled with the
// phone like any other shape, it came apart on every other device: it let go of
// the main phone and stopped short of the edges of a wider artboard.
//
// So a cord is drawn again for the new artboard. Each thing it touches is an
// anchor, and the line between two anchors is stretched to where the layout
// put them. This file has the path itself: read, sampled, bent and written.
// layout.ts says what the anchors are.

import type { ArtboardElement, ShapeElementProps, Size } from '@/types/artboard';

export interface Point {
  x: number;
  y: number;
}

/** One cubic curve: its start, two controls and its end. */
export type Curve = [Point, Point, Point, Point];

const between = (a: Point, b: Point, t: number): Point => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });

/** How many numbers each path command takes. Arcs and closed shapes are not cords. */
const TAKES: Record<string, number> = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2 };

/**
 * A path as cubic curves, or null when it is not one open line: it has a second
 * part, an arc, is closed, or cannot be read.
 */
export function curvesOf(path: string): Curve[] | null {
  const tokens = path.match(/[a-z]|[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi);
  if (!tokens || !/^m$/i.test(tokens[0])) return null;
  const curves: Curve[] = [];
  let at: Point = { x: 0, y: 0 };
  // The last control point, and the kind of curve it came from, for S and T.
  let control: Point | null = null;
  let last = '';
  let command = '';
  let moved = false;
  let i = 0;
  while (i < tokens.length) {
    if (/^[a-z]$/i.test(tokens[i])) {
      command = tokens[i];
      i += 1;
    }
    const kind = command.toUpperCase();
    const takes = TAKES[kind];
    if (!takes || i + takes > tokens.length) return null;
    const values = tokens.slice(i, i + takes).map(Number);
    if (!values.every(Number.isFinite)) return null;
    i += takes;
    const from = at;
    const base = command === kind ? { x: 0, y: 0 } : from;
    const point = (n: number): Point => ({ x: base.x + values[n], y: base.y + values[n + 1] });
    if (kind === 'M') {
      if (moved) return null;
      moved = true;
      at = point(0);
      // More points after a move are lines.
      command = command === 'M' ? 'L' : 'l';
      continue;
    }
    if (!moved) return null;
    const quadratic = (q: Point, to: Point) => {
      curves.push([from, between(from, q, 2 / 3), between(to, q, 2 / 3), to]);
      control = q;
      at = to;
    };
    const mirrored = (kinds: string): Point =>
      control && kinds.includes(last) ? { x: 2 * from.x - control.x, y: 2 * from.y - control.y } : from;
    if (kind === 'C' || kind === 'S') {
      const first = kind === 'C' ? point(0) : mirrored('CS');
      const second = point(kind === 'C' ? 2 : 0);
      at = point(kind === 'C' ? 4 : 2);
      curves.push([from, first, second, at]);
      control = second;
    } else if (kind === 'Q') {
      quadratic(point(0), point(2));
    } else if (kind === 'T') {
      quadratic(mirrored('QT'), point(0));
    } else {
      at = kind === 'L' ? point(0) : kind === 'H' ? { x: base.x + values[0], y: from.y } : { x: from.x, y: base.y + values[0] };
      curves.push([from, between(from, at, 1 / 3), between(from, at, 2 / 3), at]);
      control = null;
    }
    last = kind;
  }
  return curves.length > 0 ? curves : null;
}

/** The two halves of a curve cut at `t`. */
function cut([a, b, c, d]: Curve, t: number): [Curve, Curve] {
  const ab = between(a, b, t);
  const bc = between(b, c, t);
  const cd = between(c, d, t);
  const abc = between(ab, bc, t);
  const bcd = between(bc, cd, t);
  const middle = between(abc, bcd, t);
  return [[a, ab, abc, middle], [middle, bcd, cd, d]];
}

/** The same line in short pieces, so bending each one's points bends the line. */
export function inPieces(curves: Curve[], count = 12): Curve[] {
  return curves.flatMap((curve) => {
    const pieces: Curve[] = [];
    let rest = curve;
    for (let left = count; left > 1; left -= 1) {
      const [piece, after] = cut(rest, 1 / left);
      pieces.push(piece);
      rest = after;
    }
    return [...pieces, rest];
  });
}

/** The pieces, with one that passes the upright line at `x` cut in two there. */
function cutAt(pieces: Curve[], x: number): Curve[] {
  return pieces.flatMap((piece) => {
    const [start, end] = [piece[0].x, piece[3].x];
    if ((start - x) * (end - x) >= 0) return [piece];
    let [low, high] = [0, 1];
    for (let step = 0; step < 30; step += 1) {
      const t = (low + high) / 2;
      if (cut(piece, t)[0][3].x < x === start < x) low = t;
      else high = t;
    }
    return cut(piece, (low + high) / 2);
  });
}

/** Points along the line, close enough together to tell what it touches. */
export function pointsOf(curves: Curve[]): Point[] {
  const pieces = inPieces(curves, 24);
  return [pieces[0][0], ...pieces.map((piece) => piece[3])];
}

/** The path of a run of curves that follow on from each other. */
export function pathOf(curves: Curve[]): string {
  const n = (value: number) => String(Math.round(value * 10) / 10);
  const p = (point: Point) => `${n(point.x)} ${n(point.y)}`;
  return `M${p(curves[0][0])}${curves.map(([, b, c, d]) => `C${p(b)} ${p(c)} ${p(d)}`).join('')}`;
}

/** A cord as the design draws it, in the artboard's own units. */
export interface Cord {
  el: ShapeElementProps;
  curves: Curve[];
  points: Point[];
  /** How far down it crosses each side edge, for the edges it crosses. */
  left: number | null;
  right: number | null;
}

/** How far down `points` cross the upright line at `x`: every crossing, in order. */
function crossingsAt(points: Point[], x: number): number[] {
  const found: number[] = [];
  for (let i = 1; i < points.length; i += 1) {
    const [a, b] = [points[i - 1], points[i]];
    if (a.x < x !== b.x < x) found.push(a.y + ((b.y - a.y) * (x - a.x)) / (b.x - a.x));
  }
  return found;
}

/**
 * The element read as a cord, or null. It is one open stroke, at least a
 * quarter of the artboard wide, that runs off a side edge and does not come
 * back over it, so a circle or a wave hung on the edge is not one. A layer that
 * continues onto the next artboard by itself (spanArtboards) is kept to its
 * edge as it is.
 */
export function cordOf(el: ArtboardElement, size: Size): Cord | null {
  if (el.type !== 'shape' || el.hidden || el.spanArtboards || (el.rotation || 0) % 360 !== 0) return null;
  const shape = el as ShapeElementProps;
  if (shape.shapeType !== 'custom-svg' || !shape.customPath || !shape.specialProps?.strokeOnly) return null;
  const scale = shape.scale || 1;
  const width = shape.size.width * scale;
  const height = shape.size.height * scale;
  const past = size.width * 0.02;
  const { x, y } = shape.position;
  if (width < size.width * 0.25 || (x >= -past && x + width <= size.width + past)) return null;
  const view = String(shape.specialProps.viewBox ?? '0 0 100 100').trim().split(/[\s,]+/).map(Number);
  if (view.length !== 4 || !view.every(Number.isFinite) || view[2] <= 0 || view[3] <= 0) return null;
  const read = curvesOf(shape.customPath);
  if (!read) return null;
  const place = (p: Point): Point => ({ x: x + ((p.x - view[0]) / view[2]) * width, y: y + ((p.y - view[1]) / view[3]) * height });
  const placed = read.map((curve) => curve.map(place) as Curve);
  // Read from left to right, whichever end it was drawn from.
  const backwards = placed[0][0].x > placed[placed.length - 1][3].x;
  const curves = backwards ? placed.map(([a, b, c, d]): Curve => [d, c, b, a]).reverse() : placed;
  const points = pointsOf(curves);
  const left = crossingsAt(points, 0);
  const right = crossingsAt(points, size.width);
  if (left.length > 1 || right.length > 1 || left.length + right.length === 0) return null;
  // Crossed off the top or the bottom of the edge, it does not show there.
  if ([...left, ...right].some((at) => at < 0 || at > size.height)) return null;
  return { el: shape, curves, points, left: left[0] ?? null, right: right[0] ?? null };
}

/** Where the line turns a corner, by 15 degrees or more, and by how much. */
export function cornersOf(curves: Curve[]): Array<Point & { turn: number }> {
  const heading = (from: Point, to: Point, far: Point) => {
    const end = Math.hypot(to.x - from.x, to.y - from.y) > 0.01 ? to : far;
    return Math.atan2(end.y - from.y, end.x - from.x);
  };
  return curves.slice(1).flatMap((after, i) => {
    const before = curves[i];
    const into = heading(before[3], before[2], before[0]) + Math.PI;
    const turn = Math.abs(Math.atan2(Math.sin(heading(after[0], after[1], after[3]) - into), Math.cos(heading(after[0], after[1], after[3]) - into)));
    return turn >= Math.PI / 12 ? [{ ...after[0], turn }] : [];
  });
}

/** A place on the cord, in the design, and where the points round it go. */
export interface Anchor {
  x: number;
  to: (p: Point) => Point;
}

/**
 * The line bent to its anchors: at an anchor it goes where the anchor goes, and
 * between two of them it passes from one to the other. Past the first and the
 * last it follows that one. Between two anchors that move alike the line keeps
 * its exact shape. It is cut at every anchor first, so it goes exactly through
 * each one and meets the next artboard at the same height.
 */
export function bend(curves: Curve[], anchors: Anchor[]): Curve[] {
  const sorted = [...anchors].sort((a, b) => a.x - b.x);
  const move = (p: Point): Point => {
    const next = sorted.findIndex((anchor) => anchor.x > p.x);
    if (next === 0) return sorted[0].to(p);
    if (next < 0) return sorted[sorted.length - 1].to(p);
    const [a, b] = [sorted[next - 1], sorted[next]];
    return between(a.to(p), b.to(p), (p.x - a.x) / (b.x - a.x));
  };
  const pieces = sorted.reduce((list, anchor) => cutAt(list, anchor.x), inPieces(curves));
  return pieces.map((curve) => curve.map(move) as Curve);
}
