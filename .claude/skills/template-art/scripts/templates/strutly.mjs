// Strutly Step Races: 6 boards. node strutly.mjs
import { text, rect, circle, vec, image, art, device, board, group, phoneH, writeTemplate } from './lib.mjs';

const INK = '#17171C', SKY = '#8ED8F5', ORANGE = '#FF8A3D', YELLOW = '#FFD84A', CREAM = '#FFF1D6';
const SAND = '#F8C26E', MESA = '#F3A15C', ROAD = '#FFE3A6', GREEN = '#3FB56B', PURPLE = '#8B5CF6', MINT = '#55D69C', BLUE = '#4FA3FF', PINK = '#FF6FA8';
const W = 1206, H = 2622;
const HARD = (y = 12, x = 0) => ({ x, y, blur: 0, color: INK });
const SOFT = { x: 0, y: 26, blur: 60, color: 'rgba(23,23,28,0.28)' };
const cartoon = (n) => `/elements/images/cartoon/cartoon-${n}.png`;
const comic = (n) => `/elements/images/comic/comic-${n}.png`;
const screen = (n) => `/data/projects/strutly-screen-${n}.png`;
const f1 = (n) => Math.round(n * 10) / 10;

// Sticker headline: white Lilita One, ink outline, hard ink shadow.
const headline = (o) => text({ font: 'Lilita One', color: '#FFFFFF', outline: { color: INK, width: 9 }, shadow: HARD(o.shadowY ?? 14), lh: o.lh ?? 1.0, ...o });

// ---- shared scenery: one landscape across all boards (global x = board index * W + x)
const sandTop = (X) => 1730 + 34 * Math.sin(X / 360) + 20 * Math.sin(X / 150 + 1.3);
const groundY0 = 1600;
const sand = (bi, id, g, y0 = groundY0) => {
  const pts = [];
  for (let x = -20; x <= W + 20; x += 20) pts.push([x, sandTop(bi * W + x) - (groundY0 - y0)]);
  const d = 'M' + pts.map(([x, y]) => `${f1(x)} ${f1(y)}`).join(' L') + ` L${W + 20} ${H + 40} L-20 ${H + 40} Z`;
  return vec({ id, name: 'Sand', x: 0, y: y0, w: W, h: H - y0, path: d, viewBox: `0 ${y0} ${W} ${H - y0}`, fill: SAND, stroke: INK, sw: 6, group: g });
};
// Flat-topped mesas along the horizon, placed in global x.
const MESAS = [[-60, 160, 1500], [380, 700, 1560], [880, 1060, 1590], [1300, 1660, 1530], [1900, 2140, 1585], [2600, 2950, 1545], [3350, 3600, 1580], [4000, 4420, 1540], [4800, 5050, 1575], [5500, 5900, 1550], [6200, 6500, 1580], [6800, 7300, 1540]];
const mesas = (bi, id, g, dy = 0) => {
  const base = 1760 + dy;
  let d = '';
  for (const [a, b, top] of MESAS) {
    const x0 = a - bi * W, x1 = b - bi * W;
    if (x1 < -40 || x0 > W + 40) continue;
    const t = top + dy;
    d += `M${x0 - 30} ${base} L${x0} ${t + 40} Q${x0 + 4} ${t} ${x0 + 40} ${t} L${x1 - 40} ${t} Q${x1 - 4} ${t} ${x1} ${t + 40} L${x1 + 30} ${base} Z `;
  }
  if (!d) return null;
  return vec({ id, name: 'Mesas', x: 0, y: 1400 + dy, w: W, h: 400, path: d.trim(), viewBox: `0 ${1400 + dy} ${W} 400`, fill: MESA, stroke: INK, sw: 6, group: g });
};
const cloud = (id, x, y, w, kind = 'decor-puffy-cloud', o = {}) => {
  const vb = { 'decor-puffy-cloud': 51 / 90, 'decor-puffy-cloud-long': 38 / 97, 'decor-puffy-cloud-small': 43 / 73 }[kind];
  return vec({ id, name: o.name || 'Cloud', lib: kind, x, y, w, h: Math.round(w * vb), fill: '#FFFFFF', stroke: INK, sw: 6, ...o });
};
const dust = (id, x, y, w, g, rot = 0) => vec({ id, name: 'Dust puff', lib: 'decor-dust-puff', x, y, w, h: Math.round((w * 33) / 86), fill: CREAM, stroke: INK, sw: 5, rot, group: g });
const speed = (id, x, y, w, g, rot = 0) => vec({ id, name: 'Speed lines', lib: 'decor-speed-lines', x, y, w, h: Math.round(w * 0.5), fill: INK, stroke: INK, sw: 9, rot, group: g });

