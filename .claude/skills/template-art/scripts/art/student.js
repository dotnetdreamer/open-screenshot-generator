// Tickrow's student: a front-facing cartoon bust in the outlined walker style.
// Two moods share one body: worried (fists under the chin, eyes on the phone) and
// happy (a big white cartoon glove giving a thumbs up). gloveLayers() also feeds the
// thumbs-up sticker in stickers.js, so the glove looks the same everywhere.
const G = require('./geo');
const { P, add, sub, mul, norm, rot, poly, smooth, circle, ellipse, capsule, f } = G;
const { INK } = require('./walkers');

const O = 10; // outline width in bust space (the bust is about 1100 units tall)
const LIGHT = { x: 8, y: -7 };
let uid = 0;

const C = {
  skin: '#F7B98A', skinShade: '#E3956A', skinLine: '#D27852',
  hair: '#F2622E', hairShade: '#C8441B', hairLight: '#FF9A5E',
  frame: '#24307A', brow: '#B83A1A', blush: '#FF7A59', freckle: '#D9663D',
  hood: '#E679E9', hoodShade: '#B455D6',
  tee: '#FFD23F', teeShade: '#EDB21C', stripe: '#FFFFFF',
  strap: '#E8433A', strapShade: '#B92E27', buckle: '#2B2D42',
  mouth: '#6B1631', tongue: '#FF7A93',
  glove: '#FFFFFF', gloveShade: '#D3DAE6',
};

// One layer: { d: [paths], fill, shade?, o?, outline?, inner?, strokes? }. inner parts are
// drawn clipped to the layer's own shape: stripes on a cuff, teeth inside a mouth.
// A plain string is raw SVG and goes in as it is.
function layer(L) {
  if (typeof L === 'string') return L;
  const o = L.o ?? O;
  const ds = L.d.filter(Boolean);
  let s = '<g>';
  if (L.outline !== false) for (const d of ds) s += `<path d="${d}" fill="${INK}" stroke="${INK}" stroke-width="${f(2 * o)}" stroke-linejoin="round" stroke-linecap="round"/>`;
  if (L.shade || L.inner) {
    const id = `stu${++uid}`;
    s += `<clipPath id="${id}">${ds.map((d) => `<path d="${d}"/>`).join('')}</clipPath><g clip-path="url(#${id})">`;
    if (L.shade) {
      for (const d of ds) s += `<path d="${d}" fill="${L.shade}"/>`;
      for (const d of ds) s += `<path d="${d}" fill="${L.fill}" transform="translate(${f(L.sx ?? LIGHT.x)} ${f(L.sy ?? LIGHT.y)})"/>`;
    } else for (const d of ds) s += `<path d="${d}" fill="${L.fill}"/>`;
    for (const p of L.inner || []) {
      s += p.stroke
        ? `<path d="${p.d}" fill="none" stroke="${p.stroke}" stroke-width="${f(p.w)}" stroke-linecap="round" stroke-linejoin="round"/>`
        : `<path d="${p.d}" fill="${p.fill}"${p.opacity != null ? ` opacity="${p.opacity}"` : ''}/>`;
    }
    s += '</g>';
  } else if (L.fill) for (const d of ds) s += `<path d="${d}" fill="${L.fill}"/>`;
  for (const st of L.strokes || []) s += `<path d="${st.d}" fill="none" stroke="${st.color || INK}" stroke-width="${f(st.w ?? o)}" stroke-linecap="round" stroke-linejoin="round"${st.opacity != null ? ` opacity="${st.opacity}"` : ''}/>`;
  return s + '</g>';
}

const S = (arr) => arr.map(([x, y]) => P(x, y));
const line = (a, b) => `M${f(a.x)} ${f(a.y)} L${f(b.x)} ${f(b.y)}`;
// A coloured line with an ink edge on both sides, the way the rims and cords are drawn.
const inked = (d, w, color, o = O) =>
  `<path d="${d}" fill="none" stroke="${INK}" stroke-width="${f(w + 2 * o)}" stroke-linecap="round" stroke-linejoin="round"/>` +
  `<path d="${d}" fill="none" stroke="${color}" stroke-width="${f(w)}" stroke-linecap="round" stroke-linejoin="round"/>`;

