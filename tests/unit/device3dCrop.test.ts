// The part of a 3D device's box that can show on its artboard
// (src/lib/device3dCrop.ts), which is all its WebGL canvas draws. Drawing less
// than shows would cut the device, or its shadow, at the board's edge, so a
// sampled check holds the clipped polygon to what a point-by-point test of the
// box finds, turned boxes and shadow reach included.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { filterReach, holds, partOnBoard, reachOnBoard, type PlacedBox } from '@/lib/device3dCrop';
import { elementVisualStyle } from '@/lib/elementStyle';
import { paintOverspill } from '@/lib/spanArtboards';
import type { ArtboardElement } from '@/types/artboard';

const near = (actual: number, expected: number, within = 1e-6) =>
  assert.ok(Math.abs(actual - expected) <= within, `${actual} is not within ${within} of ${expected}`);

test("Roamo eSIM's phone: the slice on board 1 and on the next board's copy", () => {
  // rm1_phone in roamo-esim.json: 2418.4 x 3211.4 at (622.7, 834.5) on 1206 x 2622 boards.
  const own = partOnBoard({ x: 622.7, y: 834.5, width: 2418.4, height: 3211.4, rotation: 0 }, 1206, 2622);
  assert.ok(own);
  near(own.left, 0);
  near(own.top, 0);
  near(own.width, 1206 - 622.7);
  near(own.height, 2622 - 834.5);
  // A seventh of the box: what the canvas draws now instead of all of it.
  assert.ok((own.width * own.height) / (2418.4 * 3211.4) < 0.14);

  // The copy board 2 draws sits one board to the left in its coordinates.
  const next = partOnBoard({ x: 622.7 - 1206, y: 834.5, width: 2418.4, height: 3211.4, rotation: 0 }, 1206, 2622);
  assert.ok(next);
  near(next.left, 1206 - 622.7);
  near(next.width, 1206);
  near(next.height, 2622 - 834.5);
});

test('a box on its board is drawn whole, one off it not at all', () => {
  assert.deepEqual(partOnBoard({ x: 100, y: 200, width: 300, height: 400, rotation: 0 }, 1206, 2622), {
    left: 0,
    top: 0,
    width: 300,
    height: 400,
  });
  assert.equal(partOnBoard({ x: 1300, y: 0, width: 300, height: 400, rotation: 0 }, 1206, 2622), null);
  assert.equal(partOnBoard({ x: 0, y: -500, width: 300, height: 400, rotation: 0 }, 1206, 2622), null);
  // A box that only touches the edge has nothing on the board.
  assert.equal(partOnBoard({ x: 1206, y: 0, width: 300, height: 400, rotation: 0 }, 1206, 2622), null);
});

test('the margin grows the board on every side, and the part stays inside the box', () => {
  const part = partOnBoard({ x: 1000, y: -100, width: 600, height: 800, rotation: 0 }, 1206, 2622, 50);
  assert.ok(part);
  // The board grown by 50 runs from -50 to 1256 across: x 0..256 and y 50..800 of the box.
  near(part.left, 0);
  near(part.top, 50);
  near(part.width, 256);
  near(part.height, 750);
  // The mirror case, off the board's left and bottom edges: x 450..600 and y 0..672 of the box.
  const other = partOnBoard({ x: -500, y: 2000, width: 600, height: 800, rotation: 0 }, 1206, 2622, 50);
  assert.ok(other);
  near(other.left, 450);
  near(other.top, 0);
  near(other.width, 150);
  near(other.height, 672);
});

