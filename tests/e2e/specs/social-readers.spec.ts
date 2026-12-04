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
    // Something else's inside the close-up too, beside the Pin's own: one Pinterest marks as a recommendation is never
    // the Pin's (round 8), so the Pin's own are read.
    await readerAt(page, url, closeup(`<div data-test-id="pinTitle"><h1>Sunset</h1></div><div data-test-id="truncated-description"><div>Sunset walk by the river</div></div>${unlinked}`));
    expect((await articlesOf(page)).find((pin) => pin.id === own)).toMatchObject({ title: 'Sunset', text: 'Sunset walk by the river', drawn: true });
    // One that nothing marks as something else's: which is the Pin's can't be told, so neither.
    const unmarked = `<div><div data-test-id="pinTitle"><h1>Launch</h1></div><div data-test-id="truncated-description"><div>Launch day is here</div></div></div>`;
    await readerAt(page, url, closeup(`<div data-test-id="pinTitle"><h1>Sunset</h1></div><div data-test-id="truncated-description"><div>Sunset walk by the river</div></div>${unmarked}`));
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
    // Changed on purpose in round 11: the quoted post is never one of the page's own posts (round 7 listed it, with its
    // own words, as a row a find could match).
    expect(posts.map((post) => post.id)).toEqual(['DgHQuRJm8lC']);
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

