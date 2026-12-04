// What the App Store build may download and must carry, checked on the clean
// checkout build.mjs makes. Apple's guideline 2.5.2 keeps code inside the app:
// only pictures may download (scripts/desktop-files.mjs with --app-store), and
// the background remover's engine has to be in the app, byte for byte the one
// the build made. downloadProblems reads what went into the app (out-desktop);
// embeddedProblems looks for it inside the finished app's binary.

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

/** The background remover's engine, as scripts/build-cutout.mjs copies it into out/. */
export const ENGINE = 'cutout/ort/ort-wasm-simd-threaded.asyncify.wasm';
const PICTURE = /\.(png|jpe?g|webp|gif|avif)$/i;

/**
 * What is wrong with what the build in `source` downloads and carries, and how
 * many pictures it downloads. No problems means the app downloads only
 * pictures and carries the engine.
 */
export function downloadProblems(source) {
  const problems = [];
  const listFile = path.join(source, 'out-desktop', 'web-files.json');
  if (!fs.existsSync(listFile)) return { problems: ['out-desktop/web-files.json is missing, so the desktop file split did not run.'], pictures: 0 };
  const list = JSON.parse(fs.readFileSync(listFile, 'utf8'));
  const files = Object.keys(list.files ?? {});
  const code = files.filter((file) => !PICTURE.test(file));
  if (code.length) problems.push(`The app would download code, which the App Store doesn't allow: ${code.join(', ')}.`);
  const sourced = Object.keys(list.sources ?? {});
  if (sourced.length) problems.push(`The app would download from outside the editor site: ${sourced.join(', ')}.`);
  const built = path.join(source, 'out', ...ENGINE.split('/'));
  const carried = path.join(source, 'out-desktop', ...ENGINE.split('/'));
  if (!fs.existsSync(built)) {
    problems.push(`out/${ENGINE} is missing, so the build made no background remover engine.`);
  } else if (!fs.existsSync(carried) || !fs.readFileSync(carried).equals(fs.readFileSync(built))) {
    problems.push(`The background remover's engine isn't inside the app (out-desktop/${ENGINE}), and the App Store build has to carry it.`);
  }
  return { problems, pictures: files.length - code.length };
}

/** The folders Tauri's build compresses the app's files into before it compiles them in, one per target. */
function builtInFolders(source) {
  const target = path.join(source, 'src-tauri', 'target');
  const folders = [];
  const releases = [path.join(target, 'release')];
  if (fs.existsSync(target)) {
    for (const name of fs.readdirSync(target)) releases.push(path.join(target, name, 'release'));
  }
  for (const release of releases) {
    const build = path.join(release, 'build');
    if (!fs.existsSync(build)) continue;
    for (const crate of fs.readdirSync(build)) {
      const folder = path.join(build, crate, 'out', 'tauri-codegen-assets');
      if (fs.existsSync(folder)) folders.push(folder);
    }
  }
  return folders;
}

/** A Mach-O binary of one architecture, read as a big-endian word: either byte order, 32 or 64-bit. */
const THIN = new Set([0xfeedface, 0xfeedfacf, 0xcefaedfe, 0xcffaedfe]);
/** A universal binary: fat_arch entries with 32-bit offsets, or fat_arch_64 with 64-bit ones. */
const FAT = 0xcafebabe;
const FAT_64 = 0xcafebabf;

/** The architecture lipo names for a CPU type and subtype. */
function archName(cpu, subtype) {
  const sub = subtype & 0x00ffffff;
  if (cpu === 0x0100000c) return sub === 2 ? 'arm64e' : 'arm64';
  if (cpu === 0x01000007) return sub === 8 ? 'x86_64h' : 'x86_64';
  return `cpu ${cpu.toString(16)}`;
}

/**
 * Each architecture's part of a Mach-O binary: the parts of a universal one,
 * or the binary itself with no name. Null when it isn't a Mach-O binary this
 * reads, or a part lies outside the file.
 */
