import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fillTemplate, slotOwners, type PlaceableShot } from '@/lib/intake/autoFill';
import type { ArtboardElement, ArtboardState, DeviceFrameElementProps, DeviceType, Project } from '@/types/artboard';

function frame(id: string, deviceType: DeviceType): DeviceFrameElementProps {
  return {
    id,
    type: 'device',
    deviceType,
    position: { x: 100, y: 400 },
    size: { width: 600, height: 1256 },
    rotation: 0,
    scale: 1,
    screenshotSrc: `/data/projects/demo-${id}.png`,
    screenshotObjectFit: 'cover',
    screenshotRect: { left: 0, top: 0, width: 100, height: 100 },
  } as DeviceFrameElementProps;
}

function board(id: string, elements: ArtboardElement[]): ArtboardState {
  return { id, name: id, position: { x: 0, y: 0 }, size: { width: 1206, height: 2622 }, backgroundColor: '#000000', zoom: 1, elements };
}

function template(boards: ArtboardState[]): Project {
  return { id: 'template_test', name: 'Test', timestamp: '2026-11-27T00:00:00.000Z', projectData: boards } as unknown as Project;
}

function shot(id: string, device: DeviceType): PlaceableShot {
  return { id, dataUrl: `asset:${id}`, width: device === 'apple-watch' ? 416 : 1206, height: device === 'apple-watch' ? 496 : 2622, device };
}

/** The screenshot each frame shows, by frame id. */
function screens(project: Project): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = {};
  for (const b of project.projectData ?? []) for (const el of b.elements) if (el.type === 'device') out[el.id] = (el as DeviceFrameElementProps).screenshotSrc;
  return out;
}

// A phone, then two watches on one artboard, then two phones: how a training app shows its watch app.
const withWatches = () => template([
  board('b1', [frame('phone-1', 'iphone-15-pro')]),
  board('b2', [frame('watch-1', 'apple-watch'), frame('watch-2', 'apple-watch')]),
  board('b3', [frame('phone-2', 'iphone-15-pro')]),
  board('b4', [frame('phone-3', 'iphone-15-pro')]),
]);

test('phone screenshots skip the watch faces and fill the phones in order', () => {
  const shots = [shot('p1', 'iphone-15-pro'), shot('p2', 'iphone-15-pro'), shot('p3', 'iphone-15-pro')];
  const result = fillTemplate(withWatches(), shots, { unusedBoards: 'keep' });
  const s = screens(result.project);
  assert.equal(s['phone-1'], 'asset:p1');
  assert.equal(s['phone-2'], 'asset:p2');
  assert.equal(s['phone-3'], 'asset:p3');
  // The watches keep the template's own watch screens.
  assert.equal(s['watch-1'], '/data/projects/demo-watch-1.png');
  assert.equal(s['watch-2'], '/data/projects/demo-watch-2.png');
  assert.equal(result.placed, 3);
  assert.equal(result.unfilled, 2);
});

test("a frame the fill leaves empty holds no size, and a filled one holds its screenshot's", () => {
  const sampled = (id: string) => ({ ...frame(id, 'iphone-15-pro'), naturalScreenshotWidth: 1179, naturalScreenshotHeight: 2556 });
  // One artboard with two phones, kept on the strength of the first.
  const result = fillTemplate(template([board('b1', [sampled('phone-1'), sampled('phone-2')])]), [shot('p1', 'iphone-15-pro')]);
  const [first, second] = (result.project.projectData ?? [])[0].elements as DeviceFrameElementProps[];
  assert.deepEqual([first.screenshotSrc, first.naturalScreenshotWidth, first.naturalScreenshotHeight], ['asset:p1', 1206, 2622]);
  assert.deepEqual([second.screenshotSrc, second.naturalScreenshotWidth, second.naturalScreenshotHeight], [undefined, undefined, undefined]);
  assert.equal(result.unfilled, 1);
});