test.describe("Social's reader: what a page shows is the post's own, and only what the flow knows is pressed (round 8)", () => {
  test.skip(({ isDesktop }) => isDesktop, 'The reader is the same page code in every project');

  type Reader = { osgReader: { read(query: { q: string; target?: string; id?: string }): Record<string, unknown> } };
  /** The state the reader says, and the words where a click on `targets` would land ('' for none found). A target can name its post: "repost-confirm:<id>". */
  const readAt = (page: Page, targets: string[]) =>
    page.evaluate((names) => {
      const reader = (window as unknown as Reader).osgReader;
      const at: Record<string, string> = {};
      for (const name of names) {
        const [target, id] = name.split(':');
        const box = reader.read({ q: 'box', target, ...(id ? { id } : {}) }) as { found?: boolean; x?: number; y?: number };
        at[name] = box.found ? (document.elementFromPoint(box.x ?? 0, box.y ?? 0)?.textContent ?? '').trim() : '';
      }
      return { state: reader.read({ q: 'state' }) as { asking?: boolean; blocked?: boolean; attached: number; menus?: number; toast?: { text: string; status: string; linked?: boolean } | null }, at };
    }, targets);

  const instagramWindow = (media: string) =>
    `<div role="dialog" style="position:fixed;top:40px;left:40px;width:700px;height:520px;background:#fff">
      <div style="display:flex;justify-content:space-between;height:40px"><div role="button" style="width:40px">Back</div><h1 style="margin:0">Crop</h1><div role="button" style="width:60px">Next</div></div>
      ${media}
    </div>`;
  const dialogOver = (words: string, buttons: string[]) =>
    `<div role="dialog" style="position:fixed;top:150px;left:150px;width:400px;height:180px;background:#eee"><p>${words}</p>${buttons.map((label) => `<button style="display:block;width:380px">${label}</button>`).join('')}</div>`;

  test("Instagram: only its own notice (shared as reels, with OK) is answered; any other dialog in front, even with one button, is something the post stops at", async ({ page }) => {
    const url = 'https://www.instagram.com/';
    const picture = '<img src="blob:https://www.instagram.com/0" width="300" height="300" alt="">';
    // The audit's case: a dialog with one button that does something.
    await readerAt(page, url, instagramWindow(picture) + dialogOver('Remove video?', ['Remove video']));
    let read = await readAt(page, ['next']);
    expect(read.state).toMatchObject({ asking: false, blocked: true });
    expect(read.at.next).not.toBe('Remove video');
    // OK, but not the reels notice: not answered either.
    await readerAt(page, url, instagramWindow(picture) + dialogOver('Something went wrong', ['OK']));
    read = await readAt(page, ['next']);
    expect(read.state).toMatchObject({ asking: false, blocked: true });
    expect(read.at.next).not.toBe('OK');
    // The reels notice with something other than OK, or with a second button: not answered.
    await readerAt(page, url, instagramWindow(picture) + dialogOver('Video posts are now shared as reels', ['Share anyway']));
    expect((await readAt(page, ['next'])).state).toMatchObject({ asking: false, blocked: true });
    await readerAt(page, url, instagramWindow(picture) + dialogOver('Video posts are now shared as reels', ['OK', 'Learn more']));
    expect((await readAt(page, ['next'])).state).toMatchObject({ asking: false, blocked: true });
    // Instagram's own notice: answered with its OK.
    await readerAt(page, url, instagramWindow(picture) + dialogOver('Video posts are now shared as reels', ['OK']));
    read = await readAt(page, ['next']);
    expect(read.state).toMatchObject({ asking: true, blocked: false });
    expect(read.at.next).toBe('OK');
    // Nothing in front: nothing blocked.
    await readerAt(page, url, instagramWindow(picture));
    read = await readAt(page, ['next']);
    expect(read.state).toMatchObject({ asking: false, blocked: false });
    expect(read.at.next).toBe('Next');
  });

  test("a post window's files count once each, however many ways the site draws one: Instagram's boxes drawn with a file, LinkedIn's previews", async ({ page }) => {
    const url = 'https://www.instagram.com/';
    const box = (address: string) => `<div style="width:200px;height:200px;background-image:url(&quot;${address}&quot;)"></div>`;
    // A picture from a file, its size set as a site sets it (WebKit draws one that can't load at no size otherwise).
    const pic = (address: string, width = 80, height = 80) => `<img src="${address}" alt="" style="display:block;width:${width}px;height:${height}px">`;
    // One file drawn as a box (Instagram's crop) and as a picture: one. The window is found by the box alone.
    await readerAt(page, url, instagramWindow(box('blob:https://www.instagram.com/a')));
    expect((await readAt(page, [])).state.attached).toBe(1);
    await readerAt(page, url, instagramWindow(box('blob:https://www.instagram.com/a') + pic('blob:https://www.instagram.com/a')));
    expect((await readAt(page, [])).state.attached).toBe(1);
    // Two files: two, a picture of each drawn twice over.
    await readerAt(page, url, instagramWindow(box('blob:https://www.instagram.com/a') + box('blob:https://www.instagram.com/b') + pic('blob:https://www.instagram.com/a') + pic('blob:https://www.instagram.com/b')));
    expect((await readAt(page, [])).state.attached).toBe(2);
    // A video and the picture of itself it shows, in one tile: one.
    await readerAt(page, url, instagramWindow(`<ul><li><video width="200" height="200"><source src="blob:https://www.instagram.com/v"></video>${pic('blob:https://www.instagram.com/poster')}</li></ul>`));
    expect((await readAt(page, [])).state.attached).toBe(1);
    // LinkedIn: the audit's double count, a preview that is also the file's own picture, is one.
    const linkedIn = 'https://www.linkedin.com/feed/';
    const shareBox = (media: string) => `<div role="dialog" style="width:600px"><div class="share-box"><div class="ql-editor" contenteditable="true" style="height:100px">Launch day</div></div>${media}<div class="share-box-footer"><button class="share-box-footer__primary-btn">Post</button></div></div>`;
    await readerAt(page, linkedIn, shareBox(`<div class="share-creation-state__media-preview">${pic('blob:https://www.linkedin.com/1', 300, 200)}</div>`));
    expect((await readAt(page, [])).state.attached).toBe(1);
    await readerAt(page, linkedIn, shareBox(`<div class="share-creation-state__media-preview">${pic('blob:https://www.linkedin.com/1', 300, 200)}${pic('blob:https://www.linkedin.com/2', 300, 200)}</div>`));
    expect((await readAt(page, [])).state.attached).toBe(2);
    // A video preview around the video: one.
    await readerAt(page, linkedIn, shareBox('<div class="share-video-preview" style="width:300px;height:200px"><video src="blob:https://www.linkedin.com/v" width="300" height="200"></video></div>'));
    expect((await readAt(page, [])).state.attached).toBe(1);
    // Pinterest's Pin tool: its preview of the picture and the picture drawn again behind it are one file; two are two.
    const pinTool = 'https://www.pinterest.com/pin-creation-tool/';
    await readerAt(page, pinTool, `<div data-test-id="storyboard-upload-preview">${pic('blob:https://www.pinterest.com/p', 300, 400)}</div>${pic('blob:https://www.pinterest.com/p', 300, 400)}`);
    expect((await readAt(page, [])).state.attached).toBe(1);
    await readerAt(page, pinTool, `<div data-test-id="storyboard-upload-preview">${pic('blob:https://www.pinterest.com/p', 300, 400)}</div>${pic('blob:https://www.pinterest.com/q', 300, 400)}`);
    expect((await readAt(page, [])).state.attached).toBe(2);
  });

  test("Facebook: a post's words are only its own, never those of a post shared into it, which begins with its poster's picture or name", async ({ page }) => {
    const url = 'https://www.facebook.com/pine.studio';
    const header = (who: string, date: string) =>
      `<div style="display:flex;height:56px;gap:8px"><a href="/${who}"><svg width="40" height="40"></svg></a><div><strong><a href="/${who}">${who}</a></strong><div><a href="${date}">2h</a></div></div></div>`;
    const words = (text: string, marked: boolean) => `<div ${marked ? 'data-ad-preview="message"' : ''} style="padding:4px"><div dir="auto">${text}</div></div>`;
    const shared = (marked: boolean) => `<div style="border:1px solid #ccc">${header('alice', '/alice/posts/pfbidSHARED')}${words('Launch day is here', marked)}</div>`;
    const card = (inside: string) => `<div role="feed"><div aria-posinset="1" style="width:500px">${header('pine.studio', '?__cft__[0]=x#')}${inside}<div style="height:20px"></div></div></div>`;
    for (const marked of [true, false]) {
      // The audit's case: a share without words of its own reads as one, never with the shared post's words.
      await readerAt(page, url, card(shared(marked)));
      expect((await articlesOf(page))[0].text, `share without words, marked ${marked}`).toBe('');
      // A share with words of its own: those.
      await readerAt(page, url, card(words('Look at this', marked) + shared(marked)));
      expect((await articlesOf(page))[0].text, `share with words, marked ${marked}`).toBe('Look at this');
      // A post's words above the photo it shows: read.
      await readerAt(page, url, card(words('Launch day is here', marked) + '<a href="/photo/?fbid=12345678"><img width="400" height="300" alt=""></a>'));
      expect((await articlesOf(page))[0].text, `post with a photo, marked ${marked}`).toBe('Launch day is here');
      // A name the words link to is part of them, not where the post's content begins.
      await readerAt(page, url, card(words('Launch day with <a href="/carol">Carol</a> is here', marked) + '<a href="/photo/?fbid=12345678"><img width="400" height="300" alt=""></a>'));
      expect((await articlesOf(page))[0].text, `words with a name in them, marked ${marked}`).toBe('Launch day with Carol is here');
    }
    // The same poster sharing their own older post: its picture again begins it.
    await readerAt(page, url, card(`<div>${header('pine.studio', '/pine.studio/posts/pfbidOLDER')}${words('An older post', true)}</div>`));
    expect((await articlesOf(page))[0].text).toBe('');
    // A shared post that shows only its poster's name, no picture: the name of someone else begins it.
    await readerAt(page, url, card(`<div><strong><a href="/alice">alice</a></strong>${words('Launch day is here', true)}</div>`));
    expect((await articlesOf(page))[0].text).toBe('');
    // The same poster's older post shown by name only, the post's own date filled in: the older post's date begins it.
    const dated = `<div role="feed"><div aria-posinset="1" style="width:500px">${header('pine.studio', '/pine.studio/posts/pfbidNEWER')}<div><strong><a href="/pine.studio">pine.studio</a></strong> <a href="/pine.studio/posts/pfbidOLDER">1y</a>${words('An older post', true)}</div><div style="height:20px"></div></div></div>`;
    await readerAt(page, url, dated);
    expect((await articlesOf(page))[0].text).toBe('');
    // A post by two accounts, its header two names first as on facebook.com/facebook's real post "Facebook and Funke
    // Akindele" (December 2026): the second name is the post's own poster too, so the words after it are still the
    // post's.
    const both = `<div style="display:flex;height:56px;gap:8px"><div><strong><a href="/pine.studio">pine.studio</a> and <a href="/carol">carol</a></strong><div><a href="?__cft__[0]=x#">2h</a></div></div></div>`;
    await readerAt(page, url, `<div role="feed"><div aria-posinset="1" style="width:500px">${both}${words('Launch day is here', true)}<a href="/photo/?fbid=12345678"><img width="400" height="300" alt=""></a></div></div>`);
    expect((await articlesOf(page))[0].text).toBe('Launch day is here');
    // Words in two blocks, the first naming someone: the name is part of the words, so the longer block after it is
    // still the post's.
    await readerAt(page, url, card(`<div style="padding:4px"><div dir="auto">Launch day with <a href="/carol">Carol</a></div><div dir="auto">and the second block of words, the longest of the post</div></div><a href="/photo/?fbid=12345678"><img width="400" height="300" alt=""></a>`));
    expect((await articlesOf(page))[0].text).toBe('and the second block of words, the longest of the post');
  });

  test("Facebook: a post's header ends at a link to anyone else's page, so the date of a post shared into it is never its own (round 6's rule, a case only it catches)", async ({ page }) => {
    const url = 'https://www.facebook.com/pine.studio';
    // The poster's name with no picture link, then someone else's picture and their post's date, all within the
    // header's height and with nothing a person sees outside the links.
    await readerAt(
      page,
      url,
      `<div role="feed"><div aria-posinset="1" style="width:500px">
        <div style="height:30px"><strong><a href="/pine.studio">pine.studio</a></strong></div>
        <div style="display:flex;height:40px;gap:8px"><a href="/alice"><svg width="32" height="32"></svg></a><a href="/alice/posts/pfbidSHAREDY">1d</a></div>
        <div style="height:20px"></div>
      </div></div>`
    );
    expect((await articlesOf(page))[0].id).toBe('#1');
  });

  test("Threads: a post's words are never a block that holds a post it quotes, whatever wraps them", async ({ page }) => {
    const url = 'https://www.threads.com/@pine';
    await readerAt(
      page,
      url,
      `<div data-pressable-container="true">
        <a href="/@pine/post/DOWN1"><time datetime="2026-12-03T10:00:00.000Z">1h</time></a>
        <div dir="auto">
          <span dir="auto">My own words</span>
          <div data-pressable-container="true">
            <a href="/@other/post/DQUOTE1"><time datetime="2026-12-02T10:00:00.000Z">1d</time></a>
            <span dir="auto">The post it quotes, whose words run on much longer than the post's own</span>
          </div>
        </div>
      </div>`
    );
    const posts = await articlesOf(page);
    expect(posts.find((post) => post.id === 'DOWN1')?.text).toBe('My own words');
    // Changed on purpose in round 11: the post it quotes is never listed as one of the page's own.
    expect(posts.map((post) => post.id)).toEqual(['DOWN1']);
    // A quoted post in its own box whose link shows no time: the block around it is still not the post's words.
    await readerAt(
      page,
      url,
      `<div data-pressable-container="true">
        <a href="/@pine/post/DOWN2"><time datetime="2026-12-03T10:00:00.000Z">1h</time></a>
        <div dir="auto"><span dir="auto">My own words</span><div data-pressable-container="true"><a href="/@other/post/DQUOTE2">other</a><span dir="auto">The post it quotes, whose words run on much longer than the post's own</span></div></div>
      </div>`
    );
    expect((await articlesOf(page)).find((post) => post.id === 'DOWN2')?.text).toBe('My own words');
    // A block around the post's own link and time as well as its words: not its words either.
    await readerAt(
      page,
      url,
      `<div data-pressable-container="true">
        <div dir="auto"><a href="/@pine/post/DOWN3"><time datetime="2026-12-03T10:00:00.000Z">1h</time></a> <span dir="auto">My own words</span></div>
      </div>`
    );
    expect((await articlesOf(page)).find((post) => post.id === 'DOWN3')?.text).toBe('My own words');
  });

  test("Pinterest: a Pin's close-up reads only the Pin's own title and words, never a recommendation's, a product's or another card's inside it", async ({ page }) => {
    const own = '870000000000000002';
    const url = `https://www.pinterest.com/pin/${own}/`;
    const closeup = (inside: string) => `<div data-test-id="closeup-body"><div data-test-id="pin-closeup-image"><img alt="" width="300" height="400"></div>${inside}</div>`;
    const fields = (title: string, words: string) => `<div data-test-id="pinTitle"><h1>${title}</h1></div><div data-test-id="truncated-description"><div>${words}</div></div>`;
    // The audit's case: the Pin's own fields absent, a recommendation's inside the close-up.
    await readerAt(page, url, closeup(`<div data-test-id="recommendation-carousel">${fields('Launch', 'Launch day is here')}</div>`));
    expect((await articlesOf(page)).find((pin) => pin.id === own)).toMatchObject({ title: '', text: '' });
    // A product's, or another card's with a picture of its own above its words, unmarked.
    await readerAt(page, url, closeup(`<div data-test-id="product-module">${fields('A mug', 'Ceramic, 12 oz')}</div>`));
    expect((await articlesOf(page)).find((pin) => pin.id === own)).toMatchObject({ title: '', text: '' });
    await readerAt(page, url, closeup(`<div><img alt="" width="200" height="200">${fields('Launch', 'Launch day is here')}</div>`));
    expect((await articlesOf(page)).find((pin) => pin.id === own)).toMatchObject({ title: '', text: '' });
    // Another Pin's, in its link, with no picture and no mark.
    await readerAt(page, url, closeup(`<a href="/pin/870000000000000003/">${fields('Launch', 'Launch day is here')}</a>`));
    expect((await articlesOf(page)).find((pin) => pin.id === own)).toMatchObject({ title: '', text: '' });
    // The Pin's own, with any of those beside them: the Pin's.
    await readerAt(page, url, closeup(`${fields('Sunset', 'Sunset walk by the river')}<div data-test-id="recommendation-carousel">${fields('Launch', 'Launch day is here')}</div>`));
    expect((await articlesOf(page)).find((pin) => pin.id === own)).toMatchObject({ title: 'Sunset', text: 'Sunset walk by the river', drawn: true });
    // The Pin's own words with a comment's photo below them: still the Pin's.
    await readerAt(page, url, closeup(`<div>${fields('Sunset', 'Sunset walk by the river')}<div class="comments"><img alt="" width="160" height="160"></div></div>`));
    expect((await articlesOf(page)).find((pin) => pin.id === own)).toMatchObject({ title: 'Sunset', text: 'Sunset walk by the river' });
    // A part holding the Pin's own picture is the Pin's, however Pinterest marks it (a product Pin's close-up).
    await readerAt(page, url, `<div data-test-id="closeup-body"><div data-test-id="product-closeup"><div data-test-id="pin-closeup-image"><img alt="" width="300" height="400"></div>${fields('Sunset', 'Sunset walk by the river')}</div></div>`);
    expect((await articlesOf(page)).find((pin) => pin.id === own)).toMatchObject({ title: 'Sunset', text: 'Sunset walk by the river', drawn: true });
  });

  test("X: the Repost menu's item is pressed only while it reposts; with Undo repost in the menu, there is none", async ({ page }) => {
    const url = 'https://x.com/i/status/1900000000000000001';
    // The post's own Repost button, its menu open (round 9: the reader asks the post's button which menu is its own).
    // Round 11: the button names the menu it opened (aria-controls), as Base UI's do.
    const status = `<main><article><a href="/pine/status/1900000000000000001"><time datetime="2026-12-03T10:00:00.000Z">1h</time></a><div lang="en">Launch day is here</div><div role="group"><div data-engagement-action="reply"><button>1</button></div><div data-engagement-action="retweet"><button aria-haspopup="menu" aria-expanded="true" aria-controls="repost-menu">2</button></div></div></article></main>`;
    await readerAt(page, url, `${status}<div role="menu" id="repost-menu"><div role="menuitem" data-testid="retweetConfirm" style="width:200px;height:30px">Repost</div></div>`);
    expect((await readAt(page, ['repost-confirm:1900000000000000001'])).at['repost-confirm:1900000000000000001']).toBe('Repost');
    // The audit's case: the menu's item is Undo repost.
    await readerAt(page, url, `${status}<div role="menu" id="repost-menu"><div role="menuitem" data-testid="unretweetConfirm" style="width:200px;height:30px">Undo repost</div></div>`);
    expect((await readAt(page, ['repost-confirm:1900000000000000001'])).at['repost-confirm:1900000000000000001']).toBe('');
    // Changed on purpose in round 11: a marked item in a menu nothing ties to the button (no link either way) is never
    // pressed, as another post's menu marks its Repost the same way.
    await readerAt(page, url, `${status.replace(' aria-controls="repost-menu"', '')}<div role="menu"><div role="menuitem" data-testid="retweetConfirm" style="width:200px;height:30px">Repost</div></div>`);
    expect((await readAt(page, ['repost-confirm:1900000000000000001'])).at['repost-confirm:1900000000000000001']).toBe('');
  });
});

