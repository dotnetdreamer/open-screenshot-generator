// Orlume demo pictures: twelve portrait styles (720 x 1080 cards for the boards' wall), the
// phone screens (add a selfie, styles, a finished shoot) and the photo in board 3's clip card.
// Every style is the same library photo, portraits/portrait-as555020605 (Adobe Stock 555020605),
// set in a scene drawn here in CSS: gradients, blurred lights and shapes, and the subject relit by
// colour layers masked to her outline. Each style also dresses her in its own colours, frames
// her at its own distance and may mirror her, so the wall reads as twelve looks rather than one
// picture twelve times. The selfie keeps the photo's own denim jacket and mustard top. The clip
// photo sets the same woman in a drawn park. Every name, handle and number on the screens is
// made up.
const fs = require('fs');
const path = require('path');
const { statusBar, homeIndicator, page, ROOT } = require('./common');
const { fromRoot } = require('../paths');
const sharp = fromRoot('sharp');
const OUT = (n) => path.resolve(ROOT, 'public/data/projects', `orlume-portraits-${n}.jpg`);

// The photos go in as data URLs: a CSS mask from a file:// URL counts as another origin, and
// Chromium then draws the masked light over the whole box instead of over the person.
const dataUrl = (rel) => 'data:image/png;base64,' + fs.readFileSync(path.join(ROOT, 'public', rel)).toString('base64');
const FACE_REL = 'elements/images/portraits/portrait-as555020605.png';
const FACE = dataUrl(FACE_REL); // 723 x 1000, cut at the waist
const FACE_W = 723, FACE_AR = 1000 / 723;
// The middle of her face in the photo, the point a style's `at` places, and the ends of the flat
// cut at her waist on the photo's bottom row (its sides are clear).
const FACE_C = { x: 430, y: 255 };
const CUT = [3, 634];
// The styles' zoom values are her width as a share of the scene's, times ZK.
const ZK = 0.88;

// ------------------------------------------------------------------ her outfits
// A style's outfit recolours her jacket and her top in the photo itself. The jacket is the only
// blue in it and the top the only strong yellow, so each is keyed by colour below her chin. A
// keyed pixel takes the new colour's hue and saturation, and its lightness follows the old one's
// around the garment's mean, times k, so the folds, seams and weave stay. The stitching and the
// buttons are not blue and keep their own colours, as real ones would.
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const hsl = (r, g, b) => {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
  if (!d) return [0, 0, l];
  const s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
  const h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s, l];
};
const rgb = (h, s, l) => {
  const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = l - c / 2;
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return [(r + m) * 255, (g + m) * 255, (b + m) * 255];
};
let keyed;
const keyPhoto = async () => {
  if (keyed) return keyed;
  const { data, info } = await sharp(path.join(ROOT, 'public', FACE_REL)).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const n = info.width * info.height, jacket = new Float32Array(n), top = new Float32Array(n), light = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    if (!data[4 * i + 3]) continue;
    const r = data[4 * i], g = data[4 * i + 1], b = data[4 * i + 2], y = Math.floor(i / info.width);
    const mx = Math.max(r, g, b), sat = mx ? (mx - Math.min(r, g, b)) / mx : 0;
    const [h, , l] = hsl(r, g, b);
    light[i] = l;
    jacket[i] = smooth(4, 16, b - r) * smooth(370, 410, y);
    top[i] = smooth(22, 30, h) * (1 - smooth(55, 62, h)) * smooth(0.42, 0.55, sat) * smooth(0.12, 0.25, mx / 255) * smooth(520, 560, y);
  }
  const mean = (m) => { let s = 0, w = 0; for (let i = 0; i < n; i++) if (m[i] > 0.5) { s += light[i] * m[i]; w += m[i]; } return s / w; };
  return (keyed = { data, info, light, parts: [[jacket, mean(jacket)], [top, mean(top)]] });
};
const hexRgb = (hex) => { const v = parseInt(hex.slice(1), 16); return [(v >> 16) & 255, (v >> 8) & 255, v & 255]; };
// outfit: [[jacket colour, k], [top colour, k]]; flip mirrors her. Each look is made once.
const LOOKS = new Map();
const dress = async (outfit, flip) => {
  if (!outfit && !flip) return FACE;
  const key = JSON.stringify([outfit, !!flip]);
  if (!LOOKS.has(key)) {
    const { data, info, light, parts } = await keyPhoto();
    const px = Buffer.from(data);
    (outfit || []).forEach(([hex, k], p) => {
      const [m, mean] = parts[p], [ch, cs, cl] = hsl(...hexRgb(hex));
      for (let i = 0; i < m.length; i++) {
        if (m[i] <= 0) continue;
        const c = rgb(ch, cs, Math.min(1, Math.max(0, cl + k * (light[i] - mean))));
        for (let j = 0; j < 3; j++) px[4 * i + j] = Math.round(data[4 * i + j] + (c[j] - data[4 * i + j]) * m[i]);
      }
    });
    let img = sharp(px, { raw: { width: info.width, height: info.height, channels: 4 } });
    if (flip) img = img.flop();
    LOOKS.set(key, 'data:image/png;base64,' + (await img.png().toBuffer()).toString('base64'));
  }
  return LOOKS.get(key);
};
// The photo each style shows: every page waits for ready() before scene() runs.
const LOOK = {};
const ready = async () => { for (const [id, st] of Object.entries(STYLES)) LOOK[id] ??= await dress(st.outfit, st.flip); };

const FONT_LINK = '<link href="https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,200..800&family=Inter+Tight:wght@700;800&display=block" rel="stylesheet">';
const withFonts = (html) => html.replace('</head>', FONT_LINK + '</head>');

// A small seeded random, so every shot of a style comes out the same.
const rng = (seed) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const pick = (r, list) => list[Math.floor(r() * list.length)];
const f1 = (n) => n.toFixed(1);

