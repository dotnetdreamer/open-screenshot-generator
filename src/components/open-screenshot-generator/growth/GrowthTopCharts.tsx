"use client";

// Charts: the 100 apps the App Store or Google Play ranks first in any
// country, category and kind (charts.ts), how each moved since the chart was
// last read on an earlier day, and where the user's app stands in its own
// charts and in the charts the user follows, day by day (chartWatch.ts).
//
// App Store charts come from Apple's public feed, which needs no key, so this
// section works in the web build and with no app picked. Google Play's need
// the desktop app, and the screen says so with the store still switchable.
//
// The chart picked outlives a visit to another section (`lastPicked`), since
// the view mounts a fresh screen per section.

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowDownIcon,
  ArrowUpIcon,
  BookmarkCheckIcon,
  BookmarkIcon,
  ExternalLinkIcon,
  ListOrderedIcon,
  Loader2Icon,
  RefreshCwIcon,
  XIcon,
} from 'lucide-react';
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from '@/components/ui/select';
import { openExternal } from '@/lib/desktop';
import {
  CHART_KINDS,
  CHART_KIND_LABELS,
  CHART_SIZES,
  askedFor,
  canReadCharts,
  categoriesOf,
  chartKey,
  chartMoves,
  chartTitle,
  droppedOut,
  moveCounts,
  parseChartKey,
  rankIn,
  type ChartKind,
  type ChartMove,
  type ChartRef,
} from '@/lib/growth/charts';
import {
  MAX_FOLLOWED_CHARTS,
  chartForScreen,
  ensureOwnCharts,
  followChart,
  onChartsChange,
  readChart,
  readChartPassState,
  readFollows,
  readRankBook,
  unfollowChart,
  type ChartFollow,
  type ChartPassState,
  type OwnCharts,
  type RankBook,
  type RankPoint,
  type StoredChart,
} from '@/lib/growth/chartWatch';
import { dayOf, formatDay } from '@/lib/growth/dates';
import { formatAgo, formatRating } from '@/lib/growth/format';
import { isRivalAppId, localTerritory } from '@/lib/growth/rivals';
import { STORE_WORDS, storeOf, type GrowthStore } from '@/lib/growth/stores';
import { TERRITORY_CODES, territoryName } from '@/lib/growth/territories';
import { cn } from '@/lib/utils';
import { InfoTip } from '../capture/InfoTip';
import { AppIcon, Toggle } from './GrowthCompetitors';
import { AXIS, appColor } from './GrowthRatingCharts';
import { EmptyState, Gated, Panel, SectionTitle, useGrowthView } from './GrowthShared';

const DESKTOP_URL = 'https://openscrgen.app';

/** The chart on screen when the user left the section, so coming back opens it again. */
let lastPicked: ChartRef | null = null;

/** Lines on the rank chart, so it stays readable. */
const MAX_LINES = 5;

const COUNTRIES = [...TERRITORY_CODES].sort((a, b) => territoryName(a).localeCompare(territoryName(b)));

function errorText(error: unknown): string {
  return error instanceof Error && error.message ? error.message : "The store didn't answer. Try again in a moment";
}

/** Reads a chart from storage and keeps it current while the screen shows it, capturing a new one when it is old. */
/** `epoch` counts the Check now clicks for this chart: past the first load, a click asks the store again. */
function useChart(ref: ChartRef, epoch: number): { stored: StoredChart; loading: boolean; error: string | null } {
  const key = chartKey(ref);
  const [stored, setStored] = useState<StoredChart>({ latest: null, previous: null });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    const read = () => void readChart(key).then((next) => live && setStored(next), (failure) => console.error('The chart could not be read', failure));
    setStored({ latest: null, previous: null });
    setError(null);
    read();
    const unsubscribe = onChartsChange(read);
    return () => {
      live = false;
      unsubscribe();
    };
  }, [key]);

  useEffect(() => {
    const parsed = parseChartKey(key);
    if (!parsed || !canReadCharts(parsed.store)) return;
    const stop = new AbortController();
    setLoading(true);
    setError(null);
    chartForScreen(parsed, { signal: stop.signal, again: epoch > 0 })
      .then((next) => {
        if (!stop.signal.aborted) setStored(next);
      })
      .catch((failure) => {
        if (stop.signal.aborted) return;
        console.error('The chart could not be loaded', failure);
        setError(errorText(failure));
      })
      .finally(() => {
        if (!stop.signal.aborted) setLoading(false);
      });
    return () => stop.abort();
  }, [key, epoch]);

  return { stored, loading, error };
}

