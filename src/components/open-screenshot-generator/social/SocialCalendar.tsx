"use client";

// The calendar: Week, Month and List, with every run of every post in the
// workspace in the calendar's time zone.
//
// On Week a post that hasn't gone out drags to a new time in 15 minute steps
// and saves on release, and its bottom edge drags to make it taller. Posted
// posts stay where they are. Auto-schedule's free times show as dashed slots
// to click. Keys: W, M and L switch views, the arrows go back and forward,
// T goes to today. Drags are pointer events, so a finger works too.

import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { CalendarDaysIcon, ChevronLeftIcon, ChevronRightIcon, ImageIcon, LayoutListIcon, PlusIcon, RepeatIcon, VideoIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { toast } from '@/hooks/use-toast';
import { cn } from '@/lib/utils';
import { NETWORKS } from '@/lib/social/networks';
import { HOUR, MINUTE, describeRepeat, heldMinutes, minuteKey } from '@/lib/social/schedule';
import { STATUS_LABELS, matchesFilter, occurrences, type Occurrence, type StatusFilter } from '@/lib/social/status';
import { movePost, sendingAccountIds, setPostLength } from '@/lib/social/store';
import { addCalendarDays, addMonths, dayKey, fromZoned, startOfMonth, startOfWeek, weekdayOf, zoned, zoneCity, zoneLabel } from '@/lib/social/tz';
import type { NetworkId, SocialPost } from '@/lib/social/types';
import { captionFor } from '@/lib/social/validate';
import { PostHoverCard } from './PostHoverCard';
import { SocialPostDetails } from './SocialPostDetails';
import { AccountAvatar, NetworkBadge, StatusChip, formatDay, formatLongDay, formatMonth, formatTime, relativeTime, statusEdge, useSocialView } from './SocialShared';

type CalendarMode = 'week' | 'month' | 'list';

const HOUR_HEIGHT = 60;
/** How tall a post is drawn on Week when nobody has dragged its bottom edge: an hour shows its picture and first lines. */
const DEFAULT_LENGTH = 60;
const GUTTER = 56;
const SNAP = 15;

const FILTERS: Array<{ id: StatusFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'draft', label: 'Drafts' },
  { id: 'scheduled', label: 'Scheduled' },
  { id: 'posted', label: 'Posted' },
  { id: 'failed', label: 'Failed' },
];

const MODES: Array<{ id: CalendarMode; label: string; key: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'week', label: 'Week', key: 'W', icon: CalendarDaysIcon },
  { id: 'month', label: 'Month', key: 'M', icon: CalendarDaysIcon },
  { id: 'list', label: 'List', key: 'L', icon: LayoutListIcon },
];

const MODE_KEY = 'open-screenshot-generator.social.calendar-mode';

function readMode(): CalendarMode {
  try {
    const value = window.localStorage.getItem(MODE_KEY);
    return value === 'month' || value === 'list' ? value : 'week';
  } catch {
    return 'week';
  }
}

interface DayInfo {
  key: string;
  date: { year: number; month: number; day: number };
  start: number;
  end: number;
}

function daysFrom(start: number, count: number, zone: string): DayInfo[] {
  const first = zoned(start, zone);
  const out: DayInfo[] = [];
  for (let index = 0; index < count; index += 1) {
    const date = addCalendarDays(first, index);
    const dayStart = fromZoned({ ...date, hour: 0, minute: 0 }, zone);
    const next = addCalendarDays(date, 1);
    out.push({ key: `${date.year}-${date.month}-${date.day}`, date, start: dayStart, end: fromZoned({ ...next, hour: 0, minute: 0 }, zone) });
  }
  return out;
}

function networksOfPost(post: SocialPost, accounts: Map<string, { network: NetworkId }>): NetworkId[] {
  const seen: NetworkId[] = [];
  for (const id of post.accountIds) {
    const network = accounts.get(id)?.network;
    if (network && !seen.includes(network)) seen.push(network);
  }
  return seen;
}

/** Side by side columns for posts that overlap on one day. */
function layoutDay(items: Array<{ id: string; top: number; bottom: number }>): Map<string, { column: number; columns: number }> {
  const sorted = [...items].sort((a, b) => a.top - b.top || b.bottom - a.bottom);
  const placed = new Map<string, { column: number; columns: number }>();
  let cluster: Array<{ id: string; bottom: number; column: number }> = [];
  let clusterEnd = -Infinity;
  const close = () => {
    const columns = Math.max(1, ...cluster.map((entry) => entry.column + 1));
    for (const entry of cluster) placed.set(entry.id, { column: entry.column, columns });
    cluster = [];
  };
  for (const item of sorted) {
    if (item.top >= clusterEnd) {
      close();
      clusterEnd = -Infinity;
    }
    const busy = new Set(cluster.filter((entry) => entry.bottom > item.top).map((entry) => entry.column));
    let column = 0;
    while (busy.has(column)) column += 1;
    cluster.push({ id: item.id, bottom: item.bottom, column });
    clusterEnd = Math.max(clusterEnd, item.bottom);
  }
  close();
  return placed;
}

function occurrenceId(occurrence: Occurrence): string {
  return `${occurrence.post.id}|${occurrence.run.at}`;
}

/** A drag the store turned down, said out loud. */
function tellIfRefused(result: 'moved' | 'past' | 'locked'): void {
  if (result === 'past') toast({ title: 'Pick a time in the future', description: 'A scheduled post dropped on a time already past would go out at once.' });
  else if (result === 'locked') toast({ title: "That post can't move any more", description: 'It already went out, or is going out now.' });
}

