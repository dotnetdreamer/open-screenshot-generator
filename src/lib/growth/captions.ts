// The caption text on store screenshots: the big words a developer prints
// above or under the phone. Competitors reads it from the user's app and each
// followed app (rivalWatch.ts), with the computer's own text recognition
// (src-tauri/src/ocr.rs): Vision on a Mac. Nothing leaves the computer but
// the download of each picture from the store's image server, which any
// screen of Competitors makes anyway. Other computers and the web build read
// no caption text, and the screen says so.
//
// What counts as caption text was measured on 2026-12-04 with Vision's
// accurate level, on ten iPhone screenshots of Ludo King, Pokémon GO,
// Duolingo and Peacock TV at 740 by 1600 pixels:
//
//   - caption lines stood 3.3% to 11% of the picture's height, all with
//     confidence 1.0 ("Real Time Voice Chat", "WIN" / "MAX BATTLES",
//     "learn 40+" / "languages" / "for free")
//   - the app's own screen inside the phone had text under 2.8%, apart from
//     posters and logos: Peacock's "love island" at 5.2% in the middle of the
//     picture, two posters at 3% to 3.5% at its right edge, and Ludo King's
//     "AUDR" at 7.6% with confidence 0.5
//
// So captionLines keeps lines at least CAPTION_MIN_HEIGHT tall with
// confidence CAPTION_MIN_CONFIDENCE or more, takes the tallest as the anchor
// with every line near its size, and puts lines one under the other into
// blocks. The anchor's block is the caption, and another block joins it only
// when it is centred and sits in the top or bottom part of the picture, where
// captions go. On the ten screenshots that kept every caption and dropped
// every poster and logo but one: Pokémon GO's event art ("TWILIGHT TRAILS",
// "GO"), which is drawn as large as a caption.

import { bridgeFetch, dropBody } from '@/lib/account/transport';
import { isTauri } from '@/lib/desktop';
import { throwIfAborted, untilStopped } from './http';
import { isGoogleImage } from './storeImages';
import { listingLanguageFor } from './territories';

/** A line of text the computer found in a picture. The box is 0 to 1 of the picture, from its top left corner. */
export interface TextLine {
  text: string;
  x: number;
  y: number;
  width: number;
  height: number;
  /** 0 to 1. Vision gives 1, 0.5 or 0.3. */
  confidence: number;
}

/** Bumped when captionLines changes, so pictures read under an older rule are read again. */
export const CAPTION_READER_VERSION = 1;
/** The longest side of the picture the text recognition gets. */
export const CAPTION_PICTURE_SIDE = 1600;
/** The shortest caption line, as a share of the picture's height. */
export const CAPTION_MIN_HEIGHT = 0.03;
export const CAPTION_MIN_CONFIDENCE = 0.8;
/** A line belongs with the anchor when it is at least this much of the anchor's height. */
const NEAR_ANCHOR = 0.6;
/** Two lines are in one block when the gap between them is under this much of the taller one's height. */
const BLOCK_GAP = 0.8;
/** Where captions go: the top and the bottom of the picture, as shares of its height. */
const TOP_BAND = 0.35;
const BOTTOM_BAND = 0.65;
/** How far from the middle a block's centre may be for a caption, as a share of the width. */
const CENTRED = 0.15;

let availability: Promise<boolean> | null = null;

/** Whether this computer can read the text on a picture: the desktop app on a Mac. Always false on the web. */
export function canReadCaptions(): Promise<boolean> {
  if (!isTauri()) return Promise.resolve(false);
  availability ??= import('@tauri-apps/api/core')
    .then(({ invoke }) => invoke<boolean>('abs_ocr_available'))
    .catch(() => false);
  return availability;
}

// Vision's languages, by the language part of a store language.
const VISION_LANGUAGES: Record<string, string> = {
  en: 'en-US',
  fr: 'fr-FR',
  it: 'it-IT',
  de: 'de-DE',
  es: 'es-ES',
  pt: 'pt-BR',
  ko: 'ko-KR',
  ja: 'ja-JP',
  ru: 'ru-RU',
  uk: 'uk-UA',
  th: 'th-TH',
  vi: 'vi-VT',
  ar: 'ar-SA',
};

/**
 * The languages to read a country's screenshots in: the language shoppers
 * there read first, then English, which most captions outside it use. Vision
 * on the computer drops the ones it cannot read (ocr.rs).
 */
export function captionLanguagesFor(territory: string): string[] {
  const listing = listingLanguageFor(territory.toUpperCase());
  const local = listing === 'zh-Hans' || listing === 'zh-Hant' ? listing : VISION_LANGUAGES[listing.split('-')[0].toLowerCase()];
  return Array.from(new Set([...(local ? [local] : []), 'en-US']));
}

function cleanLines(value: unknown): TextLine[] {
  if (!Array.isArray(value)) return [];
  const out: TextLine[] = [];
  for (const entry of value) {
    if (!entry || typeof entry !== 'object') continue;
    const line = entry as Record<string, unknown>;
    const numbers = [line.x, line.y, line.width, line.height, line.confidence].map(Number);
    if (typeof line.text !== 'string' || numbers.some((number) => !Number.isFinite(number))) continue;
    const [x, y, width, height, confidence] = numbers;
    out.push({ text: line.text, x, y, width, height, confidence });
  }
  return out;
}

