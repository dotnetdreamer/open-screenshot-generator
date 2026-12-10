// A cloud save names every file the project uses, the ones this device
// doesn't have too (src/lib/cloud/index.ts filesOnlyUpThere), because the box
// deletes the files a save leaves out (infra/vps/pb-hooks/060_projects.pb.js).
// A picture or a font that didn't download when the project was opened here
// was left off, and the box deleted it while the document still used it.
// Opening a project brings back a file an older editor left off the
// document's list, from the box's own list, and counts the files that didn't
// download, which Try again fetches later without writing the project.
// From the audit of 2026-12-10: a save listing more than 200 files is refused
// before it's sent (a box that cut the list short deleted the files it cut);
// a save that can't send a file says so and the link keeps it, so a share
// link warns; and an open says which files the copy up there is without.
// From its next round: a text layer names only a font's family, so a copy
// opened without its imported font saved as if the font were one of the app's
// own, and said nothing. The open now remembers the font (fontsNotHere.ts).
// The database is a Map per table, and the box a fake fetch.

import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { build as Esbuild } from 'esbuild';

const { build } = createRequire(path.join(process.cwd(), 'package.json'))('esbuild') as { build: typeof Esbuild };

// Read when the cloud module loads.
process.env.NEXT_PUBLIC_DISCOVER_URL = 'https://box.test/';

const DATABASE = `
  const table = (key) => {
    const rows = new Map();
    const all = () => [...rows.values()];
    return {
      rows,
      async get(id) { return rows.get(id); },
      async put(row) { rows.set(row[key], row); return row[key]; },
      async delete(id) { rows.delete(id); },
      async bulkDelete(ids) { for (const id of ids) rows.delete(id); },
      async toArray() { return all(); },
      orderBy() { return { reverse: () => ({ toArray: async () => all() }) }; },
      where(field) {
        return {
          equals: (value) => ({ toArray: async () => all().filter((row) => row[field] === value) }),
          anyOfIgnoreCase: (values) => ({
            toArray: async () => all().filter((row) => values.map((v) => v.toLowerCase()).includes(String(row[field]).toLowerCase())),
          }),
        };
      },
    };
  };
  export const db = { media: table('id'), projects: table('id'), fonts: table('id'), cloudLinks: table('projectId'), fontsNotHere: table('projectId') };
`;

// Its one table, kept with the others so each test starts with it empty.
const FONTS_NOT_HERE_DATABASE = `
  import { db } from '@/database';
  export function fontsNotHereTable() { return db.fontsNotHere; }
`;

interface Row { [key: string]: unknown }
interface Table { rows: Map<string, Row> }
interface Modules {
  saveProjectToCloud: typeof import('@/lib/cloud').saveProjectToCloud;
  loadProjectFromCloud: typeof import('@/lib/cloud').loadProjectFromCloud;
  downloadLeftBehind: typeof import('@/lib/cloud').downloadLeftBehind;
  getMediaRevision: typeof import('@/lib/mediaStore').getMediaRevision;
  CloudRequestError: typeof import('@/lib/cloud').CloudRequestError;
  openSharedProject: typeof import('@/lib/cloud').openSharedProject;
  setDiscoverSession: typeof import('@/lib/discover/session').setDiscoverSession;
  signOutOfDiscover: typeof import('@/lib/discover/session').signOutOfDiscover;
  unpackJson: typeof import('@/lib/compressJson').unpackJson;
  serializeProject: typeof import('@/lib/account/projectBundle').serializeProject;
  importBundle: typeof import('@/lib/account/projectBundle').importBundle;
  db: { media: Table; projects: Table; fonts: Table; cloudLinks: Table; fontsNotHere: Table };
}

const modules: Promise<Modules> = (async () => {
  const outfile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'osg-cloud-keeps-')), 'cloud.mjs');
  await build({
    stdin: {
      contents: [
        "export { saveProjectToCloud, loadProjectFromCloud, downloadLeftBehind, openSharedProject, CloudRequestError } from '@/lib/cloud';",
        "export { getMediaRevision } from '@/lib/mediaStore';",
        "export { setDiscoverSession, signOutOfDiscover } from '@/lib/discover/session';",
        "export { unpackJson } from '@/lib/compressJson';",
        "export { serializeProject, importBundle } from '@/lib/account/projectBundle';",
        "export { db } from '@/database';",
      ].join('\n'),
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
      name: 'cloud-keeps-db',
      setup(builder) {
        builder.onResolve({ filter: /^@\/database$/ }, () => ({ path: 'database', namespace: 'cloud-keeps' }));
        // The record of fonts a project came without lives in a database of its own.
        builder.onResolve({ filter: /\/fontsNotHereDb$/ }, () => ({ path: 'fontsNotHereDb', namespace: 'cloud-keeps' }));
        builder.onLoad({ filter: /.*/, namespace: 'cloud-keeps' }, (args) => ({
          contents: args.path === 'fontsNotHereDb' ? FONTS_NOT_HERE_DATABASE : DATABASE,
          loader: 'js',
          resolveDir: process.cwd(),
        }));
      },
    }],
  });
  return (await import(pathToFileURL(outfile).href)) as Modules;
})();

