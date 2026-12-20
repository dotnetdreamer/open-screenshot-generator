// A letter can lean out past the end of its line: the top of a slanted "l", the
// tail of a "j". The text box used to clip on all four sides, so wherever a
// line came up to the side of its box the last letter was cut off straight, on
// the canvas and in every export. It clips at the top and the bottom now, where
// copy that has grown too tall for its box still has to end (textLean.ts).
// A face with no italic of its own is slanted by the browser, and WebKit then
// painted the slant only with the help of shadows nobody sees (leanShadows).

import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { BrowserContext, Download, Locator, Page } from '@playwright/test';
import { test, expect } from '../fixtures/test';
import type { TauriHarness } from '../fixtures/tauri';
import { put } from '../fixtures/db';
import type { Editor } from '../helpers/editor';
import { pixels } from '../helpers/pixels';

const SIZE = { width: 1206, height: 2900 };
/** A slanted "l" of 400 px leans about 30 px out. The right-aligned lines here end at the side of their box. */
const LEANS = { x: 100, width: 700, height: 440, fontSize: 120 };
const SOLID_Y = 200;
const GRADIENT_Y = 900;
const TALL_Y = 1600;
const SLANTED_Y = 2350;

/** A built-in family that is Noto Sans here, upright only, so its italic is slanted by the browser. The suite runs offline. */
const UPRIGHT_ONLY = 'Outfit';
const NOTO_SANS_FILE = path.resolve('node_modules/next/dist/compiled/@vercel/og/noto-sans-v27-latin-regular.ttf');

async function serveUprightOnly(context: BrowserContext): Promise<void> {
  const cors = { 'access-control-allow-origin': '*' };
  await context.route('https://fonts.gstatic.com/**', (route) =>
    route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'font/ttf' }, body: readFileSync(NOTO_SANS_FILE) })
  );
  await context.route('https://fonts.googleapis.com/**', (route) =>
    route.fulfill({
      status: 200,
      headers: { ...cors, 'content-type': 'text/css' },
      body: `@font-face { font-family: '${UPRIGHT_ONLY}'; font-style: normal; font-weight: 100 900; src: url(https://fonts.gstatic.com/e2e/upright.ttf) format('truetype'); }`,
    })
  );
}

const line = (id: string, y: number, extra: Record<string, unknown> = {}) => ({
  id,
  type: 'text',
  name: id,
  position: { x: LEANS.x, y },
  size: { width: LEANS.width, height: LEANS.height },
  rotation: 0,
  scale: 1,
  content: 'fill',
  fontSize: LEANS.fontSize,
  fontFamily: 'Arial',
  fontStyle: 'italic',
  fontWeight: '700',
  color: '#e02020',
  textAlign: 'right',
  lineHeight: 1.1,
  ...extra,
});

