// Underwater comic art for the Pawdive template: a cat in a brass diving helmet, fish, corals, pearls and props.
// Thick ink outlines, flat colour and one shade, like the comic stickers but with no die-cut border.
// REEF[id] = { build: () => svg, height, maxSide } ; renderReef(layers) draws a layer list.
const G = require('./geo');
const { P, add, sub, mul, len, norm, lerp, rot, poly, smooth, arc, circle, ellipse, capsule, chain, dirDeg, f } = G;
const { INK } = require('./walkers');

const O = 9; // outline half-width in art units (pieces are drawn about 400 to 1000 units tall)
let uid = 0;

// layer: { d: [paths], fill, shade?, sx?, sy?, o?, outline?: false, strokes?: [{ d, w, color, opacity }], shine?: [paths],
//          clip?: [paths] (clips the whole layer, outline too), tf?: 'svg transform', opacity?, fillOpacity? }
function renderReef(layers) {
  let s = '';
  for (const L of layers) {
    if (!L) continue;
    const o = L.o ?? O;
    const ds = (L.d || []).filter(Boolean);
    let g = '';
    if (L.outline !== false) for (const d of ds) g += `<path d="${d}" fill="${INK}" stroke="${INK}" stroke-width="${f(2 * o)}" stroke-linejoin="round" stroke-linecap="round"/>`;
    if (L.shade) {
      const id = `rf${++uid}`;
      g += `<clipPath id="${id}">${ds.map((d) => `<path d="${d}"/>`).join('')}</clipPath><g clip-path="url(#${id})">`;
      for (const d of ds) g += `<path d="${d}" fill="${L.shade}"/>`;
      for (const d of ds) g += `<path d="${d}" fill="${L.fill}" transform="translate(${f(L.sx ?? 11)} ${f(L.sy ?? -10)})"/>`;
      for (const d of L.shine || []) g += `<path d="${d}" fill="#FFFFFF" opacity="${L.shineOpacity ?? 0.55}"/>`;
      g += '</g>';
    } else if (L.fill) {
      for (const d of ds) g += `<path d="${d}" fill="${L.fill}"${L.fillOpacity != null ? ` fill-opacity="${L.fillOpacity}"` : ''}/>`;
    }
    for (const st of L.strokes || []) g += `<path d="${st.d}" fill="${st.fill || 'none'}" stroke="${st.color || INK}" stroke-width="${f(st.w ?? o * 0.8)}" stroke-linecap="round" stroke-linejoin="round"${st.opacity != null ? ` opacity="${st.opacity}"` : ''}/>`;
    if (L.clip) {
      const id = `rc${++uid}`;
      g = `<clipPath id="${id}">${L.clip.map((d) => `<path d="${d}"/>`).join('')}</clipPath><g clip-path="url(#${id})">${g}</g>`;
    }
    s += `<g${L.tf ? ` transform="${L.tf}"` : ''}${L.opacity != null ? ` opacity="${L.opacity}"` : ''}>${g}</g>`;
  }
  return s;
}

// deterministic wobble for a hand-drawn feel
function rng(seed) { let x = seed * 9301 + 49297; return () => { x = (x * 9301 + 49297) % 233280; return x / 233280; }; }
const wob = (pts, amp, seed) => { const r = rng(seed); return pts.map((p) => P(p.x + (r() - 0.5) * amp, p.y + (r() - 0.5) * amp)); };
const pts = (arr) => arr.map(([x, y]) => P(x, y));
const S = (arr, t = 0.85) => smooth(pts(arr), true, t);
const line = (a, b) => `M${f(a.x)} ${f(a.y)} L${f(b.x)} ${f(b.y)}`;
const qd = (a, c, b) => `M${f(a[0])} ${f(a[1])} Q${f(c[0])} ${f(c[1])} ${f(b[0])} ${f(b[1])}`;
const mirror = (arr) => arr.map(([x, y]) => [-x, y]);
const shadeOf = (hex, k = 0.8) => '#' + [1, 3, 5].map((i) => Math.max(0, Math.min(255, Math.round(parseInt(hex.substr(i, 2), 16) * k))).toString(16).padStart(2, '0')).join('');

// ======================================================================= the cat diver
const C = {
  suit: '#FFD23F', suitS: '#E9A91C', brass: '#EBAE45', brassS: '#C47F27', brassL: '#FFE08E', glove: '#3E4260', gloveS: '#2B2E47',
  boot: '#34375A', bootS: '#23253F', belt: '#8E4E2C', beltS: '#6F3A1F', fur: '#AEB6CC', furS: '#8D96AE', stripe: '#6C7591', muzzle: '#F4F1EA',
  nose: '#FF8FAA', ear: '#FFB6C8', hose: '#525878', hoseS: '#3E4361', glass: '#C4F4FF', window: '#2C5F8E',
};

// Poses: limb directions in degrees (0 points down, +90 to the viewer's right, 180 up). thigh is the thigh's length.
const DIVER_POSES = {
  sit: { armL: [-28, 12], armR: [28, -12], legL: [-42, -6], legR: [42, 6], thigh: 50, tilt: 9, look: [0.55, -0.75], face: 'sad', tail: 'rest' },
  swim: { armL: [166, 178], armR: [146, 168], legL: [-18, 34], legR: [22, -36], thigh: 120, tilt: -14, look: [0.3, -0.8], face: 'focus', tail: 'up', turn: 74 },
  cheer: { armL: [-142, -172], armR: [142, 172], legL: [-16, -6], legR: [16, 6], thigh: 120, tilt: -4, look: [0, 0], face: 'happy', tail: 'up' },
  wave: { armL: [-24, -6], armR: [128, 165], legL: [-12, -4], legR: [12, 4], thigh: 120, tilt: -7, look: [-0.2, -0.1], face: 'smile', tail: 'up' },
};

function limb(a, b, c, r, fill, shade, extra = {}) {
  return { d: chain([a, b, c], r), fill, shade, sx: 8, sy: -8, ...extra };
}