test('an artboard of watches that got no watch screenshot is dropped like any unfilled one', () => {
  const shots = [shot('p1', 'iphone-15-pro'), shot('p2', 'iphone-15-pro'), shot('p3', 'iphone-15-pro')];
  const result = fillTemplate(withWatches(), shots);
  assert.deepEqual(result.project.projectData?.map((b) => b.id), ['b1', 'b3', 'b4']);
  assert.equal(result.trimmed, 1);
});

test('watch screenshots go to the watches and phone screenshots to the phones, whatever the order', () => {
  const shots = [shot('p1', 'iphone-15-pro'), shot('p2', 'iphone-15-pro'), shot('w1', 'apple-watch'), shot('p3', 'iphone-15-pro'), shot('w2', 'apple-watch')];
  const result = fillTemplate(withWatches(), shots);
  const s = screens(result.project);
  assert.deepEqual(s, {
    'phone-1': 'asset:p1',
    'watch-1': 'asset:w1',
    'watch-2': 'asset:w2',
    'phone-2': 'asset:p2',
    'phone-3': 'asset:p3',
  });
  assert.equal(result.trimmed, 0);
});

test('a big square picture goes into a phone frame even when it was guessed a watch', () => {
  const phonesOnly = template([board('b1', [frame('phone-1', 'iphone-15-pro')]), board('b2', [frame('phone-2', 'iphone-15-pro')])]);
  // What the classifier used to say about a 1440 x 1440 picture, at 24% confidence.
  const square: PlaceableShot = { id: 'sq', dataUrl: 'asset:sq', width: 1440, height: 1440, device: 'apple-watch' };
  const result = fillTemplate(phonesOnly, [square, shot('p1', 'iphone-15-pro')], { unusedBoards: 'keep' });
  assert.deepEqual(screens(result.project), { 'phone-1': 'asset:sq', 'phone-2': 'asset:p1' });
  assert.equal(result.placed, 2);
});

test('a watch screenshot never lands in a phone frame', () => {
  const phonesOnly = template([board('b1', [frame('phone-1', 'iphone-15-pro')]), board('b2', [frame('phone-2', 'iphone-15-pro')])]);
  const result = fillTemplate(phonesOnly, [shot('w1', 'apple-watch'), shot('p1', 'iphone-15-pro')], { unusedBoards: 'keep' });
  const s = screens(result.project);
  assert.equal(s['phone-1'], 'asset:p1');
  assert.equal(s['phone-2'], '/data/projects/demo-phone-2.png');
});

test('with no watch anywhere, the upload fills the frames in the order it came, repeating on request', () => {
  const phones = template([
    board('b1', [frame('a', 'iphone-15-pro')]),
    board('b2', [frame('b', 'android-punch-hole'), frame('c', 'iphone-15-pro')]),
    board('b3', [frame('d', 'iphone-15-pro')]),
  ]);
  const shots = [shot('p1', 'iphone-15-pro'), shot('p2', 'iphone-15-pro')];
  const result = fillTemplate(phones, shots, { unusedBoards: 'repeat' });
  assert.deepEqual(screens(result.project), { a: 'asset:p1', b: 'asset:p2', c: 'asset:p1', d: 'asset:p2' });
});

/** A drawn layer, `width` wide from `x`, that carries on onto the board beside it when `span` is set. */
function shape(id: string, x: number, width: number, extra: Partial<ArtboardElement> = {}): ArtboardElement {
  return {
    id,
    type: 'shape',
    shapeType: 'circle',
    position: { x, y: 600 },
    size: { width, height: 360 },
    rotation: 0,
    scale: 1,
    fillColor: '#ffffff',
    ...extra,
  } as unknown as ArtboardElement;
}

/** Board ids, and the layer ids on each. */
function layers(project: Project): Record<string, string[]> {
  return Object.fromEntries((project.projectData ?? []).map((b) => [b.id, b.elements.map((el) => el.id)]));
}

const phones = (...ids: string[]) => ids.map((id) => frame(id, 'iphone-15-pro'));

