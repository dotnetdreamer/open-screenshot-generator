// The image library's pictures download the first time they're used in the
// desktop app (scripts/desktop-files.mjs), so the Images tab shows small
// copies (scripts/library-thumbnails.mjs), and adding a picture waits until it
// is here: a click or a drop never adds an empty layer, and one that can't be
// had is not added and the toast says why (handleAddElementToArtboard).

import { test, expect } from '../fixtures/test';
import { waitForProject, type StoredProject } from '../fixtures/db';

const PICTURE = '/elements/images/touch/touch-as451105828.png';
const TILE = 'Add Holding phone (image:touch-as451105828)';
const REFUSED = '"Holding phone" wasn\'t added';

test('the Images tab shows small copies, and browsing it fetches no full picture', async ({ app, page }) => {
  const full: string[] = [];
  page.on('request', (request) => {
    const { pathname } = new URL(request.url());
    if (pathname.startsWith('/elements/images/') && !pathname.endsWith('.svg')) full.push(pathname);
  });
  await app.startBlankProject();
  await app.ensurePaletteOpen();
  await app.paletteTab('Images').click();
  await app.openPaletteCategory('Touch');
  const tile = page.getByRole('button', { name: TILE, exact: true });
  await tile.hover();
  const shown = tile.locator('img');
  await expect.poll(() => shown.evaluate((image: HTMLImageElement) => (image.complete ? image.naturalWidth : 0))).toBeGreaterThan(0);
  expect(await shown.getAttribute('src')).toBe('/elements/image-thumbs/touch/touch-as451105828.png');
  expect(await shown.evaluate((image: HTMLImageElement) => Math.max(image.naturalWidth, image.naturalHeight))).toBeLessThanOrEqual(192);
  await page.waitForTimeout(500);
  expect(full).toEqual([]);
});

test('a library picture that cannot load is not added, by click or by drop, and is once it can', async ({ app, page }) => {
  let reachable = false;
  await page.route(`**${PICTURE}*`, (route) =>
    reachable ? route.continue() : route.fulfill({ status: 404, contentType: 'text/html', body: '<!doctype html>404' })
  );
  await app.startBlankProject();
  await app.ensurePaletteOpen();
  await app.paletteTab('Images').click();
  await app.openPaletteCategory('Touch');
  const tile = page.getByRole('button', { name: TILE, exact: true });
  const before = await app.elementsOn(0).count();
  const drop = async () => {
    const dataTransfer = await page.evaluateHandle(() => new DataTransfer());
    await tile.dispatchEvent('dragstart', { dataTransfer });
    await app.board(0).dispatchEvent('drop', { dataTransfer });
  };
  const refused = page.getByText(REFUSED, { exact: true });

  await tile.click();
  await expect(refused).toBeVisible({ timeout: 20_000 });
  await page.locator('[toast-close]').click();
  await expect(refused).toBeHidden();
  await drop();
  await expect(refused).toBeVisible({ timeout: 20_000 });
  expect(await app.elementsOn(0).count()).toBe(before);

  reachable = true;
  await tile.click();
  await expect(app.elementsOn(0)).toHaveCount(before + 1, { timeout: 20_000 });
  await drop();
  await expect(app.elementsOn(0)).toHaveCount(before + 2, { timeout: 20_000 });
  const pictures = app.elementsOn(0).locator(`img[src$="${PICTURE}"]`);
  await expect(pictures).toHaveCount(2);
  await expect.poll(() => pictures.evaluateAll((all) => all.every((image) => (image as HTMLImageElement).naturalWidth > 0))).toBe(true);
});

test('a library picture that arrives late is added once it is here', async ({ app, page }) => {
  await page.route(`**${PICTURE}*`, async (route) => {
    await new Promise((done) => setTimeout(done, 1500));
    await route.continue();
  });
  await app.startBlankProject();
  await app.ensurePaletteOpen();
  await app.paletteTab('Images').click();
  await app.openPaletteCategory('Touch');
  const before = await app.elementsOn(0).count();
  await page.getByRole('button', { name: TILE, exact: true }).click();
  await page.waitForTimeout(700);
  expect(await app.elementsOn(0).count()).toBe(before);
  await expect(app.elementsOn(0)).toHaveCount(before + 1, { timeout: 20_000 });
  await expect(page.getByText(REFUSED, { exact: true })).toHaveCount(0);
});

