"use client";

// Quick edit on a video, in New post and on the Bulk page, as plan.video has
// it: drag the ends of the strip to trim, pick 9:16, 16:9, 1:1 or 4:3 and
// drag the frame to crop, or mute the sound. The new video is made on this
// computer (videoEdit.ts) and added to the media library beside the
// original, which stays, so the edit can be changed or reset.

import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as SliderPrimitive from '@radix-ui/react-slider';
import { Loader2Icon, RotateCcwIcon, ScissorsIcon, Volume2Icon, VolumeXIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib/utils';
import { fileStem } from '@/lib/social/bulk';
import type { MediaRow } from '@/lib/social/db';
import { VIDEO_SHAPES, changesVideo, clampTrim, cropRect, type VideoShape } from '@/lib/social/quickEdit';
import { addMedia, mediaBlob } from '@/lib/social/store';
import type { VideoEditSettings } from '@/lib/social/types';
import { frameAt, renderVideoEdit } from '@/lib/social/videoEdit';
import { ACCENT_BUTTON } from './SocialShared';
import { useMediaUrl } from './useMediaUrl';

const SHAPE_LABELS: Record<VideoShape, string> = { original: 'Full frame', '9:16': '9:16', '16:9': '16:9', '1:1': '1:1', '4:3': '4:3' };
/** How far an arrow key moves the crop frame, as a share of the room it has. */
const NUDGE = 0.05;
/** Frames in the trim strip. */
const STRIP = 10;

function clock(seconds: number): string {
  const whole = Math.max(0, seconds);
  const minutes = Math.floor(whole / 60);
  return `${minutes}:${(whole - minutes * 60).toFixed(1).padStart(4, '0')}`;
}

/** Small frames from across the video for the trim strip, read one by one from a video of their own. */
function useFilmstrip(url: string | null, seconds: number): string[] {
  const [frames, setFrames] = useState<string[]>([]);
  useEffect(() => {
    if (!url) return;
    let live = true;
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    video.src = url;
    void (async () => {
      try {
        await new Promise<void>((resolve, reject) => {
          video.addEventListener('loadeddata', () => resolve(), { once: true });
          video.addEventListener('error', () => reject(new Error('unreadable')), { once: true });
        });
        const canvas = document.createElement('canvas');
        canvas.height = 96;
        canvas.width = Math.max(1, Math.round((video.videoWidth / Math.max(1, video.videoHeight)) * canvas.height));
        const context = canvas.getContext('2d');
        if (!context) return;
        const made: string[] = [];
        const draw = () => context.drawImage(video, 0, 0, canvas.width, canvas.height);
        for (let index = 0; index < STRIP && live; index += 1) {
          // Read on screen only: WebKit hands back blank frames while the page is hidden (see videoEdit.ts).
          await frameAt(video, ((index + 0.5) / STRIP) * seconds, { fresh: true, warm: draw });
          if (!live) return;
          draw();
          made.push(canvas.toDataURL('image/jpeg', 0.7));
          setFrames([...made]);
        }
      } catch {
        // The strip stays plain.
      }
    })();
    return () => {
      live = false;
      video.removeAttribute('src');
      video.load();
    };
  }, [url, seconds]);
  return frames;
}

export function VideoQuickEdit({
  original,
  settings,
  onSave,
  onReset,
  onClose,
}: {
  /** The untouched video. */
  original: MediaRow;
  /** The edit made before, to change. */
  settings?: VideoEditSettings;
  /** The edited video is in the library: use it in place of the one shown. */
  onSave: (result: { media: MediaRow; edit: VideoEditSettings }) => void;
  /** Go back to the untouched video. Only when there is an edit to undo. */
  onReset?: () => void;
  onClose: () => void;
}) {
  const url = useMediaUrl(original.id);
  const seconds = Math.max(0.5, (original.duration ?? 0) / 1000);
  const [range, setRange] = useState<[number, number]>(() => {
    const trim = clampTrim(settings?.start ?? 0, settings?.end ?? seconds, seconds);
    return [trim.start, trim.end];
  });
  const [shape, setShape] = useState<VideoShape>(settings?.shape ?? 'original');
  const [spot, setSpot] = useState({ x: settings?.x ?? 0.5, y: settings?.y ?? 0.5 });
  const [mute, setMute] = useState(settings?.mute ?? false);
  const [listen, setListen] = useState(false);
  const strip = useFilmstrip(url, seconds);
  const playhead = useRef<HTMLDivElement>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const video = useRef<HTMLVideoElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const stop = useRef<AbortController | null>(null);
  const drag = useRef<{ pointer: number; fromX: number; fromY: number; spot: { x: number; y: number } } | null>(null);

  const crop = useMemo(() => cropRect(original.width, original.height, shape, spot.x, spot.y), [original.width, original.height, shape, spot]);
  const [start, end] = range;
  const edit = { start, end, shape, x: spot.x, y: spot.y, mute };
  const changes = changesVideo(edit, seconds);
  const ratio = original.width > 0 && original.height > 0 ? original.width / original.height : 16 / 9;

  // The preview plays the kept stretch over and over.
  useEffect(() => {
    const element = video.current;
    if (!element) return;
    const loop = () => {
      if (!element.paused && (element.currentTime >= end || element.currentTime < start - 0.05)) element.currentTime = start;
    };
    element.addEventListener('timeupdate', loop);
    return () => element.removeEventListener('timeupdate', loop);
  }, [start, end, url]);

  // The playhead on the strip follows the preview. It moves itself, so the dialog doesn't render every frame.
  useEffect(() => {
    let frame = 0;
    const follow = () => {
      if (video.current && playhead.current) playhead.current.style.left = `${Math.min(100, (video.current.currentTime / seconds) * 100)}%`;
      frame = requestAnimationFrame(follow);
    };
    frame = requestAnimationFrame(follow);
    return () => cancelAnimationFrame(frame);
  }, [seconds]);

  useEffect(() => () => stop.current?.abort(), []);

  const play = (from: number) => {
    const element = video.current;
    if (!element) return;
    element.currentTime = from;
    void element.play().catch(() => {});
  };

  const moveBy = (dx: number, dy: number) => setSpot((current) => ({ x: Math.min(1, Math.max(0, current.x + dx)), y: Math.min(1, Math.max(0, current.y + dy)) }));

  const moveFrame = (event: React.PointerEvent<HTMLDivElement>) => {
    const current = drag.current;
    const element = box.current;
    if (!current || current.pointer !== event.pointerId || !element) return;
    const bounds = element.getBoundingClientRect();
    // The room the frame has to move in, in screen pixels.
    const roomX = bounds.width * (1 - crop.width / original.width);
    const roomY = bounds.height * (1 - crop.height / original.height);
    setSpot({
      x: roomX > 0 ? Math.min(1, Math.max(0, current.spot.x + (event.clientX - current.fromX) / roomX)) : 0.5,
      y: roomY > 0 ? Math.min(1, Math.max(0, current.spot.y + (event.clientY - current.fromY) / roomY)) : 0.5,
    });
  };

  const save = async () => {
    if (!changes) {
      // Everything is back as it was: the untouched video.
      if (settings) onReset?.();
      onClose();
      return;
    }
    setError(null);
    setProgress(0);
    const controller = new AbortController();
    stop.current = controller;
    try {
      const blob = await mediaBlob(original.id);
      if (!blob) throw new Error("The video isn't on this computer any more. Add it again to edit it");
      const made = await renderVideoEdit(blob, edit, { width: original.width, height: original.height, duration: original.duration ?? seconds * 1000 }, { onProgress: setProgress, signal: controller.signal });
      if (controller.signal.aborted) return;
      const added = await addMedia([{ blob: made, name: `${fileStem(original.name)} (edited).mp4` }]);
      const media = added.added[0];
      if (!media) throw new Error(added.problems[0] ?? "The edited video couldn't be added to the media library");
      onSave({ media, edit: { ...edit, original: original.id } });
      onClose();
    } catch (reason) {
      if (reason instanceof DOMException && reason.name === 'AbortError') return;
      setError(reason instanceof Error ? reason.message : "The video couldn't be made. Try again, or use it as it is");
    } finally {
      setProgress(null);
      stop.current = null;
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && progress === null && onClose()}>
      <DialogContent className="flex max-h-[92vh] max-w-2xl flex-col gap-0 overflow-hidden p-0" data-testid="social-video-edit">
        <DialogHeader className="px-6 pb-3 pt-6">
          <DialogTitle className="flex items-center gap-2">
            <ScissorsIcon className="h-4 w-4" />
            Quick edit
          </DialogTitle>
          <DialogDescription>Trim it, crop it to a shape, or mute it. A new video is made on this computer, up to 1080p, and the original stays in the media library.</DialogDescription>
        </DialogHeader>

        <div className="min-h-0 flex-1 overflow-y-auto px-6 pb-4">
          <div className="flex justify-center rounded-lg bg-black/90 p-2">
            {/* Exactly the video's shape, so the frame's percentages land on the picture. */}
            <div ref={box} className="relative overflow-hidden" style={{ aspectRatio: `${original.width} / ${original.height}`, width: `min(100%, calc(46vh * ${ratio.toFixed(4)}))` }}>
              {url && <video ref={video} src={url} className="h-full w-full" muted={mute || !listen} playsInline autoPlay loop onLoadedMetadata={() => play(start)} />}
              {shape !== 'original' && (
                <div
                  role="group"
                  tabIndex={0}
                  className="absolute cursor-move touch-none rounded-sm border-2 border-white shadow-[0_0_0_9999px_rgba(0,0,0,0.55)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--social-accent))]"
                  style={{ left: `${(crop.x / original.width) * 100}%`, top: `${(crop.y / original.height) * 100}%`, width: `${(crop.width / original.width) * 100}%`, height: `${(crop.height / original.height) * 100}%` }}
                  onPointerDown={(event) => {
                    event.currentTarget.setPointerCapture(event.pointerId);
                    drag.current = { pointer: event.pointerId, fromX: event.clientX, fromY: event.clientY, spot };
                  }}
                  onPointerMove={moveFrame}
                  onPointerUp={() => (drag.current = null)}
                  onPointerCancel={() => (drag.current = null)}
                  onKeyDown={(event) => {
                    const step = { ArrowLeft: [-NUDGE, 0], ArrowRight: [NUDGE, 0], ArrowUp: [0, -NUDGE], ArrowDown: [0, NUDGE] }[event.key];
                    if (!step) return;
                    event.preventDefault();
                    moveBy(step[0], step[1]);
                  }}
                  aria-label="Drag or use the arrow keys to move the part that is kept"
                  data-testid="social-video-crop"
                />
              )}
            </div>
          </div>

          <div className="mt-4">
            <div className="mb-1.5 flex items-center gap-2 text-xs">
              <span className="font-medium">Trim</span>
              <span className="tabular-nums text-muted-foreground" data-testid="social-video-trim">
                {clock(start)} to {clock(end)}, {(end - start).toFixed(1)} s of {seconds.toFixed(1)} s
              </span>
              <button
                type="button"
                className="ml-auto rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-40"
                onClick={() => setListen((value) => !value)}
                disabled={mute}
                aria-pressed={listen && !mute}
                title={listen && !mute ? 'Stop the sound in the preview' : 'Hear the sound in the preview'}
              >
                {listen && !mute ? <Volume2Icon className="h-3.5 w-3.5" /> : <VolumeXIcon className="h-3.5 w-3.5" />}
              </button>
            </div>
            <SliderPrimitive.Root
              className="relative flex h-12 w-full touch-none select-none items-center"
              min={0}
              max={seconds}
              step={0.1}
              minStepsBetweenThumbs={5}
              value={range}
              onValueChange={(value) => {
                const trim = clampTrim(value[0], value[1], seconds);
                const moved = trim.start !== start ? trim.start : trim.end;
                setRange([trim.start, trim.end]);
                // Show the frame at the handle being moved; the loop starts again when it is let go.
                const element = video.current;
                if (element) {
                  element.pause();
                  element.currentTime = Math.min(moved, Math.max(0, seconds - 0.05));
                }
              }}
              onValueCommit={(value) => play(clampTrim(value[0], value[1], seconds).start)}
              aria-label="Trim"
            >
              {/* The strip: frames from across the video, the cut-off ends dimmed, the kept stretch framed. */}
              <SliderPrimitive.Track className="relative h-full w-full grow overflow-hidden rounded-md bg-muted" data-testid="social-video-strip">
                <div className="absolute inset-0 flex" aria-hidden>
                  {Array.from({ length: STRIP }, (_, index) =>
                    strip[index] ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img key={index} src={strip[index]} alt="" className="h-full min-w-0 flex-1 object-cover" draggable={false} />
                    ) : (
                      <span key={index} className="h-full flex-1 border-r border-background/40 bg-muted" />
                    )
                  )}
                </div>
                <div className="absolute inset-y-0 left-0 bg-black/60" style={{ width: `${(start / seconds) * 100}%` }} aria-hidden />
                <div className="absolute inset-y-0 right-0 bg-black/60" style={{ width: `${Math.max(0, 1 - end / seconds) * 100}%` }} aria-hidden />
                <SliderPrimitive.Range className="absolute h-full border-y-[3px] border-[hsl(var(--social-accent))]" />
                <div ref={playhead} className="pointer-events-none absolute inset-y-0 w-0.5 -translate-x-1/2 bg-white shadow-[0_0_2px_rgba(0,0,0,0.8)]" aria-hidden />
              </SliderPrimitive.Track>
              {(['Start', 'End'] as const).map((label) => (
                <SliderPrimitive.Thumb
                  key={label}
                  aria-label={label}
                  className="flex h-12 w-3.5 cursor-ew-resize items-center justify-center rounded-[4px] bg-[hsl(var(--social-accent))] shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1"
                >
                  <span className="h-5 w-0.5 rounded-full bg-white/85" />
                </SliderPrimitive.Thumb>
              ))}
            </SliderPrimitive.Root>
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-3">
            <span className="text-xs font-medium">Shape</span>
            <div className="flex rounded-lg border bg-muted/40 p-0.5" role="radiogroup" aria-label="Shape">
              {VIDEO_SHAPES.map((value) => (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={shape === value}
                  onClick={() => {
                    setShape(value);
                    setSpot({ x: 0.5, y: 0.5 });
                  }}
                  className={cn('rounded-md px-2.5 py-1 text-xs font-medium tabular-nums', shape === value ? 'bg-background shadow-sm' : 'text-muted-foreground')}
                >
                  {SHAPE_LABELS[value]}
                </button>
              ))}
            </div>
            <label className="ml-auto flex items-center gap-2 text-xs">
              <Switch checked={mute} onCheckedChange={setMute} aria-label="Mute the sound" />
              Mute the sound
            </label>
          </div>
          {error && (
            <p role="alert" className="mt-3 rounded-md border border-red-500/40 bg-red-500/10 p-2 text-xs text-red-700 dark:text-red-300">
              {error}
            </p>
          )}
        </div>

        <DialogFooter className="flex-wrap gap-2 border-t px-6 py-4 sm:justify-between">
          <div>
            {onReset && settings && (
              <Button
                variant="ghost"
                size="sm"
                disabled={progress !== null}
                onClick={() => {
                  onReset();
                  onClose();
                }}
              >
                <RotateCcwIcon className="mr-1.5 h-3.5 w-3.5" />
                Use the original
              </Button>
            )}
          </div>
          <div className="flex gap-2">
            {progress !== null ? (
              <Button variant="outline" size="sm" onClick={() => stop.current?.abort()}>
                Stop
              </Button>
            ) : (
              <Button variant="outline" size="sm" onClick={onClose}>
                Cancel
              </Button>
            )}
            <Button size="sm" className={ACCENT_BUTTON} disabled={progress !== null || !url} onClick={() => void save()}>
              {progress !== null ? (
                <>
                  <Loader2Icon className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                  Making the video, {Math.round(progress * 100)}%
                </>
              ) : (
                'Save the edit'
              )}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
