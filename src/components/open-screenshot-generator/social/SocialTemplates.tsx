"use client";

// Templates: posts used again and again (where they go, the captions, each
// network's settings, follow-ups and a time), without the media, since each
// post brings its own. The Vault: whole captions, hashtag sets and snippets
// such as a call to action, put into any caption from the Vault button above
// it, with a warning when one is too long or has too many hashtags for a
// network in the post.

import React, { useMemo, useState } from 'react';
import { CopyIcon, HashIcon, LayersIcon, PencilIcon, PlusIcon, QuoteIcon, StickyNoteIcon, Trash2Icon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { SocialTextarea as Textarea } from './SocialShared';
import { useToast } from '@/hooks/use-toast';
import { cn } from '@/lib/utils';
import { countText, findHashtags } from '@/lib/social/counting';
import { newId } from '@/lib/social/db';
import { NETWORKS } from '@/lib/social/networks';
import { describeRepeat } from '@/lib/social/schedule';
import { deleteTemplate, deleteVaultItem, saveTemplate, saveVaultItem } from '@/lib/social/store';
import type { NetworkId, PostTemplate, VaultItem, VaultKind } from '@/lib/social/types';
import { WEEKDAY_NAMES } from '@/lib/social/insights';
import { ACCENT_BUTTON, AccountAvatar, ConfirmDialog, NetworkBadge, SectionHeader, minuteLabel, useSocialView, type ConfirmRequest } from './SocialShared';

const KINDS: Array<{ id: VaultKind; label: string; plural: string; icon: React.ComponentType<{ className?: string }>; hint: string }> = [
  { id: 'caption', label: 'Caption', plural: 'Captions', icon: QuoteIcon, hint: 'A whole caption you post often' },
  { id: 'hashtags', label: 'Hashtag set', plural: 'Hashtag sets', icon: HashIcon, hint: 'Hashtags that go together' },
  { id: 'snippet', label: 'Snippet', plural: 'Snippets', icon: StickyNoteIcon, hint: 'A call to action, a sign-off, a link' },
];

/** What's wrong with putting `text` on each network: too long, or too many hashtags. */
export function vaultWarnings(text: string, networks: NetworkId[]): string[] {
  const out: string[] = [];
  const tags = findHashtags(text).length;
  for (const network of networks) {
    const rules = NETWORKS[network];
    const length = countText(text, rules.count);
    if (length > rules.textLimit) out.push(`Too long for ${rules.name} on its own`);
    if (rules.hashtags) {
      if (tags > rules.hashtags.max) out.push(`More hashtags than ${rules.name} takes (${rules.hashtags.max})`);
      else if (rules.hashtags.shown !== undefined && tags > rules.hashtags.shown) out.push(`${rules.name} shows only ${rules.hashtags.shown} hashtags`);
    }
  }
  return out;
}

export function VaultPicker({ open, onOpenChange, networks, onInsert, children }: { open: boolean; onOpenChange: (open: boolean) => void; networks: NetworkId[]; onInsert: (text: string) => void; children: React.ReactElement }) {
  const { state, goTo } = useSocialView();
  const [kind, setKind] = useState<VaultKind>('caption');
  const items = state.vault.filter((item) => item.kind === kind);
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent className="w-96 p-0" align="start">
        <div className="flex border-b p-1">
          {KINDS.map((entry) => (
            <button key={entry.id} type="button" onClick={() => setKind(entry.id)} className={cn('flex-1 rounded-md px-2 py-1.5 text-xs font-medium', kind === entry.id ? 'bg-muted' : 'text-muted-foreground hover:text-foreground')}>
              {entry.plural}
            </button>
          ))}
        </div>
        <div className="max-h-80 overflow-y-auto p-1">
          {items.length === 0 && <p className="px-3 py-6 text-center text-xs text-muted-foreground">No {KINDS.find((entry) => entry.id === kind)?.plural.toLowerCase()} yet. Save some in the Vault.</p>}
          {items.map((item) => {
            const warnings = vaultWarnings(item.text, networks);
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  onInsert(item.text);
                  onOpenChange(false);
                }}
                className="flex w-full flex-col gap-0.5 rounded-md px-3 py-2 text-left hover:bg-muted"
              >
                <span className="text-sm font-medium">{item.name}</span>
                <span className="line-clamp-2 whitespace-pre-line text-xs text-muted-foreground">{item.text}</span>
                {warnings.length > 0 && <span className="text-[11px] text-amber-700 dark:text-amber-400">{warnings.join('. ')}</span>}
              </button>
            );
          })}
        </div>
        <div className="border-t p-1">
          <button
            type="button"
            className="w-full rounded-md px-3 py-1.5 text-left text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
            onClick={() => {
              onOpenChange(false);
              goTo('vault');
            }}
          >
            Open the Vault to add or change items
          </button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

