// Builds out-desktop/, the files the desktop app carries: everything in out/
// except what it downloads the first time the page asks for it, which is most
// of the app's size:
//
// - the template pictures (the pictures under data/projects)
// - the image library's pictures (under elements/images); the Images tab
//   shows small copies from elements/image-thumbs, which stay
// - the background remover's engine (cutout/ort/*.wasm), except in the App
//   Store build (--app-store): Apple's guideline 2.5.2 keeps code inside the
//   app, so tauri.appstore.conf.json passes the flag
//
// The app loads those from the web the way the web editor does and keeps a
// copy (src-tauri/src/web_files.rs).
//
//   node scripts/desktop-files.mjs [--app-store]
//
// tauri.conf.json runs it after `npm run build` and builds the app from
// out-desktop/. It writes web-files.json there: the files left out, which are
// the only files the app will download, each with the sha256 of its bytes,
// which a download has to match, and for the engine the address of its npm
// package's own copy, which never changes for a version, so an app keeps
// getting its own engine after the site moves to a newer one. out/ stays whole
// for the CLI and the web.

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = path.join(root, 'out');
const target = path.join(root, 'out-desktop');

// web_files.rs checks a download against the same extensions.
const PICTURE = /\.(png|jpe?g|webp|gif|avif)$/i;
/** The background remover's engine, as scripts/build-cutout.mjs copies it. */
export const ENGINE = 'cutout/ort/ort-wasm-simd-threaded.asyncify.wasm';

/**
 * What a file of the export is, by its path with forward slashes, when the
 * app downloads it: 'template', 'library' or 'engine'. Null when it's carried.
 */
export function downloadKind(relativePath, { appStore = false } = {}) {
  if (relativePath.startsWith('data/projects/') && PICTURE.test(relativePath)) return 'template';
  if (relativePath.startsWith('elements/images/') && PICTURE.test(relativePath)) return 'library';
  if (relativePath === ENGINE && !appStore) return 'engine';
  return null;
}

/** Whether a file of the export is left to download. */
export function leftToDownload(relativePath, options) {
  return downloadKind(relativePath, options) !== null;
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

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

/**
 * The engine's address on jsDelivr, which serves every version's files
 * unchanged, for the onnxruntime-web that the repo at `repoRoot` resolves. The
 * package's version and the engine's folder in it both come from the folder
 * require.resolve found, read through any symlink: taking the folder from
 * there and the package from the repo's node_modules put part of a local path
 * into the address when node_modules was a link (a worktree's), and the editor
 * site then quietly stood in for jsDelivr until it moved to a newer engine.
 * Throws when the address isn't the shape jsDelivr serves.
 */
export function engineAddressFor(repoRoot) {
  const require = createRequire(path.join(repoRoot, 'package.json'));
  const dist = fs.realpathSync(path.dirname(require.resolve('onnxruntime-web/webgpu')));
  let packageDir = dist;
  const isPackage = (dir) => {
    try {
      return JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).name === 'onnxruntime-web';
    } catch {
      return false;
    }
  };
  while (!isPackage(packageDir)) {
    const up = path.dirname(packageDir);
    if (up === packageDir) throw new Error(`No onnxruntime-web package holds ${dist}.`);
    packageDir = up;
  }
  const { version } = JSON.parse(fs.readFileSync(path.join(packageDir, 'package.json'), 'utf8'));
  const folder = path.relative(packageDir, dist).split(path.sep).join('/');
  const url = `https://cdn.jsdelivr.net/npm/onnxruntime-web@${version}/${folder ? `${folder}/` : ''}${path.basename(ENGINE)}`;
  if (!/^https:\/\/cdn\.jsdelivr\.net\/npm\/onnxruntime-web@\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?\/(?:[A-Za-z0-9_-]+\/)*ort-wasm-simd-threaded\.asyncify\.wasm$/.test(url)) {
    throw new Error(`The engine's address isn't one jsDelivr serves: ${url}`);
  }
  return url;
}

/**
 * Where the engine in out/ downloads from. Stops when out/ holds a different
 * file than the package, since the app would then refuse every download.
 */
function engineSource(builtBytes) {
  const require = createRequire(path.join(root, 'package.json'));
  const dist = path.dirname(require.resolve('onnxruntime-web/webgpu'));
  const name = path.basename(ENGINE);
  if (sha256(fs.readFileSync(path.join(dist, name))) !== sha256(builtBytes)) {
    console.error(`out/${ENGINE} is not the onnxruntime-web package's ${name}. Run \`npm run build\` again.`);
    process.exit(1);
  }
  try {
    return engineAddressFor(root);
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const appStore = process.argv.includes('--app-store');
  if (!fs.existsSync(path.join(source, 'index.html'))) {
    console.error('out/index.html is missing. Run `npm run build` first.');
    process.exit(1);
  }
  fs.rmSync(target, { recursive: true, force: true });

  const left = {};
  const sources = {};
  const kinds = { template: [0, 0], library: [0, 0], engine: [0, 0] };
  let carried = 0;
  let carriedBytes = 0;
  for (const rel of walk(source)) {
    const from = path.join(source, rel);
    const size = fs.statSync(from).size;
    const kind = downloadKind(rel, { appStore });
    if (kind) {
      const bytes = fs.readFileSync(from);
      left[rel] = sha256(bytes);
      if (kind === 'engine') sources[rel] = engineSource(bytes);
      kinds[kind][0] += 1;
      kinds[kind][1] += size;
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
  const sorted = (map) => Object.fromEntries(Object.entries(map).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
  const list = Object.keys(sources).length ? { files: sorted(left), sources: sorted(sources) } : { files: sorted(left) };
  fs.writeFileSync(path.join(target, 'web-files.json'), `${JSON.stringify(list)}\n`);

  const mb = (bytes) => `${(bytes / 1e6).toFixed(1)} MB`;
  const engine = kinds.engine[0] ? `the background remover's engine (${mb(kinds.engine[1])})` : "not the background remover's engine, which stays in the app";
  console.log(
    `out-desktop: ${carried} files carried (${mb(carriedBytes)}). Downloaded when first used: ` +
      `${kinds.template[0]} template pictures (${mb(kinds.template[1])}), ` +
      `${kinds.library[0]} library pictures (${mb(kinds.library[1])}), ${engine}`
  );
}
