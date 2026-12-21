// Hmmwise Tutor: 5 boards. node hmmwise.mjs
// An AI tutor for kids that nudges instead of handing out answers, on bright blue boards with
// chunky rounded type. Board 1 sets a laurel badge and a two-weight headline with a yellow
// scribble over a photo of two children doing homework, the boy's shoulder running on into
// board 2; board 2 is light, with a phone drawn as an outline holding the tutor's chat, its
// answer popping out as a big blue bubble, a dark "9" disc and a glossy brain with a typing
// bubble; board 3 stacks four glossy subject bars (one tilted) under a lesson count, with a
// potion flask on the last; board 4 scatters three wavy badges round a headline, the yellow one
// running on into board 5; board 5 shows a smiling boy under a headline and an App Store card.
// Every place is matched to a reference set measured off a
// photo (ink ends, baselines, cap heights, outlines), with our own words, photos and art.
import { createRequire } from 'module';
import { text, rect, circle, vec, image, device, phoneH, board, group, spin, writeTemplate } from './lib.mjs';
const require = createRequire(import.meta.url);
const { fromRoot } = require('../paths.js');
const { chromium } = fromRoot('playwright');

const W = 1206, H = 2622;
const WHITE = '#FFFFFF', INK = '#17181C';
const ROUND = 'Nunito', SANS = 'Inter Tight';
// The app's blue, as its chat screen draws it (screens/hmmwise.js)
const BLUE = '#2F5BE0';
const YELLOW = '#F2B51C';
const screen = (n) => `/data/projects/hmmwise-tutor-screen-${n}.jpg`;
const lib = (g, f) => `/elements/images/${g}/${f}.png`;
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
  return { adv: w, inkL: 0, inkR: w, asc: size * 0.95, desc: size * 0.25 };
};
async function measureWanted() {
  const css = 'https://fonts.googleapis.com/css2?family=Nunito:wght@700;800;900&family=Inter+Tight:wght@500;600;700;800;900&display=block';
  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.setContent(`<link rel="stylesheet" href="${css}">`, { waitUntil: 'networkidle' });
  const res = await page.evaluate(async (items) => {
    const faces = new Set(items.map(([fam, w]) => `${w} 100px "${fam}"`));
    for (const f of faces) {
      await document.fonts.load(f, 'Ag');
      if (!document.fonts.check(f, 'Ag')) throw new Error('font did not load: ' + f);
    }
    // The advance comes from a span in the DOM, which applies the kerning between a space and
    // the next letter that canvas measureText leaves out; the canvas gives the ink's overhang
    // past the first and last letters.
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
      return { adv, inkL: -m.actualBoundingBoxLeft, inkR: adv - (m.width - m.actualBoundingBoxRight), asc: m.fontBoundingBoxAscent, desc: m.fontBoundingBoxDescent };
    });
  }, [...wanted.values()]);
  await browser.close();
  [...wanted.keys()].forEach((k, i) => cache.set(k, res[i]));
}
// Cap heights per em, read once from the fonts in Chromium (the ascender of h is the same).
const CAP = { [ROUND]: 0.714, [SANS]: 0.728 };
const sizeFor = (family, capH) => r2(capH / CAP[family]);

// One line of text whose ink is centred on cx (or starts at left), its baseline at base. ls is
// tracking in em. A text box centres its line: the baseline sits (ascent - descent) / 2 below the
// box's middle, and the advance sits in the middle of the box's width.
function line(o) {
  const { family = ROUND, weight = 900, size, t, ls = 0 } = o;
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
    outline: o.outline, shadow: o.shadow, rot: o.rot,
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
// reference's (kept within limits), centred where the reference's ink is.
const fits = [];
function fitLine(o) {
  const { family = ROUND, weight = 900, size, t, L, R, track = [-0.04, 0.09] } = o;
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
function block(o) {
  const { id, name = 'Headline', group: g, family = ROUND, weight = 900, size, lines, color = WHITE, track = [-0.04, 0.09] } = o;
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
  const known = geo.filter((q) => q.want != null);
  const cx = o.cx ?? known.reduce((s, q) => s + q.want, 0) / known.length;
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
    x: cx - w / 2, y: mid - h / 2, w, h, ls: ls ? r2(sp * 0.3) : undefined, group: g, shadow: o.shadow, rot: o.rot, opacity: o.opacity,
  });
}

// ---------------------------------------------------------------- drawn shapes
const f1 = (n) => Math.round(n * 10) / 10;
// A closed path through points, as an SVG path in a box's own coordinates.
const polyPath = (pts) => 'M' + pts.map(([x, y]) => `${f1(x)} ${f1(y)}`).join('L') + 'Z';

