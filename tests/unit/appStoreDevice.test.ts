// The App Store listing geometry, against what App Store Connect's Device
// Preview laid out on 13 December 2026 (src/lib/storePreview/appStoreDevice.ts).
// Every number here was measured on that page, in points, with a 3840 x 1646
// header and 3840 x 2560 search art uploaded to a draft version.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  appStoreLayout,
  CLOSER_LOOK_RADIUS,
  closerLookShelf,
  coverCrop,
  deviceOuterSize,
  headerBox,
  headerClearance,
  heroView,
  lockupIconSize,
  mediaPlatformOf,
  mediaShelf,
  placementView,
  productChrome,
  SEARCH_ART_ASPECT,
  searchCardWidth,
  searchMediaSizes,
  searchPlaceholders,
  searchSlots,
  shelfItems,
  shelfPlatform,
  widthBand,
  type AppStoreView,
} from '@/lib/storePreview/appStoreDevice';
import { safeAreaFor } from '@/lib/creative/specs';
import type { Size } from '@/types/artboard';

const iphone: AppStoreView = { device: 'iphone', screen: 'outer', orientation: 'portrait' };
const ipadPortrait: AppStoreView = { device: 'ipad', screen: 'outer', orientation: 'portrait' };
const ipadLandscape: AppStoreView = { device: 'ipad', screen: 'outer', orientation: 'landscape' };
const outerPortrait: AppStoreView = { device: 'duo', screen: 'outer', orientation: 'portrait' };
const outerLandscape: AppStoreView = { device: 'duo', screen: 'outer', orientation: 'landscape' };
const innerPortrait: AppStoreView = { device: 'duo', screen: 'inner', orientation: 'portrait' };
const innerLandscape: AppStoreView = { device: 'duo', screen: 'inner', orientation: 'landscape' };

const HEADER: Size = { width: 3840, height: 1646 };
const IPHONE_SHOT: Size = { width: 1290, height: 2796 };
const IPAD_SHOT: Size = { width: 2048, height: 2732 };

/** Rounded to a tenth, the way the measurements were read. */
const tenth = (value: number) => Math.round(value * 10) / 10;
const near = (actual: number, expected: number, label = '') =>
  assert.ok(Math.abs(actual - expected) <= 0.15, `${label} ${actual} is not ${expected}`);

test('the preview lays the page out in six width bands', () => {
  const edges: [number, number][] = [
    [374, 1], [375, 2], [500, 2], [501, 3], [726, 3], [727, 4], [981, 4], [982, 5], [1194, 5], [1195, 6],
  ];
  for (const [width, band] of edges) assert.equal(widthBand(width), band, `${width}`);
});

test('each device and screen has its size, band and size class', () => {
  const rows: [AppStoreView, number, number, number, boolean, boolean, number][] = [
    // view, width, height, band, compact, regular, margin
    [iphone, 393, 852, 2, true, false, 20],
    [ipadPortrait, 1024, 1366, 5, false, true, 52],
    [ipadLandscape, 1366, 1024, 6, false, true, 52],
    [outerPortrait, 466, 678, 2, true, false, 20],
    [outerLandscape, 678, 466, 3, true, false, 20],
    [innerPortrait, 669, 951, 3, true, true, 20],
    [innerLandscape, 951, 669, 4, false, true, 34],
  ];
  for (const [view, width, height, band, compact, regular, margin] of rows) {
    const layout = appStoreLayout(view);
    const label = `${view.device} ${view.screen} ${view.orientation}`;
    assert.deepEqual(
      [layout.width, layout.height, layout.band, layout.compact, layout.regular, layout.margin],
      [width, height, band, compact, regular, margin],
      label
    );
  }
  // The preview offers no landscape iPhone.
  const turned = appStoreLayout({ ...iphone, orientation: 'landscape' });
  assert.deepEqual([turned.width, turned.height, turned.view.orientation], [393, 852, 'portrait']);
  // iPhone Duo's bar of tabs runs down the right edge except on the open screen held upright.
  assert.equal(appStoreLayout(innerPortrait).sideBar, null);
  assert.deepEqual(appStoreLayout(outerPortrait).sideBar, { center: 48, clearance: 82 });
  assert.equal(appStoreLayout(iphone).sideBar, null);
});

