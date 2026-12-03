import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

// A previous build patched html-to-image without recording a patch sequence.
// The build preflight must recognize both changes already on disk and an
// installation that still needs the second one. Neither requires npm ci.
test('the PNG patches upgrade an existing install and can run again', (t) => {
  const root = process.cwd();
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'osg-picture-patches-'));
  t.after(() => fs.rmSync(scratch, { recursive: true, force: true }));
  const vendor = 'node_modules/html-to-image';
  const installed = path.join(scratch, vendor);
  fs.cpSync(path.join(root, vendor), installed, {
    recursive: true,
    filter: (name) => path.basename(name) !== '.patch-package.json',
  });
  fs.copyFileSync(path.join(root, 'package.json'), path.join(scratch, 'package.json'));
  const directory = path.join(scratch, 'patches');
  fs.mkdirSync(directory);
  const first = 'html-to-image+1.11.13.patch';
  const second = 'html-to-image+1.11.13+002+embedding-errors.patch';
  const copy = (name: string) => fs.copyFileSync(path.join(root, 'patches', name), path.join(directory, name));
  const apply = (...args: string[]) => execFileSync(process.execPath, [
    path.join(root, 'node_modules/patch-package/index.js'), '--error-on-fail', ...args,
  ], { cwd: scratch, stdio: 'pipe' });

  copy(first);
  copy(second);
  apply();
  const files = ['es/dataurl.js', 'lib/dataurl.js', 'es/types.d.ts', 'lib/types.d.ts', 'es/util.js', 'lib/util.js'];
  const contents = () => files.map((file) => fs.readFileSync(path.join(installed, file), 'utf8'));
  const final = contents();
  assert.ok(final.slice(0, 4).every((text) => text.includes('onResourceFetchError')));

  // Undo only the second patch to recreate the older, already-patched copy.
  fs.unlinkSync(path.join(installed, '.patch-package.json'));
  fs.unlinkSync(path.join(directory, first));
  apply('--reverse');
  assert.ok(contents().slice(0, 4).every((text) => !text.includes('onResourceFetchError')));
  copy(first);
  apply();
  assert.deepEqual(contents(), final);

  // A local copy with both fixes but no sequence record must also build.
  fs.unlinkSync(path.join(installed, '.patch-package.json'));
  apply();
  apply();
  assert.deepEqual(contents(), final);
});
