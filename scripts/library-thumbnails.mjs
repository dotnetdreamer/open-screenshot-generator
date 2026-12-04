// Makes the small copies the Images tab shows: one per picture under
// public/elements/images, at most 192 px on its longer side, in
// public/elements/image-thumbs under the same name, and one per template
// picture the library shares (a src under /data/projects in
// src/lib/imageLibrary.ts) in its _projects folder. A tile draws its picture
// at most 65 px across, so 192 px is sharp on a 3x screen. The desktop app
// carries these and downloads a full picture only when it's added
// (scripts/desktop-files.mjs).
//
//   node scripts/library-thumbnails.mjs          make the missing and outdated ones
//   node scripts/library-thumbnails.mjs --all    make every one again
//
// Run it after adding a library picture and commit what it writes;
// tests/unit/libraryThumbnails.test.ts fails while one is missing, and so
// does the CLI's pack (cli/scripts/pack-editor.mjs), which also refuses a
// picture the library lists and the export doesn't have. It needs sharp,
// which Next installs.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const PICTURE = /\.(png|jpe?g|webp)$/i;
const SIDE = 192;

function walk(dir, relative = '') {
  const files = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = relative ? `${relative}/${entry.name}` : entry.name;
    if (entry.isDirectory()) files.push(...walk(path.join(dir, entry.name), rel));
    else if (entry.isFile() && PICTURE.test(entry.name)) files.push(rel);
  }
  return files;
}

/** esbuild, from the repository's node_modules (Next installs it). */
function esbuild(repoRoot) {
  for (const from of [repoRoot, root, process.cwd()]) {
    try {
      return createRequire(path.join(from, 'package.json'))('esbuild');
    } catch {
      // Not installed from there; try the next.
    }
  }
  throw new Error('esbuild is missing. Run `npm ci`, which installs it with Next.');
}

const catalogs = new Map();

/**
 * Every picture the library lists, by its address in the app: the `src` of
 * each item in IMAGE_CATEGORIES, read from src/lib/imageLibrary.ts (under
 * `repoRoot`) by building it as the app does, so an entry counts however its
 * address is written. Its own pictures are under /elements/images, and the
 * template pictures it shares under /data/projects.
 */
export function librarySources(repoRoot = root) {
  if (!catalogs.has(repoRoot)) {
    catalogs.set(
      repoRoot,
      (async () => {
        const built = await esbuild(repoRoot).build({
          entryPoints: [path.join(repoRoot, 'src', 'lib', 'imageLibrary.ts')],
          bundle: true,
          format: 'esm',
          platform: 'node',
          write: false,
          logLevel: 'silent',
          alias: { '@': path.join(repoRoot, 'src') },
        });
        const code = Buffer.from(built.outputFiles[0].text).toString('base64');
        const { IMAGE_CATEGORIES } = await import(`data:text/javascript;base64,${code}`);
        return IMAGE_CATEGORIES.flatMap((category) => category.items.map((item) => item.src));
      })()
    );
  }
  return catalogs.get(repoRoot);
}

/**
 * Each library picture under `publicDir` (public/, or the export made from
 * it) and where its thumbnail goes there, as libraryThumbnail() names it:
 * every picture in the library's folder, and every one the library lists,
 * wherever it is and whether or not it's there.
 */
export async function thumbnailJobs(publicDir = path.join(root, 'public'), repoRoot = root) {
  const pictures = path.join(publicDir, 'elements', 'images');
  const thumbs = path.join(publicDir, 'elements', 'image-thumbs');
  const jobs = new Map();
  const add = (rel, from, to) => jobs.set(to, { rel, from, to });
  if (fs.existsSync(pictures)) for (const rel of walk(pictures)) add(rel, path.join(pictures, rel), path.join(thumbs, rel));
  for (const src of await librarySources(repoRoot)) {
    if (!PICTURE.test(src)) continue;
    if (src.startsWith('/elements/images/')) {
      const rel = src.slice('/elements/images/'.length);
      add(rel, path.join(pictures, rel), path.join(thumbs, rel));
    } else if (src.startsWith('/data/projects/')) {
      const rel = src.slice('/data/projects/'.length);
      add(`_projects/${rel}`, path.join(publicDir, 'data', 'projects', rel), path.join(thumbs, '_projects', rel));
    }
  }
  return [...jobs.values()];
}

