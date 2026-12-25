// Lays an artboard out again for another screen shape.
//
// convertArtboardsToFormat scales everything by one factor and centres it, so
// an iPhone design put on an iPad canvas keeps its narrow column with empty
// bands either side. This reads the design instead and rebuilds it:
//
//   backdrop  shapes and pictures that cover the artboard, or are bigger than
//             it (a soft glow), stretched or scaled to cover the new one
//   band      full width strips, stretched sideways and kept on their edge
//   hero      the device mockups and everything that sits on them, moved and
//             sized as one piece, so a badge stays on its phone, and so does
//             a picture grouped with a device (the hand holding it), however
//             far it runs off the artboard. Where the frame becomes another
//             kind of device (a screenshot added for the iPad or the Mac), the
//             hand is left out: it holds a phone, and the photo has that phone
//             in it. A rim drawn round the phone is drawn round the new frame
//             by the swap itself (deviceRegistry.ts), and stays the frame's
//             however wide that makes it. With no device, the main picture
//             (cards with text on them, a photo). A card under every word of
//             the design and the phone (a panel) moves with the devices, then
//             grows to hold the text set again over it (wrapPanels)
//   rows      the text, one row per line of the layout. A text is set again
//             at the new size and width and measured, so it wraps for the new
//             shape; a group of text and shapes (a card, a button), a turned
//             text and a line of pictures (an icon, five stars) keep their
//             shape and are only scaled
//   decor     everything else, kept near the corner or edge it was near
//   crossing  what continues onto the artboard beside this one (spanArtboards
//             and past a side edge), kept on the edge it crosses at the new
//             height, so the two artboards still join where they did; what is
//             grouped with a device that crosses goes with it
//   cords     an open line that runs off a side edge with the design's pictures
//             hung on it (cords.ts). What hangs on it goes with the devices,
//             and the line is drawn again through them and out to the edges
//
// Then one of the layouts places them: `stacked` keeps the design's own order
// top to bottom, `beside` and `beside-flipped` put the text in a column next
// to the devices (for landscape screens), and `scaled` is
// convertArtboardsToFormat's uniform scale, for designs this reading gets
// wrong. A rebuilt layout that cuts text off or runs text into text or into a
// device further than the design did falls back to `scaled` (looksRight).
//
// A layout is worked out once, on the artboard as it is in its main language,
// and comes back as a plan: the new box of every element. Applying the plan
// to the same artboard in another language keeps the layout the same in every
// language and only fits each language's text into its box (`applyPlan`).
//
// Pure apart from the text measure, which the caller passes. Without one (in
// node) text keeps its line breaks and is only scaled, which always fits.

import type {
  ArtboardElement,
  ArtboardState,
  BoardDeviceSet,
  DeviceFrameElementProps,
  DeviceSetLayout,
  DeviceType,
  ShapeElementProps,
  Size,
  TextElementProps,
} from '@/types/artboard';
import { elementVisualBounds, hasCanvasBox, type Bounds } from '@/lib/elementGeometry';
import { bend, cordOf, cornersOf, pathOf, pointsOf, type Anchor, type Cord, type Curve, type Point } from './cords';
import {
  getDeviceDescriptor,
  layersLeftBehind,
  scaleElementsToCanvas,
  swapDeviceInElements,
  withShadowsFitted,
} from '@/lib/deviceRegistry';

export type DeviceLayout = DeviceSetLayout;

/**
 * How tall a text element's box has to be for its content, at the element's
 * own width and size, in element units. 0 when it cannot be measured.
 */
export type TextMeasure = (element: TextElementProps) => number;

/** The new geometry of one element. Anything absent stays as it was. */
export interface ElementPatch {
  position: { x: number; y: number };
  size: { width: number; height: number };
  scale?: number;
  /** Text only: what the font size, tracking and outline are multiplied by. */
  fontScale?: number;
  /** Device only: the frame it shows on this screen. */
  deviceType?: DeviceType;
  /**
   * A picture or shape fitted to a new frame's screen, or a rim drawn round the
   * new frame: its corner there.
   */
  borderRadius?: number;
  /** The same for a shape whose corners are set one by one. */
  corners?: Partial<Record<CornerKey, number>>;
  /** A cord only: its line drawn again for this artboard (placeCords). */
  path?: { customPath: string; viewBox: string };
}

const CORNER_KEYS = ['borderRadiusTopLeft', 'borderRadiusTopRight', 'borderRadiusBottomRight', 'borderRadiusBottomLeft'] as const;
type CornerKey = (typeof CORNER_KEYS)[number];

export interface BoardPlan {
  layout: DeviceLayout;
  /**
   * No rebuilt layout that was tried fits this design, so `layout` is
   * `scaled`: for a layout someone picked, that one; for the automatic one,
   * every rebuilt layout.
   */
  fellBack: boolean;
  size: Size;
  patches: Map<string, ElementPatch>;
  /** Devices whose frame changed, by element id. */
  frames: Map<string, DeviceType>;
  /**
   * Layers this screen does without, by element id: the hand that held a
   * phone, where the frame is now a tablet or a Mac, and a rim drawn round a
   * phone, where it is now a Mac (layersLeftBehind).
   */
  leftOut: Set<string>;
}

// --- reading the design ---------------------------------------------------

interface Item {
  el: ArtboardElement;
  box: Bounds;
}

type RowPlace = 'above' | 'below' | 'left' | 'right';

interface Row {
  /** The text elements in the row, left to right. Empty for a row of pictures. */
  texts: Item[];
  /** Shapes and pictures that move with the row's text, keyed by the text they follow. */
  attached: Map<string, Item[]>;
  /** A row of pictures only: an app icon over a headline, a row of stars. */
  graphics: Item[];
  /** Moved and scaled as one piece, never set again: a card, a button, a group. */
  rigid: boolean;
  box: Bounds;
  place: RowPlace;
}

interface Reading {
  width: number;
  height: number;
  backdrops: Item[];
  bands: Item[];
  hero: Item[];
  heroBox: Bounds | null;
  rows: Row[];
  decor: Item[];
  /** Layers that continue onto the neighbouring artboard, and what rides them. */
  crossing: Item[];
  /** A rider's id to the continuing layer it sits on. It is placed from that layer's edge. */
  riding: Map<string, Item>;
  /** Ids of the headline's words that the design set on pills (headlineWordsOnPills). */
  pillWords: Set<string>;
  /**
   * A ribbon's id to the ids of its words: a band drawn as a turned rectangle
   * with words of its own group on it, set as a row. placeBands lays it
   * behind them.
   */
  ribbons: Map<string, string[]>;
  /** The lines the design's pictures hang on (cords.ts), drawn again by placeCords. */
  cords: Cord[];
}

const area =(b: Bounds) => Math.max(0, b.width) * Math.max(0, b.height);

function intersect(a: Bounds, b: Bounds): Bounds {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const right = Math.min(a.x + a.width, b.x + b.width);
  const bottom = Math.min(a.y + a.height, b.y + b.height);
  return { x, y, width: Math.max(0, right - x), height: Math.max(0, bottom - y) };
}

function union(boxes: Bounds[]): Bounds {
  const left = Math.min(...boxes.map((b) => b.x));
  const top = Math.min(...boxes.map((b) => b.y));
  const right = Math.max(...boxes.map((b) => b.x + b.width));
  const bottom = Math.max(...boxes.map((b) => b.y + b.height));
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/** Share of `a`'s own area that `b` covers. */
const coveredBy = (a: Bounds, b: Bounds) => (area(a) > 0 ? area(intersect(a, b)) / area(a) : 0);

/** How far apart two boxes are, 0 when they touch or overlap. */
function gapBetween(a: Bounds, b: Bounds): number {
  const across = Math.max(0, a.x - (b.x + b.width), b.x - (a.x + a.width));
  const down = Math.max(0, a.y - (b.y + b.height), b.y - (a.y + a.height));
  return Math.max(across, down);
}

/**
 * True when `boxes` make one piece: each within `reach` of another, all of
 * them joined that way. A callout drawn as a note, the burst beside it and the
 * arrow from it to the phone does; clouds one on each side of a phone do not.
 */
function inOnePiece(boxes: Bounds[], reach: number): boolean {
  const joined = new Set<number>([0]);
  const next = [0];
  while (next.length > 0) {
    const from = boxes[next.pop()!];
    boxes.forEach((box, i) => {
      if (joined.has(i) || gapBetween(from, box) > reach) return;
      joined.add(i);
      next.push(i);
    });
  }
  return joined.size >= boxes.length;
}

/** The points of a cord, on the artboard, that a box touches. */
function touches(cord: Cord, box: Bounds, width: number): Point[] {
  const reach = width * 0.008;
  return cord.points.filter(
    (p) =>
      p.x >= 0 && p.x <= width &&
      p.x >= box.x - reach && p.x <= box.x + box.width + reach &&
      p.y >= box.y - reach && p.y <= box.y + box.height + reach
  );
}

/** Whether a box stays inside both side edges, give or take a sliver. */
const insideSides = (box: Bounds, width: number) => box.x >= -width * 0.03 && box.x + box.width <= width * 1.03;

/**
 * The cords of a design, by element id: the lines at least two of its pictures
 * hang on, apart from the devices. A curve drawn over a phone with nothing on
 * it (Verbivy's progress line) belongs to the phone and moves with it. Boxes
 * are read off the design as drawn.
 */
function cordsOf(elements: ArtboardElement[], size: Size, boxOf: (el: ArtboardElement) => Bounds): Map<string, Cord> {
  const found = new Map<string, Cord>();
  const seats = elements.filter((el) => isDevice(el) && !el.hidden).map(boxOf);
  // Without a device there is nothing for a cord to hold.
  if (seats.length === 0) return found;
  const lines = elements.map((el) => cordOf(el, size)).filter((cord): cord is Cord => !!cord);
  if (lines.length === 0) return found;
  const ids = new Set(lines.map((cord) => cord.el.id));
  const pictures = elements
    .filter((el) => !ids.has(el.id) && !isDevice(el) && el.type !== 'text' && !el.hidden && hasCanvasBox(el))
    .map(boxOf)
    .filter((box) => hangs(box, size) && seats.every((seat) => coveredBy(box, seat) < 0.5));
  for (const cord of lines) {
    if (pictures.filter((box) => touches(cord, box, size.width).length > 0).length >= 2) found.set(cord.el.id, cord);
  }
  return found;
}

/**
 * True when a language draws a cord of its own: an Arabic design mirrored left
 * to right, with the pictures on the cord mirrored too. Such a language is laid
 * out from its own artboard, since the design's places are not where its line
 * and its pictures are.
 */
export function drawsOwnCord(design: ArtboardState, shown: ArtboardState): boolean {
  if (design === shown) return false;
  const cords = cordsOf(design.elements, design.size, elementVisualBounds);
  return cords.size > 0 && shown.elements.some((el) => {
    const cord = cords.get(el.id);
    return !!cord && (el as ShapeElementProps).customPath !== cord.el.customPath;
  });
}

/** Small enough to hang on a cord, and inside both side edges. */
const hangs = (box: Bounds, size: Size) => area(box) <= size.width * size.height * 0.3 && insideSides(box, size.width);

/** True when two boxes share at least `share` of the shorter one's height. */
function sameLine(a: Bounds, b: Bounds, share = 0.5): boolean {
  const top = Math.max(a.y, b.y);
  const bottom = Math.min(a.y + a.height, b.y + b.height);
  return bottom - top >= Math.min(a.height, b.height) * share;
}

/**
 * The words in `candidates` that belong to the headline `words` make up: set
 * at its size (within a sixth), and next to one of its words on the same
 * line, or on the line straight above or below one, in its column. Taken from
 * the headline outward, so a pill under a pill counts too ("Make /
 * Professional / CV").
 */
function headlineWordsOnPills(words: Item[], candidates: Item[]): Set<Item> {
  const found = new Set<Item>();
  const headline = [...words];
  const sizeOf = (item: Item) => (item.el as TextElementProps).fontSize;
  let grew = true;
  while (grew) {
    grew = false;
    for (const word of candidates) {
      if (found.has(word)) continue;
      const joins = headline.some((other) => {
        const size = sizeOf(word);
        const otherSize = sizeOf(other);
        if (!(size > 0 && otherSize > 0) || Math.abs(size - otherSize) > otherSize / 6) return false;
        const lineHeight = Math.min(word.box.height, other.box.height);
        if (sameLine(word.box, other.box)) return gapBetween(word.box, other.box) <= lineHeight;
        const across =
          Math.min(word.box.x + word.box.width, other.box.x + other.box.width) - Math.max(word.box.x, other.box.x);
        return across > 0 && gapBetween(word.box, other.box) <= lineHeight * 0.5;
      });
      if (!joins) continue;
      found.add(word);
      headline.push(word);
      grew = true;
    }
  }
  return found;
}

/**
 * The artboard edges a box hangs off, by more than 3% of its own size: a phone
 * cut off at the bottom on purpose, not one that overshoots by a few pixels.
 */
function overhang(box: Bounds, width: number, height: number) {
  const x = Math.max(2, box.width * 0.03);
  const y = Math.max(2, box.height * 0.03);
  return {
    left: box.x < -x,
    right: box.x + box.width > width + x,
    top: box.y < -y,
    bottom: box.y + box.height > height + y,
  };
}

const isDevice = (el: ArtboardElement) => el.type === 'device' || el.type === 'video-device';

/**
 * The area a hero member covers for deciding what sits on it. A turned device
 * covers its own box, not the larger upright box around it, or a headline
 * beside a tilted phone would count as on the phone.
 */
function seatOf(item: Item): Bounds {
  return isDevice(item.el) && item.el.rotation % 360 !== 0 ? layoutBox(item.el) : item.box;
}

/**
 * True when the middle of `box` is on the device itself, its turn taken into
 * account. A turned phone's own box reaches past its outline: Plannio's row
 * of date chips beside its tilted phone fell inside it.
 */
function onDevice(device: Item, box: Bounds): boolean {
  const frame = layoutBox(device.el);
  const turn = ((device.el.rotation % 360) * Math.PI) / 180;
  if (turn === 0) return coveredBy(box, frame) >= 0.5;
  const dx = box.x + box.width / 2 - (frame.x + frame.width / 2);
  const dy = box.y + box.height / 2 - (frame.y + frame.height / 2);
  // Turned back into the device's own frame.
  const across = dx * Math.cos(turn) + dy * Math.sin(turn);
  const down = -dx * Math.sin(turn) + dy * Math.cos(turn);
  return Math.abs(across) <= frame.width / 2 && Math.abs(down) <= frame.height / 2;
}

/**
 * Share of `box` that lies on a turned device: on its own box turned about
 * its middle, which is the outline it is drawn in. Read unturned, that box
 * reaches past the outline at two corners and stops short of it at the
 * other two.
 */
function shareOnTurned(device: Item, box: Bounds): number {
  const frame = layoutBox(device.el);
  const turn = ((device.el.rotation % 360) * Math.PI) / 180;
  if (turn === 0) return coveredBy(box, frame);
  const cx = frame.x + frame.width / 2;
  const cy = frame.y + frame.height / 2;
  const cos = Math.cos(turn);
  const sin = Math.sin(turn);
  let outline = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u, v]) => {
    const x = (u * frame.width) / 2;
    const y = (v * frame.height) / 2;
    return { x: cx + x * cos - y * sin, y: cy + x * sin + y * cos };
  });
  // Cut the outline down to the box, one side of the box at a time.
  const sides: Array<(p: { x: number; y: number }) => number> = [
    (p) => p.x - box.x,
    (p) => box.x + box.width - p.x,
    (p) => p.y - box.y,
    (p) => box.y + box.height - p.y,
  ];
  for (const inside of sides) {
    const kept: typeof outline = [];
    outline.forEach((p, i) => {
      const q = outline[(i + 1) % outline.length];
      const a = inside(p);
      const b = inside(q);
      if (a >= 0) kept.push(p);
      if ((a >= 0) !== (b >= 0)) {
        const t = a / (a - b);
        kept.push({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t });
      }
    });
    outline = kept;
    if (outline.length === 0) return 0;
  }
  let twice = 0;
  outline.forEach((p, i) => {
    const q = outline[(i + 1) % outline.length];
    twice += p.x * q.y - q.x * p.y;
  });
  return area(box) > 0 ? Math.abs(twice) / 2 / area(box) : 0;
}

/** A group of text and shapes, a card or a button, that only ever moves as one piece. */
interface Unit {
  members: Item[];
  box: Bounds;
  texts: Item[];
}

/**
 * With no device on the artboard, the picture the design is about: the
 * largest cluster of touching cards, tiles and pictures that has text on it
 * (an interface drawn in shapes), or a large picture fully on the artboard.
 * Decorations without words, like rings and blobs, are not it.
 */
function mainPicture(pieces: Array<{ items: Item[]; box: Bounds }>, texts: Item[], frame: Bounds): Item[] {
  const boardArea = area(frame);
  // A card or a screen sits on the artboard; a ring or a blob that runs off it is decoration.
  const candidates = pieces.filter(
    (piece) => area(intersect(piece.box, frame)) >= boardArea * 0.015 && coveredBy(piece.box, frame) >= 0.9
  );
  const reach = Math.max(frame.width, frame.height) * 0.025;
  const seen = new Set<number>();
  let best: { members: Item[]; score: number } | null = null;
  candidates.forEach((_, startIndex) => {
    if (seen.has(startIndex)) return;
    const cluster: number[] = [];
    const queue = [startIndex];
    seen.add(startIndex);
    while (queue.length) {
      const index = queue.pop()!;
      cluster.push(index);
      candidates.forEach((other, otherIndex) => {
        if (!seen.has(otherIndex) && gapBetween(candidates[index].box, other.box) <= reach) {
          seen.add(otherIndex);
          queue.push(otherIndex);
        }
      });
    }
    const members = cluster.flatMap((index) => candidates[index].items);
    const box = union(cluster.map((index) => candidates[index].box));
    const score = area(intersect(box, frame));
    if (score < boardArea * 0.12) return;
    const words = texts.filter(
      (text) => members.includes(text) || members.some((member) => member.el.type !== 'text' && coveredBy(text.box, member.box) >= 0.5)
    ).length;
    const photo = members.some(
      (member) =>
        (member.el.type === 'image' || member.el.type === 'video') &&
        area(intersect(member.box, frame)) >= boardArea * 0.2 &&
        coveredBy(member.box, frame) >= 0.9
    );
    if (words < 2 && !photo) return;
    if (!best || score > best.score) best = { members, score };
  });
  return best ? (best as { members: Item[] }).members : [];
}

/**
 * Sorts an artboard's elements into the parts the layouts move. Elements in
 * one group land in the same part: a group with a device is the hero, a group
 * of text and shapes is one piece wherever it goes, and a group of text only
 * is set again line by line like any text.
 *
 * `fittedToFrame` names the layers a frame swap fitted to its new frame (a
 * rim drawn round it, a picture on its screen). They are that device's, however
 * wide the swap made them: a rim round an iPad on a phone's artboard is nearly
 * as wide as the artboard, which is how a band looks.
 *
 * `swap` is what a frame swap tells the reading (SwapNotes): what it carried
 * off the artboard, and what the design read as text rows.
 */
