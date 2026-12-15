"use client";

// How the left edge of the window is laid out: how wide each view's side panel
// is, and the order of the activity bar's buttons.
//
// Every view has a side panel beside the bar (the editor's palette, Growth's
// sections, Capture's device settings) and each one stops at three widths:
// wide, narrow (the palette in one column, a list of sections as icons only)
// and hidden. A view remembers its own, so the palette can stay narrow while
// Growth keeps its names. While a panel is dragged its width follows the
// pointer here, outside React state, where the panel and its handle both read
// it. A hidden panel can also be shown over its view for a moment, from the
// arrow on the activity bar (`peekPanel`), which changes nothing stored.
//
// The same shape as editorPreferences.ts: one cache, one listener set, one
// localStorage key, and a `storage` listener so another window of the app
// follows along. settingsBackup/ reads and writes the whole of it as part of
// the user's settings file.

import { useSyncExternalStore } from 'react';
import { LAYOUT_STORAGE_KEY, PALETTE_PX } from './layoutBoot';

export type PanelView = 'editor' | 'capture' | 'cutout' | 'growth' | 'compliance' | 'website' | 'seo';
export type OpenSize = 'wide' | 'narrow';
export type PanelSize = OpenSize | 'hidden';

export interface PanelSpec {
  /** Pixels at each stop. */
  wide: number;
  narrow: number;
  /** The window width from which the panel is a column beside the view (Tailwind's md or lg). Below it the view lays the panel out its own way. */
  from: 'md' | 'lg';
  /** What each stop is called while the panel is dragged. */
  names: Record<PanelSize, string>;
}

const COLUMNS = { wide: 'Two columns', narrow: 'One column', hidden: 'Hidden' };
const SECTIONS = { wide: 'Icons and names', narrow: 'Icons only', hidden: 'Hidden' };

/**
 * At the editor's narrow stop the palette's tabs go in rows of three and its
 * tiles in one column. The lists of sections (Growth, Store compliance, SEO,
 * Website) go narrow as a strip of icons, 60px: an icon button and the
 * panel's padding.
 */
export const PANEL_SPECS: Record<PanelView, PanelSpec> = {
  editor: { wide: PALETTE_PX.wide, narrow: PALETTE_PX.narrow, from: 'lg', names: COLUMNS },
  capture: { wide: 300, narrow: 240, from: 'md', names: { wide: 'Wide', narrow: 'Narrow', hidden: 'Hidden' } },
  cutout: { wide: 224, narrow: 152, from: 'md', names: COLUMNS },
  growth: { wide: 208, narrow: 60, from: 'md', names: SECTIONS },
  compliance: { wide: 208, narrow: 60, from: 'md', names: SECTIONS },
  seo: { wide: 208, narrow: 60, from: 'md', names: SECTIONS },
  website: { wide: 192, narrow: 60, from: 'lg', names: SECTIONS },
};

/** Tailwind's breakpoints, which the views' own layouts use. */
export const BREAKPOINT_PX = { md: 768, lg: 1024 } as const;

export function isPanelView(value: unknown): value is PanelView {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(PANEL_SPECS, value);
}

export interface PanelState {
  size: PanelSize;
  /** The size it opens to again. Kept while the panel is hidden. */
  lastOpen: OpenSize;
}

const DEFAULT_PANEL: PanelState = Object.freeze({ size: 'wide', lastOpen: 'wide' }) as PanelState;

/** Where the line between the views and the places under them goes in the bar's order. */
export const BAR_DIVIDER = '|';

/**
 * The buttons at the top of the activity bar, in the order a new install has
 * them. Account, Settings and About stay at the foot and are not in it. A
 * button this build does not show (Discover without a backend) keeps its place
 * in the order and is skipped when the bar is drawn.
 */
export const DEFAULT_BAR_ORDER: readonly string[] = Object.freeze([
  'editor',
  'capture',
  'cutout',
  'growth',
  'compliance',
  BAR_DIVIDER,
  'discover',
  'website',
  'seo',
]);

