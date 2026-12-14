// Gildpop AI Art: 5 boards. node gildpop.mjs
// An AI art game: heavy Plus Jakarta Sans headlines with one word on a pop pink pill (and one in
// Pacifico script on the first board), oil paintings in gilt and gallery frames, orange vote flames
// and gold point stars. Board 1 hangs a painting on a painted floral wallpaper under a level bar,
// a rival's card and a 1st place seal; board 2 an empty canvas in a carved frame with the paint
// button glowing, before a dark gallery wall and two visitors; board 3 a painting coming through
// under a prompt sheet, and an arrow that carries on to board 4, where the painting is framed
// above a sheet of frames to pick; board 5 two framed paintings in a vote and the week's top
// artists. Cards, sheets, chips, pills, buttons, the level bar, the seal, the colour wheel, the
// pointing hand and the visitors are shapes and text; the paintings, frames, stars, flames,
// medals and the wallpaper are pictures.
import { createRequire } from 'module';
import { text, rect, circle, vec, image, art, board, group, spin, writeTemplate } from './lib.mjs';
const require = createRequire(import.meta.url);
const { fromRoot } = require('../paths.js');
const { chromium } = fromRoot('playwright');

const W = 1206, CX = 603;
const INK = '#16121A', WHITE = '#FFFFFF';
const PINK = '#FF4FA3', PINK_G = { color1: '#FF86C4', color2: '#F0338E', angle: 180 }, PINK_LIP = '#A51C60';
const GOLD_G = { color1: '#FFE58A', color2: '#F3B41A', angle: 180 };
const SANS = 'Plus Jakarta Sans', SCRIPT = 'Pacifico';
const TRACK = -0.035; // headline tracking, in em
const frames = (n) => `/elements/images/frames/frame-${n}.png`;
const paint = (n) => `/elements/images/paintings/painting-${n}.jpg`;
const obj = (n) => `/elements/images/objects/object-${n}.png`;
const own = (n) => `/data/projects/gildpop-${n}.jpg`;

// ---------------------------------------------------------------- measuring
// Text is placed from advance widths and font metrics read in Chromium with the real fonts. The
// layout runs twice: once to learn which strings it needs, then with their measurements.
const cache = new Map(), wanted = new Map();
const M = (family, weight, size, ls, t) => {
  const k = JSON.stringify([family, weight, size, ls, t]);
  if (cache.has(k)) return cache.get(k);
  wanted.set(k, [family, weight, size, ls, t]);
  return { w: t.length * size * 0.55, asc: size * 0.95, desc: size * 0.25 };
};
async function measureWanted() {
  const css = 'https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@500;600;700;800&family=Pacifico&display=block';
  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.setContent(`<link rel="stylesheet" href="${css}">`, { waitUntil: 'networkidle' });
  const items = [...wanted.values()];
  const res = await page.evaluate(async (items) => {
    for (const f of ['800 100px "Plus Jakarta Sans"', '700 100px "Plus Jakarta Sans"', '600 100px "Plus Jakarta Sans"', '500 100px "Plus Jakarta Sans"', '400 100px Pacifico']) {
      await document.fonts.load(f, 'Ag');
      if (!document.fonts.check(f, 'Ag')) throw new Error('font did not load: ' + f);
    }
    const c = document.createElement('canvas').getContext('2d');
    return items.map(([fam, w, size, ls, t]) => {
      c.font = `${w} ${size}px "${fam}"`;
      c.letterSpacing = `${ls * size}px`;
      const m = c.measureText(t);
      return { w: m.width, asc: m.fontBoundingBoxAscent, desc: m.fontBoundingBoxDescent };
    });
  }, items);
  await browser.close();
  [...wanted.keys()].forEach((k, i) => cache.set(k, res[i]));
}

// A text box centres its lines: a line's baseline sits (ascent - descent) / 2 below the box's middle.
const placeText = (o) => {
  const { family = SANS, weight = 800, size, ls = 0, t } = o;
  const m = M(family, weight, size, ls, t);
  const H = Math.ceil(size * (o.boxK || 1.5));
  const mid = (m.asc - m.desc) / 2;
  const w = o.w ?? m.w + (o.extra || 48);
  let x = o.x;
  if (o.align === 'center') x = o.cx - w / 2;
  if (o.align === 'right') x = o.right - w;
  return text({
    id: o.id, name: o.name, content: t, font: family, weight, size, lh: 1, color: o.color || WHITE,
    align: o.align || 'left', x: o.align ? x : x - 2, y: o.base - mid - H / 2, w, h: H,
    ls: ls ? Math.round(ls * size * 0.3 * 100) / 100 : undefined, group: o.group, outline: o.outline, rot: o.rot,
  });
};

// A pill: a pink capsule with a hard lip and a shine, and its word in ink. Turned as one piece.
function pill(id, g, x, base, t, size, { tilt = 0, color = INK } = {}) {
  const m = M(SANS, 800, size, TRACK, t);
  const padX = size * 0.3, h = size * 1.1, w = m.w + padX * 2 - size * 0.035;
  const cy = base - size * 0.36, y = cy - h / 2;
  const els = [
    rect({ id: id + '_pill', name: 'Pill', x, y, w, h, radius: h / 2, fill: PINK, gradient: PINK_G, shadow: { x: 0, y: Math.round(size * 0.07), blur: 0, color: PINK_LIP }, group: g }),
    rect({ id: id + '_shine', name: 'Pill shine', x: x + h * 0.32, y: y + h * 0.1, w: w - h * 0.64, h: h * 0.22, radius: h * 0.11, fill: 'rgba(255,255,255,0.32)', group: g }),
    placeText({ id: id + '_text', name: 'Headline, on the pill', t, size, ls: TRACK, color, x: x + padX, base, group: g }),
  ];
  if (tilt) spin(els, x + w / 2, cy, tilt);
  return { els, w };
}

