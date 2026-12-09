// Tanzy Tan Coach: 6 boards. node tanzy.mjs
import { text, rect, circle, vec, art, device, board, group, phoneH, writeTemplate } from './lib.mjs';

const ORANGE = '#FF6A13', DEEP = '#E8550A', CREAM = '#FFF3E3', INK = '#2B140A', YELLOW = '#FFE14D';
const BG = { color1: '#FF5A12', color2: '#FFA04A', angle: 180 };
const WARM = (a = 0.28, y = 30, b = 70) => ({ x: 0, y, blur: b, color: `rgba(150,50,0,${a})` });
const TITLE_SHADOW = { x: 0, y: 10, blur: 26, color: 'rgba(150,45,0,0.35)' };
const screen = (n) => `/data/projects/tanzy-screen-${n}.png`;
const mascot = (n) => `/elements/images/mascots/mascot-apricot-${n}.png`;
const obj = (n) => `/elements/images/objects/object-${n}.png`;

const H1 = (o) => text({ font: 'Fredoka', weight: 700, size: 186, lh: 1.0, color: '#FFFFFF', align: 'center', x: 40, y: 140, w: 1126, shadow: TITLE_SHADOW, ...o });
const sub = (o) => text({ font: 'Plus Jakarta Sans', weight: 600, size: 52, lh: 1.3, color: 'rgba(255,255,255,0.94)', align: 'center', x: 60, y: 590, w: 1086, ...o });
const glow = (id, x, y, s, fill, g, opacity) => circle({ id, name: 'Glow', x, y, w: s, h: s, fill, blur: 150, opacity, group: g });
const backdrop = (p) => {
  const g = group(p + '_bg', 'Background');
  return [glow(p + '_glow_1', -420, 760, 1000, '#FFD84D', g, 0.5), glow(p + '_glow_2', 560, 1800, 1000, '#FF8FA3', g, 0.38)];
};
const sparkle = (id, x, y, s, g, rot = 0, fill = '#FFFFFF') => vec({ id, name: 'Sparkle', lib: 'star-sparkle4', x, y, w: s, h: s, fill, rot, group: g });
const phone = (id, n, x, y, w, g, rot = 0) => device({ id, name: 'Phone', x, y, w, h: phoneH(w), src: screen(n), frameColor: '#FF7A2E', rot, shadow: WARM(0.32, 40, 90), group: g });

// cream pill with orange words; tw is the measured text width at size
const pill = (id, x, y, label, tw, rot = 0, o = {}) => {
  const g = group(id, 'Chip');
  const size = o.size || 56, h = Math.round(size * 1.95), w = tw + 2 * Math.round(size * 0.86);
  return [
    rect({ id: id + '_bg', name: 'Chip', x, y, w, h, radius: h / 2, fill: o.fill || CREAM, rot, shadow: WARM(0.22, 14, 34), group: g }),
    text({ id: id + '_text', name: o.sample ? 'Chip text (sample)' : 'Chip text', content: label, x, y: y + Math.round((h - size) / 2) - 2, w, h: Math.round(size * 1.3), size, font: 'Fredoka', weight: 600, color: o.color || DEEP, align: 'center', lh: 1.0, rot, group: g }),
  ];
};
// a speech bubble: rounded box plus a tail; tail is 'bl', 'br' (bottom left/right) or 'none'
const TAIL = { bl: 'M0 0 H100 Q55 30 6 100 Q22 50 0 0 Z', br: 'M0 0 H100 Q78 50 94 100 Q45 30 0 0 Z' };
const bubble = (id, x, y, w, h, o) => {
  const g = group(id, o.name || 'Bubble');
  const fill = o.fill || '#FFFFFF';
  const tx = o.tail === 'bl' ? x + 70 : x + w - 190;
  return [
    o.tail && o.tail !== 'none' ? vec({ id: id + '_tail', name: 'Bubble tail', path: TAIL[o.tail], viewBox: '0 0 100 100', x: tx, y: y + h - 30, w: 120, h: 110, fill, rot: o.rot || 0, group: g }) : null,
    rect({ id: id + '_bg', name: 'Bubble', x, y, w, h, radius: o.radius || 64, fill, rot: o.rot || 0, shadow: WARM(0.26, 24, 60), group: g }),
    text({ id: id + '_text', name: o.textName || 'Message (sample)', content: o.content, x: x + 40, y: y + (o.ty ?? 40), w: w - 80, size: o.size || 66, font: o.font || 'Fredoka', weight: o.weight || 600, color: o.color || INK, lh: o.lh || 1.08, align: o.align || 'center', rot: o.rot || 0, group: g }),
  ];
};

