import fs from 'node:fs';
import path from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { test, expect } from '../fixtures/test';
import { readProjects, waitForProject } from '../fixtures/db';
import { Editor } from '../helpers/editor';
import type { ArtboardState } from '../../../src/types/artboard';

/**
 * What describes a frame's screenshot or recording goes with it, on every path
 * that puts one in or takes one away: the design tools read a new one's size
 * and length off the stored file and start a replaced recording untrimmed, a
 * language keeps the trim it set on a recording it does not have of its own,
 * the template fill describes each frame by its new screenshot, the Properties
 * panel's reset hands a language's screenshot back with its size, and a
 * project made for the iPad shows each language's iPad screenshot at its own
 * size. A design tool that waits to read a picture's size writes onto the
 * document as it is when the wait ends, so an edit made meanwhile stays, and
 * writes nothing once another project or that language has gone. What is
 * checked is what the design tools read back, which is what an export draws.
 */

test.use({ actionTimeout: 30_000 });
test.describe.configure({ timeout: 240_000 });

type Element = Record<string, unknown> & { id: string; type: string; deviceType?: string; screenshotSrc?: string };
type Board = { id: string; name?: string; elements: Element[] };

/** Calls one design tool through the page's bridge and returns its parsed answer. */
async function callTool(page: Page, name: string, args: Record<string, unknown>) {
  const response = (await page.evaluate(
    (message) => (window as unknown as { __osg: { mcp: (m: unknown) => Promise<unknown> } }).__osg.mcp(message),
    { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }
  )) as { result?: { content: { text?: string }[]; isError?: boolean } };
  const text = response.result?.content.map((part) => part.text ?? '').join('') ?? '';
  if (response.result?.isError) throw new Error(`${name}: ${text}`);
  return JSON.parse(text);
}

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

const NO_BLOBS = 'Playwright WebKit cannot store a Blob in IndexedDB; web runs this';

/** The editor with no start screen, its design tools ready. */
async function startEditor(page: Page): Promise<void> {
  await page.addInitScript(() => {
    (window as unknown as { __OSG_HEADLESS: boolean }).__OSG_HEADLESS = true;
  });
  await new Editor(page).goto();
  test.skip(!(await canStoreBlobsInIndexedDb(page)), NO_BLOBS);
  await page.waitForFunction(() => (window as unknown as { __osg?: { ready: boolean } }).__osg?.ready === true);
}

async function loadProject(page: Page, boards: unknown[], name: string, id: string): Promise<void> {
  await page.evaluate(
    ({ data, name, id }) =>
      (window as unknown as { __osg: { loadProject: (d: unknown[], n: string, i: string) => Promise<boolean> } }).__osg.loadProject(data, name, id),
    { data: boards, name, id }
  );
}

/** A bundled template's artboards, opened as a project of its own. */
async function openTemplate(page: Page, slug: string, name: string, id: string): Promise<Board[]> {
  const file = path.join(process.cwd(), 'public', 'data', 'projects', `${slug}.json`);
  const boards = (JSON.parse(fs.readFileSync(file, 'utf8')) as { projectData: Board[] }).projectData;
  await loadProject(page, boards, name, id);
  return boards;
}

/** A plain PNG of the given size, drawn in the page, as a data URL. */
function pictureOfSize(page: Page, width: number, height: number, color = '#2f855a'): Promise<string> {
  return page.evaluate(
    ({ width, height, color }) => {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext('2d')!;
      context.fillStyle = color;
      context.fillRect(0, 0, width, height);
      return canvas.toDataURL('image/png');
    },
    { width, height, color }
  );
}

