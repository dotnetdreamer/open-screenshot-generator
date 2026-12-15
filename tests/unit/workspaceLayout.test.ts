// The left side panels and the order of the activity bar's buttons
// (src/lib/workspaceLayout.ts): where a let-go panel settles, how a stored
// layout is read, and how an order from one version of the app fits another.
// One module for the whole file, so the tests that use the store run in
// order, each from where the last left it.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_BAR_ORDER,
  PANEL_SPECS,
  beginPanelDrag,
  cancelPanelDrag,
  dragInOrder,
  endPanelDrag,
  getBarOrder,
  getLayout,
  layoutChanged,
  livePanelTarget,
  livePanelWidth,
  moveInOrder,
  normalizeBarOrder,
  panelState,
  parseLayout,
  resetPanels,
  rubberBand,
  setBarOrder,
  setPanelSize,
  shapeAt,
  snapPanel,
  stepPanel,
  togglePanel,
  updatePanelDrag,
} from '@/lib/workspaceLayout';
import { LAYOUT_BOOT_SCRIPT, LAYOUT_STORAGE_KEY, PALETTE_WIDTH_VAR } from '@/lib/layoutBoot';

const stored = new Map<string, string>();
const page = new EventTarget();
Object.assign(globalThis, {
  window: {
    localStorage: {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => void stored.set(key, value),
      removeItem: (key: string) => void stored.delete(key),
    },
    addEventListener: page.addEventListener.bind(page),
    removeEventListener: page.removeEventListener.bind(page),
  },
});

const spec = { wide: 288, narrow: 184 };

test('a panel put down settles at the nearest stop', () => {
  assert.equal(snapPanel(288, 0, spec), 'wide');
  assert.equal(snapPanel(240, 0, spec), 'wide');
  assert.equal(snapPanel(230, 0, spec), 'narrow');
  assert.equal(snapPanel(184, 0, spec), 'narrow');
  assert.equal(snapPanel(95, 0, spec), 'narrow');
  assert.equal(snapPanel(80, 0, spec), 'hidden');
  assert.equal(snapPanel(0, 0, spec), 'hidden');
  // Moving slowly is still putting it down.
  assert.equal(snapPanel(230, -0.5, spec), 'narrow');
  assert.equal(snapPanel(240, 0.5, spec), 'wide');
});

test('a thrown panel moves one stop in the direction of the throw', () => {
  // A short flick from wide goes to narrow, not past it.
  assert.equal(snapPanel(270, -1.5, spec), 'narrow');
  // A fast drag that ends just short of narrow lands on it.
  assert.equal(snapPanel(190, -2, spec), 'narrow');
  // Past narrow, the throw goes on to hidden.
  assert.equal(snapPanel(150, -2, spec), 'hidden');
  assert.equal(snapPanel(0, -2, spec), 'hidden');
  // Out from hidden with a flick: the narrow stop first.
  assert.equal(snapPanel(20, 2, spec), 'narrow');
  assert.equal(snapPanel(200, 2, spec), 'wide');
  assert.equal(snapPanel(300, 2, spec), 'wide');
  // A broken speed counts as none.
  assert.equal(snapPanel(240, NaN, spec), 'wide');
});

test('every view has its stops, wide above narrow above nothing', () => {
  for (const [view, { wide, narrow }] of Object.entries(PANEL_SPECS)) {
    assert.ok(wide > narrow && narrow > 0, view);
  }
});

test('past the wide stop the edge follows less and less, and never past 40 pixels', () => {
  assert.equal(rubberBand(200, spec), 200);
  assert.equal(rubberBand(-20, spec), 0);
  const a = rubberBand(320, spec) - 288;
  const b = rubberBand(400, spec) - 288;
  assert.ok(a > 0 && a < 32);
  assert.ok(b > a && b < 40);
});

test('the content lays out in two columns from halfway between the stops', () => {
  assert.equal(shapeAt(236, spec), 'wide');
  assert.equal(shapeAt(235, spec), 'narrow');
  assert.equal(shapeAt(0, spec), 'narrow');
});

