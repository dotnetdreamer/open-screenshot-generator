// Outlined, flat-colour cartoon people built from joints: walking, running, waving.
// buildWalker(spec) -> { body, H, R }: an SVG fragment (no background) and the head's centre and radius.
// spec.avatar = a colour turns the figure into a round avatar badge of the head and shoulders.
const G = require('./geo');
const { P, add, sub, mul, len, norm, lerp, dirDeg, rot, poly, smooth, arc, circle, ellipse, capsule, chain, place, f } = G;

const INK = '#17171C';

let uid = 0;
function layer(L, ctx) {
  const o = L.o ?? ctx.O;
  let s = `<g${L.opacity != null ? ` opacity="${L.opacity}"` : ''}>`;
  const ds = L.d.filter(Boolean);
  if (L.outline !== false) {
    for (const d of ds) s += `<path d="${d}" fill="${INK}" stroke="${INK}" stroke-width="${f(2 * o)}" stroke-linejoin="round" stroke-linecap="round"/>`;
  }
  if (L.shade) {
    const id = `k${++uid}`;
    const sx = L.sx ?? ctx.light.x, sy = L.sy ?? ctx.light.y;
    s += `<clipPath id="${id}">${ds.map((d) => `<path d="${d}"/>`).join('')}</clipPath><g clip-path="url(#${id})">`;
    for (const d of ds) s += `<path d="${d}" fill="${L.shade}"/>`;
    for (const d of ds) s += `<path d="${d}" fill="${L.fill}" transform="translate(${f(sx)} ${f(sy)})"/>`;
    s += '</g>';
  } else if (L.fill) {
    for (const d of ds) s += `<path d="${d}" fill="${L.fill}"/>`;
  }
  for (const st of L.strokes || []) {
    s += `<path d="${st.d}" fill="${st.fill || 'none'}" stroke="${st.color || INK}" stroke-width="${f(st.w ?? o)}" stroke-linecap="round" stroke-linejoin="round"${st.opacity != null ? ` opacity="${st.opacity}"` : ''}/>`;
  }
  return s + '</g>';
}

// ---- colours -----------------------------------------------------------
function shadeOf(hex, k = 0.82) {
  const h = hex.replace('#', '');
  const c = [0, 2, 4].map((i) => parseInt(h.substr(i, 2), 16));
  return '#' + c.map((v) => Math.max(0, Math.min(255, Math.round(v * k))).toString(16).padStart(2, '0')).join('');
}

// ---- metrics (a figure about 1000 units tall) ----------------------------
const BASE = {
  headR: 92, neck: 12, torso: 236,
  thigh: 190, shin: 186, hipR: 39, kneeR: 28, ankleR: 19,
  upper: 128, fore: 116, shR: 25, elR: 20, wrR: 17, handR: 25,
};

// ---- shoe (local frame: ankle at 0,0, toe toward +x) --------------------
function shoeParts(sc = 1) {
  const S = (pts) => pts.map(([x, y]) => P(x * sc, y * sc));
  return {
    sole: smooth(S([[-46, 24], [-50, 44], [-34, 60], [40, 62], [112, 61], [140, 50], [146, 32], [132, 24], [40, 26]]), true, 0.9),
    upper: smooth(S([[-44, 26], [-50, 2], [-40, -24], [-20, -36], [4, -38], [18, -28], [36, -12], [70, -2], [108, 4], [134, 14], [138, 28], [60, 30]]), true, 0.95),
    toe: smooth(S([[96, 28], [100, 12], [118, 8], [134, 14], [139, 26]]), true, 0.9),
    heel: smooth(S([[-46, 22], [-50, 0], [-40, -22], [-26, -26], [-24, 0], [-28, 24]]), true, 0.9),
    collar: smooth(S([[-30, -30], [-14, -40], [8, -40], [20, -30], [6, -26], [-12, -28]]), true, 0.9),
    bolt: poly(S([[8, 8], [34, -6], [30, 6], [60, -4], [56, 10], [24, 20], [28, 8]])),
    laces: [[22, -24, 34, -30], [34, -14, 48, -20], [48, -6, 62, -12]].map(([a, b, c, d]) => `M${f(a * sc)} ${f(b * sc)} L${f(c * sc)} ${f(d * sc)}`),
    tread: `M${f(-36 * sc)} ${f(46 * sc)} L${f(124 * sc)} ${f(45 * sc)}`,
  };
}

