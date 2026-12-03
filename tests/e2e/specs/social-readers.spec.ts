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
const articlesOf = (page: Page) => page.evaluate(() => (window as unknown as { osgReader: { read(query: { q: string }): Array<{ id: string; text: string; title?: string; drawn?: boolean }> } }).osgReader.read({ q: 'articles' }));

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

  test("a column of suggested accounts kept on screen is never the menu: Threads and Instagram name no one from it, on either side", async ({ page }) => {
    await page.setViewportSize({ width: 1000, height: 800 });
    const threadsMenu = (profile: string) => `<nav style="position:fixed;left:0;top:0;bottom:0;width:72px;background:#fff"><a href="/">Home</a><a href="/search">Search</a>${profile}</nav>`;
    const threadsSuggested = (side: string) =>
      `<aside style="position:fixed;${side}:0;top:0;width:240px;background:#fff"><h2>Suggested for you</h2><div><a href="/@suggested.one"><img alt="" width="32" height="32"></a> <a href="/@suggested.one">suggested.one</a> <button>Follow</button></div></aside>`;
    for (const side of ['right', 'left']) {
      // The menu hasn't drawn its profile link (or draws it some other way): the column's one account is not who is signed in.
      await readerAt(page, 'https://www.threads.com/', `<div style="margin:0 260px">${threadsPost('someone.else')}</div>${threadsMenu('')}${threadsSuggested(side)}`);
      expect((await stateOf(page)).handle, `Threads, column on the ${side}`).toBe('');
    }
    // With the menu's own profile link, the menu says.
    await readerAt(page, 'https://www.threads.com/', `<div style="margin:0 260px">${threadsPost('someone.else')}</div>${threadsMenu('<a href="/@pine.studio">Profile</a>')}${threadsSuggested('right')}`);
    expect((await stateOf(page)).handle).toBe('pine.studio');
    // Instagram: the same, with the column's account shown by its picture as Instagram shows the menu's.
    const instagramSuggested = `<div style="position:fixed;right:0;top:0;width:300px;background:#fff">Suggested for you <a href="/suggested.one/"><img alt="suggested.one's profile picture" width="32" height="32"></a> <a href="/suggested.one/">suggested.one</a> <button>Follow</button></div>`;
    const instagramMenu = (profile: string) => `<div style="position:fixed;left:0;top:0;bottom:0;width:72px;background:#fff"><a href="/">Home</a><a href="/explore/">Explore</a>${profile}</div>`;
    await readerAt(page, 'https://www.instagram.com/', `<main style="margin:0 320px"><p>Feed</p></main>${instagramMenu('')}${instagramSuggested}`);
    expect((await stateOf(page)).handle).toBe('');
    await readerAt(page, 'https://www.instagram.com/', `<main style="margin:0 320px"><p>Feed</p></main>${instagramMenu('<a href="/pine.studio/"><img alt="pine.studio\'s profile picture" width="24" height="24"></a>')}${instagramSuggested}`);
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

  test("every site's page says whether it is scrolled to its end, and whether a dialog over it holds it still", async ({ page }) => {
    await page.setViewportSize({ width: 800, height: 600 });
    const read = async () => {
      const state = (await stateOf(page)) as { atBottom?: boolean; covered?: boolean };
      return { atBottom: state.atBottom, covered: state.covered };
    };
    const long = `<main>${Array.from({ length: 40 }, (_, index) => `<p style="height:100px;margin:0">Post ${index}</p>`).join('')}</main>`;
    for (const url of ['https://www.threads.com/@pine', 'https://www.tiktok.com/@pine', 'https://x.com/pine', 'https://www.instagram.com/pine/', 'https://www.linkedin.com/in/pine/recent-activity/all/']) {
      await readerAt(page, url, long);
      expect(await read(), `${url}, at the top`).toEqual({ atBottom: false, covered: false });
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      await expect.poll(read, { message: `${url}, scrolled down` }).toEqual({ atBottom: true, covered: false });
    }
    const notice = `<div role="dialog" aria-modal="true" style="position:fixed;left:100px;top:100px;width:600px;height:400px;overflow:auto;background:#fff"><div style="height:2000px">Your cookie choices</div></div>`;
    // A cookie notice over a page it holds still: the wheel moves the notice, never the page.
    await readerAt(page, 'https://www.threads.com/@pine', `<style>body{overflow:hidden}</style>${long}${notice}`);
    await page.mouse.move(400, 300);
    await page.mouse.wheel(0, 5000);
    await page.waitForTimeout(300);
    expect(await read()).toEqual({ atBottom: false, covered: true });
    // Its posts in a box of their own, with the notice over them: the page itself is at its bottom all the while,
    // but the notice says so.
    await readerAt(page, 'https://www.threads.com/@pine', `<div style="height:100vh;overflow:auto">${long}</div>${notice}`);
    expect((await read()).covered).toBe(true);
    // A list in a box of its own and nothing over it: the page's own end says nothing, the box's does.
    await readerAt(page, 'https://www.threads.com/@pine', `<div id="list" style="height:100vh;overflow:auto">${long}</div>`);
    expect(await read(), 'the box at its top').toEqual({ atBottom: false, covered: false });
    await page.evaluate(() => {
      const list = document.getElementById('list')!;
      list.scrollTop = list.scrollHeight;
    });
    await expect.poll(read, { message: 'the box at its end' }).toEqual({ atBottom: true, covered: false });
    // A page short enough to show all of it is at its end from the start.
    await readerAt(page, 'https://www.threads.com/@pine', '<main><p>One post</p></main>');
    expect(await read()).toEqual({ atBottom: true, covered: false });
  });

  test("every site's page says when it is loading more, by its own marks: a progress bar, a box marked busy, Meta's loading state; never one in a dialog or a post, or with no height", async ({ page }) => {
    await page.setViewportSize({ width: 800, height: 600 });
    const loading = async () => ((await stateOf(page)) as { loadingMore?: boolean }).loadingMore;
    const list = (mark: string) => `<main><p>A post</p><p>Another post</p>${mark}</main>`;
    const marks: Array<[string, string]> = [
      // Threads and Instagram mark their spinner as Meta's sites do.
      ['https://www.threads.com/@pine', '<div data-visualcompletion="loading-state" style="height:32px"><svg aria-label="Loading..." role="img" width="32" height="32"></svg></div>'],
      ['https://www.instagram.com/pine/', '<div role="progressbar" style="height:32px"><svg width="32" height="32"></svg></div>'],
      ['https://www.tiktok.com/@pine', '<div aria-busy="true" style="height:40px"></div>'],
      ['https://www.linkedin.com/in/pine/recent-activity/all/', '<div role="progressbar" style="height:24px"></div>'],
      ['https://www.facebook.com/pine', '<div role="progressbar" data-visualcompletion="loading-state" style="height:40px"></div>'],
    ];
    for (const [url, mark] of marks) {
      await readerAt(page, url, list(mark));
      expect(await loading(), url).toBe(true);
      await readerAt(page, url, list(''));
      expect(await loading(), `${url}, all in`).toBe(false);
    }
    // As Threads draws it for real: a spinner at the foot of a long list, below the screen, kept for as long as more
    // posts exist and filled in only once scrolled to. Not loading until it shows on screen.
    const foot = '<div data-visualcompletion="loading-state" role="status" style="height:24px"><svg aria-label="Loading..." role="img" width="24" height="24"></svg></div>';
    await readerAt(page, 'https://www.threads.com/@pine', `<main>${Array.from({ length: 30 }, (_, index) => `<p style="height:100px;margin:0">Post ${index}</p>`).join('')}${foot}</main>`);
    expect(await loading(), 'the foot of the list, below the screen').toBe(false);
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await expect.poll(loading, { message: 'scrolled to it' }).toBe(true);
    // Not the site's list loading: a progress bar in a dialog or in a post, or one with no height.
    for (const mark of [
      '<div role="dialog"><div role="progressbar" style="height:20px"></div></div>',
      '<article><div role="progressbar" style="height:20px"></div></article>',
      '<div role="progressbar" style="height:4px"></div>',
      '<div role="progressbar" style="height:20px;visibility:hidden"></div>',
    ]) {
      await readerAt(page, 'https://www.threads.com/@pine', list(mark));
      expect(await loading(), mark).toBe(false);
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

  test("Instagram, a post's own page: the caption beside the author's untimed-link block, never a comment; none only when the page itself says so", async ({ page }) => {
    const code = 'DgdlGlbgABN';
    const url = `https://www.instagram.com/p/${code}/`;
    // As instagram.com drew a post's page in 2026: the author over the post, then the caption as the first block (the
    // author and a time that isn't a link), then comments, each with a time linking to the comment and a Reply.
    const said = (title: string) => `<meta property="og:title" content='${title}'>`;
    // A picture with an account tagged in it, whose link isn't drawn until the picture is tapped, then the author.
    const header = `<div role="button"><img alt="" width="300" height="300"><a href="/tagged.friend/" style="position:absolute;width:0;height:0;overflow:hidden">tagged.friend</a></div>
      <div><a href="/pine.studio/"><img alt="" width="32" height="32"></a><a href="/pine.studio/">pine.studio</a> <div role="button">Follow</div></div>`;
    const captionBlock = `<span dir="auto"><div><div><a href="/pine.studio/">pine.studio</a>&nbsp;<span><time datetime="2026-12-02T12:00:00.000Z">2h</time></span></div>
      <span>Sunset walk by the river<br><br><a href="/explore/tags/sunset/">#sunset</a> with <a href="/friend.studio/">@friend.studio</a></span></div></span>`;
    const comment = `<div><div><a href="/someone.else/">someone.else</a> <a href="/p/${code}/c/18365756806247348/"><time datetime="2026-12-03T08:00:00.000Z">5m</time></a></div><span>What a view</span><div role="button">Reply</div></div>`;
    const dateLine = `<a href="/p/${code}/"><time datetime="2026-12-02T12:00:01.000Z">2 hours ago</time></a>`;
    await readerAt(page, url, `${said('Pine Studio on Instagram: "Sunset walk by the river #sunset with @friend.studio"')}<main>${header}${captionBlock}${comment}${dateLine}</main>`);
    expect((await articlesOf(page)).find((post) => post.id === code)).toMatchObject({ text: 'Sunset walk by the river\n\n#sunset with @friend.studio', drawn: true });
    // No caption, and the page says so: the first block is a comment, never taken for the caption.
    await readerAt(page, url, `${said('Pine Studio on Instagram')}<main>${header}${comment}${dateLine}</main>`);
    expect((await articlesOf(page)).find((post) => post.id === code)).toMatchObject({ text: '', drawn: true });
    // The page says there is a caption but it isn't where the reader looks, or the page says nothing either way: can't tell.
    await readerAt(page, url, `${said('Pine Studio on Instagram: "Sunset walk by the river"')}<main>${header}${comment}${dateLine}</main>`);
    expect((await articlesOf(page)).find((post) => post.id === code)).toMatchObject({ text: '', drawn: false });
    await readerAt(page, url, `<main>${header}${comment}${dateLine}</main>`);
    expect((await articlesOf(page)).find((post) => post.id === code)).toMatchObject({ text: '', drawn: false });
    // Still loading.
    await readerAt(page, url, `${said('Pine Studio on Instagram')}<main><div role="progressbar"></div></main>`);
    expect((await articlesOf(page)).find((post) => post.id === code)).toMatchObject({ text: '', drawn: false });
  });

  test("TikTok, a video's own page: the caption its own block shows, mentions as typed, never the next video's or a tile's alt text", async ({ page }) => {
    const [own, next, other] = ['7444444444444444444', '7333333333333333333', '7222222222222222222'];
    // As tiktok.com drew a video's page in 2026: the video in a block of its own, its player named after its id, and
    // more videos listed under it the same way; a column of others beside it, each a tile with alt text.
    const block = (id: string, index: number, author: string, desc: string, drawn = true) => `
      <article id="one-column-item-${index}" data-e2e="recommend-list-item-container">
        <section data-e2e="feed-video"><div id="xgwrapper-0-${id}"><video width="300" height="500"></video></div>
          <a href="/@${author}">${author}</a> · 2h ago
          <div data-e2e="multiline-text-content"><div data-e2e="video-desc">${desc}</div></div>
        </section>
        ${drawn ? `<a data-e2e="video-author-avatar" href="/@${author}"><img alt="" width="48" height="48"></a>` : ''}
      </article>`;
    const caption = `<span data-e2e="desc-span-0_-1">Launch day with </span><a data-e2e="search-common-link" href="/@friend.studio"><p>@Friend Studio</p></a><span data-e2e="desc-span-0_1"> is here</span><br><a data-e2e="search-common-link" href="/tag/launch"><strong>#launch</strong></a>`;
    const tiles = `<div data-e2e="video-detail-related-video"><a href="/@pine.studio/video/${other}"><img alt="An older video created by Pine Studio with Pine Studio's original sound" width="100" height="140"></a></div>`;
    await readerAt(
      page,
      `https://www.tiktok.com/@pine.studio/video/${own}`,
      `<div id="main-content-video_detail">${block(own, 0, 'pine.studio', caption)}${block(next, 1, 'someone.else', '<span>Another video under it</span>')}</div>${tiles}`
    );
    const read = await articlesOf(page);
    expect(read.find((video) => video.id === own)).toMatchObject({ text: 'Launch day with @friend.studio is here\n#launch', drawn: true });
    expect(read.find((video) => video.id === other)).toMatchObject({ text: "An older video created by Pine Studio with Pine Studio's original sound" });
    expect(read.find((video) => video.id === other)?.drawn).toBeUndefined();
    // Before the block shows who posted it, the video isn't drawn yet, whatever the video under it shows.
    await readerAt(page, `https://www.tiktok.com/@pine.studio/video/${own}`, `<div id="main-content-video_detail">${block(own, 0, 'pine.studio', '', false)}${block(next, 1, 'someone.else', '<span>Another video under it</span>')}</div>`);
    expect((await articlesOf(page)).find((video) => video.id === own)).toMatchObject({ text: '', drawn: false });
    // A page that hasn't drawn the video's block at all can't say.
    await readerAt(page, `https://www.tiktok.com/@pine.studio/video/${own}`, `<div id="main-content-video_detail">${block(next, 1, 'someone.else', '<span>Another video under it</span>')}</div>`);
    expect((await articlesOf(page)).find((video) => video.id === own)).toMatchObject({ text: '', drawn: false });
  });

  test("Pinterest, a Pin's own page: its title and words once the Pin shows, in place of a tile that links to it", async ({ page }) => {
    const [own, other] = ['870000000000000001', '870000000000000002'];
    const more = `<div data-test-id="more-ideas"><a href="/pin/${own}/"><img alt="This may contain: a phone on a desk" width="100" height="100"></a><a href="/pin/${other}/"><img alt="Launch day is here" width="100" height="100"></a></div>`;
    // The Pin's picture with its title and words beside it, in a block of its own; more Pins under it.
    await readerAt(
      page,
      `https://www.pinterest.com/pin/${own}/`,
      `<div data-test-id="closeup-body"><div data-test-id="pin-closeup-image"><img alt="This may contain: a phone on a desk" width="300" height="400"></div>
       <div><div data-test-id="pinTitle"><h1>Launch</h1></div>
       <div data-test-id="truncated-description"><div>Launch day is here</div></div></div></div>${more}`
    );
    const read = await articlesOf(page);
    expect(read.find((pin) => pin.id === own)).toMatchObject({ title: 'Launch', text: 'Launch day is here', drawn: true });
    expect(read.find((pin) => pin.id === other)).toMatchObject({ text: 'Launch day is here' });
    expect(read.find((pin) => pin.id === other)?.drawn).toBeUndefined();
    await readerAt(page, `https://www.pinterest.com/pin/${own}/`, `<div role="progressbar"></div>${more}`);
    expect((await articlesOf(page)).find((pin) => pin.id === own)).toMatchObject({ drawn: false });
  });

  test("Pinterest, a Pin's own page: never the title or words of a Pin shown beside it, before it or after", async ({ page }) => {
    const [own, other] = ['870000000000000001', '870000000000000002'];
    const url = `https://www.pinterest.com/pin/${own}/`;
    const closeup = (words: string) => `<div data-test-id="closeup-body"><div data-test-id="pin-closeup-image"><img alt="This may contain: a phone on a desk" width="300" height="400"></div><div>${words}</div></div>`;
    // Another Pin, its link on its picture, its title and words beside it.
    const neighbour = `<div data-test-id="more-ideas"><div><a href="/pin/${other}/"><img alt="" width="100" height="100"></a><div data-test-id="pinTitle"><h1>Launch</h1></div><div data-test-id="truncated-description"><div>Launch day is here</div></div></div></div>`;
    // The Pin has neither: the other's are never taken for its.
    await readerAt(page, url, `${closeup('')}${neighbour}`);
    expect((await articlesOf(page)).find((pin) => pin.id === own)).toMatchObject({ title: '', text: '', drawn: true });
    // Its own, with the other Pin listed first on the page.
    await readerAt(page, url, `${neighbour}${closeup('<div data-test-id="pinTitle"><h1>Sunset</h1></div><div data-test-id="truncated-description"><div>Sunset walk by the river</div></div>')}`);
    expect((await articlesOf(page)).find((pin) => pin.id === own)).toMatchObject({ title: 'Sunset', text: 'Sunset walk by the river', drawn: true });
    // The audit's case: something else's title and words with no link to a Pin at all (a recommendation, a shop
    // card), first on the page, both in the page's one wrapper: only the Pin's own close-up is read.
    const unlinked = `<div data-test-id="recommendation"><div data-test-id="pinTitle"><h1>Launch</h1></div><div data-test-id="truncated-description"><div>Launch day is here</div></div></div>`;
    await readerAt(page, url, `<div id="root">${unlinked}${closeup('<div data-test-id="pinTitle"><h1>Sunset</h1></div><div data-test-id="truncated-description"><div>Sunset walk by the river</div></div>')}</div>`);
    expect((await articlesOf(page)).find((pin) => pin.id === own)).toMatchObject({ title: 'Sunset', text: 'Sunset walk by the river', drawn: true });
    await readerAt(page, url, `<div id="root">${unlinked}${closeup('')}</div>`);
    expect((await articlesOf(page)).find((pin) => pin.id === own)).toMatchObject({ title: '', text: '', drawn: true });
    // Something else's inside the close-up too, beside the Pin's own: which is the Pin's can't be told, so neither.
    await readerAt(page, url, closeup(`<div data-test-id="pinTitle"><h1>Sunset</h1></div><div data-test-id="truncated-description"><div>Sunset walk by the river</div></div>${unlinked}`));
    expect((await articlesOf(page)).find((pin) => pin.id === own)).toMatchObject({ title: '', text: '', drawn: true });
  });

  test("Facebook: a post's id comes from its own date link, never from the link of a post shared into it", async ({ page }) => {
    await page.setViewportSize({ width: 800, height: 900 });
    // A post's header as facebook.com draws it: the poster's picture and name, then the date, whose link goes nowhere
    // ("?__cft__...") until the pointer passes over it.
    const header = (who: string, date: string) =>
      `<div style="display:flex;gap:8px;height:40px"><a href="/${who}"><svg width="40" height="40"><rect width="40" height="40"/></svg></a><div><a href="/${who}" style="display:block">${who}</a><a href="${date}" style="display:block">2h</a></div></div>`;
    const card = (own: string, words: string, shared: string) =>
      `<div role="main"><div aria-posinset="1" style="padding:8px">${header('pine.studio', own)}${words}<div style="border:1px solid #ccc;padding:8px">${header('someone.else', shared)}<div dir="auto">The post that was shared</div></div></div></div>`;
    const unfilled = '?__cft__[0]=AZabc&__tn__=%2CO%2CP-R#?cff';
    const nested = '/someone.else/posts/pfbid0NESTED';
    // Shared with no words of its own: the shared post's header sits right under this one's.
    await readerAt(page, 'https://www.facebook.com/pine.studio', card(unfilled, '', nested));
    expect((await articlesOf(page))[0].id).toBe('#1');
    // With words of its own above the shared post.
    await readerAt(page, 'https://www.facebook.com/pine.studio', card(unfilled, '<div dir="auto" style="height:120px">This one is worth a read</div>', nested));
    expect((await articlesOf(page))[0].id).toBe('#1');
    // Its own date link filled in, as once the pointer passed over it: its own id.
    await readerAt(page, 'https://www.facebook.com/pine.studio', card('/pine.studio/posts/pfbid0OWN', '', nested));
    expect((await articlesOf(page))[0].id).toBe('pfbid0OWN');
    // The audit's case: this post's date shown as plain words, no link, with a shared post right under it whose date
    // link is filled in. The shared post's id is never taken, and there's no date to pass the pointer over.
    const plain = (who: string) =>
      `<div style="display:flex;gap:8px;height:40px"><a href="/${who}"><svg width="40" height="40"><rect width="40" height="40"/></svg></a><div><a href="/${who}" style="display:block">${who}</a><span style="display:block">2h</span></div></div>`;
    const sharedBy = (who: string, picture: boolean) =>
      `<div style="border:1px solid #ccc;padding:8px"><div style="display:flex;gap:8px;height:40px">${picture ? `<a href="/${who}"><svg width="40" height="40"><rect width="40" height="40"/></svg></a>` : ''}<div><a href="/${who}" style="display:block">${who}</a><a href="/${who}/posts/pfbid0NESTED" style="display:block">3d</a></div></div><div dir="auto">The post that was shared</div></div>`;
    const plainCard = (shared: string) => `<div role="main"><div aria-posinset="1" style="padding:8px">${plain('pine.studio')}${shared}</div></div>`;
    const dateBox = () => page.evaluate(() => (window as unknown as { osgReader: { read(query: { q: string; target: string; id: string }): { found: boolean } } }).osgReader.read({ q: 'box', target: 'permalink', id: '1' }).found);
    for (const [shared, what] of [
      [sharedBy('someone.else', true), "someone else's post"],
      [sharedBy('someone.else', false), "someone else's post drawn without a picture"],
      [sharedBy('pine.studio', true), "the poster's own older post"],
    ] as const) {
      await readerAt(page, 'https://www.facebook.com/pine.studio', plainCard(shared));
      expect((await articlesOf(page))[0].id, what).toBe('#1');
      expect(await dateBox(), what).toBe(false);
    }
    // Nor a photo's link right under it, though Facebook gives a photo an id of its own.
    await readerAt(page, 'https://www.facebook.com/pine.studio', plainCard('<a href="/photo/?fbid=700000000000001&set=a.1" style="display:block"><svg width="400" height="300"><rect width="400" height="300"/></svg></a>'));
    expect((await articlesOf(page))[0].id, 'a photo under the header').toBe('#1');
    // Its own date link still found where Facebook draws more in the header: a picture link to the poster's story
    // ring (as facebook.com/Meta draws its own, December 2026), a verified badge in the name's link.
    const ring = `<div role="main"><div aria-posinset="1" style="padding:8px"><div style="display:flex;gap:8px;height:40px"><a href="/stories/7/UzpfSTEw/"><svg width="40" height="40"><rect width="40" height="40"/></svg></a><div><a href="/pine.studio" style="display:block">pine.studio <svg width="12" height="12"><rect width="12" height="12"/></svg></a><a href="/pine.studio/posts/pfbid0OWN" style="display:block">2h</a></div></div>${sharedBy('someone.else', true)}</div></div>`;
    await readerAt(page, 'https://www.facebook.com/pine.studio', ring);
    expect((await articlesOf(page))[0].id).toBe('pfbid0OWN');
  });

  test("Facebook, a post's own date link: never one reached past the post's own header, however small the page draws it (round 7)", async ({ page }) => {
    await page.setViewportSize({ width: 800, height: 900 });
    const at = 'https://www.facebook.com/pine.studio';
    const cardOf = (inside: string) => `<div role="main"><div aria-posinset="1">${inside}</div></div>`;
    const avatar = (who: string) => `<a href="/${who}"><svg width="40" height="40"><rect width="40" height="40"/></svg></a>`;
    // Drawn small, with no picture anywhere: the poster's name, a date in plain words, then a post of the poster's own
    // shared into it, its name and its filled-in date link right under.
    await readerAt(page, at, cardOf('<a href="/pine.studio">pine.studio</a> <span>2h</span><div><a href="/pine.studio">pine.studio</a> <a href="/pine.studio/posts/pfbid0NESTED">3d</a><div dir="auto">The post that was shared</div></div>'));
    expect((await articlesOf(page))[0].id, "the poster's own post shared, no pictures").toBe('#1');
    // The same with no words at all between: only the poster's second name tells the shared post's header begins.
    await readerAt(page, at, cardOf('<a href="/pine.studio">pine.studio</a><div><a href="/pine.studio">pine.studio</a> <a href="/pine.studio/posts/pfbid0NESTED">3d</a></div>'));
    expect((await articlesOf(page))[0].id, "the poster's own post shared, a second name before its date").toBe('#1');
    // The poster's picture and name, a date in plain words, then a shared post whose header is only its date link.
    await readerAt(page, at, cardOf(`<div style="display:flex;gap:8px">${avatar('pine.studio')}<div><a href="/pine.studio">pine.studio</a> <span>2h</span></div></div><div><a href="/someone.else/posts/pfbid0NESTED">3d</a><div dir="auto">The post that was shared</div></div>`));
    expect((await articlesOf(page))[0].id, 'a shared date link with no poster before it').toBe('#1');
    // A link to another post in the post's own words, right under a header whose date is plain words.
    await readerAt(page, at, cardOf(`<div style="display:flex;gap:8px">${avatar('pine.studio')}<div><a href="/pine.studio">pine.studio</a> <span>2h</span></div></div><div dir="auto">Look at <a href="/someone.else/posts/pfbid0LINKED">this</a></div>`));
    expect((await articlesOf(page))[0].id, 'a post linked in the words').toBe('#1');
    // A header as Facebook draws it, separators, Follow and an audience icon with a title of its own: its date found.
    await readerAt(
      page,
      at,
      cardOf(`<div style="display:flex;gap:8px">${avatar('pine.studio')}<div><div><a href="/pine.studio">pine.studio</a> · <div role="button" style="display:inline">Follow</div></div><div><a href="/pine.studio/posts/pfbid0OWN">2h</a> · <svg width="12" height="12"><title>Shared with Public</title><rect width="12" height="12"/></svg></div></div></div><div dir="auto">Launch day is here</div>`)
    );
    expect((await articlesOf(page))[0].id, "the post's own date in a header as Facebook draws it").toBe('pfbid0OWN');
    // Words kept for screen readers outside the links, drawn a pixel wide, as facebook.com/Meta's and /WhatsApp's
    // headers had them (December 2026): what a verified badge means, and the date written out. Still a header.
    const unseen = (words: string) => `<span style="position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0,0,0,0)">${words}</span>`;
    await readerAt(
      page,
      at,
      cardOf(`<div style="display:flex;gap:8px">${avatar('pine.studio')}<div style="position:relative"><div><a href="/pine.studio">pine.studio</a>${unseen('Accounts with a verified badge have been authenticated')}</div><div><a href="/reel/1147279434597097/">1h</a>${unseen('Thursday, December 3, 2026 at 6:13 PM')}</div></div></div><div dir="auto">Launch day is here</div>`)
    );
    expect((await articlesOf(page))[0].id, 'a header with words for screen readers').toBe('1147279434597097');
    // A link that goes nowhere yet, reached past a picture as big as a post's (drawn short): past the header, never its date.
    const dateFound = () => page.evaluate(() => (window as unknown as { osgReader: { read(query: { q: string; target: string; id: string }): { found: boolean } } }).osgReader.read({ q: 'box', target: 'permalink', id: '1' }).found);
    await readerAt(page, at, cardOf(`<div style="display:flex;gap:8px">${avatar('pine.studio')}<div><a href="/pine.studio">pine.studio</a></div></div><div><img alt="" width="400" height="20"></div><a href="?__cft__[0]=AZshared#?cff">3d</a>`));
    expect(await dateFound(), "a date link past a picture as big as a post's").toBe(false);
  });

  test("Threads: a post's words are its own, never those of a post it quotes, drawn in a box of its own inside it, however much longer (round 7)", async ({ page }) => {
    // As threads.com/@zuck drew a quote post (December 2026): the post's box holds the quoted post's box, with its
    // own link and time, and longer words.
    await readerAt(
      page,
      'https://www.threads.com/@pine.studio',
      `<main><div data-pressable-container="true" style="padding:8px">
        <a href="/@pine.studio">pine.studio</a> <a href="/@pine.studio/post/DgHQuRJm8lC"><time datetime="2026-11-24T10:00:00.000Z">11/24/26</time></a>
        <div><span dir="auto">Launch day is here</span></div>
        <div data-pressable-container="true" style="padding:8px;border:1px solid #ccc">
          <a href="/@someone.else">someone.else</a> <a href="/@someone.else/post/DdC7huHldaH"><time datetime="2026-09-09T10:00:00.000Z">09/09/26</time></a>
          <div><span dir="auto">A much longer post by someone else, which the post above quotes, and whose words are not its own</span></div>
        </div>
      </div></main>`
    );
    const posts = await articlesOf(page);
    expect(posts.find((post) => post.id === 'DgHQuRJm8lC')?.text).toBe('Launch day is here');
    expect(posts.find((post) => post.id === 'DdC7huHldaH')?.text).toBe('A much longer post by someone else, which the post above quotes, and whose words are not its own');
  });

  test("TikTok: after Post, only its own \"Continue to post?\" is answered, by the one button saying Post now; another dialog, or the question without that button, never is (round 7)", async ({ page }) => {
    const upload = (dialog: string) =>
      `<div><div data-e2e="caption_container"><div contenteditable="true">Launch day</div></div><button data-e2e="post_video_button" style="width:120px">Post</button></div>${dialog}`;
    const ask = (title: string, buttons: string[]) =>
      `<div role="dialog" style="position:fixed;top:100px;left:100px;width:420px;height:200px;background:#fff"><h2>${title}</h2>${buttons.map((label) => `<button style="width:120px">${label}</button>`).join('')}</div>`;
    const read = () =>
      page.evaluate(() => {
        const reader = (window as unknown as { osgReader: { read(query: { q: string; target?: string }): { asking?: boolean; found?: boolean; x?: number; y?: number } } }).osgReader;
        const next = reader.read({ q: 'box', target: 'next' });
        return { asking: reader.read({ q: 'state' }).asking, found: next.found, pressing: next.found ? (document.elementFromPoint(next.x ?? 0, next.y ?? 0)?.textContent ?? '') : '' };
      });
    const url = 'https://www.tiktok.com/tiktokstudio/upload';
    // The audit's case: TikTok asking to remove the upload, Remove video its last button.
    await readerAt(page, url, upload(ask('Remove this upload?', ['Cancel', 'Remove video'])));
    expect(await read()).toEqual({ asking: false, found: false, pressing: '' });
    // TikTok's own question: its Post now, never Cancel.
    await readerAt(page, url, upload(ask('Continue to post?', ['Cancel', 'Post now'])));
    expect(await read()).toEqual({ asking: true, found: true, pressing: 'Post now' });
    // The question with no Post now, or in another language: never answered.
    await readerAt(page, url, upload(ask('Continue to post?', ['Cancel', 'Continue'])));
    expect((await read()).asking).toBe(false);
    // Another dialog that happens to have a Post now: not TikTok's question, so not answered either.
    await readerAt(page, url, upload(ask('Add a sound before you post?', ['Add sound', 'Post now'])));
    expect(await read()).toEqual({ asking: false, found: false, pressing: '' });
    await readerAt(page, url, upload(ask('¿Continuar con la publicación?', ['Cancelar', 'Publicar ahora'])));
    expect((await read()).asking).toBe(false);
  });

  test("YouTube Studio on Visibility: \"made for kids\" read from the hidden Details step with its words, and Next is never Publish (round 7)", async ({ page }) => {
    const studio = (kids: string, extra = '', next = '') =>
      `<ytcp-uploads-dialog style="display:block"><tp-yt-paper-dialog style="display:block;width:800px;height:600px">
        <div style="display:none"><ytcp-uploads-details>
          <div id="title-textarea"><div id="textbox" contenteditable="true">Launch day</div></div>
          <div id="description-textarea"><div id="textbox" contenteditable="true">What the app does</div></div>
          <tp-yt-paper-radio-button name="VIDEO_MADE_FOR_KIDS_MFK" aria-checked="${kids === 'yes'}">Yes</tp-yt-paper-radio-button>
          <tp-yt-paper-radio-button name="VIDEO_MADE_FOR_KIDS_NOT_MFK" aria-checked="${kids === 'no'}">No</tp-yt-paper-radio-button>${extra}
        </ytcp-uploads-details></div>
        <ytcp-uploads-review style="display:block;height:200px"><div id="privacy-radios"><tp-yt-paper-radio-button name="PUBLIC" aria-checked="true" style="display:block;height:20px">Public</tp-yt-paper-radio-button></div></ytcp-uploads-review>
        ${next}<ytcp-button id="done-button" style="display:inline-block;width:80px;height:30px">Publish</ytcp-button>
      </tp-yt-paper-dialog></ytcp-uploads-dialog>`;
    const read = () =>
      page.evaluate(() => {
        const reader = (window as unknown as { osgReader: { read(query: { q: string; target?: string }): { step?: string; settings?: Record<string, string>; found?: boolean; x?: number; y?: number } } }).osgReader;
        const state = reader.read({ q: 'state' });
        const next = reader.read({ q: 'box', target: 'next' });
        return { step: state.step, held: state.settings?.held, heldKids: state.settings?.heldKids, heldDescription: state.settings?.heldDescription, next: next.found ? (document.elementFromPoint(next.x ?? 0, next.y ?? 0)?.textContent ?? '') : '' };
      });
    const url = 'https://studio.youtube.com/channel/UCpinestudio0000000000aa/videos/upload';
    await readerAt(page, url, studio('no'));
    expect(await read()).toEqual({ step: 'visibility', held: 'yes', heldKids: 'no', heldDescription: 'What the app does', next: '' });
    await readerAt(page, url, studio('yes'));
    expect((await read()).heldKids).toBe('yes');
    // Neither picked: said as neither.
    await readerAt(page, url, studio(''));
    expect((await read()).heldKids).toBe('');
    // A second pair of buttons: which is the video's can't be told, so the window says nothing of what it holds.
    await readerAt(page, url, studio('no', '<tp-yt-paper-radio-button name="VIDEO_MADE_FOR_KIDS_MFK" aria-checked="true">Yes</tp-yt-paper-radio-button><tp-yt-paper-radio-button name="VIDEO_MADE_FOR_KIDS_NOT_MFK" aria-checked="false">No</tp-yt-paper-radio-button>'));
    expect((await read()).held).toBeUndefined();
    // A step with Next drawn: Next itself.
    await readerAt(page, url, studio('no', '', '<ytcp-button id="next-button" style="display:inline-block;width:80px;height:30px">Next</ytcp-button>'));
    expect((await read()).next).toBe('Next');
  });

  test("Instagram's post window: only a notice with one button is answered, Next is never Share, and each step has its own heading (round 7)", async ({ page }) => {
    const postWindow = (caption: boolean, heading: string) =>
      `<div role="dialog" style="position:fixed;top:40px;left:40px;width:700px;height:520px;background:#fff">
        <div style="display:flex;justify-content:space-between;height:40px"><div role="button" style="width:40px">Back</div><h1 style="margin:0">${heading}</h1><div role="button" style="width:60px">${caption ? 'Share' : 'Next'}</div></div>
        <img src="blob:https://www.instagram.com/0" width="300" height="300" alt="">
        ${caption ? '<div contenteditable="true" role="textbox" style="height:80px">Launch day</div>' : ''}
      </div>`;
    const notice = (buttons: string[]) =>
      `<div role="dialog" style="position:fixed;top:150px;left:150px;width:400px;height:180px;background:#eee"><p>Video posts are now shared as reels</p>${buttons.map((label) => `<button style="display:block;width:380px">${label}</button>`).join('')}</div>`;
    const read = () =>
      page.evaluate(() => {
        const reader = (window as unknown as { osgReader: { read(query: { q: string; target?: string }): { asking?: boolean; stepKey?: string; found?: boolean; x?: number; y?: number } } }).osgReader;
        const at = (target: string) => {
          const box = reader.read({ q: 'box', target });
          return box.found ? (document.elementFromPoint(box.x ?? 0, box.y ?? 0)?.textContent ?? '').trim() : '';
        };
        const state = reader.read({ q: 'state' });
        return { asking: state.asking, stepKey: state.stepKey, next: at('next'), post: at('post') };
      });
    const url = 'https://www.instagram.com/';
    await readerAt(page, url, postWindow(false, 'Crop'));
    expect(await read()).toEqual({ asking: false, stepKey: 'Crop', next: 'Next', post: 'Next' });
    // The caption step draws Share where Next was: never Next.
    await readerAt(page, url, postWindow(true, 'Create new post'));
    expect(await read()).toEqual({ asking: false, stepKey: 'Create new post', next: '', post: 'Share' });
    // A notice with one button: answered with it.
    await readerAt(page, url, postWindow(false, 'Edit') + notice(['OK']));
    expect(await read()).toMatchObject({ asking: true, next: 'OK' });
    // A dialog with a choice (Discard or Cancel): never answered.
    await readerAt(page, url, postWindow(false, 'Edit') + notice(['Discard', 'Cancel']));
    expect((await read()).asking).toBe(false);
  });

  test("LinkedIn's post window: Next only in its media editor and Post only with its editor, so one is never the other where both sit in the same place (round 7)", async ({ page }) => {
    const read = () =>
      page.evaluate(() => {
        const reader = (window as unknown as { osgReader: { read(query: { q: string; target?: string }): { found?: boolean; x?: number; y?: number } } }).osgReader;
        const at = (target: string) => {
          const box = reader.read({ q: 'box', target });
          return box.found ? (document.elementFromPoint(box.x ?? 0, box.y ?? 0)?.textContent ?? '').trim() : '';
        };
        return { next: at('next'), post: at('post') };
      });
    const url = 'https://www.linkedin.com/feed/';
    // The post window, its footer drawn like the media editor's.
    await readerAt(page, url, `<div role="dialog" style="width:600px"><div class="share-box"><div class="ql-editor" contenteditable="true" style="height:100px">Launch day</div></div><div class="share-box-footer"><button class="share-box-footer__primary-btn">Post</button></div></div>`);
    expect(await read()).toEqual({ next: '', post: 'Post' });
    // The media editor: its Next, and no Post.
    await readerAt(page, url, `<div role="dialog" style="width:600px"><div class="share-media-editor"><img src="blob:https://www.linkedin.com/0" width="300" height="200" alt=""></div><div class="share-box-footer"><button class="share-box-footer__primary-btn">Next</button></div></div>`);
    expect(await read()).toEqual({ next: 'Next', post: '' });
  });

  test("Pinterest, a Pin's own page without its close-up's mark: no title or words are read and the Pin isn't drawn, whatever else the page shows (round 7)", async ({ page }) => {
    const own = '870000000000000001';
    const url = `https://www.pinterest.com/pin/${own}/`;
    const recommendation = `<div data-test-id="recommendation"><div data-test-id="pinTitle"><h1>Launch</h1></div><div data-test-id="truncated-description"><div>Launch day is here</div></div></div>`;
    // The audit's case: the Pin's picture, and a recommendation's title and words, with no close-up mark around them.
    await readerAt(page, url, `<div id="root"><div data-test-id="pin-closeup-image"><img alt="" width="300" height="400"></div>${recommendation}</div>`);
    expect((await articlesOf(page)).find((pin) => pin.id === own)).toMatchObject({ title: '', text: '', drawn: false });
    // Its words beside its picture, still with no close-up mark: nothing read either.
    await readerAt(page, url, `<div id="root"><div data-test-id="pin-closeup-image"><img alt="" width="300" height="400"></div><div data-test-id="pinTitle"><h1>Sunset</h1></div><div data-test-id="truncated-description"><div>Sunset walk by the river</div></div></div>`);
    expect((await articlesOf(page)).find((pin) => pin.id === own)).toMatchObject({ title: '', text: '', drawn: false });
    // Two close-ups: which is the Pin's can't be told.
    const closeup = (words: string) => `<div data-test-id="closeup-body"><div data-test-id="pin-closeup-image"><img alt="" width="300" height="400"></div>${words}</div>`;
    await readerAt(page, url, closeup('<div data-test-id="pinTitle"><h1>Sunset</h1></div>') + closeup('<div data-test-id="pinTitle"><h1>Launch</h1></div>'));
    expect((await articlesOf(page)).find((pin) => pin.id === own)).toMatchObject({ title: '', text: '', drawn: false });
    // The close-up with its mark: read.
    await readerAt(page, url, closeup('<div data-test-id="pinTitle"><h1>Sunset</h1></div><div data-test-id="truncated-description"><div>Sunset walk by the river</div></div>'));
    expect((await articlesOf(page)).find((pin) => pin.id === own)).toMatchObject({ title: 'Sunset', text: 'Sunset walk by the river', drawn: true });
    // The close-up before its picture shows: not drawn, so words it doesn't show yet aren't taken for none.
    await readerAt(page, url, '<div data-test-id="closeup-body"><div data-test-id="pinTitle"><h1>Sunset</h1></div></div>');
    expect((await articlesOf(page)).find((pin) => pin.id === own)).toMatchObject({ drawn: false });
  });

  test("X: a post's Repost button reposts only where X marks it as one that does; Undo repost by its mark or as pressed, and never by its place in the row (round 7)", async ({ page }) => {
    const post = (actions: string) =>
      `<main><article><a href="/pine/status/1900000000000000001"><time datetime="2026-12-03T10:00:00.000Z">1h</time></a><div lang="en">Launch day is here</div><div role="group">${actions}</div></article></main>`;
    const read = async () => {
      const [found] = (await page.evaluate(() => (window as unknown as { osgReader: { read(query: { q: string }): Array<{ reposted: boolean; repostable?: boolean }> } }).osgReader.read({ q: 'articles' }))) as Array<{ reposted: boolean; repostable?: boolean }>;
      return { reposted: found.reposted, repostable: found.repostable };
    };
    const url = 'https://x.com/pine';
    await readerAt(page, url, post('<div data-engagement-action="reply"><button>1</button></div><div data-engagement-action="retweet"><button>2</button></div><div data-engagement-action="like"><button>3</button></div>'));
    expect(await read()).toEqual({ reposted: false, repostable: true });
    await readerAt(page, url, post('<div data-engagement-action="reply"><button>1</button></div><div data-engagement-action="unretweet"><button>2</button></div><div data-engagement-action="like"><button>3</button></div>'));
    expect(await read()).toEqual({ reposted: true, repostable: false });
    await readerAt(page, url, post('<div data-engagement-action="reply"><button>1</button></div><div data-engagement-action="retweet"><button aria-pressed="true">2</button></div><div data-engagement-action="like"><button>3</button></div>'));
    expect(await read()).toEqual({ reposted: true, repostable: false });
    // Buttons only, in X's order, with no marks: which the second is can't be told.
    await readerAt(page, url, post('<button>1</button><button>2</button><button>3</button>'));
    expect(await read()).toEqual({ reposted: false, repostable: false });
  });
});