// A wavy badge: an ellipse whose radius swells and dips n times round it (1 + amp cos n(t - t0)),
// as one path in board coordinates. inset scales it toward its middle, for the thin inner line.
function wavyPoints(cx, cy, rx, ry, n, amp, t0 = 0, inset = 1) {
  const pts = [];
  for (let i = 0; i < 360; i++) {
    const t = (i / 360) * Math.PI * 2;
    const k = inset * (1 + amp * Math.cos(n * (t - t0)));
    pts.push([cx + rx * k * Math.cos(t), cy + ry * k * Math.sin(t)]);
  }
  return pts;
}
// The badge as two layers in a box round its outline: the filled shape and a thin line inside it
// (a stroke-only path, so its width stays the same at any size).
function wavy(o) {
  const { id, name, g, cx, cy, rx, ry, n, amp, t0 = 0, fill, opacity, line: ln, rot = 0, span } = o;
  const m = 1 + amp;
  const box = { x: cx - rx * m, y: cy - ry * m, w: 2 * rx * m, h: 2 * ry * m };
  const local = (pts) => polyPath(pts.map(([x, y]) => [x - box.x, y - box.y]));
  const vb = `0 0 ${f1(box.w)} ${f1(box.h)}`;
  const at = { ...box, viewBox: vb, group: g, rot, span };
  return [
    vec({ id, name, path: local(wavyPoints(cx, cy, rx, ry, n, amp, t0)), fill, opacity, ...at }),
    ln && vec({ id: `${id}_line`, name: `${name} inner line`, path: local(wavyPoints(cx, cy, rx, ry, n, amp, t0, ln.inset)), fill: ln.color, strokeOnly: true, sw: ln.width, opacity: ln.opacity, ...at }),
  ];
}

// A leaf: an ellipse rx wide and ry long, its long axis turned deg from upright (clockwise),
// as a closed path of 40 points.
function leafPts(cx, cy, rx, ry, deg) {
  const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  return Array.from({ length: 40 }, (_, i) => {
    const t = (i / 40) * Math.PI * 2, x = rx * Math.cos(t), y = ry * Math.sin(t);
    return [cx + x * c - y * s, cy + x * s + y * c];
  });
}
// The laurel of the reference's counts: three plump leaves with no stem, read off board 3's left
// laurel in a 150 x 280 box. mirror draws the right one.
const LEAVES = [[96, 61, 30, 59, -16], [47, 135, 28, 59, -47], [95, 228, 30, 62, -50]];
function laurel(id, g, x, y, w, h, mirror, fill = WHITE, opacity = 0.32) {
  const path = LEAVES.map(([cx, cy, rx, ry, deg]) => {
    const pts = leafPts(cx, cy, rx, ry, deg);
    return polyPath(mirror ? pts.map(([px, py]) => [150 - px, py]) : pts);
  }).join('');
  return vec({ id, name: 'Laurel', path, viewBox: '0 0 150 280', x, y, w, h, fill, opacity, group: g });
}

// The yellow scribble under a headline: a stroke rising to the right, a sharp turn back down to
// the left and a second stroke on to the right (a z), drawn round, in a 680 x 100 box (board 1's
// measured centre line, less the box's corner at 196, 904).
const SCRIBBLE = 'M12 58Q160 36 300 22Q360 16 396 14Q418 14 410 30L374 76Q366 86 384 84Q520 64 668 42';
const scribble = (id, g, x, y, w, h, sw = 24) =>
  vec({ id, name: 'Scribble', path: SCRIBBLE, viewBox: '0 0 680 100', x, y, w, h, fill: YELLOW, strokeOnly: true, sw, group: g });

// Faint line icons for the backgrounds, as stroke-only paths on a 100 grid.
const ICONS = {
  plus: 'M50 14V86M14 50H86',
  cross: 'M20 20L80 80M80 20L20 80',
  root: 'M4 56L16 50L30 88L50 10H98M62 40L92 80M92 40L62 80',
  star: 'M50 8L61 38L94 39L68 59L77 91L50 72L23 91L32 59L6 39L39 38Z',
  hex: 'M50 6L88 28V72L50 94L12 72V28Z',
  cap: 'M4 38L50 18L96 38L50 58Z M24 48V70Q50 86 76 70V48 M90 41V66',
  phone: 'M30 6H70Q80 6 80 16V84Q80 94 70 94H30Q20 94 20 84V16Q20 6 30 6Z M42 14H58',
  // an atom: three orbits round a nucleus
  atom: 'M50 50m-8 0a8 8 0 1 0 16 0a8 8 0 1 0 -16 0 M50 50m-44 0a44 17 0 1 0 88 0a44 17 0 1 0 -88 0 M50 50m-22 -38a44 17 60 1 0 44 76a44 17 60 1 0 -44 -76 M50 50m22 -38a44 17 -60 1 0 -44 76a44 17 -60 1 0 44 -76',
  calc: 'M24 6H76Q86 6 86 16V84Q86 94 76 94H24Q14 94 14 84V16Q14 6 24 6Z M26 18H74V36H26Z M30 52h4M48 52h4M66 52h4M30 66h4M48 66h4M66 66h4M30 80h4M48 80h4M66 80h4',
};
const faint = (id, icon, x, y, w, h, rot = 0, color = WHITE, opacity = 0.1, sw = 10) =>
  vec({ id, name: 'Background icon', path: ICONS[icon], viewBox: '0 0 100 100', x, y, w, h, rot, fill: color, strokeOnly: true, sw, opacity });

