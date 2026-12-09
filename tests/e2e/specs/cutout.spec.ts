import { crc32, deflateSync } from 'node:zlib';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect } from '../fixtures/test';
import { Editor } from '../helpers/editor';

// Remove background (src/lib/cutout): the activity bar's view that cuts people
// and products out of photos, the library of the user's own pictures it keeps,
// and the palette's Custom tab that places them.
//
// The model is a 120 MB download from Hugging Face, which no test makes: every
// request there is refused, so a picture on a plain colour (cut by colour,
// which needs no model) is what the default run cuts. The model's own path
// runs when E2E_CUTOUT_MODELS names a folder holding the two model files
// (birefnet_lite_webgpu_fp16.onnx and model_fp16.onnx), served in place of
// the real download.
//
// The library keeps its pictures as Blobs in IndexedDB, which Playwright's
// WebKit cannot store (tests/e2e/README.md), so on the `desktop` project these
// skip behind the same probe capture.spec.ts uses; desktop-chromium runs them.

test.use({ actionTimeout: 30_000 });
test.describe.configure({ timeout: 240_000 });

const VIEW_BUTTON = 'Remove background: cut people and products out of photos';

/**
 * A PNG of `width` x `height` drawn by `paint`, encoded here so no fixture file
 * is needed. A fourth number from `paint` is the pixel's alpha.
 */