/** Where a picture's image layers sit on the artboard, in a saved project. */
function placed(project: StoredProject, picture: string): Array<{ x: number; y: number }> {
  const boards = (project.projectData ?? []) as Array<{ elements?: Array<{ type: string; imageSrc?: string; position?: { x: number; y: number } }> }>;
  return boards.flatMap((board) => board.elements ?? []).filter((el) => el.type === 'image' && el.imageSrc === picture).map((el) => el.position!);
}

test('a drop keeps its place on the artboard when the view zooms while the picture downloads', async ({ app, page }) => {
  // Two pictures dropped at the same point: one at once, the other held while
  // the view zooms in. They have to land in the same place.
  const HELD = '/elements/images/touch/touch-as453449839.png';
  let release = () => {};
  const arrived = new Promise<void>((done) => {
    release = done;
  });
  await page.route(`**${HELD}*`, async (route) => {
    await arrived;
    await route.continue();
  });
  await app.startBlankProject();
  await app.ensurePaletteOpen();
  await app.paletteTab('Images').click();
  await app.openPaletteCategory('Touch');
  const board = app.board(0);
  const box = (await board.boundingBox())!;
  const point = { x: box.x + box.width * 0.4, y: box.y + box.height * 0.3 };
  const drop = async (tile: string) => {
    const dataTransfer = await page.evaluateHandle(() => new DataTransfer());
    await page.getByRole('button', { name: tile, exact: true }).dispatchEvent('dragstart', { dataTransfer });
    await board.dispatchEvent('drop', { dataTransfer, clientX: point.x, clientY: point.y });
  };

  await drop(TILE);
  const first = await waitForProject(page, (project) => placed(project, PICTURE).length === 1);
  await drop('Add Pointing up (image:touch-as453449839)');
  const zoom = await app.zoomLevel();
  await app.zoomInButton.click();
  await app.zoomInButton.click();
  await expect.poll(() => app.zoomLevel()).toBeGreaterThan(zoom);
  expect((await board.boundingBox())!.width).toBeGreaterThan(box.width + 1);

  release();
  const after = await waitForProject(page, (project) => placed(project, HELD).length === 1);
  const [at] = placed(first, PICTURE);
  const [held] = placed(after, HELD);
  expect(Math.abs(held.x - at.x)).toBeLessThan(0.5);
  expect(Math.abs(held.y - at.y)).toBeLessThan(0.5);
});

test('a drop on a zoomed-in artboard lands under the pointer', async ({ app, page }) => {
  // A drop puts the picture's corner 50 by 25 artboard pixels up and left of
  // the pointer (Artboard addElement), at any zoom.
  await app.startBlankProject();
  await app.ensurePaletteOpen();
  await app.paletteTab('Images').click();
  await app.openPaletteCategory('Touch');
  const zoom = await app.zoomLevel();
  await app.zoomInButton.click();
  await app.zoomInButton.click();
  await expect.poll(() => app.zoomLevel()).toBeGreaterThan(zoom);
  // The artboard's own box, the one the app measures, not the frame around it.
  const artboard = page.locator('[data-artboard-dom-id]').first();
  const width = Number(await artboard.getAttribute('data-original-width'));
  const height = Number(await artboard.getAttribute('data-original-height'));
  const dataTransfer = await page.evaluateHandle(() => new DataTransfer());
  await page.getByRole('button', { name: TILE, exact: true }).dispatchEvent('dragstart', { dataTransfer });
  // Measured and dropped in one step, so the canvas can't move in between, at
  // a whole pixel, as a pointer is (a drop event's coordinates are).
  const drop = await artboard.evaluate((node, data) => {
    const box = node.getBoundingClientRect();
    const clientX = Math.round(box.left + box.width * 0.4);
    const clientY = Math.round(box.top + box.height * 0.3);
    node.dispatchEvent(new DragEvent('drop', { dataTransfer: data, clientX, clientY, bubbles: true, cancelable: true }));
    return { clientX, clientY, left: box.left, top: box.top, width: box.width, height: box.height };
  }, dataTransfer);
  expect(drop.width / width, 'the canvas is zoomed past the 0.3 display scale').toBeGreaterThan(0.31);

  // The artboard point under the pointer, from where the board was on screen.
  const under = {
    x: ((drop.clientX - drop.left) * width) / drop.width,
    y: ((drop.clientY - drop.top) * height) / drop.height,
  };
  const project = await waitForProject(page, (saved) => placed(saved, PICTURE).length === 1);
  const [at] = placed(project, PICTURE);
  expect(Math.abs(at.x - (under.x - 50))).toBeLessThan(0.5);
  expect(Math.abs(at.y - (under.y - 25))).toBeLessThan(0.5);
});
