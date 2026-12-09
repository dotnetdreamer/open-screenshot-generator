// Pollnest Paid Surveys: 6 boards. node pollnest.mjs
import { text, rect, circle, vec, image, art, device, board, group, phoneH, spin, writeTemplate } from './lib.mjs';

const BLUE = '#2449FF', NAVY = '#0D1440', YELLOW = '#FFD93B', GREEN = '#14B866', MUTED = '#5B648F', WHITE = '#FFFFFF';
// An outline-only ring: fillOpacity 0 counts as "unset" in the shape renderer, so the fill itself is clear.
const CLEAR = 'rgba(255,255,255,0)';
const BG = {
  blue: { color1: '#3D66FF', color2: '#1631D9', angle: 180 },
  peri: { color1: '#EEF2FF', color2: '#C6D2FF', angle: 180 },
  orange: { color1: '#FFB648', color2: '#FF7612', angle: 180 },
  green: { color1: '#2EDB83', color2: '#0B9C53', angle: 180 },
};
const SH = (a = 0.22, y = 30, b = 60) => ({ x: 0, y, blur: b, color: `rgba(16,26,110,${a})` });
const screen = (n) => `/data/projects/pollnest-screen-${n}.png`;
const obj = (n) => `/elements/images/objects/object-${n}.png`;

const H1 = (o) => text({ font: 'Outfit', weight: 800, size: 170, lh: 1.0, color: NAVY, align: 'center', x: 40, y: 150, w: 1126, ...o });
const sub = (o) => text({ font: 'Outfit', weight: 500, size: 54, lh: 1.25, color: MUTED, align: 'center', x: 60, y: 580, w: 1086, ...o });
const glow = (id, x, y, s, fill, g, opacity, blur = 160) => circle({ id, name: 'Glow', x, y, w: s, h: s, fill, blur, opacity, group: g });
const phone = (id, n, x, y, w, g, rot = 0) => device({ id, name: 'Phone', x, y, w, h: phoneH(w), src: screen(n), frameColor: '#FFFFFF', rot, shadow: SH(0.28, 40, 90), group: g });
const sparkle = (id, x, y, s, g, fill = WHITE, rot = 0) => vec({ id, name: 'Sparkle', lib: 'star-sparkle4', x, y, w: s, h: s, fill, rot, group: g });
const coin = (id, n, x, y, w, g, o = {}) => art({ id, name: o.name || 'Coin', src: obj(n), x, y, w, rot: o.rot || 0, blur: o.blur, opacity: o.opacity, shadow: o.shadow, group: g });
// Where a point of a phone's screen (402 x 874 CSS px) lands on the board, for a flat phone at (x, y), w wide.
const onScreen = (x, y, w) => { const k = (0.944 * w) / 402; return (sx, sy) => [x + 0.028 * w + sx * k, y + 0.024 * w + sy * k]; };
// Glyphs of a one-line Outfit label sit centred in a box of height h when the text box starts here.
const mid = (y, h, size) => Math.round(y + h / 2 - 0.62 * size);

const pill = (id, x, y, label, tw, o = {}) => {
  const g = group(id, 'Chip');
  const size = o.size || 50, h = Math.round(size * 2), w = tw + 2 * Math.round(size * 0.9);
  const els = [
    rect({ id: id + '_bg', name: 'Chip', x, y, w, h, radius: h / 2, fill: o.fill || WHITE, shadow: SH(0.25, 16, 36), group: g }),
    text({ id: id + '_text', name: o.sample ? 'Chip text (sample)' : 'Chip text', content: label, x, y: mid(y, h, size), w, size, font: 'Outfit', weight: 700, color: o.color || NAVY, align: 'center', lh: 1.0, group: g }),
  ];
  return o.rot ? spin(els, x + w / 2, y + h / 2, o.rot) : els;
};

