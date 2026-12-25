// A line drawn across an artboard with the design's pictures hung on it
// (src/lib/deviceSets/cords.ts), laid out for every device: it still goes
// through what hangs on it, reaches the artboard's edges, and joins the line on
// the next artboard. Modelled on Longcord, whose cord came apart on Android, the
// iPad and the Mac.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ArtboardElement, ArtboardState, ShapeElementProps } from '@/types/artboard';
import { cordOf, cornersOf, curvesOf, pointsOf, type Point } from '@/lib/deviceSets/cords';
import { boardsOnDevice, projectForDevice } from '@/lib/deviceSets/sets';
import { projectArtboards } from '@/lib/i18n/project';
import type { TextMeasure } from '@/lib/deviceSets/layout';
import { DEVICE_FORMAT_PRESETS, type DeviceFormat } from '@/lib/deviceRegistry';
import { elementVisualBounds } from '@/lib/elementGeometry';

const SIZE = { width: 1206, height: 2622 };
const DEVICES: DeviceFormat[] = ['ios-large', 'ipad-pro-13', 'ipad-11', 'android', 'tablet-7', 'tablet-10', 'mac'];

// About half an em a letter, wrapped at the box's width.
const measure: TextMeasure = (el) => {
  const px = el.fontSize / 0.3;
  const perLine = Math.max(1, Math.floor(el.size.width / (px * 0.5)));
  const lines = el.content.split('\n').reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / perLine)), 0);
  return lines * px * (el.lineHeight || 1.2);
};

const base = { rotation: 0, scale: 1 };
const line = (id: string, customPath: string, x: number, y: number, width: number, height: number, extra: object = {}) =>
  ({
    ...base, id, type: 'shape', shapeType: 'custom-svg', name: id, position: { x, y }, size: { width, height },
    fillColor: '#b4582a', strokeColor: '#b4582a', strokeWidth: 9.5, customPath,
    specialProps: { viewBox: `${x} ${y} ${width} ${height}`, strokeOnly: true }, ...extra,
  }) as unknown as ArtboardElement;
const knot = (id: string, x: number, y: number, groupId: string) =>
  ({
    ...base, id, type: 'shape', shapeType: 'circle', position: { x: x - 21, y: y - 21 }, size: { width: 42, height: 42 },
    fillColor: '#5fa8a3', strokeColor: '#5fa8a3', strokeWidth: 0, groupId,
  }) as unknown as ArtboardElement;
const picture = (id: string, x: number, y: number, width: number, height: number) =>
  ({ ...base, id, type: 'image', imageSrc: '/x.png', position: { x, y }, size: { width, height } }) as unknown as ArtboardElement;
const words = (id: string, content: string, x: number, y: number, width: number, height: number, fontSize: number) =>
  ({
    ...base, id, type: 'text', content, position: { x, y }, size: { width, height }, fontSize,
    color: '#111', fontFamily: 'Arial', textAlign: 'left', lineHeight: 1.2,
  }) as unknown as ArtboardElement;
const phone = (id: string, x: number, groupId: string) =>
  ({
    ...base, id, type: 'device', deviceType: 'iphone-15', position: { x, y: 1206 }, size: { width: 660, height: 1386 },
    screenshotSrc: 'asset:a', naturalScreenshotWidth: 1206, naturalScreenshotHeight: 2622, groupId,
  }) as unknown as ArtboardElement;

const FIRST = 'M237.6 857.7Q344.3 943.9 451 1010Q569 1040.3 687 1046Q805 1040.3 923 1010Q1174.5 1380.7 1426 1640';
const SECOND = 'M-283 1010Q-31.5 1380.7 220 1640Q399 1348.2 578 1000Q814 1049 1050 1000Q1241 1032.1 1432 1000';

