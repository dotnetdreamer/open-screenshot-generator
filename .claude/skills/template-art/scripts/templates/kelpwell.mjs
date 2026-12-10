// Kelpwell GLP-1 Tracker: 5 boards. node kelpwell.mjs
// Lavender boards with heavy rounded Fredoka headlines in deep navy, a purple first board, a 3D otter
// on four of the five, and pop-out cards over the phones: the day's summary with the dose card
// lifted out of it, a column of medicine chips beside the otter holding a pen, a dose reminder over
// the dose level chart with the last and next dose cards, a meal scan with protein and fiber cards,
// and a grid of daily goal cards with a health sync card while the otter drinks from a bottle.
//
// Every headline line, card, chip, phone and picture sits where the reference set has its own
// (measured from the cut reference boards: ink boxes, baselines and frame edges), with our own words
// and our own art. The cards, chips, band, badges and button are shapes and text; the otter, the pen,
// the vial and the app icon are pictures from the Images palette, and the screens are pictures.
import { text, rect, circle, vec, image, art, device, board, group, spin, writeTemplate } from './lib.mjs';
import fs from 'fs';
import path from 'path';
import { ROOT } from './lib.mjs';

const NAVY = '#150D45', INK = '#16152B', MUTED = '#8A88A0', WHITE = '#FFFFFF';
const PURPLE = '#6B57D8', DEEP = '#3D2F8C', LAV = '#EEEBFD', GREEN = '#20A029';
const HEAD = 'Fredoka', UI = 'Inter Tight', BAND = 'Poppins';
const LAV_BG = { color1: '#EDEBFE', color2: '#DDD8F7', angle: 180 };
// Boards 3 to 5: a two-line headline, the second line a softer ink. The first line sits half a
// space left of the middle, as the reference's does (its first line ends in a space).
const HEAD_S = 155, HEAD_CX1 = 584, NAVY2 = '#362D5F';
const FRAME = '#14104A';
const SH = (a = 0.12, y = 18, b = 50) => ({ x: 0, y, blur: b, color: `rgba(60,40,140,${a})` });
const screen = (n) => `/data/projects/kelpwell-glp1-screen-${n}.jpg`;
const MASCOT = (n) => `/elements/images/mascots/mascot-otter-${n}.png`;
const OBJ = (n) => `/elements/images/objects/object-${n}.png`;
// The 3D art comes from the Blender script; until a file exists its layer keeps the box given here.
const STAND_IN = '/elements/images/mascots/mascot-apricot-happy.png';
const pic = (o) => {
  const have = fs.existsSync(path.join(ROOT, 'public', o.src));
  if (!have) console.warn('stand-in for', o.src);
  return have && !o.box ? art(o) : image({ ...o, src: have ? o.src : STAND_IN, fit: 'contain' });
};

// ------------------------------------------------------------------ text
// Fredoka with a line height of 1 sits in the middle of its box: the baseline is 0.365 x the size
// below the box's middle. Inter Tight the same. A line is placed by its baseline and its middle
// (or left or right end). ADV: advance widths at 100 px, measured in Chromium, so boxes fit.
const ADV = {
  Your: 207.6, 'GLP-1': 266.5, Sidekick: 365, 'Fits your': 409.9, 'GLP-1 plan': 487.5, 'Every shot': 486, 'on cue': 296.5,
  Macros: 328.6, 'by photo': 399.9, 'Smart habits': 579.7, count: 261.4,
  Kelpwell: 376.2,
  // The bands, in Poppins 600.
  'SHOTS · MEALS · WATER · STEPS': 1517.5, 'WATER · PROTEIN · FIBER · ACTIVITY': 1704.9,
  'Pens or pills,': 565.3, 'any schedule': 589,
};
const line = (o) => {
  const s = o.s, ls = o.ls || 0, n = o.content.length;
  const adv = ADV[o.content];
  if (!o.w && adv == null) throw new Error('no width for ' + o.content);
  // Poppins runs taller than Fredoka and Inter Tight, so its lines take a taller box (same middle).
  const w = o.w ?? Math.ceil((adv * s) / 100 + Math.abs(ls) * n + 0.5 * s + 20), h = Math.ceil((o.font === BAND ? 1.5 : 1.3) * s);
  const x = o.align === 'left' ? o.x - 2 : o.align === 'right' ? o.right - w + 2 : o.cx - w / 2 + ls / 2;
  return text({
    id: o.id, name: o.name || 'Title', content: o.content, font: o.font || HEAD, weight: o.weight || 700, size: s, lh: 1,
    color: o.color || NAVY, align: o.align || 'center', x, y: o.base - 0.365 * s - h / 2, w, h,
    ls: ls ? +(ls * 0.3).toFixed(2) : undefined, group: o.g, shadow: o.shadow, opacity: o.opacity, gradient: o.gradient, rot: o.rot,
    outline: o.outline,
  });
};
// UI text in Inter Tight: left from x (or centred on cx, or right to `right`), placed by its baseline.
const ui = (o) => line({ ...o, font: UI, weight: o.weight || 600, color: o.color || INK, w: o.w });

