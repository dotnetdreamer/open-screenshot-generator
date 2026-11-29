import fs from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect } from '../fixtures/test';
import { Editor } from '../helpers/editor';

test.use({ actionTimeout: 30_000 });
test.describe.configure({ timeout: 180_000 });

type Element = {
  id: string;
  type: string;
  deviceType?: string;
  screenshotSrc?: string;
  naturalScreenshotWidth?: number;
  naturalScreenshotHeight?: number;
};
type Board = { id: string; elements: Element[] };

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

async function getBoard(page: Page, artboardId: string): Promise<Board> {
  const response = (await page.evaluate(
    (message) => (window as unknown as { __osg: { mcp: (m: unknown) => Promise<unknown> } }).__osg.mcp(message),
    { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_artboard', arguments: { artboardId } } }
  )) as { result?: { content: { text?: string }[] } };
  return JSON.parse(response.result?.content.map((part) => part.text ?? '').join('') ?? '{}') as Board;
}

/** Drops phone-sized PNGs, made in the page, on whatever is under (x, y). */
async function dropScreenshots(page: Page, x: number, y: number, count: number, size: { width: number; height: number }) {
  await page.evaluate(
    async ({ x, y, count, size }) => {
      const transfer = new DataTransfer();
      for (let i = 0; i < count; i++) {
        const canvas = document.createElement('canvas');
        canvas.width = size.width;
        canvas.height = size.height;
        const ctx = canvas.getContext('2d')!;
        ctx.fillStyle = ['#e11d48', '#16a34a', '#2563eb', '#f59e0b'][i % 4];
        ctx.fillRect(0, 0, size.width, size.height);
        const blob = await new Promise<Blob>((resolve) => canvas.toBlob((b) => resolve(b!), 'image/png'));
        transfer.items.add(new File([blob], `screen-${i + 1}.png`, { type: 'image/png' }));
      }
      const under = document.elementFromPoint(x, y);
      if (!under) throw new Error('nothing under the drop point');
      under.dispatchEvent(new DragEvent('drop', { dataTransfer: transfer, clientX: x, clientY: y, bubbles: true, cancelable: true }));
    },
    { x, y, count, size }
  );
}

test('screenshots dropped on a phone start in that phone, and never land in a watch face', async ({ page }) => {
  await page.addInitScript(() => {
    (window as unknown as { __OSG_HEADLESS: boolean }).__OSG_HEADLESS = true;
  });
  const editor = new Editor(page);
  await editor.goto();
  test.skip(!(await canStoreBlobsInIndexedDb(page)), 'Playwright WebKit cannot store the picture Blob in IndexedDB; web runs this');
  await page.waitForFunction(() => (window as unknown as { __osg?: { ready: boolean } }).__osg?.ready === true);

  // Peakready: a phone on boards 2, 4, 5 and 6, and two watches on board 3.
  const file = path.join(process.cwd(), 'public', 'data', 'projects', 'peakready-training.json');
  const boards = (JSON.parse(fs.readFileSync(file, 'utf8')) as { projectData: Board[] }).projectData;
  const devices = boards.map((board) => board.elements.filter((el) => el.type === 'device'));
  const phoneOn = (index: number) => devices[index].find((el) => el.deviceType !== 'apple-watch')!.id;
  const watches = devices[2].map((el) => el.id);
  expect(watches.length).toBe(2);
  await page.evaluate(
    (data) => (window as unknown as { __osg: { loadProject: (d: unknown[], n: string, i: string) => Promise<boolean> } }).__osg.loadProject(data, 'Peakready', 'proj_drop'),
    boards
  );

  // Dropped on the phone of board 6, the last artboard.
  const target = page.locator(`[data-element-id="${phoneOn(5)}"]`);
  await target.scrollIntoViewIfNeeded();
  const box = (await target.boundingBox())!;
  await dropScreenshots(page, box.x + box.width / 2, box.y + box.height * 0.4, 3, { width: 1206, height: 2622 });
  // The toast, and the line read out to a screen reader.
  await expect(page.getByText('Screenshots placed').first()).toBeVisible();

  const shown = new Map<string, string | undefined>();
  for (const board of boards) {
    for (const el of (await getBoard(page, board.id)).elements) if (el.type === 'device') shown.set(el.id, el.screenshotSrc);
  }
  // The phone it was dropped on takes the first; the rest go to the next free phones in reading order.
  expect(shown.get(phoneOn(5))).toMatch(/^asset:/);
  expect(shown.get(phoneOn(1))).toMatch(/^asset:/);
  expect(shown.get(phoneOn(3))).toMatch(/^asset:/);
  expect(shown.get(phoneOn(4))).toMatch(/^\/data\/projects\//);
  // The watches keep their own screens.
  for (const id of watches) expect(shown.get(id)).toMatch(/^\/data\/projects\/peakready-training-watch-/);
});

test('a picture dropped on a phone lands there even when the canvas scrolls while it is read', async ({ page }) => {
  await page.addInitScript(() => {
    (window as unknown as { __OSG_HEADLESS: boolean }).__OSG_HEADLESS = true;
  });
  const editor = new Editor(page);
  await editor.goto();
  test.skip(!(await canStoreBlobsInIndexedDb(page)), 'Playwright WebKit cannot store the picture Blob in IndexedDB; web runs this');
  await page.waitForFunction(() => (window as unknown as { __osg?: { ready: boolean } }).__osg?.ready === true);

  const file = path.join(process.cwd(), 'public', 'data', 'projects', 'peakready-training.json');
  const boards = (JSON.parse(fs.readFileSync(file, 'utf8')) as { projectData: Board[] }).projectData;
  const phoneOf = (index: number) => boards[index].elements.find((el) => el.type === 'device' && el.deviceType !== 'apple-watch')!.id;
  await page.evaluate(
    (data) => (window as unknown as { __osg: { loadProject: (d: unknown[], n: string, i: string) => Promise<boolean> } }).__osg.loadProject(data, 'Peakready', 'proj_scrolldrop'),
    boards
  );

  // Dropped on board 4's phone, and the canvas scrolled in the same moment,
  // before the picture is read: board 2 comes to lie where board 4 was.
  const target = page.locator(`[data-element-id="${phoneOf(3)}"]`);
  await target.scrollIntoViewIfNeeded();
  const box = (await target.boundingBox())!;
  const underAfterScroll = await page.evaluate(
    async ({ x, y, from, to }) => {
      const canvas = document.createElement('canvas');
      canvas.width = 1206;
      canvas.height = 2622;
      canvas.getContext('2d')!.fillRect(0, 0, 1206, 2622);
      const blob = await new Promise<Blob>((resolve) => canvas.toBlob((b) => resolve(b!), 'image/png'));
      const transfer = new DataTransfer();
      transfer.items.add(new File([blob], 'screen.png', { type: 'image/png' }));
      const viewport = document.querySelector<HTMLElement>('[data-canvas-area] [data-radix-scroll-area-viewport]')!;
      const left = (id: string) => document.querySelector(`[data-artboard-dom-id="${id}"]`)!.getBoundingClientRect().left;
      const shift = left(from) - left(to);
      document.elementFromPoint(x, y)!.dispatchEvent(
        new DragEvent('drop', { dataTransfer: transfer, clientX: x, clientY: y, bubbles: true, cancelable: true })
      );
      // No await between the drop and the scroll, so the scroll comes before
      // any of the reading the drop starts.
      viewport.scrollLeft -= shift;
      return document.elementFromPoint(x, y)?.closest('[data-artboard-dom-id]')?.getAttribute('data-artboard-dom-id') ?? null;
    },
    { x: box.x + box.width / 2, y: box.y + box.height * 0.4, from: boards[3].id, to: boards[1].id }
  );
  // The scroll did put another artboard under the drop point.
  expect(underAfterScroll).not.toBe(boards[3].id);
  await expect(page.getByText('Screenshots placed').first()).toBeVisible();

  const shown = async (index: number) =>
    (await getBoard(page, boards[index].id)).elements.find((el) => el.id === phoneOf(index))!.screenshotSrc;
  expect(await shown(3)).toMatch(/^asset:/);
  // Board 2's phone, the first free frame and the one under the point after
  // the scroll, keeps the template's own screen.
  expect(await shown(1)).toMatch(/^\/data\/projects\//);
});

test('an edit made while a dropped picture is read is kept', async ({ page }) => {
  await page.addInitScript(() => {
    (window as unknown as { __OSG_HEADLESS: boolean }).__OSG_HEADLESS = true;
  });
  const editor = new Editor(page);
  await editor.goto();
  test.skip(!(await canStoreBlobsInIndexedDb(page)), 'Playwright WebKit cannot store the picture Blob in IndexedDB; web runs this');
  await page.waitForFunction(() => (window as unknown as { __osg?: { ready: boolean } }).__osg?.ready === true);

  const file = path.join(process.cwd(), 'public', 'data', 'projects', 'peakready-training.json');
  const boards = (JSON.parse(fs.readFileSync(file, 'utf8')) as { projectData: Board[] }).projectData;
  const phoneOf = (index: number) => boards[index].elements.find((el) => el.type === 'device' && el.deviceType !== 'apple-watch')!.id;
  await page.evaluate(
    (data) => (window as unknown as { __osg: { loadProject: (d: unknown[], n: string, i: string) => Promise<boolean> } }).__osg.loadProject(data, 'Peakready', 'proj_dropedit'),
    boards
  );

  // A picture big enough to take a while to read, dropped on board 4's phone,
  // and board 1's line changed through the design tools while it is read.
  const target = page.locator(`[data-element-id="${phoneOf(3)}"]`);
  await target.scrollIntoViewIfNeeded();
  const box = (await target.boundingBox())!;
  const line = 'pk-b1-line-1-32';
  await page.evaluate(
    async ({ x, y, artboardId, elementId }) => {
      const canvas = document.createElement('canvas');
      canvas.width = 4000;
      canvas.height = 8000;
      const ctx = canvas.getContext('2d')!;
      const fill = ctx.createLinearGradient(0, 0, 4000, 8000);
      fill.addColorStop(0, '#2563eb');
      fill.addColorStop(1, '#f59e0b');
      ctx.fillStyle = fill;
      ctx.fillRect(0, 0, 4000, 8000);
      const blob = await new Promise<Blob>((resolve) => canvas.toBlob((b) => resolve(b!), 'image/png'));
      const transfer = new DataTransfer();
      transfer.items.add(new File([blob], 'big.png', { type: 'image/png' }));
      document.elementFromPoint(x, y)!.dispatchEvent(
        new DragEvent('drop', { dataTransfer: transfer, clientX: x, clientY: y, bubbles: true, cancelable: true })
      );
      await (window as unknown as { __osg: { mcp: (m: unknown) => Promise<unknown> } }).__osg.mcp({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name: 'update_element', arguments: { artboardId, elementId, content: 'Changed while it was read' } },
      });
    },
    { x: box.x + box.width / 2, y: box.y + box.height * 0.4, artboardId: boards[0].id, elementId: line }
  );
  await expect(page.getByText('Screenshots placed').first()).toBeVisible();

  const first = await getBoard(page, boards[0].id);
  expect((first.elements.find((el) => el.id === line) as Element & { content?: string }).content).toBe('Changed while it was read');
  const fourth = await getBoard(page, boards[3].id);
  expect(fourth.elements.find((el) => el.id === phoneOf(3))!.screenshotSrc).toMatch(/^asset:/);
});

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

/**
 * Holds every picture the page reads from a Blob, which is how a dropped file
 * is read (probeImageBlob), until the test lets it go: the test, not the
 * clock, decides when a drop's read ends.
 */
async function holdPictureReads(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { __heldReads: (() => void)[]; __holding: boolean };
    w.__heldReads = [];
    w.__holding = true;
    const src = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src')!;
    Object.defineProperty(HTMLImageElement.prototype, 'src', {
      configurable: true,
      get() {
        return src.get!.call(this);
      },
      set(value: string) {
        if (w.__holding && typeof value === 'string' && value.startsWith('blob:')) {
          const image = this as HTMLImageElement;
          w.__heldReads.push(() => src.set!.call(image, value));
          return;
        }
        src.set!.call(this, value);
      },
    });
  });
  const held = () => page.evaluate(() => (window as unknown as { __heldReads: unknown[] }).__heldReads.length);
  return {
    /** Waits until this many reads are held. */
    reach: (count: number) => expect.poll(held).toBeGreaterThanOrEqual(count),
    /** Lets the held reads at these places go, or every read and all later ones. */
    release: (indexes?: number[]) =>
      page.evaluate((which) => {
        const w = window as unknown as { __heldReads: (() => void)[]; __holding: boolean };
        if (!which) w.__holding = false;
        w.__heldReads.forEach((go, index) => {
          if (which && !which.includes(index)) return;
          w.__heldReads[index] = () => {};
          go();
        });
      }, indexes ?? null),
  };
}

