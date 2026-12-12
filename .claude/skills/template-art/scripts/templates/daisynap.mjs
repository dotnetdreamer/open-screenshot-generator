// Daisynap Screen Time: 5 boards. node daisynap.mjs
// Bright blue boards with headlines in rounded Nunito and one hand-lettered word in Gochi Hand per
// line, and big phones: a napping phone mascot in a daisy meadow with app icons floating round a
// phone, a blocked app with a blue 3D hand making a peace sign, a stack of rule cards under a blue
// 3D hand with a star wand, a photo proof screen with a time reward badge and a to-do note, and a
// time-out timer with frosted unlock chips. The badges, chips, cards, the note and the meadow's
// headline are shapes and text; the mascot, hands, meadow, app icons and padlock are pictures in
// the Images palette.
import { text, rect, circle, vec, image, art, device, board, group, phoneH, spin, writeTemplate } from './lib.mjs';

const WHITE = '#FFFFFF', INK = '#14213D', GREEN = '#2BD46F';
const SANS = 'Nunito', HAND = 'Gochi Hand';
const BLUE = '#0A70F8';
const BLUE_BG = { color1: '#0B88FF', color2: '#0358F2', angle: 180 };
const FRAME = '#1B1F2A';
const SH = (a = 0.25, y = 30, b = 70) => ({ x: 0, y, blur: b, color: `rgba(4,30,110,${a})` });
const screen = (n) => `/data/projects/daisynap-screen-${n}.jpg`;
const cardPic = (n) => `/data/projects/daisynap-card-${n}.jpg`;
const obj = (n) => `/elements/images/objects/object-${n}.png`;
const masc = (n) => `/elements/images/mascots/mascot-${n}.png`;

// ------------------------------------------------------------- type
// Advance widths per px of size, read with measureText from Chromium (Nunito 800, Gochi Hand 400).
const ADV = {
  [SANS]: { Put: 1.649, 'your phone': 5.3285, Mute: 2.4134, 'that eat up': 5.2436, your: 2.1122, 'Build your': 4.8812, or: 1.0009, 'Earn more': 4.8756, time: 2.1252, 'Make it': 3.4816, to: 0.9879, ' ': 0.2785 },
  [HAND]: { down: 2.355, apps: 1.9077, day: 1.6333, 'own rules': 3.9336, 'use ours': 3.3008, phone: 2.5396, 'with habits': 4.7871, harder: 2.9023, 'give in': 2.6714, ' ': 0.2368 },
};
// A text box centres its lines, so a line's baseline sits (ascent - descent) / 2 of the font's own
// box below the box's middle: 0.329 em for Nunito, 0.1815 em for Gochi Hand.
const MID_TO_BASE = { [SANS]: 0.329, [HAND]: 0.1815 };
const TRACK = { [SANS]: -0.025, [HAND]: 0.03 }; // letter spacing, in em
const S_HEAD = 122, S_HAND = 165;

// One headline line made of segments [font, words, size], centred on cx, its baseline at base.
// Each segment is its own text layer so the hand-lettered word keeps its font.
const headLine = (id, g, segs, base, cx = 603) => {
  const width = ([f, t, s]) => ADV[f][t] * s + TRACK[f] * s * t.length;
  const gap = (i) => ADV[segs[i][0]][' '] * segs[i][2];
  const total = segs.reduce((a, sg, i) => a + width(sg) + (i < segs.length - 1 ? gap(i) : 0), 0);
  let x = cx - total / 2;
  return segs.map((sg, i) => {
    const [f, t, s] = sg, w = width(sg), H = Math.ceil(s * 1.5);
    const el = text({
      id: `${id}_${i + 1}`, name: f === HAND ? 'Headline, hand lettered' : 'Headline', content: t, font: f, weight: f === HAND ? 400 : 800,
      size: s, lh: 1, color: WHITE, x: x - 2, y: base - MID_TO_BASE[f] * s - H / 2, w: w + 64, h: H, ls: Math.round(TRACK[f] * s * 0.3 * 100) / 100, group: g,
      ...(f === HAND ? { outline: { color: WHITE, width: 4 } } : {}),
    });
    x += w + (i < segs.length - 1 ? gap(i) : 0);
    return el;
  });
};
const label = (id, g, content, base = 222, name = 'Label') => text({ id, name, content, font: SANS, weight: 800, size: 56, lh: 1, color: 'rgba(255,255,255,0.72)', align: 'center', x: 103, y: base - MID_TO_BASE[SANS] * 56 - 42, w: 1000, h: 84, group: g });