export function SocialCalendar({ active }: { active: boolean }) {
  const { state, now, openComposer } = useSocialView();
  const zone = state.zone;
  const [mode, setMode] = useState<CalendarMode>('week');
  const [anchor, setAnchor] = useState(() => Date.now());
  const [filter, setFilter] = useState<StatusFilter>('all');
  const [details, setDetails] = useState<Occurrence | null>(null);

  useEffect(() => setMode(readMode()), []);

  const chooseMode = useCallback((next: CalendarMode) => {
    setMode(next);
    try {
      window.localStorage.setItem(MODE_KEY, next);
    } catch {
      // The choice just isn't kept.
    }
  }, []);

  const step = useCallback(
    (direction: 1 | -1) => {
      setAnchor((current) => (mode === 'month' ? addMonths(current, direction, zone) : current + direction * 7 * 24 * HOUR));
    },
    [mode, zone]
  );

  useEffect(() => {
    if (!active) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.isContentEditable || /^(input|textarea|select)$/i.test(target.tagName))) return;
      if (document.querySelector('[role="dialog"]')) return;
      const key = event.key.toLowerCase();
      if (key === 'w') chooseMode('week');
      else if (key === 'm') chooseMode('month');
      else if (key === 'l') chooseMode('list');
      else if (key === 't') setAnchor(Date.now());
      else if (event.key === 'ArrowLeft') step(-1);
      else if (event.key === 'ArrowRight') step(1);
      else return;
      event.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active, chooseMode, step]);

  const weekStart = startOfWeek(anchor, zone, state.settings.weekStartsOn);
  const monthStart = startOfMonth(anchor, zone);
  const title = useMemo(() => {
    if (mode === 'month') return formatMonth(monthStart, zone);
    if (mode === 'list') return 'Coming up';
    const end = weekStart + 6 * 24 * HOUR;
    const a = zoned(weekStart, zone);
    const b = zoned(end, zone);
    const day = (at: number) => new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', timeZone: zone }).format(at);
    return a.year === b.year ? `${day(weekStart)} to ${day(end)} ${b.year}` : `${day(weekStart)} ${a.year} to ${day(end)} ${b.year}`;
  }, [mode, monthStart, weekStart, zone]);

  const accounts = useMemo(() => new Map(state.accounts.map((account) => [account.id, account])), [state.accounts]);
  const sending = useCallback((post: SocialPost) => sendingAccountIds(post, state), [state]);
  const counts = useMemo(() => {
    const from = mode === 'month' ? monthStart : weekStart;
    const to = mode === 'month' ? addMonths(monthStart, 1, zone) : weekStart + 7 * 24 * HOUR;
    const list = occurrences(state.posts, state.deliveries, from, to, now, sending);
    const result: Record<StatusFilter, number> = { all: list.length, draft: 0, scheduled: 0, posted: 0, failed: 0 };
    for (const item of list) for (const entry of FILTERS) if (entry.id !== 'all' && matchesFilter(item.status, entry.id)) result[entry.id] += 1;
    return result;
  }, [state.posts, state.deliveries, mode, monthStart, weekStart, zone, now, sending]);

  const openOccurrence = useCallback(
    (occurrence: Occurrence) => {
      if (occurrence.status === 'draft' || (occurrence.status === 'scheduled' && !occurrence.post.repeat)) openComposer({ post: occurrence.post });
      else setDetails(occurrence);
    },
    [openComposer]
  );

  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="social-calendar">
      <div className="flex flex-wrap items-center gap-2 border-b px-4 py-2">
        <Button variant="outline" size="sm" className="h-8" onClick={() => setAnchor(Date.now())} title="Go to today (T)">
          Today
        </Button>
        {mode !== 'list' && (
          <div className="flex items-center">
            <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => step(-1)} aria-label={mode === 'month' ? 'Back a month' : 'Back a week'} title={`${mode === 'month' ? 'Back a month' : 'Back a week'} (left arrow)`}>
              <ChevronLeftIcon className="h-4 w-4" />
            </Button>
            <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => step(1)} aria-label={mode === 'month' ? 'Forward a month' : 'Forward a week'} title={`${mode === 'month' ? 'Forward a month' : 'Forward a week'} (right arrow)`}>
              <ChevronRightIcon className="h-4 w-4" />
            </Button>
          </div>
        )}
        <h2 className="min-w-0 truncate text-base font-semibold" aria-live="polite">
          {title}
        </h2>
        <span className="hidden text-xs text-muted-foreground xl:inline" title={`Times are in ${zone} time. Pick another zone in Settings`}>
          {zoneCity(zone)} time, {zoneLabel(zone, now)}
        </span>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <div className="flex rounded-lg border bg-muted/40 p-0.5" role="radiogroup" aria-label="Show">
            {FILTERS.map((entry) => (
              <button
                key={entry.id}
                type="button"
                role="radio"
                aria-checked={filter === entry.id}
                onClick={() => setFilter(entry.id)}
                className={cn('rounded-md px-2.5 py-1 text-xs font-medium transition-colors', filter === entry.id ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground')}
              >
                {entry.label}
                {mode !== 'list' && entry.id !== 'all' && counts[entry.id] > 0 && <span className="ml-1 tabular-nums text-muted-foreground">{counts[entry.id]}</span>}
              </button>
            ))}
          </div>
          <div className="flex rounded-lg border bg-muted/40 p-0.5" role="radiogroup" aria-label="Calendar view">
            {MODES.map((entry) => (
              <button
                key={entry.id}
                type="button"
                role="radio"
                aria-checked={mode === entry.id}
                onClick={() => chooseMode(entry.id)}
                title={`${entry.label} (${entry.key})`}
                className={cn('rounded-md px-2.5 py-1 text-xs font-medium transition-colors', mode === entry.id ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground')}
              >
                {entry.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {state.accounts.length === 0 && <NoAccountsBanner />}

      <div className="min-h-0 flex-1">
        {mode === 'week' && <WeekView weekStart={weekStart} filter={filter} accounts={accounts} onOpen={openOccurrence} />}
        {mode === 'month' && <MonthView monthStart={monthStart} filter={filter} accounts={accounts} onOpen={openOccurrence} />}
        {mode === 'list' && <ListView filter={filter} onOpen={openOccurrence} />}
      </div>
      {details && <SocialPostDetails occurrence={details} onClose={() => setDetails(null)} />}
    </div>
  );
}

function NoAccountsBanner() {
  const { goTo } = useSocialView();
  return (
    <div className="flex flex-wrap items-center gap-3 border-b bg-[hsl(var(--social-accent))]/5 px-4 py-2.5 text-sm">
      <div className="flex -space-x-1.5">
        {(['instagram', 'tiktok', 'youtube', 'x', 'linkedin', 'bluesky'] as NetworkId[]).map((network) => (
          <NetworkBadge key={network} network={network} size={22} className="ring-2 ring-background" />
        ))}
      </div>
      <p className="min-w-0 flex-1 text-muted-foreground">
        <span className="font-medium text-foreground">Connect your accounts to start posting.</span> You can plan drafts on the calendar before that.
      </p>
      <Button size="sm" variant="outline" className="h-8" onClick={() => goTo('accounts')}>
        Connect an account
      </Button>
    </div>
  );
}

/** One post on the Week or Month view. */
function PostChip({
  occurrence,
  accounts,
  compact = false,
  lines = 2,
  thumb = true,
  className,
  style,
  onPointerDown,
  onClick,
  onKeyActivate,
  dragging = false,
}: {
  occurrence: Occurrence;
  accounts: Map<string, { network: NetworkId }>;
  compact?: boolean;
  /** Caption lines when not compact. */
  lines?: 1 | 2;
  /** The first picture beside the words, when there's room. */
  thumb?: boolean;
  className?: string;
  style?: React.CSSProperties;
  onPointerDown?: (event: React.PointerEvent<HTMLDivElement>) => void;
  onClick?: () => void;
  /** Enter or Space, for a post whose pointer clicks are handled by its drag. */
  onKeyActivate?: () => void;
  dragging?: boolean;
}) {
  const { state } = useSocialView();
  const { post, run, status } = occurrence;
  const networks = networksOfPost(post, accounts);
  const caption = post.kind === 'story' ? 'Story' : captionFor(post, networks[0] ?? 'instagram').split('\n')[0] || (post.media.length > 0 ? 'No caption' : 'Empty post');
  const first = post.media[0] ? state.media.find((item) => item.id === post.media[0].mediaId) : undefined;
  const draft = status === 'draft';
  return (
    <div
      role="button"
      tabIndex={0}
      data-occurrence={occurrenceId(occurrence)}
      onPointerDown={onPointerDown}
      onClick={onClick}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          (onKeyActivate ?? onClick)?.();
        }
      }}
      aria-label={`${STATUS_LABELS[status]} post at ${formatTime(run.at, state.zone)}: ${caption}`}
      className={cn(
        'group relative flex min-w-0 select-none overflow-hidden rounded-md border border-l-[3px] bg-card text-left shadow-sm transition-shadow focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        statusEdge(status),
        draft && 'border-dashed bg-card/60',
        (status === 'skipped' || status === 'paused') && 'opacity-60',
        dragging ? 'z-30 shadow-lg ring-2 ring-[hsl(var(--social-accent))]' : 'hover:shadow-md',
        className
      )}
      style={style}
    >
      <div className={cn('flex min-w-0 flex-1 flex-col gap-0.5', compact ? 'px-1.5 py-1' : 'px-2 py-1.5')}>
        <div className="flex min-w-0 items-center gap-1">
          <span className="shrink-0 text-[11px] font-semibold tabular-nums">{formatTime(run.at, state.zone)}</span>
          {post.repeat && <RepeatIcon className="h-3 w-3 shrink-0 text-muted-foreground" aria-label={describeRepeat(post.repeat)} />}
          <span className="ml-auto flex shrink-0 -space-x-1">
            {networks.slice(0, compact ? 3 : 4).map((network) => (
              <NetworkBadge key={network} network={network} size={compact ? 14 : 16} className="ring-1 ring-card" />
            ))}
            {networks.length > (compact ? 3 : 4) && <span className="pl-1.5 text-[10px] text-muted-foreground">+{networks.length - (compact ? 3 : 4)}</span>}
          </span>
        </div>
        <p className={cn('min-w-0 truncate text-[11px] leading-snug text-muted-foreground', !compact && lines === 2 && 'whitespace-normal [display:-webkit-box] [-webkit-box-orient:vertical] [-webkit-line-clamp:2]')}>{caption}</p>
      </div>
      {!compact && thumb && first?.thumb && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={first.thumb} alt="" className="m-1 h-9 w-9 shrink-0 self-start rounded object-cover ring-1 ring-border" draggable={false} />
      )}
      {!compact && thumb && !first?.thumb && post.media.length > 0 && (
        <span className="m-1 flex h-9 w-9 shrink-0 items-center justify-center self-start rounded bg-muted">{first?.kind === 'video' ? <VideoIcon className="h-4 w-4" /> : <ImageIcon className="h-4 w-4" />}</span>
      )}
    </div>
  );
}

interface DragState {
  id: string;
  postId: string;
  kind: 'move' | 'resize';
  startX: number;
  startY: number;
  /** Where the pointer grabbed the post, in minutes from its top. */
  grab: number;
  moved: boolean;
  day: number;
  minute: number;
  length: number;
}

function WeekView({ weekStart, filter, accounts, onOpen }: { weekStart: number; filter: StatusFilter; accounts: Map<string, { network: NetworkId }>; onOpen: (occurrence: Occurrence) => void }) {
  const { state, now, openComposer } = useSocialView();
  const zone = state.zone;
  const days = useMemo(() => daysFrom(weekStart, 7, zone), [weekStart, zone]);
  const weekEnd = days[6].end;
  const scrollRef = useRef<HTMLDivElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<DragState | null>(null);
  const [hover, setHover] = useState<{ day: number; minute: number } | null>(null);
  const dragRef = useRef<DragState | null>(null);
  dragRef.current = drag;

  const list = useMemo(
    () => occurrences(state.posts, state.deliveries, weekStart, weekEnd - 1, now, (post) => sendingAccountIds(post, state)).filter((item) => matchesFilter(item.status, filter)),
    [state, weekStart, weekEnd, now, filter]
  );

  // Free Auto-schedule times this week that nobody holds yet.
  const freeSlots = useMemo(() => {
    const slots = state.workspace?.slots ?? [];
    if (slots.length === 0 || filter !== 'all') return [];
    const held = heldMinutes(state.posts, weekStart, weekEnd);
    const out: Array<{ at: number; day: number; minute: number }> = [];
    days.forEach((day, index) => {
      const weekday = weekdayOf(day.date);
      for (const slot of slots) {
        if (slot.day !== weekday) continue;
        const at = fromZoned({ ...day.date, hour: Math.floor(slot.minute / 60), minute: slot.minute % 60 }, zone);
        if (at < now + MINUTE || held.has(minuteKey(at))) continue;
        out.push({ at, day: index, minute: slot.minute });
      }
    });
    return out;
  }, [state.workspace, state.posts, days, weekStart, weekEnd, zone, now, filter]);

  useLayoutEffect(() => {
    const element = scrollRef.current;
    if (!element) return;
    const today = days.findIndex((day) => now >= day.start && now < day.end);
    const minute = today >= 0 ? Math.max(0, zoned(now, zone).hour * 60 - 90) : 7 * 60;
    element.scrollTop = (minute / 60) * HOUR_HEIGHT;
    // Only when the week changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [weekStart]);

  const pointToSlot = useCallback(
    (clientX: number, clientY: number): { day: number; minute: number } | null => {
      const grid = gridRef.current;
      if (!grid) return null;
      const rect = grid.getBoundingClientRect();
      const width = (rect.width - GUTTER) / 7;
      const day = Math.floor((clientX - rect.left - GUTTER) / width);
      if (day < 0 || day > 6) return null;
      const minute = ((clientY - rect.top) / HOUR_HEIGHT) * 60;
      return { day, minute: Math.max(0, Math.min(24 * 60 - SNAP, minute)) };
    },
    []
  );

  const timeAt = useCallback((day: number, minute: number) => {
    const snapped = Math.round(minute / SNAP) * SNAP;
    const clamped = Math.max(0, Math.min(24 * 60 - SNAP, snapped));
    return fromZoned({ ...days[day].date, hour: Math.floor(clamped / 60), minute: clamped % 60 }, zone);
  }, [days, zone]);

  const canMove = (occurrence: Occurrence) => !occurrence.post.repeat && (occurrence.status === 'draft' || occurrence.status === 'scheduled');

  const startDrag = (occurrence: Occurrence, kind: DragState['kind']) => (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.stopPropagation();
    if (!canMove(occurrence)) return;
    const slot = pointToSlot(event.clientX, event.clientY);
    if (!slot) return;
    const time = zoned(occurrence.run.at, zone);
    const start = time.hour * 60 + time.minute;
    const length = occurrence.post.length ?? DEFAULT_LENGTH;
    (event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
    setDrag({
      id: occurrenceId(occurrence),
      postId: occurrence.post.id,
      kind,
      startX: event.clientX,
      startY: event.clientY,
      grab: slot.minute - start,
      moved: false,
      day: days.findIndex((day) => occurrence.run.at >= day.start && occurrence.run.at < day.end),
      minute: start,
      length,
    });
  };

  const onPointerMove = (event: React.PointerEvent) => {
    const current = dragRef.current;
    if (!current) {
      const slot = pointToSlot(event.clientX, event.clientY);
      setHover(slot ? { day: slot.day, minute: Math.floor(slot.minute / SNAP) * SNAP } : null);
      return;
    }
    const moved = current.moved || Math.abs(event.clientX - current.startX) + Math.abs(event.clientY - current.startY) > 4;
    const slot = pointToSlot(event.clientX, event.clientY);
    if (!slot) return;
    if (current.kind === 'resize') {
      const length = Math.max(SNAP, Math.round((slot.minute - current.minute) / SNAP) * SNAP);
      setDrag({ ...current, moved, length });
    } else {
      const minute = Math.round((slot.minute - current.grab) / SNAP) * SNAP;
      setDrag({ ...current, moved, day: slot.day, minute: Math.max(0, Math.min(24 * 60 - SNAP, minute)) });
    }
  };

  const onPointerUp = () => {
    const current = dragRef.current;
    if (!current) return;
    setDrag(null);
    const occurrence = list.find((item) => occurrenceId(item) === current.id);
    if (!occurrence) return;
    if (!current.moved) {
      onOpen(occurrence);
      return;
    }
    if (current.kind === 'resize') void setPostLength(current.postId, current.length);
    else {
      const at = timeAt(current.day, current.minute);
      if (at !== occurrence.run.at) void movePost(current.postId, at).then(tellIfRefused);
    }
  };

  const today = days.findIndex((day) => now >= day.start && now < day.end);
  const nowMinute = today >= 0 ? zoned(now, zone).hour * 60 + zoned(now, zone).minute : 0;
  const empty = list.length === 0 && freeSlots.length === 0;

  return (
    <div className="relative flex h-full min-h-0 flex-col">
      {empty && (
        <div className="pointer-events-none absolute inset-x-0 top-1/2 z-10 flex -translate-y-1/2 justify-center" aria-hidden>
          <div className="flex items-center gap-3 rounded-2xl border bg-background/90 px-5 py-3.5 shadow-lg backdrop-blur">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[hsl(var(--social-accent))]/10 text-[hsl(var(--social-accent))]">
              <PlusIcon className="h-4 w-4" />
            </span>
            <span>
              <span className="block text-sm font-medium">{filter === 'all' ? 'Nothing planned this week' : 'Nothing here this week'}</span>
              <span className="block text-xs text-muted-foreground">Click any time to write a post for it, or press N.</span>
            </span>
          </div>
        </div>
      )}
      <div className="grid shrink-0 border-b bg-background" style={{ gridTemplateColumns: `${GUTTER}px repeat(7, minmax(0, 1fr))` }}>
        <div />
        {days.map((day, index) => {
          const isToday = index === today;
          const weekday = new Intl.DateTimeFormat(undefined, { weekday: 'short', timeZone: zone }).format(day.start + 12 * HOUR);
          return (
            <div key={day.key} className="flex items-center justify-center gap-1.5 border-l py-2 text-xs">
              <span className={cn('font-medium uppercase tracking-wide', isToday ? 'text-[hsl(var(--social-accent))]' : 'text-muted-foreground')}>{weekday}</span>
              <span className={cn('flex h-6 min-w-6 items-center justify-center rounded-full px-1 text-sm font-semibold tabular-nums', isToday && 'bg-[hsl(var(--social-accent))] text-white dark:text-background')}>{day.date.day}</span>
            </div>
          );
        })}
      </div>
      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto">
        <div
          ref={gridRef}
          className="relative grid"
          style={{ gridTemplateColumns: `${GUTTER}px repeat(7, minmax(0, 1fr))`, height: 24 * HOUR_HEIGHT, touchAction: drag ? 'none' : undefined }}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={() => setDrag(null)}
          onPointerLeave={() => setHover(null)}
        >
          <div className="relative">
            {Array.from({ length: 24 }, (_, hour) => (
              <span key={hour} className="absolute right-2 -translate-y-1/2 text-[10px] tabular-nums text-muted-foreground" style={{ top: hour * HOUR_HEIGHT }}>
                {hour === 0 ? '' : new Intl.DateTimeFormat(undefined, { hour: 'numeric', timeZone: 'UTC' }).format(Date.UTC(2000, 0, 1, hour))}
              </span>
            ))}
          </div>
          {days.map((day, index) => (
            <div
              key={day.key}
              className={cn('relative border-l', index === today && 'bg-[hsl(var(--social-accent))]/[0.025]')}
              onClick={(event) => {
                if (event.target !== event.currentTarget) return;
                const slot = pointToSlot(event.clientX, event.clientY);
                if (!slot) return;
                const at = timeAt(slot.day, Math.floor(slot.minute / SNAP) * SNAP);
                openComposer({ at: Math.max(at, now + 5 * MINUTE) });
              }}
            >
              {Array.from({ length: 24 }, (_, hour) => (
                <div key={hour} className="pointer-events-none absolute inset-x-0 border-t border-border/60" style={{ top: hour * HOUR_HEIGHT }} />
              ))}
              {hover && hover.day === index && !drag && (
                <div className="pointer-events-none absolute inset-x-1 flex items-center gap-1 rounded-md border border-dashed border-[hsl(var(--social-accent))]/50 px-1.5 text-[10px] font-medium text-[hsl(var(--social-accent))]" style={{ top: (hover.minute / 60) * HOUR_HEIGHT, height: (SNAP / 60) * HOUR_HEIGHT * 2 }}>
                  <PlusIcon className="h-3 w-3" />
                  {formatTime(timeAt(index, hover.minute), zone)}
                </div>
              )}
            </div>
          ))}

          {/* Posts and free slots, over the columns. */}
          <div className="pointer-events-none absolute inset-0" style={{ left: GUTTER }}>
            {freeSlots.map((slot) => (
              <button
                key={`free-${slot.at}`}
                type="button"
                className="pointer-events-auto absolute flex items-center justify-center gap-1 rounded-md border border-dashed border-[hsl(var(--social-accent))]/45 bg-[hsl(var(--social-accent))]/[0.04] text-[10px] font-medium text-[hsl(var(--social-accent))] opacity-80 transition hover:opacity-100"
                style={{ left: `calc(${(slot.day * 100) / 7}% + 4px)`, width: `calc(${100 / 7}% - 8px)`, top: (slot.minute / 60) * HOUR_HEIGHT + 1, height: HOUR_HEIGHT / 2 - 2 }}
                onClick={() => openComposer({ at: slot.at })}
                title="A free Auto-schedule time. Click to write a post for it"
              >
                <PlusIcon className="h-3 w-3" />
                Free slot {formatTime(slot.at, zone)}
              </button>
            ))}
            {days.map((day, index) => {
              const items = list.filter((item) => item.run.at >= day.start && item.run.at < day.end);
              const boxes = items.map((item) => {
                const time = zoned(item.run.at, zone);
                const top = time.hour * 60 + time.minute;
                const length = Math.max(30, item.post.length ?? DEFAULT_LENGTH);
                return { id: occurrenceId(item), top, bottom: top + length };
              });
              const placed = layoutDay(boxes);
              return items.map((item) => {
                const id = occurrenceId(item);
                const box = boxes.find((entry) => entry.id === id)!;
                const slot = placed.get(id) ?? { column: 0, columns: 1 };
                const dragged = drag && drag.id === id && drag.moved ? drag : null;
                const dayIndex = dragged && dragged.kind === 'move' ? dragged.day : index;
                const top = dragged && dragged.kind === 'move' ? dragged.minute : box.top;
                const length = dragged && dragged.kind === 'resize' ? dragged.length : box.bottom - box.top;
                const width = 100 / 7 / (dragged ? 1 : slot.columns);
                const left = (dayIndex * 100) / 7 + (dragged ? 0 : slot.column * width);
                const movable = canMove(item);
                return (
                  <div key={id} className="pointer-events-auto absolute" style={{ left: `calc(${left}% + 2px)`, width: `calc(${width}% - 4px)`, top: (top / 60) * HOUR_HEIGHT + 1, height: Math.max(26, (length / 60) * HOUR_HEIGHT - 2) }}>
                    <PostHoverCard occurrence={item} className="h-full">
                      <PostChip
                        occurrence={item}
                        accounts={accounts}
                        compact={length < 45 || slot.columns > 2}
                        lines={length >= 80 ? 2 : 1}
                        thumb={slot.columns === 1}
                        className={cn('h-full', movable && 'cursor-grab active:cursor-grabbing')}
                        style={{ touchAction: movable ? 'none' : undefined }}
                        onPointerDown={startDrag(item, 'move')}
                        onClick={movable ? undefined : () => onOpen(item)}
                        onKeyActivate={() => onOpen(item)}
                        dragging={!!dragged}
                      />
                    </PostHoverCard>
                    {movable && (
                      <div
                        className="absolute inset-x-2 bottom-0 h-1.5 cursor-ns-resize rounded-full opacity-0 transition-opacity hover:bg-[hsl(var(--social-accent))]/40 hover:opacity-100"
                        style={{ touchAction: 'none' }}
                        onPointerDown={startDrag(item, 'resize')}
                        aria-hidden
                        title="Drag to make the post taller"
                      />
                    )}
                    {dragged && dragged.kind === 'move' && (
                      <span className="absolute -top-5 left-0 rounded bg-foreground px-1.5 py-0.5 text-[10px] font-medium text-background shadow">{formatTime(timeAt(dragged.day, dragged.minute), zone)}</span>
                    )}
                  </div>
                );
              });
            })}
            {today >= 0 && (
              <div className="absolute z-20 flex items-center" style={{ left: `${(today * 100) / 7}%`, width: `${100 / 7}%`, top: (nowMinute / 60) * HOUR_HEIGHT }} aria-hidden>
                <span className="-ml-1 h-2 w-2 rounded-full bg-red-500" />
                <span className="h-px flex-1 bg-red-500" />
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function MonthView({ monthStart, filter, accounts, onOpen }: { monthStart: number; filter: StatusFilter; accounts: Map<string, { network: NetworkId }>; onOpen: (occurrence: Occurrence) => void }) {
  const { state, now, openComposer } = useSocialView();
  const zone = state.zone;
  const gridStart = startOfWeek(monthStart, zone, state.settings.weekStartsOn);
  const days = useMemo(() => daysFrom(gridStart, 42, zone), [gridStart, zone]);
  const month = zoned(monthStart, zone).month;
  const list = useMemo(
    () => occurrences(state.posts, state.deliveries, days[0].start, days[41].end - 1, now, (post) => sendingAccountIds(post, state)).filter((item) => matchesFilter(item.status, filter)),
    [state, days, now, filter]
  );
  const [dragging, setDragging] = useState<Occurrence | null>(null);
  const [overDay, setOverDay] = useState<number | null>(null);
  // Set while a drag ends, so the click that follows the drop doesn't open the post.
  const dropped = useRef(false);
  const today = dayKey(now, zone);
  const weekdayNames = days.slice(0, 7).map((day) => new Intl.DateTimeFormat(undefined, { weekday: 'short', timeZone: zone }).format(day.start + 12 * HOUR));

  const dropOn = (index: number) => {
    const item = dragging;
    setDragging(null);
    setOverDay(null);
    dropped.current = true;
    setTimeout(() => {
      dropped.current = false;
    }, 0);
    if (!item || item.post.repeat) return;
    const time = zoned(item.run.at, zone);
    const at = fromZoned({ ...days[index].date, hour: time.hour, minute: time.minute }, zone);
    if (at !== item.run.at) void movePost(item.post.id, at).then(tellIfRefused);
  };

  const newOn = (index: number) => {
    const day = days[index];
    const weekday = weekdayOf(day.date);
    const slot = (state.workspace?.slots ?? []).filter((entry) => entry.day === weekday).map((entry) => entry.minute)[0] ?? 12 * 60;
    const at = fromZoned({ ...day.date, hour: Math.floor(slot / 60), minute: slot % 60 }, zone);
    openComposer({ at: Math.max(at, now + 5 * MINUTE) });
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="grid shrink-0 grid-cols-7 border-b">
        {weekdayNames.map((name) => (
          <div key={name} className="border-l py-2 text-center text-xs font-medium uppercase tracking-wide text-muted-foreground first:border-l-0">
            {name}
          </div>
        ))}
      </div>
      <div className="grid min-h-0 flex-1 grid-cols-7 grid-rows-6 overflow-y-auto">
        {days.map((day, index) => {
          const items = list.filter((item) => item.run.at >= day.start && item.run.at < day.end);
          const inMonth = day.date.month === month;
          const isToday = `${day.date.year}-${String(day.date.month).padStart(2, '0')}-${String(day.date.day).padStart(2, '0')}` === today;
          return (
            <div
              key={day.key}
              className={cn('group relative flex min-h-[6.5rem] flex-col gap-1 border-b border-l p-1.5', index % 7 === 0 && 'border-l-0', !inMonth && 'bg-muted/30', overDay === index && 'bg-[hsl(var(--social-accent))]/10')}
              onPointerEnter={() => dragging && setOverDay(index)}
              onPointerUp={() => dragging && dropOn(index)}
            >
              <div className="flex items-center justify-between">
                <span className={cn('flex h-6 min-w-6 items-center justify-center rounded-full px-1 text-xs font-semibold tabular-nums', isToday ? 'bg-[hsl(var(--social-accent))] text-white dark:text-background' : inMonth ? 'text-foreground' : 'text-muted-foreground')}>{day.date.day}</span>
                <button
                  type="button"
                  className="rounded p-0.5 text-muted-foreground opacity-0 transition-opacity hover:bg-muted hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100"
                  data-touch-reveal
                  onClick={() => newOn(index)}
                  aria-label={`New post on ${formatLongDay(day.start + 12 * HOUR, zone)}`}
                >
                  <PlusIcon className="h-3.5 w-3.5" />
                </button>
              </div>
              {items.slice(0, 3).map((item) => (
                <PostHoverCard key={occurrenceId(item)} occurrence={item}>
                <PostChip
                  occurrence={item}
                  accounts={accounts}
                  compact
                  className={cn(!item.post.repeat && (item.status === 'draft' || item.status === 'scheduled') && 'cursor-grab')}
                  style={{ touchAction: 'none' }}
                  onPointerDown={(event) => {
                    if (event.button !== 0 || item.post.repeat || (item.status !== 'draft' && item.status !== 'scheduled')) return;
                    (event.currentTarget as HTMLElement).releasePointerCapture?.(event.pointerId);
                    const startX = event.clientX;
                    const startY = event.clientY;
                    const onMove = (move: PointerEvent) => {
                      if (Math.abs(move.clientX - startX) + Math.abs(move.clientY - startY) > 6) {
                        setDragging(item);
                        window.removeEventListener('pointermove', onMove);
                      }
                    };
                    const onUp = () => {
                      window.removeEventListener('pointermove', onMove);
                      window.removeEventListener('pointerup', onUp);
                      setTimeout(() => setDragging((current) => (current === item ? null : current)), 0);
                    };
                    window.addEventListener('pointermove', onMove);
                    window.addEventListener('pointerup', onUp);
                  }}
                  onClick={() => !dragging && !dropped.current && onOpen(item)}
                  dragging={dragging === item}
                />
                </PostHoverCard>
              ))}
              {items.length > 3 && (
                <Popover>
                  <PopoverTrigger asChild>
                    <button type="button" className="self-start rounded px-1 text-[11px] font-medium text-muted-foreground hover:bg-muted hover:text-foreground">
                      {items.length - 3} more
                    </button>
                  </PopoverTrigger>
                  <PopoverContent className="w-72 p-2" align="start">
                    <p className="mb-2 px-1 text-xs font-semibold">{formatLongDay(day.start + 12 * HOUR, zone)}</p>
                    <div className="flex flex-col gap-1">
                      {items.map((item) => (
                        <PostChip key={occurrenceId(item)} occurrence={item} accounts={accounts} compact onClick={() => onOpen(item)} />
                      ))}
                    </div>
                  </PopoverContent>
                </Popover>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function ListView({ filter, onOpen }: { filter: StatusFilter; onOpen: (occurrence: Occurrence) => void }) {
  const { state, now, openComposer } = useSocialView();
  const zone = state.zone;
  const [earlier, setEarlier] = useState(false);
  const from = earlier ? now - 60 * 24 * HOUR : fromZoned({ ...zoned(now, zone), hour: 0, minute: 0 }, zone);
  const to = now + 90 * 24 * HOUR;
  const list = useMemo(
    () => occurrences(state.posts, state.deliveries, from, to, now, (post) => sendingAccountIds(post, state)).filter((item) => matchesFilter(item.status, filter)),
    [state, from, to, now, filter]
  );
  const undated = state.posts.filter((post) => post.at === null && (filter === 'all' || filter === 'draft'));
  const groups = useMemo(() => {
    const out: Array<{ key: string; at: number; items: Occurrence[] }> = [];
    for (const item of list) {
      const key = dayKey(item.run.at, zone);
      const last = out[out.length - 1];
      if (last && last.key === key) last.items.push(item);
      else out.push({ key, at: item.run.at, items: [item] });
    }
    return out;
  }, [list, zone]);
  const accountsById = new Map(state.accounts.map((account) => [account.id, account]));

  const row = (item: Occurrence | null, post: SocialPost) => {
    const status = item?.status ?? 'draft';
    const media = post.media.map((entry) => state.media.find((row) => row.id === entry.mediaId)).filter(Boolean);
    const accounts = post.accountIds.map((id) => accountsById.get(id)).filter((account): account is NonNullable<typeof account> => !!account);
    const networks = Array.from(new Set(accounts.map((account) => account.network)));
    return (
      <button
        type="button"
        key={item ? occurrenceId(item) : post.id}
        onClick={() => (item ? onOpen(item) : openComposer({ post }))}
        className={cn('flex w-full items-start gap-3 rounded-lg border border-l-[3px] bg-card p-3 text-left shadow-sm transition hover:shadow-md', statusEdge(status), status === 'draft' && 'border-dashed')}
      >
        <div className="w-16 shrink-0 pt-0.5">
          <p className="text-sm font-semibold tabular-nums">{item ? formatTime(item.run.at, zone) : 'No time'}</p>
          {item && <p className="text-[11px] text-muted-foreground">{relativeTime(item.run.at, now)}</p>}
        </div>
        <div className="min-w-0 flex-1">
          <div className="mb-1 flex flex-wrap items-center gap-2">
            <StatusChip status={status} />
            {post.kind === 'story' && <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium">Story</span>}
            {post.repeat && (
              <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
                <RepeatIcon className="h-3 w-3" />
                {describeRepeat(post.repeat)}
              </span>
            )}
            {post.followUps.length > 0 && <span className="text-[11px] text-muted-foreground">{post.followUps.length === 1 ? '1 follow-up' : `${post.followUps.length} follow-ups`}</span>}
          </div>
          <p className="line-clamp-2 whitespace-pre-line text-sm">{post.kind === 'story' ? 'A story, without a caption' : captionFor(post, networks[0] ?? 'instagram') || <span className="text-muted-foreground">No caption</span>}</p>
          <div className="mt-2 flex items-center gap-1.5">
            {accounts.slice(0, 8).map((account) => (
              <AccountAvatar key={account.id} account={account} size={22} />
            ))}
            {accounts.length === 0 && <span className="text-[11px] text-muted-foreground">No accounts picked yet</span>}
          </div>
        </div>
        {media.length > 0 && (
          <div className="flex shrink-0 gap-1">
            {media.slice(0, 3).map((entry) =>
              entry?.thumb ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img key={entry.id} src={entry.thumb} alt="" className="h-14 w-14 rounded-md object-cover ring-1 ring-border" />
              ) : null
            )}
            {media.length > 3 && <span className="flex h-14 w-8 items-center justify-center text-xs text-muted-foreground">+{media.length - 3}</span>}
          </div>
        )}
        <span className="sr-only">{networks.map((network) => NETWORKS[network].name).join(', ')}</span>
      </button>
    );
  };

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto flex max-w-4xl flex-col gap-6 p-4 md:p-6">
        <div className="flex items-center justify-between">
          <p className="text-sm text-muted-foreground">{earlier ? 'The last two months and the next three' : 'Today and the next three months'}</p>
          <Button variant="ghost" size="sm" className="h-8" onClick={() => setEarlier((value) => !value)}>
            {earlier ? 'Hide earlier posts' : 'Show earlier posts'}
          </Button>
        </div>
        {undated.length > 0 && (
          <section aria-label="Drafts without a time">
            <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Drafts without a time</h3>
            <div className="flex flex-col gap-2">{undated.map((post) => row(null, post))}</div>
          </section>
        )}
        {groups.map((group) => (
          <section key={group.key} aria-label={formatLongDay(group.at, zone)}>
            <h3 className={cn('mb-2 text-xs font-semibold uppercase tracking-wide', group.key === dayKey(now, zone) ? 'text-[hsl(var(--social-accent))]' : 'text-muted-foreground')}>
              {group.key === dayKey(now, zone) ? `Today, ${formatDay(group.at, zone)}` : formatLongDay(group.at, zone)}
            </h3>
            <div className="flex flex-col gap-2">{group.items.map((item) => row(item, item.post))}</div>
          </section>
        ))}
        {groups.length === 0 && undated.length === 0 && (
          <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed px-6 py-16 text-center">
            <CalendarDaysIcon className="h-10 w-10 text-muted-foreground" />
            <p className="text-sm font-medium">{filter === 'all' ? 'Nothing planned yet' : `No ${FILTERS.find((entry) => entry.id === filter)?.label.toLowerCase()} posts here`}</p>
            <p className="max-w-sm text-xs text-muted-foreground">Write a post and pick when it goes out. It shows up here and on the calendar.</p>
            <Button size="sm" onClick={() => openComposer()} className="bg-[hsl(var(--social-accent))] text-white hover:bg-[hsl(var(--social-accent))]/90 dark:text-background">
              <PlusIcon className="mr-1.5 h-4 w-4" />
              New post
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