test.describe("Social's reader: only the menu a post's own button opened, toasts a person sees, and words no other post shares (round 9)", () => {
  test.skip(({ isDesktop }) => isDesktop, 'The reader is the same page code in every project');

  type Reader = { osgReader: { read(query: { q: string; target?: string; id?: string }): Record<string, unknown> } };
  const readBox = (page: Page, target: string, id?: string) =>
    page.evaluate(
      ({ target, id }) => {
        const reader = (window as unknown as Reader).osgReader;
        const box = reader.read({ q: 'box', target, ...(id ? { id } : {}) }) as { found?: boolean; x?: number; y?: number };
        return box.found ? (document.elementFromPoint(box.x ?? 0, box.y ?? 0)?.textContent ?? '').trim() : '';
      },
      { target, id }
    );
  const stateNow = (page: Page) => page.evaluate(() => (window as unknown as Reader).osgReader.read({ q: 'state' }) as { menus?: number; toast?: { text: string; status: string; linked?: boolean } | null });
  const articlesNow = (page: Page) => page.evaluate(() => (window as unknown as Reader).osgReader.read({ q: 'articles' }) as unknown as Array<{ id: string; text: string; handle: string; title?: string; drawn?: boolean }>);

  /** An X post with its buttons, as x.com drew them in December 2026: Repost a menu trigger that says whether its menu is open. */
  const xPost = (id: string, expanded: boolean, controls = '') =>
    `<article style="display:block;height:140px"><a href="/pine/status/${id}"><time datetime="2026-12-03T10:00:00.000Z">1h</time></a><div lang="en">Post ${id}</div><div role="group"><div data-engagement-action="reply"><button style="width:40px;height:30px">1</button></div><div data-engagement-action="retweet"><button aria-haspopup="menu" aria-expanded="${expanded}" ${controls ? `aria-controls="${controls}"` : ''} style="width:40px;height:30px">2</button></div></div></article>`;
  const menu = (item: string, id = '') => `<div role="menu" ${id ? `id="${id}"` : ''} style="position:fixed;top:300px;left:300px;width:200px"><div role="menuitem" style="width:200px;height:30px">${item}</div></div>`;
  const A = '1900000000000000001';
  const B = '1900000000000000002';

  test("X: Repost only in the one menu open, and only while the post's own Repost button says the menu is its own; another post's Undo repost is never it", async ({ page }) => {
    const url = 'https://x.com/pine';
    // The audit's case: another post's menu left open, its first item Undo repost, this post's button closed.
    await readerAt(page, url, `<main>${xPost(A, false)}${xPost(B, true)}</main>${menu('Undo repost')}`);
    expect(await readBox(page, 'repost-confirm', A)).toBe('');
    expect((await stateNow(page)).menus).toBe(1);
    // The post's own button open, naming the one menu (round 11: a link between the two is needed): its first item.
    await readerAt(page, url, `<main>${xPost(A, true, 'menu-a')}${xPost(B, false)}</main>${menu('Repost', 'menu-a')}`);
    expect(await readBox(page, 'repost-confirm', A)).toBe('Repost');
    // Changed on purpose in round 11: the button open with no link to the menu, nor the menu to it, can't say it's its own.
    await readerAt(page, url, `<main>${xPost(A, true)}${xPost(B, false)}</main>${menu('Repost')}`);
    expect(await readBox(page, 'repost-confirm', A)).toBe('');
    // Two menus open: which is the post's can't be told.
    await readerAt(page, url, `<main>${xPost(A, true)}${xPost(B, true)}</main>${menu('Repost')}${menu('Undo repost').replace('top:300px', 'top:400px')}`);
    expect(await readBox(page, 'repost-confirm', A)).toBe('');
    expect((await stateNow(page)).menus).toBe(2);
    // The button names another menu as its own.
    await readerAt(page, url, `<main>${xPost(A, true, 'menu-a')}</main>${menu('Undo repost', 'menu-b')}`);
    expect(await readBox(page, 'repost-confirm', A)).toBe('');
    await readerAt(page, url, `<main>${xPost(A, true, 'menu-a')}</main>${menu('Repost', 'menu-a')}`);
    expect(await readBox(page, 'repost-confirm', A)).toBe('Repost');
    // No post named: none.
    expect(await readBox(page, 'repost-confirm')).toBe('');
    // No menu open: none, and the page says so.
    await readerAt(page, url, `<main>${xPost(A, false)}</main>`);
    expect(await readBox(page, 'repost-confirm', A)).toBe('');
    expect((await stateNow(page)).menus).toBe(0);
  });

  test("X: its toast is the one a person sees, never a 1x1 screen reader's line announcing the page; a toast that links anywhere says so", async ({ page }) => {
    const url = 'https://x.com/home';
    const toast = (inside: string) => `<section aria-live="polite" style="position:fixed;bottom:0;left:0;width:600px;height:48px">${inside}</section>`;
    // The live case (December 2026): the toast, then X's 1x1 announcer saying the page it opened.
    await readerAt(page, url, `${toast('Your post was sent. <a>View</a>')}<div aria-live="polite" style="position:absolute;width:1px;height:1px;overflow:hidden">Home / X</div>`);
    expect((await stateNow(page)).toast).toMatchObject({ text: 'Your post was sent. View', status: '', linked: true });
    // Words with no link: no link said.
    await readerAt(page, url, toast('Whoops! You already said that.'));
    expect((await stateNow(page)).toast).toMatchObject({ text: 'Whoops! You already said that.', linked: false });
    // With the post's own link: its id.
    await readerAt(page, url, toast(`Your post was sent. <a href="/pine/status/${A}">View</a>`));
    expect((await stateNow(page)).toast).toMatchObject({ status: A, linked: true });
  });

  test("X: a post's words are never those of a post it quotes, which X draws in a link box inside it, on older pages and the 2026 site alike, even when the post has none of its own", async ({ page }) => {
    const url = 'https://x.com/pine';
    const quoted = `<div role="link" style="display:block;border:1px solid #ccc"><a href="/other/status/${B}">other</a><div data-testid="tweetText" lang="en">The quoted post's words, longer than the post's own</div></div>`;
    // Older pages: the post's words marked tweetText, and the quoted post's too.
    await readerAt(page, url, `<main><article data-testid="tweet"><a href="/pine/status/${A}"><time datetime="2026-12-03T10:00:00.000Z">1h</time></a>${quoted}</article></main>`);
    expect((await articlesNow(page)).find((post) => post.id === A)?.text).toBe('');
    await readerAt(page, url, `<main><article data-testid="tweet"><a href="/pine/status/${A}"><time datetime="2026-12-03T10:00:00.000Z">1h</time></a><div data-testid="tweetText" lang="en">My own words</div>${quoted}</article></main>`);
    expect((await articlesNow(page)).find((post) => post.id === A)?.text).toBe('My own words');
    // The 2026 site: each post in a link box around it, the quoted one in a link box (and an article) inside.
    const nested = `<div role="link" style="display:block"><article style="display:block"><a href="/other/status/${B}">other</a><div lang="en">The quoted post's words, longer than the post's own</div></article></div>`;
    await readerAt(page, url, `<main><div role="link" data-href="/pine/status/${A}"><article style="display:block"><a href="/pine/status/${A}"><time datetime="2026-12-03T10:00:00.000Z">1h</time></a>${nested}</article></div></main>`);
    expect((await articlesNow(page)).find((post) => post.id === A)?.text).toBe('');
    await readerAt(page, url, `<main><div role="link" data-href="/pine/status/${A}"><article style="display:block"><a href="/pine/status/${A}"><time datetime="2026-12-03T10:00:00.000Z">1h</time></a><div lang="en">My own words</div>${nested}</article></div></main>`);
    expect((await articlesNow(page)).find((post) => post.id === A)?.text).toBe('My own words');
    // A quoted post drawn as an article of its own with no link box around it: still the quoted post's words.
    await readerAt(page, url, `<main><div role="link" data-href="/pine/status/${A}"><article style="display:block"><a href="/pine/status/${A}"><time datetime="2026-12-03T10:00:00.000Z">1h</time></a><article style="display:block"><a href="/other/status/${B}">other</a><div lang="en">The quoted post's words</div></article></article></div></main>`);
    expect((await articlesNow(page)).find((post) => post.id === A)?.text).toBe('');
  });

  test("Facebook: a post shared into another whose poster has no link is still another post's: its picture, its name, or its date begins it", async ({ page }) => {
    const url = 'https://www.facebook.com/pine.studio';
    const header = `<div style="display:flex;height:56px;gap:8px"><a href="/pine.studio"><svg width="40" height="40"></svg></a><div><h2 style="margin:0;font-size:14px"><a href="/pine.studio">pine.studio</a></h2><div><a href="?__cft__[0]=x#">2h</a></div></div></div>`;
    const words = (text: string, marked: boolean) => `<div ${marked ? 'data-ad-preview="message"' : ''} style="padding:4px"><div dir="auto">${text}</div></div>`;
    const card = (inside: string) => `<div role="feed"><div aria-posinset="1" style="width:500px">${header}${inside}<div style="height:20px"></div></div></div>`;
    for (const marked of [true, false]) {
      // The audit's case: the shared post's poster drawn with no link, its picture and name both plain.
      await readerAt(page, url, card(`<div style="border:1px solid #ccc"><div style="display:flex;height:48px;gap:8px"><svg width="40" height="40"></svg><strong>alice</strong></div>${words('Launch day is here', marked)}</div>`));
      expect((await articlesNow(page))[0].text, `poster with no link, marked ${marked}`).toBe('');
      // Its name only, plain, with its own date: the post's own date links nowhere yet, so any post's date begins another post.
      await readerAt(page, url, card(`<div><strong>alice</strong> <a href="/alice/posts/pfbidSHARED">1d</a>${words('Launch day is here', marked)}</div>`));
      expect((await articlesNow(page))[0].text, `name and date, marked ${marked}`).toBe('');
      // Its name only, as a heading, with nothing else.
      await readerAt(page, url, card(`<div><h3 style="margin:0;font-size:14px">alice</h3>${words('Launch day is here', marked)}</div>`));
      expect((await articlesNow(page))[0].text, `name as a heading, marked ${marked}`).toBe('');
      // Only its poster's name, as a plain link: someone else's page begins it (round 8's rule).
      await readerAt(page, url, card(`<div><a href="/alice">alice</a>${words('Launch day is here', marked)}</div>`));
      expect((await articlesNow(page))[0].text, `name as a plain link, marked ${marked}`).toBe('');
      // Only its poster's picture, with no link, name or date.
      await readerAt(page, url, card(`<div style="border:1px solid #ccc"><svg width="40" height="40"></svg>${words('Launch day is here', marked)}</div>`));
      expect((await articlesNow(page))[0].text, `picture only, marked ${marked}`).toBe('');
      // Only its own date, its poster not drawn at all: the post's own date links nowhere yet, so it is another post's.
      await readerAt(page, url, card(`<div><a href="/alice/posts/pfbidSHARED">1d</a>${words('Launch day is here', marked)}</div>`));
      expect((await articlesNow(page))[0].text, `date only, marked ${marked}`).toBe('');
      // The post's own words before it: those.
      await readerAt(page, url, card(`${words('Look at this', marked)}<div style="border:1px solid #ccc"><div style="display:flex;height:48px;gap:8px"><svg width="40" height="40"></svg><strong>alice</strong></div>${words('Launch day is here', marked)}</div>`));
      expect((await articlesNow(page))[0].text, `own words first, marked ${marked}`).toBe('Look at this');
    }
    // A header with the poster's name only, sharing the same poster's older post that shows only its picture link: that
    // picture's link begins the shared post (round 8's rule), as the page shows no second picture or name.
    const nameOnly = `<div style="height:56px"><h2 style="margin:0;font-size:14px"><a href="/pine.studio">pine.studio</a></h2><div><a href="?__cft__[0]=x#">2h</a></div></div>`;
    await readerAt(page, url, `<div role="feed"><div aria-posinset="1" style="width:500px">${nameOnly}<div><a href="/pine.studio"><svg width="40" height="40"></svg></a>${words('An older post', true)}</div><div style="height:20px"></div></div></div>`);
    expect((await articlesNow(page))[0].text).toBe('');
    // A post as facebook.com draws one (December 2026): the header, the words, then its photo: the words.
    await readerAt(page, url, card(`${words('Launch day is here', true)}<a href="/photo/?fbid=12345678"><img alt="" style="display:block;width:400px;height:300px"></a>`));
    expect((await articlesNow(page))[0].text).toBe('Launch day is here');
    // An icon in a button of the header (its menu, its close), however big: a button's, never a poster's picture.
    await readerAt(page, url, card(`<div role="button" style="display:inline-block"><svg width="24" height="24"></svg></div>${words('Launch day is here', false)}`));
    expect((await articlesNow(page))[0].text).toBe('Launch day is here');
  });

  test("Threads, Facebook, LinkedIn and Pinterest: a toast that links anywhere says so, as a toast that tells of something the site did", async ({ page }) => {
    const toastOf = (url: string, inside: string) => readerAt(page, url, inside).then(() => stateNow(page));
    expect((await toastOf('https://www.threads.com/', '<div role="status" style="width:300px;height:40px">Posted <a href="#">View</a></div>')).toast).toMatchObject({ linked: true });
    expect((await toastOf('https://www.threads.com/', '<div role="status" style="width:300px;height:40px">Something went wrong</div>')).toast).toMatchObject({ linked: false });
    expect((await toastOf('https://www.facebook.com/', '<div role="status" style="width:300px;height:40px">Your post is now published. <a href="#">View</a></div>')).toast).toMatchObject({ linked: true });
    expect((await toastOf('https://www.facebook.com/', '<div role="status" style="width:300px;height:40px">Something went wrong</div>')).toast).toMatchObject({ linked: false });
    expect((await toastOf('https://www.linkedin.com/feed/', '<ul class="artdeco-toasts_toasts"><li class="artdeco-toast-item" style="width:300px;height:40px">Post successful. <a href="#">View post</a></li></ul>')).toast).toMatchObject({ linked: true });
    expect((await toastOf('https://www.linkedin.com/feed/', '<ul class="artdeco-toasts_toasts"><li class="artdeco-toast-item" style="width:300px;height:40px">Something went wrong</li></ul>')).toast).toMatchObject({ linked: false });
    expect((await toastOf('https://www.pinterest.com/pin-creation-tool/', '<div data-test-id="toast" style="width:300px;height:40px">Saved to Ideas <a href="#">See it</a></div>')).toast).toMatchObject({ linked: true });
    expect((await toastOf('https://www.pinterest.com/pin-creation-tool/', '<div data-test-id="toast" style="width:300px;height:40px">Something went wrong</div>')).toast).toMatchObject({ linked: false });
  });

  test("Threads: a quoted post drawn without its own box is still never the post's words: its link, its poster's link or picture begins it, and a block around both holds the quoted words too", async ({ page }) => {
    const url = 'https://www.threads.com/@pine';
    const own = `<a href="/@pine/post/DOWN1"><time datetime="2026-12-03T10:00:00.000Z">1h</time></a>`;
    const post = (inside: string) => `<div data-pressable-container="true"><a href="/@pine"><img alt="" style="width:36px;height:36px"></a><a href="/@pine">pine</a>${own}${inside}</div>`;
    const longer = 'The quoted post, whose words run on much longer than the post&#39;s own';
    const read = async () => (await articlesNow(page)).find((entry) => entry.id === 'DOWN1')?.text;
    // The audit's cases: a quoted post with no box of its own, begun by its own link, by its poster's link, or by its poster's picture.
    await readerAt(page, url, post(`<span dir="auto">My own words</span><div><a href="/@other/post/DQUOTE1">other</a><span dir="auto">${longer}</span></div>`));
    expect(await read()).toBe('My own words');
    await readerAt(page, url, post(`<span dir="auto">My own words</span><div><a href="/@other">other</a><span dir="auto">${longer}</span></div>`));
    expect(await read()).toBe('My own words');
    await readerAt(page, url, post(`<span dir="auto">My own words</span><div><img alt="" style="width:24px;height:24px"><span dir="auto">${longer}</span></div>`));
    expect(await read()).toBe('My own words');
    // A block around the post's words and the quoted post's poster and words: not the post's words either.
    await readerAt(page, url, post(`<div dir="auto"><span dir="auto">My own words</span><a href="/@other">other</a><span dir="auto">${longer}</span></div>`));
    expect(await read()).toBe('My own words');
    // A block holding the quoted post's words as bare text, in its box or after its link and time: none of it is the
    // post's (rounds 7 and 8's rules).
    await readerAt(page, url, post(`<div dir="auto">My own words<div data-pressable-container="true"><a href="/@other/post/DQUOTE9"><time datetime="2026-12-02T10:00:00.000Z">1d</time></a>${longer}</div></div>`));
    expect(await read()).toBe('');
    await readerAt(page, url, post(`<div dir="auto">My own words<a href="/@other/post/DQUOTE8"><time datetime="2026-12-02T10:00:00.000Z">1d</time></a>${longer}</div>`));
    expect(await read()).toBe('');
    await readerAt(page, url, post(`<div dir="auto">My own words<div data-pressable-container="true"><a href="/@other/post/DQUOTE7">other</a>${longer}</div></div>`));
    expect(await read()).toBe('');
    // A mention in the post's own words is part of them.
    await readerAt(page, url, post(`<span dir="auto">Launch day with <a href="/@carol">@carol</a> is here</span>`));
    expect(await read()).toBe('Launch day with @carol is here');
    // Words shorter than the time's own text above them: the words, never the time (Threads draws it beside the date, as on threads.com).
    await readerAt(page, url, `<div data-pressable-container="true"><a href="/@pine">pine</a><span dir="auto">15h</span>${own}<span dir="auto">Hi</span></div>`);
    expect(await read()).toBe('Hi');
  });

  test("Pinterest: a part Pinterest marks as a recommendation is never the Pin's, even when it holds the Pin's own picture: its words and title are read as none, and the Pin as not drawn", async ({ page }) => {
    const own = '870000000000000002';
    const url = `https://www.pinterest.com/pin/${own}/`;
    const fields = (title: string, words: string) => `<div data-test-id="pinTitle"><h1>${title}</h1></div><div data-test-id="truncated-description"><div>${words}</div></div>`;
    const picture = `<div data-test-id="pin-closeup-image"><img alt="" width="300" height="400"></div>`;
    // The audit's case: a marked recommendation around the Pin's picture and its own title and words.
    await readerAt(page, url, `<div data-test-id="closeup-body"><div data-test-id="recommendation-module">${picture}${fields('Launch', 'Launch day is here')}</div></div>`);
    expect((await articlesNow(page)).find((pin) => pin.id === own)).toMatchObject({ title: '', text: '', drawn: false });
    // A product Pin's own close-up around its picture and fields: the Pin's (round 8).
    await readerAt(page, url, `<div data-test-id="closeup-body"><div data-test-id="product-closeup">${picture}${fields('Sunset', 'Sunset walk by the river')}</div></div>`);
    expect((await articlesNow(page)).find((pin) => pin.id === own)).toMatchObject({ title: 'Sunset', text: 'Sunset walk by the river', drawn: true });
    // A shopping part that doesn't hold the Pin's picture: a product beside the Pin.
    await readerAt(page, url, `<div data-test-id="closeup-body">${picture}<div data-test-id="shop-the-look">${fields('A mug', 'Ceramic, 12 oz')}</div></div>`);
    expect((await articlesNow(page)).find((pin) => pin.id === own)).toMatchObject({ title: '', text: '' });
  });

  test("LinkedIn: a post shared into a card is never the card's own words, and a card written by a company is never taken for the member's", async ({ page }) => {
    const url = 'https://www.linkedin.com/in/pine/recent-activity/all/';
    const actor = (href: string, name: string) => `<div class="update-components-actor"><a class="update-components-actor__meta-link" href="${href}">${name}</a></div>`;
    const card = (id: string, inside: string) => `<div data-urn="urn:li:activity:${id}" style="display:block;width:500px">${inside}</div>`;
    const shared = `<div class="update-components-mini-update-v2">${actor('https://www.linkedin.com/company/acme/', 'Acme')}<div class="update-components-text">Launch day is here</div></div>`;
    // A share with no words of its own: none, never the shared post's.
    await readerAt(page, url, card('7400000000000000001', `${actor('https://www.linkedin.com/in/pine/', 'Pine')}${shared}`));
    expect((await articlesNow(page))[0]).toMatchObject({ handle: 'pine', text: '' });
    // A share with words of its own: those.
    await readerAt(page, url, card('7400000000000000001', `${actor('https://www.linkedin.com/in/pine/', 'Pine')}<div class="update-components-text">Look at this</div>${shared}`));
    expect((await articlesNow(page))[0]).toMatchObject({ handle: 'pine', text: 'Look at this' });
    // A company's post (one the member reposted): its author is the company, never "no one".
    await readerAt(page, url, card('7400000000000000002', `${actor('https://www.linkedin.com/company/acme/', 'Acme')}<div class="update-components-text">Launch day is here</div>`));
    const company = (await articlesNow(page))[0];
    expect(company.handle).not.toBe('');
    expect(company.handle.toLowerCase()).not.toBe('pine');
    // A card with words of its own and no author link of its own, sharing someone else's post: the shared post's author
    // is never taken for the card's (it would make the member's own post someone else's).
    await readerAt(page, url, card('7400000000000000003', `<div class="update-components-header">Pine shared this</div><div class="update-components-text">Look at this</div><div class="update-components-mini-update-v2">${actor('https://www.linkedin.com/in/alice/', 'Alice')}<div class="update-components-text">Launch day is here</div></div>`));
    expect((await articlesNow(page))[0]).toMatchObject({ handle: '', text: 'Look at this' });
  });

  test("Instagram: Create's menu is pressed only when it is the one menu open", async ({ page }) => {
    const url = 'https://www.instagram.com/';
    const menuOf = (first: string, top: number) => `<div role="menu" style="position:fixed;top:${top}px;left:100px;width:200px"><div role="menuitem" style="width:200px;height:30px">${first}</div></div>`;
    // Create saying its menu is open (round 10: the one menu open alone no longer says it is Create's).
    const create = `<nav style="position:fixed;left:0;top:0;width:240px"><a href="#" aria-expanded="true" style="display:block;width:200px;height:40px"><svg aria-label="Create" width="24" height="24"></svg></a></nav>`;
    await readerAt(page, url, `${create}${menuOf('Post', 100)}`);
    expect(await readBox(page, 'option')).toBe('Post');
    await readerAt(page, url, `${create}${menuOf('Settings', 100)}${menuOf('Post', 300)}`);
    expect(await readBox(page, 'option')).toBe('');
  });
});

