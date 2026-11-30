// Social: the rules of Quick edit. The crop keeps the biggest part of the
// frame in the shape and slides it as asked; the new video fits 1080p, never
// grows, and has even sides; a trim stays inside the video and leaves at
// least half a second; settings that change nothing make no file; the cover
// frame stays on the same moment of the original or goes when the trim cuts
// it out; a post keeps each edit's original; and an edit that was changed or
// reset lets its old video go, unless that video is the new edit's original.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SHORTEST_CLIP, changesVideo, clampTrim, coverAfterEdit, cropRect, editsDropped, filesKeptBy, outputSize } from '@/lib/social/quickEdit';
import type { PostMedia, SocialPost, VideoEditSettings } from '@/lib/social/types';

function post(extra: Partial<SocialPost> = {}): SocialPost {
  return {
    id: 'p',
    workspaceId: 'w',
    state: 'scheduled',
    at: 0,
    timeZone: 'UTC',
    timing: 'set',
    kind: 'post',
    accountIds: [],
    caption: 'Hello',
    media: [],
    networks: {},
    followUps: [],
    repeat: null,
    createdAt: 0,
    updatedAt: 0,
    ...extra,
  };
}

function edit(original: string, extra: Partial<VideoEditSettings> = {}): VideoEditSettings {
  return { start: 0, end: 10, shape: '1:1', x: 0.5, y: 0.5, mute: false, original, ...extra };
}

const edited = (mediaId: string, original: string): PostMedia => ({ mediaId, videoEdit: edit(original) });

test('a shape keeps the biggest part of the frame it fits, centred, and slides to each edge', () => {
  assert.deepEqual(cropRect(1920, 1080, 'original'), { x: 0, y: 0, width: 1920, height: 1080 });
  assert.deepEqual(cropRect(1920, 1080, '9:16'), { x: 656, y: 0, width: 608, height: 1080 });
  assert.deepEqual(cropRect(1920, 1080, '9:16', 0), { x: 0, y: 0, width: 608, height: 1080 });
  assert.deepEqual(cropRect(1920, 1080, '9:16', 1), { x: 1312, y: 0, width: 608, height: 1080 });
  assert.deepEqual(cropRect(1920, 1080, '1:1'), { x: 420, y: 0, width: 1080, height: 1080 });
  assert.deepEqual(cropRect(1080, 1920, '16:9', 0.5, 0), { x: 0, y: 0, width: 1080, height: 608 });
  assert.deepEqual(cropRect(1080, 1920, '4:3', 0.5, 1), { x: 0, y: 1110, width: 1080, height: 810 });
  // Out of range slides stop at the edge.
  assert.deepEqual(cropRect(1920, 1080, '1:1', -3, 9), cropRect(1920, 1080, '1:1', 0, 1));
  // A shape the frame already has keeps all of it.
  assert.deepEqual(cropRect(1920, 1080, '16:9'), { x: 0, y: 0, width: 1920, height: 1080 });
});

test('the new video fits 1080p either way up, never grows, and has even sides', () => {
  assert.deepEqual(outputSize(3840, 2160), { width: 1920, height: 1080 });
  assert.deepEqual(outputSize(2160, 3840), { width: 1080, height: 1920 });
  assert.deepEqual(outputSize(2160, 2160), { width: 1080, height: 1080 });
  assert.deepEqual(outputSize(640, 360), { width: 640, height: 360 });
  for (const [width, height] of [[607, 1080], [1081, 1081], [3025, 1701], [1, 1]]) {
    const size = outputSize(width, height);
    assert.equal(size.width % 2, 0, `${width}x${height} gave an odd width`);
    assert.equal(size.height % 2, 0, `${width}x${height} gave an odd height`);
    assert.ok(size.width <= 1920 && size.height <= 1920, `${width}x${height} is over 1080p`);
    assert.ok(Math.min(size.width, size.height) <= 1080, `${width}x${height} is over 1080p`);
  }
});

test('a trim stays inside the video and leaves at least half a second', () => {
  assert.deepEqual(clampTrim(-1, 100, 10), { start: 0, end: 10 });
  assert.deepEqual(clampTrim(9.8, 9.9, 10), { start: 10 - SHORTEST_CLIP, end: 10 });
  assert.deepEqual(clampTrim(2, 2.1, 10), { start: 2, end: 2 + SHORTEST_CLIP });
  assert.deepEqual(clampTrim(3, 7, 10), { start: 3, end: 7 });
});

test('settings that keep the whole video as it was make no new file', () => {
  const whole = { start: 0, end: 10, shape: 'original' as const, x: 0.5, y: 0.5, mute: false };
  assert.equal(changesVideo(whole, 10), false);
  assert.equal(changesVideo({ ...whole, start: 0.04, end: 9.97 }, 10), false);
  assert.equal(changesVideo({ ...whole, start: 0.2 }, 10), true);
  assert.equal(changesVideo({ ...whole, end: 9.5 }, 10), true);
  assert.equal(changesVideo({ ...whole, shape: '9:16' }, 10), true);
  assert.equal(changesVideo({ ...whole, mute: true }, 10), true);
});

test('the cover stays on the same moment of the original, or goes when the trim cuts it out', () => {
  assert.equal(coverAfterEdit(undefined, undefined, { start: 2, end: 8 }), undefined);
  assert.equal(coverAfterEdit(5000, undefined, { start: 2, end: 8 }), 3000);
  assert.equal(coverAfterEdit(1000, undefined, { start: 2, end: 8 }), undefined);
  assert.equal(coverAfterEdit(9000, undefined, { start: 2, end: 8 }), undefined);
  // Picked on an edit that started at 2 s: 1 s into it is 3 s into the original.
  assert.equal(coverAfterEdit(1000, { start: 2 }, undefined), 3000);
  assert.equal(coverAfterEdit(1000, { start: 2 }, { start: 1, end: 5 }), 2000);
});

test("a post keeps what it sends and each edit's original, in the post, each network and follow-ups", () => {
  const kept = filesKeptBy(
    post({
      media: [edited('copy', 'source')],
      networks: { x: { media: [{ mediaId: 'x-only' }] } },
      followUps: [{ id: 'f', text: 'More', delay: 5, media: [edited('reply-copy', 'reply-source')] }],
    })
  );
  assert.deepEqual(kept.sort(), ['copy', 'reply-copy', 'reply-source', 'source', 'x-only']);
});

test('an edit changed or reset lets its old video go, unless the new edit is made from it', () => {
  const before = post({ media: [edited('copy-1', 'source')] });
  assert.deepEqual(editsDropped(undefined, before), []);
  assert.deepEqual(editsDropped(before, before), []);
  // Edited again from the original: the first edit goes.
  assert.deepEqual(editsDropped(before, post({ media: [edited('copy-2', 'source')] })), ['copy-1']);
  // Reset: the first edit goes, the original is used.
  assert.deepEqual(editsDropped(before, post({ media: [{ mediaId: 'source' }] })), ['copy-1']);
  // The original was gone, so the new edit was made from the first one: it stays.
  assert.deepEqual(editsDropped(before, post({ media: [edited('copy-2', 'copy-1')] })), []);
  // Still used in a follow-up: it stays.
  assert.deepEqual(editsDropped(before, post({ media: [], followUps: [{ id: 'f', text: '', delay: 0, media: [{ mediaId: 'copy-1' }] }] })), []);
  // A file that was never a Quick edit is not this rule's to let go.
  assert.deepEqual(editsDropped(post({ media: [{ mediaId: 'upload' }] }), post()), []);
});
