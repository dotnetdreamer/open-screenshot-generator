// Bluffjam Trivia: 5 boards. node bluffjam.mjs
// A party trivia and bluffing game on saturated game-show boards: chunky Fredoka headlines with
// a hard drop shadow, puffy 3D stars, answer bars with a thick lower edge and tick marks. Board 1
// tips a 3D phone far back, its top corner running on into board 2, under a revealed answer bar
// and a big star on a light disc, with a player count; board 2 puts three stars over that corner
// on a yellow burst and a green right answer; board 3 stands a phone with the question and pops
// the right answer out of it; board 4 sets four category shields round a three-line headline;
// board 5 shows the leaderboard. Every place is matched to a reference set measured off a photo
// (line ink ends, baselines, cap heights, the phone's pose, star and shield outlines), with our
// own words and art.
import { createRequire } from 'module';
import { text, rect, circle, vec, device, phoneH, board, group, writeTemplate } from './lib.mjs';
const require = createRequire(import.meta.url);
const { fromRoot } = require('../paths.js');
const { chromium } = fromRoot('playwright');

const W = 1206, H = 2622;
const INK = '#0B0B22', WHITE = '#FFFFFF', CREAM = '#F1EFE8';
const HEAD = 'Fredoka', UI = 'Lilita One';
const screen = (n) => `/data/projects/bluffjam-trivia-screen-${n}.jpg`;
const r2 = (n) => Math.round(n * 100) / 100;

// ---------------------------------------------------------------- measuring
// Text is placed from advance widths, ink edges and font metrics read in Chromium with the real
// fonts, at no tracking: tracking adds the same space after every character, so the ink of n
// characters grows by (n - 1) x tracking and the advance by n x tracking. The layout runs twice:
// once to learn which strings it needs, then with their measurements.
const cache = new Map(), wanted = new Map();
const M = (family, weight, size, t) => {
  const k = JSON.stringify([family, weight, size, t]);
  if (cache.has(k)) return cache.get(k);
  wanted.set(k, [family, weight, size, t]);
  const w = t.length * size * 0.6;
  return { adv: w, inkL: 0, inkR: w, asc: size * 0.95, desc: size * 0.25, cap: size * 0.7 };
};
async function measureWanted() {
  const css = 'https://fonts.googleapis.com/css2?family=Fredoka:wght@500;600;700&family=Lilita+One&display=block';
  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.setContent(`<link rel="stylesheet" href="${css}">`, { waitUntil: 'networkidle' });
  const res = await page.evaluate(async (items) => {
    for (const f of ['500 100px Fredoka', '600 100px Fredoka', '700 100px Fredoka', '400 100px "Lilita One"']) {
      await document.fonts.load(f, 'Ag');
      if (!document.fonts.check(f, 'Ag')) throw new Error('font did not load: ' + f);
    }
    // The advance comes from a span in the DOM, which applies the kerning between a space and
    // the next letter that canvas measureText leaves out; the canvas gives the ink's overhang
    // past the first and last letters, and the cap height (the ink above the baseline of an H).
    const c = document.createElement('canvas').getContext('2d');
    const span = document.createElement('span');
    span.style.whiteSpace = 'pre';
    document.body.appendChild(span);
    return items.map(([fam, w, size, t]) => {
      c.font = `${w} ${size}px "${fam}"`;
      const m = c.measureText(t);
      span.style.font = `${w} ${size}px "${fam}"`;
      span.textContent = t;
      const adv = span.getBoundingClientRect().width;
      return { adv, inkL: -m.actualBoundingBoxLeft, inkR: adv - (m.width - m.actualBoundingBoxRight), asc: m.fontBoundingBoxAscent, desc: m.fontBoundingBoxDescent, cap: c.measureText('H').actualBoundingBoxAscent };
    });
  }, [...wanted.values()]);
  await browser.close();
  [...wanted.keys()].forEach((k, i) => cache.set(k, res[i]));
}
// The size at which a family's capitals stand capH tall (Fredoka and Lilita One: 0.691 and
// 0.700 of the size, read once from the fonts).
const CAP = { [HEAD]: 0.691, [UI]: 0.7 };
const sizeFor = (family, capH) => r2(capH / CAP[family]);

// One line of text whose ink is centred on cx (or starts at left), its baseline at base. ls is
// tracking in em. A text box centres its line: the baseline sits (ascent - descent) / 2 below the
// box's middle, and the advance sits in the middle of the box's width.
function line(o) {
  const { family = HEAD, weight = 700, size, t, ls = 0 } = o;
  const m = M(family, weight, size, t);
  const n = [...t].length, sp = ls * size;
  const adv = m.adv + sp * n, inkL = m.inkL, inkR = m.inkR + sp * (n - 1);
  const w = Math.ceil(adv + size * 0.7);
  const inkCx = o.left != null ? o.left + (inkR - inkL) / 2 : o.cx;
  const x = inkCx - ((inkL + inkR) / 2 - adv / 2) - w / 2;
  const h = Math.ceil(size * (o.boxK || 1.5));
  return text({
    id: o.id, name: o.name || 'Headline', content: t, font: family, weight, size, lh: 1, color: o.color || WHITE, align: 'center',
    x, y: o.base - (m.asc - m.desc) / 2 - h / 2, w, h, ls: ls ? r2(sp * 0.3) : undefined, group: o.group, opacity: o.opacity,
    outline: o.outline, shadow: o.shadow,
  });
}
const inkW = (family, weight, size, t, ls = 0) => {
  const m = M(family, weight, size, t);
  return m.inkR - m.inkL + ls * size * ([...t].length - 1);
};

// The exported PNG draws text about 0.75% narrower than the editor's page does (html-to-image
// renders it inside an SVG), so tracking aims that much wider and the export lands on the reference.
const EXPORT_K = 1.0075;
// One line matched to a reference line: the tracking that makes its ink as wide as the
// reference's (kept within a few hundredths of an em), centred where the reference's ink is.
function fitLine(o) {
  const { family = HEAD, weight = 700, size, t, L, R, track = [-0.03, 0.04] } = o;
  const gaps = Math.max(1, [...t].length - 1);
  const ls = Math.min(track[1], Math.max(track[0], ((R - L) * EXPORT_K - inkW(family, weight, size, t)) / (gaps * size)));
  fits.push([o.id, r2(ls), [`${t}: ref ${L}-${R}`]]);
  return line({ ...o, family, weight, ls, cx: (L + R) / 2 });
}

