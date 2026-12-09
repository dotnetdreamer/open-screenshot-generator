// Why an app ranks for a keyword, as far as its store page shows: which of
// the fields the store searches hold the keyword, and how much of it. The App
// Store searches the name, the subtitle and a private keyword field (only the
// user's own is known); Google Play the title, the short description and the
// full description. A field holds the whole phrase as written, every word of
// it in any order, some of its words, or none.
//
// Words are matched whole, a plural with its singular ("photo" in "Photos"),
// never inside another word. A language written without spaces is matched as
// one stretch of text, as coverageOf does for the user's own page.

import { normalizeTerm } from './keywords';
import { splitKeywords, stem, writtenWithoutSpaces } from './listingChecks';
import type { GrowthStore } from './stores';

export type FieldMatch = 'phrase' | 'all' | 'some' | 'none';

export interface FieldVerdict {
  field: 'name' | 'subtitle' | 'keywords' | 'shortDescription' | 'description';
  match: FieldMatch;
  /** The keyword's words this field holds, as the keyword writes them. */
  words: string[];
}

const UNSPACED_SCRIPT = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Hangul}]/u;

function tokens(text: string): string[] {
  return text
    .normalize('NFC')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

/** How much of `term` a field's text holds. */
export function fieldMatch(text: string, term: string, locale: string): { match: FieldMatch; words: string[] } {
  const clean = normalizeTerm(term);
  if (!clean || !text) return { match: 'none', words: [] };
  if (writtenWithoutSpaces(locale) || UNSPACED_SCRIPT.test(clean)) {
    const compact = (value: string) => value.normalize('NFC').toLowerCase().replace(/\s+/g, '');
    return compact(text).includes(compact(clean)) ? { match: 'phrase', words: [clean] } : { match: 'none', words: [] };
  }
  const wanted = Array.from(new Set(tokens(clean)));
  const have = tokens(text);
  const haveStems = new Set(have.map(stem));
  const held = wanted.filter((word) => haveStems.has(stem(word)));
  if (held.length === 0) return { match: 'none', words: [] };
  if (held.length < wanted.length) return { match: 'some', words: held };
  // The phrase as written: its words next to each other, in order.
  const stems = have.map(stem);
  const wantedStems = tokens(clean).map(stem);
  for (let start = 0; start + wantedStems.length <= stems.length; start += 1) {
    if (wantedStems.every((word, index) => stems[start + index] === word)) return { match: 'phrase', words: held };
  }
  return { match: 'all', words: held };
}

export interface PageWords {
  name: string;
  subtitle?: string;
  shortDescription?: string;
  description?: string;
  /** The App Store keyword field: the user's own app only, since other apps' is private. */
  keywords?: string;
}

/** Every searched field of a store page, with how much of the keyword each holds. */
export function whyRanks(page: PageWords, term: string, store: GrowthStore, locale: string): FieldVerdict[] {
  const fields: Array<[FieldVerdict['field'], string | undefined]> =
    store === 'playstore'
      ? [
          ['name', page.name],
          ['shortDescription', page.shortDescription],
          ['description', page.description],
        ]
      : [
          ['name', page.name],
          ['subtitle', page.subtitle],
          ...(page.keywords !== undefined ? ([['keywords', splitKeywords(page.keywords).join(' ')]] as Array<[FieldVerdict['field'], string]>) : []),
        ];
  return fields.map(([field, text]) => ({ field, ...fieldMatch(text ?? '', term, locale) }));
}

/** The best a page does for a keyword: the strongest verdict of its fields. */
export function bestMatch(verdicts: FieldVerdict[]): FieldMatch {
  const order: FieldMatch[] = ['phrase', 'all', 'some', 'none'];
  return order.find((match) => verdicts.some((verdict) => verdict.match === match)) ?? 'none';
}

/** A verdict in words, for the screen. */
export const MATCH_WORDS: Record<FieldMatch, string> = {
  phrase: 'The whole keyword',
  all: 'Every word',
  some: 'Some words',
  none: 'None of it',
};
