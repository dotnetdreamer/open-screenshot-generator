// Exports that handed back the wrong picture and called it done (audit,
// December 2026):
//   - a picture stored on this device that's gone from it exported as an
//     empty element (templatePictures.ts lostPictures, LostPicturesError);
//   - an app icon with see-through corners came out of export_png laid over
//     white (exportRaster.ts keepSeeThrough);
//   - a board edited while an agent export copied it came back with the size
//     and background from before the edit (captureArtboardForMcp copies it
//     again, as it is now).
// And from the audit of 2026-12-10:
//   - a 3D phone whose screen picture from the web failed exported with an
//     empty screen (waitForArtboardPictures now names it);
//   - a layer reaching into the board from the one next door, changed while
//     the board was copied, came back as it was (the copy watches it too).
// Found testing that fix in the Mac app:
//   - a 3D phone whose screen picture came from another site exported with a
//     black screen, since WebGL refuses a picture loaded without CORS
//     (loadDrawnPicture now asks for it with CORS).
// Each test fails on the code before its fix.

import type { Page } from '@playwright/test';
import { test, expect } from '../fixtures/test';
import { Editor } from '../helpers/editor';
import { pixels } from '../helpers/pixels';

interface ToolAnswer {
  error?: { message: string };
  result?: { isError?: boolean; content: Array<{ type: string; text?: string; data?: string }> };
}

function tool(page: Page, name: string, args: Record<string, unknown>): Promise<ToolAnswer> {
  return page.evaluate(
    (message) => (window as unknown as { __osg: { mcp: (m: unknown) => Promise<ToolAnswer> } }).__osg.mcp(message),
    { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }
  );
}

/** What a refused call said. */
function refusal(answer: ToolAnswer): string {
  if (answer.error) return answer.error.message;
  expect(answer.result?.isError, `expected a refusal, got ${JSON.stringify(answer).slice(0, 300)}`).toBe(true);
  return answer.result!.content.map((part) => part.text ?? '').join('');
}

/** The PNG a call handed back. */
function picture(answer: ToolAnswer): Buffer {
  expect(answer.error, answer.error?.message).toBeUndefined();
  const text = answer.result?.content.map((part) => part.text ?? '').join('');
  expect(answer.result?.isError, text).toBeFalsy();
  const data = answer.result!.content.find((part) => part.type === 'image')?.data;
  expect(data, 'an image came back').toBeTruthy();
  return Buffer.from(data!, 'base64');
}

/** IHDR's colour type: 2 is RGB with no alpha channel, 6 has one. */
function colourType(png: Buffer): number {
  expect(png.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
  return png[25];
}

/** How many pixels of a PNG are within `tolerance` of `rgb` in every channel. */
function pixelsLike(page: Page, png: Buffer, rgb: number[], tolerance: number): Promise<number> {
  return page.evaluate(
    async ({ base64, rgb, tolerance }) => {
      const shown = new Image();
      shown.src = `data:image/png;base64,${base64}`;
      await shown.decode();
      const canvas = document.createElement('canvas');
      canvas.width = shown.naturalWidth;
      canvas.height = shown.naturalHeight;
      const context = canvas.getContext('2d')!;
      context.drawImage(shown, 0, 0);
      const data = context.getImageData(0, 0, canvas.width, canvas.height).data;
      let count = 0;
      for (let i = 0; i < data.length; i += 4) {
        if (rgb.every((channel, at) => Math.abs(data[i + at] - channel) <= tolerance)) count += 1;
      }
      return count;
    },
    { base64: png.toString('base64'), rgb, tolerance }
  );
}

function expectNear(actual: number[], expected: number[], what: string, tolerance = 2): void {
  const off = Math.max(...expected.map((channel, i) => Math.abs(channel - actual[i])));
  expect(off, `${what}: got ${actual.join(', ')}, wanted ${expected.join(', ')}`).toBeLessThanOrEqual(tolerance);
}

function board(id: string, name: string, elements: unknown[], over: Record<string, unknown> = {}) {
  return { id, name, size: { width: 400, height: 800 }, zoom: 1, position: { x: 50, y: 50 }, backgroundColor: '#FFFFFF', elements, ...over };
}

function image(id: string, imageSrc: string, box = { x: 100, y: 100, width: 200, height: 200 }) {
  return { id, type: 'image', name: id, imageSrc, objectFit: 'fill', position: { x: box.x, y: box.y }, size: { width: box.width, height: box.height }, rotation: 0, scale: 1 };
}

/** The editor with no start screen and its design tools ready, holding `boards`. */
async function openProject(page: Page, id: string, boards: unknown[], visible: string): Promise<Editor> {
  await page.addInitScript(() => {
    (window as unknown as { __OSG_HEADLESS: boolean }).__OSG_HEADLESS = true;
  });
  const app = new Editor(page);
  await app.goto();
  await page.waitForFunction(() => (window as unknown as { __osg?: { ready: boolean } }).__osg?.ready === true);
  await page.evaluate(
    ({ data, id }) =>
      (window as unknown as { __osg: { loadProject: (d: unknown[], n: string, i: string) => Promise<boolean> } }).__osg.loadProject(data, 'Checks', id),
    { data: boards, id }
  );
  await expect(page.locator(`[data-element-id="${visible}"]`)).toBeVisible({ timeout: 30_000 });
  await expect(app.startDialog).toBeHidden({ timeout: 30_000 });
  return app;
}

// An SVG with a view box and no size of its own: loaded, its natural size is
// 0 in some engines, so only a failed decode counts it as broken.
const SVG_NO_SIZE = `data:image/svg+xml;base64,${Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="#e11d48"/></svg>'
).toString('base64')}`;

test('a picture this device no longer has is refused, by element, and the Export dialog says to add it again', async ({ page }) => {
  test.setTimeout(120_000);
  const app = await openProject(page, 'right_picture_gone', [board('board_gone', 'Home', [image('el_photo', 'asset:media_gone')])], 'el_photo');
  const said = refusal(await tool(page, 'export_png', { artboardId: 'board_gone', scale: 0.25 }));
  expect(said).toContain('A picture in this artboard is no longer on this device. Add it again, then export.');
  expect(said).toContain('Missing from element el_photo.');
  await expect(page.locator('[data-element-id="el_photo"] [data-stored-picture="gone"]')).toHaveCount(1);

  await app.openExportDialog();
  await app.exportDialog.getByRole('button', { name: 'Export', exact: true }).click();
  await expect(page.getByText('"Home" wasn\'t exported', { exact: true }).first()).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText('Some pictures in "Home" are no longer on this device. Add the pictures again, then export.').first()).toBeVisible();
});