// n soft round lights in a part of the scene (area as shares of w and h): sizes from a to b px.
// o.avoid ({ x, y, r } in px) leaves out any light that would touch that circle (her face).
const lights = (r, n, w, h, o) => {
  const [x0, y0, x1, y1] = o.area || [0, 0, 1, 1];
  let s = '';
  for (let i = 0; i < n; i++) {
    const d = o.a + r() * (o.b - o.a);
    const x = (x0 + r() * (x1 - x0)) * w - d / 2, y = (y0 + r() * (y1 - y0)) * h - d / 2;
    const op = o.op[0] + r() * (o.op[1] - o.op[0]);
    const blur = o.blur[0] + r() * (o.blur[1] - o.blur[0]);
    const c = pick(r, o.colors);
    if (o.avoid && Math.hypot(x + d / 2 - o.avoid.x, y + d / 2 - o.avoid.y) < o.avoid.r + d / 2 + blur) continue;
    const fill = o.ring ? `radial-gradient(circle,${c} 0 55%,rgba(255,255,255,.0) 72%)` : c;
    // flat: glints on water, wider than tall
    s += `<i style="left:${f1(x)}px;top:${f1(y)}px;width:${f1(d)}px;height:${f1(d * (o.flat || 1))}px;background:${fill};opacity:${op.toFixed(2)};filter:blur(${f1(blur)}px)"></i>`;
  }
  return s;
};
// Leaves: pointed ovals at random turns.
const leaves = (r, n, w, h, o) => {
  const [x0, y0, x1, y1] = o.area || [0, 0, 1, 1];
  let s = '';
  for (let i = 0; i < n; i++) {
    const d = o.a + r() * (o.b - o.a);
    const x = (x0 + r() * (x1 - x0)) * w - d / 2, y = (y0 + r() * (y1 - y0)) * h - d / 2;
    const blur = o.blur[0] + r() * (o.blur[1] - o.blur[0]);
    s += `<b style="left:${f1(x)}px;top:${f1(y)}px;width:${f1(d)}px;height:${f1(d * 0.62)}px;background:${pick(r, o.colors)};border-radius:0 100% 0 100%;transform:rotate(${Math.round(r() * 360)}deg);opacity:${(o.op[0] + r() * (o.op[1] - o.op[0])).toFixed(2)};filter:blur(${f1(blur)}px)"></b>`;
  }
  return s;
};
// A pine: three stacked triangles on a short trunk, bottom centre at (x, y).
const pine = (x, y, hh, color, blur) => {
  const w = hh * 0.56;
  const tier = (top, ht, ww) => `<b style="left:${f1(x - ww / 2)}px;top:${f1(top)}px;width:${f1(ww)}px;height:${f1(ht)}px;background:${color};clip-path:polygon(50% 0,100% 100%,0 100%);filter:blur(${blur}px)"></b>`;
  return tier(y - hh, hh * 0.45, w * 0.62) + tier(y - hh * 0.72, hh * 0.48, w * 0.82) + tier(y - hh * 0.46, hh * 0.46, w) +
    `<b style="left:${f1(x - hh * 0.04)}px;top:${f1(y - hh * 0.02)}px;width:${f1(hh * 0.08)}px;height:${f1(hh * 0.1)}px;background:${color};filter:blur(${blur}px)"></b>`;
};
// A peony d px wide round (x, y): a deep pink heart under rings of cupped petals, each petal pale
// at its rim and deeper toward the middle, the outer ring widest. c is [rim, petal, heart].
const peony = (r, x, y, d, c, blur) => {
  const petal = (px, py, pw, deg, op) => `<i style="left:${f1(px - pw / 2)}px;top:${f1(py - pw * 0.34)}px;width:${f1(pw)}px;height:${f1(pw * 0.68)}px;border-radius:50% 50% 46% 46%/62% 62% 38% 38%;background:radial-gradient(ellipse 70% 90% at 50% 100%,${c[1]} 0,${c[1]} 40%,${c[0]} 100%);box-shadow:inset 0 -${f1(pw * 0.06)}px ${f1(pw * 0.12)}px rgba(120,30,60,.25);transform:rotate(${deg.toFixed(0)}deg);opacity:${op}"></i>`;
  let s = `<div style="position:absolute;left:0;top:0;width:100%;height:100%;filter:blur(${blur}px)">`;
  s += `<i style="left:${f1(x - d * 0.42)}px;top:${f1(y - d * 0.36)}px;width:${f1(d * 0.84)}px;height:${f1(d * 0.72)}px;background:radial-gradient(circle,${c[2]} 0,${c[1]} 70%,rgba(0,0,0,0) 72%)"></i>`;
  for (const [ring, n, size, op] of [[0.36, 13, 0.4, 0.96], [0.25, 11, 0.34, 0.95], [0.14, 9, 0.28, 0.93], [0.05, 6, 0.22, 0.9]]) {
    const turn = r() * Math.PI * 2;
    for (let i = 0; i < n; i++) {
      // ruffled, not in neat rings: every petal strays a little in angle and in distance
      const a = turn + (i / n) * Math.PI * 2 + (r() - 0.5) * 0.7, rr = ring * (0.8 + r() * 0.4);
      const px = x + Math.cos(a) * d * rr, py = y + Math.sin(a) * d * rr * 0.8;
      // each petal faces out from the middle, its rim on the outside
      s += petal(px, py, d * size * (0.85 + r() * 0.3), (a * 180) / Math.PI + 90, op);
    }
  }
  return s + `<i style="left:${f1(x - d * 0.08)}px;top:${f1(y - d * 0.07)}px;width:${f1(d * 0.16)}px;height:${f1(d * 0.14)}px;background:radial-gradient(circle,${c[2]},rgba(0,0,0,0) 75%)"></i></div>`;
};