// A phone whose screen keeps the 1206 x 2622 shape.
const phone = (id, x, y, w, src, g, extra = {}) => device({ id, name: 'Phone', x, y, w, h: phoneH(w), src, frameColor: FRAME, shadow: extra.shadow || SH(0.3, 40, 90), group: g, rot: extra.rot || 0 });

// ------------------------------------------------------------- small shapes
const LOCK = 'M5 10.5h14v10.5H5z M8.3 10.5V8a3.7 3.7 0 0 1 7.4 0v2.5';
const lockIcon = (id, g, x, y, s) => [
  rect({ id: id + '_body', name: 'Lock', x: x + s * 0.21, y: y + s * 0.44, w: s * 0.58, h: s * 0.44, radius: s * 0.11, fill: WHITE, group: g }),
  vec({ id: id + '_hasp', name: 'Lock', path: 'M8.3 10.6V8a3.7 3.7 0 0 1 7.4 0v2.6', viewBox: '0 0 24 24', strokeOnly: true, baseStroke: 2.4, sw: (2.4 * s) / 24, fill: WHITE, x, y, w: s, h: s, group: g }),
];
const STAR = 'M50 4 L61.8 35.6 L95.6 37.1 L69 58.1 L78.2 90.6 L50 72 L21.8 90.6 L31 58.1 L4.4 37.1 L38.2 35.6 Z';
const stars = (id, g, cx, y, s, gap = 8) => [0, 1, 2, 3, 4].map((i) => vec({ id: `${id}_${i + 1}`, name: 'Star', path: STAR, viewBox: '0 0 100 100', x: cx - (5 * s + 4 * gap) / 2 + i * (s + gap), y, w: s, h: s, fill: '#FFD84D', group: g }));
const laurelPair = (id, g, x0, x1, y, h) => [
  vec({ id: id + '_l', name: 'Laurel', lib: 'laurel-bold-left', x: x0, y, w: h * 0.4, h, fill: WHITE, group: g }),
  vec({ id: id + '_r', name: 'Laurel', lib: 'laurel-bold-right', x: x1 - h * 0.4, y, w: h * 0.4, h, fill: WHITE, group: g }),
];
const frost = (o) => rect({ fill: 'rgba(255,255,255,0.2)', stroke: 'rgba(255,255,255,0.55)', sw: 3, ...o });

