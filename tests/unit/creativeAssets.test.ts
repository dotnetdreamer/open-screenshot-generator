// App Store header and search art (iOS 27): Apple's sizes and safe areas, the
// designs built from a project, the store rules check, and the places that
// must leave a creative artboard alone.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  acceptsSize,
  boardForPlacement,
  creativeFileStem,
  creativeFileStems,
  creativeSpec,
  creativeSpecForPreset,
  creativeSummary,
  CREATIVE_ASSETS,
  iphoneAreaFor,
  iphoneCropFor,
  iphoneHeaderButtonsFor,
  minReadableGlyph,
  placementCropFor,
  safeAreaFor,
  screenshotBoards,
} from '@/lib/creative/specs';
import { hash32 } from '@/lib/i18n/hash';
import { checkPng, isCreativeArt, rulesetFor } from '../../cli/src/verify/rules';
import {
  boardFacesMissing,
  boardFacesPending,
  buildCreativeBoard,
  canRebuildCreativeBoard,
  CREATIVE_LOOKS,
  lineLeftOut,
  lookFacesPending,
  readProjectLook,
  rebuildCreativeBoard,
  suggestedAppName,
} from '@/lib/creative/layouts';
import { boundsOf, boundsOfPart, sharedArea } from '@/lib/creative/bounds';
import { copiedLayerIds } from '@/lib/creative/designIds';
import { checkCreativeBoard, checkCreativeView, countIssues } from '@/lib/creative/check';
import { behindWords, hardToRead, readsOnMore } from '@/lib/creative/legible';
import { applyLocaleOverride } from '@/lib/mcp/localeTools';
import { fitGlyph, roughWidth, wordsArea, type Face } from '@/lib/creative/typeFit';
import { headerTopEdge } from '@/lib/creative/topEdge';
import { decodeCreativeLookChoice, encodeCreativeLookChoice } from '@/lib/creative/paletteDrag';
import { computeSpill, reachedArtboardIds, stripBoards } from '@/lib/spanArtboards';
import { normalizeBackgroundImage } from '@/lib/artboardBackground';
import { pickElements, placeArtboard, placeElements, removeElements } from '@/lib/tabs/transfer';
import { shapeFillColor } from '@/lib/elementStyle';
import { ShapeElement } from '@/components/open-screenshot-generator/elements/ShapeElement';
import { convertArtboardsToFormat, detectArtboardsFormat, DEVICE_FORMAT_PRESETS } from '@/lib/deviceRegistry';
import { projectArtboards, unprojectArtboards } from '@/lib/i18n/project';
import { isStaleOverride } from '@/lib/i18n/localization';
import type {
  ArtboardElement,
  ArtboardState,
  CreativeAssetKind,
  DeviceFrameElementProps,
  ElementLocaleOverride,
  ImageElementProps,
  ProjectLocalization,
  ShapeElementProps,
  TextElementProps,
} from '@/types/artboard';

const LOCALIZATION: ProjectLocalization = { baseLocale: 'en-US', locales: [{ code: 'de-DE' }, { code: 'ja' }] };

function board(id: string, elements: ArtboardElement[] = [], extra: Partial<ArtboardState> = {}): ArtboardState {
  return {
    id,
    name: id,
    position: { x: 0, y: 0 },
    size: { width: 1206, height: 2622 },
    elements,
    backgroundColor: '#101827',
    zoom: 1,
    ...extra,
  };
}

function text(id: string, content: string, fontSize: number, extra: Partial<TextElementProps> = {}): TextElementProps {
  return {
    id,
    type: 'text',
    position: { x: 100, y: 200 },
    size: { width: 1000, height: 400 },
    rotation: 0,
    scale: 1,
    content,
    fontSize,
    color: '#FFFFFF',
    fontFamily: 'Space Grotesk',
    fontWeight: '700',
    ...extra,
  };
}

function phone(id: string, extra: Partial<DeviceFrameElementProps> = {}): DeviceFrameElementProps {
  return {
    id,
    type: 'device',
    deviceType: 'iphone-16-pro',
    position: { x: 200, y: 900 },
    size: { width: 800, height: 1700 },
    rotation: 0,
    scale: 1,
    screenshotSrc: 'asset:shot-en',
    ...extra,
  };
}

/** A two-language screenshots project: German headline and German screenshot. */
function screenshotsProject(): ArtboardState[] {
  const first = board(
    'shot-1',
    [text('h1', 'Track every habit in one place', 60), text('sub', 'Daily streaks and gentle nudges', 30), phone('p1')],
    {
      backgroundType: 'gradient',
      backgroundGradient: { color1: '#312E81', color2: '#0F0D2E', angle: 160 },
      localization: LOCALIZATION,
      localized: {
        'de-DE': {
          h1: { content: 'Jede Gewohnheit an einem Ort verfolgen', origin: 'auto', sourceHash: 'x', detached: ['position'], position: { x: 1, y: 2 } },
          p1: { screenshotSrc: 'asset:shot-de' },
        },
      },
    }
  );
  const second = board('shot-2', [text('h2', 'See your progress', 60), phone('p2', { screenshotSrc: 'asset:shot-2' })], {
    localization: LOCALIZATION,
  });
  return [first, second];
}

interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Copy without its line breaks. The designs break it where it reads best in the column it goes into. */
const oneLine = (content: string | undefined) => content?.replace(/\s+/g, ' ');

function rectInside(inner: Rect, outer: Rect, slack = 2): boolean {
  return (
    inner.x >= outer.x - slack &&
    inner.y >= outer.y - slack &&
    inner.x + inner.width <= outer.x + outer.width + slack &&
    inner.y + inner.height <= outer.y + outer.height + slack
  );
}

function inside(el: ArtboardElement, rect: Rect, slack = 2): boolean {
  return rectInside({ ...el.position, ...el.size }, rect, slack);
}

// --- Apple's numbers -----------------------------------------------------------

test("the sizes and safe areas are Apple's, and each safe area sits inside its canvas and its iPhone crop", () => {
  assert.deepEqual(
    CREATIVE_ASSETS.map((spec) => [spec.kind, spec.width, spec.height]),
    [
      ['header', 3840, 1646],
      ['search', 3840, 2560],
      ['universal', 5244, 2950],
    ]
  );
  // The "Art Safe Area" rectangles in Apple's Sketch and Photoshop templates.
  assert.deepEqual(creativeSpec('header').safe, { x: 1097, y: 493, width: 1646, height: 661 });
  assert.deepEqual(creativeSpec('search').safe, { x: 836, y: 765, width: 2168, height: 1030 });
  assert.deepEqual(creativeSpec('universal').safe, { x: 1921, y: 660, width: 1402, height: 962 });
  for (const spec of CREATIVE_ASSETS) {
    const canvas = { x: 0, y: 0, width: spec.width, height: spec.height };
    const art = { creativeAsset: spec.kind, size: { width: spec.width, height: spec.height } };
    assert.ok(rectInside(spec.safe, canvas, 0), spec.kind);
    for (const placement of spec.placements) {
      const crop = iphoneCropFor(art, placement)!;
      assert.ok(rectInside(crop, canvas, 0.5), `${spec.kind} ${placement} crop`);
      // Whatever is inside the safe area shows on an iPhone.
      assert.ok(rectInside(spec.safe, crop, 1), `${spec.kind} ${placement}`);
    }
  }
  assert.deepEqual(creativeSpec('universal').imageFormats, ['PNG']);
  assert.equal(creativeSpec('universal').video, null);
  // App Store Connect's header picker takes PNG images, and no JPEG.
  assert.deepEqual(creativeSpec('header').imageFormats, ['PNG']);
});

test('an iPhone shows far more than the safe area: all of a header top to bottom, and the whole of search art', () => {
  const header = { creativeAsset: 'header' as const, size: { width: 3840, height: 1646 } };
  const search = { creativeAsset: 'search' as const, size: { width: 3840, height: 2560 } };
  const universal = { creativeAsset: 'universal' as const, size: { width: 5244, height: 2950 } };

  // A header keeps its full height and loses about 8% at each side.
  const headerCrop = iphoneCropFor(header, 'header')!;
  assert.equal(headerCrop.y, 0);
  assert.equal(headerCrop.height, 1646);
  assert.ok(headerCrop.width / 3840 > 0.82 && headerCrop.width / 3840 < 0.86, `${headerCrop.width}`);
  assert.equal(Math.round(headerCrop.x * 2 + headerCrop.width), 3840);
  // The safe area is about half as wide as that, and two fifths as tall.
  assert.ok(safeAreaFor(header)!.width / headerCrop.width < 0.55);

  // App Store Connect's header window is 393 by 200 points, on a 393 point wide iPhone.
  assert.ok(Math.abs(headerCrop.width / headerCrop.height - 393 / 200) < 1e-9);

  // Search art is 3:2 and so is its window: an iPhone shows all of it.
  const searchCrop = iphoneCropFor(search, 'search')!;
  assert.deepEqual(searchCrop, { x: 0, y: 0, width: 3840, height: 2560 });
  const half = iphoneCropFor({ creativeAsset: 'search', size: { width: 1920, height: 1280 } }, 'search')!;
  assert.deepEqual(half, { x: 0, y: 0, width: 1920, height: 1280 });

  // App Store Connect cuts a universal image before any device shows it: the
  // band from 416 pixels down to 1085 above the bottom, cut to a 2950:900
  // strip for the header and to 3:2 for search, around the middle.
  assert.deepEqual(placementCropFor(universal, 'header'), { x: 247.25, y: 416, width: 4749.5, height: 1449 });
  assert.deepEqual(placementCropFor(universal, 'search'), { x: 1535.25, y: 416, width: 2173.5, height: 1449 });
  // Header and search art go to their placement whole.
  assert.deepEqual(placementCropFor(header, 'header'), { x: 0, y: 0, width: 3840, height: 1646 });
  assert.deepEqual(placementCropFor(search, 'search'), { x: 0, y: 0, width: 3840, height: 2560 });
  // The band is the safe area with 244 pixels to spare above and below.
  const universalSafe = safeAreaFor(universal)!;
  assert.equal(universalSafe.y - 416, 244);
  assert.equal(2950 - 1085 - (universalSafe.y + universalSafe.height), 243);

  // An iPhone's header window is narrower than the strip, so it keeps the
  // strip's height and loses its sides evenly. Search shows its whole cut.
  const asHeader = iphoneCropFor(universal, 'header')!;
  const asSearch = iphoneCropFor(universal, 'search')!;
  assert.deepEqual([asHeader.y, asHeader.height], [416, 1449]);
  assert.ok(Math.abs(asHeader.width - (1449 * 393) / 200) < 1e-6);
  assert.ok(Math.abs(asHeader.x * 2 + asHeader.width - 5244) < 1e-6);
  assert.deepEqual(asSearch, placementCropFor(universal, 'search'));
  assert.ok(rectInside(universalSafe, asHeader, 0) && rectInside(universalSafe, asSearch, 0));
  // Where the art is used for both, an iPhone shows the part both windows keep.
  assert.deepEqual(iphoneAreaFor(universal), {
    x: asSearch.x,
    y: asHeader.y,
    width: asSearch.width,
    height: asHeader.height,
  });
  assert.deepEqual(iphoneAreaFor(header), headerCrop);

  // Art is only cropped for a placement it fills, and a screenshot never is.
  assert.equal(iphoneCropFor(header, 'search'), null);
  assert.equal(iphoneCropFor(search, 'header'), null);
  assert.equal(iphoneCropFor({ size: { width: 1206, height: 2622 } }, 'header'), null);
  assert.equal(iphoneAreaFor({ size: { width: 1206, height: 2622 } }), null);
});

test('search art takes any 3:2 size Apple lists; the header and universal sizes are exact', () => {
  assert.ok(acceptsSize('search', { width: 3840, height: 2560 }));
  assert.ok(acceptsSize('search', { width: 1920, height: 1280 }));
  assert.ok(acceptsSize('search', { width: 2400, height: 1600 }));
  assert.ok(!acceptsSize('search', { width: 1800, height: 1200 }));
  assert.ok(!acceptsSize('search', { width: 3840, height: 2160 }));
  assert.ok(acceptsSize('header', { width: 3840, height: 1646 }));
  assert.ok(!acceptsSize('header', { width: 1920, height: 823 }));
  assert.ok(acceptsSize('universal', { width: 5244, height: 2950 }));

  // A smaller search board scales its safe area with it.
  const half = safeAreaFor({ creativeAsset: 'search', size: { width: 1920, height: 1280 } })!;
  assert.deepEqual(half, { x: 418, y: 382.5, width: 1084, height: 515 });
  assert.equal(safeAreaFor({ size: { width: 1206, height: 2622 } }), null);
});

test('creative presets are the MCP way in, and the summary carries the two areas an agent cannot see', () => {
  assert.equal(creativeSpecForPreset('appstore-header')?.kind, 'header');
  assert.equal(creativeSpecForPreset('ios-6-3'), undefined);
  assert.deepEqual(creativeSummary({ creativeAsset: 'header', size: { width: 3840, height: 1646 } }), {
    creativeAsset: 'header',
    safeArea: { x: 1097, y: 493, width: 1646, height: 661 },
    iphoneArea: { x: 303, y: 0, width: 3234, height: 1646 },
  });
  assert.deepEqual(creativeSummary({ creativeAsset: 'search', size: { width: 3840, height: 2560 } }).iphoneArea, {
    x: 0,
    y: 0,
    width: 3840,
    height: 2560,
  });
  assert.deepEqual(creativeSummary({ size: { width: 1206, height: 2622 } }), {});
});

test('exported files are named for their placement, with the artboard name only when it was changed', () => {
  assert.equal(
    creativeFileStem({ creativeAsset: 'header', name: 'Product page header', size: { width: 3840, height: 1646 } }),
    'AppStore_Header_3840x1646'
  );
  assert.equal(
    creativeFileStem({ creativeAsset: 'search', name: 'Winter test B', size: { width: 3840, height: 2560 } }),
    'AppStore_SearchResult_Winter_test_B_3840x2560'
  );
  assert.equal(creativeFileStem({ name: 'Screen 1', size: { width: 1206, height: 2622 } }), null);
  // A browser cancels a download whose name is too long, so a long artboard
  // name is cut to the length any artboard name gets in a file name.
  assert.equal(
    creativeFileStem({ creativeAsset: 'header', name: 'Winter '.repeat(50), size: { width: 3840, height: 1646 } }),
    `AppStore_Header_${'Winter_'.repeat(17)}W_3840x1646`
  );
});

test('two designs of one kind never share a file name, so a desktop export cannot write one over the other', () => {
  const header = (id: string, name = 'Product page header') =>
    board(id, [], { creativeAsset: 'header', name, size: { width: 3840, height: 1646 } });
  const search = board('s', [], { creativeAsset: 'search', name: 'Search result', size: { width: 3840, height: 2560 } });
  // Canvas order: the art added second sits in front of the first.
  const stems = creativeFileStems([
    header('h-new'),
    search,
    header('h-old'),
    board('shot'),
    header('h-third'),
    header('w-1', 'Winter'),
    // The Mac and Windows file systems would call these two one file.
    header('w-2', 'winter'),
  ]);
  assert.deepEqual(stems, {
    'h-new': 'AppStore_Header_3840x1646',
    s: 'AppStore_SearchResult_3840x2560',
    'h-old': 'AppStore_Header_3840x1646_2',
    'h-third': 'AppStore_Header_3840x1646_3',
    'w-1': 'AppStore_Header_Winter_3840x1646',
    'w-2': 'AppStore_Header_winter_3840x1646_2',
  });
});

test('osg verify takes header and search art for what it is, and still wants it opaque', () => {
  const png = (width: number, height: number, hasAlpha = false) => ({
    width,
    height,
    bitDepth: 8,
    colorType: hasAlpha ? 6 : 2,
    hasAlpha,
    interlace: 0,
    bytes: 2_000_000,
  });
  const appstore = rulesetFor('appstore');
  for (const [width, height] of [
    [3840, 1646],
    [3840, 2560],
    [2400, 1600],
    [5244, 2950],
  ]) {
    const findings = checkPng(png(width, height), appstore);
    assert.deepEqual(findings.map((finding) => finding.code), ['png-creative-ok'], `${width}x${height}`);
    assert.ok(isCreativeArt(width, height, appstore));
  }
  assert.ok(checkPng(png(3840, 1646, true), appstore).some((finding) => finding.code === 'png-alpha'));
  // Not creative art on Play, where 3840x2560 is an ordinary screenshot size.
  assert.equal(isCreativeArt(3840, 2560, rulesetFor('play')), false);
  assert.equal(isCreativeArt(1206, 2622, appstore), false);
});

test('a placement shows its own art first and falls back to a universal image', () => {
  const header = board('h', [], { creativeAsset: 'header' });
  const universal = board('u', [], { creativeAsset: 'universal' });
  const shot = board('s');
  assert.equal(boardForPlacement([shot, universal, header], 'header'), header);
  assert.equal(boardForPlacement([shot, universal, header], 'search'), universal);
  assert.equal(boardForPlacement([shot], 'search'), undefined);
  assert.deepEqual(screenshotBoards([header, shot, universal]), [shot]);
});

// --- designs built from the project ----------------------------------------------

const KINDS: CreativeAssetKind[] = ['header', 'search', 'universal'];

test('every look lands at Apple size, its text inside the safe area at a size that reads, its screens inside what an iPhone shows', () => {
  const look = readProjectLook(screenshotsProject(), 'Habit Garden');
  for (const kind of KINDS) {
    for (const entry of CREATIVE_LOOKS[kind]) {
      const made = buildCreativeBoard(kind, entry.id, look, 'seed');
      const label = `${kind}/${entry.id}`;
      assert.equal(made.creativeAsset, kind, label);
      assert.deepEqual(made.size, { width: creativeSpec(kind).width, height: creativeSpec(kind).height }, label);
      const safe = safeAreaFor(made)!;
      const shown = iphoneAreaFor(made)!;
      const minGlyph = minReadableGlyph(made);
      const texts = made.elements.filter((el): el is TextElementProps => el.type === 'text');
      assert.ok(texts.length > 0, `${label} has copy`);
      for (const t of texts) {
        assert.ok(inside(t, safe), `${label}: "${t.content}" inside the safe area`);
        assert.ok(t.fontSize / 0.3 >= minGlyph * 0.99, `${label}: "${t.content}" readable on an iPhone`);
      }
      // A screen may run off the bottom, never off a side the phone shows.
      for (const d of made.elements.filter((el) => el.type === 'device')) {
        assert.ok(d.position.x >= shown.x - 1, `${label}: a screen is cut at the left on an iPhone`);
        assert.ok(d.position.x + d.size.width <= shown.x + shown.width + 1, `${label}: a screen is cut at the right`);
        assert.ok(d.position.y < shown.y + shown.height, `${label}: a screen is below what an iPhone shows`);
      }
      const ids = made.elements.map((el) => el.id);
      assert.equal(new Set(ids).size, ids.length, `${label} ids are unique`);
      assert.ok(ids.every((id) => id.startsWith('cr-seed-')), label);
    }
  }
});

test('the type is sized for the phone that shows the art smallest, which is an iPhone at full width', () => {
  // 11pt on an iPhone, in artboard pixels: a header shows 3234 of them across
  // 393 points, a search card 3840 across 353, and a universal image is
  // smallest as a header, where its strip shows 2847 across 393.
  assert.equal(Math.round(minReadableGlyph({ creativeAsset: 'header', size: { width: 3840, height: 1646 } })), 91);
  assert.equal(Math.round(minReadableGlyph({ creativeAsset: 'search', size: { width: 3840, height: 2560 } })), 120);
  assert.equal(Math.round(minReadableGlyph({ creativeAsset: 'universal', size: { width: 5244, height: 2950 } })), 80);
  assert.equal(minReadableGlyph({ size: { width: 1206, height: 2622 } }), 0);
});

test('a screen reaches out of the safe area beside the copy, and the two fill the phone as one group', () => {
  const look = readProjectLook(screenshotsProject(), 'Habit Garden');
  /** How much of the width an iPhone shows the design covers, from its first element to its last. */
  const span = (made: ArtboardState) => {
    const shown = iphoneAreaFor(made)!;
    const left = Math.min(...made.elements.map((el) => el.position.x));
    const right = Math.max(...made.elements.map((el) => el.position.x + el.size.width));
    return (Math.min(right, shown.x + shown.width) - Math.max(left, shown.x)) / shown.width;
  };
  const devices = (made: ArtboardState) => made.elements.filter((el) => el.type === 'device');

  const search = buildCreativeBoard('search', 'headline-phone', look, 'f');
  const safe = safeAreaFor(search)!;
  const headline = search.elements.find((el) => el.type === 'text' && el.name === 'Headline') as TextElementProps;
  // The headline is set at about twice the least that reads.
  assert.ok(headline.fontSize / 0.3 > minReadableGlyph(search) * 1.6, `${headline.fontSize / 0.3}`);
  // A search result prints the app name right above the art, so the art does not repeat it.
  assert.equal(search.elements.some((el) => el.name === 'App name'), false);
  // The screen stands right of it, with room between them, and past the edge of the safe area.
  const [beside] = devices(search);
  assert.ok(beside.position.x > headline.position.x + headline.size.width + safe.width * 0.05);
  assert.ok(beside.position.x + beside.size.width > safe.x + safe.width);
  assert.ok(span(search) > 0.6, `${span(search)}`);

  // A screen each side of the headline.
  const pair = buildCreativeBoard('search', 'two-phones', look, 'f');
  const [left, right] = devices(pair).sort((a, b) => a.position.x - b.position.x);
  const between = pair.elements.find((el) => el.name === 'Headline')!;
  assert.ok(left.position.x < safe.x && left.position.x + left.size.width < between.position.x);
  assert.ok(right.position.x + right.size.width > safe.x + safe.width && right.position.x > between.position.x + between.size.width);
  assert.ok(span(pair) > 0.9, `${span(pair)}`);

  // A header's screen is on the left, clear of the back button over that corner.
  const header = buildCreativeBoard('header', 'name-phone', look, 'f');
  const [back] = iphoneHeaderButtonsFor(header);
  const [screen] = devices(header);
  const name = header.elements.find((el) => el.name === 'App name')!;
  assert.ok(screen.position.x < safeAreaFor(header)!.x);
  assert.ok(screen.position.x + screen.size.width < name.position.x);
  assert.ok(screen.position.y >= back.y + back.height, `${screen.position.y} under the button at ${back.y + back.height}`);
  assert.ok(span(header) > 0.5, `${span(header)}`);
  // Three screens in a row, and five when there are none of the project's own.
  assert.ok(span(buildCreativeBoard('header', 'showcase', look, 'f')) > 0.6);
  assert.ok(span(buildCreativeBoard('header', 'showcase', readProjectLook([], 'Habit Garden'), 'f')) > 0.75);
});

