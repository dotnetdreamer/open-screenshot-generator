// Gap analysis: the tracked keywords sorted by how the user's app ranks
// against the apps the user follows, from the same daily checks as the ranks
// (keywordDays rows carry every followed app's rank from the very search the
// user's rank came from). It asks no store anything.
//
// Four lists, which can overlap:
//
//   only-them   a followed app is in the first GAP_RIVAL_TOP results while the
//               user's app is not found or below GAP_OWN_BELOW: the keywords
//               competitors win that the user is missing
//   behind      the user's app is found, and a followed app ranks higher
//   ahead       the user's app is found, above every followed app the search found
//   nobody      neither the user's app nor any followed app is found
//
// Only followed apps the newest check read count: an app followed after that
// check has no value in the row, which is "not checked", never "not found"
// (rule 58m). A keyword with no reading yet is in no list.

import { csvText } from './csv';
import { standingOf, type KeywordDay } from './keywords';
import { territoryName } from './territories';
import type { DayString } from './types';

/** A followed app this high counts as winning a keyword. */
export const GAP_RIVAL_TOP = 30;
/** The user's app below this, or not found, counts as missing it. */
export const GAP_OWN_BELOW = 100;

export type GapList = 'only-them' | 'behind' | 'ahead' | 'nobody';

export const GAP_LISTS: GapList[] = ['only-them', 'behind', 'ahead', 'nobody'];

/** The lists' names, as the screen shows them. */
export const GAP_LIST_LABELS: Record<GapList, string> = {
  'only-them': 'Competitors far ahead',
  behind: 'Competitors ahead',
  ahead: "You're ahead",
  nobody: 'No one ranks',
};

/** What each list holds, for a tooltip. */
export const GAP_LIST_HINTS: Record<GapList, string> = {
  'only-them': `A competitor is in the top ${GAP_RIVAL_TOP} and your app is below rank ${GAP_OWN_BELOW} or missing from the results`,
  behind: 'Your app appears below a competitor',
  ahead: 'Your app ranks above all competitors in the results',
  nobody: 'None of the apps being compared appear in the results',
};

export interface GapRival {
  id: string;
  /** Null: the search did not list the app. */
  rank: number | null;
}

export interface GapRow {
  term: string;
  /** The day of the newest reading. */
  date: DayString;
  /** The newest reading is older than STALE_AFTER_DAYS. */
  stale: boolean;
  /** The user's rank: null when not found. */
  own: number | null;
  /** How many apps the search listed. */
  total: number;
  /** The followed apps the newest check read, best rank first, not found last. */
  rivals: GapRival[];
  /** The best ranked followed app, when the search found one. */
  best: GapRival | null;
  /** Followed apps ranked above the user's app (every found one when the user's app is not found). */
  above: number;
  /** Followed apps the user's app outranks, the ones not found among them. */
  below: number;
  lists: GapList[];
}

/** The parts of a row that follow from the user's rank and the followed apps' ranks. */
function compare(own: number | null, rivals: GapRival[]): Pick<GapRow, 'rivals' | 'best' | 'above' | 'below' | 'lists'> {
  const sorted = [...rivals].sort((a, b) => (a.rank ?? Number.MAX_SAFE_INTEGER) - (b.rank ?? Number.MAX_SAFE_INTEGER));
  const found = sorted.filter((rival): rival is { id: string; rank: number } => typeof rival.rank === 'number');
  return {
    rivals: sorted,
    best: found[0] ?? null,
    above: own === null ? found.length : found.filter((rival) => rival.rank < own).length,
    below: own === null ? 0 : sorted.filter((rival) => rival.rank === null || rival.rank > own).length,
    lists: listsOf(own, sorted),
  };
}

function listsOf(own: number | null, rivals: GapRival[]): GapList[] {
  const found = rivals.filter((rival): rival is { id: string; rank: number } => typeof rival.rank === 'number');
  const lists: GapList[] = [];
  if (found.some((rival) => rival.rank <= GAP_RIVAL_TOP) && (own === null || own > GAP_OWN_BELOW)) lists.push('only-them');
  if (own !== null && found.some((rival) => rival.rank < own)) lists.push('behind');
  if (own !== null && rivals.length > 0 && found.every((rival) => rival.rank > own)) lists.push('ahead');
  if (own === null && rivals.length > 0 && found.length === 0) lists.push('nobody');
  return lists;
}

