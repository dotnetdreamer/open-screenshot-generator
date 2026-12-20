/**
 * Where copy is broken into lines.
 *
 * A screenshot breaks its headline for a column as wide as a phone, and the
 * art sets it in a column of another width. Breaks kept from there wrap again
 * inside it: "every genre you" came out as "every genre" with "you" alone
 * under it, and a headline of one word to a line as six lines of small type.
 * So the copy is broken anew for the column it goes into: in lines of about
 * one length, after a full stop or a comma where there is one, and not after a
 * word that belongs to the next.
 *
 * The breaks are typed into the copy. CSS can even lines out by itself
 * (`text-wrap: balance`), but WebKit only since Safari 17.5, and a project has
 * to break its lines the same way on every computer that opens it.
 */

/** Scripts written without spaces between their words. */
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
const KANA = /[\p{Script=Hiragana}\p{Script=Katakana}]/u;

let finder: Intl.Segmenter | null | undefined;

/** The browser's dictionary of words, which is the same whatever language it is asked for. Null in a browser without one. */
function wordFinder(): Intl.Segmenter | null {
  finder ??= typeof Intl !== 'undefined' && 'Segmenter' in Intl ? new Intl.Segmenter('ja', { granularity: 'word' }) : null;
  return finder;
}

/** True for copy whose words nothing here can tell apart, so its breaks are left to the browser. */
export function breaksAnywhere(content: string): boolean {
  return UNSPACED.test(content) && !wordFinder();
}

/** What comes after a hyphen that stands for the rest of a later word: "Fitness- und Ernährungs-App". */
const AFTER_A_HANGING_HYPHEN = /^(?:und|oder|bzw|en|of|och|eller|og|and|or)(?!\S)/iu;

/** "Eco-" over "friendly" is one word, so nothing goes between its halves. */
function wholeWords(content: string): string {
  return content.replace(/(\p{L}-)[^\S\n]*\n\s*(?=\p{L})/gu, (seam, half: string, at: number) =>
    AFTER_A_HANGING_HYPHEN.test(content.slice(at + seam.length)) ? seam : half
  );
}

/** What stands between two lines of copy that are put on one: a space, and nothing in Japanese. */
function seam(before: string, after: string, japanese: boolean): string {
  return japanese && (UNSPACED.test(before.slice(-1)) || UNSPACED.test(after.slice(0, 1))) ? '' : ' ';
}

/** Copy on one line. */
export function onOneLine(content: string): string {
  const japanese = KANA.test(content);
  return wholeWords(content)
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .reduce((one, line) => (one ? one + seam(one, line, japanese) + line : line), '');
}

/**
 * Words that lead into the next one: articles, prepositions and the like, in
 * the languages that have short ones. A word of one letter always does.
 */
const LEADS_ON = new Set(
  [
    'an the of to in on at by for from with into and or your my our their its every each is are',
    'de la le les des du un une et en el los las con para por del y',
    'der die das den dem ein eine und im mit für zu von zum zur am vom beim ins',
    'il lo gli di da per della uma um os em com no na',
    'het een van voor och att på av med og til',
    'на за из для по от до не но',
    'we ze od po za dla ve bir her dan yang untuk và của cho với',
    'του της και με για στο στη في من على إلى مع של על עם את',
    'एक और जो जिसे कि ایک اور جو جسے کہ',
  ]
    .join(' ')
    .split(' ')
);

/** Of those, the ones that read worst at the end of a line: "Explore the" over "world your way" looks like a slip. */
const ARTICLES = new Set('a an the der die das den dem ein eine le la les un une el los las il lo gli het een'.split(' '));

/** Words that stand after the one they belong to, such as the postpositions of Hindi, Urdu, Bengali, Persian and Turkish. A line never starts with one. */
const HOLDS_ON = new Set(
  [
    'में से को का की के पर ने तक लिए میں سے کو کا کی کے پر نے تک لیے را',
    'জন্য থেকে দিয়ে için ile gibi kadar',
    '的 了 吗 吧 呢 着 过 地 得 们 嗎 過 們 著 ๆ ฯ ที่สุด มาก แล้ว ได้',
  ]
    .join(' ')
    .split(' ')
);