function diver(poseName) {
  const p = DIVER_POSES[poseName];
  const L = [];
  // hose (behind everything)
  L.push({ d: chain(pts([[120, -470], [235, -430], [272, -310], [236, -196], [168, -124]]), [21, 21, 21, 21, 21]), fill: C.hose, shade: C.hoseS, sx: 6, sy: -6,
    strokes: [[200, -452], [254, -372], [262, -280], [222, -185]].map(([x, y]) => ({ d: `M${x - 16} ${y - 8} L${x + 16} ${y + 8}`, w: 5, color: C.hoseS })) });
  // tail
  const tailPts = p.tail === 'rest' ? [[100, 52], [190, 80], [262, 70], [300, 30], [300, -14]] : [[100, 40], [186, 16], [252, -42], [262, -122], [234, -168]];
  L.push({ d: chain(pts(tailPts), [28, 25, 21, 17, 15]), fill: C.fur, shade: C.furS, sx: 6, sy: -6,
    strokes: tailPts.slice(1, 4).map((q, i) => { const a = P(q[0], q[1]); const b = P(tailPts[i + 2][0], tailPts[i + 2][1]); const n = norm(P(-(b.y - a.y), b.x - a.x)); const r = 20 - i * 3; return { d: line(add(a, mul(n, r)), add(a, mul(n, -r))), w: 9, color: C.stripe }; }) });
  // legs
  const hip = (s) => P(s * 80, 40);
  for (const [key, s] of [['legL', -1], ['legR', 1]]) {
    const [ua, la] = p[key];
    const h = hip(s), k = add(h, mul(dirDeg(ua), p.thigh)), a = add(k, mul(dirDeg(la), 112));
    L.push(limb(h, k, a, [64, 58, 52], C.suit, C.suitS));
    L.push({ d: [capsule(add(k, mul(dirDeg(la), 6)), add(k, mul(dirDeg(la), 12)), 60, 58)], fill: C.brassS, o: 6, outline: true });
    const boot = S([[-70, -24], [-20, -34], [20, -34], [70, -24], [86, 24], [80, 72], [0, 80], [-80, 72], [-86, 24]].map(([x, y]) => [a.x + x + s * 6, a.y + y + 16]), 0.8);
    L.push({ d: [boot], fill: C.boot, shade: C.bootS, sx: 9, sy: -8, strokes: [{ d: `M${f(a.x - 74 + s * 6)} ${f(a.y + 66)} L${f(a.x + 74 + s * 6)} ${f(a.y + 66)}`, w: 7, color: '#15172A' }, { d: `M${f(a.x - 70 + s * 6)} ${f(a.y + 10)} L${f(a.x + 70 + s * 6)} ${f(a.y + 10)}`, w: 16, color: C.brassS }] });
  }
  // arms are drawn before the torso when they hang (so the torso overlaps the shoulder), after it when raised
  const armLayers = (key, s) => {
    const [ua, fa] = p[key];
    const sh = P(s * 148, -182), el = add(sh, mul(dirDeg(ua), 122)), wr = add(el, mul(dirDeg(fa), 112));
    const out = [limb(sh, el, wr, [56, 50, 46], C.suit, C.suitS)];
    const d = norm(sub(wr, el));
    out.push({ d: [capsule(add(wr, mul(d, -8)), add(wr, mul(d, 6)), 50, 50)], fill: C.brassS, o: 6 });
    const g = add(wr, mul(d, 40)), n = P(-d.y, d.x);
    out.push({ d: [circle(g.x, g.y, 50), circle(g.x + n.x * 40 * s, g.y + n.y * 40 * s, 22)], fill: C.glove, shade: C.gloveS, sx: 7, sy: -7 });
    return out;
  };
  const raised = (k) => Math.abs(p[k][0]) > 90;
  for (const [k, s] of [['armL', -1], ['armR', 1]]) if (!raised(k)) L.push(...armLayers(k, s));
  // torso, belt and buckle
  L.push({ d: [S([[-150, -205], [-60, -222], [60, -222], [150, -205], [172, -120], [168, -20], [140, 45], [70, 62], [-70, 62], [-140, 45], [-168, -20], [-172, -120]], 0.9)], fill: C.suit, shade: C.suitS, sx: 14, sy: -10,
    strokes: [{ d: 'M-40 -120 Q-46 -60 -30 -10', w: 6, color: C.suitS }, { d: 'M70 -150 Q90 -110 82 -60', w: 12, color: '#FFFFFF', opacity: 0.5 }] });
  L.push({ d: [S([[-168, 0], [0, 10], [168, 0], [162, 48], [0, 56], [-162, 48]], 0.6)], fill: C.belt, shade: C.beltS, sx: 6, sy: -5 });
  L.push({ d: [S([[-34, 8], [34, 8], [36, 50], [-36, 50]], 0.35)], fill: C.brassL, o: 6, strokes: [{ d: 'M-16 29 L16 29', w: 8, color: C.brassS }] });
  for (const [k, s] of [['armL', -1], ['armR', 1]]) if (raised(k)) L.push(...armLayers(k, s));
  // breastplate
  L.push({ d: [S([[-182, -248], [0, -264], [182, -248], [198, -196], [160, -150], [0, -138], [-160, -150], [-198, -196]], 0.8)], fill: C.brass, shade: C.brassS, sx: 12, sy: -9 });
  for (const [x, y] of [[-132, -170], [-66, -154], [0, -150], [66, -154], [132, -170]]) L.push({ d: [circle(x, y, 11)], fill: C.brassL, o: 5 });
  // helmet: everything below turns about the neck
  const tf = `rotate(${p.tilt || 0} 0 -250)`;
  const H = P(0, -410), W = P(0, -400), WR = 120;
  L.push({ tf, d: [circle(H.x, H.y, 180)], fill: C.brass, shade: C.brassS, sx: 16, sy: -14, shine: [ellipse(-92, -500, 34, 22)], shineOpacity: 0.45 });
  L.push({ tf, d: [S([[-30, -612], [30, -612], [32, -580], [-32, -580]], 0.4), circle(0, -626, 17)], fill: C.brassS, o: 7 });
  L.push({ tf, d: [circle(-152, -432, 34)], fill: C.brassS, o: 7 });
  L.push({ tf, d: [circle(-152, -432, 21)], fill: '#61C9E6', o: 5, strokes: [{ d: 'M-163 -442 L-154 -451', w: 6, color: '#FFFFFF', opacity: 0.8 }] });
  L.push({ tf, d: [circle(W.x, W.y, 144)], fill: C.brassS, o: 8 });
  for (let i = 0; i < 8; i++) { const a = G.rad(i * 45 + 22.5); L.push({ tf, d: [circle(W.x + Math.cos(a) * 132, W.y + Math.sin(a) * 132, 10)], fill: C.brassL, o: 4 }); }
  const win = circle(W.x, W.y, WR);
  L.push({ tf, d: [win], fill: C.window, o: 7 });
  // the cat's face, clipped to the window
  const clip = [win];
  const face = p.face || 'focus';
  const lk = p.look || [0, 0];
  L.push({ tf, clip, d: [S([[-104, -436], [-92, -540], [-30, -480]], 0.25), S([[104, -436], [92, -540], [30, -480]], 0.25)], fill: C.fur, o: 7 });
  L.push({ tf, clip, d: [S([[-86, -452], [-82, -512], [-48, -474]], 0.3), S([[86, -452], [82, -512], [48, -474]], 0.3)], fill: C.ear, o: 4 });
  L.push({ tf, clip, d: [ellipse(0, -386, 112, 102)], fill: C.fur, shade: C.furS, sx: 9, sy: -8,
    strokes: [{ d: 'M-28 -478 Q-24 -456 -20 -436', w: 12, color: C.stripe }, { d: 'M0 -484 L0 -446', w: 12, color: C.stripe }, { d: 'M28 -478 Q24 -456 20 -436', w: 12, color: C.stripe }] });
  L.push({ tf, clip, d: [ellipse(0, -352, 48, 33)], fill: C.muzzle, o: 5 });
  L.push({ tf, clip, d: [ellipse(-70, -350, 17, 10), ellipse(70, -350, 17, 10)], fill: '#FF9DB4', outline: false, opacity: 0.75 });
  const eyes = [];
  if (face === 'happy') {
    eyes.push({ tf, clip, d: [], outline: false, strokes: [{ d: 'M-64 -396 Q-42 -428 -20 -396', w: 11 }, { d: 'M20 -396 Q42 -428 64 -396', w: 11 }] });
  } else {
    const ry = face === 'wow' ? 31 : 28;
    eyes.push({ tf, clip, d: [ellipse(-42, -400, 25, ry), ellipse(42, -400, 25, ry)], fill: '#FFFFFF', o: 5 });
    eyes.push({ tf, clip, d: [ellipse(-42 + lk[0] * 8, -398 + lk[1] * 8, 17, 21), ellipse(42 + lk[0] * 8, -398 + lk[1] * 8, 17, 21)], fill: '#1B1838', outline: false,
      strokes: [{ d: `M${f(-48 + lk[0] * 8)} ${f(-408 + lk[1] * 8)} L${f(-46 + lk[0] * 8)} ${f(-410 + lk[1] * 8)}`, w: 9, color: '#FFFFFF' }, { d: `M${f(36 + lk[0] * 8)} ${f(-408 + lk[1] * 8)} L${f(38 + lk[0] * 8)} ${f(-410 + lk[1] * 8)}`, w: 9, color: '#FFFFFF' }] });
    // worried brows: the inner ends rise
    if (face === 'sad') eyes.push({ tf, clip, d: [], outline: false, strokes: [{ d: 'M-66 -428 Q-48 -440 -26 -450', w: 8 }, { d: 'M26 -450 Q48 -440 66 -428', w: 8 }] });
    if (face === 'focus') eyes.push({ tf, clip, d: [], outline: false, strokes: [{ d: 'M-66 -436 L-24 -428', w: 8 }, { d: 'M24 -428 L66 -436', w: 8 }] });
  }
  L.push(...eyes);
  L.push({ tf, clip, d: [S([[-14, -373], [14, -373], [0, -356]], 0.5)], fill: C.nose, o: 4 });
  const mouth = face === 'sad' ? 'M-18 -336 Q0 -346 18 -336' : face === 'happy' || face === 'smile' ? 'M-24 -344 Q-12 -330 0 -344 Q12 -330 24 -344' : 'M-20 -342 Q-10 -334 0 -344 Q10 -334 20 -342';
  L.push({ tf, clip, d: [], outline: false, strokes: [{ d: mouth, w: 7 },
    ...[[-1, 0], [1, 0]].flatMap(([s]) => [{ d: `M${s * 56} -354 L${s * 122} -368`, w: 4, opacity: 0.85 }, { d: `M${s * 58} -344 L${s * 124} -344`, w: 4, opacity: 0.85 }, { d: `M${s * 56} -334 L${s * 120} -320`, w: 4, opacity: 0.85 }])] });
  if (face === 'happy' || face === 'smile') L.push({ tf, clip, d: [S([[-10, -340], [10, -340], [7, -326], [-7, -326]], 0.6)], fill: '#FF6F8E', o: 3 });
  // glass and its reflections
  L.push({ tf, d: [win], fill: C.glass, fillOpacity: 0.16, outline: false, strokes: [{ d: 'M-92 -452 Q-74 -496 -36 -512', w: 14, color: '#FFFFFF', opacity: 0.8 }, { d: 'M-104 -418 L-101 -432', w: 11, color: '#FFFFFF', opacity: 0.7 }, { d: 'M70 -300 Q92 -316 104 -340', w: 8, color: '#FFFFFF', opacity: 0.45 }] });
  const body = renderReef(L);
  return p.turn ? `<g transform="rotate(${p.turn})">${body}</g>` : body;
}

