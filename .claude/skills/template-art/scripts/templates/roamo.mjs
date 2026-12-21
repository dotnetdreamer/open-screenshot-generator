// Roamo eSIM: 5 boards. node roamo.mjs
// A travel eSIM app on bright blue boards with glossy 3D words in Outfit. Board 1 sets "travel
// eSIM" over a navy pill, a big lime app badge and a rating, with a 3D phone tipped far back
// that runs on across boards 2 and 3; board 2 puts "Data plans" and an orange wifi sign over that
// phone; board 3 shows the "keep your local number" screen on a phone cut by the top, a glass
// "Swipe to answer" bar and "Receive calls while abroad" among clouds; board 4 flies a white
// airliner under "In 1ne click" with three glass pills; board 5 keeps the number, the user count
// and "a number for travel" from the first Roamo set.
// Boards 1 to 4 are matched to a reference set measured off a photo (each word's ink ends,
// baselines and cap heights, the 3D phone's pose fitted to its outline, the airliner fitted to the
// reference's tail), with our own words, art and screens. Rebuilt 2026-12-21; the first Roamo set
// (2026-11-17) had six boards and no generator.
import { createRequire } from 'module';
import { text, rect, circle, vec, image, art, device, phoneH, board, group, writeTemplate } from './lib.mjs';
const require = createRequire(import.meta.url);
const { fromRoot } = require('../paths.js');
const { chromium } = fromRoot('playwright');

const W = 1206, H = 2622;
const WHITE = '#FFFFFF', NAVY = '#0E2C86', BLUE_INK = '#1E5FD9';
const F = 'Outfit';
const r2 = (n) => Math.round(n * 100) / 100;

// ---------------------------------------------------------------- measuring
// Text is placed from advance widths, ink edges and font metrics read in Chromium with Outfit
// itself. Outfit has no italic, so the browser slants it; canvas measureText leaves that slant
// out of its ink box, so the ink here is read off pixels drawn on a canvas, and the advance from
// a span in the page (it keeps the kerning the board's text gets). Sizes come from the measured
// height of a sample letter, so the layout runs until it asks for nothing new.
const cache = new Map(), wanted = new Map();
const M = (weight, style, size, t) => {
  const k = JSON.stringify([weight, style, size, t]);
  if (cache.has(k)) return cache.get(k);
  wanted.set(k, [weight, style, size, t]);
  const w = t.length * size * 0.55;
  return { adv: w, inkL: 0, inkR: w, top: size * 0.7, bot: 0, asc: size * 1.0, desc: size * 0.26 };
};
async function measureWanted() {
  const css = 'https://fonts.googleapis.com/css2?family=Outfit:wght@400;500;600;700;800;900&display=block';
  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.setContent(`<link rel="stylesheet" href="${css}">`, { waitUntil: 'networkidle' });
  const res = await page.evaluate(async (items) => {
    // every weight and style the items use, loaded before anything is measured
    for (const face of new Set(items.map(([w, st]) => `${st} ${w}`))) {
      const f = `${face} 100px Outfit`;
      await document.fonts.load(f, 'Ag');
      if (!document.fonts.check(f, 'Ag')) throw new Error('font did not load: ' + f);
    }
    const span = document.createElement('span');
    span.style.whiteSpace = 'pre';
    document.body.appendChild(span);
    return items.map(([w, st, size, t]) => {
      const font = `${st} ${w} ${size}px Outfit`;
      span.style.font = font;
      span.textContent = t;
      const adv = span.getBoundingClientRect().width;
      const pad = Math.ceil(size * 0.6), cw = Math.ceil(adv + pad * 2), ch = Math.ceil(size * 2.2), base = Math.ceil(size * 1.4);
      const cv = document.createElement('canvas');
      cv.width = cw; cv.height = ch;
      const c = cv.getContext('2d');
      c.font = font;
      c.fillStyle = '#000';
      c.fillText(t, pad, base);
      const d = c.getImageData(0, 0, cw, ch).data;
      let x0 = cw, x1 = -1, y0 = ch, y1 = -1;
      for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) if (d[(y * cw + x) * 4 + 3] > 60) {
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      }
      const m = c.measureText(t);
      return { adv, inkL: x0 - pad, inkR: x1 + 1 - pad, top: base - y0, bot: y1 + 1 - base, asc: m.fontBoundingBoxAscent, desc: m.fontBoundingBoxDescent };
    });
  }, [...wanted.values()]);
  await browser.close();
  [...wanted.keys()].forEach((k, i) => cache.set(k, res[i]));
  wanted.clear();
}

// The size at which a sample letter's ink stands `height` px above the baseline: 'I' for a cap
// height, 'l' for an ascender, '4' for figures.
const sizeFor = (weight, style, sample, height) => r2((height * 100) / M(weight, style, 100, sample).top);