// =========================================================== board 1: hero
const g1h = group('tz1_head', 'Headline'), g1s = group('tz1_sun', 'Sun'), g1p = group('tz1_stage', 'Mascot on stage'), g1c = group('tz1_card', 'Message card'), g1d = group('tz1_sparkles', 'Sparkles');
const b1 = board({
  id: 'tanzy_1', name: 'Glow smart, not burnt', bg: ORANGE, gradient: BG,
  elements: [
    ...backdrop('tz1'),
    vec({ id: 'tz1_rays', name: 'Sun rays', lib: 'decor-sunburst', x: -547, y: 290, w: 2300, h: 2300, fill: '#FFFFFF', opacity: 0.1, group: g1s }),
    circle({ id: 'tz1_sun_glow', name: 'Sun glow', x: 143, y: 980, w: 920, h: 920, fill: '#FFE066', blur: 90, opacity: 0.6, group: g1s }),
    circle({ id: 'tz1_sun', name: 'Sun', x: 223, y: 1060, w: 760, h: 760, fill: '#FFD54A', gradient: { color1: '#FFEE94', color2: '#FFB23C', angle: 180 }, group: g1s }),
    H1({ id: 'tz1_title', name: 'Title', content: 'Glow smart,\nnot burnt', group: g1h }),
    sub({ id: 'tz1_sub', name: 'Subtitle', content: 'Your AI sun buddy for a safe,\neven tan', group: g1h }),
    circle({ id: 'tz1_stage_shadow', name: 'Stage shadow', x: 203, y: 2060, w: 800, h: 150, fill: 'rgba(150,50,0,0.38)', blur: 30, group: g1p }),
    circle({ id: 'tz1_stage_base', name: 'Stage base', x: 253, y: 1985, w: 700, h: 170, fill: '#FFAE72', group: g1p }),
    rect({ id: 'tz1_stage_side', name: 'Stage side', x: 253, y: 1905, w: 700, h: 165, radius: 0, fill: '#FFC896', gradient: { color1: '#FFE3C6', color2: '#FFAE72', angle: 180 }, group: g1p }),
    circle({ id: 'tz1_stage_top', name: 'Stage top', x: 253, y: 1820, w: 700, h: 170, fill: CREAM, gradient: { color1: '#FFFCF6', color2: '#FFE2C2', angle: 180 }, group: g1p }),
    circle({ id: 'tz1_mascot_shadow', name: 'Mascot shadow', x: 393, y: 1878, w: 420, h: 64, fill: 'rgba(190,80,10,0.35)', blur: 14, group: g1p }),
    art({ id: 'tz1_mascot', name: 'Mascot', src: mascot('shades'), x: 253, y: 1177, w: 700, group: g1p }),
    ...pill('tz1_chip_1', 36, 1130, 'UV 7 now', 240, -8, { sample: true }),
    ...pill('tz1_chip_2', 816, 1380, 'SPF timer', 247, 7),
    ...pill('tz1_chip_3', 44, 1620, 'Even glow', 256, 5),
    sparkle('tz1_spark_1', 1010, 1110, 90, g1d, 12),
    sparkle('tz1_spark_2', 150, 1460, 60, g1d, -10),
    sparkle('tz1_spark_3', 1040, 1690, 70, g1d, 0, YELLOW),
    rect({ id: 'tz1_card_bg', name: 'Card', x: 60, y: 2200, w: 1086, h: 290, radius: 64, fill: '#FFFFFF', shadow: WARM(0.26, 24, 60), group: g1c }),
    art({ id: 'tz1_card_avatar', name: 'Mascot', src: mascot('wink'), x: 96, y: 2240, w: 200, group: g1c }),
    text({ id: 'tz1_card_name', name: 'Name', content: 'Tanzy', x: 330, y: 2244, w: 780, size: 44, font: 'Fredoka', weight: 600, color: DEEP, lh: 1.0, group: g1c }),
    text({ id: 'tz1_card_text', name: 'Message (sample)', content: "Hey sunshine! I'll plan\nyour glow, the safe way.", x: 330, y: 2306, w: 780, size: 52, font: 'Plus Jakarta Sans', weight: 700, color: INK, lh: 1.25, group: g1c }),
  ],
});