// A green check tile: a rounded square with a white tick.
const check = (id, g, x, y, s) => [
  rect({ id: id + '_bg', name: 'Check', x, y, w: s, h: s, radius: s * 0.22, fill: GREEN, group: g }),
  vec({ id: id + '_tick', name: 'Check mark', path: 'M27 52 L43 67 L74 35', viewBox: '0 0 100 100', strokeOnly: true, baseStroke: 14, sw: s * 0.13, fill: WHITE, x, y, w: s, h: s, group: g }),
];
const icon = (id, g, lib, x, y, s, fill, name = 'Icon') => vec({ id, name, lib, x, y, w: s, h: s, fill, group: g });
const tile = (id, g, x, y, s, soft) => rect({ id, name: 'Icon tile', x, y, w: s, h: s, radius: s * 0.3, fill: soft, group: g });
const bar = (id, g, x, y, w, h, share, color, track = '#ECEAF3') => [
  rect({ id: id + '_track', name: 'Bar track', x, y, w, h, radius: h / 2, fill: track, group: g }),
  rect({ id: id + '_fill', name: 'Bar (sample)', x, y, w: w * share, h, radius: h / 2, fill: color, group: g }),
];
// An arc of a ring as a stroked path in a 100 x 100 box: share 0..1 from the top, clockwise, at
// radius r (the track circle's stroke is drawn inside its box, so the arc sits at 50 minus half
// the stroke to run along it).
const arcPath = (share, r) => {
  const a = share * 2 * Math.PI, f = (v) => +v.toFixed(2);
  const x = 50 + r * Math.sin(a), y = 50 - r * Math.cos(a);
  return `M50 ${f(50 - r)} A${f(r)} ${f(r)} 0 ${share > 0.5 ? 1 : 0} 1 ${f(x)} ${f(y)}`;
};
const ring = (id, g, cx, cy, d, sw, share, color, track) => [
  circle({ id: id + '_track', name: 'Ring track', x: cx - d / 2, y: cy - d / 2, w: d, h: d, fill: 'rgba(255,255,255,0)', stroke: track, sw, group: g }),
  vec({ id: id + '_arc', name: 'Ring (sample)', path: arcPath(share, 50 - (50 * sw) / d), viewBox: '0 0 100 100', strokeOnly: true, baseStroke: (sw * 100) / d, sw, fill: color, x: cx - d / 2, y: cy - d / 2, w: d, h: d, group: g }),
];

// A flat phone with the 1206 x 2622 screen shape, the deep indigo frame of the reference and no
// camera island (the reference's screens run up to the frame).
const PHONE_W = 1045, PHONE_H = Math.round(PHONE_W * (0.944 / 0.46 + 0.048));
const phone = (id, x, y, src, g, rot = 0, shadow = SH(0.22, 30, 80)) => device({ id, name: 'Phone', x, y, w: PHONE_W, h: PHONE_H, rot, src, frameColor: FRAME, shadow, group: g, extra: { notchColor: 'transparent' } });

// ============================================================ board 1: your GLP-1 sidekick
// A purple board: the app's icon and name, a three-line headline in pale lavender, a band of
// features turned up to the right, the summary phone turned the other way with its dose card lifted
// out over it, and the otter winking from the bottom right corner.
const g1h = group('kw1_head', 'Headline'), g1b = group('kw1_band', 'Feature band'), g1p = group('kw1_phone', 'Phone and dose card');
const g1o = group('kw1_otter', 'Otter'), g1s = group('kw1_sparkles', 'Sparkles');
// The headline is pale lavender letters with a white rim and a tight dark edge, like the reference's.
const HEAD1 = { font: HEAD, weight: 600, s: 198, color: '#DCD4FB', outline: { color: '#FBF8FF', width: 3 }, shadow: { x: 0, y: 3, blur: 6, color: 'rgba(48,32,140,0.5)' }, g: g1h };
const SPARKLES = [[378, 59, 6], [975, 78, 6], [1019, 81, 3], [786, 205, 5], [203, 277, 6], [981, 322, 3], [1052, 566, 6], [109, 740, 7], [1133, 988, 3], [1144, 1060, 5]];
// The dose card, square, then turned 3.2 degrees about its middle; its parts are placed from its corner.
const N1 = { x: 42.6, y: 1258.9, w: 1132, h: 394 };
const n1 = (dx, dy) => ({ x: N1.x + dx, y: N1.y + dy });
const b1 = board({
  id: 'kelpwell_1', name: 'Your GLP-1 sidekick', bg: '#6C57D6', gradient: { color1: '#7C66E3', color2: '#5C48C8', angle: 90 },
  elements: [
    rect({ id: 'kw1_glow_top', name: 'Glow', x: 250, y: -300, w: 706, h: 520, radius: 260, fill: '#A898F2', blur: 120, opacity: 0.55 }),
    rect({ id: 'kw1_glow_low', name: 'Glow', x: -200, y: 1700, w: 1606, h: 1300, radius: 600, fill: '#C4B0FA', blur: 160, opacity: 0.95 }),
    ...SPARKLES.map(([x, y, r], i) => circle({ id: `kw1_spark_${i + 1}`, name: 'Sparkle', x: x - r, y: y - r, w: 2 * r, h: 2 * r, fill: WHITE, opacity: 0.85, shadow: { x: 0, y: 0, blur: 12, color: 'rgba(255,255,255,0.9)' }, group: g1s })),
    rect({ id: 'kw1_band_bg', name: 'Band', x: -80, y: 766.1, w: 1366, h: 192, rot: -3.05, fill: '#9C86F6', gradient: { color1: '#A28BFC', color2: '#9379F6', angle: 90 }, group: g1b }),
    line({ id: 'kw1_band_text', name: 'Features', content: 'SHOTS · MEALS · WATER · STEPS', font: BAND, weight: 600, s: 63, base: 879, cx: 602, ls: 5, color: '#FFF7FF', rot: -3.05, g: g1b }),
    pic({ id: 'kw1_icon', name: 'App icon (library picture)', src: OBJ('otter-app-icon'), x: 384, y: 63, w: 96, h: 96, radius: 24, group: g1h }),
    line({ id: 'kw1_name', name: 'App name', content: 'Kelpwell', s: 83, weight: 600, align: 'left', x: 504, base: 139, color: WHITE, g: g1h }),
    line({ id: 'kw1_title_1', content: 'Your', base: 344.4, cx: 579, ls: 4, ...HEAD1 }),
    line({ id: 'kw1_title_2', content: 'GLP-1', base: 518.4, cx: 606, ls: 12, ...HEAD1 }),
    line({ id: 'kw1_title_3', content: 'Sidekick', base: 693.4, cx: 601.5, ls: 4, ...HEAD1 }),
    phone('kw1_phone', 61.1, 962.6, screen('summary'), g1p, 3.0),
    ...spin([
      rect({ id: 'kw1_dose_bg', name: 'Dose card', ...N1, radius: 60, fill: '#483A9C', shadow: SH(0.35, 24, 60), group: g1p }),
      rect({ id: 'kw1_dose_tile', name: 'Icon tile', ...n1(59, 54), w: 120, h: 120, radius: 30, fill: WHITE, group: g1p }),
      vec({ id: 'kw1_dose_icon', name: 'Dose icon', path: 'M50 14V86M18.8 32L81.2 68M18.8 68L81.2 32', viewBox: '0 0 100 100', strokeOnly: true, baseStroke: 11, sw: 8, fill: '#4636A0', ...n1(80, 75), w: 78, h: 78, group: g1p }),
      ui({ id: 'kw1_dose_title', name: 'Card title', content: 'Your dose is due', s: 51, ls: 0.7, weight: 600, align: 'left', x: N1.x + 216, base: N1.y + 108, w: 600, color: WHITE, g: g1p }),
      ui({ id: 'kw1_dose_med', name: 'Medicine and dose (sample)', content: 'Semaglutide 0.5 mg · Weekly', s: 38, ls: -0.3, weight: 500, align: 'left', x: N1.x + 217, base: N1.y + 167, w: 640, color: '#DCD5FB', g: g1p }),
      ui({ id: 'kw1_dose_time', name: 'Time (sample)', content: '8:30 PM', s: 39, ls: 1.7, weight: 600, align: 'right', right: N1.x + 1075, base: N1.y + 126, w: 240, color: '#EEEAFE', g: g1p }),
      rect({ id: 'kw1_dose_btn', name: 'Button', ...n1(60, 220), w: 1012, h: 129, radius: 64.5, fill: WHITE, group: g1p }),
      ui({ id: 'kw1_dose_btn_text', name: 'Button text', content: 'Mark dose as taken', s: 43, weight: 600, cx: N1.x + 567.5, base: N1.y + 300, w: 520, color: '#3F3483', g: g1p }),
    ], N1.x + N1.w / 2, N1.y + N1.h / 2, 3.2),
    pic({ id: 'kw1_otter', name: 'Otter (library picture)', src: MASCOT('wink'), x: 308.4, y: 1855.3, w: 951.5, h: 848, rot: -2.6, group: g1o }),
  ],
});