/** One white artboard with a solid line, one in a gradient, one with more lines than its box holds, and one the browser slants. */
async function openBoard(app: Editor, page: Page, context: BrowserContext): Promise<void> {
  await serveUprightOnly(context);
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
  await put(page, 'projects', {
    id: 'text_edges',
    name: 'Edges',
    timestamp: new Date('2026-12-17T10:00:00.000Z'),
    projectData: [
      {
        id: 'text_edges_board',
        name: 'Edges',
        size: SIZE,
        zoom: 1,
        position: { x: 50, y: 50 },
        backgroundColor: '#ffffff',
        elements: [
          line('solid', SOLID_Y),
          line('gradient', GRADIENT_Y, { fillGradient: { color1: '#e02020', color2: '#2020e0', angle: 90 } }),
          line('tall', TALL_Y, { content: 'fill\nfill\nfill', size: { width: LEANS.width, height: 500 } }),
          // With a shadow like Roamo's 3D words: WebKit cut the slant off where the shadow's filter starts.
          line('slanted', SLANTED_Y, { fontFamily: UPRIGHT_ONLY, shadow: { x: 0, y: 12, blur: 0, color: '#2020e0' } }),
        ],
      },
    ],
  });
  await app.goto('/?projectId=text_edges');
  await expect(app.artboards).toHaveCount(1, { timeout: 45_000 });
  // Drawn in the served face, which has no italic, and not in a fallback that has one.
  const served = () =>
    page.evaluate(
      (family) => [...document.fonts].some((face) => face.family.replace(/["']/g, '') === family && face.status === 'loaded'),
      UPRIGHT_ONLY
    );
  await expect.poll(served, { timeout: 30_000 }).toBe(true);
  await page.evaluate(() => document.fonts.ready);
}

async function exportPng(app: Editor, page: Page, tauri: TauriHarness, isDesktop: boolean): Promise<Buffer> {
  const downloads: Download[] = [];
  page.on('download', (download) => downloads.push(download));
  await app.openExportDialog();
  await app.exportDialog.getByRole('button', { name: 'Export', exact: true }).click();
  await expect(app.exportDialog).toBeHidden();
  if (isDesktop) {
    await tauri.waitForFiles(1, 120_000);
    return Buffer.from((await tauri.lastPng())!.base64, 'base64');
  }
  await expect.poll(() => downloads.length, { timeout: 120_000 }).toBe(1);
  return readFileSync(await downloads[0].path());
}

/** The colours in a part of the artboard, read off a picture of all of it at any size. White is left out. */
async function inkIn(page: Page, png: Buffer, area: { x: number; y: number; width: number; height: number }): Promise<number[][]> {
  const scale = png.readUInt32BE(16) / SIZE.width;
  const points: Array<[number, number]> = [];
  const step = Math.max(1, Math.floor(2 * scale));
  for (let y = Math.ceil(area.y * scale); y < (area.y + area.height) * scale; y += step) {
    for (let x = Math.ceil(area.x * scale); x < (area.x + area.width) * scale; x += step) points.push([x, y]);
  }
  return (await pixels(page, png, points)).filter(([r, g, b]) => Math.min(r, g, b) < 120);
}

/** What has to be true wherever the artboard is drawn. */
async function expectWholeLetters(page: Page, png: Buffer, where: string): Promise<void> {
  // A little clear of the side, so a soft edge doesn't count.
  const beside = (y: number) => ({ x: LEANS.x + LEANS.width + 5, y, width: 40, height: LEANS.height });
  const solid = await inkIn(page, png, beside(SOLID_Y));
  expect(solid.length, `${where}: the last letter is cut off at the side of its box`).toBeGreaterThan(0);

  const gradient = await inkIn(page, png, beside(GRADIENT_Y));
  expect(gradient.length, `${where}: the last letter in a gradient is cut off`).toBeGreaterThan(0);
  // The gradient ends in blue where the box does, and goes on in it.
  for (const [r, , b] of gradient) expect(b - r, `${where}: ${r}, ${b}`).toBeGreaterThan(60);

  const slanted = await inkIn(page, png, beside(SLANTED_Y));
  expect(slanted.length, `${where}: a letter the browser slants is cut off at the side of its box`).toBeGreaterThan(0);

  // Three lines of 440 in a box of 500: what is over the top and under the bottom stays off.
  const tall = { x: LEANS.x, width: LEANS.width };
  expect(await inkIn(page, png, { ...tall, y: TALL_Y - 120, height: 115 }), `${where}: over the top`).toEqual([]);
  expect(await inkIn(page, png, { ...tall, y: TALL_Y + 505, height: 115 }), `${where}: under the bottom`).toEqual([]);
  expect((await inkIn(page, png, { ...tall, y: TALL_Y, height: 500 })).length).toBeGreaterThan(0);
}

/** Firefox has no plain text mode and gets the other one. */
const EDITING = /^(?:true|plaintext-only)$/;

const overflowOf = (body: Locator) =>
  body.evaluate((node) => {
    const { overflowX, overflowY } = getComputedStyle(node);
    return [overflowX, overflowY];
  });

test('a letter that leans out past the side of its text box is whole on the canvas, in the preview and in the PNG', async ({
  app,
  page,
  context,
  tauri,
  isDesktop,
}) => {
  test.setTimeout(180_000);
  await openBoard(app, page, context);
  await expectWholeLetters(page, await app.board(0).screenshot(), 'the canvas');

  await app.openPreview();
  const shown = page.locator('[data-artboard-surface]').first();
  await expect(shown).toBeVisible();
  await expectWholeLetters(page, await shown.screenshot(), 'the preview');
  await app.closeDialog();
  await expect(app.previewDialog).toBeHidden();

  await expectWholeLetters(page, await exportPng(app, page, tauri, isDesktop), 'the PNG');
});

test('a text box clips all round while it is edited, so it can scroll to the caret, and opens its sides again after', async ({ app, page, context }) => {
  await openBoard(app, page, context);
  const layer = app.board(0).locator('[data-element-id="solid"]');
  const body = layer.locator('[data-text-body]');
  expect(await overflowOf(body)).toEqual(['visible', 'clip']);

  await layer.click();
  await body.dblclick();
  await expect(body).toHaveAttribute('contenteditable', EDITING);
  expect(await overflowOf(body)).toEqual(['hidden', 'hidden']);

  await page.keyboard.press('Escape');
  await expect(body).not.toHaveAttribute('contenteditable', EDITING);
  expect(await overflowOf(body)).toEqual(['visible', 'clip']);
});