export function readBoard(board: ArtboardState, fittedToFrame?: ReadonlySet<string>, swap?: SwapNotes): Reading {
  const keptRow = (item: Item) => !!swap?.rows.has(item.el.id);
  const width = board.size.width;
  const height = board.size.height;
  const frame: Bounds = { x: 0, y: 0, width, height };
  const boardArea = width * height;
  const items: Item[] = board.elements
    .filter(hasCanvasBox)
    .map((el) => ({ el, box: elementVisualBounds(el) }));

  const backdrops: Item[] = [];
  let bands: Item[] = [];
  const devices: Item[] = [];
  const texts: Item[] = [];
  const loose: Item[] = [];
  const crossing: Item[] = [];
  const offstage: Item[] = [];
  const rest: Item[] = [];
  for (const item of items) {
    const { el, box } = item;
    const crossesSide = box.x < -1 || box.x + box.width > width + 1;
    if (el.hidden) {
      // Hidden in the Layers panel. It shows nothing, so it is no hero, no
      // row and no background: it goes with what is parked off the artboard,
      // and is set down near where it was for the day it is shown again.
      offstage.push(item);
    } else if (el.spanArtboards && crossesSide) {
      crossing.push(item);
    } else if (area(box) > 0 && coveredBy(box, frame) < 0.05 && !swap?.carriedOff.has(el.id)) {
      // Parked off the artboard, where it shows nothing: kept off it.
      offstage.push(item);
    } else if (isDevice(el)) {
      devices.push(item);
    } else if (el.type === 'text') {
      texts.push(item);
    } else {
      rest.push(item);
    }
  }
  // What is grouped with a device that continues onto the neighbouring
  // artboard continues with it, placed from the same edge: a recorder pill
  // drawn over a phone that runs across two screenshots. Read with the
  // artboard's own rows instead, it is set again by other rules, slides off the
  // phone, and as one more tall row it can leave the text no room at all. Only
  // the group says so: a card that merely overlaps such a phone has a group of
  // its own and keeps moving as that.
  const riding = new Map<string, Item>();
  const carriers = crossing.filter((item) => isDevice(item.el) && !!item.el.groupId);
  if (carriers.length > 0) {
    for (const list of [texts, rest]) {
      for (let i = list.length - 1; i >= 0; i -= 1) {
        const item = list[i];
        const carrier = item.el.groupId ? carriers.find((other) => other.el.groupId === item.el.groupId) : undefined;
        if (!carrier) continue;
        riding.set(item.el.id, carrier);
        list.splice(i, 1);
        crossing.push(item);
      }
    }
  }
  // A picture grouped with a device is part of that device's picture: a
  // photographed hand holding the phone. It runs off the artboard and its box
  // is larger than the artboard, which is also how a background glow looks, so
  // the group is what tells them apart. Read as background it would be scaled
  // to cover the new artboard while the phone is fitted to it, and the phone
  // would slide off the hand.
  const deviceGroups = new Set(devices.map((item) => item.el.groupId).filter((id): id is string => !!id));
  const heldWithDevice = (el: ArtboardElement) =>
    (el.type === 'image' || el.type === 'video') && !!el.groupId && deviceGroups.has(el.groupId);
  const cordById =
    devices.length > 0
      ? cordsOf(board.elements, board.size, (el) => swap?.drawn.get(el.id) ?? elementVisualBounds(el))
      : new Map<string, Cord>();
  const cords = [...cordById.values()];
  const cordItems = new Set(rest.filter((item) => cordById.has(item.el.id)));
  for (const item of rest) {
    if (cordItems.has(item)) continue;
    const { el, box } = item;
    if (heldWithDevice(el) || fittedToFrame?.has(el.id)) {
      loose.push(item);
      continue;
    }
    const inside = intersect(box, frame);
    // A picture bigger than the artboard itself, like a soft glow, is part
    // of the background. A shape that size (a swoosh) is not: it goes with
    // what it sits behind.
    const atmosphere = el.type === 'image' && (box.width >= width * 1.25 || box.height >= height * 1.25);
    if (area(inside) / boardArea >= 0.8 || atmosphere) backdrops.push(item);
    else if (inside.width >= width * 0.92 && inside.height < height * 0.8) bands.push(item);
    else loose.push(item);
  }
  const placedElsewhere = (item: Item) =>
    backdrops.includes(item) || bands.includes(item) || crossing.includes(item) || offstage.includes(item) || cordItems.has(item);

  // Groups.
  const byGroup = new Map<string, Item[]>();
  for (const item of items) {
    if (!item.el.groupId || placedElsewhere(item)) continue;
    const list = byGroup.get(item.el.groupId) ?? [];
    list.push(item);
    byGroup.set(item.el.groupId, list);
  }
  const units: Unit[] = [];
  const unitOf = new Map<Item, Unit>();
  for (const members of byGroup.values()) {
    if (members.some((member) => isDevice(member.el))) continue;
    const unitTexts = members.filter((member) => member.el.type === 'text');
    const others = members.filter((member) => member.el.type !== 'text');
    if (unitTexts.length === 0 || others.length === 0) continue;
    const unit: Unit = { members, box: union(members.map((member) => member.box)), texts: unitTexts };
    units.push(unit);
    for (const member of members) unitOf.set(member, unit);
  }

  // The hero: devices and whatever sits on them, or with no device the main picture.
  const pieces = [
    ...loose.filter((item) => !unitOf.has(item)).map((item) => ({ items: [item], box: item.box })),
    ...units.map((unit) => ({ items: unit.members, box: unit.box })),
  ];
  const seeds = devices.length > 0 ? devices : mainPicture(pieces, texts, frame);
  const hero = new Set<Item>(seeds);
  if (seeds.length > 0) {
    const seats = seeds.map(seatOf);
    for (const item of loose) {
      if (seats.some((seat) => coveredBy(item.box, seat) >= 0.25)) hero.add(item);
    }
    // A text row of the design stays a row when the frame it sat beside grew
    // over it: Breathora's press logos under an iPad.
    // The words on a strip of their own group drawn over the devices go with
    // them too, like a label on them: Tanzy's label and title on the cream
    // panel that hides the phone's foot. The frame does not carry them
    // (ridersOf), so they keep their place on the strip, and the strip follows
    // the devices (placeBands). Read as rows, on a Mac they went to the text
    // column, off the panel.
    const drawnAt = (item: Item) => board.elements.indexOf(item.el);
    const asDrawn = (item: Item) => swap?.drawn.get(item.el.id) ?? item.box;
    const stripsOver = bands.filter(
      (band) =>
        !!band.el.groupId &&
        devices.some((device) => drawnAt(band) > drawnAt(device) && area(intersect(asDrawn(band), asDrawn(device))) > 0)
    );
    const onStripOver = (text: Item) =>
      stripsOver.some((band) => band.el.groupId === text.el.groupId && coveredBy(text.box, band.box) >= 0.5);
    for (const item of texts) {
      if (!keptRow(item) && (seats.some((seat) => coveredBy(item.box, seat) >= 0.5) || onStripOver(item))) hero.add(item);
    }
    // A strip that cannot stretch (a wave, a row of bars) behind the devices goes with them.
    const seatBox = union(seats);
    bands = bands.filter((item) => {
      if (stretchesCleanly(item.el)) return true;
      const behind = seats.some((seat) => coveredBy(item.box, seat) >= 0.25) || coveredBy(item.box, seatBox) >= 0.1;
      if (!behind) return true;
      hero.add(item);
      // With the words of its own group that sit on it, unless the design
      // reads them as a row. Left in the text, Snugmallow's caption on the
      // mascot peeking up behind the phone was set as a row under the MacBook
      // and lifted the mascot off the bottom edge, where its flat foot showed.
      for (const text of texts) {
        const own = !!item.el.groupId && text.el.groupId === item.el.groupId;
        if (own && !keptRow(text) && coveredBy(text.box, item.box) >= 0.5) hero.add(text);
      }
      return false;
    });
    // A shadow under a card on the phone: covered by something already in.
    for (const item of loose) {
      if (hero.has(item)) continue;
      if ([...hero].some((member) => coveredBy(item.box, seatOf(member)) >= 0.5)) hero.add(item);
    }
    for (const item of items) {
      if (item.el.type === 'gesture') hero.add(item);
    }
    // What hangs on a cord goes with the devices on it, and so does a caption
    // right under it: Longcord's main phone, at the cord's far end, and its
    // name. Read off the design as drawn, before a swap moved anything.
    if (cords.length > 0) {
      const wasAt = (item: Item) => swap?.drawn.get(item.el.id) ?? item.box;
      const hung = loose.filter((item) => {
        const box = wasAt(item);
        return hangs(box, board.size) && cords.some((cord) => touches(cord, box, width).length > 0);
      });
      for (const item of hung) hero.add(item);
      for (const text of texts) {
        const box = wasAt(text);
        const caption = hung.some((item) => {
          const over = wasAt(item);
          const gap = box.y - (over.y + over.height);
          const aside = Math.abs(box.x + box.width / 2 - (over.x + over.width / 2));
          return Math.abs(gap) <= height * 0.01 && box.width <= over.width * 1.5 && aside <= over.width * 0.25;
        });
        if (caption) hero.add(text);
      }
    }
    // What the swap carried off the artboard rode on the frame in the design
    // and goes where the frame goes.
    for (const item of [...loose, ...texts]) {
      if (swap?.carriedOff.has(item.el.id)) hero.add(item);
    }
  }
  // Groups stay together: a group with a hero member joins the hero whole.
  // Not a group of things scattered round the frame, with no card under them
  // (cardBase), when all it has in the hero is what the swap carried off and
  // the rest lies past the hero's box: that joined for riding the frame, not
  // for its group. Strutly's clouds, one on each side of the phone, made the
  // hero as tall as the sky and the MacBook half its size. Inside the box the
  // rest costs nothing and stays with its group (Tanzy's sparkle by the
  // mascot, left out, floated off alone). A group drawn as one piece joins
  // all the same: Pollnest's note, with the burst beside it and the arrow
  // from it into the phone. Left out, the note went beside the headline, the
  // arrow stayed on the MacBook and the burst landed in the headline.
  for (const members of byGroup.values()) {
    const inHero = members.filter((member) => hero.has(member));
    if (inHero.length === 0) continue;
    const carriedOnly = inHero.every((member) => !!swap?.carriedOff.has(member.el.id));
    if (carriedOnly && !cardBase(members.map((member) => member.el), members.map((member) => member.box))) {
      const around = union([...hero].map((item) => item.box));
      const asDrawn = members.map((member) => swap?.drawn.get(member.el.id) ?? member.box);
      if (
        members.some((member) => !hero.has(member) && coveredBy(member.box, around) < 0.99) &&
        !inOnePiece(asDrawn, width * 0.03)
      ) {
        continue;
      }
    }
    for (const member of members) hero.add(member);
  }

  // A large shape mostly behind the devices (a swoosh, a blob) is part of their picture.
  const heroSoFar = [...hero];
  if (heroSoFar.length > 0) {
    const around = union(heroSoFar.map(seatOf));
    for (const item of loose) {
      if (hero.has(item) || unitOf.has(item)) continue;
      if (area(item.box) >= boardArea * 0.05 && coveredBy(item.box, around) >= 0.3) hero.add(item);
    }
  }

  // A label on something small that rides with the devices (a badge) rides too.
  const riders = [...hero].filter(
    (member) => !isDevice(member.el) && member.el.type !== 'text' && area(member.box) <= boardArea * 0.15
  );
  for (const text of texts) {
    if (hero.has(text) || unitOf.has(text)) continue;
    if (riders.some((rider) => coveredBy(text.box, rider.box) >= 0.5)) hero.add(text);
  }
  // Unless the label is a word of the headline, highlighted on a pill:
  // CVCraft's "Create Cover Letters with Ease", with Cover and Letters on
  // pills on the white card the phone sits on. Taken for badges, they stayed
  // with the phone while the rest of the headline went to the text column. A
  // word on the phone itself is the phone's.
  const pillWords = texts.filter(
    (text) =>
      hero.has(text) &&
      !unitOf.has(text) &&
      devices.every((device) => !onDevice(device, text.box)) &&
      riders.some((rider) => coveredBy(text.box, rider.box) >= 0.5)
  );
  const headline = texts.filter((text) => !hero.has(text) && !unitOf.has(text));
  const wordsOnPills = headlineWordsOnPills(headline, pillWords);
  for (const word of wordsOnPills) {
    hero.delete(word);
    for (const rider of riders) if (coveredBy(word.box, rider.box) >= 0.5) hero.delete(rider);
  }

  const heroItems = items.filter((item) => hero.has(item));
  const heroBox = heroItems.length > 0 ? union(heroItems.map((item) => item.box)) : null;
  // Whether a text is on the devices is asked of the devices (or the main
  // picture's cards) themselves, never of a swoosh or a glow riding with them.
  const heroSeats = seeds.map(seatOf);
  // `keep` asks for a row the design read as one (SwapNotes): it is never
  // taken for a label over the devices.
  const placeOf = (box: Bounds, keep = false): RowPlace | 'over' => {
    if (!heroBox) return 'above';
    const slackY = box.height * 0.25;
    const slackX = box.width * 0.25;
    if (box.y + box.height <= heroBox.y + slackY) return 'above';
    if (box.y >= heroBox.y + heroBox.height - slackY) return 'below';
    if (box.x + box.width <= heroBox.x + slackX) return 'left';
    if (box.x >= heroBox.x + heroBox.width - slackX) return 'right';
    // Inside the box around the devices but on none of them (beside a
    // tilted phone): its middle says which side it is on. A turned device has
    // to cover as much of it as turned, too: Breathora's "healthbeat", last of
    // the press names in a column beside its tilted phone, lay a third inside
    // the phone's own box read unturned, under a third on the phone itself,
    // was taken for a label on the phone and left the column. Only ever to
    // take a row off a device: read after the swap, a MacBook turned like the
    // phone it replaced lies across the text beside it, and Streamio's "Your
    // personal movie library" went onto the MacBook.
    const onNone = seeds.every(
      (seed, i) =>
        coveredBy(box, heroSeats[i]) < 0.3 ||
        (isDevice(seed.el) && (seed.el.rotation || 0) % 360 !== 0 && shareOnTurned(seed, box) < 0.3)
    );
    if (keep || onNone) {
      const middle = box.y + box.height / 2;
      return middle < heroBox.y + heroBox.height / 2 ? 'above' : 'below';
    }
    return 'over';
  };

  // Text rows, and what moves with each text.
  const freeTexts = texts.filter((item) => !hero.has(item) && !unitOf.has(item));
  const freeLoose = loose.filter((item) => !hero.has(item) && !unitOf.has(item));
  const attachedTo = new Map<string, Item[]>();
  const taken = new Set<Item>();
  const attach = (text: Item, item: Item) => {
    const list = attachedTo.get(text.el.id) ?? [];
    list.push(item);
    attachedTo.set(text.el.id, list);
    taken.add(item);
  };
  // Small pictures side by side on one line (five stars, a row of badges)
  // go wherever the first of them goes.
  const lineOf = new Map<Item, Item[]>();
  const small = freeLoose.filter((item) => area(item.box) <= boardArea * 0.02);
  for (const item of small) {
    if (lineOf.has(item)) continue;
    const line = [item];
    lineOf.set(item, line);
    for (let i = 0; i < line.length; i += 1) {
      for (const other of small) {
        if (lineOf.has(other)) continue;
        if (sameLine(line[i].box, other.box, 0.5) && gapBetween(line[i].box, other.box) <= width * 0.06) {
          line.push(other);
          lineOf.set(other, line);
        }
      }
    }
  }
  const lineMates = (item: Item) => (lineOf.get(item)?.length ?? 0) > 1 ? lineOf.get(item)! : [item];

  for (const item of freeLoose) {
    if (taken.has(item)) continue;
    // Behind or on a text, and about its size: a pill, a highlight.
    const under = freeTexts.find(
      (text) =>
        coveredBy(item.box, text.box) >= 0.5 ||
        (coveredBy(text.box, item.box) >= 0.9 && area(item.box) <= area(text.box) * 4)
    );
    if (under) {
      attach(under, item);
      continue;
    }
    // Right above or below a text: stars under a quote.
    if (area(item.box) > boardArea * 0.15) continue;
    const gap = height * 0.025;
    const near = freeTexts.find((text) => {
      const sideways = item.box.x < text.box.x + text.box.width && item.box.x + item.box.width > text.box.x;
      const above = text.box.y - (item.box.y + item.box.height);
      const below = item.box.y - (text.box.y + text.box.height);
      return sideways && ((above >= -gap && above <= gap) || (below >= -gap && below <= gap));
    });
    if (near) {
      for (const mate of lineMates(item)) if (!taken.has(mate)) attach(near, mate);
    }
  }

  // Texts that share their height sit in one row.
  const sorted = [...freeTexts].sort((a, b) => a.box.y - b.box.y);
  const rowsTexts: Item[][] = [];
  for (const text of sorted) {
    const row = rowsTexts.find((candidate) => candidate.some((other) => sameLine(other.box, text.box)));
    if (row) row.push(text);
    else rowsTexts.push([text]);
  }
  const rows: Row[] = [];
  const overHero = (members: Item[]) => {
    for (const member of members) hero.add(member);
  };
  for (const rowTexts of rowsTexts) {
    rowTexts.sort((a, b) => a.box.x - b.box.x);
    const attached = new Map<string, Item[]>();
    for (const text of rowTexts) attached.set(text.el.id, attachedTo.get(text.el.id) ?? []);
    const box = union([...rowTexts, ...[...attached.values()].flat()].map((item) => item.box));
    const place = placeOf(box, rowTexts.every(keptRow));
    if (place === 'over') {
      // Text over the devices belongs to them: a label across a phone.
      overHero([...rowTexts, ...[...attached.values()].flat()]);
      continue;
    }
    rows.push({ texts: rowTexts, attached, graphics: [], rigid: false, box, place });
  }
  // Cards and buttons outside the hero are rows of their own, moved whole.
  for (const unit of units) {
    if (unit.members.some((member) => hero.has(member))) continue;
    const place = placeOf(unit.box);
    if (place === 'over') {
      overHero(unit.members);
      continue;
    }
    rows.push({
      texts: [...unit.texts].sort((a, b) => a.box.x - b.box.x),
      attached: new Map(),
      graphics: unit.members.filter((member) => member.el.type !== 'text'),
      rigid: true,
      box: unit.box,
      place,
    });
  }

  // A picture in the text column, on a line of its own above or between the
  // rows (an app icon over a headline), is a row of its own, so it keeps its
  // place in the stack instead of being run into by text that grew.
  const inRow = new Set(rows.flatMap((row) => [...row.texts, ...row.graphics, ...[...row.attached.values()].flat()]));
  for (const first of freeLoose) {
    if (hero.has(first) || inRow.has(first) || taken.has(first)) continue;
    const mates = lineMates(first).filter((item) => !hero.has(item) && !inRow.has(item) && !taken.has(item));
    const box = union(mates.map((item) => item.box));
    if (area(box) > boardArea * 0.15 || coveredBy(box, frame) < 0.9) continue;
    const place = placeOf(box);
    if (place !== 'above' && place !== 'below') continue;
    const textRows = rows.filter((row) => row.texts.length > 0 && row.place === place);
    if (textRows.some((row) => sameLine(row.box, box, 0.1))) continue;
    const column = textRows.some(
      (row) => Math.min(row.box.x + row.box.width, box.x + box.width) - Math.max(row.box.x, box.x) >= box.width * 0.3
    );
    if (!column) continue;
    rows.push({ texts: [], attached: new Map(), graphics: mates, rigid: true, box, place });
    for (const item of mates) inRow.add(item);
  }

  const finalHero = items.filter((item) => hero.has(item));
  const finalHeroBox = finalHero.length > 0 ? union(finalHero.map((item) => item.box)) : null;
  const keptRows = rows.filter((row) => ![...row.texts, ...row.graphics].some((item) => hero.has(item)));
  if (!finalHeroBox) {
    // Nothing to stack around: the rows split into blocks where a wide gap
    // parts them, and a block in the lower part keeps to the bottom edge.
    keptRows.sort((a, b) => a.box.y - b.box.y);
    let block: Row[] = [];
    const settle = () => {
      if (block.length === 0) return;
      const top = block[0].box.y;
      const bottom = Math.max(...block.map((row) => row.box.y + row.box.height));
      const place: RowPlace = (top + bottom) / 2 > height * 0.6 ? 'below' : 'above';
      for (const row of block) row.place = place;
      block = [];
    };
    keptRows.forEach((row, i) => {
      const previous = keptRows[i - 1];
      if (previous && row.box.y - (previous.box.y + previous.box.height) > height * 0.1) settle();
      block.push(row);
    });
    settle();
  }
  const inKeptRow = new Set(keptRows.flatMap((row) => [...row.texts, ...row.graphics, ...[...row.attached.values()].flat()]));
  // A ribbon: a band drawn as a turned rectangle, with words of its own group
  // on it that are set as a row. Left at its own height down the artboard, it
  // lost them: Kelpwell's turned band stayed under the headline on an iPad and
  // hid its last line while its words moved down, and on a Mac its words went
  // to the text column without it. Only a rectangle: made longer, a burst or a
  // picture would be pulled out of shape.
  const ribbons = new Map<string, string[]>();
  for (const band of bands) {
    const turnedRectangle =
      band.el.type === 'shape' && (band.el as ShapeElementProps).shapeType === 'rectangle' && band.el.rotation % 360 !== 0;
    if (!turnedRectangle || !band.el.groupId) continue;
    const words = keptRows
      .flatMap((row) => row.texts)
      .filter((text) => text.el.groupId === band.el.groupId && coveredBy(text.box, band.box) >= 0.5);
    if (words.length > 0) ribbons.set(band.el.id, words.map((word) => word.el.id));
  }
  // Everything else, and whatever sits off the artboard, keeps near the edge
  // or corner it was near. Nothing is lost.
  const decor = items.filter(
    (item) =>
      !hero.has(item) &&
      !inKeptRow.has(item) &&
      !backdrops.includes(item) &&
      !bands.includes(item) &&
      !crossing.includes(item) &&
      !cordItems.has(item)
  );

  return {
    width,
    height,
    backdrops,
    bands,
    hero: finalHero,
    heroBox: finalHeroBox,
    rows: keptRows.sort((a, b) => a.box.y - b.box.y),
    decor,
    crossing,
    riding,
    pillWords: new Set([...wordsOnPills].map((word) => word.el.id)),
    ribbons,
    cords,
  };
}