/** Two artboards one cord runs across, from the main phone on the first. */
function design(): ArtboardState[] {
  const board = (id: string, elements: ArtboardElement[]) =>
    ({ id, name: id, position: { x: 0, y: 0 }, size: SIZE, backgroundColor: '#fff', zoom: 1, elements }) as unknown as ArtboardState;
  return [
    board('one', [
      words('title-1', 'Use your number', 72, 200, 1082, 170, 38),
      line('cord-1', FIRST, 228.1, 848.2, 1207.4, 801.3),
      picture('main', 39, 778, 239, 308),
      words('main-name', 'Main phone', -2, 1103, 320, 57, 11),
      phone('phone-1', 357, 'g1'),
      knot('a1', 451, 1010, 'g1'),
      knot('b1', 923, 1010, 'g1'),
    ]),
    board('two', [
      words('title-2', 'Answer on any', 72, 200, 1082, 170, 38),
      line('cord-2', SECOND, -292.5, 990.5, 1734, 659),
      phone('phone-2', 484, 'g2'),
      knot('a2', 578, 1000, 'g2'),
      knot('b2', 1050, 1000, 'g2'),
      picture('guide', 54, 1603, 440, 568),
    ]),
  ];
}

const find = (board: ArtboardState, id: string) => board.elements.find((el) => el.id === id)!;

/** The cord's own points on its artboard. */
function drawn(board: ArtboardState, id: string): Point[] {
  const el = find(board, id) as ShapeElementProps;
  const [vx, vy, vw, vh] = String(el.specialProps!.viewBox).split(' ').map(Number);
  const scale = el.scale || 1;
  return pointsOf(curvesOf(el.customPath!)!).map((p) => ({
    x: el.position.x + ((p.x - vx) / vw) * el.size.width * scale,
    y: el.position.y + ((p.y - vy) / vh) * el.size.height * scale,
  }));
}

const nearest = (points: Point[], to: Point) => Math.min(...points.map((p) => Math.hypot(p.x - to.x, p.y - to.y)));
const middle = (el: ArtboardElement): Point => {
  const box = elementVisualBounds(el);
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};
function heightAt(points: Point[], x: number): number | null {
  for (let i = 1; i < points.length; i += 1) {
    const [a, b] = [points[i - 1], points[i]];
    if ((a.x - x) * (b.x - x) <= 0 && a.x !== b.x) return a.y + ((b.y - a.y) * (x - a.x)) / (b.x - a.x);
  }
  return null;
}

function assertWhole(boards: ArtboardState[], label: string) {
  const [one, two] = boards;
  const width = one.size.width;
  const [first, second] = [drawn(one, 'cord-1'), drawn(two, 'cord-2')];
  const near = width * 0.012;
  for (const [board, points, ids] of [[one, first, ['a1', 'b1']], [two, second, ['a2', 'b2']]] as const) {
    for (const id of ids) assert.ok(nearest(points, middle(find(board, id))) < near, `${label}: the cord leaves ${id}`);
  }
  // It starts at the main phone, as in the design, and the name stays under it.
  const main = elementVisualBounds(find(one, 'main'));
  const start = first[0];
  assert.ok(start.x > main.x && start.x < main.x + main.width + near && start.y > main.y && start.y < main.y + main.height, `${label}: the cord lets go of the main phone`);
  const name = middle(find(one, 'main-name'));
  assert.ok(name.y > main.y + main.height && name.x > main.x && name.x < main.x + main.width, `${label}: the name left the main phone`);
  // The guide holds the cord by its hand.
  const guide = elementVisualBounds(find(two, 'guide'));
  assert.ok(second.some((p) => p.x > guide.x && p.x < guide.x + guide.width && Math.abs(p.y - guide.y) < guide.height * 0.12), `${label}: the guide lets go`);
  const out = heightAt(first, width);
  const back = heightAt(second, 0);
  assert.ok(out !== null && back !== null, `${label}: the cord stops short of the edge`);
  assert.ok(Math.abs(out - back) < 2, `${label}: ${out} meets ${back}`);
  assert.ok(heightAt(second, width) !== null, `${label}: the cord stops short of the right edge`);
}

test('the design itself passes the checks', () => assertWhole(design(), 'design'));

for (const format of DEVICES) {
  test(`a cord stays whole and joins the next artboard on ${format}`, () => {
    const boards = design();
    assertWhole(boardsOnDevice(boards, boards, format, null, { measure }), format);
  });

  test(`shrunk to fit, a cord still reaches the edges on ${format}`, () => {
    const boards = design().map((board) => ({ ...board, deviceSets: { [format]: { layout: 'scaled' as const } } }));
    assertWhole(boardsOnDevice(boards, boards, format, null, { measure }), format);
  });
}