// A text of several lines matched to a reference as ONE centred text box (Every device sets a
// board's text again for other screen sizes, and lines in boxes of their own overlapped there):
// the tracking that brings the lines' ink widths nearest the reference's (least squares), the
// reference's distance between baselines, and the box's middle where the lines' ink centres put
// it on average. lines: [words, refLeft, refRight, baseline]; o.cx puts the box's middle there.
const fits = [];
function block(o) {
  const { id, name = 'Headline', group: g, family = HEAD, weight = 700, size, lines, color = CREAM, track = [-0.03, 0.04] } = o;
  const ms = lines.map(([t]) => M(family, weight, size, t));
  const ns = lines.map(([t]) => [...t].length);
  let num = 0, den = 0;
  lines.forEach(([, L, R], i) => {
    if (R == null) return;
    const gaps = ns[i] - 1;
    num += gaps * ((R - L) * EXPORT_K - (ms[i].inkR - ms[i].inkL));
    den += gaps * gaps * size;
  });
  const ls = o.ls ?? (den ? Math.min(track[1], Math.max(track[0], num / den)) : 0);
  const sp = ls * size;
  const geo = lines.map(([, L, R], i) => {
    const m = ms[i], n = ns[i];
    const adv = m.adv + sp * n, inkL = m.inkL, inkR = m.inkR + sp * (n - 1);
    const want = R != null ? (L + R) / 2 - ((inkL + inkR) / 2 - adv / 2) : null;
    return { adv, inkL, inkR, want };
  });
  const cx = o.cx ?? geo.reduce((s, q) => s + q.want, 0) / geo.length;
  const n = lines.length;
  const pitch = (lines[n - 1][3] - lines[0][3]) / Math.max(1, n - 1);
  const { asc, desc } = ms[0];
  const mid = lines[0][3] + ((n - 1) * pitch) / 2 - (asc - desc) / 2;
  const w = Math.ceil(Math.max(...geo.map((q) => q.adv)) + size * 0.7);
  const h = Math.ceil(n * pitch + size * 0.6);
  fits.push([id, r2(ls), lines.map(([t, L, R], i) => {
    const q = geo[i], c = cx - q.adv / 2 + (q.inkL + q.inkR) / 2, half = (q.inkR - q.inkL) / EXPORT_K / 2;
    return `${t}: ${Math.round(c - half)}-${Math.round(c + half)}` + (R != null ? ` (ref ${L}-${R})` : '');
  })]);
  return text({
    id, name, content: lines.map(([t]) => t).join('\n'), font: family, weight, size, lh: Math.round((pitch / size) * 1e4) / 1e4, color, align: 'center',
    x: cx - w / 2, y: mid - h / 2, w, h, ls: ls ? r2(sp * 0.3) : undefined, group: g, outline: o.outline, shadow: o.shadow,
  });
}

// ---------------------------------------------------------------- puffy shapes
// A polygon with every corner rounded, as an SVG path: each corner is a circular fillet of its
// own radius tangent to both edges. t pushes the whole outline out (or in, when negative) by t
// px, keeping each fillet's centre: convex fillets grow to r + t and concave ones shrink to r - t,
// so the outline of a shape is the same shape drawn with t = the outline's width.
function roundedLoop(V, radii, t = 0, [dx, dy] = [0, 0]) {
  const n = V.length;
  let area = 0;
  for (let i = 0; i < n; i++) area += V[i][0] * V[(i + 1) % n][1] - V[(i + 1) % n][0] * V[i][1];
  const sgn = area > 0 ? 1 : -1; // > 0: clockwise on screen (y runs down)
  const E = V.map((v, i) => [V[(i + 1) % n][0] - v[0], V[(i + 1) % n][1] - v[1]]);
  const N = E.map(([ex, ey]) => { const l = Math.hypot(ex, ey); return [(ey / l) * sgn, (-ex / l) * sgn]; }); // outward normals
  const f = (p) => `${r2(p[0] + dx)} ${r2(p[1] + dy)}`;
  const corners = V.map((v, i) => {
    const na = N[(i - 1 + n) % n], nb = N[i], ea = E[(i - 1 + n) % n], eb = E[i];
    const convex = (ea[0] * eb[1] - ea[1] * eb[0]) * sgn > 0;
    const r = radii[i], s = convex ? -r : r;
    // the fillet's centre lies r inside both edges (outside them for a concave corner)
    const det = na[0] * nb[1] - na[1] * nb[0];
    const c = [v[0] + (s * nb[1] - na[1] * s) / det, v[1] + (na[0] * s - s * nb[0]) / det];
    const rho = Math.max(0.01, convex ? r + t : r - t), k = convex ? 1 : -1;
    return { a: [c[0] + k * na[0] * rho, c[1] + k * na[1] * rho], b: [c[0] + k * nb[0] * rho, c[1] + k * nb[1] * rho], rho, sweep: convex === sgn > 0 ? 1 : 0 };
  });
  let d = `M${f(corners[0].b)}`;
  for (let j = 1; j <= n; j++) {
    const q = corners[j % n];
    d += `L${f(q.a)}A${r2(q.rho)} ${r2(q.rho)} 0 0 ${q.sweep} ${f(q.b)}`;
  }
  return d + 'Z';
}
// The bounding box of a set of polygons grown by m, for a path's viewBox.
const boundsOf = (polys, m) => {
  const xs = polys.flat().map((p) => p[0]), ys = polys.flat().map((p) => p[1]);
  const x = Math.floor(Math.min(...xs) - m), y = Math.floor(Math.min(...ys) - m);
  return { x, y, w: Math.ceil(Math.max(...xs) + m) - x, h: Math.ceil(Math.max(...ys) + m) - y };
};
// A puffy 3D piece made of three layers: an ink outline round the face and its side together,
// the side (the face pushed back along depth, drawn as copies every few px, which together fill
// the sweep), and the face. Each is a path in board coordinates, so colours change in the editor.
function puffy(o) {
  const { id, name, V, radii, depth: [dx, dy], outline, face, side, g, faceGradient } = o;
  const steps = Math.max(2, Math.ceil(Math.hypot(dx, dy) / 3));
  const shifts = Array.from({ length: steps + 1 }, (_, i) => [(dx * i) / steps, (dy * i) / steps]);
  const all = shifts.map(([sx, sy]) => V.map(([x, y]) => [x + sx, y + sy]));
  const box = boundsOf(all, outline + 2);
  const vb = `${box.x} ${box.y} ${box.w} ${box.h}`;
  const at = { x: box.x, y: box.y, w: box.w, h: box.h, viewBox: vb, group: g };
  return [
    vec({ id: `${id}_line`, name: `${name} outline`, path: shifts.map((s) => roundedLoop(V, radii, outline, s)).join(''), fill: INK, ...at }),
    vec({ id: `${id}_side`, name: `${name} side`, path: shifts.slice(1).map((s) => roundedLoop(V, radii, 0, s)).join(''), fill: side, ...at }),
    vec({ id: `${id}_face`, name: `${name} face`, path: roundedLoop(V, radii), fill: face, gradient: faceGradient, ...at }),
  ];
}
// The puffy star: 5 points with the inner corners at 0.6 of the radius, tips rounded with 0.13 of
// it and inner corners with 0.06: the shape fitted to the reference's stars (98% overlap).
const STAR_FACE = '#F3E41F', STAR_SIDE = '#E8961C';
const starPoly = (cx, cy, R, turn) => Array.from({ length: 10 }, (_, i) => {
  const r = i % 2 ? R * 0.6 : R, a = ((-90 + turn + i * 36) * Math.PI) / 180;
  return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
});
const star = (id, g, cx, cy, R, turn, depth, outline, name = 'Star') =>
  puffy({ id, name, g, V: starPoly(cx, cy, R, turn), radii: Array.from({ length: 10 }, (_, i) => (i % 2 ? R * 0.06 : R * 0.13)), depth, outline, face: STAR_FACE, side: STAR_SIDE });