const toast = (id, x, y, w, amount, label, coinFile, rot) => {
  const g = group(id, 'Earning toast'), h = 150;
  return spin([
    rect({ id: id + '_bg', name: 'Card', x, y, w, h, radius: 48, fill: WHITE, shadow: SH(0.3, 24, 50), group: g }),
    coin(id + '_coin', coinFile, x + 24, y + 18, 114, g),
    text({ id: id + '_amount', name: 'Amount (sample)', content: amount, x: x + 162, y: y + 14, w: w - 180, size: 66, font: 'Outfit', weight: 800, color: GREEN, lh: 1.0, group: g }),
    text({ id: id + '_label', name: 'Label', content: label, x: x + 164, y: y + 88, w: w - 180, size: 38, font: 'Outfit', weight: 500, color: MUTED, lh: 1.0, group: g }),
  ], x + w / 2, y + h / 2, rot);
};

// =========================================================== board 1: hero
const g1b = group('pn1_bg', 'Background'), g1h = group('pn1_head', 'Headline'), g1p = group('pn1_photo', 'Photo'), g1s = group('pn1_seal', 'Paid out badge'), g1o = group('pn1_coins', 'Coins');
const seal = (id, cx, cy, s, rot, g) => {
  const x = cx - s / 2, y = cy - s / 2;
  return spin([
    vec({ id: id + '_shape', name: 'Seal', lib: 'shape-scallop-seal', x, y, w: s, h: s, fill: YELLOW, shadow: SH(0.32, 22, 44), group: g }),
    circle({ id: id + '_ring', name: 'Ring', x: x + s * 0.11, y: y + s * 0.11, w: s * 0.78, h: s * 0.78, fill: CLEAR, stroke: NAVY, sw: 4, opacity: 0.32, group: g }),
    text({ id: id + '_value', name: 'Paid out (sample)', content: '$4M+', x, y: cy - 96, w: s, size: 104, font: 'Outfit', weight: 800, color: NAVY, align: 'center', lh: 1.0, group: g }),
    text({ id: id + '_label', name: 'Label', content: 'paid out', x, y: cy + 22, w: s, size: 50, font: 'Outfit', weight: 600, color: NAVY, align: 'center', lh: 1.0, group: g }),
  ], cx, cy, rot);
};
const b1 = board({
  id: 'pollnest_1', name: 'Say what you think', bg: BLUE, gradient: BG.blue,
  elements: [
    glow('pn1_glow_1', -380, 240, 1000, '#7C98FF', g1b, 0.55),
    glow('pn1_glow_2', 560, 1500, 1100, '#8E5BFF', g1b, 0.4),
    circle({ id: 'pn1_halo', name: 'Halo', x: 43, y: 1140, w: 1120, h: 1120, fill: WHITE, opacity: 0.08, group: g1b }),
    circle({ id: 'pn1_ring', name: 'Ring', x: -137, y: 960, w: 1480, h: 1480, fill: CLEAR, stroke: WHITE, sw: 4, opacity: 0.16, group: g1b }),
    H1({ id: 'pn1_title', name: 'Title', content: 'Say what\nyou think.', color: WHITE, group: g1h }),
    H1({ id: 'pn1_title_2', name: 'Title, second colour', content: 'Get paid.', y: 490, color: YELLOW, group: g1h }),
    sub({ id: 'pn1_sub', name: 'Subtitle', content: 'Quick polls and surveys\nthat pay real cash', y: 712, color: 'rgba(255,255,255,0.92)', group: g1h }),
    art({ id: 'pn1_person', name: 'Person (library photo)', src: '/elements/images/girls/girls-as479330034.png', x: 28, y: 1155, w: 1150, group: g1p }),
    coin('pn1_coin_1', 'coin-dollar-tilt', 96, 1880, 200, g1o, { rot: -16 }),
    coin('pn1_coin_2', 'coin-spin-1', 1000, 930, 130, g1o, { rot: 12 }),
    coin('pn1_coin_3', 'coin-flat-3', 930, 2330, 300, g1o, { blur: 6 }),
    ...toast('pn1_toast_1', 44, 960, 470, '+$1.20', 'Poll finished', 'coin-dollar', -4),
    ...toast('pn1_toast_2', 716, 2070, 440, '+$0.30', 'Daily bonus', 'coin-dollar', 4),
    ...seal('pn1_seal', 966, 1420, 380, -10, g1s),
    sparkle('pn1_spark_1', 760, 1210, 70, g1s, WHITE, 10),
    sparkle('pn1_spark_2', 1110, 1660, 50, g1s, YELLOW),
    ...pill('pn1_chip_1', 78, 2440, 'Quick polls', 250, { fill: BLUE, color: WHITE, rot: -3 }),
    ...pill('pn1_chip_2', 440, 2452, 'Brand tests', 262, { rot: 2 }),
    ...pill('pn1_chip_3', 814, 2436, 'AI ratings', 224, { rot: -2 }),
  ],
});

