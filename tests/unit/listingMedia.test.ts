// Which boards the App Store listing preview shows on each device and what a
// search result leads with (src/lib/storePreview/listingMedia.ts), against
// App Store Connect's device preview script and what it showed for Ludo Wala
// on 13 December 2026: 6.3-inch screenshots and a video alone in the 6.9-inch
// set, the video and the screenshots on the product page, and three
// screenshots in search with no video.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DUO_SET,
  NO_SET,
  firstDevice,
  hasOwnScreenshots,
  listingEntries,
  listingFor,
  lostShare,
  videoLeavesOut,
  previewLengthFits,
  setSizeName,
  standInSet,
  videoJoinsRow,
  type ListingEntry,
} from '@/lib/storePreview/listingMedia';
import { NO_SPILL } from '@/lib/spanArtboards';
import type { ArtboardState } from '@/types/artboard';

const board = (id: string, width: number, height: number) =>
  ({ id, name: id, position: { x: 0, y: 0 }, size: { width, height }, backgroundColor: '#000', zoom: 1, elements: [] }) as unknown as ArtboardState;

/** Boards as the upload would send them: a name ending in "video" is an app preview. */
const entries = (...boards: ArtboardState[]): ListingEntry[] =>
  listingEntries(boards.map((b) => ({ board: b, spill: NO_SPILL, video: b.id.endsWith('video') })));
const ids = (list: { board: ArtboardState }[]) => list.map((shot) => shot.board.id);

test('each board goes in the set its upload size puts it in, and a video in its preview type at its encoded size', () => {
  const list = entries(
    board('large', 1320, 2868),
    board('medium', 1206, 2622),
    board('duo', 1398, 2034),
    board('android', 1080, 1920),
    board('ipad', 2064, 2752),
    board('ultra', 422, 514),
    board('series 10', 416, 496),
    board('phone video', 1206, 2622),
    board('duo video', 2007, 2853),
    board('ipad video', 2064, 2752),
    board('watch video', 422, 514)
  );
  assert.deepEqual(
    list.map((entry) => [entry.board.id, entry.set, entry.platform, `${entry.size.width}x${entry.size.height}`]),
    [
      ['large', 'APP_IPHONE_67', 'iphone', '1320x2868'],
      ['medium', 'APP_IPHONE_61', 'iphone', '1206x2622'],
      ['duo', DUO_SET, 'iphone', '1398x2034'],
      ['android', NO_SET, 'iphone', '1080x1920'],
      ['ipad', 'APP_IPAD_PRO_3GEN_129', 'ipad', '2064x2752'],
      ['ultra', 'APP_WATCH_ULTRA', 'watch', '422x514'],
      ['series 10', 'APP_WATCH_SERIES_10', 'watch', '416x496'],
      // Every iPhone video goes up at 886 x 1920: an iPhone's in the 6.9-inch
      // set, a Duo's in the Duo's own (IPHONE_DUO, taken in a write test).
      ['phone video', 'APP_IPHONE_67', 'iphone', '886x1920'],
      ['duo video', DUO_SET, 'iphone', '886x1920'],
      ['ipad video', 'APP_IPAD_PRO_3GEN_129', 'ipad', '1200x1600'],
      // Apple takes no Watch previews, so a Watch recording isn't in the listing at all.
    ]
  );
});

test('Ludo Wala: a video alone in the 6.9-inch set shows on the page but not in search', () => {
  const ludo = listingFor(
    entries(board('video', 1206, 2622), board('s1', 1206, 2622), board('s2', 1206, 2622), board('s3', 1206, 2622)),
    'iphone'
  );
  assert.deepEqual(ids(ludo.media.iphone), ['video', 's1', 's2', 's3']);
  assert.deepEqual(ids(ludo.search.iphone), ['s1', 's2', 's3']);
  assert.equal(ludo.videoSets.iphone, 'APP_IPHONE_67');
  // Screenshots in the 6.9-inch set share it with the video, so search leads with it.
  const large = listingFor(entries(board('video', 1320, 2868), board('l1', 1320, 2868), board('l2', 1320, 2868)), 'iphone');
  assert.deepEqual(ids(large.search.iphone), ['video', 'l1', 'l2']);
  // With no screenshots at all, the first video stands alone.
  assert.deepEqual(ids(listingFor(entries(board('a video', 1206, 2622), board('b video', 1206, 2622)), 'iphone').search.iphone), ['a video']);
  // An iPad video goes in the 13-inch set, which is where 2064 x 2752 screenshots go.
  const ipad = listingFor(entries(board('ipad video', 2064, 2752), board('i1', 2064, 2752)), 'ipad');
  assert.deepEqual(ids(ipad.search.ipad), ['ipad video', 'i1']);
});

