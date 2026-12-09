// Get taps per product page view, for the default page and each custom
// product page, from the Detailed App Store Discovery and Engagement report,
// the one report with a `Page Title` column (analyticsReport.ts). Apple files
// every impression under no page, so a page has no impressions of its own;
// its rate is its Get taps over its product page views. That is not App Store
// Connect's conversion rate, which is downloads over unique impressions.
//
// The Detailed report holds the same counts as the Standard one, split
// finer, and Apple applies extra privacy measures to it, so the pages' sums
// can come out below the totals and are never added to them (rule 49). It is
// kept apart, in one meta row per app: the days, and on each day the counts
// per page. A file REPLACES the days it reports, as every feed does (rule
// 48); a day the file covers with no row is an empty day only where nothing
// is stored for it yet.

import { addDays, dayRange } from './dates';
import { DEFAULT_PAGE, type PageCounts } from './analyticsReport';
import { dayValues } from './metrics';
import type { DayRecord, DayString } from './types';

export const productPagesKey = (appId: string) => `pages:days:${appId}`;

/** Days kept: a year and a month, more than any window the screens show. */
const DAYS_KEPT = 400;

/** The window the Overview card shows. */
export const PAGE_WINDOW_DAYS = 28;

export interface ProductPagesRecord {
  appId: string;
  /** Per day, per page key (DEFAULT_PAGE or the custom page's name). */
  days: Record<DayString, Record<string, PageCounts>>;
}

/** Several segments of one file in one map, their counts added: a file's parts are pieces of the same days. */
export function combinePageDays(parts: Array<Map<DayString, Record<string, PageCounts>>>): Map<DayString, Record<string, PageCounts>> {
  const out = new Map<DayString, Record<string, PageCounts>>();
  for (const part of parts) {
    for (const [date, pages] of part) {
      const day = out.get(date) ?? {};
      out.set(date, day);
      for (const [title, counts] of Object.entries(pages)) {
        const target = (day[title] ??= { views: 0, gets: 0 });
        target.views += counts.views;
        target.gets += counts.gets;
      }
    }
  }
  return out;
}

/**
 * The record with one file in it: the file's days replace what is stored for
 * them, and the days it covers without rows become empty days where nothing
 * is stored yet. Only the newest DAYS_KEPT days stay.
 */
export function mergePageFile(
  record: ProductPagesRecord,
  file: Map<DayString, Record<string, PageCounts>>,
  covered: Iterable<DayString>
): ProductPagesRecord {
  const days = { ...record.days };
  for (const [date, pages] of file) days[date] = pages;
  for (const date of covered) if (!(date in days)) days[date] = {};
  const kept = Object.keys(days).sort().slice(-DAYS_KEPT);
  return { appId: record.appId, days: Object.fromEntries(kept.map((date) => [date, days[date]])) };
}

/** One page over a window. */
export interface PageRow {
  /** DEFAULT_PAGE, or the custom page's name. */
  key: string;
  isDefault: boolean;
  views: number;
  gets: number;
  /** Get taps over product page views; null without views. */
  tapRate: number | null;
  /** The page's tap rate over the default page's: below 1 is below it. Null when either has none. */
  ratio: number | null;
}

/** The window the card shows: PAGE_WINDOW_DAYS ending at `through`, the newest day every feed has reported. */
export function pageWindow(through: DayString): { from: DayString; to: DayString } {
  return { from: addDays(through, -(PAGE_WINDOW_DAYS - 1)), to: through };
}

/** Days of the window the record has an entry for, rows or not. */
export function coveredDays(record: ProductPagesRecord | null, window: { from: DayString; to: DayString }): number {
  if (!record) return 0;
  return dayRange(window.from, window.to).filter((date) => date in record.days).length;
}

/** Every page over the window: the default page first, then the custom pages by product page views. */
export function productPageRows(record: ProductPagesRecord | null, window: { from: DayString; to: DayString }): PageRow[] {
  if (!record) return [];
  const totals = new Map<string, PageCounts>();
  for (const date of dayRange(window.from, window.to)) {
    for (const [key, counts] of Object.entries(record.days[date] ?? {})) {
      const total = totals.get(key) ?? { views: 0, gets: 0 };
      total.views += counts.views;
      total.gets += counts.gets;
      totals.set(key, total);
    }
  }
  const rate = (counts: PageCounts) => (counts.views > 0 ? counts.gets / counts.views : null);
  const base = totals.get(DEFAULT_PAGE);
  const baseRate = base ? rate(base) : null;
  const rows = Array.from(totals, ([key, counts]): PageRow => {
    const tapRate = rate(counts);
    return {
      key,
      isDefault: key === DEFAULT_PAGE,
      views: counts.views,
      gets: counts.gets,
      tapRate,
      ratio: key !== DEFAULT_PAGE && tapRate !== null && baseRate ? tapRate / baseRate : null,
    };
  });
  return rows.sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || b.views - a.views || a.key.localeCompare(b.key));
}

/**
 * The product page views the Standard report has on the days of the window
 * the split by page covers, the number the split is held up against: a split
 * of seven days goes against those seven days, not all 28. Null when the
 * Standard report has none of them.
 */
export function standardPageViews(byDate: Map<DayString, DayRecord>, window: { from: DayString; to: DayString }, record: ProductPagesRecord | null): number | null {
  if (!record) return null;
  let total: number | null = null;
  for (const date of dayRange(window.from, window.to)) {
    if (!(date in record.days)) continue;
    const views = dayValues(byDate.get(date), date).pageViews;
    if (views !== null) total = (total ?? 0) + views;
  }
  return total;
}

/**
 * Whether the split by page holds too little to compare pages with: under
 * half of the product page views the Standard report has for the same days.
 * Apple leaves small numbers out of the Detailed report. On 2026-12-05 a small
 * app's 22 daily Detailed files held none of the 265 product page views its
 * Standard files had, and 18 of its 45 Get taps, so its table read
 * "0 page views, 6 Get taps".
 */
export function splitTooThin(rows: PageRow[], standardViews: number | null): boolean {
  if (!standardViews) return false;
  return rows.reduce((total, row) => total + row.views, 0) < standardViews / 2;
}

/**
 * What the Overview card shows. Nothing when the split covers none of the
 * days, or when the Standard report has no page views to hold it against.
 * The note when the split is too thin, which includes a split that names no
 * page at all: a small app's Detailed files can hold no rows for its pages.
 * Otherwise the table.
 */
export function pagesCardState(rows: PageRow[], covered: number, standardViews: number | null): 'none' | 'thin' | 'table' {
  if (rows.length === 0 && (covered === 0 || !standardViews)) return 'none';
  return splitTooThin(rows, standardViews) ? 'thin' : 'table';
}
