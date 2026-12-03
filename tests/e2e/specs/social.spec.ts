import { test, expect } from '../fixtures/test';
import { CORS, HANDLE, NO_BLOBS, PDS, POST_URI, SESSION, ageDeliveries, canStoreBlobsInIndexedDb, connectBluesky, deleteSocialRows, mp4Clip, openSocial, png, putSocialRows, section, serveBluesky, socialRows, videoFacts, wakeSender } from '../helpers/social';

interface MediaRowLite {
  id: string;
  name: string;
  kind: string;
  width: number;
  height: number;
  duration: number;
  inLibrary: boolean;
}

const mediaRows = (page: import('@playwright/test').Page) => socialRows<MediaRowLite>(page, 'media');

interface DeliveryRow {
  status: string;
  followUps?: Array<{ status: string; error?: string }>;
}

/** What became of each follow-up of the one post a test sent. */
async function followUpStates(page: import('@playwright/test').Page): Promise<string[]> {
  const [delivery] = await socialRows<DeliveryRow>(page, 'deliveries');
  return (delivery?.followUps ?? []).map((followUp) => followUp.status);
}

// Social (src/lib/social): planning posts on a calendar and sending them.
// Bluesky is answered by a stand-in (tests/e2e/helpers/social.ts), in the
// browser through page.route and in the desktop app through the Tauri HTTP
// plugin's stand-in, so a spec sees exactly what the app asked Bluesky for.