// The white cartoon glove giving a thumbs up. Local space: the fist's middle is at 0,0,
// the thumb points up, the striped cuff hangs below (its bottom edge at y = 184).
function gloveLayers(at = P(0, 0), deg = 0, k = 1, o = O) {
  const T = (arr) => arr.map(([x, y]) => add(rot(P(x * k, y * k), deg), at));
  const T1 = (x, y) => T([[x, y]])[0];
  const cuff = smooth(T([[-100, 100], [0, 94], [94, 100], [106, 140], [96, 180], [0, 188], [-98, 180], [-112, 140]]), true, 0.8);
  const thumb = smooth(T([[-72, -30], [-70, -104], [-58, -150], [-32, -172], [-6, -166], [6, -140], [4, -86], [-2, -30]]), true, 0.9);
  const fist = smooth(T([[-94, -50], [-52, -70], [20, -68], [82, -54], [104, -10], [102, 50], [84, 100], [20, 116], [-56, 110], [-98, 80], [-112, 20]]), true, 0.9);
  const fingers = [-38, -2, 34, 70].map((y, i) => capsule(T1(-14 + i * 8, y), T1(88 - i * 5, y), 19.5 * k, 19.5 * k));
  const stripes = [124, 152].map((y) => ({ d: [capsule(T1(-98, y), T1(94, y), 5.5 * k, 5.5 * k)], fill: C.stripe, outline: false }));
  return [
    { d: [cuff], fill: C.tee, o },
    ...stripes,
    { d: [thumb], fill: C.glove, shade: C.gloveShade, o, strokes: [{ d: `M${f(T1(-60, -40).x)} ${f(T1(-60, -40).y)} Q${f(T1(-34, -30).x)} ${f(T1(-34, -30).y)} ${f(T1(-10, -44).x)} ${f(T1(-10, -44).y)}`, w: o * 0.7 }] },
    { d: [fist], fill: C.glove, shade: C.gloveShade, o, strokes: [{ d: `M${f(T1(-80, 62).x)} ${f(T1(-80, 62).y)} Q${f(T1(-60, 84).x)} ${f(T1(-60, 84).y)} ${f(T1(-28, 90).x)} ${f(T1(-28, 90).y)}`, w: o * 0.6 }] },
    ...fingers.map((d) => ({ d: [d], fill: C.glove, shade: C.gloveShade, o: o * 0.85 })),
  ];
}

// A fist seen from the front, knuckles up. Local up is -y; sx mirrors it for the other hand.
function fistLayers(at, deg, sx) {
  const T = (arr) => arr.map(([x, y]) => add(rot(P(x * sx, y), deg), at));
  const T1 = (x, y) => T([[x, y]])[0];
  const body = smooth(T([[-58, -32], [-30, -54], [8, -60], [44, -48], [62, -14], [60, 22], [44, 50], [2, 60], [-42, 52], [-62, 22]]), true, 0.9);
  const knuckles = [-28, -2, 24].map((x) => ({ d: line(T1(x, -54), T1(x + 2, -26)), w: 6 }));
  const thumb = { d: `M${f(T1(-44, 8).x)} ${f(T1(-44, 8).y)} Q${f(T1(-8, 30).x)} ${f(T1(-8, 30).y)} ${f(T1(34, 12).x)} ${f(T1(34, 12).y)}`, w: 6 };
  return [{ d: [body], fill: C.skin, shade: C.skinShade, strokes: [...knuckles, thumb] }];
}

// A sleeve from an elbow below the cut up to the wrist, ending in a striped cuff.
function sleeveLayers(elbow, wrist, cuff = true) {
  const u = norm(sub(wrist, elbow));
  const n = P(-u.y, u.x);
  const out = [{ d: [capsule(elbow, sub(wrist, mul(u, 12)), 94, 70)], fill: C.hood, shade: C.hoodShade }];
  if (cuff) {
    const band = (t) => ({ d: line(add(add(wrist, mul(u, t)), mul(n, -120)), add(add(wrist, mul(u, t)), mul(n, 120))), stroke: C.stripe, w: 11 });
    out.push({ d: [capsule(sub(wrist, mul(u, 40)), add(wrist, mul(u, 14)), 72, 70)], fill: C.tee, inner: [band(-24), band(-2)] });
  }
  return out;
}

