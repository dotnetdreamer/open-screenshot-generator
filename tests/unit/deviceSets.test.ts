// One design laid out again for other devices (src/lib/deviceSets/): how a
// board is read, the stacked and side by side layouts, the frame following
// the screenshot, the plan applied to another language, and the choices kept
// on the artboards.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type {
  ArtboardElement,
  ArtboardState,
  DeviceFrameElementProps,
  ShapeElementProps,
  TextElementProps,
} from '@/types/artboard';
import { applyPlan, layoutsFor, planBoard, readBoard, type DeviceLayout, type TextMeasure } from '@/lib/deviceSets/layout';
import {
  boardOnDevice,
  boardsOnDevice,
  chosenLayout,
  framesOn,
  planFor,
  projectForDevice,
  projectSetFormats,
  sizeOnDevice,
  takesPart,
  withBoardSet,
  withScreen,
  withSetFormats,
} from '@/lib/deviceSets/sets';
import { deviceSetTarget } from '@/lib/deviceSets/targets';
import { convertArtboardsToFormat, DEVICE_FORMAT_PRESETS, getDeviceDescriptor, type DeviceFormat } from '@/lib/deviceRegistry';
import { elementVisualBounds, type Bounds } from '@/lib/elementGeometry';
import { collectMediaIds } from '@/lib/account/projectBundle';
import { projectArtboards } from '@/lib/i18n/project';

const IPHONE = { width: 1206, height: 2622 };

function text(id: string, content: string, x: number, y: number, width: number, height: number, fontSize = 30): TextElementProps {
  return {
    id,
    type: 'text',
    content,
    position: { x, y },
    size: { width, height },
    rotation: 0,
    scale: 1,
    fontSize,
    color: '#111111',
    fontFamily: 'Arial',
    textAlign: 'center',
    lineHeight: 1.2,
  };
}

function phone(id: string, x: number, y: number, width: number, height: number, extra: Partial<DeviceFrameElementProps> = {}): DeviceFrameElementProps {
  return {
    id,
    type: 'device',
    deviceType: 'iphone-15',
    position: { x, y },
    size: { width, height },
    rotation: 0,
    scale: 1,
    screenshotSrc: '/data/projects/app-screens/app-list-light.png',
    screenshotObjectFit: 'cover',
    ...extra,
  };
}

function rect(id: string, x: number, y: number, width: number, height: number, extra: Partial<ShapeElementProps> = {}): ShapeElementProps {
  return {
    id,
    type: 'shape',
    shapeType: 'rectangle',
    position: { x, y },
    size: { width, height },
    rotation: 0,
    scale: 1,
    fillColor: '#ffcc00',
    strokeColor: 'transparent',
    strokeWidth: 0,
    ...extra,
  };
}

function board(elements: ArtboardElement[], size = IPHONE, id = 'b1'): ArtboardState {
  return {
    id,
    name: 'Screen 1',
    position: { x: 0, y: 0 },
    size: { ...size },
    elements,
    backgroundColor: '#ffffff',
    zoom: 1,
  };
}

const PHONE_Y = 900;
const PHONE_H = 1837;

/** The usual store screenshot: a headline, a line under it, a phone hanging off the bottom. */
function headlineAndPhone(extra: ArtboardElement[] = [], device: Partial<DeviceFrameElementProps> = {}): ArtboardState {
  return board([
    rect('bg', 0, 0, IPHONE.width, IPHONE.height, { fillColor: '#e0f2fe' }),
    text('title', 'Track every habit in one place', 80, 150, 1046, 300, 36),
    text('sub', 'Small steps, every day', 180, 470, 846, 110, 18),
    phone('phone', 203, PHONE_Y, 800, PHONE_H, device),
    ...extra,
  ]);
}

/** A stand in for the DOM measure: average letter width half the type size, 1.2 lines. */
const fakeMeasure: TextMeasure = (el) => {
  const px = el.fontSize / 0.3;
  const perLine = Math.max(1, Math.floor((el.size.width * (el.scale || 1) - 4) / (px * 0.5)));
  const words = el.content.split(/\s+/);
  let lines = 1;
  let used = 0;
  for (const word of words) {
    const length = word.length + (used ? 1 : 0);
    if (used + length > perLine && used > 0) {
      lines += 1;
      used = word.length;
    } else used += length;
  }
  return (lines * px * (el.lineHeight || 1.2) + 4) / (el.scale || 1);
};

function placed(boardIn: ArtboardState, id: string): ArtboardElement {
  const found = boardIn.elements.find((el) => el.id === id);
  assert.ok(found, `no element ${id}`);
  return found;
}

const boxOf = (el: ArtboardElement): Bounds => elementVisualBounds(el);
const bottomOf = (b: Bounds) => b.y + b.height;
const overlaps = (a: Bounds, b: Bounds) =>
  Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) *
  Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));

function onDevice(source: ArtboardState, format: DeviceFormat, measure: TextMeasure | null = fakeMeasure): ArtboardState {
  const plan = planFor(source, format, { measure });
  assert.ok(plan, 'no plan');
  return boardOnDevice(source, plan, source, format, null, measure);
}

test('a headline over a phone reads as text above the hero', () => {
  const reading = readBoard(headlineAndPhone());
  assert.deepEqual(reading.backdrops.map((item) => item.el.id), ['bg']);
  assert.deepEqual(reading.hero.map((item) => item.el.id), ['phone']);
  assert.deepEqual(reading.rows.map((row) => [row.place, row.texts.map((item) => item.el.id)]), [
    ['above', ['title']],
    ['above', ['sub']],
  ]);
});

test('on the iPad the phone design keeps its order, its frame and its edge', () => {
  const source = headlineAndPhone();
  const ipad = onDevice(source, 'ipad-pro-13');
  assert.deepEqual(ipad.size, { width: 2064, height: 2752 });

  const title = boxOf(placed(ipad, 'title'));
  const sub = boxOf(placed(ipad, 'sub'));
  const device = placed(ipad, 'phone') as DeviceFrameElementProps;
  const hero = boxOf(device);
  // Text first, then the device under it, nothing run into.
  assert.ok(bottomOf(title) <= sub.y + 1, 'the line under the headline stays under it');
  assert.ok(bottomOf(sub) <= hero.y + 1, 'the device stays under the text');
  assert.equal(overlaps(title, hero), 0);
  // A template's placeholder art is phone shaped, so the frame stays a phone.
  assert.equal(device.deviceType, 'iphone-15');
  // Still hanging off the bottom, by the same share of its height.
  const was = (PHONE_Y + PHONE_H - 2622) / PHONE_H;
  const now = (bottomOf(hero) - 2752) / hero.height;
  assert.ok(Math.abs(was - now) < 0.01, `hangs off by ${now}, was ${was}`);
  // Centred like the design.
  assert.ok(Math.abs(title.x + title.width / 2 - 1032) < 2);
  assert.ok(Math.abs(hero.x + hero.width / 2 - 1032) < 2);
});

test('an iPad screenshot turns the frame into an iPad that fills more of the width', () => {
  const source = withBoardSet([headlineAndPhone()], 'b1', 'ipad-pro-13', (set) =>
    withScreen(set, 'phone', null, { screenshotSrc: 'asset:asset_ipad', naturalScreenshotWidth: 2064, naturalScreenshotHeight: 2752 })
  )[0];
  const ipad = onDevice(source, 'ipad-pro-13');
  const device = placed(ipad, 'phone') as DeviceFrameElementProps;
  assert.equal(device.deviceType, 'ipad-pro-13');
  const hero = boxOf(device);
  const scaled = convertArtboardsToFormat([headlineAndPhone()], DEVICE_FORMAT_PRESETS.find((p) => p.id === 'ipad-pro-13')!).artboards[0];
  const oldHero = boxOf(placed(scaled, 'phone'));
  assert.ok(hero.width > oldHero.width * 1.2, `device ${hero.width} wide, the scaled one ${oldHero.width}`);
  assert.ok(bottomOf(hero) > 2752, 'the iPad hangs off the bottom like the phone did');
  assert.ok(bottomOf(boxOf(placed(ipad, 'sub'))) <= hero.y + 1);
});

test('the headline gets a longer line on a wider screen, and the type grows with the area', () => {
  const source = headlineAndPhone();
  const ipad = onDevice(source, 'ipad-pro-13');
  const title = placed(ipad, 'title') as TextElementProps;
  const ft = Math.sqrt((2064 / 1206) * (2752 / 2622));
  assert.ok(Math.abs(title.fontSize - 36 * ft) < 0.01, `font ${title.fontSize}`);
  // Measured: the headline fits its box in its new size.
  assert.ok(fakeMeasure(title) <= title.size.height + 1);
  // Wider than plain scaling would make it, so it wraps into fewer lines.
  assert.ok(title.size.width > 1046 * ft);
});

/**
 * The DOM measure's `word-break: break-word`: a word longer than its line is
 * cut over as many lines as it needs, where fakeMeasure keeps it whole.
 */
const breakingMeasure: TextMeasure = (el) => {
  const px = el.fontSize / 0.3;
  const perLine = Math.max(1, Math.floor((el.size.width * (el.scale || 1) - 4) / (px * 0.5)));
  let lines = 0;
  for (const paragraph of el.content.split('\n')) {
    let used = 0;
    lines += 1;
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      if (word.length > perLine) {
        // A new line for the word unless the line is empty, then its pieces.
        if (used > 0) lines += 1;
        lines += Math.ceil(word.length / perLine) - 1;
        used = word.length % perLine || perLine;
        continue;
      }
      const length = word.length + (used ? 1 : 0);
      if (used + length > perLine && used > 0) {
        lines += 1;
        used = word.length;
      } else used += length;
    }
  }
  return (lines * px * (el.lineHeight || 1.2) + 4) / (el.scale || 1);
};

test('a word the design keeps whole stays whole on a Mac, the type coming down until it fits', () => {
  // Medlark's "Flashcards" fitted its line on the phone. Beside the MacBook
  // the column is narrower than the type grows, and the word came out as
  // "Flashca" over "rds".
  const source = board([
    rect('bg', 0, 0, IPHONE.width, IPHONE.height, { fillColor: '#e0f2fe' }),
    text('title', 'Flashcards', 80, 150, 1046, 280, 56),
    phone('phone', 203, PHONE_Y, 800, PHONE_H),
  ]);
  const wordFits = (el: TextElementProps) => 10 * (el.fontSize / 0.3) * 0.5 <= el.size.width * (el.scale || 1) - 4;
  assert.ok(wordFits(source.elements[1] as TextElementProps), 'the word fits its line on the phone');

  const plan = planFor(source, 'mac', { layout: 'beside', measure: breakingMeasure });
  assert.ok(plan, 'no plan');
  assert.equal(plan.layout, 'beside');
  const mac = boardOnDevice(source, plan, source, 'mac', null, breakingMeasure);
  const title = placed(mac, 'title') as TextElementProps;
  const ft = Math.sqrt((2560 / 1206) * (1600 / 2622));
  assert.ok(wordFits(title), `"Flashcards" at ${title.fontSize.toFixed(1)} runs past a ${title.size.width.toFixed(0)} px line`);
  assert.ok(title.fontSize < 56 * ft, 'the type came down from the scale the area gives it');
  assert.ok(title.fontSize >= 56 * ft * 0.5, 'by half at the most');
  // One line, and the box is as tall as that line needs.
  assert.ok(breakingMeasure(title) <= title.size.height + 1);
});

test('a word the design itself cuts over two lines keeps the type at its scale', () => {
  // The guard is for words the design kept whole: a text that breaks a word
  // on the phone already is laid out as before.
  const source = board([
    rect('bg', 0, 0, IPHONE.width, IPHONE.height, { fillColor: '#e0f2fe' }),
    text('title', 'Flashcards', 380, 150, 446, 560, 56),
    phone('phone', 203, PHONE_Y, 800, PHONE_H),
  ]);
  const plan = planFor(source, 'mac', { layout: 'beside', measure: breakingMeasure });
  assert.ok(plan, 'no plan');
  const mac = boardOnDevice(source, plan, source, 'mac', null, breakingMeasure);
  const title = placed(mac, 'title') as TextElementProps;
  const ft = Math.sqrt((2560 / 1206) * (1600 / 2622));
  assert.ok(Math.abs(title.fontSize - 56 * ft) < 0.01, `font ${title.fontSize}`);
});

/** A bundled template's artboard, by its number in the template. */
async function bundledBoard(slug: string, n: number): Promise<ArtboardState> {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const json = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'public', 'data', 'projects', `${slug}.json`), 'utf8'));
  return json.projectData[n - 1];
}

/** A template's artboard from before the template was redrawn, kept in
 * tests/unit/fixtures/deviceSets for the test that was written against it. */
async function fixtureBoard(name: string): Promise<ArtboardState> {
  const fs = await import('node:fs');
  const path = await import('node:path');
  return JSON.parse(fs.readFileSync(path.join(process.cwd(), 'tests', 'unit', 'fixtures', 'deviceSets', `${name}.json`), 'utf8'));
}

/** The board with a screenshot of the device's own shape in every frame. */
function withOwnShots(source: ArtboardState, format: DeviceFormat, size: { width: number; height: number }): ArtboardState {
  let sources = [source];
  for (const el of source.elements) {
    if (el.type !== 'device') continue;
    sources = withBoardSet(sources, source.id, format, (set) =>
      withScreen(set, el.id, null, { screenshotSrc: 'asset:own', naturalScreenshotWidth: size.width, naturalScreenshotHeight: size.height })
    );
  }
  return sources[0];
}

/** Text of the rows printed further over a text of the hero (a chip's word, a card's label) than in the design. */
function overHeroText(source: ArtboardState, out: ArtboardState): string[] {
  const reading = readBoard(source);
  const share = (a: Bounds, b: Bounds) => overlaps(a, b) / Math.max(1, a.width * a.height);
  const found: string[] = [];
  for (const text of reading.rows.flatMap((row) => row.texts)) {
    for (const other of reading.hero.filter((item) => item.el.type === 'text')) {
      const was = share(boxOf(text.el), boxOf(other.el));
      const now = share(boxOf(placed(out, text.el.id)), boxOf(placed(out, other.el.id)));
      if (now > was + 0.15) found.push(`${text.el.id} over ${other.el.id} (${Math.round(now * 100)}%)`);
    }
  }
  return found;
}

const IPAD_SHOT = { width: 2064, height: 2752 };
const MAC_SHOT = { width: 2560, height: 1600 };

test("text set again is not printed over the hero's own words", async () => {
  // A layout counted only text of the rows as text. CVCraft's "with" and
  // "Letter" landed on its "Cover" and "Ready-" tags, Kassa's headline on its
  // line of praise and Storybuzz's chips on its headline, on an iPad and on
  // a Mac.
  const cases: Array<[string, number, DeviceFormat, { width: number; height: number } | null]> = [
    ['cvcraft-resume', 5, 'ipad-pro-13', null],
    ['cvcraft-resume', 6, 'ipad-pro-13', null],
    ['cvcraft-resume', 4, 'ipad-pro-13', IPAD_SHOT],
    ['kassa-money', 5, 'ipad-pro-13', null],
    ['sproutly-parenting', 3, 'ipad-pro-13', null],
    ['storybuzz-kids', 1, 'ipad-pro-13', IPAD_SHOT],
    ['storybuzz-kids', 3, 'ipad-pro-13', IPAD_SHOT],
    ['storybuzz-kids', 1, 'mac', MAC_SHOT],
    ['storybuzz-kids', 4, 'mac', MAC_SHOT],
  ];
  const wrong: string[] = [];
  for (const [slug, n, format, shot] of cases) {
    const design = await bundledBoard(slug, n);
    const source = shot ? withOwnShots(design, format, shot) : design;
    const out = onDevice(source, format);
    for (const found of overHeroText(source, out)) wrong.push(`${slug} b${n} ${format}${shot ? ' with its own screenshot' : ''}: ${found}`);
  }
  assert.deepEqual(wrong, []);
});

test('a text whose box the design ran past the edge runs no further off the artboard', async () => {
  // Storybuzz's headline is two texts in boxes wider than their words, past
  // both edges. The check that keeps text on the artboard passed over a box
  // that started off it, and once its chips could no longer cover the
  // headline, a layout that cut it to "Learn w" was taken.
  const share = (a: Bounds, w: number, h: number) =>
    overlaps(a, { x: -2, y: -2, width: w + 4, height: h + 4 }) / Math.max(1, a.width * a.height);
  for (const [format, shot] of [['ipad-pro-13', IPAD_SHOT], ['mac', MAC_SHOT]] as const) {
    const design = await bundledBoard('storybuzz-kids', 1);
    const source = withOwnShots(design, format, shot);
    const out = onDevice(source, format);
    for (const id of ['tpl_sbz_ab1_headline_a', 'tpl_sbz_ab1_headline_b']) {
      const was = share(boxOf(placed(design, id)), design.size.width, design.size.height);
      const now = share(boxOf(placed(out, id)), out.size.width, out.size.height);
      assert.ok(now >= was - 0.05, `${format}: ${id} is ${Math.round(now * 100)}% on the artboard, ${Math.round(was * 100)}% in the design`);
    }
  }
});

/** True when two boxes share at least half the shorter one's height. */
const onOneLine = (a: Bounds, b: Bounds) =>
  Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y) >= Math.min(a.height, b.height) * 0.5;

/** True when `below` starts on the line right under `above`, in the same column. */
const onTheNextLine = (above: Bounds, below: Bounds) => {
  const gap = below.y - (above.y + above.height);
  const across = Math.min(above.x + above.width, below.x + below.width) - Math.max(above.x, below.x);
  return gap >= -below.height * 0.3 && gap <= below.height * 0.6 && across > 0;
};

test("a headline's words on pills stay in its lines", async () => {
  // CVCraft sets one or two words of each headline on purple pills on the
  // white card its phone sits on. Taken for the phone's badges, they stayed
  // with the phone while the rest of the headline went to the text column:
  // "Cover Letters" sat over the phone, apart from "Create with Ease".
  const cases: Array<[number, DeviceFormat, { width: number; height: number } | null, 'same line' | 'next line', string, string]> = [
    [5, 'ipad-pro-13', null, 'same line', 'cv-h5-create-44', 'cv-pillword-cover-46'],
    [5, 'ipad-pro-13', null, 'same line', 'cv-pillword-letters-48', 'cv-h5-with-49'],
    [6, 'ipad-pro-13', null, 'same line', 'cv-h6-use-a-53', 'cv-pillword-ready-55'],
    [6, 'ipad-pro-13', null, 'same line', 'cv-pillword-made-57', 'cv-h6-letter-58'],
    [1, 'mac', null, 'same line', 'cv-h1-perfect-6', 'cv-pillword-cv-8'],
    [3, 'mac', null, 'next line', 'cv-h3-resume-32', 'cv-pillword-topdf-34'],
    [4, 'mac', null, 'next line', 'cv-h4-make-37', 'cv-pillword-professional-39'],
    [4, 'mac', null, 'next line', 'cv-pillword-professional-39', 'cv-pillword-cv-41'],
    [5, 'mac', MAC_SHOT, 'same line', 'cv-h5-create-44', 'cv-pillword-cover-46'],
  ];
  const wrong: string[] = [];
  for (const [n, format, shot, where, first, second] of cases) {
    const design = await bundledBoard('cvcraft-resume', n);
    const source = shot ? withOwnShots(design, format, shot) : design;
    const out = onDevice(source, format);
    const a = boxOf(placed(out, first));
    const b = boxOf(placed(out, second));
    const right = where === 'same line' ? onOneLine(a, b) && b.x >= a.x : onTheNextLine(a, b);
    if (!right) wrong.push(`b${n} ${format}${shot ? ' with its own screenshot' : ''}: ${second} is not on the ${where} of ${first}`);
  }
  assert.deepEqual(wrong, []);
});

test('text the design set on a card stays on it', async () => {
  // CVCraft's white card holds every word and the phone, short of the size
  // that makes it the background. Scaled with the phone, it came out
  // narrower than the headline set again over it, and on an iPad the first
  // letters of "Export", "Make" and "Ease" sat on the dark background.
  const wrong: string[] = [];
  for (const [format, shot] of [['ipad-pro-13', null], ['android', null], ['mac', MAC_SHOT], ['ipad-pro-13', IPAD_SHOT]] as const) {
    for (const n of [1, 3, 4, 5, 6]) {
      const design = await bundledBoard('cvcraft-resume', n);
      const source = shot ? withOwnShots(design, format, shot) : design;
      const out = onDevice(source, format);
      const card = boxOf(out.elements.find((el) => el.id.startsWith('cv-white-card'))!);
      for (const el of out.elements.filter((el) => el.type === 'text')) {
        const box = boxOf(el);
        const share = overlaps(box, card) / Math.max(1, box.width * box.height);
        if (share < 0.98) wrong.push(`b${n} ${format}${shot ? ' with its own screenshot' : ''}: ${el.id} is ${Math.round(share * 100)}% on the card`);
      }
    }
  }
  assert.deepEqual(wrong, []);
});

