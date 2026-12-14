import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import type { BrowserContext, Download, Page } from '@playwright/test';
import { test, expect } from '../fixtures/test';
import type { TauriHarness } from '../fixtures/tauri';
import { put, readProjects, waitForProject } from '../fixtures/db';
import { expectBoardSize } from '../helpers/canvas';
import { TEST_ACCOUNT_RULES, TEST_APP, TEST_KEY } from '../helpers/growth';
import type { Editor } from '../helpers/editor';

/**
 * Exporting artboards as PNG files, which is the whole point of the app.
 *
 * The two platforms save a file in genuinely different ways and both are
 * covered here:
 *
 *   web      an <a download> anchor, so Playwright sees a real download event.
 *   desktop  WKWebView ignores that anchor (see src/lib/desktop.ts), so the app
 *            goes through the native dialogs instead: one save dialog for a
 *            single file, one folder picker for a batch. The mocked IPC records
 *            both, which is the only way to assert what the desktop app asked
 *            the OS to do.
 *
 * The file name is the contract both platforms are supposed to agree on, so it
 * is spelled out once and asserted on each.
 */

// `01_` is the board's canvas position, `Blank_Artboard` its name, and the tail
// is canvasSizeSlug() naming the store tier the canvas was exported at. The
// quote in `iPhone 6.3"` is already gone before sanitizeFileName() sees it, so
// the desktop name has to come out byte for byte identical to the web one.
const AS_IS_PNG = '01_Blank_Artboard_iPhone-6_3-Portrait_1206x2622.png';
const IPHONE_LARGE_PNG = '01_Blank_Artboard_iPhone-6_9-Portrait_1290x2796.png';
const IPAD_13_PNG = '01_Blank_Artboard_iPad-13-Portrait_2064x2752.png';

/** The live readout the export puts up while it works. */
function progressDialog(page: Page) {
  return page.getByRole('dialog').filter({ hasText: 'Exporting Screenshots' });
}

/** The "N PNG files" summary the dialog keeps in step with the tick boxes. */
function fileCount(page: Page) {
  return page.getByText(/^\d+ PNG files?$/);
}

/** Every browser download the page starts, in order. Empty on desktop by design. */
function collectDownloads(page: Page): Download[] {
  const downloads: Download[] = [];
  page.on('download', (download) => downloads.push(download));
  return downloads;
}

/**
 * What the export actually produced, whichever platform is running: the names
 * of the desktop writes, or of the browser downloads.
 */
async function exportedNames(
  isDesktop: boolean,
  tauri: TauriHarness,
  downloads: Download[],
  count: number
): Promise<string[]> {
  if (isDesktop) {
    const files = await tauri.waitForFiles(count, 120_000);
    return files.map((file) => file.path.split('/').pop() ?? file.path);
  }
  await expect.poll(() => downloads.length, { timeout: 120_000 }).toBeGreaterThanOrEqual(count);
  return downloads.map((download) => download.suggestedFilename());
}

/**
 * Read a PNG's own header rather than trusting the file name.
 * Bytes 16..24 are IHDR's width and height, byte 25 is the colour type: 2 is
 * truecolour with NO alpha channel, which is what App Store Connect requires
 * and what pngOpaque.ts exists to produce.
 */
function pngHeader(source: string | Uint8Array): { signature: string; width: number; height: number; colorType: number } {
  const bytes = typeof source === 'string' ? readFileSync(source) : Buffer.from(source);
  return {
    signature: bytes.subarray(0, 8).toString('hex'),
    width: bytes.readUInt32BE(16),
    height: bytes.readUInt32BE(20),
    colorType: bytes[25],
  };
}

