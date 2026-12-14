"use client";

// The scores on the Keywords screen (src/lib/growth/keywordScores.ts) drawn
// small: popularity as the same five bars Apple's score uses, with "about"
// before an estimate; difficulty, opportunity and how steady a search is as
// numbers with a word; what kind of search a keyword is as a chip the user
// can change; and the visibility tile and share of voice bar of the summary.
// Every score says what it was built from, in its tooltip or its info tip.

import React from 'react';
import { ArrowDownIcon, ArrowUpIcon, Loader2Icon, MinusIcon } from 'lucide-react';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { formatCount } from '@/lib/growth/format';
import {
  KIND_WORDS,
  difficultyValue,
  difficultyWords,
  popularityWords,
  voiceState,
  volatilityWords,
  type Difficulty,
  type KeywordKind,
  type PopularityScore,
  type Volatility,
  type VisibilityNow,
  type VoiceShares,
} from '@/lib/growth/keywordScores';
import { tierOf, tierWords } from '@/lib/growth/popularity';
import type { GrowthStore } from '@/lib/growth/stores';
import { cn } from '@/lib/utils';
import { InfoTip } from '../capture/InfoTip';
import { appColor } from './GrowthRatingCharts';

/** What an estimate was built from, in words: the store's suggestions read, some of them, or none. */
function basisWords(score: PopularityScore): string {
  const from =
    score.signals?.reach === null || !score.signals
      ? "from the search alone"
      : score.partial
        ? 'from search results and some store suggestions'
        : 'from search results and store suggestions';
  const few = score.fewApps !== undefined ? `, with only ${score.fewApps} ${score.fewApps === 1 ? 'app' : 'apps'} in the results` : '';
  return `${from}${few}`;
}

/** Where a popularity came from, in one sentence for a tooltip. */
export function popularityTitle(score: PopularityScore, store: GrowthStore): string {
  // Apple's own score reads as it always did, with its level in words; an estimate says it is one.
  if (score.source === 'apple-ads') return `Popularity ${score.value} of 100, ${tierWords(tierOf(score.value)).toLowerCase()}`;
  const base = `About ${score.value} of 100, estimated by Growth ${basisWords(score)}`;
  if (score.capped) return `${base} (Apple Ads has no score for this keyword)`;
  return store === 'playstore' ? `${base} (Google Play doesn't publish scores)` : base;
}

/** Five rising bars and the number: Apple's score in solid bars, an estimate in lighter ones with "about" before it. */
export function ScoreBars({ score, store, large = false, className }: { score: PopularityScore; store: GrowthStore; large?: boolean; className?: string }) {
  const tier = tierOf(score.value);
  const estimate = score.source === 'estimate';
  const title = popularityTitle(score, store);
  return (
    <span className={cn('inline-flex items-center gap-1.5', className)} role="img" aria-label={title} title={title} data-popularity-source={score.source}>
      <span className={cn('flex items-end gap-[2px]', large ? 'h-5' : 'h-3.5')} aria-hidden>
        {[1, 2, 3, 4, 5].map((level) => (
          <span
            key={level}
            className={cn(
              'rounded-[1px]',
              large ? 'w-[4px]' : 'w-[3px]',
              level > tier
                ? 'bg-[hsl(var(--growth-series))]/20'
                : estimate
                  ? score.confidence === 'low'
                    ? 'bg-[hsl(var(--growth-series))]/40'
                    : 'bg-[hsl(var(--growth-series))]/70'
                  : 'bg-[hsl(var(--growth-series))]'
            )}
            style={{ height: `${30 + level * 14}%` }}
          />
        ))}
      </span>
      <span className={cn('whitespace-nowrap font-semibold tabular-nums', large ? 'text-lg leading-none' : 'text-xs', estimate && 'font-medium')} aria-hidden>
        {estimate && <span className="mr-0.5 text-[0.85em] font-normal text-muted-foreground">~</span>}
        {score.value}
      </span>
    </span>
  );
}

