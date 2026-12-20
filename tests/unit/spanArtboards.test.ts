// Elements that continue across artboard edges: which artboards draw a copy,
// where the copy sits, how it stacks, and how a pointer over the canvas maps to
// artboard pixels with the gaps between artboards taken out.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  NO_SPILL,
  artboardStripOffsets,
  boardDrawing,
  computeSpill,
  paintLayers,
  paintRect,
  reachedArtboardIds,
  sameDrawing,
  spanArtboardsByElement,
  spillFor,
  spansArtboards,
  stripPointFromClient,
} from '@/lib/spanArtboards';
import { POP_PEAK_SCALE, animationStateAt, slideDistanceFor } from '@/lib/video/animation';
import { drawsTheSame } from '@/lib/projectCanvas';
import { forgetInk } from '@/lib/creative/ink';
import type {
  ArtboardElement,
  ArtboardState,
  DeviceFrameElementProps,
  ElementAnimationPreset,
  ImageElementProps,
  ShapeElementProps,
  TextElementProps,
} from '@/types/artboard';

function board(id: string, elements: ArtboardElement[] = [], width = 1290, height = 2796): ArtboardState {
  return {
    id,
    name: id,
    position: { x: 0, y: 0 },
    size: { width, height },
    elements,
    backgroundColor: '#ffffff',
    zoom: 1,
  };
}

function phone(id: string, x: number, extra: Partial<DeviceFrameElementProps> = {}): DeviceFrameElementProps {
  return {
    id,
    type: 'device',
    deviceType: 'iphone-15-pro',
    position: { x, y: 800 },
    size: { width: 600, height: 1200 },
    rotation: 0,
    scale: 1,
    ...extra,
  };
}

test('an element without the flag never leaves its artboard, which keeps old projects as they were', () => {
  // A template phone hanging 300px off the right edge: before this feature it
  // was cut off, and it still has to be.
  const boards = [board('a', [phone('p', 990)]), board('b')];
  assert.equal(computeSpill(boards).size, 0);
  assert.equal(spillFor(computeSpill(boards), 'b'), NO_SPILL);
});

test('a flagged element over the right edge is drawn by the next artboard, shifted into its pixels', () => {
  const source = phone('p', 990, { spanArtboards: true });
  const boards = [board('a', [source]), board('b'), board('c')];
  const spill = computeSpill(boards);
  const onB = spillFor(spill, 'b');
  assert.equal(onB.front.length, 1);
  assert.equal(onB.behind.length, 0);
  const copy = onB.front[0];
  assert.equal(copy.element.position.x, 990 - 1290);
  assert.equal(copy.element.position.y, 800);
  assert.equal(copy.shiftX, -1290);
  assert.equal(copy.source, source);
  assert.equal(copy.sourceBoardId, 'a');
  // Nothing reaches the third artboard, and the source is untouched.
  assert.equal(spillFor(spill, 'c'), NO_SPILL);
  assert.equal(source.position.x, 990);
});

test('the left edge reaches the previous artboard', () => {
  const boards = [board('a'), board('b', [phone('p', -200, { spanArtboards: true })])];
  const copy = spillFor(computeSpill(boards), 'a').front[0];
  assert.equal(copy.element.position.x, -200 + 1290);
});

test('offsets add up the widths, so artboards of different sizes still line up', () => {
  assert.deepEqual(artboardStripOffsets([board('a', [], 1000), board('b', [], 600), board('c', [], 800)]), [0, 1000, 1600]);
  // 900..1500 on a 1000 wide artboard covers all of a 600 wide neighbour and
  // the start of the third.
  const element = phone('p', 900, { spanArtboards: true, size: { width: 800, height: 400 } });
  const spill = computeSpill([board('a', [element], 1000), board('b', [], 600), board('c', [], 800)]);
  assert.equal(spillFor(spill, 'b').front[0].element.position.x, -100);
  assert.equal(spillFor(spill, 'c').front[0].element.position.x, -700);
});

test('spanBehind puts the copy under the other artboard\'s own elements', () => {
  const boards = [board('a', [phone('p', 990, { spanArtboards: true, spanBehind: true })]), board('b')];
  const onB = spillFor(computeSpill(boards), 'b');
  assert.equal(onB.behind.length, 1);
  assert.equal(onB.front.length, 0);
});

test('an element inside its own artboard reaches nothing', () => {
  const boards = [board('a', [phone('p', 300, { spanArtboards: true })]), board('b')];
  assert.equal(computeSpill(boards).size, 0);
});