// One headline line of segments, centred on cx. A segment is ['sans' | 'script' | 'pill', words, size].
function headLine(id, g, segs, base, { color = WHITE, cx = CX, tilt = 0 } = {}) {
  const space = (size) => M(SANS, 800, size, TRACK, ' ').w;
  const widths = segs.map(([kind, t, size]) => {
    if (kind === 'pill') return M(SANS, 800, size, TRACK, t).w + size * 0.6 - size * 0.035;
    if (kind === 'script') return M(SCRIPT, 400, size, 0, t).w;
    return M(SANS, 800, size, TRACK, t).w;
  });
  const gaps = segs.map((s, i) => (i < segs.length - 1 ? space(segs[i][2]) * (segs[i + 1][0] === 'script' ? 1.7 : segs[i][0] === 'pill' || segs[i + 1][0] === 'pill' ? 1.15 : 1) : 0));
  const total = widths.reduce((a, b) => a + b, 0) + gaps.reduce((a, b) => a + b, 0);
  let x = cx - total / 2;
  const out = [];
  segs.forEach(([kind, t, size], i) => {
    if (kind === 'pill') out.push(...pill(`${id}_${i + 1}`, g, x, base, t, size, { tilt }).els);
    else if (kind === 'script') out.push(placeText({ id: `${id}_${i + 1}`, name: 'Headline, script', family: SCRIPT, weight: 400, size, t, color, x, base, extra: size * 0.5, boxK: 1.85, group: g }));
    else out.push(placeText({ id: `${id}_${i + 1}`, name: 'Headline', t, size, ls: TRACK, color, x, base, group: g }));
    x += widths[i] + gaps[i];
  });
  return out;
}

// ---------------------------------------------------------------- shared shapes
const SPARK = 'star-sparkle4';
const sparkle = (id, g, x, y, s, fill = WHITE, opacity) => vec({ id, name: 'Sparkle', lib: SPARK, x, y, w: s, h: s, fill, opacity, group: g });

// a framed painting: the painting under the frame's opening, then the frame, turned together
const HOLES = {
  'gilt-baroque': { size: [1463, 1798], hole: [0.1606, 0.1318, 0.8401, 0.8682] },
  'gilt-classic': { size: [1452, 1810], hole: [0.1336, 0.1083, 0.8664, 0.8917] },
  'gallery-black': { size: [1432, 1832], hole: [0.1927, 0.1512, 0.8073, 0.8488] },
};
function framed(id, g, kind, x, y, w, { picture, canvas, rot = 0, shadow, tuck = 8 } = {}) {
  const f = HOLES[kind], h = (w * f.size[1]) / f.size[0];
  const [l, t, r, b] = f.hole;
  const px = x + l * w - tuck, py = y + t * h - tuck, pw = (r - l) * w + tuck * 2, ph = (b - t) * h + tuck * 2;
  const els = [];
  if (picture) els.push(image({ id: id + '_painting', name: 'Painting (picture)', src: picture, x: px, y: py, w: pw, h: ph, fit: 'cover', group: g }));
  if (canvas) els.push(rect({ id: id + '_canvas', name: 'Blank canvas', x: px, y: py, w: pw, h: ph, fill: '#DEDCD5', gradient: { color1: '#E6E4DE', color2: '#CBC9C2', angle: 180 }, group: g }));
  els.push(image({ id: id + '_frame', name: 'Frame (picture)', src: frames(kind), x, y, w, h, shadow: shadow || { x: 0, y: 34, blur: 64, color: 'rgba(0,0,0,0.5)' }, group: g }));
  if (rot) spin(els, x + w / 2, y + h / 2, rot);
  return { els, box: { x, y, w, h }, inner: { x: px + tuck, y: py + tuck, w: pw - tuck * 2, h: ph - tuck * 2 } };
}

// the colour wheel button: eight wedges in a white ring
const WHEEL = ['#FF4D4D', '#FF9A2E', '#FFD93D', '#7BD84A', '#2EC4B6', '#3E7BFA', '#8B5CF6', '#F25BC8'];
function wheel(id, g, x, y, d) {
  const els = [circle({ id: id + '_ring', name: 'Colour wheel', x: x - d * 0.08, y: y - d * 0.08, w: d * 1.16, h: d * 1.16, fill: WHITE, shadow: { x: 0, y: 6, blur: 14, color: 'rgba(0,0,0,0.35)' }, group: g })];
  WHEEL.forEach((c, i) => {
    const a0 = (i / 8) * Math.PI * 2 - Math.PI / 2, a1 = ((i + 1) / 8) * Math.PI * 2 - Math.PI / 2;
    const p = (a) => `${(50 + 50 * Math.cos(a)).toFixed(2)} ${(50 + 50 * Math.sin(a)).toFixed(2)}`;
    els.push(vec({ id: `${id}_w${i + 1}`, name: 'Colour wheel', path: `M50 50 L${p(a0)} A50 50 0 0 1 ${p(a1)} Z`, viewBox: '0 0 100 100', x, y, w: d, h: d, fill: c, group: g }));
  });
  return els;
}

// a small dark square button with a frame drawn on it, edged in pink
function frameButton(id, g, x, y, s) {
  return [
    rect({ id: id + '_bg', name: 'Frame button', x, y, w: s, h: s, radius: s * 0.26, fill: '#2B2B30', stroke: PINK, sw: Math.round(s * 0.07), shadow: { x: 0, y: 8, blur: 18, color: 'rgba(0,0,0,0.35)' }, group: g }),
    rect({ id: id + '_glyph', name: 'Frame button', x: x + s * 0.27, y: y + s * 0.24, w: s * 0.46, h: s * 0.52, radius: s * 0.05, fill: 'rgba(255,255,255,0)', stroke: WHITE, sw: Math.round(s * 0.08), group: g }),
    rect({ id: id + '_glyph_in', name: 'Frame button', x: x + s * 0.39, y: y + s * 0.37, w: s * 0.22, h: s * 0.26, radius: s * 0.02, fill: '#E8A06A', group: g }),
  ];
}