/** The text the computer finds in a picture given as RGBA bytes. Stop ends the wait; the reading goes on and is dropped. */
export async function recognizeText(rgba: Uint8ClampedArray, width: number, height: number, languages: string[], signal?: AbortSignal): Promise<TextLine[]> {
  const { invoke } = await import('@tauri-apps/api/core');
  const body = new Uint8Array(rgba.buffer, rgba.byteOffset, rgba.byteLength);
  const answer = await untilStopped(
    invoke<unknown>('abs_ocr_text', body, {
      headers: { 'x-osg-width': String(width), 'x-osg-height': String(height), 'x-osg-languages': languages.join(',') },
    }),
    signal
  );
  return cleanLines(answer);
}

const LETTER = /\p{L}/u;

interface Block {
  lines: TextLine[];
  top: number;
  bottom: number;
  left: number;
  right: number;
}

function blockOf(lines: TextLine[]): Block {
  return {
    lines,
    top: Math.min(...lines.map((line) => line.y)),
    bottom: Math.max(...lines.map((line) => line.y + line.height)),
    left: Math.min(...lines.map((line) => line.x)),
    right: Math.max(...lines.map((line) => line.x + line.width)),
  };
}

/** Lines that share a row (one starts above the middle of the other) go left to right into one. */
function rowsOf(lines: TextLine[]): string[] {
  const rows: TextLine[][] = [];
  for (const line of [...lines].sort((a, b) => a.y - b.y || a.x - b.x)) {
    const row = rows[rows.length - 1];
    const last = row?.[row.length - 1];
    if (last && line.y < last.y + last.height / 2) row.push(line);
    else rows.push([line]);
  }
  return rows.map((row) => row.sort((a, b) => a.x - b.x).map((line) => line.text.trim()).join(' ').replace(/\s+/g, ' ').trim()).filter(Boolean);
}

/**
 * The caption text in what the computer read from a screenshot, top to
 * bottom, one entry per line of the caption. Empty when the picture has no
 * text large enough to be a caption.
 */
export function captionLines(lines: TextLine[]): string[] {
  const usable = lines.filter(
    (line) =>
      line.confidence >= CAPTION_MIN_CONFIDENCE &&
      line.height >= CAPTION_MIN_HEIGHT &&
      Array.from(line.text.matchAll(new RegExp(LETTER, 'gu'))).length >= (/[぀-ヿ㐀-鿿가-힯]/u.test(line.text) ? 1 : 2)
  );
  if (usable.length === 0) return [];
  const anchor = usable.reduce((tallest, line) => (line.height > tallest.height ? line : tallest));
  const near = usable.filter((line) => line.height >= anchor.height * NEAR_ANCHOR).sort((a, b) => a.y - b.y);

  const blocks: TextLine[][] = [];
  for (const line of near) {
    const block = blocks[blocks.length - 1];
    const bottom = block ? Math.max(...block.map((entry) => entry.y + entry.height)) : -Infinity;
    const taller = block ? Math.max(line.height, ...block.map((entry) => entry.height)) : line.height;
    if (block && line.y - bottom <= taller * BLOCK_GAP) block.push(line);
    else blocks.push([line]);
  }
  const kept = blocks.map(blockOf).filter((block) => {
    if (block.lines.includes(anchor)) return true;
    const centre = (block.left + block.right) / 2;
    const banded = block.top <= TOP_BAND || block.bottom >= BOTTOM_BAND;
    return banded && Math.abs(centre - 0.5) <= CENTRED;
  });
  return kept.sort((a, b) => a.top - b.top).flatMap((block) => rowsOf(block.lines));
}

/** A screenshot's caption as one line: its lines with a space between. */
export function captionText(lines: string[]): string {
  return lines.join(' ').replace(/\s+/g, ' ').trim();
}

/** The address of a screenshot at a size the text recognition reads well. */
export function captionPictureAddress(url: string): string {
  if (isGoogleImage(url)) return `${url.replace(/=[^/]*$/, '')}=s${CAPTION_PICTURE_SIDE}`;
  return url.replace(/\/\d+x\d+[a-z]*\.(?:png|jpe?g|webp|heic)$/i, `/${CAPTION_PICTURE_SIDE}x${CAPTION_PICTURE_SIDE}bb.jpg`);
}

/**
 * A picture's pixels. Apple's image server sends a CORS header, so the page
 * reads it itself; Google's answers the app's own HTTP client only
 * (storeImages.ts).
 */
async function pictureRgba(url: string, signal?: AbortSignal): Promise<{ rgba: Uint8ClampedArray; width: number; height: number }> {
  const address = captionPictureAddress(url);
  const doFetch = isGoogleImage(url) ? await bridgeFetch() : window.fetch.bind(window);
  // The signal goes in, so Stop cancels the download and lets go of a picture half read.
  const response = await doFetch(address, { method: 'GET', signal });
  throwIfAborted(signal);
  if (!response.ok) {
    dropBody(response);
    throw new Error(`The image server answered HTTP ${response.status}`);
  }
  const bitmap = await createImageBitmap(await response.blob());
  try {
    const scale = Math.min(1, CAPTION_PICTURE_SIDE / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) throw new Error('The picture could not be drawn to read its text');
    context.drawImage(bitmap, 0, 0, width, height);
    return { rgba: context.getImageData(0, 0, width, height).data, width, height };
  } finally {
    bitmap.close();
  }
}

/** The caption lines on a store screenshot, as shoppers in `territory` see it. */
export async function readCaption(url: string, territory: string, signal?: AbortSignal): Promise<string[]> {
  throwIfAborted(signal);
  const picture = await pictureRgba(url, signal);
  throwIfAborted(signal);
  const lines = captionLines(await recognizeText(picture.rgba, picture.width, picture.height, captionLanguagesFor(territory), signal));
  // Text read after a Stop is not kept.
  throwIfAborted(signal);
  return lines;
}