// A tick: a chunky check (both arms 27 units thick, as the reference's are), light with an ink
// rim and a hard shadow, turned by rot. Its box is grown 10% about the measured one's middle.
const TICK = 'M2 44L21 25L38 42L77 3L96 22L38 82Z';
const tick = (id, g, x, y, w, h, rot = 0, fill = '#F2F4FA', sw = 5) =>
  vec({ id, name: 'Tick', path: TICK, viewBox: '0 0 100 85', x: x - w * 0.05, y: y - h * 0.05, w: w * 1.1, h: h * 1.1, rot, fill, stroke: INK, sw, shadow: { x: 4, y: 7, blur: 0, color: 'rgba(6,8,40,0.55)' }, group: g });

// An answer bar: an ink outline, a thick lower edge in a darker shade and the face, as
// rectangles (Every device stretches plain rectangles cleanly).
function bar(id, g, { x, y, w, h, lip, radius, face, edge, outline, faceGradient, name = 'Answer bar' }) {
  return [
    rect({ id: `${id}_line`, name: `${name} outline`, x: x - outline, y: y - outline, w: w + 2 * outline, h: h + lip + 2 * outline, radius: radius + outline, fill: INK, group: g }),
    rect({ id: `${id}_edge`, name: `${name} edge`, x, y: y + lip, w, h, radius, fill: edge, group: g }),
    rect({ id: `${id}_face`, name, x, y, w, h, radius, fill: face, gradient: faceGradient, group: g }),
  ];
}

// The laurel sprig from Tapveil: three plump leaves on a curled stem, mirrored for the right.
function sprig(mirror) {
  const leaves = [[40, 24, 23, 14, -70], [23, 60, 23, 14, -135], [33, 96, 22, 13.5, 165]];
  const fx = (x) => (mirror ? 70 - x : x);
  const p = (x, y) => `${fx(x).toFixed(1)} ${y.toFixed(1)}`;
  let d = '';
  for (const [cx, cy, a, b, deg] of leaves) {
    const t = (deg * Math.PI) / 180, ux = Math.cos(t), uy = Math.sin(t);
    const rot = mirror ? 180 - deg : deg, sweep = mirror ? 0 : 1;
    d += `M${p(cx + ux * a, cy + uy * a)} A${a} ${b} ${rot} 1 ${sweep} ${p(cx - ux * a, cy - uy * a)} A${a} ${b} ${rot} 1 ${sweep} ${p(cx + ux * a, cy + uy * a)} Z `;
  }
  d += `M${p(56, 118)} Q${p(34, 114)} ${p(30, 92)} Q${p(40, 110)} ${p(58, 113)} Z`;
  return d.trim();
}
const laurel = (id, g, x, y, w, h, mirror, fill) => vec({ id, name: 'Laurel', path: sprig(mirror), viewBox: '0 0 70 120', x, y, w, h, fill, group: g });

// ---------------------------------------------------------------- backgrounds
// Every background is colours that change in the editor: the board's own two-stop gradient and
// soft glows (blurred circles), with rays or a diamond quilt as one path over it. The gradients
// and glows were fitted by least squares to the reference's plain background (every 24 px where
// no layer covers it): the median colour gap is 3 to 5 levels.
const glow = (id, x, y, w, h, fill, opacity, blur = 140, g) => circle({ id, name: 'Glow', x, y, w, h, fill, opacity, blur, group: g });
// The part of polygon P on one side of the line through a with normal n: where (p - a).n <= 0,
// or >= 0 when out is set (one step of Sutherland-Hodgman clipping).
function clipHalf(P, a, n, out) {
  const s = (p) => ((p[0] - a[0]) * n[0] + (p[1] - a[1]) * n[1]) * (out ? -1 : 1);
  const res = [];
  P.forEach((p, i) => {
    const q = P[(i + 1) % P.length], sp = s(p), sq = s(q);
    if (sp <= 0) res.push(p);
    if ((sp < 0 && sq > 0) || (sp > 0 && sq < 0)) {
      const t = sp / (sp - sq);
      res.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
    }
  });
  return res;
}
// P less the convex polygon C, as pieces that do not overlap: the part outside C's first edge,
// then of the rest the part outside its second edge, and so on.
function minusConvex(P, C) {
  let area = 0;
  C.forEach((c, i) => { area += c[0] * C[(i + 1) % C.length][1] - C[(i + 1) % C.length][0] * c[1]; });
  const sgn = area > 0 ? 1 : -1, pieces = [];
  let rest = P;
  for (let i = 0; i < C.length && rest.length >= 3; i++) {
    const a = C[i], b = C[(i + 1) % C.length], n = [(b[1] - a[1]) * sgn, -(b[0] - a[0]) * sgn];
    const outside = clipHalf(rest, a, n, true);
    if (outside.length >= 3) pieces.push(outside);
    rest = clipHalf(rest, a, n, false);
  }
  return pieces;
}
// Rays from (cx, cy): n wedges, each half the angle between neighbours, cut round the convex
// outline `hole` (the phone that runs in from the board before: that part of it is drawn behind
// this board's layers, so rays over it would cross its screen).
function rays(id, cx, cy, n, turn, fill, opacity, hole) {
  const R = 3200;
  let d = '';
  for (let i = 0; i < n; i++) {
    const a0 = ((turn + (i * 360) / n) * Math.PI) / 180, a1 = a0 + Math.PI / n;
    const wedge = [[cx, cy], [cx + R * Math.cos(a0), cy + R * Math.sin(a0)], [cx + R * Math.cos(a1), cy + R * Math.sin(a1)]];
    for (const piece of hole ? minusConvex(wedge, hole) : [wedge]) d += 'M' + piece.map((p) => `${r2(p[0])} ${r2(p[1])}`).join('L') + 'Z';
  }
  return vec({ id, name: 'Rays', path: d, viewBox: `0 0 ${W} ${H}`, x: 0, y: 0, w: W, h: H, fill, opacity });
}
// The quilt: lines along both diagonals every 134 px, where the reference's seams are (x + y and
// x - y at 19 and 60 past a multiple of 134). It is QUILT_W wide, centred on the board, which
// cuts off the sides: the Mac's wider board then shows the same seams at the same size (the
// automatic layout scaled a board-wide quilt up to cover it, doubling its diamonds).
const QUILT_W = 2560;
function quilt(id, stroke, opacity, sw, blur) {
  const P = 134, x0 = (W - QUILT_W) / 2, x1 = x0 + QUILT_W;
  const inside = ([x, y]) => x >= x0 - 1e-6 && x <= x1 + 1e-6 && y >= -1e-6 && y <= H + 1e-6;
  // one line, from where it enters the quilt's box to where it leaves (a corner counts once)
  const seg = (pts) => {
    const p = pts.filter(inside).filter((a, i, all) => all.findIndex((b) => Math.abs(b[0] - a[0]) + Math.abs(b[1] - a[1]) < 0.01) === i);
    return p.length >= 2 ? `M${r2(p[0][0])} ${r2(p[0][1])}L${r2(p[1][0])} ${r2(p[1][1])}` : '';
  };
  let d = '';
  // x + y = c
  for (let c = 19 - P * Math.ceil((19 - x0) / P); c < x1 + H; c += P) d += seg([[c, 0], [c - H, H], [x0, c - x0], [x1, c - x1]]);
  // x - y = c
  for (let c = 60 - P * Math.ceil((60 - x0 + H) / P); c < x1; c += P) d += seg([[c, 0], [c + H, H], [x0, x0 - c], [x1, x1 - c]]);
  return vec({ id, name: 'Diamond quilt', path: d, viewBox: `${x0} 0 ${QUILT_W} ${H}`, x: x0, y: 0, w: QUILT_W, h: H, fill: stroke, strokeOnly: true, baseStroke: sw, sw, opacity, blur });
}

