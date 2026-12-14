import { test, expect } from '../fixtures/test';
import { promises as fs } from 'node:fs';
import { put, readAll, waitForProject } from '../fixtures/db';
import type { Locator, Page, Route } from '@playwright/test';
import type { Editor } from '../helpers/editor';

/**
 * The preview surfaces.
 *
 * AGENTS.md rule 2 is the reason this file exists: an element is rendered in
 * TWO places, Artboard.tsx on the canvas and StaticArtboard (shared by the
 * preview dialog, the language proof sheet and the store listing mockup).
 * Miss one and the element is simply absent from everything the user checks
 * their work in, while the canvas still looks right. So every assertion here
 * is "the thing on the canvas is also in the preview", never "the dialog
 * opened".
 *
 * Both copies are in the document at once, and StaticArtboard deliberately
 * does NOT carry `data-element-id` (that belongs to DraggableElement on the
 * canvas). Every locator below is therefore rooted at either the board or the
 * dialog, and the counts are asserted on both sides so a locator that
 * accidentally spanned the two would fail rather than pass twice over.
 */

/** Text boxes, in whichever render site `root` is. */
const textBodies = (root: Locator): Locator => root.locator('[data-text-body="true"]');

/** ShapeElement paints its fill on the innermost box, in both render sites. */
const shapeFills = (root: Locator): Locator => root.locator('div.bg-transparent > div');

/** The StaticArtboard surfaces inside the preview: the stage, and each thumb. */
const previewSurfaces = (dialog: Locator): Locator => dialog.locator('[data-artboard-surface]');

/**
 * One wrapper div per element, in board pixels. StaticArtboard emits the
 * wrapper unconditionally and only the INNER renderer is behind a type switch,
 * so an element type that was never added to StaticArtboard shows up as an
 * empty wrapper rather than a missing one. That is the exact shape of a rule 2
 * regression, which is why this counts childless wrappers instead of wrappers.
 */
async function unrenderedElements(surface: Locator): Promise<number> {
  return surface
    .locator('> div')
    .evaluateAll((nodes) => nodes.filter((node) => node.children.length === 0).length);
}

/** The inline box a render site put an element at, in artboard pixels. */
function inlineBox(node: Locator): Promise<string[]> {
  return node.evaluate((el) => {
    const s = (el as HTMLElement).style;
    return [s.left, s.top, s.width, s.height];
  });
}

/** A blank project with the palette open, which is where every test starts. */
async function blankWithPalette(app: Editor): Promise<void> {
  await app.startBlankProject();
  await app.ensurePaletteOpen();
}

/**
 * Give the selected text element distinctive copy.
 *
 * PropertiesPanel holds a text-content edit in local state and commits it to
 * the artboard on BLUR, not on change (handleTextContentBlur), so a fill on
 * its own leaves the box saying one thing and the board saying another. The
 * explicit blur is the commit, and is what a user typing and clicking away
 * does. Waiting for the seeded value first stops the fill racing the effect
 * that loads the newly selected element into the panel.
 */
async function setTextContent(app: Editor, value: string): Promise<void> {
  await expect(app.textContentInput).not.toHaveValue('');
  await app.textContentInput.fill(value);
  await app.textContentInput.blur();
  await expect(textBodies(app.board(0)).first()).toHaveText(value);
}

/** A plain screenshot artboard with one headline, as a stored project holds it. */
function headlineBoard(id: string, headline: string, size = { width: 1206, height: 2622 }) {
  return {
    id,
    name: headline,
    size,
    position: { x: 50, y: 50 },
    zoom: 1,
    backgroundType: 'solid',
    backgroundColor: '#404469',
    elements: [
      {
        id: `text-${id}`,
        type: 'text',
        name: 'Headline',
        position: { x: 53, y: 620 },
        size: { width: 1100, height: 260 },
        rotation: 0,
        scale: 1,
        content: headline,
        fontSize: 48,
        color: '#ffffff',
        fontFamily: 'Arial',
        fontWeight: '700',
        textAlign: 'center',
        lineHeight: 1.15,
      } as Record<string, unknown>,
    ],
  } as Record<string, unknown> & { elements: Record<string, unknown>[] };
}

/** An artboard filled by a screen recording, which the upload sends as an app preview. */
function recordingBoard(id: string, name: string, size = { width: 1206, height: 2622 }) {
  const board = headlineBoard(id, name, size);
  board.backgroundColor = '#225533';
  board.previewDurationSeconds = 20;
  board.elements = [
    {
      id: `rec-${id}`,
      type: 'video',
      name: 'Recording',
      position: { x: 0, y: 0 },
      size,
      rotation: 0,
      scale: 1,
      mediaId: `clip-${id}`,
      durationSeconds: 20,
    },
  ];
  return board;
}

/** A one-word caption across part of a board. */
function caption(id: string, word: string, x: number, width: number) {
  return {
    id,
    type: 'text',
    name: word,
    position: { x, y: 1300 },
    size: { width, height: 160 },
    rotation: 0,
    scale: 1,
    content: word,
    fontSize: 24,
    color: '#ffffff',
    fontFamily: 'Arial',
    fontWeight: '700',
    textAlign: 'center',
    lineHeight: 1.15,
  };
}

/** Store projects straight in the database, as if they were made earlier. */
async function seedProjects(
  app: Editor,
  page: Page,
  projects: Array<{ id: string; name: string; boards: unknown[] }>
): Promise<void> {
  // The start dialog is up once the app has opened its database.
  await app.waitForStartDialogReady();
  for (const [i, project] of projects.entries()) {
    await put(page, 'projects', {
      id: project.id,
      name: project.name,
      timestamp: new Date(Date.UTC(2026, 11, 13, 9, i)),
      projectData: project.boards,
    });
  }
}

/** Open a stored project and its store listing. */
async function openListing(app: Editor, id: string, boards: number): Promise<Locator> {
  await app.goto(`/?projectId=${id}`);
  await expect(app.artboards).toHaveCount(boards, { timeout: 45_000 });
  await app.chooseFromMenu(app.previewButton, /Store listing/i);
  const dialog = app.previewDialog;
  await expect(dialog.locator('[data-device]')).toBeVisible();
  return dialog;
}

test.describe('full screen preview', () => {
  test('renders the same text the canvas does, at the same size', async ({ app, page }) => {
    const marker = 'PREVIEW PARITY 8213';
    await blankWithPalette(app);
    await app.addElementFrom('Basic', 'Text', 'basic:text');
    await setTextContent(app, marker);

    // Rule 3: text renders at fontSize / 0.3 and ignores element.scale. The
    // preview has to agree, or what the user proofs is not what exports.
    const canvasFontSize = await textBodies(app.board(0)).first().evaluate(
      (el) => getComputedStyle(el).fontSize
    );
    expect(canvasFontSize).not.toBe('16px');

    await app.openPreview();
    const dialog = app.previewDialog;

    // The stage and the single filmstrip thumb are both StaticArtboards, so a
    // one-board project paints the text twice INSIDE the dialog and once on
    // the canvas behind it. Asserting both numbers is what proves the two
    // locators are really scoped to different roots.
    await expect(previewSurfaces(dialog)).toHaveCount(2);
    await expect(textBodies(dialog)).toHaveCount(2);
    await expect(textBodies(app.board(0))).toHaveCount(1);
    await expect(textBodies(dialog).first()).toHaveText(marker);
    await expect(textBodies(dialog).last()).toHaveText(marker);
    await expect(textBodies(dialog).first()).toHaveCSS('font-size', canvasFontSize);

    // The header names the board the editor had selected, at export size.
    await expect(dialog.getByText('Blank Artboard', { exact: true })).toBeVisible();
    await expect(dialog.getByText('1206 × 2622px')).toBeVisible();
    await expect(dialog.getByText('1 / 1')).toBeVisible();
    expect(await page.locator('[role="dialog"] [data-element-id]').count()).toBe(0);
  });

  test('renders a shape at the same fill and the same box as the canvas', async ({ app }) => {
    await blankWithPalette(app);
    await app.addElementFrom('Basic', 'Rectangle', 'basic:rectangle');
    await expect(shapeFills(app.board(0))).toHaveCount(1);

    const canvasFill = await shapeFills(app.board(0)).first().evaluate(
      (el) => getComputedStyle(el).backgroundColor
    );
    // A shape that lost its renderer would read as fully transparent here, so
    // the comparison below would pass against nothing without this.
    expect(canvasFill).not.toBe('rgba(0, 0, 0, 0)');
    const canvasBox = await inlineBox(app.elementsOn(0).first());

    await app.openPreview();
    const dialog = app.previewDialog;

    await expect(shapeFills(dialog)).toHaveCount(2);
    await expect(shapeFills(app.board(0))).toHaveCount(1);
    await expect(shapeFills(dialog).first()).toHaveCSS('background-color', canvasFill);

    // StaticArtboard positions in artboard pixels and scales the whole surface
    // with a transform, exactly as the canvas does. Same numbers, or the
    // preview is lying about the layout.
    const stage = previewSurfaces(dialog).first();
    expect(await inlineBox(stage.locator('> div').first())).toEqual(canvasBox);
    expect(await unrenderedElements(stage)).toBe(0);
  });

  test('renders every element type on the board, not just the ones it knows', async ({ app, page }) => {
    // Three different renderer branches in one board: text, shape and gesture.
    // Dropping any one of them from StaticArtboard leaves its wrapper empty.
    await blankWithPalette(app);
    await app.addElementFrom('Basic', 'Text', 'basic:text');
    await app.addElement('Circle', 'basic:circle');
    await page.getByRole('button', { name: 'Back', exact: true }).click();
    await app.addElementFrom('App Preview', 'Tap', 'preview:tap');
    await expect(app.elementsOn(0)).toHaveCount(3);

    await app.openPreview();
    const stage = previewSurfaces(app.previewDialog).first();
    await expect(stage.locator('> div')).toHaveCount(3);
    expect(await unrenderedElements(stage)).toBe(0);
  });

  test('closes from its own button and from Escape, leaving the editor alive', async ({ app, page }) => {
    await blankWithPalette(app);
    await app.addElementFrom('Basic', 'Text', 'basic:text');

    await app.openPreview();
    await app.previewDialog.getByTitle('Close preview (Esc)').click();
    await expect(app.previewDialog).toBeHidden();

    await app.openPreview();
    await page.keyboard.press('Escape');
    await expect(app.previewDialog).toBeHidden();

    // The Escape handler runs in the capture phase so editor shortcuts cannot
    // fire underneath it: the element it was previewing is still there.
    await expect(app.elementsOn(0)).toHaveCount(1);
    await expect(app.board(0)).toBeVisible();
  });
});

