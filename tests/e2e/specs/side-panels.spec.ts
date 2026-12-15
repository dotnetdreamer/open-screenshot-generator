import type { Locator, Page } from '@playwright/test';
import { test, expect } from '../fixtures/test';
import { waitForProject } from '../fixtures/db';

/**
 * The side panel beside the activity bar (SidePanel.tsx) and the bar's own
 * buttons (ActivityBar.tsx): the three stops a panel's edge is dragged
 * between, the tab a hidden panel leaves at the bar's edge, the arrow on the
 * bar that shows a hidden panel for a moment, and the order the buttons are
 * dragged into, with a mouse or a finger. The sums behind both are in
 * tests/unit/workspaceLayout.test.ts.
 */

const panel = (page: Page, view: string) => page.locator(`[data-side-panel="${view}"]`);
const handle = (page: Page, view: string) => page.locator(`[data-panel-handle="${view}"]`);
const barButton = (page: Page, view: string) => page.getByTestId('activity-bar').locator(`[data-bar-item="${view}"] button`);
/** The handle of a hidden panel, drawn as a tab against the bar's edge. */
const tab = (page: Page, view: string) => page.locator(`[data-panel-handle="${view}"]:has([data-panel-grip="tab"])`);
const SHOW_TITLE = 'Click to show the side panel, or drag it out to choose its width';
/** The round arrow on a view's button that shows its hidden panel for a moment. */
const arrow = (page: Page, view: string) => page.locator(`[data-panel-peek-toggle="${view}"]`);
const PEEK_TITLE = 'Show the side panel until you click outside it';
const KEEP_TITLE = 'Click to keep the side panel open, or drag to choose its width';

const widthOf = async (locator: Locator) => Math.round((await locator.boundingBox())?.width ?? 0);

async function expectSize(page: Page, view: string, size: 'wide' | 'narrow' | 'hidden', width: number): Promise<void> {
  await expect(panel(page, view)).toHaveAttribute('data-panel-state', size);
  await expect.poll(() => widthOf(panel(page, view))).toBe(width);
}

/** Drags sideways and waits before letting go, so the panel is placed and not thrown. */
async function dragBy(page: Page, locator: Locator, dx: number, whileDown?: () => Promise<void>): Promise<void> {
  const box = (await locator.boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y, { steps: 10 });
  await page.waitForTimeout(250);
  await whileDown?.();
  await page.mouse.up();
}

/** How many of the palette's tiles sit side by side in its first row. */
async function paletteColumns(page: Page): Promise<number> {
  const tops = await page
    .locator('[data-side-panel="editor"] [role="tabpanel"][data-state="active"] button[title^="Browse "]')
    .evaluateAll((tiles) => tiles.map((tile) => Math.round(tile.getBoundingClientRect().top)));
  return tops.filter((top) => top === tops[0]).length;
}

/** The bar's buttons from the top, in the order they are drawn. */
async function barOrder(page: Page): Promise<string[]> {
  return page
    .getByTestId('activity-bar')
    .locator('[data-bar-item]')
    .evaluateAll((items) => items.map((item) => item.getAttribute('data-bar-item') ?? ''));
}