// A pill with a yellow face in a circle and a line of words, as in the reference's "try it" pills.
function pill(id, g, { x, y, w, h, face, t, size, base, L }) {
  const [fx, fy, fr] = face;
  return [
    rect({ id: `${id}_pill`, name: 'Pill', x, y, w, h, radius: h / 2, fill: WHITE, shadow: { x: 0, y: 6, blur: 18, color: 'rgba(20,30,60,0.12)' }, group: g }),
    circle({ id: `${id}_face`, name: 'Face', x: fx - fr, y: fy - fr, w: 2 * fr, h: 2 * fr, fill: '#F6C33D', group: g }),
    vec({ id: `${id}_smile`, name: 'Face smile', lib: 'decor-smiley', x: fx - fr * 0.55, y: fy - fr * 0.45, w: fr * 1.1, h: fr * 0.9, fill: '#6B3E08', strokeOnly: true, sw: Math.max(2, fr * 0.13), group: g }),
    line({ id: `${id}_text`, name: 'Pill text', family: SANS, weight: 500, size, t, left: L, base, color: '#2A2D33', group: g }),
  ];
}

// A glossy subject bar: the bar in its colour with a lighter top (a two-stop gradient), a thin
// light rim, a soft shine along the top, a faint symbol and its name with a soft shadow. glass
// draws the frosted one, white over the board.
function subjectBar(key, g, o) {
  const { x, y, w, h, top, bottom, glass, label, size, L, R, base, symbol } = o;
  // Nunito Black at sizes that need little tracking: the reference's names are heavy and close set
  const radius = 62;
  const els = [
    glass
      ? rect({ id: `${key}_bar`, name: `${label} bar`, x, y, w, h, radius, fill: WHITE, fillOpacity: 0.16, stroke: 'rgba(255,255,255,0.3)', sw: 5, group: g })
      : rect({ id: `${key}_bar`, name: `${label} bar`, x, y, w, h, radius, fill: top, gradient: { color1: top, color2: bottom, angle: 180 }, stroke: 'rgba(255,255,255,0.32)', sw: 6, shadow: { x: 0, y: 10, blur: 24, color: 'rgba(8,20,80,0.3)' }, group: g }),
    rect({ id: `${key}_shine`, name: `${label} shine`, x: x + 34, y: y + 16, w: w - 68, h: h * 0.3, radius: 40, fill: WHITE, opacity: glass ? 0.07 : 0.14, blur: 8, group: g }),
  ];
  if (symbol) els.push(vec({ id: `${key}_symbol`, name: `${label} symbol`, path: ICONS[symbol.icon], viewBox: '0 0 100 100', x: symbol.x, y: symbol.y, w: symbol.w, h: symbol.h, fill: symbol.color, strokeOnly: true, sw: symbol.sw, opacity: symbol.opacity, group: g }));
  els.push(fitLine({ id: `${key}_label`, name: label, weight: 900, size, t: label, L, R, base, group: g, track: [-0.04, 0.03], shadow: { x: 0, y: 5, blur: 10, color: 'rgba(10,20,60,0.3)' } }));
  return els;
}

// ======================================================= boards
// Board 1: the laurel badge, the headline and its scribble over the children doing homework.
// The photo is the library's mirrored homework picture, fitted to the reference's faces and head
// tops at 0.51 board px per source px; its last 75 px run on into board 2, behind that board's
// layers, as the reference's boy's shoulder does. The picture also holds the girl's whole back,
// off the board's left edge here (x -727.6), so where Every device keeps the photo against the
// right edge of a wider board her hair ends in its own outline instead of a straight cut.
function board1() {
  const gb = group('hw1_badge', 'Badge'), gh = group('hw1_head', 'Headline');
  return board({
    id: 'hmmwise_1', name: 'Grow by thinking', bg: '#1B46C1', gradient: { color1: '#1C48C3', color2: '#1742C2', angle: 180 },
    elements: [
      laurel('hw1_laurel_l', gb, 283, 108, 70, 136, false, WHITE, 0.4),
      laurel('hw1_laurel_r', gb, 825, 108, 70, 136, true, WHITE, 0.4),
      block({ id: 'hw1_badge_text', name: 'Badge', group: gb, family: SANS, weight: 700, size: 66, lines: [['A Patient AI', 425, 756, 172], ['Study Buddy', 391, 790, 237]] }),
      fitLine({ id: 'hw1_kicker', name: 'Kicker', family: SANS, weight: 500, size: 64, t: 'Help your kids', L: 356, R: 827, base: 450, group: gh, track: [-0.04, 0.14] }),
      fitLine({ id: 'hw1_head_1', name: 'Headline', family: SANS, weight: 600, size: 210, t: 'Grow by', L: 167, R: 1014, base: 657, group: gh }),
      fitLine({ id: 'hw1_head_2', name: 'Headline', family: SANS, weight: 900, size: 212, t: 'thinking', L: 123, R: 1046, base: 878, group: gh }),
      scribble('hw1_scribble', gh, 196, 904, 680, 100),
      // 1974 x 1600 px shown 1628 tall: 2008.6 wide, its right edge at 1281 as before
      image({ id: 'hw1_photo', name: 'Kids doing homework', src: lib('education', 'education-as389030656'), x: 1281 - 1628 * 1974 / 1600, y: 998, w: 1628 * 1974 / 1600, h: 1628, span: true, spanBehind: true }),
    ],
  });
}

