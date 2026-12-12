"use client";

// The side panel beside the activity bar, in every view: the editor's palette,
// Growth's sections, Capture's device settings and the rest. Its right edge is
// a handle, drawn like the right dock's, that drags the panel between three
// stops: wide, narrow and hidden (workspaceLayout.ts). The content lays out
// for the stop the edge is nearest to while it moves, so the palette folds to
// one column under the pointer, and a let-go panel glides to the stop its
// throw reaches. A hidden panel leaves its handle at the bar's edge, drawn as
// a tab: a click on it brings the panel back as it was, and a drag pulls the
// panel out to either stop.
//
// A hidden panel can also show for a moment, over its view rather than beside
// it, from the arrow on the activity bar: the palette to drag a picture onto
// the canvas, a list of sections to pick one. It goes again at a click outside
// it, at Escape, and in a list of sections once one is picked. Its stored size
// stays hidden, and the tab at its edge keeps it open.
//
// The panel is a frame that clips its content. The content keeps its own
// width, right-aligned, so a panel that hides slides away under the bar
// rather than squeezing its columns down to nothing.
//
// Content inside adapts through the `side` group: a class such as
// `group-data-[panel-size=narrow]/side:grid-cols-1` applies while the panel is
// at its narrow stop or being dragged near it. A view whose panel is a column
// only from md or lg puts that breakpoint in front too, since below it the
// frame takes no room of its own (`display: contents`) and the view lays the
// panel out its own way.

import React, { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Sidebar } from '@/components/ui/sidebar';
import { cn } from '@/lib/utils';
import {
  PANEL_SPECS,
  beginPanelDrag,
  cancelPanelDrag,
  closingContentWidth,
  endPanelDrag,
  panelState,
  peekPanel,
  peekingPanel,
  settledWidth,
  setPanelSize,
  shapeAt,
  stepPanel,
  togglePanel,
  updatePanelDrag,
  useLivePanelTarget,
  useLivePanelWidth,
  usePanelInline,
  usePanelState,
  usePeekingPanel,
  type OpenSize,
  type PanelSize,
  type PanelView,
} from '@/lib/workspaceLayout';

const PanelShape = createContext<OpenSize | null>(null);

/**
 * The layout a view's panel content takes right now: 'narrow' at the narrow
 * stop (a list of sections shows only its icons), 'wide' otherwise, and null
 * outside a panel or below the width where the panel is a column.
 */
export function useSidePanelShape(): OpenSize | null {
  return useContext(PanelShape);
}

/**
 * Where a panel is drawn right now: the frame's width, its content's, and the
 * layout the content takes. `peeking` is a hidden panel shown over its view for
 * now, at the size it last had; its frame stays 0 wide, so nothing beside it moves.
 */
export function usePanelGeometry(view: PanelView) {
  const spec = PANEL_SPECS[view];
  const state = usePanelState(view);
  const live = useLivePanelWidth(view);
  const inline = usePanelInline(view);
  const dragging = live !== null;
  const open = state.size !== 'hidden';
  const peeking = usePeekingPanel() === view && !open && !dragging && inline;
  const frame = live ?? settledWidth(view, state);
  const openWidth = spec[open ? (state.size as 'wide' | 'narrow') : state.lastOpen];
  const content =
    live !== null ? Math.max(live, spec.narrow) : open || peeking ? openWidth : closingContentWidth(view) ?? openWidth;
  return { spec, state, open, dragging, peeking, frame, content, shape: shapeAt(content, spec) };
}

/** Where a press on the handle starts from: the edge as drawn, over the view too while the panel shows for a moment. */
function edgeWidth(view: PanelView): number {
  const state = panelState(view);
  return peekingPanel() === view && state.size === 'hidden' ? PANEL_SPECS[view][state.lastOpen] : settledWidth(view, state);
}

/** What stays over a view while its panel shows there for a moment: the panel, its tab, the arrow that toggles it, and what opens from them. */
const PEEK_KEEPERS =
  '[data-panel-peek-toggle], [data-radix-popper-content-wrapper], [role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]';

