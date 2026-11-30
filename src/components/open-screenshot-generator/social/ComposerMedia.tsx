"use client";

// The pictures and videos of a post: added from this computer, from the media
// library, or straight from the artboards of the project open in the editor.
// Each picture can get this post's own crop, turn and flip, and a description
// for people who can't see it; each video a cover frame and a Quick edit
// (trim, crop to a shape, mute), made as a new file beside the original.

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeftIcon, ArrowRightIcon, CropIcon, FilmIcon, ImagePlusIcon, ImagesIcon, Loader2Icon, MonitorSmartphoneIcon, ScissorsIcon, TypeIcon, UploadIcon, XIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Slider } from '@/components/ui/slider';
import { ACCENT_BUTTON, SocialTextarea as Textarea } from './SocialShared';
import { useToast } from '@/hooks/use-toast';
import { cn } from '@/lib/utils';
import { screenshotBoards } from '@/lib/creative/specs';
import { getBaseLocale, getProjectLocales } from '@/lib/i18n/localization';
import { localeLabel } from '@/lib/i18n/locales';
import { LIMITS, formatDuration } from '@/lib/social/networks';
import { coverAfterEdit } from '@/lib/social/quickEdit';
import { addMedia } from '@/lib/social/store';
import type { MediaRow } from '@/lib/social/db';
import type { PostMedia } from '@/lib/social/types';
import { PictureEditor } from './PictureEditor';
import { useSocialView } from './SocialShared';
import { useMediaUrl } from './useMediaUrl';
import { VideoQuickEdit } from './VideoQuickEdit';

export const MEDIA_ACCEPT = 'image/jpeg,image/png,image/webp,image/heic,video/mp4,video/quicktime,.mov,.mp4,.m4v,.jpg,.jpeg,.png,.webp,.heic';

/**
 * The form a media strip belongs to hears of each Quick edit video made or
 * stopped being used, and lets go of the ones nothing uses when it closes
 * (releaseEditedCopies). Never sooner: the same video can be in the post's
 * media, a network's own media and a follow-up at once.
 */
export const EditSession = React.createContext<{ touched: (mediaId: string) => void } | null>(null);

