// The size Publish uploads each board at, and what it tells App Store Connect
// about a preview (src/lib/publish/storeTargets.ts). An upload size picked
// for iPhones lays the iPhone boards out again and leaves the iPad, Watch,
// Mac and iPhone Duo boards of the same project at their own sizes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  applePreviewTargetForSize,
  appleDeviceKind,
  appleUploadDevice,
  previewFrameStart,
  previewFrameTimeCode,
  uploadSizeApplies,
} from '@/lib/publish/storeTargets';

const IPHONE = { width: 1320, height: 2868 };
const IPAD = { width: 2064, height: 2752 };
const WATCH = { width: 416, height: 496 };
const MAC = { width: 2880, height: 1800 };
const DUO = { width: 2007, height: 2853 };
const ANDROID = { width: 1080, height: 1920 };

test('each board size belongs to an iPhone, an iPad, another Apple set or none', () => {
  assert.equal(appleDeviceKind(IPHONE.width, IPHONE.height), 'iphone');
  assert.equal(appleDeviceKind(IPHONE.height, IPHONE.width), 'iphone');
  assert.equal(appleDeviceKind(IPAD.width, IPAD.height), 'ipad');
  assert.equal(appleDeviceKind(WATCH.width, WATCH.height), 'other');
  assert.equal(appleDeviceKind(MAC.width, MAC.height), 'other');
  assert.equal(appleDeviceKind(DUO.width, DUO.height), 'other');
  assert.equal(appleDeviceKind(ANDROID.width, ANDROID.height), null);
  assert.equal(appleUploadDevice('ios'), 'iphone');
  assert.equal(appleUploadDevice('ios-large'), 'iphone');
  assert.equal(appleUploadDevice('ipad-pro-13'), 'ipad');
  assert.equal(appleUploadDevice('ipad-11'), 'ipad');
  assert.equal(appleUploadDevice('android'), null);
});

test("an upload size applies to its own device's boards and to boards with no Apple set", () => {
  const mixed = [IPHONE, IPAD, WATCH, MAC, DUO, ANDROID];
  const iphone = (size: { width: number; height: number }) => uploadSizeApplies(size, 'iphone', mixed);
  assert.equal(iphone(IPHONE), true);
  assert.equal(iphone(ANDROID), true);
  assert.equal(iphone(IPAD), false);
  assert.equal(iphone(WATCH), false);
  assert.equal(iphone(MAC), false);
  assert.equal(iphone(DUO), false);
  assert.equal(uploadSizeApplies(IPAD, 'ipad', mixed), true);
  assert.equal(uploadSizeApplies(IPHONE, 'ipad', mixed), false);
});

test('an iPhone size turns iPad boards into iPhone ones only when the project has no iPhone boards', () => {
  assert.equal(uploadSizeApplies(IPAD, 'iphone', [IPAD]), true);
  assert.equal(uploadSizeApplies(IPAD, 'iphone', [IPAD, WATCH]), true);
  assert.equal(uploadSizeApplies(IPAD, 'iphone', [IPAD, IPHONE]), false);
  assert.equal(uploadSizeApplies(IPHONE, 'ipad', [IPHONE]), true);
  // A Duo board is not an iPhone one for this: it keeps its size either way.
  assert.equal(uploadSizeApplies(IPAD, 'iphone', [IPAD, DUO]), true);
  assert.equal(uploadSizeApplies(DUO, 'iphone', [DUO]), false);
});

test("a picked poster frame goes to App Store Connect as hours, minutes, seconds and frames at 30 a second", () => {
  assert.equal(previewFrameTimeCode(5), '00:00:05:00');
  assert.equal(previewFrameTimeCode(7.5), '00:00:07:15');
  assert.equal(previewFrameTimeCode(0), '00:00:00:00');
  // The frame that shows that second, never the next one, which a scene
  // change can make a different picture: 3.087 s is inside frame 92.
  assert.equal(previewFrameTimeCode(29.96), '00:00:29:28');
  assert.equal(previewFrameTimeCode(29.99), '00:00:29:29');
  assert.equal(previewFrameTimeCode(3.087248), '00:00:03:02');
  // A frame's own start stays that frame through rounding: 123 / 30 times 30
  // comes out a hair under 123.
  assert.equal(previewFrameTimeCode(92 / 30), '00:00:03:02');
  assert.equal(previewFrameTimeCode(123 / 30), '00:00:04:03');
  assert.equal(previewFrameStart(3.087248), 92 / 30);
  assert.equal(previewFrameTimeCode(61), '00:01:01:00');
  assert.equal(previewFrameTimeCode(-1), '00:00:00:00');
});

test('a video at 886 x 1920 goes in the 6.9-inch set unless it was made for the iPhone Duo', () => {
  assert.equal(applePreviewTargetForSize(886, 1920, 'IOS')?.previewType, 'IPHONE_67');
  assert.equal(applePreviewTargetForSize(1920, 886, 'IOS')?.previewType, 'IPHONE_67');
});

test('a recording at an App Preview size belongs to the device the preview is for', () => {
  assert.equal(appleDeviceKind(1200, 1600, true), 'ipad');
  assert.equal(appleDeviceKind(1600, 1200, true), 'ipad');
  assert.equal(appleDeviceKind(886, 1920, true), 'iphone');
  assert.equal(appleDeviceKind(1920, 886, true), 'iphone');
  // A still at that size is no Apple screenshot.
  assert.equal(appleDeviceKind(1200, 1600), null);

  // The iPad preset's recording in a project with iPhone and iPad screenshots
  // keeps its size when iPhones go up at 6.3 inches, as the iPad screenshot does.
  const project = [IPHONE, IPAD, { width: 1200, height: 1600, video: true }];
  assert.equal(uploadSizeApplies({ width: 1200, height: 1600, video: true }, 'iphone', project), false);
  assert.equal(uploadSizeApplies(IPHONE, 'iphone', project), true);
  // On its own it is how an iPhone video is made from the iPad's, which is the
  // deliberate way across.
  assert.equal(uploadSizeApplies({ width: 1200, height: 1600, video: true }, 'iphone', [{ width: 1200, height: 1600, video: true }]), true);
});
