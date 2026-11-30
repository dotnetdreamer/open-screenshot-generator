import { devices, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { test, expect } from '../fixtures/test';
import { Editor } from '../helpers/editor';
import { HANDLE, NO_BLOBS, canStoreBlobsInIndexedDb, connectBluesky, openSocial, png, putSocialRows, section, serveBluesky, serveGists, socialRows, syncNow } from '../helpers/social';
import type { Locator } from '@playwright/test';

// What Social sync must never do (src/lib/social/sync.ts): copy one account's
// calendar into another unasked, hold up a post while GitHub is slow, bring
// back a post deleted while it ran, write to a public gist, or split two
// computers that synced for the first time at once. Each was found by an
// outside audit; each test fails on the code before its fix.

const MAC_CHROME = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const DOCUMENTS_TAG = '[open-screenshot-generator-sync:social]';

function session(token: string, name: string): string {
  return JSON.stringify({ provider: 'github', account: { id: `id-${token}`, name }, accessToken: token });
}

/** Signs this browser in as `name` (a GitHub stand-in account of its own), for every page load from now on. */
async function signIn(context: BrowserContext, token: string, name: string): Promise<void> {
  await context.addInitScript((value) => window.localStorage.setItem('open-screenshot-generator.account', value), session(token, name));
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

async function draft(page: Page, view: Locator, caption: string): Promise<void> {
  await section(view, 'Calendar').click();
  await view.getByTestId('social-new-post').click();
  const composer = page.getByTestId('social-composer');
  await composer.locator('#social-caption').fill(caption);
  await composer.getByRole('button', { name: 'Save draft' }).click();
  await expect(composer).toBeHidden();
}

const captions = async (page: Page) => (await socialRows<{ caption: string }>(page, 'posts')).map((post) => post.caption).sort();

const vaultText = async (target: Page) => (await socialRows<{ name: string; text: string }>(target, 'vault')).map((item) => item.text);

/** Adds the Vault's "Weekly plan" (name null), or changes it, through its dialog. */
async function saveVault(target: Page, view: Locator, name: string | null, text: string): Promise<void> {
  await section(view, 'Vault').click();
  await (name ? view.getByRole('button', { name: `Change ${name}` }) : view.getByRole('button', { name: 'Add to the Vault' })).click();
  const dialog = target.getByRole('dialog');
  if (!name) await dialog.getByPlaceholder('Name, such as Launch hashtags').fill('Weekly plan');
  await dialog.locator('textarea').fill(text);
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(dialog).toBeHidden();
}

/** Opens a draft from the calendar's list and saves it with new words, as the form does. */
async function changeCaption(page: Page, view: Locator, from: string, to: string): Promise<void> {
  await section(view, 'Calendar').click();
  await view.getByRole('radio', { name: 'List', exact: true }).click();
  await view.getByText(from).first().click();
  const composer = page.getByTestId('social-composer');
  await composer.locator('#social-caption').fill(to);
  await composer.getByRole('button', { name: 'Save draft' }).click();
  await expect(composer).toBeHidden();
}

const syncState = (page: Page) => page.evaluate(() => (JSON.parse(localStorage.getItem('open-screenshot-generator.social.sync.status') ?? '{}') as { state?: string }).state);

/**
 * Deletes a post in this page's Social database the moment a sync has read
 * this computer's rows (the deletions are the last it reads), the deletion
 * noted in the same transaction: as the person deleting it then would.
 * Runs in the page; armed by `window.__deleteAfterRead = { postId }`.
 */
function deleteAfterRead(): void {
  const original = IDBDatabase.prototype.transaction;
  IDBDatabase.prototype.transaction = function (this: IDBDatabase, names: string | string[], mode?: IDBTransactionMode, options?: IDBTransactionOptions) {
    const made = original.call(this, names, mode, options);
    const plan = (window as unknown as { __deleteAfterRead?: { postId: string; done?: boolean; committed?: boolean } }).__deleteAfterRead;
    const stores = typeof names === 'string' ? [names] : Array.from(names);
    if (plan && !plan.done && this.name === 'OpenScreenshotGeneratorSocial' && (mode ?? 'readonly') === 'readonly' && stores.length === 1 && stores[0] === 'tombstones') {
      plan.done = true;
      const deletion = original.call(this, ['posts', 'tombstones'], 'readwrite');
      deletion.objectStore('posts').delete(plan.postId);
      deletion.objectStore('tombstones').put({ key: `posts${String.fromCharCode(0)}${plan.postId}`, table: 'posts', id: plan.postId, at: Date.now() });
      deletion.oncomplete = () => {
        plan.committed = true;
      };
    }
    return made;
  } as typeof IDBDatabase.prototype.transaction;
}

/** Clicks Sync now and returns at once, for a sync that is meant to be held up. */
async function startSync(view: Locator): Promise<void> {
  await section(view, 'Settings').click();
  const button = view.getByTestId('social-sync').getByRole('button', { name: 'Sync now' });
  await expect(button).toBeEnabled({ timeout: 30_000 });
  await button.click();
}

test.describe('Social sync never', () => {
  test.setTimeout(240_000);

  test.beforeEach(({ isDesktop }) => {
    test.skip(isDesktop, "The desktop's HTTP stand-in answers by fixed rules; a gist both computers write needs the web project's page routes");
  });

  test("copies one account's calendar into another unasked: signed in with another, it waits until the person says so", async ({ page, context }) => {
    const gists = await serveGists([context]);
    await page.goto('/');
    await page.evaluate((value) => window.localStorage.setItem('open-screenshot-generator.account', value), session('token-a', 'Person A'));
    const app = new Editor(page);
    await app.goto();
    let view = await openSocial(page, app);
    await draft(page, view, "Person A's plan");
    expect((await syncNow(page, view)).state).toBe('done');
    expect(gists.gists('token-a').filter((gist) => gist.description.includes(DOCUMENTS_TAG))).toHaveLength(1);

    // The same computer, signed in with another GitHub account.
    await page.evaluate((value) => window.localStorage.setItem('open-screenshot-generator.account', value), session('token-b', 'Person B'));
    await app.goto();
    view = await openSocial(page, app);
    await section(view, 'Settings').click();
    const choose = view.getByTestId('social-sync-choose');
    await expect(choose).toBeVisible({ timeout: 30_000 });
    await expect(choose).toContainText('Social on this computer is kept in sync with Person A');
    // Nothing reached Person B's gists, whatever the background sync tried meanwhile.
    expect(gists.gists('token-b')).toEqual([]);

    await choose.getByRole('button', { name: 'Copy it to Person B' }).click();
    await expect.poll(() => gists.gists('token-b').filter((gist) => gist.description.includes(DOCUMENTS_TAG)).length, { timeout: 30_000 }).toBe(1);
    const copied = gists.gists('token-b').find((gist) => gist.description.includes(DOCUMENTS_TAG))!;
    expect(Object.values(copied.files).map((file) => file.content).join('\n')).toContain("Person A's plan");
  });

  test('holds up a post while GitHub is slow: a stuck sync never keeps the sender waiting', async ({ page, context }) => {
    const gists = await serveGists([context]);
    await signIn(context, 'token-a', 'Person A');
    const bluesky = await serveBluesky(page, false);
    const app = new Editor(page);
    await app.goto();
    const view = await openSocial(page, app);
    await connectBluesky(page, view);
    await draft(page, view, 'Something to sync');
    expect((await syncNow(page, view)).state).toBe('done');

    // GitHub stops answering, with a sync under way.
    gists.hold(/api\.github\.com/);
    await startSync(view);
    await expect.poll(() => page.evaluate(() => (JSON.parse(localStorage.getItem('open-screenshot-generator.social.sync.status') ?? '{}') as { state?: string }).state)).toBe('syncing');
    await section(view, 'Calendar').click();
    await view.getByTestId('social-new-post').click();
    const composer = page.getByTestId('social-composer');
    await composer.getByRole('button', { name: `@${HANDLE}` }).click();
    await composer.locator('#social-caption').fill('Goes out while GitHub is stuck');
    await composer.getByRole('radio', { name: 'Post now' }).click();
    await composer.getByTestId('social-schedule').click();
    await expect.poll(async () => (await bluesky.records()).map((record) => record.record.text), { timeout: 30_000 }).toEqual(['Goes out while GitHub is stuck']);
    gists.release();
  });

  test('brings back a post deleted while a sync was reading the other computers', async ({ page, context, browser }, testInfo) => {
    const other = await secondComputer(browser, testInfo.project.use.baseURL);
    try {
      const gists = await serveGists([context, other]);
      await signIn(context, 'token-a', 'Person A');
      await signIn(other, 'token-a', 'Person A');
      const appA = new Editor(page);
      await appA.goto();
      const viewA = await openSocial(page, appA);
      await draft(page, viewA, 'To be deleted');
      expect((await syncNow(page, viewA)).state).toBe('done');
      const pageB = await other.newPage();
      const appB = new Editor(pageB);
      await appB.goto();
      const viewB = await openSocial(pageB, appB);
      await expect.poll(() => captions(pageB), { timeout: 30_000 }).toEqual(['To be deleted']);
      expect((await syncNow(pageB, viewB)).state).toBe('done');

      // The first computer reads the second's document, slowly; the post is deleted meanwhile.
      gists.hold(/gist\.githubusercontent\.com\/.*device-/);
      await startSync(viewA);
      await expect.poll(() => page.evaluate(() => (JSON.parse(localStorage.getItem('open-screenshot-generator.social.sync.status') ?? '{}') as { state?: string }).state)).toBe('syncing');
      await section(viewA, 'Calendar').click();
      await viewA.getByRole('radio', { name: 'List', exact: true }).click();
      await viewA.getByText('To be deleted').first().click();
      await page.getByTestId('social-composer').getByRole('button', { name: 'Delete', exact: true }).click();
      await page.getByRole('dialog', { name: 'Delete this post?' }).getByRole('button', { name: 'Delete', exact: true }).click();
      await expect.poll(() => captions(page)).toEqual([]);
      gists.release();
      await expect.poll(() => page.evaluate(() => (JSON.parse(localStorage.getItem('open-screenshot-generator.social.sync.status') ?? '{}') as { state?: string }).state), { timeout: 30_000 }).toBe('done');

      // The next syncs, here and there: it stays deleted on both.
      expect((await syncNow(page, viewA)).state).toBe('done');
      expect(await captions(page)).toEqual([]);
      expect((await syncNow(pageB, viewB)).state).toBe('done');
      expect((await syncNow(page, viewA)).state).toBe('done');
      expect(await captions(page)).toEqual([]);
      await expect.poll(() => captions(pageB)).toEqual([]);
    } finally {
      await other.close();
    }
  });

  test('loses a change made on one computer to a post that came from the other', async ({ page, context, browser }, testInfo) => {
    const other = await secondComputer(browser, testInfo.project.use.baseURL);
    try {
      await serveGists([context, other]);
      await signIn(context, 'token-a', 'Person A');
      await signIn(other, 'token-a', 'Person A');
      const appA = new Editor(page);
      await appA.goto();
      const viewA = await openSocial(page, appA);
      await draft(page, viewA, 'Plan from the first computer');
      expect((await syncNow(page, viewA)).state).toBe('done');
      const pageB = await other.newPage();
      const appB = new Editor(pageB);
      await appB.goto();
      const viewB = await openSocial(pageB, appB);
      await expect.poll(() => captions(pageB), { timeout: 30_000 }).toEqual(['Plan from the first computer']);

      // The post as this computer got it from the sync, changed and saved here (the form saves the whole post).
      await section(viewB, 'Calendar').click();
      await viewB.getByRole('radio', { name: 'List', exact: true }).click();
      await viewB.getByText('Plan from the first computer').first().click();
      const composer = pageB.getByTestId('social-composer');
      await composer.locator('#social-caption').fill('Edited on the second computer');
      await composer.getByRole('button', { name: 'Save draft' }).click();
      await expect(composer).toBeHidden();
      const deviceB = await pageB.evaluate(() => localStorage.getItem('osg.library.computer'));
      const [edited] = await socialRows<{ caption: string; syncBy?: string }>(pageB, 'posts');
      // Stamped as a change made here, not taken for the sync's own write.
      expect([edited.caption, edited.syncBy]).toEqual(['Edited on the second computer', deviceB]);
      expect((await syncNow(pageB, viewB)).state).toBe('done');
      expect((await syncNow(page, viewA)).state).toBe('done');
      await expect.poll(() => captions(page)).toEqual(['Edited on the second computer']);
    } finally {
      await other.close();
    }
  });

  test('loses a change saved here to something a sync changed here before', async ({ page, context, browser }, testInfo) => {
    const other = await secondComputer(browser, testInfo.project.use.baseURL);
    try {
      await serveGists([context, other]);
      await signIn(context, 'token-a', 'Person A');
      await signIn(other, 'token-a', 'Person A');
      const appA = new Editor(page);
      await appA.goto();
      const viewA = await openSocial(page, appA);
      await saveVault(page, viewA, null, 'First words');
      expect((await syncNow(page, viewA)).state).toBe('done');
      const pageB = await other.newPage();
      const appB = new Editor(pageB);
      await appB.goto();
      const viewB = await openSocial(pageB, appB);
      await expect.poll(() => vaultText(pageB), { timeout: 30_000 }).toEqual(['First words']);

      // Changed on the first computer, so the second's copy is one a sync wrote over.
      await saveVault(page, viewA, 'Weekly plan', 'Second words');
      expect((await syncNow(page, viewA)).state).toBe('done');
      expect((await syncNow(pageB, viewB)).state).toBe('done');
      await expect.poll(() => vaultText(pageB)).toEqual(['Second words']);

      // Saved again here: a change made here, stamped as one, that reaches the first computer.
      await saveVault(pageB, viewB, 'Weekly plan', 'A third set of words');
      const deviceB = await pageB.evaluate(() => localStorage.getItem('osg.library.computer'));
      const [item] = await socialRows<{ text: string; syncBy?: string; syncAt?: number }>(pageB, 'vault');
      expect([item.text, item.syncBy, typeof item.syncAt]).toEqual(['A third set of words', deviceB, 'number']);
      expect((await syncNow(pageB, viewB)).state).toBe('done');
      expect((await syncNow(page, viewA)).state).toBe('done');
      await expect.poll(() => vaultText(page)).toEqual(['A third set of words']);
    } finally {
      await other.close();
    }
  });

  test('writes to a public gist, or splits two computers whose first syncs ran at once', async ({ page, context, browser }, testInfo) => {
    const other = await secondComputer(browser, testInfo.project.use.baseURL);
    try {
      const gists = await serveGists([context, other]);
      await signIn(context, 'token-a', 'Person A');
      await signIn(other, 'token-a', 'Person A');
      // A public gist that happens to carry the tag: nothing synced may land there.
      const publicGist = gists.seed('token-a', { description: `Open Screenshot Generator social ${DOCUMENTS_TAG}`, public: true, files: { 'README.md': 'Public' }, ago: 3 * 86_400_000 });
      // Both first syncs make their gist at the same moment: two secret gists. Held from the start, so neither
      // makes its gist before the other has asked, however long the second computer takes to open.
      gists.hold(/api\.github\.com\/gists$/);
      const appA = new Editor(page);
      await appA.goto();
      const viewA = await openSocial(page, appA);
      await draft(page, viewA, 'From the first computer');
      await startSync(viewA);
      const pageB = await other.newPage();
      const appB = new Editor(pageB);
      await appB.goto();
      const viewB = await openSocial(pageB, appB);
      await draft(pageB, viewB, 'From the second computer');
      await startSync(viewB);
      await expect.poll(() => gists.heldCount(), { timeout: 30_000 }).toBe(2);
      gists.release();
      const secret = () => gists.gists('token-a').filter((gist) => !gist.public && gist.description.includes(DOCUMENTS_TAG));
      await expect.poll(() => secret().length, { timeout: 30_000 }).toBe(2);
      await expect.poll(() => page.evaluate(() => (JSON.parse(localStorage.getItem('open-screenshot-generator.social.sync.status') ?? '{}') as { state?: string }).state), { timeout: 30_000 }).toBe('done');
      await expect.poll(() => pageB.evaluate(() => (JSON.parse(localStorage.getItem('open-screenshot-generator.social.sync.status') ?? '{}') as { state?: string }).state), { timeout: 30_000 }).toBe('done');

      // Each reads the other's first document, wherever it went, and from then on both write to the oldest gist:
      // the newer one stays as the race left it.
      const newerAfterRace = JSON.stringify(secret()[1].files);
      // As if the newer one were written last: GitHub lists it first, and the oldest must still win.
      gists.touch(secret()[1].id);
      for (let round = 0; round < 2; round += 1) {
        expect((await syncNow(page, viewA)).state).toBe('done');
        expect((await syncNow(pageB, viewB)).state).toBe('done');
      }
      expect(await captions(page)).toEqual(['From the first computer', 'From the second computer']);
      expect(await captions(pageB)).toEqual(['From the first computer', 'From the second computer']);
      const [oldest, newer] = secret();
      expect(Object.keys(oldest.files).filter((name) => name.startsWith('device-'))).toHaveLength(2);
      expect(JSON.stringify(newer.files)).toBe(newerAfterRace);
      // The public gist is as it was made.
      expect(gists.gists('token-a').find((gist) => gist.id === publicGist)!.files).toEqual({ 'README.md': { content: 'Public' } });
    } finally {
      await other.close();
    }
  });
});

// The fifth outside audit (2026-11-30): each test fails on the code before its fix.
test.describe('Social sync never, when a sync stops or races', () => {
  test.setTimeout(240_000);

  test.beforeEach(({ isDesktop }) => {
    test.skip(isDesktop, "The desktop's HTTP stand-in answers by fixed rules; a gist both computers write needs the web project's page routes");
  });

  test("copies one account's calendar into another after a first sync that brought it here and then stopped", async ({ page, context, browser }, testInfo) => {
    const other = await secondComputer(browser, testInfo.project.use.baseURL);
    try {
      const gists = await serveGists([context, other]);
      // Person A's other computer, with a plan in their gists.
      await signIn(other, 'token-a', 'Person A');
      const pageB = await other.newPage();
      const appB = new Editor(pageB);
      await appB.goto();
      const viewB = await openSocial(pageB, appB);
      await draft(pageB, viewB, "Person A's plan");
      expect((await syncNow(pageB, viewB)).state).toBe('done');

      // This computer's first sync as Person A brings the plan here, then can't write its own document.
      gists.fail(/^PATCH https:\/\/api\.github\.com\/gists\//);
      await page.goto('/');
      await page.evaluate((value) => window.localStorage.setItem('open-screenshot-generator.account', value), session('token-a', 'Person A'));
      const app = new Editor(page);
      await app.goto();
      let view = await openSocial(page, app);
      await expect.poll(() => captions(page), { timeout: 30_000 }).toEqual(["Person A's plan"]);
      await expect.poll(() => syncState(page), { timeout: 30_000 }).toBe('failed');

      // Signed in with another GitHub account next: it waits, and nothing reaches Person B's gists.
      await page.evaluate((value) => window.localStorage.setItem('open-screenshot-generator.account', value), session('token-b', 'Person B'));
      await app.goto();
      view = await openSocial(page, app);
      await section(view, 'Settings').click();
      const choose = view.getByTestId('social-sync-choose');
      await expect(choose).toBeVisible({ timeout: 30_000 });
      await expect(choose).toContainText('Social on this computer is kept in sync with Person A');
      expect(gists.gists('token-b')).toEqual([]);
    } finally {
      await other.close();
    }
  });

  test('brings back a post deleted after the sync read the rows here and before it wrote them', async ({ page, context, browser }, testInfo) => {
    const other = await secondComputer(browser, testInfo.project.use.baseURL);
    try {
      await serveGists([context, other]);
      await signIn(context, 'token-a', 'Person A');
      await signIn(other, 'token-a', 'Person A');
      await page.addInitScript(deleteAfterRead);
      const appA = new Editor(page);
      await appA.goto();
      const viewA = await openSocial(page, appA);
      await draft(page, viewA, 'To be deleted');
      expect((await syncNow(page, viewA)).state).toBe('done');
      const pageB = await other.newPage();
      const appB = new Editor(pageB);
      await appB.goto();
      const viewB = await openSocial(pageB, appB);
      await expect.poll(() => captions(pageB), { timeout: 30_000 }).toEqual(['To be deleted']);
      // Changed on the second computer, so the first one's next sync brings a newer version of it.
      await changeCaption(pageB, viewB, 'To be deleted', 'Changed on the second computer');
      expect((await syncNow(pageB, viewB)).state).toBe('done');

      const [post] = await socialRows<{ id: string }>(page, 'posts');
      await page.evaluate((postId) => {
        (window as unknown as { __deleteAfterRead: { postId: string } }).__deleteAfterRead = { postId };
      }, post.id);
      expect((await syncNow(page, viewA)).state).toBe('done');
      expect(await page.evaluate(() => (window as unknown as { __deleteAfterRead: { committed?: boolean } }).__deleteAfterRead.committed)).toBe(true);
      expect(await captions(page)).toEqual([]);
      // It stays deleted, there too.
      expect((await syncNow(pageB, viewB)).state).toBe('done');
      await expect.poll(() => captions(pageB)).toEqual([]);
      expect((await syncNow(page, viewA)).state).toBe('done');
      expect(await captions(page)).toEqual([]);
    } finally {
      await other.close();
    }
  });

  test('trusts a write that landed late, over a newer one: the next sync puts the document right', async ({ page, context }) => {
    const gists = await serveGists([context]);
    await signIn(context, 'token-a', 'Person A');
    const app = new Editor(page);
    await app.goto();
    const view = await openSocial(page, app);
    await draft(page, view, 'First plan');
    expect((await syncNow(page, view)).state).toBe('done');
    const folder = () => gists.gists('token-a').find((gist) => gist.description.includes(DOCUMENTS_TAG))!;
    const name = Object.keys(folder().files).find((file) => file.startsWith('device-'))!;

    // The next write is called off before GitHub answers; it may still finish there.
    gists.callOff(/\/gists\/gist/);
    await draft(page, view, 'Second plan');
    expect((await syncNow(page, view)).state).toBe('failed');
    await draft(page, view, 'Third plan');
    gists.callOff(null);
    expect((await syncNow(page, view)).state).toBe('done');
    expect(folder().files[name].content).toContain('Third plan');

    // GitHub finishes the called-off write now, over the newer one.
    gists.land();
    expect(folder().files[name].content).not.toContain('Third plan');
    const writes = gists.documentWrites();
    // A sync with nothing new here puts it right, and the one after it writes nothing.
    expect((await syncNow(page, view)).state).toBe('done');
    expect(folder().files[name].content).toContain('Third plan');
    expect(gists.documentWrites()).toBe(writes + 1);
    expect((await syncNow(page, view)).state).toBe('done');
    expect(gists.documentWrites()).toBe(writes + 1);
  });

  test('holds up the files behind one that keeps failing to come down', async ({ page, context, browser }, testInfo) => {
    const other = await secondComputer(browser, testInfo.project.use.baseURL);
    try {
      const gists = await serveGists([context, other]);
      await signIn(context, 'token-a', 'Person A');
      await signIn(other, 'token-a', 'Person A');
      // The second computer adds two pictures and syncs them.
      const pageB = await other.newPage();
      const appB = new Editor(pageB);
      await appB.goto();
      test.skip(!(await canStoreBlobsInIndexedDb(pageB)), NO_BLOBS);
      const viewB = await openSocial(pageB, appB);
      await section(viewB, 'Calendar').click();
      await viewB.getByTestId('social-new-post').click();
      const composer = pageB.getByTestId('social-composer');
      await composer.locator('#social-caption').fill('Two pictures');
      await composer.locator('input[type="file"][multiple]').first().setInputFiles([
        { name: 'one.png', mimeType: 'image/png', buffer: png(80, 160) },
        { name: 'two.png', mimeType: 'image/png', buffer: png(90, 160) },
      ]);
      await expect(composer.getByTestId('social-media-tile')).toHaveCount(2, { timeout: 20_000 });
      await composer.getByRole('button', { name: 'Save draft' }).click();
      await expect(composer).toBeHidden();
      expect((await syncNow(pageB, viewB)).state).toBe('done');
      // The first of the two in the order a sync fetches them, said to be 310 MB: more than one sync fetches.
      const media = (await socialRows<Record<string, unknown> & { id: string }>(pageB, 'media')).sort((a, b) => (a.id < b.id ? -1 : 1));
      expect(media).toHaveLength(2);
      const deviceB = await pageB.evaluate(() => localStorage.getItem('osg.library.computer'));
      await putSocialRows(pageB, 'media', [{ ...media[0], size: 310 * 1024 * 1024, syncAt: Date.now(), syncBy: deviceB }]);
      expect((await syncNow(pageB, viewB)).state).toBe('done');

      // This computer can't download that one. Its first sync tries it; the next ones fetch the file behind it.
      gists.fail(new RegExp(`^GET https://gist\\.githubusercontent\\.com/.*/blob-${media[0].id}\\.b64$`));
      const app = new Editor(page);
      await app.goto();
      const view = await openSocial(page, app);
      await expect.poll(() => captions(page), { timeout: 30_000 }).toEqual(['Two pictures']);
      for (let round = 0; round < 2; round += 1) expect((await syncNow(page, view)).state).toBe('done');
      await expect.poll(async () => (await socialRows<{ id: string }>(page, 'blobs')).map((row) => row.id)).toEqual([media[1].id]);
    } finally {
      await other.close();
    }
  });

  test('loses a change made here after a sync brought a version stamped by a clock running fast', async ({ page, context, browser }, testInfo) => {
    const other = await secondComputer(browser, testInfo.project.use.baseURL);
    try {
      await serveGists([context, other]);
      await signIn(context, 'token-a', 'Person A');
      await signIn(other, 'token-a', 'Person A');
      const appA = new Editor(page);
      await appA.goto();
      const viewA = await openSocial(page, appA);
      await saveVault(page, viewA, null, 'First words');
      // Saved while the first computer's clock ran an hour fast: stamped an hour ahead.
      const [item] = await socialRows<Record<string, unknown> & { syncAt: number }>(page, 'vault');
      await putSocialRows(page, 'vault', [{ ...item, syncAt: Date.now() + 3_600_000 }]);
      expect((await syncNow(page, viewA)).state).toBe('done');
      const pageB = await other.newPage();
      const appB = new Editor(pageB);
      await appB.goto();
      const viewB = await openSocial(pageB, appB);
      await expect.poll(() => vaultText(pageB), { timeout: 30_000 }).toEqual(['First words']);

      // Changed on the second computer after it got that version: the change comes after it, whatever the clocks say.
      await saveVault(pageB, viewB, 'Weekly plan', 'Changed on the second computer');
      expect((await syncNow(pageB, viewB)).state).toBe('done');
      expect((await syncNow(page, viewA)).state).toBe('done');
      await expect.poll(() => vaultText(page)).toEqual(['Changed on the second computer']);
      expect((await syncNow(pageB, viewB)).state).toBe('done');
      expect(await vaultText(pageB)).toEqual(['Changed on the second computer']);
    } finally {
      await other.close();
    }
  });
});