// ------------------------------------------------------------------ the twelve styles
// bg: the backdrop's own CSS; back(r, w, h) and front(r, w, h): shapes behind and in front of the
// subject; sub: a CSS filter on the subject; glow: a filter on a copy of the subject behind her,
// faded toward the bottom (light round her head and shoulders); light: colour layers masked to
// her outline; grade: a layer over everything; vig and grain: strengths. zoom times ZK is her
// width as a share of the scene's width.
const STYLES = {
  linen: {
    name: 'Linen Studio', seed: 11, zoom: 1.18, at: [0.5, 0.35], dof: 0,
    outfit: [['#E3D7C3', 0.8], ['#F7F3EC', 0.6]],
    bg: 'background:radial-gradient(ellipse 72% 56% at 50% 34%,#F1E7D8 0%,#DCCBB3 42%,#AE967B 78%,#806A55 100%)',
    sub: 'contrast(1.06) saturate(.92) brightness(1.02)',
    light: [
      { bg: 'linear-gradient(100deg,rgba(255,238,214,1),rgba(255,238,214,0) 55%)', mode: 'soft-light', op: 0.8 },
      { bg: 'linear-gradient(270deg,rgba(70,46,30,1),rgba(70,46,30,0) 50%)', mode: 'multiply', op: 0.3 },
    ],
    vig: 0.5, grain: 0.07,
  },
  sunset: {
    name: 'Sunset Glow', seed: 23, zoom: 0.92, at: [0.55, 0.3], rot: -2.5, dof: 2,
    outfit: [['#4B2F24', 0.85], ['#E6CBA0', 0.7]],
    bg: 'background:linear-gradient(180deg,#3B2252 0%,#8C3A6E 24%,#DA5E50 46%,#F59A4C 60%,#FFC774 70%,#EE8C49 82%,#8A3F3C 100%)',
    back: (r, w, h) =>
      `<i style="left:${f1(w * 0.5 - w * 0.36)}px;top:${f1(h * 0.5 - w * 0.36)}px;width:${f1(w * 0.72)}px;height:${f1(w * 0.72)}px;background:radial-gradient(circle,#FFF6DC 0,#FFE09A 22%,rgba(255,190,100,.55) 45%,rgba(255,150,80,0) 70%)"></i>` +
      `<b style="left:${f1(-w * 0.2)}px;top:${f1(h * 0.7)}px;width:${f1(w * 0.8)}px;height:${f1(h * 0.4)}px;border-radius:50%;background:#5B2A3E;filter:blur(3px);opacity:.85"></b>` +
      `<b style="left:${f1(w * 0.45)}px;top:${f1(h * 0.74)}px;width:${f1(w * 0.9)}px;height:${f1(h * 0.4)}px;border-radius:50%;background:#4A2235;filter:blur(3px);opacity:.9"></b>` +
      lights(r, 7, w, h, { a: w * 0.03, b: w * 0.09, colors: ['#FFE6B0', '#FFC98A'], op: [0.25, 0.6], blur: [1, 3], area: [0.1, 0.2, 0.9, 0.6] }),
    glow: 'drop-shadow(0 0 3px #FFE2B0) drop-shadow(0 0 12px #FFB458) drop-shadow(0 0 26px #FF8A3D)',
    sub: 'brightness(.88) contrast(1.08) saturate(1.08) sepia(.14)',
    light: [
      { bg: 'linear-gradient(180deg,rgba(255,176,86,1) 0%,rgba(255,176,86,0) 58%)', mode: 'soft-light', op: 0.9 },
      { bg: 'linear-gradient(90deg,rgba(255,120,100,1),rgba(255,120,100,0) 38%,rgba(255,186,100,0) 62%,rgba(255,186,100,1))', mode: 'overlay', op: 0.4 },
    ],
    front: (r, w, h) => [[0.78, 0.3, 0.07], [0.7, 0.4, 0.035], [0.86, 0.2, 0.05]].map(([x, y, d]) =>
      `<i style="left:${f1(x * w)}px;top:${f1(y * h)}px;width:${f1(d * w)}px;height:${f1(d * w)}px;background:radial-gradient(circle,rgba(255,236,190,.55),rgba(255,236,190,0) 70%)"></i>`).join(''),
    grade: { bg: 'linear-gradient(180deg,rgba(255,140,60,.5),rgba(120,40,90,.4))', mode: 'soft-light', op: 0.6 },
    vig: 0.55, grain: 0.06,
  },
  snow: {
    name: 'First Snow', seed: 37, zoom: 0.86, at: [0.44, 0.3], rot: 2, dof: 4,
    outfit: [['#B5242C', 1], ['#EFE9DF', 0.7]],
    bg: 'background:linear-gradient(180deg,#93A9BF 0%,#B9C9D8 38%,#DFE7EF 66%,#F3F6F9 100%)',
    // far pines pale and small, near ones dark and big; the lens blurs them all
    back: (r, w, h) =>
      [[0.32, 0.58, 0.3, '#8FA3B4', 4], [0.6, 0.56, 0.26, '#95A9B9', 4], [0.46, 0.6, 0.34, '#8399AB', 4],
        [0.04, 0.72, 0.62, '#3E5663', 3], [0.2, 0.64, 0.44, '#566E7B', 3], [0.94, 0.74, 0.7, '#354C59', 3], [0.76, 0.62, 0.4, '#5C7482', 3]]
        .map(([x, y, s, c, b]) => pine(x * w, y * h, s * h, c, b)).join('') +
      `<b style="left:-10px;top:${f1(h * 0.62)}px;width:${w + 20}px;height:${f1(h * 0.4)}px;background:linear-gradient(180deg,rgba(240,245,250,0),#EEF3F7 35%)"></b>` +
      lights(r, 40, w, h, { a: 2, b: 7, colors: ['#FFFFFF'], op: [0.5, 0.95], blur: [0.8, 2], area: [0, 0, 1, 0.8] }),
    glow: 'drop-shadow(0 0 10px rgba(255,255,255,.7))',
    sub: 'brightness(1.04) contrast(1.03) saturate(.84)',
    light: [{ bg: 'linear-gradient(180deg,rgba(205,226,255,1),rgba(205,226,255,0) 60%)', mode: 'soft-light', op: 0.6 }],
    // the near flakes stay off her face, and the big ones fall low or out at the sides
    front: (r, w, h, face) =>
      lights(r, 26, w, h, { a: 2.5, b: 5, colors: ['#FFFFFF'], op: [0.7, 1], blur: [0, 0.6], avoid: face }) +
      lights(r, 4, w, h, { a: 10, b: 22, colors: ['#FFFFFF'], op: [0.5, 0.85], blur: [2.5, 4.5], area: [0, 0.6, 1, 1], avoid: face }) +
      lights(r, 3, w, h, { a: 10, b: 20, colors: ['#FFFFFF'], op: [0.5, 0.85], blur: [2.5, 4.5], area: [0, 0.05, 0.16, 0.55], avoid: face }),
    grade: { bg: '#BFD3EA', mode: 'soft-light', op: 0.3 },
    vig: 0.3, grain: 0.05,
  },
  sea: {
    name: 'Sea Breeze', seed: 41, zoom: 0.92, at: [0.56, 0.3], rot: -2, dof: 2, flip: true,
    outfit: [['#F1EEE8', 0.75], ['#8FC1DE', 0.9]],
    bg: 'background:linear-gradient(180deg,#5E9FD6 0%,#97C6EA 34%,#D9ECF7 56%,#EAF4F9 58%)',
    back: (r, w, h) =>
      `<b style="left:-10px;top:${f1(h * 0.575)}px;width:${w + 20}px;height:${f1(h * 0.45)}px;background:linear-gradient(180deg,#3F98BF 0%,#2B84AA 30%,#3C9EBB 70%,#77C3CF 100%);filter:blur(1.2px)"></b>` +
      lights(r, 5, w, h, { a: w * 0.3, b: w * 0.55, colors: ['#FFFFFF'], op: [0.4, 0.75], blur: [8, 14], area: [0, 0.02, 1, 0.3] }) +
      lights(r, 22, w, h, { a: 3, b: 10, flat: 0.28, colors: ['#FFFFFF', '#E8F8FF'], op: [0.55, 1], blur: [0.4, 1.2], area: [0.02, 0.585, 0.98, 0.66] }),
    glow: 'drop-shadow(0 0 8px rgba(255,255,255,.6))',
    sub: 'brightness(1.06) saturate(1.04)',
    light: [{ bg: 'linear-gradient(225deg,rgba(255,242,214,1),rgba(255,242,214,0) 52%)', mode: 'soft-light', op: 0.6 }],
    grade: { bg: 'linear-gradient(180deg,rgba(150,210,255,.6),rgba(255,226,186,.5))', mode: 'soft-light', op: 0.4 },
    vig: 0.25, grain: 0.04,
  },
  autumn: {
    name: 'Copper Leaves', seed: 53, zoom: 1.3, at: [0.5, 0.37], rot: 6, dof: 3,
    outfit: [['#A8743F', 0.9], ['#1C1A18', 0.6]],
    bg: 'background:radial-gradient(ellipse 90% 70% at 50% 38%,#CB782C 0%,#8E4418 50%,#3E1B0A 100%)',
    back: (r, w, h) =>
      leaves(r, 34, w, h, { a: w * 0.07, b: w * 0.18, colors: ['#F2A33A', '#E0702A', '#B8451E', '#F6C35A', '#7A2E12', '#D9862F'], op: [0.55, 0.95], blur: [3, 7] }) +
      lights(r, 10, w, h, { a: 6, b: 16, colors: ['#FFD48A', '#FFE7B8'], op: [0.4, 0.8], blur: [2, 4], area: [0, 0, 1, 0.55] }),
    glow: 'drop-shadow(0 0 8px rgba(255,170,80,.55))',
    sub: 'sepia(.18) saturate(1.1) brightness(.95) contrast(1.06)',
    light: [{ bg: 'linear-gradient(95deg,rgba(255,168,80,1),rgba(255,168,80,0) 58%)', mode: 'soft-light', op: 0.85 }],
    front: (r, w, h) => leaves(r, 4, w, h, { a: w * 0.16, b: w * 0.24, colors: ['#E0702A', '#C9561F', '#F0A23A'], op: [0.85, 1], blur: [2, 3.5], area: [-0.05, 0.75, 1.05, 1.05] }),
    grade: { bg: 'rgba(255,150,60,1)', mode: 'soft-light', op: 0.22 },
    vig: 0.55, grain: 0.07,
  },
  neon: {
    name: 'Neon Night', seed: 67, zoom: 1.6, at: [0.47, 0.38], rot: -3, dof: 3, flip: true,
    outfit: [['#1F1E24', 0.55], ['#C2185B', 0.9]],
    bg: 'background:linear-gradient(180deg,#0B0922 0%,#171139 52%,#0A0A1B 100%)',
    back: (r, w, h) =>
      `<b style="left:${f1(w * 0.12)}px;top:${f1(h * 0.08)}px;width:4px;height:${f1(h * 0.5)}px;background:#FF3DA5;filter:blur(1.5px);box-shadow:0 0 14px 4px rgba(255,61,165,.7)"></b>` +
      `<b style="left:${f1(w * 0.86)}px;top:${f1(h * 0.14)}px;width:4px;height:${f1(h * 0.42)}px;background:#3BE2FF;filter:blur(1.5px);box-shadow:0 0 14px 4px rgba(59,226,255,.7)"></b>` +
      lights(r, 30, w, h, { a: w * 0.04, b: w * 0.18, colors: ['#FF3DA5', '#3BE2FF', '#8A5CFF', '#FF7AD0', '#2C6BFF'], op: [0.35, 0.9], blur: [4, 9], area: [0, 0, 1, 0.75] }),
    glow: 'drop-shadow(-3px 0 4px #FF3DA5) drop-shadow(3px 0 6px #3BE2FF) drop-shadow(0 0 14px rgba(138,92,255,.6))',
    sub: 'brightness(.72) contrast(1.18) saturate(.82)',
    light: [
      { bg: 'linear-gradient(90deg,rgba(255,61,165,1),rgba(255,61,165,0) 52%)', mode: 'overlay', op: 0.95 },
      { bg: 'linear-gradient(270deg,rgba(59,226,255,1),rgba(59,226,255,0) 52%)', mode: 'overlay', op: 0.9 },
    ],
    grade: { bg: 'linear-gradient(180deg,rgba(110,60,200,1),rgba(20,20,60,1))', mode: 'soft-light', op: 0.3 },
    vig: 0.6, grain: 0.08,
  },
  noir: {
    name: 'Silver Film', seed: 71, zoom: 2.4, at: [0.5, 0.45], rot: -3, dof: 1,
    outfit: [['#1E1E1E', 0.5], ['#1E1E1E', 0.5]],
    bg: 'background:radial-gradient(ellipse 60% 52% at 58% 34%,#9A9A9A 0%,#555 45%,#151515 100%)',
    back: (r, w, h) => `<b style="left:${f1(-w * 0.4)}px;top:${f1(-h * 0.2)}px;width:${f1(w * 1.8)}px;height:${f1(h * 1.4)}px;background:repeating-linear-gradient(0deg,rgba(0,0,0,0) 0 ${f1(h * 0.045)}px,rgba(0,0,0,.55) ${f1(h * 0.045)}px ${f1(h * 0.07)}px);transform:rotate(-14deg);filter:blur(1.5px)"></b>`,
    sub: 'grayscale(1) contrast(1.32) brightness(.98)',
    // a close-up in light through blinds: soft slanted bands of shade across her face
    light: [
      { bg: 'linear-gradient(100deg,rgba(255,255,255,1),rgba(255,255,255,0) 50%)', mode: 'soft-light', op: 0.7 },
      { bg: 'linear-gradient(270deg,rgba(0,0,0,1),rgba(0,0,0,0) 55%)', mode: 'multiply', op: 0.55 },
      { bg: 'repeating-linear-gradient(-14deg,rgba(0,0,0,0) 0 3.6%,rgba(0,0,0,1) 3.6% 6%)', mode: 'multiply', op: 0.34, blur: 3 },
    ],
    gray: true,
    vig: 0.75, grain: 0.22,
  },
  velvet: {
    name: 'Velvet Room', seed: 83, zoom: 1.12, at: [0.5, 0.36], rot: 1.5, dof: 2, flip: true,
    outfit: [['#1A1719', 0.6], ['#EFE6D6', 0.6]],
    bg: 'background:radial-gradient(ellipse 62% 54% at 50% 36%,#BC3443 0%,#7C1526 48%,#2D050C 100%)',
    back: (r, w, h) => `<b style="left:-10px;top:-10px;width:${w + 20}px;height:${h + 20}px;background:repeating-linear-gradient(90deg,rgba(0,0,0,.28) 0 ${f1(w * 0.05)}px,rgba(255,255,255,.05) ${f1(w * 0.05)}px ${f1(w * 0.09)}px,rgba(0,0,0,.1) ${f1(w * 0.09)}px ${f1(w * 0.12)}px);filter:blur(3px)"></b>` +
      `<i style="left:${f1(w * 0.15)}px;top:${f1(h * 0.08)}px;width:${f1(w * 0.7)}px;height:${f1(w * 0.7)}px;background:radial-gradient(circle,rgba(255,170,150,.45),rgba(255,120,120,0) 70%)"></i>`,
    glow: 'drop-shadow(0 0 10px rgba(255,100,100,.5))',
    sub: 'contrast(1.1) brightness(.96)',
    light: [
      { bg: 'linear-gradient(100deg,rgba(255,236,220,1),rgba(255,236,220,0) 55%)', mode: 'soft-light', op: 0.7 },
      { bg: 'linear-gradient(270deg,rgba(255,60,80,1),rgba(255,60,80,0) 45%)', mode: 'overlay', op: 0.4 },
    ],
    grade: { bg: 'rgba(180,30,50,1)', mode: 'soft-light', op: 0.2 },
    vig: 0.6, grain: 0.06,
  },
  dunes: {
    name: 'Desert Dusk', seed: 97, zoom: 0.9, at: [0.42, 0.3], rot: 2.5, dof: 3,
    outfit: [['#7A7448', 0.85], ['#EFE6D6', 0.6]],
    bg: 'background:linear-gradient(180deg,#9B8BC6 0%,#D2A5B9 34%,#F5C49B 56%,#F3B282 64%,#E19A62 100%)',
    back: (r, w, h) =>
      `<i style="left:${f1(w * 0.55)}px;top:${f1(h * 0.42)}px;width:${f1(w * 0.36)}px;height:${f1(w * 0.36)}px;background:radial-gradient(circle,#FFF3D6 0,#FFD9A0 30%,rgba(255,200,140,0) 70%)"></i>` +
      [[-0.3, 0.6, 1.1, '#E6A66D', 2], [0.35, 0.64, 1.1, '#D78D58', 2.5], [-0.2, 0.72, 1.4, '#C77744', 2]].map(([x, y, s, c, b]) =>
        `<b style="left:${f1(x * w)}px;top:${f1(y * h)}px;width:${f1(s * w)}px;height:${f1(h * 0.5)}px;border-radius:50% 50% 0 0/40% 40% 0 0;background:${c};filter:blur(${b}px)"></b>`).join(''),
    glow: 'drop-shadow(0 0 9px rgba(255,206,150,.65))',
    sub: 'sepia(.12) saturate(1.06) brightness(.98) contrast(1.05)',
    light: [{ bg: 'linear-gradient(250deg,rgba(255,196,130,1),rgba(255,196,130,0) 58%)', mode: 'soft-light', op: 0.85 }],
    grade: { bg: 'rgba(255,160,100,1)', mode: 'soft-light', op: 0.2 },
    vig: 0.45, grain: 0.06,
  },
  bloom: {
    name: 'Garden Bloom', seed: 101, zoom: 1.55, at: [0.52, 0.4], rot: 9, dof: 3, flip: true,
    outfit: [['#F3EFEA', 0.75], ['#E79AAE', 0.9]],
    bg: 'background:linear-gradient(180deg,#93B57F 0%,#739962 50%,#4F7547 100%)',
    back: (r, w, h) =>
      lights(r, 16, w, h, { a: w * 0.08, b: w * 0.2, colors: ['#A8CC8A', '#5F8A4E', '#C3DDA6'], op: [0.4, 0.8], blur: [5, 9] }) +
      lights(r, 30, w, h, { a: w * 0.04, b: w * 0.14, colors: ['#F9C5D5', '#F48FB1', '#FFFFFF', '#FBE3EA', '#E86A92'], op: [0.55, 0.95], blur: [2.5, 6] }),
    glow: 'drop-shadow(0 0 8px rgba(255,236,242,.6))',
    sub: 'brightness(1.05) saturate(1.04) contrast(1.02)',
    light: [{ bg: 'linear-gradient(100deg,rgba(255,214,226,1),rgba(255,214,226,0) 55%)', mode: 'soft-light', op: 0.6 }],
    // she leans into a bank of peonies: big ones across the bottom over her shoulders, and two
    // out of focus near the lens at the top corners
    front: (r, w, h) =>
      [[0.12, 0.93, 0.5, 3.2], [0.5, 1.02, 0.46, 3], [0.9, 0.9, 0.52, 3.4], [0.3, 1.08, 0.4, 3.8], [0.72, 1.1, 0.42, 4], [-0.04, 0.06, 0.4, 7], [1.02, 0.16, 0.36, 7.5]]
        .map(([x, y, d, b], i) => peony(r, x * w, y * h, d * w, i % 2 ? ['#FFF1F5', '#F4A7BF', '#C9476F'] : ['#FFE6EE', '#EE8DAD', '#B8335E'], b)).join(''),
    grade: { bg: 'rgba(255,200,220,1)', mode: 'soft-light', op: 0.18 },
    vig: 0.35, grain: 0.04,
  },
  rooftop: {
    name: 'Blue Hour', seed: 113, zoom: 1.1, at: [0.5, 0.36], rot: -1.5, dof: 4,
    outfit: [['#6B2333', 0.8], ['#EDE5D6', 0.6]],
    bg: 'background:linear-gradient(180deg,#1B2350 0%,#33438A 34%,#7B79B8 56%,#E2A09B 72%,#F2BE96 80%)',
    back: (r, w, h) => {
      let s = '';
      let x = -6;
      while (x < w) {
        const bw = w * (0.08 + r() * 0.12), bh = h * (0.12 + r() * 0.3);
        const top = h * 0.8 - bh;
        let win = '';
        for (let k = 0; k < 10; k++) win += `<i style="left:${f1(r() * (bw - 3))}px;top:${f1(r() * (bh - 4))}px;width:2.4px;height:3px;border-radius:0;background:#FFD58A;opacity:${(0.5 + r() * 0.5).toFixed(2)}"></i>`;
        s += `<b style="left:${f1(x)}px;top:${f1(top)}px;width:${f1(bw)}px;height:${f1(bh + h * 0.25)}px;background:${pick(r, ['#232A55', '#1C2247', '#2A3266'])};filter:blur(1.6px)">${win}</b>`;
        x += bw * (0.8 + r() * 0.3);
      }
      return s + lights(r, 18, w, h, { a: 5, b: 14, colors: ['#FFD58A', '#FFB86B', '#FFE7BF'], op: [0.4, 0.85], blur: [2, 4], area: [0, 0.55, 1, 0.8] });
    },
    glow: 'drop-shadow(0 0 8px rgba(255,190,140,.45))',
    sub: 'brightness(.88) contrast(1.08) saturate(.95)',
    light: [
      { bg: 'linear-gradient(260deg,rgba(255,190,130,1),rgba(255,190,130,0) 55%)', mode: 'soft-light', op: 0.85 },
      { bg: 'linear-gradient(90deg,rgba(120,150,255,1),rgba(120,150,255,0) 50%)', mode: 'soft-light', op: 0.5 },
    ],
    grade: { bg: 'rgba(60,80,180,1)', mode: 'soft-light', op: 0.18 },
    vig: 0.55, grain: 0.07,
  },
  lights: {
    name: 'Fairy Lights', seed: 127, zoom: 1.5, at: [0.5, 0.4], rot: -2, dof: 2, flip: true,
    outfit: [['#1F4D3A', 0.8], ['#161314', 0.6]],
    bg: 'background:radial-gradient(ellipse 80% 60% at 50% 40%,#5A3520 0%,#2E1A10 60%,#150B06 100%)',
    back: (r, w, h) => lights(r, 46, w, h, { a: w * 0.03, b: w * 0.14, colors: ['#FFD38A', '#FFC062', '#FFE3B0', '#FFAA4C'], op: [0.5, 1], blur: [2.5, 6.5], area: [0, 0, 1, 0.8] }),
    glow: 'drop-shadow(0 0 10px rgba(255,190,110,.5))',
    sub: 'brightness(.92) contrast(1.06) saturate(1.05) sepia(.1)',
    light: [{ bg: 'linear-gradient(95deg,rgba(255,186,96,1),rgba(255,186,96,0) 58%)', mode: 'soft-light', op: 0.9 }],
    grade: { bg: 'rgba(255,170,80,1)', mode: 'soft-light', op: 0.2 },
    vig: 0.6, grain: 0.07,
  },
  // The plain selfie on the add screen: a dark room with a little warm light behind her, so the
  // add screen's glowing outline shows.
  selfie: {
    name: 'Selfie', seed: 3, zoom: 1.02,
    bg: 'background:radial-gradient(ellipse 80% 62% at 50% 30%,#3A2E26 0%,#1C1612 52%,#0D0A08 100%)',
    sub: 'brightness(.96) contrast(1.05)',
    light: [{ bg: 'linear-gradient(110deg,rgba(255,226,180,1),rgba(255,226,180,0) 55%)', mode: 'soft-light', op: 0.5 }],
    vig: 0.4, grain: 0.05,
  },
};