// ============================================================ board 2: fits your GLP-1 plan
// No phone: five white chips with green checks, staggered and turned a little, beside the otter
// holding a pen; a vial in the top left corner and another in the bottom right, the headline and its
// subline at the foot. The otter's body fades out into the board.
// The otter is in the chips' group: on a Mac or an iPad the two stay one picture beside the
// headline. On its own it was kept by the left edge there, over the text column.
const g2c = group('kw2_chips', 'Otter and chips'), g2h = group('kw2_head', 'Headline');
// Each chip keeps the reference chip's left edge, height and turn; it is as long as its name needs
// (pad, name, a 30 px gap, the 88 px check, the right pad), and the third runs off the board's edge.
const CHIP_S = 88, CHIP_H = 249, CHIP_TEXT = '#0D0B24';
const CHIPS = [
  { name: 'Tirzepatide', cx: 764.2, cy: 228.3, w: 707, rot: -6, pad: 67, rpad: 65 },
  { name: 'Dulaglutide', cx: 859.3, cy: 572.5, w: 696, rot: -4, pad: 68, rpad: 49 },
  { name: 'Semaglutide', cx: 918, cy: 914, w: 746, rot: 0, pad: 69, rpad: 50 },
  { name: 'Liraglutide', cx: 829.4, cy: 1243.8, w: 674, rot: 4, pad: 65, rpad: 65 },
  { name: '...and more', cx: 743, cy: 1574.7, w: 629.4, rot: 6, more: true },
];
const chips = CHIPS.flatMap((c, i) => {
  const id = `kw2_chip_${i + 1}`, x = c.cx - c.w / 2, y = c.cy - CHIP_H / 2;
  const els = [rect({ id: id + '_bg', name: 'Chip', x, y, w: c.w, h: CHIP_H, radius: 58, fill: WHITE, shadow: SH(0.14, 20, 50), group: g2c })];
  if (c.more) els.push(ui({ id: id + '_text', name: 'Chip text', content: c.name, s: CHIP_S, weight: 700, cx: c.cx, base: y + 157, w: c.w - 60, color: CHIP_TEXT, g: g2c }));
  else els.push(
    ui({ id: id + '_text', name: 'Medicine (sample)', content: c.name, s: CHIP_S, weight: 700, align: 'left', x: x + c.pad - 4, base: y + 156.5, w: c.w - c.pad - 120, color: CHIP_TEXT, g: g2c }),
    ...check(id + '_check', g2c, x + c.w - c.rpad - 88, y + 80, 88),
  );
  return spin(els, c.cx, c.cy, c.rot);
});
const b2 = board({
  id: 'kelpwell_2', name: 'Fits your GLP-1 plan', bg: '#E5E1FA', gradient: LAV_BG,
  elements: [
    // Both vials lie where the reference's do: the top one's lower side on the line its body
    // draws there, the bottom one's cap and the left side of its label on the reference's.
    pic({ id: 'kw2_vial_top', name: 'Blue vial (library picture)', src: OBJ('medicine-vial-blue'), x: -79.6, y: -128.5, w: 433, h: 451.8, rot: 10.37 }),
    pic({ id: 'kw2_otter', name: 'Otter (library picture)', src: MASCOT('pen-half'), x: -54, y: 353.1, w: 658.8, h: 1303.1, rot: -0.62, group: g2c }),
    ...chips,
    line({ id: 'kw2_title_1', content: 'Fits your', s: 185, base: 1967, cx: 608, ls: -2, g: g2h }),
    line({ id: 'kw2_title_2', content: 'GLP-1 plan', s: 185, base: 2152, cx: 602, ls: 4, g: g2h }),
    line({ id: 'kw2_sub_1', name: 'Subline', content: 'Pens or pills,', s: 120, weight: 500, base: 2338, cx: 603, color: '#5E5682', g: g2h }),
    line({ id: 'kw2_sub_2', name: 'Subline', content: 'any schedule', s: 120, weight: 500, base: 2474, cx: 600, color: '#5E5682', g: g2h }),
    pic({ id: 'kw2_vial', name: 'Vial (library picture)', src: OBJ('medicine-vial'), x: 846.2, y: 2274.3, w: 462.6, h: 548.1, rot: -6.65 }),
  ],
});

