// Open a blank project in headless Edge, open Images palette groups, count their tiles,
// add the first tile of the first group to the canvas, and save a screenshot of each
// group to the scratch folder. Needs `npm run dev` on :9002.
//   node check-palette.js "<Group label>" ["<Group label>" ...]
const path = require('path');
const { ROOT, SCRATCH } = require('../paths');
const lib = require(path.join(ROOT, '.claude', 'skills', 'app-screenshots', 'scripts', 'lib.js'));
const groups = process.argv.slice(2);
if (!groups.length) {
  console.error('usage: node check-palette.js "<Group label>" ["<Group label>" ...]');
  process.exit(1);
}
const ACTIVE = '[role="tabpanel"][data-state="active"]';
(async () => {
  const { browser, page } = await lib.launch({ width: 1720, height: 1300 });
  let failed = false;
  try {
    await page.goto(lib.APP_URL, { waitUntil: 'domcontentloaded', timeout: 120000 });
    await lib.dismissTipsDialog(page);
    await page.waitForFunction("[...document.querySelectorAll('button')].some((b) => (b.textContent || '').includes('Start blank'))", { timeout: 90000, polling: 500 });
    await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => (b.textContent || '').includes('Start blank')).click());
    await page.waitForFunction("location.search.includes('projectId')", { timeout: 30000, polling: 500 });
    await lib.sleep(2000);
    await lib.clickTab(page, 'Images');
    await lib.sleep(1200);
    for (const [i, g] of groups.entries()) {
      const found = await page.evaluate((sel) => !!document.querySelector(sel), `${ACTIVE} button[title="Browse ${g}"]`);
      if (!found) { console.log(`${g}: NOT in the Images tab`); failed = true; continue; }
      await page.evaluate((sel) => document.querySelector(sel).click(), `${ACTIVE} button[title="Browse ${g}"]`);
      await lib.sleep(1500);
      const tiles = await page.evaluate((sel) => [...document.querySelectorAll(sel)].map((b) => b.getAttribute('aria-label')), `${ACTIVE} button[aria-label^="Add "]`);
      console.log(`${g}: ${tiles.length} tile(s), first: ${tiles[0] || 'none'}`);
      if (i === 0 && tiles.length) {
        const before = await page.evaluate(() => document.querySelectorAll('[data-element-id]').length);
        await page.evaluate((sel) => document.querySelector(sel).click(), `${ACTIVE} button[aria-label^="Add "]`);
        await lib.sleep(1500);
        const after = await page.evaluate(() => document.querySelectorAll('[data-element-id]').length);
        console.log(`  added to the canvas: ${after - before} layer(s)`);
        if (after <= before) failed = true;
      }
      await lib.shot(page, path.join(SCRATCH, `palette-${g.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.png`));
      await page.evaluate((sel) => [...document.querySelectorAll(sel)].find((b) => b.getAttribute('aria-label') === 'Back' || (b.textContent || '').trim() === 'Back').click(), `${ACTIVE} button`);
      await lib.sleep(800);
    }
  } finally {
    await browser.close();
  }
  process.exit(failed ? 1 : 0);
})();
