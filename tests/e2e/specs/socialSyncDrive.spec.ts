import { devices, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { test, expect } from '../fixtures/test';
import { Editor } from '../helpers/editor';
import { HANDLE, NO_BLOBS, canStoreBlobsInIndexedDb, connectBluesky, openSocial, png, serveBluesky, serveDrive, socialRows, syncNow } from '../helpers/social';

// Social sync through Google Drive (googleDriveSyncRemote in
// src/lib/account/providers/googleDrive.ts): two browser contexts signed in to
// one stand-in Drive (tests/e2e/helpers/social.ts). socialSync.spec.ts runs
// the whole two-computer story through GitHub; this proves the Drive folder,
// its files and their bytes.

const MAC_CHROME = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

async function signIn(context: BrowserContext, session: string): Promise<void> {
  await context.addInitScript((value) => window.localStorage.setItem('open-screenshot-generator.account', value), session);
}

async function secondComputer(browser: Browser, baseURL: string | undefined): Promise<BrowserContext> {
  const context = await browser.newContext({ ...devices['Desktop Chrome'], userAgent: MAC_CHROME, viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 1, baseURL });
  await context.addInitScript(() => {
    window.localStorage.setItem('open-screenshot-generator.show-startup-tips', '0');
    window.localStorage.setItem('open-screenshot-generator.local-font-notice-dismissed', '1');
  });
  await context.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.protocol === 'data:' || url.protocol === 'blob:' || ['localhost', '127.0.0.1', '0.0.0.0'].includes(url.hostname)) return route.continue();
    return route.abort();
  });
  return context;
}

/** The size of each file's bytes in the Social database. */
function blobSizes(page: Page): Promise<number[]> {
  return page.evaluate(
    () =>
      new Promise<number[]>((resolve, reject) => {
        const open = indexedDB.open('OpenScreenshotGeneratorSocial');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const read = open.result.transaction('blobs', 'readonly').objectStore('blobs').getAll();
          read.onsuccess = () => {
            open.result.close();
            resolve((read.result as Array<{ blob: Blob }>).map((row) => row.blob.size));
          };
          read.onerror = () => reject(read.error);
        };
      })
  );
}

