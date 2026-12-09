// src/lib/cutout/picture.ts refuses a damaged PNG before any browser opens it:
// WebKit opens one without a word, as a picture with rows missing or nothing
// in it, and the background remover then saved a cut of half a logo, or
// called a damaged file see-through all over.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import { crc32, deflateSync } from 'node:zlib';
import { isDamagedPng } from '@/lib/cutout/picture';

const sharp = createRequire(path.join(process.cwd(), 'package.json'))('sharp') as typeof import('sharp');

const red = () => sharp({ create: { width: 40, height: 30, channels: 3, background: '#d33' } });

/** A PNG's header fields, so a fixture is what its name says. */
function headerOf(png: Buffer): { depth: number; colourType: number; interlaced: boolean } {
  assert.equal(png.subarray(12, 16).toString('ascii'), 'IHDR');
  return { depth: png[24], colourType: png[25], interlaced: png[28] === 1 };
}

function chunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const sum = Buffer.alloc(4);
  sum.writeUInt32BE(crc32(body) >>> 0);
  return Buffer.concat([length, body, sum]);
}

/** Adam7's pass for each pixel of an 8 x 8 block, as the PNG specification draws it. */
const ADAM7_PATTERN = [
  [1, 6, 4, 6, 2, 6, 4, 6],
  [7, 7, 7, 7, 7, 7, 7, 7],
  [5, 6, 5, 6, 5, 6, 5, 6],
  [7, 7, 7, 7, 7, 7, 7, 7],
  [3, 6, 4, 6, 3, 6, 4, 6],
  [7, 7, 7, 7, 7, 7, 7, 7],
  [5, 6, 5, 6, 5, 6, 5, 6],
  [7, 7, 7, 7, 7, 7, 7, 7],
];

/**
 * The bytes of every row of a picture's image data, each with its filter
 * byte, found by walking the pattern over every pixel: worked out apart from
 * the app's own sums, which it checks.
 */
function imageDataBytes(width: number, height: number, bitsPerPixel: number, interlaced: boolean): number {
  const rows: number[] = [];
  if (!interlaced) for (let y = 0; y < height; y++) rows.push(width);
  else {
    for (let pass = 1; pass <= 7; pass++) {
      for (let y = 0; y < height; y++) {
        let pixels = 0;
        for (let x = 0; x < width; x++) if (ADAM7_PATTERN[y % 8][x % 8] === pass) pixels += 1;
        if (pixels) rows.push(pixels);
      }
    }
  }
  return rows.reduce((sum, pixels) => sum + 1 + Math.ceil((pixels * bitsPerPixel) / 8), 0);
}

