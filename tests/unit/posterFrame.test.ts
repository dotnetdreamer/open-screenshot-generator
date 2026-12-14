// An app preview in the store listing preview shows the frame the App Store
// shows before it plays, cut the way the direct upload cuts it
// (src/lib/storePreview/posterFrame.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  isStoreVideoBoard,
  posterFrameBoard,
  posterFrameTime,
  shownPart,
  storeCut,
  storeCutAt,
  storeRecording,
  POSTER_FRAME_SECONDS,
} from '@/lib/storePreview/posterFrame';
import { boardsOnDevice } from '@/lib/deviceSets/sets';
import { slideDistanceFor } from '@/lib/video/animation';
import { isAppPreviewBoard } from '@/lib/video/content';
import { deviceScreenRectLocal } from '@/lib/video/deviceScreen';
import type { ArtboardElement, ArtboardState, ElementAnimation, VideoDeviceElementProps } from '@/types/artboard';

const base = (id: string, type: string, extra: Record<string, unknown> = {}) =>
  ({
    id,
    type,
    position: { x: 100, y: 200 },
    size: { width: 600, height: 120 },
    rotation: 0,
    scale: 1,
    ...extra,
  }) as unknown as ArtboardElement;

const text = (id: string, animation?: ElementAnimation, opacity?: number) =>
  base(id, 'text', { text: id, ...(animation ? { animation } : {}), ...(opacity === undefined ? {} : { opacity }) });

// A phone mockup playing a recording, the usual app preview board.
const mockup = (extra: Record<string, unknown> = {}) =>
  base('phone', 'video-device', {
    deviceType: 'iphone-17-pro',
    position: { x: 180, y: 600 },
    size: { width: 846, height: 1800 },
    mediaId: 'rec-1',
    trimStart: 2,
    trimEnd: 22,
    durationSeconds: 40,
    naturalVideoWidth: 1206,
    naturalVideoHeight: 2622,
    ...extra,
  });

const gesture = (id: string, extra: Record<string, unknown> = {}) =>
  base(id, 'gesture', { gestureType: 'tap', color: '#ffffff', size: { width: 120, height: 120 }, ...extra });

const board = (elements: ArtboardElement[], extra: Partial<ArtboardState> = {}) =>
  ({
    id: 'video',
    name: 'App Preview',
    position: { x: 0, y: 0 },
    size: { width: 1206, height: 2622 },
    backgroundColor: '#123456',
    backgroundType: 'gradient',
    backgroundGradient: { color1: '#ff0000', color2: '#0000ff', angle: 90 },
    backgroundImage: '/templates/ludo/bg.jpg',
    zoom: 1,
    elements,
    ...extra,
  }) as unknown as ArtboardState;

const ids = (b: ArtboardState) => b.elements.map((el) => el.id);

/** Where frame `n` of an App Preview starts, at the 30 a second the encoder writes. */
const frame = (n: number) => n / 30;

test('the poster frame is 5 seconds in, or the last frame of a shorter preview', () => {
  assert.equal(POSTER_FRAME_SECONDS, 5);
  assert.equal(posterFrameTime({}), 5);
  assert.equal(posterFrameTime({ previewDurationSeconds: 12 }), 5);
  assert.equal(posterFrameTime({ previewDurationSeconds: 3 }), frame(89));
  assert.equal(posterFrameTime({ previewDurationSeconds: 0 }), 5);
});

test('a poster frame picked in the timeline wins, up to the last frame of the preview', () => {
  assert.equal(posterFrameTime({ previewPosterSeconds: 7.5 }), 7.5);
  assert.equal(posterFrameTime({ previewPosterSeconds: 0 }), 0);
  assert.equal(posterFrameTime({ previewPosterSeconds: 20, previewDurationSeconds: 15 }), frame(449));
  // A preview whose length comes from its content says how long it runs.
  assert.equal(posterFrameTime({}, 4), frame(119));
  assert.equal(posterFrameTime({ previewPosterSeconds: 9 }, 12), 9);
  // A second inside a frame is that frame, never the next one: 3.087 s is
  // frame 92, and a scene change at frame 93 (3.1 s) stays out of the poster.
  assert.equal(posterFrameTime({ previewPosterSeconds: 3.087248 }), frame(92));
  assert.equal(posterFrameTime({ previewPosterSeconds: frame(92) }), frame(92));
  assert.equal(posterFrameTime({ previewPosterSeconds: frame(123) }), frame(123));
  // The picked second moves the poster.
  const captions = [
    mockup(),
    text('first', { enter: 'fade', enterDelay: 0, enterDuration: 0.5, exit: 'fade', exitStart: 4, exitDuration: 0.5 }),
    text('second', { enter: 'fade', enterDelay: 6, enterDuration: 0.5 }),
  ];
  assert.deepEqual(ids(posterFrameBoard(board(captions))), ['phone_store']);
  assert.deepEqual(ids(posterFrameBoard(board(captions, { previewPosterSeconds: 2 }))), ['phone_store', 'first']);
  assert.deepEqual(ids(posterFrameBoard(board(captions, { previewPosterSeconds: 7 }))), ['phone_store', 'second']);
});

