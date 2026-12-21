// How the 3D renderers read an element's place off the page
// (src/components/open-screenshot-generator/elements/boardCrop.ts). A computed
// style it can't follow must give null, so the device is drawn whole: reading
// a scale or a mirror as a plain turn would crop the wrong part of it.

import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { readOnlyRatio, shiftOf, turnOf, watchBoardCrop } from '@/components/open-screenshot-generator/elements/boardCrop';

const near = (actual: number, expected: number, within = 1e-9) =>
  assert.ok(Math.abs(actual - expected) <= within, `${actual} is not within ${within} of ${expected}`);

test('a box with no transform, or only a shift, has no turn', () => {
  assert.deepEqual(turnOf('none'), { rotation: 0, dx: 0, dy: 0 });
  assert.deepEqual(turnOf(''), { rotation: 0, dx: 0, dy: 0 });
  assert.deepEqual(turnOf('matrix(1, 0, 0, 1, 12, -7.5)'), { rotation: 0, dx: 12, dy: -7.5 });
});

test('a turned box gives its angle and shift', () => {
  const at = (deg: number, dx = 0, dy = 0) => {
    const r = (deg * Math.PI) / 180;
    return `matrix(${Math.cos(r)}, ${Math.sin(r)}, ${-Math.sin(r)}, ${Math.cos(r)}, ${dx}, ${dy})`;
  };
  const twenty = turnOf(at(20, 3, 4));
  assert.ok(twenty);
  near(twenty.rotation, 20, 1e-6);
  assert.equal(twenty.dx, 3);
  assert.equal(twenty.dy, 4);
  const back = turnOf(at(-90));
  assert.ok(back);
  near(back.rotation, -90, 1e-6);
  // How a browser writes a quarter turn.
  const quarter = turnOf('matrix(0, 1, -1, 0, 0, 0)');
  assert.ok(quarter);
  near(quarter.rotation, 90, 1e-6);
});

test('a scale, a skew, a mirror or a 3D transform is not read', () => {
  assert.equal(turnOf('matrix(2, 0, 0, 2, 0, 0)'), null);
  assert.equal(turnOf('matrix(1, 0, 0.3, 1, 0, 0)'), null);
  assert.equal(turnOf('matrix(-1, 0, 0, 1, 0, 0)'), null);
  assert.equal(turnOf('matrix(1, 0, 0, -1, 0, 0)'), null);
  assert.equal(turnOf('matrix3d(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1)'), null);
  assert.equal(turnOf('matrix(1, 0, 0, 1, NaN, 0)'), null);
});

test("a group drag's translate is read in pixels only", () => {
  assert.deepEqual(shiftOf(undefined), { dx: 0, dy: 0 });
  assert.deepEqual(shiftOf('none'), { dx: 0, dy: 0 });
  assert.deepEqual(shiftOf('300px 200px'), { dx: 300, dy: 200 });
  assert.deepEqual(shiftOf('-12.5px'), { dx: -12.5, dy: 0 });
  assert.deepEqual(shiftOf('1e-5px -3px'), { dx: 1e-5, dy: -3 });
  // A depth or a share of the box would move it in a way the crop can't follow.
  assert.equal(shiftOf('10px 20px 5px'), null);
  assert.equal(shiftOf('50% 0px'), null);
  assert.equal(shiftOf('calc(10px + 5%)'), null);
});

test('a read-only board draws within a budget, and never under a quarter', () => {
  // A small part keeps the ratio it would get on the canvas.
  assert.equal(readOnlyRatio(2, 500 * 500), 2);
  // Four times the budget's area halves each side.
  near(readOnlyRatio(2, 16_000_000), 0.5);
  // A huge one stops at a quarter.
  assert.equal(readOnlyRatio(2, 1_000_000_000), 0.25);
  // Nothing drawn at all still gives a usable ratio.
  assert.equal(readOnlyRatio(1.5, 0), 1.5);
});

// The watch itself, on a stand-in page built the way the editor builds an
// element: the board, the element's box (moved by a drag), the wrapper that
// carries its shadow and blur (DraggableElement), the 3D holder
// (DeviceFrameElement) and the renderer's mount. Styles are set the way React
// sets them, and each change reaches the observers watching that node.

interface PageNode {
  parentElement: PageNode | null;
  offsetParent: PageNode | null;
  offsetLeft: number;
  offsetTop: number;
  clientWidth: number;
  clientHeight: number;
  style: Record<string, string>;
  className: string;
  isBoard: boolean;
  closest(selector: string): PageNode | null;
}

/** What a class sets, for the test of a filter that comes from a class. */
const CLASS_RULES: Record<string, Record<string, string>> = {
  'soft-glow': { filter: 'drop-shadow(rgba(0, 0, 0, 0.5) 0px 0px 30px)' },
};