// One line of text whose ink is centred on cx (or starts at left), its baseline at base. ls is
// tracking in em. A text box centres its line: the baseline sits (ascent - descent) / 2 below the
// box's middle, and the advance sits in the middle of the box's width.
// The exported PNG draws text about 0.75% narrower than the editor's page does (html-to-image
// renders it inside an SVG, measured on Tapveil); the tracking aims that much wider.
const EXPORT_K = 1.0075;
const fits = [];
function line(o) {
  const { weight = 700, style = 'normal', size, t, ls = 0 } = o;
  const m = M(weight, style, size, t);
  const n = [...t].length, sp = ls * size;
  const adv = m.adv + sp * n, inkL = m.inkL, inkR = m.inkR + sp * (n - 1);
  // the box is the advance plus `pad` em, half on each side (0.8 unless the line says less)
  const w = Math.ceil(adv + size * (o.pad ?? 0.8));
  const inkCx = o.left != null ? o.left + (inkR - inkL) / 2 : o.cx;
  const x = inkCx - ((inkL + inkR) / 2 - adv / 2) - w / 2;
  const h = Math.ceil(size * (o.boxK || 1.5));
  return text({
    id: o.id, name: o.name || 'Headline', content: t, font: F, weight, size, lh: 1, color: o.color || WHITE, align: 'center',
    x, y: o.base - (m.asc - m.desc) / 2 - h / 2, w, h, ls: ls ? r2(sp * 0.3) : undefined, group: o.group, opacity: o.opacity,
    gradient: o.gradient, shadow: o.shadow, fontStyle: style === 'italic' ? 'italic' : undefined,
  });
}
// A line matched to a reference line: the size from a sample letter's measured height, and the
// tracking that makes its ink as wide as the reference's (clamped, so it still looks set alike),
// centred where the reference's ink is centred. ref: [left, right, baseline, height of sample].
function matched(o) {
  const { weight = 700, style = 'normal', t, sample = 'I', ref: [L, R, base, tall], track = [-0.05, 0.05] } = o;
  const size = o.size ?? sizeFor(weight, style, sample, tall);
  const m = M(weight, style, size, t);
  const gaps = Math.max(1, [...t].length - 1);
  const ls = Math.min(track[1], Math.max(track[0], ((R - L) * EXPORT_K - (m.inkR - m.inkL)) / (gaps * size)));
  const inkW = (m.inkR - m.inkL + ls * size * gaps) / EXPORT_K;
  fits.push(`${o.id}: ${Math.round((L + R) / 2 - inkW / 2)}-${Math.round((L + R) / 2 + inkW / 2)} (ref ${L}-${R}) size ${size} ls ${r2(ls)}`);
  return line({ ...o, size, ls, cx: (L + R) / 2, base });
}

// ---------------------------------------------------------------- shared looks
// The glossy 3D words: a white face shading to ice blue, with a hard blue shadow straight down
// for the extrusion. The face's gradient and the shadow's colour change in the editor.
const FACE = { color1: '#FFFFFF', color2: '#C9DBFF', angle: 180 };
const deep = (d) => ({ x: 0, y: d, blur: 0, color: '#6C90EE' });
const word3d = (o) => matched({ weight: 900, style: 'italic', sample: 'l', gradient: FACE, color: '#EAF2FF', ...o });
// The lime of the app badge and the green buttons.
const LIME = { color1: '#B6F25A', color2: '#56C41E', angle: 150 };
// A soft light: a blurred circle.
const glow = (id, x, y, w, h, fill, opacity, blur = 120, g) => circle({ id, name: 'Light', x, y, w, h, fill, opacity, blur, group: g });
// The laurel sprigs from the first Roamo set: three leaves each, drawn as ellipses.
const LAUREL_L = 'M51.68 8.87 A40 20 78 0 1 68.32 87.13 A40 20 78 0 1 51.68 8.87 Z M3.41 71.36 A40 20 41 0 1 63.79 123.84 A40 20 41 0 1 3.41 71.36 Z M36.07 136.09 A38 20 39 0 1 95.13 183.91 A38 20 39 0 1 36.07 136.09 Z';
const LAUREL_R = 'M48.32 8.87 A40 20 102 0 1 31.68 87.13 A40 20 102 0 1 48.32 8.87 Z M96.59 71.36 A40 20 139 0 1 36.21 123.84 A40 20 139 0 1 96.59 71.36 Z M63.93 136.09 A38 20 141 0 1 4.87 183.91 A38 20 141 0 1 63.93 136.09 Z';
const laurel = (id, right, x, y, w, h, g, name) => vec({ id, name: name || (right ? 'Laurel right' : 'Laurel left'), path: right ? LAUREL_R : LAUREL_L, viewBox: '0 0 100 200', x, y, w, h, fill: WHITE, stroke: 'transparent', group: g });
// A filled handset, for the answer button.
const HANDSET = 'M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2Z';
const OBJ = (f) => `/elements/images/objects/${f}.png`;

