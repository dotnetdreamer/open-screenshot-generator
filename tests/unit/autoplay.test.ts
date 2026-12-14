// App previews in the store listing preview play as App Store Connect's
// device preview plays them (src/lib/storePreview/autoplay.ts): once three
// quarters is on screen, paused once half has gone, looping, stopped after
// 5 minutes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  AUTOPLAY_FPS,
  PAUSE_VISIBILITY,
  PLAY_VISIBILITY,
  STOP_LOOPING_AFTER_MS,
  loopedTime,
  playsAt,
} from '@/lib/storePreview/autoplay';

test("App Store Connect's numbers", () => {
  assert.equal(PLAY_VISIBILITY, 0.75);
  assert.equal(PAUSE_VISIBILITY, 0.5);
  assert.equal(STOP_LOOPING_AFTER_MS, 5 * 60 * 1000);
  assert.equal(AUTOPLAY_FPS, 30);
});

test('a preview plays from three quarters on screen and pauses at half, carrying on in between', () => {
  assert.equal(playsAt(1, false), true);
  assert.equal(playsAt(0.75, false), true);
  assert.equal(playsAt(0.6, false), false);
  assert.equal(playsAt(0.6, true), true);
  assert.equal(playsAt(0.5, true), false);
  assert.equal(playsAt(0, true), false);
});

test('the clock loops at the end of the preview and never jumps more than a quarter of a second', () => {
  assert.ok(Math.abs(loopedTime(1, 0.1, 15) - 1.1) < 1e-9);
  assert.ok(Math.abs(loopedTime(14.9, 0.2, 15) - 0.1) < 1e-9);
  // A tab back from the background counts a quarter of a second.
  assert.equal(loopedTime(2, 40, 15), 2.25);
  assert.equal(loopedTime(2, -1, 15), 2);
  // No length known: it just runs.
  assert.equal(loopedTime(20, 0.1, 0), 20.1);
});
