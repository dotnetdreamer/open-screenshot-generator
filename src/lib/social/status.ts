// What one run of a post looks like right now, from its deliveries: the
// calendar's colours, the List view's labels and the filter all read this.
// Pure, so it is tested without a database.

import { LATE_LIMIT, repeatRuns, type Run } from './schedule';
import type { Delivery, SocialPost } from './types';

export type RunStatus =
  | 'draft'
  | 'scheduled'
  /** Due, waiting for the sender or being sent. */
  | 'sending'
  | 'retrying'
  | 'posted'
  /** Some accounts got it, some didn't. */
  | 'partly'
  | 'failed'
  /** The app can't tell whether it went out. */
  | 'unsure'
  /** More than a day late with nothing sent: the app wasn't open. */
  | 'missed'
  | 'skipped'
  | 'paused'
  /** Waiting for someone's OK: nothing goes out yet. */
  | 'approval'
  /** Sent back with a note, to change and ask again. */
  | 'changes';

/** The calendar's filter: one kind at a time. */
export type StatusFilter = 'all' | 'draft' | 'scheduled' | 'posted' | 'failed';

export function matchesFilter(status: RunStatus, filter: StatusFilter): boolean {
  if (filter === 'all') return true;
  if (filter === 'draft') return status === 'draft' || status === 'approval' || status === 'changes';
  if (filter === 'scheduled') return status === 'scheduled' || status === 'sending' || status === 'retrying' || status === 'paused';
  if (filter === 'posted') return status === 'posted' || status === 'partly';
  return status === 'failed' || status === 'unsure' || status === 'missed' || status === 'partly';
}

export function runStatus(post: Pick<SocialPost, 'state' | 'approval'>, run: Run, deliveries: Delivery[], accountIds: string[], now: number): RunStatus {
  if (post.approval) return post.approval.status === 'changes' ? 'changes' : 'approval';
  if (post.state === 'draft') return 'draft';
  if (run.paused) return 'paused';
  if (run.skipped) return 'skipped';
  const mine = deliveries.filter((delivery) => delivery.runAt === run.at && accountIds.includes(delivery.accountId));
  if (mine.length === 0) {
    if (run.at > now) return 'scheduled';
    return now - run.at > LATE_LIMIT ? 'missed' : 'sending';
  }
  const posted = mine.filter((delivery) => delivery.status === 'posted').length;
  const failed = mine.filter((delivery) => delivery.status === 'failed').length;
  const unsure = mine.some((delivery) => delivery.status === 'unsure');
  const working = mine.some((delivery) => delivery.status === 'sending');
  const retrying = mine.some((delivery) => delivery.status === 'retrying');
  const missing = accountIds.length - mine.length;
  if (unsure) return 'unsure';
  if (working || (missing > 0 && run.at <= now && now - run.at <= LATE_LIMIT)) return 'sending';
  if (retrying) return posted > 0 ? 'partly' : 'retrying';
  if (posted === accountIds.length) return 'posted';
  if (posted > 0) return 'partly';
  if (failed > 0) return 'failed';
  return 'scheduled';
}

export interface Occurrence {
  post: SocialPost;
  run: Run;
  status: RunStatus;
}

/**
 * Every run of every post between `from` and `to`, with its status, in time
 * order. A draft with a time shows at that time; one without shows nowhere
 * on the calendar (the List view keeps them apart).
 */
export function occurrences(posts: SocialPost[], deliveries: Delivery[], from: number, to: number, now: number, sendingAccounts: (post: SocialPost) => string[]): Occurrence[] {
  const byPost = new Map<string, Delivery[]>();
  for (const delivery of deliveries) {
    const list = byPost.get(delivery.postId) ?? [];
    list.push(delivery);
    byPost.set(delivery.postId, list);
  }
  const out: Occurrence[] = [];
  for (const post of posts) {
    if (post.at === null) continue;
    const runs = post.state === 'draft' ? (post.at >= from && post.at <= to ? [{ at: post.at, skipped: false, paused: false }] : []) : repeatRuns(post, from, to, 500);
    const accounts = sendingAccounts(post);
    const mine = byPost.get(post.id) ?? [];
    const sentAt = new Set(mine.map((delivery) => delivery.runAt));
    const shown = new Set<number>();
    for (const run of runs) {
      // A run from before the series' current times, with nothing sent at it, never was: the sender skips it too.
      if (post.scheduleFrom !== undefined && run.at < post.scheduleFrom && !sentAt.has(run.at)) continue;
      shown.add(run.at);
      out.push({ post, run, status: runStatus(post, run, mine, accounts, now) });
    }
    // What went out at times the post no longer has (a series given a new time or rhythm) stays on the calendar as it happened.
    const earlier = new Map<number, Delivery[]>();
    for (const delivery of mine) {
      if (shown.has(delivery.runAt) || delivery.runAt < from || delivery.runAt > to) continue;
      earlier.set(delivery.runAt, [...(earlier.get(delivery.runAt) ?? []), delivery]);
    }
    for (const [at, list] of earlier) {
      const run = { at, skipped: false, paused: false };
      out.push({ post, run, status: runStatus({ state: 'scheduled' }, run, list, list.map((delivery) => delivery.accountId), now) });
    }
  }
  return out.sort((a, b) => a.run.at - b.run.at);
}

export const STATUS_LABELS: Record<RunStatus, string> = {
  draft: 'Draft',
  scheduled: 'Scheduled',
  sending: 'Posting',
  retrying: 'Trying again',
  posted: 'Posted',
  partly: 'Partly posted',
  failed: 'Failed',
  unsure: 'Check needed',
  missed: 'Missed',
  skipped: 'Skipped',
  paused: 'Paused',
  approval: 'Needs approval',
  changes: 'Changes requested',
};