// ============================================================ board 3: every shot on cue
// A dose reminder over the phone, with a second card peeking under it; the dose level chart, the
// last dose and the next dose cards lifted out over the treatment screen.
// The chart and the two dose cards are one group, apart from the phone: on another size each
// card moved on its own with the phone's place (a Mac screenshot turns the phone into a MacBook
// half its height) and the chart came down over both; grouped, they stay as drawn.
const g3h = group('kw3_head', 'Headline'), g3n = group('kw3_note', 'Reminder'), g3p = group('kw3_cards', 'Chart and dose cards');
// The chart's purple, a shade deeper than the icons'.
const CHART = '#6152C4';
// The dose curve as board points: a steep rise to the dose, a short top, then a long fall. The tail
// follows y = 1790.6 - 140.6 e^(-(x - 736) / 220).
const tail = (x) => +(1790.6 - 140.6 * Math.exp(-(x - 736) / 220)).toFixed(1);
const CURVE_PTS = [
  [198.5, 1726], [211, 1715.5], [226, 1696], [241, 1656.5], [256, 1611], [271, 1574], [286, 1538.5], [301, 1501.5],
  [311, 1480], [323, 1462], [338, 1445], [353, 1433], [368, 1424], [392, 1416], [416, 1414.5], [430, 1417], [442, 1421],
  [454, 1426.5], [475, 1438], [496, 1451], [550, 1492], [600, 1541], [650, 1590], [702, 1626.5],
  ...[736, 766, 796, 826, 856, 886, 916, 946, 976, 1006, 1036, 1066, 1103].map((x) => [x, tail(x)]),
];
// A smooth y(x) through the points: cubic Hermite segments (slopes from the neighbouring chords,
// flat where the curve turns), written as Bézier curves relative to (ox, oy).
const smoothPath = (pts, ox, oy) => {
  const d = pts.slice(1).map((p, i) => (p[1] - pts[i][1]) / (p[0] - pts[i][0]));
  const m = pts.map((p, i) => {
    if (i === 0) return d[0];
    if (i === pts.length - 1) return d[i - 1];
    if (d[i - 1] * d[i] <= 0) return 0;
    const h0 = p[0] - pts[i - 1][0], h1 = pts[i + 1][0] - p[0];
    return (d[i - 1] * h1 + d[i] * h0) / (h0 + h1);
  });
  const f = (v) => +v.toFixed(1);
  let s = `M${f(pts[0][0] - ox)} ${f(pts[0][1] - oy)}`;
  for (let i = 1; i < pts.length; i++) {
    const [x0, y0] = pts[i - 1], [x1, y1] = pts[i], h = (x1 - x0) / 3;
    s += `C${f(x0 + h - ox)} ${f(y0 + m[i - 1] * h - oy)} ${f(x1 - h - ox)} ${f(y1 - m[i] * h - oy)} ${f(x1 - ox)} ${f(y1 - oy)}`;
  }
  return s;
};
const CHART_BOX = { x: 186, y: 1390, w: 930, h: 430 };
const CURVE = smoothPath(CURVE_PTS, CHART_BOX.x, CHART_BOX.y);
// The tint under the curve runs down to y 1811.5, from x 194 to 1105.
const AREA = `${CURVE}L${1105 - CHART_BOX.x} ${1764 - CHART_BOX.y}V${1811.5 - CHART_BOX.y}H${194 - CHART_BOX.x}V${1726 - CHART_BOX.y}Z`;
const DAYS = ['Thu', 'Fri', 'Sat', 'Sun', 'Mon', 'Tue', 'Wed'];
// The last and next dose cards, as boxes before their tilt (-4 and 4.5 degrees about their
// centres). Both tuck under the chart card, whose shadow falls across their tops.
const L3 = { x: 81, y: 1910, w: 499, h: 478 }, R3 = { x: 626, y: 1954, w: 501, h: 503 };
// A dashed line as one path: eight dashes 14 long every 25.1, from under the tooltip to the tint's foot.
const DASHES = Array.from({ length: 8 }, (_, i) => `M2 ${+(i * 25.1).toFixed(1)}v14`).join('');
const b3 = board({
  id: 'kelpwell_3', name: 'Every shot on cue', bg: '#E5E1FA', gradient: LAV_BG,
  elements: [
    line({ id: 'kw3_title_1', content: 'Every shot', s: HEAD_S, base: 210, cx: HEAD_CX1 }),
    line({ id: 'kw3_title_2', content: 'on cue', s: HEAD_S, base: 362, cx: 603, color: NAVY2 }),
    rect({ id: 'kw3_note_back', name: 'Reminder behind', x: 159, y: 640, w: 888, h: 132, radius: 50, fill: '#A79DE6', group: g3n }),
    rect({ id: 'kw3_note_bg', name: 'Reminder card', x: 98, y: 505, w: 1008, h: 226, radius: 58, fill: '#7866DC', shadow: SH(0.2, 16, 40), group: g3n }),
    pic({ id: 'kw3_note_icon', name: 'App icon (library picture)', src: OBJ('otter-app-icon'), x: 146, y: 548, w: 140, h: 140, radius: 34, box: true, group: g3n }),
    ui({ id: 'kw3_note_title', name: 'Reminder title', content: 'Shot reminder', s: 50, ls: -0.5, weight: 700, align: 'left', x: 325, base: 594.5, w: 560, color: WHITE, g: g3n }),
    ui({ id: 'kw3_note_text', name: 'Reminder text (sample)', content: 'Your 0.5 mg dose is due tonight', s: 45.5, weight: 500, align: 'left', x: 326, base: 667.5, w: 700, color: '#F1EEFF', g: g3n }),
    ui({ id: 'kw3_note_time', name: 'Time', content: 'now', s: 50, weight: 500, align: 'right', right: 1054, base: 595, w: 160, color: '#C9C0F6', g: g3n }),
    phone('kw3_phone', 80, 837, screen('treatment')),
    ...spin([
      rect({ id: 'kw3_last_bg', name: 'Last dose card', ...L3, radius: 56, fill: WHITE, shadow: SH(0.2, 28, 110), group: g3p }),
      vec({ id: 'kw3_last_icon', name: 'Dose icon', path: 'M50 14V86M18.8 32L81.2 68M18.8 68L81.2 32', viewBox: '0 0 100 100', strokeOnly: true, baseStroke: 11.8, sw: 6.5, fill: PURPLE, x: 118.5, y: 1936, w: 55, h: 55, group: g3p }),
      ui({ id: 'kw3_last_title', name: 'Card title', content: 'Last dose', s: 41, ls: 2.65, weight: 600, align: 'left', x: 195.2, base: 1977.5, w: 380, g: g3p }),
      ui({ id: 'kw3_last_dose', name: 'Dose (sample)', content: '0.5 mg', s: 68.6, ls: 2.6, weight: 700, align: 'left', x: 122.2, base: 2124, w: 420, g: g3p }),
      ui({ id: 'kw3_last_med', name: 'Medicine (sample)', content: 'Semaglutide', s: 39.3, ls: 0.7, weight: 500, align: 'left', x: 120, base: 2184.5, w: 420, color: MUTED, g: g3p }),
      ui({ id: 'kw3_last_time', name: 'Dose time (sample)', content: 'Fri, Mar 6 · 8:30 PM', s: 29.5, ls: 2.25, weight: 500, align: 'left', x: 121, base: 2245.5, w: 440, color: '#A3A1B6', g: g3p }),
    ], L3.x + L3.w / 2, L3.y + L3.h / 2, -4),
    ...spin([
      rect({ id: 'kw3_next_bg', name: 'Next dose card', ...R3, radius: 56, fill: WHITE, shadow: SH(0.2, 28, 110), group: g3p }),
      vec({ id: 'kw3_next_icon', name: 'Clock icon', lib: 'icon-clock', x: 662.5, y: 2007, w: 53, h: 53, fill: PURPLE, group: g3p }),
      ui({ id: 'kw3_next_title', name: 'Card title', content: 'Next dose', s: 41, ls: 2.75, weight: 600, align: 'left', x: 738.1, base: 2046.5, w: 380, g: g3p }),
      ui({ id: 'kw3_next_time', name: 'Dose time (sample)', content: 'Mar 13 · 8:30 PM', s: 29.5, ls: 2.25, weight: 500, align: 'left', x: 665, base: 2109.5, w: 440, color: '#A3A1B6', g: g3p }),
      ...ring('kw3_next_ring', g3p, 875.5, 2283, 253, 23, 0.81, '#7462DC', '#ECE8FB'),
      ui({ id: 'kw3_next_left', name: 'Time left (sample)', content: '1d 8h', s: 56.5, ls: 2.4, weight: 700, cx: 878, base: 2309.5, w: 220, g: g3p }),
    ], R3.x + R3.w / 2, R3.y + R3.h / 2, 4.5),
    // 1108 wide, under 92% of the artboard: a wider shape reads as a strip across the artboard on
    // other screen sizes (layout.ts readBoard) and is stretched from edge to edge, off the phone.
    rect({ id: 'kw3_chart_bg', name: 'Dose level card', x: 48, y: 1132, w: 1108, h: 787, radius: 56, fill: WHITE, shadow: SH(0.16, 40, 70), group: g3p }),
    vec({ id: 'kw3_chart_icon', name: 'Pulse icon', path: 'M6.3 20L17.6 29.3L26.9 5.6L36.8 29.3L48.8 19.4', viewBox: '0 0 54 34', strokeOnly: true, baseStroke: 4.6, sw: 4.6, fill: CHART, x: 100, y: 1196, w: 54, h: 34, group: g3p }),
    ui({ id: 'kw3_chart_title', name: 'Card title', content: 'Absorption Level', s: 58, ls: 1.4, weight: 600, align: 'left', x: 183, base: 1233, w: 500, g: g3p }),
    circle({ id: 'kw3_info_ring', name: 'Info icon', x: 659.5, y: 1191.5, w: 44, h: 44, fill: 'rgba(255,255,255,0)', stroke: '#C4C3CF', sw: 3.2, group: g3p }),
    rect({ id: 'kw3_info_stem', name: 'Info icon', x: 679.8, y: 1208, w: 3.4, h: 15, radius: 1.7, fill: '#C4C3CF', group: g3p }),
    circle({ id: 'kw3_info_dot', name: 'Info icon', x: 679.2, y: 1200.5, w: 4.6, h: 4.6, fill: '#C4C3CF', group: g3p }),
    rect({ id: 'kw3_seg_bg', name: 'Range switch', x: 838, y: 1186, w: 262, h: 80, radius: 26, fill: '#F1F0F6', group: g3p }),
    rect({ id: 'kw3_seg_on', name: 'Range picked', x: 846, y: 1194, w: 118, h: 64, radius: 20, fill: WHITE, shadow: SH(0.1, 2, 6), group: g3p }),
    ui({ id: 'kw3_seg_7', name: 'Range', content: '7d', s: 38, weight: 600, cx: 908, base: 1234, w: 110, color: PURPLE, g: g3p }),
    ui({ id: 'kw3_seg_30', name: 'Range', content: '30d', s: 38, weight: 600, cx: 1038, base: 1234, w: 110, color: '#6E6C85', g: g3p }),
    ...['0.5 mg', '0.4', '0.3', '0.2'].map((t, i) => ui({ id: `kw3_axis_${i + 1}`, name: 'Axis label (sample)', content: t, s: 33, weight: 500, align: 'right', right: 176, base: 1422 + i * 114.6, w: 150, color: '#A3A1B6', g: g3p })),
    ...[1410.5, 1527, 1641.5, 1757].map((cy, i) => rect({ id: `kw3_grid_${i + 1}`, name: 'Grid line', x: 197, y: cy - 1.5, w: 913, h: 3, fill: 'rgba(36,32,80,0.07)', group: g3p })),
    vec({ id: 'kw3_area', name: 'Chart area', path: AREA, viewBox: `0 0 ${CHART_BOX.w} ${CHART_BOX.h}`, fill: 'rgba(97,82,196,0.1)', ...CHART_BOX, group: g3p }),
    vec({ id: 'kw3_curve', name: 'Dose curve (sample)', path: CURVE, viewBox: `0 0 ${CHART_BOX.w} ${CHART_BOX.h}`, strokeOnly: true, baseStroke: 6.5, sw: 6.5, fill: CHART, ...CHART_BOX, group: g3p }),
    vec({ id: 'kw3_dash', name: 'Dose line', path: DASHES, viewBox: '0 0 4 190', strokeOnly: true, baseStroke: 3, sw: 3, fill: '#5D5990', x: 385, y: 1625, w: 4, h: 190, group: g3p }),
    circle({ id: 'kw3_dot', name: 'Dose dot', x: 362.8, y: 1386.3, w: 47, h: 47, fill: WHITE, stroke: CHART, sw: 7, group: g3p }),
    rect({ id: 'kw3_tip_bg', name: 'Tooltip', x: 321, y: 1462, w: 413, h: 158, radius: 30, fill: CHART, shadow: SH(0.25, 10, 24), group: g3p }),
    vec({ id: 'kw3_tip_point', name: 'Tooltip pointer', path: 'M0 24L12.4 1.2Q13.7-1.4 15 1.2L27.4 24Z', viewBox: '0 0 27.4 24', fill: CHART, x: 373.8, y: 1442, w: 27.4, h: 24, group: g3p }),
    ui({ id: 'kw3_tip_date', name: 'Dose time (sample)', content: 'Fri, Mar 6 · 8:30 PM', s: 28, ls: 3, weight: 600, cx: 527.5, base: 1518.5, w: 400, color: '#DCD6FB', g: g3p }),
    ui({ id: 'kw3_tip_dose', name: 'Medicine and dose (sample)', content: 'Semaglutide 0.5 mg', s: 42, weight: 700, cx: 527.5, base: 1580, w: 410, color: WHITE, g: g3p }),
    ...DAYS.map((d, i) => ui({ id: `kw3_day_${i + 1}`, name: 'Day', content: d, s: 33, weight: d === 'Fri' ? 700 : 500, cx: 258 + i * 130.5, base: 1865, w: 120, color: d === 'Fri' ? PURPLE : '#A3A1B6', g: g3p })),
  ],
});

