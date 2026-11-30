"use client";

// Settings > Sync: whether Social stays the same on the person's computers,
// where it syncs to and when it last did, and which computer sends this
// workspace's posts (src/lib/social/sync.ts). Moving that is a handover: this
// computer asks, the other hands over at its next sync, so no post goes out
// from both. Taking over without waiting is for a computer that's gone.

import React, { useEffect, useState } from 'react';
import { CheckCircle2Icon, CircleAlertIcon, Loader2Icon, MonitorSmartphoneIcon, RefreshCwIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { useAccount } from '@/lib/account';
import { syncDevice } from '@/lib/sync/device';
import { waitingForHandover } from '@/lib/social/syncRules';
import { SYNC_STATUS_EVENT, readSyncStatus, setSocialSyncOn, signedInSomewhere, socialSyncOn, type SyncStatus } from '@/lib/social/syncState';
import { ConfirmDialog, relativeTime, useSocialView, type ConfirmRequest } from './SocialShared';

function useSyncStatus(): { status: SyncStatus; on: boolean } {
  const [value, setValue] = useState(() => ({ status: readSyncStatus(), on: socialSyncOn() }));
  useEffect(() => {
    const read = () => setValue({ status: readSyncStatus(), on: socialSyncOn() });
    read();
    window.addEventListener(SYNC_STATUS_EVENT, read);
    window.addEventListener('storage', read);
    return () => {
      window.removeEventListener(SYNC_STATUS_EVENT, read);
      window.removeEventListener('storage', read);
    };
  }, []);
  return value;
}

const sync = () => import('@/lib/social/sync');

/** Who sends this workspace's posts, as this computer sees it, and what it can do about it. */
function useSending() {
  const { state } = useSocialView();
  const { on } = useSyncStatus();
  const here = syncDevice();
  const { workspace, sender, handover } = state;
  const elsewhere = !!sender && sender.device !== here;
  // Without sync here, a request would never reach the other computer: the only way is to take over.
  const canAsk = on && signedInSomewhere();
  const notHere = state.accounts.filter((account) => !state.signedInHere.includes(account.id));
  const takeOver = (ask: (request: ConfirmRequest) => void) => {
    if (!workspace || !sender) return;
    ask({
      title: 'Send from this computer now?',
      body: `Only when ${sender.name} is gone for good. If ${sender.name} still runs and can't sync, a post could go out from both computers.${notHere.length > 0 ? ` ${notHere.map((account) => `@${account.handle}`).join(', ')} also need${notHere.length === 1 ? 's' : ''} signing in here, under Accounts.` : ''}`,
      action: 'Take over now',
      onConfirm: () => void sync().then((module) => module.takeOverSending(workspace.id)),
    });
  };
  return { workspace, sender, elsewhere, waiting: waitingForHandover(sender, handover, here), canAsk, takeOver };
}

/** Above every section while another computer sends this workspace's posts, so nobody wonders why nothing goes out here. */
export function SenderNote() {
  const { workspace, sender, elsewhere, waiting, canAsk, takeOver } = useSending();
  const [confirm, setConfirm] = useState<ConfirmRequest | null>(null);
  if (!workspace || !sender || !elsewhere) return null;
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-2 border-b bg-muted/40 px-4 py-1.5 text-xs" data-testid="social-sender-note">
      <MonitorSmartphoneIcon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
      <span className="min-w-0 flex-1">
        {waiting
          ? `Waiting for ${sender.name} to hand over the posts in ${workspace.name}. The app has to be open there.`
          : canAsk
            ? `Posts in ${workspace.name} go out from ${sender.name}, which gets your changes here at its next sync.`
            : `Posts in ${workspace.name} go out from ${sender.name}. Sync is off on this computer, so your changes here stay here.`}
      </span>
      {canAsk && !waiting ? (
        <Button size="sm" variant="ghost" className="h-6 px-2 text-xs" onClick={() => void sync().then((module) => module.sendFromHere(workspace.id))}>
          Send from this computer
        </Button>
      ) : (
        <Button size="sm" variant="ghost" className="h-6 px-2 text-xs" onClick={() => takeOver(setConfirm)}>
          Take over now
        </Button>
      )}
      <ConfirmDialog request={confirm} onClose={() => setConfirm(null)} />
    </div>
  );
}

