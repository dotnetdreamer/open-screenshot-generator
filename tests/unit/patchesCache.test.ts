// Run the dependency check against a scratch install with its own webpack cache.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const script = path.join(process.cwd(), 'scripts', 'patches-cache.mjs');
const installed = 'node_modules/pkg/es/util.js';

function writePatch(root: string, name: string, body: string) {
  const bytes = Buffer.from(body);
  const id = createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex').slice(0, 7);
  fs.writeFileSync(path.join(root, 'patches', name), `diff --git a/${installed} b/${installed}\nindex 1234567..${id} 100644\n`);
}

function scratchRepo(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'osg-patches-cache-'));
  fs.mkdirSync(path.join(root, 'scripts'));
  fs.copyFileSync(script, path.join(root, 'scripts', 'patches-cache.mjs'));
  fs.mkdirSync(path.join(root, 'patches'));
  writePatch(root, 'pkg+1.0.0.patch', 'patched\n');
  fs.mkdirSync(path.join(root, 'node_modules', 'pkg', 'es'), { recursive: true });
  fs.writeFileSync(path.join(root, installed), 'patched\n');
  return root;
}

function warmCache(root: string): string {
  const marker = path.join(root, '.next', 'cache', 'webpack', 'client-production', '0.pack');
  fs.mkdirSync(path.dirname(marker), { recursive: true });
  fs.writeFileSync(marker, 'old build');
  return marker;
}

const run = (root: string) => execFileSync(process.execPath, [path.join(root, 'scripts', 'patches-cache.mjs')], { encoding: 'utf8' });

test('a cache from before the first check is dropped once, then kept while nothing changes', () => {
  const root = scratchRepo();
  const marker = warmCache(root);
  run(root);
  assert.equal(fs.existsSync(marker), false, 'no record of what the cache was built with');
  warmCache(root);
  run(root);
  assert.equal(fs.existsSync(marker), true);
  fs.rmSync(root, { recursive: true, force: true });
});

test('a second patch replaces the first expected hash and expires the earlier webpack cache once', () => {
  const root = scratchRepo();
  run(root);
  const marker = warmCache(root);
  writePatch(root, 'pkg+1.0.0+002+next.patch', 'updated\n');
  fs.writeFileSync(path.join(root, installed), 'updated\n');
  run(root);
  assert.equal(fs.existsSync(marker), false);
  warmCache(root);
  run(root);
  assert.equal(fs.existsSync(marker), true);
  fs.rmSync(root, { recursive: true, force: true });
});

test('a recorded install with a restored, edited, or missing file fails before touching the cache', () => {
  const root = scratchRepo();
  run(root);
  const marker = warmCache(root);
  writePatch(root, 'pkg+1.0.0+002+next.patch', 'updated\n');
  for (const content of ['patched\n', 'upstream\n', 'local edit\n', null]) {
    const file = path.join(root, installed);
    if (content === null) fs.unlinkSync(file);
    else fs.writeFileSync(file, content);
    const result = spawnSync(process.execPath, [path.join(root, 'scripts/patches-cache.mjs')], { encoding: 'utf8' });
    assert.equal(result.status, 1);
    assert.ok(result.stderr.includes(installed) && result.stderr.includes('npm ci'));
    assert.equal(fs.existsSync(marker), true);
    assert.equal(fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null, content);
  }
  fs.writeFileSync(path.join(root, installed), 'updated\n');
  run(root);
  assert.equal(fs.existsSync(marker), false);
  fs.rmSync(root, { recursive: true, force: true });
});

test('removing the final patch and its directory expires the old webpack cache', () => {
  const root = scratchRepo();
  run(root);
  const marker = warmCache(root);
  fs.rmSync(path.join(root, 'patches'), { recursive: true });
  run(root);
  assert.equal(fs.existsSync(marker), false);
  warmCache(root);
  run(root);
  assert.equal(fs.existsSync(marker), true);
  fs.rmSync(root, { recursive: true, force: true });
});