/** Something that takes Escape for itself is open in front: a dialog, a menu, a list. */
const OPEN_IN_FRONT =
  '[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"], [role="menu"][data-state="open"], [role="listbox"][data-state="open"]';

/**
 * Ends a panel's moment over its view at a press outside it, at Escape, when
 * the focus goes into a frame on the page (a press there reaches no listener
 * here), and when the window gets too narrow for the panel to be a column.
 * Escape with the focus in the panel gives it to the view's button on the bar.
 */
function usePeekDismiss(view: PanelView, panelRef: React.RefObject<HTMLElement>, peeking: boolean): void {
  const inline = usePanelInline(view);
  useEffect(() => {
    if (!inline && peekingPanel() === view) peekPanel(null);
  }, [inline, view]);
  useEffect(() => {
    if (!peeking) return;
    const keeps = (target: EventTarget | null) =>
      target instanceof Element &&
      (!!panelRef.current?.contains(target) || !!target.closest(`[data-panel-handle="${view}"], ${PEEK_KEEPERS}`));
    const down = (event: PointerEvent) => {
      if (!keeps(event.target)) peekPanel(null);
    };
    const key = (event: KeyboardEvent) => {
      // Ahead of the canvas's own Escape, which may mark the key as used.
      if (event.key !== 'Escape' || document.querySelector(OPEN_IN_FRONT)) return;
      const focusWasIn = !!panelRef.current?.contains(document.activeElement);
      peekPanel(null);
      if (focusWasIn) document.querySelector<HTMLElement>(`[data-bar-slot="${view}"] button`)?.focus({ preventScroll: true });
    };
    const blur = () => {
      const focused = document.activeElement;
      if (focused instanceof HTMLIFrameElement && !keeps(focused)) peekPanel(null);
    };
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('keydown', key, true);
    window.addEventListener('blur', blur);
    return () => {
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('blur', blur);
    };
  }, [peeking, view, panelRef]);
}

/**
 * A panel's moment over its view and the 200ms after it, while it slides away
 * ('out'), unless it went because it was kept open. Null otherwise.
 */
function usePeekPresence(peeking: boolean, open: boolean): 'in' | 'out' | null {
  const [leaving, setLeaving] = useState(false);
  const was = useRef(peeking);
  useEffect(() => {
    const before = was.current;
    was.current = peeking;
    if (peeking || !before) return;
    setLeaving(true);
    const done = window.setTimeout(() => setLeaving(false), 200);
    return () => {
      window.clearTimeout(done);
      setLeaving(false);
    };
  }, [peeking]);
  if (peeking) return 'in';
  return leaving && !open ? 'out' : null;
}

/**
 * Where the editor's panel starts while it shows over the canvas: at the top
 * of the canvas, under the editor's tab strip and toolbar, as the other views'
 * panels start under their headers.
 */