const GRAIN = `url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='256' height='256'><filter id='n'><feTurbulence type='fractalNoise' baseFrequency='.85' numOctaves='3' stitchTiles='stitch'/><feColorMatrix type='saturate' values='0'/></filter><rect width='256' height='256' filter='url(%23n)'/></svg>")`;
const SCENE_CSS = `
.sc{position:relative;overflow:hidden;background:#111}
.sc .bg{position:absolute;inset:0;overflow:hidden}
.sc .bk{position:absolute;left:0;top:0;width:100%;height:100%}
.sc i,.sc b{position:absolute;display:block}
.sc i{border-radius:50%}
.sc .sj{position:absolute}
.sc .sj>*{position:absolute;left:0;top:0;width:100%;height:100%;display:block}
/* the glow's fade is a mask, and a mask cuts at its box: the box reaches 30 px past him */
.sc .sj>.gw{left:-30px;top:-30px;width:calc(100% + 60px);height:calc(100% + 60px);padding:30px;box-sizing:border-box;-webkit-mask-image:linear-gradient(#000 32%,rgba(0,0,0,0) 76%)}
.sc .gw img{width:100%;height:100%;display:block}
.sc .fr,.sc .gr,.sc .vg,.sc .gn,.sc .gy{position:absolute;inset:0}
.sc .vg{background:radial-gradient(ellipse 78% 72% at 50% 42%,rgba(0,0,0,0) 52%,rgba(0,0,0,.6) 100%)}
.sc .gn{background-image:${GRAIN};background-size:180px 180px;mix-blend-mode:overlay}
.sc .gy{backdrop-filter:grayscale(1) contrast(1.06)}
`;

