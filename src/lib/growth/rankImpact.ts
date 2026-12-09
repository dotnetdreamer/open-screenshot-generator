// How the tracked keywords' ranks moved after each change to the user's own
// store page, 7, 14 and 28 days after the change went live, per country.
//
// A change is everything that went live on one day: a new version, new
// screenshots, a store page change, a new price or an in-app event. A
// screenshots or store page change counts from the release of the version it
// went out with (`liveDateFor`, rule 50), since the store shows nothing new
// before then; one still waiting for its version is left out. Featuring and
// ad campaigns are not the user's page, so they are not measured here.
//
// Each keyword compares its last reading before the change (at most
// BASELINE_DAYS before it) with the first reading on or after the window's
// day (at most AFTER_SLACK_DAYS late). Growth checks only while the app is
// open, so a window can have no reading, and then it says so rather than
// stretch to another day. Other changes that went live between the readings
// compared are named, since the numbers cover them too: from the earliest
// reading before the change to the latest one after the window's day.
// Nothing here says a change moved a rank, only what moved after it.

import { addDays, daysBetween } from './dates';
import { liveDateFor } from './impact';
import type { KeywordDay } from './keywords';
import type { DayString, TimelineEvent, TimelineEventKind } from './types';

export const IMPACT_WINDOWS = [7, 14, 28] as const;
export type ImpactDays = (typeof IMPACT_WINDOWS)[number];
/** A reading at most this many days before a change is its starting point. */
export const BASELINE_DAYS = 7;
/** A window's reading may come this many days after its day. */
export const AFTER_SLACK_DAYS = 3;
/** The kinds of change measured: the user's own page, version and price. */
export const MEASURED_KINDS: TimelineEventKind[] = ['listing', 'screenshots', 'release', 'price', 'in-app-event'];

/** Everything that went live on the user's page on one day. */
export interface ListingChangeDay {
  /** `change:` and the day. */
  id: string;
  date: DayString;
  events: TimelineEvent[];
  kinds: TimelineEventKind[];
}

/** The changes, newest first, one per day they went live. */
export function changeDays(events: TimelineEvent[]): ListingChangeDay[] {
  const byDay = new Map<DayString, TimelineEvent[]>();
  for (const event of events) {
    if (!MEASURED_KINDS.includes(event.kind)) continue;
    const day = liveDateFor(event, events);
    if (!day) continue;
    const list = byDay.get(day) ?? [];
    list.push(event);
    byDay.set(day, list);
  }
  return Array.from(byDay.entries())
    .sort((a, b) => b[0].localeCompare(a[0]))
    .map(([date, list]) => ({
      id: `change:${date}`,
      date,
      events: list,
      kinds: MEASURED_KINDS.filter((kind) => list.some((event) => event.kind === kind)),
    }));
}

/** A keyword's rank before the change and in the window: null is not found. */
export interface KeywordMove {
  term: string;
  before: number | null;
  after: number | null;
  /** The days the two readings come from, and how many apps each search listed. */
  beforeDate: DayString;
  afterDate: DayString;
  beforeTotal: number;
  afterTotal: number;
}

export type ImpactStatus = 'waiting' | 'no-baseline' | 'no-check' | 'measured';

export interface ImpactWindow {
  days: ImpactDays;
  /** The change's day plus `days`. */
  due: DayString;
  status: ImpactStatus;
  /** Keywords with a reading both before and in the window. */
  moves: KeywordMove[];
  /** The middle of the places moved, among keywords found both times: positive is up. Null with none. */
  median: number | null;
  /** Found both times, and higher or lower now. */
  rose: number;
  fell: number;
  /** The same place, or not found both times. */
  same: number;
  /** Not found before and found in the window, and the other way round. */
  found: number;
  lost: number;
  /** Visibility over the keywords in `moves`, before and in the window, when a weighting was passed in. */
  visibility: { before: number; after: number; change: number } | null;
  /** Other changes that went live between the readings compared, by id: a reading after can come AFTER_SLACK_DAYS late. */
  overlaps: string[];
}

export interface RankImpact {
  change: ListingChangeDay;
  country: string;
  /** The newest day a starting reading comes from, null when no keyword has one. */
  baseline: DayString | null;
  windows: ImpactWindow[];
}

/** 0 to 100 over keywords and their ranks, as the screen counts visibility (keywordScores.ts). */
export type VisibilityOf = (keywords: Array<{ term: string; rank: number | null }>) => number | null;

