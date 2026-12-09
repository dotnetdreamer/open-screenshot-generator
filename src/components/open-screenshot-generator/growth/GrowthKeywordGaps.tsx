"use client";

// Gaps: the tracked keywords against the apps followed on Competitors, from
// the same daily checks as the ranks (keywordGaps.ts). Four lists that can
// overlap (only competitors rank, competitors ahead, the user ahead, no one
// ranks), seen against every app followed or one of them, biggest gap first,
// and the whole table as a CSV file. Mounted by GrowthKeywords.tsx for the
// country on screen; it asks no store anything.

import React, { useMemo, useState } from 'react';
import { DownloadIcon, UsersIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { formatDay, today } from '@/lib/growth/dates';
import { GAP_LISTS, GAP_LIST_HINTS, GAP_LIST_LABELS, gapCounts, gapRows, gapView, gapWords, gapsCsv, noBestWords, type GapList } from '@/lib/growth/keywordGaps';
import type { KeywordDay } from '@/lib/growth/keywords';
import { territoryName } from '@/lib/growth/territories';
import { saveBlobToDisk } from '@/lib/desktop';
import { cn } from '@/lib/utils';
import { AppIcon } from './GrowthCompetitors';
import { RankPill } from './GrowthKeywordRanks';
import { Panel, SectionTitle, useGrowthView } from './GrowthShared';

export interface KeywordGapsProps {
  appName: string;
  country: string;
  /** The keywords tracked now, in the list's order. */
  terms: string[];
  /** This country's rows by keyword, oldest first: useKeywords' `history.get(country)`. */
  history: Map<string, KeywordDay[]> | undefined;
  /** The apps followed on Competitors that the store's search lists. */
  followed: Array<{ id: string; name: string; iconUrl: string | null }>;
  /** Open a keyword's detail. */
  onSelect?: (term: string) => void;
}

const EVERY_APP = '__every__';
/** Why a row has no followed app in it: each was followed after the keyword's last check. */
const NOT_CHECKED_HINT = "None of the apps you follow were in this keyword's last check";

export function GrowthKeywordGaps({ appName, country, terms, history, followed, onSelect }: KeywordGapsProps) {
  const view = useGrowthView();
  const [chosen, setList] = useState<GapList | 'all' | null>(null);
  const [rival, setRival] = useState<string>(EVERY_APP);
  const day = today();
  const followedIds = useMemo(() => followed.map((app) => app.id), [followed]);
  const rows = useMemo(() => gapRows(terms, history ?? new Map(), followedIds, day), [terms, history, followedIds, day]);
  const picked = rival === EVERY_APP || !followedIds.includes(rival) ? null : rival;
  const seen = useMemo(() => gapView(rows, 'all', picked), [rows, picked]);
  const counts = useMemo(() => gapCounts(seen), [seen]);
  // Until the user picks a list, the first one with keywords in it: an empty list first says nothing.
  const list: GapList | 'all' = chosen ?? GAP_LISTS.find((id) => counts[id] > 0) ?? 'only-them';
  const shown = useMemo(() => (list === 'all' ? seen : seen.filter((row) => row.lists.includes(list))), [seen, list]);
  const names = useMemo(() => new Map(followed.map((app) => [app.id, app.name])), [followed]);
  const byId = useMemo(() => new Map(followed.map((app) => [app.id, app])), [followed]);

  if (followed.length === 0) {
    return (
      <Panel className="space-y-3" data-testid="growth-keyword-gaps">
        <SectionTitle title="Gaps" hint="How your ranks compare with the apps you follow" />
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          Follow apps on Competitors to see the keywords they rank for and you don&apos;t
          <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => view.goTo('competitors')}>
            <UsersIcon className="mr-1 h-3 w-3" />
            Open Competitors
          </Button>
        </div>
      </Panel>
    );
  }

  const options: Array<{ id: GapList | 'all'; label: string; count: number; hint?: string }> = [
    ...GAP_LISTS.map((id) => ({ id, label: GAP_LIST_LABELS[id], count: counts[id], hint: GAP_LIST_HINTS[id] })),
    { id: 'all', label: 'All', count: seen.length },
  ];

  return (
    <Panel className="space-y-3 p-0" data-testid="growth-keyword-gaps">
      <div className="space-y-3 px-4 pt-4">
        <SectionTitle
          title="Gaps"
          hint={`How ${appName}'s ranks in ${territoryName(country)} compare with the apps you follow`}
          actions={
            <>
              <Select value={picked ?? EVERY_APP} onValueChange={setRival}>
                <SelectTrigger className="h-8 w-[200px] text-xs" aria-label="Compare with">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={EVERY_APP} className="text-xs">
                    Every app you follow
                  </SelectItem>
                  {followed.map((app) => (
                    <SelectItem key={app.id} value={app.id} className="text-xs">
                      {app.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Button
                variant="ghost"
                size="sm"
                className="h-8 text-xs"
                disabled={shown.length === 0}
                title="Save this list, with every followed app's rank, as a spreadsheet file"
                onClick={() =>
                  void saveBlobToDisk(new Blob([gapsCsv(shown, names, country)], { type: 'text/csv;charset=utf-8' }), `${appName} keyword gaps ${day}.csv`).catch((error) =>
                    console.error('Saving the keyword gaps failed', error)
                  )
                }
              >
                <DownloadIcon className="mr-1.5 h-3.5 w-3.5" />
                Export CSV
              </Button>
            </>
          }
        />
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Show">
          {options.map((option) => (
            <button
              key={option.id}
              type="button"
              aria-pressed={list === option.id}
              title={option.hint}
              onClick={() => setList(option.id)}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs',
                list === option.id ? 'border-foreground bg-foreground text-background' : 'text-muted-foreground hover:bg-muted hover:text-foreground'
              )}
            >
              {option.label}
              <span className={cn('tabular-nums', list === option.id ? 'opacity-80' : 'text-foreground')}>{option.count}</span>
            </button>
          ))}
        </div>
      </div>
      {rows.length === 0 ? (
        <p className="px-4 pb-4 text-xs text-muted-foreground">Gaps show here after Growth checks your keywords with the apps you follow</p>
      ) : shown.length === 0 ? (
        <p className="px-4 pb-4 text-xs text-muted-foreground">No keywords in this list{list !== 'all' ? `: ${GAP_LIST_HINTS[list].charAt(0).toLowerCase()}${GAP_LIST_HINTS[list].slice(1)}` : ''}</p>
      ) : (
        <div className="overflow-x-auto pb-1">
          <table className="w-full border-collapse text-sm">
            <thead className="border-y bg-muted/40">
              <tr>
                <th scope="col" className="py-2 pl-4 pr-3 text-left text-[11px] font-medium text-muted-foreground">
                  Keyword
                </th>
                <th scope="col" className="px-3 py-2 text-left text-[11px] font-medium text-muted-foreground">
                  You
                </th>
                <th scope="col" className="px-3 py-2 text-left text-[11px] font-medium text-muted-foreground">
                  {picked ? names.get(picked) : 'Best competitor'}
                </th>
                <th scope="col" className="px-3 py-2 text-left text-[11px] font-medium text-muted-foreground">
                  Difference
                </th>
                {!picked && (
                  <th scope="col" className="hidden px-3 py-2 text-left text-[11px] font-medium text-muted-foreground md:table-cell">
                    Every app you follow
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {shown.map((row) => {
                const best = row.best ? byId.get(row.best.id) : undefined;
                const gap = gapWords(row);
                return (
                  <tr
                    key={row.term}
                    data-gap={row.term}
                    onClick={() => onSelect?.(row.term)}
                    className={cn('border-b last:border-b-0', onSelect && 'cursor-pointer hover:bg-muted/60')}
                  >
                    <td className="max-w-[240px] py-2 pl-4 pr-3">
                      <span className="block break-words font-medium">{row.term}</span>
                      {row.stale && <span className="block text-[10px] text-muted-foreground">Checked {formatDay(row.date)}</span>}
                    </td>
                    <td className="px-3 py-2">
                      <RankPill day={{ rank: row.own, total: row.total }} />
                    </td>
                    <td className="max-w-[220px] px-3 py-2">
                      {best && row.best ? (
                        <span className="flex min-w-0 items-center gap-2">
                          <AppIcon url={best.iconUrl} className="h-6 w-6 rounded-md" />
                          <span className="min-w-0 break-words text-xs">{best.name}</span>
                          <RankPill day={{ rank: row.best.rank, total: row.total }} />
                        </span>
                      ) : (
                        <span className="text-[11px] text-muted-foreground" title={row.rivals.length === 0 ? NOT_CHECKED_HINT : undefined}>
                          {noBestWords(row)}
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2">
                      <span
                        className={cn(
                          'whitespace-nowrap text-xs font-medium',
                          gap.tone === 'good' ? 'text-[hsl(var(--growth-good))]' : gap.tone === 'bad' ? 'text-[hsl(var(--growth-bad))]' : 'text-muted-foreground'
                        )}
                      >
                        {gap.text}
                      </span>
                    </td>
                    {!picked && (
                      <td className="hidden px-3 py-2 md:table-cell">
                        <span className="flex items-center gap-1.5">
                          {row.rivals.slice(0, 4).map((entry) => {
                            const app = byId.get(entry.id);
                            return (
                              <span key={entry.id} className="inline-flex items-center gap-0.5" title={`${app?.name ?? entry.id}: ${entry.rank === null ? 'not found' : `rank ${entry.rank}`}`}>
                                <AppIcon url={app?.iconUrl ?? null} className="h-5 w-5 rounded-md" />
                                <span className="text-[11px] tabular-nums text-muted-foreground">{entry.rank ?? 'Not found'}</span>
                              </span>
                            );
                          })}
                          {row.rivals.length > 4 && <span className="text-[11px] text-muted-foreground">+{row.rivals.length - 4}</span>}
                          {row.rivals.length === 0 && (
                            <span className="text-[11px] text-muted-foreground" title={NOT_CHECKED_HINT}>
                              Not checked
                            </span>
                          )}
                        </span>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}
