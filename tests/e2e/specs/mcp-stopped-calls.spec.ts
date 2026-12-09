// An agent's tool call that runs past its time is answered by the watchdog
// (desktopMcpServer.ts withWatchdog), and from then on it changes nothing,
// not even a write it was already waiting to make (src/lib/mcp/call.ts): a
// rename held behind another write to the projects, or a picture whose
// download outlasts the call. Sent again, it's done once.

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test, expect, type Page } from '../fixtures/test';
import type { TauriHarness } from '../fixtures/tauri';
import { LIBRARY_DB_NAME, holdLibraryImages, holdProjects, put, readAll, readProjects } from '../fixtures/db';

/** Must match MCP_REQUEST_EVENT in src-tauri/src/mcp_server.rs. */
const MCP_REQUEST_EVENT = 'abs-mcp-request';
/** What the tauri-runtime fixture answers abs_mcp_bridge_nonce with. */
const NONCE = 'e2e-bridge-nonce';

let calls = 0;

/** One tools/call through the bridge, the way Rust relays it, and its answer. */
async function mcpCall(tauri: TauriHarness, name: string, args: Record<string, unknown>) {
  const id = ++calls;
  const callId = `stopped-call-${id}`;
  await tauri.emitFromBackend(MCP_REQUEST_EVENT, {
    callId,
    nonce: NONCE,
    agent: false,
    message: { jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } },
  });
  const reply = async () => (await tauri.callsTo('abs_mcp_respond')).find((call) => call.args.callId === callId);
  await expect.poll(async () => !!(await reply()), { timeout: 30_000, message: `${name} was never answered` }).toBe(true);
  return (await reply())!.args.response as {
    error?: { code: number; message: string };
    result?: { isError?: boolean; content?: Array<{ text?: string }> };
  };
}

async function bridgeListening(tauri: TauriHarness) {
  await expect
    .poll(async () => (await tauri.callsTo('plugin:event|listen')).some((call) => call.args.event === MCP_REQUEST_EVENT), {
      timeout: 30_000,
    })
    .toBe(true);
}

test('a rename that runs out of time behind another write is not saved when that write ends', async ({ app, page, tauri, isDesktop }) => {
  test.skip(!isDesktop, 'the agent bridge is the desktop app');
  await app.startBlankProject();
  await bridgeListening(tauri);
  const projectId = new URL(page.url()).searchParams.get('projectId')!;
  const before = (await readProjects(page)).find((project) => project.id === projectId)!;
  expect(before).toBeTruthy();

  // Another write to the projects holds the database past the call's ten seconds.
  const hold = await holdProjects(page);
  const started = Date.now();
  const answer = await mcpCall(tauri, 'rename_project', { name: 'Renamed too late' });
  expect(answer.error?.code, 'the watchdog answered').toBe(-32001);
  expect(answer.error?.message).toMatch(/did not finish within 10s, so it was stopped and changes nothing more/);
  expect(Date.now() - started).toBeLessThan(14_000);
  await hold.release();

  // The write it was waiting to make never happens.
  await page.waitForTimeout(1_500);
  const after = (await readProjects(page)).find((project) => project.id === projectId)!;
  expect(after.name).toBe(before.name);
  const shown = await page.evaluate(
    (name) => document.body.innerText.includes(name) || [...document.querySelectorAll('input')].some((input) => input.value === name),
    'Renamed too late'
  );
  expect(shown, 'the name field and tab keep the old name').toBe(false);

  // Sent again with the database free, it renames once.
  const again = await mcpCall(tauri, 'rename_project', { name: 'Renamed in time' });
  expect(again.result?.isError).toBeFalsy();
  await expect.poll(async () => (await readProjects(page)).find((project) => project.id === projectId)?.name).toBe('Renamed in time');
});

test('a rename that waits behind another write keeps its name when an edit queued a save meanwhile', async ({ app, page, tauri, isDesktop }) => {
  test.skip(!isDesktop, 'the agent bridge is the desktop app');
  await app.startBlankProject();
  await bridgeListening(tauri);
  await app.ensurePaletteOpen();
  await app.paletteTab('Elements').click();
  await app.openPaletteCategory('Basic');
  const projectId = new URL(page.url()).searchParams.get('projectId')!;

  const hold = await holdProjects(page);
  const answer = mcpCall(tauri, 'rename_project', { name: 'Renamed after a wait' });
  // An edit while the row is busy: its save, queued with the old name, waits too.
  await app.addElement('Circle', 'basic:circle');
  await page.waitForTimeout(1_500);
  await hold.release();

  expect((await answer).result?.isError, 'the rename landed').toBeFalsy();
  await page.waitForTimeout(1_500);
  const saved = (await readProjects(page)).find((project) => project.id === projectId)!;
  expect(saved.name).toBe('Renamed after a wait');
  expect(JSON.stringify(saved.projectData)).toContain('"shapeType":"circle"');
});

