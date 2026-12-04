// Cuts started together while the model downloads (src/lib/cutout/queue.ts):
// each one waits for the download out of the line of cuts, and the worker
// keeps four pictures. Five photos the Properties panel was cutting had the
// first one's picture gone from the worker when its turn came back, and it
// failed with "That picture is no longer open". Runs the real queue, engine
// and line, with the worker, the storage and the canvas stood in for.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import { runInNewContext } from 'node:vm';
import type { build as Esbuild } from 'esbuild';
import type { WorkerRequest } from '@/lib/cutout/worker/protocol';
import { NOT_OPEN } from '@/lib/cutout/worker/protocol';

const { build } = createRequire(path.join(process.cwd(), 'package.json'))('esbuild') as { build: typeof Esbuild };

const STUBS: Record<string, string> = {
  './modelStore': `
    export const PIECE_MISSING = 'Part of the download is missing. Download it again';
    export async function hasModel() { return globalThis.testState.cached; }
    export async function storedModels() { return []; }
    export async function deleteModel() {}`,
  './vision': `
    export const VISION_SIDE = 2048;
    export async function visionAvailable() { return false; }
    export async function visionMask() { throw new Error('no Vision here'); }`,
  // Each photo is one pixel whose red says which photo it is.
  './picture': `
    export async function decodePicture(blob) {
      return { rgba: new Uint8ClampedArray([Number(await blob.text()), 0, 0, 255]), width: 1, height: 1, hasAlpha: false };
    }
    export async function encodeRgba() { return new Blob(['picture']); }
    export async function encodeMask() { return new Blob(['mask']); }
    export async function thumbnailOf() { return new Blob(['thumb']); }
    export function workingSize(width, height) { return { width, height }; }
    export function scaleRgba(rgba) { return rgba; }`,
  './library': `
    export async function getLibraryImage() { return undefined; }
    export function isOutOfRoom() { return false; }
    export const OUT_OF_ROOM = 'Out of room';
    export async function photoOf() { return null; }
    export class PictureChangedError extends Error {}
    export async function saveLibraryCut() {}
    export async function setLibraryImageState() {}
    export async function settleUnfinishedImage() { return false; }
    export async function stillUnfinished() { return false; }
    export async function unfinishedLibraryImages() { return []; }`,
};

const source = build({
  entryPoints: ['src/lib/cutout/queue.ts'],
  absWorkingDir: process.cwd(),
  bundle: true,
  format: 'cjs',
  platform: 'node',
  write: false,
  alias: { '@': path.join(process.cwd(), 'src') },
  plugins: [{
    name: 'cutout-overlap-io',
    setup(builder) {
      builder.onResolve({ filter: /^\.\/(modelStore|vision|picture|library)$/ }, ({ path: name }) => ({ path: name, namespace: 'overlap-test' }));
      builder.onLoad({ filter: /.*/, namespace: 'overlap-test' }, ({ path: name }) => ({ contents: STUBS[name], loader: 'js' }));
    },
  }],
}).then((result) => result.outputFiles![0].text);

/** The real queue, with a worker that keeps four pictures and lets the one used longest ago go, as cutoutWorker.ts does. */
async function cuts() {
  const state = { cached: false };
  const images = new Map<string, number>();
  const log: string[] = [];
  const modelCuts: number[] = [];
  const held: Array<() => void> = [];
  let most = 0;
  class TestWorker {
    onmessage: ((event: { data: unknown }) => void) | null = null;
    postMessage(request: WorkerRequest) {
      const done = (result: unknown) => queueMicrotask(() => this.onmessage?.({ data: { id: request.id, type: 'done', result } }));
      const fail = (error: string) => queueMicrotask(() => this.onmessage?.({ data: { id: request.id, type: 'failed', error } }));
      log.push(request.type);
      switch (request.type) {
        case 'image': {
          images.delete(request.key);
          images.set(request.key, new Uint8ClampedArray(request.rgba)[0]);
          while (images.size > 4) images.delete(images.keys().next().value as string);
          most = Math.max(most, images.size);
          done(null);
          return;
        }
        case 'forget':
          images.delete(request.key);
          done(null);
          return;
        case 'cut': {
          const photo = images.get(request.key);
          if (photo === undefined) return fail(NOT_OPEN);
          images.delete(request.key);
          images.set(request.key, photo);
          // A photo: nothing for the colour cut.
          if (!request.useModel) return fail('NO_ENGINE');
          modelCuts.push(photo);
          return done({ mask: new Uint8Array([255]).buffer, width: 1, height: 1, engine: 'model', flat: false, ms: 0 });
        }
        case 'render':
          if (!images.has(request.key)) return fail(NOT_OPEN);
          return done({ rgba: new Uint8Array(4).buffer, width: 1, height: 1, rect: { x: 0, y: 0, width: 1, height: 1 } });
        case 'download':
          held.push(() => {
            state.cached = true;
            done(null);
          });
          return;
        case 'load':
          return state.cached ? done({ device: 'wasm', ms: 0 }) : fail('Model download is incomplete');
        default:
          return done(null);
      }
    }
  }
  const stored = new Map<string, string>();
  const module = { exports: {} };
  runInNewContext(await source, {
    module,
    exports: module.exports,
    process,
    console: { ...console, error: () => undefined },
    queueMicrotask,
    AbortController,
    setTimeout,
    clearTimeout,
    Uint8Array,
    Uint8ClampedArray,
    DOMException,
    Blob,
    Worker: TestWorker,
    navigator: {},
    window: { localStorage: { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => stored.set(key, value) } },
    WebAssembly,
    testState: state,
  });
  return {
    queue: module.exports as typeof import('@/lib/cutout/queue'),
    images,
    log,
    modelCuts,
    held,
    most: () => most,
  };
}

const settle = async () => {
  for (let i = 0; i < 20; i++) await new Promise<void>((resolve) => setImmediate(resolve));
};

test('five photos cut together while the model downloads are all cut once it is here, in the order they came', async () => {
  const run = await cuts();
  const started = [1, 2, 3, 4, 5].map((photo) => run.queue.cutPictureFile(new Blob([String(photo)]), { download: true }));
  const outcomes = Promise.allSettled(started);
  // Every one of them waiting for the download, out of line.
  for (let i = 0; i < 50 && run.log.filter((type) => type === 'forget').length < 5; i++) await settle();
  assert.equal(run.log.filter((type) => type === 'download').length, 1, 'one download for all five');
  assert.equal(run.images.size, 0, 'the worker holds none of their pictures while they wait');

  run.held.forEach((finish) => finish());
  const results = await outcomes;
  assert.deepEqual(
    results.map((result) => (result.status === 'fulfilled' ? result.value.engine : (result.reason as Error).message)),
    ['model', 'model', 'model', 'model', 'model']
  );
  assert.deepEqual(run.modelCuts, [1, 2, 3, 4, 5], 'cut in the order they came');
  assert.equal(run.most(), 1, 'one picture in the worker at a time');
});