test('the header box and the part of the art it shows', () => {
  // iPhone and iPad: a 60 point mirror, then the art. Measured as the image's box.
  assert.deepEqual(headerBox(appStoreLayout(iphone), HEADER), { top: 60, width: 393, height: 200, mirror: 60 });
  assert.deepEqual(headerBox(appStoreLayout(ipadPortrait), HEADER), { top: 60, width: 1024, height: 350, mirror: 60 });
  assert.deepEqual(headerBox(appStoreLayout(ipadLandscape), HEADER), { top: 60, width: 1366, height: 350, mirror: 60 });
  // iPhone Duo: no mirror. The art covers the box, centred: [box height, art left, art top, art width, art height].
  const duo: [AppStoreView, number, number, number, number, number][] = [
    [outerPortrait, 200, -0.3, 0, 466.6, 200],
    [outerLandscape, 178.8, 0, -55.9, 678, 290.6],
    [innerPortrait, 350, -73.8, 0, 816.5, 350],
    [innerLandscape, 350, 0, -28.8, 951, 407.6],
  ];
  for (const [view, height, left, top, artWidth, artHeight] of duo) {
    const box = headerBox(appStoreLayout(view), HEADER);
    const label = `${view.screen} ${view.orientation}`;
    assert.deepEqual([box.top, box.mirror, box.height], [0, 0, height], label);
    const crop = coverCrop(HEADER, box);
    const scale = box.width / crop.width;
    near(-crop.x * scale, left, label);
    near(-crop.y * scale, top, label);
    near(HEADER.width * scale, artWidth, label);
    near(HEADER.height * scale, artHeight, label);
  }
  // On an iPhone that is 84% of a header's width, all of its height.
  const crop = coverCrop(HEADER, headerBox(appStoreLayout(iphone), HEADER));
  assert.equal(tenth(crop.width), 3234.4);
  assert.equal(crop.y, 0);
  assert.equal(tenth(crop.x), 302.8);
});

test('where a header is clear of the strip above it and of the side bar, on every screen at once', () => {
  const clear = (creativeAsset: 'header' | 'universal', size: Size) => {
    const { top, right } = headerClearance({ creativeAsset, size });
    return [Math.round(top), Math.round(right)];
  };
  // The strip takes most of a header on an iPad held sideways, and most of a
  // universal image on an iPhone. The bar reaches furthest in on the outer
  // screen of an iPhone Duo held upright.
  assert.deepEqual(clear('header', HEADER), [500, 3163]);
  assert.deepEqual(clear('universal', { width: 5244, height: 2950 }), [851, 3716]);
});

test('the lockup icon and where the page starts under the buttons', () => {
  assert.equal(lockupIconSize(appStoreLayout(iphone)), 118);
  assert.equal(lockupIconSize(appStoreLayout(outerPortrait)), 118);
  assert.equal(lockupIconSize(appStoreLayout(innerPortrait)), 136);
  assert.equal(lockupIconSize(appStoreLayout(innerLandscape)), 140);
  assert.equal(lockupIconSize(appStoreLayout(ipadPortrait)), 140);
  // "--content-inset-top" read off the page: calc(61px + 50px) and calc(32px + 50px), 72px and 13px.
  assert.equal(productChrome(appStoreLayout(iphone)).contentInsetTop, 111);
  assert.equal(productChrome(appStoreLayout(ipadPortrait)).contentInsetTop, 82);
  assert.equal(productChrome(appStoreLayout(innerPortrait)).contentInsetTop, 72);
  assert.equal(productChrome(appStoreLayout(outerLandscape)).contentInsetTop, 13);
});

