import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { BrowserContext, Download, Locator, Page } from '@playwright/test';
import { test, expect } from '../fixtures/test';
import type { TauriHarness } from '../fixtures/tauri';
import { put, waitForProject } from '../fixtures/db';
import { centreOf, expectBoardSize, fingerDragTile } from '../helpers/canvas';
import type { Editor } from '../helpers/editor';
import { pixels } from '../helpers/pixels';

/**
 * App Store header and search art, new in iOS 27 (src/lib/creative).
 *
 * The art lives in the same project as the screenshots, so most of what can
 * break is somewhere else: a Canvas Size change, an export, the store mockup.
 * Each test adds the art through the toolbar the way a user does and then
 * asserts on one of those neighbours.
 */

function creativeDialog(page: Page) {
  return page.getByRole('dialog').filter({ hasText: 'App Store header and search' });
}

/** The toolbar's + menu, default looks, Add. Leaves the header selected. */
async function addHeaderAndSearch(app: Editor, page: Page, boardsAfter = 3): Promise<void> {
  await app.create('App Store header and search art');
  const dialog = creativeDialog(page);
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('heading', { name: 'Product page header' })).toBeVisible();
  await expect(dialog.getByRole('heading', { name: 'Search results' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Add 2 artboards', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(app.artboards).toHaveCount(boardsAfter);
}

/** Put one project into the database and open it. Seeding needs the app's own schema in place first. */
async function openStoredProject(app: Editor, page: Page, id: string, name: string, boards: unknown[]): Promise<void> {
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
  await put(page, 'projects', { id, name, timestamp: new Date('2026-11-12T10:00:00.000Z'), projectData: boards });
  await app.goto(`/?projectId=${id}`);
  await expect(app.artboards).toHaveCount(boards.length, { timeout: 45_000 });
}

/** A screenshot artboard with one headline, set in `fontFamily`. */
function screenshotBoard(fontFamily: string): Record<string, unknown> {
  return {
    id: 'creative_type_board',
    name: 'Screenshot',
    size: { width: 1206, height: 2622 },
    backgroundColor: '#14213D',
    zoom: 1,
    position: { x: 50, y: 50 },
    elements: [
      {
        id: 'creative_type_headline',
        type: 'text',
        name: 'Headline',
        position: { x: 103, y: 300 },
        size: { width: 1000, height: 1200 },
        rotation: 0,
        scale: 1,
        content: 'Calm mornings for the whole family',
        fontSize: 48,
        color: '#FFFFFF',
        fontFamily,
        fontWeight: '700',
        textAlign: 'center',
        lineHeight: 1.2,
      },
    ],
  };
}

/**
 * Open a stored project whose one screenshot sets its headline in `fontFamily`,
 * so the designs take that face too. The headline is too long to sit under a
 * name on the universal image, which leaves the name on its own there.
 */
async function openHeadlineProject(app: Editor, page: Page, fontFamily: string): Promise<void> {
  await openStoredProject(app, page, 'creative_type', 'Mommy Mornings', [screenshotBoard(fontFamily)]);
  await expect(app.board(0).locator('[data-element-id="creative_type_headline"]')).toBeVisible({ timeout: 45_000 });
}

/**
 * Search art the way the first designs laid it out, before they were sized for
 * an iPhone: an eyebrow with the app name, the headline, a line under it and
 * the phone, all inside the safe area. The headline is the user's own.
 */
function firstDesignSearchBoard(): Record<string, unknown> {
  const layer = { rotation: 0, scale: 1, fontFamily: 'Arial', textAlign: 'left' };
  return {
    id: 'artboard_old1s_search',
    name: 'Search results',
    size: { width: 3840, height: 2560 },
    backgroundColor: '#1E1B4B',
    zoom: 1,
    position: { x: 50, y: 50 },
    creativeAsset: 'search',
    elements: [
      {
        ...layer,
        id: 'cr-old1s-search-name',
        type: 'text',
        name: 'App name',
        position: { x: 966, y: 880 },
        size: { width: 1000, height: 70 },
        content: 'Mommy Mornings',
        fontSize: 13.5,
        color: '#C7D2FE',
        fontWeight: '600',
        lineHeight: 1.2,
      },
      {
        ...layer,
        id: 'cr-old1s-search-headline',
        type: 'text',
        name: 'Headline',
        position: { x: 966, y: 965 },
        size: { width: 1100, height: 330 },
        content: 'Plan your day\nyour own way',
        fontSize: 42,
        color: '#FDE68A',
        fontWeight: '700',
        lineHeight: 1.1,
      },
      {
        ...layer,
        id: 'cr-old1s-search-subhead',
        type: 'text',
        name: 'Subheadline',
        position: { x: 966, y: 1320 },
        size: { width: 1100, height: 90 },
        content: 'Mornings that start themselves',
        fontSize: 17,
        color: '#A5B4FC',
        fontWeight: '400',
        lineHeight: 1.3,
      },
      {
        id: 'cr-old1s-search-phone',
        type: 'device',
        name: 'Phone',
        deviceType: 'iphone-16-pro',
        styleType: 'normal',
        position: { x: 2250, y: 844 },
        size: { width: 500, height: 1060 },
        rotation: 0,
        scale: 1,
        screenshotSrc: '/data/projects/darzi-screen-hero.png',
        screenshotObjectFit: 'cover',
      },
    ],
  };
}

/**
 * The same art in another face, with `copy` on the layers it names and the
 * other text layers gone. Without a headline the screen goes too, which leaves
 * the name over its line.
 */
function oldArtIn(fontFamily: string, copy: Record<string, string>): Record<string, unknown> {
  const board = firstDesignSearchBoard();
  const elements = (board.elements as { id: string }[]).flatMap((layer) => {
    const part = layer.id.split('-').pop()!;
    if (part === 'phone') return copy.headline ? [layer] : [];
    return copy[part] ? [{ ...layer, fontFamily, content: copy[part] }] : [];
  });
  return { ...board, elements };
}

/** Press Rebuild design on the only piece of art there is, and wait until the check passes. */
async function rebuildFromChip(page: Page): Promise<void> {
  const chip = page.getByTitle(/^App Store check for /);
  await chip.click();
  await page.getByRole('button', { name: 'Rebuild design', exact: true }).click();
  await expect(chip).toContainText('Ready');
}

/** What the page drew for each text layer of the generated designs. */
function drawnText(app: Editor): Promise<{ text: string; lines: number; overflow: number }[]> {
  return app.artboards.locator('[data-element-id^="cr-"] [data-text-body]').evaluateAll((nodes) =>
    nodes.map((node) => {
      const range = document.createRange();
      range.selectNodeContents(node);
      const tops = new Set(Array.from(range.getClientRects(), (rect) => Math.round(rect.top)));
      const box = node as HTMLElement;
      return {
        text: (node.textContent ?? '').replace(/\s+/g, ' '),
        lines: tops.size,
        // The height of the lines, with the box's padding, over the height of
        // the box that clips them. By line height, because a face's own
        // ascent and descent say nothing about where its lines fall.
        overflow: (tops.size * parseFloat(getComputedStyle(box).lineHeight) + 4) / box.offsetHeight,
      };
    })
  );
}

/**
 * A real font file: the Noto Sans that Next carries for its social images.
 * The suite runs offline and the repo keeps no font files.
 */
const NOTO_SANS_FILE = path.resolve('node_modules/next/dist/compiled/@vercel/og/noto-sans-v27-latin-regular.ttf');

/**
 * Noto Sans with its letters low in the line, the way a script face such as
 * Pacifico has them: the tail of a "g" hangs a third of an em under a line set
 * tight. Safari has no CSS for this, so the numbers are changed in the file.
 */
function lowSetNoto(): Buffer {
  const file = Buffer.from(readFileSync(NOTO_SANS_FILE));
  const table = (tag: string): number => {
    for (let at = 12; at < 12 + file.readUInt16BE(4) * 16; at += 16) {
      if (file.toString('latin1', at, at + 4) === tag) return file.readUInt32BE(at + 8);
    }
    throw new Error(`${NOTO_SANS_FILE} has no ${tag} table`);
  };
  const ascent = Math.round(file.readUInt16BE(table('head') + 18) * 1.3);
  // The three places a browser can take a line's ascent and descent from.
  for (const at of [table('hhea') + 4, table('OS/2') + 68, table('OS/2') + 74]) {
    file.writeInt16BE(ascent, at);
    file.writeInt16BE(0, at + 2);
  }
  return file;
}

/**
 * One built-in family, with the stylesheet that declares it, because the suite
 * runs offline. It is Noto Sans drawn a quarter oversize, so copy fitted in the
 * fallback is too wide for its box once the real face arrives. With `held` the
 * font file or the stylesheet is kept from the page until `release`.
 */
async function serveFace(
  context: BrowserContext,
  family: string,
  { file = readFileSync(NOTO_SANS_FILE), held }: { file?: Buffer; held?: 'file' | 'stylesheet' } = {}
): Promise<{ release: () => void }> {
  let release!: () => void;
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  const cors = { 'access-control-allow-origin': '*' };
  await context.route('https://fonts.gstatic.com/**', async (route) => {
    if (held === 'file') await released;
    await route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'font/ttf' }, body: file });
  });
  await context.route('https://fonts.googleapis.com/**', async (route) => {
    if (held === 'stylesheet') await released;
    await route.fulfill({
      status: 200,
      headers: { ...cors, 'content-type': 'text/css' },
      body: ['400', '700']
        .map(
          (weight) =>
            `@font-face { font-family: '${family}'; font-style: normal; font-weight: ${weight}; size-adjust: 125%; src: url(https://fonts.gstatic.com/e2e/late-${weight}.ttf) format('truetype'); }`
        )
        .join('\n'),
    });
  });
  return { release };
}

