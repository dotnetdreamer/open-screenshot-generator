/** Where the layers of an artboard stand: the area each one covers, and what it lies on. */

import type { ArtboardElement, ArtboardState, ShapeElementProps } from '@/types/artboard';
import type { PixelRect } from './specs';

/**
 * The rectangle a layer's box covers on the board once it is turned. The
 * canvas turns an element about its centre, so a box that sits inside the safe
 * area flat can reach outside it at 30 degrees.
 */
export function boundsOf(layer: Pick<ArtboardElement, 'position' | 'size' | 'scale' | 'rotation'>): PixelRect {
  const scale = layer.scale || 1;
  // A file made elsewhere can leave a layer's size out. Such a layer covers nothing.
  const width = (layer.size?.width ?? 0) * scale;
  const height = (layer.size?.height ?? 0) * scale;
  const turn = ((layer.rotation || 0) * Math.PI) / 180;
  const cos = Math.abs(Math.cos(turn));
  const sin = Math.abs(Math.sin(turn));
  const turnedWidth = width * cos + height * sin;
  const turnedHeight = width * sin + height * cos;
  return {
    x: layer.position.x + (width - turnedWidth) / 2,
    y: layer.position.y + (height - turnedHeight) / 2,
    width: turnedWidth,
    height: turnedHeight,
  };
}

type Placed = Pick<ArtboardElement, 'position' | 'size' | 'scale' | 'rotation'>;

/**
 * Where a point of a layer's box is on the board, `x` and `y` in the box's
 * own px: scaled with the box, and turned about the box's middle with it.
 */
export function pointOfPart(layer: Placed, x: number, y: number): [number, number] {
  const scale = layer.scale || 1;
  const width = (layer.size?.width ?? 0) * scale;
  const height = (layer.size?.height ?? 0) * scale;
  const turn = ((layer.rotation || 0) * Math.PI) / 180;
  const dx = x * scale - width / 2;
  const dy = y * scale - height / 2;
  return [layer.position.x + width / 2 + dx * Math.cos(turn) - dy * Math.sin(turn), layer.position.y + height / 2 + dx * Math.sin(turn) + dy * Math.cos(turn)];
}

/** The four corners of a part of a layer's box on the board, `part` in the box's own px, turned with the box. */
export function cornersOfPart(layer: Placed, part: PixelRect): [number, number][] {
  return [part.x, part.x + part.width].flatMap((x) => [part.y, part.y + part.height].map((y) => pointOfPart(layer, x, y)));
}

