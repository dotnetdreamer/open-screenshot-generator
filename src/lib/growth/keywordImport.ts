// Keywords from a file: a spreadsheet saved as CSV or TSV, another ASO tool's
// export, Growth's own Export CSV, or a plain list with a keyword on each line.
//
// How a file is read:
//
//   - The bytes are UTF-8, or UTF-16 when the file starts with its byte order
//     mark or has a zero in every other byte (Excel's "Unicode text" is UTF-16
//     with tabs). Bytes that aren't valid UTF-8 are read as Windows Latin 1,
//     which older versions of Excel write.
//   - The separator is whichever of tab, comma, semicolon or bar the file was
//     written with: the one that leaves no quote in the middle of a cell, then
//     the one that gives every row the same number of cells, then the one
//     that splits the first row into the most cells, in that order on a tie
//     (separatorOf). A first row none of them splits is a file of one column.
//   - When the first line names its columns, the keyword column and a country
//     column are found by name ("Keyword", "Search term", "Country",
//     "Country / Region", "Storefront" and others), so Growth's own Export CSV
//     reads back in. Some names are words people search for too ("search",
//     "location"), so the first line names columns only when it has a name
//     that can't be a keyword ("Keyword", "Search term"), or two names one of
//     which isn't a keyword's ("Term" and "Country"), and no country in it
//     ("search, US" is a keyword and its country). The preview says which
//     columns it read.
//   - With no names, every line having the same number of cells makes a
//     table, and so does a file of one line. Each column of nothing but
//     countries is a country column, as long as a column is left for the
//     keywords ("2048, US, GB" is 2048 in two countries). Words for every
//     country ("global", "worldwide") are no country in particular there. A
//     column of nothing but them is left out while another column holds the
//     keywords, except on a line with no country, where they are keywords
//     like the rest: "vpn, global, worldwide" is three keywords. Cells such
//     as "-" or "n/a" say nothing. The first other
//     column with words in it holds the keywords, or the first other column
//     with anything in it when none has words ("2048, US"). A table with words
//     in more than one column and no country column is lines of keywords, and
//     the columns with words hold them. A file of one line is a typed list
//     once its countries are out: every other cell is a keyword, split at
//     commas like the box above the table. Lines of different lengths are a
//     typed list too, where every cell is a keyword.
//   - A column of two and three letter codes in small letters is keywords,
//     though: "ai", "ar" and "id" are searches as much as they are Anguilla,
//     Argentina and Indonesia. Codes in capitals, a name, a flag or a locale
//     make it countries. Either way the preview says which it read and can
//     switch it (KeywordFile.countryColumns).
//   - The table's other columns, such as a rank or a column of "Global", are
//     left out (a file of one line leaves out only "global" beside a
//     country), and the preview names each one with what it holds and can
//     read it as keywords too (KeywordFile.leftOut): a column of numbers can be
//     ranks or games such as 2048.
//   - A cell of a table is one keyword, commas and all, as is any quoted cell:
//     only a typed list or a file of one column is split at the commas and
//     semicolons inside a line, like the box above the table.
//   - A country is a two or three letter code, an English name, a flag or a
//     locale such as en-US. UK is the United Kingdom.
//
// Nothing is cut to fit. A keyword over MAX_TERM_LENGTH characters, a country
// Growth doesn't know and whatever the list has no room for are all named in
// the preview before anything is tracked. Countries go on the list, not on a
// keyword: Growth checks every keyword in every country the list has.

import { MAX_KEYWORD_COUNTRIES, MAX_KEYWORDS, MAX_TERM_LENGTH, cleanTerm } from './keywords';
import { TERRITORY_CODES, territoryCode } from './territories';

/** The biggest file read. Growth's own export of 50 keywords in 5 countries over 90 days is about 1 MB. */
export const MAX_IMPORT_BYTES = 5 * 1024 * 1024;

// --- bytes to text ---------------------------------------------------------------------

/** Why a file gave no text to read. */
export type KeywordFileProblem = 'empty' | 'too-big' | 'spreadsheet' | 'not-text';

function startsWith(bytes: Uint8Array, prefix: number[]): boolean {
  return prefix.every((value, index) => bytes[index] === value);
}