// =========================================================== board 2: skin check
const g2h = group('tz2_head', 'Headline'), g2p = group('tz2_phone', 'Phone'), g2o = group('tz2_extras', 'Mascot and ball');
const b2 = board({
  id: 'tanzy_2', name: 'Meet your skin type', bg: ORANGE, gradient: BG,
  elements: [
    ...backdrop('tz2'),
    H1({ id: 'tz2_title', name: 'Title', content: 'Meet your\nskin type', group: g2h }),
    sub({ id: 'tz2_sub', name: 'Subtitle', content: 'One selfie, and Tanzy knows\nhow your skin handles sun', group: g2h }),
    phone('tz2_phone', 'scan', 233, 800, 740, g2p, 4),
    art({ id: 'tz2_ball', name: 'Beach ball', src: obj('beach-ball'), x: 930, y: 730, w: 270, rot: 12, shadow: WARM(0.25, 20, 40), group: g2o }),
    ...pill('tz2_chip_1', 20, 1070, 'Skin type III', 285, -8, { fill: YELLOW, color: INK, sample: true }),
    ...pill('tz2_chip_2', 690, 1470, 'Burns sometimes', 398, 6, { size: 52, sample: true }),
    ...pill('tz2_chip_3', 30, 1880, 'SPF 30+ daily', 340, -5, { sample: true }),
    art({ id: 'tz2_mascot', name: 'Mascot', src: mascot('happy'), x: 790, y: 1990, w: 420, shadow: WARM(0.28, 26, 40), group: g2o }),
    sparkle('tz2_spark_1', 80, 820, 80, g2o, -8),
    sparkle('tz2_spark_2', 1080, 1300, 60, g2o, 10, YELLOW),
  ],
});

// =========================================================== board 3: ask
const g3h = group('tz3_head', 'Headline'), g3p = group('tz3_phone', 'Phone'), g3c = group('tz3_chat', 'Chat bubbles'), g3m = group('tz3_mascot', 'Mascot');
const b3 = board({
  id: 'tanzy_3', name: 'Ask your sun buddy', bg: ORANGE, gradient: BG,
  elements: [
    ...backdrop('tz3'),
    H1({ id: 'tz3_title', name: 'Title', content: 'Ask your\nsun buddy', group: g3h }),
    sub({ id: 'tz3_sub', name: 'Subtitle', content: 'Sunscreen, timing, aftercare:\nanswers in plain words', group: g3h }),
    phone('tz3_phone', 'chat', 203, 800, 800, g3p),
    ...bubble('tz3_q', 330, 1170, 820, 260, { name: 'Question bubble', tail: 'br', content: 'Do I need SPF on\na cloudy day?', textName: 'Question (sample)', color: DEEP, size: 72, ty: 46, rot: -3 }),
    ...bubble('tz3_a', 56, 1560, 900, 250, { name: 'Answer bubble', tail: 'bl', fill: CREAM, content: 'Yes! UV gets through clouds,\nso SPF still counts.', textName: 'Answer (sample)', font: 'Plus Jakarta Sans', weight: 700, size: 50, lh: 1.3, ty: 56, rot: 2 }),
    art({ id: 'tz3_mascot', name: 'Mascot', src: mascot('look-up'), x: -10, y: 1930, w: 480, shadow: WARM(0.28, 26, 40), group: g3m }),
    sparkle('tz3_spark_1', 1060, 960, 80, g3m, 10),
    sparkle('tz3_spark_2', 470, 1930, 60, g3m, -10, YELLOW),
  ],
});

