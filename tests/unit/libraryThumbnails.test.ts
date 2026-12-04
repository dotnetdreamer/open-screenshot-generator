// The Images tab shows small copies of the library's pictures
// (scripts/library-thumbnails.mjs), so the desktop app can download a picture
// only when it's added. Every picture needs one, at most 192 px on its longer
// side and the same shape, or its tile is empty in the desktop app.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { IMAGE_CATEGORIES, libraryThumbnail } from '@/lib/imageLibrary';
import { existsExactly, makeThumbnail, makeThumbnails, missingPictures, missingThumbnails } from '../../scripts/library-thumbnails.mjs';

const publicDir = path.join(process.cwd(), 'public');
const pictures = path.join(publicDir, 'elements', 'images');
const thumbs = path.join(publicDir, 'elements', 'image-thumbs');

/** An EXIF orientation (1 to 8) from the TIFF header at `tiff`, past an "Exif" prefix some writers put first. */
function exifOrientation(bytes: Buffer, tiff: number): number {
  if (bytes.toString('binary', tiff, tiff + 6) === 'Exif\0\0') tiff += 6;
  const little = bytes.toString('ascii', tiff, tiff + 2) === 'II';
  const u16 = (at: number) => (little ? bytes.readUInt16LE(at) : bytes.readUInt16BE(at));
  const u32 = (at: number) => (little ? bytes.readUInt32LE(at) : bytes.readUInt32BE(at));
  const ifd = tiff + u32(tiff + 4);
  for (let i = 0; i < u16(ifd); i++) {
    const entry = ifd + 2 + i * 12;
    if (u16(entry) === 0x0112) return u16(entry + 8);
  }
  return 1;
}

/** Sides swapped for an EXIF orientation that turns the picture a quarter (5 to 8). */
const turned = (size: { width: number; height: number }, orientation: number) =>
  orientation >= 5 && orientation <= 8 ? { width: size.height, height: size.width } : size;

/**
 * A picture's width and height as it shows, from its header: PNG, JPEG or
 * WebP, the formats the generator writes (it keeps each picture's own). A JPEG
 * or PNG whose EXIF says to turn it a quarter shows with its sides swapped, in
 * Chromium and WebKit alike. A WebP with such a tag shows differently in the
 * two (Chromium ignores it), so it fails here as the generator refuses it.
 */
function imageSize(file: string): { width: number; height: number } {
  const bytes = fs.readFileSync(file);
  if (bytes.length > 24 && bytes.readUInt32BE(12) === 0x49484452) {
    // Chunk by chunk for an eXIf, whose data is a TIFF header.
    let orientation = 1;
    for (let at = 8; at + 8 <= bytes.length; ) {
      const length = bytes.readUInt32BE(at);
      const type = bytes.toString('ascii', at + 4, at + 8);
      if (type === 'eXIf') orientation = exifOrientation(bytes, at + 8);
      if (type === 'IEND') break;
      at += 12 + length;
    }
    return turned({ width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) }, orientation);
  }
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    // Marker by marker to the frame header (SOF0 to SOF15, which are not DHT,
    // JPG or DAC), past the EXIF segment that comes before it.
    let orientation = 1;
    for (let at = 2; at + 9 < bytes.length; ) {
      if (bytes[at] !== 0xff) {
        at += 1;
        continue;
      }
      const marker = bytes[at + 1];
      if (marker === 0xff || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
        at += marker === 0xff ? 1 : 2;
        continue;
      }
      if (marker === 0xe1 && bytes.toString('binary', at + 4, at + 10) === 'Exif\0\0') orientation = exifOrientation(bytes, at + 10);
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return turned({ width: bytes.readUInt16BE(at + 7), height: bytes.readUInt16BE(at + 5) }, orientation);
      }
      at += 2 + bytes.readUInt16BE(at + 2);
    }
    assert.fail(`${file}: a JPEG without a frame size`);
  }
  if (bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') {
    const chunk = bytes.toString('ascii', 12, 16);
    if (chunk === 'VP8X') {
      for (let at = 12; at + 8 <= bytes.length; ) {
        const size = bytes.readUInt32LE(at + 4);
        if (bytes.toString('ascii', at, at + 4) === 'EXIF' && exifOrientation(bytes, at + 8) !== 1) {
          assert.fail(`${file} is a WebP whose EXIF turns it, which Chromium ignores and WebKit doesn't: save it upright`);
        }
        at += 8 + size + (size % 2);
      }
      return { width: 1 + bytes.readUIntLE(24, 3), height: 1 + bytes.readUIntLE(27, 3) };
    }
    if (chunk === 'VP8L') {
      const bits = bytes.readUInt32LE(21);
      return { width: 1 + (bits & 0x3fff), height: 1 + ((bits >>> 14) & 0x3fff) };
    }
    if (chunk === 'VP8 ') return { width: bytes.readUInt16LE(26) & 0x3fff, height: bytes.readUInt16LE(28) & 0x3fff };
  }
  assert.fail(`${file} is not a PNG, JPEG or WebP`);
}