const viewer = { id: 'u1234567890abcd', handle: 'maker1234', name: 'Sam', followers: 0 };

/** One board: a phone with a picture this device has, a photo it doesn't, and a title in an imported font. */
const BOARDS = [
  {
    id: 'ab_1',
    name: 'Home',
    size: { width: 1290, height: 2796 },
    position: { x: 0, y: 0 },
    elements: [
      { id: 'el_phone', type: 'device', screenshotSrc: 'asset:media_here' },
      { id: 'el_photo', type: 'image', imageSrc: 'asset:media_gone' },
      { id: 'el_title', type: 'text', content: 'Hello', fontFamily: 'Brandy' },
    ],
  },
];

/** The box's files for the project: the two pictures, the font, and a picture the project no longer uses. */
const BOX_FILES = [
  { assetId: 'media_here', kind: 'media', size: 4, meta: { id: 'media_here', name: 'here.png', mimeType: 'image/png', width: 10, height: 10 } },
  { assetId: 'media_gone', kind: 'media', size: 4, meta: { id: 'media_gone', name: 'gone.png', mimeType: 'image/png', width: 20, height: 20 } },
  { assetId: 'font_brandy', kind: 'font', size: 4, meta: { id: 'font_brandy', family: 'Brandy', fileName: 'Brandy.ttf', format: 'truetype', mimeType: 'font/ttf' } },
  { assetId: 'media_old', kind: 'media', size: 4, meta: { id: 'media_old', name: 'old.png', mimeType: 'image/png' } },
];

function boxCopy(over: Row = {}): Row {
  return {
    id: 'rec1',
    projectId: 'p-1',
    name: 'Trail',
    boards: 1,
    docBytes: 10,
    assetBytes: 16,
    formatVersion: 1,
    docEncoding: 'none',
    visibility: 'private',
    created: '2026-12-01 10:00:00.000Z',
    updated: 'u-1',
    assets: BOX_FILES,
    ...over,
  };
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

interface SaveSent {
  assets: Array<{ id: string; kind: string; size: number }>;
  listsEveryFile: string | null;
  manifest: { media: Array<{ id: string }>; fonts?: Array<{ id: string; family: string }> };
}

let saves: SaveSent[] = [];
let calls: string[] = [];
/** What the box answers anything but the save with. */
let answer: (url: URL, init?: RequestInit) => Response | Promise<Response> = () => json(500, {});
/** The files a save is told are missing up there. */
let saveMissing: (sent: SaveSent) => Array<{ id: string; kind: string }> = () => [];
const realFetch = globalThis.fetch;

beforeEach(async () => {
  const { db, setDiscoverSession } = await modules;
  for (const table of Object.values(db)) table.rows.clear();
  saves = [];
  calls = [];
  answer = () => json(500, {});
  saveMissing = () => [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    calls.push(`${init?.method ?? 'GET'} ${url.pathname}`);
    if (init?.method === 'POST' && url.pathname === '/api/openscreengen/projects') {
      const form = init.body as FormData;
      const { unpackJson } = await modules;
      const doc = form.get('doc') as Blob;
      const sent: SaveSent = {
        assets: JSON.parse(String(form.get('manifest_assets'))),
        listsEveryFile: form.get('lists_every_file') as string | null,
        manifest: JSON.parse(await unpackJson(doc, form.get('doc_encoding') as 'none' | 'gzip')),
      };
      saves.push(sent);
      const { assets: _assets, ...project } = boxCopy({ updated: 'u-2' });
      return json(200, { project, missing: saveMissing(sent) });
    }
    return answer(url, init);
  }) as typeof fetch;
  setDiscoverSession({ token: 'tok-1', viewer, provider: 'email', accountId: viewer.id, email: 'sam@example.com' });
});

afterEach(async () => {
  globalThis.fetch = realFetch;
  (await modules).signOutOfDiscover();
});