/** How far a box runs past the edges of a w by h artboard, after a 2 px allowance. */
const runsOff = (b: Bounds, w: number, h: number) => Math.max(0, -b.x - 2, -b.y - 2, b.x + b.width - w - 2, bottomOf(b) - h - 2);
/** The share of `a` that lies on `b`. */
const shareOn = (a: Bounds, b: Bounds) => overlaps(a, b) / Math.max(1, a.width * a.height);

/** The design's `words` that the layout `out` runs into each other further than the design did. */
function runTogether(out: ArtboardState, words: ArtboardElement[]): string[] {
  const found: string[] = [];
  for (const word of words) {
    for (const other of words) {
      if (other === word) continue;
      const apart = shareOn(boxOf(word), boxOf(other));
      const together = shareOn(boxOf(placed(out, word.id)), boxOf(placed(out, other.id)));
      if (together > apart + 0.15) found.push(`${word.id} is ${Math.round(together * 100)}% over ${other.id}`);
    }
  }
  return found;
}

test('the card a phone stands on stays on the artboard when the phone becomes a MacBook', async () => {
  // CVCraft's phone stands on a white card that also holds the headline.
  // Taken for something riding on the phone, the card moved with the MacBook
  // and hung 51 to 81 px off the bottom of the artboard.
  const wrong: string[] = [];
  for (const n of [1, 3, 4, 5, 6]) {
    const design = await bundledBoard('cvcraft-resume', n);
    const out = onDevice(withOwnShots(design, 'mac', MAC_SHOT), 'mac');
    const card = out.elements.find((el) => el.id.startsWith('cv-white-card'))!;
    const off = runsOff(boxOf(card), out.size.width, out.size.height);
    if (off > 0) wrong.push(`b${n}: ${card.id} runs ${Math.round(off)} px off the artboard`);
  }
  assert.deepEqual(wrong, []);
});

test('a background under the phone is not taken for a card the phone stands on', async () => {
  // Somnia's sky, Scrappi's paper, Traceberry's rays and Clacksum's grid hold
  // the phone and the headline the way CVCraft's card does, but they cover
  // the artboard. Left behind like the card, no layout fitted any more and the
  // artboard was only shrunk.
  const cases: Array<[string, number, DeviceFormat, { width: number; height: number }]> = [
    ['somnia-sleep', 4, 'mac', MAC_SHOT],
    ['scrappi-journal', 1, 'mac', MAC_SHOT],
    ['traceberry-drawing', 4, 'ipad-pro-13', IPAD_SHOT],
    ['clacksum-calculator', 5, 'ipad-pro-13', IPAD_SHOT],
  ];
  const wrong: string[] = [];
  for (const [slug, n, format, shot] of cases) {
    const design = await bundledBoard(slug, n);
    const plan = planFor(withOwnShots(design, format, shot), format, { measure: fakeMeasure });
    if (!plan || plan.fellBack) wrong.push(`${slug} b${n} ${format}: shrunk to fit, not laid out again`);
  }
  assert.deepEqual(wrong, []);
});

test('a shadow picture has the shape of the device it lies under, and changes nothing else in the layout', async () => {
  // Scrappi's phones each lie on a picture of a soft shadow. Behind a MacBook
  // it kept the phone's shape and stood out above and below the lid.
  const wrong: string[] = [];
  let seen = 0;
  const shadowed = (el: ArtboardElement) => el.type === 'image' && el.name === 'paper shadow';
  for (const [format, shot] of [['mac', MAC_SHOT], ['ipad-pro-13', IPAD_SHOT]] as const) {
    for (const n of [1, 2, 3, 4, 5]) {
      const design = withOwnShots(await bundledBoard('scrappi-journal', n), format, shot);
      const out = onDevice(design, format);
      // The same artboard with the pictures no longer called shadows, so nothing fits them.
      const unnamed = {
        ...design,
        elements: design.elements.map((el) => (shadowed(el) ? { ...el, name: 'soft', imageSrc: '/soft.png' } : el)) as ArtboardElement[],
      };
      const plain = onDevice(unnamed, format);
      for (const [i, el] of out.elements.entries()) {
        if (shadowed(el)) continue;
        assert.deepEqual(el, plain.elements[i], `b${n} ${format}: ${el.id} moved with a shadow`);
      }
      // Each shadow is drawn with the device turned as it is.
      const share = (board: ArtboardState, shadow: ArtboardElement) => {
        const device = board.elements.find((el) => el.type === 'device' && (el.rotation || 0) === (shadow.rotation || 0))!;
        const [w, h] = [device.size.width * (device.scale || 1), device.size.height * (device.scale || 1)];
        const [sw, sh] = [shadow.size.width * (shadow.scale || 1), shadow.size.height * (shadow.scale || 1)];
        return [sw / w, sh / h, (shadow.position.x + sw / 2 - device.position.x - w / 2) / w];
      };
      for (const shadow of design.elements.filter(shadowed)) {
        seen += 1;
        const was = share(design, shadow);
        const now = share(out, out.elements.find((el) => el.id === shadow.id)!);
        if (Math.abs(now[0] - was[0]) > 0.01 || Math.abs(now[1] - was[1]) > 0.01 || Math.abs(now[2] - was[2]) > 0.05)
          wrong.push(`b${n} ${format} ${shadow.id}: ${now.map((v) => v.toFixed(2))}, was ${was.map((v) => v.toFixed(2))}`);
      }
    }
  }
  assert.equal(seen, 16, 'Scrappi has 8 shadow pictures');
  assert.deepEqual(wrong, []);
});

test('cards on a phone that becomes a MacBook wider than the artboard stay on it, each in one piece', async () => {
  // A MacBook in the phone's place is wider than the artboard. Each layer on
  // the phone kept its own share of the frame, so Calora's calorie card and
  // macro chips and Kinloom's event cards ran off the artboard and were then
  // read as parked there. A card's words moved apart too: "562" fell onto
  // "kcal left".
  const cases: Array<[string, number, string[]]> = [
    ['calora-macros', 1, ['cm_rect_10', 'cm_rect_14', 'cm_rect_19', 'cm_rect_24', 'cm_rect_29']],
    ['kinloom-family', 2, ['kl-b2-tidy-body', 'kl-b2-game-body']],
  ];
  const wrong: string[] = [];
  for (const [slug, n, cards] of cases) {
    const design = await bundledBoard(slug, n);
    const out = onDevice(withOwnShots(design, 'mac', MAC_SHOT), 'mac');
    for (const id of cards) {
      const was = boxOf(placed(design, id));
      const now = boxOf(placed(out, id));
      const off = runsOff(now, out.size.width, out.size.height);
      if (off > 0) wrong.push(`${slug} b${n}: ${id} runs ${Math.round(off)} px off the artboard`);
      const words = design.elements.filter((el) => el.type === 'text' && shareOn(boxOf(el), was) >= 0.9);
      assert.ok(words.length > 0, `${slug} b${n}: no text on ${id}`);
      for (const word of words) {
        const on = shareOn(boxOf(placed(out, word.id)), now);
        if (on < 0.9) wrong.push(`${slug} b${n}: ${word.id} is ${Math.round(on * 100)}% on ${id}`);
      }
      for (const found of runTogether(out, words)) wrong.push(`${slug} b${n}: ${found}`);
    }
  }
  assert.deepEqual(wrong, []);
});

test('a grouped card on a phone stays together when the phone becomes an iPad or a MacBook', async () => {
  // Strutly's leaderboard row and Voxlark's voice card are groups over the
  // phone. Each layer moved by its own share of the frame, so on a Mac
  // "18,204" lay over "steps" and "Mara" over its "Female" tag, and on an iPad
  // the row's rank, picture and step count drifted apart.
  const cases: Array<[string, number, DeviceFormat, { width: number; height: number }, string]> = [
    ['strutly-steps', 3, 'mac', MAC_SHOT, 'st3_row'],
    ['strutly-steps', 3, 'ipad-pro-13', IPAD_SHOT, 'st3_row'],
    ['voxlark-voices', 2, 'mac', MAC_SHOT, 'vx2_card'],
    ['voxlark-voices', 2, 'ipad-pro-13', IPAD_SHOT, 'vx2_card'],
  ];
  const wrong: string[] = [];
  for (const [slug, n, format, shot, group] of cases) {
    const design = await bundledBoard(slug, n);
    const out = onDevice(withOwnShots(design, format, shot), format);
    const members = design.elements.filter((el) => el.groupId === group);
    const words = members.filter((el) => el.type === 'text');
    assert.ok(words.length > 1, `${slug} b${n}: no words in ${group}`);
    for (const found of runTogether(out, words)) wrong.push(`${slug} b${n} ${format}: ${found}`);
    // Each member where the first one puts it, at the card's new scale.
    const [first, ...rest] = members;
    const k = boxOf(placed(out, first.id)).width / boxOf(first).width;
    for (const el of rest) {
      const dx = boxOf(placed(out, el.id)).x - boxOf(placed(out, first.id)).x - (boxOf(el).x - boxOf(first).x) * k;
      const dy = boxOf(placed(out, el.id)).y - boxOf(placed(out, first.id)).y - (boxOf(el).y - boxOf(first).y) * k;
      if (Math.abs(dx) > 2 || Math.abs(dy) > 2) wrong.push(`${slug} b${n} ${format}: ${el.id} is ${Math.round(dx)} px across and ${Math.round(dy)} px down from its place on the card`);
    }
  }
  assert.deepEqual(wrong, []);
});

test('cards stacked on a phone keep their words apart on a MacBook half its height', async () => {
  // A MacBook in a phone's place is about half the phone's height, and what
  // rides on the frame keeps its size, so cards stacked on the phone come
  // closer together than they are tall. Snugmallow's streak card came down
  // over the words of its mood card, Tanzy's reminder over the app's name, and
  // Repwell's workout card over the weight card under it.
  const wrong: string[] = [];
  for (const [slug, n] of [['snugmallow-meditation', 5], ['tanzy-tan', 6], ['repwell-fitness', 1]] as const) {
    const design = await bundledBoard(slug, n);
    const out = onDevice(withOwnShots(design, 'mac', MAC_SHOT), 'mac');
    const words = design.elements.filter((el) => el.type === 'text' && !el.hidden);
    for (const found of runTogether(out, words)) wrong.push(`${slug} b${n}: ${found}`);
  }
  assert.deepEqual(wrong, []);
});

test("a badge on a card's edge stays on that edge when the phone becomes an iPad or a MacBook", async () => {
  // Lavish's "Recognized" pill lies across the top edge of the wish card
  // under the phone, under half of it on the card. Moved apart from the card,
  // it came down over the card's words.
  const wrong: string[] = [];
  for (const [format, shot] of [['mac', MAC_SHOT], ['ipad-pro-13', IPAD_SHOT]] as const) {
    const design = await bundledBoard('lavish-creator-wishlist', 3);
    const out = onDevice(withOwnShots(design, format, shot), format);
    const [pillWas, cardWas] = ['lv-b3-recognized', 'lv-b3-card'].map((id) => boxOf(placed(design, id)));
    const [pill, card] = ['lv-b3-recognized', 'lv-b3-card'].map((id) => boxOf(placed(out, id)));
    const k = card.width / cardWas.width;
    const dx = pill.x - card.x - (pillWas.x - cardWas.x) * k;
    const dy = pill.y - card.y - (pillWas.y - cardWas.y) * k;
    if (Math.abs(dx) > 2 || Math.abs(dy) > 2) wrong.push(`${format}: the pill is ${Math.round(dx)} px across and ${Math.round(dy)} px down from its place on the card`);
  }
  assert.deepEqual(wrong, []);
});

test('stickers scattered round a phone stay on the artboard when it becomes an iPad or a MacBook', async () => {
  // Repwell's flying food is one group spread round the phone, not a card:
  // moved as one piece by its middle, the tomato at its far left ran off the
  // artboard. Roamo's flags are grouped with the flight path drawn through
  // them, whose box covers them all; taken for a card, the UK flag ran off a
  // Mac's artboard. Roamo was redrawn on 21 Dec 2026 without the flags, so
  // the board as it was is kept as a fixture.
  const cases: Array<[string, () => Promise<ArtboardState>, string, DeviceFormat, { width: number; height: number }]> = [
    ['repwell-fitness b3', () => bundledBoard('repwell-fitness', 3), 'rw-b3-tomato', 'mac', MAC_SHOT],
    ['repwell-fitness b3', () => bundledBoard('repwell-fitness', 3), 'rw-b3-tomato', 'ipad-pro-13', IPAD_SHOT],
    ['first roamo-esim b2', () => fixtureBoard('roamo-esim-first-board-2'), 'rm-b2-flag-uk', 'mac', MAC_SHOT],
  ];
  const wrong: string[] = [];
  for (const [label, load, id, format, shot] of cases) {
    const design = await load();
    const out = onDevice(withOwnShots(design, format, shot), format);
    const off = runsOff(boxOf(placed(out, id)), out.size.width, out.size.height);
    if (off > 0) wrong.push(`${label} ${format}: ${id} runs ${Math.round(off)} px off the artboard`);
  }
  assert.deepEqual(wrong, []);
});

test('clouds scattered round a phone leave the MacBook its size', async () => {
  // Strutly's two clouds are one group, one on each side of the phone. The
  // swap carried the one on the phone along with it, the rest of the group
  // followed it into the devices' picture, and that picture was as tall as
  // the sky: the MacBook came out half the size.
  const design = await bundledBoard('strutly-steps', 2);
  const out = onDevice(withOwnShots(design, 'mac', MAC_SHOT), 'mac');
  const width = boxOf(placed(out, 'st2_phone')).width;
  assert.ok(width >= out.size.width * 0.4, `the MacBook is ${Math.round(width)} px wide on a ${out.size.width} px artboard`);
});

test('a sparkle grouped with the mascot on a phone stays with it on the MacBook', async () => {
  // Tanzy's sparkles are grouped with the mascot that sits on the phone. The
  // far one lies inside the box the phone's picture already spans, so it
  // costs that picture nothing. Left out of it like Strutly's far cloud, it
  // floated off alone at more than twice its size.
  const design = await bundledBoard('tanzy-tan', 5);
  const out = onDevice(withOwnShots(design, 'mac', MAC_SHOT), 'mac');
  const [mascotWas, sparkWas] = ['tz5_mascot', 'tz5_spark_1'].map((id) => boxOf(placed(design, id)));
  const [mascot, spark] = ['tz5_mascot', 'tz5_spark_1'].map((id) => boxOf(placed(out, id)));
  const k = mascot.width / mascotWas.width;
  const size = spark.width / (sparkWas.width * k);
  assert.ok(size > 0.8 && size < 1.25, `the sparkle is ${size.toFixed(2)} of its size beside the mascot`);
  const dx = spark.x - mascot.x - (sparkWas.x - mascotWas.x) * k;
  const dy = spark.y - mascot.y - (sparkWas.y - mascotWas.y) * k;
  assert.ok(Math.hypot(dx, dy) < 300, `the sparkle is ${Math.round(dx)} px across and ${Math.round(dy)} px down from its place by the mascot`);
});

test('a note drawn with its burst and its arrow into the phone stays one callout on the MacBook', async () => {
  // Pollnest's "from $0.50 each!" is one group with the burst beside it and
  // the arrow from it into the phone, all drawn touching. The swap carried
  // the arrow off with the frame. Taken for a group scattered round the phone
  // like Strutly's clouds, the rest stayed out of the devices' picture: the
  // note went beside the headline and the burst landed in it.
  const design = await bundledBoard('pollnest-surveys', 3);
  const out = onDevice(withOwnShots(design, 'mac', MAC_SHOT), 'mac');
  const [title, note, burst] = ['pn3_title', 'pn3_note', 'pn3_burst'].map((id) => boxOf(placed(out, id)));
  assert.equal(overlaps(burst, title), 0, 'the burst lies on the headline');
  assert.equal(overlaps(note, title), 0, 'the note lies on the headline');
  assert.ok(overlaps(burst, note) > 0, 'the burst is apart from the note it was drawn against');
});

test('a caption on a full-width picture behind the phone stays on it on the MacBook', async () => {
  // Snugmallow's mascot peeks up from the bottom edge behind the phone, as
  // wide as the artboard, with its caption on it. That wide it reads as a
  // band, and the band went with the devices without its caption, which was
  // set as a row of its own under the MacBook. The mascot came off the
  // bottom edge and its flat foot showed.
  const design = await bundledBoard('snugmallow-meditation', 3);
  const out = onDevice(withOwnShots(design, 'mac', MAC_SHOT), 'mac');
  const peek = boxOf(placed(out, 'sn-b3-peek'));
  const caption = boxOf(placed(out, 'sn-b3-caption'));
  assert.ok(shareOn(caption, peek) > 0.95, `the caption is ${Math.round(shareOn(caption, peek) * 100)}% on the mascot`);
  assert.ok(bottomOf(peek) >= out.size.height - 2, `the mascot stops ${Math.round(out.size.height - bottomOf(peek))} px above the bottom edge`);
});

test("the words on a panel drawn over the phone's foot stay on it on every device", async () => {
  // Tanzy's label and title sit on the cream panel that hides the phone's
  // foot. Read as on the phone, the label was carried with the frame onto the
  // MacBook's base and the iPad's screen. Read as rows, on a Mac both went to
  // the text column, off the panel.
  const design = await bundledBoard('tanzy-tan', 4);
  const wrong: string[] = [];
  const formats = [
    ['mac', MAC_SHOT],
    ['ipad-pro-13', IPAD_SHOT],
    ['ipad-11', { width: 1668, height: 2420 }],
    ['tablet-7', { width: 800, height: 1280 }],
    ['tablet-10', { width: 1600, height: 2560 }],
  ] as const;
  for (const [format, shot] of formats) {
    const out = onDevice(withOwnShots(design, format, shot), format);
    const [panel, label, title] = ['tz4_panel', 'tz4_label', 'tz4_title'].map((id) => boxOf(placed(out, id)));
    for (const [name, box] of [['label', label], ['title', title]] as const) {
      const on = shareOn(box, panel);
      if (on < 0.95) wrong.push(`${format}: the ${name} is ${Math.round(on * 100)}% on the panel`);
    }
    if (bottomOf(label) > title.y) wrong.push(`${format}: the label is not above the title`);
  }
  assert.deepEqual(wrong, []);
});

/** A phone whose foot a panel hides, a label and a title on the panel (Tanzy's fourth artboard). */
function footBoard(options: { behind?: boolean; otherGroup?: boolean; short?: boolean } = {}): ArtboardState {
  const device = phone('phone', 303, 400, 600, 1500);
  const panel = rect('panel', -40, options.short ? 1950 : 1750, 1286, 900, { fillColor: '#fff3e0', groupId: 'foot' });
  const group = options.otherGroup ? 'words' : 'foot';
  return board([
    text('head', 'Plan your day in the sun', 80, 120, 1046, 200, 30),
    ...(options.behind ? [panel, device] : [device, panel]),
    { ...text('label', 'Built for sunny days', 60, 2050, 1086, 80, 14), groupId: group },
    { ...text('title', 'Burn-free days', 40, 2160, 1126, 300, 40), groupId: group },
  ]);
}

test("only the words on a strip of their own group drawn over the phone go with it", () => {
  // The rule that keeps Tanzy's label and title on their panel. Words on a
  // strip behind the phone, on a strip of another group, or on one that stops
  // above the phone stay the design's rows.
  const heroWords = (design: ArtboardState) =>
    readBoard(design)
      .hero.filter((item) => item.el.type === 'text')
      .map((item) => item.el.id)
      .sort();
  assert.deepEqual(heroWords(footBoard()), ['label', 'title']);
  assert.deepEqual(heroWords(footBoard({ behind: true })), [], 'a strip behind the phone');
  assert.deepEqual(heroWords(footBoard({ otherGroup: true })), [], "a strip of another group");
  assert.deepEqual(heroWords(footBoard({ short: true })), [], 'a strip clear of the phone');
});

test("a wave behind the phone takes the words on it into the devices' picture", () => {
  // A strip that cannot stretch goes with the devices it lies behind, and so
  // do the words of its own group on it. Snugmallow's caption on the mascot
  // peeking up in front of the phone is now kept by the strip rule above, so
  // this wave is drawn behind the phone, where only this rule keeps it.
  const design = board([
    text('head', 'Calm in five minutes a day', 80, 120, 1046, 300, 30),
    rect('wave', -40, 1700, 1286, 922, { shapeType: 'circle', fillColor: '#c7d2fe', groupId: 'wave' }),
    phone('phone', 303, 400, 600, 1600),
    { ...text('caption', 'Daily calm that fits you', 103, 2200, 1000, 200, 30), groupId: 'wave' },
  ]);
  const hero = readBoard(design).hero.map((item) => item.el.id);
  assert.ok(hero.includes('wave'), 'the wave is not with the phone');
  assert.ok(hero.includes('caption'), 'the caption is not with its wave');
});