export function SocialSync() {
  const { now } = useSocialView();
  const { session } = useAccount();
  const { status, on } = useSyncStatus();
  const { workspace, sender, elsewhere, waiting, canAsk, takeOver } = useSending();
  const [confirm, setConfirm] = useState<ConfirmRequest | null>(null);
  const place = status.place ?? (session?.provider === 'github' ? 'GitHub' : session?.provider === 'google' ? 'Google Drive' : null);
  const busy = status.state === 'syncing';

  return (
    <section className="mb-4 rounded-xl border bg-card p-4" data-testid="social-sync">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h3 className="mb-1 text-sm font-semibold">Sync</h3>
          <p className="text-xs text-muted-foreground">
            Keeps the calendar, posts, templates, the Vault and media the same on every computer you sign in on{place ? `, through ${place}` : ''}. Each computer signs in to the networks on its own: those sign-ins never leave it.
          </p>
        </div>
        <Switch
          checked={on}
          onCheckedChange={(next) => {
            setSocialSyncOn(next);
            if (next) void sync().then((module) => module.syncSocial());
          }}
          aria-label="Keep Social the same on my computers"
        />
      </div>

      {on && !session && status.place !== "the app's cloud" && (
        <p className="mt-3 rounded-lg bg-muted/50 p-3 text-xs">Sign in under Account, at the bottom of the sidebar, with Google Drive or GitHub to keep Social the same on your computers.</p>
      )}

      {on && place === 'GitHub' && (
        <p className="mt-2 text-xs text-muted-foreground">On GitHub this lives in secret gists, which anyone with a gist&apos;s link can open. Google Drive keeps it to you.</p>
      )}

      {on && status.state === 'choose' && status.owner && (
        <div className="mt-3 flex flex-col gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs dark:border-amber-900 dark:bg-amber-950/40" data-testid="social-sync-choose">
          <p>{status.message}</p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" className="h-7 text-xs" onClick={() => void sync().then((module) => module.syncWithThisAccount(status.owner!, status.who ?? 'this account'))}>
              Copy it to {status.who ?? 'this account'}
            </Button>
            <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => setSocialSyncOn(false)}>
              Keep sync off
            </Button>
          </div>
        </div>
      )}

      {on && (session || status.place) && status.state !== 'choose' && (
        <div className="mt-3 flex flex-wrap items-center gap-2 text-xs" data-testid="social-sync-status">
          {busy ? (
            <>
              <Loader2Icon className="h-3.5 w-3.5 animate-spin text-muted-foreground" />
              <span>Syncing with {place ?? 'your storage'}</span>
            </>
          ) : status.state === 'done' ? (
            <>
              <CheckCircle2Icon className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
              <span>
                Synced with {status.place ?? place} {status.at ? relativeTime(status.at, now) : ''}
              </span>
            </>
          ) : status.state === 'failed' || status.state === 'sign-in' ? (
            <>
              <CircleAlertIcon className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
              <span>{status.message}</span>
            </>
          ) : (
            <span className="text-muted-foreground">Not synced yet</span>
          )}
          <Button size="sm" variant="outline" className="ml-auto h-7 text-xs" disabled={busy} onClick={() => void sync().then((module) => module.syncSocial())}>
            <RefreshCwIcon className="mr-1 h-3.5 w-3.5" />
            Sync now
          </Button>
          {status.state === 'done' && status.message && <p className="w-full text-muted-foreground">{status.message}</p>}
        </div>
      )}

      {workspace && sender && (
        <div className="mt-3 flex flex-wrap items-center gap-3 rounded-lg bg-muted/40 p-3 text-xs" data-testid="social-sync-sender">
          <MonitorSmartphoneIcon className="h-4 w-4 shrink-0 text-muted-foreground" />
          <p className="min-w-0 flex-1">
            {waiting
              ? `You asked to send the posts in ${workspace.name} from this computer. ${sender.name} hands them over at its next sync, while the app is open there, and sends them until then.`
              : `Posts in ${workspace.name} go out from ${elsewhere ? sender.name : 'this computer'}. Only one computer sends them, so none goes out twice: keep the app open ${elsewhere ? 'there' : 'here'} when posts are due.`}
          </p>
          {elsewhere && canAsk && !waiting && (
            <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => void sync().then((module) => module.sendFromHere(workspace.id))}>
              Send from this computer
            </Button>
          )}
          {elsewhere && (waiting || !canAsk) && (
            <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => takeOver(setConfirm)}>
              Take over now
            </Button>
          )}
        </div>
      )}
      <ConfirmDialog request={confirm} onClose={() => setConfirm(null)} />
    </section>
  );
}