test('a shadow that crosses the edge counts, even when the box does not', () => {
  const near = phone('p', 680, {
    spanArtboards: true,
    shadow: { x: 40, y: 0, blur: 30, color: 'rgba(0,0,0,0.3)' },
  });
  // Box ends at 1280, ten short of the edge; the shadow reaches 1350.
  assert.equal(spillFor(computeSpill([board('a', [near]), board('b')]), 'b').front.length, 1);
});

test('rotation is measured by the box the element really covers', () => {
  // Upright it ends at 1250. Turned 90 degrees, the 1200 tall phone is 1200
  // wide about the same centre and reaches 1550.
  const upright = phone('p', 650, { spanArtboards: true });
  assert.equal(computeSpill([board('a', [upright]), board('b')]).size, 0);
  const turned = phone('p', 650, { spanArtboards: true, rotation: 90 });
  assert.equal(spillFor(computeSpill([board('a', [turned]), board('b')]), 'b').front.length, 1);
});

test('a shorter neighbour is not reached by something below its bottom edge', () => {
  const low = phone('p', 990, { spanArtboards: true, position: { x: 990, y: 2000 } });
  const spill = computeSpill([board('a', [low]), board('b', [], 1290, 1500)]);
  assert.equal(spill.size, 0);
});

test('a sound layer never spans and one artboard has nothing to span to', () => {
  const sound = {
    id: 's',
    type: 'audio',
    position: { x: 2000, y: 0 },
    size: { width: 10, height: 10 },
    rotation: 0,
    scale: 1,
    spanArtboards: true,
  } as ArtboardElement;
  assert.equal(spansArtboards(sound), false);
  assert.equal(computeSpill([board('a', [sound]), board('b')]).size, 0);
  assert.equal(computeSpill([board('a', [phone('p', 990, { spanArtboards: true })])]).size, 0);
});

test('an untouched element gets the same copy back, so its artboard need not redraw it', () => {
  const source = phone('p', 990, { spanArtboards: true });
  const first = computeSpill([board('a', [source]), board('b')]);
  const second = computeSpill([board('a', [source]), board('b')]);
  assert.equal(spillFor(first, 'b').front[0].element, spillFor(second, 'b').front[0].element);
});

test('a drag in progress reaches the artboard it is over before it is committed', () => {
  const source = phone('p', 300, { spanArtboards: true });
  const boards = [board('a', [source]), board('b'), board('c')];
  const live = new Map([['p', { position: { x: 1000, y: 800 }, size: source.size, rotation: 0, scale: 1 }]]);
  const copy = spillFor(computeSpill(boards, live), 'b').front[0];
  assert.equal(copy.element.position.x, 1000 - 1290);
  // The copy under the pointer stays mounted after the element leaves it, or
  // the drag would end in mid air.
  const back = new Map([['p', { position: { x: 100, y: 800 }, size: source.size, rotation: 0, scale: 1, originBoardId: 'c' }]]);
  const held = computeSpill(boards, back);
  assert.equal(spillFor(held, 'b'), NO_SPILL);
  assert.equal(spillFor(held, 'c').front.length, 1);
});

test('the artboards an element reaches, for telling when a drag crosses an edge', () => {
  const source = phone('p', 300, { spanArtboards: true });
  const boards = [board('a', [source]), board('b'), board('c')];
  assert.deepEqual(reachedArtboardIds(boards, 'p'), []);
  const box = { position: { x: 1000, y: 800 }, size: source.size, rotation: 0, scale: 1 };
  assert.deepEqual(reachedArtboardIds(boards, 'p', box), ['b']);
  // Wide enough to cover b entirely and start on c.
  assert.deepEqual(reachedArtboardIds(boards, 'p', { ...box, size: { width: 1700, height: 1200 } }), ['b', 'c']);
  assert.deepEqual(reachedArtboardIds(boards, 'p', { ...box, position: { x: 100, y: 800 }, originBoardId: 'c' }), ['c']);
  // Not flagged, or not there at all: nothing.
  assert.deepEqual(reachedArtboardIds([board('a', [phone('q', 1000)]), board('b')], 'q'), []);
  assert.deepEqual(reachedArtboardIds(boards, 'missing'), []);
});

test('paint order is behind copies, then the artboard\'s own stack, then front copies', () => {
  const own = [phone('mine1', 100), phone('mine2', 200)];
  const boards = [
    board('a', [phone('back', 990, { spanArtboards: true, spanBehind: true }), phone('front', 1000, { spanArtboards: true })]),
    board('b', own),
  ];
  const layers = paintLayers(own, spillFor(computeSpill(boards), 'b'));
  assert.deepEqual(
    layers.map((layer) => `${layer.kind}:${layer.kind === 'span' ? layer.copy.source.id : layer.element.id}`),
    ['span:back', 'own:mine1', 'own:mine2', 'span:front']
  );
  // Nothing spilled: the artboard's own list, as it was.
  assert.deepEqual(paintLayers(own).map((layer) => layer.element), own);
});