// ---------------------------------------------------------------- board 1: travel eSIM
// The 3D phone's pose was fitted to the reference's phone outline on boards 1 to 3 (boards side by
// side with no gap): 98 points on its frame, outline error 1 to 3 px. Mapped back through that
// pose, the reference's screen rows land within a few px of roamo-screen-data.png's own, so the
// phone keeps that shipped screen. It sits on board 1 and runs over the right edge only, on into
// boards 2 and 3, behind their own layers.
const PHONE3D = { x: 622.68, y: 834.5, w: 2418.4, h: 3211.42, rotation3d: { yaw: 25.33, pitch: -39.97, roll: 15.72 } };
// The app badge's waves: three arcs about one centre, each fainter outward, as in the reference.
const WAVES_C = { x: 705, y: 1440 };
const wave = (id, r, opacity, g) => {
  const a0 = (-80 * Math.PI) / 180, a1 = (-22 * Math.PI) / 180;
  // the arc in a box of its own: from 80 degrees above the centre's right to 22 degrees above it
  const box = { x: WAVES_C.x - 12, y: WAVES_C.y - r - 12, w: r + 24, h: r + 24 };
  const p = (a) => [r2(12 + r * Math.cos(a)), r2(box.h - 12 + r * Math.sin(a))];
  const [sx, sy] = p(a0), [ex, ey] = p(a1);
  return vec({
    id, name: 'Logo wave', path: `M${sx} ${sy} A${r} ${r} 0 0 1 ${ex} ${ey}`, viewBox: `0 0 ${box.w} ${box.h}`, strokeOnly: true, baseStroke: 24,
    x: box.x, y: box.y, w: box.w, h: box.h, fill: WHITE, stroke: 'transparent', opacity, group: g,
  });
};
function board1() {
  const gh = group('rm1_g_head', 'Headline'), gl = group('rm1_g_logo', 'App logo'), gr = group('rm1_g_rating', 'Rating');
  // the navy pill, turned 5.5 degrees up to the right, its middle at (760, 737)
  const PILL = { cx: 760, cy: 737, w: 540, h: 58, rot: -5.5 };
  const pillText = line({ id: 'rm1_pill_text', name: 'Pill text', t: 'WITH YOUR UK NUMBER', weight: 800, size: 37, cx: PILL.cx, base: PILL.cy + 13, group: gh });
  pillText.rotation = PILL.rot;
  // its box turns about its own middle: move that middle onto the pill's, 13 px below which the
  // baseline runs, turned with the pill
  {
    const a = (PILL.rot * Math.PI) / 180;
    const bx = pillText.position.x + pillText.size.width / 2, by = pillText.position.y + pillText.size.height / 2;
    const dx = bx - PILL.cx, dy = by - PILL.cy;
    pillText.position = { x: r2(PILL.cx + dx * Math.cos(a) - dy * Math.sin(a) - pillText.size.width / 2), y: r2(PILL.cy + dx * Math.sin(a) + dy * Math.cos(a) - pillText.size.height / 2) };
  }
  return board({
    id: 'roamo_1', name: 'Travel eSIM', bg: '#1560EE', gradient: { color1: '#1D78F2', color2: '#0B3FE0', angle: 180 },
    elements: [
      device({
        id: 'rm1_phone', name: 'Phone (3D)', type: 'iphone-17-pro-max', style: '3d-studio', x: PHONE3D.x, y: PHONE3D.y, w: PHONE3D.w, h: PHONE3D.h,
        src: '/data/projects/roamo-screen-data.png', span: true, spanBehind: true,
        extra: { rotation3d: PHONE3D.rotation3d, lens3d: 50, bodyColor3d: '#1A1B20', naturalScreenshotWidth: 1320, naturalScreenshotHeight: 2868 },
      }),
      // pad 0.4: with the usual 0.8 em the box was 257 px wider than the word, and on a Mac, where
      // the headline is 1.25 times bigger, it ran 78 px past the left edge though no letter did.
      // The letters stay where they were: the box only narrows about its middle.
      word3d({ id: 'rm1_travel', name: '3D word', t: 'travel', ref: [203, 1097, 450, 253], shadow: deep(26), pad: 0.4, group: gh }),
      matched({ id: 'rm1_esim', name: 'Headline line 2', t: 'eSIM', weight: 800, sample: 'I', ref: [296, 922, 690, 175], track: [-0.05, 0.1], gradient: { color1: '#FFFFFF', color2: '#DCE7FF', angle: 180 }, color: WHITE, shadow: deep(14), group: gh }),
      rect({ id: 'rm1_pill', name: 'Pill', x: PILL.cx - PILL.w / 2, y: PILL.cy - PILL.h / 2, w: PILL.w, h: PILL.h, rot: PILL.rot, radius: PILL.h / 2, fill: NAVY, gradient: { color1: '#173A9E', color2: '#0A2470', angle: 180 }, stroke: '#3D63C9', sw: 3, group: gh }),
      pillText,
      // the badge: a lime disc with a soft shadow and a blurred shine, the letter and three waves
      circle({ id: 'rm1_logo', name: 'Logo', x: 200, y: 1024, w: 812, h: 812, fill: '#86DA3A', gradient: LIME, stroke: 'transparent', shadow: { x: 0, y: 26, blur: 50, color: 'rgba(10,40,140,0.35)' }, group: gl }),
      circle({ id: 'rm1_logo_shine', name: 'Logo shine', x: 300, y: 1090, w: 420, h: 420, fill: WHITE, opacity: 0.2, blur: 24, group: gl }),
      matched({ id: 'rm1_logo_letter', name: 'Logo letter', t: 'R', weight: 900, sample: 'R', ref: [352, 700, 1668, 405], color: WHITE, track: [0, 0], group: gl }),
      wave('rm1_wave_1', 145, 0.95, gl),
      wave('rm1_wave_2', 196, 0.6, gl),
      wave('rm1_wave_3', 244, 0.32, gl),
      // the rating: "Rated", the score between two laurels and the store under it
      laurel('rm1_laurel_l', false, 174, 2116, 92, 184, gr),
      matched({ id: 'rm1_rated', name: 'Rated', t: 'Rated', weight: 500, sample: 'R', ref: [340, 449, 2138, 31], color: WHITE, group: gr }),
      matched({ id: 'rm1_score', name: 'Score (sample)', t: '4.8', weight: 700, sample: '4', ref: [290, 502, 2263, 100], color: WHITE, group: gr }),
      matched({ id: 'rm1_store', name: 'Store line', t: 'in the App Store', weight: 500, sample: 'h', ref: [302, 487, 2301, 16], color: 'rgba(255,255,255,0.9)', group: gr }),
      laurel('rm1_laurel_r', true, 527, 2116, 92, 184, gr),
    ],
  });
}

