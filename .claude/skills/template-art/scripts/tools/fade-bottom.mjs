// Fades the lower part of a cut-out picture to transparent and cuts it off there. An image layer
// has no mask, so a figure that melts into the board (Kelpwell's otter holding a pen, board 2)
// needs the fade in the picture itself.
//
//   node .claude/skills/template-art/scripts/tools/fade-bottom.mjs <in.png> <from> <to> <out.png>
//
// from and to are shares of the picture's height (0 to 1): alpha is kept above `from`, eases to
// nothing at `to` (smoothstep), and rows below `to` are dropped.
import sharp from 'sharp';

const [src, a, b, out] = process.argv.slice(2);
const from = Number(a), to = Number(b);
if (!src || !out || !(from >= 0 && to <= 1 && from < to)) {
  console.error('usage: fade-bottom.mjs <in.png> <from 0..1> <to 0..1> <out.png>');
  process.exit(1);
}
const { data, info } = await sharp(src).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
const W = info.width, y0 = from * info.height, y1 = to * info.height, H = Math.min(info.height, Math.ceil(y1));
const buf = Buffer.from(data.subarray(0, W * H * 4));
for (let y = Math.floor(y0); y < H; y++) {
  const t = Math.min(1, Math.max(0, (y - y0) / (y1 - y0))), k = 1 - t * t * (3 - 2 * t);
  for (let x = 0; x < W; x++) { const i = (y * W + x) * 4 + 3; buf[i] = Math.round(buf[i] * k); }
}
await sharp(buf, { raw: { width: W, height: H, channels: 4 } }).png({ compressionLevel: 9, adaptiveFiltering: true }).toFile(out);
console.log('wrote', out, W, 'x', H);
