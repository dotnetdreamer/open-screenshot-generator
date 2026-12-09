// Checks that every file cli/assets.manifest.json leaves to download is there
// to download: served with the exact bytes the manifest records, from its own
// pinned address or from the editor's site, the way the CLI fetches it
// (src/editor/assets.ts hydrate). Run before publishing: a picture that the
// packed build uses and the site hasn't deployed yet (new templates, new
// library thumbnails) would fail every `osg` render that needs it.
//
//   node scripts/check-hosted.mjs [--base https://editor.openscrgen.app] [--only /elements/image-thumbs/]
//
// Exits 1 and lists each file that no address serves as recorded.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const cliRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const at = args.indexOf(`--${name}`);
  return at >= 0 && args[at + 1] ? args[at + 1] : fallback;
};
const base = flag('base', 'https://editor.openscrgen.app').replace(/\/+$/, '');
const only = flag('only', '');
const manifest = JSON.parse(fs.readFileSync(path.join(cliRoot, 'assets.manifest.json'), 'utf8'));
const entries = Object.values(manifest.entries).filter((entry) => entry.path.startsWith(only));

/** Why `url` doesn't serve `entry` as recorded, or null when it does. */
async function problemAt(url, entry) {
  try {
    const response = await fetch(url);
    if (!response.ok) return `HTTP ${response.status}`;
    const body = Buffer.from(await response.arrayBuffer());
    const digest = crypto.createHash('sha256').update(body).digest('hex');
    return digest === entry.sha256 ? null : `other bytes (${body.length} bytes, sha256 ${digest.slice(0, 12)})`;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

const failures = [];
let next = 0;
let checked = 0;
async function worker() {
  for (let entry = entries[next++]; entry; entry = entries[next++]) {
    const problems = [];
    for (const url of entry.url ? [entry.url, `${base}${entry.path}`] : [`${base}${entry.path}`]) {
      const problem = await problemAt(url, entry);
      if (!problem) {
        problems.length = 0;
        break;
      }
      problems.push(`${url}: ${problem}`);
    }
    if (problems.length) failures.push(`${entry.path}\n    ${problems.join('\n    ')}`);
    checked += 1;
  }
}
await Promise.all(Array.from({ length: Math.min(8, entries.length) }, worker));

if (failures.length) {
  console.error(`check-hosted: ${failures.length} of ${checked} files aren't served as the manifest records them:`);
  for (const failure of failures.slice(0, 40)) console.error(`  ${failure}`);
  if (failures.length > 40) console.error(`  and ${failures.length - 40} more`);
  console.error('  fix: deploy this commit to the editor site (deploy.yml) and wait for it to finish, then run this again.');
  process.exitCode = 1;
} else {
  console.log(`check-hosted: all ${checked} files are served as the manifest records them.`);
}
