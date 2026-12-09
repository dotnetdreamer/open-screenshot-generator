"use client";

// Look up: any keyword in any country, before tracking it
// (src/lib/growth/keywordInspect.ts). One search and, in the desktop app, the
// store's suggestions give the first 50 apps, the longer searches people
// make, the popularity, difficulty and opportunity, what kind of search it is,
// where the user's app ranks, and what moved since the last look-up of the
// same keyword. Each look-up is kept, so the recent ones open again at once.

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowDownIcon, ArrowUpIcon, Loader2Icon, PlusIcon, SearchIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { dayOf, formatDay } from '@/lib/growth/dates';
import { formatAgo, formatCount, formatRating } from '@/lib/growth/format';
import { normalizeTerm } from '@/lib/growth/keywords';
import { LOOKUP_DEPTH, longerSearches, lookUpKeyword, lookupApps, lookupChange, lookupKind, lookupRank, readLookups, recentLookups, type KeywordLookup } from '@/lib/growth/keywordInspect';
import { difficultyValue, difficultyWords, opportunityFrom, popularityWords } from '@/lib/growth/keywordScores';
import { STORE_WORDS, type GrowthStore } from '@/lib/growth/stores';
import { suggestBlocked } from '@/lib/growth/storeSuggest';
import { TERRITORY_CODES, territoryName } from '@/lib/growth/territories';
import { cn } from '@/lib/utils';
import { InfoTip } from '../capture/InfoTip';
import { AppIcon } from './GrowthCompetitors';
import { RankPill } from './GrowthKeywordRanks';
import { KindChip, ScoreBars } from './GrowthKeywordScores';
import { Gated, Panel, SectionTitle } from './GrowthShared';