// =========================================================== board 4: routine
const g4b = group('tz4_banner', 'Banner'), g4p = group('tz4_phone', 'Phone'), g4f = group('tz4_foot', 'Headline panel');
const b4 = board({
  id: 'tanzy_4', name: 'Burn-free sun days', bg: ORANGE, gradient: BG,
  elements: [
    ...backdrop('tz4'),
    rect({ id: 'tz4_banner_bg', name: 'Banner', x: 90, y: 150, w: 920, h: 180, radius: 90, fill: '#FFFFFF', rot: -2, shadow: WARM(0.25, 20, 50), group: g4b }),
    text({ id: 'tz4_banner_text', name: 'Banner text (sample)', content: "Today's plan for UV 8", x: 110, y: 203, w: 800, size: 72, font: 'Fredoka', weight: 600, color: DEEP, align: 'center', lh: 1.0, rot: -2, group: g4b }),
    art({ id: 'tz4_glasses', name: 'Sunglasses', src: obj('sunglasses'), x: 870, y: 100, w: 300, rot: 14, group: g4b }),
    phone('tz4_phone', 'routine', 223, 480, 760, g4p),
    art({ id: 'tz4_tube', name: 'Sunscreen tube', src: obj('sunscreen'), x: 730, y: 1200, w: 480, rot: -14, shadow: WARM(0.3, 30, 50), group: g4p }),
    rect({ id: 'tz4_panel', name: 'Panel', x: -40, y: 1900, w: 1286, h: 800, radius: 110, fill: CREAM, shadow: { x: 0, y: -20, blur: 60, color: 'rgba(150,50,0,0.22)' }, group: g4f }),
    text({ id: 'tz4_label', name: 'Label', content: "Built for today's sun", x: 60, y: 1990, w: 1086, size: 58, font: 'Fredoka', weight: 600, color: INK, align: 'center', lh: 1.0, group: g4f }),
    text({ id: 'tz4_title', name: 'Title', content: 'Burn-free\nsun days', x: 40, y: 2090, w: 1126, size: 186, font: 'Fredoka', weight: 700, color: ORANGE, align: 'center', lh: 1.0, group: g4f }),
  ],
});

// =========================================================== board 5: food
const g5h = group('tz5_head', 'Headline'), g5p = group('tz5_phone', 'Phone'), g5m = group('tz5_mascot', 'Mascot and bubble');
const b5 = board({
  id: 'tanzy_5', name: 'Snacks for your glow', bg: ORANGE, gradient: BG,
  elements: [
    ...backdrop('tz5'),
    H1({ id: 'tz5_title', name: 'Title', content: 'Snacks for\nyour glow', group: g5h }),
    sub({ id: 'tz5_sub', name: 'Subtitle', content: 'Foods and water that help\nyour skin on sunny days', group: g5h }),
    phone('tz5_phone', 'food', 330, 800, 740, g5p, 4),
    art({ id: 'tz5_juice', name: 'Juice', src: obj('juice'), x: 30, y: 1180, w: 330, rot: -8, shadow: WARM(0.3, 30, 50), group: g5p }),
    ...bubble('tz5_bubble', 40, 2060, 640, 240, { tail: 'br', content: 'Carrots today,\ntrust me!', size: 68, ty: 44, rot: -3 }),
    art({ id: 'tz5_mascot', name: 'Mascot', src: mascot('hat'), x: 640, y: 2120, w: 560, shadow: WARM(0.28, 26, 40), group: g5m }),
    sparkle('tz5_spark_1', 120, 940, 80, g5m, -8),
    sparkle('tz5_spark_2', 1090, 1700, 60, g5m, 10, YELLOW),
  ],
});