test.describe("Social's reader: a menu shown to be the flow's own, an alert that links never a refusal, the post's own part and its place, and the one video an upload window is on (round 10)", () => {
  test.skip(({ isDesktop }) => isDesktop, 'The reader is the same page code in every project');

  type Reader = { osgReader: { read(query: { q: string; target?: string; id?: string }): Record<string, unknown> } };
  const readBox = (page: Page, target: string, id?: string) =>
    page.evaluate(
      ({ target, id }) => {
        const reader = (window as unknown as Reader).osgReader;
        const box = reader.read({ q: 'box', target, ...(id ? { id } : {}) }) as { found?: boolean; x?: number; y?: number };
        return box.found ? (document.elementFromPoint(box.x ?? 0, box.y ?? 0)?.textContent ?? '').trim() : '';
      },
      { target, id }
    );
  type State = { menus?: number; alerts: string[]; step?: string; attached: number; toast?: { status: string } | null; settings?: Record<string, string> };
  const stateNow = (page: Page) => page.evaluate(() => (window as unknown as Reader).osgReader.read({ q: 'state' }) as unknown as State);
  type Listed = { id: string; text: string; handle: string; title?: string; top?: number; bottom?: number };
  const articlesNow = (page: Page) => page.evaluate(() => (window as unknown as Reader).osgReader.read({ q: 'articles' }) as unknown as Listed[]);
  const A = '1900000000000000001';
  const B = '1900000000000000002';
  const menu = (item: string, id = '') => `<div role="menu" ${id ? `id="${id}"` : ''} style="position:fixed;top:300px;left:300px;width:200px"><div role="menuitem" style="width:200px;height:30px">${item}</div></div>`;
  /** An X post's buttons' row: Repost a menu trigger, with `expanded` as its aria-expanded (null: none at all). */
  const xButtons = (label: string, expanded: string | null, controls = '') =>
    `<div role="group"><div data-engagement-action="reply"><button style="width:40px;height:30px">r</button></div><div data-engagement-action="retweet"><button aria-haspopup="menu" ${expanded === null ? '' : `aria-expanded="${expanded}"`} ${controls ? `aria-controls="${controls}"` : ''} style="width:60px;height:30px">${label}</button></div></div>`;
  const xPost = (id: string, inside: string) => `<div role="link" data-href="/pine/status/${id}"><article style="display:block"><a href="/pine/status/${id}"><time datetime="2026-12-03T10:00:00.000Z">1h</time></a>${inside}</article></div>`;
  /**
   * A post X draws quoted inside another: a link box of its own, carrying the quoted post's address (as x.com's did,
   * read live in round 9), around an article of its own, with its own time (and, here, buttons).
   */
  const quoted = (inside: string) => `<div role="link" data-href="/other/status/${B}" style="display:block;border:1px solid #ccc"><article style="display:block"><a href="/other/status/${B}"><time datetime="2026-12-02T10:00:00.000Z">1d</time></a><div lang="en">The quoted post's words</div>${inside}</article></div>`;

  test("the audit's cases: X presses Repost only in a menu its post's own button says, in so many words, it opened: never with a menu that has no id when the button names one, never with a button that doesn't say, never by a quoted post's button", async ({ page }) => {
    const url = 'https://x.com/pine';
    // The button names its menu; the one menu open has no id, its first item Undo repost (round 9 took it).
    await readerAt(page, url, `<main>${xPost(A, `<div lang="en">Post A</div>${xButtons('own', 'true', 'menu-a')}`)}</main>${menu('Undo repost')}`);
    expect(await readBox(page, 'repost-confirm', A)).toBe('');
    // The same menu with the id the button names: its first item.
    await readerAt(page, url, `<main>${xPost(A, `<div lang="en">Post A</div>${xButtons('own', 'true', 'menu-a')}`)}</main>${menu('Repost', 'menu-a')}`);
    expect(await readBox(page, 'repost-confirm', A)).toBe('Repost');
    // A button that says nothing of its menu: not open, in so many words.
    await readerAt(page, url, `<main>${xPost(A, `<div lang="en">Post A</div>${xButtons('own', null)}`)}</main>${menu('Undo repost')}`);
    expect(await readBox(page, 'repost-confirm', A)).toBe('');
    // A quoted post with buttons of its own, its Repost open, drawn before the post's own row (round 9 took its button).
    const both = xPost(A, `<div lang="en">Post A</div>${quoted(xButtons('quoted', 'true'))}${xButtons('own', 'false')}`);
    await readerAt(page, url, `<main>${both}</main>${menu('Undo repost')}`);
    expect(await readBox(page, 'repost', A)).toBe('own');
    expect(await readBox(page, 'repost-confirm', A)).toBe('');
    // Asked for by the quoted post's id: it isn't a post the page lists, so none of its parts.
    expect(await readBox(page, 'repost', B)).toBe('');
    expect(await readBox(page, 'repost-confirm', B)).toBe('');
    // The post's own button open, naming its menu: the menu's first item. Changed on purpose in round 11: with no link
    // between the two, as round 10 took, none.
    await readerAt(page, url, `<main>${xPost(A, `<div lang="en">Post A</div>${quoted(xButtons('quoted', 'false'))}${xButtons('own', 'true', 'menu-a')}`)}</main>${menu('Repost', 'menu-a')}`);
    expect(await readBox(page, 'repost-confirm', A)).toBe('Repost');
    await readerAt(page, url, `<main>${xPost(A, `<div lang="en">Post A</div>${quoted(xButtons('quoted', 'false'))}${xButtons('own', 'true')}`)}</main>${menu('Repost')}`);
    expect(await readBox(page, 'repost-confirm', A)).toBe('');
  });

  test("X: a post's id, time and words come from its own part: never the time link or words of a post it quotes, even in a box of words around both", async ({ page }) => {
    const url = 'https://x.com/pine';
    // The post's own link has no time; the quoted post's has: the post is still its own (round 9 took the quoted one's).
    await readerAt(page, url, `<main><article style="display:block"><a href="/pine/status/${A}">Pine</a><div lang="en">My own words</div>${quoted('')}</article></main>`);
    expect((await articlesNow(page)).map((post) => post.id)).toEqual([A]);
    // A box of words that holds the quoted post too: not the post's words; one inside it that holds only its own is.
    await readerAt(page, url, `<main>${xPost(A, `<div lang="en">My own words${quoted('')}</div>`)}</main>`);
    expect((await articlesNow(page)).find((post) => post.id === A)?.text).toBe('');
    await readerAt(page, url, `<main>${xPost(A, `<div lang="en"><span lang="en">My own words</span>${quoted('')}</div>`)}</main>`);
    expect((await articlesNow(page)).find((post) => post.id === A)?.text).toBe('My own words');
    // A mention in the words, which older pages mark role="link": still the post's words.
    await readerAt(page, url, `<main><article data-testid="tweet"><a href="/pine/status/${A}"><time datetime="2026-12-03T10:00:00.000Z">1h</time></a><div data-testid="tweetText" lang="en">Launch day with <a href="/carol" role="link">@carol</a></div></article></main>`);
    expect((await articlesNow(page)).find((post) => post.id === A)?.text).toBe('Launch day with @carol');
  });

  test("the audit's case: an alert that holds a link (X's \"Your post was sent. View\" in an alert area as well as its toast) is never one of the page's alerts, nor is a 1x1 one, on X and on every other site", async ({ page }) => {
    const alert = (inside: string, size = 'width:400px;height:40px') => `<div role="alert" style="position:fixed;bottom:0;left:0;${size}">${inside}</div>`;
    for (const url of ['https://x.com/home', 'https://www.threads.com/', 'https://www.linkedin.com/feed/', 'https://www.facebook.com/', 'https://www.tiktok.com/tiktokstudio/upload']) {
      await readerAt(page, url, alert('Your post was sent. <a>View</a>'));
      expect((await stateNow(page)).alerts, `${url}: linked`).toEqual([]);
      await readerAt(page, url, alert(`Your post was sent. <a href="/pine/status/${A}">View</a>`));
      expect((await stateNow(page)).alerts, `${url}: linked to a post`).toEqual([]);
      await readerAt(page, url, alert('Something went wrong', 'width:1px;height:1px;overflow:hidden'));
      expect((await stateNow(page)).alerts, `${url}: 1x1`).toEqual([]);
      await readerAt(page, url, alert('Something went wrong'));
      expect((await stateNow(page)).alerts, `${url}: words with no link`).toEqual(['Something went wrong']);
    }
  });

  test("the audit's case: Instagram's Create menu is pressed only in a menu Create says it opened, or at its Post by name: never the first item of an unrelated menu that happens to be the one open", async ({ page }) => {
    const url = 'https://www.instagram.com/';
    const create = (attributes: string) => `<nav style="position:fixed;left:0;top:0;width:240px"><a href="#" ${attributes} style="display:block;width:200px;height:40px"><svg aria-label="Create" width="24" height="24"></svg></a></nav>`;
    const menuOf = (first: string, id = '', post = false) => `<div role="menu" ${id ? `id="${id}"` : ''} style="position:fixed;top:100px;left:300px;width:200px"><div role="menuitem" style="width:200px;height:30px">${first}</div>${post ? '<div role="menuitem" style="width:200px;height:30px"><svg aria-label="Post" width="20" height="20"></svg>Post</div>' : ''}</div>`;
    // The audit's case: Create closed (or saying nothing), and the one menu open someone else's: Remove draft first.
    await readerAt(page, url, `${create('aria-expanded="false"')}${menuOf('Remove draft')}`);
    expect(await readBox(page, 'option')).toBe('');
    expect((await stateNow(page)).menus).toBe(1);
    await readerAt(page, url, `${create('')}${menuOf('Remove draft')}`);
    expect(await readBox(page, 'option')).toBe('');
    // Create names its menu, and the one open is another, or one with no id: none.
    await readerAt(page, url, `${create('aria-expanded="true" aria-controls="create-menu"')}${menuOf('Remove draft', 'other-menu')}`);
    expect(await readBox(page, 'option')).toBe('');
    await readerAt(page, url, `${create('aria-expanded="true" aria-controls="create-menu"')}${menuOf('Remove draft')}`);
    expect(await readBox(page, 'option')).toBe('');
    // Create open and naming this one, or naming none: its first item.
    await readerAt(page, url, `${create('aria-expanded="true" aria-controls="create-menu"')}${menuOf('Post', 'create-menu')}`);
    expect(await readBox(page, 'option')).toBe('Post');
    // Create saying nothing, the one menu open holding Post by its name: that item, never the first.
    await readerAt(page, url, `${create('')}${menuOf('Remove draft', '', true)}`);
    expect(await readBox(page, 'option')).toBe('Post');
    // No menu open: the page says none.
    await readerAt(page, url, create(''));
    expect((await stateNow(page)).menus).toBe(0);
  });

  test("the audit's case: TikTok's upload page asks for the video only with no other video on its way or in: an upload line, done or sending, counts as a video held, its details drawn or not", async ({ page }) => {
    const url = 'https://www.tiktok.com/tiktokstudio/upload';
    const fileBox = '<input type="file" accept="video/*">';
    const line = (text: string) => `<div data-e2e="upload_status_container" style="width:400px;height:30px">${text}</div>`;
    // Another video still sending, its details not drawn yet (round 9 read this as asking for the file, holding none).
    // Changed on purpose in round 11: on its way, not in (`uploading`, never counted as attached).
    await readerAt(page, url, `${fileBox}${line('Uploading 45%')}`);
    expect(await stateNow(page)).toMatchObject({ step: 'none', attached: 0, uploading: true });
    await readerAt(page, url, `${fileBox}${line('Uploaded')}`);
    expect(await stateNow(page)).toMatchObject({ step: 'none', attached: 1 });
    // A preview of the file itself, no line: held too.
    await readerAt(page, url, `${fileBox}<img src="blob:https://www.tiktok.com/1" style="width:200px;height:300px">`);
    expect(await stateNow(page)).toMatchObject({ step: 'none', attached: 1 });
    // Nothing on its way: asking, holding none.
    await readerAt(page, url, fileBox);
    expect(await stateNow(page)).toMatchObject({ step: 'pick', attached: 0 });
    // The details with the caption and the video: details, holding it.
    await readerAt(page, url, `<div data-e2e="caption_container"><div contenteditable="true" style="width:300px;height:40px">Launch day</div></div><video style="width:200px;height:300px"></video><button data-e2e="post_video_button" style="width:100px;height:40px">Post</button>`);
    expect(await stateNow(page)).toMatchObject({ step: 'details', attached: 1 });
  });

  test("YouTube: the upload window's video is the one link to a video it draws, never a closed window's from an earlier upload; once published, the video Studio names", async ({ page }) => {
    const url = 'https://studio.youtube.com/channel/UC1234567890123456789012/videos';
    const own = 'abcDEF12345';
    const other = 'zzzOTHER123';
    const upload = (links: string) => `<ytcp-uploads-dialog><tp-yt-paper-dialog style="display:block;width:800px;height:600px"><ytcp-uploads-details><div id="title-textarea"><div id="textbox" contenteditable="true">Launch day</div></div></ytcp-uploads-details>${links}</tp-yt-paper-dialog></ytcp-uploads-dialog>`;
    const info = (id: string) => `<ytcp-video-info><a href="https://youtu.be/${id}" style="display:inline-block;width:200px;height:20px">https://youtu.be/${id}</a></ytcp-video-info>`;
    const closedShare = `<ytcp-video-share-dialog><tp-yt-paper-dialog style="display:none"><a id="share-url" href="https://youtu.be/${other}">https://youtu.be/${other}</a></tp-yt-paper-dialog></ytcp-video-share-dialog>`;
    // An earlier video's "Video published" window, closed, in the page before the upload window (round 9 took its link).
    await readerAt(page, url, `${closedShare}${upload(info(own))}`);
    expect((await stateNow(page)).toast?.status).toBe(own);
    // An earlier video's link Studio keeps hidden in the upload window: only the one it draws counts.
    await readerAt(page, url, upload(`<div style="display:none">${info(other)}</div>${info(own)}`));
    expect((await stateNow(page)).toast?.status).toBe(own);
    // Two videos' links drawn in the upload window: which one it is on can't be told.
    await readerAt(page, url, upload(`${info(own)}${info(other)}`));
    expect((await stateNow(page)).toast ?? null).toBeNull();
    // Published: the video its window names.
    const shown = `<ytcp-video-share-dialog><tp-yt-paper-dialog style="display:block;width:400px;height:200px"><a id="share-url" href="https://youtu.be/${own}" style="display:inline-block;width:200px;height:20px">https://youtu.be/${own}</a></tp-yt-paper-dialog></ytcp-video-share-dialog>`;
    await readerAt(page, url, shown);
    expect(await stateNow(page)).toMatchObject({ step: 'published', settings: { published: own } });
  });

  test("the audit's case: Pinterest reads a box of words that holds a recommendation, another Pin's link, an ad or a picture of its own as none; a box with only the Pin's words is read", async ({ page }) => {
    const own = '870000000000000002';
    const url = `https://www.pinterest.com/pin/${own}/`;
    const picture = `<div data-test-id="pin-closeup-image"><img alt="" style="width:300px;height:400px"></div>`;
    const words = (inside: string) => `<div data-test-id="closeup-body">${picture}<div data-test-id="pinTitle"><h1>Launch</h1></div><div data-test-id="description-content-container" style="width:300px">${inside}</div></div>`;
    // The audit's case: a marked recommendation inside the Pin's own words' box.
    await readerAt(page, url, words(`<div data-test-id="truncated-description">Launch day is here</div><div data-test-id="related-pins">Another Pin's caption, longer than the Pin's own words</div>`));
    expect((await articlesNow(page)).find((pin) => pin.id === own)?.text).toBe('');
    // A link to another Pin, or a picture of its own, inside it.
    await readerAt(page, url, words(`Launch day is here <a href="/pin/870000000000000009/">More like this</a>`));
    expect((await articlesNow(page)).find((pin) => pin.id === own)?.text).toBe('');
    await readerAt(page, url, words(`Launch day is here <img alt="" style="width:150px;height:150px"> Shop the look`));
    expect((await articlesNow(page)).find((pin) => pin.id === own)?.text).toBe('');
    // Only the Pin's own words: those.
    await readerAt(page, url, words(`<div data-test-id="truncated-description">Launch day is here</div>`));
    expect((await articlesNow(page)).find((pin) => pin.id === own)?.text).toBe('Launch day is here');
  });

  test("LinkedIn, Facebook and Threads: a box of words that holds a shared or quoted post, or where its content begins, is never the post's words", async ({ page }) => {
    // LinkedIn: the card's text box holding the shared post too.
    const card = (inside: string) => `<div data-urn="urn:li:activity:7400000000000000001" style="display:block;width:500px"><div class="update-components-actor"><a class="update-components-actor__meta-link" href="https://www.linkedin.com/in/pine/">Pine</a></div>${inside}</div>`;
    const shared = `<div class="update-components-mini-update-v2"><div class="update-components-actor"><a class="update-components-actor__meta-link" href="https://www.linkedin.com/in/alice/">Alice</a></div><div class="update-components-text">Launch day is here</div></div>`;
    await readerAt(page, 'https://www.linkedin.com/in/pine/recent-activity/all/', card(`<div class="feed-shared-text">Look at this ${shared}</div>`));
    expect((await articlesNow(page))[0].text).toBe('');
    await readerAt(page, 'https://www.linkedin.com/in/pine/recent-activity/all/', card(`<div class="feed-shared-text">Look at this</div>${shared}`));
    expect((await articlesNow(page))[0].text).toBe('Look at this');
    // Facebook: the marked words holding where the post's content begins (a shared post's poster picture).
    const header = `<div style="display:flex;height:56px;gap:8px"><a href="/pine.studio"><svg width="40" height="40"></svg></a><div><h2 style="margin:0;font-size:14px"><a href="/pine.studio">pine.studio</a></h2><div><a href="?__cft__[0]=x#">2h</a></div></div></div>`;
    const fbCard = (inside: string) => `<div role="feed"><div aria-posinset="1" style="width:500px">${header}${inside}<div style="height:20px"></div></div></div>`;
    await readerAt(page, 'https://www.facebook.com/pine.studio', fbCard(`<div data-ad-preview="message"><div dir="auto">Look at this</div><svg width="40" height="40"></svg><div dir="auto">Launch day is here</div></div>`));
    expect((await articlesNow(page))[0].text).toBe('');
    await readerAt(page, 'https://www.facebook.com/pine.studio', fbCard(`<div data-ad-preview="message"><div dir="auto">Look at this</div></div><svg width="40" height="40"></svg><div dir="auto">Launch day is here</div>`));
    expect((await articlesNow(page))[0].text).toBe('Look at this');
    // Unmarked: a block of words holding where the content begins is no one's either.
    await readerAt(page, 'https://www.facebook.com/pine.studio', fbCard(`<div dir="auto" style="display:block">Look at this <svg width="40" height="40"></svg> Launch day is here, a longer block</div>`));
    expect((await articlesNow(page))[0].text).toBe('');
    await readerAt(page, 'https://www.facebook.com/pine.studio', fbCard(`<div dir="auto" style="display:block">Look at this</div><svg width="40" height="40"></svg><div dir="auto">Launch day</div>`));
    expect((await articlesNow(page))[0].text).toBe('Look at this');
    // Threads: a block of words holding a quoted post's picture and its words.
    const own = `<a href="/@pine/post/DOWN1"><time datetime="2026-12-03T10:00:00.000Z">1h</time></a>`;
    const post = (inside: string) => `<div data-pressable-container="true"><a href="/@pine"><img alt="" style="width:36px;height:36px"></a><a href="/@pine">pine</a>${own}${inside}</div>`;
    await readerAt(page, 'https://www.threads.com/@pine', post(`<div dir="auto">My own words<img alt="" style="width:30px;height:30px"><span>The quoted post's words</span></div>`));
    expect((await articlesNow(page)).find((entry) => entry.id === 'DOWN1')?.text).toBe('');
    await readerAt(page, 'https://www.threads.com/@pine', post(`<div dir="auto">My own words</div><img alt="" style="width:30px;height:30px"><span dir="auto">The quoted post's words</span>`));
    expect((await articlesNow(page)).find((entry) => entry.id === 'DOWN1')?.text).toBe('My own words');
    // A mention first, then a quoted post's box in the same block: the block holds more than words (round 8's rule).
    await readerAt(page, 'https://www.threads.com/@pine', post(`<div dir="auto">Hi <a href="/@carol">@carol</a> look<div data-pressable-container="true"><a href="/@other/post/DQUOTE6">other</a>The quoted post's words, longer than the post's own</div></div>`));
    expect((await articlesNow(page)).find((entry) => entry.id === 'DOWN1')?.text).toBe('');
  });

  test("the list readers say where the page drew each post (X, Threads, Instagram, TikTok, LinkedIn), so a post scrolled out of sight is told from one taken away", async ({ page }) => {
    const placed = async (url: string, body: string, id: string) => {
      await readerAt(page, url, `<div style="height:200px"></div>${body}`);
      const post = (await articlesNow(page)).find((entry) => entry.id === id);
      expect(post, url).toBeTruthy();
      expect(post?.top, url).toBeGreaterThanOrEqual(190);
      expect((post?.bottom ?? 0) - (post?.top ?? 0), url).toBeGreaterThan(20);
    };
    await placed('https://x.com/pine', `<main>${xPost(A, '<div lang="en" style="height:100px">Post A</div>')}</main>`, A);
    await placed('https://www.threads.com/@pine', `<div data-pressable-container="true" style="height:120px"><a href="/@pine">pine</a><a href="/@pine/post/DOWN1"><time datetime="2026-12-03T10:00:00.000Z">1h</time></a><span dir="auto">Hi</span></div>`, 'DOWN1');
    await placed('https://www.instagram.com/pine/', `<main><a href="/p/DAbCdEfGhI1/" style="display:block;width:200px;height:200px"><img alt="Launch" style="width:200px;height:200px"></a></main>`, 'DAbCdEfGhI1');
    await placed('https://www.tiktok.com/@pine', `<div data-e2e="user-post-item" style="width:200px;height:260px"><a href="/@pine/video/7400000000000000001" style="display:block;width:200px;height:260px"><img alt="Launch" style="width:200px;height:260px"></a></div>`, '7400000000000000001');
    await placed('https://www.linkedin.com/in/pine/recent-activity/all/', `<div data-urn="urn:li:activity:7400000000000000001" style="display:block;width:500px;height:150px"><div class="update-components-text">Launch</div></div>`, '7400000000000000001');
  });
});