// Board 2: the chat on a phone drawn as a grey outline, its answer bubble popped out bigger, the
// "9" disc and the brain with a typing bubble. The phone's ring is centred where the reference's
// is (x 87 and 1108, y 826). The outline frame insets its screen: measured on the export, a CSS px
// of the screen is 2.358 board px from (122.6, 857.5) (screens/hmmwise.js places its parts so).
const PHONE2 = { x: 80, y: 819, w: 1034 };
// The answer in three lines that end where the reference's do (862, 825 and 545 px), the same
// words as the screen's bubble. Inter Tight is narrower than the reference's sans, so it is set a
// little bigger with a little tracking (0.029 em) rather than at the reference's glyph size.
const ANSWER = 'That\'s it! 9 sheep are left. "All but 9" means\nevery sheep except 9 ran off. So the 9 that\nstayed put are still there.';
function board2() {
  const gp = group('hw2_pill', 'Pill'), gh = group('hw2_head', 'Headline'), gph = group('hw2_phone', 'Phone');
  const ga = group('hw2_answer', 'Answer'), g9 = group('hw2_nine', 'Answer number');
  return board({
    id: 'hmmwise_2', name: 'Solve it slowly', bg: '#F2F4F3',
    elements: [
      // faint curves at the top corners, as on the reference
      vec({ id: 'hw2_curve_l', name: 'Background curve', path: 'M-10 150Q80 40 230 30', viewBox: '0 0 240 160', x: 0, y: 20, w: 240, h: 160, fill: WHITE, strokeOnly: true, sw: 14, opacity: 0.7 }),
      vec({ id: 'hw2_curve_r', name: 'Background curve', path: 'M10 20Q120 60 230 190', viewBox: '0 0 240 200', x: 966, y: 40, w: 240, h: 200, fill: WHITE, strokeOnly: true, sw: 14, opacity: 0.7 }),
      pill('hw2', gp, { x: 418, y: 143, w: 367, h: 86, face: [460, 183, 37], t: 'You think first!', size: 38, base: 196, L: 519 }),
      block({ id: 'hw2_head_text', name: 'Headline', group: gh, family: SANS, weight: 700, size: 124, color: INK, lines: [['Solve it slowly', 181, 1020, 446], ['a step at a time', 170, 1033, 576]] }),
      vec({ id: 'hw2_arc', name: 'Underline', path: 'M14 46Q250 -4 486 46', viewBox: '0 0 500 60', x: 350, y: 644, w: 500, h: 60, fill: BLUE, strokeOnly: true, sw: 26, group: gh }),
      device({ id: 'hw2_device', name: 'Phone', ...PHONE2, h: phoneH(PHONE2.w), src: screen('chat'), frameColor: '#C9CECC', extra: { frameStyle: 'outline', notchColor: 'transparent' }, group: gph }),
      image({ id: 'hw2_brain', name: 'Brain', src: lib('objects', 'object-brain-glossy'), x: 359, y: 2128, w: 861, h: 718, rot: -18, group: gph }),
      rect({ id: 'hw2_typing', name: 'Typing bubble', x: 652, y: 2172, w: 416, h: 188, radius: 94, fill: WHITE, shadow: { x: 0, y: 10, blur: 30, color: 'rgba(60,20,30,0.18)' }, group: gph }),
      ...[754, 866, 978].map((cx, i) => circle({ id: `hw2_dot_${i + 1}`, name: 'Typing dot', x: cx - 32, y: 2238, w: 64, h: 64, fill: '#3B3E45', group: gph })),
      circle({ id: 'hw2_tail', name: 'Typing bubble tail', x: 964, y: 2392, w: 64, h: 64, fill: WHITE, group: gph }),
      rect({ id: 'hw2_answer_bubble', name: 'Answer bubble', x: 24, y: 1778, w: 950, h: 288, radius: 46, fill: BLUE, shadow: { x: 0, y: 18, blur: 44, color: 'rgba(25,45,140,0.28)' }, group: ga }),
      text({ id: 'hw2_answer_text', name: 'Answer (sample)', content: ANSWER, font: SANS, weight: 600, size: 37, lh: 1.351, ls: 0.32, color: WHITE, x: 97, y: 1846, w: 860, group: ga }),
      // a soft shadow, a dark grey rim and a black middle with a blurred edge, so the rim reads as
      // the reference's soft bevel
      circle({ id: 'hw2_nine_glow', name: 'Number shadow', x: 826, y: 1496, w: 370, h: 370, fill: '#0E0F12', opacity: 0.32, blur: 30, group: g9 }),
      circle({ id: 'hw2_nine_disc', name: 'Number disc', x: 849, y: 1505, w: 324, h: 324, fill: '#33353B', group: g9 }),
      circle({ id: 'hw2_nine_core', name: 'Number disc middle', x: 869, y: 1525, w: 284, h: 284, fill: '#0F1013', blur: 7, group: g9 }),
      line({ id: 'hw2_nine', name: 'Answer number (sample)', family: ROUND, weight: 900, size: 259, t: '9', cx: 1022, base: 1755, group: g9 }),
    ],
  });
}