/** The six dots on a bar button that say it can be dragged. */
const dots = (page: Page, view: string) => page.locator(`[data-bar-item="${view}"] [data-bar-grip]`);
type Point = { x: number; y: number };
/** The middle of the dots. */
async function dotsAt(page: Page, view: string): Promise<Point> {
  const box = (await dots(page, view).locator('svg').boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}
/**
 * The buttons whose dots are out, from the top. Playwright calls a see-through
 * element visible, so this goes by the opacity, and one still fading says how
 * far it is.
 */
async function dotsOut(page: Page): Promise<string[]> {
  return page
    .getByTestId('activity-bar')
    .locator('[data-bar-item]')
    .evaluateAll((items) =>
      items.flatMap((item) => {
        const name = item.getAttribute('data-bar-item') ?? '';
        let opacity = 1;
        for (let at = item.querySelector('[data-bar-grip] svg'); at; at = at.parentElement) opacity *= Number(getComputedStyle(at).opacity);
        return opacity === 0 ? [] : [opacity === 1 ? name : `${name} at ${opacity}`];
      })
    );
}
/** Waits until every button is in its place. A let-go one takes a moment to glide there. */
const settled = (page: Page) => expect(page.locator('[data-bar-slot][style*="trans"]')).toHaveCount(0);
/** The middle of a bar button's icon. */
async function iconAt(page: Page, view: string): Promise<Point> {
  const box = (await barButton(page, view).locator('svg').first().boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}
/** The start of the last line of a bar button's name, which is under the dots. */
async function nameAt(page: Page, view: string, name: string): Promise<Point> {
  return barButton(page, view)
    .getByText(name)
    .evaluate((element) => {
      const range = document.createRange();
      range.selectNodeContents(element);
      const line = Array.from(range.getClientRects()).pop()!;
      return { x: line.left + 2, y: line.top + line.height / 2 };
    });
}

/**
 * Fingers on the screen, sent to Chromium as touches and not to the page as
 * events, so that the browser decides what is a tap and what scrolls, as it
 * does on a touch screen. Every call says where each finger is.
 */
async function fingers(page: Page) {
  const client = await page.context().newCDPSession(page);
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', points: Point[]) =>
    client.send('Input.dispatchTouchEvent', {
      type,
      // About the size of a fingertip. Chromium looks that far around for what a press was meant for.
      touchPoints: points.map(({ x, y }, id) => ({ x, y, id, radiusX: 16, radiusY: 16 })),
    });
  const press = (...points: Point[]) => send('touchStart', points);
  const move = (...points: Point[]) => send('touchMove', points);
  const lift = () => send('touchEnd', []);
  const tap = async (at: Point) => {
    await press(at);
    await lift();
  };
  /** One finger, already down at `from`, on its way to `to`. */
  const slide = async (from: Point, to: Point) => {
    for (let step = 1; step <= 12; step++) {
      await move({ x: from.x + ((to.x - from.x) * step) / 12, y: from.y + ((to.y - from.y) * step) / 12 });
      await page.waitForTimeout(16);
    }
  };
  return { press, move, lift, tap, slide };
}

test.describe('the side panel', () => {
  test('the palette folds to one column, then hides, and the tab it leaves at the bar brings it back', async ({ app, page }) => {
    await app.startBlankProject();
    await waitForProject(page, () => true);
    await expectSize(page, 'editor', 'wide', 288);
    expect(await paletteColumns(page)).toBe(2);
    const canvasLeft = async () => Math.round((await page.locator('[data-canvas-area]').boundingBox())!.x);
    const before = await canvasLeft();

    await dragBy(page, handle(page, 'editor'), -96, async () => {
      // While it is held, its edge names the stop it would settle at.
      await expect(page.locator('[data-panel-snap-label]')).toHaveText('One column');
      await expect(page.locator('html[data-panel-moving]')).toHaveCount(1);
    });
    await expectSize(page, 'editor', 'narrow', 184);
    expect(await paletteColumns(page)).toBe(1);
    // The mark globals.css reads goes once the edge is at rest.
    await expect(page.locator('html[data-panel-moving]')).toHaveCount(0);

    await dragBy(page, handle(page, 'editor'), -150);
    await expectSize(page, 'editor', 'hidden', 0);
    // The canvas takes the room, and Tab cannot reach what is out of sight.
    await expect.poll(canvasLeft).toBe(before - 288);
    await expect(panel(page, 'editor').locator('[inert]')).toHaveCount(1);

    // The handle stays, as a tab just past the bar's border, with the pointer
    // nowhere near the bar.
    await page.locator('[data-canvas-area]').hover({ position: { x: 400, y: 300 } });
    await expect(tab(page, 'editor')).toBeVisible();
    await expect(tab(page, 'editor')).toHaveAttribute('title', SHOW_TITLE);
    const bar = (await page.getByTestId('activity-bar').boundingBox())!;
    const grip = (await tab(page, 'editor').locator('[data-panel-grip]').boundingBox())!;
    expect(Math.round(grip.x)).toBe(Math.round(bar.x + bar.width));
    // Level with where the handle was, in the middle of the window.
    expect(Math.abs(grip.y + grip.height / 2 - (page.viewportSize()!.height / 2))).toBeLessThan(2);
    // The view's button has the arrow that shows the panel for a moment, with no pointer on the bar.
    await expect(arrow(page, 'editor')).toBeVisible();

    await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
    await page.mouse.down();
    await page.mouse.up();
    await expectSize(page, 'editor', 'narrow', 184);
    await expect(tab(page, 'editor')).toHaveCount(0);

    await page.reload({ waitUntil: 'domcontentloaded' });
    await app.waitForBoot();
    await expectSize(page, 'editor', 'narrow', 184);

    // Pulled out, it goes to whichever stop it is let go nearest to.
    await handle(page, 'editor').focus();
    await page.keyboard.press('Home');
    await expectSize(page, 'editor', 'hidden', 0);
    // The keys keep their place: the handle is still where they were.
    await expect(handle(page, 'editor')).toBeFocused();
    await dragBy(page, tab(page, 'editor'), 290);
    await expectSize(page, 'editor', 'wide', 288);

    // Pulled out and pushed back, it stays hidden: that release is no click. The next one is.
    await handle(page, 'editor').focus();
    await page.keyboard.press('Home');
    await expectSize(page, 'editor', 'hidden', 0);
    const at = (await tab(page, 'editor').locator('[data-panel-grip]').boundingBox())!;
    const [x, y] = [at.x + at.width / 2, at.y + at.height / 2];
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 120, y, { steps: 6 });
    await page.mouse.move(x + 4, y, { steps: 6 });
    await page.waitForTimeout(250);
    await page.mouse.up();
    await page.waitForTimeout(400);
    await expectSize(page, 'editor', 'hidden', 0);
    await tab(page, 'editor').click();
    await expectSize(page, 'editor', 'wide', 288);
  });

  test("each view's panel has its own stops, and leaves its tab at the bar when hidden", async ({ app, page }) => {
    await app.startBlankProject();
    for (const view of ['growth', 'compliance', 'seo']) {
      await barButton(page, view).click();
      await expectSize(page, view, 'wide', 208);
      await handle(page, view).focus();
      await page.keyboard.press('ArrowLeft');
      await expectSize(page, view, 'narrow', 60);
      await page.keyboard.press('ArrowLeft');
      await expectSize(page, view, 'hidden', 0);
      // The handle stays, so the keyboard stays on it, and the Right arrow brings the panel back.
      await expect(tab(page, view)).toBeVisible();
      await expect(handle(page, view)).toBeFocused();
      await page.keyboard.press('ArrowRight');
      await expectSize(page, view, 'narrow', 60);
      await handle(page, view).dblclick();
      await expectSize(page, view, 'wide', 208);
      await handle(page, view).focus();
      await page.keyboard.press('Home');
      await expectSize(page, view, 'hidden', 0);
    }

    await barButton(page, 'editor').click();
    await expectSize(page, 'editor', 'wide', 288);
    // Only the view on screen draws its tab.
    await expect(tab(page, 'growth')).toBeHidden();
    // A panel hidden in another view is there to bring back when that view is.
    await barButton(page, 'growth').click();
    await expect(barButton(page, 'growth')).toHaveAttribute('aria-current', 'page');
    await expectSize(page, 'growth', 'hidden', 0);
    await tab(page, 'growth').click();
    await expectSize(page, 'growth', 'wide', 208);
  });

  test('the arrow on the bar shows a hidden palette over the canvas until a click outside it', async ({ app, page }) => {
    await app.startBlankProject();
    await page.keyboard.press('ControlOrMeta+b');
    await expectSize(page, 'editor', 'hidden', 0);
    const canvas = page.locator('[data-canvas-area]');
    const canvasX = async () => Math.round((await canvas.boundingBox())!.x);
    const at = await canvasX();
    const shown = panel(page, 'editor');

    await expect(arrow(page, 'editor')).toHaveAttribute('title', PEEK_TITLE);
    await arrow(page, 'editor').click();
    await expect(shown).toHaveAttribute('data-panel-peek', 'in');
    await expect.poll(() => widthOf(shown)).toBe(288);
    // Over the canvas, and its size stays hidden: nothing beside it moves.
    await expect(shown).toHaveAttribute('data-panel-state', 'hidden');
    expect(await canvasX()).toBe(at);
    await expect(handle(page, 'editor')).toHaveAttribute('title', KEEP_TITLE);
    await expect(arrow(page, 'editor')).toHaveAttribute('aria-expanded', 'true');

    // A tile dragged onto the artboard, then another one clicked: the palette stays for the next.
    await app.openPaletteCategory('Basic');
    const before = await app.elementsOn(0).count();
    const board = (await app.board(0).boundingBox())!;
    await page
      .getByRole('button', { name: 'Add Rectangle (basic:rectangle)', exact: true })
      .dragTo(app.board(0), { targetPosition: { x: board.width - 60, y: board.height / 2 } });
    await expect(app.elementsOn(0)).toHaveCount(before + 1);
    await expect(shown).toHaveAttribute('data-panel-peek', 'in');
    await page.getByRole('button', { name: 'Add Text (basic:text)', exact: true }).click();
    await expect(app.elementsOn(0)).toHaveCount(before + 2);
    await expect(shown).toHaveAttribute('data-panel-peek', 'in');

    // A click outside it puts it away, and out of reach of Tab again.
    const box = (await canvas.boundingBox())!;
    await page.mouse.click(box.x + box.width - 30, box.y + box.height - 30);
    await expect(shown).not.toHaveAttribute('data-panel-peek');
    await expectSize(page, 'editor', 'hidden', 0);
    await expect(shown.locator('[inert]')).toHaveCount(1);

    // So does Escape, and a second click on the arrow.
    await arrow(page, 'editor').click();
    await expect(shown).toHaveAttribute('data-panel-peek', 'in');
    await page.keyboard.press('Escape');
    await expect(shown).not.toHaveAttribute('data-panel-peek');
    await arrow(page, 'editor').click();
    await expect(shown).toHaveAttribute('data-panel-peek', 'in');
    await arrow(page, 'editor').click();
    await expect(shown).not.toHaveAttribute('data-panel-peek');
    await expectSize(page, 'editor', 'hidden', 0);

    // The tab at its edge keeps it open, where it showed.
    await arrow(page, 'editor').click();
    await expect(shown).toHaveAttribute('data-panel-peek', 'in');
    await tab(page, 'editor').click();
    await expectSize(page, 'editor', 'wide', 288);
    await expect(shown).not.toHaveAttribute('data-panel-peek');
    await expect.poll(canvasX).toBe(at + 288);
    await expect(arrow(page, 'editor')).toHaveCount(0);
  });

  test('a list of sections shows for a moment until one is picked, from the arrow or the keyboard', async ({ app, page }) => {
    await app.startBlankProject();
    await page.keyboard.press('ControlOrMeta+b');
    await expectSize(page, 'editor', 'hidden', 0);
    await barButton(page, 'growth').click();
    await handle(page, 'growth').focus();
    await page.keyboard.press('Home');
    await expectSize(page, 'growth', 'hidden', 0);
    const shown = panel(page, 'growth');
    const nav = shown.locator('nav');
    const sections = nav.locator('button');

    // Only the view on screen gets the arrow, level with its button. The editor's palette is
    // hidden too, but its button has none, even with the pointer on it.
    await barButton(page, 'editor').hover();
    await expect(arrow(page, 'growth')).toBeVisible();
    await expect(arrow(page, 'editor')).toHaveCount(0);
    const middle = async (locator: Locator) => {
      const box = (await locator.boundingBox())!;
      return Math.round(box.y + box.height / 2);
    };
    await expect.poll(() => middle(arrow(page, 'growth'))).toBe(await middle(barButton(page, 'growth')));

    await arrow(page, 'growth').click();
    await expect(shown).toHaveAttribute('data-panel-peek', 'in');
    // Over the view beside the bar, at the width it had, while the frame itself takes no room.
    await expect.poll(() => widthOf(nav)).toBe(208);
    const bar = (await page.getByTestId('activity-bar').boundingBox())!;
    // Once it has slid in.
    await expect.poll(async () => Math.round((await nav.boundingBox())!.x)).toBe(Math.round(bar.x + bar.width));
    expect(await widthOf(shown)).toBe(0);

    const second = sections.nth(1);
    await second.click();
    await expect(second).toHaveAttribute('aria-current', 'page');
    await expect(shown).not.toHaveAttribute('data-panel-peek');
    await expectSize(page, 'growth', 'hidden', 0);

    // The right arrow on the view's button shows it and goes in; Escape comes back to the button.
    await barButton(page, 'growth').focus();
    await page.keyboard.press('ArrowRight');
    await expect(shown).toHaveAttribute('data-panel-peek', 'in');
    await expect(sections.first()).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(shown).not.toHaveAttribute('data-panel-peek');
    await expect(barButton(page, 'growth')).toBeFocused();

    // Cmd or Ctrl and B keeps it open.
    await arrow(page, 'growth').click();
    await expect(shown).toHaveAttribute('data-panel-peek', 'in');
    await page.keyboard.press('ControlOrMeta+b');
    await expectSize(page, 'growth', 'wide', 208);
    await expect(shown).not.toHaveAttribute('data-panel-peek');
  });

  test('the loading screen draws the palette as it was left', async ({ page }) => {
    await page.addInitScript(() =>
      localStorage.setItem('open-screenshot-generator.workspace-layout', JSON.stringify({ panels: { editor: { size: 'narrow', lastOpen: 'narrow' } }, barOrder: null }))
    );
    // Without its code the app stays at the loading screen.
    await page.route('**/*', (route) => (route.request().resourceType() === 'script' ? route.abort() : route.fallback()));
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    const palette = page.locator('[data-editor-chrome-skeleton] aside').first();
    await expect(palette).toBeVisible();
    await expect.poll(() => widthOf(palette)).toBe(184);
  });

  test('Cmd or Ctrl and B hides the panel of the view on screen, and brings it back', async ({ app, page }) => {
    await app.startBlankProject();
    await page.keyboard.press('ControlOrMeta+b');
    await expectSize(page, 'editor', 'hidden', 0);
    await expect(tab(page, 'editor')).toBeVisible();
    await page.keyboard.press('ControlOrMeta+b');
    await expectSize(page, 'editor', 'wide', 288);
  });

  test('in a window too narrow for the column, the key opens the palette and closes it again', async ({ app, page }) => {
    await page.setViewportSize({ width: 900, height: 800 });
    await app.startBlankProject();
    const sheet = page.locator('[data-sidebar="sidebar"][data-mobile="true"]');
    await page.keyboard.press('ControlOrMeta+b');
    await expect(sheet).toBeVisible();
    await page.keyboard.press('ControlOrMeta+b');
    await expect(sheet).toHaveCount(0);
    // And from its search box.
    await page.keyboard.press('ControlOrMeta+b');
    await sheet.getByRole('tab', { name: 'Elements' }).click();
    await sheet.getByLabel('Search elements by name or id').focus();
    await page.keyboard.press('ControlOrMeta+b');
    await expect(sheet).toHaveCount(0);
    // The sheet is not the column: the column's own size stays as it was.
    expect(await page.evaluate(() => localStorage.getItem('open-screenshot-generator.workspace-layout'))).toBeNull();
  });

  test('a view that has no panel yet has none to hide or bring back', async ({ app, page }) => {
    await app.startBlankProject();
    // The Website view gets its panel with the site.
    await barButton(page, 'website').click();
    await expect(page.getByRole('button', { name: 'Make my website' })).toBeVisible();
    await page.keyboard.press('ControlOrMeta+b');
    const stored = () => page.evaluate(() => JSON.parse(localStorage.getItem('open-screenshot-generator.workspace-layout') ?? '{}').panels?.website?.size);
    expect(await stored()).toBeUndefined();

    await barButton(page, 'website').click({ button: 'right' });
    await page.getByRole('menuitemradio', { name: 'Hidden' }).click();
    await expect.poll(stored).toBe('hidden');
    // No panel, so no tab to bring one back and no arrow to show it.
    await expect(handle(page, 'website')).toHaveCount(0);
    await expect(arrow(page, 'website')).toHaveCount(0);
  });

  test('a pull from the tab ends well when the keys show the panel halfway', async ({ app, page }) => {
    await app.startBlankProject();
    await handle(page, 'editor').dblclick();
    await expectSize(page, 'editor', 'narrow', 184);
    await handle(page, 'editor').focus();
    await page.keyboard.press('Home');
    await expectSize(page, 'editor', 'hidden', 0);
    await dragBy(page, tab(page, 'editor'), 120, async () => {
      await expect.poll(() => widthOf(panel(page, 'editor'))).toBe(120);
      // Held out, the handle is the edge's again, not the tab.
      await expect(tab(page, 'editor')).toHaveCount(0);
      await page.keyboard.press('ControlOrMeta+b');
    });
    await expectSize(page, 'editor', 'narrow', 184);
    await expect(page.locator('[data-panel-snap-label]')).toHaveCount(0);
    // And the next one starts at the bar.
    await handle(page, 'editor').focus();
    await page.keyboard.press('Home');
    await expect.poll(async () => Math.round((await tab(page, 'editor').boundingBox())?.x ?? -1)).toBe(72);
  });

  test('Settings puts the panels and the buttons back', async ({ app, page }) => {
    await app.startBlankProject();
    await app.openSettings();
    const putBack = app.settingsDialog.getByRole('button', { name: 'Put back' });
    await expect(putBack).toBeDisabled();
    await app.closeDialog();

    await handle(page, 'editor').dblclick();
    await expectSize(page, 'editor', 'narrow', 184);
    await barButton(page, 'capture').focus();
    await page.keyboard.press('Alt+ArrowUp');
    await expect.poll(async () => (await barOrder(page)).slice(0, 2)).toEqual(['capture', 'editor']);

    await app.openSettings();
    await putBack.click();
    await app.closeDialog();
    await expectSize(page, 'editor', 'wide', 288);
    expect((await barOrder(page)).slice(0, 2)).toEqual(['editor', 'capture']);
  });
});

test.describe("the bar's buttons", () => {
  test('a button dragged up moves there, the view stays, and the order is kept', async ({ app, page }) => {
    await app.startBlankProject();
    await waitForProject(page, () => true);
    const first = await barOrder(page);
    expect(first.slice(0, 5)).toEqual(['editor', 'capture', 'cutout', 'growth', 'compliance']);

    const from = (await barButton(page, 'growth').boundingBox())!;
    const to = (await barButton(page, 'capture').boundingBox())!;
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(to.x + to.width / 2, to.y + 4, { steps: 12 });
    await page.mouse.up();
    await expect.poll(async () => (await barOrder(page)).slice(0, 5)).toEqual(['editor', 'growth', 'capture', 'cutout', 'compliance']);
    // The let-go button was not also clicked.
    await expect(barButton(page, 'editor')).toHaveAttribute('aria-current', 'page');

    await page.reload({ waitUntil: 'domcontentloaded' });
    await app.waitForBoot();
    expect((await barOrder(page)).slice(0, 5)).toEqual(['editor', 'growth', 'capture', 'cutout', 'compliance']);

    // A plain click still opens the view.
    await barButton(page, 'growth').click();
    await expect(barButton(page, 'growth')).toHaveAttribute('aria-current', 'page');
  });

  test('dots come out on the button under the mouse and stay on the open view, and a mouse can drag and click them', async ({ app, page }) => {
    await app.startBlankProject();
    await waitForProject(page, () => true);
    const bar = page.getByTestId('activity-bar');
    const moves = await barOrder(page);
    const away = () => page.mouse.move(700, 300);
    await away();
    await expect.poll(() => dotsOut(page)).toEqual(['editor']);
    for (const button of moves) {
      await barButton(page, button).hover();
      await expect.poll(() => dotsOut(page)).toEqual(button === 'editor' ? ['editor'] : ['editor', button]);
      await expect(dots(page, button)).toHaveAttribute('title', 'Drag to change the order');
      await expect(barButton(page, button)).toHaveAttribute('aria-keyshortcuts', 'Alt+ArrowUp Alt+ArrowDown');
    }
    // Account, Settings and About stay where they are.
    await bar.getByRole('button', { name: 'Settings' }).hover();
    await expect.poll(() => dotsOut(page)).toEqual(['editor']);
    await expect(bar.locator('[data-bar-grip]')).toHaveCount(moves.length);
    await expect(bar.locator('[aria-keyshortcuts]')).toHaveCount(moves.length);
    // Nothing here can be selected, or a finger resting on the dots picks up a
    // name. WebKit answers to this spelling only, so `select-none` would pass
    // in Chromium and fail there.
    await expect(bar).toHaveCSS('-webkit-user-select', 'none');

    const from = await dotsAt(page, 'growth');
    const to = (await barButton(page, 'capture').boundingBox())!;
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x, to.y + 4, { steps: 12 });
    // Out on the one in the air, wherever the mouse goes with it.
    await page.mouse.move(700, to.y + 4);
    await expect.poll(() => dotsOut(page)).toEqual(['editor', 'growth']);
    await page.mouse.up();
    await expect.poll(async () => (await barOrder(page)).slice(0, 3)).toEqual(['editor', 'growth', 'capture']);
    await expect(barButton(page, 'editor')).toHaveAttribute('aria-current', 'page');
    await settled(page);

    const at = await dotsAt(page, 'growth');
    await page.mouse.click(at.x, at.y);
    await expect(barButton(page, 'growth')).toHaveAttribute('aria-current', 'page');
    await away();
    await expect.poll(() => dotsOut(page)).toEqual(['growth']);

    // A system dialog can swallow the release, and the next press then drops the button.
    const inTheAir = page.locator('[data-bar-slot][style*="translate"]');
    await page.mouse.move(at.x, at.y);
    await page.mouse.down();
    await page.mouse.move(at.x, at.y + 20, { steps: 4 });
    await expect(inTheAir).not.toHaveCount(0);
    await barButton(page, 'editor').dispatchEvent('pointerdown', { pointerId: 1, pointerType: 'mouse', button: 0, isPrimary: true });
    await expect(inTheAir).toHaveCount(0);
  });

  test('a button can be dragged to both ends of the list', async ({ app, page }) => {
    await app.startBlankProject();
    await waitForProject(page, () => true);
    const first = await barOrder(page);
    const drag = async (view: string, y: number) => {
      const at = await dotsAt(page, view);
      await page.mouse.move(at.x, at.y);
      await page.mouse.down();
      await page.mouse.move(at.x, y, { steps: 10 });
      await page.mouse.up();
    };
    // Past a shorter one: the name of this one takes two lines, and Editor's one.
    await drag('capture', 1);
    await expect.poll(() => barOrder(page)).toEqual(['capture', ...first.filter((button) => button !== 'capture')]);
    await settled(page);
    // Past one just as tall.
    const last = (await barButton(page, 'seo').boundingBox())!;
    await drag('website', last.y + last.height + 60);
    await expect.poll(async () => (await barOrder(page)).slice(-2)).toEqual(['seo', 'website']);
  });

  test('a drag right after another counts from where the buttons rest, not from where they still glide', async ({ app, page }) => {
    await app.startBlankProject();
    await waitForProject(page, () => true);
    await page.evaluate(async () => {
      const drag = (view: string, dy: number) => {
        const slot = document.querySelector<HTMLElement>(`[data-bar-item="${view}"]`)!;
        const { left, top } = slot.getBoundingClientRect();
        const at = { clientX: left + 30, clientY: top + 20, pointerId: 1, pointerType: 'mouse', button: 0, isPrimary: true, bubbles: true, cancelable: true };
        slot.dispatchEvent(new PointerEvent('pointerdown', at));
        slot.dispatchEvent(new PointerEvent('pointerup', { ...at, clientY: at.clientY + dy }));
      };
      // Growth goes above Remove background, and is drawn near its old place for another moment.
      drag('growth', -70);
      await new Promise((resolve) => requestAnimationFrame(resolve));
      // Capture screenshots goes past the middle of where Growth is now.
      drag('capture', 34);
    });
    await expect.poll(async () => (await barOrder(page)).slice(0, 4)).toEqual(['editor', 'growth', 'capture', 'cutout']);
  });

  test('its menu and the keyboard move a button too, and put them all back', async ({ app, page }) => {
    await app.startBlankProject();
    const first = await barOrder(page);
    await barButton(page, 'cutout').focus();
    await page.keyboard.press('Alt+ArrowUp');
    await expect.poll(async () => (await barOrder(page)).slice(0, 3)).toEqual(['editor', 'cutout', 'capture']);
    await expect(barButton(page, 'cutout')).toBeFocused();

    await barButton(page, 'cutout').click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Move down' }).click();
    await expect.poll(() => barOrder(page)).toEqual(first);

    await barButton(page, 'editor').click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Move down' }).click();
    await expect.poll(async () => (await barOrder(page))[0]).toBe('capture');
    await barButton(page, 'editor').click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Put the buttons back as they were' }).click();
    await expect.poll(() => barOrder(page)).toEqual(first);
  });

  test('its menu sets the size of its panel', async ({ app, page }) => {
    await app.startBlankProject();
    await barButton(page, 'editor').click({ button: 'right' });
    await page.getByRole('menuitemradio', { name: 'One column' }).click();
    await expectSize(page, 'editor', 'narrow', 184);
    await barButton(page, 'editor').click({ button: 'right' });
    await page.getByRole('menuitemradio', { name: 'Hidden' }).click();
    await expectSize(page, 'editor', 'hidden', 0);
    await expect(tab(page, 'editor')).toBeVisible();
  });
});