test.describe("Social's reader: a menu tied to its own trigger, Post by its name, a quoted post never a row, a file still on its way never in (round 11)", () => {
  test.skip(({ isDesktop }) => isDesktop, 'The reader is the same page code in every project');

  type Reader = { osgReader: { read(query: { q: string; target?: string; id?: string }): Record<string, unknown> } };
  /** What a click at the box the reader gives for `target` would land on: its words, '' for none. */
  const readBox = (page: Page, target: string, id?: string) =>
    page.evaluate(
      ({ target, id }) => {
        const reader = (window as unknown as Reader).osgReader;
        const box = reader.read({ q: 'box', target, ...(id ? { id } : {}) }) as { found?: boolean; x?: number; y?: number };
        return box.found ? (document.elementFromPoint(box.x ?? 0, box.y ?? 0)?.closest('[role="menuitem"], a, button')?.textContent ?? '').trim() : '';
      },
      { target, id }
    );
  type State = { attached: number; uploading: boolean; step?: string };
  const stateNow = (page: Page) => page.evaluate(() => (window as unknown as Reader).osgReader.read({ q: 'state' }) as unknown as State);
  const fileBoxNow = (page: Page) => page.evaluate(() => (window as unknown as Reader).osgReader.read({ q: 'file-box' }) as unknown as { selector: string; state?: State });
  const listed = (page: Page) => page.evaluate(() => ((window as unknown as Reader).osgReader.read({ q: 'articles' }) as unknown as Array<{ id: string; text: string }>).map((post) => post.id));

  const A = '1900000000000000001';
  /** An X post with its buttons' row, its Repost button a menu trigger with `attributes` (its id, aria-expanded, aria-controls). */
  const xPost = (id: string, attributes: string) =>
    `<article style="display:block;height:140px"><a href="/pine/status/${id}"><time datetime="2026-12-03T10:00:00.000Z">1h</time></a><div lang="en">Post ${id}</div><div role="group"><div data-engagement-action="reply"><button style="width:40px;height:30px">r</button></div><div data-engagement-action="retweet"><button aria-haspopup="menu" ${attributes} style="width:60px;height:30px">own</button></div></div></article>`;
  /** Another post's Repost button, which opens menus of its own. */
  const otherTrigger = '<button id="trigger-b" aria-haspopup="menu" aria-expanded="false" style="width:60px;height:30px">other</button>';
  const xMenu = (item: string, attributes = '') => `<div role="menu" ${attributes} style="position:fixed;top:300px;left:300px;width:200px"><div role="menuitem" style="width:200px;height:30px">${item}</div></div>`;

  test("the audit's case: X presses Repost only in a menu a link ties to the post's own button: never one labelled by another post's button, never with no link either way", async ({ page }) => {
    const url = 'https://x.com/pine';
    const at = async (button: string, menu: string) => {
      await readerAt(page, url, `<main>${xPost(A, button)}${otherTrigger}<h2 id="menu-title">Repost options</h2></main>${menu}`);
      return readBox(page, 'repost-confirm', A);
    };
    // The audit's case: the post's button open with no aria-controls, and the one menu open labelled by another post's
    // button, its first item that post's Undo repost (round 10 took it).
    expect(await at('id="trigger-a" aria-expanded="true"', xMenu('Undo repost', 'aria-labelledby="trigger-b"'))).toBe('');
    // No link either way: the button open says nothing of which menu is its own.
    expect(await at('id="trigger-a" aria-expanded="true"', xMenu('Undo repost'))).toBe('');
    // The menu labelled by the post's own button, or the button naming the menu: the menu's first item.
    expect(await at('id="trigger-a" aria-expanded="true"', xMenu('Repost', 'aria-labelledby="trigger-a"'))).toBe('Repost');
    expect(await at('id="trigger-a" aria-expanded="true" aria-controls="menu-a"', xMenu('Repost', 'id="menu-a"'))).toBe('Repost');
    // The button naming the menu, but the menu labelled by another post's button: claimed elsewhere, none.
    expect(await at('id="trigger-a" aria-expanded="true" aria-controls="menu-a"', xMenu('Undo repost', 'id="menu-a" aria-labelledby="trigger-b"'))).toBe('');
    // The menu labelled by the post's button, but the button naming another menu as its own: none either, and none
    // when that menu has no id at all.
    expect(await at('id="trigger-a" aria-expanded="true" aria-controls="menu-a"', xMenu('Undo repost', 'id="menu-b" aria-labelledby="trigger-a"'))).toBe('');
    expect(await at('id="trigger-a" aria-expanded="true" aria-controls="menu-a"', xMenu('Undo repost', 'aria-labelledby="trigger-a"'))).toBe('');
    // Two menus open, the last of them the post's own by its link: which one a click would land in can't be told, none.
    expect(await at('id="trigger-a" aria-expanded="true" aria-controls="menu-a"', `${xMenu('Undo repost')}${xMenu('Repost', 'id="menu-a"').replace('top:300px', 'top:400px')}`)).toBe('');
    // A plain label (a heading, which opens no menu) says nothing either way: the button's own link decides.
    expect(await at('id="trigger-a" aria-expanded="true" aria-controls="menu-a"', xMenu('Repost', 'id="menu-a" aria-labelledby="menu-title"'))).toBe('Repost');
    // The menu labelled by the post's button while the button says its menu is closed: none.
    expect(await at('id="trigger-a" aria-expanded="false"', xMenu('Repost', 'aria-labelledby="trigger-a"'))).toBe('');
  });

  test("the audit's case: Instagram's Post in Create's menu is the item named Post, never the first item: Live video can come first; none in a menu with no such item, two of them, or a menu another trigger opened", async ({ page }) => {
    const url = 'https://www.instagram.com/';
    const create = (attributes: string) => `<nav style="position:fixed;left:0;top:0;width:240px"><a href="#" ${attributes} style="display:block;width:200px;height:40px"><svg aria-label="Create" width="24" height="24"></svg></a></nav>`;
    const item = (words: string, label = words) => `<a href="#" role="link" style="display:block;width:200px;height:30px"><svg aria-label="${label}" width="20" height="20"></svg><span>${words}</span></a>`;
    const menuOf = (items: string, attributes = '') => `<div role="menu" ${attributes} style="position:fixed;top:100px;left:300px;width:200px">${items}</div>`;
    const tied = create('id="create" aria-expanded="true" aria-controls="create-menu"');
    // The audit's case: a menu Create says it opened, Live video before Post (round 10 took its first item).
    await readerAt(page, url, `${tied}${menuOf(`${item('Live video')}${item('Post')}${item('AI')}`, 'id="create-menu"')}`);
    expect(await readBox(page, 'option')).toBe('Post');
    // Post by its icon's title alone, its words in another language: still Post, by the icon Instagram names.
    await readerAt(page, url, `${tied}${menuOf(`${item('Video en vivo', 'Video en vivo')}<a href="#" role="link" style="display:block;width:200px;height:30px"><svg width="20" height="20"><title>Post</title></svg><span>Publicar</span></a>`, 'id="create-menu"')}`);
    expect(await readBox(page, 'option')).toContain('Publicar');
    // No item named Post (another language throughout): none, never the first item.
    await readerAt(page, url, `${tied}${menuOf(`${item('Publicación')}${item('Video en vivo')}`, 'id="create-menu"')}`);
    expect(await readBox(page, 'option')).toBe('');
    // Two items named Post: which is Create's can't be told.
    await readerAt(page, url, `${tied}${menuOf(`${item('Post')}${item('Post')}`, 'id="create-menu"')}`);
    expect(await readBox(page, 'option')).toBe('');
    // Create naming its menu, and the one menu open another one, or one with no id, holding a Post of its own: none.
    await readerAt(page, url, `${tied}${menuOf(`${item('Post')}`, 'id="other-menu"')}`);
    expect(await readBox(page, 'option')).toBe('');
    await readerAt(page, url, `${tied}${menuOf(`${item('Post')}`)}`);
    expect(await readBox(page, 'option')).toBe('');
    // The one menu open labelled by another trigger, holding a Post of its own: none.
    await readerAt(page, url, `${create('id="create"')}<button id="other" aria-haspopup="menu" style="width:40px;height:30px">other</button>${menuOf(`${item('Post')}`, 'aria-labelledby="other"')}`);
    expect(await readBox(page, 'option')).toBe('');
    // Create's short menu drawn as a box with no menu role: Post by its name there too.
    await readerAt(page, url, `${create('id="create"')}<div style="position:fixed;top:100px;left:300px;width:200px">${item('Live video')}${item('Post')}</div>`);
    expect(await readBox(page, 'option')).toBe('Post');
  });

  test("the audit's case: Threads never lists a post it quotes as one of the page's own, in a box of its own inside the post or drawn without one; posts side by side are each listed", async ({ page }) => {
    const url = 'https://www.threads.com/@pine';
    const dated = (code: string, handle = 'pine') => `<a href="/@${handle}/post/${code}"><time datetime="2026-12-03T10:00:00.000Z">1h</time></a>`;
    const box = (inside: string) => `<div data-pressable-container="true" style="display:block;width:500px">${inside}</div>`;
    // The audit's case: the post quotes one of the account's own, with the same words, in a box of its own inside it.
    await readerAt(page, url, box(`<a href="/@pine">pine</a>${dated('DOUTER1')}<span dir="auto">Look at this</span>${box(`<a href="/@pine">pine</a>${dated('DQUOTE1')}<span dir="auto">Launch day is here</span>`)}`));
    expect(await listed(page)).toEqual(['DOUTER1']);
    // Drawn without a box of its own: its date link after the post's own in the same box.
    await readerAt(page, url, box(`<a href="/@pine">pine</a>${dated('DOUTER1')}<span dir="auto">Look at this</span><div>${dated('DQUOTE1')}<span dir="auto">Launch day is here</span></div>`));
    expect(await listed(page)).toEqual(['DOUTER1']);
    // Two posts side by side: both.
    await readerAt(page, url, `${box(`<a href="/@pine">pine</a>${dated('DPOST2')}<span dir="auto">Coffee is ready</span>`)}${box(`<a href="/@pine">pine</a>${dated('DPOST1')}<span dir="auto">Launch day is here</span>`)}`);
    expect(await listed(page)).toEqual(['DPOST2', 'DPOST1']);
  });

  test("LinkedIn never lists a post shared into a card, marked with its own activity, as one of the page's own; cards side by side are each listed", async ({ page }) => {
    const url = 'https://www.linkedin.com/in/pine/recent-activity/all/';
    const card = (id: string, inside: string) => `<div data-urn="urn:li:activity:${id}" style="display:block;width:500px"><div class="update-components-text">${inside}</div></div>`;
    await readerAt(page, url, `<div data-urn="urn:li:activity:7400000000000000002" style="display:block;width:500px"><div class="update-components-text">Look at this</div>${card('7400000000000000001', 'Launch day is here')}</div>`);
    expect(await listed(page)).toEqual(['7400000000000000002']);
    await readerAt(page, url, `${card('7400000000000000002', 'Coffee is ready')}${card('7400000000000000001', 'Launch day is here')}`);
    expect(await listed(page)).toEqual(['7400000000000000002', '7400000000000000001']);
  });

  test("the audit's case: TikTok's video counts as in only once nothing says it's still being sent; on its way, it is uploading, and the page isn't asking for one either", async ({ page }) => {
    const url = 'https://www.tiktok.com/tiktokstudio/upload';
    const line = (text: string) => `<div data-e2e="upload_status_container" style="width:400px;height:30px">${text}</div>`;
    const details = `<div data-e2e="caption_container"><div contenteditable="true" style="width:300px;height:40px">Launch day</div></div><video src="blob:https://www.tiktok.com/1" style="width:200px;height:300px"></video><button data-e2e="post_video_button" style="width:100px;height:40px">Post</button>`;
    // The details drawn, the video's preview shown, the upload still sending (round 10 counted it in).
    await readerAt(page, url, `${details}${line('Uploading 45%')}`);
    expect(await stateNow(page)).toMatchObject({ step: 'details', attached: 0, uploading: true });
    await readerAt(page, url, `${details}${line('Uploaded')}`);
    expect(await stateNow(page)).toMatchObject({ step: 'details', attached: 1, uploading: false });
  });

  test("the file box is answered with the page as that same read finds it, so the files go in only while that read shows the post box empty", async ({ page }) => {
    // X's compose window: its file box, with a picture already in it.
    const compose = (inside: string) => `<div role="dialog" style="display:block;width:600px;height:400px"><textarea aria-multiline="true" style="width:500px;height:80px"></textarea>${inside}<input type="file" style="width:10px;height:10px"><button data-slot="xds-button" style="width:80px;height:30px">Post</button></div>`;
    await readerAt(page, 'https://x.com/compose/post', compose('<img src="blob:https://x.com/1" style="width:100px;height:100px">'));
    const held = await fileBoxNow(page);
    expect(held.selector).not.toBe('');
    expect(held.state).toMatchObject({ attached: 1, uploading: false });
    await readerAt(page, 'https://x.com/compose/post', compose(''));
    expect((await fileBoxNow(page)).state).toMatchObject({ attached: 0, uploading: false });
  });
});