test('a ground in colours the check cannot read still gives every design', () => {
  // A gradient that fades to transparent, or in a colour only CSS reads, on a
  // board with no colour of its own, as an agent can make one. Opening such a
  // project took the editor down.
  for (const color1 of ['#ff0000', 'oklch(0.65 0.2 25)', 'color(display-p3 0.95 0.2 0.45)', 'currentColor']) {
    const [first, ...rest] = screenshotsProject();
    const shot: Partial<ArtboardState> = { ...first, backgroundGradient: { color1, color2: 'transparent', angle: 90 } };
    delete shot.backgroundColor;
    const look = readProjectLook([shot as ArtboardState, ...rest], 'Habit Garden');
    for (const kind of ['header', 'search', 'universal'] as const) {
      for (const entry of CREATIVE_LOOKS[kind]) {
        const made = buildCreativeBoard(kind, entry.id, look, 'clear');
        assert.ok(made.elements.some((el) => el.type === 'text'), `${kind} ${entry.id} on ${color1}`);
        checkCreativeView(made, null);
      }
    }
  }
});

test('a layer saved without a size still gives every design', () => {
  // A file made elsewhere can leave a layer's size out. Opening the project
  // reads every screenshot for these designs, and a throw there took the
  // editor down: here a line of copy, and a phone under the line that
  // explains the headline.
  const unsized = <T extends ArtboardElement>(el: T): T => {
    const copy: Partial<T> = { ...el };
    delete copy.size;
    return copy as T;
  };
  const [first, second] = screenshotsProject();
  // A line far below the headline is read only when no card is under it.
  const low = first.elements.map((el) => (el.id === 'sub' ? { ...el, position: { x: 100, y: 2100 } } : el));
  const shots = [{ ...first, elements: [unsized(phone('under')), ...low, unsized(text('note', 'Free for a week', 30))] }, second];
  const look = readProjectLook(shots, 'Habit Garden');
  assert.equal(oneLine(look.headline?.element.content), 'Track every habit in one place');
  assert.equal(oneLine(look.subhead?.element.content), 'Daily streaks and gentle nudges');
  for (const kind of ['header', 'search', 'universal'] as const) {
    for (const entry of CREATIVE_LOOKS[kind]) {
      const made = buildCreativeBoard(kind, entry.id, look, 'unsized');
      assert.ok(made.elements.some((el) => el.type === 'text'), `${kind} ${entry.id}`);
      checkCreativeView(made, null);
    }
  }
});

test('a line with no room at a size that reads is left out, and the name takes its place', () => {
  const look = readProjectLook(screenshotsProject(), 'Habit Garden');
  // The universal safe area is about 194 points wide in a header. A short
  // tagline fits under the name at 11pt.
  const texts = (made: ArtboardState) => made.elements.filter((el): el is TextElementProps => el.type === 'text').map((t) => t.content);
  assert.deepEqual(texts(buildCreativeBoard('universal', 'wordmark', look, 'u')), ['Habit Garden', 'Track every habit in one place']);
  // A long one does not, so the wordmark stands alone, on two lines because that sets it bigger.
  const wordy = readProjectLook(
    [board('shot', [text('h1', 'Track every single habit you care about in one calm and friendly place every day', 60), phone('p1')])],
    'Habit Garden'
  );
  assert.deepEqual(texts(buildCreativeBoard('universal', 'wordmark', wordy, 'u')), ['Habit\nGarden']);
  // The same wordmark on search art has room for the short one, and keeps its line.
  const search = buildCreativeBoard('search', 'wordmark', look, 'u');
  assert.deepEqual(
    search.elements.filter((el) => el.type === 'text').map((el) => el.name),
    ['App name', 'Subheadline']
  );
  // A header never has one: the page prints the name and subtitle right under it.
  const header = buildCreativeBoard('header', 'wordmark', look, 'u');
  assert.deepEqual(header.elements.map((el) => el.name), ['App name']);
});

// --- type that fits its box ------------------------------------------------------

/**
 * Arial Bold's own advance widths for these letters, in ems. They come to 9.72
 * for "MOMMY MORNINGS", which is what a browser measures for it.
 */
const ARIAL_BOLD: Record<string, number> = {
  M: 0.833,
  O: 0.778,
  Y: 0.667,
  R: 0.722,
  N: 0.722,
  I: 0.278,
  G: 0.778,
  S: 0.667,
  ' ': 0.278,
};

/** A project whose headline is set in Arial and is too long to sit under a name on the universal image. */
function arialProject(): ArtboardState[] {
  return [board('shot', [text('h1', 'Calm mornings for the whole family', 48, { fontFamily: 'Arial' }), phone('p1')])];
}

test("a name in capitals fits its box by Arial Bold's own widths, which an average letter falls short of", () => {
  // Found reviewing the fix for issue #46: sized by one average letter,
  // "MORNINGS" was taken to be narrower than Arial sets it, broke onto a line
  // its box had no room for, and the box cut it off. Every design that sets
  // the name is held to the real widths here.
  const look = readProjectLook(arialProject(), 'MOMMY MORNINGS');
  let named = 0;
  for (const kind of KINDS) {
    for (const entry of CREATIVE_LOOKS[kind]) {
      const made = buildCreativeBoard(kind, entry.id, look, 'caps');
      const name = made.elements.find((el) => el.name === 'App name') as TextElementProps | undefined;
      if (!name) continue;
      named += 1;
      const label = `${kind}/${entry.id}`;
      assert.equal(name.fontFamily, 'Arial', label);
      const glyph = name.fontSize / 0.3;
      const tracking = (name.letterSpacing ?? 0) / 0.3;
      const lines = name.content.split('\n');
      for (const line of lines) {
        const width = [...line].reduce((sum, char) => sum + ARIAL_BOLD[char] * glyph + tracking, 0);
        // The box's own padding is 2px each side.
        assert.ok(width <= name.size.width - 4, `${label}: "${line}" is ${Math.round(width)}px in a ${name.size.width}px box`);
      }
      assert.ok(name.size.height >= lines.length * glyph * name.lineHeight! + 4, `${label}: the box holds its lines`);
      assert.ok(glyph >= minReadableGlyph(made) * 0.99, `${label}: still a size that reads`);
    }
  }
  // Wordmark, name and screen, and showcase on a header; the wordmark on search art; both universal designs.
  assert.equal(named, 6);
});

test('a name with no room on two lines takes three, at a size that still reads', () => {
  // The universal safe area is about 194 points wide on a phone. This name
  // is too long for two lines of it at a size that reads, so it takes three.
  const look = readProjectLook(arialProject(), 'Open Screenshots Generator Studio Deluxe');
  const made = buildCreativeBoard('universal', 'wordmark', look, 'three');
  const [name] = made.elements.filter((el): el is TextElementProps => el.type === 'text');
  assert.equal(name.content, 'Open Screenshots\nGenerator\nStudio Deluxe');
  assert.ok(name.fontSize / 0.3 >= minReadableGlyph(made) * 0.99);
  assert.ok(inside(name, safeAreaFor(made)!));
  // In every language the name reads the same, broken the same way.
  assert.deepEqual(checkCreativeView(made, null).filter((issue) => /^(clipped|small|safe):/.test(issue.key)), []);

  // A header is wide enough for two lines, which set the name far bigger than
  // three would in its shallow safe area.
  const header = buildCreativeBoard('header', 'wordmark', readProjectLook(arialProject(), 'Open Screenshots Generator'), 'three');
  const wide = header.elements[0] as TextElementProps;
  assert.equal(wide.content, 'Open Screenshots\nGenerator');
  assert.ok(wide.fontSize / 0.3 > minReadableGlyph(header) * 1.5, `${wide.fontSize / 0.3}`);
});

test('a name with no room at a size that reads is set whole and smaller, never cut and never broken inside a word', () => {
  // One word of forty-five letters, in a safe area that holds about thirty at 11pt.
  const look = readProjectLook(arialProject(), 'Pneumonoultramicroscopicsilicovolcanoconiosis');
  const made = buildCreativeBoard('universal', 'wordmark', look, 'long');
  const [name] = made.elements.filter((el): el is TextElementProps => el.type === 'text');
  assert.equal(name.content, 'Pneumonoultramicroscopicsilicovolcanoconiosis');
  const glyph = name.fontSize / 0.3;
  const face: Face = { fontFamily: 'Arial', fontWeight: '700', lineHeight: name.lineHeight!, tracking: -0.02 };
  // On one line, inside its box.
  assert.ok(roughWidth(name.content, face) * glyph <= name.size.width - 4);
  assert.ok(name.size.height >= glyph * name.lineHeight! + 4);
  assert.ok(inside(name, safeAreaFor(made)!));
  // Under the size that reads, by no more than half, and the check says so.
  assert.ok(glyph < minReadableGlyph(made) && glyph >= minReadableGlyph(made) * 0.5, `${glyph}`);
  const keys = checkCreativeView(made, null).map((issue) => issue.key.split(':')[0]);
  assert.ok(keys.includes('small'));
  assert.ok(!keys.includes('clipped'));

  // The headline of search art is held to the same: one word far too long for
  // its line comes out smaller, and the design still has its headline.
  const wordy = [board('shot', [text('h1', 'Pneumonoultramicroscopicsilicovolcanoconiosis explained', 48), phone('p1')])];
  const search = buildCreativeBoard('search', 'headline-phone', readProjectLook(wordy, 'Lexicon'), 'long');
  const headline = search.elements.find((el) => el.name === 'Headline') as TextElementProps;
  assert.ok(headline, 'the headline is never left out');
  const copy: Face = { fontFamily: headline.fontFamily, fontWeight: '700', lineHeight: headline.lineHeight!, tracking: -0.015 };
  assert.ok(roughWidth('Pneumonoultramicroscopicsilicovolcanoconiosis', copy) * (headline.fontSize / 0.3) <= headline.size.width - 4);
});

test('the fit never breaks a word to make it fit, and says when the smallest size is still too big', () => {
  const face: Face = { fontFamily: 'Arial', fontWeight: '700', lineHeight: 1.1, tracking: 0 };
  const box = { width: 1000, height: 600 };
  // Two words that fit a line each: as big as the box's height takes two lines.
  const two = fitGlyph('Habit Garden', box, { max: 400, min: 60, maxLines: 2, face });
  assert.equal(two.fits, true);
  assert.equal(two.lines, 2);
  assert.ok(two.glyph * 1.1 * 2 + 4 <= box.height);
  assert.ok(roughWidth('Garden', face) * two.glyph <= box.width - 4);
  // The same copy held to one line comes out smaller, and never under `min`.
  const one = fitGlyph('Habit Garden', box, { max: 400, min: 60, maxLines: 1, face });
  assert.equal(one.lines, 1);
  assert.ok(one.glyph < two.glyph && one.glyph >= 60);
  // A word wider than the box at the smallest size is not made to fit by
  // breaking it across the lines it is allowed.
  const long = fitGlyph('Supercalifragilistic', box, { max: 400, min: 120, maxLines: 4, face });
  assert.equal(long.fits, false);
  assert.ok(Math.abs(long.glyph - 120) < 0.5);
  // A size a text element can store, to one decimal of its fontSize.
  for (const fit of [two, one, long]) assert.ok(Math.abs(fit.glyph * 3 - Math.round(fit.glyph * 3)) < 1e-6);
  // Capitals are counted wider than lower case, and a CJK glyph as a full em.
  assert.ok(roughWidth('MORNINGS', face) > roughWidth('mornings', face) * 1.1);
  assert.ok(roughWidth('MORNINGS', face) >= 5.5, 'no narrower than Arial Bold sets it');
  assert.equal(roughWidth('日本語', face), 3);
});

test('copy that several languages share is fitted to the base language as well as the longest one', () => {
  // Longer by the letter, in short words.
  const german = 'Kurz und gut ist es hier wohl';
  // Shorter, with one word that needs a line to itself.
  const english = 'Internationalization rocks';
  const face: Face = { fontFamily: 'Arial', fontWeight: '700', lineHeight: 1.1, tracking: 0 };
  const box = { width: 1000, height: 420 };
  const word = roughWidth('Internationalization', face);
  const germanOnly = fitGlyph(german, box, { max: 300, min: 40, maxLines: 3, face });
  const both = fitGlyph(english, box, { max: 300, min: 40, maxLines: 3, face, others: [{ content: german, face }] });
  // Sized for the German alone, the English word is wider than its line.
  assert.ok(word * germanOnly.glyph > box.width - 4);
  assert.equal(both.fits, true);
  assert.ok(word * both.glyph <= box.width - 4, `${both.glyph}`);

  // A translation that runs long is shrunk to fit when it is drawn. The base
  // language is not, so a design has to fit the base copy as it stands.
  const project = [
    board('shot', [text('h1', english, 60), phone('p1')], {
      localization: LOCALIZATION,
      localized: { 'de-DE': { h1: { content: german, origin: 'manual' } } },
    }),
  ];
  const made = buildCreativeBoard('search', 'headline-phone', readProjectLook(project, 'Lexicon'), 'langs');
  const headline = made.elements.find((el) => el.name === 'Headline') as TextElementProps;
  assert.equal(oneLine(headline.content), english);
  assert.equal(oneLine(made.localized?.['de-DE']?.[headline.id]?.content), german);
  const set: Face = { fontFamily: headline.fontFamily, fontWeight: '700', lineHeight: headline.lineHeight!, tracking: -0.015 };
  assert.ok(roughWidth('Internationalization', set) * (headline.fontSize / 0.3) <= headline.size.width - 4);
});

test("a language's own screenshot comes into the art with its own size", () => {
  // German put in a screenshot of its own, holding its size (withLanguageMedia).
  const project = [
    board('shot', [text('h1', 'Track every habit', 60), phone('p1', { naturalScreenshotWidth: 1206, naturalScreenshotHeight: 2622 })], {
      localization: LOCALIZATION,
      localized: {
        'de-DE': {
          p1: {
            screenshotSrc: 'asset:shot-de',
            detached: ['naturalScreenshotWidth', 'naturalScreenshotHeight'],
            naturalScreenshotWidth: 1179,
            naturalScreenshotHeight: 2556,
          } as ElementLocaleOverride,
        },
      },
    }),
  ];
  const made = buildCreativeBoard('search', 'headline-phone', readProjectLook(project, 'Habits'), 'sizes');
  const frame = made.elements.find((el) => el.type === 'device') as DeviceFrameElementProps;
  assert.deepEqual([frame.screenshotSrc, frame.naturalScreenshotWidth, frame.naturalScreenshotHeight], ['asset:shot-en', 1206, 2622]);
  // Drawn in German once it is in the project, which carries the languages.
  const german = projectArtboards([{ ...made, localization: LOCALIZATION }], 'de-DE')[0].elements.find((el) => el.id === frame.id) as DeviceFrameElementProps;
  assert.deepEqual([german.screenshotSrc, german.naturalScreenshotWidth, german.naturalScreenshotHeight], ['asset:shot-de', 1179, 2556]);
});

// --- art that is already in the project ----------------------------------------------

/**
 * Search art the way the first designs laid it out: an eyebrow with the app
 * name, the headline, a line under it and the phone, all inside the safe area.
 * The user has since changed the headline, translated it, swapped the screen
 * and added a layer of their own.
 */
function firstDesignSearch(): ArtboardState {
  return board(
    'artboard_old1s_search',
    [
      text('cr-old1s-search-name', 'Habit Garden', 13.5, {
        name: 'App name',
        position: { x: 966, y: 880 },
        size: { width: 1000, height: 60 },
        color: '#C7D2FE',
        fontWeight: '600',
      }),
      text('cr-old1s-search-headline', 'Plan every habit\nyour own way', 42, {
        name: 'Headline',
        position: { x: 966, y: 960 },
        size: { width: 1100, height: 330 },
        color: '#FDE68A',
      }),
      text('cr-old1s-search-subhead', 'Streaks that forgive a day off', 17, {
        name: 'Subheadline',
        position: { x: 966, y: 1320 },
        size: { width: 1100, height: 80 },
        color: '#A5B4FC',
        fontWeight: '400',
      }),
      phone('cr-old1s-search-phone', {
        name: 'Phone',
        position: { x: 2250, y: 844 },
        size: { width: 500, height: 1060 },
        screenshotSrc: 'asset:mine',
      }),
      text('badge', 'Beta', 20, { name: 'Badge', position: { x: 3300, y: 200 }, size: { width: 300, height: 100 } }),
    ],
    {
      name: 'Winter search',
      creativeAsset: 'search',
      size: { width: 3840, height: 2560 },
      backgroundColor: '#1E1B4B',
      localization: LOCALIZATION,
      localized: {
        'de-DE': {
          'cr-old1s-search-name': { content: 'Habit Garden', origin: 'manual' },
          'cr-old1s-search-headline': { content: 'Plane jede Gewohnheit\nauf deine Art', origin: 'manual' },
          'cr-old1s-search-phone': { screenshotSrc: 'asset:mine-de' },
          badge: { content: 'Beta', origin: 'manual' },
        },
      },
    }
  );
}

test('art made before the designs were sized for an iPhone is laid out again, with its own words, screens and translations', () => {
  const old = firstDesignSearch();
  const project = [old, ...screenshotsProject()];
  // The check says what is wrong with it: type nobody can read, and screens that leave the phone bare.
  const before = checkCreativeView(old, null).map((issue) => issue.key);
  assert.ok(before.includes('small:cr-old1s-search-name'));
  assert.ok(before.includes('screens'));
  assert.equal(canRebuildCreativeBoard(old), true);

  const rebuilt = rebuildCreativeBoard(old, project, { seed: 'fresh', appName: 'Habit Garden' })!;
  const byId = (id: string) => rebuilt.elements.find((el) => el.id === id);
  const safe = safeAreaFor(rebuilt)!;

  // The artboard is still the user's: its id, its name, its ground, its size.
  assert.equal(rebuilt.id, old.id);
  assert.equal(rebuilt.name, 'Winter search');
  assert.equal(rebuilt.backgroundColor, '#1E1B4B');
  assert.deepEqual(rebuilt.size, old.size);

  // The words as they were edited, in the colours they were given, on the same layers.
  const headline = byId('cr-old1s-search-headline') as TextElementProps;
  assert.equal(oneLine(headline.content), 'Plan every habit your own way');
  assert.equal(headline.color, '#FDE68A');
  assert.ok(headline.fontSize / 0.3 > minReadableGlyph(rebuilt) * 1.5, `${headline.fontSize / 0.3}`);
  const line = byId('cr-old1s-search-subhead') as TextElementProps;
  assert.equal(oneLine(line.content), 'Streaks that forgive a day off');
  assert.equal(line.color, '#A5B4FC');
  assert.ok(line.fontSize / 0.3 >= minReadableGlyph(rebuilt) * 0.99);
  // Search art no longer repeats the app name over its headline.
  assert.equal(byId('cr-old1s-search-name'), undefined);

  // The screen the user put in, now bigger and past the edge of the safe area.
  const screen = byId('cr-old1s-search-phone') as DeviceFrameElementProps;
  assert.equal(screen.screenshotSrc, 'asset:mine');
  assert.ok(screen.position.x + screen.size.width > safe.x + safe.width);
  assert.ok(screen.size.height > 1060 * 1.4, `${screen.size.height}`);

  // Translations stay on their layers, the dropped layer's go with it, and the user's own layer is untouched.
  assert.equal(oneLine(rebuilt.localized?.['de-DE']?.['cr-old1s-search-headline']?.content), 'Plane jede Gewohnheit auf deine Art');
  assert.equal(rebuilt.localized?.['de-DE']?.['cr-old1s-search-phone']?.screenshotSrc, 'asset:mine-de');
  assert.equal(rebuilt.localized?.['de-DE']?.['cr-old1s-search-name'], undefined);
  assert.deepEqual(rebuilt.localized?.['de-DE']?.badge, { content: 'Beta', origin: 'manual' });
  assert.deepEqual(byId('badge'), old.elements[4]);
  assert.equal(rebuilt.elements[rebuilt.elements.length - 1].id, 'badge');

  // Nothing left for the check to say about the design's own layers.
  const after = checkCreativeView(rebuilt, null)
    .map((issue) => issue.key)
    .filter((key) => !key.endsWith(':badge'));
  assert.deepEqual(after, []);
  // And doing it again changes nothing.
  assert.deepEqual(rebuildCreativeBoard(rebuilt, [rebuilt, ...screenshotsProject()], { seed: 'again', appName: 'Habit Garden' }), rebuilt);
});

test('a duplicated design is rebuilt from the names of its layers, with each screen kept on its side', () => {
  const project = screenshotsProject();
  const look = readProjectLook(project, 'Habit Garden');
  const made = buildCreativeBoard('search', 'two-phones', look, 'pair');
  const sides = (from: ArtboardState) =>
    from.elements
      .filter((el): el is DeviceFrameElementProps => el.type === 'device')
      .sort((a, b) => a.position.x - b.position.x)
      .map((el) => el.screenshotSrc);
  // Duplicating an artboard gives every layer a new id, and moves the
  // translations onto the new ids.
  const renamed = new Map(made.elements.map((el, index) => [el.id, `el_copy_${index}`]));
  const copy: ArtboardState = {
    ...made,
    id: 'artboard_copy',
    elements: made.elements.map((el) => ({ ...el, id: renamed.get(el.id)! }) as ArtboardElement),
    localized: Object.fromEntries(
      Object.entries(made.localized ?? {}).map(([locale, layers]) => [
        locale,
        Object.fromEntries(Object.entries(layers).map(([id, override]) => [renamed.get(id) ?? id, override])),
      ])
    ),
  };
  assert.equal(canRebuildCreativeBoard(copy), true);
  const rebuilt = rebuildCreativeBoard(copy, [copy, ...project], { seed: 'dup', appName: 'Habit Garden' })!;
  assert.deepEqual(sides(rebuilt), sides(made));
  assert.ok(rebuilt.elements.every((el) => el.id.startsWith('cr-dup-search-')));
  assert.deepEqual(
    rebuilt.elements.map((el) => [el.name, el.position, el.size]),
    made.elements.map((el) => [el.name, el.position, el.size])
  );

  // Art no design here made has nothing to lay out again.
  const own = board('own', [text('title', 'Plan your week', 40, { name: 'Title' })], {
    creativeAsset: 'header',
    size: { width: 3840, height: 1646 },
  });
  assert.equal(canRebuildCreativeBoard(own), false);
  assert.equal(rebuildCreativeBoard(own, [own, ...project], { seed: 'x', appName: 'Habit Garden' }), null);
  assert.equal(canRebuildCreativeBoard(project[0]), false);
});