test('a held SVG with no size of its own exports, and a damaged held picture is refused as unreadable', async ({ page }) => {
  test.setTimeout(120_000);
  await openProject(
    page,
    'right_picture_held',
    [
      board('board_svg', 'Badge', [image('el_svg', SVG_NO_SIZE)]),
      board('board_broken', 'Broken', [image('el_broken', 'data:image/png;base64,AAAAAAAA')], { position: { x: 500, y: 50 } }),
    ],
    'el_svg'
  );

  const png = picture(await tool(page, 'export_png', { artboardId: 'board_svg', scale: 0.5 }));
  // The SVG fills 100..300 on a 400 wide board, so its middle is at 100, 100 at half size.
  const [middle] = await pixels(page, png, [[100, 100]]);
  expectNear(middle.slice(0, 3), [225, 29, 72], 'the SVG in the PNG');

  const said = refusal(await tool(page, 'export_png', { artboardId: 'board_broken', scale: 0.25 }));
  expect(said).toContain("A picture in this artboard can't be read. Add it again, then export.");
  expect(said).toContain('Missing from element el_broken.');
});

test('export_png keeps an app icon\'s see-through corners, and an opaque icon still has no alpha channel', async ({ page }) => {
  test.setTimeout(120_000);
  const square = {
    id: 'el_square', type: 'shape', name: 'Square', shapeType: 'rectangle', fillColor: '#2563EB', strokeColor: 'transparent', strokeWidth: 0,
    position: { x: 256, y: 256 }, size: { width: 512, height: 512 }, rotation: 0, scale: 1,
  };
  const icon = (id: string, backgroundColor: string, x: number) => ({
    id, name: 'App icon', size: { width: 1024, height: 1024 }, zoom: 1, position: { x, y: 50 }, appIcon: {}, backgroundColor,
    elements: [{ ...square, id: `${id}_square` }],
  });
  await openProject(page, 'right_picture_icon', [icon('icon_clear', 'transparent', 50), icon('icon_navy', '#14213D', 1200)], 'icon_clear_square');

  const clear = picture(await tool(page, 'export_png', { artboardId: 'icon_clear', scale: 0.25 }));
  expect(colourType(clear), 'an alpha channel').toBe(6);
  const [corner, middle] = await pixels(page, clear, [[4, 4], [128, 128]]);
  expect(corner[3], `the corner's alpha: ${corner.join(', ')}`).toBe(0);
  expectNear(middle, [37, 99, 235, 255], 'the square');

  const navy = picture(await tool(page, 'export_png', { artboardId: 'icon_navy', scale: 0.25 }));
  expect(colourType(navy), 'no alpha channel').toBe(2);
  const [navyCorner] = await pixels(page, navy, [[4, 4]]);
  expectNear(navyCorner.slice(0, 3), [20, 33, 61], 'the navy corner', 0);
});

