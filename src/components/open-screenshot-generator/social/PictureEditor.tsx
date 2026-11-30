"use client";

// Turn, flip and crop a picture. In a post the edit belongs to that post only
// (Reset puts the picture back); in the media library "Save copy" keeps the
// original and adds the edited picture beside it. The crop box keeps to a
// network's shape when one is picked, and drags with a finger too.

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { FlipHorizontal2Icon, FlipVertical2Icon, RotateCcwIcon, RotateCwIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import type { ImageEdit } from '@/lib/social/types';
import { useMediaUrl } from './useMediaUrl';
import { ACCENT_BUTTON } from './SocialShared';

type Crop = NonNullable<ImageEdit['crop']>;

const SHAPES: Array<{ id: string; label: string; ratio: number | null; hint?: string }> = [
  { id: 'free', label: 'Free', ratio: null },
  { id: 'square', label: '1:1', ratio: 1, hint: 'Square, any feed' },
  { id: 'portrait', label: '4:5', ratio: 4 / 5, hint: 'Instagram and Facebook feed' },
  { id: 'tall', label: '9:16', ratio: 9 / 16, hint: 'Stories, Reels, TikTok, Shorts' },
  { id: 'pin', label: '2:3', ratio: 2 / 3, hint: 'Pinterest' },
  { id: 'wide', label: '16:9', ratio: 16 / 9, hint: 'X, LinkedIn, YouTube' },
  { id: 'link', label: '1.91:1', ratio: 1.91, hint: 'Instagram landscape, link cards' },
];

const NONE: ImageEdit = { rotate: 0, flipX: false, flipY: false };

function fitCrop(ratio: number, width: number, height: number): Crop {
  const imageRatio = width / height;
  if (ratio > imageRatio) {
    const share = imageRatio / ratio;
    return { x: 0, y: (1 - share) / 2, width: 1, height: share };
  }
  const share = ratio / imageRatio;
  return { x: (1 - share) / 2, y: 0, width: share, height: 1 };
}

export function PictureEditor({
  mediaId,
  name,
  initial,
  title,
  applyLabel,
  onApply,
  onClose,
}: {
  mediaId: string;
  name: string;
  initial?: ImageEdit;
  title: string;
  applyLabel: string;
  onApply: (edit: ImageEdit | undefined) => void;
  onClose: () => void;
}) {
  const url = useMediaUrl(mediaId);
  const [edit, setEdit] = useState<ImageEdit>(initial ?? NONE);
  const [shape, setShape] = useState<string>('free');
  const [image, setImage] = useState<HTMLImageElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ mode: 'move' | 'nw' | 'ne' | 'sw' | 'se'; x: number; y: number; start: Crop } | null>(null);

  useEffect(() => {
    if (!url) return;
    const element = new Image();
    element.onload = () => setImage(element);
    element.src = url;
  }, [url]);

  const turned = edit.rotate === 90 || edit.rotate === 270;
  const width = image ? (turned ? image.naturalHeight : image.naturalWidth) : 1;
  const height = image ? (turned ? image.naturalWidth : image.naturalHeight) : 1;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !image) return;
    const scale = Math.min(1, 1600 / Math.max(width, height));
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    const context = canvas.getContext('2d');
    if (!context) return;
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.translate(canvas.width / 2, canvas.height / 2);
    context.rotate((edit.rotate * Math.PI) / 180);
    context.scale(edit.flipX ? -1 : 1, edit.flipY ? -1 : 1);
    context.drawImage(image, (-image.naturalWidth * scale) / 2, (-image.naturalHeight * scale) / 2, image.naturalWidth * scale, image.naturalHeight * scale);
  }, [image, edit.rotate, edit.flipX, edit.flipY, width, height]);

  const ratio = SHAPES.find((entry) => entry.id === shape)?.ratio ?? null;
  const crop = edit.crop ?? { x: 0, y: 0, width: 1, height: 1 };

  const chooseShape = (id: string) => {
    setShape(id);
    const next = SHAPES.find((entry) => entry.id === id)?.ratio ?? null;
    setEdit((current) => ({ ...current, crop: next === null ? undefined : fitCrop(next, width, height) }));
  };

  const turn = (by: 90 | -90) => {
    setEdit((current) => ({ ...current, rotate: (((current.rotate + by) % 360) + 360) % 360 as ImageEdit['rotate'], crop: undefined }));
    setShape('free');
  };

  const onPointerDown = (mode: NonNullable<typeof drag.current>['mode']) => (event: React.PointerEvent) => {
    event.preventDefault();
    event.stopPropagation();
    (event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
    drag.current = { mode, x: event.clientX, y: event.clientY, start: crop };
  };

  const onPointerMove = (event: React.PointerEvent) => {
    const current = drag.current;
    const box = boxRef.current?.getBoundingClientRect();
    if (!current || !box) return;
    const dx = (event.clientX - current.x) / box.width;
    const dy = (event.clientY - current.y) / box.height;
    const start = current.start;
    let next: Crop = { ...start };
    if (current.mode === 'move') {
      next.x = Math.min(1 - start.width, Math.max(0, start.x + dx));
      next.y = Math.min(1 - start.height, Math.max(0, start.y + dy));
    } else {
      const left = current.mode === 'nw' || current.mode === 'sw';
      const top = current.mode === 'nw' || current.mode === 'ne';
      let x1 = start.x;
      let y1 = start.y;
      let x2 = start.x + start.width;
      let y2 = start.y + start.height;
      if (left) x1 = Math.min(x2 - 0.05, Math.max(0, x1 + dx));
      else x2 = Math.max(x1 + 0.05, Math.min(1, x2 + dx));
      if (top) y1 = Math.min(y2 - 0.05, Math.max(0, y1 + dy));
      else y2 = Math.max(y1 + 0.05, Math.min(1, y2 + dy));
      next = { x: x1, y: y1, width: x2 - x1, height: y2 - y1 };
      if (ratio !== null) {
        // Keep the shape: the height follows the width, inside the picture.
        const wanted = (next.width * width) / ratio / height;
        if (top) next.y = Math.max(0, y2 - wanted);
        next.height = Math.min(wanted, top ? y2 : 1 - next.y);
        next.width = (next.height * height * ratio) / width;
        if (left) next.x = x2 - next.width;
      }
    }
    setEdit((value) => ({ ...value, crop: next }));
  };

  const result = useMemo<ImageEdit | undefined>(() => {
    const whole = !edit.crop || (edit.crop.x <= 0.001 && edit.crop.y <= 0.001 && edit.crop.width >= 0.999 && edit.crop.height >= 0.999);
    const clean: ImageEdit = { rotate: edit.rotate, flipX: edit.flipX, flipY: edit.flipY, ...(whole ? {} : { crop: edit.crop }) };
    return clean.rotate === 0 && !clean.flipX && !clean.flipY && !clean.crop ? undefined : clean;
  }, [edit]);

  const pixels = `${Math.round(crop.width * width)} x ${Math.round(crop.height * height)}`;

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription className="truncate">{name}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap items-center gap-1.5">
          <Button size="sm" variant="outline" className="h-8" onClick={() => turn(-90)} title="Turn left">
            <RotateCcwIcon className="h-4 w-4" />
          </Button>
          <Button size="sm" variant="outline" className="h-8" onClick={() => turn(90)} title="Turn right">
            <RotateCwIcon className="h-4 w-4" />
          </Button>
          <Button size="sm" variant={edit.flipX ? 'secondary' : 'outline'} className="h-8" onClick={() => setEdit((value) => ({ ...value, flipX: !value.flipX }))} title="Flip left to right" aria-pressed={edit.flipX}>
            <FlipHorizontal2Icon className="h-4 w-4" />
          </Button>
          <Button size="sm" variant={edit.flipY ? 'secondary' : 'outline'} className="h-8" onClick={() => setEdit((value) => ({ ...value, flipY: !value.flipY }))} title="Flip upside down" aria-pressed={edit.flipY}>
            <FlipVertical2Icon className="h-4 w-4" />
          </Button>
          <span className="mx-1 h-5 w-px bg-border" aria-hidden />
          {SHAPES.map((entry) => (
            <button
              key={entry.id}
              type="button"
              title={entry.hint}
              onClick={() => chooseShape(entry.id)}
              className={cn('rounded-md border px-2 py-1 text-xs font-medium transition-colors', shape === entry.id ? 'border-[hsl(var(--social-accent))] bg-[hsl(var(--social-accent))]/10 text-[hsl(var(--social-accent))]' : 'hover:bg-muted')}
            >
              {entry.label}
            </button>
          ))}
          <span className="ml-auto text-xs tabular-nums text-muted-foreground">{pixels}</span>
        </div>
        <div className="flex max-h-[60vh] items-center justify-center overflow-hidden rounded-lg bg-[repeating-conic-gradient(#e5e7eb_0%_25%,#f8fafc_0%_50%)] bg-[length:16px_16px] p-3 dark:bg-[repeating-conic-gradient(#1f2937_0%_25%,#111827_0%_50%)]">
          <div ref={boxRef} className="relative inline-block max-h-[56vh]" onPointerMove={onPointerMove} onPointerUp={() => (drag.current = null)} style={{ touchAction: 'none' }}>
            <canvas ref={canvasRef} className="block max-h-[56vh] max-w-full" style={{ aspectRatio: `${width} / ${height}` }} />
            {image && (
              <div className="absolute inset-0">
                <div
                  className="absolute cursor-move border-2 border-white shadow-[0_0_0_9999px_rgba(0,0,0,0.45)]"
                  style={{ left: `${crop.x * 100}%`, top: `${crop.y * 100}%`, width: `${crop.width * 100}%`, height: `${crop.height * 100}%`, touchAction: 'none' }}
                  onPointerDown={onPointerDown('move')}
                >
                  <div className="pointer-events-none absolute inset-0 grid grid-cols-3 grid-rows-3">
                    {Array.from({ length: 9 }, (_, index) => (
                      <span key={index} className="border border-white/25" />
                    ))}
                  </div>
                  {(['nw', 'ne', 'sw', 'se'] as const).map((corner) => (
                    <span
                      key={corner}
                      onPointerDown={onPointerDown(corner)}
                      className={cn(
                        'absolute h-4 w-4 rounded-sm border-2 border-white bg-[hsl(var(--social-accent))]',
                        corner === 'nw' && '-left-2 -top-2 cursor-nwse-resize',
                        corner === 'ne' && '-right-2 -top-2 cursor-nesw-resize',
                        corner === 'sw' && '-bottom-2 -left-2 cursor-nesw-resize',
                        corner === 'se' && '-bottom-2 -right-2 cursor-nwse-resize'
                      )}
                      style={{ touchAction: 'none' }}
                    />
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
        <DialogFooter className="gap-2 sm:justify-between">
          <Button
            variant="ghost"
            onClick={() => {
              setEdit(NONE);
              setShape('free');
            }}
          >
            Reset
          </Button>
          <div className="flex gap-2">
            <Button variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button className={ACCENT_BUTTON}
              onClick={() => {
                onApply(result);
                onClose();
              }}
            >
              {applyLabel}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
