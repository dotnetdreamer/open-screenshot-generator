// The iPhone Duo's App Store screenshot sizes: intake puts screenshots at them
// in the Duo, the canvas offers them, and publishing and `osg verify` take
// them as the Duo's own set, APP_IPHONE_DUO, which the App Store Connect API
// took in a write test on 13 December 2026. A Duo board's video goes up as an
// iPhone Duo preview at 886 x 1920.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { detectDevice } from '@/lib/intake/screenshotAnalysis';
import { canvasSizeSlug, findMatchingPreset } from '@/lib/sizePresets';
import {
  appleDeviceKind,
  appleDisplayAwaitingUpload,
  appleTargetForSize,
  defaultAppStoreUploadSize,
  isIphoneDuoSize,
  missesRequiredIphoneSlot,
  previewRenderSizeFor,
} from '@/lib/publish/storeTargets';
import { checkPng, rulesetFor } from '../../cli/src/verify/rules';

const INNER = { width: 2007, height: 2853 };
const OUTER = { width: 1398, height: 2034 };
const turned = ({ width, height }: { width: number; height: number }) => ({ width: height, height: width });

test("screenshots at the iPhone Duo's sizes go in the iPhone Duo, either way up", () => {
  for (const size of [INNER, OUTER]) {
    assert.deepEqual(detectDevice(size.width, size.height), { device: 'iphone-duo', confidence: 1 });
    const side = turned(size);
    assert.deepEqual(detectDevice(side.width, side.height), { device: 'iphone-duo', confidence: 0.9 });
  }
});

test('the canvas offers both Duo displays both ways up, and exports name them', () => {
  assert.equal(findMatchingPreset(INNER)?.id, 'ios-duo-inner');
  assert.equal(findMatchingPreset(OUTER)?.id, 'ios-duo-outer');
  assert.equal(findMatchingPreset(turned(INNER))?.id, 'ios-duo-inner-landscape');
  assert.equal(findMatchingPreset(turned(OUTER))?.id, 'ios-duo-outer-landscape');
  assert.equal(canvasSizeSlug(INNER), 'iPhone-Duo-inner-display-Portrait_2007x2853');
});

test("Duo sizes go up in the Duo's own App Store set, either way up", () => {
  for (const size of [INNER, OUTER, turned(INNER), turned(OUTER)]) {
    assert.equal(appleTargetForSize(size.width, size.height)?.displayType, 'APP_IPHONE_DUO');
    assert.equal(appleDisplayAwaitingUpload(size.width, size.height), null, 'nothing waits for the website any more');
    // Its own device: the iPhone upload size never lays a Duo board out again.
    assert.equal(appleDeviceKind(size.width, size.height), 'other');
  }
  // It is an iPhone set, but not the one Apple requires, so a Duo-only listing still misses it...
  assert.equal(missesRequiredIphoneSlot([INNER, OUTER]), true);
  assert.equal(missesRequiredIphoneSlot([INNER, { width: 1206, height: 2622 }]), false);
  // ...and Publish keeps a Duo-only project at its own size, as there are no iPhone boards to convert.
  assert.equal(defaultAppStoreUploadSize([INNER, OUTER], 'ios'), 'current');
  assert.equal(defaultAppStoreUploadSize([INNER, { width: 1320, height: 2868 }], 'ios'), 'ios');

  const png = { ...INNER, bitDepth: 8, colorType: 2, hasAlpha: false, interlace: 0, bytes: 1_000_000 };
  const findings = checkPng(png, rulesetFor('appstore'));
  assert.equal(findings.some((finding) => finding.code.startsWith('png-size')), false, JSON.stringify(findings));
  assert.equal(findings.some((finding) => finding.level === 'fail'), false, JSON.stringify(findings));
});

test("a Duo board's video is an iPhone Duo preview at 886 x 1920, never an iPad one", () => {
  for (const size of [INNER, OUTER]) {
    assert.equal(isIphoneDuoSize(size.width, size.height), true);
    // Its shape is nearer the iPad's 3:4 than any iPhone size, which used to send it to iPad 13-inch.
    const upright = previewRenderSizeFor(size.width, size.height, 'IOS');
    assert.equal(upright?.target.previewType, 'IPHONE_DUO');
    assert.deepEqual([upright?.width, upright?.height], [886, 1920]);
    const side = turned(size);
    assert.equal(isIphoneDuoSize(side.width, side.height), true);
    const sideways = previewRenderSizeFor(side.width, side.height, 'IOS');
    assert.equal(sideways?.target.previewType, 'IPHONE_DUO');
    assert.deepEqual([sideways?.width, sideways?.height], [1920, 886]);
    assert.equal(previewRenderSizeFor(size.width, size.height)?.target.previewType, 'IPHONE_DUO');
  }
  // An iPhone's own video never goes in the Duo's set.
  assert.equal(previewRenderSizeFor(1320, 2868, 'IOS')?.target.previewType, 'IPHONE_67');
  assert.equal(isIphoneDuoSize(1206, 2622), false);
  // Everything else still goes by shape.
  assert.equal(previewRenderSizeFor(2064, 2752, 'IOS')?.target.previewType, 'IPAD_PRO_3GEN_129');
  assert.equal(previewRenderSizeFor(1206, 2622, 'IOS')?.target.previewType, 'IPHONE_67');
  // A Mac version takes no iPhone preview.
  assert.equal(previewRenderSizeFor(INNER.width, INNER.height, 'MAC_OS'), null);
});