/**
 * A popularity in a table cell: the bars, or why there are none. `unlisted`:
 * Apple Ads answered and lists no score for the keyword, and there is nothing
 * to estimate from yet (no search), which says "No score" as Apple Ads' own
 * answer always did.
 */
export function PopularityValue({ score, store, waiting, unlisted }: { score: PopularityScore | null; store: GrowthStore; waiting?: boolean; unlisted?: boolean }) {
  if (!score && unlisted) {
    return (
      <span className="whitespace-nowrap text-[11px] text-muted-foreground" title="A keyword needs at least 500 weekly searches to get a score">
        No score
      </span>
    );
  }
  if (!score) {
    return waiting ? (
      <Loader2Icon className="h-3.5 w-3.5 animate-spin text-muted-foreground" aria-label="Checking popularity" />
    ) : (
      <span className="text-[11px] text-muted-foreground" title="Popularity shows after the first check">
        Waiting
      </span>
    );
  }
  return <ScoreBars score={score} store={store} />;
}

/** A difficulty in a table cell: the number on a thin bar, and the word in its tooltip. */
export function DifficultyValue({ difficulty }: { difficulty: Difficulty | null }) {
  if (!difficulty) {
    return (
      <span className="text-[11px] text-muted-foreground" title="Difficulty shows after the first check">
        Waiting
      </span>
    );
  }
  if (difficulty.listed === 0) return <span className="text-[11px] text-muted-foreground">No apps</span>;
  const value = difficultyValue(difficulty);
  if (value === null) {
    return (
      <span className="text-[11px] text-muted-foreground" title="No rating or install counts for the top apps">
        Not known
      </span>
    );
  }
  const title = `Difficulty ${value} of 100, ${difficultyWords(value).toLowerCase()}`;
  // Five steps, filled up to the difficulty's fifth like popularity's bars: one thin bar read as a dot at small values.
  const steps = Math.min(5, Math.max(1, Math.ceil(value / 20)));
  return (
    <span className="inline-flex items-center gap-1.5" role="img" aria-label={title} title={title} data-difficulty={value}>
      <span className="flex items-center gap-[2px]" aria-hidden>
        {[1, 2, 3, 4, 5].map((step) => (
          <span key={step} className={cn('h-2 w-[5px] rounded-[1px]', step <= steps ? 'bg-[hsl(var(--growth-compare))]' : 'bg-[hsl(var(--growth-compare))]/20')} />
        ))}
      </span>
      <span className="text-xs font-semibold tabular-nums" aria-hidden>
        {value}
      </span>
    </span>
  );
}

/** "Your brand" or "Another app's brand" beside a keyword. A general search shows nothing. */
export function KindChip({ kind, className }: { kind: KeywordKind; className?: string }) {
  if (kind === 'generic') return null;
  return (
    <span
      className={cn(
        'inline-flex items-center whitespace-nowrap rounded-full px-1.5 py-px text-[10px] font-medium',
        kind === 'own-brand' ? 'bg-[hsl(var(--growth-series))]/12 text-[hsl(var(--growth-series))]' : 'bg-muted text-muted-foreground',
        className
      )}
      title={kind === 'own-brand' ? 'People may be looking for your app by name' : "People may be looking for another app by name"}
      data-keyword-kind={kind}
    >
      {KIND_WORDS[kind]}
    </span>
  );
}