// =========================================================== board 1: hero
const g1s = group('st1_sky', 'Sky'), g1h = group('st1_head', 'Headline'), g1d = group('st1_desert', 'Desert'), g1w = group('st1_walkers', 'Walkers');
const roadD = 'M60 2720 C 280 2420, 560 2170, 740 2010 S 980 1830, 1300 1775';
const b1 = board({
  id: 'strutly_1', name: 'Outwalk your friends', bg: SKY,
  elements: [
    cloud('st1_cloud_a', 770, 150, 380, 'decor-puffy-cloud', { group: g1s }),
    cloud('st1_cloud_b', -90, 1050, 330, 'decor-puffy-cloud-small', { group: g1s }),
    cloud('st1_cloud_c', 1010, 1180, 420, 'decor-puffy-cloud-long', { group: g1s, span: true }),
    circle({ id: 'st1_sun', name: 'Sun', x: 820, y: 640, w: 300, h: 300, fill: YELLOW, stroke: INK, sw: 7, group: g1s }),
    headline({ id: 'st1_title_1', name: 'Title, line 1', content: 'Outwalk', x: 50, y: 120, w: 1100, size: 270, group: g1h }),
    rect({ id: 'st1_pill', name: 'Pill', x: 70, y: 470, w: 330, h: 150, radius: 75, fill: ORANGE, stroke: INK, sw: 7, rot: -6, shadow: HARD(10), group: g1h }),
    text({ id: 'st1_title_2', name: 'Title, line 2', content: 'your', x: 70, y: 476, w: 330, size: 112, font: 'Lilita One', color: '#FFFFFF', outline: { color: INK, width: 6 }, align: 'center', lh: 1.0, rot: -6, group: g1h }),
    headline({ id: 'st1_title_3', name: 'Title, line 3', content: 'friends', x: 50, y: 600, w: 1100, size: 270, group: g1h }),
    text({ id: 'st1_sub', name: 'Subtitle', content: 'Daily step races with your crew', x: 64, y: 930, w: 1000, size: 54, font: 'Baloo 2', weight: 800, color: INK, group: g1h }),
    mesas(0, 'st1_mesas', g1d),
    sand(0, 'st1_sand', g1d),
    vec({ id: 'st1_road_edge', name: 'Road edge', x: 0, y: 1600, w: W, h: H - 1600, path: roadD, viewBox: `0 1600 ${W} ${H - 1600}`, strokeOnly: true, baseStroke: 214, fill: INK, stroke: INK, sw: 214, group: g1d }),
    vec({ id: 'st1_road', name: 'Road', x: 0, y: 1600, w: W, h: H - 1600, path: roadD, viewBox: `0 1600 ${W} ${H - 1600}`, strokeOnly: true, baseStroke: 200, fill: ROAD, stroke: ROAD, sw: 200, group: g1d }),
    vec({ id: 'st1_cactus', name: 'Cactus', lib: 'decor-cactus', x: 1030, y: 1560, w: 150, h: 205, fill: GREEN, stroke: INK, sw: 6, group: g1d }),
    vec({ id: 'st1_rock', name: 'Rock', lib: 'decor-rock', x: 40, y: 1800, w: 190, h: 100, fill: '#D98B4E', stroke: INK, sw: 6, group: g1d }),
    vec({ id: 'st1_bush', name: 'Bush', lib: 'decor-bush', x: 900, y: 1880, w: 300, h: 182, fill: GREEN, stroke: INK, sw: 6, group: g1d }),
    // walkers, back to front
    speed('st1_speed_1', 590, 1560, 130, g1w),
    art({ id: 'st1_walker_1', name: 'Walker, sunglasses', src: cartoon('strut-shades'), x: 720, y: 1372, h: 420, group: g1w }),
    dust('st1_dust_1', 640, 1735, 150, g1w),
    speed('st1_speed_2', 120, 1700, 170, g1w),
    art({ id: 'st1_walker_2', name: 'Walker, curls', src: cartoon('power-walk'), x: 280, y: 1480, h: 570, group: g1w }),
    dust('st1_dust_2', 200, 1985, 200, g1w),
    art({ id: 'st1_walker_3', name: 'Walker, hoodie', src: cartoon('sprint-hoodie'), x: -150, y: 1760, h: 700, group: g1w }),
    dust('st1_dust_3', -90, 2380, 260, g1w),
    speed('st1_speed_3', 330, 1980, 220, g1w),
    art({ id: 'st1_walker_4', name: 'Walker, red cap', src: cartoon('runner-cap'), x: 452, y: 1688, h: 920, group: g1w }),
  ],
});

