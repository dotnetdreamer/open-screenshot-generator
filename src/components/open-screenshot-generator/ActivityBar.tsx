"use client";

// The strip down the left edge of the window that switches between the app's
// views, the way VS Code's activity bar does, with each view's name under its
// icon so nobody has to guess from the picture: the editor, where the
// screenshots are made, Capture, where they are taken from the app running in
// a simulator or emulator, Remove background, where people and products are
// cut out of photos for them, Growth, where their numbers come back, Store
// compliance, what the stores reject apps for and the checks to make before
// sending one, Website, where the app's own site is made from them, and SEO,
// where that site is checked for Google and AI search.
//
// A new view is one entry in ACTIVITIES, one in PANEL_SPECS and
// DEFAULT_BAR_ORDER (lib/workspaceLayout.ts), and one branch where the layout
// draws the views (OpenScreenshotGeneratorLayout.tsx, `activity`). The editor
// stays mounted under every other view, so its canvas, selection and undo are
// as they were when it comes back.
//
// Below the views go places that open over whatever is on screen (Discover),
// and at the bottom the account and the app's own settings, where VS Code
// keeps Accounts and Manage. Those are `actions`: buttons with no view.
//
// The buttons at the top go in the order the user drags them into (the foot
// stays put), kept with the rest of the layout in workspaceLayout.ts. Six dots
// beside a button's icon say that it moves: on the button under the mouse, and
// all the time on the open view's button, so a touch screen shows them too. A
// mouse drags a button by any part of it, a finger only by the dots of the
// open view's button. Anywhere else a finger scrolls the bar or, held still,
// opens the button's menu, as a right click does, and that menu moves the
// button too (Discover has no view, so a finger moves it only there). The
// keyboard moves the focused button with Alt and the up and down arrows. A
// view's menu also sets the size of its side panel.
//
// While the side panel of the view on screen is hidden, that view's button has
// a round arrow on its edge, all the time, so a touch screen can reach it too.
// A click on it shows the panel over the view for a moment (SidePanel.tsx says
// when it goes again), and a second click hides it. The right arrow key on a
// button does the same for its view.

import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  CameraIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  GlobeIcon,
  PenToolIcon,
  ScissorsIcon,
  SearchCheckIcon,
  ShieldCheckIcon,
  TrendingUpIcon,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  BAR_DIVIDER,
  PANEL_SPECS,
  dragInOrder,
  getBarOrder,
  isDefaultBarOrder,
  isPanelView,
  moveInOrder,
  peekPanel,
  peekingPanel,
  setBarOrder,
  setPanelSize,
  useBarOrder,
  useMinWidth,
  usePanelStates,
  usePeekingPanel,
  type PanelSize,
  type PanelView,
} from '@/lib/workspaceLayout';
import { useHasSidePanel } from './SidePanel';

/** Every view has a side panel, so the two lists are one. */
export type ActivityId = PanelView;

export interface Activity {
  id: ActivityId;
  /** The name under the icon. */
  name: string;
  /** The tooltip and the accessible name, which starts with the name. Tests find the buttons by it. */
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  /** Drawn under the actions (Discover) instead of with the views at the top, until the user moves it. */
  belowActions?: boolean;
}

export const ACTIVITIES: Activity[] = [
  { id: 'editor', name: 'Editor', label: 'Editor', icon: PenToolIcon },
  { id: 'capture', name: 'Capture screenshots', label: 'Capture screenshots of your app', icon: CameraIcon },
  { id: 'cutout', name: 'Remove background', label: 'Remove background: cut people and products out of photos', icon: ScissorsIcon },
  { id: 'growth', name: 'Growth', label: 'Growth: downloads, reviews and your store page', icon: TrendingUpIcon },
  { id: 'compliance', name: 'Store compliance', label: 'Store compliance checks for the App Store and Google Play', icon: ShieldCheckIcon },
  { id: 'website', name: 'Website', label: "Website: your app's home, support and privacy pages", icon: GlobeIcon, belowActions: true },
  { id: 'seo', name: 'SEO', label: "SEO, check how Google and AI tools see your website", icon: SearchCheckIcon, belowActions: true },
];

/**
 * Where the bar ends, for the editor and the views drawn beside it. The bar
 * is 4.5rem wide, and only from md up: phones get no bar.
 */