test('a glow on a wide ring behind the phone still rides with it onto the MacBook', () => {
  // Only a strip drawn over the frame keeps what is on it from riding with the
  // frame. Loopmate's blue glow lies on the widest of its rings, both drawn
  // behind the phone. Read off the frame before the swap, which the swapped
  // layers no longer hold, every strip counted as drawn over it, and the glow
  // stayed behind when the phone became an iPad or a MacBook.
  const device = phone('phone', 403, 500, 400, 1300);
  const design = board([
    rect('ring', -377, -75, 1960, 1960, { fillColor: '#dbeafe', groupId: 'bg' }),
    rect('glow', 500, 300, 600, 600, { fillColor: '#93c5fd', groupId: 'bg' }),
    device,
    text('head', 'Find help when it suits you', 80, 2000, 1046, 300, 30),
  ]);
  const out = onDevice(withOwnShots(design, 'mac', MAC_SHOT), 'mac');
  const share = (box: Bounds, frame: Bounds) => ({
    x: (box.x + box.width / 2 - frame.x) / frame.width,
    y: (box.y + box.height / 2 - frame.y) / frame.height,
  });
  const was = share(boxOf(placed(design, 'glow')), boxOf(device));
  const now = share(boxOf(placed(out, 'glow')), boxOf(placed(out, 'phone')));
  assert.ok(
    Math.abs(now.x - was.x) < 0.1 && Math.abs(now.y - was.y) < 0.1,
    `the glow's middle is ${now.x.toFixed(2)}, ${now.y.toFixed(2)} of the MacBook, was ${was.x.toFixed(2)}, ${was.y.toFixed(2)} of the phone`
  );
});

test("the buttons on a phone's sides do not stay beside the MacBook it becomes", async () => {
  // Drawn just outside the rim, they were left at the phone's sides as loose slivers.
  const wrong: string[] = [];
  for (const [slug, n] of [['postie-cards', 4], ['lavish-creator-wishlist', 1], ['paylark-benefits', 1]] as const) {
    const design = await bundledBoard(slug, n);
    assert.ok(design.elements.some((el) => el.name === 'Side button'), `${slug} b${n} has side buttons`);
    const out = onDevice(withOwnShots(design, 'mac', MAC_SHOT), 'mac');
    for (const el of out.elements) if (el.name === 'Side button') wrong.push(`${slug} b${n}: ${el.id}`);
  }
  assert.deepEqual(wrong, []);
});

/** The share of box `a` inside the turned rectangle `el` is drawn in, sampled on a grid. */
function shareUnder(a: Bounds, el: ArtboardElement): number {
  const s = el.scale || 1;
  const w = el.size.width * s;
  const h = el.size.height * s;
  const cx = el.position.x + w / 2;
  const cy = el.position.y + h / 2;
  const r = ((el.rotation || 0) * Math.PI) / 180;
  let hit = 0;
  for (let i = 0; i < 12; i += 1) {
    for (let j = 0; j < 12; j += 1) {
      const px = a.x + ((i + 0.5) / 12) * a.width - cx;
      const py = a.y + ((j + 0.5) / 12) * a.height - cy;
      const u = px * Math.cos(r) + py * Math.sin(r);
      const v = -px * Math.sin(r) + py * Math.cos(r);
      if (Math.abs(u) <= w / 2 && Math.abs(v) <= h / 2) hit += 1;
    }
  }
  return hit / 144;
}

test('press logos beside a tilted phone stay on the artboard and clear of the iPad it becomes', async () => {
  // Breathora lists press names under its headline, beside a phone turned 10
  // degrees whose box reaches over them. Carried with the phone, they ran 63
  // px off the left edge of an iPad. Left where they were, the iPad grew over
  // them. The last one, "healthbeat", is partly under the phone in the design
  // itself.
  const design = await bundledBoard('breathora-breathing', 1);
  const out = onDevice(withOwnShots(design, 'ipad-pro-13', IPAD_SHOT), 'ipad-pro-13');
  const device = placed(out, 'breathora-b1-phone-11');
  const wrong: string[] = [];
  for (const id of ['breathora-b1-press-daily-7', 'breathora-b1-press-verve-8', 'breathora-b1-press-fortena-9']) {
    const box = boxOf(placed(out, id));
    const under = shareUnder(box, device);
    const off = runsOff(box, out.size.width, out.size.height);
    if (under > 0.1) wrong.push(`${id} is ${Math.round(under * 100)}% under the iPad`);
    if (off > 0) wrong.push(`${id} runs ${Math.round(off)} px off the artboard`);
  }
  assert.deepEqual(wrong, []);
});

test('the last press name beside a tilted phone stays in the column with the others', async () => {
  // "healthbeat" lies a third inside the phone's own box read unturned, but
  // under a third on the phone as drawn. Taken for a label on the phone, it
  // went with the phone and left the column, partly under the frame.
  const ids = ['daily-7', 'verve-8', 'fortena-9', 'healthbeat-10'].map((name) => `breathora-b1-press-${name}`);
  const wrong: string[] = [];
  for (const [format, shot] of [['mac', MAC_SHOT], ['ipad-pro-13', IPAD_SHOT], ['tablet-7', { width: 800, height: 1280 }]] as const) {
    const design = await bundledBoard('breathora-breathing', 1);
    const out = onDevice(withOwnShots(design, format, shot), format);
    const [first, , fortena, last] = ids.map((id) => boxOf(placed(out, id)));
    if (Math.abs(last.x - first.x) > out.size.width * 0.01) wrong.push(`${format}: healthbeat starts ${Math.round(last.x - first.x)} px from the column`);
    if (last.y < fortena.y + fortena.height) wrong.push(`${format}: healthbeat is not under Fortena`);
    const under = shareUnder(last, placed(out, 'breathora-b1-phone-11'));
    if (under > 0.1) wrong.push(`${format}: healthbeat is ${Math.round(under * 100)}% under the frame`);
  }
  assert.deepEqual(wrong, []);
});

test('text beside a turned phone stays clear of the MacBook turned the same way', async () => {
  // Swapped in, a MacBook turned like the phone lies across the text beside
  // it, until the layout moves them apart. Measured against that MacBook as
  // turned, the text read as a label on it: Streamio's "Your personal movie
  // library" was printed over the MacBook's corner.
  const wrong: string[] = [];
  for (const [slug, n, id, device] of [
    ['streamio-movies', 1, 'tpl_st_ab1_subhead', 'tpl_st_ab1_device'],
    ['blogio-articles', 1, 'bg_b1_s', 'el_1783885237130_leh9t'],
    ['endless-podcasts', 1, 'tpl_ep_ab1_tagline', 'tpl_ep_ab1_device'],
  ] as const) {
    const design = await bundledBoard(slug, n);
    const out = onDevice(withOwnShots(design, 'mac', MAC_SHOT), 'mac');
    const under = shareUnder(boxOf(placed(out, id)), placed(out, device));
    if (under > 0.1) wrong.push(`${slug} b${n}: ${id} is ${Math.round(under * 100)}% under the MacBook`);
  }
  assert.deepEqual(wrong, []);
});

test('a word on a pill keeps the pill to its size, and its side of the headline in a column', async () => {
  // Beside the phone on a Mac, "to PDF" and "CV" were given a longer line
  // like any text, so their pills grew half again as wide, and centred by
  // the word's own alignment, "CV" sat in the middle of the text column
  // under a headline that keeps left.
  const wrong: string[] = [];
  for (const [n, word, pill, lineStart] of [
    [3, 'cv-pillword-topdf-34', 'cv-pill-topdf-33', 'cv-h3-export-your-31'],
    [4, 'cv-pillword-cv-41', 'cv-pill-cv-40', 'cv-h4-make-37'],
    [4, 'cv-pillword-professional-39', 'cv-pill-professional-38', 'cv-h4-make-37'],
  ] as const) {
    const design = await bundledBoard('cvcraft-resume', n);
    const out = onDevice(design, 'mac');
    // As wide as the word's type grew, no wider.
    const k = (placed(out, word) as TextElementProps).fontSize / (placed(design, word) as TextElementProps).fontSize;
    const wider = boxOf(placed(out, pill)).width / (boxOf(placed(design, pill)).width * k);
    if (Math.abs(wider - 1) > 0.05) wrong.push(`b${n}: ${pill} is ${Math.round(wider * 100)}% as wide as its word's type makes it`);
    const left = boxOf(placed(out, lineStart)).x;
    if (Math.abs(boxOf(placed(out, word)).x - left) > out.size.width * 0.01) wrong.push(`b${n}: ${word} starts ${Math.round(boxOf(placed(out, word)).x - left)} px from the headline's left edge`);
  }
  assert.deepEqual(wrong, []);
});

test('a row of chips beside a tilted phone stays one row', async () => {
  // Plannio's "31", "17" and a tick sit in a row under its headline, beside
  // a phone turned 19 degrees. The phone's own box, upright, takes in the
  // last two, so they went with the phone and "31" stayed under the headline.
  const wrong: string[] = [];
  for (const format of ['ipad-pro-13', 'android', 'mac'] as const) {
    const design = await bundledBoard('plannio-student', 1);
    const out = onDevice(design, format);
    const chips = ['ps_rect_2', 'ps_rect_4', 'ps_rect_6'].map((id) => boxOf(placed(out, id)));
    for (let i = 1; i < chips.length; i += 1) {
      const gap = chips[i].x - (chips[i - 1].x + chips[i - 1].width);
      if (!onOneLine(chips[i - 1], chips[i]) || gap < 0 || gap > chips[i].width) {
        wrong.push(`${format}: chip ${i + 1} is ${Math.round(gap)} px across and ${Math.round(chips[i].y - chips[i - 1].y)} px down from chip ${i}`);
      }
    }
  }
  assert.deepEqual(wrong, []);
});

test('without a measure, text keeps its line breaks and is only scaled', () => {
  const source = headlineAndPhone();
  const ipad = onDevice(source, 'ipad-pro-13', null);
  const title = placed(ipad, 'title') as TextElementProps;
  const ft = Math.sqrt((2064 / 1206) * (2752 / 2622));
  assert.ok(Math.abs(title.size.width - 1046 * ft) < 0.01);
  assert.ok(Math.abs(title.size.height - 300 * ft) < 0.01);
});

test("an iPhone screenshot stays in an iPhone on the iPad, and an iPad screenshot gets an iPad", () => {
  const shot = { screenshotSrc: 'asset:asset_phone', naturalScreenshotWidth: 1206, naturalScreenshotHeight: 2622 };
  const source = headlineAndPhone([], shot);
  const target = deviceSetTarget('ipad-pro-13')!;
  assert.equal(framesOn(source, target).size, 0, 'the iPhone keeps its frame');
  assert.equal((placed(onDevice(source, 'ipad-pro-13'), 'phone') as DeviceFrameElementProps).deviceType, 'iphone-15');

  const withIpadShot = withBoardSet([source], 'b1', 'ipad-pro-13', (set) =>
    withScreen(set, 'phone', null, { screenshotSrc: 'asset:asset_ipad', naturalScreenshotWidth: 2064, naturalScreenshotHeight: 2752 })
  )[0];
  assert.equal(framesOn(withIpadShot, target).get('phone'), 'ipad-pro-13');
  const ipad = onDevice(withIpadShot, 'ipad-pro-13');
  const device = placed(ipad, 'phone') as DeviceFrameElementProps;
  assert.equal(device.deviceType, 'ipad-pro-13');
  assert.equal(device.screenshotSrc, 'asset:asset_ipad');
  assert.equal(device.naturalScreenshotWidth, 2064);
  // The base design is untouched.
  assert.equal((placed(withIpadShot, 'phone') as DeviceFrameElementProps).screenshotSrc, 'asset:asset_phone');
});

test('Google Play phones swap an iPhone for its Android counterpart', () => {
  const android = onDevice(headlineAndPhone(), 'android');
  assert.deepEqual(android.size, { width: 1080, height: 1920 });
  const device = placed(android, 'phone') as DeviceFrameElementProps;
  assert.equal(device.deviceType, 'android-punch-hole');
  const title = boxOf(placed(android, 'title'));
  assert.ok(bottomOf(title) <= boxOf(device).y + 1);
});

test('a Mac screenshot turns the frame into a MacBook, under the text', () => {
  const source = withBoardSet([headlineAndPhone()], 'b1', 'mac', (set) =>
    withScreen(set, 'phone', null, { screenshotSrc: 'asset:asset_mac', naturalScreenshotWidth: 2880, naturalScreenshotHeight: 1800 })
  )[0];
  const plan = planFor(source, 'mac', { measure: fakeMeasure });
  assert.equal(plan?.frames.get('phone'), 'macbook');
  assert.equal(plan?.layout, 'stacked');
  const mac = boardOnDevice(source, plan!, source, 'mac', null, fakeMeasure);
  const laptop = boxOf(placed(mac, 'phone'));
  assert.ok(bottomOf(boxOf(placed(mac, 'sub'))) <= laptop.y + 1);
});

test('a phone cut off at the bottom becomes a MacBook that sits on the bottom edge, base and all', () => {
  // The phone leaves through the bottom of the design, as a hero phone often does.
  const design = board([
    text('title', 'Never forget anything', 80, 150, 1046, 300, 36),
    phone('phone', 150, 1210, 840, 1760),
  ]);
  const mac = onDevice(withOwnShot(design, 'mac', 2560, 1600), 'mac');
  const laptop = placed(mac, 'phone') as DeviceFrameElementProps;
  assert.equal(laptop.deviceType, 'macbook');
  assert.ok(bottomOf(boxOf(laptop)) <= 1600 + 1, `the MacBook ends at ${bottomOf(boxOf(laptop))}, below the artboard`);
  assert.ok(boxOf(laptop).y >= -1);
  // An iPad in the same place still runs off the bottom, the way the phone did.
  const ipad = onDevice(withOwnShot(design, 'ipad-pro-13', 2064, 2752), 'ipad-pro-13');
  assert.equal((placed(ipad, 'phone') as DeviceFrameElementProps).deviceType, 'ipad-pro-13');
  assert.ok(bottomOf(boxOf(placed(ipad, 'phone'))) > 2752 + 10);
  // A phone the design hung off a side edge keeps that side: the MacBook still
  // comes whole from top to bottom.
  const leaning = board([text('title', 'Never forget anything', 80, 150, 1046, 300, 36), phone('phone', -380, 900, 840, 1760)]);
  const side = boxOf(placed(onDevice(withOwnShot(leaning, 'mac', 2560, 1600), 'mac'), 'phone'));
  assert.ok(side.y >= -1 && bottomOf(side) <= 1601, `the MacBook is at ${JSON.stringify(side)}`);
});

test('a phone that comes down from the top becomes a MacBook that hangs from the top the same way, keyboard in view', () => {
  // Cut off at the top, a MacBook keeps the keyboard that makes it one. Made
  // smaller to fit the part of a phone that peeked in from the top, it came
  // out the size of an icon.
  const design = board([
    phone('phone', 182, -769, 841, 1688),
    text('caption', 'Personalized workouts', 182, 1210, 841, 338, 36),
  ]);
  const mac = onDevice(withOwnShot(design, 'mac', 2560, 1600), 'mac');
  const laptop = placed(mac, 'phone') as DeviceFrameElementProps;
  assert.equal(laptop.deviceType, 'macbook');
  const box = boxOf(laptop);
  assert.ok(box.y < -1, `the MacBook starts at ${Math.round(box.y)}, on the artboard`);
  assert.ok(bottomOf(box) > 1 && bottomOf(box) <= 1601, `its keyboard ends at ${Math.round(bottomOf(box))}`);
  assert.ok(box.width >= 1000, `the MacBook is ${Math.round(box.width)} wide`);
});

test('a phone that rises out of a ground of its own becomes a MacBook that rises out of it too', () => {
  // The ground, in the phone's group and drawn over it, hides the phone's foot
  // by design. Made smaller to bring its keyboard onto the artboard, the
  // MacBook took the ground line and the footnote on the ground up onto its
  // screen, while the ground stayed where it was.
  const design = board([
    text('title', 'Up to 12% yearly growth', 20, 132, 1166, 475, 40),
    phone('phone', 112, 890, 978, 2047, { groupId: 'phone-g' }),
    rect('ground', 0, 2378, 1206, 244, { groupId: 'phone-g', fillColor: '#e2e8f0' }),
    rect('line', 82, 2373, 1042, 10, { groupId: 'phone-g', fillColor: '#111111' }),
    text('footnote', 'Sample figures. Past returns do not guarantee future results', 100, 2440, 1006, 115, 12),
  ]);
  const mac = onDevice(withOwnShot(design, 'mac', 2560, 1600), 'mac');
  const laptop = placed(mac, 'phone') as DeviceFrameElementProps;
  assert.equal(laptop.deviceType, 'macbook');
  assert.ok(bottomOf(boxOf(laptop)) > 1601, 'the MacBook still rises out of the ground, its base under it');
  const ground = boxOf(placed(mac, 'ground'));
  const footnote = boxOf(placed(mac, 'footnote'));
  assert.ok(footnote.y >= ground.y - 1, `the footnote starts at ${Math.round(footnote.y)}, above the ground at ${Math.round(ground.y)}`);
});

test('a MacBook made smaller to fit keeps the layout the board gets without that', () => {
  // A headline over a tilted phone that runs off the bottom, on a swoosh: on
  // the Mac the text goes beside the devices. Read off the smaller MacBook,
  // the devices looked wider than tall and the board was stacked, with the
  // MacBook a quarter of the size in a corner.
  const design = board([
    rect('swoosh', -280, 985, 1776, 1219, { rotation: -10 }),
    text('title', 'Streetwear', 89, 113, 1028, 178, 43),
    text('starts', 'starts here', 215, 281, 776, 169, 39),
    rect('sparkle', 510, 600, 187, 188),
    text('on', 'on Kicksy', 290, 853, 795, 169, 41),
    phone('phone', 262, 1388, 841, 1688, { rotation: -20 }),
  ]);
  const plan = planFor(withOwnShot(design, 'mac', 2560, 1600), 'mac', {});
  assert.equal(plan?.frames.get('phone'), 'macbook');
  assert.equal(plan?.layout, 'beside');
  // Verda Eco's artboard 1: two isometric phones, only the lower one running
  // off the bottom. Made smaller, it alone changed the picture's shape, and
  // read that way the board was stacked.
  const iso = (id: string, x: number, y: number, scale: number) =>
    phone(id, x, y, 841.4, 450.13, { deviceType: 'iphone-17-pro-max', styleType: '3d-left', pose3d: 'isometric', rotation: 13, scale });
  const two = board([
    text('headline', 'Eco-\nfriendly', 86, 141, 1047, 441, 56.09),
    text('sub', 'Make conscious\ndecisions.', 90, 600, 916, 216, 21.5),
    iso('low', -86.95, 1598.12, 2.49),
    iso('high', -127.46, 772.89, 2.906),
  ]);
  let sources = [two];
  for (const id of ['low', 'high']) {
    sources = withBoardSet(sources, two.id, 'mac', (set) =>
      withScreen(set, id, null, { screenshotSrc: 'asset:own', naturalScreenshotWidth: 2560, naturalScreenshotHeight: 1600 })
    );
  }
  assert.equal(planFor(sources[0], 'mac', {})?.layout, 'beside');
});

test('a glow that only lay near the phone stays put when the MacBook is made smaller', () => {
  // The phone runs off the right and the bottom into the next screenshot, a
  // glow runs off the left, and a big number sits on the glow. The MacBook's
  // box is wider than the phone's: read off it, the glow rode along onto the
  // artboard, was taken for the picture the board is about, number and all,
  // and the number came out a third of its size.
  const design = board([
    rect('glow', -300, 1500, 1100, 1100, { spanArtboards: true }),
    text('title', 'Record every call', 92, 60, 900, 711, 52),
    phone('phone', 705, 747, 1757, 2417, { deviceType: 'iphone-17-pro', spanArtboards: true }),
    text('number', '2M+', 86, 1986, 800, 450, 70),
    text('caption', 'people record with Echoline', 96, 2338, 760, 220, 22),
  ]);
  // Set by the text's own boxes: with the stand-in measure the title is read
  // as taller and the board shrinks to fit whole instead.
  const mac = onDevice(withOwnShot(design, 'mac', 2560, 1600), 'mac', null);
  assert.equal((placed(mac, 'phone') as DeviceFrameElementProps).deviceType, 'macbook');
  const glow = boxOf(placed(mac, 'glow'));
  assert.ok(glow.x < 0, `the glow is at ${JSON.stringify(glow)}, inside the left edge`);
  const number = boxOf(placed(mac, 'number'));
  assert.ok(number.width >= 800 * 0.8, `the number is ${Math.round(number.width)} wide`);
});

