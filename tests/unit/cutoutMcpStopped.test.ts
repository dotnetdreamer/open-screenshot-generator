// An agent's remove_background that runs out of time while its picture is
// still coming starts nothing when the picture arrives: no cut, and no model
// download, whichever `download` it asked for (src/lib/cutout/mcp.ts, the call
// from src/lib/mcp/call.ts). Runs the real module with the cut, the model and
// storage stood in for.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import { runInNewContext } from 'node:vm';
import type { build as Esbuild } from 'esbuild';
import { createMcpCall } from '@/lib/mcp/call';

const { build } = createRequire(path.join(process.cwd(), 'package.json'))('esbuild') as { build: typeof Esbuild };

const STUBS: Record<string, string> = {
  engine: `
    export const NOTHING_TO_CUT = "Every pixel of this picture is see-through, so there's nothing to cut out.";
    export function getCutoutStatus() { return globalThis.testState.status ?? { phase: 'missing', model: { id: 'cpu' }, error: null }; }
    export async function cutoutDownloadWanted() { return globalThis.testState.wanted ?? true; }
    export async function startCutoutDownload() {
      globalThis.testState.downloads += 1;
      // Under way with its first 5 MB, unless a test says otherwise.
      globalThis.testState.status = globalThis.testState.startsAs ?? { phase: 'downloading', model: { id: 'cpu' }, error: null, received: 5242880, total: 98484532 };
    }`,
  queue: `export async function cutPictureFile() {
    globalThis.testState.cuts += 1;
    // A cut that works, after this many that didn't.
    if (globalThis.testState.failsFirst !== undefined && globalThis.testState.cuts > globalThis.testState.failsFirst) {
      return { picture: new Blob(['cut']), width: 1, height: 1, mask: new Blob([]), maskBytes: new Uint8Array(1), thumb: new ArrayBuffer(0), rect: { x: 0, y: 0, width: 1, height: 1 }, settings: {}, engine: 'model', source: { rgba: new Uint8ClampedArray(4), width: 1, height: 1, hasAlpha: false } };
    }
    // What the cut leaves the model's state at, when it changes it.
    if (globalThis.testState.statusAfterCut) globalThis.testState.status = globalThis.testState.statusAfterCut;
    // By default the cut failed for want of the model, as cutPicture marks it.
    throw Object.assign(new Error(globalThis.testState.cutError ?? 'no model'), globalThis.testState.cutError ? {} : { needsModel: true });
  }`,
  library: `
    export async function addLibraryImageFromMedia() { throw new Error('not here'); }
    export async function deleteLibraryImage() {}
    export async function getLibraryImage() { return undefined; }
    export async function listLibraryImages() { return []; }
    export async function markLibraryImagePlaced() {}
    export function refOf() { return null; }`,
  add: `export async function addPictureBlob() { throw new Error('not here'); }`,
  picture: `export async function encodeRgba() { return new Blob([]); }`,
  database: `export const db = { media: { put: async () => { globalThis.testState.writes += 1; }, delete: async () => {} } };`,
  mediaStore: `
    export const ASSET_REF_PREFIX = 'asset:';
    export function assetIdFromRef(ref) { return ref.slice(6); }
    export async function getMediaAsset() { return undefined; }`,
};

