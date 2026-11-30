import { devices, type Browser, type BrowserContext } from '@playwright/test';
import { test, expect } from '../fixtures/test';
import { Editor } from '../helpers/editor';
import { HANDLE, NO_BLOBS, canStoreBlobsInIndexedDb, connectBluesky, openSocial, png, putSocialRows, section, serveBluesky, serveGists, socialRows, syncNow, wakeSender } from '../helpers/social';

// Social sync (src/lib/social/sync.ts) between two computers signed in to the
// same GitHub account: two browser contexts, each with its own storage, and
// one stand-in gist API they both read and write (tests/e2e/helpers/social.ts),
// as the person's real account would be.

const SESSION = JSON.stringify({ provider: 'github', account: { id: 'e2e-person', name: 'Test Person' }, accessToken: 'e2e-github-token' });
/** The second computer is a Mac (the first, Playwright's Desktop Chrome, says Windows), so the two have different names. */
const MAC_CHROME = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const FIRST = 'Windows, Chrome';
const SECOND = 'Mac, Chrome';
const APP_PASSWORD = 'abcd-efgh-ijkl-mnop';

async function signIn(context: BrowserContext): Promise<void> {
  await context.addInitScript((session) => window.localStorage.setItem('open-screenshot-generator.account', session), SESSION);
}

/** Another computer: its own storage, the same boot settings and offline guard as tests/e2e/fixtures/test.ts gives the first. */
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

interface PostLite {
  id: string;
  caption: string;
  at: number | null;
  workspaceId: string;
  syncAt?: number;
}

const posts = (page: import('@playwright/test').Page) => socialRows<PostLite>(page, 'posts');