// ======================================================================= fish and friends
function fishEye(x, y, r, look = [0.2, 0]) {
  return [{ d: [circle(x, y, r)], fill: '#FFFFFF', o: 5 }, { d: [circle(x + look[0] * r * 0.3, y + look[1] * r * 0.3, r * 0.62)], fill: '#1B1838', outline: false, strokes: [{ d: `M${f(x + look[0] * r * 0.3 - r * 0.25)} ${f(y - r * 0.25)} L${f(x + look[0] * r * 0.3 - r * 0.2)} ${f(y - r * 0.3)}`, w: r * 0.32, color: '#FFFFFF' }] }];
}

const FISH = {
  // an orange reef fish with white bands
  clown: () => {
    const body = S([[-150, 0], [-100, -70], [0, -96], [100, -74], [168, -18], [170, 22], [110, 70], [0, 92], [-100, 66]], 0.9);
    const tail = S([[-130, 0], [-215, -78], [-236, -30], [-218, 0], [-236, 34], [-215, 80]], 0.7);
    const dorsal = S([[-60, -84], [-10, -142], [60, -128], [90, -80]], 0.8);
    const fin = S([[10, 30], [60, 40], [40, 90], [0, 70]], 0.8);
    const bands = [[60, -110, 96, -110, 84, 110, 48, 110], [-40, -110, -2, -110, -10, 110, -48, 110]].map(([a, b, c, d, e, g, h, i]) => S([[a, b], [c, d], [e, g], [h, i]], 0.3));
    return [
      { d: [tail, dorsal], fill: '#FF7A1F', shade: '#E0560E', sx: 8, sy: -6, strokes: [{ d: 'M-200 -60 L-176 -20 M-205 40 L-178 14', w: 5, color: '#B6400A' }] },
      { d: [body], fill: '#FF8A2B', shade: '#E25E12', sx: 12, sy: -10 },
      { d: bands, fill: '#FFFFFF', clip: [body], o: 7 },
      { d: [fin], fill: '#FF7A1F', o: 7 },
      ...fishEye(112, -18, 22),
      { d: [], outline: false, strokes: [{ d: 'M150 30 Q160 40 170 34', w: 7 }] },
    ];
  },
  // a violet fish with a lime tail
  violet: () => {
    const body = S([[-140, 0], [-80, -88], [30, -104], [130, -60], [170, 0], [130, 56], [30, 96], [-80, 80]], 0.9);
    const tail = S([[-120, 0], [-220, -88], [-200, 0], [-220, 88]], 0.7);
    const dorsal = S([[-100, -70], [-40, -128], [80, -110], [110, -72]], 0.8);
    const belly = S([[-80, 70], [0, 120], [60, 84]], 0.8);
    return [
      { d: [tail], fill: '#B6F23F', shade: '#86C71E', sx: 8, sy: -6 },
      { d: [dorsal, belly], fill: '#6B3FE0', shade: '#4F2AB8', sx: 6, sy: -6 },
      { d: [body], fill: '#8E5CFF', shade: '#6B3FE0', sx: 12, sy: -10, strokes: [{ d: 'M-60 -40 Q20 -66 100 -30', w: 16, color: '#C9B0FF', opacity: 0.7 }, { d: 'M-90 10 Q0 40 90 22', w: 10, color: '#1B1838', opacity: 0.35 }] },
      ...fishEye(100, -16, 22),
      { d: [], outline: false, strokes: [{ d: 'M150 22 Q160 30 168 20', w: 7 }] },
    ];
  },
  // a round, spiky puffer, front-ish
  puffer: () => {
    const body = circle(0, 0, 150);
    const spikes = [];
    for (let i = 0; i < 16; i++) { const a = G.rad(i * 22.5 + 8); const b = P(Math.cos(a) * 140, Math.sin(a) * 140); const t = P(Math.cos(a) * 188, Math.sin(a) * 188); const n = P(-Math.sin(a) * 16, Math.cos(a) * 16); spikes.push(poly([add(b, n), t, sub(b, n)])); }
    return [
      { d: [S([[120, -30], [200, -80], [210, 0], [200, 80], [120, 30]], 0.7)], fill: '#FFB938', shade: '#E99312', sx: 6, sy: -5 },
      { d: spikes, fill: '#FFE07A', o: 6 },
      { d: [body], fill: '#FFD23F', shade: '#E8A91B', sx: 14, sy: -12, shine: [ellipse(-60, -86, 34, 20)], strokes: [{ d: 'M-90 60 Q0 120 90 60', w: 7, color: '#E8A91B' }] },
      { d: [ellipse(0, 72, 92, 54)], fill: '#FFF3C2', outline: false, clip: [body] },
      ...fishEye(-52, -26, 30, [0.3, 0.1]), ...fishEye(52, -26, 30, [0.3, 0.1]),
      { d: [ellipse(0, 38, 22, 16)], fill: '#FF7A93', o: 6 },
      { d: [S([[-150, 10], [-210, -20], [-200, 40]], 0.6), S([[150, 10], [210, -20], [200, 40]], 0.6)], fill: '#FFB938', o: 7 },
    ];
  },
  // a tall striped angel fish
  angel: () => {
    const body = S([[-110, 0], [-40, -120], [60, -150], [130, -40], [140, 20], [60, 150], [-40, 120]], 0.85);
    const top = S([[-40, -110], [-10, -270], [40, -200], [70, -140]], 0.8);
    const bottom = S([[-40, 110], [-10, 270], [40, 200], [70, 140]], 0.8);
    const tail = S([[-100, 0], [-180, -70], [-170, 0], [-180, 70]], 0.7);
    const stripes = [-50, 10, 70].map((x) => S([[x - 12, -160], [x + 18, -160], [x + 6, 160], [x - 24, 160]], 0.3));
    return [
      { d: [top, bottom, tail], fill: '#24D3C4', shade: '#14A99C', sx: 7, sy: -6 },
      { d: [body], fill: '#3FE8D8', shade: '#1BBFB0', sx: 12, sy: -10 },
      { d: stripes, fill: '#FFD23F', clip: [body], o: 6 },
      ...fishEye(82, -30, 20),
      { d: [], outline: false, strokes: [{ d: 'M120 24 Q128 32 136 24', w: 6 }] },
    ];
  },
  // a deep sea angler with a glowing lure
  angler: () => {
    const body = S([[-160, 0], [-110, -110], [20, -140], [140, -90], [190, -10], [170, 60], [80, 120], [-60, 120], [-150, 70]], 0.85);
    const tail = S([[-140, 10], [-230, -60], [-210, 20], [-232, 90]], 0.7);
    const jaw = S([[60, 30], [190, 10], [200, 60], [120, 110]], 0.7);
    const teeth = [];
    for (let i = 0; i < 5; i++) teeth.push(poly(pts([[84 + i * 22, 32 - i * 4], [94 + i * 22, 58 - i * 4], [104 + i * 22, 30 - i * 4]])));
    return [
      { d: [], outline: false, strokes: [{ d: 'M40 -136 Q80 -250 190 -230', w: 12 }] },
      { d: [circle(198, -228, 40)], fill: '#FFE96B', outline: false, opacity: 0.35 },
      { d: [circle(198, -228, 24)], fill: '#FFF2A0', o: 6 },
      { d: [tail], fill: '#5B3BB8', shade: '#432A90', sx: 7, sy: -6 },
      { d: [body], fill: '#7A52E0', shade: '#5B3BB8', sx: 13, sy: -11, strokes: [{ d: 'M-90 -60 L-70 -40 M-40 -90 L-20 -70 M-60 10 L-40 30', w: 8, color: '#A98BFF', opacity: 0.8 }] },
      { d: [jaw], fill: '#3C2470', o: 7 },
      { d: teeth, fill: '#FFFFFF', o: 4 },
      ...fishEye(90, -50, 30, [0.4, -0.1]),
    ];
  },
};