function useChartsData(appId: string | null): { follows: ChartFollow[]; book: RankBook; own: OwnCharts | null; ownError: string | null; pass: ChartPassState } {
  const [follows, setFollows] = useState<ChartFollow[]>([]);
  const [book, setBook] = useState<RankBook>({});
  const [own, setOwn] = useState<OwnCharts | null>(null);
  const [ownError, setOwnError] = useState<string | null>(null);
  const [pass, setPass] = useState<ChartPassState>({});

  useEffect(() => {
    let live = true;
    const read = () => {
      void Promise.all([readFollows(), appId ? readRankBook(appId) : Promise.resolve({}), readChartPassState()]).then(
        ([nextFollows, nextBook, nextPass]) => {
          if (!live) return;
          setFollows(nextFollows);
          setBook(nextBook);
          setPass(nextPass);
        },
        (failure) => console.error('The charts could not be read', failure)
      );
    };
    read();
    const unsubscribe = onChartsChange(read);
    return () => {
      live = false;
      unsubscribe();
    };
  }, [appId]);

  useEffect(() => {
    setOwn(null);
    setOwnError(null);
    if (!appId) return;
    const stop = new AbortController();
    const read = () =>
      void ensureOwnCharts(appId).then(
        (next) => {
          if (stop.signal.aborted) return;
          setOwn(next);
          setOwnError(null);
        },
        (failure) => {
          if (stop.signal.aborted) return;
          console.error("The app's charts could not be worked out", failure);
          setOwnError(errorText(failure));
        }
      );
    read();
    const unsubscribe = onChartsChange(read);
    return () => {
      stop.abort();
      unsubscribe();
    };
  }, [appId]);

  return { follows, book, own, ownError, pass };
}

