/**
 * How many lines a piece of generated copy sets in, and the largest size at
 * which it fits its box.
 *
 * The designs set type at the largest size that fits, so the line count has to
 * be the canvas's own, and wrapping depends on the face. "MOMMY MORNINGS" in
 * bold is 9.7 ems wide in Arial, 13 in Unbounded and 5.7 in Bebas Neue. The
 * designs used to size it by an average letter, which made it 8.7, so in Arial
 * the name came out a line longer than its box and the box cut it off.
 *
 * So the lines are measured when there is a page to measure in, with the probe
 * from textFit.ts. The store check reads the same probe, which means a design
 * that fits here passes that check. Without a page (a unit test, a script) the
 * lines are estimated from widths by kind of character.
 */

import type { TextElementProps } from '@/types/artboard';
import { faceOnItsWay, faceSpec, onFontsSettled, watchFace } from '@/lib/fontsSettled';
import { breaksAWord, measureTextHeight } from '@/lib/textFit';
import { cssFontFamily, GOOGLE_FONTS, whenBuiltInFacesDeclared } from '@/services/fontService';
import { forgetInk, inkReach, lineWidth } from './ink';
import { breaksAnywhere, onOneLine, waysToBreak } from './lineBreaks';

/** Matches TextElement: text renders at fontSize / 0.3 px. */
const DISPLAY_SCALE_FACTOR = 0.3;
/** The text box's own padding, 2px each side, as in textFit.ts. */
const BOX_PADDING = 4;

/** What decides how wide a line of copy sets. */
export interface Face {
  fontFamily: string;
  fontWeight: string;
  fontStyle?: string;
  lineHeight: number;
  /** Tracking in ems, 0 for none. */
  tracking: number;
}

/** A glyph size in artboard px as the `fontSize` a text element stores, to one decimal. */
export function storedFontSize(glyph: number): number {
  return Math.round(glyph * DISPLAY_SCALE_FACTOR * 10) / 10;
}

/** Tracking in ems as the `letterSpacing` a text element stores. */
export function storedTracking(fontSize: number, tracking: number): number {
  return Math.round(fontSize * tracking * 100) / 100;
}

// --- estimated -----------------------------------------------------------------

/** CJK, kana, Hangul, fullwidth forms and emoji: a full em each, and a line may break after any of them. */
function isWide(code: number): boolean {
  return (
    (code >= 0x1100 && code <= 0x11ff) ||
    (code >= 0x2e80 && code <= 0xa4cf) ||
    (code >= 0xac00 && code <= 0xd7af) ||
    (code >= 0xf900 && code <= 0xfaff) ||
    (code >= 0xff00 && code <= 0xff60) ||
    (code >= 0x1f000 && code <= 0x1faff) ||
    (code >= 0x20000 && code <= 0x3ffff)
  );
}

/** Thai, Lao, Khmer and Burmese are written without spaces, and a line breaks between their words. */
function isUnspaced(code: number): boolean {
  return (code >= 0x0e00 && code <= 0x0eff) || (code >= 0x1000 && code <= 0x109f) || (code >= 0x1780 && code <= 0x17ff);
}

/**
 * Rough advance of one character in ems, set bold. The numbers are Arial
 * Bold's by kind of character, rounded up a little, so that an estimate errs
 * toward smaller type and not toward a line too many.
 */
function advance(char: string): number {
  if (char === ' ' || char === '\u00a0') return 0.28;
  const code = char.codePointAt(0) ?? 0;
  if (isWide(code)) return 1;
  // The vowels of Thai and Arabic that sit over or under a letter.
  if (code >= 0x300 && /\p{Mn}/u.test(char)) return 0;
  if (".,:;!'|/\\ijl".includes(char)) return 0.3;
  if ('ftrI()[]{}-*`'.includes(char)) return 0.38;
  if ('mw'.includes(char)) return 0.88;
  if ('MW@%'.includes(char)) return 0.94;
  if (code >= 0x30 && code <= 0x39) return 0.58;
  // Capitals in any script that has them.
  if (char.toLowerCase() !== char) return 0.72;
  return 0.6;
}