/** Drops pictures of these sizes, made in the page, on whatever is under (x, y). */
async function dropPictures(page: Page, x: number, y: number, sizes: { width: number; height: number }[]) {
  await page.evaluate(
    async ({ x, y, sizes }) => {
      const transfer = new DataTransfer();
      for (const [i, size] of sizes.entries()) {
        const canvas = document.createElement('canvas');
        canvas.width = size.width;
        canvas.height = size.height;
        const ctx = canvas.getContext('2d')!;
        ctx.fillStyle = ['#e11d48', '#16a34a', '#2563eb', '#f59e0b'][i % 4];
        ctx.fillRect(0, 0, size.width, size.height);
        const blob = await new Promise<Blob>((resolve) => canvas.toBlob((b) => resolve(b!), 'image/png'));
        transfer.items.add(new File([blob], `screen-${i + 1}.png`, { type: 'image/png' }));
      }
      document.elementFromPoint(x, y)!.dispatchEvent(
        new DragEvent('drop', { dataTransfer: transfer, clientX: x, clientY: y, bubbles: true, cancelable: true })
      );
    },
    { x, y, sizes }
  );
}

/** Opens a bundled template as a project of its own. */
async function openTemplate(page: Page, slug: string, name: string, id: string): Promise<Board[]> {
  const file = path.join(process.cwd(), 'public', 'data', 'projects', `${slug}.json`);
  const boards = (JSON.parse(fs.readFileSync(file, 'utf8')) as { projectData: Board[] }).projectData;
  await page.evaluate(
    ({ data, name, id }) =>
      (window as unknown as { __osg: { loadProject: (d: unknown[], n: string, i: string) => Promise<boolean> } }).__osg.loadProject(data, name, id),
    { data: boards, name, id }
  );
  return boards;
}

