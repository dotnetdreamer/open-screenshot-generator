"use client";

// Auto-schedule: the days and times this workspace posts each week, set once.
// A post set to "Next free time" takes the earliest of these times that is at
// least a minute away, at most two months ahead, and not held by another post
// in that minute. Posts with a time of their own hold theirs too. Up to 70
// times a week. The best times from Analytics can be added from here.

import React, { useMemo, useState } from 'react';
import { CalendarClockIcon, PlusIcon, SparklesIcon, XIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useToast } from '@/hooks/use-toast';
import { cn } from '@/lib/utils';
import { bestTimes, WEEKDAY_NAMES } from '@/lib/social/insights';
import { LIMITS } from '@/lib/social/networks';
import { freeTimes, setSlots } from '@/lib/social/store';
import { socialDb } from '@/lib/social/db';
import type { PostStat, WeeklySlot } from '@/lib/social/types';
import { SectionHeader, formatLongDay, formatTime, minuteLabel, relativeTime, useSocialView } from './SocialShared';

const PRESETS: Array<{ label: string; slots: WeeklySlot[] }> = [
  { label: 'Monday, Wednesday and Friday at 18:00', slots: [1, 3, 5].map((day) => ({ day, minute: 18 * 60 })) },
  { label: 'Every weekday at 9:00', slots: [1, 2, 3, 4, 5].map((day) => ({ day, minute: 9 * 60 })) },
  { label: 'Every day at 12:00 and 18:00', slots: [0, 1, 2, 3, 4, 5, 6].flatMap((day) => [{ day, minute: 12 * 60 }, { day, minute: 18 * 60 }]) },
];