// =========================================================== board 2: ways to cash out
const THEMES = {
  dark: { bg: '#121A4D', grad: { color1: '#28327E', color2: '#0D1545', angle: 135 }, slot: '#3A4590', disc: BLUE, icon: WHITE, text: WHITE },
  white: { bg: WHITE, grad: { color1: '#FFFFFF', color2: '#ECEFFB', angle: 135 }, slot: '#DCE2F6', disc: '#FFF1DE', icon: '#FF8A1F', text: NAVY },
  blue: { bg: BLUE, grad: { color1: '#5074FF', color2: '#1C37DE', angle: 135 }, slot: '#6C88FF', disc: WHITE, icon: BLUE, text: WHITE },
};
// A gift-card style payout card. Its words sit in the top two thirds, so the card below may cover the rest.
const payCard = (id, x, y, rot, theme, iconId, label, amount) => {
  const t = THEMES[theme], g = group(id, 'Payout card'), w = 900, h = 470;
  return spin([
    rect({ id: id + '_bg', name: 'Card', x, y, w, h, radius: 64, fill: t.bg, gradient: t.grad, shadow: SH(0.3, 34, 70), group: g }),
    rect({ id: id + '_slot', name: 'Hang slot', x: x + 350, y: y + 36, w: 200, h: 32, radius: 16, fill: t.slot, group: g }),
    circle({ id: id + '_disc', name: 'Icon disc', x: x + 60, y: y + 90, w: 150, h: 150, fill: t.disc, group: g }),
    vec({ id: id + '_icon', name: 'Icon', lib: iconId, x: x + 95, y: y + 125, w: 80, h: 80, fill: t.icon, group: g }),
    text({ id: id + '_label', name: 'Payout name', content: label, x: x + 60, y: y + 262, w: 480, size: 56, font: 'Outfit', weight: 700, color: t.text, lh: 1.0, group: g }),
    text({ id: id + '_amount', name: 'Amount (sample)', content: amount, x: x + 400, y: y + 84, w: 440, size: 210, font: 'Outfit', weight: 800, color: t.text, align: 'right', lh: 1.0, group: g }),
  ], x + w / 2, y + h / 2, rot);
};
// A few $ coins dropped in a heap, s wide.
const coinHeap = (id, x, y, s, g) => [
  coin(id + '_1', 'coin-flat-1', x, y + s * 0.42, s * 0.62, g, { rot: -8 }),
  coin(id + '_2', 'coin-flat-2', x + s * 0.4, y + s * 0.5, s * 0.6, g, { rot: 10 }),
  coin(id + '_3', 'coin-dollar-tilt', x + s * 0.16, y + s * 0.18, s * 0.56, g, { rot: -14 }),
  coin(id + '_4', 'coin-dollar', x + s * 0.56, y, s * 0.4, g, { rot: 12 }),
];
const g2h = group('pn2_head', 'Headline'), g2o = group('pn2_extras', 'Coins and badge'), g2m = group('pn2_more', 'More badge');
const b2 = board({
  id: 'pollnest_2', name: '60+ ways to cash out', bg: '#DDE4FF', gradient: BG.peri,
  elements: [
    glow('pn2_glow', 300, 1100, 900, WHITE, g2o, 0.7),
    H1({ id: 'pn2_title', name: 'Title (sample)', content: '60+ ways\nto cash out', group: g2h }),
    vec({ id: 'pn2_circle', name: 'Hand-drawn circle', lib: 'decor-sketch-circle', x: 178, y: 118, w: 436, h: 316, fill: BLUE, stroke: BLUE, sw: 9, rot: -4, group: g2h }),
    sub({ id: 'pn2_sub', name: 'Subtitle', content: 'Bank, gift cards or your\nmobile wallet, your pick', group: g2h }),
    ...payCard('pn2_card_1', 150, 800, -5, 'dark', 'icon-building', 'Bank transfer', '$25'),
    ...payCard('pn2_card_2', 166, 1230, 3, 'white', 'icon-gift', 'Gift cards', '$10'),
    ...payCard('pn2_card_3', 140, 1660, -3, 'blue', 'icon-wallet', 'Mobile wallet', '$5'),
    coin('pn2_coin_1', 'coin-dollar', 970, 720, 170, g2o, { rot: 14 }),
    ...coinHeap('pn2_heap', 50, 2170, 420, g2o),
    circle({ id: 'pn2_more_bg', name: 'Badge', x: 790, y: 2040, w: 340, h: 340, fill: WHITE, shadow: SH(0.3, 26, 60), group: g2m }),
    text({ id: 'pn2_more_n', name: 'Count (sample)', content: '+57', x: 790, y: 2118, w: 340, size: 120, font: 'Outfit', weight: 800, color: BLUE, align: 'center', lh: 1.0, group: g2m }),
    text({ id: 'pn2_more_t', name: 'Label', content: 'more', x: 790, y: 2248, w: 340, size: 56, font: 'Outfit', weight: 600, color: NAVY, align: 'center', lh: 1.0, group: g2m }),
  ],
});