// --- placing it again ------------------------------------------------------

/** How far a text box may widen beyond its scaled width, so lines stay a readable length. */
const MAX_WIDEN = 1.6;

interface Ctx {
  r: Reading;
  /** The hero's box in the design, before any of its frames changed shape. */
  heroBefore: Bounds | null;
  /** The hero's box as read, with its frames swapped, before a computer was made smaller. */
  heroRead: Bounds | null;
  /**
   * The devices' own box in the design, where one of them has become another
   * kind of device and so another shape. Null when every frame keeps its box.
   */
  framesBefore: Bounds | null;
  W2: number;
  H2: number;
  sx: number;
  sy: number;
  measure: TextMeasure | null;
  patches: Map<string, ElementPatch>;
  /**
   * Each layer's box in the design as drawn, before any frame was swapped: a
   * swap carries what overlapped the phone along with the new frame.
   */
  drawn: Map<string, Bounds>;
  /** The hero's cards that every word of the design sat on (panelsOf). */
  panels: Item[];
  /** What a frame swap fitted to its new frame: a picture on its screen, a rim round it. */
  fitted: ReadonlySet<string>;
}

/** The box of an element as written: position and size times scale, no rotation. */
function layoutBox(el: ArtboardElement): Bounds {
  const scale = el.scale || 1;
  return { x: el.position.x, y: el.position.y, width: el.size.width * scale, height: el.size.height * scale };
}

/** Moves and scales an element uniformly: its box maps by `x' = ox + (x - ix) * k`. */
function uniformPatch(el: ArtboardElement, k: number, from: { x: number; y: number }, to: { x: number; y: number }): ElementPatch {
  const box = layoutBox(el);
  const position = { x: to.x + (box.x - from.x) * k, y: to.y + (box.y - from.y) * k };
  if (el.type === 'text') {
    return { position, size: { width: box.width * k, height: box.height * k }, scale: 1, fontScale: k };
  }
  return { position, size: { ...el.size }, scale: (el.scale || 1) * k };
}

/** Stretches an element's box on each axis. For shapes and covering pictures only. */
function stretchPatch(el: ArtboardElement, box: Bounds): ElementPatch {
  const scale = el.scale || 1;
  return {
    position: { x: box.x, y: box.y },
    size: { width: box.width / scale, height: box.height / scale },
    scale,
  };
}

/** True when stretching the element on one axis does not distort what it draws. */
function stretchesCleanly(el: ArtboardElement): boolean {
  if (el.rotation % 360 !== 0) return false;
  if (el.type === 'shape') return (el as ShapeElementProps).shapeType === 'rectangle';
  if (el.type === 'image' || el.type === 'video') {
    const fit = (el as { objectFit?: string }).objectFit;
    return fit === undefined || fit === 'cover';
  }
  return false;
}

function placeBackdrops(ctx: Ctx) {
  const { r, W2, H2, sx, sy } = ctx;
  for (const { el } of r.backdrops) {
    const box = layoutBox(el);
    if (stretchesCleanly(el)) {
      ctx.patches.set(el.id, stretchPatch(el, { x: box.x * sx, y: box.y * sy, width: box.width * sx, height: box.height * sy }));
    } else {
      // Scaled to cover, about the middle.
      const k = Math.max(sx, sy);
      const cx = W2 / 2 + (box.x + box.width / 2 - r.width / 2) * k;
      const cy = H2 / 2 + (box.y + box.height / 2 - r.height / 2) * k;
      ctx.patches.set(el.id, uniformPatch(el, k, { x: box.x + box.width / 2, y: box.y + box.height / 2 }, { x: cx, y: cy }));
    }
  }
}

interface HeroMap {
  k: number;
  from: { x: number; y: number };
  to: { x: number; y: number };
}

const mapY = (hero: HeroMap, y: number) => hero.to.y + (y - hero.from.y) * hero.k;

/**
 * A ribbon (readBoard) goes behind its words where the layout set them: as
 * much thicker as their type grew, across the whole new artboard at its own
 * turn, its middle line as far from theirs as in the design. False when its
 * words were not set, or it is turned too far to cross the artboard, so it is
 * placed as any band.
 */
function placeRibbon(ctx: Ctx, el: ArtboardElement): boolean {
  const ids = ctx.r.ribbons.get(el.id);
  if (!ids) return false;
  const words = ctx.r.rows.flatMap((row) => row.texts).filter((item) => ids.includes(item.el.id));
  const patches = words.map((item) => ctx.patches.get(item.el.id));
  if (words.length === 0 || patches.some((patch) => !patch)) return false;
  const turn = ((el.rotation || 0) * Math.PI) / 180;
  const cos = Math.cos(turn);
  const sin = Math.sin(turn);
  if (cos < 0.7) return false;
  const before = union(words.map((item) => item.box));
  const after = union(words.map((item, i) => boxAfter(item.el, patches[i]!)));
  const k = patches[0]!.fontScale ?? after.height / Math.max(1, before.height);
  const box = layoutBox(el);
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  // How far the words' middle sat from the ribbon's middle line, across it.
  const across = -(before.x + before.width / 2 - cx) * sin + (before.y + before.height / 2 - cy) * cos;
  // Across the new artboard, with the design's overhang past its ends.
  const overhang = Math.max(0, -box.x) + Math.max(0, box.x + box.width - ctx.r.width);
  const length = (ctx.W2 + overhang * ctx.sx) / cos;
  const thickness = box.height * k;
  const cx2 = ctx.W2 / 2 + (cx - ctx.r.width / 2) * ctx.sx;
  const wx2 = after.x + after.width / 2;
  const wy2 = after.y + after.height / 2;
  const cy2 = wy2 - (across * k + (wx2 - cx2) * sin) / cos;
  const scale = el.scale || 1;
  ctx.patches.set(el.id, {
    position: { x: cx2 - length / 2, y: cy2 - thickness / 2 },
    size: { width: length / scale, height: thickness / scale },
    scale,
  });
  return true;
}

function placeBands(ctx: Ctx, hero: HeroMap | null) {
  const { r, H2, sx, sy } = ctx;
  for (const { el } of r.bands) {
    if (placeRibbon(ctx, el)) continue;
    const box = layoutBox(el);
    const top = box.y;
    const bottom = box.y + box.height;
    const middle = (top + bottom) / 2;
    const followsHero =
      hero && r.heroBox && middle >= r.heroBox.y && middle <= r.heroBox.y + r.heroBox.height;
    const edgeY = (y: number, fallback: number) => {
      if (y >= r.height - 2) return H2 + (y - r.height) * sy;
      if (y <= 2) return y * sy;
      return fallback;
    };
    const top2 = edgeY(top, followsHero ? mapY(hero!, top) : top * sy);
    const bottom2 = edgeY(bottom, followsHero ? mapY(hero!, bottom) : bottom * sy);
    const x2 = box.x * sx;
    const w2 = box.width * sx;
    if (stretchesCleanly(el)) {
      ctx.patches.set(el.id, stretchPatch(el, { x: x2, y: top2, width: w2, height: Math.max(1, bottom2 - top2) }));
    } else {
      // Kept in proportion, as wide as the strip has to be.
      const k = sx;
      const anchorBottom = bottom >= r.height - 2;
      const to = anchorBottom
        ? { x: x2, y: bottom2 - box.height * k }
        : { x: x2, y: top2 };
      ctx.patches.set(el.id, uniformPatch(el, k, { x: box.x, y: box.y }, to));
    }
  }
}

function placeDecor(ctx: Ctx, items: Item[], ft: number) {
  const { r, W2, H2, sx, sy } = ctx;
  const edge = Math.min(sy, ft);
  for (const { el, box: visual } of items) {
    const cx = visual.x + visual.width / 2;
    const cy = visual.y + visual.height / 2;
    const cx2 =
      cx < r.width / 3
        ? cx * ft
        : cx > (r.width * 2) / 3
          ? W2 - (r.width - cx) * ft
          : W2 / 2 + (cx - r.width / 2) * sx;
    const cy2 =
      cy < r.height / 3
        ? cy * edge
        : cy > (r.height * 2) / 3
          ? H2 - (r.height - cy) * edge
          : H2 / 2 + (cy - r.height / 2) * sy;
    ctx.patches.set(el.id, uniformPatch(el, ft, { x: cx, y: cy }, { x: cx2, y: cy2 }));
  }
}

/** Where placeCrossing puts a layer that continues onto the next artboard. */
function crossingPatch(ctx: Ctx, item: Item): ElementPatch {
  const { r, W2, sy } = ctx;
  const { el } = item;
  // A rider keeps to the edge its layer crosses, so the two stay as drawn.
  const visual = (r.riding.get(el.id) ?? item).box;
  const box = layoutBox(el);
  const k = sy;
  // Which edge is read off the design as drawn. A phone across the left
  // edge that became a MacBook wider than the artboard crosses both edges
  // after the swap, and Tickrow's second artboard moved it to the right
  // edge, away from the part shown on the artboard before.
  const drawn = ctx.drawn.get((r.riding.get(el.id) ?? item).el.id) ?? visual;
  const crossesRight = drawn.x + drawn.width > r.width + 1;
  const x2 = crossesRight ? W2 - (r.width - box.x) * k : box.x * k;
  return uniformPatch(el, k, { x: box.x, y: box.y }, { x: x2, y: box.y * sy });
}

function placeCrossing(ctx: Ctx) {
  for (const item of ctx.r.crossing) ctx.patches.set(item.el.id, crossingPatch(ctx, item));
}

/**
 * What a word cannot be read over. A shape that runs on (a glow, a ribbon)
 * draws far less than its box and is often under the words by design.
 */
const PICTURE_TYPES: ReadonlySet<string> = new Set(['image', 'device', 'video', 'video-device']);

/**
 * Roughly where a line's small letters and its capitals start, in em from
 * the middle of the line (negative is above it), in most fonts: the letters
 * sit in the middle of the line's height whatever the line height. A
 * picture's box often reaches a little below what it draws, so only the
 * small letters' top is taken as certain. Formpal's phone stops 0.23 em
 * above the middle of "Describe it." and clears it; Orlume's camera stopped
 * 0.01 em above the middle of "Snow at noon," and hid the tops of its letters.
 */
const SMALL_LETTERS_TOP = -0.15;
const CAPITALS_TOP = -0.4;

/**
 * Whether a picture that continues onto the next artboard comes down over the
 * first line of a row set from the bottom with its top at `top2`. Text set up
 * from the bottom grows with its type while such a picture keeps its height
 * down the artboard (placeCrossing), so the two can meet. 'letters': the
 * picture reaches past the top of the small letters, and the design kept it
 * above them. 'line': it reaches further into the line than the design had
 * it, or than the capitals' top if the design left more room than that. A
 * picture counts only over the point every line of the text touches: its
 * left end, its middle or its right end, by its alignment. Beside the words,
 * inside a wide box, it hides nothing.
 */
function crossingOverRow(ctx: Ctx, sized: SizedRow, top2: number): 'clear' | 'line' | 'letters' {
  let found: 'clear' | 'line' | 'letters' = 'clear';
  for (const text of sized.texts) {
    const el = text.item.el as TextElementProps;
    if (el.rotation % 360 !== 0) continue;
    const design = layoutBox(el);
    const now: Bounds = { ...text.box, y: top2 + text.box.y };
    const flush = flushSide(el);
    const at = flush === 'right' ? now.x + now.width : flush === 'center' ? now.x + now.width / 2 : now.x;
    // The middle of the first line. Text is centred down its box, so in a box
    // taller than its lines the first one starts lower.
    const lineHeight = el.lineHeight || 1.2;
    const middleOf = (b: Bounds, k: number) => {
      const sizeAt: TextElementProps = {
        ...el,
        scale: 1,
        size: { width: b.width, height: b.height },
        fontSize: el.fontSize * k,
        ...(typeof el.letterSpacing === 'number' ? { letterSpacing: el.letterSpacing * k } : null),
        ...(typeof el.outlineWidth === 'number' ? { outlineWidth: el.outlineWidth * k } : null),
      };
      const needs = measured(ctx, sizeAt);
      const firstTop = needs > 0 ? b.y + Math.max(0, (b.height - needs) / 2) : b.y;
      return firstTop + ((el.fontSize * k) / 0.3) * lineHeight * 0.5;
    };
    const designScale = el.scale || 1;
    let middle: number | null = null;
    let middle2: number | null = null;
    for (const item of ctx.r.crossing) {
      if (!PICTURE_TYPES.has(item.el.type) || item.box.y >= design.y) continue;
      const after = boxAfter(item.el, crossingPatch(ctx, item));
      if (after.x > at || after.x + after.width < at) continue;
      middle ??= middleOf(design, designScale);
      middle2 ??= middleOf(now, text.fontScale);
      // In em of each one's own type, so the line growing is not counted against it.
      const reach = (item.box.y + item.box.height - middle) / ((el.fontSize * designScale) / 0.3);
      const reach2 = (after.y + after.height - middle2) / ((el.fontSize * text.fontScale) / 0.3);
      // Over the letters in the design too: the designer's choice.
      if (reach > SMALL_LETTERS_TOP) continue;
      if (reach2 > SMALL_LETTERS_TOP) return 'letters';
      if (reach2 > Math.max(reach, CAPITALS_TOP) + 0.01) found = 'line';
    }
  }
  return found;
}

/** Where an element's patch puts it, as a box on the new artboard. */
function boxAfter(el: ArtboardElement, patch: ElementPatch): Bounds {
  return elementVisualBounds({ ...el, position: patch.position, size: patch.size, scale: patch.scale ?? el.scale } as ArtboardElement);
}

/**
 * The hero's cards that every word of the design sat on, drawn under them:
 * CVCraft's white card, under the headline and the phone. Bigger than a
 * badge, a third of the artboard at least. Read off the design as drawn:
 * swapped for a MacBook, the phone carried "to PDF", which overlapped it,
 * off the card.
 */
function panelsOf(board: ArtboardState, reading: Reading, drawn: Map<string, Bounds>): Item[] {
  const frame: Bounds = { x: 0, y: 0, width: board.size.width, height: board.size.height };
  const crossing = new Set(reading.crossing.map((item) => item.el.id));
  const order = new Map(board.elements.map((el, i) => [el.id, i]));
  const words = board.elements.filter((el) => {
    const box = drawn.get(el.id);
    return el.type === 'text' && !el.hidden && !crossing.has(el.id) && !!box && coveredBy(box, frame) >= 0.05;
  });
  if (words.length === 0) return [];
  return reading.hero.filter((item) => {
    const box = drawn.get(item.el.id);
    const at = order.get(item.el.id);
    return (
      item.el.type === 'shape' &&
      stretchesCleanly(item.el) &&
      !!box &&
      at !== undefined &&
      area(intersect(box, frame)) >= area(frame) * 0.3 &&
      words.every((word) => coveredBy(drawn.get(word.id)!, box) >= 0.9 && order.get(word.id)! > at)
    );
  });
}

/**
 * A card that every word of the design sat on keeps them on it. The layouts
 * set the text again at its own size and place, and the card, scaled with
 * the devices, no longer reached it: on an iPad, CVCraft's headlines began
 * left of the white card, their first letters on the dark background. The
 * card grows to hold the text that was on it, by the margins the design gave
 * it, about the artboard's middle when it sat in the middle, and never past
 * the artboard's edges when it was inside them.
 */
function wrapPanels(ctx: Ctx) {
  const { r, W2, H2, sx, sy, drawn } = ctx;
  for (const panel of ctx.panels) {
    const patch = ctx.patches.get(panel.el.id);
    const was = drawn.get(panel.el.id);
    if (!patch || !was) continue;
    const held = r.rows
      .flatMap((row) => [...row.texts, ...row.graphics, ...[...row.attached.values()].flat()])
      .filter((item) => {
        const box = drawn.get(item.el.id);
        return !!box && coveredBy(box, was) >= 0.9 && ctx.patches.has(item.el.id);
      });
    if (held.length === 0) continue;
    const content = union(held.map((item) => drawn.get(item.el.id)!));
    // The design's margin on each side. Where the devices lie between the
    // text and that edge, the gap is no margin of the text's: each side is
    // held to twice the narrowest.
    const sides = [
      content.x - was.x,
      content.y - was.y,
      was.x + was.width - (content.x + content.width),
      was.y + was.height - (content.y + content.height),
    ].map((gap) => Math.max(0, gap));
    const narrowest = Math.min(...sides);
    const [marginLeft, marginTop, marginRight, marginBottom] = sides.map(
      (gap) => Math.min(gap, narrowest * 2) * Math.min(sx, sy)
    );
    const text = union(held.map((item) => boxAfter(item.el, ctx.patches.get(item.el.id)!)));
    const now = boxAfter(panel.el, patch);
    // What the text needs, on the artboard when the card was on it. Only the
    // growth is held there: where the devices took the card past an edge, it
    // stays past it.
    const inside = coveredBy(was, { x: 0, y: 0, width: r.width, height: r.height }) >= 0.99;
    const onBoard = (value: number, high: number) => (inside ? Math.min(high, Math.max(0, value)) : value);
    let wantLeft = onBoard(text.x - marginLeft, W2);
    let wantRight = onBoard(text.x + text.width + marginRight, W2);
    const wantTop = onBoard(text.y - marginTop, H2);
    const wantBottom = onBoard(text.y + text.height + marginBottom, H2);
    if (wantLeft >= now.x && wantRight <= now.x + now.width && wantTop >= now.y && wantBottom <= now.y + now.height) continue;
    if (Math.abs(was.x + was.width / 2 - r.width / 2) <= r.width * 0.02) {
      const half = Math.max(W2 / 2 - Math.min(now.x, wantLeft), Math.max(now.x + now.width, wantRight) - W2 / 2);
      wantLeft = onBoard(W2 / 2 - half, W2);
      wantRight = onBoard(W2 / 2 + half, W2);
    }
    const left = Math.min(now.x, wantLeft);
    const right = Math.max(now.x + now.width, wantRight);
    const top = Math.min(now.y, wantTop);
    const bottom = Math.max(now.y + now.height, wantBottom);
    // Stretched at the scale the devices gave it, so its corners stay theirs.
    // A panel is never turned, so its box is its position and size.
    const scale = patch.scale ?? (panel.el.scale || 1);
    ctx.patches.set(panel.el.id, {
      ...patch,
      position: { x: left, y: top },
      size: { width: (right - left) / scale, height: (bottom - top) / scale },
      scale,
    });
  }
}