function usePeekTop(peeking: boolean): number {
  const [top, setTop] = useState(0);
  useLayoutEffect(() => {
    if (!peeking) return;
    const measure = () => setTop(Math.max(0, Math.round(document.querySelector('[data-canvas-area]')?.getBoundingClientRect().top ?? 0)));
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [peeking]);
  return top;
}

/**
 * Whether the panel was kept open from its moment over the view in this
 * render: it then stands where it showed, with no glide from 0.
 */
function useKeptFromPeek(peeking: boolean, open: boolean): boolean {
  const was = useRef(peeking);
  const kept = was.current && !peeking && open;
  useEffect(() => {
    was.current = peeking;
  });
  return kept;
}

/** A panel's frame eases to a stop; it follows the pointer exactly while dragged. */
const SETTLE = 'transition-[width] duration-200 [transition-timing-function:cubic-bezier(0.2,0.8,0.2,1)] motion-reduce:transition-none';

/** Pixels per millisecond over the last tenth of a second of a drag. */
function velocityOf(samples: Array<{ x: number; t: number }>, now: number): number {
  const recent = samples.filter((sample) => now - sample.t <= 100);
  if (recent.length < 2) return 0;
  const first = recent[0];
  const last = recent[recent.length - 1];
  const elapsed = last.t - first.t;
  return elapsed > 0 ? (last.x - first.x) / elapsed : 0;
}

/**
 * Drags a panel by its edge. `startWidth` is where the edge is when the press
 * lands. Returns the pointer handler and whether the last press was a drag,
 * so a click that ends one can be told from a plain click.
 *
 * The press is followed on the window, so it ends wherever the pointer is let
 * go.
 */
function usePanelDrag(view: PanelView, startWidthOf: () => number) {
  const dragged = useRef(false);
  const cancelPress = useRef<(() => void) | null>(null);
  useEffect(() => () => cancelPress.current?.(), []);

  const onPointerDown = (event: React.PointerEvent<HTMLElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    cancelPress.current?.();
    dragged.current = false;
    event.currentTarget.setPointerCapture(event.pointerId);
    const { pointerId, clientX: startX } = event;
    const startWidth = startWidthOf();
    const samples = [{ x: startX, t: event.timeStamp }];
    // A pointer held still sends no moves, so the speed the snap label reads is
    // set back to zero once the moves stop.
    let still: number | undefined;

    const finish = (settle: () => void) => {
      window.clearTimeout(still);
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('pointerup', up, true);
      window.removeEventListener('pointercancel', cancel, true);
      cancelPress.current = null;
      if (dragged.current) settle();
    };
    const move = (moveEvent: PointerEvent) => {
      if (moveEvent.pointerId !== pointerId) return;
      const dx = moveEvent.clientX - startX;
      if (!dragged.current) {
        if (Math.abs(dx) < 3) return;
        dragged.current = true;
        beginPanelDrag(view, startWidth);
      }
      samples.push({ x: moveEvent.clientX, t: moveEvent.timeStamp });
      if (samples.length > 12) samples.shift();
      const width = startWidth + dx;
      updatePanelDrag(width, velocityOf(samples, moveEvent.timeStamp));
      window.clearTimeout(still);
      still = window.setTimeout(() => updatePanelDrag(width, 0), 120);
    };
    const up = (upEvent: PointerEvent) => {
      if (upEvent.pointerId === pointerId) finish(() => endPanelDrag(velocityOf(samples, upEvent.timeStamp)));
    };
    const cancel = (cancelEvent: PointerEvent) => {
      if (cancelEvent.pointerId === pointerId) finish(cancelPanelDrag);
    };
    cancelPress.current = () => finish(cancelPanelDrag);
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', up, true);
    window.addEventListener('pointercancel', cancel, true);
  };

  return { handlers: { onPointerDown }, dragged };
}

/** Whether a view draws its side panel, a hidden one included. The Website view has none until there is a site. */
export function hasSidePanel(view: PanelView): boolean {
  return document.querySelector(`[data-side-panel="${view}"]`) !== null;
}

/** How many of each view's side panels are drawn, for the bar, which has to know when one comes or goes. */
const drawnPanels = new Map<PanelView, number>();
const drawnListeners = new Set<() => void>();

function useCountDrawn(view: PanelView): void {
  useEffect(() => {
    const count = (by: number) => {
      drawnPanels.set(view, (drawnPanels.get(view) ?? 0) + by);
      drawnListeners.forEach((listener) => listener());
    };
    count(1);
    return () => count(-1);
  }, [view]);
}

/** `hasSidePanel` for a component, which draws again when the view's panel comes or goes. */
export function useHasSidePanel(view: PanelView | null): boolean {
  return useSyncExternalStore(
    (listener) => {
      drawnListeners.add(listener);
      return () => {
        drawnListeners.delete(listener);
      };
    },
    () => view !== null && (drawnPanels.get(view) ?? 0) > 0,
    () => false
  );
}

/**
 * The panel's right edge. Drag it, flick it, double-click it to switch between
 * wide and narrow, or use the arrow keys on it (Home hides, End widens, Enter
 * hides and shows).
 *
 * A hidden panel keeps it, tucked against the bar's edge as a tab, so the
 * panel can come back from where it went: a click brings it back as it was,
 * and a drag pulls it out. The tab sits right of the bar's border, never over
 * it: a view can clip what crosses its left edge (Website does), and the
 * editor's panel is drawn under the bar.
 */
function PanelHandle({ view }: { view: PanelView }) {
  const { spec, state, open, frame, peeking, content } = usePanelGeometry(view);
  const { handlers, dragged } = usePanelDrag(view, () => edgeWidth(view));
  const target = useLivePanelTarget(view);
  const dragging = target !== null;
  const targetWidth = target === null ? 0 : target === 'hidden' ? 0 : spec[target];
  const tucked = !open && !dragging;

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'ArrowLeft') stepPanel(view, -1);
    else if (event.key === 'ArrowRight') stepPanel(view, 1);
    else if (event.key === 'Home') setPanelSize(view, 'hidden');
    else if (event.key === 'End') setPanelSize(view, 'wide');
    else if (event.key === 'Enter' || event.key === ' ') togglePanel(view);
    else return;
    event.preventDefault();
  };

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize the side panel"
      aria-valuemin={0}
      aria-valuemax={spec.wide}
      aria-valuenow={Math.round(peeking ? content : frame)}
      aria-valuetext={spec.names[state.size]}
      tabIndex={0}
      title={
        peeking
          ? 'Click to keep the side panel open, or drag to choose its width'
          : tucked
            ? 'Click to show the side panel, or drag it out to choose its width'
            : 'Drag to resize or hide the panel, double-click to switch between wide and narrow'
      }
      data-panel-handle={view}
      className={cn(
        'group/handle absolute inset-y-0 z-20 w-2 touch-none outline-none',
        // On the panel's border, or just past the bar's while the panel is hidden.
        tucked ? 'left-full cursor-e-resize' : '-right-1 cursor-col-resize',
        // Three times the width for a finger to land on, none of it over the bar.
        "[@media(pointer:coarse)]:before:absolute [@media(pointer:coarse)]:before:inset-y-0 [@media(pointer:coarse)]:before:content-['']",
        tucked ? '[@media(pointer:coarse)]:before:-right-4 [@media(pointer:coarse)]:before:left-0' : '[@media(pointer:coarse)]:before:-inset-x-2'
      )}
      {...handlers}
      onClick={() => {
        // The release at the end of a drag is no click. Over the view for a moment, a click keeps it open.
        const now = panelState(view);
        if (!dragged.current && now.size === 'hidden') setPanelSize(view, now.lastOpen);
      }}
      onDoubleClick={() => {
        if (open) setPanelSize(view, state.size === 'wide' ? 'narrow' : 'wide');
      }}
      onKeyDown={onKeyDown}
    >
      <div
        className={cn(
          'h-full w-0.5 transition-colors',
          tucked ? 'mr-auto' : 'mx-auto',
          dragging ? 'bg-primary' : 'group-hover/handle:bg-primary/60 group-focus-visible/handle:bg-primary'
        )}
      />
      {/* The right dock's three dots, so both edges read as one kind of thing. */}
      <div
        aria-hidden="true"
        data-panel-grip={tucked ? 'tab' : 'edge'}
        className={cn(
          'absolute top-1/2 flex -translate-y-1/2 flex-col items-center gap-[3px] border bg-card transition-[transform,border-color] duration-150',
          tucked
            ? 'left-0 origin-left rounded-r-full border-l-0 py-2 pl-0.5 pr-1 shadow-sm group-hover/handle:scale-110 group-hover/handle:border-primary/60 group-focus-visible/handle:border-primary'
            : 'left-1/2 -translate-x-1/2 rounded-full px-px py-1',
          !tucked && (dragging ? 'scale-125 border-primary' : 'group-hover/handle:scale-110 group-focus-visible/handle:border-primary')
        )}
      >
        {[0, 1, 2].map((dot) => (
          <span
            key={dot}
            className={cn(
              'h-[3px] w-[3px] rounded-full transition-colors',
              dragging ? 'bg-primary' : 'bg-muted-foreground/70 group-hover/handle:bg-primary group-focus-visible/handle:bg-primary'
            )}
          />
        ))}
      </div>
      {target !== null && (
        <>
          {/* Where the edge will settle when let go. */}
          {Math.abs(targetWidth - frame) > 6 && (
            <span
              aria-hidden="true"
              data-panel-snap-guide={target}
              className="pointer-events-none absolute inset-y-0 w-0 border-l-2 border-dashed border-primary/60"
              style={{ left: `calc(50% + ${Math.round(targetWidth - frame) - 1}px)` }}
            />
          )}
          <span
            aria-hidden="true"
            data-panel-snap-label={target}
            className="pointer-events-none absolute left-full top-1/2 ml-2 -translate-y-1/2 whitespace-nowrap rounded-full bg-primary px-2 py-0.5 text-[10px] font-medium text-primary-foreground shadow-md"
          >
            {spec.names[target]}
          </span>
        </>
      )}
    </div>
  );
}