// Board 3: the lesson count between laurels, four glossy subject bars (the second tilted 3.4
// degrees) with the potion flask on the last, and a closing line over a scribble.
function board3() {
  const gc = group('hw3_count', 'Lesson count'), gs = group('hw3_subjects', 'Subjects'), gw = group('hw3_words', 'Closing line');
  const math = subjectBar('hw3_math', gs, { x: 51, y: 843, w: 1104, h: 338, top: '#E04A3C', bottom: '#BD2A20', label: 'Mathematics', size: 134, L: 187, R: 1021, base: 1059, symbol: { icon: 'root', x: 700, y: 870, w: 330, h: 290, color: '#7A1410', sw: 16, opacity: 0.3 } });
  spin(math, 603, 1012, 3.4);
  return board({
    id: 'hmmwise_3', name: 'Millions of lessons', bg: '#1A49CD', gradient: { color1: '#1C4DD0', color2: '#1543CA', angle: 180 },
    elements: [
      faint('hw3_icon_cross', 'cross', 905, 290, 250, 225, 0, WHITE, 0.1, 12),
      faint('hw3_icon_star', 'star', 1080, 1640, 260, 260, 12, WHITE, 0.1, 12),
      faint('hw3_icon_hex', 'hex', -40, 2380, 330, 330, 20, WHITE, 0.08, 12),
      laurel('hw3_laurel_l', gc, 160, 125, 150, 280, false),
      laurel('hw3_laurel_r', gc, 902, 125, 150, 280, true),
      fitLine({ id: 'hw3_count_num', name: 'Lesson count (sample)', weight: 900, size: 223, t: '2m+', L: 376, R: 826, base: 284, group: gc }),
      fitLine({ id: 'hw3_count_label', name: 'Lesson count label', weight: 800, size: 87, t: 'Lessons', L: 438, R: 771, base: 367, group: gc }),
      subjectBar('hw3_bio', gs, { x: 89, y: 513, w: 1032, h: 322, glass: true, label: 'Biology', size: 125, L: 389, R: 821, base: 717 }),
      math,
      subjectBar('hw3_eng', gs, { x: 84, y: 1190, w: 1037, h: 323, top: '#5DBB59', bottom: '#3E9A3F', label: 'English', size: 131, L: 375, R: 832, base: 1395 }),
      subjectBar('hw3_chem', gs, { x: 121, y: 1537, w: 976, h: 330, top: '#E2922F', bottom: '#C8721B', label: 'Chemistry', size: 110, L: 430, R: 980, base: 1736, symbol: { icon: 'atom', x: 820, y: 1560, w: 260, h: 260, color: '#8A4206', sw: 12, opacity: 0.2 } }),
      image({ id: 'hw3_flask', name: 'Potion flask', src: lib('objects', 'object-potion-flask'), x: 105, y: 1456, w: 323, h: 428, group: gs }),
      block({ id: 'hw3_words_text', name: 'Closing line', group: gw, weight: 800, size: 87, lines: [['Covers millions of', 235, 989, 2057], ['lessons and', 372, 852, 2151]] }),
      fitLine({ id: 'hw3_words_big', name: 'Closing word', weight: 900, size: 265, t: 'topics', L: 237, R: 982, base: 2360, group: gw }),
      scribble('hw3_scribble', gw, 240, 2370, 670, 100),
    ],
  });
}