test('laying a design out again changes nothing that was right, and puts right type fitted in the wrong face', () => {
  // A long line under the name, so the designs that carry one have to make room for it.
  const wordy = screenshotsProject();
  (wordy[0].elements[0] as TextElementProps).content = 'Internationalization made wonderfully simple';
  for (const project of [screenshotsProject(), wordy]) {
    for (const name of ['Habit Garden', 'MOMMY MORNINGS', 'Open Screenshot Generator']) {
      const look = readProjectLook(project, name);
      for (const kind of KINDS) {
        for (const entry of CREATIVE_LOOKS[kind]) {
          const label = `${name}: ${kind}/${entry.id}`;
          const made = { ...buildCreativeBoard(kind, entry.id, look, 'same'), localization: LOCALIZATION };
          // Pressing Rebuild design on art that is already right is not a change.
          const again = rebuildCreativeBoard(made, [made, ...project], { seed: 'unused', appName: 'Other' })!;
          assert.deepEqual(again.elements, made.elements, label);
          assert.deepEqual(again.localized, made.localized, label);

          // What the editor does once a face that was too slow arrives: the art
          // went in with its type fitted in the fallback, here a third too big.
          const misfit: ArtboardState = {
            ...made,
            elements: made.elements.map((el) => (el.type === 'text' ? { ...el, fontSize: el.fontSize * 1.3 } : el)),
          };
          const refit = rebuildCreativeBoard(misfit, [misfit, ...project], { seed: 'unused', appName: 'Other' })!;
          assert.deepEqual(refit.elements, made.elements, label);
        }
      }
    }
  }
  // With no page there are no faces to wait for or to be on their way.
  const made = buildCreativeBoard('header', 'wordmark', readProjectLook(screenshotsProject(), 'Habit Garden'), 'late');
  assert.equal(boardFacesPending(made), null);
  assert.equal(boardFacesMissing(made), false);
});

test('search art at a smaller size Apple takes is built and rebuilt at that size', () => {
  const project = screenshotsProject();
  const look = readProjectLook(project, 'Habit Garden');
  const half = { width: 1920, height: 1280 };
  const made = buildCreativeBoard('search', 'headline-phone', look, 'half', { size: half });
  assert.deepEqual(made.size, half);
  const safe = safeAreaFor(made)!;
  const full = buildCreativeBoard('search', 'headline-phone', look, 'half');
  for (const [index, el] of made.elements.entries()) {
    if (el.type === 'text') assert.ok(inside(el, safe), `"${el.name}" inside the safe area at half size`);
    // Half the size, to the few pixels that rounding moves it. A font size is
    // stored to one decimal, so a line of type can come out a little wider.
    const { width } = full.elements[index].size;
    assert.ok(Math.abs(el.size.width * 2 - width) <= 4 + width * 0.004, `${el.name}: ${el.size.width * 2}, ${width}`);
  }
  assert.deepEqual(checkCreativeView(made, null).map((issue) => issue.key), []);
  const rebuilt = rebuildCreativeBoard(made, [made, ...project], { seed: 'x', appName: 'Habit Garden' })!;
  assert.deepEqual(rebuilt.size, half);
  assert.deepEqual(rebuilt.elements.map((el) => [el.id, el.position, el.size]), made.elements.map((el) => [el.id, el.position, el.size]));
});

test('laying a design out again never drops a screen the user put in', () => {
  const project = screenshotsProject();
  const look = readProjectLook(project, 'Habit Garden');
  const screens = (from: ArtboardState) =>
    from.elements
      .filter((el): el is DeviceFrameElementProps => el.type === 'device')
      .map((el) => `${el.screenshotSrc} ${from.localized?.['de-DE']?.[el.id]?.screenshotSrc ?? '-'}`)
      .sort();
  const rebuild = (from: ArtboardState) => rebuildCreativeBoard(from, [from, ...project], { seed: 'x', appName: 'Habit Garden' })!;
  const standing = (from: ArtboardState) =>
    from.elements
      .filter((el): el is DeviceFrameElementProps => el.type === 'device')
      .sort((a, b) => a.position.x - b.position.x)
      .map((el) => el.screenshotSrc);

  // The reported case: a Showcase of three with the left one taken out came back with one.
  const row = { ...buildCreativeBoard('header', 'showcase', look, 'row'), localization: LOCALIZATION };
  assert.equal(row.elements.filter((el) => el.type === 'device').length, 3);
  const left = row.elements.find((el): el is DeviceFrameElementProps => el.id === 'cr-row-header-phone-3')!;
  assert.equal(standing(row).indexOf(left.screenshotSrc), 0);
  const two: ArtboardState = { ...row, elements: row.elements.filter((el) => el.id !== left.id) };
  const rebuilt = rebuild(two);
  assert.deepEqual(screens(rebuilt), ['asset:shot-2 -', 'asset:shot-en asset:shot-de']);
  // The two left keep their order, and so does a screen moved to the other end.
  assert.deepEqual(standing(rebuilt), standing(two));
  assert.deepEqual(standing(rebuild(row)), standing(row));
  const moved: ArtboardState = {
    ...row,
    elements: row.elements.map((el) => (el.id === left.id ? { ...el, position: { x: row.size.width - el.size.width, y: el.position.y } } : el)),
  };
  assert.notDeepEqual(standing(moved), standing(row));
  assert.deepEqual(standing(rebuild(moved)), standing(moved));
  // Still a row, laid out again for two: side by side at one size, in the middle.
  const [first, second] = rebuilt.elements.filter((el) => el.type === 'device').sort((a, b) => a.position.x - b.position.x);
  assert.deepEqual([first.size, first.position.y], [second.size, second.position.y]);
  assert.ok(first.position.x + first.size.width < second.position.x);
  assert.ok(Math.abs((first.position.x + second.position.x + second.size.width) / 2 - rebuilt.size.width / 2) <= 1);
  const keys = checkCreativeView(rebuilt, null).map((issue) => issue.key);
  assert.ok(!keys.includes('cut') && !keys.includes('screens'), keys.join(', '));

  // Search art has room for two. A third one the user added stays as it was,
  // with its translation, and every layer keeps an id of its own.
  const pair = { ...buildCreativeBoard('search', 'two-phones', look, 'pair'), localization: LOCALIZATION };
  const phones = pair.elements.filter((el): el is DeviceFrameElementProps => el.type === 'device');
  const right = phones.reduce((a, b) => (b.position.x > a.position.x ? b : a));
  const third: DeviceFrameElementProps = { ...right, id: 'el_third', position: { x: right.position.x + 300, y: right.position.y }, screenshotSrc: 'asset:third' };
  const three: ArtboardState = {
    ...pair,
    elements: [...pair.elements, third],
    localized: {
      ...pair.localized,
      'de-DE': { ...pair.localized?.['de-DE'], el_third: { screenshotSrc: 'asset:third-de' }, 'cr-pair-search-phone-2': { screenshotSrc: 'asset:two-de' } },
    },
  };
  const kept = rebuild(three);
  assert.deepEqual(screens(kept), screens(three));
  const ids = kept.elements.map((el) => el.id);
  assert.equal(new Set(ids).size, ids.length, ids.join(', '));
});

test('laying a design out again keeps what each language has for the app name', () => {
  const project = screenshotsProject();
  const made = { ...buildCreativeBoard('header', 'wordmark', readProjectLook(project, 'Daily Notes'), 'nm'), localization: LOCALIZATION };
  const id = 'cr-nm-header-name';
  const name = made.elements.find((el) => el.id === id) as TextElementProps;
  assert.equal(name.content, 'Daily Notes');
  // The reported case: German has a name of its own, and Japanese has it
  // switched off, here in a face of its own as well. The name was typed over
  // two lines since, and set bigger than its box.
  const edited: ArtboardState = {
    ...made,
    elements: made.elements.map((el) => (el.id === id ? { ...el, content: 'Daily\nNotes', fontSize: name.fontSize * 1.3 } : el)),
    localized: {
      ...made.localized,
      'de-DE': { ...made.localized?.['de-DE'], [id]: { content: 'Tagesnotizen', origin: 'manual', sourceHash: hash32('Daily\nNotes') } },
      ja: {
        ...made.localized?.ja,
        [id]: { content: 'Daily\nNotes', origin: 'manual', hidden: true, detached: ['fontFamily'], fontFamily: 'Noto Sans JP' },
      },
    },
  };
  const rebuilt = rebuildCreativeBoard(edited, [edited, ...project], { seed: 'x', appName: 'Daily Notes' })!;
  const now = rebuilt.elements.find((el) => el.id === id) as TextElementProps;
  assert.equal(now.content, 'Daily Notes');
  const german = rebuilt.localized?.['de-DE']?.[id];
  assert.equal(german?.content, 'Tagesnotizen');
  // Still current: it was made from the name as it is.
  assert.equal(german?.sourceHash, hash32(now.content));
  const japanese = rebuilt.localized?.ja?.[id];
  assert.equal(japanese?.hidden, true);
  assert.equal(japanese?.fontFamily, 'Noto Sans JP');
  assert.equal(japanese?.content, now.content);
});

/** The issues the check finds on a board in one language, null for the base one. */
function issuesIn(made: ArtboardState, locale: string | null): string[] {
  return checkCreativeBoard([made], made.id).find((check) => check.locale === locale)!.issues.map((issue) => issue.key);
}

/** An artboard an older build duplicated: every layer has a new id, and the translations move onto the new ids. */
function duplicated(from: ArtboardState, ids = new Map(from.elements.map((el, index) => [el.id, `el_copy_${index}`]))): { copy: ArtboardState; idOf: (id: string) => string } {
  const idOf = (id: string) => ids.get(id) ?? id;
  const copy: ArtboardState = {
    ...from,
    id: 'artboard_copy',
    elements: from.elements.map((el) => ({ ...el, id: idOf(el.id) }) as ArtboardElement),
    localized: Object.fromEntries(
      Object.entries(from.localized ?? {}).map(([locale, layers]) => [
        locale,
        Object.fromEntries(Object.entries(layers).map(([id, override]) => [idOf(id), override])),
      ])
    ),
  };
  return { copy, idOf };
}

/** An artboard duplicated in the editor now: the design's layers keep their parts under a new seed (copiedLayerIds). */
const copiedNow = (from: ArtboardState) =>
  duplicated(from, copiedLayerIds(from.elements.map((el) => el.id), (index) => `el_copy_${index}`, 'copy'));

test('each language shows its own screens, and a phone with nothing in it in one language is passed over in that one only', () => {
  // The reported case: the first screenshot's phone is empty in English and
  // has a screenshot in German. The second screenshot has one in English.
  const first = board('first', [phone('p1', { screenshotSrc: '' })], {
    localization: LOCALIZATION,
    localized: {
      'de-DE': {
        p1: {
          screenshotSrc: 'asset:first-de',
          detached: ['naturalScreenshotWidth', 'naturalScreenshotHeight'],
          naturalScreenshotWidth: 1206,
          naturalScreenshotHeight: 2622,
        } as ElementLocaleOverride,
      },
    },
  });
  const second = board('second', [phone('p2', { screenshotSrc: 'asset:second' })], { localization: LOCALIZATION });
  const shown = (made: ArtboardState, locale: string | null) =>
    (locale ? projectArtboards([made], locale)[0] : made).elements
      .filter((el): el is DeviceFrameElementProps => el.type === 'device')
      .sort((a, b) => a.position.x - b.position.x)
      .map((el) => el.screenshotSrc);
  const look = readProjectLook([first, second], 'Habits');
  const single = { ...buildCreativeBoard('search', 'headline-phone', look, 'one'), localization: LOCALIZATION };
  assert.deepEqual(shown(single, null), ['asset:second']);
  assert.deepEqual(shown(single, 'de-DE'), ['asset:first-de']);
  assert.deepEqual(shown(single, 'ja'), ['asset:second']);
  const pair = { ...buildCreativeBoard('search', 'two-phones', look, 'two'), localization: LOCALIZATION };
  assert.deepEqual(shown(pair, 'de-DE').sort(), ['asset:first-de', 'asset:second']);

  // With the first screenshot alone, English has no screen of the app. It
  // shows the example screen and the check says so. German shows its own.
  const alone = { ...buildCreativeBoard('header', 'name-phone', readProjectLook([first], 'Habits'), 'alone'), localization: LOCALIZATION };
  assert.deepEqual(shown(alone, 'de-DE'), ['asset:first-de']);
  assert.ok(issuesIn(alone, null).includes('example'));
  assert.ok(!issuesIn(alone, 'de-DE').includes('example'), issuesIn(alone, 'de-DE').join(', '));

  // A stock screen from a template comes after a screenshot of the app, and
  // stands in only where there is none.
  const stock = board('stock', [phone('ps', { screenshotSrc: '/data/projects/fg-screens/fg-list-dark.png' })]);
  const mixed = buildCreativeBoard('search', 'headline-phone', readProjectLook([stock, second], 'Habits'), 'mixed');
  assert.deepEqual(shown(mixed, null), ['asset:second']);
  assert.ok(!issuesIn(mixed, null).includes('example'));
  const stockOnly = buildCreativeBoard('search', 'headline-phone', readProjectLook([stock], 'Habits'), 'stock');
  assert.deepEqual(shown(stockOnly, null), ['/data/projects/fg-screens/fg-list-dark.png']);
  assert.ok(issuesIn(stockOnly, null).includes('example'));
});

test("a language that switches its screenshots off or empties them shows no other language's, and a screenshot goes only in a frame of its shape", () => {
  const shown = (made: ArtboardState, locale: string | null) =>
    (locale ? projectArtboards([made], locale)[0] : made).elements
      .filter((el): el is DeviceFrameElementProps => el.type === 'device')
      .sort((a, b) => a.position.x - b.position.x)
      .map((el) => `${el.deviceType} ${el.screenshotSrc}`);
  const looks = [['header', 'name-phone'], ['header', 'showcase'], ['search', 'two-phones'], ['universal', 'name-phone']] as const;
  // The reported cases: the only phone switched off in German, or emptied there.
  const only = (german: ElementLocaleOverride) => [
    board('only', [phone('p1', { screenshotSrc: 'asset:en' })], { localization: LOCALIZATION, localized: { 'de-DE': { p1: german } } }),
  ];
  for (const [kind, id] of looks) {
    const off = { ...buildCreativeBoard(kind, id, readProjectLook(only({ hidden: true }), 'Habits'), 'off'), localization: LOCALIZATION };
    assert.deepEqual(shown(off, 'de-DE'), [], `${kind}/${id} switched off`);
    assert.ok(shown(off, null).length > 0 && shown(off, null).every((one) => one === 'iphone-16-pro asset:en'));
    const emptied = { ...buildCreativeBoard(kind, id, readProjectLook(only({ screenshotSrc: '' }), 'Habits'), 'empty'), localization: LOCALIZATION };
    assert.ok(shown(emptied, 'de-DE').length > 0, `${kind}/${id} emptied`);
    assert.ok(shown(emptied, 'de-DE').every((one) => one === 'iphone-16-pro '), shown(emptied, 'de-DE').join(', '));
    assert.ok(issuesIn(emptied, 'de-DE').includes('example'));
    assert.ok(!issuesIn(emptied, null).includes('example'));
  }
  // An iPhone and then an iPad. German switches the iPhone off and has a
  // screenshot of its own in the iPad, which an iPhone would cut off at both
  // sides. German shows it in iPads only.
  const tablet = phone('p2', { deviceType: 'ipad-pro-13', size: { width: 1200, height: 1600 }, screenshotSrc: 'asset:en-ipad' });
  const german = { screenshotSrc: 'asset:de-ipad', detached: ['naturalScreenshotWidth', 'naturalScreenshotHeight'], naturalScreenshotWidth: 2064, naturalScreenshotHeight: 2752 } as ElementLocaleOverride;
  const mixed = [
    board('phone', [phone('p1', { screenshotSrc: 'asset:en-phone' })], { localization: LOCALIZATION, localized: { 'de-DE': { p1: { hidden: true } } } }),
    board('tablet', [tablet], { localization: LOCALIZATION, localized: { 'de-DE': { p2: german } } }),
  ];
  for (const [kind, id] of looks) {
    const art = { ...buildCreativeBoard(kind, id, readProjectLook(mixed, 'Habits'), 'mix'), localization: LOCALIZATION };
    assert.ok(shown(art, 'de-DE').every((one) => one === 'ipad-pro-13 asset:de-ipad'), `${kind}/${id}: ${shown(art, 'de-DE').join(', ')}`);
  }
  const pair = { ...buildCreativeBoard('search', 'two-phones', readProjectLook(mixed, 'Habits'), 'pair'), localization: LOCALIZATION };
  assert.deepEqual(shown(pair, 'de-DE'), ['ipad-pro-13 asset:de-ipad']);
  assert.deepEqual(shown(pair, null).sort(), ['iphone-16-pro asset:en-phone', 'ipad-pro-13 asset:en-ipad'].sort());
  // A screenshot goes into a frame of another device of the same shape.
  const newer = [board('a', [phone('pa', { screenshotSrc: '' })], { localization: LOCALIZATION, localized: { 'de-DE': { pa: { screenshotSrc: 'asset:de-a' } } } }), board('b', [phone('pb', { deviceType: 'iphone-17-pro', screenshotSrc: 'asset:en-b' })], { localization: LOCALIZATION })];
  const single = { ...buildCreativeBoard('search', 'headline-phone', readProjectLook(newer, 'Habits'), 'one'), localization: LOCALIZATION };
  assert.deepEqual(shown(single, 'de-DE'), ['iphone-17-pro asset:de-a']);
});

test("a language's screens go into the frames of their shape among all it picked, each set as it is on its own phone, the app's own before stock", () => {
  const shown = (made: ArtboardState, locale: string | null) =>
    (locale ? projectArtboards([made], locale)[0] : made).elements
      .filter((el): el is DeviceFrameElementProps => el.type === 'device')
      .sort((a, b) => a.position.x - b.position.x)
      .map((el) => `${el.deviceType} ${el.screenshotSrc} ${JSON.stringify(el.screenshotRect)} ${el.screenshotObjectFit}`);
  const whole = JSON.stringify({ left: 0, top: 0, width: 100, height: 100 });
  const zoomed = { left: -25, top: -25, width: 150, height: 150 };

  // The reported case: an iPhone with a screenshot in German only, an iPad in
  // both languages, and an iPhone in English. English picks the iPad and then
  // the iPhone; German the first iPhone, then the iPad.
  const tabletSize = { deviceType: 'ipad-pro-13' as const, size: { width: 1200, height: 1600 } };
  const german = (src: string) => ({ screenshotSrc: src, detached: ['naturalScreenshotWidth', 'naturalScreenshotHeight'], naturalScreenshotWidth: null, naturalScreenshotHeight: null }) as unknown as ElementLocaleOverride;
  const mixed = [
    board('a', [phone('p1', { screenshotSrc: '' })], { localization: LOCALIZATION, localized: { 'de-DE': { p1: german('asset:de-phone') } } }),
    board('b', [phone('p2', { ...tabletSize, screenshotSrc: 'asset:en-tablet' })], { localization: LOCALIZATION, localized: { 'de-DE': { p2: german('asset:de-tablet') } } }),
    board('c', [phone('p3', { screenshotSrc: 'asset:en-phone' })], { localization: LOCALIZATION }),
  ];
  const pictures = (made: ArtboardState, locale: string | null) => shown(made, locale).map((one) => one.split(' ').slice(0, 2).join(' ')).sort();
  const two = { ...buildCreativeBoard('search', 'two-phones', readProjectLook(mixed, 'Habits'), 'mix'), localization: LOCALIZATION };
  assert.deepEqual(pictures(two, null), ['ipad-pro-13 asset:en-tablet', 'iphone-16-pro asset:en-phone']);
  assert.deepEqual(pictures(two, 'de-DE'), ['ipad-pro-13 asset:de-tablet', 'iphone-16-pro asset:de-phone']);
  // A row has a place for each of German's three screens. English has two,
  // and shows its iPhone twice.
  const row = { ...buildCreativeBoard('header', 'showcase', readProjectLook(mixed, 'Habits'), 'mix'), localization: LOCALIZATION };
  assert.deepEqual(pictures(row, null), ['ipad-pro-13 asset:en-tablet', 'iphone-16-pro asset:en-phone', 'iphone-16-pro asset:en-phone']);
  assert.deepEqual(pictures(row, 'de-DE'), ['ipad-pro-13 asset:de-tablet', 'iphone-16-pro asset:de-phone', 'iphone-16-pro asset:en-phone']);

  // The first iPhone's screenshot is zoomed and switched off in German, so the
  // next iPhone's stands in there, set as it is on its own phone.
  const cropped = [
    board('first', [phone('pz', { screenshotSrc: 'asset:zoomed', screenshotRect: zoomed })], { localization: LOCALIZATION, localized: { 'de-DE': { pz: { hidden: true } } } }),
    board('next', [phone('pn', { screenshotSrc: 'asset:plain' })], { localization: LOCALIZATION }),
  ];
  const single = { ...buildCreativeBoard('header', 'name-phone', readProjectLook(cropped, 'Habits'), 'crop'), localization: LOCALIZATION };
  assert.deepEqual(shown(single, null), [`iphone-16-pro asset:zoomed ${JSON.stringify(zoomed)} cover`]);
  assert.deepEqual(shown(single, 'de-DE'), [`iphone-16-pro asset:plain ${whole} cover`]);
  const pair = { ...buildCreativeBoard('search', 'two-phones', readProjectLook(cropped, 'Habits'), 'pair'), localization: LOCALIZATION };
  assert.ok(shown(pair, 'de-DE').every((one) => one === `iphone-16-pro asset:plain ${whole} cover`), shown(pair, 'de-DE').join(', '));
  // Set again for one language on its own phone, the screenshot keeps that.
  const placed = [
    board('first', [phone('pz', { screenshotSrc: 'asset:zoomed', screenshotRect: zoomed })], {
      localization: LOCALIZATION,
      localized: { 'de-DE': { pz: { screenshotSrc: 'asset:de', detached: ['screenshotRect', 'screenshotObjectFit'], screenshotRect: { left: 0, top: 0, width: 100, height: 100 }, screenshotObjectFit: 'contain' } as unknown as ElementLocaleOverride } },
    }),
  ];
  const own = { ...buildCreativeBoard('header', 'name-phone', readProjectLook(placed, 'Habits'), 'own'), localization: LOCALIZATION };
  assert.deepEqual(shown(own, 'de-DE'), [`iphone-16-pro asset:de ${whole} contain`]);
  assert.deepEqual(shown(own, null), [`iphone-16-pro asset:zoomed ${JSON.stringify(zoomed)} undefined`.replace('undefined', 'cover')]);
  // And both come through laying the design out again.
  for (const [art, project] of [[single, cropped], [own, placed]] as const) {
    const again = rebuildCreativeBoard(art, [art, ...project], { seed: 'x', appName: 'Habits' })!;
    assert.deepEqual(shown(again, 'de-DE'), shown(art, 'de-DE'));
    assert.deepEqual(shown(again, null), shown(art, null));
  }
  // With no screen in the base language, the base shows the example screen
  // set whole, and German its own the way it shows it.
  const germanOnly = [board('g', [phone('pg', { screenshotSrc: '', screenshotRect: zoomed })], { localization: LOCALIZATION, localized: { 'de-DE': { pg: german('asset:only-de') } } })];
  const example = { ...buildCreativeBoard('header', 'name-phone', readProjectLook(germanOnly, 'Habits'), 'ex'), localization: LOCALIZATION };
  assert.match(shown(example, null)[0], new RegExp(`fg-screens/\\S+ ${whole.replace(/[{}]/g, '\\$&')} cover$`));
  assert.deepEqual(shown(example, 'de-DE'), [`iphone-16-pro asset:only-de ${JSON.stringify(zoomed)} cover`]);

  // Three screenshots of the app on one artboard and two drafts that still
  // show stock screens: the app's own fill the design.
  const stock = '/data/projects/fg-screens/fg-cards-light.png';
  const fitness = [
    board('own', [phone('o1', { screenshotSrc: 'asset:o1' }), phone('o2', { screenshotSrc: 'asset:o2' }), phone('o3', { screenshotSrc: 'asset:o3' })]),
    board('draft-1', [phone('s1', { screenshotSrc: stock }), phone('s2', { screenshotSrc: stock })]),
    board('draft-2', [phone('s3', { screenshotSrc: stock }), phone('s4', { screenshotSrc: stock })]),
  ];
  const look = readProjectLook(fitness, 'Daily Fitness');
  const sources = (art: ArtboardState) => art.elements.flatMap((el) => (el.type === 'device' ? [el.screenshotSrc] : [])).sort();
  assert.deepEqual(sources(buildCreativeBoard('header', 'showcase', look, 'row')), ['asset:o1', 'asset:o2', 'asset:o3']);
  assert.deepEqual(sources(buildCreativeBoard('search', 'two-phones', look, 'two')), ['asset:o1', 'asset:o2']);
  assert.ok(!issuesIn(buildCreativeBoard('header', 'showcase', look, 'row'), null).includes('example'));
  // Stock still fills a place the app's own can't: the row stays as long.
  const fewer = [board('own', [phone('o1', { screenshotSrc: 'asset:o1' })]), ...fitness.slice(1)];
  assert.deepEqual(sources(buildCreativeBoard('header', 'showcase', readProjectLook(fewer, 'Daily Fitness'), 'few')), [stock, stock, 'asset:o1']);
});

