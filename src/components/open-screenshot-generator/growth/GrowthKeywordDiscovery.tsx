"use client";

// Found for you: phrases the app already ranks for that the user does not
// track yet, from keyword discovery's weekly run (keywordDiscovery.ts). Each
// phrase shows where it came from and its rank in the newest search, with
// Track and Dismiss; the run's searches this week are counted in the corner,
// and Look now spends the ones left. Mounted by GrowthKeywords.tsx under the
// keyword table, for the country on screen.

import React, { useMemo, useState } from 'react';
import { Loader2Icon, PlusIcon, RotateCcwIcon, SearchIcon, SquareIcon, XIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { formatDay, today } from '@/lib/growth/dates';
import { formatAgo } from '@/lib/growth/format';
import {
  DISCOVERY_SOURCE_LABELS,
  DISCOVERY_WEEKLY_SEARCHES,
  discoveryCounts,
  isDiscovering,
  nextWeek,
  remainingSearches,
  runDiscovery,
  setDiscoveredState,
  shownState,
  stopDiscovery,
  usedThisWeek,
  type DiscoveredTerm,
  type DiscoverySearch,
} from '@/lib/growth/keywordDiscovery';
import { STORE_WORDS, storeOf } from '@/lib/growth/stores';
import { territoryName } from '@/lib/growth/territories';
import { useKeywordDiscovery } from '@/lib/growth/useKeywordDiscovery';
import { cn } from '@/lib/utils';
import { InfoTip } from '../capture/InfoTip';
import { RankPill } from './GrowthKeywordRanks';
import { Gated, Panel, SectionTitle } from './GrowthShared';

type Show = 'ranked' | 'not-found' | 'waiting' | 'dismissed';

export interface KeywordDiscoveryProps {
  /** The list's owner: the Growth app's id, or empty for a list with no Growth app. */
  owner: string;
  /** The app the list ranks: an App Store id, or `play:` and a package. */
  appId: string;
  country: string;
  /** The keywords tracked now: a phrase among them shows as tracked, whatever discovery last wrote. */
  tracked: string[];
  /** Why Track can't run now, such as a full list. Null when it can. */
  blocked: string | null;
  onTrack: (term: string) => void;
  /** The store search to run, when not the one `searchFor` picks for the app's store. */
  search?: DiscoverySearch;
}

export function GrowthKeywordDiscovery({ owner, appId, country, tracked, blocked, onTrack, search }: KeywordDiscoveryProps) {
  const { loaded, record, progress } = useKeywordDiscovery(owner, country);
  const [show, setShow] = useState<Show>('ranked');
  const [note, setNote] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const trackedSet = useMemo(() => new Set(tracked), [tracked]);
  const day = today();
  const store = STORE_WORDS[storeOf(appId)].store;
  // "The App Store didn't answer", "Google Play didn't answer".
  const theStore = storeOf(appId) === 'appstore' ? `The ${store}` : store;
  const counts = discoveryCounts(record, trackedSet);
  const used = record ? usedThisWeek(record, day) : 0;
  const left = record ? remainingSearches(record, day) : DISCOVERY_WEEKLY_SEARCHES;
  const running = !!progress || isDiscovering(owner);

  const rows = useMemo(() => {
    const entries = Object.values(record?.terms ?? {}).filter((entry) => shownState(entry, trackedSet) === show);
    const by = (entry: DiscoveredTerm) => (typeof entry.rank === 'number' ? entry.rank : Number.MAX_SAFE_INTEGER);
    return entries.sort((a, b) =>
      show === 'ranked' ? by(a) - by(b) || a.term.localeCompare(b.term) : show === 'waiting' ? a.addedAt - b.addedAt : (b.checkedAt ?? 0) - (a.checkedAt ?? 0)
    );
  }, [record, show, trackedSet]);

  const lookNow = () => {
    setNote(null);
    void runDiscovery(owner, { countries: [country], wait: true, search })
      .then((result) => {
        if (result.stopped) return;
        if (result.failed > 0 && result.searches === 0) setNote({ tone: 'error', text: `${theStore} didn't answer. Growth tries again in an hour` });
        else if (result.failed > 0) setNote({ tone: 'error', text: `${theStore} didn't answer ${result.failed} ${result.failed === 1 ? 'search' : 'searches'}` });
        else if (result.searches === 0) setNote({ tone: 'ok', text: 'Nothing new to look up this week' });
      })
      .catch((error) => {
        if ((error as Error)?.name === 'AbortError') return;
        console.error('Discovering keywords failed', error);
        setNote({ tone: 'error', text: `${theStore} search could not be reached. Check your connection and try again` });
      });
  };

  const options: Array<{ id: Show; label: string; count: number }> = [
    { id: 'ranked', label: 'Ranks', count: counts.ranked },
    { id: 'not-found', label: 'Not found', count: counts.notFound },
    { id: 'waiting', label: 'Not looked up yet', count: counts.waiting },
    { id: 'dismissed', label: 'Dismissed', count: counts.dismissed },
  ];
  const outOfSearches = left === 0 ? `This week's ${DISCOVERY_WEEKLY_SEARCHES} searches are used. Growth looks again on ${formatDay(nextWeek(day))}` : null;

  return (
    <Panel className="space-y-3" data-testid="growth-keyword-discovery">
      <SectionTitle
        title="Found for you"
        hint={`Phrases your app ranks for in ${territoryName(country)} that you don't track yet`}
        actions={
          <>
            <span className="inline-flex items-center gap-0.5 text-[11px] tabular-nums text-muted-foreground" role="status">
              {progress ? `Looking up ${progress.done} of ${progress.total}` : `${used} of ${DISCOVERY_WEEKLY_SEARCHES} searches this week`}
              <InfoTip label="How Growth finds these phrases">
                <p>
                  Once a week, Growth searches {store} for phrases your app may rank for: words from your store page, what {store} suggests for your
                  keywords (or for your store page&apos;s words before you track any), phrases from reviews, and words in the names of the apps you follow.
                </p>
                <p>
                  Each phrase is one search. Growth uses at most {DISCOVERY_WEEKLY_SEARCHES} a week in each country, and looks up a phrase found before
                  again after 4 weeks.
                </p>
              </InfoTip>
            </span>
            {running ? (
              <Button variant="outline" size="sm" className="h-8" onClick={() => stopDiscovery(owner)} title="Stop and keep the phrases looked up so far">
                <SquareIcon className="mr-1.5 h-3.5 w-3.5" />
                Stop
              </Button>
            ) : (
              <Gated reason={outOfSearches}>
                <Button variant="outline" size="sm" className="h-8" onClick={lookNow} title={`Search ${store} in ${territoryName(country)} for the phrases due now`}>
                  <SearchIcon className="mr-1.5 h-3.5 w-3.5" />
                  Look now
                </Button>
              </Gated>
            )}
          </>
        }
      />

      {progress && (
        <div className="h-1 w-full overflow-hidden rounded-full bg-muted" aria-hidden>
          <div
            className="h-full rounded-full bg-[hsl(var(--growth-series))] transition-[width]"
            style={{ width: `${progress.total > 0 ? Math.max(4, Math.round((progress.done / progress.total) * 100)) : 4}%` }}
          />
        </div>
      )}

      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Show">
        {options.map((option) => (
          <button
            key={option.id}
            type="button"
            aria-pressed={show === option.id}
            onClick={() => setShow(option.id)}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs',
              show === option.id ? 'border-foreground bg-foreground text-background' : 'text-muted-foreground hover:bg-muted hover:text-foreground'
            )}
          >
            {option.label}
            <span className={cn('tabular-nums', show === option.id ? 'opacity-80' : 'text-foreground')}>{option.count}</span>
          </button>
        ))}
      </div>

      {note && (
        <p className={cn('text-xs', note.tone === 'error' ? 'text-destructive' : 'text-muted-foreground')} role="status">
          {note.text}
        </p>
      )}

      {!loaded ? (
        <p className="flex items-center gap-2 text-xs text-muted-foreground">
          <Loader2Icon className="h-3.5 w-3.5 animate-spin" />
          Loading the phrases found
        </p>
      ) : rows.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          {!record || Object.keys(record.terms).length === 0
            ? `Growth looks for phrases once a week. Click Look now to start in ${territoryName(country)}`
            : show === 'ranked'
              ? 'None of the phrases looked up so far list your app'
              : show === 'not-found'
                ? 'Every phrase looked up so far lists your app'
                : show === 'waiting'
                  ? 'Every phrase is looked up'
                  : 'No dismissed phrases'}
        </p>
      ) : (
        <ul className="divide-y" aria-label="Phrases found">
          {rows.map((entry) => (
            <li key={entry.term} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2" data-discovered={entry.term} data-state={show}>
              <div className="min-w-[140px] flex-1">
                <p className="break-words text-sm font-medium">{entry.term}</p>
                <p className="flex flex-wrap items-center gap-1 text-[11px] text-muted-foreground">
                  {entry.sources.map((source) => (
                    <span key={source} className="rounded-full bg-muted px-1.5 py-0.5 text-[10px]">
                      {DISCOVERY_SOURCE_LABELS[source]}
                    </span>
                  ))}
                  {entry.checkedAt ? <span>Looked up {formatAgo(entry.checkedAt)}</span> : null}
                </p>
              </div>
              {entry.rank !== undefined && entry.total !== undefined && (
                <div className="flex min-w-0 items-center gap-2">
                  <RankPill day={{ rank: entry.rank, total: entry.total }} />
                  {entry.first && (
                    <span className="hidden break-words text-[11px] text-muted-foreground sm:inline">
                      First: {entry.first.id === appId ? 'your app' : entry.first.name}
                    </span>
                  )}
                </div>
              )}
              <div className="flex items-center gap-1">
                {show === 'dismissed' ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-7 px-2 text-xs"
                    onClick={() => void setDiscoveredState(owner, country, entry.term, 'restored')}
                    aria-label={`Bring back ${entry.term}`}
                  >
                    <RotateCcwIcon className="mr-1 h-3 w-3" />
                    Bring back
                  </Button>
                ) : (
                  <>
                    <Gated reason={blocked}>
                      <Button variant="outline" size="sm" className="h-7 px-2 text-xs" onClick={() => onTrack(entry.term)} aria-label={`Track ${entry.term}`}>
                        <PlusIcon className="mr-1 h-3 w-3" />
                        Track
                      </Button>
                    </Gated>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-7 w-7 p-0 text-muted-foreground"
                      onClick={() => void setDiscoveredState(owner, country, entry.term, 'dismissed')}
                      title="Dismiss. Growth won't look this phrase up again"
                      aria-label={`Dismiss ${entry.term}`}
                    >
                      <XIcon className="h-3.5 w-3.5" />
                    </Button>
                  </>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