export function KeywordLookup({
  store,
  appId,
  appName,
  country: startCountry,
  tracked,
  followed,
  blocked,
  searchBlocked,
  adsConnected,
  onTrack,
}: {
  store: GrowthStore;
  appId: string | null;
  appName: string | null;
  country: string;
  tracked: Set<string>;
  /** The apps followed on Competitors, by id, with their names. */
  followed: Map<string, string>;
  /** Why a keyword can't be tracked now (the list is full). */
  blocked: string | null;
  /** Why this build can't search the store at all. */
  searchBlocked: string | null;
  adsConnected: boolean;
  onTrack: (term: string) => void;
}) {
  const words = STORE_WORDS[store];
  const [term, setTerm] = useState('');
  const [country, setCountry] = useState(startCountry);
  const [run, setRun] = useState<KeywordLookup | null>(null);
  const [previous, setPrevious] = useState<KeywordLookup | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [recent, setRecent] = useState<KeywordLookup[]>([]);
  const stop = useRef<AbortController | null>(null);
  // The answer only this screen shows stops with it; what came back is kept.
  useEffect(() => () => stop.current?.abort(), []);

  useEffect(() => {
    let cancelled = false;
    void recentLookups(store).then((found) => {
      if (!cancelled) setRecent(found);
    });
    return () => {
      cancelled = true;
    };
  }, [store, run]);

  const lookUp = useCallback(
    async (raw: string, where: string) => {
      const wanted = normalizeTerm(raw);
      if (!wanted || searchBlocked) return;
      stop.current?.abort();
      const controller = new AbortController();
      stop.current = controller;
      setBusy(`${where}|${wanted}`);
      setProblem(null);
      setTerm(wanted);
      setCountry(where);
      try {
        const result = await lookUpKeyword(store, wanted, where, { appId, appName, adsConnected, signal: controller.signal });
        if (controller.signal.aborted) return;
        setRun(result.run);
        setPrevious(result.previous);
      } catch (error) {
        if ((error as Error)?.name === 'AbortError' || controller.signal.aborted) return;
        console.error('Looking up a keyword failed', error);
        setProblem(`${words.The} didn't answer. Check your connection and try again`);
      } finally {
        if (stop.current === controller) {
          stop.current = null;
          setBusy(null);
        }
      }
    },
    [store, appId, appName, adsConnected, searchBlocked, words.The]
  );

  /** Show a kept look-up again without asking the store. A look-up still out is stopped, so it can't land over this one. */
  const reopen = async (entry: KeywordLookup) => {
    stop.current?.abort();
    stop.current = null;
    setBusy(null);
    const runs = await readLookups(store, entry.term, entry.country);
    setTerm(entry.term);
    setCountry(entry.country);
    setRun(runs[0] ?? entry);
    setPrevious(runs[1] ?? null);
    setProblem(null);
  };

  const suggestNote = suggestBlocked(store, country);

  return (
    <div className="space-y-4" data-testid="growth-keyword-lookup">
      <Panel className="space-y-3">
        <SectionTitle
          title="Look up a keyword"
          hint="See who ranks for any word in any country, how much people search it and how hard the first 10 are to join, before you track it"
        />
        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void lookUp(term, country);
          }}
        >
          <div className="relative min-w-[200px] flex-1">
            <SearchIcon className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input value={term} onChange={(event) => setTerm(event.target.value)} placeholder="A word or phrase people might search" aria-label="Keyword to look up" className="h-9 pl-8 text-sm" />
          </div>
          <Select value={country} onValueChange={setCountry}>
            <SelectTrigger className="h-9 w-[180px] text-xs" aria-label="Country to look in">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {TERRITORY_CODES.map((code) => ({ code, name: territoryName(code) }))
                .sort((a, b) => a.name.localeCompare(b.name))
                .map((option) => (
                  <SelectItem key={option.code} value={option.code} className="text-xs">
                    {option.name}
                  </SelectItem>
                ))}
            </SelectContent>
          </Select>
          <Gated reason={searchBlocked}>
            <Button type="submit" size="sm" className="h-9" disabled={busy !== null || !normalizeTerm(term)}>
              {busy ? <Loader2Icon className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <SearchIcon className="mr-1.5 h-3.5 w-3.5" />}
              Look up
            </Button>
          </Gated>
        </form>
        {busy && (
          <p className="text-xs text-muted-foreground" role="status">
            Searching {words.the} in {territoryName(country)}
            {suggestNote ? '' : ' and reading its suggestions'}
          </p>
        )}
        {problem && <p className="text-xs text-destructive">{problem}</p>}
        {recent.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
            <span>Looked up lately:</span>
            {recent.map((entry) => (
              <button
                key={`${entry.country}|${entry.term}`}
                type="button"
                onClick={() => void reopen(entry)}
                className="rounded-full border px-2 py-0.5 text-[11px] text-foreground hover:bg-muted"
                title={`"${entry.term}" in ${territoryName(entry.country)}, ${formatAgo(entry.at)}`}
              >
                {/* A real space, so a screen reader says "ludo US" rather than "ludoUS". */}
                {entry.term}{' '}
                <span className="text-muted-foreground">{entry.country}</span>
              </button>
            ))}
          </div>
        )}
      </Panel>

      {run && (
        <LookupResult
          run={run}
          previous={previous}
          store={store}
          appId={appId}
          appName={appName}
          tracked={tracked}
          followed={followed}
          blocked={blocked}
          suggestNote={suggestBlocked(store, run.country)}
          onTrack={onTrack}
          onLookUp={(next) => void lookUp(next, run.country)}
        />
      )}
    </div>
  );
}