test.describe('Social', () => {
  test('loads nothing of Social until its button is pressed', async ({ page, app }) => {
    // Every script the page has loaded so far, searched for a sentence only the Social view has.
    // That works in a production build too, where chunk names are hashes.
    const marker = 'Plan your posts and send them to every network';
    const scripts: Array<Promise<string>> = [];
    page.on('response', (response) => {
      if (response.request().resourceType() === 'script') scripts.push(response.text().catch(() => ''));
    });
    await page.reload();
    await app.dismissStartDialog();
    const loadedBefore = (await Promise.all(scripts)).filter((text) => text.includes(marker)).length;
    expect(loadedBefore).toBe(0);
    // Nor is its database opened: only the view's own code opens it.
    const before = await page.evaluate(async () => (await indexedDB.databases()).map((entry) => entry.name));
    expect(before).not.toContain('OpenScreenshotGeneratorSocial');
    await expect(page.getByTestId('social-view')).toHaveCount(0);

    // The button sits right below the editor's.
    await app.dismissStartDialog();
    const names = await page.getByTestId('activity-bar').locator('button').evaluateAll((buttons) => buttons.map((button) => button.getAttribute('aria-label') ?? ''));
    expect(names[0]).toBe('Editor');
    expect(names[1]).toMatch(/^Social/);

    await openSocial(page, app);
    await expect.poll(async () => (await Promise.all(scripts)).filter((text) => text.includes(marker)).length).toBeGreaterThan(0);
    await expect
      .poll(async () => page.evaluate(async () => (await indexedDB.databases()).map((entry) => entry.name)))
      .toContain('OpenScreenshotGeneratorSocial');
  });

  test('connects Bluesky with an app password and posts right away, links and tags marked', async ({ page, app, isDesktop }) => {
    const bluesky = await serveBluesky(page, isDesktop);
    const view = await openSocial(page, app);
    await connectBluesky(page, view);

    await view.getByTestId('social-new-post').click();
    const composer = page.getByTestId('social-composer');
    await composer.getByRole('button', { name: `@${HANDLE}` }).click();
    // The rocket is 2 characters in JavaScript and 4 bytes: Bluesky marks links and tags by bytes.
    const caption = 'Launch day \u{1F680} https://openscrgen.app #indiedev';
    await composer.locator('#social-caption').fill(caption);
    // Bluesky counts the rocket as one character.
    await expect(composer.getByLabel('Characters per network')).toContainText('45/300');
    await expect(composer.getByTestId('social-preview-bluesky')).toContainText('Launch day');
    await composer.getByRole('radio', { name: 'Post now' }).click();
    await composer.getByTestId('social-schedule').click();
    await expect(page.getByText('Posting now').first()).toBeVisible();

    await expect.poll(async () => (await bluesky.records()).length, { timeout: 20_000 }).toBe(1);
    const [created] = await bluesky.records();
    expect(created.collection).toBe('app.bsky.feed.post');
    expect(created.record.text).toBe(caption);
    const features = (created.record.facets ?? []).map((facet) => [facet.index.byteStart, facet.index.byteEnd, facet.features[0].$type.split('#')[1]]);
    expect(features).toEqual([
      [16, 38, 'link'],
      [39, 48, 'tag'],
    ]);

    await section(view, 'Calendar').click();
    await view.getByRole('radio', { name: 'List', exact: true }).click();
    await expect(view.getByText('Posted', { exact: true }).first()).toBeVisible({ timeout: 20_000 });
  });

  test('a post Bluesky turns down fails with the reason, and Retry sends it', async ({ page, app, isDesktop }) => {
    const bluesky = await serveBluesky(page, isDesktop, 'refuse');
    const view = await openSocial(page, app);
    await connectBluesky(page, view);
    await section(view, 'Calendar').click();
    await view.getByTestId('social-new-post').click();
    const composer = page.getByTestId('social-composer');
    await composer.getByRole('button', { name: `@${HANDLE}` }).click();
    await composer.locator('#social-caption').fill('This one gets turned down first');
    await composer.getByRole('radio', { name: 'Post now' }).click();
    await composer.getByTestId('social-schedule').click();

    // The failure reaches the toast and the inbox, in plain words.
    await expect(page.getByText("A post to Bluesky didn't go out").first()).toBeVisible({ timeout: 20_000 });
    await section(view, 'Inbox').click();
    // Bluesky's own words ("Record/text must not be longer than 300 graphemes") read plainly.
    await expect(view).toContainText('The post is too long for Bluesky');

    await bluesky.setCreate('ok');
    await view.getByRole('button', { name: /A post to Bluesky didn't go out/ }).first().click();
    const details = page.getByTestId('social-post-details');
    await details.getByRole('button', { name: 'Retry' }).click();
    await expect(details.getByText('Posted', { exact: true }).first()).toBeVisible({ timeout: 20_000 });
    expect((await bluesky.records()).length).toBe(2);
  });

  test("a lost answer isn't sent twice: Check again finds the post on Bluesky", async ({ page, app, isDesktop }) => {
    const bluesky = await serveBluesky(page, isDesktop, 'lost');
    const view = await openSocial(page, app);
    await connectBluesky(page, view);
    await section(view, 'Calendar').click();
    await view.getByTestId('social-new-post').click();
    const composer = page.getByTestId('social-composer');
    await composer.getByRole('button', { name: `@${HANDLE}` }).click();
    const caption = 'Did this one make it?';
    await composer.locator('#social-caption').fill(caption);
    await composer.getByRole('button', { name: 'Add a follow-up' }).click();
    await composer.getByPlaceholder('What comes next').fill('And one more thing');
    await composer.getByRole('radio', { name: 'Post now' }).click();
    await composer.getByTestId('social-schedule').click();

    await expect(page.getByText('A post to Bluesky may not have gone out').first()).toBeVisible({ timeout: 20_000 });
    // It went out after all: the account's feed has it.
    await bluesky.setFeed([caption]);
    await bluesky.setCreate('ok');
    await section(view, 'Inbox').click();
    await view.getByRole('button', { name: /may not have gone out/ }).first().click();
    const details = page.getByTestId('social-post-details');
    await details.getByRole('button', { name: 'Check again' }).click();
    await expect(page.getByText('Found on Bluesky').first()).toBeVisible({ timeout: 20_000 });
    await expect(details.getByText('Posted', { exact: true }).first()).toBeVisible();
    // Only the one try that lost its answer: nothing was sent a second time.
    expect((await bluesky.records()).filter((entry) => entry.record.text === caption).length).toBeLessThanOrEqual(1);
    // The thread carries on under the post that was found.
    await expect.poll(async () => (await bluesky.records()).filter((entry) => entry.record.reply).map((entry) => [entry.record.text, entry.record.reply?.root.uri]), { timeout: 20_000 }).toEqual([['And one more thing', `${POST_URI}0`]]);
  });

  test('a follow-up goes out as a reply under the post', async ({ page, app, isDesktop }) => {
    const bluesky = await serveBluesky(page, isDesktop);
    const view = await openSocial(page, app);
    await connectBluesky(page, view);
    await section(view, 'Calendar').click();
    await view.getByTestId('social-new-post').click();
    const composer = page.getByTestId('social-composer');
    await composer.getByRole('button', { name: `@${HANDLE}` }).click();
    await composer.locator('#social-caption').fill('What we learned in launch week');
    await composer.getByRole('button', { name: 'Add a follow-up' }).click();
    await composer.getByPlaceholder('What comes next').fill('First, ship the small thing');
    await composer.getByRole('radio', { name: 'Post now' }).click();
    await composer.getByTestId('social-schedule').click();

    await expect.poll(async () => (await bluesky.records()).length, { timeout: 20_000 }).toBe(2);
    const [opener, reply] = await bluesky.records();
    expect(opener.record.text).toBe('What we learned in launch week');
    expect(opener.record.reply).toBeUndefined();
    expect(reply.record.text).toBe('First, ship the small thing');
    expect(reply.record.reply).toEqual({ root: { uri: POST_URI, cid: 'bafypost' }, parent: { uri: POST_URI, cid: 'bafypost' } });
    await expect.poll(() => followUpStates(page), { timeout: 20_000 }).toEqual(['posted']);
  });

  test("a follow-up cut off while it was being sent isn't sent twice", async ({ page, app, isDesktop }) => {
    const bluesky = await serveBluesky(page, isDesktop);
    // Bluesky never answers the reply, as when the app closes while it's on its way.
    await bluesky.setReplies('hang');
    const view = await openSocial(page, app);
    await connectBluesky(page, view);
    await section(view, 'Calendar').click();
    await view.getByTestId('social-new-post').click();
    const composer = page.getByTestId('social-composer');
    await composer.getByRole('button', { name: `@${HANDLE}` }).click();
    await composer.locator('#social-caption').fill('A thread in three parts');
    await composer.getByRole('button', { name: 'Add a follow-up' }).click();
    await composer.getByRole('button', { name: 'Add a follow-up' }).click();
    await composer.getByPlaceholder('What comes next').nth(0).fill('Part two');
    await composer.getByPlaceholder('What comes next').nth(1).fill('Part three');
    await composer.getByRole('radio', { name: 'Post now' }).click();
    await composer.getByTestId('social-schedule').click();

    const replies = async () => (await bluesky.records()).filter((entry) => entry.record.reply).length;
    await expect.poll(replies, { timeout: 20_000 }).toBe(1);
    // Written down before Bluesky was asked, so a reload knows it may be there.
    expect(await followUpStates(page)).toEqual(['sending', 'waiting']);
    const before = await replies();

    // The app closes mid-send and opens again more than ten minutes later.
    await ageDeliveries(page, 11 * 60_000);
    await page.reload();
    await expect.poll(() => followUpStates(page), { timeout: 30_000 }).toEqual(['failed', 'skipped']);
    // Whichever page marks it says so: in WebKit the page going away, which still hears that the reload cut its reply
    // off, so its toast goes with it; elsewhere the new page. The notice waits in Social's inbox either way.
    const reopened = await openSocial(page, app);
    await section(reopened, 'Inbox').click();
    await expect(reopened.getByRole('button', { name: /A follow-up on Bluesky may not have gone out/ }).first()).toBeVisible();
    const [delivery] = await socialRows<DeliveryRow>(page, 'deliveries');
    expect(delivery.followUps?.[0].error).toContain('may be there');
    // Nothing went to Bluesky a second time. The desktop stand-in starts its list afresh on a reload.
    expect((await replies()) - (isDesktop ? 0 : before)).toBe(0);
  });

  test('follow-ups that came due more than a day ago stay off the network', async ({ page, app, isDesktop }) => {
    let bluesky = await serveBluesky(page, isDesktop);
    const view = await openSocial(page, app);
    await connectBluesky(page, view);
    await section(view, 'Calendar').click();
    await view.getByTestId('social-new-post').click();
    const composer = page.getByTestId('social-composer');
    await composer.getByRole('button', { name: `@${HANDLE}` }).click();
    await composer.locator('#social-caption').fill('A thread for later');
    await composer.getByRole('button', { name: 'Add a follow-up' }).click();
    await composer.getByRole('button', { name: 'Add a follow-up' }).click();
    await composer.getByPlaceholder('What comes next').nth(0).fill('Part two');
    await composer.getByPlaceholder('What comes next').nth(1).fill('Part three');
    await composer.getByRole('combobox', { name: 'When follow-up 1 goes out' }).click();
    await page.getByRole('option', { name: '1 hour later' }).click();
    await composer.getByRole('radio', { name: 'Post now' }).click();
    await composer.getByTestId('social-schedule').click();
    await expect.poll(async () => (await bluesky.records()).map((entry) => entry.record.text), { timeout: 20_000 }).toContain('A thread for later');
    expect(await followUpStates(page)).toEqual(['waiting', 'waiting']);

    // The app is closed for 26 hours, so both follow-ups came due more than a day ago.
    const away = 26 * 3_600_000;
    const [delivery] = await socialRows<{ postedAt: number; updatedAt: number; followUps: Array<{ dueAt: number }> }>(page, 'deliveries');
    await putSocialRows(page, 'deliveries', [
      { ...delivery, postedAt: delivery.postedAt - away, updatedAt: delivery.updatedAt - away, pendingAt: Date.now() - 1000, followUps: delivery.followUps.map((item) => ({ ...item, dueAt: item.dueAt - away })) },
    ]);
    await page.reload();
    // The desktop stand-in starts afresh on a reload.
    if (isDesktop) bluesky = await serveBluesky(page, isDesktop);
    await expect.poll(() => followUpStates(page), { timeout: 30_000 }).toEqual(['skipped', 'skipped']);
    const [after] = await socialRows<DeliveryRow>(page, 'deliveries');
    expect(after.followUps?.[0].error).toBe('More than a day late');
    expect((await bluesky.records()).filter((entry) => entry.record.reply)).toHaveLength(0);
  });

  test('a post deleted while another is on its way never goes out', async ({ page, app, isDesktop }) => {
    const bluesky = await serveBluesky(page, isDesktop);
    const view = await openSocial(page, app);
    await connectBluesky(page, view);
    const [account] = await socialRows<{ id: string; workspaceId: string }>(page, 'accounts');
    // Two posts due a minute ago; the first in line waits for Bluesky's answer while the second is deleted.
    await bluesky.holdPosts('First in line');
    const at = Date.now() - 60_000;
    const due = { workspaceId: account.workspaceId, state: 'scheduled', at, timeZone: 'UTC', timing: 'set', kind: 'post', accountIds: [account.id], media: [], networks: {}, followUps: [], repeat: null, createdAt: at, updatedAt: at };
    await putSocialRows(page, 'posts', [
      { id: 'post_a', caption: 'First in line', ...due },
      { id: 'post_b', caption: 'Deleted while waiting', ...due },
    ]);
    await wakeSender(page);
    await expect.poll(async () => (await bluesky.records()).map((entry) => entry.record.text), { timeout: 20_000 }).toContain('First in line');
    await deleteSocialRows(page, 'posts', ['post_b']);
    await bluesky.releasePosts();
    await expect.poll(async () => (await socialRows<{ postId: string; status: string }>(page, 'deliveries')).map((row) => [row.postId, row.status]), { timeout: 20_000 }).toEqual([['post_a', 'posted']]);
    // Another look after that sends nothing either.
    await wakeSender(page);
    await page.waitForTimeout(3000);
    expect((await bluesky.records()).map((entry) => entry.record.text)).not.toContain('Deleted while waiting');
    expect(await socialRows(page, 'deliveries')).toHaveLength(1);
  });

  test('a try moved to another time while another send is on its way waits for its new time', async ({ page, app, isDesktop }) => {
    const bluesky = await serveBluesky(page, isDesktop);
    const view = await openSocial(page, app);
    await connectBluesky(page, view);
    const [account] = await socialRows<{ id: string; workspaceId: string }>(page, 'accounts');
    await bluesky.holdPosts('Try A');
    const at = Date.now() - 10 * 60_000;
    const post = (id: string, caption: string) => ({ id, workspaceId: account.workspaceId, state: 'scheduled', at, timeZone: 'UTC', timing: 'set', kind: 'post', accountIds: [account.id], caption, media: [], networks: {}, followUps: [], repeat: null, sentThrough: at, createdAt: at, updatedAt: at });
    const retry = (postId: string) => ({ id: `${postId}|${at}|${account.id}`, postId, workspaceId: account.workspaceId, runAt: at, accountId: account.id, network: 'bluesky', status: 'retrying', attempts: 1, nextTryAt: Date.now() - 1000, pendingAt: Date.now() - 1000, error: 'Bluesky was busy', updatedAt: Date.now() - 60_000 });
    await putSocialRows(page, 'posts', [post('post_a', 'Try A'), post('post_b', 'Try B')]);
    await putSocialRows(page, 'deliveries', [retry('post_a'), retry('post_b')]);
    await wakeSender(page);
    await expect.poll(async () => (await bluesky.records()).map((entry) => entry.record.text), { timeout: 20_000 }).toContain('Try A');
    // The outside audit's probe: while A waits for Bluesky, B is moved to tomorrow.
    const tomorrow = Date.now() + 86_400_000;
    const b = (await socialRows<{ id: string; postId: string }>(page, 'deliveries')).find((row) => row.postId === 'post_b')!;
    await putSocialRows(page, 'deliveries', [{ ...b, nextTryAt: tomorrow, pendingAt: tomorrow, lateFrom: tomorrow, updatedAt: Date.now() }]);
    await bluesky.releasePosts();
    await expect.poll(async () => (await socialRows<{ postId: string; status: string }>(page, 'deliveries')).find((row) => row.postId === 'post_a')?.status, { timeout: 20_000 }).toBe('posted');
    await page.waitForTimeout(2000);
    expect((await bluesky.records()).map((entry) => entry.record.text)).not.toContain('Try B');
    expect((await socialRows<{ postId: string; status: string; pendingAt?: number }>(page, 'deliveries')).find((row) => row.postId === 'post_b')).toEqual(expect.objectContaining({ status: 'retrying', pendingAt: tomorrow }));
  });

  test("a series' try that read its post before a change went for approval doesn't go out", async ({ page, app, isDesktop }) => {
    const bluesky = await serveBluesky(page, isDesktop);
    const view = await openSocial(page, app);
    await connectBluesky(page, view);
    const [account] = await socialRows<{ id: string; workspaceId: string }>(page, 'accounts');
    // A series runs on whole minutes (schedule.ts repeatRuns): a run time with seconds in it is no run of it.
    const at = Math.floor((Date.now() - 10 * 60_000) / 60_000) * 60_000;
    const series = { id: 'post_series', workspaceId: account.workspaceId, state: 'scheduled', at, timeZone: 'UTC', timing: 'set', kind: 'post', accountIds: [account.id], caption: 'Approved words', media: [], networks: {}, followUps: [], repeat: { every: 'day', interval: 1, paused: false, skipped: [] }, sentThrough: at, createdAt: at, updatedAt: at };
    const retry = { id: `post_series|${at}|${account.id}`, postId: 'post_series', workspaceId: account.workspaceId, runAt: at, accountId: account.id, network: 'bluesky', status: 'retrying', attempts: 1, nextTryAt: Date.now() + 3_600_000, pendingAt: Date.now() + 3_600_000, error: 'Bluesky was busy', updatedAt: Date.now() - 60_000 };
    await putSocialRows(page, 'posts', [series]);
    await putSocialRows(page, 'deliveries', [retry]);
    // The outside audit's probe: the moment the sender has read the post for the try, the post is changed and
    // sent for approval, as saving it would (askForApproval makes it a draft waiting for an OK).
    await page.evaluate(({ postId, deliveryId }) => {
      const plan = { sawTry: false, done: false, committed: false };
      (window as unknown as { __approvalAfterRead: typeof plan }).__approvalAfterRead = plan;
      const get = IDBObjectStore.prototype.get;
      IDBObjectStore.prototype.get = function (this: IDBObjectStore, key: IDBValidKey | IDBKeyRange) {
        const request = get.call(this, key);
        if (!plan.done && this.transaction.mode === 'readonly') {
          if (this.name === 'deliveries' && key === deliveryId) plan.sawTry = true;
          else if (this.name === 'posts' && key === postId && plan.sawTry) {
            plan.done = true;
            const db = this.transaction.db;
            request.addEventListener('success', () => {
              const change = db.transaction(['posts'], 'readwrite');
              const posts = change.objectStore('posts');
              const read = posts.get(postId);
              read.onsuccess = () => posts.put({ ...read.result, state: 'draft', caption: 'New words waiting for an OK', approval: { status: 'waiting' }, updatedAt: Date.now() });
              change.oncomplete = () => {
                plan.committed = true;
              };
            });
          }
        }
        return request;
      } as typeof IDBObjectStore.prototype.get;
    }, { postId: series.id, deliveryId: retry.id });
    await putSocialRows(page, 'deliveries', [{ ...retry, nextTryAt: Date.now() - 1_000, pendingAt: Date.now() - 1_000 }]);
    await wakeSender(page);
    await expect.poll(async () => (await socialRows<{ id: string; status: string }>(page, 'deliveries')).find((row) => row.id === retry.id)?.status, { timeout: 20_000 }).toBe('failed');
    expect(await page.evaluate(() => (window as unknown as { __approvalAfterRead: { committed: boolean } }).__approvalAfterRead.committed)).toBe(true);
    // Stopped by the change that went for approval, not for any other reason.
    expect((await socialRows<{ id: string; error?: string }>(page, 'deliveries')).find((row) => row.id === retry.id)?.error).toBe('The post was turned back into a draft before it went out');
    expect(await bluesky.records()).toEqual([]);
  });

  test("Check again on a send in doubt goes on with the follow-ups it carried, not a change waiting for approval", async ({ page, app, isDesktop }) => {
    const bluesky = await serveBluesky(page, isDesktop, 'lost');
    const view = await openSocial(page, app);
    await connectBluesky(page, view);
    await section(view, 'Calendar').click();
    await view.getByTestId('social-new-post').click();
    const composer = page.getByTestId('social-composer');
    await composer.getByRole('button', { name: `@${HANDLE}` }).click();
    const caption = 'Did the thread make it?';
    await composer.locator('#social-caption').fill(caption);
    await composer.getByRole('button', { name: 'Add a follow-up' }).click();
    await composer.getByPlaceholder('What comes next').fill('As it was sent');
    await composer.getByRole('radio', { name: 'Post now' }).click();
    await composer.getByTestId('social-schedule').click();
    await expect(page.getByText('A post to Bluesky may not have gone out').first()).toBeVisible({ timeout: 20_000 });

    // The outside audit's probe: the post is changed and sent for approval while the send is in doubt. Check
    // again searches with the words that were sent, and the thread goes on with the follow-up that was.
    const [post] = await socialRows<{ followUps: Array<{ text: string }> }>(page, 'posts');
    await putSocialRows(page, 'posts', [{ ...post, state: 'draft', caption: 'Changed since', approval: { status: 'waiting' }, followUps: post.followUps.map((followUp) => ({ ...followUp, text: 'Not approved yet' })) }]);
    // It went out after all: Check again finds it, and the thread goes on as it was sent.
    await bluesky.setFeed([caption]);
    await bluesky.setCreate('ok');
    await section(view, 'Inbox').click();
    await view.getByRole('button', { name: /may not have gone out/ }).first().click();
    await page.getByTestId('social-post-details').getByRole('button', { name: 'Check again' }).click();
    await expect(page.getByText('Found on Bluesky').first()).toBeVisible({ timeout: 20_000 });
    await wakeSender(page);
    await expect.poll(async () => (await bluesky.records()).filter((entry) => entry.record.reply).map((entry) => entry.record.text), { timeout: 20_000 }).toEqual(['As it was sent']);
  });

  test("a post naming another workspace's account never reaches it", async ({ page, app, isDesktop }) => {
    const bluesky = await serveBluesky(page, isDesktop);
    const view = await openSocial(page, app);
    await connectBluesky(page, view);
    const [account] = await socialRows<{ id: string; workspaceId: string }>(page, 'accounts');
    const [secrets] = await socialRows<{ accountId: string; values: Record<string, string> }>(page, 'secrets');
    // Another brand's account, signed in, and a post of this workspace naming it, as an older record could.
    await putSocialRows(page, 'accounts', [{ ...account, id: 'acct_other_brand', workspaceId: 'ws_other_brand' }]);
    await putSocialRows(page, 'secrets', [{ ...secrets, accountId: 'acct_other_brand' }]);
    const at = Date.now() - 60_000;
    const due = { workspaceId: account.workspaceId, state: 'scheduled', at, timeZone: 'UTC', timing: 'set', kind: 'post', media: [], networks: {}, followUps: [], repeat: null, createdAt: at, updatedAt: at };
    // The look takes them in this order, so once the second is up the first was dealt with.
    await putSocialRows(page, 'posts', [
      { id: 'post_a_cross', accountIds: ['acct_other_brand'], caption: 'Meant for this brand only', ...due },
      { id: 'post_b_ours', accountIds: [account.id], caption: 'For this brand', ...due },
    ]);
    await wakeSender(page);
    await expect.poll(async () => (await bluesky.records()).map((entry) => entry.record.text), { timeout: 20_000 }).toContain('For this brand');
    expect((await bluesky.records()).map((entry) => entry.record.text)).not.toContain('Meant for this brand only');
    expect((await socialRows<{ postId: string }>(page, 'deliveries')).map((row) => row.postId)).toEqual(['post_b_ours']);
  });

  test('a follow-up changed after its post went out, and waiting for approval, goes out as it was', async ({ page, app, isDesktop }) => {
    const bluesky = await serveBluesky(page, isDesktop);
    const view = await openSocial(page, app);
    await connectBluesky(page, view);
    await section(view, 'Calendar').click();
    await view.getByTestId('social-new-post').click();
    const composer = page.getByTestId('social-composer');
    await composer.getByRole('button', { name: `@${HANDLE}` }).click();
    await composer.locator('#social-caption').fill('Launch thread');
    await composer.getByRole('button', { name: 'Add a follow-up' }).click();
    await composer.getByPlaceholder('What comes next').fill('As it was approved');
    await composer.getByRole('combobox', { name: 'When follow-up 1 goes out' }).click();
    await page.getByRole('option', { name: '1 hour later' }).click();
    await composer.getByRole('radio', { name: 'Post now' }).click();
    await composer.getByTestId('social-schedule').click();
    await expect.poll(async () => (await bluesky.records()).map((entry) => entry.record.text), { timeout: 20_000 }).toContain('Launch thread');

    // As an agent's change asking for approval leaves it: new words, not approved yet.
    const [post] = await socialRows<{ followUps: Array<{ text: string }> }>(page, 'posts');
    await putSocialRows(page, 'posts', [{ ...post, state: 'draft', approval: { status: 'waiting' }, followUps: post.followUps.map((followUp) => ({ ...followUp, text: 'Not approved yet' })) }]);
    // The follow-up comes due.
    const [delivery] = await socialRows<{ followUps: Array<{ dueAt: number }> }>(page, 'deliveries');
    await putSocialRows(page, 'deliveries', [{ ...delivery, pendingAt: Date.now() - 1000, followUps: delivery.followUps.map((item) => ({ ...item, dueAt: Date.now() - 1000 })) }]);
    await wakeSender(page);
    await expect.poll(async () => (await bluesky.records()).filter((entry) => entry.record.reply).map((entry) => entry.record.text), { timeout: 20_000 }).toEqual(['As it was approved']);
  });

  test("an answer cut off after Bluesky took the post is unsure, and isn't sent a second time", async ({ page, app, isDesktop }) => {
    const bluesky = await serveBluesky(page, isDesktop, 'cut');
    const view = await openSocial(page, app);
    await connectBluesky(page, view);
    await section(view, 'Calendar').click();
    await view.getByTestId('social-new-post').click();
    const composer = page.getByTestId('social-composer');
    await composer.getByRole('button', { name: `@${HANDLE}` }).click();
    await composer.locator('#social-caption').fill('An answer that never arrives whole');
    await composer.getByRole('radio', { name: 'Post now' }).click();
    await composer.getByTestId('social-schedule').click();

    await expect(page.getByText('A post to Bluesky may not have gone out').first()).toBeVisible({ timeout: 20_000 });
    // Unsure waits for Check again: it is never put back on the list of tries.
    const [delivery] = await socialRows<DeliveryRow & { pendingAt?: number }>(page, 'deliveries');
    expect(delivery.status).toBe('unsure');
    expect(delivery.pendingAt).toBeUndefined();
    expect((await bluesky.records()).length).toBe(1);
  });

  test('a send the app closed in the middle of keeps the moment Post was pressed, which Check again counts from', async ({ page, app, isDesktop }) => {
    const bluesky = await serveBluesky(page, isDesktop);
    const view = await openSocial(page, app);
    await connectBluesky(page, view);
    const [account] = await socialRows<{ id: string; workspaceId: string }>(page, 'accounts');
    // Bluesky never answers, as when the app closes while the post is on its way.
    await bluesky.holdPosts('Pressed, then the app closed');
    const at = Date.now() - 60_000;
    await putSocialRows(page, 'posts', [{ id: 'post_pressed', caption: 'Pressed, then the app closed', workspaceId: account.workspaceId, state: 'scheduled', at, timeZone: 'UTC', timing: 'set', kind: 'post', accountIds: [account.id], media: [], networks: {}, followUps: [], repeat: null, createdAt: at, updatedAt: at }]);
    const before = Date.now();
    await wakeSender(page);
    await expect.poll(async () => (await bluesky.records()).map((entry) => entry.record.text), { timeout: 20_000 }).toContain('Pressed, then the app closed');
    // Kept with the record the moment the post went to Bluesky, while its answer is still on the way.
    type Row = { status: string; pressedAt?: number; updatedAt: number };
    await expect.poll(async () => (await socialRows<Row>(page, 'deliveries'))[0]?.pressedAt ?? 0).toBeGreaterThanOrEqual(before);
    const [sending] = await socialRows<Row>(page, 'deliveries');
    expect(sending.status).toBe('sending');
    // The app closes mid-send and opens again more than ten minutes later.
    await ageDeliveries(page, 11 * 60_000);
    await page.reload();
    await expect.poll(async () => (await socialRows<Row>(page, 'deliveries'))[0]?.status, { timeout: 30_000 }).toBe('unsure');
    const [unsure] = await socialRows<Row>(page, 'deliveries');
    // Check again counts from when Post was pressed, not from when the send began.
    expect(unsure.pressedAt).toBe(sending.pressedAt);
  });

  /**
   * A Pinterest account connected through the API, in the workspace Bluesky's
   * account is in, and a send to it the app couldn't be sure about: `sent` is
   * what the send carried, `caption` what the post says now. Pinterest's list
   * of the account's Pins is `pins()`, read when the app asks.
   */
  async function pinterestInDoubt(page: import('@playwright/test').Page, app: { dismissStartDialog(): Promise<void> }, isDesktop: boolean, caption: string, sent: { text: string; title?: string }, pins: () => Array<Record<string, unknown>>) {
    await serveBluesky(page, isDesktop);
    let view = await openSocial(page, app);
    await connectBluesky(page, view);
    const [bluesky] = await socialRows<{ workspaceId: string }>(page, 'accounts');
    const workspaceId = bluesky.workspaceId;
    const at = Date.now() - 60 * 60_000;
    await putSocialRows(page, 'accounts', [{ id: 'acct_pin', workspaceId, network: 'pinterest', remoteId: 'pine', handle: 'pine', name: 'Pine', details: { accountType: 'BUSINESS' }, status: 'ok', connectedAt: at }]);
    await putSocialRows(page, 'secrets', [{ accountId: 'acct_pin', values: { accessToken: 'pin-token' } }]);
    const id = 'post_pin';
    const delivery = { id: `${id}|${at}|acct_pin`, postId: id, workspaceId, runAt: at, accountId: 'acct_pin', network: 'pinterest', status: 'unsure', attempts: 1, pressedAt: at, updatedAt: at + 1000, error: "Pinterest didn't answer", sent: { ...sent, followUps: [] } };
    // The post's title was changed since the send.
    await putSocialRows(page, 'posts', [{ id, workspaceId, state: 'scheduled', at, timeZone: 'UTC', timing: 'set', kind: 'post', accountIds: ['acct_pin'], caption, media: [], networks: { pinterest: { settings: { boardId: 'b1', boardName: 'Ideas', title: 'Changed since' } } }, followUps: [], repeat: null, createdAt: at, updatedAt: at }]);
    await putSocialRows(page, 'deliveries', [delivery]);
    await putSocialRows(page, 'notices', [{ id: `notice_${id}`, workspaceId, kind: 'unsure', title: 'A post to Pinterest may not have gone out', body: 'Look on Pinterest, then press Check again.', postId: id, runAt: at, accountId: 'acct_pin', createdAt: at + 1000, read: false }]);
    const asked = { count: 0 };
    await page.route('https://api.pinterest.com/v5/pins**', async (route) => {
      const headers = { ...CORS, 'access-control-allow-headers': 'authorization, content-type' };
      if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
      asked.count += 1;
      return route.fulfill({ status: 200, headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify({ items: pins(), bookmark: null }) });
    });
    await page.reload();
    view = await openSocial(page, app);
    await section(view, 'Inbox').click();
    await view.getByRole('button', { name: /may not have gone out/ }).click();
    const status = async () => (await socialRows<{ id: string; status: string; remoteId?: string }>(page, 'deliveries')).find((row) => row.id === delivery.id);
    return { at, asked, status, details: page.getByTestId('social-post-details') };
  }

  test('Check again on a Pin looks for the title the send gave it as well as its words, not a title the post was given since', async ({ page, app, isDesktop }) => {
    test.skip(isDesktop, "The browser's own fetch lets the test answer for Pinterest; Check again is the same in both");
    // Pinterest lists one Pin made since the send with the words, under another title.
    let title = 'Sunset';
    const pins = (at: number) => [{ id: '200001', title, description: 'Launch day is here', created_at: new Date(at + 60_000).toISOString() }, { id: '100001', title: 'Coffee', description: 'Coffee is ready', created_at: new Date(at - 86_400_000).toISOString() }];
    let from = 0;
    const { at, asked, status, details } = await pinterestInDoubt(page, app, isDesktop, 'Launch day is here', { text: 'Launch day is here', title: 'Launch' }, () => pins(from));
    from = at;
    await details.getByRole('button', { name: 'Check again' }).click();
    await expect(page.getByText("Pinterest can't be checked from here").first()).toBeVisible({ timeout: 20_000 });
    expect(asked.count).toBe(1);
    expect((await status())?.status).toBe('unsure');
    // With the title it was given: found.
    title = 'Launch';
    await details.getByRole('button', { name: 'Check again' }).click();
    await expect(page.getByText('Found on Pinterest').first()).toBeVisible({ timeout: 20_000 });
    await expect.poll(async () => (await status())?.remoteId).toBe('200001');
  });

  test('a send to Pinterest keeps the title it gave the Pin, for Check again', async ({ page, app, isDesktop }) => {
    test.skip(isDesktop, 'The browser turns a Pin away before anything goes to Pinterest, which is all this needs to see');
    test.skip(!(await canStoreBlobsInIndexedDb(page)), NO_BLOBS);
    await serveBluesky(page, isDesktop);
    const view = await openSocial(page, app);
    await connectBluesky(page, view);
    const [bluesky] = await socialRows<{ workspaceId: string }>(page, 'accounts');
    const at = Date.now() - 60_000;
    await putSocialRows(page, 'accounts', [{ id: 'acct_pin', workspaceId: bluesky.workspaceId, network: 'pinterest', remoteId: 'pine', handle: 'pine', name: 'Pine', details: { accountType: 'BUSINESS' }, status: 'ok', connectedAt: at }]);
    await putSocialRows(page, 'secrets', [{ accountId: 'acct_pin', values: { accessToken: 'pin-token' } }]);
    // A Pin needs its picture: put in the library as an upload would, the picture made in the page.
    await page.evaluate(
      ({ workspaceId, bytes, at }) =>
        new Promise<void>((resolve, reject) => {
          const open = indexedDB.open('OpenScreenshotGeneratorSocial');
          open.onerror = () => reject(open.error);
          open.onsuccess = () => {
            const db = open.result;
            const tx = db.transaction('media', 'readwrite');
            const blob = new Blob([Uint8Array.from(atob(bytes), (char) => char.charCodeAt(0))], { type: 'image/png' });
            tx.objectStore('media').put({ id: 'media_pin', workspaceId, name: 'pin.png', kind: 'image', type: 'image/png', size: blob.size, width: 200, height: 300, blob, thumb: '', inLibrary: true, createdAt: at });
            tx.oncomplete = () => {
              db.close();
              resolve();
            };
            tx.onerror = () => {
              db.close();
              reject(tx.error);
            };
          };
        }),
      { workspaceId: bluesky.workspaceId, bytes: png(200, 300).toString('base64'), at }
    );
    await putSocialRows(page, 'posts', [{ id: 'post_pin_due', workspaceId: bluesky.workspaceId, state: 'scheduled', at, timeZone: 'UTC', timing: 'set', kind: 'post', accountIds: ['acct_pin'], caption: 'Launch day is here', media: [{ mediaId: 'media_pin' }], networks: { pinterest: { settings: { boardId: 'b1', boardName: 'Ideas', title: '  Launch ' } } }, followUps: [], repeat: null, createdAt: at, updatedAt: at }]);
    await wakeSender(page);
    type Row = { postId: string; sent?: { text: string; title?: string } };
    await expect.poll(async () => (await socialRows<Row>(page, 'deliveries')).find((row) => row.postId === 'post_pin_due')?.sent, { timeout: 20_000 }).toEqual({ text: 'Launch day is here', title: 'Launch', followUps: [] });
  });

  test("Check again never searches with words the send didn't carry: a Pin sent without them can't be looked up, whatever the post says now", async ({ page, app, isDesktop }) => {
    test.skip(isDesktop, "The browser's own fetch lets the test answer for Pinterest; Check again is the same in both");
    // Pinterest would list nothing made since, which a search for words would take as "not there".
    const { asked, status, details } = await pinterestInDoubt(page, app, isDesktop, 'Edited since', { text: '', title: 'Launch' }, () => []);
    await expect(details.getByTestId('social-check-blocked')).toContainText("A post with no words can't be looked up");
    await expect(details.getByRole('button', { name: 'Check again' })).toHaveCount(0);
    expect(asked.count).toBe(0);
    expect((await status())?.status).toBe('unsure');
  });

  test('the moment Post was pressed is in the record before the post goes: while the record is busy, nothing goes', async ({ page, app, isDesktop }) => {
    test.skip(isDesktop, "The browser's own fetch lets the test hold Bluesky's answers; the sender is the same in both");
    const bluesky = await serveBluesky(page, isDesktop);
    const view = await openSocial(page, app);
    await connectBluesky(page, view);
    const [account] = await socialRows<{ id: string; workspaceId: string }>(page, 'accounts');
    // A token that ran out an hour ago: the send asks Bluesky for a new one first, after it has claimed its record.
    const base64Url = (value: string) => Buffer.from(value).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    const expired = `${base64Url('{"alg":"none"}')}.${base64Url(JSON.stringify({ exp: Math.floor(Date.now() / 1000) - 3600 }))}.sig`;
    const [secret] = await socialRows<{ accountId: string; values: Record<string, string> }>(page, 'secrets');
    await putSocialRows(page, 'secrets', [{ ...secret, values: { ...secret.values, accessJwt: expired } }]);
    let asked = () => {};
    const refreshAsked = new Promise<void>((resolve) => (asked = resolve));
    let answer = () => {};
    const answered = new Promise<void>((resolve) => (answer = resolve));
    await page.route(`${PDS}/xrpc/com.atproto.server.refreshSession`, async (route) => {
      if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
      asked();
      await answered;
      await route.fulfill({ status: 200, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify(SESSION) });
    });
    let postWentAt = 0;
    let pressedWhenItWent: number | undefined;
    await page.route(`${PDS}/xrpc/com.atproto.repo.createRecord`, async (route) => {
      if (route.request().method() === 'POST' && !postWentAt) {
        postWentAt = Date.now();
        // What the record says as the post arrives at Bluesky.
        pressedWhenItWent = (await socialRows<{ pressedAt?: number }>(page, 'deliveries'))[0]?.pressedAt;
      }
      await route.fallback();
    });
    const at = Date.now() - 60_000;
    await putSocialRows(page, 'posts', [{ id: 'post_busy', caption: 'Written down first', workspaceId: account.workspaceId, state: 'scheduled', at, timeZone: 'UTC', timing: 'set', kind: 'post', accountIds: [account.id], media: [], networks: {}, followUps: [], repeat: null, createdAt: at, updatedAt: at }]);
    await wakeSender(page);
    await refreshAsked;
    // The record's table is kept busy for four seconds, as a slow disk would: writing the time waits behind it.
    const held = await page.evaluate(
      () =>
        new Promise<{ status: string; pressedAt?: number }>((resolve, reject) => {
          const open = indexedDB.open('OpenScreenshotGeneratorSocial');
          open.onerror = () => reject(open.error);
          open.onsuccess = () => {
            const db = open.result;
            const tx = db.transaction('deliveries', 'readwrite');
            const store = tx.objectStore('deliveries');
            const until = Date.now() + 4000;
            const busy = () => {
              const read = store.getAll();
              read.onsuccess = () => {
                if (Date.now() < until) busy();
              };
            };
            const first = store.getAll();
            first.onsuccess = () => {
              resolve((first.result as Array<{ status: string; pressedAt?: number }>)[0]);
              busy();
            };
            tx.oncomplete = () => {
              (window as unknown as { __busyUntil: number }).__busyUntil = Date.now();
              db.close();
            };
          };
        })
    );
    expect(held.status).toBe('sending');
    expect(held.pressedAt).toBeUndefined();
    answer();
    await expect.poll(async () => (await bluesky.records()).map((entry) => entry.record.text), { timeout: 20_000 }).toContain('Written down first');
    const busyUntil = await page.evaluate(() => (window as unknown as { __busyUntil?: number }).__busyUntil ?? 0);
    expect(busyUntil).toBeGreaterThan(0);
    // The post went only once the table was free and the time was written.
    expect(postWentAt).toBeGreaterThanOrEqual(busyUntil);
    expect(pressedWhenItWent ?? 0).toBeGreaterThan(0);
    // Posted: the record no longer needs it.
    await expect.poll(async () => (await socialRows<{ status: string }>(page, 'deliveries'))[0]?.status).toBe('posted');
  });

  /**
   * Starts a send of `caption` (which names @friend.bsky.social) and holds it at its last call before the post: the
   * mention's look-up, made after the send has claimed its record. Answers with what lets it go on.
   */
  async function sendHeldBeforePost(page: import('@playwright/test').Page, caption: string): Promise<() => void> {
    const [account] = await socialRows<{ id: string; workspaceId: string }>(page, 'accounts');
    let asked = () => {};
    const lookup = new Promise<void>((resolve) => (asked = resolve));
    let answer = () => {};
    const answered = new Promise<void>((resolve) => (answer = resolve));
    await page.route('https://public.api.bsky.app/xrpc/com.atproto.identity.resolveHandle**', async (route) => {
      if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
      asked();
      await answered;
      await route.fulfill({ status: 200, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify({ did: 'did:plc:friende2e' }) });
    });
    const at = Date.now() - 60_000;
    await putSocialRows(page, 'posts', [{ id: 'post_unkept', caption, workspaceId: account.workspaceId, state: 'scheduled', at, timeZone: 'UTC', timing: 'set', kind: 'post', accountIds: [account.id], media: [], networks: {}, followUps: [], repeat: null, createdAt: at, updatedAt: at }]);
    await wakeSender(page);
    await lookup;
    const [held] = await socialRows<{ status: string; pressedAt?: number }>(page, 'deliveries');
    expect(held.status).toBe('sending');
    expect(held.pressedAt).toBeUndefined();
    return answer;
  }

  test("when the moment Post was pressed can't go into the record (the record is gone), nothing goes", async ({ page, app, isDesktop }) => {
    test.skip(isDesktop, "The browser's own fetch lets the test hold a call before the post; the sender is the same in both");
    const bluesky = await serveBluesky(page, isDesktop);
    const view = await openSocial(page, app);
    await connectBluesky(page, view);
    const go = await sendHeldBeforePost(page, 'Thanks @friend.bsky.social for the help');
    // Meanwhile the record goes (deleted elsewhere): the moment Post is pressed has nowhere to be kept.
    await page.evaluate(
      () =>
        new Promise<void>((resolve, reject) => {
          const open = indexedDB.open('OpenScreenshotGeneratorSocial');
          open.onerror = () => reject(open.error);
          open.onsuccess = () => {
            const db = open.result;
            const tx = db.transaction('deliveries', 'readwrite');
            tx.objectStore('deliveries').clear();
            tx.oncomplete = () => {
              db.close();
              resolve();
            };
            tx.onerror = () => reject(tx.error);
          };
        })
    );
    go();
    // The send stops before the post: nothing reaches Bluesky, and the record says why and when it tries again.
    type Row = { status: string; error?: string; pressedAt?: number };
    await expect.poll(async () => (await socialRows<Row>(page, 'deliveries'))[0]?.status, { timeout: 20_000 }).toBe('retrying');
    const [row] = await socialRows<Row>(page, 'deliveries');
    expect(row.error).toBe("The app couldn't save its note of this post before sending it, so nothing went out. The app tries again in a few minutes");
    expect(row.pressedAt).toBeUndefined();
    expect(await bluesky.records()).toEqual([]);
  });

  test("when the moment Post was pressed can't go into the record (the database refuses the write), nothing goes", async ({ page, app, isDesktop }) => {
    test.skip(isDesktop, "The browser's own fetch lets the test hold a call before the post; the sender is the same in both");
    const bluesky = await serveBluesky(page, isDesktop);
    const view = await openSocial(page, app);
    await connectBluesky(page, view);
    const failures: string[] = [];
    page.on('console', (message) => {
      if (message.type() === 'error' && /could not be kept/.test(message.text())) failures.push(message.text());
    });
    const go = await sendHeldBeforePost(page, 'Thanks @friend.bsky.social for the help');
    // Another connection upgrades the database, as a newer copy of the app opened in another tab does: the app's own
    // connection closes, and every write it tries after that is refused.
    await page.evaluate(
      () =>
        new Promise<void>((resolve, reject) => {
          const look = indexedDB.open('OpenScreenshotGeneratorSocial');
          look.onerror = () => reject(look.error);
          look.onsuccess = () => {
            const version = look.result.version;
            look.result.close();
            const upgrade = indexedDB.open('OpenScreenshotGeneratorSocial', version + 10);
            upgrade.onerror = () => reject(upgrade.error);
            upgrade.onsuccess = () => {
              upgrade.result.close();
              resolve();
            };
          };
        })
    );
    go();
    await expect.poll(() => failures.length, { timeout: 20_000 }).toBeGreaterThan(0);
    // A post that went on would reach Bluesky within moments of that: none does.
    await page.waitForTimeout(3000);
    expect(await bluesky.records()).toEqual([]);
    // Nothing was written after the claim: the record still says the post is on its way, with no moment Post was pressed.
    const [row] = await socialRows<{ status: string; pressedAt?: number }>(page, 'deliveries');
    expect(row.status).toBe('sending');
    expect(row.pressedAt).toBeUndefined();
  });

  test('a one-off post found eight days late gets its record, a notice and Post now', async ({ page, app, isDesktop }) => {
    let bluesky = await serveBluesky(page, isDesktop);
    const view = await openSocial(page, app);
    await connectBluesky(page, view);
    const [account] = await socialRows<{ id: string; workspaceId: string }>(page, 'accounts');
    // Scheduled before a long time away, and never tried: the app was closed the whole time.
    const at = Date.now() - 8 * 24 * 3_600_000;
    await putSocialRows(page, 'posts', [
      { id: 'post_late', workspaceId: account.workspaceId, state: 'scheduled', at, timeZone: 'UTC', timing: 'set', kind: 'post', accountIds: [account.id], caption: 'Planned before a long trip', media: [], networks: {}, followUps: [], repeat: null, createdAt: at - 3_600_000, updatedAt: at - 3_600_000 },
    ]);
    await page.reload();
    // The desktop stand-in starts afresh on a reload.
    if (isDesktop) bluesky = await serveBluesky(page, isDesktop);
    await expect
      .poll(async () => (await socialRows<DeliveryRow & { error?: string }>(page, 'deliveries')).map((row) => [row.status, /more than a day late/.test(row.error ?? '')]), { timeout: 30_000 })
      .toEqual([['failed', true]]);
    const reopened = await openSocial(page, app);
    await section(reopened, 'Inbox').click();
    await reopened.getByRole('button', { name: /more than a day late/ }).first().click();
    const details = page.getByTestId('social-post-details');
    await details.getByRole('button', { name: 'Post now' }).click();
    await expect.poll(async () => (await bluesky.records()).map((record) => record.record.text), { timeout: 20_000 }).toContain('Planned before a long trip');
  });

  test('every plug check that came due while the app was closed is made by one look', async ({ page, app, isDesktop }) => {
    await serveBluesky(page, isDesktop);
    const view = await openSocial(page, app);
    await connectBluesky(page, view);
    const [account] = await socialRows<{ id: string; workspaceId: string }>(page, 'accounts');
    // A post that went out 13 hours ago with a plug waiting: its 6 and 12 hour checks are both due now.
    const postedAt = Date.now() - 13 * 3_600_000;
    await putSocialRows(page, 'plugs', [{ id: 'plug_1', workspaceId: account.workspaceId, accountId: account.id, likes: 100, action: 'repost', text: '', on: true, createdAt: postedAt - 3_600_000 }]);
    await putSocialRows(page, 'posts', [
      { id: 'post_plug', workspaceId: account.workspaceId, state: 'scheduled', at: postedAt, timeZone: 'UTC', timing: 'set', kind: 'post', accountIds: [account.id], caption: 'Plugged', media: [], networks: {}, followUps: [], repeat: null, sentThrough: postedAt, createdAt: postedAt, updatedAt: postedAt },
    ]);
    await putSocialRows(page, 'deliveries', [
      { id: `post_plug|${postedAt}|${account.id}`, postId: 'post_plug', workspaceId: account.workspaceId, runAt: postedAt, accountId: account.id, network: 'bluesky', status: 'posted', attempts: 1, remoteId: `${POST_URI}0`, remoteRef: 'bafyfeed0', postedAt, plug: { plugId: 'plug_1', checks: [], status: 'waiting' }, pendingAt: postedAt + 6 * 3_600_000, updatedAt: postedAt },
    ]);
    await page.reload();
    if (isDesktop) await serveBluesky(page, isDesktop);
    // The likes stay under 100, so the plug waits for its 18 hour check: nothing was dropped along the way.
    await expect
      .poll(async () => (await socialRows<{ plug?: { checks: number[]; status: string }; pendingAt?: number }>(page, 'deliveries')).map((row) => [row.plug?.checks.length, row.plug?.status, row.pendingAt]), { timeout: 30_000 })
      .toEqual([[2, 'waiting', postedAt + 18 * 3_600_000]]);
  });

  test('Bulk tools: a CSV never adds an account left unticked, and another workspace starts with an empty batch', async ({ page, app, isDesktop }) => {
    test.skip(!(await canStoreBlobsInIndexedDb(page)), NO_BLOBS);
    await serveBluesky(page, isDesktop);
    const view = await openSocial(page, app);
    await connectBluesky(page, view);
    await section(view, 'Bulk tools').click();
    // The toggle under Post to (the avatar inside it carries the same title).
    const tick = view.locator(`button[aria-pressed][title="@${HANDLE} on Bluesky"]`);
    await expect(tick).toHaveAttribute('aria-pressed', 'true');
    await tick.click();
    await expect(tick).toHaveAttribute('aria-pressed', 'false');
    await view.locator('input[type="file"][multiple]').setInputFiles([{ name: 'launch.png', mimeType: 'image/png', buffer: png(80, 160) }]);
    await expect(view.getByText('1 of 50 files in this batch')).toBeVisible({ timeout: 20_000 });
    await view.locator('input[type="file"][accept=".csv,text/csv"]').setInputFiles({ name: 'posts.csv', mimeType: 'text/csv', buffer: Buffer.from('file,caption,platforms\nlaunch.png,Launch day,bluesky\n') });
    await expect(view.getByTestId('social-bulk-unticked')).toContainText('The CSV names Bluesky, but no account there is ticked under Post to');
    await view.getByRole('button', { name: 'Schedule 1 post' }).click();
    // Saved without the unticked account, so as a draft to finish, never posted to it.
    await expect
      .poll(async () => (await socialRows<{ caption: string; accountIds: string[]; state: string }>(page, 'posts')).map((post) => [post.caption, post.accountIds, post.state]))
      .toEqual([['Launch day', [], 'draft']]);

    // A half-made batch belongs to its workspace: another one starts empty, so one brand's files can't reach another's posts.
    await view.locator('input[type="file"][multiple]').setInputFiles([{ name: 'second.png', mimeType: 'image/png', buffer: png(80, 160) }]);
    await expect(view.getByText('1 of 50 files in this batch')).toBeVisible({ timeout: 20_000 });
    await view.getByTestId('social-workspace-switcher').click();
    await page.getByRole('menuitem', { name: 'New workspace' }).click();
    await page.getByPlaceholder("Name, such as your app's name").fill('Second app');
    await page.getByRole('button', { name: 'Make the workspace' }).click();
    await expect(view.getByTestId('social-workspace-switcher')).toContainText('Second app');
    await expect(view.getByRole('button', { name: 'Add files to schedule them' })).toBeVisible();
  });

  test('Auto-schedule gives a post the next free weekly time, shown on the week', async ({ page, app }) => {
    const view = await openSocial(page, app);
    await section(view, 'Auto-schedule').click();
    await view.getByRole('button', { name: 'Every day at 12:00 and 18:00' }).click();
    await expect(view).toContainText('14 of 70 times a week');
    await expect(view.getByText('Your next free times')).toBeVisible();

    await section(view, 'Calendar').click();
    // Next week, which always has free times: late on a Sunday every slot of this week is past.
    await view.getByRole('button', { name: 'Forward a week' }).click();
    await expect(view.getByRole('button', { name: /Free slot/ }).first()).toBeVisible();
    await view.getByTestId('social-new-post').click();
    const composer = page.getByTestId('social-composer');
    await composer.getByRole('radio', { name: 'Next free time' }).click();
    await expect(composer).toContainText('Takes');
    await composer.locator('#social-caption').fill('A draft for the next free time');
    await composer.getByRole('button', { name: 'Save draft' }).click();
    await expect(composer).toBeHidden();
    await view.getByRole('radio', { name: 'List', exact: true }).click();
    await expect(view.getByText('A draft for the next free time')).toBeVisible();
    await expect(view.getByText('Draft', { exact: true }).first()).toBeVisible();
  });

  test('Bulk tools: one caption template and a CSV fill a batch of posts', async ({ page, app }) => {
    test.skip(!(await canStoreBlobsInIndexedDb(page)), NO_BLOBS);
    const view = await openSocial(page, app);
    await section(view, 'Bulk tools').click();
    await view.locator('input[type="file"][multiple]').setInputFiles([
      { name: 'onboarding.png', mimeType: 'image/png', buffer: png(80, 160) },
      { name: 'dark-mode.png', mimeType: 'image/png', buffer: png(80, 160) },
    ]);
    await expect(view.getByText('2 of 50 files in this batch')).toBeVisible({ timeout: 20_000 });
    await view.getByPlaceholder(/Day \{n\}/).fill('Day {n}: {name}');
    await view.getByRole('button', { name: 'Put it on every post' }).click();
    const captions = view.locator('table textarea');
    await expect(captions.nth(0)).toHaveValue('Day 1: onboarding');
    await expect(captions.nth(1)).toHaveValue('Day 2: dark-mode');

    await view.locator('input[type="file"][accept=".csv,text/csv"]').setInputFiles({
      name: 'posts.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from('file,caption,date,time,platforms\ndark-mode.png,"Dark mode is here\nTry it tonight",2030-01-15,18:00,bluesky\n'),
    });
    await expect(page.getByText('The CSV filled in 1 post').first()).toBeVisible();
    await expect(captions.nth(1)).toHaveValue('Dark mode is here\nTry it tonight');
  });

  test('Quick edit trims, crops and mutes a video into a new file beside the original, and is changed or undone later', async ({ page, app }) => {
    test.skip(!(await canStoreBlobsInIndexedDb(page)), NO_BLOBS);
    test.skip(!(await page.evaluate(() => typeof VideoEncoder === 'function' && typeof AudioEncoder === 'function')), 'This browser has no WebCodecs encoders');
    const view = await openSocial(page, app);
    const clip = await mp4Clip(page, 3);
    await view.getByTestId('social-new-post').click();
    const composer = page.getByTestId('social-composer');
    await composer.locator('#social-caption').fill('Clip day');
    await composer.locator('input[type="file"][multiple]').first().setInputFiles([{ name: 'clip.mp4', mimeType: 'video/mp4', buffer: clip }]);
    const tile = composer.getByTestId('social-media-tile');
    await expect(tile).toHaveCount(1, { timeout: 20_000 });
    const [source] = await mediaRows(page);
    expect(source).toMatchObject({ name: 'clip.mp4', kind: 'video', width: 640, height: 360, inLibrary: true });

    // Square, slid to the left edge, from a second in, and muted.
    await tile.hover();
    await tile.getByRole('button', { name: 'Quick edit clip.mp4' }).click();
    const dialog = page.getByTestId('social-video-edit');
    await dialog.getByRole('radio', { name: '1:1' }).click();
    const frame = dialog.getByTestId('social-video-crop');
    for (let step = 0; step < 12; step += 1) await frame.press('ArrowLeft');
    const startHandle = dialog.getByRole('slider', { name: 'Start' });
    for (let step = 0; step < 10; step += 1) await startHandle.press('ArrowRight');
    await expect(dialog.getByTestId('social-video-trim')).toContainText(/^0:01\.0 to 0:03\.[01], 2\.[01] s of 3\.[01] s$/);
    await dialog.getByRole('switch', { name: 'Mute the sound' }).click();
    await dialog.getByRole('button', { name: 'Save the edit' }).click();
    await expect(dialog).toBeHidden({ timeout: 60_000 });
    await expect(tile.getByText('Edited', { exact: true })).toBeVisible();

    const first = (await mediaRows(page)).find((row) => row.name === 'clip (edited).mp4')!;
    expect(first).toMatchObject({ kind: 'video', width: 360, height: 360, inLibrary: true });
    expect(Math.abs(first.duration - 2000)).toBeLessThan(150);
    const square = await videoFacts(page, first.id, [[20, 180], [295, 180], [345, 180]]);
    expect(square.tracks).toEqual(['vide']);
    expect(square.loudness).toBe(0);
    // The original's left 320 pixels are red and the rest blue: the square is its left end.
    const [left, middle, right] = square.colours;
    expect(left[0]).toBeGreaterThan(150);
    expect(left[2]).toBeLessThan(100);
    expect(middle[0]).toBeGreaterThan(150);
    expect(right[2]).toBeGreaterThan(150);
    expect(right[0]).toBeLessThan(100);
    expect((await mediaRows(page)).find((row) => row.id === source.id)?.inLibrary).toBe(true);

    // Opened again it shows the edit as it was, made from the original: full frame, with sound.
    await tile.hover();
    await tile.getByRole('button', { name: 'Quick edit clip (edited).mp4' }).click();
    await expect(dialog.getByRole('radio', { name: '1:1' })).toHaveAttribute('aria-checked', 'true');
    await expect(dialog.getByRole('switch', { name: 'Mute the sound' })).toHaveAttribute('aria-checked', 'true');
    await expect(dialog.getByTestId('social-video-trim')).toContainText(/^0:01\.0 to 0:03\.[01], 2\.[01] s of 3\.[01] s$/);
    await dialog.getByRole('radio', { name: 'Full frame' }).click();
    await dialog.getByRole('switch', { name: 'Mute the sound' }).click();
    await dialog.getByRole('button', { name: 'Save the edit' }).click();
    await expect(dialog).toBeHidden({ timeout: 60_000 });
    const second = (await mediaRows(page)).find((row) => row.name === 'clip (edited).mp4' && row.id !== first.id)!;
    expect(second).toMatchObject({ width: 640, height: 360, inLibrary: true });
    // AAC's encoder delay and the padding of its last frame make the sound track up to about 0.15 s longer.
    expect(second.duration).toBeGreaterThan(1900);
    expect(second.duration).toBeLessThan(2300);
    const wide = await videoFacts(page, second.id, [[20, 180], [620, 180]]);
    expect([...wide.tracks].sort()).toEqual(['soun', 'vide']);
    expect(wide.loudness).toBeGreaterThan(0.1);
    expect(wide.colours[0][0]).toBeGreaterThan(150);
    expect(wide.colours[1][2]).toBeGreaterThan(150);
    // The first edit stays while the form is open (another part of it could use it), and leaves the
    // library once the form closes, as no post uses it.
    expect((await mediaRows(page)).find((row) => row.id === first.id)?.inLibrary).toBe(true);
    await composer.getByRole('button', { name: 'Save draft' }).click();
    await expect(composer).toBeHidden();
    await expect.poll(async () => (await mediaRows(page)).find((row) => row.id === first.id)?.inLibrary).toBe(false);
    const [saved] = await socialRows<{ media: unknown[] }>(page, 'posts');
    expect(saved.media).toEqual([{ mediaId: second.id, videoEdit: expect.objectContaining({ start: 1, shape: 'original', mute: false, original: source.id }) }]);

    // Undone from the saved draft: the post uses the original again, and the edit leaves the library.
    await view.getByRole('radio', { name: 'List', exact: true }).click();
    // A draft opens straight in the form.
    await view.getByText('Clip day').first().click();
    const reopened = page.getByTestId('social-composer').getByTestId('social-media-tile');
    await reopened.hover();
    await reopened.getByRole('button', { name: 'Quick edit clip (edited).mp4' }).click();
    await dialog.getByRole('button', { name: 'Use the original' }).click();
    await expect(dialog).toBeHidden();
    await expect(reopened.getByText('Edited', { exact: true })).toHaveCount(0);
    await page.getByTestId('social-composer').getByRole('button', { name: 'Save draft' }).click();
    await expect(page.getByTestId('social-composer')).toBeHidden();
    await expect.poll(async () => (await socialRows<{ media: unknown[] }>(page, 'posts'))[0].media).toEqual([{ mediaId: source.id }]);
    await expect.poll(async () => (await mediaRows(page)).find((row) => row.id === second.id)?.inLibrary).toBe(false);
    expect((await mediaRows(page)).find((row) => row.id === source.id)?.inLibrary).toBe(true);
  });

  test('Quick edit on the Bulk page: the row keeps its own file name for {name} and the CSV', async ({ page, app }) => {
    test.skip(!(await canStoreBlobsInIndexedDb(page)), NO_BLOBS);
    test.skip(!(await page.evaluate(() => typeof VideoEncoder === 'function' && typeof AudioEncoder === 'function')), 'This browser has no WebCodecs encoders');
    const view = await openSocial(page, app);
    const clip = await mp4Clip(page, 2);
    await section(view, 'Bulk tools').click();
    await view.locator('input[type="file"][multiple]').setInputFiles([{ name: 'clip.mp4', mimeType: 'video/mp4', buffer: clip }]);
    await expect(view.getByText('1 of 50 files in this batch')).toBeVisible({ timeout: 20_000 });
    await view.getByRole('button', { name: 'Quick edit clip.mp4' }).click();
    const dialog = page.getByTestId('social-video-edit');
    await dialog.getByRole('radio', { name: '9:16' }).click();
    await dialog.getByRole('switch', { name: 'Mute the sound' }).click();
    await dialog.getByRole('button', { name: 'Save the edit' }).click();
    await expect(dialog).toBeHidden({ timeout: 60_000 });
    const table = view.locator('table');
    await expect(table.getByText('Edited', { exact: true })).toBeVisible();
    await expect(table).toContainText('1. clip.mp4');

    await view.getByPlaceholder(/Day \{n\}/).fill('Day {n}: {name}');
    await view.getByRole('button', { name: 'Put it on every post' }).click();
    await expect(table.locator('textarea').first()).toHaveValue('Day 1: clip');
    await view.locator('input[type="file"][accept=".csv,text/csv"]').setInputFiles({ name: 'posts.csv', mimeType: 'text/csv', buffer: Buffer.from('file,caption\nclip.mp4,From the CSV\n') });
    await expect(page.getByText('The CSV filled in 1 post').first()).toBeVisible();
    await expect(table.locator('textarea').first()).toHaveValue('From the CSV');

    await view.getByRole('button', { name: 'Schedule 1 post' }).click();
    await expect.poll(async () => (await socialRows(page, 'posts')).length).toBe(1);
    const [post] = await socialRows<{ caption: string; media: unknown[] }>(page, 'posts');
    const media = await mediaRows(page);
    const source = media.find((row) => row.name === 'clip.mp4')!;
    const edited = media.find((row) => row.name === 'clip (edited).mp4')!;
    // 9:16 of 640 by 360 is 203 by 360, made 204 wide: H.264 needs even sides.
    expect(edited).toMatchObject({ kind: 'video', width: 204, height: 360 });
    expect(post.caption).toBe('From the CSV');
    expect(post.media).toEqual([{ mediaId: edited.id, videoEdit: expect.objectContaining({ shape: '9:16', mute: true, original: source.id }) }]);
  });

  test("Quick edit: undoing the edit for one network keeps the video the rest of the post still uses", async ({ page, app, isDesktop }) => {
    test.skip(!(await canStoreBlobsInIndexedDb(page)), NO_BLOBS);
    test.skip(!(await page.evaluate(() => typeof VideoEncoder === 'function' && typeof AudioEncoder === 'function')), 'This browser has no WebCodecs encoders');
    await serveBluesky(page, isDesktop);
    const view = await openSocial(page, app);
    await connectBluesky(page, view);
    const clip = await mp4Clip(page, 2);
    await view.getByTestId('social-new-post').click();
    const composer = page.getByTestId('social-composer');
    await composer.getByRole('button', { name: `@${HANDLE}` }).click();
    await composer.locator('#social-caption').fill('One clip, two versions');
    await composer.locator('input[type="file"][multiple]').first().setInputFiles([{ name: 'clip.mp4', mimeType: 'video/mp4', buffer: clip }]);
    const tile = composer.getByTestId('social-media-tile').first();
    await expect(tile).toBeVisible({ timeout: 20_000 });
    const source = (await mediaRows(page)).find((row) => row.name === 'clip.mp4')!;

    // The outside audit's steps: mute the post's video, give Bluesky media of its own (a copy of the
    // post's), and undo the edit there only.
    await tile.hover();
    await tile.getByRole('button', { name: 'Quick edit clip.mp4' }).click();
    const dialog = page.getByTestId('social-video-edit');
    await dialog.getByRole('switch', { name: 'Mute the sound' }).click();
    await dialog.getByRole('button', { name: 'Save the edit' }).click();
    await expect(dialog).toBeHidden({ timeout: 60_000 });
    const muted = (await mediaRows(page)).find((row) => row.name === 'clip (edited).mp4')!;
    await composer.getByRole('tab', { name: /Bluesky/ }).click();
    await composer.getByRole('switch', { name: 'Use different media for Bluesky' }).click();
    const own = composer.getByTestId('social-media-tile').last();
    await own.hover();
    await own.getByRole('button', { name: 'Quick edit clip (edited).mp4' }).click();
    await dialog.getByRole('button', { name: 'Use the original' }).click();
    await expect(dialog).toBeHidden();

    // The post still uses the muted video: it stays, while the form is open and after the draft is saved.
    await page.waitForTimeout(500);
    expect((await mediaRows(page)).find((row) => row.id === muted.id)?.inLibrary).toBe(true);
    await composer.getByRole('button', { name: 'Save draft' }).click();
    await expect(composer).toBeHidden();
    await page.waitForTimeout(1000);
    expect((await mediaRows(page)).find((row) => row.id === muted.id)?.inLibrary).toBe(true);
    const [saved] = await socialRows<{ media: Array<{ mediaId: string }>; networks: { bluesky?: { media?: Array<{ mediaId: string }> } } }>(page, 'posts');
    expect(saved.media.map((item) => item.mediaId)).toEqual([muted.id]);
    expect(saved.networks.bluesky?.media?.map((item) => item.mediaId)).toEqual([source.id]);
  });

  test("Bulk tools: a CSV naming a network the app doesn't know holds that post back as a draft", async ({ page, app, isDesktop }) => {
    test.skip(!(await canStoreBlobsInIndexedDb(page)), NO_BLOBS);
    await serveBluesky(page, isDesktop);
    const view = await openSocial(page, app);
    await connectBluesky(page, view);
    await section(view, 'Bulk tools').click();
    await view.locator('input[type="file"][multiple]').setInputFiles([{ name: 'launch.png', mimeType: 'image/png', buffer: png(80, 160) }]);
    await expect(view.getByText('1 of 50 files in this batch')).toBeVisible({ timeout: 20_000 });
    // The outside audit's probe: platforms=blueskky, with the Bluesky account ticked.
    await view.locator('input[type="file"][accept=".csv,text/csv"]').setInputFiles({ name: 'posts.csv', mimeType: 'text/csv', buffer: Buffer.from('file,caption,platforms\nlaunch.png,Typo day,blueskky\n') });
    await expect(view.getByTestId('social-bulk-held')).toContainText("blueskky, which isn't a network the app knows");
    await view.getByRole('button', { name: 'Schedule 1 post' }).click();
    await expect.poll(async () => (await socialRows<{ state: string; accountIds: string[] }>(page, 'posts')).map((post) => [post.state, post.accountIds.length])).toEqual([['draft', 0]]);
  });

  test('Bulk tools: when saving the batch fails partway, trying again saves the rest and never a second copy', async ({ page, app }) => {
    test.skip(!(await canStoreBlobsInIndexedDb(page)), NO_BLOBS);
    const view = await openSocial(page, app);
    await section(view, 'Bulk tools').click();
    await view.locator('input[type="file"][multiple]').setInputFiles(['one', 'two', 'three'].map((name) => ({ name: `${name}.png`, mimeType: 'image/png', buffer: png(80, 160) })));
    await expect(view.getByText('3 of 50 files in this batch')).toBeVisible({ timeout: 20_000 });
    // The second post can't be written, as on a full disk.
    await page.evaluate(() => {
      const put = IDBObjectStore.prototype.put;
      let posts = 0;
      IDBObjectStore.prototype.put = function (this: IDBObjectStore, ...args: Parameters<typeof put>) {
        if (this.name === 'posts' && ++posts === 2) throw new DOMException('The disk is full', 'QuotaExceededError');
        return put.apply(this, args);
      };
      (window as unknown as { __putBack: () => void }).__putBack = () => {
        IDBObjectStore.prototype.put = put;
      };
    });
    await view.getByRole('button', { name: 'Schedule 3 posts' }).click();
    await expect(page.getByText("1 post saved, the rest weren't").first()).toBeVisible();
    await expect(view.getByText('2 of 50 files in this batch')).toBeVisible();
    expect(await socialRows(page, 'posts')).toHaveLength(1);
    await page.evaluate(() => (window as unknown as { __putBack: () => void }).__putBack());
    await view.getByRole('button', { name: 'Schedule 2 posts' }).click();
    await expect.poll(async () => (await socialRows(page, 'posts')).length).toBe(3);
    await expect(view.getByText('Add files to schedule them')).toBeVisible();
    // The outside audit's probe: spaced a day apart, the rest keep their own times after the failure, and none
    // takes the time of the post saved before it.
    const ats = (await socialRows<{ at: number }>(page, 'posts')).map((post) => post.at).sort((a, b) => a - b);
    expect([ats[1] - ats[0], ats[2] - ats[1]]).toEqual([86_400_000, 86_400_000]);
  });

  test('an agent schedules a post through the Social tools, and asks before posting now', async ({ page, app, isDesktop }) => {
    // The tools an agent calls, through the headless bridge.
    await page.addInitScript(() => {
      (window as unknown as { __OSG_HEADLESS: boolean }).__OSG_HEADLESS = true;
    });
    await app.goto('/');
    await page.waitForFunction(() => (window as unknown as { __osg?: { ready: boolean } }).__osg?.ready === true);
    // After the reload: the desktop stand-in's rules live in the page.
    const bluesky = await serveBluesky(page, isDesktop);
    const call = async (name: string, args: Record<string, unknown>) => {
      const answer = (await page.evaluate(
        ({ name, args }) =>
          (window as unknown as { __osg: { mcp: (message: unknown) => Promise<unknown> } }).__osg.mcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
        { name, args }
      )) as { result?: { isError?: boolean; content?: Array<{ text: string }> } };
      expect(answer.result?.isError ?? false, `${name}: ${answer.result?.content?.[0]?.text}`).toBe(false);
      return JSON.parse(answer.result?.content?.[0]?.text ?? 'null');
    };
    const view = await openSocial(page, app);
    await connectBluesky(page, view);

    const accounts = await call('list_social_accounts', {});
    expect(accounts.accounts).toEqual([expect.objectContaining({ network: 'bluesky', handle: HANDLE, signedIn: true })]);
    const rules = await call('get_social_rules', { networks: ['bluesky'] });
    expect(rules[0]).toEqual(expect.objectContaining({ network: 'bluesky', captionLimit: 300 }));

    const accountIds = [accounts.accounts[0].accountId];
    // Posting right away waits for the person's yes.
    const asked = await call('schedule_social_post', { accountIds, caption: 'From the agent', when: 'now' });
    expect(asked.saved).toBe(false);
    expect(asked.needsConfirmation).toContain('Ask them');
    expect((await bluesky.records()).length).toBe(0);

    const later = await call('schedule_social_post', { accountIds, caption: 'Planned by the agent', when: '2030-06-01 10:00' });
    expect(later).toEqual(expect.objectContaining({ saved: true, state: 'scheduled' }));
    const listed = await call('list_social_posts', { from: '2030-06-01', to: '2030-06-02' });
    expect(listed.runs.map((run: { caption: string; status: string }) => [run.caption, run.status])).toEqual([['Planned by the agent', 'Scheduled']]);

    // An account id from outside this workspace is refused, even beside one from it (the outside audit's probe).
    const foreign = (await page.evaluate(
      (args) =>
        (window as unknown as { __osg: { mcp: (message: unknown) => Promise<unknown> } }).__osg.mcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'update_social_post', arguments: args } }),
      { postId: later.post.postId, accountIds: [...accountIds, 'acct_other_workspace'] }
    )) as { result?: { isError?: boolean; content?: Array<{ text: string }> } };
    expect(foreign.result?.isError).toBe(true);
    expect(foreign.result?.content?.[0]?.text).toContain('Unknown accountIds: acct_other_workspace');

    // Too long for Bluesky: kept as a draft, with the reason.
    const tooLong = await call('schedule_social_post', { accountIds, caption: 'x'.repeat(301), when: '2030-06-02 10:00' });
    expect(tooLong.state).toBe('draft');
    expect(tooLong.errors[0].message).toContain('too long for Bluesky');

    const now = await call('schedule_social_post', { accountIds, caption: 'Posted by the agent', when: 'now', confirmed: true });
    expect(now.saved).toBe(true);
    await expect.poll(async () => (await bluesky.records()).map((record) => record.record.text), { timeout: 20_000 }).toContain('Posted by the agent');

    const refused = await call('delete_social_post', { postId: later.post.postId });
    expect(refused.deleted).toBe(false);
    expect((await call('delete_social_post', { postId: later.post.postId, confirmed: true })).deleted).toBe(true);

    // A daily series whose first day is yesterday: the runs before it was made never were. None goes out and
    // none shows on the calendar. The hour is 12 hours from now, so today's run is never close to this test.
    const pad = (value: number) => String(value).padStart(2, '0');
    const dayOf = (at: number) => `${new Date(at).getFullYear()}-${pad(new Date(at).getMonth() + 1)}-${pad(new Date(at).getDate())}`;
    const hour = (new Date().getHours() + 12) % 24;
    const sentBefore = (await bluesky.records()).length;
    const series = await call('schedule_social_post', { accountIds, caption: 'Every day, twelve hours out', when: `${dayOf(Date.now() - 86_400_000)} ${pad(hour)}:00`, repeat: { every: 'day', interval: 1 }, confirmed: true });
    expect(series).toEqual(expect.objectContaining({ saved: true, state: 'scheduled' }));
    const savedAt = Date.now();
    // The sender wakes within seconds when it thinks something is due.
    await page.waitForTimeout(8_000);
    expect((await bluesky.records()).length).toBe(sentBefore);
    const runs = (await call('list_social_posts', { from: dayOf(Date.now() - 2 * 86_400_000), to: dayOf(Date.now() + 2 * 86_400_000) })).runs.filter((run: { caption: string }) => run.caption === 'Every day, twelve hours out');
    expect(runs.length).toBeGreaterThan(0);
    for (const run of runs as Array<{ runAt: string; status: string }>) {
      expect(Date.parse(run.runAt)).toBeGreaterThan(savedAt);
      expect(run.status).toBe('Scheduled');
    }
  });

  test("approval: an agent's post waits for your OK, a note sends it back to the agent, and approving schedules it", async ({ page, app, isDesktop }) => {
    await page.addInitScript(() => {
      (window as unknown as { __OSG_HEADLESS: boolean }).__OSG_HEADLESS = true;
    });
    await app.goto('/');
    await page.waitForFunction(() => (window as unknown as { __osg?: { ready: boolean } }).__osg?.ready === true);
    const bluesky = await serveBluesky(page, isDesktop);
    const answer = async (name: string, args: Record<string, unknown>) =>
      (await page.evaluate(
        ({ name, args }) =>
          (window as unknown as { __osg: { mcp: (message: unknown) => Promise<unknown> } }).__osg.mcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
        { name, args }
      )) as { result?: { isError?: boolean; content?: Array<{ text: string }> } };
    const call = async (name: string, args: Record<string, unknown>) => {
      const result = await answer(name, args);
      expect(result.result?.isError ?? false, `${name}: ${result.result?.content?.[0]?.text}`).toBe(false);
      return JSON.parse(result.result?.content?.[0]?.text ?? 'null');
    };
    const view = await openSocial(page, app);
    await connectBluesky(page, view);
    await section(view, 'Settings').click();
    await view.getByRole('switch', { name: 'Posts from AI agents wait for my approval' }).click();
    await expect(view.getByRole('switch', { name: 'Posts from AI agents wait for my approval' })).toHaveAttribute('aria-checked', 'true');

    const accounts = await call('list_social_accounts', {});
    const accountIds = [accounts.accounts[0].accountId];
    // Waiting for approval means it can't go out right away.
    const now = await answer('schedule_social_post', { accountIds, caption: 'Right now please', when: 'now', confirmed: true });
    expect(now.result?.isError).toBe(true);
    const asked = await call('schedule_social_post', { accountIds, caption: 'From the agent, for your OK', when: '2030-06-01 10:00' });
    expect(asked).toEqual(expect.objectContaining({ saved: true, state: 'waiting for approval' }));

    // The person sends it back with a note.
    await section(view, 'Inbox').click();
    const waiting = view.getByTestId('social-waiting-approval');
    await expect(waiting).toContainText('From the agent, for your OK');
    await waiting.getByRole('button').first().click();
    const details = page.getByTestId('social-post-details');
    await expect(details.getByTestId('social-approval')).toContainText('An AI agent asked for approval');
    await details.getByRole('button', { name: 'Ask for changes' }).click();
    await details.getByLabel('What should change').fill('Mention dark mode');
    await details.getByRole('button', { name: 'Send back' }).click();
    await expect(details.getByTestId('social-approval')).toContainText('Changes requested: Mention dark mode');
    await page.keyboard.press('Escape');

    // The agent reads the note, changes the post, and it waits again.
    const listed = await call('list_social_posts', { from: '2030-06-01', to: '2030-06-02' });
    const sentBack = listed.runs.find((run: { caption: string }) => run.caption === 'From the agent, for your OK');
    expect(sentBack).toEqual(expect.objectContaining({ status: 'Changes requested', approval: 'changes', changesNote: 'Mention dark mode' }));
    const changed = await call('update_social_post', { postId: sentBack.postId, caption: 'From the agent, now with dark mode' });
    expect(changed.state).toBe('waiting for approval');

    // Approving schedules it for its time. Nothing went to Bluesky before that, and nothing yet: it's for 2030.
    await expect(waiting).toContainText('now with dark mode');
    await waiting.getByRole('button').first().click();
    await details.getByRole('button', { name: 'Approve' }).click();
    // Case matters: "until it's approved." is in the panel before approving too.
    await expect(details.getByTestId('social-approval')).toContainText(/Approved\./);
    await expect
      .poll(async () => (await call('list_social_posts', { from: '2030-06-01', to: '2030-06-02' })).runs.map((run: { caption: string; status: string }) => [run.caption, run.status]))
      .toEqual([['From the agent, now with dark mode', 'Scheduled']]);
    expect((await bluesky.records()).length).toBe(0);
  });

  test.describe("accounts signed in on a network's website", () => {
    // Posting through a network's website is the Windows app's for now; elsewhere it isn't offered.
    test.skip(({ isDesktop }) => !isDesktop || process.platform !== 'win32', "The website way is the Windows app's");
    // Every sign-in window here is signed in as @bee (X user 2), whichever account it belongs to.
    test.use({
      tauriConfig: {
        responses: {
          abs_social_web_open: null,
          abs_social_web_close: null,
          abs_social_web_show: null,
          abs_social_web_signed_in: { signedIn: true, userId: '2' },
          abs_social_web_info: { open: true, visible: false, url: 'https://x.com/bee' },
          // A page of the window says when it began (its `since`), as every page the app reads does.
          abs_social_web_read: JSON.stringify({ found: true, name: 'Bee', since: 1 }),
        },
      },
    });

    /** X accounts signed in on x.com, as an older version of the app could have left them, and Social open on Accounts. */
    async function withXAccounts(page: import('@playwright/test').Page, app: { dismissStartDialog(): Promise<void> }, accounts: Array<{ id: string; remoteId: string; handle: string; profile: string; status?: string }>) {
      await openSocial(page, app);
      const [workspace] = await socialRows<{ id: string }>(page, 'workspaces');
      await putSocialRows(
        page,
        'accounts',
        accounts.map((account) => ({ id: account.id, workspaceId: workspace.id, network: 'x', remoteId: account.remoteId, handle: account.handle, name: account.handle, details: { auth: 'browser', userId: account.remoteId }, status: account.status ?? 'ok', connectedAt: Date.now() }))
      );
      await putSocialRows(page, 'secrets', accounts.map((account) => ({ accountId: account.id, values: { profile: account.profile } })));
      await page.reload();
      const view = await openSocial(page, app);
      await section(view, 'Accounts').click();
      return view;
    }

    test("Sign in again takes only the same account: a window signed in as someone else is turned away, and no one is added", async ({ page, app, tauri }) => {
      const own = 'a'.repeat(32);
      const view = await withXAccounts(page, app, [{ id: 'acct_ant', remoteId: '1', handle: 'ant', profile: own, status: 'needs-sign-in' }]);
      await view.getByRole('button', { name: 'Sign in again to keep posting' }).click();
      const dialog = page.getByRole('dialog');
      await dialog.getByRole('button', { name: 'Sign in to X', exact: true }).click();
      // The app sends the window to the account's own address (x.com/i/user/<id>); only a page that began after
      // that says whose window it is, so the window now answers with a later one.
      await expect
        .poll(async () => (await tauri.callsTo('abs_social_web_open')).some((call) => /^https:\/\/x\.com\/i\/user\//.test((call.args as { url: string }).url)))
        .toBe(true);
      await tauri.setResponse('abs_social_web_read', JSON.stringify({ found: true, name: 'Bee', since: 2 }));
      await expect(dialog.getByText('The window for @ant is signed in as @bee')).toBeVisible();
      // It looked in @ant's own window, and changed nothing: @bee isn't added, and @ant keeps its window.
      expect(new Set((await tauri.callsTo('abs_social_web_open')).map((call) => (call.args as { profile: string }).profile))).toEqual(new Set([own]));
      expect((await socialRows<{ id: string }>(page, 'accounts')).map((row) => row.id)).toEqual(['acct_ant']);
      expect((await socialRows<{ accountId: string; values: { profile: string } }>(page, 'secrets')).map((row) => [row.accountId, row.values.profile])).toEqual([['acct_ant', own]]);
      expect(await tauri.callsTo('abs_social_web_forget')).toEqual([]);
    });

    test('Disconnect leaves a sign-in window another account still uses, and deletes it with the last one', async ({ page, app, tauri }) => {
      const shared = 'b'.repeat(32);
      const view = await withXAccounts(page, app, [
        { id: 'acct_ant', remoteId: '1', handle: 'ant', profile: shared },
        { id: 'acct_bee', remoteId: '2', handle: 'bee', profile: shared },
      ]);
      const disconnect = async (handle: string) => {
        await view.getByRole('button', { name: `Disconnect @${handle}` }).click();
        await page.getByRole('alertdialog').getByRole('button', { name: 'Disconnect', exact: true }).click();
        await expect(view.getByRole('button', { name: `Disconnect @${handle}` })).toHaveCount(0);
      };
      await disconnect('ant');
      // Give a forget a moment to have gone out, had it been asked for.
      await page.waitForTimeout(500);
      expect(await tauri.callsTo('abs_social_web_forget')).toEqual([]);
      await disconnect('bee');
      await expect.poll(async () => (await tauri.callsTo('abs_social_web_forget')).map((call) => (call.args as { profile: string }).profile)).toEqual([shared]);
    });
  });

  test('networks that refuse web pages say so in the browser, and connect in the desktop app', async ({ page, app, isDesktop }) => {
    const view = await openSocial(page, app);
    await section(view, 'Accounts').click();
    const x = view.getByTestId('social-network-x');
    if (isDesktop) await expect(x.getByRole('button', { name: 'Connect X' })).toBeVisible();
    else await expect(x).toContainText('Desktop app');
    await expect(view.getByTestId('social-network-bluesky').getByRole('button', { name: 'Connect Bluesky' })).toBeVisible();
  });

  test.describe('the assistant', () => {
    // Claude Code found and signed in, as the agent spec has it: the app's own agent is there.
    test.use({ tauriConfig: { responses: { abs_claude_detect: { found: true, path: '/usr/local/bin/claude', version: '2.1.285 (Claude Code)', loggedIn: true, authMethod: 'claude.ai', subscriptionType: 'max' } } } });

    test("the app's agent opens beside Social with post ideas, in the desktop app", async ({ page, app, isDesktop }) => {
      const view = await openSocial(page, app);
      const toggle = view.getByTestId('social-assistant-toggle');
      if (!isDesktop) {
        // The browser has no agent, so no button that leads nowhere.
        await expect(toggle).toHaveCount(0);
        return;
      }
      await expect(toggle).toBeVisible({ timeout: 20_000 });
      await toggle.click();
      const panel = view.getByTestId('social-assistant');
      await expect(panel).toBeVisible();
      const idea = panel.getByRole('button', { name: 'Plan a week of posts about my latest update' });
      await expect(idea).toBeVisible();
      await idea.click();
      await expect(panel.locator('textarea').first()).toHaveValue('Plan a week of posts about my latest update');
      // The calendar stays in reach beside it.
      await expect(view.getByTestId('social-calendar')).toBeVisible();
    });
  });
});
