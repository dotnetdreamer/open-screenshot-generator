// Render 3D scenes (scenes.js, three.js) to trimmed transparent PNGs.
//   node render3d.js <scene[:key=value,...]> [...] [--out <dir>] [--size 1600] [--max 1200]
// A scene is drawn at --size px square, trimmed, and scaled so its longest side is at
// most --max. Without --out, files go to the scratch folder (tests/e2e/.tmp/template-art/3d).
// The file name is the scene name plus its options, or the name given with file=<name>.
const fs = require('fs');
const path = require('path');
const http = require('http');
const { ROOT, SCRATCH, fromRoot } = require('../paths');
const { chromium } = fromRoot('playwright');
const sharp = fromRoot('sharp');

const args = process.argv.slice(2);
const opt = (name, dflt) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : dflt; };
const flagged = new Set(['--out', opt('--out'), '--size', opt('--size'), '--max', opt('--max')]);
const jobs = args.filter((a) => !flagged.has(a));
if (!jobs.length) {
  console.error('usage: node render3d.js <scene[:key=value,...]> [...] [--out <dir>] [--size 1600] [--max 1200]');
  process.exit(1);
}
const outDir = path.resolve(opt('--out', path.join(SCRATCH, '3d')));
const size = Number(opt('--size', 1600));
const maxSide = Number(opt('--max', 1200));
fs.mkdirSync(outDir, { recursive: true });

const ROUTES = [
  ['/three/', path.join(ROOT, 'node_modules', 'three')],
  ['/', __dirname],
];
const TYPES = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.html': 'text/html', '.json': 'application/json' };
const server = http.createServer((req, res) => {
  const pathname = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  const route = ROUTES.find(([prefix]) => pathname.startsWith(prefix));
  const file = route && path.join(route[1], pathname.slice(route[0].length));
  if (!file || !file.startsWith(route[1]) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404);
    res.end();
    return;
  }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});

(async () => {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({ args: ['--enable-gpu', '--use-angle=d3d11', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'] });
  const page = await browser.newPage({ viewport: { width: size, height: size } });
  page.on('console', (m) => { if (m.type() === 'error') console.log('page error:', m.text()); });
  try {
    for (const job of jobs) {
      const [scene, rest = ''] = job.split(':');
      const params = Object.fromEntries(rest.split(',').filter(Boolean).map((kv) => kv.split('=')));
      const file = params.file || [scene, ...Object.entries(params).map(([k, v]) => `${k}-${v}`)].join('-');
      const query = new URLSearchParams({ scene, size: String(size), ...params });
      await page.goto(`${origin}/stage.html?${query}`);
      await page.waitForFunction(() => window.__done, null, { timeout: 120000 });
      const done = await page.evaluate(() => window.__done);
      if (done !== 'ok') throw new Error(`${scene}: ${done}`);
      const dataUrl = await page.evaluate(() => document.querySelector('canvas').toDataURL('image/png'));
      let img = sharp(Buffer.from(dataUrl.split(',')[1], 'base64'))
        .trim({ background: { r: 0, g: 0, b: 0, alpha: 0 }, threshold: 6 })
        .extend({ top: 8, bottom: 8, left: 8, right: 8, background: { r: 0, g: 0, b: 0, alpha: 0 } });
      let buf = await img.png().toBuffer();
      const m = await sharp(buf).metadata();
      if (Math.max(m.width, m.height) > maxSide) buf = await sharp(buf).resize({ width: m.width >= m.height ? maxSide : null, height: m.height > m.width ? maxSide : null }).png().toBuffer();
      const out = path.join(outDir, file + '.png');
      const final = await sharp(buf).png({ compressionLevel: 9, effort: 10 }).toBuffer();
      fs.writeFileSync(out, final);
      const f = await sharp(final).metadata();
      console.log(path.basename(out), f.width + 'x' + f.height, Math.round(final.length / 1024) + 'KB');
    }
  } finally {
    await browser.close();
    server.close();
  }
})();
