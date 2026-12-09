// The Google Play searches that brought people to the user's store listing,
// month by month, from the monthly traffic source files the Google Play sync
// reads (playReports.ts parseSearchTerms, playSync.ts). Kept in one meta row
// per app; "Remove the data" clears it with the rest of the report data,
// since the next sync reads the files again.
//
// Google counts visitors once a day, so a month's visitors are the sum of its
// days, and names only the terms enough people used: the rest it groups as
// "Other", which is never shown as a term.

import { readMeta, writeMeta } from './db';
import type { SearchTermCount } from './playReports';

export const searchTermKeys = {
  terms: (appId: string) => `play:search-terms:${appId}`,
  /** The version the traffic source files were last read for terms with, so files read before are read once more. */
  read: (appId: string) => `play:search-terms-read:${appId}`,
};

/** Bumped when the terms are read from the files in a new way. 2: Explore rows count too. */
export const SEARCH_TERMS_VERSION = 2;

export interface SearchTermMonths {
  /** By month ("202611"), then term. */
  months: Record<string, Record<string, SearchTermCount>>;
}

export async function readSearchTerms(appId: string): Promise<SearchTermMonths> {
  const stored = await readMeta<SearchTermMonths>(searchTermKeys.terms(appId));
  return stored && typeof stored.months === 'object' && stored.months ? stored : { months: {} };
}

/**
 * Keep the months a set of files answered for. A month a file reports
 * REPLACES that month (rule 48: Google rewrites the current month's file as
 * days come in), and a month no file in this read had stays as it was.
 */
export async function writeSearchTermMonths(appId: string, months: Map<string, Map<string, SearchTermCount>>, answered: string[]): Promise<void> {
  const stored = await readSearchTerms(appId);
  const next: SearchTermMonths = { months: { ...stored.months } };
  for (const month of answered) {
    const terms = months.get(month);
    if (terms && terms.size > 0) next.months[month] = Object.fromEntries(terms);
    else delete next.months[month];
  }
  await writeMeta(searchTermKeys.terms(appId), next);
}

/** What a term brought in its newest month with numbers: the month, the visitors and the installs. */
export interface TermMonth extends SearchTermCount {
  month: string;
}

/**
 * The newest month in which Google named a term, skipping the month in
 * progress when an earlier month named it too: a month still filling in
 * would read as a fall.
 */
export function newestMonthOf(stored: SearchTermMonths, term: string, currentMonth: string): TermMonth | null {
  const months = Object.keys(stored.months)
    .filter((month) => stored.months[month]?.[term])
    .sort()
    .reverse();
  const complete = months.find((month) => month < currentMonth);
  const month = complete ?? months[0];
  if (!month) return null;
  return { month, ...stored.months[month][term] };
}

/** Every term Google named from `fromMonth` on, most installs first, with their totals. */
export function topSearchTerms(stored: SearchTermMonths, fromMonth: string): Array<{ term: string } & SearchTermCount> {
  const totals = new Map<string, SearchTermCount>();
  for (const [month, terms] of Object.entries(stored.months)) {
    if (month < fromMonth) continue;
    for (const [term, count] of Object.entries(terms)) {
      const total = totals.get(term) ?? { visitors: 0, acquisitions: 0 };
      total.visitors += count.visitors;
      total.acquisitions += count.acquisitions;
      totals.set(term, total);
    }
  }
  return Array.from(totals, ([term, count]) => ({ term, ...count })).sort((a, b) => b.acquisitions - a.acquisitions || b.visitors - a.visitors || a.term.localeCompare(b.term));
}

/** The first day of a month ("2026-11-01" from "202611"), for dates on screen. */
export function monthDay(month: string): string {
  return `${month.slice(0, 4)}-${month.slice(4, 6)}-01`;
}