/**
 * Whether `rel` (with forward slashes) names a file under `dir` the way the
 * CLI's pack takes one (the walk in cli/scripts/pack-editor.mjs): a real file
 * with something in it, in real folders, no link and nothing hidden on the
 * way, and the names exactly, letter case and all. A Mac's disk finds
 * "Touch/a.png" when the file is "touch/a.png"; the web editor's host and the
 * manifest don't. An empty file is no picture: one Git staged in a
 * thumbnail's place would have shipped as a blank tile. `listings` keeps each
 * folder's entries for the next look.
 */
export function existsExactly(dir, rel, listings = new Map()) {
  const parts = rel.split('/');
  let at = dir;
  for (const [index, part] of parts.entries()) {
    let entries = listings.get(at);
    if (!entries) {
      try {
        entries = new Map(fs.readdirSync(at, { withFileTypes: true }).map((entry) => [entry.name, entry]));
      } catch {
        entries = new Map();
      }
      listings.set(at, entries);
    }
    const entry = entries.get(part);
    const last = index === parts.length - 1;
    if (!entry || part.startsWith('.') || !(last ? entry.isFile() : entry.isDirectory())) return false;
    at = path.join(at, part);
  }
  try {
    return fs.statSync(at).size > 0;
  } catch {
    return false;
  }
}

/**
 * Renames whatever on the way to `rel` under `dir` matches it but for letter
 * case, so the disk holds it under the name the library gives. It stops at a
 * link: what's under one is wherever it points, which makeThumbnails turns
 * down, and it changes nothing there. Returns each rename, outermost first.
 */
export function fixLetterCase(dir, rel) {
  const renamed = [];
  let at = dir;
  for (const part of rel.split('/')) {
    let names;
    try {
      names = fs.readdirSync(at);
    } catch {
      break;
    }
    const name = names.includes(part) ? part : names.find((other) => other.toLowerCase() === part.toLowerCase());
    if (!name || fs.lstatSync(path.join(at, name)).isSymbolicLink()) break;
    if (name !== part) {
      // Through a name of its own: on a disk that ignores case, a rename to the
      // other case alone is no rename.
      const between = path.join(at, `${part}.case-${process.pid}`);
      fs.renameSync(path.join(at, name), between);
      fs.renameSync(between, path.join(at, part));
      renamed.push({ from: path.relative(dir, path.join(at, name)), to: path.relative(dir, path.join(at, part)) });
    }
    at = path.join(at, part);
  }
  return renamed;
}

/**
 * Puts Git's index in step with the disk's letter case for each of `rels`
 * (thumbnails under `dir`, with forward slashes) and the folders on the way
 * to it, everything else in those folders included. On a Mac's disk, which
 * ignores case, Git sees no change when a file or folder is renamed that way,
 * and `git mv` can't move a folder to another case of its own name ("Invalid
 * argument"). Each entry moves with the content the index has for it, as
 * `git mv` would: an edit nobody staged stays unstaged, and nothing new is
 * added. Two spellings in the index that hold different versions, and an
 * entry with nothing in the index, are named and the index is left as it is.
 * It compares the index with the disk every time, so a
 * run puts right what an earlier one couldn't tell Git, while another Git
 * command held the index say. Returns each entry moved: none outside a Git
 * repository.
 */