// =========================================================== board 6: reminders
const g6h = group('tz6_head', 'Headline'), g6p = group('tz6_phone', 'Phone'), g6o = group('tz6_objects', 'Hat and sunglasses');
const note = (id, y, msg, rot, time) => {
  const g = group(id, 'Notification');
  return [
    rect({ id: id + '_bg', name: 'Card', x: 60, y, w: 1086, h: 250, radius: 58, fill: '#FFFFFF', rot, shadow: WARM(0.26, 24, 60), group: g }),
    rect({ id: id + '_icon', name: 'App icon', x: 100, y: y + 50, w: 150, h: 150, radius: 40, fill: ORANGE, gradient: { color1: '#FFC266', color2: '#FF6A13', angle: 160 }, rot, group: g }),
    art({ id: id + '_icon_art', name: 'App icon mascot', src: mascot('happy'), x: 114, y: y + 62, w: 122, rot, group: g }),
    text({ id: id + '_title', name: 'App name', content: 'Tanzy', x: 290, y: y + 44, w: 560, size: 46, font: 'Plus Jakarta Sans', weight: 800, color: INK, lh: 1.0, rot, group: g }),
    text({ id: id + '_time', name: 'Time (sample)', content: time, x: 880, y: y + 46, w: 220, size: 40, font: 'Plus Jakarta Sans', weight: 600, color: '#9A7663', align: 'right', lh: 1.0, rot, group: g }),
    text({ id: id + '_msg', name: 'Message (sample)', content: msg, x: 290, y: y + 106, w: 820, size: 44, font: 'Plus Jakarta Sans', weight: 600, color: '#4A2A1A', lh: 1.22, rot, group: g }),
  ];
};
const b6 = board({
  id: 'tanzy_6', name: 'Reapply right on time', bg: ORANGE, gradient: BG,
  elements: [
    ...backdrop('tz6'),
    H1({ id: 'tz6_title', name: 'Title', content: 'Reapply\nright on time', group: g6h }),
    sub({ id: 'tz6_sub', name: 'Subtitle', content: 'Gentle nudges to reapply,\ndrink water and find shade', group: g6h }),
    phone('tz6_phone', 'today', 223, 860, 760, g6p),
    art({ id: 'tz6_hat', name: 'Sun hat', src: obj('sun-hat'), x: 880, y: 790, w: 380, rot: 16, shadow: WARM(0.25, 20, 40), group: g6o }),
    ...note('tz6_note_1', 1600, 'Reapply sunscreen in 15 minutes.\nYour skin is doing great.', -2, 'now'),
    ...note('tz6_note_2', 1890, 'UV hits 8 at 1 PM. A shade\nbreak would be smart.', 2, '5m ago'),
    art({ id: 'tz6_glasses', name: 'Sunglasses', src: obj('sunglasses'), x: 790, y: 2280, w: 420, rot: -10, shadow: WARM(0.25, 20, 40), group: g6o }),
    sparkle('tz6_spark_1', 90, 960, 80, g6o, -10),
    sparkle('tz6_spark_2', 1090, 1420, 60, g6o, 10, YELLOW),
  ],
});

writeTemplate('tanzy-tan', {
  id: 'template_tanzy_tan',
  name: 'Tanzy Tan Coach',
  description: 'App Store & Play Store screenshots for a tanning, sunscreen, UV index, skincare or AI beauty coach app. Big rounded Fredoka headlines on a sunset orange gradient, a glossy 3D apricot mascot, orange phones, cream chips, chat bubbles and 3D props: a sunscreen tube, a juice cup, sunglasses, a sun hat and a beach ball. Six boards: a hero with the mascot on a stage, a selfie skin check, an AI chat, a daily sun routine, glow food and reminders. The mascot poses and the 3D props are in the Images palette (Mascots, 3D objects); the sun, chips, bubbles, cards and the stage are editable shapes. UV numbers, the skin type, times and messages are samples, marked in the layer names, and the screens in the phones are pictures: swap them for your own.',
  previewImage: '/data/projects/previews/tanzy-tan.jpg',
  timestamp: '2026-12-03T00:00:00.000Z',
  projectData: [b1, b2, b3, b4, b5, b6],
});
