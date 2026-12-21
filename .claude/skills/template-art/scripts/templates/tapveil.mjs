// Tapveil VPN: 5 boards. node tapveil.mjs
// A VPN app on deep blue to violet boards that fade to lavender, with wide Unbounded 800
// headlines. Board 1 tips a 3D phone far back, its corner running on into board 2, under two
// laurel badges; board 2 sets a big power button over that phone's corner, with a rating, a
// halftone dot field and a button; board 3 hangs a phone from the top over a white cloud of
// streaming categories; board 4 raises a phone with the locations list under a three-line
// headline; board 5 does the same with the speed test and lifts its ping card out of the screen.
// Every place is matched to a reference set measured off a photo (line ink ends, baselines,
// cap heights, the phone's pose), with our own words and art.
import { createRequire } from 'module';
import { text, rect, circle, vec, device, phoneH, board, group, writeTemplate } from './lib.mjs';
const require = createRequire(import.meta.url);
const { fromRoot } = require('../paths.js');
const { chromium } = fromRoot('playwright');

const W = 1206, H = 2622;
const WHITE = '#FFFFFF', INK = '#1B1340';
const HEAD = 'Unbounded', SANS = 'Plus Jakarta Sans', UI = 'Inter Tight';
const screen = (n) => `/data/projects/tapveil-vpn-screen-${n}.jpg`;
const r2 = (n) => Math.round(n * 100) / 100;