// =========================================================== board 1: put down your phone
// Two badges, the headline, app icons floating round a phone, and the mascot napping in a meadow
// that runs across the board's foot. The meadow is drawn three boards wide and shows its middle,
// so wider boards crop its sides instead of its top.
const g1b = group('dn1_badges', 'Badges'), g1h = group('dn1_head', 'Headline'), g1p = group('dn1_phone', 'Phone and app icons');
const b1 = board({
  id: 'daisynap_1', name: 'Put down your phone', bg: BLUE, gradient: BLUE_BG,
  elements: [
    ...laurelPair('dn1_rate_laurel', g1b, 150, 440, 140, 160),
    text({ id: 'dn1_rate', name: 'Rating (sample)', content: '4.8', font: SANS, weight: 900, size: 64, lh: 1, color: WHITE, align: 'center', x: 195, y: 150, w: 200, h: 80, group: g1b }),
    ...stars('dn1_rate_star', g1b, 295, 232, 24, 5),
    text({ id: 'dn1_rate_note', name: 'Ratings count (sample)', content: '12K ratings', font: SANS, weight: 700, size: 24, lh: 1, color: 'rgba(255,255,255,0.8)', align: 'center', x: 195, y: 260, w: 200, h: 34, group: g1b }),
    ...laurelPair('dn1_love_laurel', g1b, 530, 1110, 140, 160),
    text({ id: 'dn1_love', name: 'Badge title (sample)', content: 'Loved by 1M+', font: SANS, weight: 900, size: 58, lh: 1, color: WHITE, align: 'center', x: 590, y: 160, w: 460, h: 80, group: g1b }),
    text({ id: 'dn1_love_note', name: 'Badge text', content: 'people who nap more', font: SANS, weight: 700, size: 26, lh: 1, color: 'rgba(255,255,255,0.8)', align: 'center', x: 600, y: 238, w: 440, h: 36, group: g1b }),
    ...headLine('dn1_l1', g1h, [[SANS, 'Put', 175], [HAND, 'down', 165]], 608),
    ...headLine('dn1_l2', g1h, [[SANS, 'your phone', 175]], 788),
    // app icons: two behind the phone, two in front, two at the sides
    art({ id: 'dn1_icon_globe', name: 'App icon (3D picture)', src: obj('app-globe'), x: 120, y: 980, w: 190, rot: -12, group: g1p }),
    art({ id: 'dn1_icon_gallery', name: 'App icon (3D picture)', src: obj('app-gallery'), x: 352, y: 1040, w: 170, rot: 8, group: g1p }),
    art({ id: 'dn1_icon_heart', name: 'App icon (3D picture)', src: obj('app-heart'), x: 890, y: 880, w: 190, rot: 10, group: g1p }),
    art({ id: 'dn1_icon_hash', name: 'App icon (3D picture)', src: obj('app-hash'), x: 1100, y: 950, w: 160, rot: -8, group: g1p }),
    phone('dn1_phone', 150, 1150, 1000, screen('goal'), g1p, { rot: -3 }),
    art({ id: 'dn1_icon_questions', name: 'App icon (3D picture)', src: obj('app-questions'), x: 940, y: 1110, w: 210, rot: 6, group: g1p }),
    art({ id: 'dn1_icon_lens', name: 'App icon (3D picture)', src: obj('app-lens'), x: 190, y: 1210, w: 170, rot: -12, group: g1p }),
    image({ id: 'dn1_meadow', name: 'Meadow (3D picture)', src: obj('daisy-meadow'), x: -1206, y: 2170, w: 3618, h: Math.round((3618 * 895) / 2600), fit: 'cover' }),
    circle({ id: 'dn1_mascot_shadow', name: 'Mascot shadow', x: 420, y: 2330, w: 400, h: 230, fill: 'rgba(20,80,10,0.32)', blur: 30 }),
    art({ id: 'dn1_mascot', name: 'Mascot (3D picture)', src: masc('phone-nap'), x: 392, y: 2120, w: 440 }),
  ],
});

