import type { Page } from '@playwright/test';
import { test, expect } from '../fixtures/test';

/**
 * Quick start (start/quickstart/): screenshots dropped in first, then the
 * designs that can hold them, each showing them in its frames.
 */

test.use({ actionTimeout: 30_000 });
test.describe.configure({ timeout: 180_000 });

/** A plain PNG of the given size, drawn in the page. */
async function pngOfSize(page: Page, width: number, height: number): Promise<Buffer> {
  const data = await page.evaluate(
    ([w, h]) => {
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const context = canvas.getContext('2d')!;
      context.fillStyle = '#1e3a5f';
      context.fillRect(0, 0, w, h);
      return canvas.toDataURL('image/png');
    },
    [width, height]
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
