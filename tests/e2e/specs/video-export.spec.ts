import type { Download } from '@playwright/test';
import { test, expect, type Page } from '../fixtures/test';
import { put } from '../fixtures/db';
import { Editor } from '../helpers/editor';

/**
 * The App Preview video export, judged by the frames it hands the encoder.
 *
 * Each element reaches the MP4 as a sprite: one html-to-image capture of the
 * element, moved into the corner of its own small canvas through the capture's
 * `style` option (captureSprite in src/lib/video/videoExport.ts). The clone
 * html-to-image makes also carries the element's logical insets, which hold its
 * board position, and a move that misses them draws the element outside its
 * own sprite. The video then comes out as the background alone, nothing
 * reports an error, and a PNG export of the same board still looks right, so a
 * frame is the only place it shows.
 *
 * The pixels are read from the canvas each VideoFrame is built from, before
 * encoding. That keeps the check exact, and it works in Playwright's Chromium,
 * which can encode H.264 but cannot play it back.
 */

/** The dialog's default export size, so a point on the board is the same point in a frame. */
const BOARD = { width: 886, height: 1920 };
const WHITE: Rgb = [255, 255, 255];
/** Bottom left, clear of every rectangle. */
const BACKGROUND_POINT = { x: 60, y: 1800 };
/** Half way across, clear of every rectangle. */
const MIDDLE_POINT = { x: 443, y: 960 };

type Rgb = [number, number, number];

interface Swatch {
  id: string;
  /** What the rectangle exercises, for the failure message. */
  route: string;
  /** Its centre, which stays inside it however it is rotated or scaled. */
  at: { x: number; y: number };
  rgb: Rgb;
  props: Record<string, unknown>;
}

const SWATCHES: Swatch[] = [
  {
    id: 'el_far',
    route: 'an element far from the board origin',
    at: { x: 630, y: 1400 },
    rgb: [37, 99, 235],
    props: {
      fillColor: '#2563EB',
      position: { x: 480, y: 1300 },
      size: { width: 300, height: 200 },
      // An animation is what makes this an App Preview board. It has finished
      // long before the last frame.
      animation: { enter: 'fade', enterDelay: 0, enterDuration: 0.2 },
    },
  },
  {
    id: 'el_shadow',
    route: 'a padded sprite (its drop shadow grows the capture by 40px a side)',
    at: { x: 250, y: 350 },
    rgb: [22, 163, 74],
    props: {
      fillColor: '#16A34A',
      position: { x: 120, y: 260 },
      size: { width: 260, height: 180 },
      shadow: { x: 0, y: 16, blur: 24, color: 'rgba(0, 0, 0, 0.35)' },
    },
  },
  {
    id: 'el_turned',
    route: 'a rotated element',
    at: { x: 570, y: 640 },
    rgb: [220, 38, 38],
    props: {
      fillColor: '#DC2626',
      position: { x: 450, y: 520 },
      size: { width: 240, height: 240 },
      rotation: 30,
    },
  },
  {
    id: 'el_scaled',
    route: 'a scaled element',
    at: { x: 220, y: 990 },
    rgb: [147, 51, 234],
    props: {
      fillColor: '#9333EA',
      position: { x: 100, y: 900 },
      size: { width: 160, height: 120 },
      scale: 1.5,
    },
  },
];

/** One App Preview board holding the swatches, one second long. */
function seedProject(name = 'Video Frames', background: string | Record<string, unknown> = '#FFFFFF') {
  return {
    id: `proj_${name.toLowerCase().replace(/\W+/g, '_')}`,
    name,
    // A Date, as the app writes it: the start dialog calls toLocaleString() on it.
    timestamp: new Date('2024-05-04T10:00:00.000Z'),
    projectData: [
      {
        id: 'artboard_video_frames',
        name: 'Frames',
        size: BOARD,
        ...(typeof background === 'string' ? { backgroundColor: background } : background),
        zoom: 1,
        position: { x: 50, y: 50 },
        previewDurationSeconds: 1,
        elements: SWATCHES.map((swatch) => ({
          id: swatch.id,
          type: 'shape',
          shapeType: 'rectangle',
          name: swatch.id,
          rotation: 0,
          scale: 1,
          strokeColor: '#000000',
          strokeWidth: 0,
          ...swatch.props,
        })),
      },
    ],
  };
}