export interface WorkspaceLayout {
  panels: Partial<Record<PanelView, PanelState>>;
  /** The user's order for the bar's top buttons, the divider included. Null keeps DEFAULT_BAR_ORDER. */
  barOrder: string[] | null;
}

const isOpenSize = (value: unknown): value is OpenSize => value === 'wide' || value === 'narrow';
const isPanelSize = (value: unknown): value is PanelSize => isOpenSize(value) || value === 'hidden';

/**
 * A stored order made whole: names this build does not know are dropped, each
 * name kept once, and a known name missing from it (a view added in a later
 * version) goes back in after the name that comes before it by default.
 */
export function normalizeBarOrder(stored: unknown, defaults: readonly string[] = DEFAULT_BAR_ORDER): string[] {
  if (!Array.isArray(stored)) return [...defaults];
  const known = new Set(defaults);
  const out: string[] = [];
  for (const id of stored) {
    if (typeof id === 'string' && known.has(id) && !out.includes(id)) out.push(id);
  }
  defaults.forEach((id, index) => {
    if (out.includes(id)) return;
    let at = 0;
    for (let before = index - 1; before >= 0; before--) {
      const found = out.indexOf(defaults[before]);
      if (found !== -1) {
        at = found + 1;
        break;
      }
    }
    out.splice(at, 0, id);
  });
  return out;
}

/** The order with `id` moved to `index`, counted in the order without it. */
export function moveInOrder(order: readonly string[], id: string, index: number): string[] {
  const rest = order.filter((entry) => entry !== id);
  if (rest.length === order.length) return [...order];
  const at = Math.max(0, Math.min(rest.length, Math.round(index)));
  rest.splice(at, 0, id);
  return rest;
}

/**
 * A button let go this near to where it was picked up stays there. The line
 * between the buttons is only 7 pixels from the one beside it, and a hand
 * slips further than that.
 */
const STAYS_PX = 20;

/**
 * A button of the bar dragged `dy` pixels: how far it really goes, as it stops
 * at both ends of the list, and the place it would take if let go there. It has
 * passed another one once its leading edge is over the middle of that one. Its
 * own middle would not do: stopped at the end of the list, a tall button's
 * middle never reaches that of a short one there, and nothing could take the
 * short one's place.
 */
export function dragInOrder(slots: ReadonlyArray<{ top: number; height: number }>, index: number, dy: number): { dy: number; index: number } {
  const { top, height } = slots[index];
  const last = slots[slots.length - 1];
  const moved = Math.max(slots[0].top - top, Math.min(last.top + last.height - top - height, dy));
  if (Math.abs(moved) < STAYS_PX) return { dy: moved, index };
  const passed = slots.filter((slot, at) => {
    const middle = slot.top + slot.height / 2;
    return moved > 0 ? at > index && middle < top + height + moved : at < index && middle > top + moved;
  }).length;
  return { dy: moved, index: moved > 0 ? index + passed : index - passed };
}

/** Whether an order is the default one, so it can be stored as null. */
export function isDefaultBarOrder(order: readonly string[]): boolean {
  return order.length === DEFAULT_BAR_ORDER.length && order.every((id, index) => id === DEFAULT_BAR_ORDER[index]);
}

/** Anything read from storage or from a settings file, as a layout. What does not fit is left out. */
export function parseLayout(value: unknown): WorkspaceLayout {
  const layout: WorkspaceLayout = { panels: {}, barOrder: null };
  if (!value || typeof value !== 'object') return layout;
  const raw = value as { panels?: unknown; barOrder?: unknown };
  if (raw.panels && typeof raw.panels === 'object') {
    for (const [view, state] of Object.entries(raw.panels as Record<string, unknown>)) {
      if (!isPanelView(view) || !state || typeof state !== 'object') continue;
      const { size, lastOpen } = state as { size?: unknown; lastOpen?: unknown };
      if (!isPanelSize(size)) continue;
      layout.panels[view] = {
        size,
        lastOpen: isOpenSize(lastOpen) ? lastOpen : size === 'hidden' ? 'wide' : size,
      };
    }
  }
  if (Array.isArray(raw.barOrder)) {
    const order = normalizeBarOrder(raw.barOrder);
    layout.barOrder = isDefaultBarOrder(order) ? null : order;
  }
  return layout;
}