// ======================================================= board 1: bluff your besties
// The phone was fitted in 3D to the reference's outline on boards 1 and 2 together (the two
// boards touch, and the phone's top edge runs straight across the join): turned -1.4 degrees,
// tipped back 43.6 and rolled -24.1, through a 50 mm lens. Its box is moved 4 px left so it
// stays inside the two boards.
const PHONE3D = { x: 460, y: 719.81, w: 1951.81, h: 2330.28, rotation3d: { yaw: -1.41, pitch: 43.6, roll: -24.15 } };
const SHADOW_1 = { x: 30, y: 28, blur: 0, color: INK };
function board1() {
  const gc = group('bj1_card', 'Answer card'), gs = group('bj1_star', 'Star'), gp = group('bj1_phone', 'Phone'), gd = group('bj1_players', 'Players');
  return board({
    id: 'bluffjam_1', name: 'Bluff your besties', bg: '#0029D9', gradient: { color1: '#0024D8', color2: '#0331DB', angle: 180 },
    elements: [
      glow('bj1_glow', 220, -357, 765, 654, '#196BE0', 0.5, 120),
      // cap height 136 on the reference: Fredoka at 196.8; hard shadow 30 right, 28 down
      block({ id: 'bj1_head', size: sizeFor(HEAD, 136), color: '#EEF1F6', shadow: SHADOW_1, lines: [['Bluff Your', 151, 1056, 310], ['Besties', 275, 941, 480]] }),
      // the revealed answer: a tab, a golden bar with its lower edge, the answer and who gave it
      rect({ id: 'bj1_tab', name: 'Tab', x: 449, y: 655, w: 369, h: 80, radius: 18, fill: '#E6EAF0', stroke: INK, sw: 4, group: gc }),
      line({ id: 'bj1_tab_text', name: 'Tab label', group: gc, family: UI, weight: 400, size: 22, t: 'THE TRUTH IS', cx: 633.5, base: 690, color: '#353B5C' }),
      ...bar('bj1_bar', gc, { x: 151, y: 714, w: 969, h: 234, lip: 20, radius: 24, outline: 6, face: '#F4D002', edge: '#B4820A', faceGradient: { color1: '#F0C701', color2: '#F8D804', angle: 180 } }),
      vec({ id: 'bj1_bar_shine', name: 'Bar shine', path: 'M760 714L812 714L742 948L690 948ZM836 714L858 714L788 948L766 948Z', viewBox: '690 714 168 234', x: 690, y: 714, w: 168, h: 234, fill: WHITE, opacity: 0.2, group: gc }),
      line({ id: 'bj1_answer', name: 'Answer', group: gc, family: UI, weight: 400, size: sizeFor(UI, 33), t: 'Real Answer', cx: 635, base: 847, outline: { color: '#3A3222', width: 5 } }),
      tick('bj1_tick_1', gc, 855, 549, 86, 74, -4, '#D6DEFA', 5),
      tick('bj1_tick_2', gc, 273, 625, 62, 46, -8, '#B9C6F2', 4),
      tick('bj1_tick_3', gc, 121, 763, 92, 68, -6),
      // the player who gave it: a small screen-faced avatar over a name tag
      rect({ id: 'bj1_avatar', name: 'Avatar', x: 603, y: 925, w: 66, h: 58, radius: 12, fill: '#86DDBA', stroke: INK, sw: 4, group: gc }),
      rect({ id: 'bj1_avatar_screen', name: 'Avatar face', x: 612, y: 934, w: 48, h: 32, radius: 7, fill: '#25304A', group: gc }),
      vec({ id: 'bj1_avatar_eyes', name: 'Avatar eyes', path: 'M622 946a4 4 0 1 0 8 0a4 4 0 1 0 -8 0ZM642 946a4 4 0 1 0 8 0a4 4 0 1 0 -8 0ZM626 955Q636 963 646 955L646 958Q636 966 626 958Z', viewBox: '620 940 32 24', x: 620, y: 940, w: 32, h: 24, fill: WHITE, group: gc }),
      rect({ id: 'bj1_tag', name: 'Name tag', x: 577, y: 994, w: 118, h: 34, radius: 9, fill: INK, group: gc }),
      line({ id: 'bj1_tag_text', name: 'Name tag', group: gc, family: UI, weight: 400, size: 22, t: 'PLAYER', cx: 636, base: 1020, color: '#F2F2F2' }),
      // the big star on its light disc
      circle({ id: 'bj1_disc', name: 'Disc', x: 120, y: 1325, w: 600, h: 600, fill: '#2A6FDC', group: gs }),
      ...star('bj1_bigstar', gs, 418.8, 1604, 263.5, 0, [3.6, 45.2], 10),
      device({
        id: 'bj1_phone', name: 'Phone (3D)', type: 'iphone-17-pro-max', style: '3d-studio', x: PHONE3D.x, y: PHONE3D.y, w: PHONE3D.w, h: PHONE3D.h,
        src: screen('lobby'), span: true, spanBehind: true, group: gp,
        extra: { rotation3d: PHONE3D.rotation3d, lens3d: 50, bodyColor3d: '#1C1D24' },
      }),
      ...star('bj1_smallstar', gp, 784, 1750, 37, 0, [0, 7], 5, 'Small star'),
      // the player count on a white pill, between two laurel sprigs
      rect({ id: 'bj1_pill', name: 'Pill', x: 105, y: 2262, w: 725, h: 303, radius: 151.5, fill: '#F2F3EF', group: gd }),
      laurel('bj1_laurel_l', gd, 220, 2340, 75, 145, false, '#2E3A55'),
      laurel('bj1_laurel_r', gd, 645, 2340, 75, 145, true, '#2E3A55'),
      line({ id: 'bj1_count', name: 'Player count (sample)', group: gd, family: HEAD, weight: 500, size: sizeFor(HEAD, 65), t: '10m+', cx: 467.5, base: 2415, color: '#3C4757' }),
      line({ id: 'bj1_count_label', name: 'Player count label', group: gd, family: HEAD, weight: 500, size: sizeFor(HEAD, 27), t: 'Players', cx: 470, base: 2490, color: '#8C949B' }),
    ],
  });
}