for (const [format, width, height] of [['ipad-pro-13', 2064, 2752], ['mac', 2560, 1600]] as const) {
  test(`with a screenshot from the device, what hangs on the cord still does on ${format}`, () => {
    const boards = design().map((board, i) => ({
      ...board,
      deviceSets: {
        [format]: { screens: { [`phone-${i + 1}`]: { screenshotSrc: 'asset:b', naturalScreenshotWidth: width, naturalScreenshotHeight: height } } },
      },
    })) as ArtboardState[];
    const laidOut = boardsOnDevice(boards, boards, format, null, { measure });
    assert.notEqual((find(laidOut[0], 'phone-1') as { deviceType?: string }).deviceType, 'iphone-15');
    assertWhole(laidOut, format);
  });
}

test('on the Mac the cord runs over the text, not through it', () => {
  const boards = design();
  const two = boardsOnDevice(boards, boards, 'mac', null, { measure })[1];
  const title = elementVisualBounds(find(two, 'title-2'));
  const over = drawn(two, 'cord-2').filter((p) => p.x > title.x && p.x < title.x + title.width);
  assert.ok(over.length > 0 && over.every((p) => p.y < title.y), 'the cord crosses the headline');
});

/** The design in Arabic: every picture and the line itself mirrored left to right. */
function mirrored(): ArtboardState[] {
  const flip = (path: string) => path.replace(/(-?[\d.]+) (-?[\d.]+)/g, (_, x, y) => `${Math.round((SIZE.width - Number(x)) * 10) / 10} ${y}`);
  const detached = (extra: string[] = []) => ['position', ...extra];
  const boards = design();
  boards.forEach((board) => {
    const rows: Record<string, object> = {};
    for (const el of board.elements) {
      if (el.type === 'text' && el.id.startsWith('title')) continue;
      const shape = el as ShapeElementProps;
      const position = { x: Math.round((SIZE.width - el.position.x - el.size.width) * 10) / 10, y: el.position.y };
      rows[el.id] = shape.customPath
        ? {
            position,
            customPath: flip(shape.customPath),
            specialProps: { ...shape.specialProps, viewBox: `${position.x} ${position.y} ${el.size.width} ${el.size.height}` },
            detached: detached(['customPath', 'specialProps']),
          }
        : { position, detached: detached() };
    }
    board.localized = { 'ar-SA': rows } as unknown as ArtboardState['localized'];
    board.localization = { baseLocale: 'en-US', locales: [{ code: 'ar-SA' }] } as unknown as ArtboardState['localization'];
  });
  return boards;
}

/** Every knot on the cord, and the cord out to the edge the two artboards share. */
function assertMirrored([one, two]: ArtboardState[], label: string) {
  const width = one.size.width;
  const [first, second] = [drawn(one, 'cord-1'), drawn(two, 'cord-2')];
  for (const id of ['a1', 'b1']) assert.ok(nearest(first, middle(find(one, id))) < width * 0.012, `${label}: the cord leaves ${id}`);
  for (const id of ['a2', 'b2']) assert.ok(nearest(second, middle(find(two, id))) < width * 0.012, `${label}: the cord leaves ${id}`);
  assert.ok(middle(find(two, 'guide')).x > middle(find(two, 'phone-2')).x, `${label}: the guide is not on its own side`);
  const [out, back] = [heightAt(first, 0), heightAt(second, width)];
  assert.ok(out !== null && back !== null && Math.abs(out - back) < 2, `${label}: ${out} meets ${back}`);
}

for (const format of DEVICES) {
  test(`a language that mirrors the design keeps its own cord on ${format}`, () => {
    const boards = mirrored();
    const shown = projectArtboards(boards, 'ar-SA');
    assertMirrored(shown, 'as designed');
    assertMirrored(boardsOnDevice(boards, shown, format, 'ar-SA', { measure }), format);
    // The main language is not touched by it.
    assertWhole(boardsOnDevice(boards, boards, format, null, { measure }), format);
  });

  test(`a project made for ${format} has the cord whole in every language`, () => {
    const made = projectForDevice(mirrored(), format, measure);
    assertWhole(made, format);
    assertMirrored(projectArtboards(made, 'ar-SA'), format);
  });
}

