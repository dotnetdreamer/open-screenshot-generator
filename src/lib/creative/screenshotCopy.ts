/**
 * The copy a screenshot is built around, read back as whole phrases: its
 * headline, and the line that explains it.
 *
 * A headline is often several layers, a word or two to each, in sizes and
 * colours of their own: "Turn" / "Your Life" / "into a" / "Game". The biggest
 * layers alone read "Turn Game". So the layers are put back together by where
 * they stand: the lines as big as the biggest one, the small words set in
 * among them, and the words the sentence runs on with.
 *
 * The places are worked out from the boxes and rough letter widths, so this
 * needs no page. It can still be wrong about a layout it has never seen, and
 * the words can be edited on the art like any others.
 */

import type { ArtboardState, TextElementProps } from '@/types/artboard';
import { boundsOf, layerUnder } from './bounds';
import { breaksStoreRules, isShortPhrase } from './check';
import { onOneLine } from './lineBreaks';
import { estimatedHeight, roughWidth } from './typeFit';

type Screenshot = Pick<ArtboardState, 'elements' | 'size'>;

export interface Phrase {
  content: string;
  /** The layer whose type it takes: the biggest one in the face most of its letters wear. */
  lead: TextElementProps;
  /** Every layer it was read from. */
  parts: TextElementProps[];
  /** The colours it is set in, the one most of its letters wear first. */
  colors: string[];
  /** The same phrase with other words on its layers, which is how a translation is read. */
  join: (words: (part: TextElementProps) => string) => string;
}

/** A text layer and where its lines stand, which is less than its box when the box has room to spare. */
interface Piece {
  el: TextElementProps;
  /** The size of its type in artboard pixels, as the canvas draws it. */
  glyph: number;
  top: number;
  bottom: number;
  left: number;
  right: number;
}

/** Scripts written without spaces, where a word cannot be counted by them. */
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/gu;
/** A phrase that ends on one of these was cut short: the rest of it is a picture, or another layer. */
const UNFINISHED = /(?:^|\s)(?:an?|the|your|my|our|their|its|and|or|of)$/i;
/** Small print, which explains nothing about the app. */
const SMALL_PRINT = /\b(?:may|terms|conditions|restrictions) (?:apply|vary)\b|\bat risk\b|\bsubscription required\b/i;

function letters(content: string): number {
  return content.match(/\p{L}/gu)?.length ?? 0;
}

/** Words of two letters or more, so letter-spaced "R E V I E W S" is not a phrase. */
function wordsIn(content: string): number {
  let words = 0;
  for (const token of content.trim().split(/\s+/)) {
    const unspaced = token.match(UNSPACED)?.length ?? 0;
    if (unspaced > 0) words += Math.max(1, Math.floor(unspaced / 2));
    else if (letters(token) >= 2) words += 1;
  }
  return words;
}

/** The words and numbers in `content`, in lower case and without punctuation. */
function tokens(content: string): string[] {
  return content.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
}

const startsLower = (content: string) => /^\p{Ll}/u.test(content.trim());

/** Copy worth leading with: real words, not a rating or an emoji. */
function isWords(content: string): boolean {
  const trimmed = content.trim();
  return trimmed.length >= 3 && trimmed.length <= 90 && letters(trimmed) >= 3;
}

/** Copy as one lowercase line, to tell whether a layer is the app name. */
function nameKey(content: string): string {
  return content.replace(/\s+/g, ' ').trim().toLowerCase();
}

/**
 * True for the app's wordmark: its name, or the first words of it. The other
 * words of a name say what the app is ("Jetpeek Flight Tracker"), and a
 * headline uses them too.
 */
function isWordmark(content: string, appName: string): boolean {
  const name = tokens(appName);
  const words = tokens(content);
  return name.length > 0 && words.includes(name[0]) && words.every((word) => name.includes(word));
}

function pieceOf(el: TextElementProps): Piece {
  const glyph = el.fontSize / 0.3;
  const width = el.size.width * (el.scale || 1);
  const height = el.size.height * (el.scale || 1);
  const face = { fontWeight: el.fontWeight ?? '400', tracking: (el.letterSpacing ?? 0) / el.fontSize };
  const widest = Math.max(...el.content.split('\n').map((line) => roughWidth(line, face))) * glyph;
  // The box cuts off what it has no room for, so the lines never reach past it.
  const tall = Math.min(estimatedHeight(el) || glyph * 1.2, height);
  const wide = Math.min(widest, width);
  // Text is centred in its box top to bottom.
  const top = el.position.y + (height - tall) / 2;
  const left = el.position.x + (el.textAlign === 'center' ? (width - wide) / 2 : el.textAlign === 'right' ? width - wide : 0);
  return { el, glyph, top, bottom: top + tall, left, right: left + wide };
}