test('a board changed while an agent export copies it comes back as it is now', async ({ page }) => {
  test.setTimeout(120_000);
  // A picture from the web that's held: the copy waits for it, and the edit
  // lands while it waits.
  let release!: () => void;
  const released = new Promise<void>((resolve) => (release = resolve));
  let asked = 0;
  const RED_PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGN47+ICAAOdAXjp4MHSAAAAAElFTkSuQmCC', 'base64');
  await page.route('https://pictures.example/held.png', async (route) => {
    asked += 1;
    await released;
    await route.fulfill({ status: 200, contentType: 'image/png', body: RED_PIXEL });
  });

  const app = await openProject(
    page,
    'right_picture_edit',
    [board('board_edit', 'Home', [image('el_held', 'https://pictures.example/held.png', { x: 150, y: 350, width: 100, height: 100 })], { backgroundColor: '#22C55E' })],
    'el_held'
  );
  const shown = page.locator('[data-artboard-dom-id="board_edit"]');
  const background = () => shown.evaluate((node) => getComputedStyle(node).backgroundColor);
  await expect.poll(background).toBe('rgb(34, 197, 94)');
  // An edit the person can take back with Undo: blue.
  const set = await tool(page, 'set_background', { artboardId: 'board_edit', backgroundColor: '#2563EB' });
  expect(set.result?.isError, JSON.stringify(set)).toBeFalsy();
  await expect.poll(background).toBe('rgb(37, 99, 235)');
  await expect.poll(() => asked, { message: 'the held picture was asked for' }).toBeGreaterThan(0);

  // The export starts with the board blue, and waits for the picture.
  const exporting = tool(page, 'export_png', { artboardId: 'board_edit', scale: 0.5 });
  await page.waitForTimeout(1_000);
  // Undo, while it waits: the board is green again.
  await app.undoButton.click();
  await expect.poll(background).toBe('rgb(34, 197, 94)');
  release();

  const png = picture(await exporting);
  const [corner] = await pixels(page, png, [[10, 10]]);
  expectNear(corner.slice(0, 3), [34, 197, 94], 'the background as the board is now, not as it was when the export began');
});

test('a 3D phone whose screen picture from the web did not load is refused, naming it', async ({ page }) => {
  test.setTimeout(120_000);
  await page.route('https://pictures.example/shot-fails.png', (route) => route.fulfill({ status: 404, body: 'gone' }));
  const phone3d = {
    id: 'el_phone3d', type: 'device', name: 'Phone', deviceType: 'iphone-17-pro-max', styleType: '3d-left',
    screenshotSrc: 'https://pictures.example/shot-fails.png',
    position: { x: 50, y: 100 }, size: { width: 300, height: 600 }, rotation: 0, scale: 1,
  };
  await openProject(page, 'right_picture_3d', [board('board_3d', 'Phone', [phone3d])], 'el_phone3d');
  // The renderer started and its picture failed.
  await expect(page.locator('[data-element-id="el_phone3d"] [data-picture="failed"]')).toHaveCount(1, { timeout: 60_000 });

  const said = refusal(await tool(page, 'export_png', { artboardId: 'board_3d', scale: 0.25 }));
  expect(said).toContain("Some pictures in this artboard haven't loaded yet.");
  expect(said).toContain('Not loaded: https://pictures.example/shot-fails.png.');
});