// =========================================================== board 2: mute apps that eat up your day
// As in the reference, only the top of a full-size phone shows: a strip of the board's own blue
// covers it from the cut down (its gradient carries on the board's), and the button sits over the
// cut, its lower half on the blue. The strip is a band across the board, so on other sizes its
// top keeps to the same place on the phone. The blue hand rises at the corner, its peace sign over
// the button's end, and a second strip from the button's foot hides its forearm; its box stays
// inside the right edge, so iPads still centre the phone.
const g2h = group('dn2_head', 'Headline'), g2p = group('dn2_phone', 'Phone and hand');
const g2g = group('dn2_ground', 'Ground'), g2b = group('dn2_button', 'Button');
const CUT2 = 2410;
// The board's gradient at a height, so the strip under the cut matches the board behind it.
const bgAt = (y) => {
  const t = y / 2622, hex = (s) => [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16));
  const [a, b] = [hex(BLUE_BG.color1), hex(BLUE_BG.color2)];
  return '#' + a.map((v, i) => Math.round(v + (b[i] - v) * t).toString(16).padStart(2, '0')).join('').toUpperCase();
};
const b2 = board({
  id: 'daisynap_2', name: 'Mute apps that eat up your day', bg: BLUE, gradient: BLUE_BG,
  elements: [
    label('dn2_label', g2h, 'One-tap blocks'),
    ...headLine('dn2_l1', g2h, [[SANS, 'Mute', S_HEAD], [HAND, 'apps', S_HAND]], 404),
    ...headLine('dn2_l2', g2h, [[SANS, 'that eat up', S_HEAD]], 543),
    ...headLine('dn2_l3', g2h, [[SANS, 'your', S_HEAD], [HAND, 'day', S_HAND]], 682),
    vec({ id: 'dn2_underline', name: 'Underline', path: 'M2 14 C30 6 62 4 96 9 M84 4 L97 9 L88 16', viewBox: '0 0 100 20', strokeOnly: true, baseStroke: 3, sw: 7, fill: 'rgba(255,255,255,0.9)', x: 380, y: 738, w: 460, h: 40, group: g2h }),
    // a tight shadow: a wide soft one would stop at the cut and show a step there
    phone('dn2_phone', 88, 923, 1044, screen('blocked-full'), g2p, { shadow: SH(0.3, 10, 34) }),
    rect({ id: 'dn2_ground', name: 'Ground', x: 0, y: CUT2, w: 1206, h: 2622 - CUT2, fill: bgAt(2622), gradient: { color1: bgAt(CUT2), color2: bgAt(2622), angle: 180 }, group: g2g }),
    rect({ id: 'dn2_button_bg', name: 'Button', x: 100, y: 2258, w: 1024, h: 188, radius: 56, fill: '#1B1D24', group: g2b }),
    text({ id: 'dn2_button_text', name: 'Button text', content: 'Back home', font: SANS, weight: 800, size: 50, lh: 1, color: WHITE, align: 'center', x: 212, y: 2370 - MID_TO_BASE[SANS] * 50 - 38, w: 800, h: 76, group: g2b }),
    art({ id: 'dn2_hand', name: 'Peace sign hand (3D picture)', src: obj('glove-peace-from-right'), x: 835, y: 1945, w: 384, group: g2p }),
    vec({ id: 'dn2_motion', name: 'Motion lines', path: 'M30 6 C14 22 10 44 18 64 M52 24 C42 36 40 52 46 66', viewBox: '0 0 70 72', strokeOnly: true, baseStroke: 5, sw: 9, fill: '#4A90FF', x: 806, y: 2052, w: 90, h: 118, group: g2p }),
    // the forearm goes into the ground at the corner: a second strip over it from the button's foot
    rect({ id: 'dn2_ground_front', name: 'Ground', x: 0, y: 2447, w: 1206, h: 2622 - 2447, fill: bgAt(2622), gradient: { color1: bgAt(2447), color2: bgAt(2622), angle: 180 }, group: g2g }),
  ],
});

