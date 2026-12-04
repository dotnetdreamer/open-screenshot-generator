// The App Store build's checks on what the app downloads and carries
// (.claude/skills/mac-app-store-build/checks.mjs): only pictures download, and
// the background remover's engine is inside the app, the exact file the build
// made (Apple's guideline 2.5.2), in what went into the app and in the
// finished binary.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { ENGINE, architectureProblems, downloadProblems, embeddedProblems } from '../../.claude/skills/mac-app-store-build/checks.mjs';

const BYTES = Buffer.from('\0asm engine');

/** A build like desktop-files.mjs --app-store leaves it, changed by `edit`. */
function build(edit: (dir: string) => void = () => {}): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'osg-app-store-'));
  for (const folder of ['out', 'out-desktop']) {
    fs.mkdirSync(path.join(dir, folder, 'cutout', 'ort'), { recursive: true });
    fs.writeFileSync(path.join(dir, folder, ENGINE), BYTES);
  }
  fs.writeFileSync(path.join(dir, 'out-desktop', 'web-files.json'), JSON.stringify({ files: { 'data/projects/a.png': 'a'.repeat(64), 'elements/images/touch/b.png': 'b'.repeat(64) } }));
  edit(dir);
  return dir;
}

test('a build that downloads only pictures and carries the engine passes', () => {
  assert.deepEqual(downloadProblems(build()), { problems: [], pictures: 2 });
});