// the image button: a pink tile with a sun over two hills
const HILLS = 'M8 82 L36 46 L54 66 L66 54 L92 82 Z';
function imageTile(id, g, x, y, s, { round = false } = {}) {
  return [
    (round ? circle : rect)({ id: id + '_bg', name: 'Paint button', x, y, w: s, h: s, ...(round ? {} : { radius: s * 0.27 }), fill: PINK, gradient: PINK_G, stroke: WHITE, sw: Math.round(s * 0.045), shadow: { x: 0, y: 10, blur: 24, color: 'rgba(120,10,60,0.4)' }, group: g }),
    rect({ id: id + '_pic', name: 'Paint button', x: x + s * 0.24, y: y + s * 0.26, w: s * 0.52, h: s * 0.46, radius: s * 0.08, fill: WHITE, group: g }),
    vec({ id: id + '_hills', name: 'Paint button', path: HILLS, viewBox: '0 0 100 100', x: x + s * 0.27, y: y + s * 0.28, w: s * 0.46, h: s * 0.42, fill: PINK, group: g }),
    circle({ id: id + '_sun', name: 'Paint button', x: x + s * 0.52, y: y + s * 0.33, w: s * 0.11, h: s * 0.11, fill: '#FFC93C', group: g }),
  ];
}

// the pointing hand: white with an ink edge and the lines of the folded fingers
const HAND = 'M36 8 C31 8 28 12 28 17 L28 56 L22 50 C18 46 11 46 8 51 C5 55 6 60 9 64 L27 90 C31 96 37 100 45 100 L64 100 C77 100 86 91 86 78 L86 55 C86 50 82 47 78 47 C75 47 72 49 71 52 L71 50 C71 45 67 42 63 42 C60 42 57 44 56 47 L56 45 C56 40 52 37 48 37 C46 37 45 38 44 39 L44 17 C44 12 41 8 36 8 Z';
function pointer(id, g, x, y, s, rot = 0) {
  const els = [
    vec({ id: id + '_hand', name: 'Pointing hand', path: HAND, viewBox: '0 0 100 108', x, y, w: s, h: s * 1.08, fill: WHITE, stroke: INK, sw: Math.max(5, Math.round(s * 0.045)), shadow: { x: 4, y: 10, blur: 16, color: 'rgba(0,0,0,0.35)' }, group: g }),
    vec({ id: id + '_lines', name: 'Pointing hand', path: 'M44 40 L44 62 M56 47 L56 66 M71 52 L71 68', viewBox: '0 0 100 108', strokeOnly: true, baseStroke: 4, sw: Math.max(4, Math.round(s * 0.04)), x, y, w: s, h: s * 1.08, fill: INK, group: g }),
  ];
  if (rot) spin(els, x + s / 2, y + s * 0.54, rot);
  return els;
}

// a gallery visitor seen from behind, out of focus
const VISITOR = 'M50 4 C63 4 71 15 71 29 C71 40 66 48 60 52 C79 56 95 67 100 82 L100 100 L0 100 L0 82 C5 67 21 56 40 52 C34 48 29 40 29 29 C29 15 37 4 50 4 Z';
const visitor = (id, g, x, y, w, h, fill, blur, extra = {}) => vec({ id, name: 'Visitor', path: VISITOR, viewBox: '0 0 100 100', x, y, w, h, fill, blur, group: g, ...extra });

// a coin for prices
const coin = (id, g, x, y, d) => [
  circle({ id: id + '_c', name: 'Coin', x, y, w: d, h: d, fill: '#F3B41A', gradient: GOLD_G, group: g }),
  circle({ id: id + '_r', name: 'Coin', x: x + d * 0.2, y: y + d * 0.2, w: d * 0.6, h: d * 0.6, fill: 'rgba(255,255,255,0)', stroke: '#C98A0C', sw: Math.max(2, Math.round(d * 0.08)), group: g }),
];

// the back arrow and the close cross of a sheet's header
const BACK = 'M16 50 H84 M16 50 L40 26 M16 50 L40 74';
const CROSS = 'M28 28 L72 72 M72 28 L28 72';
function sheetHeader(id, g, top, title) {
  return [
    vec({ id: id + '_back', name: 'Back', path: BACK, viewBox: '0 0 100 100', strokeOnly: true, baseStroke: 6, sw: 6, x: 103, y: top + 34, w: 58, h: 58, fill: WHITE, group: g }),
    placeText({ id: id + '_title', name: 'Sheet title', t: title, weight: 700, size: 50, align: 'center', cx: CX, w: 700, base: top + 80, group: g }),
    circle({ id: id + '_close_bg', name: 'Close', x: 1027, y: top + 22, w: 84, h: 84, fill: '#2A2A2F', group: g }),
    vec({ id: id + '_close', name: 'Close', path: CROSS, viewBox: '0 0 100 100', strokeOnly: true, baseStroke: 6, sw: 6, x: 1041, y: top + 36, w: 56, h: 56, fill: WHITE, group: g }),
  ];
}