/** The end of a sentence, and the end of a part of one, each with the quote mark or the bracket that may close after it. */
const ENDS = /[.!?…؟।。！？]['"\p{Pf}\p{Pe}]*$/u;
const PAUSES = /[,;:،؛、，；：]['"\p{Pf}\p{Pe}]*$/u;
const OPENS = /[\p{Ps}\p{Pi}]$/u;
const hasWord = (token: string) => /[\p{L}\p{N}]/u.test(token);

/** What a break costs next to lines that are not as long as each other. Below zero it is a good place for one. */
const AFTER_A_SENTENCE = -0.35;
const AFTER_A_PAUSE = -0.3;
const BEFORE_ITS_WORD = 0.15;
const AFTER_AN_ARTICLE = 0.25;
/** "Level up your people skills" over "in 5 minutes a day": a word that leads on starts the next phrase. After a lone word it says nothing ("Create" over "Your Wishlist"). */
const BEFORE_A_PHRASE = -0.1;
/**
 * "AI" over "agents": a short word in capitals before one in lower case most
 * often says what that word is ("GPS tracker", "TV shows"). Not always ("Mit KI
 * zum Erfolg"), so the break costs only enough to decide between two that are
 * otherwise as good.
 */
const AFTER_SHORT_CAPITALS = 0.05;
const SHORT_CAPITALS = /^\p{Lu}{2,4}$/u;
const INSIDE_A_WORD = 0.35;
const LONE_WORD = 0.15;
/** For sentences that run on in one line while others get a line each: "Explore." over "Curate. Keep." */
const SENTENCES_RUN_ON = 0.4;
/** For lines that use none of the breaks the copy came with. A writer breaks "Achieve Your Goals" / "One Step at a Time" between the two. */
const OTHER_BREAKS = 0.15;
/**
 * For lines that break anywhere else, where words are hard to tell apart: they
 * have no spaces between them or, in Vietnamese, one between their syllables as
 * well. There the breaks the copy came with are the only sure ones.
 */
const UNSURE_BREAKS = 0.6;
const VIETNAMESE = /[\u1ea0-\u1ef9ơư]/i;

interface Word {
  text: string;
  /** What stands between it and the next word on one line. */
  gap: string;
  /** The copy came with a line break after it, and that says where a phrase ends. */
  typed: boolean;
  /** That break stays, because without it two words of Japanese would read as one: "聴く" over "学ぶ". */
  fixed?: boolean;
  /** What a break after it costs, where the script has no spaces and the dictionary told the words apart. */
  after?: number;
}

// --- scripts without spaces ------------------------------------------------------

/** Japanese particles that stand after their word. A phrase ends with them. */
const PARTICLES = new Set('を は が に で と の も へ や から まで より'.split(' '));
const ENDS_IN_A_PARTICLE = new RegExp(`(?:${[...PARTICLES].join('|')})$`, 'u');
/** The two that tie a word to the noun after it. */
const TIES_ON = new Set('の な'.split(' '));
/** Words of Chinese and Thai that lead into the next one. */
const LEADS_ON_UNSPACED = new Set(
  [
    '把 将 將 在 和 与 與 为 為 从 從 用 让 讓 被 对 對 向 一 每 每一 不 很 最 你 我 您 会 會 能 要 就 都 更',
    'ที่ ให้ และ ของ ใน กับ จาก สำหรับ เพื่อ โดย การ ความ ทุก ไม่ จะ เป็น แบบ',
  ]
    .join(' ')
    .split(' ')
);
/** The dictionary can split one word in two, so a break between two of its words costs a little. */
const BETWEEN_FOUND_WORDS = 0.05;
const BEFORE_ITS_NOUN = 0.1;
/** "地図" over "アプリ": two words that make one. */
const INSIDE_A_COMPOUND = 0.2;
/**
 * "Apple" over "Watchで運動": in copy written without spaces, words in Latin
 * letters with a space between them are most often one name. A long one can
 * still break, where the type would otherwise come out much smaller.
 */
const INSIDE_A_NAME = 0.5;
/** A no-break space, a narrow one, or a word joiner: what is on either side of it is one word. */
const TIES_AT_END = /[\u00a0\u202f\u2060]$/u;
const TIES_AT_START = /^[\u00a0\u202f\u2060]/u;

const isHiragana = (char: string) => /\p{Script=Hiragana}/u.test(char);
const isKatakana = (char: string) => /[\p{Script=Katakana}ー]/u.test(char);

/**
 * What a break between two words that stand together costs, or null where
 * there is never one. In Japanese a phrase is a word and the hiragana after
 * it, so "ゲームに変えよう" parts in "ゲームに" and "変えよう". The dictionary cuts
 * a word in katakana into pieces, so that one stays whole. Chinese and Thai
 * part between any two words.
 */
function breakFound(word: string, next: string, japanese: boolean): number | null {
  if (TIES_AT_END.test(word) || TIES_AT_START.test(next)) return null;
  if (OPENS.test(word)) return null;
  if (OPENS.test(next)) return 0;
  if (!hasWord(next) || HOLDS_ON.has(next)) return null;
  if (!hasWord(word)) return japanese && /[\p{Pe}\p{Pf}"']$/u.test(word) && isHiragana(next[0]) ? null : 0;
  if (!japanese) return LEADS_ON_UNSPACED.has(word) ? AFTER_AN_ARTICLE : BETWEEN_FOUND_WORDS;
  const [last, first] = [word.slice(-1), next[0]];
  if (isHiragana(first) && !(PARTICLES.has(word) && !PARTICLES.has(next) && next.length > 1)) return null;
  if (isHiragana(last)) {
    if (word === 'お' || word === 'ご') return null;
    if (TIES_ON.has(word)) return BEFORE_ITS_NOUN;
    return isHiragana(first) && word !== 'を' ? BETWEEN_FOUND_WORDS : 0;
  }
  return word.length > 1 && next.length > 1 && !(isKatakana(last) && isKatakana(first)) ? INSIDE_A_COMPOUND : null;
}

/** Copy with no spaces in it as the parts a line can end after. */
function partsOf(token: string, japanese: boolean): { text: string; after?: number }[] {
  const found = UNSPACED.test(token) ? wordFinder() : null;
  if (!found) return [{ text: token }];
  const parts: { text: string; after?: number }[] = [];
  let word = '';
  for (const { segment } of found.segment(token)) {
    const cost = word ? breakFound(word, segment, japanese) : null;
    if (cost === null && parts.length > 0) parts[parts.length - 1].text += segment;
    else {
      if (cost !== null) parts[parts.length - 1].after = cost;
      parts.push({ text: segment });
    }
    word = segment;
  }
  return parts;
}

// --- words and lines --------------------------------------------------------------

/** True when the line breaks in copy are between phrases. A word to each line says nothing about where one ends. */
export function typedInPhrases(content: string): boolean {
  const lines = wholeWords(content).split('\n');
  const japanese = KANA.test(content);
  return lines.length > 1 && lines.some((line) => /\S\s+\S/.test(line) || partsOf(line.trim(), japanese).length > 1);
}

/**
 * The spaces a line can break at. A no-break one ties what is on either side
 * into one word, and stays as it was typed: "10\u00a0000" and "minutes\u202f!".
 */
const SPACES = /[^\S\u00a0\u202f]+/;

const LATIN_AT_END = /[\p{Script=Latin}\p{Nd}]$/u;
const LATIN_AT_START = /^[\p{Script=Latin}\p{Nd}]/u;

/** Three digits that go on from the number before them, typed with a plain space: "10 000". */
const DIGIT_GROUP = /^\d{3}(?!\d)/;
const ENDS_IN_A_NUMBER = /(?:^|\s)\d{1,3}$/;

/** The words of a piece of copy. "&" and "+" go with the word after them, and any other mark with the one before. */
function wordsOf(content: string): Word[] {
  const japanese = KANA.test(content);
  const words: Word[] = [];
  let ahead = '';
  for (const line of wholeWords(content).split('\n')) {
    if (words.length > 0) words[words.length - 1].typed = true;
    for (const token of line.split(SPACES).filter(Boolean)) {
      const last = words[words.length - 1];
      if (token === '&' || token === '+') ahead += `${token} `;
      else if (last && !ahead && (!hasWord(token) || HOLDS_ON.has(token) || (DIGIT_GROUP.test(token) && ENDS_IN_A_NUMBER.test(last.text)))) last.text += ` ${token}`;
      else {
        const parts = partsOf(token, japanese);
        parts.forEach((part, index) =>
          words.push({ ...part, text: (index === 0 ? ahead : '') + part.text, gap: index < parts.length - 1 ? '' : ' ', typed: false })
        );
        ahead = '';
      }
    }
  }
  if (ahead) words.push({ text: ahead.trim(), gap: ' ', typed: false });
  if (words.length > 0) words[words.length - 1].typed = false;
  const inPhrases = typedInPhrases(content);
  words.forEach((word, index) => {
    if (!word.typed) return;
    word.gap = seam(word.text, words[index + 1].text, japanese);
    word.fixed = !inPhrases && word.gap === '' && !ENDS_IN_A_PARTICLE.test(word.text);
    word.typed = inPhrases;
  });
  if (UNSPACED.test(content)) {
    words.forEach((word, index) => {
      const next = words[index + 1];
      if (next && word.gap === ' ' && LATIN_AT_END.test(word.text) && LATIN_AT_START.test(next.text)) {
        word.after = Math.max(word.after ?? 0, INSIDE_A_NAME);
      }
    });
  }
  return words;
}

const textOf = (words: Word[]) => words.map((word, index) => word.text + (index < words.length - 1 ? word.gap : '')).join('');

/** What a break between two words costs. `alone` is a word that has the line to itself. */
function breakBetween(word: Pick<Word, 'text' | 'after'>, next: Pick<Word, 'text'>, alone: boolean): number {
  const token = word.text.slice(word.text.lastIndexOf(' ') + 1);
  if (/\p{L}-$/u.test(token) && !AFTER_A_HANGING_HYPHEN.test(next.text)) return INSIDE_A_WORD;
  if (!hasWord(token)) return BEFORE_ITS_WORD;
  if (ENDS.test(token)) return AFTER_A_SENTENCE;
  if (PAUSES.test(token)) return AFTER_A_PAUSE;
  const bare = token.toLowerCase();
  if (ARTICLES.has(bare)) return AFTER_AN_ARTICLE;
  // "5 minutes" and "75 days" are one thing as well.
  if (LEADS_ON.has(bare) || /^\p{L}$/u.test(bare) || /^\d[\d.,:\u00a0\u202f]*$/.test(bare)) return Math.max(word.after ?? 0, BEFORE_ITS_WORD);
  const starts = next.text.split(' ', 1)[0].toLowerCase();
  if (!alone && (LEADS_ON.has(starts) || (word.after !== undefined && LEADS_ON_UNSPACED.has(starts)))) return BEFORE_A_PHRASE;
  if (SHORT_CAPITALS.test(token) && /^\p{Ll}/u.test(next.text)) return Math.max(word.after ?? 0, AFTER_SHORT_CAPITALS);
  return word.after ?? 0;
}

/** What the places that typed lines break at cost, on average. */
export function breaksCost(lines: string[]): number {
  if (lines.length < 2) return 0;
  const cost = (line: string, next: string) => breakBetween({ text: line }, { text: next }, !line.includes(' '));
  return lines.slice(0, -1).reduce((sum, line, index) => sum + cost(line, lines[index + 1]), 0) / (lines.length - 1);
}

/**
 * How badly `lines` read as the lines of one phrase: where they break, how far
 * they are from one length, and a short word that has a line to itself. On the
 * first line a word can stand alone ("Meet" over "Someone Real").
 */
function linesCost(lines: Word[][], widths: number[]): number {
  if (lines.length < 2) return 0;
  const longest = Math.max(...widths) || 1;
  const uneven = Math.sqrt(widths.reduce((sum, one) => sum + ((longest - one) / longest) ** 2, 0) / lines.length);
  const breaks =
    lines
      .slice(0, -1)
      .reduce((sum, line, index) => sum + breakBetween(line[line.length - 1], lines[index + 1][0], line.length === 1), 0) /
    (lines.length - 1);
  const lone = lines.filter((line, index) => index > 0 && line.length === 1 && widths[index] < longest * 0.5).length;
  return uneven + breaks + lone * LONE_WORD + runOn(lines) * SENTENCES_RUN_ON;
}

/** The share of the sentences, not counting the last one, that end in the middle of a line. */
function runOn(lines: Word[][]): number {
  const ends = lines.map((line) => line.map((word) => ENDS.test(word.text)));
  const inside = ends.reduce((sum, line) => sum + line.slice(0, -1).filter(Boolean).length, 0);
  const between = ends.slice(0, -1).filter((line) => line[line.length - 1]).length;
  return inside + between > 0 ? inside / (inside + between) : 0;
}

export interface Broken {
  content: string;
  cost: number;
  /** The width of its longest line, in the units `width` answers in. */
  longest: number;
}

/** More ways than this to break a line are not gone through. A headline has a few dozen. */
const MAX_WAYS = 4000;

/**
 * The ways to break copy into `count` lines, the one that reads best first.
 * Empty when it has fewer words than that.
 */
export function waysToBreak(content: string, count: number, width: (line: string) => number): Broken[] {
  const words = wordsOf(content);
  if (count < 1 || words.length < count) return [];
  let ways = 1;
  for (let i = 1; i < count; i++) ways = (ways * (words.length - i)) / i;
  if (ways > MAX_WAYS) return [];
  const typed = words.filter((word) => word.typed).length;
  const fixed = words.filter((word) => word.fixed).length;
  const unsure = UNSPACED.test(content) || VIETNAMESE.test(content);
  /** What it costs to break copy that came with breaks in its own way, `used` of those among them. */
  const others = (used: number): number => {
    if (typed === 0) return 0;
    if (!unsure || count === 1) return OTHER_BREAKS * (1 - used / typed);
    return UNSURE_BREAKS * (1 - used / Math.min(typed, count - 1));
  };
  const known = new Map<string, number>();
  const widthOf = (line: string) => {
    if (!known.has(line)) known.set(line, width(line));
    return known.get(line)!;
  };
  const out: Broken[] = [];
  const take = (from: number, lines: Word[][]) => {
    const left = count - lines.length;
    if (left === 1) {
      const last = lines.map((line) => line[line.length - 1]);
      if (last.filter((word) => word.fixed).length < fixed) return;
      const whole = [...lines, words.slice(from)];
      const texts = whole.map(textOf);
      const widths = texts.map(widthOf);
      const used = last.filter((word) => word.typed).length;
      out.push({ content: texts.join('\n'), cost: linesCost(whole, widths) + others(used), longest: Math.max(...widths) });
      return;
    }
    for (let to = from + 1; to <= words.length - left + 1; to++) {
      take(to, [...lines, words.slice(from, to)]);
    }
  };
  take(0, []);
  return out.sort((a, b) => a.cost - b.cost || a.longest - b.longest);
}

/** Marks that stand between the items of a list: "Listen · Learn · Relax". */
const BETWEEN_ITEMS = /\s+[·•|]\s+/;

/** The items of copy that is a short list with marks between them, or null for any other copy. */
export function listItems(content: string): string[] | null {
  const items = onOneLine(content).split(BETWEEN_ITEMS);
  return items.length >= 2 && items.every((item) => hasWord(item) && wordsOf(item).length <= 3) ? items : null;
}