/** A regular weight sets about this much narrower than a bold one. */
const REGULAR_SHARE = 0.93;

function isBold(weight: string | undefined): boolean {
  if (weight === 'bold' || weight === 'bolder') return true;
  const value = Number(weight);
  return Number.isFinite(value) && value >= 600;
}

/** The rough width of one line of `text` in ems, tracking included. */
export function roughWidth(text: string, face: Pick<Face, 'fontWeight' | 'tracking'>): number {
  const share = isBold(face.fontWeight) ? 1 : REGULAR_SHARE;
  let ems = 0;
  for (const char of text) ems += advance(char) * share + face.tracking;
  return ems;
}

/**
 * A typed line as the pieces a browser keeps whole: words, single spaces, and
 * single characters of the scripts that break anywhere. A word ends after a
 * hyphen, where a line may break too.
 */
function pieces(line: string): string[] {
  const out: string[] = [];
  let word = '';
  const flush = () => {
    if (word) out.push(word);
    word = '';
  };
  for (const char of line) {
    const code = char.codePointAt(0) ?? 0;
    if (char === ' ' || char === '\t') {
      flush();
      out.push(' ');
    } else if (isWide(code) || isUnspaced(code)) {
      flush();
      out.push(char);
    } else {
      word += char;
      if (char === '-') flush();
    }
  }
  flush();
  return out;
}

/** How copy sets in a box: the lines it takes, and whether a word had to be broken to fit. */
interface Setting {
  lines: number;
  broken: boolean;
}

/** Lines by first fit, the way a browser wraps, from rough widths. */
function estimatedSetting(content: string, glyph: number, width: number, face: Face): Setting {
  const room = width - BOX_PADDING;
  let lines = 0;
  let broken = false;
  for (const typed of content.split('\n')) {
    lines += 1;
    let used = 0;
    let gap = 0;
    for (const piece of pieces(typed)) {
      const wide = roughWidth(piece, face) * glyph;
      if (piece === ' ') {
        // A space at the end of a line hangs past it and takes no room.
        gap += wide;
        continue;
      }
      if (used > 0 && used + gap + wide > room) {
        lines += 1;
        used = 0;
      } else if (used > 0) {
        used += gap;
      }
      gap = 0;
      if (wide > room && room > 0) {
        // Too wide for a line of its own, so the canvas breaks inside it.
        broken = true;
        const more = Math.ceil(wide / room) - 1;
        lines += more;
        used = wide - more * room;
      } else {
        used += wide;
      }
    }
  }
  return { lines, broken };
}

/**
 * The height a text layer needs to show all of its lines, in board pixels,
 * estimated. For where there is no page to measure in: the store check uses it
 * there, so it and the designs count lines the same way with or without one.
 */
export function estimatedHeight(
  text: Pick<
    TextElementProps,
    'content' | 'size' | 'scale' | 'fontSize' | 'fontFamily' | 'fontWeight' | 'fontStyle' | 'lineHeight' | 'letterSpacing'
  >
): number {
  const glyph = text.fontSize / DISPLAY_SCALE_FACTOR;
  const width = text.size.width * (text.scale || 1);
  if (!(width > BOX_PADDING) || !(glyph > 0)) return 0;
  const face = faceOf(text);
  return linesHeight(estimatedSetting(text.content, glyph, width, face).lines, glyph, face.lineHeight);
}

/** The width of the longest line typed in `content`, in ems. */
export function longestLine(content: string, face: Face): number {
  return Math.max(...content.split('\n').map((line) => lineWidth(line, face) ?? roughWidth(line, face)));
}

