import type { Page } from '@playwright/test';
import { test, expect } from '../fixtures/test';
import { Editor } from '../helpers/editor';

/**
 * A dialog in front of the canvas owns the keyboard. Undo, Delete and Paste
 * pressed with one up changed the canvas behind it, which nobody could see,
 * and Cmd+C copied layers instead of the words selected in the dialog. A
 * popover, menu or list beside the canvas keeps its keys as well, except Undo
 * and Redo, which still take back the last change from there, as they do from
 * the Agent panel. A popover the mouse opened without taking the focus, the
 * Create menu, leaves every key to the canvas.
 *
 * The Translating dialog, whose backdrop takes no presses, is driven with a
 * held translation in translation-landing.spec.ts.
 */

const BOARD = 'kb_board';
const SUBTITLE = 'Never break a streak';
const EDITED_SUBTITLE = 'Keep every streak';
/** A tool button that is on: the secondary variant. */
const ON = /(^|\s)bg-secondary(\s|$)/;

type Element = Record<string, unknown> & { id: string; type: string; content?: string };

function text(id: string, content: string, y: number) {
  return {
    id,
    type: 'text',
    name: id,
    position: { x: 80, y },
    size: { width: 1046, height: 220 },
    rotation: 0,
    scale: 1,
    content,
    fontSize: 24,
    color: '#111827',
    fontFamily: 'Inter',
    fontWeight: '700',
    textAlign: 'center',
  };
}

/** One artboard of three texts, with French added so the language menu is there. */
const PROJECT = [
  {
    id: BOARD,
    name: 'Habits',
    position: { x: 0, y: 0 },
    size: { width: 1206, height: 2622 },
    backgroundColor: '#FFFFFF',
    backgroundType: 'solid',
    zoom: 1,
    elements: [text('headline', 'Track every habit', 300), text('caption', 'Get started', 1100), text('subtitle', SUBTITLE, 1900)],
    localization: { baseLocale: 'en-US', locales: [{ code: 'fr-FR' }] },
  },
];

async function callTool(page: Page, name: string, args: Record<string, unknown>) {
  const response = (await page.evaluate(
    (message) => (window as unknown as { __osg: { mcp: (m: unknown) => Promise<unknown> } }).__osg.mcp(message),
    { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }
  )) as { result?: { content: { text?: string }[]; isError?: boolean } };
  const out = response.result?.content.map((part) => part.text ?? '').join('') ?? '';
  if (response.result?.isError) throw new Error(`${name}: ${out}`);
  return JSON.parse(out);
}

/** The editor with no start screen, holding PROJECT as project `id`. */
async function openProject(page: Page, id: string): Promise<Editor> {
  await page.addInitScript(() => {
    (window as unknown as { __OSG_HEADLESS: boolean }).__OSG_HEADLESS = true;
  });
  const app = new Editor(page);
  await app.goto();
  await page.waitForFunction(() => (window as unknown as { __osg?: { ready: boolean } }).__osg?.ready === true);
  await page.evaluate(
    ({ data, id }) =>
      (window as unknown as { __osg: { loadProject: (d: unknown[], n: string, i: string) => Promise<boolean> } }).__osg.loadProject(data, 'Habits', id),
    { data: PROJECT, id }
  );
  await expect(page.locator('[data-element-id="caption"]')).toBeVisible({ timeout: 30_000 });
  // An empty database opens the start dialog, and the load closes it with a
  // fade. A click before it has gone lands on the gallery's first card and
  // opens a copy of that template instead.
  await expect(app.startDialog).toBeHidden({ timeout: 30_000 });
  return app;
}

/** The artboard's layers as the project holds them. */
async function elements(page: Page): Promise<Element[]> {
  return ((await callTool(page, 'get_artboard', { artboardId: BOARD })) as { elements: Element[] }).elements;
}

const ids = async (page: Page) => (await elements(page)).map((el) => el.id);
const copiesOf = async (page: Page, content: string) => (await elements(page)).filter((el) => el.content === content).length;

