// Render demo app screens at 1206 x 2622 (402 x 874 CSS px at 3x).
//   node shoot.js <module> [name ...] [--out <dir>]
// <module> is a file in this folder (strutly, voxlark, mellowtape, or your own). Each
// screen goes to the path its module gives (SCREENS[name].out), or into --out under
// the same file name, and its HTML goes to the scratch folder for viewing. The file
// name picks the format: new apps use .jpg, the format of the other templates'
// phone screens, and the older apps here keep their .png.
// A picture that has shipped is never written over: render to --out and save new work
// under a new name (AGENTS.md rule 89).
const fs = require('fs');
const path = require('path');
const { fromRoot, SCRATCH } = require('../paths');
const { chromium } = fromRoot('playwright');
const sharp = fromRoot('sharp');

const args = process.argv.slice(2);
const outAt = args.indexOf('--out');
const outDir = outAt >= 0 ? path.resolve(args[outAt + 1]) : null;
const [moduleName, ...only] = args.filter((a, i) => outAt < 0 || (i !== outAt && i !== outAt + 1));
if (!moduleName) {
  console.error('usage: node shoot.js <module> [name ...] [--out <dir>]');
  process.exit(1);
}

(async () => {
  const mod = require('./' + moduleName);
  const shots = path.join(SCRATCH, 'shots');
  fs.mkdirSync(shots, { recursive: true });
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 402, height: 874 }, deviceScaleFactor: 3 });
  for (const [name, s] of Object.entries(mod.SCREENS)) {
    if (only.length && !only.includes(name)) continue;
    const htmlFile = path.join(shots, `${moduleName}-${name}.html`);
    fs.writeFileSync(htmlFile, s.html());
    await page.goto('file:///' + htmlFile.replace(/\\/g, '/'), { waitUntil: 'networkidle' });
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(250);
    const buf = await page.screenshot({ type: 'png' });
    const out = outDir ? path.join(outDir, path.basename(s.out)) : s.out;
    fs.mkdirSync(path.dirname(out), { recursive: true });
    // JPEG screens use the settings every JPEG screen in public/data/projects has:
    // quality 85, progressive. PNG keeps the older apps' settings, so a re-shoot of
    // one of them still comes out byte-identical.
    const img = sharp(buf).flatten({ background: '#ffffff' });
    const file = /\.jpe?g$/i.test(out)
      ? await img.jpeg({ quality: 85, progressive: true }).toBuffer()
      : await img.png({ palette: s.palette !== false, quality: 96, effort: 10, compressionLevel: 9 }).toBuffer();
    fs.writeFileSync(out, file);
    const m = await sharp(file).metadata();
    console.log(name, m.width + 'x' + m.height, Math.round(file.length / 1024) + 'KB', out);
  }
  await browser.close();
})();