// ---------------------------------------------------------------- board 2: Data plans
function board2() {
  const gh = group('rm2_g_head', 'Headline');
  return board({
    id: 'roamo_2', name: 'Data Plans', bg: '#5B9BEA', gradient: { color1: '#2F80EC', color2: '#DCEAF8', angle: 160 },
    elements: [
      // the light falling from the top middle
      glow('rm2_glow', 260, -520, 700, 900, '#FFFFFF', 0.4, 120),
      // the orange wifi sign, turned 40 degrees so its arcs open up to the right; its ink fills
      // the reference's (x 212 to 460, y 235 to 466)
      image({ id: 'rm2_wifi', name: 'Wifi', src: OBJ('object-wifi'), x: 215.2, y: 244, w: 282, h: 174.4, rot: 40, group: gh }),
      matched({ id: 'rm2_data', name: 'Headline', t: 'Data', weight: 600, sample: 'D', ref: [497, 1096, 467, 179], track: [-0.05, 0.08], color: WHITE, group: gh }),
      word3d({ id: 'rm2_plans', name: '3D word', t: 'plans', ref: [123, 1101, 721, 271], shadow: deep(26), group: gh }),
      matched({ id: 'rm2_countries', name: 'Countries (sample)', t: '190 COUNTRIES', weight: 700, sample: 'C', ref: [551, 1083, 910, 49], color: WHITE, group: gh }),
    ],
  });
}

// ---------------------------------------------------------------- board 3: Receive calls
// The phone hangs from the top: a flat phone 895 wide at (156, -208) shows the call screen, whose
// parts were placed by mapping this board's reference back onto the screen (screens/roamo.js).
const P3 = { x: 156, y: -208, w: 895 };
function board3() {
  const gs = group('rm3_g_swipe', 'Swipe to answer'), gh = group('rm3_g_head', 'Headline');
  return board({
    id: 'roamo_3', name: 'Receive Calls', bg: '#0A55F5', gradient: { color1: '#0A6BFF', color2: '#1E2EEE', angle: 180 },
    elements: [
      // clouds behind the phone, cut by the side edges
      art({ id: 'rm3_cloud_l', name: 'Cloud', src: OBJ('object-cloud-puff'), x: -700, y: 895, w: 890 }),
      art({ id: 'rm3_cloud_r', name: 'Cloud', src: OBJ('object-cloud'), x: 995, y: 985, w: 700 }),
      device({ id: 'rm3_phone', name: 'Phone', x: P3.x, y: P3.y, w: P3.w, h: phoneH(P3.w), src: '/data/projects/roamo-esim-screen-calls.jpg' }),
      // the glass bar over the phone: a see-through grey pill from x 70 that runs off the right
      // edge, the green answer button and the words
      rect({ id: 'rm3_bar', name: 'Bar', x: 70, y: 639, w: 1236, h: 278, radius: 139, fill: '#3A3F4A', fillOpacity: 0.62, stroke: 'rgba(255,255,255,0.35)', sw: 3, shadow: { x: 0, y: 18, blur: 40, color: 'rgba(0,20,80,0.3)' }, group: gs }),
      circle({ id: 'rm3_answer', name: 'Answer button', x: 96, y: 666.5, w: 222, h: 222, fill: '#86DA3A', gradient: LIME, stroke: '#D7FFB0', sw: 4, group: gs }),
      vec({ id: 'rm3_answer_icon', name: 'Phone icon', path: HANDSET, viewBox: '0 0 24 24', x: 157, y: 727.5, w: 100, h: 100, fill: '#1F5FD6', stroke: 'transparent', group: gs }),
      matched({ id: 'rm3_swipe', name: 'Bar text', t: 'Swipe To Answer', weight: 600, sample: 'S', ref: [429, 1094, 808, 61], color: WHITE, group: gs }),
      // the headline: a flat word with a soft glow, the 3D word and a flat line
      matched({ id: 'rm3_receive', name: 'Headline', t: 'Receive', weight: 600, sample: 'R', ref: [154, 1035, 1946, 165], track: [-0.05, 0.09], color: WHITE, shadow: { x: 0, y: 0, blur: 24, color: 'rgba(160,220,255,0.6)' }, group: gh }),
      word3d({ id: 'rm3_calls', name: '3D word', t: 'calls', ref: [110, 1085, 2290, 353], shadow: deep(28), group: gh }),
      matched({ id: 'rm3_abroad', name: 'Headline line 3', t: 'while abroad', weight: 600, sample: 'h', ref: [496, 1050, 2445, 65], color: WHITE, group: gh }),
      // a cloud in front of the 3D phone's corner at the bottom left
      art({ id: 'rm3_cloud_b', name: 'Cloud', src: OBJ('object-cloud'), x: -330, y: 2290, w: 590 }),
    ],
  });
}

