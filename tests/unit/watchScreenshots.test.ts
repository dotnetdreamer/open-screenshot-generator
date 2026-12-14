import { test } from 'node:test';
import assert from 'node:assert/strict';
import { frameTakesScreenshot, isWatchScreenshotSize } from '@/lib/deviceRegistry';
import { appleTargetForSize, isAppleWatchSize, previewRenderSizeFor } from '@/lib/publish/storeTargets';
import { CANVAS_SIZE_PRESET_GROUPS } from '@/lib/sizePresets';
import { detectDevice } from '@/lib/intake/screenshotAnalysis';
import { slotOwners } from '@/lib/intake/autoFill';
import { buildIntakeProfile, indexTemplate, rankTemplates, scoreTemplate } from '@/lib/intake/templateIndex';
import { buildProjectFromPlan } from '@/lib/ai/buildProjectFromPlan';
import type { AgentPlan } from '@/lib/ai/agentPlanSchema';
import type { UploadedScreenshot } from '@/lib/ai/imageUtils';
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

// A phone, two watches on one artboard, then two phones: how a training app shows its watch app.
function withWatches(): Project {
  return {
    id: 'template_watch_test',
    name: 'Watch test',
    timestamp: '2026-11-27T00:00:00.000Z',
    projectData: [
      board('b1', [frame('phone-1', 'iphone-15-pro')]),
      board('b2', [frame('watch-1', 'apple-watch'), frame('watch-2', 'apple-watch')]),
      board('b3', [frame('phone-2', 'iphone-15-pro')]),
      board('b4', [frame('phone-3', 'iphone-15-pro')]),
      board('b5', [frame('phone-4', 'iphone-15-pro')]),
    ],
  } as unknown as Project;
}

const PHONE = { width: 1206, height: 2622 };
const WATCH = { width: 422, height: 514 };

test('every Apple Watch canvas size has an App Store slot, the Ultra 3 one included', () => {
  // The App Store Connect website puts 422 x 514 and 410 x 502 in one Ultra set.
  assert.equal(appleTargetForSize(422, 514)?.displayType, 'APP_WATCH_ULTRA');
  assert.equal(appleTargetForSize(410, 502)?.displayType, 'APP_WATCH_ULTRA');
  const watchPresets = CANVAS_SIZE_PRESET_GROUPS.find((group) => group.key === 'appstore-watch')?.presets ?? [];
  assert.ok(watchPresets.length >= 6);
  for (const preset of watchPresets) assert.ok(appleTargetForSize(preset.width, preset.height), preset.label);
});

test('a recording on an Apple Watch board has no App Preview slot, so it can never replace the iPad previews', () => {
  // Apple takes no Watch previews. The nearest shape among the preview sizes
  // is the iPad's 1200 x 1600, where the upload used to send it.
  const watchPresets = CANVAS_SIZE_PRESET_GROUPS.find((group) => group.key === 'appstore-watch')?.presets ?? [];
  for (const preset of watchPresets) {
    assert.ok(isAppleWatchSize(preset.width, preset.height), preset.label);
    assert.equal(previewRenderSizeFor(preset.width, preset.height, 'IOS'), null, preset.label);
    assert.equal(previewRenderSizeFor(preset.width, preset.height), null, preset.label);
  }
  assert.equal(isAppleWatchSize(2064, 2752), false);
  assert.equal(previewRenderSizeFor(2064, 2752, 'IOS')?.target.previewType, 'IPAD_PRO_3GEN_129');
  assert.equal(previewRenderSizeFor(1206, 2622, 'IOS')?.target.previewType, 'IPHONE_67');
});

test('only a small, nearly 5:6 picture is a watch screenshot', () => {
  for (const [w, h] of [[422, 514], [416, 496], [410, 502], [396, 484], [368, 448], [312, 390]]) {
    assert.equal(isWatchScreenshotSize(w, h), true, `${w}x${h}`);
  }
  for (const [w, h] of [[1440, 1440], [1206, 2622], [2064, 2752], [844, 1028], [0, 0]]) {
    assert.equal(isWatchScreenshotSize(w, h), false, `${w}x${h}`);
  }
  assert.equal(frameTakesScreenshot('apple-watch', 422, 514), true);
  assert.equal(frameTakesScreenshot('apple-watch', 1206, 2622), false);
  assert.equal(frameTakesScreenshot('iphone-15-pro', 422, 514), false);
  assert.equal(frameTakesScreenshot('iphone-15-pro', 1440, 1440), true);
});

