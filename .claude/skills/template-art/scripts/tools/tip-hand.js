// Make the Images library's hand for a phone tipped back (touch-as522881486-tipped.png) from the
// library's deep-tone hand photo, for Larderbee's board 2, where a 3D Studio phone leans back.
//   node tip-hand.js
// Nothing is bent: an earlier version turned the wrist and slid the grip, and the hand came out with
// cut fingertips and a stretched palm. The steps now:
//  1. The photographed phone is cut out along its own outline, side buttons too, a little past it so
//     no dark rim is left on the skin. What remains is the hand: three fingertips on the left, and the
//     thumb, palm, heel and wrist on the right.
//  2. A perspective map lays the photo's phone outline onto the board's phone, 10 px inside it, so the
//     cut edges hide behind the phone. The board's phone is wider at the top than at the foot, and
//     the map follows that.
//  3. The reference holds the phone lower than the photo does. Above the heel, the thumb and palm are
//     drawn 85% as tall, easing back to full height over the heel, so the thumb's tip comes down to
//     the reference's height while the heel still wraps the phone's bottom corner as photographed.
//  4. Each fingertip is placed on its own along the phone's left edge. The reference shows four
//     fingers and the photo three, so the third is copied once, a little smaller, and turned round
//     the phone's bottom-left corner with its cut base behind the phone.
//  5. Like the reference, the palm runs off the board's right edge. Below the board's foot the arm is
//     only a stub as wide as where it leaves the board: no size shows it, and a wider picture widens
//     the phone's group, so on a Mac the phone would sit in the headline and the layout falls back.
// It prints the box the picture takes on board 2 (larderbee.mjs uses it).
const path = require('path');
const { ROOT, fromRoot } = require('../paths');
const sharp = fromRoot('sharp');

const SRC = path.join(ROOT, 'public/elements/images/touch/touch-as522881486.png');
const OUT = path.join(ROOT, 'public/elements/images/touch/touch-as522881486-tipped.png');
// The photographed phone in the photo, frame included, and what else is cut away.
const CUT = { rect: [44.5, 1, 365, 673.5], r: 34, ext: 2, feather: 1 };
const CUT_RECTS = [[41, 174, 48, 226], [360, 0, 372, 176]]; // a side button, and the right edge above the thumb
const SPLIT_X = 46; // left of this, the fingertips
// Board 2's phone (x 66.1, y 546.6, 1083.7 x 1886.3, leaning back 20 degrees, lens 50), measured on a
// render without the hand: its straight sides, and the top and foot of its outline.
const sideL = (y) => 110.8 + 0.0844 * (y - 1000);
const sideR = (y) => 1103.9 - 0.0833 * (y - 1000);
const TOP = 600, FOOT = 2380, INSET = 10;
// Above photo row yb the thumb and palm are s times as tall, easing in over band rows.
const SQUASH = { s: 0.85, yb: 690, band: 80 };
// The fingertips: the photo rows each comes from, how far it slides down the phone's edge (board px),
// and for the copy, its size, turn (degrees, clockwise) and where its base goes. The first is on top.
const FINGERS = [
  { src: [336, 410], slide: 40 },
  { src: [422, 492], slide: 10 },
  { src: [520, 596], slide: 0 },
  { src: [520, 596], scale: 0.92, rot: -45, at: [278, 2333] },
];
const BOARD_FOOT = 2622, CLIP_Y = 2760; // the arm: full width down to the board's foot, a stub below
const RES = 0.6; // picture pixels per board pixel

