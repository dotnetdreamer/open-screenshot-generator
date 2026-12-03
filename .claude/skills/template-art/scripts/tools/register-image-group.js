// Add an Images palette group to src/lib/imageLibrary.ts, or add new files to one that exists.
//   node register-image-group.js <group-id> "<Group label>" <after-group-id> <labels.json> [longest-side]
// The PNGs live in public/elements/images/<group-id>/. labels.json maps each file name
// (without .png) to its tile label, in palette order: { "cartoon-wave": "Waving hello" }.
// defaultSize keeps each picture's shape with its longest side at longest-side (430 by
// default, the library's usual size). Files already listed are left alone, and the file's
// own line endings are kept.
const fs = require('fs');
const path = require('path');
const { ROOT } = require('../paths');

const [group, label, after, labelsFile, longestArg] = process.argv.slice(2);
if (!labelsFile) {
  console.error('usage: node register-image-group.js <group-id> "<Group label>" <after-group-id> <labels.json> [longest-side]');
  process.exit(1);
}
const longest = Number(longestArg || 430);
const file = path.join(ROOT, 'src', 'lib', 'imageLibrary.ts');
let t = fs.readFileSync(file, 'utf8');
const NL = t.includes('\r\n') ? '\r\n' : '\n';
const labels = JSON.parse(fs.readFileSync(path.resolve(labelsFile), 'utf8'));

const row = (name, tileLabel) => {
  const rel = `elements/images/${group}/${name}.png`;
  const b = fs.readFileSync(path.join(ROOT, 'public', rel));
  const w = b.readUInt32BE(16), h = b.readUInt32BE(20);
  const k = longest / Math.max(w, h);
  return `      { id: '${name}', label: '${tileLabel.replace(/'/g, "\\'")}', src: '/${rel}', defaultSize: { width: ${Math.round(w * k)}, height: ${Math.round(h * k)} } },`;
};

const start = t.indexOf(`    id: '${group}',`);
if (start >= 0) {
  // extend an existing group: new rows go at the end of its items
  const close = t.indexOf(NL + '    ],', start);
  const fresh = Object.entries(labels).filter(([name]) => !t.includes(`id: '${name}',`));
  t = t.slice(0, close) + fresh.map(([n, l]) => NL + row(n, l)).join('') + t.slice(close);
  console.log(`added ${fresh.length} file(s) to ${group}`);
} else {
  const at = t.indexOf(`    id: '${after}',`);
  if (at < 0) throw new Error('no group ' + after);
  const end = t.indexOf(NL + '  },', at) + (NL + '  },').length;
  const block = ['  {', `    id: '${group}',`, `    label: '${label}',`, '    items: [', ...Object.entries(labels).map(([n, l]) => row(n, l)), '    ],', '  },'].join(NL);
  t = t.slice(0, end) + NL + block + t.slice(end);
  console.log(`added group ${group} with ${Object.keys(labels).length} file(s) after ${after}`);
}
fs.writeFileSync(file, t);