test('a picture whose download outlasts save_to_my_images is not kept when it arrives', async ({ app, page, tauri, isDesktop }) => {
  test.skip(!isDesktop, 'the agent bridge is the desktop app');
  await app.startBlankProject();
  test.skip(!(await canStoreBlobsInIndexedDb(page)), "this browser can't keep a picture in IndexedDB (Playwright's WebKit); desktop-chromium can, as the app's web views do");
  await bridgeListening(tauri);
  // Two pictures on the web: one comes at once, the other when the test says.
  let release = () => {};
  const arrived = new Promise<void>((done) => {
    release = done;
  });
  const png = readFileSync(path.join(process.cwd(), 'public/elements/image-thumbs/touch/touch-as451105828.png'));
  await page.route('https://pictures.example/**', async (route) => {
    if (route.request().url().endsWith('/slow.png')) await arrived;
    await route.fulfill({ status: 200, contentType: 'image/png', body: png });
  });
  const names = async () => {
    const answer = await mcpCall(tauri, 'list_my_images', {});
    return ((JSON.parse(answer.result?.content?.[0]?.text ?? '{}') as { images?: Array<{ name: string }> }).images ?? []).map((image) => image.name);
  };

  // A picture that comes in time is kept, so a missing one below means something.
  const kept = await mcpCall(tauri, 'save_to_my_images', { source: 'https://pictures.example/fast.png', name: 'In time' });
  expect(kept.result?.isError, kept.result?.content?.[0]?.text).toBeFalsy();
  await expect.poll(names).toContain('In time');

  const answer = await mcpCall(tauri, 'save_to_my_images', { source: 'https://pictures.example/slow.png', name: 'Too late' });
  expect(answer.error?.code, 'the watchdog answered').toBe(-32001);
  release();
  // As long as keeping the one in time took, and then some.
  await page.waitForTimeout(3_000);
  expect(await names()).not.toContain('Too late');
});

test('open_project that runs out of time while it stores a picture changes neither the canvas nor the saved project', async ({ app, page, tauri, isDesktop }) => {
  test.skip(!isDesktop, 'the agent bridge is the desktop app');
  // A fake clock from the first script on, so the open's 170 seconds pass at once.
  await page.clock.install();
  await app.startBlankProject();
  test.skip(!(await canStoreBlobsInIndexedDb(page)), "this browser can't keep a picture in IndexedDB (Playwright's WebKit); desktop-chromium can, as the app's web views do");
  await bridgeListening(tauri);
  const projectId = new URL(page.url()).searchParams.get('projectId')!;

  // The saved project as one from before pictures were kept apart: a picture
  // inline in the row, which opening it stores as a picture of its own.
  const saved = (await readProjects(page)).find((project) => project.id === projectId)!;
  const inline = `data:image/png;base64,${readFileSync(path.join(process.cwd(), 'public/elements/image-thumbs/touch/touch-as451105828.png')).toString('base64')}`;
  const boards = saved.projectData as Array<{ elements: unknown[] }>;
  const legacy = {
    ...saved,
    projectData: [
      {
        ...boards[0],
        elements: [
          { id: 'el_legacy_photo', type: 'image', position: { x: 100, y: 100 }, size: { width: 300, height: 300 }, rotation: 0, scale: 1, imageSrc: inline, objectFit: 'contain', opacity: 1 },
        ],
      },
      ...boards.slice(1),
    ],
  };
  await put(page, 'projects', legacy);
  const photo = page.locator('[data-element-id="el_legacy_photo"]');
  await expect(photo).toHaveCount(0);

  const hold = await holdProjects(page, 'media');
  const answer = mcpCall(tauri, 'open_project', { projectId });
  // Long enough for the open to reach the picture, which waits behind the hold.
  await page.waitForTimeout(2_000);
  await page.clock.fastForward('02:51');
  expect((await answer).error?.code, 'the watchdog answered').toBe(-32001);
  await hold.release();
  await page.waitForTimeout(2_000);
  await page.clock.fastForward(2_000);

  await expect(photo, 'the canvas still shows the project as it was').toHaveCount(0);
  const after = (await readProjects(page)).find((project) => project.id === projectId)!;
  expect(JSON.stringify(after.projectData), 'the saved project was not written again').toContain(inline.slice(0, 64));

  // Sent again with the pictures free, it opens: the stored picture, on the canvas.
  const again = await mcpCall(tauri, 'open_project', { projectId });
  expect(again.result?.isError, again.result?.content?.[0]?.text).toBeFalsy();
  await expect(photo).toHaveCount(1);
  await expect
    .poll(async () => JSON.stringify((await readProjects(page)).find((project) => project.id === projectId)?.projectData))
    .toContain('"imageSrc":"asset:');
});