// --- the stored layout ------------------------------------------------------

/**
 * The width a panel's content keeps while it slides shut after a drag closed
 * it: the one it had when let go. Without it the content would jump to its
 * last open layout in the middle of closing.
 */
const closingContent = new Map<PanelView, number>();

let cache: WorkspaceLayout | null = null;
let orderCache: string[] | null = null;
const listeners = new Set<() => void>();
let watchingStorage = false;

function notify(): void {
  listeners.forEach((listener) => listener());
}

function watchStorage(): void {
  if (watchingStorage || typeof window === 'undefined') return;
  watchingStorage = true;
  window.addEventListener('storage', (event) => {
    if (event.key !== LAYOUT_STORAGE_KEY && event.key !== null) return;
    cache = null;
    orderCache = null;
    notify();
  });
}

export function getLayout(): WorkspaceLayout {
  if (cache) return cache;
  if (typeof window === 'undefined') return { panels: {}, barOrder: null };
  watchStorage();
  let stored: unknown = null;
  try {
    const raw = window.localStorage.getItem(LAYOUT_STORAGE_KEY);
    stored = raw ? JSON.parse(raw) : null;
  } catch {
    // Unreadable or blocked storage: the defaults hold.
  }
  cache = parseLayout(stored);
  return cache;
}

/** Replaces the whole layout, as a restored settings file does. */
export function setLayout(next: WorkspaceLayout): void {
  cache = parseLayout(next);
  orderCache = null;
  try {
    window.localStorage.setItem(LAYOUT_STORAGE_KEY, JSON.stringify(cache));
  } catch {
    // Kept for this window only.
  }
  notify();
}

export function subscribeLayout(listener: () => void): () => void {
  listeners.add(listener);
  watchStorage();
  return () => {
    listeners.delete(listener);
  };
}

export function panelState(view: PanelView): PanelState {
  return getLayout().panels[view] ?? DEFAULT_PANEL;
}

/** The width a panel settles at in its state, 0 when hidden. */
export function settledWidth(view: PanelView, state: PanelState = panelState(view)): number {
  return state.size === 'hidden' ? 0 : PANEL_SPECS[view][state.size];
}

/** Puts a panel at a stop. Hiding it keeps the size it had, to open to again. */
export function setPanelSize(view: PanelView, size: PanelSize): void {
  // Put at a stop, a panel shown for a moment stays as it is put.
  if (peeking === view) peekPanel(null);
  const current = panelState(view);
  const lastOpen = size !== 'hidden' ? size : current.size === 'hidden' ? current.lastOpen : current.size;
  if (current.size === size && current.lastOpen === lastOpen) return;
  if (size !== 'hidden') closingContent.delete(view);
  const layout = getLayout();
  setLayout({ ...layout, panels: { ...layout.panels, [view]: { size, lastOpen } } });
}

/** Hidden to the size it had, anything else to hidden. */
export function togglePanel(view: PanelView): void {
  const current = panelState(view);
  setPanelSize(view, current.size === 'hidden' ? current.lastOpen : 'hidden');
}

const STEPS: PanelSize[] = ['hidden', 'narrow', 'wide'];

/** One stop wider (1) or narrower (-1). */
export function stepPanel(view: PanelView, direction: 1 | -1): void {
  const index = STEPS.indexOf(panelState(view).size);
  const next = STEPS[Math.max(0, Math.min(STEPS.length - 1, index + direction))];
  setPanelSize(view, next);
}

/** Whether a panel was made narrow or hidden, or the bar's buttons were moved. */
export function layoutChanged(): boolean {
  const { panels, barOrder } = getLayout();
  return barOrder !== null || Object.values(panels).some((state) => state && state.size !== 'wide');
}

/** Every panel back to wide. */
export function resetPanels(): void {
  const layout = getLayout();
  if (!Object.keys(layout.panels).length) return;
  closingContent.clear();
  setLayout({ ...layout, panels: {} });
}

