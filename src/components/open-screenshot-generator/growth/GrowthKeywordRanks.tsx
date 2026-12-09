"use client";

// A rank drawn small, for every screen that shows one (Keywords, its look-up,
// discovery, gaps and rank impact, and the Store page): a badge or a few
// coloured characters, green in the top 10, blue to 50, grey below, and a
// dashed box when the search did not list the app. Kept apart from
// GrowthKeywords.tsx so those screens can use it without importing the screen
// that mounts them.

import React from 'react';
import { bucketOf, type KeywordDay, type RankBucket } from '@/lib/growth/keywords';
import { formatExact } from '@/lib/growth/format';
import { cn } from '@/lib/utils';

export const BUCKET_STYLE: Record<Exclude<RankBucket, 'none'>, string> = {
  top3: 'bg-[hsl(var(--growth-good))]/15 text-[hsl(var(--growth-good))] ring-1 ring-inset ring-[hsl(var(--growth-good))]/35',
  top10: 'bg-[hsl(var(--growth-good))]/10 text-[hsl(var(--growth-good))]',
  top50: 'bg-[hsl(var(--growth-series))]/10 text-[hsl(var(--growth-series))]',
  lower: 'bg-muted text-muted-foreground',
};

/** A rank as a small badge: green in the top 10, blue to 50, grey below, a dashed box when the app was not found. */
export function RankPill({ day, large = false }: { day?: Pick<KeywordDay, 'rank' | 'total'> | null; large?: boolean }) {
  const size = large ? 'h-9 min-w-[3rem] px-2 text-lg' : 'h-6 min-w-[2.25rem] px-1.5 text-xs';
  if (!day) {
    return (
      <span className={cn('inline-flex items-center justify-center rounded-md text-muted-foreground', size, !large && 'text-[11px]')} title="Growth hasn't checked this keyword yet">
        Waiting
      </span>
    );
  }
  if (day.rank === null) {
    return (
      <span
        className={cn('inline-flex items-center justify-center whitespace-nowrap rounded-md border border-dashed text-muted-foreground', size, !large && 'text-[11px]', large && 'text-sm')}
        title={`Not among the ${formatExact(day.total)} apps the search lists`}
      >
        Not found
      </span>
    );
  }
  return (
    <span
      className={cn('inline-flex items-center justify-center rounded-md font-semibold tabular-nums', size, BUCKET_STYLE[bucketOf(day.rank) as Exclude<RankBucket, 'none'>])}
      title={`Rank ${day.rank} of ${formatExact(day.total)} apps`}
    >
      <span className="sr-only">Rank </span>
      {day.rank}
    </span>
  );
}

/** A rank as a few coloured characters, for chips inside a line of text. */
export function RankText({ day }: { day?: Pick<KeywordDay, 'rank' | 'total'> | null }) {
  if (!day) return <span className="text-muted-foreground" title="Growth hasn't checked this keyword yet">waiting</span>;
  if (day.rank === null) {
    return (
      <span className="text-muted-foreground" title={`Not among the ${formatExact(day.total)} apps the search lists`}>
        not found
      </span>
    );
  }
  return (
    <span className={cn('rounded px-1 font-semibold tabular-nums', BUCKET_STYLE[bucketOf(day.rank) as Exclude<RankBucket, 'none'>])} title={`Rank ${day.rank} of ${formatExact(day.total)} apps`}>
      <span className="sr-only">rank </span>
      {day.rank}
    </span>
  );
}