/** Show the project in one of its languages, by the name the menu gives it. */
async function showLanguage(page: Page, name: RegExp, code: string): Promise<void> {
  await page.locator('button[title^="Showing "]').first().click();
  await page.getByRole('menuitemcheckbox', { name }).click();
  await expect(page.locator('[data-canvas-locale]').first()).toHaveAttribute('data-canvas-locale', code);
}

/**
 * How much of its letters a text box cuts off at the top and the bottom, as a
 * share of the size of the type: the rows of pixels around it that get the
 * colour of the text only once the box lets everything through.
 */
async function shareCut(page: Page, text: Locator): Promise<number> {
  await text.scrollIntoViewIfNeeded();
  const box = (await text.boundingBox())!;
  const { glyph, colour, right } = await text.evaluate((node) => {
    const layer = node as HTMLElement;
    const { fontSize, color } = getComputedStyle(layer);
    let canvas = layer.parentElement!;
    while (canvas.parentElement && !/auto|scroll/.test(getComputedStyle(canvas).overflowY)) canvas = canvas.parentElement;
    return {
      glyph: (parseFloat(fontSize) * layer.getBoundingClientRect().height) / layer.offsetHeight,
      colour: color.match(/\d+/g)!.slice(0, 3).map(Number),
      // Clear of the canvas's scroll bar, which comes and goes over the last letters.
      right: canvas.getBoundingClientRect().right - 20,
    };
  });
  const top = Math.max(0, Math.floor(box.y - glyph));
  const left = Math.max(0, Math.floor(box.x));
  const clip = {
    x: left,
    y: top,
    width: Math.floor(Math.min(right, box.x + box.width)) - left,
    height: Math.min(page.viewportSize()!.height, Math.ceil(box.y + box.height + glyph)) - top,
  };
  const shown = await page.screenshot({ clip });
  await text.evaluate((node) => (node as HTMLElement).style.setProperty('overflow', 'visible', 'important'));
  const whole = await page.screenshot({ clip });
  await text.evaluate((node) => (node as HTMLElement).style.removeProperty('overflow'));
  const rows = await page.evaluate(
    async ({ pngs, colour }) => {
      const [a, b] = await Promise.all(
        pngs.map(async (png) => {
          const picture = new Image();
          picture.src = `data:image/png;base64,${png}`;
          await picture.decode();
          const canvas = document.createElement('canvas');
          canvas.width = picture.naturalWidth;
          canvas.height = picture.naturalHeight;
          const context = canvas.getContext('2d')!;
          context.drawImage(picture, 0, 0);
          return context.getImageData(0, 0, canvas.width, canvas.height);
        })
      );
      const inked = ({ data }: ImageData, at: number) => colour.every((channel, i) => Math.abs(data[at + i] - channel) < 50);
      const cut = new Set<number>();
      for (let at = 0; at < b.data.length; at += 4) if (inked(b, at) && !inked(a, at)) cut.add(Math.floor(at / 4 / b.width));
      return cut.size;
    },
    { pngs: [shown, whole].map((png) => png.toString('base64')), colour }
  );
  return (rows * clip.height) / shown.readUInt32BE(20) / glyph;
}

