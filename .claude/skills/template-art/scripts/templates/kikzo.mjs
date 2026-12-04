// Kikzo Football Quiz: 6 boards. node kikzo.mjs
import { text, rect, circle, vec, art, device, board, group, phoneH, spin, writeTemplate } from './lib.mjs';

const LIME = '#B8FF3C', WHITE = '#FFFFFF', INK = '#0B110D', DEEP = '#04260F';
const CLEAR = 'rgba(255,255,255,0)'; // an outline-only ring (fillOpacity 0 counts as unset in the renderer)
const BG = { color1: '#108C42', color2: '#04331A', angle: 180 };
const SH = (a = 0.4, y = 34, b = 70) => ({ x: 0, y, blur: b, color: `rgba(0,25,10,${a})` });
const screen = (n) => `/data/projects/kikzo-screen-${n}.png`;
const player = (n) => `/elements/images/mascots/mascot-footballer-${n}.png`;
const obj = (n) => `/elements/images/objects/object-${n}.png`;

// The stadium: floodlights, light beams, mown stripes and the centre circle, all editable shapes.
const stadium = (p, o = {}) => {
  const g = group(p + '_stadium', 'Stadium');
  const cy = o.circleY ?? 2260;
  return [
    circle({ id: p + '_light_l', name: 'Floodlight', x: -300, y: -320, w: 760, h: 760, fill: WHITE, blur: 170, opacity: 0.2, group: g }),
    circle({ id: p + '_light_r', name: 'Floodlight', x: 746, y: -320, w: 760, h: 760, fill: WHITE, blur: 170, opacity: 0.2, group: g }),
    rect({ id: p + '_beam_l', name: 'Light beam', x: 120, y: -300, w: 170, h: 1700, fill: WHITE, blur: 50, opacity: 0.07, rot: -24, group: g }),
    rect({ id: p + '_beam_r', name: 'Light beam', x: 916, y: -300, w: 170, h: 1700, fill: WHITE, blur: 50, opacity: 0.07, rot: 24, group: g }),
    ...[0, 1, 2, 3, 4, 5].map((i) => rect({ id: `${p}_stripe_${i}`, name: 'Pitch stripe', x: -60, y: 1060 + i * 260, w: 1326, h: 130, fill: WHITE, opacity: 0.035, group: g })),
    circle({ id: p + '_glow', name: 'Glow', x: o.glowX ?? 200, y: o.glowY ?? 1100, w: 900, h: 900, fill: LIME, blur: 220, opacity: 0.22, group: g }),
    circle({ id: p + '_circle', name: 'Centre circle', x: 103, y: cy, w: 1000, h: 300, fill: CLEAR, stroke: WHITE, sw: 8, opacity: 0.22, group: g }),
    rect({ id: p + '_halfway', name: 'Halfway line', x: -40, y: cy + 146, w: 1286, h: 8, fill: WHITE, opacity: 0.22, group: g }),
  ];
};

// Two-line slanted Anton headline: white, then lime, with a dark outline and a hard drop.
const headline = (p, l1, l2, o = {}) => {
  const g = group(p + '_head', 'Headline');
  const size = o.size || 230, y = o.y ?? 110;
  const style = { font: 'Anton', weight: 400, size, lh: 1.0, align: 'center', x: 30, w: 1146, outline: { color: '#063A1C', width: 12 }, shadow: { x: 0, y: 16, blur: 0, color: DEEP }, group: g };
  const els = [
    text({ id: p + '_title', name: o.sample ? 'Title (sample)' : 'Title', content: l1, y, color: WHITE, ...style }),
    text({ id: p + '_title_2', name: 'Title, second colour', content: l2, y: y + Math.round(size * 1.0), color: LIME, ...style }),
  ];
  if (o.sub) els.push(text({ id: p + '_sub', name: o.subSample ? 'Subtitle (sample)' : 'Subtitle', content: o.sub, x: 60, y: y + Math.round(size * 2.1), w: 1086, size: 64, font: 'Permanent Marker', weight: 400, color: WHITE, align: 'center', lh: 1.1, shadow: { x: 0, y: 6, blur: 0, color: DEEP }, group: g }));
  return spin(els, 603, y + size, o.rot ?? -4);
};

const phone = (id, n, x, y, w, g, rot = 0) => device({ id, name: 'Phone', x, y, w, h: phoneH(w), src: screen(n), frameColor: '#3FD66B', rot, shadow: SH(0.45, 40, 90), group: g });
const prop = (id, name, src, x, y, w, g, o = {}) => art({ id, name, src, x, y, w, rot: o.rot || 0, blur: o.blur, opacity: o.opacity, shadow: o.shadow ?? SH(0.35, 26, 50), group: g });
const spark = (id, x, y, s, g, fill = LIME, rot = 0) => vec({ id, name: 'Sparkle', lib: 'star-sparkle4', x, y, w: s, h: s, fill, rot, group: g });