// =========================================================== board 2: race track + home screen
const g2s = group('st2_sky', 'Sky'), g2h = group('st2_head', 'Headline'), g2d = group('st2_desert', 'Desert'), g2t = group('st2_track', 'Race card'), g2p = group('st2_phone', 'Phone');
const trackY = 560;
const b2 = board({
  id: 'strutly_2', name: 'Pass them step by step', bg: SKY,
  elements: [
    cloud('st2_cloud_a', 860, 1200, 330, 'decor-puffy-cloud-small', { group: g2s }),
    cloud('st2_cloud_b', -150, 990, 300, 'decor-puffy-cloud-small', { group: g2s }),
    mesas(1, 'st2_mesas', g2d),
    sand(1, 'st2_sand', g2d),
    headline({ id: 'st2_title', name: 'Title', content: 'Pass them\nstep by step', x: 40, y: 96, w: 1126, size: 168, align: 'center', group: g2h }),
    device({ id: 'st2_phone', name: 'Phone', x: 153, y: 940, w: 900, h: phoneH(900), src: screen('race'), frameColor: INK, shadow: HARD(22, 0), group: g2p }),
    art({ id: 'st2_peek', name: 'Walker, skipping', src: cartoon('fist-pump'), x: 870, y: 1760, h: 760, group: g2p }),
    // Under 92% of the artboard's width: wider, the Every device layouts read
    // the card as a strip across the artboard and stretched it apart from its
    // track, over the headline on a Mac (deviceSets/layout.ts, readBoard).
    rect({ id: 'st2_card', name: 'Card', x: 49, y: trackY, w: 1108, h: 330, radius: 60, fill: '#FFFFFF', stroke: INK, sw: 8, shadow: HARD(16), group: g2t }),
    text({ id: 'st2_card_title', name: 'Card title', content: "Today's race", x: 96, y: trackY + 30, w: 600, size: 64, font: 'Baloo 2', weight: 800, color: INK, group: g2t }),
    rect({ id: 'st2_chip', name: 'Chip', x: 760, y: trackY + 40, w: 350, h: 76, radius: 38, fill: YELLOW, stroke: INK, sw: 6, group: g2t }),
    text({ id: 'st2_chip_text', name: 'Chip text (sample)', content: 'Ends in 6h', x: 760, y: trackY + 44, w: 350, size: 44, font: 'Baloo 2', weight: 800, color: INK, align: 'center', h: 70, group: g2t }),
    rect({ id: 'st2_track', name: 'Track', x: 90, y: trackY + 170, w: 1026, h: 112, radius: 56, fill: INK, stroke: INK, sw: 0, group: g2t }),
    vec({ id: 'st2_track_line', name: 'Track line', x: 150, y: trackY + 222, w: 830, h: 8, path: 'M0 4 L830 4', viewBox: '0 0 830 8', strokeOnly: true, baseStroke: 6, fill: 'rgba(255,255,255,0.45)', stroke: 'rgba(255,255,255,0.45)', sw: 6, group: g2t }),
    art({ id: 'st2_av_1', name: 'Avatar 1', src: cartoon('avatar-cap'), x: 150, y: trackY + 148, w: 150, group: g2t }),
    art({ id: 'st2_av_2', name: 'Avatar 2', src: cartoon('avatar-shades'), x: 390, y: trackY + 148, w: 150, group: g2t }),
    circle({ id: 'st2_you_ring', name: 'You ring', x: 596, y: trackY + 120, w: 210, h: 210, fill: 'rgba(0,0,0,0)', stroke: ORANGE, sw: 14, group: g2t }),
    art({ id: 'st2_av_you', name: 'Avatar, you', src: cartoon('avatar-ponytail'), x: 611, y: trackY + 134, w: 180, group: g2t }),
    art({ id: 'st2_av_3', name: 'Avatar 3', src: cartoon('avatar-curls'), x: 850, y: trackY + 148, w: 150, group: g2t }),
    vec({ id: 'st2_flag', name: 'Finish flag', lib: 'icon-flag', x: 1018, y: trackY + 150, w: 110, h: 110, fill: '#FFFFFF', stroke: INK, sw: 6, group: g2t }),
  ],
});

