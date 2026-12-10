import fs from 'node:fs';
import path from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { test, expect } from '../fixtures/test';
import { Editor } from '../helpers/editor';

test.use({ actionTimeout: 30_000 });
test.describe.configure({ timeout: 180_000 });

type Element = {
  id: string;
  type: string;
  name?: string;
  deviceType?: string;
  screenshotSrc?: string;
  imageSrc?: string;
  mediaId?: string;
  keepAudio?: boolean;
  spanArtboards?: boolean;
  durationSeconds?: number;
  size?: { width: number; height: number };
};
type Board = { id: string; name: string; elements: Element[] };

/**
 * A real font file for a test to import: the Noto Sans that Next carries for
 * its social images. The suite runs offline and the repo keeps no font files.
 */
const NOTO_SANS_FILE = path.resolve('node_modules/next/dist/compiled/@vercel/og/noto-sans-v27-latin-regular.ttf');
const PEAKREADY_FILE = path.join(process.cwd(), 'public', 'data', 'projects', 'peakready-training.json');

/**
 * A file to drop: bytes from the test, or something made in the page. A
 * `recording` is a WebM video, and `voice` a WebM with Opus sound and no
 * picture, both from the browser's own MediaRecorder, which writes no length
 * into the file. A recording flickers for 0.6 seconds, or shows `colors` in
 * turn for `seconds`, an equal part each, with a tone under it for `sound`.
 */
type DropFile = {
  name: string;
  type: string;
  base64?: string;
  picture?: { width: number; height: number };
  recording?: { width: number; height: number; seconds?: number; colors?: string[]; sound?: boolean };
  voice?: { seconds: number };
};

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

function callTool<T>(page: Page, name: string, args: Record<string, unknown>): Promise<T> {
  return page
    .evaluate(
      (message) => (window as unknown as { __osg: { mcp: (m: unknown) => Promise<unknown> } }).__osg.mcp(message),
      { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }
    )
    .then((response) => {
      const text = (response as { result?: { content: { text?: string }[] } }).result?.content.map((part) => part.text ?? '').join('') ?? '';
      try {
        return JSON.parse(text) as T;
      } catch {
        return text as unknown as T;
      }
    });
}

const getBoard = (page: Page, artboardId: string) => callTool<Board>(page, 'get_artboard', { artboardId });

/** A short 16-bit mono WAV tone, so the test needs no fixture file on disk. */
function wavTone(seconds: number, sampleRate = 8000): Buffer {
  const frames = Math.round(seconds * sampleRate);
  const buffer = Buffer.alloc(44 + frames * 2);
  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + frames * 2, 4);
  buffer.write('WAVE', 8);
  buffer.write('fmt ', 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(frames * 2, 40);
  for (let i = 0; i < frames; i++) {
    buffer.writeInt16LE(Math.round(Math.sin((2 * Math.PI * 440 * i) / sampleRate) * 8000), 44 + i * 2);
  }
  return buffer;
}

/**
 * Drags files from "the desktop" over the middle of the first element the
 * locator finds and lets go: dragenter, dragover, then drop, as a browser
 * sends them.
 */
