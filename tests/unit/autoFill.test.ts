import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fillTemplate, type PlaceableShot } from '@/lib/intake/autoFill';
import type { ArtboardState, DeviceFrameElementProps, DeviceType, Project } from '@/types/artboard';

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

function board(id: string, frames: DeviceFrameElementProps[]): ArtboardState {
  return { id, name: id, position: { x: 0, y: 0 }, size: { width: 1206, height: 2622 }, backgroundColor: '#000000', zoom: 1, elements: frames };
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