/** The face a text layer is set in, read back from what it stores. */
export function faceOf(
  text: Pick<TextElementProps, 'fontSize' | 'fontFamily' | 'fontWeight' | 'fontStyle' | 'lineHeight' | 'letterSpacing'>
): Face {
  return {
    fontFamily: text.fontFamily,
    fontWeight: text.fontWeight ?? '400',
    fontStyle: text.fontStyle,
    lineHeight: text.lineHeight || 1.2,
    // Stored in the units of fontSize, so their ratio is the tracking in ems.
    tracking: (text.letterSpacing ?? 0) / text.fontSize,
  };
}

/** The pieces of copy that a line is never broken inside, wherever a box wraps it. */
export function unbreakable(content: string): string[] {
  return content.split('\n').flatMap(pieces).filter((piece) => piece !== ' ');
}

// --- measured ------------------------------------------------------------------

const probed = new Map<string, Setting>();

// Measured against a fallback face, a line breaks somewhere else. Forget every
// measurement once a font arrives. This listener is added when the module
// loads, ahead of any component's, so a design rebuilt at the same moment
// measures again.
onFontsSettled(() => probed.clear());

/** How the canvas sets `content`, or null where there is no page to measure in. */
function probedSetting(content: string, fontSize: number, width: number, face: Face): Setting | null {
  if (typeof document === 'undefined') return null;
  const key = [
    content,
    face.fontFamily,
    face.fontWeight,
    face.fontStyle ?? '',
    fontSize,
    face.lineHeight,
    face.tracking,
    width,
  ].join('\u0000');
  const known = probed.get(key);
  if (known) return known;
  const probe: Pick<
    TextElementProps,
    'size' | 'scale' | 'fontSize' | 'fontFamily' | 'fontWeight' | 'fontStyle' | 'lineHeight' | 'letterSpacing'
  > = {
    size: { width, height: 0 },
    scale: 1,
    fontSize,
    fontFamily: face.fontFamily,
    fontWeight: face.fontWeight,
    fontStyle: face.fontStyle,
    lineHeight: face.lineHeight,
    letterSpacing: storedTracking(fontSize, face.tracking),
  };
  const height = measureTextHeight(probe, content);
  if (!(height > 0)) return null;
  const lines = Math.max(1, Math.round((height - BOX_PADDING) / ((fontSize / DISPLAY_SCALE_FACTOR) * face.lineHeight)));
  // Copy that runs to no more lines than were typed has every word on one.
  const setting = { lines, broken: lines > content.split('\n').length && breaksAWord(probe, content) };
  // A design is rebuilt on every keystroke in the name field, and each is a new key.
  if (probed.size > 4000) probed.clear();
  probed.set(key, setting);
  return setting;
}

/**
 * How far a text layer's letters go out over its first line or under its last
 * one, whichever is more, in board pixels. The box cuts them off there unless
 * it is that much taller at both ends.
 */
export function tailsOf(
  text: Pick<TextElementProps, 'content' | 'fontSize' | 'fontFamily' | 'fontWeight' | 'fontStyle' | 'lineHeight' | 'letterSpacing'>
): number {
  return (inkReach(text.content, faceOf(text)).tall * text.fontSize) / DISPLAY_SCALE_FACTOR;
}

/** How a text layer `width` wide sets `content`, its type `fontSize` as a text element stores it. */
function settingIn(content: string, fontSize: number, width: number, face: Face): Setting {
  const setting = probedSetting(content, fontSize, width, face);
  if (setting) return setting;
  // The tracking as it is stored too, so the store check counts the same lines.
  const stored = { ...face, tracking: storedTracking(fontSize, face.tracking) / fontSize };
  return estimatedSetting(content, fontSize / DISPLAY_SCALE_FACTOR, width, stored);
}

/** The room copy needs past the two ends of its lines for letters that lean out, in artboard px. */
function leanOf(content: string, glyph: number, face: Face): number {
  // Centred copy has half of what is left over at each end of a line.
  return 2 * Math.max(0, inkReach(content, face).wide * glyph - BOX_PADDING / 2);
}

