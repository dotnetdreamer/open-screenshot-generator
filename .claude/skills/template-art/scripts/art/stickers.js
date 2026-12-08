// Comic stickers: outlined flat objects with a white die-cut border.
const G = require('./geo');
const { P, add, mul, rot, poly, smooth, arc, circle, ellipse, capsule, f } = G;
const { shadeOf, INK } = require('./walkers');

const O = 9; // outline width (sticker space ~ 400 units)

// layer: { d:[], fill, shade?, sx?, sy?, o?, outline?, strokes?:[{d,w,color}] }
let uid = 0;
function renderLayers(layers, { border = 22, borderColor = '#FFFFFF' } = {}) {
  let s = '';
  if (border > 0) {
    for (const L of layers) for (const d of L.d) s += `<path d="${d}" fill="${borderColor}" stroke="${borderColor}" stroke-width="${f(2 * ((L.o ?? O) + border))}" stroke-linejoin="round"/>`;
  }
  for (const L of layers) {
    const o = L.o ?? O;
    s += '<g>';
    if (L.outline !== false) for (const d of L.d) s += `<path d="${d}" fill="${INK}" stroke="${INK}" stroke-width="${f(2 * o)}" stroke-linejoin="round"/>`;
    if (L.shade) {
      const id = `s${++uid}`;
      s += `<clipPath id="${id}">${L.d.map((d) => `<path d="${d}"/>`).join('')}</clipPath><g clip-path="url(#${id})">`;
      for (const d of L.d) s += `<path d="${d}" fill="${L.shade}"/>`;
      for (const d of L.d) s += `<path d="${d}" fill="${L.fill}" transform="translate(${f(L.sx ?? 9)} ${f(L.sy ?? -8)})"/>`;
      if (L.shine) for (const d of L.shine) s += `<path d="${d}" fill="#FFFFFF" opacity="0.55"/>`;
      s += '</g>';
    } else if (L.fill) {
      for (const d of L.d) s += `<path d="${d}" fill="${L.fill}"/>`;
    }
    for (const st of L.strokes || []) s += `<path d="${st.d}" fill="none" stroke="${st.color || INK}" stroke-width="${f(st.w ?? o * 0.8)}" stroke-linecap="round" stroke-linejoin="round"${st.opacity != null ? ` opacity="${st.opacity}"` : ''}/>`;
    s += '</g>';
  }
  return s;
}

const line = (a, b) => `M${f(a[0])} ${f(a[1])} L${f(b[0])} ${f(b[1])}`;
const pts = (arr) => arr.map(([x, y]) => P(x, y));

// ---------------------------------------------------------------------------
const STICKERS = {};

STICKERS['sticker-comic-sneaker'] = () => {
  const s = 2.3;
  const S = (arr) => pts(arr.map(([x, y]) => [x * s, y * s]));
  const sole = smooth(S([[-46, 24], [-50, 44], [-34, 60], [40, 62], [112, 61], [140, 50], [146, 32], [132, 24], [40, 26]]), true, 0.9);
  const upper = smooth(S([[-44, 26], [-50, 2], [-40, -24], [-20, -36], [4, -38], [18, -28], [36, -12], [70, -2], [108, 4], [134, 14], [138, 28], [60, 30]]), true, 0.95);
  const toe = smooth(S([[96, 28], [100, 12], [118, 8], [134, 14], [139, 26]]), true, 0.9);
  const heel = smooth(S([[-46, 22], [-50, 0], [-40, -22], [-26, -26], [-24, 0], [-28, 24]]), true, 0.9);
  const collar = smooth(S([[-30, -30], [-14, -40], [8, -40], [20, -30], [6, -26], [-12, -28]]), true, 0.9);
  const tab = smooth(S([[-40, -22], [-48, -46], [-36, -52], [-30, -30]]), true, 0.8);
  const bolt = poly(S([[8, 8], [34, -6], [30, 6], [60, -4], [56, 10], [24, 20], [28, 8]]));
  const laces = [[22, -24, 34, -30], [34, -14, 48, -20], [48, -6, 62, -12]].map(([a, b, c, d]) => line([a * s, b * s], [c * s, d * s]));
  const stitch = `M${f(-30 * s)} ${f(18 * s)} Q${f(40 * s)} ${f(22 * s)} ${f(96 * s)} ${f(20 * s)}`;
  const tongue = smooth(S([[0, -34], [6, -54], [24, -58], [34, -46], [26, -24]]), true, 0.8);
  return [
    { d: [tab], fill: '#8B5CF6' },
    { d: [tongue], fill: '#FFFFFF', shade: '#DCE3EE' },
    { d: [sole], fill: '#FF8A3D', shade: '#E26A1F', strokes: [{ d: line([-36 * s, 46 * s], [124 * s, 45 * s]), w: 6 }] },
    { d: [upper], fill: '#FFFFFF', shade: '#DCE3EE', strokes: [...laces.map((d) => ({ d, w: 8 })), { d: stitch, w: 4, color: '#9AA5B8' }] },
    { d: [toe], fill: '#FFD84A', shade: '#F0B92B' },
    { d: [heel], fill: '#8B5CF6', shade: '#6D3FE0' },
    { d: [bolt], fill: '#8B5CF6', o: 7 },
    { d: [collar], fill: INK, outline: false },
  ];
};