function jelly() {
  const bell = S([[-130, 20], [-120, -70], [-60, -130], [0, -140], [60, -130], [120, -70], [130, 20], [70, 30], [0, 22], [-70, 30]], 0.85);
  const tent = [];
  for (let i = 0; i < 5; i++) {
    const x = -90 + i * 45, ph = i * 1.3;
    const w = [];
    for (let k = 0; k <= 10; k++) w.push(P(x + Math.sin(k * 0.9 + ph) * 16, 20 + k * 30));
    tent.push(...chain(w, w.map((_, k) => 14 - k * 0.9)));
  }
  return [
    { d: tent, fill: '#FF9BD5', o: 6 },
    { d: [bell], fill: '#FF6FC2', shade: '#E04AA0', sx: 10, sy: -9, shine: [ellipse(-56, -84, 26, 16)], strokes: [{ d: 'M-90 -10 Q0 -40 90 -10', w: 6, color: '#E04AA0' }] },
    ...fishEye(-34, -40, 16, [0, 0.2]), ...fishEye(34, -40, 16, [0, 0.2]),
    { d: [], outline: false, strokes: [{ d: 'M-14 -10 Q0 4 14 -10', w: 6 }] },
  ];
}

function octopus() {
  const head = S([[-120, 20], [-130, -80], [-70, -170], [0, -186], [70, -170], [130, -80], [120, 20], [0, 50]], 0.9);
  const arms = [];
  const ends = [[-220, 120], [-150, 210], [-50, 230], [50, 230], [150, 210], [230, 110]];
  ends.forEach(([x, y], i) => { const sx = -90 + i * 36; arms.push(...chain(pts([[sx, 10], [sx * 1.2, 90], [x * 0.85, y * 0.8], [x, y]]), [30, 26, 20, 13])); });
  const curls = ends.map(([x, y]) => circle(x, y, 16));
  return [
    { d: [...arms, ...curls], fill: '#B868F0', shade: '#9447D1', sx: 7, sy: -7 },
    { d: [head], fill: '#C77DFF', shade: '#9C52E0', sx: 14, sy: -12, shine: [ellipse(-60, -120, 30, 18)], strokes: [{ d: 'M-70 -40 L-60 -30 M60 -110 L70 -100 M80 -40 L90 -30', w: 9, color: '#E5BDFF' }] },
    ...fishEye(-44, -30, 26, [0.1, 0.2]), ...fishEye(44, -30, 26, [0.1, 0.2]),
    { d: [], outline: false, strokes: [{ d: 'M-20 20 Q0 36 20 20', w: 7 }] },
    { d: [ellipse(-80, 10, 16, 9), ellipse(80, 10, 16, 9)], fill: '#FF8FD0', outline: false, opacity: 0.8 },
  ];
}

