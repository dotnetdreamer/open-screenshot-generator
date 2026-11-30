"use client";

// Analytics: views, likes, comments and reposts per post, followers per
// account, read back from each network (posts made in its own app too).
// Totals for a period against the one before, a chart by hour, day, week or
// month, every post ranked against the account's average, and the best
// times to post, which go straight into Auto-schedule.
//
// The chart shows one measure at a time in the view's own colour; the best
// times are one hue from light to dark. Every number is also in the table.

import React, { useEffect, useMemo, useState } from 'react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { ArrowDownRightIcon, ArrowUpRightIcon, ChartColumnIcon, ExternalLinkIcon, Loader2Icon, RefreshCwIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { useToast } from '@/hooks/use-toast';
import { openExternal } from '@/lib/desktop';
import { cn } from '@/lib/utils';
import { readAnalytics, refreshAnalytics, type AccountRefresh } from '@/lib/social/analytics';
import { onSocialChange } from '@/lib/social/events';
import { WEEKDAY_NAMES, bestTimes, bucketFor, change, rankPosts, scoreLabel, series, totals, type Bucket, type Metric } from '@/lib/social/insights';
import { NETWORKS } from '@/lib/social/networks';
import { setSlots } from '@/lib/social/store';
import { fromZoned, zoned } from '@/lib/social/tz';
import type { FollowerDay, PostStat } from '@/lib/social/types';
import { ACCENT_BUTTON, AccountAvatar, NetworkBadge, SectionHeader, formatDateTime, minuteLabel, relativeTime, useSocialView } from './SocialShared';

const DAY = 24 * 60 * 60 * 1000;
const RANGES: Array<[string, string, number]> = [
  ['7', 'Last 7 days', 7],
  ['28', 'Last 28 days', 28],
  ['90', 'Last 90 days', 90],
  ['182', 'Last 6 months', 182],
];

const METRICS: Array<{ id: Metric; label: string }> = [
  { id: 'views', label: 'Views' },
  { id: 'likes', label: 'Likes' },
  { id: 'comments', label: 'Comments' },
  { id: 'reposts', label: 'Reposts' },
];

const number = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 });

function Tile({ label, value, before, compare, hint }: { label: string; value: number | null; before: number; compare: boolean; hint?: string }) {
  const delta = value === null ? null : change(value, before);
  return (
    <div className="rounded-xl border bg-card p-3" title={hint}>
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-1 text-2xl font-semibold tabular-nums tracking-tight">{value === null ? <span className="text-sm font-normal text-muted-foreground">Not reported</span> : number.format(value)}</p>
      {compare && delta !== null && (
        <p className={cn('mt-0.5 flex items-center gap-0.5 text-[11px] font-medium tabular-nums', delta > 0 ? 'text-emerald-700 dark:text-emerald-400' : delta < 0 ? 'text-red-700 dark:text-red-400' : 'text-muted-foreground')}>
          {delta > 0 ? <ArrowUpRightIcon className="h-3 w-3" /> : delta < 0 ? <ArrowDownRightIcon className="h-3 w-3" /> : null}
          {delta === 0 ? 'Same as before' : `${Math.abs(Math.round(delta * 100))}% ${delta > 0 ? 'up' : 'down'} on the period before`}
        </p>
      )}
      {compare && delta === null && <p className="mt-0.5 text-[11px] text-muted-foreground">Nothing in the period before</p>}
    </div>
  );
}

function ChartTooltip({ active, payload, metric }: { active?: boolean; payload?: Array<{ payload: { label: string; value: number; posts: number } }>; metric: string }) {
  if (!active || !payload?.[0]) return null;
  const point = payload[0].payload;
  return (
    <div className="rounded-lg border bg-popover px-3 py-2 text-xs shadow-md">
      <p className="font-medium">{point.label}</p>
      <p className="tabular-nums text-muted-foreground">
        {point.value.toLocaleString()} {metric.toLowerCase()} from {point.posts === 1 ? '1 post' : `${point.posts} posts`}
      </p>
    </div>
  );
}