/** A short WebM of the given size, recorded in the page from a canvas, as a data URL. */
function recordingOfSize(page: Page, width: number, height: number): Promise<string> {
  return page.evaluate(
    async ({ width, height }) => {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext('2d')!;
      let frame = 0;
      const draw = () => {
        context.fillStyle = frame++ % 2 ? '#2563eb' : '#f59e0b';
        context.fillRect(0, 0, width, height);
      };
      draw();
      const recorder = new MediaRecorder(canvas.captureStream(10), { mimeType: 'video/webm' });
      const chunks: Blob[] = [];
      recorder.ondataavailable = (event) => chunks.push(event.data);
      const stopped = new Promise((resolve) => (recorder.onstop = resolve));
      recorder.start();
      const timer = setInterval(draw, 50);
      await new Promise((resolve) => setTimeout(resolve, 600));
      clearInterval(timer);
      recorder.stop();
      await stopped;
      const blob = new Blob(chunks, { type: 'video/webm' });
      return new Promise<string>((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.readAsDataURL(blob);
      });
    },
    { width, height }
  );
}

/** One element as the design tools read it back, in the base language or in `locale`. */
async function elementIn(page: Page, artboardId: string, elementId: string, locale?: string): Promise<Element> {
  const board = (await callTool(page, 'get_artboard', { artboardId, ...(locale ? { locale } : {}) })) as Board;
  const found = board.elements.find((el) => el.id === elementId);
  if (!found) throw new Error(`no ${elementId} on ${artboardId}`);
  return found;
}

/** Every element of the open project, as the design tools read it back. */
async function allElements(page: Page): Promise<(Element & { artboardId: string })[]> {
  const out: (Element & { artboardId: string })[] = [];
  for (const { id } of (await callTool(page, 'list_artboards', {})) as { id: string }[]) {
    for (const el of ((await callTool(page, 'get_artboard', { artboardId: id })) as Board).elements) out.push({ ...el, artboardId: id });
  }
  return out;
}

/**
 * A recording's id, size, length, trim and sound. The length is rounded the way
 * upload_recording reports it, so the two compare.
 */
const clipOf = (el: Element) => [
  el.mediaId,
  el.naturalVideoWidth,
  el.naturalVideoHeight,
  typeof el.durationSeconds === 'number' ? Math.round(el.durationSeconds * 100) / 100 : el.durationSeconds,
  el.trimStart,
  el.trimEnd,
  el.keepAudio,
];
const shotOf = (el: Element) => [el.screenshotSrc, el.naturalScreenshotWidth, el.naturalScreenshotHeight];

/** One artboard with a phone playing a 30 second recording, trimmed to 2 to 9 seconds, with sound. */
const CLIP_BOARD = {
  id: 'clip_board',
  name: 'Clip',
  position: { x: 0, y: 0 },
  size: { width: 1206, height: 2622 },
  backgroundColor: '#0f172a',
  zoom: 1,
  elements: [
    {
      id: 'clip',
      type: 'video-device',
      name: 'Recording',
      deviceType: 'iphone-17-pro-max',
      position: { x: 103, y: 400 },
      size: { width: 1000, height: 2100 },
      rotation: 0,
      scale: 1,
      mediaId: 'media_base_clip',
      naturalVideoWidth: 1080,
      naturalVideoHeight: 2400,
      durationSeconds: 30,
      trimStart: 2,
      trimEnd: 9,
      keepAudio: true,
    },
  ],
};
const BASE_CLIP = ['media_base_clip', 1080, 2400, 30, 2, 9, true];

test('a recording put in through the design tools brings its own size and length, and starts untrimmed', async ({ page }) => {
  await startEditor(page);
  await loadProject(page, [CLIP_BOARD], 'Clip', 'proj_clip_details');
  const first = await callTool(page, 'upload_recording', { source: await recordingOfSize(page, 320, 640), name: 'first' });
  const second = await callTool(page, 'upload_recording', { source: await recordingOfSize(page, 240, 480), name: 'second' });
  expect([first.width, first.height, second.width, second.height]).toEqual([320, 640, 240, 480]);

  // The size and length of the recording put in, none of the trim of the one it
  // replaced, and the sound as the layer was set (the tool says so).
  await callTool(page, 'update_element', { artboardId: 'clip_board', elementId: 'clip', mediaId: first.mediaId });
  expect(clipOf(await elementIn(page, 'clip_board', 'clip'))).toEqual([first.mediaId, 320, 640, first.durationSeconds, undefined, undefined, true]);

  await callTool(page, 'update_element', { artboardId: 'clip_board', elementId: 'clip', trimStart: 0.1, trimEnd: 0.4 });
  await callTool(page, 'update_element', { artboardId: 'clip_board', elementId: 'clip', mediaId: second.mediaId });
  expect(clipOf(await elementIn(page, 'clip_board', 'clip'))).toEqual([second.mediaId, 240, 480, second.durationSeconds, undefined, undefined, true]);

  // A trim given with the recording is the one it starts with.
  await callTool(page, 'update_element', { artboardId: 'clip_board', elementId: 'clip', mediaId: first.mediaId, trimStart: 0.2 });
  expect((await elementIn(page, 'clip_board', 'clip')).trimStart).toBe(0.2);
});

