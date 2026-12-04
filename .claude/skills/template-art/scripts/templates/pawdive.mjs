// Pawdive Focus Reef: 6 boards. node pawdive.mjs
import { text, rect, circle, vec, art, device, board, group, phoneH, spin, pngSize, writeTemplate } from './lib.mjs';

const INK = '#14122B', YELLOW = '#FFD23F', WHITE = '#FFFFFF', PINK = '#FF5FA8';
const CLEAR = 'rgba(255,255,255,0)'; // outline-only rings (fillOpacity 0 counts as unset in the renderer)
const BG = { color1: '#2F2C92', color2: '#15124A', angle: 180 };
const SH = (a = 0.45, y = 30, b = 60) => ({ x: 0, y, blur: b, color: `rgba(6,4,30,${a})` });
const HARD = { x: 0, y: 14, blur: 0, color: '#0B0928' };
const screen = (n) => `/data/projects/pawdive-screen-${n}.png`;
const reef = (n) => `/elements/images/reef/${n}.png`;

// A reef piece standing on yb (its bottom edge), w wide.
const piece = (id, name, file, x, w, yb, g, o = {}) => {
  const s = pngSize(reef(file).slice(1));
  const h = (w * s.h) / s.w;
  return art({ id, name, src: reef(file), x, y: yb - h, w, rot: o.rot || 0, opacity: o.opacity, blur: o.blur, group: g });
};
// Light from the surface and a few rising bubbles, all editable shapes.
const water = (p, bubbles) => {
  const g = group(p + '_water', 'Light and bubbles');
  return [
    rect({ id: p + '_ray_1', name: 'Light ray', x: 140, y: -200, w: 140, h: 1900, fill: WHITE, opacity: 0.06, blur: 30, rot: 16, group: g }),
    rect({ id: p + '_ray_2', name: 'Light ray', x: 560, y: -260, w: 200, h: 2000, fill: WHITE, opacity: 0.05, blur: 30, rot: 4, group: g }),
    rect({ id: p + '_ray_3', name: 'Light ray', x: 960, y: -200, w: 140, h: 1800, fill: WHITE, opacity: 0.06, blur: 30, rot: -14, group: g }),
    ...bubbles.map(([x, y, s], i) => circle({ id: `${p}_bubble_${i}`, name: 'Bubble', x, y, w: s, h: s, fill: 'rgba(255,255,255,0.08)', stroke: WHITE, sw: Math.max(4, Math.round(s / 14)), opacity: 0.7, group: g })),
  ];
};
// The seabed: back corals, a wavy dark sand line, then rocks and small things in front.
const SEABED = 'M0 70 Q120 20 260 48 T540 40 T820 34 T1080 46 T1206 40 L1206 220 L0 220 Z';
const bed = (p, back, front) => {
  const g = group(p + '_bed', 'Reef');
  return [
    ...back.map(([file, name, x, w, yb, o], i) => piece(`${p}_reef_${i}`, name, file, x, w, yb, g, o)),
    vec({ id: p + '_sand', name: 'Seabed', path: SEABED, viewBox: '0 0 1206 220', x: 0, y: 2440, w: 1206, h: 220, fill: '#1C1858', stroke: INK, sw: 6, group: g }),
    ...front.map(([file, name, x, w, yb, o], i) => piece(`${p}_front_${i}`, name, file, x, w, yb, g, o)),
  ];
};
// Ranchers headline: white then yellow, with an ink outline and a hard drop, tipped a little.
const headline = (p, l1, l2, o = {}) => {
  const g = group(p + '_head', 'Headline');
  const size = o.size || 180, y = o.y ?? 120;
  const st = { font: 'Ranchers', weight: 400, size, lh: 1.0, align: 'center', x: 30, w: 1146, outline: { color: INK, width: 12 }, shadow: HARD, group: g };
  const els = [
    text({ id: p + '_title', name: 'Title', content: l1, y, color: WHITE, ...st }),
    text({ id: p + '_title_2', name: 'Title, second colour', content: l2, y: y + Math.round(size * 1.02), color: YELLOW, ...st }),
  ];
  if (o.sub) els.push(text({ id: p + '_sub', name: o.subSample ? 'Subtitle (sample)' : 'Subtitle', content: o.sub, x: 60, y: y + Math.round(size * 2.2), w: 1086, size: 56, font: 'Fredoka', weight: 600, color: '#E9E7FF', align: 'center', lh: 1.15, group: g }));
  return spin(els, 603, y + size, o.rot ?? -3);
};
const phone = (id, n, x, y, w, g, rot = 0) => device({ id, name: 'Phone', x, y, w, h: phoneH(w), src: screen(n), frameColor: INK, rot, shadow: SH(0.5, 40, 90), group: g });
const pearl = (id, x, y, s, g) => [
  circle({ id: id + '_glow', name: 'Pearl glow', x: x - s * 0.35, y: y - s * 0.35, w: s * 1.7, h: s * 1.7, fill: '#FFF6C8', blur: 40, opacity: 0.55, group: g }),
  art({ id, name: 'Pearl', src: reef('reef-pearl'), x, y, w: s, group: g }),
];