test('a layer hidden in the Layers panel is drawn nowhere: not on its artboard, not on the one beside it', () => {
  const shown = phone('shown', 100);
  const hidden = phone('hidden', 200, { hidden: true });
  // Every render site takes its list from here, so this is the whole of hiding.
  assert.deepEqual(paintLayers([shown, hidden]).map((layer) => layer.element.id), ['shown']);
  // With nothing hidden the list is the very array it was given, element for element.
  assert.deepEqual(paintLayers([shown]).map((layer) => layer.element), [shown]);

  // Over the right edge it would carry on next door. Hidden, it has no copy there.
  const crossing = phone('crossing', 1000, { spanArtboards: true });
  const boards = [board('a', [crossing]), board('b')];
  assert.equal(spillFor(computeSpill(boards), 'b').front.length, 1);
  const hiddenBoards = [board('a', [{ ...crossing, hidden: true }]), board('b')];
  assert.equal(computeSpill(hiddenBoards).size, 0);
  // And the neighbour's own layers still hide one by one under a copy from next door.
  const own = [phone('mine', 100), phone('mine-hidden', 300, { hidden: true })];
  const withCopy = paintLayers(own, spillFor(computeSpill([board('a', [crossing]), board('b', own)]), 'b'));
  assert.deepEqual(
    withCopy.map((layer) => `${layer.kind}:${layer.kind === 'span' ? layer.copy.source.id : layer.element.id}`),
    ['own:mine', 'span:crossing']
  );
});

// Two artboards 1000 and 500 wide drawn at 0.3, with a 15px gap between them.
const rects = [
  { left: 100, top: 50, width: 300 },
  { left: 415, top: 50, width: 150 },
];
const widths = [1000, 500];

test('over an artboard the pointer maps linearly, in either artboard\'s pixels', () => {
  assert.deepEqual(stripPointFromClient({ x: 250, y: 80 }, rects, widths, 0), { x: 500, y: 100 });
  // The same point, seen from the second artboard: 1000 to its left.
  assert.deepEqual(stripPointFromClient({ x: 250, y: 80 }, rects, widths, 1), { x: -500, y: 100 });
  // 30 screen px into the second artboard is 100 of its pixels.
  assert.deepEqual(stripPointFromClient({ x: 445, y: 50 }, rects, widths, 0), { x: 1100, y: 0 });
});

test('over the gap the pointer sits on the edge, so the artwork never drifts from it', () => {
  assert.equal(stripPointFromClient({ x: 405, y: 80 }, rects, widths, 0)?.x, 1000);
  assert.equal(stripPointFromClient({ x: 414, y: 80 }, rects, widths, 0)?.x, 1000);
  assert.equal(stripPointFromClient({ x: 415, y: 80 }, rects, widths, 0)?.x, 1000);
});

test('past either end it carries on in a straight line', () => {
  assert.equal(stripPointFromClient({ x: 70, y: 80 }, rects, widths, 0)?.x, -100);
  assert.equal(stripPointFromClient({ x: 595, y: 80 }, rects, widths, 0)?.x, 1600);
});

test('a mapping it cannot make comes back null rather than a wrong number', () => {
  assert.equal(stripPointFromClient({ x: 0, y: 0 }, [], [], 0), null);
  assert.equal(stripPointFromClient({ x: 0, y: 0 }, rects, [1000], 0), null);
  assert.equal(stripPointFromClient({ x: 0, y: 0 }, [{ left: 0, top: 0, width: 0 }], [1000], 0), null);
});

// --- reach: everything an element can paint ---------------------------------

function rect(id: string, x: number, width: number, extra: Partial<ShapeElementProps> = {}): ShapeElementProps {
  return {
    id,
    type: 'shape',
    shapeType: 'rectangle',
    position: { x, y: 100 },
    size: { width, height: 140 },
    rotation: 0,
    scale: 1,
    fillColor: '#ff0000',
    strokeColor: '#000000',
    strokeWidth: 0,
    spanArtboards: true,
    ...extra,
  };
}

function image(id: string, x: number, extra: Partial<ImageElementProps> = {}): ImageElementProps {
  return {
    id,
    type: 'image',
    position: { x, y: 50 },
    size: { width: 100, height: 200 },
    rotation: 0,
    scale: 1,
    imageSrc: '/x.png',
    spanArtboards: true,
    ...extra,
  };
}

