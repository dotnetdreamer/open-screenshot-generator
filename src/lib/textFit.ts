// How tall a text box has to be to show its text.
//
// Text elements clip at the top and the bottom (textLean.ts), and the box does
// not follow the text on its own. That is fine for a template, whose boxes
// were authored to fit, but it means a line break someone types can vanish. Every place a user edits text content asks this what the box needs
// and grows it in the SAME update, so the fix is one history entry with the
// edit rather than a second one that lands after it.
//
// Measured, not estimated: wrapping depends on the loaded face, the tracking
// and the weight. A probe node carrying TextElement's exact render CSS is the
// only thing that agrees with what the canvas will do.

import type { TextElementProps } from '@/types/artboard';
import { faceSpec, onFontsSettled, watchFace } from '@/lib/fontsSettled';
import { cssFontFamily } from '@/services/fontService';

/** Matches TextElement: text renders at fontSize / 0.3 and ignores scale. */
const DISPLAY_SCALE_FACTOR = 0.3;

/** The box's own padding: 2px each side. */
const PADDING = 4;

/** Guards against a runaway box if something feeds in absurd content. */
const MAX_HEIGHT = 20000;

function probeNode(): HTMLDivElement {
  const id = 'text-fit-probe';
  const existing = document.getElementById(id) as HTMLDivElement | null;
  if (existing) return existing;
  const node = document.createElement('div');
  node.id = id;
  node.setAttribute('aria-hidden', 'true');
  // Off-screen rather than display:none, which would not lay text out at all.
  node.style.cssText =
    'position:fixed;left:-99999px;top:0;visibility:hidden;pointer-events:none;contain:layout style;';
  document.body.appendChild(node);
  return node;
}

/** What decides how a text element sets its copy. */
type Type = Pick<
  TextElementProps,
  'size' | 'scale' | 'fontSize' | 'fontFamily' | 'fontWeight' | 'fontStyle' | 'lineHeight' | 'letterSpacing'
>;

/** The probe as wide as this element's lines and in its type, or null when it cannot measure (no DOM, zero-width box). */
function probeFor(element: Type, content: string): HTMLDivElement | null {
  if (typeof document === 'undefined') return null;
  const innerWidth = element.size.width * (element.scale || 1) - PADDING;
  if (!(innerWidth > 0)) return null;

  const node = probeNode();
  node.style.width = `${innerWidth}px`;
  // Quoted the way TextElement quotes it. A bare `Baloo 2` is not a legal
  // value, the browser drops it, and the probe would go on measuring in
  // whatever face it was last given.
  const family = cssFontFamily(element.fontFamily) || 'Arial';
  node.style.fontFamily = family;
  // Measured in the fallback while the face is on its way. Whoever keeps this
  // measurement hears when the face arrives (onFontsSettled) and measures again.
  watchFace(faceSpec(element, family), content);
  node.style.fontSize = `${element.fontSize / DISPLAY_SCALE_FACTOR}px`;
  node.style.lineHeight = String(element.lineHeight || 1.2);
  node.style.letterSpacing =
    typeof element.letterSpacing === 'number' && element.letterSpacing !== 0
      ? `${element.letterSpacing / DISPLAY_SCALE_FACTOR}px`
      : 'normal';
  node.style.fontWeight = String(element.fontWeight || 'normal');
  node.style.fontStyle = element.fontStyle || 'normal';
  node.style.whiteSpace = 'pre-wrap';
  return node;
}

/**
 * The height `content` needs in this element's box, in element units (the same
 * units as `element.size.height`, i.e. before `scale`).
 * Returns 0 when it cannot be measured (no DOM, zero-width box).
 */
export function measureTextHeight(element: Type, content: string): number {
  const node = probeFor(element, content);
  if (!node) return 0;
  node.style.wordBreak = 'break-word';
  // A trailing newline has no line box of its own unless something follows it,
  // and a user who just pressed Enter is expecting room for that line.
  node.textContent = content.endsWith('\n') ? `${content}\u200b` : content;

  const height = node.offsetHeight;
  node.textContent = '';
  return (height + PADDING) / (element.scale || 1);
}

/**
 * A line as the page sets it: its words, without the spaces at its ends, how
 * wide they are in px, and how far spaces typed before them push them in from
 * the start of a line, which aligned left is the box's left side.
 */
export interface SetLine {
  text: string;
  width: number;
  indent: number;
}

const setLines = new Map<string, SetLine[]>();
// Set in a fallback face, the lines break somewhere else.
onFontsSettled(() => setLines.clear());

/**
 * The lines a text element sets `content` in, as the page breaks them, how
 * wide each one is from its first letter to its last, and how far in its
 * first letter starts. Null where it cannot measure (no DOM, zero-width box).
 */
