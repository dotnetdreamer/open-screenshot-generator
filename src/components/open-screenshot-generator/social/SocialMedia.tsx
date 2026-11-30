"use client";

// The media library: every picture and video of the workspace, uploaded once
// and used in any post. Pictures can be cropped, turned and flipped, and Save
// copy keeps the original. Deleting a file never breaks a post that uses it,
// and Undo brings it back right after.

import React, { useMemo, useRef, useState } from 'react';
import { CropIcon, FilmIcon, ImagePlusIcon, Loader2Icon, MonitorSmartphoneIcon, PlusIcon, SearchIcon, Trash2Icon, UploadIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ToastAction } from '@/components/ui/toast';
import { useToast } from '@/hooks/use-toast';
import { cn } from '@/lib/utils';
import { formatBytes, formatDuration } from '@/lib/social/networks';
import { addMedia, deleteMedia, renameMedia, restoreMedia, saveEditedCopy } from '@/lib/social/store';
import type { MediaRow } from '@/lib/social/db';
import { MEDIA_ACCEPT, ProjectPicker } from './ComposerMedia';
import { PictureEditor } from './PictureEditor';
import { ACCENT_BUTTON, SectionHeader, useSocialView } from './SocialShared';

type Filter = 'all' | 'image' | 'video';

function shape(row: MediaRow): string {
  const ratio = row.width / Math.max(1, row.height);
  const known: Array<[number, string]> = [
    [9 / 16, '9:16'],
    [4 / 5, '4:5'],
    [2 / 3, '2:3'],
    [1, '1:1'],
    [4 / 3, '4:3'],
    [16 / 9, '16:9'],
    [1.91, '1.91:1'],
  ];
  const near = known.find(([value]) => Math.abs(value - ratio) / value < 0.03);
  return near ? near[1] : ratio < 1 ? 'Tall' : 'Wide';
}

