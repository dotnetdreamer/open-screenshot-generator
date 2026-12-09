// Draw one kind of art on an HTML page in the scratch folder, to look at before exporting.
//   node preview.js <walkers|avatars|stickers|flat|covers> [id ...] [--bg #8ED8F5] [--cell 276]
// Prints the page's path. Open it in a browser (file://).
const fs = require('fs');
const path = require('path');
const { SCRATCH } = require('../paths');
const { buildWalker } = require('./walkers');
const { POSES, CAST } = require('./walker-specs');
const { STICKERS, renderLayers } = require('./stickers');
const { FLAT } = require('./flat');
const { COVERS } = require('./covers');
const { REEF } = require('./reef');
const { STUDENT } = require('./student');

const SOURCES = {
  walkers: () => CAST.map((c) => [c.id, buildWalker({ ...c, pose: POSES[c.pose] }).body]),
  avatars: () => CAST.map((c) => [c.badge.file, buildWalker({ ...c, pose: { ...POSES.wave, lean: 0, head: 0 }, avatar: c.badge.bg, top: { ...c.top, bib: null } }).body]),
  stickers: () => Object.keys(STICKERS).map((id) => [id, renderLayers(STICKERS[id]())]),
  flat: () => Object.entries(FLAT).map(([id, d]) => [id, d.build()]),
  covers: () => Object.entries(COVERS).map(([id, fn]) => [id, fn(), '0 0 600 600']),
  reef: () => Object.entries(REEF).map(([id, it]) => [id, it.build()]),
  student: () => Object.entries(STUDENT).map(([id, it]) => [id, it.build()]),
};

const args = process.argv.slice(2);
const opt = (name, dflt) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : dflt; };
const kind = args[0];
if (!SOURCES[kind]) {
  console.error('usage: node preview.js <' + Object.keys(SOURCES).join('|') + '> [id ...] [--bg <css colour>] [--cell <px>]');
  process.exit(1);
}
const skip = new Set(['--bg', opt('--bg'), '--cell', opt('--cell')]);
const ids = args.slice(1).filter((a) => !skip.has(a));
const bg = opt('--bg', kind === 'flat' ? '#FDE7E1' : kind === 'covers' ? '#F4F4F4' : kind === 'reef' ? '#2A2770' : '#8ED8F5');
const cell = Number(opt('--cell', 276));

let cells = '';
for (const [id, body, viewBox] of SOURCES[kind]()) {
  if (ids.length && !ids.includes(id)) continue;
  cells += `<div class="cell"><svg class="${viewBox ? '' : 'fit'}" viewBox="${viewBox || '-2000 -2000 4000 4000'}" xmlns="http://www.w3.org/2000/svg"><g class="root">${body}</g></svg><div class="lab">${id}</div></div>`;
}
const html = `<!doctype html><html><head><meta charset="utf-8">
<link href="https://fonts.googleapis.com/css2?family=Lilita+One&display=block" rel="stylesheet">
<style>body{margin:0;background:${bg};font:12px sans-serif}.wrap{display:flex;flex-wrap:wrap;gap:6px;padding:6px}
.cell{width:${cell}px;border:1px dashed rgba(0,0,0,.2)}.cell svg{width:100%;height:${Math.round(cell * 1.3)}px;display:block}.lab{padding:2px 4px}</style></head>
<body><div class="wrap">${cells}</div><script>
for (const s of document.querySelectorAll('svg.fit')) { const b = s.querySelector('.root').getBBox(); const m = 20; s.setAttribute('viewBox', [b.x - m, b.y - m, b.width + 2 * m, b.height + 2 * m].join(' ')); }
</script></body></html>`;
const out = path.join(SCRATCH, `preview-${kind}.html`);
fs.writeFileSync(out, html);
console.log(out);