test('an order from another version keeps what it knows and takes in what is new', () => {
  assert.deepEqual(normalizeBarOrder(null), [...DEFAULT_BAR_ORDER]);
  assert.deepEqual(normalizeBarOrder('editor'), [...DEFAULT_BAR_ORDER]);
  const defaults = ['a', 'b', '|', 'c'];
  assert.deepEqual(normalizeBarOrder(['c', 'gone', 'a', 'c', '|', 'b'], defaults), ['c', 'a', '|', 'b']);
  // New since the order was stored: after the name before it by default, or first.
  assert.deepEqual(normalizeBarOrder(['b', '|'], defaults), ['a', 'b', '|', 'c']);
  assert.deepEqual(normalizeBarOrder(['|', 'c'], defaults), ['a', 'b', '|', 'c']);
  assert.deepEqual(normalizeBarOrder(['c', '|', 'a'], defaults), ['c', '|', 'a', 'b']);
});

test('a button moves to a place counted without itself', () => {
  assert.deepEqual(moveInOrder(['a', 'b', 'c'], 'a', 2), ['b', 'c', 'a']);
  assert.deepEqual(moveInOrder(['a', 'b', 'c'], 'c', 0), ['c', 'a', 'b']);
  assert.deepEqual(moveInOrder(['a', 'b', 'c'], 'b', 99), ['a', 'c', 'b']);
  assert.deepEqual(moveInOrder(['a', 'b', 'c'], 'missing', 0), ['a', 'b', 'c']);
});

/** The slots of the bar from their heights, spaced as the bar draws them: 2 pixels apart, and 4 more on both sides of the line. */
function slotsOf(heights: number[]): Array<{ top: number; height: number }> {
  let top = 8;
  return heights.map((height) => {
    const margin = height === LINE ? 4 : 0;
    const slot = { top: top + margin, height };
    top += height + 2 * margin + 2;
    return slot;
  });
}
const LINE = 1;
/** Buttons with a name on one line and on two, and the line, in the order a new install has them. */
const BAR = [51, 64, 64, 51, 64, LINE, 51, 51, 51];

test('a dragged button can take every place, whatever stands at the ends', () => {
  for (const heights of [BAR, [...BAR].reverse(), [51, 64], [64, 51], [51, LINE, 64], [64, LINE, 51], [51, 51, 51]]) {
    const slots = slotsOf(heights);
    heights.forEach((height, from) => {
      if (height === LINE) return;
      const places: number[] = [];
      for (let dy = -700; dy <= 700; dy++) {
        const { index } = dragInOrder(slots, from, dy);
        if (index !== places[places.length - 1]) places.push(index);
      }
      // Each one once, in order: further never lands nearer.
      assert.deepEqual(places, heights.map((_, at) => at), `${heights} from ${from}`);
    });
  }
});

test('a dragged button stops at the ends, and a slip leaves it where it is', () => {
  const slots = slotsOf(BAR);
  // Capture screenshots is taller than Editor, and Website as tall as SEO.
  assert.deepEqual(dragInOrder(slots, 1, -700), { dy: -53, index: 0 });
  assert.deepEqual(dragInOrder(slots, 7, 700), { dy: 53, index: 8 });
  // Store compliance, with the line 7 pixels under it, and Discover under that.
  assert.deepEqual(dragInOrder(slots, 4, 19), { dy: 19, index: 4 });
  assert.deepEqual(dragInOrder(slots, 4, 20), { dy: 20, index: 5 });
  assert.deepEqual(dragInOrder(slots, 6, -19), { dy: -19, index: 6 });
  assert.deepEqual(dragInOrder(slots, 6, -20), { dy: -20, index: 5 });
  // Past the middle of the next button, not before it.
  assert.equal(dragInOrder(slots, 0, 34).index, 0);
  assert.equal(dragInOrder(slots, 0, 35).index, 1);
});

test('a stored layout is read as far as it makes sense', () => {
  assert.deepEqual(parseLayout(null), { panels: {}, barOrder: null });
  assert.deepEqual(
    parseLayout({
      panels: {
        editor: { size: 'narrow', lastOpen: 'narrow' },
        growth: { size: 'hidden' },
        seo: { size: 'huge' },
        unknown: { size: 'wide', lastOpen: 'wide' },
      },
      barOrder: [...DEFAULT_BAR_ORDER],
    }),
    { panels: { editor: { size: 'narrow', lastOpen: 'narrow' }, growth: { size: 'hidden', lastOpen: 'wide' } }, barOrder: null }
  );
});