export function matchIndexCase(dir, rels) {
  let top;
  try {
    top = execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return [];
  }
  const listings = new Map();
  /** Each thumbnail on the disk and each folder on its way, under `dir`, by that path in lower case. */
  const named = new Map();
  for (const rel of rels) {
    if (!existsExactly(dir, rel, listings)) continue;
    const parts = rel.split('/');
    for (let end = 1; end <= parts.length; end++) {
      const sub = parts.slice(0, end).join('/');
      named.set(sub.toLowerCase(), sub);
    }
  }
  if (!named.size) return [];
  const base = path.relative(top, fs.realpathSync(dir)).split(path.sep).join('/');
  const under = base ? `${base}/` : '';
  const entries = execFileSync('git', ['ls-files', '-s', '-z'], { cwd: top, encoding: 'utf8', maxBuffer: 1 << 28 })
    .split('\0')
    .filter(Boolean)
    .map((line) => {
      const tab = line.indexOf('\t');
      const [mode, object, stage] = line.slice(0, tab).split(' ');
      return { mode, object, stage, file: line.slice(tab + 1) };
    });
  const moves = [];
  for (const entry of entries) {
    if (!entry.file.startsWith(under)) continue;
    // Each part of the path that's a thumbnail or a folder on the way to one
    // takes the disk's letter case, one part at a time; the rest stays.
    const parts = [];
    for (const part of entry.file.slice(under.length).split('/')) {
      const sub = named.get([...parts, part].join('/').toLowerCase());
      parts.push(sub ? sub.slice(sub.lastIndexOf('/') + 1) : part);
    }
    const to = under + parts.join('/');
    if (to !== entry.file) moves.push({ ...entry, to });
  }
  if (!moves.length) return [];
  // An entry with nothing in the index, one marked with git add -N or a file
  // staged empty, would stage an empty file in its place. The content is what
  // tells: Git's own list of added files leaves a marked entry out when it
  // takes it for a rename, or once its file has gone.
  const emptyBlob = execFileSync('git', ['hash-object', '-t', 'blob', '--stdin'], { cwd: top, input: '', encoding: 'utf8' }).trim();
  const hollow = moves.find(({ object }) => object === emptyBlob);
  if (hollow) {
    throw new Error(
      `${hollow.file} has nothing in Git's index (marked with git add -N, or staged empty), so moving it would stage an empty file. Add the file with git add, or take it out of the index, then run this again. The index wasn't changed.`
    );
  }
  // Where two spellings meet, the index already holding the new name or two
  // entries moving to it, they must hold the same thing: one version would
  // be dropped otherwise, someone's staged edit say. Then nothing changes.
  const byPath = new Map(entries.map((entry) => [entry.file, entry]));
  /** The entry each new name gets, where the index doesn't have it yet. */
  const arriving = new Map();
  for (const move of moves) {
    const there = byPath.get(move.to) ?? arriving.get(move.to);
    if (there && (there.mode !== move.mode || there.object !== move.object || there.stage !== move.stage)) {
      throw new Error(
        `Git's index has two versions of ${move.to} in different letter case, ${there.file} and ${move.file}, and they differ. Take the one you don't want out of Git's index, then run this again. The index wasn't changed.`
      );
    }
    if (!byPath.has(move.to)) arriving.set(move.to, move);
  }
  const records = [
    ...moves.map(({ object, file }) => `0 ${'0'.repeat(object.length)}\t${file}`),
    // Where the index has the new name as well, that entry stays as it is.
    ...[...arriving.values()].map(({ mode, object, stage, to }) => `${mode} ${object} ${stage}\t${to}`),
  ];
  try {
    execFileSync('git', ['update-index', '-z', '--index-info'], { cwd: top, input: `${records.join('\0')}\0`, stdio: ['pipe', 'ignore', 'pipe'] });
  } catch (error) {
    const said = String(error.stderr || error.message).trim();
    const one = moves.length === 1;
    throw new Error(
      `Git's index still has ${one ? 'a file' : `${moves.length} files`} under the old letter case (${one ? moves[0].file : `${moves[0].file} first`}). Git said: ${said}\n  Run this again once Git is done, and it moves ${one ? 'it' : 'them'} then.`
    );
  }
  return moves.map(({ file, to }) => ({ from: file, to }));
}

/**
 * The first thing on the way to `rel` under `dir` that isn't a real folder,
 * or at the end a real file, and what it is; null when there's none, nothing
 * there yet included. The CLI's pack takes neither (existsExactly), and a
 * thumbnail written through a link would land wherever the link points.
 */
function notReal(dir, rel) {
  const parts = rel.split('/');
  let at = dir;
  for (const [index, part] of parts.entries()) {
    at = path.join(at, part);
    let stat;
    try {
      stat = fs.lstatSync(at);
    } catch {
      return null;
    }
    const last = index === parts.length - 1;
    if (stat.isSymbolicLink()) return { at, what: 'a link' };
    if (last && !stat.isFile()) return { at, what: 'a folder where the thumbnail goes' };
    if (!last && !stat.isDirectory()) return { at, what: 'a file where a folder goes' };
  }
  return null;
}

/** The thumbnails `publicDir` is missing, by the picture's path under it. */
export async function missingThumbnails(publicDir, repoRoot = root) {
  const listings = new Map();
  const under = (file) => path.relative(publicDir, file).split(path.sep).join('/');
  return (await thumbnailJobs(publicDir, repoRoot))
    .filter((job) => !existsExactly(publicDir, under(job.to), listings))
    .map((job) => under(job.from));
}

/**
 * The pictures the library lists that `publicDir` doesn't have, by their path
 * under it: a tile whose picture can't be added, and whose thumbnail may
 * still show.
 */
export async function missingPictures(publicDir, repoRoot = root) {
  const listings = new Map();
  return (await librarySources(repoRoot))
    .filter((src) => src.startsWith('/'))
    .map((src) => src.slice(1))
    .filter((rel) => !existsExactly(publicDir, rel, listings));
}