test('one set of screenshots per platform, the first in the store order, whatever order the canvas has', () => {
  // A 6.3-inch set and a 6.9-inch set of the same three shots, interleaved two ways.
  const medium = [board('m1', 1206, 2622), board('m2', 1206, 2622), board('m3', 1206, 2622)];
  const large = [board('l1', 1320, 2868), board('l2', 1320, 2868), board('l3', 1320, 2868)];
  const video = board('video', 1320, 2868);
  for (const order of [
    [medium[0], large[0], video, medium[1], large[1], medium[2], large[2]],
    [large[0], medium[0], large[1], video, medium[1], large[2], medium[2]],
  ]) {
    const listing = listingFor(entries(...order), 'iphone');
    assert.deepEqual(ids(listing.media.iphone), ['video', 'l1', 'l2', 'l3']);
    assert.deepEqual(ids(listing.search.iphone), ['video', 'l1', 'l2', 'l3']);
  }
  // Boards at a size no set takes show only when nothing else does.
  assert.deepEqual(ids(listingFor(entries(board('android', 1080, 1920), board('m1', 1206, 2622)), 'iphone').media.iphone), ['m1']);
  assert.deepEqual(ids(listingFor(entries(board('android', 1080, 1920)), 'iphone').media.iphone), ['android']);
  // A set holds three videos at most.
  const four = entries(...['a', 'b', 'c', 'd'].map((name) => board(`${name} video`, 1320, 2868)));
  assert.deepEqual(ids(listingFor(four, 'iphone').media.iphone), ['a video', 'b video', 'c video']);
});

test("only the device's own platform shows videos, and every shot has its own number", () => {
  const list = entries(board('video', 1320, 2868), board('l1', 1320, 2868), board('ipad', 2064, 2752), board('watch', 422, 514));
  const onIpad = listingFor(list, 'ipad');
  assert.deepEqual(ids(onIpad.media.iphone), ['l1']);
  assert.deepEqual(ids(onIpad.media.ipad), ['ipad']);
  const onIphone = listingFor(list, 'iphone');
  assert.deepEqual(ids(onIphone.media.iphone), ['video', 'l1']);
  const numbers = [...onIphone.media.iphone, ...onIphone.media.ipad, ...onIphone.media.watch].map((shot) => shot.index);
  assert.deepEqual(numbers, [0, 1, 2, 3]);
});

test('an iPhone Duo looks in its own set first, and an iPhone never shows it', () => {
  const list = entries(board('video', 1320, 2868), board('l1', 1320, 2868), board('d1', 1398, 2034), board('d2', 2007, 2853));
  assert.deepEqual(ids(listingFor(list, 'iphone').media.iphone), ['video', 'l1']);
  const duo = listingFor(list, 'duo');
  // A video is 886 x 1920, no Duo screenshot's shape, so it moves down to "A Closer Look".
  assert.deepEqual(ids(duo.media.iphone), ['d1', 'd2']);
  assert.deepEqual(ids(duo.closerLook), ['video']);
  // The video is in the 6.9-inch set and the screenshots in the Duo's, so search leaves it out.
  assert.deepEqual(ids(duo.search.iphone), ['d1', 'd2']);
  // A listing of Duo screenshots only has nothing for an iPhone.
  assert.deepEqual(listingFor(entries(board('d1', 1398, 2034)), 'iphone').media.iphone, []);

  // A Duo board's own video is in the Duo's set: Duo search leads with it, and an iPhone never shows it.
  const own = entries(board('duo video', 1398, 2034), board('d1', 1398, 2034), board('l1', 1320, 2868));
  const onDuo = listingFor(own, 'duo');
  assert.deepEqual(ids(onDuo.search.iphone), ['duo video', 'd1']);
  assert.deepEqual(ids(onDuo.media.iphone), ['d1']);
  assert.deepEqual(ids(onDuo.closerLook), ['duo video']);
  assert.equal(onDuo.videoSets.iphone, DUO_SET);
  const onIphone = listingFor(own, 'iphone');
  assert.deepEqual(ids(onIphone.media.iphone), ['l1']);
  assert.deepEqual(onIphone.closerLook, []);
  assert.equal(onIphone.videoSets.iphone, null);
});