test('open_project of another project that runs out of time while it stores a picture leaves the editor on the project it showed', async ({ app, page, tauri, isDesktop }) => {
  test.skip(!isDesktop, 'the agent bridge is the desktop app');
  // A fake clock from the first script on, so the open's 170 seconds pass at once.
  await page.clock.install();
  await app.startBlankProject();
  test.skip(!(await canStoreBlobsInIndexedDb(page)), "this browser can't keep a picture in IndexedDB (Playwright's WebKit); desktop-chromium can, as the app's web views do");
  await bridgeListening(tauri);
  const showing = new URL(page.url()).searchParams.get('projectId')!;
  const current = (await readProjects(page)).find((project) => project.id === showing)!;

  // Another saved project, from before pictures were kept apart: a picture
  // inline in its row, which opening it stores as a picture of its own.
  const inline = `data:image/png;base64,${readFileSync(path.join(process.cwd(), 'public/elements/image-thumbs/touch/touch-as451105828.png')).toString('base64')}`;
  const board = (current.projectData as Array<Record<string, unknown>>)[0];
  const other = 'proj_legacy_other';
  await put(page, 'projects', {
    id: other,
    name: 'Legacy other',
    timestamp: new Date(),
    projectData: [
      {
        ...board,
        id: 'artboard_legacy_other',
        elements: [
          { id: 'el_legacy_other', type: 'image', position: { x: 100, y: 100 }, size: { width: 300, height: 300 }, rotation: 0, scale: 1, imageSrc: inline, objectFit: 'contain', opacity: 1 },
        ],
      },
    ],
  });
  const photo = page.locator('[data-element-id="el_legacy_other"]');
  const tabs = page.locator('[data-project-tabs] [role="tab"]');
  const media = async () => (await readAll<{ id: string }>(page, 'media')).length;
  const mediaBefore = await media();

  const hold = await holdProjects(page, 'media');
  const answer = mcpCall(tauri, 'open_project', { projectId: other });
  // Long enough for the open to reach the picture, which waits behind the hold.
  await page.waitForTimeout(2_000);
  await page.clock.fastForward('02:51');
  expect((await answer).error?.code, 'the watchdog answered').toBe(-32001);
  await hold.release();
  await page.waitForTimeout(2_000);
  await page.clock.fastForward(2_000);

  await expect(photo, 'the other project never reached the canvas').toHaveCount(0);
  await expect.poll(() => new URL(page.url()).searchParams.get('projectId'), { message: 'back on the project it showed' }).toBe(showing);
  await expect(tabs.filter({ hasText: 'Legacy other' }), 'without a tab for the other one').toHaveCount(0);
  const stored = (await readProjects(page)).find((project) => project.id === other)!;
  expect(JSON.stringify(stored.projectData), 'its row was not written again').toContain(inline.slice(0, 64));
  expect(await media(), 'and no picture was stored').toBe(mediaBefore);

  // Sent again with the pictures free, it opens, with its picture stored once.
  const again = await mcpCall(tauri, 'open_project', { projectId: other });
  expect(again.result?.isError, again.result?.content?.[0]?.text).toBeFalsy();
  await expect(photo).toHaveCount(1);
  expect(await media()).toBe(mediaBefore + 1);
});

/** The rows of a table in another of the app's databases. */
function libraryRows(page: Page): Promise<Array<{ id: string; placed?: boolean }>> {
  return page.evaluate(
    (name) =>
      new Promise((resolve, reject) => {
        const open = indexedDB.open(name);
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const request = open.result.transaction('images', 'readonly').objectStore('images').getAll();
          request.onsuccess = () => {
            open.result.close();
            resolve(request.result);
          };
          request.onerror = () => reject(request.error);
        };
      }),
    LIBRARY_DB_NAME
  );
}

test('list_my_images that runs out of time marks no picture as placed', async ({ app, page, tauri, isDesktop }) => {
  test.skip(!isDesktop, 'the agent bridge is the desktop app');
  // A fake clock from the first script on, so the call's ten seconds pass at once.
  await page.clock.install();
  await app.startBlankProject();
  await bridgeListening(tauri);
  // Opens the library's database, so a picture can be put in it.
  expect((await mcpCall(tauri, 'list_my_images', {})).result?.isError).toBeFalsy();
  const now = Date.now();
  await page.evaluate(
    ({ name, row }) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open(name);
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const tx = open.result.transaction('images', 'readwrite');
          tx.objectStore('images').put(row);
          tx.oncomplete = () => {
            open.result.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
      }),
    { name: LIBRARY_DB_NAME, row: { id: 'img_unplaced', name: 'Unplaced', state: 'plain', mediaId: 'asset_unplaced', width: 10, height: 10, createdAt: now, updatedAt: now } }
  );

  const hold = await holdLibraryImages(page);
  const answer = mcpCall(tauri, 'list_my_images', {});
  await page.waitForTimeout(1_000);
  await page.clock.fastForward(11_000);
  expect((await answer).error?.code, 'the watchdog answered').toBe(-32001);
  await hold.release();
  await page.waitForTimeout(1_500);
  // The ref never reached the agent, so deleting the picture can let go of it.
  expect((await libraryRows(page)).find((row) => row.id === 'img_unplaced')?.placed ?? false).toBe(false);

  // Sent again in time, it hands the ref over, and marks it.
  expect((await mcpCall(tauri, 'list_my_images', {})).result?.isError).toBeFalsy();
  await expect.poll(async () => (await libraryRows(page)).find((row) => row.id === 'img_unplaced')?.placed).toBe(true);
});

test('an export that runs out of time puts the language back then, and leaves alone one chosen afterwards', async ({ app, page, tauri, isDesktop }) => {
  test.skip(!isDesktop, 'the agent bridge is the desktop app');
  // A fake clock from the first script on, so the export's 170 seconds pass at once.
  await page.clock.install();
  await app.startBlankProject();
  await bridgeListening(tauri);
  // A picture on the artboard that comes when the test says, which the capture waits for.
  let release = () => {};
  const arrived = new Promise<void>((done) => {
    release = done;
  });
  const png = readFileSync(path.join(process.cwd(), 'public/elements/image-thumbs/touch/touch-as451105828.png'));
  await page.route('https://pictures.example/**', async (route) => {
    await arrived;
    await route.fulfill({ status: 200, contentType: 'image/png', body: png });
  });
  expect((await mcpCall(tauri, 'add_locales', { locales: ['fr-FR', 'de-DE'] })).result?.isError).toBeFalsy();
  const added = await mcpCall(tauri, 'add_element', { type: 'image', imageSrc: 'https://pictures.example/held.png', x: 100, y: 100, width: 300, height: 300 });
  expect(added.result?.isError, added.result?.content?.[0]?.text).toBeFalsy();
  const languages = async () => {
    const answer = await mcpCall(tauri, 'list_locales', {});
    return JSON.parse(answer.result?.content?.[0]?.text ?? '{}') as { locales: Array<{ code: string; base: boolean; active: boolean }> };
  };
  const base = (await languages()).locales.find((locale) => locale.base)!.code;
  const active = async () => (await languages()).locales.find((locale) => locale.active)?.code;

  const exported = mcpCall(tauri, 'export_png', { locale: 'fr-FR', scale: 0.25 });
  await page.waitForTimeout(2_000);
  await page.clock.fastForward('02:51');
  expect((await exported).error?.code, 'the watchdog answered').toBe(-32001);
  expect(await active(), 'back to the language it found when the call stopped').toBe(base);

  expect((await mcpCall(tauri, 'set_locale', { locale: 'de-DE' })).result?.isError).toBeFalsy();
  release();
  await page.waitForTimeout(2_000);
  await page.clock.fastForward(5_000);
  expect(await active(), 'the language chosen afterwards stays when the stalled capture ends').toBe('de-DE');
});