interface FramePixels {
  timestamp: number;
  pixels: Rgb[];
}

/**
 * Before the app loads, wrap VideoFrame so every frame built from a canvas
 * leaves behind the colour at each of `points`.
 */
async function recordFramePixels(page: Page, points: { x: number; y: number }[]): Promise<void> {
  await page.addInitScript((points) => {
    const Native = window.VideoFrame;
    if (typeof Native !== 'function') return;
    const frames: { timestamp: number; pixels: number[][] }[] = [];
    (window as unknown as { __framePixels: typeof frames }).__framePixels = frames;
    window.VideoFrame = new Proxy(Native, {
      construct(target, args, newTarget) {
        const [source, init] = args as [unknown, { timestamp?: number } | undefined];
        const context = source instanceof HTMLCanvasElement ? source.getContext('2d') : null;
        if (context) {
          frames.push({
            timestamp: init?.timestamp ?? 0,
            pixels: points.map(({ x, y }) => Array.from(context.getImageData(x, y, 1, 1).data.slice(0, 3))),
          });
        }
        return Reflect.construct(target, args, newTarget);
      },
    });
  }, points);
}

/** Seeding needs the app to have created its Dexie schema first. */
async function waitForProjectStore(page: Page): Promise<void> {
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
}

function expectColour(actual: Rgb, expected: Rgb, what: string): void {
  const off = Math.max(...expected.map((channel, i) => Math.abs(channel - actual[i])));
  expect(off, `${what}: got rgb(${actual.join(', ')}), wanted rgb(${expected.join(', ')})`).toBeLessThanOrEqual(6);
}

/** Opens the seeded project, exports its styled video and returns its frames in order. */
async function exportFrames(page: Page, project: ReturnType<typeof seedProject>): Promise<FramePixels[]> {
  await recordFramePixels(page, [...SWATCHES.map((swatch) => swatch.at), BACKGROUND_POINT, MIDDLE_POINT]);

  const editor = new Editor(page);
  await editor.goto();
  test.skip(
    !(await page.evaluate(() => typeof VideoEncoder === 'function')),
    'This engine has no WebCodecs encoder, so it cannot export a video at all.'
  );
  await expect(editor.startDialog).toBeVisible();
  await waitForProjectStore(page);
  await put(page, 'projects', project);

  await editor.goto('/');
  await editor.startDialog.getByText(project.name, { exact: true }).click();
  await expect(editor.startDialog).toBeHidden();
  for (const swatch of SWATCHES) {
    await expect(editor.board(0).locator(`[data-element-id="${swatch.id}"]`)).toBeVisible();
  }

  await editor.chooseFromMenu(editor.exportButton, /App preview video/i);
  const dialog = page.getByRole('dialog').filter({ hasText: 'Export App Preview Video' });
  await expect(dialog).toBeVisible();
  // With no recording on the board the dialog starts on the styled render,
  // and the button stays disabled until it has measured the board.
  await dialog.getByRole('button', { name: 'Export Styled Video' }).click();
  await expect(page.getByText('Video exported', { exact: true }).first()).toBeVisible({ timeout: 120_000 });

  const frames = await page.evaluate(
    () => (window as unknown as { __framePixels: FramePixels[] }).__framePixels
  );
  // One second at the dialog's 30 fps.
  expect(frames).toHaveLength(30);
  return [...frames].sort((a, b) => a.timestamp - b.timestamp);
}

/**
 * A recording made in the page: 30 frames a second for two seconds, each of
 * the first 31 frames its own grey, 8 levels apart, so a frame's grey says
 * which frame it is. Timestamps as mp4-muxer writes them, to the microsecond.
 */