const PHONE_SHOT = { width: 1206, height: 2622 };

test('a picture dropped on one project is not placed in another opened while it is read', async ({ page }) => {
  await page.addInitScript(() => {
    (window as unknown as { __OSG_HEADLESS: boolean }).__OSG_HEADLESS = true;
  });
  const editor = new Editor(page);
  await editor.goto();
  test.skip(!(await canStoreBlobsInIndexedDb(page)), 'Playwright WebKit cannot store the picture Blob in IndexedDB; web runs this');
  await page.waitForFunction(() => (window as unknown as { __osg?: { ready: boolean } }).__osg?.ready === true);

  const first = await openTemplate(page, 'peakready-training', 'Peakready', 'proj_drop_a');
  const phone = first[3].elements.find((el) => el.type === 'device' && el.deviceType !== 'apple-watch')!.id;
  const target = page.locator(`[data-element-id="${phone}"]`);
  await target.scrollIntoViewIfNeeded();
  const box = (await target.boundingBox())!;

  // Dropped on Peakready's second phone, and Dingly opened before it is read.
  const reads = await holdPictureReads(page);
  await dropPictures(page, box.x + box.width / 2, box.y + box.height * 0.4, [PHONE_SHOT]);
  await reads.reach(1);
  const second = await openTemplate(page, 'dingly-reminders', 'Dingly', 'proj_drop_b');
  await expect(page.locator(`[data-element-id="${second[1].elements[0].id}"]`).first()).toBeAttached();
  await reads.release();

  // The drop has finished once either toast shows.
  const refused = page.getByText('The screenshots were not placed');
  await expect(refused.or(page.getByText('Screenshots placed')).first()).toBeVisible();
  const placedInSecond: string[] = [];
  for (const board of second) {
    for (const el of (await getBoard(page, board.id)).elements) {
      if (el.type === 'device' && /^asset:/.test(el.screenshotSrc ?? '')) placedInSecond.push(`${board.id} ${el.id}`);
    }
  }
  expect(placedInSecond, 'the picture went into Dingly').toEqual([]);
  await expect(refused.first()).toBeVisible();
});