async function dropFiles(target: Locator, files: DropFile[]) {
  await target.first().evaluate(
    async (target, { files }) => {
      const transfer = new DataTransfer();
      for (const spec of files) {
        let blob: Blob;
        if (spec.base64) {
          blob = new Blob([Uint8Array.from(atob(spec.base64), (c) => c.charCodeAt(0))], { type: spec.type });
        } else if (spec.picture) {
          const canvas = document.createElement('canvas');
          canvas.width = spec.picture.width;
          canvas.height = spec.picture.height;
          canvas.getContext('2d')!.fillRect(0, 0, spec.picture.width, spec.picture.height);
          blob = await new Promise<Blob>((resolve) => canvas.toBlob((b) => resolve(b!), 'image/png'));
        } else if (spec.recording) {
          const { width, height, seconds = 0.6, colors, sound } = spec.recording;
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const context = canvas.getContext('2d')!;
          let frame = 0;
          let started = performance.now();
          const draw = () => {
            const part = Math.floor((performance.now() - started) / 1000 / (seconds / (colors?.length ?? 1)));
            context.fillStyle = colors ? colors[Math.min(colors.length - 1, part)] : frame++ % 2 ? '#2563eb' : '#f59e0b';
            context.fillRect(0, 0, width, height);
          };
          draw();
          const tracks: MediaStreamTrack[] = canvas.captureStream(colors ? 30 : 10).getVideoTracks();
          let audio: AudioContext | null = null;
          if (sound) {
            audio = new AudioContext();
            await audio.resume();
            const tone = audio.createOscillator();
            const output = audio.createMediaStreamDestination();
            tone.connect(output);
            tone.start();
            // A fresh headless browser's first audio clock takes a moment to
            // start. Recorded before it does, the file had no sound in it.
            while (audio.currentTime < 0.3) await new Promise((resolve) => setTimeout(resolve, 50));
            tracks.push(...output.stream.getAudioTracks());
          }
          const recorder = new MediaRecorder(new MediaStream(tracks), {
            mimeType: sound ? 'video/webm;codecs=vp8,opus' : 'video/webm',
          });
          const chunks: Blob[] = [];
          recorder.ondataavailable = (event) => chunks.push(event.data);
          const stopped = new Promise((resolve) => (recorder.onstop = resolve));
          started = performance.now();
          // In slices, as a recording app saves one.
          recorder.start(100);
          const timer = setInterval(draw, colors ? 33 : 50);
          await new Promise((resolve) => setTimeout(resolve, seconds * 1000));
          clearInterval(timer);
          recorder.stop();
          await stopped;
          await audio?.close();
          blob = new Blob(chunks, { type: 'video/webm' });
        } else if (spec.voice) {
          // A tone through the browser's Opus encoder: sound, and no picture.
          const context = new AudioContext();
          await context.resume();
          const tone = context.createOscillator();
          const output = context.createMediaStreamDestination();
          tone.connect(output);
          tone.start();
          const recorder = new MediaRecorder(output.stream, { mimeType: 'audio/webm;codecs=opus' });
          const chunks: Blob[] = [];
          recorder.ondataavailable = (event) => chunks.push(event.data);
          const stopped = new Promise((resolve) => (recorder.onstop = resolve));
          // A fresh headless browser's first audio clock takes a moment to
          // start. Recorded before it does, the file had no sound in it.
          while (context.currentTime < 0.3) await new Promise((resolve) => setTimeout(resolve, 50));
          // In slices, as a recording app saves one. The file then does not
          // say how long it is, the case the duration probe has to settle.
          recorder.start(100);
          await new Promise((resolve) => setTimeout(resolve, spec.voice!.seconds * 1000));
          recorder.stop();
          await stopped;
          tone.stop();
          await context.close();
          blob = new Blob(chunks, { type: 'audio/webm' });
        } else {
          blob = new Blob(['not a picture'], { type: spec.type });
        }
        transfer.items.add(new File([blob], spec.name, { type: spec.type }));
      }
      const box = target.getBoundingClientRect();
      const init = {
        dataTransfer: transfer,
        clientX: box.left + box.width / 2,
        clientY: box.top + box.height / 2,
        bubbles: true,
        cancelable: true,
      };
      target.dispatchEvent(new DragEvent('dragenter', init));
      target.dispatchEvent(new DragEvent('dragover', init));
      target.dispatchEvent(new DragEvent('drop', init));
    },
    { files }
  );
}

const peakreadyBoards = () => (JSON.parse(fs.readFileSync(PEAKREADY_FILE, 'utf8')) as { projectData: Board[] }).projectData;

/** A project file as Export project writes one, of Peakready's artboards, after `change` if one is given. */
function peakreadyExport(name: string, change?: (boards: Board[]) => void): DropFile {
  const boards = peakreadyBoards();
  change?.(boards);
  const exported = { id: 'proj_from_disk', name, timestamp: new Date().toISOString(), projectData: boards };
  return { name: `${name}.json`, type: 'application/json', base64: Buffer.from(JSON.stringify(exported)).toString('base64') };
}

/** The ids of the projects stored in this browser, the ones Recent projects lists. */
function storedProjectIds(page: Page): Promise<string[]> {
  return page.evaluate(
    () =>
      new Promise<string[]>((resolve, reject) => {
        const open = indexedDB.open('ProjectDatabase');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const read = db.transaction('projects').objectStore('projects').getAllKeys();
          read.onsuccess = () => {
            resolve(read.result.map(String));
            db.close();
          };
          read.onerror = () => reject(read.error);
        };
      })
  );
}