/**
 * A distance from an artboard edge, on the new artboard. A margin keeps to the
 * type's scale; anything further in keeps its share of the width, so a label
 * two thirds across stays two thirds across.
 */
function fromEdge(ctx: Ctx, distance: number, ft: number): number {
  return distance < ctx.r.width * 0.12 ? distance * Math.min(ctx.sx, ft) : distance * ctx.sx;
}

/** Letters of the scripts written from right to left. */
const RTL_LETTER = /[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Syriac}\p{Script=Thaana}]/u;

/** Whether a text is drawn from right to left: by its first letter, as `dir="auto"` decides it on the canvas. */
function readsFromRight(el: TextElementProps): boolean {
  const letter = /\p{L}/u.exec(el.content ?? '')?.[0];
  return letter !== undefined && RTL_LETTER.test(letter);
}

/**
 * The edge of its box a text is set against. `textAlign` names the side the
 * language starts on, so 'left' is the right edge in Arabic (TextElement).
 */
function flushSide(el: TextElementProps): 'left' | 'center' | 'right' {
  if (el.textAlign === 'right') return readsFromRight(el) ? 'left' : 'right';
  if (el.textAlign === 'left' || el.textAlign === 'justify') return readsFromRight(el) ? 'right' : 'left';
  return 'center';
}

/** Whether an artboard's text is set in a language read from right to left: most of its texts are. */
function startsAtRight(r: Reading): boolean {
  const texts = r.rows.flatMap((row) => row.texts.map((item) => item.el as TextElementProps));
  return texts.filter(readsFromRight).length * 2 > texts.length;
}

/** The text of a row that holds one text and nothing it has to be kept in place with, else null. */
function aloneIn(row: Row): TextElementProps | null {
  return row.texts.length === 1 && !row.rigid ? (row.texts[0].el as TextElementProps) : null;
}

/**
 * The side of the artboard a row of several layers keeps to. Two texts on one
 * line that fill the width (an Urdu headline in two colours) look centred by
 * their box. They belong to the side every other text of the artboard is set
 * against, when they reach the margin there. Only on a design with a cord,
 * whose text keeps to one side of the pictures: a centred headline is also made
 * of left-aligned boxes (Orlume's "it moves."), and was pulled off its middle.
 */
function rowAnchor(r: Reading, row: Row): 'left' | 'center' | 'right' {
  const anchor = textAnchor(row.box, r.width);
  if (anchor !== 'center' || row.texts.length < 2 || r.cords.length === 0) return anchor;
  const sides = new Set(r.rows.map(aloneIn).flatMap((el) => (el ? [flushSide(el)] : [])));
  const [common] = sides;
  if (sides.size !== 1 || common === 'center') return anchor;
  const off =
    common === 'left'
      ? row.box.x - Math.min(...r.rows.map((other) => other.box.x))
      : Math.max(...r.rows.map((other) => other.box.x + other.box.width)) - row.box.x - row.box.width;
  return off <= r.width * 0.04 ? common : anchor;
}

/** Where a text box sits across its row: its anchor and how far from it. */
function textAnchor(box: Bounds, width: number): 'left' | 'center' | 'right' {
  const middle = box.x + box.width / 2;
  if (Math.abs(middle - width / 2) <= width * 0.06) return 'center';
  return box.x <= width - (box.x + box.width) ? 'left' : 'right';
}

interface SizedText {
  item: Item;
  /** The new box, with x set and y relative to the row's top. */
  box: Bounds;
  fontScale: number;
}

interface SizedRow {
  row: Row;
  height: number;
  texts: SizedText[];
  /** What moves with the text, placed once the row's top is known. */
  attached: Array<{ item: Item; patch: (rowTop: number) => ElementPatch }>;
}

function measured(ctx: Ctx, text: TextElementProps): number {
  if (!ctx.measure) return 0;
  const value = ctx.measure(text);
  return Number.isFinite(value) && value > 0 ? value : 0;
}

/** Wider than any line of text gets. */
const NO_LINE_LIMIT = 100_000;

/** The least a text's font is brought down to so its longest word fits its line, as a share of the size it was given. */
const WORD_FIT_FLOOR = 0.5;

/**
 * True when a word of `el` is longer than its line at its font size, so the
 * text breaks inside the word: "Flashcards" came out as "Flashca" over "rds"
 * on a Mac. Each word is measured on a line of its own, at the box's width
 * and with no limit, and a word that needs more height at the box's width
 * wraps.
 */
function breaksAWord(ctx: Ctx, el: TextElementProps): boolean {
  const words = (el.content ?? '').split(/\s+/).filter(Boolean);
  if (words.length === 0) return false;
  const oneEach: TextElementProps = { ...el, content: words.join('\n') };
  const atWidth = measured(ctx, oneEach);
  const unlimited = measured(ctx, { ...oneEach, size: { ...oneEach.size, width: NO_LINE_LIMIT } });
  return atWidth > 0 && unlimited > 0 && atWidth > unlimited + 1;
}

/**
 * True when the design's text wraps none of its lines: at its own width it is
 * as tall as with no limit, so a longer line changes nothing in it. False
 * when it cannot be measured.
 */
function fitsItsLines(ctx: Ctx, el: TextElementProps): boolean {
  const box = layoutBox(el);
  const source: TextElementProps = { ...el, size: { width: box.width, height: box.height }, scale: 1 };
  const atWidth = measured(ctx, source);
  const unlimited = measured(ctx, { ...source, size: { width: NO_LINE_LIMIT, height: box.height } });
  return atWidth > 0 && unlimited > 0 && atWidth <= unlimited + 1;
}

/**
 * The text of one element set again: the font scaled by `ft`, the box as
 * wide as `width` (or the scaled width when it cannot be measured) and as
 * tall as its text needs, keeping the slack the design gave it. A word the
 * design keeps whole stays whole: when it is longer than the new line, the
 * font comes down until it fits, to WORD_FIT_FLOOR of `ft` at the least.
 */
function setText(ctx: Ctx, el: TextElementProps, ft: number, width: number): { width: number; height: number; fontScale: number } {
  const box = layoutBox(el);
  const scaledWidth = box.width * ft;
  const source: TextElementProps = { ...el, size: { width: box.width, height: box.height }, scale: 1 };
  const sourceNeeds = measured(ctx, source);
  if (!sourceNeeds || el.rotation % 360 !== 0) {
    return { width: scaledWidth, height: box.height * ft, fontScale: ft };
  }
  const probeAt = (k: number): TextElementProps => ({
    ...el,
    scale: 1,
    size: { width, height: box.height * k },
    fontSize: el.fontSize * k,
    ...(typeof el.letterSpacing === 'number' ? { letterSpacing: el.letterSpacing * k } : null),
    ...(typeof el.outlineWidth === 'number' ? { outlineWidth: el.outlineWidth * k } : null),
  });
  let fit = ft;
  if (!breaksAWord(ctx, source)) {
    while (fit * 0.95 >= ft * WORD_FIT_FLOOR && breaksAWord(ctx, probeAt(fit))) fit *= 0.95;
  }
  const needs = measured(ctx, probeAt(fit));
  if (!needs) return { width: scaledWidth, height: box.height * ft, fontScale: ft };
  // The room the design left around the text, kept as an amount, so a text
  // that gains a line does not gain room as well.
  const room = Math.min(box.height * 0.5, Math.max(0, box.height - sourceNeeds));
  return { width, height: Math.ceil(needs + room * fit), fontScale: fit };
}

/**
 * The column a row is set in on the new artboard, and the part of the design
 * it stands for. `block` is the design's text, all rows together, where the
 * rows take the column's alignment rather than their place on the artboard.
 */
interface Column {
  x: number;
  width: number;
  sourceX: number;
  sourceWidth: number;
  block?: Bounds;
}

/**
 * A word on a pill, in a column of its own: at the side of the text it kept
 * to in the design. Its own alignment is the word's within the pill, so it
 * says nothing about where the pill goes: centred by it, CVCraft's "CV" sat
 * in the middle of a Mac's text column under a headline that keeps left.
 */
function placeInBlock(column: Column, block: Bounds, box: Bounds, width: number, ft: number): number {
  const fromLeft = box.x - block.x;
  const fromRight = block.x + block.width - (box.x + box.width);
  if (Math.abs(fromLeft - fromRight) <= block.width * 0.06) return column.x + (column.width - width) / 2;
  return fromLeft < fromRight ? column.x + fromLeft * ft : column.x + column.width - fromRight * ft - width;
}

/**
 * One row sized for a column `columnX` to `columnX + columnWidth`. A row of
 * one text gets the column's width as its line length (within MAX_WIDEN); a
 * row of several keeps their arrangement and is only scaled.
 */
function sizeRow(ctx: Ctx, row: Row, ft: number, column: Column, alignTo: 'source' | 'column'): SizedRow {
  const { r } = ctx;
  if (row.rigid || row.texts.length !== 1 || row.texts.some((item) => item.el.rotation % 360 !== 0)) {
    // Kept as one piece: several texts side by side, a row of pictures, or a
    // turned text, whose row box is its turned outline. A ribbon's words
    // (readBoard) are made smaller to fit the column, as on a banner: at the
    // type's scale, Kelpwell's ran on under the phone beside the text column.
    const onRibbon =
      row.texts.length > 0 && row.texts.every((item) => [...r.ribbons.values()].some((ids) => ids.includes(item.el.id)));
    const k = onRibbon ? Math.min(ft, column.width / Math.max(1, row.box.width)) : ft;
    const rowLeft = row.box.x;
    const rowWidth2 = row.box.width * k;
    const anchor = rowAnchor(r, row);
    const left2 =
      alignTo === 'column'
        ? column.x + Math.max(0, (column.width - rowWidth2) / 2)
        : anchor === 'center'
          ? column.x + column.width / 2 - rowWidth2 / 2 + (row.box.x + row.box.width / 2 - r.width / 2) * ctx.sx
          : anchor === 'left'
            ? column.x + fromEdge(ctx, rowLeft - column.sourceX, k)
            : column.x + column.width - fromEdge(ctx, column.sourceX + column.sourceWidth - (row.box.x + row.box.width), k) - rowWidth2;
    const texts: SizedText[] = row.texts.map((item) => {
      const box = layoutBox(item.el);
      return {
        item,
        box: {
          x: left2 + (box.x - rowLeft) * k,
          y: (box.y - row.box.y) * k,
          width: box.width * k,
          height: box.height * k,
        },
        fontScale: k,
      };
    });
    const attached = [...[...row.attached.values()].flat(), ...row.graphics].map((item) => ({
      item,
      patch: (rowTop: number) =>
        uniformPatch(item.el, k, { x: rowLeft, y: row.box.y }, { x: left2, y: rowTop }),
    }));
    return { row, height: row.box.height * k, texts, attached };
  }

  const item = row.texts[0];
  const el = item.el as TextElementProps;
  const box = layoutBox(el);
  const anchor = alignTo === 'column' ? 'column' : textAnchor(box, r.width);
  const edge = Math.min(ctx.sx, ft);
  const attachedItems = row.attached.get(el.id) ?? [];
  // A card or pill round the text grows with the text's box (below).
  const wraps = (follower: Item) =>
    follower.el.type === 'shape' && stretchesCleanly(follower.el) && layoutBox(follower.el).width >= box.width * 0.8;
  // A word of the headline on a pill (CVCraft's "to PDF") is not given a
  // longer line: it gains no line break from one, and the pill, stretched
  // with the box, came out half again as wide as the word.
  const onPill = r.pillWords.has(el.id) && attachedItems.some(wraps) && fitsItsLines(ctx, el);
  // How wide the line may run.
  let width: number;
  const wide = box.width >= column.sourceWidth * 0.7;
  if (onPill) {
    width = box.width * ft;
  } else if (alignTo === 'column') {
    width = Math.min(column.width, box.width * ft * MAX_WIDEN);
    if (wide) width = column.width;
  } else if (wide) {
    const margins = (box.x - column.sourceX + (column.sourceX + column.sourceWidth - (box.x + box.width))) * edge;
    width = column.width - margins;
  } else {
    width = box.width * ft * Math.min(MAX_WIDEN, Math.max(1, ctx.sx / ft));
  }
  width = Math.max(box.width * ft * 0.6, Math.min(width, box.width * ft * MAX_WIDEN, column.width));
  const set = setText(ctx, el, ft, width);
  const align = flushSide(el);
  const placed =
    anchor === 'column'
      ? onPill && column.block
        ? placeInBlock(column, column.block, box, set.width, ft)
        : align === 'right'
          ? column.x + column.width - set.width
          : align === 'center'
            ? column.x + (column.width - set.width) / 2
            : column.x
      : anchor === 'center'
        ? column.x + column.width / 2 - set.width / 2 + (box.x + box.width / 2 - (column.sourceX + column.sourceWidth / 2)) * ctx.sx
        : anchor === 'left'
          ? column.x + fromEdge(ctx, box.x - column.sourceX, ft)
          : column.x + column.width - fromEdge(ctx, column.sourceX + column.sourceWidth - (box.x + box.width), ft) - set.width;
  // A text that was on the artboard stays on it, however much wider it got.
  const wasInside = box.x >= -1 && box.x + box.width <= r.width + 1;
  const x2 = wasInside
    ? Math.max(column.x, Math.min(placed, column.x + column.width - set.width))
    : placed;

  // What follows the text moves with the point its alignment holds still.
  const pin = (b: Bounds) => ({
    x: align === 'left' ? b.x : align === 'right' ? b.x + b.width : b.x + b.width / 2,
    y: b.y + b.height / 2,
  });
  const fromPin = pin(box);
  // The row's content: the text's box and what follows it, relative to the row top.
  const textTop = 0;
  const textBox: Bounds = { x: x2, y: textTop, width: set.width, height: set.height };
  const toPin = pin(textBox);
  const followers = attachedItems.map((follower) => {
    const fbox = layoutBox(follower.el);
    if (wraps(follower)) {
      // A card or pill around the text grows with the box.
      const kx = set.width / box.width;
      const ky = set.height / box.height;
      const rel = {
        x: x2 + (fbox.x - box.x) * kx,
        y: textTop + (fbox.y - box.y) * ky,
        width: fbox.width * kx,
        height: fbox.height * ky,
      };
      return { item: follower, rel, stretch: true };
    }
    const k = set.fontScale;
    const rel = {
      x: toPin.x + (fbox.x - fromPin.x) * k,
      y: toPin.y + (fbox.y - fromPin.y) * k,
      width: fbox.width * k,
      height: fbox.height * k,
    };
    return { item: follower, rel, stretch: false };
  });
  // Followers above the text push the row's top up.
  const visualTops = followers.map((f) => f.rel.y);
  const visualBottoms = followers.map((f) => f.rel.y + f.rel.height);
  const top = Math.min(textTop, ...visualTops);
  const bottom = Math.max(textTop + set.height, ...visualBottoms);
  const shift = -top;
  const texts: SizedText[] = [
    { item, box: { ...textBox, y: textBox.y + shift }, fontScale: set.fontScale },
  ];
  const attached = followers.map((f) => ({
    item: f.item,
    patch: (rowTop: number) => {
      const y = rowTop + f.rel.y + shift;
      if (f.stretch) return stretchPatch(f.item.el, { x: f.rel.x, y, width: f.rel.width, height: f.rel.height });
      const fbox = layoutBox(f.item.el);
      return uniformPatch(f.item.el, set.fontScale, { x: fbox.x, y: fbox.y }, { x: f.rel.x, y });
    },
  }));
  return { row, height: bottom - top, texts, attached };
}

function commitRow(ctx: Ctx, sized: SizedRow, rowTop: number) {
  for (const text of sized.texts) {
    ctx.patches.set(text.item.el.id, {
      position: { x: text.box.x, y: rowTop + text.box.y },
      size: { width: text.box.width, height: text.box.height },
      scale: 1,
      fontScale: text.fontScale,
    });
  }
  for (const follower of sized.attached) ctx.patches.set(follower.item.el.id, follower.patch(rowTop));
}

/** Where the text column and the devices go when they are side by side. */
function sideBySide(W2: number, flipped: boolean) {
  const margin = W2 * 0.06;
  const gap = W2 * 0.04;
  const inner = W2 - margin * 2 - gap;
  const textWidth = inner * 0.44;
  const heroWidth = inner - textWidth;
  return {
    textWidth,
    heroWidth,
    textX: flipped ? margin + heroWidth + gap : margin,
    heroX: flipped ? margin : margin + textWidth + gap,
    /** The line between the two. */
    middle: flipped ? margin + heroWidth + gap / 2 : margin + textWidth + gap / 2,
  };
}

/**
 * On an artboard wider for its height, a piece of the picture that hangs on a
 * cord beside the devices keeps to its side: Longcord's main phone stays under
 * the start of the headline on an iPad, and the cord between it and the iPhone
 * gets longer. A piece above or on the devices stays with them.
 */
function spreadAlongCord(ctx: Ctx, map: HeroMap) {
  const { r, W2 } = ctx;
  if (r.cords.length === 0) return;
  const reach = r.width * 0.015;
  const left = r.hero.filter((item) => insideSides(item.box, r.width));
  const devices = left.filter((item) => isDevice(item.el));
  if (devices.length === 0) return;
  const seat = union(devices.map(seatOf));
  while (left.length > 0) {
    const piece = [left.pop()!];
    for (let i = 0; i < piece.length; i += 1) {
      for (let j = left.length - 1; j >= 0; j -= 1) {
        if (gapBetween(piece[i].box, left[j].box) <= reach) piece.push(...left.splice(j, 1));
      }
    }
    if (piece.some((item) => isDevice(item.el))) continue;
    const box = union(piece.map((item) => item.box));
    const x2 = map.to.x + (box.x - map.from.x) * map.k;
    let dx = 0;
    if (box.x + box.width <= seat.x) dx = Math.min(0, box.x * map.k - x2);
    else if (box.x >= seat.x + seat.width) dx = Math.max(0, W2 - (r.width - box.x) * map.k - x2);
    if (!dx) continue;
    for (const { el } of piece) {
      const patch = ctx.patches.get(el.id)!;
      ctx.patches.set(el.id, { ...patch, position: { x: patch.position.x + dx, y: patch.position.y } });
    }
  }
}

/**
 * Draws the cords again, through what hangs on them as the layout placed it and
 * out to the artboard's side edges. The height at an edge comes from the
 * design's height there and the size of the artboard alone, so the artboard
 * beside this one, which crosses the edge at the same height, still joins it.
 *
 * Beside the devices the text has a column of its own, and a cord that leaves
 * on that side runs along the top of it, over the words (cordRoom keeps the
 * text clear). The other edge is met at the same height, for the join.
 */