// =========================================================== board 3: quick polls
const g3h = group('pn3_head', 'Headline'), g3n = group('pn3_note', 'Note'), g3p = group('pn3_phone', 'Phone'), g3c = group('pn3_answer', 'Answer card'), g3o = group('pn3_coins', 'Coins');
const P3 = { x: 213, y: 840, w: 780 };
const s3 = onScreen(P3.x, P3.y, P3.w);
const [, r3y] = s3(0, 313); // the first slider row's label line on the board
const b3 = board({
  id: 'pollnest_3', name: 'Quick polls, real money', bg: '#DDE4FF', gradient: BG.peri,
  elements: [
    glow('pn3_glow', 150, 1300, 900, WHITE, g3o, 0.7),
    H1({ id: 'pn3_title', name: 'Title', content: 'Quick polls,\nreal money', group: g3h }),
    vec({ id: 'pn3_swoosh', name: 'Underline', lib: 'line-brush-swoosh', x: 160, y: 486, w: 880, h: 120, fill: BLUE, rot: -2, group: g3h }),
    text({ id: 'pn3_note', name: 'Note (sample)', content: 'from $0.50 each!', x: 596, y: 610, w: 560, size: 90, font: 'Caveat', weight: 700, color: BLUE, align: 'center', lh: 1.0, rot: -6, group: g3n }),
    vec({ id: 'pn3_burst', name: 'Burst lines', lib: 'decor-burst-lines', x: 500, y: 600, w: 110, h: 110, fill: BLUE, stroke: BLUE, sw: 7, group: g3n }),
    phone('pn3_phone', 'poll', P3.x, P3.y, P3.w, g3p),
    vec({ id: 'pn3_arrow', name: 'Arrow', lib: 'arrow-sketch-curve', x: 676, y: 800, w: 320, h: 320, fill: BLUE, stroke: BLUE, sw: 9, rot: 110, group: g3n }),
    rect({ id: 'pn3_card_bg', name: 'Card', x: 150, y: Math.round(r3y - 80), w: 906, h: 220, radius: 48, fill: WHITE, stroke: BLUE, sw: 8, shadow: SH(0.3, 30, 60), group: g3c }),
    text({ id: 'pn3_card_label', name: 'Answer (sample)', content: '1. Outdoors', x: 204, y: Math.round(r3y - 56), w: 520, size: 60, font: 'Outfit', weight: 500, color: NAVY, lh: 1.0, group: g3c }),
    text({ id: 'pn3_card_value', name: 'Share (sample)', content: '35%', x: 802, y: Math.round(r3y - 56), w: 210, size: 60, font: 'Outfit', weight: 700, color: NAVY, align: 'right', lh: 1.0, group: g3c }),
    rect({ id: 'pn3_card_track', name: 'Slider track', x: 204, y: Math.round(r3y + 50), w: 806, h: 20, radius: 10, fill: '#E6EAFB', group: g3c }),
    rect({ id: 'pn3_card_fill', name: 'Slider fill', x: 204, y: Math.round(r3y + 50), w: 282, h: 20, radius: 10, fill: BLUE, group: g3c }),
    circle({ id: 'pn3_card_knob', name: 'Slider knob', x: 451, y: Math.round(r3y + 25), w: 70, h: 70, fill: BLUE, stroke: WHITE, sw: 10, shadow: SH(0.35, 6, 16), group: g3c }),
    coin('pn3_coin_1', 'coin-dollar', 1000, 1720, 160, g3o, { rot: 12 }),
    coin('pn3_coin_2', 'coin-spin-2', 40, 1980, 130, g3o, { rot: -10 }),
    sparkle('pn3_spark_1', 90, 1250, 70, g3o, BLUE, -8),
    sparkle('pn3_spark_2', 1100, 1230, 50, g3o, YELLOW),
  ],
});