function transformPath(d, at, deg) {
  // Re-map every "x y" pair of an M/L/C path (absolute coords only).
  return d.replace(/(-?\d+(?:\.\d+)?) (-?\d+(?:\.\d+)?)/g, (_, x, y) => {
    const p = add(rot(P(+x, +y), deg), at);
    return `${f(p.x)} ${f(p.y)}`;
  });
}

// ---- hair ----------------------------------------------------------------
function hairLayers(style, H, R, col, ctx) {
  const shade = shadeOf(col, 0.8);
  const back = [], front = [];
  const cap = (a0 = -40, a1 = -205, hairline = 0.2) => {
    const pts = arc(H.x - R * 0.04, H.y - R * 0.02, R * 1.06, R * 1.06, a0, a1, 28);
    // hairline: from nape back up around the ear to the temple and forehead
    pts.push(P(H.x - R * 0.55, H.y + R * 0.45));
    pts.push(P(H.x - R * 0.2, H.y + R * 0.05));
    pts.push(P(H.x + R * 0.12, H.y - R * (0.38 + hairline)));
    pts.push(P(H.x + R * 0.55, H.y - R * 0.62));
    return smooth(pts, true, 0.6);
  };
  if (style === 'curls') {
    const ds = [];
    const ring = [[-30, 0.86, 0.34], [-62, 0.9, 0.4], [-95, 0.92, 0.42], [-128, 0.92, 0.42], [-160, 0.9, 0.42], [-190, 0.86, 0.4], [-218, 0.8, 0.36], [-244, 0.66, 0.3]];
    for (const [a, r, cr] of ring) {
      const p = add(H, mul(P(Math.cos(G.rad(a)), Math.sin(G.rad(a))), R * r));
      ds.push(circle(p.x, p.y, R * cr));
    }
    ds.push(circle(H.x - R * 0.25, H.y - R * 0.35, R * 0.6));
    front.push({ d: ds, fill: col, shade, sx: 6, sy: -6 });
  } else if (style === 'afro') {
    const C = P(H.x - R * 0.2, H.y - R * 0.3);
    const ds = [circle(C.x, C.y, R * 1.12)];
    for (let i = 0; i <= 12; i++) {
      const a = G.rad(130 + (i * 210) / 12);
      const p = add(C, P(Math.cos(a) * R * 1.12, Math.sin(a) * R * 1.08));
      ds.push(circle(p.x, p.y, R * 0.34));
    }
    back.push({ d: ds, fill: col, shade, sx: 9, sy: -9 });
    front.push({ d: [cap(-26, -200, 0.34)], fill: col, shade, sx: 6, sy: -6 });
  } else if (style === 'bun') {
    back.push({ d: [circle(H.x - R * 0.55, H.y - R * 0.98, R * 0.42)], fill: col, shade, sx: 5, sy: -5, strokes: [{ d: `M${f(H.x - R * 0.8)} ${f(H.y - R * 0.95)} Q${f(H.x - R * 0.55)} ${f(H.y - R * 1.15)} ${f(H.x - R * 0.3)} ${f(H.y - R * 0.92)}`, w: ctx.O * 0.7, color: shade }] });
    front.push({ d: [cap(-35, -205, 0.25)], fill: col, shade, sx: 6, sy: -6 });
  } else if (style === 'pony') {
    const tail = smooth([P(H.x - R * 0.7, H.y - R * 0.55), P(H.x - R * 1.35, H.y - R * 0.55), P(H.x - R * 2.05, H.y - R * 0.15), P(H.x - R * 2.3, H.y + R * 0.35), P(H.x - R * 1.75, H.y + R * 0.05), P(H.x - R * 1.15, H.y + R * 0.05), P(H.x - R * 0.75, H.y - R * 0.1)], true, 0.8);
    back.push({ d: [tail], fill: col, shade, sx: 5, sy: -6 });
    front.push({ d: [cap(-38, -205, 0.22)], fill: col, shade, sx: 6, sy: -6 });
    front.push({ d: [capsule(P(H.x - R * 0.72, H.y - R * 0.62), P(H.x - R * 0.86, H.y - R * 0.26), R * 0.11, R * 0.11)], fill: ctx.accent || '#FF5C8A' });
  } else if (style === 'buzz') {
    front.push({ d: [cap(-30, -200, 0.32)], fill: col, shade, sx: 5, sy: -5 });
  } else if (style === 'spiky') {
    const pts = [];
    const n = 9;
    for (let i = 0; i <= n; i++) {
      const a = -38 - (i * 172) / n;
      const r = i % 2 ? 1.38 : 1.0;
      pts.push(add(P(H.x - R * 0.06, H.y - R * 0.04), mul(P(Math.cos(G.rad(a)), Math.sin(G.rad(a))), R * r)));
    }
    pts.push(...arc(H.x - R * 0.06, H.y - R * 0.04, R * 0.8, R * 0.8, -210, -38, 10));
    front.push({ d: [poly(pts), cap(-30, -205, 0.36)], fill: col, shade, sx: 6, sy: -6 });
  } else if (style === 'long') {
    back.push({ d: [smooth([P(H.x + R * 0.1, H.y - R * 0.9), P(H.x - R * 0.9, H.y - R * 0.75), P(H.x - R * 1.45, H.y + R * 0.2), P(H.x - R * 1.6, H.y + R * 1.25), P(H.x - R * 0.9, H.y + R * 1.2), P(H.x - R * 0.35, H.y + R * 0.5)], true, 0.8)], fill: col, shade, sx: 6, sy: -6 });
    front.push({ d: [cap(-34, -205, 0.18)], fill: col, shade, sx: 6, sy: -6 });
  }
  return { back, front };
}