// Board 4: a three-line headline and three wavy badges: a frosted one, a yellow one that runs on
// into board 5, and a big red one cut by the left and bottom edges, with a pill and a count
// between laurels.
function board4() {
  const gt = group('hw4_track', 'Badge: schoolwork'), gm = group('hw4_measure', 'Badge: progress'), gz = group('hw4_brain', 'Badge: brain workouts');
  const gp = group('hw4_pill', 'Pill'), gc = group('hw4_count', 'Lesson count');
  // The badges' outlines are fitted to the reference's by least squares on the radius along a ray
  // every degree, cast from outside in so the words inside don't stop it (rays the board's edges cut
  // are left out). Ten bumps fit all three (rms 3 to 13 px; 9, 11 and 12 bumps gave 15 to 23 px).
  // The yellow and red ones are circles, so they need no turn: t0 alone sets their bumps. Their thin
  // lines sit at 0.875 of the outline; the frosted one's at 0.915.
  const track = wavy({ id: 'hw4_track_shape', name: 'Badge', g: gt, cx: 352, cy: 916.5, rx: 306, ry: 189.4, n: 10, amp: 0.06, t0: 0.622, fill: WHITE, opacity: 0.3, line: { inset: 0.915, color: WHITE, width: 4, opacity: 0.55 } });
  spin(track, 352, 916.5, -8);
  const measure = wavy({ id: 'hw4_measure_shape', name: 'Badge', g: gm, cx: 858.3, cy: 1359, rx: 379.3, ry: 379.3, n: 10, amp: 0.055, t0: 0.47, fill: YELLOW, line: { inset: 0.875, color: WHITE, width: 4, opacity: 0.6 }, span: true });
  const brain = wavy({ id: 'hw4_brain_shape', name: 'Badge', g: gz, cx: 470.4, cy: 2255.1, rx: 505.9, ry: 505.9, n: 10, amp: 0.052, t0: 0.47, fill: '#DF2A14', line: { inset: 0.875, color: WHITE, width: 4, opacity: 0.45 } });
  const words = [
    block({ id: 'hw4_track_text', name: 'Badge', group: gt, weight: 900, size: 76, track: [-0.04, 0.05], rot: -8, lines: [['Track', 352 - 97, 352 + 97, 890], ['Schoolwork', 352 - 230, 352 + 230, 968]] }),
    block({ id: 'hw4_measure_text', name: 'Badge', group: gm, weight: 900, size: 106, track: [-0.04, 0.05], rot: -10, lines: [['Measure', 854.5 - 210, 854.5 + 210, 1340], ['Progress', 854.5 - 245, 854.5 + 245, 1458]] }),
    fitLine({ id: 'hw4_brain_1', name: 'Badge', weight: 900, size: 222, t: 'Brain', L: 455 - 281, R: 455 + 281, base: 2225, rot: -10, group: gz, track: [-0.04, 0.05] }),
    fitLine({ id: 'hw4_brain_2', name: 'Badge', weight: 900, size: 156, t: 'Workouts', L: 487 - 382, R: 487 + 382, base: 2383, rot: -10, group: gz, track: [-0.04, 0.05] }),
  ];
  return board({
    id: 'hmmwise_4', name: 'A study pal', bg: '#204CD7', gradient: { color1: '#234ED8', color2: '#1946D4', angle: 180 },
    elements: [
      faint('hw4_icon_plus', 'plus', -30, -10, 220, 220, 0, WHITE, 0.08, 14),
      faint('hw4_icon_cap', 'cap', 905, 560, 340, 360, -14, WHITE, 0.1, 11),
      faint('hw4_icon_phone', 'phone', 1060, 2080, 240, 420, 10, WHITE, 0.1, 10),
      block({ id: 'hw4_head', name: 'Headline', weight: 900, size: 151, lines: [['A study pal', 181, 1027, 249], ['that gets', 306, 893, 401], ['you thinking', 171, 1030, 556]] }),
      track, words[0], measure, words[1],
      pill('hw4', gp, { x: 145, y: 1423, w: 275, h: 98, face: [192, 1472, 31], t: 'Give it a go!', size: 31, base: 1486, L: 238 }),
      laurel('hw4_laurel_l', gc, 37, 1525, 75, 150, false),
      laurel('hw4_laurel_r', gc, 450, 1525, 75, 150, true),
      fitLine({ id: 'hw4_count_num', name: 'Lesson count (sample)', weight: 900, size: 150, t: '2m+', L: 127, R: 427, base: 1650, group: gc }),
      brain, words[2], words[3],
    ],
  });
}