/** The metadata a simulator writes beside its screenshots: JSON, and no project. */
const SIMULATOR_METADATA: DropFile = {
  name: 'metadata.json',
  type: 'application/json',
  base64: Buffer.from(JSON.stringify({ images: [{ filename: 'home.png', idiom: 'iphone' }] })).toString('base64'),
};

/** `boards` on the canvas, as the project `name` stored under `projectId`. */
async function openProject(page: Page, boards: { id: string }[], name: string, projectId: string): Promise<void> {
  await page.addInitScript(() => {
    (window as unknown as { __OSG_HEADLESS: boolean }).__OSG_HEADLESS = true;
  });
  const editor = new Editor(page);
  await editor.goto();
  test.skip(!(await canStoreBlobsInIndexedDb(page)), 'Playwright WebKit cannot store a Blob in IndexedDB; web runs this');
  await page.waitForFunction(() => (window as unknown as { __osg?: { ready: boolean } }).__osg?.ready === true);
  await page.evaluate(
    ({ data, name, id }) =>
      (window as unknown as { __osg: { loadProject: (d: unknown[], n: string, i: string) => Promise<boolean> } }).__osg.loadProject(
        data,
        name,
        id
      ),
    { data: boards, name, id: projectId }
  );
  await expect(page.locator(`[data-artboard-dom-id="${boards[0].id}"]`)).toBeVisible();
}

/** Peakready on the canvas: a phone on artboards 2, 4, 5 and 6, and two watches on artboard 3. */
async function openPeakready(page: Page, projectId: string): Promise<Board[]> {
  const boards = peakreadyBoards();
  await openProject(page, boards, 'Peakready', projectId);
  return boards;
}

// The left palette: in the editor, off the canvas.
const OFF_CANVAS = '[data-sidebar="content"]';

