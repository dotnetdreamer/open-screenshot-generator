// Builds out-desktop/, the files the desktop app carries: everything in out/
// except the template pictures (the pictures under data/projects), which are
// most of the app's size. The app loads those from the web editor the first
// time the page asks for one, the way the web editor itself loads them, and
// keeps a copy (src-tauri/src/web_files.rs).
//
//   node scripts/desktop-files.mjs
//
// tauri.conf.json runs it after `npm run build` and builds the app from
// out-desktop/. It writes web-files.json there: the pictures left out, which
// are the only files the app will download, each with the sha256 of its bytes,
// which a download has to match. out/ stays whole for the CLI and the web.

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = path.join(root, 'out');
const target = path.join(root, 'out-desktop');

// web_files.rs checks a download against the same extensions.
const PICTURE = /\.(png|jpe?g|webp|gif|avif)$/i;

/** Whether a file of the export, by its path with forward slashes, is left to download. */
export function leftToDownload(relativePath) {
  return relativePath.startsWith('data/projects/') && PICTURE.test(relativePath);
}

function walk(dir, relative = '') {
  const files = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = relative ? `${relative}/${entry.name}` : entry.name;
    if (entry.isDirectory()) files.push(...walk(path.join(dir, entry.name), rel));
    else if (entry.isFile()) files.push(rel);
  }
  return files;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (!fs.existsSync(path.join(source, 'index.html'))) {
    console.error('out/index.html is missing. Run `npm run build` first.');
    process.exit(1);
  }
  fs.rmSync(target, { recursive: true, force: true });

  const left = {};
  let leftCount = 0;
  let carried = 0;
  let carriedBytes = 0;
  let leftBytes = 0;
  for (const rel of walk(source)) {
    const from = path.join(source, rel);
    const size = fs.statSync(from).size;
    if (leftToDownload(rel)) {
      left[rel] = createHash('sha256').update(fs.readFileSync(from)).digest('hex');
      leftCount += 1;
      leftBytes += size;
      continue;
    }
    const to = path.join(target, rel);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    // A clone where the disk can make one (APFS, btrfs), a copy elsewhere.
    fs.copyFileSync(from, to, fs.constants.COPYFILE_FICLONE);
    carried += 1;
    carriedBytes += size;
  }
  if (fs.existsSync(path.join(target, 'web-files.json'))) {
    console.error('out/ already has a web-files.json, which this script writes.');
    process.exit(1);
  }
  const files = Object.fromEntries(Object.entries(left).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
  fs.writeFileSync(path.join(target, 'web-files.json'), `${JSON.stringify({ files })}\n`);

  const mb = (bytes) => `${(bytes / 1e6).toFixed(1)} MB`;
  console.log(`out-desktop: ${carried} files carried (${mb(carriedBytes)}), ${leftCount} template pictures to download when first used (${mb(leftBytes)})`);
}