test('a panel remembers the size it opens to again', () => {
  stored.clear();
  assert.deepEqual(panelState('editor'), { size: 'wide', lastOpen: 'wide' });
  stepPanel('editor', -1);
  assert.equal(panelState('editor').size, 'narrow');
  stepPanel('editor', -1);
  assert.deepEqual(panelState('editor'), { size: 'hidden', lastOpen: 'narrow' });
  stepPanel('editor', -1);
  assert.equal(panelState('editor').size, 'hidden');
  togglePanel('editor');
  assert.equal(panelState('editor').size, 'narrow');
  // Kept in storage for the next start.
  assert.deepEqual(JSON.parse(stored.get('open-screenshot-generator.workspace-layout')!).panels.editor, {
    size: 'narrow',
    lastOpen: 'narrow',
  });
  setPanelSize('growth', 'hidden');
  assert.ok(layoutChanged());
  resetPanels();
  assert.ok(!layoutChanged());
  assert.deepEqual(panelState('editor'), { size: 'wide', lastOpen: 'wide' });
});

test('a drag shows where it would land, and lands there', () => {
  beginPanelDrag('editor', 288);
  updatePanelDrag(200, -0.2);
  assert.equal(livePanelWidth('editor'), 200);
  assert.equal(livePanelTarget('editor'), 'narrow');
  assert.equal(livePanelTarget('growth'), null);
  updatePanelDrag(400);
  assert.ok((livePanelWidth('editor') ?? 0) < 330);
  // Let go mid-throw past narrow: hidden, and it opens wide again as it was when the drag began.
  updatePanelDrag(120, -2);
  assert.equal(endPanelDrag(-2), 'hidden');
  assert.deepEqual(panelState('editor'), { size: 'hidden', lastOpen: 'wide' });
  assert.equal(livePanelWidth('editor'), null);
  // Pulled out of hiding and let go: the size it was pulled to, however it opened before.
  beginPanelDrag('editor', 0);
  updatePanelDrag(190, 0.1);
  assert.equal(endPanelDrag(0), 'narrow');
  assert.deepEqual(panelState('editor'), { size: 'narrow', lastOpen: 'narrow' });
  // A canceled drag leaves it alone.
  beginPanelDrag('editor', 184);
  updatePanelDrag(0);
  cancelPanelDrag();
  assert.equal(panelState('editor').size, 'narrow');
});

test('the order of the buttons is kept, and the default one as nothing', () => {
  setBarOrder(moveInOrder(getBarOrder(), 'seo', 0));
  assert.equal(getBarOrder()[0], 'seo');
  assert.deepEqual(getLayout().barOrder?.[0], 'seo');
  setBarOrder([...DEFAULT_BAR_ORDER]);
  assert.equal(getLayout().barOrder, null);
  setBarOrder(null);
  assert.deepEqual(getBarOrder(), [...DEFAULT_BAR_ORDER]);
});

test('the loading shell is told how wide the palette will be', () => {
  const widthFor = (kept: string | null) => {
    const style = new Map<string, string>();
    new Function('localStorage', 'document', LAYOUT_BOOT_SCRIPT)(
      { getItem: (key: string) => (key === LAYOUT_STORAGE_KEY ? kept : null) },
      { documentElement: { style: { setProperty: (name: string, value: string) => style.set(name, value) } } }
    );
    return style.get(PALETTE_WIDTH_VAR);
  };
  for (const size of ['wide', 'narrow', 'hidden'] as const) {
    stored.clear();
    setPanelSize('editor', size === 'wide' ? 'narrow' : 'wide');
    setPanelSize('editor', size);
    const kept = stored.get(LAYOUT_STORAGE_KEY)!;
    assert.equal(widthFor(kept), `${size === 'hidden' ? 0 : PANEL_SPECS.editor[size]}px`);
  }
  // Nothing kept, or nothing about the palette: it opens wide, as the shell draws it.
  assert.equal(widthFor(null), undefined);
  assert.equal(widthFor('{"panels":{"growth":{"size":"hidden","lastOpen":"wide"}},"barOrder":null}'), undefined);
  assert.equal(widthFor('{"panels":{"editor":{"size":"toString"}}}'), undefined);
  assert.equal(widthFor('not json'), undefined);
});