test('screenshots on the product page take the width of the measured columns', () => {
  // [view, platform, screenshot, width each, gutter]
  const rows: [AppStoreView, 'iphone' | 'ipad', Size, number, number][] = [
    [iphone, 'iphone', IPHONE_SHOT, 228.7, 10],
    [iphone, 'ipad', IPAD_SHOT, 228.7, 10],
    [ipadPortrait, 'ipad', IPAD_SHOT, 212, 24],
    [ipadLandscape, 'ipad', IPAD_SHOT, 233.2, 24],
    [outerPortrait, 'iphone', IPHONE_SHOT, 222.7, 10],
    [outerLandscape, 'iphone', IPHONE_SHOT, 172, 20],
    [innerPortrait, 'iphone', IPHONE_SHOT, 196.3, 20],
    [innerLandscape, 'iphone', IPHONE_SHOT, 185.3, 20],
  ];
  for (const [view, platform, shot, width, gutter] of rows) {
    const shelf = mediaShelf(appStoreLayout(view), platform, [shot, shot, shot]);
    const label = `${view.device} ${view.screen} ${view.orientation} ${platform}`;
    near(shelf.widths[0], width, label);
    assert.equal(shelf.gutter, gutter, label);
    near(shelf.heights[0], (width * shot.height) / shot.width, label);
  }
  // The 3:4 iPad shelf on an iPhone, measured at 228.7 x 304.9.
  near(mediaShelf(appStoreLayout(iphone), 'ipad', [{ width: 3, height: 4 }]).heights[0], 304.9);
  assert.equal(mediaShelf(appStoreLayout(iphone), 'iphone', [IPHONE_SHOT]).radius, 25);
  assert.equal(mediaShelf(appStoreLayout(ipadPortrait), 'ipad', [IPAD_SHOT]).radius, 5);
});

test('"A Closer Look" shows each video a column wide, in the columns of screenshots on their side', () => {
  const tall = { width: 886, height: 1920 };
  const wide = { width: 2796, height: 1290 };
  for (const view of [iphone, outerPortrait, outerLandscape, innerPortrait, innerLandscape, ipadPortrait, ipadLandscape]) {
    const layout = appStoreLayout(view);
    const label = `${view.device} ${view.screen} ${view.orientation}`;
    const shelf = closerLookShelf(layout, [tall, wide]);
    const row = mediaShelf(layout, 'iphone', [wide]);
    near(shelf.widths[0], row.widths[0], label);
    near(shelf.widths[1], row.widths[0], label);
    assert.equal(shelf.gutter, row.gutter, label);
    near(shelf.heights[0], (shelf.widths[0] * tall.height) / tall.width, label);
    near(shelf.heights[1], (shelf.widths[1] * wide.height) / wide.width, label);
    assert.equal(shelf.radius, CLOSER_LOOK_RADIUS, label);
  }
  assert.equal(CLOSER_LOOK_RADIUS, 22);
  // On an iPhone, one column: the content width, 353 points.
  near(closerLookShelf(appStoreLayout(iphone), [tall]).widths[0], 353);
  // Band 4 has a 20 point gutter in every table App Store Connect has, this one included.
  assert.equal(appStoreLayout(innerLandscape).band, 4);
  assert.equal(mediaShelf(appStoreLayout(innerLandscape), 'iphone', [wide]).gutter, 20);
  assert.equal(closerLookShelf(appStoreLayout(innerLandscape), [tall]).gutter, 20);
});

test('screenshots of mixed shapes share one height, and one on its side stands up in an upright set', () => {
  const wide = { width: 2796, height: 1290 };
  const items = shelfItems([IPHONE_SHOT, wide]);
  assert.deepEqual(items[1], { size: { width: 1290, height: 2796 }, turned: true });
  assert.equal(items[0].turned, false);
  // A set of only wide screenshots keeps them as they are.
  assert.deepEqual(shelfItems([wide]), [{ size: wide, turned: false }]);
  // iPhone Duo sizes keep the way they were taken.
  const duoWide = { width: 2034, height: 1398 };
  assert.equal(shelfItems([IPHONE_SHOT, duoWide])[1].turned, false);

  const shelf = mediaShelf(appStoreLayout(iphone), 'iphone', [IPHONE_SHOT, duoWide]);
  assert.equal(shelf.heights[0], shelf.heights[1]);
  near(shelf.widths[0], 228.7);
  assert.ok(shelf.widths[1] > shelf.widths[0]);
});

