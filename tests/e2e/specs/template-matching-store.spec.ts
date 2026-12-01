// The matching model's file store (src/lib/intake/semanticStore.ts) in a real
// browser: real IndexedDB, real streams, the browser's own SHA-256 on a secure
// page and the app's fallback on an insecure one. The module is bundled and
// loaded into a stand-in page, as template-pictures.spec.ts does, so these
// need no app server.

import crypto from 'node:crypto';
import { resolve } from 'node:path';
import { buildSync } from 'esbuild';
import { expect, test, type Page } from '@playwright/test';

const PIECE = 8 * 1024 * 1024;

let bundled: string | null = null;
function moduleSource(): string {
  if (bundled) return bundled;
  const result = buildSync({
    entryPoints: [resolve(__dirname, '../../../src/lib/intake/semanticStore.ts')],
    bundle: true,
    format: 'iife',
    globalName: 'matchingStore',
    platform: 'browser',
    write: false,
    alias: { '@': resolve(__dirname, '../../../src') },
  });
  bundled = result.outputFiles[0].text;
  return bundled;
}

/** Bytes that are the same every run, with a SHA-256 to match. */
function fileOf(bytes: number) {
  const data = Buffer.alloc(bytes);
  let s = 12345;
  for (let i = 0; i < bytes; i++) {
    s = (s * 1103515245 + 12345) >>> 0;
    data[i] = s >>> 24;
  }
  return { data, sha256: crypto.createHash('sha256').update(data).digest('hex') };
}

async function openSite(page: Page, site: string, files: Record<string, Buffer>, served: Record<string, number>) {
  await page.route(`${site}/**`, async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/') {
      await route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>store</title>' });
      return;
    }
    const file = files[path];
    if (!file) {
      await route.fulfill({ status: 404, body: '' });
      return;
    }
    served[path] = (served[path] ?? 0) + 1;
    await route.fulfill({ status: 200, contentType: 'application/octet-stream', body: file });
  });
  await page.goto(`${site}/`);
  await page.addScriptTag({ content: moduleSource() });
}

for (const site of ['https://matching-store.test', 'http://matching-store.test']) {
  test(`a stored file that changed on the device is caught and downloaded again (${site.split(':')[0]})`, async ({ page }) => {
    const { data, sha256 } = fileOf(PIECE + 4321);
    const spec = { path: 'onnx/test.onnx_data', bytes: data.length, sha256 };
    const served: Record<string, number> = {};
    await openSite(page, site, { '/files/test.onnx_data': data }, served);
    // The secure page hashes with the browser's SHA-256, the other with the app's.
    expect(await page.evaluate(() => !!window.crypto?.subtle)).toBe(site.startsWith('https'));

    const read = () =>
      page.evaluate(async (spec) => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const store = (window as any).matchingStore;
        try {
          return { bytes: (await store.readStoredFile(spec)).length };
        } catch (error) {
          return { error: (error as Error).name };
        }
      }, spec);
    const download = () =>
      page.evaluate(async (spec) => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        await (window as any).matchingStore.downloadFiles([spec], { urlsFor: () => [`${location.origin}/files/test.onnx_data`] });
      }, spec);

    await download();
    expect(await read()).toEqual({ bytes: data.length });

    // One byte of the second piece changes; the length stays the same.
    await page.evaluate(
      () =>
        new Promise<void>((done, fail) => {
          const open = indexedDB.open('OpenScreenshotGeneratorTemplateMatching');
          open.onsuccess = () => {
            const tx = open.result.transaction('pieces', 'readwrite');
            const pieces = tx.objectStore('pieces');
            const get = pieces.get('onnx/test.onnx_data:00001');
            get.onsuccess = () => {
              const row = get.result as { key: string; data: ArrayBuffer };
              const bytes = new Uint8Array(row.data.slice(0));
              bytes[100] ^= 0xff;
              pieces.put({ key: row.key, data: bytes.buffer });
            };
            tx.oncomplete = () => {
              open.result.close();
              done();
            };
            tx.onerror = () => fail(tx.error);
          };
        })
    );

    expect(await read()).toEqual({ error: 'MissingFileError' });
    // The changed file is forgotten, so the next download fetches it again.
    expect(await page.evaluate((spec) => (window as unknown as { matchingStore: { storedState(files: unknown[]): Promise<{ complete: boolean }> } }).matchingStore.storedState([spec]), spec)).toMatchObject({ complete: false });
    await download();
    expect(served['/files/test.onnx_data']).toBe(2);
    expect(await read()).toEqual({ bytes: data.length });
  });
}

test('a look at what is stored creates nothing on a device that never downloaded the model, and reads the files once a download made them', async ({ page }) => {
  const { data, sha256 } = fileOf(PIECE + 100);
  const spec = { path: 'onnx/look.onnx_data', bytes: data.length, sha256 };
  await openSite(page, 'https://matching-store.test', { '/files/look.onnx_data': data }, {});
  const look = () =>
    page.evaluate(async (spec) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const store = (window as any).matchingStore;
      const state = await store.storedState([spec]);
      const bytes = await store.storedBytes();
      const databases = (await indexedDB.databases()).map((db) => db.name);
      return { state, bytes, database: databases.includes('OpenScreenshotGeneratorTemplateMatching') };
    }, spec);

  expect(await look()).toEqual({ state: { complete: false, received: 0, total: data.length }, bytes: 0, database: false });
  await page.evaluate(async (spec) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await (window as any).matchingStore.downloadFiles([spec], { urlsFor: () => [`${location.origin}/files/look.onnx_data`] });
  }, spec);
  expect(await look()).toEqual({ state: { complete: true, received: data.length, total: data.length }, bytes: data.length, database: true });
});