function encodingOf(bytes: Uint8Array): 'utf-8' | 'utf-16le' | 'utf-16be' {
  if (startsWith(bytes, [0xff, 0xfe])) return 'utf-16le';
  if (startsWith(bytes, [0xfe, 0xff])) return 'utf-16be';
  if (startsWith(bytes, [0xef, 0xbb, 0xbf])) return 'utf-8';
  // UTF-16 without the mark: Latin letters put a zero in every other byte.
  const sample = bytes.subarray(0, 4096);
  let even = 0;
  let odd = 0;
  for (let index = 0; index < sample.length; index += 1) {
    if (sample[index] !== 0) continue;
    if (index % 2 === 0) even += 1;
    else odd += 1;
  }
  const pairs = Math.floor(sample.length / 2);
  if (pairs > 0 && odd >= pairs * 0.4 && even <= odd / 10) return 'utf-16le';
  if (pairs > 0 && even >= pairs * 0.4 && odd <= even / 10) return 'utf-16be';
  return 'utf-8';
}

/** A picked file's text, or why it has none Growth can read. */
export function decodeKeywordFile(bytes: Uint8Array): { text: string } | { problem: KeywordFileProblem } {
  if (bytes.length === 0) return { problem: 'empty' };
  if (bytes.length > MAX_IMPORT_BYTES) return { problem: 'too-big' };
  // Excel, Numbers and OpenDocument files are zip archives, and an old .xls an OLE one: saved as CSV, they read.
  if (startsWith(bytes, [0x50, 0x4b, 0x03, 0x04]) || startsWith(bytes, [0xd0, 0xcf, 0x11, 0xe0])) return { problem: 'spreadsheet' };
  const encoding = encodingOf(bytes);
  let text: string;
  if (encoding === 'utf-8') {
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      text = new TextDecoder('windows-1252').decode(bytes);
    }
  } else {
    text = new TextDecoder(encoding).decode(bytes);
  }
  text = text.replace(/^\u{FEFF}/u, '');
  // Text never holds a zero byte: this is a picture or some other kind of file.
  if (text.includes('\u{0}')) return { problem: 'not-text' };
  if (!text.trim()) return { problem: 'empty' };
  return { text };
}

// --- text to cells ---------------------------------------------------------------------

const SEPARATORS = ['\t', ',', ';', '|'];

/** Rows read with each separator to choose one. */
const SAMPLE_ROWS = 20;

/**
 * The separator the file was written with, or null for a file of one column.
 * The first rows are read with each separator as rowsOf reads the file, so a
 * quoted cell that runs over two lines is one cell (the eighth audit found a
 * file whose first keyword did that: its first line ended inside the quotes,
 * the file read as one column, and each keyword kept its country). Of the
 * separators that split the first row:
 *
 *   - the one with the fewest quotes in the middle of a cell. A quote opens a
 *     cell only at its start, so with any separator but the file's own, a
 *     quoted cell starts in the middle of another and the commas in it split
 *     it. The ninth audit found `US;"photo, editor, camera"` read at the
 *     commas, as seven keywords with "us" and "gb" among them;
 *   - then the one that gives every row the same number of cells;
 *   - then the one that splits the first row into the most cells;
 *   - then the first of tab, comma, semicolon and bar.
 */
export function separatorOf(text: string): string | null {
  let best: { separator: string; strays: number; even: boolean; cells: number } | null = null;
  for (const separator of SEPARATORS) {
    const sample = rowsOf(text, separator, SAMPLE_ROWS);
    const cells = sample[0]?.cells.length ?? 0;
    if (cells < 2) continue;
    const reading = {
      separator,
      strays: sample.reduce((sum, row) => sum + row.strays, 0),
      even: sample.every((row) => row.cells.length === cells),
      cells,
    };
    const better =
      !best ||
      reading.strays < best.strays ||
      (reading.strays === best.strays && (reading.even !== best.even ? reading.even : reading.cells > best.cells));
    if (better) best = reading;
  }
  return best?.separator ?? null;
}

interface FileRow {
  /** The line the row starts on, from 1. */
  line: number;
  cells: string[];
  /** Which cells were in quotes. */
  quoted: boolean[];
  /**
   * Quotes in the middle of a cell, text after a cell's closing quote, and a
   * quote never closed: each says the row was split at the wrong character.
   */
  strays: number;
}