const SHOTS = [['ipad-pro-13', 2064, 2752], ['ipad-11', 2064, 2752], ['tablet-7', 1200, 2000], ['tablet-10', 1600, 2560], ['mac', 2560, 1600]] as const;

/** The design with a screenshot from the device in each frame. */
function withShots(boards: ArtboardState[], format: DeviceFormat, width: number, height: number): ArtboardState[] {
  return boards.map((board, i) => ({
    ...board,
    deviceSets: { [format]: { screens: { [`phone-${i + 1}`]: { screenshotSrc: 'asset:b', naturalScreenshotWidth: width, naturalScreenshotHeight: height } } } },
  })) as ArtboardState[];
}

const apart = (a: ArtboardElement, b: ArtboardElement) => {
  const [p, q] = [elementVisualBounds(a), elementVisualBounds(b)];
  return p.x + p.width <= q.x + 1 || q.x + q.width <= p.x + 1 || p.y + p.height <= q.y + 1 || q.y + q.height <= p.y + 1;
};

for (const [format, width, height] of SHOTS) {
  test(`a tablet or computer on the cord is as large as the phone was, clear of the rest, on ${format}`, () => {
    const boards = withShots(design(), format, width, height);
    const [one, two] = boardsOnDevice(boards, boards, format, null, { measure });
    const [a, b] = [elementVisualBounds(find(one, 'phone-1')), elementVisualBounds(find(two, 'phone-2'))];
    const { width: W, height: H } = one.size;
    assert.ok(a.height > H * 0.4, `${format}: the device is ${Math.round((a.height / H) * 100)}% of the height`);
    assert.ok(Math.abs(a.height - b.height) < 2 && Math.abs(a.y - b.y) < 2, `${format}: the devices differ from artboard to artboard`);
    // The guide hangs at the left, so the device stands at the right.
    assert.ok(b.x + b.width / 2 > W / 2, `${format}: the device is on the guide's side`);
    for (const id of ['a2', 'b2', 'phone-2', 'title-2']) assert.ok(apart(find(two, 'guide'), find(two, id)), `${format}: the guide is over ${id}`);
    for (const id of ['phone-2', 'a2', 'b2']) assert.ok(apart(find(two, 'title-2'), find(two, id)), `${format}: the title is over ${id}`);
    // The titles start at one margin and stay on the artboard.
    const titles = [find(one, 'title-1'), find(two, 'title-2')].map(elementVisualBounds);
    assert.ok(Math.abs(titles[0].x - titles[1].x) < 1 && titles[0].x > 0 && titles[0].x < W * 0.1, `${format}: the titles start at ${titles.map((t) => t.x)}`);
  });

  test(`text read from the right keeps to the right margin on ${format}`, () => {
    const boards = mirrored();
    boards.forEach((board, i) => {
      // As the app stores it: 'left' is the side the language starts on.
      Object.assign(board.localized!['ar-SA'], { [`title-${i + 1}`]: { content: 'استخدم رقمك' } });
    });
    const withThem = withShots(boards, format, width, height);
    const shown = projectArtboards(withThem, 'ar-SA');
    const [one, two] = boardsOnDevice(withThem, shown, format, 'ar-SA', { measure });
    assertMirrored([one, two], format);
    const titles = [find(one, 'title-1'), find(two, 'title-2')].map(elementVisualBounds);
    const W = one.size.width;
    for (const title of titles) {
      const gap = W - title.x - title.width;
      assert.ok(gap > 0 && gap < W * 0.1, `${format}: ${Math.round(gap)} from the right edge`);
    }
    const device = elementVisualBounds(find(two, 'phone-2'));
    assert.ok(device.x + device.width / 2 < W / 2, `${format}: the device is on the guide's side`);
  });

  test(`the guide holds the cord at its corner on ${format}`, () => {
    // Where the corner is in the guide's box: the same place as in the design.
    const inHand = (board: ArtboardState) => {
      const el = find(board, 'cord-2') as ShapeElementProps;
      const [vx, vy] = String(el.specialProps!.viewBox).split(' ').map(Number);
      const guide = elementVisualBounds(find(board, 'guide'));
      const scale = el.scale || 1;
      const vw = Number(String(el.specialProps!.viewBox).split(' ')[2]);
      const unit = (el.size.width * scale) / vw;
      const corners = cornersOf(curvesOf(el.customPath!)!).map((p) => ({
        x: (el.position.x + (p.x - vx) * unit - guide.x) / guide.width,
        y: (el.position.y + (p.y - vy) * unit - guide.y) / guide.height,
      }));
      return corners.filter((p) => p.x > 0 && p.x < 1 && p.y < 0.5).sort((a, b) => b.y - a.y)[0];
    };
    const boards = withShots(design(), format, width, height);
    const [was, now] = [inHand(design()[1]), inHand(boardsOnDevice(boards, boards, format, null, { measure })[1])];
    assert.ok(now, `${format}: the cord has no corner in the guide's hand`);
    assert.ok(Math.abs(was.x - now.x) < 0.02 && Math.abs(was.y - now.y) < 0.02, `${format}: the corner moved from ${was.x.toFixed(2)} to ${now.x.toFixed(2)} across the guide`);
  });

  test(`tags on the cord stay evenly apart on ${format}`, () => {
    const boards = withShots(design(), format, width, height);
    // Three tags between the knots of the second artboard, the first two close together.
    const tags = [[620, 120], [745, 150], [905, 100]] as const;
    tags.forEach(([x, wide], i) => boards[1].elements.push(picture(`tag-${i}`, x, 1035, wide, 60)));
    const [, two] = boardsOnDevice(boards, boards, format, null, { measure });
    const share = (list: number[]) => (list[1] - list[0]) / (list[2] - list[0]);
    const before = share(tags.map(([x, wide]) => x + wide / 2));
    const after = share(tags.map((_, i) => middle(find(two, `tag-${i}`)).x));
    assert.ok(Math.abs(before - after) < 0.02, `${format}: the middle tag moved from ${before.toFixed(2)} to ${after.toFixed(2)} of the way`);
  });
}