/** The project on this device: the photo and the font didn't download when it was opened. */
async function openedHereWithoutTheirFiles({ linked = true } = {}) {
  const { db } = await modules;
  db.projects.rows.set('p-1', { id: 'p-1', name: 'Trail', timestamp: new Date(), projectData: BOARDS });
  db.media.rows.set('media_here', {
    id: 'media_here',
    blob: new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'image/png' }),
    name: 'here.png',
    mimeType: 'image/png',
    width: 10,
    height: 10,
    createdAt: new Date(),
  });
  if (linked) {
    db.cloudLinks.rows.set('p-1', {
      projectId: 'p-1',
      recordId: 'rec1',
      accountId: viewer.id,
      savedAt: new Date(),
      remoteUpdated: 'u-1',
      visibility: 'private',
      shareSlug: '',
      pendingAssets: [],
    });
  }
}

test('a save names the files the project uses that this device lacks, so the box keeps them', async () => {
  const { saveProjectToCloud } = await modules;
  await openedHereWithoutTheirFiles();
  answer = (url) => (url.pathname === '/api/openscreengen/projects/rec1' ? json(200, { project: boxCopy() }) : json(500, {}));

  await saveProjectToCloud('p-1');

  assert.equal(saves.length, 1);
  const [sent] = saves;
  assert.equal(sent.listsEveryFile, '1', 'the box may delete what this list leaves out');
  assert.deepEqual(
    [...sent.assets].sort((a, b) => a.id.localeCompare(b.id)),
    [
      { id: 'font_brandy', kind: 'font', size: 0 },
      { id: 'media_gone', kind: 'media', size: 0 },
      { id: 'media_here', kind: 'media', size: 4 },
    ],
    'the picture and the font that are only up there are named, and the picture the project dropped is not'
  );
  // Their details stay on the document's list too, for the next device to open it with.
  assert.deepEqual(sent.manifest.media.map((meta) => meta.id).sort(), ['media_gone', 'media_here']);
  assert.deepEqual(sent.manifest.fonts?.map((meta) => [meta.id, meta.family]), [['font_brandy', 'Brandy']]);
});

test('with no copy up there, a picture this device lacks is still named', async () => {
  const { saveProjectToCloud } = await modules;
  await openedHereWithoutTheirFiles({ linked: false });
  answer = (url) => (url.pathname === '/api/openscreengen/projects' ? json(200, { projects: [], limit: 5 }) : json(500, {}));

  await saveProjectToCloud('p-1');

  assert.deepEqual(
    saves[0].assets.map((asset) => `${asset.id}:${asset.size}`).sort(),
    ['media_gone:0', 'media_here:4'],
    'a family with no font here is one of the app\'s own unless the copy says otherwise'
  );
});

test('a save whose copy can\'t say which files it has saves nothing', async () => {
  const { saveProjectToCloud, CloudRequestError } = await modules;
  await openedHereWithoutTheirFiles();
  // The conflict prompt names a copy from the list, which carries no files.
  const { assets: _assets, ...listed } = boxCopy();
  answer = () => json(500, { error: 'busy' });

  await assert.rejects(
    saveProjectToCloud('p-1', { replace: listed as never }),
    (error: unknown) =>
      error instanceof CloudRequestError &&
      error.message === 'the cloud could not say which files it has for this project, so nothing was saved'
  );
  assert.equal(saves.length, 0);
  assert.deepEqual(calls, ['GET /api/openscreengen/projects/rec1']);
});

test('a save of a project with every file here reads no list of files', async () => {
  const { saveProjectToCloud, db } = await modules;
  await openedHereWithoutTheirFiles();
  db.projects.rows.set('p-1', { id: 'p-1', name: 'Trail', timestamp: new Date(), projectData: [{ ...BOARDS[0], elements: [BOARDS[0].elements[0]] }] });
  const { assets: _assets, ...listed } = boxCopy();
  answer = () => json(500, {});

  await saveProjectToCloud('p-1', { replace: listed as never });

  assert.deepEqual(saves[0].assets, [{ id: 'media_here', kind: 'media', size: 4 }]);
  assert.deepEqual(calls, ['POST /api/openscreengen/projects']);
});