// ---------------------------------------------------------------- the boards
function build() {
  // ======================================================= board 1: turn AI art into a game
  const g1h = group('gp1_head', 'Headline'), g1l = group('gp1_level', 'Level bar'), g1c = group('gp1_rival', 'Rival card');
  const g1f = group('gp1_framed', 'Framed painting'), g1v = group('gp1_votes', 'Vote flames'), g1p = group('gp1_points', 'Point stars');
  const g1r = group('gp1_rank', 'Rank seal'), g1s = group('gp1_shade', 'Wallpaper shade');
  const art1 = framed('gp1_art', g1f, 'gilt-classic', 113, 1080, 980, { picture: paint('cypress-sunset'), rot: -1.5, shadow: { x: 0, y: 40, blur: 80, color: 'rgba(0,0,0,0.65)' } });
  const card = [
    rect({ id: 'gp1_card', name: 'Card', x: 862, y: 760, w: 300, h: 404, radius: 34, fill: '#0E0F12', stroke: 'rgba(255,255,255,0.14)', sw: 3, shadow: { x: 0, y: 24, blur: 50, color: 'rgba(0,0,0,0.6)' }, group: g1c }),
    image({ id: 'gp1_card_art', name: 'Rival painting (picture)', src: paint('avatar-2'), x: 880, y: 778, w: 264, h: 290, radius: 22, fit: 'cover', group: g1c }),
    art({ id: 'gp1_card_flame', name: 'Flame (3D picture)', src: obj('flame'), x: 900, y: 1084, h: 58, group: g1c }),
    placeText({ id: 'gp1_card_votes', name: 'Votes (sample)', t: '1.2K', size: 44, base: 1130, x: 948, group: g1c }),
  ];
  spin(card, 1012, 962, 7);
  const b1 = board({
    id: 'gildpop_1', name: 'Turn AI art into a game', bg: '#1D2A22',
    elements: [
      image({ id: 'gp1_wallpaper', name: 'Floral wallpaper (painting)', src: own('wallpaper'), x: 0, y: 0, w: W, h: 2622, fit: 'cover' }),
      rect({ id: 'gp1_shade_top', name: 'Shade', x: 0, y: 0, w: W, h: 1260, fill: 'rgba(12,16,14,0)', gradient: { color1: 'rgba(12,16,14,0.9)', color2: 'rgba(12,16,14,0)', angle: 180 }, group: g1s }),
      rect({ id: 'gp1_shade_foot', name: 'Shade', x: 0, y: 1900, w: W, h: 722, fill: 'rgba(12,16,14,0)', gradient: { color1: 'rgba(12,16,14,0)', color2: 'rgba(12,16,14,0.72)', angle: 180 }, group: g1s }),
      ...headLine('gp1_l1', g1h, [['sans', 'Turn', 172], ['pill', 'AI', 172], ['sans', 'art', 172]], 318, { tilt: -4 }),
      ...headLine('gp1_l2', g1h, [['sans', 'into a', 172], ['script', 'game', 196]], 548),
      // the level bar
      art({ id: 'gp1_xp_star', name: 'Star (3D picture)', src: obj('star'), x: 196, y: 732, w: 80, group: g1l }),
      placeText({ id: 'gp1_xp', name: 'Points (sample)', t: '12,480', size: 58, base: 798, x: 290, group: g1l }),
      placeText({ id: 'gp1_lv', name: 'Level (sample)', t: 'Level 7', weight: 700, size: 40, base: 794, align: 'right', right: 840, w: 260, color: 'rgba(255,255,255,0.72)', group: g1l }),
      rect({ id: 'gp1_bar', name: 'Bar', x: 150, y: 840, w: 760, h: 66, radius: 33, fill: 'rgba(255,255,255,0.14)', stroke: WHITE, sw: 5, group: g1l }),
      rect({ id: 'gp1_bar_fill', name: 'Bar fill', x: 160, y: 850, w: 470, h: 46, radius: 23, fill: PINK, gradient: PINK_G, group: g1l }),
      rect({ id: 'gp1_bar_shine', name: 'Bar shine', x: 176, y: 856, w: 438, h: 12, radius: 6, fill: 'rgba(255,255,255,0.4)', group: g1l }),
      rect({ id: 'gp1_bar_mark', name: 'Bar marker', x: 612, y: 838, w: 30, h: 70, radius: 12, fill: '#FFD84D', stroke: INK, sw: 4, group: g1l }),
      ...card,
      // stars to the left, flames rising up the right
      ...art1.els,
      ...[[52, 1300, 96, -12], [168, 1470, 70, 8], [60, 1650, 84, 14], [190, 1820, 62, -6], [78, 1980, 100, 10], [222, 2110, 70, -14], [120, 2250, 82, 4]].map(([x, y, w, r], i) => art({ id: `gp1_star_${i + 1}`, name: 'Star (3D picture)', src: obj('star'), x, y, w, rot: r, group: g1p })),
      ...pointer('gp1_tap', g1c, 846, 1124, 170, -26),
      ...[[935, 1150, 92, 8], [1035, 1290, 70, -6], [905, 1430, 104, 4], [1048, 1560, 80, 12], [955, 1700, 94, -8], [1062, 1850, 66, 6], [910, 1960, 86, -4], [1000, 2090, 74, 10]].map(([x, y, w, r], i) => art({ id: `gp1_flame_${i + 1}`, name: 'Flame (3D picture)', src: obj('flame'), x, y, w, rot: r, group: g1v })),
      ...[[300, 2240, 34], [880, 2230, 30], [420, 2420, 26], [790, 2440, 38], [355, 2350, 20]].map(([x, y, s], i) => sparkle(`gp1_spark_${i + 1}`, g1r, x, y, s, '#FFE9A8')),
      vec({ id: 'gp1_seal', name: 'Seal', lib: 'shape-scallop-seal', x: 468, y: 2200, w: 270, h: 270, fill: '#F7C531', gradient: GOLD_G, shadow: { x: 0, y: 16, blur: 34, color: 'rgba(0,0,0,0.5)' }, group: g1r }),
      placeText({ id: 'gp1_seal_text', name: 'Rank (sample)', t: '1st', size: 100, ls: -0.03, align: 'center', cx: CX, w: 240, base: 2370, color: INK, group: g1r }),
    ],
  });

  // ======================================================= board 2: from blank to brilliant
  const g2r = group('gp2_ratings', 'Ratings'), g2c = group('gp2_canvas', 'Blank canvas'), g2v = group('gp2_visitors', 'Visitors');
  const g2h = group('gp2_head', 'Headline'), g2d = group('gp2_decor', 'Stars and flames');
  const art2 = framed('gp2_art', g2c, 'gilt-baroque', 233, 600, 740, { canvas: true });
  const inner2 = art2.inner;
  const laurels = (id, cx) => [
    vec({ id: id + '_l', name: 'Laurel', lib: 'laurel-bold-left', x: cx - 230, y: 140, w: 72, h: 178, fill: WHITE, group: g2r }),
    vec({ id: id + '_r', name: 'Laurel', lib: 'laurel-bold-right', x: cx + 158, y: 140, w: 72, h: 178, fill: WHITE, group: g2r }),
  ];
  const STAR = 'M50 4 L61.8 35.6 L95.6 37.1 L69 58.1 L78.2 90.6 L50 72 L21.8 90.6 L31 58.1 L4.4 37.1 L38.2 35.6 Z';
  const b2 = board({
    id: 'gildpop_2', name: 'From blank to brilliant', bg: '#222325', gradient: { color1: '#4A4B4E', color2: '#121314', angle: 180 },
    elements: [
      circle({ id: 'gp2_spot', name: 'Spotlight', x: 83, y: 420, w: 1040, h: 1040, fill: '#FFFFFF', opacity: 0.1, blur: 170 }),
      ...laurels('gp2_lau1', 330),
      placeText({ id: 'gp2_players', name: 'Players (sample)', t: '50K+', size: 118, ls: -0.04, align: 'center', cx: 330, w: 320, base: 252, group: g2r }),
      placeText({ id: 'gp2_players_label', name: 'Badge text', t: 'daily artists', weight: 700, size: 38, align: 'center', cx: 330, w: 320, base: 306, group: g2r }),
      ...laurels('gp2_lau2', 876),
      placeText({ id: 'gp2_rating', name: 'Rating (sample)', t: '4.9', size: 118, ls: -0.04, align: 'center', cx: 876, w: 320, base: 252, group: g2r }),
      ...[0, 1, 2, 3, 4].map((i) => vec({ id: `gp2_rstar_${i + 1}`, name: 'Star', path: STAR, viewBox: '0 0 100 100', x: 876 - 112 + i * 46, y: 272, w: 40, h: 40, fill: '#FFD84D', group: g2r })),
      ...art2.els,
      circle({ id: 'gp2_glow', name: 'Glow', x: CX - 200, y: 860, w: 400, h: 400, fill: '#FFE066', opacity: 0.42, blur: 48, group: g2c }),
      circle({ id: 'gp2_ring', name: 'Ring', x: CX - 150, y: 910, w: 300, h: 300, fill: 'rgba(255,255,255,0)', stroke: '#FFE14D', sw: 24, group: g2c }),
      ...imageTile('gp2_paint', g2c, CX - 78, 982, 156),
      ...wheel('gp2_wheel', g2c, inner2.x + 26, inner2.y + 26, 74),
      ...[[inner2.x + inner2.w - 120, inner2.y + 60, 40], [inner2.x + inner2.w - 70, inner2.y + 150, 22], [CX + 190, 900, 30], [CX - 230, 1250, 26]].map(([x, y, s], i) => sparkle(`gp2_spark_${i + 1}`, g2c, x, y, s)),
      art({ id: 'gp2_flame', name: 'Flame (3D picture)', src: obj('flame'), x: 128, y: 870, w: 88, rot: -10, group: g2d }),
      art({ id: 'gp2_star', name: 'Star (3D picture)', src: obj('star'), x: 120, y: 1380, w: 86, rot: -8, group: g2d }),
      circle({ id: 'gp2_star_glow', name: 'Glow', x: 960, y: 520, w: 150, h: 150, fill: '#FFB347', opacity: 0.5, blur: 30, group: g2d }),
      art({ id: 'gp2_star_top', name: 'Star (3D picture)', src: obj('star'), x: 990, y: 548, w: 92, rot: 10, group: g2d }),
      visitor('gp2_visitor_l', g2v, -110, 1430, 700, 820, '#0A0A0B', 9),
      visitor('gp2_visitor_r', g2v, 690, 1360, 640, 760, '#0D0D0F', 9),
      circle({ id: 'gp2_visitor_bun', name: 'Visitor', x: 940, y: 1300, w: 150, h: 130, fill: '#0D0D0F', blur: 9, group: g2v }),
      ...frameButton('gp2_frames', g2c, 924, 1150, 86),
      ...headLine('gp2_l1', g2h, [['sans', 'From blank', 168]], 2118),
      ...headLine('gp2_l2', g2h, [['sans', 'to', 168], ['pill', 'brilliant', 168]], 2350, { tilt: -3 }),
    ],
  });

  // ======================================================= board 3: dream it, paint it
  const g3h = group('gp3_head', 'Headline'), g3c = group('gp3_canvas', 'Painting in progress'), g3s = group('gp3_sheet', 'Prompt sheet');
  const g3a = group('gp3_arrow', 'Arrow'), g3v = group('gp3_visitor', 'Visitor');
  const SAMPLE_PROMPT = 'Blood oranges painted\nin oils, morning light';
  const chips = [['Oil paint', true], ['Watercolor', false], ['Pop art', false]];
  let chipX = 93;
  const chipEls = chips.flatMap(([t, on], i) => {
    const w = M(SANS, 700, 40, 0, t).w + 76;
    const x = chipX;
    chipX += w + 18;
    return [
      rect({ id: `gp3_chip_${i + 1}`, name: on ? 'Style chip, picked' : 'Style chip', x, y: 2400, w, h: 88, radius: 44, fill: on ? PINK : 'rgba(255,255,255,0)', ...(on ? { gradient: PINK_G } : { stroke: 'rgba(255,255,255,0.5)', sw: 3 }), group: g3s }),
      placeText({ id: `gp3_chip_${i + 1}_text`, name: 'Style chip text', t, weight: 700, size: 40, align: 'center', cx: x + w / 2, w, base: 2458, color: on ? INK : WHITE, group: g3s }),
    ];
  });
  // the arrow: drawn from this board into the next, its head pointing at the frame there
  const ax = 870, ay = 470, aw = 720, ah = 470;
  const shaft = 'M70 380 C190 120 390 40 560 150';
  const E = [560, 150], C2 = [390, 40];
  const dl = Math.hypot(E[0] - C2[0], E[1] - C2[1]), d = [(E[0] - C2[0]) / dl, (E[1] - C2[1]) / dl], n = [-d[1], d[0]];
  const tip = [E[0] + d[0] * 82, E[1] + d[1] * 82], b1p = [E[0] - n[0] * 66 - d[0] * 8, E[1] - n[1] * 66 - d[1] * 8], b2p = [E[0] + n[0] * 66 - d[0] * 8, E[1] + n[1] * 66 - d[1] * 8];
  const head = `M${tip[0].toFixed(1)} ${tip[1].toFixed(1)} L${b1p[0].toFixed(1)} ${b1p[1].toFixed(1)} Q${(E[0] - d[0] * 2).toFixed(1)} ${(E[1] - d[1] * 2).toFixed(1)} ${b2p[0].toFixed(1)} ${b2p[1].toFixed(1)} Z`;
  const b3 = board({
    id: 'gildpop_3', name: 'Dream it paint it', bg: '#CFCFCB', gradient: { color1: '#D9D9D5', color2: '#C2C3BE', angle: 180 },
    elements: [
      visitor('gp3_visitor', g3v, -360, 1250, 640, 780, '#141416', 16, { opacity: 0.55 }),
      ...headLine('gp3_l1', g3h, [['sans', 'Dream it', 196]], 330, { color: INK }),
      ...headLine('gp3_l2', g3h, [['pill', 'paint it', 196]], 566, { tilt: -3 }),
      rect({ id: 'gp3_board', name: 'Canvas', x: 291, y: 720, w: 624, h: 900, radius: 8, fill: '#F7F5F0', shadow: { x: 0, y: 34, blur: 64, color: 'rgba(40,40,35,0.28)' }, group: g3c }),
      image({ id: 'gp3_loading', name: 'Painting coming through (picture)', src: own('loading'), x: 305, y: 734, w: 596, h: 872, radius: 3, fit: 'cover', group: g3c }),
      circle({ id: 'gp3_spark_glow', name: 'Glow', x: CX - 110, y: 1020, w: 220, h: 220, fill: '#FFFFFF', opacity: 0.55, blur: 34, group: g3c }),
      sparkle('gp3_spark_mid', g3c, CX - 62, 1068, 124),
      sparkle('gp3_spark_mid2', g3c, CX + 52, 1040, 46),
      rect({ id: 'gp3_status_bg', name: 'Status backing', x: 343, y: 1376, w: 520, h: 170, radius: 40, fill: 'rgba(20,16,22,0.42)', group: g3c }),
      placeText({ id: 'gp3_painting', name: 'Status', t: 'Painting your idea', weight: 700, size: 42, align: 'center', cx: CX, w: 560, base: 1448, group: g3c }),
      rect({ id: 'gp3_track', name: 'Progress track', x: 393, y: 1490, w: 420, h: 22, radius: 11, fill: 'rgba(255,255,255,0.5)', group: g3c }),
      rect({ id: 'gp3_progress', name: 'Progress', x: 393, y: 1490, w: 286, h: 22, radius: 11, fill: WHITE, group: g3c }),
      art({ id: 'gp3_star', name: 'Star (3D picture)', src: obj('star'), x: 318, y: 748, w: 70, rot: -8, group: g3c }),
      ...[[200, 860, 30], [150, 1040, 22], [244, 1200, 36]].map(([x, y, s], i) => sparkle(`gp3_spark_${i + 1}`, g3c, x, y, s)),
      ...imageTile('gp3_paint', g3c, 994, 1030, 150, { round: true }),
      // the arrow carries on onto board 4
      vec({ id: 'gp3_arrow_shaft', name: 'Arrow', path: shaft, viewBox: `0 0 ${aw} ${ah}`, strokeOnly: true, baseStroke: 46, sw: 46, x: ax, y: ay, w: aw, h: ah, fill: WHITE, shadow: { x: 0, y: 14, blur: 26, color: 'rgba(40,40,35,0.25)' }, span: true, group: g3a }),
      vec({ id: 'gp3_arrow_head', name: 'Arrow', path: head, viewBox: `0 0 ${aw} ${ah}`, x: ax, y: ay, w: aw, h: ah, fill: WHITE, shadow: { x: 0, y: 14, blur: 26, color: 'rgba(40,40,35,0.25)' }, span: true, group: g3a }),
      // the prompt sheet
      rect({ id: 'gp3_sheet', name: 'Sheet', x: 53, y: 1792, w: 1100, h: 920, radius: 64, fill: '#0E0E10', shadow: { x: 0, y: -12, blur: 50, color: 'rgba(0,0,0,0.25)' }, group: g3s }),
      ...sheetHeader('gp3_sheet', g3s, 1800, 'Describe your idea'),
      rect({ id: 'gp3_input', name: 'Prompt box', x: 93, y: 1948, w: 1020, h: 410, radius: 46, fill: '#000000', stroke: '#35353B', sw: 4, group: g3s }),
      text({ id: 'gp3_prompt', name: 'Prompt (sample)', content: SAMPLE_PROMPT, font: SANS, weight: 600, size: 52, lh: 1.28, color: WHITE, x: 133, y: 1990, w: 780, group: g3s }),
      circle({ id: 'gp3_send', name: 'Send', x: 974, y: 1984, w: 112, h: 112, fill: PINK, gradient: PINK_G, group: g3s }),
      vec({ id: 'gp3_send_arrow', name: 'Send', lib: 'icon-arrow-forward', x: 1000, y: 2010, w: 60, h: 60, fill: INK, sw: 7, group: g3s }),
      ...chipEls,
    ],
  });

  // ======================================================= board 4: frame it your way
  const g4h = group('gp4_head', 'Headline'), g4f = group('gp4_framed', 'Framed painting'), g4l = group('gp4_label', 'Wall label'), g4s = group('gp4_sheet', 'Frames sheet');
  const art4 = framed('gp4_art', g4f, 'gilt-baroque', 213, 724, 780, { picture: paint('blood-oranges'), shadow: { x: 0, y: 48, blur: 64, color: 'rgba(45,38,30,0.4)' } });
  const in4 = art4.inner;
  const TILES = [['Gallery white', 'white', 'Free'], ['Ink black', 'black', '120'], ['Light oak', 'oak', '150'], ['Plum', 'plum', '150']];
  const ROW2 = [['Walnut', 'walnut'], ['Sage', 'sage'], ['Navy', 'navy'], ['Gold', 'gold']];
  const tw = 248, tg = 16, tx0 = 83, ty = 2102;
  const tileEls = TILES.flatMap(([label, file, price], i) => {
    const x = tx0 + i * (tw + tg);
    const pic = rect({ id: `gp4_tile_${i + 1}`, name: 'Frame tile', x, y: ty, w: tw, h: 300, fill: '#F4F3EF', group: g4s });
    Object.assign(pic, { borderRadiusType: 'individual', borderRadiusTopLeft: 26, borderRadiusTopRight: 26, borderRadiusBottomLeft: 0, borderRadiusBottomRight: 0 });
    const foot = rect({ id: `gp4_tile_${i + 1}_foot`, name: 'Frame tile', x, y: ty + 300, w: tw, h: 100, fill: '#2B2B30', group: g4s });
    Object.assign(foot, { borderRadiusType: 'individual', borderRadiusTopLeft: 0, borderRadiusTopRight: 0, borderRadiusBottomLeft: 26, borderRadiusBottomRight: 26 });
    const els = [
      pic,
      image({ id: `gp4_tile_${i + 1}_corner`, name: 'Frame corner (picture)', src: frames('corner-' + file), x, y: ty, w: tw, h: 300, fit: 'cover', group: g4s }),
      rect({ id: `gp4_tile_${i + 1}_fade`, name: 'Fade', x, y: ty, w: tw, h: 130, fill: 'rgba(244,243,239,0)', gradient: { color1: '#F4F3EF', color2: 'rgba(244,243,239,0)', angle: 180 }, group: g4s }),
      placeText({ id: `gp4_tile_${i + 1}_label`, name: 'Frame name', t: label, weight: 700, size: 32, align: 'center', cx: x + tw / 2, w: tw, base: ty + 56, color: '#2B2B30', group: g4s }),
      foot,
    ];
    if (price === 'Free') els.push(placeText({ id: `gp4_tile_${i + 1}_price`, name: 'Price', t: 'Free', weight: 700, size: 36, x: x + 24, base: ty + 364, group: g4s }));
    else els.push(...coin(`gp4_tile_${i + 1}_coin`, g4s, x + 22, ty + 330, 42), placeText({ id: `gp4_tile_${i + 1}_price`, name: 'Price (sample)', t: price, weight: 700, size: 36, x: x + 76, base: ty + 364, group: g4s }));
    return els;
  });
  const SHEET_END = 2672;
  const row2 = ROW2.flatMap(([label], i) => {
    const x = tx0 + i * (tw + tg), y = ty + 430;
    const pic = rect({ id: `gp4_tile2_${i + 1}`, name: 'Frame tile', x, y, w: tw, h: SHEET_END - y, fill: '#F4F3EF', group: g4s });
    Object.assign(pic, { borderRadiusType: 'individual', borderRadiusTopLeft: 26, borderRadiusTopRight: 26, borderRadiusBottomLeft: 0, borderRadiusBottomRight: 0 });
    return [
      pic,
      placeText({ id: `gp4_tile2_${i + 1}_label`, name: 'Frame name', t: label, weight: 700, size: 32, align: 'center', cx: x + tw / 2, w: tw, base: y + 56, color: '#2B2B30', group: g4s }),
    ];
  });
  const sheet4 = rect({ id: 'gp4_sheet', name: 'Sheet', x: 53, y: 1930, w: 1100, h: SHEET_END - 1930, fill: '#0E0E10', shadow: { x: 0, y: -12, blur: 50, color: 'rgba(0,0,0,0.25)' }, group: g4s });
  Object.assign(sheet4, { borderRadiusType: 'individual', borderRadiusTopLeft: 64, borderRadiusTopRight: 64, borderRadiusBottomLeft: 0, borderRadiusBottomRight: 0 });
  const b4 = board({
    id: 'gildpop_4', name: 'Frame it your way', bg: '#CFCFCB', gradient: { color1: '#D9D9D5', color2: '#C2C3BE', angle: 180 },
    elements: [
      ...headLine('gp4_l1', g4h, [['pill', 'Frame it', 196]], 322, { tilt: -3 }),
      ...headLine('gp4_l2', g4h, [['sans', 'your way', 196]], 560, { color: INK }),
      ...art4.els,
      ...wheel('gp4_wheel', g4f, in4.x + 24, in4.y + 24, 74),
      ...frameButton('gp4_frames', g4f, 912, 1541, 92),
      ...pointer('gp4_tap', g4f, 962, 1585, 176, -24),
      art({ id: 'gp4_star', name: 'Star (3D picture)', src: obj('star'), x: 80, y: 1300, w: 96, rot: -10, group: g4f }),
      rect({ id: 'gp4_label', name: 'Wall label', x: CX - 190, y: 1740, w: 380, h: 132, radius: 14, fill: '#F7F5F0', shadow: { x: 0, y: 6, blur: 16, color: 'rgba(40,34,26,0.18)' }, group: g4l }),
      placeText({ id: 'gp4_label_title', name: 'Title (sample)', t: 'Blood oranges', weight: 800, size: 38, align: 'center', cx: CX, w: 360, base: 1797, color: INK, group: g4l }),
      placeText({ id: 'gp4_label_medium', name: 'Medium (sample)', t: 'Oil on canvas', weight: 600, size: 28, align: 'center', cx: CX, w: 360, base: 1843, color: '#6B6862', group: g4l }),
      sheet4,
      ...sheetHeader('gp4_sheet', g4s, 1938, 'Frames'),
      ...tileEls,
      ...row2,
    ],
  });

  // ======================================================= board 5: win daily art battles
  const g5h = group('gp5_head', 'Headline'), g5t = group('gp5_theme', 'Theme'), g5b = group('gp5_battle', 'Battle'), g5l = group('gp5_board', 'Leaderboard');
  const left = framed('gp5_left', g5b, 'gilt-classic', 74, 844, 450, { picture: paint('portrait-teal'), rot: -7 });
  const right = framed('gp5_right', g5b, 'gallery-black', 682, 850, 450, { picture: paint('lavender-field'), rot: 7, tuck: 4 });
  const crown = [vec({ id: 'gp5_crown', name: 'Crown', lib: 'icon-crown', x: 244, y: 780, w: 112, h: 112, fill: '#FFD84D', shadow: { x: 0, y: 8, blur: 18, color: 'rgba(0,0,0,0.4)' }, group: g5b })];
  spin(crown, 299, 1124, -7);
  const voteChip = (id, x, votes) => [
    rect({ id: id + '_bg', name: 'Votes', x, y: 1470, w: 330, h: 96, radius: 48, fill: 'rgba(255,255,255,0.1)', stroke: 'rgba(255,255,255,0.22)', sw: 3, group: g5b }),
    art({ id: id + '_flame', name: 'Flame (3D picture)', src: obj('flame'), x: x + 30, y: 1482, h: 70, group: g5b }),
    placeText({ id: id + '_n', name: 'Votes (sample)', t: votes, weight: 800, size: 46, x: x + 92, base: 1535, group: g5b }),
  ];
  const ROWS = [['gold', '1', 'Noor', '38 wins', '9,840'], ['silver', '3', 'Mateo', '31 wins', '8,215'], ['bronze', '4', 'Hana', '27 wins', '7,602']];
  const rows = ROWS.flatMap(([medal, av, name, wins, pts], i) => {
    const y0 = 1766 + i * 222;
    return [
      ...(i ? [rect({ id: `gp5_row_${i + 1}_rule`, name: 'Rule', x: 120, y: y0 - 14, w: 966, h: 2, fill: 'rgba(255,255,255,0.1)', group: g5l })] : []),
      art({ id: `gp5_row_${i + 1}_medal`, name: 'Medal (3D picture)', src: obj('medal-' + medal), x: 108, y: y0 + 22, h: 150, group: g5l }),
      circle({ id: `gp5_row_${i + 1}_ring`, name: 'Avatar ring', x: 266, y: y0 + 14, w: 172, h: 172, fill: i === 0 ? '#FFD84D' : 'rgba(255,255,255,0.85)', group: g5l }),
      image({ id: `gp5_row_${i + 1}_avatar`, name: 'Avatar (painting)', src: paint('avatar-' + av), x: 274, y: y0 + 22, w: 156, h: 156, radius: 78, fit: 'cover', group: g5l }),
      placeText({ id: `gp5_row_${i + 1}_name`, name: 'Name (sample)', t: name, weight: 800, size: 54, x: 472, base: y0 + 92, group: g5l }),
      placeText({ id: `gp5_row_${i + 1}_wins`, name: 'Wins (sample)', t: wins, weight: 600, size: 36, x: 472, base: y0 + 146, color: 'rgba(255,255,255,0.6)', group: g5l }),
      art({ id: `gp5_row_${i + 1}_star`, name: 'Star (3D picture)', src: obj('star'), x: 808, y: y0 + 62, w: 66, group: g5l }),
      placeText({ id: `gp5_row_${i + 1}_pts`, name: 'Points (sample)', t: pts, weight: 800, size: 52, align: 'right', right: 1090, w: 220, base: y0 + 118, group: g5l }),
    ];
  });
  const b5 = board({
    id: 'gildpop_5', name: 'Win daily art battles', bg: '#1B1820', gradient: { color1: '#2E2936', color2: '#0F0E12', angle: 180 },
    elements: [
      ...headLine('gp5_l1', g5h, [['sans', 'Win daily', 172]], 300),
      ...headLine('gp5_l2', g5h, [['pill', 'art battles', 172]], 528, { tilt: -3 }),
      rect({ id: 'gp5_theme_bg', name: 'Theme chip', x: 278, y: 598, w: 650, h: 78, radius: 39, fill: 'rgba(255,255,255,0.08)', stroke: 'rgba(255,255,255,0.3)', sw: 3, group: g5t }),
      placeText({ id: 'gp5_theme', name: 'Theme (sample)', t: 'Theme: dreamy gardens', weight: 700, size: 38, align: 'center', cx: CX, w: 640, base: 650, group: g5t }),
      circle({ id: 'gp5_glow', name: 'Glow', x: 153, y: 884, w: 900, h: 600, fill: PINK, opacity: 0.18, blur: 170, group: g5b }),
      ...left.els,
      ...right.els,
      ...crown,
      circle({ id: 'gp5_vs', name: 'VS badge', x: 523, y: 1034, w: 160, h: 160, fill: PINK, gradient: PINK_G, stroke: WHITE, sw: 8, shadow: { x: 0, y: 12, blur: 28, color: 'rgba(0,0,0,0.5)' }, group: g5b }),
      placeText({ id: 'gp5_vs_text', name: 'VS badge', t: 'VS', size: 70, ls: -0.03, align: 'center', cx: CX, w: 160, base: 1140, color: INK, group: g5b }),
      ...voteChip('gp5_vote_l', 142, '2,481'),
      ...voteChip('gp5_vote_r', 734, '1,973'),
      rect({ id: 'gp5_board', name: 'Leaderboard card', x: 70, y: 1620, w: 1066, h: 854, radius: 52, fill: '#1D1B22', stroke: 'rgba(255,255,255,0.09)', sw: 3, shadow: { x: 0, y: 24, blur: 60, color: 'rgba(0,0,0,0.45)' }, group: g5l }),
      placeText({ id: 'gp5_board_title', name: 'Card title', t: 'Top artists this week', weight: 800, size: 48, x: 120, base: 1718, group: g5l }),
      ...rows,
    ],
  });
  return [b1, b2, b3, b4, b5];
}