function placeCords(ctx: Ctx, layout: DeviceLayout) {
  const { r, W2, H2, sx, sy } = ctx;
  const beside = layout === 'beside' || layout === 'beside-flipped';
  const shrunk = Math.min(sx, sy);
  const edgeHeight = (y: number) =>
    beside ? H2 * (0.05 + 0.08 * (y / r.height)) : layout === 'scaled' ? H2 / 2 + (y - r.height / 2) * shrunk : y * sy;
  const byId = new Map(r.hero.map((item) => [item.el.id, item.el]));
  // How a layer moved: from its box in the design to its box here.
  const moveOf = (id: string): { k: number; to: Anchor['to'] } | null => {
    const was = ctx.drawn.get(id);
    const el = byId.get(id);
    const patch = ctx.patches.get(id);
    if (!was || !el || !patch || was.width <= 0) return null;
    const now = boxAfter(el, patch);
    const k = now.width / was.width;
    return {
      k,
      to: (p) => ({
        x: now.x + now.width / 2 + (p.x - was.x - was.width / 2) * k,
        y: now.y + now.height / 2 + (p.y - was.y - was.height / 2) * k,
      }),
    };
  };
  for (const cord of r.cords) {
    // Smallest first: a knot says more exactly where the cord goes than the
    // thread tied to it. Never the device: a cord that only brushes its corner
    // on the way past would bend there.
    const hung = r.hero
      .filter((item) => item.el.type !== 'text' && !isDevice(item.el) && ctx.drawn.has(item.el.id))
      .sort((a, b) => area(ctx.drawn.get(a.el.id)!) - area(ctx.drawn.get(b.el.id)!));
    const corners = cornersOf(cord.curves);
    const anchors: Anchor[] = [];
    let k = 0;
    for (const item of hung) {
      const box = ctx.drawn.get(item.el.id)!;
      if (!insideSides(box, r.width)) continue;
      const at = touches(cord, box, r.width);
      const move = at.length > 0 ? moveOf(item.el.id) : null;
      if (!move) continue;
      // A picture that holds the cord at a corner keeps the corner in its hand.
      const corner = corners
        .filter((point) => at.some((p) => Math.hypot(p.x - point.x, p.y - point.y) < 0.5))
        .sort((a, b) => b.turn - a.turn)[0];
      const x = corner ? corner.x : at.reduce((sum, p) => sum + p.x, 0) / at.length;
      if (anchors.some((other) => Math.abs(other.x - x) < r.width * 0.01)) continue;
      anchors.push({ x, to: move.to });
      k ||= move.k;
    }
    if (anchors.length === 0) {
      // Nothing hangs on it: it keeps its place by the device.
      const device = r.hero.find((item) => isDevice(item.el));
      const move = device ? moveOf(device.el.id) : null;
      if (!move) continue;
      anchors.push({ x: r.width / 2, to: move.to });
      k = move.k;
    }
    anchors.sort((a, b) => a.x - b.x);
    const textOn = layout === 'beside' ? 'left' : layout === 'beside-flipped' ? 'right' : null;
    const edge = (x: number, y: number): Anchor => ({
      x,
      to: (p) => ({ x: (x > 0 ? W2 : 0) + (p.x - x) * k, y: edgeHeight(y) + (p.y - y) * k }),
    });
    const first = anchors[0].x;
    const last = anchors[anchors.length - 1].x;
    if (cord.left !== null && textOn !== 'left') anchors.unshift(edge(0, cord.left));
    if (cord.right !== null && textOn !== 'right') anchors.push(edge(r.width, cord.right));
    let line = bend(cord.curves, anchors);
    // Over the text column: off the edge, straight along the top of the column,
    // then down to the first thing that hangs on the cord.
    const middle = beside ? sideBySide(W2, layout === 'beside-flipped').middle : 0;
    const over = (y: number, outside: number, from: Curve, back: boolean): Curve[] => {
      const [end, control] = back ? [from[3], from[2]] : [from[0], from[1]];
      const start: Point = { x: middle, y };
      const reach = Math.hypot(end.x - start.x, end.y - start.y);
      const lean = Math.hypot(control.x - end.x, control.y - end.y) || 1;
      // Leaves its first picture the way the design's line does.
      const pull: Point = { x: end.x + ((end.x - control.x) / lean) * reach * 0.3, y: end.y + ((end.y - control.y) / lean) * reach * 0.3 };
      const edgePoint: Point = { x: outside, y };
      const third = (outside - middle) / 3;
      const flat: Curve = [edgePoint, { x: outside - third, y }, { x: middle + third, y }, start];
      const down: Curve = [start, { x: start.x + (end.x - start.x) * 0.5, y }, pull, end];
      return back ? [flip(down), flip(flat)] : [flat, down];
    };
    // The same pieces where the design has them, to find the anchors in.
    const drawnPieces = bend(cord.curves, anchors.map(({ x }) => ({ x, to: (p) => p })));
    if (textOn === 'left' && cord.left !== null) {
      const from = drawnPieces.findIndex((piece) => piece[0].x >= first - 0.01);
      if (from >= 0) line = [...over(edgeHeight(cord.left), -W2 * 0.02, line[from], false), ...line.slice(from)];
    } else if (textOn === 'right' && cord.right !== null) {
      const upTo = drawnPieces.findLastIndex((piece) => piece[3].x <= last + 0.01);
      if (upTo >= 0) line = [...line.slice(0, upTo + 1), ...over(edgeHeight(cord.right), W2 * 1.02, line[upTo], true)];
    }
    // The stroke is drawn in the element's own units, so it keeps its weight
    // beside what hangs on it: the box is written at their scale.
    const scale = (cord.el.scale || 1) * k;
    const pad = ((cord.el.strokeWidth || 0) * scale) / 2;
    const points = pointsOf(line);
    const xs = points.map((p) => p.x);
    const ys = points.map((p) => p.y);
    const x = Math.min(...xs) - pad;
    const y = Math.min(...ys) - pad;
    const width = Math.max(1, Math.max(...xs) + pad - x);
    const height = Math.max(1, Math.max(...ys) + pad - y);
    const n = (value: number) => String(Math.round(value * 10) / 10);
    ctx.patches.set(cord.el.id, {
      position: { x, y },
      size: { width: width / scale, height: height / scale },
      scale,
      path: { customPath: pathOf(line), viewBox: [x, y, width, height].map(n).join(' ') },
    });
  }
}

/** A curve drawn from its other end. */
const flip = ([a, b, c, d]: Curve): Curve => [d, c, b, a];

/**
 * The pictures across the artboard that a cord runs over (Longcord's torn
 * paper). Stretched to a Mac's width, one covers the text. Beside the devices it
 * is as wide as their side, out to the edge, and stays at the cord. `y` is how
 * far down the design the cord meets it, and `now` the same place once a frame
 * that changed shape moved the cord with it (followOnCord).
 */
function picturesOnCords(ctx: Ctx, flipped: boolean) {
  const { r, W2 } = ctx;
  const { middle } = sideBySide(W2, flipped);
  const knot = r.hero.find((item) => {
    const was = ctx.drawn.get(item.el.id);
    return !isDevice(item.el) && !!was && r.cords.some((cord) => touches(cord, was, r.width).length > 0);
  });
  const moved = knot ? knot.box.y - ctx.drawn.get(knot.el.id)!.y : 0;
  return r.bands.flatMap((item) => {
    const { el, box } = item;
    if (stretchesCleanly(el) || (el.type !== 'image' && el.type !== 'video')) return [];
    const at = r.cords.flatMap((cord) => touches(cord, box, r.width));
    if (at.length === 0) return [];
    const shown = intersect(box, { x: 0, y: 0, width: r.width, height: r.height });
    const y = at.reduce((sum, p) => sum + p.y, 0) / at.length;
    return [{ el, y, now: y + moved, left: shown.x, right: shown.x + shown.width, x2: flipped ? 0 : middle, k: (flipped ? middle : W2 - middle) / shown.width, above: y - shown.y }];
  });
}

function placeHero(ctx: Ctx, map: HeroMap) {
  for (const { el } of ctx.r.hero) ctx.patches.set(el.id, uniformPatch(el, map.k, map.from, map.to));
}

/**
 * A gap between rows on the new artboard. A small one is the type's rhythm
 * and follows the type's size; a large one is room in the layout and follows
 * the artboard's height.
 */
function gapAfterScaling(ctx: Ctx, gap: number, ft: number): number {
  return gap > ctx.r.height * 0.06 ? gap * Math.min(ctx.sy, ft) : gap * ft;
}

/** Gap above row `i` in the design: from the board's top or the row before. */
function gapsOf(rows: Row[], startY: number): number[] {
  return rows.map((row, i) => row.box.y - (i === 0 ? startY : rows[i - 1].box.y + rows[i - 1].box.height));
}

/**
 * The design's own order, top to bottom: the text above the devices stays
 * above, the text below stays below, and the devices fill what is left the
 * way they filled it before. Text that sat beside the devices goes above them.
 */
function layoutStacked(ctx: Ctx, ft0: number): boolean {
  const { r, W2, H2, sx, sy } = ctx;
  const hero = r.heroBox;
  const above = r.rows.filter((row) => row.place !== 'below').sort((a, b) => a.box.y - b.box.y);
  const below = r.rows.filter((row) => row.place === 'below').sort((a, b) => a.box.y - b.box.y);
  const column: Column = { x: 0, width: W2, sourceX: 0, sourceWidth: r.width };

  let ft = ft0;
  // Set once a picture that runs onto the next artboard came over the letters below (crossingOverRow).
  let clearing = false;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const margin = Math.min(sy, ft);
    const sizedAbove = above.map((row) => sizeRow(ctx, row, ft, column, 'source'));
    const sizedBelow = below.map((row) => sizeRow(ctx, row, ft, column, 'source'));

    // Text above, from the top.
    const aboveTops: number[] = [];
    let y = 0;
    const aboveGaps = gapsOf(above, 0);
    sizedAbove.forEach((sized, i) => {
      const gap = i === 0 ? Math.max(0, aboveGaps[0]) * margin : gapAfterScaling(ctx, aboveGaps[i], ft);
      y += gap;
      aboveTops.push(y);
      y += sized.height;
    });
    // Text below, from the bottom.
    const belowTops: number[] = new Array(sizedBelow.length);
    let yb = H2;
    const belowGaps = below.map((row, i) =>
      (i === below.length - 1 ? r.height : below[i + 1].box.y) - (row.box.y + row.box.height)
    );
    for (let i = sizedBelow.length - 1; i >= 0; i -= 1) {
      const gap = i === sizedBelow.length - 1 ? Math.max(0, belowGaps[i]) * margin : gapAfterScaling(ctx, belowGaps[i], ft);
      yb -= gap + sizedBelow[i].height;
      belowTops[i] = yb;
    }
    // A picture that runs onto the next artboard can come down over the text
    // set up from the bottom: Orlume's camera, across its second artboard's
    // left edge, lay over "Snow at noon," on an iPad and on Android. Smaller
    // type, and try again: once the picture is over the letters, until it is
    // back where the design had it, or above the capitals.
    if (below.length > 0 && attempt < 4) {
      const over = crossingOverRow(ctx, sizedBelow[0], belowTops[0]);
      if (over === 'letters' || (clearing && over === 'line')) {
        clearing = true;
        ft *= 0.88;
        continue;
      }
    }

    // Text that sat beside the devices now sits over them, so the devices get
    // the room under it, measured against what showed of them on the board.
    const sideText = above.some((row) => row.place === 'left' || row.place === 'right');
    const boardBox = { x: 0, y: 0, width: r.width, height: r.height };
    // What the design showed, before any frame changed shape.
    const was = ctx.heroBefore ?? hero;
    const visibleHero = was ? intersect(was, boardBox) : null;
    const textBottom2 = above.length ? aboveTops[aboveTops.length - 1] + sizedAbove[sizedAbove.length - 1].height : 0;
    const topRef = sideText && visibleHero
      ? visibleHero.y
      : above.length ? above[above.length - 1].box.y + above[above.length - 1].box.height : 0;
    const botRef = sideText && visibleHero
      ? visibleHero.y + visibleHero.height
      : below.length ? below[0].box.y : r.height;
    const topRef2 = sideText ? textBottom2 + H2 * 0.03 : textBottom2;
    const botRef2 = below.length ? belowTops[0] : H2;

    let heroMap: HeroMap | null = null;
    if (hero) {
      const span = botRef - topRef;
      const span2 = botRef2 - topRef2;
      // Too little room left for the devices: smaller text, and try again.
      if (span2 < Math.min(span * sy, H2) * 0.62 && attempt < 4 && r.rows.length > 0) {
        ft *= 0.88;
        continue;
      }
      if (span <= 0 || span2 <= 0) return false;
      const hangs = overhang(hero, r.width, r.height);
      // The side edges it hangs off are the ones it hung off as read. Made
      // smaller about its middle (computersOnArtboard), a MacBook wider than
      // the artboard stopped crossing one side and was pinned to the other:
      // Inboxly's came out cut at the right edge.
      const sides = ctx.heroRead ? overhang(ctx.heroRead, r.width, r.height) : hangs;
      // A frame that changed shape shows as much height as the design's did.
      const shownBefore = intersect(was!, boardBox).height;
      const shownNow = intersect(hero, boardBox).height;
      const fill = shownBefore > 0 && shownNow > 0 ? shownBefore / shownNow : 1;
      const kH = (span2 / span) * fill;
      const kW = sides.left || sides.right
        ? sx
        : (W2 - (Math.max(0, hero.x) + Math.max(0, r.width - (hero.x + hero.width))) * Math.min(sx, ft)) / hero.width;
      const k = Math.max(0.05, Math.min(kH, kW));
      const width2 = hero.width * k;
      const height2 = hero.height * k;
      // Across: an edge it hung off stays hung off, otherwise its place from
      // the middle. Where a frame has become another kind of device, the edge
      // has to be one the design hung the frames off. The hero's box is no
      // longer evidence of that: an iPad in a phone's place is wider than the
      // phone and can cross an edge the phone stayed inside, and a glow that
      // lay behind the phone can lie beside the iPad and stop counting as
      // sitting on it. Read off that box alone, the iPad was pushed against
      // whichever edge the box happened to cross further.
      const framesHung = ctx.framesBefore ? overhang(ctx.framesBefore, r.width, r.height) : null;
      let x2: number;
      if (sides.right && !sides.left && (!framesHung || framesHung.right)) x2 = W2 + (hero.x + hero.width - r.width) * k - width2;
      else if (sides.left && !sides.right && (!framesHung || framesHung.left)) x2 = hero.x * k;
      else {
        x2 = W2 / 2 + (hero.x + hero.width / 2 - r.width / 2) * sx - width2 / 2;
        // Frames the design kept inside both side edges stay on the artboard
        // where they fit: a glyph the swap carried past the side with the
        // phone (Clacksum's "√") moved the middle of the hero over, and the
        // hero ran off that edge. Frames it hung off both sides keep hanging:
        // brought in, Stockio's tilted phone lay over the headline. So does
        // whatever else the design hung off a side: brought in with the rest,
        // Snugmallow's corner blob pushed the iPad off the middle and the moon
        // into the headline.
        const inside = framesHung ? !framesHung.left && !framesHung.right : !sides.left && !sides.right;
        const keptOn = r.hero.filter((item) => {
          const was = ctx.drawn.get(item.el.id);
          return !was || (was.x >= -1 && was.x + was.width <= r.width + 1);
        });
        const on = keptOn.length > 0 ? union(keptOn.map((item) => item.box)) : hero;
        if (inside && on.width * k <= W2) {
          const left = x2 + (on.x - hero.x) * k;
          x2 += Math.max(0, -left) - Math.max(0, left + on.width * k - W2);
        }
      }
      // Down: likewise for the top and bottom, otherwise the same gaps.
      let y2: number;
      const bleedsBottom = hangs.bottom && below.length === 0;
      const bleedsTop = hangs.top && above.length === 0;
      if (bleedsBottom) y2 = H2 + (hero.y + hero.height - r.height) * k - height2;
      else if (bleedsTop) y2 = hero.y * k;
      else {
        // The design's gap above the devices, and any height the devices
        // could not fill split above and below them.
        const ratio = span2 / span;
        const wanted = shownBefore * ratio;
        y2 = topRef2 + (was!.y - topRef) * ratio + (wanted - shownNow * k) / 2;
      }
      heroMap = { k, from: { x: hero.x, y: hero.y }, to: { x: x2, y: y2 } };
    }

    // No devices, a block at the top and one at the bottom, and no room
    // between them: smaller type, and try again.
    if (!hero && sizedAbove.length > 0 && sizedBelow.length > 0 && y > belowTops[0] - H2 * 0.03) {
      if (attempt < 4) {
        ft *= 0.88;
        continue;
      }
      return false;
    }

    // No devices: the text keeps its place down the artboard.
    if (!hero && sizedAbove.length > 0) {
      const blockTop = above[0].box.y;
      const blockBottom = above[above.length - 1].box.y + above[above.length - 1].box.height;
      const block2 = y - aboveTops[0];
      const middle2 = ((blockTop + blockBottom) / 2) * sy;
      const shift = Math.max(0, Math.min(H2 - block2, middle2 - block2 / 2)) - aboveTops[0];
      for (let i = 0; i < aboveTops.length; i += 1) aboveTops[i] += shift;
    }

    sizedAbove.forEach((sized, i) => commitRow(ctx, sized, aboveTops[i]));
    sizedBelow.forEach((sized, i) => commitRow(ctx, sized, belowTops[i]));
    if (heroMap) {
      placeHero(ctx, heroMap);
      spreadAlongCord(ctx, heroMap);
    }
    placeBands(ctx, heroMap);
    // A picture a cord runs over grows with the width, and the text less than
    // that, so on a wide artboard it comes up over the words (Longcord's torn
    // paper). It is made smaller until it is clear of them, still at the cord
    // and out to the edge the text does not start from: the paper is torn on the
    // text's side and cut straight on the other. In Arabic the design is
    // mirrored, and kept to the right edge the paper showed its cut end.
    const edge = startsAtRight(r) ? { from: 0, to: 0 } : { from: r.width, to: W2 };
    for (const picture of heroMap ? picturesOnCords(ctx, false) : []) {
      const patch = ctx.patches.get(picture.el.id);
      if (!patch || above.length === 0) continue;
      const lastText = above[above.length - 1].box;
      // What the design let the two boxes share, the paper's top being empty.
      const overlap = Math.max(0, lastText.y + lastText.height - (picture.y - picture.above));
      const lowest = y - (W2 > H2 ? 0 : overlap * ft);
      const at = mapY(heroMap!, picture.now);
      if (at - picture.above * sx >= lowest) continue;
      const k = Math.min(sx, Math.max(sx * 0.2, (at - lowest) / Math.max(1, picture.above)));
      ctx.patches.set(picture.el.id, uniformPatch(picture.el, k, { x: edge.from, y: picture.y }, { x: edge.to, y: at }));
    }
    placeDecor(ctx, r.decor, ft);
    return true;
  }
  return false;
}

/** How wide the longest line of a text is drawn, at `fontScale` times its size. Its box when it cannot be measured. */
function inkWidth(ctx: Ctx, el: TextElementProps, width: number, fontScale: number): number {
  const at = (w: number) =>
    measured(ctx, {
      ...el,
      scale: 1,
      size: { width: w, height: el.size.height * fontScale },
      fontSize: el.fontSize * fontScale,
      ...(typeof el.letterSpacing === 'number' ? { letterSpacing: el.letterSpacing * fontScale } : null),
      ...(typeof el.outlineWidth === 'number' ? { outlineWidth: el.outlineWidth * fontScale } : null),
    });
  const whole = at(width);
  if (!whole) return width;
  let [low, high] = [0, width];
  for (let i = 0; i < 8; i += 1) {
    const mid = (low + high) / 2;
    if (at(mid) > whole + 1) low = mid;
    else high = mid;
  }
  return high;
}

/**
 * `stacked` for a design whose phone hangs on a cord and is a tablet or a
 * computer here. That frame is far wider for its height than the phone. Sized as
 * one piece with what hangs beside it, Longcord's MacBook came out a quarter of
 * the artboard wide. So the pieces are placed one by one, and the cord, which
 * placeCords draws again through them, takes up the difference:
 *
 *   the device   as tall as the phone was, a computer a little less, against the
 *                side margin away from what hangs beside it, else in the middle
 *   over it      knots, threads and what sits between them, at their share of
 *                the device's width and their distance from its top edge
 *   beside it    what hangs at one side, in the middle of the room left there,
 *                under the text where the two would meet
 *   the text     from the top, keeping to its own side margin
 *
 * Nothing here depends on how much an artboard has on it, so the devices and the
 * type come out the same size across a set. False for a design it does not fit:
 * more than one device, or text under or beside it.
 */