test.describe("the bar's buttons under a finger", () => {
  // Too short a window for the whole bar, so a finger on it has something to scroll.
  test.use({ hasTouch: true, viewport: { width: 1180, height: 560 } });
  test.beforeEach(async ({ app, page, browserName }) => {
    test.skip(browserName !== 'chromium', 'Playwright can send real touches to Chromium only');
    await app.startBlankProject();
    await waitForProject(page, () => true);
  });

  const scrolled = (page: Page) => page.getByTestId('activity-bar').evaluate((bar) => Math.round(bar.scrollTop));

  /** Opens a view with a tap on its button, so that its dots are out. */
  const open = async (page: Page, finger: Awaited<ReturnType<typeof fingers>>, view: string) => {
    await settled(page);
    await finger.tap(await iconAt(page, view));
    await expect(barButton(page, view)).toHaveAttribute('aria-current', 'page');
  };

  test("the dots of the open view's button drag it, to both ends too, and the bar stays still", async ({ page }) => {
    expect(await page.getByTestId('activity-bar').evaluate((bar) => bar.scrollHeight - bar.clientHeight)).toBeGreaterThan(40);
    const finger = await fingers(page);
    await open(page, finger, 'growth');
    // Larger than they are for a mouse (12).
    expect(Math.round((await dots(page, 'growth').locator('svg').boundingBox())!.height)).toBe(15);

    const drag = async (view: string, y: number) => {
      const from = await dotsAt(page, view);
      await finger.press(from);
      await finger.slide(from, { x: from.x, y });
    };
    const to = (await barButton(page, 'capture').boundingBox())!.y + 4;
    await drag('growth', to);
    // Under the finger, and not under the buttons it passes.
    await expect.poll(async () => Math.abs((await dotsAt(page, 'growth')).y - to)).toBeLessThan(3);
    await finger.lift();
    await expect.poll(async () => (await barOrder(page)).slice(0, 5)).toEqual(['editor', 'growth', 'capture', 'cutout', 'compliance']);
    await expect(barButton(page, 'growth')).toHaveAttribute('aria-current', 'page');

    await open(page, finger, 'capture');
    await drag('capture', 1);
    await finger.lift();
    await expect.poll(async () => (await barOrder(page)).slice(0, 3)).toEqual(['capture', 'editor', 'growth']);
    await open(page, finger, 'website');
    await drag('website', 550);
    await finger.lift();
    await expect.poll(async () => (await barOrder(page)).slice(-2)).toEqual(['seo', 'website']);
    expect(await scrolled(page)).toBe(0);
  });

  test('anywhere else a finger scrolls the bar, or opens the menu when held', async ({ page }) => {
    const first = await barOrder(page);
    const menu = page.getByRole('menu');
    const finger = await fingers(page);
    await open(page, finger, 'cutout');
    const icon = (await barButton(page, 'cutout').locator('svg').first().boundingBox())!;
    const places = {
      'the left edge of the icon of the open view': { x: icon.x + 1, y: icon.y + icon.height / 2 },
      'its name, under the dots': await nameAt(page, 'cutout', 'Remove background'),
      'where another button keeps its dots': await dotsAt(page, 'growth'),
    };
    for (const [place, at] of Object.entries(places)) {
      await test.step(place, async () => {
        await finger.press(at);
        await finger.slide(at, { x: at.x, y: at.y - 110 });
        await finger.lift();
        await expect.poll(() => scrolled(page)).toBeGreaterThan(40);
        await page.getByTestId('activity-bar').evaluate((bar) => bar.scrollTo(0, 0));
        await expect.poll(() => scrolled(page)).toBe(0);

        await finger.press(at);
        await expect(menu).toBeVisible();
        await finger.lift();
        await expect(menu).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(menu).toHaveCount(0);
      });
    }
    expect(await barOrder(page)).toEqual(first);
    await expect(barButton(page, 'cutout')).toHaveAttribute('aria-current', 'page');
  });

  test('a finger resting on the dots opens nothing, and neither a short drag nor a flick is a tap', async ({ page }) => {
    const first = await barOrder(page);
    const finger = await fingers(page);
    await open(page, finger, 'growth');
    const button = barButton(page, 'growth');
    // The clicks that reach the button. The bar stops the others on their way down to it.
    await button.evaluate((element) => {
      element.dataset.clicks = '0';
      element.addEventListener('click', () => (element.dataset.clicks = String(Number(element.dataset.clicks) + 1)));
    });

    // That finger is about to drag. Windows and Android also send a right
    // click for it, and Chromium on a Mac doesn't.
    const grip = await dotsAt(page, 'growth');
    await finger.press(grip);
    await page.waitForTimeout(700);
    const swallowed = await dots(page, 'growth').evaluate(
      (element, at) => !element.dispatchEvent(new MouseEvent('contextmenu', { clientX: at.x, clientY: at.y, bubbles: true, cancelable: true })),
      grip
    );
    expect(swallowed).toBe(true);
    await expect(page.getByRole('menu')).toHaveCount(0);

    // Dragged a little and let go. iOS takes a drag that short for a tap as
    // well, and sends the click after the finger has lifted.
    await button.evaluate((element) => {
      const click = () => {
        element.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
        element.dataset.lateClick = 'sent';
      };
      window.addEventListener('pointerup', () => window.setTimeout(click, 40), { once: true });
    });
    await finger.slide(grip, { x: grip.x, y: grip.y + 18 });
    await finger.lift();
    await expect(button).toHaveAttribute('data-late-click', 'sent');
    await expect(button).toHaveAttribute('data-clicks', '0');
    expect(await barOrder(page)).toEqual(first);

    // A flick can be over before iOS reports that it moved, which Chromium
    // can't be asked to do: a press, a release further on, and the click.
    const flick = (by: number) =>
      dots(page, 'growth').evaluate((element, dy) => {
        const { left, top, width, height } = element.getBoundingClientRect();
        const at = { clientX: left + width / 2, clientY: top + height / 2, pointerId: 99, pointerType: 'touch', isPrimary: true, bubbles: true, cancelable: true };
        element.dispatchEvent(new PointerEvent('pointerdown', at));
        element.dispatchEvent(new PointerEvent('pointerup', { ...at, clientY: at.clientY + dy }));
        element.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
      }, by);
    await flick(16);
    await expect(button).toHaveAttribute('data-clicks', '0');
    expect(await barOrder(page)).toEqual(first);
    await flick(-70);
    await expect.poll(async () => (await barOrder(page)).slice(0, 4)).toEqual(['editor', 'capture', 'growth', 'cutout']);
    await expect(button).toHaveAttribute('data-clicks', '0');
    await settled(page);

    // A tap slips a little.
    const now = await dotsAt(page, 'growth');
    await finger.press(now);
    await finger.move({ x: now.x, y: now.y + 6 });
    await finger.lift();
    await expect(button).toHaveAttribute('data-clicks', '1');
    expect((await barOrder(page)).slice(0, 4)).toEqual(['editor', 'capture', 'growth', 'cutout']);

    // The menu key opens the menu with no press before it, so a finger that has left the dots must not hold it back.
    await page.waitForTimeout(500);
    await button.dispatchEvent('contextmenu', { clientX: now.x, clientY: now.y });
    await expect(page.getByRole('menu')).toBeVisible();
  });

  test('the keyboard works at once after a menu that a held finger opened', async ({ page }) => {
    const menu = page.getByRole('menu');
    const finger = await fingers(page);
    const button = barButton(page, 'growth');
    const hold = async () => {
      await finger.press(await iconAt(page, 'growth'));
      await expect(menu).toBeVisible();
    };
    await hold();
    // With that finger still down, iOS would select the nearest text and put
    // its Copy bar over the menu, so the page has none to select meanwhile.
    await expect(page.locator('html')).toHaveCSS('-webkit-user-select', 'none');
    await finger.lift();
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
    await expect(page.locator('html')).toHaveCSS('-webkit-user-select', 'auto');
    await expect(button).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(button).toHaveAttribute('aria-current', 'page');

    // A screen reader can click with no press before it, and the hold no longer swallows that either.
    await barButton(page, 'editor').click();
    await hold();
    await finger.lift();
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
    await page.waitForTimeout(500);
    await button.dispatchEvent('click', { detail: 1 });
    await expect(button).toHaveAttribute('aria-current', 'page');
  });

  test('a second finger on the bar leaves the drag alone', async ({ page }) => {
    const finger = await fingers(page);
    await open(page, finger, 'growth');
    const from = await dotsAt(page, 'growth');
    const to = { x: from.x, y: (await barButton(page, 'capture').boundingBox())!.y + 4 };
    const thumb = await iconAt(page, 'compliance');
    const halfway = { x: from.x, y: (from.y + to.y) / 2 };
    await finger.press(from);
    await finger.slide(from, halfway);
    await finger.press(halfway, thumb);
    for (let step = 1; step <= 8; step++) await finger.move({ x: to.x, y: halfway.y + ((to.y - halfway.y) * step) / 8 }, thumb);
    await finger.lift();
    await expect.poll(async () => (await barOrder(page)).slice(0, 3)).toEqual(['editor', 'growth', 'capture']);
    // Nothing is left in the air.
    await expect(page.locator('[data-bar-slot][style*="translate"]')).toHaveCount(0);
    await expect(page.getByRole('menu')).toHaveCount(0);
  });
});