function crab() {
  const shell = S([[-150, 20], [-140, -50], [-70, -100], [0, -110], [70, -100], [140, -50], [150, 20], [80, 50], [-80, 50]], 0.85);
  const legs = [];
  for (const s of [-1, 1]) for (let i = 0; i < 3; i++) legs.push(...chain(pts([[s * 110, 10 + i * 14], [s * 190, 30 + i * 26], [s * 214, 90 + i * 24]]), [14, 11, 7]));
  const claw = (s) => [...chain(pts([[s * 110, -60], [s * 160, -140], [s * 170, -200]]), [20, 18, 16]), S([[s * 130, -190], [s * 150, -290], [s * 230, -280], [s * 210, -210]], 0.8)];
  return [
    { d: legs, fill: '#FF5A4E', o: 6 },
    { d: [...claw(-1), ...claw(1)], fill: '#FF6A55', shade: '#E0402F', sx: 7, sy: -6, strokes: [{ d: 'M-170 -260 L-190 -230 M170 -260 L190 -230', w: 6 }] },
    { d: [shell], fill: '#FF6A55', shade: '#E0402F', sx: 13, sy: -11, shine: [ellipse(-60, -60, 28, 15)] },
    { d: [], outline: false, strokes: [{ d: 'M-40 -100 L-46 -150 M40 -100 L46 -150', w: 8 }] },
    ...fishEye(-46, -164, 22, [0, 0.3]), ...fishEye(46, -164, 22, [0, 0.3]),
    { d: [], outline: false, strokes: [{ d: 'M-26 0 Q0 22 26 0', w: 7 }] },
  ];
}