/**
 * The rows of a separated file, quotes undone, up to `most` of them. A quoted
 * cell may hold the separator, a doubled quote or a line break. Blank rows
 * are left out.
 */
function rowsOf(text: string, separator: string | null, most = Infinity): FileRow[] {
  const rows: FileRow[] = [];
  let cells: string[] = [];
  let quotes: boolean[] = [];
  let cell = '';
  let quoted = false;
  let wasQuoted = false;
  /** The cell's closing quote has gone by. */
  let closed = false;
  /** The cell has a quote in its middle or text after its closing quote. */
  let stray = false;
  let strays = 0;
  let line = 1;
  let start = 1;
  const endCell = () => {
    cells.push(cell);
    quotes.push(wasQuoted);
    if (stray) strays += 1;
    cell = '';
    wasQuoted = false;
    closed = false;
    stray = false;
  };
  const endRow = () => {
    endCell();
    if (cells.some((value) => value.trim())) rows.push({ line: start, cells, quoted: quotes, strays });
    cells = [];
    quotes = [];
    strays = 0;
  };
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quoted) {
      if (char === '"' && text[index + 1] === '"') {
        cell += '"';
        index += 1;
      } else if (char === '"') {
        quoted = false;
        closed = true;
      } else {
        if (char === '\n' || (char === '\r' && text[index + 1] !== '\n')) line += 1;
        cell += char;
      }
      continue;
    }
    if (char === '"' && !cell.trim()) {
      quoted = true;
      wasQuoted = true;
      closed = false;
      cell = '';
    } else if (char === separator) {
      endCell();
    } else if (char === '\r' || char === '\n') {
      if (char === '\r' && text[index + 1] === '\n') index += 1;
      endRow();
      if (rows.length >= most) return rows;
      line += 1;
      start = line;
    } else {
      if (char === '"' || (closed && char.trim())) stray = true;
      cell += char;
    }
  }
  // A quote never closed.
  if (quoted) stray = true;
  if (cell || cells.length > 0) endRow();
  return rows;
}

// --- what the cells hold ---------------------------------------------------------------

const KEYWORD_HEADERS = new Set([
  'keyword',
  'keywords',
  'term',
  'terms',
  'search term',
  'search terms',
  'search',
  'searches',
  'phrase',
  'phrases',
  'keyword phrase',
  'search phrase',
  'query',
  'queries',
  'search query',
  'search queries',
  'kw',
]);
const COUNTRY_HEADERS = new Set([
  'country',
  'countries',
  'country code',
  'country/region',
  'country or region',
  'storefront',
  'store front',
  'market',
  'region',
  'territory',
  'location',
  'geo',
]);
/** Names of a keyword column that nobody searches for: alone, they still name the columns. */
const PLAIN_KEYWORD_HEADERS = new Set(['keyword', 'keywords', 'kw', 'search term', 'search terms', 'keyword phrase', 'search phrase', 'search query', 'search queries']);
/** The other columns keyword exports have. They say a line names columns, and never hold the keywords. */
const OTHER_HEADERS = new Set([
  'rank',
  'ranking',
  'position',
  'day',
  'date',
  'volume',
  'search volume',
  'popularity',
  'difficulty',
  'traffic',
  'score',
  'chance',
  'installs',
  'downloads',
  'results',
  'apps listed',
  'competition',
  'priority',
  'impressions',
  'kei',
  'change',
  'notes',
]);

/** A column name as the lists above have it: "Country / Region" is "country/region", "Keyword (en-US)" is "keyword". */
function headerName(cell: string): string {
  return cell
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[_\s]+/g, ' ')
    .replace(/\s*\/\s*/g, '/')
    .trim();
}

/** What a cell holds when it says nothing. */
const NOTHING = new Set(['', '-', 'n/a', 'none']);
/**
 * Words for every country. Where a country goes, they name no country in
 * particular. Anywhere else they are words like any other: a store page's
 * keyword field can hold "vpn,global,worldwide".
 */
const EVERYWHERE = new Set(['all', 'any', 'global', 'worldwide']);

const FLAG_A = 0x1f1e6;
const FLAG_Z = 0x1f1ff;

