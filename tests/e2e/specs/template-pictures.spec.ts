// Template pictures come from the web, so a capture has to wait for them and
// say when one is missing, and a picture that failed offline has to load again
// once it can, without reloading the editor (src/lib/templatePictures.ts).
// This runs that module in a real browser against a stand-in site whose
// pictures arrive late, fail, or come back. It needs no editor, so it runs
// with E2E_NO_SERVER=1.

import { resolve } from 'node:path';
import { buildSync } from 'esbuild';
import { expect, test, type Page } from '@playwright/test';

const SITE = 'http://pictures.test';
// A whole 1x1 PNG.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
);

let bundled: string | null = null;
function moduleSource(): string {
  if (bundled) return bundled;
  const result = buildSync({
    entryPoints: [resolve(__dirname, '../../../src/lib/templatePictures.ts')],
    bundle: true,
    format: 'iife',
    globalName: 'templatePictures',
    platform: 'browser',
    write: false,
    alias: { '@': resolve(__dirname, '../../../src') },
    define: { 'process.env.NEXT_PUBLIC_BASE_PATH': '""' },
  });
  bundled = result.outputFiles[0].text;
  return bundled;
}

/** How the stand-in site answers a picture: now, after a delay in ms, or with an error page. */
type Answer = 'ok' | 'fail' | number;

async function openSite(page: Page, answers: Map<string, Answer>) {
  await page.route(`${SITE}/**`, async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/') {
      await route.fulfill({ contentType: 'text/html', body: '<!doctype html><div id="artboard"></div>' });
      return;
    }
    const answer = answers.get(path) ?? 'ok';
    if (answer === 'fail') {
      await route.fulfill({ status: 404, contentType: 'text/html', body: '<!doctype html>404' });
      return;
    }
    if (typeof answer === 'number') await new Promise((done) => setTimeout(done, answer));
    await route.fulfill({ contentType: 'image/png', body: PNG });
  });
  await page.goto(`${SITE}/`);
  await page.addScriptTag({ content: moduleSource() });
}

/** A phone screen the way DeviceFrameElement draws one: hidden until its picture loads. */
async function addScreen(page: Page, src: string) {
  await page.evaluate((src) => {
    const image = document.createElement('img');
    image.src = src;
    image.style.opacity = '0';
    image.addEventListener('load', () => {
      image.style.opacity = '1';
    });
    document.getElementById('artboard')!.append(image);
  }, src);
}

async function waitForArtboard(page: Page, timeoutMs?: number): Promise<string[]> {
  return page.evaluate(
    (timeoutMs) =>
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (window as any).templatePictures.waitForArtboardPictures(document.getElementById('artboard'), timeoutMs),
    timeoutMs
  );
}

async function pending(page: Page): Promise<number> {
  return page.evaluate(() =>
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (window as any).templatePictures.pendingTemplatePictures(document.getElementById('artboard'))
  );
}

async function screen(page: Page) {
  return page.evaluate(() => {
    const image = document.querySelector('#artboard img') as HTMLImageElement;
    return { loaded: image.complete && image.naturalWidth > 0, opacity: image.style.opacity };
  });
}

test('a capture waits for a picture still on its way, until the screen shows it', async ({ page }) => {
  await openSite(page, new Map([['/data/projects/late.png', 1500]]));
  await addScreen(page, '/data/projects/late.png');
  expect(await pending(page)).toBe(1);
  const started = Date.now();
  expect(await waitForArtboard(page)).toEqual([]);
  expect(Date.now() - started).toBeGreaterThan(1200);
  expect(await screen(page)).toEqual({ loaded: true, opacity: '1' });
  expect(await pending(page)).toBe(0);
});

test('a template picture that failed is named, and loads once the site answers again, with no reload', async ({ page }) => {
  const answers = new Map<string, Answer>([['/data/projects/away.png', 'fail']]);
  await openSite(page, answers);
  await addScreen(page, '/data/projects/away.png');
  expect(await waitForArtboard(page)).toEqual(['/data/projects/away.png']);
  expect((await screen(page)).loaded).toBe(false);
  expect(await pending(page)).toBe(1);

  answers.set('/data/projects/away.png', 'ok');
  expect(await waitForArtboard(page)).toEqual([]);
  expect(await pending(page)).toBe(0);
  expect(await screen(page)).toEqual({ loaded: true, opacity: '1' });
});