test('a slow drop on a frame does not replace a picture dropped on it after', async ({ page }) => {
  await page.addInitScript(() => {
    (window as unknown as { __OSG_HEADLESS: boolean }).__OSG_HEADLESS = true;
  });
  const editor = new Editor(page);
  await editor.goto();
  test.skip(!(await canStoreBlobsInIndexedDb(page)), 'Playwright WebKit cannot store the picture Blob in IndexedDB; web runs this');
  await page.waitForFunction(() => (window as unknown as { __osg?: { ready: boolean } }).__osg?.ready === true);

  const boards = await openTemplate(page, 'peakready-training', 'Peakready', 'proj_drop_twice');
  const phoneOf = (index: number) => boards[index].elements.find((el) => el.type === 'device' && el.deviceType !== 'apple-watch')!.id;
  const frameOn = async (index: number) => (await getBoard(page, boards[index].id)).elements.find((el) => el.id === phoneOf(index))!;
  const target = page.locator(`[data-element-id="${phoneOf(3)}"]`);
  await target.scrollIntoViewIfNeeded();
  const box = (await target.boundingBox())!;
  const at = { x: box.x + box.width / 2, y: box.y + box.height * 0.4 };

  // Three pictures dropped on board 4's phone, then one more on the same phone;
  // the second drop is read first. Its picture is the one the phone keeps,
  // and the first drop's other two go to the next free phones.
  const reads = await holdPictureReads(page);
  await dropPictures(page, at.x, at.y, [PHONE_SHOT, PHONE_SHOT, PHONE_SHOT]);
  await reads.reach(3);
  await dropPictures(page, at.x, at.y, [{ width: 1179, height: 2556 }]);
  await reads.reach(4);
  await reads.release([3]);
  await expect.poll(async () => (await frameOn(3)).naturalScreenshotWidth).toBe(1179);
  await reads.release();
  await expect.poll(async () => (await frameOn(1)).screenshotSrc).toMatch(/^asset:/);
  await expect.poll(async () => (await frameOn(4)).screenshotSrc).toMatch(/^asset:/);
  expect((await frameOn(3)).naturalScreenshotWidth).toBe(1179);
});

