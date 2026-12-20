/**
 * How far the letters of a piece of copy reach out of the lines they are set
 * in, how far apart those lines have to be, and how wide they are.
 *
 * A text layer cuts off whatever goes over the top or under the bottom of its
 * box (textClip in textLean.ts), and a box as tall as its lines does not hold
 * every face. The name is set in lines of 1.08 ems, and in Pacifico the "g" of
 * "Yoga" hangs a third of an em under its line, so the name lost the tails of
 * its letters. On two lines those tails run into the letters under them, and
 * in any face a tail can touch the accent of an "É". The last letter of a line
 * can lean out past the end of it too, which takes room from what stands
 * beside it, and Safari before 16 cuts it off there.
 *
 * It is measured on a canvas: the page tells where a line's box is and not
 * where its ink is. Without a page (a unit test, a script) nothing reaches
 * out, which is right for most faces.
 */

import { faceSpec, onFontsSettled, watchFace } from '@/lib/fontsSettled';
import { cssFontFamily } from '@/services/fontService';
import type { Face } from './typeFit';

/** How far letters go past the left and the right of their line, in ems. */
export interface InkSides {
  left: number;
  right: number;
}

export interface InkReach {
  /**
   * Over the first line or under the last one, whichever is more, in ems. Copy
   * stands in the middle of its box, so the box needs this much at both ends.
   * The box can wrap a line that was typed, and any word of it can then come
   * first or last, so all of that line counts.
   */
  tall: number;
  /** Past the start or the end of a line, whichever is more, in ems. */
  wide: number;
}

const NONE: InkReach = { tall: 0, wide: 0 };
/** The type is measured this big, in px, so that a browser's rounding does not show. */
const MEASURED_AT = 200;
/** The space between the tails of one line and the tops of the next, in ems. */
const APART = 0.03;
/** Added to what hangs out of a line, in ems: another browser can draw the same letter a little longer. */
const SPARE = 0.02;

const reaches = new Map<string, InkReach>();
const spacings = new Map<string, number>();
const widths = new Map<string, number>();
const sides = new Map<string, InkSides>();

/** Forget every measurement, for when a face has arrived that some were taken without. */
export function forgetInk(): void {
  reaches.clear();
  spacings.clear();
  widths.clear();
  sides.clear();
}
onFontsSettled(forgetInk);

/** `letterSpacing` is Chromium's and Firefox's. Safari has no such setting here. */
type Pen = CanvasRenderingContext2D & { letterSpacing?: string };
let pen: Pen | null | undefined;

/** Read back from a text layer, the tracking is a hair off what it was set to. */
const trackingOf = (face: Face) => Math.round(face.tracking * 1000) / 1000;

function keyOf(content: string, face: Face): string {
  return [content, face.fontFamily, face.fontWeight, face.fontStyle ?? '', face.lineHeight, trackingOf(face)].join('\u0000');
}

/** A canvas set to write in `face`, or null where there is no page. */
function penFor(content: string, face: Face): Pen | null {
  if (typeof document === 'undefined') return null;
  pen ??= document.createElement('canvas').getContext('2d');
  if (!pen) return null;
  const family = cssFontFamily(face.fontFamily) || 'Arial';
  watchFace(faceSpec(face, family), content);
  // A shorthand the canvas cannot read is ignored, and the last one stays.
  pen.font = `${MEASURED_AT}px Arial`;
  pen.font = faceSpec(face, family, MEASURED_AT);
  // Tracked type is drawn without the joined forms a script face has for some
  // letters, and those end in another place, so it is measured tracked too.
  if (pen.letterSpacing !== undefined) pen.letterSpacing = `${trackingOf(face) * MEASURED_AT}px`;
  return pen;
}

/** How far the letters of `content` go out of their lines. */
export function inkReach(content: string, face: Face): InkReach {
  const key = keyOf(content, face);
  const known = reaches.get(key);
  if (known) return known;
  const pen = penFor(content, face);
  if (!pen) return NONE;
  const typed = content.split('\n').filter((one) => one.trim());
  const first = pen.measureText(typed[0] ?? '');
  const last = pen.measureText(typed[typed.length - 1] ?? '');
  const rise = first.fontBoundingBoxAscent;
  const fall = first.fontBoundingBoxDescent;
  // Where the letters stand in a line: the face's own height is centred in it.
  const line = face.lineHeight * MEASURED_AT;
  const base = (line - rise - fall) / 2 + rise;
  const tall = Math.max(first.actualBoundingBoxAscent - base, last.actualBoundingBoxDescent - (line - base)) / MEASURED_AT;
  // Any word can be the first or the last on its line. The tracking comes
  // after every letter, so a tight one takes room from the last letter too.
  const untracked = pen.letterSpacing === undefined ? trackingOf(face) * MEASURED_AT : 0;
  const wide = content.split(/\s+/).filter(Boolean).map((word) => {
    const ink = pen.measureText(word);
    return Math.max(ink.actualBoundingBoxLeft, ink.actualBoundingBoxRight - ink.width - untracked) / MEASURED_AT;
  });
  const reach = { tall: tall > 0 ? tall + SPARE : 0, wide: Math.max(0, ...wide) };
  if (reaches.size > 2000) reaches.clear();
  reaches.set(key, reach);
  return reach;
}

/**
 * The face with its lines as far apart as the letters of `content` need, which
 * for most copy is how far apart they were. The lines are the ones typed in
 * the copy. With `wraps` the box makes them, and any word can come under any
 * other.
 */