test('coming back online asks again for template pictures that failed', async ({ page }) => {
  const answers = new Map<string, Answer>([['/data/projects/away.png', 'fail']]);
  await openSite(page, answers);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await page.evaluate(() => (window as any).templatePictures.watchForReconnect());
  await addScreen(page, '/data/projects/away.png');
  await expect.poll(() => page.evaluate(() => (document.querySelector('#artboard img') as HTMLImageElement).complete)).toBe(true);
  expect((await screen(page)).loaded).toBe(false);

  answers.set('/data/projects/away.png', 'ok');
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect.poll(() => screen(page)).toEqual({ loaded: true, opacity: '1' });
});

test('other pictures are waited for but never stop a capture', async ({ page }) => {
  await openSite(page, new Map([['/elements/device-3d/gone.png', 'fail']]));
  await addScreen(page, '/elements/device-3d/gone.png');
  await addScreen(page, `data:image/png;base64,${PNG.toString('base64')}`);
  expect(await waitForArtboard(page)).toEqual([]);
  expect(await pending(page)).toBe(0);
});

/** A 3D device the way Device3DRenderer loads its screen: through loadDrawnPicture, onto its own element. */
async function addDrawnScreen(page: Page, src: string) {
  await page.evaluate((src) => {
    const owner = document.createElement('div');
    document.getElementById('artboard')!.append(owner);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const w = window as any;
    w.drawn = 0;
    w.templatePictures.loadDrawnPicture(owner, src, () => {
      w.drawn += 1;
    });
  }, src);
}

async function drawnLoads(page: Page): Promise<number> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return page.evaluate(() => (window as any).drawn);
}

test('a picture a renderer draws itself is waited for like any other', async ({ page }) => {
  await openSite(page, new Map([['/data/projects/drawn.png', 1200]]));
  await addDrawnScreen(page, '/data/projects/drawn.png');
  expect(await pending(page)).toBe(1);
  const started = Date.now();
  expect(await waitForArtboard(page)).toEqual([]);
  expect(Date.now() - started).toBeGreaterThan(900);
  expect(await drawnLoads(page)).toBe(1);
  expect(await pending(page)).toBe(0);
});

test('a drawn template picture that failed is named, and drawn once the site answers again', async ({ page }) => {
  const answers = new Map<string, Answer>([['/data/projects/drawn.png', 'fail']]);
  await openSite(page, answers);
  await addDrawnScreen(page, '/data/projects/drawn.png');
  expect(await waitForArtboard(page)).toEqual(['/data/projects/drawn.png']);
  expect(await drawnLoads(page)).toBe(0);

  answers.set('/data/projects/drawn.png', 'ok');
  expect(await waitForArtboard(page)).toEqual([]);
  expect(await drawnLoads(page)).toBe(1);
  expect(await pending(page)).toBe(0);
});

test('a 3D device whose renderer starts late is waited for, then its picture', async ({ page }) => {
  await openSite(page, new Map([['/data/projects/late3d.png', 600]]));
  await page.evaluate(() => {
    // The element DeviceFrameElement draws for a 3D device, before its renderer has started.
    const device = document.createElement('div');
    device.setAttribute('data-device3d', '/data/projects/late3d.png');
    document.getElementById('artboard')!.append(device);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const w = window as any;
    w.drawn = 0;
    setTimeout(() => {
      const mount = document.createElement('div');
      mount.setAttribute('data-renderer', 'ready');
      device.append(mount);
      w.templatePictures.loadDrawnPicture(mount, '/data/projects/late3d.png', () => {
        w.drawn += 1;
      });
    }, 800);
  });
  expect(await pending(page)).toBe(1);
  const started = Date.now();
  expect(await waitForArtboard(page)).toEqual([]);
  expect(Date.now() - started).toBeGreaterThan(1200);
  expect(await drawnLoads(page)).toBe(1);
});

test('a 3D device whose renderer never starts is named, so the capture stops instead of leaving it out', async ({ page }) => {
  await openSite(page, new Map());
  await page.evaluate(() => {
    const device = document.createElement('div');
    device.setAttribute('data-device3d', '/data/projects/never.png');
    const ownShot = document.createElement('div');
    ownShot.setAttribute('data-device3d', 'data:image/png;base64,AAAA');
    document.getElementById('artboard')!.append(device, ownShot);
  });
  expect((await waitForArtboard(page, 1500)).sort()).toEqual(['/data/projects/never.png', 'a 3D device']);
});

