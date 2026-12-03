// A contact sheet of Images palette groups on a checkerboard, to see what the library
// already has and to check that new pictures are transparent cut-outs.
//   node contact-sheet.js <group[,group ...]> [thumb-px]
const fs = require('fs');
const path = require('path');
const { ROOT, SCRATCH, fileUrl } = require('../paths');
const groups = (process.argv[2] || '').split(',').filter(Boolean);
const px = parseInt(process.argv[3] || '120', 10);
if (!groups.length) {
  console.error('usage: node contact-sheet.js <group[,group ...]> [thumb-px]');
  process.exit(1);
}
let html = `<!doctype html><html><head><meta charset="utf-8"><style>
body{margin:0;padding:8px;font:11px/1.2 sans-serif;background:#ddd}h2{margin:6px 0 4px;font-size:14px}
.g{display:flex;flex-wrap:wrap;gap:4px}.c{width:${px}px;background:repeating-conic-gradient(#fff 0 25%,#eee 0 50%) 0 0/16px 16px;border:1px solid #bbb}
.c img{width:${px}px;height:${px}px;object-fit:contain;display:block}.c div{padding:2px;background:#fff;word-break:break-all;height:26px;overflow:hidden}
</style></head><body>`;
for (const g of groups) {
  const dir = path.join(ROOT, 'public', 'elements', 'images', g);
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.png'));
  html += `<h2>${g} (${files.length})</h2><div class="g">`;
  for (const f of files) html += `<div class="c"><img src="${fileUrl(path.join(dir, f))}"><div>${f.replace('.png', '')}</div></div>`;
  html += '</div>';
}
const out = path.join(SCRATCH, 'contact-sheet.html');
fs.writeFileSync(out, html + '</body></html>');
console.log(out);