test.describe('Social sync through Google Drive', () => {
  test.setTimeout(240_000);

  test('a post and its picture reach the other computer through a Drive folder, and a sync with nothing new uploads nothing', async ({ page, context, browser, isDesktop }, testInfo) => {
    test.skip(isDesktop, "The desktop's HTTP stand-in answers by fixed rules; a Drive both computers write needs the web project's page routes");
    // Google tokens on the web last an hour; this one is good for the test.
    const session = JSON.stringify({ provider: 'google', account: { id: 'e2e-google-person', name: 'Test Person' }, accessToken: 'e2e-google-token', expiresAt: Date.now() + 24 * 60 * 60_000 });
    const other = await secondComputer(browser, testInfo.project.use.baseURL);
    try {
      await signIn(context, session);
      await signIn(other, session);
      const drive = await serveDrive([context, other]);
      const pageB = await other.newPage();
      await serveBluesky(page, false);
      await serveBluesky(pageB, false);
      const appA = new Editor(page);
      await appA.goto();
      test.skip(!(await canStoreBlobsInIndexedDb(page)), NO_BLOBS);

      const picture = png(80, 160);
      const viewA = await openSocial(page, appA);
      await connectBluesky(page, viewA);
      await viewA.getByTestId('social-new-post').click();
      const composer = page.getByTestId('social-composer');
      await composer.getByRole('button', { name: `@${HANDLE}` }).click();
      await composer.locator('#social-caption').fill('Through Google Drive');
      await composer.locator('input[type="file"][multiple]').first().setInputFiles([{ name: 'launch.png', mimeType: 'image/png', buffer: picture }]);
      await expect(composer.getByTestId('social-media-tile')).toHaveCount(1, { timeout: 20_000 });
      await composer.getByRole('radio', { name: 'Set a time' }).click();
      await composer.getByTestId('social-schedule').click();
      await expect(composer).toBeHidden();
      const status = await syncNow(page, viewA);
      expect([status.state, status.place]).toEqual(['done', 'Google Drive']);
      await expect(viewA.getByTestId('social-sync-status')).toContainText('Synced with Google Drive');

      // One folder at the top of the person's Drive, found by the app's own mark, with a document and the picture's bytes.
      const folders = drive.files().filter((file) => file.appProperties?.absSync === 'social');
      expect(folders.map((folder) => [folder.name, folder.parents, folder.mimeType])).toEqual([['Open Screenshot Generator social', ['root'], 'application/vnd.google-apps.folder']]);
      const inside = () => drive.files().filter((file) => file.parents.includes(folders[0].id) && !file.trashed);
      expect(inside().map((file) => file.name).sort()).toEqual([expect.stringMatching(/^blob__media_/), expect.stringMatching(/^device-c[a-z0-9]+\.json$/)]);
      expect(inside().find((file) => file.name.startsWith('blob__'))!.body.equals(picture)).toBe(true);
      const document = inside().find((file) => file.name.startsWith('device-'))!;
      expect(document.body.toString()).toContain('Through Google Drive');
      expect(document.body.toString()).not.toContain('abcd-efgh-ijkl-mnop');

      // The other computer: the post, and the picture byte for byte.
      const appB = new Editor(pageB);
      await appB.goto();
      const viewB = await openSocial(pageB, appB);
      await expect.poll(async () => (await socialRows<{ caption: string }>(pageB, 'posts')).map((post) => post.caption), { timeout: 30_000 }).toEqual(['Through Google Drive']);
      await expect.poll(() => blobSizes(pageB), { timeout: 30_000 }).toEqual([picture.length]);
      await expect(viewB.getByTestId('social-sender-note')).toContainText('go out from Windows, Chrome');

      // Both heard each other: another round uploads nothing, so the files' versions stay.
      expect((await syncNow(page, viewA)).state).toBe('done');
      expect((await syncNow(pageB, viewB)).state).toBe('done');
      const versions = () => inside().map((file) => `${file.name}:${file.version}`).sort();
      const settled = versions();
      expect((await syncNow(page, viewA)).state).toBe('done');
      expect((await syncNow(pageB, viewB)).state).toBe('done');
      expect(versions()).toEqual(settled);

      // A change on the second computer reaches the first.
      await viewB.getByTestId('social-new-post').click();
      const composerB = pageB.getByTestId('social-composer');
      await composerB.locator('#social-caption').fill('A draft from the second computer');
      await composerB.getByRole('button', { name: 'Save draft' }).click();
      await expect(composerB).toBeHidden();
      expect((await syncNow(pageB, viewB)).state).toBe('done');
      expect((await syncNow(page, viewA)).state).toBe('done');
      await expect.poll(async () => (await socialRows<{ caption: string }>(page, 'posts')).map((post) => post.caption).sort()).toEqual(['A draft from the second computer', 'Through Google Drive']);
      // A document read before and changed since is read again: the first computer's next change reaches the second.
      await viewA.getByTestId('social-new-post').click();
      await composer.locator('#social-caption').fill('A second draft from the first computer');
      await composer.getByRole('button', { name: 'Save draft' }).click();
      await expect(composer).toBeHidden();
      expect((await syncNow(page, viewA)).state).toBe('done');
      expect((await syncNow(pageB, viewB)).state).toBe('done');
      await expect.poll(async () => (await socialRows<{ caption: string }>(pageB, 'posts')).map((post) => post.caption).sort()).toEqual(['A draft from the second computer', 'A second draft from the first computer', 'Through Google Drive']);
      // Each computer's document is one file, written over in place, never a second file of the same name.
      const names = inside().map((file) => file.name);
      expect(names.filter((name) => name.startsWith('device-'))).toHaveLength(2);
      expect(new Set(names).size).toBe(names.length);
    } finally {
      await other.close();
    }
  });
});