test('the store cut plays: each second shows its own captions over the same footage', () => {
  const cut = storeCut(
    board([
      mockup(),
      text('first', { enter: 'fade', enterDelay: 0, enterDuration: 0.5, exit: 'fade', exitStart: 4, exitDuration: 0.5 }),
      gesture('tap', { triggerTime: 6 }),
      text('second', { enter: 'fade', enterDelay: 6, enterDuration: 0.5 }),
    ])
  );
  assert.ok(cut);
  assert.deepEqual(ids(storeCutAt(cut, 1)), ['phone_store', 'first']);
  assert.deepEqual(ids(storeCutAt(cut, 5)), ['phone_store']);
  assert.deepEqual(ids(storeCutAt(cut, 6.2)), ['phone_store', 'tap', 'second']);
  // The footage is one object at every second, so a playing recording is never mounted again.
  assert.equal(storeCutAt(cut, 1).elements[0], storeCutAt(cut, 6.2).elements[0]);
  assert.equal(storeCutAt(cut, 1).elements[0], cut.footage);
  // The poster is the cut at its second.
  assert.deepEqual(posterFrameBoard(board([mockup(), text('first', { enter: 'fade', enterDelay: 0, enterDuration: 0.5 })])).elements.map((el) => el.id), ids(storeCutAt(cut, 1)));
  assert.equal(storeCut(board([text('headline')])), null);
});

test('only footage makes an app preview: a board that just moves is a screenshot', () => {
  const late = board([text('headline', { enter: 'fade', enterDelay: 6, enterDuration: 0.5 })]);
  // The editor treats it as video content, the upload as a screenshot.
  assert.equal(isAppPreviewBoard(late), true);
  assert.equal(isStoreVideoBoard(late), false);
  assert.equal(isStoreVideoBoard(board([gesture('tap')])), false);
  assert.equal(isStoreVideoBoard(board([base('music', 'audio', { mediaId: 'song' })])), false);
  // A mockup waiting for its capture shows a poster picture, not a video.
  assert.equal(isStoreVideoBoard(board([mockup({ mediaId: undefined, posterSrc: '/poster.jpg' })])), false);
  // A recording switched off in the Layers panel is not uploaded.
  assert.equal(isStoreVideoBoard(board([mockup({ hidden: true })])), false);
  // Header and search art export as stills even with footage.
  assert.equal(isStoreVideoBoard(board([mockup()], { creativeAsset: 'header' })), false);
  assert.equal(isStoreVideoBoard(board([mockup()])), true);
  assert.equal(isStoreVideoBoard(board([base('clip', 'video', { videoSrc: '/demo.mp4' })])), true);
});

test('the store cut plays the first recording that is shown, as the upload does', () => {
  const hidden = mockup({ id: 'hidden', hidden: true, mediaId: 'rec-hidden' });
  const empty = base('empty', 'video', {});
  const second = base('clip', 'video', { videoSrc: '/demo.mp4' });
  assert.equal(storeRecording(board([hidden, empty, mockup(), second]))?.id, 'phone');
  assert.equal(storeRecording(board([text('headline')])), undefined);
});

test('the poster is the recording full screen under the text, with the rest of the design left out', () => {
  const source = board([
    base('photo', 'image', { src: '/frame.png' }),
    base('blob', 'shape', {}),
    base('frame', 'device', { deviceType: 'iphone-17-pro' }),
    mockup(),
    text('logo'),
  ]);
  const poster = posterFrameBoard(source);
  assert.deepEqual(ids(poster), ['phone_store', 'logo']);
  const [footage] = poster.elements as unknown as Record<string, unknown>[];
  assert.equal(footage.type, 'video');
  assert.deepEqual(footage.position, { x: 0, y: 0 });
  assert.deepEqual(footage.size, { width: 1206, height: 2622 });
  assert.equal(footage.objectFit, 'cover');
  assert.equal(footage.mediaId, 'rec-1');
  assert.equal(footage.trimStart, 2, 'the trim comes along, so the frame is 5 seconds into the trimmed clip');
  assert.equal(footage.trimEnd, 22);
  assert.equal(footage.durationSeconds, 40);
  assert.equal(footage.opacity, undefined, "a mockup's recording is drawn at full strength");
  assert.equal(poster.elements[1], source.elements[4], 'text with no animation is passed through as is');
  assert.equal(poster.backgroundColor, '#000000');
  assert.equal(poster.backgroundImage, undefined);
  assert.equal(poster.backgroundGradient, undefined);
  assert.equal(poster.backgroundType, 'solid');
  assert.equal(source.elements.length, 5, 'the project board is left alone');
});