/** The two letter code of a country cell: a code, an English name, a flag or a locale such as en-US. Null for one Growth doesn't know. */
export function importCountry(cell: string): string | null {
  const text = cell.trim();
  const points = Array.from(text).map((char) => char.codePointAt(0) ?? 0);
  if (points.length === 2 && points.every((point) => point >= FLAG_A && point <= FLAG_Z)) {
    const code = String.fromCharCode(...points.map((point) => point - FLAG_A + 65));
    return TERRITORY_CODES.includes(code) ? code : null;
  }
  if (/^uk$/i.test(text)) return 'GB';
  const locale = /^[a-z]{2,3}[-_]([a-z]{2})$/i.exec(text);
  const code = territoryCode(locale ? locale[1] : text);
  return TERRITORY_CODES.includes(code) ? code : null;
}

/** What a file holds, before it meets a list. */
export interface KeywordFile {
  /** Each keyword, cleaned the way the list keeps it but not cut short, with its line, in file order. */
  keywords: Array<{ line: number; term: string }>;
  /** Each country named, with its code, or null and the text for one Growth doesn't know. */
  countries: Array<{ line: number; code: string | null; text: string }>;
  /** The first line named the columns. */
  header: boolean;
  /** With a header: the names of the columns the keywords and the countries came from, as the file wrote them. */
  columns?: { keyword: string; country: string | null };
  /**
   * With no header: the table's columns of nothing but countries, from 0,
   * whether they were read as countries or their cells as keywords, and the
   * countries they name, each once.
   */
  countryColumns?: { indexes: number[]; asCountries: boolean; codes: string[] };
  /**
   * With no header: the table's other columns with something in them, from 0,
   * which the keywords leave out unless the preview added them, each with
   * its cells, each once.
   */
  leftOut?: Array<{ index: number; added: boolean; cells: string[] }>;
}

/** How the preview asked for a table with no header to be read. */
export interface KeywordFileChoices {
  /** True reads the columns of countries as countries, false their cells as keywords. */
  asCountries?: boolean;
  /** Columns, from 0, to read as keywords as well. */
  added?: number[];
}

function addKeywords(file: KeywordFile, line: number, cell: string, split: boolean): void {
  // In a typed list, a line can hold a few keywords, as a store page's keyword field does.
  for (const part of split ? cell.split(/[,\n\r;，、]/) : [cell]) {
    const term = cleanTerm(part);
    if (/[\p{L}\p{N}]/u.test(term)) file.keywords.push({ line, term });
  }
}

function addCountries(file: KeywordFile, line: number, cell: string): void {
  // "Korea, Republic of" is one country; "US, GB" is two.
  const whole = importCountry(cell);
  const parts = whole ? [cell] : cell.split(/[,;|]/);
  for (const part of parts) {
    const text = part.trim();
    if (NOTHING.has(text.toLowerCase()) || EVERYWHERE.has(text.toLowerCase())) continue;
    file.countries.push({ line, code: importCountry(text), text });
  }
}

/** The cells of one column that say something. */
function columnCells(rows: FileRow[], column: number): string[] {
  return rows.map((row) => (row.cells[column] ?? '').trim()).filter((cell) => !NOTHING.has(cell.toLowerCase()));
}

/** The cells of one column that could name a country: the words for every country are left out. */
function countryCells(rows: FileRow[], column: number): string[] {
  return columnCells(rows, column).filter((cell) => !EVERYWHERE.has(cell.toLowerCase()));
}

/** Whether a column of countries reads as countries without being told: a name, a flag or a locale in it, or codes mostly in capitals. */
function looksLikeCountries(cells: string[]): boolean {
  const codes = cells.filter((cell) => /^[a-z]{2,3}$/i.test(cell));
  if (codes.length < cells.length) return true;
  return codes.filter((cell) => cell === cell.toUpperCase()).length * 2 > codes.length;
}

