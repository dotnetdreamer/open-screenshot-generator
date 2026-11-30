"use client";

// Each network's own settings in the post form, beside its caption: what
// TikTok's sharing rules ask apps to show, YouTube's title, privacy and
// "made for kids", Instagram's collaborators, who can reply on X and
// Threads, and Pinterest's board, title and link.

import React, { useEffect, useState } from 'react';
import { Loader2Icon, RefreshCwIcon, XIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib/utils';
import { youtubeTagsLength } from '@/lib/social/counting';
import { LIMITS, settingsFor } from '@/lib/social/networks';
import { pinterestBoards } from '@/lib/social/store';
import type { NetworkId, NetworkSettingsMap, PostKind, SocialAccount } from '@/lib/social/types';
import type { Board } from '@/lib/social/connectors/types';

function Field({ label, hint, children, htmlFor }: { label: string; hint?: React.ReactNode; children: React.ReactNode; htmlFor?: string }) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={htmlFor} className="text-xs font-medium">
        {label}
      </Label>
      {children}
      {hint && <p className="text-[11px] text-muted-foreground">{hint}</p>}
    </div>
  );
}

function Toggle({ label, hint, checked, onChange, disabled }: { label: string; hint?: string; checked: boolean; onChange: (value: boolean) => void; disabled?: boolean }) {
  return (
    <label className={cn('flex items-start justify-between gap-3 rounded-md py-1', disabled && 'opacity-50')}>
      <span className="min-w-0">
        <span className="block text-sm">{label}</span>
        {hint && <span className="block text-[11px] text-muted-foreground">{hint}</span>}
      </span>
      <Switch checked={checked} onCheckedChange={onChange} disabled={disabled} aria-label={label} />
    </label>
  );
}

function Counter({ used, limit }: { used: number; limit: number }) {
  return <span className={cn('text-[11px] tabular-nums', used > limit ? 'font-medium text-red-600 dark:text-red-400' : 'text-muted-foreground')}>{`${used} / ${limit}`}</span>;
}

/** Words typed with Enter or a comma between them, shown as removable chips. */
function ChipsInput({ values, onChange, placeholder, max, prefix = '' }: { values: string[]; onChange: (values: string[]) => void; placeholder: string; max?: number; prefix?: string }) {
  const [draft, setDraft] = useState('');
  const add = (raw: string) => {
    const words = raw
      .split(/[,\n]/)
      .map((word) => word.trim().replace(/^[@#]/, ''))
      .filter(Boolean);
    if (words.length === 0) return;
    const next = Array.from(new Set([...values, ...words]));
    onChange(max ? next.slice(0, max) : next);
    setDraft('');
  };
  return (
    <div className="flex min-h-9 flex-wrap items-center gap-1 rounded-md border bg-background px-2 py-1 focus-within:ring-2 focus-within:ring-ring">
      {values.map((value) => (
        <span key={value} className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-xs">
          {prefix}
          {value}
          <button type="button" className="text-muted-foreground hover:text-foreground" onClick={() => onChange(values.filter((entry) => entry !== value))} aria-label={`Remove ${value}`}>
            <XIcon className="h-3 w-3" />
          </button>
        </span>
      ))}
      {(!max || values.length < max) && (
        <input
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === ',') {
              event.preventDefault();
              add(draft);
            } else if (event.key === 'Backspace' && !draft && values.length > 0) onChange(values.slice(0, -1));
          }}
          onBlur={() => add(draft)}
          placeholder={values.length === 0 ? placeholder : ''}
          className="min-w-[8rem] flex-1 bg-transparent py-1 text-sm outline-none placeholder:text-muted-foreground"
        />
      )}
    </div>
  );
}

const LANGUAGES: Array<[string, string]> = [
  ['en', 'English'],
  ['es', 'Spanish'],
  ['fr', 'French'],
  ['de', 'German'],
  ['it', 'Italian'],
  ['pt', 'Portuguese'],
  ['nl', 'Dutch'],
  ['pl', 'Polish'],
  ['tr', 'Turkish'],
  ['ja', 'Japanese'],
  ['ko', 'Korean'],
  ['zh', 'Chinese'],
  ['ar', 'Arabic'],
  ['hi', 'Hindi'],
  ['ur', 'Urdu'],
  ['ru', 'Russian'],
  ['uk', 'Ukrainian'],
  ['sv', 'Swedish'],
];