test('a big square picture is not detected as a watch', () => {
  assert.notEqual(detectDevice(1440, 1440).device, 'apple-watch');
  assert.notEqual(detectDevice(1200, 1000).device, 'apple-watch');
  assert.equal(detectDevice(410, 502).device, 'apple-watch');
  assert.equal(detectDevice(400, 480).device, 'apple-watch');
});

test('detection calls a picture a watch screenshot exactly when a watch face takes it', () => {
  // A watch never turns its screen: the 46mm size on its side is no watch
  // screenshot, and neither the detection nor a watch face takes it as one.
  assert.notEqual(detectDevice(502, 410).device, 'apple-watch');
  assert.notEqual(detectDevice(496, 416).device, 'apple-watch');
  // Just under 0.79 wide for its height, where the tablet band once began.
  assert.equal(detectDevice(390, 498).device, 'apple-watch');
  const sizes: Array<[number, number]> = [];
  for (const [w, h] of [[422, 514], [416, 496], [410, 502], [396, 484], [448, 552], [368, 448], [352, 430], [312, 390]]) {
    sizes.push([w, h], [h, w]);
  }
  for (let width = 100; width <= 3000; width += 7) {
    for (let height = 100; height <= 3000; height += 7) sizes.push([width, height]);
  }
  for (const [width, height] of sizes) {
    const detected = detectDevice(width, height).device === 'apple-watch';
    assert.equal(detected, frameTakesScreenshot('apple-watch', width, height), `${width}x${height}`);
  }
});

test('the highlight lights phone frames for phone screenshots and watch faces for watch ones', () => {
  const owners = slotOwners(withWatches(), [PHONE, PHONE, PHONE]);
  assert.deepEqual([...owners.entries()], [['phone-1', 0], ['phone-2', 1], ['phone-3', 2]]);
  const mixed = slotOwners(withWatches(), [PHONE, WATCH, PHONE]);
  assert.deepEqual([...mixed.entries()], [['phone-1', 0], ['watch-1', 1], ['phone-2', 2]]);
});

function profileOf(shots: Array<{ width: number; height: number }>) {
  return buildIntakeProfile(
    shots.map((shot) => ({
      ...shot,
      analysis: { device: 'iphone-15-pro' as DeviceType, isDark: true, palette: ['#000000'], deviceConfidence: 1, luminance: 0.1 },
    }))
  );
}

test('a template counts its watch faces as room only for watch screenshots', () => {
  const entry = indexTemplate(withWatches());
  const five = scoreTemplate(entry, profileOf([PHONE, PHONE, PHONE, PHONE, PHONE]));
  assert.equal(five.fits, 4);
  assert.equal(five.room, 4);
  assert.ok(five.reasons.includes('Fits 4 of 5'), five.reasons.join(', '));
  const four = scoreTemplate(entry, profileOf([PHONE, PHONE, PHONE, PHONE]));
  assert.equal(four.fits, 4);
  assert.ok(four.reasons.includes('Holds all 4'), four.reasons.join(', '));
  const withWatchShots = scoreTemplate(entry, profileOf([PHONE, WATCH, PHONE, WATCH, PHONE]));
  assert.equal(withWatchShots.fits, 5);
  assert.equal(withWatchShots.room, 6);
});

test('a design that holds none of the uploaded screenshots is not offered, even when the search names it', () => {
  const design = (id: string, name: string, frames: DeviceFrameElementProps[]) =>
    indexTemplate({ id, name, timestamp: '2026-11-27T00:00:00.000Z', projectData: [board(`${id}-1`, frames)] } as unknown as Project);
  const phones = design('template_chime_test', 'Chime test', [frame('phone', 'iphone-15-pro')]);
  const wrist = design('template_wrist_test', 'Wrist test', [frame('watch', 'apple-watch')]);
  const watchShot = [
    { ...WATCH, analysis: { device: 'apple-watch' as DeviceType, isDark: true, palette: ['#000000'], deviceConfidence: 1, luminance: 0.1 } },
  ];
  // One watch screenshot, and a search for the phone design by name: its Use
  // button opened its demo screens with the screenshot left out.
  const ranked = rankTemplates([phones, wrist], buildIntakeProfile(watchShot, { query: 'chime' }));
  assert.deepEqual(ranked.map((scored) => scored.entry.id), ['template_wrist_test']);
  // Nothing uploaded yet: the search still finds it, to start from.
  const browsing = rankTemplates([phones, wrist], buildIntakeProfile([], { query: 'chime' }));
  assert.equal(browsing[0]?.entry.id, 'template_chime_test');
});

