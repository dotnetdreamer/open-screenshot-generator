"use client";

// One run of a post: what happened on each account, and what can be done
// about it. Failed runs get Retry (or Post now and a new time once they're
// more than a day late); runs the app can't be sure about get Check again,
// which looks on the network before anything is sent a second time. A
// repeating post's run can be skipped, and the series paused, resumed or
// ended from here.

import React, { useState } from 'react';
import { CopyIcon, ExternalLinkIcon, HourglassIcon, Loader2Icon, PauseIcon, PencilIcon, PlayIcon, RefreshCwIcon, SearchIcon, SkipForwardIcon, SquareIcon, Trash2Icon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { useToast } from '@/hooks/use-toast';
import { openExternal } from '@/lib/desktop';
import { NETWORKS } from '@/lib/social/networks';
import { LATE_LIMIT, describeRepeat } from '@/lib/social/schedule';
import { checkDelivery, retryDelivery } from '@/lib/social/sender';
import { syncDevice } from '@/lib/sync/device';
import { runStatus, type Occurrence } from '@/lib/social/status';
import { approvedWithoutTime, describeApprovalEvent } from '@/lib/social/approval';
import { approve, askApproval, deletePost, duplicatePost, endSeries, pauseSeries, resumeSeries, sendBack, sendingAccountIds, skipRun, unskipRun, withdrawApproval } from '@/lib/social/store';
import { fromZoned, zoned } from '@/lib/social/tz';
import type { Delivery, SocialPost } from '@/lib/social/types';
import { asSent, captionFor, checkAgainBlocker, mediaFor } from '@/lib/social/validate';
import { ACCENT_BUTTON, AccountAvatar, ConfirmDialog, SocialTextarea as Textarea, StatusChip, formatDateTime, formatLongDay, formatTime, relativeTime, useSocialView, type ConfirmRequest } from './SocialShared';

function toInputs(at: number, zone: string): { date: string; time: string } {
  const wall = zoned(at, zone);
  const pad = (value: number) => String(value).padStart(2, '0');
  return { date: `${wall.year}-${pad(wall.month)}-${pad(wall.day)}`, time: `${pad(wall.hour)}:${pad(wall.minute)}` };
}

function fromInputs(date: string, time: string, zone: string): number | null {
  const [year, month, day] = date.split('-').map(Number);
  const [hour, minute] = time.split(':').map(Number);
  if (!year || !month || !day || Number.isNaN(hour) || Number.isNaN(minute)) return null;
  return fromZoned({ year, month, day, hour, minute }, zone);
}

export function SocialPostDetails({ occurrence, onClose }: { occurrence: Occurrence; onClose: () => void }) {
  const { state, now, openComposer } = useSocialView();
  const { toast } = useToast();
  const zone = state.zone;
  // The live post and run status: the occurrence was taken when the dialog opened.
  const post = state.posts.find((entry) => entry.id === occurrence.post.id) ?? occurrence.post;
  const run = occurrence.run;
  const deliveries = state.deliveries.filter((delivery) => delivery.postId === post.id && delivery.runAt === run.at);
  const sending = sendingAccountIds(post, state);
  // The run's status as it is now, not as it was when the dialog opened.
  const status = runStatus(post, run, deliveries, sending, now);
  const [busy, setBusy] = useState<string | null>(null);
  const [newTime, setNewTime] = useState<{ id: string; date: string; time: string } | null>(null);
  const [confirm, setConfirm] = useState<ConfirmRequest | null>(null);
  const late = now - run.at > LATE_LIMIT;
  const sentAny = deliveries.length > 0;
  // With sync, only the computer that sends this workspace's posts works on its sends (src/lib/social/sync.ts).
  const sender = state.sender && state.sender.device !== syncDevice() ? state.sender : null;

  const act = async (key: string, work: () => Promise<unknown>) => {
    setBusy(key);
    try {
      await work();
    } catch (error) {
      toast({ title: "That didn't work", description: error instanceof Error ? error.message : 'Try again' });
    } finally {
      setBusy(null);
    }
  };

  const accountRow = (accountId: string) => {
    const account = state.accounts.find((entry) => entry.id === accountId);
    const delivery: Delivery | undefined = deliveries.find((entry) => entry.accountId === accountId);
    if (!account) return null;
    const network = NETWORKS[account.network];
    let line: React.ReactNode = run.at > now ? `Goes out ${relativeTime(run.at, now)}${sender ? ` from ${sender.name}` : ''}` : late ? 'Not sent: the app wasn\'t open in time' : sender ? `Waiting for ${sender.name} to send it` : 'Waiting to be sent';
    if (post.approval) line = post.approval.status === 'changes' ? 'Waits for the changes, then for approval' : 'Waits for approval';
    if (delivery?.status === 'posted') line = `Posted ${delivery.postedAt ? relativeTime(delivery.postedAt, now) : ''}`.trim();
    if (delivery?.status === 'sending') line = 'Sending now';
    if (delivery?.status === 'retrying') line = `Trying again ${delivery.nextTryAt ? relativeTime(delivery.nextTryAt, now) : 'soon'}. ${delivery.error ?? ''}`;
    if (delivery?.status === 'failed' || delivery?.status === 'unsure') line = delivery.error ?? "Didn't go out";
    const canRetry = !sender && delivery && (delivery.status === 'failed' || delivery.status === 'retrying');
    const lateNow = delivery && now - delivery.runAt > LATE_LIMIT;
    // A search can't find every post (no words, a story, a TikTok inbox upload): then the person looks instead.
    const kinds = mediaFor(post, account.network).flatMap((item) => {
      const row = state.media.find((entry) => entry.id === item.mediaId);
      return row ? [row.kind] : [];
    });
    const unsearchable = delivery?.status === 'unsure' ? checkAgainBlocker(asSent(post, account.network, delivery.sent), account.network, kinds, !!delivery.pendingRef, account.details.auth === 'browser') : null;
    return (
      <div key={accountId} className="flex flex-col gap-2 rounded-lg border p-3" data-testid="social-delivery">
        <div className="flex items-start gap-3">
          <AccountAvatar account={account} size={32} />
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium">
              @{account.handle} <span className="font-normal text-muted-foreground">on {network.name}</span>
            </p>
            <p className={`mt-0.5 text-xs ${delivery?.status === 'failed' || delivery?.status === 'unsure' ? 'text-red-600 dark:text-red-400' : 'text-muted-foreground'}`}>{line}</p>
          </div>
          {delivery?.url && (
            <Button size="sm" variant="outline" className="h-7 shrink-0 text-xs" onClick={() => void openExternal(delivery.url!)}>
              <ExternalLinkIcon className="mr-1 h-3 w-3" />
              View on {network.name}
            </Button>
          )}
        </div>
        {sender && delivery && (delivery.status === 'failed' || delivery.status === 'retrying' || delivery.status === 'unsure') && (
          <p className="pl-11 text-xs text-muted-foreground" data-testid="social-delivery-elsewhere">
            Retry and Check again are on {sender.name}, which sends the posts in this workspace
          </p>
        )}
        {delivery?.status === 'unsure' && !sender && (
          <div className="flex flex-wrap items-center gap-2 pl-11">
            {unsearchable ? (
              <p className="w-full text-xs text-muted-foreground" data-testid="social-check-blocked">
                {unsearchable}. Look on {network.name} yourself before you post it again.
              </p>
            ) : (
              <Button
                size="sm"
                variant="outline"
                className="h-7 text-xs"
                disabled={busy !== null}
                onClick={() =>
                  void act(`check-${delivery.id}`, async () => {
                    const answer = await checkDelivery(delivery.id);
                    const said: Record<typeof answer, { title: string; description: string }> = {
                      posted: { title: `Found on ${network.name}`, description: 'The post went out after all.' },
                      'not-found': { title: `Not on ${network.name}`, description: 'Post it now to send it.' },
                      pending: { title: `${network.name} is still working on it`, description: 'Check again in a few minutes.' },
                      'not-listed': { title: `${network.name} doesn't list it yet`, description: `A new video shows up once ${network.name} has finished with it. Look in the ${network.name} app before you post it again.` },
                      unknown: { title: `${network.name} can't be checked from here`, description: `Look on ${network.name} yourself, then post it again if it isn't there.` },
                    };
                    toast(said[answer]);
                  })
                }
              >
                {busy === `check-${delivery.id}` ? <Loader2Icon className="mr-1 h-3 w-3 animate-spin" /> : <SearchIcon className="mr-1 h-3 w-3" />}
                Check again
              </Button>
            )}
            <Button size="sm" variant="ghost" className="h-7 text-xs" disabled={busy !== null} onClick={() => void act(`now-${delivery.id}`, () => retryDelivery(delivery.id))}>
              It isn&apos;t there, post it now
            </Button>
          </div>
        )}
        {canRetry && (
          <div className="flex flex-wrap items-center gap-2 pl-11">
            <Button size="sm" variant="outline" className="h-7 text-xs" disabled={busy !== null} onClick={() => void act(`retry-${delivery.id}`, () => retryDelivery(delivery.id))}>
              <RefreshCwIcon className="mr-1 h-3 w-3" />
              {lateNow ? 'Post now' : 'Retry'}
            </Button>
            {newTime?.id === delivery.id ? (
              <span className="flex items-center gap-1">
                <Input type="date" className="h-7 w-36 text-xs" value={newTime.date} onChange={(event) => setNewTime({ ...newTime, date: event.target.value })} aria-label="New day" />
                <Input type="time" className="h-7 w-24 text-xs" value={newTime.time} onChange={(event) => setNewTime({ ...newTime, time: event.target.value })} aria-label="New time" />
                <Button
                  size="sm"
                  className="h-7 text-xs"
                  onClick={() => {
                    const at = fromInputs(newTime.date, newTime.time, zone);
                    if (!at || at < Date.now()) {
                      toast({ title: 'Pick a time in the future' });
                      return;
                    }
                    setNewTime(null);
                    void act(`at-${delivery.id}`, () => retryDelivery(delivery.id, at));
                  }}
                >
                  Send then
                </Button>
              </span>
            ) : (
              <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => setNewTime({ id: delivery.id, ...toInputs(Date.now() + 60 * 60_000, zone) })}>
                Pick a new time
              </Button>
            )}
          </div>
        )}
        {delivery?.followUps && delivery.followUps.length > 0 && (
          <ol className="ml-11 flex flex-col gap-1 border-l pl-3 text-xs">
            {delivery.followUps.map((followUp, index) => (
              <li key={index} className="flex items-center gap-2">
                <span className="text-muted-foreground">Follow-up {index + 1}</span>
                <span className={followUp.status === 'failed' ? 'text-red-600 dark:text-red-400' : followUp.status === 'posted' ? 'text-emerald-700 dark:text-emerald-400' : 'text-muted-foreground'}>
                  {followUp.status === 'posted' ? 'Posted' : followUp.status === 'sending' ? 'Sending now' : followUp.status === 'failed' ? (followUp.error ?? 'Failed') : followUp.status === 'skipped' ? (followUp.error ? `Skipped: ${followUp.error.toLowerCase()}` : 'Skipped') : `Goes out ${relativeTime(followUp.dueAt, now)}`}
                </span>
              </li>
            ))}
          </ol>
        )}
        {delivery?.plug && (
          <p className="ml-11 text-xs text-muted-foreground">
            Plug:{' '}
            {delivery.plug.status === 'done'
              ? `ran at ${delivery.plug.likes ?? 0} likes`
              : delivery.plug.status === 'not-reached'
                ? delivery.plug.error
                  ? `didn't run. ${delivery.plug.error}`
                  : "didn't run, the post stayed under the likes it needed"
                : delivery.plug.status === 'failed'
                  ? (delivery.plug.error ?? "couldn't run")
                  : delivery.plug.status === 'sending'
                    ? 'running now'
                    : `waiting, checked ${delivery.plug.checks.length} of 3 times`}
          </p>
        )}
      </div>
    );
  };

  const firstNetwork = state.accounts.find((account) => post.accountIds.includes(account.id))?.network ?? 'instagram';
  const media = post.media.map((entry) => state.media.find((row) => row.id === entry.mediaId)).filter((row): row is NonNullable<typeof row> => !!row);
  const series = !!post.repeat;
  const accountsShown = Array.from(new Set([...sending, ...deliveries.map((delivery) => delivery.accountId)]));

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto" data-testid="social-post-details">
        <DialogHeader>
          <DialogTitle className="flex flex-wrap items-center gap-2">
            {formatLongDay(run.at, zone)}, {formatTime(run.at, zone)}
            <StatusChip status={status} />
          </DialogTitle>
          <DialogDescription>
            {series ? `${describeRepeat(post.repeat!)}${post.repeat!.paused ? ', paused' : ''}. ` : ''}
            {post.kind === 'story' ? 'A story.' : ''} Planned in {post.timeZone.replace(/_/g, ' ')} time.
          </DialogDescription>
        </DialogHeader>

        <div className="flex gap-3 rounded-lg bg-muted/40 p-3">
          {media.slice(0, 4).map((row) =>
            row.thumb ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img key={row.id} src={row.thumb} alt="" className="h-16 w-16 shrink-0 rounded-md object-cover ring-1 ring-border" />
            ) : null
          )}
          <p className="line-clamp-5 min-w-0 flex-1 whitespace-pre-line text-sm">{post.kind === 'story' ? 'Stories go out without a caption.' : captionFor(post, firstNetwork) || <span className="text-muted-foreground">No caption</span>}</p>
        </div>

        <ApprovalPanel post={post} />

        <div className="flex flex-col gap-2">{accountsShown.map(accountRow)}</div>
        {accountsShown.length === 0 && <p className="text-sm text-muted-foreground">This post has no accounts that can take it. Edit the post to pick some.</p>}

        <DialogFooter className="flex-wrap gap-2 sm:justify-between">
          <div className="flex flex-wrap gap-2">
            {series && status !== 'posted' && status !== 'partly' && !run.skipped && (
              <Button size="sm" variant="outline" onClick={() => void act('skip', async () => { await skipRun(post.id, run.at); onClose(); })}>
                <SkipForwardIcon className="mr-1.5 h-3.5 w-3.5" />
                Skip this one
              </Button>
            )}
            {series && run.skipped && !run.paused && (
              <Button size="sm" variant="outline" onClick={() => void act('unskip', () => unskipRun(post.id, run.at))}>
                Don&apos;t skip
              </Button>
            )}
            {series && !post.repeat!.paused && (
              <Button size="sm" variant="outline" onClick={() => void act('pause', () => pauseSeries(post.id))}>
                <PauseIcon className="mr-1.5 h-3.5 w-3.5" />
                Pause the series
              </Button>
            )}
            {series && post.repeat!.paused && (
              <Button size="sm" variant="outline" onClick={() => void act('resume', () => resumeSeries(post.id))}>
                <PlayIcon className="mr-1.5 h-3.5 w-3.5" />
                Resume
              </Button>
            )}
            {series && !post.repeat!.endedAt && (
              <Button size="sm" variant="ghost" onClick={() => void act('end', async () => { await endSeries(post.id); onClose(); })} title="No more runs from now on. Runs that already went out stay on the networks">
                <SquareIcon className="mr-1.5 h-3.5 w-3.5" />
                End the series
              </Button>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="ghost"
              className="text-red-600 hover:text-red-700 dark:text-red-400"
              onClick={() =>
                setConfirm({
                  title: series ? 'Delete the whole series?' : 'Delete this post?',
                  body: series
                    ? 'Every run comes off the calendar. Posts that already went out stay on the networks.'
                    : sentAny
                      ? 'The post comes off the calendar. It stays on the networks it went to.'
                      : "The post comes off the calendar and won't go out.",
                  action: 'Delete',
                  destructive: true,
                  onConfirm: () =>
                    void act('delete', async () => {
                      await deletePost(post.id);
                      onClose();
                    }),
                })
              }
            >
              <Trash2Icon className="mr-1.5 h-3.5 w-3.5" />
              {series ? 'Delete the series' : 'Delete'}
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() =>
                void act('again', async () => {
                  const copy = await duplicatePost(post.id);
                  onClose();
                  if (copy) openComposer({ post: copy });
                })
              }
              title="A copy with every setting kept, to send again"
            >
              <CopyIcon className="mr-1.5 h-3.5 w-3.5" />
              Post again
            </Button>
            {(series || !sentAny) && (
              <Button className={ACCENT_BUTTON}
                size="sm"
                onClick={() => {
                  onClose();
                  openComposer({ post });
                }}
              >
                <PencilIcon className="mr-1.5 h-3.5 w-3.5" />
                {series ? 'Edit the series' : 'Edit'}
              </Button>
            )}
          </div>
        </DialogFooter>
        <p className="text-[11px] text-muted-foreground">Last change {formatDateTime(post.updatedAt, zone)}</p>
        <ConfirmDialog request={confirm} onClose={() => setConfirm(null)} />
      </DialogContent>
    </Dialog>
  );
}