/** A press on a layer, which selects it. */
async function clickLayer(page: Page, id: string): Promise<void> {
  const layer = page.locator(`[data-artboard-dom-id="${BOARD}"] [data-element-id="${id}"]`);
  await layer.scrollIntoViewIfNeeded();
  const box = (await layer.boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
}

/** Where the keyboard is: a field, a dialog, a popover, a menu, the page itself, or elsewhere. */
async function focusIn(page: Page): Promise<string> {
  return page.evaluate(() => {
    const focused = document.activeElement;
    if (!focused || focused === document.body) return 'page';
    if (focused.closest('input, textarea, [contenteditable="true"]')) return 'field';
    if (focused.closest('[role="menu"]')) return 'menu';
    if (focused.closest('[data-radix-popper-content-wrapper]')) return 'popover';
    if (focused.closest('[role="dialog"], [role="alertdialog"]')) return 'dialog';
    return 'elsewhere';
  });
}

/** Every key the canvas answers that changes the project, the selection or the tool. */
async function pressCanvasKeys(page: Page): Promise<void> {
  for (const key of ['Control+z', 'Control+y', 'Delete', 'Backspace', 'Control+v', 'Control+a', 'Control+g', 'ArrowRight', 'h']) {
    await page.keyboard.press(key);
  }
  // Space pans while it is held.
  await page.keyboard.down('Space');
  await expect(new Editor(page).panTool).not.toHaveClass(ON);
  await page.keyboard.up('Space');
}

test('with a dialog in front, Undo, Delete and Paste leave the canvas alone, and they work again once it closes', async ({ page }) => {
  const app = await openProject(page, 'proj_kb_dialog');
  // Something to undo, a layer to delete, and that layer on the editor's
  // clipboard to paste.
  await callTool(page, 'update_element', { artboardId: BOARD, elementId: 'subtitle', content: EDITED_SUBTITLE });
  await clickLayer(page, 'caption');
  await expect(app.selectedElement).toHaveCount(1);
  await page.keyboard.press('Control+c');
  const before = await elements(page);

  await app.openExportDialog();
  // The dialog itself has the keyboard, not one of its fields, which keep
  // their keys anyway.
  await app.exportDialog.getByRole('heading', { name: 'Export screenshots' }).click();
  expect(await focusIn(page)).toBe('dialog');
  await pressCanvasKeys(page);
  // The page behind it can have the keyboard too: a press on the backdrop of a
  // dialog that does not close that way (Translating, Exporting) leaves the
  // focus there.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  expect(await focusIn(page)).toBe('page');
  await pressCanvasKeys(page);
  await expect(app.exportDialog).toBeVisible();

  expect(await elements(page), 'nothing was undone, deleted, pasted, grouped or moved').toEqual(before);
  await expect(app.selectedElement).toHaveCount(1);
  await expect(app.selectionTool).toHaveClass(ON);
  await expect(app.panTool).not.toHaveClass(ON);

  await app.exportDialog.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(app.exportDialog).toBeHidden();

  // The same keys reach the canvas again. The caption is still selected (a
  // press on it now would open its text for typing).
  expect(await focusIn(page)).not.toBe('field');
  await page.keyboard.press('Delete');
  await expect.poll(() => ids(page)).not.toContain('caption');
  await page.keyboard.press('Control+z');
  await expect.poll(() => ids(page)).toContain('caption');
  await page.keyboard.press('Control+v');
  await expect.poll(() => copiesOf(page, 'Get started')).toBe(2);
});

test("Cmd+C in a dialog copies the words selected there and leaves the layers on the editor's clipboard", async ({ page, context, browserName }) => {
  // Chromium lets a test read the clipboard itself. WebKit takes no clipboard
  // permission, so there the browser's own copy event is what is checked: it
  // fires only when the key's default was left alone.
  const readable = browserName === 'chromium';
  if (readable) await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const app = await openProject(page, 'proj_kb_copy');
  // The caption is on the editor's clipboard, and the headline is selected.
  await clickLayer(page, 'caption');
  await page.keyboard.press('Control+c');
  await clickLayer(page, 'headline');
  await expect(app.selectedElement).toHaveCount(1);
  if (readable) await page.evaluate(() => navigator.clipboard.writeText('nothing copied yet'));
  await page.evaluate(() => {
    const heard = window as unknown as { copied: string[] };
    heard.copied = [];
    document.addEventListener('copy', () => heard.copied.push(window.getSelection()?.toString() ?? ''), true);
  });

  await app.openExportDialog();
  await app.exportDialog.getByRole('heading', { name: 'Export screenshots' }).click();
  await app.exportDialog
    .getByText(/^Export artboards as PNG images/)
    .evaluate((node) => window.getSelection()?.selectAllChildren(node));
  expect(await page.evaluate(() => window.getSelection()?.toString() ?? '')).toContain('Export artboards as PNG images');
  await page.keyboard.press('Control+c');
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { copied: string[] }).copied.join('\n')))
    .toContain('Export artboards as PNG images');
  if (readable) await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain('Export artboards as PNG images');

  await app.exportDialog.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(app.exportDialog).toBeHidden();
  // A paste on the canvas still pastes the caption, not the headline that was
  // selected when Cmd+C was pressed in the dialog.
  await app.board(0).click({ position: { x: 4, y: 4 } });
  await page.keyboard.press('Control+v');
  await expect.poll(() => copiesOf(page, 'Get started')).toBe(2);
  expect(await copiesOf(page, 'Track every habit')).toBe(1);
});