function pageNode(parent: PageNode | null, offsetParent: PageNode | null, width: number, height: number): PageNode {
  return {
    parentElement: parent,
    offsetParent,
    offsetLeft: 0,
    offsetTop: 0,
    clientWidth: width,
    clientHeight: height,
    style: {},
    className: '',
    isBoard: false,
    closest() {
      for (let node: PageNode | null = this; node; node = node.parentElement) if (node.isBoard) return node;
      return null;
    },
  };
}

/** A computed style: a class's rules, then the node's own style over them. */
function computedStyle(node: PageNode) {
  const fromClasses = Object.assign({}, ...node.className.split(/\s+/).map((name) => CLASS_RULES[name] ?? {}));
  const all: Record<string, string> = { ...fromClasses, ...node.style };
  return {
    transform: all.transform ?? 'none',
    translate: all.translate ?? 'none',
    rotate: all.rotate ?? 'none',
    scale: all.scale ?? 'none',
    filter: all.filter ?? 'none',
    transformOrigin: all.transformOrigin ?? `${node.clientWidth / 2}px ${node.clientHeight / 2}px`,
  };
}

class PageObserver {
  static all = new Set<PageObserver>();
  watching = new Map<PageNode, readonly string[]>();
  constructor(readonly callback: () => void) {
    PageObserver.all.add(this);
  }
  observe(node: PageNode, options: { attributeFilter?: string[] }) {
    this.watching.set(node, options.attributeFilter ?? []);
  }
  disconnect() {
    this.watching.clear();
    PageObserver.all.delete(this);
  }
}

/** Changes a node's style or class, and tells each observer watching that attribute on it. */
function change(node: PageNode, attribute: 'style' | 'class', apply: () => void) {
  apply();
  for (const observer of PageObserver.all) if (observer.watching.get(node)?.includes(attribute)) observer.callback();
}

const pageGlobals = ['window', 'getComputedStyle', 'MutationObserver'] as const;
const savedGlobals = pageGlobals.map((name) => Object.getOwnPropertyDescriptor(globalThis, name));

afterEach(() => {
  pageGlobals.forEach((name, i) => {
    const saved = savedGlobals[i];
    if (saved) Object.defineProperty(globalThis, name, saved);
    else Reflect.deleteProperty(globalThis, name);
  });
  PageObserver.all.clear();
});

/** Frames and timers the test runs by hand. */
function usePage() {
  const frames = new Map<number, () => void>();
  const timers = new Map<number, { at: number; run: () => void }>();
  let ids = 0;
  let now = 0;
  const page = {
    requestAnimationFrame: (run: () => void) => (frames.set(++ids, run), ids),
    cancelAnimationFrame: (id: number) => void frames.delete(id),
    setTimeout: (run: () => void, ms = 0) => (timers.set(++ids, { at: now + ms, run }), ids),
    clearTimeout: (id: number) => void timers.delete(id),
  };
  const define = (name: string, value: unknown) => Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  define('window', page);
  define('getComputedStyle', computedStyle);
  define('MutationObserver', PageObserver);
  return {
    /** Runs the frames asked for so far. */
    frame() {
      const due = [...frames.values()];
      frames.clear();
      for (const run of due) run();
    },
    /** Lets `ms` go by, running the timers that come due. */
    wait(ms: number) {
      now += ms;
      for (const [id, timer] of [...timers]) {
        if (timer.at > now) continue;
        timers.delete(id);
        timer.run();
      }
    },
  };
}

/**
 * The editor's element on a 1206 x 2622 board, its box at (x, y): board, box,
 * the shadow wrapper, the 3D holder and the mount. On a read-only board
 * (StaticArtboard) the shadow sits on the box itself; here it is the wrapper.
 */
function editorElement(x: number, y: number, width = 900, height = 1800) {
  const board = pageNode(null, null, 1206, 2622);
  board.isBoard = true;
  const box = pageNode(board, board, width, height);
  box.offsetLeft = x;
  box.offsetTop = y;
  const wrapper = pageNode(box, box, width, height);
  const holder = pageNode(wrapper, box, width, height);
  const mount = pageNode(holder, holder, width, height);
  return { board, box, wrapper, holder, mount };
}

/** A renderer's use of the watch: it draws once, and again whenever the watch asks. */
function drawDevice(mount: PageNode) {
  let draws = 0;
  const crop = watchBoardCrop(mount as unknown as HTMLElement, {
    enabled: () => true,
    idle: () => true,
    redraw: () => {
      draws++;
      crop.next(mount.clientWidth, mount.clientHeight);
    },
  });
  crop.next(mount.clientWidth, mount.clientHeight);
  return { crop, draws: () => draws };
}