// Tickrow's shape: title cards between phones, two phones on the sixth board,
// and an eye on it that carries on onto the seventh.
const tickrowLike = () =>
  template([
    board('b1', []),
    board('b2', phones('p2')),
    board('b3', []),
    board('b4', phones('p4')),
    board('b5', [shape('b5-ribbon', 900, 600, { spanArtboards: true })]),
    board('b6', [
      ...phones('p6-light', 'p6-dark'),
      shape('b6-eye-white', 906, 600, { spanArtboards: true, groupId: 'eye' }),
      shape('b6-eye-iris', 1096, 220, { spanArtboards: true, groupId: 'eye' }),
      shape('b6-eye-lid', 906, 600, { spanArtboards: true, groupId: 'eye' }),
    ]),
    board('b7', [...phones('p7'), shape('b7-wave', -300, 700, { spanArtboards: true })]),
  ]);

const three = () => [shot('s1', 'iphone-15-pro'), shot('s2', 'iphone-15-pro'), shot('s3', 'iphone-15-pro')];

test('a board the shots left cannot fill whole is passed over when the rest fit whole further on', () => {
  const result = fillTemplate(tickrowLike(), three());
  assert.deepEqual(
    result.project.projectData?.map((b) => b.id),
    ['b1', 'b2', 'b3', 'b4', 'b5', 'b7'],
    'the two-phone board goes, and the one-phone board after it takes the third shot'
  );
  const s = screens(result.project);
  assert.deepEqual([s.p2, s.p4, s.p7], ['asset:s1', 'asset:s2', 'asset:s3']);
  assert.equal(result.placed, 3);
  assert.equal(result.unfilled, 0, 'no empty phone');
  assert.equal(result.trimmed, 1);
});

// Orlume's shape: two art boards in a row after the first phone, and one at the end.
const orlumeLike = () =>
  template([
    board('b1', phones('p1')),
    board('b2', []),
    board('b3', []),
    board('b4', phones('p4')),
    board('b5', phones('p5')),
    board('b6', []),
  ]);

test('two boards without a phone in a row stay together', () => {
  const full = fillTemplate(orlumeLike(), three());
  assert.deepEqual(full.project.projectData?.map((b) => b.id), ['b1', 'b2', 'b3', 'b4', 'b5', 'b6'], 'every phone filled keeps every board');
  assert.equal(full.trimmed, 0);
  const one = fillTemplate(orlumeLike(), [shot('s1', 'iphone-15-pro')]);
  assert.deepEqual(one.project.projectData?.map((b) => b.id), ['b1', 'b2', 'b3'], 'the art boards after the filled phone stay, the ones after dropped phones go');
  assert.equal(one.trimmed, 3);
});

test('the slots Quick start lights up are the ones the fill uses', () => {
  const owners = slotOwners(tickrowLike(), three(), 'trim');
  assert.deepEqual(Object.fromEntries(owners), { p2: 0, p4: 1, p7: 2 });
  // A card previews with 'keep', and puts the shots in the same frames.
  const s = screens(fillTemplate(tickrowLike(), three(), { unusedBoards: 'keep' }).project);
  assert.deepEqual([s.p2, s.p4, s['p6-light'], s.p7], ['asset:s1', 'asset:s2', '/data/projects/demo-p6-light.png', 'asset:s3']);
});

test('a board that cannot be filled whole is filled as far as it goes when passing it over would lose a shot', () => {
  const twoAndTwo = template([board('b1', phones('a', 'b')), board('b2', phones('c', 'd'))]);
  const result = fillTemplate(twoAndTwo, three());
  const s = screens(result.project);
  assert.deepEqual([s.a, s.b, s.c, s.d], ['asset:s1', 'asset:s2', 'asset:s3', undefined]);
  assert.equal(result.placed, 3);
  assert.deepEqual(slotOwners(twoAndTwo, three(), 'trim').get('c'), 2);
});