// A portrait scene w x h CSS px, her width the style's zoom x ZK x the scene's width (o.zoom is
// her width share itself); the options in o win over the style's. A style with `at` puts the
// middle of her face at (at[0] w, at[1] h) and turns her by rot degrees about that point, then
// moves her down until the cut at her waist is under the bottom edge at both its ends: a far
// framing stands her on the edge. Without it (the add screen's selfie, placed to its reference)
// she stands on the bottom edge, moved by dx (share of w) and dy (share of h, down) and turned
// about her base; an o with dx, dy or at of its own drops the style's at. o.halo adds the add
// screen's glowing outline round her. Everything behind her is blurred by the style's dof (px),
// like a portrait lens.
function scene(id, w, h, o = {}) {
  const st = STYLES[id];
  const v = (k, d) => o[k] ?? st[k] ?? d;
  const src = LOOK[id];
  if (!src) throw new Error(`no photo for the ${id} style yet: await ready() before scene()`);
  const sw = w * (o.zoom ?? (st.zoom ?? 1.08) * ZK), sh = sw * FACE_AR, k = sw / FACE_W, rot = v('rot', 0);
  const at = 'at' in o || 'dx' in o || 'dy' in o ? o.at : st.at;
  const fx = (st.flip ? FACE_W - FACE_C.x : FACE_C.x) * k, fy = FACE_C.y * k;
  // face: where the middle of her face ends up and a circle round it, for scenery that keeps off it
  let box, face;
  if (at) {
    const ox = at[0] * w, oy = at[1] * h, a = (rot * Math.PI) / 180;
    const sx = ox - fx;
    let sy = oy - fy;
    // where each end of the waist cut lands once turned about the face (y down, so sin adds)
    const ends = (st.flip ? [FACE_W - CUT[1], FACE_W - CUT[0]] : CUT).map((e) => sx + e * k);
    const low = Math.min(...ends.map((ex) => oy + (ex - ox) * Math.sin(a) + (sy + sh - oy) * Math.cos(a)));
    const down = Math.max(0, h + 1 - low);
    sy += down;
    face = { x: ox, y: oy + down, r: 150 * k };
    box = `left:${f1(sx)}px;top:${f1(sy)}px;width:${f1(sw)}px;height:${f1(sh)}px;transform:rotate(${rot}deg);transform-origin:${f1(fx)}px ${f1(fy)}px`;
  } else {
    // a turn lifts one end of the flat cut at her waist: she goes down by that much and 2 px more
    const lift = (sw / 2) * Math.sin((Math.abs(rot) * Math.PI) / 180) + (rot ? 2 : 0);
    const sx = (w - sw) / 2 + v('dx', 0) * w, sy = h - sh + v('dy', 0) * h + lift;
    face = { x: sx + fx, y: sy + fy, r: 150 * k };
    box = `left:${f1(sx)}px;top:${f1(sy)}px;width:${f1(sw)}px;height:${f1(sh)}px;transform:rotate(${rot}deg);transform-origin:50% 100%`;
  }
  const mask = `-webkit-mask-image:url('${src}');-webkit-mask-size:100% 100%;-webkit-mask-repeat:no-repeat`;
  const r = rng(st.seed);
  return `<div class="sc" style="width:${w}px;height:${h}px${o.radius ? `;border-radius:${o.radius}px` : ''}">
<div class="bg" style="${st.bg}"><div class="bk" style="filter:blur(${v('dof', 2)}px)">${st.back ? st.back(r, w, h, face) : ''}</div></div>
<div class="sj" style="${box}">
${st.glow ? `<div class="gw"><img src="${src}" style="filter:${st.glow}"></div>` : ''}
${o.halo ? `<img src="${src}" style="filter:${o.halo}">` : ''}
<img src="${src}" style="filter:${st.sub || 'none'}">
${(st.light || []).map((l) => `<div style="${mask};background:${l.bg};mix-blend-mode:${l.mode};opacity:${l.op}${l.blur ? `;filter:blur(${l.blur}px)` : ''}"></div>`).join('')}
</div>
${st.front ? `<div class="fr">${st.front(r, w, h, face)}</div>` : ''}
${st.grade ? `<div class="gr" style="background:${st.grade.bg};mix-blend-mode:${st.grade.mode};opacity:${st.grade.op}"></div>` : ''}
${st.gray ? '<div class="gy"></div>' : ''}
<div class="vg" style="opacity:${st.vig ?? 0.5}"></div>
${st.grain ? `<div class="gn" style="opacity:${st.grain}"></div>` : ''}
${o.extra || ''}
</div>`;
}