test("a picture dropped on a frame in another language replaces that language's screenshot", async ({ page }) => {
  await page.addInitScript(() => {
    (window as unknown as { __OSG_HEADLESS: boolean }).__OSG_HEADLESS = true;
  });
  const editor = new Editor(page);
  await editor.goto();
  test.skip(!(await canStoreBlobsInIndexedDb(page)), 'Playwright WebKit cannot store the picture Blob in IndexedDB; web runs this');
  await page.waitForFunction(() => (window as unknown as { __osg?: { ready: boolean } }).__osg?.ready === true);

  const boards = await openTemplate(page, 'peakready-training', 'Peakready', 'proj_drop_french');
  const board = boards[3];
  const phone = board.elements.find((el) => el.type === 'device' && el.deviceType !== 'apple-watch')!;
  const french = '/data/projects/peakready-training-screen-balance.png';
  await callTool(page, 'add_locales', { locales: ['fr-FR'], autoFont: false });
  await callTool(page, 'set_locale_override', { artboardId: board.id, elementId: phone.id, locale: 'fr-FR', screenshotSrc: french });
  await callTool(page, 'set_locale', { locale: 'fr-FR' });
  const shown = async (locale?: string) =>
    ((await callTool(page, 'get_artboard', { artboardId: board.id, ...(locale ? { locale } : {}) })) as Board).elements.find(
      (el) => el.id === phone.id
    )!.screenshotSrc;
  expect(await shown('fr-FR')).toBe(french);

  // Dropped on that phone with French on screen.
  const target = page.locator(`[data-element-id="${phone.id}"]`);
  await target.scrollIntoViewIfNeeded();
  const box = (await target.boundingBox())!;
  await dropPictures(page, box.x + box.width / 2, box.y + box.height * 0.4, [PHONE_SHOT]);
  await expect(page.getByText('Screenshots placed').first()).toBeVisible();
  await expect.poll(() => shown('fr-FR')).toMatch(/^asset:/);
  // The base language keeps its own screenshot.
  expect(await shown()).toBe(phone.screenshotSrc);
});

/**
 * Holds the end of every write of a picture to the app's media table (the
 * transaction's `complete` handler, where Dexie lets the write's promise go)
 * until the test lets them all go in one task. The drops waiting on those
 * writes then go on together, before React draws either commit, as two
 * screenshots read in the same moment do.
 */
async function holdMediaWrites(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { __heldWrites: (() => void)[]; __holdWrites: boolean };
    w.__heldWrites = [];
    w.__holdWrites = true;
    const complete = Object.getOwnPropertyDescriptor(IDBTransaction.prototype, 'oncomplete')!;
    Object.defineProperty(IDBTransaction.prototype, 'oncomplete', {
      configurable: true,
      get() {
        return complete.get!.call(this);
      },
      set(handler: ((this: IDBTransaction, event: Event) => void) | null) {
        const tx = this as IDBTransaction;
        if (!handler || !w.__holdWrites || tx.mode !== 'readwrite' || !Array.from(tx.objectStoreNames).includes('media')) {
          complete.set!.call(tx, handler);
          return;
        }
        complete.set!.call(tx, (event: Event) => {
          w.__heldWrites.push(() => handler.call(tx, event));
        });
      },
    });
  });
  return {
    /** Waits until this many writes have finished and are held. */
    reach: (count: number) =>
      expect.poll(() => page.evaluate(() => (window as unknown as { __heldWrites: unknown[] }).__heldWrites.length)).toBeGreaterThanOrEqual(count),
    /** Lets every held write go, in one task, and stops holding. */
    release: () =>
      page.evaluate(() => {
        const w = window as unknown as { __heldWrites: (() => void)[]; __holdWrites: boolean };
        w.__holdWrites = false;
        w.__heldWrites.splice(0).forEach((go) => go());
      }),
  };
}