/**
 * How `content` sets at `glyph` px in a box `width` wide, with every letter
 * inside it. Both are rounded the way a text element stores them, so what is
 * measured is what gets drawn. The box is rounded before the lean is taken off
 * it, so that a column and the layer that was built in it, which is a whole
 * number wide, measure the same.
 */
function settingAt(content: string, glyph: number, width: number, face: Face): Setting {
  return settingIn(content, storedFontSize(glyph), Math.round(width) - Math.ceil(leanOf(content, glyph, face)), face);
}

/** How many lines a box this wide sets copy in. */
export function linesIn(content: string, glyph: number, width: number, face: Face): number {
  return settingAt(content, glyph, width, face).lines;
}

/**
 * Copy broken anew where it reads best, into the lines a box this wide sets it
 * in at this size. A box wraps copy as late as it can, and that leaves the
 * last word or two on a line of their own.
 *
 * `most` is how many lines the box has. A translation that needs more is
 * shrunk to the box when it is drawn, and the shorter its longest line, the
 * less it has to shrink.
 */
export function evenLines(content: string, glyph: number, width: number, face: Face, most: number): string {
  const line = onOneLine(content);
  if (breaksAnywhere(content)) return line;
  const set = settingAt(line, glyph, width, face);
  const lines = Math.min(set.lines, most);
  if (set.broken || lines < 2) return line;
  const ways = waysToBreak(content, lines, (one) => roughWidth(one, face));
  if (ways.length === 0) return line;
  const narrowest = ways.reduce((a, b) => (b.longest < a.longest ? b : a));
  if (set.lines > most) return narrowest.content;
  // Those widths are rough, so the ways that read best are tried in the box.
  const fits = [...ways.slice(0, 3), narrowest].find((way) => settingAt(way.content, glyph, width, face).lines === lines);
  return fits?.content ?? line;
}

/** What says how a text layer's copy sets: its words, its box and its type. */
type SetText = Pick<
  TextElementProps,
  'content' | 'size' | 'fontSize' | 'fontFamily' | 'fontWeight' | 'fontStyle' | 'lineHeight' | 'letterSpacing'
>;

/**
 * How much of its box a text layer's copy takes across: the narrowest box that
 * sets it in the lines it has now, the room its letters need at the ends, and
 * a tenth of an em more, because another browser can set the same line a hair
 * wider.
 */
export function takenWidth(text: SetText): number {
  const { width } = text.size;
  const glyph = text.fontSize / DISPLAY_SCALE_FACTOR;
  const face = faceOf(text);
  const now = settingIn(text.content, text.fontSize, width, face);
  if (now.broken) return width;
  let tooNarrow = 0;
  let enough = width;
  while (enough - tooNarrow > width * 0.001) {
    const middle = (tooNarrow + enough) / 2;
    const set = settingIn(text.content, text.fontSize, middle, face);
    if (set.broken || set.lines > now.lines) tooNarrow = middle;
    else enough = middle;
  }
  return Math.min(width, enough + leanOf(text.content, glyph, face) + glyph * 0.1);
}

/** True when copy reads from right to left, which dir="auto" decides by its first letter. */
export function readsRightToLeft(content: string): boolean {
  const first = /\p{L}/u.exec(content)?.[0];
  return !!first && /[\u{0590}-\u{08FF}\u{FB1D}-\u{FDFF}\u{FE70}-\u{FEFF}]/u.test(first);
}

/**
 * The part of a text layer's box its words are drawn in, in the box's own px:
 * across, as much as its lines take (takenWidth), at the side its alignment
 * sets them, the side a line starts at unless it is centred or set to end;
 * down, its lines in the middle of the box, which cuts off any that go past
 * it (TextElement). The rest of the box is empty.
 */