build();
await measureWanted();
const projectData = build();

writeTemplate('gildpop-ai-art', {
  id: 'template_gildpop_ai_art',
  name: 'Gildpop AI Art',
  description: 'App Store & Play Store screenshots for an AI art, image generator, painting or creative challenge game. Heavy Plus Jakarta Sans headlines with one word on a pop pink pill, oil paintings in gilt and gallery frames, orange vote flames and gold point stars. Five boards: a framed landscape on a painted floral wallpaper under a level bar, a rival\'s card tapped by a pointing hand and a 1st place seal; an empty canvas in a carved gilt frame with its paint button glowing, before a dark gallery wall and two visitors; a painting coming through under a prompt sheet with style chips, with an arrow that carries on to the next board; the blood orange painting framed over a gallery wall label, above a sheet of frames to pick; and two framed paintings in a vote above the week\'s top artists. The sheets, chips, pills, buttons, level bar, seal, wall label, vote and leaderboard cards, the colour wheel, the pointing hand and the visitors are shapes and text, so their colours and words change in the editor. The paintings, frames and frame corners are pictures in the Images palette (Paintings and Frames), and so are the stars, flames and medals (3D objects); the wallpaper and the loading picture are pictures: swap them for your own. The points, level, votes, players, rating, prompt, painting title and medium, prices, theme, names, wins and the rank are samples, marked in the layer names.',
  previewImage: '/data/projects/previews/gildpop-ai-art.jpg',
  timestamp: '2026-12-14T00:00:00.000Z',
  projectData,
});