/** Keeps a hidden panel's controls out of reach of Tab and of screen readers while it is out of sight. */
function useInertWhenHidden(ref: React.RefObject<HTMLElement>, hidden: boolean): void {
  useLayoutEffect(() => {
    ref.current?.toggleAttribute('inert', hidden);
  }, [ref, hidden]);
}

/**
 * Marks the page while the palette's edge moves, held or gliding to a stop.
 * The canvas beside it moves in each of those frames, and globals.css has
 * WebKit draw it in a way that keeps up.
 */
function useMovingMark(dragging: boolean, size: PanelSize): void {
  const last = useRef({ dragging, size });
  useLayoutEffect(() => {
    if (last.current.dragging === dragging && last.current.size === size) return;
    last.current = { dragging, size };
    const page = document.documentElement;
    page.setAttribute('data-panel-moving', '');
    // The glide (SETTLE) takes 200ms.
    const atRest = dragging ? undefined : window.setTimeout(() => page.removeAttribute('data-panel-moving'), 300);
    return () => {
      window.clearTimeout(atRest);
      page.removeAttribute('data-panel-moving');
    };
  }, [dragging, size]);
}

const FRAME = {
  md: 'max-md:contents md:flex md:w-[var(--side-frame)]',
  lg: 'max-lg:contents lg:flex lg:w-[var(--side-frame)]',
};
const CONTENT = {
  md: 'max-md:contents md:flex md:w-[var(--side-content)]',
  lg: 'max-lg:contents lg:flex lg:w-[var(--side-content)]',
};
const EDGE = { md: 'md:block', lg: 'lg:block' };