test('a card on a phone keeps its text in place and in proportion when the MacBook is made smaller', () => {
  // The same phone and card twice: cut off at the bottom, where the MacBook is
  // made smaller to bring its base onto the artboard, and whole, where it is
  // not. Moved with the MacBook but left at their sizes, the card's layers
  // crowded in by as much as it shrank (Parsnap's card titles ran into their
  // bars), and the label's type stayed the size it was.
  const scene = (up: number) =>
    board([
      text('title', 'Never forget anything', 80, up === 0 ? 150 : 2150, 1046, 300, 36),
      phone('phone', 150, 1210 - up, 840, 1760),
      rect('card', 230, 1700 - up, 680, 300, { fillColor: '#ffffff' }),
      text('label', 'Water the plants', 260, 1720 - up, 620, 80, 20),
      rect('bar', 260, 1880 - up, 620, 60, { fillColor: '#16a34a' }),
    ]);
  const onMac = (design: ArtboardState) => {
    // Without a measure, so nothing fits the type to its box afterwards.
    const mac = onDevice(withOwnShot(design, 'mac', 2560, 1600), 'mac', null);
    const card = boxOf(placed(mac, 'card'));
    return {
      laptop: boxOf(placed(mac, 'phone')),
      label: (boxOf(placed(mac, 'label')).y - card.y) / card.height,
      bar: (boxOf(placed(mac, 'bar')).y - card.y) / card.height,
      type: (placed(mac, 'label') as TextElementProps).fontSize / card.width,
    };
  };
  const cut = onMac(scene(0));
  const whole = onMac(scene(1000));
  assert.ok(bottomOf(cut.laptop) <= 1601, `the MacBook ends at ${Math.round(bottomOf(cut.laptop))}`);
  const near = (a: number, b: number, what: string) =>
    assert.ok(Math.abs(a - b) < 0.02, `${what} is ${a.toFixed(3)} of the card, and ${b.toFixed(3)} where nothing shrank`);
  near(cut.label, whole.label, 'the label');
  near(cut.bar, whole.bar, 'the bar');
  assert.ok(Math.abs(cut.type / whole.type - 1) < 0.03, `the type is ${(cut.type / whole.type).toFixed(3)} of its size where nothing shrank`);
});

test('a card behind two phones stays in proportion to them when both MacBooks are made smaller', () => {
  // The card and both phones are one picture, made smaller as one. Made
  // smaller once for each MacBook it lay on, Postie's stamp card came out at
  // two thirds of its size behind them.
  const scene = (up: number) =>
    board([
      text('title', 'Send cards to everyone', 80, up === 0 ? 100 : 2250, 1046, 250, 36),
      rect('card', 150, 1500 - up, 900, 800),
      phone('left', 60, 1600 - up, 560, 1180),
      phone('right', 600, 1700 - up, 560, 1180),
    ]);
  const cardToLaptop = (design: ArtboardState) => {
    let sources = [design];
    for (const id of ['left', 'right']) {
      sources = withBoardSet(sources, design.id, 'mac', (set) =>
        withScreen(set, id, null, { screenshotSrc: 'asset:own', naturalScreenshotWidth: 2560, naturalScreenshotHeight: 1600 })
      );
    }
    const mac = onDevice(sources[0], 'mac', null);
    return boxOf(placed(mac, 'card')).width / boxOf(placed(mac, 'left')).width;
  };
  const cut = cardToLaptop(scene(0));
  const whole = cardToLaptop(scene(1000));
  assert.ok(cut >= whole * 0.99, `the card is ${cut.toFixed(3)} of a MacBook's width, and ${whole.toFixed(3)} where nothing shrank`);
});

/**
 * Blogio Articles artboard 3: a phone turned 60 degrees comes in from the
 * artboard before, over a headline and a caption, and a second phone stands
 * under them. The turned phone's upright box covers most of the artboard.
 */
function blogioThree(): ArtboardState {
  return board([
    rect('ring', 888, 2063, 654, 656, { shapeType: 'circle' }),
    phone('turned', -1589.62, -79.1, 729.21, 853.37, {
      deviceType: 'iphone-17-pro-max',
      styleType: '3d-right',
      pose3d: 'leaning',
      rotation: 60,
      scale: 2.6757,
    }),
    rect('dot', 112, 600, 41, 41, { shapeType: 'circle' }),
    text('title', 'Achieve Your Goals\nOne Step at a Time', 28, 159, 1150, 281, 32.72),
    text('caption', 'Save the stories that move you', 28, 488, 1150, 113, 20.57),
    phone('phone', 168.28, 693.95, 560.93, 1125.32, { scale: 1.55 }),
  ]);
}

/** A Mac screenshot added to those frames, as the Every device view adds one. */
function withMacShot(design: ArtboardState, frames: string[]): ArtboardState {
  let sources = [design];
  for (const id of frames) {
    sources = withBoardSet(sources, design.id, 'mac', (set) =>
      withScreen(set, id, null, { screenshotSrc: 'asset:own', naturalScreenshotWidth: 2560, naturalScreenshotHeight: 1600 })
    );
  }
  return sources[0];
}

/** The artboard on the Mac in the layout picked for it. */
function onMacAs(source: ArtboardState, layout: 'auto' | 'stacked'): ArtboardState {
  const plan = planFor(source, 'mac', { layout, measure: fakeMeasure });
  assert.ok(plan, 'no plan');
  return boardOnDevice(source, plan, source, 'mac', null, fakeMeasure);
}

const MAC_BOARD: Bounds = { x: 0, y: 0, width: 2560, height: 1600 };
const shownOn = (box: Bounds, frame: Bounds) => overlaps(box, frame) / Math.max(1, box.width * box.height);

test('a caption under a turned phone stays clear of the phone below it when both become MacBooks', () => {
  // With a Mac screenshot both become MacBooks, and the turned one is made
  // smaller to bring its base onto the artboard. Who rode which frame was
  // read again once that one was smaller: the caption rode the second as well
  // and was carried onto its screen, behind the MacBook.
  const mac = onDevice(withMacShot(blogioThree(), ['turned', 'phone']), 'mac');
  assert.equal((placed(mac, 'turned') as DeviceFrameElementProps).deviceType, 'macbook');
  assert.equal((placed(mac, 'phone') as DeviceFrameElementProps).deviceType, 'macbook');
  const caption = boxOf(placed(mac, 'caption'));
  const laptop = boxOf(placed(mac, 'phone'));
  assert.equal(overlaps(caption, laptop), 0, `the caption at ${JSON.stringify(caption)} runs into the MacBook at ${JSON.stringify(laptop)}`);
  assert.ok(caption.x >= 0 && caption.y >= 0 && caption.x + caption.width <= 2560 && bottomOf(caption) <= 1600, 'the caption is on the artboard');
});

test('one Mac screenshot on the turned phone leaves the caption clear of the phone beside it', () => {
  // The screenshot added to the turned phone only: it becomes a MacBook made
  // smaller, and the other stays a phone. The caption counted as on the turned
  // phone by that phone's upright box, so it was made smaller with the
  // MacBook and carried down under the phone, which kept its size.
  const mac = onDevice(withMacShot(blogioThree(), ['turned']), 'mac');
  const laptop = placed(mac, 'turned') as DeviceFrameElementProps;
  assert.equal(laptop.deviceType, 'macbook');
  assert.notEqual((placed(mac, 'phone') as DeviceFrameElementProps).deviceType, 'macbook');
  assert.ok(bottomOf(boxOf(laptop)) <= 1601, `the MacBook ends at ${Math.round(bottomOf(boxOf(laptop)))}, below the artboard`);
  const caption = boxOf(placed(mac, 'caption'));
  const phoneBox = boxOf(placed(mac, 'phone'));
  assert.equal(overlaps(caption, phoneBox), 0, `the caption at ${JSON.stringify(caption)} lies under the phone at ${JSON.stringify(phoneBox)}`);
  assert.ok(shownOn(caption, MAC_BOARD) > 0.999, `the caption at ${JSON.stringify(caption)} is cut off`);
});

test('with Stacked picked, both MacBooks and the caption stay on the artboard', () => {
  // Stacked keeps the turned MacBook off the left edge as the phone was, and
  // the caption with it. That is turned down for the scaled layout, since the
  // caption showed whole in the design. Judged after the MacBook was made
  // smaller, the caption already started off the artboard there, the check
  // passed it, and the caption and both MacBooks came out cut at the left.
  const mac = onMacAs(withMacShot(blogioThree(), ['turned', 'phone']), 'stacked');
  const caption = boxOf(placed(mac, 'caption'));
  assert.ok(shownOn(caption, MAC_BOARD) > 0.999, `the caption at ${JSON.stringify(caption)} is cut off`);
  const laptop = boxOf(placed(mac, 'phone'));
  assert.ok(shownOn(laptop, MAC_BOARD) > 0.98, `the MacBook at ${JSON.stringify(laptop)} is cut off`);
  assert.ok(shownOn(boxOf(placed(mac, 'turned')), MAC_BOARD) > 0.5, 'the turned MacBook is mostly off the artboard');
});

test('a phone apart from the MacBook keeps its place when the MacBook is made smaller', () => {
  // Droply's artboard 5: a phone hanging from the top, the headline, and a
  // phone rising from the bottom, which alone gets a Mac screenshot. Made
  // smaller with the whole hero, the MacBook pulled the upper phone down
  // across the headline between the two.
  const design = board([
    phone('top', 182.3, -1078.43, 560.93, 1125.32, { scale: 1.5 }),
    phone('bottom', 182.3, 1500.43, 560.93, 1125.32, { scale: 1.5 }),
    text('headline', 'TRACKING\nMADE SIMPLE', 56.09, 858.06, 1093.81, 393.86, 43),
  ]);
  for (const layout of ['auto', 'stacked'] as const) {
    const mac = onMacAs(withMacShot(design, ['bottom']), layout);
    const laptop = placed(mac, 'bottom') as DeviceFrameElementProps;
    assert.equal(laptop.deviceType, 'macbook');
    assert.ok(bottomOf(boxOf(laptop)) <= 1601, `${layout}: the MacBook ends at ${Math.round(bottomOf(boxOf(laptop)))}`);
    const headline = boxOf(placed(mac, 'headline'));
    for (const id of ['top', 'bottom']) {
      const device = boxOf(placed(mac, id));
      assert.equal(overlaps(headline, device), 0, `${layout}: the headline at ${JSON.stringify(headline)} runs into ${id} at ${JSON.stringify(device)}`);
    }
  }
});

test('a gesture on a phone that runs onto the next artboard is made smaller once with the MacBook', () => {
  // readBoard puts every gesture in the hero, and one that continues onto the
  // next artboard is among what crosses as well. Listed in both, it took the
  // MacBook's shrink twice. The tile beside it crosses the same way and is in
  // the hero's picture only once, so the two come out in the same proportion.
  const gesture = {
    id: 'gesture',
    type: 'gesture',
    gestureType: 'tap',
    color: '#ffffff',
    position: { x: 800, y: 1500 },
    size: { width: 500, height: 400 },
    rotation: 0,
    scale: 1,
    spanArtboards: true,
  } as ArtboardElement;
  const design = board([
    text('title', 'Never forget anything', 80, 150, 1046, 300, 36),
    phone('phone', 150, 1210, 840, 1760),
    gesture,
    rect('tile', 850, 2000, 500, 300, { spanArtboards: true }),
  ]);
  const mac = onDevice(withOwnShot(design, 'mac', 2560, 1600), 'mac', null);
  const laptop = placed(mac, 'phone') as DeviceFrameElementProps;
  assert.equal(laptop.deviceType, 'macbook');
  assert.ok(bottomOf(boxOf(laptop)) <= 1601, `the MacBook ends at ${Math.round(bottomOf(boxOf(laptop)))}`);
  const gestureShare = boxOf(placed(mac, 'gesture')).width / 500;
  const tileShare = boxOf(placed(mac, 'tile')).width / 500;
  assert.ok(Math.abs(gestureShare / tileShare - 1) < 0.01, `the gesture is ${gestureShare.toFixed(3)} of its size, the tile ${tileShare.toFixed(3)}`);
});

test('a MacBook wider than the artboard is not pinned to one side when it is made smaller', () => {
  // Inboxly's artboard 1: the phone hangs off the bottom and a little off the
  // right. The MacBook in its place is wider than the artboard. Made smaller
  // about its middle, it crossed the right edge only, and Stacked pinned it
  // there, cut off. Which sides it hangs off is read before it shrank.
  const design = board([
    rect('icon', 88.81, 103.15, 149.58, 150.04),
    text('headline', 'Get the\nbest results\nwith US', 88.81, 337.6, 981.63, 600.17, 41.13),
    phone('phone', 523.53, 1200.34, 560.93, 1125.32, { scale: 1.5 }),
  ]);
  const mac = onMacAs(withMacShot(design, ['phone']), 'stacked');
  const laptop = boxOf(placed(mac, 'phone'));
  assert.ok(laptop.x >= -1 && laptop.x + laptop.width <= 2561, `the MacBook at ${JSON.stringify(laptop)} is cut off at a side`);
  assert.ok(bottomOf(laptop) <= 1601, `the MacBook ends at ${Math.round(bottomOf(laptop))}`);
});

test('a phone that runs in from the artboard before keeps to that edge as a MacBook', async () => {
  // Tickrow's and Kinloom's second artboards show a phone that runs in from
  // the first one. The MacBook in its place is wider than the artboard and
  // crosses both edges, and the edge was read off that: it was moved to the
  // right edge, away from the part shown on the first artboard.
  const wrong: string[] = [];
  for (const [slug, id] of [['tickrow-tasks', 'tr2_phone'], ['kinloom-family', 'kl-b2-phone-device']] as const) {
    const design = await bundledBoard(slug, 2);
    assert.ok(boxOf(placed(design, id)).x < 0, `${slug}: the design's phone does not cross the left edge`);
    const out = onDevice(withOwnShots(design, 'mac', MAC_SHOT), 'mac');
    const laptop = boxOf(placed(out, id));
    if (laptop.x > out.size.width * 0.01) wrong.push(`${slug}: the MacBook starts ${Math.round(laptop.x)} px in from the left edge`);
  }
  assert.deepEqual(wrong, []);
});

test('the Mac puts the text beside an iPhone screenshot, inside the artboard', () => {
  const source = headlineAndPhone();
  assert.deepEqual(layoutsFor(source, { width: 2560, height: 1600 }), ['beside', 'stacked', 'beside-flipped', 'scaled']);
  const plan = planFor(source, 'mac', { measure: fakeMeasure });
  assert.equal(plan?.frames.size, 0, 'the iPhone stays an iPhone');
  assert.equal(plan?.layout, 'beside');
  const mac = boardOnDevice(source, plan!, source, 'mac', null, fakeMeasure);
  const title = boxOf(placed(mac, 'title'));
  const sub = boxOf(placed(mac, 'sub'));
  const hero = boxOf(placed(mac, 'phone'));
  for (const box of [title, sub]) {
    assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.width <= 2560 && bottomOf(box) <= 1600, 'text inside the artboard');
    assert.ok(box.x + box.width <= hero.x, 'text to the left of the devices');
  }
  // The flipped one swaps the sides.
  const flipped = boardOnDevice(source, planFor(source, 'mac', { layout: 'beside-flipped', measure: fakeMeasure })!, source, 'mac', null, fakeMeasure);
  assert.ok(boxOf(placed(flipped, 'title')).x > boxOf(placed(flipped, 'phone')).x);
});

test('a Mac design with the text beside the Mac puts the text on top for a phone', () => {
  const mac = board(
    [
      text('title', 'Your inbox, calm again', 160, 520, 900, 360, 34),
      {
        id: 'laptop',
        type: 'device',
        deviceType: 'macbook',
        position: { x: 1150, y: 360 },
        size: { width: 1300, height: 753 },
        rotation: 0,
        scale: 1,
      } as DeviceFrameElementProps,
    ],
    { width: 2560, height: 1600 },
    'm1'
  );
  assert.equal(readBoard(mac).rows[0].place, 'left');
  const iphone = onDevice(mac, 'ios');
  const title = boxOf(placed(iphone, 'title'));
  const laptop = boxOf(placed(iphone, 'laptop'));
  assert.ok(bottomOf(title) <= laptop.y + 1, 'the text goes over the Mac');
  assert.ok(laptop.x >= -1 && laptop.x + laptop.width <= 1206 + 1, 'the Mac fits across the phone screen');
});

test('a badge on the phone and a group with it move with the phone', () => {
  const badge = rect('badge', 700, 1000, 200, 200, { shapeType: 'star' });
  const grouped = { ...rect('glow', 150, 2200, 300, 120), groupId: 'g1' };
  const source = headlineAndPhone([badge, grouped]);
  source.elements = source.elements.map((el) => (el.id === 'phone' ? { ...el, groupId: 'g1' } : el));
  const reading = readBoard(source);
  assert.deepEqual(reading.hero.map((item) => item.el.id).sort(), ['badge', 'glow', 'phone']);

  // Same place on the device, as a share of its size, whether the frame stays
  // a phone or becomes an iPad.
  const centre = (b: Bounds, d: Bounds) => ({ x: (b.x + b.width / 2 - d.x) / d.width, y: (b.y + b.height / 2 - d.y) / d.height });
  const was = centre({ x: 700, y: 1000, width: 200, height: 200 }, { x: 203, y: PHONE_Y, width: 800, height: PHONE_H });
  const withIpadShot = withBoardSet([source], 'b1', 'ipad-pro-13', (set) =>
    withScreen(set, 'phone', null, { screenshotSrc: 'asset:asset_ipad', naturalScreenshotWidth: 2064, naturalScreenshotHeight: 2752 })
  )[0];
  for (const shown of [source, withIpadShot]) {
    const ipad = onDevice(shown, 'ipad-pro-13');
    const device = placed(ipad, 'phone') as DeviceFrameElementProps;
    const now = centre(boxOf(placed(ipad, 'badge')), boxOf(device));
    assert.ok(
      Math.abs(was.x - now.x) < 0.02 && Math.abs(was.y - now.y) < 0.02,
      `${device.deviceType}: badge at ${JSON.stringify(now)}, was ${JSON.stringify(was)}`
    );
  }
});

test('a hand holding the phone stays with it, however far the photo runs off the artboard', () => {
  // A cut-out photo bigger than the artboard, running off its right and bottom
  // edges: by its box alone that is what a background glow looks like.
  const hand = {
    id: 'hand',
    type: 'image',
    imageSrc: '/elements/images/touch/touch-as522881486.png',
    objectFit: 'fill',
    position: { x: 120, y: 880 },
    size: { width: 1730, height: 2360 },
    rotation: 0,
    scale: 1,
  } as ArtboardElement;
  const held = (photo: ArtboardElement) => {
    const source = headlineAndPhone([photo]);
    source.elements = source.elements.map((el) => (el.id === 'phone' ? { ...el, groupId: 'held' } : el));
    return source;
  };
  const source = held({ ...hand, groupId: 'held' });
  const reading = readBoard(source);
  assert.ok(reading.hero.some((item) => item.el.id === 'hand'), 'the hand is read with the phone');
  assert.deepEqual(reading.backdrops.map((item) => item.el.id), ['bg']);

  // Where the phone sits on the photo, as a share of the photo.
  const onPhoto = (shown: ArtboardState) => {
    const photo = boxOf(placed(shown, 'hand'));
    const device = boxOf(placed(shown, 'phone'));
    return [(device.x - photo.x) / photo.width, (device.y - photo.y) / photo.height, device.width / photo.width];
  };
  const was = onPhoto(source);
  for (const format of ['android', 'ipad-pro-13', 'tablet-10', 'mac'] as DeviceFormat[]) {
    const now = onPhoto(onDevice(source, format));
    assert.ok(
      now.every((value, i) => Math.abs(value - was[i]) < 0.005),
      `${format}: the phone sits at ${JSON.stringify(now)} of the photo, was ${JSON.stringify(was)}`
    );
  }

  // Without the group the same photo is what it was before: background.
  assert.ok(readBoard(held(hand)).backdrops.some((item) => item.el.id === 'hand'));
});