export function wordsArea(text: SetText & Pick<TextElementProps, 'textAlign'>): { x: number; y: number; width: number; height: number } {
  const { width, height } = text.size;
  const face = faceOf(text);
  const across = Math.min(width, takenWidth(text));
  const { lines } = settingIn(text.content, text.fontSize, width, face);
  const down = Math.min(height, linesHeight(lines, text.fontSize / DISPLAY_SCALE_FACTOR, face.lineHeight));
  const atEnd = (text.textAlign === 'right') !== readsRightToLeft(text.content);
  const x = text.textAlign === 'center' ? (width - across) / 2 : atEnd ? width - across : 0;
  return { x, y: (height - down) / 2, width: across, height: down };
}

/** True when a text layer's box shows all of its copy with no word broken over two lines. */
export function showsWhole(text: SetText): boolean {
  const face = faceOf(text);
  const { lines, broken } = settingIn(text.content, text.fontSize, text.size.width, face);
  // Two pixels over is what a browser's own rounding comes to.
  return !broken && linesHeight(lines, text.fontSize / DISPLAY_SCALE_FACTOR, face.lineHeight) <= text.size.height + 2;
}

// --- faces on their way ----------------------------------------------------------

type NamedFace = Pick<Face, 'fontFamily' | 'fontWeight' | 'fontStyle'>;

/** A face, and the words it has to be there for: a family comes in one file per script. */
export interface WantedFace {
  face: NamedFace;
  text: string;
}

/** The CSS font shorthand that asks the page for a face. */
function fontSpec(face: NamedFace): string {
  return faceSpec(face, cssFontFamily(face.fontFamily));
}

/** The built-in families the Google Fonts stylesheet declares (preloadGoogleFonts). */
const FROM_STYLESHEET = new Set(GOOGLE_FONTS.map((font) => font.family));

/**
 * Null unless one of `families` comes from a stylesheet that is still on its
 * way, else what settles once it is in. Until then the page has no rule for the
 * family, and calls it ready.
 */
function stylesheetPending(families: string[]): Promise<void> | null {
  return families.some((family) => FROM_STYLESHEET.has(family)) ? whenBuiltInFacesDeclared() : null;
}

/** Faces that timed out once. Offline they never arrive, and the fallback is what the canvas draws. */
const gaveUp = new Set<string>();

/**
 * True while one of `faces` has been measured in and has not arrived, so the
 * measurement was taken in its fallback.
 */
export function facesOnTheirWay(faces: NamedFace[]): boolean {
  if (stylesheetPending(faces.map((face) => face.fontFamily))) return true;
  return faces.some((face) => faceOnItsWay(fontSpec(face)));
}

/**
 * Null when the page already has every face that is `wanted`, else a promise
 * that settles once it does.
 *
 * Type measured before its face arrives is measured in the fallback, and the
 * real face then wraps it somewhere else. So a design that is going into the
 * project is built after this. The wait ends after `timeoutMs` whatever
 * happened, because a design fitted in the fallback is better than none, and a
 * face that failed once is not waited for again.
 */
export function facesPending(wanted: WantedFace[], timeoutMs = 3000): Promise<void> | null {
  const faces = wanted
    .map(({ face, text }) => ({ family: face.fontFamily, spec: fontSpec(face), text }))
    .filter(({ spec }) => !gaveUp.has(spec));
  const ask = () => faces.flatMap(({ spec, text }) => watchFace(spec, text) ?? []);
  const stylesheet = stylesheetPending(faces.map(({ family }) => family));
  if (!stylesheet && ask().length === 0) return null;
  const arrived = Promise.resolve(stylesheet).then(() => Promise.all(ask()));
  const timeout = new Promise<void>((resolve) => {
    setTimeout(() => {
      for (const { family, spec } of faces) if (stylesheetPending([family]) || faceOnItsWay(spec)) gaveUp.add(spec);
      resolve();
    }, timeoutMs);
  });
  // The promise can settle before the listeners are told, so the measurements
  // taken in the fallback are dropped here as well.
  return Promise.race([arrived, timeout]).then(() => {
    probed.clear();
    forgetInk();
  });
}