export function NetworkSettingsForm({
  network,
  settings: stored,
  onChange,
  kind,
  hasVideo,
  hasImages,
  accounts,
}: {
  network: NetworkId;
  settings: Partial<NetworkSettingsMap[NetworkId]> | undefined;
  onChange: (settings: Partial<NetworkSettingsMap[NetworkId]>) => void;
  kind: PostKind;
  hasVideo: boolean;
  hasImages: boolean;
  /** This network's accounts in the post. */
  accounts: SocialAccount[];
}) {
  const set = <N extends NetworkId>(patch: Partial<NetworkSettingsMap[N]>) => onChange({ ...(stored ?? {}), ...patch } as Partial<NetworkSettingsMap[NetworkId]>);

  if (network === 'tiktok') {
    const value = settingsFor('tiktok', stored as Partial<NetworkSettingsMap['tiktok']>);
    const disclose = value.yourBrand || value.brandedContent;
    return (
      <div className="flex flex-col gap-3">
        <Field label="Send to" hint={value.destination === 'inbox' ? 'TikTok sends you a notice to finish the post in the TikTok app.' : 'The post goes up on your profile at its time.'}>
          <Select value={value.destination} onValueChange={(destination) => set<'tiktok'>({ destination: destination as 'profile' | 'inbox' })}>
            <SelectTrigger className="h-9">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="profile">Your profile, posted at its time</SelectItem>
              <SelectItem value="inbox">Your TikTok inbox, to finish in the app</SelectItem>
            </SelectContent>
          </Select>
        </Field>
        {value.destination === 'profile' && (
          <Field label="Who can watch" hint="TikTok asks you to pick this for every post.">
            <Select value={value.privacy || undefined} onValueChange={(privacy) => set<'tiktok'>({ privacy: privacy as NetworkSettingsMap['tiktok']['privacy'] })}>
              <SelectTrigger className={cn('h-9', !value.privacy && 'text-muted-foreground')} aria-label="Who can watch on TikTok">
                <SelectValue placeholder="Pick who can watch" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="PUBLIC_TO_EVERYONE">Everyone</SelectItem>
                <SelectItem value="MUTUAL_FOLLOW_FRIENDS">Friends</SelectItem>
                <SelectItem value="FOLLOWER_OF_CREATOR">Followers</SelectItem>
                <SelectItem value="SELF_ONLY" disabled={value.brandedContent}>
                  Only you
                </SelectItem>
              </SelectContent>
            </Select>
          </Field>
        )}
        <div className="flex flex-col rounded-lg border px-3 py-1.5">
          <Toggle label="Allow comments" checked={value.allowComments} onChange={(allowComments) => set<'tiktok'>({ allowComments })} />
          {!hasImages && (
            <>
              <Toggle label="Allow Duet" checked={value.allowDuet} onChange={(allowDuet) => set<'tiktok'>({ allowDuet })} />
              <Toggle label="Allow Stitch" checked={value.allowStitch} onChange={(allowStitch) => set<'tiktok'>({ allowStitch })} />
            </>
          )}
        </div>
        <div className="flex flex-col rounded-lg border px-3 py-1.5">
          <Toggle
            label="This post promotes a brand, product or service"
            hint="TikTok labels the post so people know"
            checked={disclose}
            onChange={(on) => set<'tiktok'>(on ? { yourBrand: true } : { yourBrand: false, brandedContent: false })}
          />
          {disclose && (
            <div className="flex flex-col gap-1 pb-1 pl-1">
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={value.yourBrand} onChange={(event) => set<'tiktok'>({ yourBrand: event.target.checked })} />
                Your brand: you&apos;re promoting yourself or your business
              </label>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={value.brandedContent}
                  onChange={(event) => set<'tiktok'>({ brandedContent: event.target.checked, privacy: event.target.checked && value.privacy === 'SELF_ONLY' ? '' : value.privacy })}
                />
                Branded content: someone paid you for the post
              </label>
              <p className="text-[11px] text-muted-foreground">{value.brandedContent ? 'Labelled "Paid partnership" on TikTok.' : 'Labelled "Promotional content" on TikTok.'}</p>
            </div>
          )}
        </div>
        {hasImages && (
          <Field label="Photo post title" hint={<Counter used={value.title.length} limit={LIMITS.tiktokPhotoTitle} />}>
            <Input value={value.title} onChange={(event) => set<'tiktok'>({ title: event.target.value })} placeholder="A short title above the photos" />
          </Field>
        )}
      </div>
    );
  }

  if (network === 'instagram') {
    const value = settingsFor('instagram', stored as Partial<NetworkSettingsMap['instagram']>);
    if (kind === 'story') return <p className="text-xs text-muted-foreground">A story shows one picture or video for a day, without a caption.</p>;
    return (
      <div className="flex flex-col gap-3">
        {hasVideo && <Toggle label="Also show the Reel in your feed" hint="Off keeps it on the Reels tab only" checked={value.shareToFeed} onChange={(shareToFeed) => set<'instagram'>({ shareToFeed })} />}
        <Field label="Collaborators" hint="Up to 3. Each one gets an invite, and the post shows on their profile once they say yes.">
          <ChipsInput values={value.collaborators} onChange={(collaborators) => set<'instagram'>({ collaborators })} placeholder="Type a username and press Enter" max={LIMITS.instagramCollaborators} prefix="@" />
        </Field>
      </div>
    );
  }

  if (network === 'youtube') {
    const value = settingsFor('youtube', stored as Partial<NetworkSettingsMap['youtube']>);
    const tags = youtubeTagsLength(value.tags);
    return (
      <div className="flex flex-col gap-3">
        <Field label="Title" htmlFor="yt-title" hint={<Counter used={Array.from(value.title).length} limit={LIMITS.youtubeTitle} />}>
          <Input id="yt-title" value={value.title} onChange={(event) => set<'youtube'>({ title: event.target.value })} placeholder="What the video is about" />
        </Field>
        <Field label="Who can watch">
          <Select value={value.privacy} onValueChange={(privacy) => set<'youtube'>({ privacy: privacy as NetworkSettingsMap['youtube']['privacy'] })}>
            <SelectTrigger className="h-9">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="public">Public: anyone can find it</SelectItem>
              <SelectItem value="unlisted">Unlisted: only people with the link</SelectItem>
              <SelectItem value="private">Private: only you</SelectItem>
            </SelectContent>
          </Select>
        </Field>
        <Field label="Is it made for kids?" hint="YouTube asks this of every video. Videos for kids get no comments and no personalised ads.">
          <div className="flex gap-2">
            {[
              [false, "No, it's not made for kids"],
              [true, "Yes, it's made for kids"],
            ].map(([kids, label]) => (
              <button
                key={String(kids)}
                type="button"
                onClick={() => set<'youtube'>({ madeForKids: kids as boolean })}
                className={cn('flex-1 rounded-md border px-3 py-2 text-left text-xs', value.madeForKids === kids ? 'border-[hsl(var(--social-accent))] bg-[hsl(var(--social-accent))]/10 font-medium' : 'hover:bg-muted')}
                aria-pressed={value.madeForKids === kids}
              >
                {label as string}
              </button>
            ))}
          </div>
        </Field>
        <Field label="Tags" hint={<Counter used={tags} limit={LIMITS.youtubeTags} />}>
          <ChipsInput values={value.tags} onChange={(next) => set<'youtube'>({ tags: next })} placeholder="Type a tag and press Enter" />
        </Field>
        <p className="text-[11px] text-muted-foreground">A tall video of 3 minutes or less goes out as a Short.</p>
      </div>
    );
  }

  if (network === 'x') {
    const value = settingsFor('x', stored as Partial<NetworkSettingsMap['x']>);
    return (
      <div className="flex flex-col gap-3">
        <Field label="Who can reply">
          <Select value={value.replySettings} onValueChange={(replySettings) => set<'x'>({ replySettings: replySettings as NetworkSettingsMap['x']['replySettings'] })}>
            <SelectTrigger className="h-9">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="everyone">Everyone</SelectItem>
              <SelectItem value="following">Accounts you follow</SelectItem>
              <SelectItem value="mentionedUsers">Only accounts you mention</SelectItem>
            </SelectContent>
          </Select>
        </Field>
        <Field label="Post to a community" hint="Paste the community's link. The post goes there instead of your timeline.">
          <Input value={value.communityUrl} onChange={(event) => set<'x'>({ communityUrl: event.target.value })} placeholder="https://x.com/i/communities/..." />
        </Field>
        {accounts.some((account) => account.premium) && <p className="text-[11px] text-muted-foreground">X Premium accounts can post up to 25,000 characters.</p>}
      </div>
    );
  }

  if (network === 'threads') {
    const value = settingsFor('threads', stored as Partial<NetworkSettingsMap['threads']>);
    return (
      <div className="flex flex-col gap-3">
        <Field label="Topic" hint={<Counter used={Array.from(value.topic).length} limit={LIMITS.threadsTopic} />}>
          <Input value={value.topic} onChange={(event) => set<'threads'>({ topic: event.target.value })} placeholder="One topic, such as App design" />
        </Field>
        <Field label="Who can reply">
          <Select value={value.replyControl} onValueChange={(replyControl) => set<'threads'>({ replyControl: replyControl as NetworkSettingsMap['threads']['replyControl'] })}>
            <SelectTrigger className="h-9">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="everyone">Everyone</SelectItem>
              <SelectItem value="accounts_you_follow">Profiles you follow</SelectItem>
              <SelectItem value="mentioned_only">Only profiles you mention</SelectItem>
            </SelectContent>
          </Select>
        </Field>
      </div>
    );
  }

  if (network === 'pinterest') {
    const value = settingsFor('pinterest', stored as Partial<NetworkSettingsMap['pinterest']>);
    return <PinterestFields value={value} accounts={accounts} onChange={(patch) => set<'pinterest'>(patch)} />;
  }

  if (network === 'linkedin') {
    const value = settingsFor('linkedin', stored as Partial<NetworkSettingsMap['linkedin']>);
    return (
      <Field label="Who can see it">
        <Select value={value.visibility} onValueChange={(visibility) => set<'linkedin'>({ visibility: visibility as NetworkSettingsMap['linkedin']['visibility'] })}>
          <SelectTrigger className="h-9">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="PUBLIC">Anyone on or off LinkedIn</SelectItem>
            <SelectItem value="CONNECTIONS">Your connections only</SelectItem>
          </SelectContent>
        </Select>
      </Field>
    );
  }

  if (network === 'bluesky') {
    const value = settingsFor('bluesky', stored as Partial<NetworkSettingsMap['bluesky']>);
    return (
      <Field label="Language" hint="Helps people who follow feeds in that language find the post.">
        <Select value={value.languages[0] ?? 'none'} onValueChange={(code) => set<'bluesky'>({ languages: code === 'none' ? [] : [code] })}>
          <SelectTrigger className="h-9">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="none">Not set</SelectItem>
            {LANGUAGES.map(([code, name]) => (
              <SelectItem key={code} value={code}>
                {name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
    );
  }

  return <p className="text-xs text-muted-foreground">Facebook takes the post as it is. Pages can also get stories: switch Post as to Story.</p>;
}

function PinterestFields({ value, accounts, onChange }: { value: NetworkSettingsMap['pinterest']; accounts: SocialAccount[]; onChange: (patch: Partial<NetworkSettingsMap['pinterest']>) => void }) {
  const account = accounts[0];
  const [boards, setBoards] = useState<Board[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const load = React.useCallback(() => {
    if (!account) return;
    setLoading(true);
    setError(null);
    pinterestBoards(account.id)
      .then(setBoards)
      .catch((reason: unknown) => setError(reason instanceof Error ? reason.message : "The boards couldn't be read"))
      .finally(() => setLoading(false));
  }, [account]);
  useEffect(() => {
    load();
  }, [load]);
  return (
    <div className="flex flex-col gap-3">
      <Field label="Board" hint={error ?? (account ? undefined : 'Connect a Pinterest account to pick a board.')}>
        <div className="flex gap-2">
          <Select
            value={value.boardId || undefined}
            onValueChange={(boardId) => onChange({ boardId, boardName: boards?.find((board) => board.id === boardId)?.name ?? '' })}
            disabled={!boards || boards.length === 0}
          >
            <SelectTrigger className={cn('h-9 flex-1', !value.boardId && 'text-muted-foreground')} aria-label="Pinterest board">
              <SelectValue placeholder={loading ? 'Reading your boards' : boards && boards.length === 0 ? 'No boards yet. Make one on Pinterest' : 'Pick a board'} />
            </SelectTrigger>
            <SelectContent>
              {(boards ?? []).map((board) => (
                <SelectItem key={board.id} value={board.id}>
                  {board.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button type="button" variant="outline" size="icon" className="h-9 w-9" onClick={load} disabled={!account || loading} aria-label="Read the boards again">
            {loading ? <Loader2Icon className="h-4 w-4 animate-spin" /> : <RefreshCwIcon className="h-4 w-4" />}
          </Button>
        </div>
      </Field>
      <Field label="Title" hint={<Counter used={Array.from(value.title).length} limit={LIMITS.pinterestTitle} />}>
        <Input value={value.title} onChange={(event) => onChange({ title: event.target.value })} placeholder="What the Pin shows" />
      </Field>
      <Field label="Link" hint="The page the Pin opens, such as your app's store page.">
        <Input value={value.link} onChange={(event) => onChange({ link: event.target.value })} placeholder="https://" inputMode="url" />
      </Field>
    </div>
  );
}