export const BAR_INSET = { left: 'md:left-[4.5rem]', paddingLeft: 'md:pl-[4.5rem]' } as const;

/** A button on the bar that opens something rather than switching the view. */
export interface ActivityAction {
  id: string;
  /** The accessible name. Tests find the buttons by it. */
  label: string;
  /** The name under the icon, when the accessible name says more (Account adds the person's name). */
  name?: string;
  /** The tooltip, when it says more than the name. */
  title?: string;
  /** An icon, or the account's picture. */
  icon: React.ReactNode;
  onClick: () => void;
  /** Something there waits for the person: a dot on the icon, and this sentence as the tooltip. */
  alert?: string;
}

// 4rem buttons in the 4.5rem bar. A two word name takes two lines. The
// longest word, "screenshots", is 59 pixels wide at 11px in Arial, the app's
// font, and 65 in bold, as the open view's name is drawn. That stays centered,
// within the bar's 4px margin.
export const BAR_BUTTON =
  'group/bar relative flex w-16 shrink-0 flex-col items-center gap-0.5 rounded-md px-0.5 py-1.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring';
// Only with a pointer that can hover. iOS keeps this look where it was last
// tapped, and once that button is dragged away another one stands there.
const IDLE =
  'text-sidebar-foreground/65 [@media(any-hover:hover)]:hover:bg-sidebar-accent [@media(any-hover:hover)]:hover:text-sidebar-foreground';

/** The icon over its name. One slot size for every icon, the account's picture too, so the names line up. */
export function BarFace({ icon, name, selected = false, badge }: { icon: React.ReactNode; name: string; selected?: boolean; badge?: React.ReactNode }) {
  return (
    <>
      <span className="relative flex h-6 w-6 items-center justify-center">
        {icon}
        {badge}
      </span>
      <span className={cn('text-center text-[11px] leading-[13px]', selected && 'font-semibold')}>{name}</span>
    </>
  );
}

/** The keys that move a button, for a screen reader, since the dots say nothing to one. */
const MOVE_KEYS = 'Alt+ArrowUp Alt+ArrowDown';

/**
 * The six dots that say a button can be dragged. They come out on the button
 * under the mouse, and stay out on the open view's button (`selected`), as a
 * touch screen has no pointer to bring them out with. They are drawn larger on
 * one. A finger drags only by the ones that stay out (startPress), so the
 * browser must not scroll the bar from there. Their box ends where the icon
 * and the name begin: there, a finger scrolls the bar or opens the menu. A tap
 * on the dots is a tap on the button.
 *
 * They come out with the button's hover and have no hover or pressed style of
 * their own. Chromium moves a finger's press to the innermost thing near it
 * that has one, so a press on the icon would land here.
 */
function BarGrip({ selected = false, lifted }: { selected?: boolean; lifted: boolean }) {
  return (
    <span
      aria-hidden
      data-bar-grip={selected ? 'always' : 'hover'}
      title="Drag to change the order"
      className={cn(
        'absolute -left-1 top-0 h-8 w-[26px] transition-opacity duration-150 motion-reduce:transition-none',
        selected || lifted ? 'opacity-100' : 'opacity-0 [@media(any-hover:hover)]:group-hover/bar:opacity-100',
        selected && 'touch-none',
        lifted ? 'cursor-grabbing text-primary' : 'cursor-grab'
      )}
    >
      {/* Level with the icon, halfway between it and the edge of the bar. */}
      <svg
        viewBox="0 0 6 10"
        fill="currentColor"
        className="absolute left-[13px] top-[18px] h-3 w-[7.2px] -translate-x-1/2 -translate-y-1/2 [@media(any-pointer:coarse)]:h-[15px] [@media(any-pointer:coarse)]:w-[9px]"
      >
        {[1, 5].map((x) => [1, 5, 9].map((y) => <circle key={`${x} ${y}`} cx={x} cy={y} r={1} />))}
      </svg>
    </span>
  );
}