test("a layer copied from a design and pasted is the user's, and laying the design out again keeps it where it is, with its translations", () => {
  const project = screenshotsProject();
  const made = { ...buildCreativeBoard('search', 'two-phones', readProjectLook(project, 'Daily Notes'), 'cp'), localization: LOCALIZATION };
  const name = made.elements.find((el): el is TextElementProps => el.type === 'text')!;
  const device = made.elements.find((el): el is DeviceFrameElementProps => el.type === 'device')!;
  // The reported cases: a line of the design pasted as a second one, and a
  // phone pasted small in a corner with another screen in it.
  const pasted: ArtboardState = {
    ...made,
    elements: [
      ...made.elements,
      { ...name, id: 'el_text', content: 'Read anytime', position: { x: name.position.x, y: name.position.y + name.size.height } },
      { ...device, id: 'el_phone', scale: 0.4, position: { x: 3350, y: 140 }, screenshotSrc: 'asset:keypad' },
    ],
    localized: {
      ...made.localized,
      'de-DE': {
        ...made.localized?.['de-DE'],
        el_text: { content: 'Jederzeit lesen', origin: 'manual' },
        el_phone: { screenshotSrc: 'asset:keypad-de' },
      },
    },
  };
  const rebuild = (from: ArtboardState) => rebuildCreativeBoard(from, [from, ...project], { seed: 'x', appName: 'Daily Notes' })!;
  const screens = (from: ArtboardState) =>
    from.elements
      .filter((el): el is DeviceFrameElementProps => el.type === 'device' && el.id.startsWith('cr-'))
      .map((el) => `${el.screenshotSrc} ${el.position.x} ${el.size.width}`)
      .sort();
  const keeps = (before: ArtboardState, textId: string, phoneId: string) => {
    const once = rebuild(before);
    const twice = rebuild(once);
    for (const after of [once, twice]) {
      assert.deepEqual(after.elements.find((el) => el.id === textId), before.elements.find((el) => el.id === textId));
      assert.deepEqual(after.elements.find((el) => el.id === phoneId), before.elements.find((el) => el.id === phoneId));
      assert.deepEqual(after.localized?.['de-DE']?.[textId], { content: 'Jederzeit lesen', origin: 'manual' });
      assert.deepEqual(after.localized?.['de-DE']?.[phoneId], { screenshotSrc: 'asset:keypad-de' });
      // The design's own screens stay the design's.
      assert.deepEqual(screens(after), screens(made));
    }
    assert.deepEqual(twice.elements, once.elements);
  };
  keeps(pasted, 'el_text', 'el_phone');
  // Sent to the back, a copy is still the user's: the design knows its layers by their ids.
  const copyFirst = pasted.elements.filter((el) => el.id === 'el_text');
  const behind = { ...pasted, elements: [...copyFirst, ...pasted.elements.filter((el) => el.id !== 'el_text')] };
  keeps(behind, 'el_text', 'el_phone');
  // A copy of the artboard keeps the design's parts in its ids, on top or behind.
  for (const from of [pasted, behind]) {
    const { copy, idOf } = copiedNow(from);
    keeps(copy, idOf('el_text'), idOf('el_phone'));
  }
  // One an older build copied has new ids for every layer, and two lines by
  // one name: either could be the design's, so it is not laid out again.
  const { copy } = duplicated(pasted);
  assert.equal(canRebuildCreativeBoard(copy), false);
  assert.equal(rebuildCreativeBoard(copy, [copy, ...project], { seed: 'x', appName: 'Daily Notes' }), null);
});

test("a duplicated design keeps the line under its name, and a small screen pasted on it stays the user's", () => {
  // The reported case: Name and screen, with a phone pasted at a quarter of
  // its size. On a duplicate every layer has a new id, and the small phone
  // was taken for a second screen of a Showcase, which has no line.
  const project = screenshotsProject();
  const made = { ...buildCreativeBoard('header', 'name-phone', readProjectLook(project, 'Daily Notes'), 'np'), localization: LOCALIZATION };
  const device = made.elements.find((el): el is DeviceFrameElementProps => el.type === 'device')!;
  const small = { ...device, id: 'el_small', scale: 0.25, screenshotSrc: 'asset:small', position: { x: 3300, y: 500 } };
  const pasted: ArtboardState = { ...made, elements: [...made.elements, small] };
  const words = (art: ArtboardState) => art.elements.filter((el): el is TextElementProps => el.type === 'text').map((el) => oneLine(el.content));
  assert.equal(words(made).length, 2, 'a name and the line under it');
  const { copy, idOf } = duplicated(pasted);
  for (const [from, id] of [[pasted, 'el_small'], [copy, idOf('el_small')]] as const) {
    const after = rebuildCreativeBoard(from, [from, ...project], { seed: 'x', appName: 'Daily Notes' })!;
    assert.deepEqual(words(after), words(from));
    assert.equal(lineLeftOut(from, after), false);
    const still = after.elements.find((el) => el.id === id)!;
    assert.deepEqual([still.scale, still.position], [0.25, { x: 3300, y: 500 }]);
    assert.equal(after.elements.filter((el) => el.type === 'device').length, 2);
  }
});

test("a headline or a line from search art pasted onto a header stays the user's, with its translations, with or without the name", () => {
  const project = screenshotsProject();
  const look = readProjectLook(project, 'Daily Notes');
  // The search art the words are copied from: one made from screenshots with
  // a headline short enough to leave room for a line under it, and German
  // words of its own.
  const notes = [board('notes', [text('h1', 'Write it down', 60), text('sub', 'Keep all your thoughts in one place', 30), phone('p1')], { localization: LOCALIZATION })];
  let search: ArtboardState = { ...buildCreativeBoard('search', 'headline-phone', readProjectLook(notes, 'Daily Notes'), 'src'), localization: LOCALIZATION };
  const lines = search.elements.filter((el): el is TextElementProps => el.type === 'text');
  assert.deepEqual(lines.map((el) => el.name), ['Headline', 'Subheadline']);
  for (const line of lines) search = editedIn(search, 'de-DE', line.id, { content: line.name === 'Headline' ? 'Schreib es auf' : 'Alles an einem Ort' });
  const words = (art: ArtboardState, ids: readonly string[]) =>
    ids.map((id) => [(art.elements.find((el) => el.id === id) as TextElementProps | undefined)?.content, art.localized?.['de-DE']?.[id]?.content]);
  // A Wordmark, and an older build's copy of one, each with its name and with the name taken away.
  const wordmark = { ...buildCreativeBoard('header', 'wordmark', look, 'wm'), localization: LOCALIZATION };
  const name = wordmark.elements.find((el) => el.name === 'App name')!;
  const older = duplicated(wordmark);
  const headers: [string, ArtboardState, boolean][] = [
    ['a Wordmark', wordmark, true],
    ['a Wordmark without its name', removeElements(wordmark, [name.id]), false],
    ["an older build's copy of a Wordmark", older.copy, true],
    ["an older build's copy without its name", removeElements(older.copy, [older.idOf(name.id)]), false],
  ];
  for (const [label, header, named] of headers) {
    for (const names of [['Headline'], ['Subheadline'], ['Headline', 'Subheadline']]) {
      let minted = 0;
      const picked = pickElements(search, lines.filter((el) => names.includes(el.name!)).map((el) => el.id))!;
      const { board: pasted, placedIds } = placeElements(header, picked, {
        locales: new Set(['de-DE', 'ja']),
        baseLocale: 'en-US',
        newId: () => `el_pasted_${minted++}`,
      });
      const what = `${label}, ${names.join(' and ')}`;
      const before = words(pasted, placedIds);
      assert.deepEqual(before.map(([, german]) => german), names.map((one) => (one === 'Headline' ? 'Schreib es auf' : 'Alles an einem Ort')), what);
      // The reported case: with the name gone, a pasted line was taken for
      // the design's and Rebuild dropped it, or put the name in its place.
      // With the name gone there is no design to lay out again. With it, the
      // pasted words stay as they are, in every language.
      assert.equal(canRebuildCreativeBoard(pasted), named, what);
      const after = rebuildCreativeBoard(pasted, [pasted, ...project], { seed: 'x', appName: 'Daily Notes' });
      if (!named) {
        assert.equal(after, null, what);
        continue;
      }
      assert.ok(after, what);
      assert.deepEqual(words(after, placedIds), before, what);
      assert.equal(lineLeftOut(pasted, after), false, what);
    }
  }
});

test("a copy of the artboard is laid out again as the design it shows, whatever the user pasted on it and wherever it sits in the stack", () => {
  const project = screenshotsProject();
  const rebuild = (from: ArtboardState) => rebuildCreativeBoard(from, [from, ...project], { seed: 'x', appName: 'Daily Notes' })!;
  /** The copy laid out again, which comes out as the original does, layer for layer. */
  const sameAsOriginal = (from: ArtboardState) => {
    const { copy, idOf } = copiedNow(from);
    assert.ok(canRebuildCreativeBoard(copy));
    const theirs = rebuild(copy);
    const asCopied = rebuild(from).elements.map((el) => ({ ...el, id: idOf(el.id) }));
    assert.deepEqual(theirs.elements, asCopied);
    return theirs;
  };
  const textBox = (art: ArtboardState, id: string) => boundsOf(art.elements.find((el) => el.id === id)!);

  // The reported case: a Wordmark with its name copied, set as a second line
  // under it and sent behind it.
  const wordmark = { ...buildCreativeBoard('header', 'wordmark', readProjectLook(project, 'Daily Notes'), 'wm'), localization: LOCALIZATION };
  const name = wordmark.elements.find((el): el is TextElementProps => el.type === 'text' && el.name === 'App name')!;
  const line = { ...name, id: 'el_line', content: 'Always in sync', position: { x: name.position.x, y: name.position.y + name.size.height } };
  const behind: ArtboardState = { ...wordmark, elements: [line, ...wordmark.elements] };
  const laid = sameAsOriginal(behind);
  const { idOf } = copiedNow(behind);
  const nameNow = laid.elements.find((el) => el.type === 'text' && el.name === 'App name' && el.id !== idOf('el_line'))!;
  assert.equal(sharedArea(textBox(laid, nameNow.id), textBox(laid, idOf('el_line'))), 0, 'the two lines stay apart');
  assert.deepEqual(laid.elements.find((el) => el.id === idOf('el_line'))!.position, line.position);
  // Pasted into another project, it keeps them as well.
  let minted = 0;
  const there = placeArtboard([board('there', [], { localization: LOCALIZATION })], behind, {
    newId: () => `el_there_${++minted}`,
    newSeed: () => 'there',
  }).boards[1];
  assert.deepEqual(
    there.elements.map((el) => el.id),
    behind.elements.map((el) => (el.id === 'el_line' ? 'el_there_1' : el.id.replace(/^cr-wm-/, 'cr-there-')))
  );
  const thereIds = new Map(behind.elements.map((el, index) => [el.id, there.elements[index].id]));
  assert.deepEqual(
    rebuild(there).elements,
    rebuild(behind).elements.map((el) => ({ ...el, id: thereIds.get(el.id) ?? el.id }))
  );

  // A phone pasted small on a Wordmark stays the user's, and the Wordmark one.
  const device = buildCreativeBoard('header', 'name-phone', readProjectLook(project, 'Daily Notes'), 'np').elements.find(
    (el): el is DeviceFrameElementProps => el.type === 'device'
  )!;
  const small = { ...device, id: 'el_small', scale: 0.25, position: { x: 3100, y: 500 } };
  const marked = sameAsOriginal({ ...wordmark, elements: [...wordmark.elements, small] });
  assert.deepEqual(
    marked.elements.filter((el) => el.type === 'device').map((el) => [el.scale, el.position]),
    [[0.25, { x: 3100, y: 500 }]]
  );

  // And on Name and screen, a phone pasted at half its size stays the user's,
  // and the line under the name stays.
  const withScreen = { ...buildCreativeBoard('header', 'name-phone', readProjectLook(project, 'Daily Notes'), 'np'), localization: LOCALIZATION };
  const half = { ...device, id: 'el_half', scale: 0.5, position: { x: 2900, y: 300 } };
  const from = { ...withScreen, elements: [...withScreen.elements, half] };
  const kept = sameAsOriginal(from);
  assert.equal(kept.elements.filter((el) => el.type === 'text').length, 2);
  assert.equal(lineLeftOut(copiedNow(from).copy, kept), false);
});

test('a layer over one screen of a Showcase stays over that screen when the design is laid out again', () => {
  const project = [...screenshotsProject(), board('shot-3', [phone('p3', { screenshotSrc: 'asset:shot-3' })], { localization: LOCALIZATION })];
  const row = { ...buildCreativeBoard('header', 'showcase', readProjectLook(project, 'Daily Notes'), 'row'), localization: LOCALIZATION };
  const devices = row.elements.filter((el): el is DeviceFrameElementProps => el.type === 'device');
  assert.equal(devices.length, 3);
  // The reported case: a badge between two screens in the layer list, and the
  // screens swapped round by dragging, so that their numbers no longer match
  // their places.
  const [left, , right] = [...devices].sort((a, b) => a.position.x - b.position.x);
  const swapped = row.elements.map((el) =>
    el.id === left.id ? { ...el, position: right.position } : el.id === right.id ? { ...el, position: left.position } : el
  );
  const badge: ShapeElementProps = {
    id: 'badge',
    type: 'shape',
    shapeType: 'rectangle',
    name: 'Badge',
    position: { x: 1690, y: 300 },
    size: { width: 100, height: 100 },
    rotation: 0,
    scale: 1,
    fillColor: '#FF2255',
  } as ShapeElementProps;
  const below = swapped.findIndex((el) => el.type === 'device');
  const badged: ArtboardState = { ...row, elements: [...swapped.slice(0, below + 1), badge, ...swapped.slice(below + 1)] };
  const under = badged.elements[below] as DeviceFrameElementProps;
  const rebuild = (from: ArtboardState) => rebuildCreativeBoard(from, [from, ...project], { seed: 'x', appName: 'Daily Notes' })!;
  const layerOf = (from: ArtboardState, src: string) =>
    from.elements.findIndex((el) => el.type === 'device' && (el as DeviceFrameElementProps).screenshotSrc === src);
  const stays = (before: ArtboardState, badgeId: string) => {
    const once = rebuild(before);
    const twice = rebuild(once);
    for (const after of [once, twice]) {
      const at = after.elements.findIndex((el) => el.id === badgeId);
      assert.ok(layerOf(after, under.screenshotSrc!) < at, 'the badge is still over the screen it was over');
      for (const other of devices.filter((one) => one.screenshotSrc !== under.screenshotSrc)) {
        assert.equal(layerOf(after, other.screenshotSrc!) > at, layerOf(before, other.screenshotSrc!) > below + 1);
      }
      // The screens stand where they stood.
      const standing = (from: ArtboardState) =>
        from.elements
          .filter((el): el is DeviceFrameElementProps => el.type === 'device')
          .sort((a, b) => a.position.x - b.position.x)
          .map((el) => el.screenshotSrc);
      assert.deepEqual(standing(after), standing(before));
    }
    assert.deepEqual(twice.elements, once.elements);
    return once;
  };
  const once = stays(badged, 'badge');
  // Each screen keeps its layer.
  assert.deepEqual(
    once.elements.filter((el) => el.type === 'device').map((el) => `${el.id} ${(el as DeviceFrameElementProps).screenshotSrc}`).sort(),
    devices.map((el) => `${el.id} ${el.screenshotSrc}`).sort()
  );
  // On a duplicated artboard, with new ids for every layer, too.
  const { copy, idOf } = duplicated(badged);
  stays(copy, idOf('badge'));
});

test("a layer of the user's stays where it is when the design is laid out again, in front of a screen that comes down over it", () => {
  const project = [...screenshotsProject(), board('shot-3', [phone('p3', { screenshotSrc: 'asset:shot-3' })], { localization: LOCALIZATION })];
  const row = { ...buildCreativeBoard('header', 'showcase', readProjectLook(project, 'Daily Notes'), 'row'), localization: LOCALIZATION };
  const [gone, kept, next] = row.elements
    .filter((el): el is DeviceFrameElementProps => el.type === 'device')
    .sort((a, b) => a.position.x - b.position.x);
  const shape = (id: string, box: { x: number; y: number; width: number; height: number }) =>
    ({ id, type: 'shape', shapeType: 'rectangle', name: id, position: { x: box.x, y: box.y }, size: { width: box.width, height: box.height }, rotation: 0, scale: 1, fillColor: '#FF2255' }) as ShapeElementProps;
  const screen = boundsOf(kept);
  const on = (share: number) =>
    shape(`badge-${share}`, { x: screen.x + screen.width * share - 50, y: screen.y + screen.height / 3 - 50, width: 100, height: 100 });
  // The reported cases: the left screen taken out, which lays the other two out
  // again, bigger. Badges over the first of them and under the other in the
  // layer list, one near its right edge, where the other screen moves to, and
  // German has that one 40 further right. A white card and its number in one
  // group there too, with a tab of the group's that the other screen was over
  // already. A badge near the bottom of the board on the first screen, which
  // grows past the bottom.
  const badges = [on(0.2), on(0.85), on(0.5)];
  const card = { ...shape('card', { x: screen.x + screen.width * 0.6, y: screen.y + 600, width: 200, height: 200 }), fillColor: '#FFFFFF', groupId: 'g1' };
  const number = text('number', '24', 35, { position: { x: card.position.x + 10, y: card.position.y + 20 }, size: { width: 180, height: 160 }, color: '#101010', groupId: 'g1' });
  const around = boundsOf(next);
  const tab = { ...shape('tab', { x: around.x - 30, y: card.position.y, width: 100, height: 100 }), groupId: 'g1' };
  const low = shape('low', { x: screen.x + screen.width / 2 - 50, y: row.size.height - 116, width: 100, height: 100 });
  // Off the board, where only the part of a screen that is cut off comes.
  const parked = shape('parked', { x: badges[1].position.x, y: row.size.height + 20, width: 100, height: 100 });
  const glow = shape('glow', { x: around.x - 40, y: around.y - 40, width: around.width + 80, height: around.height + 80 });
  const backdrop = shape('backdrop', { x: 0, y: 0, ...row.size });
  const others = row.elements.filter((el) => el.type !== 'device');
  const nudged = { x: badges[1].position.x + 40, y: badges[1].position.y };
  // German has the middle one where the other screen comes, and English not,
  // below the badge German nudged, so neither lies on the other.
  const across = { x: badges[1].position.x + 30, y: badges[2].position.y + 120 };
  const edited: ArtboardState = {
    ...row,
    elements: [backdrop, ...others, kept, ...badges, card, number, tab, low, parked, glow, next],
    localized: {
      ...row.localized,
      'de-DE': {
        ...row.localized?.['de-DE'],
        'badge-0.85': { position: nudged, detached: ['position'] },
        'badge-0.5': { position: across, detached: ['position'] },
      },
    },
  };
  const once = rebuildCreativeBoard(edited, [edited, ...project], { seed: 'x', appName: 'Daily Notes' })!;
  const layer = (from: ArtboardState, id: string) => from.elements.find((el) => el.id === id)!;
  assert.notDeepEqual(boundsOf(layer(once, kept.id)), screen, 'the screens are laid out again');
  assert.ok(!once.elements.some((el) => el.id === gone.id));
  for (const el of [...badges, card, number, tab, low, parked, glow, backdrop]) {
    assert.deepEqual(layer(once, el.id).position, el.position, `${el.id} stays where it was`);
  }
  assert.deepEqual(once.localized?.['de-DE']?.['badge-0.85']?.position, nudged, 'and where German has it');
  assert.deepEqual(once.localized?.['de-DE']?.['badge-0.5']?.position, across);
  const low2 = boundsOf(layer(once, 'low'));
  assert.ok(low2.y + low2.height <= once.size.height, 'the badge near the bottom is still on the board');
  // In every language, no screen is over a layer that no screen was over. The
  // other screen came down over the badge near the edge, so that went up.
  const comesOver = (art: ArtboardState, locale: string | null, id: string) => {
    const view = locale ? projectArtboards([art], locale)[0] : art;
    const at = view.elements.findIndex((el) => el.id === id);
    const box = boundsOf(view.elements[at]);
    return view.elements.filter((el) => el.type === 'device' && sharedArea(boundsOf(el), box) > 0).map((el) => [el.id, view.elements.indexOf(el) > at]);
  };
  for (const locale of [null, 'de-DE']) {
    for (const id of [...badges.map((el) => el.id), 'card', 'number', 'low']) {
      assert.ok(!comesOver(once, locale, id).some(([, over]) => over), `no screen covers ${id} in ${locale ?? 'English'}`);
    }
    assert.ok(comesOver(once, locale, 'badge-0.85').some(([id]) => id === next.id), `the other screen is where the badge is, in ${locale ?? 'English'}`);
  }
  assert.ok(!comesOver(once, null, 'badge-0.5').some(([id]) => id === next.id), 'in English the middle badge is clear of the other screen');
  assert.ok(comesOver(once, 'de-DE', 'badge-0.5').some(([id]) => id === next.id), 'and in German it is not');
  // The card, its number and the tab of their group go up together, in the
  // order they were in, the tab though the other screen was over it already.
  // A glow tucked behind a screen stays where it was in the stack, and so
  // does a layer that only the part of a screen off the board comes over.
  const order = once.elements.map((el) => el.id);
  assert.equal(order.indexOf('number'), order.indexOf('card') + 1);
  assert.equal(order.indexOf('tab'), order.indexOf('number') + 1);
  assert.ok(order.indexOf('tab') > order.indexOf(next.id));
  assert.equal(order.indexOf('glow'), order.indexOf('parked') + 1);
  assert.equal(order.indexOf('glow') + 1, order.indexOf(next.id));
  // A backdrop under the whole design stays under it.
  assert.equal(order[0], 'backdrop');
  // Where German switches the other screen off, nothing of it comes over the
  // badge that only German has there.
  const off: ArtboardState = {
    ...edited,
    localized: { ...edited.localized, 'de-DE': { ...edited.localized?.['de-DE'], [next.id]: { hidden: true } } },
  };
  const offOnce = rebuildCreativeBoard(off, [off, ...project], { seed: 'x', appName: 'Daily Notes' })!;
  const offOrder = offOnce.elements.map((el) => el.id);
  assert.ok(offOrder.indexOf('badge-0.5') < offOrder.indexOf(next.id), 'the badge German has there stays where it was in the stack');
  assert.ok(offOrder.indexOf('badge-0.85') > offOrder.indexOf(next.id));
  // Laid out again, nothing moves.
  const twice = rebuildCreativeBoard(once, [once, ...project], { seed: 'x', appName: 'Daily Notes' })!;
  assert.deepEqual(twice.elements, once.elements);
  assert.deepEqual(twice.localized, once.localized);
});