/** A change between two readings of a number, up green and down red when up is better. */
function Change({ now, before, betterUp = true, unit = '' }: { now: number; before: number | null; betterUp?: boolean; unit?: string }) {
  if (before === null) return null;
  const diff = Math.round((now - before) * 10) / 10;
  if (diff === 0) {
    return (
      <span className="inline-flex items-center gap-0.5 text-[11px] text-muted-foreground">
        <MinusIcon className="h-3 w-3" aria-hidden />
        No change
      </span>
    );
  }
  const good = betterUp ? diff > 0 : diff < 0;
  return (
    <span className={cn('inline-flex items-center gap-0.5 text-[11px] font-medium tabular-nums', good ? 'text-[hsl(var(--growth-good))]' : 'text-[hsl(var(--growth-bad))]')}>
      {diff > 0 ? <ArrowUpIcon className="h-3 w-3" aria-hidden /> : <ArrowDownIcon className="h-3 w-3" aria-hidden />}
      {Math.abs(diff)}
      {unit}
    </span>
  );
}

// --- the detail panel ------------------------------------------------------------------------

export interface DetailScores {
  popularity: PopularityScore | null;
  difficulty: Difficulty | null;
  opportunity: number | null;
  volatility: Volatility | null;
  /** The kind in use: the user's pick, else Growth's guess. */
  kind: KeywordKind;
  /** Growth's own guess, for the menu. */
  guess: KeywordKind;
  /** The user picked the kind, over Growth's guess. */
  kindPicked: boolean;
}

/**
 * The scores of one keyword as four tiles, each with an info tip on how it is
 * built, and the kind of search with a menu to change it.
 */
export function ScoreTiles({ scores, store, onKind }: { scores: DetailScores; store: GrowthStore; onKind: (kind: KeywordKind | null) => void }) {
  const { popularity, difficulty, opportunity, volatility } = scores;
  const hard = difficultyValue(difficulty);
  // Checked, with no difficulty to give: the opportunity needs one too, so
  // both say why rather than "Waiting" for a check that already ran.
  const unknownWhy = !difficulty ? null : difficulty.listed === 0 ? 'No apps in the results' : hard === null ? "No rating or install counts for the top apps" : null;
  return (
    <div className="space-y-2" data-testid="growth-keyword-scores">
      <div className="grid grid-cols-2 gap-2">
        <Tile
          label="Popularity"
          tip={
            <>
              <p>
                {store === 'appstore'
                  ? "Growth uses the Apple Ads score when available and marks estimates with a ~"
                  : 'Google Play does not publish popularity scores, so Growth estimates them'}
              </p>
              <p>
                A score of 100 means the keyword is among the most popular searches
              </p>
              <p>
                Growth looks at the top apps and any search suggestions the store provides
              </p>
              <p>
                Keywords that appear after a few letters or start many longer phrases tend to score higher
              </p>
            </>
          }
          value={popularity ? <ScoreBars score={popularity} store={store} large /> : <span className="text-xs text-muted-foreground">Waiting</span>}
          words={popularity ? `${popularityWords(popularity.value)}${popularity.source === 'estimate' ? ', estimated' : ''}` : 'After the first check'}
        />
        <Tile
          label="Difficulty"
          tip={
            <p>
              Reaching the top 10 may be harder when the top apps have many {store === 'playstore' ? 'installs' : 'ratings'} or use the keyword in their names
            </p>
          }
          value={
            hard !== null ? (
              <span className="text-lg font-semibold tabular-nums leading-none">{hard}</span>
            ) : (
              <span className="text-xs text-muted-foreground">{!difficulty ? 'Waiting' : difficulty.listed === 0 ? 'None' : 'Not known'}</span>
            )
          }
          words={
            !difficulty
              ? 'After the first check'
              : hard !== null
                ? `${difficultyWords(hard)}, ${Math.round(difficulty.targeting * Math.min(10, difficulty.listed))} of ${Math.min(10, difficulty.listed)} app names include it`
                : (unknownWhy ?? '')
          }
        />
        <Tile
          label="Opportunity"
          tip={<p>Popular keywords with less competition for a spot in the top 10 get higher scores</p>}
          value={
            opportunity !== null ? (
              <span className="text-lg font-semibold tabular-nums leading-none">{opportunity}</span>
            ) : (
              <span className="text-xs text-muted-foreground">{unknownWhy ? 'Not known' : 'Waiting'}</span>
            )
          }
          words={opportunity === null ? (unknownWhy ?? 'After the first check') : opportunity >= 50 ? 'High' : opportunity >= 30 ? 'Medium' : 'Low'}
        />
        <Tile
          label="Movement"
          tip={<p>Higher scores mean the top 10 results change more from day to day</p>}
          value={volatility ? <span className="text-lg font-semibold tabular-nums leading-none">{volatility.value}</span> : <span className="text-xs text-muted-foreground">Waiting</span>}
          words={volatility ? volatilityWords(volatility.value) : 'After 4 checks in a row'}
        />
      </div>
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="text-muted-foreground">Kind of search</span>
        <Select value={scores.kindPicked ? scores.kind : 'auto'} onValueChange={(value) => onKind(value === 'auto' ? null : (value as KeywordKind))}>
          <SelectTrigger className="h-7 w-auto gap-1.5 px-2 text-xs" aria-label="Kind of search">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="auto" className="text-xs">
              {KIND_WORDS[scores.guess]} (automatic)
            </SelectItem>
            <SelectItem value="own-brand" className="text-xs">
              {KIND_WORDS['own-brand']}
            </SelectItem>
            <SelectItem value="competitor-brand" className="text-xs">
              {KIND_WORDS['competitor-brand']}
            </SelectItem>
            <SelectItem value="generic" className="text-xs">
              {KIND_WORDS.generic}
            </SelectItem>
          </SelectContent>
        </Select>
        {scores.kind === 'competitor-brand' && <span className="text-[11px] text-muted-foreground">Growth skips this keyword when calculating visibility and suggesting changes</span>}
      </div>
    </div>
  );
}