// =========================================================== board 1: hooked on your phone?
const g1h = group('pd1_hook', 'Phone on a hook'), g1c = group('pd1_cat', 'Cat'), g1n = group('pd1_notes', 'Pings'), g1t = group('pd1_foot', 'Bottom line');
const ping = (id, x, y, label, w, rot) => {
  const g = group(id, 'Ping'), h = 104;
  return spin([
    rect({ id: id + '_bg', name: 'Bubble', x, y, w, h, radius: 52, fill: WHITE, stroke: INK, sw: 6, shadow: { x: 0, y: 8, blur: 0, color: '#0B0928' }, group: g }),
    text({ id: id + '_text', name: 'Ping (sample)', content: label, x, y: y + 22, w, size: 48, font: 'Fredoka', weight: 600, color: INK, align: 'center', lh: 1.0, group: g }),
  ], x + w / 2, y + h / 2, rot);
};
const b1 = board({
  id: 'pawdive_1', name: 'Hooked on your phone', bg: '#24216F', gradient: BG,
  elements: [
    ...water('pd1', [[110, 1160, 60], [160, 1090, 34], [140, 1030, 22], [1030, 1960, 50], [990, 1900, 28]]),
    art({ id: 'pd1_hook', name: 'Phone on a hook', src: reef('reef-hook-phone'), x: 690, y: -40, w: 430, group: g1h }),
    ...headline('pd1', 'HOOKED ON', 'YOUR PHONE?'),
    circle({ id: 'pd1_badge', name: 'Badge', x: 980, y: 860, w: 150, h: 150, fill: '#FF4F5E', stroke: INK, sw: 7, shadow: { x: 0, y: 8, blur: 0, color: '#0B0928' }, group: g1h }),
    text({ id: 'pd1_badge_text', name: 'Count (sample)', content: '99+', x: 980, y: 900, w: 150, size: 60, font: 'Ranchers', weight: 400, color: WHITE, align: 'center', lh: 1.0, group: g1h }),
    ...ping('pd1_ping_1', 70, 820, 'new reel!', 330, -8),
    ...ping('pd1_ping_2', 300, 1010, 'ping!', 220, 6),
    ...ping('pd1_ping_3', 40, 1220, '2 more mins', 390, -4),
    ...bed('pd1', [['reef-seaweed', 'Seaweed', 930, 250, 2520], ['reef-coral-pink', 'Coral', 1010, 260, 2470], ['reef-sea-fan', 'Sea fan', -60, 330, 2480]], [['reef-anemone', 'Anemone', 880, 330, 2660], ['reef-starfish', 'Starfish', 60, 150, 2640, { rot: -16 }]]),
    piece('pd1_rocks', 'Rocks', 'reef-rocks', 40, 760, 2400, g1c),
    piece('pd1_cat', 'Cat diver', 'pawdive-cat-sit', 120, 560, 2290, g1c),
    text({ id: 'pd1_foot', name: 'Bottom line', content: 'TURN SCREEN TIME\nINTO REEF TIME', x: 40, y: 2380, w: 1126, size: 96, font: 'Ranchers', weight: 400, color: WHITE, align: 'center', lh: 1.05, outline: { color: INK, width: 10 }, shadow: { x: 0, y: 10, blur: 0, color: '#0B0928' }, group: g1t }),
  ],
});

