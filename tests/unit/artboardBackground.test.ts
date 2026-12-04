// src/lib/artboardBackground.ts: what colour an artboard is. A theme token is
// white on a board; an hsl() colour of its own was painted white too, in the
// editor, the PNG and the App Preview video, until December 2026.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ARTBOARD_BACKING, artboardBackground, artboardBacking, artboardPaint } from '@/lib/artboardBackground';

test('an hsl() colour is the colour, and only a theme token or nothing is white', () => {
  for (const colour of ['hsl(144 75% 40% / 65%)', 'hsl(144, 75%, 40%)', 'hsla(144, 75%, 40%, 0.65)', 'rgba(255, 0, 0, 0.3)', '#1e6a56']) {
    assert.deepEqual(artboardBackground({ backgroundType: 'solid', backgroundColor: colour }), { backgroundColor: colour, backgroundImage: 'none' }, colour);
    assert.deepEqual(artboardPaint({ backgroundType: 'solid', backgroundColor: colour }), { backgroundColor: colour, backgroundImage: 'none' }, colour);
  }
  for (const token of ['hsl(var(--background))', 'var(--card)', '', undefined]) {
    assert.equal(artboardBackground({ backgroundType: 'solid', backgroundColor: token }).backgroundColor, 'white', String(token));
  }
});

test('a gradient is painted alone, with its first stop kept as the board colour', () => {
  const board = { backgroundType: 'gradient' as const, backgroundGradient: { color1: 'hsl(144 75% 40%)', color2: 'transparent', angle: 90 } };
  assert.deepEqual(artboardBackground(board), { backgroundColor: 'hsl(144 75% 40%)', backgroundImage: 'linear-gradient(90deg, hsl(144 75% 40%), transparent)' });
  assert.deepEqual(artboardPaint(board), { backgroundColor: 'transparent', backgroundImage: 'linear-gradient(90deg, hsl(144 75% 40%), transparent)' });
});

test('a store picture is laid over white wherever it is drawn, an app icon over nothing', () => {
  // The canvas and every preview (StaticArtboard) take the same rule. An icon's
  // dark, tinted and themed looks draw its front over the system's own
  // background, which the white hid in the previews.
  assert.equal(artboardBacking({}), ARTBOARD_BACKING);
  assert.equal(artboardBacking({ appIcon: {} }), undefined);
  assert.equal(artboardBacking({ appIcon: { dark: 'light' } }), undefined);
});