test("layers brought in front of a screen keep the order they were in, and what lies on one goes up with it", () => {
  const project = [...screenshotsProject(), board('shot-3', [phone('p3', { screenshotSrc: 'asset:shot-3' })], { localization: LOCALIZATION })];
  const row = { ...buildCreativeBoard('header', 'showcase', readProjectLook(project, 'Daily Notes'), 'row'), localization: LOCALIZATION };
  const [, kept, next] = row.elements
    .filter((el): el is DeviceFrameElementProps => el.type === 'device')
    .sort((a, b) => a.position.x - b.position.x);
  const others = row.elements.filter((el) => el.type !== 'device');
  const rebuild = (from: ArtboardState) => rebuildCreativeBoard(from, [from, ...project], { seed: 'x', appName: 'Daily Notes' })!;
  // Where the other screen lands when the left one is taken out.
  const lands = boundsOf(rebuild({ ...row, elements: [...others, kept, next] }).elements.find((el) => el.id === next.id)!);
  const before = boundsOf(next);
  const shape = (id: string, x: number, y: number, width: number, height: number) =>
    ({ id, type: 'shape', shapeType: 'rectangle', name: id, position: { x, y }, size: { width, height }, rotation: 0, scale: 1, fillColor: '#FFFFFF' }) as ShapeElementProps;
  // A white pill that the other screen comes over, and its number on the
  // part of it that stays clear, not grouped with it. A badge of its own
  // that the screen comes over too, between them in the stack.
  const pill = shape('pill', lands.x - 150, 900, 200, 110);
  const number = text('number', '24', 30, { position: { x: pill.position.x + 10, y: 910 }, size: { width: 60, height: 90 }, color: '#101010' });
  const badge = shape('badge', lands.x + 20, 1200, 100, 100);
  // A shadow under the pill, which the screen doesn't reach.
  const shadow = shape('shadow', pill.position.x - 20, 890, 120, 130);
  for (const el of [pill, number, badge, shadow]) assert.equal(sharedArea(boundsOf(el), before), 0, `${el.id} is clear of the screen before`);
  assert.ok(sharedArea(boundsOf(pill), lands) > 0 && sharedArea(boundsOf(badge), lands) > 0, 'the screen comes over the pill and the badge');
  assert.equal(sharedArea(boundsOf(number), lands) + sharedArea(boundsOf(shadow), lands), 0, 'and not over the number or the shadow');
  const once = rebuild({ ...row, elements: [...others, kept, shadow, pill, badge, number, next] });
  const order = once.elements.map((el) => el.id);
  assert.ok(order.indexOf(next.id) < order.indexOf('pill'), 'the pill goes up');
  assert.ok(order.indexOf('pill') < order.indexOf('badge') && order.indexOf('badge') < order.indexOf('number'), order.join(', '));
  assert.ok(order.indexOf('shadow') < order.indexOf(next.id), 'what lies under the pill stays where it was');
  for (const el of [pill, number, badge, shadow]) assert.deepEqual(once.elements.find((one) => one.id === el.id)!.position, el.position);
  // A group across both screens, under both of them in the stack: a pointer
  // the other screen comes over, and its label, which the first one does.
  const keptLands = boundsOf(rebuild({ ...row, elements: [...others, kept, next] }).elements.find((el) => el.id === kept.id)!);
  const keptBefore = boundsOf(kept);
  const pointer = { ...shape('pointer', keptBefore.x + keptBefore.width + 20, 1000, 100, 100), groupId: 'g2' };
  const label = { ...shape('label', keptBefore.x - 200, 1000, 100, 100), groupId: 'g2' };
  for (const el of [pointer, label]) assert.equal(sharedArea(boundsOf(el), before) + sharedArea(boundsOf(el), keptBefore), 0, `${el.id} is clear of both before`);
  assert.ok(sharedArea(boundsOf(pointer), lands) > 0 && sharedArea(boundsOf(pointer), keptLands) === 0);
  assert.ok(sharedArea(boundsOf(label), keptLands) > 0 && sharedArea(boundsOf(label), lands) === 0);
  const spread = rebuild({ ...row, elements: [...others, pointer, label, kept, next] }).elements.map((el) => el.id);
  assert.deepEqual(spread.slice(-3), [next.id, 'pointer', 'label'], spread.join(', '));
  // A group the screen comes over only part of, its other layer apart from
  // it, goes up whole, as the Layers list shows it.
  const tag = { ...shape('tag', lands.x + 76, 1450, 100, 100), groupId: 'g3' };
  const caption = { ...shape('caption', lands.x - 300, 1450, 100, 100), groupId: 'g3' };
  assert.ok(sharedArea(boundsOf(tag), lands) > 0 && sharedArea(boundsOf(tag), before) === 0);
  assert.equal(sharedArea(boundsOf(caption), lands) + sharedArea(boundsOf(caption), boundsOf(tag)), 0);
  const whole = rebuild({ ...row, elements: [...others, kept, tag, caption, next] }).elements.map((el) => el.id);
  assert.deepEqual(whole.slice(-3), [next.id, 'tag', 'caption'], whole.join(', '));
  // The design's own layers keep their order.
  const design = (art: ArtboardState) => art.elements.map((el) => el.id).filter((id) => id.startsWith('cr-'));
  assert.deepEqual(design(once), design(rebuild({ ...row, elements: [...others, kept, next] })));
  assert.deepEqual(rebuild(once).elements, once.elements);
});

test('a number in a box that reached under a screen with no words there goes up with its badge', () => {
  const project = [...screenshotsProject(), board('shot-3', [phone('p3', { screenshotSrc: 'asset:shot-3' })], { localization: LOCALIZATION })];
  const row = { ...buildCreativeBoard('header', 'showcase', readProjectLook(project, 'Daily Notes'), 'row'), localization: LOCALIZATION };
  const [, kept, next] = row.elements
    .filter((el): el is DeviceFrameElementProps => el.type === 'device')
    .sort((a, b) => a.position.x - b.position.x);
  const others = row.elements.filter((el) => el.type !== 'device');
  const rebuild = (from: ArtboardState) => rebuildCreativeBoard(from, [from, ...project], { seed: 'x', appName: 'Daily Notes' })!;
  // The reported case, with the left screen taken out: a white pill and its
  // number, between the two screens in the stack. The pill ends 12 short of
  // the other screen, and the number's box 2 under it, where it has no digits.
  const edge = boundsOf(next).x;
  const pill = { id: 'pill', type: 'shape', shapeType: 'rectangle', name: 'pill', position: { x: edge - 242, y: 860 }, size: { width: 230, height: 180 }, rotation: 0, scale: 1, fillColor: '#FFFFFF' } as ShapeElementProps;
  const number = text('number', '24', 35, { position: { x: edge - 252, y: 880 }, size: { width: 254, height: 140 }, color: '#101010', textAlign: 'center', fontFamily: 'Arial' });
  assert.ok(sharedArea(boundsOf(number), boundsOf(next)) > 0 && sharedArea(boundsOf(pill), boundsOf(next)) === 0);
  const stacked = (one: ShapeElementProps, two: TextElementProps) => ({ ...row, elements: [...others, kept, one, two, next] });
  for (const [label, grouped] of [['grouped', true], ['lying on it', false]] as const) {
    const badge = grouped ? { ...pill, groupId: 'g1' } : pill;
    const digits = grouped ? { ...number, groupId: 'g1' } : number;
    const once = rebuild(stacked(badge, digits));
    const lands = boundsOf(once.elements.find((el) => el.id === next.id)!);
    assert.ok(sharedArea(boundsOf(pill), lands) > 0, 'the other screen comes down over the pill');
    for (const art of [once, rebuild(once)]) {
      const order = art.elements.map((el) => el.id);
      assert.ok(order.indexOf(next.id) < order.indexOf('pill'), `${label}: the pill goes up`);
      assert.equal(order.indexOf('number'), order.indexOf('pill') + 1, `${label}: and its number with it, on top of it`);
    }
  }
});

test("a language's own face, style and size for the name come through laying the design out again, and the name still shows whole", () => {
  // The reported case: German has the name on two lines in Arial italic, set
  // smaller than English so that it fits.
  const name = text('cr-go-header-name', 'Go', 101, {
    name: 'App name',
    fontFamily: 'Bricolage Grotesque',
    position: { x: 1196, y: 620 },
    size: { width: 1448, height: 408 },
  });
  const languages: ProjectLocalization = { baseLocale: 'en-US', locales: [{ code: 'de-DE' }] };
  const header = (german: ElementLocaleOverride): ArtboardState =>
    board('artboard_go', [name], {
      creativeAsset: 'header',
      size: { width: 3840, height: 1646 },
      backgroundColor: '#182C5D',
      localization: languages,
      localized: { 'de-DE': { [name.id]: german } },
    });
  const shot = board('s', [], { backgroundColor: '#182C5D', localization: languages });
  const own = { content: 'Mein\nTagebuch', origin: 'manual', fontFamily: 'Arial', fontStyle: 'italic' } as const;
  for (const german of [
    { ...own, detached: ['fontSize', 'fontFamily', 'fontStyle'], fontSize: 45 },
    { ...own, detached: ['fontFamily', 'fontStyle'] },
  ] as ElementLocaleOverride[]) {
    const before = header(german);
    const after = rebuildCreativeBoard(before, [before, shot], { seed: 'x', appName: 'Go' })!;
    const now = after.elements.find((el): el is TextElementProps => el.type === 'text' && el.name === 'App name')!;
    const shown = projectArtboards([after], 'de-DE')[0].elements.find((el) => el.id === now.id) as TextElementProps;
    assert.deepEqual([shown.content, shown.fontFamily, shown.fontStyle], ['Mein\nTagebuch', 'Arial', 'italic']);
    if (german.fontSize) assert.ok(shown.fontSize <= Math.floor(((45 * now.fontSize) / 101) * 10) / 10, `${shown.fontSize}`);
    assert.ok(shown.fontSize < now.fontSize, `${shown.fontSize} against ${now.fontSize}`);
    assert.deepEqual(
      issuesIn(after, 'de-DE').filter((key) => key.startsWith('clipped:') || key.startsWith('long:')),
      [],
      `German at ${shown.fontSize}`
    );
  }
  // The name itself in German, set smaller there in a face of its own, and a
  // size that is all German has for it: the size is German's either way.
  for (const german of [
    { content: 'Go', origin: 'manual', sourceHash: hash32('Go'), fontFamily: 'Arial', fontStyle: 'italic', fontSize: 45, detached: ['fontFamily', 'fontSize', 'fontStyle'] },
    { fontSize: 45, detached: ['fontSize'] },
  ] as ElementLocaleOverride[]) {
    const before = header(german);
    const after = rebuildCreativeBoard(before, [before, shot], { seed: 'x', appName: 'Go' })!;
    const now = after.elements.find((el): el is TextElementProps => el.type === 'text' && el.name === 'App name')!;
    const shown = projectArtboards([after], 'de-DE')[0].elements.find((el) => el.id === now.id) as TextElementProps;
    assert.equal(shown.content, 'Go');
    assert.equal(shown.fontSize, Math.floor(((45 * now.fontSize) / 101) * 10) / 10, JSON.stringify(after.localized?.['de-DE']?.[now.id]));
    if (german.detached?.includes('fontStyle')) assert.deepEqual([shown.fontFamily, shown.fontStyle], ['Arial', 'italic']);
  }
});

test('a translation that is the name itself follows a new name, and a translation of the old name says it needs a look', () => {
  const project = screenshotsProject();
  const made = { ...buildCreativeBoard('header', 'wordmark', readProjectLook(project, 'Notes'), 'rn'), localization: LOCALIZATION };
  const id = made.elements.find((el) => el.type === 'text' && el.name === 'App name')!.id;
  // The design keeps the name as it is in every language, and English is renamed since.
  assert.deepEqual([made.localized?.['de-DE']?.[id]?.content, made.localized?.ja?.[id]?.content], ['Notes', 'Notes']);
  const renamed: ArtboardState = { ...made, elements: made.elements.map((el) => (el.id === id ? { ...el, content: 'Memo' } : el)) };
  const after = rebuildCreativeBoard(renamed, [renamed, ...project], { seed: 'x', appName: 'Notes' })!;
  for (const locale of ['de-DE', 'ja']) {
    assert.deepEqual([after.localized?.[locale]?.[id]?.content, after.localized?.[locale]?.[id]?.sourceHash], ['Memo', hash32('Memo')]);
  }
  // German translated the old name. That stays, still made from the old one.
  const translated: ArtboardState = {
    ...renamed,
    localized: { ...renamed.localized, 'de-DE': { [id]: { content: 'Notizen', origin: 'manual', sourceHash: hash32('Notes') } } },
  };
  const kept = rebuildCreativeBoard(translated, [translated, ...project], { seed: 'x', appName: 'Notes' })!;
  assert.deepEqual([kept.localized?.['de-DE']?.[id]?.content, kept.localized?.['de-DE']?.[id]?.sourceHash], ['Notizen', hash32('Notes')]);
  assert.equal(kept.localized?.ja?.[id]?.content, 'Memo');
});

/** An edit made in the editor while showing one language, the way "This language only" writes it. */
function editedIn(art: ArtboardState, locale: string, id: string, ...edits: Partial<TextElementProps>[]): ArtboardState {
  return edits.reduce((now, edit) => {
    const view = projectArtboards([now], locale)[0];
    const changed = { ...view, elements: view.elements.map((el) => (el.id === id ? ({ ...el, ...edit } as ArtboardElement) : el)) };
    return unprojectArtboards([now], locale, [changed], { autoDetach: true })[0];
  }, art);
}

test('a new size or face for one language leaves its words made from the old name, so they follow a new one', () => {
  const english = board('en', [], { localization: LOCALIZATION });
  const made = { ...buildCreativeBoard('header', 'wordmark', readProjectLook([english], 'Go'), 'go'), localization: LOCALIZATION };
  const id = made.elements.find((el) => el.type === 'text' && el.name === 'App name')!.id;
  const styled = editedIn(made, 'de-DE', id, { fontSize: 45 }, { fontFamily: 'Arial' });
  const renamed: ArtboardState = { ...styled, elements: styled.elements.map((el) => (el.id === id ? { ...el, content: 'Memo' } : el)) };
  // The reported case: German set smaller again after the rename. Its words
  // were made from "Go", and the new size does not change that.
  for (const edit of [{ fontSize: 43 }, { fontFamily: 'Helvetica' }]) {
    const touched = editedIn(renamed, 'de-DE', id, edit);
    const german = touched.localized?.['de-DE']?.[id];
    assert.deepEqual([german?.content, german?.sourceHash], ['Go', hash32('Go')], JSON.stringify(edit));
    assert.ok(isStaleOverride(touched.elements.find((el) => el.id === id)!, german!), JSON.stringify(edit));
    const after = rebuildCreativeBoard(touched, [touched, english], { seed: 'x', appName: 'Memo' })!;
    for (const locale of ['de-DE', 'ja']) {
      const shown = projectArtboards([after], locale)[0].elements.find((el) => el.id === id) as TextElementProps;
      assert.equal(shown.content, 'Memo', `${locale} after ${JSON.stringify(edit)}`);
      assert.equal(isStaleOverride(after.elements.find((el) => el.id === id)!, after.localized![locale][id]), false);
    }
    const kept = projectArtboards([after], 'de-DE')[0].elements.find((el) => el.id === id) as TextElementProps;
    assert.equal(kept.fontFamily, 'fontFamily' in edit ? 'Helvetica' : 'Arial');
  }
  // Words German writes now are made from the name as it is now.
  const translated = editedIn(renamed, 'de-DE', id, { content: 'Notiz' }).localized?.['de-DE']?.[id];
  assert.deepEqual([translated?.content, translated?.sourceHash], ['Notiz', hash32('Memo')]);
  // Without words of its own, German's mark is about the face it picked.
  const named = renamed.elements.find((el) => el.id === id) as TextElementProps;
  const cleared = editedIn(renamed, 'de-DE', id, { content: '' }).localized?.['de-DE']?.[id];
  assert.deepEqual([cleared?.content, cleared?.fontFamily, cleared?.sourceHash], [undefined, 'Arial', hash32(named.fontFamily)]);
});

test('the name keeps what it was made from when the artboard moves to a project with another base language, so it follows a new name', () => {
  const english = board('en', [], { localization: LOCALIZATION });
  const made = { ...buildCreativeBoard('header', 'wordmark', readProjectLook([english], 'Go'), 'go'), localization: LOCALIZATION };
  const german: ProjectLocalization = { baseLocale: 'de-DE', locales: [{ code: 'en-US' }, { code: 'ja' }] };
  const target = board('de', [], { localization: german });
  const pasted = placeArtboard([target], made, {}).boards.at(-1)!;
  const id = pasted.elements.find((el) => el.type === 'text' && el.name === 'App name')!.id;
  for (const locale of ['en-US', 'ja']) {
    assert.deepEqual([pasted.localized?.[locale]?.[id]?.content, pasted.localized?.[locale]?.[id]?.sourceHash], ['Go', hash32('Go')], locale);
  }
  const renamed: ArtboardState = { ...pasted, elements: pasted.elements.map((el) => (el.id === id ? { ...el, content: 'Memo' } : el)) };
  const after = rebuildCreativeBoard(renamed, [renamed, target], { seed: 'x', appName: 'Memo' })!;
  for (const locale of ['de-DE', 'en-US', 'ja']) {
    const shown = projectArtboards([after], locale)[0].elements.find((el) => el.id === id) as TextElementProps;
    assert.equal(shown.content, 'Memo', locale);
  }
  // A name of its own that nothing says was made from the name stays, and is
  // not said to be up to date.
  const unknown: ArtboardState = {
    ...renamed,
    localized: { ...renamed.localized, ja: { [id]: { content: 'ゴー', origin: 'manual' } } },
  };
  const kept = rebuildCreativeBoard(unknown, [unknown, target], { seed: 'x', appName: 'Memo' })!;
  assert.deepEqual([kept.localized?.ja?.[id]?.content, kept.localized?.ja?.[id]?.sourceHash], ['ゴー', undefined]);
});

test("an outline every language shares and a language's own size come through laying the design out again, shown or switched off", () => {
  const project = screenshotsProject();
  const made = { ...buildCreativeBoard('header', 'wordmark', readProjectLook(project, 'Daily Notes'), 'ol'), localization: LOCALIZATION };
  const id = made.elements.find((el) => el.type === 'text' && el.name === 'App name')!.id;
  const named = made.elements.find((el) => el.id === id) as TextElementProps;
  const ground = made.backgroundType === 'gradient' ? made.backgroundGradient!.color1 : made.backgroundColor;
  const faintIn = (art: ArtboardState) => issuesIn(art, 'de-DE').filter((key) => key.startsWith('faint:'));
  // The reported case: an outline on the name in every language, and a
  // German fill that reads only with it.
  const shared: ArtboardState = {
    ...made,
    elements: made.elements.map((el) => (el.id === id ? { ...el, outlineColor: named.color, outlineWidth: 6 } : el)),
  };
  for (const own of [
    { detached: ['color'], color: ground },
    { detached: ['color', 'outlineColor'], color: ground, outlineColor: '#FDE68A' },
  ] as ElementLocaleOverride[]) {
    const before: ArtboardState = {
      ...shared,
      localized: { ...shared.localized, 'de-DE': { [id]: { ...shared.localized?.['de-DE']?.[id], ...own } } },
    };
    assert.deepEqual(faintIn(before), []);
    const after = rebuildCreativeBoard(before, [before, ...project], { seed: 'x', appName: 'Daily Notes' })!;
    const name = after.elements.find((el) => el.id === id) as TextElementProps;
    assert.deepEqual([name.outlineColor, name.outlineWidth], [named.color, 6]);
    const german = after.localized?.['de-DE']?.[id] as unknown as Record<string, unknown>;
    assert.deepEqual([german.color, german.outlineColor], [ground, (own as Record<string, unknown>).outlineColor]);
    assert.deepEqual(faintIn(after), []);
  }
  // The same fill in every language keeps its colour too.
  const filled: ArtboardState = { ...shared, elements: shared.elements.map((el) => (el.id === id ? { ...el, color: ground } : el)) };
  assert.deepEqual(faintIn(filled), []);
  const filledAfter = rebuildCreativeBoard(filled, [filled, ...project], { seed: 'x', appName: 'Daily Notes' })!;
  const fill = filledAfter.elements.find((el) => el.id === id) as TextElementProps;
  assert.deepEqual([fill.color, fill.outlineColor, fill.outlineWidth], [ground, named.color, 6]);
  assert.deepEqual(faintIn(filledAfter), []);
  // A size German picked for the name, the headline or the line under it, with
  // words of its own or none, and on show or switched off.
  const lines = (art: ArtboardState) =>
    art.elements.filter((el): el is TextElementProps => el.type === 'text' && ['App name', 'Headline', 'Subheadline'].includes(el.name ?? ''));
  for (const [kind, design] of [['search', 'headline-phone'], ['search', 'two-phones'], ['header', 'name-phone']] as const) {
    const art = { ...buildCreativeBoard(kind, design, readProjectLook(project, 'Daily Notes'), 'sz'), localization: LOCALIZATION };
    assert.ok(lines(art).some((el) => el.name !== 'App name'), design);
    for (const line of lines(art)) {
      const small = Math.round(line.fontSize * 0.7);
      for (const [what, edits] of [
        ['own words', [{ content: 'Liebe' }, { fontFamily: 'Arial' }, { fontSize: small }, { fontStyle: 'italic' }]],
        ['size only', [{ fontSize: small }]],
      ] as const) {
        const edited = editedIn(art, 'de-DE', line.id, ...edits);
        for (const hidden of [false, true]) {
          const own = edited.localized?.['de-DE']?.[line.id];
          const before: ArtboardState = hidden
            ? { ...edited, localized: { ...edited.localized, 'de-DE': { ...edited.localized?.['de-DE'], [line.id]: { ...own, hidden: true } } } }
            : edited;
          const after = rebuildCreativeBoard(before, [before, ...project], { seed: 'x', appName: 'Daily Notes' })!;
          const now = after.elements.find((el): el is TextElementProps => el.type === 'text' && el.name === line.name)!;
          const german = after.localized?.['de-DE']?.[now.id];
          const label = `${design} ${line.name} ${what}${hidden ? ' switched off' : ''}`;
          assert.equal(german?.hidden, hidden || undefined, label);
          assert.ok(german?.detached?.includes('fontSize'), label);
          assert.equal(german?.fontSize, Math.floor(((small * now.fontSize) / line.fontSize) * 10) / 10, label);
          if (what === 'own words') {
            const type = german as unknown as Record<string, unknown>;
            assert.deepEqual([type.content, type.fontFamily, type.fontStyle], ['Liebe', 'Arial', 'italic'], label);
          }
        }
      }
    }
  }
});