// --- fitting -------------------------------------------------------------------

export interface GlyphFit {
  /** In artboard px, and a size a text element can store. */
  glyph: number;
  lines: number;
  fits: boolean;
  /** The height its lines take, as a multiple of the glyph. */
  ems: number;
  /** How far its tails and accents go out over the first line or under the last one, whichever is more, in artboard px. */
  tails: number;
}

/** A piece of copy and the face it is set in. */
export interface SetCopy {
  content: string;
  face: Face;
}

/** The height `lines` of type take in a text box, its padding included. */
export function linesHeight(lines: number, glyph: number, lineHeight: number): number {
  return lines * glyph * lineHeight + BOX_PADDING;
}

/**
 * The largest glyph, in artboard px, at which `content` sets whole in the box:
 * in `maxLines` lines at most, inside its height, with no word broken. The
 * tails of its letters may go out of that height, as far as `room`. Never
 * below `min`. When not even `min` fits, `fits` is false and the size and the
 * lines are those at `min`, for the caller to drop the copy or try it another
 * way.
 *
 * `others` are the same copy in other languages, each in the face it is drawn
 * in there. They share the box, so the size is then the largest at which every
 * one of them fits, and the lines and the heights are the most any of them
 * takes.
 */
export function fitGlyph(
  content: string,
  box: { width: number; height: number; room?: number },
  opts: { max: number; min: number; maxLines: number; face: Face; others?: SetCopy[] }
): GlyphFit {
  const copies = [{ content, face: opts.face }, ...(opts.others ?? [])];
  const room = Math.max(box.room ?? 0, box.height);
  // The sizes a text element can store, largest first, 5% apart, ending on
  // the smallest allowed. That one is rounded up so it never stores below it.
  // The small amount taken off first keeps a float that is a hair over a
  // whole tenth from being rounded up a whole step.
  const smallest = Math.ceil(opts.min * DISPLAY_SCALE_FACTOR * 10 - 1e-6) / 10 / DISPLAY_SCALE_FACTOR;
  const sizes: number[] = [];
  for (let glyph = Math.max(opts.max, smallest); glyph > smallest && sizes.length < 80; glyph *= 0.95) {
    const size = storedFontSize(glyph) / DISPLAY_SCALE_FACTOR;
    if (size > smallest && size !== sizes[sizes.length - 1]) sizes.push(size);
  }
  sizes.push(smallest);

  const at = (glyph: number): GlyphFit => {
    let lines = 0;
    let ems = 0;
    let whole = 0;
    let fits = true;
    for (const { content: one, face } of copies) {
      const set = settingAt(one, glyph, box.width, face);
      // A line break the writer typed is a line whatever the size, so the
      // limit can never be below the number of them.
      const maxLines = Math.max(opts.maxLines, one.split('\n').length);
      const height = linesHeight(set.lines, glyph, face.lineHeight);
      const reach = inkReach(one, face).tall;
      if (set.broken || set.lines > maxLines || height > box.height || height + 2 * reach * glyph > room) fits = false;
      // One that does not fit settles it, but the smallest size is measured out.
      if (!fits && glyph > smallest) break;
      lines = Math.max(lines, set.lines);
      ems = Math.max(ems, set.lines * face.lineHeight);
      whole = Math.max(whole, set.lines * face.lineHeight + 2 * reach);
    }
    return { glyph, lines, fits, ems, tails: ((whole - ems) / 2) * glyph };
  };
  // Smaller type never takes more lines, so the largest size that fits is
  // found by halving, in a handful of measurements.
  let low = 0;
  let high = sizes.length - 1;
  const last = at(sizes[high]);
  if (!last.fits) return last;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (at(sizes[middle]).fits) high = middle;
    else low = middle + 1;
  }
  return at(sizes[low]);
}
