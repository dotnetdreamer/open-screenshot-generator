"use client";

// Ratings: the app's star rating over time, its new ratings, the stars, and
// every country, beside the apps the user follows if they want, with the
// app's health on the same timeline (GrowthHealth.tsx) and every version.
//
// The stores keep no ratings history, so the history starts on the first
// day Growth read the ratings (ratingHistory.ts) and grows with each
// refresh. Written reviews are the one history the stores give in full, so
// "Written reviews" shows from the start. Every chart says where its numbers
// come from and from which day.

import React, { useMemo, useState } from 'react';
import { InfoIcon, StarIcon } from 'lucide-react';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { addDays, formatDay, today, windowEndingAt } from '@/lib/growth/dates';
import { formatCount, formatExact, formatRating } from '@/lib/growth/format';
import { andList } from '@/lib/growth/listingChecks';
import { ratingSummary } from '@/lib/growth/ratings';
import { countryRows, historyStart, newestStars, ratingBuckets, reviewBuckets, versionRatings, wholeAppCounts, type RatingGranularity } from '@/lib/growth/ratingHistory';
import { ratingHistogram } from '@/lib/growth/reviewTopics';
import { listingLanguageName, territoryName, UNKNOWN_TERRITORY } from '@/lib/growth/territories';
import type { StarCounts } from '@/lib/growth/types';
import { useRatingHistory } from '@/lib/growth/useRatingHistory';
import { healthBuckets, healthFinding, playVersionNames, ratingAround, versionHealth, versionRows, type HealthStore, type VersionRelease } from '@/lib/growth/health';
import { useAppHealth } from '@/lib/growth/useAppHealth';
import { cn } from '@/lib/utils';
import { InfoTip } from '../capture/InfoTip';
import { RatingsGoalCard } from './GrowthRatingsGoal';
import { HealthFindingCard, HealthStatus, HealthTimeline, HealthVersions, versionMarks } from './GrowthHealth';
import { RatingLines, StarBars, StarBreakdown, appColor, type ChartBand, type LineSeries, type StarBucket } from './GrowthRatingCharts';
import { Delta, EmptyState, Panel, SectionTitle, Stars, useGrowthView } from './GrowthShared';

type Mode = 'all' | 'new' | 'written';

const MODES: Array<[Mode, string]> = [
  ['all', 'All ratings'],
  ['new', 'New ratings'],
  ['written', 'Written reviews'],
];

const GRANULARITIES: Array<[RatingGranularity, string]> = [
  ['day', 'Days'],
  ['week', 'Weeks'],
  ['month', 'Months'],
];

/** Followed apps drawn beside yours at most, so the lines stay apart. */
const MAX_COMPARED = 3;

function Toggle<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: Array<[T, string]>; onChange: (value: T) => void }) {
  return (
    <div className="inline-flex rounded-md border p-0.5" role="group" aria-label={label}>
      {options.map(([option, text]) => (
        <button
          key={option}
          type="button"
          aria-pressed={value === option}
          onClick={() => onChange(option)}
          className={cn('rounded px-2.5 py-1 text-xs', value === option ? 'bg-muted font-medium' : 'text-muted-foreground hover:text-foreground')}
        >
          {text}
        </button>
      ))}
    </div>
  );
}