export function SocialAnalytics() {
  const { state, now, desktop } = useSocialView();
  const { toast } = useToast();
  const zone = state.zone;
  const workspaceId = state.workspace?.id ?? '';
  const [data, setData] = useState<{ stats: PostStat[]; followers: FollowerDay[]; refreshedAt: number | null } | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [results, setResults] = useState<AccountRefresh[]>([]);
  const [account, setAccount] = useState<string>('all');
  const [range, setRange] = useState('28');
  const [custom, setCustom] = useState<{ from: string; to: string }>({ from: '', to: '' });
  const [compare, setCompare] = useState(true);
  const [metric, setMetric] = useState<Metric>('views');
  const [bucket, setBucket] = useState<Bucket | 'auto'>('auto');

  useEffect(() => {
    if (!workspaceId) return;
    let current = true;
    const read = () => void readAnalytics(workspaceId).then((value) => current && setData(value));
    read();
    const stop = onSocialChange(read);
    return () => {
      current = false;
      stop();
    };
  }, [workspaceId]);

  const refresh = async () => {
    setRefreshing(true);
    setResults([]);
    try {
      const done = await refreshAnalytics(workspaceId, zone, (result) => setResults((current) => [...current, result]));
      const failed = done.filter((result) => result.error);
      if (failed.length > 0) toast({ title: failed.length === done.length ? "The numbers couldn't be read" : 'Some accounts sent no numbers', description: failed.map((result) => result.error).join('. ') });
    } finally {
      setRefreshing(false);
    }
  };

  const { from, to } = useMemo(() => {
    if (range === 'custom' && custom.from && custom.to) {
      const read = (value: string, end: boolean) => {
        const [year, month, day] = value.split('-').map(Number);
        return fromZoned({ year, month, day: day + (end ? 1 : 0), hour: 0, minute: 0 }, zone);
      };
      return { from: read(custom.from, false), to: read(custom.to, true) };
    }
    const days = Number(range === 'custom' ? 28 : range);
    const today = zoned(now, zone);
    const end = fromZoned({ year: today.year, month: today.month, day: today.day + 1, hour: 0, minute: 0 }, zone);
    return { from: end - days * DAY, to: end };
  }, [range, custom, now, zone]);

  const stats = useMemo(() => (data?.stats ?? []).filter((stat) => account === 'all' || stat.accountId === account), [data, account]);
  const inRange = stats.filter((stat) => stat.postedAt >= from && stat.postedAt < to);
  const length = to - from;
  const nowTotals = totals(stats, from, to);
  const beforeTotals = totals(stats, from - length, from);
  const chartBucket = bucket === 'auto' ? bucketFor(from, to) : bucket;
  const points = useMemo(() => series(stats, metric, chartBucket, from, to, zone, state.settings.weekStartsOn), [stats, metric, chartBucket, from, to, zone, state.settings.weekStartsOn]);
  const ranked = useMemo(() => rankPosts(inRange).slice(0, 25), [inRange]);
  const best = useMemo(() => bestTimes(stats, zone, now), [stats, zone, now]);
  const measure = scoreLabel(stats);
  const accounts = new Map(state.accounts.map((entry) => [entry.id, entry]));

  const followersNow = useMemo(() => {
    const rows = (data?.followers ?? []).filter((row) => account === 'all' || row.accountId === account);
    const latest = new Map<string, FollowerDay>();
    for (const row of rows) if (!latest.get(row.accountId) || latest.get(row.accountId)!.date < row.date) latest.set(row.accountId, row);
    return latest.size === 0 ? null : Array.from(latest.values()).reduce((sum, row) => sum + row.followers, 0);
  }, [data, account]);

  const slots = state.workspace?.slots ?? [];
  const heat = useMemo(() => {
    const map = new Map<string, { median: number; posts: number }>();
    for (const time of best) map.set(`${time.weekday}:${time.hour}`, { median: time.median, posts: time.posts });
    const top = Math.max(1, ...best.map((time) => time.median));
    return { map, top };
  }, [best]);
  const order = state.settings.weekStartsOn === 1 ? [1, 2, 3, 4, 5, 6, 0] : [0, 1, 2, 3, 4, 5, 6];

  const hasData = (data?.stats.length ?? 0) > 0;

  return (
    <div>
      <SectionHeader
        title="Analytics"
        hint="Views, likes and comments from each network, for posts made here and in the networks' own apps. Bluesky doesn't share views with apps, so its posts count likes, replies and reposts."
        actions={
          <>
            {data?.refreshedAt && <span className="text-xs text-muted-foreground">Read {relativeTime(data.refreshedAt, now)}</span>}
            <Button size="sm" className={ACCENT_BUTTON} onClick={() => void refresh()} disabled={refreshing || state.accounts.length === 0} data-testid="social-analytics-refresh">
              {refreshing ? <Loader2Icon className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <RefreshCwIcon className="mr-1.5 h-3.5 w-3.5" />}
              {refreshing ? `Reading ${results.length + 1} of ${state.accounts.length}` : 'Refresh'}
            </Button>
          </>
        }
      />

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Select value={account} onValueChange={setAccount}>
          <SelectTrigger className="h-8 w-56 text-xs" aria-label="Account">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Every account</SelectItem>
            {state.accounts.map((entry) => (
              <SelectItem key={entry.id} value={entry.id}>
                @{entry.handle} on {NETWORKS[entry.network].name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={range} onValueChange={setRange}>
          <SelectTrigger className="h-8 w-40 text-xs" aria-label="Period">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {RANGES.map(([value, label]) => (
              <SelectItem key={value} value={value}>
                {label}
              </SelectItem>
            ))}
            <SelectItem value="custom">Pick the days</SelectItem>
          </SelectContent>
        </Select>
        {range === 'custom' && (
          <span className="flex items-center gap-1 text-xs">
            <Input type="date" value={custom.from} onChange={(event) => setCustom({ ...custom, from: event.target.value })} className="h-8 w-36 text-xs" aria-label="From" />
            to
            <Input type="date" value={custom.to} onChange={(event) => setCustom({ ...custom, to: event.target.value })} className="h-8 w-36 text-xs" aria-label="To" />
          </span>
        )}
        <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Switch checked={compare} onCheckedChange={setCompare} aria-label="Compare with the period before" />
          Compare with the period before
        </label>
      </div>

      {!hasData && (
        <div className="mb-4 flex flex-col items-center gap-2 rounded-xl border border-dashed px-6 py-12 text-center">
          <ChartColumnIcon className="h-9 w-9 text-muted-foreground" />
          <p className="text-sm font-medium">{state.accounts.length === 0 ? 'Connect an account to see its numbers' : 'Press Refresh to read your numbers'}</p>
          <p className="max-w-md text-xs text-muted-foreground">{desktop ? 'Each network sends its numbers for the last six months.' : 'In the browser only Bluesky can be read. The other networks need the desktop app.'}</p>
        </div>
      )}

      {results.some((result) => result.error) && (
        <ul className="mb-4 flex flex-col gap-1 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs">
          {results
            .filter((result) => result.error)
            .map((result) => {
              const entry = accounts.get(result.accountId);
              return (
                <li key={result.accountId}>
                  <span className="font-medium">@{entry?.handle}</span>: {result.error}
                </li>
              );
            })}
        </ul>
      )}

      {hasData && (
        <>
          <div className="grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-6">
            <Tile label="Posts" value={nowTotals.posts} before={beforeTotals.posts} compare={compare} />
            <Tile label="Views" value={nowTotals.hasViews ? nowTotals.views : null} before={beforeTotals.views} compare={compare && nowTotals.hasViews} hint="Bluesky and LinkedIn profiles don't share views with apps" />
            <Tile label="Likes" value={nowTotals.likes} before={beforeTotals.likes} compare={compare} />
            <Tile label="Comments" value={nowTotals.comments} before={beforeTotals.comments} compare={compare} />
            <Tile label="Reposts" value={nowTotals.reposts} before={beforeTotals.reposts} compare={compare} />
            <Tile label="Followers" value={followersNow} before={followersNow ?? 0} compare={false} hint="Saved each time you refresh, so the history grows from today" />
          </div>

          <section className="mt-4 rounded-xl border bg-card p-4" aria-label="Chart">
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <div className="flex rounded-lg border bg-muted/40 p-0.5" role="radiogroup" aria-label="Measure">
                {METRICS.map((entry) => (
                  <button key={entry.id} type="button" role="radio" aria-checked={metric === entry.id} onClick={() => setMetric(entry.id)} className={cn('rounded-md px-2.5 py-1 text-xs font-medium', metric === entry.id ? 'bg-background shadow-sm' : 'text-muted-foreground')}>
                    {entry.label}
                  </button>
                ))}
              </div>
              <Select value={bucket} onValueChange={(value) => setBucket(value as Bucket | 'auto')}>
                <SelectTrigger className="ml-auto h-8 w-32 text-xs" aria-label="By">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="auto">By {bucketFor(from, to)}</SelectItem>
                  <SelectItem value="hour">By hour</SelectItem>
                  <SelectItem value="day">By day</SelectItem>
                  <SelectItem value="week">By week</SelectItem>
                  <SelectItem value="month">By month</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="h-56" role="img" aria-label={`${METRICS.find((entry) => entry.id === metric)?.label} by ${chartBucket}`}>
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={points} margin={{ top: 8, right: 8, bottom: 0, left: 0 }} barCategoryGap={2}>
                  <CartesianGrid vertical={false} stroke="hsl(var(--border))" strokeOpacity={0.6} />
                  <XAxis dataKey="label" tick={{ fontSize: 11, fill: 'hsl(var(--muted-foreground))' }} tickLine={false} axisLine={{ stroke: 'hsl(var(--border))' }} minTickGap={24} />
                  <YAxis tickFormatter={(value: number) => number.format(value)} tick={{ fontSize: 11, fill: 'hsl(var(--muted-foreground))' }} tickLine={false} axisLine={false} width={44} allowDecimals={false} />
                  <Tooltip cursor={{ fill: 'hsl(var(--muted))', opacity: 0.6 }} content={<ChartTooltip metric={METRICS.find((entry) => entry.id === metric)?.label ?? ''} />} />
                  <Bar dataKey="value" fill="hsl(var(--social-accent))" radius={[4, 4, 0, 0]} maxBarSize={28} isAnimationActive={false} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </section>

          <section className="mt-4 rounded-xl border bg-card p-4" aria-label="Best times">
            <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold">Best times</h3>
                <p className="text-xs text-muted-foreground">The last six months by weekday and hour, ranked by the middle post&apos;s {measure}, so one hit doesn&apos;t decide it. Darker is better.</p>
              </div>
            </div>
            <div className="overflow-x-auto">
              <div className="grid min-w-[640px] gap-[2px]" style={{ gridTemplateColumns: `3rem repeat(24, minmax(0, 1fr))` }}>
                <span />
                {Array.from({ length: 24 }, (_, hour) => (
                  <span key={hour} className="text-center text-[10px] tabular-nums text-muted-foreground">
                    {hour % 3 === 0 ? hour : ''}
                  </span>
                ))}
                {order.map((weekday) => (
                  <React.Fragment key={weekday}>
                    <span className="self-center text-[11px] text-muted-foreground">{WEEKDAY_NAMES[weekday].slice(0, 3)}</span>
                    {Array.from({ length: 24 }, (_, hour) => {
                      const cell = heat.map.get(`${weekday}:${hour}`);
                      const share = cell ? Math.max(0.12, cell.median / heat.top) : 0;
                      const label = cell ? `${WEEKDAY_NAMES[weekday]} ${minuteLabel(hour * 60)}: ${cell.posts === 1 ? '1 post' : `${cell.posts} posts`}, middle ${number.format(cell.median)} ${measure}` : `${WEEKDAY_NAMES[weekday]} ${minuteLabel(hour * 60)}: no posts`;
                      return (
                        <span
                          key={hour}
                          className={cn('aspect-square rounded-[3px]', !cell && 'bg-muted/60')}
                          style={cell ? { background: `hsl(var(--social-accent) / ${share.toFixed(2)})` } : undefined}
                          title={label}
                          aria-label={label}
                          role="img"
                        />
                      );
                    })}
                  </React.Fragment>
                ))}
              </div>
            </div>
            {best.length > 0 && (
              <ol className="mt-4 grid gap-1.5 md:grid-cols-2">
                {best.slice(0, 6).map((time, index) => {
                  const minute = time.hour * 60;
                  const added = slots.some((slot) => slot.day === time.weekday && slot.minute === minute);
                  return (
                    <li key={`${time.weekday}-${time.hour}`} className="flex items-center gap-2 rounded-lg bg-muted/50 px-3 py-1.5 text-sm">
                      <span className="w-5 text-xs font-semibold tabular-nums text-muted-foreground">{index + 1}</span>
                      <span className="flex-1">
                        {WEEKDAY_NAMES[time.weekday]} at <span className="font-medium tabular-nums">{minuteLabel(minute)}</span>
                        <span className="ml-2 text-xs text-muted-foreground">
                          {time.posts === 1 ? '1 post' : `${time.posts} posts`}, middle {number.format(time.median)}
                        </span>
                      </span>
                      <Button size="sm" variant="outline" className="h-7 text-xs" disabled={added} onClick={() => void setSlots([...slots, { day: time.weekday, minute }])}>
                        {added ? 'In Auto-schedule' : 'Add to Auto-schedule'}
                      </Button>
                    </li>
                  );
                })}
              </ol>
            )}
          </section>

          <section className="mt-4 rounded-xl border bg-card" aria-label="Posts">
            <div className="flex items-center justify-between border-b px-4 py-3">
              <h3 className="text-sm font-semibold">Posts against your average</h3>
              <span className="text-xs text-muted-foreground">{inRange.length === 1 ? '1 post' : `${inRange.length} posts`} in the period</span>
            </div>
            {ranked.length === 0 ? (
              <p className="px-4 py-8 text-center text-sm text-muted-foreground">No posts in this period.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="text-left text-[11px] uppercase tracking-wide text-muted-foreground">
                    <tr className="border-b">
                      <th className="px-4 py-2">Post</th>
                      <th className="px-2 py-2 text-right">Views</th>
                      <th className="px-2 py-2 text-right">Likes</th>
                      <th className="px-2 py-2 text-right">Comments</th>
                      <th className="px-2 py-2 text-right">Reposts</th>
                      <th className="px-4 py-2 text-right">Against average</th>
                    </tr>
                  </thead>
                  <tbody>
                    {ranked.map(({ stat, times }) => {
                      const owner = accounts.get(stat.accountId);
                      return (
                        <tr key={stat.key} className="border-b last:border-0">
                          <td className="px-4 py-2">
                            <div className="flex items-center gap-2.5">
                              {owner ? <AccountAvatar account={owner} size={26} /> : <NetworkBadge network={stat.network} size={22} />}
                              {stat.thumb && (
                                // eslint-disable-next-line @next/next/no-img-element
                                <img src={stat.thumb} alt="" className="h-9 w-9 shrink-0 rounded object-cover ring-1 ring-border" referrerPolicy="no-referrer" />
                              )}
                              <div className="min-w-0">
                                <p className="line-clamp-1 max-w-md text-xs">{stat.text || 'No caption'}</p>
                                <p className="text-[11px] text-muted-foreground">
                                  {formatDateTime(stat.postedAt, zone)}
                                  {stat.postId && <span className="ml-1.5 rounded bg-muted px-1">Sent from here</span>}
                                </p>
                              </div>
                              {stat.url && (
                                <button type="button" onClick={() => void openExternal(stat.url!)} className="ml-auto text-muted-foreground hover:text-foreground" aria-label="Open the post">
                                  <ExternalLinkIcon className="h-3.5 w-3.5" />
                                </button>
                              )}
                            </div>
                          </td>
                          <td className="px-2 py-2 text-right tabular-nums">{stat.views === undefined ? '' : number.format(stat.views)}</td>
                          <td className="px-2 py-2 text-right tabular-nums">{number.format(stat.likes ?? 0)}</td>
                          <td className="px-2 py-2 text-right tabular-nums">{number.format(stat.comments ?? 0)}</td>
                          <td className="px-2 py-2 text-right tabular-nums">{number.format(stat.reposts ?? 0)}</td>
                          <td className="px-4 py-2 text-right">
                            <span className={cn('rounded-full px-2 py-0.5 text-[11px] font-medium tabular-nums', times >= 1.5 ? 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-300' : times < 0.6 ? 'bg-muted text-muted-foreground' : 'bg-muted/60')}>
                              {times.toFixed(1)}x
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