// ---------------------------------------------------------------- measuring
// Text is placed from advance widths, ink edges and font metrics read in Chromium with the real
// fonts, all at no tracking: tracking adds the same space after every character, so the ink of
// n characters grows by (n - 1) x tracking and the advance by n x tracking. The layout runs
// twice: once to learn which strings it needs, then with their measurements.
const cache = new Map(), wanted = new Map();
const M = (family, weight, size, t) => {
  const k = JSON.stringify([family, weight, size, t]);
  if (cache.has(k)) return cache.get(k);
  wanted.set(k, [family, weight, size, t]);
  const w = t.length * size * 0.6;
  return { adv: w, inkL: 0, inkR: w, asc: size * 0.95, desc: size * 0.25 };
};
async function measureWanted() {
  const css = 'https://fonts.googleapis.com/css2?family=Unbounded:wght@700;800&family=Plus+Jakarta+Sans:wght@600;700;800&family=Inter+Tight:wght@600;700;800&display=block';
  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.setContent(`<link rel="stylesheet" href="${css}">`, { waitUntil: 'networkidle' });
  const res = await page.evaluate(async (items) => {
    const faces = ['700 100px Unbounded', '800 100px Unbounded', '600 100px "Plus Jakarta Sans"', '700 100px "Plus Jakarta Sans"', '800 100px "Plus Jakarta Sans"', '600 100px "Inter Tight"', '700 100px "Inter Tight"', '800 100px "Inter Tight"'];
    for (const f of faces) {
      await document.fonts.load(f, 'Ag');
      if (!document.fonts.check(f, 'Ag')) throw new Error('font did not load: ' + f);
    }
    // Canvas measureText shapes each word on its own, so it misses the kerning between a space
    // and the next letter that the app's text (the DOM) applies: "At A Tap" in Unbounded is 13 px
    // narrower on a board than the canvas says. The advance comes from a span in the DOM; the
    // canvas gives the ink's overhang past the first and last letters, which kerning leaves alone.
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

// One line of text whose ink is centred on cx (or starts at left), its baseline at base. ls is
// tracking in em. A text box centres its line: the baseline sits (ascent - descent) / 2 below the
// box's middle, and the advance sits in the middle of the box's width.
function line(o) {
  const { family = HEAD, weight = 800, size, t, ls = 0 } = o;
  const m = M(family, weight, size, t);
  const n = [...t].length, sp = ls * size;
  const adv = m.adv + sp * n, inkL = m.inkL, inkR = m.inkR + sp * (n - 1);
  const w = Math.ceil(adv + size * 0.7);
  const inkCx = o.left != null ? o.left + (inkR - inkL) / 2 : o.cx;
  const x = inkCx - ((inkL + inkR) / 2 - adv / 2) - w / 2;
  const h = Math.ceil(size * (o.boxK || 1.5));
  return text({
    id: o.id, name: o.name || 'Headline', content: t, font: family, weight, size, lh: 1, color: o.color || WHITE, align: 'center',
    x, y: o.base - (m.asc - m.desc) / 2 - h / 2, w, h, ls: ls ? r2(sp * 0.3) : undefined, group: o.group, opacity: o.opacity, gradient: o.gradient,
  });
}
// The ink width of a line with tracking ls.
const inkW = (family, weight, size, t, ls = 0) => {
  const m = M(family, weight, size, t);
  return m.inkR - m.inkL + ls * size * ([...t].length - 1);
};

// A headline matched to a reference: one size for all its lines, and for each line the tracking
// that makes its ink as wide as the reference line's (kept within a few hundredths of an em, so
// the lines still look set alike), centred where the reference line's ink is centred.
// lines: [words, refLeft, refRight, baseline]; a line with no refRight starts at refLeft instead.
// The exported PNG draws text about 0.75% narrower than the editor's page does (html-to-image
// renders it inside an SVG): measured on 13 lines of four boards, 3 to 9 px short. The tracking
// aims that much wider, so the export lands on the reference.
const EXPORT_K = 1.0075;
function headline(id, g, size, lines, { family = HEAD, weight = 800, color = WHITE, name = 'Headline', track = [-0.03, 0.04] } = {}) {
  return lines.map(([t, L, R, base], i) => {
    let ls = 0;
    if (R != null) {
      const gaps = Math.max(1, [...t].length - 1);
      ls = Math.min(track[1], Math.max(track[0], ((R - L) * EXPORT_K - inkW(family, weight, size, t)) / (gaps * size)));
    }
    const at = R != null ? { cx: (L + R) / 2 } : { left: L };
    return line({ id: `${id}_${i + 1}`, name, group: g, family, weight, size, t, ls, base, color, ...at });
  });
}

// A text of several lines matched to a reference as ONE centred text box. Every device sets a
// board's text again for other screen sizes, and lines in boxes of their own overlapped there (a
// line's box is 1.5 times the size, and the lines sit closer than that), which it read as text
// running into text: the iPads fell back to shrinking the whole board. One box has one tracking
// and one line height, so: the tracking that brings the lines' ink widths nearest the
// reference's (least squares), the reference's distance between baselines, and the box's middle
// where the lines' ink centres put it on average. Each line then lands within a few px.
// lines: [words, refLeft, refRight, baseline]; refRight null: the line starts at refLeft.
// o.cx instead puts the box's middle there, with no tracking unless o.ls says.
const fits = [];
function block(o) {
  const { id, name = 'Headline', group: g, family = HEAD, weight = 800, size, lines, color = WHITE, track = [-0.03, 0.04] } = o;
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
    // where the box's middle must be for this line's ink to sit where the reference's does
    const want = R != null ? (L + R) / 2 - ((inkL + inkR) / 2 - adv / 2) : L - (inkL - adv / 2);
    return { adv, inkL, inkR, want };
  });
  const cx = o.cx ?? geo.reduce((s, q) => s + q.want, 0) / geo.length;
  const n = lines.length;
  const pitch = (lines[n - 1][3] - lines[0][3]) / Math.max(1, n - 1);
  const { asc, desc } = ms[0];
  // the lines are centred in the box as a block, each baseline (ascent - descent) / 2 below the
  // middle of its own line box
  const mid = lines[0][3] + ((n - 1) * pitch) / 2 - (asc - desc) / 2;
  const w = Math.ceil(Math.max(...geo.map((q) => q.adv)) + size * 0.7);
  const h = Math.ceil(n * pitch + size * 0.6);
  // where each line's ink lands in the export (drawn EXPORT_K narrower about its middle), against
  // the reference's ends, for the comparison report
  fits.push([id, r2(ls), lines.map(([t, L, R], i) => {
    const q = geo[i], c = cx - q.adv / 2 + (q.inkL + q.inkR) / 2, half = (q.inkR - q.inkL) / EXPORT_K / 2;
    return `${t}: ${Math.round(c - half)}-${Math.round(c + half)}` + (R != null ? ` (ref ${L}-${R})` : L != null ? ` (ref start ${L})` : '');
  })]);
  return text({
    id, name, content: lines.map(([t]) => t).join('\n'), font: family, weight, size, lh: Math.round((pitch / size) * 1e4) / 1e4, color, align: 'center',
    x: cx - w / 2, y: mid - h / 2, w, h, ls: ls ? r2(sp * 0.3) : undefined, group: g, opacity: o.opacity, gradient: o.gradient,
  });
}

// ---------------------------------------------------------------- backgrounds
// Each background is a colour ramp down the board, made of colours that change in the editor: the
// board's own two-stop gradient, a dark shade that fades out from the top and a light that fades
// in to the bottom. The shade and the light are full-width rectangles filled with a colour that
// runs to clear. Their colours were fitted to colours sampled down the reference boards, so the
// ramp runs dark navy, deep blue, violet, lavender as theirs does. Other screen sizes keep each
// band on its edge and stretch it sideways (Every device's bands); the Mac's own layout below
// gives each band the Mac board's whole width at the same share of its height (a template's box
// stretches a plain rectangle to fit it).
const BG = {
  // boards 1 and 2 share one ramp, so the phone that runs across them sits on one background
  pair: { gradient: { color1: '#0100D4', color2: '#9618F8', angle: 180 }, bg: '#3A0BE6', top: ['#02012F', 631], low: ['#EFE6EE', 827] },
  cloud: { gradient: { color1: '#951DFA', color2: '#1A00E0', angle: 180 }, bg: '#4A0AEC', top: ['#3125B0', 770], low: ['#2D00A2', 1516] },
  list: { gradient: { color1: '#4401FE', color2: '#DE00F2', angle: 180 }, bg: '#6A05F2', top: ['#090086', 559], low: ['#C8D1F1', 604] },
};
// The same colour with no opacity: a gradient to it fades the colour out without passing through grey.
const clear = (hex) => `rgba(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(',')},0)`;
const BAND_IDS = (b) => [`${b}_shade`, `${b}_light`];
const bands = (prefix, ramp) => {
  const b = BG[ramp];
  const [shade, light] = BAND_IDS(prefix);
  return [
    rect({ id: shade, name: 'Top shade', x: 0, y: 0, w: W, h: b.top[1], fill: b.top[0], gradient: { color1: b.top[0], color2: clear(b.top[0]), angle: 180 } }),
    rect({ id: light, name: 'Bottom light', x: 0, y: b.low[1], w: W, h: H - b.low[1], fill: b.low[0], gradient: { color1: clear(b.low[0]), color2: b.low[0], angle: 180 } }),
  ];
};
// A board on one of the ramps: the bands first, behind every other layer.
const vpnBoard = (o, ramp) => board({ ...o, bg: BG[ramp].bg, gradient: BG[ramp].gradient, elements: [...bands(o.prefix, ramp), ...o.elements] });
const glow = (id, x, y, w, h, fill, opacity, blur = 130, g) => circle({ id, name: 'Glow', x, y, w, h, fill, opacity, blur, group: g });

// ---------------------------------------------------------------- shared shapes
const sparkle = (id, x, y, s, opacity = 0.85, g) => vec({ id, name: 'Sparkle', lib: 'star-sparkle4', x, y, w: s, h: s, fill: WHITE, opacity, group: g });

// A laurel sprig of three leaves on a short curled stem, drawn for the left side; the right one
// is its mirror. The leaves are plump ovals, as the reference's are: each an ellipse drawn as two
// half arcs between the ends of its long axis.
function sprig(mirror) {
  // [cx, cy, half length, half width, direction of the tip in degrees]
  const leaves = [[40, 24, 23, 14, -70], [23, 60, 23, 14, -135], [33, 96, 22, 13.5, 165]];
  const fx = (x) => (mirror ? 70 - x : x);
  const p = (x, y) => `${fx(x).toFixed(1)} ${y.toFixed(1)}`;
  let d = '';
  for (const [cx, cy, a, b, deg] of leaves) {
    const t = (deg * Math.PI) / 180, ux = Math.cos(t), uy = Math.sin(t);
    // mirroring turns the stem's winding round, so the leaves' arcs turn the other way too and
    // every piece keeps one winding (overlaps then fill instead of cutting holes)
    const rot = mirror ? 180 - deg : deg, sweep = mirror ? 0 : 1;
    d += `M${p(cx + ux * a, cy + uy * a)} A${a} ${b} ${rot} 1 ${sweep} ${p(cx - ux * a, cy - uy * a)} A${a} ${b} ${rot} 1 ${sweep} ${p(cx + ux * a, cy + uy * a)} Z `;
  }
  // the stem: a thin crescent from the bottom leaf curling in under it
  d += `M${p(56, 118)} Q${p(34, 114)} ${p(30, 92)} Q${p(40, 110)} ${p(58, 113)} Z`;
  return d.trim();
}
const laurel = (id, g, x, y, w, h, mirror, fill = WHITE) =>
  vec({ id, name: 'Laurel', path: sprig(mirror), viewBox: '0 0 70 120', x, y, w, h, fill, group: g });

// a power symbol: a ring open at the top and a bar through the gap, drawn as strokes
const POWER = 'M156.6 51.4 A80 80 0 1 1 43.4 51.4 M100 20 L100 98';

// ======================================================= board 1: get private on your phone
// The phone was fitted in 3D to the reference's outline on boards 1 and 2 together (the two
// boards touch, and the phone's top edge runs straight across the join): turned 6.3 degrees,
// tipped back 48.9 and rolled -26.2, through a 50 mm lens, in this box.
const PHONE3D = { x: -402.59, y: 575.58, w: 2302.31, h: 2486.43, rotation3d: { yaw: 6.33, pitch: 48.94, roll: -26.22 } };

function board1() {
  const gb = group('tv1_badges', 'Badges'), gp = group('tv1_phone', 'Phone');
  // badge figures and labels: ink centres and baselines of the reference's, Plus Jakarta Sans
  // 800 at 92 makes the figures as tall and as wide as theirs
  const fig = (id, t, cx, base, name) => line({ id, name, group: gb, family: SANS, weight: 800, size: 92, t, cx, base });
  const lab = (id, t, cx, base) => line({ id, name: 'Badge label', group: gb, family: SANS, weight: 600, size: 30, t, cx, base, color: 'rgba(255,255,255,0.78)' });
  return vpnBoard({
    id: 'tapveil_1', prefix: 'tv1', name: 'Get private on your device',
    elements: [
      // more than 65 px under the headline's box, or other screen sizes move it with the headline
      glow('tv1_glow', -300, 660, 600, 600, '#8A3CF2', 0.8, 120),
      device({
        id: 'tv1_phone', name: 'Phone (3D)', type: 'iphone-17-pro-max', style: '3d-studio', x: PHONE3D.x, y: PHONE3D.y, w: PHONE3D.w, h: PHONE3D.h,
        src: screen('home'), span: true, spanBehind: true, group: gp,
        extra: { rotation3d: PHONE3D.rotation3d, lens3d: 50, bodyColor3d: '#2C2C33' },
      }),
      sparkle('tv1_spark', 102, 642, 30, 0.7),
      laurel('tv1_laurel_1', gb, 207, 106, 70, 121, false),
      fig('tv1_users', '50m+', 426.5, 176, 'Users (sample)'),
      lab('tv1_users_label', 'Happy users', 428.5, 231),
      laurel('tv1_laurel_2', gb, 579, 108, 72, 121, true),
      laurel('tv1_laurel_3', gb, 676, 108, 69, 122, false),
      fig('tv1_rating', '4.8', 833.5, 179, 'Rating (sample)'),
      lab('tv1_rating_label', 'Rating', 835, 232),
      laurel('tv1_laurel_4', gb, 923, 110, 70, 121, true),
      // cap height 83 on the reference: Unbounded at 110.7
      // "On Your Device" because with one tracking for both lines its width fits the reference's
      // second line within 2 px, where "On Your Phone" was 10 px off
      block({ id: 'tv1_head', size: 110.7, lines: [['Get Private', 207, 993, 376], ['On Your Device', 84, 1108, 518]] }),
    ],
  }, 'pair');
}

// ======================================================= board 2: safe online at a tap
// The halftone field: dots on a 36 px grid where a few soft islands are dense enough, left out
// where the phone from board 1 (its outline here, in this board's units), the button and the
// pill are, since those cover them anyway. Two layers, bright and faint, give the islands soft edges.
const PHONE_ON_2 = [[-1543, 2589], [-1540, 2564], [-1382, 1806], [-1262, 1241], [-1183, 910], [-1160, 851], [-1121, 779], [-1098, 745], [-1054, 703], [-983, 662], [-894, 646], [-804, 661], [-712, 692], [-623, 730], [363, 1156], [446, 1193], [523, 1238], [583, 1293], [615, 1363], [626, 1419], [629, 1461], [624, 1523], [597, 1594], [553, 1661], [501, 1722], [-529, 2922], [-546, 2942], [-568, 2963], [-591, 2978], [-620, 2989], [-657, 2992], [-700, 2988], [-744, 2977], [-788, 2963], [-833, 2946], [-1349, 2755], [-1394, 2738], [-1438, 2719], [-1476, 2698], [-1508, 2672], [-1530, 2645], [-1539, 2620]];
const inside = (poly, x, y) => {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
};
const nearPhone = (x, y, m) => [[0, 0], [m, 0], [-m, 0], [0, m], [0, -m]].some(([dx, dy]) => inside(PHONE_ON_2, x + dx, y + dy));
const BUTTON = { cx: 590, cy: 1540 };
const PILL = { x: 156, y: 2177, w: 852, h: 250 };
function dotField() {
  // islands [cx, cy, sx, sy, weight], placed where the reference's dot clusters are
  const islands = [[585, 1125, 160, 60, 1], [1110, 1300, 95, 170, 1], [1085, 1850, 115, 230, 1], [1010, 2125, 150, 55, 0.9], [700, 2545, 320, 60, 0.85], [150, 2470, 130, 90, 0.85], [800, 1210, 70, 50, 0.8]];
  // a fixed hash per grid point makes the coasts ragged, the same on every run
  const hash = (x, y) => {
    const v = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
    return v - Math.floor(v);
  };
  const box = { x: 0, y: 1000, w: W, h: H - 1000 };
  let bright = '', faint = '';
  for (let y = 1030; y < H - 8; y += 38) {
    for (let x = 19; x < W - 8; x += 38) {
      let v = islands.reduce((s, [cx, cy, sx, sy, k]) => s + k * Math.exp(-((x - cx) ** 2) / (2 * sx * sx) - ((y - cy) ** 2) / (2 * sy * sy)), 0);
      v += 0.3 * (hash(x, y) - 0.5);
      if (v < 0.45) continue;
      if (Math.hypot(x - BUTTON.cx, y - BUTTON.cy) < 372) continue;
      if (x > PILL.x - 14 && x < PILL.x + PILL.w + 14 && y > PILL.y - 14 && y < PILL.y + PILL.h + 14) continue;
      if (nearPhone(x, y, 20)) continue;
      const r = 7.5;
      const c = `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0`;
      if (v >= 0.7) bright += c; else faint += c;
    }
  }
  const vb = `${box.x} ${box.y} ${box.w} ${box.h}`;
  return [
    vec({ id: 'tv2_dots_faint', name: 'Dots, faint', path: faint, viewBox: vb, ...box, fill: WHITE, opacity: 0.3 }),
    vec({ id: 'tv2_dots', name: 'Dots', path: bright, viewBox: vb, ...box, fill: WHITE, opacity: 0.62 }),
  ];
}

// The power button: a white rim on a lavender base that shows below it like a thick edge, a
// violet well, a lavender ring and a white face with the power symbol, all measured round the
// reference's middle at (590, 1540).
function powerButton(g) {
  const { cx, cy } = BUTTON;
  const disc = (id, name, d, dy, fill, extra = {}) => circle({ id, name, x: cx - d / 2, y: cy + dy - d / 2, w: d, h: d, fill, group: g, ...extra });
  return [
    disc('tv2_btn_base', 'Button edge', 708, 2, '#C9C2EA', { shadow: { x: 0, y: 30, blur: 60, color: 'rgba(40,10,140,0.35)' } }),
    disc('tv2_btn_rim', 'Button rim', 690, -8, '#F5F4FA'),
    disc('tv2_btn_groove', 'Button groove', 578, -2, 'rgba(255,255,255,0)', { stroke: 'rgba(60,40,140,0.10)', sw: 18 }),
    disc('tv2_btn_well', 'Button well', 532, 0, '#6440E6', { gradient: { color1: '#6E4BEA', color2: '#5328E6', angle: 180 } }),
    disc('tv2_btn_ring', 'Button ring', 375, 0, '#A797EC'),
    disc('tv2_btn_face', 'Button face', 310, 2, '#F1F0F7', { shadow: { x: 0, y: 10, blur: 24, color: 'rgba(40,10,140,0.25)' } }),
    vec({ id: 'tv2_btn_icon', name: 'Power symbol', path: POWER, viewBox: '0 0 200 200', strokeOnly: true, baseStroke: 32, sw: 32, x: cx + 2.5 - 97.5, y: cy + 6 - 97.5, w: 195, h: 195, fill: '#968EC8', group: g }),
  ];
}

function board2() {
  // The rating and the button are one group. With no device on this board, Every device takes as
  // its main picture a cluster with at least two texts on it; the button alone has one, so other
  // screen sizes found no picture to lay out and shrank the whole board into a strip. Together
  // they are the picture (the dot field behind them goes with it), and the words set beside it.
  const gb = group('tv2_button', 'Rating and button');
  const starX = [493, 554, 617, 678.5, 743];
  return vpnBoard({
    id: 'tapveil_2', prefix: 'tv2', name: 'Safe online at a tap',
    elements: [
      // Board 2's light runs sideways as well as down, which the ramp alone cannot hold: a bright
      // violet middle at the top with darker corners, a violet lower left by the phone's edge and
      // a greyer lavender foot to the right. Three soft glows over the ramp, fitted by least
      // squares to the reference board's colour at 1050 points clear of its layers, bring the
      // median gap from 19 levels to 9.
      glow('tv2_glow_top', 56, -650, 1088, 900, '#5B20E9', 0.86, 160),
      glow('tv2_glow_low', -645, 1144, 1700, 1462, '#9481D3', 0.81, 248),
      glow('tv2_glow_foot', 449, 2225, 1062, 900, '#DDD1D7', 1, 148),
      // cap height 107 on the reference: Unbounded at 142.7
      block({ id: 'tv2_head', size: 142.7, lines: [['Safe Online', 125, 1127, 273], ['At A Tap', 247, 1002, 426]] }),
      block({ id: 'tv2_sub', name: 'Subline', weight: 700, size: 41, lines: [['Your IP stays hidden on', 303, 911, 575], ['every Wi-Fi', 466, 744, 627]] }),
      ...dotField(),
      sparkle('tv2_spark_1', 190, 845, 30, 0.6),
      sparkle('tv2_spark_2', 718, 1952, 44, 0.55),
      laurel('tv2_laurel_l', gb, 324, 809, 63, 120, false),
      ...starX.map((x, i) => vec({ id: `tv2_star_${i + 1}`, name: 'Star', lib: 'star-5', x: x - 21, y: 799.5, w: 42, h: 42, fill: '#FFC83A', gradient: { color1: '#FFDA5A', color2: '#F3A21C', angle: 180 }, group: gb })),
      block({ id: 'tv2_note', name: 'Rating note', group: gb, family: SANS, weight: 600, size: 33, color: '#E6E0FF', lines: [['Rated by people who care', 414, 822, 893.5], ['about staying private', 437, 789, 934.5]] }),
      laurel('tv2_laurel_r', gb, 850, 812, 64, 120, true),
      ...powerButton(gb),
      rect({ id: 'tv2_pill', name: 'Button', ...PILL, radius: PILL.h / 2, fill: '#5A1EE6', gradient: { color1: '#3400DC', color2: '#9B4CEC', angle: 90 }, shadow: { x: 0, y: 18, blur: 44, color: 'rgba(70,10,200,0.45)' }, group: gb }),
      ...headline('tv2_pill_text', gb, 68, [['Start for free now', 296, 873, 2322]], { family: SANS, weight: 700, name: 'Button label' }),
    ],
  }, 'pair');
}

// ======================================================= board 3: see your shows on holidays
// The phone hangs from above the board; under the headline a pale dome rises behind a white
// cloud, which carries three streaming categories.
// Dome and cloud are in the categories' group, so other screen sizes move them as one piece with
// the words on the cloud, under the headline. A shape at least 92% as wide as the board is a band
// to Every device, stretched on its own at the board's foot: as one board-wide shape, the cloud
// grew with the width of an iPad and covered the headline's last line. So neither is that wide
// on the board. The dome's ends are trimmed where the cloud hides them anyway, and the cloud is
// two halves that overlap on the big middle bump (both opaque white, so the overlap never shows)
// and run 300 px past the board's sides, which wider boards show when they scale the group up.
const CLOUD_L = 'M-300 2622 L-300 2405 C-282 2335 -222 2296 -150 2296 C-80 2296 -22 2318 0 2348 C40 2290 90 2265 150 2265 C220 2265 292 2282 320 2322 C345 2215 455 2160 590 2160 C730 2160 842 2220 865 2316 L865 2622 Z';
const CLOUD_R = 'M320 2622 L320 2322 C345 2215 455 2160 590 2160 C730 2160 842 2220 865 2316 C885 2268 950 2243 1030 2243 C1115 2243 1180 2282 1206 2330 C1226 2300 1290 2285 1360 2285 C1430 2285 1490 2330 1506 2405 L1506 2622 Z';
// The big middle bump once more, on its own. Here it lies exactly on the halves' shared bump, so
// it changes nothing; the Mac spreads the three pieces apart to run the cloud across a board
// twice as wide (MAC_PLACES below). Each piece's straight ends stay inside its neighbour's white
// for spreads up to about 520 px.
// The reference's cloud is a warm off-white (#E6E3DE on its left to #F2EEEA on its right, where
// the headline's white reads #F8F3FC), so the three pieces share its middle tone: one colour,
// as a gradient on each piece would show their seams where they overlap.
const CLOUD_WHITE = '#EEEBE7';
const CLOUD_M = 'M320 2622 L320 2322 C345 2215 455 2160 590 2160 C730 2160 842 2220 865 2316 L865 2622 Z';
// the dome is an arc of a circle of radius 712 through (0, 2386.1) and (1206, 2443.7), top at
// y 2080; from x 55 to 1151 it shows above the cloud, and past those it is behind it
const DOME_C = (() => {
  const [x1, y1, x2, y2, r] = [0, 2386.1, 1206, 2443.7, 712];
  const dx = x2 - x1, dy = y2 - y1, d = Math.hypot(dx, dy), h = Math.sqrt(r * r - (d / 2) ** 2);
  return { x: (x1 + x2) / 2 - (dy / d) * h, y: (y1 + y2) / 2 + (dx / d) * h, r };
})();
const domeY = (x) => DOME_C.y - Math.sqrt(DOME_C.r ** 2 - (x - DOME_C.x) ** 2);
const DOME = `M55 ${domeY(55).toFixed(1)} A712 712 0 0 1 1151 ${domeY(1151).toFixed(1)} L1151 2622 L55 2622 Z`;
function board3() {
  const gp = group('tv3_phone', 'Phone'), gm = group('tv3_marks', 'Streaming categories');
  // three marks in their own colours, each an icon and a word, where the reference's three are;
  // the icon is centred on the word's x-height
  const mark = (id, x0, base, size, word, color, icon, iconFill, iconSize, gradient) => [
    vec({ id: id + '_icon', name: 'Category icon', lib: icon, x: x0, y: base - size * 0.27 - iconSize / 2, w: iconSize, h: iconSize, fill: iconFill, group: gm }),
    line({ id: id + '_word', name: 'Category', group: gm, family: SANS, weight: 800, size, t: word, left: x0 + iconSize + size * 0.18, base, color, gradient }),
  ];
  return vpnBoard({
    id: 'tapveil_3', prefix: 'tv3', name: 'See your shows on holidays',
    elements: [
      // The reference lights the board under the phone's foot: violet, strongest just below it
      // (red +90 over the board) and fading out about 400 px down. One soft ellipse behind the
      // phone gives that within about 10 levels. It is in the phone's group, so other screen
      // sizes move it with the phone; its box covers a fifth of the headline's, well under the
      // half that would make Every device read the headline as a label on it.
      glow('tv3_glow', 190, 1300, 840, 360, '#A845FF', 0.95, 150, gp),
      device({ id: 'tv3_phone', name: 'Phone', x: 30, y: -938, w: 1150, h: phoneH(1150), src: screen('streaming'), frameColor: '#1A1A1E', shadow: { x: 0, y: 24, blur: 50, color: 'rgba(16,0,70,0.45)' }, group: gp }),
      // cap height 104 on the reference: Unbounded at 138.7
      block({ id: 'tv3_head', size: 138.7, lines: [['See Your', 222, 997, 1685], ['Shows On', 159, 1051, 1841], ['Holidays', 208, 996, 1996]] }),
      vec({ id: 'tv3_dome', name: 'Dome', path: DOME, viewBox: '55 2080 1096 542', x: 55, y: 2080, w: 1096, h: 542, fill: WHITE, opacity: 0.15, group: gm }),
      vec({ id: 'tv3_cloud_l', name: 'Cloud, left', path: CLOUD_L, viewBox: '-300 2150 1165 472', x: -300, y: 2150, w: 1165, h: 472, fill: CLOUD_WHITE, group: gm }),
      vec({ id: 'tv3_cloud_m', name: 'Cloud, middle', path: CLOUD_M, viewBox: '320 2150 545 472', x: 320, y: 2150, w: 545, h: 472, fill: CLOUD_WHITE, group: gm }),
      vec({ id: 'tv3_cloud_r', name: 'Cloud, right', path: CLOUD_R, viewBox: '320 2150 1186 472', x: 320, y: 2150, w: 1186, h: 472, fill: CLOUD_WHITE, group: gm }),
      ...mark('tv3_movies', 34, 2492, 66, 'movies', '#241D47', 'icon-play-circle', '#5B2BE0', 70),
      rect({ id: 'tv3_live_tag', name: 'Live tag', x: 418, y: 2418, w: 132, h: 66, radius: 14, fill: '#FF4D5E', group: gm }),
      line({ id: 'tv3_live_text', name: 'Live tag', group: gm, family: SANS, weight: 800, size: 38, t: 'LIVE', cx: 484, base: 2465 }),
      line({ id: 'tv3_sports', name: 'Category', group: gm, family: SANS, weight: 800, size: 66, t: 'sports', left: 566, base: 2474, color: '#241D47' }),
      ...mark('tv3_music', 912, 2502, 66, 'music', '#E0388A', 'icon-headphones', '#F0428F', 66, { color1: '#FF7A45', color2: '#D93BC9', angle: 90, via: ['#F2457F'] }),
    ],
  }, 'cloud');
}

// ======================================================= board 4: jump to any server in a flash
function board4() {
  const gp = group('tv4_phone', 'Phone');
  return vpnBoard({
    id: 'tapveil_4', prefix: 'tv4', name: 'Jump to any server in a flash',
    elements: [
      // the reference board is cut off on the right, so each line starts where its line starts;
      // cap height 105 there: Unbounded at 140
      block({ id: 'tv4_head', size: 140, lines: [['Jump To', 233, null, 239], ['Any Server', 123, null, 390], ['In A Flash', 186, null, 542]] }),
      device({ id: 'tv4_phone', name: 'Phone', x: 30, y: 704, w: 1150, h: phoneH(1150), src: screen('locations'), frameColor: '#9A6CF8', shadow: { x: 0, y: -10, blur: 60, color: 'rgba(30,0,110,0.35)' }, group: gp }),
    ],
  }, 'list');
}

// ======================================================= board 5: stream at full speed
// The speed test, its ping figure lifted out of the screen as a white card 1.3 times the size,
// so it hides the one on the screen.
function board5() {
  const gp = group('tv5_phone', 'Phone'), gc = group('tv5_ping', 'Ping card');
  const P = { x: 30, y: 560, w: 1150 };
  const k = (0.944 * P.w) / 402, sx0 = P.x + 0.028 * P.w, sy0 = P.y + 0.024 * P.w;
  // the ping figure on the screen: CSS (207, 336), 175 x 92, round 20
  const s = k * 1.3, cw = 175 * s, ch = 92 * s;
  const cx = sx0 + (207 + 87.5) * k, cy = sy0 + (336 + 46) * k - 24;
  const x = cx - cw / 2, y = cy - ch / 2;
  return vpnBoard({
    id: 'tapveil_5', prefix: 'tv5', name: 'Stream at full speed',
    elements: [
      // the glow sits behind the phone's top, so other screen sizes move it with the phone: by the
      // headline, it went with the first line, and on a Mac pushed the second line far below it
      glow('tv5_glow', 560, 470, 600, 480, '#B44CFF', 0.45, 130),
      // set like board 4's first two lines, centred
      block({ id: 'tv5_head', size: 140, cx: 603, lines: [['Stream At', null, null, 239], ['Full Speed', null, null, 390]] }),
      device({ id: 'tv5_phone', name: 'Phone', x: P.x, y: P.y, w: P.w, h: phoneH(P.w), src: screen('speed'), frameColor: '#9A6CF8', shadow: { x: 0, y: -10, blur: 60, color: 'rgba(30,0,110,0.35)' }, group: gp }),
      rect({ id: 'tv5_ping_card', name: 'Ping card', x, y, w: cw, h: ch, radius: 20 * s, fill: WHITE, shadow: { x: 0, y: 26, blur: 60, color: 'rgba(30,0,110,0.45)' }, group: gc }),
      // the screen's route icon: two dots joined by an S-shaped line (viewBox 24)
      vec({ id: 'tv5_ping_icon_dots', name: 'Ping icon', path: 'M3.4 18a2.6 2.6 0 1 0 5.2 0a2.6 2.6 0 1 0 -5.2 0M15.4 6a2.6 2.6 0 1 0 5.2 0a2.6 2.6 0 1 0 -5.2 0', viewBox: '0 0 24 24', x: x + 16 * s, y: y + 14 * s, w: 16 * s, h: 16 * s, fill: '#9B5CFF', group: gc }),
      vec({ id: 'tv5_ping_icon_line', name: 'Ping icon', path: 'M8.5 18H15a3.2 3.2 0 0 0 0-6.4H9a3.2 3.2 0 0 1 0-6.4h6.5', viewBox: '0 0 24 24', strokeOnly: true, baseStroke: 2.2 * (16 * s) / 24, sw: r2((2.2 * 16 * s) / 24), x: x + 16 * s, y: y + 14 * s, w: 16 * s, h: 16 * s, fill: '#9B5CFF', group: gc }),
      line({ id: 'tv5_ping_label', name: 'Ping label', group: gc, family: UI, weight: 600, size: 13 * s, t: 'Ping', left: x + 39 * s, base: y + 26.5 * s, color: '#7A72A8' }),
      line({ id: 'tv5_ping_value', name: 'Ping (sample)', group: gc, family: UI, weight: 800, size: 26 * s, t: '18', left: x + 16 * s, base: y + 64 * s, color: INK }),
      line({ id: 'tv5_ping_unit', name: 'Ping unit', group: gc, family: UI, weight: 600, size: 14 * s, t: 'ms', left: x + 16 * s + inkW(UI, 800, 26 * s, '18') + 7 * s, base: y + 64 * s, color: '#7A72A8' }),
    ],
  }, 'list');
}

// ======================================================= the Mac
// On the Mac's 2560 x 1600 boards the automatic layouts put each headline in a 946 px column
// beside its phone, where Unbounded's wide lines broke into one-word lines, and board 3's cloud
// floated as a box. So every board keeps its own Mac composition (Every device's templateLayout):
// place(k, x, y, left, top) takes the point (x, y) of the iPhone board to (left, top) on the Mac
// board and scales by k. A layer takes its own entry, or else its group's.
const MAC = { w: 2560, h: 1600 };
const place = (k, x, y, left, top) => ({ k, dx: left - x * k, dy: top - y * k });
const each = (ids, p) => Object.fromEntries(ids.map((id) => [id, p]));
function macLayout(b, placements) {
  const templateLayout = {};
  for (const el of b.elements) {
    const p = placements[el.id] || placements[el.groupId];
    if (!p) throw new Error(`${b.id}: no place on the Mac for ${el.id}`);
    if (p.box) {
      templateLayout[el.id] = p.box;
      continue;
    }
    const k = p.k * (el.scale || 1);
    templateLayout[el.id] = {
      x: r2(el.position.x * p.k + p.dx), y: r2(el.position.y * p.k + p.dy),
      width: r2(el.size.width * k), height: r2(el.size.height * k),
    };
  }
  return { templateLayout };
}
// Boards 1 and 2 stay a pair: the tipped phone stands right of board 1's words and its top
// corner runs on into board 2 under the power button, as on the iPhone boards. Phone and button
// share one scale and keep the iPhone's distance, so the button covers the same corner.
const PAIR_K = 0.8;
const BUTTON_AT = [590, 1542], BUTTON_MAC = [760, 800];
const BUTTON_PLACE = place(PAIR_K, ...BUTTON_AT, ...BUTTON_MAC);
// Board 3's cloud: its three pieces spread 500 px apart (in the iPhone's units) and scaled to
// 0.95 reach past both sides of the Mac board, three big bumps in the middle; the three
// categories sit on it at a sixth, a half and five sixths of the width.
const CLOUD_K = 0.95, CLOUD_X0 = 244.5, CLOUD_SPREAD = 500;
const cloudPiece = (n) => ({ k: CLOUD_K, dx: CLOUD_X0 + CLOUD_K * n * CLOUD_SPREAD, dy: MAC.h - 2622 * CLOUD_K });
// boards 4 and 5 put the same phone at the same place
const PHONE_RIGHT = (y) => place(0.66, 605, y, 1880, 280);
// The top shade and the bottom light of a board's ramp take the Mac board's whole width, each at
// the share of the height it has on the iPhone board.
const macBands = (prefix, ramp) => {
  const b = BG[ramp], [shade, light] = BAND_IDS(prefix), y = (v) => r2((v * MAC.h) / H);
  return {
    [shade]: { box: { x: 0, y: 0, width: MAC.w, height: y(b.top[1]) } },
    [light]: { box: { x: 0, y: y(b.low[1]), width: MAC.w, height: r2(MAC.h - y(b.low[1])) } },
  };
};
const MAC_PLACES = {
  tapveil_1: {
    ...macBands('tv1', 'pair'),
    tv1_badges: place(1, 603, 70, 760, 505), tv1_head: place(1, 603, 70, 760, 505),
    tv1_glow: place(1, 0, 960, 0, 1300), tv1_spark: place(1, 117, 657, 330, 1180),
    tv1_phone: place(PAIR_K, 1206 + BUTTON_AT[0], BUTTON_AT[1], MAC.w + BUTTON_MAC[0], BUTTON_MAC[1]),
  },
  tapveil_2: {
    ...macBands('tv2', 'pair'),
    // the bright middle at the top, the violet light behind the button and the lavender foot
    // under the words, in the corners where the iPhone board has them
    tv2_glow_top: place(1.6, 600, -200, 1280, -160),
    tv2_glow_low: place(1, 205, 1875, 420, 1250),
    tv2_glow_foot: place(1.2, 980, 2675, 2250, 1700),
    // the words in the right half: headline, subline, rating and start button
    tv2_head: place(1, 626, 100, 1880, 230),
    tv2_sub: place(1, 607, 521, 1880, 651),
    ...each(['tv2_laurel_l', 'tv2_star_1', 'tv2_star_2', 'tv2_star_3', 'tv2_star_4', 'tv2_star_5', 'tv2_note', 'tv2_laurel_r'], place(1, 619, 800, 1880, 880)),
    ...each(['tv2_pill', 'tv2_pill_text_1'], place(0.85, 582, 2177, 1880, 1140)),
    // the button with its dot field and sparkles over the phone's corner, left
    ...each(['tv2_dots_faint', 'tv2_dots', 'tv2_spark_1', 'tv2_spark_2'], BUTTON_PLACE),
    ...each(['tv2_btn_base', 'tv2_btn_rim', 'tv2_btn_groove', 'tv2_btn_well', 'tv2_btn_ring', 'tv2_btn_face', 'tv2_btn_icon'], BUTTON_PLACE),
  },
  tapveil_3: {
    ...macBands('tv3', 'cloud'),
    // the headline left, the phone right, hanging from the top with its foot in the cloud
    tv3_head: place(1, 607, 1514, 760, 290),
    tv3_phone: place(0.72, 605, 1477, 1960, 1380),
    // the dome rises behind the left big bump, under the headline as on the iPhone; centred on
    // the board it lay over the phone's screen. Its ends stay behind the cloud (x 116 and 1541).
    tv3_dome: place(1.3, DOME_C.x, 2080, 805, 1057),
    tv3_cloud_l: cloudPiece(0), tv3_cloud_m: cloudPiece(1), tv3_cloud_r: cloudPiece(2),
    ...each(['tv3_movies_icon', 'tv3_movies_word'], place(1, 201.5, 2622, MAC.w / 6, MAC.h)),
    ...each(['tv3_live_tag', 'tv3_live_text', 'tv3_sports'], place(1, 608, 2622, MAC.w / 2, MAC.h)),
    ...each(['tv3_music_icon', 'tv3_music_word'], place(1, 1057, 2622, (MAC.w * 5) / 6, MAC.h)),
  },
  tapveil_4: { ...macBands('tv4', 'list'), tv4_head: place(1, 607, 69, 760, 530), tv4_phone: PHONE_RIGHT(704) },
  tapveil_5: {
    ...macBands('tv5', 'list'),
    tv5_head: place(1, 603, 69, 760, 607),
    // the glow and the ping card move with the phone
    tv5_glow: PHONE_RIGHT(560), tv5_phone: PHONE_RIGHT(560), tv5_ping: PHONE_RIGHT(560),
  },
};

function build() {
  const boards = [board1(), board2(), board3(), board4(), board5()];
  for (const b of boards) b.deviceSets = { mac: macLayout(b, MAC_PLACES[b.id]) };
  return boards;
}

build();
await measureWanted();
fits.length = 0;
const projectData = build();
// how each text box's lines land against the reference's ink ends
for (const [id, ls, rows] of fits) console.log(id.padEnd(10), 'tracking', String(ls).padEnd(7), rows.join(' | '));

writeTemplate('tapveil-vpn', {
  id: 'template_tapveil_vpn',
  name: 'Tapveil VPN',
  description: 'App Store & Play Store screenshots for a VPN, proxy, privacy, secure browsing or streaming unblock app. Deep blue to violet boards that fade to lavender, with wide Unbounded headlines. Five boards: a 3D phone tipped far back under two laurel badges, its corner running on into the next board; a big power button over that corner with a five star rating, a halftone dot field and a start button; a phone hanging from the top over a white cloud of streaming categories; a phone with the locations list under a three line headline; and the speed test with its ping card lifted out of the screen. The backgrounds (a gradient on each board, with a shade at the top, a light at the bottom and soft glows), the badges, rating, laurels, stars, the power button, the start button, the cloud, the categories and the ping card are shapes and text, so their colours and words change in the editor. The screens in the phones are pictures: swap them for your own. The user count, rating and ping are samples, marked in the layer names. On a Mac the words stand beside the phones, the first phone still runs on under the power button, and the cloud runs across the whole board.',
  previewImage: '/data/projects/previews/tapveil-vpn.jpg',
  timestamp: '2026-12-20T00:00:00.000Z',
  projectData,
});