function walk(dir: string, relative = ''): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const rel = relative ? `${relative}/${entry.name}` : entry.name;
    return entry.isDirectory() ? walk(path.join(dir, entry.name), rel) : [rel];
  });
}

/** Asserts the thumbnail is at most 192 px, no smaller than it needs to be, and the picture's shape. */
function assertThumbnailOf(picture: string, thumb: string, name: string) {
  assert.ok(fs.existsSync(thumb), `no thumbnail for ${name}: run node scripts/library-thumbnails.mjs`);
  const big = imageSize(picture);
  const small = imageSize(thumb);
  assert.ok(Math.max(small.width, small.height) <= 192, `${name}'s thumbnail is ${small.width}x${small.height}`);
  assert.ok(Math.max(small.width, small.height) >= Math.min(192, Math.max(big.width, big.height)) - 1, `${name}'s thumbnail is smaller than it needs to be`);
  const scale = Math.max(small.width, small.height) / Math.max(big.width, big.height);
  assert.ok(Math.abs(big.width * scale - small.width) <= 1 && Math.abs(big.height * scale - small.height) <= 1, `${name}'s thumbnail has another shape`);
}

test('every library picture has a thumbnail, at most 192 px and the same shape', () => {
  const sources = walk(pictures).filter((rel) => /\.(png|jpe?g|webp)$/i.test(rel));
  assert.ok(sources.length > 100);
  for (const rel of sources) assertThumbnailOf(path.join(pictures, rel), path.join(thumbs, rel), rel);
});

test('every tile in the Images tab shows its thumbnail, or the SVG itself', () => {
  for (const category of IMAGE_CATEGORIES) {
    for (const item of category.items) {
      const shown = libraryThumbnail(item.src);
      assert.equal(shown === item.src, item.src.endsWith('.svg'), item.id);
      if (shown === item.src) assert.ok(fs.existsSync(path.join(publicDir, shown)), `${item.id}: ${shown} is missing`);
      else assertThumbnailOf(path.join(publicDir, item.src), path.join(publicDir, shown), item.id);
    }
  }
});

test('the thumbnails folder holds only thumbnails of pictures that exist', () => {
  for (const rel of walk(thumbs)) {
    const picture = rel.startsWith('_projects/') ? path.join(publicDir, 'data', 'projects', rel.slice('_projects/'.length)) : path.join(pictures, rel);
    assert.ok(fs.existsSync(picture), `${rel} has no picture`);
  }
});