// =========================================================== board 3: results (orange)
const g3b = group('st3_bg', 'Background'), g3h = group('st3_head', 'Headline'), g3p = group('st3_phone', 'Phone'), g3r = group('st3_row', 'Winner row'), g3w = group('st3_badge', 'First place badge'), g3s = group('st3_stickers', 'Stickers');
const rowY = 1330;
const b3 = board({
  id: 'strutly_3', name: 'A new race every morning', bg: ORANGE,
  elements: [
    vec({ id: 'st3_rays', name: 'Sunburst', lib: 'decor-sunburst', x: -1000, y: -400, w: 3200, h: 3200, fill: '#FF9A52', group: g3b }),
    device({ id: 'st3_phone', name: 'Phone', x: 190, y: 150, w: 850, h: phoneH(850), src: screen('results'), frameColor: INK, rot: -4, shadow: HARD(22, 0), group: g3p }),
    rect({ id: 'st3_row_card', name: 'Card', x: 40, y: rowY, w: 1126, h: 240, radius: 60, fill: YELLOW, stroke: INK, sw: 8, rot: -3, shadow: HARD(16), group: g3r }),
    text({ id: 'st3_row_rank', name: 'Rank (sample)', content: '1', x: 80, y: rowY + 54, w: 110, size: 120, font: 'Lilita One', color: INK, align: 'center', lh: 1.0, rot: -3, group: g3r }),
    art({ id: 'st3_row_avatar', name: 'Avatar', src: cartoon('avatar-ponytail'), x: 200, y: rowY + 36, w: 168, rot: -3, group: g3r }),
    text({ id: 'st3_row_name', name: 'Name (sample)', content: 'You', x: 396, y: rowY + 44, w: 300, size: 76, font: 'Baloo 2', weight: 800, color: INK, lh: 1.0, rot: -3, group: g3r }),
    text({ id: 'st3_row_handle', name: 'Handle (sample)', content: '@maya', x: 398, y: rowY + 128, w: 300, size: 46, font: 'Baloo 2', weight: 600, color: '#5C5560', lh: 1.0, rot: -3, group: g3r }),
    text({ id: 'st3_row_steps', name: 'Steps (sample)', content: '18,204', x: 690, y: rowY + 32, w: 420, size: 112, font: 'Lilita One', color: INK, align: 'right', lh: 1.0, rot: -3, group: g3r }),
    text({ id: 'st3_row_unit', name: 'Steps label', content: 'steps', x: 690, y: rowY + 146, w: 412, size: 44, font: 'Baloo 2', weight: 700, color: '#5C5560', align: 'right', lh: 1.0, rot: -3, group: g3r }),
    image({ id: 'st3_crown', name: 'Crown', src: comic('crown'), x: 770, y: 50, w: 360, h: 316, rot: 14, shadow: HARD(10), group: g3w }),
    headline({ id: 'st3_first', name: 'Place (sample)', content: '1st', x: 790, y: 300, w: 380, size: 230, align: 'center', rot: 10, group: g3w }),
    image({ id: 'st3_cap', name: 'Cap sticker', src: comic('cap'), x: -10, y: 720, w: 330, h: 196, rot: -16, shadow: HARD(10), group: g3s }),
    image({ id: 'st3_shoe', name: 'Sneaker sticker', src: comic('sneaker'), x: 830, y: 1820, w: 400, h: 249, rot: -12, shadow: HARD(10), group: g3s }),
    headline({ id: 'st3_title', name: 'Title', content: 'New race\nevery morning', x: 30, y: 2080, w: 1146, size: 176, align: 'center', group: g3h }),
  ],
});