// =========================================================== board 3: build your own rules or use ours
// Four rule cards fanned down the board, each a frosted card over a picture with its time and name,
// a blue hand touching the first card with a star wand, and a short review at the foot.
const g3h = group('dn3_head', 'Headline'), g3c = group('dn3_cards', 'Rule cards'), g3q = group('dn3_quote', 'Review');
const ruleCard = (id, x, y, w, h, deg, pic, when, name, iconKind, opacity) => {
  const els = [
    image({ id: id + '_pic', name: 'Card picture', src: cardPic(pic), x, y, w, h, fit: 'cover', radius: 46, group: g3c }),
    rect({ id: id + '_glass', name: 'Card', x, y, w, h, radius: 46, fill: 'rgba(255,255,255,0.12)', stroke: 'rgba(255,255,255,0.5)', sw: 3, group: g3c }),
    // the time row's middle at 29% of the card's height and the name's at 67%, as on the reference cards
    ...(iconKind === 'lock' ? lockIcon(id + '_lock', g3c, x + 44, y + 0.29 * h - 25, 46) : [vec({ id: id + '_icon', name: 'Icon', path: 'M5 7h14M5 12h14M5 17h9', viewBox: '0 0 24 24', strokeOnly: true, baseStroke: 2.6, sw: 5, fill: WHITE, x: x + 44, y: y + 0.29 * h - 22, w: 44, h: 44, group: g3c })]),
    text({ id: id + '_when', name: 'Rule time (sample)', content: when, font: SANS, weight: 800, size: 44, lh: 1, color: WHITE, x: x + 104, y: y + 0.29 * h - 32, w: w - 140, h: 64, group: g3c }),
    text({ id: id + '_name', name: 'Rule name', content: name, font: SANS, weight: 900, size: 70, lh: 1, color: WHITE, x: x + 42, y: y + 0.67 * h - 50, w: w - 80, h: 100, group: g3c }),
  ];
  if (opacity != null) for (const e of els) e.opacity = opacity;
  return spin(els, x + w / 2, y + h / 2, deg);
};
const b3 = board({
  id: 'daisynap_3', name: 'Build your own rules or use ours', bg: BLUE, gradient: BLUE_BG,
  elements: [
    label('dn3_label', g3h, '50+ ready-made rules', 218, 'Label (sample)'),
    ...headLine('dn3_l1', g3h, [[SANS, 'Build your', S_HEAD]], 410),
    ...headLine('dn3_l2', g3h, [[HAND, 'own rules', S_HAND], [SANS, 'or', S_HEAD]], 552),
    ...headLine('dn3_l3', g3h, [[HAND, 'use ours', S_HAND]], 690),
    vec({ id: 'dn3_ring', name: 'Hand-drawn ring', path: 'M14 52 C6 26 52 8 104 8 C160 8 196 22 194 42 C192 62 150 78 96 78 C44 78 8 66 10 48 C12 36 30 26 58 20', viewBox: '0 0 200 86', strokeOnly: true, baseStroke: 3, sw: 7, fill: 'rgba(255,255,255,0.9)', x: 236, y: 566, w: 740, h: 176, group: g3h }),
    ...ruleCard('dn3_card4', 440, 1930, 780, 300, -8, 'rainbow', '15 min', 'Scroll stop', 'list', 0.55),
    ...ruleCard('dn3_card3', -70, 1680, 780, 320, 7, 'paint', '5 habits', 'Morning reset', 'list'),
    ...ruleCard('dn3_card2', 240, 1320, 760, 330, -7, 'neon', '2h', 'Focus block', 'lock'),
    ...ruleCard('dn3_card1', 190, 930, 820, 380, 0, 'night', '10 PM - 7 AM', 'Lights out', 'lock'),
    art({ id: 'dn3_wand', name: 'Hand with a star wand (3D picture)', src: obj('glove-wand'), x: 590, y: 800, w: 660, group: g3c }),
    text({ id: 'dn3_quote', name: 'Review (sample)', content: '“I read before bed now instead\nof scrolling. Love it!”', font: SANS, weight: 800, size: 54, lh: 1.25, color: WHITE, align: 'center', x: 83, y: 2252, w: 1040, h: 160, group: g3q }),
    circle({ id: 'dn3_avatar', name: 'Avatar', x: 470, y: 2452, w: 64, h: 64, fill: 'rgba(255,255,255,0.25)', stroke: 'rgba(255,255,255,0.6)', sw: 2, group: g3q }),
    text({ id: 'dn3_avatar_initials', name: 'Initials (sample)', content: 'RT', font: SANS, weight: 900, size: 26, lh: 1, color: WHITE, align: 'center', x: 470, y: 2464, w: 64, h: 40, group: g3q }),
    text({ id: 'dn3_name', name: 'Name (sample)', content: 'Rosa T.', font: SANS, weight: 800, size: 34, lh: 1, color: 'rgba(255,255,255,0.85)', x: 548, y: 2462, w: 300, h: 46, group: g3q }),
  ],
});