test("a colour a language picked for the design's type gives way where it can't be read on the ground, and one that reads stays", () => {
  const project = screenshotsProject();
  const made = { ...buildCreativeBoard('header', 'wordmark', readProjectLook(project, 'Daily Notes'), 'lc'), localization: LOCALIZATION };
  const id = made.elements.find((el) => el.type === 'text' && el.name === 'App name')!.id;
  const ground = made.backgroundType === 'gradient' ? made.backgroundGradient!.color1 : made.backgroundColor;
  const tinted = (color: string): ArtboardState => ({
    ...made,
    localized: { ...made.localized, 'de-DE': { [id]: { content: 'Tagesnotizen', origin: 'manual', detached: ['color'], color } } },
  });
  // The reported case: German has its own colour, the same as the ground.
  const faint = tinted(ground);
  assert.ok(issuesIn(faint, 'de-DE').includes(`faint:${id}`));
  const after = rebuildCreativeBoard(faint, [faint, ...project], { seed: 'x', appName: 'Daily Notes' })!;
  const german = after.localized?.['de-DE']?.[id];
  assert.equal(german?.content, 'Tagesnotizen');
  assert.equal(german?.color, undefined);
  assert.ok(!german?.detached?.includes('color'));
  const faintIn = (art: ArtboardState) => issuesIn(art, 'de-DE').filter((key) => key.startsWith('faint:'));
  assert.deepEqual(faintIn(after), []);
  // A colour of its own that reads is the language's to keep.
  const gold = tinted('#FDE68A');
  assert.deepEqual(faintIn(gold), []);
  const goldAfter = rebuildCreativeBoard(gold, [gold, ...project], { seed: 'x', appName: 'Daily Notes' })!;
  assert.equal(goldAfter.localized?.['de-DE']?.[id]?.color, '#FDE68A');
  // So is one that an outline of the language's own makes read, judged the
  // way the check judges it. The reported case: white with a dark outline.
  const line = (made.elements.find((el) => el.id === id) as TextElementProps).color;
  const outlined: ArtboardState = {
    ...made,
    localized: {
      ...made.localized,
      'de-DE': {
        [id]: { content: 'Tagesnotizen', origin: 'manual', detached: ['color', 'outlineColor', 'outlineWidth'], color: ground, outlineColor: line, outlineWidth: 6 } as ElementLocaleOverride,
      },
    },
  };
  assert.deepEqual(faintIn(outlined), []);
  const outlinedAfter = rebuildCreativeBoard(outlined, [outlined, ...project], { seed: 'x', appName: 'Daily Notes' })!;
  const kept = outlinedAfter.localized?.['de-DE']?.[id] as unknown as Record<string, unknown> | undefined;
  assert.deepEqual([kept?.color, kept?.outlineColor], [ground, line]);
  assert.deepEqual(faintIn(outlinedAfter), []);
  // A colour that only fades where German takes away the card behind it fades
  // in the line's own colour too, so German takes one that reads there.
  const card = { id: 'card', type: 'shape', shapeType: 'rectangle', name: 'Card', rotation: 0, scale: 1, fillColor: ground === '#FFFFFF' ? '#111111' : '#FFFFFF' } as ShapeElementProps;
  const named = made.elements.find((el) => el.id === id) as TextElementProps;
  const behind: ArtboardState = {
    ...made,
    elements: [{ ...card, position: { ...named.position }, size: { ...named.size } }, ...made.elements.map((el) => (el.id === id ? { ...el, color: ground } : el))],
    localized: { ...made.localized, 'de-DE': { [id]: { content: 'Tagesnotizen', origin: 'manual', detached: ['color'], color: ground }, card: { hidden: true } } },
  };
  assert.deepEqual(faintIn(behind), [`faint:${id}`]);
  const behindAfter = rebuildCreativeBoard(behind, [behind, ...project], { seed: 'x', appName: 'Daily Notes' })!;
  assert.ok(['#000000', '#FFFFFF'].includes(behindAfter.localized?.['de-DE']?.[id]?.color ?? ''));
  assert.deepEqual(faintIn(behindAfter), []);
  // The line's own white on the white card can't be read in the base either.
  // Rebuild makes it read on the card there (colorsForGround judges the card
  // under the words), so German, where the card is hidden, keeps that white
  // as a colour of its own.
  const own: ArtboardState = { ...behind, elements: behind.elements.map((el) => (el.id === id ? { ...el, color: line } : el)) };
  assert.deepEqual(faintIn(own), [`faint:${id}`]);
  const ownAfter = rebuildCreativeBoard(own, [own, ...project], { seed: 'x', appName: 'Daily Notes' })!;
  assert.deepEqual(issuesIn(ownAfter, null).filter((key) => key.startsWith('faint:')), []);
  assert.equal(ownAfter.localized?.['de-DE']?.[id]?.color, line);
  assert.deepEqual(faintIn(ownAfter), []);
  // Where the line's own colour reads on its card and without it, German's
  // gives way to it: the card is not under the line in German.
  const dark: ArtboardState = { ...own, elements: own.elements.map((el) => (el.id === 'card' ? { ...el, fillColor: '#111111' } : el)) };
  assert.deepEqual(faintIn(dark), [`faint:${id}`]);
  const darkAfter = rebuildCreativeBoard(dark, [dark, ...project], { seed: 'x', appName: 'Daily Notes' })!;
  assert.equal(darkAfter.localized?.['de-DE']?.[id]?.color, undefined);
  assert.deepEqual(faintIn(darkAfter), []);
});

test('type is coloured for the ground under each line, and a see-through end of a gradient is white under it', () => {
  const keys = (art: ArtboardState) => checkCreativeView(art, null).map((issue) => issue.key);
  const faint = (art: ArtboardState) => keys(art).filter((key) => key.startsWith('faint:'));
  // The near white of Darzi's type.
  const on = (gradient: { color1: string; color2: string; angle: number }) => {
    const project = screenshotsProject();
    project[0].backgroundGradient = gradient;
    for (const el of project[0].elements) if (el.type === 'text') el.color = '#F4F5F7';
    return { project, look: readProjectLook(project, 'Daily Notes') };
  };

  // The reported case: pale blue that fades to nothing kept the white of the
  // screenshots' type, and the check passed it.
  const pale = { color1: '#E8F4FF', color2: 'transparent', angle: 180 };
  const white = board('w', [text('t', 'Plan your week', 45, { position: { x: 1300, y: 700 }, size: { width: 1200, height: 220 } })], {
    creativeAsset: 'header',
    size: { width: 3840, height: 1646 },
    backgroundType: 'gradient',
    backgroundGradient: pale,
  });
  assert.deepEqual(faint(white), ['faint:t']);
  for (const kind of KINDS) {
    for (const entry of CREATIVE_LOOKS[kind]) {
      const art = buildCreativeBoard(kind, entry.id, on(pale).look, 'pale');
      assert.deepEqual(faint(art), [], `${kind}/${entry.id}`);
    }
  }

  // Black to white, left to right: the copy beside a screen sits on the dark
  // side, and got near black from the ground as a whole. Copy across the
  // whole of it can only be black.
  const split = on({ color1: '#000000', color2: '#FFFFFF', angle: 90 });
  for (const kind of KINDS) {
    for (const entry of CREATIVE_LOOKS[kind]) {
      const art = buildCreativeBoard(kind, entry.id, split.look, 'split');
      assert.deepEqual(faint(art), [], `${kind}/${entry.id}`);
    }
  }

  // A card behind one line leaves the colour of that line alone, and only that line's.
  const { project, look } = on({ color1: '#312E81', color2: '#0F0D2E', angle: 160 });
  const made = { ...buildCreativeBoard('header', 'name-phone', look, 'card'), localization: LOCALIZATION };
  const line = made.elements.find((el) => el.name === 'Subheadline') as TextElementProps;
  const card: ShapeElementProps = {
    id: 'card',
    type: 'shape',
    shapeType: 'rectangle',
    position: { x: line.position.x - 40, y: line.position.y - 20 },
    size: { width: line.size.width + 80, height: line.size.height + 40 },
    rotation: 0,
    scale: 1,
    fillColor: '#FDE68A',
    strokeColor: '#FDE68A',
    strokeWidth: 0,
  };
  const at = made.elements.indexOf(line);
  const carded: ArtboardState = {
    ...made,
    elements: [
      ...made.elements.slice(0, at).map((el) => (el.name === 'App name' ? { ...el, color: '#1E1B4B' } : el)),
      card,
      { ...line, color: '#7C2D12' },
      ...made.elements.slice(at + 1),
    ],
  };
  assert.deepEqual(faint(carded), ['faint:cr-card-header-name']);
  const rebuilt = rebuildCreativeBoard(carded, [carded, ...project], { seed: 'x', appName: 'Daily Notes' })!;
  assert.deepEqual(faint(rebuilt), []);
  assert.equal((rebuilt.elements.find((el) => el.id === line.id) as TextElementProps).color, '#7C2D12');
  // The card is still behind the line, and over the name.
  const order = rebuilt.elements.map((el) => el.id);
  assert.deepEqual(order.slice(order.indexOf('cr-card-header-name')), ['cr-card-header-name', 'card', line.id]);
});

test('a title partly over a picture keeps its colour where the picture may be what it reads on, and changes only to one that surely reads on more', () => {
  const project = screenshotsProject();
  const made = { ...buildCreativeBoard('header', 'wordmark', readProjectLook(project, 'Daily Notes'), 'pic'), localization: LOCALIZATION };
  const title = { ...(made.elements.find((el) => el.type === 'text') as TextElementProps), color: '#FFFFFF' };
  const ink = boundsOfPart(title, wordsArea(title));
  const faint = (art: ArtboardState) => checkCreativeView(art, null).map((issue) => issue.key).filter((key) => key.startsWith('faint:'));
  // White type on a white header, with a charcoal picture under the first
  // part of the words. The check can't see what a picture shows.
  const over = (share: number): ArtboardState => {
    const picture: ImageElementProps = {
      id: 'photo',
      type: 'image',
      name: 'Picture',
      imageSrc: 'asset:charcoal',
      objectFit: 'cover',
      position: { x: ink.x - 100, y: ink.y - 100 },
      size: { width: 100 + ink.width * share, height: ink.height + 200 },
      rotation: 0,
      scale: 1,
    };
    return { ...made, backgroundType: 'solid', backgroundColor: '#FFFFFF', elements: [picture, title] };
  };
  const rebuild = (art: ArtboardState) => rebuildCreativeBoard(art, [art, ...project], { seed: 'x', appName: 'Daily Notes' })!;
  const colourOf = (art: ArtboardState) => (art.elements.find((el) => el.type === 'text') as TextElementProps).color;
  // The reported case: the picture is under 94% of the words. The white may
  // be what reads there, so it stays, and nothing is reported.
  for (const share of [1, 0.94, 0.7]) {
    const before = over(share);
    assert.deepEqual(faint(before), [], `${share}`);
    const after = rebuild(before);
    assert.equal(colourOf(after), '#FFFFFF', `${share}`);
    assert.deepEqual(faint(after), [], `${share}`);
  }
  // Where most of the words are surely on the white ground, white can't be
  // read there, and Rebuild gives them a colour that reads on white.
  for (const share of [0.3, 0.07]) {
    const before = over(share);
    assert.deepEqual(faint(before), [`faint:${title.id}`], `${share}`);
    const after = rebuild(before);
    assert.notEqual(colourOf(after), '#FFFFFF', `${share}`);
    assert.deepEqual(faint(after), [], `${share}`);
  }
});

test('a card is judged in the colour it is painted, its fill opacity included, however that colour is written', () => {
  // The editor paints a card's fill with shapeFillColor, and the check reads
  // the same colour, so the check judges what shows.
  for (const fill of ['#000', '#000000', 'rgb(0 0 0)', 'rgb(0, 0, 0)', 'rgba(0, 0, 0, 1)']) {
    assert.equal(shapeFillColor(fill, 0.85), 'rgba(0, 0, 0, 0.85)', fill);
  }
  assert.equal(shapeFillColor('#1A2B3C', 0.5), 'rgba(26, 43, 60, 0.5)');
  assert.equal(shapeFillColor('rgb(100% 0% 0%)', 0.5), 'rgba(255, 0, 0, 0.5)');
  // The fill opacity fades the colour's own alpha rather than taking its
  // place, so a see-through stop of a gradient stays as see-through, and a
  // colour written as a name fades too.
  assert.equal(shapeFillColor('#ABCD', 0.5), 'rgba(170, 187, 204, 0.4333)');
  assert.equal(shapeFillColor('rgba(8, 96, 244, 0)', 0.99), 'rgba(8, 96, 244, 0)');
  assert.equal(shapeFillColor('white', 0.5), 'rgba(255, 255, 255, 0.5)');
  // A fill opacity of 0 shows no fill at all.
  assert.equal(shapeFillColor('#000', 0), 'rgba(0, 0, 0, 0)');
  // No fill opacity, or a full one, paints the colour as written.
  assert.equal(shapeFillColor('#000', undefined), '#000');
  assert.equal(shapeFillColor('#000', 1), '#000');

  // The reported case: black type on a black card at 85% on a white header.
  const project = screenshotsProject();
  const made = { ...buildCreativeBoard('header', 'wordmark', readProjectLook(project, 'Daily Notes'), 'card'), localization: LOCALIZATION };
  const title = { ...(made.elements.find((el) => el.type === 'text') as TextElementProps), color: '#000000' };
  const ink = boundsOfPart(title, wordsArea(title));
  const faint = (art: ArtboardState) => checkCreativeView(art, null).map((issue) => issue.key).filter((key) => key.startsWith('faint:'));
  for (const fillColor of ['#000', '#000000', 'rgb(0 0 0)']) {
    const card: ShapeElementProps = {
      id: 'card',
      type: 'shape',
      shapeType: 'rectangle',
      position: { x: ink.x - 100, y: ink.y - 100 },
      size: { width: ink.width + 200, height: ink.height + 200 },
      rotation: 0,
      scale: 1,
      fillColor,
      fillOpacity: 0.85,
      strokeColor: fillColor,
      strokeWidth: 0,
    };
    // The card shows, painted in the colour the check reads. The unit build
    // turns JSX into React.createElement, and the editor's components take
    // React as a type only, so the test lends them React.
    (globalThis as { React?: typeof React }).React = React;
    assert.match(renderToStaticMarkup(React.createElement(ShapeElement, { element: card })), /background-color:rgba\(0, 0, 0, 0\.85\)/, fillColor);
    const before: ArtboardState = { ...made, backgroundType: 'solid', backgroundColor: '#FFFFFF', elements: [card, title] };
    assert.deepEqual(faint(before), [`faint:${title.id}`], fillColor);
    const after = rebuildCreativeBoard(before, [before, ...project], { seed: 'x', appName: 'Daily Notes' })!;
    assert.notEqual((after.elements.find((el) => el.id === title.id) as TextElementProps).color, '#000000', fillColor);
    assert.deepEqual(faint(after), [], fillColor);
    // With the card under most of the words and the white ground under the
    // rest, no colour reads on all of them. Black reads on the least, and
    // Rebuild takes white, which reads on the most of them, even where black
    // is the colour it picks first. The check goes on naming the line.
    const most: ArtboardState = { ...before, elements: [{ ...card, size: { width: ink.width * 0.8 + 100, height: ink.height + 200 } }, title] };
    assert.deepEqual(faint(most), [`faint:${title.id}`], fillColor);
    const mostAfter = rebuildCreativeBoard(most, [most, ...project], { seed: 'x', appName: 'Daily Notes' })!;
    assert.equal((mostAfter.elements.find((el) => el.id === title.id) as TextElementProps).color, '#FFFFFF', fillColor);
    assert.deepEqual(faint(mostAfter), [`faint:${title.id}`], fillColor);
  }
});

test('white type on white over a picture faded almost away, or behind a white veil over one, is named by the check and reads after Rebuild', () => {
  const project = screenshotsProject();
  const made = { ...buildCreativeBoard('header', 'wordmark', readProjectLook(project, 'Daily Notes'), 'faded'), localization: LOCALIZATION };
  const title = { ...(made.elements.find((el) => el.type === 'text') as TextElementProps), color: '#FFFFFF', fillGradient: undefined };
  const ink = boundsOfPart(title, wordsArea(title));
  const cover = { position: { x: ink.x - 60, y: ink.y - 60 }, size: { width: ink.width + 120, height: ink.height + 120 }, rotation: 0, scale: 1 };
  const picture = (extra: Partial<ImageElementProps> = {}): ImageElementProps => ({ id: 'photo', type: 'image', name: 'Picture', imageSrc: 'asset:charcoal', objectFit: 'cover', ...cover, ...extra });
  const veil = (extra: Partial<ShapeElementProps>): ShapeElementProps => ({ id: 'veil', type: 'shape', shapeType: 'rectangle', name: 'Veil', fillColor: '#FFFFFF', strokeColor: '#FFFFFF', strokeWidth: 0, ...cover, ...extra });
  const on = (layers: ArtboardElement[]): ArtboardState => ({ ...made, backgroundType: 'solid', backgroundColor: '#FFFFFF', elements: [...layers, title] });
  const faint = (art: ArtboardState) => checkCreativeView(art, null).map((issue) => issue.key).filter((key) => key.startsWith('faint:'));
  const rebuild = (art: ArtboardState) => rebuildCreativeBoard(art, [art, ...project], { seed: 'x', appName: 'Daily Notes' })!;
  const colourOf = (art: ArtboardState) => (art.elements.find((el) => el.id === title.id) as TextElementProps).color;
  // The reported cases. A picture at 0%, 5% or 12% lets the white ground
  // show through, all of it or nearly, and a white veil at 99% or 90% over a
  // picture shows little but the veil. White type can't be read on either,
  // whatever the picture shows.
  const lost: [string, ArtboardElement[]][] = [
    ['picture at 0%', [picture({ opacity: 0 })]],
    ['picture at 5%', [picture({ opacity: 0.05 })]],
    ['picture at 12%', [picture({ opacity: 0.12 })]],
    ['veil filled at 99%', [picture(), veil({ fillOpacity: 0.99 })]],
    ['veil filled at 90%', [picture(), veil({ fillOpacity: 0.9 })]],
    ['veil at 99%', [picture(), veil({ opacity: 0.99 })]],
    ['veil at 90%', [picture(), veil({ opacity: 0.9 })]],
  ];
  for (const [label, layers] of lost) {
    const before = on(layers);
    assert.deepEqual(faint(before), [`faint:${title.id}`], label);
    const after = rebuild(before);
    assert.notEqual(colourOf(after), '#FFFFFF', label);
    assert.deepEqual(faint(after), [], label);
  }
  // A picture at half its strength or more may be what the type reads on, and
  // so may one under a veil at half, so nothing is reported. Where the picture
  // shows at 90% or whole, no other colour surely reads on more of the words,
  // and Rebuild keeps the white.
  const maybe: [string, ArtboardElement[]][] = [
    ['picture at 50%', [picture({ opacity: 0.5 })]],
    ['veil at 50%', [picture(), veil({ opacity: 0.5 })]],
    ['picture at 90%', [picture({ opacity: 0.9 })]],
    ['picture', [picture()]],
  ];
  for (const [label, layers] of maybe) {
    const before = on(layers);
    assert.deepEqual(faint(before), [], label);
    if (label === 'picture at 90%' || label === 'picture') assert.equal(colourOf(rebuild(before)), '#FFFFFF', label);
  }
});

test("a language's own colour that can't be read takes black or white where the line's own colour surely reads on no more of the words", () => {
  const project = screenshotsProject();
  const made = { ...buildCreativeBoard('header', 'wordmark', readProjectLook(project, 'Daily Notes'), 'gap'), localization: LOCALIZATION };
  const name = { ...(made.elements.find((el) => el.type === 'text') as TextElementProps), color: '#888888', fillGradient: undefined };
  const ink = boundsOfPart(name, wordsArea(name));
  // The words lie on the white ground at the left, on a mid-grey card in the
  // middle and on a picture at the right. German's own white is lost on the
  // white, and the line's grey on the card.
  const card: ShapeElementProps = {
    id: 'card',
    type: 'shape',
    shapeType: 'rectangle',
    name: 'Card',
    position: { x: ink.x + ink.width * 0.45, y: ink.y - 100 },
    size: { width: ink.width * 0.2, height: ink.height + 200 },
    rotation: 0,
    scale: 1,
    fillColor: '#777777',
    strokeColor: '#777777',
    strokeWidth: 0,
  };
  const picture: ImageElementProps = {
    id: 'photo',
    type: 'image',
    name: 'Picture',
    imageSrc: 'asset:charcoal',
    objectFit: 'cover',
    position: { x: ink.x + ink.width * 0.65, y: ink.y - 100 },
    size: { width: ink.width * 0.35 + 100, height: ink.height + 200 },
    rotation: 0,
    scale: 1,
  };
  const german = made.localized?.['de-DE']?.[name.id];
  const before: ArtboardState = {
    ...made,
    backgroundType: 'solid',
    backgroundColor: '#FFFFFF',
    elements: [card, picture, name],
    localized: { ...made.localized, 'de-DE': { ...made.localized?.['de-DE'], [name.id]: { ...german, detached: ['color'], color: '#FFFFFF' } } },
  };
  // The case as the judges see it in German: white is hard to read, the
  // line's grey isn't but surely reads on no more of the words than white,
  // and black surely reads on more.
  const view = projectArtboards([before], 'de-DE')[0];
  const shown = view.elements.find((el) => el.id === name.id) as TextElementProps;
  const { colors, unseen } = behindWords(view, shown);
  assert.ok(colors);
  assert.ok(hardToRead(shown, colors, unseen));
  assert.ok(!hardToRead({ ...shown, color: '#888888' }, colors, unseen));
  assert.ok(!readsOnMore({ ...shown, color: '#888888' }, shown, colors, unseen));
  assert.ok(readsOnMore({ ...shown, color: '#000000' }, shown, colors, unseen));
  const faint = (art: ArtboardState, locale: string | null) => issuesIn(art, locale).filter((key) => key.startsWith('faint:'));
  assert.deepEqual(faint(before, 'de-DE'), [`faint:${name.id}`]);
  // German takes black, and the line keeps its grey, which nothing reports.
  const after = rebuildCreativeBoard(before, [before, ...project], { seed: 'x', appName: 'Daily Notes' })!;
  assert.equal(after.localized?.['de-DE']?.[name.id]?.color, '#000000');
  assert.deepEqual(faint(after, 'de-DE'), []);
  assert.equal((after.elements.find((el) => el.id === name.id) as TextElementProps).color, '#888888');
  assert.deepEqual(faint(after, null), []);
});