function VaultEditor({ item, onClose }: { item: Partial<VaultItem> & { kind: VaultKind }; onClose: () => void }) {
  const [kind, setKind] = useState<VaultKind>(item.kind);
  const [name, setName] = useState(item.name ?? '');
  const [text, setText] = useState(item.text ?? '');
  const networks: NetworkId[] = ['x', 'instagram', 'tiktok', 'linkedin', 'threads', 'bluesky', 'youtube'];
  const warnings = vaultWarnings(text, networks);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{item.id ? 'Change vault item' : 'Add to the Vault'}</DialogTitle>
          <DialogDescription>{KINDS.find((entry) => entry.id === kind)?.hint}</DialogDescription>
        </DialogHeader>
        <div className="flex gap-2">
          <Select value={kind} onValueChange={(value) => setKind(value as VaultKind)}>
            <SelectTrigger className="w-40">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {KINDS.map((entry) => (
                <SelectItem key={entry.id} value={entry.id}>
                  {entry.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Input value={name} onChange={(event) => setName(event.target.value)} placeholder="Name, such as Launch hashtags" autoFocus />
        </div>
        <Textarea value={text} onChange={(event) => setText(event.target.value)} rows={6} placeholder={kind === 'hashtags' ? '#indiedev #appstore #iosdev' : kind === 'snippet' ? 'Get it on the App Store: https://' : 'The whole caption'} />
        <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
          <span>{Array.from(text).length} characters</span>
          <span>{findHashtags(text).length} hashtags</span>
          {warnings.map((warning) => (
            <span key={warning} className="rounded-full bg-amber-500/15 px-2 py-0.5 text-amber-800 dark:text-amber-300">
              {warning}
            </span>
          ))}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button className={ACCENT_BUTTON}
            disabled={!text.trim()}
            onClick={() => {
              void saveVaultItem({ id: item.id, createdAt: item.createdAt, kind, name: name || text.split('\n')[0].slice(0, 40), text }).then(onClose);
            }}
          >
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function SocialVault() {
  const { state } = useSocialView();
  const [editing, setEditing] = useState<(Partial<VaultItem> & { kind: VaultKind }) | null>(null);
  const [confirm, setConfirm] = useState<ConfirmRequest | null>(null);
  return (
    <div>
      <SectionHeader
        title="Vault"
        hint="Captions, hashtag sets and snippets to drop into any post. Open Vault above a caption to use them."
        actions={
          <Button size="sm" className={ACCENT_BUTTON} onClick={() => setEditing({ kind: 'caption' })}>
            <PlusIcon className="mr-1.5 h-4 w-4" />
            Add to the Vault
          </Button>
        }
      />
      <div className="grid gap-6 lg:grid-cols-3">
        {KINDS.map((kind) => {
          const items = state.vault.filter((item) => item.kind === kind.id);
          const Icon = kind.icon;
          return (
            <section key={kind.id} aria-label={kind.plural}>
              <h3 className="mb-2 flex items-center gap-1.5 text-sm font-semibold">
                <Icon className="h-4 w-4 text-[hsl(var(--social-accent))]" />
                {kind.plural}
                <span className="font-normal text-muted-foreground">{items.length}</span>
              </h3>
              <div className="flex flex-col gap-2">
                {items.map((item) => (
                  <div key={item.id} className="group rounded-xl border bg-card p-3">
                    <div className="flex items-start gap-2">
                      <p className="min-w-0 flex-1 truncate text-sm font-medium">{item.name}</p>
                      <button type="button" className="text-muted-foreground hover:text-foreground" onClick={() => void navigator.clipboard?.writeText(item.text)} aria-label={`Copy ${item.name}`} title="Copy">
                        <CopyIcon className="h-3.5 w-3.5" />
                      </button>
                      <button type="button" className="text-muted-foreground hover:text-foreground" onClick={() => setEditing(item)} aria-label={`Change ${item.name}`}>
                        <PencilIcon className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        className="text-muted-foreground hover:text-red-600"
                        onClick={() => setConfirm({ title: `Delete ${item.name}?`, body: 'Posts that already use it keep their words.', action: 'Delete', destructive: true, onConfirm: () => void deleteVaultItem(item.id) })}
                        aria-label={`Delete ${item.name}`}
                      >
                        <Trash2Icon className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    <p className="mt-1 line-clamp-4 whitespace-pre-line text-xs text-muted-foreground">{item.text}</p>
                  </div>
                ))}
                <button type="button" onClick={() => setEditing({ kind: kind.id })} className="flex items-center justify-center gap-1.5 rounded-xl border border-dashed py-3 text-xs text-muted-foreground hover:bg-muted/50">
                  <PlusIcon className="h-3.5 w-3.5" />
                  Add a {kind.label.toLowerCase()}
                </button>
              </div>
            </section>
          );
        })}
      </div>
      {editing && <VaultEditor item={editing} onClose={() => setEditing(null)} />}
      <ConfirmDialog request={confirm} onClose={() => setConfirm(null)} />
    </div>
  );
}

function describeTiming(timing: PostTemplate['timing']): string {
  if (timing.kind === 'none') return 'No set time';
  if (timing.kind === 'next-free') return 'Next free Auto-schedule time';
  const days = timing.days.length === 0 || timing.days.length === 7 ? 'any day' : timing.days.map((day) => WEEKDAY_NAMES[day].slice(0, 3)).join(', ');
  return `${minuteLabel(timing.minute)}, ${days}${timing.repeat ? `, ${describeRepeat(timing.repeat).toLowerCase()}` : ''}`;
}

function TemplateEditor({ template, onClose }: { template: PostTemplate | null; onClose: () => void }) {
  const { state } = useSocialView();
  const [name, setName] = useState(template?.name ?? '');
  const [kind, setKind] = useState(template?.kind ?? 'post');
  const [accountIds, setAccountIds] = useState<string[]>(template?.accountIds ?? []);
  const [caption, setCaption] = useState(template?.caption ?? '');
  const [timing, setTiming] = useState<PostTemplate['timing']>(template?.timing ?? { kind: 'none' });
  const [followUps, setFollowUps] = useState(template?.followUps ?? []);
  const networks = useMemo(() => Array.from(new Set(state.accounts.filter((account) => accountIds.includes(account.id)).map((account) => account.network))), [state.accounts, accountIds]);
  const set = timing.kind === 'set' ? timing : null;

  const save = async () => {
    await saveTemplate({
      id: template?.id ?? newId('tpl'),
      createdAt: template?.createdAt,
      name: name.trim() || 'Template',
      kind,
      accountIds,
      caption,
      networks: template?.networks ?? {},
      followUps,
      timing,
    });
    onClose();
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{template ? 'Change template' : 'New template'}</DialogTitle>
          <DialogDescription>Captions and settings for a single network are kept when you save a post as a template from New post.</DialogDescription>
        </DialogHeader>
        <div className="flex gap-2">
          <Input value={name} onChange={(event) => setName(event.target.value)} placeholder="Template name" autoFocus />
          <Select value={kind} onValueChange={(value) => setKind(value as 'post' | 'story')}>
            <SelectTrigger className="w-32">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="post">Post</SelectItem>
              <SelectItem value="story">Story</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div>
          <p className="mb-1.5 text-xs font-medium">Accounts</p>
          <div className="flex flex-wrap gap-1.5">
            {state.accounts.map((account) => {
              const picked = accountIds.includes(account.id);
              return (
                <button
                  key={account.id}
                  type="button"
                  onClick={() => setAccountIds((current) => (picked ? current.filter((id) => id !== account.id) : [...current, account.id]))}
                  className={cn('flex items-center gap-1.5 rounded-full border py-0.5 pl-0.5 pr-2.5 text-xs', picked ? 'border-[hsl(var(--social-accent))] bg-[hsl(var(--social-accent))]/10' : 'text-muted-foreground')}
                  aria-pressed={picked}
                >
                  <AccountAvatar account={account} size={22} dim={!picked} />@{account.handle}
                </button>
              );
            })}
            {state.accounts.length === 0 && <p className="text-xs text-muted-foreground">Connect accounts first to pick them here.</p>}
          </div>
        </div>
        {kind === 'post' && (
          <div>
            <p className="mb-1.5 text-xs font-medium">Caption</p>
            <Textarea value={caption} onChange={(event) => setCaption(event.target.value)} rows={5} placeholder="Use {name}, {n} and {date} to fill in the file name, its number and the day in Bulk tools" />
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {networks.map((network) => {
                const used = countText(caption, NETWORKS[network].count);
                const over = used > NETWORKS[network].textLimit;
                return (
                  <span key={network} className={cn('inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[11px] tabular-nums', over ? 'border-red-500/50 text-red-700' : 'text-muted-foreground')}>
                    <NetworkBadge network={network} size={14} />
                    {used}/{NETWORKS[network].textLimit}
                  </span>
                );
              })}
            </div>
          </div>
        )}
        <div>
          <p className="mb-1.5 text-xs font-medium">Time</p>
          <div className="flex flex-col gap-2">
            {(
              [
                ['none', 'No set time'],
                ['next-free', 'Next free Auto-schedule time'],
                ['set', 'A set time'],
              ] as const
            ).map(([value, label]) => (
              <label key={value} className="flex items-center gap-2 text-sm">
                <input
                  type="radio"
                  name="template-time"
                  checked={timing.kind === value}
                  onChange={() => setTiming(value === 'set' ? { kind: 'set', minute: 18 * 60, days: [], repeat: null } : { kind: value })}
                />
                {label}
              </label>
            ))}
            {set && (
              <div className="ml-6 flex flex-col gap-2 rounded-lg border p-3">
                <div className="flex items-center gap-2">
                  <Input
                    type="time"
                    className="h-8 w-28"
                    value={`${String(Math.floor(set.minute / 60)).padStart(2, '0')}:${String(set.minute % 60).padStart(2, '0')}`}
                    onChange={(event) => {
                      const [hour, minute] = event.target.value.split(':').map(Number);
                      if (!Number.isNaN(hour)) setTiming({ ...set, minute: hour * 60 + (minute || 0) });
                    }}
                    aria-label="Time"
                  />
                  <span className="text-xs text-muted-foreground">on</span>
                  <div className="flex flex-wrap gap-1">
                    {[1, 2, 3, 4, 5, 6, 0].map((day) => {
                      const on = set.days.includes(day);
                      return (
                        <button key={day} type="button" onClick={() => setTiming({ ...set, days: on ? set.days.filter((entry) => entry !== day) : [...set.days, day] })} className={cn('rounded-md border px-1.5 py-0.5 text-[11px]', on && 'border-[hsl(var(--social-accent))] bg-[hsl(var(--social-accent))]/10 font-medium')} aria-pressed={on}>
                          {WEEKDAY_NAMES[day].slice(0, 3)}
                        </button>
                      );
                    })}
                  </div>
                </div>
                <label className="flex items-center gap-2 text-xs">
                  <Switch checked={!!set.repeat} onCheckedChange={(on) => setTiming({ ...set, repeat: on ? { every: 'week', interval: 1 } : null })} aria-label="Repeat" />
                  Repeat
                  {set.repeat && (
                    <Select value={`${set.repeat.every}:${set.repeat.interval}`} onValueChange={(value) => {
                      const [every, interval] = value.split(':');
                      setTiming({ ...set, repeat: { every: every as 'weekday' | 'day' | 'week' | 'month', interval: Number(interval) } });
                    }}>
                      <SelectTrigger className="h-7 w-40 text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="weekday:1">Every weekday</SelectItem>
                        <SelectItem value="day:1">Every day</SelectItem>
                        <SelectItem value="week:1">Every week</SelectItem>
                        <SelectItem value="week:2">Every 2 weeks</SelectItem>
                        <SelectItem value="month:1">Every month</SelectItem>
                      </SelectContent>
                    </Select>
                  )}
                </label>
              </div>
            )}
          </div>
        </div>
        {kind === 'post' && (
          <div>
            <p className="mb-1.5 text-xs font-medium">Follow-ups</p>
            <div className="flex flex-col gap-2">
              {followUps.map((followUp, index) => (
                <div key={index} className="flex gap-2">
                  <Textarea value={followUp.text} rows={2} onChange={(event) => setFollowUps(followUps.map((entry, position) => (position === index ? { ...entry, text: event.target.value } : entry)))} className="text-sm" />
                  <Button type="button" variant="ghost" size="icon" onClick={() => setFollowUps(followUps.filter((_, position) => position !== index))} aria-label={`Remove follow-up ${index + 1}`}>
                    <Trash2Icon className="h-4 w-4" />
                  </Button>
                </div>
              ))}
              {followUps.length < 10 && (
                <Button type="button" variant="outline" size="sm" className="self-start" onClick={() => setFollowUps([...followUps, { text: '', delay: 5 }])}>
                  Add a follow-up
                </Button>
              )}
            </div>
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button className={ACCENT_BUTTON} onClick={() => void save()}>Save template</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function SocialTemplates() {
  const { state, openComposer } = useSocialView();
  const { toast } = useToast();
  const [editing, setEditing] = useState<PostTemplate | 'new' | null>(null);
  const [confirm, setConfirm] = useState<ConfirmRequest | null>(null);
  const accounts = new Map(state.accounts.map((account) => [account.id, account]));
  return (
    <div>
      <SectionHeader
        title="Templates"
        hint="Posts you make again and again. A template keeps the accounts, captions, each network's settings, follow-ups and a time. Each post brings its own media."
        actions={
          <Button size="sm" className={ACCENT_BUTTON} onClick={() => setEditing('new')}>
            <PlusIcon className="mr-1.5 h-4 w-4" />
            New
          </Button>
        }
      />
      {state.templates.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed px-6 py-14 text-center">
          <LayersIcon className="h-9 w-9 text-muted-foreground" />
          <p className="text-sm font-medium">No templates yet</p>
          <p className="max-w-md text-xs text-muted-foreground">Make one here with New, or set up a post in New post and pick Save as template from its Templates menu.</p>
        </div>
      ) : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {state.templates.map((template) => (
            <div key={template.id} className="flex flex-col rounded-xl border bg-card p-4 shadow-sm">
              <div className="flex items-start gap-2">
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">{template.name}</p>
                  <p className="text-[11px] text-muted-foreground">
                    {template.kind === 'story' ? 'Story' : 'Post'} · {describeTiming(template.timing)}
                  </p>
                </div>
                <button type="button" className="text-muted-foreground hover:text-foreground" onClick={() => setEditing(template)} aria-label={`Change ${template.name}`}>
                  <PencilIcon className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  className="text-muted-foreground hover:text-red-600"
                  onClick={() => setConfirm({ title: `Delete ${template.name}?`, body: 'Posts made from it stay as they are.', action: 'Delete', destructive: true, onConfirm: () => void deleteTemplate(template.id) })}
                  aria-label={`Delete ${template.name}`}
                >
                  <Trash2Icon className="h-4 w-4" />
                </button>
              </div>
              <p className="mt-2 line-clamp-3 min-h-[3rem] whitespace-pre-line text-xs text-muted-foreground">{template.caption || 'No caption'}</p>
              <div className="mt-3 flex items-center gap-1">
                {template.accountIds
                  .map((id) => accounts.get(id))
                  .filter((account): account is NonNullable<typeof account> => !!account)
                  .slice(0, 8)
                  .map((account) => (
                    <AccountAvatar key={account.id} account={account} size={22} />
                  ))}
                {template.followUps.length > 0 && <span className="ml-1 text-[11px] text-muted-foreground">{template.followUps.length === 1 ? '1 follow-up' : `${template.followUps.length} follow-ups`}</span>}
                <Button
                  size="sm"
                  className="ml-auto h-7 bg-[hsl(var(--social-accent))] text-xs text-white hover:bg-[hsl(var(--social-accent))]/90 dark:text-background"
                  onClick={() => {
                    openComposer({ templateId: template.id });
                    toast({ title: `Started from ${template.name}`, description: 'Add the media, then pick when it goes out.' });
                  }}
                >
                  Use
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}
      {editing && <TemplateEditor template={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
      <ConfirmDialog request={confirm} onClose={() => setConfirm(null)} />
    </div>
  );
}
