// Counting a caption the way each network does, plus the hashtags, mentions
// and links in it.
//
// X weighs characters: the ranges below count 1 and everything else 2, an
// emoji (however many code points it is made of) counts 2, and every link
// counts 23 whatever its length, with or without https://. That is
// twitter-text's v3 configuration. Bluesky counts what a person sees as one
// character. Threads counts an emoji by its size in bytes. YouTube's
// description limit is in bytes.

import type { CountMethod } from './networks';

const X_LIGHT_RANGES: Array<[number, number]> = [
  [0x0000, 0x10ff],
  [0x2000, 0x200d],
  [0x2010, 0x201f],
  [0x2032, 0x2037],
];
const X_LINK_WEIGHT = 23;

const PICTOGRAPHIC = /\p{Extended_Pictographic}|\p{Regional_Indicator}|\u{20E3}/u;

/**
 * Top level domains a link written without https:// can end in for X to treat
 * it as a link. X knows them all; these are the ones people write.
 */
const BARE_TLDS = new Set(
  'com net org io co app dev ai me tv gg ly xyz info biz us uk de fr nl es it ca au in jp cn ru br mx se no dk fi pl pt ch at be ie nz za kr tw hk sg my id ph vn th tr gr cz sk hu ro bg ua il ae sa eu asia shop store site online tech blog news page link live fun art design studio media'.split(
    ' '
  )
);

// The first group is the character before the link: an @ or a word character
// there means an email address or the middle of a word, not a link. No
// lookbehind, which the Mac app's oldest web view (Safari 15.6) can't parse.
const LINK_PATTERN = /(^|[^@\w.])((?:https?:\/\/[^\s<>"]+)|(?:(?:[a-z0-9-]+\.)+([a-z]{2,})(?::\d+)?(?:\/[^\s<>"]*)?))/giu;

const segmenter: { segment(text: string): Iterable<{ segment: string }> } | null =
  typeof Intl !== 'undefined' && 'Segmenter' in Intl
    ? new (Intl as unknown as { Segmenter: new (locale?: string, options?: { granularity: string }) => { segment(text: string): Iterable<{ segment: string }> } }).Segmenter(undefined, {
        granularity: 'grapheme',
      })
    : null;

/** The characters as a person sees them: a flag or a family emoji is one. */
export function graphemes(text: string): string[] {
  if (!segmenter) return Array.from(text);
  const out: string[] = [];
  for (const part of segmenter.segment(text)) out.push(part.segment);
  return out;
}

const encoder = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;

export function utf8Length(text: string): number {
  if (encoder) return encoder.encode(text).length;
  let bytes = 0;
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
  }
  return bytes;
}

function isEmoji(grapheme: string): boolean {
  return PICTOGRAPHIC.test(grapheme);
}

/** Where the links are, as X finds them. Text trailing a link (a full stop, a closing bracket) isn't part of it. */
export function findLinks(text: string): Array<{ start: number; end: number; url: string }> {
  const links: Array<{ start: number; end: number; url: string }> = [];
  for (const match of text.matchAll(LINK_PATTERN)) {
    let url = match[2];
    const tld = match[3];
    if (!url.toLowerCase().startsWith('http') && (!tld || !BARE_TLDS.has(tld.toLowerCase()))) continue;
    url = url.replace(/[.,;:!?)\]}'"]+$/u, '');
    const start = (match.index ?? 0) + match[1].length;
    links.push({ start, end: start + url.length, url });
  }
  return links;
}

function xWeight(codePoint: number): number {
  for (const [low, high] of X_LIGHT_RANGES) if (codePoint >= low && codePoint <= high) return 1;
  return 2;
}

function countX(text: string): number {
  const normalized = text.normalize('NFC');
  const links = findLinks(normalized);
  let total = 0;
  let cursor = 0;
  const countPlain = (part: string) => {
    for (const grapheme of graphemes(part)) {
      if (isEmoji(grapheme)) total += 2;
      else for (const char of grapheme) total += xWeight(char.codePointAt(0) ?? 0);
    }
  };
  for (const link of links) {
    countPlain(normalized.slice(cursor, link.start));
    total += X_LINK_WEIGHT;
    cursor = link.end;
  }
  countPlain(normalized.slice(cursor));
  return total;
}

