// Render SVG bodies to trimmed, transparent PNGs with headless Chromium.
// renderAll([{ body, out, height?, width?, margin?, fonts?, viewBox? }])
const path = require('path');
const { fromRoot } = require('../paths');
const { chromium } = fromRoot('playwright');
const sharp = fromRoot('sharp');

const FONT_LINK = '<link href="https://fonts.googleapis.com/css2?family=Lilita+One&family=Baloo+2:wght@500;600;700;800&family=Inter+Tight:wght@400;500;600;700;800&family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=block" rel="stylesheet">';

async function renderAll(items, opts = {}) {
  const browser = await chromium.launch();
  const page = await browser.newPage({ deviceScaleFactor: 1 });
  const results = [];
  for (const it of items) {
    const margin = it.margin ?? 24;
    const html = `<!doctype html><html><head>${FONT_LINK}<style>html,body{margin:0;background:transparent}svg{display:block}</style></head><body>
<svg id="s" xmlns="http://www.w3.org/2000/svg" viewBox="${it.viewBox || '-2000 -2000 4000 4000'}"><g id="root">${it.body}</g></svg></body></html>`;
    await page.setContent(html, { waitUntil: 'load' });
    await page.evaluate(() => document.fonts.ready);
    const box = await page.evaluate(({ margin, fixed, height, width }) => {
      const s = document.getElementById('s');
      let vb;
      if (fixed) {
        vb = fixed.split(' ').map(Number);
      } else {
        const b = document.getElementById('root').getBBox();
        vb = [b.x - margin, b.y - margin, b.width + 2 * margin, b.height + 2 * margin];
      }
      s.setAttribute('viewBox', vb.join(' '));
      const k = width ? width / vb[2] : height / vb[3];
      s.setAttribute('width', Math.round(vb[2] * k));
      s.setAttribute('height', Math.round(vb[3] * k));
      return { w: Math.round(vb[2] * k), h: Math.round(vb[3] * k), vb };
    }, { margin, fixed: it.viewBox && it.keepViewBox ? it.viewBox : null, height: it.height || 1400, width: it.width });
    await page.setViewportSize({ width: Math.max(200, box.w + 10), height: Math.max(200, box.h + 10) });
    const buf = await (await page.$('#s')).screenshot({ omitBackground: true });
    let img = sharp(buf);
    if (it.trim !== false) img = img.trim({ background: { r: 0, g: 0, b: 0, alpha: 0 }, threshold: 8 }).extend({ top: 6, bottom: 6, left: 6, right: 6, background: { r: 0, g: 0, b: 0, alpha: 0 } });
    let out = await img.png().toBuffer();
    if (it.maxSide) {
      const m = await sharp(out).metadata();
      if (Math.max(m.width, m.height) > it.maxSide) out = await sharp(out).resize({ width: m.width >= m.height ? it.maxSide : null, height: m.height > m.width ? it.maxSide : null }).png().toBuffer();
    }
    const final = it.palette === false ? await sharp(out).png({ compressionLevel: 9, effort: 10 }).toBuffer() : await sharp(out).png({ palette: true, quality: 95, effort: 10, compressionLevel: 9 }).toBuffer();
    require('fs').writeFileSync(it.out, final);
    const meta = await sharp(final).metadata();
    results.push({ out: it.out, w: meta.width, h: meta.height, kb: Math.round(final.length / 1024) });
    if (!opts.quiet) console.log(path.basename(it.out), meta.width + 'x' + meta.height, Math.round(final.length / 1024) + 'KB');
  }
  await browser.close();
  return results;
}

module.exports = { renderAll, FONT_LINK };
