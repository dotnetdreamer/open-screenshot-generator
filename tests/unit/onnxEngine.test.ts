// src/lib/onnxEngine.ts. The background remover shows the engine's size in
// its download (ENGINE_BYTES), which has to be the size of the engine the app
// is built with (scripts/build-cutout.mjs copies it from onnxruntime-web), so
// a version bump that changes the file fails here. And in the desktop app a
// Stop holds the engine's download until a new request lifts it
// (abs_web_files_resume): a request that Stop ended must not lift it after.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { runInNewContext } from 'node:vm';
import type { build as Esbuild } from 'esbuild';
import { ENGINE_BYTES, ENGINE_PATH, onnxRunsHere } from '@/lib/onnxEngine';

test("the engine's size is the size of the file onnxruntime-web ships", () => {
  const require = createRequire(path.join(process.cwd(), 'package.json'));
  const dist = path.dirname(require.resolve('onnxruntime-web/webgpu'));
  const file = path.join(dist, path.basename(ENGINE_PATH));
  assert.equal(fs.statSync(file).size, ENGINE_BYTES);
});

test("onnxruntime runs everywhere but Apple's WebKit, whose compiler takes the page past its memory limit on it", () => {
  const agents: Array<[string, string, number, boolean]> = [
    ['Safari on a Mac', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.5 Safari/605.1.15', 0, false],
    ["the Mac app's web view", 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)', 0, false],
    ['an iPad saying it is a Mac', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.5 Safari/605.1.15', 5, false],
    ['an iPhone', 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.5 Mobile/15E148 Safari/604.1', 5, false],
    ['Chrome on an iPad, WebKit too', 'Mozilla/5.0 (iPad; CPU OS 26_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/143.0.0.0 Mobile/15E148 Safari/604.1', 5, false],
    ['a browser on an iPad saying it is Chrome on a Mac', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36', 5, false],
    ['Chrome on a Mac', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36', 0, true],
    // Read from the installed Chrome as the CLI launches it (puppeteer-core, headless), 2026-12-04.
    ["headless Chrome on a Mac, the CLI's", 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/142.0.0.0 Safari/537.36', 0, true],
    ['Edge on a Mac', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0', 0, true],
    ['Firefox on a Mac', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 15.7; rv:146.0) Gecko/20100101 Firefox/146.0', 0, true],
    ['the Windows app', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0', 0, true],
    ['the Linux app', 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15', 0, true],
  ];
  const own = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  try {
    for (const [who, userAgent, maxTouchPoints, runs] of agents) {
      Object.defineProperty(globalThis, 'navigator', { value: { userAgent, maxTouchPoints }, configurable: true });
      assert.equal(onnxRunsHere(), runs, who);
    }
  } finally {
    if (own) Object.defineProperty(globalThis, 'navigator', own);
    else delete (globalThis as { navigator?: unknown }).navigator;
  }
});

const { build } = createRequire(path.join(process.cwd(), 'package.json'))('esbuild') as { build: typeof Esbuild };
const source = build({
  entryPoints: ['src/lib/onnxEngine.ts'],
  absWorkingDir: process.cwd(),
  bundle: true,
  format: 'cjs',
  platform: 'node',
  write: false,
  alias: { '@': path.join(process.cwd(), 'src') },
}).then((result) => result.outputFiles![0].text);

/**
 * The module in the desktop app. Its answer to which engine files are missing
 * is held until `answerMissing`, unless `holdMissing` is false; with
 * `holdFetch` the engine's download is held until `releaseFetch`, and ends
 * when its request is aborted; with `fetchFails` it fails, offline say; with
 * `holdRelease` the app takes the page's word that a request ended only at
 * `answerRelease`.
 */
let pagesMade = 0;

async function desktopEngine({ holdMissing = true, holdFetch = false, fetchFails = false, holdRelease = false } = {}) {
  /** The name the desktop app gives this page (abs_web_files_page), one per page. */
  const pageName = String(++pagesMade);
  const invokes: string[] = [];
  /** The page each command to the desktop app named, in order. */
  const pages: unknown[] = [];
  const fetches: string[] = [];
  let answerMissing: (paths: string[]) => void = () => undefined;
  let answerRelease: () => void = () => undefined;
  let releaseFetch: () => void = () => undefined;
  const fetchArrives = new Promise<void>((done) => (releaseFetch = done));
  let kept = false;
  const window = {
    __TAURI_INTERNALS__: {
      invoke: async (cmd: string, args?: { page?: unknown }) => {
        if (cmd === 'abs_web_files_page') return pageName;
        invokes.push(cmd);
        if (cmd !== 'abs_web_files_missing') pages.push(args?.page);
        if (cmd === 'abs_web_files_release' && holdRelease) return new Promise((done) => (answerRelease = () => done(null)));
        if (cmd !== 'abs_web_files_missing') return null;
        if (kept) return [];
        if (!holdMissing) return [ENGINE_PATH];
        return new Promise<string[]>((done) => (answerMissing = done));
      },
    },
  };
  const module = { exports: {} as Record<string, unknown> };
  runInNewContext(await source, {
    module,
    exports: module.exports,
    process,
    console,
    setTimeout,
    clearTimeout,
    AbortController,
    window,
    fetch: async (url: string, init?: { signal?: AbortSignal }) => {
      fetches.push(url);
      if (holdFetch) {
        await new Promise<void>((resolve, reject) => {
          void fetchArrives.then(resolve);
          init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
        });
      }
      if (fetchFails) throw new TypeError('Load failed');
      kept = true;
      return { arrayBuffer: async () => new ArrayBuffer(4) };
    },
  });
  return {
    api: module.exports as unknown as typeof import('@/lib/onnxEngine'),
    pageName,
    invokes,
    pages,
    fetches,
    answerMissing: (paths: string[]) => answerMissing(paths),
    answerRelease: () => answerRelease(),
    releaseFetch: () => releaseFetch(),
  };
}

const settle = () => new Promise<void>((done) => setImmediate(done));

test('a stop while the engine is being looked up keeps its hold: no resume and no download follow', async () => {
  const { api, invokes, fetches, answerMissing } = await desktopEngine();
  const want = new AbortController();
  const here = api.engineHere(want.signal);
  await settle();
  want.abort();
  answerMissing([ENGINE_PATH]);
  assert.equal(await here, false);
  for (let i = 0; i < 5; i++) await settle();
  assert.deepEqual(invokes, ['abs_web_files_missing', 'abs_web_files_stop'], 'no abs_web_files_resume after the Stop');
  assert.deepEqual(fetches, []);

  // A new request is what lifts the hold, and then downloads.
  const again = api.engineHere();
  await settle();
  answerMissing([ENGINE_PATH]);
  assert.equal(await again, true);
  assert.deepEqual(invokes.slice(2), ['abs_web_files_missing', 'abs_web_files_resume', 'abs_web_files_release', 'abs_web_files_missing']);
  assert.equal(fetches.length, 1);
});

test('callers share one download, and it stops only when none of them wants it any more', async () => {
  // The background remover and Quick start both want the engine; one stops.
  const { api, invokes, fetches, releaseFetch } = await desktopEngine({ holdMissing: false, holdFetch: true });
  const remover = new AbortController();
  const quickStart = new AbortController();
  const forRemover = api.engineHere(remover.signal);
  const forQuickStart = api.engineHere(quickStart.signal);
  for (let i = 0; i < 5; i++) await settle();
  assert.equal(fetches.length, 1, 'one download for both');
  remover.abort();
  assert.equal(await forRemover, false, 'the one that stopped hears so at once');
  for (let i = 0; i < 5; i++) await settle();
  assert.ok(!invokes.includes('abs_web_files_stop'), 'the download goes on for the other');
  releaseFetch();
  assert.equal(await forQuickStart, true);

  // Once the last one stops, the download stops, in the desktop app too.
  const alone = await desktopEngine({ holdMissing: false, holdFetch: true });
  const only = new AbortController();
  const forOnly = alone.api.engineHere(only.signal);
  for (let i = 0; i < 5; i++) await settle();
  only.abort();
  assert.equal(await forOnly, false);
  for (let i = 0; i < 5; i++) await settle();
  assert.ok(alone.invokes.includes('abs_web_files_stop'));
});

test('a download that ends lets go of the engine in the desktop app, so this window never holds up another one\'s Stop', async () => {
  // With the engine or without it (offline), it says its request ended.
  for (const fetchFails of [false, true]) {
    const { api, invokes } = await desktopEngine({ holdMissing: false, fetchFails });
    assert.equal(await api.engineHere(), !fetchFails);
    assert.deepEqual(
      invokes,
      ['abs_web_files_missing', 'abs_web_files_resume', 'abs_web_files_release', 'abs_web_files_missing'],
      fetchFails ? 'failed' : 'downloaded'
    );
  }
  // One that was stopped doesn't: its stop let go already.
  const stopped = await desktopEngine({ holdMissing: false, holdFetch: true });
  const want = new AbortController();
  const here = stopped.api.engineHere(want.signal);
  for (let i = 0; i < 5; i++) await settle();
  want.abort();
  assert.equal(await here, false);
  for (let i = 0; i < 5; i++) await settle();
  assert.ok(stopped.invokes.includes('abs_web_files_stop'));
  assert.ok(!stopped.invokes.includes('abs_web_files_release'));
});

test("a try again's resume reaches the desktop app after the last download's release", async () => {
  const { api, invokes, answerRelease } = await desktopEngine({ holdMissing: false, fetchFails: true, holdRelease: true });
  assert.equal(await api.engineHere(), false);
  const again = api.engineHere();
  for (let i = 0; i < 5; i++) await settle();
  assert.deepEqual(invokes.slice(4), ['abs_web_files_missing'], 'no resume while the release is on its way');
  answerRelease();
  for (let i = 0; i < 5; i++) await settle();
  assert.deepEqual(invokes.slice(4, 6), ['abs_web_files_missing', 'abs_web_files_resume']);
  answerRelease();
  assert.equal(await again, false);
});

test('every word to the desktop app gives the name the app gave this page, so a reload is another page', async () => {
  const { api, invokes, pages, pageName } = await desktopEngine({ holdMissing: false });
  assert.equal(await api.engineHere(), true);
  const stopped = await desktopEngine({ holdMissing: false, holdFetch: true });
  const want = new AbortController();
  const here = stopped.api.engineHere(want.signal);
  for (let i = 0; i < 5; i++) await settle();
  want.abort();
  assert.equal(await here, false);
  for (let i = 0; i < 5; i++) await settle();
  assert.deepEqual(invokes.filter((cmd) => cmd !== 'abs_web_files_missing'), ['abs_web_files_resume', 'abs_web_files_release']);
  assert.deepEqual(stopped.invokes.filter((cmd) => cmd !== 'abs_web_files_missing'), ['abs_web_files_resume', 'abs_web_files_stop']);
  assert.deepEqual(pages, [pageName, pageName], 'the name the app gave it, on resume and release');
  assert.deepEqual(stopped.pages, [stopped.pageName, stopped.pageName], 'and on resume and stop');
  assert.notEqual(pageName, stopped.pageName, 'each page has its own');
});

test('at start-up the engine is fetched as this page\'s want, apart from the pictures, and let go of when the editor goes', async () => {
  const { api, invokes, fetches } = await desktopEngine({ holdMissing: false, holdFetch: true });
  const pictures: string[][] = [];
  const editor = new AbortController();
  const done = api.prefetchSavedWork([ENGINE_PATH, '/data/projects/a.png', 7], async (paths) => void pictures.push(paths), editor.signal);
  for (let i = 0; i < 5; i++) await settle();
  assert.deepEqual(pictures, [['/data/projects/a.png']], 'the pictures, without the engine');
  assert.ok(invokes.includes('abs_web_files_resume'), 'the engine is this page\'s want');
  assert.equal(fetches.length, 1);
  editor.abort();
  await done;
  for (let i = 0; i < 5; i++) await settle();
  assert.ok(invokes.includes('abs_web_files_stop'), 'and let go of when the editor goes');

  // With the engine here already, only the pictures.
  const kept = await desktopEngine({ holdMissing: false });
  await kept.api.prefetchSavedWork(['/data/projects/b.png'], async () => undefined);
  assert.deepEqual(kept.invokes, []);
});

test('a download that ends with the engine here tells the rest of the page, so its other users stop offering it', async () => {
  // Downloaded now: told once.
  const fresh = await desktopEngine({ holdMissing: false });
  let told = 0;
  const stop = fresh.api.onEngineKept(() => void (told += 1));
  assert.equal(await fresh.api.engineHere(), true);
  assert.equal(told, 1);
  // Here already: nothing new to tell.
  assert.equal(await fresh.api.engineHere(), true);
  assert.equal(told, 1);
  stop();
  // A download that failed tells nobody.
  const offline = await desktopEngine({ holdMissing: false, fetchFails: true });
  let toldOffline = 0;
  offline.api.onEngineKept(() => void (toldOffline += 1));
  assert.equal(await offline.api.engineHere(), false);
  assert.equal(toldOffline, 0);
});

