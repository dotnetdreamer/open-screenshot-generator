// Oil paintings made in code: paints a picture (or one of the flat scenes in paint-scenes.js)
// with painter.js in Playwright's Chromium, then saves it.
//   node paint.js <source.png|.jpg | scene:<name>> <out.png|.jpg> [--w 1200] [--h 1600] [--opts '<json>'] [--seed 7]
//                 [--backdrop '#a,#b'] [--src-out <file>]
// --opts is passed to paintPicture (radii, threshold, jitter, impasto, weave, ground ...).
// A .jpg output is quality 88, progressive; a .png keeps every colour. --src-out also saves the
// flat source the painting was made from, to compare.
const fs = require('fs');
const path = require('path');
const { fromRoot } = require('../paths');
const { chromium } = fromRoot('playwright');
const sharp = fromRoot('sharp');

const args = process.argv.slice(2);
const opt = (name, dflt) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : dflt; };
const [source, out] = args;
if (!source || !out) {
  console.error('usage: node paint.js <source | scene:name> <out> [--w 1200] [--h 1600] [--opts json] [--seed 7]');
  process.exit(1);
}
const w = Number(opt('--w', 1200)), h = Number(opt('--h', 1600)), seed = Number(opt('--seed', 7));
const opts = { w, h, seed, ...JSON.parse(opt('--opts', '{}')) };

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 400, height: 400 } });
  page.on('console', (m) => { if (m.type() === 'error') console.log('page error:', m.text()); });
  try {
    await page.goto('about:blank');
    await page.addScriptTag({ path: path.join(__dirname, 'painter.js') });
    await page.addScriptTag({ path: path.join(__dirname, 'paint-scenes.js') });
    const t0 = Date.now();
    let srcArg;
    if (source.startsWith('scene:')) srcArg = { scene: source.slice(6) };
    else {
      // --backdrop paints a cut-out over a colour or a two-colour gradient ("#a,#b"); otherwise the
      // empty margin a 3D render keeps round its edge is trimmed off first
      const backdrop = opt('--backdrop');
      let img = sharp(fs.readFileSync(path.resolve(source)));
      if (backdrop) {
        const m = await img.metadata();
        const [c1, c2 = c1] = backdrop.split(',');
        const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${m.width}" height="${m.height}"><defs><radialGradient id="g" cx="0.3" cy="0.25" r="1"><stop offset="0" stop-color="${c1}"/><stop offset="1" stop-color="${c2}"/></radialGradient></defs><rect width="100%" height="100%" fill="url(#g)"/></svg>`;
        img = sharp(Buffer.from(svg)).composite([{ input: await img.png().toBuffer() }]);
      } else {
        img = sharp(await img.trim({ background: { r: 0, g: 0, b: 0, alpha: 0 }, threshold: 1 }).png().toBuffer());
      }
      srcArg = { url: 'data:image/png;base64,' + (await img.png().toBuffer()).toString('base64') };
    }
    const res = await page.evaluate(async ({ srcArg, opts, seed }) => {
      const src = srcArg.scene ? window.paintScene(srcArg.scene, opts.w, opts.h, seed) : srcArg.url;
      const painted = await window.paintPicture(src, opts);
      return { painted, flat: srcArg.scene ? src.toDataURL('image/png') : null };
    }, { srcArg, opts, seed });
    const buf = Buffer.from(res.painted.split(',')[1], 'base64');
    const img = sharp(buf);
    const file = path.resolve(out);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    if (/\.jpe?g$/i.test(file)) await img.jpeg({ quality: 88, progressive: true, mozjpeg: true }).toFile(file);
    else await img.png({ compressionLevel: 9 }).toFile(file);
    const srcOut = opt('--src-out');
    if (srcOut && res.flat) fs.writeFileSync(path.resolve(srcOut), Buffer.from(res.flat.split(',')[1], 'base64'));
    console.log(path.basename(file), `${w}x${h}`, Math.round(fs.statSync(file).size / 1024) + 'KB', ((Date.now() - t0) / 1000).toFixed(1) + 's');
  } finally {
    await browser.close();
  }
})();
