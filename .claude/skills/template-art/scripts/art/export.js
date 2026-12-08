// Render the drawn art to trimmed PNGs in the Images palette folders.
//   node export.js <walkers|avatars|stickers|flat|covers|all> [file ...] [--out <dir>]
// Without --out each kind writes to public/elements/images/<group>/. Give file names
// (cartoon-power-walk, comic-crown, cover-ocean ...) to render only those.
const fs = require('fs');
const path = require('path');
const { ROOT } = require('../paths');
const { renderAll } = require('./render');
const { buildWalker } = require('./walkers');
const { POSES, CAST } = require('./walker-specs');
const { STICKERS, renderLayers } = require('./stickers');
const { FLAT } = require('./flat');
const { COVERS } = require('./covers');
const { REEF } = require('./reef');
const { STUDENT } = require('./student');

const KINDS = {
  walkers: {
    group: 'cartoon',
    items: () => CAST.map((c) => ({ file: c.file, body: buildWalker({ ...c, pose: POSES[c.pose] }).body, height: 1500, maxSide: 1400, margin: 12 })),
  },
  avatars: {
    group: 'cartoon',
    items: () =>
      CAST.map((c) => ({
        file: c.badge.file,
        body: buildWalker({ ...c, pose: { ...POSES.wave, lean: 0, head: 0 }, avatar: c.badge.bg, top: { ...c.top, bib: null } }).body,
        height: 620,
        maxSide: 440,
        margin: 6,
      })),
  },
  stickers: {
    group: 'comic',
    items: () => Object.keys(STICKERS).map((id) => ({ file: id.replace('sticker-comic-', 'comic-'), body: renderLayers(STICKERS[id]()), height: 760, maxSide: 720, margin: 8 })),
  },
  // Flat people and covers keep smooth gradients and soft edges, so they skip the 256-colour palette.
  flat: {
    group: 'flat',
    items: () => Object.entries(FLAT).map(([id, d]) => ({ file: id, body: d.build(), height: 1300, maxSide: 1200, margin: 4, palette: false })),
  },
  covers: {
    group: 'covers',
    items: () => Object.entries(COVERS).map(([id, fn]) => ({ file: id, body: fn(), viewBox: '0 0 600 600', keepViewBox: true, width: 800, trim: false, palette: false })),
  },
  // Tickrow's student, a bust in two moods. The glove alone is a sticker.
  student: {
    group: 'cartoon',
    items: () => Object.entries(STUDENT).map(([id, it]) => ({ file: id, body: it.build(), height: it.height, maxSide: it.maxSide, margin: 8 })),
  },
  // Pawdive's cat diver and the sea life, corals and props around it.
  reef: {
    group: 'reef',
    items: () => Object.entries(REEF).map(([id, it]) => ({ file: id, body: it.build(), height: it.height, maxSide: it.maxSide, margin: 8 })),
  },
};

const args = process.argv.slice(2);
const outAt = args.indexOf('--out');
const outDir = outAt >= 0 ? path.resolve(args[outAt + 1]) : null;
const rest = outAt >= 0 ? args.filter((a, i) => i !== outAt && i !== outAt + 1) : args;
const [kind, ...only] = rest;
if (!kind || (kind !== 'all' && !KINDS[kind])) {
  console.error('usage: node export.js <' + Object.keys(KINDS).join('|') + '|all> [file ...] [--out <dir>]');
  process.exit(1);
}

(async () => {
  for (const k of kind === 'all' ? Object.keys(KINDS) : [kind]) {
    const dir = outDir || path.join(ROOT, 'public', 'elements', 'images', KINDS[k].group);
    fs.mkdirSync(dir, { recursive: true });
    const items = KINDS[k]
      .items()
      .filter((it) => !only.length || only.includes(it.file))
      .map(({ file, ...it }) => ({ ...it, out: path.join(dir, file + '.png') }));
    if (items.length) await renderAll(items);
  }
})();