const source = build({
  entryPoints: ['src/lib/cutout/mcp.ts'],
  absWorkingDir: process.cwd(),
  bundle: true,
  format: 'cjs',
  platform: 'node',
  write: false,
  alias: { '@': path.join(process.cwd(), 'src') },
  plugins: [
    {
      name: 'cutout-mcp-stubs',
      setup(builder) {
        builder.onResolve({ filter: /^(\.\/(engine|queue|library|add|picture)|@\/database|@\/lib\/mediaStore)$/ }, (args) => ({
          path: args.path.replace(/^.*\//, ''),
          namespace: 'stub',
        }));
        builder.onLoad({ filter: /.*/, namespace: 'stub' }, (args) => ({ contents: STUBS[args.path], loader: 'js' }));
      },
    },
  ],
}).then((result) => result.outputFiles![0].text);

async function cutoutMcp(cutError?: string, more: Record<string, unknown> = {}) {
  const state = { cuts: 0, downloads: 0, writes: 0, ...(cutError ? { cutError } : {}), ...more };
  let release: () => void = () => undefined;
  const arrives = new Promise<void>((done) => (release = done));
  const module = { exports: {} as Record<string, unknown> };
  runInNewContext(await source, {
    module,
    exports: module.exports,
    process,
    console,
    setTimeout,
    clearTimeout,
    Blob,
    testState: state,
    fetch: async () => {
      await arrives;
      return { ok: true, blob: async () => new Blob(['picture']) };
    },
  });
  return { api: module.exports as unknown as typeof import('@/lib/cutout/mcp'), state, release: () => release() };
}

const flush = async () => {
  for (let i = 0; i < 10; i++) await new Promise((done) => setImmediate(done));
};

test('a remove_background that ran out of time while its picture came cuts nothing and downloads no model', async () => {
  for (const download of [true, false]) {
    const { api, state, release } = await cutoutMcp();
    const call = createMcpCall(Date.now() + 8_000);
    const host = { findImage: () => { throw new Error('no element'); }, replaceImage: () => { throw new Error('no element'); } };
    const asked = api.removeBackgroundForMcp({ source: 'https://pictures.example/slow.png', download }, host, call);
    await flush();
    await call.stop();
    release();
    await assert.rejects(asked, (error: Error) => error.name === 'McpCallStopped', `download: ${download}`);
    await flush();
    assert.deepEqual(state, { cuts: 0, downloads: 0, writes: 0 }, `download: ${download}`);
  }
});

test('one still running when its picture comes goes on to cut it, and asks for the model when it is missing', async () => {
  const { api, state, release } = await cutoutMcp();
  const call = createMcpCall(Date.now() + 8_000);
  const host = { findImage: () => { throw new Error('no element'); }, replaceImage: () => { throw new Error('no element'); } };
  const asked = api.removeBackgroundForMcp({ source: 'https://pictures.example/slow.png', download: false }, host, call);
  release();
  await assert.rejects(asked, /downloading for the first time/);
  await flush();
  assert.equal(state.cuts, 1);
  assert.equal(state.downloads, 1);
});

test('a picture see-through all over asks for no model: the cut\'s own words come back', async () => {
  const words = "Every pixel of this picture is see-through, so there's nothing to cut out.";
  const { api, state, release } = await cutoutMcp(words);
  const host = { findImage: () => { throw new Error('no element'); }, replaceImage: () => { throw new Error('no element'); } };
  const asked = api.removeBackgroundForMcp({ source: 'https://pictures.example/clear.png', download: false }, host, createMcpCall(Date.now() + 8_000));
  release();
  await assert.rejects(asked, (error: Error) => error.message === words);
  await flush();
  assert.equal(state.cuts, 1);
  assert.equal(state.downloads, 0, 'no download for a picture no model can cut');
});

test("a file that isn't a picture asks for no model: the cut's own words come back", async () => {
  const words = "That file isn't a photo the app can open. Use a PNG, JPG, WebP or HEIC file";
  const { api, state, release } = await cutoutMcp(words);
  const host = { findImage: () => { throw new Error('no element'); }, replaceImage: () => { throw new Error('no element'); } };
  const asked = api.removeBackgroundForMcp({ source: 'https://pictures.example/broken.png', download: false }, host, createMcpCall(Date.now() + 8_000));
  release();
  await assert.rejects(asked, (error: Error) => error.message === words);
  await flush();
  assert.equal(state.downloads, 0, 'no download for a file no model can open');
});

test('a model the app called ready and the cut found broken is downloaded, from the state the cut left', async () => {
  // Its record said whole, so the app called it ready; the cut found a piece
  // gone and forgot it. The state read before the cut had the agent told to
  // download it by hand, and nothing was fetched.
  const { api, state, release } = await cutoutMcp(undefined, {
    status: { phase: 'ready', model: { id: 'cpu' }, error: null },
    statusAfterCut: { phase: 'missing', model: { id: 'cpu' }, error: null },
  });
  const host = { findImage: () => { throw new Error('no element'); }, replaceImage: () => { throw new Error('no element'); } };
  const asked = api.removeBackgroundForMcp({ source: 'https://pictures.example/photo.png', download: false }, host, createMcpCall(Date.now() + 8_000));
  release();
  await assert.rejects(asked, /downloading for the first time/);
  await flush();
  assert.equal(state.downloads, 1);
});

test('a cut that failed with the model and its engine both here announces no download', async () => {
  const { api, state, release } = await cutoutMcp(undefined, { wanted: false });
  const host = { findImage: () => { throw new Error('no element'); }, replaceImage: () => { throw new Error('no element'); } };
  const asked = api.removeBackgroundForMcp({ source: 'https://pictures.example/photo.png', download: false }, host, createMcpCall(Date.now() + 8_000));
  release();
  await assert.rejects(asked, (error: Error) => error.message === 'no model');
  await flush();
  assert.equal(state.downloads, 0, 'nothing to fetch, so nothing said to be coming');
});

test('a call while the download is under way says how far it got, and starts nothing', async () => {
  const { api, state, release } = await cutoutMcp(undefined, {
    status: { phase: 'downloading', model: { id: 'cpu' }, error: null, received: 40_000_000, total: 98_484_532 },
  });
  const host = { findImage: () => { throw new Error('no element'); }, replaceImage: () => { throw new Error('no element'); } };
  const asked = api.removeBackgroundForMcp({ source: 'https://pictures.example/photo.png', download: false }, host, createMcpCall(Date.now() + 8_000));
  release();
  await assert.rejects(asked, (error: Error) => error.message === 'The cut-out model is still downloading (38 MB of 94 MB). Call remove_background again in a minute.');
  await flush();
  assert.equal(state.downloads, 0);
});

test('a download that ends as it starts, offline, gives its own words, not a download said to be coming', async () => {
  const offline = 'Removing backgrounds needs a one-time download. Connect to the internet and try again';
  const { api, state, release } = await cutoutMcp(undefined, { startsAs: { phase: 'failed', model: { id: 'cpu' }, error: offline, received: 0, total: 98_484_532 } });
  const host = { findImage: () => { throw new Error('no element'); }, replaceImage: () => { throw new Error('no element'); } };
  const asked = api.removeBackgroundForMcp({ source: 'https://pictures.example/photo.png', download: false }, host, createMcpCall(Date.now() + 8_000));
  release();
  await assert.rejects(asked, (error: Error) => error.message === offline);
  await flush();
  assert.equal(state.downloads, 1, 'it was tried');
});

test('a download done while the call waited for its first bytes gets the cut, not "call again"', async () => {
  const { api, state, release } = await cutoutMcp(undefined, { failsFirst: 1, startsAs: { phase: 'ready', model: { id: 'cpu' }, error: null, received: 0, total: 0 } });
  const host = { findImage: () => { throw new Error('no element'); }, replaceImage: () => { throw new Error('no element'); } };
  const asked = api.removeBackgroundForMcp({ source: 'https://pictures.example/photo.png', download: false, saveToMyImages: false }, host);
  release();
  const cut = await asked;
  assert.equal(cut.engine, 'model');
  assert.equal(state.cuts, 2, 'cut again once the model was here');
  assert.equal(state.downloads, 1);
  assert.equal(state.writes, 1);
});

test('a download with nothing back after 15 seconds is not said to be coming', async () => {
  const { api, state, release } = await cutoutMcp(undefined, { startsAs: { phase: 'downloading', model: { id: 'cpu' }, error: null, received: 0, total: 98_484_532 } });
  const host = { findImage: () => { throw new Error('no element'); }, replaceImage: () => { throw new Error('no element'); } };
  const asked = api.removeBackgroundForMcp({ source: 'https://pictures.example/photo.png', download: false }, host, createMcpCall(Date.now() + 8_000));
  release();
  await assert.rejects(
    asked,
    (error: Error) =>
      error.message ===
      "The cut-out model's download started, but nothing has arrived in 15 seconds. Check the internet connection, then call remove_background again in a minute."
  );
  await flush();
  assert.equal(state.downloads, 1);
});
