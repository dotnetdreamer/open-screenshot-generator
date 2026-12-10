// Pictures whose stored blob has no type. The desktop app's downloads gave
// every blob none until desktopFetch.ts kept the answer's type
// (desktopFetch.test.ts covers that), and an SVG with no type draws nothing,
// so a project opened from Google Drive lost its SVG pictures. A project
// opened from an account now stores each picture with the manifest's type,
// and a row stored before that is drawn with its row's type.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveObjectURL } from 'node:buffer';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { build as Esbuild } from 'esbuild';

const { build } = createRequire(path.join(process.cwd(), 'package.json'))('esbuild') as { build: typeof Esbuild };

// The database is a Map per table. Everything else is the real code.
const DATABASE = `
  const table = () => {
    const rows = new Map();
    return {
      rows,
      async get(id) { return rows.get(id); },
      async put(row) { rows.set(row.id, row); return row.id; },
    };
  };
  export const db = { media: table(), projects: table(), fonts: table() };
`;

type Modules = typeof import('@/lib/account/projectBundle') &
  typeof import('@/lib/mediaStore') & { db: { media: { rows: Map<string, { id: string; blob: Blob; mimeType: string }> } } };

const modules: Promise<Modules> = (async () => {
  const outfile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'osg-typed-media-')), 'typed.mjs');
  await build({
    stdin: {
      contents:
        "export { importBundle } from '@/lib/account/projectBundle'; export { getMediaUrl, typedBlob } from '@/lib/mediaStore'; export { db } from '@/database';",
      resolveDir: process.cwd(),
      loader: 'ts',
    },
    absWorkingDir: process.cwd(),
    bundle: true,
    format: 'esm',
    platform: 'node',
    outfile,
    alias: { '@': path.join(process.cwd(), 'src') },
    banner: { js: "import { createRequire as __osgCreateRequire } from 'node:module'; const require = __osgCreateRequire(import.meta.url);" },
    logLevel: 'error',
    plugins: [{
      name: 'typed-media-db',
      setup(builder) {
        builder.onResolve({ filter: /^@\/database$/ }, () => ({ path: 'database', namespace: 'typed-media' }));
        // The record of fonts a project came without, which these tests don't read.
        builder.onResolve({ filter: /\/fontsNotHereDb$/ }, () => ({ path: 'fontsNotHereDb', namespace: 'typed-media' }));
        builder.onLoad({ filter: /.*/, namespace: 'typed-media' }, (args) => ({
          contents:
            args.path === 'fontsNotHereDb'
              ? 'export function fontsNotHereTable() { return { async get() {}, async put() {}, async delete() {} }; }'
              : DATABASE,
          loader: 'js',
        }));
      },
    }],
  });
  return import(pathToFileURL(outfile).href) as Promise<Modules>;
})();

const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"/>';

test('a blob with no type takes the row\'s, and one with a type keeps its own', async () => {
  const { typedBlob } = await modules;
  const bare = new Blob([SVG]);
  const typed = typedBlob(bare, 'image/svg+xml');
  assert.equal(typed.type, 'image/svg+xml');
  assert.equal(await typed.text(), SVG);
  const png = new Blob(['png'], { type: 'image/png' });
  assert.equal(typedBlob(png, 'image/svg+xml'), png);
  assert.equal(typedBlob(bare, undefined), bare);
  assert.equal(typedBlob(bare, ''), bare);
});

test('a project opened from an account stores a picture that came down with no type under the manifest\'s type', async () => {
  const { importBundle, db } = await modules;
  await importBundle({
    manifest: { formatVersion: 1, id: 'project_drive', name: 'From Drive', projectData: [] },
    media: [{
      meta: { id: 'asset_guide', name: 'guide.svg', mimeType: 'image/svg+xml', createdAt: new Date(0).toISOString(), size: SVG.length },
      // What the desktop app's download gave: the bytes, no type.
      blob: new Blob([SVG]),
    }],
    fonts: [],
  } as unknown as Parameters<Modules['importBundle']>[0]);
  const row = db.media.rows.get('asset_guide')!;
  assert.equal(row.blob.type, 'image/svg+xml');
  assert.equal(await row.blob.text(), SVG);
});

test('a picture stored with no type before the fix is drawn with its row\'s type', async () => {
  const { getMediaUrl, db } = await modules;
  db.media.rows.set('asset_old', { id: 'asset_old', blob: new Blob([SVG]), mimeType: 'image/svg+xml' });
  const url = await getMediaUrl('asset_old');
  assert.ok(url);
  const drawn = resolveObjectURL(url!);
  assert.equal(drawn?.type, 'image/svg+xml');
  assert.equal(await drawn?.text(), SVG);
});