test('a skewed image reaches as far as its slanted artwork does', () => {
  // The reported case: a 100 wide box ending at 300 on a 350 wide artboard,
  // skewX 45 slants its corners out to 100 and 400.
  const skewed = image('i', 200, { skewX: 45 });
  const reach = paintRect(skewed, 0);
  assert.ok(Math.abs(reach.left - 100) < 1e-6 && Math.abs(reach.right - 400) < 1e-6, JSON.stringify(reach));
  const spill = computeSpill([board('a', [skewed], 350, 500), board('b', [], 350, 500)]);
  assert.equal(spillFor(spill, 'b').front.length, 1);
});

test('a tilted image is measured through its perspective', () => {
  // rotateX brings the bottom edge toward the viewer, which widens it past the
  // box: 10 short of the edge is not short enough.
  // The near edge sits 100px closer at a 1000px viewing distance: its half
  // width of 200 shows as 200 / 0.9.
  const tilted = image('i', 880, { size: { width: 400, height: 400 }, perspectiveX: 30 });
  const reach = paintRect(tilted, 0).right;
  assert.ok(Math.abs(reach - (1080 + 200 / 0.9)) < 0.5, String(reach));
  assert.equal(spillFor(computeSpill([board('a', [tilted]), board('b')]), 'b').front.length, 1);
  // Untilted, the same box stays home.
  assert.equal(computeSpill([board('a', [image('i', 880, { size: { width: 400, height: 400 } })]), board('b')]).size, 0);
});

test('a device in a perspective style reaches where its tilted frame does', () => {
  // perspective-right pushes the frame's lower right corner about 135px past
  // a 600 wide box. The box ends 90 short of the edge.
  const tilted = phone('p', 600, { styleType: 'perspective-right', spanArtboards: true });
  // Corner (300, 600) from the centre: x 429.04 over w 0.98545, plus the 17px
  // the frame's own drop-shadow reaches.
  const reach = paintRect(tilted, 0).right;
  assert.ok(Math.abs(reach - (900 + 429.04 / 0.98545 + 17)) < 1, String(reach));
  assert.equal(spillFor(computeSpill([board('a', [tilted]), board('b')]), 'b').front.length, 1);
  // A 3D style draws inside its box, so only the box and the frame shadow count.
  const threeD = phone('p', 600, { styleType: '3d-right', spanArtboards: true });
  assert.equal(computeSpill([board('a', [threeD]), board('b')]).size, 0);
});

test('a transform that cannot be read counts as reaching everywhere', () => {
  const odd = image('i', 100, { matrix3d: 'rotate(10deg) scale(4)' });
  assert.equal(paintRect(odd, 0).right, Infinity);
  const spill = computeSpill([board('a', [odd]), board('b'), board('c')]);
  assert.equal(spillFor(spill, 'b').front.length, 1);
  assert.equal(spillFor(spill, 'c').front.length, 1);
});

test('a soft shadow reaches its whole tail, not one blur length', () => {
  // The reported case: a 100 wide square ending at 350 on a 400 wide artboard
  // with a 40px blur still shades pixels past 400.
  const glow = rect('r', 250, 100, { shadow: { x: 0, y: 0, blur: 40, color: '#000000' } });
  assert.ok(paintRect(glow, 0).right >= 350 + 3 * 40, JSON.stringify(paintRect(glow, 0)));
  assert.equal(spillFor(computeSpill([board('a', [glow], 400, 500), board('b', [], 400, 500)]), 'b').front.length, 1);
});

test('a shadow and a blur add up, since the blur spreads the shadow too', () => {
  const both = rect('r', 0, 100, { shadow: { x: 10, y: 0, blur: 10, color: '#000000' }, blur: 10 });
  const alone = rect('r', 0, 100, { shadow: { x: 10, y: 0, blur: 10, color: '#000000' } });
  assert.equal(paintRect(both, 0).right - paintRect(alone, 0).right, 30);
});