test.describe('the export dialog', () => {
  test('opens with the current canvas ticked and no generated size', async ({ app, page }) => {
    await app.startBlankProject();
    await app.openExportDialog();

    await expect(page.locator('#export-as-is')).toBeChecked();
    // A blank canvas carries no device mockup, so the project has no detected
    // format and every App Store tier is still on offer.
    await expect(page.locator('#gen-ios')).not.toBeChecked();
    await expect(page.locator('#gen-ios-large')).not.toBeChecked();
    await expect(page.locator('#gen-ios-large')).toHaveAccessibleName('iPhone with Dynamic Island (large display): 1290×2796');
    await expect(app.exportDialog.getByText('Optional, upload to the large display slot in App Store Connect', { exact: true })).toBeVisible();
    await expect(page.locator('#gen-ipad-pro-13')).not.toBeChecked();
    await expect(page.locator('#gen-ipad-11')).not.toBeChecked();
    await expect(page.locator('#export-current-artboard-only')).not.toBeChecked();

    await expect(app.exportDialog.getByText('Current layout, 1206×2622')).toBeVisible();
    await expect(fileCount(page)).toHaveText('1 PNG file');
    await expect(app.exportDialog.getByText('1 artboard, 1 size')).toBeVisible();
  });

  test('an iPhone canvas covers only its matching App Store display size', async ({ app, page }) => {
    await app.startBlankProject();
    await app.ensurePaletteOpen();
    await app.paletteTab('Devices').click();
    await app.openPaletteCategory('Device Mockups');
    await app.addElement('iPhone', 'device:iphone');
    await page.getByTitle(/^Convert the project to another device format/).click();
    await expect(page.getByRole('menuitemcheckbox', { name: /^iPhone.*1206×2622$/ })).toBeChecked();
    await expect(page.getByRole('menuitemcheckbox', { name: /iPhone \(large display\).*1290×2796/ })).not.toBeChecked();
    await page.keyboard.press('Escape');
    await app.openExportDialog();

    await expect(page.locator('#gen-ios')).toBeDisabled();
    await expect(page.locator('#gen-ios-large')).toBeEnabled();
    await expect(fileCount(page)).toHaveText('1 PNG file');
    await expect(app.exportDialog.getByText('Upload 1206×2622 images to "iPhone with Dynamic Island (medium display)" in App Store Connect', { exact: true })).toBeVisible();
    await app.exportDialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(app.exportDialog).toBeHidden();

    await app.canvasSizeButton.click();
    await expect(app.canvasSizeDialog).toBeVisible();
    await app.canvasSizeDialog.locator('#size-ios-6-9').click();
    await app.canvasSizeDialog.getByRole('button', { name: 'Apply', exact: true }).click();
    await expect(app.canvasSizeDialog).toBeHidden();
    await page.getByTitle(/^Convert the project to another device format/).click();
    await expect(page.getByRole('menuitemcheckbox', { name: /iPhone \(large display\).*1290×2796/ })).toBeChecked();
    await expect(page.getByRole('menuitemcheckbox', { name: /^iPhone.*1206×2622$/ })).not.toBeChecked();
    await page.keyboard.press('Escape');
    await app.openExportDialog();

    await expect(page.locator('#gen-ios-large')).toBeDisabled();
    // 1290×2796 only fills an optional set, so the size App Store Connect
    // requires starts ticked: an older template's project still gets it.
    await expect(page.locator('#gen-ios')).toBeEnabled();
    await expect(page.locator('#gen-ios')).toBeChecked();
    await expect(fileCount(page)).toHaveText('2 PNG files');
    await expect(app.exportDialog.getByText('Upload 1290×2796 images to "iPhone with Dynamic Island (large display)" in App Store Connect', { exact: true })).toBeVisible();
  });

  test('an iPhone Duo canvas says App Store Connect cannot take its screenshots yet', async ({ app, page }) => {
    await app.startBlankProject();
    await app.canvasSizeButton.click();
    await expect(app.canvasSizeDialog).toBeVisible();
    await app.canvasSizeDialog.locator('#size-ios-duo-inner').click();
    await app.canvasSizeDialog.getByRole('button', { name: 'Apply', exact: true }).click();
    await expect(app.canvasSizeDialog).toBeHidden();
    await app.openExportDialog();

    // Apple lists the size, but no upload slot takes it yet: say that, and name no slot.
    await expect(app.exportDialog.getByText('App Store Connect takes no iPhone Duo screenshots yet', { exact: true })).toBeVisible();
    await expect(app.exportDialog.getByText(/^Upload \d+×\d+ images to /)).toHaveCount(0);
  });

  test('a Google Play foldable canvas says its screenshots go in Play Console', async ({ app, page }) => {
    await app.startBlankProject();
    await app.canvasSizeButton.click();
    await expect(app.canvasSizeDialog).toBeVisible();
    await app.canvasSizeDialog.locator('#size-play-fold-inner').click();
    await app.canvasSizeDialog.getByRole('button', { name: 'Apply', exact: true }).click();
    await expect(app.canvasSizeDialog).toBeHidden();
    await app.openExportDialog();

    // The upload from this app can't send it, so the line names Play Console and no App Store slot.
    await expect(app.exportDialog.getByText('Upload 2688×2016 images to Foldable screenshots in Play Console', { exact: true })).toBeVisible();
    await expect(app.exportDialog.getByText(/^Upload \d+×\d+ images to "/)).toHaveCount(0);
  });

  test('the file count follows the tick boxes, and an empty selection cannot be exported', async ({ app, page }) => {
    await app.startBlankProject();
    await app.openExportDialog();
    const exportButton = app.exportDialog.getByRole('button', { name: 'Export', exact: true });

    await page.locator('#gen-ipad-pro-13').click();
    await expect(fileCount(page)).toHaveText('2 PNG files');
    await expect(app.exportDialog.getByText('1 artboard, 2 sizes')).toBeVisible();

    // Dropping the as-is pass leaves the generated size on its own, which is a
    // legitimate export of one file, not an empty one.
    await page.locator('#export-as-is').click();
    await expect(fileCount(page)).toHaveText('1 PNG file');
    await expect(exportButton).toBeEnabled();

    await page.locator('#gen-ipad-pro-13').click();
    await expect(fileCount(page)).toHaveText('0 PNG files');
    await expect(app.exportDialog.getByText('Select the current sizes or an additional App Store size')).toBeVisible();
    await expect(exportButton).toBeDisabled();

    // Reopening is a fresh decision: the dialog resets rather than remembering
    // a selection the user backed out of.
    await app.exportDialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(app.exportDialog).toBeHidden();
    await app.openExportDialog();
    await expect(page.locator('#export-as-is')).toBeChecked();
    await expect(page.locator('#gen-ipad-pro-13')).not.toBeChecked();
    await expect(fileCount(page)).toHaveText('1 PNG file');
  });

  test('Cancel writes nothing and leaves the editor alone', async ({ app, page, tauri, isDesktop }) => {
    const downloads = collectDownloads(page);
    await app.startBlankProject();
    await app.openExportDialog();
    await app.exportDialog.getByRole('button', { name: 'Cancel', exact: true }).click();

    await expect(app.exportDialog).toBeHidden();
    await expect(progressDialog(page)).toBeHidden();
    expect(downloads).toHaveLength(0);
    expect(await tauri.files()).toEqual([]);
    if (isDesktop) expect(await tauri.callsTo('plugin:dialog|save')).toEqual([]);

    // The canvas is still live, so a cancelled export cannot have wedged it.
    await expect(app.artboards).toHaveCount(1);
    await app.openExportDialog();
    await expect(app.exportDialog).toBeVisible();
  });

  test('"Selected artboard only" scopes the run to the board on the canvas', async ({
    app,
    page,
    tauri,
    isDesktop,
  }) => {
    test.setTimeout(180_000);
    const downloads = collectDownloads(page);
    await app.startBlankProject();
    await app.openExportDialog();

    await page.locator('#export-current-artboard-only').click();
    await expect(page.locator('#export-current-artboard-only')).toBeChecked();
    await expect(app.exportDialog.getByText('Only "Blank Artboard" is exported')).toBeVisible();
    // One board in the project, so scoping changes the wording and nothing else.
    await expect(fileCount(page)).toHaveText('1 PNG file');

    await app.exportDialog.getByRole('button', { name: 'Export', exact: true }).click();
    expect(await exportedNames(isDesktop, tauri, downloads, 1)).toEqual([AS_IS_PNG]);
  });
});

test.describe('exporting to a file', () => {
  test('the generated iPhone large display PNG has its dimensions and preserves the project', async ({
    app,
    page,
    tauri,
    isDesktop,
  }) => {
    test.setTimeout(180_000);
    const downloads = collectDownloads(page);
    await app.startBlankProject();
    await app.ensurePaletteOpen();
    await app.addElementFrom('Basic', 'Rectangle', 'basic:rectangle');
    const before = await waitForProject(page, (project) =>
      JSON.stringify(project.projectData).includes('basic:rectangle')
    );
    await expect(app.canvasSizeButton).toHaveAttribute('title', /1206 × 2622/);

    if (isDesktop) {
      await page.evaluate(() => {
        const desktop = window as unknown as {
          __TAURI_INTERNALS__: {
            invoke(command: string, args?: unknown, options?: unknown): Promise<unknown>;
          };
          __E2E_PNG_HEADER__?: number[];
        };
        const invoke = desktop.__TAURI_INTERNALS__.invoke;
        desktop.__TAURI_INTERNALS__.invoke = (command, args, options) => {
          if (command === 'plugin:fs|write_file') {
            const bytes = args instanceof ArrayBuffer
              ? new Uint8Array(args)
              : ArrayBuffer.isView(args)
                ? new Uint8Array(args.buffer, args.byteOffset, args.byteLength)
                : Uint8Array.from(args as number[]);
            desktop.__E2E_PNG_HEADER__ = Array.from(bytes.subarray(0, 26));
          }
          return invoke(command, args, options);
        };
      });
    }

    await app.openExportDialog();
    await expect(page.locator('#gen-ios')).toHaveAccessibleName('iPhone with Dynamic Island (medium display): 1206×2622');
    await expect(app.exportDialog.getByText('Required for the medium display slot in App Store Connect', { exact: true })).toBeVisible();
    await expect(app.exportDialog.getByText('Upload 1206×2622 images to "iPhone with Dynamic Island (medium display)" in App Store Connect', { exact: true })).toBeVisible();
    await page.locator('#export-as-is').click();
    await page.locator('#gen-ios-large').click();
    await expect(fileCount(page)).toHaveText('1 PNG file');
    await app.exportDialog.getByRole('button', { name: 'Export', exact: true }).click();

    expect(await exportedNames(isDesktop, tauri, downloads, 1)).toEqual([IPHONE_LARGE_PNG]);
    const header = isDesktop
      ? pngHeader(Uint8Array.from(await page.evaluate(() =>
        (window as unknown as { __E2E_PNG_HEADER__: number[] }).__E2E_PNG_HEADER__
      )))
      : pngHeader(await downloads[0].path());
    expect(header).toEqual({
      signature: '89504e470d0a1a0a',
      width: 1290,
      height: 2796,
      colorType: 2,
    });

    await expect(progressDialog(page)).toBeHidden({ timeout: 120_000 });
    await expect(app.artboards).toHaveCount(1);
    await expect(app.elementsOn(0)).toHaveCount(1);
    await expectBoardSize(app.board(0), 1206, 2622);
    await expect(app.canvasSizeButton).toHaveAttribute('title', /1206 × 2622/);
    const after = (await readProjects(page)).find((project) => project.id === before.id);
    expect(after?.projectData).toEqual(before.projectData);
  });

  test('a plain export produces one PNG named for the board, its position and its canvas size', async ({
    app,
    page,
    tauri,
    isDesktop,
  }) => {
    test.setTimeout(180_000);
    const downloads = collectDownloads(page);
    await app.startBlankProject();
    await app.openExportDialog();

    // Armed before the click: the run is short, and the readout is the only
    // thing standing between the user and a frozen-looking editor.
    const progressSeen = progressDialog(page)
      .waitFor({ state: 'visible', timeout: 60_000 })
      .then(() => true)
      .catch(() => false);
    await app.exportDialog.getByRole('button', { name: 'Export', exact: true }).click();
    await expect(app.exportDialog).toBeHidden();
    expect(await progressSeen).toBe(true);

    expect(await exportedNames(isDesktop, tauri, downloads, 1)).toEqual([AS_IS_PNG]);

    if (isDesktop) {
      // WKWebView drops <a download>, so a desktop export that produced a
      // browser download would silently produce no file at all.
      expect(downloads).toHaveLength(0);
      const [file] = await tauri.files();
      expect(file.via).toBe('plugin:fs|write_file');
      expect(file.path).toBe(`/tmp/osg-e2e/${AS_IS_PNG}`);
      expect(file.bytes).toBeGreaterThan(1000);

      const [save] = await tauri.callsTo('plugin:dialog|save');
      const options = save.args.options as Record<string, unknown>;
      // The name the app suggests to the OS is the same one the browser build
      // downloads, which is what sanitizeFileName() exists to guarantee.
      expect(options.defaultPath).toBe(AS_IS_PNG);
      expect(options.title).toBe(`Save ${AS_IS_PNG.replace(/\.png$/, '')}`);
      expect(options.filters).toEqual([{ name: 'PNG file', extensions: ['png'] }]);
      // A single file goes through the save dialog, never the folder picker.
      expect(await tauri.callsTo('plugin:dialog|open')).toEqual([]);
    } else {
      const path = await downloads[0].path();
      expect(statSync(path).size).toBeGreaterThan(1000);
      // The file is the store-sized capture, not a picture of the shrunken
      // board the canvas shows at 0.3 scale.
      expect(pngHeader(path)).toEqual({
        signature: '89504e470d0a1a0a',
        width: 1206,
        height: 2622,
        colorType: 2,
      });
      expect(await tauri.files()).toEqual([]);
    }

    await expect(progressDialog(page)).toBeHidden();
    // `exact` because the toast viewport also renders a screen-reader
    // announcement that concatenates every toast's title and description.
    await expect(page.getByText('Artboard exported', { exact: true })).toBeVisible();
    await expect(
      page.getByText(
        isDesktop ? `Saved to /tmp/osg-e2e/${AS_IS_PNG}` : `"${AS_IS_PNG}" has been downloaded.`,
        { exact: true }
      )
    ).toBeVisible();
    // Nothing about an export may disturb the project it captured.
    await expect(app.artboards).toHaveCount(1);
    // An export is supposed to keep a version of the state it captured, and
    // on Chromium it does. That is NOT asserted here: on WebKit the write
    // fails (IndexedDB rejects the gzipped Blob) and saveVersion swallows it,
    // so the assertion would pass on one engine and fail on the other. See the
    // report that came with this file.
  });

  test('ticking an App Store size adds a second file at that size', async ({
    app,
    page,
    tauri,
    isDesktop,
  }) => {
    test.setTimeout(240_000);
    const downloads = collectDownloads(page);
    await app.startBlankProject();
    await app.openExportDialog();

    await page.locator('#gen-ipad-pro-13').click();
    await expect(fileCount(page)).toHaveText('2 PNG files');
    await app.exportDialog.getByRole('button', { name: 'Export', exact: true }).click();

    // The as-is capture first, then the converted iPad canvas: the generated
    // pass is a real second render at 2064x2752, not a relabelled copy.
    const names = await exportedNames(isDesktop, tauri, downloads, 2);
    expect(names).toEqual([AS_IS_PNG, IPAD_13_PNG]);

    if (isDesktop) {
      // A batch picks one destination up front instead of asking per file.
      const opens = await tauri.callsTo('plugin:dialog|open');
      expect(opens).toHaveLength(1);
      const openOptions = opens[0].args.options as Record<string, unknown>;
      expect(openOptions.directory).toBe(true);
      expect(openOptions.recursive).toBe(true);
      expect(await tauri.callsTo('plugin:dialog|save')).toEqual([]);
      expect((await tauri.files()).map((file) => file.path)).toEqual([
        `/tmp/osg-e2e/${AS_IS_PNG}`,
        `/tmp/osg-e2e/${IPAD_13_PNG}`,
      ]);
      expect(downloads).toHaveLength(0);
    }

    await expect(progressDialog(page)).toBeHidden();
    await expect(page.getByText('Export complete', { exact: true })).toBeVisible();
    await expect(
      page.getByText(
        isDesktop ? '2 of 2 images saved to /tmp/osg-e2e' : '2 of 2 images downloaded',
        { exact: true }
      )
    ).toBeVisible();
    // The generated format converts a temporary canvas list, so the project
    // itself must come back exactly as it was.
    await expect(app.artboards).toHaveCount(1);
    await expect(app.canvasSizeButton).toHaveAttribute('title', /1206 × 2622/);
  });
});

/** A face that ships with the repo, served in place of Google's (the suite runs offline). */
const NOTO_SANS_FILE = path.resolve('node_modules/next/dist/compiled/@vercel/og/noto-sans-v27-latin-regular.ttf');

/**
 * The built-in families' stylesheet kept from the page until `release`, the way
 * a slow connection keeps it. It declares `family` alone, as Noto Sans drawn at
 * 140%, so a line set in it is far wider than the same line in the fallback and
 * breaks somewhere else. The font file itself is answered at once.
 */
async function holdFontsStylesheet(context: BrowserContext, family: string): Promise<{ release: () => void }> {
  let release!: () => void;
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  const cors = { 'access-control-allow-origin': '*' };
  const file = readFileSync(NOTO_SANS_FILE);
  await context.route('https://fonts.gstatic.com/**', (route) =>
    route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'font/ttf' }, body: file })
  );
  await context.route('https://fonts.googleapis.com/**', async (route) => {
    await released;
    await route.fulfill({
      status: 200,
      headers: { ...cors, 'content-type': 'text/css' },
      body: `@font-face { font-family: '${family}'; font-style: normal; font-weight: 700; size-adjust: 140%; src: url(https://fonts.gstatic.com/e2e/late-sheet.ttf) format('truetype'); }`,
    });
  });
  return { release };
}