// ---------------------------------------------------------------- board 4: In 1ne click
// The airliner was fitted to the reference's tail (fin, tailplane, tail cone, rear door): its
// picture is drawn for this pose (art3d/flight.js, object-airliner-white). Its tail runs over the
// left edge into board 3 and its nose on into board 5, in front of the boards' own layers as the
// reference's tail is in front of board 3's cloud.
const PLANE = { x: -104, y: 836, w: 2688 };
// The pills: [words, pill left, right, top, circle left, icon, the word's ink in the reference
// (left, right, baseline, cap height)]; each pill is 240 tall, its circle 205.
const PILLS = [
  ['Easy', 385, 870, 1590, 400, 'nut', [654, 813, 1733, 55]],
  ['Convenient', 205, 980, 1890, 225, 'cup', [502, 917, 2041, 56]],
  ['Fast', 350, 890, 2190, 370, 'bolt', [629, 774, 2345, 55]],
];
const ICONS = {
  // a hexagon nut: a hexagon with a round hole
  nut: { path: 'M12 2l8.66 5v10L12 22l-8.66-5V7z M12 8.4a3.6 3.6 0 1 0 0 7.2a3.6 3.6 0 1 0 0-7.2z', evenodd: true },
  // a cup with a ring handle and three wisps of steam
  cup: { path: 'M3.5 10.5h13v4.5a5.5 5.5 0 0 1-5.5 5.5h-2a5.5 5.5 0 0 1-5.5-5.5z M17.5 10.3a3.2 3.2 0 1 1 0 6.4a3.2 3.2 0 1 1 0-6.4z M17.5 11.9a1.6 1.6 0 1 0 0 3.2a1.6 1.6 0 1 0 0-3.2z M6.4 3.6a0.8 0.8 0 0 1 1.6 0v4a0.8 0.8 0 0 1-1.6 0z M9.9 2.6a0.8 0.8 0 0 1 1.6 0v5a0.8 0.8 0 0 1-1.6 0z M13.4 3.6a0.8 0.8 0 0 1 1.6 0v4a0.8 0.8 0 0 1-1.6 0z' },
  // a lightning bolt
  bolt: { path: 'M13.5 2L4.5 13.5h6L9.5 22l9-11.5h-6z' },
};
function board4() {
  const gh = group('rm4_g_head', 'Headline'), gp = group('rm4_g_pills', 'Features');
  const inSize = sizeFor(600, 'normal', 'I', 213);
  const pills = PILLS.flatMap(([t, L, R, top, cL, icon, ref], i) => {
    const n = i + 1, h = 240, d = 205, cy = top + h / 2;
    return [
      rect({ id: `rm4_pill_${n}`, name: 'Pill', x: L, y: top, w: R - L, h, radius: h / 2, fill: '#2E4152', fillOpacity: 0.55, stroke: 'rgba(176,218,250,0.9)', sw: 6, shadow: { x: 0, y: 10, blur: 30, color: 'rgba(40,90,160,0.25)' }, group: gp }),
      circle({ id: `rm4_pill_${n}_circle`, name: 'Icon circle', x: cL, y: cy - d / 2, w: d, h: d, fill: '#86DA3A', gradient: LIME, stroke: '#6CBF1E', sw: 5, group: gp }),
      vec({ id: `rm4_pill_${n}_icon`, name: 'Icon', path: ICONS[icon].path, evenodd: ICONS[icon].evenodd, viewBox: '0 0 24 24', x: cL + d / 2 - 46, y: cy - 46, w: 92, h: 92, fill: '#2B59E3', stroke: 'transparent', group: gp }),
      matched({ id: `rm4_pill_${n}_text`, name: 'Pill text', t, weight: 600, sample: t[0], ref, color: WHITE, group: gp }),
    ];
  });
  return board({
    id: 'roamo_4', name: 'One Click', bg: '#86B6F4', gradient: { color1: '#1F78F0', color2: '#EEF5FC', angle: 180 },
    elements: [
      matched({ id: 'rm4_in', name: 'Headline', t: 'In', weight: 600, size: inSize, ref: [203, 436, 534, 213], color: WHITE, group: gh }),
      circle({ id: 'rm4_one_circle', name: 'One badge', x: 598 - 114, y: 466 - 114, w: 228, h: 228, fill: '#86DA3A', gradient: LIME, stroke: '#D7FFB0', sw: 4, group: gh }),
      matched({ id: 'rm4_one', name: 'One', t: '1', weight: 700, sample: '1', ref: [571, 618, 519, 100], color: BLUE_INK, track: [0, 0], group: gh }),
      line({ id: 'rm4_ne', name: 'Headline part 2', t: 'ne', weight: 600, size: inSize, left: 760, base: 534, group: gh }),
      word3d({ id: 'rm4_click', name: '3D word', t: 'click', ref: [107, 1150, 991, 389], shadow: deep(26), group: gh }),
      art({ id: 'rm4_plane', name: 'Airliner', src: OBJ('object-airliner-white'), x: PLANE.x, y: PLANE.y, w: PLANE.w, span: true }),
      ...pills,
    ],
  });
}

