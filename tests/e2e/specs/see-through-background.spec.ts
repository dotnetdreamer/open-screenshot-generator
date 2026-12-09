// A see-through artboard background, and what shows through it. A store
// screenshot can't have an alpha channel, so the export lays the artboard over
// white once (exportRaster.ts), and the editor and the preview show the same
// white (ARTBOARD_BACKING). Before, Chromium drew the colour twice over black
// and WebKit dropped the alpha: rgba(255, 0, 0, 0.3) exported as 130, 0, 0 in
// one and 255, 0, 0 in the other, and the canvas showed 233, 156, 156.

import { readFileSync } from 'node:fs';
import type { Download, Page } from '@playwright/test';
import { test, expect } from '../fixtures/test';
import type { TauriHarness } from '../fixtures/tauri';
import { put } from '../fixtures/db';
import type { Editor } from '../helpers/editor';
import { pixels } from '../helpers/pixels';

/** Red at 30 percent over white. */
const OVER_WHITE = [255, 178, 178];
const NAVY = [20, 33, 61];
const SIZE = { width: 1206, height: 2622 };

/** One artboard in `background` (a colour, or the board's background fields) with nothing on it, opened in the editor. */
async function openBoard(app: Editor, page: Page, name: string, background: string | Record<string, unknown>): Promise<void> {
  await expect(app.startDialog).toBeVisible();
  await expect
    .poll(
      () =>
        page.evaluate(
          () =>
            new Promise<boolean>((resolve) => {
              const open = indexedDB.open('ProjectDatabase');
              open.onerror = () => resolve(false);
              open.onsuccess = () => {
                const has = open.result.objectStoreNames.contains('projects');
                open.result.close();
                resolve(has);
              };
            })
        ),
      { timeout: 30_000 }
    )
    .toBe(true);
  const id = `see_through_${name.toLowerCase()}`;
  await put(page, 'projects', {
    id,
    name,
    timestamp: new Date('2026-12-03T10:00:00.000Z'),
    projectData: [{
      id: `${id}_board`, name, size: SIZE, zoom: 1, position: { x: 50, y: 50 }, elements: [],
      ...(typeof background === 'string' ? { backgroundColor: background } : background),
    }],
  });
  await app.goto(`/?projectId=${id}`);
  await expect(app.artboards).toHaveCount(1, { timeout: 45_000 });
}

/** Exports the one artboard through the Export dialog and returns the PNG. */
async function exportPng(app: Editor, page: Page, tauri: TauriHarness, isDesktop: boolean, name: string): Promise<Buffer> {
  const downloads: Download[] = [];
  page.on('download', (download) => downloads.push(download));
  await app.openExportDialog();
  await app.exportDialog.getByRole('button', { name: 'Export', exact: true }).click();
  await expect(app.exportDialog).toBeHidden();
  const file = `01_${name}_iPhone-6_3-Portrait_1206x2622.png`;
  if (isDesktop) {
    await tauri.waitForFiles(1, 120_000);
    const written = await tauri.lastPng();
    expect(written?.path).toBe(`/tmp/osg-e2e/${file}`);
    return Buffer.from(written!.base64, 'base64');
  }
  await expect.poll(() => downloads.length, { timeout: 120_000 }).toBe(1);
  expect(downloads[0].suggestedFilename()).toBe(file);
  return readFileSync(await downloads[0].path());
}