test("a bare recording keeps its own opacity, and its own frame and shadow don't come along", () => {
  const clip = base('clip', 'video', {
    videoSrc: '/demo.mp4',
    opacity: 0.8,
    borderRadius: 40,
    objectFit: 'contain',
    shadow: { color: '#000', blur: 20, offsetX: 0, offsetY: 10 },
    position: { x: 300, y: 400 },
    rotation: 12,
  });
  const [footage] = posterFrameBoard(board([clip])).elements as unknown as Record<string, unknown>[];
  assert.equal(footage.opacity, 0.8);
  assert.equal(footage.objectFit, 'cover');
  assert.equal(footage.borderRadius, undefined);
  assert.equal(footage.shadow, undefined);
  assert.equal(footage.rotation, 0);
  assert.equal(footage.videoSrc, '/demo.mp4');
});

test('captions keep only the ones on screen 5 seconds in', () => {
  // The Ludo Wala preview's first three captions.
  const poster = posterFrameBoard(
    board([
      mockup(),
      text('toss the', { enter: 'slide-up', enterDelay: 0.25, enterDuration: 0.72, exit: 'fade', exitStart: 2.5, exitDuration: 0.45 }),
      text('roll first', { enter: 'slide-up', enterDelay: 3.1, enterDuration: 0.72, exit: 'fade', exitStart: 5.77, exitDuration: 0.45 }),
      text('twelve ways', { enter: 'slide-up', enterDelay: 6.37, enterDuration: 0.72 }),
    ])
  );
  assert.deepEqual(ids(poster), ['phone_store', 'roll first']);
  const shown = poster.elements[1];
  assert.equal(shown.opacity, 1);
  assert.deepEqual(shown.position, { x: 100, y: 200 });
  assert.equal(shown.animation, undefined);
});

test('a caption on its way in keeps its fade and slide, on top of its own opacity', () => {
  const poster = posterFrameBoard(board([mockup(), text('late', { enter: 'slide-up', enterDelay: 4.8, enterDuration: 0.8 }, 0.5)]));
  const late = poster.elements[1];
  // 0.2 of 0.8 seconds in: slide-up fades in twice as fast as it moves.
  assert.ok(Math.abs((late.opacity ?? 1) - 0.5 * 0.5) < 1e-9);
  const eased = 1 - Math.pow(1 - 0.25, 3);
  assert.ok(Math.abs(late.position.y - (200 + (1 - eased) * slideDistanceFor(2622))) < 1e-9);
  assert.equal(late.position.x, 100);
});

test('a gesture hint is on the poster only while it plays at that second', () => {
  const poster = posterFrameBoard(
    board([
      mockup(),
      // Three Taps schedules its hints for 5.4 and 8.2 seconds.
      gesture('later', { triggerTime: 5.4 }),
      gesture('much later', { triggerTime: 8.2 }),
      gesture('over', { triggerTime: 2, gestureDuration: 1 }),
      gesture('now', { triggerTime: 4.5 }),
      gesture('looping', { gestureRepeat: true }),
      gesture('switched off', { triggerTime: 4.5, hidden: true }),
    ])
  );
  assert.deepEqual(ids(poster), ['phone_store', 'now', 'looping']);
});

test('a short preview is shown at its last second', () => {
  const caption = { enter: 'fade', enterDelay: 0, enterDuration: 0.5, exit: 'fade', exitStart: 4, exitDuration: 0.5 } as const;
  assert.deepEqual(ids(posterFrameBoard(board([mockup(), text('end card', caption)], { previewDurationSeconds: 3 }))), ['phone_store', 'end card']);
  assert.deepEqual(ids(posterFrameBoard(board([mockup(), text('end card', caption)]))), ['phone_store']);
});

test('a board with no recording is returned as it is', () => {
  const still = board([text('headline', { enter: 'fade', enterDelay: 6, enterDuration: 0.5 })]);
  assert.equal(posterFrameBoard(still), still);
});

