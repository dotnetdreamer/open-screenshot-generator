"use client";

// Bulk tools: up to 50 files at once, each its own post. One caption
// template for the batch ({name} is the file's name, {n} its number, {date}
// the day it goes out), put in place of each caption or after it, for every
// post or the picked ones. Auto-schedule gives each post the next free time;
// posts that don't fit keep the time they had, and the page says how many. A
// CSV can give each file its own caption, day, time and networks. "Post as
// Stories" sends the batch to Instagram and Facebook as stories, with no
// caption. A video row has Quick edit (trim, crop to a shape, mute). Any row
// opens in New post for the rest.

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { DownloadIcon, FileSpreadsheetIcon, ImagesIcon, Loader2Icon, MonitorSmartphoneIcon, PencilIcon, ScissorsIcon, SquareStackIcon, Trash2Icon, UploadIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { SocialTextarea as Textarea } from './SocialShared';
import { useToast } from '@/hooks/use-toast';
import { saveBlobToDisk } from '@/lib/desktop';
import { cn } from '@/lib/utils';
import { applyTemplate, csvNetworks, fileStem, fillTemplate, matchRows, readBulkCsv, rowTime, sampleCsv, type CsvRow } from '@/lib/social/bulk';
import { newId, type MediaRow } from '@/lib/social/db';
import { LIMITS, NETWORKS } from '@/lib/social/networks';
import { MINUTE } from '@/lib/social/schedule';
import { PostRefusedError, addMedia, blankPost, canHostPictures, freeTimes, holdMedia, letGoMedia, releaseEditedCopies, savePost } from '@/lib/social/store';
import { fromZoned, zoned } from '@/lib/social/tz';
import type { NetworkId, PostKind, SocialAccount, SocialPost, VideoEditSettings } from '@/lib/social/types';
import { validatePost, type MediaInfo } from '@/lib/social/validate';
import { LibraryPicker, MEDIA_ACCEPT, ProjectPicker } from './ComposerMedia';
import { AccountAvatar, NetworkBadge, SectionHeader, formatDateTime, formatDay, useSocialView } from './SocialShared';
import { VideoQuickEdit } from './VideoQuickEdit';

interface Row {
  key: string;
  /** The post this row becomes, the same on every try, so a batch saved again after a failure never makes a second post. */
  postId: string;
  /** Why the CSV holds this row back as a draft: it names a network the app doesn't know. */
  csvHold?: string;
  /** The file the post sends: the one added, or its Quick edit. */
  media: MediaRow;
  /** The file added, when `media` is its Quick edit. */
  original?: MediaRow;
  videoEdit?: VideoEditSettings;
  caption: string;
  /** A time from the CSV, or picked by hand. */
  at: number | null;
  /** Networks from the CSV, which only narrow the ticked accounts (empty: none); left out means every ticked account. */
  networks?: NetworkId[];
  picked: boolean;
}

type Timing = 'auto' | 'spaced' | 'own';

/** The file as it was added: names, the CSV and {name} go by it, edited or not. */
function fileOf(row: Row): MediaRow {
  return row.original ?? row.media;
}

/** A datetime-local value read in the calendar's zone. */
function readLocal(value: string, zone: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(value);
  if (!match) return null;
  const [, year, month, day, hour, minute] = match.map(Number);
  return fromZoned({ year, month, day, hour, minute }, zone);
}

/** An instant as a datetime-local value in the calendar's zone. */
function writeLocal(at: number, zone: string): string {
  const wall = zoned(at, zone);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${wall.year}-${pad(wall.month)}-${pad(wall.day)}T${pad(wall.hour)}:${pad(wall.minute)}`;
}

export function SocialBulk() {
  const { state, now, desktop, openComposer } = useSocialView();
  const { toast } = useToast();
  const zone = state.zone;
  const input = useRef<HTMLInputElement>(null);
  const csvInput = useRef<HTMLInputElement>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [accountIds, setAccountIds] = useState<string[]>(() => state.accounts.filter((account) => account.status === 'ok').map((account) => account.id));
  const [kind, setKind] = useState<PostKind>('post');
  const [template, setTemplate] = useState('');
  const [templateMode, setTemplateMode] = useState<'replace' | 'append'>('replace');
  const [templateFor, setTemplateFor] = useState<'all' | 'picked'>('all');
  const [timing, setTiming] = useState<Timing>((state.workspace?.slots.length ?? 0) > 0 ? 'auto' : 'spaced');
  const [start, setStart] = useState(() => writeLocal(Math.ceil((now + 60 * MINUTE) / (60 * MINUTE)) * 60 * MINUTE, zone));
  const [every, setEvery] = useState(24);
  const [busy, setBusy] = useState<'files' | 'schedule' | null>(null);
  const [picker, setPicker] = useState<'library' | 'project' | null>(null);
  const [quickEdit, setQuickEdit] = useState<string | null>(null);
  // The batch's files stay while the page is open. Quick edit videos made or replaced here leave the
  // library once the batch is saved, cleared or the page closes, unless something still uses them.
  const formId = useMemo(() => newId('form'), []);
  const touchedEdits = useRef(new Set<string>());
  const letGoOfEdits = () => {
    const ids = Array.from(touchedEdits.current);
    touchedEdits.current.clear();
    void releaseEditedCopies(ids);
  };
  useEffect(() => holdMedia(formId, rows.flatMap((row) => (row.original ? [row.media.id, row.original.id] : [row.media.id]))), [formId, rows]);
  useEffect(
    () => () => {
      letGoMedia(formId);
      void releaseEditedCopies(Array.from(touchedEdits.current));
    },
    [formId]
  );
  const [problems, setProblems] = useState<string[]>([]);

  const accounts = useMemo(() => state.accounts.filter((account) => accountIds.includes(account.id)), [state.accounts, accountIds]);

  const addRows = (media: MediaRow[]) => {
    setRows((current) => {
      const room = LIMITS.bulkFiles - current.length;
      if (media.length > room) toast({ title: 'A batch takes up to 50 files', description: `${media.length - room} files were left out.` });
      return [...current, ...media.slice(0, Math.max(0, room)).map((row) => ({ key: newId('row'), postId: newId('post'), media: row, caption: '', at: null, picked: false }))];
    });
  };

  const upload = async (files: File[]) => {
    if (files.length === 0) return;
    setBusy('files');
    try {
      const result = await addMedia(files.slice(0, LIMITS.bulkFiles - rows.length));
      addRows(result.added);
      if (result.problems.length > 0) toast({ title: 'Some files were left out', description: result.problems.join('. ') });
    } finally {
      setBusy(null);
    }
  };

  // When each row would go out, before anything is saved.
  const times = useMemo(() => {
    const out = new Map<string, number | null>();
    if (timing === 'own') {
      for (const row of rows) out.set(row.key, row.at);
      return out;
    }
    if (timing === 'spaced') {
      const first = readLocal(start, zone);
      rows.forEach((row, index) => out.set(row.key, first !== null ? first + index * every * 60 * MINUTE : null));
      return out;
    }
    // Auto-schedule: rows with a CSV time keep it; the rest take free times in order.
    const free = freeTimes(rows.filter((row) => row.at === null).length, undefined, now);
    let next = 0;
    for (const row of rows) out.set(row.key, row.at ?? free[next++] ?? null);
    return out;
  }, [rows, timing, start, every, now, state.posts]);

  const fitting = rows.filter((row) => times.get(row.key) !== null).length;

  const postFor = (row: Row, index: number): SocialPost => {
    const at = times.get(row.key) ?? null;
    const post = blankPost(at);
    // A CSV's networks narrow the accounts ticked under Post to. They never add one the person didn't tick.
    const rowAccounts = row.networks ? accounts.filter((account) => row.networks!.includes(account.network)) : accounts;
    const target = kind === 'story' ? rowAccounts.filter((account) => account.network === 'instagram' || account.network === 'facebook') : rowAccounts;
    return {
      ...post,
      id: row.postId,
      state: at === null || row.csvHold ? 'draft' : 'scheduled',
      timing: timing === 'auto' && row.at === null ? 'next-free' : 'set',
      kind,
      accountIds: target.map((account) => account.id),
      caption: kind === 'story' ? '' : row.caption,
      media: [{ mediaId: row.media.id, ...(row.videoEdit ? { videoEdit: row.videoEdit } : {}) }],
      createdAt: Date.now() + index,
    };
  };

  const infos = useMemo(() => new Map<string, MediaInfo>(rows.map((row) => [row.media.id, row.media])), [formId, rows]);
  const issuesFor = (row: Row, index: number) => {
    const post = postFor(row, index);
    const postAccounts = state.accounts.filter((account) => post.accountIds.includes(account.id));
    return validatePost(post, { accounts: postAccounts, media: infos, now: Date.now(), desktop, publicMedia: canHostPictures(state), scheduling: true }).filter((issue) => issue.level === 'error');
  };

  const applyCaptionTemplate = () => {
    setRows((current) =>
      current.map((row, index) => {
        if (templateFor === 'picked' && !row.picked) return row;
        const at = times.get(row.key) ?? null;
        const filled = fillTemplate(template, { name: fileStem(fileOf(row).name), n: index + 1, date: at ? formatDay(at, zone) : '' });
        return { ...row, caption: applyTemplate(row.caption, filled, templateMode) };
      })
    );
  };

  const readCsv = async (file: File) => {
    const text = await file.text();
    const read = readBulkCsv(text);
    const matched = matchRows(read.rows, rows.map((row) => fileOf(row).name));
    const unmatched = read.rows.filter((csv) => !Array.from(matched.values()).includes(csv)).map((csv) => `Line ${csv.line}: no file called ${csv.file} in the batch`);
    const bad: string[] = [];
    setRows((current) =>
      current.map((row) => {
        const csv: CsvRow | undefined = matched.get(fileOf(row).name);
        if (!csv) return row;
        const at = csv.date ? rowTime(csv, zone, (state.workspace?.slots[0]?.minute ?? 12 * 60)) : null;
        if (csv.date && at === null) bad.push(`Line ${csv.line}: the date or time couldn't be read`);
        const read = csvNetworks(csv, { networks: row.networks, hold: row.csvHold });
        return { ...row, caption: csv.caption ?? row.caption, at: at ?? row.at, networks: read.networks, csvHold: read.hold };
      })
    );
    setProblems([...read.problems, ...unmatched, ...bad]);
    if (matched.size > 0) {
      setTiming((current) => (read.rows.some((row) => row.date) && current === 'spaced' ? 'own' : current));
      toast({ title: `The CSV filled in ${matched.size === 1 ? '1 post' : `${matched.size} posts`}` });
    }
  };

  const scheduleAll = async () => {
    setBusy('schedule');
    let scheduled = 0;
    let drafts = 0;
    let unfit = 0;
    let failure: string | null = null;
    // One at a time, each saved row leaving the batch at once. A row keeps its post's id on every try, so
    // trying again after a failure saves the rest and never makes a second post of one already saved.
    for (const [index, row] of rows.entries()) {
      const post = postFor(row, index);
      const draft = issuesFor(row, index).length > 0 || post.at === null || !!row.csvHold;
      try {
        await savePost(draft ? { ...post, state: 'draft' } : post);
      } catch (error) {
        console.error('Social: a post from the batch was not saved', error);
        failure = error instanceof PostRefusedError ? error.message : "It couldn't be saved on this computer";
        break;
      }
      if (post.at === null) unfit += 1;
      if (draft) drafts += 1;
      else scheduled += 1;
      setRows((current) => current.filter((entry) => entry.key !== row.key));
    }
    setBusy(null);
    if (failure) {
      const saved = scheduled + drafts;
      // The rest keep the times they were given: worked out again from the shorter batch, spaced times would
      // move up a place and the next row would take the time of a post already saved.
      if (saved > 0) {
        setRows((current) => current.map((entry) => ({ ...entry, at: times.get(entry.key) ?? entry.at })));
        setTiming('own');
      }
      toast({
        title: saved === 0 ? "The posts weren't saved" : `${saved === 1 ? '1 post' : `${saved} posts`} saved, the rest weren't`,
        description: `${failure}. The rest are still in the batch${saved > 0 ? ' with the times they had' : ''}, so you can try again.`,
      });
      return;
    }
    // Every row is a saved post now: Quick edit videos none of them uses can go.
    holdMedia(formId, []);
    letGoOfEdits();
    toast({
      title: scheduled === 1 ? '1 post scheduled' : `${scheduled} posts scheduled`,
      description: [drafts > 0 ? `${drafts === 1 ? '1 post was' : `${drafts} posts were`} saved as drafts${unfit > 0 ? `, ${unfit} because no free time was left` : ''}. Open them on the calendar to finish.` : '', 'Find them on the calendar.'].filter(Boolean).join(' '),
    });
  };

  const pickedCount = rows.filter((row) => row.picked).length;

  return (
    <div>
      <SectionHeader
        title="Bulk tools"
        hint="Schedule a week of posts at once. Drop in up to 50 files, write one caption for all of them, and let Auto-schedule give each one a time."
        actions={
          rows.length > 0 && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                holdMedia(formId, []);
                setRows([]);
                letGoOfEdits();
              }}
            >
              Clear the batch
            </Button>
          )
        }
      />

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="flex min-w-0 flex-col gap-3">
          <div
            className="flex flex-wrap items-center gap-2 rounded-xl border border-dashed p-4"
            onDragOver={(event) => event.dataTransfer.types.includes('Files') && event.preventDefault()}
            onDrop={(event) => {
              event.preventDefault();
              void upload(Array.from(event.dataTransfer.files));
            }}
          >
            <SquareStackIcon className="h-6 w-6 text-muted-foreground" />
            <p className="min-w-0 flex-1 text-sm text-muted-foreground">
              {rows.length === 0 ? 'Drop pictures or videos here: MP4 or MOV up to 5 minutes, JPG or PNG.' : `${rows.length} of ${LIMITS.bulkFiles} files in this batch`}
            </p>
            <Button size="sm" variant="outline" onClick={() => input.current?.click()} disabled={busy !== null || rows.length >= LIMITS.bulkFiles}>
              {busy === 'files' ? <Loader2Icon className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <UploadIcon className="mr-1.5 h-3.5 w-3.5" />}
              Upload
            </Button>
            <Button size="sm" variant="outline" onClick={() => setPicker('library')} disabled={rows.length >= LIMITS.bulkFiles}>
              <ImagesIcon className="mr-1.5 h-3.5 w-3.5" />
              Library
            </Button>
            <Button size="sm" variant="outline" onClick={() => setPicker('project')}>
              <MonitorSmartphoneIcon className="mr-1.5 h-3.5 w-3.5" />
              From the open project
            </Button>
            <input ref={input} type="file" multiple accept={MEDIA_ACCEPT} className="hidden" onChange={(event) => {
              const files = Array.from(event.target.files ?? []);
              event.target.value = '';
              void upload(files);
            }} />
          </div>

          {rows.length === 0 && (
            <ol className="grid gap-3 sm:grid-cols-3">
              {[
                ['Add up to 50 files', 'Pictures, videos, or the artboards of the project open in the editor. Each one becomes its own post.'],
                ['Write one caption', 'Use {name}, {n} and {date} so each post gets its own words. Or import a CSV with a caption for each file.'],
                ['Schedule them all', 'Auto-schedule gives each post the next free weekly time. Any row opens in New post for the rest.'],
              ].map(([title, body], index) => (
                <li key={title} className="rounded-xl border bg-card p-4">
                  <span className="mb-2 flex h-7 w-7 items-center justify-center rounded-full bg-[hsl(var(--social-accent))]/10 text-sm font-semibold text-[hsl(var(--social-accent))]">{index + 1}</span>
                  <p className="text-sm font-medium">{title}</p>
                  <p className="mt-1 text-xs text-muted-foreground">{body}</p>
                </li>
              ))}
            </ol>
          )}

          {rows.length > 0 && (
            <div className="overflow-hidden rounded-xl border">
              <table className="w-full text-sm">
                <thead className="bg-muted/50 text-left text-[11px] uppercase tracking-wide text-muted-foreground">
                  <tr>
                    <th className="w-8 px-2 py-2">
                      <input type="checkbox" aria-label="Pick every post" checked={pickedCount === rows.length} onChange={(event) => setRows((current) => current.map((row) => ({ ...row, picked: event.target.checked })))} />
                    </th>
                    <th className="px-2 py-2">File</th>
                    <th className="px-2 py-2">Caption</th>
                    <th className="w-44 px-2 py-2">Goes out</th>
                    <th className="w-20 px-2 py-2" />
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row, index) => {
                    const at = times.get(row.key) ?? null;
                    const errors = issuesFor(row, index);
                    const unticked = (row.networks ?? []).filter((network) => !accounts.some((account) => account.network === network));
                    return (
                      <tr key={row.key} className="border-t align-top">
                        <td className="px-2 py-2">
                          <input type="checkbox" aria-label={`Pick ${fileOf(row).name}`} checked={row.picked} onChange={(event) => setRows((current) => current.map((entry) => (entry.key === row.key ? { ...entry, picked: event.target.checked } : entry)))} />
                        </td>
                        <td className="px-2 py-2">
                          <div className="flex w-40 items-center gap-2">
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            {row.media.thumb && (
                              <span className="relative shrink-0">
                                <img src={row.media.thumb} alt="" className="h-12 w-12 rounded-md object-cover ring-1 ring-border" />
                                {row.videoEdit && <span className="absolute bottom-0.5 right-0.5 rounded bg-[hsl(var(--social-accent))] px-1 text-[9px] font-medium text-white">Edited</span>}
                              </span>
                            )}
                            <div className="min-w-0">
                              <p className="truncate text-xs font-medium">{index + 1}. {fileOf(row).name}</p>
                              {row.networks && (
                                <span className="mt-1 flex gap-0.5">
                                  {row.networks.map((network) => (
                                    <NetworkBadge key={network} network={network} size={14} />
                                  ))}
                                </span>
                              )}
                            </div>
                          </div>
                        </td>
                        <td className="px-2 py-2">
                          {kind === 'story' ? (
                            <span className="text-xs text-muted-foreground">Stories have no caption</span>
                          ) : (
                            <Textarea value={row.caption} rows={2} onChange={(event) => setRows((current) => current.map((entry) => (entry.key === row.key ? { ...entry, caption: event.target.value } : entry)))} className="min-h-[3rem] text-xs" placeholder="Caption" />
                          )}
                          {errors.length > 0 && <p className="mt-1 text-[11px] text-red-600 dark:text-red-400" title={errors.map((issue) => issue.message).join('. ')}>{errors[0].message}{errors.length > 1 ? `, and ${errors.length - 1} more` : ''}</p>}
                          {unticked.length > 0 && (
                            <p className="mt-1 text-[11px] text-amber-700 dark:text-amber-400" data-testid="social-bulk-unticked">
                              The CSV names {unticked.map((network) => NETWORKS[network].name).join(' and ')}, but no account there is ticked under Post to, so this post skips it
                            </p>
                          )}
                          {row.csvHold && (
                            <p className="mt-1 text-[11px] text-amber-700 dark:text-amber-400" data-testid="social-bulk-held">
                              {row.csvHold}
                            </p>
                          )}
                        </td>
                        <td className="px-2 py-2 text-xs">
                          {timing === 'own' ? (
                            <Input
                              type="datetime-local"
                              className="h-8 text-xs"
                              value={row.at ? writeLocal(row.at, zone) : ''}
                              onChange={(event) => {
                                const value = readLocal(event.target.value, zone);
                                setRows((current) => current.map((entry) => (entry.key === row.key ? { ...entry, at: value } : entry)));
                              }}
                              aria-label={`When ${fileOf(row).name} goes out`}
                            />
                          ) : at ? (
                            <span className="tabular-nums">{formatDateTime(at, zone)}</span>
                          ) : (
                            <span className="text-amber-700 dark:text-amber-400">No free time left: saved as a draft</span>
                          )}
                        </td>
                        <td className="px-2 py-2">
                          <div className="flex justify-end gap-1">
                            {row.media.kind === 'video' && (
                              <Button size="icon" variant="ghost" className="h-7 w-7" title="Trim, crop or mute this video" onClick={() => setQuickEdit(row.key)} aria-label={`Quick edit ${fileOf(row).name}`}>
                                <ScissorsIcon className="h-3.5 w-3.5" />
                              </Button>
                            )}
                            <Button
                              size="icon"
                              variant="ghost"
                              className="h-7 w-7"
                              title="Open in New post for a caption per network, other networks, a time of its own or a repeat"
                              onClick={() => {
                                openComposer({ post: { ...postFor(row, index), state: 'draft' } });
                                setRows((current) => current.filter((entry) => entry.key !== row.key));
                              }}
                              aria-label={`Open ${fileOf(row).name} in New post`}
                            >
                              <PencilIcon className="h-3.5 w-3.5" />
                            </Button>
                            <Button size="icon" variant="ghost" className="h-7 w-7 text-muted-foreground hover:text-red-600" onClick={() => setRows((current) => current.filter((entry) => entry.key !== row.key))} aria-label={`Take ${fileOf(row).name} out of the batch`}>
                              <Trash2Icon className="h-3.5 w-3.5" />
                            </Button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <aside className="flex flex-col gap-3">
          <section className="rounded-xl border bg-card p-3">
            <p className="mb-2 text-xs font-semibold">Post to</p>
            <div className="flex flex-wrap gap-1.5">
              {state.accounts.map((account: SocialAccount) => {
                const picked = accountIds.includes(account.id);
                return (
                  <button key={account.id} type="button" onClick={() => setAccountIds((current) => (picked ? current.filter((id) => id !== account.id) : [...current, account.id]))} className={cn('rounded-full p-0.5', picked ? 'ring-2 ring-[hsl(var(--social-accent))]' : 'opacity-50')} aria-pressed={picked} title={`@${account.handle} on ${NETWORKS[account.network].name}`}>
                    <AccountAvatar account={account} size={28} />
                  </button>
                );
              })}
              {state.accounts.length === 0 && <p className="text-xs text-muted-foreground">Connect accounts in Accounts. Without them the batch is saved as drafts.</p>}
            </div>
            <div className="mt-3 flex items-center gap-2">
              <span className="text-xs">Post as</span>
              <Select value={kind} onValueChange={(value) => setKind(value as PostKind)}>
                <SelectTrigger className="h-8 flex-1 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="post">Posts</SelectItem>
                  <SelectItem value="story">Stories, on Instagram and Facebook</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </section>

          {kind === 'post' && (
            <section className="rounded-xl border bg-card p-3">
              <p className="mb-1 text-xs font-semibold">Caption template</p>
              <p className="mb-2 text-[11px] text-muted-foreground">
                {'{name}'} is the file&apos;s name, {'{n}'} its number, {'{date}'} the day it goes out.
              </p>
              <Textarea value={template} onChange={(event) => setTemplate(event.target.value)} rows={4} placeholder={'Day {n}: {name}\n\n#buildinpublic #indiedev'} className="text-sm" />
              <div className="mt-2 grid grid-cols-1 gap-2">
                <Select value={templateMode} onValueChange={(value) => setTemplateMode(value as 'replace' | 'append')}>
                  <SelectTrigger className="h-8 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="replace">Instead of each caption</SelectItem>
                    <SelectItem value="append">After each caption</SelectItem>
                  </SelectContent>
                </Select>
                <Select value={templateFor} onValueChange={(value) => setTemplateFor(value as 'all' | 'picked')}>
                  <SelectTrigger className="h-8 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">For every post</SelectItem>
                    <SelectItem value="picked">For the picked ones</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <Button size="sm" variant="outline" className="mt-2 w-full" onClick={applyCaptionTemplate} disabled={!template.trim() || rows.length === 0 || (templateFor === 'picked' && pickedCount === 0)}>
                {templateFor === 'picked' ? `Put it on ${pickedCount === 1 ? '1 post' : `${pickedCount} posts`}` : 'Put it on every post'}
              </Button>
            </section>
          )}

          <section className="rounded-xl border bg-card p-3">
            <p className="mb-2 text-xs font-semibold">When they go out</p>
            <div className="flex flex-col gap-1.5 text-sm">
              <label className="flex items-start gap-2">
                <input type="radio" name="bulk-timing" checked={timing === 'auto'} onChange={() => setTiming('auto')} className="mt-1" />
                <span>
                  Auto-schedule
                  <span className="block text-[11px] text-muted-foreground">{(state.workspace?.slots.length ?? 0) > 0 ? 'Each post takes the next free weekly time.' : 'Set your weekly times in Auto-schedule first.'}</span>
                </span>
              </label>
              <label className="flex items-start gap-2">
                <input type="radio" name="bulk-timing" checked={timing === 'spaced'} onChange={() => setTiming('spaced')} className="mt-1" />
                <span className="flex-1">
                  From a start time, spaced out
                  {timing === 'spaced' && (
                    <span className="mt-1 flex flex-col gap-1.5">
                      <Input type="datetime-local" value={start} onChange={(event) => setStart(event.target.value)} className="h-8 text-xs" aria-label="First post" />
                      <span className="flex items-center gap-1.5 text-xs">
                        then one every
                        <Input type="number" min={1} max={24 * 14} value={every} onChange={(event) => setEvery(Math.max(1, Number(event.target.value) || 1))} className="h-7 w-16 text-xs" aria-label="Hours between posts" />
                        hours
                      </span>
                    </span>
                  )}
                </span>
              </label>
              <label className="flex items-start gap-2">
                <input type="radio" name="bulk-timing" checked={timing === 'own'} onChange={() => setTiming('own')} className="mt-1" />
                <span>
                  Each its own time
                  <span className="block text-[11px] text-muted-foreground">From the CSV, or picked in the table.</span>
                </span>
              </label>
            </div>
          </section>

          <section className="rounded-xl border bg-card p-3">
            <p className="mb-1 flex items-center gap-1.5 text-xs font-semibold">
              <FileSpreadsheetIcon className="h-3.5 w-3.5" />
              CSV
            </p>
            <p className="mb-2 text-[11px] text-muted-foreground">A file column with each file&apos;s name, and any of caption, date, time and platforms. Dates as 2026-12-31, times as 18:00.</p>
            <div className="flex gap-2">
              <Button size="sm" variant="outline" className="flex-1" onClick={() => csvInput.current?.click()} disabled={rows.length === 0}>
                Import a CSV
              </Button>
              <Button size="sm" variant="ghost" onClick={() => void saveBlobToDisk(new Blob([sampleCsv(rows.map((row) => fileOf(row).name))], { type: 'text/csv' }), 'bulk-posts.csv')} title="A CSV with this batch's file names to fill in" disabled={rows.length === 0}>
                <DownloadIcon className="h-4 w-4" />
              </Button>
            </div>
            <input ref={csvInput} type="file" accept=".csv,text/csv" className="hidden" onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = '';
              if (file) void readCsv(file);
            }} />
            {problems.length > 0 && (
              <ul className="mt-2 flex flex-col gap-0.5 text-[11px] text-amber-700 dark:text-amber-400">
                {problems.slice(0, 6).map((problem) => (
                  <li key={problem}>{problem}</li>
                ))}
                {problems.length > 6 && <li>And {problems.length - 6} more</li>}
              </ul>
            )}
          </section>

          <div className="sticky bottom-0 rounded-xl border bg-background p-3 shadow-sm">
            {rows.length > 0 && timing === 'auto' && fitting < rows.length && (
              <p className="mb-2 text-xs text-amber-700 dark:text-amber-400">
                {rows.length - fitting === 1 ? '1 post doesn\'t fit' : `${rows.length - fitting} posts don't fit`} in Auto-schedule and will be saved as drafts. Add more weekly times, or give them a time.
              </p>
            )}
            <Button className="w-full bg-[hsl(var(--social-accent))] text-white hover:bg-[hsl(var(--social-accent))]/90 dark:text-background" disabled={rows.length === 0 || busy !== null} onClick={() => void scheduleAll()}>
              {busy === 'schedule' && <Loader2Icon className="mr-1.5 h-4 w-4 animate-spin" />}
              {rows.length === 0 ? 'Add files to schedule them' : rows.length === 1 ? 'Schedule 1 post' : `Schedule ${rows.length} posts`}
            </Button>
          </div>
        </aside>
      </div>
      {picker === 'library' && <LibraryPicker onPick={addRows} onClose={() => setPicker(null)} />}
      {picker === 'project' && <ProjectPicker onAdded={addRows} onClose={() => setPicker(null)} />}
      {(() => {
        const row = rows.find((entry) => entry.key === quickEdit);
        if (!row) return null;
        const change = (next: Pick<Row, 'media' | 'original' | 'videoEdit'>) => {
          setRows((current) => current.map((entry) => (entry.key === row.key ? { ...entry, ...next } : entry)));
          // The edit it replaces leaves the library when the page lets go of it (another row may use it too).
          if (row.videoEdit) touchedEdits.current.add(row.media.id);
          if (next.videoEdit) touchedEdits.current.add(next.media.id);
        };
        return (
          <VideoQuickEdit
            original={fileOf(row)}
            settings={row.videoEdit}
            onSave={({ media, edit }) => change({ media, original: fileOf(row), videoEdit: edit })}
            onReset={row.videoEdit ? () => change({ media: fileOf(row), original: undefined, videoEdit: undefined }) : undefined}
            onClose={() => setQuickEdit(null)}
          />
        );
      })()}
    </div>
  );
}
