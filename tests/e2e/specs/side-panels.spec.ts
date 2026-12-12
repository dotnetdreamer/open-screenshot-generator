import type { Locator, Page } from '@playwright/test';
import { test, expect } from '../fixtures/test';
import { waitForProject } from '../fixtures/db';

/**
 * The side panel beside the activity bar (SidePanel.tsx) and the bar's own
 * buttons (ActivityBar.tsx): the three stops a panel's edge is dragged
 * between, the tab a hidden panel leaves at the bar's edge, the arrow on the
 * bar that shows a hidden panel for a moment, and the order the buttons are
 * dragged into. The sums behind both are in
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