test('on an iPhone a video shares the row only with screenshots of its shape, else it moves to "A Closer Look"', () => {
  const tall = { width: 886, height: 1920 };
  const wide = { width: 1920, height: 886 };
  assert.equal(videoJoinsRow(tall, [{ width: 1320, height: 2868 }]), true);
  assert.equal(videoJoinsRow(tall, [{ width: 1206, height: 2622 }]), true);
  // The 5.5-inch shape is 9:16, too far from 886 x 1920.
  assert.equal(videoJoinsRow(tall, [{ width: 1242, height: 2208 }]), false);
  assert.equal(videoJoinsRow(tall, []), true);
  assert.equal(videoJoinsRow(wide, [{ width: 2868, height: 1320 }]), true);
  // One upright screenshot stands the ones on their side up, so a video on its side matches none.
  assert.equal(videoJoinsRow(wide, [{ width: 1320, height: 2868 }, { width: 2868, height: 1320 }]), false);
  assert.equal(videoJoinsRow(tall, [{ width: 1320, height: 2868 }, { width: 2868, height: 1320 }]), true);
  // An iPhone Duo screenshot keeps the way it was taken.
  assert.equal(videoJoinsRow(wide, [{ width: 1398, height: 2034 }, { width: 2034, height: 1398 }]), false);

  const old = listingFor(entries(board('video', 1320, 2868), board('s1', 1242, 2208), board('s2', 1242, 2208)), 'iphone');
  assert.deepEqual(ids(old.media.iphone), ['s1', 's2']);
  assert.deepEqual(ids(old.closerLook), ['video']);
  // Each shot keeps its own number, "A Closer Look" included.
  assert.deepEqual([...old.media.iphone, ...old.closerLook].map((shot) => shot.index).sort(), [0, 1, 2]);
  // An iPad keeps every video in its row.
  const ipad = listingFor(entries(board('ipad video', 2064, 2752), board('wide', 2752, 2064)), 'ipad');
  assert.deepEqual(ids(ipad.media.ipad), ['ipad video', 'wide']);
  assert.deepEqual(ipad.closerLook, []);
});

test('a listing opens on the device that has media, iPhone first', () => {
  assert.equal(firstDevice(entries(board('l1', 1320, 2868), board('ipad', 2064, 2752))), 'iphone');
  assert.equal(firstDevice(entries(board('d1', 1398, 2034), board('ipad', 2064, 2752))), 'duo');
  assert.equal(firstDevice(entries(board('ipad', 2064, 2752))), 'ipad');
  assert.equal(firstDevice(entries(board('android', 1080, 1920))), 'iphone');
  assert.equal(firstDevice([]), 'iphone');
});

test('how much of a board its App Store video leaves out', () => {
  // GPT's measurement on a Duo board: about 345 px off each side, 34% of the width.
  assert.ok(Math.abs(lostShare({ width: 2007, height: 2853 }, { width: 886, height: 1920 }) - 0.344) < 0.001);
  assert.ok(lostShare({ width: 1320, height: 2868 }, { width: 886, height: 1920 }) < 0.003);
  assert.equal(lostShare({ width: 2064, height: 2752 }, { width: 1200, height: 1600 }), 0);
  assert.equal(setSizeName('APP_IPHONE_67'), '6.9-inch');
  assert.equal(setSizeName('APP_IPAD_PRO_3GEN_129'), '13-inch');
  assert.equal(setSizeName(DUO_SET), null);
});