test('two drops on different frames that finish together both keep their pictures, and undo one at a time', async ({ page }) => {
  await page.addInitScript(() => {
    (window as unknown as { __OSG_HEADLESS: boolean }).__OSG_HEADLESS = true;
  });
  const editor = new Editor(page);
  await editor.goto();
  test.skip(!(await canStoreBlobsInIndexedDb(page)), 'Playwright WebKit cannot store the picture Blob in IndexedDB; web runs this');
  await page.waitForFunction(() => (window as unknown as { __osg?: { ready: boolean } }).__osg?.ready === true);

  const boards = await openTemplate(page, 'peakready-training', 'Peakready', 'proj_drop_together');
  const phoneOf = (index: number) => boards[index].elements.find((el) => el.type === 'device' && el.deviceType !== 'apple-watch')!.id;
  const srcOf = async (index: number) => (await getBoard(page, boards[index].id)).elements.find((el) => el.id === phoneOf(index))!.screenshotSrc;
  const centreOf = async (index: number) => {
    const target = page.locator(`[data-element-id="${phoneOf(index)}"]`);
    await target.scrollIntoViewIfNeeded();
    const box = (await target.boundingBox())!;
    return { x: box.x + box.width / 2, y: box.y + box.height * 0.4 };
  };

  // One picture dropped on board 2's phone and one on board 4's. Both are
  // stored, and the two writes finish in the same moment.
  const writes = await holdMediaWrites(page);
  const second = await centreOf(1);
  await dropPictures(page, second.x, second.y, [PHONE_SHOT]);
  const fourth = await centreOf(3);
  await dropPictures(page, fourth.x, fourth.y, [PHONE_SHOT]);
  await writes.reach(2);
  await writes.release();

  await expect.poll(async () => [await srcOf(1), await srcOf(3)].filter((src) => /^asset:/.test(src ?? '')).length).toBe(2);
  // One undo takes back one drop, not both.
  await editor.undoButton.click();
  await expect.poll(async () => [await srcOf(1), await srcOf(3)].filter((src) => /^asset:/.test(src ?? '')).length).toBe(1);
});

/** Adds French to the project and shows it, as the language menu does. */
async function showFrench(page: Page) {
  await callTool(page, 'add_locales', { locales: ['fr-FR'], autoFont: false });
  await callTool(page, 'set_locale', { locale: 'fr-FR' });
}

test('an older drop in a newly added language does not replace a newer one', async ({ page }) => {
  await page.addInitScript(() => {
    (window as unknown as { __OSG_HEADLESS: boolean }).__OSG_HEADLESS = true;
  });
  const editor = new Editor(page);
  await editor.goto();
  test.skip(!(await canStoreBlobsInIndexedDb(page)), 'Playwright WebKit cannot store the picture Blob in IndexedDB; web runs this');
  await page.waitForFunction(() => (window as unknown as { __osg?: { ready: boolean } }).__osg?.ready === true);

  const boards = await openTemplate(page, 'peakready-training', 'Peakready', 'proj_drop_french_order');
  const phoneOf = (index: number) => boards[index].elements.find((el) => el.type === 'device' && el.deviceType !== 'apple-watch')!.id;
  // French has no screenshot of its own yet when the first drop is made.
  await showFrench(page);
  const frenchFrame = async (index: number) =>
    ((await callTool(page, 'get_artboard', { artboardId: boards[index].id, locale: 'fr-FR' })) as Board).elements.find(
      (el) => el.id === phoneOf(index)
    )!;
  const target = page.locator(`[data-element-id="${phoneOf(3)}"]`);
  await target.scrollIntoViewIfNeeded();
  const box = (await target.boundingBox())!;
  const at = { x: box.x + box.width / 2, y: box.y + box.height * 0.4 };

  // Three pictures, then one more on the same phone, read first. The phone keeps
  // the later picture in French, and the first drop's other two fill the next
  // free phones.
  const reads = await holdPictureReads(page);
  await dropPictures(page, at.x, at.y, [PHONE_SHOT, PHONE_SHOT, PHONE_SHOT]);
  await reads.reach(3);
  await dropPictures(page, at.x, at.y, [{ width: 1179, height: 2556 }]);
  await reads.reach(4);
  await reads.release([3]);
  await expect.poll(async () => (await frenchFrame(3)).naturalScreenshotWidth).toBe(1179);
  await reads.release();
  await expect.poll(async () => (await frenchFrame(1)).screenshotSrc).toMatch(/^asset:/);
  await expect.poll(async () => (await frenchFrame(4)).screenshotSrc).toMatch(/^asset:/);
  const kept = await frenchFrame(3);
  expect(kept.screenshotSrc).toMatch(/^asset:/);
  expect(kept.naturalScreenshotWidth).toBe(1179);
});

