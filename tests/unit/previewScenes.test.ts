// The ready-made App Preview scenes (src/lib/previewScenes.ts) read cleanly in
// both places they are seen: on the canvas, where every layer is drawn at
// rest, and in the cut the App Store gets, where the recording fills the frame
// and the gesture hints move with it while the copy stays where it is.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PREVIEW_SCENES, buildPreviewScenePreset } from '@/lib/previewScenes';
import { storeCut } from '@/lib/storePreview/posterFrame';
import type { ArtboardElement, ArtboardState, Size } from '@/types/artboard';

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

const boxOf = (el: ArtboardElement): Box => {
  const scale = el.scale || 1;
  return { x: el.position.x, y: el.position.y, width: el.size.width * scale, height: el.size.height * scale };
};

/** How far two boxes overlap, in square pixels, once `margin` is added around the first. */
const overlap = (a: Box, b: Box, margin = 0): number => {
  const width = Math.min(a.x + a.width + margin, b.x + b.width) - Math.max(a.x - margin, b.x);
  const height = Math.min(a.y + a.height + margin, b.y + b.height) - Math.max(a.y - margin, b.y);
  return width > 0 && height > 0 ? Math.round(width * height) : 0;
};

/** A scene dropped onto a board of `size`, with a recording of `recording`'s shape in its phone. */
function sceneBoard(id: string, size: Size | null, recording?: Size): ArtboardState {
  const preset = buildPreviewScenePreset(id, size)!;
  const elements = preset.elements!.map((el) =>
    el.type === 'video-device'
      ? ({
          ...el,
          videoSrc: 'recording.mp4',
          ...(recording ? { naturalVideoWidth: recording.width, naturalVideoHeight: recording.height } : {}),
        } as ArtboardElement)
      : el
  );
  return { id, name: id, position: { x: 0, y: 0 }, zoom: 1, ...preset, elements } as ArtboardState;
}

// Boards a scene lands on, and recordings dropped into its phone: the
// placeholder screen's own shape, and the shapes iPhones record at.
const BOARDS: Array<Size | null> = [null, { width: 1206, height: 2622 }, { width: 1290, height: 2796 }];
const RECORDINGS: Array<Size | undefined> = [
  undefined,
  { width: 1179, height: 2556 },
  { width: 1320, height: 2868 },
  { width: 886, height: 1920 },
];
/** The App Preview the scenes are made for. */
const VIDEO: Size = { width: 886, height: 1920 };

test('there are scenes to check', () => {
  assert.ok(PREVIEW_SCENES.length >= 20);
});

for (const scene of PREVIEW_SCENES) {
  test(`${scene.label}: no gesture hint lands on text in the cut the App Store gets`, () => {
    for (const size of BOARDS) {
      for (const recording of RECORDINGS) {
        const board = sceneBoard(scene.id, size, recording);
        const cut = storeCut(board, VIDEO);
        assert.ok(cut, 'the scene plays a recording');
        const texts = cut.overlays.filter((el) => el.type === 'text');
        const gestures = cut.overlays.filter((el) => el.type === 'gesture');
        assert.equal(gestures.length, 2);
        const where = `on ${size ? `${size.width}x${size.height}` : 'its own size'} with a ${recording ? `${recording.width}x${recording.height}` : 'placeholder'} recording`;
        for (const gesture of gestures) {
          const hint = boxOf(gesture);
          for (const text of texts) {
            assert.equal(overlap(hint, boxOf(text), 8), 0, `${gesture.name} covers ${text.name} ${where}`);
          }
          // Inside the frame the video shows.
          assert.ok(hint.x >= 0 && hint.y >= 0, `${gesture.name} leaves the frame ${where}`);
          assert.ok(hint.x + hint.width <= board.size.width, `${gesture.name} leaves the frame ${where}`);
          assert.ok(hint.y + hint.height <= board.size.height, `${gesture.name} leaves the frame ${where}`);
        }
        assert.equal(overlap(boxOf(gestures[0]), boxOf(gestures[1])), 0, `the two hints overlap ${where}`);
      }
    }
  });

  test(`${scene.label}: on the canvas the gesture hints sit on the phone, clear of the copy and the cards`, () => {
    const board = sceneBoard(scene.id, null);
    const phone = board.elements.find((el) => el.type === 'video-device')!;
    const gestures = board.elements.filter((el) => el.type === 'gesture');
    // Everything a hint could be drawn over by mistake: the copy, cards, pills
    // and badges. The phone is meant to be under it, and the soft washes of
    // colour in the background are too.
    const others = board.elements.filter(
      (el) => el.type !== 'gesture' && el.type !== 'video-device' && !/^Wash /.test(el.name ?? '')
    );
    for (const gesture of gestures) {
      const hint = boxOf(gesture);
      const body = boxOf(phone);
      assert.ok(
        hint.x >= body.x && hint.y >= body.y && hint.x + hint.width <= body.x + body.width && hint.y + hint.height <= body.y + body.height,
        `${gesture.name} is off the phone`
      );
      for (const other of others) {
        assert.equal(overlap(hint, boxOf(other), 4), 0, `${gesture.name} covers ${other.name}`);
      }
    }
    assert.equal(overlap(boxOf(gestures[0]), boxOf(gestures[1])), 0, 'the two hints overlap');
  });
}