/** An artboard with a picture across it, past both side edges, that the cord runs over. */
function across(title: ArtboardElement[], line2: string): ArtboardState[] {
  const elements = [
    ...title,
    words('line', line2, 62, 586, 1082, 82, 15),
    { ...picture('paper', -72, 608, 1350, 624), objectFit: 'fill' } as ArtboardElement,
    line('cord-4', 'M-236 1640Q65 1380 367 1135Q603 1175 839 1135Q1141 1380 1442 1640', -245, 1126, 1696, 523),
    phone('phone-4', 273, 'g4'),
    knot('a4', 367, 1135, 'g4'),
    knot('b4', 839, 1135, 'g4'),
  ];
  return [{ id: 'four', name: 'four', position: { x: 0, y: 0 }, size: SIZE, backgroundColor: '#111', zoom: 1, elements } as unknown as ArtboardState];
}

test('a picture made smaller for the text keeps the edge the text does not start from', () => {
  const on = (boards: ArtboardState[]) => {
    const [board] = boardsOnDevice(boards, boards, 'android', null, { measure });
    const paper = find(board, 'paper');
    const width = paper.size.width * (paper.scale ?? 1);
    assert.ok(width < board.size.width, 'the picture was not made smaller, so this shows nothing');
    return { left: paper.position.x, right: board.size.width - paper.position.x - width };
  };
  const english = on(across([words('title', 'Copy your bank codes', 62, 200, 1082, 340, 48)], 'See the code in big numbers'));
  const arabic = on(across([words('title', 'انسخ رموز البنك', 62, 200, 1082, 340, 48)], 'شاهد الرمز بأرقام كبيرة'));
  assert.ok(english.right < 0 && english.left > 0, `English: ${JSON.stringify(english)}`);
  // Read from the right, it runs off the left edge.
  assert.ok(arabic.left < 0 && arabic.right > 0, `Arabic: ${JSON.stringify(arabic)}`);
});

