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
          Google Play gives recent ratings more weight and only shows a worldwide count
          <span className="mt-1 block">Growth can&apos;t tell how many ratings of 5 stars you need to reach a goal</span>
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
  const subject = country ? `Your average in ${country} is` : 'Your worldwide average is';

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
            Target rating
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
            Days to reach it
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
        <p className="mt-3 text-xs text-muted-foreground">Refresh to load the ratings needed for this estimate</p>
      ) : goal.reached ? (
        <p className="mt-3 text-sm font-medium" data-testid="growth-ratings-goal-result">
          {subject} {formatRating(shown)}, so you&apos;ve reached your goal of {goal.target.toFixed(1)}
        </p>
      ) : (
        <div className="mt-3">
          <p className="text-2xl font-semibold leading-none" data-testid="growth-ratings-goal-result">
            {formatExact(goal.fiveStars)} new rating{goal.fiveStars === 1 ? '' : 's'} of 5 stars
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {paceText(goal)} for {days === 1 ? '1 day' : `${days} days`}
          </p>
          <div className="mt-2 space-y-1 text-[11px] text-muted-foreground">
            {known === 0 || average === null ? (
              <p>{country ? `Your page in ${country} has` : 'Your app has'} no ratings yet, so one rating of 5 stars would give you a 5.0</p>
            ) : (
              <>
                <p>{subject} {formatRating(shown)} from {formatExact(known)} rating{known === 1 ? '' : 's'}</p>
                <p>An average of {goal.needed.toFixed(2)} rounds up to {goal.target.toFixed(1)}</p>
                <p>You&apos;ll need more ratings if anyone gives fewer than 5 stars</p>
              </>
            )}
            {!country && <p>Each country has its own App Store average</p>}
          </div>
        </div>
      )}
    </Panel>
  );
}