/**
 * A view's side panel, in the view's own row: the panel goes in `children`
 * and fills the frame (give it `md:flex-1 md:min-h-0`, or `lg:` for a view
 * that is a column from lg). Below the view's breakpoint the frame and its
 * content take no room of their own, and the view lays the panel out its way.
 */
export function SidePanel({ view, children }: { view: PanelView; children: React.ReactNode }) {
  const { spec, state, open, dragging, peeking, frame, content, shape } = usePanelGeometry(view);
  const inline = usePanelInline(view);
  const frameRef = useRef<HTMLDivElement>(null);
  useCountDrawn(view);
  useInertWhenHidden(frameRef, inline && !open && !dragging && !peeking);
  usePeekDismiss(view, frameRef, peeking);
  const presence = usePeekPresence(peeking, open);
  const kept = useKeptFromPeek(peeking, open);
  const from = spec.from;
  return (
    <>
      <div
        ref={frameRef}
        data-side-panel={view}
        data-panel-size={shape}
        data-panel-state={state.size}
        data-panel-peek={presence ?? undefined}
        className={cn(
          'group/side shrink-0',
          FRAME[from],
          // Over the view for a moment the frame stays 0 wide and its content
          // spills out over the view, so nothing beside the panel moves.
          presence ? 'relative z-40 justify-start overflow-visible' : 'justify-end overflow-hidden',
          !dragging && !kept && SETTLE
        )}
        style={{ '--side-frame': `${frame}px`, '--side-content': `${content}px` } as React.CSSProperties}
      >
        <div
          className={cn(
            'shrink-0 flex-col',
            CONTENT[from],
            presence && 'bg-background shadow-2xl',
            presence === 'in' && 'duration-200 animate-in fade-in-0 slide-in-from-left-4 motion-reduce:animate-none',
            presence === 'out' && 'fill-mode-forwards duration-200 animate-out fade-out-0 slide-out-to-left-4 motion-reduce:hidden'
          )}
          onClick={(event) => {
            // A list of sections goes once one is picked; the panel of controls stays for the next.
            if (peeking && event.target instanceof Element && event.target.closest('nav button, nav a')) peekPanel(null);
          }}
        >
          <PanelShape.Provider value={inline ? shape : null}>{children}</PanelShape.Provider>
        </div>
      </div>
      {/* No width of its own: the handle sits on the panel's border, and on the bar's while the panel is hidden. */}
      <div
        className={cn('relative hidden w-0 shrink-0', presence ? 'z-40' : 'z-20', EDGE[from])}
        style={peeking ? { left: content } : undefined}
      >
        <PanelHandle view={view} />
      </div>
    </>
  );
}