test('a caption halfway through a pop or a scale-up has the size it has then, grown about its centre', () => {
  for (const enter of ['pop', 'scale-up'] as const) {
    const poster = posterFrameBoard(board([mockup(), text('grow', { enter, enterDelay: 4.8, enterDuration: 0.8 })]));
    const grow = poster.elements[1];
    // 0.2 of 0.8 seconds in, so still smaller than the caption's own size.
    assert.ok(grow.scale > 0.75 && grow.scale < 0.9, `${enter} ${grow.scale}`);
    const centre = (el: ArtboardElement) => ({
      x: el.position.x + (el.size.width * el.scale) / 2,
      y: el.position.y + (el.size.height * el.scale) / 2,
    });
    assert.deepEqual(centre(grow), { x: 100 + 300, y: 200 + 60 }, enter);
  }
  // Settled, the caption is its own size where it was put.
  const settled = posterFrameBoard(board([mockup(), text('grow', { enter: 'pop', enterDelay: 1, enterDuration: 0.8 })])).elements[1];
  assert.equal(settled.scale, 1);
  assert.deepEqual(settled.position, { x: 100, y: 200 });
});

/** Where an element's centre is on its board. */
const centreOf = (el: ArtboardElement) => ({
  x: el.position.x + (el.size.width * (el.scale || 1)) / 2,
  y: el.position.y + (el.size.height * (el.scale || 1)) / 2,
});

const near = (actual: { x: number; y: number }, expected: { x: number; y: number }, label: string) =>
  assert.ok(
    Math.abs(actual.x - expected.x) < 0.5 && Math.abs(actual.y - expected.y) < 0.5,
    `${label}: (${actual.x.toFixed(1)}, ${actual.y.toFixed(1)}), expected (${expected.x.toFixed(1)}, ${expected.y.toFixed(1)})`
  );

test('a gesture hint over a phone moves with its recording onto the full frame, and text stays put', () => {
  const phone = mockup() as unknown as VideoDeviceElementProps;
  // A tap a quarter of the way across the phone's screen and three quarters down.
  const local = deviceScreenRectLocal(phone);
  const screen = { x: phone.position.x + local.x, y: phone.position.y + local.y, width: local.width, height: local.height };
  // The recording is 1206 x 2622 and covers the screen, cut at the sides or the top and bottom.
  const cover = Math.max(screen.width / 1206, screen.height / 2622);
  const picture = {
    x: screen.x + (screen.width - 1206 * cover) / 2,
    y: screen.y + (screen.height - 2622 * cover) / 2,
  };
  const tapAt = { x: picture.x + 0.25 * 1206 * cover, y: picture.y + 0.75 * 2622 * cover };
  const tap = gesture('tap', { triggerTime: 4.5, position: { x: tapAt.x - 60, y: tapAt.y - 60 } });
  const caption = text('caption');

  const cut = storeCut(board([phone as unknown as ArtboardElement, caption, tap]))!;
  const moved = cut.overlays.find((el) => el.id === 'tap')!;
  // Full frame, the same spot of the recording is a quarter across and three quarters down the board.
  near(centreOf(moved), { x: 0.25 * 1206, y: 0.75 * 2622 }, 'tap');
  assert.ok(Math.abs(moved.scale - 1 / cover) < 1e-9, `grows with the recording, ${moved.scale}`);
  assert.equal(cut.overlays.find((el) => el.id === 'caption'), caption, 'text belongs to the frame and stays where it was');
  // The poster at that second shows it there too.
  near(centreOf(posterFrameBoard(board([phone as unknown as ArtboardElement, tap])).elements[1]), { x: 0.25 * 1206, y: 0.75 * 2622 }, 'poster');
});

test('a gesture hint over a recording that already fills the board is left as it is, and a turned one is not moved', () => {
  const size = { width: 1206, height: 2622 };
  const full = base('clip', 'video', { videoSrc: '/clip.mp4', position: { x: 0, y: 0 }, size, naturalVideoWidth: 1206, naturalVideoHeight: 2622 });
  const tap = gesture('tap', { triggerTime: 4.5 });
  assert.equal(storeCut(board([full, tap]))!.overlays[0], tap);
  const turned = base('clip', 'video', { videoSrc: '/clip.mp4', position: { x: 200, y: 300 }, size: { width: 600, height: 1300 }, rotation: 90 });
  assert.equal(storeCut(board([turned, tap]))!.overlays[0], tap);
  // Without the recording's own size, it is taken to have the shape of where it plays.
  const half = base('clip', 'video', { videoSrc: '/clip.mp4', position: { x: 301.5, y: 655.5 }, size: { width: 603, height: 1311 } });
  const centred = gesture('tap', { position: { x: 301.5 + 301.5 - 60, y: 655.5 + 655.5 - 60 } });
  const moved = storeCut(board([half, centred]))!.overlays[0];
  near(centreOf(moved), { x: 603, y: 1311 }, 'centre stays the centre');
  assert.ok(Math.abs(moved.scale - 2) < 1e-9);
});