function architectures(binary) {
  if (binary.length < 8) return null;
  const magic = binary.readUInt32BE(0);
  if (THIN.has(magic)) return [{ arch: '', bytes: binary }];
  if (magic !== FAT && magic !== FAT_64) return null;
  const entrySize = magic === FAT_64 ? 32 : 20;
  const parts = [];
  for (let i = 0; i < binary.readUInt32BE(4); i++) {
    const entry = 8 + i * entrySize;
    if (entry + entrySize > binary.length) return null;
    const offset = magic === FAT_64 ? Number(binary.readBigUInt64BE(entry + 8)) : binary.readUInt32BE(entry + 8);
    const size = magic === FAT_64 ? Number(binary.readBigUInt64BE(entry + 16)) : binary.readUInt32BE(entry + 12);
    if (offset + size > binary.length) return null;
    parts.push({ arch: archName(binary.readUInt32BE(entry), binary.readUInt32BE(entry + 4)), bytes: binary.subarray(offset, offset + size) });
  }
  return parts;
}

/** Whether `needle` is somewhere in `haystack`, found by its start and then checked whole. */
function holds(haystack, needle) {
  const start = needle.subarray(0, Math.min(256, needle.length));
  for (let at = haystack.indexOf(start); at !== -1; at = haystack.indexOf(start, at + 1)) {
    if (haystack.subarray(at, at + needle.length).equals(needle)) return true;
  }
  return false;
}

/**
 * What the finished app's binary at `binaryPath` is missing of what the App
 * Store build has to carry: the background remover's engine and the list of
 * files it downloads, exactly as out-desktop has them. Tauri compiles each
 * file of the app in as it compressed it into the build's
 * tauri-codegen-assets folder (brotli, unless compression is off), so each is
 * looked for there by its content and then inside every architecture of the
 * binary. `archs`, what `lipo -archs` lists, has to be every architecture
 * found, so a part this didn't read can't go unchecked.
 *
 * @param {string} source
 * @param {string} binaryPath
 * @param {string[] | null} [archs]
 * @returns {string[]}
 */
export function embeddedProblems(source, binaryPath, archs = null) {
  const wanted = {
    [ENGINE]: path.join(source, 'out-desktop', ...ENGINE.split('/')),
    'web-files.json': path.join(source, 'out-desktop', 'web-files.json'),
  };
  const problems = [];
  const parts = architectures(fs.readFileSync(binaryPath));
  if (!parts) return [`${binaryPath} isn't a Mach-O binary this check can read.`];
  if (archs) {
    const found = parts.map((part) => part.arch).sort().join(' ');
    const listed = [...archs].sort().join(' ');
    // A binary of one architecture has no name in it; lipo names it.
    if (!(parts.length === 1 && parts[0].arch === '' && archs.length === 1) && found !== listed) {
      return [`lipo lists ${listed || 'nothing'}, but the check found ${found || 'nothing'} in the binary.`];
    }
  }
  const folders = builtInFolders(source);
  if (!folders.length) return [`No tauri-codegen-assets folder under ${path.join(source, 'src-tauri', 'target')}, so the files built into the app can't be checked.`];
  for (const [name, file] of Object.entries(wanted)) {
    if (!fs.existsSync(file)) {
      problems.push(`out-desktop/${name} is missing, so it can't be inside the app either.`);
      continue;
    }
    const bytes = fs.readFileSync(file);
    const built = [];
    for (const folder of folders) {
      for (const entry of fs.readdirSync(folder)) {
        if (path.extname(entry) !== path.extname(name)) continue;
        const stored = fs.readFileSync(path.join(folder, entry));
        let plain = stored;
        try {
          plain = zlib.brotliDecompressSync(stored);
        } catch {
          // Stored as it is: the build had compression off.
        }
        if (plain.equals(bytes)) built.push(stored);
      }
    }
    if (!built.length) {
      problems.push(`${name} isn't among the files the build compiled into the app.`);
      continue;
    }
    for (const part of parts) {
      if (!built.some((stored) => holds(part.bytes, stored))) problems.push(`The ${part.arch ? `${part.arch} ` : ''}binary doesn't hold ${name}.`);
    }
  }
  return problems;
}

/** The architectures the App Store build has to run on, as lipo names them. */
export const REQUIRED_ARCHS = ['arm64', 'x86_64'];

/**
 * What `archs`, the names `lipo -archs` lists, is missing of REQUIRED_ARCHS,
 * name by name: arm64e and x86_64h are other architectures, not these.
 *
 * @param {string[]} archs
 * @returns {string[]}
 */
export function architectureProblems(archs) {
  const missing = REQUIRED_ARCHS.filter((arch) => !archs.includes(arch));
  return missing.length ? [`The binary has ${archs.join(' ') || 'no architecture'}, and not ${missing.join(' or ')}.`] : [];
}