/** How far apart two pieces stand top to bottom. Below zero, they overlap by that much. */
function gapBetween(a: Piece, b: Piece): number {
  return Math.max(a.top, b.top) - Math.min(a.bottom, b.bottom);
}

/** The same from left to right. */
function spaceBetween(a: Piece, b: Piece): number {
  return Math.max(a.left, b.left) - Math.min(a.right, b.right);
}

const middle = (piece: Piece) => (piece.top + piece.bottom) / 2;

/**
 * Whether two pieces stand on one line of type, side by side. Two lines of one
 * size are never level with each other, however rough the widths here are. A
 * small word over a big one can be, inside the big one's box.
 */
function onOneRow(a: Piece, b: Piece): boolean {
  if (-gapBetween(a, b) < Math.min(a.bottom - a.top, b.bottom - b.top) * 0.6) return false;
  const oneSize = Math.min(a.glyph, b.glyph) >= Math.max(a.glyph, b.glyph) * 0.85;
  return oneSize || -spaceBetween(a, b) <= Math.min(a.right - a.left, b.right - b.left) * 0.35;
}

/** The pieces in reading order: rows from the top, each from left to right. */
function rowsOf(pieces: Piece[]): Piece[][] {
  const rows: Piece[][] = [];
  for (const piece of [...pieces].sort((a, b) => middle(a) - middle(b))) {
    const row = rows.find((candidate) => candidate.some((other) => onOneRow(other, piece)));
    if (row) row.push(piece);
    else rows.push([piece]);
  }
  for (const row of rows) row.sort((a, b) => a.left + a.right - b.left - b.right);
  return rows;
}

/** Whether `piece` is a word or a line of the headline `block`, whose biggest line is `lead`. */
function inHeadline(piece: Piece, block: Piece[], lead: Piece, appName: string): boolean {
  const { content, fontFamily } = piece.el;
  const share = piece.glyph / lead.glyph;
  // Bigger than the biggest words is a logo, a number or a letter tile.
  if (share > 1.15) return false;
  const beside = block.filter((other) => onOneRow(other, piece));
  // Words on one line are a space apart, and the widths here are rough.
  // Further off than this is something else.
  if (beside.length > 0 && Math.min(...beside.map((other) => spaceBetween(other, piece))) > lead.glyph * 2) return false;
  const gap = Math.min(...block.map((other) => gapBetween(piece, other)));
  const top = Math.min(...block.map((other) => other.top));
  const bottom = Math.max(...block.map((other) => other.bottom));
  const setIn = -gap > (piece.bottom - piece.top) * 0.2 || (piece.top > top && piece.bottom < bottom);

  // A number alone is a rating or a price, unless the words go round it.
  if (letters(content) === 0) return setIn && /^\d+$/.test(content.trim()) && share >= 0.28;

  const first = rowsOf(block)[0][0];
  const under = middle(piece) > middle(first);
  const runsOn = under ? startsLower(content) : startsLower(first.el.content);
  if (isWordmark(content, appName)) {
    // The art sets the name on its own, so a wordmark over a headline stays out
    // of it. Written into the sentence ("Your new go-to" / "trading app"), or
    // as big as the rest of it ("travel" / "eSIM"), it is one of its words.
    const whole = nameKey(content) === nameKey(appName);
    if (share < 0.85 || (whole && !(under && runsOn))) return false;
  }
  if (share >= 0.85) return gap < lead.glyph;

  // Anything smaller is a word or two of the headline in the headline's own
  // face. A longer line is the one that explains it.
  if (fontFamily !== lead.el.fontFamily || tokens(content).length > 3) return false;
  const left = beside.some((other) => other.left < piece.left);
  const right = beside.some((other) => other.left > piece.left);
  if (left && right && share >= 0.15) return true;
  return share >= 0.28 && (setIn || (gap < lead.glyph * 0.6 && (share >= 0.6 || runsOn)));
}

/** Whether `piece` is another line of the copy in `block`: the same type, right over it or under it. */
function inCopy(piece: Piece, block: Piece[], lead: Piece): boolean {
  return (
    piece.el.fontFamily === lead.el.fontFamily &&
    piece.el.color === lead.el.color &&
    Math.abs(piece.glyph - lead.glyph) < lead.glyph * 0.05 &&
    block.some((other) => gapBetween(piece, other) < lead.glyph * 0.5 && spaceBetween(piece, other) < 0)
  );
}