test('files dropped off the canvas go to the selected artboard, in one undo step', async ({ page }) => {
  const boards = await openPeakready(page, 'proj_editor_drop');
  const phoneOf = (index: number) => boards[index].elements.find((el) => el.type === 'device' && el.deviceType !== 'apple-watch')!.id;
  // Artboard 4 selected. Artboard 2's phone comes first in reading order.
  await callTool(page, 'set_active_artboard', { artboardId: boards[3].id });
  const before = await getBoard(page, boards[3].id);

  await dropFiles(page.locator(OFF_CANVAS), [
    { name: 'home.png', type: 'image/png', picture: { width: 1206, height: 2622 } },
    {
      name: 'badge.svg',
      type: 'image/svg+xml',
      base64: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="120" height="80"><rect width="120" height="80" fill="#16a34a"/></svg>').toString('base64'),
    },
    { name: 'walkthrough.webm', type: 'video/webm', recording: { width: 360, height: 640 } },
    { name: 'tap-click.wav', type: 'audio/wav', base64: wavTone(1).toString('base64') },
    { name: 'Brand Sans.ttf', type: 'font/ttf', base64: fs.readFileSync(NOTO_SANS_FILE).toString('base64') },
    { name: 'notes.pdf', type: 'application/pdf' },
  ]);

  // One toast says all of it.
  const toast = page.locator('li[role="status"]').filter({ hasText: 'Screenshots placed' }).first();
  await expect(toast).toBeVisible({ timeout: 30_000 });
  await expect(toast).toContainText(`1 in device frames, 1 image, 1 video and 1 sound added to "${boards[3].name}".`);
  await expect(toast).toContainText('Brand Sans is in the font list.');
  await expect(toast).toContainText('notes.pdf is not a picture, video, sound, font or project file.');

  // The screenshot went into the selected artboard's phone, not artboard 2's.
  const after = await getBoard(page, boards[3].id);
  expect(after.elements.find((el) => el.id === phoneOf(3))?.screenshotSrc).toMatch(/^asset:/);
  expect((await getBoard(page, boards[1].id)).elements.find((el) => el.id === phoneOf(1))?.screenshotSrc).toMatch(/^\/data\/projects\//);

  // The SVG, the video and the sound are layers on that artboard.
  const added = after.elements.filter((el) => !before.elements.some((old) => old.id === el.id));
  expect(added.map((el) => el.type)).toEqual(['image', 'video', 'audio']);
  const [image, video, sound] = added;
  expect(image.imageSrc).toMatch(/^asset:/);
  expect(image.spanArtboards).toBe(true);
  expect(video.mediaId).toBeTruthy();
  expect(video.name).toBe('walkthrough');
  expect(video.keepAudio).toBe(true);
  expect(video.spanArtboards).toBe(true);
  // The recording's own shape, and its length, read off the end of the file.
  expect(Math.abs(video.size!.width / video.size!.height - 360 / 640)).toBeLessThan(0.01);
  expect(video.durationSeconds).toBeGreaterThan(0.3);
  expect(sound.mediaId).toBeTruthy();
  expect(sound.name).toBe('tap-click');
  expect(sound.spanArtboards).toBeUndefined();

  // The font is in the font list.
  const fonts = await page.evaluate(
    () =>
      new Promise<string[]>((resolve, reject) => {
        const open = indexedDB.open('ProjectDatabase');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const read = db.transaction('fonts').objectStore('fonts').getAll();
          read.onsuccess = () => {
            resolve((read.result as { family: string }[]).map((row) => row.family));
            db.close();
          };
          read.onerror = () => reject(read.error);
        };
      })
  );
  expect(fonts).toContain('Brand Sans');

  // One drop, one undo step.
  await new Editor(page).undoButton.first().click();
  await expect
    .poll(async () => (await getBoard(page, boards[3].id)).elements.map((el) => el.id).join())
    .toBe(before.elements.map((el) => el.id).join());
  expect((await getBoard(page, boards[3].id)).elements.find((el) => el.id === phoneOf(3))?.screenshotSrc).toMatch(/^\/data\/projects\//);
});

test('a project file dropped on the editor opens as a new project, and the toast names the rest', async ({ page }) => {
  await openPeakready(page, 'proj_editor_drop_project');

  await dropFiles(page.locator(OFF_CANVAS), [
    peakreadyExport('Dropped Peakready'),
    { name: 'home.png', type: 'image/png', picture: { width: 1206, height: 2622 } },
    { name: 'notes.pdf', type: 'application/pdf' },
  ]);

  // The picture can go in with a second drop. The PDF never can, so the
  // toast does not say to drop it again.
  const toast = page.locator('li[role="status"]').filter({ hasText: 'Project imported' }).first();
  await expect(toast).toBeVisible({ timeout: 60_000 });
  await expect(toast).toContainText(
    '"Dropped Peakready" is open. home.png was not added. Drop it again to add it. ' +
      'notes.pdf is not a picture, video, sound, font or project file.'
  );
  await expect.poll(() => new URL(page.url()).searchParams.get('projectId')).toMatch(/^imported_/);
});

test('a .json that is not a project stops nothing: the screenshot dropped with it goes in', async ({ page }) => {
  const boards = await openPeakready(page, 'proj_editor_drop_metadata');
  const phone = boards[3].elements.find((el) => el.type === 'device' && el.deviceType !== 'apple-watch')!.id;
  await callTool(page, 'set_active_artboard', { artboardId: boards[3].id });
  const projectId = new URL(page.url()).searchParams.get('projectId');

  await dropFiles(page.locator(OFF_CANVAS), [
    { name: 'home.png', type: 'image/png', picture: { width: 1206, height: 2622 } },
    SIMULATOR_METADATA,
  ]);

  const toast = page.locator('li[role="status"]').filter({ hasText: 'Screenshots placed' }).first();
  await expect(toast).toBeVisible({ timeout: 30_000 });
  await expect(toast).toContainText('1 in device frames. metadata.json is not a picture, video, sound, font or project file.');
  expect((await getBoard(page, boards[3].id)).elements.find((el) => el.id === phone)?.screenshotSrc).toMatch(/^asset:/);
  // Still the same project: nothing was imported.
  expect(new URL(page.url()).searchParams.get('projectId')).toBe(projectId);
});

test('a project file dropped on the Quick Start drop zone opens', async ({ page }) => {
  const editor = new Editor(page);
  await editor.goto();
  test.skip(!(await canStoreBlobsInIndexedDb(page)), 'Playwright WebKit cannot store a Blob in IndexedDB; web runs this');
  // A fresh browser has no projects, so the editor starts on the start dialog.
  await editor.startDialog.getByRole('button', { name: /Drop your screenshots/i }).click();
  const dialog = page.getByRole('dialog').filter({ hasText: 'Start from your screenshots' });
  const zone = dialog.getByText('Drop your screenshots here', { exact: true });
  await expect(zone).toBeVisible();
  const boards = (JSON.parse(fs.readFileSync(PEAKREADY_FILE, 'utf8')) as { projectData: Board[] }).projectData;

  // On the dashed zone itself, which takes screenshots and used to swallow
  // a project file without a word.
  await dropFiles(zone, [peakreadyExport('Dropped Peakready')]);

  await expect(page.locator('li[role="status"]').filter({ hasText: 'Project imported' }).first()).toBeVisible({ timeout: 60_000 });
  await expect(dialog).toHaveCount(0);
  await expect(page.locator(`[data-artboard-dom-id="${boards[0].id}"]`)).toBeVisible();
});

test('a .json that is not a project, dropped on the Quick Start zone, leaves the screenshot in', async ({ page }) => {
  const editor = new Editor(page);
  await editor.goto();
  test.skip(!(await canStoreBlobsInIndexedDb(page)), 'Playwright WebKit cannot store a Blob in IndexedDB; web runs this');
  await editor.startDialog.getByRole('button', { name: /Drop your screenshots/i }).click();
  const dialog = page.getByRole('dialog').filter({ hasText: 'Start from your screenshots' });
  const zone = dialog.getByText('Drop your screenshots here', { exact: true });
  await expect(zone).toBeVisible();

  await dropFiles(zone, [{ name: 'home.png', type: 'image/png', picture: { width: 1206, height: 2622 } }, SIMULATOR_METADATA]);

  const toast = page.locator('li[role="status"]').filter({ hasText: 'metadata.json could not be imported' }).first();
  await expect(toast).toBeVisible({ timeout: 30_000 });
  await expect(toast).toContainText('This file is missing its artboard data.');
  // The screenshot is in the set, and the designs show it.
  await expect(dialog.getByText('Your screenshots, in these designs')).toBeVisible({ timeout: 30_000 });
});

test('a project file with a damaged artboard keeps nothing of itself, and the screenshot dropped with it goes in', async ({ page }) => {
  const boards = await openPeakready(page, 'proj_editor_drop_damaged');
  const phone = boards[3].elements.find((el) => el.type === 'device' && el.deviceType !== 'apple-watch')!.id;
  await callTool(page, 'set_active_artboard', { artboardId: boards[3].id });
  const projectId = new URL(page.url()).searchParams.get('projectId');
  // An export with one artboard's list of layers cut out. The open stopped at
  // it after the import had stored the project, which then sat in Recent
  // projects and would not open from there either, and the screenshot was
  // left out of the drop.
  const damaged = peakreadyExport('Damaged Peakready', (data) => {
    delete (data[2] as Partial<Board>).elements;
  });

  await dropFiles(page.locator(OFF_CANVAS), [damaged, { name: 'home.png', type: 'image/png', picture: { width: 1206, height: 2622 } }]);

  const toast = page.locator('li[role="status"]').filter({ hasText: 'Screenshots placed' }).first();
  await expect(toast).toBeVisible({ timeout: 30_000 });
  await expect(toast).toContainText('1 in device frames. Damaged Peakready.json could not be read.');
  expect((await getBoard(page, boards[3].id)).elements.find((el) => el.id === phone)?.screenshotSrc).toMatch(/^asset:/);
  expect(new URL(page.url()).searchParams.get('projectId')).toBe(projectId);
  expect((await storedProjectIds(page)).filter((id) => id.startsWith('imported_'))).toEqual([]);

  // Dropped on its own, the toast says what is wrong with it.
  await dropFiles(page.locator(OFF_CANVAS), [damaged]);
  const alone = page
    .locator('li[role="status"]')
    .filter({ hasText: `The artboard "${boards[2].name}" in this file is damaged.` })
    .first();
  await expect(alone).toBeVisible({ timeout: 30_000 });
  await expect(alone).toContainText('Damaged Peakready.json could not be read');
  await expect(alone).toContainText('Export the project again, then import the new file.');
  expect((await storedProjectIds(page)).filter((id) => id.startsWith('imported_'))).toEqual([]);
});

test('a project file that stops part way through opening keeps nothing of itself, and the rest goes in', async ({ page }) => {
  const boards = await openPeakready(page, 'proj_editor_drop_unopenable');
  const phone = boards[3].elements.find((el) => el.type === 'device' && el.deviceType !== 'apple-watch')!.id;
  await callTool(page, 'set_active_artboard', { artboardId: boards[3].id });
  const projectId = new URL(page.url()).searchParams.get('projectId');
  const stopped: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error' && message.text().startsWith('Error loading project data:')) stopped.push(message.text());
  });
  // Every artboard can be read, so the file passes the checks, but its list
  // of languages is no list, and the open stops on it.
  const broken = peakreadyExport('Broken Peakready', (data) => {
    (data[0] as Board & { localization?: unknown }).localization = { baseLocale: 'en-US', locales: 5 };
  });

  await dropFiles(page.locator(OFF_CANVAS), [broken, { name: 'home.png', type: 'image/png', picture: { width: 1206, height: 2622 } }]);

  const toast = page.locator('li[role="status"]').filter({ hasText: 'Screenshots placed' }).first();
  await expect(toast).toBeVisible({ timeout: 30_000 });
  await expect(toast).toContainText('1 in device frames. Broken Peakready.json could not be read.');
  // It reached the open, which is what stopped it.
  expect(stopped).toHaveLength(1);
  expect((await getBoard(page, boards[3].id)).elements.find((el) => el.id === phone)?.screenshotSrc).toMatch(/^asset:/);
  expect(new URL(page.url()).searchParams.get('projectId')).toBe(projectId);
  expect((await storedProjectIds(page)).filter((id) => id.startsWith('imported_'))).toEqual([]);
});

