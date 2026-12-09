// src/lib/pngSize.ts: an agent's export reports the size of the PNG it made,
// read from the file's header, so a fractional scale reports what the canvas
// really drew rather than the size rounded.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pngSize } from '@/lib/pngSize';

const sharp = createRequire(path.join(process.cwd(), 'package.json'))('sharp') as typeof import('sharp');

test('reads the width and height a PNG has', async () => {
  for (const [width, height] of [[301, 655], [1, 1], [1290, 2796], [70000, 3]]) {
    const png = await sharp({ create: { width, height, channels: 4, background: '#0000' } }).png().toBuffer();
    assert.deepEqual(pngSize(png.toString('base64')), { width, height });
  }
});

test('says nothing for what is not a PNG', async () => {
  const jpeg = await sharp({ create: { width: 10, height: 10, channels: 3, background: '#fff' } }).jpeg().toBuffer();
  assert.equal(pngSize(jpeg.toString('base64')), null);
  assert.equal(pngSize(''), null);
  assert.equal(pngSize('not base64 at all, not even close to it!!'), null);
});