test('opening brings back a picture an older editor left off the list, and counts the files that did not download', async () => {
  const { loadProjectFromCloud, db } = await modules;
  // Saved by an editor from before the fix, on a device without the photo:
  // the document's list has only the phone's picture, and the box kept the
  // photo (an older editor's save deletes nothing now).
  const doc = JSON.stringify({ formatVersion: 1, id: 'p-1', name: 'Trail', timestamp: '2026-12-01T10:00:00.000Z', projectData: BOARDS, media: [BOX_FILES[0].meta] });
  let photoAnswers = 200;
  answer = (url) => {
    if (url.pathname === '/api/openscreengen/projects/rec1') return json(200, { project: boxCopy() });
    if (url.pathname === '/api/openscreengen/projects/rec1/doc') return new Response(doc, { status: 200 });
    if (url.pathname === '/api/openscreengen/projects/rec1/assets/media_gone') {
      return photoAnswers === 200 ? new Response(new Uint8Array([9, 9]), { status: 200 }) : json(photoAnswers, { error: 'gone' });
    }
    if (url.pathname.startsWith('/api/openscreengen/projects/rec1/assets/')) return new Response(new Uint8Array([1, 2, 3, 4]), { status: 200 });
    return json(404, {});
  };

  const opened = await loadProjectFromCloud('rec1');
  assert.equal(opened.notDownloaded, 0);
  const photo = db.media.rows.get('media_gone') as { mimeType: string; width: number; blob: Blob } | undefined;
  assert.ok(photo, 'the photo came down from the box\'s list');
  assert.equal(photo.mimeType, 'image/png');
  assert.equal(photo.width, 20);
  assert.ok(calls.includes('GET /api/openscreengen/projects/rec1/assets/font_brandy'), 'the font the document uses came down too');
  assert.ok(!calls.includes('GET /api/openscreengen/projects/rec1/assets/media_old'), 'a file the document no longer uses stays up there');

  // A photo that fails to download is counted, and the project opens without it.
  db.media.rows.clear();
  photoAnswers = 500;
  const again = await loadProjectFromCloud('rec1');
  assert.equal(again.notDownloaded, 1);
  assert.equal(db.media.rows.has('media_gone'), false);
  assert.equal(db.media.rows.has('media_here'), true);
});

test('Try again fetches only the files the open left behind, and leaves the project as it is now', async () => {
  const { loadProjectFromCloud, downloadLeftBehind, getMediaRevision, db } = await modules;
  const doc = JSON.stringify({
    formatVersion: 1,
    id: 'p-1',
    name: 'Trail',
    timestamp: '2026-12-01T10:00:00.000Z',
    projectData: BOARDS,
    media: [BOX_FILES[0].meta, BOX_FILES[1].meta],
    fonts: [BOX_FILES[2].meta],
  });
  let up = false;
  answer = (url) => {
    if (url.pathname === '/api/openscreengen/projects/rec1') return json(200, { project: boxCopy() });
    if (url.pathname === '/api/openscreengen/projects/rec1/doc') return new Response(doc, { status: 200 });
    if (url.pathname === '/api/openscreengen/projects/rec1/assets/media_gone' || url.pathname === '/api/openscreengen/projects/rec1/assets/font_brandy') {
      return up ? new Response(new Uint8Array([9, 9]), { status: 200 }) : json(500, { error: 'busy' });
    }
    if (url.pathname.startsWith('/api/openscreengen/projects/rec1/assets/')) return new Response(new Uint8Array([1, 2, 3, 4]), { status: 200 });
    return json(404, {});
  };

  const opened = await loadProjectFromCloud('rec1');
  assert.equal(opened.notDownloaded, 2);
  assert.deepEqual(opened.leftBehind.media.map((meta) => meta.id), ['media_gone']);
  assert.deepEqual(opened.leftBehind.fonts.map((meta) => meta.family), ['Brandy']);

  // The box still fails: both come back as still missing, and nothing is written.
  const revision = getMediaRevision();
  const still = await downloadLeftBehind({ recordId: 'rec1' }, opened.leftBehind);
  assert.deepEqual(still.media.map((meta) => meta.id), ['media_gone']);
  assert.deepEqual(still.fonts.map((meta) => meta.id), ['font_brandy']);
  assert.equal(db.media.rows.has('media_gone'), false);
  assert.equal(getMediaRevision(), revision, 'nothing new for the canvas to show');

  // Edited here since the open. The download must not put the opened version back.
  const edited = { ...db.projects.rows.get('p-1'), name: 'Trail, edited' };
  db.projects.rows.set('p-1', edited);
  up = true;
  calls = [];
  const none = await downloadLeftBehind({ recordId: 'rec1' }, still);
  assert.deepEqual(none, { media: [], fonts: [] });
  const photo = db.media.rows.get('media_gone') as { mimeType: string; width: number; blob: Blob } | undefined;
  assert.ok(photo, 'the photo came down');
  assert.equal(photo.mimeType, 'image/png');
  assert.equal(photo.width, 20);
  assert.equal(photo.blob.type, 'image/png');
  assert.equal(getMediaRevision(), revision + 1, 'the canvas is told to look again');
  assert.equal(db.projects.rows.get('p-1'), edited, 'the project on this device is untouched');
  assert.deepEqual(
    calls.sort(),
    ['GET /api/openscreengen/projects/rec1/assets/font_brandy', 'GET /api/openscreengen/projects/rec1/assets/media_gone'],
    'only the files left behind are fetched'
  );
});