test('an export that runs out of time leaves the language alone when it was chosen since, even the same one', async ({ app, page, tauri, isDesktop }) => {
  test.skip(!isDesktop, 'the agent bridge is the desktop app');
  await page.clock.install();
  await app.startBlankProject();
  await bridgeListening(tauri);
  let release = () => {};
  const arrived = new Promise<void>((done) => {
    release = done;
  });
  const png = readFileSync(path.join(process.cwd(), 'public/elements/image-thumbs/touch/touch-as451105828.png'));
  await page.route('https://pictures.example/**', async (route) => {
    await arrived;
    await route.fulfill({ status: 200, contentType: 'image/png', body: png });
  });
  expect((await mcpCall(tauri, 'add_locales', { locales: ['fr-FR', 'de-DE'] })).result?.isError).toBeFalsy();
  expect((await mcpCall(tauri, 'add_element', { type: 'image', imageSrc: 'https://pictures.example/held.png', x: 100, y: 100, width: 300, height: 300 })).result?.isError).toBeFalsy();

  const exported = mcpCall(tauri, 'export_png', { locale: 'fr-FR', scale: 0.25 });
  const showing = page.locator('button[title^="Showing "]');
  await expect(showing).toHaveAttribute('title', /\(fr-FR\)/);
  // The person goes to German and back to French in the toolbar while the export waits.
  for (const code of [/de-DE/, /fr-FR/]) {
    await showing.click();
    await page.getByRole('menuitemcheckbox', { name: code }).click();
    // The menu fades out and hands focus back before it can open again (chooseFromMenu).
    await page.getByRole('menu').first().waitFor({ state: 'detached', timeout: 5_000 }).catch(() => {});
  }
  await expect(showing).toHaveAttribute('title', /\(fr-FR\)/);
  await page.clock.fastForward('02:51');
  expect((await exported).error?.code, 'the watchdog answered').toBe(-32001);
  release();
  await page.waitForTimeout(1_500);
  await expect(showing, 'their French stays').toHaveAttribute('title', /\(fr-FR\)/);
});

for (const ending of ['finishes', 'runs out of time'] as const) {
  test(`an export that ${ending} after the person went to another project leaves that project's language alone, and the exported one comes back in its own`, async ({ app, page, tauri, isDesktop }) => {
    test.skip(!isDesktop, 'the agent bridge is the desktop app');
    // A fake clock from the first script on, so the export's 170 seconds pass at once.
    if (ending === 'runs out of time') await page.clock.install();
    const strip = page.locator('[data-project-tabs]');
    const inFront = strip.locator('[role="tab"][aria-selected="true"]');
    const showing = page.locator('button[title^="Showing "]');

    // A project the person keeps in French.
    await app.startBlankProject();
    await bridgeListening(tauri);
    expect((await mcpCall(tauri, 'rename_project', { name: 'Kept in French' })).result?.isError).toBeFalsy();
    expect((await mcpCall(tauri, 'add_locales', { locales: ['fr-FR'] })).result?.isError).toBeFalsy();
    expect((await mcpCall(tauri, 'set_locale', { locale: 'fr-FR' })).result?.isError).toBeFalsy();
    await expect(showing).toHaveAttribute('title', /\(fr-FR\)/);

    // The one the agent exports in French, shown in English, in a tab of its own.
    await strip.getByRole('button', { name: 'New tab', exact: true }).click();
    await app.startBlankProject();
    expect((await mcpCall(tauri, 'rename_project', { name: 'Exported in French' })).result?.isError).toBeFalsy();
    expect((await mcpCall(tauri, 'add_locales', { locales: ['fr-FR'] })).result?.isError).toBeFalsy();
    await expect(showing).not.toHaveAttribute('title', /\(fr-FR\)/);
    const ownLanguage = (await showing.getAttribute('title'))!;

    // Its file is saved only when the test says, so the person can go to the
    // other tab while it waits.
    await tauri.setResponse('abs_mcp_write_png', '/Users/me/Downloads/exported.png');
    await page.evaluate(() => (window as unknown as { __E2E_TAURI__: { config: { held: string[] } } }).__E2E_TAURI__.config.held.push('abs_mcp_write_png'));
    const heldWrites = () => page.evaluate(() => (window as unknown as { __E2E_TAURI__: { commandsHeld: unknown[] } }).__E2E_TAURI__.commandsHeld.length);
    const saveNow = () =>
      page.evaluate(() => (window as unknown as { __E2E_TAURI__: { commandsHeld: { release: () => void }[] } }).__E2E_TAURI__.commandsHeld.shift()?.release());
    const exported = mcpCall(tauri, 'export_png', { locale: 'fr-FR', scale: 0.25, save: true });
    await expect.poll(heldWrites, { timeout: 30_000 }).toBe(1);
    await expect(showing).toHaveAttribute('title', /\(fr-FR\)/);
    await strip.getByRole('tab').filter({ hasText: 'Kept in French' }).click();
    await expect(inFront).toContainText('Kept in French');
    await expect(showing).toHaveAttribute('title', /\(fr-FR\)/);

    if (ending === 'finishes') {
      await saveNow();
      expect((await exported).result?.isError, 'the export saved its file').toBeFalsy();
    } else {
      await page.clock.fastForward('02:51');
      expect((await exported).error?.code, 'the watchdog answered').toBe(-32001);
    }
    await page.waitForTimeout(1_000);
    await expect(showing, 'the project in front keeps its French').toHaveAttribute('title', /\(fr-FR\)/);

    await strip.getByRole('tab').filter({ hasText: 'Exported in French' }).click();
    await expect(inFront).toContainText('Exported in French');
    await expect(showing, 'the exported project comes back in the language it was in').toHaveAttribute('title', ownLanguage);
    if (ending === 'runs out of time') await saveNow();
  });
}