function ViewButton({
  activity,
  selected,
  count,
  lifted,
  onSelect,
}: {
  activity: Activity;
  selected: boolean;
  count: number;
  /** Being dragged. */
  lifted: boolean;
  onSelect: (id: ActivityId) => void;
}) {
  const Icon = activity.icon;
  return (
    <button
      type="button"
      title={activity.label}
      aria-label={activity.label}
      aria-keyshortcuts={MOVE_KEYS}
      aria-current={selected ? 'page' : undefined}
      onClick={() => onSelect(activity.id)}
      className={cn(BAR_BUTTON, selected ? 'text-sidebar-foreground' : IDLE)}
    >
      {/* The mark beside the view on screen, as VS Code draws it, at the bar's own edge. */}
      {selected && <span aria-hidden className="absolute -left-1 top-2 bottom-2 w-0.5 rounded-full bg-primary" />}
      <BarFace
        icon={<Icon className="h-5 w-5" />}
        name={activity.name}
        selected={selected}
        badge={
          count > 0 && (
            <span
              aria-hidden
              data-testid={`${activity.id}-badge`}
              className="absolute -right-3 -top-1.5 min-w-[1.1rem] rounded-full bg-amber-500 px-1 text-center text-[10px] font-semibold leading-[1.1rem] text-white ring-2 ring-sidebar"
            >
              {count > 9 ? '9+' : count}
            </span>
          )
        }
      />
      <BarGrip selected={selected} lifted={lifted} />
    </button>
  );
}

/** `lifted` is for a button that moves. The ones at the foot stay put, so they go without it and have no dots. */
function ActionButton({ action, lifted }: { action: ActivityAction; lifted?: boolean }) {
  const moves = lifted !== undefined;
  return (
    <button
      type="button"
      title={action.alert ?? action.title ?? action.label}
      aria-label={action.label}
      aria-keyshortcuts={moves ? MOVE_KEYS : undefined}
      onClick={action.onClick}
      className={cn(BAR_BUTTON, IDLE)}
    >
      <BarFace
        icon={action.icon}
        name={action.name ?? action.label}
        badge={
          action.alert && (
            <span
              aria-hidden
              data-testid={`${action.id}-alert`}
              className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full bg-amber-500 ring-2 ring-sidebar"
            />
          )
        }
      />
      {moves && <BarGrip lifted={lifted} />}
    </button>
  );
}

/** The first control in a view's side panel, for the keyboard. */
const FOCUSABLE = 'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** A slot in the bar's top list: a button, or the line between the views and the places under them. */
type Slot = { key: string; kind: 'view'; activity: Activity } | { key: string; kind: 'action'; action: ActivityAction } | { key: string; kind: 'divider' };

/**
 * Nothing in the bar can be selected, or a finger resting on the dots would
 * select a button's name and bring up the iOS Copy bar. Safari and the apps on
 * Apple devices know this property only by the name with the prefix, which
 * `select-none` leaves out. The other browsers take that name too.
 */
const NO_SELECTION = '[-webkit-user-select:none]';

/** How far the pointer moves before a press on a button becomes a drag. */
const DRAG_START_PX = 5;
/** The same for a finger, which slips a little in an ordinary tap. */
const TOUCH_DRAG_START_PX = 8;
/**
 * How long after a finger's drag a click still belongs to it. iOS takes a
 * short drag for a tap as well and sends its click late, up to 120ms after the
 * finger lifted in the Simulator.
 */
const LATE_CLICK_MS = 400;
/** A finger held this long on a button opens its menu. */
const LONG_PRESS_MS = 500;
/** The space between two buttons (gap-0.5). */
const GAP_PX = 2;

interface Reorder {
  key: string;
  /** The button's slot, which has the pointer while it is dragged. */
  target: HTMLElement;
  pointerId: number;
  startY: number;
  active: boolean;
  /** Where each slot rests, in the order drawn when the drag began. */
  slots: Array<{ key: string; top: number; height: number }>;
  index: number;
}