/**
 * A stored project with one headline set in `fontFamily`, opened in the
 * editor. `count` artboards of it, the first one named and laid out as ever,
 * and every one after the first also showing `picture` when it is given, or
 * the ones `pictureOn` lists by index. A list of families sets artboard i's
 * headline in the i-th.
 */
async function openHeadlineProject(
  app: Editor,
  page: Page,
  fontFamily: string | string[],
  count = 1,
  picture?: string,
  pictureOn?: number[]
): Promise<void> {
  await expect(app.startDialog).toBeVisible();
  await expect
    .poll(
      () =>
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
        ),
      { timeout: 30_000 }
    )
    .toBe(true);
  await put(page, 'projects', {
    id: 'export_late_fonts',
    name: 'Late Fonts',
    timestamp: new Date('2026-11-25T10:00:00.000Z'),
    projectData: Array.from({ length: count }, (_, index) => {
      const more = index === 0 ? '' : `_${index + 1}`;
      return {
        id: `export_late_fonts_board${more}`,
        name: index === 0 ? 'Headline' : `Headline ${index + 1}`,
        size: { width: 1206, height: 2622 },
        backgroundColor: '#14213D',
        zoom: 1,
        position: { x: 50 + index * 1306, y: 50 },
        elements: [
          {
            id: `export_late_fonts_headline${more}`,
            type: 'text',
            name: 'Headline',
            position: { x: 103, y: 300 },
            size: { width: 1000, height: 1700 },
            rotation: 0,
            scale: 1,
            content: 'Calm mornings for the whole family',
            fontSize: 48,
            color: '#FFFFFF',
            fontFamily: Array.isArray(fontFamily) ? fontFamily[index] : fontFamily,
            fontWeight: '700',
            textAlign: 'center',
            lineHeight: 1.2,
          },
          ...(picture && (pictureOn ? pictureOn.includes(index) : index > 0)
            ? [
                {
                  id: `export_late_fonts_picture${more}`,
                  type: 'image',
                  name: 'Picture',
                  imageSrc: picture,
                  position: { x: 303, y: 2100 },
                  size: { width: 600, height: 400 },
                  rotation: 0,
                  scale: 1,
                },
              ]
            : []),
        ],
      };
    }),
  });
  await app.goto('/?projectId=export_late_fonts');
  await expect(app.artboards).toHaveCount(count, { timeout: 45_000 });
  await expect(app.board(0).locator('[data-element-id="export_late_fonts_headline"]')).toBeVisible({ timeout: 45_000 });
}