// =========================================================== board 4: new surveys every hour
const g4h = group('pn4_head', 'Headline'), g4p = group('pn4_phone', 'Phone'), g4r = group('pn4_row', 'Survey card'), g4t = group('pn4_tap', 'Hand and tap'), g4o = group('pn4_coins', 'Coins');
const P4 = { x: 213, y: 700, w: 780 };
const s4 = onScreen(P4.x, P4.y, P4.w);
const [, r4y] = s4(0, 415); // middle of the first survey row
const R4 = { x: 110, y: Math.round(r4y - 100), w: 986, h: 200 };
const start4 = { x: R4.x + R4.w - 250, y: R4.y + 52, w: 220, h: 96 };
const b4 = board({
  id: 'pollnest_4', name: 'New surveys every hour', bg: '#FF8A1F', gradient: BG.orange,
  elements: [
    glow('pn4_glow_1', -300, 300, 900, '#FFE08A', g4o, 0.6),
    glow('pn4_glow_2', 600, 1700, 1000, '#FF5A5A', g4o, 0.3),
    H1({ id: 'pn4_title', name: 'Title', content: 'New surveys\nevery hour', color: WHITE, shadow: { x: 0, y: 10, blur: 26, color: 'rgba(150,60,0,0.3)' }, group: g4h }),
    phone('pn4_phone', 'surveys', P4.x, P4.y, P4.w, g4p),
    rect({ id: 'pn4_row_bg', name: 'Card', x: R4.x, y: R4.y, w: R4.w, h: R4.h, radius: 54, fill: WHITE, shadow: { x: 0, y: 30, blur: 60, color: 'rgba(140,60,0,0.3)' }, group: g4r }),
    coin('pn4_row_coin', 'coin-dollar', R4.x + 30, R4.y + 30, 140, g4r),
    text({ id: 'pn4_row_title', name: 'Survey (sample)', content: 'Shopping habits', x: R4.x + 200, y: R4.y + 34, w: 540, size: 58, font: 'Outfit', weight: 700, color: NAVY, lh: 1.0, group: g4r }),
    text({ id: 'pn4_row_meta', name: 'Reward (sample)', content: 'Up to 830 coins, 12 min', x: R4.x + 202, y: R4.y + 112, w: 540, size: 40, font: 'Outfit', weight: 500, color: MUTED, lh: 1.0, group: g4r }),
    rect({ id: 'pn4_row_btn', name: 'Start button', x: start4.x, y: start4.y, w: start4.w, h: start4.h, radius: 48, fill: BLUE, group: g4r }),
    text({ id: 'pn4_row_btn_text', name: 'Button text', content: 'Start', x: start4.x, y: mid(start4.y, start4.h, 50), w: start4.w, size: 50, font: 'Outfit', weight: 700, color: WHITE, align: 'center', lh: 1.0, group: g4r }),
    circle({ id: 'pn4_tap_1', name: 'Tap ring', x: start4.x + start4.w / 2 - 90, y: start4.y + start4.h / 2 - 90, w: 180, h: 180, fill: CLEAR, stroke: WHITE, sw: 6, opacity: 0.7, group: g4t }),
    circle({ id: 'pn4_tap_2', name: 'Tap ring', x: start4.x + start4.w / 2 - 140, y: start4.y + start4.h / 2 - 140, w: 280, h: 280, fill: CLEAR, stroke: WHITE, sw: 5, opacity: 0.4, group: g4t }),
    art({ id: 'pn4_hand', name: 'Hand (library photo)', src: '/elements/images/touch/touch-as499928144.png', x: Math.round(start4.x + start4.w * 0.84 - 180), y: Math.round(start4.y + start4.h - 58), w: 440, group: g4t }),
    coin('pn4_coin_1', 'coin-spin-1', 36, 1180, 150, g4o, { rot: -14 }),
    ...coinHeap('pn4_heap', 30, 2200, 380, g4o),
    sparkle('pn4_spark_1', 1080, 640, 80, g4o, WHITE, 10),
    sparkle('pn4_spark_2', 70, 760, 56, g4o, '#FFF3C2'),
  ],
});