/** A PNG of any kind whose image data inflates to `bytes`, zeros: filter none, and black or the first palette colour. */
function pngOfKind(width: number, height: number, colourType: number, depth: number, interlaced: boolean, bytes: number): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = depth;
  header[9] = colourType;
  header[12] = interlaced ? 1 : 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    ...(colourType === 3 ? [chunk('PLTE', Buffer.from([211, 51, 51]))] : []),
    chunk('IDAT', deflateSync(Buffer.alloc(bytes))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** Every colour type with every bit depth it allows, and its channels. */
const PNG_KINDS = [
  { name: 'grey', colourType: 0, channels: 1, depths: [1, 2, 4, 8, 16] },
  { name: 'RGB', colourType: 2, channels: 3, depths: [8, 16] },
  { name: 'palette', colourType: 3, channels: 1, depths: [1, 2, 4, 8] },
  { name: 'grey and alpha', colourType: 4, channels: 2, depths: [8, 16] },
  { name: 'RGBA', colourType: 6, channels: 4, depths: [8, 16] },
];

/** A PNG of RGB rows, `rows` of the `height` its header gives, its IEND whole. */
function pngWithRows(width: number, height: number, rows: number): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  const raw = Buffer.alloc((width * 3 + 1) * rows, 0x80);
  for (let y = 0; y < rows; y++) raw[y * (width * 3 + 1)] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

test('a whole PNG is not damaged, whatever its kind, and neither is a file of another kind', async () => {
  // Made by libvips, each checked to be the kind it's named.
  const wholes = {
    rgb: { png: await red().png().toBuffer(), is: { depth: 8, colourType: 2, interlaced: false } },
    rgba: { png: await red().ensureAlpha(0.5).png().toBuffer(), is: { depth: 8, colourType: 6, interlaced: false } },
    palette: { png: await red().png({ palette: true }).toBuffer(), is: { depth: 8, colourType: 3, interlaced: false } },
    'two-colour palette': { png: await red().png({ palette: true, colours: 2 }).toBuffer(), is: { depth: 1, colourType: 3, interlaced: false } },
    grey: { png: await red().toColourspace('b-w').png().toBuffer(), is: { depth: 8, colourType: 0, interlaced: false } },
    'grey and alpha': { png: await red().ensureAlpha(0.5).toColourspace('b-w').png().toBuffer(), is: { depth: 8, colourType: 4, interlaced: false } },
    interlaced: { png: await red().png({ progressive: true }).toBuffer(), is: { depth: 8, colourType: 2, interlaced: true } },
    'sixteen bit': { png: await red().toColourspace('rgb16').png().toBuffer(), is: { depth: 16, colourType: 2, interlaced: false } },
    'every row there': { png: pngWithRows(40, 30, 30), is: { depth: 8, colourType: 2, interlaced: false } },
  };
  for (const [kind, { png, is }] of Object.entries(wholes)) {
    assert.deepEqual(headerOf(png), is, `${kind} is what it's named`);
    assert.equal(await isDamagedPng(new Blob([png])), false, kind);
  }
  // Bytes after the end, as some tools leave.
  assert.equal(await isDamagedPng(new Blob([wholes.rgb.png, Buffer.from('trailing bytes')])), false, 'trailing bytes');
  const jpeg = await red().jpeg().toBuffer();
  assert.equal(await isDamagedPng(new Blob([jpeg.subarray(0, 100)])), false, 'a JPEG is not looked at');
});

test('a PNG cut short is damaged, however much of it is left', async () => {
  const png = await red().png().toBuffer();
  // Its last 12 bytes are the end chunk: a length of 0, IEND, and a checksum.
  for (const keep of [png.length - 4, png.length - 5, png.length - 12, Math.floor(png.length / 2), 9]) {
    assert.equal(await isDamagedPng(new Blob([png.subarray(0, keep)])), true, `${keep} of ${png.length} bytes`);
  }
});

test('a PNG with its end whole but rows missing is damaged', async () => {
  assert.equal(await isDamagedPng(new Blob([pngWithRows(40, 30, 15)])), true, 'half the rows, in a whole stream');
  // Its image data cut in the middle, with IEND after it.
  const whole = await red().png().toBuffer();
  const data = whole.indexOf(Buffer.from('IDAT')) - 4;
  const length = whole.readUInt32BE(data);
  const cut = Buffer.from(whole.subarray(0, data + 8 + Math.floor(length / 2)));
  cut.writeUInt32BE(Math.floor(length / 2), data);
  const end = whole.subarray(whole.length - 12);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(cut.subarray(data + 4)) >>> 0);
  assert.equal(await isDamagedPng(new Blob([cut, crc, end])), true, 'a stream cut in the middle');
});

test('every kind of PNG is whole with all its image data and damaged a byte short, interlaced or not', async () => {
  let cases = 0;
  for (const kind of PNG_KINDS) {
    for (const depth of kind.depths) {
      for (const interlaced of [false, true]) {
        for (const [width, height] of [[1, 1], [3, 2], [13, 7], [33, 17]]) {
          const bytes = imageDataBytes(width, height, kind.channels * depth, interlaced);
          const what = `${width} x ${height} ${kind.name}, ${depth} bit${interlaced ? ', interlaced' : ''}: ${bytes} bytes`;
          const whole = pngOfKind(width, height, kind.colourType, depth, interlaced, bytes);
          assert.deepEqual(headerOf(whole), { depth, colourType: kind.colourType, interlaced });
          assert.equal(await isDamagedPng(new Blob([whole])), false, `${what}, whole`);
          assert.equal(await isDamagedPng(new Blob([pngOfKind(width, height, kind.colourType, depth, interlaced, bytes - 1)])), true, `${what}, a byte short`);
          cases += 1;
        }
      }
    }
  }
  assert.equal(cases, 120);
});

