// patch-package remembers which patches it applied. Check the installed
// files too: a later copy into node_modules can undo a patch while leaving
// that record in place. Webpack caches packages by version, so clear its
// cache when the installed files have changed.
//
//   node scripts/patches-cache.mjs

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const patches = path.join(root, 'patches');
const cache = path.join(root, '.next', 'cache', 'webpack');
const stamp = path.join(root, '.next', 'cache', 'patched-files.sha256');

// An unnumbered patch comes before +002+name.patch for the same package.
function sequence(name) {
  return Number(name.match(/\+(\d+)(?:\+[^+]+)?\.patch$/)?.[1] ?? 0);
}

const expected = new Map();
const names = fs.existsSync(patches) ? fs.readdirSync(patches).filter((name) => name.endsWith('.patch')) : [];
names.sort((a, b) => sequence(a) - sequence(b) || a.localeCompare(b));
for (const name of names) {
  const patch = fs.readFileSync(path.join(patches, name), 'utf8');
  const sections = patch.split(/^diff --git /m).slice(1);
  if (!sections.length) throw new Error(`No file changes found in ${name}.`);
  for (const section of sections) {
    const file = section.match(/^a\/.+ b\/(.+?)\r?\n/)?.[1];
    const id = section.match(/^index [0-9a-f]+\.\.([0-9a-f]{4,40})(?: [0-7]+)?\r?$/m)?.[1];
    if (!file || !id) throw new Error(`Missing file path or Git blob hash in ${name}.`);
    expected.set(file, id);
  }
}

const hash = createHash('sha256');
for (const [file, id] of expected) {
  const where = path.join(root, file);
  const bytes = fs.existsSync(where) ? fs.readFileSync(where) : null;
  const actual = bytes === null
    ? '0000000000000000000000000000000000000000'
    : createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
  if (!actual.startsWith(id)) {
    throw new Error(`Installed file ${file} differs from the checked-in patches. Run npm ci to reinstall the dependencies.`);
  }
  hash.update(`${file}\0${actual}\0`);
}
const now = hash.digest('hex');
const before = fs.existsSync(stamp) ? fs.readFileSync(stamp, 'utf8').trim() : '';

if (now !== before) {
  if (fs.existsSync(cache)) {
    fs.rmSync(cache, { recursive: true, force: true });
    console.log('Patched packages changed since the last build, so .next/cache/webpack was cleared.');
  }
  fs.mkdirSync(path.dirname(stamp), { recursive: true });
  fs.writeFileSync(stamp, `${now}\n`);
}