// ======================================================= board 2: sound sure of yourself
// Three stars over the phone's corner from board 1 on a yellow burst, and the green right answer
// with ticks. The stars were fitted to the reference's faces (centre, size, turn) and sides (the
// depth each is pushed back by).
const SHADOW_2 = { x: 24, y: 24, blur: 0, color: INK };
// The outline of board 1's phone on this board (its 3D fit's silhouette, convex), where the rays stop.
const PHONE_ON_2 = [[-691, 2560], [-687, 2535], [-682, 2509], [-525, 1809], [-494, 1672], [-486, 1633], [-409, 1293], [-356, 1062], [-348, 1028], [-339, 993], [-326, 959], [-311, 926], [-293, 896], [-259, 858], [-237, 840], [-208, 819], [-179, 804], [-133, 790], [-97, 786], [-62, 790], [-25, 798], [12, 809], [47, 824], [83, 840], [118, 857], [889, 1214], [925, 1231], [960, 1248], [995, 1265], [1029, 1284], [1060, 1306], [1089, 1329], [1112, 1356], [1130, 1388], [1142, 1421], [1151, 1467], [1150, 1517], [1146, 1546], [1138, 1581], [1125, 1613], [1109, 1646], [1090, 1677], [1068, 1706], [1047, 1735], [772, 2110], [630, 2300], [169, 2917], [154, 2938], [136, 2956], [113, 2972], [88, 2982], [55, 2984], [18, 2979], [-20, 2967], [-58, 2951], [-97, 2933], [-515, 2736], [-553, 2717], [-590, 2699], [-625, 2678], [-654, 2653], [-675, 2627], [-687, 2600], [-690, 2573]];
function board2() {
  const gs = group('bj2_stars', 'Stars'), ga = group('bj2_answer', 'Right answer');
  return board({
    id: 'bluffjam_2', name: 'Sound sure of yourself', bg: '#D6A504', gradient: { color1: '#CFA307', color2: '#DEA601', angle: 180 },
    elements: [
      glow('bj2_glow', 429, -6, 1380, 602, '#F8B108', 0.36, 240),
      rays('bj2_rays', 607, 821, 18, -90, '#F3C52C', 0.25, PHONE_ON_2),
      // cap height 129 on the reference: Fredoka at 186.7, cream with an ink rim and a hard shadow
      block({ id: 'bj2_head', size: sizeFor(HEAD, 129), color: '#F5EDCF', outline: { color: INK, width: 5 }, shadow: SHADOW_2, lines: [['Sound Sure', 129, 1074, 321], ['Of Yourself', 136, 1065, 487]] }),
      ...star('bj2_star_l', gs, 281.6, 937.2, 174, -19.2, [11.5, 31], 12),
      ...star('bj2_star_r', gs, 930, 937.2, 174, 19, [-10.8, 31], 12),
      ...star('bj2_star_m', gs, 607.4, 821.4, 245, 0, [-1.1, 46.5], 12),
      ...bar('bj2_bar', ga, { x: 125, y: 2075, w: 984, h: 214, lip: 30, radius: 26, outline: 7, face: '#72D20A', edge: '#3E8A12', faceGradient: { color1: '#84DE1E', color2: '#68C805', angle: 180 } }),
      // "Germany" on the reference: ink centred at 616.5, baseline 2200, cap 44
      line({ id: 'bj2_word', name: 'Answer', group: ga, family: HEAD, weight: 700, size: sizeFor(HEAD, 44), t: 'Pacific', cx: 616.5, base: 2200, color: '#185A0A' }),
      tick('bj2_tick_1', ga, 240, 2040, 78, 64, -8),
      tick('bj2_tick_2', ga, 945, 2000, 72, 56, 6),
      tick('bj2_tick_3', ga, 178, 2212, 64, 46, -10),
      tick('bj2_tick_4', ga, 893, 2250, 92, 80, -6),
      ...star('bj2_mini_1', ga, 400, 2322, 33, -8, [0, 6], 4, 'Small star'),
      ...star('bj2_mini_2', ga, 514, 2320, 35, 10, [0, 6], 4, 'Small star'),
    ],
  });
}