// =========================================================== board 4: closet
const g4s = group('st4_sky', 'Sky'), g4h = group('st4_head', 'Headline'), g4d = group('st4_desert', 'Desert'), g4p = group('st4_phone', 'Phone'), g4k = group('st4_stickers', 'Stickers');
const b4 = board({
  id: 'strutly_4', name: 'Dress up your walker', bg: SKY,
  elements: [
    cloud('st4_cloud_a', -140, 760, 380, 'decor-puffy-cloud-long', { group: g4s }),
    mesas(3, 'st4_mesas', g4d),
    sand(3, 'st4_sand', g4d),
    headline({ id: 'st4_title', name: 'Title', content: 'Dress up\nyour walker', x: 40, y: 96, w: 1126, size: 176, align: 'center', group: g4h }),
    device({ id: 'st4_phone', name: 'Phone', x: 330, y: 820, w: 820, h: phoneH(820), src: screen('closet'), frameColor: INK, shadow: HARD(22, 0), group: g4p }),
    vec({ id: 'st4_shadow', name: 'Walker shadow', lib: 'shape-pill', x: 40, y: 2470, w: 440, h: 70, fill: 'rgba(23,23,28,0.22)', stroke: INK, sw: 0, group: g4p }),
    art({ id: 'st4_walker', name: 'Walker, waving', src: cartoon('wave'), x: 70, y: 1180, h: 1340, group: g4p }),
    image({ id: 'st4_tee', name: 'Tee sticker', src: comic('tee'), x: 30, y: 640, w: 330, h: 299, rot: -12, shadow: HARD(10), group: g4k }),
    image({ id: 'st4_shades', name: 'Sunglasses sticker', src: comic('shades'), x: 780, y: 620, w: 400, h: 131, rot: 10, shadow: HARD(10), group: g4k }),
    image({ id: 'st4_hat', name: 'Bucket hat sticker', src: comic('bucket-hat'), x: 860, y: 1820, w: 330, h: 222, rot: 12, shadow: HARD(10), group: g4k }),
    image({ id: 'st4_shoe', name: 'Sneaker sticker', src: comic('sneaker'), x: 690, y: 2260, w: 440, h: 274, rot: -8, shadow: HARD(10), group: g4k }),
  ],
});

// =========================================================== board 5: weekly league (yellow)
const g5b = group('st5_bg', 'Background'), g5h = group('st5_head', 'Headline'), g5p = group('st5_podium', 'Podium'), g5w = group('st5_walkers', 'Walkers'), g5c = group('st5_confetti', 'Confetti');
const podY = 1880;
const block = (id, name, x, w, h, fill, num) => [
  rect({ id: id + '_block', name: name + ' block', x, y: podY + (620 - h), w, h: h + 60, radius: 30, fill, stroke: INK, sw: 8, group: g5p }),
  headline({ id: id + '_num', name: name + ' number', content: num, x, y: podY + (620 - h) + 26, w, size: 190, align: 'center', shadowY: 10, group: g5p }),
];
const spark = (id, x, y, s, fill, rot = 0) => vec({ id, name: 'Sparkle', lib: 'star-sparkle4-fat', x, y, w: s, h: s, fill, stroke: INK, sw: 5, rot, group: g5c });
const b5 = board({
  id: 'strutly_5', name: 'Win the weekly league', bg: YELLOW,
  elements: [
    vec({ id: 'st5_rays', name: 'Sunburst', lib: 'decor-sunburst', x: -1000, y: -700, w: 3200, h: 3200, fill: '#FFE27A', group: g5b }),
    headline({ id: 'st5_title', name: 'Title', content: 'Win the\nweekly league', x: 30, y: 96, w: 1146, size: 176, align: 'center', group: g5h }),
    rect({ id: 'st5_chip', name: 'League chip', x: 343, y: 520, w: 520, h: 100, radius: 50, fill: '#FFFFFF', stroke: INK, sw: 7, shadow: HARD(10), group: g5h }),
    text({ id: 'st5_chip_text', name: 'League chip text (sample)', content: 'Gold league', x: 343, y: 527, w: 520, size: 58, font: 'Baloo 2', weight: 800, align: 'center', h: 88, group: g5h }),
    spark('st5_spark_1', 110, 760, 130, '#FFFFFF', -10),
    spark('st5_spark_2', 960, 980, 150, PINK, 12),
    spark('st5_spark_3', 1010, 720, 90, MINT, 0),
    spark('st5_spark_4', 220, 1130, 100, BLUE, 8),
    spark('st5_spark_5', 470, 700, 70, '#FFFFFF', 20),
    art({ id: 'st5_walker_2', name: 'Second place', src: cartoon('wave'), x: 100, y: podY + 160 - 820 + 8, h: 820, group: g5w }),
    art({ id: 'st5_walker_3', name: 'Third place', src: cartoon('walk-headphones'), x: 830, y: podY + 260 - 740 + 8, h: 740, group: g5w }),
    art({ id: 'st5_walker_1', name: 'First place', src: cartoon('fist-pump'), x: 330, y: podY + 20 - 860 - 20, h: 860, group: g5w }),
    image({ id: 'st5_trophy', name: 'Trophy sticker', src: comic('trophy'), x: 640, y: 760, w: 320, h: 321, rot: 8, shadow: HARD(12), group: g5w }),
    ...block('st5_p2', 'Second', 40, 380, 460, BLUE, '2'),
    ...block('st5_p3', 'Third', 786, 380, 360, MINT, '3'),
    ...block('st5_p1', 'First', 403, 400, 600, PURPLE, '1'),
  ],
});