export function SocialAutoSchedule() {
  const { state, now } = useSocialView();
  const { toast } = useToast();
  const slots = state.workspace?.slots ?? [];
  const order = state.settings.weekStartsOn === 1 ? [1, 2, 3, 4, 5, 6, 0] : [0, 1, 2, 3, 4, 5, 6];
  const [adding, setAdding] = useState<{ day: number; time: string } | null>(null);
  const [stats, setStats] = useState<PostStat[] | null>(null);

  React.useEffect(() => {
    const id = state.workspace?.id;
    if (!id) return;
    void socialDb().stats.where('workspaceId').equals(id).toArray().then(setStats);
  }, [state.workspace?.id]);

  const upcoming = useMemo(() => freeTimes(5, undefined, now), [now, state.posts, slots]);
  const best = useMemo(() => (stats ? bestTimes(stats, state.zone, now).slice(0, 6) : []), [stats, state.zone, now]);

  const save = (next: WeeklySlot[]) => {
    if (next.length > LIMITS.weeklySlots) {
      toast({ title: 'Auto-schedule takes up to 70 times a week', description: 'Take some times out first.' });
      return;
    }
    void setSlots(next);
  };

  const add = (day: number, minute: number) => {
    if (slots.some((slot) => slot.day === day && slot.minute === minute)) return;
    save([...slots, { day, minute }]);
  };

  return (
    <div>
      <SectionHeader
        title="Auto-schedule"
        hint="Set the days and times you post each week, once. A post set to Next free time takes the next time no other post holds, up to two months ahead."
        actions={<span className={cn('text-xs tabular-nums', slots.length >= LIMITS.weeklySlots ? 'font-medium text-amber-700' : 'text-muted-foreground')}>{slots.length} of {LIMITS.weeklySlots} times a week</span>}
      />

      <div className="mb-4 flex flex-wrap gap-2">
        {PRESETS.map((preset) => (
          <Button key={preset.label} variant="outline" size="sm" className="h-8 text-xs" onClick={() => save([...slots, ...preset.slots.filter((slot) => !slots.some((entry) => entry.day === slot.day && entry.minute === slot.minute))])}>
            <PlusIcon className="mr-1 h-3.5 w-3.5" />
            {preset.label}
          </Button>
        ))}
        {slots.length > 0 && (
          <Button variant="ghost" size="sm" className="h-8 text-xs text-muted-foreground" onClick={() => save([])}>
            Clear all times
          </Button>
        )}
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
        {order.map((day) => {
          const times = slots.filter((slot) => slot.day === day).sort((a, b) => a.minute - b.minute);
          return (
            <div key={day} className="flex min-h-[10rem] flex-col rounded-xl border bg-card p-2.5">
              <p className="mb-2 text-xs font-semibold">{WEEKDAY_NAMES[day]}</p>
              <div className="flex flex-col gap-1">
                {times.map((slot) => (
                  <span key={slot.minute} className="group flex items-center justify-between rounded-md bg-[hsl(var(--social-accent))]/10 px-2 py-1 text-xs font-medium tabular-nums text-[hsl(var(--social-accent))]">
                    {minuteLabel(slot.minute)}
                    <button type="button" onClick={() => save(slots.filter((entry) => !(entry.day === day && entry.minute === slot.minute)))} className="opacity-60 hover:opacity-100" aria-label={`Remove ${minuteLabel(slot.minute)} on ${WEEKDAY_NAMES[day]}`}>
                      <XIcon className="h-3 w-3" />
                    </button>
                  </span>
                ))}
              </div>
              {adding?.day === day ? (
                <form
                  className="mt-auto flex gap-1 pt-2"
                  onSubmit={(event) => {
                    event.preventDefault();
                    const [hour, minute] = adding.time.split(':').map(Number);
                    if (!Number.isNaN(hour)) add(day, hour * 60 + (minute || 0));
                    setAdding(null);
                  }}
                >
                  <Input type="time" autoFocus value={adding.time} onChange={(event) => setAdding({ day, time: event.target.value })} className="h-7 px-1.5 text-xs" aria-label={`New time on ${WEEKDAY_NAMES[day]}`} />
                  <Button type="submit" size="sm" className="h-7 px-2 text-xs">
                    Add
                  </Button>
                </form>
              ) : (
                <button type="button" onClick={() => setAdding({ day, time: '18:00' })} className="mt-auto flex items-center justify-center gap-1 rounded-md border border-dashed py-1 text-[11px] text-muted-foreground hover:bg-muted" disabled={slots.length >= LIMITS.weeklySlots}>
                  <PlusIcon className="h-3 w-3" />
                  Add a time
                </button>
              )}
            </div>
          );
        })}
      </div>

      <div className="mt-6 grid gap-4 lg:grid-cols-2">
        <section className="rounded-xl border bg-card p-4">
          <h3 className="mb-1 flex items-center gap-1.5 text-sm font-semibold">
            <CalendarClockIcon className="h-4 w-4 text-[hsl(var(--social-accent))]" />
            Your next free times
          </h3>
          <p className="mb-3 text-xs text-muted-foreground">Read in {state.zone.replace(/_/g, ' ')} time. Posts with a time of their own are passed over.</p>
          {slots.length === 0 ? (
            <p className="text-sm text-muted-foreground">Add a time above to see them here.</p>
          ) : upcoming.length === 0 ? (
            <p className="text-sm text-amber-700 dark:text-amber-400">Every time in the next two months is taken. Add more times.</p>
          ) : (
            <ol className="flex flex-col gap-1.5">
              {upcoming.map((at) => (
                <li key={at} className="flex items-center justify-between rounded-md bg-muted/50 px-3 py-1.5 text-sm">
                  <span>
                    {formatLongDay(at, state.zone)}, <span className="font-medium tabular-nums">{formatTime(at, state.zone)}</span>
                  </span>
                  <span className="text-xs text-muted-foreground">{relativeTime(at, now)}</span>
                </li>
              ))}
            </ol>
          )}
        </section>
        <section className="rounded-xl border bg-card p-4">
          <h3 className="mb-1 flex items-center gap-1.5 text-sm font-semibold">
            <SparklesIcon className="h-4 w-4 text-[hsl(var(--social-accent))]" />
            Best times from your posts
          </h3>
          <p className="mb-3 text-xs text-muted-foreground">From the last six months on Analytics: each hour is ranked by its middle post, so one hit doesn&apos;t decide it.</p>
          {best.length === 0 ? (
            <p className="text-sm text-muted-foreground">Refresh Analytics to rank your posting times.</p>
          ) : (
            <ul className="flex flex-col gap-1.5">
              {best.map((time) => {
                const minute = time.hour * 60;
                const held = slots.some((slot) => slot.day === time.weekday && slot.minute === minute);
                return (
                  <li key={`${time.weekday}-${time.hour}`} className="flex items-center gap-2 rounded-md bg-muted/50 px-3 py-1.5 text-sm">
                    <span className="flex-1">
                      {WEEKDAY_NAMES[time.weekday]} at <span className="font-medium tabular-nums">{minuteLabel(minute)}</span>
                      <span className="ml-2 text-xs text-muted-foreground">{time.posts === 1 ? '1 post' : `${time.posts} posts`}</span>
                    </span>
                    <Button size="sm" variant="outline" className="h-7 text-xs" disabled={held} onClick={() => add(time.weekday, minute)}>
                      {held ? 'Added' : 'Add to Auto-schedule'}
                    </Button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