/** The pieces put together into phrases, biggest type first. Each piece is in one of them. */
function phrasesOf(
  pieces: Piece[],
  leads: Piece[],
  joins: (piece: Piece, block: Piece[], lead: Piece) => boolean
): Piece[][] {
  const phrases: Piece[][] = [];
  const left = new Set(pieces);
  for (const lead of [...leads].sort((a, b) => b.glyph - a.glyph)) {
    if (!left.has(lead)) continue;
    const block = [lead];
    left.delete(lead);
    for (;;) {
      const next = [...left].find((piece) => joins(piece, block, lead));
      if (!next) break;
      block.push(next);
      left.delete(next);
    }
    phrases.push(block);
  }
  return phrases;
}

/**
 * The text on the screenshot, without the copies of a line that are drawn
 * under it as its shadow. A line saved without a size, as a file made
 * elsewhere can have one, has no place on the board to read it from.
 */
function piecesOn(board: Screenshot): Piece[] {
  const pieces = board.elements
    .filter((el): el is TextElementProps => el.type === 'text' && !el.hidden && !!el.size && tokens(el.content).length > 0)
    .map(pieceOf);
  return pieces.filter(
    (piece, index) =>
      !pieces.some(
        (other, at) =>
          at > index &&
          nameKey(other.el.content) === nameKey(piece.el.content) &&
          Math.abs(other.top - piece.top) < piece.glyph * 0.5 &&
          Math.abs(other.left - piece.left) < piece.glyph * 0.5
      )
  );
}

const biggest = (pieces: Piece[]) => pieces.reduce((a, b) => (b.glyph > a.glyph ? b : a));

/** What most letters of the block wear, or its biggest layer when two things are worn by as many. */
function mostWorn(block: Piece[], wears: (el: TextElementProps) => string): string[] {
  const first = biggest(block);
  const worn = new Map<string, number>();
  for (const { el } of [first, ...block.filter((piece) => piece !== first)]) {
    worn.set(wears(el), (worn.get(wears(el)) ?? 0) + letters(el.content));
  }
  return [...worn.entries()].sort((a, b) => b[1] - a[1]).map(([what]) => what);
}

function phraseOf(block: Piece[]): Phrase {
  const top = biggest(block);
  // A word or two in a script face ("Home" in "Build Your Perfect Home Space")
  // are an accent. The whole headline set in it is another design.
  const [face] = mostWorn(block, (el) => el.fontFamily);
  const lead = biggest(block.filter((piece) => piece.el.fontFamily === face));
  const rows = rowsOf(block);
  // Lines of one size keep the breaks they were set with. Breaks between big
  // words and small ones mean nothing once they are all set in one size.
  const oneSize = block.every((piece) => piece.glyph >= top.glyph * 0.85);
  const join: Phrase['join'] = (words) => {
    if (block.length === 1) return words(top.el);
    const text = rows
      .map((row) => row.map((piece) => words(piece.el).trim()).filter(Boolean).join(' '))
      .filter(Boolean)
      .join('\n');
    return oneSize ? text : onOneLine(text);
  };
  return {
    content: join((part) => part.content),
    lead: lead.el,
    parts: block.map((piece) => piece.el),
    colors: mostWorn(block, (el) => el.color),
    join,
  };
}

/** The store check would say something about this copy, or Apple would call it long. */
const flagged = (content: string) => breaksStoreRules(content, true) || !isShortPhrase(content);

/** Labels down a list ("Quick Alerts" / "Danger Alerts" / "Warning Alerts"), not a sentence. */
function isList(content: string): boolean {
  const counts = new Map<string, number>();
  for (const word of tokens(content)) if (word.length >= 4) counts.set(word, (counts.get(word) ?? 0) + 1);
  return [...counts.values()].some((count) => count >= 3);
}

const reads = (content: string) => !UNFINISHED.test(content.trim()) && !isList(content);

/**
 * The headline a block of layers makes, or null when none of it can go on the
 * art. A block the store check objects to gives up the layers that are the
 * trouble ("The #1 app" over a real line) as long as what is left is a line of
 * its own. "on Flights", from "Find the Best / Deals on Flights", is not.
 */
function usableHeadline(block: Piece[]): Phrase | null {
  const phrase = phraseOf(block);
  if (!flagged(phrase.content)) return reads(phrase.content) ? phrase : null;
  const rest = block.filter((piece) => !flagged(piece.el.content));
  if (rest.length === 0 || rest.length === block.length) return null;
  const left = phraseOf(rest);
  const standsAlone = !startsLower(left.content) && wordsIn(left.content) >= 2;
  return standsAlone && !flagged(left.content) && reads(left.content) ? left : null;
}