export function ActivityBar({
  active,
  onSelect,
  badges = {},
  actions = [],
  bottomActions = [],
  foot,
  className,
}: {
  active: ActivityId;
  onSelect: (id: ActivityId) => void;
  /** A count to show on a view's button, such as Growth's new insights. */
  badges?: Partial<Record<ActivityId, number>>;
  /** Under the views. */
  actions?: ActivityAction[];
  /** At the foot of the bar. */
  bottomActions?: ActivityAction[];
  /** Above those, anything else that goes at the foot (a waiting update). */
  foot?: React.ReactNode;
  className?: string;
}) {
  const listRef = useRef<HTMLDivElement>(null);
  const navRef = useRef<HTMLElement>(null);
  const order = useBarOrder();
  const panels = usePanelStates();
  const peeking = usePeekingPanel();
  const mdUp = useMinWidth('md');
  const lgUp = useMinWidth('lg');

  // --- the order -------------------------------------------------------------

  const views = new Map(ACTIVITIES.map((activity) => [activity.id as string, activity]));
  const actionsById = new Map(actions.map((action) => [action.id, action]));
  // A view or action the stored order does not name yet (one added since it
  // was saved) still gets drawn: a view above the line, the rest below it.
  const full = [...order];
  for (const activity of ACTIVITIES) {
    if (full.includes(activity.id)) continue;
    const divider = full.indexOf(BAR_DIVIDER);
    if (activity.belowActions || divider === -1) full.push(activity.id);
    else full.splice(divider, 0, activity.id);
  }
  for (const action of actions) if (!full.includes(action.id)) full.push(action.id);

  const slots: Slot[] = [];
  for (const key of full) {
    if (key === BAR_DIVIDER) slots.push({ key, kind: 'divider' });
    else if (views.has(key)) slots.push({ key, kind: 'view', activity: views.get(key)! });
    else if (actionsById.has(key)) slots.push({ key, kind: 'action', action: actionsById.get(key)! });
  }
  // A line with nothing above it, or nothing below it, is left out.
  const dividerAt = slots.findIndex((slot) => slot.kind === 'divider');
  if (dividerAt !== -1 && (dividerAt === 0 || dividerAt === slots.length - 1)) slots.splice(dividerAt, 1);

  /** The full order with `key` moved to `index` among the slots as drawn. */
  const orderWith = (key: string, drawn: string[], index: number): string[] => {
    let result = moveInOrder(drawn, key, index);
    // Names in the stored order this build does not draw keep their place
    // after whatever came before them.
    for (const id of full.filter((entry) => !drawn.includes(entry))) {
      const before = full[full.indexOf(id) - 1];
      const at = before === undefined ? 0 : result.indexOf(before) + 1;
      result = [...result.slice(0, at), id, ...result.slice(at)];
    }
    return result;
  };

  const [announcement, setAnnouncement] = useState('');
  const nameOf = (slot: Slot | undefined) =>
    !slot ? '' : slot.kind === 'view' ? slot.activity.name : slot.kind === 'action' ? slot.action.name ?? slot.action.label : '';

  /** Moves a button, and says where it went for a screen reader. */
  const commitMove = (key: string, drawn: string[], index: number) => {
    flip();
    setBarOrder(orderWith(key, drawn, index));
    const buttons = moveInOrder(drawn, key, index).filter((entry) => entry !== BAR_DIVIDER);
    setAnnouncement(`${nameOf(slots.find((slot) => slot.key === key))} moved to place ${buttons.indexOf(key) + 1} of ${buttons.length}`);
  };

  /** One place up (-1) or down (1), the line counting as a place. */
  const moveBy = (key: string, step: -1 | 1) => {
    const drawn = slots.map((slot) => slot.key);
    const from = drawn.indexOf(key);
    const to = from + step;
    if (from === -1 || to < 0 || to >= drawn.length) return;
    commitMove(key, drawn, to);
  };

  // --- moving buttons with a mouse or a finger --------------------------------

  /** The button being dragged: where it started among the slots, how far it has gone, where it would land, and how far the others step aside. */
  const [reorder, setReorder] = useState<{ key: string; from: number; dy: number; target: number; shift: number } | null>(null);
  const pressRef = useRef<Reorder | null>(null);
  /** Whether a finger is on the dots of the open view's button, or was a moment ago. */
  const fingerOnDots = useRef(false);
  const suppressClick = useRef(false);
  /** The wait until a press is over for good (finish). */
  const clickWait = useRef<number | undefined>(undefined);
  const flipFrom = useRef<Map<string, number> | null>(null);
  const endPress = useRef<(() => void) | null>(null);

  const slotElements = () =>
    Array.from(listRef.current?.querySelectorAll<HTMLElement>(':scope > [data-bar-slot]') ?? []);

  /** Remembers where every slot is drawn, so the next layout can glide from there. */
  const flip = () => {
    flipFrom.current = new Map(slotElements().map((element) => [element.dataset.barSlot ?? '', element.getBoundingClientRect().top]));
  };

  useLayoutEffect(() => {
    const from = flipFrom.current;
    if (!from) return;
    flipFrom.current = null;
    const moved: HTMLElement[] = [];
    for (const element of slotElements()) {
      const before = from.get(element.dataset.barSlot ?? '');
      if (before === undefined) continue;
      const delta = before - element.getBoundingClientRect().top;
      if (Math.abs(delta) < 0.5) continue;
      element.style.transition = 'none';
      element.style.transform = `translateY(${delta}px)`;
      moved.push(element);
    }
    if (!moved.length) return;
    // Read once so the start position takes, then glide home.
    void listRef.current?.offsetHeight;
    for (const element of moved) {
      element.style.transition = 'transform 180ms cubic-bezier(0.2, 0.8, 0.2, 1)';
      element.style.transform = '';
    }
    const done = window.setTimeout(() => moved.forEach((element) => (element.style.transition = '')), 220);
    return () => window.clearTimeout(done);
  }, [order, reorder]);

  const startPress = (event: React.PointerEvent<HTMLDivElement>, key: string) => {
    // A second finger on the bar, such as the thumb that holds an iPad, leaves
    // a drag alone. The same pointer down again means the page never heard the
    // drag end, so that one ends here.
    const dragged = pressRef.current;
    if (dragged?.active && dragged.pointerId !== event.pointerId && dragged.target.hasPointerCapture(dragged.pointerId)) return;
    const touch = event.pointerType === 'touch';
    fingerOnDots.current = touch && event.target instanceof Element && event.target.closest('[data-bar-grip="always"]') !== null;
    if (event.button !== 0) return;
    endPress.current?.();
    window.clearTimeout(clickWait.current);
    suppressClick.current = false;
    const target = event.currentTarget;
    const press: Reorder = { key, target, pointerId: event.pointerId, startY: event.clientY, active: false, slots: [], index: -1 };
    pressRef.current = press;
    const startX = event.clientX;
    let longPress: number | undefined;
    // Off the dots, a finger gets the button's menu instead of a drag: the bar
    // scrolls under it when the window is short.
    const holds = touch && !fingerOnDots.current;
    let menuOpened = false;
    if (holds) {
      longPress = window.setTimeout(() => {
        // The finger is still down. A click that comes as it lifts is not one
        // on the button, so this press goes on until then.
        menuOpened = true;
        suppressClick.current = true;
        openMenu(key, startX, press.startY, true);
      }, LONG_PRESS_MS);
    }

    /** The drag with the pointer at this height, or null while it has not gone far enough to be one. */
    const dragAt = (clientY: number) => {
      const dy = clientY - press.startY;
      if (!press.active) {
        if (Math.abs(dy) < (touch ? TOUCH_DRAG_START_PX : DRAG_START_PX)) return null;
        // Not where they are drawn: one let go a moment ago may still be gliding home.
        press.slots = slotElements().map((element) => ({ key: element.dataset.barSlot ?? '', top: element.offsetTop, height: element.offsetHeight }));
        press.index = press.slots.findIndex((slot) => slot.key === key);
        if (press.index === -1) return null;
        press.active = true;
      }
      return dragInOrder(press.slots, press.index, dy);
    };

    const move = (moveEvent: PointerEvent) => {
      if (moveEvent.pointerId !== press.pointerId) return;
      if (holds) {
        if (!menuOpened && Math.hypot(moveEvent.clientX - startX, moveEvent.clientY - press.startY) > 10) finish();
        return;
      }
      const started = press.active;
      const drag = dragAt(moveEvent.clientY);
      if (!drag) return;
      if (!started) {
        try {
          target.setPointerCapture(press.pointerId);
        } catch {
          // The pointer is already gone; the window listeners still end the drag.
        }
        document.body.style.cursor = 'grabbing';
      }
      setReorder({ key, from: press.index, dy: drag.dy, target: drag.index, shift: press.slots[press.index].height + GAP_PX });
    };

    const up = (upEvent: PointerEvent) => {
      if (upEvent.pointerId !== press.pointerId) return;
      const drawn = press.active;
      // iOS reports no movement at all for a quick flick, only where it ended.
      const drag = upEvent.type === 'pointerup' && !holds ? dragAt(upEvent.clientY) : null;
      if (drag) suppressClick.current = true;
      if (drag && drag.index !== press.index) commitMove(key, press.slots.map((slot) => slot.key), drag.index);
      else if (drawn) flip();
      finish();
    };

    const escape = (keyEvent: KeyboardEvent) => {
      if (keyEvent.key !== 'Escape' || !press.active) return;
      keyEvent.preventDefault();
      keyEvent.stopPropagation();
      suppressClick.current = true;
      flip();
      finish();
    };

    const finish = () => {
      window.clearTimeout(longPress);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      window.removeEventListener('keydown', escape, true);
      if (press.active) {
        document.body.style.cursor = '';
        setReorder(null);
      }
      if (pressRef.current === press) pressRef.current = null;
      endPress.current = null;
      // A click or a right click can still come from this press. The mouse's
      // has fired by the next task.
      clickWait.current = window.setTimeout(() => {
        suppressClick.current = false;
        fingerOnDots.current = false;
      }, touch ? LATE_CLICK_MS : 0);
    };
    endPress.current = finish;
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    window.addEventListener('keydown', escape, true);
  };

  useEffect(() => () => endPress.current?.(), []);

  /** Where each slot is drawn while one is dragged: the dragged one under the pointer, the others out of its way. */
  const offsetOf = (key: string, index: number): number => {
    if (!reorder) return 0;
    if (key === reorder.key) return reorder.dy;
    const { from, target, shift } = reorder;
    if (from < target && index > from && index <= target) return -shift;
    if (from > target && index >= target && index < from) return shift;
    return 0;
  };

  // --- the menu ----------------------------------------------------------------

  /** `held`: opened by a finger held on the button. */
  const [menu, setMenu] = useState<{ key: string; x: number; y: number; held: boolean } | null>(null);
  /** The button the last menu was for, still known while the menu closes. */
  const menuKeyRef = useRef<string | null>(null);
  const openMenu = (key: string, x: number, y: number, held = false) => {
    menuKeyRef.current = key;
    setMenu({ key, x, y, held });
  };
  // An open menu switches off the page under the finger, and iOS's own hold
  // comes a moment later. With no button there any more it would select the
  // nearest text on the page, put the Copy bar over this menu, and ignore
  // taps near that text afterwards.
  const held = !!menu?.held;
  useLayoutEffect(() => {
    if (!held) return;
    document.documentElement.classList.add(NO_SELECTION);
    return () => document.documentElement.classList.remove(NO_SELECTION);
  }, [held]);
  const menuSlot = menu ? slots.find((slot) => slot.key === menu.key) : undefined;
  const menuIndex = menu ? slots.findIndex((slot) => slot.key === menu.key) : -1;
  /** Whether a view's panel is a column beside the bar at this window width, so the menu can size it. */
  const inline = (view: PanelView) => (PANEL_SPECS[view].from === 'lg' ? lgUp : mdUp);
  const menuView = menuSlot?.kind === 'view' && inline(menuSlot.activity.id) ? menuSlot.activity.id : null;

  // --- the arrow that shows a hidden panel for a moment ----------------------------

  const panelHidden = (key: string): key is PanelView => isPanelView(key) && inline(key) && panels[key]?.size === 'hidden';

  // For the view on screen once its panel is drawn (Website has none until there is a site), and
  // not while a button is dragged or its menu is open.
  const activeHasPanel = useHasSidePanel(isPanelView(active) ? active : null);
  const arrowView = panelHidden(active) && activeHasPanel && !reorder && !menu ? active : null;
  const [arrowAt, setArrowAt] = useState<{ top: number; left: number } | null>(null);
  /** Puts the arrow on the bar's edge, level with its button. */
  const placeArrow = () => {
    const rect = arrowView && listRef.current?.querySelector(`[data-bar-slot="${arrowView}"]`)?.getBoundingClientRect();
    const bar = navRef.current?.getBoundingClientRect();
    if (!rect || !bar) {
      setArrowAt(null);
      return;
    }
    // In a short window its button can be scrolled out of the bar.
    const top = rect.top + rect.height / 2;
    setArrowAt(top > bar.top && top < bar.bottom ? { top, left: bar.right } : null);
  };
  useLayoutEffect(() => {
    placeArrow();
    if (!arrowView) return;
    window.addEventListener('resize', placeArrow);
    return () => window.removeEventListener('resize', placeArrow);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [arrowView, order]);
  const arrow = arrowView && arrowAt ? { view: arrowView, ...arrowAt } : null;

  // Another view on screen: the panel shown for a moment goes with its view.
  useEffect(() => {
    const view = peekingPanel();
    if (view && view !== active) peekPanel(null);
  }, [active]);

  /** Shows a view's hidden panel over it for a moment, or hides it again. The keyboard goes into it. */
  const peekAt = (view: PanelView, withKeyboard = false) => {
    if (peekingPanel() === view) {
      peekPanel(null);
      return;
    }
    if (view !== active) onSelect(view);
    peekPanel(view);
    if (!withKeyboard) return;
    // Once the panel is drawn and no longer inert.
    window.requestAnimationFrame(() =>
      window.requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-side-panel="${view}"]`)?.querySelector<HTMLElement>(FOCUSABLE)?.focus())
    );
  };

  // --- drawing -------------------------------------------------------------------

  const renderSlot = (slot: Slot, index: number) => {
    const offset = offsetOf(slot.key, index);
    const lifted = reorder?.key === slot.key;
    const style: React.CSSProperties | undefined = reorder
      ? {
          transform: `translateY(${offset}px)${lifted ? ' scale(1.04)' : ''}`,
          transition: lifted ? 'none' : 'transform 160ms cubic-bezier(0.2, 0.8, 0.2, 1)',
        }
      : undefined;
    if (slot.kind === 'divider') {
      return <span key={slot.key} data-bar-slot={slot.key} aria-hidden className="my-1 h-px w-8 shrink-0 bg-sidebar-border" style={style} />;
    }
    return (
      <div
        key={slot.key}
        data-bar-slot={slot.key}
        data-bar-item={slot.key}
        className={cn('relative shrink-0 rounded-md [-webkit-touch-callout:none]', lifted && 'z-10 cursor-grabbing bg-sidebar shadow-lg ring-1 ring-sidebar-border')}
        style={style}
        onPointerDown={(event) => startPress(event, slot.key)}
        onContextMenu={(event) => {
          event.preventDefault();
          // The menu key and Shift+F10 come with no pointer: the menu opens by the button.
          const rect = event.currentTarget.getBoundingClientRect();
          const keyboard = event.clientX === 0 && event.clientY === 0;
          // Windows and Android send this for a finger held still, and one on the dots is about to drag.
          if (fingerOnDots.current && !keyboard) return;
          openMenu(slot.key, keyboard ? rect.right : event.clientX, keyboard ? rect.top + 8 : event.clientY);
        }}
        onKeyDown={(event) => {
          if (event.altKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
            event.preventDefault();
            moveBy(slot.key, event.key === 'ArrowUp' ? -1 : 1);
          } else if (event.key === 'ArrowRight' && !event.altKey && panelHidden(slot.key)) {
            event.preventDefault();
            peekAt(slot.key, true);
          }
        }}
      >
        {slot.kind === 'view' ? (
          <ViewButton
            activity={slot.activity}
            selected={slot.activity.id === active}
            count={badges[slot.activity.id] ?? 0}
            lifted={lifted}
            onSelect={onSelect}
          />
        ) : (
          <ActionButton action={slot.action} lifted={lifted} />
        )}
      </div>
    );
  };

  return (
    <>
      <nav
        ref={navRef}
        aria-label="Views"
        className={cn(
          // Scrolls rather than cutting off About in a window too short for
          // every button. The scroll bar is hidden, as everywhere in the app.
          'z-20 w-[4.5rem] shrink-0 flex-col items-center gap-0.5 overflow-y-auto border-r bg-sidebar py-2 text-sidebar-foreground [scrollbar-width:none]',
          NO_SELECTION,
          // The dev server draws Next's own badge over the bottom left corner,
          // where About would sit under it. Release builds have no badge.
          process.env.NODE_ENV === 'development' && 'pb-16',
          className
        )}
        data-testid="activity-bar"
        onScroll={placeArrow}
      >
        <div
          ref={listRef}
          className="flex w-full flex-col items-center gap-0.5"
          // A press that became a drag ends without the click it would have
          // been. A click from the keyboard (detail 0) never ends a press.
          onClickCapture={(event) => {
            if (!suppressClick.current || event.detail === 0) return;
            suppressClick.current = false;
            event.preventDefault();
            event.stopPropagation();
          }}
        >
          {slots.map(renderSlot)}
        </div>
        {bottomActions.length > 0 && (
          <div className="mt-auto flex flex-col items-center gap-0.5">
            {foot}
            {bottomActions.map((action) => (
              <ActionButton key={action.id} action={action} />
            ))}
          </div>
        )}
        <span aria-live="polite" className="sr-only">
          {announcement}
        </span>
      </nav>

      {arrow && (
        // Outside the bar, which scrolls and so clips anything past its edge.
        // Half over the bar's border, level with the button it belongs to.
        <button
          type="button"
          tabIndex={-1}
          aria-label={peeking === arrow.view ? 'Hide the side panel' : 'Show the side panel'}
          aria-expanded={peeking === arrow.view}
          title={peeking === arrow.view ? 'Hide the side panel' : 'Show the side panel until you click outside it'}
          data-panel-peek-toggle={arrow.view}
          className={cn(
            'fixed z-[51] hidden h-7 w-7 items-center justify-center rounded-full border shadow-lg md:flex',
            'transition-[top,background-color,color,box-shadow] duration-150 ease-out',
            peeking === arrow.view
              ? 'border-primary bg-primary text-primary-foreground shadow-primary/30'
              : 'border-primary/50 bg-background text-primary hover:bg-primary hover:text-primary-foreground hover:shadow-primary/30',
            'animate-in fade-in-0 zoom-in-50 duration-200 motion-reduce:animate-none'
          )}
          style={{ left: arrow.left - 14, top: arrow.top - 14 }}
          onClick={(event) => peekAt(arrow.view, event.detail === 0)}
        >
          {peeking === arrow.view ? (
            <ChevronLeftIcon className="h-4 w-4" strokeWidth={2.5} />
          ) : (
            <ChevronRightIcon className="h-4 w-4" strokeWidth={2.5} />
          )}
        </button>
      )}

      <DropdownMenu
        open={!!menu}
        onOpenChange={(open) => {
          if (!open) setMenu(null);
        }}
      >
        <DropdownMenuTrigger asChild>
          <span aria-hidden className="pointer-events-none fixed h-0 w-0" style={{ left: menu?.x ?? 0, top: menu?.y ?? 0 }} />
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="start"
          side="right"
          sideOffset={4}
          className="w-56"
          onCloseAutoFocus={(event) => {
            // Back to the button the menu was for, rather than to the page.
            event.preventDefault();
            const key = menuKeyRef.current;
            if (key) listRef.current?.querySelector<HTMLElement>(`[data-bar-slot="${key}"] button`)?.focus({ preventScroll: true });
          }}
        >
          {menuSlot && <DropdownMenuLabel className="text-xs">{nameOf(menuSlot)}</DropdownMenuLabel>}
          {menuView && (
            <>
              <DropdownMenuLabel className="pt-0 text-[11px] font-normal text-muted-foreground">Side panel</DropdownMenuLabel>
              <DropdownMenuRadioGroup
                value={panels[menuView]?.size ?? 'wide'}
                onValueChange={(value) => {
                  const size = value as PanelSize;
                  if (size !== 'hidden' && menuView !== active) onSelect(menuView);
                  setPanelSize(menuView, size);
                }}
              >
                {(['wide', 'narrow', 'hidden'] as PanelSize[]).map((size) => (
                  <DropdownMenuRadioItem key={size} value={size} className="text-xs">
                    {PANEL_SPECS[menuView].names[size]}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
              <DropdownMenuSeparator />
            </>
          )}
          <DropdownMenuItem className="text-xs" disabled={menuIndex <= 0} onSelect={() => menu && moveBy(menu.key, -1)}>
            Move up
          </DropdownMenuItem>
          <DropdownMenuItem className="text-xs" disabled={menuIndex === -1 || menuIndex >= slots.length - 1} onSelect={() => menu && moveBy(menu.key, 1)}>
            Move down
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            className="text-xs"
            disabled={isDefaultBarOrder(getBarOrder())}
            onSelect={() => {
              flip();
              setBarOrder(null);
              setAnnouncement('The buttons are back as they were');
            }}
          >
            Put the buttons back as they were
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}