function starfish() {
  const ptsS = [];
  for (let i = 0; i < 10; i++) { const a = G.rad(-90 + i * 36); const r = i % 2 ? 70 : 170; ptsS.push(P(Math.cos(a) * r, Math.sin(a) * r)); }
  const star = smooth(ptsS, true, 0.45);
  const dots = [];
  for (let i = 0; i < 5; i++) { const a = G.rad(-90 + i * 72); for (const r of [50, 95, 130]) dots.push(circle(Math.cos(a) * r, Math.sin(a) * r, 9 - r / 40)); }
  return [{ d: [star], fill: '#FF8A2B', shade: '#E0631A', sx: 10, sy: -9 }, { d: dots, fill: '#FFD27A', outline: false }];
}

// ======================================================================= corals, plants, rocks
function branchCoral(color, seed = 3) {
  const r = rng(seed);
  const caps = [], tips = [];
  const grow = (a, ang, len0, w, depth) => {
    const b = add(a, mul(dirDeg(180 + ang), len0));
    caps.push(capsule(a, b, w, w * 0.78));
    if (depth === 0) { tips.push(circle(b.x, b.y, w * 0.95)); return; }
    grow(b, ang - 18 - r() * 16, len0 * (0.72 + r() * 0.12), w * 0.78, depth - 1);
    grow(b, ang + 18 + r() * 16, len0 * (0.72 + r() * 0.12), w * 0.78, depth - 1);
  };
  // a wide foot where the coral meets the seabed
  caps.push(S([[-70, 16], [-40, -60], [40, -60], [70, 16]], 0.6));
  grow(P(0, 0), 0, 170, 44, 3);
  return [{ d: [...caps, ...tips], fill: color, shade: shadeOf(color, 0.78), sx: 9, sy: -8 }];
}

function seaFan(color) {
  const outline = [];
  for (let i = 0; i <= 16; i++) { const a = G.rad(200 + (i * 140) / 16); const r = 250 + Math.sin(i * 1.7) * 26; outline.push(P(Math.cos(a) * r, -230 + Math.sin(a) * r * 1.05)); }
  const fan = smooth(wob([P(-26, 0), ...outline, P(26, 0)], 18, 5), true, 0.8);
  const ribs = [];
  for (let i = -5; i <= 5; i++) ribs.push({ d: `M0 0 Q${i * 24} -180 ${i * 50 + Math.sin(i) * 14} -470`, w: 8, color: shadeOf(color, 0.68) });
  for (let j = 1; j <= 6; j++) { const y = -40 - j * 66; ribs.push({ d: `M${-48 * j} ${y + 30} Q${-20 * j} ${y - 14} 0 ${y} T${48 * j} ${y + 30}`, w: 6, color: shadeOf(color, 0.68) }); }
  return [{ d: [capsule(P(0, 40), P(0, -50), 28, 20)], fill: '#6B4FB0' }, { d: [fan], fill: color, shade: shadeOf(color, 0.8), sx: 10, sy: -9 }, { d: [], outline: false, clip: [fan], strokes: ribs }];
}

function brainCoral(color) {
  const dome = S([[-210, 0], [-200, -110], [-120, -190], [0, -215], [120, -190], [200, -110], [210, 0]], 0.85);
  const grooves = [];
  for (let k = 0; k < 6; k++) { const y = -30 - k * 32; const w = 200 - k * 28; let d = `M${-w} ${y}`; for (let x = -w; x < w; x += 40) d += ` Q${x + 10} ${y - 22} ${x + 20} ${y} T${x + 40} ${y}`; grooves.push({ d, w: 6, color: shadeOf(color, 0.72) }); }
  return [{ d: [dome], fill: color, shade: shadeOf(color, 0.78), sx: 12, sy: -10 }, { d: [], outline: false, clip: [dome], strokes: grooves }];
}

function tubeCoral(color) {
  const tubes = [[-110, 260, 44], [-40, 360, 50], [40, 300, 46], [108, 220, 40]];
  const L = [];
  for (const [x, h, w] of tubes) {
    L.push({ d: [S([[x - w, 0], [x - w * 0.9, -h], [x + w * 0.9, -h], [x + w, 0]], 0.3)], fill: color, shade: shadeOf(color, 0.78), sx: 8, sy: -7 });
    L.push({ d: [ellipse(x, -h, w * 0.92, w * 0.38)], fill: shadeOf(color, 0.55), o: 7 });
  }
  return L;
}

function anemone(color) {
  const base = S([[-96, 12], [-118, -30], [-92, -78], [-40, -66], [0, -80], [40, -66], [92, -78], [118, -30], [96, 12]], 0.9);
  const tent = [];
  const tips = [];
  for (let i = 0; i < 11; i++) {
    const t = -1 + (i / 10) * 2;
    const a = P(t * 90, -60), b = P(t * 150 + Math.sin(i) * 20, -180 - Math.cos(t * 1.4) * 60), c = P(t * 190 + Math.cos(i * 2) * 30, -260 - Math.cos(t * 1.2) * 90);
    tent.push(...chain([a, b, c], [20, 16, 12]));
    tips.push(circle(c.x, c.y, 15));
  }
  return [{ d: [...tent, ...tips], fill: color, shade: shadeOf(color, 0.78), sx: 6, sy: -6 }, { d: tips, fill: '#FFE07A', o: 5 }, { d: [base], fill: shadeOf(color, 0.7), shade: shadeOf(color, 0.55), sx: 7, sy: -6 }];
}

