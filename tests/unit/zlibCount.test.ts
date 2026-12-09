// src/lib/zlibCount.ts counts what a zlib stream inflates to without making
// the bytes, for the damaged PNG check. Checked against node's own zlib:
// streams of every kind it makes, whole, split anywhere and cut short.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { constants, deflateRawSync, deflateSync, inflateRawSync, inflateSync } from 'node:zlib';
import { inflatesTo } from '@/lib/zlibCount';

/** The same numbers every run. */
function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Bytes from noise to long runs, as rows of a picture can be. */
function sample(next: () => number, size: number, kind: number): Buffer {
  const bytes = Buffer.alloc(size);
  for (let i = 0; i < size; i++) {
    if (kind === 0) bytes[i] = Math.floor(next() * 256);
    else if (kind === 1) bytes[i] = Math.floor(i / 97) % 7;
    else if (kind === 2) bytes[i] = next() < 0.9 && i ? bytes[i - 1] : Math.floor(next() * 256);
    else if (kind === 3) bytes[i] = i > 300 && next() < 0.8 ? bytes[i - 1 - Math.floor(next() * 300)] : Math.floor(next() * 40);
  }
  return bytes;
}

/** `stream` in pieces cut at random, some of them empty. */
function pieces(next: () => number, stream: Buffer): Uint8Array[] {
  const parts: Uint8Array[] = [];
  for (let at = 0; at < stream.length; ) {
    const size = next() < 0.1 ? 0 : 1 + Math.floor(next() * Math.min(stream.length, 9000));
    parts.push(stream.subarray(at, at + size));
    at += size;
  }
  return parts;
}

const STRATEGIES = [constants.Z_DEFAULT_STRATEGY, constants.Z_FILTERED, constants.Z_HUFFMAN_ONLY, constants.Z_RLE, constants.Z_FIXED];

test('a whole stream counts to its exact length, however zlib made it and wherever it is split', async () => {
  const next = random(18);
  let cases = 0;
  for (const size of [0, 1, 2, 257, 4096, 70_000, 200_000]) {
    for (let kind = 0; kind < 4; kind++) {
      const input = sample(next, size, kind);
      for (const strategy of STRATEGIES) {
        for (const level of [0, 1, 6, 9]) {
          const windowBits = 8 + Math.floor(next() * 8);
          const memLevel = 1 + Math.floor(next() * 9);
          const stream = deflateSync(input, { level, strategy, windowBits: Math.max(9, windowBits), memLevel });
          const parts = pieces(next, stream);
          const what = `${size} bytes of kind ${kind}, strategy ${strategy}, level ${level}`;
          assert.equal(await inflatesTo(parts, size), true, `${what}: all of it`);
          assert.equal(await inflatesTo(parts, size + 1), false, `${what}: not a byte more`);
          cases += 1;
        }
      }
    }
  }
  assert.equal(cases, 7 * 4 * 5 * 4);
});

test('a stream cut short counts what zlib gets from it, to the byte', async () => {
  const next = random(1950);
  let cases = 0;
  for (let round = 0; round < 300; round++) {
    const input = sample(next, 1 + Math.floor(next() * 60_000), round % 4);
    const stream = deflateSync(input, { level: Math.floor(next() * 10), strategy: STRATEGIES[round % 5] });
    const cut = stream.subarray(0, Math.floor(next() * stream.length));
    // What zlib makes of the part there is, flushed instead of refused.
    const made = cut.length < 2 ? 0 : inflateSync(cut, { finishFlush: constants.Z_SYNC_FLUSH }).length;
    const parts = pieces(next, cut);
    assert.equal(await inflatesTo(parts, made), true, `round ${round}: ${made} bytes from ${cut.length} of ${stream.length}`);
    assert.equal(await inflatesTo(parts, made + 1), false, `round ${round}: not a byte more than ${made}`);
    if (made < input.length) cases += 1;
  }
  assert.ok(cases > 250, `${cases} cuts that lost bytes`);
});

/** A zlib stream: the header, then raw deflate blocks. */
function zlibOf(raw: Buffer): Buffer {
  return Buffer.concat([Buffer.from([0x78, 0x9c]), raw, Buffer.alloc(4)]);
}

/** Bits, low bit first, as deflate writes them, into bytes. */
function bitsOf(fields: Array<[value: number, bits: number]>): Buffer {
  const out: number[] = [];
  let byte = 0;
  let used = 0;
  for (const [value, bits] of fields) {
    for (let bit = 0; bit < bits; bit++) {
      byte |= ((value >> bit) & 1) << used;
      if (++used === 8) {
        out.push(byte);
        byte = 0;
        used = 0;
      }
    }
  }
  if (used) out.push(byte);
  return Buffer.from(out);
}

/** A fixed Huffman code, high bit first, given low bit first as deflate stores it. */
function huffman(code: number, bits: number): [number, number] {
  let reversed = 0;
  for (let bit = 0; bit < bits; bit++) reversed |= ((code >> bit) & 1) << (bits - 1 - bit);
  return [reversed, bits];
}

