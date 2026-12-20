/**
 * Whether type reads on the ground of a piece of header or search art, and a
 * colour that does when it doesn't.
 *
 * The designs take their colours from a screenshot, where the type often sat
 * on a card, a pill or a picture. On the bare ground of a header the same
 * colour can vanish: the white of a label on a blue button is white on white.
 * So a colour is kept as long as it can be made out, because it is the brand's
 * own, and otherwise one that can takes its place.
 */

import type { ArtboardElement, ArtboardState, ShapeElementProps, TextElementProps } from '@/types/artboard';
import { ARTBOARD_BACKING, artboardBackground, normalizeGradient } from '@/lib/artboardBackground';
import {
  darken,
  lighten,
  parseCssColor,
  perceivedLightness,
  readableOn,
  rgbToHex,
  type Rgb,
  type Rgba,
} from '@/lib/graphics/color';
import { shapeFillColor } from '@/lib/elementStyle';
import { textOutlinePx } from '@/lib/textOutline';
import { boundsOf, boundsOfPart, inBox, onShape, pointOfPart, sharedArea } from './bounds';
import type { PixelRect } from './specs';
import { wordsArea } from './typeFit';

/**
 * The least gap in lightness between a name or a headline and its ground.
 * Under it, big type starts to melt into the ground.
 *
 * The WCAG ratio would be kinder to dark type than eyes are. On orange, a
 * brown that scores 4 is harder to read than a white that scores 3.
 */
const BIG_TYPE_GAP = 25;
/** The least gap the designs give the line under one, which is set small. The WCAG ratio is then about 3 at the least. */
const SMALL_TYPE_GAP = 38;

type Ground = Pick<ArtboardState, 'backgroundColor' | 'backgroundType' | 'backgroundGradient' | 'backgroundImage'>;

const drawn = new Map<string, Rgba | null>();
let pen: CanvasRenderingContext2D | null | undefined;

/**
 * Any colour CSS can draw, as sRGB and alpha. Where there is a page, one the
 * rules in parseCssColor don't cover, such as oklch() or color(), is drawn on
 * a canvas and read back. Null for a colour that depends on where it is used,
 * such as currentColor or a variable, and for one nothing here can read.
 */