test('a build without the engine inside, or with another one, fails', () => {
  const missing = downloadProblems(build((dir) => fs.rmSync(path.join(dir, 'out-desktop', ENGINE))));
  assert.match(missing.problems.join(' '), /engine isn't inside the app/);
  const other = downloadProblems(build((dir) => fs.writeFileSync(path.join(dir, 'out-desktop', ENGINE), 'another engine')));
  assert.match(other.problems.join(' '), /engine isn't inside the app/);
  const none = downloadProblems(build((dir) => fs.rmSync(path.join(dir, 'out', ENGINE))));
  assert.match(none.problems.join(' '), /made no background remover engine/);
});

test('a build that would download the engine, or anything from elsewhere, fails', () => {
  const listed = downloadProblems(
    build((dir) => {
      fs.rmSync(path.join(dir, 'out-desktop', ENGINE));
      fs.writeFileSync(
        path.join(dir, 'out-desktop', 'web-files.json'),
        JSON.stringify({ files: { [ENGINE]: 'c'.repeat(64), 'data/projects/a.png': 'a'.repeat(64) }, sources: { [ENGINE]: 'https://cdn.jsdelivr.net/npm/x' } })
      );
    })
  );
  assert.match(listed.problems.join(' '), /download code/);
  assert.match(listed.problems.join(' '), /outside the editor site/);
  assert.match(listed.problems.join(' '), /engine isn't inside the app/);
  assert.equal(listed.pictures, 1);
});

/**
 * A finished build: what Tauri compressed into each target's
 * tauri-codegen-assets folder, and a universal binary whose two parts hold
 * `arm64` and `x86_64` (the compressed files, among other bytes), with
 * fat_arch_64 entries when `wide`.
 */
function finished(dir: string, parts: { arm64: Buffer[]; x86_64: Buffer[] }, built: Buffer[], wide = false): string {
  for (const triple of ['aarch64-apple-darwin', 'x86_64-apple-darwin']) {
    const folder = path.join(dir, 'src-tauri', 'target', triple, 'release', 'build', 'open-screenshot-generator-0a1b', 'out', 'tauri-codegen-assets');
    fs.mkdirSync(folder, { recursive: true });
    built.forEach((file, i) => fs.writeFileSync(path.join(folder, `${i}${file === built[0] ? '.wasm' : '.json'}`), file));
  }
  const slices = [parts.arm64, parts.x86_64].map((held) => Buffer.concat([Buffer.from('\xcf\xfa\xed\xfe machine code'), ...held, Buffer.alloc(64, 7)]));
  const entry = wide ? 32 : 20;
  const header = Buffer.alloc(8 + 2 * entry);
  header.writeUInt32BE(wide ? 0xcafebabf : 0xcafebabe, 0);
  header.writeUInt32BE(2, 4);
  let offset = header.length;
  [0x0100000c, 0x01000007].forEach((cpu, i) => {
    const at = 8 + i * entry;
    header.writeUInt32BE(cpu, at);
    if (wide) {
      header.writeBigUInt64BE(BigInt(offset), at + 8);
      header.writeBigUInt64BE(BigInt(slices[i].length), at + 16);
    } else {
      header.writeUInt32BE(offset, at + 8);
      header.writeUInt32BE(slices[i].length, at + 12);
    }
    offset += slices[i].length;
  });
  const binary = path.join(dir, 'Open Screenshot Generator');
  fs.writeFileSync(binary, Buffer.concat([header, ...slices]));
  return binary;
}

test('the finished binary holds the engine and the download list, in both architectures', () => {
  const dir = build();
  const engine = zlib.brotliCompressSync(fs.readFileSync(path.join(dir, 'out-desktop', ENGINE)));
  const list = zlib.brotliCompressSync(fs.readFileSync(path.join(dir, 'out-desktop', 'web-files.json')));
  const binary = finished(dir, { arm64: [engine, list], x86_64: [list, engine] }, [engine, list]);
  assert.deepEqual(embeddedProblems(dir, binary), []);
});

test('a binary missing the engine in one architecture, or built without it, fails', () => {
  const dir = build();
  const engine = zlib.brotliCompressSync(fs.readFileSync(path.join(dir, 'out-desktop', ENGINE)));
  const list = zlib.brotliCompressSync(fs.readFileSync(path.join(dir, 'out-desktop', 'web-files.json')));
  const oneMissing = finished(dir, { arm64: [engine, list], x86_64: [list] }, [engine, list]);
  assert.deepEqual(embeddedProblems(dir, oneMissing), [`The x86_64 binary doesn't hold ${ENGINE}.`]);

  // An app built from a split that left the engine out: nothing in the build is it.
  const other = build();
  const otherList = zlib.brotliCompressSync(fs.readFileSync(path.join(other, 'out-desktop', 'web-files.json')));
  const notBuilt = finished(other, { arm64: [otherList], x86_64: [otherList] }, [zlib.brotliCompressSync(Buffer.from('\0asm another engine')), otherList]);
  assert.deepEqual(embeddedProblems(other, notBuilt), [`${ENGINE} isn't among the files the build compiled into the app.`]);
});

test('a binary built from another download list than out-desktop has fails', () => {
  const dir = build();
  const engine = zlib.brotliCompressSync(fs.readFileSync(path.join(dir, 'out-desktop', ENGINE)));
  const stale = zlib.brotliCompressSync(Buffer.from(JSON.stringify({ files: { [ENGINE]: 'c'.repeat(64) } })));
  const binary = finished(dir, { arm64: [engine, stale], x86_64: [engine, stale] }, [engine, stale]);
  assert.deepEqual(embeddedProblems(dir, binary), ["web-files.json isn't among the files the build compiled into the app."]);
});

test('a universal binary with 64-bit entries is read part by part too', () => {
  const dir = build();
  const engine = zlib.brotliCompressSync(fs.readFileSync(path.join(dir, 'out-desktop', ENGINE)));
  const list = zlib.brotliCompressSync(fs.readFileSync(path.join(dir, 'out-desktop', 'web-files.json')));
  const both = finished(dir, { arm64: [engine, list], x86_64: [list, engine] }, [engine, list], true);
  assert.deepEqual(embeddedProblems(dir, both, ['arm64', 'x86_64']), []);
  const intelMissing = finished(dir, { arm64: [engine, list], x86_64: [list] }, [engine, list], true);
  assert.deepEqual(embeddedProblems(dir, intelMissing, ['arm64', 'x86_64']), [`The x86_64 binary doesn't hold ${ENGINE}.`]);
});

test("a binary whose parts don't match what lipo lists, or that isn't Mach-O, fails", () => {
  const dir = build();
  const engine = zlib.brotliCompressSync(fs.readFileSync(path.join(dir, 'out-desktop', ENGINE)));
  const list = zlib.brotliCompressSync(fs.readFileSync(path.join(dir, 'out-desktop', 'web-files.json')));
  const binary = finished(dir, { arm64: [engine, list], x86_64: [engine, list] }, [engine, list]);
  assert.deepEqual(embeddedProblems(dir, binary, ['arm64', 'arm64e', 'x86_64']), ['lipo lists arm64 arm64e x86_64, but the check found arm64 x86_64 in the binary.']);
  const text = path.join(dir, 'not-a-binary');
  fs.writeFileSync(text, '#!/bin/sh\necho hello\n');
  assert.deepEqual(embeddedProblems(dir, text), [`${text} isn't a Mach-O binary this check can read.`]);
});

test('the build has to run on arm64 and x86_64 by name: arm64e and x86_64h are not them', () => {
  assert.deepEqual(architectureProblems(['x86_64', 'arm64']), []);
  assert.deepEqual(architectureProblems(['arm64e', 'x86_64h']), ['The binary has arm64e x86_64h, and not arm64 or x86_64.']);
  assert.deepEqual(architectureProblems(['arm64', 'arm64e']), ['The binary has arm64 arm64e, and not x86_64.']);
});