test('what is grouped with a phone that runs onto the next artboard stays on that phone', () => {
  // A phone that belongs to this artboard and crosses its right edge, a pill
  // and its label drawn over the phone's left edge, and text down the left.
  const scene = (pillGroup: string | undefined) =>
    board([
      rect('bg', 0, 0, IPHONE.width, IPHONE.height, { fillColor: '#0a4bff' }),
      text('title', 'Record every call', 90, 80, 560, 600, 50),
      phone('phone', 640, 700, 1500, 3140, { spanArtboards: true, groupId: 'hero' }),
      { ...rect('pill', 560, 900, 440, 1040, { borderRadius: 220 }), groupId: pillGroup },
      { ...text('timer', '4:34', 600, 1320, 360, 170, 38), groupId: pillGroup },
      text('stat', '2M+', 90, 2060, 520, 300, 80),
    ]);
  const source = scene('hero');
  const reading = readBoard(source);
  assert.deepEqual(reading.crossing.map((item) => item.el.id).sort(), ['phone', 'pill', 'timer']);
  assert.deepEqual(reading.rows.map((row) => row.texts.map((item) => item.el.id)), [['title'], ['stat']]);

  // Where a layer sits on the phone, as a share of the phone.
  const onPhone = (shown: ArtboardState, id: string) => {
    const device = boxOf(placed(shown, 'phone'));
    const layer = boxOf(placed(shown, id));
    return [(layer.x - device.x) / device.width, (layer.y - device.y) / device.height, layer.width / device.width];
  };
  for (const format of ['android', 'ipad-pro-13', 'mac'] as DeviceFormat[]) {
    const plan = planFor(source, format, { measure: fakeMeasure });
    assert.ok(plan && !plan.fellBack, `${format}: the artboard is laid out again, not shrunk to fit`);
    const shown = onDevice(source, format);
    for (const id of ['pill', 'timer']) {
      const was = onPhone(source, id);
      const now = onPhone(shown, id);
      assert.ok(
        now.every((value, i) => Math.abs(value - was[i]) < 0.005),
        `${format}: ${id} sits at ${JSON.stringify(now)} of the phone, was ${JSON.stringify(was)}`
      );
    }
    // The phone still runs off the right edge by the share of itself it did.
    const size = deviceSetTarget(format)!.preset.artboard;
    const device = boxOf(placed(shown, 'phone'));
    const before = boxOf(placed(source, 'phone'));
    const past = (device.x + device.width - size.width) / device.width;
    const pastBefore = (before.x + before.width - IPHONE.width) / before.width;
    assert.ok(Math.abs(past - pastBefore) < 0.005, `${format}: ${past} of the phone is past the edge, was ${pastBefore}`);
  }

  // A pill in a group of its own is one of the artboard's rows, as before.
  const apart = readBoard(scene('pill'));
  assert.deepEqual(apart.crossing.map((item) => item.el.id), ['phone']);
});

/** The usual store screenshot with a screenshot of the device's own added for one device set. */
function withOwnShot(source: ArtboardState, format: DeviceFormat, width: number, height: number): ArtboardState {
  return withBoardSet([source], source.id, format, (set) =>
    withScreen(set, 'phone', null, { screenshotSrc: 'asset:own', naturalScreenshotWidth: width, naturalScreenshotHeight: height })
  )[0];
}

test('the hand that held a phone is left out where the frame becomes an iPad or a Mac', () => {
  // The photo has a phone of its own in it, under the frame. An iPad is wider
  // and shorter than that phone and would leave it showing above and below.
  const hand = {
    id: 'hand',
    type: 'image',
    imageSrc: '/elements/images/touch/touch-as522881486.png',
    objectFit: 'fill',
    position: { x: 120, y: 880 },
    size: { width: 1730, height: 2360 },
    rotation: 0,
    scale: 1,
    groupId: 'held',
  } as ArtboardElement;
  // A sticker on the phone's corner, in the same group: too small to hold anything.
  const sticker = { ...hand, id: 'sticker', position: { x: 900, y: 820 }, size: { width: 200, height: 200 } } as ArtboardElement;
  const design = (photo: ArtboardElement[]) =>
    board([
      rect('bg', 0, 0, IPHONE.width, IPHONE.height, { fillColor: '#e0f2fe' }),
      text('title', 'Track every habit in one place', 80, 150, 1046, 300, 36),
      text('sub', 'Small steps, every day', 180, 470, 846, 110, 18),
      ...photo,
      phone('phone', 203, PHONE_Y, 800, PHONE_H, { groupId: 'held' }),
      sticker,
    ]);
  const held = design([hand]);
  const has = (shown: ArtboardState, id: string) => shown.elements.some((el) => el.id === id);

  for (const [format, width, height, frame] of [
    ['ipad-pro-13', 2064, 2752, 'ipad-pro-13'],
    ['tablet-10', 1600, 2560, 'tablet-10'],
    ['mac', 2560, 1600, 'macbook'],
  ] as const) {
    const source = withOwnShot(held, format, width, height);
    assert.deepEqual([...planFor(source, format, { measure: fakeMeasure })!.leftOut], ['hand'], `${format}: the plan leaves the hand out`);
    const shown = onDevice(source, format);
    assert.equal((placed(shown, 'phone') as DeviceFrameElementProps).deviceType, frame);
    assert.ok(!has(shown, 'hand'), `${format}: the hand is not on the artboard`);
    assert.ok(has(shown, 'sticker'), `${format}: the sticker stays on the frame`);
    // Everything else is where it would be had there never been a hand: the
    // frame is sized and placed as what it now is, not as a hand's worth of picture.
    const never = onDevice(withOwnShot(design([]), format, width, height), format);
    for (const id of ['title', 'sub', 'phone', 'sticker']) {
      assert.deepEqual(boxOf(placed(shown, id)), boxOf(placed(never, id)), `${format}: ${id}`);
    }
  }

  // The frame stays a phone: with the phone's own screenshot on an iPad, and on
  // Android whatever is added there. The hand keeps holding it.
  for (const shown of [onDevice(held, 'ipad-pro-13'), onDevice(withOwnShot(held, 'android', 1080, 1920), 'android')]) {
    assert.ok(has(shown, 'hand'));
    assert.equal(getDeviceDescriptor((placed(shown, 'phone') as DeviceFrameElementProps).deviceType).category, 'phone');
  }

  // A language's own picture of the hand goes with the hand, and its words stay.
  const translated: ArtboardState = {
    ...withOwnShot(held, 'ipad-pro-13', 2064, 2752),
    localized: { de: { hand: { imageSrc: 'asset:hand_de' }, title: { content: 'Jede Gewohnheit an einem Ort' } } },
  };
  const [converted] = projectForDevice([translated], 'ipad-pro-13', fakeMeasure);
  assert.deepEqual(Object.keys(converted.localized?.de ?? {}), ['title']);
});

test('a rim drawn round the phone is drawn round the iPad it becomes', () => {
  // 12 wider than the phone on every side, its corner the phone's corner 12
  // further out. Not grouped with the phone: where it lies says what it is.
  const band = 12;
  const design = () =>
    board([
      rect('bg', 0, 0, IPHONE.width, IPHONE.height, { fillColor: '#e0f2fe' }),
      text('title', 'Track every habit in one place', 80, 150, 1046, 300, 36),
      text('sub', 'Small steps, every day', 180, 470, 846, 110, 18),
      rect('rim', 203 - band, PHONE_Y - band, 800 + band * 2, PHONE_H + band * 2, { borderRadius: 0.14 * 800 + band, fillColor: '#7c3aed' }),
      phone('phone', 203, PHONE_Y, 800, PHONE_H),
    ]);
  // How far the rim reaches past the frame on each side.
  const bands = (shown: ArtboardState) => {
    const frame = boxOf(placed(shown, 'phone'));
    const rim = boxOf(placed(shown, 'rim'));
    return [frame.x - rim.x, frame.y - rim.y, rim.x + rim.width - (frame.x + frame.width), bottomOf(rim) - bottomOf(frame)];
  };
  const even = (values: number[]) => Math.max(...values) - Math.min(...values) < 0.5;
  assert.deepEqual(bands(design()), [band, band, band, band]);

  for (const [format, width, height] of [
    ['ipad-pro-13', 2064, 2752],
    ['tablet-7', 800, 1280],
  ] as const) {
    const shown = onDevice(withOwnShot(design(), format, width, height), format);
    const device = placed(shown, 'phone') as DeviceFrameElementProps;
    assert.equal(device.deviceType, format);
    const now = bands(shown);
    assert.ok(even(now) && now[0] > 0, `${format}: the rim reaches ${JSON.stringify(now)} past the frame`);
    // The corner is the frame's own, as far out as the rim is.
    const rim = placed(shown, 'rim') as ShapeElementProps;
    const frame = boxOf(device);
    const corner = getDeviceDescriptor(device.deviceType).bodyRadiusFactor! * frame.width + now[0];
    assert.ok(Math.abs((rim.borderRadius as number) * rim.scale - corner) < 1, `${format}: corner ${(rim.borderRadius as number) * rim.scale}, the frame's is ${corner}`);
    // Still a rim, not a band stretched across the artboard.
    assert.ok(boxOf(rim).width < frame.width * 1.1);
  }

  // A MacBook is a lid on a base: there is nothing to draw the rim along.
  const mac = onDevice(withOwnShot(design(), 'mac', 2560, 1600), 'mac');
  assert.equal((placed(mac, 'phone') as DeviceFrameElementProps).deviceType, 'macbook');
  assert.ok(!mac.elements.some((el) => el.id === 'rim'));

  // The phone's own screenshot keeps the phone, and the rim keeps its shape.
  assert.ok(even(bands(onDevice(design(), 'ipad-pro-13'))));
});

test("an iPad in a phone's place stays where the phone was across the artboard", () => {
  // A phone nearly as wide as the artboard and a little left of its middle,
  // inside both side edges. The iPad that takes its place is wider than the
  // artboard: it crosses the left edge by more than the right one. That is the
  // swap's arithmetic, not a frame hung off the left edge on purpose.
  const design = board([
    rect('bg', 0, 0, IPHONE.width, IPHONE.height, { fillColor: '#e0f2fe' }),
    text('title', 'Never forget a date', 80, 150, 1046, 300, 36),
    rect('rim', 55, 703, 1020, 2105, { borderRadius: 154, fillColor: '#4b4155' }),
    phone('phone', 70, 718, 990, 2075),
  ]);
  const off = 70 + 990 / 2 - IPHONE.width / 2;
  for (const [format, width, height] of [
    ['ipad-pro-13', 2064, 2752],
    ['tablet-10', 1600, 2560],
  ] as const) {
    const size = deviceSetTarget(format)!.preset.artboard;
    const shown = onDevice(withOwnShot(design, format, width, height), format);
    const frame = boxOf(placed(shown, 'phone'));
    const rim = boxOf(placed(shown, 'rim'));
    const middle = frame.x + frame.width / 2;
    const wanted = size.width / 2 + off * (size.width / IPHONE.width);
    // Where the phone was, or just far enough in to keep the rim whole where
    // the rim fits on the artboard (on a 10 inch tablet it would cross the
    // left edge by 12 px).
    const reach = [frame.x - rim.x, rim.x + rim.width - (frame.x + frame.width)];
    let expected = wanted;
    if (rim.width <= size.width) {
      expected += Math.max(0, reach[0] + frame.width / 2 - wanted);
      expected -= Math.max(0, wanted + frame.width / 2 + reach[1] - size.width);
      assert.ok(rim.x > -0.5 && rim.x + rim.width < size.width + 0.5, `${format}: the rim runs from ${rim.x} to ${rim.x + rim.width}`);
    }
    assert.ok(Math.abs(middle - expected) < 2, `${format}: the frame's middle is at ${middle}, wanted at ${expected} (the phone's was at ${wanted})`);
    assert.ok(frame.x + frame.width < size.width + 1, `${format}: the frame is not past the right edge`);
    // The rim round a frame this wide is wider than the design's artboard,
    // which is how a full width band looks. It is still the frame's rim.
    const bands = [frame.x - rim.x, frame.y - rim.y, rim.x + rim.width - (frame.x + frame.width), bottomOf(rim) - bottomOf(frame)];
    assert.ok(Math.max(...bands) - Math.min(...bands) < 0.5 && bands[0] > 0, `${format}: the rim reaches ${JSON.stringify(bands)} past the frame`);
  }
});

test('a tilted phone the design runs off both sides keeps running off them as an iPad', async () => {
  // Stockio's phone runs off the left, the top and the right. Brought onto
  // the artboard, the iPad lay over the headline and the layout fell back to
  // one with the iPad half the size.
  const design = await bundledBoard('stockio-invest', 2);
  const out = onDevice(withOwnShots(design, 'ipad-pro-13', IPAD_SHOT), 'ipad-pro-13');
  const ipad = boxOf(placed(out, 'tpl_sk_ab2_dev'));
  assert.ok(ipad.x < 0, `the iPad starts at ${Math.round(ipad.x)}`);
  assert.ok(ipad.width >= out.size.width * 0.8, `the iPad is ${Math.round(ipad.width)} px wide on a ${out.size.width} px artboard`);
});

test('a blob the design hangs off the edge keeps hanging off it as an iPad', async () => {
  // Snugmallow's corner blob hangs off the top right corner and goes with the
  // phone's picture, the moon on it. Kept on the artboard with the iPad, it
  // pushed the iPad off the middle and the moon into the headline.
  const design = await bundledBoard('snugmallow-meditation', 4);
  const out = onDevice(withOwnShots(design, 'ipad-pro-13', IPAD_SHOT), 'ipad-pro-13');
  const blob = boxOf(placed(out, 'sn-b4-corner-blob'));
  const past = blob.x + blob.width - out.size.width;
  assert.ok(past > 100, `the blob ends ${Math.round(past)} px past the right edge`);
});

test('a background that covers the artboard covers the new one too', () => {
  const ipad = onDevice(headlineAndPhone(), 'ipad-pro-13');
  const bg = placed(ipad, 'bg');
  assert.deepEqual(bg.position, { x: 0, y: 0 });
  assert.equal(bg.size.width * bg.scale, 2064);
  assert.equal(bg.size.height * bg.scale, 2752);
});

test('a plan worked out in the main language keeps its layout in another language and fits longer text', () => {
  const source = headlineAndPhone();
  const plan = planFor(source, 'ipad-pro-13', { measure: fakeMeasure })!;
  const german: ArtboardState = {
    ...source,
    elements: source.elements.map((el) =>
      el.id === 'title' ? { ...(el as TextElementProps), content: 'Verfolge jede Gewohnheit an einem einzigen Ort, jeden Tag und ohne Stress' } : el
    ),
  };
  const english = applyPlan(source, plan, fakeMeasure);
  const shown = applyPlan(german, plan, fakeMeasure);
  const a = placed(english, 'title') as TextElementProps;
  const b = placed(shown, 'title') as TextElementProps;
  assert.deepEqual(b.position, a.position);
  assert.deepEqual(b.size, a.size);
  assert.ok(b.fontSize < a.fontSize, 'the longer German line comes down in size');
  assert.ok(fakeMeasure(b) <= b.size.height + 1, 'and fits its box');
  assert.deepEqual(placed(shown, 'phone').position, placed(english, 'phone').position);
});

test('the scaled layout is the uniform conversion convertArtboardsToFormat makes', () => {
  const source = headlineAndPhone();
  const preset = DEVICE_FORMAT_PRESETS.find((p) => p.id === 'tablet-10')!;
  const plan = planBoard(source, preset.artboard, 'scaled');
  const mine = applyPlan(source, plan);
  const uniform = convertArtboardsToFormat([source], { ...preset, id: 'ios' }).artboards[0];
  for (const id of ['title', 'sub', 'bg']) {
    const a = placed(mine, id);
    const b = placed(uniform, id);
    assert.deepEqual(a.position, b.position, id);
    assert.ok(Math.abs(a.size.width * a.scale - b.size.width * b.scale) < 1e-6, id);
  }
});

test('the devices a project makes are kept on every artboard, in store order', () => {
  const boards = [headlineAndPhone(), { ...headlineAndPhone(), id: 'b2' }];
  assert.deepEqual(projectSetFormats(boards), []);
  const next = withSetFormats(boards, ['mac', 'ipad-pro-13', 'android']);
  assert.deepEqual(projectSetFormats(next), ['android', 'ipad-pro-13', 'mac']);
  assert.deepEqual(next[1].deviceSetFormats, ['android', 'ipad-pro-13', 'mac']);
});

test('a layout pick is kept per artboard and device, and clearing it leaves nothing behind', () => {
  const boards = [headlineAndPhone()];
  const picked = withBoardSet(boards, 'b1', 'mac', (set) => ({ ...set, layout: 'stacked' }));
  assert.equal(picked[0].deviceSets?.mac?.layout, 'stacked');
  assert.equal(planFor(picked[0], 'mac', { measure: fakeMeasure })?.layout, 'stacked');
  const cleared = withBoardSet(picked, 'b1', 'mac', (set) => ({ ...set, layout: undefined }));
  assert.equal(cleared[0].deviceSets, undefined);
});

test('a layout saved by a newer build counts as no pick, and the board keeps its name', () => {
  const automatic = planFor(headlineAndPhone(), 'mac', { measure: fakeMeasure })?.layout;
  for (const name of ['from-a-newer-build', 'toString']) {
    const [later] = withBoardSet([headlineAndPhone()], 'b1', 'mac', (set) => ({ ...set, layout: name as DeviceLayout }));
    assert.equal(chosenLayout(later, 'mac'), 'auto', name);
    assert.equal(planFor(later, 'mac', { measure: fakeMeasure })?.layout, automatic, name);
    assert.equal(later.deviceSets?.mac?.layout, name);
  }
});

function macTemplateBoard(): ArtboardState {
  const source = board([text('title', 'Daily wins', 353, 200, 500, 150, 24), phone('phone', 403, 600, 400, 800)]);
  const templateLayout = {
    title: { x: 100, y: 600, width: 1000, height: 300 },
    phone: { x: 1200, y: 200, width: 1200, height: 1100 },
  };
  return withBoardSet([source], source.id, 'mac', () => ({ templateLayout }))[0];
}

test('a template layout applies only to its device and returns after clearing a layout pick', () => {
  const source = macTemplateBoard();
  assert.equal(planFor(source, 'mac')?.layout, 'template');
  assert.notEqual(planFor(source, 'ipad-pro-13')?.layout, 'template');
  assert.equal(planFor(source, 'mac', { layout: 'stacked' })?.layout, 'stacked');
  const picked = withBoardSet([source], source.id, 'mac', (set) => ({ ...set, layout: 'scaled' }));
  assert.equal(planFor(picked[0], 'mac')?.layout, 'scaled');
  const [reset] = withBoardSet(picked, source.id, 'mac', (set) => ({ ...set, layout: undefined }));
  assert.equal(planFor(reset, 'mac')?.layout, 'template');
  assert.deepEqual(boxOf(placed(onDevice(reset, 'mac'), 'phone')), { x: 1525, y: 200, width: 550, height: 1100 });
});

test('a template stretches a colour band to its box and keeps a turned one in shape', () => {
  // A shade across the top of the phone board, and the same rectangle turned a
  // little: the Mac's box for each is wider for its height than the rectangle.
  const source = board([
    rect('shade', 0, 0, 1206, 600),
    rect('turned', 0, 1000, 1206, 600, { rotation: 5 }),
    text('title', 'Daily wins', 353, 200, 500, 150, 24),
    phone('phone', 403, 600, 400, 800),
  ]);
  const templateLayout = {
    shade: { x: 0, y: 0, width: 2560, height: 366 },
    turned: { x: 0, y: 700, width: 2560, height: 366 },
    title: { x: 100, y: 600, width: 1000, height: 300 },
    phone: { x: 1200, y: 200, width: 1200, height: 1100 },
  };
  const [withTemplate] = withBoardSet([source], source.id, 'mac', () => ({ templateLayout }));
  const out = onDevice(withTemplate, 'mac');
  // the plain rectangle fills its box, so it runs across the whole Mac board
  assert.deepEqual(boxOf(placed(out, 'shade')), templateLayout.shade);
  // a turned one would draw a different shape stretched: it is scaled evenly into the box
  const turned = placed(out, 'turned');
  assert.ok(Math.abs(turned.size.width * turned.scale - 1206 * (366 / 600)) < 1);
  assert.ok(Math.abs(turned.size.height * turned.scale - 366) < 1);
});

test('a template centres the phone and its MacBook replacement in the same box', () => {
  const source = macTemplateBoard();
  const added = withOwnShot(source, 'mac', 2560, 1600);
  const laptop = placed(onDevice(added, 'mac'), 'phone') as DeviceFrameElementProps;
  assert.equal(laptop.deviceType, 'macbook');
  assert.equal(laptop.screenshotSrc, 'asset:own');
  const box = boxOf(laptop);
  assert.ok(Math.abs(box.x - 1200) < 1 && Math.abs(box.width - 1200) < 1);
  assert.ok(Math.abs(box.height - 1200 / getDeviceDescriptor('macbook').nativeAspect) < 1);
  assert.ok(Math.abs(box.y + box.height / 2 - 750) < 1);

  const [removed] = withBoardSet([added], added.id, 'mac', (set) => withScreen(set, 'phone', null, null));
  assert.deepEqual(removed.deviceSets?.mac?.templateLayout, source.deviceSets?.mac?.templateLayout);
  assert.deepEqual(placed(onDevice(removed, 'mac'), 'phone'), placed(onDevice(source, 'mac'), 'phone'));
});

test('the template scales the headline and fits a longer translation into the same box', () => {
  const source: ArtboardState = {
    ...macTemplateBoard(),
    localization: { baseLocale: 'en-US', locales: [{ code: 'de-DE' }] },
    localized: { 'de-DE': { title: { content: 'Jeden Tag ein Erfolg' } } },
  };
  const title = placed(onDevice(source, 'mac'), 'title') as TextElementProps;
  assert.deepEqual(boxOf(title), source.deviceSets?.mac?.templateLayout?.title);
  assert.equal(title.fontSize, 48);
  const [translated] = boardsOnDevice([source], projectArtboards([source], 'de-DE'), 'mac', 'de-DE', { measure: fakeMeasure });
  const german = placed(translated, 'title') as TextElementProps;
  assert.equal(german.content, 'Jeden Tag ein Erfolg');
  assert.deepEqual(boxOf(german), boxOf(title));
  assert.ok(german.fontSize < title.fontSize && fakeMeasure(german) <= german.size.height + 1);
});