// =========================================================== board 5: cash out in minutes
const g5h = group('pn5_head', 'Headline'), g5p = group('pn5_phone', 'Phone'), g5o = group('pn5_extras', 'Popper and coins');
const appIcon = (id, x, y, s, g) => [
  rect({ id: id + '_bg', name: 'App icon', x, y, w: s, h: s, radius: Math.round(s * 0.26), fill: BLUE, gradient: { color1: '#4B74FF', color2: '#1F3BE0', angle: 160 }, group: g }),
  vec({ id: id + '_bubble', name: 'App icon bubble', lib: 'icon-chat', x: x + s * 0.2, y: y + s * 0.24, w: s * 0.6, h: s * 0.6, fill: WHITE, group: g }),
  circle({ id: id + '_coin', name: 'App icon coin', x: x + s * 0.6, y: y + s * 0.12, w: s * 0.26, h: s * 0.26, fill: YELLOW, group: g }),
];
const notif = (id, x, y, w, msg, time, rot) => {
  const g = group(id, 'Notification'), h = 250;
  return spin([
    rect({ id: id + '_bg', name: 'Card', x, y, w, h, radius: 58, fill: WHITE, shadow: { x: 0, y: 26, blur: 60, color: 'rgba(0,70,35,0.3)' }, group: g }),
    ...appIcon(id + '_icon', x + 40, y + 50, 150, g),
    text({ id: id + '_app', name: 'App name', content: 'Pollnest', x: x + 222, y: y + 44, w: 560, size: 46, font: 'Outfit', weight: 700, color: NAVY, lh: 1.0, group: g }),
    text({ id: id + '_time', name: 'Time (sample)', content: time, x: x + w - 260, y: y + 46, w: 220, size: 40, font: 'Outfit', weight: 500, color: MUTED, align: 'right', lh: 1.0, group: g }),
    text({ id: id + '_msg', name: 'Message (sample)', content: msg, x: x + 222, y: y + 104, w: w - 262, size: 44, font: 'Outfit', weight: 500, color: '#2A3366', lh: 1.22, group: g }),
  ], x + w / 2, y + h / 2, rot);
};
const b5 = board({
  id: 'pollnest_5', name: 'Cash out in minutes', bg: GREEN, gradient: BG.green,
  elements: [
    glow('pn5_glow_1', -300, 200, 900, '#B6FFD8', g5o, 0.45),
    glow('pn5_glow_2', 500, 1500, 1000, '#FFE76A', g5o, 0.25),
    H1({ id: 'pn5_title', name: 'Title', content: 'Cash out\nin minutes', color: WHITE, shadow: { x: 0, y: 10, blur: 26, color: 'rgba(0,80,40,0.3)' }, group: g5h }),
    sub({ id: 'pn5_sub', name: 'Subtitle', content: 'Straight to your bank,\ngift card or wallet', color: 'rgba(255,255,255,0.92)', group: g5h }),
    phone('pn5_phone', 'payout', 223, 820, 760, g5p, 3),
    art({ id: 'pn5_popper', name: 'Party popper', src: obj('party-popper'), x: 850, y: 640, w: 350, rot: 8, group: g5o }),
    ...coinHeap('pn5_heap', 10, 1990, 360, g5o),
    coin('pn5_coin_1', 'coin-dollar-tilt', 40, 960, 190, g5o, { rot: -12 }),
    sparkle('pn5_spark_1', 120, 1500, 70, g5o, YELLOW, -8),
    sparkle('pn5_spark_2', 1090, 1340, 60, g5o, WHITE, 10),
    ...notif('pn5_note', 60, 2250, 1086, 'Your $25.00 payout is on its way.\nCheck your mobile wallet.', 'now', -2),
  ],
});