export function getBarOrder(): string[] {
  if (!orderCache) orderCache = normalizeBarOrder(getLayout().barOrder ?? DEFAULT_BAR_ORDER);
  return orderCache;
}

export function setBarOrder(order: readonly string[] | null): void {
  const normalized = order ? normalizeBarOrder(order) : null;
  setLayout({ ...getLayout(), barOrder: normalized && !isDefaultBarOrder(normalized) ? normalized : null });
}

export function usePanelState(view: PanelView): PanelState {
  return useSyncExternalStore(
    subscribeLayout,
    () => panelState(view),
    () => DEFAULT_PANEL
  );
}

/** Every view's panel state, for the activity bar. */
export function usePanelStates(): Partial<Record<PanelView, PanelState>> {
  return useSyncExternalStore(
    subscribeLayout,
    () => getLayout().panels,
    () => EMPTY_PANELS
  );
}
const EMPTY_PANELS: Partial<Record<PanelView, PanelState>> = Object.freeze({});

export function useLayoutChanged(): boolean {
  return useSyncExternalStore(subscribeLayout, layoutChanged, () => false);
}

export function useBarOrder(): string[] {
  return useSyncExternalStore(subscribeLayout, getBarOrder, () => DEFAULT_ORDER_COPY);
}
const DEFAULT_ORDER_COPY = [...DEFAULT_BAR_ORDER];

// --- dragging ------------------------------------------------------------------

/** Pixels per millisecond from which a let-go panel counts as thrown rather than placed. */
const FLING_SPEED = 0.8;

/**
 * The stop a panel let go at `width`, moving at `velocity` pixels per
 * millisecond (positive is wider), settles at. Placed, it goes to the nearest
 * stop. Thrown, it goes on to the next stop in the direction of the throw, so
 * a flick moves one stop and a fast drag that ends just short of a stop still
 * lands on it.
 */
export function snapPanel(width: number, velocity: number, spec: Pick<PanelSpec, 'wide' | 'narrow'>): PanelSize {
  const stops: Array<[PanelSize, number]> = [
    ['hidden', 0],
    ['narrow', spec.narrow],
    ['wide', spec.wide],
  ];
  const speed = Number.isFinite(velocity) ? velocity : 0;
  if (speed <= -FLING_SPEED) {
    for (let index = stops.length - 1; index >= 0; index--) if (stops[index][1] < width) return stops[index][0];
    return 'hidden';
  }
  if (speed >= FLING_SPEED) {
    for (const stop of stops) if (stop[1] > width) return stop[0];
    return 'wide';
  }
  let best = stops[0];
  for (const stop of stops) {
    if (Math.abs(stop[1] - width) < Math.abs(best[1] - width)) best = stop;
  }
  return best[0];
}

/** Past the wide stop the edge follows the pointer less and less, up to 40px, so the panel feels held there. */
export function rubberBand(width: number, spec: Pick<PanelSpec, 'wide'>): number {
  if (width <= spec.wide) return Math.max(0, width);
  return spec.wide + 40 * (1 - Math.exp(-(width - spec.wide) / 90));
}

/** Which way the content lays out at a width: two columns from halfway between the stops. */
export function shapeAt(width: number, spec: Pick<PanelSpec, 'wide' | 'narrow'>): OpenSize {
  return width >= (spec.narrow + spec.wide) / 2 ? 'wide' : 'narrow';
}

interface LiveDrag {
  view: PanelView;
  width: number;
  /** Pixels per millisecond the edge is moving at, positive is wider. */
  velocity: number;
}

let live: LiveDrag | null = null;
const liveListeners = new Set<() => void>();
function notifyLive(): void {
  liveListeners.forEach((listener) => listener());
}

export function subscribeLive(listener: () => void): () => void {
  liveListeners.add(listener);
  return () => {
    liveListeners.delete(listener);
  };
}