export interface RankImpactInput {
  /** The user's timeline events, every kind: the ones measured are picked here. */
  events: TimelineEvent[];
  /** One country's rows by keyword, oldest first. */
  history: Map<string, KeywordDay[]>;
  /** The keywords tracked now. */
  terms: string[];
  country: string;
  today: DayString;
  visibility?: VisibilityOf;
  /** The newest changes to measure. 12 by default. */
  limit?: number;
}

/** The newest row dated from `from` to `to`, both included, from rows oldest first. */
function lastBetween(rows: KeywordDay[], from: DayString, to: DayString): KeywordDay | undefined {
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    const date = rows[index].date;
    if (date < from) return undefined;
    if (date <= to) return rows[index];
  }
  return undefined;
}

/** The oldest row dated from `from` to `to`, both included, from rows oldest first. */
function firstBetween(rows: KeywordDay[], from: DayString, to: DayString): KeywordDay | undefined {
  for (const row of rows) {
    if (row.date > to) return undefined;
    if (row.date >= from) return row;
  }
  return undefined;
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

const round1 = (value: number) => Math.round(value * 10) / 10;

/** The tracked keywords' moves after each change, newest change first. */
export function rankImpacts(input: RankImpactInput): RankImpact[] {
  const changes = changeDays(input.events);
  const out: RankImpact[] = [];
  for (const change of changes.slice(0, input.limit ?? 12)) {
    const starts = new Map<string, KeywordDay>();
    for (const term of input.terms) {
      const start = lastBetween(input.history.get(term) ?? [], addDays(change.date, -BASELINE_DAYS), addDays(change.date, -1));
      if (start) starts.set(term, start);
    }
    const baseline = starts.size > 0 ? Array.from(starts.values()).reduce((newest, row) => (row.date > newest ? row.date : newest), '') : null;
    const windows = IMPACT_WINDOWS.map((days): ImpactWindow => {
      const due = addDays(change.date, days);
      const moves: KeywordMove[] = [];
      for (const [term, start] of starts) {
        const end = firstBetween(input.history.get(term) ?? [], due, addDays(due, AFTER_SLACK_DAYS));
        if (end) moves.push({ term, before: start.rank, after: end.rank, beforeDate: start.date, afterDate: end.date, beforeTotal: start.total, afterTotal: end.total });
      }
      // The days the compared readings span. A change on the same day as a
      // reading is named too, since the reading may have come after it.
      const from = moves.reduce((earliest, move) => (move.beforeDate < earliest ? move.beforeDate : earliest), change.date);
      const to = moves.reduce((latest, move) => (move.afterDate > latest ? move.afterDate : latest), due);
      const overlaps = changes.filter((other) => other.id !== change.id && other.date >= from && other.date <= to).map((other) => other.id);
      // With no reading before the change there is nothing to compare, now or later.
      const status: ImpactStatus =
        starts.size === 0
          ? 'no-baseline'
          : input.today < due
            ? 'waiting'
            : moves.length > 0
              ? 'measured'
              : daysBetween(due, input.today) <= AFTER_SLACK_DAYS
                ? 'waiting'
                : 'no-check';
      const both = moves.filter((move): move is KeywordMove & { before: number; after: number } => typeof move.before === 'number' && typeof move.after === 'number');
      const visibility = (() => {
        if (status !== 'measured' || !input.visibility) return null;
        const before = input.visibility(moves.map((move) => ({ term: move.term, rank: move.before })));
        const after = input.visibility(moves.map((move) => ({ term: move.term, rank: move.after })));
        return before === null || after === null ? null : { before: round1(before), after: round1(after), change: round1(after - before) };
      })();
      return {
        days,
        due,
        status,
        moves: status === 'measured' ? moves : [],
        median: status === 'measured' ? median(both.map((move) => move.before - move.after)) : null,
        rose: status === 'measured' ? both.filter((move) => move.after < move.before).length : 0,
        fell: status === 'measured' ? both.filter((move) => move.after > move.before).length : 0,
        same:
          status === 'measured'
            ? moves.filter((move) => move.before === move.after).length
            : 0,
        found: status === 'measured' ? moves.filter((move) => move.before === null && typeof move.after === 'number').length : 0,
        lost: status === 'measured' ? moves.filter((move) => typeof move.before === 'number' && move.after === null).length : 0,
        visibility,
        overlaps,
      };
    });
    out.push({ change, country: input.country, baseline, windows });
  }
  return out;
}