// A kelp blade: a smooth ribbon that sways, widest low down and pointed at the tip.
function blade(x, h, w, sway, ph) {
  const n = 9, left = [], right = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n, y = -h * t, cx = x + Math.sin(t * 3.2 + ph) * sway * t;
    const half = w * (1 - t * 0.85) * (t < 0.1 ? 0.7 + t * 3 : 1);
    left.push(P(cx - half, y));
    right.unshift(P(cx + half, y));
  }
  left[n] = P(left[n].x + w * 0.1, -h - 20);
  return smooth([...left, ...right.slice(1)], true, 0.9);
}
function seaweed(color) {
  const blades = [blade(-70, 520, 34, 60, 0), blade(20, 680, 40, -70, 1.2), blade(100, 440, 30, 50, 2.1), blade(-150, 360, 26, -40, 0.6)];
  return [{ d: blades, fill: color, shade: shadeOf(color, 0.75), sx: 9, sy: -8, strokes: [{ d: 'M20 -40 Q-20 -300 40 -600', w: 6, color: shadeOf(color, 0.65), opacity: 0.8 }] }];
}

function rocks() {
  return [
    { d: [S([[-260, 0], [-250, -90], [-170, -150], [-60, -140], [-10, -60], [0, 0]], 0.85)], fill: '#5E5496', shade: '#463E78', sx: 12, sy: -10, shine: [ellipse(-170, -110, 30, 14)] },
    { d: [S([[-40, 0], [-20, -130], [80, -200], [200, -170], [260, -60], [250, 0]], 0.85)], fill: '#6C62A8', shade: '#514888', sx: 14, sy: -12, shine: [ellipse(90, -160, 36, 16)] },
    { d: [S([[-120, 0], [-100, -60], [-30, -80], [20, -40], [20, 0]], 0.85)], fill: '#7A70B8', shade: '#5B5296', sx: 8, sy: -7 },
  ];
}

// ======================================================================= props
function pearl() {
  return [{ d: [circle(0, 0, 120)], fill: '#F7F2FF', shade: '#D2C6F2', sx: 14, sy: -14, shine: [ellipse(-44, -48, 36, 22)], shineOpacity: 0.9, strokes: [{ d: 'M40 70 Q70 50 82 20', w: 10, color: '#FFFFFF', opacity: 0.8 }] }];
}

function clam() {
  const bottom = S([[-230, -10], [-200, 70], [-110, 130], [0, 150], [110, 130], [200, 70], [230, -10], [0, 10]], 0.85);
  const top = S([[-230, -30], [-210, -150], [-120, -250], [0, -280], [120, -250], [210, -150], [230, -30], [0, -50]], 0.85);
  const ridges = (y0, y1) => [-160, -90, -30, 30, 90, 160].map((x) => ({ d: `M0 ${y0} L${x * 1.3} ${y1}`, w: 7, color: '#C86BD8' }));
  return [
    { d: [top], fill: '#F29BF0', shade: '#D77AD8', sx: 10, sy: -9 },
    { d: [], outline: false, clip: [top], strokes: ridges(-40, -300) },
    { d: [ellipse(0, -30, 200, 46)], fill: '#5A2D7A', o: 7 },
    { d: [circle(0, -70, 110)], fill: '#FFF3A6', outline: false, opacity: 0.35 },
    { d: [circle(0, -60, 64)], fill: '#F7F2FF', shade: '#D2C6F2', sx: 9, sy: -9, shine: [ellipse(-22, -82, 18, 11)], shineOpacity: 0.9 },
    { d: [bottom], fill: '#FFB3F3', shade: '#E58AE0', sx: 10, sy: -9 },
    { d: [], outline: false, clip: [bottom], strokes: ridges(150, -10) },
  ];
}

// An open treasure chest, its lid tipped back and pearls heaped inside.
function chest() {
  const box = S([[-230, -100], [230, -100], [240, 120], [-240, 120]], 0.15);
  const lidOut = S([[-236, -110], [-250, -260], [-170, -380], [170, -380], [250, -260], [236, -110]], 0.6);
  const lidIn = S([[-200, -130], [-210, -250], [-150, -340], [150, -340], [210, -250], [200, -130]], 0.6);
  return [
    { d: [lidOut], fill: '#B9692F', shade: '#8E4A1E', sx: 10, sy: -9, strokes: [{ d: 'M-150 -370 L-170 -112 M150 -370 L170 -112', w: 26, color: '#F2B740' }] },
    { d: [lidIn], fill: '#5A2A14', o: 6 },
    { d: [ellipse(0, -110, 250, 110)], fill: '#FFE07A', outline: false, opacity: 0.45 },
    { d: [circle(-150, -110, 44), circle(-70, -140, 50), circle(20, -150, 54), circle(110, -132, 48), circle(176, -104, 40), circle(-20, -100, 44), circle(80, -96, 42)], fill: '#F7F2FF', shade: '#D2C6F2', sx: 6, sy: -6 },
    { d: [box], fill: '#C77738', shade: '#9A5424', sx: 12, sy: -10, strokes: [{ d: 'M-240 -10 L240 -10', w: 8, color: '#8E4A1E' }, { d: 'M-150 -98 L-156 118 M150 -98 L156 118', w: 30, color: '#F2B740' }] },
    { d: [S([[-40, -96], [40, -96], [44, -10], [-44, -10]], 0.3)], fill: '#F2B740', o: 7, strokes: [{ d: 'M0 -70 L0 -36', w: 10 }] },
  ];
}