// ======================================================= board 3: find the facts
// A phone stands under the headline with the question; the right answer pops out of its list,
// wider than the phone, between ticks. The phone's screen is placed from the reference's: 1069
// wide at (61, 750), so its CSS px is 2.51 board px from (91, 776), and the popped bar covers
// the screen's own second row.
function board3() {
  const gh = group('bj3_head', 'Headline'), gp = group('bj3_phone', 'Phone'), ga = group('bj3_answer', 'Right answer');
  return board({
    id: 'bluffjam_3', name: 'Find the facts', bg: '#030C44', gradient: { color1: '#010C45', color2: '#040D42', angle: 180 },
    elements: [
      glow('bj3_glow_top', -37, -416, 1310, 632, '#012DFF', 0.83, 90),
      glow('bj3_glow', 104, 401, 1104, 1747, '#0927FF', 0.65, 285),
      // the reference is lit a little brighter between the two headline lines
      glow('bj3_glow_mid', 340, 230, 520, 200, '#1E50FF', 0.3, 90),
      quilt('bj3_quilt', '#020848', 0.5, 7, 2),
      // cap heights 151 and 250 on the reference: Fredoka at 218.5 and 361.8
      fitLine({ id: 'bj3_head_1', group: gh, size: sizeFor(HEAD, 151), t: 'Find The', L: 178, R: 1028, base: 304, color: CREAM, boxK: 1.2 }),
      fitLine({ id: 'bj3_head_2', group: gh, size: sizeFor(HEAD, 250), t: 'Facts', L: 171, R: 1041, base: 638, color: CREAM, boxK: 1.05 }),
      device({ id: 'bj3_device', name: 'Phone', x: 61, y: 750, w: 1069, h: phoneH(1069), src: screen('quiz'), frameColor: '#23262C', extra: { notchColor: 'transparent' }, group: gp }),
      ...bar('bj3_bar', ga, { x: -40, y: 1907, w: 1207, h: 132, lip: 8, radius: 20, outline: 6, face: '#72D20A', edge: '#4E9E0C', faceGradient: { color1: '#80DC1A', color2: '#6CCB06', angle: 180 } }),
      line({ id: 'bj3_word', name: 'Answer', group: ga, family: UI, weight: 400, size: sizeFor(UI, 30), t: 'Pacific', cx: 591, base: 1990, color: '#173A08' }),
      tick('bj3_tick_1', ga, 33, 2073, 96, 82, -10),
      tick('bj3_tick_2', ga, 1107, 1957, 84, 70, -6),
      tick('bj3_tick_3', ga, 987, 1853, 68, 46, 4, '#DCE3F2', 5),
      tick('bj3_tick_4', ga, 38, 1810, 60, 44, -12, '#DCE3F2', 5),
    ],
  });
}

// ======================================================= board 4: categories for every fan
// Four category shields round the headline, each with a label bar tucked behind it. A shield is
// a rounded pentagon (a rectangle with a point at the foot) with a thick lower edge, a bright
// rim, an inner face whose left half is lighter, and a white icon with an ink rim and a hard
// shadow. Each was placed by the reference shield's corners: the top-left corner, the turn of
// its top edge, its width and the height of its sides.
const SHIELD = {
  music: { tl: [733, 20], turn: 10.9, w: 460, h: 400, pt: 105, rim: '#86CFEA', inner: '#4DA6DE', light: '#69B9E6', edge: '#3C8FC8', icon: 'icon-note' },
  food: { tl: [26, 503], turn: -15.3, w: 475, h: 406, pt: 104, rim: '#EFE73C', inner: '#CDC107', light: '#DDD31F', edge: '#C2B414', icon: 'icon-burger' },
  space: { tl: [780, 1587], turn: 15.1, w: 440, h: 385, pt: 100, rim: '#8CEB9C', inner: '#5DBF7C', light: '#7ED596', edge: '#4AA463', icon: 'icon-rocket' },
  books: { tl: [25, 2069], turn: -13.4, w: 448, h: 385, pt: 110, rim: '#EA5C6B', inner: '#A3192A', light: '#B83445', edge: '#A3303F', icon: 'icon-book' },
};
function shield(key, g) {
  const s = SHIELD[key], a = (s.turn * Math.PI) / 180, u = [Math.cos(a), Math.sin(a)], v = [-Math.sin(a), Math.cos(a)];
  const at = (x, y) => [s.tl[0] + u[0] * x + v[0] * y, s.tl[1] + u[1] * x + v[1] * y];
  const local = [[0, 0], [s.w, 0], [s.w, s.h], [s.w / 2, s.h + s.pt], [0, s.h]];
  const V = local.map(([x, y]) => at(x, y));
  const id = `bj4_${key}`;
  const layers = puffy({ id, name: 'Shield', g, V, radii: [22, 22, 22, 26, 22], depth: [0, 22], outline: 12, face: s.rim, side: s.edge });
  // the inner face: the pentagon 44 px in from the rim; its left half in the lighter colour
  const m = 44, ip = [[m, m], [s.w - m, m], [s.w - m, s.h - m * 0.6], [s.w / 2, s.h + s.pt - m * 1.15], [m, s.h - m * 0.6]];
  const IV = ip.map(([x, y]) => at(x, y));
  const half = [[m, m], [s.w / 2, m], [s.w / 2, s.h + s.pt - m * 1.15], [m, s.h - m * 0.6]].map(([x, y]) => at(x, y));
  const ib = boundsOf([IV], 4);
  const ivb = { x: ib.x, y: ib.y, w: ib.w, h: ib.h, viewBox: `${ib.x} ${ib.y} ${ib.w} ${ib.h}`, group: g };
  layers.push(vec({ id: `${id}_inner`, name: 'Shield inner', path: roundedLoop(IV, [14, 14, 14, 16, 14]), fill: s.inner, ...ivb }));
  layers.push(vec({ id: `${id}_light`, name: 'Shield inner light', path: roundedLoop(half, [14, 1, 1, 14]), fill: s.light, ...ivb }));
  // the icon in the middle of the inner face, turned with the shield
  const [cx, cy] = at(s.w / 2, (s.h + s.pt) / 2 - 6), d = 290;
  layers.push(vec({ id: `${id}_icon`, name: 'Shield icon', lib: s.icon, x: cx - d / 2, y: cy - d / 2, w: d, h: d, rot: s.turn, fill: '#F4F1EA', stroke: INK, sw: 9, shadow: { x: -8, y: 10, blur: 0, color: INK }, group: g }));
  return layers;
}
// A label bar: an ink outline, a darker lower edge and the face, with its word in white, rimmed
// and dropped like the headlines. [x0, x1] is the face's run (one end hides under its shield).
function labelBar(key, g, x0, x1, y, h, lip, word, cx, base, capH) {
  const id = `bj4_${key}_bar`;
  return [
    rect({ id: `${id}_line`, name: 'Label bar outline', x: x0 - 15, y: y - 15, w: x1 - x0 + 30, h: h + lip + 30, radius: 14, fill: INK, group: g }),
    rect({ id: `${id}_edge`, name: 'Label bar edge', x: x0, y: y + h - 2, w: x1 - x0, h: lip + 2, fill: '#262A4A', group: g }),
    rect({ id: `${id}_face`, name: 'Label bar', x: x0, y, w: x1 - x0, h, fill: '#40416F', group: g }),
    line({ id: `${id}_word`, name: 'Category', group: g, family: UI, weight: 400, size: sizeFor(UI, capH), t: word, cx, base, color: '#F4F1EA', outline: { color: INK, width: 6 }, shadow: { x: 0, y: 9, blur: 0, color: INK } }),
  ];
}
// boards 4 and 5 share one blue
const BLUE = { color1: '#0037E9', color2: '#0026E9', angle: 180 };
function board4() {
  const gt = group('bj4_top', 'Categories, top'), gb = group('bj4_bottom', 'Categories, bottom');
  return board({
    id: 'bluffjam_4', name: 'Categories for every fan', bg: '#0030E9', gradient: BLUE,
    elements: [
      glow('bj4_glow', 30, 702, 1125, 1780, '#0552E9', 0.53, 202),
      glow('bj4_glow_top', 300, -325, 780, 622, '#045CEC', 0.7, 98),
      quilt('bj4_quilt', '#2E6BFF', 0.22, 14, 6),
      ...labelBar('music', gt, 32, 760, 164, 181, 42, 'MUSIC', 355.5, 284, 70),
      ...shield('music', gt),
      ...labelBar('food', gt, 480, 975, 531, 176, 40, 'FOOD', 731, 650, 67),
      ...shield('food', gt),
      // cap height 143.5 on the reference: Fredoka at 207.7, one tracking for the three lines
      block({ id: 'bj4_head', size: sizeFor(HEAD, 143.5), lines: [['Categories', 113, 1079, 1159], ['For', 450, 745, 1346], ['Every Fan', 147, 1035, 1536]] }),
      ...labelBar('space', gb, 104, 830, 1770, 165, 36, 'SPACE', 405.5, 1880, 62),
      ...shield('space', gb),
      ...labelBar('books', gb, 420, 1084, 2128, 171, 37, 'BOOKS', 791.5, 2241, 64),
      ...shield('books', gb),
    ],
  });
}

