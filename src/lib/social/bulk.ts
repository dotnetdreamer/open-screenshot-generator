// Bulk tools: one caption template for a batch of files, and a CSV that
// gives each file its own caption, time and networks.
//
// The template's {name} is the file's name without its extension, {n} its
// place in the batch counting from 1, and {date} the day it goes out. The CSV
// has a `file` column, matched to the files by name, plus any of `caption`,
// `date`, `time` and `platforms`. Captions in a CSV often run over several
// lines inside quotes, which is why this reads quotes before line breaks.

import { fromZoned } from './tz';
import { NETWORK_IDS, type NetworkId } from './types';

export interface TemplateValues {
  name: string;
  n: number;
  /** The day the post goes out, already written for people. */
  date: string;
}

export function fileStem(fileName: string): string {
  const base = fileName.split(/[\\/]/).pop() ?? fileName;
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(0, dot) : base;
}

export function fillTemplate(template: string, values: TemplateValues): string {
  return template.replace(/\{(name|n|date)\}/g, (_, key: 'name' | 'n' | 'date') => (key === 'n' ? String(values.n) : values[key]));
}

/** The caption a post ends up with: the template's words instead of its own, or after them. */
export function applyTemplate(existing: string, filled: string, mode: 'replace' | 'append'): string {
  if (mode === 'replace' || !existing.trim()) return filled;
  if (!filled.trim()) return existing;
  return `${existing.replace(/\s+$/, '')}\n\n${filled}`;
}

/** Rows of cells. Commas, semicolons (Excel in much of Europe) or tabs, whichever the header uses most. */
export function parseCsv(text: string): string[][] {
  const source = text.replace(/^\u{FEFF}/u, '');
  const headerEnd = source.search(/\r?\n/);
  const header = headerEnd === -1 ? source : source.slice(0, headerEnd);
  const counts = { ',': header.split(',').length, ';': header.split(';').length, '\t': header.split('\t').length };
  const delimiter = (Object.keys(counts) as Array<keyof typeof counts>).reduce((best, key) => (counts[key] > counts[best] ? key : best), ',');
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    if (quoted) {
      if (char === '"') {
        if (source[index + 1] === '"') {
          cell += '"';
          index += 1;
        } else quoted = false;
      } else cell += char;
      continue;
    }
    if (char === '"' && cell === '') quoted = true;
    else if (char === delimiter) {
      row.push(cell);
      cell = '';
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && source[index + 1] === '\n') index += 1;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += char;
  }
  if (cell !== '' || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((cells) => cells.some((value) => value.trim() !== ''));
}

export interface CsvRow {
  /** The row's line in the sheet, counting the header as 1. */
  line: number;
  file: string;
  caption?: string;
  date?: string;
  time?: string;
  platforms?: NetworkId[];
  /** Words in the platforms cell that aren't a network the app knows. */
  unknownPlatforms?: string[];
}

const ALIASES: Record<string, NetworkId> = {
  twitter: 'x',
  'x (twitter)': 'x',
  ig: 'instagram',
  insta: 'instagram',
  fb: 'facebook',
  yt: 'youtube',
  'youtube shorts': 'youtube',
  shorts: 'youtube',
  li: 'linkedin',
  bsky: 'bluesky',
  tt: 'tiktok',
  pin: 'pinterest',
};

function networkNamed(word: string): NetworkId | undefined {
  return (NETWORK_IDS as string[]).includes(word) ? (word as NetworkId) : ALIASES[word];
}

/** "Instagram, TikTok", "ig;fb", "x and bluesky" or "youtube tiktok". */
export function readPlatforms(value: string): { networks: NetworkId[]; unknown: string[] } {
  const networks: NetworkId[] = [];
  const unknown: string[] = [];
  const add = (network: NetworkId) => {
    if (!networks.includes(network)) networks.push(network);
  };
  for (const chunk of value.split(/[,;|/+]|\band\b/i)) {
    const words = chunk.trim().toLowerCase();
    if (!words) continue;
    const whole = networkNamed(words);
    if (whole) {
      add(whole);
      continue;
    }
    for (const word of words.split(/\s+/)) {
      const network = networkNamed(word);
      if (network) add(network);
      else unknown.push(word);
    }
  }
  return { networks, unknown };
}