test("another language's screenshot waits for the main language's, and goes with it", () => {
  const shot = { screenshotSrc: 'asset:asset_de', naturalScreenshotWidth: 2064, naturalScreenshotHeight: 2752 };
  assert.deepEqual(withScreen({}, 'phone', 'de-DE', shot), {}, 'nothing for German before the main language has one');
  const main = withScreen({}, 'phone', null, { ...shot, screenshotSrc: 'asset:asset_en' });
  const both = withScreen(main, 'phone', 'de-DE', shot);
  assert.equal(both.screens?.phone.localized?.['de-DE'].screenshotSrc, 'asset:asset_de');
  // German shows its own screenshot where it is one of the project's
  // languages. French, which the project doesn't have, shows the main one, as
  // it shows the main language's layers (projectArtboards).
  const english = { baseLocale: 'en-US', locales: [{ code: 'de-DE' }] };
  const source = withBoardSet([{ ...headlineAndPhone(), localization: english }], 'b1', 'ipad-pro-13', () => both)[0];
  const plan = planFor(source, 'ipad-pro-13', { measure: fakeMeasure })!;
  const shown = (on: ArtboardState, locale: string) =>
    (placed(boardOnDevice(on, plan, on, 'ipad-pro-13', locale, fakeMeasure), 'phone') as DeviceFrameElementProps).screenshotSrc;
  assert.equal(shown(source, 'de-DE'), 'asset:asset_de');
  assert.equal(shown(source, 'fr-FR'), 'asset:asset_en');
  // In a project with no languages, every language shows the main one.
  const { localization: _none, ...bare } = source;
  assert.equal(shown(bare as ArtboardState, 'de-DE'), 'asset:asset_en');
  const removed = withScreen(both, 'phone', null, null);
  assert.equal(removed.screens?.phone, undefined);
});

test('screenshots added for a device travel with the project', () => {
  const source = withBoardSet([headlineAndPhone()], 'b1', 'ipad-pro-13', (set) =>
    withScreen(withScreen(set, 'phone', null, { screenshotSrc: 'asset:asset_en' }), 'phone', 'de-DE', { screenshotSrc: 'asset:asset_de' })
  );
  const ids = collectMediaIds(source);
  assert.ok(ids.includes('asset_en'));
  assert.ok(ids.includes('asset_de'));
});

test('header art, Watch artboards and feature graphics are not laid out for devices', () => {
  assert.equal(takesPart(headlineAndPhone()), true);
  assert.equal(takesPart({ ...headlineAndPhone(), creativeAsset: 'header' }), false);
  assert.equal(takesPart(board([text('t', 'Big sale', 10, 10, 500, 100)], { width: 1024, height: 500 })), false);
  const watch = board([{ ...phone('w', 40, 40, 300, 360), deviceType: 'apple-watch' }], { width: 422, height: 514 });
  assert.equal(takesPart(watch), false);
  // Such an artboard is scaled to the size with one factor, so an export of the set still has it.
  const [out] = boardsOnDevice([watch], [watch], 'ipad-pro-13', null);
  assert.deepEqual(out.size, { width: 2064, height: 2752 });
  // A phone screenshot that shows the app's watch screens is laid out like any phone screenshot.
  const wrist = board([
    text('t', 'On your wrist', 60, 120, 1086, 160),
    { ...phone('w1', 430, 430, 600, 1300), deviceType: 'apple-watch' },
    { ...phone('w2', 70, 640, 560, 1240), deviceType: 'apple-watch' },
  ], { width: 1206, height: 2622 });
  assert.equal(takesPart(wrist), true);
});

test('every bundled template lays out on every device without text leaving the artboard', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const dir = path.join(process.cwd(), 'public', 'data', 'projects');
  const formats: DeviceFormat[] = ['ios', 'ios-large', 'ipad-pro-13', 'ipad-11', 'android', 'tablet-7', 'tablet-10', 'mac'];
  const layouts = new Map<string, number>();
  let boardsSeen = 0;
  for (const name of fs.readdirSync(dir).filter((file) => file.endsWith('.json'))) {
    const json = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
    const boards: ArtboardState[] = Array.isArray(json) ? json : json.projectData ?? [];
    for (const source of boards) {
      if (!takesPart(source)) continue;
      boardsSeen += 1;
      for (const format of formats) {
        const plan = planFor(source, format, { measure: fakeMeasure });
        assert.ok(plan, `${name} ${source.id} ${format}`);
        const out = boardOnDevice(source, plan, source, format, null, fakeMeasure);
        assert.equal(out.elements.length, source.elements.length, `${name} keeps every element`);
        const used = plan.fellBack ? 'fell back' : plan.layout;
        layouts.set(`${format}:${used}`, (layouts.get(`${format}:${used}`) ?? 0) + 1);
        // Shrunk to fit only when no rebuilt layout fits.
        if (plan.fellBack) {
          for (const other of ['stacked', 'beside', 'beside-flipped'] as const) {
            const tried = planFor(source, format, { layout: other, measure: fakeMeasure });
            assert.ok(!tried || tried.layout === 'scaled', `${name} ${source.id} ${format}: ${other} fits, yet the automatic layout shrank it`);
          }
        }
        if (plan.layout === 'scaled') continue;
        for (const el of out.elements) {
          if (el.type !== 'text') continue;
          const before = boxOf(source.elements.find((other) => other.id === el.id)!);
          const inside = (b: Bounds, w: number, h: number) =>
            b.x >= -2 && b.y >= -2 && b.x + b.width <= w + 2 && bottomOf(b) <= h + 2;
          if (!inside(before, source.size.width, source.size.height)) continue;
          const b = boxOf(el);
          assert.ok(inside(b, out.size.width, out.size.height), `${name} ${source.id} ${format}: text ${el.id} at ${JSON.stringify(b)}`);
          for (const value of [b.x, b.y, b.width, b.height, (el as TextElementProps).fontSize]) {
            assert.ok(Number.isFinite(value), `${name} ${source.id} ${format}: ${el.id} has a number that is not finite`);
          }
        }
      }
    }
  }
  assert.ok(boardsSeen > 300, `only ${boardsSeen} boards`);
  // How often each layout was used, for the record when this test is run alone.
  if (process.env.DEVICE_SET_REPORT) console.log(Object.fromEntries([...layouts].sort()));
});

test('with its own screenshot in every frame, every bundled template keeps its text on the artboard', async () => {
  // A phone that became an iPad or a MacBook carried off the headline beside
  // it (Stockio's "Invest") and the words of the cards on it (Calora's "562"),
  // each layer by its own share of the frame.
  const fs = await import('node:fs');
  const path = await import('node:path');
  const dir = path.join(process.cwd(), 'public', 'data', 'projects');
  const shots: Array<[DeviceFormat, { width: number; height: number }]> = [
    ['ipad-pro-13', IPAD_SHOT],
    ['ipad-11', { width: 1668, height: 2420 }],
    ['tablet-7', { width: 800, height: 1280 }],
    ['tablet-10', { width: 1600, height: 2560 }],
    ['mac', MAC_SHOT],
  ];
  const inside = (b: Bounds, w: number, h: number) => runsOff(b, w, h) === 0;
  const wrong: string[] = [];
  let boardsSeen = 0;
  for (const name of fs.readdirSync(dir).filter((file) => file.endsWith('.json'))) {
    const json = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
    const boards: ArtboardState[] = Array.isArray(json) ? json : json.projectData ?? [];
    for (const design of boards) {
      if (!takesPart(design) || !design.elements.some((el) => el.type === 'device')) continue;
      boardsSeen += 1;
      for (const [format, shot] of shots) {
        const source = withOwnShots(design, format, shot);
        const plan = planFor(source, format, { measure: fakeMeasure });
        if (!plan || plan.layout === 'scaled') continue;
        const out = boardOnDevice(source, plan, source, format, null, fakeMeasure);
        for (const el of out.elements) {
          if (el.type !== 'text' || el.hidden) continue;
          if (!inside(boxOf(placed(design, el.id)), design.size.width, design.size.height)) continue;
          const off = runsOff(boxOf(el), out.size.width, out.size.height);
          if (off > 0) wrong.push(`${name} ${design.id} ${format}: ${el.id} runs ${Math.round(off)} px off`);
        }
      }
    }
  }
  assert.ok(boardsSeen > 300, `only ${boardsSeen} boards`);
  assert.deepEqual(wrong, []);
});

test('a duplicated or moved artboard keeps device screenshots and template boxes on their elements', async () => {
  const { remapOverrideIds } = await import('@/lib/i18n/localization');
  const { remapDeviceSets } = await import('@/lib/tabs/transfer');
  const source = withBoardSet([macTemplateBoard()], 'b1', 'ipad-pro-13', (set) =>
    withScreen({ ...set, layout: 'stacked' }, 'phone', null, { screenshotSrc: 'asset:asset_ipad' })
  )[0];
  const boxes = source.deviceSets!.mac!.templateLayout!;
  const duplicated = remapOverrideIds(source, { phone: 'phone-copy', title: 'title-copy' });
  assert.equal(duplicated.deviceSets?.['ipad-pro-13']?.screens?.['phone-copy']?.screenshotSrc, 'asset:asset_ipad');
  assert.equal(duplicated.deviceSets?.['ipad-pro-13']?.layout, 'stacked');
  assert.deepEqual(duplicated.deviceSets?.mac?.templateLayout, { 'phone-copy': boxes.phone, 'title-copy': boxes.title });
  // A move mints every id afresh, so a screenshot whose frame is not there goes.
  const moved = remapDeviceSets(source.deviceSets, new Map([['phone', 'moved-phone']]));
  assert.deepEqual(Object.keys(moved?.['ipad-pro-13']?.screens ?? {}), ['moved-phone']);
  assert.deepEqual(moved?.mac?.templateLayout, { 'moved-phone': boxes.phone });
  assert.equal(remapDeviceSets(source.deviceSets, new Map())?.['ipad-pro-13']?.screens, undefined);
});

test("an artboard copied into a project with another main language shows each language's device screenshot in the preview and the export alike", async () => {
  const { deviceSetView } = await import('@/components/open-screenshot-generator/devices/useDeviceSets');
  const { placeArtboard } = await import('@/lib/tabs/transfer');
  const format = 'ipad-pro-13' as const;
  const shot = (name: string) => ({ screenshotSrc: `asset:${name}`, naturalScreenshotWidth: 2064, naturalScreenshotHeight: 2752 });
  // An English design with an iPad screenshot for English and one for German.
  const english = { baseLocale: 'en-US', locales: [{ code: 'de-DE' }, { code: 'ja' }] };
  const german = { baseLocale: 'de-DE', locales: [{ code: 'en-US' }, { code: 'ja' }] };
  const [source] = withBoardSet([{ ...headlineAndPhone(), localization: english }], 'b1', format, (set) =>
    withScreen(withScreen(set, 'phone', null, shot('en')), 'phone', 'de-DE', shot('de'))
  );
  const into = (localization: typeof english, from: ArtboardState) => {
    const target: ArtboardState = { ...board([], IPHONE, 'target'), localization, deviceSetFormats: [format] };
    const { boards, boardId } = placeArtboard([target], from, {});
    return boards.find((b) => b.id === boardId)!;
  };
  // The iPad screenshot each language shows in Every device, and the one its export writes.
  const ipadIn = (copy: ArtboardState) =>
    Object.fromEntries(
      ['en-US', 'de-DE', 'ja'].map((code) => {
        const locale = copy.localization?.baseLocale === code ? null : code;
        const shown = projectArtboards([copy], locale);
        const frame = (b: ArtboardState) => (b.elements.find((el) => el.type === 'device') as DeviceFrameElementProps).screenshotSrc;
        const preview = frame(deviceSetView([copy], shown, deviceSetTarget(format)!, false, locale).every[0]);
        const written = frame(boardsOnDevice([copy], shown, format, code, { measure: fakeMeasure })[0]);
        return [code, `${preview} ${written}`];
      })
    );
  const before = { 'en-US': 'asset:en asset:en', 'de-DE': 'asset:de asset:de', 'ja': 'asset:en asset:en' };
  assert.deepEqual(ipadIn(source), before);

  // In a German project each language shows what it showed. Japanese had
  // nothing of its own, so it follows the main language there, as its other
  // untranslated layers do.
  const copy = into(german, source);
  assert.deepEqual(ipadIn(copy), { 'en-US': 'asset:en asset:en', 'de-DE': 'asset:de asset:de', 'ja': 'asset:de asset:de' });
  // A new screenshot for the main language there, German, changes German only.
  const frameId = copy.elements.find((el) => el.type === 'device')!.id;
  const [replaced] = withBoardSet([copy], copy.id, format, (set) => withScreen(set, frameId, null, shot('de-new')));
  assert.deepEqual(ipadIn(replaced), { 'en-US': 'asset:en asset:en', 'de-DE': 'asset:de-new asset:de-new', 'ja': 'asset:de-new asset:de-new' });

  // Copied back into an English project, it is as it was.
  assert.deepEqual(ipadIn(into(english, copy)), before);
  // Between projects with the same main language nothing moves.
  assert.deepEqual(Object.values(into(english, source).deviceSets?.[format]?.screens ?? {}), Object.values(source.deviceSets?.[format]?.screens ?? {}));
});

test("each language's device screenshot is the same in the preview and the export after a copy into a tab with no languages, or of English's alone", async () => {
  const { deviceSetView } = await import('@/components/open-screenshot-generator/devices/useDeviceSets');
  const { placeArtboard } = await import('@/lib/tabs/transfer');
  const { normalizeLocalization, setLocalization } = await import('@/lib/i18n/localization');
  const format = 'ipad-pro-13' as const;
  const shot = (name: string) => ({ screenshotSrc: `asset:${name}`, naturalScreenshotWidth: 2064, naturalScreenshotHeight: 2752 });
  const english = { baseLocale: 'en-US', locales: [{ code: 'de-DE' }, { code: 'ja' }] };
  const german = { baseLocale: 'de-DE', locales: [{ code: 'en-US' }, { code: 'ja' }] };
  const into = (localization: typeof english | undefined, from: ArtboardState) => {
    const target: ArtboardState = { ...board([], IPHONE, 'target'), ...(localization ? { localization } : {}), deviceSetFormats: [format] };
    const { boards, boardId } = placeArtboard([target], from, {});
    return { boards, copy: boards.find((b) => b.id === boardId)! };
  };
  // The iPad screenshot each language shows in Every device, and the one its export writes.
  const ipadIn = (copy: ArtboardState) =>
    Object.fromEntries(
      ['en-US', 'de-DE', 'ja'].map((code) => {
        const locale = copy.localization?.baseLocale === code ? null : code;
        const shown = projectArtboards([copy], locale);
        const frame = (b: ArtboardState) => (b.elements.find((el) => el.type === 'device') as DeviceFrameElementProps).screenshotSrc;
        const preview = frame(deviceSetView([copy], shown, deviceSetTarget(format)!, false, locale).every[0]);
        const written = frame(boardsOnDevice([copy], shown, format, code, { measure: fakeMeasure })[0]);
        return [code, `${preview} ${written}`];
      })
    );
  const replace = (copy: ArtboardState, name: string) => {
    const frameId = copy.elements.find((el) => el.type === 'device')!.id;
    return withBoardSet([copy], copy.id, format, (set) => withScreen(set, frameId, null, shot(name)))[0];
  };

  // The reported case: an English design with an iPad screenshot for English
  // and one for German, copied into a tab with no languages, which then gets
  // German as its main language and English as another. The tab had one
  // screenshot, so every language shows it, and a new one for German shows
  // in its preview and its export alike.
  const [both] = withBoardSet([{ ...headlineAndPhone(), localization: english }], 'b1', format, (set) =>
    withScreen(withScreen(set, 'phone', null, shot('en')), 'phone', 'de-DE', shot('de'))
  );
  const bare = into(undefined, both);
  const languages = normalizeLocalization(setLocalization(bare.boards, german)).find((b) => b.id === bare.copy.id)!;
  assert.deepEqual(ipadIn(languages), { 'en-US': 'asset:en asset:en', 'de-DE': 'asset:en asset:en', 'ja': 'asset:en asset:en' });
  assert.deepEqual(ipadIn(replace(languages, 'de-new')), {
    'en-US': 'asset:de-new asset:de-new',
    'de-DE': 'asset:de-new asset:de-new',
    'ja': 'asset:de-new asset:de-new',
  });

  // An English design with an iPad screenshot for English alone, copied into
  // a German project: English keeps it when German gets one of its own.
  const [alone] = withBoardSet([{ ...headlineAndPhone(), localization: english }], 'b1', format, (set) => withScreen(set, 'phone', null, shot('en')));
  const { copy } = into(german, alone);
  assert.deepEqual(ipadIn(copy), { 'en-US': 'asset:en asset:en', 'de-DE': 'asset:en asset:en', 'ja': 'asset:en asset:en' });
  assert.deepEqual(ipadIn(replace(copy, 'de')), { 'en-US': 'asset:en asset:en', 'de-DE': 'asset:de asset:de', 'ja': 'asset:de asset:de' });

  // A screenshot kept under the main language's own code, as older projects
  // can have, is not the one Every device shows for it, so the export
  // doesn't write it either.
  const stale = { ...both, localization: german };
  assert.equal(stale.deviceSets?.[format]?.screens?.phone?.localized?.['de-DE']?.screenshotSrc, 'asset:de');
  assert.deepEqual(ipadIn(stale), { 'en-US': 'asset:en asset:en', 'de-DE': 'asset:en asset:en', 'ja': 'asset:en asset:en' });
});

test('a screenshot added for a device turns the frame into that device whatever its shape', async () => {
  const { frameFor, framesOn: frames } = await import('@/lib/deviceSets/sets');
  const tablet7 = deviceSetTarget('tablet-7')!;
  // A 7-inch tablet screenshot is as tall as a phone's.
  const tall = withBoardSet([headlineAndPhone()], 'b1', 'tablet-7', (set) =>
    withScreen(set, 'phone', null, { screenshotSrc: 'asset:asset_tab', naturalScreenshotWidth: 1080, naturalScreenshotHeight: 1920 })
  )[0];
  assert.equal(frames(tall, tablet7).get('phone'), 'tablet-7');
  // An iPad screenshot taken sideways still belongs in an iPad.
  const ipad = deviceSetTarget('ipad-pro-13')!;
  const sideways = withBoardSet([headlineAndPhone()], 'b1', 'ipad-pro-13', (set) =>
    withScreen(set, 'phone', null, { screenshotSrc: 'asset:asset_wide', naturalScreenshotWidth: 2752, naturalScreenshotHeight: 2064 })
  )[0];
  assert.equal(frames(sideways, ipad).get('phone'), 'ipad-pro-13');
  // The design's own phone screenshot still keeps its phone frame.
  const phoneEl = headlineAndPhone().elements.find((el) => el.id === 'phone') as DeviceFrameElementProps;
  assert.equal(frameFor(tablet7, phoneEl, 1080 / 1920, false), 'android-punch-hole');
});

test('a device asks for its own screenshot where its frame does not fit the one in the design', async () => {
  const { framesOnDevice } = await import('@/lib/deviceSets/sets');
  // An iPad design: an iPad frame holding an iPad screenshot.
  const ipadDesign = {
    ...headlineAndPhone([], { deviceType: 'ipad-pro-13', naturalScreenshotWidth: 2064, naturalScreenshotHeight: 2752 }),
    size: { width: 2064, height: 2752 },
  };
  const on = (format: DeviceFormat) => framesOnDevice(ipadDesign, deviceSetTarget(format)!)[0];
  assert.equal(on('ios').wrongShape, true, 'an iPad screenshot does not fit an iPhone');
  assert.equal(on('android').wrongShape, true, 'nor an Android phone');
  assert.equal(on('tablet-10').wrongShape, true, 'nor a 10-inch Android tablet');
  assert.equal(on('ipad-11').wrongShape, false, 'the smaller iPad is near enough');
  assert.equal(on('mac').wrongShape, false, 'the Mac keeps the iPad');
  // An iPhone screenshot added for the iPhone puts it right.
  const added = withBoardSet([ipadDesign], 'b1', 'ios', (set) =>
    withScreen(set, 'phone', null, { screenshotSrc: 'asset:asset_iphone', naturalScreenshotWidth: 1206, naturalScreenshotHeight: 2622 })
  )[0];
  const fixed = framesOnDevice(added, deviceSetTarget('ios')!)[0];
  assert.equal(fixed.wrongShape, false);
  assert.equal(fixed.deviceType, 'iphone-17-pro-max');
  // A phone screenshot fits every phone, Android included.
  const phoneDesign = headlineAndPhone([], { naturalScreenshotWidth: 1206, naturalScreenshotHeight: 2622 });
  for (const format of ['ios-large', 'android'] as const) {
    assert.equal(framesOnDevice(phoneDesign, deviceSetTarget(format)!)[0].wrongShape, false, format);
  }
});

