import { buildSync } from 'esbuild';
import { resolve } from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect } from '../fixtures/test';

// Who a network's window is signed in as, read from the page by Social's
// reader (src/lib/social/web/reader), bundled as it ships and run in pages
// laid out the way the sites lay theirs out: the site's own menu with the
// signed-in account's profile link, and a feed whose every post links to
// whoever wrote it. These pages are written for the test, not copies of the
// sites; they hold what the reader goes by.

let bundled = '';
function readerSource(): string {
  if (bundled) return bundled;
  const src = resolve(__dirname, '../../../src');
  bundled = buildSync({
    entryPoints: [resolve(src, 'lib/social/web/reader.ts')],
    bundle: true,
    format: 'iife',
    globalName: 'osgReader',
    target: 'safari15',
    alias: { '@': src },
    write: false,
    logLevel: 'error',
  }).outputFiles[0].text;
  return bundled;
}

/** Serves `body` at `url`, loads it, and puts the reader in it. */
async function readerAt(page: Page, url: string, body: string): Promise<void> {
  await page.route(url, (route) => route.fulfill({ status: 200, contentType: 'text/html', body: `<!doctype html><html><head><meta charset="utf-8"><title>Page</title></head><body style="margin:0;font:14px sans-serif">${body}</body></html>` }));
  await page.goto(url);
  await page.addScriptTag({ content: readerSource() });
}

const stateOf = (page: Page) => page.evaluate(() => (window as unknown as { osgReader: { read(query: { q: string }): { handle: string; since?: number } } }).osgReader.read({ q: 'state' }));
const articlesOf = (page: Page) => page.evaluate(() => (window as unknown as { osgReader: { read(query: { q: string }): Array<{ id: string; text: string; drawn?: boolean }> } }).osgReader.read({ q: 'articles' }));

/** A feed post by `handle`, its author's picture and name linking to their profile, as Threads draws one. */
const threadsPost = (handle: string) => `<div style="display:flex;gap:8px;padding:8px"><a href="/@${handle}"><img alt="" width="36" height="36"></a><div><a href="/@${handle}">${handle}</a><p>A post by ${handle}</p></div></div>`;