function Tile({
  item,
  row,
  index,
  count,
  onChange,
  onRemove,
  onMove,
}: {
  item: PostMedia;
  row: MediaRow | undefined;
  index: number;
  count: number;
  onChange: (item: PostMedia) => void;
  onRemove: () => void;
  onMove: (by: -1 | 1) => void;
}) {
  const { state } = useSocialView();
  const session = React.useContext(EditSession);
  const [editing, setEditing] = useState(false);
  const [cover, setCover] = useState(false);
  const [quickEdit, setQuickEdit] = useState(false);
  const [alt, setAlt] = useState(item.alt ?? '');
  // A Quick edit is changed from the untouched video, when it is still here.
  const original = item.videoEdit ? state.media.find((entry) => entry.id === item.videoEdit!.original) : undefined;
  if (!row) {
    return (
      <div className="flex h-24 w-24 shrink-0 items-center justify-center rounded-lg border border-dashed text-center text-[11px] text-muted-foreground">
        File gone
        <button type="button" onClick={onRemove} className="sr-only">
          Remove
        </button>
      </div>
    );
  }
  const edited = !!item.edit || !!item.videoEdit;
  return (
    <div className="group relative h-24 w-24 shrink-0 overflow-hidden rounded-lg bg-muted ring-1 ring-border" data-testid="social-media-tile">
      {row.thumb ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={row.thumb} alt={row.name} className="h-full w-full object-cover" draggable={false} />
      ) : (
        <span className="flex h-full items-center justify-center">
          <FilmIcon className="h-6 w-6 text-muted-foreground" />
        </span>
      )}
      <span className="absolute left-1 top-1 rounded bg-black/65 px-1 text-[10px] font-medium tabular-nums text-white">{index + 1}</span>
      {row.kind === 'video' && <span className="absolute bottom-1 left-1 rounded bg-black/65 px-1 text-[10px] font-medium tabular-nums text-white">{formatDuration(row.duration ?? 0)}</span>}
      {edited && <span className="absolute bottom-1 right-1 rounded bg-[hsl(var(--social-accent))] px-1 text-[10px] font-medium text-white">Edited</span>}
      {item.alt && <span className="absolute right-1 top-1 rounded bg-black/65 px-1 text-[10px] font-semibold text-white" title={item.alt}>ALT</span>}
      <div className="absolute inset-0 flex flex-wrap content-center items-center justify-center gap-1 bg-black/55 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100" data-touch-reveal>
        {row.kind === 'image' ? (
          <button type="button" className="rounded bg-white/90 p-1 text-black hover:bg-white" onClick={() => setEditing(true)} title="Crop, turn or flip for this post" aria-label={`Edit ${row.name}`}>
            <CropIcon className="h-3.5 w-3.5" />
          </button>
        ) : (
          <>
            <button type="button" className="rounded bg-white/90 p-1 text-black hover:bg-white" onClick={() => setQuickEdit(true)} title="Trim, crop or mute for this post" aria-label={`Quick edit ${row.name}`}>
              <ScissorsIcon className="h-3.5 w-3.5" />
            </button>
            <button type="button" className="rounded bg-white/90 p-1 text-black hover:bg-white" onClick={() => setCover(true)} title="Pick the cover frame" aria-label={`Pick the cover of ${row.name}`}>
              <FilmIcon className="h-3.5 w-3.5" />
            </button>
          </>
        )}
        <Popover>
          <PopoverTrigger asChild>
            <button type="button" className="rounded bg-white/90 p-1 text-black hover:bg-white" title="Describe it for people who can't see it" aria-label={`Describe ${row.name}`}>
              <TypeIcon className="h-3.5 w-3.5" />
            </button>
          </PopoverTrigger>
          <PopoverContent className="w-72" align="start">
            <p className="mb-1.5 text-xs font-medium">Description</p>
            <Textarea
              value={alt}
              onChange={(event) => setAlt(event.target.value)}
              onBlur={() => onChange({ ...item, alt: alt.trim() || undefined })}
              placeholder="What's in the picture, for people using a screen reader"
              rows={3}
              className="text-sm"
            />
            <p className={cn('mt-1 text-right text-[11px] tabular-nums', Array.from(alt).length > LIMITS.altText ? 'text-red-600' : 'text-muted-foreground')}>
              {Array.from(alt).length} / {LIMITS.altText}
            </p>
          </PopoverContent>
        </Popover>
        {index > 0 && (
          <button type="button" className="rounded bg-white/90 p-1 text-black hover:bg-white" onClick={() => onMove(-1)} aria-label="Move earlier">
            <ArrowLeftIcon className="h-3.5 w-3.5" />
          </button>
        )}
        {index < count - 1 && (
          <button type="button" className="rounded bg-white/90 p-1 text-black hover:bg-white" onClick={() => onMove(1)} aria-label="Move later">
            <ArrowRightIcon className="h-3.5 w-3.5" />
          </button>
        )}
        <button type="button" className="rounded bg-white/90 p-1 text-red-600 hover:bg-white" onClick={onRemove} aria-label={`Take ${row.name} out of the post`}>
          <XIcon className="h-3.5 w-3.5" />
        </button>
      </div>
      {editing && (
        <PictureEditor
          mediaId={row.id}
          name={row.name}
          initial={item.edit}
          title="Edit for this post"
          applyLabel="Use for this post"
          onApply={(edit) => onChange({ ...item, edit })}
          onClose={() => setEditing(false)}
        />
      )}
      {cover && <CoverPicker row={row} at={item.coverAt} onPick={(coverAt) => onChange({ ...item, coverAt })} onClose={() => setCover(false)} />}
      {quickEdit && (
        <VideoQuickEdit
          original={original ?? row}
          settings={original ? item.videoEdit : undefined}
          onSave={({ media, edit }) => {
            onChange({ ...item, mediaId: media.id, videoEdit: edit, coverAt: coverAfterEdit(item.coverAt, original ? item.videoEdit : undefined, edit) });
            session?.touched(media.id);
            if (item.videoEdit) session?.touched(item.mediaId);
          }}
          onReset={
            original && item.videoEdit
              ? () => {
                  onChange({ ...item, mediaId: original.id, videoEdit: undefined, coverAt: coverAfterEdit(item.coverAt, item.videoEdit, undefined) });
                  session?.touched(item.mediaId);
                }
              : undefined
          }
          onClose={() => setQuickEdit(false)}
        />
      )}
    </div>
  );
}

