"use client";

// Plugs: when a post on X or Bluesky reaches the likes you set, the app
// reposts it or replies under it with a link, such as your app's store page.
// It looks 6, 12 and 18 hours after the post goes out, runs once per post,
// and only for posts sent after the plug was made. The switch on each card
// turns a plug off until it's turned back on.

import React, { useMemo, useState } from 'react';
import { PencilIcon, PlugIcon, PlusIcon, Repeat2Icon, ReplyIcon, Trash2Icon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { SocialTextarea as Textarea } from './SocialShared';
import { cn } from '@/lib/utils';
import { countText } from '@/lib/social/counting';
import { NETWORKS } from '@/lib/social/networks';
import { deletePlug, savePlug } from '@/lib/social/store';
import type { Plug, SocialAccount } from '@/lib/social/types';
import { Gated } from '../growth/GrowthShared';
import { ACCENT_BUTTON, AccountAvatar, ConfirmDialog, SectionHeader, relativeTime, useSocialView, type ConfirmRequest } from './SocialShared';

function PlugEditor({ plug, accounts, onClose }: { plug: Plug | null; accounts: SocialAccount[]; onClose: () => void }) {
  const [accountId, setAccountId] = useState(plug?.accountId ?? accounts[0]?.id ?? '');
  const [likes, setLikes] = useState(plug?.likes ?? 50);
  const [action, setAction] = useState<Plug['action']>(plug?.action ?? 'reply');
  const [text, setText] = useState(plug?.text ?? '');
  const [error, setError] = useState<string | null>(null);
  const account = accounts.find((entry) => entry.id === accountId);
  const rules = account ? NETWORKS[account.network] : null;
  const limit = rules?.followUps?.limit ?? 280;
  const used = rules ? countText(text, rules.count) : text.length;
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{plug ? 'Change plug' : 'New plug'}</DialogTitle>
          <DialogDescription>Runs once on each post that takes off, from the posts sent after you save it.</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-1.5">
          <Label className="text-xs">Account</Label>
          <div className="flex flex-wrap gap-1.5">
            {accounts.map((entry) => (
              <button key={entry.id} type="button" onClick={() => setAccountId(entry.id)} className={cn('flex items-center gap-1.5 rounded-full border py-0.5 pl-0.5 pr-2.5 text-xs', accountId === entry.id ? 'border-[hsl(var(--social-accent))] bg-[hsl(var(--social-accent))]/10 font-medium' : 'text-muted-foreground')} aria-pressed={accountId === entry.id}>
                <AccountAvatar account={entry} size={22} />@{entry.handle}
              </button>
            ))}
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Label htmlFor="plug-likes" className="text-sm">
            When a post reaches
          </Label>
          <Input id="plug-likes" type="number" min={1} value={likes} onChange={(event) => setLikes(Math.max(1, Number(event.target.value) || 1))} className="h-8 w-24" />
          <span className="text-sm">likes</span>
        </div>
        <div className="grid grid-cols-2 gap-2">
          {(
            [
              ['reply', 'Reply with a link', ReplyIcon],
              ['repost', 'Repost it', Repeat2Icon],
            ] as Array<[Plug['action'], string, React.ComponentType<{ className?: string }>]>
          ).map(([value, label, Icon]) => (
            <button key={value} type="button" onClick={() => setAction(value)} className={cn('flex items-center gap-2 rounded-lg border p-2.5 text-left text-sm', action === value ? 'border-[hsl(var(--social-accent))] bg-[hsl(var(--social-accent))]/5 font-medium' : 'hover:bg-muted')} aria-pressed={action === value}>
              <Icon className="h-4 w-4" />
              {label}
            </button>
          ))}
        </div>
        {action === 'reply' && (
          <div className="flex flex-col gap-1">
            <Textarea value={text} onChange={(event) => setText(event.target.value)} rows={3} placeholder="Glad you like it. The app is on the App Store: https://" />
            <p className={cn('text-right text-[11px] tabular-nums', used > limit ? 'text-red-600' : 'text-muted-foreground')}>
              {used} / {limit}
            </p>
          </div>
        )}
        {account?.network === 'x' && <p className="text-[11px] text-muted-foreground">On X, each repost and reply counts as a post on your X plan.</p>}
        {error && <p className="text-xs text-red-600">{error}</p>}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button className={ACCENT_BUTTON}
            disabled={!account || (action === 'reply' && (!text.trim() || used > limit))}
            onClick={() =>
              void savePlug({ id: plug?.id, createdAt: plug?.createdAt, accountId, likes, action, text: action === 'reply' ? text : '', on: plug?.on ?? true })
                .then(onClose)
                .catch((reason: unknown) => setError(reason instanceof Error ? reason.message : "The plug wasn't saved"))
            }
          >
            Save plug
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function SocialPlugs() {
  const { state, now } = useSocialView();
  const [editing, setEditing] = useState<Plug | 'new' | null>(null);
  const [confirm, setConfirm] = useState<ConfirmRequest | null>(null);
  const eligible = state.accounts.filter((account) => NETWORKS[account.network].plugs);
  const runs = useMemo(() => state.deliveries.filter((delivery) => delivery.plug).sort((a, b) => (b.postedAt ?? 0) - (a.postedAt ?? 0)), [state.deliveries]);
  return (
    <div>
      <SectionHeader
        title="Plugs"
        hint="When a post on X or Bluesky reaches the likes you set, repost it or reply under it with a link. The app looks 6, 12 and 18 hours after the post goes out, while it's open."
        actions={
          <Gated reason={eligible.length === 0 ? 'Connect an X or Bluesky account first' : null}>
            <Button size="sm" className={ACCENT_BUTTON} onClick={() => setEditing('new')}>
              <PlusIcon className="mr-1.5 h-4 w-4" />
              New plug
            </Button>
          </Gated>
        }
      />
      {state.plugs.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed px-6 py-14 text-center">
          <PlugIcon className="h-9 w-9 text-muted-foreground" />
          <p className="text-sm font-medium">No plugs yet</p>
          <p className="max-w-md text-xs text-muted-foreground">A plug turns a post that takes off into downloads: reply with your app&apos;s store link once people start liking it.</p>
        </div>
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {state.plugs.map((plug) => {
            const account = state.accounts.find((entry) => entry.id === plug.accountId);
            const done = runs.filter((delivery) => delivery.plug?.plugId === plug.id && delivery.plug.status === 'done').length;
            return (
              <div key={plug.id} className={cn('rounded-xl border bg-card p-4 shadow-sm', !plug.on && 'opacity-70')}>
                <div className="flex items-start gap-3">
                  {account && <AccountAvatar account={account} size={32} />}
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium">
                      At {plug.likes.toLocaleString()} likes, {plug.action === 'repost' ? 'repost it' : 'reply with a link'}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      @{account?.handle ?? 'gone'} · ran on {done === 1 ? '1 post' : `${done} posts`}
                    </p>
                  </div>
                  <Switch checked={plug.on} onCheckedChange={(on) => void savePlug({ ...plug, on })} aria-label={plug.on ? 'Turn the plug off' : 'Turn the plug on'} />
                </div>
                {plug.action === 'reply' && <p className="mt-2 line-clamp-3 rounded-lg bg-muted/50 p-2 text-xs">{plug.text}</p>}
                <div className="mt-3 flex justify-end gap-1">
                  <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => setEditing(plug)}>
                    <PencilIcon className="mr-1 h-3.5 w-3.5" />
                    Change
                  </Button>
                  <Button size="sm" variant="ghost" className="h-7 text-xs text-muted-foreground hover:text-red-600" onClick={() => setConfirm({ title: 'Delete this plug?', body: "Posts it already ran on stay as they are. It won't run on new ones.", action: 'Delete', destructive: true, onConfirm: () => void deletePlug(plug.id) })}>
                    <Trash2Icon className="mr-1 h-3.5 w-3.5" />
                    Delete
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      )}
      {runs.length > 0 && (
        <section className="mt-6" aria-label="What the plugs did">
          <h3 className="mb-2 text-sm font-semibold">What the plugs did</h3>
          <ul className="flex flex-col divide-y rounded-xl border bg-card">
            {runs.slice(0, 30).map((delivery) => {
              const account = state.accounts.find((entry) => entry.id === delivery.accountId);
              const plug = delivery.plug!;
              return (
                <li key={delivery.id} className="flex items-center gap-3 px-4 py-2 text-xs">
                  {account && <AccountAvatar account={account} size={22} />}
                  <span className="flex-1">
                    {plug.status === 'done' ? `Ran at ${plug.likes ?? 0} likes` : plug.status === 'not-reached' ? `Didn't run: ${plug.likes ?? 0} likes after 18 hours` : plug.status === 'failed' ? (plug.error ?? "Couldn't run") : `Waiting, looked ${plug.checks.length} of 3 times`}
                  </span>
                  <span className="text-muted-foreground">{delivery.postedAt ? relativeTime(delivery.postedAt, now) : ''}</span>
                </li>
              );
            })}
          </ul>
        </section>
      )}
      {editing && <PlugEditor plug={editing === 'new' ? null : editing} accounts={eligible} onClose={() => setEditing(null)} />}
      <ConfirmDialog request={confirm} onClose={() => setConfirm(null)} />
    </div>
  );
}