/** Where a part of a layer's box is on the board, `part` in the box's own px: the rectangle its turned corners span. */
export function boundsOfPart(layer: Placed, part: PixelRect): PixelRect {
  const corners = cornersOfPart(layer, part);
  const xs = corners.map(([x]) => x);
  const ys = corners.map(([, y]) => y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}

/**
 * A point of the board in a layer's box as the layer sees it, across and
 * down from the box's middle with the layer's turn taken off, and the size of
 * the box on the board.
 */
export function inBox(layer: Placed, x: number, y: number): { x: number; y: number; width: number; height: number } {
  const scale = layer.scale || 1;
  const width = (layer.size?.width ?? 0) * scale;
  const height = (layer.size?.height ?? 0) * scale;
  const turn = (-(layer.rotation || 0) * Math.PI) / 180;
  const dx = x - (layer.position.x + width / 2);
  const dy = y - (layer.position.y + height / 2);
  return { x: dx * Math.cos(turn) - dy * Math.sin(turn), y: dx * Math.sin(turn) + dy * Math.cos(turn), width, height };
}

/**
 * What a rectangle or a round shape draws at a point of the board, the way
 * ShapeElement draws it: 'outline' within its outline's width of its edge,
 * 'fill' inside that, and 'clear' outside it, past its rounded corners, or in
 * a ring's hole. Its turn and its scale count. Null for a shape of another
 * kind, or corners whose radius can't be read, where only a page could tell.
 *
 * A radius in px counts at its largest, which only rounds the corners more,
 * and CSS shrinks radii that don't fit. A ring's hole is CSS's: a circle about
 * the middle, sized to the farthest corner of the box.
 */
export function onShape(shape: ShapeElementProps, x: number, y: number): 'fill' | 'outline' | 'clear' | null {
  const round = shape.shapeType === 'circle';
  if (shape.shapeType !== 'rectangle' && !round) return null;
  const at = inBox(shape, x, y);
  const { width, height } = at;
  // A hair of room for the sums of a turn: a point on the edge is inside.
  const edge = 1e-6;
  if (Math.abs(at.x) > width / 2 + edge || Math.abs(at.y) > height / 2 + edge) return 'clear';
  const px = (value: unknown) => (typeof value === 'number' ? value : typeof value === 'string' && /^\s*[\d.]+(px)?\s*$/.test(value) ? parseFloat(value) : NaN);
  const percent = typeof shape.borderRadius === 'string' && /^\s*[\d.]+%\s*$/.test(shape.borderRadius) ? parseFloat(shape.borderRadius) / 100 : null;
  const radii =
    shape.borderRadiusType === 'individual'
      ? [shape.borderRadiusTopLeft, shape.borderRadiusTopRight, shape.borderRadiusBottomRight, shape.borderRadiusBottomLeft].map((one) => px(one ?? 0))
      : [px(shape.borderRadius ?? 0)];
  let across: number;
  let down: number;
  if (round) [across, down] = [width / 2, height / 2];
  else if (percent !== null && shape.borderRadiusType !== 'individual') [across, down] = [width * percent, height * percent];
  else if (radii.some((one) => !Number.isFinite(one))) return null;
  else across = down = Math.max(0, ...radii) * Math.max(1, shape.scale || 1);
  const fit = Math.min(1, across > 0 ? width / (2 * across) : 1, down > 0 ? height / (2 * down) : 1);
  [across, down] = [across * fit, down * fit];
  if (across > 0 && down > 0) {
    // How far into the round of a corner the point is, where it is in one.
    const intoX = Math.max(0, Math.abs(at.x) - (width / 2 - across));
    const intoY = Math.max(0, Math.abs(at.y) - (height / 2 - down));
    if ((intoX / across) ** 2 + (intoY / down) ** 2 > 1 + 1e-9) return 'clear';
  }
  if (round && (shape.innerRadius ?? 0) > 0) {
    // The mask is clear to innerRadius% and solid from a percent further out.
    const hole = (((shape.innerRadius ?? 0) + 0.5) / 100) * (Math.hypot(width, height) / 2);
    if (Math.hypot(at.x, at.y) < hole) return 'clear';
  }
  const stroke = shape.strokeWidth > 0 ? shape.strokeWidth : 0;
  if (stroke > 0) {
    const onEdge = round
      ? (at.x / Math.max(width / 2 - stroke, edge)) ** 2 + (at.y / Math.max(height / 2 - stroke, edge)) ** 2 > 1
      : Math.abs(at.x) > width / 2 - stroke || Math.abs(at.y) > height / 2 - stroke;
    if (onEdge) return 'outline';
  }
  return 'fill';
}

/** The part two rectangles share, in square pixels. */
export function sharedArea(a: PixelRect, b: PixelRect): number {
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return width > 0 && height > 0 ? width * height : 0;
}

/**
 * The layer right under the middle of another, or of the part `at` of it on
 * the board: the card a line of text is on, or the picture behind it. Null
 * when there is only the ground. Text and sounds do not count, and neither
 * does a layer that is switched off.
 */
export function layerUnder(
  board: Pick<ArtboardState, 'elements'>,
  layer: ArtboardElement,
  at: PixelRect = boundsOf(layer)
): ArtboardElement | null {
  const x = at.x + at.width / 2;
  const y = at.y + at.height / 2;
  const place = board.elements.findIndex((el) => el.id === layer.id);
  for (let index = place - 1; index >= 0; index--) {
    const below = board.elements[index];
    if (below.type === 'text' || below.type === 'audio' || below.hidden) continue;
    const area = boundsOf(below);
    if (x > area.x && x < area.x + area.width && y > area.y && y < area.y + area.height) return below;
  }
  return null;
}