function layoutOnCord(ctx: Ctx): boolean {
  const { r, W2, H2, sy } = ctx;
  const devices = r.hero.filter((item) => isDevice(item.el));
  if (r.cords.length === 0 || !ctx.framesBefore || devices.length !== 1) return false;
  if (r.rows.length === 0 || r.rows.some((row) => row.place !== 'above')) return false;
  const device = devices[0];
  const was = ctx.drawn.get(device.el.id);
  if (!was || (device.el.rotation || 0) % 360 !== 0) return false;
  const wide = W2 / H2 >= 1.15;
  const margin = W2 * 0.058;

  // Sizes: of what hangs on the cord, and of the type to start from.
  const kPiece = sy * (wide ? 1.25 : 0.92);
  let ft = sy * (wide ? 1.3 : 1.12);

  // The device. A computer starts lower, for the text and the cord over it, and
  // stands clear of the bottom edge.
  const top = wide ? H2 * 0.52 : was.y * sy;
  const tall = wide ? H2 * 0.455 : was.height * sy;
  const kDevice = Math.min(tall / device.box.height, (W2 * 0.6) / device.box.width);
  const seat = { width: device.box.width * kDevice, height: device.box.height * kDevice };

  // Everything else of the picture, by where it was round the phone.
  // Layers that touch are one piece. Tags on a cord hang close together and are
  // a piece each, so the reach between layers is short.
  const reach = r.width * 0.004;
  const boxOf = (item: Item) => ctx.drawn.get(item.el.id) ?? item.box;
  const loose = r.hero.filter((item) => item !== device);
  // A thread down to the device leans, so its box covers more than the thread
  // does. Only what sits on it, its knot, goes with it, not a tag beside it.
  const isThread = (box: Bounds) => gapBetween(box, was) <= 1 && box.width < box.height && box.width <= was.width * 0.12;
  const sitsOn = (box: Bounds, thread: Bounds) =>
    !isThread(thread) || (box.x + box.width / 2 >= thread.x && box.x + box.width / 2 <= thread.x + thread.width);
  const together = (a: Bounds, b: Bounds) => gapBetween(a, b) <= reach && sitsOn(a, b) && sitsOn(b, a);
  const onIt = loose.filter((item) => coveredBy(boxOf(item), was) >= 0.5);
  const left = loose.filter((item) => !onIt.includes(item));
  const pieces: Item[][] = [];
  while (left.length > 0) {
    const piece = [left.pop()!];
    for (let i = 0; i < piece.length; i += 1) {
      for (let j = left.length - 1; j >= 0; j -= 1) {
        if (together(boxOf(piece[i]), boxOf(left[j]))) piece.push(...left.splice(j, 1));
      }
    }
    pieces.push(piece);
  }
  const over: Item[][] = [];
  const beside: Record<'left' | 'right', Item[]> = { left: [], right: [] };
  for (const piece of pieces) {
    const box = union(piece.map(boxOf));
    const middle = box.x + box.width / 2;
    if (middle < was.x) beside.left.push(...piece);
    else if (middle > was.x + was.width) beside.right.push(...piece);
    else over.push(piece);
  }
  const x2 =
    beside.left.length > 0 && beside.right.length === 0
      ? W2 - margin - seat.width
      : beside.right.length > 0 && beside.left.length === 0
        ? margin
        : (W2 - seat.width) / 2;
  const map: HeroMap = { k: kDevice, from: { x: device.box.x, y: device.box.y }, to: { x: x2, y: top } };

  // The part of the frame that stands where the phone's body was. A MacBook's
  // base reaches past its lid at both sides, by what its screen is inset there
  // more than at the top.
  const inset2 = getDeviceDescriptor((device.el as DeviceFrameElementProps).deviceType).screen?.paddingPercent;
  const past = inset2 ? (Math.max(0, inset2.left - inset2.top) / 100) * seat.width : 0;
  const body = { x: x2 + past, width: seat.width - past * 2 };

  // A layer sized `kPiece` times the design's, its middle at (cx, cy). A
  // computer brought onto the artboard may have made it smaller already.
  const boxes2: Bounds[] = [];
  const place = (item: Item, cx: number, cy: number) => {
    const box = boxOf(item);
    const now = item.box;
    const k = kPiece * (now.width > 0 ? box.width / now.width : 1);
    ctx.patches.set(item.el.id, uniformPatch(item.el, k, { x: now.x + now.width / 2, y: now.y + now.height / 2 }, { x: cx, y: cy }));
    boxes2.push({ x: cx - (box.width * kPiece) / 2, y: cy - (box.height * kPiece) / 2, width: box.width * kPiece, height: box.height * kPiece });
  };
  ctx.patches.set(device.el.id, uniformPatch(device.el, kDevice, map.from, map.to));
  for (const item of onIt) {
    const box = boxOf(item);
    const u = (box.x + box.width / 2 - was.x) / was.width;
    const v = (box.y + box.height / 2 - was.y) / was.height;
    if (!ctx.drawn.has(item.el.id) || ctx.fitted.has(item.el.id)) {
      // Fitted to the screen or the rim by the frame swap: it is the device's.
      ctx.patches.set(item.el.id, uniformPatch(item.el, kDevice, map.from, map.to));
      continue;
    }
    // Near a corner it keeps its distance from that corner (the rings of a call).
    const cornerX = u < 0.25 ? 0 : u > 0.75 ? 1 : null;
    const cornerY = v < 0.25 ? 0 : v > 0.75 ? 1 : null;
    const byCorner = cornerX !== null && cornerY !== null;
    place(
      item,
      byCorner ? body.x + cornerX * body.width + (u - cornerX) * was.width * kPiece : body.x + u * body.width,
      byCorner ? top + cornerY * seat.height + (v - cornerY) * was.height * kPiece : top + v * seat.height
    );
  }
  for (const piece of over) {
    // Placed by the thread that ties it to the device, where it has one. What
    // only hangs between two such threads closes up a little toward the middle,
    // clear of them.
    const tied = piece.filter((item) => gapBetween(boxOf(item), was) <= 1);
    const box = union((tied.length > 0 ? tied : piece).map(boxOf));
    const middle = box.x + box.width / 2;
    const share = (middle - was.x) / was.width;
    const middle2 = body.x + (tied.length > 0 ? share : 0.5 + (share - 0.5) * 0.72) * body.width;
    for (const item of piece) {
      const at = boxOf(item);
      place(item, middle2 + (at.x + at.width / 2 - middle) * kPiece, top + (at.y + at.height / 2 - was.y) * kPiece);
    }
  }
  const overIt = [...boxes2];

  // The text, from the top, at the same size on every artboard unless it would
  // run into what is over the device.
  const lefts = Math.min(...r.rows.map((row) => row.box.x));
  const rights = Math.max(...r.rows.map((row) => row.box.x + row.box.width));
  const rows = [...r.rows].sort((a, b) => a.box.y - b.box.y);
  const column: Column = { x: 0, width: W2, sourceX: 0, sourceWidth: r.width };
  // The side a row is set against.
  const sideOf = (row: Row) => {
    const alone = aloneIn(row);
    return alone ? flushSide(alone) : rowAnchor(r, row);
  };
  let words: Bounds[] = [];
  for (let attempt = 0; ; attempt += 1) {
    words = [];
    const commits: Array<() => void> = [];
    let bottom = 0;
    let bottomBefore = 0;
    for (const row of rows) {
      const sized = sizeRow(ctx, row, ft, column, 'source');
      const y = Math.max(row.box.y * ft, bottom + Math.min(0, row.box.y - bottomBefore) * ft);
      const text = aloneIn(row);
      const side = sideOf(row);
      const first = sized.texts[0];
      const start = first
        ? first.box.x - (layoutBox(first.item.el).x - row.box.x) * first.fontScale
        : sized.attached[0].patch(0).position.x - (layoutBox(sized.attached[0].item.el).x - row.box.x) * ft;
      const width = text ? first.box.width : row.box.width * (first?.fontScale ?? ft);
      const dx =
        side === 'left'
          ? margin + (row.box.x - lefts) * ft - start
          : side === 'right'
            ? W2 - margin - (rights - row.box.x - row.box.width) * ft - width - start
            : 0;
      const moved: SizedRow = {
        ...sized,
        texts: sized.texts.map((item) => ({ ...item, box: { ...item.box, x: item.box.x + dx } })),
        attached: sized.attached.map((follower) => ({
          item: follower.item,
          patch: (rowTop: number) => {
            const patch = follower.patch(rowTop);
            return { ...patch, position: { x: patch.position.x + dx, y: patch.position.y } };
          },
        })),
      };
      commits.push(() => commitRow(ctx, moved, y));
      const ink = text ? inkWidth(ctx, text, width, first.fontScale) : width;
      const inkX = side === 'left' ? start + dx : side === 'right' ? start + dx + width - ink : start + dx + (width - ink) / 2;
      words.push({ x: inkX, y, width: ink, height: sized.height });
      bottom = y + sized.height;
      bottomBefore = row.box.y + row.box.height;
    }
    const meets = words.some((word) => overIt.some((box) => area(intersect(word, box)) > 0)) || bottom > top;
    if (meets && attempt < 6) {
      ft *= 0.94;
      continue;
    }
    if (bottom > top) return false;
    for (const commit of commits) commit();
    break;
  }
  const textBottom = Math.max(...words.map((word) => word.y + word.height));

  // What hangs at a side, in the room between that edge and the device.
  for (const side of ['left', 'right'] as const) {
    const group = beside[side];
    if (group.length === 0) continue;
    const box = union(group.map(boxOf));
    const size = { width: box.width * kPiece, height: box.height * kPiece };
    const room = side === 'left' ? x2 : W2 - x2 - seat.width;
    const inset = Math.max(W2 * 0.02, (room - size.width) / 2);
    const gx = side === 'left' ? inset : W2 - inset - size.width;
    const low = H2 * 0.945 - size.height;
    let gy = Math.min(top + (box.y - was.y) * kPiece, low);
    const under = words.some((word) => word.x < gx + size.width && word.x + word.width > gx);
    if (under && gy < textBottom + H2 * 0.02) gy = Math.min(low, Math.max(textBottom + H2 * 0.02, wide ? (textBottom + H2 * 0.945 - size.height) / 2 : 0));
    for (const item of group) {
      const at = boxOf(item);
      place(item, gx + (at.x + at.width / 2 - box.x) * kPiece, gy + (at.y + at.height / 2 - box.y) * kPiece);
    }
  }

  placeBands(ctx, map);
  // A picture across the design that the cord runs over (Longcord's torn paper)
  // stays at the cord and out to the edge it is not read from: under the text on
  // a tall artboard, beside it on a wide one.
  const rtl = words.reduce((sum, word) => sum + word.x + word.width / 2 - W2 / 2, 0) > 0;
  for (const picture of picturesOnCords(ctx, false)) {
    const shown = { x: picture.left, width: Math.min(r.width, picture.right) - picture.left };
    const at = top + (picture.y - was.y) * kPiece;
    const lastText = rows[rows.length - 1].box;
    const overlap = Math.max(0, lastText.y + lastText.height - (picture.y - picture.above));
    const ceiling = wide ? H2 * 0.04 : textBottom - overlap * ft;
    const widest = wide
      ? (rtl ? Math.min(...words.map((word) => word.x)) : W2 - Math.max(...words.map((word) => word.x + word.width))) - W2 * 0.02
      : W2;
    const k = Math.min((at - ceiling) / Math.max(1, picture.above), widest / shown.width);
    if (k <= 0) return false;
    const edge = rtl ? shown.x : shown.x + shown.width;
    ctx.patches.set(picture.el.id, uniformPatch(picture.el, k, { x: edge, y: picture.y }, { x: rtl ? 0 : W2, y: at }));
  }
  placeDecor(ctx, r.decor, ft);
  return true;
}

/**
 * Text in a column on one side and the devices on the other, for a screen
 * wider than it is tall. `flipped` puts the devices on the left.
 */
function layoutBeside(ctx: Ctx, ft0: number, flipped: boolean): boolean {
  const { r, W2, H2, sy } = ctx;
  const hero = r.heroBox;
  if (!hero || r.rows.length === 0) return false;
  const rows = [...r.rows].sort((a, b) => a.box.y - b.box.y);
  const { textWidth, heroWidth, textX, heroX } = sideBySide(W2, flipped);
  // A cord runs along the top of the text's column (placeCords).
  const cordRoom = r.cords.length > 0 ? 0.68 : 0.84;
  const column: Column = { x: textX, width: textWidth, sourceX: 0, sourceWidth: r.width, block: union(rows.map((row) => row.box)) };

  let ft = ft0;
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const sized = rows.map((row) => sizeRow(ctx, row, ft, column, 'column'));
    // In a column of its own the text closes up where the devices sat between two rows.
    const gaps = gapsOf(rows, 0).map((value, i) =>
      i === 0 ? 0 : Math.min(gapAfterScaling(ctx, Math.max(0, value), ft), H2 * 0.05)
    );
    const stack = sized.reduce((sum, row, i) => sum + gaps[i] + row.height, 0);
    // Under a cord the column is short, so smaller type goes before another
    // line: "Use your number" stays on one, as in the design.
    const wrapped =
      r.cords.length > 0 &&
      sized.some(({ texts }) => {
        const text = texts.length === 1 ? texts[0] : null;
        if (!text) return false;
        const el = text.item.el as TextElementProps;
        const k = text.fontScale;
        return (
          fitsItsLines(ctx, el) &&
          !fitsItsLines(ctx, {
            ...el,
            scale: 1,
            size: { width: text.box.width, height: text.box.height },
            fontSize: el.fontSize * k,
            ...(typeof el.letterSpacing === 'number' ? { letterSpacing: el.letterSpacing * k } : null),
            ...(typeof el.outlineWidth === 'number' ? { outlineWidth: el.outlineWidth * k } : null),
          })
        );
      });
    if ((stack > H2 * cordRoom || wrapped) && attempt < 5) {
      ft *= 0.88;
      continue;
    }
    let y = (H2 - stack) / 2;
    sized.forEach((row, i) => {
      y += gaps[i];
      commitRow(ctx, row, y);
      y += row.height;
    });

    // The devices: as tall as they were on the board, a little taller, and
    // never wider than their column. The share is the design's, before any
    // frame changed shape.
    const boardBox = { x: 0, y: 0, width: r.width, height: r.height };
    const shownBefore = intersect(ctx.heroBefore ?? hero, boardBox).height;
    const shownNow = intersect(hero, boardBox).height;
    const share = Math.min(0.9, Math.max(0.6, shownBefore / r.height + 0.1));
    const k = Math.max(0.05, Math.min((share * H2) / Math.max(1, shownNow), heroWidth / hero.width));
    const width2 = hero.width * k;
    const height2 = hero.height * k;
    const x2 = heroX + (heroWidth - width2) / 2;
    const hangs = overhang(hero, r.width, r.height);
    let y2: number;
    if (hangs.bottom) y2 = H2 + (hero.y + hero.height - r.height) * k - height2;
    else if (hangs.top) y2 = hero.y * k;
    else y2 = (H2 - height2) / 2;
    let heroMap: HeroMap = { k, from: { x: hero.x, y: hero.y }, to: { x: x2, y: y2 } };
    // The devices come down, smaller if they have to, until the picture behind
    // them shows whole above the cord.
    const pictures = picturesOnCords(ctx, flipped);
    for (const picture of pictures) {
      const top = picture.above * picture.k;
      if (mapY(heroMap, picture.now) >= top) continue;
      const k3 = Math.min(heroMap.k, (H2 * 0.98 - top) / Math.max(1, hero.y + hero.height - picture.now));
      if (k3 < heroMap.k * 0.6) continue;
      heroMap = { k: k3, from: heroMap.from, to: { x: heroX + (heroWidth - hero.width * k3) / 2, y: top - (picture.now - hero.y) * k3 } };
    }
    placeHero(ctx, heroMap);
    placeBands(ctx, heroMap);
    for (const { el, k: size, left, y: at, now, x2: to } of pictures) {
      ctx.patches.set(el.id, uniformPatch(el, size, { x: left, y: at }, { x: to, y: mapY(heroMap, now) }));
    }
    placeDecor(ctx, r.decor, Math.min(ft, sy * 1.2));
    return true;
  }
  return false;
}

/** Keep the template's composition, fitting a replacement frame or picture
 * inside its box. New layers without a box follow the scaled artboard. A layer
 * that looks the same stretched (an unturned rectangle, a picture that covers
 * its box) fills a box of another shape than its own: a colour band across the
 * top of a phone board can then run across a Mac board, which is wider for its
 * height. A box of its own shape scales it as before, corners, strokes and
 * shadow too. */
function layoutTemplate(board: ArtboardState, target: Size, boxes: NonNullable<BoardDeviceSet['templateLayout']>) {
  let patches: Map<string, ElementPatch> | undefined;
  for (const el of board.elements) {
    const box = boxes[el.id];
    if (!box || !hasCanvasBox(el) || ![box.x, box.y, box.width, box.height].every(Number.isFinite)) continue;
    const from = layoutBox(el);
    if (box.width <= 0 || box.height <= 0 || from.width <= 0 || from.height <= 0) continue;
    patches ??= layoutScaled(board, target);
    const kx = box.width / from.width;
    const ky = box.height / from.height;
    if (stretchesCleanly(el) && Math.abs(kx - ky) > 0.005 * Math.max(kx, ky)) {
      patches.set(el.id, stretchPatch(el, box));
      continue;
    }
    const scale = Math.min(kx, ky);
    patches.set(el.id, uniformPatch(el, scale,
      { x: from.x + from.width / 2, y: from.y + from.height / 2 },
      { x: box.x + box.width / 2, y: box.y + box.height / 2 }
    ));
  }
  return patches;
}

/** convertArtboardsToFormat's scaling: one factor, centred. */
function layoutScaled(board: ArtboardState, target: Size): Map<string, ElementPatch> {
  const scaled = scaleElementsToCanvas(board.elements, board.size, target);
  const patches = new Map<string, ElementPatch>();
  board.elements.forEach((el, i) => {
    const next = scaled[i];
    if (el.type === 'text') {
      patches.set(el.id, {
        position: next.position,
        size: next.size,
        scale: el.scale,
        fontScale: (next as TextElementProps).fontSize / Math.max(1e-6, (el as TextElementProps).fontSize),
      });
    } else {
      patches.set(el.id, { position: next.position, size: next.size, scale: next.scale });
    }
  });
  return patches;
}

/**
 * A frame that changed shape keeps hanging off the edges the first one hung off,
 * by the same share of its size: a phone cut off at the bottom becomes an iPad
 * cut off at the bottom. The pictures fitted to its screen move with it.
 */
function keepEdges(elements: ArtboardElement[], before: ArtboardElement, refitted: Set<string>, size: Size): ArtboardElement[] {
  const device = elements.find((el) => el.id === before.id);
  if (!device) return elements;
  const was = elementVisualBounds(before);
  const now = elementVisualBounds(device);
  const hangs = overhang(was, size.width, size.height);
  let dx = 0;
  let dy = 0;
  if (hangs.bottom && !hangs.top) {
    dy = size.height + ((was.y + was.height - size.height) / was.height) * now.height - (now.y + now.height);
  } else if (hangs.top && !hangs.bottom) {
    dy = (was.y / was.height) * now.height - now.y;
  }
  if (hangs.right && !hangs.left) {
    dx = size.width + ((was.x + was.width - size.width) / was.width) * now.width - (now.x + now.width);
  } else if (hangs.left && !hangs.right) {
    dx = (was.x / was.width) * now.width - now.x;
  }
  if (!dx && !dy) return elements;
  return elements.map((el) =>
    el.id === before.id || refitted.has(el.id)
      ? { ...el, position: { x: el.position.x + dx, y: el.position.y + dy } }
      : el
  );
}

/** What `board` reads as text rows, with their graphics and what each text carries. */
function textRowsOf(board: ArtboardState): Set<string> {
  const items = readBoard(board).rows.flatMap((row) => [...row.texts, ...row.graphics, ...[...row.attached.values()].flat()]);
  return new Set(items.map((item) => item.el.id));
}