// Board 5: the headline, the boy with his backpack and an App Store card. The boy is fitted by his
// eyes and chin to the reference's boy. He stays on his own board: the reference's boy shows a
// sliver of jacket on board 4, but this photo's arm and hand would run some 250 px onto it.
function board5() {
  const gh = group('hw5_head', 'Headline'), gc = group('hw5_card', 'App card');
  return board({
    id: 'hmmwise_5', name: 'Make the school year shine', bg: '#F6F6F3',
    elements: [
      faint('hw5_icon_atom', 'atom', -60, -70, 560, 480, 0, '#DCDCD8', 1, 26),
      faint('hw5_icon_calc', 'calc', -50, 720, 330, 590, -12, '#DCDCD8', 1, 20),
      block({ id: 'hw5_head_text', name: 'Headline', group: gh, family: SANS, weight: 500, size: 95, color: INK, cx: 603, lines: [['Make the', 422, null, 265], ['school year', 353, null, 355]] }),
      fitLine({ id: 'hw5_head_big', name: 'Headline', family: SANS, weight: 800, size: 245, t: 'Shine', L: 299, R: 907, base: 610, color: BLUE, group: gh }),
      image({ id: 'hw5_photo', name: 'Smiling boy with backpack', src: lib('education', 'education-as413999806'), x: -283, y: 707, w: 1422, h: 1944 }),
      rect({ id: 'hw5_card', name: 'App card', x: 120, y: 2236, w: 966, h: 268, radius: 52, fill: WHITE, shadow: { x: 0, y: 14, blur: 40, color: 'rgba(30,40,70,0.18)' }, group: gc }),
      rect({ id: 'hw5_icon', name: 'App icon', x: 150, y: 2270, w: 200, h: 200, radius: 48, fill: BLUE, gradient: { color1: '#4A78F2', color2: '#244FD6', angle: 180 }, group: gc }),
      rect({ id: 'hw5_icon_bubble', name: 'App icon bubble', x: 186, y: 2328, w: 128, h: 74, radius: 37, fill: WHITE, group: gc }),
      ...[214, 250, 286].map((cx, i) => circle({ id: `hw5_icon_dot_${i + 1}`, name: 'App icon dot', x: cx - 11, y: 2354, w: 22, h: 22, fill: BLUE, group: gc })),
      circle({ id: 'hw5_icon_tail', name: 'App icon bubble tail', x: 276, y: 2410, w: 26, h: 26, fill: WHITE, group: gc }),
      text({ id: 'hw5_app_name', name: 'App name', content: 'Hmmwise', font: SANS, weight: 700, size: 46, lh: 1.2, color: INK, x: 372, y: 2318, w: 380, group: gc }),
      text({ id: 'hw5_app_kind', name: 'App category', content: 'Education', font: SANS, weight: 500, size: 28, lh: 1.2, color: '#8A8E96', x: 372, y: 2385, w: 380, group: gc }),
      rect({ id: 'hw5_get', name: 'Get button', x: 770, y: 2320, w: 276, h: 100, radius: 50, fill: BLUE, group: gc }),
      line({ id: 'hw5_get_text', name: 'Get button', family: SANS, weight: 700, size: 44, t: 'Get', cx: 908, base: 2386, group: gc }),
    ],
  });
}

// ---------------------------------------------------------------- other sizes
// Every device lays boards 2 and 3 out well by itself on every size. Three boards keep layouts of
// their own:
// - On the Mac's 2560 x 1600 boards, board 1 came out as small words at the top with a small
//   piece of the photo in a corner, board 4 as a small stack in the middle, and board 5 as the
//   boy's shirt filling the board. Those three keep a Mac composition (Every device's
//   templateLayout): the words in a column on the left, centred at WORDS_X, and the picture or
//   the badges on the right.
// - Board 5's boy hangs off the left edge, so only 80% of his box is on the board, and Every device
//   takes a main picture only at 90% or more. Read as decoration, he grew over the headline on the
//   iPads and tablets. The library picture is the whole boy, so scaled whole (the board's colour
//   fills the sides) he simply shows more of his arm on wider boards.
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
    templateLayout[el.id] = {
      x: r2(el.position.x * p.k + p.dx), y: r2(el.position.y * p.k + p.dy),
      width: r2(el.size.width * p.k), height: r2(el.size.height * p.k),
    };
  }
  return { templateLayout };
}
const MAC_PLACES = {
  // The badge and the headline (y 96 to the scribble's foot at 1004, their ink centred at x 590)
  // 1.1 times as big in the words' column, centred on the board's height; the photo on the right,
  // its foot on the board's and running off the right edge by the share it does on the iPhone.
  // The girl's hair spreads left as it falls, so the photo is 0.75 times as big and the column
  // sits 80 px left of the other boards': that keeps her hair 58 px clear of "Grow by" and
  // "thinking" (measured against the picture's outline).
  hmmwise_1: {
    hw1_badge: place(1.1, 590, 96, WORDS_X - 80, 300),
    hw1_head: place(1.1, 590, 96, WORDS_X - 80, 300),
    hw1_photo: place(0.75, 1281, 2626, MAC.w + 75 * 0.75, MAC.h + 4 * 0.75),
  },
  // The headline in the words' column, centred on the board's height; the badges, the pill and the
  // count as one picture on the right (x -62 to 1258 and y 716 down on the iPhone), 0.8 times as
  // big, the red badge cut by the foot as on the iPhone; the faint icons in the corners.
  hmmwise_4: {
    hw4_head: place(1.15, 603, 76, WORDS_X, 482),
    hw4_track: place(0.8, -62, 716, 1400, 40),
    hw4_measure: place(0.8, -62, 716, 1400, 40),
    hw4_pill: place(0.8, -62, 716, 1400, 40),
    hw4_count: place(0.8, -62, 716, 1400, 40),
    hw4_brain: place(0.8, -62, 716, 1400, 40),
    hw4_icon_plus: place(1, 0, 0, 0, 0),
    hw4_icon_cap: place(1, 905, 560, 2300, 60),
    hw4_icon_phone: place(1, 1060, 2080, 2380, 1150),
  },
  // The headline 1.3 times as big over the App Store card in the words' column, the two centred
  // on the board's height together; the boy on the right, his picture's cut foot on the board's.
  hmmwise_5: {
    hw5_head: place(1.3, 603, 157, WORDS_X, 250),
    hw5_card: place(1, 603, 2236, WORDS_X, 1082),
    hw5_photo: place(0.8, -283, 2651, 1331, MAC.h),
    hw5_icon_atom: place(1, 0, 0, 0, 0),
    hw5_icon_calc: place(0.8, -50, 720, -50, 1080),
  },
};
const SCALED_5 = ['ipad-pro-13', 'ipad-11', 'android', 'tablet-7', 'tablet-10'];