test('a drop made in a language removed while it is read places nothing', async ({ page }) => {
  await page.addInitScript(() => {
    (window as unknown as { __OSG_HEADLESS: boolean }).__OSG_HEADLESS = true;
  });
  const editor = new Editor(page);
  await editor.goto();
  test.skip(!(await canStoreBlobsInIndexedDb(page)), 'Playwright WebKit cannot store the picture Blob in IndexedDB; web runs this');
  await page.waitForFunction(() => (window as unknown as { __osg?: { ready: boolean } }).__osg?.ready === true);

  const boards = await openTemplate(page, 'peakready-training', 'Peakready', 'proj_drop_french_removed');
  const phone = boards[3].elements.find((el) => el.type === 'device' && el.deviceType !== 'apple-watch')!;
  await showFrench(page);
  const target = page.locator(`[data-element-id="${phone.id}"]`);
  await target.scrollIntoViewIfNeeded();
  const box = (await target.boundingBox())!;

  // Dropped with French on screen, and French taken out before it is read.
  const reads = await holdPictureReads(page);
  await dropPictures(page, box.x + box.width / 2, box.y + box.height * 0.4, [PHONE_SHOT]);
  await reads.reach(1);
  await callTool(page, 'remove_locales', { locales: ['fr-FR'] });
  await reads.release();

  const refused = page.getByText('The screenshots were not placed');
  await expect(refused.or(page.getByText('Screenshots placed')).first()).toBeVisible();
  // The base language keeps its own screenshot.
  const now = (await getBoard(page, boards[3].id)).elements.find((el) => el.id === phone.id)!;
  expect(now.screenshotSrc).toBe(phone.screenshotSrc);
  await expect(refused.first()).toBeVisible();
});

test('a square picture dropped in French for all languages leaves the English screenshot its own size', async ({ page }) => {
  await page.addInitScript(() => {
    (window as unknown as { __OSG_HEADLESS: boolean }).__OSG_HEADLESS = true;
  });
  const editor = new Editor(page);
  await editor.goto();
  test.skip(!(await canStoreBlobsInIndexedDb(page)), 'Playwright WebKit cannot store the picture Blob in IndexedDB; web runs this');
  await page.waitForFunction(() => (window as unknown as { __osg?: { ready: boolean } }).__osg?.ready === true);

  const boards = await openTemplate(page, 'peakready-training', 'Peakready', 'proj_drop_french_shared');
  const board = boards[3];
  const phone = board.elements.find((el) => el.type === 'device' && el.deviceType !== 'apple-watch')!;
  await showFrench(page);
  await page.getByRole('group', { name: 'What changes made here apply to' }).getByRole('button', { name: 'All languages' }).click();
  const frame = async (locale?: string) =>
    ((await callTool(page, 'get_artboard', { artboardId: board.id, ...(locale ? { locale } : {}) })) as Board).elements.find((el) => el.id === phone.id)!;

  const target = page.locator(`[data-element-id="${phone.id}"]`);
  await target.scrollIntoViewIfNeeded();
  const box = (await target.boundingBox())!;
  await dropPictures(page, box.x + box.width / 2, box.y + box.height * 0.4, [{ width: 1440, height: 1440 }]);
  await expect(page.getByText('Screenshots placed').first()).toBeVisible();

  await expect.poll(async () => (await frame('fr-FR')).screenshotSrc).toMatch(/^asset:/);
  // English keeps its picture and the size that describes it, so Every device
  // keeps giving English an iPhone frame.
  const english = await frame();
  expect(english.screenshotSrc).toBe(phone.screenshotSrc);
  expect([english.naturalScreenshotWidth, english.naturalScreenshotHeight]).toEqual([1206, 2622]);
  const french = await frame('fr-FR');
  expect([french.naturalScreenshotWidth, french.naturalScreenshotHeight]).toEqual([1440, 1440]);
});

test('a French screenshot saved without its size keeps the size it showed with when English is replaced', async ({ page }) => {
  await page.addInitScript(() => {
    (window as unknown as { __OSG_HEADLESS: boolean }).__OSG_HEADLESS = true;
  });
  const editor = new Editor(page);
  await editor.goto();
  test.skip(!(await canStoreBlobsInIndexedDb(page)), 'Playwright WebKit cannot store the picture Blob in IndexedDB; web runs this');
  await page.waitForFunction(() => (window as unknown as { __osg?: { ready: boolean } }).__osg?.ready === true);

  // Peakready with French, as a project saved before sizes were kept per
  // language has it: board 4's phone has a French screenshot and no French size.
  const file = path.join(process.cwd(), 'public', 'data', 'projects', 'peakready-training.json');
  const boards = (JSON.parse(fs.readFileSync(file, 'utf8')) as { projectData: (Board & Record<string, unknown>)[] }).projectData;
  const phone = boards[3].elements.find((el) => el.type === 'device' && el.deviceType !== 'apple-watch')!;
  const frenchShot = '/data/projects/peakready-training-screen-balance.png';
  for (const board of boards) board.localization = { baseLocale: 'en-US', locales: [{ code: 'fr-FR' }] };
  boards[3].localized = { 'fr-FR': { [phone.id]: { screenshotSrc: frenchShot } } };
  await page.evaluate(
    (data) => (window as unknown as { __osg: { loadProject: (d: unknown[], n: string, i: string) => Promise<boolean> } }).__osg.loadProject(data, 'Peakready', 'proj_drop_french_legacy'),
    boards
  );
  const frame = async (locale?: string) =>
    ((await callTool(page, 'get_artboard', { artboardId: boards[3].id, ...(locale ? { locale } : {}) })) as Board).elements.find((el) => el.id === phone.id)!;
  expect([(await frame('fr-FR')).screenshotSrc, (await frame('fr-FR')).naturalScreenshotWidth]).toEqual([frenchShot, 1206]);

  // A square English screenshot dropped on that phone.
  const target = page.locator(`[data-element-id="${phone.id}"]`);
  await target.scrollIntoViewIfNeeded();
  const box = (await target.boundingBox())!;
  await dropPictures(page, box.x + box.width / 2, box.y + box.height * 0.4, [{ width: 1440, height: 1440 }]);
  await expect(page.getByText('Screenshots placed').first()).toBeVisible();

  await expect.poll(async () => (await frame()).naturalScreenshotWidth).toBe(1440);
  const french = await frame('fr-FR');
  expect([french.screenshotSrc, french.naturalScreenshotWidth, french.naturalScreenshotHeight]).toEqual([frenchShot, 1206, 2622]);
});