function countThreads(text: string): number {
  let total = 0;
  for (const grapheme of graphemes(text)) total += isEmoji(grapheme) ? utf8Length(grapheme) : Array.from(grapheme).length;
  return total;
}

/** A caption's length, counted the way `method` says. */
export function countText(text: string, method: CountMethod): number {
  switch (method) {
    case 'utf16':
      return text.length;
    case 'codepoints':
      return Array.from(text).length;
    case 'graphemes':
      return graphemes(text).length;
    case 'x':
      return countX(text);
    case 'threads':
      return countThreads(text);
    case 'utf8':
      return utf8Length(text);
  }
}

const HASHTAG = /(?:^|[^\p{L}\p{N}_&/])#([\p{L}\p{N}_]*\p{L}[\p{L}\p{N}_]*)/gu;
const MENTION = /(?:^|[^\p{L}\p{N}_.])@([A-Za-z0-9_.]{1,64})/gu;

export function findHashtags(text: string): string[] {
  return Array.from(text.matchAll(HASHTAG), (match) => match[1]);
}

export function findMentions(text: string): string[] {
  return Array.from(text.matchAll(MENTION), (match) => match[1].replace(/\.+$/, ''));
}

/** YouTube counts every tag plus a comma between them, and a tag with a space as if it had quotes round it. */
export function youtubeTagsLength(tags: string[]): number {
  const clean = tags.map((tag) => tag.trim()).filter(Boolean);
  if (clean.length === 0) return 0;
  return clean.reduce((sum, tag) => sum + Array.from(tag).length + (/\s/.test(tag) ? 2 : 0), 0) + (clean.length - 1);
}

/**
 * Splits a long text into parts that each fit `limit` counted `method`'s way,
 * at paragraph breaks, then sentences, then words. A word longer than the
 * limit is cut. Used for X and Bluesky threads.
 */
export function splitIntoThread(text: string, limit: number, method: CountMethod): string[] {
  const fits = (part: string) => countText(part, method) <= limit;
  const clean = text.trim();
  if (!clean) return [];
  if (fits(clean)) return [clean];
  // Paragraphs first, then sentences inside a paragraph too long on its own.
  // Each piece remembers whether it starts a paragraph, so sentences of one
  // paragraph join again with a space and paragraphs with a blank line.
  const pieces: Array<{ text: string; opens: boolean }> = [];
  for (const paragraph of clean.split(/\n{2,}/)) {
    if (fits(paragraph)) {
      pieces.push({ text: paragraph.trim(), opens: true });
      continue;
    }
    // Sentence ends marked by hand: lookbehind is beyond Safari 15.6, the Mac app's oldest web view.
    const sentences = paragraph.replace(/([.!?])\s+/gu, '$1\u0000').split('\u0000');
    sentences.forEach((sentence, index) => pieces.push({ text: sentence.trim(), opens: index === 0 }));
  }
  const parts: string[] = [];
  let current = '';
  const flush = () => {
    if (current.trim()) parts.push(current.trim());
    current = '';
  };
  for (const { text: piece, opens } of pieces) {
    if (!piece) continue;
    const joined = current ? `${current}${opens ? '\n\n' : ' '}${piece}` : piece;
    if (fits(joined)) {
      current = joined;
      continue;
    }
    flush();
    if (fits(piece)) {
      current = piece;
      continue;
    }
    // A sentence too long for one part: by words.
    for (const word of piece.split(/\s+/u)) {
      const withWord = current ? `${current} ${word}` : word;
      if (fits(withWord)) {
        current = withWord;
        continue;
      }
      flush();
      if (fits(word)) {
        current = word;
        continue;
      }
      // One word longer than a whole part.
      let rest = word;
      while (rest && !fits(rest)) {
        let cut = rest.length;
        while (cut > 1 && !fits(rest.slice(0, cut))) cut = Math.floor(cut * 0.9);
        parts.push(rest.slice(0, cut));
        rest = rest.slice(cut);
      }
      current = rest;
    }
  }
  flush();
  return parts;
}