test('export_png reports the size its PNG has, also at a scale that splits a pixel', async ({ app, tauri, isDesktop }) => {
  test.skip(!isDesktop, 'the agent bridge is the desktop app');
  await app.startBlankProject();
  await bridgeListening(tauri);
  const listed = await mcpCall(tauri, 'list_artboards', {});
  const boards = JSON.parse(listed.result?.content?.[0]?.text ?? '[]') as Array<{ id: string; width?: number; height?: number; size?: { width: number; height: number } }>;
  const board = Array.isArray(boards) ? boards[0] : (boards as { artboards: typeof boards }).artboards[0];
  const answer = await mcpCall(tauri, 'export_png', { artboardId: board.id, scale: 0.25, includeImage: true });
  const text = answer.result?.content?.find((part) => part.text?.startsWith('{'))?.text ?? answer.result?.content?.[0]?.text ?? '{}';
  const reported = JSON.parse(text) as { width: number; height: number; dataUrl?: string };
  const image = answer.result?.content?.find((part) => (part as { type?: string }).type === 'image') as { data?: string } | undefined;
  const base64 = reported.dataUrl?.replace(/^data:image\/png;base64,/, '') ?? image?.data ?? '';
  const png = Buffer.from(base64, 'base64');
  expect(png.toString('ascii', 12, 16), 'a PNG came back').toBe('IHDR');
  expect({ width: reported.width, height: reported.height }).toEqual({ width: png.readUInt32BE(16), height: png.readUInt32BE(20) });
});

test('an export whose language the person switches away and back while it captures stops, rather than handing back what it caught', async ({ app, page, tauri, isDesktop }) => {
  test.skip(!isDesktop, 'the agent bridge is the desktop app');
  await app.startBlankProject();
  await bridgeListening(tauri);
  // A picture on the artboard that comes when the test says, which the capture waits for.
  let release = () => {};
  const arrived = new Promise<void>((done) => {
    release = done;
  });
  const png = readFileSync(path.join(process.cwd(), 'public/elements/image-thumbs/touch/touch-as451105828.png'));
  await page.route('https://pictures.example/**', async (route) => {
    await arrived;
    await route.fulfill({ status: 200, contentType: 'image/png', body: png });
  });
  expect((await mcpCall(tauri, 'add_locales', { locales: ['fr-FR', 'de-DE'] })).result?.isError).toBeFalsy();
  expect((await mcpCall(tauri, 'add_element', { type: 'image', imageSrc: 'https://pictures.example/held.png', x: 100, y: 100, width: 300, height: 300 })).result?.isError).toBeFalsy();

  const showing = page.locator('button[title^="Showing "]');
  const exported = mcpCall(tauri, 'export_png', { locale: 'fr-FR', scale: 0.25 });
  await expect(showing).toHaveAttribute('title', /\(fr-FR\)/);
  // While the capture waits for its picture, German and back to French.
  for (const code of [/de-DE/, /fr-FR/]) {
    await showing.click();
    await page.getByRole('menuitemcheckbox', { name: code }).click();
    await page.getByRole('menu').first().waitFor({ state: 'detached', timeout: 5_000 }).catch(() => {});
  }
  await expect(showing).toHaveAttribute('title', /\(fr-FR\)/);
  release();
  const answer = await exported;
  const said = answer.error?.message ?? answer.result?.content?.find((part) => part.text)?.text ?? '';
  expect(answer.error || answer.result?.isError, said).toBeTruthy();
  expect(said).toMatch(/Another project or language came onto the canvas while this was exporting, so it stopped/);
});