test.describe('store listing preview', () => {
  test('opens straight into the mockup and puts the real board on the phone', async ({ app }) => {
    const marker = 'STORE PARITY 4471';
    await blankWithPalette(app);
    await app.addElementFrom('Basic', 'Text', 'basic:text');
    await setTextContent(app, marker);

    await app.chooseFromMenu(app.previewButton, /Store listing/i);
    const dialog = app.previewDialog;
    await expect(dialog).toBeVisible();

    // The store mockup replaces the stage and the filmstrip, so the board is
    // painted exactly once here, inside the phone.
    await expect(dialog.getByText('Store listing', { exact: true })).toBeVisible();
    await expect(dialog.getByText('1 screenshot')).toBeVisible();
    await expect(dialog.locator('[data-shot-index]')).toHaveCount(1);
    await expect(textBodies(dialog)).toHaveCount(1);
    await expect(textBodies(dialog).first()).toHaveText(marker);
    await expect(dialog.getByText(/iPhone, 393 × 852pt/)).toBeVisible();

    // Each device App Store Connect offers is a new frame and a new screen for
    // the observer to watch, and the board has to come through every switch.
    await dialog.getByRole('button', { name: 'iPad', exact: true }).click();
    await expect(dialog.getByText(/iPad, 1024 × 1366pt/)).toBeVisible();
    await dialog.getByRole('button', { name: 'Landscape', exact: true }).click();
    await expect(dialog.getByText(/iPad, 1366 × 1024pt/)).toBeVisible();
    await expect(textBodies(dialog).first()).toHaveText(marker);
    await dialog.getByRole('button', { name: 'iPhone Duo', exact: true }).click();
    await expect(dialog.getByText(/iPhone Duo, outer screen, 678 × 466pt/)).toBeVisible();
    await dialog.getByRole('button', { name: 'Inner screen', exact: true }).click();
    await expect(dialog.getByText(/iPhone Duo, inner screen, 951 × 669pt/)).toBeVisible();
    await expect(textBodies(dialog)).toHaveCount(1);
    await expect(textBodies(dialog).first()).toHaveText(marker);
    await expect(dialog.locator('[data-shot-index]')).toHaveCount(1);
    // iPhone has no landscape, so its switch goes away.
    await dialog.getByRole('button', { name: 'iPhone', exact: true }).click();
    await expect(dialog.getByText(/iPhone, 393 × 852pt/)).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Landscape', exact: true })).toHaveCount(0);

    // Switching store rebuilds the frame at Play's size and rebinds the
    // intersection observer that decides which shots are live. The board has
    // to survive that, which is the half of this view that can silently break.
    await dialog.getByRole('button', { name: 'Google Play', exact: true }).click();
    await expect(dialog.getByText(/Pixel 9, 412 × 915pt/)).toBeVisible();
    await expect(textBodies(dialog).first()).toHaveText(marker);
    await expect(dialog.locator('[data-shot-index]')).toHaveCount(1);
  });

  test('toggles with the full screen view without closing the dialog', async ({ app }) => {
    await blankWithPalette(app);
    await app.addElementFrom('Basic', 'Rectangle', 'basic:rectangle');
    await app.openPreview();
    const dialog = app.previewDialog;
    await expect(dialog.getByText('1 / 1')).toBeVisible();
    await expect(dialog.locator('[data-shot-index]')).toHaveCount(0);

    await dialog.getByRole('button', { name: 'Store preview', exact: true }).click();
    await expect(dialog.getByText('Store listing', { exact: true })).toBeVisible();
    await expect(dialog.locator('[data-shot-index]')).toHaveCount(1);
    await expect(shapeFills(dialog)).toHaveCount(1);

    await dialog.getByRole('button', { name: 'Back to preview', exact: true }).click();
    await expect(dialog.getByText('1 / 1')).toBeVisible();
    await expect(dialog.locator('[data-shot-index]')).toHaveCount(0);
    // Stage plus filmstrip again, both drawing the rectangle.
    await expect(previewSurfaces(dialog)).toHaveCount(2);
    await expect(shapeFills(dialog)).toHaveCount(2);
  });

  test('a screenshot whose headline comes in late stays a screenshot, in its place', async ({ app, page }) => {
    // An entrance at six seconds is motion, not a recording, so App Store
    // Connect gets this artboard as a still image.
    const late = headlineBoard('late', 'Shot 4');
    late.elements[0].animation = { enter: 'fade', enterDelay: 6, enterDuration: 0.6 };
    const boards = [headlineBoard('one', 'Shot 1'), headlineBoard('two', 'Shot 2'), headlineBoard('three', 'Shot 3'), late];
    await seedProjects(app, page, [{ id: 'late-entrance', name: 'Late entrance', boards }]);

    const dialog = await openListing(app, 'late-entrance', 4);
    await expect(dialog.locator('[data-shot-index]')).toHaveCount(4);
    await expect(dialog.locator('[data-play-button]')).toHaveCount(0);
    await expect(textBodies(dialog.locator('[data-shot-index="0"]'))).toHaveText('Shot 1');
    const last = dialog.locator('[data-shot-index="3"]');
    await last.scrollIntoViewIfNeeded();
    await expect(textBodies(last)).toHaveText('Shot 4');

    // With no search art, search results show the first three screenshots.
    await dialog.getByRole('button', { name: 'Search results', exact: true }).click();
    await expect(dialog.locator('[data-shot-index]')).toHaveCount(3);
    for (const [index, headline] of ['Shot 1', 'Shot 2', 'Shot 3'].entries()) {
      await expect(textBodies(dialog.locator(`[data-shot-index="${index}"]`))).toHaveText(headline);
    }
  });

  test('a project of iPad screenshots opens on the iPad', async ({ app, page }) => {
    const size = { width: 2064, height: 2752 };
    const boards = ['Pad 1', 'Pad 2', 'Pad 3'].map((headline, i) => headlineBoard(`pad-${i}`, headline, size));
    await seedProjects(app, page, [{ id: 'ipad-only', name: 'iPad only', boards }]);

    const dialog = await openListing(app, 'ipad-only', 3);
    await expect(dialog.locator('[data-device]')).toHaveAttribute('data-device', 'ipad');
    await expect(dialog.getByText(/iPad, 1024 × 1366pt/)).toBeVisible();
    await expect(dialog.locator('[data-shot-index]')).toHaveCount(3);
    await expect(textBodies(dialog.locator('[data-shot-index="0"]'))).toHaveText('Pad 1');
  });

  test('the iPad shows the iPad set the project makes in Every device', async ({ app, page }) => {
    // Phone artboards that also export an iPad 13-inch set.
    const boards = ['Set 1', 'Set 2', 'Set 3'].map((headline, i) => ({
      ...headlineBoard(`set-${i}`, headline),
      deviceSetFormats: ['ipad-pro-13'],
    }));
    await seedProjects(app, page, [{ id: 'ipad-set', name: 'iPad set', boards }]);

    const dialog = await openListing(app, 'ipad-set', 3);
    await expect(dialog.locator('[data-device]')).toHaveAttribute('data-device', 'iphone');
    await dialog.getByRole('button', { name: 'iPad', exact: true }).click();
    await expect(dialog.getByText(/iPad, 1024 × 1366pt/)).toBeVisible();

    // The set's shots come after the three phone ones, in the iPad's shape.
    await expect(dialog.locator('[data-shot-index]')).toHaveCount(3);
    const first = dialog.locator('[data-shot-index="3"]');
    await expect(textBodies(first)).toHaveText('Set 1');
    const box = await first.boundingBox();
    expect(box!.width / box!.height).toBeCloseTo(2064 / 2752, 2);
  });

  test('a project made at 6.9 inches is listed as the upload sends it, so search leaves the video out', async ({ app, page }) => {
    // The upload starts on 6.3 inches because App Store Connect needs that
    // set, and every iPhone video goes in the 6.9-inch set. The two sets
    // differ, so search leads with the screenshots, as Ludo Wala's does.
    const size = { width: 1320, height: 2868 };
    const boards = [
      recordingBoard('clip', 'Clip', size),
      ...['Shot 1', 'Shot 2', 'Shot 3'].map((headline, i) => headlineBoard(`large-${i}`, headline, size)),
    ];
    await seedProjects(app, page, [{ id: 'large-set', name: 'Large set', boards }]);

    const dialog = await openListing(app, 'large-set', 4);
    const notes = dialog.locator('[data-listing-notes]');
    await expect(dialog.locator('[data-shot-index]')).toHaveCount(4);
    await expect(dialog.locator('[data-play-button]')).toHaveCount(1);
    await expect(textBodies(dialog.locator('[data-shot-index="1"]'))).toHaveText('Shot 1');
    await expect(notes).toHaveText("The screenshots are shown at 6.3 inches, the size they're uploaded at.");

    await dialog.getByRole('button', { name: 'Search results', exact: true }).click();
    await expect(dialog.locator('[data-shot-index]')).toHaveCount(3);
    await expect(dialog.locator('[data-play-button]')).toHaveCount(0);
    await expect(textBodies(dialog.locator('[data-shot-index="1"]'))).toHaveText('Shot 1');
    await expect(notes).toContainText('Search leads with the video only when there are 6.9-inch screenshots too.');
  });

  test("an iPhone Duo video goes up in the Duo's own set, shown under A Closer Look and cut to the App Store video", async ({ app, page }) => {
    // Apple takes 886 x 1920 videos for the iPhone Duo, in a set of its own,
    // and the encoder fills that from the middle of the 2007 x 2853 artboard.
    const duo = { width: 2007, height: 2853 };
    const clip = recordingBoard('duo-clip', 'Duo clip', duo);
    clip.elements.push(caption('left', 'LEFT', 20, 280), caption('middle', 'MIDDLE', 703, 600), caption('right', 'RIGHT', 1707, 280));
    await seedProjects(app, page, [{ id: 'duo-clip', name: 'Duo clip', boards: [clip, headlineBoard('duo-shot', 'Duo shot', duo)] }]);

    // Only the Duo has anything to show, so the listing opens on it.
    const dialog = await openListing(app, 'duo-clip', 2);
    await expect(dialog.locator('[data-device]')).toHaveAttribute('data-device', 'duo');
    const expectCut = async (poster: Locator) => {
      await expect(poster.locator('[data-play-button]')).toBeVisible();
      await expect(textBodies(poster)).toHaveCount(3);
      const box = (await poster.boundingBox())!;
      expect(box.width / box.height).toBeCloseTo(886 / 1920, 2);
      const word = async (text: string) => (await textBodies(poster).filter({ hasText: text }).boundingBox())!;
      const [left, middle, right] = [await word('LEFT'), await word('MIDDLE'), await word('RIGHT')];
      expect(left.x + left.width).toBeLessThanOrEqual(box.x + 0.5);
      expect(right.x).toBeGreaterThanOrEqual(box.x + box.width - 0.5);
      expect(middle.x).toBeGreaterThan(box.x);
      expect(middle.x + middle.width).toBeLessThan(box.x + box.width);
    };

    // A video is no Duo screenshot's shape, so the row is the screenshot and
    // the video is further down the page, under "A Closer Look".
    await expect(dialog.locator('[data-shot-index]')).toHaveCount(2);
    await expect(textBodies(dialog.locator('[data-shot-index="1"]'))).toHaveText('Duo shot');
    const closer = dialog.locator('[data-closer-look]');
    await expect(closer).toContainText('A Closer Look');
    const poster = closer.locator('[data-shot-index="0"]');
    await poster.scrollIntoViewIfNeeded();
    await expectCut(poster);
    await expect(dialog.locator('[data-listing-notes]')).toHaveText(
      '"Duo clip" is wider than an App Store video, so the video cuts off its sides.'
    );

    // Its search result shows the Duo's set, video first. The page has two
    // shots as well, so wait for it to go first.
    await dialog.getByRole('button', { name: 'Search results', exact: true }).click();
    await expect(dialog.locator('[data-closer-look]')).toHaveCount(0);
    await expect(dialog.locator('[data-shot-index]')).toHaveCount(2);
    await expectCut(dialog.locator('[data-shot-index="0"]'));

    // An ordinary iPhone never looks in the Duo's set.
    await dialog.getByRole('button', { name: 'Listing', exact: true }).click();
    await dialog.getByRole('button', { name: 'iPhone', exact: true }).click();
    await expect(dialog.locator('[data-device]')).toHaveAttribute('data-device', 'iphone');
    await expect(dialog.locator('[data-shot-index]')).toHaveCount(0);
    await expect(dialog.locator('[data-listing-notes]')).toHaveText(
      '"Duo clip" goes up in the iPhone Duo set, so only the iPhone Duo shows it.'
    );
  });

  test('a recording already the shape of an App Preview fills its poster whole, on an artboard of another shape', async ({ app, page }) => {
    test.setTimeout(120_000);
    await app.waitForStartDialogReady();
    await page.emulateMedia({ reducedMotion: 'reduce' });
    // The iPhone Duo's outer screen, 1398 x 2034, with a recording the shape
    // of the 886 x 1920 App Preview fitted inside it.
    const duo = { width: 1398, height: 2034 };
    const clip = recordingBoard('duo-fit', 'Duo fit', duo);
    clip.elements[0] = {
      ...clip.elements[0],
      mediaId: undefined,
      videoSrc: await blueThenRed(page, 20),
      durationSeconds: 20,
      objectFit: 'contain',
      naturalVideoWidth: 216,
      naturalVideoHeight: 468,
    };
    await seedProjects(app, page, [{ id: 'duo-fit', name: 'Duo fit', boards: [clip, headlineBoard('duo-fit-shot', 'Duo shot', duo)] }]);
    const dialog = await openListing(app, 'duo-fit', 2);
    await expect(dialog.locator('[data-device]')).toHaveAttribute('data-device', 'duo');
    const poster = dialog.locator('[data-closer-look] [data-shot-index="0"]');
    await poster.scrollIntoViewIfNeeded();
    const video = poster.locator('video').first();
    await expect.poll(() => video.evaluate((element: HTMLVideoElement) => element.readyState)).toBeGreaterThan(1);
    // The recording is fitted to the poster once, so the whole of it is
    // there: nothing hangs off its sides or its top and bottom.
    const tile = (await poster.boundingBox())!;
    const shown = (await video.boundingBox())!;
    expect(Math.abs(shown.x - tile.x), `recording ${JSON.stringify(shown)}, poster ${JSON.stringify(tile)}`).toBeLessThan(1);
    expect(Math.abs(shown.width - tile.width)).toBeLessThan(1.5);
    expect(Math.abs(shown.y - tile.y)).toBeLessThan(1);
    expect(Math.abs(shown.height - tile.height)).toBeLessThan(1.5);
    // So the listing doesn't warn that the video cuts anything off.
    const notes = (await dialog.locator('[data-listing-notes]').allInnerTexts()).join(' ');
    expect(notes).not.toContain('cuts off');
  });

  test('a video shaped like no screenshot in the row moves down to A Closer Look, as App Store Connect shows it', async ({ app, page }) => {
    // Screenshots on their side, as a game has them, and an upright video.
    const wide = { width: 2622, height: 1206 };
    const boards = [
      recordingBoard('clip', 'Clip'),
      ...['Wide 1', 'Wide 2'].map((headline, i) => headlineBoard(`wide-${i}`, headline, wide)),
    ];
    await seedProjects(app, page, [{ id: 'closer-look', name: 'Closer look', boards }]);

    const dialog = await openListing(app, 'closer-look', 3);
    const row = dialog.locator('[data-shot-index="1"]');
    await expect(textBodies(row)).toHaveText('Wide 1');
    await expect(row.locator('[data-play-button]')).toHaveCount(0);
    const closer = dialog.locator('[data-closer-look]');
    await expect(closer.locator('[data-shot-index]')).toHaveCount(1);
    const video = closer.locator('[data-shot-index="0"]');
    await video.scrollIntoViewIfNeeded();
    await expect(video.locator('[data-play-button]')).toBeVisible();
    // A column as wide as a screenshot on its side, with App Store Connect's 22 point corners.
    const [shotBox, videoBox] = [(await row.boundingBox())!, (await video.boundingBox())!];
    expect(Math.abs(videoBox.width - shotBox.width)).toBeLessThan(1);
    expect(videoBox.width / videoBox.height).toBeCloseTo(886 / 1920, 2);
    expect(await video.evaluate((node) => getComputedStyle(node).borderTopLeftRadius)).toBe('22px');
    // After the description, before the ratings.
    const order = await dialog.evaluate((root) => {
      const text = (root.querySelector('[data-device]') as HTMLElement).innerText;
      return [text.indexOf('A Closer Look'), text.indexOf('Ratings & Reviews')];
    });
    expect(order[0]).toBeGreaterThan(-1);
    expect(order[0]).toBeLessThan(order[1]);

    // An iPad keeps its own videos in its row, and shows no iPhone video.
    await dialog.getByRole('button', { name: 'iPad', exact: true }).click();
    await expect(dialog.locator('[data-device]')).toHaveAttribute('data-device', 'ipad');
    await expect(dialog.locator('[data-closer-look]')).toHaveCount(0);
  });

  test('an app preview plays from the start once most of it is on screen, and pauses once half of it has gone', async ({ app, page }) => {
    const size = { width: 1320, height: 2868 };
    const clip = recordingBoard('clip', 'Clip', size);
    clip.elements.push(
      { ...caption('early', 'EARLY', 260, 800), animation: { enter: 'fade', enterDelay: 0, enterDuration: 0.2, exit: 'fade', exitStart: 3, exitDuration: 0.2 } },
      { ...caption('late', 'LATE', 260, 800), animation: { enter: 'fade', enterDelay: 4, enterDuration: 0.2 } }
    );
    const boards = [clip, ...['Shot 1', 'Shot 2', 'Shot 3'].map((headline, i) => headlineBoard(`large-${i}`, headline, size))];
    await seedProjects(app, page, [{ id: 'autoplay', name: 'Autoplay', boards }]);

    const dialog = await openListing(app, 'autoplay', 4);
    const tile = dialog.locator('[data-shot-index="0"]');
    const button = tile.locator('[data-play-button]');
    // From the start, not from its poster 5 seconds in, where LATE is up...
    await expect(button).toHaveAttribute('data-playing', '');
    await expect(textBodies(tile)).toHaveText('EARLY');
    // ...and on: the caption that comes in at 4 seconds arrives.
    await expect(textBodies(tile)).toHaveText('LATE', { timeout: 10_000 });
    // The play button fades out while it plays, and can't be pressed.
    const circle = button.locator('span').first();
    await expect.poll(() => circle.evaluate((node) => getComputedStyle(node).opacity)).toBe('0');
    expect(await button.evaluate((node) => getComputedStyle(node).pointerEvents)).toBe('none');

    // Swiped along the row until less than half of it shows, it pauses.
    const swipe = (to: 'start' | 'end') =>
      tile.evaluate((node, where) => {
        const carousel = node.closest('[class*="carousel"]') as HTMLElement;
        carousel.scrollTo({ left: where === 'end' ? carousel.scrollWidth : 0, behavior: 'instant' });
      }, to);
    await swipe('end');
    await expect(button).not.toHaveAttribute('data-playing');
    // Back in view, it plays on.
    await swipe('start');
    await expect(button).toHaveAttribute('data-playing', '');
    await expect.poll(() => circle.evaluate((node) => getComputedStyle(node).opacity)).toBe('0');
  });

  test('with reduced motion asked for, an app preview waits on its poster for the play button', async ({ app, page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const clip = recordingBoard('clip', 'Clip');
    clip.elements.push(
      { ...caption('early', 'EARLY', 260, 800), animation: { enter: 'fade', enterDelay: 0, enterDuration: 0.2, exit: 'fade', exitStart: 3, exitDuration: 0.2 } },
      { ...caption('late', 'LATE', 260, 800), animation: { enter: 'fade', enterDelay: 4, enterDuration: 0.2 } }
    );
    await seedProjects(app, page, [{ id: 'press-play', name: 'Press play', boards: [clip, headlineBoard('shot', 'Shot')] }]);

    const dialog = await openListing(app, 'press-play', 2);
    const tile = dialog.locator('[data-shot-index="0"]');
    const button = tile.locator('[data-play-button]');
    // The poster: 5 seconds in.
    await expect(textBodies(tile)).toHaveText('LATE');
    await page.waitForTimeout(1500);
    await expect(button).not.toHaveAttribute('data-playing');
    await expect(textBodies(tile)).toHaveText('LATE');

    await button.click();
    await expect(button).toHaveAttribute('data-playing', '');
    await expect(textBodies(tile)).toHaveText('EARLY');
  });

  test('an app preview stops back at its start 5 minutes after the listing opens, as App Store Connect stops it', async ({ app, page }) => {
    await page.clock.install();
    const clip = recordingBoard('clip', 'Clip');
    clip.elements.push(
      // Up from the first frame, so the start shows it.
      { ...caption('early', 'EARLY', 260, 800), animation: { exit: 'fade', exitStart: 3, exitDuration: 0.2 } },
      { ...caption('late', 'LATE', 260, 800), animation: { enter: 'fade', enterDelay: 4, enterDuration: 0.2 } }
    );
    await seedProjects(app, page, [{ id: 'five-minutes', name: 'Five minutes', boards: [clip, headlineBoard('shot', 'Shot')] }]);

    const dialog = await openListing(app, 'five-minutes', 2);
    const tile = dialog.locator('[data-shot-index="0"]');
    const button = tile.locator('[data-play-button]');
    await expect(button).toHaveAttribute('data-playing', '');
    await expect(textBodies(tile)).toHaveText('LATE', { timeout: 10_000 });

    await page.clock.fastForward('05:00');
    await expect(button).not.toHaveAttribute('data-playing');
    // Paused on its first frame, with the play button back.
    await expect(textBodies(tile)).toHaveText('EARLY');
    await expect.poll(() => button.locator('span').first().evaluate((node) => getComputedStyle(node).opacity)).toBe('1');
  });

  test('3D phones are drawn once and kept as pictures, every one in 3D however many the listing has', async ({ app, page }) => {
    test.setTimeout(180_000);
    // More 3D phones than the six the listing used to draw live before it drew the rest flat.
    const phone = (id: string) => ({
      id,
      type: 'device',
      name: 'Phone',
      deviceType: 'iphone-17-pro-max',
      styleType: '3d-left',
      // Small, so the canvas behind the listing builds its own eight quickly.
      position: { x: 453, y: 900 },
      size: { width: 300, height: 650 },
      rotation: 0,
      scale: 1,
    });
    const boards = Array.from({ length: 8 }, (_, i) => ({
      ...headlineBoard(`phone-${i}`, `Phone ${i + 1}`),
      position: { x: 50 + i * 1300, y: 50 },
      elements: [phone(`phone-el-${i}`)],
    }));
    await seedProjects(app, page, [{ id: 'many-3d', name: 'Many 3D', boards }]);
    await app.goto('/?projectId=many-3d');
    await expect(app.artboards).toHaveCount(8, { timeout: 45_000 });
    await expect(page.locator('[data-renderer="ready"]')).toHaveCount(8, { timeout: 90_000 });

    await app.chooseFromMenu(app.previewButton, /Store listing/i);
    const dialog = app.previewDialog;
    await expect(dialog.locator('[data-shot-index]')).toHaveCount(8);
    for (let i = 0; i < 8; i += 1) {
      const tile = dialog.locator(`[data-shot-index="${i}"]`);
      await tile.scrollIntoViewIfNeeded();
      await expect(tile.locator('[data-still-3d="drawn"]')).toHaveCount(1, { timeout: 60_000 });
      // The kept picture is the phone, drawn on a plain canvas.
      const painted = await tile.locator('[data-still-picture] canvas').evaluate((canvas: HTMLCanvasElement) => {
        const pixels = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data;
        let count = 0;
        for (let k = 3; k < pixels.length; k += 4) if (pixels[k] > 0) count += 1;
        return count;
      });
      expect(painted, `phone ${i + 1}`).toBeGreaterThan(1000);
    }
    // No renderer is left holding a WebGL context.
    await expect(dialog.locator('[data-renderer]')).toHaveCount(0);
  });

  test('a 3D phone whose screen failed is drawn again once the app is back online', async ({ app, page }) => {
    test.setTimeout(120_000);
    // The template screen is turned away until the "network" comes back.
    let offline = true;
    const screen = '/data/projects/app-screens/app-chat-coral.png';
    await page.route(`**${screen}*`, (route) => (offline ? route.abort('failed') : route.continue()));
    const phone = {
      id: 'phone-el',
      type: 'device',
      name: 'Phone',
      deviceType: 'iphone-17-pro-max',
      styleType: '3d-left',
      position: { x: 330, y: 550 },
      size: { width: 520, height: 1120 },
      rotation: 0,
      scale: 1,
      screenshotSrc: screen,
    };
    await seedProjects(app, page, [{ id: 'reconnect-3d', name: 'Reconnect', boards: [{ ...headlineBoard('reconnect', 'Reconnect'), elements: [phone] }] }]);
    await app.goto('/?projectId=reconnect-3d');
    await expect(app.artboards).toHaveCount(1);
    await expect(app.board(0).locator('[data-renderer]')).toHaveAttribute('data-picture', 'failed', { timeout: 30_000 });

    await app.chooseFromMenu(app.previewButton, /Store listing/i);
    // The kept picture, not the renderer drawing its next one.
    const kept = app.previewDialog.locator('[data-still-3d="drawn"] [data-still-picture] canvas');
    await expect(kept).toBeVisible({ timeout: 30_000 });
    /** Pixels with colour in them: the screen is a coral chat, the empty screen is grey. */
    const coloured = () =>
      kept.evaluate((canvas: HTMLCanvasElement) => {
        const data = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data;
        let count = 0;
        for (let i = 0; i < data.length; i += 4) {
          if (Math.max(data[i], data[i + 1], data[i + 2]) - Math.min(data[i], data[i + 1], data[i + 2]) > 28) count += 1;
        }
        return count;
      });
    expect(await coloured()).toBeLessThan(500);

    offline = false;
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    // Drawn again with its screen, in the listing that stayed open.
    await expect.poll(coloured, { timeout: 30_000 }).toBeGreaterThan(5000);
    await expect(app.previewDialog.locator('[data-renderer]')).toHaveCount(0);
  });

  test('a landscape screenshot goes up and shows on its side, at the size Publish names, between upright ones', async ({ app, page }) => {
    // Made at 6.9 inches, so Publish starts on 6.3: the wide one becomes 2622 x 1206, not a band in a tall frame.
    const tall = { width: 1290, height: 2796 };
    const wide = { width: 2796, height: 1290 };
    await seedProjects(app, page, [
      {
        id: 'mixed-turns',
        name: 'Mixed turns',
        boards: [headlineBoard('first', 'First', tall), headlineBoard('wide', 'Wide', wide), headlineBoard('third', 'Third', tall)],
      },
    ]);
    const dialog = await openListing(app, 'mixed-turns', 3);
    const tiles = dialog.locator('[data-shot-index]');
    await expect(tiles).toHaveCount(3);
    // A tile is drawn once it is on screen.
    for (const [i, word] of ['First', 'Wide', 'Third'].entries()) {
      await tiles.nth(i).scrollIntoViewIfNeeded();
      await expect(textBodies(tiles.nth(i))).toHaveText(word);
    }
    // The row turns the wide one upright, as App Store Connect does, and the
    // picture in it keeps its board's shape: 2622 x 1206.
    const shape = await tiles
      .nth(1)
      .locator('[data-artboard-surface]')
      .evaluate((node) => (node as HTMLElement).offsetWidth / (node as HTMLElement).offsetHeight);
    expect(shape).toBeCloseTo(2622 / 1206, 2);
    await expect(dialog.locator('[data-listing-notes]')).toContainText("The screenshots are shown at 6.3 inches, the size they're uploaded at.");
  });

  test('a video too short for the App Store is left out of the listing and of search, and a note says why', async ({ app, page }) => {
    const ipad = { width: 2064, height: 2752 };
    const short = recordingBoard('short', 'Too short', ipad);
    short.previewDurationSeconds = 10;
    const valid = recordingBoard('valid', 'Valid', ipad);
    valid.previewDurationSeconds = 15;
    await seedProjects(app, page, [{ id: 'short-clip', name: 'Short clip', boards: [short, valid, headlineBoard('pad', 'Tablet shot', ipad)] }]);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const dialog = await openListing(app, 'short-clip', 3);
    const notes = dialog.locator('[data-listing-notes]');
    await expect(notes).toContainText('"Too short" runs 10 seconds, so it\'s left out. Apple takes App Previews between 15 and 30 seconds.');
    await expect(dialog.locator('[data-shot-index]')).toHaveCount(2);
    await expect(dialog.locator('[data-shot-index]').filter({ has: page.locator('[data-play-button]') })).toHaveCount(1);

    await dialog.getByRole('button', { name: 'Search results', exact: true }).click();
    await expect(dialog.locator('[data-closer-look]')).toHaveCount(0);
    const first = dialog.locator('[data-shot-index]').first();
    // Search leads with the video that goes up, the 15-second one.
    await expect(first.locator('[data-play-button]')).toHaveCount(1);
    await expect(textBodies(dialog.locator('[data-shot-index]').nth(1))).toHaveText('Tablet shot');
  });

  test("a language's own recording too short for the App Store is left out of that language's listing and search", async ({ app, page }) => {
    const ipad = { width: 2064, height: 2752 };
    // Both run as long as their recordings, 20 seconds. German's first
    // recording runs 10, and Publish leaves it out there.
    const first = recordingBoard('first', 'First clip', ipad);
    const second = recordingBoard('second', 'Second clip', ipad);
    delete first.previewDurationSeconds;
    delete second.previewDurationSeconds;
    first.localization = { baseLocale: 'en-US', locales: [{ code: 'de-DE' }] };
    const clipKeys = ['naturalVideoWidth', 'naturalVideoHeight', 'durationSeconds', 'trimStart', 'trimEnd', 'keepAudio', 'videoSrc'];
    first.localized = {
      'de-DE': { 'rec-first': { ...Object.fromEntries(clipKeys.map((key) => [key, null])), mediaId: 'clip-first-de', durationSeconds: 10, detached: clipKeys } },
    };
    await seedProjects(app, page, [{ id: 'dubbed-short', name: 'Dubbed short', boards: [first, second, headlineBoard('pad', 'Tablet shot', ipad)] }]);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const dialog = await openListing(app, 'dubbed-short', 3);
    const notes = dialog.locator('[data-listing-notes]');
    await expect(dialog.locator('[data-shot-index]')).toHaveCount(3);
    await expect(dialog.locator('[data-play-button]')).toHaveCount(2);
    await expect(notes.filter({ hasText: 'First clip' })).toHaveCount(0);

    await dialog.getByRole('button', { name: 'Deutsch', exact: true }).click();
    await expect(notes).toContainText('"First clip" runs 10 seconds, so it\'s left out. Apple takes App Previews between 15 and 30 seconds.');
    await expect(dialog.locator('[data-shot-index]')).toHaveCount(2);
    await expect(dialog.locator('[data-play-button]')).toHaveCount(1);
    // Search leads with the video that goes up in German, the second one.
    await dialog.getByRole('button', { name: 'Search results', exact: true }).click();
    await expect(dialog.locator('[data-closer-look]')).toHaveCount(0);
    await expect(dialog.locator('[data-shot-index]').first().locator('[data-play-button]')).toHaveCount(1);
    await expect(textBodies(dialog.locator('[data-shot-index]').nth(1))).toHaveText('Tablet shot');
  });

  test('the iPad set the project makes keeps a landscape screenshot, on its side, as Publish sends it', async ({ app, page }) => {
    const boards = [headlineBoard('wide', 'Wide', { width: 2796, height: 1290 }), headlineBoard('tall', 'Tall', { width: 1290, height: 2796 })].map(
      (board) => ({ ...board, deviceSetFormats: ['ipad-pro-13'] })
    );
    await seedProjects(app, page, [{ id: 'ipad-turns', name: 'iPad turns', boards }]);
    const dialog = await openListing(app, 'ipad-turns', 2);
    await dialog.getByRole('button', { name: 'iPad', exact: true }).click();
    await expect(dialog.getByText(/iPad, 1024 × 1366pt/)).toBeVisible();
    const tiles = dialog.locator('[data-shot-index]');
    await expect(tiles).toHaveCount(2);
    for (const [i, word] of ['Wide', 'Tall'].entries()) {
      await tiles.nth(i).scrollIntoViewIfNeeded();
      await expect(textBodies(tiles.nth(i))).toHaveText(word);
    }
    const shape = (i: number) =>
      tiles
        .nth(i)
        .locator('[data-artboard-surface]')
        .evaluate((node) => (node as HTMLElement).offsetWidth / (node as HTMLElement).offsetHeight);
    expect(await shape(0)).toBeCloseTo(2752 / 2064, 2);
    expect(await shape(1)).toBeCloseTo(2064 / 2752, 2);
    // Search shows them too.
    await dialog.getByRole('button', { name: 'Search results', exact: true }).click();
    await expect(textBodies(dialog.locator('[data-shot-index]').first())).toHaveText('Wide');
  });

  test("a game's landscape screenshot and recording stay on their side at the size Publish names", async ({ app, page }) => {
    // 2208 x 1242 is the iPhone 5.5-inch landscape size, which Publish takes
    // to 6.3 inches by default: 2622 x 1206, and 1920 x 886 for the video.
    const size = { width: 2208, height: 1242 };
    const clip = recordingBoard('clip', 'Landscape clip', size);
    clip.previewDurationSeconds = 15;
    await seedProjects(app, page, [{ id: 'game-turns', name: 'Game turns', boards: [clip, headlineBoard('shot', 'Wide shot', size)] }]);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const dialog = await openListing(app, 'game-turns', 2);
    const tiles = dialog.locator('[data-shot-index]');
    await expect(tiles).toHaveCount(2);
    await tiles.nth(1).scrollIntoViewIfNeeded();
    await expect(textBodies(tiles.nth(1))).toHaveText('Wide shot');
    const shot = await tiles
      .nth(1)
      .locator('[data-artboard-surface]')
      .evaluate((node) => (node as HTMLElement).offsetWidth / (node as HTMLElement).offsetHeight);
    expect(shot).toBeCloseTo(2622 / 1206, 2);
    // The video's tile is cut to the video Publish encodes, on its side too.
    const video = tiles.filter({ has: page.locator('[data-play-button]') });
    await expect(video).toHaveCount(1);
    const box = (await video.boundingBox())!;
    const turned = (await video.locator('[data-artboard-surface]').evaluate((node) => (node as HTMLElement).offsetWidth / (node as HTMLElement).offsetHeight)) > 1;
    expect(turned || box.width / box.height > 1).toBe(true);
  });

  test('a 3D phone whose screen request fails just after the app is back online is drawn again at once', async ({ app, page }) => {
    test.setTimeout(120_000);
    // The listing's request is on its way when the app comes back online,
    // and the failure arrives a moment after the "online" event.
    const screen = '/data/projects/app-screens/app-chat-coral.png';
    let offline = true;
    let hold = false;
    let held: Route | null = null;
    await page.route(`**${screen}*`, (route) => {
      if (hold) {
        hold = false;
        held = route;
        return;
      }
      return offline ? route.abort('failed') : route.continue();
    });
    const phone = {
      id: 'phone-el',
      type: 'device',
      name: 'Phone',
      deviceType: 'iphone-17-pro-max',
      styleType: '3d-left',
      position: { x: 330, y: 550 },
      size: { width: 520, height: 1120 },
      rotation: 0,
      scale: 1,
      screenshotSrc: screen,
    };
    await seedProjects(app, page, [{ id: 'late-3d', name: 'Late', boards: [{ ...headlineBoard('late', 'Late'), elements: [phone] }] }]);
    await app.goto('/?projectId=late-3d');
    await expect(app.artboards).toHaveCount(1);
    await expect(app.board(0).locator('[data-renderer]')).toHaveAttribute('data-picture', 'failed', { timeout: 30_000 });

    hold = true;
    await app.chooseFromMenu(app.previewButton, /Store listing/i);
    await expect.poll(() => held !== null, { timeout: 30_000 }).toBe(true);
    offline = false;
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await page.waitForTimeout(100);
    await (held as Route | null)!.abort('failed');
    // Drawn with its screen, with no trip to another window and back.
    const kept = app.previewDialog.locator('[data-still-3d="drawn"] [data-still-picture] canvas');
    await expect(kept).toBeVisible({ timeout: 30_000 });
    await expect.poll(() => colouredPixels(kept), { timeout: 15_000 }).toBeGreaterThan(5000);
  });

  test('a flat phone whose screen request fails just after the app is back online loads it again at once', async ({ app, page }) => {
    const screen = '/data/projects/app-screens/app-chat-coral.png';
    let offline = true;
    let hold = false;
    let held: Route | null = null;
    await page.route(`**${screen}*`, (route) => {
      if (hold) {
        hold = false;
        held = route;
        return;
      }
      return offline ? route.abort('failed') : route.continue();
    });
    const phone = {
      id: 'flat-el',
      type: 'device',
      name: 'Phone',
      deviceType: 'iphone-17-pro-max',
      styleType: 'normal',
      position: { x: 330, y: 550 },
      size: { width: 520, height: 1120 },
      rotation: 0,
      scale: 1,
      screenshotSrc: screen,
      screenshotRect: { left: 0, top: 0, width: 100, height: 100 },
    };
    await seedProjects(app, page, [{ id: 'late-flat', name: 'Late flat', boards: [{ ...headlineBoard('flat', 'Flat'), elements: [phone] }] }]);
    await app.goto('/?projectId=late-flat');
    await expect(app.artboards).toHaveCount(1);
    const loaded = (image: Locator) => image.evaluate((node: HTMLImageElement) => node.complete && node.naturalWidth > 0);
    await expect.poll(() => app.board(0).locator(`img[src*="app-chat-coral"]`).evaluateAll((nodes) => nodes.length)).toBeGreaterThan(0);
    await expect.poll(() => loaded(app.board(0).locator(`img[src*="app-chat-coral"]`).first())).toBe(false);

    hold = true;
    await app.chooseFromMenu(app.previewButton, /Store listing/i);
    await expect.poll(() => held !== null, { timeout: 30_000 }).toBe(true);
    offline = false;
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await page.waitForTimeout(100);
    await (held as Route | null)!.abort('failed');
    const listed = app.previewDialog.locator('[data-shot-index] img[src*="app-chat-coral"]').first();
    await expect.poll(() => loaded(listed), { timeout: 15_000 }).toBe(true);
  });

  test('two iPhone sets on one canvas show the set the store shows, whatever their order on the canvas', async ({ app, page }) => {
    // App Store Connect shows one set per device, the first in its own order
    // (6.9-inch before 6.3-inch), and never mixes them.
    const medium = { width: 1206, height: 2622 };
    const large = { width: 1320, height: 2868 };
    const [m1, m2, m3] = [1, 2, 3].map((i) => headlineBoard(`m${i}`, `Medium ${i}`, medium));
    const [l1, l2, l3] = [1, 2, 3].map((i) => headlineBoard(`l${i}`, `Large ${i}`, large));
    const clip = recordingBoard('clip', 'Clip', large);
    await seedProjects(app, page, [
      { id: 'medium-first', name: 'Medium first', boards: [clip, m1, l1, m2, l2, m3, l3] },
      { id: 'large-first', name: 'Large first', boards: [clip, l1, m1, m2, l2, m3, l3] },
    ]);

    for (const id of ['medium-first', 'large-first']) {
      const dialog = await openListing(app, id, 7);
      await expect(dialog.locator('[data-shot-index]')).toHaveCount(4);
      await expect(dialog.locator('[data-shot-index="0"] [data-play-button]')).toBeVisible();
      // A shot is drawn once it scrolls into the row.
      for (const [i, headline] of ['Large 1', 'Large 2', 'Large 3'].entries()) {
        const shot = dialog.locator(`[data-shot-index="${i + 1}"]`);
        await shot.scrollIntoViewIfNeeded();
        await expect(textBodies(shot)).toHaveText(headline);
      }

      await dialog.getByRole('button', { name: 'Search results', exact: true }).click();
      await expect(dialog.locator('[data-shot-index]')).toHaveCount(3);
      await expect(dialog.locator('[data-shot-index="0"] [data-play-button]')).toBeVisible();
      await expect(textBodies(dialog.locator('[data-shot-index="1"]'))).toHaveText('Large 1');
      await expect(textBodies(dialog.locator('[data-shot-index="2"]'))).toHaveText('Large 2');
    }
  });

  test('an Android project shows the iPhone set it makes in Every device', async ({ app, page }) => {
    // 1080 x 1920 is no App Store size, so the iPhone set stands in for it.
    const boards = ['Set 1', 'Set 2', 'Set 3'].map((headline, i) => ({
      ...headlineBoard(`phone-${i}`, headline, { width: 1080, height: 1920 }),
      deviceSetFormats: ['ios'],
    }));
    await seedProjects(app, page, [{ id: 'android-ios', name: 'Android with iPhone', boards }]);

    const dialog = await openListing(app, 'android-ios', 3);
    await expect(dialog.locator('[data-device]')).toHaveAttribute('data-device', 'iphone');
    await expect(dialog.locator('[data-shot-index]')).toHaveCount(3);
    const first = dialog.locator('[data-shot-index="0"]');
    await expect(textBodies(first)).toHaveText('Set 1');
    const box = (await first.boundingBox())!;
    expect(box.width / box.height).toBeCloseTo(1206 / 2622, 2);
  });

  test('a recording only a translation has goes up as a screenshot, as the upload sends it', async ({ app, page }) => {
    // The upload decides from the main language which artboards are videos.
    const dubbed = recordingBoard('dubbed', 'Dubbed');
    const recording = dubbed.elements[0];
    delete recording.mediaId;
    dubbed.localization = { baseLocale: 'en-US', locales: [{ code: 'de-DE' }] };
    dubbed.localized = { 'de-DE': { [recording.id as string]: { mediaId: 'clip-de' } } };
    const second = { ...headlineBoard('second', 'Second'), localized: { 'de-DE': { 'text-second': { content: 'Zweite' } } } };
    await seedProjects(app, page, [{ id: 'dubbed', name: 'Dubbed', boards: [dubbed, second] }]);

    const dialog = await openListing(app, 'dubbed', 2);
    await expect(dialog.locator('[data-shot-index]')).toHaveCount(2);
    await dialog.getByRole('button', { name: 'Deutsch', exact: true }).click();
    await expect(textBodies(dialog.locator('[data-shot-index="1"]'))).toHaveText('Zweite');
    await expect(dialog.locator('[data-shot-index]')).toHaveCount(2);
    await expect(dialog.locator('[data-play-button]')).toHaveCount(0);
  });

  test('the name and subtitle belong to the project and the language, not the project name', async ({ app, page }) => {
    const german = { localization: { baseLocale: 'en-US', locales: [{ code: 'de-DE' }] } };
    await seedProjects(app, page, [
      { id: 'same-name-1', name: 'Ludo Wala', boards: [{ ...headlineBoard('first', 'First'), ...german }] },
      { id: 'same-name-2', name: 'Ludo Wala', boards: [headlineBoard('second', 'Second')] },
    ]);
    const subtitle = app.previewDialog.getByLabel('Subtitle', { exact: true });
    const close = () => app.previewDialog.getByTitle('Close preview (Esc)').click();

    await openListing(app, 'same-name-1', 1);
    await subtitle.fill('Only the first project');
    await app.previewDialog.getByRole('button', { name: 'Deutsch', exact: true }).click();
    await expect(subtitle).toHaveValue('');
    await subtitle.fill('Nur auf Deutsch');
    await close();

    await openListing(app, 'same-name-2', 1);
    await expect(subtitle).toHaveValue('');
    await close();

    // Both come back after a reload, each in its own language.
    await openListing(app, 'same-name-1', 1);
    await app.previewDialog.getByRole('button', { name: 'English (US)', exact: true }).click();
    await expect(subtitle).toHaveValue('Only the first project');
    await app.previewDialog.getByRole('button', { name: 'Deutsch', exact: true }).click();
    await expect(subtitle).toHaveValue('Nur auf Deutsch');
  });
});

test.describe('preview timeline bar', () => {
  test("appears only once the board has motion, and its length is the project's", async ({ app, page }) => {
    await blankWithPalette(app);
    // A still board has nothing to play, so the bar stays out of the way.
    await expect(page.getByTitle('Play preview')).toHaveCount(0);

    // A gesture hint is motion with no video file behind it, which is the only
    // way to reach this bar without a real recording to import.
    await app.addElementFrom('App Preview', 'Tap', 'preview:tap');
    await expect(page.getByTitle('Play preview')).toBeVisible();
    await expect(page.getByTitle('Restart')).toBeVisible();

    const length = page.locator('input[title="Length of this preview, in seconds"]');
    await expect(length).toHaveValue('15');

    await page.getByTitle('One second longer').click();
    await expect(length).toHaveValue('16');
    // The length is a property of the artboard, so it has to reach Dexie
    // through handleArtboardsUpdate rather than living in the bar's own state.
    await waitForProject(
      page,
      (project) =>
        Array.isArray(project.projectData) &&
        (project.projectData as { previewDurationSeconds?: number }[])[0]?.previewDurationSeconds === 16
    );

    await page.getByTitle('One second shorter').click();
    await expect(length).toHaveValue('15');

    await page.getByTitle('Collapse timeline').click();
    await expect(page.getByTitle('Expand timeline')).toBeVisible();
    await expect(page.getByTitle('Collapse timeline')).toHaveCount(0);
  });

  test('the App Store poster frame is picked at the playhead, and the store listing shows that frame', async ({ app, page }) => {
    const clip = recordingBoard('clip', 'Clip');
    clip.elements.push(
      { ...caption('early', 'EARLY', 260, 800), animation: { enter: 'fade', enterDelay: 0, enterDuration: 0.2, exit: 'fade', exitStart: 3, exitDuration: 0.2 } },
      { ...caption('late', 'LATE', 260, 800), animation: { enter: 'fade', enterDelay: 4, enterDuration: 0.2 } }
    );
    await seedProjects(app, page, [{ id: 'poster-pick', name: 'Poster pick', boards: [clip] }]);
    await app.goto('/?projectId=poster-pick');
    await expect(app.artboards).toHaveCount(1);

    // Apple's own choice until one is picked: 5 seconds in.
    const poster = page.getByRole('button', { name: /^Poster at/ });
    await expect(poster).toHaveText('Poster at 5s');
    await expect(page.getByRole('button', { name: 'Reset poster frame' })).toHaveCount(0);

    // One second into the 20: a twentieth of the way along the ruler.
    const ruler = page.locator('[data-timeline-ruler]');
    const box = (await ruler.boundingBox())!;
    await page.mouse.click(box.x + box.width / 20, box.y + box.height / 2);
    await poster.click();
    await expect(poster).toHaveText(/^Poster at (0\.9\d?|1|1\.0\d|1\.1\d?)s$/);
    await waitForProject(page, (project) => {
      const seconds = (project.projectData as { previewPosterSeconds?: number }[])[0]?.previewPosterSeconds;
      return seconds !== undefined && Math.abs(seconds - 1) < 0.15;
    });

    // The listing's poster is that frame. Reduced motion keeps the preview on it.
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await app.chooseFromMenu(app.previewButton, /Store listing/i);
    const tile = app.previewDialog.locator('[data-shot-index="0"]');
    await expect(textBodies(tile)).toHaveText('EARLY');
    await app.previewDialog.getByTitle('Close preview (Esc)').click();

    await page.getByRole('button', { name: 'Reset poster frame' }).click();
    await expect(poster).toHaveText('Poster at 5s');
    await waitForProject(
      page,
      (project) => (project.projectData as { previewPosterSeconds?: number }[])[0]?.previewPosterSeconds === undefined
    );
  });

  test('a paused playhead shows the frame it stands on, the poster is that frame, and the listing pauses the editor', async ({ app, page }) => {
    test.setTimeout(120_000);
    await app.waitForStartDialogReady();
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const clip = recordingBoard('frames', 'Frames');
    // Long enough for Apple, so the listing shows it. The recording holds its
    // last frame after 6 seconds.
    clip.previewDurationSeconds = 15;
    clip.elements[0] = { ...clip.elements[0], mediaId: undefined, videoSrc: await blueThenRed(page, 6), durationSeconds: 6 };
    await seedProjects(app, page, [{ id: 'poster-frames', name: 'Poster frames', boards: [clip] }]);
    await app.goto('/?projectId=poster-frames');
    await expect(app.artboards).toHaveCount(1);
    const recording = app.board(0).locator('video').first();
    await expect.poll(() => recording.evaluate((video: HTMLVideoElement) => video.readyState)).toBeGreaterThan(1);

    const box = (await page.locator('[data-timeline-ruler]').boundingBox())!;
    const pointAt = (seconds: number) => page.mouse.click(box.x + (box.width * seconds) / 15, box.y + box.height / 2);
    // The clip turns from blue to red at 3.1 seconds. 3.2 is a fifth of a
    // second on, closer than the drift a playing recording is allowed.
    await pointAt(3);
    await expect.poll(() => colourOf(recording)).toBe('blue');
    await pointAt(3.2);
    await expect.poll(() => colourOf(recording)).toBe('red');

    const poster = page.getByRole('button', { name: /^Poster at/ });
    await poster.click();
    await expect(poster).toHaveText(/^Poster at 3\.[1-3]\d?s$/);
    await app.chooseFromMenu(app.previewButton, /Store listing/i);
    const listed = app.previewDialog.locator('[data-shot-index="0"] video').first();
    await expect.poll(() => listed.evaluate((video: HTMLVideoElement) => video.readyState)).toBeGreaterThan(1);
    await expect.poll(() => colourOf(listed)).toBe('red');
    await app.previewDialog.getByTitle('Close preview (Esc)').click();

    // The editor's preview pauses when the listing opens, so nothing plays,
    // or is heard, behind it. From the start, so the recording is still
    // running rather than holding its last frame.
    await pointAt(0);
    await page.getByTitle('Play preview', { exact: true }).click();
    await expect(page.getByTitle('Pause preview', { exact: true })).toHaveCount(1);
    await expect.poll(() => recording.evaluate((video: HTMLVideoElement) => video.paused)).toBe(false);
    await app.chooseFromMenu(app.previewButton, /Store listing/i);
    await expect(app.previewDialog.locator('[data-shot-index="0"]')).toBeVisible();
    await expect(page.getByTitle('Play preview', { exact: true })).toHaveCount(1);
    await expect(page.getByTitle('Pause preview', { exact: true })).toHaveCount(0);
    expect(await recording.evaluate((video: HTMLVideoElement) => video.paused)).toBe(true);
  });

  test('a poster picked a moment before a scene change is the frame on show, in the listing too', async ({ app, page }) => {
    test.setTimeout(120_000);
    await app.waitForStartDialogReady();
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const clip = recordingBoard('cut', 'Cut');
    clip.previewDurationSeconds = 15;
    clip.elements[0] = { ...clip.elements[0], mediaId: undefined, videoSrc: await blueThenRed(page, 6), durationSeconds: 6 };
    await seedProjects(app, page, [{ id: 'poster-cut', name: 'Poster cut', boards: [clip] }]);
    await app.goto('/?projectId=poster-cut');
    await expect(app.artboards).toHaveCount(1);
    const recording = app.board(0).locator('video').first();
    await expect.poll(() => recording.evaluate((video: HTMLVideoElement) => video.readyState)).toBeGreaterThan(1);

    // Frame 92, the last blue one, runs from 3.067 to 3.1 seconds, where the
    // clip cuts to red. The click lands on a whole pixel inside it.
    const box = (await page.locator('[data-timeline-ruler]').boundingBox())!;
    await page.mouse.click(Math.round(box.x + (box.width * 3.087) / 15), box.y + box.height / 2);
    await expect.poll(() => colourOf(recording)).toBe('blue');
    const at = await recording.evaluate((video: HTMLVideoElement) => video.currentTime);
    expect(at).toBeGreaterThan(92 / 30);
    expect(at).toBeLessThan(93 / 30);

    const poster = page.getByRole('button', { name: /^Poster at/ });
    await poster.click();
    await expect(poster).toHaveText('Poster at 3.07s');
    await waitForProject(page, (project) => {
      const seconds = (project.projectData as { previewPosterSeconds?: number }[])[0]?.previewPosterSeconds;
      return seconds !== undefined && Math.abs(seconds - 92 / 30) < 1e-9;
    });

    // The listing draws its poster from that frame, a quarter of it in as the
    // export reads it: blue, where Apple is sent 00:00:03:02.
    await app.chooseFromMenu(app.previewButton, /Store listing/i);
    const listed = app.previewDialog.locator('[data-shot-index="0"] video').first();
    await expect.poll(() => listed.evaluate((video: HTMLVideoElement) => video.readyState)).toBeGreaterThan(1);
    await expect.poll(() => listed.evaluate((video: HTMLVideoElement) => Math.abs(video.currentTime - 92.25 / 30) < 0.004)).toBe(true);
    await expect.poll(() => colourOf(listed)).toBe('blue');
  });

  test('a poster picked a moment after a scene change is the new scene, in the listing too', async ({ app, page }) => {
    test.setTimeout(120_000);
    await app.waitForStartDialogReady();
    await page.emulateMedia({ reducedMotion: 'reduce' });
    // Red from frame 92 on, which starts at 3.067 s. Read at that exact
    // second, rounding shows frame 91, still blue.
    const clip = recordingBoard('after-cut', 'After cut');
    clip.previewDurationSeconds = 15;
    clip.elements[0] = { ...clip.elements[0], mediaId: undefined, videoSrc: await blueThenRed(page, 6, 92), durationSeconds: 6 };
    await seedProjects(app, page, [{ id: 'poster-after-cut', name: 'Poster after cut', boards: [clip] }]);
    await app.goto('/?projectId=poster-after-cut');
    await expect(app.artboards).toHaveCount(1);
    const recording = app.board(0).locator('video').first();
    await expect.poll(() => recording.evaluate((video: HTMLVideoElement) => video.readyState)).toBeGreaterThan(1);

    const box = (await page.locator('[data-timeline-ruler]').boundingBox())!;
    await page.mouse.click(Math.round(box.x + (box.width * 3.087) / 15), box.y + box.height / 2);
    await expect.poll(() => colourOf(recording)).toBe('red');
    const poster = page.getByRole('button', { name: /^Poster at/ });
    await poster.click();
    await expect(poster).toHaveText('Poster at 3.07s');

    await app.chooseFromMenu(app.previewButton, /Store listing/i);
    const listed = app.previewDialog.locator('[data-shot-index="0"] video').first();
    await expect.poll(() => listed.evaluate((video: HTMLVideoElement) => video.readyState)).toBeGreaterThan(1);
    await expect.poll(() => colourOf(listed)).toBe('red');
    await expect.poll(() => listed.evaluate((video: HTMLVideoElement) => Math.abs(video.currentTime - 92.25 / 30) < 0.004)).toBe(true);
  });

  test('a trimmed recording, paused, shows the frame the store gets, and that frame is the poster', async ({ app, page }) => {
    test.setTimeout(120_000);
    await app.waitForStartDialogReady();
    await page.emulateMedia({ reducedMotion: 'reduce' });
    // 50 ms trimmed off the front puts the clip's frames half a frame off
    // the video's. Red from the clip's frame 94.
    const clip = recordingBoard('trimmed', 'Trimmed');
    clip.previewDurationSeconds = 15;
    clip.elements[0] = { ...clip.elements[0], mediaId: undefined, videoSrc: await blueThenRed(page, 6, 94), durationSeconds: 6, trimStart: 0.05 };
    await seedProjects(app, page, [{ id: 'poster-trimmed', name: 'Poster trimmed', boards: [clip] }]);
    await app.goto('/?projectId=poster-trimmed');
    await expect(app.artboards).toHaveCount(1);
    const recording = app.board(0).locator('video').first();
    await expect.poll(() => recording.evaluate((video: HTMLVideoElement) => video.readyState)).toBeGreaterThan(1);

    // 3.087 s is in the video's frame 92, which the export reads 3.075 s in:
    // 3.125 s into the clip, its frame 93, blue. The clip at 3.137 s, the
    // playhead's own second, is already red.
    const box = (await page.locator('[data-timeline-ruler]').boundingBox())!;
    await page.mouse.click(Math.round(box.x + (box.width * 3.087) / 15), box.y + box.height / 2);
    await expect.poll(() => recording.evaluate((video: HTMLVideoElement) => Math.abs(video.currentTime - (0.05 + 92.25 / 30)) < 0.004)).toBe(true);
    await expect.poll(() => colourOf(recording)).toBe('blue');
    const poster = page.getByRole('button', { name: /^Poster at/ });
    await poster.click();
    await expect(poster).toHaveText('Poster at 3.07s');

    await app.chooseFromMenu(app.previewButton, /Store listing/i);
    const listed = app.previewDialog.locator('[data-shot-index="0"] video').first();
    await expect.poll(() => listed.evaluate((video: HTMLVideoElement) => video.readyState)).toBeGreaterThan(1);
    await expect.poll(() => colourOf(listed)).toBe('blue');
    await expect.poll(() => listed.evaluate((video: HTMLVideoElement) => Math.abs(video.currentTime - (0.05 + 92.25 / 30)) < 0.004)).toBe(true);
  });

  test('a shorter preview shortens the timeline, and a poster past its end moves to the end', async ({ app, page }) => {
    await seedProjects(app, page, [{ id: 'poster-length', name: 'Poster length', boards: [recordingBoard('long', 'Long')] }]);
    await app.goto('/?projectId=poster-length');
    await expect(app.artboards).toHaveCount(1);
    const box = (await page.locator('[data-timeline-ruler]').boundingBox())!;
    await page.mouse.click(box.x + box.width * 0.9, box.y + box.height / 2);
    const poster = page.getByRole('button', { name: /^Poster at/ });
    await poster.click();
    await expect(poster).toHaveText(/^Poster at (17\.9\d?|18|18\.0\d|18\.1\d?)s$/);

    const length = page.locator('input[title="Length of this preview, in seconds"]');
    await expect(length).toHaveValue('20');
    await length.fill('15');
    await length.press('Enter');
    await waitForProject(page, (project) => (project.projectData as { previewDurationSeconds?: number }[])[0]?.previewDurationSeconds === 15);
    await expect(length).toHaveValue('15');
    // The last frame of 15 seconds at 30 a second starts at 14.97.
    await expect(poster).toHaveText('Poster at 14.97s');
    // The ruler runs to the new end, a mark a second.
    await expect(page.locator('[data-timeline-ruler]')).toContainText('15s');
    await expect(page.locator('[data-timeline-ruler]')).not.toContainText('16s');
  });

  test('a recording cut shorter shows its last frame at the new end, as the listing does', async ({ app, page }) => {
    test.setTimeout(120_000);
    await app.waitForStartDialogReady();
    await page.emulateMedia({ reducedMotion: 'reduce' });
    // 20 seconds, blue for its first 15 (frames 0 to 449) and red after.
    const clip = recordingBoard('cut-short', 'Cut short');
    clip.previewDurationSeconds = 20;
    clip.elements[0] = { ...clip.elements[0], mediaId: undefined, videoSrc: await blueThenRed(page, 20, 450), durationSeconds: 20 };
    await seedProjects(app, page, [{ id: 'poster-cut-short', name: 'Poster cut short', boards: [clip] }]);
    await app.goto('/?projectId=poster-cut-short');
    await expect(app.artboards).toHaveCount(1);
    const recording = app.board(0).locator('video').first();
    await expect.poll(() => recording.evaluate((video: HTMLVideoElement) => video.readyState)).toBeGreaterThan(1);

    // Paused 18 seconds in, then cut to 15: the playhead moves to the new end.
    const box = (await page.locator('[data-timeline-ruler]').boundingBox())!;
    await page.mouse.click(box.x + box.width * 0.9, box.y + box.height / 2);
    await expect.poll(() => colourOf(recording)).toBe('red');
    const length = page.locator('input[title="Length of this preview, in seconds"]');
    await length.fill('15');
    await length.press('Enter');
    await waitForProject(page, (project) => (project.projectData as { previewDurationSeconds?: number }[])[0]?.previewDurationSeconds === 15);
    // 15 seconds would be frame 450, which a 15 second video does not have.
    // Its last is frame 449, read a quarter of a frame in: blue.
    await expect.poll(() => recording.evaluate((video: HTMLVideoElement) => Math.abs(video.currentTime - 449.25 / 30) < 0.004)).toBe(true);
    await expect.poll(() => colourOf(recording)).toBe('blue');

    // The poster picked there is that frame, in the listing too.
    const poster = page.getByRole('button', { name: /^Poster at/ });
    await poster.click();
    await expect(poster).toHaveText('Poster at 14.97s');
    await app.chooseFromMenu(app.previewButton, /Store listing/i);
    const listed = app.previewDialog.locator('[data-shot-index="0"] video').first();
    await expect.poll(() => listed.evaluate((video: HTMLVideoElement) => video.readyState)).toBeGreaterThan(1);
    await expect.poll(() => colourOf(listed)).toBe('blue');
    await expect.poll(() => listed.evaluate((video: HTMLVideoElement) => Math.abs(video.currentTime - 449.25 / 30) < 0.004)).toBe(true);
  });
});

/**
 * A recording made in the page, so the test needs no fixture file: blue for
 * the first `cut` frames (93 is 3.1 seconds at 30 fps), red after. Returned as
 * a data address a video element can play.
 */
async function blueThenRed(page: Page, seconds: number, cut = 93): Promise<string> {
  await page.addScriptTag({ path: 'node_modules/mp4-muxer/build/mp4-muxer.js' });
  return page.evaluate(async ([length, cut]) => {
    const { Muxer, ArrayBufferTarget } = (window as unknown as { Mp4Muxer: typeof import('mp4-muxer') }).Mp4Muxer;
    const width = 216;
    const height = 468;
    const muxer = new Muxer({ target: new ArrayBufferTarget(), video: { codec: 'avc', width, height }, fastStart: 'in-memory' });
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d')!;
    const encoder = new VideoEncoder({ output: (chunk, meta) => muxer.addVideoChunk(chunk, meta), error: (error) => console.error(error) });
    encoder.configure({ codec: 'avc1.42001f', width, height, bitrate: 250_000, framerate: 30, avc: { format: 'avc' } });
    for (let i = 0; i < length * 30; i += 1) {
      context.fillStyle = i < cut ? '#1153b0' : '#b83415';
      context.fillRect(0, 0, width, height);
      const frame = new VideoFrame(canvas, { timestamp: Math.round((i * 1e6) / 30), duration: 33_333 });
      encoder.encode(frame, { keyFrame: i % 30 === 0 });
      frame.close();
    }
    await encoder.flush();
    encoder.close();
    muxer.finalize();
    const blob = new Blob([muxer.target.buffer], { type: 'video/mp4' });
    return new Promise<string>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as string);
      reader.readAsDataURL(blob);
    });
  }, [seconds, cut] as const);
}