// ---------------------------------------------------------------- board 5: a number for travel
// The last board of the first Roamo set, kept: the user count between laurels, a white pill with
// the number, and "a number for travel". The airliner from board 4 flies across its middle.
function board5() {
  const gu = group('rm5_g_users', 'Users'), gn = group('rm5_g_number', 'Phone number'), gh = group('rm5_g_head', 'Headline');
  return board({
    id: 'roamo_5', name: 'A Number For Travel', bg: '#0A8CFF', gradient: { color1: '#0A8CFF', color2: '#2F55FF', angle: 180 },
    elements: [
      laurel('rm5_laurel_l', false, 329, 160, 116, 232, gu),
      text({ id: 'rm5_users', name: 'Count (sample)', content: '1m+', font: F, weight: 700, size: 193.5, color: WHITE, align: 'center', x: 412, y: 123, w: 384, h: 283, ls: -1.16, group: gu }),
      text({ id: 'rm5_users_label', name: 'Label', content: 'Users', font: F, weight: 600, size: 75.3, color: WHITE, align: 'center', x: 481, y: 306, w: 235, h: 110, group: gu }),
      laurel('rm5_laurel_r', true, 761, 160, 116, 232, gu),
      rect({ id: 'rm5_pill', name: 'Pill', x: 150, y: 580, w: 1120, h: 280, radius: 140, fill: WHITE, stroke: 'transparent', shadow: { x: 0, y: 18, blur: 40, color: 'rgba(0,30,120,0.25)' }, group: gn }),
      image({ id: 'rm5_flag', name: 'Flag', src: '/elements/images/stickers/sticker-flag-uk.png', x: 148, y: 590, w: 260, h: 260, group: gn }),
      text({ id: 'rm5_number', name: 'Number (sample)', content: '+44 1234 5678', font: F, weight: 700, size: 118, color: '#1A5CFF', align: 'left', x: 432, y: 632, w: 790, h: 172, ls: -0.35, group: gn }),
      text({ id: 'rm5_a_number', name: 'Headline', content: 'a number', font: F, weight: 600, size: 181.1, color: WHITE, align: 'center', x: 233, y: 1620, w: 809, h: 264, ls: -0.54, group: gh }),
      text({ id: 'rm5_travel', name: '3D word', content: 'travel', font: F, weight: 900, size: 372.7, color: '#EAF2FF', gradient: FACE, align: 'center', x: 34, y: 1637, w: 1034, h: 544, ls: -3.91, fontStyle: 'italic', shadow: deep(22), group: gh }),
      circle({ id: 'rm5_for_badge', name: 'For badge', x: 760, y: 1790, w: 124, h: 124, fill: '#86DA3A', gradient: LIME, stroke: 'transparent', group: gh }),
      text({ id: 'rm5_for', name: 'For', content: 'for', font: F, weight: 700, size: 46, color: WHITE, align: 'center', x: 767, y: 1817, w: 110, h: 69, group: gh }),
      text({ id: 'rm5_tagline', name: 'Tagline', content: 'Numbers - SMS - Calls', font: F, weight: 600, size: 56.7, color: WHITE, align: 'center', x: 297, y: 2169, w: 610, h: 83, group: gh }),
    ],
  });
}

