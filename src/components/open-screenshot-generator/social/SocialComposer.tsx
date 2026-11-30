"use client";

// New post, and editing one. One caption for every network, then a caption,
// media and settings of a network's own where wanted, each counted the way
// that network counts as the person types. On the right, each network's
// preview and every check: what stops the post going out, what a network
// can't take (it is left out and the form says so), and what's worth a look.
//
// The time is "Post now", a set time, the next free Auto-schedule time, or
// none (a draft). A set time can repeat. Templates fill in everything but the
// media, and Undo puts back what was there.

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangleIcon,
  BookMarkedIcon,
  CalendarClockIcon,
  CircleAlertIcon,
  CircleCheckIcon,
  ClockIcon,
  HourglassIcon,
  InfoIcon,
  LayersIcon,
  Loader2Icon,
  MessageSquarePlusIcon,
  MessageSquareWarningIcon,
  RepeatIcon,
  ScissorsIcon,
  SendIcon,
  Trash2Icon,
  Undo2Icon,
  XIcon,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { ACCENT_BUTTON, SocialTextarea as Textarea } from './SocialShared';
import { useToast } from '@/hooks/use-toast';
import { track } from '@/lib/analytics';
import { cn } from '@/lib/utils';
import { countText, findHashtags, splitIntoThread } from '@/lib/social/counting';
import { newId } from '@/lib/social/db';
import { LIMITS, NETWORKS, NETWORK_ORDER, settingsFor } from '@/lib/social/networks';
import { describeRepeat, repeatRuns } from '@/lib/social/schedule';
import { sendDue } from '@/lib/social/sender';
import { syncDevice } from '@/lib/sync/device';
import { filesKeptBy } from '@/lib/social/quickEdit';
import { askApproval, blankPost, canHostPictures, deletePost, freeTimes, holdMedia, letGoMedia, releaseEditedCopies, saveTemplate, savePost, templateFromPost } from '@/lib/social/store';
import { fromZoned, weekdayOf, zoned } from '@/lib/social/tz';
import type { FollowUp, NetworkId, PostMedia, PostTemplate, RepeatRule, SocialAccount, SocialPost } from '@/lib/social/types';
import { captionFor, captionMeter, mediaFor, networksOf, validatePost, type MediaInfo, type PostIssue } from '@/lib/social/validate';
import { ComposerMedia, EditSession } from './ComposerMedia';
import { NetworkSettingsForm } from './NetworkSettingsForm';
import { PostPreview, type PreviewMedia } from './SocialPreviews';
import { AccountAvatar, NetworkBadge, formatDateTime, formatLongDay, formatTime, relativeTime, useSocialView, type ComposerRequest } from './SocialShared';
import { VaultPicker } from './SocialTemplates';
import { AiWriter } from './AiWriter';

const LAST_ACCOUNTS = 'open-screenshot-generator.social.last-accounts';

type TimingMode = 'now' | 'set' | 'next-free';

const DELAYS: Array<[number, string]> = [
  [0, 'Right away'],
  [1, '1 minute later'],
  [5, '5 minutes later'],
  [15, '15 minutes later'],
  [30, '30 minutes later'],
  [60, '1 hour later'],
  [120, '2 hours later'],
  [360, '6 hours later'],
  [720, '12 hours later'],
  [1440, '1 day later'],
];

function readLastAccounts(): string[] {
  try {
    const value = JSON.parse(window.localStorage.getItem(LAST_ACCOUNTS) ?? '[]');
    return Array.isArray(value) ? value.filter((entry) => typeof entry === 'string') : [];
  } catch {
    return [];
  }
}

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

/** The next full hour at least half an hour away. */
function suggestedTime(now: number): number {
  const hour = 60 * 60_000;
  return Math.ceil((now + 30 * 60_000) / hour) * hour;
}

/** A template's own time, read as the next day and minute it fits. */
function templateTime(template: PostTemplate, zone: string, now: number): number | null {
  if (template.timing.kind !== 'set') return null;
  const { minute, days } = template.timing;
  const today = zoned(now, zone);
  for (let offset = 0; offset < 8; offset += 1) {
    const date = { year: today.year, month: today.month, day: today.day + offset };
    const at = fromZoned({ ...date, hour: Math.floor(minute / 60), minute: minute % 60 }, zone);
    const weekday = weekdayOf(zoned(at, zone));
    if ((days.length === 0 || days.includes(weekday)) && at > now + 60_000) return at;
  }
  return null;
}

function applyTemplate(post: SocialPost, template: PostTemplate, accounts: SocialAccount[], zone: string, now: number): SocialPost {
  const known = new Set(accounts.map((account) => account.id));
  const networks: SocialPost['networks'] = {};
  for (const network of NETWORK_ORDER) {
    const from = template.networks[network];
    const own = post.networks[network];
    if (!from && !own?.media) continue;
    networks[network] = { ...(from ?? {}), ...(own?.media ? { media: own.media } : {}) } as never;
  }
  const next: SocialPost = {
    ...post,
    kind: template.kind,
    accountIds: template.accountIds.filter((id) => known.has(id)),
    caption: template.caption,
    networks,
    followUps: template.followUps.map((followUp) => ({ id: newId('fu'), text: followUp.text, delay: followUp.delay, media: [] })),
  };
  if (template.timing.kind === 'next-free') {
    next.timing = 'next-free';
    next.repeat = null;
  } else if (template.timing.kind === 'set') {
    const at = templateTime(template, zone, now);
    if (at) {
      next.at = at;
      next.timing = 'set';
    }
    next.repeat = template.timing.repeat ? { ...template.timing.repeat, paused: false, skipped: [] } : null;
  }
  return next;
}

function IssueIcon({ level }: { level: PostIssue['level'] }) {
  if (level === 'error') return <CircleAlertIcon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-600 dark:text-red-400" />;
  if (level === 'warning') return <AlertTriangleIcon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />;
  if (level === 'left-out') return <XIcon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />;
  return <InfoIcon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />;
}