/**
 * One row per tracked keyword with a reading, from its rows oldest first.
 * `followed` is the ids of the apps followed now, so an app unfollowed since
 * the check is left out too.
 */
export function gapRows(terms: string[], history: Map<string, KeywordDay[]>, followed: string[], today: DayString): GapRow[] {
  const out: GapRow[] = [];
  for (const term of terms) {
    const standing = standingOf(history.get(term) ?? [], today);
    const latest = standing.latest;
    if (!latest) continue;
    const rivals = followed.filter((id) => id !== latest.appId && id in latest.rivals).map((id) => ({ id, rank: latest.rivals[id] ?? null }));
    out.push({ term, date: latest.date, stale: standing.stale, own: latest.rank, total: latest.total, ...compare(latest.rank, rivals) });
  }
  return out;
}

export function gapCounts(rows: GapRow[]): Record<GapList, number> {
  const counts: Record<GapList, number> = { 'only-them': 0, behind: 0, ahead: 0, nobody: 0 };
  for (const row of rows) for (const list of row.lists) counts[list] += 1;
  return counts;
}

/**
 * The rows of a list, seen against one followed app when `rival` is given: the
 * lists are worked out again as if that app were the only one followed.
 * Sorted by how far the user's app is from the competitor ahead of it.
 */
export function gapView(rows: GapRow[], list: GapList | 'all', rival?: string | null): GapRow[] {
  const seen = rival
    ? rows
        .filter((row) => row.rivals.some((entry) => entry.id === rival))
        .map((row) => ({ ...row, ...compare(row.own, row.rivals.filter((entry) => entry.id === rival)) }))
    : rows;
  const kept = list === 'all' ? seen : seen.filter((row) => row.lists.includes(list));
  return [...kept].sort((a, b) => gapSize(b) - gapSize(a) || a.term.localeCompare(b.term));
}

/**
 * Places between the user's app and the best followed app, the user's place
 * taken as one past the search's end when it is not found. Negative when the
 * user's app is ahead, and minus infinity when no followed app was found, so
 * those rows sort last.
 */
export function gapSize(row: Pick<GapRow, 'own' | 'best' | 'total'>): number {
  if (!row.best || typeof row.best.rank !== 'number') return Number.NEGATIVE_INFINITY;
  const own = row.own ?? row.total + 1;
  return own - row.best.rank;
}

/**
 * The Difference column in words: how many places the best followed app is
 * ahead or behind. A row whose check read none of the apps followed now
 * (each was followed after it) says Not checked, never that no one was found.
 */
export function gapWords(row: Pick<GapRow, 'own' | 'best' | 'rivals'>): { text: string; tone: 'good' | 'bad' | 'muted' } {
  if (row.rivals.length === 0) return { text: 'Not checked', tone: 'muted' };
  const best = row.best?.rank;
  if (typeof best !== 'number') return row.own === null ? { text: 'No apps rank', tone: 'muted' } : { text: 'Only your app ranks', tone: 'good' };
  if (row.own === null) return { text: "Your app is missing", tone: 'bad' };
  const places = Math.abs(row.own - best);
  const unit = places === 1 ? 'place' : 'places';
  return row.own > best ? { text: `${places} ${unit} behind`, tone: 'bad' } : { text: `${places} ${unit} ahead`, tone: 'good' };
}

/** The best competitor cell of a row with no followed app found: Not checked when its check read none of them. */
export function noBestWords(row: Pick<GapRow, 'rivals'>): 'Not checked' | 'Not found' {
  return row.rivals.length === 0 ? 'Not checked' : 'Not found';
}

/** The rows as a CSV file a spreadsheet opens: one row per keyword, with every followed app's rank. */
export function gapsCsv(rows: GapRow[], names: Map<string, string>, country: string): string {
  const apps = Array.from(new Set(rows.flatMap((row) => row.rivals.map((rival) => rival.id))));
  const header = ['Keyword', 'Country', 'Day', 'Your rank', ...apps.map((id) => names.get(id) ?? id), 'Lists'];
  const lines: Array<Array<string | number | null>> = [header];
  for (const row of rows) {
    const ranks = apps.map((id) => {
      const rival = row.rivals.find((entry) => entry.id === id);
      return rival ? rival.rank ?? 'Not found' : 'Not checked';
    });
    lines.push([row.term, territoryName(country), row.date, row.own ?? 'Not found', ...ranks, row.lists.map((list) => GAP_LIST_LABELS[list]).join('; ')]);
  }
  return csvText(lines);
}