/** A picture row on this device. */
function pictureHere(id: string) {
  return { id, blob: new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'image/png' }), name: `${id}.png`, mimeType: 'image/png', width: 10, height: 10, createdAt: new Date() };
}

/** One board using `count` pictures this device has, then the ones in `alsoUses`. */
function boardsUsing(count: number, alsoUses: string[] = []) {
  const ids = [...Array.from({ length: count }, (_, i) => `media_${String(i).padStart(3, '0')}`), ...alsoUses];
  return [{ ...BOARDS[0], elements: ids.map((id, i) => ({ id: `el_${i}`, type: 'image', imageSrc: `asset:${id}` })) }];
}

test('a save listing more than 200 files is refused before anything is sent; 200, the one only up there last, go', async () => {
  const { saveProjectToCloud, CloudRequestError, db } = await modules;
  for (let i = 0; i < 200; i += 1) {
    const id = `media_${String(i).padStart(3, '0')}`;
    db.media.rows.set(id, pictureHere(id));
  }
  db.cloudLinks.rows.set('p-many', {
    projectId: 'p-many', recordId: 'rec1', accountId: viewer.id, savedAt: new Date(), remoteUpdated: 'u-1', visibility: 'private', shareSlug: '', pendingAssets: [],
  });
  // The copy up there holds a picture this device hasn't got.
  const upThere = { assetId: 'media_up', kind: 'media', size: 4, meta: { id: 'media_up', name: 'up.png', mimeType: 'image/png' } };
  answer = (url) => (url.pathname === '/api/openscreengen/projects/rec1' ? json(200, { project: boxCopy({ projectId: 'p-many', assets: [upThere] }) }) : json(500, {}));

  // The audit's case: 200 files here, and the one only up there listed after them.
  db.projects.rows.set('p-many', { id: 'p-many', name: 'Many', timestamp: new Date(), projectData: boardsUsing(200, ['media_up']) });
  await assert.rejects(
    saveProjectToCloud('p-many'),
    (error: unknown) =>
      error instanceof CloudRequestError &&
      error.status === 413 &&
      error.message === 'this project uses 201 files, and a cloud copy can hold up to 200'
  );
  assert.equal(saves.length, 0, 'nothing was sent for the box to cut short');

  // 199 here and the one up there: sent, and the one up there is on the list.
  db.projects.rows.set('p-many', { id: 'p-many', name: 'Many', timestamp: new Date(), projectData: boardsUsing(199, ['media_up']) });
  await saveProjectToCloud('p-many');
  assert.equal(saves.length, 1);
  assert.equal(saves[0].assets.length, 200);
  assert.deepEqual(saves[0].assets.at(-1), { id: 'media_up', kind: 'media', size: 0 });
});