STICKERS['sticker-comic-crown'] = () => {
  const base = smooth(pts([[40, 300], [360, 300], [366, 340], [356, 372], [44, 372], [34, 340]]), true, 0.5);
  const body = poly(pts([[46, 300], [30, 120], [120, 210], [200, 70], [280, 210], [370, 120], [354, 300]]));
  return [
    { d: [body], fill: '#FFC83D', shade: '#E9A11A', sx: 10, sy: -10 },
    { d: [circle(30, 112, 26), circle(200, 62, 30), circle(370, 112, 26)], fill: '#FF5A5F', shade: '#D93C44' },
    { d: [base], fill: '#FFB020', shade: '#E08A0B' },
    { d: [ellipse(200, 336, 30, 22)], fill: '#4FA3FF', shade: '#2F7FE0', o: 7 },
    { d: [ellipse(110, 336, 18, 15), ellipse(290, 336, 18, 15)], fill: '#55D69C', shade: '#35B57C', o: 7 },
    { d: [], outline: false, strokes: [{ d: 'M90 250 Q120 170 140 230', color: '#FFFFFF', w: 12, opacity: 0.8 }] },
  ];
};

STICKERS['sticker-comic-trophy'] = () => {
  const cup = smooth(pts([[80, 60], [320, 60], [312, 170], [270, 250], [200, 278], [130, 250], [88, 170]]), true, 0.55);
  const rim = smooth(pts([[66, 40], [334, 40], [340, 70], [60, 70]]), true, 0.4);
  const hL = smooth(pts([[96, 92], [40, 92], [30, 150], [70, 200], [120, 214], [118, 186], [78, 170], [66, 128], [94, 124]]), true, 0.7);
  const hR = smooth(pts([[304, 92], [360, 92], [370, 150], [330, 200], [280, 214], [282, 186], [322, 170], [334, 128], [306, 124]]), true, 0.7);
  const stem = poly(pts([[178, 270], [222, 270], [232, 320], [168, 320]]));
  const base = smooth(pts([[120, 320], [280, 320], [292, 380], [108, 380]]), true, 0.35);
  const plate = smooth(pts([[150, 336], [250, 336], [254, 364], [146, 364]]), true, 0.3);
  const star = poly(Array.from({ length: 10 }, (_, i) => { const a = G.rad(-90 + i * 36); const r = i % 2 ? 22 : 50; return P(200 + Math.cos(a) * r, 150 + Math.sin(a) * r); }));
  return [
    { d: [hL, hR], fill: '#FFC83D', shade: '#E9A11A' },
    { d: [cup], fill: '#FFC83D', shade: '#E9A11A', sx: 14, sy: -10, strokes: [{ d: 'M120 92 Q118 170 160 226', color: '#FFFFFF', w: 14, opacity: 0.75 }] },
    { d: [rim], fill: '#FFB020', shade: '#E08A0B' },
    { d: [star], fill: '#FFFFFF', o: 7 },
    { d: [stem], fill: '#E9A11A' },
    { d: [base], fill: '#8B5CF6', shade: '#6D3FE0' },
    { d: [plate], fill: '#FFD84A', o: 6 },
  ];
};

STICKERS['sticker-comic-medal'] = () => {
  const ribL = poly(pts([[120, 20], [190, 20], [230, 190], [170, 210]]));
  const ribR = poly(pts([[280, 20], [210, 20], [170, 190], [230, 210]]));
  const star = poly(Array.from({ length: 10 }, (_, i) => { const a = G.rad(-90 + i * 36); const r = i % 2 ? 30 : 66; return P(200 + Math.cos(a) * r, 290 + Math.sin(a) * r); }));
  return [
    { d: [ribL], fill: '#4FA3FF', shade: '#2F7FE0', strokes: [{ d: line([148, 24], [196, 200]), color: '#FFFFFF', w: 14 }] },
    { d: [ribR], fill: '#FF5A5F', shade: '#D93C44', strokes: [{ d: line([252, 24], [204, 200]), color: '#FFFFFF', w: 14 }] },
    { d: [circle(200, 290, 112)], fill: '#FFC83D', shade: '#E9A11A', sx: 12, sy: -10 },
    { d: [circle(200, 290, 84)], fill: '#FFD84A', shade: '#F0B92B', o: 7 },
    { d: [star], fill: '#FFB020', o: 7, strokes: [{ d: 'M150 250 Q160 225 185 214', color: '#FFFFFF', w: 12, opacity: 0.8 }] },
  ];
};

