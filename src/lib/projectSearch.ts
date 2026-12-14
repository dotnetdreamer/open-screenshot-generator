// Finding a saved project by its name, in the account dialog's search.
//
// Every word typed has to be somewhere in the name, in any order, so
// "longcord mac" finds "Longcord App Store (Mac)". Case and accents are
// ignored on both sides, so "cafe" finds "Café".

/** Text as the search compares it: lower case, accents taken off, one space between words. */
function fold(text: string): string {
  return text.normalize('NFKD').replace(/\p{M}+/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

/** The words of a search. Empty for a search of nothing but spaces. */
export function searchWords(query: string): string[] {
  const folded = fold(query);
  return folded ? folded.split(' ') : [];
}

/** Whether a project's name has every word of the search in it. No words match every name. */
export function nameMatches(name: string, words: readonly string[]): boolean {
  if (!words.length) return true;
  const folded = fold(name);
  return words.every((word) => folded.includes(word));
}