// =========================================================== board 4: earn more phone time with habits
// A photo proof screen, a reward badge popping out over its left edge, a smaller faded badge lower
// down, and a to-do note on paper running off the corner.
const g4h = group('dn4_head', 'Headline'), g4p = group('dn4_phone', 'Phone'), g4r = group('dn4_reward', 'Reward badge'), g4n = group('dn4_note', 'To-do note');
const note = spin([
  rect({ id: 'dn4_note_paper', name: 'Note paper', x: 560, y: 2150, w: 700, h: 640, radius: 18, fill: '#FFF7E3', shadow: SH(0.3, 24, 60), group: g4n }),
  text({ id: 'dn4_note_title', name: 'Note title', content: 'Today', font: HAND, weight: 400, size: 64, lh: 1, color: '#3B3F4A', x: 610, y: 2186, w: 400, h: 90, group: g4n }),
  text({ id: 'dn4_note_list', name: 'To-do list (sample)', content: '- Morning jog\n- Read 20 pages\n- Water the plants\n- Call grandma', font: HAND, weight: 400, size: 50, lh: 1.28, color: '#4A4F5C', x: 612, y: 2290, w: 600, h: 290, group: g4n }),
], 910, 2470, 8);
const b4 = board({
  id: 'daisynap_4', name: 'Earn more phone time with habits', bg: BLUE, gradient: BLUE_BG,
  elements: [
    label('dn4_label', g4h, 'Habits', 218),
    ...headLine('dn4_l1', g4h, [[SANS, 'Earn more', S_HEAD]], 398),
    ...headLine('dn4_l2', g4h, [[HAND, 'phone', S_HAND], [SANS, 'time', S_HEAD]], 535),
    ...headLine('dn4_l3', g4h, [[HAND, 'with habits', S_HAND]], 673),
    phone('dn4_phone', 70, 800, 1060, screen('proof'), g4p),
    ...spin([
      rect({ id: 'dn4_reward_bg', name: 'Badge', x: 40, y: 1350, w: 720, h: 210, radius: 105, fill: 'rgba(43,212,111,0.42)', stroke: 'rgba(190,255,190,0.75)', sw: 4, group: g4r }),
      art({ id: 'dn4_reward_check', name: 'Check (3D picture)', src: obj('check'), x: 14, y: 1340, w: 230, group: g4r }),
      text({ id: 'dn4_reward_text', name: 'Reward (sample)', content: '+10 min', font: SANS, weight: 900, size: 120, lh: 1, color: '#D8FFC2', x: 248, y: 1366, w: 500, h: 180, group: g4r }),
    ], 400, 1455, -3),
    rect({ id: 'dn4_bonus_bg', name: 'Badge', x: 830, y: 2080, w: 340, h: 120, radius: 60, fill: 'rgba(43,212,111,0.42)', stroke: 'rgba(190,255,190,0.7)', sw: 3, opacity: 0.8, group: g4r }),
    text({ id: 'dn4_bonus_text', name: 'Reward (sample)', content: '+25 min', font: SANS, weight: 900, size: 64, lh: 1, color: '#D8FFC2', align: 'center', x: 830, y: 2094, w: 340, h: 92, opacity: 0.8, group: g4r }),
    ...note,
  ],
});