test('a phone wholly past the edge still draws the side whose shadow falls on the board', () => {
  // 30 px past the right edge, with a shadow 40 px down and 60 px soft: the
  // board shows none of the phone, but the shadow comes 190 px back over it.
  const phone: PlacedBox = { x: 1236, y: 400, width: 900, height: 1800, rotation: 0 };
  const reach = filterReach(['drop-shadow(rgba(0, 0, 0, 0.35) 0px 40px 60px)']);
  assert.equal(reach, 220);
  assert.equal(partOnBoard(phone, 1206, 2622), null);
  const part = partOnBoard(phone, 1206, 2622, reach);
  assert.ok(part, 'the side of the phone that casts its shadow onto the board was dropped');
  near(part.left, 0);
  near(part.width, 1206 + 220 - 1236);
  near(part.top, 0);
  near(part.height, 1800);
  // Past the reach, nothing of it shows.
  assert.equal(partOnBoard({ ...phone, x: 1206 + 221 }, 1206, 2622, reach), null);
  // The same off the top edge, and off a corner.
  assert.ok(partOnBoard({ ...phone, x: 100, y: -1900 }, 1206, 2622, reach));
  assert.ok(partOnBoard({ ...phone, x: 1300, y: -1850 }, 1206, 2622, reach));
});

test('a margin with no end draws the whole box', () => {
  const box: PlacedBox = { x: 5000, y: 5000, width: 300, height: 400, rotation: 30 };
  assert.deepEqual(partOnBoard(box, 1206, 2622, Infinity), { left: 0, top: 0, width: 300, height: 400 });
  assert.deepEqual(partOnBoard(box, 1206, 2622, NaN), { left: 0, top: 0, width: 300, height: 400 });
});

/** Where a point in the box's own pixels lands on the board: turned clockwise about the box's middle, as CSS rotate() turns it on screen (y down). */
function onBoard(box: PlacedBox, x: number, y: number) {
  const turn = (box.rotation * Math.PI) / 180;
  const dx = x - box.width / 2;
  const dy = y - box.height / 2;
  return {
    x: box.x + box.width / 2 + dx * Math.cos(turn) - dy * Math.sin(turn),
    y: box.y + box.height / 2 + dx * Math.sin(turn) + dy * Math.cos(turn),
  };
}

/**
 * The smallest rectangle round the points of a box that land on the board
 * grown by `margin`, found by testing a grid of points in the box's own pixels.
 */
function sampled(box: PlacedBox, boardWidth: number, boardHeight: number, step: number, margin = 0) {
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (let x = 0; x <= box.width; x += step) {
    for (let y = 0; y <= box.height; y += step) {
      const p = onBoard(box, x, y);
      if (p.x < -margin || p.x > boardWidth + margin || p.y < -margin || p.y > boardHeight + margin) continue;
      left = Math.min(left, x);
      top = Math.min(top, y);
      right = Math.max(right, x);
      bottom = Math.max(bottom, y);
    }
  }
  return Number.isFinite(left) ? { left, top, right, bottom } : null;
}

/** Whether a point on the segment (x0, y0)-(x1, y1) of the box lands on the board grown by `margin`, to within half a pixel. */
function touches(box: PlacedBox, boardWidth: number, boardHeight: number, x0: number, y0: number, x1: number, y1: number, margin = 0) {
  const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / 0.25));
  const m = margin + 0.5;
  for (let i = 0; i <= steps; i++) {
    const p = onBoard(box, x0 + ((x1 - x0) * i) / steps, y0 + ((y1 - y0) * i) / steps);
    if (p.x >= -m && p.x <= boardWidth + m && p.y >= -m && p.y <= boardHeight + m) return true;
  }
  return false;
}

/** A seeded generator, so a failure names the same case every run. */
function seeded(seed: number) {
  return () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };
}

/** Holds a part to the sampled truth: every sampled point inside it, and each of its four edges on the grown board. */
function checkPart(i: number, box: PlacedBox, margin: number, step: number): boolean {
  const part = partOnBoard(box, 1206, 2622, margin);
  const truth = sampled(box, 1206, 2622, step, margin);
  if (!truth) return false;
  assert.ok(part, `case ${i}: points of the box are on the board, but no part came back`);
  assert.ok(part.left <= truth.left + 1e-6 && part.top <= truth.top + 1e-6, `case ${i}: the part starts after a point on the board`);
  assert.ok(part.left + part.width >= truth.right - 1e-6 && part.top + part.height >= truth.bottom - 1e-6, `case ${i}: the part ends before a point on the board`);
  const right = part.left + part.width;
  const bottom = part.top + part.height;
  assert.ok(touches(box, 1206, 2622, part.left, part.top, part.left, bottom, margin), `case ${i}: the left edge is off the board`);
  assert.ok(touches(box, 1206, 2622, right, part.top, right, bottom, margin), `case ${i}: the right edge is off the board`);
  assert.ok(touches(box, 1206, 2622, part.left, part.top, right, part.top, margin), `case ${i}: the top edge is off the board`);
  assert.ok(touches(box, 1206, 2622, part.left, bottom, right, bottom, margin), `case ${i}: the bottom edge is off the board`);
  return true;
}

