// Gallery thumbnails are at most 1400 px wide, about twice the width of the
// largest card on screen.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const projects = path.join(process.cwd(), 'public', 'data', 'projects');
const previews = path.join(projects, 'previews');

/** Width and height from a JPEG's frame header, or null when it isn't a JPEG. */
function jpegSize(bytes: Buffer): { width: number; height: number } | null {
  if (bytes.length < 4 || bytes.readUInt16BE(0) !== 0xffd8 || bytes.readUInt16BE(bytes.length - 2) !== 0xffd9) return null;
  let at = 2;
  while (at + 9 < bytes.length) {
    if (bytes[at] !== 0xff) return null;
    const marker = bytes[at + 1];
    const isFrame = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isFrame) return { height: bytes.readUInt16BE(at + 5), width: bytes.readUInt16BE(at + 7) };
    at += 2 + bytes.readUInt16BE(at + 2);
  }
  return null;
}

// A template's own preview is <slug>.jpg. A redrawn template whose preview had
// shipped points at <slug>-v2.jpg, then -v3.jpg and on: desktop builds and
// published CLIs download a preview by name and check its SHA-256, so the old
// one is never written over (AGENTS.md rule 89; Roamo eSIM, 21 Dec 2026).
test('every template points at its own JPEG preview, and its earlier ones stay', () => {
  const files = fs.readdirSync(projects).filter((name) => name.endsWith('.json'));
  assert.ok(files.length > 0, 'no templates found');
  for (const file of files) {
    const template = JSON.parse(fs.readFileSync(path.join(projects, file), 'utf8'));
    const slug = file.slice(0, -'.json'.length);
    const prefix = `/data/projects/previews/${slug}`;
    const src = String(template.previewImage);
    const version = src === `${prefix}.jpg` ? 1 : Number(/^-v([2-9]|[1-9]\d+)\.jpg$/.exec(src.slice(prefix.length))?.[1] ?? 0);
    assert.ok(src.startsWith(prefix) && version > 0, `${file} points at ${src}`);
    assert.ok(fs.existsSync(path.join(previews, path.basename(src))), `Missing preview for ${file}`);
    for (let v = 1; v < version; v++) {
      const older = v === 1 ? `${slug}.jpg` : `${slug}-v${v}.jpg`;
      assert.ok(fs.existsSync(path.join(previews, older)), `${file}: ${older} is gone, and older builds still ask for it`);
    }
  }
});

// The PNGs are the previews from before the switch to JPEG, kept byte for byte
// beside them because desktop builds and published CLIs download them by name
// and check each one's SHA-256 (AGENTS.md rule 89). Nothing points at them,
// and none is ever added, removed or edited.
const KEPT_PNGS = 130;

test('the original PNG previews stay beside their JPEGs, and no new ones appear', () => {
  const names = fs.readdirSync(previews);
  const pngs = names.filter((file) => file.endsWith('.png'));
  for (const file of pngs) {
    assert.ok(names.includes(`${file.slice(0, -'.png'.length)}.jpg`), `${file} has no JPEG beside it`);
  }
  assert.equal(pngs.length, KEPT_PNGS, 'add new previews as JPEG only, and never remove a kept PNG');
});

test('every other file in the previews folder is a JPEG at most 1400 px wide', () => {
  for (const file of fs.readdirSync(previews).filter((name) => !name.endsWith('.png'))) {
    assert.ok(file.endsWith('.jpg'), `Unexpected file: ${file}`);
    const size = jpegSize(fs.readFileSync(path.join(previews, file)));
    assert.ok(size, `${file} is not a JPEG`);
    assert.ok(size.width > 0 && size.height > 0, `${file} has invalid dimensions`);
    assert.ok(size.width <= 1400, `${file} is ${size.width} px wide`);
  }
});