// ============================================================ board 4: macros by photo
// The scan phone, the otter leaning in over its top left corner with a thumbs up, a protein card
// lifted out at the top right and a fiber card at the left edge.
const g4h = group('kw4_head', 'Headline'), g4p = group('kw4_phone', 'Phone and cards'), g4o = group('kw4_otter', 'Otter');
// Both cards are turned 6 degrees (the protein card down to the right, the fiber card up) and run
// off the board's edge, as the reference's do; each is laid out square about its turning point.
const P4 = { x: 720.3, y: 499, w: 570, h: 418.5 }, P4C = [957, 703];
const F4 = { x: -91, y: 1701.8, w: 569.1, h: 391.8 }, F4C = [229, 1900];
// The reference's greys on these two cards are neutral, not lavender, and its protein label is darker
// than its fiber label; each matches its own.
const TRACK4 = '#EEEEEE', OF4 = '#7A7E7C';
const b4 = board({
  id: 'kelpwell_4', name: 'Macros by photo', bg: '#E5E1FA', gradient: LAV_BG,
  elements: [
    line({ id: 'kw4_title_1', content: 'Macros', s: HEAD_S, base: 210, cx: HEAD_CX1 }),
    line({ id: 'kw4_title_2', content: 'by photo', s: HEAD_S, base: 362, cx: 603, color: NAVY2 }),
    phone('kw4_phone', 80, 522, screen('scan'), g4p),
    // Placed so that, once turned, each line sits where the reference card has its own.
    ...spin([
      rect({ id: 'kw4_pro_bg', name: 'Protein card', ...P4, radius: 58, fill: WHITE, shadow: SH(0.18, 22, 60), group: g4p }),
      ui({ id: 'kw4_pro_label', name: 'Label', content: 'PROTEIN', s: 31.2, weight: 600, align: 'left', x: 776.5, base: 585, w: 300, ls: 3.9, color: '#565A58', g: g4p }),
      ui({ id: 'kw4_pro_amount', name: 'Protein added (sample)', content: '+38', s: 75.3, ls: 2.5, weight: 700, align: 'left', x: 774.5, base: 686.5, w: 190, color: '#A04E14', g: g4p }),
      ui({ id: 'kw4_pro_unit', name: 'Unit', content: 'g', s: 41, weight: 500, align: 'left', x: 932.2, base: 687, w: 50, color: '#525655', g: g4p }),
      ...bar('kw4_pro_bar', g4p, 775.6, 745, 426.4, 27.5, 0.9, '#FB8A3C', TRACK4),
      ui({ id: 'kw4_pro_of', name: 'Protein today (sample)', content: '90 of 100 g', s: 35.3, weight: 500, align: 'left', x: 776.5, base: 838, w: 340, color: OF4, g: g4p }),
    ], ...P4C, 6),
    ...spin([
      rect({ id: 'kw4_fib_bg', name: 'Fiber card', ...F4, radius: 56, fill: WHITE, shadow: SH(0.18, 22, 60), group: g4p }),
      ui({ id: 'kw4_fib_label', name: 'Label', content: 'FIBER', s: 31.5, weight: 600, align: 'left', x: 25.4, base: 1782, w: 260, ls: 2.7, color: '#767979', g: g4p }),
      ui({ id: 'kw4_fib_amount', name: 'Fiber added (sample)', content: '+14', s: 72, ls: 2, weight: 700, align: 'left', x: 24.7, base: 1875, w: 170, color: '#106553', g: g4p }),
      ui({ id: 'kw4_fib_unit', name: 'Unit', content: 'g', s: 41, weight: 500, align: 'left', x: 158.6, base: 1881.5, w: 50, color: '#59605E', g: g4p }),
      ...bar('kw4_fib_bar', g4p, 24.1, 1933, 400.9, 26.6, 0.84, '#2EC3B5', TRACK4),
      ui({ id: 'kw4_fib_of', name: 'Fiber today (sample)', content: '21 of 25 g', s: 35.2, weight: 500, align: 'left', x: 27.1, base: 2017.5, w: 320, color: OF4, g: g4p }),
    ], ...F4C, -6),
    pic({ id: 'kw4_otter', name: 'Otter (library picture)', src: MASCOT('lean'), x: -291.5, y: 386.6, w: 744.5, h: 846.1, rot: -5.72, group: g4o }),
  ],
});