/**
 * The built-in families' stylesheet answered at once, and the font file it
 * names kept back until `release`: the page knows the face and starts loading
 * it, and the load does not finish. A connection that stalls, not one that
 * fails. Declared the way holdFontsStylesheet declares it.
 */
async function holdFontFile(context: BrowserContext, family: string): Promise<{ release: () => void }> {
  let release!: () => void;
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  const cors = { 'access-control-allow-origin': '*' };
  const file = readFileSync(NOTO_SANS_FILE);
  await context.route('https://fonts.gstatic.com/**', async (route) => {
    await released;
    // A request the app gave up on is gone by now, and has nothing to answer.
    await route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'font/ttf' }, body: file }).catch(() => undefined);
  });
  await context.route('https://fonts.googleapis.com/**', (route) =>
    route.fulfill({
      status: 200,
      headers: { ...cors, 'content-type': 'text/css' },
      body: `@font-face { font-family: '${family}'; font-style: normal; font-weight: 700; size-adjust: 140%; src: url(https://fonts.gstatic.com/e2e/stalled-file.ttf) format('truetype'); }`,
    })
  );
  return { release };
}

/**
 * The built-in families' stylesheet failing outright until `restore`, the way
 * it does for someone who opened the app offline: the inlined copy and the
 * <link> fallback both fail. Once restored it declares `family` the way
 * holdFontsStylesheet does, with its file answered at once.
 */
