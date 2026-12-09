"use client";

// The Ratings screen's goal card: pick the average the store should show and
// the days to get there, and it says how many five-star ratings that takes
// and how fast they need to come (ratingsGoal.ts). It reads the average and
// count the screen shows for the country picked. With every country picked,
// it works on the average across them, which no store page shows: each
// country's page shows its own, and the words say so. On Google Play it says
// why there is no such count: no count goes with any average Google Play
// gives (ratingsGoal.ts).

import React, { useEffect, useState } from 'react';
import { TargetIcon } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { formatExact, formatRating } from '@/lib/growth/format';
import { DEFAULT_DAYS, MAX_DAYS, MAX_TARGET, MIN_DAYS, MIN_TARGET, defaultTarget, noRatingsYet, paceText, ratingsGoal, shownAverage } from '@/lib/growth/ratingsGoal';
import { useRatingHistory } from '@/lib/growth/useRatingHistory';
import { Panel, useGrowthView } from './GrowthShared';

/** `country` is the country picked, by name, or null for every country together. */
export function RatingsGoalCard({ average, count, country, play }: { average: number | null; count: number | null; country: string | null; play: boolean }) {
  if (play) {
    return (
      <Panel data-testid="growth-ratings-goal">
        <p className="mb-2 flex items-center gap-1.5 text-xs text-muted-foreground">
          <TargetIcon className="h-3.5 w-3.5" aria-hidden />
          Ratings goal
        </p>
        <p className="text-xs text-muted-foreground" data-testid="growth-ratings-goal-play">
          Google Play doesn&apos;t say how many ratings make up the average it shows: recent ratings count for more, and every
          country&apos;s page gives the whole app&apos;s count. So Growth can&apos;t work out how many five-star ratings a higher average takes.
        </p>
      </Panel>
    );
  }
  return <StoreGoal average={average} count={count} country={country} />;
}

function StoreGoal({ average, count, country }: { average: number | null; count: number | null; country: string | null }) {
  // An App Store app with no ratings has no ratings row, so with every country
  // picked the screen has no count; the ratings history says it is 0.
  const view = useGrowthView();
  const asked = count === null && country === null && view.app.id ? [view.app.id] : [];
  const history = useRatingHistory(asked);
  const known = count ?? (asked.length > 0 && noRatingsYet(history.byApp.get(view.app.id) ?? []) ? 0 : null);
  // With no ratings there is no average to start from.
  const from = known === 0 ? null : average;

  const [target, setTarget] = useState(() => defaultTarget(from));
  const [days, setDays] = useState(DEFAULT_DAYS);
  const [targetText, setTargetText] = useState(() => defaultTarget(from).toFixed(1));
  const [daysText, setDaysText] = useState(String(DEFAULT_DAYS));

  // A new country (or the first average to load) starts from its own next tenth.
  useEffect(() => {
    const next = defaultTarget(from);
    setTarget(next);
    setTargetText(next.toFixed(1));
  }, [from, country]);

  const goal = ratingsGoal({ average, count: known, target, days });
  const shown = average !== null ? shownAverage(average) : null;
  const subject = country ? `Your page in ${country} shows` : 'Your ratings in every country average';

  const takeTarget = (text: string) => {
    setTargetText(text);
    const value = Number(text);
    if (Number.isFinite(value) && value >= MIN_TARGET && value <= MAX_TARGET) setTarget(Math.round(value * 10) / 10);
  };
  const takeDays = (text: string) => {
    setDaysText(text);
    const value = Number(text);
    if (Number.isInteger(value) && value >= MIN_DAYS && value <= MAX_DAYS) setDays(value);
  };

  return (
    <Panel data-testid="growth-ratings-goal">
      <p className="mb-2 flex items-center gap-1.5 text-xs text-muted-foreground">
        <TargetIcon className="h-3.5 w-3.5" aria-hidden />
        Ratings goal
      </p>
      <div className="flex flex-wrap items-end gap-3">
        <div className="space-y-1">
          <Label htmlFor="growth-goal-target" className="text-xs font-normal">
            Show this average
          </Label>
          <Input
            id="growth-goal-target"
            type="number"
            inputMode="decimal"
            min={MIN_TARGET}
            max={MAX_TARGET}
            step={0.1}
            value={targetText}
            onChange={(event) => takeTarget(event.target.value)}
            className="h-8 w-20 text-xs"
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="growth-goal-days" className="text-xs font-normal">
            Within days
          </Label>
          <Input
            id="growth-goal-days"
            type="number"
            inputMode="numeric"
            min={MIN_DAYS}
            max={MAX_DAYS}
            step={1}
            value={daysText}
            onChange={(event) => takeDays(event.target.value)}
            className="h-8 w-20 text-xs"
          />
        </div>
      </div>

      {goal === null ? (
        <p className="mt-3 text-xs text-muted-foreground">Refresh to load your ratings first.</p>
      ) : goal.reached ? (
        <p className="mt-3 text-sm font-medium" data-testid="growth-ratings-goal-result">
          {subject} {formatRating(shown)} already, which is {goal.target.toFixed(1)} or more.
        </p>
      ) : (
        <div className="mt-3">
          <p className="text-2xl font-semibold leading-none" data-testid="growth-ratings-goal-result">
            {formatExact(goal.fiveStars)} five-star rating{goal.fiveStars === 1 ? '' : 's'}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {paceText(goal)} for {days === 1 ? '1 day' : `${days} days`}
          </p>
          <p className="mt-2 text-[11px] text-muted-foreground">
            {known === 0 || average === null
              ? `${country ? `Your page in ${country} has` : 'Your app has'} no ratings yet, so the first five-star rating makes 5.0.`
              : `${subject} ${formatRating(shown)} from ${formatExact(known)} rating${known === 1 ? '' : 's'}. To show ${goal.target.toFixed(1)}, the average has to reach ${goal.needed.toFixed(2)}. This counts every new rating as five stars, so it's the fewest it can take.`}
            {!country ? " Each country's page shows its own average." : ''}
          </p>
        </div>
      )}
    </Panel>
  );
}
