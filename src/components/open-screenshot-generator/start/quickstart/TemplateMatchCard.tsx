"use client";

import React, { useEffect, useMemo, useRef, useState } from 'react';
import Image from 'next/image';
import { ArrowRight, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { withBasePath } from '@/lib/basePath';
import { StaticArtboard } from '@/components/open-screenshot-generator/StaticArtboard';
import type { ArtboardState, DeviceFrameElementProps, Project } from '@/types/artboard';
import { fillTemplate, type FillOptions, type PlaceableShot } from '@/lib/intake/autoFill';
import { computeSpill, spillFor } from '@/lib/spanArtboards';
import type { TemplateScore } from '@/lib/intake/templateIndex';
import { deckBoardBox, flattenBoard3d } from './deckLayout';

interface TemplateMatchCardProps {
  template: Project;
  scored: TemplateScore;
  shots: PlaceableShot[];
  fillOptions: FillOptions;
  /** Which uploaded shot lands in which device element, by element id. */
  ownerOf?: Map<string, number>;
  /**
   * Whether this card may mount live boards. The deck hands out a budget,
   * because a 3D device frame costs a WebGL context and the browser evicts the
   * oldest one once roughly sixteen are alive, blanking it.
   */
  live: boolean;
  /** Over budget: render live, but with the 3D frames flattened. */
  downgrade3d?: boolean;
  /** The shot the user is pointing at, so the board holding it can answer. */
  highlightShot?: number | null;
  onHoverBoard?: (shotIndex: number | null) => void;
  selected?: boolean;
  onSelect: () => void;
  onUse: () => void;
  /** How much smaller than full size the boards are drawn, so three cards fit across (deckScale). */
  scale?: number;
}

/**
 * One ranked result, showing the user's own screenshots inside a finished
 * design.
 *
 * This is the whole argument for the flow. Every competitor asks for a name, a
 * category and a context paragraph, then runs a model, and only then shows you
 * something. Here the boards are rendered from the real artboard components,
 * with the real screenshots in the real frames, before the user has typed
 * anything. It is the same renderer the canvas and the PNG export use, so what
 * is in this card is what comes out.
 *
 * The boards mount only once the card has been scrolled to, and a card the 3D
 * budget cannot cover still renders the user's content: it flattens the frames
 * rather than falling back to a stock picture of somebody else's app.
 */
export function TemplateMatchCard({
  template,
  scored,
  shots,
  fillOptions,
  ownerOf,
  live,
  downgrade3d,
  highlightShot,
  onHoverBoard,
  selected,
  onSelect,
  onUse,
  scale = 1,
}: TemplateMatchCardProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);

  const box = useMemo(() => deckBoardBox(scored.entry.canvas, scale), [scored.entry.canvas, scale]);

  // Mount the live boards only once the card has been scrolled to. With ninety
  // candidates in the deck, building every board up front is both a long task
  // and a pile of WebGL contexts nobody is looking at.
  useEffect(() => {
    const node = ref.current;
    if (!node || typeof IntersectionObserver === 'undefined') {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setVisible(true);
            observer.disconnect();
          }
        }
      },
      { rootMargin: '300px' }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const filled = useMemo((): ArtboardState[] | null => {
    if (!live || !visible || shots.length === 0) return null;
    // 'keep' rather than the caller's policy: a card is a look at the design,
    // and trimming boards out of the preview would make two templates that fit
    // differently look identical.
    const result = fillTemplate(template, shots, { ...fillOptions, unusedBoards: 'keep' });
    const all = result.project.projectData ?? [];
    return downgrade3d ? all.map(flattenBoard3d) : all;
  }, [live, visible, shots, template, fillOptions, downgrade3d]);
  // Elements that reach across a seam from a neighbouring artboard, drawn on
  // this one as the editor and the export draw them (Tickrow's second phone
  // starts on the first artboard). Read over every artboard, so the last one
  // shown also gets what reaches back from the first one hidden. The 3D frames
  // are already flattened here, so a copy of a phone is as flat as the phone.
  const spill = useMemo(() => (filled ? computeSpill(filled) : null), [filled]);
  const boards = useMemo(() => filled?.slice(0, box.boardsShown) ?? null, [filled, box.boardsShown]);

  const isPlaceholder = !template.previewImage || template.previewImage.includes('placehold.co');
  const columns = boards?.length ?? box.boardsShown;

  /** The first shot a board holds, for the hover handshake with the strip. */
  const shotOnBoard = (board: ArtboardState): number | null => {
    if (!ownerOf) return null;
    for (const element of board.elements) {
      if (element.type !== 'device') continue;
      const owner = ownerOf.get((element as DeviceFrameElementProps).id);
      if (owner !== undefined) return owner;
    }
    return null;
  };

  // Counted the way the screenshots are placed: a watch face only takes a
  // watch screenshot, so a phone set does not count it as room.
  const badge =
    shots.length === 0
      ? `${scored.entry.slots.length} ${scored.entry.slots.length === 1 ? 'slot' : 'slots'}`
      : scored.fits === shots.length
        ? `Holds all ${shots.length}`
        : `Fits ${scored.fits} of ${shots.length}`;
  // The first reason is often the badge's own words ("Holds all 3"), and the
  // card said them twice.
  const reasons = scored.reasons.filter((reason) => reason !== badge);

  return (
    <div
      ref={ref}
      role="button"
      tabIndex={0}
      aria-pressed={selected}
      onClick={onSelect}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          onSelect();
        }
      }}
      // Width follows the boards, because the deck mixes canvas shapes that
      // differ by more than 4x and a fixed grid column would letterbox most of
      // them. flex-wrap in the parent absorbs the variation, and the deck's
      // scale keeps three cards across.
      style={{ width: box.boardWidth * columns + 8 * (columns - 1) + 24 }}
      className={cn(
        'group flex cursor-pointer flex-col overflow-hidden rounded-xl border bg-card text-left transition-all',
        'hover:-translate-y-0.5 hover:border-primary/50 hover:shadow-lg',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2',
        selected && 'border-primary shadow-lg ring-1 ring-primary'
      )}
    >
      {/* Card chrome stays OUTSIDE whatever StaticArtboard marks with
          data-artboard-surface, or it inherits the forced-light artboard
          palette and stops reading in dark mode. */}
      <div className="overflow-hidden bg-muted/40 p-3">
        {boards && boards.length > 0 ? (
          <div className="flex gap-2 overflow-hidden">
            {boards.map((board) => {
              const owner = shotOnBoard(board);
              const lit = owner !== null && owner === highlightShot;
              return (
                <div
                  key={board.id}
                  onPointerEnter={() => onHoverBoard?.(owner)}
                  onPointerLeave={() => onHoverBoard?.(null)}
                  className={cn(
                    'relative overflow-hidden rounded transition-shadow',
                    lit && 'shadow-[0_0_0_3px_hsl(var(--primary))]'
                  )}
                >
                  <StaticArtboard
                    artboard={board}
                    scale={box.boardHeight / board.size.height}
                    spill={spillFor(spill, board.id)}
                  />
                </div>
              );
            })}
          </div>
        ) : template.previewImage ? (
          <div className="relative w-full overflow-hidden rounded" style={{ height: box.boardHeight }}>
            <Image
              src={withBasePath(template.previewImage)}
              alt={template.name}
              fill
              sizes="440px"
              className={isPlaceholder ? 'object-cover' : 'object-contain'}
            />
          </div>
        ) : (
          <div className="w-full rounded bg-muted" style={{ height: box.boardHeight }} />
        )}

        {/* Under the boards, not on them: in a corner, the badge covered
            Stepjam's third headline. One badge, and it says the thing that
            decides the pick. The count on the right says when the design has
            more boards than the card shows, or a five board template and a
            three board one look the same here. */}
        <div className="mt-2 flex items-center justify-between gap-2 text-[11px] font-medium tabular-nums">
          <span className="rounded-full bg-background/90 px-2 py-0.5 text-foreground shadow-sm">{badge}</span>
          {boards && scored.entry.boardCount > boards.length && (
            <span className="rounded-full bg-background/90 px-2 py-0.5 text-muted-foreground shadow-sm">
              {`+${scored.entry.boardCount - boards.length} more`}
            </span>
          )}
        </div>
      </div>

      <div className="flex min-w-0 flex-1 flex-col gap-2 border-t p-3">
        <div className="flex min-w-0 items-start justify-between gap-2">
          <h4 className="min-w-0 flex-1 truncate text-sm font-semibold">{template.name}</h4>
          <Button
            size="sm"
            variant={selected ? 'default' : 'ghost'}
            onClick={(event) => {
              event.stopPropagation();
              onUse();
            }}
            className="h-7 shrink-0 px-2 text-xs"
          >
            Use
            <ArrowRight className="h-3 w-3" />
          </Button>
        </div>
        {reasons.length > 0 && (
          <ul className="flex flex-wrap gap-1">
            {reasons.map((reason) => (
              <li
                key={reason}
                className="inline-flex items-center gap-1 rounded-full border bg-muted/60 px-1.5 py-0.5 text-[10px] leading-none text-muted-foreground"
              >
                {reason === 'Matches your words' && <Sparkles className="h-2.5 w-2.5" />}
                {reason}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