test("a language's recording replaced through the design tools takes the new clip's details, and taking back one it never had keeps its own trim", async ({ page }) => {
  await startEditor(page);
  await loadProject(page, [CLIP_BOARD], 'Clip', 'proj_clip_french');
  await callTool(page, 'add_locales', { locales: ['fr-FR'], autoFont: false });
  const first = await callTool(page, 'upload_recording', { source: await recordingOfSize(page, 320, 640), name: 'premier' });
  const second = await callTool(page, 'upload_recording', { source: await recordingOfSize(page, 240, 480), name: 'second' });
  const french = () => elementIn(page, 'clip_board', 'clip', 'fr-FR');
  const english = () => elementIn(page, 'clip_board', 'clip');
  const override = (props: Record<string, unknown>) =>
    callTool(page, 'set_locale_override', { artboardId: 'clip_board', elementId: 'clip', locale: 'fr-FR', ...props });
  const resetRecording = () =>
    callTool(page, 'reset_locale_overrides', { locale: 'fr-FR', scope: 'element', artboardId: 'clip_board', elementId: 'clip', fields: ['mediaId'] });

  // French shows the English recording with a trim and sound of its own.
  await override({ trimStart: 4, trimEnd: 7, keepAudio: false });
  const ownTrim = ['media_base_clip', 1080, 2400, 30, 4, 7, false];
  expect(clipOf(await french())).toEqual(ownTrim);
  // Taking back a recording French never had leaves them, by field and cleared.
  await resetRecording();
  expect(clipOf(await french())).toEqual(ownTrim);
  await override({ mediaId: null });
  expect(clipOf(await french())).toEqual(ownTrim);

  // A recording of its own: its size and length, untrimmed, with the sound French was set to.
  await override({ mediaId: first.mediaId });
  expect(clipOf(await french())).toEqual([first.mediaId, 320, 640, first.durationSeconds, undefined, undefined, false]);
  await override({ trimStart: 0.1, trimEnd: 0.4 });
  await override({ mediaId: second.mediaId });
  expect(clipOf(await french())).toEqual([second.mediaId, 240, 480, second.durationSeconds, undefined, undefined, false]);
  expect(clipOf(await english())).toEqual(BASE_CLIP);

  // Taken back, the recording goes with all it held, and French shows the English one as it is.
  await resetRecording();
  expect(clipOf(await french())).toEqual(BASE_CLIP);
  expect(clipOf(await english())).toEqual(BASE_CLIP);
});