// Board 2 on the iPads (checked 2026-12-21): the brain under the phone runs past the right edge,
// so Every device kept the phone, its brain and its pop-outs against that edge and left the board's
// left third empty. There the board keeps its iPhone composition instead: the pill and the
// headline at scale kh, centred, as far from the top as on the iPhone at the new height; the phone
// with the brain, the answer bubble and the 9 at scale kp, centred under the headline's underline
// as far below it as on the iPhone, running off the foot; the faint curves in their top corners.
function board2Tall(b, W2, H2, kh, kp) {
  const u = H2 / H, top = 143 * u;
  const underline = top + (704 - 143) * kh;
  const phone = place(kp, 597, 819, W2 / 2, underline + (819 - 704) * u);
  return macLayout(b, {
    hw2_pill: place(kh, 603, 143, W2 / 2, top),
    hw2_head: place(kh, 603, 143, W2 / 2, top),
    hw2_phone: phone, hw2_answer: phone, hw2_nine: phone,
    hw2_curve_l: place(u, 0, 0, 0, 0),
    hw2_curve_r: place(u, W, 0, W2, 0),
  });
}
// [format, width, height, headline scale, phone scale]
const IPAD_2 = [['ipad-pro-13', 2064, 2752, 1.3, 0.96], ['ipad-11', 1668, 2420, 1.15, 0.85]];

function build() {
  const boards = [board1(), board2(), board3(), board4(), board5()];
  for (const b of boards) if (MAC_PLACES[b.id]) b.deviceSets = { mac: macLayout(b, MAC_PLACES[b.id]) };
  for (const f of SCALED_5) boards[4].deviceSets[f] = { layout: 'scaled' };
  boards[1].deviceSets ??= {};
  for (const [f, w, h, kh, kp] of IPAD_2) boards[1].deviceSets[f] = board2Tall(boards[1], w, h, kh, kp);
  return boards;
}

build();
await measureWanted();
fits.length = 0;
const projectData = build();
for (const [id, ls, rows] of fits) console.log(id.padEnd(16), 'tracking', String(ls).padEnd(7), rows.join(' | '));

writeTemplate('hmmwise-tutor', {
  id: 'template_hmmwise_tutor',
  name: 'Hmmwise Tutor',
  description: 'App Store & Play Store screenshots for an AI tutor, homework helper or learning app for kids. Bright blue boards with chunky rounded Nunito type and Inter Tight headlines, glossy subject bars, wavy badges, laurels and yellow scribbles. Five boards: a laurel badge and a two weight headline over a photo of two children doing homework, the boy\'s shoulder running on into the next board; a light board with a phone drawn as an outline holding the tutor\'s chat, its answer popping out as a big blue bubble, a dark number disc and a glossy brain with a typing bubble; a lesson count over four glossy subject bars, one tilted, with a potion flask; a three line headline among three wavy badges, the yellow one running on into the last board; and a smiling boy under a headline with an App Store card. The backgrounds (a colour or gradient on each board with faint line icons), the bars, badges, pills, bubbles, laurels, scribbles, the number disc, the app card and every word are shapes and text, so their colours and words change in the editor. The two photos, the brain and the flask are pictures from the Images library, and the screen in the phone is a picture: swap them for your own. The lesson counts, the answer and its number are samples, marked in their layer names.',
  previewImage: '/data/projects/previews/hmmwise-tutor.jpg',
  timestamp: '2026-12-20T00:00:00.000Z',
  projectData,
});