test("a language that can't be read in the colour it takes from the base takes black or white, where the base's own words may read on a faint picture", () => {
  const project = screenshotsProject();
  const made = { ...buildCreativeBoard('header', 'name-phone', readProjectLook(project, 'Daily Notes'), 'faint'), localization: LOCALIZATION };
  const name = { ...(made.elements.find((el) => el.type === 'text' && el.name === 'App name') as TextElementProps), color: '#FFFFFF', fillGradient: undefined };
  assert.equal(name.textAlign, 'left');
  const ink = boundsOfPart(name, wordsArea(name));
  // The case the rules found: a white name set left beside the phone on a
  // white header, with a picture at 50% under the end of it. The English
  // words lie mostly on the picture, where white may read, and German "Go"
  // lies wholly off it, on the white, where white can't be read and black can.
  const picture: ImageElementProps = {
    id: 'photo',
    type: 'image',
    name: 'Picture',
    imageSrc: 'asset:charcoal',
    objectFit: 'cover',
    opacity: 0.5,
    position: { x: ink.x + ink.width * 0.4, y: ink.y - 100 },
    size: { width: ink.width * 0.6 + 100, height: ink.height + 200 },
    rotation: 0,
    scale: 1,
  };
  const before: ArtboardState = {
    ...made,
    backgroundType: 'solid',
    backgroundColor: '#FFFFFF',
    elements: [picture, ...made.elements.map((el) => (el.id === name.id ? name : el))],
    localized: { ...made.localized, 'de-DE': { ...made.localized?.['de-DE'], [name.id]: { content: 'Go', origin: 'manual' } } },
  };
  const lineIn = (art: ArtboardState, locale: string | null) =>
    (locale ? projectArtboards([art], locale)[0] : art).elements.find((el) => el.id === name.id) as TextElementProps;
  const judge = (art: ArtboardState, locale: string | null) => {
    const shown = lineIn(art, locale);
    const { colors, unseen } = behindWords(locale ? projectArtboards([art], locale)[0] : art, shown);
    assert.ok(colors);
    return { hard: hardToRead(shown, colors, unseen), black: readsOnMore({ ...shown, color: '#000000' }, shown, colors, unseen) };
  };
  // As the case needs it: in English, white isn't hard to read, though black
  // surely reads on more of it, so Rebuild leaves it as the user painted it.
  // In German white is hard to read, and black surely reads on more.
  assert.deepEqual(judge(before, null), { hard: false, black: true });
  assert.deepEqual(judge(before, 'de-DE'), { hard: true, black: true });
  // The name, that is: the line under it is light for the project's dark
  // ground, and Rebuild colours it for the white.
  const faint = (art: ArtboardState, locale: string | null) => issuesIn(art, locale).filter((key) => key === `faint:${name.id}`);
  assert.deepEqual(faint(before, null), []);
  assert.deepEqual(faint(before, 'de-DE'), [`faint:${name.id}`]);
  const after = rebuildCreativeBoard(before, [before, ...project], { seed: 'x', appName: 'Daily Notes' })!;
  assert.equal(lineIn(after, null).color, '#FFFFFF');
  assert.equal(lineIn(after, 'de-DE').color, '#000000');
  assert.ok(after.localized?.['de-DE']?.[name.id]?.detached?.includes('color'));
  assert.deepEqual(faint(after, 'de-DE'), []);
  assert.deepEqual(faint(after, null), []);
});

test("a language whose words lie only where the base's new colour can't be read keeps the colour it showed, and laying out again changes nothing", () => {
  const project = screenshotsProject();
  const made = { ...buildCreativeBoard('header', 'wordmark', readProjectLook(project, 'Daily Notes'), 'shared'), localization: LOCALIZATION };
  const id = made.elements.find((el) => el.type === 'text' && el.name === 'App name')!.id;
  // The reported case: a white name in Arial on a white header. German "Go",
  // set at 45 the way the editor sets it, lies whole on a charcoal picture or
  // card in the middle, which only part of the English name lies on.
  const start: ArtboardState = {
    ...made,
    backgroundType: 'solid',
    backgroundColor: '#FFFFFF',
    elements: made.elements.map((el) => (el.id === id ? ({ ...el, color: '#FFFFFF', fillGradient: undefined, fontFamily: 'Arial' } as TextElementProps) : el)),
  };
  const inGerman = (art: ArtboardState, fields: Partial<TextElementProps>) => {
    const view = projectArtboards([art], 'de-DE')[0];
    const edited = { ...view, elements: view.elements.map((el) => (el.id === id ? ({ ...el, ...fields } as TextElementProps) : el)) };
    return unprojectArtboards([art], 'de-DE', [edited], { autoDetach: true })[0];
  };
  const go = inGerman(inGerman(start, { content: 'Go' }), { fontSize: 45 });
  const lineIn = (art: ArtboardState, locale: string | null) =>
    (locale ? projectArtboards([art], locale)[0] : art).elements.find((el) => el.id === id) as TextElementProps;
  const rebuild = (art: ArtboardState) => rebuildCreativeBoard(art, [art, ...project], { seed: 'again', appName: 'Daily Notes' })!;
  const backdrops: ArtboardElement[] = [
    { id: 'badge', type: 'image', name: 'Charcoal picture', imageSrc: 'asset:charcoal', objectFit: 'cover' } as ImageElementProps,
    { id: 'badge', type: 'shape', name: 'Charcoal card', shapeType: 'rectangle', fillColor: '#242424', strokeColor: '#242424', strokeWidth: 0 } as ShapeElementProps,
  ].map((layer) => ({ ...layer, position: { x: 1720, y: 500 }, size: { width: 400, height: 650 }, rotation: 0, scale: 1 }));
  for (const backdrop of backdrops) {
    const before: ArtboardState = { ...go, elements: [backdrop, ...go.elements] };
    const words = (locale: string | null) => boundsOfPart(lineIn(before, locale), wordsArea(lineIn(before, locale)));
    const covered = (locale: string | null) => sharedArea(words(locale), boundsOf(backdrop)) / (words(locale).width * words(locale).height);
    assert.equal(covered('de-DE'), 1, backdrop.type);
    assert.ok(covered(null) < 0.5, backdrop.type);
    assert.deepEqual(issuesIn(before, null), [`faint:${id}`], backdrop.type);
    const once = rebuild(before);
    const twice = rebuild(once);
    for (const after of [once, twice]) {
      // English changes from white to read on the white header.
      assert.notEqual(lineIn(after, null).color, '#FFFFFF', backdrop.type);
      // German keeps the white that reads on the charcoal, as a colour of its
      // own. Japanese, whose words lie where the English do, takes the new
      // colour with English.
      assert.equal(lineIn(after, 'de-DE').color, '#FFFFFF', backdrop.type);
      assert.ok(after.localized?.['de-DE']?.[id]?.detached?.includes('color'), backdrop.type);
      assert.equal(lineIn(after, 'ja').color, lineIn(after, null).color, backdrop.type);
      assert.deepEqual(issuesIn(after, 'de-DE'), [], backdrop.type);
    }
    // Laid out again, every language shows what it showed.
    for (const locale of [null, 'de-DE', 'ja']) {
      const paint = (art: ArtboardState) => [lineIn(art, locale).content, lineIn(art, locale).color, lineIn(art, locale).fillGradient ?? null, issuesIn(art, locale)];
      assert.deepEqual(paint(twice), paint(once), `${backdrop.type}, ${locale ?? 'base'}`);
    }
  }
});

test('a card with a fill opacity of 0 shows no fill, and the clear end of a fade stays clear at any fill opacity', () => {
  // The unit build turns JSX into React.createElement, and the editor's
  // components take React as a type only, so the test lends them React.
  (globalThis as { React?: typeof React }).React = React;
  const markup = (shape: ShapeElementProps) => renderToStaticMarkup(React.createElement(ShapeElement, { element: shape }));
  const project = screenshotsProject();
  const made = { ...buildCreativeBoard('header', 'wordmark', readProjectLook(project, 'Daily Notes'), 'clear'), localization: LOCALIZATION };
  const title = { ...(made.elements.find((el) => el.type === 'text') as TextElementProps), color: '#FFFFFF', fillGradient: undefined };
  const ink = boundsOfPart(title, wordsArea(title));
  // The reported case: a black card at a fill opacity of 0 under white type
  // on a white header was drawn solid black, and the check passed the type.
  const card: ShapeElementProps = {
    id: 'card',
    type: 'shape',
    shapeType: 'rectangle',
    name: 'Card',
    position: { x: ink.x - 100, y: ink.y - 100 },
    size: { width: ink.width + 200, height: ink.height + 200 },
    rotation: 0,
    scale: 1,
    fillColor: '#000000',
    fillOpacity: 0,
    strokeColor: '#000000',
    strokeWidth: 0,
  };
  assert.match(markup(card), /background-color:rgba\(0, 0, 0, 0\)/);
  const before: ArtboardState = { ...made, backgroundType: 'solid', backgroundColor: '#FFFFFF', elements: [card, title] };
  const faint = (art: ArtboardState) => checkCreativeView(art, null).map((issue) => issue.key).filter((key) => key.startsWith('faint:'));
  assert.deepEqual(faint(before), [`faint:${title.id}`]);
  const after = rebuildCreativeBoard(before, [before, ...project], { seed: 'x', appName: 'Daily Notes' })!;
  assert.notEqual((after.elements.find((el) => el.id === title.id) as TextElementProps).color, '#FFFFFF');
  assert.deepEqual(faint(after), []);
  // DaisyNap's fade and Gildpop's shade go from a colour to nothing. Below a
  // full fill opacity, the clear end was drawn at that opacity, so the fade
  // turned solid.
  const shapeIn = (file: string, name: string) => {
    const data = JSON.parse(fs.readFileSync(path.join('public/data/projects', file), 'utf8')) as { projectData: ArtboardState[] };
    return data.projectData.flatMap((one) => one.elements).find((el): el is ShapeElementProps => el.type === 'shape' && el.name === name && !!el.fillGradient)!;
  };
  const fade = shapeIn('daisynap-screen-time.json', 'Fade');
  assert.match(markup({ ...fade, fillOpacity: 0.85 }), /linear-gradient\(180deg, rgba\(8, 96, 244, 0\), rgba\(8, 96, 244, 0\.85\)\)/);
  const shade = shapeIn('gildpop-ai-art.json', 'Shade');
  assert.match(markup({ ...shade, fillOpacity: 0.85 }), /linear-gradient\(180deg, rgba\(12, 16, 14, 0\.765\), rgba\(12, 16, 14, 0\)\)/);
});

test('a language left with no words and no screens by Rebuild is told so, and the others are not', () => {
  // Two screenshots with a headline and a line under it, and a header with
  // the name and a phone. German switches the name off and has its own words
  // for the line under it. With the phones taken away, the header has no room
  // for the line, and German is left with nothing but the ground.
  const shots: ArtboardState[] = ['A', 'B'].map((id) =>
    board(
      id,
      [
        phone(`dev-${id}`, { position: { x: 24, y: 200 }, size: { width: 946, height: 1940 }, screenshotSrc: `asset:${id}` }),
        text(`h-${id}`, 'Write it down', 64, { name: 'Headline', fontFamily: 'Arial', textAlign: 'center', position: { x: 50, y: 230 }, size: { width: 1180, height: 300 } }),
        text(`s-${id}`, 'Keep all your thoughts in one place', 34, { name: 'Subheadline', fontFamily: 'Arial', fontWeight: '400', textAlign: 'center', color: '#FFFEDD', position: { x: 50, y: 560 }, size: { width: 1180, height: 300 } }),
      ],
      { size: { width: 1290, height: 2796 }, backgroundColor: '#356348', localization: LOCALIZATION }
    )
  );
  const made = { ...buildCreativeBoard('header', 'name-phone', readProjectLook(shots, 'Go'), 'empty'), localization: LOCALIZATION };
  const name = made.elements.find((el) => el.type === 'text') as TextElementProps;
  const line = made.elements.find((el) => el.type === 'text' && el.name === 'Subheadline') as TextElementProps;
  // German's own value for one layer. applyLocaleOverride answers with an
  // error, not boards, where it can't set it.
  const german = (on: ArtboardState, elementId: string, props: { content?: string; hidden?: boolean }) => {
    const set = applyLocaleOverride([on], { elementId, locale: 'de-DE', props });
    assert.ok(!('error' in set), 'error' in set ? set.error : '');
    return set.artboards[0];
  };
  const worded = german(made, line.id, { content: 'Zusammen' });
  const hidden = german(worded, name.id, { hidden: true });
  const before = removeElements(hidden, hidden.elements.filter((el) => el.type === 'device').map((el) => el.id));
  const after = rebuildCreativeBoard(before, [before, ...shots], { seed: 'again', appName: 'Go' })!;
  const shows = (locale: string) =>
    projectArtboards([after], locale)[0].elements.filter((el) => !el.hidden && ['text', 'device', 'video-device', 'image', 'video'].includes(el.type));
  assert.deepEqual(shows('de-DE'), []);
  const keys = (locale: string | null) => checkCreativeBoard([after, ...shots], after.id).find((one) => one.locale === locale)!.issues.map((issue) => issue.key);
  assert.ok(keys('de-DE').includes('empty'), keys('de-DE').join(', '));
  assert.ok(!keys(null).includes('empty'));
  assert.ok(!keys('ja').includes('empty'));
});

test('a phone with no screenshot of the app in it is never Ready', () => {
  const issues = (art: ArtboardState) => checkCreativeView(art, null).filter((issue) => issue.key === 'example');
  // The reported case: a template keeps a picture one pixel across in a phone,
  // and the screen in layers over it. It is not a screen to put in a design.
  const blank = board('shot', [
    text('h', 'Try it on', 60),
    phone('p', { screenshotSrc: 'data:image/png;base64,iVBORw0KGgo=', naturalScreenshotWidth: 1, naturalScreenshotHeight: 1 }),
  ]);
  const look = readProjectLook([blank], 'Darzi');
  assert.equal(look.devices.length, 0);
  for (const kind of KINDS) {
    for (const entry of CREATIVE_LOOKS[kind]) {
      const art = buildCreativeBoard(kind, entry.id, look, 'dz');
      const phones = art.elements.filter((el) => el.type === 'device');
      assert.equal(issues(art).length, phones.length > 0 ? 1 : 0, `${kind}/${entry.id}`);
      if (phones.length > 0) assert.equal(issues(art)[0].level, 'warning');
    }
  }
  // An empty phone counts too, and one with a screen of the app does not.
  const art = buildCreativeBoard('header', 'name-phone', readProjectLook(screenshotsProject(), 'Habit Garden'), 'ok');
  assert.deepEqual(issues(art), []);
  const device = art.elements.find((el) => el.type === 'device')!;
  const empty = { ...art, elements: art.elements.map((el) => (el.id === device.id ? { ...el, screenshotSrc: '' } : el)) };
  assert.deepEqual(issues(empty).map((issue) => issue.elementId), [device.id]);
});

test('with no page to load fonts into, a design is built right away', () => {
  assert.equal(lookFacesPending(readProjectLook(screenshotsProject(), 'Habit Garden')), null);
});

test('the copy and the screens keep every language the project has', () => {
  const look = readProjectLook(screenshotsProject(), 'Habit Garden');
  const made = buildCreativeBoard('search', 'headline-phone', look, 's1');
  const headline = made.elements.find((el) => el.name === 'Headline') as TextElementProps;
  const device = made.elements.find((el) => el.type === 'device') as DeviceFrameElementProps;
  assert.equal(oneLine(headline.content), 'Track every habit in one place');
  assert.equal(oneLine(made.localized?.['de-DE']?.[headline.id]?.content), 'Jede Gewohnheit an einem Ort verfolgen');
  // Geometry tuned for a phone screenshot does not follow it onto a 3:2 card.
  assert.equal(made.localized?.['de-DE']?.[headline.id]?.detached, undefined);
  assert.equal(made.localized?.['de-DE']?.[headline.id]?.position, undefined);
  assert.equal(device.screenshotSrc, 'asset:shot-en');
  assert.equal(made.localized?.['de-DE']?.[device.id]?.screenshotSrc, 'asset:shot-de');

  // The app name reads the same everywhere, so it is not left counting as
  // untranslated in German and Japanese.
  const mark = buildCreativeBoard('search', 'wordmark', look, 's2');
  const name = mark.elements.find((el) => el.name === 'App name') as TextElementProps;
  assert.equal(name.content, 'Habit Garden');
  assert.equal(mark.localized?.['de-DE']?.[name.id]?.content, 'Habit Garden');
  assert.equal(mark.localized?.['ja']?.[name.id]?.origin, 'manual');

  // And the German projection really shows German.
  const german = projectArtboards([{ ...made, localization: LOCALIZATION }], 'de-DE')[0];
  assert.ok(german.elements.some((el) => el.type === 'text' && oneLine(el.content) === 'Jede Gewohnheit an einem Ort verfolgen'));
});

test('a design built from a project passes its own App Store check in every language', () => {
  const project = screenshotsProject();
  const look = readProjectLook(project, 'Habit Garden');
  for (const kind of KINDS) {
    for (const entry of CREATIVE_LOOKS[kind]) {
      const made = { ...buildCreativeBoard(kind, entry.id, look, 'c'), localization: LOCALIZATION };
      const checks = checkCreativeBoard([made, ...project], made.id);
      const blocking = checks.flatMap((check) =>
        check.issues
          .filter((issue) => issue.level === 'error' || /^(safe|small|button|clipped|screens)(:|$)/.test(issue.key))
          // A translation is set smaller to fit its box when it is drawn, which
          // takes a page to measure in. So here only the base language can say
          // what its box cuts off, and creative-assets.spec.ts has the others.
          .filter((issue) => check.locale === null || !issue.key.startsWith('clipped:'))
          .map((issue) => `${check.label}: ${issue.title} ${issue.detail ?? ''}`)
      );
      assert.deepEqual(blocking, [], `${kind}/${entry.id}`);
    }
  }
});

test('copy gets line breaks for the column it goes into, and its translations come along still current', () => {
  // Broken for a narrow column on a phone screenshot.
  const typed = 'Track\nevery\nhabit in\none\nplace';
  const translated = (sourceHash: string) => {
    const project = screenshotsProject();
    (project[0].elements[0] as TextElementProps).content = typed;
    project[0].localized!['de-DE'].h1 = { content: 'Jede\nGewohnheit\nan\neinem Ort\nverfolgen', origin: 'auto', sourceHash };
    return readProjectLook(project, 'Habit Garden');
  };
  const current = translated(hash32(typed));
  const designs = [
    ['header', 'name-phone', 'Subheadline', 'Track every habit\nin one place', 'Jede Gewohnheit\nan einem Ort verfolgen'],
    // Between two screens, where three lines set it bigger.
    ['search', 'two-phones', 'Headline', 'Track\nevery habit\nin one place', 'Jede\nGewohnheit\nan einem Ort\nverfolgen'],
  ] as const;
  for (const [kind, lookId, name, english, translation] of designs) {
    const art = buildCreativeBoard(kind, lookId, current, 'r');
    const copy = art.elements.find((el) => el.name === name) as TextElementProps;
    assert.equal(copy.content, english, `${kind}/${lookId}`);
    const german = art.localized?.['de-DE']?.[copy.id];
    assert.equal(german?.content, translation, `${kind}/${lookId}`);
    assert.equal(german?.sourceHash, hash32(copy.content), `${kind}/${lookId}: other breaks made the German out of date`);

    // One that was already behind the English still is.
    const behind = buildCreativeBoard(kind, lookId, translated('an older text'), 'r');
    assert.equal(behind.localized?.['de-DE']?.[copy.id]?.sourceHash, 'an older text', `${kind}/${lookId}`);
  }
});

test('a translation keeps a no-break space and a name in Latin letters whole in the art it saves', () => {
  // The reported cases: the art saved "毎日10" and "000歩" on two lines, and
  // "Apple" and "Watchで運動". A name breaks only where its column is too
  // narrow for it at a size that reads, as a browser would break it.
  for (const japanese of ['毎日10\u00a0000歩', 'Apple Watchで運動']) {
    const project = screenshotsProject();
    (project[0].elements[0] as TextElementProps).content = 'Track every workout';
    project[0].localized!.ja = { h1: { content: japanese, origin: 'manual' } };
    const look = readProjectLook(project, 'Habit Garden');
    for (const lookId of ['headline-phone', 'two-phones']) {
      const art = buildCreativeBoard('search', lookId, look, 'ja');
      const headline = art.elements.find((el) => el.name === 'Headline') as TextElementProps;
      const saved = art.localized?.ja?.[headline.id]?.content ?? '';
      // Japanese goes on from one line to the next with nothing between them.
      assert.equal(saved.replace(/\n/g, ''), japanese, `${lookId}: ${JSON.stringify(saved)}`);
    }
  }
});

test('a headline set as several layers comes back as one, in every language that translated all of it', () => {
  const at = (x: number, y: number) => ({ position: { x, y } });
  const parts = [
    text('h-1', 'Wake Up', 60, at(100, 200)),
    text('h-2b', 'Rested', 60, at(620, 420)),
    text('h-2a', 'Actually', 60, { ...at(100, 420), color: '#F4A261' }),
    text('name', 'Somnia', 60, at(100, 2300)),
    text('sub', 'Sleep tracking that earns the nightstand', 24, at(100, 700)),
  ];
  const fresh = (content: string) => hash32(content);
  const shot = board('s1', parts, {
    localization: LOCALIZATION,
    localized: {
      'de-DE': {
        'h-1': { content: 'Wach auf', origin: 'auto', sourceHash: fresh('Wake Up') },
        'h-2a': { content: 'wirklich', origin: 'auto', sourceHash: fresh('Actually') },
        'h-2b': { content: 'erholt', origin: 'auto', sourceHash: fresh('Rested') },
      },
      ja: { 'h-1': { content: '目覚める' } },
    },
  });
  const look = readProjectLook([shot], 'Somnia');
  assert.equal(look.headline?.element.content, 'Wake Up\nActually Rested');
  assert.equal(look.headline?.overrides['de-DE']?.content, 'Wach auf\nwirklich erholt');
  assert.equal(look.headline?.overrides['de-DE']?.sourceHash, hash32('Wake Up\nActually Rested'));
  assert.equal(look.headline?.overrides['de-DE']?.origin, 'auto');
  // Only one of three parts in Japanese: shown as untranslated, not half and half.
  assert.equal(look.headline?.overrides.ja, undefined);
  assert.equal(look.subhead?.element.content, 'Sleep tracking that earns the nightstand');
});