/**
 * The editor's palette panel from lg up. Fixed beside the bar, with a block in
 * the row that keeps the canvas clear of it.
 * Below lg the palette is a sheet (the Sidebar component's own phone layout).
 */
export function EditorSidePanel({ children, className }: { children: React.ReactNode; className?: string }) {
  const view: PanelView = 'editor';
  const { state, open, dragging, peeking, frame, content, shape } = usePanelGeometry(view);
  const inline = usePanelInline(view);
  const panelRef = useRef<HTMLDivElement>(null);
  const clipRef = useRef<HTMLDivElement>(null);
  useCountDrawn(view);
  useInertWhenHidden(clipRef, inline && !open && !dragging && !peeking);
  usePeekDismiss(view, panelRef, peeking);
  const presence = usePeekPresence(peeking, open);
  const peekTop = usePeekTop(peeking);
  useMovingMark(dragging, state.size);
  const motion = dragging ? '' : SETTLE;
  return (
    <>
      {/* Keeps the canvas clear of the panel. Not of one shown over it for a moment. */}
      <div aria-hidden="true" className={cn('relative hidden h-svh shrink-0 lg:block', motion)} style={{ width: frame }} />
      <div
        ref={panelRef}
        // Over the canvas while it shows for a moment, and while it slides away:
        // under the editor's toolbar (z-50, and later on the page), over the
        // canvas's own corners (z-40), and under what opens in front (z-50, later still).
        className={cn('fixed inset-y-0 hidden lg:flex', presence ? 'z-50' : 'z-10', motion, className)}
        style={{ width: peeking ? content : frame, top: presence ? peekTop : undefined }}
        data-side-panel={view}
        data-panel-state={state.size}
        data-panel-peek={presence ?? undefined}
      >
        <div
          ref={clipRef}
          data-panel-size={shape}
          className={cn(
            'group/side flex h-full w-full justify-end overflow-hidden',
            // The app's name, beside the tab strip when docked, is left out over the canvas.
            presence && 'shadow-2xl [&_[data-sidebar=header]]:hidden'
          )}
        >
          <div
            className="flex h-full shrink-0 flex-col border-r bg-sidebar text-sidebar-foreground"
            style={{ width: content }}
          >
            <PanelShape.Provider value={inline ? shape : null}>{children}</PanelShape.Provider>
          </div>
        </div>
        <PanelHandle view={view} />
      </div>
    </>
  );
}

/**
 * The editor's palette chrome in whichever frame fits the window: the
 * Sidebar's sheet below lg, where useIsMobile draws one, and the resizable
 * panel from lg up.
 */
export function EditorPanelFrame({ mobile, className, children }: { mobile: boolean; className?: string; children: React.ReactNode }) {
  if (mobile) {
    return (
      <Sidebar side="left" collapsible="offcanvas" variant="sidebar" className={cn('border-r', className)}>
        {children}
      </Sidebar>
    );
  }
  return <EditorSidePanel className={className}>{children}</EditorSidePanel>;
}