// ============================================================ board 5: smart habits count
// A band of goals turned down to the right, a grid of goal cards (calories across the top, then
// water and protein, activity and fiber), a red health sync card, and the otter drinking.
const g5h = group('kw5_head', 'Headline'), g5b = group('kw5_band', 'Goal band'), g5c = group('kw5_cards', 'Goal cards');
const g5o = group('kw5_otter', 'Otter');
// A goal card, laid out like the reference's activity card (387 tall) and scaled by k: the water
// card is the reference's bigger one. Icons are library shapes or drawn paths in a 24 box.
const AMT = { '1,500': 263.8, 64: 127.5, 52: 121.1, 17: 95.1 }; // Inter Tight 700 at 100 px
const GREY5 = '#6A687E';
// An ellipse as a path, for the two shoe prints (a sole and a heel each).
const ell = (cx, cy, rx, ry) => `M${cx - rx} ${cy}a${rx} ${ry} 0 1 0 ${2 * rx} 0a${rx} ${ry} 0 1 0 ${-2 * rx} 0z`;
const ICONS5 = {
  drop: { lib: 'shape-teardrop' },
  egg: { path: 'M12 3c3.6 0 6.5 5.6 6.5 10a6.5 6.5 0 0 1-13 0C5.5 8.6 8.4 3 12 3z', viewBox: '0 0 24 24' },
  steps: { path: ell(6.6, 8.4, 4.4, 6.6) + ell(6.6, 19.4, 3.4, 2.9) + ell(17.4, 10.2, 4.4, 6.6) + ell(17.4, 21.1, 3.4, 2.9), viewBox: '0 0 24 24' },
  leaf: { path: 'M5 19c0-8 5-13.5 14-14-.2 9-5.6 14-13 14H5z', viewBox: '0 0 24 24', vein: 'M6 18c3-4 6-6.6 9.5-8.5' },
};
const goal = (id, o) => {
  const k = o.k || 1, h = Math.round(387 * k), pad = 46, x = o.x, y = o.y, t = 96 * k, ic = 46 * k, d = 100 * k;
  const glyph = ICONS5[o.icon], ix = x + pad + (t - ic) / 2, iy = y + 40 * k + (t - ic) / 2;
  const els = [
    rect({ id: id + '_bg', name: o.card, x, y, w: o.w, h, radius: 46 * k, fill: WHITE, shadow: SH(0.13, 18, 50), group: g5c }),
    tile(id + '_tile', g5c, x + pad, y + 40 * k, t, o.soft),
    vec({ id: id + '_icon', name: 'Icon', ...glyph, x: ix, y: iy, w: ic, h: ic, fill: o.color, group: g5c }),
    ...(glyph.vein ? [vec({ id: id + '_vein', name: 'Icon line', path: glyph.vein, viewBox: '0 0 24 24', strokeOnly: true, baseStroke: 1.6, sw: 1.6 * ic / 24, fill: WHITE, x: ix, y: iy, w: ic, h: ic, group: g5c })] : []),
    circle({ id: id + '_plus_bg', name: 'Add button', x: x + o.w - 92 * k - d / 2, y: y + 88 * k - d / 2, w: d, h: d, fill: '#F2F1F7', group: g5c }),
    icon(id + '_plus', g5c, 'icon-plus', x + o.w - 92 * k - 19 * k, y + 88 * k - 19 * k, 38 * k, INK, 'Plus'),
    ui({ id: id + '_label', name: 'Goal', content: o.label, s: 41 * k, ls: 2.1 * k, weight: 500, align: 'left', x: x + pad, base: y + 204 * k, w: o.w - 2 * pad, color: '#4A4860', g: g5c }),
    ui({ id: id + '_amount', name: 'Amount (sample)', content: o.amount, s: 58 * k, weight: 700, align: 'left', x: x + pad, base: y + 277 * k, w: 300 * k, g: g5c }),
    ui({ id: id + '_of', name: 'Goal (sample)', content: o.of, s: 38.5 * k, ls: 1.5 * k, weight: 500, align: 'left', x: x + pad + (AMT[o.amount] * 58 * k) / 100 + 12 * k, base: y + 279 * k, w: 320 * k, color: GREY5, g: g5c }),
    ...bar(id + '_bar', g5c, x + pad, y + 310 * k, o.w - 2 * pad, 14 * k, o.share, o.color),
  ];
  return spin(els, x + o.w / 2, y + h / 2, o.rot || 0);
};
const b5 = board({
  id: 'kelpwell_5', name: 'Smart habits count', bg: '#E5E1FA', gradient: LAV_BG,
  elements: [
    rect({ id: 'kw5_band_bg', name: 'Band', x: -80, y: 504.5, w: 1366, h: 203, rot: 2.95, fill: '#CDC7F5', group: g5b }),
    line({ id: 'kw5_band_text', name: 'Goals', content: 'WATER · PROTEIN · FIBER · ACTIVITY', font: BAND, weight: 600, s: 62, base: 625, cx: 602.2, ls: 3.8, color: '#5B509D', rot: 2.95, g: g5b }),
    line({ id: 'kw5_title_1', content: 'Smart habits', s: HEAD_S, base: 210, cx: HEAD_CX1 }),
    line({ id: 'kw5_title_2', content: 'count', s: HEAD_S, base: 362, cx: 603, color: NAVY2 }),
    // The full-width cards are 1108 wide, under 92% of the artboard, as on board 3. Their left
    // edges are the reference's; its fifth board is cut off before their right edges.
    rect({ id: 'kw5_cal_bg', name: 'Calories card', x: 40, y: 778, w: 1108, h: 390, radius: 52, fill: WHITE, shadow: SH(0.13, 18, 50), group: g5c }),
    tile('kw5_cal_tile', g5c, 87, 825, 104, '#FDE8EC'),
    icon('kw5_cal_icon', g5c, 'icon-flame', 111, 849, 56, '#F0506E'),
    ui({ id: 'kw5_cal_label', name: 'Goal', content: 'Calories', s: 57, ls: 2.1, weight: 600, align: 'left', x: 232, base: 905, w: 400, g: g5c }),
    ui({ id: 'kw5_cal_amount', name: 'Amount (sample)', content: '1,140', s: 84, weight: 700, align: 'left', x: 86, base: 1053, w: 300, g: g5c }),
    ui({ id: 'kw5_cal_of', name: 'Goal (sample)', content: '/ 1,650 cal', s: 53, weight: 500, align: 'left', x: 86 + (232.9 * 84) / 100 + 16, base: 1053, w: 340, color: GREY5, g: g5c }),
    ui({ id: 'kw5_cal_left', name: 'Left today (sample)', content: '510 remaining', s: 38, ls: 2.5, weight: 500, align: 'left', x: 88, base: 1124, w: 420, color: '#5E5B72', g: g5c }),
    ...ring('kw5_cal_ring', g5c, 972, 972, 236, 28, 0.69, '#F0506E', '#F4F2F8'),
    ui({ id: 'kw5_cal_pct', name: 'Share (sample)', content: '69%', s: 54, weight: 700, cx: 972, base: 992, w: 180, g: g5c }),
    ...goal('kw5_water', { card: 'Water card', x: -11, y: 1151, w: 650, k: 1.25, rot: -5.3, soft: '#E6F0FB', icon: 'drop', color: '#3B82D6', label: 'Water', amount: '1,500', of: '/ 2,500 ml', share: 0.6 }),
    ...goal('kw5_protein', { card: 'Protein card', x: 640, y: 1214, w: 560, k: 1.03, rot: 2, soft: '#FDF0E2', icon: 'egg', color: '#F08A24', label: 'Protein', amount: '64', of: '/ 90 g', share: 0.71 }),
    ...goal('kw5_activity', { card: 'Activity card', x: 39, y: 1648, w: 538, soft: '#EEF6E4', icon: 'steps', color: '#74B33C', label: 'Activity', amount: '52', of: '/ 100 %', share: 0.52 }),
    ...goal('kw5_fiber', { card: 'Fiber card', x: 629, y: 1648, w: 519, soft: '#E2F7F3', icon: 'leaf', color: '#22BFA9', label: 'Fiber', amount: '17', of: '/ 25 g', share: 0.68 }),
    rect({ id: 'kw5_sync_bg', name: 'Health sync card', x: 40, y: 2073, w: 1108, h: 395, radius: 52, fill: '#DA3159', gradient: { color1: '#E33A63', color2: '#CF2752', angle: 180 }, shadow: SH(0.2, 20, 50), group: g5c }),
    rect({ id: 'kw5_sync_tile', name: 'Icon tile', x: 95, y: 2127, w: 119, h: 119, radius: 30, fill: WHITE, group: g5c }),
    icon('kw5_sync_icon', g5c, 'icon-heart', 122, 2154, 66, '#E3355E'),
    // The otter's bottle lies across the card. In the reference it hides the button's words, so
    // here the button is a pill that ends before the bottle, the line under the title is short
    // enough to end before the otter's paw, and the otter sits 60 px lower than the reference's:
    // its paw clears "Health sync" and its head the fiber card's "/ 25 g".
    ui({ id: 'kw5_sync_title', name: 'Card title', content: 'Health sync', s: 52, weight: 700, align: 'left', x: 254, base: 2182, w: 340, color: WHITE, g: g5c }),
    ui({ id: 'kw5_sync_text', name: 'Card text', content: 'Steps, sleep', s: 38, weight: 500, align: 'left', x: 254, base: 2241, w: 260, color: '#FFE3EA', g: g5c }),
    rect({ id: 'kw5_sync_btn', name: 'Button', x: 95, y: 2294, w: 270, h: 125, radius: 62.5, fill: WHITE, group: g5c }),
    ui({ id: 'kw5_sync_btn_text', name: 'Button text', content: 'Connect', s: 51, ls: 0.7, weight: 600, cx: 230, base: 2377, w: 250, color: '#7E2646', g: g5c }),
    pic({ id: 'kw5_otter', name: 'Otter (library picture)', src: MASCOT('drink'), x: 387.1, y: 1938.7, w: 807.1, h: 842, rot: 0.09, group: g5o }),
  ],
});