/** The store check passes, and the page shows each of these texts with nothing cut off it. */
async function expectWholeLetters(app: Editor, page: Page, where: string, copy: string[]): Promise<void> {
  await expect(page.getByTitle(/^App Store check for /), where).toContainText('Ready');
  const layers = await drawnText(app);
  expect(layers.map(({ text }) => text.replace(/\s/g, '')).sort(), where).toEqual(copy.map((text) => text.replace(/\s/g, '')).sort());
  for (const layer of layers) expect(layer.overflow, `${where}: ${layer.text}`).toBeLessThanOrEqual(1.01);
  for (const text of await app.artboards.locator('[data-element-id^="cr-"] [data-text-body]').all()) {
    // A tenth of an em off a tail is a flat end at most. In these tests they hang half an em out of their lines.
    expect(await shareCut(page, text), `${where}: ${await text.innerText()}`).toBeLessThanOrEqual(0.1);
  }
}

function collectDownloads(page: Page): Download[] {
  const downloads: Download[] = [];
  page.on('download', (download) => downloads.push(download));
  return downloads;
}

async function exportedNames(isDesktop: boolean, tauri: TauriHarness, downloads: Download[], count: number): Promise<string[]> {
  if (isDesktop) {
    const files = await tauri.waitForFiles(count, 180_000);
    return files.map((file) => file.path.split('/').pop() ?? file.path);
  }
  await expect.poll(() => downloads.length, { timeout: 180_000 }).toBeGreaterThanOrEqual(count);
  return downloads.map((download) => download.suggestedFilename());
}

/** Width, height and colour type from IHDR. 2 is RGB with no alpha channel. */
function pngHeader(path: string): { width: number; height: number; colorType: number } {
  const bytes = readFileSync(path);
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20), colorType: bytes[25] };
}