// ---- the figure ------------------------------------------------------------
function buildWalker(spec) {
  const M = { ...BASE, ...(spec.metrics || {}) };
  const ctx = { O: spec.O || 8, light: { x: 7, y: -6 }, accent: spec.accent };
  const pose = spec.pose;
  const skin = spec.skin, skinS = shadeOf(skin, 0.84), skinFar = shadeOf(skin, 0.86);
  const L = [];
  const push = (l) => L.push(l);

  // skeleton
  const pel = P(0, 0);
  const lean = pose.lean || 0;
  const up = P(Math.sin(G.rad(lean)), -Math.cos(G.rad(lean)));
  const fwd = P(Math.cos(G.rad(lean)), Math.sin(G.rad(lean)));
  const T = (u, v) => add(add(pel, mul(up, u)), mul(fwd, v));
  const neckBase = T(M.torso, 0);
  const sh = T(M.torso - 36, 2);
  const headUp = P(Math.sin(G.rad(lean + (pose.head || 0))), -Math.cos(G.rad(lean + (pose.head || 0))));
  const H = add(add(neckBase, mul(up, M.neck)), mul(headUp, M.headR * 0.84));
  H.x += pose.headX || 0;
  const R = M.headR;

  const leg = (side) => {
    const p = pose[side];
    const hip = T(0, side === 'near' ? 8 : -8);
    const knee = add(hip, mul(dirDeg(p.hip), M.thigh));
    const ankle = add(knee, mul(dirDeg(p.hip + p.knee), M.shin));
    return { hip, knee, ankle, foot: p.foot || 0 };
  };
  const arm = (side) => {
    const p = pose[side + 'Arm'];
    const s = side === 'near' ? sh : add(sh, mul(fwd, -10));
    const el = add(s, mul(dirDeg(p.sh), M.upper));
    const wr = add(el, mul(dirDeg(p.sh + p.el), M.fore));
    const hand = add(wr, mul(dirDeg(p.sh + p.el), M.handR * 0.55));
    return { s, el, wr, hand, dir: p.sh + p.el };
  };
  const legs = { far: leg('far'), near: leg('near') };
  const arms = { far: arm('far'), near: arm('near') };

  const top = spec.top, bottom = spec.bottom, shoes = spec.shoes, socks = spec.socks;

  // --- builders
  const drawArm = (side) => {
    const a = arms[side];
    const far = side === 'far';
    const sk = far ? skinFar : skin;
    const longSleeve = top.sleeve === 'long';
    push({ d: chain([a.s, a.el, a.wr], [M.shR, M.elR, M.wrR]), fill: sk, shade: shadeOf(sk, 0.86) });
    push({ d: [circle(a.hand.x, a.hand.y, M.handR)], fill: sk, shade: shadeOf(sk, 0.86), strokes: [{ d: (() => { const d = dirDeg(a.dir); const n = P(-d.y, d.x); const p1 = add(a.hand, add(mul(d, -M.handR * 0.2), mul(n, M.handR * 0.55))); const p2 = add(a.hand, add(mul(d, M.handR * 0.45), mul(n, M.handR * 0.2))); return `M${f(p1.x)} ${f(p1.y)} L${f(p2.x)} ${f(p2.y)}`; })(), w: ctx.O * 0.6 }] });
    const tc = far ? shadeOf(top.color, 0.88) : top.color;
    if (top.sleeve === 'short') {
      push({ d: [capsule(a.s, lerp(a.s, a.el, 0.55), M.shR + 12, M.shR + 8)], fill: tc, shade: shadeOf(tc, 0.85) });
    } else if (longSleeve) {
      const cuffEnd = lerp(a.el, a.wr, 0.86);
      push({ d: chain([a.s, a.el, cuffEnd], [M.shR + 11, M.elR + 9, M.wrR + 8]), fill: tc, shade: shadeOf(tc, 0.85) });
      push({ d: [capsule(lerp(a.el, a.wr, 0.74), cuffEnd, M.wrR + 9, M.wrR + 8)], fill: top.trim || shadeOf(tc, 0.8) });
    }
    if (side === 'near' && spec.watch) {
      const d = norm(sub(a.wr, a.el));
      const c = lerp(a.el, a.wr, 0.78);
      push({ d: [capsule(add(c, mul(d, -9)), add(c, mul(d, 9)), M.wrR + 6, M.wrR + 5)], fill: spec.watch });
    }
  };

  const drawLeg = (side) => {
    const g = legs[side];
    const far = side === 'far';
    const sk = far ? skinFar : skin;
    const bc = far ? shadeOf(bottom.color, 0.86) : bottom.color;
    push({ d: chain([g.hip, g.knee, g.ankle], [M.hipR, M.kneeR, M.ankleR]), fill: sk, shade: shadeOf(sk, 0.86) });
    if (bottom.style === 'pants' || bottom.style === 'joggers') {
      const end = lerp(g.knee, g.ankle, bottom.style === 'joggers' ? 0.84 : 0.92);
      push({ d: chain([g.hip, g.knee, end], [M.hipR + 10, M.kneeR + 10, M.ankleR + (bottom.style === 'joggers' ? 6 : 12)]), fill: bc, shade: shadeOf(bc, 0.85) });
      if (bottom.style === 'joggers') push({ d: [capsule(lerp(g.knee, g.ankle, 0.76), end, M.ankleR + 8, M.ankleR + 7)], fill: bottom.trim || shadeOf(bc, 0.8) });
      if (bottom.stripe) push({ d: [], outline: false, strokes: [{ d: `M${f(g.hip.x)} ${f(g.hip.y)} L${f(g.knee.x)} ${f(g.knee.y)} L${f(lerp(g.knee, end, 0.92).x)} ${f(lerp(g.knee, end, 0.92).y)}`, color: bottom.stripe, w: 9 }] });
    } else {
      // socks before shoes
      const sockTop = lerp(g.ankle, g.knee, 0.3);
      if (socks) push({ d: [capsule(sockTop, g.ankle, M.ankleR + 5, M.ankleR + 4)], fill: far ? shadeOf(socks.color, 0.9) : socks.color, strokes: socks.stripe ? [{ d: (() => { const a = lerp(g.ankle, g.knee, 0.22); const dd = norm(sub(g.knee, g.ankle)); const n = P(-dd.y, dd.x); const p1 = add(a, mul(n, M.ankleR + 2)); const p2 = add(a, mul(n, -(M.ankleR + 2))); return `M${f(p1.x)} ${f(p1.y)} L${f(p2.x)} ${f(p2.y)}`; })(), color: socks.stripe, w: 7 }] : [] });
      const shortLen = bottom.style === 'bike' ? 0.62 : bottom.style === 'skirt' ? 0 : 0.42;
      if (shortLen > 0) push({ d: [capsule(g.hip, lerp(g.hip, g.knee, shortLen), M.hipR + 6, M.hipR + (bottom.style === 'bike' ? 0 : 4))], fill: bc, shade: shadeOf(bc, 0.85) });
    }
    // shoe
    const sp = shoeParts(spec.shoeScale || 1);
    const at = g.ankle, deg = g.foot;
    const up = far ? shadeOf(shoes.upper, 0.9) : shoes.upper;
    push({ d: [transformPath(sp.sole, at, deg)], fill: far ? shadeOf(shoes.sole, 0.9) : shoes.sole, strokes: [{ d: transformPath(sp.tread, at, deg), w: ctx.O * 0.55 }] });
    push({ d: [transformPath(sp.upper, at, deg)], fill: up, shade: shadeOf(up, 0.88), strokes: sp.laces.map((d) => ({ d: transformPath(d, at, deg), w: ctx.O * 0.6 })) });
    push({ d: [transformPath(sp.toe, at, deg)], fill: far ? shadeOf(shoes.toe || shoes.sole, 0.9) : (shoes.toe || shoes.sole) });
    push({ d: [transformPath(sp.heel, at, deg)], fill: far ? shadeOf(shoes.accent, 0.9) : shoes.accent });
    push({ d: [transformPath(sp.bolt, at, deg)], fill: far ? shadeOf(shoes.accent, 0.9) : shoes.accent, o: ctx.O * 0.7 });
    push({ d: [transformPath(sp.collar, at, deg)], fill: INK, outline: false });
  };

  const drawTorso = () => {
    const Lt = M.torso;
    const torsoPts = [[Lt + 4, -20], [Lt - 18, -46], [Lt * 0.55, -50], [Lt * 0.25, -52], [28, -60], [-14, -56], [-34, -14], [-24, 40], [Lt * 0.2, 54], [Lt * 0.55, 58], [Lt - 30, 52], [Lt - 6, 26]].map(([u, v]) => T(u, v));
    // neck
    push({ d: [capsule(T(Lt - 20, 0), add(neckBase, mul(up, M.neck + 10)), 26, 24)], fill: skinS });
    // shorts / pants waist block
    const bc = bottom.color;
    if (bottom.style === 'skirt') {
      const sk = [[46, -60], [-6, -64], [-70, -96], [-92, -30], [-92, 40], [-70, 96], [-2, 64], [46, 58]].map(([u, v]) => T(u, v));
      push({ d: [smooth(sk, true, 0.5)], fill: bc, shade: shadeOf(bc, 0.85), strokes: [-40, 0, 40].map((v) => { const a = T(-8, v * 0.9), b = T(-84, v * 1.6); return { d: `M${f(a.x)} ${f(a.y)} L${f(b.x)} ${f(b.y)}`, w: ctx.O * 0.55 }; }) });
    } else {
      const sh = [[40, -58], [-8, -60], [-34, -14], [-22, 44], [40, 56]].map(([u, v]) => T(u, v));
      push({ d: [smooth(sh, true, 0.8)], fill: bc, shade: shadeOf(bc, 0.85) });
    }
    // top
    const tc = top.color;
    const hem = top.style === 'crop' ? 70 : top.style === 'hoodie' ? -20 : 0;
    const teePts = [[Lt + 4, -30], [Lt - 6, -62], [Lt - 42, -70], [Lt * 0.5, -66], [Lt * 0.2, -64], [hem + 2, -68], [hem - 8, -12], [hem - 4, 44], [hem + 4, 70], [Lt * 0.3, 74], [Lt * 0.62, 78], [Lt - 30, 70], [Lt - 4, 36]].map(([u, v]) => T(u, v));
    const strokes = [];
    // collar
    const c1 = T(Lt - 2, -20), c2 = T(Lt - 22, 4), c3 = T(Lt - 4, 28);
    strokes.push({ d: `M${f(c1.x)} ${f(c1.y)} Q${f(c2.x)} ${f(c2.y)} ${f(c3.x)} ${f(c3.y)}`, w: ctx.O * 0.7 });
    if (top.style === 'zip') {
      const z1 = T(Lt - 10, 30), z2 = T(hem + 10, 62);
      strokes.push({ d: `M${f(z1.x)} ${f(z1.y)} L${f(z2.x)} ${f(z2.y)}`, w: ctx.O * 0.6 });
    }
    if (top.number) {
      // a race bib is drawn as its own layer below
    }
    push({ d: [smooth(teePts, true, 0.85)], fill: tc, shade: shadeOf(tc, 0.85), strokes });
    if (top.stripe) {
      const s1 = T(Lt * 0.5, -58), s2 = T(Lt * 0.5 - 6, 66);
      push({ d: [], outline: false, strokes: [{ d: `M${f(s1.x)} ${f(s1.y)} L${f(s2.x)} ${f(s2.y)}`, color: top.stripe, w: 16 }] });
    }
    if (top.bib) {
      const b = [[Lt * 0.62, 12], [Lt * 0.62, 58], [Lt * 0.3, 60], [Lt * 0.3, 14]].map(([u, v]) => T(u, v));
      push({ d: [poly(b)], fill: '#FFFFFF', o: ctx.O * 0.7 });
      const mid = T(Lt * 0.46, 37);
      ctx.bibText = { x: mid.x, y: mid.y, rot: lean, text: top.bib };
    }
    if (top.style === 'hoodie') {
      const hood = [[Lt + 18, -70], [Lt - 18, -78], [Lt - 30, -40], [Lt + 4, -14]].map(([u, v]) => T(u, v));
      push({ d: [smooth(hood, true, 0.8)], fill: shadeOf(tc, 0.9), shade: shadeOf(tc, 0.78) });
      const s1 = T(Lt - 16, 30), s2 = T(Lt - 70, 36), s3 = T(Lt - 14, 40), s4 = T(Lt - 60, 50);
      push({ d: [], outline: false, strokes: [{ d: `M${f(s1.x)} ${f(s1.y)} L${f(s2.x)} ${f(s2.y)}`, color: '#FFFFFF', w: 5 }, { d: `M${f(s3.x)} ${f(s3.y)} L${f(s4.x)} ${f(s4.y)}`, color: '#FFFFFF', w: 5 }] });
    }
  };

  const drawHead = () => {
    const hair = hairLayers(spec.hair.style, H, R, spec.hair.color, ctx);
    hair.back.forEach(push);
    // head + nose bump
    const nose = P(H.x + R * 0.98, H.y + R * 0.12);
    push({ d: [circle(H.x, H.y, R), circle(nose.x, nose.y, R * 0.17)], fill: skin, shade: skinS, sx: 8, sy: -7 });
    // ear
    const ear = P(H.x - R * 0.3, H.y + R * 0.16);
    push({ d: [ellipse(ear.x, ear.y, R * 0.17, R * 0.22)], fill: skin, strokes: [{ d: `M${f(ear.x + R * 0.06)} ${f(ear.y - R * 0.1)} Q${f(ear.x - R * 0.07)} ${f(ear.y)} ${f(ear.x + R * 0.05)} ${f(ear.y + R * 0.1)}`, w: ctx.O * 0.55 }] });
    // face
    const face = spec.face || {};
    const eyeN = P(H.x + R * 0.44, H.y - R * 0.08), eyeF = P(H.x + R * 0.8, H.y - R * 0.1);
    const faceStrokes = [];
    let faceSvg = '';
    if (face.shades) {
      const g = smooth([P(eyeN.x - R * 0.26, eyeN.y - R * 0.12), P(eyeF.x + R * 0.12, eyeF.y - R * 0.14), P(eyeF.x + R * 0.1, eyeF.y + R * 0.1), P(eyeF.x - R * 0.08, eyeF.y + R * 0.14), P(eyeN.x + R * 0.12, eyeN.y + R * 0.02), P(eyeN.x - R * 0.02, eyeN.y + R * 0.2), P(eyeN.x - R * 0.24, eyeN.y + R * 0.12)], true, 0.7);
      push({ d: [g], fill: face.shades, outline: true, o: ctx.O * 0.5 });
      faceStrokes.push({ d: `M${f(eyeN.x - R * 0.24)} ${f(eyeN.y - R * 0.08)} L${f(H.x - R * 0.1)} ${f(H.y - R * 0.12)}`, w: ctx.O * 0.8 });
      faceStrokes.push({ d: `M${f(eyeN.x - R * 0.12)} ${f(eyeN.y - R * 0.02)} L${f(eyeN.x + R * 0.0)} ${f(eyeN.y - R * 0.08)}`, color: '#FFFFFF', w: ctx.O * 0.7, opacity: 0.85 });
    } else {
      faceSvg += `<path d="${ellipse(eyeN.x, eyeN.y, R * 0.085, R * 0.12)}" fill="${INK}"/><path d="${ellipse(eyeF.x, eyeF.y, R * 0.07, R * 0.11)}" fill="${INK}"/>`;
      faceSvg += `<path d="${circle(eyeN.x + R * 0.03, eyeN.y - R * 0.05, R * 0.03)}" fill="#FFFFFF"/><path d="${circle(eyeF.x + R * 0.025, eyeF.y - R * 0.045, R * 0.025)}" fill="#FFFFFF"/>`;
      const bt = face.brows || 'up';
      const by = bt === 'mad' ? [0.28, 0.2] : [0.3, 0.32];
      faceStrokes.push({ d: `M${f(eyeN.x - R * 0.13)} ${f(eyeN.y - R * by[0])} L${f(eyeN.x + R * 0.1)} ${f(eyeN.y - R * by[1])}`, w: ctx.O * 0.9 });
      faceStrokes.push({ d: `M${f(eyeF.x - R * 0.06)} ${f(eyeF.y - R * by[1])} L${f(eyeF.x + R * 0.1)} ${f(eyeF.y - R * by[0] - (bt === 'mad' ? -R * 0.04 : 0))}`, w: ctx.O * 0.9 });
    }
    // cheeks
    if (face.blush !== false) faceSvg += `<path d="${ellipse(H.x + R * 0.3, H.y + R * 0.3, R * 0.14, R * 0.09)}" fill="#FF6F8E" opacity="0.45"/>`;
    // mouth
    const m1 = P(H.x + R * 0.4, H.y + R * 0.42), m2 = P(H.x + R * 0.86, H.y + R * 0.36);
    const mt = face.mouth || 'smile';
    let mouthLayer = null;
    if (mt === 'grin') {
      const d = `M${f(m1.x)} ${f(m1.y)} Q${f((m1.x + m2.x) / 2)} ${f(m1.y - R * 0.04)} ${f(m2.x)} ${f(m2.y)} Q${f(m2.x - R * 0.06)} ${f(m2.y + R * 0.34)} ${f((m1.x + m2.x) / 2 - R * 0.02)} ${f(m1.y + R * 0.28)} Q${f(m1.x)} ${f(m1.y + R * 0.18)} ${f(m1.x)} ${f(m1.y)} Z`;
      mouthLayer = { d: [d], fill: '#6B1631', o: ctx.O * 0.55, strokes: [{ d: `M${f(m1.x + R * 0.08)} ${f(m1.y + R * 0.06)} L${f(m2.x - R * 0.06)} ${f(m2.y + R * 0.04)}`, color: '#FFFFFF', w: R * 0.1 }, { d: `M${f(m1.x + R * 0.16)} ${f(m1.y + R * 0.22)} Q${f((m1.x + m2.x) / 2)} ${f(m1.y + R * 0.12)} ${f(m2.x - R * 0.1)} ${f(m2.y + R * 0.2)}`, color: '#FF7A93', w: R * 0.1 }] };
    } else if (mt === 'o') {
      const c = lerp(m1, m2, 0.55);
      mouthLayer = { d: [ellipse(c.x, c.y + R * 0.06, R * 0.09, R * 0.12)], fill: '#6B1631', o: ctx.O * 0.55 };
    } else if (mt === 'smirk') {
      faceStrokes.push({ d: `M${f(m1.x + R * 0.04)} ${f(m1.y + R * 0.02)} Q${f((m1.x + m2.x) / 2)} ${f(m1.y + R * 0.1)} ${f(m2.x)} ${f(m2.y - R * 0.06)}`, w: ctx.O * 0.85 });
    } else {
      faceStrokes.push({ d: `M${f(m1.x)} ${f(m1.y - R * 0.02)} Q${f((m1.x + m2.x) / 2)} ${f(m1.y + R * 0.16)} ${f(m2.x)} ${f(m2.y - R * 0.04)}`, w: ctx.O * 0.85 });
    }
    push({ d: [], outline: false, raw: faceSvg, strokes: faceStrokes });
    if (mouthLayer) push(mouthLayer);
    // sweatband
    if (spec.sweatband) {
      const sb = smooth([...arc(H.x, H.y, R * 1.04, R * 1.04, -18, -200, 14), ...arc(H.x, H.y, R * 0.86, R * 0.86, -205, -15, 14)], true, 0.5);
      // drawn after hair below
      ctx.sweat = sb;
    }
    hair.front.forEach(push);
    if (ctx.sweat) push({ d: [smooth([...arc(H.x - R * 0.02, H.y - R * 0.02, R * 1.07, R * 1.07, -30, -205, 16), ...arc(H.x - R * 0.02, H.y + R * 0.02, R * 1.07, R * 1.07, -200, -35, 16)].map((p, i, a) => (i < a.length / 2 ? p : add(p, P(0, R * 0.22)))), true, 0.5)], fill: spec.sweatband });
    if (spec.cap) {
      const c = spec.cap;
      const dome = smooth([...arc(H.x - R * 0.05, H.y - R * 0.12, R * 1.07, R * 1.02, -12, -195, 18), P(H.x - R * 0.8, H.y - R * 0.12), P(H.x + R * 0.3, H.y - R * 0.38)], true, 0.6);
      const brim = c.back
        ? smooth([P(H.x - R * 0.75, H.y - R * 0.38), P(H.x - R * 1.6, H.y - R * 0.3), P(H.x - R * 1.62, H.y - R * 0.12), P(H.x - R * 0.85, H.y - R * 0.12)], true, 0.7)
        : smooth([P(H.x + R * 0.7, H.y - R * 0.5), P(H.x + R * 1.55, H.y - R * 0.42), P(H.x + R * 1.6, H.y - R * 0.28), P(H.x + R * 0.82, H.y - R * 0.26)], true, 0.7);
      push({ d: [brim], fill: c.brim || shadeOf(c.color, 0.8) });
      push({ d: [dome], fill: c.color, shade: shadeOf(c.color, 0.85), strokes: [{ d: `M${f(H.x - R * 0.08)} ${f(H.y - R * 1.12)} Q${f(H.x - R * 0.1)} ${f(H.y - R * 0.6)} ${f(H.x - R * 0.3)} ${f(H.y - R * 0.2)}`, w: ctx.O * 0.55 }] });
      push({ d: [circle(H.x - R * 0.08, H.y - R * 1.12, R * 0.08)], fill: c.brim || shadeOf(c.color, 0.8), o: ctx.O * 0.6 });
    }
    if (spec.headphones) {
      const hp = spec.headphones;
      const hr = hp.r || 1.12, hc = P(H.x - R * (hp.cx ?? 0.1), H.y - R * (hp.cy ?? 0.05));
      const outer = arc(hc.x, hc.y, R * (hr + 0.16), R * (hr + 0.14), 168, 318, 18);
      const inner = arc(hc.x, hc.y, R * hr, R * (hr - 0.02), 318, 168, 18);
      push({ d: [smooth([...outer, ...inner], true, 0.35)], fill: hp.band, shade: shadeOf(hp.band, 0.8) });
      push({ d: [smooth([P(ear.x - R * 0.22, ear.y - R * 0.3), P(ear.x + R * 0.2, ear.y - R * 0.32), P(ear.x + R * 0.26, ear.y + R * 0.3), P(ear.x - R * 0.2, ear.y + R * 0.32)], true, 0.9)], fill: hp.cup, shade: shadeOf(hp.cup, 0.85) });
      push({ d: [smooth([P(ear.x - R * 0.06, ear.y - R * 0.18), P(ear.x + R * 0.12, ear.y - R * 0.18), P(ear.x + R * 0.14, ear.y + R * 0.18), P(ear.x - R * 0.04, ear.y + R * 0.18)], true, 0.9)], fill: hp.band, o: ctx.O * 0.6 });
    }
  };

  // --- assemble in z order
  if (spec.avatar) {
    drawTorso();
    drawHead();
  } else {
    drawArm('far');
    drawLeg('far');
    drawLeg('near');
    drawTorso();
    drawHead();
    drawArm('near');
  }

  // render
  let body = '';
  for (const l of L) {
    body += layer(l, ctx);
    if (l.raw) body = body.slice(0, -4) + l.raw + '</g>';
  }
  if (ctx.bibText) {
    const b = ctx.bibText;
    body += `<text x="${f(b.x)}" y="${f(b.y + 12)}" transform="rotate(${f(b.rot)} ${f(b.x)} ${f(b.y)})" text-anchor="middle" font-family="Lilita One" font-size="40" fill="${INK}">${b.text}</text>`;
  }
  if (spec.avatar) {
    const c = P(H.x + R * 0.02, H.y + R * 0.62), r = R * 1.78;
    const id = `av${++uid}`;
    body = `<clipPath id="${id}"><path d="${circle(c.x, c.y, r)}"/></clipPath><path d="${circle(c.x, c.y, r)}" fill="${spec.avatar}"/><g clip-path="url(#${id})">${body}</g><path d="${circle(c.x, c.y, r)}" fill="none" stroke="${INK}" stroke-width="${f(ctx.O * 1.6)}"/>`;
  }
  return { body, H, R };
}

module.exports = { buildWalker, shadeOf, INK };
