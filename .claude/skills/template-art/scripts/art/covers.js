// Album covers: 600 x 600 square artworks drawn in code, no photos.
const G = require('./geo');
const { P, smooth, poly, circle, ellipse, f } = G;
const S = (pts, t = 1, closed = true) => smooth(pts.map(([x, y]) => P(x, y)), closed, t);
let uid = 0;
const id = (p) => `${p}${++uid}`;
const lin = (stops, x2 = 0, y2 = 1) => { const i = id('g'); return [i, `<linearGradient id="${i}" x1="0" y1="0" x2="${x2}" y2="${y2}">${stops.map(([o, c]) => `<stop offset="${o}" stop-color="${c}"/>`).join('')}</linearGradient>`]; };
const rad = (stops, cx = 0.5, cy = 0.5, r = 0.5) => { const i = id('r'); return [i, `<radialGradient id="${i}" cx="${cx}" cy="${cy}" r="${r}">${stops.map(([o, c]) => `<stop offset="${o}" stop-color="${c}"/>`).join('')}</radialGradient>`]; };
const frame = (defs, body) => `<defs><clipPath id="sq"><rect width="600" height="600"/></clipPath>${defs}</defs><g clip-path="url(#sq)">${body}</g>`;

// A palm: curved trunk + fronds.
function palm(x, y, h, lean, color) {
  const top = P(x + lean, y - h);
  const trunk = S([[x - 9, y], [x - 6 + lean * 0.4, y - h * 0.5], [top.x - 4, top.y], [top.x + 5, top.y], [x + 6 + lean * 0.45, y - h * 0.5], [x + 10, y]], 0.7);
  let fr = '';
  const angles = [-170, -140, -110, -70, -40, -10, 15];
  for (const a of angles) {
    const r = h * 0.42;
    const rd = (a * Math.PI) / 180;
    const tip = P(top.x + Math.cos(rd) * r, top.y + Math.sin(rd) * r * 0.75 + r * 0.25);
    const mid = P(top.x + Math.cos(rd) * r * 0.55, top.y + Math.sin(rd) * r * 0.55 - 14);
    const nx = -Math.sin(rd) * 16, ny = Math.cos(rd) * 16;
    fr += `M${f(top.x)} ${f(top.y)} Q${f(mid.x + nx)} ${f(mid.y + ny)} ${f(tip.x)} ${f(tip.y)} Q${f(mid.x - nx)} ${f(mid.y - ny)} ${f(top.x)} ${f(top.y)} Z `;
  }
  return `<path d="${trunk}" fill="${color}"/><path d="${fr}" fill="${color}"/>`;
}