const SCREENS = {};

// ------------------------------------------------------------------ the style cards
// 240 x 360 CSS px, shot at 3x: 720 x 1080 JPEGs for the boards.
const CARD = { w: 240, h: 360 };
const CARD_IDS = ['linen', 'sunset', 'snow', 'sea', 'autumn', 'neon', 'noir', 'velvet', 'dunes', 'bloom', 'rooftop', 'lights'];
for (const id of CARD_IDS) {
  SCREENS['style-' + id] = {
    out: OUT('style-' + id),
    size: CARD,
    html: async () => (await ready(), withFonts(page(SCENE_CSS + `body{width:${CARD.w}px;height:${CARD.h}px;background:#111}`, scene(id, CARD.w, CARD.h)))),
  };
}
// Three of them as profile pictures: 160 x 160 CSS px, her face in the middle, for round frames.
// FACE_CROP puts her face a little below the middle of a square: she is 1.6 times its width.
const AVATAR = { w: 160, h: 160 };
const FACE_CROP = { zoom: 1.6, at: [0.51, 0.57], rot: 0 };
for (const id of ['linen', 'velvet', 'sea']) {
  SCREENS['avatar-' + id] = {
    out: OUT('avatar-' + id),
    size: AVATAR,
    html: async () => (await ready(), withFonts(page(SCENE_CSS + `body{width:${AVATAR.w}px;height:${AVATAR.h}px;background:#111}`, scene(id, AVATAR.w, AVATAR.h, FACE_CROP)))),
  };
}

// ------------------------------------------------------------------ the phone screens
const CSS = SCENE_CSS + `
:root{--bg:#0F0D0C;--card:#1C1916;--line:#2C2723;--cream:#F1DDB8;--gold:#E2BF84;--ink:#F7F3EC;--muted:#A39A8E}
body{background:var(--bg);font-family:'Bricolage Grotesque',sans-serif;color:var(--ink);font-optical-sizing:auto}
.top{position:absolute;top:58px;left:16px;right:16px;height:40px;display:flex;align-items:center;justify-content:space-between}
.ib{width:40px;height:40px;border-radius:20px;background:#1E1A17;display:flex;align-items:center;justify-content:center}
.brand{display:flex;align-items:center;gap:7px;font-size:21px;font-weight:700;letter-spacing:-.6px;color:var(--cream)}
.pill{height:30px;padding:0 12px;border-radius:15px;background:#1E1A17;display:flex;align-items:center;font-size:13px;font-weight:600;color:var(--muted)}
.btn{position:absolute;left:24px;right:24px;height:56px;border-radius:28px;background:var(--cream);color:#1A1411;display:flex;align-items:center;justify-content:center;gap:8px;font-size:18px;font-weight:700;letter-spacing:-.2px}
`;

// The app's mark: a gold ring with a spark at its upper right (also on the boards and the icon).
const mark = (s = 26, id = 'om') => `<svg width="${s}" height="${s}" viewBox="0 0 100 100"><defs><linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#FFF1D2"/><stop offset="1" stop-color="#C99D5E"/></linearGradient></defs><circle cx="45" cy="56" r="30" fill="none" stroke="url(#${id})" stroke-width="11"/><path d="M76 6C77.6 17 81 20.4 92 22C81 23.6 77.6 27 76 38C74.4 27 71 23.6 60 22C71 20.4 74.4 17 76 6Z" fill="url(#${id})"/></svg>`;
const brand = (s = 26) => `<div class="brand">${mark(s)}orlume</div>`;
const back = '<svg width="20" height="20" viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7" fill="none" stroke="#F7F3EC" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const tick = (c = '#1A1411') => `<svg width="14" height="14" viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="${c}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