test('a 3D device that cannot be drawn here (no WebGL) holds nothing up', async ({ page }) => {
  await openSite(page, new Map());
  await page.evaluate(() => {
    const device = document.createElement('div');
    device.setAttribute('data-device3d', '/data/projects/nogl.png');
    const mount = document.createElement('div');
    mount.setAttribute('data-renderer', 'unavailable');
    device.append(mount);
    document.getElementById('artboard')!.append(device);
  });
  const started = Date.now();
  expect(await waitForArtboard(page, 5000)).toEqual([]);
  expect(Date.now() - started).toBeLessThan(1000);
});

test('a lazy picture on an artboard off screen is asked for, not waited on forever', async ({ page }) => {
  await openSite(page, new Map([['/data/projects/far.png', 300]]));
  await page.evaluate(() => {
    const artboard = document.getElementById('artboard')!;
    artboard.style.position = 'absolute';
    artboard.style.top = '20000px';
    const image = document.createElement('img');
    image.loading = 'lazy';
    image.src = '/data/projects/far.png';
    artboard.append(image);
  });
  const started = Date.now();
  expect(await waitForArtboard(page, 5000)).toEqual([]);
  expect(Date.now() - started).toBeLessThan(3000);
  expect((await screen(page)).loaded).toBe(true);
});

test('video export refuses a template picture that will not load, and retries it once', async ({ page }) => {
  const answers = new Map<string, Answer>([
    ['/data/projects/back.png', 'fail'],
    ['/elements/device-3d/gone.png', 'fail'],
  ]);
  await openSite(page, answers);
  const load = (src: string) =>
    page.evaluate(async (src) => {
      try {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const image = await (window as any).templatePictures.loadTemplatePicture(src);
        return image ? `loaded ${image.naturalWidth}` : 'null';
      } catch (error) {
        return `refused ${(error as Error).name}`;
      }
    }, src);
  expect(await load('/data/projects/back.png')).toBe('refused MissingPicturesError');
  // Any other picture that fails degrades as it always did.
  expect(await load('/elements/device-3d/gone.png')).toBe('null');
  answers.set('/data/projects/back.png', 'ok');
  expect(await load('/data/projects/back.png')).toBe('loaded 1');
});

let rasterizer: string | null = null;
function rasterizerSource(): string {
  if (rasterizer) return rasterizer;
  const result = buildSync({
    stdin: { contents: "export { resourceToDataURL } from 'html-to-image/es/dataurl.js';", resolveDir: resolve(__dirname, '../../..'), loader: 'js' },
    bundle: true,
    format: 'iife',
    globalName: 'rasterizer',
    platform: 'browser',
    write: false,
  });
  rasterizer = result.outputFiles[0].text;
  return rasterizer;
}

test('the rasterizer forgets a picture it could not fetch, so the next export asks again (patches/html-to-image)', async ({ page }) => {
  let answer: 'error' | 'page' | 'ok' = 'error';
  await page.route(`${SITE}/**`, async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><div id="artboard"></div>' });
    if (answer === 'error') return route.fulfill({ status: 503, contentType: 'text/html', body: '<!doctype html>down' });
    if (answer === 'page') return route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html>index' });
    return route.fulfill({ contentType: 'image/png', body: PNG });
  });
  await page.goto(`${SITE}/`);
  await page.addScriptTag({ content: rasterizerSource() });
  const fetchOnce = () =>
    page.evaluate(() =>
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (window as any).rasterizer.resourceToDataURL(`${location.origin}/data/projects/flaky.png`, undefined, {})
    );
  expect(await fetchOnce()).toBe('');
  answer = 'page';
  expect(await fetchOnce()).toBe('');
  answer = 'ok';
  expect(await fetchOnce()).toMatch(/^data:image\/png;base64,/);
});

let snapshotter: string | null = null;
function snapshotterSource(): string {
  if (snapshotter) return snapshotter;
  const result = buildSync({
    stdin: {
      contents: "export { toSvg } from 'html-to-image/es/index.js'; export { captureNodeToPng } from './src/lib/exportRaster';",
      resolveDir: resolve(__dirname, '../../..'),
      loader: 'js',
    },
    bundle: true,
    format: 'iife',
    globalName: 'snapshotter',
    platform: 'browser',
    write: false,
    alias: { '@': resolve(__dirname, '../../../src') },
    define: { 'process.env.NEXT_PUBLIC_BASE_PATH': '""' },
  });
  snapshotter = result.outputFiles[0].text;
  return snapshotter;
}