test('a popover beside the canvas keeps Delete to itself, and Undo still reaches the canvas', async ({ page }) => {
  const app = await openProject(page, 'proj_kb_popover');
  await callTool(page, 'update_element', { artboardId: BOARD, elementId: 'subtitle', content: EDITED_SUBTITLE });
  await clickLayer(page, 'headline');
  await expect(app.selectedElement).toHaveCount(1);

  await page.getByRole('button', { name: 'Import a font from your computer' }).click();
  const popover = page.getByRole('dialog').filter({ hasText: 'Your fonts' });
  await expect(popover).toBeVisible();
  expect(await focusIn(page)).toBe('popover');
  await page.keyboard.press('Delete');
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Control+a');
  expect(await ids(page), 'the selected headline is still there').toContain('headline');

  // Taking back the last change is still the obvious thing to want here.
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await elements(page)).find((el) => el.id === 'subtitle')?.content).toBe(SUBTITLE);
  expect(await ids(page)).toEqual(['headline', 'caption', 'subtitle']);
});

test('the Create menu, opened by resting the mouse on it, leaves the keys to the canvas', async ({ page }) => {
  const app = await openProject(page, 'proj_kb_hover');
  await clickLayer(page, 'caption');
  await expect(app.selectedElement).toHaveCount(1);

  await app.createButton.hover();
  const menu = page.getByRole('dialog').filter({ has: page.getByRole('button', { name: 'Start from a template', exact: true }) });
  await expect(menu).toBeVisible();
  expect(await focusIn(page), 'the focus did not move into it').not.toBe('popover');
  await page.keyboard.press('Delete');
  await expect.poll(() => ids(page)).not.toContain('caption');
});

test('a menu keeps Delete and the tool keys to itself', async ({ page }) => {
  const app = await openProject(page, 'proj_kb_menu');
  await clickLayer(page, 'caption');
  await expect(app.selectedElement).toHaveCount(1);

  await page.locator('button[title^="Showing "]').first().click();
  await expect(page.getByRole('menu')).toBeVisible();
  expect(await focusIn(page)).toBe('menu');
  await page.keyboard.press('Delete');
  await page.keyboard.press('h');
  expect(await ids(page), 'the selected caption is still there').toContain('caption');
  await expect(app.panTool).not.toHaveClass(ON);

  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);
  await expect(app.selectedElement).toHaveCount(1);
});