test('turned boxes: every point on the board is in the part, and the part is no bigger than that', () => {
  const random = seeded(7);
  let checked = 0;
  for (let i = 0; i < 300; i++) {
    const box: PlacedBox = {
      x: -800 + random() * 2400,
      y: -800 + random() * 3600,
      width: 100 + random() * 1600,
      height: 100 + random() * 2000,
      rotation: i % 5 === 0 ? 0 : -180 + random() * 360,
    };
    if (checkPart(i, box, 0, 4)) checked++;
  }
  assert.ok(checked > 100, `only ${checked} cases had part of the box on the board`);
});

test('turned boxes with a margin: every point within reach of the board is in the part', () => {
  // Boxes placed round the board, many of them wholly off it, so the margin
  // alone brings them on. Growing the part after the clip missed both kinds:
  // a box off the board came back null, and a turned box lost the length of
  // its edges that runs near the board at a slant.
  const random = seeded(11);
  let checked = 0;
  let offBoard = 0;
  for (let i = 0; i < 300; i++) {
    const box: PlacedBox = {
      x: -1500 + random() * 4200,
      y: -1800 + random() * 6200,
      width: 100 + random() * 1400,
      height: 100 + random() * 1800,
      rotation: i % 5 === 0 ? 0 : -180 + random() * 360,
    };
    const margin = 20 + random() * 380;
    if (!checkPart(i, box, margin, 4)) continue;
    checked++;
    if (!sampled(box, 1206, 2622, 4)) offBoard++;
  }
  assert.ok(checked > 100, `only ${checked} cases came within reach of the board`);
  assert.ok(offBoard > 10, `only ${offBoard} cases were wholly off the board`);
});

test('a shallow slant needs far more of the box than the margin', () => {
  // A phone turned 5 degrees, its left edge crossing the board's right edge
  // three quarters of the way down: above the crossing the edge stays within
  // 100 px of the board for over a thousand pixels, and every one of them can
  // shade the board.
  const box: PlacedBox = { x: 1248, y: 300, width: 800, height: 2000, rotation: 5 };
  const bare = partOnBoard(box, 1206, 2622);
  const grown = partOnBoard(box, 1206, 2622, 100);
  assert.ok(bare && grown);
  // What a margin added after the clip would have reached, against what is drawn.
  const after = Math.min(box.height, bare.top + bare.height + 100) - Math.max(0, bare.top - 100);
  assert.ok(grown.height > after + 300, `drawn ${grown.height} px of its height, a margin after the clip gave ${after}`);
  assert.ok(checkPart(0, box, 100, 2));
});

test('holds: a part inside another, to a hundredth of a pixel', () => {
  const outer = { left: 10, top: 20, width: 100, height: 200 };
  assert.equal(holds(outer, { left: 10, top: 20, width: 100, height: 200 }), true);
  assert.equal(holds(outer, { left: 50, top: 60, width: 10, height: 10 }), true);
  assert.equal(holds(outer, { left: 9.995, top: 20, width: 100, height: 200 }), true);
  assert.equal(holds(outer, { left: 9, top: 20, width: 50, height: 50 }), false);
  assert.equal(holds(outer, { left: 50, top: 60, width: 61, height: 10 }), false);
});