function Tile({ label, tip, value, words }: { label: string; tip: React.ReactNode; value: React.ReactNode; words: string }) {
  return (
    <div className="min-w-0 rounded-md bg-muted/40 px-2.5 py-2">
      <p className="flex items-center gap-0.5 text-[11px] text-muted-foreground">
        {label}
        <InfoTip label={`About ${label.toLowerCase()}`}>{tip}</InfoTip>
      </p>
      <div className="mt-1 flex h-6 items-center">{value}</div>
      <p className="mt-1 text-[11px] leading-snug text-muted-foreground">{words}</p>
    </div>
  );
}

// --- the summary -----------------------------------------------------------------------------

/** The visibility tile: the number now and how it moved since about a week ago. */
export function VisibilityTile({ visibility }: { visibility: VisibilityNow | null }) {
  return (
    <div className="min-w-0" data-testid="growth-keyword-visibility">
      <p className="flex items-center gap-0.5 text-xs text-muted-foreground">
        Visibility
        <InfoTip label="About visibility">
          <p>
            Visibility measures how easy your app is to find across your keywords, from 0 to 100
          </p>
          <p>
            Your app scores 100 if it ranks first for every keyword
          </p>
          <p>
            Higher rankings and more popular keywords have a bigger effect on your score
          </p>
          <p>Growth skips searches for other apps by name</p>
        </InfoTip>
      </p>
      <p className="text-2xl font-semibold tabular-nums leading-tight">{visibility ? visibility.value : 'None'}</p>
      <p className="text-[11px] text-muted-foreground">
        {visibility && visibility.weekAgo !== null ? (
          <span className="inline-flex items-center gap-1">
            <Change now={visibility.value} before={visibility.weekAgo} /> since a week ago
          </span>
        ) : visibility ? (
          `over ${visibility.keywords} ${visibility.keywords === 1 ? 'keyword' : 'keywords'}`
        ) : (
          'after the first check'
        )}
      </p>
    </div>
  );
}