STICKERS['sticker-comic-stopwatch'] = () => {
  const ticks = Array.from({ length: 12 }, (_, i) => { const a = G.rad(i * 30); const r1 = i % 3 ? 104 : 96; return line([200 + Math.cos(a) * r1, 250 + Math.sin(a) * r1], [200 + Math.cos(a) * 116, 250 + Math.sin(a) * 116]); });
  return [
    { d: [smooth(pts([[176, 62], [224, 62], [230, 110], [170, 110]]), true, 0.4)], fill: '#FF8A3D', shade: '#E26A1F' },
    { d: [smooth(pts([[150, 30], [250, 30], [254, 66], [146, 66]]), true, 0.4)], fill: '#FF8A3D', shade: '#E26A1F' },
    { d: [capsule(P(300, 132), P(330, 104), 18, 18)], fill: '#FF8A3D', shade: '#E26A1F' },
    { d: [circle(200, 250, 156)], fill: '#FF8A3D', shade: '#E26A1F', sx: 12, sy: -10 },
    { d: [circle(200, 250, 128)], fill: '#FFFFFF', shade: '#E4EAF2', strokes: ticks.map((d) => ({ d, w: 8 })) },
    { d: [smooth(pts([[200, 250], [258, 150], [262, 158], [210, 258]]), true, 0.2)], fill: '#FF5A5F', o: 5 },
    { d: [circle(200, 250, 16)], fill: INK, o: 4 },
  ];
};

STICKERS['sticker-comic-bucket-hat'] = () => {
  const brim = smooth(pts([[20, 250], [80, 200], [320, 200], [380, 250], [350, 290], [200, 300], [50, 290]]), true, 0.7);
  const crown = smooth(pts([[90, 230], [100, 120], [150, 70], [250, 70], [300, 120], [310, 230], [200, 246]]), true, 0.7);
  const band = smooth(pts([[96, 196], [304, 196], [308, 236], [200, 250], [92, 236]]), true, 0.5);
  return [
    { d: [brim], fill: '#55D69C', shade: '#35B57C', strokes: [{ d: 'M62 262 Q200 290 338 262', w: 5, color: '#1E7F57' }] },
    { d: [crown], fill: '#55D69C', shade: '#35B57C', sx: 12, sy: -8, strokes: [{ d: 'M150 90 Q140 140 146 190', w: 5, color: '#1E7F57' }, { d: 'M250 90 Q262 140 256 190', w: 5, color: '#1E7F57' }] },
    { d: [band], fill: '#FFD84A', shade: '#F0B92B' },
    { d: [circle(200, 150, 26)], fill: '#FF8A3D', o: 6 },
  ];
};

STICKERS['sticker-comic-tee'] = () => {
  const tee = smooth(pts([[140, 40], [170, 60], [230, 60], [260, 40], [330, 70], [380, 150], [320, 190], [296, 162], [300, 360], [100, 360], [104, 162], [80, 190], [20, 150], [70, 70]]), true, 0.25);
  const collar = 'M160 54 Q200 104 240 54';
  const bolt = poly(pts([[214, 150], [160, 250], [204, 250], [184, 320], [248, 214], [206, 214], [226, 150]]));
  return [
    { d: [tee], fill: '#FFD84A', shade: '#F0B92B', sx: 12, sy: -8, strokes: [{ d: collar, w: 8 }, { d: 'M300 170 L320 186', w: 6 }, { d: 'M100 170 L80 186', w: 6 }] },
    { d: [bolt], fill: '#FF8A3D', shade: '#E26A1F', o: 7 },
  ];
};