function headlineOf(pieces: Piece[], appName: string): Phrase | null {
  const leads = pieces.filter((piece) => isWords(piece.el.content) && nameKey(piece.el.content) !== nameKey(appName));
  // The name itself, or a word of it on its own, is the wordmark and not copy.
  const name = tokens(appName);
  const phrases = phrasesOf(pieces, leads, (piece, block, lead) => inHeadline(piece, block, lead, appName)).filter(
    (block) => !block.every((piece) => tokens(piece.el.content).every((word) => name.includes(word)))
  );
  // The biggest phrase leads. One word is seldom a headline ("Super", over
  // "Elevate your style!"), so it has to be far bigger than the next phrase.
  const weight = (block: Piece[]) => block[0].glyph * (wordsIn(phraseOf(block).content) >= 2 ? 1 : 0.4);
  let passed = false;
  for (const block of [...phrases].sort((a, b) => weight(b) - weight(a))) {
    const phrase = usableHeadline(block);
    // Once the headline itself is out, single words are names in a row of
    // press logos more often than they are copy.
    if (phrase && (!passed || phrase.parts.some((part) => wordsIn(part.content) >= 2))) return phrase;
    passed = true;
  }
  return null;
}

/** Whether a line is set on a card: a layer narrower than the artboard, so not its ground or a wash over it. */
function onCard(board: Screenshot, text: TextElementProps): boolean {
  const layer = layerUnder(board, text);
  return !!layer && boundsOf(layer).width < board.size.width * 0.95;
}

/**
 * The line that explains the headline: the biggest real phrase a size down.
 * It stands by the headline, or further off on the open ground. Copy on a card
 * further off is in a picture of the app, or is a review.
 */
function subheadOf(board: Screenshot, pieces: Piece[], headline: Phrase, appName: string): Phrase | null {
  const taken = pieces.filter((piece) => headline.parts.includes(piece.el));
  const rest = pieces.filter((piece) => !taken.includes(piece));
  const size = biggest(taken).glyph;
  const leads = rest.filter(
    (piece) =>
      piece.glyph <= size * 0.8 && isWords(piece.el.content) && wordsIn(piece.el.content) >= 3 && !isWordmark(piece.el.content, appName)
  );
  for (const block of phrasesOf(rest, leads, inCopy)) {
    const phrase = phraseOf(block);
    if (flagged(phrase.content) || !reads(phrase.content) || SMALL_PRINT.test(phrase.content)) continue;
    const near = Math.min(...block.flatMap((piece) => taken.map((other) => gapBetween(piece, other)))) < size * 1.25;
    if (!near && onCard(board, phrase.lead)) continue;
    const first = rowsOf(block)[0][0];
    // A label is one of several alike, and the tail of a longer line
    // ("2M+" / "people record with Echoline") starts under the rest of it.
    const others = rest.filter((piece) => !block.includes(piece));
    const alike = others.filter(
      (piece) =>
        piece.el.fontFamily === first.el.fontFamily &&
        piece.el.color === first.el.color &&
        Math.abs(piece.glyph - first.glyph) < first.glyph * 0.02
    );
    const tail =
      startsLower(first.el.content) && others.some((piece) => middle(piece) < middle(first) && gapBetween(piece, first) < first.glyph);
    if (alike.length < 2 && !tail) return phrase;
  }
  return null;
}

/**
 * The headline and the line that explains it on one screenshot. Null for what
 * is not there or cannot go on the art. The app name stands in for a headline
 * then.
 */
export function readScreenshotCopy(board: Screenshot, appName: string): { headline: Phrase | null; subhead: Phrase | null } {
  const pieces = piecesOn(board);
  const headline = headlineOf(pieces, appName);
  return { headline, subhead: headline && subheadOf(board, pieces, headline, appName) };
}

/**
 * The copy of the first screenshot that has a headline to give. That is the
 * first one, unless it is a cover: a logo or an award and nothing to say. Two
 * words on a later screenshot are a name on a review as often as a headline,
 * so there it takes three.
 */
export function readProjectCopy<T extends Screenshot>(
  shots: T[],
  appName: string
): { board: T; headline: Phrase; subhead: Phrase | null } | null {
  for (const [index, board] of shots.entries()) {
    const { headline, subhead } = readScreenshotCopy(board, appName);
    if (headline && (index === 0 || wordsIn(headline.content) >= 3)) return { board, headline, subhead };
  }
  return null;
}

/** The layer that sets the app name, the biggest one when there are several. */
export function wordmarkOn(board: Pick<Screenshot, 'elements'>, appName: string): TextElementProps | undefined {
  const name = nameKey(appName);
  return board.elements
    .filter((el): el is TextElementProps => el.type === 'text' && !el.hidden && name !== '' && nameKey(el.content) === name)
    .sort((a, b) => b.fontSize - a.fontSize)[0];
}