export function readCssColor(value: string | undefined | null): Rgba | null {
  const known = parseCssColor(value);
  const text = value?.trim().toLowerCase();
  if (known || !text || /currentcolor|var\(|env\(|attr\(/.test(text) || typeof document === 'undefined') return known;
  if (drawn.has(text)) return drawn.get(text)!;
  if (pen === undefined) {
    const canvas = document.createElement('canvas');
    canvas.width = 1;
    canvas.height = 1;
    pen = canvas.getContext('2d', { willReadFrequently: true });
  }
  if (!pen) return null;
  // The canvas keeps its last colour when it can't read a new one, so trying
  // it after black and after white tells whether it took.
  pen.fillStyle = '#000000';
  pen.fillStyle = text;
  const afterBlack = pen.fillStyle;
  pen.fillStyle = '#ffffff';
  pen.fillStyle = text;
  let color: Rgba | null = null;
  if (afterBlack !== '#000000' || pen.fillStyle !== '#ffffff') {
    pen.clearRect(0, 0, 1, 1);
    pen.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = pen.getImageData(0, 0, 1, 1).data;
    color = { r, g, b, a: a / 255 };
  }
  if (drawn.size > 500) drawn.clear();
  drawn.set(text, color);
  return color;
}

/** `value` laid over `under`, as one solid colour. Null for a colour that can't be read. */
function laidOver(value: string, under: Rgb, opacity = 1): Rgb | null {
  const color = readCssColor(value);
  if (!color) return null;
  const share = color.a * opacity;
  const part = (top: number, bottom: number) => top * share + bottom * (1 - share);
  return { r: part(color.r, under.r), g: part(color.g, under.g), b: part(color.b, under.b) };
}

/** The ground's colour at each of `shares` of the way along its gradient. A solid ground has the one. Empty when it can't be read. */
function colorsAlong(board: Ground, shares: number[]): Rgb[] {
  const backing = parseCssColor(ARTBOARD_BACKING)!;
  if (board.backgroundType !== 'gradient') {
    const solid = laidOver(artboardBackground(board).backgroundColor, backing);
    return solid ? [solid] : [];
  }
  const { color1, color2 } = normalizeGradient(board.backgroundGradient);
  const from = laidOver(color1, backing);
  const to = laidOver(color2, backing);
  if (!from || !to) return [];
  return shares.map((share) => ({
    r: from.r + (to.r - from.r) * share,
    g: from.g + (to.g - from.g) * share,
    b: from.b + (to.b - from.b) * share,
  }));
}

/**
 * The one colour that stands for a ground: the middle of a gradient. When a
 * colour can't be read, such as an oklch() one, the board's own colour stands
 * for it, which for a gradient is its first stop. A gradient board made by an
 * agent or another file can have no colour of its own.
 */
export function groundTone(board: Ground): string {
  const [middle] = colorsAlong(board, [0.5]);
  return middle ? rgbToHex(middle) : artboardBackground(board).backgroundColor;
}

/**
 * The colours of the ground behind `area`: the one of a solid ground, or where
 * a gradient enters the area, its middle, and where it leaves. Empty for a
 * picture, whose colours only a page could tell, and for a colour that can't
 * be read.
 */
export function groundColors(board: Ground & Pick<ArtboardState, 'size'>, area: PixelRect): Rgb[] {
  if (board.backgroundImage?.trim()) return [];
  const { width, height } = board.size;
  // The way CSS lays a linear gradient: 0 degrees runs to the top, 90 to the right.
  const turn = (normalizeGradient(board.backgroundGradient).angle * Math.PI) / 180;
  const along = (x: number, y: number) => (x - width / 2) * Math.sin(turn) - (y - height / 2) * Math.cos(turn);
  const length = Math.abs(width * Math.sin(turn)) + Math.abs(height * Math.cos(turn));
  const at = [area.x, area.x + area.width].flatMap((x) =>
    [area.y, area.y + area.height].map((y) => Math.max(0, Math.min(1, 0.5 + along(x, y) / length)))
  );
  const first = Math.min(...at);
  const last = Math.max(...at);
  return colorsAlong(board, [first, (first + last) / 2, last]);
}

/**
 * How far apart, as a share of the size of a line's type, the points are
 * where the colours under its words are read: across all of them and down
 * the middle half. With SOLID_REACH, a card that can hide a letter is always
 * under one of them.
 */
const SAMPLE_STEP = 0.25;

/** The most points read across a line's words and down them, which only type a few pixels tall in a wide box reaches. */
const MOST_ACROSS = 64;
const MOST_DOWN = 16;

/** A font size is kept at 30% of the size the letters are drawn at, as everywhere in the editor. */
const DISPLAY_SCALE_FACTOR = 0.3;

/**
 * How far round a point of the words, as a share of the size of their type,
 * the same layers have to paint the board for the point to count. A line, a
 * dot or the edge of a card thinner than twice this, about one stroke of the
 * letters, can't hide them, so a thin outline under a white title doesn't
 * make it hard to read.
 */
const SOLID_REACH = 0.1;

/** `top` laid over `under`, as one colour, the way a browser lays a see-through colour over another. */
function over(top: Rgba, under: Rgb): Rgb {
  const part = (a: number, b: number) => a * top.a + b * (1 - top.a);
  return { r: part(top.r, under.r), g: part(top.g, under.g), b: part(top.b, under.b) };
}

/**
 * A colour a line's letters lie on. Where a picture, a screen or a video
 * shows through its own opacity, or through a see-through layer over it,
 * only a page could tell the colour, but not how far it can be from what is
 * known: `span` is the darkest and the lightest it can be, with what only a
 * page could tell all black or all white there, and the colour itself is the
 * middle of the two. A picture at 5% on a white ground is at least 95% white,
 * so white type on it is lost whatever the picture shows.
 */
export type Under = Rgb & { span?: readonly [Rgb, Rgb] };

/**
 * A shape's fill colour as ShapeElement paints it, read from the very colour
 * it paints (shapeFillColor): the colour's own alpha faded by its fill
 * opacity. Null for a colour that can't be read.
 */
function fillPaint(shape: ShapeElementProps, value: string): Rgba | null {
  return readCssColor(shapeFillColor(value, shape.fillOpacity));
}

/**
 * What a rectangle or a round shape paints at a point of the board, through
 * its opacity: its outline on its edge, else its fill, a gradient's colour
 * where the point lies along it. A clear colour for a point it leaves bare.
 * Null where only a page could tell: a shape of another kind, or a colour
 * that can't be read.
 */
function shapePaint(shape: ShapeElementProps, x: number, y: number): Rgba | null {
  const on = onShape(shape, x, y);
  if (on === null) return null;
  if (on === 'clear') return { r: 0, g: 0, b: 0, a: 0 };
  const fill = shape.fillGradient;
  let paint: Rgba | null;
  if (fill && typeof fill.color1 === 'string' && typeof fill.color2 === 'string' && typeof fill.angle === 'number') {
    const from = fillPaint(shape, fill.color1);
    const to = fillPaint(shape, fill.color2);
    if (!from || !to) return null;
    // The way CSS lays a linear gradient over the box, 0 degrees to the top.
    const at = inBox(shape, x, y);
    const turn = (fill.angle * Math.PI) / 180;
    const length = Math.abs(at.width * Math.sin(turn)) + Math.abs(at.height * Math.cos(turn));
    const part = length > 0 ? Math.max(0, Math.min(1, 0.5 + (at.x * Math.sin(turn) - at.y * Math.cos(turn)) / length)) : 0.5;
    // Each stop weighed by how opaque it is, as CSS mixes them.
    const alpha = from.a + (to.a - from.a) * part;
    const mix = (a: number, b: number) => (alpha > 0 ? (a * from.a * (1 - part) + b * to.a * part) / alpha : 0);
    paint = { r: mix(from.r, to.r), g: mix(from.g, to.g), b: mix(from.b, to.b), a: alpha };
  } else {
    paint = fillPaint(shape, shape.fillColor);
  }
  if (on === 'outline') {
    // The outline is drawn over the fill.
    const line = readCssColor(shape.strokeColor);
    if (!line || !paint) return null;
    const alpha = line.a + paint.a * (1 - line.a);
    const lay = (a: number, b: number) => (alpha > 0 ? (a * line.a + b * paint!.a * (1 - line.a)) / alpha : 0);
    paint = { r: lay(line.r, paint.r), g: lay(line.g, paint.g), b: lay(line.b, paint.b), a: alpha };
  }
  return paint ? { ...paint, a: paint.a * (shape.opacity ?? 1) } : null;
}

/**
 * The colour of the board at a point, under `layers` (the topmost first):
 * the first of them that paints it there, a see-through one laid over what is
 * under it, down to the ground. `layered` is false where the ground shows
 * as it is. `stack` names the layers that paint the point, so two points
 * under the same layers can be told apart from two on either side of an
 * edge.
 *
 * A picture, a screen, a video or a shape that isn't a rectangle or round
 * paints a colour only a page could tell, up to its opacity, so the point
 * gets the span of colours it can show (Under). One at no opacity paints
 * nothing, and one under a solid layer doesn't show. `wide` marks a span so
 * wide that no colour can stand out from all of it nor be lost on all of it,
 * as under a picture at full opacity: only a page could tell. Null where the
 * ground's colour can't be read.
 */
function colorAt(
  board: Ground & Pick<ArtboardState, 'size'>,
  layers: ArtboardElement[],
  x: number,
  y: number
): { color: Under; layered: boolean; stack: string; wide?: boolean } | null {
  // What paints the point, the topmost first: a colour through its opacity,
  // or what only a page could tell (`unknown`) at most as opaque as its layer.
  const coats: (Rgba & { unknown?: boolean })[] = [];
  const stack: string[] = [];
  let bare = true;
  for (const layer of layers) {
    const box = boundsOf(layer);
    if (x < box.x || y < box.y || x > box.x + box.width || y > box.y + box.height) continue;
    const paint = layer.type === 'shape' ? shapePaint(layer, x, y) : null;
    const coat = paint ?? { r: 0, g: 0, b: 0, a: Math.max(0, Math.min(1, layer.opacity ?? 1)), unknown: true };
    // A bare point of a shape, such as a ring's hole, or a layer at no
    // opacity, paints nothing there.
    if (!(coat.a > 0)) continue;
    stack.push(layer.id);
    if (coat.a >= 0.999) {
      // A solid layer hides all under it, and shows its own colour as it is.
      coats.push({ ...coat, a: 1 });
      bare = false;
      break;
    }
    coats.push(coat);
  }
  let ground: Rgb = { r: 0, g: 0, b: 0 };
  if (bare) {
    const { width, height } = board.size;
    const turn = (normalizeGradient(board.backgroundGradient).angle * Math.PI) / 180;
    const length = Math.abs(width * Math.sin(turn)) + Math.abs(height * Math.cos(turn));
    const along = ((x - width / 2) * Math.sin(turn) - (y - height / 2) * Math.cos(turn)) / length;
    const [color] = colorsAlong(board, [Math.max(0, Math.min(1, 0.5 + along))]);
    if (!color) return null;
    ground = color;
  }
  // The coats laid from the bottom up, what only a page could tell in a grey of `shade`.
  const laid = (shade: number) =>
    coats.reduceRight<Rgb>((under, coat) => over(coat.unknown ? { r: shade, g: shade, b: shade, a: coat.a } : coat, under), ground);
  const result = { layered: coats.length > 0, stack: stack.join(' ') };
  const dark = laid(0);
  if (!coats.some((coat) => coat.unknown)) return { color: dark, ...result };
  const light = laid(255);
  const wide = perceivedLightness(dark) < BIG_TYPE_GAP && perceivedLightness(light) > 100 - BIG_TYPE_GAP;
  const middle = (one: number, other: number) => (one + other) / 2;
  return {
    color: { r: middle(dark.r, light.r), g: middle(dark.g, light.g), b: middle(dark.b, light.b), span: [dark, light] },
    ...result,
    ...(wide ? { wide } : {}),
  };
}

/**
 * The colours a line's letters lie on, which is where the check judges them:
 * the ground's, and where a rectangle or a round shape is under them, the
 * card's, through its opacity and its outline, with what is under a
 * see-through card or a ring's hole showing through. A card is told by its
 * paint, not by where it is: the letters of a short word set left in a wide
 * box can lie on a small card that ends before the middle of the box.
 *
 * Where a picture, a screen, a video or a shape of another kind shows through
 * its opacity, or through a see-through card over it, the colour is the span
 * of colours it can be (Under), so type on a faint picture, or behind a
 * white veil over a dark one, is judged like type on the colour that shows.
 *
 * The colours are read at points a quarter of the type's size apart at most,
 * across all of the words and down their middle half (SAMPLE_STEP), so a
 * card that can hide a letter of a long line is under one of them. A point
 * counts only where the same layers paint the board a little way round it on
 * every side (SOLID_REACH), so a thin line or a small dot under the words,
 * or the edge of a card, doesn't decide what they lie on. A line with
 * nothing else under its letters is judged on the ground as
 * groundColors reads it. Empty when the ground's colour can't be read where
 * nothing else is to be judged on. Null where only a page could tell what all
 * of the letters lie on: a ground with a picture, and under every part of
 * them one of those layers that could show anything from black to white, as
 * a picture at full opacity can. A part over one of those is left out, and
 * behindWords says how much of them it is.
 */
export function colorsBehindWords(board: Ground & Pick<ArtboardState, 'size' | 'elements'>, text: TextElementProps): Under[] | null {
  return behindWords(board, text).colors;
}

/** What a line's letters lie on (behindWords). */
export interface BehindWords {
  /** The colours, as colorsBehindWords gives them. */
  colors: Under[] | null;
  /**
   * The share of the points read, 0 to 1, that lie on what only a page could
   * tell, such as a picture, a screen or a video at full opacity. One for a
   * ground with a picture.
   */
  unseen: number;
}

/**
 * What a line's letters lie on: the colours colorsBehindWords gives, and how
 * much of the letters lie where only a page could tell what is there
 * (`unseen`), read at the same points. Such a point counts only where the
 * same layers paint the board a little way round it on every side, as a
 * point with a colour does, so the edge of a picture under the words doesn't
 * count.
 */
export function behindWords(board: Ground & Pick<ArtboardState, 'size' | 'elements'>, text: TextElementProps): BehindWords {
  if (board.backgroundImage?.trim()) return { colors: null, unseen: 1 };
  const letters = boundsOfPart(text, wordsArea(text));
  const grounds = groundColors(board, letters);
  const place = board.elements.findIndex((el) => el.id === text.id);
  // Text and sounds paint nothing a line lies on, and neither does a layer switched off.
  const layers = board.elements
    .slice(0, place < 0 ? board.elements.length : place)
    .filter((el) => el.type !== 'text' && el.type !== 'audio' && !el.hidden && sharedArea(boundsOf(el), letters) > 0)
    .reverse();
  if (layers.length === 0) return { colors: grounds, unseen: 0 };
  const area = wordsArea(text);
  // In the text's own box, before its scale, as the points are.
  // Type with no size reads at the points of a short word, each on its own.
  const em = text.fontSize / DISPLAY_SCALE_FACTOR;
  const reach = em > 0 ? em * SOLID_REACH : 0;
  const step = em > 0 ? em * SAMPLE_STEP : Infinity;
  // Five points across at the least and three down, as for a short word.
  const columns = Math.min(MOST_ACROSS, Math.max(5, Math.ceil(area.width / step) || 0));
  const rows = Math.min(MOST_DOWN, Math.max(3, Math.ceil((area.height * 0.5) / step) + 1 || 0));
  const colors: Under[] = [];
  let layered = false;
  let unknown = false;
  // Points where only a page could tell what the letters lie on.
  let hidden = 0;
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      // Across the middle of each of `columns` strips, and down the middle half.
      const [atX, atY] = [area.x + (area.width * (column + 0.5)) / columns, area.y + area.height * (0.25 + (0.5 * row) / (rows - 1))];
      const [x, y] = pointOfPart(text, atX, atY);
      const at = colorAt(board, layers, x, y);
      // A point on a thin line or dot, or at the edge of a card or a
      // picture, says nothing about what the letters lie on.
      const around = [
        [reach, 0],
        [-reach, 0],
        [0, reach],
        [0, -reach],
      ].map(([dx, dy]) => colorAt(board, layers, ...pointOfPart(text, atX + dx, atY + dy)));
      if (!at) {
        unknown = true;
        if (around.every((one) => one === null)) hidden++;
        continue;
      }
      if (at.wide) unknown = true;
      // The edge is told by the layers alone: over a faint picture on a
      // gradient, a point a picture could make any colour can lie next to one
      // it can't, under the same layers.
      if (around.some((one) => one?.stack !== at.stack)) continue;
      if (at.wide) {
        hidden++;
        continue;
      }
      layered ||= at.layered;
      colors.push(at.color);
    }
  }
  const unseen = colors.length + hidden > 0 ? hidden / (colors.length + hidden) : 0;
  if (!layered && !unknown) return { colors: grounds, unseen: 0 };
  if (colors.length > 0) return { colors, unseen };
  // Nothing under the letters to judge them on. A ground whose colour can't
  // be read says so, as it does under a line with nothing on it.
  return { colors: grounds.length === 0 ? grounds : null, unseen };
}

/**
 * How much lighter `color` is than `ground` where it is laid over it through
 * `opacity`, in lightness: below zero where it is darker. Null for a colour
 * that can't be read.
 */
function lighterBy(color: string, ground: Rgb, opacity: number): number | null {
  const ink = laidOver(color, ground, opacity);
  return ink ? perceivedLightness(ink) - perceivedLightness(ground) : null;
}

/**
 * How far `color` stands out in lightness from a colour a line's letters lie
 * on, at the least and at the most, whatever a picture there shows (Under):
 * read at the darkest and the lightest the colour can be. The least is none
 * where the type is lighter than one of the two and darker than the other,
 * since somewhere between them the ground is as light as the type. Null for
 * a colour that can't be read.
 */
function gapsAt(color: string, ground: Under, opacity: number): { least: number; most: number } | null {
  const ends: readonly [Rgb, Rgb] = ground.span ?? [ground, ground];
  const dark = lighterBy(color, ends[0], opacity);
  const light = lighterBy(color, ends[1], opacity);
  if (dark === null || light === null) return null;
  const least = Math.sign(dark) === Math.sign(light) ? Math.min(Math.abs(dark), Math.abs(light)) : 0;
  return { least, most: Math.max(Math.abs(dark), Math.abs(light)) };
}

/**
 * How far `color` is from the ground in lightness where the two are closest,
 * whatever a picture under the letters shows (gapsAt). Infinity when the
 * colour can't be read, which is nothing to act on.
 */
function gapOn(color: string, grounds: Under[], opacity = 1): number {
  let least = Infinity;
  for (const ground of grounds) {
    const gaps = gapsAt(color, ground, opacity);
    if (gaps) least = Math.min(least, gaps.least);
  }
  return least;
}

/** The first of `colors` that reaches `floor` at `opacity`, else the one that comes closest. */
function firstLegible(colors: string[], grounds: Rgb[], floor: number, opacity = 1): string {
  const gaps = colors.map((color) => gapOn(color, grounds, opacity));
  const found = gaps.findIndex((gap) => gap >= floor);
  return colors[found >= 0 ? found : gaps.indexOf(Math.max(...gaps))];
}

function middleOf(grounds: Rgb[]): string {
  return rgbToHex(grounds[Math.floor(grounds.length / 2)]);
}

/** What `pick` gives for `room` when that reads on all of it and on `grounds` at `opacity`, else what it gives for `grounds`. */
function roomFirst(pick: (grounds: Rgb[]) => string, grounds: Rgb[], room: Rgb[] | undefined, floor: number, opacity: number): string {
  if (room) {
    const color = pick(room);
    if (gapOn(color, room, opacity) >= floor && gapOn(color, grounds, opacity) >= floor) return color;
  }
  return pick(grounds);
}

/**
 * A name or a headline in the first of its own colours that can be made out,
 * else in one made from the ground. Over a ground that runs from dark to light
 * only black or white may still read.
 *
 * `room` is the ground of all the space the copy may take. A colour that reads
 * on all of it, and where the type is, comes first, so one design's name looks
 * like the next one's and a longer translation still reads. A ground that runs
 * from black to white has no such colour, and the type then takes one for
 * where it is.
 *
 * `opacity` is the type's own. A colour is judged as it shows through it,
 * the way the check judges it, so a line set at 90% on a mid-grey takes the
 * colour that still reads at 90%.
 */
export function bigTypeColor(own: string[], grounds: Rgb[], room?: Rgb[], opacity = 1): string {
  const pick = (under: Rgb[]) => {
    if (under.length === 0) return own[0];
    const ground = middleOf(under);
    return firstLegible(
      [...own, readableOn(ground), lighten(ground, 0.94), darken(ground, 0.86), '#000000', '#FFFFFF'],
      under,
      BIG_TYPE_GAP,
      opacity
    );
  };
  return roomFirst(pick, grounds, room, BIG_TYPE_GAP, opacity);
}

/**
 * The line under a name or a headline, in its own colour when that reads at a
 * small size. Otherwise it is a tint of the ground on the same side as the
 * type over it, light under light type and dark under dark, as soft as still
 * reads. On a mid-tone no tint may reach the floor. Then the strongest one
 * stands, because a dark line under a white name looks like a mistake and is
 * no easier to read.
 *
 * `asIs` is for a line that is already on the art. Its colour is the one
 * someone chose, so it stays unless it can't be made out at all. Then, where
 * no tint can be made out either, as on a ground that runs from light to
 * dark under a long line, it takes black or white, whichever reads. `room` and
 * `opacity` are as for bigTypeColor.
 */
export function smallTypeColor(own: string | null, over: string, grounds: Rgb[], asIs = false, room?: Rgb[], opacity = 1): string {
  const floor = asIs ? BIG_TYPE_GAP : SMALL_TYPE_GAP;
  const pick = (under: Rgb[]) => {
    if (under.length === 0) return own ?? over;
    if (own && gapOn(own, under, opacity) >= floor) return own;
    const ground = middleOf(under);
    const ink = laidOver(over, parseCssColor(ground)!);
    const underLight = !!ink && perceivedLightness(ink) > perceivedLightness(parseCssColor(ground)!);
    const tints = underLight
      ? [0.66, 0.8, 0.94].map((share) => lighten(ground, share))
      : [0.55, 0.7, 0.86].map((share) => darken(ground, share));
    const picked = firstLegible([...tints, over], under, SMALL_TYPE_GAP, opacity);
    if (asIs && gapOn(picked, under, opacity) < BIG_TYPE_GAP) return readableAt([picked, '#000000', '#FFFFFF'], under, opacity);
    return picked;
  };
  return roomFirst(pick, grounds, room, floor, opacity);
}

/**
 * The first of `colors` that a line already on the art can be made out in at
 * `opacity`, the way the check asks it to stand out, else the one that comes
 * closest.
 */
export function readableAt(colors: string[], grounds: Rgb[], opacity = 1): string {
  return firstLegible(colors, grounds, BIG_TYPE_GAP, opacity);
}

/**
 * The colours the letters are painted in: the text's colour, or a gradient
 * fill's along the part of it the letters lie on. A gradient runs across the
 * whole box, so the short words of a wide box take the colours at their own
 * end of it, and a colour none of them reach paints none of them. A gradient
 * with a colour that can't be read gives all of its colours as they are.
 */
function paintsOf(text: TextElementProps): string[] {
  const fill = text.fillGradient;
  if (!fill) return [text.color];
  const via = Array.isArray(fill.via) ? fill.via.filter((color) => typeof color === 'string' && color.trim() !== '') : [];
  const stops = [fill.color1, ...via, fill.color2];
  const colors = stops.map((stop) => readCssColor(stop));
  const { width, height } = text.size;
  if (typeof fill.angle !== 'number' || colors.some((color) => !color) || !(width > 0 && height > 0)) return stops;
  // The way CSS lays a linear gradient: 0 degrees runs to the top, 90 to the
  // right, and the box's corners lie at its two ends.
  const turn = (fill.angle * Math.PI) / 180;
  const length = Math.abs(width * Math.sin(turn)) + Math.abs(height * Math.cos(turn));
  const area = wordsArea(text);
  const along = (x: number, y: number) =>
    Math.max(0, Math.min(1, 0.5 + ((x - width / 2) * Math.sin(turn) - (y - height / 2) * Math.cos(turn)) / length));
  const at = [area.x, area.x + area.width].flatMap((x) => [area.y, area.y + area.height].map((y) => along(x, y)));
  const first = Math.min(...at);
  const last = Math.max(...at);
  const steps = 8;
  const shares = [
    ...Array.from({ length: steps + 1 }, (_, step) => first + ((last - first) * step) / steps),
    ...stops.map((_, index) => index / (stops.length - 1)).filter((share) => share > first && share < last),
  ];
  return shares.map((share) => {
    const place = share * (colors.length - 1);
    const from = Math.min(Math.floor(place), colors.length - 2);
    const part = place - from;
    const [a, b] = [colors[from]!, colors[from + 1]!];
    // CSS weighs each stop's colour by how opaque it is, so a clear stop
    // brings no colour of its own into the colours beside it: black running
    // to a clear white is black fading out, never grey.
    const alpha = a.a + (b.a - a.a) * part;
    const mix = (one: number, other: number) => (alpha > 0 ? (one * a.a * (1 - part) + other * b.a * part) / alpha : 0);
    return `rgba(${mix(a.r, b.r)}, ${mix(a.g, b.g)}, ${mix(a.b, b.b)}, ${alpha})`;
  });
}

/** The outline's colour where one is drawn. None is drawn while a gradient fills the letters. */
function outlineOf(text: TextElementProps): string | null {
  return !text.fillGradient && textOutlinePx(text) > 0 ? text.outlineColor ?? '' : null;
}

/**
 * True for type that all but disappears into its ground: none of the colours
 * it is painted in surely stands out from all of it, whatever a picture under
 * the letters shows, and no outline does either.
 */
export function vanishesOn(text: TextElementProps, grounds: Under[]): boolean {
  if (grounds.length === 0) return false;
  const opacity = text.opacity ?? 1;
  const outline = outlineOf(text);
  if (outline !== null && gapOn(outline, grounds, opacity) >= BIG_TYPE_GAP) return false;
  return paintsOf(text).every((paint) => gapOn(paint, grounds, opacity) < BIG_TYPE_GAP);
}

/**
 * Where a colour stands on what a line's letters lie on (colorsBehindWords,
 * a colour for each point read): on how many of the points it surely stands
 * out, whatever a picture there shows, on how many it is surely lost, and
 * how many there are. The rest could go either way. A colour that can't be
 * read stands out, as nothing to act on, and so does any colour on nothing
 * to judge. Counts, not shares, so two colours on the same points compare
 * exactly.
 */
interface Standing {
  reads: number;
  lost: number;
  of: number;
}

function standing(color: string, grounds: Under[], opacity: number): Standing {
  if (grounds.length === 0) return { reads: 1, lost: 0, of: 1 };
  let reads = 0;
  let lost = 0;
  for (const ground of grounds) {
    const gaps = gapsAt(color, ground, opacity);
    if (!gaps || gaps.least >= BIG_TYPE_GAP) reads++;
    else if (gaps.most < BIG_TYPE_GAP) lost++;
  }
  return { reads, lost, of: grounds.length };
}

/** Where each colour a line is painted in stands (standing), through its opacity, and its outline where one is drawn. */
function standings(text: TextElementProps, grounds: Under[]): Standing[] {
  const opacity = text.opacity ?? 1;
  const outline = outlineOf(text);
  return [...paintsOf(text), ...(outline !== null ? [outline] : [])].map((color) => standing(color, grounds, opacity));
}

/**
 * How much of what a line's letters lie on (colorsBehindWords, a colour for
 * each point read) it can surely be made out on: the most of those colours
 * that one of the colours it is painted in, or its outline, stands out from
 * whatever a picture there shows, as a share. One where it doesn't vanish
 * (vanishesOn), and for nothing to judge.
 */
export function readShare(text: TextElementProps, grounds: Under[]): number {
  return Math.max(...standings(text, grounds).map(({ reads, of }) => reads / of));
}

/** How far apart two counts of points (Standing) weighed by shares have to be to tell them apart, so a tie is a tie whatever the rounding. */
const TIE = 1e-9;

/**
 * True for type surely lost on more of a line than could go either way: in
 * each colour it is painted in, and in its outline, the part of the letters
 * it surely can't be made out on is more than the part only a page could
 * judge (`unseen`, behindWords) and the part on a see-through picture it may
 * or may not stand out from, together. That part may be readable whatever
 * this says about the rest: a white title mostly on a dark picture, with the
 * end of it on a white ground, is the user's to judge. With all of the
 * letters judged for sure, type that vanishes on some of what they lie on
 * (vanishesOn).
 */
export function hardToRead(text: TextElementProps, grounds: Under[], unseen = 0): boolean {
  const hidden = Math.max(0, unseen);
  const seen = 1 - hidden;
  // Where the two sides come out the same, the line is the user's to judge.
  return standings(text, grounds).every(({ reads, lost, of }) => seen * (lost - (of - reads - lost)) - hidden * of > TIE);
}

/**
 * How much more of a line `after` surely reads on than `before` could, in
 * points read (Standing): the most `after` stands out on for sure, less the
 * most `before` isn't surely lost on, with all of the part only a page could
 * judge (`unseen`) going to `before`. Above zero where `after` surely reads
 * on more.
 */
function surelyAhead(after: TextElementProps, before: TextElementProps, grounds: Under[], unseen: number): number {
  const hidden = Math.max(0, unseen);
  const seen = 1 - hidden;
  const surely = standings(after, grounds);
  const could = standings(before, grounds);
  const of = surely[0].of;
  const most = (counts: number[]) => Math.max(...counts);
  return seen * (most(surely.map(({ reads }) => reads)) - most(could.map(({ lost }) => of - lost))) - hidden * of;
}

/**
 * True where `after` surely reads on more of a line than `before` could,
 * whatever the part of the letters only a page could judge (`unseen`) shows:
 * even where `before` reads on all of that part and `after` on none of it,
 * and where a see-through picture under the letters shows what suits
 * `before` best. With all of the letters judged for sure, where `after`
 * reads on more of what they lie on (readShare).
 */
export function readsOnMore(after: TextElementProps, before: TextElementProps, grounds: Under[], unseen = 0): boolean {
  return surelyAhead(after, before, grounds, unseen) > TIE;
}

/**
 * True where `after` surely reads on as much of a line as `before` could,
 * the same way as readsOnMore, so a change from `before` to `after` surely
 * makes none of it harder to read. False where any of the letters lie on
 * what only a page could judge and `after` doesn't surely read on more of
 * the rest to make up for it.
 */
export function readsOnAsMuch(after: TextElementProps, before: TextElementProps, grounds: Under[], unseen = 0): boolean {
  return surelyAhead(after, before, grounds, unseen) >= -TIE;
}

/**
 * Of `colors`, the one `text` surely reads on the most of `grounds` in,
 * through its opacity and outline (readShare), the first of them where
 * several do. For a line no colour reads on all of, as one whose letters lie
 * partly on a white card and partly on a dark ground.
 */
export function mostReadable(text: TextElementProps, colors: string[], grounds: Under[]): string {
  const shares = colors.map((color) => readShare({ ...text, color, fillGradient: undefined }, grounds));
  return colors[shares.indexOf(Math.max(...shares))];
}

/**
 * True when nothing here can tell whether type reads on `grounds`, the
 * colours its letters lie on (colorsBehindWords), because the ground's
 * colour, the type's or its outline's is one that can't be read, such as a
 * colour from a variable. A picture is not one of those: the colours it can
 * show are judged as a span (Under), and one that could show anything is
 * left out of them.
 */
export function colorsUnknown(text: TextElementProps, grounds: Under[]): boolean {
  if (grounds.length === 0) return true;
  const opacity = text.opacity ?? 1;
  const paints = paintsOf(text);
  const outline = outlineOf(text);
  const standsOut = (color: string) => !!readCssColor(color) && gapOn(color, grounds, opacity) >= BIG_TYPE_GAP;
  if (paints.some(standsOut) || (outline !== null && standsOut(outline))) return false;
  return paints.some((paint) => !readCssColor(paint)) || (outline !== null && !readCssColor(outline));
}