// A phone as bait: a fishing line, a hook, and a glowing phone hanging from it by a ring.
function hookPhone() {
  const tf = 'rotate(-8 70 -40)';
  const phone = S([[-40, -20], [180, -20], [186, 400], [-46, 400]], 0.12);
  const hook = 'M0 -330 L0 -150 Q0 -56 76 -56 Q150 -56 150 -150';
  return [
    { d: [], outline: false, strokes: [{ d: 'M0 -800 L0 -342', w: 6, color: '#E8E6FF' }] },
    { tf, d: [ellipse(70, 190, 190, 250)], fill: '#7FE3FF', outline: false, opacity: 0.16 },
    { tf, d: [ellipse(70, 190, 150, 220)], fill: '#7FE3FF', outline: false, opacity: 0.16 },
    { tf, d: [phone], fill: '#20233A', o: 9 },
    { tf, d: [S([[-24, 6], [164, 6], [168, 376], [-28, 376]], 0.12)], fill: '#5FD3FF', shade: '#3BAEE8', sx: 0, sy: 18, o: 4 },
    { tf, d: [S([[-6, 50], [146, 50], [146, 110], [-6, 110]], 0.3), S([[-6, 130], [146, 130], [146, 190], [-6, 190]], 0.3), S([[-6, 210], [110, 210], [110, 270], [-6, 270]], 0.3)], fill: '#FFFFFF', o: 4, opacity: 0.92 },
    { tf, d: [circle(20, 80, 16), circle(20, 160, 16), circle(20, 240, 16)], fill: '#FF5FA8', outline: false },
    { tf, d: [], outline: false, strokes: [{ d: 'M50 74 L120 74 M50 88 L100 88 M50 154 L120 154 M50 168 L90 168 M50 234 L94 234', w: 7, color: '#9AA3C7' }] },
    { tf, d: [], outline: false, strokes: [{ d: 'M40 -20 Q40 -100 76 -100 Q112 -100 112 -20', w: 24 }, { d: 'M40 -20 Q40 -100 76 -100 Q112 -100 112 -20', w: 11, color: '#C9CEDF' }] },
    { d: [], outline: false, strokes: [{ d: hook, w: 34 }, { d: hook, w: 18, color: '#C9CEDF' }, { d: 'M150 -150 L128 -118', w: 30 }, { d: 'M150 -150 L128 -118', w: 14, color: '#C9CEDF' }, { d: 'M-4 -300 L-4 -180', w: 6, color: '#FFFFFF', opacity: 0.8 }] },
    { d: [circle(0, -346, 18)], fill: '#C9CEDF', o: 7 },
  ];
}

function logbook() {
  const page = S([[-230, -300], [230, -300], [240, 310], [-240, 310]], 0.08);
  const lines = [];
  for (let i = 0; i < 9; i++) lines.push({ d: `M-200 ${-190 + i * 56} L200 ${-190 + i * 56}`, w: 4, color: '#9FB6D8' });
  const rings = [];
  for (let i = 0; i < 7; i++) rings.push({ d: `M${-180 + i * 60} -330 Q${-170 + i * 60} -270 ${-160 + i * 60} -300`, w: 12, color: '#3E4260' });
  return [
    { d: [S([[-220, -290], [240, -280], [252, 320], [-228, 324]], 0.08)], fill: '#E6DCC2', o: 8 },
    { d: [page], fill: '#FFF8E6', shade: '#EFE2C2', sx: -10, sy: -10, strokes: [...lines, { d: 'M-150 -300 L-150 310', w: 5, color: '#FF8FA8' }] },
    { d: [], outline: false, strokes: rings },
  ];
}

// ======================================================================= the catalogue
const reef = (layers) => renderReef(layers);
const REEF = {
  'pawdive-cat-sit': { build: () => diver('sit'), height: 1400, maxSide: 1200 },
  'pawdive-cat-swim': { build: () => diver('swim'), height: 1400, maxSide: 1200 },
  'pawdive-cat-cheer': { build: () => diver('cheer'), height: 1400, maxSide: 1200 },
  'pawdive-cat-wave': { build: () => diver('wave'), height: 1400, maxSide: 1200 },
  'reef-fish-orange': { build: () => reef(FISH.clown()), height: 600, maxSide: 700 },
  'reef-fish-violet': { build: () => reef(FISH.violet()), height: 600, maxSide: 700 },
  'reef-fish-puffer': { build: () => reef(FISH.puffer()), height: 700, maxSide: 700 },
  'reef-fish-angel': { build: () => reef(FISH.angel()), height: 800, maxSide: 700 },
  'reef-fish-angler': { build: () => reef(FISH.angler()), height: 650, maxSide: 700 },
  'reef-jellyfish': { build: () => reef(jelly()), height: 800, maxSide: 700 },
  'reef-octopus': { build: () => reef(octopus()), height: 800, maxSide: 800 },
  'reef-crab': { build: () => reef(crab()), height: 700, maxSide: 700 },
  'reef-starfish': { build: () => reef(starfish()), height: 600, maxSide: 600 },
  'reef-coral-pink': { build: () => reef(branchCoral('#FF4FA3', 3)), height: 900, maxSide: 800 },
  'reef-coral-orange': { build: () => reef(branchCoral('#FF8A2B', 7)), height: 900, maxSide: 800 },
  'reef-sea-fan': { build: () => reef(seaFan('#9B6BFF')), height: 900, maxSide: 800 },
  'reef-brain-coral': { build: () => reef(brainCoral('#B6F23F')), height: 600, maxSide: 800 },
  'reef-tube-coral': { build: () => reef(tubeCoral('#21D3C4')), height: 800, maxSide: 700 },
  'reef-anemone': { build: () => reef(anemone('#FF6FC2')), height: 800, maxSide: 800 },
  'reef-seaweed': { build: () => reef(seaweed('#3FCB6B')), height: 1000, maxSide: 900 },
  'reef-rocks': { build: () => reef(rocks()), height: 500, maxSide: 900 },
  'reef-pearl': { build: () => reef(pearl()), height: 400, maxSide: 400 },
  'reef-clam': { build: () => reef(clam()), height: 700, maxSide: 800 },
  'reef-chest': { build: () => reef(chest()), height: 700, maxSide: 800 },
  'reef-hook-phone': { build: () => reef(hookPhone()), height: 1400, maxSide: 1200 },
  'reef-logbook': { build: () => reef(logbook()), height: 900, maxSide: 900 },
};

module.exports = { REEF, renderReef, diver, DIVER_POSES };