// =========================================================== board 2: apps? not today.
const g2p = group('pd2_phone', 'Phone'), g2c = group('pd2_cat', 'Cat');
const appBubble = (id, cx, cy, r, color, icon, rot) => {
  const g = group(id, 'App in a bubble'), t = Math.round(r * 1.08);
  return [
    circle({ id: id + '_bubble', name: 'Bubble', x: cx - r, y: cy - r, w: 2 * r, h: 2 * r, fill: 'rgba(255,255,255,0.12)', stroke: WHITE, sw: 7, opacity: 0.95, group: g }),
    rect({ id: id + '_tile', name: 'App tile', x: cx - t / 2, y: cy - t / 2, w: t, h: t, radius: Math.round(t * 0.28), fill: color, stroke: INK, sw: 6, rot, group: g }),
    vec({ id: id + '_icon', name: 'App icon', lib: icon, x: cx - t * 0.3, y: cy - t * 0.3, w: t * 0.6, h: t * 0.6, fill: WHITE, rot, group: g }),
    vec({ id: id + '_shine', name: 'Bubble shine', path: 'M10 60 Q14 20 52 10', viewBox: '0 0 100 100', strokeOnly: true, baseStroke: 9, x: cx - r * 0.86, y: cy - r * 0.86, w: r, h: r, fill: WHITE, stroke: WHITE, sw: 9, opacity: 0.85, group: g }),
  ];
};
const b2 = board({
  id: 'pawdive_2', name: 'Apps? Not today', bg: '#24216F', gradient: BG,
  elements: [
    ...water('pd2', [[80, 1500, 40], [1100, 1180, 30], [1060, 1250, 18]]),
    ...headline('pd2', 'APPS?', 'NOT TODAY.', { sub: 'Seal the hatch and lock in' }),
    ...bed('pd2', [['reef-coral-orange', 'Coral', -40, 300, 2500], ['reef-tube-coral', 'Tube coral', 930, 260, 2480]], [['reef-brain-coral', 'Brain coral', 820, 380, 2660], ['reef-rocks', 'Rocks', -120, 560, 2650]]),
    phone('pd2_phone', 'timer', 150, 860, 740, g2p),
    ...appBubble('pd2_app_1', 150, 900, 105, PINK, 'icon-heart', -10),
    ...appBubble('pd2_app_2', 1060, 980, 92, '#21D3C4', 'icon-play', 8),
    ...appBubble('pd2_app_3', 120, 1400, 84, '#8E5CFF', 'icon-chat', 6),
    ...appBubble('pd2_app_4', 1090, 1560, 100, '#FF8A2B', 'icon-camera', -8),
    piece('pd2_cat', 'Cat diver', 'pawdive-cat-wave', 850, 400, 2600, g2c),
  ],
});