// =========================================================== board 1: prove you know ball
const g1p = group('kz1_phone', 'Phone'), g1c = group('kz1_player', 'Player and ball');
const b1 = board({
  id: 'kikzo_1', name: 'Prove you know ball', bg: '#0B6A32', gradient: BG,
  elements: [
    ...stadium('kz1', { glowX: 300, glowY: 1300 }),
    ...headline('kz1', 'PROVE YOU', 'KNOW BALL', { sub: 'Football trivia for real fans' }),
    phone('kz1_phone', 'quiz', 90, 1100, 700, g1p, -6),
    vec({ id: 'kz1_burst', name: 'Burst', lib: 'shape-burst-20', x: 70, y: 760, w: 330, h: 330, fill: LIME, rot: -12, shadow: { x: 0, y: 12, blur: 0, color: DEEP }, group: g1p }),
    text({ id: 'kz1_burst_text', name: 'Points (sample)', content: '+20 XP', x: 70, y: 872, w: 330, size: 84, font: 'Anton', weight: 400, color: INK, align: 'center', lh: 1.0, rot: -12, group: g1p }),
    prop('kz1_ball_far', 'Ball', obj('soccer-ball'), 960, 790, 200, g1c, { rot: 20, blur: 3 }),
    prop('kz1_player', 'Player', player('point'), 456, 1150, 760, g1c),
    prop('kz1_ball', 'Ball', obj('soccer-ball'), -70, 2250, 380, g1c, { rot: -10 }),
    spark('kz1_spark_1', 60, 760, 80, g1c, LIME, -10),
    spark('kz1_spark_2', 1090, 1240, 60, g1c, WHITE),
  ],
});

// =========================================================== board 2: beat your mates
const g2p = group('kz2_phone', 'Phone'), g2o = group('kz2_props', 'Cards, ball and whistle');
const b2 = board({
  id: 'kikzo_2', name: 'Beat your mates', bg: '#0B6A32', gradient: BG,
  elements: [
    ...stadium('kz2', { glowX: 150, glowY: 1200 }),
    ...headline('kz2', 'BEAT YOUR', 'MATES', { sub: 'or play solo against the clock' }),
    phone('kz2_phone', 'duel', 223, 860, 760, g2p),
    prop('kz2_cards', 'Referee cards', obj('referee-cards'), -50, 760, 380, g2o, { rot: -16 }),
    prop('kz2_ball', 'Ball', obj('soccer-ball'), 900, 2160, 330, g2o, { rot: 16 }),
    prop('kz2_whistle', 'Whistle', obj('whistle'), -30, 2240, 360, g2o, { rot: -8 }),
    spark('kz2_spark_1', 1080, 900, 80, g2o, LIME, 10),
    spark('kz2_spark_2', 90, 1400, 56, g2o, WHITE),
  ],
});

// =========================================================== board 3: 800+ levels
const g3p = group('kz3_phone', 'Phone'), g3c = group('kz3_player', 'Player and boot');
const b3 = board({
  id: 'kikzo_3', name: '800+ levels', bg: '#0B6A32', gradient: BG,
  elements: [
    ...stadium('kz3', { glowX: 400, glowY: 1500 }),
    ...headline('kz3', '800+', 'LEVELS', { sample: true, sub: 'From easy to legend' }),
    phone('kz3_phone', 'levels', 130, 860, 740, g3p, -4),
    prop('kz3_boot', 'Golden boot', obj('golden-boot'), 30, 2060, 440, g3c, { rot: -6 }),
    prop('kz3_player', 'Player', player('cheer'), 610, 1440, 600, g3c),
    spark('kz3_spark_1', 1060, 1000, 90, g3c, LIME, 10),
    spark('kz3_spark_2', 990, 1300, 50, g3c, WHITE),
    spark('kz3_spark_3', 80, 1900, 60, g3c, WHITE, -10),
  ],
});