// ------------------------------------------------------------- 1 add a selfie
// Laid out to board 1's reference: the name at the top, the selfie glowing round her outline, a
// heading and a white button; no status bar. The board draws the line of light across it.
// Glitter round the glow: tiny dots in bands beside and above her head (shares of the photo).
const HALO = 'drop-shadow(0 0 2px #FFFFFF) drop-shadow(0 0 6px #FFF1D6) drop-shadow(0 0 18px rgba(255,214,170,.95)) drop-shadow(0 0 40px rgba(222,120,150,.5))';
const glitter = (w, h) => {
  const r = rng(29);
  return [[0.02, 0.06, 0.2, 0.75], [0.8, 0.06, 0.99, 0.75], [0.22, 0.01, 0.78, 0.07]]
    .map((area) => lights(r, 22, w, h, { a: 1.2, b: 3.4, colors: ['#FFFFFF', '#FFEBD0', '#FFD9E2'], op: [0.55, 1], blur: [0, 0.5], area })).join('');
};
SCREENS.add = {
  out: OUT('screen-add'),
  html: async () => (await ready(), withFonts(page(CSS + `
body{background:#0E0C0B}
.name{position:absolute;top:22px;left:169px;display:flex;align-items:center;gap:5px;font-size:15.5px;font-weight:700;letter-spacing:-.45px;color:var(--cream)}
.photo{position:absolute;top:95px;left:17px;width:368px;height:459px;border-radius:30px;overflow:hidden}
h2{position:absolute;top:593px;left:0;width:395px;margin:0;font-family:'Inter Tight',sans-serif;font-size:44px;line-height:1;font-weight:800;letter-spacing:.2px;text-align:center;color:#FFFFFF}
.go{position:absolute;left:131px;top:675px;width:131px;height:54px;border-radius:27px;background:#FFFFFF;display:flex;align-items:center;justify-content:center;font-family:'Inter Tight',sans-serif;font-size:22px;font-weight:700;letter-spacing:-.4px;color:#141110}
`, `<div class="name">${mark(22)}orlume</div>
<div class="photo">${scene('selfie', 368, 459, { zoom: 1.365, dx: -0.079, dy: 0.567, rot: 0, halo: HALO, extra: glitter(368, 459) })}</div>
<h2>Add your selfie</h2>
<div class="go">Continue</div>`))),
};

// ------------------------------------------------------------- 2 styles
// Two columns of style cards; Snow and Sunset are picked. The template pops the chips row and the
// Snow card out of the phone (they sit where they are here: chips at y 150, Snow at x 211, y 196).
const GRID = { x: 16, y: 196, w: 179, h: 268, gap: 12 };
const PICKS = [['linen', 'Linen Studio'], ['snow', 'First Snow', true], ['sunset', 'Sunset Glow', true], ['neon', 'Neon Night'], ['noir', 'Silver Film'], ['sea', 'Sea Breeze']];
SCREENS.styles = {
  out: OUT('screen-styles'),
  GRID,
  html: async () => (await ready(), withFonts(page(CSS + `
h1{position:absolute;top:100px;left:20px;margin:0;font-size:32px;font-weight:700;letter-spacing:-1px}
.me{position:absolute;top:104px;right:20px;width:38px;height:38px;border-radius:19px;overflow:hidden;box-shadow:0 0 0 2px var(--cream)}
.chips{position:absolute;top:150px;left:16px;right:0;display:flex;gap:8px}
.chips b{height:34px;padding:0 15px;border-radius:17px;background:#1E1A17;display:flex;align-items:center;font-size:14px;font-weight:600;color:var(--ink)}
.chips b.on{background:var(--cream);color:#1A1411}
.cell{position:absolute;border-radius:18px;overflow:hidden}
.cell .lb{position:absolute;left:0;right:0;bottom:0;height:64px;background:linear-gradient(180deg,rgba(0,0,0,0),rgba(0,0,0,.62));display:flex;align-items:flex-end;padding:0 0 11px 12px;font-size:14px;font-weight:600;color:#fff}
.cell.pick{box-shadow:inset 0 0 0 3px var(--cream)}
.cell .ck{position:absolute;top:10px;right:10px;width:26px;height:26px;border-radius:13px;background:var(--cream);display:flex;align-items:center;justify-content:center;z-index:3}
.cell .rim{position:absolute;inset:0;border-radius:18px;box-shadow:inset 0 0 0 3px var(--cream);z-index:2}
.fade{position:absolute;left:0;right:0;bottom:0;height:150px;background:linear-gradient(180deg,rgba(15,13,12,0),rgba(15,13,12,.96) 55%)}
`, `${statusBar('#F7F3EC')}
<div class="top"><div class="ib">${back}</div>${brand()}<div class="pill">2 of 3</div></div>
<h1>Pick your styles</h1>
<div class="me">${scene('selfie', 38, 38, FACE_CROP)}</div>
<div class="chips"><b class="on">All</b><b>Studio</b><b>Outdoor</b><b>Night</b><b>Film</b></div>
${PICKS.map(([id, name, on], i) => {
    const x = GRID.x + (i % 2) * (GRID.w + GRID.gap), y = GRID.y + Math.floor(i / 2) * (GRID.h + GRID.gap);
    return `<div class="cell" style="left:${x}px;top:${y}px;width:${GRID.w}px;height:${GRID.h}px">${scene(id, GRID.w, GRID.h)}<div class="lb">${name}</div>${on ? `<div class="rim"></div><div class="ck">${tick()}</div>` : ''}</div>`;
  }).join('')}
<div class="fade"></div>
<div class="btn" style="top:790px">Shoot 2 styles</div>
${homeIndicator('#F7F3EC')}`))),
};