// =========================================================== board 6: reviews
const g6h = group('pn6_head', 'Headline'), g6r = group('pn6_rating', 'Rating'), g6c = group('pn6_cta', 'Button'), g6o = group('pn6_bg', 'Background');
const review = (id, x, y, rot, photo, disc, name, quote, earned) => {
  const g = group(id, 'Review'), w = 1006, h = 380;
  return spin([
    rect({ id: id + '_bg', name: 'Card', x, y, w, h, radius: 56, fill: WHITE, shadow: SH(0.32, 26, 60), group: g }),
    circle({ id: id + '_disc', name: 'Photo backdrop', x: x + 44, y: y + 44, w: 150, h: 150, fill: disc, group: g }),
    image({ id: id + '_photo', name: 'Photo (library)', src: `/elements/images/portraits/portrait-as${photo}.png`, x: x + 44, y: y + 44, w: 150, h: 150, fit: 'cover', radius: 75, group: g }),
    text({ id: id + '_name', name: 'Name (sample)', content: name, x: x + 226, y: y + 54, w: 440, size: 50, font: 'Outfit', weight: 700, color: NAVY, lh: 1.0, group: g }),
    ...[0, 1, 2, 3, 4].map((i) => vec({ id: `${id}_star_${i}`, name: 'Star', lib: 'star-5', x: x + 226 + i * 56, y: y + 124, w: 46, h: 46, fill: '#FFC21A', group: g })),
    rect({ id: id + '_chip', name: 'Earned chip', x: x + w - 296, y: y + 60, w: 252, h: 84, radius: 42, fill: '#E7F8EF', group: g }),
    text({ id: id + '_earned', name: 'Earned (sample)', content: earned, x: x + w - 296, y: mid(y + 60, 84, 44), w: 252, size: 44, font: 'Outfit', weight: 700, color: GREEN, align: 'center', lh: 1.0, group: g }),
    text({ id: id + '_quote', name: 'Review (sample)', content: quote, x: x + 44, y: y + 226, w: w - 88, size: 48, font: 'Outfit', weight: 500, color: '#2A3366', lh: 1.2, group: g }),
  ], x + w / 2, y + h / 2, rot);
};
const b6 = board({
  id: 'pollnest_6', name: 'Real people, real payouts', bg: BLUE, gradient: BG.blue,
  elements: [
    glow('pn6_glow_1', -380, 300, 1000, '#7C98FF', g6o, 0.5),
    glow('pn6_glow_2', 560, 1700, 1100, '#8E5BFF', g6o, 0.38),
    H1({ id: 'pn6_title', name: 'Title', content: 'Real people,\nreal payouts', color: WHITE, group: g6h }),
    vec({ id: 'pn6_laurel_l', name: 'Laurel', lib: 'laurel-bold-left', x: 240, y: 600, w: 190, h: 250, fill: YELLOW, group: g6r }),
    text({ id: 'pn6_rating', name: 'Rating (sample)', content: '4.8', x: 403, y: 590, w: 400, size: 220, font: 'Outfit', weight: 800, color: YELLOW, align: 'center', lh: 1.0, group: g6r }),
    vec({ id: 'pn6_laurel_r', name: 'Laurel', lib: 'laurel-bold-right', x: 776, y: 600, w: 190, h: 250, fill: YELLOW, group: g6r }),
    text({ id: 'pn6_reviews', name: 'Review count (sample)', content: 'from 120k reviews', x: 203, y: 880, w: 800, size: 48, font: 'Outfit', weight: 500, color: 'rgba(255,255,255,0.88)', align: 'center', lh: 1.0, group: g6r }),
    ...review('pn6_rev_1', 100, 1020, -2, '133944415', '#FFE3A3', 'Jess, Leeds', 'Paid for my coffee every week.\nPolls take two minutes!', '+$212'),
    ...review('pn6_rev_2', 100, 1440, 2, '244803340', '#C9F2DC', 'Dan, Austin', 'Cashed out to my wallet in\nfive minutes. Legit.', '+$96'),
    ...review('pn6_rev_3', 100, 1860, -1.5, '555020605', '#FFD3C2', 'Priya, Toronto', 'I answer a poll on my bus\nride home. Easy money.', '+$148'),
    rect({ id: 'pn6_cta_bg', name: 'Button', x: 223, y: 2340, w: 760, h: 150, radius: 75, fill: YELLOW, shadow: SH(0.35, 20, 44), group: g6c }),
    text({ id: 'pn6_cta_text', name: 'Button text', content: 'Start earning today', x: 223, y: mid(2340, 150, 58), w: 760, size: 58, font: 'Outfit', weight: 800, color: NAVY, align: 'center', lh: 1.0, group: g6c }),
    coin('pn6_coin_1', 'coin-dollar', 1020, 2230, 150, g6o, { rot: 14 }),
    coin('pn6_coin_2', 'coin-spin-2', 40, 2290, 120, g6o, { rot: -12 }),
  ],
});

writeTemplate('pollnest-surveys', {
  id: 'template_pollnest_surveys',
  name: 'Pollnest Paid Surveys',
  description: 'App Store & Play Store screenshots for a paid surveys, polls, rewards, cashback or earn money app. Heavy rounded Outfit headlines on electric blue, periwinkle, orange and green, white phones, handwritten Caveat notes, a hand-drawn circle and underline, 3D gold coins and a party popper. Six boards: a hero with a smiling woman on her phone, a yellow paid-out seal and earning toasts, payout cards for bank, gift card and wallet, a poll with a slider card popping out of the phone, a survey list with a hand tapping Start, a payout sent screen with a notification, and reviews with a 4.8 rating and a button. The payout cards, slider card, survey card, seal, chips, toasts, reviews and button are editable shapes and text; the woman, the hand and the review faces are library photos, the coins and popper are in the Images palette (3D objects). Amounts, coin counts, names, reviews, the rating and the payout count are samples, marked in the layer names, and the screens in the phones are pictures: swap them for your own.',
  previewImage: '/data/projects/previews/pollnest-surveys.jpg',
  timestamp: '2026-12-04T00:00:00.000Z',
  projectData: [b1, b2, b3, b4, b5, b6],
});