/**
 * Share of visibility splits the bar between the user's app and the apps followed,
 * each in its own colour, over the keywords every one of them was checked on.
 * The bar and a legend entry for every app are there before the first check,
 * on a grid whose rows depend only on how many apps there are, so nothing
 * below moves when a check fills them in. The seventh audit found the row
 * appearing when the check ended, and a click below it landing lower than
 * aimed. An app not checked yet says so in the legend, never 0%.
 */
export function VoiceBar({ voice, names, ownId }: { voice: VoiceShares; names: Map<string, string>; ownId: string }) {
  const { shares, unchecked } = voice;
  // Shares only when two apps were checked on the same keywords and one of them ranks: else every share is 0 out of 0.
  const state = voiceState(voice);
  const compared = state === 'shares';
  const nameOf = (id: string) => (id === ownId ? 'Your app' : names.get(id) ?? 'An app');
  const shareOf = (id: string) => shares.find((entry) => entry.appId === id)?.share ?? 0;
  // Your app first, then the most seen; the ones not checked yet last.
  const checked = shares.map((entry) => entry.appId).sort((a, b) => (a === ownId ? -1 : b === ownId ? 1 : compared ? shareOf(b) - shareOf(a) : 0));
  const apps = [...checked, ...[...unchecked].sort((a, b) => (a === ownId ? -1 : b === ownId ? 1 : 0))];
  const percent = (share: number) => (share > 0 && Math.round(share * 100) === 0 ? 'under 1%' : `${Math.round(share * 100)}%`);
  const valueOf = (id: string) =>
    unchecked.includes(id) ? 'not checked yet' : state === 'none' ? 'nothing to compare yet' : state === 'not-found' ? 'not found' : percent(shareOf(id));
  const label = apps.map((id) => `${nameOf(id)}: ${valueOf(id)}`).join(', ');
  return (
    <div className="space-y-1.5" data-testid="growth-keyword-voice">
      <p className="flex items-center gap-0.5 text-xs text-muted-foreground">
        Share of visibility
        <InfoTip label="About share of visibility">
          <p>The bar shows how much of the total visibility belongs to each app</p>
          <p>The comparison includes only keywords checked for every app in the latest search</p>
        </InfoTip>
      </p>
      <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-muted" role="img" aria-label={label}>
        {compared &&
          apps.map((id, index) =>
            shareOf(id) > 0 ? <span key={id} className="h-full" style={{ width: `${shareOf(id) * 100}%`, background: appColor(index) }} title={`${nameOf(id)}: ${valueOf(id)}`} /> : null
          )}
      </div>
      <ul className="grid grid-cols-2 gap-x-4 gap-y-1 text-[11px] text-muted-foreground sm:grid-cols-3 lg:grid-cols-4">
        {apps.map((id, index) => (
          <li key={id} className="flex min-w-0 items-center gap-1.5" title={`${nameOf(id)}: ${valueOf(id)}`}>
            <span aria-hidden className="inline-block h-2 w-2 shrink-0 rounded-full" style={{ background: unchecked.includes(id) ? 'hsl(var(--muted))' : appColor(index) }} />
            <span className="min-w-0 truncate">{nameOf(id)}</span>{' '}
            <span className={cn('shrink-0 tabular-nums', unchecked.includes(id) || !compared ? '' : 'text-foreground')}>{valueOf(id)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Installs a store search brought, as Google Play's reports count them, for the table. */
export function SearchInstalls({ acquisitions, visitors, monthLabel }: { acquisitions: number; visitors: number; monthLabel: string }) {
  const title = `${formatCount(acquisitions)} ${acquisitions === 1 ? 'install' : 'installs'} from ${formatCount(visitors)} ${visitors === 1 ? 'visitor' : 'visitors'} who searched for this keyword in ${monthLabel}`;
  return (
    <span className="whitespace-nowrap text-xs tabular-nums" title={title}>
      {formatCount(acquisitions)}
      <span className="ml-1 text-[10px] text-muted-foreground">{monthLabel}</span>
    </span>
  );
}
