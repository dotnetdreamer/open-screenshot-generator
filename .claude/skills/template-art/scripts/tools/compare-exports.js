// Compare two folders of exported boards, matched by sorted order: mean and largest
// difference per colour channel, and how many channel values differ by more than 16.
// After a change that should not show (a rename, a layer name), every board reads ~0.
//   node compare-exports.js <folderA> <folderB>
const fs = require('fs');
const path = require('path');
const { fromRoot } = require('../paths');
const sharp = fromRoot('sharp');
const [a, b] = process.argv.slice(2).map((d) => path.resolve(d));
if (!b) {
  console.error('usage: node compare-exports.js <folderA> <folderB>');
  process.exit(1);
}
(async () => {
  const list = (d) => fs.readdirSync(d).filter((f) => f.endsWith('.png')).sort();
  const fa = list(a), fb = list(b);
  for (let i = 0; i < Math.max(fa.length, fb.length); i++) {
    if (!fa[i] || !fb[i]) { console.log(`board ${i + 1}: missing in one folder`); continue; }
    const A = await sharp(path.join(a, fa[i])).removeAlpha().raw().toBuffer();
    const B = await sharp(path.join(b, fb[i])).removeAlpha().raw().toBuffer();
    if (A.length !== B.length) { console.log(`${fb[i]}: sizes differ`); continue; }
    let sum = 0, max = 0, over = 0;
    for (let k = 0; k < A.length; k++) { const d = Math.abs(A[k] - B[k]); sum += d; if (d > max) max = d; if (d > 16) over++; }
    console.log(`${fb[i]}: mean ${(sum / A.length).toFixed(4)}, max ${max}, over 16: ${over}`);
  }
})();