test('a letter that leans out past its text box reaches the next artboard', () => {
  const text = (fontSize: number, extra: Partial<TextElementProps> = {}): TextElementProps => ({
    id: 't',
    type: 'text',
    position: { x: 900, y: 800 },
    size: { width: 360, height: 200 },
    rotation: 0,
    scale: 1,
    content: 'click',
    fontSize,
    fontFamily: 'Outfit',
    fontStyle: 'italic',
    color: '#ffffff',
    spanArtboards: true,
    ...extra,
  });
  // The box ends at 1260, thirty short of the edge. A slanted "k" at 160 px
  // can paint up to 80 past it, and one at 50 px only up to 25.
  assert.equal(spillFor(computeSpill([board('a', [text(48)]), board('b')]), 'b').front.length, 1);
  assert.equal(computeSpill([board('a', [text(15)]), board('b')]).size, 0);
  // Upright letters keep to their lines, and a letter gets out at the sides only.
  assert.equal(computeSpill([board('a', [text(48, { fontStyle: undefined })]), board('b')]).size, 0);
  // The reported case: "Hi" in Arial fading in, in a box that ends 50 short of
  // the edge, made the empty artboard next to it a video of its own.
  const hi = text(48, {
    content: 'Hi',
    fontFamily: 'Arial',
    fontStyle: undefined,
    position: { x: 80, y: 200 },
    size: { width: 1160, height: 250 },
    animation: { enter: 'fade', enterDuration: 0.5 },
  });
  assert.equal(computeSpill([board('a', [hi]), board('b')]).size, 0);
  const above = text(48, { position: { x: 500, y: 0 } });
  assert.equal(paintRect(above, 0).top, 0);
  assert.equal(paintRect(above, 0).right, 500 + 360 + 80);
});

test('a letter leans out only where a line comes up to a side of its box', () => {
  const hi = (extra: Partial<TextElementProps> = {}): TextElementProps => ({
    id: 'hi',
    type: 'text',
    position: { x: 80, y: 200 },
    size: { width: 1160, height: 250 },
    rotation: 0,
    scale: 1,
    content: 'Hi',
    fontSize: 48,
    fontFamily: 'Arial',
    fontStyle: 'italic',
    color: '#ffffff',
    spanArtboards: true,
    animation: { enter: 'fade', enterDuration: 0.5 },
    ...extra,
  });
  const reaches = (text: TextElementProps) => computeSpill([board('a', [text]), board('b')]).size > 0;
  // The reported case: italic "Hi" at the start of a box that ends 50 short
  // of the edge made the empty artboard beside it a video of its own.
  assert.equal(reaches(hi()), false);
  assert.equal(paintRect(hi(), 0).left, 0);
  // At the end of the box, or across all of it, the last letter can lean onto the next artboard.
  assert.equal(reaches(hi({ textAlign: 'right' })), true);
  assert.equal(reaches(hi({ textAlign: 'justify', content: 'Every line of this one runs the whole width of its box' })), true);
  assert.equal(reaches(hi({ textAlign: 'center' })), false);
  // Without a page to draw on, a letter can lean out as far as any does: a box
  // that starts 40 into the second artboard leans back onto the first, unless
  // its line is in the middle. On a page the letters are drawn to tell.
  const after = (text: TextElementProps) => computeSpill([board('b'), board('a', [text])]).size > 0;
  assert.equal(after(hi({ position: { x: 40, y: 200 } })), true);
  assert.equal(after(hi({ position: { x: 40, y: 200 }, textAlign: 'center' })), false);
  // Arabic and Hebrew start at the right of the box and end at the left.
  assert.equal(reaches(hi({ content: 'مرحبا' })), true);
  assert.equal(reaches(hi({ content: 'שלום', textAlign: 'right' })), false);
  // A box drawn twice its size leans out twice as far: 80 + 1120 + 160 is past 1290.
  assert.equal(reaches(hi({ size: { width: 560, height: 125 }, scale: 2, textAlign: 'right' })), true);
});

/**
 * A canvas that draws each letter half an em wide, with ink that goes past
 * that by these many ems before it and after it, as a slanted face does.
 */
const INK: Record<string, { before: number; after: number }> = { H: { before: 0, after: 0.06 }, i: { before: 0, after: 0.1 }, j: { before: 0.4, after: 0 } };
const sheet = () => {
  const canvas = { width: 300, height: 150 };
  let drawn: { left: number; right: number; y: number } | null = null;
  const ctx = {
    canvas,
    font: '',
    letterSpacing: '0px',
    fillStyle: '',
    measureText(word: string) {
      const px = Number(/(\d+)px/.exec(ctx.font)![1]);
      const width = [...word].length * (px / 2);
      return {
        width,
        actualBoundingBoxLeft: 0,
        actualBoundingBoxRight: width,
        actualBoundingBoxAscent: 0.7 * px,
        actualBoundingBoxDescent: 0.2 * px,
        fontBoundingBoxAscent: 0.9 * px,
        fontBoundingBoxDescent: 0.25 * px,
      };
    },
    fillText(word: string, x: number, y: number) {
      const px = Number(/(\d+)px/.exec(ctx.font)![1]);
      const letters = [...word];
      const first = INK[letters[0]] ?? { before: 0, after: 0 };
      const last = INK[letters[letters.length - 1]] ?? { before: 0, after: 0 };
      drawn = { left: x - first.before * px, right: x + ctx.measureText(word).width + last.after * px, y };
    },
    getImageData(_x: number, _y: number, width: number, height: number) {
      const data = new Uint8ClampedArray(width * height * 4);
      if (drawn) for (let x = Math.max(0, Math.floor(drawn.left)); x < Math.min(width, Math.ceil(drawn.right)); x++) data[(Math.floor(drawn.y - 10) * width + x) * 4 + 3] = 255;
      return { data };
    },
  };
  return ctx;
};

