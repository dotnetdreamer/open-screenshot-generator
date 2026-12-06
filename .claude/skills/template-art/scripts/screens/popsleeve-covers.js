// Popsleeve's playlist covers, written once and drawn two ways: as HTML inside the demo
// screens (coverHTML) and as editable layers on the boards (templates/popsleeve.mjs).
// Every number is a fraction of the cover's side, so a cover can be drawn at any size.
//   bg      a colour or { color1, color2, angle } (CSS linear-gradient angle)
//   image   a full-bleed picture under everything (an album cover from the palette)
//   art     pictures on top: { src, x, y, w, rot }; y 'bottom' sits the picture on the cover's
//           bottom edge (a cut-out person)
//   title   { text, font, weight, style, size, lh, ls (em), color, x, y, w, align, behind }:
//           the box is as tall as its lines (lines x size x lh + 0.32 x size) and the words sit
//           in its middle, as they do in the editor; behind puts the title under the art
const fs = require('fs');
const path = require('path');
const { ROOT } = require('../paths');

const OBJ = (n) => `/elements/images/objects/object-${n}.png`;
const size = (src) => {
  const b = fs.readFileSync(path.join(ROOT, 'public', src.replace(/^\//, '')));
  return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
};
const artH = (a) => { const s = size(a.src); return (a.w * s.h) / s.w; };
const artY = (a) => (a.y === 'bottom' ? 1 - artH(a) : a.y);
const titleH = (t) => {
  const lines = t.text.split('\n').length;
  return lines * t.size * t.lh + 0.32 * t.size;
};

const COVERS = {
  'pool-day': {
    name: 'Pool Day',
    bg: { color1: '#33D6E8', color2: '#0A78C2', angle: 165 },
    art: [{ src: OBJ('pool-ring'), x: 0.1, y: 0.36, w: 0.8, rot: -6 }],
    title: { text: 'POOL\nDAY', font: 'Bungee', size: 0.16, lh: 0.95, color: '#FFFFFF', x: 0.08, y: 0.07, w: 0.86 },
  },
  'hot-hits': {
    name: 'Hot Hits',
    bg: { color1: '#FF2D55', color2: '#FF9F0A', angle: 150 },
    art: [{ src: OBJ('flame'), x: 0.5, y: 0.26, w: 0.44, rot: 8 }],
    title: { text: 'HOT\nHITS', font: 'Anton', size: 0.25, lh: 0.95, color: '#FFF4D6', x: 0.08, y: 0.05, w: 0.6 },
  },
  'fresh-cuts': {
    name: 'Fresh Cuts',
    bg: { color1: '#FFE45C', color2: '#FFC93C', angle: 180 },
    art: [{ src: OBJ('watermelon'), x: 0.1, y: 0.37, w: 0.8, rot: -4 }],
    title: { text: 'FRESH\nCUTS', font: 'Anton', size: 0.2, lh: 0.95, color: '#E8243F', x: 0.08, y: 0.05, w: 0.84 },
  },
  'sugar-rush': {
    name: 'Sugar Rush',
    bg: { color1: '#FF9BCB', color2: '#FF3D8E', angle: 180 },
    art: [{ src: OBJ('heart-lollipop'), x: 0.33, y: 0.37, w: 0.35, rot: 8 }],
    title: { text: 'SUGAR\nRUSH', font: 'Titan One', size: 0.15, lh: 0.95, color: '#FFFFFF', x: 0.06, y: 0.05, w: 0.88, align: 'center' },
  },
  'disco-nights': {
    name: 'Disco Nights',
    bg: { color1: '#2B0B7A', color2: '#8B1FD1', angle: 160 },
    art: [{ src: OBJ('disco-ball'), x: 0.36, y: 0.37, w: 0.55, rot: 0 }],
    title: { text: 'DISCO\nNIGHTS', font: 'Righteous', size: 0.15, lh: 0.95, color: '#FFE45C', x: 0.08, y: 0.06, w: 0.86 },
  },
  rewind: {
    name: 'Rewind',
    bg: { color1: '#1FB5A6', color2: '#0B6F80', angle: 170 },
    art: [{ src: OBJ('cassette'), x: 0.1, y: 0.36, w: 0.82, rot: -8 }],
    title: { text: 'REWIND', font: 'Alfa Slab One', size: 0.17, lh: 1, color: '#FFF4DF', x: 0.08, y: 0.07, w: 0.86 },
  },
  'deep-focus': {
    name: 'Deep Focus',
    bg: { color1: '#E3F8EA', color2: '#9FE0BF', angle: 180 },
    art: [{ src: OBJ('headphones'), x: 0.36, y: 0.3, w: 0.58, rot: 6 }],
    title: { text: 'Deep\nfocus', font: 'Instrument Serif', size: 0.22, lh: 0.88, color: '#0F3B26', x: 0.08, y: 0.05, w: 0.8 },
  },
  'leg-day': {
    name: 'Leg Day',
    bg: { color1: '#E1FF4D', color2: '#C6F21F', angle: 180 },
    art: [{ src: OBJ('kettlebell-black'), x: 0.46, y: 0.28, w: 0.47, rot: 8 }],
    title: { text: 'LEG\nDAY', font: 'Anton', size: 0.26, lh: 0.92, color: '#111114', x: 0.08, y: 0.05, w: 0.6 },
  },
  karaoke: {
    name: 'Karaoke Night',
    bg: { color1: '#FF2E63', color2: '#8A10D6', angle: 155 },
    art: [{ src: OBJ('microphone'), x: 0.47, y: 0.3, w: 0.46, rot: 4 }],
    title: { text: 'KARAOKE\nNIGHT', font: 'Luckiest Guy', size: 0.14, lh: 1.0, color: '#FFFFFF', x: 0.07, y: 0.07, w: 0.88 },
  },
  'brain-freeze': {
    name: 'Brain Freeze',
    bg: { color1: '#A6E1FF', color2: '#5EB8FF', angle: 180 },
    art: [{ src: OBJ('ice-cream'), x: 0.57, y: 0.16, w: 0.33, rot: 10 }],
    title: { text: 'BRAIN\nFREEZE', font: 'Titan One', size: 0.12, lh: 1.0, color: '#1D3FA8', x: 0.07, y: 0.58, w: 0.6 },
  },
  'night-drive': {
    name: 'Night Drive',
    image: '/elements/images/covers/cover-night-drive.png',
    title: { text: 'NIGHT\nDRIVE', font: 'Righteous', size: 0.15, lh: 0.95, color: '#FF7AD9', x: 0.08, y: 0.62, w: 0.86 },
  },
  'golden-hour': {
    name: 'Golden Hour',
    image: '/elements/images/covers/cover-golden-hour.png',
    title: { text: 'Golden\nhour', font: 'DM Serif Display', size: 0.17, lh: 0.92, color: '#FFFFFF', x: 0.08, y: 0.6, w: 0.86 },
  },
  'late-nights': {
    name: 'Late Nights',
    image: '/elements/images/covers/cover-moon-sleep.png',
    title: { text: 'Late\nnights', font: 'Instrument Serif', size: 0.19, lh: 0.88, color: '#FFF1C1', x: 0.08, y: 0.6, w: 0.86 },
  },
  'sunny-side': {
    name: 'Sunny Side',
    bg: { color1: '#FF9A3D', color2: '#FF5A3A', angle: 160 },
    art: [{ src: OBJ('sunglasses'), x: 0.1, y: 0.52, w: 0.82, rot: -6 }],
    title: { text: 'SUNNY\nSIDE', font: 'Luckiest Guy', size: 0.17, lh: 1.0, color: '#FFF3B0', x: 0.08, y: 0.07, w: 0.86 },
  },
  'beach-days': {
    name: 'Beach Days',
    bg: { color1: '#FFEFCB', color2: '#FFD48A', angle: 180 },
    art: [{ src: OBJ('beach-ball'), x: 0.38, y: 0.38, w: 0.54, rot: 0 }],
    title: { text: 'BEACH\nDAYS', font: 'Bungee', size: 0.15, lh: 0.95, color: '#FF4D4D', x: 0.08, y: 0.07, w: 0.86 },
  },
  heartbreak: {
    name: 'Heartbreak',
    bg: { color1: '#26262E', color2: '#0E0E12', angle: 180 },
    art: [{ src: OBJ('chrome-heart'), x: 0.36, y: 0.38, w: 0.55, rot: 10 }],
    title: { text: 'Heart\nbreak', font: 'Playfair Display', weight: 700, size: 0.17, lh: 0.95, color: '#FFFFFF', x: 0.08, y: 0.05, w: 0.86 },
  },
  'cloud-nine': {
    name: 'Cloud Nine',
    bg: { color1: '#8ECFFF', color2: '#E2F3FF', angle: 180 },
    art: [{ src: OBJ('cloud-puff'), x: 0.12, y: 0.42, w: 0.8, rot: 0 }],
    title: { text: 'Cloud\nnine', font: 'Pacifico', size: 0.15, lh: 1.15, color: '#2E5BFF', x: 0.08, y: 0.05, w: 0.86 },
  },
  // photo covers, for the hero's stack
  'road-trip': {
    name: 'Road Trip',
    bg: { color1: '#7CC6FF', color2: '#FFD9A8', angle: 180 },
    art: [{ src: '/elements/images/family/family-as296936711.png', x: 0.19, y: 'bottom', w: 0.62 }],
    title: { text: 'Road trip', font: 'DM Serif Display', size: 0.19, lh: 0.95, color: '#FFFFFF', x: 0.07, y: 0.04, w: 0.86, align: 'center' },
  },
  'party-people': {
    name: 'Party People',
    bg: { color1: '#FFC93C', color2: '#FF6A2F', angle: 170 },
    art: [
      { src: '/elements/images/stickers/sticker-confetti.png', x: 0.52, y: 0.03, w: 0.42, rot: 8 },
      { src: '/elements/images/group/group-as398965262.png', x: 0.0, y: 'bottom', w: 1.0 },
    ],
    title: { text: 'PARTY\nPEOPLE', font: 'Alfa Slab One', size: 0.13, lh: 1.0, color: '#FFFFFF', x: 0.07, y: 0.06, w: 0.86 },
  },
  'summer-crush': {
    name: 'Summer Crush',
    bg: { color1: '#3D7BFF', color2: '#2353D9', angle: 180 },
    art: [{ src: '/elements/images/portraits/portrait-as133944415.png', x: 0.48, y: 'bottom', w: 0.5 }],
    title: { text: 'SUMMER\nCRUSH', font: 'Anton', size: 0.22, lh: 0.92, color: '#FF9A1F', x: 0.06, y: 0.04, w: 0.9, behind: true },
  },
};

// Google Fonts used by the covers (all also in the editor's font list).
const FONT_LINK = '<link href="https://fonts.googleapis.com/css2?family=Anton&family=Bungee&family=Titan+One&family=Righteous&family=Alfa+Slab+One&family=Instrument+Serif&family=Luckiest+Guy&family=DM+Serif+Display&family=Playfair+Display:wght@700&family=Pacifico&display=block" rel="stylesheet">';

const css = (bg) => (typeof bg === 'string' ? bg : `linear-gradient(${bg.angle}deg, ${bg.color1}, ${bg.color2})`);

/** A cover as HTML, s px square; `img` turns a /public path into a URL. */
function coverHTML(id, s, img, o = {}) {
  const c = COVERS[id];
  if (!c) throw new Error('no cover ' + id);
  const r = o.radius ?? Math.round(s * 0.07);
  const t = c.title;
  const fs_ = t.size * s;
  const title = `<div style="position:absolute;left:${t.x * s}px;top:${t.y * s}px;width:${t.w * s}px;height:${titleH(t) * s}px;display:flex;flex-direction:column;justify-content:center;text-align:${t.align || 'left'};font-family:'${t.font}';font-weight:${t.weight || 400};font-style:${t.style || 'normal'};font-size:${fs_}px;line-height:${t.lh};letter-spacing:${t.ls || 0}em;color:${t.color};white-space:pre">${t.text}</div>`;
  const art = (c.art || []).map((a) => `<img src="${img(a.src)}" style="position:absolute;left:${a.x * s}px;top:${artY(a) * s}px;width:${a.w * s}px;transform:rotate(${a.rot || 0}deg)">`).join('');
  const image = c.image ? `<img src="${img(c.image)}" style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover">` : '';
  return `<div class="cover" style="position:relative;flex:none;width:${s}px;height:${s}px;border-radius:${r}px;overflow:hidden;background:${c.bg ? css(c.bg) : '#000'};${o.style || ''}">${image}${t.behind ? title + art : art + title}</div>`;
}

module.exports = { COVERS, FONT_LINK, coverHTML, artH, artY, titleH, size };