test('a phone of the other system takes a screenshot of its own, and the same system asks for none', async () => {
  const { framesOnDevice } = await import('@/lib/deviceSets/sets');
  const design = headlineAndPhone([], { deviceType: 'iphone-17-pro-max', naturalScreenshotWidth: 1206, naturalScreenshotHeight: 2622 });
  const on = (format: DeviceFormat) => framesOnDevice(design, deviceSetTarget(format)!)[0];
  assert.equal(on('android').otherSystem, true, 'an iPhone screenshot shows an iPhone status bar');
  assert.equal(on('android').wrongShape, false, 'and still fits');
  assert.equal(on('ios-large').otherSystem, false);
  assert.equal(on('ipad-pro-13').otherSystem, false);
  // An iPad on an iPhone is another shape, which is asked for already.
  const ipad = headlineAndPhone([], { deviceType: 'ipad-pro-13', naturalScreenshotWidth: 2064, naturalScreenshotHeight: 2752 });
  assert.equal(framesOnDevice(ipad, deviceSetTarget('ios')!)[0].otherSystem, false);
});

test('a banner beside the screenshots keeps its size and is left out of every device', async () => {
  const { bannersIn, boardsTakingPart, ownFormatOf, projectForDevice } = await import('@/lib/deviceSets/sets');
  const banner = { ...board([text('t', 'Out now', 100, 100, 800, 200)], { width: 1600, height: 900 }), id: 'banner' };
  const project = [headlineAndPhone(), banner];
  assert.deepEqual([...bannersIn(project)], ['banner']);
  assert.deepEqual(boardsTakingPart(project).map(({ id }) => id), ['b1']);
  assert.equal(ownFormatOf(project), 'ios', 'the screenshots still say what the project is');
  for (const format of ['ios-large', 'ipad-pro-13', 'android', 'mac'] as const) {
    const [shot, kept] = boardsOnDevice(project, project, format, null, { measure: fakeMeasure });
    assert.notDeepEqual(shot.size, project[0].size);
    assert.equal(kept, banner, format);
    assert.deepEqual(sizeOnDevice(banner, format, project), { width: 1600, height: 900 });
    assert.deepEqual(projectForDevice(project, format, fakeMeasure)[1].elements, banner.elements);
  }
  // On its own, or among screenshots of its own size, it is the design.
  assert.equal(bannersIn([banner]).size, 0);
  assert.equal(bannersIn([banner, { ...banner, id: 'other' }]).size, 0);
  // A landscape screenshot in a size a store takes is a screenshot.
  for (const size of [{ width: 2560, height: 1600 }, { width: 2208, height: 1242 }, { width: 1920, height: 1080 }, { width: 2752, height: 2064 }]) {
    assert.equal(bannersIn([headlineAndPhone(), { ...banner, size }]).size, 0, `${size.width}x${size.height}`);
  }
  // Screenshots of two sizes do not say which one the project is.
  assert.equal(bannersIn([headlineAndPhone(), { ...headlineAndPhone(), id: 'b2', size: { width: 2064, height: 2752 } }, banner]).size, 0);
});

test("the project's own device is read from its size, not its frames", async () => {
  const { ownFormatOf } = await import('@/lib/deviceSets/sets');
  const ipadSized = { ...headlineAndPhone(), size: { width: 2064, height: 2752 } };
  assert.equal(ownFormatOf([ipadSized]), 'ipad-pro-13', 'an iPad set with phone frames is the iPad');
  assert.equal(ownFormatOf([headlineAndPhone()]), 'ios');
  const play = { ...headlineAndPhone(), size: { width: 1080, height: 1920 } };
  assert.equal(ownFormatOf([play]), 'android');
  const tabletFramed = { ...play, elements: play.elements.map((el) => (el.id === 'phone' ? { ...el, deviceType: 'tablet-7' } : el)) as ArtboardElement[] };
  assert.equal(ownFormatOf([tabletFramed]), 'tablet-7');
  assert.equal(ownFormatOf([headlineAndPhone(), { ...ipadSized, id: 'b2' }]), null, 'mixed sizes have no own device');
});

test('an artboard added later joins the devices the project exports, and keeps them', async () => {
  const { mirrorSetFormats } = await import('@/lib/deviceSets/sets');
  const made = withSetFormats([headlineAndPhone()], ['android']);
  const withNew = mirrorSetFormats([...made, { ...headlineAndPhone(), id: 'b2', deviceSetFormats: undefined }]);
  assert.deepEqual(withNew[1].deviceSetFormats, ['android']);
  // The first artboards deleted: the list stays with the one left.
  assert.deepEqual(projectSetFormats(withNew.slice(1)), ['android']);
  // Nothing to do comes back as it was.
  assert.equal(mirrorSetFormats(withNew), withNew);
});

test('converting a translated project lays every language out for the device', async () => {
  const { projectForDevice } = await import('@/lib/deviceSets/sets');
  let source = headlineAndPhone([], { screenshotSrc: 'asset:asset_phone_en', naturalScreenshotWidth: 1206, naturalScreenshotHeight: 2622 });
  source = {
    ...source,
    localization: { baseLocale: 'en-US', locales: [{ code: 'de-DE' }] },
    localized: {
      'de-DE': {
        title: { content: 'Jede Gewohnheit an einem Ort', position: { x: 10, y: 20 }, detached: ['position'] },
        phone: { screenshotSrc: 'asset:asset_phone_de' },
      },
    },
  };
  source = withBoardSet([source], 'b1', 'ipad-pro-13', (set) =>
    withScreen(withScreen(set, 'phone', null, { screenshotSrc: 'asset:asset_ipad_en', naturalScreenshotWidth: 2064, naturalScreenshotHeight: 2752 }), 'phone', 'de-DE', {
      screenshotSrc: 'asset:asset_ipad_de',
      naturalScreenshotWidth: 2064,
      naturalScreenshotHeight: 2752,
    })
  )[0];
  source = withBoardSet([source], 'b1', 'mac', (set) => ({ ...set, layout: 'stacked' }))[0];
  const [converted] = projectForDevice(withSetFormats([source], ['ipad-pro-13', 'mac']), 'ipad-pro-13', fakeMeasure, { keepChoices: true });
  const phone = converted.elements.find((el) => el.id === 'phone') as DeviceFrameElementProps;
  assert.equal(phone.deviceType, 'ipad-pro-13');
  assert.equal(phone.screenshotSrc, 'asset:asset_ipad_en');
  const german = converted.localized?.['de-DE'];
  // German keeps its words, shows its own iPad screenshot, and follows the new layout.
  assert.equal(german?.title?.content, 'Jede Gewohnheit an einem Ort');
  assert.equal(german?.title?.position, undefined);
  assert.equal(german?.title?.detached, undefined);
  assert.equal(german?.phone?.screenshotSrc, 'asset:asset_ipad_de');
  // What was chosen for the iPad is now the design; the Mac's choices stay.
  assert.equal(converted.deviceSets?.['ipad-pro-13'], undefined);
  assert.equal(converted.deviceSets?.mac?.layout, 'stacked');
  assert.deepEqual(converted.deviceSetFormats, ['mac']);
});

test('converting a translated project moves each language screenshot with its own size', () => {
  // French and German put in phone screenshots of their own, each holding its
  // size (withLanguageMedia); Japanese has one stored the older way, without.
  const phoneShot = (src: string) => ({
    screenshotSrc: src,
    detached: ['naturalScreenshotWidth', 'naturalScreenshotHeight'],
    naturalScreenshotWidth: 1179,
    naturalScreenshotHeight: 2556,
  });
  let source = headlineAndPhone([], { screenshotSrc: 'asset:asset_phone_en', naturalScreenshotWidth: 1206, naturalScreenshotHeight: 2622 });
  source = {
    ...source,
    localization: { baseLocale: 'en-US', locales: [{ code: 'fr-FR' }, { code: 'de-DE' }, { code: 'ja' }] },
    localized: {
      'fr-FR': { phone: phoneShot('asset:asset_phone_fr') },
      'de-DE': { phone: phoneShot('asset:asset_phone_de'), title: { content: 'Jede Gewohnheit an einem Ort' } },
      ja: { phone: { screenshotSrc: 'asset:asset_phone_ja' } },
    },
  };
  // An iPad screenshot for every language, and German's own of another size.
  source = withBoardSet([source], 'b1', 'ipad-pro-13', (set) =>
    withScreen(withScreen(set, 'phone', null, { screenshotSrc: 'asset:asset_ipad_en', naturalScreenshotWidth: 2064, naturalScreenshotHeight: 2752 }), 'phone', 'de-DE', {
      screenshotSrc: 'asset:asset_ipad_de',
      naturalScreenshotWidth: 2048,
      naturalScreenshotHeight: 2732,
    })
  )[0];
  const converted = projectForDevice([source], 'ipad-pro-13', fakeMeasure);
  const frameIn = (locale: string | null) => projectArtboards(converted, locale)[0].elements.find((el) => el.id === 'phone') as DeviceFrameElementProps;
  const shotOf = (el: DeviceFrameElementProps) => [el.deviceType, el.screenshotSrc, el.naturalScreenshotWidth, el.naturalScreenshotHeight];
  assert.deepEqual(shotOf(frameIn(null)), ['ipad-pro-13', 'asset:asset_ipad_en', 2064, 2752]);
  // No iPad screenshot of their own: the English one, at its size.
  assert.deepEqual(shotOf(frameIn('fr-FR')), ['ipad-pro-13', 'asset:asset_ipad_en', 2064, 2752]);
  assert.deepEqual(shotOf(frameIn('ja')), ['ipad-pro-13', 'asset:asset_ipad_en', 2064, 2752]);
  assert.equal(converted[0].localized?.['fr-FR'], undefined, 'nothing is left for French');
  // Its own: at its own size, held with it, so a new English one leaves it alone.
  assert.deepEqual(shotOf(frameIn('de-DE')), ['ipad-pro-13', 'asset:asset_ipad_de', 2048, 2732]);
  assert.equal(converted[0].localized?.['de-DE']?.title?.content, 'Jede Gewohnheit an einem Ort');
  const replaced = converted.map((board) => ({
    ...board,
    elements: board.elements.map((el) => (el.id === 'phone' ? { ...el, naturalScreenshotWidth: 2752, naturalScreenshotHeight: 2064 } : el)),
  }));
  assert.deepEqual(shotOf(projectArtboards(replaced, 'de-DE')[0].elements.find((el) => el.id === 'phone') as DeviceFrameElementProps), [
    'ipad-pro-13',
    'asset:asset_ipad_de',
    2048,
    2732,
  ]);
});

test('a background spanned across the artboards is sliced on the device the way the export slices it', async () => {
  const { deviceSetView } = await import('@/components/open-screenshot-generator/devices/useDeviceSets');
  const { normalizeBackgroundImage } = await import('@/lib/artboardBackground');
  const first: ArtboardState = { ...headlineAndPhone(), id: 'a', backgroundImage: '/data/bg.png', backgroundImageApply: 'span' };
  const second: ArtboardState = { ...headlineAndPhone(), id: 'b' };
  const boards = normalizeBackgroundImage([first, second]);
  assert.equal(boards[1].backgroundImageSlice?.totalWidth, 1206 * 2, 'the design is sliced at its own size');
  const view = deviceSetView(boards, boards, deviceSetTarget('ipad-pro-13')!, false, null);
  view.boards.forEach((board, index) => {
    assert.equal(board.shown.backgroundImageSlice?.totalWidth, 2064 * 2);
    assert.equal(board.shown.backgroundImageSlice?.offsetX, 2064 * index);
  });
});

test('a layer hidden in the Layers panel shapes nothing in a device layout', () => {
  // A sheet as large as the phone, parked over the headline and switched off.
  const sheet = rect('sheet', 60, 120, 1100, 1500, { hidden: true });
  const plain = headlineAndPhone();
  const withHidden = headlineAndPhone([sheet]);

  // Read as shown it would be part of the picture. Hidden, it is in no row,
  // no hero and no background.
  const reading = readBoard(withHidden);
  const inReading = [...reading.backdrops, ...reading.bands, ...reading.hero, ...reading.rows.flatMap((row) => [...row.texts, ...row.graphics])];
  assert.ok(!inReading.some((item) => item.el.id === 'sheet'), 'the hidden layer is read as part of the design');
  assert.ok(reading.decor.some((item) => item.el.id === 'sheet'), 'it is kept, with what is parked off the artboard');

  for (const format of ['ipad-pro-13', 'android', 'mac'] as DeviceFormat[]) {
    const a = onDevice(plain, format);
    const b = onDevice(withHidden, format);
    // Every other layer lands exactly where it does without the hidden one.
    for (const el of a.elements) {
      assert.deepEqual(boxOf(placed(b, el.id)), boxOf(el), `${format}: ${el.id} moved because of a hidden layer`);
    }
    // The hidden layer is still in the project, still hidden.
    assert.equal(placed(b, 'sheet').hidden, true);
  }
});

/** A picture that continues onto the next artboard, as Orlume's camera does. */
function runningPicture(id: string, x: number, y: number, width: number, height: number): ArtboardElement {
  return {
    id,
    type: 'image',
    imageSrc: '/elements/images/objects/object-vintage-camera.png',
    objectFit: 'contain',
    position: { x, y },
    size: { width, height },
    rotation: 0,
    scale: 1,
    spanArtboards: true,
  } as ArtboardElement;
}

/**
 * Orlume's second artboard, simplified: a camera comes in across the left edge
 * just above a headline in two rows set from the bottom, the first kept left.
 */
function cameraOverHeadline(camera: ArtboardElement | null, title: Partial<TextElementProps> = {}): ArtboardState {
  return board([
    rect('bg', 0, 0, IPHONE.width, IPHONE.height, { fillColor: '#1c1a18' }),
    phone('phone', 303, 120, 600, 1200),
    ...(camera ? [camera] : []),
    { ...text('title', 'Snow at noon,', 120, 1980, 900, 150, 34), textAlign: 'left', lineHeight: 1, ...title },
    { ...text('big', 'then dunes by six', 120, 2140, 1000, 420, 60), lineHeight: 1 },
  ]);
}

/** Where the middle of a text's first line is: the lines are centred down the box. */
function firstLineMiddle(el: TextElementProps): number {
  const box = boxOf(el);
  return box.y + Math.max(0, (box.height - fakeMeasure(el)) / 2) + ((el.fontSize / 0.3) * (el.lineHeight || 1.2)) / 2;
}

test('a headline under a picture that runs onto the next artboard gets smaller type instead of running under it', () => {
  // Text set up from the bottom grows with its type, and the camera keeps its
  // height down the artboard, so on an iPad and on Android the camera came
  // down over "Snow at noon,".
  const design = cameraOverHeadline(runningPicture('camera', -450, 1300, 900, 700));
  assert.deepEqual(readBoard(design).crossing.map((item) => item.el.id), ['camera']);
  // How far the camera's bottom is from the middle of the first line, in the line's type size.
  const reach = (out: ArtboardState) => {
    const title = placed(out, 'title') as TextElementProps;
    return (bottomOf(boxOf(placed(out, 'camera'))) - firstLineMiddle(title)) / (title.fontSize / 0.3);
  };
  const was = reach(design);
  assert.ok(was < -0.4, 'the design keeps the camera above the capitals');
  for (const format of ['ipad-pro-13', 'ipad-11', 'android', 'tablet-10'] as DeviceFormat[]) {
    const out = onDevice(design, format);
    // Above the capitals' top, 0.4 em over the line's middle.
    assert.ok(reach(out) <= -0.4 + 0.02, `${format}: the camera reaches ${reach(out).toFixed(2)} em from the line's middle, ${was.toFixed(2)} in the design`);
    assert.ok(bottomOf(boxOf(placed(out, 'big'))) <= out.size.height + 1, `${format}: the headline runs off the bottom`);
  }
});

test('a shape that runs onto the next artboard, or a picture beside the words, leaves the type alone', () => {
  // A ribbon's box is far larger than what it draws, and a picture beside a
  // centred headline is over none of its letters, though it is inside its box.
  // Echoline's ribbon and Hoppi's dumbbell made the type smaller for nothing.
  const typeOf = (design: ArtboardState, format: DeviceFormat) => (placed(onDevice(design, format), 'title') as TextElementProps).fontSize;
  const centred: Partial<TextElementProps> = { position: { x: 420, y: 1980 }, size: { width: 760, height: 150 }, textAlign: 'center' };
  for (const format of ['ipad-pro-13', 'android', 'tablet-10'] as DeviceFormat[]) {
    const ribbon = cameraOverHeadline(rect('ribbon', -450, 1300, 900, 700, { spanArtboards: true }));
    assert.equal(typeOf(ribbon, format), typeOf(cameraOverHeadline(null), format), `${format}: a shape made the type smaller`);
    // Over the left of the headline's box, which starts at 420, and short of its middle at 800.
    const beside = cameraOverHeadline(runningPicture('camera', -450, 1300, 1100, 700), centred);
    assert.equal(typeOf(beside, format), typeOf(cameraOverHeadline(null, centred), format), `${format}: a picture beside the words made the type smaller`);
  }
});

/**
 * Kelpwell's first artboard, simplified: a band turned 3 degrees across the
 * artboard with a line of words of its own group on it, between a headline
 * and a phone.
 */
function ribbonBoard(options: { words?: boolean; group?: string; turn?: number; shape?: ShapeElementProps['shapeType'] } = {}): ArtboardState {
  const turn = options.turn ?? -3;
  const words: ArtboardElement[] =
    options.words === false
      ? []
      : [{ ...text('words', 'SHOTS · MEALS · WATER · STEPS', 28, 814, 1150, 95, 19), rotation: turn, groupId: options.group ?? 'band' }];
  return board([
    rect('bg', 0, 0, IPHONE.width, IPHONE.height, { fillColor: '#6c57d6' }),
    text('title', 'Your daily dose tracker', 80, 150, 1046, 520, 60),
    { ...rect('ribbon', -80, 766, 1366, 192, { fillColor: '#9c86f6', shapeType: options.shape ?? 'rectangle' }), rotation: turn, groupId: 'band' },
    ...words,
    phone('phone', 203, 1050, 800, 1740),
  ]);
}

test('only a turned band with words of its own group on it is a ribbon', () => {
  assert.deepEqual([...readBoard(ribbonBoard()).ribbons], [['ribbon', ['words']]]);
  // Words of another group, no words, a band that stretches as it is drawn,
  // or a turned shape that would be pulled out of shape made longer.
  assert.equal(readBoard(ribbonBoard({ group: 'other' })).ribbons.size, 0);
  assert.equal(readBoard(ribbonBoard({ words: false })).ribbons.size, 0);
  assert.equal(readBoard(ribbonBoard({ turn: 0 })).ribbons.size, 0);
  assert.equal(readBoard(ribbonBoard({ shape: 'circle' })).ribbons.size, 0);
});

test('a ribbon lies behind its words across the whole artboard, on an iPad and beside a Mac', () => {
  // Left at its height down the artboard, Kelpwell's band hid the headline's
  // last line on an iPad, and on a Mac its words went to the text column
  // without it and ran on under the phone.
  const design = ribbonBoard();
  const turn = (-3 * Math.PI) / 180;
  const ipadPlan = planFor(design, 'ipad-pro-13', { measure: fakeMeasure });
  const macPlan = planFor(design, 'mac', { layout: 'beside', measure: fakeMeasure });
  assert.ok(ipadPlan && macPlan, 'no plan');
  assert.equal(macPlan.layout, 'beside');
  for (const [format, plan] of [['ipad-pro-13', ipadPlan], ['mac', macPlan]] as const) {
    const out = boardOnDevice(design, plan, design, format, null, fakeMeasure);
    const ribbon = placed(out, 'ribbon');
    const words = placed(out, 'words') as TextElementProps;
    const middle = (el: ArtboardElement) => {
      const box = boxOf(el);
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    };
    const r = middle(ribbon);
    const w = middle(words);
    // On its middle line, as in the design.
    const across = -(w.x - r.x) * Math.sin(turn) + (w.y - r.y) * Math.cos(turn);
    assert.ok(Math.abs(across) < 1, `${format}: the words are ${across.toFixed(1)} px off the ribbon's middle line`);
    // Across the artboard, at its turn, as much thicker as the words' type grew.
    assert.equal(ribbon.rotation, -3);
    assert.ok(Math.abs(r.x - out.size.width / 2) < 1, `${format}: the ribbon's middle is at ${r.x.toFixed(0)}`);
    assert.ok(ribbon.size.width * ribbon.scale * Math.cos(turn) >= out.size.width, `${format}: the ribbon stops short of an edge`);
    const k = words.fontSize / 19;
    assert.ok(Math.abs(ribbon.size.height * ribbon.scale - 192 * k) < 1, `${format}: the ribbon is ${ribbon.size.height.toFixed(0)} thick`);
    // Clear of the headline over it, where the headline's middle is.
    const title = boxOf(placed(out, 'title'));
    const at = title.x + title.width / 2;
    const top = r.y + (at - r.x) * Math.tan(turn) - (ribbon.size.height * ribbon.scale) / 2 / Math.cos(turn);
    assert.ok(top >= bottomOf(title) - 1, `${format}: the ribbon reaches ${(bottomOf(title) - top).toFixed(0)} px into the headline`);
    // And its words clear of the phone.
    assert.equal(overlaps(boxOf(words), boxOf(placed(out, 'phone'))), 0, `${format}: the words run under the phone`);
  }
});