// ------------------------------------------------------------- 3 the clip card's photo
// For board 3's clip card (997 x 1506 on the board): the selfie woman, facing the camera, stands
// in a park in daylight behind a low hedge, which hides the cut at her waist. The board's play
// button, at (164.7, 251.5) here, lands on her chest, her face sits in the upper half, and the
// hedge rises into a bush on the right, under the card's counts. No UI: the board draws the play
// button, counts, handle and bar as layers.
const CLIP = { w: 333, h: 503 };
// She is 0.35 px here per px of the 723 x 1000 cut-out: her chest (660 down) at the play button,
// the middle of her face and shoulders (405 across) at the card's middle.
const CLIP_K = 0.35;
const CLIP_AT = { x: 166.5 - 405 * CLIP_K, y: 251.5 - 660 * CLIP_K };
// The hedge's top: 338 px down over the left two thirds, rising to 262 at the right edge.
const hedgeTop = (x, w) => 338 - Math.max(0, (x - 0.6 * w) / (0.4 * w)) * 76;
// Leaves this near the lens are far out of focus: soft blobs of dark, mid and sunlit green over a
// dark base, with a few bright flecks where the sun comes through.
const hedge = (w, h) => {
  const r = rng(560);
  const top = (x) => hedgeTop(x, w);
  let s = `<div class="fr" style="filter:blur(4.5px)">`;
  const base = `-20px ${f1(top(0) + 12)}px,${f1(0.6 * w)}px ${f1(top(0) + 12)}px,${w + 20}px ${f1(top(w) + 12)}px,${w + 20}px ${h + 20}px,-20px ${h + 20}px`;
  s += `<b style="left:0;top:0;width:${w}px;height:${h}px;background:linear-gradient(180deg,#2F4B27,#203619 45%,#16260F);clip-path:polygon(${base})"></b>`;
  // big blobs first, then smaller and lighter ones nearer the top edge
  const layers = [
    { n: 26, rr: [18, 34], dy: [0, 120], colors: ['#253F1F', '#2D4A25', '#1E3419', '#36552C'] },
    { n: 34, rr: [10, 22], dy: [-6, 70], colors: ['#3B5C30', '#4A6E3B', '#2F4C28', '#56794A'] },
    { n: 26, rr: [6, 13], dy: [-10, 30], colors: ['#5F8550', '#6E9560', '#7FA56C', '#4F7442'] },
  ];
  for (const L of layers) {
    for (let i = 0; i < L.n; i++) {
      const x = -10 + r() * (w + 20), rr = L.rr[0] + r() * (L.rr[1] - L.rr[0]);
      const y = top(x) + L.dy[0] + r() * (L.dy[1] - L.dy[0]);
      s += `<i style="left:${f1(x - rr)}px;top:${f1(y - rr * 0.8)}px;width:${f1(2 * rr)}px;height:${f1(1.6 * rr)}px;background:${pick(r, L.colors)};opacity:${(0.8 + r() * 0.2).toFixed(2)}"></i>`;
    }
  }
  for (let i = 0; i < 16; i++) {
    const x = r() * w, d = 4 + r() * 8, y = top(x) - 6 + r() * 26;
    s += `<i style="left:${f1(x - d / 2)}px;top:${f1(y - d / 2)}px;width:${f1(d)}px;height:${f1(d)}px;background:${pick(r, ['#B9D49A', '#D9E8C0', '#A3C383'])};opacity:${(0.55 + r() * 0.35).toFixed(2)}"></i>`;
  }
  return s + '</div>';
};
const park = (w, h) => {
  const r = rng(318);
  let s = `<div class="bg" style="background:linear-gradient(180deg,#EEF2E8 0%,#D3DFCC 22%,#A3BA94 46%,#7E9C69 62%,#6A8A55 100%)"><div class="bk" style="filter:blur(3.5px)">`;
  // the canopy, with sky through the leaves
  s += lights(r, 30, w, h, { a: w * 0.2, b: w * 0.46, colors: ['#5F8150', '#4A6B3E', '#7FA266', '#3E5C34', '#8DB071'], op: [0.75, 1], blur: [5, 11], area: [-0.12, -0.08, 1.12, 0.46] });
  s += lights(r, 14, w, h, { a: w * 0.06, b: w * 0.16, colors: ['#F3F6EC', '#DFEAD6', '#FFFFFF'], op: [0.45, 0.85], blur: [4, 8], area: [0, 0, 1, 0.32] });
  // trunks and a lamp post
  for (const [x, y0, bw] of [[0.06, 0.18, 0.04], [0.31, 0.24, 0.025], [0.64, 0.22, 0.03], [0.9, 0.16, 0.045]]) {
    s += `<b style="left:${f1(x * w)}px;top:${f1(y0 * h)}px;width:${f1(bw * w)}px;height:${f1((0.6 - y0) * h)}px;background:linear-gradient(90deg,#2F2C24,#4A4536 60%,#2F2C24);border-radius:3px"></b>`;
  }
  s += `<b style="left:${f1(0.2 * w)}px;top:${f1(0.3 * h)}px;width:3px;height:${f1(0.3 * h)}px;background:#26261F"></b>`;
  s += `<b style="left:${f1(0.2 * w - 4)}px;top:${f1(0.3 * h - 12)}px;width:11px;height:14px;border-radius:3px 3px 1px 1px;background:#2D2D25"></b>`;
  // grass, then the path running away from the front
  s += `<b style="left:-10px;top:${f1(0.56 * h)}px;width:${w + 20}px;height:${f1(0.46 * h)}px;background:linear-gradient(180deg,#86A665,#6B8C4E 45%,#58783F)"></b>`;
  s += `<b style="left:${f1(-0.35 * w)}px;top:${f1(0.58 * h)}px;width:${f1(1.7 * w)}px;height:${f1(0.44 * h)}px;background:linear-gradient(180deg,#C7C3B6,#ABA798 50%,#959183);clip-path:polygon(46% 0,58% 0,100% 100%,0 100%)"></b>`;
  s += lights(r, 10, w, h, { a: 8, b: 20, colors: ['#4F6E3F', '#5C7B47'], op: [0.6, 0.9], blur: [3, 6], area: [0, 0.54, 1, 0.62] });
  s += '</div></div>';
  return s;
};
// In the clip she wears a cream overshirt on an olive top, as the reference's clip does.
const CLIP_OUTFIT = [['#E9E1D1', 0.8], ['#6E6A3E', 0.9]];
SCREENS.clip = {
  out: OUT('clip'),
  size: CLIP,
  html: async () => {
    const { w, h } = CLIP, sw = 723 * CLIP_K, sh = 1000 * CLIP_K, src = await dress(CLIP_OUTFIT, false);
    const box = `left:${f1(CLIP_AT.x)}px;top:${f1(CLIP_AT.y)}px;width:${f1(sw)}px;height:${f1(sh)}px`;
    const mask = `-webkit-mask-image:url('${src}');-webkit-mask-size:100% 100%;-webkit-mask-repeat:no-repeat`;
    return withFonts(page(SCENE_CSS + `body{width:${w}px;height:${h}px;background:#111}`, `<div class="sc" style="width:${w}px;height:${h}px">${park(w, h)}
<div class="sj" style="${box}"><img src="${src}" style="filter:brightness(1.02) contrast(1.04) saturate(1.04)">
<div style="${mask};background:linear-gradient(200deg,rgba(255,236,200,1),rgba(255,236,200,0) 55%);mix-blend-mode:soft-light;opacity:.7"></div>
<div style="${mask};background:linear-gradient(180deg,rgba(70,100,60,0) 50%,rgba(70,100,60,1));mix-blend-mode:multiply;opacity:.22"></div></div>
${hedge(w, h)}
<div class="gr" style="background:linear-gradient(180deg,rgba(255,244,214,1),rgba(80,110,70,1));mix-blend-mode:soft-light;opacity:.18"></div>
<div class="vg" style="opacity:.3"></div><div class="gn" style="opacity:.04"></div></div>`));
  },
};

// ------------------------------------------------------------- 4 the finished shoot
const MORE = ['linen', 'velvet', 'sea', 'noir'];
SCREENS.shoot = {
  out: OUT('screen-shoot'),
  html: async () => (await ready(), withFonts(page(CSS + `
.main{position:absolute;top:112px;left:24px;width:354px;height:470px;border-radius:28px;overflow:hidden}
.chip{position:absolute;top:126px;left:38px;height:30px;padding:0 12px;border-radius:15px;background:rgba(15,13,12,.55);display:flex;align-items:center;font-size:13px;font-weight:600;color:#fff;backdrop-filter:blur(6px);z-index:5}
h2{position:absolute;top:600px;left:24px;margin:0;font-size:24px;font-weight:700;letter-spacing:-.7px}
.n{position:absolute;top:606px;right:24px;font-size:14px;font-weight:600;color:var(--muted)}
.row{position:absolute;top:644px;left:24px;right:24px;display:flex;gap:10px}
.row div{width:81px;height:104px;border-radius:16px;overflow:hidden}
.two{position:absolute;top:774px;left:24px;right:24px;display:flex;gap:12px}
.two div{flex:1;height:56px;border-radius:28px;display:flex;align-items:center;justify-content:center;gap:8px;font-size:17px;font-weight:700}
.save{background:var(--cream);color:#1A1411}
.share{background:#1E1A17;color:var(--ink);box-shadow:inset 0 0 0 1.5px #3A332D}
`, `${statusBar('#F7F3EC')}
<div class="top"><div class="ib">${back}</div>${brand()}<div class="ib"><svg width="20" height="20" viewBox="0 0 24 24"><path d="M12 4v11M7.5 8.5 12 4l4.5 4.5M5 14v4.5A1.5 1.5 0 0 0 6.5 20h11a1.5 1.5 0 0 0 1.5-1.5V14" fill="none" stroke="#F7F3EC" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg></div></div>
<div class="main">${scene('rooftop', 354, 470)}</div>
<div class="chip">Blue Hour</div>
<h2>Your shoot is ready</h2>
<div class="n">12 photos</div>
<div class="row">${MORE.map((id) => `<div>${scene(id, 81, 104, { zoom: 1.2, at: [0.51, 0.41], rot: 0 })}</div>`).join('')}</div>
<div class="two"><div class="save">Save all</div><div class="share">Share</div></div>
${homeIndicator('#F7F3EC')}`))),
};

module.exports = { SCREENS, STYLES, CARD_IDS, GRID, scene, SCENE_CSS };