test('on a page, a letter reaches the artboard beside it only where its ink does', () => {
  const page = globalThis as { document?: unknown };
  // A box of text measured on the page has no height here, so the type fit falls back to its estimate.
  page.document = {
    createElement: (tag: string) => (tag === 'canvas' ? { getContext: () => sheet() } : { style: {}, setAttribute: () => {} }),
    getElementById: () => null,
    body: { appendChild: () => {} },
  };
  try {
    const hi = (extra: Partial<TextElementProps> = {}): TextElementProps => ({
      id: 'hi',
      type: 'text',
      position: { x: 50, y: 200 },
      size: { width: 1160, height: 250 },
      rotation: 0,
      scale: 1,
      content: 'Hi',
      fontSize: 48,
      fontFamily: 'Arial',
      fontStyle: 'italic',
      color: '#ffffff',
      spanArtboards: true,
      animation: { enter: 'fade', enterDuration: 0.5 },
      ...extra,
    });
    const after = (text: TextElementProps) => computeSpill([board('b'), board('a', [text])]).size > 0;
    // The reported case: "Hi" 50 into the second artboard. Its "H" leans away
    // from the side it starts at, so nothing of it is on the first artboard,
    // which made a video of its own.
    assert.equal(after(hi()), false);
    assert.equal(paintRect(hi(), 0).left, 50);
    // A "j" hooks back 0.4 em, 64 px at this size: past 40, not past 80.
    assert.equal(after(hi({ content: 'jam', position: { x: 40, y: 200 } })), true);
    assert.equal(after(hi({ content: 'jam', position: { x: 80, y: 200 } })), false);
    // Where nothing says where the box breaks its lines, any word can start one.
    assert.equal(after(hi({ content: 'Hi jam', position: { x: 40, y: 200 } })), true);
    // At the end of a line the "i" goes 0.1 em, 16 px, past it.
    const beside = (text: TextElementProps) => computeSpill([board('a', [text]), board('b')]).size > 0;
    assert.equal(beside(hi({ textAlign: 'right', position: { x: 1290 - 1160 - 10, y: 200 } })), true);
    assert.equal(beside(hi({ textAlign: 'right', position: { x: 1290 - 1160 - 50, y: 200 } })), false);
  } finally {
    delete page.document;
    forgetInk();
  }
});