test('an interlaced PNG short of its last pass is damaged, though it holds more than a plain one would need', async () => {
  // Adam7 sends a filter byte with every row of every pass, so the same
  // picture interlaced holds more bytes. 40 x 30 RGB: 3,657 bytes, 3,630 plain.
  const plain = imageDataBytes(40, 30, 24, false);
  const interlaced = imageDataBytes(40, 30, 24, true);
  assert.deepEqual([plain, interlaced], [3630, 3657]);
  assert.equal(await isDamagedPng(new Blob([pngOfKind(40, 30, 2, 8, true, interlaced)])), false, 'every pass');
  assert.equal(await isDamagedPng(new Blob([pngOfKind(40, 30, 2, 8, true, plain + 10)])), true, 'the last pass cut, more bytes than plain');
});

test('a big PNG is checked a megabyte at a time, never read whole', async () => {
  // 4000 x 3000 RGB, half its bytes noise: a file of about 25 MB, all in one IDAT.
  const width = 4000;
  const height = 3000;
  const rows = Buffer.alloc((width * 3 + 1) * height);
  let seed = 7;
  for (let i = 0; i < rows.length; i++) {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    rows[i] = i % (width * 3 + 1) === 0 ? 0 : seed & 128 ? seed & 255 : 0;
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(rows, { level: 1 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
  assert.ok(png.length > 10_000_000, `${png.length} bytes`);
  const { damaged, sizes } = await buffersMadeChecking(png);
  assert.equal(damaged, false);
  assert.ok(sizes.length > 0, 'the buffers it made were seen');
  assert.ok(Math.max(...sizes) <= 1 << 20, `the biggest buffer: ${Math.max(...sizes)} bytes, the file ${png.length}`);
});

/** isDamagedPng's answer for `png`, and the size of every buffer it made on the way. */
async function buffersMadeChecking(png: Buffer): Promise<{ damaged: boolean; sizes: number[] }> {
  const blob = new Blob([png]);
  const sizes: number[] = [];
  const watched = ['Uint8Array', 'Uint16Array', 'DataView'] as const;
  const kept = watched.map((name) => globalThis[name]);
  for (const name of watched) {
    const real = globalThis[name] as unknown as new (...args: unknown[]) => { byteLength: number };
    (globalThis as Record<string, unknown>)[name] = new Proxy(real, {
      construct(target, args) {
        const made = Reflect.construct(target, args) as { byteLength: number };
        sizes.push(made.byteLength);
        return made;
      },
    });
  }
  try {
    return { damaged: await isDamagedPng(blob), sizes };
  } finally {
    watched.forEach((name, i) => ((globalThis as Record<string, unknown>)[name] = kept[i]));
  }
}

test("a damaged length makes no room for bytes the file doesn't have", async () => {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  /** A chunk's length and type, as written, whatever follows. */
  const head = (length: number, type: string) => {
    const out = Buffer.alloc(8);
    out.writeUInt32BE(length >>> 0, 0);
    out.write(type, 4, 'ascii');
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(40, 0);
  header.writeUInt32BE(30, 4);
  header[8] = 8;
  header[9] = 2;
  const cases: Array<[string, Buffer]> = [
    // The 16 bytes of the audit: a header that says 2 MB, and nothing after it.
    ['a header that says 2 MB, in 16 bytes', Buffer.concat([signature, head(2 * 1024 * 1024, 'IHDR')])],
    ['a header that says 4 GB', Buffer.concat([signature, head(0xffffffff, 'IHDR'), header])],
    ['a chunk before the image data that says 2 GB', Buffer.concat([signature, chunk('IHDR', header), head(0x7fffffff, 'tEXt'), Buffer.alloc(20)])],
    ['image data that says 2 GB', Buffer.concat([signature, chunk('IHDR', header), head(0x7fffffff, 'IDAT'), deflateSync(Buffer.alloc(100))])],
  ];
  for (const [name, png] of cases) {
    const { damaged, sizes } = await buffersMadeChecking(png);
    assert.equal(damaged, true, name);
    const biggest = Math.max(0, ...sizes);
    assert.ok(biggest <= 64 * 1024, `${name}: the biggest buffer ${biggest} bytes, the file ${png.length}`);
  }
  // A header 2 MB long with all its bytes there: read a window at a time like the rest.
  const long = Buffer.concat([signature, head(2 * 1024 * 1024, 'IHDR'), header, Buffer.alloc(2 * 1024 * 1024 - 13 + 4)]);
  const { damaged, sizes } = await buffersMadeChecking(long);
  assert.equal(damaged, true, 'a header 2 MB long, and no image data');
  assert.ok(Math.max(...sizes) <= 1 << 20, `a header 2 MB long: the biggest buffer ${Math.max(...sizes)} bytes`);
});