function bust(mood) {
  const L = [];
  const push = (x) => L.push(x);
  const happy = mood === 'happy';

  // body: hoodie, backpack straps, the hood round the neck, the striped tee, cords
  push({ d: [smooth(S([[-95, 262], [-250, 286], [-372, 350], [-442, 452], [-472, 600], [-482, 760], [-484, 940], [484, 940], [482, 760], [472, 600], [442, 452], [372, 350], [250, 286], [95, 262]]), true, 0.9)], fill: C.hood, shade: C.hoodShade, sx: 14, sy: -10 });
  for (const sx of [-1, 1]) {
    const X = (x) => x * sx;
    push({ d: [smooth(S([[X(-272), 258], [X(-306), 420], [X(-330), 620], [X(-340), 900], [X(-262), 900], [X(-254), 620], [X(-230), 420], [X(-196), 258]]), true, 0.6)], fill: C.strap, shade: C.strapShade });
    push({ d: [smooth(S([[X(-336), 548], [X(-238), 540], [X(-236), 584], [X(-334), 592]]), true, 0.3)], fill: C.buckle, o: 8, inner: [{ d: smooth(S([[X(-316), 560], [X(-256), 556], [X(-255), 572], [X(-315), 576]]), true, 0.3), fill: '#5A5E78' }] });
  }
  push({ d: [smooth(S([[-246, 250], [-170, 212], [0, 202], [170, 212], [246, 250], [226, 372], [112, 456], [0, 476], [-112, 456], [-226, 372]]), true, 0.85)], fill: C.hood, shade: C.hoodShade });
  push({ d: [smooth(S([[-64, 150], [64, 150], [68, 300], [-68, 300]]), true, 0.35)], fill: C.skin, shade: C.skinShade, sx: 12, sy: -14 });
  const stripes = [304, 338, 372, 406].map((y) => ({ d: `M-160 ${y} L160 ${y}`, stroke: C.stripe, w: 12 }));
  push({ d: [smooth(S([[-88, 284], [-60, 294], [0, 326], [60, 294], [88, 284], [100, 352], [58, 410], [0, 428], [-58, 410], [-100, 352]]), true, 0.8)], fill: C.tee, shade: C.teeShade, inner: [...stripes, { d: 'M-64 296 Q0 344 64 296', stroke: C.teeShade, w: 14 }] });
  for (const sx of [-1, 1]) {
    L.push(inked(`M${42 * sx} 420 Q${50 * sx} 490 ${54 * sx} 548`, 11, '#FFFFFF', 7));
    push({ d: [capsule(P(54 * sx, 548), P(56 * sx, 588), 10, 9)], fill: '#FFFFFF', o: 7 });
  }

  // head: ears, face, glasses, hair
  for (const sx of [-1, 1]) {
    push({ d: [ellipse(212 * sx, 24, 38, 52)], fill: C.skin, shade: C.skinShade, strokes: [{ d: `M${206 * sx} 2 Q${232 * sx} 24 ${208 * sx} 52`, color: C.skinLine, w: 9 }] });
  }
  push({ d: [smooth(S([[0, -236], [122, -216], [192, -150], [214, -40], [206, 60], [176, 150], [110, 216], [0, 242], [-110, 216], [-176, 150], [-206, 60], [-214, -40], [-192, -150], [-122, -216]]), true, 1)], fill: C.skin, shade: C.skinShade, sx: 10, sy: -8 });

  const EX = 88, EY = -14, RR = 70;
  // cheeks: blush, then freckles on top
  for (const sx of [-1, 1]) {
    L.push(`<path d="${ellipse(140 * sx, 86, happy ? 44 : 38, happy ? 25 : 21)}" fill="${C.blush}" opacity="0.55"/>`);
    for (const [x, y] of [[118, 72], [138, 92], [158, 74], [148, 104]]) L.push(`<path d="${circle(x * sx, y, 4.5)}" fill="${C.freckle}"/>`);
  }
  // eyes: worried pupils glance right, at the phone; happy eyes are closed arcs
  for (const sx of [-1, 1]) {
    const cx = EX * sx;
    if (happy) {
      L.push(`<path d="M${f(cx - 28)} ${EY + 10} Q${f(cx)} ${EY - 26} ${f(cx + 28)} ${EY + 10}" fill="none" stroke="${INK}" stroke-width="13" stroke-linecap="round"/>`);
    } else {
      L.push(`<path d="${ellipse(cx + 14, EY + 4, 18, 25)}" fill="${INK}"/><path d="${circle(cx + 20, EY - 6, 6.5)}" fill="#FFFFFF"/>`);
    }
  }
  // glasses: faint lenses with a glint, navy rims, bridge and arms
  for (const sx of [-1, 1]) {
    const cx = EX * sx;
    L.push(`<path d="${circle(cx, EY, RR)}" fill="#FFFFFF" opacity="0.22"/>`);
    L.push(`<path d="M${f(cx + 18)} ${EY - 46} L${f(cx + 40)} ${EY - 24}" stroke="#FFFFFF" stroke-width="10" stroke-linecap="round" opacity="0.85"/>`);
    L.push(inked(circle(cx, EY, RR), 17, C.frame, 8));
    L.push(inked(`M${f((EX + RR) * sx)} ${EY - 10} L${f(206 * sx)} ${EY - 4}`, 13, C.frame, 7));
  }
  L.push(inked(`M${-(EX - RR) + 2} ${EY - 10} Q0 ${EY - 30} ${EX - RR - 2} ${EY - 10}`, 13, C.frame, 7));

  // brows: worried ones lift at the middle, happy ones arch up
  for (const sx of [-1, 1]) {
    const d = happy
      ? `M${f(-140 * sx)} ${-116} Q${f(-96 * sx)} ${-150} ${f(-50 * sx)} ${-126}`
      : `M${f(-142 * sx)} ${-104} L${f(-52 * sx)} ${-134}`;
    L.push(inked(d, 18, C.brow, 7));
  }
  // nose
  L.push(`<path d="M-8 34 Q-24 62 0 68" fill="none" stroke="${INK}" stroke-width="8" stroke-linecap="round"/>`);
  // mouth: a clenched-teeth grimace, or a wide open grin
  if (happy) {
    push({ d: [smooth(S([[-84, 112], [0, 104], [84, 112], [72, 150], [38, 186], [0, 198], [-38, 186], [-72, 150]]), true, 0.8)], fill: C.mouth, o: 8, inner: [{ d: poly(S([[-120, 96], [120, 96], [120, 130], [-120, 130]])), fill: '#FFFFFF' }, { d: ellipse(0, 200, 50, 30), fill: C.tongue }] });
  } else {
    const teeth = [{ d: 'M-90 144 L90 144', stroke: INK, w: 6 }, ...[-34, 0, 34].map((x) => ({ d: `M${x} 100 L${x} 190`, stroke: INK, w: 5 }))];
    push({ d: [smooth(S([[-72, 128], [-36, 114], [36, 114], [72, 128], [66, 160], [32, 174], [-32, 174], [-66, 160]]), true, 0.8)], fill: '#FFFFFF', o: 8, inner: teeth });
  }

  // hair: a swept fringe of soft tufts, a sweep line and a shine
  push({ d: [smooth(S([[-214, -36], [-198, -128], [-152, -162], [-104, -150], [-76, -176], [-30, -152], [4, -180], [54, -156], [86, -184], [142, -162], [192, -124], [214, -36], [234, -124], [222, -214], [150, -272], [40, -300], [-82, -294], [-182, -246], [-232, -150], [-234, -60]]), true, 0.6)], fill: C.hair, shade: C.hairShade, sx: 10, sy: -9,
    strokes: [{ d: 'M-176 -232 Q-60 -206 112 -176', color: C.hairShade, w: 10 }, { d: 'M-118 -262 Q-30 -290 66 -280', color: C.hairLight, w: 18 }, { d: 'M96 -270 L132 -258', color: C.hairLight, w: 18 }] });

  // arms
  if (happy) {
    const wrist = P(384, 446), deg = -6, k = 1.4;
    sleeveLayers(P(404, 900), wrist, false).forEach(push);
    gloveLayers(sub(wrist, rot(P(0, 184 * k), deg)), deg, k).forEach(push);
  } else {
    for (const sx of [-1, 1]) {
      const elbow = P(330 * sx, 860), wrist = P(136 * sx, 338);
      sleeveLayers(elbow, wrist).forEach(push);
      const u = norm(sub(wrist, elbow));
      const deg = (Math.atan2(u.x, -u.y) * 180) / Math.PI;
      fistLayers(add(wrist, mul(u, 74)), deg, sx).forEach(push);
    }
  }

  const cut = `cut${++uid}`;
  return `<defs><clipPath id="${cut}"><rect x="-1200" y="-1200" width="2400" height="1990"/></clipPath></defs><g clip-path="url(#${cut})">${L.map(layer).join('')}</g>`;
}

const STUDENT = {
  'cartoon-student-worried': { build: () => bust('worried'), height: 1500, maxSide: 1400 },
  'cartoon-student-thumbs-up': { build: () => bust('happy'), height: 1500, maxSide: 1400 },
};

module.exports = { STUDENT, gloveLayers, layer };