test('a copy opened without a picture and saved says the copy up there is without it, and its link keeps that', async () => {
  const { loadProjectFromCloud, saveProjectToCloud, db } = await modules;
  // The audit's case: opened as a copy, the photo fails to download, and the
  // copy is saved before Try again.
  const doc = JSON.stringify({ formatVersion: 1, id: 'p-1', name: 'Trail', timestamp: '2026-12-01T10:00:00.000Z', projectData: BOARDS, media: [BOX_FILES[0].meta, BOX_FILES[1].meta] });
  const uploaded: string[] = [];
  answer = (url, init) => {
    if (url.pathname === '/api/openscreengen/projects/rec1') return json(200, { project: boxCopy() });
    if (url.pathname === '/api/openscreengen/projects/rec1/doc') return new Response(doc, { status: 200 });
    if (url.pathname === '/api/openscreengen/projects/rec1/assets' && init?.method === 'POST') {
      uploaded.push(String((init.body as FormData).get('asset_id')));
      return json(200, { updated: 'u-3' });
    }
    if (url.pathname === '/api/openscreengen/projects/rec1/assets/media_gone') return json(500, { error: 'busy' });
    if (url.pathname.startsWith('/api/openscreengen/projects/rec1/assets/')) return new Response(new Uint8Array([1, 2, 3, 4]), { status: 200 });
    // The copy has no copy up there of its own yet.
    if (url.pathname === '/api/openscreengen/projects') return json(200, { projects: [], limit: 5 });
    return json(404, {});
  };
  const opened = await loadProjectFromCloud('rec1', { asCopy: true });
  assert.equal(opened.notDownloaded, 1);
  const copyId = opened.project.id;
  assert.notEqual(copyId, 'p-1');

  // A new copy up there holds nothing, so the box asks for every file.
  saveMissing = (sent) => sent.assets.map((asset) => ({ id: asset.id, kind: asset.kind }));
  const saved = await saveProjectToCloud(copyId);
  assert.deepEqual(saved.absentAssets, ['media_gone'], 'the photo went nowhere, and the save says so');
  assert.deepEqual(saved.failedAssets, [], 'and it is not one to retry');
  assert.ok(uploaded.includes('media_here'), 'the picture this device has went up');
  const link = db.cloudLinks.rows.get(copyId) as { absentAssets?: string[]; pendingAssets: string[] } | undefined;
  assert.deepEqual(link?.absentAssets, ['media_gone'], 'the link remembers it, for a share link to say so');
  assert.deepEqual(link?.pendingAssets, []);
});

test('an open says which files the copy up there is without, own or shared, and Try again works from a share link', async () => {
  const { loadProjectFromCloud, openSharedProject, downloadLeftBehind, db } = await modules;
  // The document lists the photo but the copy up there hasn't got it, and it
  // uses one more picture nobody listed.
  const boards = [{ ...BOARDS[0], elements: [...BOARDS[0].elements, { id: 'el_extra', type: 'image', imageSrc: 'asset:media_nowhere' }] }];
  const doc = JSON.stringify({ formatVersion: 1, id: 'p-1', name: 'Trail', timestamp: '2026-12-01T10:00:00.000Z', projectData: boards, media: [BOX_FILES[0].meta, BOX_FILES[1].meta] });
  const held = [BOX_FILES[0], BOX_FILES[2]];
  let sharedPhotoAnswers = 500;
  answer = (url) => {
    if (url.pathname === '/api/openscreengen/projects/rec1') return json(200, { project: boxCopy({ assets: held }) });
    if (url.pathname === '/api/openscreengen/projects/rec1/doc' || url.pathname === '/api/openscreengen/shared/slug1/doc') return new Response(doc, { status: 200 });
    if (url.pathname === '/api/openscreengen/shared/slug1') return json(200, { project: boxCopy({ assets: [...held, BOX_FILES[1]] }) });
    if (url.pathname === '/api/openscreengen/shared/slug1/assets/media_gone') {
      return sharedPhotoAnswers === 200 ? new Response(new Uint8Array([9, 9]), { status: 200 }) : json(500, { error: 'busy' });
    }
    if (url.pathname.includes('/assets/')) return new Response(new Uint8Array([1, 2, 3, 4]), { status: 200 });
    return json(404, {});
  };

  const own = await loadProjectFromCloud('rec1');
  assert.equal(own.notUpThere, 2, 'the photo and the picture nobody listed');
  assert.equal(own.notDownloaded, 0);
  const link = db.cloudLinks.rows.get('p-1') as { absentAssets?: string[] } | undefined;
  assert.deepEqual(link?.absentAssets?.sort(), ['media_gone', 'media_nowhere']);

  // Shared: the photo is up there but fails, and the other isn't up there.
  db.media.rows.clear();
  const shared = await openSharedProject('slug1');
  assert.equal(shared.notUpThere, 1);
  assert.equal(shared.notDownloaded, 1);
  assert.deepEqual(shared.leftBehind.media.map((meta) => meta.id), ['media_gone']);
  sharedPhotoAnswers = 200;
  calls = [];
  const still = await downloadLeftBehind({ slug: 'slug1' }, shared.leftBehind);
  assert.deepEqual(still, { media: [], fonts: [] });
  assert.deepEqual(calls, ['GET /api/openscreengen/shared/slug1/assets/media_gone']);
  assert.ok(db.media.rows.has('media_gone'));
});

/** A font row on this device, as an import by hand or Try again leaves one. */
function fontHere(id: string, family: string) {
  return { id, family, fileName: `${family}.ttf`, format: 'truetype', mimeType: 'font/ttf', size: 4, createdAt: new Date(), blob: new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'font/ttf' }) };
}