test('on a page that sets the lines, only the letters at their two ends can reach the artboard beside it', () => {
  // A page that sets each letter half an em wide, breaks a line at a space
  // when the next word would not fit, and at a line break. Each letter's line
  // and where it starts across it.
  const setting = (content: string, width: number, em: number) => {
    const lineAt: number[] = [];
    const xAt: number[] = [];
    let line = 0;
    let used = 0;
    for (const piece of content.matchAll(/\n|[^\S\n]+|\S+/g)) {
      if (piece[0] === '\n') {
        lineAt[piece.index!] = line;
        line++;
        used = 0;
        continue;
      }
      const wide = (piece[0].length * em) / 2;
      if (/\S/.test(piece[0]) && used > 0 && used + wide > width) {
        line++;
        used = 0;
      }
      for (let at = 0; at < piece[0].length; at++) {
        lineAt[piece.index! + at] = line;
        xAt[piece.index! + at] = used + (at * em) / 2;
      }
      used += wide;
    }
    return { lineAt, xAt };
  };
  const div = () => {
    const node = {
      style: {} as Record<string, string>,
      setAttribute: () => {},
      firstChild: null as { data: string } | null,
      getBoundingClientRect: () => ({ left: 0, top: 0 }),
    };
    Object.defineProperty(node, 'textContent', {
      set: (data: string) => (node.firstChild = data ? { data } : null),
      get: () => node.firstChild?.data ?? '',
    });
    return node;
  };
  const em = (node: { style: Record<string, string> }) => parseFloat(node.style.fontSize);
  let probe: ReturnType<typeof div> | null = null;
  const page = globalThis as { document?: unknown; getComputedStyle?: unknown };
  page.document = {
    createElement: (tag: string) => (tag === 'canvas' ? { getContext: () => sheet() } : (probe = div())),
    getElementById: () => probe,
    body: { appendChild: () => {} },
    createRange: () => {
      let from = 0;
      let to = 0;
      // As the Mac's WebKit gives them: a range that starts right after a line
      // break has an empty box at the end of the line before, too.
      const boxes = () => {
        const content = probe!.firstChild!.data;
        const { lineAt, xAt } = setting(content, parseFloat(probe!.style.width), em(probe!));
        const tall = em(probe!) * Number(probe!.style.lineHeight);
        const left = xAt[from];
        const right = xAt[to - 1] + em(probe!) / 2;
        const drawn = { top: lineAt[from] * tall, left, right, width: right - left };
        if (content[from - 1] !== '\n') return [drawn];
        const end = xAt[from - 2] + em(probe!) / 2;
        return [{ top: lineAt[from - 1] * tall, left: end, right: end, width: 0 }, drawn];
      };
      return {
        setStart: (_node: unknown, at: number) => (from = at),
        setEnd: (_node: unknown, at: number) => (to = at),
        getClientRects: boxes,
        getBoundingClientRect: () => {
          const all = boxes();
          const left = Math.min(...all.map((box) => box.left));
          const right = Math.max(...all.map((box) => box.right));
          return { top: Math.min(...all.map((box) => box.top)), left, right, width: right - left };
        },
      };
    },
  };
  page.getComputedStyle = (node: { style: Record<string, string> }) => ({ lineHeight: `${em(node) * Number(node.style.lineHeight)}px` });
  try {
    const title = (content: string, width = 1160): TextElementProps => ({
      id: 'title',
      type: 'text',
      position: { x: 40, y: 200 },
      size: { width, height: 250 },
      rotation: 0,
      scale: 1,
      content,
      fontSize: 48,
      fontFamily: 'Arial',
      fontStyle: 'italic',
      color: '#ffffff',
      spanArtboards: true,
      animation: { enter: 'fade', enterDuration: 0.5 },
    });
    const after = (text: TextElementProps) => computeSpill([board('b'), board('a', [text])]).size > 0;
    // The reported case: "Find joy" on one line, 40 into the second artboard.
    // The "j" hooks back 0.4 em, 64 px at this size, but over the space before
    // it, so nothing of the line is on the first artboard.
    assert.equal(after(title('Find joy')), false);
    // At the start of the line it is past the side of the box.
    assert.equal(after(title('joy Find')), true);
    // And so it is where the box sets "joy" on a line of its own.
    assert.equal(after(title('Find joy', 400)), true);
    // Centred, each line starts where the centring puts it. "Find your" all
    // but fills a box 740 wide and starts 10 in, but "joy" under it starts 250
    // in, far from where its hook could reach out.
    const centred = (content: string, width: number): TextElementProps => ({ ...title(content, width), textAlign: 'center' });
    assert.equal(after(centred('Find your\njoy', 740)), false);
    // A "j" at the start of the long line is 10 from the side, and reaches out.
    assert.equal(after(centred('join your\nFind', 740)), true);
    // Set from the left, "joy" starts at the side.
    assert.equal(after(title('Find your\njoy', 740)), true);
    // A space typed before it sets it in by half an em, 80, past where its hook reaches.
    assert.equal(after(title('Find your\n joy', 740)), false);
    // Centred, the space counts in the line's width, so the letters stand
    // half of it further in: 90 in, where they would stand 50 in without it
    // and the hook would reach 14 out, past a box 10 from the side.
    const nearSide = (content: string): TextElementProps => ({ ...centred(content, 340), position: { x: 10, y: 200 } });
    assert.equal(after(nearSide('jam')), true);
    assert.equal(after(nearSide(' jam')), false);
  } finally {
    delete page.document;
    delete page.getComputedStyle;
    forgetInk();
  }
});

test('a slide that carries the element over the edge reaches the next artboard', () => {
  // The reported case: a box ending at 390 on a 400 x 500 artboard slides in
  // from 25px to the right (5% of the height).
  const sliding = rect('r', 290, 100, { animation: { enter: 'slide-left', enterDuration: 1 } });
  const boards = [board('a', [sliding], 400, 500), board('b', [], 400, 500)];
  assert.equal(spillFor(computeSpill(boards), 'b').front.length, 1);
  // A fade moves nothing, so the same box stays home.
  const fading = rect('r', 290, 100, { animation: { enter: 'fade', enterDuration: 1 } });
  assert.equal(computeSpill([board('a', [fading], 400, 500), board('b', [], 400, 500)]).size, 0);
});