test.describe('App Store header and search art', () => {
  test("lands at the front of the canvas at Apple's sizes, with the safe area drawn and the check passing", async ({ app, page }) => {
    await app.startBlankProject();
    await addHeaderAndSearch(app, page);

    await expectBoardSize(app.board(0), 3840, 1646);
    await expectBoardSize(app.board(1), 3840, 2560);
    await expectBoardSize(app.board(2), 1206, 2622);
    // One guide per creative artboard, none on the screenshot.
    await expect(page.getByText('Art safe area', { exact: true })).toHaveCount(2);

    const badge = page.getByTitle('App Store check for the product page header');
    await expect(badge).toContainText('Ready');
    await badge.click();
    await expect(page.getByText('Ready for App Store Connect', { exact: true })).toBeVisible();

    await waitForProject(page, (project) => {
      const boards = project.projectData as { creativeAsset?: string }[];
      return boards?.[0]?.creativeAsset === 'header' && boards[1]?.creativeAsset === 'search' && !boards[2]?.creativeAsset;
    });
  });

  test("keeps Apple's size when the canvas size changes", async ({ app, page }) => {
    await app.startBlankProject();
    await addHeaderAndSearch(app, page);
    // The header is selected, and the size button still names the screenshots.
    await expect(app.canvasSizeButton).toHaveAttribute('title', /1206 × 2622/);

    await app.canvasSizeButton.click();
    await expect(app.canvasSizeDialog).toBeVisible();
    await app.canvasSizeDialog.locator('#size-ios-6-9').click();
    await app.canvasSizeDialog.getByRole('button', { name: 'Apply', exact: true }).click();
    await expect(app.canvasSizeDialog).toBeHidden();

    await expectBoardSize(app.board(0), 3840, 1646);
    await expectBoardSize(app.board(1), 3840, 2560);
    await expectBoardSize(app.board(2), 1290, 2796);
  });

  test('the store listing opens with the header and shows the search art in place of three screenshots', async ({ app, page }) => {
    await app.startBlankProject();
    await addHeaderAndSearch(app, page);

    await app.chooseFromMenu(app.previewButton, /Store listing/i);
    const dialog = app.previewDialog;
    await expect(dialog).toBeVisible();
    // The carousel is screenshots only; the art has places of its own.
    await expect(dialog.getByText('1 screenshot', { exact: true })).toBeVisible();
    await expect(dialog.locator('[data-shot-index]')).toHaveCount(1);
    await expect(dialog.getByText(/An iPhone shows this much of the header/)).toBeVisible();

    await dialog.getByRole('button', { name: 'Search results', exact: true }).click();
    await expect(dialog.getByText(/Your search art takes the place of three screenshots here/)).toBeVisible();
    await expect(dialog.locator('[data-shot-index]')).toHaveCount(0);
  });

  test('the store listing shows as much of the art as an iPhone does, not just the safe area', async ({ app, page }) => {
    await app.startBlankProject();
    await addHeaderAndSearch(app, page);
    // The canvas marks both areas on each piece of art.
    await expect(page.getByText('Shown on an iPhone', { exact: true })).toHaveCount(2);

    await app.chooseFromMenu(app.previewButton, /Store listing/i);
    const dialog = app.previewDialog;
    await expect(dialog).toBeVisible();

    /** The window the phone shows the art through, and the whole artboard drawn behind it. */
    const boxes = async (placement: 'header' | 'search') => {
      const window = dialog.locator(`[data-creative-crop="${placement}"]`);
      await expect(window).toBeVisible();
      const shown = (await window.boundingBox())!;
      const art = (await window.locator('[data-artboard-surface]').boundingBox())!;
      return { shown, art };
    };

    // A header shows top to bottom, with a strip cut from each side. Drawn to
    // the safe area instead, it would show well under half its width.
    const header = await boxes('header');
    expect(Math.abs(header.shown.height - header.art.height)).toBeLessThan(1.5);
    expect(header.shown.width / header.art.width).toBeGreaterThan(0.82);
    expect(header.shown.width / header.art.width).toBeLessThan(0.86);
    const centre = (box: { x: number; width: number }) => box.x + box.width / 2;
    expect(Math.abs(centre(header.shown) - centre(header.art))).toBeLessThan(1.5);

    // Search art shows whole, at 3:2, as App Store Connect shows it on an iPhone.
    await dialog.getByRole('button', { name: 'Search results', exact: true }).click();
    const search = await boxes('search');
    expect(Math.abs(search.shown.width - search.art.width)).toBeLessThan(1.5);
    expect(Math.abs(search.shown.height - search.art.height)).toBeLessThan(1.5);
    expect(Math.abs(search.shown.x - search.art.x)).toBeLessThan(1.5);
    expect(Math.abs(search.shown.y - search.art.y)).toBeLessThan(1.5);
    expect(search.shown.width / search.shown.height).toBeCloseTo(1.5, 1);
  });

  // A Mac's own screen has two pixels to a point, many other screens one. The
  // dialog draws the phone smaller than its points, so either can leave the
  // edges of the header between two pixels.
  for (const density of [1, 2]) {
    test.describe(`with ${density} pixel${density === 1 ? '' : 's'} to a point`, () => {
      test.use({ deviceScaleFactor: density });

      test('the strip above a header is the top of the art upside down, with no line where the two meet', async ({ app, page }) => {
        // A white artboard with one dark picture over all of it. The white shows
        // wherever the two don't meet. One red mark is a little under the top
        // edge, one starts right under the 60 points that the strip is made of,
        // and one starts 6 points above them and runs on past them.
        const block = (id: string, y: number, height: number, x: number, width: number, colour: string) => ({
          id,
          type: 'shape',
          name: id,
          shapeType: 'rectangle',
          position: { x, y },
          size: { width, height },
          rotation: 0,
          scale: 1,
          fillColor: colour,
          strokeColor: colour,
          strokeWidth: 0,
        });
        const header = {
          id: 'creative_plain_header',
          name: 'Product page header',
          size: { width: 3840, height: 1646 },
          backgroundColor: '#FFFFFF',
          zoom: 1,
          position: { x: 50, y: 50 },
          creativeAsset: 'header',
          elements: [
            block('ground', 0, 1646, 0, 3840, '#14202A'),
            block('mark', 200, 130, 2400, 400, '#E02020'),
            block('below', 500, 300, 900, 400, '#E02020'),
            block('across', 444, 356, 2900, 300, '#E02020'),
          ],
        };
        await openStoredProject(app, page, 'creative_strip', 'Mommy Mornings', [header, screenshotBoard('Arial')]);
        await app.chooseFromMenu(app.previewButton, /Store listing/i);
        const dialog = app.previewDialog;
        const art = dialog.locator('[data-creative-crop="header"]');
        const width = page.viewportSize()!.width;

        /**
         * The red of every row of pixels from `from` to `to` points under the
         * header's top edge, a share of the way across it, and how far under
         * that edge a row starts, in points.
         */
        const redsAt = async (share: number, from: number, to: number, points = 393) => {
          const box = (await art.boundingBox())!;
          const perPoint = box.width / points;
          const top = Math.floor(box.y + from * perPoint);
          const height = Math.round(box.y + to * perPoint) - top;
          const png = await page.screenshot({ clip: { x: Math.round(box.x + box.width * share), y: top, width: 2, height } });
          const length = png.readUInt32BE(20);
          const rows = Array.from({ length }, (_, y): [number, number] => [0, y]);
          const reds = (await pixels(page, png, rows)).map(([red]) => red);
          return { reds, under: (row: number) => (top + (row * height) / length - box.y) / perPoint };
        };

        for (const [device, points, share] of [
          ['iPhone', 393, 0.35],
          ['iPad', 1024, 0.2],
        ] as const) {
          await dialog.getByRole('button', { name: device, exact: true }).click();
          // The phone is scaled to the window, so each height puts the edges of
          // the header on another part of a pixel.
          for (const height of [1000, 920, 860, 800, 760, 711, 700]) {
            await page.setViewportSize({ width, height });
            let before = '';
            await expect
              .poll(async () => {
                const last = before;
                before = JSON.stringify(await art.boundingBox());
                return before === last;
              })
              .toBe(true);
            // Beside the island and between the buttons, where only the art
            // shows. The strip lies up to ten points over the header.
            const { reds } = await redsAt(share, -8, 14, points);
            expect(Math.max(...reds), `the rows on an ${device} in a window ${height} high`).toBeLessThanOrEqual(28);
            // The top of the screen, 60 points above the header, from the frame
            // down. Antialiasing mixes the page's white into the screen's edge.
            const { reds: top } = await redsAt(share, -62, -52, points);
            expect(Math.max(...top), `the top of the screen on an ${device} in a window ${height} high`).toBeLessThanOrEqual(30);
          }
        }

        // The mark's middle is 265 pixels down the art, so on an iPhone it shows
        // 32 points under the top edge and, upside down, about as far above it.
        await page.setViewportSize({ width, height: 1000 });
        await dialog.getByRole('button', { name: 'iPhone', exact: true }).click();
        const across = (n: number) => (n - 303) / 3234;
        await expect
          .poll(async () => {
            const { reds } = await redsAt(across(2600), -40, 40);
            const row = (point: number) => reds[Math.round(((40 + point) / 80) * reds.length)];
            return [row(-30) > 150, row(0) < 60, row(32) > 150];
          })
          .toEqual([true, true, true]);
        for (const height of [1000, 800]) {
          await page.setViewportSize({ width, height });
          // The lower mark is on the header, and no part of it in the strip,
          // whose top end is the top of the screen.
          await expect
            .poll(async () => {
              const { reds } = await redsAt(across(1100), -59, 80);
              return [Math.max(...reds.slice(0, Math.round((reds.length * 50) / 139))) < 60, reds[reds.length - 1] > 150];
            })
            .toEqual([true, true]);
          // The strip is the top 60 points of the art, so of the mark that
          // starts 54 points down, it shows the top 6 points of the screen, as
          // Apple's does. Where it meets the header the strip is a few pixels
          // off, and drawn stretched a mark's edge is softer.
          await expect
            .poll(
              async () => {
                const { reds, under } = await redsAt(across(3050), -60, -30);
                const last = reds.reduce((found, red, row) => (red > 110 ? row : found), -1);
                const deep = under(last + 1) + 60;
                const pixels = ((await art.boundingBox())!.width / 393) * density;
                return Math.abs(deep - (60 - (444 * 393) / 3234)) < 0.6 + 2 / pixels ? 'about 6' : deep.toFixed(1);
              },
              { message: `points of the screen that show the mark that runs past the strip, in a window ${height} high` }
            )
            .toBe('about 6');
        }
      });
    });
  }

  test('a listing with no art says what iOS 27 adds, and the way in opens the dialog', async ({ app, page }) => {
    await app.startBlankProject();
    await app.chooseFromMenu(app.previewButton, /Store listing/i);
    await expect(app.previewDialog.getByText('New in iOS 27', { exact: true })).toBeVisible();
    await app.previewDialog.getByRole('button', { name: 'Add header and search art', exact: true }).click();
    await expect(creativeDialog(page)).toBeVisible();
    // Cancelling goes back to the listing it came from.
    await creativeDialog(page).getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(app.previewDialog.getByText('New in iOS 27', { exact: true })).toBeVisible();
  });

  test('exports under the placement names, with the screenshots still numbered from 01', async ({
    app,
    page,
    tauri,
    isDesktop,
  }) => {
    test.setTimeout(300_000);
    const downloads = collectDownloads(page);
    await app.startBlankProject();
    await addHeaderAndSearch(app, page);

    await app.openExportDialog();
    await expect(app.exportDialog.getByText('3 PNG files', { exact: true })).toBeVisible();
    await expect(app.exportDialog.getByText(/Includes 2 App Store header and search artboards/)).toBeVisible();
    await app.exportDialog.getByRole('button', { name: 'Export', exact: true }).click();

    const names = (await exportedNames(isDesktop, tauri, downloads, 3)).sort();
    expect(names).toEqual([
      '01_Blank_Artboard_iPhone-6_3-Portrait_1206x2622.png',
      'AppStore_Header_3840x1646.png',
      'AppStore_SearchResult_3840x2560.png',
    ]);

    if (!isDesktop) {
      const byName = new Map(downloads.map((download) => [download.suggestedFilename(), download]));
      // App Store Connect turns away a PNG that carries an alpha channel.
      expect(pngHeader(await byName.get('AppStore_Header_3840x1646.png')!.path())).toEqual({
        width: 3840,
        height: 1646,
        colorType: 2,
      });
      expect(pngHeader(await byName.get('AppStore_SearchResult_3840x2560.png')!.path())).toEqual({
        width: 3840,
        height: 2560,
        colorType: 2,
      });
    }
  });

  test("the sidebar's Header tab adds one design with a click, at the start of the canvas and with the name typed there", async ({
    app,
    page,
  }) => {
    await app.startBlankProject();
    await app.ensurePaletteOpen();
    await app.paletteTab('Header').click();
    const tab = page.getByRole('tabpanel', { name: 'Header' });
    await expect(tab.getByRole('heading', { name: 'Product page header' })).toBeVisible();
    await expect(tab.getByRole('heading', { name: 'Search results' })).toBeVisible();
    await expect(tab.getByRole('heading', { name: 'Universal' })).toBeVisible();

    await tab.getByLabel('App name').fill('Somnia');
    await tab.getByRole('button', { name: 'Add the Wordmark header', exact: true }).click();

    await expect(app.artboards).toHaveCount(2);
    await expectBoardSize(app.board(0), 3840, 1646);
    await expectBoardSize(app.board(1), 1206, 2622);
    await expect(app.board(0).getByText('Somnia', { exact: true })).toBeVisible();
    await expect(page.getByTitle('App Store check for the product page header')).toContainText('Ready');
    await waitForProject(page, (project) => {
      const boards = project.projectData as { creativeAsset?: string }[];
      return boards?.length === 2 && boards[0]?.creativeAsset === 'header' && !boards[1]?.creativeAsset;
    });
  });

  test('a name in capitals is set whole, in a face that sets it wider than an average letter would', async ({ app, page }) => {
    // In Arial Bold this name is 9.7 ems wide. The designs sized it by an
    // average letter, which made it 8.7, so "MORNINGS" broke onto a line its
    // box had no room for and the box cut it off.
    await openHeadlineProject(app, page, 'Arial');
    await app.ensurePaletteOpen();
    await app.paletteTab('Header').click();
    const tab = page.getByRole('tabpanel', { name: 'Header' });
    await tab.getByLabel('App name').fill('MOMMY MORNINGS');
    const designs = ['Wordmark header', 'Wordmark search result', 'Wordmark universal image', 'Name and screen universal image'];
    for (const [index, design] of designs.entries()) {
      await tab.getByRole('button', { name: `Add the ${design}`, exact: true }).click();
      await expect(app.artboards).toHaveCount(index + 2);
    }

    // The app's own check, which measures each text layer against its box.
    // The project has no screenshot, so the screen design shows the example
    // one, and that is all the check has to say.
    const chips = page.getByTitle(/^App Store check for /);
    await expect(chips).toHaveCount(designs.length);
    await expect(chips.filter({ hasText: 'Ready' })).toHaveCount(designs.length - 1);
    const example = chips.filter({ hasText: '1 to check' });
    await example.click();
    await expect(page.getByText('A phone shows no screenshot of your app', { exact: true })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByText('A phone shows no screenshot of your app', { exact: true })).toBeHidden();

    // And the page itself: no layer draws lines taller than the box that clips
    // them, and the name never breaks inside a word.
    const layers = await drawnText(app);
    const names = layers.filter((layer) => layer.text === 'MOMMY MORNINGS');
    expect(names).toHaveLength(designs.length);
    for (const layer of layers) expect(layer.overflow, layer.text).toBeLessThanOrEqual(1.01);
    for (const name of names) expect(name.lines, 'one line a word at most').toBeLessThanOrEqual(2);
  });

  test('a design added before its font has arrived waits for the font, and is fitted in it', async ({
    app,
    page,
    context,
  }) => {
    const face = await serveFace(context, 'Late Wide', { held: 'file' });
    await openHeadlineProject(app, page, 'Late Wide');
    await app.ensurePaletteOpen();
    await app.paletteTab('Header').click();
    const tab = page.getByRole('tabpanel', { name: 'Header' });
    await tab.getByLabel('App name').fill('MOMMY MORNINGS');
    await tab.getByRole('button', { name: 'Add the Wordmark universal image', exact: true }).click();

    // The type is fitted by measuring it. Measured now it would be fitted in
    // the fallback, so the design holds off until the face is on the page.
    await page.waitForTimeout(500);
    await expect(app.artboards).toHaveCount(1);

    face.release();
    await expect(app.artboards).toHaveCount(2);
    await expect(page.getByTitle('App Store check for the universal')).toContainText('Ready');
    await expect
      .poll(() => page.evaluate(() => document.fonts.check('700 16px "Late Wide"')), { timeout: 15_000 })
      .toBe(true);
    const [name] = (await drawnText(app)).filter((layer) => layer.text === 'MOMMY MORNINGS');
    expect(name.overflow).toBeLessThanOrEqual(1.01);
    expect(name.lines).toBeLessThanOrEqual(2);
  });

  test('art made before the designs were sized for an iPhone is rebuilt from its chip, and Undo brings it back', async ({
    app,
    page,
  }) => {
    await openStoredProject(app, page, 'creative_old', 'Mommy Mornings', [firstDesignSearchBoard(), screenshotBoard('Arial')]);
    const chip = page.getByTitle('App Store check for the search results');
    const headline = app.board(0).locator('[data-element-id="cr-old1s-search-headline"] [data-text-body]');
    const glyph = () => headline.evaluate((node) => parseFloat(getComputedStyle(node).fontSize));
    await expect(headline).toHaveText(/Plan your day\s*your own way/);
    expect(await glyph()).toBeCloseTo(140, 0);

    // The check says what is wrong with it, and the chip offers the way out.
    await expect(chip).toContainText('to check');
    await chip.click();
    await expect(page.getByText('Looks small on an iPhone', { exact: true })).toBeVisible();
    await expect(page.getByText('Too small to read on an iPhone', { exact: true }).first()).toBeVisible();
    await page.getByRole('button', { name: 'Rebuild design', exact: true }).click();

    // The user's own words on the same layers, at a size an iPhone shows well.
    await expect(chip).toContainText('Ready');
    await expect(headline).toHaveText(/Plan your day\s*your own way/);
    expect(await glyph()).toBeGreaterThan(200);
    await expect(app.board(0).locator('[data-element-id="cr-old1s-search-subhead"]')).toContainText('Mornings that start themselves');
    // Search art no longer repeats the app name over its headline.
    await expect(app.board(0).locator('[data-element-id="cr-old1s-search-name"]')).toHaveCount(0);
    for (const layer of await drawnText(app)) expect(layer.overflow, layer.text).toBeLessThanOrEqual(1.01);
    // It is the same artboard, saved with its new layout.
    await waitForProject(page, (project) => {
      const boards = project.projectData as { id: string; elements: { id: string; fontSize?: number }[] }[];
      const art = boards?.find((board) => board.id === 'artboard_old1s_search');
      const saved = art?.elements.find((el) => el.id === 'cr-old1s-search-headline');
      return !!saved && (saved.fontSize ?? 0) > 60 && !art!.elements.some((el) => el.id === 'cr-old1s-search-name');
    });

    // One step back is the layout it had.
    await app.undoButton.click();
    await expect(chip).toContainText('to check');
    expect(await glyph()).toBeCloseTo(140, 0);
    await expect(app.board(0).locator('[data-element-id="cr-old1s-search-name"]')).toHaveCount(1);
  });

  // The reported case: a copy of a layer of the design, pasted and sent behind
  // it, then the artboard duplicated and its copy laid out again. The copy's
  // layers lost the ids that say which part of the design each is, so its
  // design was read off their names, and the pasted one was taken for its
  // headline.
  test('a duplicated design is laid out again as the design, and a layer the user pasted on it stays where it is', async ({
    app,
    page,
  }) => {
    const art = firstDesignSearchBoard();
    const layers = art.elements as Record<string, unknown>[];
    const pasted = { ...layers.find((layer) => layer.name === 'Headline'), id: 'el_pasted_1', content: 'Always in sync', position: { x: 300, y: 300 } };
    await openStoredProject(app, page, 'creative_copied', 'Mommy Mornings', [{ ...art, elements: [pasted, ...layers] }, screenshotBoard('Arial')]);
    await expect(app.artboards).toHaveCount(2);

    // The board's toolbar names its buttons in tooltips only (canvas.spec.ts).
    // A board with nothing that moves has no play button, so Duplicate is second.
    const duplicate = page.locator('div.absolute.-top-9').nth(0).getByRole('button').nth(1);
    await duplicate.hover();
    await expect(page.getByRole('tooltip', { name: 'Duplicate Artboard' })).toBeVisible();
    await duplicate.click();
    await expect(app.artboards).toHaveCount(3);

    const chip = page.getByTitle('App Store check for the search results').nth(1);
    await chip.click();
    await page.getByRole('button', { name: 'Rebuild design', exact: true }).click();
    // What is left to check is the pasted layer, which is outside the safe area.
    await expect(chip).toContainText('1 to check');
    await expect(app.board(1).getByText('Always in sync', { exact: true })).toBeVisible();

    type Saved = {
      id: string;
      creativeAsset?: string;
      elements: { id: string; name?: string; content?: string; fontSize?: number; position: { x: number; y: number } }[];
    };
    await waitForProject(page, (project) => {
      const boards = project.projectData as Saved[];
      const copy = boards?.find((board) => board.creativeAsset === 'search' && board.id !== 'artboard_old1s_search');
      if (!copy) return false;
      const [first] = copy.elements;
      const headline = copy.elements.find((el) => /^cr-.+-search-headline$/.test(el.id));
      // Laid out again, as a layer of its own: sized for an iPhone, and no
      // name over it any more.
      const rebuilt =
        !!headline &&
        headline.id !== 'cr-old1s-search-headline' &&
        (headline.fontSize ?? 0) > 60 &&
        !copy.elements.some((el) => el.name === 'App name');
      // The pasted layer is still behind the design, where it was, saying what
      // it said, and the design's headline still says its words.
      return (
        rebuilt &&
        first?.content === 'Always in sync' &&
        first.position.x === 300 &&
        first.position.y === 300 &&
        copy.elements.filter((el) => el.content === 'Always in sync').length === 1 &&
        /Plan your day\s*your own way/.test(headline.content ?? '')
      );
    });
  });

  // The reported case: the name pasted, renamed in Layers and moved up, off
  // where the design sets it, the design's own deleted, then the artboard
  // duplicated. Rebuild added the design's name back under the copy.
  test('a pasted copy of the name, renamed and moved off where the name was, keeps the name out through a duplicate and Rebuild', async ({
    app,
    page,
  }) => {
    await app.startBlankProject();
    await app.ensurePaletteOpen();
    await app.paletteTab('Header').click();
    const tab = page.getByRole('tabpanel', { name: 'Header' });
    await tab.getByLabel('App name').fill('Somnia');
    await tab.getByRole('button', { name: 'Add the Name and screen header', exact: true }).click();
    await expect(app.artboards).toHaveCount(2);

    const original = app.board(0).locator('[data-element-id^="cr-"]').filter({ hasText: 'Somnia' });
    await original.click();
    await page.keyboard.press('ControlOrMeta+c');
    await page.keyboard.press('ControlOrMeta+v');
    const copy = app.board(0).locator('[data-element-id^="el_"]').filter({ hasText: 'Somnia' });
    await expect(copy).toHaveCount(1);
    const copyId = (await copy.getAttribute('data-element-id'))!;
    // The paste is selected: up and clear of where the design sets the name.
    for (let step = 0; step < 45; step++) await page.keyboard.press('Shift+ArrowUp');
    await page.locator(`[data-drop-anchor="${copyId}"]`).getByRole('button').first().dblclick();
    await page.getByLabel('Rename layer').fill('Custom title');
    await page.keyboard.press('Enter');
    await original.click();
    await page.keyboard.press('Delete');
    await expect(original).toHaveCount(0);

    const duplicate = page.locator('div.absolute.-top-9').nth(0).getByRole('button').nth(1);
    await duplicate.hover();
    await expect(page.getByRole('tooltip', { name: 'Duplicate Artboard' })).toBeVisible();
    await duplicate.click();
    await expect(app.artboards).toHaveCount(3);
    const rebuild = page.getByRole('button', { name: 'Rebuild design', exact: true });
    for (const at of [0, 1]) {
      await page.getByTitle('App Store check for the product page header').nth(at).click();
      await rebuild.click();
      // One check open at a time: the first is closed before the second opens.
      await page.keyboard.press('Escape');
      await expect(rebuild).toHaveCount(0);
    }

    type Saved = { creativeAsset?: string; elements: { id: string; type: string; name?: string; content?: string; copyOfName?: boolean }[] };
    await waitForProject(page, (project) => {
      const headers = (project.projectData as Saved[] | undefined)?.filter((board) => board.creativeAsset === 'header') ?? [];
      return (
        headers.length === 2 &&
        headers.every((board) => {
          const names = board.elements.filter((el) => el.type === 'text' && el.content === 'Somnia');
          return (
            names.length === 1 &&
            names[0].name === 'Custom title' &&
            names[0].copyOfName === true &&
            !board.elements.some((el) => /-header-name$/.test(el.id))
          );
        })
      );
    });
    for (const at of [0, 1]) await expect(app.board(at).getByText('Somnia', { exact: true })).toHaveCount(1);
  });

  // The check works a colour out the way the page draws it, oklch() included,
  // and says so where it can't, rather than taking the type to be fine.
  test('the check reads the ground in any colour the page draws, and says when it cannot', async ({ app, page }) => {
    await page.addInitScript(() => {
      (window as unknown as { __OSG_HEADLESS: boolean }).__OSG_HEADLESS = true;
    });
    const header = {
      id: 'artboard_colour_header',
      name: 'Product page header',
      creativeAsset: 'header',
      size: { width: 3840, height: 1646 },
      position: { x: 50, y: 50 },
      zoom: 1,
      // Near white, as #F4F5F7 is.
      backgroundColor: 'oklch(0.97 0 0)',
      elements: [
        {
          id: 'colour_name',
          type: 'text',
          name: 'App name',
          position: { x: 1400, y: 700 },
          size: { width: 1000, height: 300 },
          rotation: 0,
          scale: 1,
          content: 'Daily Notes',
          fontSize: 30,
          color: '#F4F5F7',
          fontFamily: 'Arial',
          fontWeight: '700',
          textAlign: 'center',
          lineHeight: 1.2,
        },
      ],
    };
    await openStoredProject(app, page, 'creative_colours', 'Colour Check', [header, screenshotBoard('Arial')]);
    const chip = page.getByTitle('App Store check for the product page header');
    await expect(chip).toContainText('1 to check');
    await chip.click();
    await expect(page.getByText('Hard to read on this background', { exact: true })).toBeVisible();
    await page.keyboard.press('Escape');

    const ground = (args: Record<string, unknown>) =>
      page.evaluate(async (args) => {
        const osg = (window as unknown as { __osg: { mcp: (message: unknown) => Promise<unknown> } }).__osg;
        await osg.mcp({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name: 'set_background', arguments: { artboardId: 'artboard_colour_header', ...args } },
        });
      }, args);
    await ground({ backgroundColor: 'oklch(0.3 0.1 270)' });
    await expect(chip).toContainText('Ready');
    // A gradient from a variable the art doesn't have.
    await ground({ gradient: { color1: 'var(--brand)', color2: '#000000', angle: 90 } });
    await expect(chip).toContainText('1 to check');
    await chip.click();
    await expect(page.getByText("Colours can't be checked", { exact: true })).toBeVisible();
  });

  test('a design that went in before a slow font arrived is fitted again when the font does', async ({
    app,
    page,
    context,
  }) => {
    test.setTimeout(120_000);
    const face = await serveFace(context, 'Late Wide', { held: 'file' });
    await openHeadlineProject(app, page, 'Late Wide');
    await app.ensurePaletteOpen();
    await app.paletteTab('Header').click();
    const tab = page.getByRole('tabpanel', { name: 'Header' });
    await tab.getByLabel('App name').fill('MOMMY MORNINGS');
    await tab.getByRole('button', { name: 'Add the Wordmark universal image', exact: true }).click();

    // The wait for a face ends after three seconds, and the design goes in
    // fitted to the fallback.
    await expect(app.artboards).toHaveCount(2, { timeout: 15_000 });
    const name = app.board(0).locator('[data-element-id$="-universal-name"] [data-text-body]');
    const glyph = () => name.evaluate((node) => parseFloat(getComputedStyle(node).fontSize));
    const fallbackFit = await glyph();

    // Now the face arrives. It is a quarter wider than the fallback, so the
    // name as fitted would break onto a line its box cuts off.
    face.release();
    await expect
      .poll(() => page.evaluate(() => document.fonts.check('700 16px "Late Wide"')), { timeout: 15_000 })
      .toBe(true);
    await expect.poll(glyph, { timeout: 15_000 }).toBeLessThan(fallbackFit);
    await expect(page.getByTitle('App Store check for the universal')).toContainText('Ready');
    const [drawn] = (await drawnText(app)).filter((layer) => layer.text === 'MOMMY MORNINGS');
    expect(drawn.overflow).toBeLessThanOrEqual(1.01);
    expect(drawn.lines).toBeLessThanOrEqual(2);
  });

  test('a design that went in before the list of fonts arrived is fitted again when it does', async ({ app, page, context }) => {
    test.setTimeout(120_000);
    // Until the stylesheet is in, the page has no rule for the family and calls
    // it ready. Both engines did, and the design kept its fallback size.
    const list = await serveFace(context, 'Poppins', { held: 'stylesheet' });
    await openHeadlineProject(app, page, 'Poppins');
    await app.ensurePaletteOpen();
    await app.paletteTab('Header').click();
    const tab = page.getByRole('tabpanel', { name: 'Header' });
    await tab.getByLabel('App name').fill('MOMMY MORNINGS');
    await tab.getByRole('button', { name: 'Add the Wordmark universal image', exact: true }).click();
    await expect(app.artboards).toHaveCount(2, { timeout: 15_000 });
    const name = app.board(0).locator('[data-element-id$="-universal-name"] [data-text-body]');
    const glyph = () => name.evaluate((node) => parseFloat(getComputedStyle(node).fontSize));
    const fallbackFit = await glyph();

    list.release();
    await expect.poll(glyph, { timeout: 15_000 }).toBeLessThan(fallbackFit);
    await expect(page.getByTitle('App Store check for the universal')).toContainText('Ready');
    const [drawn] = (await drawnText(app)).filter((layer) => layer.text === 'MOMMY MORNINGS');
    expect(drawn.overflow).toBeLessThanOrEqual(1.01);
    expect(drawn.lines).toBeLessThanOrEqual(2);
  });

  // Both start from art of the first designs and rebuild it: the Header tab
  // draws eight designs live, which is a lot of memory to add to the pictures.
  test('a design shows its letters whole in every language, in a face whose tails hang low', async ({ app, page, context }) => {
    test.setTimeout(180_000);
    await serveFace(context, 'Pacifico', { file: lowSetNoto() });
    // The English headline has no tails. The German one has a first word far too
    // long for a size that suits the English, and the Italian one is as big as
    // the English, with tails on its last line.
    const words: Record<string, Record<string, string>> = {
      en: { headline: 'Calm at home in ten minutes', subhead: 'Gentle yoga for busy days' },
      'de-DE': { headline: 'Entspannungsübungen für jeden Tag', subhead: 'Sanftes Yoga für volle Tage' },
      it: { headline: 'Calma a casa ogni giorno', subhead: 'Yoga dolce per giorni pieni' },
      ja: { headline: '毎日10分、おうちでゆっくり整えよう', subhead: '忙しい日のためのやさしいヨガ' },
    };
    const translated = Object.keys(words).slice(1);
    const art = oldArtIn('Pacifico', words.en);
    const localized = Object.fromEntries(
      translated.map((code) => [
        code,
        Object.fromEntries(Object.entries(words[code]).map(([part, content]) => [`cr-old1s-search-${part}`, { content, origin: 'manual' }])),
      ])
    );
    const localization = { baseLocale: 'en-US', locales: translated.map((code) => ({ code })) };
    await openStoredProject(app, page, 'creative_languages', 'Yoga Gym', [
      { ...art, localization, localized },
      { ...screenshotBoard('Pacifico'), localization },
    ]);
    await rebuildFromChip(page);
    for (const [code, name] of [['en'], ['de-DE', /Deutsch/], ['it', /Italiano/], ['ja', /日本語/]] as const) {
      if (name) await showLanguage(page, name, code);
      await expectWholeLetters(app, page, code, Object.values(words[code]));
    }
  });

  test('an app name shows its letters whole, in a face whose tails hang low', async ({ app, page, context }) => {
    await serveFace(context, 'Pacifico', { file: lowSetNoto() });
    const art = oldArtIn('Pacifico', { name: 'Yoga Gym', subhead: 'Gentle yoga for busy days' });
    await openStoredProject(app, page, 'creative_name', 'Yoga Gym', [art, screenshotBoard('Pacifico')]);
    await rebuildFromChip(page);
    await expectWholeLetters(app, page, 'the name', ['Yoga Gym', 'Gentle yoga for busy days']);
  });

  test('a name whose tails hang low keeps the line under it, which gets a second row for the room they take', async ({
    app,
    page,
    context,
  }) => {
    await serveFace(context, 'Pacifico', { file: lowSetNoto() });
    await openStoredProject(app, page, 'creative_name_line', 'Yoga Gym', [screenshotBoard('Pacifico')]);
    await app.ensurePaletteOpen();
    await app.paletteTab('Header').click();
    const tab = page.getByRole('tabpanel', { name: 'Header' });
    await tab.getByRole('button', { name: 'Add the Wordmark search result', exact: true }).click();
    await expect(app.artboards).toHaveCount(2);
    await expectWholeLetters(app, page, 'the search result', ['Yoga Gym', 'Calm mornings for the whole family']);
  });

  test('a design dragged from the Header tab onto an artboard lands right after it', async ({ app, page }) => {
    await app.startBlankProject();
    await app.ensurePaletteOpen();
    await app.paletteTab('Header').click();
    const tile = page.getByRole('button', { name: 'Add the Two screens search result', exact: true });
    await expect(tile).toBeVisible();

    // The HTML5 drag a mouse makes, event by event, so both browsers run it the
    // same way: the tile writes the payload, the drop on the artboard reads it.
    const dataTransfer = await page.evaluateHandle(() => new DataTransfer());
    await tile.dispatchEvent('dragstart', { dataTransfer });
    await app.board(0).dispatchEvent('drop', { dataTransfer });

    await expect(app.artboards).toHaveCount(2);
    await expectBoardSize(app.board(0), 1206, 2622);
    await expectBoardSize(app.board(1), 3840, 2560);
    await expect(page.getByTitle('App Store check for the search results')).toBeVisible();
  });

  test('a design held and dragged with a finger lands after the artboard it is let go over', async ({ app, page }) => {
    await app.startBlankProject();
    await app.ensurePaletteOpen();
    await app.paletteTab('Header').click();
    const tile = page.getByRole('button', { name: 'Add the Headline and screen search result', exact: true });
    await expect(tile).toBeVisible();
    await fingerDragTile(page, tile, await centreOf(app.board(0)));

    await expect(app.artboards).toHaveCount(2);
    await expectBoardSize(app.board(0), 1206, 2622);
    await expectBoardSize(app.board(1), 3840, 2560);
  });

  test('a design lifted with a finger anywhere but the canvas adds nothing', async ({ app, page }) => {
    await app.startBlankProject();
    await app.ensurePaletteOpen();
    await app.paletteTab('Header').click();
    const tile = page.getByRole('button', { name: 'Add the Wordmark header', exact: true });
    await expect(tile).toBeVisible();

    // Lifted over the toolbar: the user changed their mind.
    await fingerDragTile(page, tile, await centreOf(app.createButton));
    // The drop is answered on the lift itself, so an artboard added by it would
    // be on the canvas well within this.
    await page.waitForTimeout(750);
    await expect(app.artboards).toHaveCount(1);
  });

  test('two designs of each kind export as separate files, so the desktop folder keeps both', async ({
    app,
    page,
    tauri,
    isDesktop,
  }) => {
    test.setTimeout(300_000);
    const downloads = collectDownloads(page);
    await app.startBlankProject();
    await addHeaderAndSearch(app, page);
    // A second pair to compare against, the way a product page test starts.
    await addHeaderAndSearch(app, page, 5);

    await app.openExportDialog();
    await expect(app.exportDialog.getByText('5 PNG files', { exact: true })).toBeVisible();
    await app.exportDialog.getByRole('button', { name: 'Export', exact: true }).click();

    const names = (await exportedNames(isDesktop, tauri, downloads, 5)).sort();
    expect(names).toEqual([
      '01_Blank_Artboard_iPhone-6_3-Portrait_1206x2622.png',
      'AppStore_Header_3840x1646.png',
      'AppStore_Header_3840x1646_2.png',
      'AppStore_SearchResult_3840x2560.png',
      'AppStore_SearchResult_3840x2560_2.png',
    ]);
  });
});