test.describe('Social sync', () => {
  test.setTimeout(300_000);

  test('two computers: the calendar and its pictures reach the other, one sends, a handover moves that, and a late change never sends a post twice', async ({ page, context, browser, isDesktop }, testInfo) => {
    test.skip(isDesktop, "The desktop's HTTP stand-in answers by fixed rules; a gist both computers write needs the web project's page routes");

    const other = await secondComputer(browser, testInfo.project.use.baseURL);
    try {
      await signIn(context);
      await signIn(other);
      const gists = await serveGists([context, other]);
      const pageB = await other.newPage();
      const blueskyA = await serveBluesky(page, false);
      const blueskyB = await serveBluesky(pageB, false);
      const appA = new Editor(page);
      const appB = new Editor(pageB);
      await appA.goto();
      test.skip(!(await canStoreBlobsInIndexedDb(page)), NO_BLOBS);
      await appB.goto();

      // The first computer: an account, and a post for later with a picture.
      const viewA = await openSocial(page, appA);
      await connectBluesky(page, viewA);
      await viewA.getByTestId('social-new-post').click();
      const composer = page.getByTestId('social-composer');
      await composer.getByRole('button', { name: `@${HANDLE}` }).click();
      await composer.locator('#social-caption').fill('Made on the first computer');
      await composer.locator('input[type="file"][multiple]').first().setInputFiles([{ name: 'launch.png', mimeType: 'image/png', buffer: png(80, 160) }]);
      await expect(composer.getByTestId('social-media-tile')).toHaveCount(1, { timeout: 20_000 });
      await composer.getByRole('radio', { name: 'Set a time' }).click();
      await composer.getByTestId('social-schedule').click();
      await expect(composer).toBeHidden();
      expect((await syncNow(page, viewA)).state).toBe('done');
      await expect(viewA.getByTestId('social-sync-status')).toContainText('Synced with GitHub');

      // In the person's gists: a secret gist with this computer's document, another with the picture, and no sign-in.
      const folder = () => gists.gists().find((gist) => gist.description.includes('[open-screenshot-generator-sync:social]'));
      const filesGist = () => gists.gists().find((gist) => gist.description.includes('[open-screenshot-generator-sync:social:files]'));
      expect(Object.keys(folder()!.files).sort()).toEqual(['README.md', expect.stringMatching(/^device-c[a-z0-9]+\.json$/)]);
      expect(Object.keys(filesGist()!.files).sort()).toEqual(['README.md', expect.stringMatching(/^blob-.+\.b64$/)]);
      const written = [...Object.values(folder()!.files), ...Object.values(filesGist()!.files)].map((file) => file.content).join('\n');
      expect(written).toContain('Made on the first computer');
      expect(written).not.toContain(APP_PASSWORD);
      expect(written).not.toContain('accessJwt');
      const documentA = JSON.parse(Object.entries(folder()!.files).find(([name]) => name.startsWith('device-'))![1].content) as { tables: { accounts: Array<Record<string, unknown>> } };
      expect(documentA.tables.accounts).toHaveLength(1);
      expect(Object.keys(documentA.tables.accounts[0])).not.toContain('status');

      // The second computer syncs as Social opens: the first one's workspace, post and picture, and not a second "My workspace".
      const viewB = await openSocial(pageB, appB);
      await expect.poll(async () => (await posts(pageB)).map((post) => post.caption), { timeout: 30_000 }).toEqual(['Made on the first computer']);
      expect(await socialRows(pageB, 'workspaces')).toHaveLength(1);
      await expect.poll(async () => (await socialRows(pageB, 'blobs')).length, { timeout: 30_000 }).toBe(1);
      await expect(viewB.getByTestId('social-sender-note')).toContainText(`Posts in My workspace go out from ${FIRST}`);
      // Once both have heard each other, a sync with nothing new writes nothing: on GitHub each write is a revision kept for good.
      expect((await syncNow(page, viewA)).state).toBe('done');
      expect((await syncNow(pageB, viewB)).state).toBe('done');
      const writes = gists.documentWrites();
      expect((await syncNow(page, viewA)).state).toBe('done');
      expect((await syncNow(pageB, viewB)).state).toBe('done');
      expect(gists.documentWrites()).toBe(writes);

      await section(viewB, 'Accounts').click();
      await expect(viewB.getByTestId('social-account-elsewhere')).toBeVisible();
      expect(await socialRows(pageB, 'secrets')).toHaveLength(0);
      // Signed in here too, as the same account: so this computer could post, and still mustn't.
      await connectBluesky(pageB, viewB);
      await expect(viewB.getByTestId('social-account-elsewhere')).toHaveCount(0);
      expect(await socialRows(pageB, 'accounts')).toHaveLength(1);

      // A post made here to go out now is sent by the first computer, never by this one.
      await viewB.getByTestId('social-new-post').click();
      const composerB = pageB.getByTestId('social-composer');
      await composerB.getByRole('button', { name: `@${HANDLE}` }).click();
      await composerB.locator('#social-caption').fill('Made on the second computer');
      await composerB.getByRole('radio', { name: 'Post now' }).click();
      await composerB.getByTestId('social-schedule').click();
      await expect(pageB.getByText(`Posting from ${FIRST}`).first()).toBeVisible();
      await wakeSender(pageB);
      expect((await syncNow(pageB, viewB)).state).toBe('done');
      expect((await syncNow(page, viewA)).state).toBe('done');
      await expect.poll(async () => (await blueskyA.records()).map((record) => record.record.text), { timeout: 30_000 }).toEqual(['Made on the second computer']);
      expect(await blueskyB.records()).toEqual([]);
      expect((await syncNow(page, viewA)).state).toBe('done');
      expect((await syncNow(pageB, viewB)).state).toBe('done');
      const second = (await posts(pageB)).find((post) => post.caption === 'Made on the second computer')!;
      await expect.poll(async () => (await socialRows<{ postId: string; status: string }>(pageB, 'deliveries')).filter((row) => row.postId === second.id).map((row) => row.status)).toEqual(['posted']);

      // Changes made here before this computer heard the post went out, as they'd be written then: a new time
      // that's due now (a save, src/lib/social/store.ts savePost), and a Retry (retryDelivery). Neither may
      // send the post again.
      const stale = (await posts(pageB)).find((post) => post.id === second.id)!;
      const [sent] = await socialRows<Record<string, unknown> & { postId: string }>(pageB, 'deliveries');
      // Written straight to the database, so stamped here as the app's hooks would: by this computer.
      const deviceB = await pageB.evaluate(() => localStorage.getItem('osg.library.computer'));
      await putSocialRows(pageB, 'posts', [{ ...stale, at: Date.now() - 1_000, sentThrough: undefined, syncAt: Date.now(), syncBy: deviceB }]);
      await putSocialRows(pageB, 'deliveries', [{ ...sent, status: 'retrying', attempts: 0, nextTryAt: Date.now(), pendingAt: Date.now(), syncAt: Date.now(), syncBy: deviceB }]);
      expect((await syncNow(pageB, viewB)).state).toBe('done');
      expect((await syncNow(page, viewA)).state).toBe('done');
      await expect.poll(async () => (await socialRows<{ kind: string; title: string; postId?: string }>(page, 'notices')).filter((notice) => notice.kind === 'sync').map((notice) => [notice.title, notice.postId])).toEqual([['A change reached a post after it went out', second.id]]);
      expect((await posts(page)).find((post) => post.id === second.id)?.at).toBe(stale.at);
      expect((await socialRows<{ id: string; status: string }>(page, 'deliveries')).find((row) => row.id === sent.id)?.status).toBe('posted');
      // The first computer's own copies win back on this one.
      expect((await syncNow(pageB, viewB)).state).toBe('done');
      await expect.poll(async () => (await posts(pageB)).find((post) => post.id === second.id)?.at).toBe(stale.at);
      await expect.poll(async () => (await socialRows<{ id: string; status: string }>(pageB, 'deliveries')).find((row) => row.id === sent.id)?.status).toBe('posted');
      // The sender looks, a few seconds pass, and the post went out once.
      await wakeSender(page);
      await page.waitForTimeout(5_000);
      expect((await blueskyA.records()).map((record) => record.record.text)).toEqual(['Made on the second computer']);
      expect(await blueskyB.records()).toEqual([]);

      // Before the handover, this computer last heard of the post as a try that is due (the first computer's record
      // then, stamped by its clock running an hour fast), and the try went out on the first computer after that,
      // its clock set right by then: the record that it went out carries the earlier stamp. Written as a sync would.
      const record = (await socialRows<Record<string, unknown> & { id: string; syncBy: string }>(page, 'deliveries')).find((row) => row.id === sent.id)!;
      await putSocialRows(pageB, 'deliveries', [{ ...record, status: 'retrying', attempts: 1, pendingAt: Date.now() - 1_000, nextTryAt: Date.now() - 1_000, syncAt: Date.now() + 3_600_000 }]);
      await putSocialRows(page, 'deliveries', [{ ...record, status: 'posted', syncAt: Date.now() }]);

      // A handover: this computer asks, the first hands over at its next sync, and this one sends from then on.
      await section(viewB, 'Settings').click();
      await viewB.getByTestId('social-sync-sender').getByRole('button', { name: 'Send from this computer' }).click();
      await expect(viewB.getByTestId('social-sender-note')).toContainText(`Waiting for ${FIRST} to hand over`);
      expect((await syncNow(page, viewA)).state).toBe('done');
      await expect(page.getByText(`Posts in My workspace go out from ${SECOND} now`).first()).toBeVisible();
      await expect(viewA.getByTestId('social-sender-note')).toContainText(`go out from ${SECOND}`);
      expect((await syncNow(pageB, viewB)).state).toBe('done');
      await expect(viewB.getByTestId('social-sender-note')).toHaveCount(0);
      await expect(viewB.getByTestId('social-sync-sender')).toContainText('Posts in My workspace go out from this computer');
      // The record the handover brought says it went out: this computer believes it, and never tries again.
      expect((await socialRows<{ id: string; status: string }>(pageB, 'deliveries')).find((row) => row.id === sent.id)?.status).toBe('posted');
      await wakeSender(pageB);
      await pageB.waitForTimeout(3_000);
      expect(await blueskyB.records()).toEqual([]);

      // A post deleted on the first computer goes on the second too.
      await section(viewA, 'Calendar').click();
      await viewA.getByRole('radio', { name: 'List', exact: true }).click();
      // A post still to go out opens in the form, which has Delete.
      await viewA.getByText('Made on the first computer').first().click();
      await page.getByTestId('social-composer').getByRole('button', { name: 'Delete', exact: true }).click();
      await page.getByRole('dialog', { name: 'Delete this post?' }).getByRole('button', { name: 'Delete', exact: true }).click();
      await expect.poll(async () => (await posts(page)).map((post) => post.caption)).toEqual(['Made on the second computer']);
      expect((await syncNow(page, viewA)).state).toBe('done');
      expect((await syncNow(pageB, viewB)).state).toBe('done');
      await expect.poll(async () => (await posts(pageB)).map((post) => post.caption)).toEqual(['Made on the second computer']);
      // Its picture is still in the media library on both, as a deleted post's pictures are.
      expect(await socialRows(pageB, 'blobs')).toHaveLength(1);

      // Settled, with a post sent, a sign-in on each and a handover behind them, the two don't keep rewriting each other.
      expect((await syncNow(page, viewA)).state).toBe('done');
      expect((await syncNow(pageB, viewB)).state).toBe('done');
      const settled = gists.documentWrites();
      for (let round = 0; round < 2; round += 1) {
        expect((await syncNow(page, viewA)).state).toBe('done');
        expect((await syncNow(pageB, viewB)).state).toBe('done');
      }
      expect(gists.documentWrites()).toBe(settled);
      // Never read whole: a gist read so carries up to a megabyte of every file, pictures included.
      expect(gists.wholeReads(folder()!.description) + gists.wholeReads(filesGist()!.description)).toBe(0);
    } finally {
      await other.close();
    }
  });
});