test('the size check reads JPEG and WebP pictures as well as PNG', async () => {
  // Made by sharp, which the generator uses, and read back both ways.
  const sharp = createRequire(path.join(process.cwd(), 'package.json'))('sharp') as typeof import('sharp');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'osg-thumb-sizes-'));
  const made = [
    ['photo.jpg', (image: import('sharp').Sharp) => image.jpeg({ quality: 85, mozjpeg: true })],
    ['photo.webp', (image: import('sharp').Sharp) => image.webp({ quality: 85 })],
    ['lossless.webp', (image: import('sharp').Sharp) => image.webp({ lossless: true })],
    ['clear.webp', (image: import('sharp').Sharp) => image.ensureAlpha(0.5).webp({ quality: 85 })],
    ['photo.png', (image: import('sharp').Sharp) => image.png()],
  ] as const;
  for (const [name, encode] of made) {
    const file = path.join(dir, name);
    await encode(sharp({ create: { width: 191, height: 77, channels: 3, background: '#4b8' } })).toFile(file);
    const meta = await sharp(file).metadata();
    assert.deepEqual(imageSize(file), { width: meta.width, height: meta.height }, name);
    assert.deepEqual(imageSize(file), { width: 191, height: 77 }, name);
  }
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a JPEG or PNG whose EXIF turns it gets an upright thumbnail', async () => {
  const sharp = createRequire(path.join(process.cwd(), 'package.json'))('sharp') as typeof import('sharp');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'osg-thumb-turned-'));
  for (const name of ['portrait.jpg', 'portrait.png']) {
    // Stored 300 wide and 100 high, shown a quarter turn round: 100 by 300.
    const photo = path.join(dir, name);
    await sharp({ create: { width: 300, height: 100, channels: 3, background: '#48b' } }).withMetadata({ orientation: 6 }).toFile(photo);
    assert.equal((await sharp(photo).metadata()).orientation, 6, `${name} carries the tag`);
    assert.deepEqual(imageSize(photo), { width: 100, height: 300 }, `${name} read as it shows`);
    const thumb = path.join(dir, 'thumb', name);
    await makeThumbnail(sharp, photo, thumb);
    assert.deepEqual(imageSize(thumb), { width: 64, height: 192 }, `${name}: upright, and the shape it shows`);
    assertThumbnailOf(photo, thumb, name);
  }
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a WebP whose EXIF turns it is refused, since Chromium shows it as stored and WebKit turns it', async () => {
  const sharp = createRequire(path.join(process.cwd(), 'package.json'))('sharp') as typeof import('sharp');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'osg-thumb-webp-'));
  const photo = path.join(dir, 'portrait.webp');
  await sharp({ create: { width: 300, height: 100, channels: 3, background: '#48b' } }).withMetadata({ orientation: 6 }).webp().toFile(photo);
  assert.equal((await sharp(photo).metadata()).orientation, 6);
  await assert.rejects(makeThumbnail(sharp, photo, path.join(dir, 'thumb', 'portrait.webp')), /Save it upright/);
  assert.ok(!fs.existsSync(path.join(dir, 'thumb', 'portrait.webp')), 'no thumbnail written');
  assert.throws(() => imageSize(photo), /save it upright/);
  // Saved upright, it goes through.
  const upright = path.join(dir, 'upright.webp');
  await sharp(photo).rotate().webp().toFile(upright);
  await makeThumbnail(sharp, upright, path.join(dir, 'thumb', 'upright.webp'));
  assertThumbnailOf(upright, path.join(dir, 'thumb', 'upright.webp'), 'upright.webp');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a picture the library lists and the export lacks is reported, as the CLI pack does, its thumbnail there or not', async () => {
  assert.deepEqual(await missingPictures(publicDir, process.cwd()), []);
  // Only the thumbnail made it: the tile would show, and adding it would fail.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'osg-picture-missing-'));
  fs.mkdirSync(path.join(dir, 'elements', 'image-thumbs', 'touch'), { recursive: true });
  fs.copyFileSync(path.join(thumbs, 'touch', 'touch-as451105828.png'), path.join(dir, 'elements', 'image-thumbs', 'touch', 'touch-as451105828.png'));
  const absent = await missingPictures(dir, process.cwd());
  assert.ok(absent.includes('elements/images/touch/touch-as451105828.png'));
  assert.ok(absent.includes('data/projects/' + IMAGE_CATEGORIES.flatMap((category) => category.items).find((item) => item.src.startsWith('/data/projects/'))!.src.slice('/data/projects/'.length)));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a library picture without its thumbnail is reported, as the CLI pack does', async () => {
  assert.deepEqual(await missingThumbnails(publicDir, process.cwd()), []);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'osg-thumb-missing-'));
  fs.mkdirSync(path.join(dir, 'elements', 'images', 'touch'), { recursive: true });
  fs.copyFileSync(path.join(pictures, 'touch', 'touch-as451105828.png'), path.join(dir, 'elements', 'images', 'touch', 'touch-as451105828.png'));
  assert.ok((await missingThumbnails(dir, process.cwd())).includes('elements/images/touch/touch-as451105828.png'));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('the pack reads the catalog itself, so an entry counts however its address is written', async () => {
  // A catalog of its own: one address in double quotes, one built from a constant.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'osg-catalog-'));
  fs.mkdirSync(path.join(dir, 'src', 'lib'), { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'src', 'lib', 'imageLibrary.ts'),
    [
      "const folder = '/elements/images/fixture';",
      'export const IMAGE_CATEGORIES = [{ id: "fixture", label: "Fixture", items: [',
      '  { id: "double", label: "Double", src: "/elements/images/fixture/double.png", defaultSize: { width: 10, height: 10 } },',
      '  { id: "built", label: "Built", src: `${folder}/built.png`, defaultSize: { width: 10, height: 10 } },',
      '] }];',
    ].join('\n')
  );
  const exported = path.join(dir, 'out');
  fs.mkdirSync(exported);
  const both = ['elements/images/fixture/double.png', 'elements/images/fixture/built.png'];
  assert.deepEqual(await missingPictures(exported, dir), both);
  assert.deepEqual(await missingThumbnails(exported, dir), both);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("an address whose letter case differs from the file's counts as missing, as on the web editor's host", async () => {
  // The file is touch/…; the catalog says Touch/…. A Mac's disk would find it.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'osg-catalog-case-'));
  fs.mkdirSync(path.join(dir, 'src', 'lib'), { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'src', 'lib', 'imageLibrary.ts'),
    'export const IMAGE_CATEGORIES = [{ id: "touch", label: "Touch", items: [{ id: "a", label: "A", src: "/elements/images/Touch/touch-as451105828.png", defaultSize: { width: 10, height: 10 } }] }];'
  );
  const exported = path.join(dir, 'out');
  for (const folder of ['images', 'image-thumbs']) {
    fs.mkdirSync(path.join(exported, 'elements', folder, 'touch'), { recursive: true });
    fs.copyFileSync(path.join(thumbs, 'touch', 'touch-as451105828.png'), path.join(exported, 'elements', folder, 'touch', 'touch-as451105828.png'));
  }
  assert.deepEqual(await missingPictures(exported, dir), ['elements/images/Touch/touch-as451105828.png']);
  assert.ok((await missingThumbnails(exported, dir)).includes('elements/images/Touch/touch-as451105828.png'));
  fs.rmSync(dir, { recursive: true, force: true });
});

/** A catalog of its own under a temporary root, listing `sources`, and its export folder. */
function fixtureCatalog(name: string, sources: string[]): { dir: string; exported: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `osg-${name}-`));
  fs.mkdirSync(path.join(dir, 'src', 'lib'), { recursive: true });
  const items = sources.map((src, index) => `{ id: "i${index}", label: "I${index}", src: ${JSON.stringify(src)}, defaultSize: { width: 10, height: 10 } }`);
  fs.writeFileSync(path.join(dir, 'src', 'lib', 'imageLibrary.ts'), `export const IMAGE_CATEGORIES = [{ id: "c", label: "C", items: [${items.join(', ')}] }];`);
  const exported = path.join(dir, 'out');
  fs.mkdirSync(exported);
  return { dir, exported };
}