const COVERS = {
  'cover-golden-hour': () => {
    const [sky, skyD] = lin([[0, '#FFC48C'], [0.45, '#FF7E8B'], [1, '#6C4AB6']]);
    const [sun, sunD] = lin([[0, '#FFE9A6'], [1, '#FF8C69']]);
    let stripes = '';
    for (let i = 0; i < 5; i++) stripes += `<rect x="120" y="${318 + i * 26}" width="360" height="${6 + i * 3}" fill="#FF7E8B"/>`;
    let sea = '';
    for (let i = 0; i < 7; i++) sea += `<rect x="${60 + (i % 3) * 40}" y="${452 + i * 20}" width="${480 - (i % 3) * 80}" height="4" rx="2" fill="#FFD7B8" opacity="${0.55 - i * 0.05}"/>`;
    return frame(skyD + sunD, `<rect width="600" height="600" fill="url(#${sky})"/><circle cx="300" cy="320" r="150" fill="url(#${sun})"/>${stripes}<rect y="440" width="600" height="160" fill="#4B2E83"/>${sea}${palm(92, 470, 300, 36, '#2A1747')}${palm(520, 480, 250, -30, '#2A1747')}${palm(470, 480, 190, 20, '#2A1747')}`);
  },
  'cover-leaf-focus': () => {
    const [bg, bgD] = lin([[0, '#E3F6E6'], [1, '#B4E3C0']], 1, 1);
    const leaf = (cx, cy, rx, ry, rot, fill, vein) => `<g transform="rotate(${rot} ${cx} ${cy})"><path d="${ellipse(cx, cy, rx, ry)}" fill="${fill}"/><path d="M${cx} ${cy - ry * 0.95} L${cx} ${cy + ry * 0.95}" stroke="${vein}" stroke-width="5" stroke-linecap="round"/>${[-0.6, -0.3, 0, 0.3, 0.6].map((t) => `<path d="M${cx} ${cy + ry * t} L${cx - rx * 0.8} ${cy + ry * t - ry * 0.18} M${cx} ${cy + ry * t} L${cx + rx * 0.8} ${cy + ry * t - ry * 0.18}" stroke="${vein}" stroke-width="3" stroke-linecap="round" opacity="0.8"/>`).join('')}</g>`;
    return frame(bgD, `<rect width="600" height="600" fill="url(#${bg})"/>${leaf(120, 120, 120, 200, -40, '#5FBF7F', '#3F9B63')}${leaf(470, 160, 110, 190, 35, '#3F9B63', '#2E7D4F')}${leaf(300, 420, 150, 240, 10, '#2E7D4F', '#1F5E3A')}${leaf(80, 480, 100, 170, -70, '#74CC90', '#4FAE70')}${leaf(530, 470, 90, 160, 60, '#5FBF7F', '#3F9B63')}<circle cx="300" cy="300" r="70" fill="#FFF7D6" opacity="0.9"/>`);
  },
  'cover-moon-sleep': () => {
    const [bg, bgD] = lin([[0, '#1B1F4B'], [1, '#463377']]);
    const [glow, glowD] = rad([[0, 'rgba(255,241,193,0.45)'], [1, 'rgba(255,241,193,0)']]);
    let stars = '';
    const pts = [[80, 90, 9], [170, 200, 6], [520, 120, 8], [460, 250, 5], [110, 330, 6], [540, 380, 7], [250, 80, 5], [380, 60, 6]];
    for (const [x, y, r] of pts) stars += `<path d="M${x} ${y - r * 2} C${x + r * 0.3} ${y - r * 0.3} ${x + r * 0.3} ${y - r * 0.3} ${x + r * 2} ${y} C${x + r * 0.3} ${y + r * 0.3} ${x + r * 0.3} ${y + r * 0.3} ${x} ${y + r * 2} C${x - r * 0.3} ${y + r * 0.3} ${x - r * 0.3} ${y + r * 0.3} ${x - r * 2} ${y} C${x - r * 0.3} ${y - r * 0.3} ${x - r * 0.3} ${y - r * 0.3} ${x} ${y - r * 2} Z" fill="#FFF1C1"/>`;
    const cloud = (x, y, s, c) => `<path d="M${x} ${y} a${40 * s} ${40 * s} 0 0 1 ${70 * s} ${-28 * s} a${55 * s} ${55 * s} 0 0 1 ${100 * s} ${-6 * s} a${40 * s} ${40 * s} 0 0 1 ${60 * s} ${34 * s} Z" fill="${c}"/>`;
    return frame(bgD + glowD, `<rect width="600" height="600" fill="url(#${bg})"/><circle cx="330" cy="260" r="230" fill="url(#${glow})"/><path d="M370 140 A130 130 0 1 0 420 380 A105 105 0 1 1 370 140 Z" fill="#FFF1C1"/>${stars}<rect y="470" width="600" height="130" fill="#3A2C66"/>${cloud(-20, 500, 1.6, '#5B4B8A')}${cloud(250, 530, 1.9, '#4F4080')}${cloud(120, 600, 2.2, '#40336F')}`);
  },
  'cover-ocean': () => {
    const band = (y, amp, ph, c) => { let d = `M0 ${y}`; for (let x = 0; x <= 600; x += 20) d += ` L${x} ${f(y + amp * Math.sin(x / 70 + ph))}`; return `<path d="${d} L600 600 L0 600 Z" fill="${c}"/>`; };
    return frame('', `<rect width="600" height="600" fill="#CDEBFF"/><circle cx="440" cy="140" r="70" fill="#FFF4D2"/>${band(250, 18, 0, '#8ED0F5')}${band(320, 22, 1.4, '#55B3EA')}${band(390, 24, 2.6, '#2E8FD6')}${band(460, 26, 0.8, '#1C6CB5')}${band(530, 22, 2.2, '#0F4C8A')}`);
  },
  'cover-night-drive': () => {
    const [bg, bgD] = lin([[0, '#1A0B2E'], [0.6, '#3B1259'], [1, '#14081F']]);
    const [sun, sunD] = lin([[0, '#FFE36B'], [1, '#FF3D7F']]);
    let stripes = '';
    for (let i = 0; i < 6; i++) stripes += `<rect x="150" y="${250 + i * 20}" width="300" height="${4 + i * 2.5}" fill="#3B1259"/>`;
    let grid = '';
    for (let i = 0; i <= 12; i++) grid += `<path d="M300 370 L${-300 + i * 100} 600" stroke="#FF3D9A" stroke-width="3" opacity="0.8"/>`;
    for (let i = 0; i < 7; i++) { const y = 370 + Math.pow(i / 6, 1.8) * 230; grid += `<path d="M0 ${f(y)} L600 ${f(y)}" stroke="#FF3D9A" stroke-width="3" opacity="0.8"/>`; }
    return frame(bgD + sunD, `<rect width="600" height="600" fill="url(#${bg})"/><circle cx="300" cy="260" r="150" fill="url(#${sun})"/>${stripes}<path d="M0 370 L70 300 L130 340 L210 260 L290 350 L360 290 L430 340 L520 270 L600 330 L600 372 L0 372 Z" fill="#2A0E45"/><rect y="370" width="600" height="230" fill="#160822"/>${grid}`);
  },
  'cover-pastel-peaks': () => {
    return frame('', `<rect width="600" height="600" fill="#FDE3D5"/><circle cx="410" cy="190" r="70" fill="#FFB49A"/><path d="M-20 360 L120 220 L220 320 L340 180 L470 330 L620 230 L620 600 L-20 600 Z" fill="#F4AFA6"/><path d="M-20 430 L90 330 L210 420 L330 300 L460 420 L620 330 L620 600 L-20 600 Z" fill="#DA7F95"/><path d="M-20 500 L120 410 L260 490 L400 400 L520 480 L620 430 L620 600 L-20 600 Z" fill="#9C5C8C"/><path d="M-20 560 L160 490 L320 560 L470 500 L620 550 L620 600 L-20 600 Z" fill="#5B3B6B"/>`);
  },
  'cover-dream-blobs': () => {
    const fid = id('b');
    return frame(`<filter id="${fid}" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="55"/></filter>`, `<rect width="600" height="600" fill="#E9E2FF"/><g filter="url(#${fid})"><circle cx="160" cy="180" r="190" fill="#B9A6FF"/><circle cx="460" cy="220" r="170" fill="#FFB8D9"/><circle cx="330" cy="470" r="200" fill="#9AD0FF"/><circle cx="90" cy="520" r="120" fill="#C7F0E1"/></g>`);
  },
  'cover-bauhaus': () => frame('', `<rect width="600" height="600" fill="#F2B33D"/><path d="M0 600 L0 300 A300 300 0 0 1 300 600 Z" fill="#1F6F78"/><circle cx="420" cy="180" r="110" fill="#1D1D1F"/><rect x="330" y="330" width="210" height="210" fill="#F6EBD9"/><path d="M330 540 A105 105 0 0 1 540 540 Z" fill="#E4572E"/><rect x="60" y="70" width="190" height="34" fill="#F6EBD9"/><rect x="60" y="126" width="120" height="34" fill="#E4572E"/>`),
  'cover-vinyl': () => {
    let grooves = '';
    for (let r = 90; r < 250; r += 14) grooves += `<circle cx="330" cy="300" r="${r}" fill="none" stroke="#2C2C30" stroke-width="2"/>`;
    return frame('', `<rect width="600" height="600" fill="#F3E9DA"/><rect x="0" y="40" width="300" height="520" rx="10" fill="#E4572E"/><rect x="24" y="64" width="252" height="472" rx="6" fill="none" stroke="#F3E9DA" stroke-width="3" opacity="0.6"/><circle cx="330" cy="300" r="260" fill="#151517"/>${grooves}<path d="M180 150 A200 200 0 0 1 300 104" fill="none" stroke="#FFFFFF" stroke-width="10" opacity="0.18" stroke-linecap="round"/><circle cx="330" cy="300" r="78" fill="#FFB23F"/><circle cx="330" cy="300" r="10" fill="#151517"/>`);
  },
  'cover-pulse': () => {
    const [bg, bgD] = lin([[0, '#FF4F7B'], [1, '#FF9A3D']], 1, 1);
    let stripes = '';
    for (let i = -6; i < 12; i++) stripes += `<path d="M${i * 70} 600 L${i * 70 + 600} 0" stroke="#FFFFFF" stroke-width="18" opacity="0.12"/>`;
    return frame(bgD, `<rect width="600" height="600" fill="url(#${bg})"/>${stripes}<path d="M330 70 L170 340 L290 340 L250 530 L440 250 L320 250 L370 70 Z" fill="#FFF3D6"/><path d="M330 70 L170 340 L290 340 L250 530 L440 250 L320 250 L370 70 Z" fill="none" stroke="#3A0F1E" stroke-width="10" stroke-linejoin="round"/>`);
  },
};

const LABELS = {
  'cover-golden-hour': 'Golden hour', 'cover-leaf-focus': 'Leaves', 'cover-moon-sleep': 'Moon and stars', 'cover-ocean': 'Ocean waves',
  'cover-night-drive': 'Night drive', 'cover-pastel-peaks': 'Pastel peaks', 'cover-dream-blobs': 'Dreamy blur', 'cover-bauhaus': 'Shapes',
  'cover-vinyl': 'Vinyl record', 'cover-pulse': 'Lightning',
};

module.exports = { COVERS, LABELS };