test('a damaged stream counts as short, never as more', async () => {
  const whole = deflateSync(Buffer.alloc(1000, 7));
  assert.equal(await inflatesTo([whole], 1000), true);
  // A header that doesn't check out, another method, a preset dictionary.
  assert.equal(await inflatesTo([Buffer.concat([Buffer.from([0x78, 0x9d]), whole.subarray(2)])], 1), false, 'header check');
  assert.equal(await inflatesTo([Buffer.concat([Buffer.from([0x79, 0x9c - 3]), whole.subarray(2)])], 1), false, 'method');
  assert.equal(await inflatesTo([Buffer.concat([Buffer.from([0x78, 0xbb]), whole.subarray(2)])], 1), false, 'preset dictionary');
  // Block type 3 doesn't exist.
  assert.equal(await inflatesTo([zlibOf(bitsOf([[1, 1], [3, 2]]))], 1), false, 'block type 3');
  // Fixed codes: a copy of 3 bytes from 1 back, with nothing made yet.
  const tooFar = bitsOf([[1, 1], [1, 2], huffman(1, 7), huffman(0, 5)]);
  assert.equal(await inflatesTo([zlibOf(tooFar)], 1), false, 'a copy from before the start');
  // The same copy after one literal is fine: 1 + 3 bytes, then the end.
  const copy = bitsOf([[1, 1], [1, 2], huffman(0x30 + 65, 8), huffman(1, 7), huffman(0, 5), huffman(0, 7)]);
  assert.equal(await inflatesTo([zlibOf(copy)], 4), true, 'a literal, then a copy of it');
  assert.equal(await inflatesTo([zlibOf(copy)], 5), false, 'four bytes and no more');
  assert.equal(inflateRawSync(copy).toString('latin1'), 'AAAA', 'what zlib makes of it');
  // A stored block whose length and its complement disagree.
  const stored = deflateSync(Buffer.from('stored bytes'), { level: 0 });
  const bad = Buffer.from(stored);
  bad[5] ^= 1;
  assert.equal(await inflatesTo([bad], 1), false, 'stored length check');
  assert.equal(await inflatesTo([stored], 12), true, 'stored, whole');
});

test('every byte made is counted, a raw block placed after a zlib header included', async () => {
  // deflateRaw with a header in front is a zlib stream without its check value, which the count doesn't need.
  const input = Buffer.from('every byte '.repeat(500));
  const stream = Buffer.concat([Buffer.from([0x78, 0x9c]), deflateRawSync(input)]);
  assert.equal(await inflatesTo([stream], input.length), true);
  assert.equal(await inflatesTo([stream], input.length + 1), false);
});

test('a stream fed a byte at a time, or from an async source, counts the same', async () => {
  const next = random(1951);
  for (let kind = 0; kind < 4; kind++) {
    const input = sample(next, 20_000, kind);
    for (const level of [0, 1, 9]) {
      const stream = deflateSync(input, { level });
      const bytes = Array.from(stream, (byte) => Uint8Array.of(byte));
      assert.equal(await inflatesTo(bytes, input.length), true, `kind ${kind}, level ${level}: a byte at a time`);
      assert.equal(await inflatesTo(bytes, input.length + 1), false, `kind ${kind}, level ${level}: not a byte more`);
      async function* slowly() {
        for (const piece of pieces(next, stream)) {
          await new Promise<void>((resolve) => setImmediate(resolve));
          yield piece;
        }
      }
      assert.equal(await inflatesTo(slowly(), input.length), true, `kind ${kind}, level ${level}: from an async source`);
    }
  }
});

test("counting a 4000 x 3000 photo's image data makes no buffer bigger than 64 KB", async () => {
  // Rows of RGB with a filter byte each: 36,003,000 bytes, which inflating made at once.
  const width = 4000;
  const height = 3000;
  const rows = Buffer.alloc((width * 3 + 1) * height);
  const next = random(4000);
  for (let i = 0; i < rows.length; i++) rows[i] = i % (width * 3 + 1) === 0 ? 1 : next() < 0.5 ? Math.floor(next() * 256) : 0;
  const stream = deflateSync(rows, { level: 1 });
  const parts = [stream.subarray(0, 8192), stream.subarray(8192)];
  const sizes: number[] = [];
  const watched = ['ArrayBuffer', 'Uint8Array', 'Uint16Array', 'Uint32Array', 'Int32Array', 'Float32Array', 'Float64Array'] as const;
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
  const started = performance.now();
  let whole: boolean;
  let short: boolean;
  try {
    whole = await inflatesTo(parts, rows.length);
    short = await inflatesTo(parts, rows.length + 1);
  } finally {
    watched.forEach((name, i) => ((globalThis as Record<string, unknown>)[name] = kept[i]));
  }
  const ms = performance.now() - started;
  assert.equal(whole, true);
  assert.equal(short, false);
  assert.ok(sizes.length > 0, 'the buffers it made were seen');
  assert.ok(Math.max(...sizes) <= 65_536, `the biggest buffer: ${Math.max(...sizes)} bytes`);
  console.log(`# ${stream.length} bytes of stream, counted twice in ${Math.round(ms)} ms, ${sizes.length} buffers, the biggest ${Math.max(...sizes)} bytes`);
});