for (const view of ['Store compliance: avoid App Store and Google Play rejections', 'Remove background: cut people and products out of photos'] as const) {
  test(`an agent's export with ${view.split(':')[0]} in front comes out as the artboard, not blank`, async ({ app, page, tauri, isDesktop }) => {
    test.skip(!isDesktop, 'the agent bridge is the desktop app');
    // Store compliance asks GitHub for its rules once opened; nothing here reaches the network.
    await page.route(/github(usercontent)?\.com/, (route) => route.abort());
    await app.startBlankProject();
    await bridgeListening(tauri);
    // A dark square on the white artboard.
    const added = await mcpCall(tauri, 'add_element', { type: 'shape', subType: 'rectangle', x: 100, y: 100, width: 600, height: 600, fillColor: '#111827' });
    expect(added.result?.isError, added.result?.content?.[0]?.text).toBeFalsy();
    await page.getByRole('navigation', { name: 'Views' }).getByRole('button', { name: view, exact: true }).click();
    await expect(page.locator('[data-artboard-dom-id]').first(), 'the editor is behind the view').toBeHidden();

    const answer = await mcpCall(tauri, 'export_png', { scale: 0.25, includeImage: true });
    expect(answer.result?.isError, answer.result?.content?.find((part) => part.text)?.text).toBeFalsy();
    const image = (answer.result?.content?.find((part) => (part as { type?: string }).type === 'image') as { data?: string } | undefined)?.data ?? '';
    const dark = await page.evaluate(async (base64) => {
      const picture = new Image();
      picture.src = `data:image/png;base64,${base64}`;
      await picture.decode();
      const canvas = document.createElement('canvas');
      canvas.width = picture.naturalWidth;
      canvas.height = picture.naturalHeight;
      const context = canvas.getContext('2d')!;
      context.drawImage(picture, 0, 0);
      const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
      let count = 0;
      for (let i = 0; i < data.length; i += 4) if (data[i] < 80 && data[i + 1] < 80 && data[i + 2] < 80 && data[i + 3] > 200) count += 1;
      return count;
    }, image);
    // 600 px square at a quarter: 150 by 150.
    expect(dark, 'the dark square is in the PNG').toBeGreaterThan(20_000);
  });

  test(`an agent's export comes out as the artboard when ${view.split(':')[0]} comes to the front while it waits for a picture`, async ({ app, page, tauri, isDesktop }) => {
    test.skip(!isDesktop, 'the agent bridge is the desktop app');
    await page.route(/github(usercontent)?\.com/, (route) => route.abort());
    await app.startBlankProject();
    await bridgeListening(tauri);
    // A picture that comes when the test says, which the capture waits for.
    let release = () => {};
    const arrived = new Promise<void>((done) => {
      release = done;
    });
    let asked = false;
    const png = readFileSync(path.join(process.cwd(), 'public/elements/image-thumbs/touch/touch-as451105828.png'));
    await page.route('https://pictures.example/**', async (route) => {
      asked = true;
      await arrived;
      await route.fulfill({ status: 200, contentType: 'image/png', body: png });
    });
    const square = await mcpCall(tauri, 'add_element', { type: 'shape', subType: 'rectangle', x: 100, y: 100, width: 600, height: 600, fillColor: '#111827' });
    expect(square.result?.isError, square.result?.content?.[0]?.text).toBeFalsy();
    const picture = await mcpCall(tauri, 'add_element', { type: 'image', imageSrc: 'https://pictures.example/held.png', x: 750, y: 100, width: 200, height: 200 });
    expect(picture.result?.isError, picture.result?.content?.[0]?.text).toBeFalsy();
    await expect.poll(() => asked, { message: 'the picture was asked for' }).toBe(true);

    const exported = mcpCall(tauri, 'export_png', { scale: 0.25, includeImage: true });
    // The capture has started and waits for the picture; the person opens the view.
    await page.waitForTimeout(1_000);
    const button = page.getByRole('navigation', { name: 'Views' }).getByRole('button', { name: view, exact: true });
    await button.click();
    await expect(button, 'the view is in front').toHaveAttribute('aria-current', 'page');
    // The capture holds the artboard visible, under the view: none of it shows.
    const onTop = await page.evaluate(() => {
      const square = document.querySelector('[data-artboard-dom-id] [data-element-id]')!.getBoundingClientRect();
      const x = Math.min(Math.max(square.left + square.width / 2, 1), window.innerWidth - 1);
      const y = Math.min(Math.max(square.top + square.height / 2, 1), window.innerHeight - 1);
      const top = document.elementFromPoint(x, y);
      return top ? (top.closest('[data-artboard-dom-id]') ? 'the artboard' : 'the view') : 'nothing';
    });
    expect(onTop, 'what shows where the dark square is').toBe('the view');
    release();
    const answer = await exported;
    expect(answer.result?.isError, answer.result?.content?.find((part) => part.text)?.text).toBeFalsy();
    const image = (answer.result?.content?.find((part) => (part as { type?: string }).type === 'image') as { data?: string } | undefined)?.data ?? '';
    expect(await darkPixels(page, image), 'the dark square is in the PNG').toBeGreaterThan(20_000);
  });
}

/** How many near-black, opaque pixels the PNG (base64) has. */
function darkPixels(page: Page, base64: string): Promise<number> {
  return page.evaluate(async (base64) => {
    const picture = new Image();
    picture.src = `data:image/png;base64,${base64}`;
    await picture.decode();
    const canvas = document.createElement('canvas');
    canvas.width = picture.naturalWidth;
    canvas.height = picture.naturalHeight;
    const context = canvas.getContext('2d')!;
    context.drawImage(picture, 0, 0);
    const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
    let count = 0;
    for (let i = 0; i < data.length; i += 4) if (data[i] < 80 && data[i + 1] < 80 && data[i + 2] < 80 && data[i + 3] > 200) count += 1;
    return count;
  }, base64);
}