/** IHDR's colour type: 2 is RGB with no alpha channel, 6 has one. */
function colourType(png: Buffer): number {
  expect(png.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
  return png[25];
}

/** The middle of a PNG, as RGB. */
async function middle(page: Page, png: Buffer): Promise<number[]> {
  const size = { width: png.readUInt32BE(16), height: png.readUInt32BE(20) };
  const [rgba] = await pixels(page, png, [[Math.floor(size.width / 2), Math.floor(size.height / 2)]]);
  return rgba.slice(0, 3);
}

/** Soft, so one run names every place that's off: the canvas, the preview and the PNG. */
function expectNear(actual: number[], expected: number[], what: string, tolerance = 1): void {
  const off = Math.max(...expected.map((channel, i) => Math.abs(channel - actual[i])));
  expect.soft(off, `${what}: got ${actual.join(', ')}, wanted ${expected.join(', ')}`).toBeLessThanOrEqual(tolerance);
}

test('a see-through background is over white on the canvas, in the preview and in the PNG', async ({ app, page, tauri, isDesktop }) => {
  test.setTimeout(180_000);
  await openBoard(app, page, 'Glass', 'rgba(255, 0, 0, 0.3)');

  // What the person sees, read off the screen.
  expectNear(await middle(page, await app.board(0).screenshot()), OVER_WHITE, 'the canvas', 2);

  await app.openPreview();
  const shown = page.locator('[data-artboard-surface]').first();
  await expect(shown).toBeVisible();
  expectNear(await middle(page, await shown.screenshot()), OVER_WHITE, 'the preview', 2);
  await app.closeDialog();
  await expect(app.previewDialog).toBeHidden();

  const png = await exportPng(app, page, tauri, isDesktop, 'Glass');
  expect(colourType(png), 'no alpha channel').toBe(2);
  expectNear(await middle(page, png), OVER_WHITE, 'the PNG');
});

test('a gradient that goes see-through fades to white on the canvas, in the preview and in the PNG, as in the App Preview video', async ({ app, page, tauri, isDesktop }) => {
  test.setTimeout(180_000);
  // Left to right, red to nothing: half way it's red at half strength over white.
  await openBoard(app, page, 'Fade', { backgroundType: 'gradient', backgroundGradient: { color1: '#ff0000', color2: 'transparent', angle: 90 } });
  const halfway = [255, 128, 128];
  expectNear(await middle(page, await app.board(0).screenshot()), halfway, 'the canvas', 3);
  await app.openPreview();
  const shown = page.locator('[data-artboard-surface]').first();
  await expect(shown).toBeVisible();
  expectNear(await middle(page, await shown.screenshot()), halfway, 'the preview', 3);
  await app.closeDialog();
  await expect(app.previewDialog).toBeHidden();
  const png = await exportPng(app, page, tauri, isDesktop, 'Fade');
  expect(colourType(png)).toBe(2);
  expectNear(await middle(page, png), halfway, 'the PNG', 2);
});

test('an hsl() colour is the colour on the canvas, in the preview and in the PNG, not white', async ({ app, page, tauri, isDesktop }) => {
  test.setTimeout(180_000);
  await openBoard(app, page, 'Leaf', 'hsl(144 75% 40% / 65%)');
  // hsl(144 75% 40%) is 25, 179, 87; at 65 per cent over white, 106, 205, 146.
  const leaf = [106, 205, 146];
  expectNear(await middle(page, await app.board(0).screenshot()), leaf, 'the canvas', 3);
  await app.openPreview();
  const shown = page.locator('[data-artboard-surface]').first();
  await expect(shown).toBeVisible();
  expectNear(await middle(page, await shown.screenshot()), leaf, 'the preview', 3);
  await app.closeDialog();
  await expect(app.previewDialog).toBeHidden();
  const png = await exportPng(app, page, tauri, isDesktop, 'Leaf');
  expectNear(await middle(page, png), leaf, 'the PNG', 2);
});

test('an opaque background keeps its colour to the edges, with none of the white behind it showing', async ({ app, page, tauri, isDesktop }) => {
  test.setTimeout(180_000);
  await openBoard(app, page, 'Navy', '#14213D');
  const png = await exportPng(app, page, tauri, isDesktop, 'Navy');
  expect(colourType(png)).toBe(2);
  const right = SIZE.width - 1;
  const bottom = SIZE.height - 1;
  const edges: Array<[number, number]> = [
    [0, 0], [right, 0], [0, bottom], [right, bottom],
    [603, 0], [603, bottom], [0, 1311], [right, 1311],
  ];
  for (const [index, rgba] of (await pixels(page, png, edges)).entries()) {
    expectNear(rgba.slice(0, 3), NAVY, `the edge at ${edges[index].join(', ')}`, 0);
  }
});

test('without CompressionStream, as in Safari before 16.4, the PNG still has no alpha channel', async ({ app, page, tauri, isDesktop }) => {
  test.setTimeout(180_000);
  await page.addInitScript(() => {
    delete (window as { CompressionStream?: unknown }).CompressionStream;
  });
  await openBoard(app, page, 'Legacy', 'rgba(255, 0, 0, 0.3)');
  expect(await page.evaluate(() => typeof CompressionStream)).toBe('undefined');
  const png = await exportPng(app, page, tauri, isDesktop, 'Legacy');
  expect(colourType(png), 'no alpha channel').toBe(2);
  expectNear(await middle(page, png), OVER_WHITE, 'the PNG');
});