/** Width over height of the screens drawn in one Every device card, unturned. */
async function screenShapes(page: Page, artboardName: string): Promise<number[]> {
  return page
    .locator('[data-every-device] figure')
    .filter({ has: page.locator('figcaption', { hasText: artboardName }) })
    .first()
    .locator('[data-device-screen]')
    .evaluateAll((nodes) => nodes.map((node) => (node as HTMLElement).offsetWidth / Math.max(1, (node as HTMLElement).offsetHeight)));
}

test('a picture dropped on a frame that shows one replaces it there, and the frame keeps the new size', async ({ page }) => {
  await page.addInitScript(() => {
    (window as unknown as { __OSG_HEADLESS: boolean }).__OSG_HEADLESS = true;
  });
  const editor = new Editor(page);
  await editor.goto();
  test.skip(!(await canStoreBlobsInIndexedDb(page)), 'Playwright WebKit cannot store the picture Blob in IndexedDB; web runs this');
  await page.waitForFunction(() => (window as unknown as { __osg?: { ready: boolean } }).__osg?.ready === true);

  const file = path.join(process.cwd(), 'public', 'data', 'projects', 'peakready-training.json');
  const boards = (JSON.parse(fs.readFileSync(file, 'utf8')) as { projectData: (Board & { name: string })[] }).projectData;
  const phoneOf = (index: number) => boards[index].elements.find((el) => el.type === 'device' && el.deviceType !== 'apple-watch')!.id;
  await page.evaluate(
    (data) => (window as unknown as { __osg: { loadProject: (d: unknown[], n: string, i: string) => Promise<boolean> } }).__osg.loadProject(data, 'Peakready', 'proj_redrop'),
    boards
  );
  const frameOn = async (index: number) => (await getBoard(page, boards[index].id)).elements.find((el) => el.id === phoneOf(index))!;

  // Board 6's phone, twice: first a phone screenshot, then a square picture.
  const target = page.locator(`[data-element-id="${phoneOf(5)}"]`);
  await target.scrollIntoViewIfNeeded();
  const box = (await target.boundingBox())!;
  await dropScreenshots(page, box.x + box.width / 2, box.y + box.height * 0.4, 1, { width: 1206, height: 2622 });
  await expect.poll(async () => (await frameOn(5)).screenshotSrc).toMatch(/^asset:/);
  const first = (await frameOn(5)).screenshotSrc;

  await dropScreenshots(page, box.x + box.width / 2, box.y + box.height * 0.4, 1, { width: 1440, height: 1440 });
  await expect.poll(async () => (await frameOn(5)).screenshotSrc).not.toBe(first);
  const replaced = await frameOn(5);
  expect(replaced.screenshotSrc).toMatch(/^asset:/);
  expect([replaced.naturalScreenshotWidth, replaced.naturalScreenshotHeight]).toEqual([1440, 1440]);
  // No other frame took it: board 2 still shows the template's own screen.
  const second = await frameOn(1);
  expect(second.screenshotSrc).toMatch(/^\/data\/projects\//);
  expect([second.naturalScreenshotWidth, second.naturalScreenshotHeight]).toEqual([1206, 2622]);

  // Every device reads the frame's shape off that size: on the iPad, the square
  // picture gets an iPad, and board 2's phone screen keeps its phone.
  await page.getByTitle(/^Convert the project to another device format/).click();
  await page.getByRole('menuitem', { name: /^Every device/ }).click();
  await expect(page.locator('[data-every-device]').getByRole('heading', { name: 'iPad 13-inch', exact: true })).toBeVisible();
  await expect.poll(async () => (await screenShapes(page, boards[5].name))[0], { timeout: 15_000 }).toBeGreaterThan(0.65);
  expect((await screenShapes(page, boards[1].name))[0]).toBeLessThan(0.6);
});