async function greyRamp(page: Page): Promise<string> {
  await page.addScriptTag({ path: 'node_modules/mp4-muxer/build/mp4-muxer.js' });
  return page.evaluate(async () => {
    const { Muxer, ArrayBufferTarget } = (window as unknown as { Mp4Muxer: typeof import('mp4-muxer') }).Mp4Muxer;
    const width = 216;
    const height = 468;
    const muxer = new Muxer({ target: new ArrayBufferTarget(), video: { codec: 'avc', width, height }, fastStart: 'in-memory' });
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d')!;
    const encoder = new VideoEncoder({ output: (chunk, meta) => muxer.addVideoChunk(chunk, meta), error: (error) => console.error(error) });
    encoder.configure({ codec: 'avc1.42001f', width, height, bitrate: 400_000, framerate: 30, avc: { format: 'avc' } });
    for (let i = 0; i < 60; i += 1) {
      const grey = Math.min(i, 31) * 8;
      context.fillStyle = `rgb(${grey}, ${grey}, ${grey})`;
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
  });
}

test.describe('App Preview video export', () => {
  test('a recording comes out frame for frame, each of its frames once', async ({ page }) => {
    await recordFramePixels(page, [MIDDLE_POINT]);
    const editor = new Editor(page);
    await editor.goto();
    test.skip(
      !(await page.evaluate(() => typeof VideoEncoder === 'function')),
      'This engine has no WebCodecs encoder, so it cannot export a video at all.'
    );
    await expect(editor.startDialog).toBeVisible();
    await waitForProjectStore(page);
    const clip = await greyRamp(page);
    await put(page, 'projects', {
      id: 'proj_ramp',
      name: 'Ramp',
      timestamp: new Date('2024-05-04T10:00:00.000Z'),
      projectData: [
        {
          id: 'artboard_ramp',
          name: 'Ramp',
          size: BOARD,
          backgroundColor: '#000000',
          zoom: 1,
          position: { x: 50, y: 50 },
          previewDurationSeconds: 1,
          elements: [{ id: 'ramp', type: 'video', name: 'Ramp', videoSrc: clip, durationSeconds: 2, position: { x: 0, y: 0 }, size: BOARD, rotation: 0, scale: 1 }],
        },
      ],
    });
    await editor.goto('/');
    await editor.startDialog.getByText('Ramp', { exact: true }).click();
    await expect(editor.startDialog).toBeHidden();

    await editor.chooseFromMenu(editor.exportButton, /App preview video/i);
    const dialog = page.getByRole('dialog').filter({ hasText: 'Export App Preview Video' });
    await dialog.getByRole('button', { name: 'Export Store-Ready With Text' }).click();
    await expect(page.getByText('Video exported', { exact: true }).first()).toBeVisible({ timeout: 120_000 });

    const frames = await page.evaluate(() => (window as unknown as { __framePixels: FramePixels[] }).__framePixels);
    expect(frames).toHaveLength(30);
    // Frame n of the video shows frame n of the recording: none twice, none left out.
    const shown = [...frames].sort((a, b) => a.timestamp - b.timestamp).map((frame) => Math.round(frame.pixels[0][0] / 8));
    expect(shown).toEqual(Array.from({ length: 30 }, (_, i) => i));
  });

  test('every layer lands in the frame where the board has it', async ({ page }) => {
    test.setTimeout(180_000);
    const ordered = await exportFrames(page, seedProject());
    const first = ordered[0];
    const last = ordered[ordered.length - 1];

    // The faded rectangle has not appeared yet at 0s, which shows these are the
    // export's own frames, read as they are drawn.
    expectColour(first.pixels[0], WHITE, `${SWATCHES[0].route} at 0s`);
    for (const [index, swatch] of SWATCHES.entries()) {
      expectColour(last.pixels[index], swatch.rgb, swatch.route);
    }
    expectColour(last.pixels[SWATCHES.length], WHITE, 'the background');
  });

  test('a see-through background comes out over white, as the PNG export and the editor show it', async ({ page }) => {
    test.setTimeout(180_000);
    const ordered = await exportFrames(page, seedProject('See-through Frames', 'rgba(255, 0, 0, 0.3)'));
    // Red at 30 percent over white. Over the frame's black it was 77, 0, 0.
    expectColour(ordered[ordered.length - 1].pixels[SWATCHES.length], [255, 178, 178], 'the background');
  });

  test('a gradient that goes see-through fades to white, as the PNG export and the editor show it', async ({ page }) => {
    test.setTimeout(180_000);
    const ordered = await exportFrames(
      page,
      seedProject('Fading Frames', { backgroundType: 'gradient', backgroundGradient: { color1: '#ff0000', color2: 'transparent', angle: 90 } })
    );
    // Half way across, red at half strength over white.
    expectColour(ordered[ordered.length - 1].pixels[SWATCHES.length + 1], [255, 128, 128], 'half way across the background');
  });

  // CSS mixes a gradient with a colour like these in another colour space, so
  // the frame is checked against the board's own PNG rather than a number.
  const fade = (colour: string) => ({ backgroundType: 'gradient', backgroundGradient: { color1: colour, color2: 'transparent', angle: 90 } });
  for (const [label, background, colour] of [
    ['a Display-P3 gradient that goes see-through', fade('color(display-p3 0.95 0.2 0.45)'), null],
    ['an OKLCH gradient that goes see-through', fade('oklch(0.65 0.2 25)'), null],
    // The board's own text colour, which a canvas, or a gradient drawn on its own, takes as black.
    ['a currentColor gradient that goes see-through', fade('currentColor'), null],
    ['a solid currentColor background', { backgroundType: 'solid', backgroundColor: 'currentColor' }, null],
    // Painted white in the PNG and the video alike until December 2026, so it's checked against its colour too.
    ['a solid hsl() background', { backgroundType: 'solid', backgroundColor: 'hsl(144 75% 40% / 65%)' }, [106, 205, 146] as Rgb],
  ] as const) {
    test(`${label} comes out in the video as in the PNG`, async ({ page }) => {
      test.setTimeout(180_000);
      await page.addInitScript(() => {
        (window as unknown as { __OSG_HEADLESS: boolean }).__OSG_HEADLESS = true;
      });
      const ordered = await exportFrames(page, seedProject(`${label.split(' ').slice(1, 3).join(' ')} Frames`, background));
      const last = ordered[ordered.length - 1];
      const pngAt = await page.evaluate(async (points) => {
        const osg = (window as unknown as { __osg: { mcp: (m: unknown) => Promise<{ result: { content: Array<{ type: string; data?: string }> } }> } }).__osg;
        const answer = await osg.mcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'export_png', arguments: { artboardId: 'artboard_video_frames', scale: 1, includeImage: true } } });
        const data = answer.result.content.find((part) => part.type === 'image')!.data!;
        const picture = new Image();
        picture.src = `data:image/png;base64,${data}`;
        await picture.decode();
        const canvas = document.createElement('canvas');
        canvas.width = picture.naturalWidth;
        canvas.height = picture.naturalHeight;
        const context = canvas.getContext('2d')!;
        context.drawImage(picture, 0, 0);
        return points.map((point) => Array.from(context.getImageData(point.x, point.y, 1, 1).data.slice(0, 3)));
      }, [BACKGROUND_POINT, MIDDLE_POINT]);
      const [nearFirst, middle] = pngAt as Rgb[];
      expectColour(last.pixels[SWATCHES.length], nearFirst, `near the first stop, against the PNG's ${nearFirst.join(', ')}`);
      expectColour(last.pixels[SWATCHES.length + 1], middle, `half way across, against the PNG's ${middle.join(', ')}`);
      if (colour) expectColour(last.pixels[SWATCHES.length + 1], colour, 'half way across, against the colour itself');
    });
  }

  test("a batch keeps an earlier video's font warning, and names every font", async ({ page, tauri, isDesktop }) => {
    test.setTimeout(240_000);
    const downloads: Download[] = [];
    page.on('download', (download) => downloads.push(download));

    const editor = new Editor(page);
    await editor.goto();
    test.skip(
      !(await page.evaluate(() => typeof VideoEncoder === 'function')),
      'This engine has no WebCodecs encoder, so it cannot export a video at all.'
    );
    await expect(editor.startDialog).toBeVisible();
    await waitForProjectStore(page);
    await put(page, 'projects', fontsProject());

    await editor.goto('/');
    await editor.startDialog.getByText('Video Fonts', { exact: true }).click();
    await expect(editor.startDialog).toBeHidden();
    await expect(editor.board(0).locator('[data-element-id="vf_outfit"]')).toBeVisible();

    await editor.chooseFromMenu(editor.exportButton, /App preview video/i);
    const dialog = page.getByRole('dialog').filter({ hasText: 'Export App Preview Video' });
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Export Styled Video' }).click();

    // The test browser gets nothing from the font service (installOfflineGuard),
    // so the first artboard's three families go out in the fallback font. The
    // second artboard has no text. Each file had a toast of its own, so the
    // second file's "Video exported" replaced the first file's warning, and
    // three fonts were named only as "3 fonts".
    const written = async () => (isDesktop ? (await tauri.files()).length : downloads.length);
    await expect.poll(written, { timeout: 180_000 }).toBe(2);
    const where = isDesktop ? '2 of 2 videos saved to /tmp/osg-e2e' : '2 of 2 videos downloaded';
    await expect(page.getByText('Lilita One, Outfit and Poppins did not load', { exact: true })).toBeVisible();
    // The artboard is called `Fonts: "A"?`. The download keeps that as
    // "Fonts___A__", and the warning names the file it kept.
    const saved = '01_Fonts___A___AppPreview.mp4';
    await expect(
      page.getByText(`${where}. "${saved}" has its text in a different font. Check your connection, then export again.`, {
        exact: true,
      })
    ).toBeVisible();
    await expect(page.getByText('Video exported', { exact: true })).toHaveCount(0);
    const names = isDesktop
      ? (await tauri.files()).map((file) => file.path.split('/').pop())
      : downloads.map((download) => download.suggestedFilename());
    expect(names).toContain(saved);
  });
});