test.describe("Social's reader: who a window is signed in as", () => {
  test.skip(({ isDesktop }) => isDesktop, 'The reader is the same page code in every project');

  test("Threads: the profile link in Threads' own menu, never a feed author's, even when the feed comes first and starts at the left edge", async ({ page }) => {
    await page.setViewportSize({ width: 600, height: 800 });
    // A narrow window: the feed starts at the left edge, the menu is a bar kept along the bottom.
    await readerAt(
      page,
      'https://www.threads.com/',
      `<div>${threadsPost('someone.else')}${threadsPost('another.one')}</div>
       <nav style="position:fixed;left:0;right:0;bottom:0;height:56px;display:flex;justify-content:space-around;background:#fff">
         <a href="/">Home</a><a href="/search">Search</a><a href="/@pine.studio">Profile</a>
       </nav>`
    );
    expect((await stateOf(page)).handle).toBe('pine.studio');
    // A page with no menu link to a profile can't say, whatever its feed links to.
    await readerAt(page, 'https://www.threads.com/explore', `<div>${threadsPost('someone.else')}</div>`);
    expect((await stateOf(page)).handle).toBe('');
  });

  test("Instagram: the profile link with its picture in Instagram's menu, never a post's author", async ({ page }) => {
    await page.setViewportSize({ width: 600, height: 800 });
    await readerAt(
      page,
      'https://www.instagram.com/',
      `<main><article style="padding:8px"><a href="/someone.else/"><img alt="someone.else's profile picture" width="32" height="32"></a> <a href="/someone.else/">someone.else</a></article></main>
       <div style="position:fixed;left:0;right:0;bottom:0;height:50px;display:flex;justify-content:space-around;background:#fff">
         <a href="/">Home</a><a href="/explore/">Explore</a><a href="/pine.studio/"><img alt="pine.studio's profile picture" width="24" height="24"></a>
       </div>`
    );
    expect((await stateOf(page)).handle).toBe('pine.studio');
  });

  test("TikTok: only the profile link TikTok marks as its menu's, never a video's author", async ({ page }) => {
    const feed = `<main><div data-e2e="recommend-list-item-container"><a data-e2e="video-author-avatar" href="/@someone.else"><img alt="" width="48" height="48"></a></div></main>`;
    await readerAt(page, 'https://www.tiktok.com/foryou', `${feed}<div style="position:fixed;left:0;top:0;width:72px"><a href="/">For You</a></div>`);
    expect((await stateOf(page)).handle).toBe('');
    await readerAt(page, 'https://www.tiktok.com/following', `${feed}<div style="position:fixed;left:0;top:0;width:72px"><a data-e2e="nav-profile" href="/@pine.studio">Profile</a></div>`);
    expect((await stateOf(page)).handle).toBe('pine.studio');
  });

  test("every site's page says when it began, so a page loaded later is told from the one before", async ({ page }) => {
    // Each site has a reader of its own, and a page of no site (a sign-in provider's) has none.
    const sites = [
      'https://x.com/home',
      'https://www.linkedin.com/feed/',
      'https://www.facebook.com/',
      'https://www.instagram.com/',
      'https://www.threads.com/',
      'https://www.tiktok.com/foryou',
      'https://studio.youtube.com/',
      'https://www.pinterest.com/',
      'https://accounts.e2e.example/signin',
    ];
    for (const url of sites) {
      await readerAt(page, url, '<p>First</p>');
      const first = (await stateOf(page)).since ?? 0;
      expect(first, url).toBeGreaterThan(0);
      expect((await stateOf(page)).since, `${url}, read again`).toBe(first);
      await readerAt(page, url, '<p>Again</p>');
      expect((await stateOf(page)).since ?? 0, `${url}, loaded again`).toBeGreaterThan(first);
    }
  });

  test("X: its spinner under the timeline while more posts load, never its empty status bar or a screen reader's line", async ({ page }) => {
    const loading = (page: Page) => page.evaluate(() => (window as unknown as { osgReader: { read(query: { q: string }): { loadingMore?: boolean } } }).osgReader.read({ q: 'state' }).loadingMore);
    // As x.com draws its timeline in 2026: a status bar of no height kept along the top, the posts, and, while more
    // load, a status box of its own under them.
    const timeline = (spinner: boolean) => `<main style="width:600px">
      <div role="status" style="position:sticky;top:0;height:0"></div>
      <article><p>A post</p><div role="status" style="height:40px">Sending</div></article>
      <div role="status" style="position:absolute;width:1px;height:1px;overflow:hidden">3 new posts</div>
      ${spinner ? '<div role="status" aria-label="Loading" style="min-height:48px"><svg width="26" height="26"></svg></div>' : ''}
    </main>`;
    await readerAt(page, 'https://x.com/pebble', timeline(true));
    expect(await loading(page)).toBe(true);
    await readerAt(page, 'https://x.com/pebble/with_replies', timeline(false));
    expect(await loading(page)).toBe(false);
  });

  test("Instagram, a post's own page: its caption once drawn, none once drawn without one, and not drawn before its date shows", async ({ page }) => {
    const [caption, none, loading] = ['DgdlGlbgABN', 'DgdlGlbgABO', 'DgdlGlbgABP'];
    await readerAt(page, `https://www.instagram.com/p/${caption}/`, `<main><article><time datetime="2026-12-02T12:00:00.000Z">2h</time><h1>Sunset walk by the river</h1></article></main>`);
    expect((await articlesOf(page)).find((post) => post.id === caption)).toMatchObject({ text: 'Sunset walk by the river', drawn: true });
    await readerAt(page, `https://www.instagram.com/p/${none}/`, `<main><article><time datetime="2026-12-02T12:00:00.000Z">2h</time></article></main>`);
    expect((await articlesOf(page)).find((post) => post.id === none)).toMatchObject({ text: '', drawn: true });
    await readerAt(page, `https://www.instagram.com/p/${loading}/`, '<main><div role="progressbar"></div></main>');
    expect((await articlesOf(page)).find((post) => post.id === loading)).toMatchObject({ text: '', drawn: false });
  });
});