export function linesApart(content: string, face: Face, wraps = false): Face {
  const lines = wraps ? [content.replace(/\s+/g, ' ')] : content.split('\n').filter((line) => line.trim());
  if (lines.length === 0 || (lines.length < 2 && !wraps)) return face;
  const key = keyOf(lines.join('\n'), face);
  let needed = spacings.get(key);
  if (needed === undefined) {
    const pen = penFor(content, face);
    if (!pen) return face;
    const ink = lines.map((line) => pen.measureText(line));
    const under = wraps ? ink : ink.slice(1);
    const reach = under.map((line, index) => line.actualBoundingBoxAscent + ink[index].actualBoundingBoxDescent);
    needed = Math.ceil((Math.max(...reach) / MEASURED_AT + APART) * 100) / 100;
    if (spacings.size > 2000) spacings.clear();
    spacings.set(key, needed);
  }
  return needed > face.lineHeight ? { ...face, lineHeight: needed } : face;
}

/** How wide one line of copy sets, in ems, or null where there is no page. */
export function lineWidth(line: string, face: Face): number | null {
  const key = keyOf(line, face);
  const known = widths.get(key);
  if (known !== undefined) return known;
  const pen = penFor(line, face);
  if (!pen) return null;
  const untracked = pen.letterSpacing === undefined ? trackingOf(face) * [...line].length : 0;
  const width = pen.measureText(line).width / MEASURED_AT + untracked;
  if (widths.size > 4000) widths.clear();
  widths.set(key, width);
  return width;
}

/** Type is drawn this big to find its ink, in px. */
const DRAWN_AT = 100;
let sheet: CanvasRenderingContext2D | null | undefined;

/**
 * How far the letters of `content` go past the left and the right of the
 * lines they are set in, or null where there is no page. Any word can start
 * or end a line, so the most any of them goes counts.
 *
 * The words are drawn and their pixels read. WebKit measures a face that has
 * no italic of its own without the slant it draws it with, so a measurement
 * would put the top of a slanted "l" inside its line when it is well past it.
 */
export function inkPastSides(content: string, face: Face): InkSides | null {
  return inkPast(content.split(/\s+/).filter(Boolean), face, 'words');
}

/**
 * The same for copy whose lines are known (linesOf): how far the letters go
 * past the start and the end of each line as it is set, line by line. A "j"
 * in the middle of a line hooks back over the space before it, not out of
 * the line.
 */
export function inkPastLines(lines: readonly string[], face: Face): InkSides[] | null {
  const out: InkSides[] = [];
  for (const line of lines) {
    const ink = inkPast([line.trim()], face, 'lines');
    if (!ink) return null;
    out.push(ink);
  }
  return out;
}

function inkPast(pieces: string[], face: Face, kind: 'words' | 'lines'): InkSides | null {
  const key = keyOf(`${kind}\u0001${pieces.join('\n')}`, face);
  const known = sides.get(key);
  if (known) return known;
  if (typeof document === 'undefined') return null;
  sheet ??= document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  if (!sheet) return null;
  const family = cssFontFamily(face.fontFamily) || 'Arial';
  watchFace(faceSpec(face, family), pieces.join(' '));
  const past: InkSides = { left: 0, right: 0 };
  for (const piece of new Set(pieces)) {
    const ink = drawnInk(sheet, piece, face, family);
    past.left = Math.max(past.left, ink.left);
    past.right = Math.max(past.right, ink.right);
  }
  if (sides.size > 2000) sides.clear();
  sides.set(key, past);
  return past;
}

/** Where the ink of one word is, drawn on `sheet`: how far it goes before its start and after its end, in ems. */
function drawnInk(sheet: CanvasRenderingContext2D, word: string, face: Face, family: string): InkSides {
  const pen = sheet as Pen;
  const set = () => {
    // A shorthand the canvas cannot read is ignored, and the last one stays.
    pen.font = `${DRAWN_AT}px Arial`;
    pen.font = faceSpec(face, family, DRAWN_AT);
    if (pen.letterSpacing !== undefined) pen.letterSpacing = `${trackingOf(face) * DRAWN_AT}px`;
  };
  set();
  const width = pen.measureText(word).width;
  // Safari's canvas sets no tracking, and on the page a line ends a step of it after its last letter.
  const untracked = pen.letterSpacing === undefined ? trackingOf(face) * DRAWN_AT : 0;
  // An em of room at each side, and the baseline two ems down: no letter gets further.
  const room = DRAWN_AT;
  pen.canvas.width = Math.ceil(width + 2 * room);
  pen.canvas.height = 3 * DRAWN_AT;
  set();
  pen.fillStyle = '#000';
  pen.fillText(word, room, 2 * DRAWN_AT);
  const { data } = pen.getImageData(0, 0, pen.canvas.width, pen.canvas.height);
  const across = pen.canvas.width;
  let first = Infinity;
  let last = -Infinity;
  for (let at = 3; at < data.length; at += 4) {
    if (data[at] === 0) continue;
    const x = ((at - 3) / 4) % across;
    if (x < first) first = x;
    if (x > last) last = x;
  }
  if (first > last) return { left: 0, right: 0 };
  return { left: Math.max(0, room - first) / DRAWN_AT, right: Math.max(0, last + 1 - room - width - untracked) / DRAWN_AT };
}