test('a headline in two texts on one line keeps to the margin of the text under it', () => {
  const centred = (id: string, content: string, x: number, width: number) => ({ ...words(id, content, x, 252, width, 193, 24), textAlign: 'center' }) as ArtboardElement;
  const boards = across([centred('first', 'اپنا نمبر مزید ڈیوائسز پر', 478, 694), centred('second', 'استعمال کریں', 37, 509)], 'اپنے مین فون سے کالز');
  const [board] = boardsOnDevice(boards, boards, 'android', null, { measure });
  const right = (id: string) => find(board, id).position.x + find(board, id).size.width * (find(board, id).scale ?? 1);
  // In the design the headline's box ends 28 px nearer the edge than the line's.
  const off = right('first') - right('line');
  assert.ok(off > 0 && off < 40, `the headline ends ${Math.round(off)} px past the line`);
});

test('a centred headline made of left-aligned texts stays centred on a design with no cord', () => {
  // Orlume's third artboard: "Press play," over "it" and "moves.", each in a
  // left-aligned box of its own, together in the middle of the artboard.
  const headline = [words('first', 'Press play,', 289, 91, 632, 158, 35.7), words('it', 'it', 110, 200, 171, 288, 65.4), words('moves', 'moves.', 307, 200, 804, 288, 65.4)];
  assert.ok(headline.every((el) => (el as { textAlign?: string }).textAlign === 'left'));
  const boards = [{ id: 'plain', name: 'plain', size: SIZE, backgroundColor: '#111111', elements: [...headline, picture('film', 253, 700, 700, 1500)] }] as unknown as ArtboardState[];
  for (const format of DEVICES.filter((one) => one !== 'mac')) {
    const [board] = boardsOnDevice(boards, boards, format, null, { measure });
    const it = find(board, 'it');
    const moves = find(board, 'moves');
    const middle = (it.position.x + moves.position.x + moves.size.width * (moves.scale ?? 1)) / 2;
    // The design's own is 7.5 px right of the middle.
    assert.ok(Math.abs(middle / board.size.width - 0.5) < 0.012, `${format}: the headline's middle is at ${(middle / board.size.width).toFixed(3)}`);
  }
});

test('a curve on the phone with nothing hung on it moves with the phone', () => {
  const [one] = design();
  const boards = [{ ...one, elements: one.elements.filter((el) => ['title-1', 'cord-1', 'phone-1'].includes(el.id)) }];
  const [laidOut] = boardsOnDevice(boards, boards, 'ipad-pro-13', null, { measure });
  assert.equal((find(laidOut, 'cord-1') as ShapeElementProps).customPath, FIRST);
});

test('only one open line that leaves by a side edge once is a cord', () => {
  const cord = line('c', FIRST, 228.1, 848.2, 1207.4, 801.3);
  assert.ok(cordOf(cord, SIZE));
  const without = (extra: object) => cordOf({ ...cord, ...extra } as ArtboardElement, SIZE);
  assert.equal(without({ hidden: true }), null);
  assert.equal(without({ rotation: 10 }), null);
  assert.equal(without({ spanArtboards: true }), null);
  assert.equal(without({ specialProps: { viewBox: '228.1 848.2 1207.4 801.3' } }), null);
  assert.equal(without({ position: { x: 0, y: 848 }, size: { width: 1200, height: 800 } }), null);
  // Out over the edge and back again, like a circle hung on it.
  assert.equal(without({ customPath: 'M600 900L1400 1000L600 1100' }), null);
});

test('reads every way a line is written, and refuses what is not one line', () => {
  const ends = (path: string) => {
    const curves = curvesOf(path)!;
    return curves[curves.length - 1][3];
  };
  assert.deepEqual(ends('M10 10 20 20'), { x: 20, y: 20 });
  assert.deepEqual(ends('m10 10l5 5h5v-5'), { x: 20, y: 10 });
  assert.deepEqual(ends('M0,0c1,1,2,2,3,3s1-1,2-2'), { x: 5, y: 1 });
  assert.deepEqual(ends('M0 0q5 5 10 0t10 0'), { x: 20, y: 0 });
  for (const path of ['', 'L5 5', 'M0 0L5 5Z', 'M0 0A5 5 0 0 1 9 9', 'M0 0L5 5M6 6L7 7', 'M0 0L5', 'M5 5']) assert.equal(curvesOf(path), null, path);
});

test('the sizes under test are every size but the design\'s own', () => {
  assert.deepEqual(DEVICE_FORMAT_PRESETS.map((p) => p.id).filter((id) => DEVICES.includes(id)).sort(), [...DEVICES].sort());
});