/**
 * Writes the thumbnail of the picture at `from` to `to`, upright: a JPEG or
 * PNG whose EXIF says to turn it is turned, as Chromium and WebKit both show
 * it. A WebP with such a tag is refused: Chromium shows it as stored and
 * WebKit turns it, so no thumbnail matches both, and the picture itself looks
 * different in the web app and the Mac app. It has to be saved upright.
 */
export async function makeThumbnail(sharp, from, to) {
  const { format, orientation } = await sharp(from).metadata();
  if (format === 'webp' && orientation && orientation !== 1) {
    throw new Error(
      `${from} is a WebP whose EXIF turns it, which Chromium ignores and WebKit doesn't. Save it upright, without the orientation tag, and run this again.`
    );
  }
  fs.mkdirSync(path.dirname(to), { recursive: true });
  const image = sharp(from).rotate().resize({ width: SIDE, height: SIDE, fit: 'inside', withoutEnlargement: true });
  const ext = path.extname(to).toLowerCase();
  const encoded = ext === '.png' ? image.png({ compressionLevel: 9 }) : ext === '.webp' ? image.webp({ quality: 85 }) : image.jpeg({ quality: 85, mozjpeg: true });
  // Into a new file of its own, then over `to`: a rename replaces whatever is
  // there, a link included, and never writes where it points.
  const fresh = path.join(path.dirname(to), `.${path.basename(to)}.${process.pid}.new`);
  try {
    fs.writeFileSync(fresh, await encoded.toBuffer(), { flag: 'wx' });
    fs.renameSync(fresh, to);
  } finally {
    fs.rmSync(fresh, { force: true });
  }
}

/**
 * Makes the thumbnails `publicDir` is missing, or every one with `all`, for
 * the library `repoRoot` holds. One kept under another letter case is put
 * under the library's name first, on the disk and in Git's index, or it would
 * count as up to date here and as missing on the web. Throws when a picture
 * can't have one (a turned WebP), or when a link, or a folder or file in the
 * wrong place, is where a thumbnail goes: nothing is written through it.
 */
export async function makeThumbnails({ sharp, publicDir = path.join(root, 'public'), repoRoot = root, all = false }) {
  const jobs = await thumbnailJobs(publicDir, repoRoot);
  const rels = jobs.map(({ to }) => path.relative(publicDir, to).split(path.sep).join('/'));
  const renamed = [];
  let made = 0;
  let kept = 0;
  let bytes = 0;
  let inGit = [];
  try {
    for (const [index, { from, to }] of jobs.entries()) {
      const rel = rels[index];
      renamed.push(...fixLetterCase(publicDir, rel));
      const blocked = notReal(publicDir, rel);
      if (blocked) {
        throw new Error(
          `${blocked.at} is ${blocked.what}. The CLI's pack takes only real files in real folders, and nothing is written through a link. Take it away and run this again.`
        );
      }
      if (!all && existsExactly(publicDir, rel) && fs.statSync(to).mtimeMs >= fs.statSync(from).mtimeMs) {
        kept += 1;
        bytes += fs.statSync(to).size;
        continue;
      }
      await makeThumbnail(sharp, from, to);
      made += 1;
      bytes += fs.statSync(to).size;
    }
  } finally {
    // Git's index follows the disk, a run that stopped partway included.
    inGit = matchIndexCase(publicDir, rels);
  }
  return { made, kept, bytes, renamed, inGit };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  let sharp;
  try {
    sharp = createRequire(path.join(root, 'package.json'))('sharp');
  } catch {
    console.error('sharp is missing. Run `npm ci`, which installs it with Next.');
    process.exit(1);
  }
  const publicDir = path.join(root, 'public');
  const absent = await missingPictures(publicDir);
  if (absent.length) {
    console.error(`library thumbnails: src/lib/imageLibrary.ts lists pictures public/ doesn't have: ${absent.join(', ')}`);
    console.error('  Put them back, or take them out of the library, and run this again.');
    process.exit(1);
  }
  let done;
  try {
    done = await makeThumbnails({ sharp, publicDir, all: process.argv.includes('--all') });
  } catch (error) {
    console.error(`library thumbnails: ${error instanceof Error ? error.message : error}`);
    process.exit(1);
  }
  console.log(`library thumbnails: ${done.made} made, ${done.kept} up to date, ${(done.bytes / 1e6).toFixed(1)} MB in all`);
  if (done.renamed.length) {
    console.log(`library thumbnails: renamed ${done.renamed.length} to the letter case the library gives.`);
  }
  if (done.inGit.length) {
    console.log(`library thumbnails: Git's index has the new names too (${done.inGit.length} files); commit them with the thumbnails:`);
    for (const { from, to } of done.inGit) console.log(`  ${from} -> ${to}`);
  }
}