/** Pixels with colour in a kept 3D picture: the coral chat screen has them, an empty grey screen hasn't. */
function colouredPixels(canvas: Locator): Promise<number> {
  return canvas.evaluate((node: HTMLCanvasElement) => {
    const data = node.getContext('2d')!.getImageData(0, 0, node.width, node.height).data;
    let count = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (Math.max(data[i], data[i + 1], data[i + 2]) - Math.min(data[i], data[i + 1], data[i + 2]) > 28) count += 1;
    }
    return count;
  });
}

/** Whether a recording shows its blue or its red frames now (blueThenRed). */
function colourOf(video: Locator): Promise<'blue' | 'red' | 'other'> {
  return video.evaluate((node: HTMLVideoElement) => {
    const canvas = document.createElement('canvas');
    canvas.width = 1;
    canvas.height = 1;
    const context = canvas.getContext('2d')!;
    context.drawImage(node, 0, 0, 1, 1);
    const [r, , b] = context.getImageData(0, 0, 1, 1).data;
    return b > 140 && r < 60 ? 'blue' : r > 140 && b < 60 ? 'red' : 'other';
  });
}

/** A short 16-bit mono WAV tone, so the test needs no fixture file on disk. */
function wavTone(seconds: number, sampleRate = 8000): Buffer {
  const frames = Math.round(seconds * sampleRate);
  const buffer = Buffer.alloc(44 + frames * 2);
  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + frames * 2, 4);
  buffer.write('WAVE', 8);
  buffer.write('fmt ', 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20); // PCM
  buffer.writeUInt16LE(1, 22); // mono
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(frames * 2, 40);
  for (let i = 0; i < frames; i++) {
    buffer.writeInt16LE(Math.round(Math.sin((2 * Math.PI * 440 * i) / sampleRate) * 8000), 44 + i * 2);
  }
  return buffer;
}