test("Kelpwell's turned bands keep their words on them on an iPad and a Mac", async () => {
  for (const [n, band, words] of [
    [1, 'kw1_band_bg', 'kw1_band_text'],
    [5, 'kw5_band_bg', 'kw5_band_text'],
  ] as const) {
    const design = await bundledBoard('kelpwell-glp1', n);
    assert.deepEqual([...readBoard(design).ribbons], [[band, [words]]]);
    for (const format of ['ipad-pro-13', 'mac'] as DeviceFormat[]) {
      const out = onDevice(design, format);
      const ribbon = placed(out, band);
      const turn = ((ribbon.rotation || 0) * Math.PI) / 180;
      const r = boxOf(ribbon);
      const w = boxOf(placed(out, words));
      const across =
        -(w.x + w.width / 2 - (r.x + r.width / 2)) * Math.sin(turn) + (w.y + w.height / 2 - (r.y + r.height / 2)) * Math.cos(turn);
      // The words sit inside the ribbon's thickness, a quarter of it from its middle at most.
      assert.ok(Math.abs(across) <= (ribbon.size.height * ribbon.scale) / 4, `board ${n} on ${format}: the words are ${across.toFixed(0)} px off the ribbon's middle`);
      assert.ok(w.x >= -1 && w.x + w.width <= out.size.width + 1, `board ${n} on ${format}: the words run off the artboard`);
    }
  }
});

/** Share of a box on an artboard of that size. */
const onArtboard = (b: Bounds, size: { width: number; height: number }) => shownOn(b, { x: 0, y: 0, width: size.width, height: size.height });

/**
 * Kelpwell's third artboard, simplified: two cards in a group of their own
 * over a phone that runs off the bottom, the lower one tucked under the upper
 * one near the phone's foot.
 */
function tuckedCards(): ArtboardState {
  return board([
    rect('bg', 0, 0, IPHONE.width, IPHONE.height, { fillColor: '#e0f2fe' }),
    text('title', 'Every shot on cue', 80, 150, 1046, 300, 50),
    phone('phone', 203, PHONE_Y, 800, PHONE_H),
    { ...rect('low', 330, 1900, 560, 520, { fillColor: '#ffffff' }), groupId: 'cards' },
    { ...text('low_words', 'Next dose', 360, 1960, 500, 80, 20), groupId: 'cards' },
    { ...rect('chart', 230, 1250, 760, 680, { fillColor: '#ffffff' }), groupId: 'cards' },
    { ...text('chart_words', 'Dose level', 260, 1290, 700, 80, 20), groupId: 'cards' },
  ]);
}

test('cards kept as drawn over a phone come back onto the artboard with the MacBook it became', () => {
  // A MacBook in the phone's place is half as tall, so the two cards, kept as
  // drawn, reach past its base. Brought back by the base alone, the lower card
  // ran 129 px off the bottom.
  const out = onDevice(withOwnShots(tuckedCards(), 'mac', MAC_SHOT), 'mac');
  const laptop = placed(out, 'phone') as DeviceFrameElementProps;
  assert.equal(laptop.deviceType, 'macbook');
  assert.ok(bottomOf(boxOf(laptop)) <= out.size.height + 1, 'the keyboard runs off the bottom');
  for (const id of ['low', 'low_words', 'chart', 'chart_words']) {
    const box = boxOf(placed(out, id));
    assert.ok(bottomOf(box) <= out.size.height + 1, `${id} runs ${Math.round(bottomOf(box) - out.size.height)} px off the bottom`);
  }
  // Still as drawn: the lower card under the upper one, its words clear of it.
  const chart = boxOf(placed(out, 'chart'));
  assert.ok(boxOf(placed(out, 'low')).y > chart.y, 'the lower card went above the upper one');
  assert.equal(overlaps(boxOf(placed(out, 'low_words')), chart), 0, "the upper card covers the lower card's words");
});

/** Kelpwell's fourth artboard, simplified: a picture leaning in over the phone's top corner from past the left edge. */
function leaningPicture(x: number, width: number, y = 800): ArtboardState {
  return board([
    rect('bg', 0, 0, IPHONE.width, IPHONE.height, { fillColor: '#e0f2fe' }),
    text('title', 'Macros by photo', 80, 120, 1046, 300, 50),
    phone('phone', 203, PHONE_Y, 800, PHONE_H),
    {
      id: 'mascot',
      type: 'image',
      imageSrc: '/elements/images/mascots/mascot-otter-lean.png',
      objectFit: 'contain',
      position: { x, y },
      size: { width, height: 600 },
      rotation: 0,
      scale: 1,
    } as ArtboardElement,
  ]);
}

test('a picture leaning in over the phone from past the edge stays with the MacBook it became', () => {
  // The MacBook in the phone's place is wider than the artboard, and the swap
  // took the picture with the phone's corner to past the left edge. Read as
  // parked off the artboard there, Kelpwell's otter was left out of every
  // rebuilt layout on a Mac.
  const design = leaningPicture(-150, 600);
  assert.ok(onArtboard(boxOf(placed(design, 'mascot')), design.size) >= 0.7);
  const source = withOwnShots(design, 'mac', MAC_SHOT);
  for (const layout of ['auto', 'beside', 'beside-flipped'] as const) {
    const plan = planFor(source, 'mac', { layout, measure: fakeMeasure });
    assert.ok(plan && plan.layout !== 'scaled', `${layout}: no rebuilt layout`);
    const out = boardOnDevice(source, plan, source, 'mac', null, fakeMeasure);
    const mascot = boxOf(placed(out, 'mascot'));
    const laptop = boxOf(placed(out, 'phone'));
    assert.ok(onArtboard(mascot, out.size) >= 0.5, `${layout}: ${Math.round(onArtboard(mascot, out.size) * 100)}% of the picture is on the artboard`);
    // Over the MacBook's top left corner, as it was over the phone's.
    assert.ok(overlaps(mascot, laptop) > 0, `${layout}: the picture is off the MacBook`);
    assert.ok(mascot.y < laptop.y && mascot.x < laptop.x, `${layout}: the picture left the MacBook's top left corner`);
  }
  // One the design hung mostly past the edge (a quarter of it on the phone,
  // under half on the artboard) does not take the MacBook's room: brought
  // along, it made the MacBook 12% smaller and still showed under a tenth of
  // itself.
  const mostlyOff = leaningPicture(-520, 1000, 950);
  assert.ok(onArtboard(boxOf(placed(mostlyOff, 'mascot')), mostlyOff.size) < 0.5);
  const without: ArtboardState = { ...mostlyOff, elements: mostlyOff.elements.filter((el) => el.id !== 'mascot') };
  const laptopWidth = (design: ArtboardState) => boxOf(placed(onDevice(withOwnShots(design, 'mac', MAC_SHOT), 'mac'), 'phone')).width;
  assert.ok(Math.abs(laptopWidth(mostlyOff) - laptopWidth(without)) < 1, 'the MacBook was made smaller for a picture the design kept mostly out of view');
});

/** How wide the MacBook comes out on a Mac with a screenshot of its shape, with the layer and without it. */
function laptopWidths(design: ArtboardState, layerId: string): [number, number] {
  const width = (from: ArtboardState) => boxOf(placed(onDevice(withOwnShots(from, 'mac', MAC_SHOT), 'mac'), 'phone')).width;
  return [width(design), width({ ...design, elements: design.elements.filter((el) => el.id !== layerId) })];
}

test('a glow leaning in from past the edge is not carried with the MacBook', () => {
  // Only a picture comes back with the frame. Brought along, Lavish's
  // background glow made the MacBook smaller for light that barely shows.
  const design = board([
    rect('bg', 0, 0, IPHONE.width, IPHONE.height, { fillColor: '#e0f2fe' }),
    text('title', 'Macros by photo', 80, 120, 1046, 300, 50),
    { ...rect('glow', -150, 800, 600, 600, { fillColor: '#f9a8d4' }), blur: 120 },
    phone('phone', 203, PHONE_Y, 800, PHONE_H),
  ]);
  const [withGlow, without] = laptopWidths(design, 'glow');
  assert.ok(Math.abs(withGlow - without) < 1, `the MacBook is ${Math.round(without - withGlow)} px narrower for the glow`);
});

test('a backdrop drawn down to the bottom edge does not make the MacBook smaller', () => {
  // Rays, a grid or a band behind the phone run on past the bottom edge by
  // design. Brought back onto the artboard with the MacBook, Traceberry's rays
  // and Clacksum's grid made it a third smaller.
  const design = board([
    rect('bg', 0, 0, IPHONE.width, IPHONE.height, { fillColor: '#e0f2fe' }),
    text('title', 'Draw anything', 80, 150, 1046, 300, 50),
    rect('rays', 103, 1500, 1000, IPHONE.height - 1500, { fillColor: '#fde68a' }),
    phone('phone', 203, PHONE_Y, 800, PHONE_H),
  ]);
  const [withRays, without] = laptopWidths(design, 'rays');
  assert.ok(Math.abs(withRays - without) < 1, `the MacBook is ${Math.round(without - withRays)} px narrower for the rays`);
});

test('a sheet drawn down to the bottom edge brings back its words, not its own bottom', () => {
  // The sheet runs on past the edge by design. Its words come back with the
  // MacBook, which is made no smaller than for the words alone.
  const design = board([
    rect('bg', 0, 0, IPHONE.width, IPHONE.height, { fillColor: '#e0f2fe' }),
    text('title', 'Every shot on cue', 80, 150, 1046, 300, 50),
    phone('phone', 203, PHONE_Y, 800, PHONE_H),
    { ...rect('sheet', 243, 2150, 720, IPHONE.height - 2150, { fillColor: '#ffffff' }), groupId: 'sheet' },
    { ...text('sheet_words', 'Next dose', 283, 2200, 640, 80, 20), groupId: 'sheet' },
  ]);
  const out = onDevice(withOwnShots(design, 'mac', MAC_SHOT), 'mac');
  assert.ok(bottomOf(boxOf(placed(out, 'sheet_words'))) <= out.size.height + 1, 'the words run off the bottom');
  const [withSheet, without] = laptopWidths(design, 'sheet');
  assert.ok(Math.abs(withSheet - without) < 1, `the MacBook is ${Math.round(without - withSheet)} px narrower for the sheet`);
});

test("a picture over a card's words is not taken for the card", () => {
  // Repwell's kettlebell, in a group of its own, sits over the weight card's
  // "Day 1". Taken for a card holding it, it made the MacBook 11% smaller.
  const design = board([
    rect('bg', 0, 0, IPHONE.width, IPHONE.height, { fillColor: '#e0f2fe' }),
    text('title', 'Never break the streak', 80, 150, 1046, 300, 50),
    phone('phone', 203, PHONE_Y, 800, PHONE_H),
    {
      id: 'bell',
      type: 'image',
      imageSrc: '/elements/images/mascots/mascot-otter-lean.png',
      objectFit: 'contain',
      position: { x: 150, y: 2150 },
      size: { width: 300, height: 400 },
      rotation: 0,
      scale: 1,
      groupId: 'bell',
    } as ArtboardElement,
    { ...rect('card', 300, 1900, 600, 360, { fillColor: '#ffffff' }), groupId: 'card' },
    { ...text('card_words', 'Day 1', 330, 2190, 120, 50, 20), groupId: 'card' },
  ]);
  const [withBell, without] = laptopWidths(design, 'bell');
  assert.ok(Math.abs(withBell - without) < 1, `the MacBook is ${Math.round(without - withBell)} px narrower for the picture`);
});

test('words on a panel bigger than the phone come back without the panel', () => {
  // A panel bigger than the phone is a backdrop, not a card: its words come
  // back with the MacBook, which is not made smaller to fit the whole panel.
  const design = board([
    rect('bg', 0, 0, IPHONE.width, IPHONE.height, { fillColor: '#e0f2fe' }),
    text('title', 'Every shot on cue', 80, 150, 1046, 300, 50),
    { ...rect('panel', 60, 950, 1086, 1600, { fillColor: '#ffffff' }), groupId: 'panel' },
    phone('phone', 203, PHONE_Y, 800, PHONE_H),
    { ...text('panel_words', 'Track every dose', 283, 2380, 640, 80, 20), groupId: 'panel' },
  ]);
  const out = onDevice(withOwnShots(design, 'mac', MAC_SHOT), 'mac');
  assert.ok(bottomOf(boxOf(placed(out, 'panel_words'))) <= out.size.height + 1, 'the words run off the bottom');
  assert.ok(bottomOf(boxOf(placed(out, 'panel'))) > out.size.height + 1, 'the MacBook was made smaller to fit the whole panel');
});

test("Kelpwell's dose cards and leaning otter keep their places when a Mac screenshot is added", async () => {
  // Board 3: each card moved on its own with the phone's place, and the chart
  // card came down over both dose cards in every layout (an audit, 10 Dec).
  const three = await bundledBoard('kelpwell-glp1', 3);
  // A turned card's words: their box's corner may touch the chart, as drawn.
  const covered = (out: ArtboardState) => {
    const chart = boxOf(placed(out, 'kw3_chart_bg'));
    return ['kw3_last_title', 'kw3_last_dose', 'kw3_next_title', 'kw3_next_time'].filter((id) => {
      const words = boxOf(placed(out, id));
      return overlaps(words, chart) > words.width * words.height * 0.02;
    });
  };
  assert.deepEqual(covered(three), []);
  const source = withOwnShots(three, 'mac', MAC_SHOT);
  for (const layout of ['auto', 'beside-flipped', 'scaled'] as const) {
    const plan = planFor(source, 'mac', { layout, measure: fakeMeasure });
    assert.ok(plan, 'no plan');
    const out = boardOnDevice(source, plan, source, 'mac', null, fakeMeasure);
    assert.deepEqual(covered(out), [], `${layout}: the chart card covers the dose cards' words`);
    for (const id of ['kw3_chart_bg', 'kw3_last_bg', 'kw3_next_bg']) {
      const box = boxOf(placed(out, id));
      assert.ok(bottomOf(box) <= out.size.height + 1, `${layout}: ${id} runs ${Math.round(bottomOf(box) - out.size.height)} px off the bottom`);
    }
  }
  // Board 4: the otter leaning in over the phone's corner was left out.
  const four = withOwnShots(await bundledBoard('kelpwell-glp1', 4), 'mac', MAC_SHOT);
  const out = onDevice(four, 'mac');
  assert.ok(onArtboard(boxOf(placed(out, 'kw4_otter')), out.size) >= 0.5, 'the otter is off the artboard');
});

test('a landscape screenshot keeps its orientation on a device, at the size Publish names', () => {
  const tall = headlineAndPhone();
  const wide = board([rect('bg', 0, 0, 2796, 1290, { fillColor: '#123456' }), text('title', 'Play in landscape', 200, 200, 1200, 200, 60)], { width: 2796, height: 1290 }, 'wide');
  assert.equal(takesPart(wide), false);
  assert.deepEqual(sizeOnDevice(wide, 'ios'), { width: 2622, height: 1206 });
  assert.deepEqual(sizeOnDevice(tall, 'ios'), { width: 1206, height: 2622 });
  // A device that is landscape already, and a tall board, keep the device's size.
  assert.deepEqual(sizeOnDevice(wide, 'mac'), DEVICE_FORMAT_PRESETS.find((entry) => entry.id === 'mac')!.artboard);

  const project = [{ ...tall, id: 'first' }, wide, { ...tall, id: 'third' }];
  const out = boardsOnDevice(project, project, 'ios', null, { measure: fakeMeasure });
  assert.deepEqual(out.map((b) => [b.id, b.size.width, b.size.height]), [
    ['first', 1206, 2622],
    ['wide', 2622, 1206],
    ['third', 1206, 2622],
  ]);
  // Scaled by one factor and centred: 2796 x 1290 into 2622 x 1206 leaves a
  // sliver of edge, not a band of background above and below.
  const title = out[1].elements.find((el) => el.id === 'title')!;
  assert.ok(Math.abs(title.position.y - 200 * (1206 / 1290)) < 1, `${title.position.y}`);
});

test("a game's landscape screen keeps its orientation on a phone and an iPad, and a landscape design with a frame is laid out upright", () => {
  // 2208 x 1242 is the iPhone 5.5-inch landscape size, narrow enough for the
  // layouts. With no frame on it, it is the app's own screen, such as a game's.
  const size = { width: 2208, height: 1242 };
  const game = board(
    [rect('bg', 0, 0, 2208, 1242, { fillColor: '#123456' }), rect('left', 0, 0, 110, 1242), rect('right', 2098, 0, 110, 1242), text('title', 'Play in landscape', 400, 100, 1400, 200, 60)],
    size,
    'game'
  );
  assert.equal(takesPart(game), true);
  assert.deepEqual(sizeOnDevice(game, 'ios'), { width: 2622, height: 1206 });
  assert.deepEqual(sizeOnDevice(game, 'ipad-pro-13'), { width: 2752, height: 2064 });
  assert.equal(planFor(game, 'ios'), null);
  // A recording at that size goes up the same way.
  const clip = board(
    [{ id: 'footage', type: 'video', videoSrc: '/clip.mp4', durationSeconds: 15, position: { x: 0, y: 0 }, size, rotation: 0, scale: 1 } as ArtboardElement],
    size,
    'clip'
  );
  assert.deepEqual(sizeOnDevice(clip, 'ios'), { width: 2622, height: 1206 });

  // The markers at both sides are still on the artboard.
  const [out] = boardsOnDevice([game], [game], 'ios', null, { measure: fakeMeasure });
  assert.deepEqual([out.size.width, out.size.height], [2622, 1206]);
  for (const id of ['left', 'right']) {
    const box = elementVisualBounds(out.elements.find((el) => el.id === id)!);
    assert.ok(box.x >= -0.5 && box.x + box.width <= 2622.5, `${id} at ${box.x} to ${box.x + box.width}`);
  }

  // A landscape design with a phone in it is laid out upright, as is one at
  // a Mac's size, whose frames turn into the device's.
  const framed = board([phone('p', 200, 100, 500, 1000), text('title', 'Plan your week', 900, 300, 1000, 200, 60)], size, 'framed');
  assert.deepEqual(boardsOnDevice([framed], [framed], 'ios', null, { measure: fakeMeasure })[0].size, { width: 1206, height: 2622 });
  const mac = board([rect('bg', 0, 0, 2560, 1600, { fillColor: '#123456' }), text('title', 'Work', 200, 200, 1200, 200, 60)], { width: 2560, height: 1600 }, 'mac');
  assert.deepEqual(sizeOnDevice(mac, 'ios'), { width: 1206, height: 2622 });
  assert.deepEqual(boardsOnDevice([mac], [mac], 'ios', null, { measure: fakeMeasure })[0].size, { width: 1206, height: 2622 });
});

test("a full-screen game recording keeps its orientation with a phone beside it, and one playing in a phone does not", () => {
  // The App Store gets the recording alone, so a phone mockup beside a
  // full-screen recording is left out of the upload. A recording that plays
  // in the phone is the phone's screen, upright.
  const size = { width: 2208, height: 1242 };
  const footage = { id: 'footage', type: 'video', videoSrc: '/game.mp4', durationSeconds: 15, position: { x: 0, y: 0 }, size, rotation: 0, scale: 1 } as ArtboardElement;
  const beside = board([footage, phone('extra', 1720, 140, 337, 741)], size, 'beside');
  assert.deepEqual(sizeOnDevice(beside, 'ios'), { width: 2622, height: 1206 });
  assert.equal(planFor(beside, 'ios'), null);
  const [out] = boardsOnDevice([beside], [beside], 'ios', null, { measure: fakeMeasure });
  assert.deepEqual(out.size, { width: 2622, height: 1206 });

  const inPhone = board(
    [{ id: 'screen', type: 'video-device', deviceType: 'iphone-17-pro', videoSrc: '/game.mp4', durationSeconds: 15, position: { x: 800, y: 60 }, size: { width: 540, height: 1120 }, rotation: 0, scale: 1 } as ArtboardElement],
    size,
    'in-phone'
  );
  assert.deepEqual(sizeOnDevice(inPhone, 'ios'), { width: 1206, height: 2622 });

  // A designed screenshot with the same phone on it is laid out upright, as before.
  const still = board([rect('bg', 0, 0, 2208, 1242, { fillColor: '#123456' }), phone('extra', 1720, 140, 337, 741)], size, 'still');
  assert.deepEqual(sizeOnDevice(still, 'ios'), { width: 1206, height: 2622 });
});