/** Whether a file's first line names its columns, as the comment at the top of this file says. */
function namesColumns(rows: FileRow[]): boolean {
  const cells = rows[0].cells;
  const names = cells.map(headerName);
  const known = (name: string) => KEYWORD_HEADERS.has(name) || COUNTRY_HEADERS.has(name) || OTHER_HEADERS.has(name) || PLAIN_KEYWORD_HEADERS.has(name);
  // "search, US" is a keyword and where to check it. (A name such as "Geo" is also a country code, so names don't count.)
  if (cells.some((cell, index) => !known(names[index]) && importCountry(cell) !== null)) return false;
  if (names.some((name) => PLAIN_KEYWORD_HEADERS.has(name))) return true;
  const named = names.filter(known);
  if (named.length >= 2 && named.some((name) => COUNTRY_HEADERS.has(name) || OTHER_HEADERS.has(name))) return true;
  // A country column's name over countries: "Country" above "Germany".
  return names.some((name, column) => {
    if (!COUNTRY_HEADERS.has(name)) return false;
    const below = countryCells(rows.slice(1), column);
    return below.length > 0 && below.every((cell) => importCountry(cell) !== null);
  });
}

/**
 * Read a file's keywords and countries, as the comment at the top of this
 * file says. `choices` overrule the guesses about a table with no header:
 * how its column of countries is read, and which other columns hold
 * keywords too.
 */
export function readKeywordFile(text: string, choices: KeywordFileChoices = {}): KeywordFile {
  const rows = rowsOf(text, separatorOf(text));
  const file: KeywordFile = { keywords: [], countries: [], header: false };
  if (rows.length === 0) return file;
  const width = rows[0].cells.length;
  const names = rows[0].cells.map(headerName);
  // Words for every country aren't a column's words: a column of "Global" alone is left out, and the preview names it.
  const words = (body: FileRow[], column: number) => countryCells(body, column).some((cell) => /\p{L}/u.test(cell));
  let keywordColumns: number[];
  let countryColumns: number[] = [];
  let body = rows;
  // Cells of a table are one keyword each; a typed list or a file of one column is split like the box above the table.
  let split = false;
  if (namesColumns(rows)) {
    file.header = true;
    body = rows.slice(1);
    let keywordColumn = names.findIndex((name) => PLAIN_KEYWORD_HEADERS.has(name) || KEYWORD_HEADERS.has(name));
    const countryColumn = names.findIndex((name) => COUNTRY_HEADERS.has(name));
    // No column named for the keywords: the first other one with words in it.
    if (keywordColumn < 0) keywordColumn = names.findIndex((name, column) => column !== countryColumn && !OTHER_HEADERS.has(name) && words(body, column));
    if (keywordColumn < 0) return file;
    file.columns = { keyword: rows[0].cells[keywordColumn].trim(), country: countryColumn >= 0 ? rows[0].cells[countryColumn].trim() : null };
    keywordColumns = [keywordColumn];
    if (countryColumn >= 0) countryColumns = [countryColumn];
  } else {
    if (!rows.every((row) => row.cells.length === width)) {
      for (const row of rows) row.cells.forEach((cell, index) => addKeywords(file, row.line, cell, !row.quoted[index]));
      return file;
    }
    if (width === 1) {
      split = true;
      keywordColumns = [0];
    } else {
      const filled = names.map((_, column) => column).filter((column) => columnCells(rows, column).length > 0);
      // Columns of nothing but countries, with something in another column to be the keywords.
      const candidates = filled.filter((column) => {
        const named = countryCells(rows, column);
        return named.length > 0 && named.every((cell) => importCountry(cell) !== null) && filled.some((other) => other !== column);
      });
      const looking = candidates.filter((column) => looksLikeCountries(countryCells(rows, column)));
      let offered = looking.length > 0 ? looking : candidates;
      // A column stays for the keywords, even on a line of nothing but countries.
      if (offered.length > 0 && filled.every((column) => offered.includes(column))) offered = offered.slice(0, -1);
      // Columns of nothing but "global" or "worldwide". Beside countries they
      // say where rather than what, so they are left out and named, and the
      // preview can read each one as keywords (seventh audit: read as one more
      // column of countries, "photo editor,US,global,worldwide" could never be
      // three keywords in the United States).
      const everywhere = filled.filter((column) => countryCells(rows, column).length === 0);
      if (offered.length > 0) {
        const asCountries = choices.asCountries ?? looking.length > 0;
        const codes = Array.from(new Set(offered.flatMap((column) => countryCells(rows, column).map((cell) => importCountry(cell) as string))));
        file.countryColumns = { indexes: offered, asCountries, codes };
        if (asCountries) countryColumns = offered;
      }
      const rest = filled.filter((column) => !countryColumns.includes(column));
      // Country columns read as keywords hold keywords, "Global" and all.
      const asKeywords = file.countryColumns && !file.countryColumns.asCountries ? file.countryColumns.indexes : [];
      const withWords = rest.filter((column) => words(rows, column) || asKeywords.includes(column));
      if (rows.length === 1) {
        // One line is a typed list once its countries are out: every other
        // cell, split like the box above the table. Beside countries, a cell
        // of "global" is left out too, unless nothing else is left.
        const where = countryColumns.length > 0 ? rest.filter((column) => everywhere.includes(column)) : [];
        keywordColumns = where.length < rest.length ? rest.filter((column) => !where.includes(column)) : rest;
        split = true;
      } else if (countryColumns.length === 0 && withWords.length > 1) {
        // Words in more than one column and no countries: lines of keywords that happen to be as long as each other.
        keywordColumns = withWords;
        split = true;
      } else {
        // The first column with words in it, as a rank or a score column comes
        // before the keywords in some exports, else the first with anything in it.
        keywordColumns = [withWords[0] ?? rest[0] ?? 0];
      }
      const others = rest.filter((column) => !keywordColumns.includes(column));
      const added = others.filter((column) => choices.added?.includes(column));
      file.leftOut = others.map((index) => ({ index, added: added.includes(index), cells: Array.from(new Set(columnCells(rows, index))) }));
      keywordColumns = [...keywordColumns, ...added].sort((a, b) => a - b);
    }
  }
  for (const row of body) {
    for (const column of keywordColumns) addKeywords(file, row.line, row.cells[column] ?? '', split && !row.quoted[column]);
    for (const column of countryColumns) addCountries(file, row.line, row.cells[column] ?? '');
  }
  return file;
}