test('a folder or a link where a picture should be counts as missing, as the CLI pack leaves both out', async () => {
  const { dir, exported } = fixtureCatalog('catalog-types', ['/elements/images/fixture/folder.png', '/elements/images/fixture/link.png', '/elements/images/fixture/real.png']);
  const pictures = path.join(exported, 'elements', 'images', 'fixture');
  fs.mkdirSync(path.join(pictures, 'folder.png'), { recursive: true });
  const real = path.join(pictures, 'real.png');
  fs.copyFileSync(path.join(thumbs, 'touch', 'touch-as451105828.png'), real);
  fs.symlinkSync(real, path.join(pictures, 'link.png'));
  assert.deepEqual(await missingPictures(exported, dir), ['elements/images/fixture/folder.png', 'elements/images/fixture/link.png']);
  assert.equal(existsExactly(exported, 'elements/images/fixture/real.png'), true);
  // A linked folder on the way is left out the same way.
  fs.symlinkSync(pictures, path.join(exported, 'elements', 'images', 'linked'));
  assert.equal(existsExactly(exported, 'elements/images/linked/real.png'), false);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('the thumbnail script puts a thumbnail kept under another letter case under the name the library gives', async () => {
  const sharp = createRequire(path.join(process.cwd(), 'package.json'))('sharp') as typeof import('sharp');
  for (const all of [false, true]) {
    const { dir, exported } = fixtureCatalog('catalog-thumb-case', ['/elements/images/touch/touch-as451105828.png']);
    fs.mkdirSync(path.join(exported, 'elements', 'images', 'touch'), { recursive: true });
    fs.copyFileSync(path.join(pictures, 'touch', 'touch-as451105828.png'), path.join(exported, 'elements', 'images', 'touch', 'touch-as451105828.png'));
    // The thumbnail is there, in other letter case, folder and file.
    fs.mkdirSync(path.join(exported, 'elements', 'image-thumbs', 'Touch'), { recursive: true });
    fs.copyFileSync(path.join(thumbs, 'touch', 'touch-as451105828.png'), path.join(exported, 'elements', 'image-thumbs', 'Touch', 'Touch-AS451105828.png'));
    assert.deepEqual(await missingThumbnails(exported, dir), ['elements/images/touch/touch-as451105828.png'], `all: ${all}`);
    const done = await makeThumbnails({ sharp, publicDir: exported, repoRoot: dir, all });
    assert.deepEqual(
      done.renamed.map(({ to }: { to: string }) => to.split(path.sep).join('/')),
      ['elements/image-thumbs/touch', 'elements/image-thumbs/touch/touch-as451105828.png'],
      `all: ${all}`
    );
    assert.deepEqual(await missingThumbnails(exported, dir), [], `all: ${all}: under the library's name now`);
    assert.deepEqual(fs.readdirSync(path.join(exported, 'elements', 'image-thumbs')), ['touch']);
    assert.deepEqual(fs.readdirSync(path.join(exported, 'elements', 'image-thumbs', 'touch')), ['touch-as451105828.png']);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});


/** Git in `dir`, as a developer's own; the commit skips their hooks and signing. */
function git(dir: string, ...args: string[]): string {
  return execFileSync('git', ['-c', 'user.name=Thumbnail test', '-c', 'user.email=thumbnail-test@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], { cwd: dir, encoding: 'utf8' });
}

test("the thumbnail script moves a tracked thumbnail's new letter case into Git's index, folder and file, where git mv fails on a Mac", async () => {
  const sharp = createRequire(path.join(process.cwd(), 'package.json'))('sharp') as typeof import('sharp');
  const { dir, exported } = fixtureCatalog('catalog-thumb-git', ['/elements/images/touch/touch-as451105828.png']);
  fs.mkdirSync(path.join(exported, 'elements', 'images', 'touch'), { recursive: true });
  fs.copyFileSync(path.join(pictures, 'touch', 'touch-as451105828.png'), path.join(exported, 'elements', 'images', 'touch', 'touch-as451105828.png'));
  fs.mkdirSync(path.join(exported, 'elements', 'image-thumbs', 'Touch'), { recursive: true });
  fs.copyFileSync(path.join(thumbs, 'touch', 'touch-as451105828.png'), path.join(exported, 'elements', 'image-thumbs', 'Touch', 'Touch-AS451105828.png'));
  // Newer than the picture, so it counts as up to date once it has the right name.
  fs.utimesSync(path.join(exported, 'elements', 'image-thumbs', 'Touch', 'Touch-AS451105828.png'), new Date(), new Date(Date.now() + 60_000));
  git(dir, 'init', '-q');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '--no-verify', '-m', 'thumbnails under another letter case');
  const tracked = (folder: string) => git(dir, 'ls-files', '-s', '--', folder).trim().split('\n').filter(Boolean);
  const [blob] = tracked('out/elements/image-thumbs').map((line) => line.split(' ')[1]);

  const done = await makeThumbnails({ sharp, publicDir: exported, repoRoot: dir });
  assert.equal(done.made, 0, 'kept as it was, only renamed');
  assert.deepEqual(done.inGit, [{ from: 'out/elements/image-thumbs/Touch/Touch-AS451105828.png', to: 'out/elements/image-thumbs/touch/touch-as451105828.png' }]);
  assert.deepEqual(
    tracked('out/elements/image-thumbs').map((line) => line.split('\t')[1]),
    ['out/elements/image-thumbs/touch/touch-as451105828.png'],
    "Git's index has the library's name, and the old one no longer"
  );
  assert.equal(tracked('out/elements/image-thumbs')[0].split(' ')[1], blob, 'the same content');
  assert.deepEqual(
    git(dir, 'status', '--porcelain').trim().split('\n'),
    ['R  out/elements/image-thumbs/Touch/Touch-AS451105828.png -> out/elements/image-thumbs/touch/touch-as451105828.png'],
    'a rename, ready to commit, and nothing else changed'
  );
  fs.rmSync(dir, { recursive: true, force: true });
});

test('the thumbnail script writes nothing through a link where a thumbnail or its folder goes, and says so', async () => {
  const sharp = createRequire(path.join(process.cwd(), 'package.json'))('sharp') as typeof import('sharp');
  for (const linked of ['file', 'folder'] as const) {
    const { dir, exported } = fixtureCatalog(`catalog-thumb-link-${linked}`, ['/elements/images/touch/touch-as451105828.png']);
    fs.mkdirSync(path.join(exported, 'elements', 'images', 'touch'), { recursive: true });
    fs.copyFileSync(path.join(pictures, 'touch', 'touch-as451105828.png'), path.join(exported, 'elements', 'images', 'touch', 'touch-as451105828.png'));
    // What the link points at, outside the export.
    const elsewhere = path.join(dir, 'elsewhere');
    fs.mkdirSync(elsewhere);
    fs.writeFileSync(path.join(elsewhere, 'touch-as451105828.png'), 'not to be touched');
    const thumbFolder = path.join(exported, 'elements', 'image-thumbs', 'touch');
    if (linked === 'file') {
      fs.mkdirSync(thumbFolder, { recursive: true });
      fs.symlinkSync(path.join(elsewhere, 'touch-as451105828.png'), path.join(thumbFolder, 'touch-as451105828.png'));
    } else {
      fs.mkdirSync(path.dirname(thumbFolder), { recursive: true });
      fs.symlinkSync(elsewhere, thumbFolder);
    }
    await assert.rejects(
      makeThumbnails({ sharp, publicDir: exported, repoRoot: dir, all: true }),
      (error: Error) => error.message.includes(linked === 'file' ? 'touch-as451105828.png is a link' : `${path.join('image-thumbs', 'touch')} is a link`),
      linked
    );
    assert.equal(fs.readFileSync(path.join(elsewhere, 'touch-as451105828.png'), 'utf8'), 'not to be touched', `${linked}: what the link points at is as it was`);
    assert.deepEqual(fs.readdirSync(elsewhere), ['touch-as451105828.png'], `${linked}: nothing new where it points`);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a linked folder is turned down before anything in it is renamed to the letter case the library gives', async () => {
  const sharp = createRequire(path.join(process.cwd(), 'package.json'))('sharp') as typeof import('sharp');
  const { dir, exported } = fixtureCatalog('catalog-thumb-link-case', ['/elements/images/touch/touch-as451105828.png']);
  fs.mkdirSync(path.join(exported, 'elements', 'images', 'touch'), { recursive: true });
  fs.copyFileSync(path.join(pictures, 'touch', 'touch-as451105828.png'), path.join(exported, 'elements', 'images', 'touch', 'touch-as451105828.png'));
  // The link has the library's name; the file where it points doesn't.
  const elsewhere = path.join(dir, 'elsewhere');
  fs.mkdirSync(elsewhere);
  fs.writeFileSync(path.join(elsewhere, 'Touch-AS451105828.png'), 'not to be touched');
  fs.mkdirSync(path.join(exported, 'elements', 'image-thumbs'), { recursive: true });
  fs.symlinkSync(elsewhere, path.join(exported, 'elements', 'image-thumbs', 'touch'));
  await assert.rejects(makeThumbnails({ sharp, publicDir: exported, repoRoot: dir }), (error: Error) => error.message.includes(`${path.join('image-thumbs', 'touch')} is a link`));
  assert.deepEqual(fs.readdirSync(elsewhere), ['Touch-AS451105828.png'], 'where the link points, the name is as it was');
  assert.equal(fs.readFileSync(path.join(elsewhere, 'Touch-AS451105828.png'), 'utf8'), 'not to be touched');
  fs.rmSync(dir, { recursive: true, force: true });
});

test("a run after one that found Git's index locked moves the new letter case into the index, and stages nothing else", async () => {
  const sharp = createRequire(path.join(process.cwd(), 'package.json'))('sharp') as typeof import('sharp');
  const { dir, exported } = fixtureCatalog('catalog-thumb-git-lock', ['/elements/images/touch/touch-as451105828.png']);
  fs.mkdirSync(path.join(exported, 'elements', 'images', 'touch'), { recursive: true });
  fs.copyFileSync(path.join(pictures, 'touch', 'touch-as451105828.png'), path.join(exported, 'elements', 'images', 'touch', 'touch-as451105828.png'));
  const folder = path.join(exported, 'elements', 'image-thumbs', 'Touch');
  fs.mkdirSync(folder, { recursive: true });
  fs.copyFileSync(path.join(thumbs, 'touch', 'touch-as451105828.png'), path.join(folder, 'Touch-AS451105828.png'));
  fs.utimesSync(path.join(folder, 'Touch-AS451105828.png'), new Date(), new Date(Date.now() + 60_000));
  // Someone's file in the same folder, tracked.
  fs.writeFileSync(path.join(folder, 'notes.txt'), 'as committed\n');
  git(dir, 'init', '-q');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '--no-verify', '-m', 'thumbnails under another letter case');
  // Then an edit nobody has staged, a new file nobody has added, and another Git command holding the index.
  fs.writeFileSync(path.join(folder, 'notes.txt'), 'edited, not staged\n');
  fs.writeFileSync(path.join(folder, 'draft.txt'), 'not added\n');
  const lock = path.join(dir, '.git', 'index.lock');
  fs.writeFileSync(lock, '');
  const tracked = () => git(dir, 'ls-files').trim().split('\n').filter((file) => file.includes('image-thumbs'));
  const before = tracked();

  await assert.rejects(makeThumbnails({ sharp, publicDir: exported, repoRoot: dir }), (error: Error) =>
    error.message.includes("Git's index still has 2 files under the old letter case") && error.message.includes('Run this again once Git is done')
  );
  assert.deepEqual(fs.readdirSync(path.join(exported, 'elements', 'image-thumbs')), ['touch'], 'the disk has the new name');
  assert.deepEqual(tracked(), before, "Git's index doesn't yet");

  fs.rmSync(lock);
  const done = await makeThumbnails({ sharp, publicDir: exported, repoRoot: dir });
  assert.deepEqual(done.renamed, [], 'nothing left to rename on the disk');
  assert.deepEqual(done.inGit, [
    { from: 'out/elements/image-thumbs/Touch/Touch-AS451105828.png', to: 'out/elements/image-thumbs/touch/touch-as451105828.png' },
    { from: 'out/elements/image-thumbs/Touch/notes.txt', to: 'out/elements/image-thumbs/touch/notes.txt' },
  ]);
  assert.deepEqual(
    git(dir, 'status', '--porcelain').trim().split('\n').sort(),
    [
      'R  out/elements/image-thumbs/Touch/Touch-AS451105828.png -> out/elements/image-thumbs/touch/touch-as451105828.png',
      'RM out/elements/image-thumbs/Touch/notes.txt -> out/elements/image-thumbs/touch/notes.txt',
      '?? out/elements/image-thumbs/touch/draft.txt',
    ].sort(),
    'renames only: the edit is still not staged and the new file still not added'
  );
  assert.equal(git(dir, 'show', ':out/elements/image-thumbs/touch/notes.txt'), 'as committed\n');
  fs.rmSync(dir, { recursive: true, force: true });
});

test("two spellings of a thumbnail in Git's index are made one only when they hold the same version", async () => {
  const sharp = createRequire(path.join(process.cwd(), 'package.json'))('sharp') as typeof import('sharp');
  for (const same of [false, true]) {
    const { dir, exported } = fixtureCatalog(`catalog-thumb-git-twice-${same}`, ['/elements/images/touch/touch-as451105828.png']);
    fs.mkdirSync(path.join(exported, 'elements', 'images', 'touch'), { recursive: true });
    fs.copyFileSync(path.join(pictures, 'touch', 'touch-as451105828.png'), path.join(exported, 'elements', 'images', 'touch', 'touch-as451105828.png'));
    const folder = path.join(exported, 'elements', 'image-thumbs', 'Touch');
    fs.mkdirSync(folder, { recursive: true });
    fs.copyFileSync(path.join(thumbs, 'touch', 'touch-as451105828.png'), path.join(folder, 'Touch-AS451105828.png'));
    fs.utimesSync(path.join(folder, 'Touch-AS451105828.png'), new Date(), new Date(Date.now() + 60_000));
    git(dir, 'init', '-q');
    git(dir, 'add', '-A');
    git(dir, 'commit', '-q', '--no-verify', '-m', 'thumbnails under another letter case');
    const committed = git(dir, 'ls-files', '-s').split('\n').find((line) => line.includes('image-thumbs'))!.split(' ')[1];
    // The library's spelling staged as well: the same version, or another one.
    const other = same ? committed : execFileSync('git', ['hash-object', '-w', '--stdin'], { cwd: dir, input: 'another version', encoding: 'utf8' }).trim();
    git(dir, 'update-index', '--add', '--cacheinfo', `100644,${other},out/elements/image-thumbs/touch/touch-as451105828.png`);
    const before = git(dir, 'ls-files', '-s');

    const done = makeThumbnails({ sharp, publicDir: exported, repoRoot: dir });
    if (same) {
      await done;
      assert.deepEqual(
        git(dir, 'ls-files', '-s').trim().split('\n').filter((line) => line.includes('image-thumbs')),
        [`100644 ${committed} 0\tout/elements/image-thumbs/touch/touch-as451105828.png`],
        'one entry, the version both held'
      );
    } else {
      await assert.rejects(done, (error: Error) =>
        error.message.includes("Git's index has two versions of out/elements/image-thumbs/touch/touch-as451105828.png") && error.message.includes("The index wasn't changed")
      );
      assert.equal(git(dir, 'ls-files', '-s'), before, 'both versions still staged');
    }
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a thumbnail only marked to be added (git add -N) isn't moved in Git's index, which would stage an empty file", async () => {
  const sharp = createRequire(path.join(process.cwd(), 'package.json'))('sharp') as typeof import('sharp');
  const { dir, exported } = fixtureCatalog('catalog-thumb-git-intent', ['/elements/images/touch/touch-as451105828.png']);
  fs.mkdirSync(path.join(exported, 'elements', 'images', 'touch'), { recursive: true });
  fs.copyFileSync(path.join(pictures, 'touch', 'touch-as451105828.png'), path.join(exported, 'elements', 'images', 'touch', 'touch-as451105828.png'));
  git(dir, 'init', '-q');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '--no-verify', '-m', 'the picture');
  const folder = path.join(exported, 'elements', 'image-thumbs', 'Touch');
  fs.mkdirSync(folder, { recursive: true });
  fs.copyFileSync(path.join(thumbs, 'touch', 'touch-as451105828.png'), path.join(folder, 'Touch-AS451105828.png'));
  fs.utimesSync(path.join(folder, 'Touch-AS451105828.png'), new Date(), new Date(Date.now() + 60_000));
  git(dir, 'add', '-N', 'out/elements/image-thumbs/Touch/Touch-AS451105828.png');
  const before = git(dir, 'ls-files', '-s');

  await assert.rejects(makeThumbnails({ sharp, publicDir: exported, repoRoot: dir }), (error: Error) =>
    error.message.includes("out/elements/image-thumbs/Touch/Touch-AS451105828.png has nothing in Git's index") && error.message.includes("The index wasn't changed")
  );
  assert.equal(git(dir, 'ls-files', '-s'), before, 'nothing staged in its place');
  assert.equal(
    fs.statSync(path.join(exported, 'elements', 'image-thumbs', 'touch', 'touch-as451105828.png')).size,
    fs.statSync(path.join(thumbs, 'touch', 'touch-as451105828.png')).size,
    'the thumbnail on the disk is whole'
  );
  fs.rmSync(dir, { recursive: true, force: true });
});

test("a marked thumbnail that Git takes for a rename, or whose file has gone, isn't moved either", async () => {
  const sharp = createRequire(path.join(process.cwd(), 'package.json'))('sharp') as typeof import('sharp');
  for (const how of ['renamed', 'gone'] as const) {
    const { dir, exported } = fixtureCatalog(`catalog-thumb-git-intent-${how}`, ['/elements/images/touch/touch-as451105828.png']);
    fs.mkdirSync(path.join(exported, 'elements', 'images', 'touch'), { recursive: true });
    fs.copyFileSync(path.join(pictures, 'touch', 'touch-as451105828.png'), path.join(exported, 'elements', 'images', 'touch', 'touch-as451105828.png'));
    // For a rename, a committed file with the same bytes, then deleted.
    if (how === 'renamed') fs.copyFileSync(path.join(thumbs, 'touch', 'touch-as451105828.png'), path.join(exported, 'old-thumbnail.png'));
    git(dir, 'init', '-q');
    git(dir, 'add', '-A');
    git(dir, 'commit', '-q', '--no-verify', '-m', 'the picture');
    if (how === 'renamed') fs.rmSync(path.join(exported, 'old-thumbnail.png'));
    const folder = path.join(exported, 'elements', 'image-thumbs', 'Touch');
    fs.mkdirSync(folder, { recursive: true });
    fs.copyFileSync(path.join(thumbs, 'touch', 'touch-as451105828.png'), path.join(folder, 'Touch-AS451105828.png'));
    fs.utimesSync(path.join(folder, 'Touch-AS451105828.png'), new Date(), new Date(Date.now() + 60_000));
    git(dir, 'add', '-N', 'out/elements/image-thumbs/Touch/Touch-AS451105828.png');
    if (how === 'gone') fs.rmSync(path.join(folder, 'Touch-AS451105828.png'));
    assert.ok(!git(dir, 'diff', '--name-only', '--diff-filter=A').includes('Touch-AS451105828.png'), `${how}: not in Git's list of added files`);
    const before = git(dir, 'ls-files', '-s');

    await assert.rejects(makeThumbnails({ sharp, publicDir: exported, repoRoot: dir }), (error: Error) => error.message.includes("has nothing in Git's index"), how);
    assert.equal(git(dir, 'ls-files', '-s'), before, `${how}: nothing staged in its place`);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('an empty file in a thumbnail\'s place counts as missing, as the CLI pack sees it, and is made again', async () => {
  const sharp = createRequire(path.join(process.cwd(), 'package.json'))('sharp') as typeof import('sharp');
  const { dir, exported } = fixtureCatalog('catalog-thumb-empty', ['/elements/images/touch/touch-as451105828.png']);
  fs.mkdirSync(path.join(exported, 'elements', 'images', 'touch'), { recursive: true });
  fs.copyFileSync(path.join(pictures, 'touch', 'touch-as451105828.png'), path.join(exported, 'elements', 'images', 'touch', 'touch-as451105828.png'));
  const thumb = path.join(exported, 'elements', 'image-thumbs', 'touch', 'touch-as451105828.png');
  fs.mkdirSync(path.dirname(thumb), { recursive: true });
  fs.writeFileSync(thumb, '');
  fs.utimesSync(thumb, new Date(), new Date(Date.now() + 60_000));
  assert.deepEqual(await missingThumbnails(exported, dir), ['elements/images/touch/touch-as451105828.png']);
  const done = await makeThumbnails({ sharp, publicDir: exported, repoRoot: dir });
  assert.equal(done.made, 1);
  assert.ok(fs.statSync(thumb).size > 0);
  assert.deepEqual(await missingThumbnails(exported, dir), []);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a thumbnail written where a link is replaces the link, and leaves what it points at alone', async () => {
  const sharp = createRequire(path.join(process.cwd(), 'package.json'))('sharp') as typeof import('sharp');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'osg-thumb-over-link-'));
  const target = path.join(dir, 'target.png');
  fs.writeFileSync(target, 'not to be touched');
  const to = path.join(dir, 'thumb.png');
  fs.symlinkSync(target, to);
  await makeThumbnail(sharp, path.join(pictures, 'touch', 'touch-as451105828.png'), to);
  assert.equal(fs.lstatSync(to).isFile(), true, 'a real file now');
  assert.equal(fs.readFileSync(target, 'utf8'), 'not to be touched');
  assert.deepEqual(fs.readdirSync(dir).sort(), ['target.png', 'thumb.png'], 'no file of its own left behind');
  fs.rmSync(dir, { recursive: true, force: true });
});
