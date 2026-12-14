// A recording goes up as an App Preview only where the publish dialog can
// send it (previewRenderSizeFor in src/lib/publish/storeTargets.ts). Apple
// Watch and iPhone Duo recordings have no set here, and the nearest shape to
// both is an iPad's, where an upload set to replace would delete the iPad's
// App Previews.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isAppleWatchSize, isIphoneDuoSize, previewRenderSizeFor } from '@/lib/publish/storeTargets';

test('an Apple Watch recording gets no App Preview size, on any platform', () => {
  for (const [width, height] of [[422, 514], [410, 502], [416, 496], [396, 484], [368, 448], [312, 390]]) {
    assert.equal(isAppleWatchSize(width, height), true, `${width}x${height}`);
    assert.equal(previewRenderSizeFor(width, height, 'IOS'), null, `${width}x${height}`);
    assert.equal(previewRenderSizeFor(width, height), null, `${width}x${height} with no platform`);
  }
});

test('an iPhone Duo recording gets no App Preview size, either way up', () => {
  for (const [width, height] of [[2007, 2853], [2853, 2007], [1398, 2034], [2034, 1398]]) {
    assert.equal(isIphoneDuoSize(width, height), true, `${width}x${height}`);
    assert.equal(previewRenderSizeFor(width, height, 'IOS'), null, `${width}x${height}`);
  }
});

test('iPhone and iPad recordings still go to their own sets', () => {
  const set = (width: number, height: number) => {
    const size = previewRenderSizeFor(width, height, 'IOS');
    return size && `${size.width}x${size.height} ${size.target.previewType}`;
  };
  assert.equal(set(2064, 2752), '1200x1600 IPAD_PRO_3GEN_129');
  assert.equal(set(1200, 1600), '1200x1600 IPAD_PRO_3GEN_129');
  assert.equal(set(1206, 2622), '886x1920 IPHONE_67');
  assert.equal(set(2208, 1242), '1920x1080 IPHONE_55');
  assert.equal(isAppleWatchSize(1206, 2622), false);
  assert.equal(isIphoneDuoSize(2064, 2752), false);
});