async function failFontsStylesheet(context: BrowserContext, family: string): Promise<{ restore: () => void; requests: () => number }> {
  let failing = true;
  let requests = 0;
  const cors = { 'access-control-allow-origin': '*' };
  const file = readFileSync(NOTO_SANS_FILE);
  await context.route('https://fonts.gstatic.com/**', (route) =>
    route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'font/ttf' }, body: file })
  );
  await context.route('https://fonts.googleapis.com/**', (route) => {
    requests += 1;
    if (failing) return route.abort('internetdisconnected');
    return route.fulfill({
      status: 200,
      headers: { ...cors, 'content-type': 'text/css' },
      body: `@font-face { font-family: '${family}'; font-style: normal; font-weight: 700; size-adjust: 140%; src: url(https://fonts.gstatic.com/e2e/back-online.ttf) format('truetype'); }`,
    });
  });
  return {
    restore: () => {
      failing = false;
    },
    requests: () => requests,
  };
}

/** What the tests below ask of the Late Fonts project: its headline's lines, and its exports. */
function lateFontsProject(app: Editor, page: Page, tauri: TauriHarness, isDesktop: boolean, downloads: Download[]) {
  const headline = app.board(0).locator('[data-element-id="export_late_fonts_headline"] [data-text-body]');
  return {
    /** How many lines the headline is drawn on, from its own line boxes. */
    lines: () =>
      headline.evaluate((node) => {
        const range = document.createRange();
        range.selectNodeContents(node);
        return new Set([...range.getClientRects()].filter((box) => box.width > 0.5).map((box) => Math.round(box.top))).size;
      }),
    /** What the page knows of the face: nothing yet, loading it, or holding it. */
    face: () =>
      page.evaluate(() => {
        const found = [...document.fonts].filter((entry) => entry.family.replace(/["']/g, '') === 'Outfit');
        return found.length === 0 ? 'unknown' : found.some((entry) => entry.status === 'loaded') ? 'loaded' : found[0].status;
      }),
    /** How many files the export has written so far. */
    written: async () => (isDesktop ? (await tauri.files()).length : downloads.length),
    exported: async (index: number): Promise<Buffer> => {
      const names = await exportedNames(isDesktop, tauri, downloads, index + 1);
      expect(names[index]).toBe('01_Headline_iPhone-6_3-Portrait_1206x2622.png');
      if (isDesktop) return Buffer.from((await tauri.lastPng())!.base64, 'base64');
      return readFileSync(await downloads[index].path());
    },
    runExport: async () => {
      await app.openExportDialog();
      await app.exportDialog.getByRole('button', { name: 'Export', exact: true }).click();
      await expect(app.exportDialog).toBeHidden();
    },
  };
}

test.describe('exporting before the fonts have arrived', () => {
  test('an export started before the fonts stylesheet lands is drawn in the faces it declares', async ({
    app,
    page,
    context,
    tauri,
    isDesktop,
  }) => {
    test.setTimeout(180_000);
    const sheet = await holdFontsStylesheet(context, 'Outfit');
    const downloads = collectDownloads(page);
    await openHeadlineProject(app, page, 'Outfit');

    const { lines, face, exported, runExport } = lateFontsProject(app, page, tauri, isDesktop, downloads);
    const declared = async () => (await face()) !== 'unknown';

    // The page has no rule for the face yet, so it is drawing the fallback and
    // nothing is loading. This is the moment an export used to go ahead in.
    expect(await declared()).toBe(false);
    const fallbackLines = await lines();

    await runExport();
    // The export is under way. Only now does the stylesheet land.
    await page.waitForTimeout(1500);
    sheet.release();
    const early = await exported(0);
    await expect(progressDialog(page)).toBeHidden({ timeout: 60_000 });

    // The face is on the page now, and it breaks the headline differently.
    await expect.poll(declared, { timeout: 15_000 }).toBe(true);
    await expect.poll(lines, { timeout: 15_000 }).toBeGreaterThan(fallbackLines);

    // The same board exported with everything in place is the same picture.
    await runExport();
    const settled = await exported(1);
    expect(pngHeader(early)).toEqual({ signature: '89504e470d0a1a0a', width: 1206, height: 2622, colorType: 2 });
    expect(early.equals(settled), 'the early export is the picture the settled export is').toBe(true);
  });

  test('a font file that never comes holds the export up once, for ten seconds, and the export says so', async ({
    app,
    page,
    context,
    tauri,
    isDesktop,
  }) => {
    test.setTimeout(240_000);
    const file = await holdFontFile(context, 'Outfit');
    const downloads = collectDownloads(page);
    await openHeadlineProject(app, page, 'Outfit');
    const { lines, face, written, exported, runExport } = lateFontsProject(app, page, tauri, isDesktop, downloads);

    // The page has the rule and has asked for the file, which is not coming.
    // `document.fonts.ready` is unsettled for as long as that lasts.
    await expect.poll(face, { timeout: 30_000 }).toBe('loading');
    const fallbackLines = await lines();

    // The export waits its ten seconds for the face, then goes ahead in the
    // fallback the canvas is showing. It used to wait for as long as the file took.
    let started = Date.now();
    await runExport();
    await expect.poll(written, { timeout: 30_000 }).toBeGreaterThanOrEqual(1);
    const first = Date.now() - started;
    expect(first, 'the wait for the face').toBeGreaterThan(8_000);
    const stalled = await exported(0);
    expect(await face()).toBe('loading');
    await expect(page.getByText('Outfit did not load', { exact: true })).toBeVisible();
    await expect(progressDialog(page)).toBeHidden({ timeout: 30_000 });

    // Nothing has changed, so the next export does not wait all over again.
    started = Date.now();
    await runExport();
    await expect.poll(written, { timeout: 30_000 }).toBeGreaterThanOrEqual(2);
    expect(Date.now() - started, 'the second export').toBeLessThan(Math.min(first - 3_000, 9_000));
    expect((await exported(1)).equals(stalled), 'the same fallback picture').toBe(true);
    await expect(progressDialog(page)).toBeHidden({ timeout: 30_000 });

    // The file arrives. The headline breaks differently in it, and the exports
    // from here on are drawn in it: nothing remembers the face as missing.
    file.release();
    await expect.poll(face, { timeout: 30_000 }).toBe('loaded');
    await expect.poll(lines, { timeout: 15_000 }).toBeGreaterThan(fallbackLines);
    await runExport();
    const arrived = await exported(2);
    await expect(progressDialog(page)).toBeHidden({ timeout: 30_000 });
    await runExport();
    const settled = await exported(3);
    expect(arrived.equals(stalled), 'the face is in the picture now').toBe(false);
    expect(arrived.equals(settled), 'and stays in it').toBe(true);
  });

  test('an export without the fonts stylesheet says so, and the next one asks for it again', async ({
    app,
    page,
    context,
    tauri,
    isDesktop,
  }) => {
    test.setTimeout(180_000);
    const sheet = await failFontsStylesheet(context, 'Outfit');
    const downloads = collectDownloads(page);
    await openHeadlineProject(app, page, 'Outfit');
    const { lines, face, exported, runExport } = lateFontsProject(app, page, tauri, isDesktop, downloads);

    // The app asked for the stylesheet and got nothing, so the page has no rule
    // for the face and draws the headline in the fallback.
    await expect.poll(sheet.requests, { timeout: 30_000 }).toBeGreaterThanOrEqual(2);
    expect(await face()).toBe('unknown');
    const fallbackLines = await lines();

    // Nothing fails along the way, so this export used to say "Artboard Exported".
    await runExport();
    const offline = await exported(0);
    await expect(page.getByText('Outfit did not load', { exact: true })).toBeVisible();
    await expect(progressDialog(page)).toBeHidden({ timeout: 30_000 });

    // The connection is back. The next export asks for the stylesheet before
    // it captures, and the picture is in the face, with no reload.
    sheet.restore();
    await runExport();
    const online = await exported(1);
    await expect(progressDialog(page)).toBeHidden({ timeout: 30_000 });
    await expect(page.getByText('Artboard exported', { exact: true })).toBeVisible();
    expect(await face()).toBe('loaded');
    await expect.poll(lines, { timeout: 15_000 }).toBeGreaterThan(fallbackLines);
    expect(online.equals(offline), 'the face is in the picture now').toBe(false);
  });

  test('an export stopped part way still says which font its files went without', async ({
    app,
    page,
    context,
    tauri,
    isDesktop,
  }) => {
    test.setTimeout(180_000);
    const sheet = await failFontsStylesheet(context, 'Outfit');
    // The second artboard's template picture never arrives, so once the first
    // file is out the export waits for it (templatePictures.ts), and Cancel
    // lands there.
    await context.route('**/data/projects/e2e-held-picture.png', () => undefined);
    const downloads = collectDownloads(page);
    await openHeadlineProject(app, page, 'Outfit', 2, '/data/projects/e2e-held-picture.png');
    await expect.poll(sheet.requests, { timeout: 30_000 }).toBeGreaterThanOrEqual(2);

    await app.openExportDialog();
    await app.exportDialog.getByRole('button', { name: 'Export', exact: true }).click();
    const written = async () => (isDesktop ? (await tauri.files()).length : downloads.length);
    await expect.poll(written, { timeout: 60_000 }).toBe(1);
    await progressDialog(page).getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(progressDialog(page)).toBeHidden({ timeout: 60_000 });
    expect(await written()).toBe(1);

    // A stopped run said "Export Stopped" and nothing about the font its file
    // was drawn without. Then it named the font and not the stop.
    await expect(page.getByText('Export stopped', { exact: true })).toBeVisible();
    await expect(
      page.getByText(
        `1 of 2 images ${isDesktop ? 'saved to /tmp/osg-e2e' : 'downloaded'}, with the text in a different font. ` +
          'Outfit did not load. Check your connection, then export again.',
        { exact: true }
      )
    ).toBeVisible();
  });

  test('a font that one file of the run went without is put on that file alone', async ({
    app,
    page,
    context,
    tauri,
    isDesktop,
  }) => {
    test.setTimeout(180_000);
    const sheet = await failFontsStylesheet(context, 'Outfit');
    const downloads = collectDownloads(page);
    // The second headline is in a system font, which no stylesheet brings.
    await openHeadlineProject(app, page, ['Outfit', 'Arial'], 2);
    await expect.poll(sheet.requests, { timeout: 30_000 }).toBeGreaterThanOrEqual(2);

    await app.openExportDialog();
    await app.exportDialog.getByRole('button', { name: 'Export', exact: true }).click();
    // On the desktop the progress dialog opens only once the folder is picked,
    // so it can still be hidden because the run has not begun: wait for the files.
    expect(await exportedNames(isDesktop, tauri, downloads, 2)).toHaveLength(2);
    await expect(progressDialog(page)).toBeHidden({ timeout: 60_000 });

    // The warning was put on both files, the one in Arial too.
    await expect(page.getByText('Outfit did not load', { exact: true })).toBeVisible();
    await expect(
      page.getByText(
        `2 of 2 images ${isDesktop ? 'saved to /tmp/osg-e2e' : 'downloaded'}. ` +
          '"01_Headline_iPhone-6_3-Portrait_1206x2622.png" has its text in a different font. Check your connection, then export again.',
        { exact: true }
      )
    ).toBeVisible();
  });
});

test.describe('an artboard the export goes past', () => {
  test('is named once the run is over, and the run is not called complete or offered for sharing', async ({
    app,
    page,
    context,
    tauri,
    isDesktop,
  }) => {
    test.setTimeout(180_000);
    // The second of three artboards has a template picture that never loads,
    // so the export goes past it and writes the other two.
    await context.route('**/data/projects/e2e-missing-picture.png*', (route) => route.abort('internetdisconnected'));
    const downloads = collectDownloads(page);
    await openHeadlineProject(app, page, 'Arial', 3, '/data/projects/e2e-missing-picture.png', [1]);

    await app.openExportDialog();
    await app.exportDialog.getByRole('button', { name: 'Export', exact: true }).click();
    await expect(progressDialog(page)).toBeHidden({ timeout: 120_000 });
    const names = await exportedNames(isDesktop, tauri, downloads, 2);
    expect(names.sort()).toEqual([
      '01_Headline_iPhone-6_3-Portrait_1206x2622.png',
      '03_Headline_3_iPhone-6_3-Portrait_1206x2622.png',
    ]);

    // The toast that said so was replaced by "Export complete", "2 of 3 images
    // downloaded" and a Share button.
    await expect(page.getByText('"Headline 2" wasn\'t exported', { exact: true })).toBeVisible();
    await expect(
      page.getByText(
        `2 of 3 images ${isDesktop ? 'saved to /tmp/osg-e2e' : 'downloaded'}. ` +
          'Some pictures in "Headline 2" did not load. Check your connection, then export again.',
        { exact: true }
      )
    ).toBeVisible();
    await expect(page.getByText('Export complete', { exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Share', exact: true })).toHaveCount(0);
  });
});

test.describe('the desktop dialogs cancelling', () => {
  // savePath null is the user pressing Cancel in the native save sheet,
  // openPath null the same in the folder picker.
  test.use({ tauriConfig: { savePath: null, openPath: null } });

  test('cancelling the save sheet writes nothing and does not wedge the editor', async ({
    app,
    page,
    tauri,
    isDesktop,
  }) => {
    test.skip(!isDesktop, 'the web build has no native save dialog to cancel');
    test.setTimeout(180_000);
    const downloads = collectDownloads(page);
    await app.startBlankProject();
    await app.openExportDialog();
    await app.exportDialog.getByRole('button', { name: 'Export', exact: true }).click();

    // The board is still rendered and offered to the OS, and only the write is
    // skipped, so the sheet has to have been reached before nothing happened.
    await tauri.waitForCall('plugin:dialog|save', 120_000);
    await expect(progressDialog(page)).toBeHidden({ timeout: 120_000 });
    expect(await tauri.files()).toEqual([]);
    expect(downloads).toHaveLength(0);

    await expect(app.artboards).toHaveCount(1);
    await app.openExportDialog();
    await expect(app.exportDialog).toBeVisible();
  });

  test('cancelling the folder picker abandons the batch before anything is rendered', async ({
    app,
    page,
    tauri,
    isDesktop,
  }) => {
    test.skip(!isDesktop, 'the web build downloads each file instead of picking a folder');
    test.setTimeout(180_000);
    const downloads = collectDownloads(page);
    await app.startBlankProject();
    await app.openExportDialog();
    await page.locator('#gen-ipad-pro-13').click();
    await expect(fileCount(page)).toHaveText('2 PNG files');
    await app.exportDialog.getByRole('button', { name: 'Export', exact: true }).click();

    await tauri.waitForCall('plugin:dialog|open', 60_000);
    await expect(app.exportDialog).toBeHidden();
    // The picker is asked before the first capture, so a cancel costs nothing:
    // no progress readout, no save sheet, no files.
    await expect(progressDialog(page)).toBeHidden();
    expect(await tauri.callsTo('plugin:dialog|save')).toEqual([]);
    expect(await tauri.files()).toEqual([]);
    expect(downloads).toHaveLength(0);

    await expect(app.artboards).toHaveCount(1);
    await app.openExportDialog();
    await expect(app.exportDialog).toBeVisible();
  });
});

test.describe('uploading to a store instead', () => {
  test('the export dialog hands off to the publish dialog, which owns up to where it can run', async ({
    app,
    page,
    isDesktop,
  }) => {
    await app.startBlankProject();
    await app.openExportDialog();
    const upload = app.exportDialog.getByRole('button', { name: 'Upload to the store instead' });
    await expect(upload).toBeVisible();
    await upload.click();

    await expect(app.exportDialog).toBeHidden();
    const publish = page.getByRole('dialog').filter({ hasText: 'Upload to the store' });
    await expect(publish).toBeVisible();
    await expect(publish.getByRole('button', { name: 'App Store Connect' })).toBeVisible();
    await expect(publish.getByRole('button', { name: 'Google Play' })).toBeVisible();

    if (isDesktop) {
      // Uploading is a desktop capability, so the desktop build gets on with
      // asking for credentials.
      await expect(publish.getByText('Store uploads need the desktop app')).toBeHidden();
      await expect(page.locator('#asc-issuer')).toBeVisible();
    } else {
      // Apple and Google block browser tabs, so the web build explains itself
      // rather than offering an upload that cannot work.
      await expect(publish.getByText('Store uploads need the desktop app')).toBeVisible();
      await expect(publish.getByRole('button', { name: /Get the desktop app/ })).toBeVisible();
      await expect(page.locator('#asc-issuer')).toHaveCount(0);
    }
  });
});

test.describe('replacing what App Store Connect holds', () => {
  test.skip(({ isDesktop }) => !isDesktop, 'App Store Connect is reached through the desktop shell only');
  const ASC = 'https://api\\.appstoreconnect\\.apple\\.com';
  test.use({
    tauriConfig: {
      http: [
        ...TEST_ACCOUNT_RULES,
        {
          match: `^GET ${ASC}/v1/apps/${TEST_APP.id}/appStoreVersions`,
          body: JSON.stringify({
            data: [{ id: 'version-25', type: 'appStoreVersions', attributes: { versionString: '2.5', appStoreState: 'PREPARE_FOR_SUBMISSION', platform: 'IOS' } }],
            links: {},
          }),
        },
        {
          match: `^GET ${ASC}/v1/appStoreVersions/version-25/appStoreVersionLocalizations`,
          body: JSON.stringify({
            data: [
              { id: 'loc-en', type: 'appStoreVersionLocalizations', attributes: { locale: 'en-US' } },
              { id: 'loc-de', type: 'appStoreVersionLocalizations', attributes: { locale: 'de-DE' } },
            ],
            links: {},
          }),
        },
      ],
    },
  });

  test('a recording that could not be encoded stops the run before anything is sent', async ({ app, page }) => {
    await page.addInitScript((key) => {
      localStorage.setItem(
        'open-screenshot-generator.store-credentials',
        JSON.stringify({ appstore: { issuerId: '69a6de70-0000-47e3-e053-5b8c7c11a4d1', keyId: 'ABCD123456', privateKey: key } })
      );
    }, TEST_KEY);
    await app.waitForStartDialogReady();
    // A screenshot that goes up, and a recording this device doesn't hold,
    // which the encoder can't read.
    const size = { width: 1206, height: 2622 };
    const plain = { position: { x: 50, y: 50 }, zoom: 1, backgroundType: 'solid', backgroundColor: '#225533', size };
    const shot = { ...plain, id: 'shot', name: 'Shot', elements: [] };
    const clip = {
      ...plain,
      id: 'clip',
      name: 'Clip',
      previewDurationSeconds: 20,
      elements: [{ id: 'footage', name: 'Footage', type: 'video', mediaId: 'not-here', durationSeconds: 20, size, position: { x: 0, y: 0 }, rotation: 0, scale: 1 }],
    };
    await put(page, 'projects', { id: 'replace-lost', name: 'Replace lost', timestamp: new Date(Date.UTC(2026, 11, 14, 9)), projectData: [shot, clip] });
    await app.goto('/?projectId=replace-lost');
    await expect(app.artboards).toHaveCount(2);

    await app.chooseFromMenu(app.saveButton, /To App Store Connect or Google Play/i);
    const publish = page.getByRole('dialog').filter({ hasText: 'What gets uploaded' });
    await expect(publish).toBeVisible();
    await expect(publish.getByText(/measuring/i)).toHaveCount(0);
    await publish.getByText('Replace what is already there', { exact: true }).click();
    const upload = publish.getByRole('button', { name: /^Upload \d+$/ });
    await expect(upload).toBeEnabled({ timeout: 15_000 });
    await upload.click();

    await expect(publish).toContainText('"Clip" could not be encoded');
    await expect(publish).toContainText('With Replace on, every artboard has to go up, since the old files are deleted first. Try again or turn off Replace. Nothing in App Store Connect was changed.');
    const sent = await page.evaluate(() =>
      (window as unknown as { __E2E_TAURI__: { httpRequests: Array<{ method: string; url: string }> } }).__E2E_TAURI__.httpRequests.map(
        (request) => `${request.method} ${request.url}`
      )
    );
    expect(sent.filter((line) => !line.startsWith('GET '))).toEqual([]);
    expect(sent.filter((line) => /appScreenshotSets|appPreviewSets|appScreenshots|appPreviews/.test(line))).toEqual([]);
  });
});