/**
 * Approval for one post: what it waits for, the buttons to decide, and who
 * asked and decided when. Only shown for a post that has been asked about.
 */
function ApprovalPanel({ post }: { post: SocialPost }) {
  const { state, now } = useSocialView();
  const { toast } = useToast();
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const log = post.approvalLog ?? [];
  if (!post.approval && log.length === 0) return null;

  const act = async (work: () => Promise<void>) => {
    setBusy(true);
    try {
      await work();
    } catch (error) {
      console.error('Social: approval failed', error);
      toast({ title: "That didn't work", description: error instanceof Error ? error.message : 'Try again.' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-label="Approval" className="rounded-lg border border-violet-500/30 bg-violet-500/5 p-3" data-testid="social-approval">
      <p className="flex items-start gap-2 text-sm font-medium">
        <HourglassIcon className="mt-0.5 h-4 w-4 shrink-0 text-violet-600 dark:text-violet-400" />
        {post.approval?.status === 'waiting'
          ? "This post waits for approval. Nothing goes out until it's approved."
          : post.approval?.status === 'changes'
            ? `Changes requested${post.approval.note ? `: ${post.approval.note}` : ''}`
            : approvedWithoutTime(post)
              ? 'Approved. Its time passed while it waited, so give it a new time to send it.'
              : 'Approved.'}
      </p>
      {post.approval?.status === 'waiting' &&
        (note === null ? (
          <div className="mt-2 flex flex-wrap gap-2 pl-6">
            <Button
              size="sm"
              className={ACCENT_BUTTON}
              disabled={busy}
              onClick={() =>
                void act(async () => {
                  const scheduled = await approve(post.id);
                  toast(
                    scheduled
                      ? { title: 'Approved', description: post.repeat ? 'Its runs go out at their times.' : `It goes out ${post.at !== null ? formatDateTime(post.at, state.zone) : 'at its time'}.` }
                      : { title: 'Approved', description: 'Its time passed while it waited. Give it a new time to send it.' }
                  );
                })
              }
            >
              Approve
            </Button>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => setNote('')}>
              Ask for changes
            </Button>
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => void act(() => withdrawApproval(post.id))}>
              Stop asking
            </Button>
          </div>
        ) : (
          <div className="mt-2 flex flex-col gap-2 pl-6">
            <Textarea value={note} onChange={(event) => setNote(event.target.value)} rows={3} placeholder="What should change" aria-label="What should change" className="text-sm" autoFocus />
            <div className="flex gap-2">
              <Button size="sm" className={ACCENT_BUTTON} disabled={busy} onClick={() => void act(async () => { await sendBack(post.id, note); setNote(null); })}>
                Send back
              </Button>
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => setNote(null)}>
                Cancel
              </Button>
            </div>
          </div>
        ))}
      {post.approval?.status === 'changes' && (
        <div className="mt-2 flex flex-wrap gap-2 pl-6">
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void act(async () => void (await askApproval(post, 'you')))}>
            Ask again
          </Button>
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => void act(() => withdrawApproval(post.id))}>
            Stop asking
          </Button>
        </div>
      )}
      {log.length > 0 && (
        <ol className="mt-3 flex flex-col gap-1 border-t border-violet-500/20 pt-2 pl-6 text-xs text-muted-foreground" aria-label="Approval history">
          {log
            .slice()
            .reverse()
            .map((event, index) => (
              <li key={`${event.at}-${index}`}>
                {describeApprovalEvent(event)}, {relativeTime(event.at, now)}
              </li>
            ))}
        </ol>
      )}
    </section>
  );
}