// --- what importing it would do ----------------------------------------------------------

export interface KeywordImportPlan {
  /** New keywords that fit on the list, in file order. */
  terms: string[];
  /** Keywords in the file the list tracks already. */
  already: string[];
  /** New keywords past the list's MAX_KEYWORDS. */
  overLimit: string[];
  /** Keywords longer than MAX_TERM_LENGTH characters, left out, with the line each is on. */
  tooLong: Array<{ line: number; term: string }>;
  /** Countries the file names that the list doesn't check yet, as many as fit. */
  countries: string[];
  /** Countries named past the list's MAX_KEYWORD_COUNTRIES. */
  countriesOverLimit: string[];
  /** What the file wrote where a country goes, when Growth doesn't know the country. */
  unknownCountries: string[];
}

/** What importing `file` would do to a list tracking `list.terms` in `list.countries`: each keyword once, nothing cut short. */
export function planKeywordImport(file: KeywordFile, list: { terms: string[]; countries: string[] }): KeywordImportPlan {
  const plan: KeywordImportPlan = { terms: [], already: [], overLimit: [], tooLong: [], countries: [], countriesOverLimit: [], unknownCountries: [] };
  const tracked = new Set(list.terms);
  const seen = new Set<string>();
  let room = Math.max(0, MAX_KEYWORDS - list.terms.length);
  for (const { line, term } of file.keywords) {
    if (seen.has(term)) continue;
    seen.add(term);
    if (Array.from(term).length > MAX_TERM_LENGTH) plan.tooLong.push({ line, term });
    else if (tracked.has(term)) plan.already.push(term);
    else if (room > 0) {
      plan.terms.push(term);
      room -= 1;
    } else plan.overLimit.push(term);
  }
  const named = new Set(list.countries);
  const unknown = new Set<string>();
  let countryRoom = Math.max(0, MAX_KEYWORD_COUNTRIES - list.countries.length);
  for (const { code, text } of file.countries) {
    if (!code) {
      if (!unknown.has(text.toLowerCase())) plan.unknownCountries.push(text);
      unknown.add(text.toLowerCase());
      continue;
    }
    if (named.has(code)) continue;
    named.add(code);
    if (countryRoom > 0) {
      plan.countries.push(code);
      countryRoom -= 1;
    } else plan.countriesOverLimit.push(code);
  }
  return plan;
}
