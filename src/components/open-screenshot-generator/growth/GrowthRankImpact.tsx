"use client";

// After your changes: how the tracked keywords' ranks moved 7, 14 and 28 days
// after each change to the user's own store page went live, in the country on
// screen (rankImpact.ts). Each change shows the middle move, how many
// keywords rose and fell, and the visibility change when GrowthKeywords passes
// its weighting. It says what moved after a change and names the other
// changes inside the same days, never that a change moved a rank (rule 50).

import React, { useMemo, useState } from 'react';
import { ArrowDownIcon, ArrowUpIcon, ChevronDownIcon, ChevronUpIcon, MinusIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { formatDay, today } from '@/lib/growth/dates';
import type { KeywordDay } from '@/lib/growth/keywords';
import { IMPACT_WINDOWS, rankImpacts, type ImpactWindow, type RankImpact, type VisibilityOf } from '@/lib/growth/rankImpact';
import { territoryName } from '@/lib/growth/territories';
import { EVENT_KIND_LABELS, type TimelineEvent } from '@/lib/growth/types';
import { cn } from '@/lib/utils';
import { RankText } from './GrowthKeywordRanks';
import { Panel, SectionTitle } from './GrowthShared';

export interface RankImpactProps {
  country: string;
  /** The user's timeline events (view.data.events): the measured kinds are picked from them. */
  events: TimelineEvent[];
  /** The keywords tracked now. */
  terms: string[];
  /** This country's rows by keyword, oldest first: useKeywords' `history.get(country)`. */
  history: Map<string, KeywordDay[]> | undefined;
  /** Visibility from 0 to 100 over keywords and ranks, weighted as the Keywords screen weights it. */
  visibility?: VisibilityOf;
  /** Open a keyword's detail. */
  onSelect?: (term: string) => void;
}

/** Changes shown before Show more. */
const FIRST_SHOWN = 4;

const places = (count: number) => `${count} ${count === 1 ? 'place' : 'places'}`;

/** The middle move as a chip: up is better. */
function MedianChip({ window }: { window: ImpactWindow }) {
  const median = window.median;
  if (median === null) return <span className="text-xs text-muted-foreground">No keyword found both times</span>;
  const rounded = Math.round(median * 10) / 10;
  const words =
    rounded > 0 ? `Up ${places(rounded)}` : rounded < 0 ? `Down ${places(-rounded)}` : 'No change';
  const tone = rounded > 0 ? 'text-[hsl(var(--growth-good))]' : rounded < 0 ? 'text-[hsl(var(--growth-bad))]' : 'text-muted-foreground';
  const Icon = rounded > 0 ? ArrowUpIcon : rounded < 0 ? ArrowDownIcon : MinusIcon;
  return (
    <span className={cn('inline-flex items-center gap-1 text-sm font-semibold tabular-nums', tone)} title="The middle move of the keywords found both times">
      <Icon className="h-3.5 w-3.5" aria-hidden />
      {words}
    </span>
  );
}

function WindowCell({ window, dates }: { window: ImpactWindow; dates: Map<string, string> }) {
  const due = formatDay(window.due, { withYear: false });
  let body: React.ReactNode;
  if (window.status === 'waiting') body = <span className="text-xs text-muted-foreground">Waiting until {due}</span>;
  else if (window.status === 'no-baseline') body = <span className="text-xs text-muted-foreground">No check in the week before</span>;
  else if (window.status === 'no-check') body = <span className="text-xs text-muted-foreground">No check around {due}</span>;
  else {
    const parts = [
      window.rose > 0 ? `${window.rose} up` : null,
      window.fell > 0 ? `${window.fell} down` : null,
      window.found > 0 ? `${window.found} found` : null,
      window.lost > 0 ? `${window.lost} lost` : null,
    ].filter(Boolean);
    body = (
      <>
        <MedianChip window={window} />
        <span className="block text-[11px] text-muted-foreground">
          {window.moves.length} {window.moves.length === 1 ? 'keyword' : 'keywords'}: {parts.length > 0 ? parts.join(', ') : 'none moved'}
        </span>
        {window.visibility && (
          <span
            className={cn(
              'block text-[11px] tabular-nums',
              window.visibility.change > 0 ? 'text-[hsl(var(--growth-good))]' : window.visibility.change < 0 ? 'text-[hsl(var(--growth-bad))]' : 'text-muted-foreground'
            )}
            title={`Visibility of these keywords: ${window.visibility.before} before, ${window.visibility.after} after`}
          >
            Visibility {window.visibility.change > 0 ? '+' : ''}
            {window.visibility.change}
          </span>
        )}
      </>
    );
  }
  return (
    <div className="min-w-0 space-y-0.5" data-window={window.days} data-status={window.status}>
      <p className="text-[11px] font-medium text-muted-foreground">After {window.days} days</p>
      {body}
      {window.overlaps.length > 0 && window.status !== 'no-baseline' && (
        <p className="text-[10px] text-amber-700 dark:text-amber-300" title={`Also went live: ${window.overlaps.map((id) => dates.get(id) ?? id).join(', ')}`}>
          {window.overlaps.length === 1 ? 'Another change went live in these days' : `${window.overlaps.length} other changes went live in these days`}
        </p>
      )}
    </div>
  );
}

function titleOf(impact: RankImpact): string {
  const titles = impact.change.events.map((event) => event.title).filter(Boolean);
  const unique = Array.from(new Set(titles));
  return unique.length > 0 ? unique.slice(0, 3).join(', ') + (unique.length > 3 ? ` and ${unique.length - 3} more` : '') : impact.change.kinds.map((kind) => EVENT_KIND_LABELS[kind]).join(', ');
}

function ChangeCard({ impact, dates, onSelect }: { impact: RankImpact; dates: Map<string, string>; onSelect?: (term: string) => void }) {
  const [open, setOpen] = useState(false);
  const measured = impact.windows.filter((window) => window.status === 'measured');
  const terms = Array.from(new Set(measured.flatMap((window) => window.moves.map((move) => move.term))));
  const title = titleOf(impact);
  return (
    <li className="space-y-3 rounded-md border p-3" data-change={impact.change.date}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="break-words text-sm font-medium">{title}</p>
          <p className="flex flex-wrap items-center gap-1 text-[11px] text-muted-foreground">
            Live {formatDay(impact.change.date)}
            {impact.change.kinds
              .filter((kind) => !title.includes(EVENT_KIND_LABELS[kind]))
              .map((kind) => (
                <span key={kind} className="rounded-full bg-muted px-1.5 py-0.5 text-[10px]">
                  {EVENT_KIND_LABELS[kind]}
                </span>
              ))}
          </p>
        </div>
        {terms.length > 0 && (
          <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => setOpen((value) => !value)} aria-expanded={open}>
            {open ? <ChevronUpIcon className="mr-1 h-3 w-3" /> : <ChevronDownIcon className="mr-1 h-3 w-3" />}
            {open ? 'Hide keywords' : 'Show keywords'}
          </Button>
        )}
      </div>
      {impact.baseline === null ? (
        <p className="text-xs text-muted-foreground" data-status="no-baseline">
          Growth didn&apos;t check your keywords in the week before this change, so there&apos;s nothing to compare with
        </p>
      ) : (
        <div className="grid grid-cols-3 gap-3">
          {impact.windows.map((window) => (
            <WindowCell key={window.days} window={window} dates={dates} />
          ))}
        </div>
      )}
      {open && (
        <table className="w-full border-collapse text-xs">
          <thead className="border-y bg-muted/40">
            <tr>
              <th scope="col" className="px-2 py-1.5 text-left text-[11px] font-medium text-muted-foreground">
                Keyword
              </th>
              <th scope="col" className="px-2 py-1.5 text-left text-[11px] font-medium text-muted-foreground">
                Before
              </th>
              {IMPACT_WINDOWS.map((days) => (
                <th key={days} scope="col" className="px-2 py-1.5 text-left text-[11px] font-medium text-muted-foreground">
                  {days} days
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {terms.map((term) => {
              const first = measured.flatMap((window) => window.moves).find((move) => move.term === term);
              return (
                <tr key={term} className={cn('border-b last:border-b-0', onSelect && 'cursor-pointer hover:bg-muted/60')} onClick={() => onSelect?.(term)}>
                  <td className="break-words px-2 py-1.5 font-medium">{term}</td>
                  <td className="px-2 py-1.5" title={first ? `Checked ${formatDay(first.beforeDate)}` : undefined}>
                    {first ? <RankText day={{ rank: first.before, total: first.beforeTotal }} /> : null}
                  </td>
                  {impact.windows.map((window) => {
                    const move = window.moves.find((entry) => entry.term === term);
                    return (
                      <td key={window.days} className="px-2 py-1.5" title={move ? `Checked ${formatDay(move.afterDate)}` : undefined}>
                        {move ? <RankText day={{ rank: move.after, total: move.afterTotal }} /> : <span className="text-muted-foreground">not checked</span>}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </li>
  );
}

export function GrowthRankImpact({ country, events, terms, history, visibility, onSelect }: RankImpactProps) {
  const [all, setAll] = useState(false);
  const day = today();
  const impacts = useMemo(
    () => rankImpacts({ events, history: history ?? new Map(), terms, country, today: day, visibility }),
    [events, history, terms, country, day, visibility]
  );
  const dates = useMemo(() => new Map(impacts.map((impact) => [impact.change.id, formatDay(impact.change.date)])), [impacts]);
  const shown = all ? impacts : impacts.slice(0, FIRST_SHOWN);
  return (
    <Panel className="space-y-3" data-testid="growth-rank-impact">
      <SectionTitle
        title="After your changes"
        hint={`How your keywords in ${territoryName(country)} moved in the 7, 14 and 28 days after each change went live. Other things move ranks too`}
      />
      {impacts.length === 0 ? (
        <p className="text-xs text-muted-foreground">New versions, screenshots, store page changes and prices show here once they go live</p>
      ) : (
        <>
          <ul className="space-y-2" aria-label="Changes to your store page">
            {shown.map((impact) => (
              <ChangeCard key={impact.change.id} impact={impact} dates={dates} onSelect={onSelect} />
            ))}
          </ul>
          {impacts.length > FIRST_SHOWN && (
            <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={() => setAll((value) => !value)}>
              {all ? 'Show fewer' : `Show ${impacts.length - FIRST_SHOWN} more`}
            </Button>
          )}
        </>
      )}
    </Panel>
  );
}