test('filterReach reads drop shadows and blurs of computed filters, colour first or last', () => {
  assert.equal(filterReach([]), 0);
  assert.equal(filterReach(['none']), 0);
  // globals.css's .device-container, as WebKit and Chromium report it: 2 down, 5 soft.
  assert.equal(filterReach(['drop-shadow(rgba(0, 0, 0, 0.15) 0px 2px 5px)']), 17);
  assert.equal(filterReach(['drop-shadow(0px 2px 5px rgba(0, 0, 0, 0.15))']), 17);
  // A blur spreads the picture three of its lengths.
  assert.equal(filterReach(['blur(4px)']), 12);
  assert.equal(filterReach(['blur(0px)']), 0);
  // The larger offset, either way.
  assert.equal(filterReach(['drop-shadow(rgb(0, 0, 0) -30px 10px 0px)']), 30);
  assert.equal(filterReach(['drop-shadow(rgb(0, 0, 0) 3px 4px)']), 4);
  // A shadow with no colour of its own, and a fractional length.
  assert.equal(filterReach(['drop-shadow(0px 0.5px 1.5px)']), 5);
});

test('filters in a row add their reaches: each acts on what the last one made', () => {
  // An element's own shadow and blur on one wrapper: the blur spreads the shadow too.
  assert.equal(filterReach(['drop-shadow(rgb(0, 0, 0) -10px 40px 80px) blur(4px)']), 40 + 240 + 12);
  // Two boxes, each with a shadow 10 px down: the second shadows the first, 20 px down.
  assert.equal(filterReach(['drop-shadow(rgb(0, 0, 0) 0px 10px 0px)', 'drop-shadow(rgb(0, 0, 0) 0px 10px 0px)']), 20);
  // Filters that change pixels where they are add nothing.
  assert.equal(filterReach(['brightness(1.2) contrast(0.9) saturate(2) hue-rotate(30deg) opacity(0.5)', 'grayscale(1) sepia(0.2) invert(0)']), 0);
  assert.equal(filterReach(['opacity(0.5) blur(2px)']), 6);
});

test('a filter this cannot measure draws the whole device', () => {
  assert.equal(filterReach(['url("#shadow-phone")']), Infinity);
  assert.equal(filterReach(['blur(2px) url(#glow)']), Infinity);
  assert.equal(filterReach(['made-up(3px)']), Infinity);
  assert.equal(filterReach(['drop-shadow(rgb(0, 0, 0) 0px 2px 5px']), Infinity);
  assert.equal(filterReach(['blur 4px']), Infinity);
});

test("the crop allows for an element's shadow and blur as far as its span copies do", () => {
  // elementVisualStyle writes the filter the canvas and the read-only boards
  // apply, and paintOverspill (spanArtboards.ts) decides which boards draw a
  // copy for it. A shape adds nothing else to the overspill.
  const cases: Pick<ArtboardElement, 'shadow' | 'blur'>[] = [
    { shadow: { x: 0, y: 40, blur: 60, color: 'rgba(0,0,0,0.35)' } },
    { shadow: { x: -10, y: 40, blur: 80, color: '#000' }, blur: 4 },
    { blur: 24 },
    { shadow: { x: 120, y: -15, blur: 0, color: 'red' } },
    { shadow: { x: 3.5, y: 2.25, blur: 7.5, color: 'rgba(0,0,0,0.2)' }, blur: 1.5 },
  ];
  for (const effects of cases) {
    const element = { id: 'e', type: 'shape', position: { x: 0, y: 0 }, size: { width: 100, height: 100 }, scale: 1, rotation: 0, ...effects } as unknown as ArtboardElement;
    const filter = elementVisualStyle(element).filter;
    assert.ok(typeof filter === 'string');
    const reach = filterReach([filter]);
    // paintOverspill rounds up to a whole pixel.
    near(reach, paintOverspill(element), 1);
    assert.ok(reach <= paintOverspill(element), `${filter}: the crop allows ${reach}, the span copies ${paintOverspill(element)}`);
  }
});

test('reachOnBoard: a turned box casts into a wider square on the board', () => {
  near(reachOnBoard(100, 0), 100);
  near(reachOnBoard(100, 90), 100);
  near(reachOnBoard(100, -180), 100);
  near(reachOnBoard(100, 45), 100 * Math.SQRT2);
  near(reachOnBoard(100, 13), 100 * (Math.cos((13 * Math.PI) / 180) + Math.sin((13 * Math.PI) / 180)));
  assert.equal(reachOnBoard(0, 30), 0);
  assert.equal(reachOnBoard(Infinity, 30), Infinity);
});
