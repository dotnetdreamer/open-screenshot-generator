import type { Page } from '@playwright/test';
import { test, expect } from '../fixtures/test';

/**
 * Quick start (start/quickstart/): screenshots dropped in first, then the
 * designs that can hold them, each showing them in its frames.
 */

test.use({ actionTimeout: 30_000 });
test.describe.configure({ timeout: 180_000 });

/** A plain PNG of the given size and colour, drawn in the page. */
async function pngOfSize(page: Page, width: number, height: number, color = '#1e3a5f'): Promise<Buffer> {
  const data = await page.evaluate(
    ([w, h, fill]) => {
      const canvas = document.createElement('canvas');
      canvas.width = Number(w);
      canvas.height = Number(h);
      const context = canvas.getContext('2d')!;
      context.fillStyle = String(fill);
      context.fillRect(0, 0, Number(w), Number(h));
      return canvas.toDataURL('image/png');
    },
    [width, height, color]
  );
  return Buffer.from(data.split(',')[1], 'base64');
}

test('an Apple Watch screenshot is offered only designs with a watch, even when the search names another', async ({ app, page }) => {
  await app.startDialog.getByRole('button', { name: /Drop your screenshots/i }).click();
  const dialog = page.getByRole('dialog').filter({ hasText: 'Start from your screenshots' });
  const dingly = dialog.getByRole('heading', { name: 'Dingly Reminders', level: 4 });

  // The search goes in first, while the designs are still plain pictures: a
  // deck of live boards with 3D frames keeps headless Chromium too busy for
  // the box to take typing within the time limit. With nothing uploaded, the
  // search finds Dingly Reminders to start from.
  await dialog.getByLabel('App category or keywords').fill('Dingly');
  await expect(dingly).toBeVisible({ timeout: 30_000 });

  // The 46mm Apple Watch's screenshot size. Dingly Reminders has phones only:
  // it stayed first with "Fits 0 of 1", and Use opened its demo screens with
  // the watch screenshot left out.
  const chooser = page.waitForEvent('filechooser');
  await dialog.getByRole('button', { name: 'Choose files', exact: true }).click();
  await (await chooser).setFiles({ name: 'watch.png', mimeType: 'image/png', buffer: await pngOfSize(page, 410, 502) });
  await expect(dialog.getByText('Your screenshots, in these designs')).toBeVisible();
  await expect(dialog.getByRole('heading', { name: 'Peakready Athlete Training', level: 4 })).toBeVisible({ timeout: 30_000 });
  await expect(dingly).toHaveCount(0);
  await expect(dialog.getByText(/^Fits 0 of /)).toHaveCount(0);
});

test("a design's badge sits under its boards, not on a headline", async ({ app, page }) => {
  await app.startDialog.getByRole('button', { name: /Drop your screenshots/i }).click();
  const dialog = page.getByRole('dialog').filter({ hasText: 'Start from your screenshots' });
  await dialog.getByLabel('App category or keywords').fill('Stepjam');
  await expect(dialog.getByRole('heading', { name: 'Stepjam Step Clubs', level: 4 })).toBeVisible({ timeout: 30_000 });

  // Three phone screenshots, each its own colour (the same picture twice is
  // taken once): Stepjam holds all three, and its badge sat in the top right
  // corner of the boards, over the third board's headline.
  const files = [];
  for (const [n, color] of [[1, '#1e3a5f'], [2, '#5f1e3a'], [3, '#3a5f1e']] as const) {
    files.push({ name: `screen-${n}.png`, mimeType: 'image/png', buffer: await pngOfSize(page, 1206, 2622, color) });
  }
  const chooser = page.waitForEvent('filechooser');
  await dialog.getByRole('button', { name: 'Choose files', exact: true }).click();
  await (await chooser).setFiles(files);
  await expect(dialog.getByText('Your screenshots, in these designs')).toBeVisible();

  // `has` looks inside each card, so its locator starts from the page, not the dialog.
  const card = dialog.locator('[role="button"]').filter({ has: page.getByRole('heading', { name: 'Stepjam Step Clubs', level: 4 }) });
  const boards = card.locator('[data-artboard-surface]');
  await expect(boards.first()).toBeVisible({ timeout: 60_000 });
  // The badge comes before the reasons, which repeated its words until now.
  const badge = card.getByText('Holds all 3', { exact: true }).first();
  await expect(badge).toBeVisible();
  const badgeBox = (await badge.boundingBox())!;
  for (const board of await boards.all()) {
    const box = (await board.boundingBox())!;
    const across = Math.min(box.x + box.width, badgeBox.x + badgeBox.width) - Math.max(box.x, badgeBox.x);
    const down = Math.min(box.y + box.height, badgeBox.y + badgeBox.height) - Math.max(box.y, badgeBox.y);
    expect(across > 0 && down > 0, `the badge at ${JSON.stringify(badgeBox)} is on a board at ${JSON.stringify(box)}`).toBe(false);
  }
});

test("a design's card draws what crosses the seam between two boards", async ({ app, page }) => {
  await app.startDialog.getByRole('button', { name: /Drop your screenshots/i }).click();
  const dialog = page.getByRole('dialog').filter({ hasText: 'Start from your screenshots' });
  await dialog.getByLabel('App category or keywords').fill('Tickrow');
  await expect(dialog.getByRole('heading', { name: 'Tickrow Tasks', level: 4 })).toBeVisible({ timeout: 30_000 });

  const files = [];
  for (const [n, color] of [[1, '#1e3a5f'], [2, '#5f1e3a'], [3, '#3a5f1e']] as const) {
    files.push({ name: `screen-${n}.png`, mimeType: 'image/png', buffer: await pngOfSize(page, 1206, 2622, color) });
  }
  const chooser = page.waitForEvent('filechooser');
  await dialog.getByRole('button', { name: 'Choose files', exact: true }).click();
  await (await chooser).setFiles(files);
  await expect(dialog.getByText('Your screenshots, in these designs')).toBeVisible();

  const card = dialog.locator('[role="button"]').filter({ has: page.getByRole('heading', { name: 'Tickrow Tasks', level: 4 }) });
  const first = card.locator('[data-artboard-surface]').first();
  await expect(first).toBeVisible({ timeout: 60_000 });
  await first.scrollIntoViewIfNeeded();

  // Tickrow's second phone starts 380 px before its own board, so its left
  // edge shows on the first board's light ground, right of the student
  // picture. The card drew each board with only its own layers, and that
  // slice was missing there while the editor and the export showed it. The
  // point is inside the phone's screen, which holds one of the dark
  // screenshots above.
  const shot = (await first.screenshot()).toString('base64');
  const pixel = await page.evaluate(async (png) => {
    const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob());
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext('2d')!;
    context.drawImage(bitmap, 0, 0);
    const x = Math.round((bitmap.width * 1106) / 1206);
    const y = Math.round((bitmap.height * 1800) / 2622);
    return Array.from(context.getImageData(x, y, 1, 1).data);
  }, shot);
  // The board's ground is #F2F2F5.
  expect(pixel[0] + pixel[1] + pixel[2], `the first board shows ${pixel} where the next board's phone reaches in`).toBeLessThan(400);
});