/** Two App Preview artboards: text in three built-in fonts on the first, a shape alone on the second. */
function fontsProject() {
  const mover = (id: string) => ({
    id,
    type: 'shape',
    shapeType: 'rectangle',
    name: id,
    position: { x: 100, y: 1500 },
    size: { width: 300, height: 200 },
    rotation: 0,
    scale: 1,
    fillColor: '#2563EB',
    strokeColor: '#000000',
    strokeWidth: 0,
    // What makes the artboard an App Preview one.
    animation: { enter: 'fade', enterDelay: 0, enterDuration: 0.2 },
  });
  const words = (id: string, fontFamily: string, y: number) => ({
    id,
    type: 'text',
    name: fontFamily,
    position: { x: 80, y },
    size: { width: 726, height: 260 },
    rotation: 0,
    scale: 1,
    content: fontFamily,
    fontSize: 36,
    color: '#111827',
    fontFamily,
    fontWeight: '400',
    textAlign: 'left',
    lineHeight: 1.2,
  });
  const board = (id: string, name: string, x: number, elements: unknown[]) => ({
    id,
    name,
    size: BOARD,
    backgroundColor: '#FFFFFF',
    zoom: 1,
    position: { x, y: 50 },
    previewDurationSeconds: 1,
    elements,
  });
  return {
    id: 'proj_video_fonts',
    name: 'Video Fonts',
    timestamp: new Date('2024-05-04T10:00:00.000Z'),
    projectData: [
      board('artboard_video_fonts', 'Fonts: "A"?', 50, [
        words('vf_outfit', 'Outfit', 200),
        words('vf_lilita', 'Lilita One', 520),
        words('vf_poppins', 'Poppins', 840),
        mover('vf_mover_1'),
      ]),
      board('artboard_video_shapes', 'Shapes', 1036, [mover('vf_mover_2')]),
    ],
  };
}
