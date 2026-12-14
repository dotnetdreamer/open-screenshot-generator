"use client";

// Featuring readiness on the Store page of an App Store app: a checklist of
// what Apple's editors can see before they choose apps to feature
// (featuring.ts). It reads App Store Connect when the card shows and its
// facts are older than six hours, keeps them in the growth database, and a
// card that mounts while a read runs waits for that read.

import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangleIcon, CheckCircle2Icon, CircleHelpIcon, ExternalLinkIcon, Loader2Icon, OctagonAlertIcon, RefreshCwIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { openExternal } from '@/lib/desktop';
import { today } from '@/lib/growth/dates';
import {
  FEATURING_FRESH_MS,
  READINESS_LABELS,
  isRefreshingFeaturing,
  readFeaturingFacts,
  readinessCounts,
  readinessRows,
  refreshFeaturingFacts,
  type FeaturingFacts,
  type ReadinessState,
} from '@/lib/growth/featuring';
import { formatAgo } from '@/lib/growth/format';
import { ratingSummary } from '@/lib/growth/ratings';
import { cn } from '@/lib/utils';
import { Gated, Panel, SectionTitle, useGrowthView } from './GrowthShared';

const STATE_ICON: Record<ReadinessState, React.ComponentType<{ className?: string }>> = {
  pass: CheckCircle2Icon,
  work: AlertTriangleIcon,
  fail: OctagonAlertIcon,
  unknown: CircleHelpIcon,
};

const STATE_TONE: Record<ReadinessState, string> = {
  pass: 'text-[hsl(var(--growth-good))]',
  work: 'text-amber-600 dark:text-amber-400',
  fail: 'text-[hsl(var(--growth-bad))]',
  unknown: 'text-muted-foreground',
};

export function FeaturingReadiness() {
  const view = useGrowthView();
  const appId = view.app.id;
  const credentials = view.credentials;
  const blocked = view.blocked.app;
  const [facts, setFacts] = useState<FeaturingFacts | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const primaryLocale = view.data.listing?.primaryLocale;

  const refresh = useCallback((force: boolean) => {
    if (!credentials || blocked) return;
    setBusy(true);
    setError(null);
    void readFeaturingFacts(appId)
      .then((stored) => {
        if (stored) setFacts(stored);
        if (!force && stored && Date.now() - stored.at < FEATURING_FRESH_MS) return stored;
        return refreshFeaturingFacts(credentials, { id: appId, primaryLocale });
      })
      .then((next) => setFacts(next ?? null))
      .catch((failure) => {
        console.error('Featuring readiness could not be read', failure);
        setError(failure instanceof Error && failure.message ? failure.message : "App Store Connect didn't answer");
      })
      .finally(() => setBusy(false));
  }, [appId, credentials, blocked, primaryLocale]);

  useEffect(() => {
    setFacts(null);
    if (!appId) return;
    let live = true;
    void readFeaturingFacts(appId).then((stored) => {
      if (live && stored) setFacts(stored);
    });
    refresh(false);
    return () => {
      live = false;
    };
  }, [appId, refresh]);

  const releaseDay = view.data.live?.releaseDate?.slice(0, 10) ?? latestRelease(view.data.events);
  const rating = ratingSummary(view.data.ratings);
  const rows = readinessRows({
    facts,
    blocked,
    rating: { average: rating.average, count: rating.count },
    lastRelease: releaseDay ?? null,
    listing: view.data.listing,
    today: today(),
  });
  const counts = readinessCounts(rows);
  const working = busy || isRefreshingFeaturing(appId);

  return (
    <Panel data-testid="growth-featuring">
      <SectionTitle
        title="App Store feature checklist"
        hint="Review your store page before you ask Apple to feature your app"
        actions={
          <Gated reason={blocked}>
            <Button variant="outline" size="sm" className="h-7 text-xs" disabled={working} onClick={() => refresh(true)}>
              {working ? <Loader2Icon className="mr-1 h-3.5 w-3.5 animate-spin" /> : <RefreshCwIcon className="mr-1 h-3.5 w-3.5" />}
              Check again
            </Button>
          </Gated>
        }
      />
      <p className="mb-2 text-xs text-muted-foreground" data-testid="growth-featuring-counts">
        {[
          counts.pass > 0 ? `${counts.pass} passed` : null,
          counts.work > 0 ? `${counts.work} ${counts.work === 1 ? 'needs' : 'need'} work` : null,
          counts.fail > 0 ? `${counts.fail} failed` : null,
          counts.unknown > 0 ? `${counts.unknown} not measured` : null,
        ]
          .filter(Boolean)
          .join(', ')}
        {facts ? ` (checked ${formatAgo(facts.at)})` : ''}
      </p>
      {error && <p className="mb-2 text-xs text-destructive">{error}</p>}
      <ul className="space-y-2.5">
        {rows.map((row) => {
          const Icon = STATE_ICON[row.state];
          return (
            <li key={row.id} className="flex gap-2 text-xs" data-readiness={row.id} data-readiness-state={row.state}>
              <Icon className={cn('mt-0.5 h-3.5 w-3.5 shrink-0', STATE_TONE[row.state])} />
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-baseline gap-x-2">
                  <span className="font-medium">{row.title}</span>
                  <span className={cn('text-[11px]', STATE_TONE[row.state])}>{READINESS_LABELS[row.state]}</span>
                </p>
                <p className="break-words text-muted-foreground">{row.evidence}</p>
                {row.link && (
                  <button
                    type="button"
                    className="mt-0.5 inline-flex items-center gap-1 font-medium text-[hsl(var(--growth-series))] hover:underline"
                    onClick={() => void openExternal(row.link!.url)}
                  >
                    {row.link.label}
                    <ExternalLinkIcon className="h-3 w-3" />
                  </button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}

function latestRelease(events: Array<{ kind: string; date: string }>): string | null {
  const releases = events.filter((event) => event.kind === 'release').map((event) => event.date).sort();
  return releases[releases.length - 1] ?? null;
}