test("a game's tap lands on its button when the landscape artboard goes up at the 6.3-inch iPhone size", () => {
  // 2208 x 1242, a 512 x 288 recording filling it, and a tap on a button
  // 110 px from the left, halfway down.
  const size = { width: 2208, height: 1242 };
  const game = board(
    [
      base('footage', 'video', { videoSrc: '/game.mp4', durationSeconds: 15, position: { x: 0, y: 0 }, size, naturalVideoWidth: 512, naturalVideoHeight: 288 }),
      gesture('tap', { triggerTime: 0.5, position: { x: 60, y: 571 }, size: { width: 100, height: 100 } }),
    ],
    { size, previewDurationSeconds: 15 }
  );
  const still = board([], { id: 'still', size });
  const [onPhone] = boardsOnDevice([game, still], [game, still], 'ios', null);
  assert.deepEqual(onPhone.size, { width: 2622, height: 1206 });
  const cut = storeCut(onPhone)!;
  // The recording covers 2622 x 1206: 5.12 times its own size, the top and bottom cut.
  const cover = Math.max(2622 / 512, 1206 / 288);
  const footage = { x: (2622 - 512 * cover) / 2, y: (1206 - 288 * cover) / 2 };
  const button = { x: footage.x + (110 / 2208) * 512 * cover, y: footage.y + (621 / 1242) * 288 * cover };
  near(centreOf(cut.overlays[0]), button, 'tap');
});

test('a recording already the shape of the video goes up whole on a board of another shape', () => {
  // The outer iPhone Duo screen, 1398 x 2034, holding an 886 x 1920 recording
  // fitted inside it, which goes up as an 886 x 1920 App Preview.
  const size = { width: 1398, height: 2034 };
  const video = { width: 886, height: 1920 };
  const clip = base('clip', 'video', {
    videoSrc: '/duo.mp4',
    position: { x: 0, y: 0 },
    size,
    objectFit: 'contain',
    naturalVideoWidth: 886,
    naturalVideoHeight: 1920,
  });
  // A tap on the recording's left edge, halfway down.
  const fitted = Math.min(1398 / 886, 2034 / 1920);
  const left = (1398 - 886 * fitted) / 2;
  const tap = gesture('tap', { position: { x: left - 60, y: 1017 - 60 } });
  const duo = board([clip, tap], { size });

  // What the video shows of the board: the middle, the video's shape, full height.
  const part = shownPart(size, video);
  assert.ok(Math.abs(part.width / part.height - 886 / 1920) < 1e-9);
  assert.equal(part.height, 2034);
  assert.ok(Math.abs(part.x - (1398 - part.width) / 2) < 1e-9);
  assert.deepEqual(shownPart(size), { x: 0, y: 0, width: 1398, height: 2034 });

  const cut = storeCut(duo, video)!;
  // The recording fills exactly that part, once: the whole of it is in the
  // video, nothing cut from its sides or its top and bottom.
  assert.deepEqual(cut.footage.position, { x: part.x, y: part.y });
  assert.deepEqual(cut.footage.size, { width: part.width, height: part.height });
  assert.equal(cut.footage.objectFit, 'cover');
  // The tap stays on the recording's left edge, which is now the video's left edge.
  near(centreOf(cut.overlays[0]), { x: part.x, y: 1017 }, 'tap');
  // Without the video's shape, the board is the frame, as before.
  assert.deepEqual(storeCut(duo)!.footage.size, size);
});

test('a board the shape of its video is filled the same way with or without the shape given', () => {
  const phone = mockup() as unknown as VideoDeviceElementProps;
  const tap = gesture('tap', { triggerTime: 4.5, position: { x: 400, y: 1500 } });
  const plain = storeCut(board([phone as unknown as ArtboardElement, tap]))!;
  const shaped = storeCut(board([phone as unknown as ArtboardElement, tap]), { width: 1206, height: 2622 })!;
  assert.deepEqual(shaped.footage, plain.footage);
  assert.deepEqual(shaped.overlays, plain.overlays);
});