function upload(id: string, size: { width: number; height: number }): UploadedScreenshot {
  return { id, fileName: `${id}.png`, dataUrl: `asset:${id}`, aiDataUrl: `asset:${id}`, ...size } as UploadedScreenshot;
}

test("the agent's build never puts a phone screenshot in a watch face, even when the plan says so", () => {
  const plan: AgentPlan = {
    action: 'use-template',
    reasoning: null,
    projectName: 'Training',
    templateId: 'template_watch_test',
    // The model put the first phone screenshot on the watch artboard, on a named watch.
    screenshotPlacements: [{ screenshotIndex: 0, artboardIndex: 1, deviceElementId: 'watch-1' }],
    textOverrides: [],
    newDesign: null,
  } as unknown as AgentPlan;
  const result = buildProjectFromPlan(plan, [upload('p1', PHONE), upload('p2', PHONE), upload('w1', WATCH)], [withWatches()]);
  const shown = new Map<string, string | undefined>();
  for (const b of result.project.projectData ?? []) {
    for (const el of b.elements) if (el.type === 'device') shown.set(el.id, (el as DeviceFrameElementProps).screenshotSrc);
  }
  assert.equal(shown.get('watch-1'), 'asset:w1');
  assert.equal(shown.get('watch-2'), '/data/projects/demo-watch-2.png');
  assert.equal(shown.get('phone-1'), 'asset:p1');
  assert.equal(shown.get('phone-2'), 'asset:p2');
});

function newDesign(canvas: 'apple-watch' | 'screenshots', deviceType: DeviceType, picks: number[]): AgentPlan {
  return {
    action: 'generate-new',
    reasoning: null,
    projectName: 'Training',
    templateId: null,
    screenshotPlacements: [],
    textOverrides: [],
    newDesign: {
      themeName: 'Training',
      canvas,
      deviceType,
      fontFamily: 'Inter',
      artboards: picks.map((screenshotIndex, i) => ({
        name: `Screen ${i + 1}`,
        headline: 'Train smarter',
        subheadline: null,
        layout: 'device-bottom',
        screenshotIndex,
        backgroundType: 'solid',
        backgroundColor1: '#101820',
        backgroundColor2: null,
        backgroundAngle: null,
        textColor: '#ffffff',
        decoration: 'none',
        decorationColor: null,
      })),
    },
  } as unknown as AgentPlan;
}

function screensOf(result: ReturnType<typeof buildProjectFromPlan>): Array<string | undefined> {
  return (result.project.projectData ?? []).map(
    (b) => (b.elements.find((el) => el.type === 'device') as DeviceFrameElementProps | undefined)?.screenshotSrc
  );
}

test("the agent's new design leaves a watch empty for a phone screenshot, and a phone for a watch one", () => {
  const shots = [upload('p1', PHONE), upload('w1', WATCH)];
  // A watch design, its first artboard given the phone screenshot.
  const watch = buildProjectFromPlan(newDesign('apple-watch', 'apple-watch', [0, 1]), shots, []);
  assert.deepEqual(screensOf(watch), [undefined, 'asset:w1']);
  assert.equal(watch.summary.screenshotsPlaced, 1);
  assert.ok(
    watch.warnings.includes('Screenshot 0 is not from an Apple Watch, so the watch on "Screen 1" is left empty.'),
    watch.warnings.join(' | ')
  );
  // A phone design, its first artboard given the watch screenshot.
  const phone = buildProjectFromPlan(newDesign('screenshots', 'iphone-15-pro', [1, 0]), shots, []);
  assert.deepEqual(screensOf(phone), [undefined, 'asset:p1']);
  assert.equal(phone.summary.screenshotsPlaced, 1);
  assert.ok(phone.warnings.some((warning) => warning.startsWith('Screenshot 1 is from an Apple Watch, so the ')), phone.warnings.join(' | '));
});