test('an artboard with a see-through background exports over white, the same with a picture on it, which is drawn twice, as without', async ({ app, page, tauri, isDesktop }) => {
  test.skip(!isDesktop, 'the agent bridge is the desktop app');
  await app.startBlankProject();
  await bridgeListening(tauri);
  const png = readFileSync(path.join(process.cwd(), 'public/elements/image-thumbs/touch/touch-as451105828.png'));
  await page.route('https://pictures.example/**', (route) => route.fulfill({ status: 200, contentType: 'image/png', body: png }));
  const listed = await mcpCall(tauri, 'list_artboards', {});
  const boards = JSON.parse(listed.result?.content?.[0]?.text ?? '[]') as Array<{ id: string }> | { artboards: Array<{ id: string }> };
  const artboardId = (Array.isArray(boards) ? boards : boards.artboards)[0].id;
  const background = await mcpCall(tauri, 'set_background', { artboardId, backgroundColor: 'rgba(255,0,0,0.3)' });
  expect(background.result?.isError, background.result?.content?.[0]?.text).toBeFalsy();
  /** The colour of one pixel no element covers, near the top left corner. */
  const corner = async () => {
    const answer = await mcpCall(tauri, 'export_png', { artboardId, scale: 0.25, includeImage: true });
    expect(answer.result?.isError, answer.result?.content?.find((part) => part.text)?.text).toBeFalsy();
    const image = (answer.result?.content?.find((part) => (part as { type?: string }).type === 'image') as { data?: string } | undefined)?.data ?? '';
    return page.evaluate(async (base64) => {
      const picture = new Image();
      picture.src = `data:image/png;base64,${base64}`;
      await picture.decode();
      const canvas = document.createElement('canvas');
      canvas.width = picture.naturalWidth;
      canvas.height = picture.naturalHeight;
      const context = canvas.getContext('2d')!;
      context.drawImage(picture, 0, 0);
      return Array.from(context.getImageData(10, 10, 1, 1).data);
    }, image);
  };
  const without = await corner();
  // Red at 30 percent over white, in every browser. It was 130, 0, 0 in
  // Chromium (the colour twice, over black) and 255, 0, 0 in WebKit.
  expect(without.slice(0, 3).map((channel, i) => Math.abs(channel - [255, 178, 178][i])).every((off) => off <= 1), `got ${without.join(', ')}`).toBe(true);
  const picture = await mcpCall(tauri, 'add_element', { type: 'image', imageSrc: 'https://pictures.example/corner.png', x: 900, y: 1800, width: 200, height: 200 });
  expect(picture.result?.isError, picture.result?.content?.[0]?.text).toBeFalsy();
  expect(await corner(), 'the background is drawn once over, not twice').toEqual(without);
});

/** A stored project of two artboards in English, French and German; a copy of it has the same artboard ids. */
function twoBoardProject(id: string, name: string, color: string) {
  const board = (n: number) => ({
    id: `shared_board_${n}`,
    name: `Board ${n}`,
    size: { width: 400, height: 800 },
    backgroundColor: color,
    backgroundType: 'solid',
    zoom: 1,
    position: { x: 50 + n * 500, y: 50 },
    elements: [
      {
        id: `shared_rect_${n}`,
        type: 'shape',
        shapeType: 'rectangle',
        name: 'Rectangle',
        position: { x: 50, y: 100 },
        size: { width: 300, height: 200 },
        rotation: 0,
        scale: 1,
        fillColor: '#111827',
        strokeColor: '#000000',
        strokeWidth: 0,
      },
    ],
    localization: { baseLocale: 'en-US', locales: [{ code: 'fr-FR' }, { code: 'de-DE' }] },
  });
  return { id, name, timestamp: new Date('2024-05-04T10:00:00.000Z'), projectData: [board(1), board(2)] };
}