// =========================================================== board 3: focus. earn pearls
const g3p = group('pd3_phone', 'Phone'), g3l = group('pd3_log', 'Dive log'), g3o = group('pd3_pearls', 'Pearls and fish');
const LOG = { x: 600, y: 1640, w: 560 };
const logH = (LOG.w * pngSize(reef('reef-logbook').slice(1)).h) / pngSize(reef('reef-logbook').slice(1)).w;
const logEls = spin([
  art({ id: 'pd3_log', name: 'Logbook', src: reef('reef-logbook'), x: LOG.x, y: LOG.y, w: LOG.w, group: g3l }),
  text({ id: 'pd3_log_title', name: 'Log title', content: 'DIVE LOG', x: LOG.x + 120, y: LOG.y + 86, w: 400, size: 70, font: 'Ranchers', weight: 400, color: INK, lh: 1.0, group: g3l }),
  text({ id: 'pd3_log_text', name: 'Log entries (sample)', content: 'Spotted a puffer fish\n25 min, phone shut\nPearls today: 12', x: LOG.x + 100, y: LOG.y + 196, w: 440, size: 48, font: 'Caveat', weight: 700, color: '#2A3A8C', lh: 1.5, group: g3l }),
], LOG.x + LOG.w / 2, LOG.y + logH / 2, 7);
const b3 = board({
  id: 'pawdive_3', name: 'Focus. Earn pearls', bg: '#24216F', gradient: BG,
  elements: [
    ...water('pd3', [[1090, 900, 44], [1120, 840, 24], [70, 1700, 36]]),
    ...headline('pd3', 'FOCUS.', 'EARN PEARLS'),
    ...bed('pd3', [['reef-sea-fan', 'Sea fan', 900, 330, 2500], ['reef-seaweed', 'Seaweed', -30, 260, 2520]], [['reef-anemone', 'Anemone', -60, 340, 2660]]),
    phone('pd3_phone', 'dive', 80, 820, 720, g3p, -4),
    ...pearl('pd3_pearl_1', 880, 820, 130, g3o),
    ...pearl('pd3_pearl_2', 1010, 1130, 96, g3o),
    ...pearl('pd3_pearl_3', 860, 1360, 74, g3o),
    art({ id: 'pd3_fish', name: 'Fish', src: reef('reef-fish-orange'), x: 860, y: 1500, w: 280, rot: -6, group: g3o }),
    ...logEls,
  ],
});

// =========================================================== board 4: pearls in, fish out
const g4p = group('pd4_phone', 'Phone'), g4c = group('pd4_clam', 'Clam and fish');
const b4 = board({
  id: 'pawdive_4', name: 'Pearls in, fish out', bg: '#24216F', gradient: BG,
  elements: [
    ...water('pd4', [[90, 980, 40], [1090, 1200, 34], [1060, 1140, 20]]),
    ...headline('pd4', 'PEARLS IN,', 'FISH OUT!', { sub: 'Open mystery clams with what you earn' }),
    ...bed('pd4', [['reef-coral-pink', 'Coral', -40, 300, 2480], ['reef-tube-coral', 'Tube coral', 950, 240, 2470]], [['reef-rocks', 'Rocks', 640, 620, 2660]]),
    phone('pd4_phone', 'shop', 223, 860, 760, g4p),
    circle({ id: 'pd4_glow', name: 'Glow', x: -200, y: 1900, w: 760, h: 620, fill: '#FFE97A', blur: 120, opacity: 0.4, group: g4c }),
    piece('pd4_clam', 'Clam', 'reef-clam', -70, 560, 2620, g4c),
    art({ id: 'pd4_fish', name: 'Fish', src: reef('reef-fish-puffer'), x: 40, y: 1880, w: 300, rot: -8, group: g4c }),
    art({ id: 'pd4_fish_2', name: 'Fish', src: reef('reef-fish-angel'), x: 960, y: 1700, w: 200, rot: 8, group: g4c }),
    ...pearl('pd4_pearl_1', 820, 2280, 110, g4c),
  ],
});