/** The cloud project's document: both pictures and the font on its lists. */
const DOC_WITH_FONT = JSON.stringify({
  formatVersion: 1,
  id: 'p-1',
  name: 'Trail',
  timestamp: '2026-12-01T10:00:00.000Z',
  projectData: BOARDS,
  media: [BOX_FILES[0].meta, BOX_FILES[1].meta],
  fonts: [BOX_FILES[2].meta],
});

test('a copy opened without its imported font and saved says the copy is without it, and so does the next open', async () => {
  const { loadProjectFromCloud, openSharedProject, saveProjectToCloud, db } = await modules;
  // The audit's case: opened as a copy, the font fails to download, and the
  // copy is saved before Try again.
  let sharedDoc = '';
  answer = (url, init) => {
    if (url.pathname === '/api/openscreengen/projects/rec1') return json(200, { project: boxCopy() });
    if (url.pathname === '/api/openscreengen/projects/rec1/doc') return new Response(DOC_WITH_FONT, { status: 200 });
    if (url.pathname === '/api/openscreengen/projects/rec1/assets' && init?.method === 'POST') return json(200, { updated: 'u-3' });
    if (url.pathname === '/api/openscreengen/projects/rec1/assets/font_brandy') return json(500, { error: 'busy' });
    if (url.pathname.startsWith('/api/openscreengen/projects/rec1/assets/')) return new Response(new Uint8Array([1, 2, 3, 4]), { status: 200 });
    if (url.pathname === '/api/openscreengen/projects') return json(200, { projects: [], limit: 5 });
    // The saved copy, shared: its pictures went up, and the font went nowhere.
    if (url.pathname === '/api/openscreengen/shared/slug2') return json(200, { project: boxCopy({ assets: [BOX_FILES[0], BOX_FILES[1]] }) });
    if (url.pathname === '/api/openscreengen/shared/slug2/doc') return new Response(sharedDoc, { status: 200 });
    if (url.pathname.startsWith('/api/openscreengen/shared/slug2/assets/')) return new Response(new Uint8Array([1, 2, 3, 4]), { status: 200 });
    return json(404, {});
  };
  const opened = await loadProjectFromCloud('rec1', { asCopy: true });
  assert.deepEqual(opened.leftBehind.fonts.map((meta) => meta.id), ['font_brandy'], 'the open says the font is missing');
  const copyId = opened.project.id;

  // A new copy up there holds nothing, so the box asks for every file.
  saveMissing = (sent) => sent.assets.map((asset) => ({ id: asset.id, kind: asset.kind }));
  const saved = await saveProjectToCloud(copyId);
  const [sent] = saves;
  assert.deepEqual(
    sent.assets.filter((asset) => asset.kind === 'font'),
    [{ id: 'font_brandy', kind: 'font', size: 0 }],
    'the save names the font the text uses'
  );
  assert.deepEqual(sent.manifest.fonts?.map((meta) => [meta.id, meta.family]), [['font_brandy', 'Brandy']], 'and the document lists it');
  assert.deepEqual(saved.absentAssets, ['font_brandy'], 'the font went nowhere, and the save says so');
  assert.deepEqual(saved.failedAssets, [], 'and it is not one to retry');
  const link = db.cloudLinks.rows.get(copyId) as { absentAssets?: string[] } | undefined;
  assert.deepEqual(link?.absentAssets, ['font_brandy'], 'the link remembers it, for a share link to say so');

  // The next device opens the saved copy by its share link, and is told.
  sharedDoc = JSON.stringify(sent.manifest);
  const shared = await openSharedProject('slug2');
  assert.equal(shared.notUpThere, 1, 'the copy up there is without the font');
  assert.equal(shared.notDownloaded, 0);

  // And when that device saves it in turn, it says so too.
  saves = [];
  const again = await saveProjectToCloud(shared.project.id);
  assert.deepEqual(again.absentAssets, ['font_brandy']);
  assert.deepEqual(saves[0].manifest.fonts?.map((meta) => meta.id), ['font_brandy']);
});