/**
 * What rides on a frame in the design: a layer at least a quarter on it, or
 * grouped with it. Pictures the swap fitted to the new screen are not riders,
 * they are the frame's own. Two kinds of layer never ride:
 * - what the design reads as a text row (`rows`), which the layouts set
 *   again. A tilted phone's box reaches over the headline beside it, and
 *   carried with the frame, Stockio's "Invest" left the artboard.
 * - a card under the frame that also holds text away from it, like CVCraft's
 *   white card under the phone and the headline. Carried with a MacBook, it
 *   hung off the artboard. A background that covers the artboard (Somnia's
 *   sky, Clacksum's grid) is no such card and rides as before: left behind,
 *   no layout fitted and the artboard was only shrunk.
 * A card whose own shape rides (cardBase) rides whole: Voxlark's voice card
 * reaches past both sides of the phone, and its play button and heart, off
 * the phone, were left behind when the card moved.
 * Nor does what sits on a strip of its own group drawn over the frame, which
 * the frame does not carry: Tanzy's label on the cream panel over the phone's
 * foot. Carried with a MacBook, it landed on the MacBook's base.
 */
function ridersOf(
  elements: ArtboardElement[],
  frame: ArtboardElement,
  refitted: Set<string>,
  rows: ReadonlySet<string>,
  size: Size,
  cords: ReadonlySet<string>
): Set<string> {
  const seat = elementVisualBounds(frame);
  const artboard: Bounds = { x: 0, y: 0, width: size.width, height: size.height };
  const riders = new Set<string>();
  const wordsOff = elements.filter(
    (el) => el.type === 'text' && !el.hidden && hasCanvasBox(el) && coveredBy(elementVisualBounds(el), seat) < 0.25
  );
  // The strip test is readBoard's band: across the artboard, not covering it.
  // `frame` is the frame before the swap, so it is found by id.
  const frameAt = elements.findIndex((el) => el.id === frame.id);
  const strips = elements.filter((el, i) => {
    if (i <= frameAt || el.type === 'text' || isDevice(el) || !hasCanvasBox(el)) return false;
    if (!!frame.groupId && el.groupId === frame.groupId) return false;
    const box = elementVisualBounds(el);
    const inside = intersect(box, artboard);
    return (
      inside.width >= size.width * 0.92 &&
      inside.height < size.height * 0.8 &&
      area(inside) < area(artboard) * 0.8 &&
      coveredBy(box, seat) < 0.25
    );
  });
  const onStrip = (el: ArtboardElement, box: Bounds) =>
    !!el.groupId &&
    strips.some((strip) => strip.id !== el.id && strip.groupId === el.groupId && coveredBy(box, elementVisualBounds(strip)) >= 0.5);
  for (const el of elements) {
    if (el.id === frame.id || refitted.has(el.id) || rows.has(el.id) || !hasCanvasBox(el) || isDevice(el)) continue;
    // A cord is drawn again through what hangs on it (placeCords).
    if (cords.has(el.id)) continue;
    const box = elementVisualBounds(el);
    const under = coveredBy(seat, box) >= 0.9 && area(intersect(box, artboard)) < area(artboard) * 0.8;
    if (under && wordsOff.some((word) => coveredBy(elementVisualBounds(word), box) >= 0.9)) continue;
    if (onStrip(el, box)) continue;
    if (coveredBy(box, seat) >= 0.25 || (!!frame.groupId && el.groupId === frame.groupId)) riders.add(el.id);
  }
  const groups = new Map<string, ArtboardElement[]>();
  for (const el of elements) {
    if (!el.groupId || el.groupId === frame.groupId || !hasCanvasBox(el) || isDevice(el)) continue;
    groups.set(el.groupId, [...(groups.get(el.groupId) ?? []), el]);
  }
  for (const members of groups.values()) {
    const base = cardBase(members, members.map(elementVisualBounds));
    if (!base || !riders.has(base.id)) continue;
    for (const el of members) if (!refitted.has(el.id) && !rows.has(el.id)) riders.add(el.id);
  }
  return riders;
}

/**
 * The shape or picture a group of layers is a card on: one that covers half
 * the group's box or more, in a group that holds words. A group of stickers
 * scattered round a phone has none, and nor has a flight path drawn through
 * flags (Roamo), whose box covers them all.
 */
function cardBase(members: ArtboardElement[], boxes: Bounds[]): ArtboardElement | undefined {
  if (!members.some((el) => el.type === 'text')) return undefined;
  const whole = union(boxes);
  return members.find((el, i) => el.type !== 'text' && area(intersect(boxes[i], whole)) >= area(whole) * 0.5);
}

/** How far a box moves to keep its middle at the same share of a frame that went from `from` to `to`. */
function shareShift(from: Bounds, to: Bounds, box: Bounds): { x: number; y: number } {
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  return {
    x: to.x + ((cx - from.x) / from.width) * to.width - cx,
    y: to.y + ((cy - from.y) / from.height) * to.height - cy,
  };
}

/**
 * The riders drawn over a frame, each to the box of the piece it moves with
 * when the frame goes to `to` (followFrame). A grouped card (cardBase) is one
 * piece; a group of stickers scattered round the frame is not, and moved as
 * one, Repwell's flying food took the tomato off the artboard. A layer at
 * least a quarter on a shape or a picture is in that one's piece, which keeps
 * a badge on a card's edge with the card (Lavish's "Recognized"), unless the
 * shape is bigger than the frame or a band across the artboard: Breathora's
 * caption went with a full-width fade and hung off the bottom.
 *
 * Two pieces with words that the move would push into each other keep their
 * places relative to each other, as drawn, while together they fit on the new
 * frame. A MacBook in a phone's place is about half its height, and
 * Snugmallow's streak card came down over the words of the mood card above
 * it. Kept together past that size, Repwell's cards ran off the artboard.
 */
function piecesOver(
  elements: ArtboardElement[],
  frame: ArtboardElement,
  riders: ReadonlySet<string>,
  size: Size,
  to: Bounds
): Map<string, Bounds> {
  const from = elementVisualBounds(frame);
  const frameAt = elements.findIndex((el) => el.id === frame.id);
  const over = elements.filter((el, i) => i > frameAt && riders.has(el.id));
  const boxes = new Map(over.map((el) => [el.id, elementVisualBounds(el)]));
  const parent = new Map(over.map((el) => [el.id, el.id]));
  const root = (id: string): string => {
    let at = id;
    while (parent.get(at) !== at) at = parent.get(at)!;
    return at;
  };
  const join = (a: string, b: string) => parent.set(root(a), root(b));
  const groups = new Map<string, ArtboardElement[]>();
  for (const el of over) {
    if (el.groupId && el.groupId !== frame.groupId) groups.set(el.groupId, [...(groups.get(el.groupId) ?? []), el]);
  }
  for (const members of groups.values()) {
    if (cardBase(members, members.map((el) => boxes.get(el.id)!))) for (const el of members) join(el.id, members[0].id);
  }
  const frameArea = area(from);
  for (const base of over) {
    const under = boxes.get(base.id)!;
    if (base.type === 'text' || under.width >= size.width * 0.92 || area(under) > frameArea) continue;
    for (const el of over) {
      if (el !== base && coveredBy(boxes.get(el.id)!, under) >= 0.25) join(el.id, base.id);
    }
  }
  const piecesNow = () => {
    const pieces = new Map<string, ArtboardElement[]>();
    for (const el of over) pieces.set(root(el.id), [...(pieces.get(root(el.id)) ?? []), el]);
    return [...pieces].map(([id, members]) => ({
      id,
      box: union(members.map((el) => boxes.get(el.id)!)),
      words: members.some((el) => el.type === 'text'),
    }));
  };
  const moved = (box: Bounds): Bounds => {
    const d = shareShift(from, to, box);
    return { ...box, x: box.x + d.x, y: box.y + d.y };
  };
  const shared = (a: Bounds, b: Bounds) => area(intersect(a, b)) / Math.max(1, Math.min(area(a), area(b)));
  for (let pass = 0; pass < over.length; pass += 1) {
    const list = piecesNow();
    let merged = false;
    for (let i = 0; i < list.length; i += 1) {
      for (let j = i + 1; j < list.length; j += 1) {
        const [a, b] = [list[i], list[j]];
        if (!a.words || !b.words) continue;
        const both = union([a.box, b.box]);
        if (both.width > to.width || both.height > to.height) continue;
        if (shared(moved(a.box), moved(b.box)) <= shared(a.box, b.box) + 0.05) continue;
        join(a.id, b.id);
        merged = true;
      }
    }
    if (!merged) break;
  }
  const pieces = new Map(piecesNow().map((piece) => [piece.id, piece.box]));
  return new Map(over.map((el) => [el.id, pieces.get(root(el.id))!]));
}

/**
 * After a frame changed shape (a phone became an iPad), its riders (ridersOf)
 * keep their place on the frame, as a share of the frame's width and height: a
 * badge on a phone's top corner goes to the iPad's top corner. Sizes stay.
 * What is drawn over the frame moves in pieces (piecesOver), each by its
 * middle, so a card keeps its words. Moved one by one, each by its own middle,
 * Calora's "562" ran into "kcal left" under it.
 */
function followFrame(
  elements: ArtboardElement[],
  before: ArtboardElement,
  riders: ReadonlySet<string>,
  size: Size
): ArtboardElement[] {
  const after = elements.find((el) => el.id === before.id);
  if (!after) return elements;
  const from = elementVisualBounds(before);
  const to = elementVisualBounds(after);
  if (from.width <= 0 || from.height <= 0) return elements;
  const pieceOf = piecesOver(elements, before, riders, size, to);
  return elements.map((el) => {
    if (!riders.has(el.id)) return el;
    const d = shareShift(from, to, pieceOf.get(el.id) ?? elementVisualBounds(el));
    return { ...el, position: { x: el.position.x + d.x, y: el.position.y + d.y } };
  });
}

/**
 * On an artboard with a cord, the picture round a frame that changed shape goes
 * with it as one: `picture` is every layer of it, `frame` the device as
 * drawn. Up and down, all of it keeps its distance from the frame's top edge, so
 * the cord hangs as the design has it. Across, what is over the frame keeps its
 * share of the width (the knots spread with a wider frame), and what is beside
 * it keeps its distance from that side. Moved layer by layer (followFrame), the
 * knots followed the frame, the mascot on the same cord did not, and the cord
 * zigzagged between them.
 */
function followOnCord(
  elements: ArtboardElement[],
  frame: ArtboardElement,
  picture: ReadonlyMap<string, ArtboardElement>
): ArtboardElement[] {
  const after = elements.find((el) => el.id === frame.id);
  if (!after) return elements;
  const from = elementVisualBounds(frame);
  const to = elementVisualBounds(after);
  if (from.width <= 0 || from.height <= 0) return elements;
  return elements.map((el) => {
    const was = picture.get(el.id);
    if (!was) return el;
    const box = elementVisualBounds(was);
    const cx = box.x + box.width / 2;
    const dx =
      cx < from.x
        ? to.x - from.x
        : cx > from.x + from.width
          ? to.x + to.width - (from.x + from.width)
          : to.x + ((cx - from.x) / from.width) * to.width - cx;
    return { ...el, position: { x: was.position.x + dx, y: was.position.y + to.y - from.y } };
  });
}

/**
 * A frame that became a computer never runs off the bottom of the artboard: a
 * MacBook cut off there loses the keyboard under its screen, and an iMac its
 * stand, which is what makes either read as a Mac. So a computer that runs off
 * the bottom is made smaller, the same shape, its top where it was (or at the
 * top edge, when it ran off that too), until its base sits on the bottom edge.
 * The layouts size it up again to show as much as the phone showed.
 *
 * The picture it is part of is made smaller with it, as one piece: the layers
 * of the hero that touch it, directly or through each other, and what
 * continues onto the next artboard with it (what rode the phone there, its
 * screen, and what is grouped with it). Each
 * layer keeps its place in the picture and takes k times its size, and a
 * text's type shrinks with its box (planBoard multiplies the patch's fontScale
 * by `shrink`, since a layout scales type from the design's own size). Made
 * smaller with only what sat on the phone, the computer broke its picture up:
 * the other layers kept their size and were run into. Blogio's caption, read
 * as on the turned phone, was carried down under the phone beside it, and
 * Zeeb's rating ended up on the laurel that went with the MacBook. A picture
 * apart from it is left: made smaller with the whole hero, the phone hanging
 * from the top of Droply's artboard was pulled down across the headline
 * between the two.
 *
 * One that runs off the top keeps hanging from it as the phone did, keyboard
 * or stand in view: made smaller to fit the part of a phone that peeked in from
 * the top, it came out the size of an icon. One that rises out of a ground the
 * design drew over the phone's foot is left too (standsOnGround). Off a side
 * edge nothing changes: the layouts already keep a frame that changed kind on
 * its side only when the design hung the phone there.
 *
 * Words of the picture that the design kept above the bottom edge (`drawn`),
 * and the cards of their group they sit on, come back onto the artboard with
 * it, though they hang below the base: cards kept as drawn over a frame half
 * as tall can reach past it (piecesOver). Brought back by the base alone,
 * Kelpwell's next dose card, under the chart card, still ran 22 px off the
 * bottom. Only words and their cards: brought back with every layer of the
 * picture, the MacBook was made a third smaller for a backdrop drawn down to
 * the bottom edge (Traceberry's rays, Clacksum's grid).
 *
 * Returns the layers moved, and how much smaller each became.
 */
function computersOnArtboard(
  read: Reading,
  swapped: SwappedFrames,
  size: Size,
  drawn: ReadonlyMap<string, Bounds>
): { moved: Map<string, ArtboardElement>; shrink: Map<string, number> } {
  const moved = new Map<string, ArtboardElement>();
  const shrink = new Map<string, number>();
  const byId = new Map(swapped.elements.map((el) => [el.id, el]));
  const now = (id: string) => moved.get(id) ?? byId.get(id);
  const hero = read.hero.map((item) => item.el.id);
  const crossing = read.crossing.map((item) => item.el.id);
  // The hero layers that touch the frame, directly or through each other, as read.
  const boxes = new Map(read.hero.map((item) => [item.el.id, item.box]));
  const pictureOf = (id: string): string[] => {
    const picture = new Set([id]);
    const queue = [id];
    while (queue.length > 0) {
      const at = boxes.get(queue.pop()!)!;
      for (const other of hero) {
        if (picture.has(other) || area(intersect(at, boxes.get(other)!)) <= 0) continue;
        picture.add(other);
        queue.push(other);
      }
    }
    return [...picture];
  };
  for (const [id, deviceType] of swapped.frames) {
    if (getDeviceDescriptor(deviceType).category !== 'desktop' || swapped.grounded.has(id)) continue;
    // What continues onto the next artboard with it: what rode on it, its
    // screen, and what is grouped with it there.
    const carried = swapped.carried.get(id);
    const withIt = crossing.filter((other) => other === id || carried?.has(other) || read.riding.get(other)?.el.id === id);
    // Each layer once: a gesture is in the hero and among what crosses at once
    // (readBoard puts every gesture in the hero), and listed twice it shrank twice.
    const group = new Set(boxes.has(id) ? [...pictureOf(id), ...withIt] : withIt);
    const device = now(id);
    if (!device || group.size === 0) continue;
    const box = elementVisualBounds(device);
    const bottom = box.y + box.height;
    // Only a base that runs off the bottom edge is brought back onto the artboard.
    if (bottom <= size.height + 0.5) continue;
    // Its top stays where it is, or comes down to the top edge if it ran off
    // that too: hanging from the top alone, the layouts would pin it there.
    const top = Math.max(0, box.y);
    const height2 = Math.min(size.height, bottom) - top;
    if (height2 < 1) continue;
    let k = Math.min(1, height2 / box.height);
    const words = [...group].filter((member) => now(member)?.type === 'text' && drawn.has(member));
    const seat = drawn.get(id);
    for (const member of group) {
      const was = drawn.get(member);
      const el = now(member);
      // Drawn down to the bottom edge, it runs on past it by design.
      if (!was || !el || was.y + was.height > size.height - 1) continue;
      // Words, or a card that words of its own group sit on: not a backdrop
      // bigger than the frame as drawn, nor a band across the artboard.
      const card =
        el.type !== 'text' &&
        !!el.groupId &&
        was.width < size.width * 0.92 &&
        (!seat || area(was) <= area(seat)) &&
        words.some((word) => now(word)?.groupId === el.groupId && coveredBy(drawn.get(word)!, was) >= 0.5);
      if (el.type !== 'text' && !card) continue;
      const at = elementVisualBounds(el);
      // Each layer keeps its place in the picture, measured from the frame's top.
      const reach = at.y + at.height - box.y;
      if (at.y + at.height > size.height + 0.5 && reach > 0) k = Math.min(k, (size.height - top) / reach);
    }
    if (k > 0.999) continue;
    const origin = { x: box.x + (box.width * (1 - k)) / 2, y: top };
    for (const member of group) {
      const el = now(member);
      if (!el) continue;
      const scale = el.scale || 1;
      const cx = origin.x + (el.position.x + (el.size.width * scale) / 2 - box.x) * k;
      const cy = origin.y + (el.position.y + (el.size.height * scale) / 2 - box.y) * k;
      const sized = { width: el.size.width * k, height: el.size.height * k };
      moved.set(member, { ...el, size: sized, position: { x: cx - (sized.width * scale) / 2, y: cy - (sized.height * scale) / 2 } });
      shrink.set(member, (shrink.get(member) ?? 1) * k);
    }
  }
  return { moved, shrink };
}

/**
 * Whether the design hides the frame's foot behind a ground of its own: a
 * shape or picture in the frame's group, drawn over it, at least as wide as
 * the part of the frame on the artboard, from inside the frame down to the
 * bottom edge. The phone rises out of it, and a computer in its place does the
 * same, its base hidden by design, so computersOnArtboard leaves it. Made smaller,
 * it took the ground line and the footnote on the ground up onto its screen.
 */
function standsOnGround(elements: ArtboardElement[], frame: ArtboardElement, size: Size): boolean {
  if (!frame.groupId) return false;
  const box = elementVisualBounds(frame);
  if (box.y + box.height <= size.height + 0.5) return false;
  const left = Math.max(0, box.x);
  const right = Math.min(size.width, box.x + box.width);
  const index = elements.indexOf(frame);
  return elements.some((el, i) => {
    if (i <= index || el.groupId !== frame.groupId || el.type === 'text' || isDevice(el) || el.hidden || !hasCanvasBox(el)) return false;
    const ground = elementVisualBounds(el);
    return (
      ground.x <= left + 1 &&
      ground.x + ground.width >= right - 1 &&
      ground.y + ground.height >= size.height - 1 &&
      ground.y > box.y &&
      ground.y < size.height
    );
  });
}

/** The layout a board gets when nobody picked one. */
export function automaticLayout(board: ArtboardState, target: Size): DeviceLayout {
  const reading = readBoard(board);
  return pickLayout(reading, target);
}

/** True when the two sizes have the same shape, within 3%: the design only needs scaling. */
export function sameShape(a: Size, b: Size): boolean {
  return Math.abs(Math.log((a.width / a.height) / (b.width / b.height))) < 0.03;
}

function pickLayout(reading: Reading, target: Size): DeviceLayout {
  if (sameShape({ width: reading.width, height: reading.height }, target)) return 'scaled';
  const wide = target.width / target.height >= 1.15;
  if (!wide || !reading.heroBox || reading.rows.length === 0) return 'stacked';
  const side = reading.rows.find((row) => row.place === 'left' || row.place === 'right');
  if (side) return side.place === 'right' ? 'beside-flipped' : 'beside';
  const hero = reading.heroBox;
  return hero.width / hero.height <= 1.2 ? 'beside' : 'stacked';
}

/** The layouts that make sense for this board on this screen, best first. */
export function layoutsFor(board: ArtboardState, target: Size): DeviceLayout[] {
  const reading = readBoard(board);
  const auto = pickLayout(reading, target);
  const list: DeviceLayout[] = [auto];
  const canSide = !!reading.heroBox && reading.rows.length > 0;
  for (const layout of ['stacked', 'beside', 'beside-flipped', 'scaled'] as DeviceLayout[]) {
    if (list.includes(layout)) continue;
    if ((layout === 'beside' || layout === 'beside-flipped') && !canSide) continue;
    list.push(layout);
  }
  return list;
}