test('a project with nothing in it still gets a finished design, with the name set once', () => {
  const look = readProjectLook([board('blank', [], { backgroundColor: '#FFFFFF' })], '');
  for (const kind of KINDS) {
    for (const entry of CREATIVE_LOOKS[kind]) {
      const made = buildCreativeBoard(kind, entry.id, look, 'b');
      const texts = made.elements.filter((el): el is TextElementProps => el.type === 'text');
      // With no headline the name is the headline, not also a line over it.
      assert.deepEqual(texts.map((t) => t.content.replace(/\s+/g, ' ')), ['Your App'], `${kind}/${entry.id}`);
      assert.equal(made.localized, undefined);
    }
  }
  const made = buildCreativeBoard('search', 'headline-phone', look, 'b');
  assert.ok(made.elements.some((el) => el.type === 'device' && (el as DeviceFrameElementProps).screenshotSrc));
});

test('a wordmark keeps its own face, colour and weight, even when the app name is the only text there is', () => {
  const brand = { fontFamily: 'Playfair Display', color: '#F4A261', fontWeight: '800' };
  const only = readProjectLook([board('s1', [text('mark', 'Somnia', 60, brand)])], 'Somnia');
  assert.equal(only.headline, null);
  assert.equal(only.fontFamily, 'Playfair Display');
  assert.deepEqual(only.textColors, ['#F4A261']);
  for (const kind of KINDS) {
    for (const entry of CREATIVE_LOOKS[kind]) {
      const made = buildCreativeBoard(kind, entry.id, only, 'w');
      const names = made.elements.filter((el): el is TextElementProps => el.type === 'text' && el.name === 'App name');
      assert.equal(names.length, 1, `${kind}/${entry.id}`);
      assert.deepEqual(
        { fontFamily: names[0].fontFamily, color: names[0].color, fontWeight: names[0].fontWeight },
        brand,
        `${kind}/${entry.id}`
      );
    }
  }

  // A headline in another face sets the headline; the name still wears the wordmark's.
  const mixed = readProjectLook(
    [board('s2', [text('h', 'Sleep deeper tonight', 60, { fontFamily: 'Inter' }), text('mark', 'Somnia', 30, { ...brand, position: { x: 100, y: 2300 } })])],
    'Somnia'
  );
  assert.equal(mixed.fontFamily, 'Inter');
  const header = buildCreativeBoard('header', 'name-phone', mixed, 'm');
  const name = header.elements.find((el) => el.type === 'text' && el.name === 'App name') as TextElementProps;
  const line = header.elements.find((el) => el.type === 'text' && el.name === 'Subheadline') as TextElementProps;
  assert.equal(name.fontFamily, 'Playfair Display');
  assert.equal(name.color, '#F4A261');
  assert.equal(line.fontFamily, 'Inter');
  const search = buildCreativeBoard('search', 'headline-phone', mixed, 'm');
  assert.equal((search.elements.find((el) => el.name === 'Headline') as TextElementProps).fontFamily, 'Inter');
});

test('a headline the check would warn about is passed over for the next copy on the screenshot', () => {
  const look = readProjectLook(
    [
      board('s1', [
        text('claim', 'The #1 habit app', 70),
        text('real', 'Build habits that stick', 60, { position: { x: 100, y: 500 } }),
        text('long', 'Track every habit you care about with gentle reminders that keep you going all week', 20, {
          position: { x: 100, y: 900 },
        }),
      ]),
    ],
    'Habit Garden'
  );
  assert.equal(look.headline?.element.content, 'Build habits that stick');
  // Longer than Apple's short phrase, so not a tagline either.
  assert.equal(look.subhead, null);
});

test('the app name starts from the project name, never from a template name the check would turn away', () => {
  assert.equal(suggestedAppName('Calora Copy'), 'Calora');
  assert.equal(suggestedAppName('Calora Copy 2'), 'Calora');
  assert.equal(suggestedAppName('Habit Garden'), 'Habit Garden');
  // The Apple Watch template named after the badge it shows.
  assert.equal(suggestedAppName('Editors Choice Copy'), '');
});

// --- the store rules -------------------------------------------------------------

function headerWith(...texts: TextElementProps[]): ArtboardState {
  return board('hdr', texts, { creativeAsset: 'header', size: { width: 3840, height: 1646 } });
}

/** Copy in the middle of the header's safe area, in a box a short phrase fits. */
function inSafe(id: string, content: string): TextElementProps {
  return text(id, content, 30, { position: { x: 1400, y: 700 }, size: { width: 1000, height: 300 } });
}

test('the rules App Review applies to creative art are caught, and ordinary copy is left alone', () => {
  const titles = (content: string) => checkCreativeView(headerWith(inSafe('t', content)), null).map((issue) => issue.title);
  assert.ok(titles('Now only $4.99').includes('No prices or discounts'));
  assert.ok(titles('50% off this week').includes('No prices or discounts'));
  assert.ok(titles('Visit calora.app').includes('No web addresses'));
  assert.ok(titles('© 2026 Calora').includes('No copyright symbols'));
  assert.ok(titles("Editors' Choice").includes('No Apple recognitions'));
  assert.ok(titles('Also on Android').includes('No other platforms or stores'));
  assert.ok(titles('The #1 habit app').includes('A claim Apple cannot verify'));
  assert.ok(titles('Rated 4.9 ★').includes('A claim Apple cannot verify'));
  assert.ok(titles('Free download today').includes('Reads like a price or an offer'));
  assert.deepEqual(titles('Ad-free focus for your best self'), []);
  assert.deepEqual(titles('Stress free mornings'), []);
  assert.ok(titles('one two three four five six seven eight nine ten eleven').includes('Long for a header or search card'));
});

test("the header's back and share buttons sit over the top corners of what an iPhone shows, clear of the safe area", () => {
  const header = { creativeAsset: 'header' as const, size: { width: 3840, height: 1646 } };
  const [back, share] = iphoneHeaderButtonsFor(header);
  const safe = safeAreaFor(header)!;
  const shown = iphoneCropFor(header, 'header')!;
  // One in each top corner of the part the phone shows.
  assert.ok(rectInside(back, shown) && rectInside(share, shown));
  assert.ok(back.x - shown.x < shown.width * 0.05 && back.y < shown.height * 0.02);
  assert.ok(shown.x + shown.width - (share.x + share.width) < shown.width * 0.05 && share.y < shown.height * 0.02);
  // Neither reaches the safe area, so copy kept inside it is never covered.
  assert.ok(back.x + back.width < safe.x && back.y + back.height < safe.y);
  assert.ok(share.x > safe.x + safe.width && share.y + share.height < safe.y);
  const universal = { creativeAsset: 'universal' as const, size: { width: 5244, height: 2950 } };
  const universalSafe = safeAreaFor(universal)!;
  const buttons = iphoneHeaderButtonsFor(universal);
  assert.equal(buttons.length, 2);
  assert.ok(buttons[0].x + buttons[0].width < universalSafe.x && buttons[1].x > universalSafe.x + universalSafe.width);
  assert.deepEqual(iphoneHeaderButtonsFor({ creativeAsset: 'search', size: { width: 3840, height: 2560 } }), []);

  // Text dragged out to a corner is reported for both reasons.
  const corner = text('corner', 'Plan your week', 50, { position: { x: 500, y: 100 }, size: { width: 500, height: 150 } });
  const keys = checkCreativeView(headerWith(corner), null).map((issue) => issue.key);
  assert.ok(keys.includes('button:corner'));
  assert.ok(keys.includes('safe:corner'));
});

test('the mirror above a header draws the layers that reach the top of the part on show, not only the ground', () => {
  const header = (elements: ArtboardElement[]): ArtboardState =>
    board('hdr', elements, { size: { width: 3840, height: 1646 }, creativeAsset: 'header', backgroundColor: '#FFFFFF' });
  const layer = { rotation: 0, scale: 1 };
  const picture: ImageElementProps = {
    ...layer,
    id: 'pic',
    type: 'image',
    position: { x: 0, y: 0 },
    size: { width: 3840, height: 1646 },
    imageSrc: 'asset:photo',
  };
  // The mirror is 60 points deep, about 494 pixels of the art at 393 points across.
  const shown = iphoneCropFor(header([]), 'header')!;
  const depth = (60 * shown.width) / 393;

  // A picture laid over a white artboard is the top edge of that art. Cut from
  // the ground alone, the mirror would come out white above it.
  const covered = headerTopEdge(header([picture]), shown, depth);
  assert.deepEqual(covered.board.elements.map((el) => el.id), ['pic']);

  // Layers that start below the mirror's depth are not part of the edge.
  const lower = headerTopEdge(header([{ ...picture, position: { x: 0, y: 600 } }, inSafe('t', 'Plan your week')]), shown, depth);
  assert.deepEqual(lower.board.elements, []);

  // A logo in a corner the iPhone cuts off is not drawn, one inside the part on show is.
  const band: ShapeElementProps = {
    ...layer,
    id: 'band',
    type: 'shape',
    shapeType: 'rectangle',
    position: { x: 0, y: 0 },
    size: { width: 3840, height: 400 },
    fillColor: '#0B132B',
    strokeColor: '#000000',
    strokeWidth: 0,
  };
  const cut = { ...picture, id: 'cut', position: { x: 0, y: 0 }, size: { width: 200, height: 200 } };
  const logo = { ...picture, id: 'logo', position: { x: 400, y: 0 }, size: { width: 300, height: 300 } };
  const cornered = headerTopEdge(header([band, cut, logo]), shown, depth);
  assert.deepEqual(cornered.board.elements.map((el) => el.id), ['band', 'logo']);

  // The reported case: a picture skewed up to the top edge is part of it,
  // though its box starts far below the edge.
  const skewed: ImageElementProps = { ...picture, id: 'skew', position: { x: 0, y: 510 }, size: { width: 3840, height: 1500 }, skewY: 30 };
  assert.deepEqual(headerTopEdge(header([skewed]), shown, depth).board.elements.map((el) => el.id), ['skew']);
  // A layer saved without a size or a place covers nothing.
  const unsized = { ...picture, id: 'unsized', size: undefined } as unknown as ArtboardElement;
  const unplaced = { ...picture, id: 'unplaced', position: undefined } as unknown as ArtboardElement;
  assert.deepEqual(headerTopEdge(header([unsized, unplaced]), shown, depth).board.elements, []);

  // On an iPhone a universal image loses some of its top, so the edge starts
  // lower down: a strip across the very top of the artboard is not on show.
  const universal = (elements: ArtboardElement[]): ArtboardState =>
    board('uni', elements, { size: { width: 5244, height: 2950 }, creativeAsset: 'universal', backgroundColor: '#FFFFFF' });
  const uniShown = iphoneCropFor(universal([]), 'header')!;
  const uniDepth = (60 * uniShown.width) / 393;
  assert.ok(uniShown.y > 100);
  const topStrip = { ...band, id: 'top', size: { width: 5244, height: 100 } };
  const atEdge = { ...band, id: 'edge', position: { x: 0, y: uniShown.y + 10 }, size: { width: 5244, height: 100 } };
  const below = { ...band, id: 'below', position: { x: 0, y: uniShown.y + uniDepth + 10 }, size: { width: 5244, height: 100 } };
  assert.deepEqual(
    headerTopEdge(universal([topStrip, atEdge, below]), uniShown, uniDepth).board.elements.map((el) => el.id),
    ['edge']
  );

  // A 3D phone costs a WebGL context to draw and a recording a decoder, so both
  // are left out even when they reach the edge. A flat phone is drawn.
  const atTop = { position: { x: 1500, y: -100 }, size: { width: 800, height: 1700 } };
  const tilted = phone('tilt', { ...atTop, styleType: '3d-left' });
  const recording = { ...layer, ...atTop, id: 'clip', type: 'video', naturalVideoWidth: 1206, naturalVideoHeight: 2622 } as ArtboardElement;
  const flat = phone('flat', atTop);
  assert.deepEqual(headerTopEdge(header([tilted, recording, flat]), shown, depth).board.elements.map((el) => el.id), ['flat']);
});

test('text outside the safe area, text too small to read and the wrong size are all reported', () => {
  // Past the left edge of what an iPhone shows of a header.
  const outside = text('out', 'Plan your week', 60, { position: { x: 100, y: 100 }, size: { width: 900, height: 200 } });
  // Under the safe area, where an iPhone still shows it.
  const below = text('below', 'Plan your week', 60, { position: { x: 1400, y: 1300 }, size: { width: 900, height: 200 } });
  const tiny = text('tiny', 'Fine print', 9, { position: { x: 1200, y: 600 }, size: { width: 600, height: 100 } });
  const issues = checkCreativeView(headerWith(outside, below, tiny), null);
  assert.match(issues.find((issue) => issue.key === 'safe:out')!.detail!, /is cut off on an iPhone$/);
  assert.match(issues.find((issue) => issue.key === 'safe:below')!.detail!, /shows on an iPhone, but other devices can cut it off$/);
  assert.ok(issues.some((issue) => issue.key === 'small:tiny'));
  assert.ok(!issues.some((issue) => issue.key === 'safe:tiny'));

  // 80px type is under 10pt on a header, where an iPhone fits 3210 pixels
  // into 393 points. 90px is 11pt.
  const small = (fontSize: number) =>
    checkCreativeView(headerWith({ ...inSafe('s', 'Plan your week'), fontSize }), null).some((issue) => issue.key === 'small:s');
  assert.equal(small(24), true);
  assert.equal(small(27), false);

  const wrong = { ...headerWith(inSafe('t', 'Plan your week')), size: { width: 1920, height: 823 } };
  assert.equal(checkCreativeView(wrong, null)[0].key, 'size');
  assert.equal(checkCreativeView(wrong, null)[0].level, 'error');
});

test('type is checked against a ground in any colour CSS writes, and one the check cannot read is reported as such', () => {
  const on = (ground: Partial<ArtboardState>, extra: Partial<TextElementProps> = {}) =>
    checkCreativeView({ ...headerWith({ ...inSafe('t', 'Daily Notes'), color: '#F4F5F7', ...extra }), ...ground }, null)
      .map((issue) => issue.key)
      .filter((key) => key === 'faint:t' || key === 'colour:t');
  // The reported cases: near-white type on a near-white ground, written in ways the check took for unknown and so for fine.
  for (const backgroundColor of ['hsl(0, 0%, 96%)', 'rgb(96% 96% 96%)', 'whitesmoke', 'hsl(0 0 96 / 1)', 'hwb(0 96% 4%)']) {
    assert.deepEqual(on({ backgroundColor }), ['faint:t'], backgroundColor);
  }
  assert.deepEqual(on({ backgroundColor: 'hsl(230 60% 20%)' }), []);
  assert.deepEqual(on({ backgroundType: 'gradient', backgroundGradient: { color1: 'navy', color2: 'hsl(240 100% 30%)', angle: 90 } }), []);
  // A theme token on a solid ground is painted white, and judged as white.
  assert.deepEqual(on({ backgroundColor: 'hsl(var(--background))' }), ['faint:t']);
  // A colour nothing here can read is not taken to be fine. Without a page
  // that includes oklch(), which the app reads on a canvas.
  assert.deepEqual(on({ backgroundType: 'gradient', backgroundGradient: { color1: 'var(--brand)', color2: '#000000', angle: 90 } }), ['colour:t']);
  assert.deepEqual(on({ backgroundColor: 'oklch(0.3 0.1 270)' }), ['colour:t']);
  assert.deepEqual(on({ backgroundColor: '#1E1B4B' }, { color: 'currentColor' }), ['colour:t']);
  assert.deepEqual(on({ backgroundColor: 'whitesmoke' }, { outlineWidth: 4, outlineColor: 'var(--ink)' }), ['colour:t']);
  // An outline that stands out reads whatever is inside it, and what is over
  // a picture is the eye's to judge.
  assert.deepEqual(on({ backgroundColor: 'whitesmoke' }, { outlineWidth: 4, outlineColor: 'black' }), []);
  assert.deepEqual(on({ backgroundColor: 'var(--brand)', backgroundImage: 'asset:photo' }), []);
});

test('turned text is checked by the area it covers, and text cut off by its own box is reported', () => {
  const keys = (...texts: TextElementProps[]) => checkCreativeView(headerWith(...texts), null).map((issue) => issue.key);
  // Inside the safe area flat. Turned 30 degrees, the same box covers 1016 x 760
  // and reaches past the safe area's top and bottom.
  assert.deepEqual(keys(inSafe('flat', 'Plan your week')), []);
  assert.ok(keys({ ...inSafe('turned', 'Plan your week'), rotation: 30 }).includes('safe:turned'));
  // A quarter turn of a wide box is still inside if it fits on its end.
  assert.ok(!keys({ ...inSafe('end', 'Plan'), size: { width: 400, height: 200 }, rotation: 90 }).includes('safe:end'));

  // 200px type in a 20px box shows a sliver: TextElement clips at the box.
  const squeezed = text('squeezed', 'Plan your week', 60, { position: { x: 1400, y: 700 }, size: { width: 1000, height: 20 } });
  assert.ok(keys(squeezed).includes('clipped:squeezed'));
  // A second line the box has no room for.
  const twoLines = { ...inSafe('lines', 'Plan your week\nand stick to it'), size: { width: 1000, height: 130 } };
  assert.ok(keys(twoLines).includes('clipped:lines'));
  assert.ok(!keys({ ...twoLines, size: { width: 1000, height: 300 } }).includes('clipped:lines'));
  // A box a little shorter than its one line shows the line, and cuts the tops and tails of its letters.
  const short = (height: number) => keys({ ...inSafe('short', 'Plan your week'), size: { width: 1000, height } });
  assert.ok(short(108).includes('clipped:short'));
  assert.ok(!short(112).includes('clipped:short'));
});

test('a language that has no words of its own is reported in that language only', () => {
  const art = { ...headerWith(inSafe('t', 'Plan your week')), localization: LOCALIZATION, localized: { 'de-DE': { t: { content: 'Plane deine Woche' } } } };
  const checks = checkCreativeBoard([art], art.id);
  assert.deepEqual(checks.map((check) => check.locale), [null, 'de-DE', 'ja']);
  assert.equal(checks[0].issues.length, 0);
  assert.equal(checks[1].issues.length, 0);
  assert.deepEqual(checks[2].issues.map((issue) => issue.key), ['untranslated:ja']);
  assert.deepEqual(countIssues(checks), { errors: 0, warnings: 1 });
  assert.deepEqual(checkCreativeView(board('shot'), null), []);
});

// --- what has to leave creative artboards alone --------------------------------------

test('nothing continues across artboard edges onto header art, and the screenshots keep their places in the strip', () => {
  const header = board('hdr', [], { creativeAsset: 'header', size: { width: 3840, height: 1646 } });
  // A spanning phone hanging off the LEFT edge of the first screenshot, with
  // the header right before it on the canvas.
  const spanning = phone('span', { position: { x: -300, y: 800 }, spanArtboards: true });
  const shotA = board('a', [spanning]);
  const shotB = board('b', [phone('span-b', { position: { x: 900, y: 800 }, spanArtboards: true })]);
  const spill = computeSpill([header, shotA, shotB]);
  assert.equal(spill.has('hdr'), false);
  assert.deepEqual(reachedArtboardIds([header, shotA, shotB], 'span'), []);
  // b is the last screenshot, so its phone off the right edge reaches nothing.
  assert.deepEqual(reachedArtboardIds([header, shotA, shotB], 'span-b'), []);
  // With the header BETWEEN two screenshots, a phone off the second one's left
  // edge still lands on the first, one screenshot width along.
  const fromB = phone('from-b', { position: { x: -200, y: 800 }, spanArtboards: true });
  const spillB = computeSpill([shotA, header, board('b2', [fromB])]);
  assert.ok(spillB.has('a'), 'the screenshots stay neighbours with the header between them');
  assert.equal(spillB.get('a')!.front[0].shiftX, 1206);

  // A phone on the header itself never leaves it.
  const onHeader = board('hdr2', [phone('hp', { position: { x: 3500, y: 100 }, spanArtboards: true })], {
    creativeAsset: 'header',
    size: { width: 3840, height: 1646 },
  });
  assert.equal(computeSpill([onHeader, shotA]).size, 0);
  assert.deepEqual(stripBoards([onHeader, shotA, shotB], 'hdr2').map((b) => b.id), ['hdr2']);
  assert.deepEqual(stripBoards([onHeader, shotA, shotB], 'b').map((b) => b.id), ['a', 'b']);
});

test('a spanned background stays sliced across the screenshots when header art joins the project', () => {
  const picture = { backgroundImage: 'asset:panorama', backgroundImageApply: 'span' as const };
  const header = board('hdr', [], { creativeAsset: 'header', size: { width: 3840, height: 1646 } });
  const result = normalizeBackgroundImage([header, board('a', [], picture), board('b')]);
  const [h, a, b] = result;
  assert.equal(h.backgroundImage, undefined);
  assert.equal(h.backgroundImageSlice, undefined);
  assert.deepEqual(a.backgroundImageSlice, { offsetX: 0, totalWidth: 2412, totalHeight: 2622 });
  assert.equal(b.backgroundImage, 'asset:panorama');
  assert.deepEqual(b.backgroundImageSlice, { offsetX: 1206, totalWidth: 2412, totalHeight: 2622 });
});

test('converting the device format and detecting it both skip header and search art', () => {
  const header = board('hdr', [phone('hp', { deviceType: 'pixel-10-pro' })], {
    creativeAsset: 'header',
    size: { width: 3840, height: 1646 },
  });
  const shot = board('s', [phone('sp')]);
  assert.equal(detectArtboardsFormat([header, shot]), 'ios');
  const ipad = DEVICE_FORMAT_PRESETS.find((preset) => preset.id === 'ipad-pro-13')!;
  const converted = convertArtboardsToFormat([header, shot], ipad).artboards;
  assert.equal(converted[0], header);
  assert.deepEqual(converted[1].size, ipad.artboard);
});

test('a design dragged from the Header tab arrives as the choice it left as, and anything else is refused', () => {
  for (const kind of Object.keys(CREATIVE_LOOKS) as CreativeAssetKind[]) {
    for (const look of CREATIVE_LOOKS[kind]) {
      const choice = { kind, lookId: look.id, appName: 'Somnia, "sleep" & more' };
      assert.deepEqual(decodeCreativeLookChoice(encodeCreativeLookChoice(choice)), choice);
    }
  }
  // An older or foreign drag without a name still lands, with the name empty.
  assert.deepEqual(decodeCreativeLookChoice('{"kind":"search","lookId":"two-phones"}'), {
    kind: 'search',
    lookId: 'two-phones',
    appName: '',
  });
  for (const raw of ['', 'not json', 'null', '[]', '{"kind":"poster","lookId":"wordmark"}', '{"kind":"header"}', '{"kind":"header","lookId":""}']) {
    assert.equal(decodeCreativeLookChoice(raw), null, raw);
  }
});

test('every design the Header tab offers builds an artboard of its kind at Apple size', () => {
  const look = readProjectLook([], 'Somnia');
  for (const kind of Object.keys(CREATIVE_LOOKS) as CreativeAssetKind[]) {
    const spec = creativeSpec(kind);
    for (const entry of CREATIVE_LOOKS[kind]) {
      const board = buildCreativeBoard(kind, entry.id, look, `palette-${kind}-${entry.id}`);
      assert.equal(board.creativeAsset, kind, entry.id);
      assert.deepEqual(board.size, { width: spec.width, height: spec.height }, entry.id);
      assert.ok(board.elements.length > 0, `${kind}/${entry.id} has something on it`);
    }
  }
});
