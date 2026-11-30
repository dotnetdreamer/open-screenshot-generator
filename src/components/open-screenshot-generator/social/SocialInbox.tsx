"use client";

// The inbox: what the sender has to tell. Posts waiting for your approval
// come first. Then posts that didn't go out and why, posts it can't be sure
// about, sign-ins that stopped working or run out soon, and plugs that ran.
// A failed post opens on its account rows, with Retry, Check again, Post now
// and a new time; a post waiting for approval opens on Approve.

import React, { useEffect, useState } from 'react';
import { BellIcon, CircleAlertIcon, CircleCheckIcon, HourglassIcon, KeyRoundIcon, MonitorSmartphoneIcon, PlugIcon, SearchIcon, TimerIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { runStatus, type Occurrence } from '@/lib/social/status';
import { clearNotices, markNoticesRead, sendingAccountIds } from '@/lib/social/store';
import type { NoticeKind, SocialNotice, SocialPost } from '@/lib/social/types';
import { SocialPostDetails } from './SocialPostDetails';
import { AccountAvatar, SectionHeader, StatusChip, formatDateTime, formatLongDay, relativeTime, useSocialView } from './SocialShared';

const ICONS: Record<NoticeKind, { icon: React.ComponentType<{ className?: string }>; className: string }> = {
  failed: { icon: CircleAlertIcon, className: 'text-red-600 dark:text-red-400' },
  late: { icon: TimerIcon, className: 'text-red-600 dark:text-red-400' },
  unsure: { icon: SearchIcon, className: 'text-amber-600 dark:text-amber-400' },
  'sign-in': { icon: KeyRoundIcon, className: 'text-amber-600 dark:text-amber-400' },
  expiring: { icon: KeyRoundIcon, className: 'text-amber-600 dark:text-amber-400' },
  plug: { icon: PlugIcon, className: 'text-[hsl(var(--social-accent))]' },
  posted: { icon: CircleCheckIcon, className: 'text-emerald-600' },
  approval: { icon: HourglassIcon, className: 'text-violet-600 dark:text-violet-400' },
  sync: { icon: MonitorSmartphoneIcon, className: 'text-muted-foreground' },
};

export function SocialInbox() {
  const { state, now, goTo } = useSocialView();
  const [details, setDetails] = useState<Occurrence | null>(null);
  // What was unread when the inbox opened stays marked for this visit.
  const [fresh] = useState(() => new Set(state.notices.filter((notice) => !notice.read).map((notice) => notice.id)));

  useEffect(() => {
    if (fresh.size === 0) return;
    const timer = setTimeout(() => void markNoticesRead(Array.from(fresh)), 1500);
    return () => clearTimeout(timer);
  }, [fresh]);

  const open = (notice: SocialNotice) => {
    if (notice.kind === 'sign-in' || notice.kind === 'expiring') {
      goTo('accounts');
      return;
    }
    const post = state.posts.find((entry) => entry.id === notice.postId);
    if (!post) return;
    const at = notice.runAt ?? post.at;
    if (at === null || at === undefined) return;
    openPost(post, at);
  };

  const openPost = (post: SocialPost, at: number) => {
    const run = { at, skipped: false, paused: false };
    const deliveries = state.deliveries.filter((delivery) => delivery.postId === post.id);
    setDetails({ post, run, status: runStatus(post, run, deliveries, sendingAccountIds(post, state), now) });
  };

  // Posts waiting for an OK, soonest first; one with no time yet goes last.
  const waiting = state.posts
    .filter((post) => post.approval?.status === 'waiting')
    .sort((a, b) => (a.at ?? Infinity) - (b.at ?? Infinity));

  const groups: Array<{ key: string; at: number; notices: SocialNotice[] }> = [];
  for (const notice of state.notices) {
    const key = new Date(notice.createdAt).toDateString();
    const last = groups[groups.length - 1];
    if (last && last.key === key) last.notices.push(notice);
    else groups.push({ key, at: notice.createdAt, notices: [notice] });
  }

  return (
    <div className="max-w-3xl">
      <SectionHeader
        title="Inbox"
        hint="What happened to your posts while you were away: anything that didn't go out, and what to do about it."
        actions={
          state.notices.length > 0 && (
            <>
              <Button size="sm" variant="outline" onClick={() => void markNoticesRead()}>
                Mark all as read
              </Button>
              <Button size="sm" variant="ghost" onClick={() => void clearNotices()}>
                Clear
              </Button>
            </>
          )
        }
      />
      {waiting.length > 0 && (
        <section aria-label="Waiting for your approval" className="mb-6" data-testid="social-waiting-approval">
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Waiting for your approval</h3>
          <ul className="flex flex-col gap-2">
            {waiting.map((post) => (
              <li key={post.id}>
                <button
                  type="button"
                  onClick={() => openPost(post, post.at ?? now)}
                  className="flex w-full items-start gap-3 rounded-xl border border-violet-500/30 bg-violet-500/5 p-3 text-left transition hover:shadow-md"
                >
                  <HourglassIcon className="mt-0.5 h-4 w-4 shrink-0 text-violet-600 dark:text-violet-400" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{post.caption.trim() || 'A post with no caption'}</p>
                    <p className="mt-0.5 text-xs text-muted-foreground">{post.at !== null ? `Meant for ${formatDateTime(post.at, state.zone)}` : 'No time yet'}</p>
                  </div>
                  <StatusChip status="approval" />
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {state.notices.length === 0 ? (
        waiting.length === 0 && (
          <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed px-6 py-14 text-center">
            <BellIcon className="h-9 w-9 text-muted-foreground" />
            <p className="text-sm font-medium">Nothing to report</p>
            <p className="max-w-md text-xs text-muted-foreground">When a post doesn&apos;t go out, a sign-in runs out, a plug runs or a post waits for your approval, it shows up here and on the Social button.</p>
          </div>
        )
      ) : (
        <div className="flex flex-col gap-5">
          {groups.map((group) => (
            <section key={group.key} aria-label={formatLongDay(group.at, state.zone)}>
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{formatLongDay(group.at, state.zone)}</h3>
              <ul className="flex flex-col gap-2">
                {group.notices.map((notice) => {
                  const style = ICONS[notice.kind];
                  const Icon = style.icon;
                  const account = state.accounts.find((entry) => entry.id === notice.accountId);
                  const clickable = notice.kind === 'sign-in' || notice.kind === 'expiring' || (notice.postId && state.posts.some((post) => post.id === notice.postId));
                  return (
                    <li key={notice.id}>
                      <button
                        type="button"
                        disabled={!clickable}
                        onClick={() => open(notice)}
                        className={cn('flex w-full items-start gap-3 rounded-xl border bg-card p-3 text-left transition', clickable && 'hover:shadow-md', fresh.has(notice.id) && 'border-[hsl(var(--social-accent))]/50 bg-[hsl(var(--social-accent))]/5')}
                      >
                        <Icon className={cn('mt-0.5 h-4 w-4 shrink-0', style.className)} />
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-medium">{notice.title}</p>
                          <p className="mt-0.5 text-xs text-muted-foreground">{notice.body}</p>
                          {notice.runAt !== undefined && <p className="mt-1 text-[11px] text-muted-foreground">Planned for {formatDateTime(notice.runAt, state.zone)}</p>}
                        </div>
                        {account && <AccountAvatar account={account} size={26} />}
                        <span className="shrink-0 text-[11px] text-muted-foreground">{relativeTime(notice.createdAt, now)}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </div>
      )}
      {details && <SocialPostDetails occurrence={details} onClose={() => setDetails(null)} />}
    </div>
  );
}
