import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { waitForFiles } from '../../cli/src/commands/render';
import { isPartialDownload, unaskedFilesFix } from '../../cli/src/downloads';

const ISSUES = 'https://github.com/dotnetdreamer/open-screenshot-generator/issues';

test('a file the browser numbered beside an old one asks for a clean output directory', () => {
  const fix = unaskedFilesFix(['01_Duel_iPhone.png', '02_Map_iPhone.png'], ['01_Duel_iPhone (1).png', '02_Map_iPhone (2).png'], 60);
  assert.match(fix, /^The browser saved 01_Duel_iPhone \(1\)\.png, 02_Map_iPhone \(2\)\.png beside files of the same name/);
  assert.match(fix, /Clear the output directory, or render into a fresh --out\.$/);
  assert.ok(!fix.includes(ISSUES));
});

test('a name the browser spelled another way asks for a report, not a clean directory', () => {
  // What the CLI saw before the editor spelled names the way Chrome saves them.
  const fix = unaskedFilesFix(['01_Duel_(2)_|_Yes_iPhone.png'], ['01_Duel_(2)___Yes_iPhone.png'], 60);
  assert.match(fix, /^The browser saved 01_Duel_\(2\)___Yes_iPhone\.png under names the export did not report\./);
  assert.ok(fix.includes(`Please report this at ${ISSUES} with these names.`));
  assert.ok(!fix.includes('Clear the output directory'));
});

test('a numbered copy of a file that did arrive, or of nothing asked for, is not a leftover', () => {
  // "(1)" only means "the folder held this name" when that name never arrived.
  const fix = unaskedFilesFix(['02_Map_iPhone.png'], ['01_Duel_iPhone (1).png', 'photo (1).jpg'], 60);
  assert.ok(!fix.includes('Clear the output directory'));
  assert.match(fix, /^The browser saved 01_Duel_iPhone \(1\)\.png, photo \(1\)\.jpg under names the export did not report\./);
});

test('both kinds at once get both fixes, the leftover first', () => {
  const fix = unaskedFilesFix(
    ['01_Duel_iPhone.png', '02_Yes?_iPhone.png'],
    ['01_Duel_iPhone (1).png', '02_Yes__iPhone.png'],
    60
  );
  const numbered = fix.indexOf('01_Duel_iPhone (1).png beside files of the same name');
  const renamed = fix.indexOf('02_Yes__iPhone.png under names the export did not report');
  assert.ok(numbered >= 0 && renamed > numbered, fix);
  assert.ok(fix.includes('Clear the output directory') && fix.includes(ISSUES));
});

test('a numbered name with dots before its extension, or none at all, is read as numbered', () => {
  assert.match(unaskedFilesFix(['en.v2_Duel.mp4'], ['en.v2_Duel (3).mp4'], 60), /Clear the output directory/);
  assert.match(unaskedFilesFix(['README'], ['README (1)'], 60), /Clear the output directory/);
});

test('a download the browser had not finished asks for a longer wait, not a report', () => {
  const fix = unaskedFilesFix(['01_Duel_iPhone.png'], ['01_Duel_iPhone.png.crdownload'], 90);
  assert.equal(
    fix,
    'The browser had not finished saving 01_Duel_iPhone.png.crdownload when osg stopped waiting. Raise --timeout above 90s.'
  );
  assert.ok(!fix.includes('whole') && !fix.includes(ISSUES) && !fix.includes('Clear the output directory'));
});

test('every name a browser gives an unfinished download is read as one', () => {
  for (const name of ['01_Duel.png.crdownload', 'Unconfirmed 412093.crdownload', '01_Duel.mp4.part', 'X.PNG.CRDOWNLOAD']) {
    assert.ok(isPartialDownload(name), name);
  }
  for (const name of ['01_Duel.png', '01_Duel (1).png', 'crdownload.png', '01_partial.png']) {
    assert.ok(!isPartialDownload(name), name);
  }
});

test('an unfinished download beside a renamed file gets both fixes, the wait first', () => {
  const fix = unaskedFilesFix(
    ['01_Duel_iPhone.png', '02_Yes?_iPhone.png'],
    ['02_Yes__iPhone.png', 'Unconfirmed 412093.crdownload'],
    60
  );
  const wait = fix.indexOf('had not finished saving Unconfirmed 412093.crdownload');
  const renamed = fix.indexOf('The browser saved 02_Yes__iPhone.png under names');
  assert.ok(wait >= 0 && renamed > wait, fix);
  assert.ok(!fix.includes('Unconfirmed 412093.crdownload under names'), fix);
});

test('osg render, waiting on a folder that holds only the unfinished download, says to wait longer', async () => {
  // The folder as Chrome leaves it while it is still writing the file.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'osg-partial-'));
  try {
    const since = Date.now();
    fs.writeFileSync(path.join(dir, '01_Setup__Done_1290x2796.png.crdownload'), Buffer.alloc(4096, 1));
    const { written, missing, unexpected } = await waitForFiles(dir, ['01_Setup__Done_1290x2796.png'], { timeoutMs: 600, since });
    assert.deepEqual(written, []);
    assert.deepEqual(missing, ['01_Setup__Done_1290x2796.png']);
    assert.deepEqual(unexpected, ['01_Setup__Done_1290x2796.png.crdownload']);
    const fix = unaskedFilesFix(missing, unexpected, 1);
    assert.match(fix, /^The browser had not finished saving 01_Setup__Done_1290x2796\.png\.crdownload when osg stopped waiting\./);
    assert.ok(!fix.includes('whole') && !fix.includes(ISSUES), fix);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