test('a recording uploaded in French for all languages leaves the English clip its own path', async ({ page }) => {
  await startEditor(page);
  // A clip played from a path, the way the design tools put in a demo clip.
  const demo = {
    ...CLIP_BOARD,
    elements: [
      {
        id: 'demo',
        type: 'video',
        name: 'Demo clip',
        position: { x: 103, y: 400 },
        size: { width: 1000, height: 2100 },
        rotation: 0,
        scale: 1,
        videoSrc: '/data/demo-clip.mp4',
        naturalVideoWidth: 1080,
        naturalVideoHeight: 2400,
        durationSeconds: 30,
        trimStart: 2,
        trimEnd: 9,
        keepAudio: true,
        objectFit: 'cover',
      },
    ],
  };
  await loadProject(page, [demo], 'Demo clip', 'proj_clip_path');
  await callTool(page, 'add_locales', { locales: ['fr-FR'], autoFont: false });
  await callTool(page, 'set_locale', { locale: 'fr-FR' });
  await page.getByRole('group', { name: 'What changes made here apply to' }).getByRole('button', { name: 'All languages' }).click();

  const target = page.locator('[data-element-id="demo"]');
  await target.scrollIntoViewIfNeeded();
  const box = (await target.boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  const recording = Buffer.from((await recordingOfSize(page, 320, 640)).split(',')[1], 'base64');
  const chooser = page.waitForEvent('filechooser');
  await page.getByLabel('Properties').getByRole('button', { name: 'Change Recording' }).click();
  await (await chooser).setFiles({ name: 'fr.webm', mimeType: 'video/webm', buffer: recording });

  await expect.poll(async () => (await elementIn(page, 'clip_board', 'demo', 'fr-FR')).mediaId).toMatch(/^media_/);
  const french = await elementIn(page, 'clip_board', 'demo', 'fr-FR');
  expect([french.naturalVideoWidth, french.naturalVideoHeight, french.trimStart, french.trimEnd]).toEqual([320, 640, undefined, undefined]);
  // English plays its own clip, from its path, as it did.
  const english = await elementIn(page, 'clip_board', 'demo');
  expect([english.mediaId, english.videoSrc]).toEqual([undefined, '/data/demo-clip.mp4']);
  expect(clipOf(english).slice(1)).toEqual([1080, 2400, 30, 2, 9, true]);
});

test('a screenshot put in through the design tools is described by its own size', async ({ page }) => {
  await startEditor(page);
  const boards = await openTemplate(page, 'peakready-training', 'Peakready', 'proj_tool_shots');
  const phone = boards[3].elements.find((el) => el.type === 'device')!;
  expect([phone.naturalScreenshotWidth, phone.naturalScreenshotHeight]).toEqual([1206, 2622]);
  const square = await callTool(page, 'upload_asset', { source: await pictureOfSize(page, 1440, 1440), name: 'square' });
  const wide = await pictureOfSize(page, 2000, 1000, '#7c3aed');

  // In the base, from a stored asset and from a data URL.
  await callTool(page, 'update_element', { artboardId: boards[3].id, elementId: phone.id, screenshotSrc: square.ref });
  expect(shotOf(await elementIn(page, boards[3].id, phone.id))).toEqual([square.ref, 1440, 1440]);
  await callTool(page, 'update_element', { artboardId: boards[3].id, elementId: phone.id, screenshotSrc: wide });
  expect(shotOf(await elementIn(page, boards[3].id, phone.id)).slice(1)).toEqual([2000, 1000]);

  // In French, and a new phone added with one.
  await callTool(page, 'add_locales', { locales: ['fr-FR'], autoFont: false });
  const other = boards[4].elements.find((el) => el.type === 'device')!;
  await callTool(page, 'set_locale_override', { artboardId: boards[4].id, elementId: other.id, locale: 'fr-FR', screenshotSrc: square.ref });
  expect(shotOf(await elementIn(page, boards[4].id, other.id, 'fr-FR'))).toEqual([square.ref, 1440, 1440]);
  expect(shotOf(await elementIn(page, boards[4].id, other.id))).toEqual([other.screenshotSrc, 1206, 2622]);
  const added = (await callTool(page, 'add_element', { artboardId: boards[0].id, type: 'device', subType: 'iphone-15-pro', screenshotSrc: square.ref })) as { id: string };
  expect(shotOf(await elementIn(page, boards[0].id, added.id))).toEqual([square.ref, 1440, 1440]);
});

test("a template filled through the design tools describes each frame by its new screenshot, not the sample's", async ({ page }) => {
  await startEditor(page);
  const tall = await callTool(page, 'upload_asset', { source: await pictureOfSize(page, 1179, 2556), name: 'tall' });
  const square = await pictureOfSize(page, 1440, 1440, '#e11d48');

  // The square one goes in as a data URL, which the project stores as an asset of its own.
  // The catalog loads after the editor is ready.
  await expect
    .poll(async () => ((await callTool(page, 'list_templates', {})) as { id: string }[]).some((t) => t.id === 'template_peakready-training'), { timeout: 30_000 })
    .toBe(true);
  await callTool(page, 'create_project_from_template', {
    templateId: 'template_peakready-training',
    name: 'Filled',
    screenshots: [
      { elementId: 'pk-b2-phone-6', src: tall.ref },
      { elementId: 'pk-b4-phone-7', src: square },
    ],
  });
  // The first call after a write waits until the editor has drawn it, and this
  // write opened a whole project: that took 16 seconds once in a long run.
  await expect
    .poll(async () => shotOf(await elementIn(page, 'pk-board-2', 'pk-b2-phone-6')).slice(0, 1), { timeout: 60_000 })
    .toEqual([tall.ref]);
  expect(shotOf(await elementIn(page, 'pk-board-2', 'pk-b2-phone-6'))).toEqual([tall.ref, 1179, 2556]);
  expect(shotOf(await elementIn(page, 'pk-board-4', 'pk-b4-phone-7')).slice(1)).toEqual([1440, 1440]);
  // A frame the call left alone keeps the sample, at the sample's size.
  expect(shotOf(await elementIn(page, 'pk-board-5', 'pk-b5-phone-5'))).toEqual(['/data/projects/peakready-training-screen-balance.png', 1206, 2622]);

  // The same through apply_template, on the project that is open.
  await callTool(page, 'apply_template', { templateId: 'template_peakready-training', screenshots: [{ elementId: 'pk-b5-phone-5', src: tall.ref }] });
  await expect
    .poll(async () => (await allElements(page)).filter((el) => el.screenshotSrc === tall.ref).map(shotOf), { timeout: 60_000 })
    .toEqual([[tall.ref, 1179, 2556]]);
});

test("the Properties panel's reset hands a language's screenshot back with its size", async ({ page }) => {
  await startEditor(page);
  const boards = await openTemplate(page, 'peakready-training', 'Peakready', 'proj_chip_reset');
  const board = boards[3];
  const phone = board.elements.find((el) => el.type === 'device')!;
  const square = await callTool(page, 'upload_asset', { source: await pictureOfSize(page, 1440, 1440), name: 'carre' });
  await callTool(page, 'add_locales', { locales: ['fr-FR'], autoFont: false });
  await callTool(page, 'set_locale_override', { artboardId: board.id, elementId: phone.id, locale: 'fr-FR', screenshotSrc: square.ref });
  await callTool(page, 'set_locale', { locale: 'fr-FR' });
  expect(shotOf(await elementIn(page, board.id, phone.id, 'fr-FR'))).toEqual([square.ref, 1440, 1440]);

  // Selected where the drop tests drop on this phone, clear of the layers over it.
  const target = page.locator(`[data-element-id="${phone.id}"]`);
  await target.scrollIntoViewIfNeeded();
  const box = (await target.boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height * 0.4);
  await page.getByRole('button', { name: /^Reset to / }).click();
  await expect.poll(async () => shotOf(await elementIn(page, board.id, phone.id, 'fr-FR'))).toEqual([phone.screenshotSrc, 1206, 2622]);
  expect(shotOf(await elementIn(page, board.id, phone.id))).toEqual([phone.screenshotSrc, 1206, 2622]);
});

// --- a project made for the iPad -------------------------------------------------

function everyDevice(page: Page): Locator {
  return page.locator('[data-every-device]');
}

async function pngOfSize(page: Page, width: number, height: number): Promise<Buffer> {
  return Buffer.from((await pictureOfSize(page, width, height)).split(',')[1], 'base64');
}

test("a project made for the iPad shows each language's iPad screenshot at its own size", async ({ page }) => {
  await startEditor(page);
  await openTemplate(page, 'budgetly-finance', 'Budgetly', 'proj_ipad_languages');
  const app = new Editor(page);
  await expect(app.artboards.first()).toBeVisible({ timeout: 30_000 });

  // French and German each put in a phone screenshot of their own, 1179 x 2556.
  await callTool(page, 'add_locales', { locales: ['fr-FR', 'de-DE'], autoFont: false });
  const phoneShot = await callTool(page, 'upload_asset', { source: await pictureOfSize(page, 1179, 2556), name: 'phone-fr-de' });
  for (const el of await allElements(page)) {
    if (el.type !== 'device') continue;
    for (const locale of ['fr-FR', 'de-DE']) {
      await callTool(page, 'set_locale_override', { artboardId: el.artboardId, elementId: el.id, locale, screenshotSrc: phoneShot.ref });
    }
  }

  // An iPad screenshot for every language on one artboard, then German's own.
  await page.getByTitle(/^Convert the project to another device format/).click();
  await page.getByRole('menuitem', { name: /^Every device/ }).click();
  await expect(everyDevice(page).getByRole('heading', { name: 'iPad 13-inch', exact: true })).toBeVisible();
  const figures = everyDevice(page).locator('figure');
  const index = await figures.evaluateAll((nodes) =>
    nodes.findIndex((node) => [...node.querySelectorAll('button')].some((button) => /^Add a screenshot from an iPad/.test((button.textContent ?? '').trim())))
  );
  expect(index).toBeGreaterThanOrEqual(0);
  const card = figures.nth(index);
  let chooser = page.waitForEvent('filechooser');
  await card.getByRole('button', { name: /^Add a screenshot from an iPad/ }).first().click();
  await (await chooser).setFiles({ name: 'ipad.png', mimeType: 'image/png', buffer: await pngOfSize(page, 2064, 2752) });
  await expect(card.getByRole('button', { name: /^Change the iPad screenshot/ }).first()).toBeVisible();

  await everyDevice(page).getByRole('combobox', { name: 'Language' }).click();
  await page.getByRole('option', { name: /^Deutsch/ }).click();
  chooser = page.waitForEvent('filechooser');
  await card.getByRole('button', { name: /^Change the iPad screenshot/ }).first().click();
  await (await chooser).setFiles({ name: 'ipad-de.png', mimeType: 'image/png', buffer: await pngOfSize(page, 2048, 2732) });
  await waitForProject(page, (project) =>
    ((project.projectData ?? []) as ArtboardState[]).some((board) =>
      Object.values(board.deviceSets?.['ipad-pro-13']?.screens ?? {}).some((screen) => !!screen?.localized?.['de-DE'])
    )
  );

  await everyDevice(page).getByRole('button', { name: 'Make an iPad 13-inch project' }).click();
  await expect(everyDevice(page)).toBeHidden({ timeout: 30_000 });
  await expect(app.canvasSizeButton).toHaveAttribute('title', /2064 × 2752/);

  // The frame that got the iPad screenshot, in the project made from the set.
  const shownIpad = (await allElements(page)).filter((el) => el.type === 'device' && el.naturalScreenshotWidth === 2064);
  expect(shownIpad, 'one frame shows the iPad screenshot').toHaveLength(1);
  const [frame] = shownIpad;
  const board = frame.artboardId;
  expect(frame.deviceType).toBe('ipad-pro-13');
  // French has no iPad screenshot of its own: the one for every language, at its size.
  expect(shotOf(await elementIn(page, board, frame.id, 'fr-FR'))).toEqual([frame.screenshotSrc, 2064, 2752]);
  // German shows its own, at its own size.
  const german = await elementIn(page, board, frame.id, 'de-DE');
  expect(german.screenshotSrc).not.toBe(frame.screenshotSrc);
  expect(german.screenshotSrc).not.toBe(phoneShot.ref);
  expect(shotOf(german).slice(1)).toEqual([2048, 2732]);
});

// --- a design tool that waits on a picture ---------------------------------------

/** pk-board-4 of the peakready template: a headline over a phone. */
const WAIT_BOARD = 'pk-board-4';
const WAIT_HEADLINE = 'pk-b4-headline-sample-5';
const WAIT_PHONE = 'pk-b4-phone-7';
const EDITED = 'Edited while the picture loaded';

/**
 * Holds every load of `url`, a path on this site, until release(), then answers
 * it with `png`: a screenshot on a slow connection, so an edit can be made
 * while a design tool waits to read its size. That read gives up after five
 * seconds, so whatever is done in the wait has to be quicker.
 */
async function holdPicture(page: Page, url: string, png: Buffer) {
  let release!: () => void;
  const released = new Promise<void>((resolve) => (release = resolve));
  let asked!: () => void;
  const requested = new Promise<void>((resolve) => (asked = resolve));
  await page.route(`**${url}`, async (route) => {
    asked();
    await released;
    await route.fulfill({ status: 200, contentType: 'image/png', body: png });
  });
  return { requested, release };
}

/** The template opened, with its headline selected so the Properties panel shows its copy. */
async function openWithHeadlineSelected(page: Page, id: string): Promise<void> {
  await startEditor(page);
  await openTemplate(page, 'peakready-training', 'Peakready', id);
  const headline = page.locator(`[data-element-id="${WAIT_HEADLINE}"]`);
  await headline.scrollIntoViewIfNeeded();
  const box = (await headline.boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(page.locator('#textContent')).toHaveValue(/^All your data stays/);
}

/** New copy for the selected headline, typed into the Properties panel and committed on blur. */
async function typeHeadline(page: Page, text: string): Promise<void> {
  const field = page.locator('#textContent');
  await field.fill(text);
  await field.blur();
  await expect(page.locator(`[data-element-id="${WAIT_HEADLINE}"]`)).toContainText(text);
}

const headlineCopy = async (page: Page) => (await elementIn(page, WAIT_BOARD, WAIT_HEADLINE)).content;

test('update_element waiting on a screenshot keeps the headline typed meanwhile, in the design and in undo', async ({ page }) => {
  await openWithHeadlineSelected(page, 'proj_wait_update');
  const sample = await elementIn(page, WAIT_BOARD, WAIT_PHONE);
  const held = await holdPicture(page, '/e2e-held/update.png', await pngOfSize(page, 1440, 1440));

  const call = callTool(page, 'update_element', { artboardId: WAIT_BOARD, elementId: WAIT_PHONE, screenshotSrc: '/e2e-held/update.png' });
  await held.requested;
  await typeHeadline(page, EDITED);
  held.release();
  await call;

  expect(shotOf(await elementIn(page, WAIT_BOARD, WAIT_PHONE))).toEqual(['/e2e-held/update.png', 1440, 1440]);
  expect(await headlineCopy(page)).toBe(EDITED);
  // The tool's change is the last step, and the edit made under it is still in
  // undo: one undo takes back the screenshot alone.
  await new Editor(page).undoButton.click();
  await expect.poll(async () => shotOf(await elementIn(page, WAIT_BOARD, WAIT_PHONE))).toEqual(shotOf(sample));
  expect(await headlineCopy(page)).toBe(EDITED);
});

test('add_element and add_elements waiting on a screenshot keep the headline typed meanwhile', async ({ page }) => {
  await openWithHeadlineSelected(page, 'proj_wait_add');
  const png = await pngOfSize(page, 1440, 1440);

  const one = await holdPicture(page, '/e2e-held/add.png', png);
  const added = callTool(page, 'add_element', { artboardId: WAIT_BOARD, type: 'device', subType: 'iphone-15-pro', screenshotSrc: '/e2e-held/add.png' });
  await one.requested;
  await typeHeadline(page, `${EDITED}, once`);
  one.release();
  const { id } = (await added) as { id: string };
  expect(shotOf(await elementIn(page, WAIT_BOARD, id))).toEqual(['/e2e-held/add.png', 1440, 1440]);
  expect(await headlineCopy(page)).toBe(`${EDITED}, once`);

  const batch = await holdPicture(page, '/e2e-held/batch.png', png);
  const both = callTool(page, 'add_elements', {
    artboardId: WAIT_BOARD,
    elements: [
      { type: 'device', subType: 'iphone-15-pro', screenshotSrc: '/e2e-held/batch.png' },
      { type: 'text', content: 'Added with it' },
    ],
  });
  await batch.requested;
  await typeHeadline(page, `${EDITED}, twice`);
  batch.release();
  const { ids } = (await both) as { ids: string[] };
  expect(shotOf(await elementIn(page, WAIT_BOARD, ids[0]))).toEqual(['/e2e-held/batch.png', 1440, 1440]);
  expect((await elementIn(page, WAIT_BOARD, ids[1])).content).toBe('Added with it');
  expect(await headlineCopy(page)).toBe(`${EDITED}, twice`);
});

test("set_locale_override waiting on a language's screenshot keeps the headline typed meanwhile", async ({ page }) => {
  await openWithHeadlineSelected(page, 'proj_wait_override');
  await callTool(page, 'add_locales', { locales: ['fr-FR'], autoFont: false });
  const held = await holdPicture(page, '/e2e-held/french.png', await pngOfSize(page, 1440, 1440));

  const call = callTool(page, 'set_locale_override', { artboardId: WAIT_BOARD, elementId: WAIT_PHONE, locale: 'fr-FR', screenshotSrc: '/e2e-held/french.png' });
  await held.requested;
  await typeHeadline(page, EDITED);
  held.release();
  await call;

  expect(shotOf(await elementIn(page, WAIT_BOARD, WAIT_PHONE, 'fr-FR'))).toEqual(['/e2e-held/french.png', 1440, 1440]);
  expect(await headlineCopy(page)).toBe(EDITED);
});

test('set_locale_override writes nothing when its language is removed while it waits on the screenshot', async ({ page }) => {
  await openWithHeadlineSelected(page, 'proj_wait_language');
  await callTool(page, 'add_locales', { locales: ['fr-FR'], autoFont: false });
  // The manager is opened and French unticked first: saving it is the one
  // step left for the wait.
  await page.locator('button[title^="Showing "]').first().click();
  await page.getByRole('menuitem', { name: 'Manage languages' }).click();
  const manager = page.getByRole('dialog').filter({ hasText: 'Languages' });
  await expect(manager).toBeVisible({ timeout: 15_000 });
  await manager.locator('#locale-fr-FR').click();
  const held = await holdPicture(page, '/e2e-held/removed.png', await pngOfSize(page, 1440, 1440));

  const call = callTool(page, 'set_locale_override', { artboardId: WAIT_BOARD, elementId: WAIT_PHONE, locale: 'fr-FR', screenshotSrc: '/e2e-held/removed.png' });
  await held.requested;
  await manager.getByRole('button', { name: /^(Add \d+ languages?|Save languages)$/ }).click();
  await expect(manager).toBeHidden({ timeout: 20_000 });
  held.release();
  await expect(call).rejects.toThrow(/was removed from the project while this call ran, so nothing was changed/);

  // French stays removed, and no board holds the screenshot under any language.
  const state = (await callTool(page, 'list_locales', {})) as { locales: { code: string }[] };
  expect(state.locales.map((entry) => entry.code)).not.toContain('fr-FR');
  expect(JSON.stringify(await callTool(page, 'get_artboard', { artboardId: WAIT_BOARD }))).not.toContain('e2e-held');
});

test('a design tool waiting on a screenshot writes nothing once another project is on the canvas', async ({ page }) => {
  await openWithHeadlineSelected(page, 'proj_wait_first');
  const held = await holdPicture(page, '/e2e-held/switched.png', await pngOfSize(page, 1440, 1440));

  const call = callTool(page, 'update_element', { artboardId: WAIT_BOARD, elementId: WAIT_PHONE, screenshotSrc: '/e2e-held/switched.png' });
  await held.requested;
  // The same template again, as another project: the same board and element
  // ids, so a write that went to the wrong project would land.
  await openTemplate(page, 'peakready-training', 'Peakready again', 'proj_wait_second');
  held.release();
  await expect(call).rejects.toThrow(/Another project was opened while this call ran, so nothing was changed/);

  expect(JSON.stringify(await allElements(page))).not.toContain('e2e-held');
  const first = (await readProjects(page)).find((project) => project.id === 'proj_wait_first');
  expect(first, 'the first project was saved').toBeTruthy();
  expect(JSON.stringify(first!.projectData)).not.toContain('e2e-held');
});