/** The rows of a bulk CSV, and what in it couldn't be read, in sentences. */
export function readBulkCsv(text: string): { rows: CsvRow[]; problems: string[] } {
  const table = parseCsv(text);
  const problems: string[] = [];
  if (table.length === 0) return { rows: [], problems: ['The CSV is empty'] };
  const header = table[0].map((cell) => cell.trim().toLowerCase());
  const column = (...names: string[]) => header.findIndex((cell) => names.includes(cell));
  const file = column('file', 'filename', 'file name', 'name');
  const caption = column('caption', 'text', 'description');
  const date = column('date', 'day');
  const time = column('time', 'hour');
  const platforms = column('platforms', 'platform', 'networks', 'network');
  if (file === -1) return { rows: [], problems: ['The CSV needs a column called file with each file name'] };
  const rows: CsvRow[] = [];
  table.slice(1).forEach((cells, index) => {
    const line = index + 2;
    const name = (cells[file] ?? '').trim();
    if (!name) {
      problems.push(`Line ${line} has no file name`);
      return;
    }
    const row: CsvRow = { line, file: name };
    if (caption !== -1 && cells[caption] !== undefined) row.caption = cells[caption];
    if (date !== -1 && cells[date]?.trim()) row.date = cells[date].trim();
    if (time !== -1 && cells[time]?.trim()) row.time = cells[time].trim();
    if (platforms !== -1 && cells[platforms]?.trim()) {
      const read = readPlatforms(cells[platforms]);
      row.platforms = read.networks;
      if (read.unknown.length > 0) {
        row.unknownPlatforms = read.unknown;
        problems.push(`Line ${line}: ${read.unknown.join(', ')} isn't a network the app knows`);
      }
    }
    rows.push(row);
  });
  return { rows, problems };
}

/**
 * What a CSV row does to a batch row's networks. A platforms cell, when there
 * is one, decides them even when nothing in it could be read (no networks,
 * so no accounts): a typo never falls back to every ticked account. A cell
 * with a word the app doesn't know holds the row back as a draft, with the
 * reason, so nothing goes out on a guess.
 */
export function csvNetworks(csv: CsvRow, before: { networks?: NetworkId[]; hold?: string }): { networks?: NetworkId[]; hold?: string } {
  if (csv.platforms === undefined) return before;
  const unknown = csv.unknownPlatforms ?? [];
  if (unknown.length === 0) return { networks: csv.platforms };
  const named = unknown.length === 1 ? `${unknown[0]}, which isn't a network the app knows` : `${unknown.join(' and ')}, which aren't networks the app knows`;
  return { networks: csv.platforms, hold: `The CSV names ${named}, so this post is saved as a draft. Fix the CSV and load it again, or open the post to finish it` };
}

/** The CSV row for each file, by name with or without the extension, ignoring case. */
export function matchRows(rows: CsvRow[], fileNames: string[]): Map<string, CsvRow> {
  const byName = new Map<string, CsvRow>();
  for (const row of rows) {
    byName.set(row.file.toLowerCase(), row);
    byName.set(fileStem(row.file).toLowerCase(), row);
  }
  const matched = new Map<string, CsvRow>();
  for (const name of fileNames) {
    const row = byName.get(name.toLowerCase()) ?? byName.get(fileStem(name).toLowerCase());
    if (row) matched.set(name, row);
  }
  return matched;
}

/** A date such as 2026-12-31, 31/12/2026 or 31.12.2026 (day first). */
export function readDate(value: string): { year: number; month: number; day: number } | null {
  const trimmed = value.trim();
  let match = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(trimmed);
  if (match) return checkDate(Number(match[1]), Number(match[2]), Number(match[3]));
  match = /^(\d{1,2})[./](\d{1,2})[./](\d{4})$/.exec(trimmed);
  if (match) return checkDate(Number(match[3]), Number(match[2]), Number(match[1]));
  return null;
}

function checkDate(year: number, month: number, day: number) {
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCMonth() !== month - 1) return null;
  return { year, month, day };
}

/** A time such as 18:00, 6:00 PM, 6pm or 0930. Minutes after midnight. */
export function readTime(value: string): number | null {
  const trimmed = value.trim().toLowerCase().replace(/\s+/g, '');
  const match = /^(\d{1,2})(?::?(\d{2}))?(am|pm|a\.m\.|p\.m\.)?$/.exec(trimmed);
  if (!match) return null;
  let hour = Number(match[1]);
  const minute = match[2] ? Number(match[2]) : 0;
  const half = match[3]?.replace(/\./g, '');
  if (half) {
    if (hour < 1 || hour > 12) return null;
    if (half === 'pm' && hour !== 12) hour += 12;
    if (half === 'am' && hour === 12) hour = 0;
  }
  if (hour > 23 || minute > 59) return null;
  return hour * 60 + minute;
}

/** A row's time as an instant in `zone`, or null when it has no usable date. A date with no time goes out at `defaultMinute`. */
export function rowTime(row: Pick<CsvRow, 'date' | 'time'>, zone: string, defaultMinute: number): number | null {
  if (!row.date) return null;
  const date = readDate(row.date);
  if (!date) return null;
  const minute = row.time ? readTime(row.time) : defaultMinute;
  if (minute === null) return null;
  return fromZoned({ ...date, hour: Math.floor(minute / 60), minute: minute % 60 }, zone);
}

/** A starter CSV for the files in a batch, for people who'd rather fill it in a spreadsheet. */
export function sampleCsv(fileNames: string[]): string {
  const quote = (value: string) => (/[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value);
  const lines = ['file,caption,date,time,platforms'];
  for (const name of fileNames) lines.push(`${quote(name)},,,,`);
  return `${lines.join('\n')}\n`;
}