test('PNG export reports an on-screen template picture lost while embedding and recovers without a reload', async ({ page }) => {
  const path = '/data/projects/visible.png';
  const answers = new Map<string, Answer>();
  await openSite(page, answers);
  await page.addScriptTag({ content: snapshotterSource() });
  await addScreen(page, path);
  await expect.poll(() => screen(page)).toEqual({ loaded: true, opacity: '1' });

  const capture = () => page.evaluate(async () => {
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const png = await (window as any).snapshotter.captureNodeToPng(document.getElementById('artboard'), {
        width: 8, height: 8, skipFonts: true,
      });
      return png.startsWith('data:image/png;base64,');
    } catch (error) {
      const failure = error as { name?: string; message?: string; paths?: string[] };
      return { name: failure.name, message: failure.message, paths: failure.paths };
    }
  });

  answers.set(path, 'fail');
  expect(await capture()).toEqual({
    name: 'MissingPicturesError',
    message: expect.stringContaining('Check your internet connection and export again'),
    paths: [path],
  });
  answers.set(path, 'ok');
  expect(await capture()).toBe(true);
});

// A 3D device is a <canvas>, which the rasterizer copies as a picture and then
// waited one animation frame for. A covered or minimized window gets none, so
// an agent's export of a 3D artboard hung while the user worked elsewhere.
for (const covered of ['no animation frames', 'no animation frames and a failing decode()']) {
  test(`a canvas is copied in a covered window: ${covered} (patches/html-to-image)`, async ({ page }) => {
    await page.route(`${SITE}/**`, (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html><div id="artboard"></div>' }));
    await page.goto(`${SITE}/`);
    await page.addScriptTag({ content: snapshotterSource() });
    const copied = await page.evaluate(async (failDecode) => {
      const board = document.getElementById('artboard') as HTMLElement;
      board.style.cssText = 'width:40px;height:40px';
      const canvas = document.createElement('canvas');
      canvas.width = 20;
      canvas.height = 20;
      const context = canvas.getContext('2d') as CanvasRenderingContext2D;
      context.fillStyle = '#e11';
      context.fillRect(0, 0, 20, 20);
      board.appendChild(canvas);
      window.requestAnimationFrame = () => 0;
      if (failDecode) HTMLImageElement.prototype.decode = () => Promise.reject(new Error('EncodingError'));
      const gaveUp = new Promise<string>((done) => setTimeout(() => done('still waiting after 5 s'), 5_000));
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const svg = (window as any).snapshotter.toSvg(board, { skipFonts: true }).then((url: string) => {
        const markup = decodeURIComponent(url);
        return /<img[^>]+src="data:image\/png;base64,/.test(markup) ? 'copied as a picture' : 'no picture in the copy';
      });
      return Promise.race([svg, gaveUp]);
    }, covered.includes('decode'));
    expect(copied).toBe('copied as a picture');
  });
}

// The image library's pictures come from the web the same way, so a capture
// names one that hasn't loaded, and adding one waits for it.
test('a library picture that failed is named by the capture, then loads when the site answers again', async ({ page }) => {
  const answers = new Map<string, Answer>([['/elements/images/touch/away.png', 'fail']]);
  await openSite(page, answers);
  await addScreen(page, '/elements/images/touch/away.png');
  expect(await waitForArtboard(page)).toEqual(['/elements/images/touch/away.png']);
  answers.set('/elements/images/touch/away.png', 'ok');
  expect(await waitForArtboard(page)).toEqual([]);
  expect(await screen(page)).toEqual({ loaded: true, opacity: '1' });
});

test('adding a library picture waits until it is here, and says no when it cannot be had', async ({ page }) => {
  const answers = new Map<string, Answer>([
    ['/elements/images/touch/late.png', 1200],
    ['/elements/images/touch/gone.png', 'fail'],
  ]);
  await openSite(page, answers);
  const ready = (src: string) =>
    page.evaluate(async (src) => {
      const started = performance.now();
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const ok = await (window as any).templatePictures.pictureReadyToAdd(src);
      return { ok, ms: performance.now() - started };
    }, src);
  const late = await ready('/elements/images/touch/late.png');
  expect(late.ok).toBe(true);
  expect(late.ms).toBeGreaterThan(1000);
  expect((await ready('/elements/images/touch/gone.png')).ok).toBe(false);
  // The Images tab's small copies and SVG badges ship with the app: nothing to wait for.
  expect((await ready('/elements/image-thumbs/touch/gone.png')).ok).toBe(true);
  expect((await ready('/elements/images/badges/app-store.svg')).ok).toBe(true);
});