function homography(src, dst) {
  const A = [], b = [];
  for (let i = 0; i < 4; i++) {
    const [x, y] = src[i], [u, v] = dst[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v);
  }
  for (let c = 0; c < 8; c++) {
    let p = c;
    for (let r = c + 1; r < 8; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    [A[c], A[p]] = [A[p], A[c]]; [b[c], b[p]] = [b[p], b[c]];
    for (let r = 0; r < 8; r++) {
      if (r === c) continue;
      const f = A[r][c] / A[c][c];
      for (let k = c; k < 8; k++) A[r][k] -= f * A[c][k];
      b[r] -= f * b[c];
    }
  }
  return [...b.map((v, i) => v / A[i][i]), 1];
}
const apply = (h, [x, y]) => {
  const w = h[6] * x + h[7] * y + h[8];
  return [(h[0] * x + h[1] * y + h[2]) / w, (h[3] * x + h[4] * y + h[5]) / w];
};
function invert(h) {
  const [a, b, c, d, e, f, g, i, j] = h;
  const A = e * j - f * i, B = -(d * j - f * g), C = d * i - e * g;
  const det = a * A + b * B + c * C;
  return [A, -(b * j - c * i), b * f - c * e, B, a * j - c * g, -(a * f - c * d), C, -(a * i - b * g), a * e - b * d].map((v) => v / det);
}
const smooth = (a, b, t) => {
  const u = Math.min(1, Math.max(0, (t - a) / (b - a)));
  return u * u * (3 - 2 * u);
};

(async () => {
  const { data: S, info } = await sharp(SRC).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const SW = info.width, SH = info.height;

  // 1. cut the photographed phone out
  {
    const [x0, y0, x1, y1] = CUT.rect, r = CUT.r, fe = CUT.feather;
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, hx = (x1 - x0) / 2 - r, hy = (y1 - y0) / 2 - r;
    for (let y = 0; y < SH; y++) for (let x = 0; x < SW; x++) {
      const qx = Math.abs(x + 0.5 - cx) - hx, qy = Math.abs(y + 0.5 - cy) - hy;
      const d = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r - CUT.ext; // below 0 inside
      if (d >= fe) continue;
      const i = (y * SW + x) * 4;
      S[i + 3] = Math.round(S[i + 3] * smooth(-fe, fe, d));
    }
    for (const [rx0, ry0, rx1, ry1] of CUT_RECTS) {
      for (let y = ry0; y <= ry1; y++) for (let x = rx0 - CUT.ext; x <= rx1 + CUT.ext; x++) S[(y * SW + x) * 4 + 3] = 0;
    }
  }

  // 2. the photo's phone outline, as cut, onto the board's phone; slid down its edges for a fingertip
  const [cx0, cy0, cx1, cy1] = CUT.rect, e = CUT.ext;
  const outline = [[cx0 - e, cy0 - e], [cx1 + e, cy0 - e], [cx1 + e, cy1 + e], [cx0 - e, cy1 + e]];
  const mapFor = (slide) => {
    const t = TOP + INSET + slide, f = FOOT - INSET + slide;
    const H = homography(outline, [[sideL(t) + INSET, t], [sideR(t) - INSET, t], [sideR(f) - INSET, f], [sideL(f) + INSET, f]]);
    return { H, Hi: invert(H) };
  };
  const hand = mapFor(0);

  // 3. the thumb and palm, shorter above the heel: for a row drawn at py, the photo row it shows
  const ease = (u) => (u <= 0 ? 0 : u < SQUASH.band ? (u * u) / (2 * SQUASH.band) : u - SQUASH.band / 2);
  const photoRow = (py) => py - (1 / SQUASH.s - 1) * ease(SQUASH.yb - py);

  // 4. the fingertips, each placed on its own
  const fingers = FINGERS.map((fg) => {
    const m = mapFor(fg.slide || 0);
    const base = apply(m.H, [cx0 - e, (fg.src[0] + fg.src[1]) / 2]);
    const turn = ((fg.rot || 0) * Math.PI) / 180;
    return { ...fg, m, base, at: fg.at || base, cos: Math.cos(turn), sin: Math.sin(turn), scale: fg.scale || 1 };
  });

  const sample = (sx, sy) => {
    const x0 = Math.floor(sx - 0.5), y0 = Math.floor(sy - 0.5), fx = sx - 0.5 - x0, fy = sy - 0.5 - y0;
    let r = 0, g = 0, b = 0, a = 0;
    for (const [xx, yy, w] of [[x0, y0, (1 - fx) * (1 - fy)], [x0 + 1, y0, fx * (1 - fy)], [x0, y0 + 1, (1 - fx) * fy], [x0 + 1, y0 + 1, fx * fy]]) {
      if (xx < 0 || yy < 0 || xx >= SW || yy >= SH || w === 0) continue;
      const i = (yy * SW + xx) * 4, al = S[i + 3] / 255;
      r += S[i] * al * w; g += S[i + 1] * al * w; b += S[i + 2] * al * w; a += al * w;
    }
    return a > 0 ? [r / a, g / a, b / a, a] : [0, 0, 0, 0];
  };
  // a board point: the fingertips over one another, then the thumb, palm and arm behind them
  const colourAt = (qx, qy) => {
    let R = 0, G = 0, B = 0, A = 0;
    const over = ([r, g, b, a]) => {
      const w = a * (1 - A);
      R += r * w; G += g * w; B += b * w; A += w;
    };
    for (const fg of fingers) {
      const dx = qx - fg.at[0], dy = qy - fg.at[1];
      const ux = fg.base[0] + (dx * fg.cos + dy * fg.sin) / fg.scale;
      const uy = fg.base[1] + (-dx * fg.sin + dy * fg.cos) / fg.scale;
      const p = apply(fg.m.Hi, [ux, uy]);
      if (p[0] >= SPLIT_X || p[1] < fg.src[0] || p[1] > fg.src[1]) continue;
      over(sample(p[0], p[1]));
      if (A > 0.999) break;
    }
    if (A < 0.999) {
      const p = apply(hand.Hi, [qx, qy]);
      if (p[0] >= SPLIT_X) over(sample(p[0], photoRow(p[1])));
    }
    return A > 0 ? [R / A, G / A, B / A, A] : [0, 0, 0, 0];
  };

  // 5. below the board's foot, only as wide as the arm where it leaves the board
  let stubX = Infinity;
  for (let x = 2400; x > 0; x -= 1) if (colourAt(x, BOARD_FOOT)[3] > 0.03) { stubX = x + 2; break; }
  const drawnAt = (x, y) => (y > CLIP_Y || (y > BOARD_FOOT && x > stubX) ? [0, 0, 0, 0] : colourAt(x, y));

  // the canvas: what is drawn around the phone
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let y = 900; y <= CLIP_Y; y += 4) for (let x = -400; x <= 2400; x += 4) {
    if (drawnAt(x, y)[3] < 0.03) continue;
    minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y);
  }
  const ox = Math.floor(minX - 20), oy = Math.floor(minY - 20);
  const OW = Math.ceil((maxX - minX + 40) * RES), OH = Math.ceil((Math.min(maxY + 20, CLIP_Y) - oy) * RES);
  const O = Buffer.alloc(OW * OH * 4);
  const subs = [[0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]];
  for (let j = 0; j < OH; j++) for (let i = 0; i < OW; i++) {
    let R = 0, G = 0, B = 0, Al = 0;
    for (const [sx0, sy0] of subs) {
      const [r, g, b, a] = drawnAt(ox + (i + sx0) / RES, oy + (j + sy0) / RES);
      R += r * a; G += g * a; B += b * a; Al += a;
    }
    if (Al === 0) continue;
    const k = (j * OW + i) * 4;
    O[k] = R / Al; O[k + 1] = G / Al; O[k + 2] = B / Al; O[k + 3] = Math.round((Al / 4) * 255);
  }

  // trim to the hand and save
  let tx0 = OW, ty0 = OH, tx1 = -1, ty1 = -1;
  for (let j = 0; j < OH; j++) for (let i = 0; i < OW; i++) {
    if (O[(j * OW + i) * 4 + 3] <= 6) continue;
    tx0 = Math.min(tx0, i); tx1 = Math.max(tx1, i); ty0 = Math.min(ty0, j); ty1 = Math.max(ty1, j);
  }
  const tw = tx1 - tx0 + 1, th = ty1 - ty0 + 1;
  await sharp(O, { raw: { width: OW, height: OH, channels: 4 } })
    .extract({ left: tx0, top: ty0, width: tw, height: th })
    .png({ compressionLevel: 9, adaptiveFiltering: true })
    .toFile(OUT);
  const box = { x: +(ox + tx0 / RES).toFixed(1), y: +(oy + ty0 / RES).toFixed(1), w: +(tw / RES).toFixed(1), h: +(th / RES).toFixed(1) };
  console.log(OUT, `${tw} x ${th}`, 'on board 2 at', JSON.stringify(box));
})();