test('a held download reads no more, carries on when let go, and a long hold resumes from its last whole piece without using up its attempts', async ({ page }) => {
  const { data, sha256 } = fileOf(2 * PIECE + 3 * 1024 * 1024);
  const spec = { path: 'onnx/held.onnx_data', bytes: data.length, sha256 };
  await openSite(page, 'https://matching-store.test', { '/files/held.onnx_data': data }, {});

  // Where the download is held: a short hold, then three long ones, more than
  // the two attempts a file gets. Each is set from the progress callback, at
  // that exact byte, since the download outruns the test.
  const plan = [2 * 1024 * 1024, PIECE + 1024 * 1024, PIECE + 3 * 1024 * 1024, 2 * PIECE + 1024 * 1024];

  // A server the test can watch: every request with its range, every chunk
  // taken, every connection dropped. Releases come from the test.
  await page.evaluate(async ([spec, plan]) => {
    const bytes = new Uint8Array(await (await fetch('/files/held.onnx_data')).arrayBuffer());
    const w = window as unknown as Record<string, unknown>;
    const served = { opens: [] as number[], pulls: 0, cancels: 0 };
    const gate = { held: false, waiters: [] as Array<() => void>, holds: 0 };
    w.served = served;
    w.gate = gate;
    w.release = () => {
      gate.held = false;
      gate.waiters.splice(0).forEach((resolve) => resolve());
    };
    const fetchImpl = async (_url: string, init?: { headers?: Record<string, string> }) => {
      const range = init?.headers?.Range;
      const start = range ? Number(/bytes=(\d+)-/.exec(range)![1]) : 0;
      served.opens.push(start);
      let offset = start;
      const stream = new ReadableStream<Uint8Array>(
        {
          pull(controller) {
            served.pulls++;
            if (offset >= bytes.length) {
              controller.close();
              return;
            }
            const end = Math.min(offset + 256 * 1024, bytes.length);
            controller.enqueue(bytes.slice(offset, end));
            offset = end;
          },
          cancel() {
            served.cancels++;
          },
        },
        { highWaterMark: 0 }
      );
      return new Response(stream, { status: range ? 206 : 200 });
    };
    w.progress = 0;
    w.finished = (w as { matchingStore: { downloadFiles: (files: unknown[], options: unknown) => Promise<void> } }).matchingStore
      .downloadFiles([spec], {
        urlsFor: () => ['https://matching-store.test/files/held.onnx_data'],
        fetchImpl,
        // Well past the short hold below, which a slow run can stretch.
        keepHeldMs: 3000,
        gate: {
          held: () => gate.held,
          released: () => (gate.held ? new Promise<void>((resolve) => gate.waiters.push(resolve)) : Promise.resolve()),
        },
        onProgress: (p: { received: number }) => {
          w.progress = p.received;
          if (gate.holds < plan.length && p.received >= plan[gate.holds]) {
            gate.holds++;
            gate.held = true;
          }
        },
      })
      .then(() => 'done', (error: Error) => `failed: ${error.message}`);
  }, [spec, plan] as const);

  const served = () => page.evaluate(() => (window as unknown as { served: { opens: number[]; pulls: number; cancels: number } }).served);
  const heldFor = (n: number) =>
    page.waitForFunction((n) => {
      const gate = (window as unknown as { gate: { held: boolean; holds: number } }).gate;
      return gate.held && gate.holds === n;
    }, n);
  const release = () => page.evaluate(() => (window as unknown as { release: () => void }).release());

  // A short hold: no more of the file is taken, and the same connection carries on.
  await heldFor(1);
  const before = await served();
  await page.waitForTimeout(500);
  const during = await served();
  expect(during.pulls - before.pulls).toBeLessThanOrEqual(1);
  expect(during.opens).toEqual([0]);
  expect(during.cancels).toBe(0);
  await release();

  // Three long holds: each lets the connection go and carries on from the
  // last whole piece once released.
  const resumes: number[] = [];
  for (const [n, from] of [[2, PIECE], [3, PIECE], [4, 2 * PIECE]]) {
    await heldFor(n);
    const cancels = (await served()).cancels;
    await page.waitForFunction((cancels) => (window as unknown as { served: { cancels: number } }).served.cancels > cancels, cancels, { timeout: 10_000 });
    const opens = (await served()).opens.length;
    await release();
    await page.waitForFunction((opens) => (window as unknown as { served: { opens: number[] } }).served.opens.length > opens, opens);
    resumes.push((await served()).opens.at(-1)!);
    expect(resumes.at(-1)).toBe(from);
  }

  expect(await page.evaluate(() => (window as unknown as { finished: Promise<string> }).finished)).toBe('done');
  expect((await served()).opens).toEqual([0, ...resumes]);
  const stored = await page.evaluate(async (spec) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const store = (window as any).matchingStore;
    return { state: await store.storedState([spec]), bytes: (await store.readStoredFile(spec)).length };
  }, spec);
  expect(stored).toEqual({ state: { complete: true, received: data.length, total: data.length }, bytes: data.length });
});