interface StoredElement {
  type: string;
  name?: string;
  mediaId?: string;
  durationSeconds?: number;
}

test.describe('sound layers', () => {
  test('the Sound tile adds the chosen file as a layer that travels with the project file', async ({ app, page, isDesktop }) => {
    await blankWithPalette(app);
    await app.openPaletteCategory('App Preview');

    // The tile opens the file picker first; the layer only exists once a file
    // is chosen.
    const chooser = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: 'Add Sound (preview:sound)', exact: true }).click();
    await (await chooser).setFiles({ name: 'tap-click.wav', mimeType: 'audio/wav', buffer: wavTone(1) });

    const stored = await waitForProject(page, (project) =>
      ((project.projectData as { elements?: StoredElement[] }[])[0]?.elements ?? []).some(
        (el) => el.type === 'audio' && !!el.mediaId
      )
    );
    const sound = (stored.projectData as { elements: StoredElement[] }[])[0].elements.find(
      (el) => el.type === 'audio'
    )!;
    expect(sound.name).toBe('tap-click');
    expect(sound.durationSeconds).toBeCloseTo(1, 1);
    const media = await readAll<{ id: string; mimeType: string }>(page, 'media');
    expect(media.find((row) => row.id === sound.mediaId)?.mimeType).toBe('audio/wav');

    // Heard, not drawn: no canvas element, one <audio>, and the board is now a
    // preview board with its timeline (and its own "+ Sound").
    await expect(app.elementsOn(0)).toHaveCount(0);
    await expect(app.board(0).locator('audio[data-audio-layer]')).toHaveCount(1);
    await expect(page.getByRole('button', { name: 'Add sound', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Replace sound', exact: true })).toBeVisible();

    // WKWebView writes the file through the fs plugin (covered in
    // project-lifecycle.spec.ts); the bundle contents are the same code.
    if (isDesktop) return;
    const downloadPromise = page.waitForEvent('download');
    await app.chooseFromMenu(app.exportButton, /Project file/i);
    const saved = await (await downloadPromise).path();
    const parsed = JSON.parse(await fs.readFile(saved as string, 'utf8'));
    expect(parsed.media.map((row: { id: string; mimeType: string }) => [row.id, row.mimeType])).toContainEqual([
      sound.mediaId,
      'audio/wav',
    ]);
    expect(typeof parsed.mediaData[sound.mediaId!]).toBe('string');
  });
});