test('a platform with no screenshots of its own shows the Every device set the project makes, the bigger first', () => {
  assert.equal(hasOwnScreenshots(entries(board('android', 1080, 1920)), 'iphone'), false);
  assert.equal(hasOwnScreenshots(entries(board('video', 1320, 2868)), 'iphone'), false);
  assert.equal(hasOwnScreenshots(entries(board('l1', 1320, 2868)), 'iphone'), true);
  assert.equal(standInSet('ipad', ['ios', 'ipad-pro-13']), 'ipad-pro-13');
  assert.equal(standInSet('ipad', ['ipad-11', 'ipad-pro-13']), 'ipad-pro-13');
  assert.equal(standInSet('ipad', ['ipad-11']), 'ipad-11');
  assert.equal(standInSet('iphone', ['ios', 'ios-large']), 'ios-large');
  assert.equal(standInSet('iphone', ['ios']), 'ios');
  assert.equal(standInSet('iphone', ['android', 'ipad-11']), null);
  assert.equal(standInSet('ipad', []), null);
});

test('a video Publish turns down for its length stays out of the listing, counted to the nearest second', () => {
  const timed = (id: string, seconds: number) => ({ board: board(id, 1206, 2622), spill: NO_SPILL, video: true, seconds });
  const listed = listingEntries([
    timed('ten-video', 10),
    timed('short-video', 14.4),
    timed('fifteen-video', 14.5),
    timed('thirty-video', 30),
    timed('long-video', 30.5),
    // In the 6.9-inch set with the videos, so search can lead with one.
    { board: board('shot', 1320, 2868), spill: NO_SPILL, video: false },
  ]);
  assert.deepEqual(ids(listed), ['fifteen-video', 'thirty-video', 'shot']);
  assert.equal(previewLengthFits(15), true);
  assert.equal(previewLengthFits(31), false);
  // The search result leads with the first video that goes up, not the one left out.
  const search = listingFor(listed, 'iphone').search.iphone;
  assert.deepEqual(ids(search), ['fifteen-video', 'shot']);
});

test('the note under the listing names what the App Store video really leaves out', () => {
  const video = { width: 886, height: 1920 };
  const recording = (size: { width: number; height: number }, own?: { width: number; height: number }, extra: object[] = []) =>
    ({
      id: 'clip',
      name: 'Clip',
      position: { x: 0, y: 0 },
      size,
      zoom: 1,
      elements: [
        {
          id: 'footage',
          type: 'video',
          videoSrc: '/clip.mp4',
          position: { x: 0, y: 0 },
          size,
          rotation: 0,
          scale: 1,
          objectFit: 'contain',
          ...(own ? { naturalVideoWidth: own.width, naturalVideoHeight: own.height } : {}),
        },
        ...extra,
      ],
    }) as unknown as ArtboardState;
  const outer = { width: 1398, height: 2034 };
  // A recording already the video's shape on the iPhone Duo's outer screen loses nothing.
  assert.equal(videoLeavesOut(recording(outer, video), video), null);
  // Without its size read, the board's shape stands in, which is wider than the video.
  assert.equal(videoLeavesOut(recording(outer), video), 'sides');
  assert.equal(videoLeavesOut(recording(outer, { width: 1200, height: 1600 }), video), 'sides');
  assert.equal(videoLeavesOut(recording({ width: 886, height: 1920 }, { width: 886, height: 2400 }), video), 'top and bottom');
  // Text across the whole board is past what the video shows of it.
  const words = { id: 'words', type: 'text', content: 'Hello', position: { x: 70, y: 200 }, size: { width: 1258, height: 120 }, rotation: 0, scale: 1 };
  assert.equal(videoLeavesOut(recording(outer, video, [words]), video), 'text');
  // Inside the middle it is kept.
  assert.equal(videoLeavesOut(recording(outer, video, [{ ...words, position: { x: 300, y: 200 }, size: { width: 798, height: 120 } }]), video), null);
});
