// Letters that lean out past the end of their line: how a text box clips, how
// far such a letter counts as painting, and the gradient that has to reach it
// without moving the text or its colours.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { textGradientCss } from '@/lib/elementStyle';
import { gradientTextStyle, leanShadows, textClip, textLeanReach, typeLeans } from '@/lib/textLean';
import type { TextFillGradient } from '@/types/artboard';

const CUT_ALL_ROUND = { overflowX: 'hidden', overflowY: 'hidden' };

/** Run `check` in a browser that does or does not know `overflow: clip`. */
function inBrowser(knowsClip: boolean, check: () => void): void {
  const page = globalThis as { CSS?: unknown };
  const had = page.CSS;
  page.CSS = { supports: (property: string, value: string) => knowsClip && property === 'overflow-y' && value === 'clip' };
  try {
    check();
  } finally {
    if (had === undefined) delete page.CSS;
    else page.CSS = had;
  }
}

test('a text box cuts off the top and the bottom only, and all four sides while it is edited', () => {
  inBrowser(true, () => {
    assert.deepEqual(textClip(false), { overflowX: 'visible', overflowY: 'clip' });
    // A box that clips this way cannot scroll to the caret.
    assert.deepEqual(textClip(true), CUT_ALL_ROUND);
  });
});

test('Safari before 16 and a page that is not there yet get the box that cuts all round', () => {
  // `visible` next to a value the browser does not know would leave the text
  // running out over the top and the bottom as well.
  inBrowser(false, () => assert.deepEqual(textClip(false), CUT_ALL_ROUND));
  assert.deepEqual(textClip(false), CUT_ALL_ROUND);
});

test('a letter can paint half an em past its box, in whole pixels of the type as it is drawn', () => {
  // 48 is drawn at 160 px (fontSize / 0.3).
  assert.equal(textLeanReach({ fontSize: 48, fontFamily: 'Great Vibes' }), 80);
  assert.equal(textLeanReach({ fontSize: 50, fontFamily: 'Outfit', fontStyle: 'italic' }), 84);
  for (const fontSize of [0, -4, Number.NaN]) {
    assert.equal(textLeanReach({ fontSize, fontFamily: 'Great Vibes' }), 0, String(fontSize));
  }
});

test('only type that leans paints past the sides of its box', () => {
  // Upright faces keep to their lines.
  for (const fontFamily of ['Arial', 'Outfit', 'Noto Sans JP', 'Playfair Display', 'Courier New', '']) {
    assert.equal(typeLeans({ fontFamily }), false, fontFamily);
    assert.equal(textLeanReach({ fontSize: 48, fontFamily }), 0, fontFamily);
  }
  // Slanted type, handwriting and script faces, and a face the app has no
  // record of, such as one the user added, may lean.
  assert.equal(typeLeans({ fontFamily: 'Arial', fontStyle: 'italic' }), true);
  assert.equal(typeLeans({ fontFamily: 'Arial', fontStyle: ' Oblique 10deg' }), true);
  for (const fontFamily of ['Pacifico', 'Great Vibes', 'Lobster', 'My Brand Sans']) {
    assert.equal(typeLeans({ fontFamily }), true, fontFamily);
  }
});

test('italic type gets shadows nobody sees, as far out to each side as a letter leans', () => {
  const shadows = '80px 0 0 transparent, -80px 0 0 transparent';
  assert.equal(leanShadows({ fontSize: 48, fontStyle: 'italic' }), shadows);
  assert.equal(leanShadows({ fontSize: 48, fontStyle: ' Oblique 10deg' }), shadows);
  for (const fontStyle of [undefined, '', 'normal', 'italics']) assert.equal(leanShadows({ fontSize: 48, fontStyle }), null, String(fontStyle));
  assert.equal(leanShadows({ fontSize: 0, fontStyle: 'italic' }), null);
});

/** Where a point of a box falls along its gradient, from 0 at the first colour to 1 at the last, the way CSS lays it out. */
function along(angle: number, box: { width: number; height: number }, x: number, y: number): number {
  const turn = (angle * Math.PI) / 180;
  const line = Math.abs(box.width * Math.sin(turn)) + Math.abs(box.height * Math.cos(turn));
  return 0.5 + ((x - box.width / 2) * Math.sin(turn) - (y - box.height / 2) * Math.cos(turn)) / line;
}

/** The stops of a gradient, in shares of its line. */
function stopsOf(css: string): number[] {
  return [...css.matchAll(/#\w{6} (-?[\d.]+)%/g)].map((match) => Number(match[1]) / 100);
}

test('a gradient painted on a wider box keeps every colour where it was', () => {
  const size = { width: 900, height: 300 };
  const past = 40;
  const wide = { width: size.width + 2 * past, height: size.height };
  for (const angle of [90, 270, 45, 135, 200, 317]) {
    const gradient: TextFillGradient = { color1: '#ff0000', color2: '#0000ff', via: ['#00ff00'], angle };
    const stops = stopsOf(textGradientCss(gradient, { ...size, past })!);
    assert.equal(stops.length, 3, `${angle} degrees`);
    for (const [x, y] of [[0, 0], [450, 150], [900, 0], [120, 280], [900, 300]]) {
      const was = along(angle, size, x, y);
      // The point is `past` further along on the wider box, and the line from
      // the first stop to the last there has to say the same.
      const share = (along(angle, wide, x + past, y) - stops[0]) / (stops[2] - stops[0]);
      assert.ok(Math.abs(share - was) < 1e-4, `${angle} degrees at ${x}, ${y}: ${was} became ${share}`);
    }
    assert.ok(Math.abs(stops[1] - (stops[0] + stops[2]) / 2) < 1e-4, `${angle} degrees: the middle colour moved`);
  }
});

test('a gradient that runs straight down needs no stops, and one with no box to fit has none', () => {
  const down: TextFillGradient = { color1: '#ff0000', color2: '#0000ff', angle: 180 };
  const plain = 'linear-gradient(180deg, #ff0000, #0000ff)';
  assert.equal(textGradientCss(down), plain);
  assert.equal(textGradientCss(down, { width: 900, height: 300, past: 40 }), plain);
  assert.equal(textGradientCss({ ...down, angle: 0 }, { width: 900, height: 300, past: 40 }), 'linear-gradient(0deg, #ff0000, #0000ff)');
  assert.equal(textGradientCss({ ...down, angle: 90 }), 'linear-gradient(90deg, #ff0000, #0000ff)');
  assert.equal(textGradientCss(undefined, { width: 900, height: 300, past: 40 }), undefined);
});

test('type in a gradient gets a box that reaches out to both sides and leaves the text where it was', () => {
  const fillGradient: TextFillGradient = { color1: '#ff0000', color2: '#0000ff', angle: 90 };
  // 48 is drawn at 160 px, and a quarter of that is 40.
  const style = gradientTextStyle({ fontSize: 48, size: { width: 600, height: 200 }, scale: 1.5, fillGradient }, 2)!;
  assert.equal(style.margin, '0 -40px');
  assert.equal(style.width, 'calc(100% + 80px)');
  assert.equal(style.padding, '2px 42px');
  assert.equal(style.WebkitTextFillColor, 'transparent');
  // The gradient belongs to the box as it is on the artboard, scale and all.
  assert.equal(style.backgroundImage, textGradientCss(fillGradient, { width: 900, height: 300, past: 40 }));

  assert.equal(gradientTextStyle({ fontSize: 48, size: { width: 600, height: 200 }, scale: 1 }, 2), null);
});