test('a recording that does not say how long it runs keeps its length, and its export moves', async ({ page }) => {
  // Every frame the export hands the encoder leaves behind the colour at its
  // middle, read off the canvas the frame is made from (video-export.spec
  // reads its frames the same way).
  await page.addInitScript(() => {
    const Native = window.VideoFrame;
    if (typeof Native !== 'function') return;
    const frames: { timestamp: number; rgb: number[] }[] = [];
    (window as unknown as { __framePixels: typeof frames }).__framePixels = frames;
    window.VideoFrame = new Proxy(Native, {
      construct(target, args, newTarget) {
        const [source, init] = args as [unknown, { timestamp?: number } | undefined];
        const context = source instanceof HTMLCanvasElement ? source.getContext('2d') : null;
        if (context) {
          const { width, height } = context.canvas;
          frames.push({
            timestamp: init?.timestamp ?? 0,
            rgb: Array.from(context.getImageData(Math.floor(width / 2), Math.floor(height / 2), 1, 1).data.slice(0, 3)),
          });
        }
        return Reflect.construct(target, args, newTarget);
      },
    });
  });
  const clip = {
    id: 'artboard_clip',
    name: 'Clip',
    size: { width: 886, height: 1920 },
    backgroundColor: '#ffffff',
    zoom: 1,
    position: { x: 50, y: 50 },
    elements: [],
  };
  await openProject(page, [clip], 'Clip', 'proj_editor_drop_clip');
  test.skip(
    !(await page.evaluate(() => typeof VideoEncoder === 'function')),
    'This engine has no WebCodecs encoder, so it cannot export a video at all.'
  );

  // Two seconds of red, green and blue footage with sound, from the
  // browser's own recorder, which writes no length into the file.
  await dropFiles(page.locator(OFF_CANVAS), [
    {
      name: 'screen-recording.webm',
      type: 'video/webm',
      recording: { width: 443, height: 960, seconds: 2, colors: ['#ff0000', '#00ff00', '#0000ff'], sound: true },
    },
  ]);
  await expect(page.locator('li[role="status"]').filter({ hasText: '1 video added' }).first()).toBeVisible({ timeout: 30_000 });
  const video = (await getBoard(page, clip.id)).elements.find((el) => el.type === 'video')!;
  // Taken as 0, the timeline showed a 0.1 second clip.
  expect(video.durationSeconds).toBeGreaterThan(1.6);
  expect(video.durationSeconds).toBeLessThan(2.6);

  const editor = new Editor(page);
  await editor.chooseFromMenu(editor.exportButton, /App preview video/i);
  const dialog = page.getByRole('dialog').filter({ hasText: 'Export App Preview Video' });
  // As long as the recording, in whole seconds. With no length it was 15.
  const seconds = Math.ceil(video.durationSeconds!);
  await expect(dialog.getByLabel('Duration (s)')).toHaveValue(String(seconds));
  await dialog.getByRole('button', { name: 'Export Store-Ready With Text' }).click();
  await expect(page.getByText('Video exported', { exact: true }).first()).toBeVisible({ timeout: 120_000 });

  const frames = await page.evaluate(
    () => (window as unknown as { __framePixels: { timestamp: number; rgb: number[] }[] }).__framePixels
  );
  expect(frames).toHaveLength(30 * seconds);
  const names = ['red', 'green', 'blue'];
  const colours = [...frames]
    .sort((a, b) => a.timestamp - b.timestamp)
    .map(({ rgb }) => {
      const top = Math.max(...rgb);
      // One channel well above the other two, or the colour itself.
      return rgb.filter((value) => value > top - 80).length === 1 ? names[rgb.indexOf(top)] : `rgb(${rgb.join(', ')})`;
    });
  // The footage plays, its last picture held to the end. Every frame was
  // red, the first picture, when the export took the length as 0.
  expect(colours.filter((colour, index) => colour !== colours[index - 1])).toEqual(names);
});

