// Draw Elements palette items (src/lib/elementLibrary.ts) filled and outlined on one page,
// to check new vector shapes before they ship.
//   node preview-elements.mjs <id-prefix[,id-prefix ...]>      e.g. decor-puffy,icon-replay
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import { pathToFileURL } from 'url';
const { ROOT, SCRATCH } = createRequire(import.meta.url)('../paths.js');
const lib = await import(pathToFileURL(path.join(ROOT, 'src', 'lib', 'elementLibrary.ts')).href);
const want = (process.argv[2] || '').split(',').filter(Boolean);
const items = lib.ELEMENT_CATEGORIES.flatMap((c) => c.items).filter((i) => !want.length || want.some((w) => i.id.startsWith(w)));
let cells = '';
for (const it of items) {
  const sp = it.styleProps;
  const vb = sp.specialProps?.viewBox || '0 0 100 100';
  const size = sp.defaultSize || { width: 300, height: 300 };
  const k = Math.min(200 / size.width, 150 / size.height);
  const w = Math.round(size.width * k), h = Math.round(size.height * k);
  const strokeOnly = sp.specialProps?.strokeOnly;
  const rule = sp.specialProps?.fillRule === 'evenodd' ? 'evenodd' : 'nonzero';
  const outlined = strokeOnly
    ? `<path d="${sp.customPath}" fill="none" stroke="#17171C" stroke-width="${sp.specialProps.baseStrokeWidth}" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>`
    : `<path d="${sp.customPath}" fill="#FFFFFF" fill-rule="${rule}" stroke="#17171C" stroke-width="4" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>`;
  const filled = strokeOnly ? '' : `<svg width="${w}" height="${h}" viewBox="${vb}" preserveAspectRatio="none"><path d="${sp.customPath}" fill="#FF8A3D" fill-rule="${rule}"/></svg>`;
  cells += `<div><svg width="${w}" height="${h}" viewBox="${vb}" preserveAspectRatio="none" style="overflow:visible">${outlined}</svg>${filled}<div>${it.id}</div></div>`;
}
const out = path.join(SCRATCH, 'elements.html');
fs.writeFileSync(out, `<!doctype html><html><body style="margin:0;background:#8ED8F5;font:11px sans-serif"><div style="display:flex;flex-wrap:wrap;gap:10px;padding:10px">${cells}</div></body></html>`);
console.log(`${items.length} item(s): ${out}`);
