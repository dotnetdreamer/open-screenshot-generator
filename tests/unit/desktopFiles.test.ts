// What the desktop app downloads instead of carrying (scripts/desktop-files.mjs),
// and the App Store build keeping the background remover's engine inside
// (guideline 2.5.2).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { ENGINE, downloadKind, engineAddressFor } from '../../scripts/desktop-files.mjs';

test('template and library pictures download, and the engine too outside the App Store', () => {
  assert.equal(downloadKind('data/projects/amoura-dating-screen-1.png'), 'template');
  assert.equal(downloadKind('data/projects/previews/amoura-dating.jpg'), 'template');
  assert.equal(downloadKind('elements/images/touch/touch-as451105828.png'), 'library');
  assert.equal(downloadKind(ENGINE), 'engine');
  assert.equal(downloadKind(ENGINE, { appStore: true }), null);
  assert.equal(downloadKind('elements/images/touch/touch-as451105828.png', { appStore: true }), 'library');
  for (const carried of [
    'elements/images/badges/app-store.svg',
    'elements/image-thumbs/touch/touch-as451105828.png',
    'elements/device-3d/iphone-leaning-right-white.png',
    'data/projects/amoura-dating.json',
    'cutout/ort/ort-wasm-simd-threaded.asyncify.mjs',
    'cutout/cutout-worker.js',
    'index.html',
  ]) {
    assert.equal(downloadKind(carried), null, carried);
  }
});

test('the App Store build runs the same build with --app-store', () => {
  const read = (name: string) => JSON.parse(fs.readFileSync(path.join(process.cwd(), 'src-tauri', name), 'utf8'));
  const base = read('tauri.conf.json').build.beforeBuildCommand;
  assert.match(base, /node scripts\/desktop-files\.mjs$/);
  assert.equal(read('tauri.appstore.conf.json').build.beforeBuildCommand, `${base} --app-store`);
});

const ADDRESS = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/ort-wasm-simd-threaded.asyncify.wasm';

test("the engine's address comes from the package that was found, through linked folders too", () => {
  const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'osg-engine-')));
  const store = path.join(scratch, 'store', 'onnxruntime-web');
  fs.mkdirSync(path.join(store, 'dist'), { recursive: true });
  fs.writeFileSync(path.join(store, 'package.json'), JSON.stringify({ name: 'onnxruntime-web', version: '1.31.1', exports: { './webgpu': './dist/ort.webgpu.js' } }));
  fs.writeFileSync(path.join(store, 'dist', 'ort.webgpu.js'), '');
  const checkout = (name: string) => {
    const dir = path.join(scratch, name);
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, 'package.json'), '{}');
    return dir;
  };

  const plain = checkout('plain');
  fs.mkdirSync(path.join(plain, 'node_modules'));
  fs.cpSync(store, path.join(plain, 'node_modules', 'onnxruntime-web'), { recursive: true });
  assert.equal(engineAddressFor(plain), ADDRESS, 'a plain install');

  // The package linked into node_modules, as some package managers do.
  const linked = checkout('linked');
  fs.mkdirSync(path.join(linked, 'node_modules'));
  fs.symlinkSync(store, path.join(linked, 'node_modules', 'onnxruntime-web'), 'dir');
  assert.equal(engineAddressFor(linked), ADDRESS, 'a linked package');

  // A whole node_modules linked from another checkout, as a worktree's is.
  const worktree = checkout('worktree');
  fs.symlinkSync(path.join(linked, 'node_modules'), path.join(worktree, 'node_modules'), 'dir');
  assert.equal(engineAddressFor(worktree), ADDRESS, 'a linked node_modules');
  fs.rmSync(scratch, { recursive: true, force: true });
});

test("this checkout's engine address names the installed version", () => {
  const installed = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'node_modules', 'onnxruntime-web', 'package.json'), 'utf8'));
  assert.equal(engineAddressFor(process.cwd()), `https://cdn.jsdelivr.net/npm/onnxruntime-web@${installed.version}/dist/ort-wasm-simd-threaded.asyncify.wasm`);
});