/** The counters under a caption: one per network, in its own unit, red when over. */
function Meters({ text, networks, accounts }: { text: string; networks: NetworkId[]; accounts: SocialAccount[] }) {
  if (networks.length === 0) return null;
  return (
    <div className="flex flex-wrap gap-1.5" aria-label="Characters per network">
      {networks.map((network) => {
        const account = accounts.find((entry) => entry.network === network);
        const meter = captionMeter(text, network, account);
        const over = meter.used > meter.limit;
        const tags = NETWORKS[network].hashtags;
        const used = tags ? findHashtags(text).length : 0;
        return (
          <span
            key={network}
            className={cn('inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[11px] tabular-nums', over ? 'border-red-500/50 bg-red-500/10 font-medium text-red-700 dark:text-red-300' : 'text-muted-foreground')}
            title={`${NETWORKS[network].name}: ${meter.used} of ${meter.limit} ${meter.unit}${tags ? `, ${used} hashtags` : ''}`}
          >
            <NetworkBadge network={network} size={14} />
            {meter.used}/{meter.limit}
            {tags && used > 0 && <span className={cn(used > (tags.shown ?? tags.max) && 'text-amber-600 dark:text-amber-400')}>#{used}</span>}
          </span>
        );
      })}
    </div>
  );
}

function CaptionBox({
  value,
  onChange,
  networks,
  accounts,
  placeholder,
  onSplit,
  onNetworkCaptions,
  onAiCaption,
  id,
}: {
  value: string;
  onChange: (value: string) => void;
  networks: NetworkId[];
  accounts: SocialAccount[];
  placeholder: string;
  onSplit?: () => void;
  /** Turns on Write with AI's caption for each network. */
  onNetworkCaptions?: (captions: Partial<Record<NetworkId, string>>) => void;
  /** A caption Write with AI wrote, kept apart from typing so it can be undone. */
  onAiCaption?: (caption: string) => void;
  id: string;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const [vault, setVault] = useState(false);
  const insert = (text: string) => {
    const element = ref.current;
    if (!element) {
      onChange(value ? `${value}\n\n${text}` : text);
      return;
    }
    const start = element.selectionStart ?? value.length;
    const end = element.selectionEnd ?? value.length;
    const before = value.slice(0, start);
    const glue = before && !/\s$/.test(before) ? ' ' : '';
    const next = `${before}${glue}${text}${value.slice(end)}`;
    onChange(next);
    requestAnimationFrame(() => {
      element.focus();
      const caret = before.length + glue.length + text.length;
      element.setSelectionRange(caret, caret);
    });
  };
  const tooLongForThread = networks.some((network) => (network === 'x' || network === 'bluesky') && countText(value, NETWORKS[network].count) > NETWORKS[network].textLimit);
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-1.5">
        <VaultPicker open={vault} onOpenChange={setVault} networks={networks} onInsert={insert}>
          <Button type="button" variant="outline" size="sm" className="h-7 text-xs">
            <BookMarkedIcon className="mr-1 h-3.5 w-3.5" />
            Vault
          </Button>
        </VaultPicker>
        {onNetworkCaptions && <AiWriter caption={value} networks={networks} onCaption={onAiCaption ?? onChange} onNetworkCaptions={onNetworkCaptions} />}
        {onSplit && tooLongForThread && (
          <Button type="button" variant="outline" size="sm" className="h-7 text-xs" onClick={onSplit} title="Keeps the long caption for the other networks">
            <ScissorsIcon className="mr-1 h-3.5 w-3.5" />
            Split into a thread for X and Bluesky
          </Button>
        )}
      </div>
      <Textarea id={id} ref={ref} value={value} onChange={(event) => onChange(event.target.value)} placeholder={placeholder} rows={7} className="min-h-[9rem] resize-y text-sm leading-relaxed" />
      <Meters text={value} networks={networks} accounts={accounts} />
    </div>
  );
}

function SaveTemplateDialog({ post, onClose }: { post: SocialPost; onClose: () => void }) {
  const { toast } = useToast();
  const [name, setName] = useState('');
  const [timing, setTiming] = useState<'none' | 'next-free' | 'set'>(post.timing === 'next-free' ? 'next-free' : post.at ? 'set' : 'none');
  const { state } = useSocialView();
  const save = async () => {
    const wall = post.at ? zoned(post.at, state.zone) : null;
    const templateTiming: PostTemplate['timing'] =
      timing === 'none' || !wall
        ? timing === 'next-free'
          ? { kind: 'next-free' }
          : { kind: 'none' }
        : {
            kind: 'set',
            minute: wall.hour * 60 + wall.minute,
            days: post.repeat?.every === 'weekday' ? [1, 2, 3, 4, 5] : [wall.weekday],
            repeat: post.repeat ? { every: post.repeat.every, interval: post.repeat.interval } : null,
          };
    await saveTemplate(templateFromPost(post, name, templateTiming));
    toast({ title: 'Template saved', description: 'Pick it from Templates in any new post.' });
    onClose();
  };
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Save as template</DialogTitle>
          <DialogDescription>Keeps the accounts, captions, each network&apos;s settings and follow-ups. Media isn&apos;t kept: each post brings its own.</DialogDescription>
        </DialogHeader>
        <Input autoFocus value={name} onChange={(event) => setName(event.target.value)} placeholder="Template name, such as Release day" />
        <div className="flex flex-col gap-1.5 text-sm">
          {[
            ['none', 'No set time', 'Pick the time in each post.'],
            ['next-free', 'Next free time', 'Each post takes the next free Auto-schedule time.'],
            ['set', "This post's time", post.at ? `${formatTime(post.at, state.zone)} on the same weekday${post.repeat ? `, ${describeRepeat(post.repeat).toLowerCase()}` : ''}.` : 'Give the post a time first.'],
          ].map(([value, label, hint]) => (
            <label key={value} className={cn('flex cursor-pointer items-start gap-2 rounded-md border p-2', timing === value && 'border-[hsl(var(--social-accent))] bg-[hsl(var(--social-accent))]/5', value === 'set' && !post.at && 'opacity-50')}>
              <input type="radio" name="template-timing" checked={timing === value} disabled={value === 'set' && !post.at} onChange={() => setTiming(value as typeof timing)} className="mt-1" />
              <span>
                <span className="block font-medium">{label}</span>
                <span className="block text-xs text-muted-foreground">{hint}</span>
              </span>
            </label>
          ))}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button className={ACCENT_BUTTON} onClick={() => void save()} disabled={!name.trim()}>
            Save template
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function SocialComposer({ request, onClose }: { request: ComposerRequest; onClose: () => void }) {
  const { state, now, desktop, goTo } = useSocialView();
  const { toast } = useToast();
  const zone = state.zone;
  const editing = !!request.post;

  const [post, setPost] = useState<SocialPost>(() => {
    if (request.post) return structuredClone(request.post);
    const base = blankPost(request.at ?? null);
    const known = new Set(state.accounts.filter((account) => account.status === 'ok').map((account) => account.id));
    base.accountIds = readLastAccounts().filter((id) => known.has(id));
    if (request.mediaIds) base.media = request.mediaIds.map((mediaId) => ({ mediaId }));
    if (!request.at) base.timing = (state.workspace?.slots.length ?? 0) > 0 ? 'next-free' : 'set';
    if (base.timing === 'set' && base.at === null) base.at = suggestedTime(Date.now());
    const template = request.templateId ? state.templates.find((entry) => entry.id === request.templateId) : undefined;
    return template ? applyTemplate(base, template, state.accounts, zone, Date.now()) : base;
  });
  // A post that already has its time opens on that time, even one Auto-schedule gave it: picking the
  // next free time again on every save would move it, past a post due in a minute included.
  const [mode, setMode] = useState<TimingMode>(() => (request.post ? (request.post.at !== null ? 'set' : request.post.timing === 'next-free' ? 'next-free' : 'set') : post.timing === 'next-free' ? 'next-free' : 'set'));
  const [tab, setTab] = useState<'all' | NetworkId>('all');
  const [preview, setPreview] = useState<NetworkId | null>(null);
  const [safeZones, setSafeZones] = useState(false);
  const [undo, setUndo] = useState<{ post: SocialPost; label: string } | null>(null);
  const [saveAsTemplate, setSaveAsTemplate] = useState(false);
  const [saving, setSaving] = useState<'draft' | 'schedule' | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const inputs = useMemo(() => (post.at ? toInputs(post.at, post.timeZone || zone) : toInputs(suggestedTime(now), zone)), [post.at, post.timeZone, zone, now]);

  // The files this form uses stay while it is open, saved or not. Quick edit videos it made or stopped
  // using leave the library when it closes, after any save, unless something still uses them.
  const formId = useMemo(() => newId('form'), []);
  const touchedEdits = useRef(new Set<string>());
  const editSession = useMemo(() => ({ touched: (mediaId: string) => void touchedEdits.current.add(mediaId) }), []);
  useEffect(() => holdMedia(formId, filesKeptBy(post)), [formId, post]);
  useEffect(
    () => () => {
      letGoMedia(formId);
      void releaseEditedCopies(Array.from(touchedEdits.current));
    },
    [formId]
  );

  const accountsById = useMemo(() => new Map(state.accounts.map((account) => [account.id, account])), [state.accounts]);
  const accounts = useMemo(() => post.accountIds.map((id) => accountsById.get(id)).filter((account): account is SocialAccount => !!account), [post.accountIds, accountsById]);
  const networks = useMemo(() => NETWORK_ORDER.filter((network) => networksOf(accounts).includes(network)), [accounts]);
  const mediaRows = useMemo(() => new Map(state.media.map((row) => [row.id, row])), [state.media]);

  // What the checks read about each file, with this post's own crop applied.
  // The files' own sizes: validatePost applies each network's crop itself, as it does for the sender.
  const mediaInfo = useMemo(() => {
    const map = new Map<string, MediaInfo>();
    const all: PostMedia[] = [...post.media, ...Object.values(post.networks).flatMap((part) => part?.media ?? [])];
    for (const item of all) {
      const row = mediaRows.get(item.mediaId);
      if (!row) continue;
      map.set(item.mediaId, { id: row.id, name: row.name, kind: row.kind, type: row.type, size: row.size, width: row.width, height: row.height, duration: row.duration });
    }
    return map;
  }, [post.media, post.networks, mediaRows]);

  const nextFree = useMemo(() => (mode === 'next-free' ? (freeTimes(1, post.id, now)[0] ?? null) : null), [mode, post.id, now, state.posts, state.workspace]);
  const slotsSet = (state.workspace?.slots.length ?? 0) > 0;

  const effective: SocialPost = useMemo(() => {
    if (mode === 'now') return { ...post, state: 'scheduled', timing: 'now', at: now, repeat: null };
    if (mode === 'next-free') return { ...post, state: 'scheduled', timing: 'next-free', at: nextFree, repeat: null };
    // A time Auto-schedule gave keeps that label until the person picks another time.
    const kept = request.post && request.post.timing === 'next-free' && request.post.at === post.at;
    return { ...post, state: 'scheduled', timing: kept ? 'next-free' : 'set', timeZone: post.timeZone || zone };
  }, [post, mode, now, nextFree, zone, request.post]);

  const publicMedia = canHostPictures(state);
  const issues = useMemo(
    () => validatePost(effective, { accounts, media: mediaInfo, now: Date.now(), desktop, publicMedia, scheduling: true }),
    [effective, accounts, mediaInfo, desktop, publicMedia]
  );
  const errors = issues.filter((issue) => issue.level === 'error');
  const timingError =
    mode === 'next-free' && !slotsSet ? 'Set your weekly times in Auto-schedule first' : mode === 'next-free' && nextFree === null ? 'Every Auto-schedule time in the next two months is taken. Add more times or pick a time' : mode === 'set' && !post.at ? 'Pick a day and a time' : null;
  const blockedBy = timingError ?? errors[0]?.message ?? null;
  const leftOut = new Set(issues.filter((issue) => issue.level === 'left-out').map((issue) => issue.network));

  useEffect(() => {
    if (preview && !networks.includes(preview)) setPreview(null);
    if (tab !== 'all' && !networks.includes(tab)) setTab('all');
  }, [networks, preview, tab]);

  const update = (patch: Partial<SocialPost>) => setPost((current) => ({ ...current, ...patch }));
  const updateNetwork = (network: NetworkId, patch: NonNullable<SocialPost['networks'][NetworkId]> | null) =>
    setPost((current) => {
      const networks = { ...current.networks };
      if (patch === null) delete networks[network];
      else networks[network] = patch as never;
      return { ...current, networks };
    });

  const toggleAccount = (id: string) => update({ accountIds: post.accountIds.includes(id) ? post.accountIds.filter((entry) => entry !== id) : [...post.accountIds, id] });

  const splitThread = () => {
    setPost((current) => {
      const target = networks.filter((network) => network === 'x' || network === 'bluesky');
      const limit = Math.min(...target.map((network) => NETWORKS[network].followUps!.limit));
      const method = target.includes('x') ? 'x' : 'graphemes';
      const parts = splitIntoThread(current.caption, limit, method);
      if (parts.length < 2) return current;
      const networksPatch = { ...current.networks };
      for (const network of target) networksPatch[network] = { ...(networksPatch[network] ?? {}), caption: parts[0] } as never;
      const followUps: FollowUp[] = [...parts.slice(1).map((text) => ({ id: newId('fu'), text, delay: 0, media: [] })), ...current.followUps].slice(0, LIMITS.followUps);
      return { ...current, networks: networksPatch, followUps };
    });
    toast({ title: 'Split into a thread', description: networks.includes('linkedin') ? 'X and Bluesky get the parts as replies. LinkedIn gets them as comments too.' : 'X and Bluesky get the first part, then the rest as replies.' });
  };

  const save = async (asDraft: boolean) => {
    setSaving(asDraft ? 'draft' : 'schedule');
    try {
      const final: SocialPost = asDraft ? { ...post, state: 'draft', timing: mode === 'now' ? 'set' : mode, at: mode === 'set' ? post.at : mode === 'next-free' ? nextFree : post.at } : { ...effective, at: mode === 'now' ? Date.now() : effective.at };
      if (!asDraft && final.at === null) return;
      await savePost(final);
      try {
        window.localStorage.setItem(LAST_ACCOUNTS, JSON.stringify(post.accountIds));
      } catch {
        // Not kept.
      }
      track('social_save', { mode: asDraft ? 'draft' : mode, networks: networks.length, repeat: !!post.repeat });
      const sender = state.sender && state.sender.device !== syncDevice() ? state.sender : null;
      if (!asDraft && mode === 'now' && sender) {
        // Another computer sends this workspace's posts: it gets this one at its next sync.
        toast({ title: `Posting from ${sender.name}`, description: `The post goes out when ${sender.name} next syncs, a few minutes from now while the app is open there.` });
      } else if (!asDraft && mode === 'now') {
        void sendDue();
        toast({ title: 'Posting now', description: `Going out to ${accounts.filter((account) => !leftOut.has(account.network)).length === 1 ? '1 account' : `${accounts.filter((account) => !leftOut.has(account.network)).length} accounts`}. You'll see each one turn green on the calendar.` });
      } else if (!asDraft && final.at) {
        toast({ title: post.repeat ? 'Series scheduled' : 'Scheduled', description: `${post.repeat ? 'Starts' : 'Goes out'} ${formatDateTime(final.at, zone)}, ${relativeTime(final.at, Date.now())}.` });
      } else toast({ title: 'Draft saved' });
      onClose();
    } catch (error) {
      console.error('Social: the post could not be saved', error);
      toast({ title: "The post wasn't saved", description: error instanceof Error ? error.message : 'Try again.' });
    } finally {
      setSaving(null);
    }
  };

  // Asks for approval instead of scheduling: the post waits as a draft with its time, and nothing goes out until it is approved.
  const askForOk = async () => {
    if (effective.at === null) return;
    setSaving('schedule');
    try {
      await askApproval(effective, 'you');
      toast({ title: 'Waiting for approval', description: "Nothing goes out until it's approved. Approve it from the post or the Inbox." });
      onClose();
    } catch (error) {
      console.error('Social: the post could not be saved', error);
      toast({ title: "The post wasn't saved", description: error instanceof Error ? error.message : 'Try again.' });
    } finally {
      setSaving(null);
    }
  };

  // A post waiting for approval keeps waiting when saved. One sent back with changes asks again.
  const saveWaiting = async () => {
    setSaving('schedule');
    try {
      const kept: SocialPost = { ...effective, state: 'draft' };
      if (post.approval?.status === 'changes') {
        await askApproval(kept, 'you');
        toast({ title: 'Asked again', description: "Nothing goes out until it's approved." });
      } else {
        await savePost(kept);
        toast({ title: 'Saved', description: 'It still waits for approval.' });
      }
      onClose();
    } catch (error) {
      console.error('Social: the post could not be saved', error);
      toast({ title: "The post wasn't saved", description: error instanceof Error ? error.message : 'Try again.' });
    } finally {
      setSaving(null);
    }
  };

  const shownPreview = preview ?? networks.find((network) => !leftOut.has(network)) ?? networks[0] ?? null;
  const previewAccount = shownPreview ? accounts.find((account) => account.network === shownPreview) : undefined;
  const previewMedia: PreviewMedia[] = (shownPreview ? mediaFor(post, shownPreview) : post.media).flatMap((item): PreviewMedia[] => {
    const row = mediaRows.get(item.mediaId);
    return row ? [{ id: row.id, kind: row.kind, type: row.type, width: row.width, height: row.height, duration: row.duration, edit: item.edit, coverAt: item.coverAt, alt: item.alt }] : [];
  });

  const groups = state.groups.filter((group) => group.accountIds.some((id) => accountsById.has(id)));
  const primaryLabel = mode === 'now' ? 'Post now' : mode === 'next-free' ? 'Add to Auto-schedule' : post.repeat ? 'Schedule the series' : editing && request.post?.state === 'scheduled' ? 'Save changes' : 'Schedule';
  const tall = networks.some((network) => network === 'tiktok' || (network === 'instagram' && (post.kind === 'story' || previewMedia[0]?.kind === 'video')) || network === 'youtube');

  return (
    <EditSession.Provider value={editSession}>
      <Dialog open onOpenChange={(open) => !open && !saving && onClose()}>
        <DialogContent className="flex h-[92vh] w-[96vw] max-w-[1240px] flex-col gap-0 overflow-hidden p-0" onEscapeKeyDown={(event) => saving && event.preventDefault()} data-testid="social-composer">
          <DialogHeader className="flex-row items-center gap-3 space-y-0 border-b px-5 py-3 pr-12">
            <DialogTitle className="text-base">{editing ? (request.post?.state === 'draft' ? 'Edit draft' : 'Edit post') : 'New post'}</DialogTitle>
            <DialogDescription className="sr-only">Write the post, pick the accounts and when it goes out.</DialogDescription>
            <div className="flex rounded-lg border bg-muted/40 p-0.5" role="radiogroup" aria-label="Post as">
              {(['post', 'story'] as const).map((kind) => (
                <button
                  key={kind}
                  type="button"
                  role="radio"
                  aria-checked={post.kind === kind}
                  onClick={() => update({ kind })}
                  className={cn('rounded-md px-2.5 py-1 text-xs font-medium', post.kind === kind ? 'bg-background shadow-sm' : 'text-muted-foreground hover:text-foreground')}
                  title={kind === 'story' ? 'One picture or video for a day, on Instagram and Facebook' : 'A post on every network you pick'}
                >
                  {kind === 'post' ? 'Post' : 'Story'}
                </button>
              ))}
            </div>
            <div className="ml-auto flex items-center gap-2">
              {undo && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-8"
                  onClick={() => {
                    setPost(undo.post);
                    setUndo(null);
                  }}
                >
                  <Undo2Icon className="mr-1.5 h-3.5 w-3.5" />
                  {undo.label}
                </Button>
              )}
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline" size="sm" className="h-8">
                    <LayersIcon className="mr-1.5 h-3.5 w-3.5" />
                    Templates
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-64">
                  <DropdownMenuLabel className="text-xs text-muted-foreground">{state.templates.length === 0 ? 'No templates yet' : 'Start from a template'}</DropdownMenuLabel>
                  {state.templates.map((template) => (
                    <DropdownMenuItem
                      key={template.id}
                      onSelect={() => {
                        setUndo({ post, label: 'Undo template' });
                        const next = applyTemplate(post, template, state.accounts, zone, Date.now());
                        setPost(next);
                        if (template.timing.kind === 'next-free') setMode('next-free');
                        else if (template.timing.kind === 'set') setMode('set');
                      }}
                    >
                      <span className="truncate">{template.name}</span>
                    </DropdownMenuItem>
                  ))}
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onSelect={() => setSaveAsTemplate(true)}>Save as template</DropdownMenuItem>
                  <DropdownMenuItem
                    onSelect={() => {
                      onClose();
                      goTo('templates');
                    }}
                  >
                    Manage templates
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </DialogHeader>
          {post.approval && (
            <div
              className={cn('flex items-center gap-2 border-b px-5 py-2 text-xs', post.approval.status === 'changes' ? 'bg-amber-500/10 text-amber-800 dark:text-amber-300' : 'bg-violet-500/10 text-violet-800 dark:text-violet-300')}
              data-testid="social-composer-approval"
            >
              {post.approval.status === 'changes' ? <MessageSquareWarningIcon className="h-3.5 w-3.5 shrink-0" /> : <HourglassIcon className="h-3.5 w-3.5 shrink-0" />}
              {post.approval.status === 'changes'
                ? `Changes requested${post.approval.note ? `: ${post.approval.note}` : ''}. Change it, then ask again.`
                : "Waiting for approval. Nothing goes out until it's approved."}
            </div>
          )}

          <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[minmax(0,1fr)_400px]">
            <div className="min-h-0 overflow-y-auto px-5 py-4">
              {/* Accounts */}
              <section aria-label="Accounts" className="mb-5">
                <div className="mb-2 flex flex-wrap items-center gap-2">
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Post to</h3>
                  {groups.map((group) => (
                    <button
                      key={group.id}
                      type="button"
                      className="rounded-full border px-2 py-0.5 text-[11px] hover:bg-muted"
                      onClick={() => update({ accountIds: Array.from(new Set([...post.accountIds, ...group.accountIds.filter((id) => accountsById.has(id))])) })}
                      title={`Add every account in ${group.name}`}
                    >
                      {group.name} ({group.accountIds.length})
                    </button>
                  ))}
                  {state.accounts.length > 1 && (
                    <button type="button" className="text-[11px] text-muted-foreground hover:text-foreground" onClick={() => update({ accountIds: post.accountIds.length === state.accounts.length ? [] : state.accounts.map((account) => account.id) })}>
                      {post.accountIds.length === state.accounts.length ? 'Pick none' : 'Pick all'}
                    </button>
                  )}
                </div>
                {state.accounts.length === 0 ? (
                  <div className="flex flex-wrap items-center gap-3 rounded-xl border border-dashed p-3 text-sm">
                    <span className="text-muted-foreground">No accounts connected yet. You can still write and save a draft.</span>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 text-xs"
                      onClick={() => {
                        onClose();
                        goTo('accounts');
                      }}
                    >
                      Connect an account
                    </Button>
                  </div>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {state.accounts.map((account) => {
                      const picked = post.accountIds.includes(account.id);
                      const reason = picked ? issues.find((issue) => issue.level === 'left-out' && issue.network === account.network)?.message : undefined;
                      return (
                        <button
                          key={account.id}
                          type="button"
                          onClick={() => toggleAccount(account.id)}
                          aria-pressed={picked}
                          title={reason ?? (account.status === 'needs-sign-in' ? `Sign in to @${account.handle} again in Accounts` : `@${account.handle} on ${NETWORKS[account.network].name}`)}
                          className={cn(
                            'flex items-center gap-2 rounded-full border py-1 pl-1 pr-3 text-xs transition',
                            picked ? 'border-[hsl(var(--social-accent))] bg-[hsl(var(--social-accent))]/10 font-medium' : 'text-muted-foreground hover:bg-muted',
                            reason && 'border-dashed opacity-70'
                          )}
                        >
                          <AccountAvatar account={account} size={26} dim={!picked} />
                          <span className="max-w-[9rem] truncate">@{account.handle}</span>
                          {account.status === 'needs-sign-in' && <AlertTriangleIcon className="h-3.5 w-3.5 text-amber-600" />}
                        </button>
                      );
                    })}
                  </div>
                )}
              </section>

              {/* Caption, per network */}
              <section aria-label="Caption" className="mb-5">
                {networks.length > 0 && post.kind === 'post' && (
                  <div className="mb-2 flex flex-wrap gap-1 border-b" role="tablist" aria-label="Caption for">
                    <button type="button" role="tab" aria-selected={tab === 'all'} onClick={() => setTab('all')} className={cn('-mb-px border-b-2 px-3 py-1.5 text-xs font-medium', tab === 'all' ? 'border-[hsl(var(--social-accent))] text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground')}>
                      Every network
                    </button>
                    {networks.map((network) => {
                      const own = post.networks[network];
                      const hasIssue = issues.some((issue) => issue.network === network && issue.level === 'error');
                      return (
                        <button
                          key={network}
                          type="button"
                          role="tab"
                          aria-selected={tab === network}
                          onClick={() => {
                            setTab(network);
                            setPreview(network);
                          }}
                          className={cn('-mb-px flex items-center gap-1.5 border-b-2 px-2.5 py-1.5 text-xs font-medium', tab === network ? 'border-[hsl(var(--social-accent))] text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground', leftOut.has(network) && 'opacity-50')}
                        >
                          <NetworkBadge network={network} size={16} />
                          {NETWORKS[network].name}
                          {(own?.caption !== undefined || own?.media) && <span className="h-1.5 w-1.5 rounded-full bg-[hsl(var(--social-accent))]" title="Has its own caption or media" />}
                          {hasIssue && <CircleAlertIcon className="h-3 w-3 text-red-600" />}
                        </button>
                      );
                    })}
                  </div>
                )}
                {post.kind === 'story' ? (
                  <p className="rounded-lg bg-muted/50 p-3 text-sm text-muted-foreground">Stories go out with one picture or video and no caption, on Instagram and Facebook.</p>
                ) : tab === 'all' ? (
                  <CaptionBox
                    id="social-caption"
                    value={post.caption}
                    onChange={(caption) => update({ caption })}
                    networks={networks}
                    accounts={accounts}
                    placeholder="What do you want to say? Add links, @mentions and #hashtags"
                    onSplit={splitThread}
                    onAiCaption={(caption) => {
                      setUndo({ post, label: 'Undo AI' });
                      update({ caption });
                    }}
                    onNetworkCaptions={(captions) => {
                      setUndo({ post, label: 'Undo AI' });
                      setPost((current) => {
                        const parts = { ...current.networks };
                        for (const [network, caption] of Object.entries(captions) as Array<[NetworkId, string]>) parts[network] = { ...(parts[network] ?? {}), caption } as never;
                        return { ...current, networks: parts };
                      });
                    }}
                  />
                ) : (
                  <NetworkPart
                    network={tab}
                    post={post}
                    accounts={accounts.filter((account) => account.network === tab)}
                    onChange={(patch) => updateNetwork(tab, patch)}
                    leftOut={issues.find((issue) => issue.network === tab && issue.level === 'left-out')?.message}
                    hasVideo={mediaFor(post, tab).some((item) => mediaRows.get(item.mediaId)?.kind === 'video')}
                    hasImages={mediaFor(post, tab).some((item) => mediaRows.get(item.mediaId)?.kind === 'image')}
                  />
                )}
              </section>

              {/* Media */}
              {tab === 'all' && (
                <section aria-label="Media" className="mb-5">
                  <ComposerMedia media={post.media} onChange={(media) => update({ media })} label={post.kind === 'story' ? 'The story: one picture or video' : 'Pictures and video'} />
                </section>
              )}

              {/* Follow-ups */}
              {post.kind === 'post' && tab === 'all' && <FollowUps post={post} networks={networks} accounts={accounts} onChange={(followUps) => update({ followUps })} />}

              {/* Each network's settings, for the networks with some, on the main tab */}
              {tab === 'all' && networks.filter((network) => !leftOut.has(network) && network !== 'facebook').length > 0 && (
                <section aria-label="Network settings" className="mb-5">
                  <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Settings for each network</h3>
                  <div className="grid gap-3 md:grid-cols-2">
                    {networks
                      .filter((network) => !leftOut.has(network) && network !== 'facebook')
                      .map((network) => (
                        <div key={network} className="rounded-xl border p-3">
                          <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold">
                            <NetworkBadge network={network} size={16} />
                            {NETWORKS[network].name}
                          </p>
                          <NetworkSettingsForm
                            network={network}
                            settings={post.networks[network]?.settings}
                            onChange={(settings) => updateNetwork(network, { ...(post.networks[network] ?? {}), settings } as never)}
                            kind={post.kind}
                            hasVideo={mediaFor(post, network).some((item) => mediaRows.get(item.mediaId)?.kind === 'video')}
                            hasImages={mediaFor(post, network).some((item) => mediaRows.get(item.mediaId)?.kind === 'image')}
                            accounts={accounts.filter((account) => account.network === network)}
                          />
                        </div>
                      ))}
                  </div>
                </section>
              )}
            </div>

            {/* Previews and checks */}
            <aside className="hidden min-h-0 flex-col border-l bg-muted/30 lg:flex" aria-label="Preview">
              <div className="flex items-center gap-1 overflow-x-auto border-b px-3 py-2">
                {(networks.length > 0 ? networks : (['instagram', 'x', 'tiktok', 'linkedin'] as NetworkId[])).map((network) => (
                  <button
                    key={network}
                    type="button"
                    onClick={() => setPreview(network)}
                    className={cn('rounded-full p-1 transition', shownPreview === network ? 'bg-background shadow ring-1 ring-border' : 'opacity-60 hover:opacity-100', leftOut.has(network) && 'grayscale')}
                    aria-label={`Preview on ${NETWORKS[network].name}`}
                    aria-pressed={shownPreview === network}
                  >
                    <NetworkBadge network={network} size={22} />
                  </button>
                ))}
                {tall && (
                  <label className="ml-auto flex shrink-0 items-center gap-1.5 text-[11px] text-muted-foreground">
                    <Switch checked={safeZones} onCheckedChange={setSafeZones} aria-label="Show what the buttons cover" />
                    Safe zones
                  </label>
                )}
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto p-3">
                {shownPreview || networks.length === 0 ? (
                  <>
                    {networks.length === 0 && <p className="mb-2 text-xs text-muted-foreground">Pick accounts to see the post the way each network shows it.</p>}
                    <PostPreview
                      network={shownPreview ?? preview ?? 'instagram'}
                      account={previewAccount}
                      text={post.kind === 'story' ? '' : captionFor(post, shownPreview ?? 'instagram')}
                      media={previewMedia}
                      kind={post.kind}
                      settings={settingsFor(shownPreview ?? 'instagram', post.networks[shownPreview ?? 'instagram']?.settings as never)}
                      safeZones={safeZones}
                    />
                  </>
                ) : null}
                <Checks issues={issues} timingError={timingError} onPick={(network) => network && setTab(network)} />
              </div>
            </aside>
          </div>

          {/* When it goes out */}
          <footer className="flex flex-wrap items-center gap-3 border-t bg-background px-5 py-3">
            <div className="flex rounded-lg border bg-muted/40 p-0.5" role="radiogroup" aria-label="When">
              {(
                [
                  ['now', 'Post now', SendIcon],
                  ['set', 'Set a time', ClockIcon],
                  ['next-free', 'Next free time', CalendarClockIcon],
                ] as Array<[TimingMode, string, React.ComponentType<{ className?: string }>]>
              ).map(([value, label, Icon]) => (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={mode === value}
                  onClick={() => {
                    setMode(value);
                    if (value === 'set' && !post.at) update({ at: suggestedTime(Date.now()), timeZone: zone });
                    if (value !== 'set' && post.repeat) update({ repeat: null });
                  }}
                  className={cn('flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium', mode === value ? 'bg-background shadow-sm' : 'text-muted-foreground hover:text-foreground')}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {label}
                </button>
              ))}
            </div>
            {mode === 'set' && (
              <div className="flex flex-wrap items-center gap-2">
                <Input
                  type="date"
                  className="h-8 w-[9.5rem] text-xs"
                  value={inputs.date}
                  onChange={(event) => {
                    const at = fromInputs(event.target.value, inputs.time, post.timeZone || zone);
                    if (at) update({ at, timeZone: post.timeZone || zone });
                  }}
                  aria-label="Day"
                />
                <Input
                  type="time"
                  className="h-8 w-[7rem] text-xs"
                  value={inputs.time}
                  onChange={(event) => {
                    const at = fromInputs(inputs.date, event.target.value, post.timeZone || zone);
                    if (at) update({ at, timeZone: post.timeZone || zone });
                  }}
                  aria-label="Time"
                />
                <RepeatControl rule={post.repeat} onChange={(repeat) => update({ repeat })} at={post.at} zone={post.timeZone || zone} />
                {(post.timeZone || zone) !== zone && <span className="text-[11px] text-muted-foreground">{(post.timeZone || zone).replace(/_/g, ' ')} time</span>}
              </div>
            )}
            {mode === 'next-free' && (
              <p className="text-xs text-muted-foreground">
                {!slotsSet ? (
                  <>
                    No weekly times yet.{' '}
                    <button
                      type="button"
                      className="font-medium text-[hsl(var(--social-accent))] underline-offset-2 hover:underline"
                      onClick={() => {
                        onClose();
                        goTo('queue');
                      }}
                    >
                      Set them in Auto-schedule
                    </button>
                  </>
                ) : nextFree ? (
                  <>
                    Takes <span className="font-medium text-foreground">{formatLongDay(nextFree, zone)}, {formatTime(nextFree, zone)}</span>, {relativeTime(nextFree, now)}
                  </>
                ) : (
                  'Every time in the next two months is taken'
                )}
              </p>
            )}
            {mode === 'now' && <p className="text-xs text-muted-foreground">Goes out as soon as you press Post now.</p>}
            <div className="ml-auto flex items-center gap-2">
              {editing && (
                <Button variant="ghost" size="sm" className="h-9 text-red-600 hover:text-red-700 dark:text-red-400" onClick={() => setConfirmDelete(true)}>
                  <Trash2Icon className="mr-1.5 h-3.5 w-3.5" />
                  Delete
                </Button>
              )}
              <Button variant="outline" size="sm" className="h-9" onClick={() => setSaveAsTemplate(true)}>
                Save as template
              </Button>
              {!post.approval && (
                <Button variant="outline" size="sm" className="h-9" onClick={() => void save(true)} disabled={saving !== null}>
                  {saving === 'draft' && <Loader2Icon className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
                  Save draft
                </Button>
              )}
              {!post.approval && mode !== 'now' && (
                <span title={blockedBy ?? 'Keep it from going out until it is approved'} className={cn(blockedBy && 'cursor-not-allowed')}>
                  <Button variant="outline" size="sm" className="h-9" onClick={() => void askForOk()} disabled={!!blockedBy || saving !== null} data-testid="social-ask-approval">
                    <HourglassIcon className="mr-1.5 h-3.5 w-3.5" />
                    Ask for approval
                  </Button>
                </span>
              )}
              <span title={blockedBy ?? undefined} className={cn(blockedBy && 'cursor-not-allowed')}>
                <Button
                  size="sm"
                  className="h-9 bg-[hsl(var(--social-accent))] px-4 text-white hover:bg-[hsl(var(--social-accent))]/90 dark:text-background"
                  onClick={() => void (post.approval ? saveWaiting() : save(false))}
                  disabled={!!blockedBy || saving !== null}
                  data-testid="social-schedule"
                >
                  {saving === 'schedule' ? <Loader2Icon className="mr-1.5 h-4 w-4 animate-spin" /> : mode === 'now' ? <SendIcon className="mr-1.5 h-4 w-4" /> : <CircleCheckIcon className="mr-1.5 h-4 w-4" />}
                  {post.approval ? (post.approval.status === 'changes' ? 'Ask again' : 'Save changes') : primaryLabel}
                </Button>
              </span>
            </div>
            {blockedBy && <p className="basis-full text-right text-[11px] text-red-600 dark:text-red-400">{blockedBy}</p>}
          </footer>
          {saveAsTemplate && <SaveTemplateDialog post={{ ...post, at: mode === 'set' ? post.at : null }} onClose={() => setSaveAsTemplate(false)} />}
          {confirmDelete && (
            <Dialog open onOpenChange={(open) => !open && setConfirmDelete(false)}>
              <DialogContent className="max-w-sm">
                <DialogHeader>
                  <DialogTitle>Delete this post?</DialogTitle>
                  <DialogDescription>{post.repeat ? 'Every run of the series comes off the calendar.' : "It comes off the calendar and won't go out."}</DialogDescription>
                </DialogHeader>
                <DialogFooter>
                  <Button variant="outline" onClick={() => setConfirmDelete(false)}>
                    Keep it
                  </Button>
                  <Button
                    className="bg-red-600 text-white hover:bg-red-700"
                    onClick={() => {
                      void deletePost(post.id).then(() => {
                        setConfirmDelete(false);
                        onClose();
                      });
                    }}
                  >
                    Delete
                  </Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>
          )}
        </DialogContent>
      </Dialog>
    </EditSession.Provider>
  );
}

function Checks({ issues, timingError, onPick }: { issues: PostIssue[]; timingError: string | null; onPick: (network: NetworkId | undefined) => void }) {
  const order: Record<PostIssue['level'], number> = { error: 0, 'left-out': 1, warning: 2, info: 3 };
  const sorted = [...issues].sort((a, b) => order[a.level] - order[b.level]);
  const errors = issues.filter((issue) => issue.level === 'error').length + (timingError ? 1 : 0);
  return (
    <div className="mt-4" aria-label="Checks">
      <p className={cn('mb-2 flex items-center gap-1.5 text-xs font-semibold', errors === 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-700 dark:text-red-400')}>
        {errors === 0 ? <CircleCheckIcon className="h-3.5 w-3.5" /> : <CircleAlertIcon className="h-3.5 w-3.5" />}
        {errors === 0 ? 'Ready to go out' : errors === 1 ? '1 thing to fix first' : `${errors} things to fix first`}
      </p>
      <ul className="flex flex-col gap-1">
        {timingError && (
          <li className="flex gap-2 rounded-md px-2 py-1 text-xs">
            <IssueIcon level="error" />
            <span>{timingError}</span>
          </li>
        )}
        {sorted.map((issue, index) => (
          <li key={`${issue.code}-${issue.network}-${index}`}>
            <button type="button" onClick={() => onPick(issue.network)} className="flex w-full gap-2 rounded-md px-2 py-1 text-left text-xs hover:bg-muted">
              <IssueIcon level={issue.level} />
              {issue.network && <NetworkBadge network={issue.network} size={14} className="mt-0.5" />}
              <span className={cn(issue.level === 'left-out' && 'text-muted-foreground', issue.level === 'info' && 'text-muted-foreground')}>{issue.message}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function NetworkPart({
  network,
  post,
  accounts,
  onChange,
  leftOut,
  hasVideo,
  hasImages,
}: {
  network: NetworkId;
  post: SocialPost;
  accounts: SocialAccount[];
  onChange: (patch: NonNullable<SocialPost['networks'][NetworkId]> | null) => void;
  leftOut?: string;
  hasVideo: boolean;
  hasImages: boolean;
}) {
  const part = post.networks[network] ?? {};
  const name = NETWORKS[network].name;
  const ownCaption = part.caption !== undefined;
  const ownMedia = part.media !== undefined;
  const set = (patch: Partial<typeof part>) => {
    const next = { ...part, ...patch };
    if (next.caption === undefined) delete next.caption;
    if (next.media === undefined) delete next.media;
    onChange(Object.keys(next).length === 0 ? null : (next as never));
  };
  return (
    <div className="flex flex-col gap-4">
      {leftOut && (
        <p className="flex items-center gap-2 rounded-lg bg-muted/60 p-2.5 text-xs text-muted-foreground">
          <InfoIcon className="h-3.5 w-3.5 shrink-0" />
          {leftOut}
        </p>
      )}
      <label className="flex items-center justify-between gap-3">
        <span className="text-sm">Write a different caption for {name}</span>
        <Switch checked={ownCaption} onCheckedChange={(on) => set({ caption: on ? post.caption : undefined })} aria-label={`Write a different caption for ${name}`} />
      </label>
      {ownCaption ? (
        <CaptionBox id={`social-caption-${network}`} value={part.caption ?? ''} onChange={(caption) => set({ caption })} networks={[network]} accounts={accounts} placeholder={`The caption for ${name}`} />
      ) : (
        <div className="rounded-lg border bg-muted/30 p-3">
          <p className="line-clamp-4 whitespace-pre-line text-sm text-muted-foreground">{post.caption || 'Uses the caption for every network, which is empty.'}</p>
          <div className="mt-2">
            <Meters text={post.caption} networks={[network]} accounts={accounts} />
          </div>
        </div>
      )}
      <label className="flex items-center justify-between gap-3">
        <span className="text-sm">Use different pictures or video for {name}</span>
        <Switch checked={ownMedia} onCheckedChange={(on) => set({ media: on ? post.media.map((item) => ({ ...item })) : undefined })} aria-label={`Use different media for ${name}`} />
      </label>
      {ownMedia && <ComposerMedia media={part.media ?? []} onChange={(media) => set({ media })} label={`Media for ${name}`} />}
      {network !== 'facebook' && (
        <div className="rounded-xl border p-3">
          <p className="mb-2 text-xs font-semibold">Settings for {name}</p>
          <NetworkSettingsForm network={network} settings={part.settings} onChange={(settings) => set({ settings } as Partial<typeof part>)} kind={post.kind} hasVideo={hasVideo} hasImages={hasImages} accounts={accounts} />
        </div>
      )}
    </div>
  );
}

function FollowUps({ post, networks, accounts, onChange }: { post: SocialPost; networks: NetworkId[]; accounts: SocialAccount[]; onChange: (followUps: FollowUp[]) => void }) {
  const taking = networks.filter((network) => NETWORKS[network].followUps);
  const list = post.followUps;
  const set = (index: number, patch: Partial<FollowUp>) => onChange(list.map((entry, position) => (position === index ? { ...entry, ...patch } : entry)));
  return (
    <section aria-label="Follow-ups" className="mb-5">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Follow-ups</h3>
        <span className="text-[11px] text-muted-foreground">
          {taking.length > 0 ? `Replies on ${taking.filter((network) => network !== 'linkedin').map((network) => NETWORKS[network].name).join(' and ') || 'none'}${taking.includes('linkedin') ? ', comments on LinkedIn' : ''}` : 'Replies under the post on X and Bluesky, comments on LinkedIn'}
        </span>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="ml-auto h-7 text-xs"
          disabled={list.length >= LIMITS.followUps}
          onClick={() => onChange([...list, { id: newId('fu'), text: '', delay: list.length === 0 ? 0 : 5, media: [] }])}
        >
          <MessageSquarePlusIcon className="mr-1 h-3.5 w-3.5" />
          Add a follow-up
        </Button>
      </div>
      {list.length > 0 && (
        <ol className="flex flex-col gap-2 border-l-2 border-dashed pl-4">
          {list.map((followUp, index) => (
            <li key={followUp.id} className="relative rounded-xl border p-3">
              <span className="absolute -left-[1.4rem] top-3 flex h-5 w-5 items-center justify-center rounded-full bg-background text-[11px] font-semibold ring-2 ring-border">{index + 1}</span>
              <div className="mb-2 flex items-center gap-2">
                <Select value={String(followUp.delay)} onValueChange={(value) => set(index, { delay: Number(value) })}>
                  <SelectTrigger className="h-7 w-48 text-xs" aria-label={`When follow-up ${index + 1} goes out`}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {DELAYS.map(([minutes, label]) => (
                      <SelectItem key={minutes} value={String(minutes)}>
                        {label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <span className="text-[11px] text-muted-foreground">{index === 0 ? 'after the post' : 'after the one before'}</span>
                <button type="button" onClick={() => onChange(list.filter((_, position) => position !== index))} className="ml-auto text-muted-foreground hover:text-foreground" aria-label={`Remove follow-up ${index + 1}`}>
                  <XIcon className="h-4 w-4" />
                </button>
              </div>
              <Textarea value={followUp.text} onChange={(event) => set(index, { text: event.target.value })} rows={3} placeholder="What comes next" className="text-sm" />
              <div className="mt-2 flex flex-wrap items-center gap-1.5" aria-label="Characters per network">
                {taking.map((network) => {
                  const rules = NETWORKS[network];
                  const used = countText(followUp.text, rules.count);
                  const limit = rules.followUps!.limit;
                  return (
                    <span key={network} className={cn('inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[11px] tabular-nums', used > limit ? 'border-red-500/50 bg-red-500/10 font-medium text-red-700 dark:text-red-300' : 'text-muted-foreground')}>
                      <NetworkBadge network={network} size={14} />
                      {used}/{limit}
                    </span>
                  );
                })}
              </div>
              {taking.some((network) => NETWORKS[network].followUps?.media) && (
                <div className="mt-2">
                  <ComposerMedia media={followUp.media} onChange={(media) => set(index, { media })} label="Pictures for X and Bluesky" compact />
                </div>
              )}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

function RepeatControl({ rule, onChange, at, zone }: { rule: RepeatRule | null; onChange: (rule: RepeatRule | null) => void; at: number | null; zone: string }) {
  const runs = rule && at ? repeatRuns({ at, timeZone: zone, repeat: rule }, at, at + 400 * 24 * 60 * 60_000, 4) : [];
  return (
    <div className="flex flex-wrap items-center gap-2">
      <label className="flex items-center gap-1.5 text-xs">
        <Switch checked={!!rule} onCheckedChange={(on) => onChange(on ? { every: 'week', interval: 1, paused: false, skipped: [] } : null)} aria-label="Repeat" />
        <RepeatIcon className="h-3.5 w-3.5 text-muted-foreground" />
        Repeat
      </label>
      {rule && (
        <>
          <Select value={rule.every} onValueChange={(every) => onChange({ ...rule, every: every as RepeatRule['every'], interval: every === 'weekday' ? 1 : rule.interval })}>
            <SelectTrigger className="h-8 w-36 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="weekday">Every weekday</SelectItem>
              <SelectItem value="day">Every few days</SelectItem>
              <SelectItem value="week">Every few weeks</SelectItem>
              <SelectItem value="month">Every few months</SelectItem>
            </SelectContent>
          </Select>
          {rule.every !== 'weekday' && (
            <span className="flex items-center gap-1 text-xs">
              every
              <Input type="number" min={1} max={99} value={rule.interval} onChange={(event) => onChange({ ...rule, interval: Math.max(1, Math.min(99, Number(event.target.value) || 1)) })} className="h-8 w-14 text-xs" aria-label="How many" />
              {rule.every === 'day' ? (rule.interval === 1 ? 'day' : 'days') : rule.every === 'week' ? (rule.interval === 1 ? 'week' : 'weeks') : rule.interval === 1 ? 'month' : 'months'}
            </span>
          )}
          {runs.length > 1 && (
            <span className="text-[11px] text-muted-foreground" title={runs.map((run) => formatDateTime(run.at, zone)).join(', ')}>
              Next: {runs.slice(1, 3).map((run) => formatDateTime(run.at, zone)).join(', ')}
            </span>
          )}
        </>
      )}
    </div>
  );
}