STICKERS['sticker-comic-shades'] = () => {
  const lens = (cx) => smooth(pts([[cx - 92, 150], [cx + 88, 140], [cx + 80, 214], [cx + 20, 250], [cx - 60, 240], [cx - 90, 200]]), true, 0.7);
  const bridge = smooth(pts([[178, 158], [222, 158], [222, 182], [178, 182]]), true, 0.4);
  return [
    { d: [bridge], fill: '#FF6FA8' },
    { d: [lens(100), lens(300)], fill: '#FF6FA8', shade: '#E04F8B' },
    { d: [smooth(pts([[30, 166], [160, 160], [154, 210], [104, 234], [50, 224], [34, 196]]), true, 0.7), smooth(pts([[230, 160], [360, 154], [354, 206], [304, 230], [250, 222], [234, 194]]), true, 0.7)], fill: '#2B2440', o: 0, outline: false, strokes: [{ d: 'M60 196 L104 168', color: '#FFFFFF', w: 14, opacity: 0.85 }, { d: 'M84 214 L118 192', color: '#FFFFFF', w: 8, opacity: 0.6 }, { d: 'M262 192 L306 164', color: '#FFFFFF', w: 14, opacity: 0.85 }, { d: 'M286 210 L320 188', color: '#FFFFFF', w: 8, opacity: 0.6 }] },
  ];
};

STICKERS['sticker-comic-bottle'] = () => {
  const body = smooth(pts([[120, 120], [280, 120], [296, 170], [290, 420], [270, 460], [130, 460], [110, 420], [104, 170]]), true, 0.4);
  const cap = smooth(pts([[150, 50], [250, 50], [258, 120], [142, 120]]), true, 0.4);
  const spout = smooth(pts([[180, 14], [220, 14], [224, 52], [176, 52]]), true, 0.4);
  const label = smooth(pts([[106, 230], [294, 230], [292, 350], [108, 350]]), true, 0.2);
  return [
    { d: [spout], fill: '#FF8A3D' },
    { d: [cap], fill: '#20253A', shade: '#0E1120' },
    { d: [body], fill: '#4FA3FF', shade: '#2F7FE0', sx: 14, sy: -8, strokes: [{ d: 'M140 150 L136 210', color: '#FFFFFF', w: 14, opacity: 0.8 }, { d: 'M138 380 L136 430', color: '#FFFFFF', w: 14, opacity: 0.8 }] },
    { d: [label], fill: '#FFFFFF', shade: '#E4EAF2', strokes: [{ d: 'M150 290 Q200 250 250 290', color: '#FF8A3D', w: 14 }, { d: 'M150 320 Q200 280 250 320', color: '#55D69C', w: 10 }] },
  ];
};

STICKERS['sticker-comic-flame'] = () => {
  const outer = smooth(pts([[200, 20], [250, 120], [300, 90], [330, 200], [320, 320], [260, 400], [200, 420], [130, 400], [76, 320], [70, 210], [110, 140], [130, 190], [160, 110]]), true, 0.8);
  const inner = smooth(pts([[200, 170], [236, 240], [262, 230], [270, 300], [240, 370], [200, 384], [158, 368], [134, 310], [146, 250], [166, 274]]), true, 0.8);
  return [
    { d: [outer], fill: '#FF6A2B', shade: '#E2461A', sx: 10, sy: -10 },
    { d: [inner], fill: '#FFD84A', shade: '#F7B52C', o: 7 },
    { d: [smooth(pts([[200, 292], [222, 336], [214, 366], [186, 366], [178, 336]]), true, 0.8)], fill: '#FFF6D8', o: 6 },
  ];
};

STICKERS['sticker-comic-cap'] = () => {
  const dome = smooth(pts([[60, 250], [70, 150], [130, 80], [230, 70], [300, 110], [330, 190], [330, 250]]), true, 0.7);
  const brim = smooth(pts([[290, 236], [400, 222], [420, 250], [380, 272], [280, 270]]), true, 0.6);
  return [
    { d: [brim], fill: '#20253A', shade: '#0E1120' },
    { d: [dome], fill: '#FF5A5F', shade: '#D93C44', sx: 12, sy: -8, strokes: [{ d: 'M200 76 Q196 160 210 248', w: 6 }, { d: 'M120 100 Q120 170 140 248', w: 5, color: '#B92D35' }] },
    { d: [smooth(pts([[62, 222], [330, 222], [332, 256], [60, 256]]), true, 0.3)], fill: '#FFFFFF', o: 7 },
    { d: [circle(222, 70, 16)], fill: '#20253A', o: 6 },
    { d: [smooth(pts([[170, 140], [214, 124], [222, 164], [180, 180]]), true, 0.6)], fill: '#FFD84A', o: 6 },
  ];
};

// Tickrow's thumbs-up: the same white glove the student wears in student.js.
STICKERS['sticker-comic-thumbs-up'] = () => require('./student').gloveLayers(P(0, 0), -8, 1.6, O);

module.exports = { STICKERS, renderLayers };