// ---------------------------------------------------------------- other sizes
// Every device (src/lib/deviceSets/layout.ts) lays boards 2 and 5 out well on the iPads and
// tablets by itself, and board 1 on the tablets. Where it does not, a board keeps a layout of its
// own for that size, as Tapveil, Bluffjam and Hmmwise do:
// - Board 1 on the iPads (board1Tall below): the headline came out at a third of the width.
// - Board 4's airliner runs over both side edges, and Every device keeps a layer that crosses the
//   right edge against that edge at the new height. On the wider iPads and tablets its fin then
//   slid into the board's middle, over "click", and the pills came out small. Scaled whole there
//   (the board's colours fill the sides), the fin stays at the foot of "click" as in the reference,
//   the pills keep their size, and the nose still runs on into board 5.
// - Board 3's glass bar is as wide as the board, so Every device stretches it across the board on
//   its own, apart from the button and the words on it: on the iPads it ran 330 to 450 px left of
//   the button. There the board keeps the phone and the bar together, centred, the bar running off
//   the right edge as on the iPhone, the headline under them about as big as Every device set it,
//   and the clouds against the edges they cross.
// - On the Mac's 2560 x 1600 boards, board 1 came out as small words over a small badge, board 3's
//   bar ran through "Receive" and board 4's pills sat on "click" and the airliner. Every board
//   keeps a Mac composition (MAC_PLACES), the words in a column on the left, centred at x 700.
// place(k, x, y, left, top) takes the point (x, y) of the iPhone board to (left, top) on the other
// board and scales by k. A layer takes its own entry, or else its group's; an entry made by
// fixed() is the layer's box as it is (the bar, made longer to run off the right edge: a rectangle
// stretches cleanly, and its round ends stay round).
const place = (k, x, y, left, top) => ({ k, dx: left - x * k, dy: top - y * k });
const fixed = (x, y, w, h) => ({ box: { x: r2(x), y: r2(y), width: r2(w), height: r2(h) } });
function sizeLayout(b, placements) {
  const templateLayout = {};
  for (const el of b.elements) {
    const p = placements[el.id] || placements[el.groupId];
    if (!p) throw new Error(`${b.id}: no place for ${el.id}`);
    templateLayout[el.id] = p.box || {
      x: r2(el.position.x * p.k + p.dx), y: r2(el.position.y * p.k + p.dy),
      width: r2(el.size.width * p.k), height: r2(el.size.height * p.k),
    };
  }
  return { templateLayout };
}

// Board 3 on a tall board W x H: the phone at scale kp, centred and hanging from the top as on the
// iPhone, with the bar from 86 px left of it (at the iPhone's size) to 100 px past the right edge;
// the headline at scale kh, centred, "abroad"'s baseline as far above the foot as on the iPhone
// (177 px at the iPhone's height); the clouds at the new height against the edges they cross.
function board3Tall(b, W2, H2, kp, kh) {
  const u = H2 / H;
  const left = W2 / 2 - (P3.w / 2) * kp, top = P3.y * kp;
  const ph = place(kp, P3.x, P3.y, left, top);
  const barL = left + (70 - P3.x) * kp;
  return sizeLayout(b, {
    rm3_phone: ph,
    rm3_g_swipe: ph,
    rm3_bar: fixed(barL, top + (639 - P3.y) * kp, W2 + 100 * kp - barL, 278 * kp),
    // the headline's ink runs from x 110 to 1085
    rm3_g_head: place(kh, 597.5, 2445, W2 / 2, H2 - 177 * u),
    rm3_cloud_l: place(u, 0, 0, 0, 0),
    rm3_cloud_r: place(u, W, 0, W2, 0),
    rm3_cloud_b: place(u, 0, H, 0, H2),
  });
}

// Board 1 on a tall board W2 x H2. Every device read the headline (it has the navy pill) and the
// badge as one picture and shrank the headline with it: on the iPads "travel" took a third of the
// board's width while the badge grew. Here the headline (ink x 199 to 1101, "travel"'s top at y
// 197 to the pill's foot at 790) is set at scale kh, centred, as far from the top as on the
// iPhone at the new height; the badge at scale kl, centred, as far under the pill as on the iPhone;
// the rating at scale kr, its foot as far above the board's as on the iPhone and its middle a third
// of the way across; the 3D phone where Every device keeps it, against the right edge at the new
// height, so it still runs on into board 2.
function board1Tall(b, W2, H2, kh, kl, kr) {
  const u = H2 / H;
  const headTop = 197 * u, headFoot = headTop + (790 - 197) * kh;
  return sizeLayout(b, {
    rm1_g_head: place(kh, 650, 197, W2 / 2, headTop),
    rm1_g_logo: place(kl, 606, 1024, W2 / 2, headFoot + (1024 - 790) * u),
    rm1_g_rating: place(kr, 396.5, 2310, W2 / 3, H2 - (H - 2310) * u),
    rm1_phone: place(u, W, 0, W2, 0),
  });
}