for (const change of ['a copy of the project', 'another language', 'another language and back'] as const) {
  test(`export_all stops when the person puts ${change} on the canvas partway, instead of handing it back as the boards asked for`, async ({ app, page, tauri, isDesktop }) => {
    test.skip(!isDesktop, 'the agent bridge is the desktop app');
    const strip = page.locator('[data-project-tabs]');
    const inFront = strip.locator('[role="tab"][aria-selected="true"]');
    const showing = page.locator('button[title^="Showing "]');

    // The original and a copy with the same artboard ids, each in a tab, the original in front.
    await expect(app.startDialog).toBeVisible();
    // Seeding needs the app's own schema in place first.
    const storeReady = () =>
      page.evaluate(
        () =>
          new Promise<boolean>((resolve) => {
            const open = indexedDB.open('ProjectDatabase');
            open.onerror = () => resolve(false);
            open.onsuccess = () => {
              const has = open.result.objectStoreNames.contains('projects');
              open.result.close();
              resolve(has);
            };
          })
      );
    await expect.poll(storeReady, { timeout: 30_000 }).toBe(true);
    await put(page, 'projects', twoBoardProject('proj_export_original', 'Original', '#FFFFFF'));
    await put(page, 'projects', twoBoardProject('proj_export_copy', 'Copy', '#E11D48'));
    await app.goto('/?projectId=proj_export_copy');
    await expect(inFront).toContainText('Copy');
    await strip.getByRole('button', { name: 'New tab', exact: true }).click();
    await app.waitForStartDialogReady();
    await app.startDialog.getByText('Original', { exact: true }).click();
    await expect(app.startDialog).toBeHidden();
    await expect(inFront).toContainText('Original');
    await bridgeListening(tauri);

    // Each file is saved only when the test says, so the person acts between the two.
    await tauri.setResponse('abs_mcp_write_png', '/Users/me/Downloads/exported.png');
    await page.evaluate(() => (window as unknown as { __E2E_TAURI__: { config: { held: string[] } } }).__E2E_TAURI__.config.held.push('abs_mcp_write_png'));
    const heldWrites = () => page.evaluate(() => (window as unknown as { __E2E_TAURI__: { commandsHeld: unknown[] } }).__E2E_TAURI__.commandsHeld.length);
    const saveNow = () =>
      page.evaluate(() => (window as unknown as { __E2E_TAURI__: { commandsHeld: { release: () => void }[] } }).__E2E_TAURI__.commandsHeld.shift()?.release());
    const exported = mcpCall(tauri, 'export_all', { locale: 'fr-FR', scale: 0.1 });
    await expect.poll(heldWrites, { timeout: 30_000 }).toBe(1);
    await expect(showing).toHaveAttribute('title', /\(fr-FR\)/);

    if (change === 'a copy of the project') {
      await strip.getByRole('tab').filter({ hasText: 'Copy' }).click();
      await expect(inFront).toContainText('Copy');
    } else {
      for (const code of change === 'another language' ? [/de-DE/] : [/de-DE/, /fr-FR/]) {
        await showing.click();
        await page.getByRole('menuitemcheckbox', { name: code }).click();
        // The menu fades out and hands focus back before it can open again (chooseFromMenu).
        await page.getByRole('menu').first().waitFor({ state: 'detached', timeout: 5_000 }).catch(() => {});
      }
      await expect(showing).toHaveAttribute('title', change === 'another language' ? /\(de-DE\)/ : /\(fr-FR\)/);
    }
    await saveNow();
    // A file it goes on to save is let through too, so its answer says what it did.
    const letThrough = setInterval(() => void saveNow().catch(() => undefined), 200);
    const answer = await exported.finally(() => clearInterval(letThrough));
    // Answered with why, and no file for the second board.
    const said = answer.error?.message ?? answer.result?.content?.[0]?.text ?? '';
    expect(answer.error || answer.result?.isError, said).toBeTruthy();
    expect(said).toMatch(/Another project or language came onto the canvas while this was exporting, so it stopped/);
    expect((await tauri.callsTo('abs_mcp_write_png')).length, 'only the board captured before the change').toBe(1);
  });
}

test('a translation that runs out of time is called off: its dialog closes and its request ends', async ({ app, page, tauri, isDesktop }) => {
  test.skip(!isDesktop, 'the agent bridge is the desktop app');
  await page.clock.install();
  await app.startBlankProject();
  await bridgeListening(tauri);
  // The free translator: its health check answers, and the translation itself never does.
  await page.route(
    (url) => /\/(health|detect)$/.test(url.pathname),
    (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: new URL(route.request().url()).pathname.endsWith('/detect') ? '[]' : '{"status":"ok"}' })
  );
  let asked = false;
  await page.route(
    (url) => url.pathname.endsWith('/translate'),
    () => {
      asked = true;
    }
  );
  let ended = false;
  page.on('requestfailed', (request) => {
    if (new URL(request.url()).pathname.endsWith('/translate')) ended = true;
  });
  expect((await mcpCall(tauri, 'add_element', { type: 'text', content: 'Get started', x: 100, y: 100, width: 600, height: 120 })).result?.isError).toBeFalsy();
  expect((await mcpCall(tauri, 'add_locales', { locales: ['fr-FR'] })).result?.isError).toBeFalsy();

  const translated = mcpCall(tauri, 'translate_locales', { locales: ['fr-FR'] });
  const dialog = page.getByRole('dialog').filter({ hasText: 'Translating' });
  await expect(dialog).toBeVisible();
  await expect.poll(() => asked, { message: 'the translator was asked' }).toBe(true);
  await page.clock.fastForward('02:51');
  expect((await translated).error?.code, 'the watchdog answered').toBe(-32001);
  await expect(dialog, 'the dialog closed').toBeHidden();
  await expect.poll(() => ended, { message: 'the request was ended' }).toBe(true);
});

/**
 * Whether this browser can put a Blob into IndexedDB, where a kept picture is
 * stored. Playwright's WebKit cannot (history-versions.spec.ts has the
 * details); the web views a desktop release ships in can.
 */
function canStoreBlobsInIndexedDb(page: Page): Promise<boolean> {
  return page.evaluate(
    () =>
      new Promise<boolean>((resolve) => {
        const name = 'e2e-blob-probe';
        const finish = (value: boolean, db?: IDBDatabase) => {
          db?.close();
          indexedDB.deleteDatabase(name);
          resolve(value);
        };
        const open = indexedDB.open(name, 1);
        open.onerror = () => finish(false);
        open.onupgradeneeded = () => open.result.createObjectStore('probe');
        open.onsuccess = () => {
          const db = open.result;
          const tx = db.transaction('probe', 'readwrite');
          try {
            tx.objectStore('probe').put(new Blob(['probe']), 'key');
          } catch {
            finish(false, db);
            return;
          }
          tx.oncomplete = () => finish(true, db);
          tx.onerror = () => finish(false, db);
          tx.onabort = () => finish(false, db);
        };
      })
  );
}
