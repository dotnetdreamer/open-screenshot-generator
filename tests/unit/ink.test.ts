// How far letters reach out of the lines they are set in. The browser measures
// that on a canvas, so here is a canvas with letters of known sizes: what is
// checked is what is made of them.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { forgetInk, inkReach, linesApart, lineWidth } from '@/lib/creative/ink';
import { takenWidth, type Face } from '@/lib/creative/typeFit';
import { facesDeclared } from '@/lib/fontsSettled';

/** In ems: how far a letter goes over and under the baseline, and past its own end. Every letter is half an em wide. */
const LETTERS: Record<string, { up: number; down: number; past?: number }> = {
  x: { up: 0.5, down: 0 },
  g: { up: 0.5, down: 0.4 },
  É: { up: 1.1, down: 0 },
  k: { up: 0.7, down: 0, past: 0.2 },
};
/** The face's own height, which the browser centres in a line. */
const RISE = 0.95;
const FALL = 0.25;

const pen: { font: string; letterSpacing?: string; measureText: (text: string) => object } = {
  font: '',
  letterSpacing: '0px',
  measureText(text) {
    const px = Number(/(\d+)px/.exec(pen.font)![1]);
    const spacing = parseFloat(pen.letterSpacing ?? '0');
    const letters = [...text].map((char) => LETTERS[char] ?? { up: 0, down: 0 });
    const width = letters.length * (px / 2 + spacing);
    return {
      width,
      actualBoundingBoxLeft: 0,
      // The spacing after the last letter is part of the width and not of its ink.
      actualBoundingBoxRight: width - spacing + (letters[letters.length - 1]?.past ?? 0) * px,
      actualBoundingBoxAscent: Math.max(0, ...letters.map(({ up }) => up)) * px,
      actualBoundingBoxDescent: Math.max(0, ...letters.map(({ down }) => down)) * px,
      fontBoundingBoxAscent: RISE * px,
      fontBoundingBoxDescent: FALL * px,
    };
  },
};

const FACE: Face = { fontFamily: 'Pacifico', fontWeight: '700', lineHeight: 1.08, tracking: 0 };
const near = (value: number, wanted: number, what?: string) => assert.ok(Math.abs(value - wanted) < 1e-6, `${what ?? ''} ${value}, not ${wanted}`);

test('without a page nothing reaches out, and a line has no width to tell', () => {
  assert.deepEqual(inkReach('gÉ', FACE), { tall: 0, wide: 0 });
  assert.equal(linesApart('g\nÉ', FACE), FACE);
  assert.equal(lineWidth('xx', FACE), null);
});

test('what counts is over the first line and under the last one, with a little to spare', () => {
  // A box of text measured on the page has no height here, so the type fit falls back to its estimate.
  (globalThis as { document?: unknown }).document = {
    createElement: (tag: string) => (tag === 'canvas' ? { getContext: () => pen } : { style: {}, setAttribute: () => {} }),
    getElementById: () => null,
    body: { appendChild: () => {} },
  };
  // The face stands centred in a line of 1.08, so the baseline is at 0.89 and there is 0.19 under it.
  near(inkReach('xg', FACE).tall, 0.4 - 0.19 + 0.02, 'a tail');
  near(inkReach('Éx', FACE).tall, 1.1 - 0.89 + 0.02, 'an accent');
  near(inkReach('xg\nÉx', FACE).tall, 0, 'both inside the box, between the lines');
  near(inkReach('xx\ng', FACE).tall, 0.23);
  // Lines further apart have the room for it.
  near(inkReach('xg', { ...FACE, lineHeight: 1.6 }).tall, 0);
});

test('a letter that leans out at the end of any word counts, and tight tracking takes room from the last letter', () => {
  near(inkReach('xk xx', FACE).wide, 0.2);
  near(inkReach('kx xx', FACE).wide, 0, 'inside a word it leans over the next letter');
  near(inkReach('xk', { ...FACE, tracking: -0.05 }).wide, 0.25);
  near(inkReach('xk', { ...FACE, tracking: 0.05 }).wide, 0.15);
});

test('lines stand as far apart as the tails of one and the tops of the next need, and no closer than they were', () => {
  assert.equal(linesApart('xx\nxx', FACE), FACE);
  near(linesApart('xg\nÉx', FACE).lineHeight, 1.53);
  // The other way round nothing meets.
  assert.equal(linesApart('Éx\nxg', FACE), FACE);
  // When the box makes the lines, any word can come under any other.
  near(linesApart('Éx xg', FACE, true).lineHeight, 1.53);
  assert.equal(linesApart('Éx xg', FACE), FACE);
  assert.deepEqual({ ...linesApart('xg\nÉx', FACE), lineHeight: 0 }, { ...FACE, lineHeight: 0 }, 'nothing else about the face changes');
});

test('Safari has no letter spacing on a canvas, and the same comes out', () => {
  const faces = [FACE, { ...FACE, tracking: -0.05 }, { ...FACE, tracking: 0.05 }];
  const all = () => faces.map((face) => [lineWidth('xxk', face)!, inkReach('xxk', face).wide, inkReach('xg', face).tall]);
  forgetInk();
  const withIt = all();
  delete pen.letterSpacing;
  forgetInk();
  const without = all();
  withIt.flat().forEach((value, index) => near(without.flat()[index], value, `measurement ${index}`));
  near(withIt[1][0], 3 * 0.45);
  pen.letterSpacing = '0px';
});

test('a measurement is kept until a font arrives', async () => {
  const page = (globalThis as { document?: { fonts?: unknown } }).document!;
  page.fonts = { load: () => Promise.resolve([]) };
  forgetInk();
  const before = inkReach('xg', FACE);
  LETTERS.g.down = 0.6;
  assert.equal(inkReach('xg', FACE), before);
  // The page has the rules for the face now, so whatever was measured in it is measured again.
  facesDeclared();
  await new Promise((resolve) => setTimeout(resolve, 5));
  near(inkReach('xg', FACE).tall, 0.6 - 0.19 + 0.02);
  LETTERS.g.down = 0.4;
  delete page.fonts;
});

test('a letter that leans out at the end of a line takes room from what stands beside the copy', () => {
  const copy = { content: 'xxk', size: { width: 1000, height: 200 }, fontSize: 30, fontFamily: 'Pacifico', fontWeight: '700', lineHeight: 1.08, letterSpacing: 0 };
  forgetInk();
  const leaning = takenWidth(copy);
  LETTERS.k.past = 0;
  forgetInk();
  const upright = takenWidth(copy);
  LETTERS.k.past = 0.2;
  forgetInk();
  // At 100 px the "k" leans 20 px past its line, and the box pads each end by 2. Centred copy needs that at both ends.
  near(leaning - upright, 2 * (20 - 2));
});
