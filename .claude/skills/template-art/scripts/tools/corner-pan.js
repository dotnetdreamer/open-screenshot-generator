// Make the Images library's frying pan in a corner (object-skillet-corner.png): the part of the
// black frying pan that shows in the lower left corner of Larderbee's board 3, cut at the board's
// left and bottom edges.
//   node corner-pan.js [big render]
// The big render is the library's skillet drawn again at about one picture pixel a board pixel:
//   node art3d/render3d.js --size 6000 --max 3500 skillet:tone=neutral,exp=0.95,env=0.6,angle=90,full=1,file=skillet-6000
// (it lands in the scratch folder's 3d folder, where this script looks for it).
//
// Why a cut piece: the whole pan is far bigger than the board and runs off two edges, and other
// sizes read anything that big and that far off the board as decoration. They scale it with the
// text about its middle, which lies far below the board, so on an iPad it grew up over the second
// recipe row and hid the start of its name. The piece is flagged to continue onto the next
// board instead: other sizes then keep it against the left edge and scale it with the board's
// height, so it stays in the corner. Its first 4 px are empty, so the flag has nothing to carry
// onto board 2 and the cut runs exactly along the board's edge.
//
// The big render is laid where object-skillet.png was drawn (its ink box on the older picture's),
// so the piece matches the pan the board showed. It prints the box the piece takes on board 3.
const path = require('path');
const { ROOT, SCRATCH, fromRoot } = require('../paths');
const sharp = fromRoot('sharp');

const BIG = path.resolve(process.argv[2] || path.join(SCRATCH, '3d', 'skillet-6000.png'));
const OLD = path.join(ROOT, 'public/elements/images/objects/object-skillet.png');
const OUT = path.join(ROOT, 'public/elements/images/objects/object-skillet-corner.png');
// How board 3 drew the whole pan: the picture's box, turned 107 degrees back about its middle.
const BOX = { x: -1535.5, y: 1867.6, w: 1875, h: 3476.8, turn: -107 };
// The part kept, in board px: from the left edge to past the rim, from above the rim to a little
// under the board's foot. MARGIN empty px go on its left.
const WINDOW = { x0: 0, y0: 2464, x1: 712, y1: 2636 };
const MARGIN = 4;
const SAMPLES = 3; // 3 x 3 samples a pixel

// The box of the pixels more than half opaque, with the picture's size.
async function inkBox(file) {
  const { data, info } = await sharp(file).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  let x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1;
  for (let y = 0; y < info.height; y++) {
    for (let x = 0; x < info.width; x++) {
      if (data[(y * info.width + x) * 4 + 3] <= 128) continue;
      x0 = Math.min(x0, x); x1 = Math.max(x1, x + 1); y0 = Math.min(y0, y); y1 = Math.max(y1, y + 1);
    }
  }
  return { W: info.width, H: info.height, x0, y0, x1, y1 };
}

(async () => {
  const old = await inkBox(OLD);
  const big = await inkBox(BIG);
  const { data, info } = await sharp(BIG).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const SW = info.width, SH = info.height;
  // Colour times alpha, so the clear pixels round the pan do not tint its edge when sampled.
  const pm = new Float32Array(SW * SH * 4);
  for (let i = 0; i < SW * SH; i++) {
    const a = data[i * 4 + 3] / 255;
    for (let c = 0; c < 3; c++) pm[i * 4 + c] = data[i * 4 + c] * a;
    pm[i * 4 + 3] = a;
  }
  const sample = (sx, sy, acc) => {
    const fx = sx - 0.5, fy = sy - 0.5;
    const ix = Math.floor(fx), iy = Math.floor(fy), tx = fx - ix, ty = fy - iy;
    const taps = [[0, 0, (1 - tx) * (1 - ty)], [1, 0, tx * (1 - ty)], [0, 1, (1 - tx) * ty], [1, 1, tx * ty]];
    for (const [dx, dy, w] of taps) {
      const X = ix + dx, Y = iy + dy;
      if (w === 0 || X < 0 || Y < 0 || X >= SW || Y >= SH) continue;
      const j = (Y * SW + X) * 4;
      for (let c = 0; c < 4; c++) acc[c] += pm[j + c] * w;
    }
  };
  // A board point: back into the box's own frame (turned back about its middle), then into the
  // older picture's pixels, then into the big render's.
  const cx = BOX.x + BOX.w / 2, cy = BOX.y + BOX.h / 2;
  const t = (-BOX.turn * Math.PI) / 180, cos = Math.cos(t), sin = Math.sin(t);
  const toBig = (u, v) => {
    const dx = u - cx, dy = v - cy;
    const lx = dx * cos - dy * sin + BOX.w / 2, ly = dx * sin + dy * cos + BOX.h / 2;
    const ox = (lx * old.W) / BOX.w, oy = (ly * old.H) / BOX.h;
    return [
      big.x0 + ((ox - old.x0) * (big.x1 - big.x0)) / (old.x1 - old.x0),
      big.y0 + ((oy - old.y0) * (big.y1 - big.y0)) / (old.y1 - old.y0),
    ];
  };
  const OW = WINDOW.x1 - WINDOW.x0 + MARGIN, OH = WINDOW.y1 - WINDOW.y0;
  const out = Buffer.alloc(OW * OH * 4);
  for (let oy = 0; oy < OH; oy++) {
    for (let ox = MARGIN; ox < OW; ox++) {
      const acc = [0, 0, 0, 0];
      for (let a = 0; a < SAMPLES; a++) {
        for (let b = 0; b < SAMPLES; b++) {
          const u = WINDOW.x0 + ox - MARGIN + (a + 0.5) / SAMPLES, v = WINDOW.y0 + oy + (b + 0.5) / SAMPLES;
          sample(...toBig(u, v), acc);
        }
      }
      const n = SAMPLES * SAMPLES, alpha = acc[3] / n;
      if (alpha <= 0) continue;
      const k = (oy * OW + ox) * 4;
      for (let c = 0; c < 3; c++) out[k + c] = Math.round(acc[c] / n / alpha);
      out[k + 3] = Math.round(alpha * 255);
    }
  }
  // A 256-colour palette, like the other props.
  await sharp(out, { raw: { width: OW, height: OH, channels: 4 } }).png({ compressionLevel: 9, effort: 10 }).toFile(OUT);
  const box = { x: WINDOW.x0 - MARGIN, y: WINDOW.y0, w: OW, h: OH };
  console.log(path.relative(ROOT, OUT), `${OW}x${OH}`, 'on board 3 at', JSON.stringify(box));
})();