export function GrowthTopCharts() {
  const view = useGrowthView();
  const yourApp = view.rivals.list?.yourApp;
  const ownId = isRivalAppId(view.app.id) ? view.app.id : isRivalAppId(yourApp?.id) ? yourApp!.id : null;
  const ownName = isRivalAppId(view.app.id) ? view.app.name : yourApp?.name ?? 'Your app';
  const ownStore: GrowthStore | null = ownId ? storeOf(ownId) : null;
  const followed = useMemo(() => new Map((view.rivals.list?.rivals ?? []).map((rival) => [rival.id, rival.name])), [view.rivals.list]);

  const { follows, book, own, ownError, pass } = useChartsData(ownId);

  const [ref, setRefState] = useState<ChartRef>(
    () =>
      lastPicked ?? {
        store: ownStore ?? view.store,
        country: view.rivals.list?.countries[0] ?? localTerritory() ?? 'US',
        category: (ownStore ?? view.store) === 'playstore' ? 'APPLICATION' : 'all',
        kind: 'free',
      }
  );
  const [touched, setTouched] = useState(lastPicked !== null);
  const setRef = useCallback((next: ChartRef) => {
    lastPicked = next;
    setTouched(true);
    setRefState(next);
  }, []);
  // Until the user picks one, the screen opens on the app's own chart once Growth knows it.
  useEffect(() => {
    if (touched || !own || own.charts.length === 0) return;
    const first = parseChartKey(own.charts[0]);
    if (first) setRefState(first);
  }, [own, touched]);

  const key = chartKey(ref);
  // Check now counts for the chart it was clicked on, so the next chart picked loads as usual.
  const [checks, setChecks] = useState<{ key: string; count: number } | null>(null);
  const checkNow = () => setChecks((current) => ({ key, count: current?.key === key ? current.count + 1 : 1 }));
  const { stored, loading, error } = useChart(ref, checks?.key === key ? checks.count : 0);
  const readable = canReadCharts(ref.store);
  const latest = stored.latest;
  const previous = stored.previous;
  const moves = useMemo(() => (latest ? chartMoves(latest, previous) : new Map<string, ChartMove>()), [latest, previous]);
  const counts = latest ? moveCounts(latest, previous) : null;
  const gone = latest ? droppedOut(latest, previous) : [];
  const isFollowed = follows.some((entry) => entry.key === key);
  const [note, setNote] = useState<string | null>(null);

  const ownHere = ownId && ownStore === ref.store ? ownId : null;
  const ownRank = ownHere && latest ? rankIn(latest, ownHere) : null;

  const toggleFollow = async () => {
    setNote(null);
    if (isFollowed) {
      await unfollowChart(key);
      return;
    }
    const added = await followChart(ref);
    if (!added) setNote(`You follow ${MAX_FOLLOWED_CHARTS} charts, the most Growth checks each day. Stop following one first`);
  };

  const categories = categoriesOf(ref.store);
  const storeWords = STORE_WORDS[ref.store];

  return (
    <div className="space-y-4" data-testid="growth-charts">
      <SectionTitle
        title="Top charts"
        hint={
          <span className="inline-flex items-center gap-1">
            The apps each store ranks first, 100 on the App Store and 200 on Google Play, in any country and category, and where your app is
            <InfoTip label="Where the charts come from">
              <p>App Store charts come from Apple&apos;s public chart feed, which needs no key. Google Play charts come from Google Play itself and need the desktop app.</p>
              <p>Growth checks your app&apos;s charts and the charts you follow once a day while the app is open, and keeps a record of your app&apos;s place. The stores keep none.</p>
            </InfoTip>
          </span>
        }
        actions={
          <Gated reason={readable ? null : 'Google Play charts need the desktop app'}>
            <Button variant="outline" size="sm" className="h-8" disabled={loading} onClick={checkNow}>
              {loading ? <Loader2Icon className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <RefreshCwIcon className="mr-1.5 h-3.5 w-3.5" />}
              Check now
            </Button>
          </Gated>
        }
      />

      <div className="flex flex-wrap items-center gap-2">
        <Toggle
          label="Store"
          value={ref.store}
          options={[
            ['appstore', 'App Store'],
            ['playstore', 'Google Play'],
          ]}
          onChange={(store) => setRef({ ...ref, store, category: store === 'playstore' ? 'APPLICATION' : 'all' })}
        />
        <Select value={ref.country} onValueChange={(country) => setRef({ ...ref, country })}>
          <SelectTrigger className="h-8 w-[170px] text-xs" aria-label="Country">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {COUNTRIES.map((code) => (
              <SelectItem key={code} value={code} className="text-xs">
                {territoryName(code)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={ref.category} onValueChange={(category) => setRef({ ...ref, category })}>
          <SelectTrigger className="h-8 w-[200px] text-xs" aria-label="Category">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              <SelectLabel className="text-[11px]">Apps</SelectLabel>
              {categories
                .filter((category) => !category.games)
                .map((category) => (
                  <SelectItem key={category.id} value={category.id} className="text-xs">
                    {category.name}
                  </SelectItem>
                ))}
            </SelectGroup>
            <SelectGroup>
              <SelectLabel className="text-[11px]">Games</SelectLabel>
              {categories
                .filter((category) => category.games)
                .map((category) => (
                  <SelectItem key={category.id} value={category.id} className="text-xs">
                    {category.name}
                  </SelectItem>
                ))}
            </SelectGroup>
          </SelectContent>
        </Select>
        <Toggle label="Chart" value={ref.kind} options={CHART_KINDS.map((kind): [ChartKind, string] => [kind, CHART_KIND_LABELS[kind]])} onChange={(kind) => setRef({ ...ref, kind })} />
        <Button
          variant={isFollowed ? 'secondary' : 'outline'}
          size="sm"
          className="h-8"
          onClick={() => void toggleFollow()}
          aria-pressed={isFollowed}
          title={isFollowed ? 'Stop following this chart' : 'Growth checks a chart you follow once a day and keeps your app\'s place in it'}
        >
          {isFollowed ? <BookmarkCheckIcon className="mr-1.5 h-3.5 w-3.5" /> : <BookmarkIcon className="mr-1.5 h-3.5 w-3.5" />}
          {isFollowed ? 'Following' : 'Follow this chart'}
        </Button>
      </div>
      {note && <p className="text-xs text-destructive">{note}</p>}

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_340px]">
        <Panel className="min-w-0">
          <SectionTitle
            title={`${chartTitle(ref)} in ${territoryName(ref.country)}`}
            hint={
              latest
                ? previous
                  ? `${storeWords.store}, checked ${formatAgo(latest.at)}. Moves since ${formatDay(previous.date, { withYear: false })}`
                  : `${storeWords.store}, checked ${formatAgo(latest.at)}. Follow this chart to see how apps move from day to day`
                : storeWords.store
            }
            actions={
              counts && previous ? (
                <p className="text-[11px] text-muted-foreground" data-testid="growth-chart-counts">
                  {counts.up} up, {counts.down} down, {counts.entered} new, {counts.dropped} out
                </p>
              ) : undefined
            }
          />
          {!readable ? (
            <EmptyState icon={ListOrderedIcon} title="Google Play charts need the desktop app">
              <p>Google Play sends its charts only to apps, not to web pages. App Store charts work here.</p>
              <Button size="sm" variant="outline" className="mt-3 h-7 text-xs" onClick={() => void openExternal(DESKTOP_URL)}>
                Get the desktop app
                <ExternalLinkIcon className="ml-1 h-3 w-3" />
              </Button>
            </EmptyState>
          ) : error && !latest ? (
            <div className="flex flex-col items-start gap-2 rounded-md border border-dashed p-4 text-xs" role="alert">
              <p className="font-medium">This chart didn&apos;t load</p>
              <p className="text-muted-foreground">{error}</p>
              <Button size="sm" variant="outline" className="h-7 text-xs" onClick={checkNow}>
                Try again
              </Button>
            </div>
          ) : !latest ? (
            <p className="flex items-center gap-2 py-6 text-xs text-muted-foreground">
              <Loader2Icon className="h-4 w-4 animate-spin" />
              Loading the chart
            </p>
          ) : latest.entries.length === 0 ? (
            <EmptyState icon={ListOrderedIcon} title="No apps in this chart">
              {storeWords.store} lists no apps here for {territoryName(ref.country)} right now.
            </EmptyState>
          ) : (
            <>
              {error && <p className="mb-2 text-xs text-destructive">{error}. This is the chart from {formatAgo(latest.at)}.</p>}
              <ol className="divide-y" data-testid="growth-chart-list">
                {latest.entries.map((entry, index) => {
                  const mine = entry.id === ownHere;
                  const following = followed.get(entry.id);
                  return (
                    <li
                      key={entry.id}
                      data-chart-app={entry.id}
                      data-chart-rank={index + 1}
                      className={cn('flex items-center gap-3 px-1 py-2', mine && 'rounded-md bg-[hsl(var(--growth-series))]/10 ring-1 ring-[hsl(var(--growth-series))]/40')}
                    >
                      <span className="w-7 shrink-0 text-right text-sm font-semibold tabular-nums">{index + 1}</span>
                      <MoveChip move={moves.get(entry.id)} />
                      <AppIcon url={entry.iconUrl} className="h-9 w-9" />
                      <div className="min-w-0 flex-1">
                        <p className="flex min-w-0 items-center gap-1.5 text-sm">
                          <span className="truncate font-medium">{entry.name || 'Unnamed app'}</span>
                          {mine && <span className="shrink-0 rounded-full bg-[hsl(var(--growth-series))] px-1.5 py-0.5 text-[10px] font-medium text-white">Your app</span>}
                          {following && !mine && <span className="shrink-0 rounded-full bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">Following</span>}
                        </p>
                        <p className="truncate text-xs text-muted-foreground">
                          {[entry.developer, entry.genre, entry.rating !== null ? `${formatRating(entry.rating)} stars` : null].filter(Boolean).join(' · ')}
                        </p>
                      </div>
                      {entry.priceLabel && <span className="shrink-0 text-xs text-muted-foreground">{entry.priceLabel}</span>}
                    </li>
                  );
                })}
              </ol>
              {gone.length > 0 && (
                <details className="mt-3 rounded-md border px-3 py-2 text-xs">
                  <summary className="cursor-pointer select-none font-medium">
                    {gone.length === 1 ? '1 app' : `${gone.length} apps`} dropped out since {formatDay(previous!.date, { withYear: false })}
                  </summary>
                  <ul className="mt-2 space-y-1.5">
                    {gone.map(({ entry, was }) => (
                      <li key={entry.id} className="flex items-center gap-2">
                        <AppIcon url={entry.iconUrl} className="h-6 w-6 rounded-md" />
                        <span className="min-w-0 flex-1 truncate">{entry.name}</span>
                        <span className="shrink-0 text-muted-foreground">was {was}</span>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </>
          )}
        </Panel>

        <div className="space-y-4">
          <YourAppPanel
            ownId={ownId}
            ownName={ownName}
            ownStore={ownStore}
            chartStore={ref.store}
            rank={ownRank}
            move={ownHere ? moves.get(ownHere) : undefined}
            captured={!!latest}
            asked={latest ? askedFor(latest) : CHART_SIZES[ref.store]}
            own={own}
            ownError={ownError}
            book={book}
            onOpen={setRef}
            onSwitchStore={(store) => setRef({ ...ref, store, category: store === 'playstore' ? 'APPLICATION' : 'all' })}
            onCompetitors={() => view.goTo('competitors')}
          />
          <RankHistory book={book} own={own} follows={follows} store={ownStore} />
          <FollowsPanel follows={follows} book={book} current={key} pass={pass} onOpen={setRef} onStop={(entry) => void unfollowChart(entry)} />
        </div>
      </div>
    </div>
  );
}

function MoveChip({ move }: { move: ChartMove | undefined }) {
  if (!move || move.kind === 'unknown') return <span className="w-10 shrink-0" aria-hidden />;
  if (move.kind === 'entered') {
    return <span className="w-10 shrink-0 text-center text-[10px] font-medium uppercase text-[hsl(var(--growth-series))]">New</span>;
  }
  if (move.kind === 'same') {
    return (
      <span className="w-10 shrink-0 text-center text-xs text-muted-foreground" title="Same place">
        =
      </span>
    );
  }
  const up = move.kind === 'up';
  const Icon = up ? ArrowUpIcon : ArrowDownIcon;
  return (
    <span
      className={cn('inline-flex w-10 shrink-0 items-center justify-center gap-0.5 text-xs font-medium tabular-nums', up ? 'text-[hsl(var(--growth-good))]' : 'text-[hsl(var(--growth-bad))]')}
      title={up ? `Up ${move.places}` : `Down ${move.places}`}
    >
      <Icon className="h-3 w-3" aria-hidden />
      {move.places}
    </span>
  );
}

/** The newest point of a chart in the book and the one before it, for "now" and its move. */
function lastTwo(book: RankBook, key: string): { now: number | null | undefined; before: number | null | undefined; date: string | null; size: number } {
  const points = book[key] ?? [];
  const last = points[points.length - 1];
  const prior = points[points.length - 2];
  return { now: last?.rank, before: prior?.rank, date: last?.date ?? null, size: pointSize(last) };
}

/** How many apps a point's capture asked for: 100 for points kept before Google Play charts went to 200. */
function pointSize(point: Pick<RankPoint, 'size'> | undefined): number {
  return point?.size ?? 100;
}

/** A place, or why there is none: `size` is how many apps that day's capture asked for. */
function placeText(rank: number | null | undefined, size: number): string {
  return typeof rank === 'number' ? `#${rank}` : rank === null ? `Not in the top ${size}` : 'Not checked yet';
}

function YourAppPanel({
  ownId,
  ownName,
  ownStore,
  chartStore,
  rank,
  move,
  captured,
  asked,
  own,
  ownError,
  book,
  onOpen,
  onSwitchStore,
  onCompetitors,
}: {
  ownId: string | null;
  ownName: string;
  ownStore: GrowthStore | null;
  chartStore: GrowthStore;
  rank: number | null;
  move: ChartMove | undefined;
  captured: boolean;
  /** How many apps the capture shown asked for. */
  asked: number;
  own: OwnCharts | null;
  ownError: string | null;
  book: RankBook;
  onOpen: (ref: ChartRef) => void;
  onSwitchStore: (store: GrowthStore) => void;
  onCompetitors: () => void;
}) {
  if (!ownId || !ownStore) {
    return (
      <Panel>
        <SectionTitle title="Your app" />
        <p className="text-xs text-muted-foreground">Name your app on Competitors to see where it ranks in its charts.</p>
        <Button size="sm" variant="outline" className="mt-3 h-7 text-xs" onClick={onCompetitors}>
          Open Competitors
        </Button>
      </Panel>
    );
  }
  return (
    <Panel data-testid="growth-chart-your-app">
      <SectionTitle title={ownName} hint="Your app" />
      {ownStore !== chartStore ? (
        <div className="text-xs text-muted-foreground">
          <p data-testid="growth-chart-other-store">
            Your app is on {STORE_WORDS[ownStore].the}, so this {STORE_WORDS[chartStore].store} chart can&apos;t list it.
          </p>
          <Button size="sm" variant="outline" className="mt-2 h-7 text-xs" onClick={() => onSwitchStore(ownStore)}>
            Show {STORE_WORDS[ownStore].store} charts
          </Button>
        </div>
      ) : captured ? (
        <div className="flex items-end gap-2">
          <p className="text-3xl font-semibold leading-none tabular-nums" data-testid="growth-chart-your-rank">
            {rank !== null ? `#${rank}` : <span className="text-base font-medium">Not in the top {asked}</span>}
          </p>
          {rank !== null && <MoveChip move={move} />}
        </div>
      ) : null}

      <div className="mt-4">
        <p className="mb-1.5 text-xs font-medium">Your charts</p>
        {!own ? (
          <p className="text-xs text-muted-foreground">
            {!canReadCharts(ownStore)
              ? `${STORE_WORDS[ownStore].store} charts need the desktop app`
              : ownError
                ? `Growth couldn't work out your app's charts: ${ownError}`
                : "Working out your app's charts"}
          </p>
        ) : own.reason === 'not-sold' ? (
          <p className="text-xs text-muted-foreground">
            Your app isn&apos;t on {STORE_WORDS[ownStore].the} in {territoryName(own.country)}, so it has no charts there. Growth uses the first country on Competitors.
          </p>
        ) : own.reason === 'no-category' ? (
          <p className="text-xs text-muted-foreground">
            Growth doesn&apos;t know your app&apos;s Google Play category yet. Follow your category&apos;s chart to keep a record of your place in it.
          </p>
        ) : (
          <ul className="space-y-1">
            {own.charts.map((chart) => {
              const parsed = parseChartKey(chart);
              if (!parsed) return null;
              const { now, before, size } = lastTwo(book, chart);
              const change = typeof now === 'number' && typeof before === 'number' ? before - now : null;
              return (
                <li key={chart}>
                  <button type="button" className="flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-left text-xs hover:bg-muted" onClick={() => onOpen(parsed)}>
                    <span className="min-w-0 flex-1 truncate">
                      {chartTitle(parsed)} <span className="text-muted-foreground">in {territoryName(parsed.country)}</span>
                    </span>
                    <span className="shrink-0 font-medium tabular-nums">{placeText(now, size)}</span>
                    {change !== null && change !== 0 && (
                      <span className={cn('shrink-0 tabular-nums', change > 0 ? 'text-[hsl(var(--growth-good))]' : 'text-[hsl(var(--growth-bad))]')}>
                        {change > 0 ? `+${change}` : change}
                      </span>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </Panel>
  );
}

const timeOf = (date: string) => Date.parse(`${date}T00:00:00Z`);

/** Your app's place day by day in its own charts and the charts followed in its store. */
function RankHistory({ book, own, follows, store }: { book: RankBook; own: OwnCharts | null; follows: ChartFollow[]; store: GrowthStore | null }) {
  const keys = useMemo(() => {
    const wanted = [...(own?.charts ?? []), ...follows.map((entry) => entry.key).filter((key) => parseChartKey(key)?.store === store)];
    return Array.from(new Set(wanted))
      .filter((key) => (book[key] ?? []).some((point) => typeof point.rank === 'number'))
      .slice(0, MAX_LINES);
  }, [own, follows, book, store]);
  if (!store) return null;
  const series = keys.map((key, index) => {
    const parsed = parseChartKey(key)!;
    return { id: key, label: `${chartTitle(parsed)}, ${territoryName(parsed.country)}`, color: appColor(index) };
  });
  const dates = Array.from(new Set(keys.flatMap((key) => (book[key] ?? []).map((point) => point.date)))).sort();
  const data = dates.map((date) => {
    const point: Record<string, string | number | null | undefined> = { date, t: timeOf(date) };
    for (const key of keys) {
      const found = (book[key] ?? []).find((entry) => entry.date === date);
      point[key] = found ? found.rank : undefined;
      point[`size:${key}`] = found ? pointSize(found) : undefined;
    }
    return point;
  });
  const most = CHART_SIZES[store];
  return (
    <Panel>
      <SectionTitle title="Your place over time" hint="Higher on the chart is a better place" />
      {keys.length === 0 ? (
        <p className="text-xs text-muted-foreground">Each day Growth checks your charts adds a point here, once your app is in one of them.</p>
      ) : (
        <div className="space-y-2">
          <div className="h-[180px]" role="img" aria-label="Your app's place in its charts, day by day">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
                <CartesianGrid vertical={false} stroke="hsl(var(--border))" strokeOpacity={0.6} />
                <XAxis
                  dataKey="t"
                  type="number"
                  scale="time"
                  domain={[timeOf(dates[0]) - 43_200_000, timeOf(dates[dates.length - 1]) + 43_200_000]}
                  tickFormatter={(value: number) => formatDay(dayOf(new Date(value)), { withYear: false })}
                  tick={AXIS}
                  tickLine={false}
                  axisLine={{ stroke: 'hsl(var(--border))' }}
                  minTickGap={28}
                />
                <YAxis
                  reversed
                  domain={[1, most]}
                  ticks={[1, most / 4, most / 2, (most * 3) / 4, most]}
                  allowDecimals={false}
                  tick={AXIS}
                  tickLine={false}
                  axisLine={false}
                  width={30}
                  padding={{ top: 6, bottom: 6 }}
                />
                <Tooltip cursor={{ stroke: 'hsl(var(--border))' }} filterNull={false} content={<PlaceTooltip series={series} />} />
                {series.map((line) => (
                  <Line
                    key={line.id}
                    type="monotone"
                    dataKey={line.id}
                    name={line.label}
                    stroke={line.color}
                    strokeWidth={2}
                    dot={data.length === 1 ? { r: 3, fill: line.color } : false}
                    activeDot={{ r: 4, strokeWidth: 2, stroke: 'hsl(var(--card))' }}
                    isAnimationActive={false}
                  />
                ))}
              </LineChart>
            </ResponsiveContainer>
          </div>
          <ul className="space-y-0.5 text-[11px] text-muted-foreground">
            {series.map((line) => (
              <li key={line.id} className="flex items-center gap-1.5">
                <span aria-hidden className="inline-block h-0.5 w-3 rounded" style={{ background: line.color }} />
                <span className="min-w-0 truncate">{line.label}</span>
              </li>
            ))}
          </ul>
          <p className="text-[11px] text-muted-foreground">A gap is a day your app wasn&apos;t in the chart.</p>
        </div>
      )}
    </Panel>
  );
}

function PlaceTooltip({
  active,
  payload,
  series,
}: {
  active?: boolean;
  payload?: Array<{ payload: Record<string, string | number | null | undefined> }>;
  series: Array<{ id: string; label: string; color: string }>;
}) {
  if (!active || !payload?.length) return null;
  const point = payload[0].payload;
  return (
    <div className="rounded-md border bg-popover px-3 py-2 text-xs shadow-md">
      <p className="font-medium">{formatDay(String(point.date), { withYear: true })}</p>
      {series.map((line) => {
        const value = point[line.id];
        return (
          <p key={line.id} className="mt-1 flex items-center gap-2">
            <span aria-hidden className="inline-block h-0.5 w-3 rounded" style={{ background: line.color }} />
            <span className="max-w-[180px] flex-1 truncate">{line.label}</span>
            <span className="font-medium tabular-nums">{placeText(typeof value === 'string' ? undefined : value, Number(point[`size:${line.id}`] ?? 100))}</span>
          </p>
        );
      })}
    </div>
  );
}

function FollowsPanel({
  follows,
  book,
  current,
  pass,
  onOpen,
  onStop,
}: {
  follows: ChartFollow[];
  book: RankBook;
  current: string;
  pass: ChartPassState;
  onOpen: (ref: ChartRef) => void;
  onStop: (key: string) => void;
}) {
  return (
    <Panel>
      <SectionTitle title="Charts you follow" hint={follows.length > 0 ? 'Growth checks each one once a day' : undefined} />
      {follows.length === 0 ? (
        <p className="text-xs text-muted-foreground">Follow a chart to have Growth check it every day and keep a record of your app&apos;s place in it.</p>
      ) : (
        <ul className="space-y-1" data-testid="growth-chart-follows">
          {follows.map((entry) => {
            const parsed = parseChartKey(entry.key);
            if (!parsed) return null;
            const { now } = lastTwo(book, entry.key);
            return (
              <li key={entry.key} className={cn('flex items-center gap-1 rounded-md', entry.key === current && 'bg-muted')}>
                <button type="button" className="flex min-w-0 flex-1 items-center gap-2 px-1.5 py-1 text-left text-xs" onClick={() => onOpen(parsed)}>
                  <span className="min-w-0 flex-1 truncate">
                    {chartTitle(parsed)} <span className="text-muted-foreground">in {territoryName(parsed.country)}, {STORE_WORDS[parsed.store].store}</span>
                  </span>
                  {now !== undefined && <span className="shrink-0 font-medium tabular-nums">{typeof now === 'number' ? `#${now}` : 'Out'}</span>}
                </button>
                <button
                  type="button"
                  className="shrink-0 rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                  onClick={() => onStop(entry.key)}
                  aria-label={`Stop following ${chartTitle(parsed)} in ${territoryName(parsed.country)}`}
                  title="Stop following this chart"
                >
                  <XIcon className="h-3.5 w-3.5" />
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {pass.trouble && (
        <p className="mt-2 text-[11px] text-destructive">
          The daily check stopped {formatAgo(pass.trouble.at)}: {pass.trouble.message}. Growth tries again an hour later
        </p>
      )}
      {pass.checkedAt && !pass.trouble && <p className="mt-2 text-[11px] text-muted-foreground">Last daily check {formatAgo(pass.checkedAt)}</p>}
    </Panel>
  );
}