test('a drawing the trim cuts in half goes, with its group', () => {
  // Four shots fill both phones of the sixth board, and nothing is left for the seventh.
  const four = [...three(), shot('s4', 'iphone-15-pro')];
  const result = fillTemplate(tickrowLike(), four);
  const kept = layers(result.project);
  assert.deepEqual(Object.keys(kept), ['b1', 'b2', 'b3', 'b4', 'b5', 'b6']);
  assert.deepEqual(kept.b6, ['p6-light', 'p6-dark'], 'no half of the eye at the edge of the last board');
  assert.deepEqual(kept.b5, ['b5-ribbon'], 'the ribbon still meets the sixth board');
});

test('a drawing that would run onto a board it was not drawn for goes, on either side', () => {
  // The sixth board is passed over, so the fifth and the seventh meet.
  const kept = layers(fillTemplate(tickrowLike(), three()).project);
  assert.deepEqual(kept.b5, [], 'the ribbon would run on into the seventh board');
  assert.deepEqual(kept.b7, ['p7'], 'and the wave into the fifth');
});

test('a drawing mostly on its own board stays, and stops at its edge when another board sits beside it now', () => {
  const sun = () => shape('b2-sun', 300, 1000, { spanArtboards: true, spanBehind: true });
  // The last board: nine tenths of the sun is on it, and the rest runs off the picture.
  const last = fillTemplate(template([board('b1', phones('p1')), board('b2', [...phones('p2'), sun()]), board('b3', phones('p3'))]), [
    shot('s1', 'iphone-15-pro'),
    shot('s2', 'iphone-15-pro'),
  ]).project;
  const ending = last.projectData?.[1].elements.find((el) => el.id === 'b2-sun');
  assert.equal(ending?.spanArtboards, true, 'nothing is beside it to run onto, so it is left as drawn');

  // The board after it is passed over, and the one after that takes its place.
  const replaced = fillTemplate(
    template([board('b1', phones('p1')), board('b2', [...phones('p2'), sun()]), board('b3', phones('p3a', 'p3b')), board('b4', phones('p4'))]),
    three()
  ).project;
  assert.deepEqual(replaced.projectData?.map((b) => b.id), ['b1', 'b2', 'b4']);
  const stopped = replaced.projectData?.[1].elements.find((el) => el.id === 'b2-sun');
  assert.ok(stopped, 'the sun stays');
  assert.equal(stopped.spanArtboards, undefined, 'and stops at the edge of its board instead of running onto b4');
  assert.equal(stopped.spanBehind, undefined);
});

test('a drawing bigger than its board stays cut at the edge, rather than leave the board bare', () => {
  // A calculator twice a board wide, laid across the seam: less than half of it is on the first board.
  const calculator = shape('b1-calculator', -200, 2400, { spanArtboards: true, groupId: 'calculator' });
  const strip = template([board('b1', [calculator]), board('b2', phones('p2a', 'p2b')), board('b3', phones('p3'))]);
  const result = fillTemplate(strip, [shot('s1', 'iphone-15-pro')]);
  assert.deepEqual(result.project.projectData?.map((b) => b.id), ['b1', 'b3']);
  const kept = result.project.projectData?.[0].elements.find((el) => el.id === 'b1-calculator');
  assert.ok(kept, 'the calculator stays on the first board');
  assert.equal(kept.spanArtboards, undefined, 'and stops at its edge instead of covering the phone on b3');
});

test('a frame, words, and a group holding either stay, whatever they carry on onto', () => {
  const words = { id: 'b2-words', type: 'text', content: 'Carries on', position: { x: 900, y: 200 }, size: { width: 600, height: 200 }, rotation: 0, scale: 1, spanArtboards: true } as unknown as ArtboardElement;
  const held = template([
    board('b1', [
      { ...frame('p1', 'iphone-15-pro'), position: { x: 700, y: 400 }, spanArtboards: true, groupId: 'phone' } as DeviceFrameElementProps,
      shape('b1-hand', 1000, 500, { spanArtboards: true, groupId: 'phone' }),
      words,
    ]),
    board('b2', phones('p2')),
  ]);
  const result = fillTemplate(held, [shot('s1', 'iphone-15-pro')]);
  assert.deepEqual(layers(result.project), { b1: ['p1', 'b1-hand', 'b2-words'] });
});