test('which screenshots a device shows first', () => {
  assert.equal(mediaPlatformOf(IPHONE_SHOT), 'iphone');
  assert.equal(mediaPlatformOf(IPAD_SHOT), 'ipad');
  assert.equal(mediaPlatformOf({ width: 2732, height: 2048 }), 'ipad');
  assert.equal(mediaPlatformOf({ width: 1398, height: 2034 }), 'iphone');
  assert.equal(shelfPlatform('ipad', { ipad: true }), 'ipad');
  assert.equal(shelfPlatform('ipad', { ipad: false }), 'iphone');
  assert.equal(shelfPlatform('duo', { ipad: true }), 'iphone');
  assert.equal(shelfPlatform('iphone', { ipad: true }), 'iphone');
});

test('a search result is as wide as measured, and the search art and stand-ins fit it the same way', () => {
  // [view, card width, art width x height, stand-in width x height]
  const rows: [AppStoreView, number, Size, Size][] = [
    [iphone, 353, { width: 353, height: 235.3 }, { width: 112.3, height: 243.4 }],
    [ipadPortrait, 440, { width: 424.3, height: 282.9 }, { width: 212.1, height: 282.9 }],
    [ipadLandscape, 568, { width: 547.7, height: 365.1 }, { width: 273.9, height: 365.1 }],
    [outerPortrait, 328, { width: 328, height: 218.7 }, { width: 160, height: 232.8 }],
    [outerLandscape, 346, { width: 346, height: 230.7 }, { width: 169, height: 245.9 }],
    [innerPortrait, 463, { width: 390.7, height: 260.4 }, { width: 179, height: 260.4 }],
    [innerLandscape, 372.5, { width: 314.3, height: 209.5 }, { width: 144, height: 209.5 }],
  ];
  for (const [view, card, art, standIn] of rows) {
    const layout = appStoreLayout(view);
    const label = `${view.device} ${view.screen} ${view.orientation}`;
    near(searchCardWidth(layout), card, label);
    const [shownArt] = searchMediaSizes(layout, [{ width: SEARCH_ART_ASPECT, height: 1 }], 1, { art: true });
    near(shownArt.width, art.width, `${label} art`);
    near(shownArt.height, art.height, `${label} art`);
    const shape = searchPlaceholders(view.device);
    const boxes = searchMediaSizes(
      layout,
      Array.from({ length: shape.count }, () => ({ width: shape.aspect, height: 1 })),
      shape.count
    );
    near(boxes[0].width, standIn.width, `${label} stand-in`);
    near(boxes[0].height, standIn.height, `${label} stand-in`);
  }
});

test('a search result shows three screenshots on an iPhone, two on an iPad, one on its side', () => {
  assert.equal(searchSlots('iphone', [IPHONE_SHOT, IPHONE_SHOT, IPHONE_SHOT, IPHONE_SHOT]), 3);
  assert.equal(searchSlots('ipad', [IPAD_SHOT, IPAD_SHOT, IPAD_SHOT]), 2);
  assert.equal(searchSlots('iphone', [{ width: 2796, height: 1290 }, IPHONE_SHOT]), 1);
  assert.equal(searchSlots('iphone', [IPHONE_SHOT, { width: 1398, height: 2034 }]), 2);
  assert.equal(searchSlots('iphone', []), 0);
  // Three iPhone screenshots across the card, 8 points apart: 112.3 each on an iPhone.
  const sizes = searchMediaSizes(appStoreLayout(iphone), [IPHONE_SHOT, IPHONE_SHOT, IPHONE_SHOT], 3);
  near(sizes[0].width, 112.3);
  near(sizes[0].height, (112.33 * 2796) / 1290);
});

test('the device drawn around the screen', () => {
  assert.deepEqual(deviceOuterSize(appStoreLayout(iphone)), { width: 417, height: 876 });
  assert.deepEqual(deviceOuterSize(appStoreLayout(ipadPortrait)), { width: 1072, height: 1414 });
  // iPhone Duo adds its pale rim.
  const outer = deviceOuterSize(appStoreLayout(outerPortrait));
  assert.equal(tenth(outer.width), tenth(466 + 2 * (12 + 4.8)));
});