test('a 3D phone draws a screen picture from another site that allows it, and one that does not is named', async ({ page }) => {
  test.setTimeout(120_000);
  const BLUE_PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNQTX4NAAIkAXSaGkHUAAAAAElFTkSuQmCC', 'base64');
  // The same picture from two sites: one lets other pages draw it (CORS), one
  // allows only itself. Sent with no such header, Playwright's fulfill adds
  // one that lets this page in, so the second names its own site.
  await page.route('https://pictures.example/shot-shared.png', (route) =>
    route.fulfill({ status: 200, contentType: 'image/png', headers: { 'Access-Control-Allow-Origin': '*' }, body: BLUE_PIXEL })
  );
  await page.route('https://pictures.example/shot-private.png', (route) =>
    route.fulfill({ status: 200, contentType: 'image/png', headers: { 'Access-Control-Allow-Origin': 'https://pictures.example' }, body: BLUE_PIXEL })
  );
  const phone = (id: string, screenshotSrc: string) => ({
    id, type: 'device', name: id, deviceType: 'iphone-17-pro-max', styleType: '3d-left', screenshotSrc,
    position: { x: 50, y: 100 }, size: { width: 300, height: 600 }, rotation: 0, scale: 1,
  });
  await openProject(
    page,
    'right_picture_3d_site',
    [
      board('board_shared', 'Shared', [phone('el_shared', 'https://pictures.example/shot-shared.png')]),
      board('board_private', 'Private', [phone('el_private', 'https://pictures.example/shot-private.png')], { position: { x: 500, y: 50 } }),
    ],
    'el_shared'
  );

  // Asked for with CORS, the picture reaches WebGL and is on the screen. It
  // used to be refused there, and the phone exported with a black screen.
  await expect(page.locator('[data-element-id="el_shared"] [data-picture="loaded"]')).toHaveCount(1, { timeout: 60_000 });
  const png = picture(await tool(page, 'export_png', { artboardId: 'board_shared', scale: 0.5 }));
  expect(await pixelsLike(page, png, [37, 99, 235], 6), 'pixels of the screen picture in the export').toBeGreaterThan(2_000);

  // A site that doesn't allow it: the picture fails, and the export names it.
  await expect(page.locator('[data-element-id="el_private"] [data-picture="failed"]')).toHaveCount(1, { timeout: 60_000 });
  const said = refusal(await tool(page, 'export_png', { artboardId: 'board_private', scale: 0.25 }));
  expect(said).toContain('Not loaded: https://pictures.example/shot-private.png.');
});

test('a layer reaching in from the board next door, changed while an agent export copies the board, comes back as it is now', async ({ page }) => {
  test.setTimeout(120_000);
  // A picture from the web on the board being copied. Its first load passes;
  // the copy's own fetch of it, made after the copy of the page is taken, is
  // held, and the change lands while it waits.
  let release!: () => void;
  const released = new Promise<void>((resolve) => (release = resolve));
  let asked = 0;
  const RED_PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGN47+ICAAOdAXjp4MHSAAAAAElFTkSuQmCC', 'base64');
  await page.route('https://pictures.example/held-later.png', async (route) => {
    asked += 1;
    if (asked > 1) await released;
    await route.fulfill({ status: 200, contentType: 'image/png', body: RED_PIXEL });
  });

  // A square on board A that reaches 100px into board B.
  const square = {
    id: 'el_span', type: 'shape', name: 'Square', shapeType: 'rectangle', fillColor: '#2563EB', strokeColor: 'transparent', strokeWidth: 0,
    position: { x: 300, y: 300 }, size: { width: 200, height: 200 }, rotation: 0, scale: 1, spanArtboards: true,
  };
  const app = await openProject(
    page,
    'right_picture_span',
    [
      board('board_a', 'One', [square]),
      board('board_b', 'Two', [image('el_web', 'https://pictures.example/held-later.png', { x: 250, y: 650, width: 100, height: 100 })], { position: { x: 500, y: 50 } }),
    ],
    'el_web'
  );
  const copyOnB = page.locator('[data-artboard-dom-id="board_b"] [data-span-of="el_span"]');
  const colourOnB = () =>
    copyOnB.evaluate((node) => {
      for (const element of [node, ...Array.from(node.querySelectorAll('*'))]) {
        const colour = getComputedStyle(element).backgroundColor;
        if (colour && colour !== 'rgba(0, 0, 0, 0)' && colour !== 'transparent') return colour;
      }
      return '';
    });
  await expect.poll(colourOnB).toBe('rgb(37, 99, 235)');
  await expect.poll(() => asked, { message: 'the picture on B loaded' }).toBe(1);
  // An edit the person can take back with Undo: the square turns red, on B too.
  const set = await tool(page, 'update_element', { artboardId: 'board_a', elementId: 'el_span', fillColor: '#DC2626' });
  expect(set.result?.isError, JSON.stringify(set)).toBeFalsy();
  await expect.poll(colourOnB).toBe('rgb(220, 38, 38)');

  // The export of B starts with the square red; its fetch of the picture waits.
  const exporting = tool(page, 'export_png', { artboardId: 'board_b', scale: 0.5 });
  await expect.poll(() => asked, { message: 'the copy asked for the picture' }).toBe(2);
  // Undo, while it waits: the square is blue again, on B too. B itself didn't change.
  await app.undoButton.click();
  await expect.poll(colourOnB).toBe('rgb(37, 99, 235)');
  release();

  const png = picture(await exporting);
  // The square covers 0..100 across and 300..500 down on B: at half size, 25, 200.
  const [reached] = await pixels(page, png, [[25, 200]]);
  expectNear(reached.slice(0, 3), [37, 99, 235], 'the square on B as it is now, not as it was when the export began');
});