export function GrowthRatings() {
  const view = useGrowthView();
  const play = view.store === 'playstore';
  const [mode, setMode] = useState<Mode>('all');
  const [granularity, setGranularity] = useState<RatingGranularity>(view.rangeDays > 120 ? 'month' : view.rangeDays > 31 ? 'week' : 'day');
  const [territory, setTerritory] = useState('all');
  const [compared, setCompared] = useState<string[]>([]);

  const rivals = useMemo(() => view.rivals.list?.rivals ?? [], [view.rivals.list]);
  const ids = useMemo(() => [view.app.id, ...rivals.map((rival) => rival.id)].filter(Boolean), [view.app.id, rivals]);
  const history = useRatingHistory(ids);
  const rows = useMemo(() => history.byApp.get(view.app.id) ?? [], [history.byApp, view.app.id]);
  const span = useMemo(() => windowEndingAt(today(), view.rangeDays), [view.rangeDays]);
  const before = useMemo(() => ({ from: addDays(span.from, -view.rangeDays), to: addDays(span.from, -1) }), [span, view.rangeDays]);
  const started = historyStart(rows);
  // New ratings are counted from the second reading on: on Google Play, the second day its page was read.
  const countedFrom = play ? wholeAppCounts(rows)[0]?.date ?? null : started;

  const summary = ratingSummary(view.data.ratings);
  const countries = useMemo(() => countryRows(rows, view.data.ratings, span, { play }), [rows, view.data.ratings, span, play]);
  const placeName = (code: string) => (code === UNKNOWN_TERRITORY ? 'Every country' : /^[A-Z]{2}$/.test(code) ? territoryName(code) : listingLanguageName(code));
  const territories = useMemo(() => countries.map((row) => row.territory).filter((code) => code !== UNKNOWN_TERRITORY), [countries]);
  const shownTerritory = territory !== 'all' && !territories.includes(territory) ? 'all' : territory;

  const buckets = useMemo(() => ratingBuckets(rows, { territory: shownTerritory, granularity, window: span, play }), [rows, shownTerritory, granularity, span, play]);
  const previous = useMemo(() => ratingBuckets(rows, { territory: shownTerritory, granularity: 'month', window: before, play }), [rows, shownTerritory, before, play]);
  const reviewSeries = useMemo(
    () => reviewBuckets(view.data.reviews, { territory: shownTerritory, granularity, window: span, play }),
    [view.data.reviews, shownTerritory, granularity, span, play]
  );
  const versions = useMemo(() => (play ? [] : versionRatings(rows)), [rows, play]);

  // App health on the same timeline, and every version in one table.
  const store: HealthStore = play ? 'playstore' : 'appstore';
  const { health } = useAppHealth(view.app.id);
  const healthStatus = view.data.status.health;
  const healthSeries = useMemo(() => healthBuckets(health, { granularity, window: span, reviews: view.data.reviews }), [health, granularity, span, view.data.reviews]);
  // Google Play's vitals name builds; the reviews say which version each build is.
  const buildNames = useMemo(() => (play ? playVersionNames(view.data.reviews, health?.releaseNames) : {}), [play, view.data.reviews, health]);
  const versionHealthList = useMemo(() => versionHealth(health, buildNames), [health, buildNames]);
  const releases = useMemo<VersionRelease[]>(
    () => view.data.events.flatMap((event) => (event.kind === 'release' && event.version ? [{ version: event.version, date: event.date }] : [])),
    [view.data.events]
  );
  const tableRows = useMemo(
    () => versionRows(store, { versions: versionHealthList, ratingVersions: versions, reviews: view.data.reviews, releases, names: buildNames }),
    [store, versionHealthList, versions, view.data.reviews, releases, buildNames]
  );
  const finding = useMemo(() => healthFinding(store, versionHealthList), [store, versionHealthList]);
  const findingRow = finding ? tableRows.find((row) => row.key === finding.version.key) ?? null : null;
  const [chosenVersion, setChosenVersion] = useState<string | null>(null);
  const chosenRow = tableRows.find((row) => row.key === chosenVersion) ?? null;
  const band: ChartBand | null = chosenRow ? { from: chosenRow.from, to: chosenRow.to, label: chosenRow.name } : null;
  // Google Play's builds have no release dates on the timeline: their first day with users marks them.
  const markers = useMemo(() => (play ? [...view.data.events, ...versionMarks(view.app.id, tableRows)] : view.data.events), [play, view.data.events, view.app.id, tableRows]);
  const syncId = `growth-ratings-${view.app.id}`;

  const newCount = buckets.reduce((sum, bucket) => sum + bucket.newCount, 0);
  const newSummed = buckets.filter((bucket) => bucket.newAverage !== null && bucket.newCount > 0);
  const newAverage = newSummed.length ? newSummed.reduce((sum, bucket) => sum + bucket.newAverage! * bucket.newCount, 0) / newSummed.reduce((sum, bucket) => sum + bucket.newCount, 0) : null;
  const earlierNew = previous.reduce((sum, bucket) => sum + bucket.newCount, 0);
  const earlierCovered = !!countedFrom && countedFrom <= before.from;
  const lastAverage = [...buckets].reverse().find((bucket) => bucket.average !== null)?.average ?? null;
  const firstAverage = buckets.find((bucket) => bucket.average !== null)?.average ?? null;
  const averageChange = started && started <= span.from && lastAverage !== null && firstAverage !== null ? lastAverage - firstAverage : null;
  const stars = newestStars(rows, shownTerritory, { play });
  const written = ratingHistogram(view.data.reviews.filter((review) => shownTerritory === 'all' || (play ? review.language === shownTerritory : review.territory === shownTerritory)));
  const dayAverages = buckets.some((bucket) => bucket.dayAverage !== null);
  // Google Play counts ratings for the whole app only, from its page.
  const wholeCount = play ? [...buckets].reverse().find((bucket) => bucket.count !== null)?.count ?? null : null;
  const dayAverage = dayAverages ? buckets.filter((bucket) => bucket.dayAverage !== null).reduce((sum, bucket, _, all) => sum + bucket.dayAverage! / all.length, 0) : null;
  // A country picked on Google Play has no new ratings to count, only the files' day averages.
  const playCountry = play && shownTerritory !== 'all';
  const newAsDayAverage = dayAverages && !buckets.some((bucket) => bucket.newCount > 0);

  const starts = buckets.map((bucket) => bucket.start);
  const comparedRivals = rivals.filter((rival) => compared.includes(rival.id));
  const averageSeries: LineSeries[] = [
    { id: 'you', label: view.app.name, color: appColor(0), values: new Map(buckets.map((bucket) => [bucket.start, bucket.average])) },
    ...comparedRivals.map((rival, index) => {
      const rivalRows = history.byApp.get(rival.id) ?? [];
      const rivalBuckets = ratingBuckets(rivalRows, { territory: shownTerritory, granularity, window: span, play });
      return { id: rival.id, label: rival.name, color: appColor(index + 1), values: new Map(rivalBuckets.map((bucket) => [bucket.start, bucket.average])) };
    }),
  ];
  const countSeries: LineSeries[] = [{ id: 'count', label: 'Ratings', color: appColor(0), values: new Map(buckets.map((bucket) => [bucket.start, bucket.count])) }];

  const newBars: StarBucket[] = buckets.map((bucket) => ({
    start: bucket.start,
    end: bucket.end,
    stars: bucket.newStars,
    unknown: bucket.newUnknown,
    count: bucket.newCount,
    average: bucket.newAverage,
    note: bucket.reset
      ? `${view.words.owner} started counting the ratings again in this ${granularity}, so these are all the ratings since.`
      : bucket.spansGap
        ? `Some of these may be from before this ${granularity}: Growth reads the ratings when it refreshes.`
        : undefined,
  }));
  const writtenBars: StarBucket[] = reviewSeries.map((bucket) => ({ start: bucket.start, end: bucket.end, stars: bucket.stars, count: bucket.count, average: bucket.average }));

  if (!view.app.id) {
    return (
      <EmptyState icon={StarIcon} title="No ratings yet">
        Your app&apos;s star rating shows here, by day and by country, once Growth can read your app.
      </EmptyState>
    );
  }
  if (!history.loaded) return null;
  // Crash numbers alone are something to show too.
  const nothing = rows.length === 0 && view.data.ratings.length === 0 && view.data.reviews.length === 0 && !(health && Object.keys(health.days).length > 0);
  if (nothing) {
    return (
      <div className="space-y-4">
        <EmptyState icon={StarIcon} title="No ratings yet">
          {play
            ? 'Refresh to load your ratings. Google Play ratings come from the monthly report files, so add your Cloud Storage URI under Setup.'
            : 'Refresh to load your ratings. Growth reads your star rating in every country you sell in, and keeps a record from that day on.'}
        </EmptyState>
        {/* Crash numbers have a setup of their own, and its way out shows here too. */}
        <HealthStatus store={store} owner={view.words.owner} status={healthStatus} health={health} />
      </div>
    );
  }

  const historyNote = started
    ? `Growth keeps a record of your ratings from ${formatDay(started, { withYear: true })}, the first day it read them. The stores keep none.`
    : 'Growth starts its record of your ratings with the next refresh. The stores keep none.';

  return (
    <div className="space-y-4" data-testid="growth-ratings">
      <SectionTitle
        title="Ratings"
        hint={
          <span className="inline-flex items-center gap-1">
            Your star rating over time, the new ratings and every country
            <InfoTip label="Where the ratings come from">
              <p>{historyNote}</p>
              <p>
                {play
                  ? "Google Play: each average comes from your monthly report files, with a figure for every day, or from your Google Play page on the days the desktop app read it there. The page also gives the number of ratings, which is the same whole-app number in every country, so Growth counts new ratings for the whole app only. The desktop app reads the page twice a day."
                  : 'App Store: Apple says how many ratings your app has in each country and their average, but not how many have each number of stars. New ratings are the difference between two days.'}
              </p>
            </InfoTip>
          </span>
        }
        actions={
          <Select value={shownTerritory} onValueChange={setTerritory}>
            <SelectTrigger className="h-8 w-[170px] text-xs" aria-label="Country">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all" className="text-xs">
                All countries
              </SelectItem>
              {territories.map((code) => (
                <SelectItem key={code} value={code} className="text-xs">
                  {placeName(code)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        }
      />

      <div className="grid gap-4 md:grid-cols-3">
        <Panel>
          <p className="text-xs text-muted-foreground">Average rating</p>
          <div className="mt-1 flex items-end gap-2">
            <p className="text-3xl font-semibold leading-none" data-testid="growth-ratings-average">
              {formatRating(shownTerritory === 'all' ? summary.average ?? lastAverage : countries.find((row) => row.territory === shownTerritory)?.average)}
            </p>
            <Stars rating={(shownTerritory === 'all' ? summary.average ?? lastAverage : countries.find((row) => row.territory === shownTerritory)?.average) ?? 0} className="mb-1" />
          </div>
          <p className="mt-2 text-xs text-muted-foreground">
            {shownTerritory === 'all'
              ? summary.count !== null
                ? `${formatExact(summary.count)} rating${summary.count === 1 ? '' : 's'} in ${summary.countries} ${summary.countries === 1 ? 'country' : 'countries'}`
                : wholeCount !== null
                  ? `${formatExact(wholeCount)} rating${wholeCount === 1 ? '' : 's'} in every country`
                  : summary.average !== null
                    ? 'Average of all ratings'
                    : 'No ratings yet'
              : (() => {
                  const row = countries.find((entry) => entry.territory === shownTerritory);
                  return row?.count !== null && row?.count !== undefined ? `${formatExact(row.count)} rating${row.count === 1 ? '' : 's'} in ${placeName(shownTerritory)}` : 'Average of all ratings';
                })()}
          </p>
          {averageChange !== null && Math.abs(averageChange) >= 0.005 && (
            <p
              className={cn('mt-1 text-xs', averageChange > 0 ? 'text-[hsl(var(--growth-good))]' : 'text-[hsl(var(--growth-bad))]')}
              title={`From ${formatRating(firstAverage)} at the start of the period`}
            >
              {averageChange > 0 ? 'Up' : 'Down'} {Math.abs(averageChange).toFixed(2)} stars in the last {view.rangeDays} days
            </p>
          )}
        </Panel>

        <Panel>
          <p className="text-xs text-muted-foreground">New ratings in the period</p>
          {newAsDayAverage ? (
            <>
              <p className="mt-1 text-3xl font-semibold leading-none">{formatRating(dayAverage)}</p>
              <p className="mt-2 text-xs text-muted-foreground">
                Average of the ratings given each day. {playCountry ? 'Google Play counts new ratings for the whole app only.' : 'Google gives no number of new ratings.'}
              </p>
            </>
          ) : playCountry ? (
            <>
              <p className="mt-1 text-3xl font-semibold leading-none">n/a</p>
              <p className="mt-2 text-xs text-muted-foreground">Google Play counts new ratings for the whole app only. Pick All countries to see them.</p>
            </>
          ) : (
            <>
              <p className="mt-1 text-3xl font-semibold leading-none" data-testid="growth-ratings-new">
                {countedFrom ? formatExact(newCount) : 'n/a'}
              </p>
              <p className="mt-2 text-xs text-muted-foreground">
                {!countedFrom
                  ? play
                    ? 'The desktop app counts new ratings from your Google Play page'
                    : 'Growth counts new ratings from the next refresh on'
                  : newAverage !== null
                    ? `${formatRating(newAverage)} stars on average`
                    : newCount > 0 && play
                      ? dayAverage !== null
                        ? `The ratings given each day average ${formatRating(dayAverage)} stars`
                        : "Google Play doesn't say what stars they gave"
                      : newCount > 0
                        ? 'Too many ratings in all to work out their average'
                        : countedFrom > span.from
                          ? `Counted from ${formatDay(countedFrom)}`
                          : 'No new ratings'}
              </p>
              {play && countedFrom && countedFrom > span.from && newCount > 0 && (
                <p className="mt-1 text-xs text-muted-foreground">Counted from {formatDay(countedFrom)}</p>
              )}
              {earlierCovered && countedFrom && countedFrom <= span.from && earlierNew + newCount > 0 && (
                <p className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
                  <Delta change={earlierNew > 0 ? newCount / earlierNew - 1 : null} />
                  <span>vs the {view.rangeDays} days before</span>
                </p>
              )}
            </>
          )}
        </Panel>

        <Panel>
          <p className="mb-2 flex items-center gap-1 text-xs text-muted-foreground">
            {stars ? (shownTerritory === 'all' && play ? `Ratings by stars in ${placeName(stars.territories[0])}` : 'Ratings by stars') : 'Written reviews by stars'}
            <InfoTip label="Where the stars come from">
              {stars ? (
                <p>
                  The mix of stars on your Google Play page in {andList(stars.territories.map(placeName))}, as the desktop app last read it.
                  {shownTerritory === 'all' ? " Each country's page has its own mix, so pick a country to see another." : ''}
                </p>
              ) : play ? (
                <p>The desktop app reads the stars of every rating from your Google Play page twice a day. Until then, these are the stars of your written reviews.</p>
              ) : (
                <p>Apple doesn&apos;t share how many of your ratings have each number of stars, so these are the stars of your written reviews.</p>
              )}
            </InfoTip>
          </p>
          {/* A Google Play page's stars are its country's mix, the bars near the whole app's count: the shares are real, the numbers aren't. */}
          <StarBreakdown stars={stars?.stars ?? (written as StarCounts)} sharesOnly={!!stars && play} />
        </Panel>
      </div>

      <RatingsGoalCard
        average={shownTerritory === 'all' ? summary.average ?? lastAverage : countries.find((row) => row.territory === shownTerritory)?.average ?? null}
        count={shownTerritory === 'all' ? summary.count : countries.find((row) => row.territory === shownTerritory)?.count ?? null}
        country={shownTerritory === 'all' ? null : placeName(shownTerritory)}
        play={play}
      />

      {finding && (
        <HealthFindingCard
          store={store}
          finding={finding}
          rating={ratingAround(rows, findingRow?.from ?? finding.version.from, { play })}
          crashReviewIds={findingRow?.crashReviewIds ?? []}
          since={findingRow?.from ?? finding.version.from}
          shown={chosenVersion === finding.version.key}
          onShow={() => setChosenVersion((current) => (current === finding.version.key ? null : finding.version.key))}
          onReadReviews={(ids) => view.goTo('reviews', { reviewIds: ids })}
        />
      )}

      <Panel className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Toggle label="Show" value={mode} options={MODES} onChange={setMode} />
          <div className="flex flex-wrap items-center gap-2">
            {mode === 'all' && rivals.length > 0 && (
              <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Compare with">
                <span className="text-xs text-muted-foreground">Compare with</span>
                {rivals.map((rival) => {
                  const on = compared.includes(rival.id);
                  const index = comparedRivals.findIndex((entry) => entry.id === rival.id);
                  return (
                    <button
                      key={rival.id}
                      type="button"
                      aria-pressed={on}
                      disabled={!on && compared.length >= MAX_COMPARED}
                      title={!on && compared.length >= MAX_COMPARED ? `Compare up to ${MAX_COMPARED} apps at a time` : undefined}
                      onClick={() => setCompared((current) => (on ? current.filter((id) => id !== rival.id) : [...current, rival.id]))}
                      className={cn('inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] disabled:opacity-50', on ? 'border-foreground' : 'hover:bg-muted')}
                    >
                      {on && <span aria-hidden className="h-2 w-2 rounded-full" style={{ background: appColor(index + 1) }} />}
                      {rival.name}
                    </button>
                  );
                })}
              </div>
            )}
            <Toggle label="Group by" value={granularity} options={GRANULARITIES} onChange={setGranularity} />
          </div>
        </div>

        {mode === 'all' && (
          <div className="space-y-4">
            <div>
              <p className="mb-1 text-xs font-medium">Average rating</p>
              {buckets.some((bucket) => bucket.average !== null) || comparedRivals.length > 0 ? (
                <RatingLines starts={starts} series={averageSeries} granularity={granularity} events={markers} label="Average rating" band={band} syncId={syncId} />
              ) : (
                <HistoryWaits started={started} />
              )}
            </div>
            {buckets.some((bucket) => bucket.count !== null) && (
              <div>
                <p className="mb-1 text-xs font-medium">Number of ratings</p>
                <RatingLines
                  starts={starts}
                  series={countSeries}
                  granularity={granularity}
                  events={markers}
                  band={band}
                  syncId={syncId}
                  height={160}
                  domain={undefinedDomain(buckets.map((bucket) => bucket.count))}
                  format={(value) => formatCount(value)}
                  label="Number of ratings"
                  whole
                />
              </div>
            )}
          </div>
        )}

        {mode === 'new' &&
          (newAsDayAverage ? (
            <div>
              <p className="mb-1 text-xs font-medium">Average of the ratings given</p>
              <RatingLines
                starts={starts}
                series={[{ id: 'day', label: 'Ratings given', color: appColor(0), values: new Map(buckets.map((bucket) => [bucket.start, bucket.dayAverage])) }]}
                granularity={granularity}
                events={markers}
                band={band}
                syncId={syncId}
                label="Average of the ratings given"
              />
              <p className="mt-2 text-xs text-muted-foreground">Google Play gives the average of each day&apos;s ratings, not how many there were.</p>
            </div>
          ) : playCountry ? (
            <p className="py-8 text-center text-xs text-muted-foreground">Google Play counts new ratings for the whole app only. Pick All countries to see them.</p>
          ) : countedFrom ? (
            <div>
              <StarBars buckets={newBars} granularity={granularity} events={markers} what="new ratings" band={band} syncId={syncId} />
              {countedFrom > span.from && (
                <p className="mt-2 text-xs text-muted-foreground">
                  Counted from {formatDay(countedFrom, { withYear: true })}, {play ? 'the first day the desktop app read your Google Play page' : 'the first day Growth read your ratings'}.
                </p>
              )}
            </div>
          ) : (
            <HistoryWaits started={started} />
          ))}

        {mode === 'written' &&
          (view.data.reviews.length === 0 ? (
            <p className="py-8 text-center text-xs text-muted-foreground">No written reviews yet</p>
          ) : (
            <div>
              <StarBars buckets={writtenBars} granularity={granularity} events={markers} what="written reviews" band={band} syncId={syncId} />
              <p className="mt-2 text-xs text-muted-foreground">Ratings that come with text. The stores send every one, so this goes back to your first review.</p>
            </div>
          ))}

        <HealthTimeline
          store={store}
          owner={view.words.owner}
          health={health}
          status={healthStatus}
          buckets={healthSeries}
          granularity={granularity}
          events={markers}
          band={band}
          syncId={syncId}
          bars={mode === 'written' || (mode === 'new' && !!countedFrom && !newAsDayAverage && !playCountry)}
          everyCountry={shownTerritory !== 'all'}
        />
      </Panel>

      <HealthVersions
        store={store}
        rows={tableRows}
        hangUnit={health?.hangs?.unit ?? null}
        hangSummary={health?.hangs?.summary ?? null}
        selected={chosenVersion}
        onSelect={setChosenVersion}
        onReadReviews={(ids) => view.goTo('reviews', { reviewIds: ids })}
      />

      <Panel className="min-w-0">
        <SectionTitle
          title="Countries"
          hint={
            !started
              ? 'The rating in each country, as Growth last read it'
              : play
                ? `The change in each country's average over the last ${view.rangeDays} days. Google Play counts ratings for the whole app only`
                : `New ratings and the change in the average over the last ${view.rangeDays} days`
          }
        />
        {countries.length === 0 ? (
          <p className="text-xs text-muted-foreground">No ratings by country yet</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs" data-testid="growth-ratings-countries">
              <thead className="border-b bg-muted/40 text-muted-foreground">
                <tr className="text-left">
                  <th className="px-3 py-2 font-medium">Country</th>
                  <th className="py-2 pr-3 text-right font-medium">Rating</th>
                  {!play && <th className="py-2 pr-3 text-right font-medium">Ratings</th>}
                  {!play && <th className="py-2 pr-3 text-right font-medium">New</th>}
                  <th className="py-2 pr-3 text-right font-medium">Change</th>
                  <th className="w-32 py-2 font-medium">Stars</th>
                </tr>
              </thead>
              <tbody>
                {countries.map((row) => (
                  <tr
                    key={row.territory}
                    className={cn('cursor-pointer border-b last:border-0 hover:bg-muted/50', row.territory === shownTerritory && 'bg-muted/60')}
                    onClick={() => setTerritory(row.territory === UNKNOWN_TERRITORY || row.territory === shownTerritory ? 'all' : row.territory)}
                    aria-selected={row.territory === shownTerritory}
                  >
                    <td className="px-3 py-2">{placeName(row.territory)}</td>
                    <td className="py-2 pr-3 text-right tabular-nums">{formatRating(row.average)}</td>
                    {!play && <td className="py-2 pr-3 text-right tabular-nums">{row.count === null ? 'n/a' : formatExact(row.count)}</td>}
                    {!play && <td className="py-2 pr-3 text-right tabular-nums">{started ? formatExact(row.newCount) : 'n/a'}</td>}
                    <td className="py-2 pr-3 text-right tabular-nums">
                      {row.change === null ? (
                        <span className="text-muted-foreground">n/a</span>
                      ) : (
                        <span className={cn(row.change > 0.004 && 'text-[hsl(var(--growth-good))]', row.change < -0.004 && 'text-[hsl(var(--growth-bad))]')}>
                          {row.change > 0 ? '+' : ''}
                          {row.change.toFixed(2)}
                        </span>
                      )}
                    </td>
                    <td className="py-2">{row.stars ? <MiniStars stars={row.stars} sharesOnly={play} /> : <span className="text-muted-foreground">n/a</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </div>
  );
}

/** A domain for a count chart that does not start at zero, so a slow climb shows. */
function undefinedDomain(values: Array<number | null>): [number, number] | undefined {
  const present = values.filter((value): value is number => typeof value === 'number');
  if (present.length === 0) return undefined;
  const low = Math.min(...present);
  const high = Math.max(...present);
  const pad = Math.max(1, Math.round((high - low) * 0.15));
  return [Math.max(0, low - pad), high + pad];
}

function HistoryWaits({ started }: { started: string | null }) {
  return (
    <div className="flex items-start gap-2 rounded-md bg-muted/50 px-3 py-4 text-xs text-muted-foreground">
      <InfoIcon className="mt-0.5 h-3.5 w-3.5 shrink-0" />
      <span>
        {started
          ? `Growth read your ratings first on ${formatDay(started, { withYear: true })}. The chart fills in with each refresh, and new ratings show from the second day on.`
          : 'The stores keep no history of ratings, so Growth keeps its own from the next refresh on. New ratings show from the second day.'}
      </span>
    </div>
  );
}

/** A country's stars as one bar. With `sharesOnly` (a Google Play page's mix), the tooltip gives each star's share, not the bars' numbers. */
function MiniStars({ stars, sharesOnly = false }: { stars: StarCounts; sharesOnly?: boolean }) {
  const total = stars.reduce((sum, value) => sum + value, 0);
  if (total === 0) return <span className="text-muted-foreground">none</span>;
  const label = (star: number) => `${star} ${star === 1 ? 'star' : 'stars'}: ${sharesOnly ? `${Math.round((stars[star - 1] / total) * 100)}%` : formatExact(stars[star - 1])}`;
  return (
    <span className="flex h-2 w-28 overflow-hidden rounded-full bg-muted" title={[5, 4, 3, 2, 1].map(label).join(', ')}>
      {[1, 2, 3, 4, 5].map((star) => (
        <span key={star} className="h-full" style={{ width: `${(stars[star - 1] / total) * 100}%`, background: `hsl(var(--growth-star-${star}))` }} />
      ))}
    </span>
  );
}