test('every device shows all of the universal safe area, cut the way App Store Connect cuts it', () => {
  const universal = { creativeAsset: 'universal' as const, size: { width: 5244, height: 2950 } };
  const safe = safeAreaFor(universal)!;
  // Text in the safe area that the old whole-image crop cut on the iPad and the Duo's outer screen on their sides.
  const calm = { x: 2072, y: 665, width: 1100, height: 260 };
  const holds = (outer: { x: number; y: number; width: number; height: number }, inner: typeof outer) =>
    inner.x >= outer.x - 1e-6 &&
    inner.y >= outer.y - 1e-6 &&
    inner.x + inner.width <= outer.x + outer.width + 1e-6 &&
    inner.y + inner.height <= outer.y + outer.height + 1e-6;
  for (const view of [iphone, ipadPortrait, ipadLandscape, outerPortrait, outerLandscape, innerPortrait, innerLandscape]) {
    const layout = appStoreLayout(view);
    const label = `${view.device} ${view.screen} ${view.orientation}`;
    const { crop } = heroView(layout, universal);
    assert.ok(holds(crop, safe), `${label}: header shows the safe area`);
    assert.ok(holds(crop, calm), `${label}: header shows the text`);
    // The header never reaches outside the band App Store Connect keeps.
    assert.ok(crop.y >= 416 - 1e-6 && crop.y + crop.height <= 2950 - 1085 + 1e-6, label);
    const [art] = searchMediaSizes(layout, [{ width: SEARCH_ART_ASPECT, height: 1 }], 1, { art: true });
    const shown = placementView(universal, 'search', art);
    assert.ok(holds(shown, safe), `${label}: search shows the safe area`);
  }
  // On the iPad on its side the header is a wide strip: the full width of the cut, not of the image.
  const wide = heroView(appStoreLayout(ipadLandscape), universal);
  near(wide.crop.width, 4749.5);
  near(wide.crop.x, 247.3);
  // Header art made for the header still fills the box whole, as measured.
  const header = { creativeAsset: 'header' as const, size: HEADER };
  assert.deepEqual(heroView(appStoreLayout(iphone), header).crop, coverCrop(HEADER, headerBox(appStoreLayout(iphone), HEADER)));
});

test('Watch screenshots are a platform of their own, in rows like upright iPad ones with the Watch corner', () => {
  assert.equal(mediaPlatformOf({ width: 416, height: 496 }), 'watch');
  assert.equal(mediaPlatformOf({ width: 410, height: 502 }), 'watch');
  assert.equal(mediaPlatformOf({ width: 312, height: 390 }), 'watch');
  // A big 5:6 picture is no Watch screenshot.
  assert.notEqual(mediaPlatformOf({ width: 1600, height: 1920 }), 'watch');
  const layout = appStoreLayout(iphone);
  const watch = mediaShelf(layout, 'watch', [{ width: 416, height: 496 }]);
  const ipad = mediaShelf(layout, 'ipad', [{ width: 416, height: 496 }]);
  assert.deepEqual(watch.widths, ipad.widths);
  // App Store Connect rounds a Series 10 screenshot's corners by 108/416 of its width, a Series 4's by 34/368.
  near(watch.radius, (watch.widths[0] * 108) / 416);
  near(mediaShelf(layout, 'watch', [{ width: 368, height: 448 }]).radius, (watch.widths[0] * 34) / 368);
  // Both Ultra sizes go in the Ultra set, so the Ultra 3 takes that set's 108/410.
  near(mediaShelf(layout, 'watch', [{ width: 422, height: 514 }]).radius, (watch.widths[0] * 108) / 410);
  near(mediaShelf(layout, 'watch', [{ width: 410, height: 502 }]).radius, (watch.widths[0] * 108) / 410);
  // It has no number for the Series 3, which keeps the plain corner.
  assert.equal(mediaShelf(layout, 'watch', [{ width: 312, height: 390 }]).radius, 5);
});