// =========================================================== board 5: a reef in your pocket
const g5p = group('pd5_phone', 'Phone'), g5f = group('pd5_fish', 'Fish swimming out');
const b5 = board({
  id: 'pawdive_5', name: 'A reef in your pocket', bg: '#24216F', gradient: BG,
  elements: [
    ...water('pd5', [[1080, 760, 46], [1110, 700, 24], [60, 2040, 40]]),
    ...headline('pd5', 'A REEF IN', 'YOUR POCKET', { sub: 'Every fish you hatch lives here' }),
    ...bed('pd5', [['reef-seaweed', 'Seaweed', 960, 240, 2500], ['reef-sea-fan', 'Sea fan', -70, 320, 2480]], [['reef-brain-coral', 'Brain coral', 820, 360, 2660], ['reef-starfish', 'Starfish', 140, 150, 2650, { rot: 12 }]]),
    phone('pd5_phone', 'aquarium', 223, 860, 760, g5p),
    art({ id: 'pd5_octopus', name: 'Octopus', src: reef('reef-octopus'), x: 830, y: 1960, w: 400, rot: 6, group: g5f }),
    art({ id: 'pd5_fish_1', name: 'Fish', src: reef('reef-fish-violet'), x: -40, y: 1180, w: 330, rot: -10, group: g5f }),
    art({ id: 'pd5_jelly', name: 'Jellyfish', src: reef('reef-jellyfish'), x: 1000, y: 1040, w: 190, rot: 8, group: g5f }),
    art({ id: 'pd5_fish_2', name: 'Fish', src: reef('reef-fish-orange'), x: 20, y: 2000, w: 300, rot: 4, group: g5f }),
  ],
});

// =========================================================== board 6: streaks that go deep
const g6p = group('pd6_phone', 'Phone'), g6c = group('pd6_cat', 'Cat and chest');
const b6 = board({
  id: 'pawdive_6', name: 'Streaks that go deep', bg: '#24216F', gradient: BG,
  elements: [
    ...water('pd6', [[1100, 900, 40], [80, 980, 30], [110, 930, 18]]),
    ...headline('pd6', 'STREAKS THAT', 'GO DEEP', { sub: 'See how far you dive each week' }),
    ...bed('pd6', [['reef-coral-orange', 'Coral', 960, 260, 2480], ['reef-anemone', 'Anemone', 780, 300, 2500]], [['reef-rocks', 'Rocks', 560, 620, 2660]]),
    phone('pd6_phone', 'stats', 420, 860, 720, g6p, 4),
    art({ id: 'pd6_angler', name: 'Angler fish', src: reef('reef-fish-angler'), x: 20, y: 840, w: 330, rot: -8, group: g6c }),
    piece('pd6_cat', 'Cat diver', 'pawdive-cat-cheer', 0, 440, 2380, g6c),
    piece('pd6_chest', 'Treasure chest', 'reef-chest', 10, 470, 2620, g6c),
  ],
});

writeTemplate('pawdive-focus', {
  id: 'template_pawdive_focus',
  name: 'Pawdive Focus Reef',
  description: 'App Store & Play Store screenshots for a focus timer, screen time, app blocker, study or productivity app with a game twist. A hand drawn comic sea: Ranchers headlines in white and yellow with an ink outline, a navy ocean with light rays and bubbles, and outlined cartoon art: a cat in a brass diving helmet (sitting, swimming, waving, cheering), fish, a jellyfish, an octopus, corals, seaweed, rocks, pearls, a clam, a treasure chest, a dive log and a phone hanging on a fishing hook. Six boards: hooked on your phone, a porthole focus timer with apps floating away in bubbles, a dive with pearls and a log, a shop of mystery clams, an aquarium with fish swimming out and weekly dive stats. The cat and all the sea art are in the Images palette (Under the sea); headlines, pings, app bubbles, the badge, light rays, bubbles and the seabed are editable shapes and text. Counts, pings and log entries are samples, marked in the layer names, and the screens in the phones are pictures: swap them for your own.',
  previewImage: '/data/projects/previews/pawdive-focus.jpg',
  timestamp: '2026-12-04T00:00:00.000Z',
  projectData: [b1, b2, b3, b4, b5, b6],
});