// ======================================================= board 5: climb the rankings
// The reference's last board shows only the leaderboard's left edge (a phone from the left edge,
// its list header from y 1840, rows 200 px tall below); the rest is ours: the headline set like
// board 4's lines over a big phone with the leaderboard.
function board5() {
  const gp = group('bj5_phone', 'Phone');
  return board({
    id: 'bluffjam_5', name: 'Climb the rankings', bg: '#0030E9', gradient: BLUE,
    elements: [
      // board 4's background; the reference's last board is covered there
      glow('bj5_glow', 30, 702, 1125, 1780, '#0552E9', 0.53, 202),
      glow('bj5_glow_top', 300, -325, 780, 622, '#045CEC', 0.7, 98),
      quilt('bj5_quilt', '#2E6BFF', 0.22, 14, 6),
      block({ id: 'bj5_head', size: sizeFor(HEAD, 143.5), cx: 603, lines: [['Climb The', null, null, 250], ['Rankings', null, null, 438]] }),
      device({ id: 'bj5_device', name: 'Phone', x: 10, y: 560, w: 1186, h: phoneH(1186), src: screen('leaders'), frameColor: '#23262C', extra: { notchColor: 'transparent' }, group: gp }),
    ],
  });
}

// ======================================================= the Mac
// On the Mac's 2560 x 1600 boards the automatic layouts left each board a small stack in the
// middle with wide empty sides, and board 1's card and star shrank to a corner. So every board
// keeps its own Mac composition (Every device's templateLayout): the words in a column on the
// left, centred at WORDS_X, the phones on the right, and boards 1 and 2 still a pair.
// place(k, x, y, left, top) takes the point (x, y) of the iPhone board to (left, top) on the Mac
// board and scales by k. A layer takes its own entry, or else its group's.
const MAC = { w: 2560, h: 1600 };
const WORDS_X = 700;
const place = (k, x, y, left, top) => ({ k, dx: left - x * k, dy: top - y * k });
function macLayout(b, placements) {
  const templateLayout = {};
  for (const el of b.elements) {
    const p = placements[el.id] || placements[el.groupId];
    if (!p) throw new Error(`${b.id}: no place on the Mac for ${el.id}`);
    const k = p.k * (el.scale || 1);
    templateLayout[el.id] = {
      x: r2(el.position.x * p.k + p.dx), y: r2(el.position.y * p.k + p.dy),
      width: r2(el.size.width * k), height: r2(el.size.height * k),
    };
  }
  return { templateLayout };
}
// Board 2's stars, rays and answer bar keep their places on the phone that runs in from board 1:
// all of them, and that phone, take one scale, and the phone sits one Mac board further left, so
// the stars stand on its top edge and the rays' cut-out stays round it, as on the iPhone.
const PAIR = { k: 0.8, dx: 0, dy: -350 };
const PAIR_PHONE = { k: PAIR.k, dx: PAIR.dx + MAC.w - W * PAIR.k, dy: PAIR.dy };
// The quilt at its own size, its middle on the Mac board's middle.
const QUILT_MAC = place(1, 0, H / 2, -(W - QUILT_W) / 2, MAC.h / 2);
// Boards 3 and 5 put their phones at one size and place: 855 wide from y 120, centred at x 1830,
// running off the foot by about the share they do on the iPhone.
const PHONE_MAC = (x, w, y) => place(855 / w, x + w / 2, y, 1830, 120);
const PHONE_3 = PHONE_MAC(61, 1069, 750), PHONE_5 = PHONE_MAC(10, 1186, 560);
// Each headline's ink, centred on the Mac board's height in the words' column.
const HEAD_3 = place(1, 606, 146, WORDS_X, 554);
const MAC_PLACES = {
  bluffjam_1: {
    bj1_glow: place(1.3, 602.5, -30, WORDS_X, -30),
    bj1_head: place(1, 606.5, 92, WORDS_X, 110),
    bj1_card: place(0.85, 635.5, 545, WORDS_X, 600),
    bj1_players: place(0.8, 467.5, 2262, WORDS_X, 1160),
    // the star in its disc between the words and the phone
    bj1_star: place(1, 420, 1325, 1600, 520),
    bj1_phone: PAIR_PHONE,
  },
  bluffjam_2: {
    // the headline on the right, lit from behind; the stars and the bar over the phone on the left
    bj2_glow: place(1.3, 1119, 295, 1725, 560),
    bj2_head: place(1, 600.5, 112, 1725, 621),
    bj2_rays: PAIR, bj2_stars: PAIR, bj2_answer: PAIR,
  },
  bluffjam_3: {
    bj3_glow_top: place(1, 618, -100, WORDS_X, 305),
    bj3_glow_mid: HEAD_3, bj3_head: HEAD_3,
    bj3_glow: PHONE_3, bj3_phone: PHONE_3, bj3_answer: PHONE_3,
    bj3_quilt: QUILT_MAC,
  },
  bluffjam_4: {
    bj4_glow: place(1, 592, 1293, WORDS_X, 800),
    bj4_glow_top: place(1.2, 690, -14, WORDS_X, -14),
    bj4_quilt: QUILT_MAC,
    bj4_head: place(1, 596, 1008, WORDS_X, 515),
    // the four shields in one zig-zag column on the right, as they run down the iPhone board
    bj4_top: place(0.72, 605.5, 6, 1850, 90),
    bj4_bottom: place(0.72, 615, 1573, 1850, 820),
  },
  bluffjam_5: {
    bj5_glow: place(1, 592, 1293, 1830, 800),
    bj5_glow_top: place(1.2, 690, -14, WORDS_X, -14),
    bj5_quilt: QUILT_MAC,
    bj5_head: place(1, 603, 100, WORDS_X, 610),
    bj5_phone: PHONE_5,
  },
};