export function linesOf(element: Type, content: string): SetLine[] | null {
  const key = [
    content,
    element.size.width * (element.scale || 1),
    element.fontSize,
    element.fontFamily,
    element.fontWeight ?? '',
    element.fontStyle ?? '',
    element.lineHeight ?? '',
    element.letterSpacing ?? '',
  ].join('\u0000');
  const known = setLines.get(key);
  if (known) return known;
  const node = probeFor(element, content);
  if (!node) return null;
  node.style.wordBreak = 'break-word';
  node.textContent = content;
  const text = node.firstChild;
  if (!text || typeof getComputedStyle !== 'function') {
    node.textContent = '';
    return content.trim() ? null : [];
  }
  const set: SetLine[] = [];
  const range = document.createRange();
  // A letter more than half a line under the one before it is on the next line.
  const step = (parseFloat(getComputedStyle(node).lineHeight) || element.fontSize / DISPLAY_SCALE_FACTOR) / 2;
  let line = '';
  // Where the range's letters are drawn. Safari also gives a range that
  // starts right after a line break an empty box at the end of the line
  // before, so only boxes with some width count.
  const drawn = () => {
    const boxes = typeof range.getClientRects === 'function' ? Array.from(range.getClientRects()).filter((box) => box.width > 0) : [];
    if (boxes.length === 0) return range.getBoundingClientRect();
    const left = Math.min(...boxes.map((box) => box.left));
    return { top: Math.min(...boxes.map((box) => box.top)), left, width: Math.max(...boxes.map((box) => box.right)) - left };
  };
  // The probe sets every line from its left side.
  const start = node.getBoundingClientRect().left;
  // Where the letters of the line start and end in `content`.
  let first = -1;
  let last = -1;
  const done = () => {
    if (first >= 0) {
      range.setStart(text, first);
      range.setEnd(text, last);
      const { left, width } = drawn();
      set.push({ text: line.trim(), width, indent: Math.max(0, left - start) });
    }
    line = '';
    first = -1;
  };
  let top = -Infinity;
  let at = 0;
  for (const char of content) {
    const start = at;
    at += char.length;
    if (char === '\n') {
      done();
      top = -Infinity;
      continue;
    }
    // A space at the end of a line can hang past it, so only a letter says where one starts.
    if (!/\s/.test(char)) {
      range.setStart(text, start);
      range.setEnd(text, at);
      const { top: now } = drawn();
      if (now > top + step) {
        done();
        top = now;
      }
      if (first < 0) first = start;
      last = at;
    }
    line += char;
  }
  done();
  node.textContent = '';
  if (setLines.size > 2000) setLines.clear();
  setLines.set(key, set);
  return set;
}

/** The spaces a line can break at. A no-break one ties two words into one. */
const SPACES = /[^\S\u00a0\u202f]+/;

/**
 * True when a word is wider than this element's box, which then breaks it in
 * the middle. What counts as a word is up to the browser: it can also start a
 * line after a hyphen, and between any two characters of Japanese.
 */
export function breaksAWord(element: Type, content: string): boolean {
  const node = probeFor(element, content);
  if (!node) return false;
  // Every word on a line of its own, where one that is too wide sticks out.
  node.style.wordBreak = 'normal';
  node.textContent = content.split(SPACES).join('\n');
  const words = document.createRange();
  words.selectNodeContents(node);
  // Both as the page shows them, and browsers lay text out in 64ths of a pixel.
  const out = words.getBoundingClientRect().width - node.getBoundingClientRect().width;
  node.textContent = '';
  return out > 1 / 64;
}

/**
 * The box `content` needs, or null when the current one is already big enough.
 *
 * Grows only. A box someone deliberately made roomy stays roomy, and text that
 * got shorter keeps its layout instead of jumping.
 *
 * The extra height is split above and below, because TextElement centres text
 * in its box: growing downwards alone would slide a headline down the artboard
 * every time a line was added to it.
 */
export function fitTextBox(
  element: TextElementProps,
  content: string
): { size: { width: number; height: number }; position: { x: number; y: number } } | null {
  const needed = measureTextHeight(element, content);
  // 1px of slack: sub-pixel rounding should not resize anything.
  if (!needed || needed <= element.size.height + 1) return null;

  const height = Math.min(MAX_HEIGHT, Math.ceil(needed));
  const grown = (height - element.size.height) * (element.scale || 1);
  return {
    size: { width: element.size.width, height },
    position: {
      x: element.position.x,
      y: Math.max(0, element.position.y - grown / 2),
    },
  };
}