test('a pop grows the element past its box on the way in', () => {
  const popping = rect('r', 980, 300, { animation: { enter: 'pop' } });
  assert.equal(spillFor(computeSpill([board('a', [popping]), board('b')]), 'b').front.length, 1);
  assert.equal(computeSpill([board('a', [rect('r', 980, 300)]), board('b')]).size, 0);
});

test('the reach constants really bound what the animation code does', () => {
  const slide = 100;
  const presets: ElementAnimationPreset[] = ['fade', 'slide-up', 'slide-down', 'slide-left', 'slide-right', 'scale-up', 'pop'];
  for (const preset of presets) {
    for (let step = 0; step <= 1000; step++) {
      const t = step / 1000;
      const state = animationStateAt({ enter: preset, enterDuration: 1 }, t, slide);
      assert.ok(Math.abs(state.dx) <= slide && Math.abs(state.dy) <= slide, `${preset} at ${t}`);
      assert.ok(state.scale <= POP_PEAK_SCALE, `${preset} scale ${state.scale} at ${t}`);
      const leaving = animationStateAt({ exit: preset, exitStart: 0, exitDuration: 1 }, t, slide);
      assert.ok(Math.abs(leaving.dx) <= slide && leaving.scale <= POP_PEAK_SCALE, `${preset} exit at ${t}`);
    }
  }
  assert.equal(slideDistanceFor(500), 25);
});

test('a copy carries its source artboard size, which sets its slide distance', () => {
  const boards = [board('a', [phone('p', 990, { spanArtboards: true })], 1290, 2796), board('b', [], 1290, 1400)];
  const copy = spillFor(computeSpill(boards), 'b').front[0];
  assert.deepEqual(copy.sourceSize, { width: 1290, height: 2796 });
});

test('every artboard an element shows on, its own first', () => {
  const wide = phone('p', 900, { spanArtboards: true, size: { width: 2000, height: 400 } });
  const spill = computeSpill([board('a', [wide]), board('b'), board('c')]);
  assert.deepEqual(spanArtboardsByElement(spill).get('p'), ['a', 'b', 'c']);
  assert.equal(spanArtboardsByElement(computeSpill([board('a', [phone('q', 10)]), board('b')])).size, 0);
});

test('a board whose only moving part continues in from a neighbour still has a timeline', async () => {
  const { artboardTimeline } = await import('@/lib/video/timeline');
  const fading = rect('r', 330, 140, { animation: { enter: 'fade', enterDelay: 2, enterDuration: 1 } });
  const boards = [board('a', [fading], 400, 500), board('b', [], 400, 500)];
  const spill = computeSpill(boards);
  // On its own, the second board is a still.
  assert.equal(artboardTimeline(boards[1]).hasMotion, false);
  const shown = artboardTimeline(boards[1], spillFor(spill, 'b'));
  assert.equal(shown.hasMotion, true);
  assert.equal(shown.contentEndSeconds, 3);
  // A copy that does not move adds nothing.
  const still = [board('a', [rect('r', 330, 140)], 400, 500), board('b', [], 400, 500)];
  assert.equal(artboardTimeline(still[1], spillFor(computeSpill(still), 'b')).hasMotion, false);
});

test('an artboard draws anew when a layer reaching in from next door changes, and not when only the canvas moves', () => {
  // What an agent export watches while it copies artboard b (the audit of
  // 2026-12-10: a change to such a layer didn't count).
  const crossing = (notchColor: string) => phone('p', 990, { spanArtboards: true, notchColor });
  const before = [board('a', [crossing('#111111')]), board('b')];
  const drawnB = boardDrawing(before, 'b');
  assert.equal(drawnB.spill.front.length, 1, 'the phone reaches into b');

  const recoloured = [board('a', [crossing('#ff0000')]), before[1]];
  assert.equal(drawsTheSame(recoloured[1], before[1]), true, 'b itself is the same artboard');
  assert.equal(sameDrawing(boardDrawing(recoloured, 'b'), drawnB), false, 'but it draws the new colour');

  const moved = before.map((ab, i) => ({ ...ab, position: { x: 500 + 2000 * i, y: 300 } }));
  assert.equal(sameDrawing(boardDrawing(moved, 'b'), drawnB), true, 'the artboards moved on the canvas draw nothing new');

  const stayingOnA = [board('a', [crossing('#111111'), phone('q', 10)]), before[1]];
  assert.equal(sameDrawing(boardDrawing(stayingOnA, 'b'), drawnB), true, 'a layer that stays on a draws nothing new on b');

  const wider = [before[0], board('b', [], 1400)];
  assert.equal(sameDrawing(boardDrawing(wider, 'b'), drawnB), false, 'b itself changed');
});