// =========================================================== board 6: crew
const g6s = group('st6_sky', 'Sky'), g6h = group('st6_head', 'Headline'), g6d = group('st6_desert', 'Desert'), g6p = group('st6_phone', 'Phone'), g6c = group('st6_chat', 'Chat'), g6i = group('st6_invite', 'Invite button');
const bubble = (id, x, y, w, h, msg, av, side, fill) => {
  const g = group(id, 'Message');
  const avX = side === 'left' ? x - 170 : x + w + 20;
  return [
    rect({ id: id + '_bubble', name: 'Bubble', x, y, w, h, radius: 54, fill, stroke: INK, sw: 7, shadow: HARD(12), group: g }),
    text({ id: id + '_text', name: 'Message (sample)', content: msg, x: x + 40, y: y + 22, w: w - 80, size: 54, font: 'Baloo 2', weight: 800, color: INK, lh: 1.1, h: h - 44, group: g }),
    art({ id: id + '_avatar', name: 'Avatar', src: cartoon('avatar-' + av), x: avX, y: y + h - 150, w: 150, group: g }),
  ];
};
const b6 = board({
  id: 'strutly_6', name: 'Bring your whole crew', bg: SKY,
  elements: [
    cloud('st6_cloud_a', 860, 820, 360, 'decor-puffy-cloud', { group: g6s }),
    mesas(5, 'st6_mesas', g6d),
    sand(5, 'st6_sand', g6d),
    headline({ id: 'st6_title', name: 'Title', content: 'Bring your\nwhole crew', x: 40, y: 96, w: 1126, size: 176, align: 'center', group: g6h }),
    rect({ id: 'st6_btn', name: 'Button', x: 333, y: 512, w: 540, h: 112, radius: 56, fill: ORANGE, stroke: INK, sw: 7, shadow: HARD(10), group: g6i }),
    text({ id: 'st6_btn_text', name: 'Button label', content: 'Invite friends', x: 333, y: 522, w: 540, size: 60, font: 'Baloo 2', weight: 800, color: INK, align: 'center', h: 92, group: g6i }),
    device({ id: 'st6_phone', name: 'Phone', x: 330, y: 740, w: 800, h: phoneH(800), src: screen('crew'), frameColor: INK, rot: 4, shadow: HARD(22, 0), group: g6p }),
    ...bubble('st6_msg_1', 220, 1000, 560, 160, 'Catch me if\nyou can!', 'cap', 'left', '#FFFFFF'),
    ...bubble('st6_msg_2', 330, 1300, 540, 160, 'Rematch at\nsunrise?', 'shades', 'right', YELLOW),
    art({ id: 'st6_walker_1', name: 'Walker, ponytail', src: cartoon('ponytail-walk'), x: -40, y: 1930, h: 660, group: g6d }),
    art({ id: 'st6_walker_2', name: 'Walker, headphones', src: cartoon('walk-headphones'), x: 400, y: 1960, h: 640, group: g6d }),
  ],
});

writeTemplate('strutly-steps', {
  id: 'template_strutly_steps',
  name: 'Strutly Step Races',
  description: 'App Store & Play Store screenshots for a step counter, walking challenge or fitness game app. Bold sticker headlines on sky blue, cartoon walkers racing across a desert, comic stickers and pop-out race cards. Six boards: a hero, a race card over the home screen, daily results, a closet, a weekly league podium and an invite screen. The walkers, avatars and stickers are in the Images palette (Cartoon people, Comic stickers), and the clouds, mesas and sand are editable shapes. Step counts, places, names, handles, the league and the messages are samples, marked in the layer names. The walkers, stickers and the screens in the phones are pictures: swap them for your own.',
  previewImage: '/data/projects/previews/strutly-steps.jpg',
  timestamp: '2026-12-02T00:00:00.000Z',
  projectData: [b1, b2, b3, b4, b5, b6],
});