// =========================================================== board 4: track your stats
const g4p = group('kz4_phone', 'Phone'), g4c = group('kz4_player', 'Player'), g4r = group('kz4_result', 'Result card');
const result = (x, y, rot) => {
  const w = 980, h = 230;
  return spin([
    rect({ id: 'kz4_res_bg', name: 'Card', x, y, w, h, radius: 50, fill: '#101914', stroke: LIME, sw: 5, shadow: SH(0.5, 30, 60), group: g4r }),
    rect({ id: 'kz4_res_tag', name: 'Result tag', x: x + 44, y: y + 40, w: 200, h: 70, radius: 20, fill: LIME, group: g4r }),
    text({ id: 'kz4_res_tag_text', name: 'Result', content: 'WIN', x: x + 44, y: y + 47, w: 200, size: 56, font: 'Anton', weight: 400, color: INK, align: 'center', lh: 1.0, group: g4r }),
    text({ id: 'kz4_res_vs', name: 'Opponent (sample)', content: 'vs Rico_7', x: x + 44, y: y + 136, w: 420, size: 48, font: 'Oswald', weight: 600, color: '#B7C4BB', lh: 1.0, group: g4r }),
    text({ id: 'kz4_res_score', name: 'Score (sample)', content: '3 - 1', x: x + 470, y: y + 34, w: 460, size: 150, font: 'Anton', weight: 400, color: WHITE, align: 'right', lh: 1.0, group: g4r }),
  ], x + w / 2, y + h / 2, rot);
};
const b4 = board({
  id: 'kikzo_4', name: 'Track your stats', bg: '#0B6A32', gradient: BG,
  elements: [
    ...stadium('kz4', { glowX: -100, glowY: 1500 }),
    ...headline('kz4', 'TRACK YOUR', 'STATS', { sub: 'Every win, streak and rating' }),
    phone('kz4_phone', 'profile', 410, 860, 730, g4p, 4),
    prop('kz4_player', 'Player', player('fist'), -20, 1240, 470, g4c),
    ...result(110, 2240, -3),
    spark('kz4_spark_1', 330, 1000, 80, g4c, LIME, -10),
    spark('kz4_spark_2', 1110, 1900, 56, g4c, WHITE),
  ],
});

// =========================================================== board 5: daily challenge
const g5p = group('kz5_phone', 'Phone'), g5c = group('kz5_extras', 'Player, whistle and streak');
const b5 = board({
  id: 'kikzo_5', name: 'Daily challenge', bg: '#0B6A32', gradient: BG,
  elements: [
    ...stadium('kz5', { glowX: 300, glowY: 1300 }),
    ...headline('kz5', 'DAILY', 'CHALLENGE', { sub: '5 new questions every day', subSample: true }),
    phone('kz5_phone', 'daily', 300, 860, 740, g5p, 3),
    prop('kz5_whistle', 'Whistle', obj('whistle'), 880, 740, 310, g5c, { rot: 14 }),
    prop('kz5_player', 'Player', player('rival-wave'), -60, 1560, 560, g5c),
    rect({ id: 'kz5_streak_bg', name: 'Streak chip', x: 700, y: 2380, w: 440, h: 120, radius: 60, fill: '#FF8A1F', gradient: { color1: '#FFB23C', color2: '#FF6A1A', angle: 90 }, rot: -4, shadow: SH(0.45, 20, 40), group: g5c }),
    text({ id: 'kz5_streak_text', name: 'Streak (sample)', content: '4 DAY STREAK', x: 700, y: 2398, w: 440, size: 70, font: 'Anton', weight: 400, color: WHITE, align: 'center', lh: 1.0, rot: -4, group: g5c }),
    spark('kz5_spark_1', 120, 1300, 80, g5c, LIME, -10),
    spark('kz5_spark_2', 1090, 1250, 56, g5c, WHITE),
  ],
});

// =========================================================== board 6: climb the league
const g6p = group('kz6_phone', 'Phone'), g6o = group('kz6_props', 'Player and trophies');
const b6 = board({
  id: 'kikzo_6', name: 'Climb the league', bg: '#0B6A32', gradient: BG,
  elements: [
    ...stadium('kz6', { glowX: 150, glowY: 1300 }),
    ...headline('kz6', 'CLIMB THE', 'LEAGUE', { sub: 'New tables every Monday' }),
    phone('kz6_phone', 'league', 96, 860, 720, g6p, -3),
    prop('kz6_player', 'Player', player('ready'), 770, 1320, 450, g6o),
    prop('kz6_trophy', 'Trophy', obj('trophy'), 0, 2170, 300, g6o, { rot: -8 }),
    prop('kz6_boot', 'Golden boot', obj('golden-boot'), 790, 2200, 380, g6o, { rot: 6 }),
    spark('kz6_spark_1', 80, 1050, 80, g6o, LIME, -10),
    spark('kz6_spark_2', 1100, 1000, 56, g6o, WHITE),
  ],
});

writeTemplate('kikzo-football', {
  id: 'template_kikzo_football',
  name: 'Kikzo Football Quiz',
  description: 'App Store & Play Store screenshots for a football quiz, soccer trivia, sports game or fantasy league app. Slanted Anton headlines in white and lime with a hard shadow, a stadium of editable shapes (floodlights, light beams, mown stripes, the centre circle), dark game screens in green phones and glossy 3D art: a cartoon footballer in blue and his rival in red, a classic ball, a golden boot, referee cards and a whistle. Six boards: a hero with the player pointing at a quiz, a duel, an 800+ level path with a cheering player, a stats profile with a result card, a daily challenge with a streak chip and a league table. The players are in the Images palette (Mascots) and the props in 3D objects; the stadium, headlines, result card and streak chip are editable. The level count, score, opponent and streak are samples, marked in the layer names, and the screens in the phones are pictures: swap them for your own.',
  previewImage: '/data/projects/previews/kikzo-football.jpg',
  timestamp: '2026-12-04T00:00:00.000Z',
  projectData: [b1, b2, b3, b4, b5, b6],
});