// =========================================================== board 5: make it harder to give in
// A time-out timer whose phone fades into the board's blue, frosted unlock chips over the fade, and
// "And more" under them. The fade is a group of its own (see the skill's notes on fades).
const g5h = group('dn5_head', 'Headline'), g5p = group('dn5_phone', 'Phone'), g5f = group('dn5_fade', 'Fade'), g5c = group('dn5_chips', 'Unlock chips');
const chip = (id, x, y, w, glyph, words) => [
  frost({ id: id + '_bg', name: 'Chip', x, y, w, h: 128, radius: 64, group: g5c }),
  rect({ id: id + '_icon_bg', name: 'Chip icon', x: x + 26, y: y + 26, w: 76, h: 76, radius: 22, fill: 'rgba(255,255,255,0.9)', group: g5c }),
  text({ id: id + '_icon', name: 'Chip icon', content: glyph, font: SANS, weight: 900, size: glyph.length > 2 ? 26 : 34, lh: 1, color: '#1E6CF0', align: 'center', x: x + 26, y: y + 40, w: 76, h: 48, group: g5c }),
  text({ id: id + '_text', name: 'Unlock way', content: words, font: SANS, weight: 800, size: 48, lh: 1, color: WHITE, x: x + 122, y: y + 32, w: w - 140, h: 68, group: g5c }),
];
const b5 = board({
  id: 'daisynap_5', name: 'Make it harder to give in', bg: BLUE, gradient: BLUE_BG,
  elements: [
    label('dn5_label', g5h, 'Tough unlocks', 218),
    ...headLine('dn5_l1', g5h, [[SANS, 'Make it', S_HEAD]], 404),
    ...headLine('dn5_l2', g5h, [[HAND, 'harder', S_HAND], [SANS, 'to', S_HEAD]], 543),
    ...headLine('dn5_l3', g5h, [[HAND, 'give in', S_HAND]], 682),
    phone('dn5_phone', 70, 950, 1060, screen('timer'), g5p),
    rect({ id: 'dn5_fade', name: 'Fade', x: 0, y: 1880, w: 1206, h: 480, fill: '#0860F4', gradient: { color1: 'rgba(8,96,244,0)', color2: '#0860F4', angle: 180 }, group: g5f }),
    rect({ id: 'dn5_fade_end', name: 'Fade', x: 0, y: 2359, w: 1206, h: 263, fill: '#0860F4', group: g5f }),
    ...chip('dn5_chip_retype', 330, 2060, 640, 'Aa', 'Retype a phrase'),
    ...chip('dn5_chip_pin', 20, 2240, 560, '123', 'Enter a PIN'),
    ...chip('dn5_chip_ai', 610, 2240, 420, 'AI', 'Ask AI'),
    text({ id: 'dn5_more', name: 'And more', content: 'And more', font: SANS, weight: 900, size: 54, lh: 1, color: WHITE, align: 'center', x: 303, y: 2448, w: 600, h: 80, group: g5c }),
  ],
});

writeTemplate('daisynap-screen-time', {
  id: 'template_daisynap_screen_time',
  name: 'Daisynap Screen Time',
  description: 'App Store & Play Store screenshots for a screen time, app blocker, focus, digital wellbeing or habit app. Bright blue boards with rounded Nunito headlines that set one word in Gochi Hand lettering, and big phones. Five boards: a napping phone mascot in a daisy meadow with app icons floating round a phone and two rating badges, a blocked app on a phone cut off under its button, with a blue 3D hand making a peace sign, a fan of rule cards under a blue hand holding a star wand with a short review, a photo proof screen with a time reward badge and a to-do note, and a time-out timer with frosted unlock chips. The badges, chips, the Back home button, rule cards, reward badges, the note and the review are shapes and text, so their colours and words change in the editor. The mascot, the hands, the meadow, the app icons and the padlock are pictures in the Images palette (Mascots and 3D objects), and the screens in the phones and the rule card pictures are pictures: swap them for your own. The rating, ratings count, badge claim, rule times, rewards, the to-do list, the review and its name are samples, marked in the layer names.',
  previewImage: '/data/projects/previews/daisynap-screen-time.jpg',
  timestamp: '2026-12-12T00:00:00.000Z',
  projectData: [b1, b2, b3, b4, b5],
});