writeTemplate('kelpwell-glp1', {
  id: 'template_kelpwell_glp1',
  name: 'Kelpwell GLP-1 Tracker',
  description: 'App Store & Play Store screenshots for a GLP-1 tracker, weight loss medication, injection reminder, dose log, protein and water tracker or health habit app. Soft lavender boards after a purple first one, heavy rounded Fredoka headlines in deep navy with a softer second line, tilted bands of features in Poppins, and a 3D otter on four of the five boards. Five boards: the app icon and name over a three-line headline, a band of features and the summary phone with its dose card lifted out, the otter winking from the bottom right corner; a column of medicine chips with green checks, staggered and turned, beside the otter holding an injection pen, with a vial in the top left corner and another in the bottom right; a dose reminder over the phone, with the dose level chart, its tooltip and the last and next dose cards lifted out over the treatment screen; a meal scan with the otter leaning in over the phone with a thumbs up, a protein card and a fiber card; and a band of goals over a grid of goal cards with a calorie ring and a health sync card with a button, while the otter drinks from a bottle. The chips, checks, cards, bars, rings, chart, tooltip, bands, reminder and buttons are shapes and text, so their colours and words change in the editor. The otter, the vials and the app icon are pictures from the Images palette (Mascots and 3D objects), and the screens in the phones are pictures: swap them for your own. The medicine names and doses, times and dates, amounts, goals, shares and the chart labels are samples, marked in the layer names, and so are the names and numbers on the screens.',
  previewImage: '/data/projects/previews/kelpwell-glp1.jpg',
  timestamp: '2026-12-09T00:00:00.000Z',
  projectData: [b1, b2, b3, b4, b5],
});