// Board 4 has no phone, and its headline stands between the two pairs of shields, inside the
// picture they make together. The rebuilt layouts set the headline again as a row in there, and
// the lower shields ran over "Every Fan" on the iPads, the Android phone and the tablets; scaled
// whole, the board keeps its composition on each of them (the quilt and the gradient fill the
// sides).
const SCALED_4 = ['ipad-pro-13', 'ipad-11', 'android', 'tablet-7', 'tablet-10'];

// ======================================================= the iPads
// Two more boards keep layouts of their own on the iPads (checked 2026-12-21):
// - Board 3's right answer is as wide as the board, so Every device stretched its bar across the
//   board on its own: on the iPads it ran on past the phone nearly to the right edge, and its tick
//   stood in the middle of it. The board is scaled whole there (the quilt fills the sides), with
//   the bar still coming in from the left edge as on the iPhone: only the bar and its two left
//   ticks get a box, and every other layer follows the scaled board.
// - Board 1's revealed answer card came out a third of the iPad's width. There the headline and
//   the card are set at scale k, centred as one, as far from the top as on the iPhone at the new
//   height; the star and the player count keep to the left edge as on the iPhone; the phone stays
//   where Every device keeps it, against the right edge at the new height, so it still runs on
//   into board 2 under the stars.
// tallLayout(b, placements) gives each layer with an entry (its own, or else its group's) its box;
// a layer without one follows the board scaled by one factor and centred.
const fixed = (x, y, w, h) => ({ box: { x: r2(x), y: r2(y), width: r2(w), height: r2(h) } });
function tallLayout(b, placements) {
  const templateLayout = {};
  for (const el of b.elements) {
    const p = placements[el.id] || placements[el.groupId];
    if (!p) continue;
    const k = p.k * (el.scale || 1);
    templateLayout[el.id] = p.box || {
      x: r2(el.position.x * p.k + p.dx), y: r2(el.position.y * p.k + p.dy),
      width: r2(el.size.width * k), height: r2(el.size.height * k),
    };
  }
  return { templateLayout };
}
function board1Tall(b, W2, H2, k) {
  const u = H2 / H, top = 93 * u;
  const head = place(k, 603, 93, W2 / 2, top);
  const cardFoot = top + (1028 - 93) * k;
  return tallLayout(b, {
    bj1_glow: head, bj1_head: head, bj1_card: head,
    // the star's disc as far under the card's name tag as on the iPhone, its left 120 px in
    bj1_star: place(k, 120, 1325, 120 * u, cardFoot + (1325 - 1028) * u),
    // the pill's foot 57 px above the board's, its left 105 px in (at the iPhone's height)
    bj1_players: place(k, 105, 2565, 105 * u, H2 - 57 * u),
    bj1_phone: place(u, W, 0, W2, 0),
  });
}
function board3Tall(b, W2, H2) {
  // the scaled board: one factor s, centred
  const s = Math.min(W2 / W, H2 / H), ox = (W2 - W * s) / 2, oy = (H2 - H * s) / 2;
  const P = {};
  for (const el of b.elements) {
    // the bar from past the left edge as on the iPhone to where the scaled board ends it
    if (/^bj3_bar_/.test(el.id)) P[el.id] = fixed(el.position.x * s, oy + el.position.y * s, el.size.width * s + ox, el.size.height * s);
  }
  // the ticks at the bar's left end stay by the left edge
  P.bj3_tick_1 = P.bj3_tick_4 = place(s, 0, 0, 0, oy);
  return tallLayout(b, P);
}
// [format, width, height, board 1's headline and card scale]
const IPADS = [['ipad-pro-13', 2064, 2752, 1.12], ['ipad-11', 1668, 2420, 1]];

function build() {
  const boards = [board1(), board2(), board3(), board4(), board5()];
  for (const b of boards) b.deviceSets = { mac: macLayout(b, MAC_PLACES[b.id]) };
  for (const f of SCALED_4) boards[3].deviceSets[f] = { layout: 'scaled' };
  for (const [f, w, h, k] of IPADS) {
    boards[0].deviceSets[f] = board1Tall(boards[0], w, h, k);
    boards[2].deviceSets[f] = board3Tall(boards[2], w, h);
  }
  return boards;
}

build();
await measureWanted();
fits.length = 0;
const projectData = build();
for (const [id, ls, rows] of fits) console.log(id.padEnd(12), 'tracking', String(ls).padEnd(7), rows.join(' | '));

writeTemplate('bluffjam-trivia', {
  id: 'template_bluffjam_trivia',
  name: 'Bluffjam Trivia',
  description: 'App Store & Play Store screenshots for a trivia, quiz, bluffing or party game. Saturated game show boards in blue and yellow with chunky Fredoka headlines on a hard drop shadow, puffy 3D stars, answer bars with a thick lower edge and tick marks. Five boards: a 3D phone tipped far back under a revealed answer bar and a big star, its corner running on into the next board, with a player count between laurels; three stars over that corner on a yellow burst with the green right answer; a phone with the question and its right answer popping out of the list; four category shields round a three line headline; and the leaderboard. The backgrounds (a gradient on each board with soft glows, rays or a diamond quilt), the stars, bars, ticks, tab, avatar, pill, laurels, shields, label bars and every word are shapes and text, so their colours and words change in the editor. The category icons are shapes from the Elements palette. The screens in the phones are pictures: swap them for your own. The player count is a sample, marked in its layer name. On a Mac the words stand left of the phones, and the first phone still runs on into the second board under the stars.',
  previewImage: '/data/projects/previews/bluffjam-trivia.jpg',
  timestamp: '2026-12-20T00:00:00.000Z',
  projectData,
});