function LookupResult({
  run,
  previous,
  store,
  appId,
  appName,
  tracked,
  followed,
  blocked,
  suggestNote,
  onTrack,
  onLookUp,
}: {
  run: KeywordLookup;
  previous: KeywordLookup | null;
  store: GrowthStore;
  appId: string | null;
  appName: string | null;
  tracked: Set<string>;
  followed: Map<string, string>;
  blocked: string | null;
  suggestNote: string | null;
  onTrack: (term: string) => void;
  onLookUp: (term: string) => void;
}) {
  const apps = lookupApps(run);
  // Worked out for the app picked now, which may not be the one picked when the look-ups ran.
  const change = previous ? lookupChange(run, previous, appId) : null;
  const ownRank = lookupRank(run, appId);
  const kind = lookupKind(run, { id: appId, name: appName });
  // The user's own app has its line of its own, so the apps that came and went are the others.
  const joined = change ? change.joined.filter((app) => app.id !== appId) : [];
  const left = change ? change.left.filter((app) => app.id !== appId) : [];
  const longer = longerSearches(run.term, run.suggestions);
  const isTracked = tracked.has(run.term);
  // The tracked keywords' rule: no number for a search with no apps, or of no known size (ninth audit).
  const difficulty = difficultyValue(run.difficulty);
  const opportunity = opportunityFrom(run.popularity, run.difficulty);
  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
      <Panel className="space-y-3 p-0" data-testid="growth-lookup-results">
        <div className="flex flex-wrap items-start justify-between gap-2 px-4 pt-4">
          <div className="min-w-0">
            <p className="break-words text-sm font-semibold">
              &quot;{run.term}&quot; <KindChip kind={kind} className="ml-1 align-middle" />
            </p>
            <p className="text-xs text-muted-foreground">
              {territoryName(run.country)}, looked up {formatAgo(run.at)}. The first {Math.min(LOOKUP_DEPTH, apps.length)} of the {run.search.ids.length} apps{' '}
              {STORE_WORDS[store].the} lists
            </p>
          </div>
          {isTracked ? (
            <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">Tracked</span>
          ) : (
            <Gated reason={blocked}>
              <Button size="sm" variant="outline" className="h-8 text-xs" onClick={() => onTrack(run.term)} aria-label={`Track ${run.term}`}>
                <PlusIcon className="mr-1 h-3.5 w-3.5" />
                Track
              </Button>
            </Gated>
          )}
        </div>
        <ol className="divide-y border-t" aria-label={`Search results for ${run.term}`}>
          {apps.map((app, index) => {
            const mine = !!appId && app.id === appId;
            const followedName = followed.get(app.id);
            const full = index < run.search.top.length ? run.search.top[index] : null;
            return (
              <li key={app.id} className={cn('flex items-center gap-2 px-4 py-1.5', mine && 'bg-[hsl(var(--growth-series))]/10')}>
                <span className="w-6 shrink-0 text-right text-xs font-medium tabular-nums text-muted-foreground">{index + 1}</span>
                {full ? <AppIcon url={full.iconUrl} className="h-7 w-7 rounded-lg" /> : <span aria-hidden className="h-7 w-7 shrink-0" />}
                <div className="min-w-0 flex-1">
                  <p className="break-words text-xs font-medium">{app.name}</p>
                  <p className="truncate text-[11px] text-muted-foreground">
                    {app.developer ? `${app.developer}, ` : ''}
                    {store === 'playstore'
                      ? full?.installsLabel
                        ? `${full.installsLabel} installs`
                        : typeof app.installs === 'number'
                          ? `${formatCount(app.installs)}+ installs`
                          : 'Installs not shown'
                      : app.ratingCount
                        ? `${formatRating(app.rating)} stars, ${formatCount(app.ratingCount)} ${app.ratingCount === 1 ? 'rating' : 'ratings'}`
                        : 'No ratings yet'}
                  </p>
                </div>
                {mine ? (
                  <span className="shrink-0 rounded-full bg-[hsl(var(--growth-series))]/15 px-2 py-0.5 text-[10px] font-medium text-[hsl(var(--growth-series))]">You</span>
                ) : followedName ? (
                  <span className="shrink-0 text-[10px] text-muted-foreground">Following</span>
                ) : null}
              </li>
            );
          })}
        </ol>
        {apps.length === 0 && <p className="px-4 pb-4 text-xs text-muted-foreground">{STORE_WORDS[store].The} lists no app for this search</p>}
      </Panel>

      <div className="space-y-4">
        <Panel className="space-y-3">
          <SectionTitle title="Scores" />
          <dl className="grid grid-cols-2 gap-3">
            <div>
              <dt className="text-[11px] text-muted-foreground">Popularity</dt>
              <dd className="mt-1">{run.popularity ? <ScoreBars score={run.popularity} store={store} large /> : <span className="text-xs text-muted-foreground">Not known</span>}</dd>
              {run.popularity && <dd className="mt-0.5 text-[11px] text-muted-foreground">{popularityWords(run.popularity.value)}</dd>}
            </div>
            <div>
              <dt className="text-[11px] text-muted-foreground">Difficulty</dt>
              {/* A number in large type; "None" and "Not known" small and grey, as Popularity's "Not known" and the Keywords tiles. */}
              {difficulty !== null ? (
                <dd className="mt-1 text-lg font-semibold leading-none tabular-nums">{difficulty}</dd>
              ) : (
                <dd className="mt-1">
                  <span className="text-xs text-muted-foreground">{run.difficulty.listed === 0 ? 'None' : 'Not known'}</span>
                </dd>
              )}
              <dd className="mt-0.5 text-[11px] text-muted-foreground">
                {run.difficulty.listed === 0 ? 'No app ranks for it' : difficulty === null ? "The store didn't show how big the first 10 are" : difficultyWords(difficulty)}
              </dd>
            </div>
            <div>
              <dt className="text-[11px] text-muted-foreground">Opportunity</dt>
              {opportunity !== null ? (
                <dd className="mt-1 text-lg font-semibold leading-none tabular-nums">{opportunity}</dd>
              ) : (
                <dd className="mt-1">
                  <span className="text-xs text-muted-foreground">Not known</span>
                </dd>
              )}
            </div>
            {ownRank !== undefined && (
              <div>
                <dt className="text-[11px] text-muted-foreground">Your app</dt>
                <dd className="mt-1">
                  <RankPill day={{ rank: ownRank, total: run.search.ids.length }} />
                </dd>
              </div>
            )}
          </dl>
          {run.popularity?.source === 'estimate' && (
            <p className="flex items-start gap-1 text-[11px] text-muted-foreground">
              Popularity is Growth&apos;s estimate
              <InfoTip label="How the estimate is made">
                <p>
                  From how early {STORE_WORDS[store].the} suggests the keyword while people type it, how many longer searches start with it, and how big the apps that rank
                  for it are.
                </p>
                {run.reach && (
                  <p>
                    {run.reach.typed === null
                      ? `${STORE_WORDS[store].The} didn't suggest "${run.term}" itself.`
                      : `${STORE_WORDS[store].The} suggested it after ${run.reach.typed} ${run.reach.typed === 1 ? 'letter' : 'letters'}.`}{' '}
                    {run.reach.continuations.length} longer {run.reach.continuations.length === 1 ? 'search starts' : 'searches start'} with it.
                  </p>
                )}
              </InfoTip>
            </p>
          )}
        </Panel>

        {change && (
          <Panel className="space-y-2" data-testid="growth-lookup-change">
            <SectionTitle title="Since your last look-up" hint={`On ${formatDay(dayOf(new Date(change.since)), { withYear: false })}`} />
            <ul className="space-y-1 text-xs">
              {change.rank && (
                <li>
                  Your app: <RankText value={change.rank.before} /> then, <RankText value={change.rank.after} /> now
                </li>
              )}
              {change.popularity && change.popularity.before !== change.popularity.after && (
                <li className="flex items-center gap-1">
                  Popularity {change.popularity.before} to {change.popularity.after}
                  {change.popularity.after > change.popularity.before ? <ArrowUpIcon className="h-3 w-3" aria-hidden /> : <ArrowDownIcon className="h-3 w-3" aria-hidden />}
                </li>
              )}
              {change.difficulty && change.difficulty.before !== change.difficulty.after && (
                <li>
                  Difficulty {change.difficulty.before} to {change.difficulty.after}
                </li>
              )}
              {joined.length > 0 && <li>New in the first 10: {joined.map((app) => app.name).join(', ')}</li>}
              {left.length > 0 && <li>Out of the first 10: {left.map((app) => app.name).join(', ')}</li>}
              {!change.rank && joined.length === 0 && left.length === 0 && change.difficulty?.before === change.difficulty?.after && (
                <li className="text-muted-foreground">Nothing moved in the first 10</li>
              )}
            </ul>
          </Panel>
        )}

        <Panel className="space-y-2" data-testid="growth-lookup-suggestions">
          <SectionTitle title="Longer searches" hint={`What ${STORE_WORDS[store].the} suggests when people type "${run.term}" and a space`} />
          {suggestNote ? (
            <p className="text-xs text-muted-foreground">{suggestNote}</p>
          ) : run.suggestionsFailed ? (
            <p className="text-xs text-muted-foreground">{STORE_WORDS[store].The}&apos;s suggestions couldn&apos;t be read this time. Look the keyword up again to try once more</p>
          ) : longer.length === 0 ? (
            <p className="text-xs text-muted-foreground">{STORE_WORDS[store].The} suggests no longer search for it</p>
          ) : (
            <ul className="flex flex-wrap gap-1.5">
              {longer.map((suggestion) => (
                <li key={suggestion}>
                  <button
                    type="button"
                    onClick={() => onLookUp(suggestion)}
                    className="rounded-full border px-2.5 py-1 text-xs hover:bg-muted"
                    title={`Look up "${suggestion}"`}
                  >
                    {suggestion}
                    {tracked.has(suggestion) && <span className="ml-1 text-[10px] text-muted-foreground">tracked</span>}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
    </div>
  );
}

function RankText({ value }: { value: number | null }) {
  return <span className="font-semibold tabular-nums">{value === null ? 'not found' : `#${value}`}</span>;
}