export function SocialMedia() {
  const { state, openComposer } = useSocialView();
  const { toast } = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [filter, setFilter] = useState<Filter>('all');
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<MediaRow | null>(null);
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const [project, setProject] = useState(false);
  const [over, setOver] = useState(false);
  const library = state.media.filter((row) => row.inLibrary);
  const used = library.reduce((sum, row) => sum + row.size, 0);
  const shown = useMemo(
    () => library.filter((row) => (filter === 'all' || row.kind === filter) && (!search.trim() || row.name.toLowerCase().includes(search.trim().toLowerCase()))),
    [library, filter, search]
  );

  const upload = async (files: File[]) => {
    if (files.length === 0) return;
    setBusy(true);
    try {
      const result = await addMedia(files);
      if (result.problems.length > 0) toast({ title: result.added.length > 0 ? 'Some files were left out' : "Those files can't be used", description: result.problems.join('. ') });
      else toast({ title: result.added.length === 1 ? '1 file added' : `${result.added.length} files added` });
    } finally {
      setBusy(false);
    }
  };

  const remove = (row: MediaRow) => {
    void deleteMedia(row.id);
    toast({
      title: `${row.name} was deleted`,
      description: 'Posts that use it keep it.',
      action: (
        <ToastAction altText="Undo the delete" onClick={() => void restoreMedia(row.id)}>
          Undo
        </ToastAction>
      ),
    });
  };

  return (
    <div
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes('Files')) return;
        event.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(event) => {
        event.preventDefault();
        setOver(false);
        void upload(Array.from(event.dataTransfer.files));
      }}
    >
      <SectionHeader
        title="Media"
        hint="Every picture and video in this workspace. Upload once and use it in any post."
        actions={
          <>
            <span className="text-xs tabular-nums text-muted-foreground">{library.length === 1 ? '1 file' : `${library.length} files`}, {formatBytes(used)}</span>
            <Button size="sm" variant="outline" onClick={() => setProject(true)}>
              <MonitorSmartphoneIcon className="mr-1.5 h-3.5 w-3.5" />
              From the open project
            </Button>
            <Button size="sm" className={ACCENT_BUTTON} onClick={() => input.current?.click()} disabled={busy}>
              {busy ? <Loader2Icon className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <UploadIcon className="mr-1.5 h-3.5 w-3.5" />}
              Upload
            </Button>
          </>
        }
      />
      <input ref={input} type="file" multiple accept={MEDIA_ACCEPT} className="hidden" onChange={(event) => {
        const files = Array.from(event.target.files ?? []);
        event.target.value = '';
        void upload(files);
      }} />

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="flex rounded-lg border bg-muted/40 p-0.5" role="radiogroup" aria-label="Show">
          {(
            [
              ['all', 'All'],
              ['image', 'Pictures'],
              ['video', 'Videos'],
            ] as Array<[Filter, string]>
          ).map(([value, label]) => (
            <button key={value} type="button" role="radio" aria-checked={filter === value} onClick={() => setFilter(value)} className={cn('rounded-md px-2.5 py-1 text-xs font-medium', filter === value ? 'bg-background shadow-sm' : 'text-muted-foreground')}>
              {label}
            </button>
          ))}
        </div>
        <div className="relative">
          <SearchIcon className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Find by name" className="h-8 w-56 pl-7 text-xs" aria-label="Find by name" />
        </div>
        <p className="ml-auto text-[11px] text-muted-foreground">MP4 or MOV up to 500 MB, JPG or PNG. Bigger pictures are shrunk to 8 MB.</p>
      </div>

      {library.length === 0 ? (
        <button type="button" onClick={() => input.current?.click()} className={cn('flex w-full flex-col items-center gap-2 rounded-xl border border-dashed px-6 py-16 text-center transition-colors', over && 'border-[hsl(var(--social-accent))] bg-[hsl(var(--social-accent))]/5')}>
          <ImagePlusIcon className="h-10 w-10 text-muted-foreground" />
          <span className="text-sm font-medium">Drop pictures and videos here</span>
          <span className="max-w-md text-xs text-muted-foreground">Or take them straight from your project: each artboard becomes a picture, ready to post.</span>
        </button>
      ) : (
        <div className={cn('grid grid-cols-2 gap-3 rounded-xl sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5', over && 'ring-2 ring-[hsl(var(--social-accent))]')}>
          {shown.map((row) => (
            <div key={row.id} className="group flex flex-col overflow-hidden rounded-xl border bg-card shadow-sm" data-testid="social-library-item">
              <div className="relative aspect-square bg-muted">
                {row.thumb ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={row.thumb} alt={row.name} className="h-full w-full object-contain" />
                ) : (
                  <span className="flex h-full items-center justify-center">
                    <FilmIcon className="h-8 w-8 text-muted-foreground" />
                  </span>
                )}
                <span className="absolute left-2 top-2 rounded bg-black/65 px-1.5 py-0.5 text-[10px] font-medium text-white">{shape(row)}</span>
                {row.kind === 'video' && <span className="absolute bottom-2 left-2 rounded bg-black/65 px-1.5 py-0.5 text-[10px] font-medium tabular-nums text-white">{formatDuration(row.duration ?? 0)}</span>}
                <div className="absolute inset-x-2 bottom-2 flex justify-end gap-1 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100" data-touch-reveal>
                  {row.kind === 'image' && (
                    <Button size="icon" variant="secondary" className="h-7 w-7" onClick={() => setEditing(row)} aria-label={`Edit ${row.name}`} title="Crop, turn or flip, then save a copy">
                      <CropIcon className="h-3.5 w-3.5" />
                    </Button>
                  )}
                  <Button size="icon" variant="secondary" className="h-7 w-7 text-red-600" onClick={() => remove(row)} aria-label={`Delete ${row.name}`}>
                    <Trash2Icon className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>
              <div className="flex flex-col gap-1 p-2.5">
                {renaming?.id === row.id ? (
                  <Input
                    autoFocus
                    value={renaming.name}
                    onChange={(event) => setRenaming({ id: row.id, name: event.target.value })}
                    onBlur={() => {
                      void renameMedia(row.id, renaming.name);
                      setRenaming(null);
                    }}
                    onKeyDown={(event) => event.key === 'Enter' && (event.target as HTMLInputElement).blur()}
                    className="h-7 text-xs"
                    aria-label="File name"
                  />
                ) : (
                  <button type="button" className="truncate text-left text-xs font-medium hover:underline" onClick={() => setRenaming({ id: row.id, name: row.name })} title="Rename">
                    {row.name}
                  </button>
                )}
                <p className="text-[11px] tabular-nums text-muted-foreground">
                  {row.width} x {row.height}, {formatBytes(row.size)}
                </p>
                <Button size="sm" variant="outline" className="mt-1 h-7 text-xs" onClick={() => openComposer({ mediaIds: [row.id] })}>
                  <PlusIcon className="mr-1 h-3.5 w-3.5" />
                  New post with it
                </Button>
              </div>
            </div>
          ))}
          {shown.length === 0 && <p className="col-span-full py-10 text-center text-sm text-muted-foreground">Nothing matches that.</p>}
        </div>
      )}
      {editing && (
        <PictureEditor
          mediaId={editing.id}
          name={editing.name}
          title="Edit a copy"
          applyLabel="Save copy"
          onApply={(edit) => {
            if (!edit) return;
            void saveEditedCopy(editing.id, edit).then((copy) => copy && toast({ title: 'Copy saved', description: `${copy.name} is next to the original.` }));
          }}
          onClose={() => setEditing(null)}
        />
      )}
      {project && <ProjectPicker onAdded={(rows) => toast({ title: rows.length === 1 ? '1 artboard added' : `${rows.length} artboards added` })} onClose={() => setProject(false)} />}
    </div>
  );
}