export function beginPanelDrag(view: PanelView, width: number): void {
  live = { view, width, velocity: 0 };
  // Dragged from where it shows for a moment, it settles at a stop like any other drag.
  if (peeking === view) peekPanel(null);
  notifyLive();
}

export function updatePanelDrag(width: number, velocity = 0): void {
  if (!live) return;
  live = { ...live, width: rubberBand(width, PANEL_SPECS[live.view]), velocity };
  notifyLive();
}

/** Lets go: the panel settles at the stop the throw reaches. Returns that stop. */
export function endPanelDrag(velocity: number): PanelSize | null {
  if (!live) return null;
  const { view, width } = live;
  const spec = PANEL_SPECS[view];
  const size = snapPanel(width, velocity, spec);
  live = null;
  if (size === 'hidden') closingContent.set(view, Math.max(width, spec.narrow));
  setPanelSize(view, size);
  notifyLive();
  return size;
}

export function cancelPanelDrag(): void {
  if (!live) return;
  live = null;
  notifyLive();
}

export function livePanelWidth(view: PanelView): number | null {
  return live && live.view === view ? live.width : null;
}

export function useLivePanelWidth(view: PanelView): number | null {
  return useSyncExternalStore(
    subscribeLive,
    () => livePanelWidth(view),
    () => null
  );
}

/** The stop a dragged panel would settle at if let go now, or null when it is not being dragged. */
export function livePanelTarget(view: PanelView): PanelSize | null {
  return live && live.view === view ? snapPanel(live.width, live.velocity, PANEL_SPECS[view]) : null;
}

export function useLivePanelTarget(view: PanelView): PanelSize | null {
  return useSyncExternalStore(
    subscribeLive,
    () => livePanelTarget(view),
    () => null
  );
}

// --- a hidden panel shown for a moment -----------------------------------------

/**
 * The view whose hidden panel shows over the view for now, or null. It goes
 * again at a click outside it (SidePanel.tsx), and it is never stored: a
 * reload, or the panel put at a stop, ends it.
 */
let peeking: PanelView | null = null;
const peekListeners = new Set<() => void>();

export function peekPanel(view: PanelView | null): void {
  if (peeking === view) return;
  peeking = view;
  peekListeners.forEach((listener) => listener());
}

export function peekingPanel(): PanelView | null {
  return peeking;
}

export function subscribePeek(listener: () => void): () => void {
  peekListeners.add(listener);
  return () => {
    peekListeners.delete(listener);
  };
}

export function usePeekingPanel(): PanelView | null {
  return useSyncExternalStore(subscribePeek, peekingPanel, () => null);
}

/** The content width a hidden panel slides shut with, when a drag closed it. */
export function closingContentWidth(view: PanelView): number | undefined {
  return closingContent.get(view);
}

function minWidthQuery(breakpoint: PanelSpec['from']): string {
  return `(min-width: ${BREAKPOINT_PX[breakpoint]}px)`;
}

/** One subscriber per breakpoint, so a re-render does not subscribe again. */
const mediaSubscribers: Record<PanelSpec['from'], (listener: () => void) => () => void> = {
  md: subscribeMedia('md'),
  lg: subscribeMedia('lg'),
};

function subscribeMedia(breakpoint: PanelSpec['from']): (listener: () => void) => () => void {
  return (listener) => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return () => {};
    const media = window.matchMedia(minWidthQuery(breakpoint));
    media.addEventListener('change', listener);
    return () => media.removeEventListener('change', listener);
  };
}

/** Whether the window is wide enough now for a view's panel to be a column. */
export function panelInline(view: PanelView): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia(minWidthQuery(PANEL_SPECS[view].from)).matches;
}

/** Whether the window is at least a breakpoint wide, live. Server and first render: no. */
export function useMinWidth(breakpoint: PanelSpec['from']): boolean {
  return useSyncExternalStore(
    mediaSubscribers[breakpoint],
    () => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(minWidthQuery(breakpoint)).matches,
    () => false
  );
}

/** Whether a view's panel is a column now, live. */
export function usePanelInline(view: PanelView): boolean {
  return useMinWidth(PANEL_SPECS[view].from);
}