test('a .webm with sound and no picture goes in as a sound, not a blank video', async ({ page }) => {
  const boards = await openPeakready(page, 'proj_editor_drop_voice');
  await callTool(page, 'set_active_artboard', { artboardId: boards[3].id });
  const before = await getBoard(page, boards[3].id);

  // Typed the way a browser types any .webm picked from disk: as a video.
  await dropFiles(page.locator(OFF_CANVAS), [{ name: 'voice-memo.webm', type: 'video/webm', voice: { seconds: 1.5 } }]);

  const toast = page.locator('li[role="status"]').filter({ hasText: '1 sound added' }).first();
  await expect(toast).toBeVisible({ timeout: 30_000 });
  await expect(toast).toContainText(`On "${boards[3].name}".`);
  const added = (await getBoard(page, boards[3].id)).elements.filter((el) => !before.elements.some((old) => old.id === el.id));
  expect(added.map((el) => el.type)).toEqual(['audio']);
  expect(added[0].name).toBe('voice-memo');
  expect(added[0].mediaId).toBeTruthy();
  // A browser's recording does not say how long it is. Stored as 0, the
  // sound had no place on the timeline and never played.
  expect(added[0].durationSeconds).toBeGreaterThan(1);
});

test('a file the editor cannot use is named, and nothing is added', async ({ page }) => {
  const boards = await openPeakready(page, 'proj_editor_drop_none');
  const before = await getBoard(page, boards[0].id);

  await dropFiles(page.locator(OFF_CANVAS), [{ name: 'notes.pdf', type: 'application/pdf' }]);

  const toast = page.locator('li[role="status"]').filter({ hasText: 'Nothing was added' }).first();
  await expect(toast).toBeVisible();
  await expect(toast).toContainText('notes.pdf is not a picture, video, sound, font or project file.');
  expect((await getBoard(page, boards[0].id)).elements.length).toBe(before.elements.length);
});

test('the outline shows while files are over the editor, and goes when they leave', async ({ page }) => {
  await openPeakready(page, 'proj_editor_drop_hint');
  const hint = page.locator('[data-file-drop-hint]');
  await expect(hint).toHaveCount(0);

  // Files held over the palette: a browser repeats dragover every 50 ms or so.
  await page.evaluate((selector) => {
    const transfer = new DataTransfer();
    transfer.items.add(new File(['x'], 'home.png', { type: 'image/png' }));
    const target = document.querySelector(selector)!;
    const init = { dataTransfer: transfer, bubbles: true, cancelable: true };
    target.dispatchEvent(new DragEvent('dragenter', init));
    (window as unknown as { __holdFiles: number }).__holdFiles = window.setInterval(
      () => target.dispatchEvent(new DragEvent('dragover', init)),
      50
    );
  }, OFF_CANVAS);
  await expect(hint).toBeVisible();
  await expect(hint).toContainText('Drop files to add them');

  // Taken away: no more dragover, and the outline goes.
  await page.evaluate(() => window.clearInterval((window as unknown as { __holdFiles: number }).__holdFiles));
  await expect(hint).toHaveCount(0, { timeout: 5_000 });
});