function CoverPicker({ row, at, onPick, onClose }: { row: MediaRow; at: number | undefined; onPick: (at: number) => void; onClose: () => void }) {
  const url = useMediaUrl(row.id);
  const video = useRef<HTMLVideoElement>(null);
  const [time, setTime] = useState(at ?? 0);
  const duration = row.duration ?? 0;
  useEffect(() => {
    if (video.current && Number.isFinite(time)) video.current.currentTime = time / 1000;
  }, [time, url]);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Pick the cover</DialogTitle>
          <DialogDescription>The frame people see before the video plays.</DialogDescription>
        </DialogHeader>
        <div className="flex justify-center rounded-lg bg-black">{url && <video ref={video} src={url} muted playsInline preload="auto" className="max-h-[50vh] w-auto" />}</div>
        <Slider value={[time]} min={0} max={Math.max(0, duration - 50)} step={100} onValueChange={([value]) => setTime(value)} aria-label="Cover frame" />
        <p className="text-center text-xs tabular-nums text-muted-foreground">{formatDuration(time)}</p>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button className={ACCENT_BUTTON}
            onClick={() => {
              onPick(time);
              onClose();
            }}
          >
            Use this frame
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** The media library to pick from, newest first. */
export function LibraryPicker({ onPick, onClose, kind }: { onPick: (rows: MediaRow[]) => void; onClose: () => void; kind?: 'image' | 'video' }) {
  const { state } = useSocialView();
  const rows = state.media.filter((row) => row.inLibrary && (!kind || row.kind === kind));
  const [picked, setPicked] = useState<string[]>([]);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>Pick from the media library</DialogTitle>
          <DialogDescription>{rows.length === 0 ? 'The library is empty. Add files in Media, or upload them here.' : 'Pick in the order they should show.'}</DialogDescription>
        </DialogHeader>
        <div className="grid max-h-[55vh] grid-cols-3 gap-2 overflow-y-auto sm:grid-cols-5">
          {rows.map((row) => {
            const order = picked.indexOf(row.id);
            return (
              <button
                key={row.id}
                type="button"
                onClick={() => setPicked((current) => (current.includes(row.id) ? current.filter((id) => id !== row.id) : [...current, row.id]))}
                className={cn('relative aspect-square overflow-hidden rounded-lg bg-muted ring-1 ring-border transition', order >= 0 && 'ring-2 ring-[hsl(var(--social-accent))]')}
                aria-pressed={order >= 0}
                title={row.name}
              >
                {row.thumb && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={row.thumb} alt={row.name} className="h-full w-full object-cover" />
                )}
                {row.kind === 'video' && <span className="absolute bottom-1 left-1 rounded bg-black/65 px-1 text-[10px] text-white">{formatDuration(row.duration ?? 0)}</span>}
                {order >= 0 && <span className="absolute right-1 top-1 flex h-5 w-5 items-center justify-center rounded-full bg-[hsl(var(--social-accent))] text-[11px] font-semibold text-white">{order + 1}</span>}
              </button>
            );
          })}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button className={ACCENT_BUTTON}
            disabled={picked.length === 0}
            onClick={() => {
              onPick(picked.map((id) => rows.find((row) => row.id === id)!).filter(Boolean));
              onClose();
            }}
          >
            {picked.length === 0 ? 'Add' : picked.length === 1 ? 'Add 1 file' : `Add ${picked.length} files`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

async function dataUrlToBlob(dataUrl: string): Promise<Blob> {
  const response = await fetch(dataUrl);
  return response.blob();
}

/** The open project's artboards as pictures, in the language picked. */
export function ProjectPicker({ onAdded, onClose }: { onAdded: (rows: MediaRow[]) => void; onClose: () => void }) {
  const { project, captureBoards } = useSocialView();
  const { toast } = useToast();
  const boards = useMemo(() => screenshotBoards(project.artboards), [project.artboards]);
  const others = useMemo(() => project.artboards.filter((board) => !boards.includes(board)), [project.artboards, boards]);
  const base = useMemo(() => (project.artboards.length > 0 ? getBaseLocale(project.artboards) : 'en'), [project.artboards]);
  const languages = useMemo(() => [base, ...getProjectLocales(project.artboards).map((entry) => entry.code)], [base, project.artboards]);
  const [picked, setPicked] = useState<string[]>(() => boards.map((board) => board.id));
  const [language, setLanguage] = useState(base);
  const [busy, setBusy] = useState(false);
  const all = [...boards, ...others];

  const add = async () => {
    if (!project.id) return;
    setBusy(true);
    try {
      const shots = await captureBoards({ projectId: project.id, locale: language === base ? null : language, boardIds: picked, maxWidth: 2160 });
      const files = await Promise.all(
        shots.map(async (shot) => {
          const board = all.find((entry) => entry.id === shot.boardId);
          const name = `${(board?.name || 'Artboard').replace(/[\\/:*?"<>|]/g, ' ').trim()}${language === base ? '' : ` ${language}`}.png`;
          return { blob: await dataUrlToBlob(shot.dataUrl), name };
        })
      );
      const result = await addMedia(files, { fromProject: project.id });
      if (result.problems.length > 0) toast({ title: 'Some artboards were left out', description: result.problems.join('. ') });
      onAdded(result.added);
      onClose();
    } catch (error) {
      console.error('Social: the artboards could not be captured', error);
      toast({ title: "The artboards couldn't be turned into pictures", description: error instanceof Error ? error.message : 'Open the project in the editor and try again.' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Pictures from {project.name || 'the open project'}</DialogTitle>
          <DialogDescription>
            {project.artboards.length === 0
              ? 'Open a project in the editor first. Its artboards show up here.'
              : 'Each artboard becomes a picture in the media library. App Store screenshots are tall, so crop them for feeds or post them as stories.'}
          </DialogDescription>
        </DialogHeader>
        {project.artboards.length > 0 && (
          <>
            {languages.length > 1 && (
              <div className="flex items-center gap-2">
                <span className="text-sm">Language</span>
                <Select value={language} onValueChange={setLanguage}>
                  <SelectTrigger className="h-8 w-56">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {languages.map((code) => (
                      <SelectItem key={code} value={code}>
                        {localeLabel(code)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
            <div className="flex max-h-[45vh] flex-col gap-1 overflow-y-auto rounded-lg border p-1">
              {all.map((board) => (
                <label key={board.id} className="flex cursor-pointer items-center gap-3 rounded-md px-2 py-1.5 hover:bg-muted">
                  <input
                    type="checkbox"
                    checked={picked.includes(board.id)}
                    onChange={(event) => setPicked((current) => (event.target.checked ? [...current, board.id] : current.filter((id) => id !== board.id)))}
                  />
                  <span className="min-w-0 flex-1 truncate text-sm">{board.name || 'Artboard'}</span>
                  <span className="text-[11px] tabular-nums text-muted-foreground">
                    {Math.round(board.size.width)} x {Math.round(board.size.height)}
                  </span>
                </label>
              ))}
            </div>
          </>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button className={ACCENT_BUTTON} onClick={() => void add()} disabled={busy || picked.length === 0 || !project.id}>
            {busy && <Loader2Icon className="mr-1.5 h-4 w-4 animate-spin" />}
            {busy ? 'Making the pictures' : picked.length === 1 ? 'Add 1 artboard' : `Add ${picked.length} artboards`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function ComposerMedia({ media, onChange, label = 'Pictures and video', compact = false }: { media: PostMedia[]; onChange: (media: PostMedia[]) => void; label?: string; compact?: boolean }) {
  const { state, project } = useSocialView();
  const { toast } = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [picker, setPicker] = useState<'library' | 'project' | null>(null);
  const [uploading, setUploading] = useState(false);
  const [over, setOver] = useState(false);
  const rows = new Map(state.media.map((row) => [row.id, row]));

  const appendRows = (added: MediaRow[]) => onChange([...media, ...added.map((row) => ({ mediaId: row.id }))]);

  const upload = async (files: File[]) => {
    if (files.length === 0) return;
    setUploading(true);
    try {
      const result = await addMedia(files);
      appendRows(result.added);
      if (result.problems.length > 0) toast({ title: result.added.length > 0 ? 'Some files were left out' : "Those files can't be used", description: result.problems.join('. ') });
    } finally {
      setUploading(false);
    }
  };

  return (
    <div
      className={cn('rounded-xl border p-3 transition-colors', over && 'border-[hsl(var(--social-accent))] bg-[hsl(var(--social-accent))]/5')}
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
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <span className="text-xs font-medium">{label}</span>
        <span className="text-[11px] text-muted-foreground">{media.length === 0 ? 'Drop files here, or add them' : `${media.length} added`}</span>
        <div className="ml-auto flex flex-wrap gap-1.5">
          <Button type="button" size="sm" variant="outline" className="h-7 text-xs" onClick={() => input.current?.click()} disabled={uploading}>
            {uploading ? <Loader2Icon className="mr-1 h-3.5 w-3.5 animate-spin" /> : <UploadIcon className="mr-1 h-3.5 w-3.5" />}
            Upload
          </Button>
          <Button type="button" size="sm" variant="outline" className="h-7 text-xs" onClick={() => setPicker('library')}>
            <ImagesIcon className="mr-1 h-3.5 w-3.5" />
            Library
          </Button>
          {!compact && (
            <Button type="button" size="sm" variant="outline" className="h-7 text-xs" onClick={() => setPicker('project')} disabled={project.artboards.length === 0} title={project.artboards.length === 0 ? 'Open a project in the editor first' : 'Turn its artboards into pictures'}>
              <MonitorSmartphoneIcon className="mr-1 h-3.5 w-3.5" />
              From the open project
            </Button>
          )}
        </div>
      </div>
      {media.length > 0 ? (
        <div className="flex gap-2 overflow-x-auto pb-1">
          {media.map((item, index) => (
            <Tile
              key={`${item.mediaId}-${index}`}
              item={item}
              row={rows.get(item.mediaId)}
              index={index}
              count={media.length}
              onChange={(next) => onChange(media.map((entry, position) => (position === index ? next : entry)))}
              onRemove={() => onChange(media.filter((_, position) => position !== index))}
              onMove={(by) => {
                const next = [...media];
                const [moved] = next.splice(index, 1);
                next.splice(index + by, 0, moved);
                onChange(next);
              }}
            />
          ))}
          <button
            type="button"
            onClick={() => input.current?.click()}
            className="flex h-24 w-24 shrink-0 flex-col items-center justify-center gap-1 rounded-lg border border-dashed text-[11px] text-muted-foreground hover:bg-muted"
          >
            <ImagePlusIcon className="h-5 w-5" />
            Add more
          </button>
        </div>
      ) : (
        <button type="button" onClick={() => input.current?.click()} className="flex w-full flex-col items-center justify-center gap-1.5 rounded-lg border border-dashed py-6 text-xs text-muted-foreground hover:bg-muted/50">
          <ImagePlusIcon className="h-6 w-6" />
          JPG or PNG pictures, MP4 or MOV videos
        </button>
      )}
      <input
        ref={input}
        type="file"
        accept={MEDIA_ACCEPT}
        multiple
        className="hidden"
        onChange={(event) => {
          const files = Array.from(event.target.files ?? []);
          event.target.value = '';
          void upload(files);
        }}
      />
      {picker === 'library' && <LibraryPicker onPick={appendRows} onClose={() => setPicker(null)} />}
      {picker === 'project' && <ProjectPicker onAdded={appendRows} onClose={() => setPicker(null)} />}
    </div>
  );
}
