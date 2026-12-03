// Cut a region out of a picture, to look at an export at full size.
//   node crop.js <in.png> <x> <y> <w> <h> <out.png> [scale]
const path = require('path');
const { fromRoot } = require('../paths');
const sharp = fromRoot('sharp');
const [inp, x, y, w, h, out, scale] = process.argv.slice(2);
if (!out) {
  console.error('usage: node crop.js <in.png> <x> <y> <w> <h> <out.png> [scale]');
  process.exit(1);
}
(async () => {
  let img = sharp(path.resolve(inp)).extract({ left: +x, top: +y, width: +w, height: +h });
  if (scale) img = img.resize({ width: Math.round(+w * +scale) });
  await img.png().toFile(path.resolve(out));
  console.log(path.resolve(out));
})();