const MAC = { w: 2560, h: 1600 };
const WORDS_X = 700;
const MAC_PLACES = {
  // The headline (ink x 199 to 1101, from "travel"'s top at y 197 to the pill's foot at 790) 1.25
  // times as big over the rating, the two centred on the board's height in the words' column; the
  // badge 0.9 times as big in the middle; the 3D phone where Every device keeps it, against the
  // right edge at the Mac's height (0.61 of the iPhone's), on into board 2.
  roamo_1: {
    rm1_g_head: place(1.25, 650, 197, WORDS_X, 250),
    rm1_g_rating: place(1.1, 396.5, 2089, WORDS_X, 1111),
    rm1_g_logo: place(0.9, 606, 1430, 1800, 800),
    rm1_phone: place(MAC.h / H, W, 0, MAC.w, 0),
  },
  // Board 1's phone fills the left of this board up to x 870, behind it; the headline (ink x 123 to
  // 1101 and y 235 to 910) 1.3 times as big in the rest, centred on the board's height, and the
  // light over it.
  roamo_2: {
    rm2_g_head: place(1.3, 612, 235, 1715, 361),
    rm2_glow: place(1.3, 612, 235, 1715, 361),
  },
  // The headline (ink x 110 to 1085, y 1781 to "abroad"'s baseline at 2445) 1.15 times as big in the
  // words' column, centred on the board's height; the phone 0.76 times as big on the right,
  // hanging from the top as on the iPhone, with the bar from 65 px left of it to 76 px past the
  // right edge; clouds peeking in at the corners on the left and behind the phone on the right.
  roamo_3: {
    rm3_g_head: place(1.15, 597.5, 1781, WORDS_X, 410),
    rm3_phone: place(0.76, P3.x, P3.y, 1560, P3.y * 0.76),
    rm3_g_swipe: place(0.76, P3.x, P3.y, 1560, P3.y * 0.76),
    rm3_bar: fixed(1560 + (70 - P3.x) * 0.76, P3.y * 0.76 + (639 - P3.y) * 0.76, MAC.w + 76 - (1560 + (70 - P3.x) * 0.76), 278 * 0.76),
    rm3_cloud_l: place(0.8, -700, 895, -560, -150),
    rm3_cloud_r: place(0.8, W, 985, MAC.w, 760),
    rm3_cloud_b: place(1, -330, 2290, -330, 1290),
  },
  // The headline as big as on the iPhone at the top left ("click"'s ink from x 200, "In" from y
  // 217); the pills 0.85 times as big at the top right; the airliner 0.85 times as big across the
  // foot of both, wholly on this board, its fin at the foot of "click" as on the iPhone (the fin's
  // tip is 121 px in from the picture's left and 15 px down, 90 px left of "click"'s ink and 140 px
  // above its baseline).
  roamo_4: {
    rm4_g_head: place(1, 107, 321, 200, 217),
    rm4_plane: place(0.85, PLANE.x, PLANE.y, 200 - 90 - 121 * 0.85, 217 + 670 - 140 - 15 * 0.85),
    rm4_g_pills: place(0.85, 592.5, 1590, 1950, 217),
  },
  // The headline 1.15 times as big in the words' column, centred on the board's height; the user
  // count over the number pill on the right, the pill running off the right edge by its iPhone
  // share.
  roamo_5: {
    rm5_g_head: place(1.15, 603, 1620, 720, 437),
    rm5_g_users: place(1, 603, 160, 1950, 480),
    rm5_g_number: place(1, 1270, 580, MAC.w + 64, 820),
  },
};
// Board 1 on the iPads: [format, width, height, headline, badge and rating scales]
const IPAD_1 = [['ipad-pro-13', 2064, 2752, 1.2, 1.1, 1.1], ['ipad-11', 1668, 2420, 1.1, 0.95, 1]];
// Board 3 on the iPads: [format, width, height, phone scale, headline scale]
const IPAD_3 = [['ipad-pro-13', 2064, 2752, 0.95, 1.3], ['ipad-11', 1668, 2420, 0.82, 1.15]];
const SCALED_4 = ['ipad-pro-13', 'ipad-11', 'android', 'tablet-7', 'tablet-10'];

function build() {
  const boards = [board1(), board2(), board3(), board4(), board5()];
  for (const b of boards) b.deviceSets = { mac: sizeLayout(b, MAC_PLACES[b.id]) };
  for (const [f, w, h, kh, kl, kr] of IPAD_1) boards[0].deviceSets[f] = board1Tall(boards[0], w, h, kh, kl, kr);
  for (const [f, w, h, kp, kh] of IPAD_3) boards[2].deviceSets[f] = board3Tall(boards[2], w, h, kp, kh);
  for (const f of SCALED_4) boards[3].deviceSets[f] = { layout: 'scaled' };
  return boards;
}

// the layout asks for measurements until it asks for nothing new (sizes come from measured letters)
for (let pass = 0; pass < 5; pass++) {
  fits.length = 0;
  build();
  if (!wanted.size) break;
  await measureWanted();
}
fits.length = 0;
const projectData = build();
for (const f of fits) console.log(f);

writeTemplate('roamo-esim', {
  id: 'template_roamo_esim',
  name: 'Roamo eSIM',
  description: 'App Store & Play Store screenshots for a travel eSIM, roaming data or second phone number app. Bright blue boards with glossy 3D words in Outfit. Five boards: "travel eSIM" over a navy pill, a big lime app badge and a rating, with a 3D phone tipped far back that runs on across the next two boards; "Data plans" with an orange wifi sign over that phone; a phone hanging from the top with the keep your number screen, a glass swipe to answer bar and "Receive calls while abroad" among clouds; a white airliner flying under "In 1ne click" with three glass feature pills; and a phone number pill under a user count with "a number for travel". The backgrounds, the pills, the badge, the laurels, the buttons, the icons and every word are shapes and text, so their colours and words change in the editor. The airliner, the clouds, the wifi sign and the flag are pictures from the Images library, and the screens in the phones are pictures: swap them for your own. The rating, the country count, the user count and the phone number are samples, marked in the layer names.',
  // The first set's preview, roamo-esim.jpg, has shipped: desktop builds and published CLIs
  // (1.0.20 among them) download it by name and check its SHA-256, so it stays as it was and
  // this set's preview has a name of its own (AGENTS.md rule 89).
  previewImage: '/data/projects/previews/roamo-esim-v2.jpg',
  timestamp: '2026-12-21T00:00:00.000Z',
  projectData,
});