test('a remembered font is named until this device has its family or the text stops using it', async () => {
  const { saveProjectToCloud, db } = await modules;
  await openedHereWithoutTheirFiles({ linked: false });
  db.fontsNotHere.rows.set('p-1', { projectId: 'p-1', fonts: [BOX_FILES[2].meta] });
  answer = (url, init) => {
    if (url.pathname === '/api/openscreengen/projects') return json(200, { projects: [], limit: 5 });
    if (url.pathname === '/api/openscreengen/projects/rec1/assets' && init?.method === 'POST') return json(200, { updated: 'u-3' });
    return json(500, {});
  };
  saveMissing = (sent) => sent.assets.map((asset) => ({ id: asset.id, kind: asset.kind }));
  const fontsSent = () => saves.at(-1)?.assets.filter((asset) => asset.kind === 'font');

  const first = await saveProjectToCloud('p-1');
  assert.deepEqual(fontsSent(), [{ id: 'font_brandy', kind: 'font', size: 0 }]);
  assert.ok(first.absentAssets.includes('font_brandy'));

  // Brandy is on this device now, under another id: that font goes up instead.
  db.cloudLinks.rows.clear();
  db.fonts.rows.set('font_brandy_here', fontHere('font_brandy_here', 'Brandy'));
  const second = await saveProjectToCloud('p-1');
  assert.deepEqual(fontsSent(), [{ id: 'font_brandy_here', kind: 'font', size: 4 }]);
  assert.ok(!second.absentAssets.includes('font_brandy'));

  // Gone again, and the title no longer uses it: nothing to name.
  db.cloudLinks.rows.clear();
  db.fonts.rows.clear();
  db.projects.rows.set('p-1', { id: 'p-1', name: 'Trail', timestamp: new Date(), projectData: [{ ...BOARDS[0], elements: BOARDS[0].elements.slice(0, 2) }] });
  const third = await saveProjectToCloud('p-1');
  assert.deepEqual(fontsSent(), []);
  assert.deepEqual(saves.at(-1)?.manifest.fonts, undefined, 'the document lists no font');
  assert.ok(!third.absentAssets.includes('font_brandy'));
});

test('an own open without the font names it once, the copy up there keeps it, and an open that brings it forgets the record', async () => {
  const { loadProjectFromCloud, saveProjectToCloud, db } = await modules;
  let fontAnswers = 500;
  answer = (url) => {
    if (url.pathname === '/api/openscreengen/projects/rec1') return json(200, { project: boxCopy() });
    if (url.pathname === '/api/openscreengen/projects/rec1/doc') return new Response(DOC_WITH_FONT, { status: 200 });
    if (url.pathname === '/api/openscreengen/projects/rec1/assets/font_brandy') {
      return fontAnswers === 200 ? new Response(new Uint8Array([7, 7]), { status: 200 }) : json(500, { error: 'busy' });
    }
    if (url.pathname.startsWith('/api/openscreengen/projects/rec1/assets/')) return new Response(new Uint8Array([1, 2, 3, 4]), { status: 200 });
    return json(404, {});
  };
  const opened = await loadProjectFromCloud('rec1');
  assert.equal(opened.notDownloaded, 1);

  // The copy up there has the font, so the box asks for nothing.
  const saved = await saveProjectToCloud('p-1');
  assert.deepEqual(
    saves[0].assets.filter((asset) => asset.kind === 'font'),
    [{ id: 'font_brandy', kind: 'font', size: 0 }],
    'named once, from the copy up there'
  );
  assert.deepEqual(saves[0].manifest.fonts?.map((meta) => meta.id), ['font_brandy']);
  assert.deepEqual(saved.absentAssets, []);

  // Opened again, and the font comes down this time: nothing left to remember.
  assert.ok(db.fontsNotHere.rows.has('p-1'));
  fontAnswers = 200;
  await loadProjectFromCloud('rec1');
  assert.equal(db.fontsNotHere.rows.has('p-1'), false);
});

test('a copy of a project made on this device keeps the record of the fonts it came without', async () => {
  const { serializeProject, importBundle, db } = await modules;
  await openedHereWithoutTheirFiles({ linked: false });
  db.fontsNotHere.rows.set('p-1', { projectId: 'p-1', fonts: [BOX_FILES[2].meta] });

  const bundle = await serializeProject(db.projects.rows.get('p-1') as never);
  assert.deepEqual(bundle.missingFonts?.map((meta) => meta.id), ['font_brandy']);
  assert.equal(bundle.manifest.fonts, undefined, 'the document lists only the fonts the bundle carries');
  await importBundle(bundle, { projectId: 'p-copy', name: 'Trail copy' });
  const row = db.fontsNotHere.rows.get('p-copy') as { fonts: Array<{ id: string }> } | undefined;
  assert.deepEqual(row?.fonts.map((meta) => meta.id), ['font_brandy']);
});