function png(width: number, height: number, paint: (x: number, y: number) => number[]): Buffer {
  const channels = paint(0, 0).length === 4 ? 4 : 3;
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (bytes: Buffer) => {
    let c = 0xffffffff;
    for (const byte of bytes) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const sum = Buffer.alloc(4);
    sum.writeUInt32BE(crc(body));
    return Buffer.concat([length, body, sum]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = channels === 4 ? 6 : 2;
  const stride = width * channels + 1;
  const rows = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    rows[y * stride] = 0;
    for (let x = 0; x < width; x++) {
      const pixel = paint(x, y);
      for (let c = 0; c < channels; c++) rows[y * stride + 1 + x * channels + c] = pixel[c];
    }
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(rows)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** `png` with its header saying `height` rows: the rows past its own are missing, its end whole. */
function withHeight(png: Buffer, height: number): Buffer {
  const out = Buffer.from(png);
  out.writeUInt32BE(height, 20);
  out.writeUInt32BE(crc32(out.subarray(12, 29)) >>> 0, 29);
  return out;
}

/** A red ring on white, the kind of logo a plain colour cut gets exactly. */
const LOGO = png(240, 180, (x, y) => {
  const d = Math.hypot(x - 120, y - 90);
  return d > 30 && d < 62 ? [214, 40, 40] : [255, 255, 255];
});

function canStoreBlobsInIndexedDb(page: Page): Promise<boolean> {
  return page.evaluate(
    () =>
      new Promise<boolean>((resolve) => {
        const name = 'e2e-blob-probe';
        const finish = (value: boolean, db?: IDBDatabase) => {
          db?.close();
          indexedDB.deleteDatabase(name);
          resolve(value);
        };
        const open = indexedDB.open(name, 1);
        open.onerror = () => finish(false);
        open.onupgradeneeded = () => open.result.createObjectStore('probe');
        open.onsuccess = () => {
          const db = open.result;
          const tx = db.transaction('probe', 'readwrite');
          try {
            tx.objectStore('probe').put(new Blob(['probe']), 'key');
          } catch {
            finish(false, db);
            return;
          }
          tx.oncomplete = () => finish(true, db);
          tx.onerror = () => finish(false, db);
          tx.onabort = () => finish(false, db);
        };
      })
  );
}

const NO_BLOBS = 'Playwright WebKit cannot store the picture Blob in IndexedDB; desktop-chromium runs this';

/**
 * Refuses the real model download. With `serve` and E2E_CUTOUT_MODELS, serves the two
 * files from a server of the test's own and points the app's mirror setting
 * (MODEL_MIRROR_KEY in src/lib/cutout/models.ts) at it: a 120 MB answer through
 * page.route closes the browser's session. Returns whether models are served.
 */
async function routeModels(page: Page, serve = false): Promise<boolean> {
  await page.route('**/huggingface.co/**', (route) => route.abort());
  const dir = serve ? process.env.E2E_CUTOUT_MODELS : undefined;
  const files: Record<string, string> = {
    'birefnet-lite-1024': dir ? path.join(dir, 'birefnet_lite_webgpu_fp16.onnx') : '',
    'birefnet-lite-512': dir ? path.join(dir, 'model_fp16.onnx') : '',
  };
  if (!dir || !Object.values(files).every((file) => fs.existsSync(file))) return false;
  const server = createServer((request, response) => {
    const id = (request.url ?? '').replace(/^\//, '').replace(/\.onnx$/, '');
    const file = files[id];
    if (!file) {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, {
      'Content-Type': 'application/octet-stream',
      'Content-Length': fs.statSync(file).size,
      'Access-Control-Allow-Origin': '*',
    });
    fs.createReadStream(file).pipe(response);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  page.on('close', () => server.close());
  const port = (server.address() as AddressInfo).port;
  const urls = Object.fromEntries(Object.keys(files).map((id) => [id, `http://127.0.0.1:${port}/${id}.onnx`]));
  await page.addInitScript((value) => window.localStorage.setItem('osg.cutout.model-urls', value), JSON.stringify(urls));
  return true;
}

async function openView(page: Page) {
  await page.getByRole('navigation', { name: 'Views' }).getByRole('button', { name: VIEW_BUTTON }).click();
  const view = page.getByTestId('cutout-view');
  await expect(view).toBeVisible();
  return view;
}

test.describe('Remove background', () => {
  test('cuts a logo on a plain colour without the model, keeps it, and puts it on the artboard', async ({ page }) => {
    const modelRequests: string[] = [];
    page.on('request', (request) => {
      if (new URL(request.url()).hostname === 'huggingface.co') modelRequests.push(request.url());
    });
    await routeModels(page);
    const editor = new Editor(page);
    await editor.goto();
    test.skip(!(await canStoreBlobsInIndexedDb(page)), NO_BLOBS);
    await editor.startBlankProject();

    const view = await openView(page);
    await view.getByTestId('cutout-file-input').setInputFiles({ name: 'ring-logo.png', mimeType: 'image/png', buffer: LOGO });

    const tile = view.getByTestId('cutout-tile').first();
    await expect(tile).toBeVisible();
    await expect(tile).toHaveAccessibleName('ring logo', { timeout: 60_000 });
    await expect(view.getByText('Plain background removed', { exact: true })).toBeVisible();
    expect(modelRequests).toEqual([]);

    // The saved picture is cut to the ring, and see-through outside it.
    const saved = await page.evaluate(async () => {
      const openLibrary = indexedDB.open('OpenScreenshotGeneratorLibrary');
      const lib = await new Promise<IDBDatabase>((resolve) => (openLibrary.onsuccess = () => resolve(openLibrary.result)));
      const open = indexedDB.open('ProjectDatabase');
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        open.onsuccess = () => resolve(open.result);
        open.onerror = () => reject(open.error);
      });
      const rows = await new Promise<any[]>((resolve) => {
        const req = lib.transaction('images').objectStore('images').getAll();
        req.onsuccess = () => resolve(req.result);
      });
      const row = rows.find((candidate) => !candidate.deletedAt);
      const media = await new Promise<any>((resolve) => {
        const req = db.transaction('media').objectStore('media').get(row.mediaId);
        req.onsuccess = () => resolve(req.result);
      });
      const bitmap = await createImageBitmap(media.blob);
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const context = canvas.getContext('2d')!;
      context.drawImage(bitmap, 0, 0);
      const pixel = (x: number, y: number) => Array.from(context.getImageData(x, y, 1, 1).data);
      db.close();
      lib.close();
      return { state: row.state, width: bitmap.width, height: bitmap.height, centre: pixel(Math.floor(bitmap.width / 2), Math.floor(bitmap.height / 2)), ring: pixel(Math.floor(bitmap.width / 2), 8) };
    });
    expect(saved.state).toBe('ready');
    // Trimmed to the ring (124 pixels across) plus a little margin.
    expect(saved.width).toBeGreaterThan(120);
    expect(saved.width).toBeLessThan(140);
    // The ring's white middle is shut inside it, so without a model it stays.
    expect(saved.centre[3]).toBe(255);
    expect(saved.ring[0]).toBeGreaterThan(180);
    expect(saved.ring[3]).toBe(255);

    const before = await editor.artboards.first().locator('[data-element-id]').count();
    await view.getByTestId('cutout-place').click();
    await expect(page.getByTestId('cutout-view')).toBeHidden();
    await expect(editor.artboards.first().locator('[data-element-id]')).toHaveCount(before + 1);
    await expect(editor.artboards.first().locator('[data-element-id] img[src^="blob:"]').last()).toBeVisible();

    // The Custom tab lists it too.
    await editor.ensurePaletteOpen();
    await page.getByRole('tab', { name: 'Custom', exact: true }).click();
    await expect(page.getByRole('button', { name: /^Add ring logo \(custom:img_/ })).toBeVisible();
  });

  test('the Custom tab keeps a picture as it is and places it', async ({ page }) => {
    await routeModels(page);
    const editor = new Editor(page);
    await editor.goto();
    test.skip(!(await canStoreBlobsInIndexedDb(page)), NO_BLOBS);
    await editor.startBlankProject();
    await editor.ensurePaletteOpen();
    await page.getByRole('tab', { name: 'Custom', exact: true }).click();
    const panel = page.locator('[role="tabpanel"][data-state="active"]');
    await expect(panel.getByText('Your own pictures show up here')).toBeVisible();
    await panel.getByTestId('custom-file-input').setInputFiles({ name: 'badge.png', mimeType: 'image/png', buffer: LOGO });
    const tile = panel.getByRole('button', { name: /^Add badge \(custom:img_/ });
    await expect(tile).toBeVisible();
    const before = await editor.artboards.first().locator('[data-element-id]').count();
    await tile.click();
    await expect(editor.artboards.first().locator('[data-element-id]')).toHaveCount(before + 1);
  });

  test("the Properties panel cuts a placed picture out in place, and undo puts it back", async ({ page }) => {
    await routeModels(page);
    const editor = new Editor(page);
    await editor.goto();
    test.skip(!(await canStoreBlobsInIndexedDb(page)), NO_BLOBS);
    await editor.startBlankProject();
    await editor.ensurePaletteOpen();
    await page.getByRole('tab', { name: 'Custom', exact: true }).click();
    const panel = page.locator('[role="tabpanel"][data-state="active"]');
    await panel.getByTestId('custom-file-input').setInputFiles({ name: 'ring.png', mimeType: 'image/png', buffer: LOGO });
    await panel.getByRole('button', { name: /^Add ring \(custom:img_/ }).click();

    const picture = editor.artboards.first().locator('[data-element-id] img').last();
    await expect(picture).toBeVisible();
    const srcBefore = await picture.getAttribute('src');
    await editor.activeDockPanel.getByRole('button', { name: 'Remove background', exact: true }).click();
    await expect(page.getByText('Background removed', { exact: true })).toBeVisible({ timeout: 60_000 });
    await expect.poll(() => picture.getAttribute('src')).not.toBe(srcBefore);
    // Cut in place: the corner of the picture is see-through now.
    const corner = await picture.evaluate(async (img: HTMLImageElement) => {
      const bitmap = await createImageBitmap(await (await fetch(img.src)).blob());
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const context = canvas.getContext('2d')!;
      context.drawImage(bitmap, 0, 0);
      return { alpha: context.getImageData(2, 2, 1, 1).data[3], width: bitmap.width };
    });
    expect(corner.alpha).toBe(0);
    // The frame is kept, so the ring stays where it was: the full 240 pixels.
    expect(corner.width).toBe(240);

    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+z' : 'Control+z');
    await expect.poll(() => picture.getAttribute('src')).toBe(srcBefore);
  });

  test('the brush erases, undo brings it back, and the change is saved', async ({ page }) => {
    await routeModels(page);
    const editor = new Editor(page);
    await editor.goto();
    test.skip(!(await canStoreBlobsInIndexedDb(page)), NO_BLOBS);
    await editor.startBlankProject();
    const view = await openView(page);
    await view.getByTestId('cutout-file-input').setInputFiles({ name: 'ring-logo.png', mimeType: 'image/png', buffer: LOGO });
    await expect(view.getByText('Plain background removed', { exact: true })).toBeVisible({ timeout: 60_000 });

    const maskId = () =>
      page.evaluate(async () => {
        const openLibrary = indexedDB.open('OpenScreenshotGeneratorLibrary');
        const lib = await new Promise<IDBDatabase>((resolve) => (openLibrary.onsuccess = () => resolve(openLibrary.result)));
        const open = indexedDB.open('ProjectDatabase');
        const db = await new Promise<IDBDatabase>((resolve) => (open.onsuccess = () => resolve(open.result)));
        const rows = await new Promise<any[]>((resolve) => {
          const req = lib.transaction('images').objectStore('images').getAll();
          req.onsuccess = () => resolve(req.result);
        });
        db.close();
        lib.close();
        return rows.find((row) => !row.deletedAt)?.mediaId as string;
      });
    const first = await maskId();

    const canvas = view.getByTestId('cutout-canvas');
    const box = (await canvas.boundingBox())!;
    await view.getByRole('button', { name: 'Erase', exact: true }).click();
    await page.mouse.move(box.x + box.width / 2 - 30, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 30, box.y + box.height / 2, { steps: 8 });
    await page.mouse.up();
    await expect(view.getByRole('button', { name: 'Undo', exact: true })).toBeEnabled();
    // A stroke saves a new picture a moment later.
    await expect.poll(maskId, { timeout: 15_000 }).not.toBe(first);
    await view.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(view.getByRole('button', { name: 'Redo', exact: true })).toBeEnabled();
  });

  test('the Properties panel cuts the selected language image and undo restores it', async ({ page }) => {
    await routeModels(page);
    await page.addInitScript(() => {
      (window as unknown as { __OSG_HEADLESS: boolean }).__OSG_HEADLESS = true;
    });
    const editor = new Editor(page);
    await editor.goto();
    test.skip(!(await canStoreBlobsInIndexedDb(page)), NO_BLOBS);
    await editor.startBlankProject();
    await page.waitForFunction(() => (window as unknown as { __osg?: { ready: boolean } }).__osg?.ready === true);
    const call = async (name: string, args: Record<string, unknown>) => {
      const response = await page.evaluate(
        (message) => (window as unknown as { __osg: { mcp: (m: unknown) => Promise<{ result?: { content: { text?: string }[]; isError?: boolean } }> } }).__osg.mcp(message),
        { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }
      );
      const text = response.result?.content.map((part) => part.text ?? '').join('') ?? '';
      if (response.result?.isError) throw new Error(`${name}: ${text}`);
      return JSON.parse(text);
    };
    const boardId = (await call('list_artboards', {}))[0].id;
    const baseSource = `data:image/png;base64,${LOGO.toString('base64')}`;
    const germanPng = png(180, 140, (x, y) => x > 40 && x < 140 && y > 30 && y < 110 ? [30, 80, 220] : [255, 255, 255]);
    const germanSource = `data:image/png;base64,${germanPng.toString('base64')}`;
    const { id: elementId } = await call('add_element', { artboardId: boardId, type: 'image', imageSrc: baseSource, x: 100, y: 100, width: 240, height: 180 });
    await call('add_locales', { locales: ['de-DE'], autoFont: false });
    await call('set_locale_override', { artboardId: boardId, elementId, locale: 'de-DE', imageSrc: germanSource });
    await call('set_locale', { locale: 'de-DE' });
    const readSource = async (locale?: string) => {
      const board = await call('get_artboard', { artboardId: boardId, ...(locale ? { locale } : {}) });
      return board.elements.find((element: { id: string }) => element.id === elementId).imageSrc as string;
    };
    const baseBefore = await readSource();
    const germanBefore = await readSource('de-DE');
    const element = editor.artboards.first().locator(`[data-element-id="${elementId}"]`);
    const image = element.locator('img').last();
    await expect(image).toHaveAttribute('src', germanBefore);
    await element.click();
    await editor.dockTab('Properties').click();
    await editor.activeDockPanel.getByRole('button', { name: 'Remove background', exact: true }).click();
    await expect(page.getByText('Background removed', { exact: true })).toBeVisible({ timeout: 60_000 });
    const germanCut = await readSource('de-DE');
    expect(germanCut).toMatch(/^asset:asset_/);
    expect(await readSource()).toBe(baseBefore);
    const pixels = await page.evaluate(async (ref) => {
      const open = indexedDB.open('ProjectDatabase');
      const db = await new Promise<IDBDatabase>((resolve) => (open.onsuccess = () => resolve(open.result)));
      const asset = await new Promise<any>((resolve) => {
        const req = db.transaction('media').objectStore('media').get(ref.slice('asset:'.length));
        req.onsuccess = () => resolve(req.result);
      });
      db.close();
      const bitmap = await createImageBitmap(asset.blob);
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const context = canvas.getContext('2d')!;
      context.drawImage(bitmap, 0, 0);
      bitmap.close();
      return { width: canvas.width, height: canvas.height, corner: context.getImageData(0, 0, 1, 1).data[3], centre: Array.from(context.getImageData(90, 70, 1, 1).data) };
    }, germanCut);
    expect(pixels).toEqual({ width: 180, height: 140, corner: 0, centre: [30, 80, 220, 255] });
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+z' : 'Control+z');
    await expect.poll(() => readSource('de-DE')).toBe(germanBefore);
    expect(await readSource()).toBe(baseBefore);
    await expect(image).toHaveAttribute('src', germanBefore);
  });

  test('placing waits for a save already under way', async ({ page }) => {
    await routeModels(page);
    const editor = new Editor(page);
    await editor.goto();
    test.skip(!(await canStoreBlobsInIndexedDb(page)), NO_BLOBS);
    await editor.startBlankProject();
    const view = await openView(page);
    await view.getByTestId('cutout-file-input').setInputFiles({ name: 'saving-ring.png', mimeType: 'image/png', buffer: LOGO });
    await expect(view.getByText('Plain background removed', { exact: true })).toBeVisible({ timeout: 60_000 });
    await page.evaluate(() => {
      const hook = window as unknown as { __releaseCutoutRender?: () => void; __restoreCutoutRender?: () => void };
      const original = Worker.prototype.postMessage;
      Worker.prototype.postMessage = function (this: Worker, message: any, options?: any) {
        if (message?.type === 'render') {
          Worker.prototype.postMessage = original;
          hook.__releaseCutoutRender = () => {
            delete hook.__releaseCutoutRender;
            original.call(this, message, options);
          };
          return;
        }
        original.call(this, message, options);
      };
      hook.__restoreCutoutRender = () => {
        Worker.prototype.postMessage = original;
        hook.__releaseCutoutRender?.();
        delete hook.__restoreCutoutRender;
      };
    });
    try {
      await view.getByRole('switch', { name: 'Cut off empty space', exact: true }).click();
      await page.waitForFunction(() => !!(window as unknown as { __releaseCutoutRender?: () => void }).__releaseCutoutRender);
      await expect(view.getByText('Saving', { exact: true })).toBeVisible();
      await view.getByTestId('cutout-place').click();
      await expect(view).toBeVisible();
      await page.evaluate(() => (window as unknown as { __releaseCutoutRender?: () => void }).__releaseCutoutRender?.());
      const image = editor.artboards.first().locator('[data-element-id] img').last();
      await expect(image).toBeVisible();
      await expect.poll(() => image.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(240);
    } finally {
      await page.evaluate(() => (window as unknown as { __restoreCutoutRender?: () => void }).__restoreCutoutRender?.()).catch(() => undefined);
    }
  });

  for (const action of ['place', 'export'] as const) {
    test(`an immediate ${action} uses the latest edit`, async ({ page, isDesktop, tauri }) => {
      await routeModels(page);
      const editor = new Editor(page);
      await editor.goto();
      test.skip(!(await canStoreBlobsInIndexedDb(page)), NO_BLOBS);
      await editor.startBlankProject();
      const view = await openView(page);
      await view.getByTestId('cutout-file-input').setInputFiles({ name: 'edited-ring.png', mimeType: 'image/png', buffer: LOGO });
      await expect(view.getByText('Plain background removed', { exact: true })).toBeVisible({ timeout: 60_000 });
      const trim = view.getByRole('switch', { name: 'Cut off empty space', exact: true });
      await expect(trim).toBeChecked();
      await trim.click();

      if (action === 'place') {
        await view.getByTestId('cutout-place').click();
        const image = editor.artboards.first().locator('[data-element-id] img').last();
        await expect(image).toBeVisible();
        await expect.poll(() => image.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(240);
      } else if (isDesktop) {
        await tauri.setSavePath('/tmp/osg-e2e/edited-ring.png');
        await view.getByRole('button', { name: 'Export as PNG', exact: true }).click();
        await expect.poll(() => tauri.lastPng()).not.toBeNull();
        expect(Buffer.from((await tauri.lastPng())!.base64, 'base64').readUInt32BE(16)).toBe(240);
      } else {
        const downloaded = page.waitForEvent('download');
        await view.getByRole('button', { name: 'Export as PNG', exact: true }).click();
        const file = await (await downloaded).path();
        expect(fs.readFileSync(file!).readUInt32BE(16)).toBe(240);
      }
    });
  }

  test.describe('where the model runs', () => {
    // The WebKit desktop project stands in for the Mac app, and the desktop
    // shim says the Mac's subject cut-out (macOS 14) is there.
    test.use({
      tauriConfig: async ({ browserName }, use) => {
        await use(browserName === 'webkit' ? { responses: { abs_cutout_vision_available: true } } : {});
      },
    });

    test("the download is offered only where the model runs: Safari gets the plain-background note, and the Mac app cuts with the Mac's own subject cut-out", async ({ page, browserName, isDesktop }) => {
      const requests: string[] = [];
      page.on('request', (request) => {
        const url = new URL(request.url());
        if (url.hostname === 'huggingface.co' || url.pathname.includes('/cutout/ort/')) requests.push(url.pathname);
      });
      await routeModels(page);
      const editor = new Editor(page);
      await editor.goto();
      await editor.startBlankProject();
      const view = await openView(page);
      const card = view.getByTestId('cutout-model-card');
      if (browserName === 'webkit' && isDesktop) {
        // The Mac app, with the subject cut-out macOS 14 brings (answered by the desktop shim).
        await expect(view.getByTestId('cutout-offline')).toBeVisible();
        await expect(card).toHaveCount(0);
      } else if (browserName === 'webkit') {
        await expect(card).toContainText('Plain backgrounds only');
        await expect(card).toContainText("This browser can't remove backgrounds from photos yet.");
        await expect(card).toContainText('use Chrome or Edge on a computer, or the Mac app.');
        await expect(card.getByRole('button')).toHaveCount(0);
      } else {
        await expect(card.getByRole('button', { name: /^Download \(/ })).toBeVisible();
      }
      await page.waitForTimeout(1000);
      expect(requests, 'nothing of the model or its engine is fetched by opening the view').toEqual([]);
    });

    test("an agent's cut in place keeps the layer when the Mac's subject cut-out keeps only a faint trace, 2 in 255", async ({ page, browserName, isDesktop }) => {
      test.skip(!(isDesktop && browserName === 'webkit'), "The Mac app: the only place with the Mac's own subject cut-out");
      await page.addInitScript(() => {
        (window as unknown as { __OSG_HEADLESS: boolean }).__OSG_HEADLESS = true;
      });
      const editor = new Editor(page);
      await editor.goto();
      await page.waitForFunction(() => (window as unknown as { __osg?: { ready: boolean } }).__osg?.ready === true);
      await page.evaluate(() => {
        const side = 16;
        const answer = new ArrayBuffer(8 + side * side);
        const view = new DataView(answer);
        view.setUint32(0, side, true);
        view.setUint32(4, side, true);
        new Uint8Array(answer, 8).fill(2);
        const state = (window as unknown as { __E2E_TAURI__: { config: { responses: Record<string, unknown> } } }).__E2E_TAURI__;
        state.config.responses.abs_cutout_vision = answer;
      });
      // A busy photo with ordinary soft-edged rounded corners.
      const photo = png(160, 120, (x, y) => {
        const cx = Math.min(Math.max(x, 16), 143);
        const cy = Math.min(Math.max(y, 16), 103);
        const outside = Math.hypot(x - cx, y - cy) - 16;
        return [(x * 3) % 256, (y * 2 + 80) % 256, ((x + y) * 5) % 256, Math.round(255 * Math.min(1, Math.max(0, 0.5 - outside)))];
      });
      const src = `data:image/png;base64,${photo.toString('base64')}`;
      const board = {
        id: 'ab_faint', name: 'Faint', position: { x: 0, y: 0 }, size: { width: 1024, height: 768 }, backgroundColor: '#1e6a56', backgroundType: 'solid', zoom: 1,
        elements: [{ id: 'el_rounded', type: 'image', name: 'Rounded', imageSrc: src, position: { x: 100, y: 100 }, size: { width: 160, height: 120 }, rotation: 0, scale: 1 }],
      };
      await page.evaluate(
        (value) => (window as unknown as { __osg: { loadProject: (d: unknown[], n: string, i: string) => Promise<boolean> } }).__osg.loadProject([value], 'Faint', 'proj_faint'),
        board
      );
      const call = (name: string, args: Record<string, unknown>) =>
        page.evaluate(
          (message) => (window as unknown as { __osg: { mcp: (m: unknown) => Promise<unknown> } }).__osg.mcp(message),
          { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }
        ) as Promise<{ result?: { content: { text?: string }[]; isError?: boolean } }>;
      const picture = async () => {
        const read = await call('get_artboard', { artboardId: 'ab_faint' });
        return JSON.parse(read.result?.content[0]?.text ?? '{}').elements.find((candidate: { id: string }) => candidate.id === 'el_rounded').imageSrc as string;
      };
      const before = await picture();
      const answer = await call('remove_background', { elementId: 'el_rounded' });
      const said = answer.result?.content.map((part) => part.text ?? '').join('') ?? '';
      expect(answer.result?.isError, said).toBe(true);
      expect(said).toContain("couldn't tell what to keep in this photo");
      expect(await picture(), 'the layer keeps its picture').toBe(before);
    });

    test("an agent's cut in place where the Mac's subject cut-out finds no subject fails, and the layer keeps its picture", async ({ page, browserName, isDesktop }) => {
      test.skip(!(isDesktop && browserName === 'webkit'), "The Mac app: the only place with the Mac's own subject cut-out");
      await page.addInitScript(() => {
        (window as unknown as { __OSG_HEADLESS: boolean }).__OSG_HEADLESS = true;
      });
      const editor = new Editor(page);
      await editor.goto();
      await page.waitForFunction(() => (window as unknown as { __osg?: { ready: boolean } }).__osg?.ready === true);
      // Vision's answer for a picture with no subject (src-tauri/src/cutout.rs): its size, then a mask of zeros.
      await page.evaluate(() => {
        const answer = new ArrayBuffer(8 + 16);
        const view = new DataView(answer);
        view.setUint32(0, 4, true);
        view.setUint32(4, 4, true);
        const state = (window as unknown as { __E2E_TAURI__: { config: { responses: Record<string, unknown> } } }).__E2E_TAURI__;
        state.config.responses.abs_cutout_vision = answer;
      });
      // An opaque photo on a busy gradient: no plain background for the colour cut.
      const photo = png(160, 120, (x, y) => [(x * 3) % 256, (y * 2 + 80) % 256, ((x + y) * 5) % 256]);
      const src = `data:image/png;base64,${photo.toString('base64')}`;
      const board = {
        id: 'ab_nothing', name: 'No subject', position: { x: 0, y: 0 }, size: { width: 1024, height: 768 }, backgroundColor: '#1e6a56', backgroundType: 'solid', zoom: 1,
        elements: [{ id: 'el_photo', type: 'image', name: 'Photo', imageSrc: src, position: { x: 100, y: 100 }, size: { width: 160, height: 120 }, rotation: 0, scale: 1 }],
      };
      await page.evaluate(
        (value) => (window as unknown as { __osg: { loadProject: (d: unknown[], n: string, i: string) => Promise<boolean> } }).__osg.loadProject([value], 'No subject', 'proj_nothing'),
        board
      );
      const call = (name: string, args: Record<string, unknown>) =>
        page.evaluate(
          (message) => (window as unknown as { __osg: { mcp: (m: unknown) => Promise<unknown> } }).__osg.mcp(message),
          { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }
        ) as Promise<{ result?: { content: { text?: string }[]; isError?: boolean } }>;
      const picture = async () => {
        const read = await call('get_artboard', { artboardId: 'ab_nothing' });
        return JSON.parse(read.result?.content[0]?.text ?? '{}').elements.find((candidate: { id: string }) => candidate.id === 'el_photo').imageSrc as string;
      };
      const before = await picture();
      const answer = await call('remove_background', { elementId: 'el_photo' });
      const said = answer.result?.content.map((part) => part.text ?? '').join('') ?? '';
      expect(answer.result?.isError, said).toBe(true);
      expect(said).toContain("couldn't tell what to keep in this photo");
      expect(await picture(), 'the layer keeps its picture').toBe(before);
    });
  });

  // A picture's name comes from its file and goes into the saved file's name
  // as it is. Chrome saves a picture named "con" as "_con.png" (Windows keeps
  // "con" for the console), so the desktop app's save dialog offers that same
  // name: desktop.ts spells every save through fileNames.ts. Windows 11's real
  // dialog took "con.png" too (December 2026), so this pins the one spelling.
  test('a picture named after a Windows device is saved under the name the browser gives it', async ({ page, isDesktop, tauri }) => {
    await routeModels(page);
    const editor = new Editor(page);
    await editor.goto();
    test.skip(!(await canStoreBlobsInIndexedDb(page)), NO_BLOBS);
    await editor.startBlankProject();
    const view = await openView(page);
    await view.getByTestId('cutout-file-input').setInputFiles({ name: 'con.png', mimeType: 'image/png', buffer: LOGO });
    await expect(view.getByText('Plain background removed', { exact: true })).toBeVisible({ timeout: 60_000 });

    if (isDesktop) {
      await view.getByRole('button', { name: 'Export as PNG', exact: true }).click();
      const save = await tauri.waitForCall('plugin:dialog|save');
      expect((save.args.options as { defaultPath?: string }).defaultPath).toBe('_con.png');
      expect((await tauri.waitForFiles(1)).map((file) => file.path)).toEqual(['/tmp/osg-e2e/_con.png']);
    } else {
      const downloaded = page.waitForEvent('download');
      await view.getByRole('button', { name: 'Export as PNG', exact: true }).click();
      expect((await downloaded).suggestedFilename()).toBe('_con.png');
    }
  });

  test('an empty library keeps backup access available', async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('open-screenshot-generator.account', JSON.stringify({
        provider: 'github', accessToken: 'e2e-token', account: { id: 'e2e-user', name: 'Test account' },
      }));
    });
    const editor = new Editor(page);
    await editor.goto();
    await editor.startBlankProject();
    const view = await openView(page);
    await expect(view.getByTestId('cutout-tile')).toHaveCount(0);
    await expect(view.getByRole('button', { name: 'Back up to GitHub', exact: true })).toBeEnabled();
  });

  test('the agents cut, list and keep pictures through the MCP tools', async ({ page }) => {
    await routeModels(page);
    // The CLI's way in (src/lib/headless/bridge.ts), which runs the same tools the
    // desktop app's Claude Code and Codex agents call.
    await page.addInitScript(() => {
      (window as unknown as { __OSG_HEADLESS: boolean }).__OSG_HEADLESS = true;
    });
    const editor = new Editor(page);
    await editor.goto();
    test.skip(!(await canStoreBlobsInIndexedDb(page)), NO_BLOBS);
    await page.waitForFunction(() => (window as unknown as { __osg?: { ready: boolean } }).__osg?.ready === true);
    const board = { id: 'ab_cut', name: 'Cut board', position: { x: 0, y: 0 }, size: { width: 1024, height: 768 }, backgroundColor: '#1e6a56', backgroundType: 'solid', zoom: 1, elements: [] };
    await page.evaluate(
      (value) => (window as unknown as { __osg: { loadProject: (d: unknown[], n: string, i: string) => Promise<boolean> } }).__osg.loadProject([value], 'Cut project', 'proj_cut'),
      board
    );
    const call = async (name: string, args: Record<string, unknown>) => {
      const response = (await page.evaluate(
        (message) => (window as unknown as { __osg: { mcp: (m: unknown) => Promise<unknown> } }).__osg.mcp(message),
        { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }
      )) as { result?: { content: { text?: string }[]; isError?: boolean } };
      const text = response.result?.content.map((part) => part.text ?? '').join('') ?? '';
      if (response.result?.isError) throw new Error(`${name}: ${text}`);
      return JSON.parse(text);
    };
    const dataUrl = `data:image/png;base64,${LOGO.toString('base64')}`;

    const cut = await call('remove_background', { source: dataUrl, name: 'Agent ring' });
    expect(cut.ref).toMatch(/^asset:asset_/);
    expect(cut.engine).toBe('color');
    expect(cut.width).toBeLessThan(140);
    expect(cut.myImageId).toMatch(/^img_/);
    const editable = await page.evaluate(async (id) => {
      const openLibrary = indexedDB.open('OpenScreenshotGeneratorLibrary');
      const lib = await new Promise<IDBDatabase>((resolve) => (openLibrary.onsuccess = () => resolve(openLibrary.result)));
      const open = indexedDB.open('ProjectDatabase');
      const db = await new Promise<IDBDatabase>((resolve) => (open.onsuccess = () => resolve(open.result)));
      const row = await new Promise<any>((resolve) => {
        const req = lib.transaction('images').objectStore('images').get(id);
        req.onsuccess = () => resolve(req.result);
      });
      const source = await new Promise<any>((resolve) => {
        const req = db.transaction('media').objectStore('media').get(row.sourceMediaId);
        req.onsuccess = () => resolve(req.result);
      });
      const mask = await new Promise<any>((resolve) => {
        const req = db.transaction('media').objectStore('media').get(row.maskMediaId);
        req.onsuccess = () => resolve(req.result);
      });
      const original = await createImageBitmap(source.blob);
      const canvas = new OffscreenCanvas(original.width, original.height);
      const context = canvas.getContext('2d')!;
      context.drawImage(original, 0, 0);
      const alpha = context.getImageData(0, 0, 1, 1).data[3];
      original.close();
      db.close();
      lib.close();
      return { width: canvas.width, height: canvas.height, alpha, hasMask: !!mask?.blob, trim: row.settings.trim };
    }, cut.myImageId);
    expect(editable).toEqual({ width: 240, height: 180, alpha: 255, hasMask: true, trim: true });

    const kept = await call('save_to_my_images', { source: dataUrl, name: 'Agent badge' });
    expect(kept.state).toBe('plain');
    const listed = await call('list_my_images', {});
    expect(listed.images.map((image: { name: string }) => image.name).sort()).toEqual(['Agent badge', 'Agent ring']);

    // In place: an image element's picture is swapped for its cut-out.
    await expect.poll(async () => (await page.evaluate(() => (window as unknown as { __osg: { status: () => { artboards: unknown[] } } }).__osg.status())).artboards.length).toBe(1);
    const added = await call('add_element', { artboardId: 'ab_cut', type: 'image', imageSrc: kept.ref, x: 100, y: 100, width: 240, height: 180 });
    const swapped = await call('remove_background', { elementId: added.id ?? added.elementId });
    expect(swapped.replaced).toEqual({ artboardId: 'ab_cut', elementId: added.id ?? added.elementId });
    const boardState = await call('get_artboard', { artboardId: 'ab_cut' });
    const element = boardState.elements.find((candidate: { id: string }) => candidate.id === (added.id ?? added.elementId));
    expect(element.imageSrc).toBe(swapped.ref);

    expect((await call('delete_my_image', { id: kept.id })).ok).toBe(true);
    expect((await call('list_my_images', {})).count).toBe(2);
    await expect(editor.artboards.first().locator('[data-element-id]')).toHaveCount(1);
  });

  test("a picture that's see-through already keeps a shape at 30 per cent opacity as it is, through the agents' tool", async ({ page }) => {
    await page.addInitScript(() => {
      (window as unknown as { __OSG_HEADLESS: boolean }).__OSG_HEADLESS = true;
    });
    await routeModels(page);
    const editor = new Editor(page);
    await editor.goto();
    test.skip(!(await canStoreBlobsInIndexedDb(page)), NO_BLOBS);
    await page.waitForFunction(() => (window as unknown as { __osg?: { ready: boolean } }).__osg?.ready === true);
    // 78 x 78 pixels (6,084) at 30 per cent on nothing.
    const faint = png(120, 120, (x, y) => (x >= 21 && x < 99 && y >= 21 && y < 99 ? [40, 90, 200, 77] : [0, 0, 0, 0]));
    const response = (await page.evaluate(
      (message) => (window as unknown as { __osg: { mcp: (m: unknown) => Promise<unknown> } }).__osg.mcp(message),
      { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'remove_background', arguments: { source: `data:image/png;base64,${faint.toString('base64')}`, name: 'Faint shape' } } }
    )) as { result?: { content: { text?: string }[]; isError?: boolean } };
    const text = response.result?.content.map((part) => part.text ?? '').join('') ?? '';
    expect(response.result?.isError, text).toBeFalsy();
    const cut = JSON.parse(text);
    expect(cut.engine).toBe('existing');
    expect(cut.note).toContain('already had a transparent background');
    // Trimmed to the shape, with the renderer's own small margin, not the whole picture.
    for (const side of [cut.width, cut.height]) {
      expect(side).toBeGreaterThanOrEqual(78);
      expect(side).toBeLessThan(120);
    }
    // Every pixel of the shape as it went in. The colour clean-up along edges
    // took the black under the clear parts for a background and brightened it.
    const shown = await page.evaluate(async (ref) => {
      const open = indexedDB.open('ProjectDatabase');
      const db = await new Promise<IDBDatabase>((resolve) => (open.onsuccess = () => resolve(open.result)));
      const asset = await new Promise<{ blob: Blob }>((resolve) => {
        const req = db.transaction('media').objectStore('media').get(ref.slice('asset:'.length));
        req.onsuccess = () => resolve(req.result);
      });
      db.close();
      const bitmap = await createImageBitmap(asset.blob, { premultiplyAlpha: 'none' });
      const canvas = document.createElement('canvas');
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const context = canvas.getContext('2d')!;
      context.drawImage(bitmap, 0, 0);
      bitmap.close();
      const data = context.getImageData(0, 0, canvas.width, canvas.height).data;
      let kept = 0;
      let alphaOff = 0;
      let colourOff = 0;
      const middle = (Math.floor(canvas.height / 2) * canvas.width + Math.floor(canvas.width / 2)) * 4;
      const sample = Array.from(data.subarray(middle, middle + 4));
      for (let i = 0; i < data.length; i += 4) {
        if (!data[i + 3]) continue;
        kept += 1;
        alphaOff = Math.max(alphaOff, Math.abs(data[i + 3] - 77));
        colourOff = Math.max(colourOff, Math.abs(data[i] - 40), Math.abs(data[i + 1] - 90), Math.abs(data[i + 2] - 200));
      }
      return { kept, alphaOff, colourOff, sample };
    }, cut.ref);
    expect(shown.kept, 'pixels kept').toBe(78 * 78);
    expect(shown.alphaOff, 'the most any opacity moved').toBe(0);
    // The canvas keeps colour times opacity, so at 30 per cent a level or two goes in rounding.
    expect(shown.colourOff, `the most any colour moved; the middle is ${shown.sample.join(', ')}, from 40, 90, 200, 77`).toBeLessThanOrEqual(2);
  });

  /** remove_background through the headless bridge: the answer's text and whether it's an error. */
  async function agentCut(page: Page, source: Buffer, name: string, type = 'image/png'): Promise<{ text: string; isError: boolean }> {
    const response = (await page.evaluate(
      (message) => (window as unknown as { __osg: { mcp: (m: unknown) => Promise<unknown> } }).__osg.mcp(message),
      { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'remove_background', arguments: { source: `data:${type};base64,${source.toString('base64')}`, name } } }
    )) as { result?: { content: { text?: string }[]; isError?: boolean } };
    return { text: response.result?.content.map((part) => part.text ?? '').join('') ?? '', isError: !!response.result?.isError };
  }

  test("a picture see-through all over fails at once through the agents' tool, and no model downloads", async ({ page }) => {
    const modelRequests: string[] = [];
    page.on('request', (request) => {
      const url = new URL(request.url());
      if (url.hostname === 'huggingface.co' || url.pathname.endsWith('.onnx') || url.pathname.includes('/cutout/ort/')) modelRequests.push(request.url());
    });
    await page.addInitScript(() => {
      (window as unknown as { __OSG_HEADLESS: boolean }).__OSG_HEADLESS = true;
    });
    await routeModels(page);
    const editor = new Editor(page);
    await editor.goto();
    await page.waitForFunction(() => (window as unknown as { __osg?: { ready: boolean } }).__osg?.ready === true);
    const answer = await agentCut(page, png(64, 64, () => [0, 0, 0, 0]), 'Nothing');
    expect(answer.isError, answer.text).toBe(true);
    expect(answer.text).toContain("Every pixel of this picture is see-through, so there's nothing to cut out.");
    await page.waitForTimeout(1000);
    expect(modelRequests, 'no model or engine asked for').toEqual([]);
  });

  test("a damaged PNG or an unreadable TIFF fails with the decode error through the agents' tool, and no model downloads", async ({ page, browserName }) => {
    const modelRequests: string[] = [];
    page.on('request', (request) => {
      const url = new URL(request.url());
      if (url.hostname === 'huggingface.co' || url.pathname.endsWith('.onnx') || url.pathname.includes('/cutout/ort/')) modelRequests.push(request.url());
    });
    await page.addInitScript(() => {
      (window as unknown as { __OSG_HEADLESS: boolean }).__OSG_HEADLESS = true;
    });
    await routeModels(page);
    const editor = new Editor(page);
    await editor.goto();
    await page.waitForFunction(() => (window as unknown as { __osg?: { ready: boolean } }).__osg?.ready === true);
    if (browserName === 'chromium' && (await canStoreBlobsInIndexedDb(page))) {
      // A cut first, as with Remove background open: the remover knows its
      // model then, missing, which a failure could start downloading.
      const warm = await agentCut(page, LOGO, 'Logo first');
      expect(warm.isError, warm.text).toBe(false);
    }
    const truncated = LOGO.subarray(0, Math.floor(LOGO.length / 2));
    // Half the logo's rows, under a header that says all of them, and its end whole.
    const rowsMissing = withHeight(png(240, 90, (x, y) => (Math.abs(Math.hypot(x - 120, y - 90) - 60) < 12 ? [220, 30, 40] : [255, 255, 255])), 180);
    // A TIFF header pointing at nothing.
    const tiff = Buffer.from([0x49, 0x49, 0x2a, 0x00, 0xff, 0xff, 0x00, 0x00, 0, 0, 0, 0]);
    for (const [file, type] of [[truncated, 'image/png'], [rowsMissing, 'image/png'], [tiff, 'image/tiff']] as const) {
      const answer = await agentCut(page, file, 'Broken', type);
      expect(answer.isError, answer.text).toBe(true);
      expect(answer.text, type).toContain("That file isn't a photo the app can open");
    }
    await page.waitForTimeout(1000);
    expect(modelRequests, 'no model or engine asked for').toEqual([]);
  });

  test("a picture too faint for any cut fails at once through the agents' tool, and no model downloads", async ({ page }) => {
    const modelRequests: string[] = [];
    page.on('request', (request) => {
      const url = new URL(request.url());
      if (url.hostname === 'huggingface.co' || url.pathname.endsWith('.onnx') || url.pathname.includes('/cutout/ort/')) modelRequests.push(request.url());
    });
    await page.addInitScript(() => {
      (window as unknown as { __OSG_HEADLESS: boolean }).__OSG_HEADLESS = true;
    });
    await routeModels(page);
    const editor = new Editor(page);
    await editor.goto();
    await page.waitForFunction(() => (window as unknown as { __osg?: { ready: boolean } }).__osg?.ready === true);
    // A logo faded to 25 in 255, all over: a mask never keeps more than that, a tenth is 26.
    const faded = png(120, 120, (x, y) => (Math.hypot(x - 60, y - 60) < 40 ? [200, 40, 40, 25] : [255, 255, 255, 25]));
    const answer = await agentCut(page, faded, 'Faded');
    expect(answer.isError, answer.text).toBe(true);
    expect(answer.text).toContain("Every part of this picture is almost see-through, so there's nothing to cut out.");
    await page.waitForTimeout(1000);
    expect(modelRequests, 'no model or engine asked for').toEqual([]);
  });

  for (const when of ['before the app looked at it', 'after the app called it ready'] as const) {
    test(`a stored model whose pieces are gone is downloaded for real when the agents' tool says so, ${when}`, async ({ page, browserName }) => {
      test.skip(browserName !== 'chromium', "Apple's WebKit runs no model");
      const served = await holdModelDownload(page);
      const editor = new Editor(page);
      await editor.goto();
      await page.waitForFunction(() => (window as unknown as { __osg?: { ready: boolean } }).__osg?.ready === true);
      // The CPU model's record, whole, and none of its pieces.
      await page.evaluate(
        () =>
          new Promise<void>((resolve, reject) => {
            const open = indexedDB.open('OpenScreenshotGeneratorModels', 1);
            open.onupgradeneeded = () => {
              open.result.createObjectStore('models', { keyPath: 'id' });
              open.result.createObjectStore('pieces', { keyPath: 'key' });
            };
            open.onerror = () => reject(open.error);
            open.onsuccess = () => {
              const tx = open.result.transaction('models', 'readwrite');
              tx.objectStore('models').put({ id: 'birefnet-lite-512', bytes: 98484532, sha256: 'eff9216bb2f9d3f023d9c2b7196845a7485739ab1f231593633e4d2344ffc516', pieces: 12, complete: true });
              tx.oncomplete = () => {
                open.result.close();
                resolve();
              };
              tx.onerror = () => reject(tx.error);
            };
          })
      );
      if (when === 'after the app called it ready') {
        // The panel reads the record, finds it whole and calls the model ready.
        await editor.startBlankProject();
        await expect((await openView(page)).getByTestId('cutout-offline')).toHaveAttribute('title', 'Everything needed is on this computer', { timeout: 15_000 });
      }
      const photo = png(160, 120, (x, y) => [(x * 3) % 256, (y * 2 + 80) % 256, ((x + y) * 5) % 256]);
      const answer = await agentCut(page, photo, 'Photo');
      expect(answer.isError, answer.text).toBe(true);
      expect(answer.text).toContain('The cut-out model is downloading for the first time');
      expect(served.requests, 'the download it announced').toBeGreaterThan(0);
    });
  }

  /**
   * A model server that sends the first 5 MB of the model, or `first` bytes,
   * and holds the rest back, so a download stays under way; the agents'
   * bridge switched on.
   */
  async function holdModelDownload(page: Page, first = 5 * 1024 * 1024): Promise<{ requests: number }> {
    const served = { requests: 0 };
    const server = createServer((_request, response) => {
      served.requests += 1;
      response.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': '98484532', 'Access-Control-Allow-Origin': '*' });
      if (first > 0) response.write(Buffer.alloc(first));
      else response.flushHeaders();
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    page.on('close', () => {
      server.closeAllConnections();
      server.close();
    });
    const port = (server.address() as AddressInfo).port;
    const urls = { 'birefnet-lite-1024': `http://127.0.0.1:${port}/birefnet-lite-1024.onnx`, 'birefnet-lite-512': `http://127.0.0.1:${port}/birefnet-lite-512.onnx` };
    await page.addInitScript((value) => {
      window.localStorage.setItem('osg.cutout.model-urls', value);
      (window as unknown as { __OSG_HEADLESS: boolean }).__OSG_HEADLESS = true;
    }, JSON.stringify(urls));
    await page.route('**/huggingface.co/**', (route) => route.abort());
    return served;
  }

  /** The model's state, as the agents' bridge reports it. */
  function modelState(page: Page) {
    return page.evaluate(
      () => (window as unknown as { __osg: { status: () => { cutout?: { phase: string; received: number; error: string | null } } } }).__osg.status().cutout
    );
  }

  /** An agent's remove_background, or null when it hasn't answered in 15 seconds. */
  function agentCutWithin15s(page: Page, picture: Buffer, name: string) {
    return Promise.race([agentCut(page, picture, name), new Promise<null>((resolve) => setTimeout(() => resolve(null), 15_000))]);
  }

  const STILL_DOWNLOADING = /^The cut-out model is still downloading \(\d+ MB of 94 MB\)\. Call remove_background again in a minute\.$/;

  test("an agent's call while the model downloads answers at once, with how far the download got", async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', "Apple's WebKit runs no model");
    await holdModelDownload(page);
    const editor = new Editor(page);
    await editor.goto();
    await page.waitForFunction(() => (window as unknown as { __osg?: { ready: boolean } }).__osg?.ready === true);

    const photo = png(160, 120, (x, y) => [(x * 3) % 256, (y * 2 + 80) % 256, ((x + y) * 5) % 256]);
    const first = await agentCut(page, photo, 'Photo');
    expect(first.text).toContain('The cut-out model is downloading for the first time');
    expect((await modelState(page))?.received, 'bytes had come when it said so').toBeGreaterThan(0);

    // It used to wait for the download, past the 170 seconds a call has.
    const second = await agentCutWithin15s(page, photo, 'Photo');
    expect(second, 'an answer within 15 seconds').not.toBeNull();
    expect(second!.isError).toBe(true);
    expect(second!.text).toMatch(STILL_DOWNLOADING);
    expect((await modelState(page))?.phase, 'the download goes on').toBe('downloading');
  });

  test("an agent's call answers while the panel waits for the model to cut a photo", async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', "Apple's WebKit runs no model");
    await holdModelDownload(page);
    const editor = new Editor(page);
    await editor.goto();
    test.skip(!(await canStoreBlobsInIndexedDb(page)), NO_BLOBS);
    await editor.startBlankProject();
    // A photo added in Remove background: its cut waits for the model, which starts downloading.
    const view = await openView(page);
    const photo = png(160, 120, (x, y) => [(x * 3) % 256, (y * 2 + 80) % 256, ((x + y) * 5) % 256]);
    await view.getByTestId('cutout-file-input').setInputFiles({ name: 'photo.png', mimeType: 'image/png', buffer: photo });
    await expect.poll(async () => (await modelState(page))?.received ?? 0, { timeout: 20_000, message: 'the 5 MB sent' }).toBeGreaterThan(0);

    // The panel's cut held the one line of cuts all through the download:
    // the agent's call waited behind it until Stop was chosen.
    const answer = await agentCutWithin15s(page, png(120, 90, (x, y) => [(x * 7) % 256, (y * 5) % 256, 90]), 'Another photo');
    expect(answer, 'an answer within 15 seconds').not.toBeNull();
    expect(answer!.text).toMatch(STILL_DOWNLOADING);
    expect((await modelState(page))?.phase, "the panel's download goes on").toBe('downloading');
  });

  test('five layers the Properties panel cuts while the model downloads are all cut once it is here', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', "Apple's WebKit runs no model");
    const file = process.env.E2E_CUTOUT_MODELS ? path.join(process.env.E2E_CUTOUT_MODELS, 'model_fp16.onnx') : '';
    test.skip(!file || !fs.existsSync(file), 'Set E2E_CUTOUT_MODELS to a folder with model_fp16.onnx, the CPU model, to run the model');
    const model = fs.readFileSync(file);
    // The CPU model, its first 5 MB sent and the rest held until all five cuts wait for it.
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => (release = resolve));
    const server = createServer((_request, response) => {
      response.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': String(model.length), 'Access-Control-Allow-Origin': '*' });
      response.write(model.subarray(0, 5 * 1024 * 1024));
      void held.then(() => response.end(model.subarray(5 * 1024 * 1024)));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    page.on('close', () => {
      server.closeAllConnections();
      server.close();
    });
    const port = (server.address() as AddressInfo).port;
    await page.addInitScript((value) => {
      window.localStorage.setItem('osg.cutout.model-urls', value);
      // What the page asks the cut-out worker, so the test knows when all five wait for the model.
      const asked: string[] = [];
      (window as unknown as { __cutoutAsked: string[] }).__cutoutAsked = asked;
      // Every toast shown, one at a time on screen, so a cut that failed says why.
      const toasts: string[] = [];
      (window as unknown as { __toastsShown: string[] }).__toastsShown = toasts;
      const seen = new WeakSet<Element>();
      const watch = () =>
        new MutationObserver(() => {
          for (const toast of Array.from(document.querySelectorAll('[aria-label="Notifications (F8)"] li'))) {
            if (seen.has(toast) || !toast.textContent) continue;
            seen.add(toast);
            toasts.push(toast.textContent);
          }
        }).observe(document.documentElement, { childList: true, subtree: true, characterData: true });
      if (document.documentElement) watch();
      else document.addEventListener('DOMContentLoaded', watch);
      const post = Worker.prototype.postMessage;
      Worker.prototype.postMessage = function (this: Worker, message: unknown, ...rest: unknown[]) {
        const request = message as { type?: string; useModel?: boolean };
        asked.push(request?.type === 'cut' ? `cut:${request.useModel ? 'model' : 'colour'}` : String(request?.type));
        return (post as (...args: unknown[]) => void).call(this, message, ...rest);
      } as typeof Worker.prototype.postMessage;
    }, JSON.stringify({ 'birefnet-lite-512': `http://127.0.0.1:${port}/model_fp16.onnx`, 'birefnet-lite-1024': `http://127.0.0.1:${port}/none.onnx` }));
    await page.route('**/huggingface.co/**', (route) => route.abort());
    const editor = new Editor(page);
    await editor.goto();
    test.skip(!(await canStoreBlobsInIndexedDb(page)), NO_BLOBS);
    await editor.startBlankProject();
    await editor.ensurePaletteOpen();
    await page.getByRole('tab', { name: 'Custom', exact: true }).click();
    const palette = page.locator('[role="tabpanel"][data-state="active"]');
    const pictures = editor.artboards.first().locator('[data-element-id] img');
    const before: string[] = [];
    for (let n = 1; n <= 5; n++) {
      // Five different photos, each a soft-edged dark disc on a busy gradient:
      // a subject for the model, and nothing a colour cut can take.
      const photo = png(320, 240, (x, y) => {
        if (Math.hypot(x - 110 - n * 20, y - 100 - n * 8) < 60 + n * 2) return [20 + n * 8, 25, 40];
        return [(x * 3 + n * 40) % 256, (y * 2 + 80) % 256, ((x + y) * 5 + n * 25) % 256];
      });
      await palette.getByTestId('custom-file-input').setInputFiles({ name: `photo${n}.png`, mimeType: 'image/png', buffer: photo });
      await palette.getByRole('button', { name: new RegExp(`^Add photo${n} \\(custom:img_`) }).click();
      await expect(pictures).toHaveCount(n);
      before.push((await pictures.nth(n - 1).getAttribute('src'))!);
      await editor.activeDockPanel.getByRole('button', { name: 'Remove background', exact: true }).click();
    }
    // Each one has tried its colour cut, found nothing, and waits for the model.
    await expect
      .poll(() => page.evaluate(() => (window as unknown as { __cutoutAsked: string[] }).__cutoutAsked.filter((type) => type === 'cut:colour').length), {
        timeout: 30_000,
      })
      .toBe(5);
    await page.waitForTimeout(500);
    expect(await page.evaluate(() => (window as unknown as { __cutoutAsked: string[] }).__cutoutAsked.includes('cut:model')), 'no model cut before the model is here').toBe(false);

    release();
    // Every layer is cut in place: the first one's picture had gone from the
    // worker by the time its turn came back.
    const failures = () =>
      page.evaluate(() => (window as unknown as { __toastsShown: string[] }).__toastsShown.filter((text) => text.startsWith("The background wasn't removed")));
    const cutLayers = async () => {
      const cut: number[] = [];
      for (let n = 0; n < 5; n++) if ((await pictures.nth(n).getAttribute('src')) !== before[n]) cut.push(n + 1);
      return cut;
    };
    const until = Date.now() + 180_000;
    while (Date.now() < until && !(await failures()).length && (await cutLayers()).length < 5) await page.waitForTimeout(500);
    expect(await failures(), 'no cut failed').toEqual([]);
    expect(await cutLayers(), 'every layer cut').toEqual([1, 2, 3, 4, 5]);
    expect(
      await page.evaluate(() => (window as unknown as { __cutoutAsked: string[] }).__cutoutAsked.filter((type) => type === 'cut:model').length)
    ).toBe(5);
  });

  test("an agent's call whose download brings nothing in 15 seconds says so, rather than that it's coming", async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', "Apple's WebKit runs no model");
    const served = await holdModelDownload(page, 0);
    const editor = new Editor(page);
    await editor.goto();
    await page.waitForFunction(() => (window as unknown as { __osg?: { ready: boolean } }).__osg?.ready === true);
    const started = Date.now();
    const answer = await agentCut(page, png(160, 120, (x, y) => [(x * 3) % 256, (y * 2 + 80) % 256, ((x + y) * 5) % 256]), 'Photo');
    expect(answer.isError).toBe(true);
    expect(answer.text).toBe(
      "The cut-out model's download started, but nothing has arrived in 15 seconds. Check the internet connection, then call remove_background again in a minute."
    );
    expect(Date.now() - started, 'it waited the 15 seconds').toBeGreaterThanOrEqual(15_000);
    expect(served.requests, 'the model server was asked').toBe(1);
    const state = await modelState(page);
    expect(state?.phase, 'the download goes on').toBe('downloading');
    expect(state?.received).toBe(0);
  });

  test("an agent's call offline says so, and announces no download", async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', "Apple's WebKit runs no model");
    const served = await holdModelDownload(page);
    const editor = new Editor(page);
    await editor.goto();
    await page.waitForFunction(() => (window as unknown as { __osg?: { ready: boolean } }).__osg?.ready === true);
    // A logo cut by its colour first, online: the remover is running, as when the line drops later.
    const logo = await agentCut(page, LOGO, 'Logo');
    expect(logo.isError, logo.text).toBe(false);
    await page.context().setOffline(true);
    const answer = await agentCut(page, png(160, 120, (x, y) => [(x * 3) % 256, (y * 2 + 80) % 256, ((x + y) * 5) % 256]), 'Photo');
    // Marked under way before the worker asked for anything, the download was
    // announced and ended a moment later at 0 bytes.
    expect(answer.isError).toBe(true);
    expect(answer.text).toBe("You're offline. Connect to the internet and try again");
    expect((await modelState(page))?.phase).toBe('failed');
    expect(served.requests, 'the model server heard nothing').toBe(0);
  });

  test("a small icon on a big white canvas is cut by its colour through the agents' tool", async ({ page }) => {
    await page.addInitScript(() => {
      (window as unknown as { __OSG_HEADLESS: boolean }).__OSG_HEADLESS = true;
    });
    await routeModels(page);
    const editor = new Editor(page);
    await editor.goto();
    test.skip(!(await canStoreBlobsInIndexedDb(page)), NO_BLOBS);
    await page.waitForFunction(() => (window as unknown as { __osg?: { ready: boolean } }).__osg?.ready === true);
    // 16 x 16 blue on 2048 x 2048 white: 256 pixels of the 4.2 million.
    const icon = png(2048, 2048, (x, y) => (x >= 1000 && x < 1016 && y >= 1000 && y < 1016 ? [30, 80, 220] : [255, 255, 255]));
    const answer = await agentCut(page, icon, 'Small icon');
    expect(answer.isError, answer.text).toBe(false);
    const cut = JSON.parse(answer.text);
    expect(cut.engine).toBe('color');
    expect(cut.width).toBeLessThan(64);
  });

  test('a photo is cut by the model when the model files are given', async ({ page }) => {
    const editor = new Editor(page);
    const served = await routeModels(page, true);
    test.skip(!served, 'Set E2E_CUTOUT_MODELS to a folder with the two model files to run the model');
    await editor.goto();
    test.skip(!(await canStoreBlobsInIndexedDb(page)), NO_BLOBS);
    await editor.startBlankProject();
    const view = await openView(page);
    // A soft-edged dark disc on a busy gradient: not a plain colour, so the model cuts it.
    const photo = png(320, 240, (x, y) => {
      const d = Math.hypot(x - 160, y - 120);
      if (d < 70) return [30, 30, 40];
      return [(x * 3) % 256, (y * 2 + 80) % 256, ((x + y) * 5) % 256];
    });
    await view.getByTestId('cutout-file-input').setInputFiles({ name: 'disc.png', mimeType: 'image/png', buffer: photo });
    await expect(view.getByText('Background removed', { exact: true })).toBeVisible({ timeout: 200_000 });
    await expect(view.getByTestId('cutout-offline')).toBeVisible();
  });
});
