// src/lib/pngOpaque.ts writes a store screenshot as an RGB PNG, with no alpha
// channel, because App Store Connect turns one with the channel away. Safari
// before 16.4 (the Mac app on Catalina) has no CompressionStream, and an export
// there used to fall back to the browser's own encoder, which always writes the
// channel. Now fflate writes the stream instead.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import { encodeOpaquePngDataUrl } from '@/lib/pngOpaque';

const sharp = createRequire(path.join(process.cwd(), 'package.json'))('sharp') as typeof import('sharp');

/** What the browser's FileReader does with a Blob, for node, which has none. */
class BlobReader {
  result: string | null = null;
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  readAsDataURL(blob: Blob): void {
    blob.arrayBuffer().then(
      (buffer) => {
        this.result = `data:${blob.type};base64,${Buffer.from(buffer).toString('base64')}`;
        this.onload?.();
      },
      () => this.onerror?.()
    );
  }
}
(globalThis as { FileReader?: unknown }).FileReader = BlobReader;

/** A canvas as far as the encoder reads one: its size and its RGBA pixels. */
function canvasOf(width: number, height: number, rgba: (x: number, y: number) => [number, number, number, number]) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) data.set(rgba(x, y), (y * width + x) * 4);
  }
  return {
    width,
    height,
    getContext: () => ({ getImageData: () => ({ data, width, height }) }),
  } as unknown as HTMLCanvasElement;
}

/** A busy picture, so every filter byte and the deflate stream get some work. */
const picture = canvasOf(97, 61, (x, y) => [(x * 7 + y) % 256, (y * 13) % 256, (x ^ y) % 256, 255]);

async function decoded(dataUrl: string | null) {
  assert.ok(dataUrl, 'a PNG data URL');
  assert.ok(dataUrl.startsWith('data:image/png;base64,'), 'a PNG data URL');
  const bytes = Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64');
  const { data, info } = await sharp(bytes).raw().toBuffer({ resolveWithObject: true });
  return { colourType: bytes[25], channels: info.channels, size: [info.width, info.height], data };
}

function expectedRgb(): Buffer {
  const out = Buffer.alloc(97 * 61 * 3);
  for (let y = 0; y < 61; y++) {
    for (let x = 0; x < 97; x++) out.set([(x * 7 + y) % 256, (y * 13) % 256, (x ^ y) % 256], (y * 97 + x) * 3);
  }
  return out;
}

test('writes RGB with no alpha channel, every pixel as drawn', async () => {
  const png = await decoded(await encodeOpaquePngDataUrl(picture));
  assert.equal(png.colourType, 2);
  assert.equal(png.channels, 3);
  assert.deepEqual(png.size, [97, 61]);
  assert.ok(png.data.equals(expectedRgb()));
});

test('without CompressionStream, as in Safari before 16.4, it writes the same RGB picture', async () => {
  const native = globalThis.CompressionStream;
  // @ts-expect-error: taken away for this test, as old Safari has none
  delete globalThis.CompressionStream;
  try {
    assert.equal(typeof CompressionStream, 'undefined');
    const png = await decoded(await encodeOpaquePngDataUrl(picture));
    assert.equal(png.colourType, 2);
    assert.equal(png.channels, 3);
    assert.ok(png.data.equals(expectedRgb()));
  } finally {
    globalThis.CompressionStream = native;
  }
});