/** The board's layers once its frames are swapped, and what the swap fitted to them. */
interface SwappedFrames {
  elements: ArtboardElement[];
  frames: Map<string, DeviceType>;
  overlayRadii: Map<string, number>;
  overlayCorners: Map<string, Partial<Record<CornerKey, number>>>;
  fittedToFrame: Set<string>;
  leftOut: Set<string>;
  /** A frame became another kind of device, with another box. */
  reshaped: boolean;
  /** What rode on each frame (ridersOf) and what the swap fitted to it, by the frame's id. */
  carried: Map<string, Set<string>>;
  /** Frames that rise out of a ground the design drew over the phone's foot (standsOnGround). */
  grounded: Set<string>;
  /** What the design reads as text rows, with their graphics: no frame carries them (ridersOf). */
  rows: Set<string>;
}

/** What a frame swap tells the reading of the board it swapped (readBoard). */
export interface SwapNotes {
  /**
   * Riders the swap carried off the artboard. They rode on the frame in the
   * design, so they are the frame's, not layers parked off the artboard.
   */
  carriedOff: ReadonlySet<string>;
  /** What the design reads as text rows. Each stays a row, whatever the new frame covers. */
  rows: ReadonlySet<string>;
  /** Each layer's box in the design as drawn, before any frame was swapped. */
  drawn: ReadonlyMap<string, Bounds>;
}

/**
 * Swaps the frames in the design's own space, so the hero is measured with
 * them. A computer keeps hanging off the edges the phone hung off: planBoard
 * reads the board that way, and only then brings it onto the artboard
 * (computersOnArtboard).
 */
function swapFrames(board: ArtboardState, wanted: Map<string, DeviceType> | undefined): SwappedFrames {
  // Read off the design, once, when the first frame is swapped.
  let rows: Set<string> | undefined;
  let elements = board.elements;
  const frames = new Map<string, DeviceType>();
  const overlayRadii = new Map<string, number>();
  const overlayCorners = new Map<string, Partial<Record<CornerKey, number>>>();
  const fittedToFrame = new Set<string>();
  const leftOut = new Set<string>();
  // A frame that became another kind of device has another box. One that
  // became another phone has the one it had.
  let reshaped = false;
  const carried = new Map<string, Set<string>>();
  const grounded = new Set<string>();
  const cords = new Set(wanted?.size ? cordsOf(board.elements, board.size, elementVisualBounds).keys() : []);
  // The picture round the one device a cord holds. Off its screen: what is on
  // the screen follows the frame like anything else.
  const onCord = new Map<string, ArtboardElement>();
  const only = board.elements.filter((el) => isDevice(el) && !el.hidden);
  if (cords.size > 0 && only.length === 1) {
    const seat = elementVisualBounds(only[0]);
    for (const { el, box } of readBoard(board).hero) {
      if (el.id !== only[0].id && coveredBy(box, seat) < 0.5) onCord.set(el.id, el);
    }
  }
  for (const [id, deviceType] of wanted ?? []) {
    const before = elements.find((el) => el.id === id);
    const swapped = swapDeviceInElements(elements, id, deviceType, { shadowPictures: false });
    if (!before || !swapped) continue;
    const after = swapped.find((el) => el.id === id);
    if (after && (after.size.width !== before.size.width || after.size.height !== before.size.height)) reshaped = true;
    // Read off the frame's own box, before anything moves.
    if (before.type === 'device') {
      for (const gone of layersLeftBehind(elements, before, deviceType)) leftOut.add(gone);
    }
    // What the swap fitted to the new frame: a picture on its screen, a rim
    // round it. Their corners changed with the fit.
    const refitted = new Set<string>();
    swapped.forEach((el, i) => {
      const was = elements[i];
      if (el === was || el.id === id) return;
      // A rim round a phone that became another phone keeps its box and only
      // takes the new corner. It is read and placed as it always was.
      const sameBox =
        el.position.x === was.position.x &&
        el.position.y === was.position.y &&
        el.size.width === was.size.width &&
        el.size.height === was.size.height;
      if (!sameBox) {
        refitted.add(el.id);
        fittedToFrame.add(el.id);
      }
      const fitted = el as unknown as Record<string, unknown>;
      if (typeof fitted.borderRadius === 'number') overlayRadii.set(el.id, fitted.borderRadius);
      const corners: Partial<Record<CornerKey, number>> = {};
      for (const key of CORNER_KEYS) {
        const value = fitted[key];
        if (typeof value === 'number') corners[key] = value;
      }
      if (Object.keys(corners).length > 0) overlayCorners.set(el.id, corners);
    });
    rows ??= textRowsOf(board);
    const riders = ridersOf(swapped, before, refitted, rows, board.size, cords);
    carried.set(id, new Set([...riders, ...refitted]));
    if (standsOnGround(elements, before, board.size)) grounded.add(id);
    elements = followFrame(keepEdges(swapped, before, refitted, board.size), before, riders, board.size);
    if (reshaped && onCord.size > 0) {
      const picture = new Map([...onCord].filter(([member]) => !refitted.has(member)));
      elements = followOnCord(elements, before, picture);
      // Moved with the frame, so the frame's wherever that takes it: a MacBook
      // is wider than the artboard and pushes the main phone past its side.
      for (const member of picture.keys()) carried.get(id)!.add(member);
    }
    frames.set(id, deviceType);
  }
  // What was made for the phone and cannot be made to fit what it became (the
  // hand that held it) is not part of the tablet's or the Mac's picture: the
  // layout is worked out without it, so the frame is sized and placed as what
  // it now is, alone.
  if (leftOut.size > 0) elements = elements.filter((el) => !leftOut.has(el.id));
  return {
    elements,
    frames,
    overlayRadii,
    overlayCorners,
    fittedToFrame,
    leftOut,
    reshaped,
    carried,
    grounded,
    rows: rows ?? new Set<string>(),
  };
}

/**
 * `read` with its hero, and what continues onto the next artboard, at the boxes
 * `moved` gives them: the board as read before a computer was made smaller,
 * with the picture it is part of at its new size (computersOnArtboard).
 */
function withFittedHero(read: Reading, moved: ReadonlyMap<string, ArtboardElement>): Reading {
  const take = (item: Item): Item => {
    const el = moved.get(item.el.id);
    return el ? { el, box: elementVisualBounds(el) } : item;
  };
  const hero = read.hero.map(take);
  const crossing = read.crossing.map(take);
  const now = new Map([...hero, ...crossing].map((item) => [item.el.id, item]));
  const riding = new Map([...read.riding].map(([id, carrier]) => [id, now.get(carrier.el.id) ?? carrier]));
  const heroBox = hero.length > 0 ? union(hero.map((item) => item.box)) : null;
  return { ...read, hero, heroBox, crossing, riding };
}

/**
 * Works out where every element of `board` goes on a `target` sized artboard.
 * `frames` swaps device frames first (element id to the new device), so the
 * layout is worked out for the frames the artboard will show.
 */
export function planBoard(
  board: ArtboardState,
  target: Size,
  layout: DeviceLayout | 'auto',
  options: { measure?: TextMeasure | null; frames?: Map<string, DeviceType>; templateLayout?: BoardDeviceSet['templateLayout'] } = {}
): BoardPlan {
  const swapped = swapFrames(board, options.frames);
  const { frames, fittedToFrame, leftOut, reshaped } = swapped;
  let { elements, overlayRadii, overlayCorners } = swapped;
  // The board as read: the frames swapped as they hung. The automatic layout
  // is picked from it, and a layout is judged against it (looksRight).
  const asRead: ArtboardState = elements === board.elements ? board : { ...board, elements };
  // A rider that was on the artboard in the design and that the swap carried
  // off it (a MacBook wider than the artboard, in the phone's seat) is the
  // frame's. Read as parked off the artboard, Calora's chip cards stayed off.
  // So is a picture the design showed at least half of and the swap parked off
  // the artboard: Kelpwell's otter leans in over the phone's top corner from
  // past the left edge, went with that corner of the MacBook to past the edge,
  // and was read as showing nothing there and left out of every rebuilt layout,
  // as were Calora's plant and Dingly's trees. A glow or another shape stays
  // parked: brought along, Lavish's background glow made the MacBook smaller.
  const carriedOff = new Set<string>();
  const boardBox: Bounds = { x: 0, y: 0, width: board.size.width, height: board.size.height };
  const designed = new Map(board.elements.map((el) => [el.id, el]));
  const now = new Map(elements.map((el) => [el.id, el]));
  for (const riders of swapped.carried.values()) {
    for (const id of riders) {
      const was = designed.get(id);
      const is = now.get(id);
      if (fittedToFrame.has(id) || !was || !is || !hasCanvasBox(was)) continue;
      const shownBefore = coveredBy(elementVisualBounds(was), boardBox);
      const shownAfter = coveredBy(elementVisualBounds(is), boardBox);
      // 0.05: what readBoard takes for parked off the artboard.
      if ((shownBefore >= 0.9 && shownAfter < 0.9) || (was.type === 'image' && shownBefore >= 0.5 && shownAfter < 0.05)) carriedOff.add(id);
    }
  }
  const drawn = new Map(board.elements.filter(hasCanvasBox).map((el) => [el.id, elementVisualBounds(el)]));
  const pickFrom = readBoard(asRead, fittedToFrame, { carriedOff, rows: swapped.rows, drawn });
  // A computer brought onto the artboard changes how big its picture is, not
  // how the board reads: only the hero and what crosses to the next artboard
  // take their new boxes. Read off the smaller boxes, the text beside the
  // devices could be stacked over them, two rows swapped places, and a glow
  // was taken for the picture the board is about.
  const lifted = computersOnArtboard(pickFrom, swapped, board.size, drawn);
  let reading = pickFrom;
  if (lifted.moved.size > 0) {
    reading = withFittedHero(pickFrom, lifted.moved);
    elements = elements.map((el) => lifted.moved.get(el.id) ?? el);
    // A corner shrinks with its screen.
    const smaller = <T,>(values: Map<string, T>, times: (value: T, k: number) => T) =>
      new Map([...values].map(([id, value]) => [id, lifted.shrink.has(id) ? times(value, lifted.shrink.get(id)!) : value]));
    overlayRadii = smaller(overlayRadii, (radius, k) => radius * k);
    overlayCorners = smaller(overlayCorners, (corners, k) =>
      Object.fromEntries(Object.entries(corners).map(([key, value]) => [key, (value as number) * k]))
    );
  }
  const swappedBoard: ArtboardState = elements === board.elements ? board : { ...board, elements };
  const automatic = layout === 'auto' || layout === 'template';
  const chosen = automatic ? pickLayout(pickFrom, target) : layout;
  const sx = target.width / board.size.width;
  const sy = target.height / board.size.height;
  const ft = Math.sqrt(sx * sy);
  const original = new Map(board.elements.map((el) => [el.id, el]));
  const before = reading.hero
    .map((item) => original.get(item.el.id))
    .filter((el): el is ArtboardElement => !!el)
    .map(elementVisualBounds);
  const devicesBefore = reading.hero
    .filter((item) => isDevice(item.el))
    .map((item) => original.get(item.el.id))
    .filter((el): el is ArtboardElement => !!el)
    .map(elementVisualBounds);
  const ctx: Ctx = {
    r: reading,
    heroBefore: before.length > 0 ? union(before) : null,
    heroRead: pickFrom.heroBox,
    framesBefore: reshaped && devicesBefore.length > 0 ? union(devicesBefore) : null,
    W2: target.width,
    H2: target.height,
    sx,
    sy,
    measure: options.measure ?? null,
    patches: new Map(),
    drawn,
    panels: panelsOf(board, reading, drawn),
    fitted: fittedToFrame,
  };

  // A layout someone picked is tried alone. The automatic one is the best
  // guess first, then every other rebuilt layout, and only when none of them
  // fits is the artboard shrunk to fit.
  const tries: DeviceLayout[] =
    automatic
      ? [chosen, ...(['stacked', 'beside', 'beside-flipped'] as DeviceLayout[]).filter((other) => other !== chosen)]
      : [chosen];
  if (automatic && options.templateLayout) tries.unshift('template');
  const canSide = !!reading.heroBox && reading.rows.length > 0;
  let used: DeviceLayout = 'scaled';
  for (const attempt of tries) {
    if (attempt === 'scaled') break;
    if (attempt === 'template') {
      const patches = options.templateLayout && layoutTemplate(swappedBoard, target, options.templateLayout);
      if (!patches) continue;
      ctx.patches = patches;
      used = attempt;
      break;
    }
    if ((attempt === 'beside' || attempt === 'beside-flipped') && !canSide) continue;
    const ways =
      attempt === 'stacked'
        ? [() => layoutOnCord(ctx), () => layoutStacked(ctx, ft)]
        : [() => layoutBeside(ctx, ft, attempt === 'beside-flipped')];
    const fits = ways.some((way) => {
      ctx.patches = new Map();
      if (!way()) return false;
      placeBackdrops(ctx);
      placeCrossing(ctx);
      placeCords(ctx, attempt);
      wrapPanels(ctx);
      return looksRight(asRead, pickFrom, ctx);
    });
    if (fits) {
      used = attempt;
      break;
    }
  }
  if (used === 'scaled') {
    ctx.patches = layoutScaled(swappedBoard, target);
    // An artboard of another shape has room left beside the design, a few
    // pixels of it between two iPhones.
    placeCords(ctx, 'scaled');
  }

  // The frame and its fitted overlays go into the patches too.
  for (const [id, deviceType] of frames) {
    const patch = ctx.patches.get(id);
    if (patch) patch.deviceType = deviceType;
  }
  for (const [id, radius] of overlayRadii) {
    const patch = ctx.patches.get(id);
    if (patch) patch.borderRadius = radius;
  }
  for (const [id, corners] of overlayCorners) {
    const patch = ctx.patches.get(id);
    if (patch) patch.corners = corners;
  }
  // A text made smaller with its computer came into the layout with a box k
  // times as big; its type, scaled by the patch from the design's own size,
  // shrinks by the same k.
  for (const [id, k] of lifted.shrink) {
    const patch = ctx.patches.get(id);
    if (patch?.fontScale !== undefined) patch.fontScale *= k;
  }
  // Fell back: shrunk to fit because no rebuilt layout that was tried fits.
  return {
    layout: used,
    fellBack: used === 'scaled' && chosen !== 'scaled',
    size: { ...target },
    patches: ctx.patches,
    frames,
    leftOut,
  };
}

/**
 * The checks a rebuilt layout has to pass, or the board falls back to the
 * scaled one: text that showed whole still does, anything else that showed
 * whole still mostly shows, and no text runs into the devices further than
 * it did in the design.
 *
 * `board` and `read` are the design as read, before a computer was brought
 * onto the artboard (computersOnArtboard). Judged after it, a caption the
 * smaller picture had moved half off the artboard no longer counted as
 * showing whole, and a stacked layout that cut it off passed.
 */
function looksRight(board: ArtboardState, read: Reading, ctx: Ctx): boolean {
  const before: Bounds = { x: 0, y: 0, width: read.width, height: read.height };
  const frame: Bounds = { x: -2, y: -2, width: ctx.W2 + 4, height: ctx.H2 + 4 };
  const after = new Map<string, Bounds>();
  for (const el of board.elements) {
    const patch = ctx.patches.get(el.id);
    // A hidden layer cannot be cut off, so it turns no layout down.
    if (!patch || !hasCanvasBox(el) || el.hidden) continue;
    const moved = {
      ...el,
      position: patch.position,
      size: patch.size,
      scale: patch.scale ?? el.scale,
    } as ArtboardElement;
    const box = elementVisualBounds(moved);
    after.set(el.id, box);
    const was = coveredBy(elementVisualBounds(el), before);
    const now = coveredBy(box, frame);
    if (was >= 0.9) {
      if (el.type === 'text' ? now < 0.98 : now < 0.75) return false;
    } else if (el.type === 'text' && now < was - 0.05) {
      // A text box the design let run past the edge, its words inside it,
      // runs no further off: Storybuzz's headline lost "hile reading".
      return false;
    }
  }
  // Text set again runs into no other text, the hero's own words included
  // (Sproutly's chips ran onto its cards' labels on an iPad), and no further
  // into a device, than it did in the design.
  const textsBefore = read.rows.flatMap((row) => row.texts);
  const othersBefore = [...textsBefore, ...read.hero.filter((item) => item.el.type === 'text')];
  const devicesBefore = read.hero.filter((item) => isDevice(item.el));
  for (const text of textsBefore) {
    const box = after.get(text.el.id);
    if (!box) continue;
    for (const other of othersBefore) {
      if (other === text) continue;
      const otherBox = after.get(other.el.id);
      if (!otherBox) continue;
      if (coveredBy(box, otherBox) > coveredBy(text.box, other.box) + 0.1) return false;
    }
    for (const device of devicesBefore) {
      const deviceBox = after.get(device.el.id);
      if (!deviceBox) continue;
      if (coveredBy(box, deviceBox) > coveredBy(text.box, device.box) + 0.15) return false;
    }
  }
  return true;
}

/**
 * The plan applied to an artboard: the base one it was worked out on, or the
 * same artboard in another language. Text in another language keeps its box
 * and, where it is longer, its size comes down until it fits (with `measure`).
 */
export function applyPlan(board: ArtboardState, plan: BoardPlan, measure?: TextMeasure | null): ArtboardState {
  const shown = plan.leftOut.size > 0 ? board.elements.filter((el) => !plan.leftOut.has(el.id)) : board.elements;
  const elements = shown.map((el): ArtboardElement => {
    const patch = plan.patches.get(el.id);
    if (!patch) return el;
    const next: Record<string, unknown> = { ...el, position: { ...patch.position } };
    if (patch.size) next.size = { ...patch.size };
    if (patch.scale !== undefined) next.scale = patch.scale;
    if (el.type === 'text' && patch.fontScale !== undefined) {
      const text = el as TextElementProps;
      const k = patch.fontScale;
      next.fontSize = text.fontSize * k;
      if (typeof text.letterSpacing === 'number') next.letterSpacing = text.letterSpacing * k;
      if (typeof text.outlineWidth === 'number') next.outlineWidth = text.outlineWidth * k;
      if (measure) fitInBox(next as unknown as TextElementProps, measure);
    }
    if (patch.deviceType && el.type === 'device') next.deviceType = patch.deviceType;
    if (patch.borderRadius !== undefined && (el.type === 'image' || el.type === 'shape')) next.borderRadius = patch.borderRadius;
    if (patch.corners && el.type === 'shape') Object.assign(next, patch.corners);
    if (patch.path && el.type === 'shape') {
      next.customPath = patch.path.customPath;
      next.specialProps = { ...(el as ShapeElementProps).specialProps, viewBox: patch.path.viewBox };
    }
    return next as unknown as ArtboardElement;
  });
  return { ...board, size: { ...plan.size }, elements: withShadowsFitted(board.elements, elements, plan.frames.keys()) };
}

/** Brings a text's size down, in steps, until it fits its box. Never below 60%. */
function fitInBox(text: TextElementProps, measure: TextMeasure) {
  const start = text.fontSize;
  const ratio = (value: number) => value / start;
  let needs = measure(text);
  if (!(needs > 0) || needs <= text.size.height + 1) return;
  const spacing = text.letterSpacing;
  const outline = text.outlineWidth;
  let size = start;
  while (needs > text.size.height + 1 && ratio(size) > 0.6) {
    size *= 0.95;
    text.fontSize = size;
    if (typeof spacing === 'number') text.letterSpacing = spacing * ratio(size);
    if (typeof outline === 'number') text.outlineWidth = outline * ratio(size);
    needs = measure(text);
    if (!(needs > 0)) break;
  }
}

/** True when the element is a device frame the plan may give another frame. */
export function isSwappableDevice(el: ArtboardElement): el is DeviceFrameElementProps {
  if (el.type !== 'device') return false;
  const category = getDeviceDescriptor((el as DeviceFrameElementProps).deviceType).category;
  return category !== 'custom' && category !== 'watch';
}