test('a shadow or blur changed on a cropped phone draws the part it carries onto the board', () => {
  const page = usePage();
  // A phone 30 px past the board's right edge: only the 2% edge room is drawn.
  const { wrapper, mount } = editorElement(1236, 400);
  const device = drawDevice(mount);
  assert.deepEqual(device.crop.drawn, { left: 0, top: 0, width: 23, height: 1800 });

  // A shadow cast 90 px back towards the board reaches 90 + 3 x 40 = 210 px.
  change(wrapper, 'style', () => (wrapper.style.filter = 'drop-shadow(rgba(0, 0, 0, 0.35) -90px 20px 40px)'));
  page.frame();
  assert.equal(device.draws(), 1, 'the new shadow is drawn at once');
  // With room to keep changing it, most of the box shows, so all of it is drawn...
  assert.equal(device.crop.drawn, null);
  page.wait(400);
  // ...and once it settles, the part the shadow reaches.
  assert.deepEqual(device.crop.drawn, { left: 0, top: 0, width: 233, height: 1800 });

  // A blur on top adds 3 x 50 px more.
  change(wrapper, 'style', () => (wrapper.style.filter = 'drop-shadow(rgba(0, 0, 0, 0.35) -90px 20px 40px) blur(50px)'));
  page.frame();
  page.wait(400);
  assert.deepEqual(device.crop.drawn, { left: 0, top: 0, width: 383, height: 1800 });

  // Taking both off gives the pixels back once it settles.
  const before = device.draws();
  change(wrapper, 'style', () => delete wrapper.style.filter);
  page.frame();
  assert.equal(device.draws(), before, 'a smaller shadow needs nothing drawn at once');
  page.wait(400);
  assert.deepEqual(device.crop.drawn, { left: 0, top: 0, width: 23, height: 1800 });
});

test('a blur alone, set on a phone wholly past the edge, brings it back from a corner pixel', () => {
  const page = usePage();
  const { wrapper, mount } = editorElement(1300, 400);
  const device = drawDevice(mount);
  // Past the edge room as well: one pixel until it is back.
  assert.deepEqual(device.crop.drawn, { left: 0, top: 0, width: 1, height: 1 });
  // A blur of 40 px spreads 120 px each way, 26 px of them onto the board.
  change(wrapper, 'style', () => (wrapper.style.filter = 'blur(40px)'));
  page.frame();
  assert.equal(device.draws(), 1);
  page.wait(400);
  assert.deepEqual(device.crop.drawn, { left: 0, top: 0, width: 79, height: 1800 });
});

test('a filter that comes from a class is watched as well', () => {
  const page = usePage();
  const { wrapper, mount } = editorElement(1236, 400);
  const device = drawDevice(mount);
  change(wrapper, 'class', () => (wrapper.className = 'soft-glow'));
  page.frame();
  assert.equal(device.draws(), 1);
  page.wait(400);
  // 3 x 30 px of glow past the edge room.
  assert.deepEqual(device.crop.drawn, { left: 0, top: 0, width: 113, height: 1800 });
});

test('a mirror set anywhere between the device and its box draws the whole box', () => {
  for (const where of ['mount', 'holder', 'wrapper'] as const) {
    const page = usePage();
    const element = editorElement(1236, 400);
    const device = drawDevice(element.mount);
    // The crop can't follow a mirrored device, so it stops cropping.
    const node = element[where];
    change(node, 'style', () => (node.style.transform = 'matrix(-1, 0, 0, 1, 0, 0)'));
    page.frame();
    assert.equal(device.draws(), 1, `a mirror on the ${where} is drawn at once`);
    assert.equal(device.crop.drawn, null);
    page.wait(400);
    assert.equal(device.crop.drawn, null);
    device.crop.dispose();
  }
});

test('a change that shows nothing new draws nothing', () => {
  const page = usePage();
  const { box, wrapper, mount } = editorElement(1236, 400);
  const device = drawDevice(mount);
  // Selecting the element changes the wrapper's pointer-events. Not a pixel
  // more of the phone shows, so nothing is drawn, then or once it settles.
  change(wrapper, 'style', () => (wrapper.style.pointerEvents = 'auto'));
  page.frame();
  page.wait(400);
  assert.equal(device.draws(), 0);
  assert.deepEqual(device.crop.drawn, { left: 0, top: 0, width: 23, height: 1800 });
  // A move that stays within what was drawn waits until it settles.
  change(box, 'style', () => (box.offsetLeft = 1237));
  page.frame();
  assert.equal(device.draws(), 0);
});

test('a drag that shows more of the box still draws it at once', () => {
  const page = usePage();
  const { box, mount } = editorElement(1236, 400);
  const device = drawDevice(mount);
  change(box, 'style', () => (box.offsetLeft = 900));
  page.frame();
  assert.equal(device.draws(), 1);
  page.wait(400);
  assert.deepEqual(device.crop.drawn, { left: 0, top: 0, width: 359, height: 1800 });
});

test('after dispose nothing is watched', () => {
  usePage();
  const { wrapper, mount } = editorElement(1236, 400);
  const device = drawDevice(mount);
  device.crop.dispose();
  assert.equal(PageObserver.all.size, 0);
  change(wrapper, 'style', () => (wrapper.style.filter = 'blur(40px)'));
  assert.equal(device.draws(), 0);
});
