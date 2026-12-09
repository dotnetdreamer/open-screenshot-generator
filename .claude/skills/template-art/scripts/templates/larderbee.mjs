// Larderbee Pantry Planner: 6 boards. node larderbee.mjs
// Warm orange boards and cream boards in turn, heavy rounded Fredoka headlines with a pill on one
// line of each, and big phones: day chips over the week's meal plan with a rating laurel in the
// fade below it, a hand holding a phone tipped towards you that scans a fridge, recipe matches
// under a row of 3D food with a cast-iron pan in the corner, a use-soon notification with a carrot
// that runs on into the next board, the shopping list in a glow with a banana that runs on into the
// last board, and a household card over the family screen. The chips, pills, laurel, cards and
// notification are shapes and text; the food, the pan, the fridge and the hand are pictures from
// the Images palette, and the screens are pictures.
//
// Every headline line, pill, card and picture sits where the reference set has its own (measured
// from the reference boards: the ink of each line, its baseline and its size), with our own words.
import { createRequire } from 'module';
import { text, rect, vec, image, art, device, board, group, phoneH, spin, writeTemplate } from './lib.mjs';
const require = createRequire(import.meta.url);
const { MARK_JAR, MARK_LABEL, MARK_LEAF } = require('../screens/larderbee.js');

const WHITE = '#FFFFFF', SNOW = '#FFFCEB', INK = '#1A1411', BROWN = '#5C3B24', RUST = '#4D1A06';
const MUTED = '#8C7B68', BODY = '#5A4A38', GREEN = '#2E8B4A', GREEN_SOFT = '#DDF3E1';
const AMBER_TEXT = '#D9963A', CREAM_TEXT = '#FFFBDF', PILL_WHITE = '#FFFDE3', CARD = '#FFFDF5';
const HEAD = 'Fredoka', UI = 'Plus Jakarta Sans', HAND = 'Caveat';
// The orange boards run from a warm yellow orange at the top to a deeper orange at the bottom, the
// cream boards from cream to a pale warm grey (4) or to amber (6).
const ORANGE_BG = { color1: '#E9B246', color2: '#CC8930', angle: 180 };
const PILL_AMBER = { color1: '#E7B25A', color2: '#DA9C40', angle: 180 };
const FRAME = '#1E1A17';
const SH = (a = 0.18, y = 30, b = 70) => ({ x: 0, y, blur: b, color: `rgba(110,60,10,${a})` });
const screen = (n) => `/data/projects/larderbee-screen-${n}.jpg`;
const OBJ = (n) => `/elements/images/objects/object-${n}.png`;
const FOOD = (n) => `/elements/images/food-drink/food-drink-as${n}.png`;
const CALORA = (n) => `/data/projects/calora-as${n}.png`;

// ------------------------------------------------------------------ text
// Fredoka 700: the text sits in the middle of its box, so with a line height of 1 the baseline is
// 0.365 x the size below the box's middle. A line is placed by its baseline and the middle of its
// ink. Advance widths at 100 px (Fredoka 700 unless noted) size the boxes with room to spare, so
// no line wraps; `ls` is the letter spacing in board px (the app stores 0.3 x that).
const ADV = {
  Easy: 214, 'Hot Meals': 452, sorted: 294, 'every night': 518.5, 'List your': 405.9, pantry: 309.1, 'in a tap': 337.1,
  'Recipes that fit': 695.3, 'your fridge today': 799.5, Matched: 392.4, 'for you': 332.6, 'Use it up': 390.6, "before it's off": 604.3,
  'and bin less': 527.8, 'The list that': 561.8, 'fills itself': 433.6, 'Stop buying': 533.6, 'the milk twice': 630.7,
  '4.9': 129.2, 'Cooks love it': 575.3, 'Already home': 560, 'Cross it off': 520,
};
const line = (o) => {
  const s = o.s, ls = o.ls || 0, n = o.content.length;
  const w = o.w ?? Math.ceil(((ADV[o.content] ?? 0) * s) / 100 + Math.abs(ls) * n + 0.6 * s + 24), h = Math.ceil(1.3 * s);
  if (!o.w && !ADV[o.content]) throw new Error('no width for ' + o.content);
  return text({
    id: o.id, name: o.name || 'Title', content: o.content, font: o.font || HEAD, weight: o.weight || 700, size: s, lh: 1, color: o.color,
    align: o.align || 'center', x: (o.align === 'left' ? o.x - 2 : o.cx - w / 2 + ls / 2), y: o.base - (o.mid ?? 0.365) * s - h / 2, w, h,
    ls: ls ? +(ls * 0.3).toFixed(2) : undefined, group: o.g, shadow: o.shadow, opacity: o.opacity,
  });
};
// Plus Jakarta Sans with its default box (1.32 x the size): the baseline is 1.07 x the size below
// the box's top. Caveat (the hand-written caption): 0.33 x the size below the box's middle.
const ui = (o) => text({ id: o.id, name: o.name, content: o.content, font: UI, weight: o.weight || 600, size: o.s, lh: 1, color: o.color, align: o.align || 'left', x: o.align === 'center' ? o.cx - o.w / 2 : o.align === 'right' ? o.right - o.w + 2 : o.x - 2, y: o.base - 1.07 * o.s, w: o.w, group: o.g });

// A pill behind a word or two, as round as it is tall.
const pill = (id, g, x, y, w, h, fill, gradient, shadow) => rect({ id, name: 'Highlight', x, y, w, h, radius: h / 2, fill, gradient, shadow, group: g });

// ------------------------------------------------------------- the app's mark
// The same mark as on the screens (screens/larderbee.js): an orange rounded square with a white
// jar, a pale label on it and a green leaf over the lid.
const MARK_FILL = { color1: '#FFB43A', color2: '#F07800', angle: 180 };
const appMark = (id, g, x, y, s) => [
  rect({ id: id + '_tile', name: 'App icon', x, y, w: s, h: s, radius: s * 0.24, fill: '#F07F00', gradient: MARK_FILL, group: g }),
  vec({ id: id + '_jar', name: 'App icon jar', path: MARK_JAR, viewBox: '0 0 100 100', fill: WHITE, x, y, w: s, h: s, group: g }),
  vec({ id: id + '_label', name: 'App icon label', path: MARK_LABEL, viewBox: '0 0 100 100', fill: '#FFD08A', x, y, w: s, h: s, group: g }),
  vec({ id: id + '_leaf', name: 'App icon leaf', path: MARK_LEAF, viewBox: '0 0 100 100', fill: '#3DBE5A', x, y, w: s, h: s, group: g }),
];
const TICK = 'M27 52 L43 67 L74 35';
const tick = (id, g, x, y, s, color) => vec({ id, name: 'Check mark', path: TICK, viewBox: '0 0 100 100', strokeOnly: true, baseStroke: 14, sw: s * 0.14, fill: color, x, y, w: s, h: s, group: g });
// A green "you have" chip: a tick, then the words.
const haveChip = (id, g, x, y, w, h, s, label) => [
  rect({ id: id + '_bg', name: 'Chip', x, y, w, h, radius: h / 2, fill: GREEN_SOFT, group: g }),
  tick(id + '_tick', g, x + 0.32 * h, y + 0.18 * h, 0.64 * h, GREEN),
  ui({ id: id + '_text', name: 'Ingredients you have (sample)', content: label, s, weight: 700, color: GREEN, x: x + 1.06 * h, base: y + h / 2 + 0.37 * s, w: w - 1.1 * h, g }),
];

// A flat phone that keeps the 1206 x 2622 screen shape.
const phone = (id, x, y, w, src, g, shadow = SH(0.24, 40, 90)) => device({ id, name: 'Phone', x, y, w, h: phoneH(w), src, frameColor: FRAME, shadow, group: g });

// =========================================================== board 1: the week's meals
// Three lines: a short big word, a big pair, and small words beside a white pill. Day chips repeat
// the screen's day strip, big, with the same day picked; the phone stands upright, runs off the
// bottom and fades into the orange, and a laurel with the rating lies in the fade.
// The phone, the fade and the rating are three groups. A shape in the phone's group that reaches the
// board's foot reads as the ground the phone rises out of (standsOnGround in
// src/lib/deviceSets/layout.ts). With a Mac screenshot in the phone, the MacBook that took its place
// then hung off the foot and carried "Cooks love it" off the board.
const g1h = group('lb1_head', 'Headline'), g1d = group('lb1_days', 'Week days'), g1p = group('lb1_phone', 'Phone');
const g1f = group('lb1_fade', 'Fade'), g1r = group('lb1_rating', 'Rating');
// Five chips, 216 px apart as in the reference, the last ending short of the right edge. The
// reference has a sixth, cut by the edge, but a row wider than the board runs onto the phone on a
// Mac: with its day and date the letters land on the phone and the board drops to the stacked
// layout with a small phone, and a sixth chip with no words keeps beside but covers the phone's edge.
const DAYS = [['Tue', '10'], ['Wed', '11'], ['Thu', '12'], ['Fri', '13'], ['Sat', '14']];
const dayChips = () => DAYS.flatMap(([d, n], i) => {
  const on = i === 0, x = on ? 66 : 298 + (i - 1) * 216, w = on ? 184 : 170, y = 896, h = 220, id = `lb1_day_${i + 1}`, cx = x + w / 2;
  return [
    rect({ id: id + '_bg', name: on ? 'Picked day' : 'Day', x, y, w, h, radius: 46, fill: on ? '#FFFDF4' : 'rgba(255,255,255,0.18)', stroke: 'rgba(255,255,255,0.32)', sw: on ? 0 : 3, shadow: on ? SH(0.16, 12, 30) : undefined, group: g1d }),
    line({ id: id + '_name', name: 'Day (sample)', content: d, s: 48, weight: 600, base: 968, cx, w, color: on ? '#6B5A48' : '#FFF1CF', g: g1d }),
    line({ id: id + '_date', name: 'Date (sample)', content: n, s: 86, base: 1070, cx, w, color: on ? '#17120E' : '#FFF1CF', g: g1d }),
  ];
});
const STARS = [0, 1, 2, 3, 4].map((i) => vec({ id: `lb1_star_${i + 1}`, name: 'Star', lib: 'star-5', x: 447 + i * 67.5, y: 2374, w: 44, h: 44, fill: '#FFF0B8', group: g1r }));
const LAUREL = { color1: '#FFF3C8', color2: '#F3CF7C', angle: 180 };
const b1 = board({
  id: 'larderbee_1', name: 'Easy hot meals sorted every night', bg: '#DA9E3B', gradient: ORANGE_BG,
  elements: [
    line({ id: 'lb1_title_1', content: 'Easy', s: 203, base: 303, cx: 607.5, ls: -6, color: SNOW, g: g1h }),
    line({ id: 'lb1_title_2', content: 'Hot Meals', s: 221, base: 516, cx: 603, ls: 4, color: SNOW, g: g1h }),
    line({ id: 'lb1_title_3', content: 'sorted', s: 112, base: 741, cx: 246, ls: 0.7, color: RUST, g: g1h }),
    pill('lb1_pill_bg', g1h, 443, 606, 687, 193, PILL_WHITE, undefined, SH(0.1, 10, 30)),
    line({ id: 'lb1_pill_text', name: 'Title highlight', content: 'every night', s: 115, base: 742, cx: 785.5, color: AMBER_TEXT, g: g1h }),
    phone('lb1_phone', 97, 1237, 1012, screen('plan'), g1p),
    // The fade: clear at 1830, the board's own orange by 2400 and below.
    rect({ id: 'lb1_fade', name: 'Fade', x: 0, y: 1830, w: 1206, h: 570, fill: '#CF8C31', gradient: { color1: 'rgba(207,140,49,0)', color2: '#CF8C31', angle: 180 }, group: g1f }),
    rect({ id: 'lb1_fade_end', name: 'Fade', x: 0, y: 2399, w: 1206, h: 223, fill: '#CE8B31', gradient: { color1: '#CF8C31', color2: '#CC8930', angle: 180 }, group: g1f }),
    vec({ id: 'lb1_laurel_l', name: 'Laurel', lib: 'laurel-bold-left', x: 236, y: 2216, w: 114, h: 300, fill: '#F8DE9A', gradient: LAUREL, group: g1r }),
    vec({ id: 'lb1_laurel_r', name: 'Laurel', lib: 'laurel-bold-right', x: 862, y: 2216, w: 114, h: 300, fill: '#F8DE9A', gradient: LAUREL, group: g1r }),
    line({ id: 'lb1_rank', name: 'Rating (sample)', content: '4.9', s: 150, base: 2332, cx: 603, color: '#FFFBE6', g: g1r }),
    ...STARS,
    line({ id: 'lb1_award', name: 'Award (sample)', content: 'Cooks love it', s: 58, weight: 600, base: 2485, cx: 603, color: '#FFF3CC', g: g1r }),
    // Drawn last, over the fade: a Mac sets the chips beside the phone, low enough to meet the
    // fade, which stretches across the whole board's foot there.
    ...dayChips(),
  ],
});

// =========================================================== board 2: scan the fridge
// A hand holds a phone tipped towards you (a 3D Studio phone: its top leans out of the board), with
// the fridge in its camera and a green scan line across it, over a blurred kitchen. The hand lies
// behind the phone: four fingertips on the phone's left edge, the last round its bottom corner, the
// thumb up the right edge, the heel under the bottom corner and the palm out past the right edge, as
// in the reference. It is the library photo with its phone cut out and fitted to this phone's lean
// (tools/tip-hand.js). Running off the right edge, it keeps the phone against that edge on an iPad,
// as Textferry's hand does.
const g2h = group('lb2_head', 'Headline'), g2p = group('lb2_phone', 'Hand and phone'), g2c = group('lb2_note', 'Caption');
const BARCODE = 'M3 5h2v14H3zM6.5 5h1v14h-1zM9 5h2.5v14H9zM13 5h1v14h-1zM15.5 5h2v14h-2zM19 5h1.5v14H19z';
const CAP = { color: '#FFF8E6', shadow: { x: 0, y: 3, blur: 10, color: 'rgba(0,0,0,0.45)' } };
const b2 = board({
  id: 'larderbee_2', name: 'List your pantry in a tap', bg: '#FBF4D8',
  elements: [
    // A full-width strip, which other sizes stretch sideways. The picture is three times as wide
    // as this box and shows its middle third here, so on a wide Mac board the crop takes the sides
    // and keeps the faded top that melts into the cream.
    image({ id: 'lb2_kitchen', name: 'Kitchen (picture)', src: '/data/projects/larderbee-kitchen.jpg', x: 0, y: 900, w: 1206, h: 1722, fit: 'cover' }),
    image({ id: 'lb2_hand', name: 'Hand (library photo)', src: '/elements/images/touch/touch-as522881486-tipped.png', x: 96.7, y: 1394.3, w: 1460, h: 1366.7, group: g2p }),
    device({
      id: 'lb2_phone', name: 'Phone', x: 66.1, y: 546.6, w: 1083.7, h: 1886.3, src: screen('scan'), style: '3d-studio', group: g2p,
      extra: { rotation3d: { yaw: 0, pitch: 20, roll: 0 }, lens3d: 50, bodyColor3d: '#1C1C1E' },
    }),
    rect({ id: 'lb2_scan_glow', name: 'Scan glow', x: 100, y: 1000, w: 1010, h: 306, fill: '#5DBB63', gradient: { color1: 'rgba(93,187,99,0)', color2: 'rgba(93,187,99,0.72)', angle: 180 }, group: g2p }),
    rect({ id: 'lb2_scan_line', name: 'Scan line', x: 51, y: 1305, w: 1079, h: 16, radius: 8, fill: '#F2FFF2', shadow: { x: 0, y: 0, blur: 28, color: 'rgba(70,210,90,0.95)' }, group: g2p }),
    line({ id: 'lb2_title_1', content: 'List your', s: 176, base: 247, cx: 609, ls: 4.2, color: INK, g: g2h }),
    pill('lb2_pill_bg', g2h, 97, 305, 585, 189, '#DFA247', PILL_AMBER, SH(0.12, 10, 30)),
    art({ id: 'lb2_fridge', name: 'Fridge (library picture)', src: OBJ('fridge'), x: 142, y: 255, h: 183, group: g2h }),
    line({ id: 'lb2_pill_text', name: 'Title highlight', content: 'pantry', s: 112, base: 430, cx: 455, color: CREAM_TEXT, g: g2h }),
    line({ id: 'lb2_title_3', content: 'in a tap', s: 119, base: 436, cx: 923, ls: 1.5, color: BROWN, g: g2h }),
    // "plus" sits in the middle of a box from the left edge: the box evens out the group's sides
    // round the phone (the hand reaches the right edge), so wider boards centre the phone.
    line({ id: 'lb2_note_1', name: 'Note', content: 'plus', font: HAND, s: 100, mid: 0.33, base: 2515, cx: 236, w: 472, color: CAP.color, shadow: CAP.shadow, g: g2c }),
    rect({ id: 'lb2_note_tag', name: 'Barcode label', x: 378, y: 2436, w: 72, h: 86, radius: 12, fill: '#FFFBF0', shadow: CAP.shadow, group: g2c }),
    vec({ id: 'lb2_note_bars', name: 'Barcode', path: BARCODE, viewBox: '0 0 24 24', fill: '#2B2420', x: 386, y: 2451, w: 56, h: 56, group: g2c }),
    line({ id: 'lb2_note_2', name: 'Note', content: 'barcode scanning', font: HAND, s: 100, mid: 0.33, base: 2515, cx: 803, w: 720, color: CAP.color, shadow: CAP.shadow, g: g2c }),
  ],
});

// =========================================================== board 3: recipes from your shelves
// No phone: a row of 3D food under the headline, then the best match as a big card with its photo
// and the next ones as rows, with a cast-iron pan in the lower left corner, in front of the rows.
// The pan is the library's corner piece (tools/corner-pan.js), cut at the board's left and bottom
// edges and flagged to continue onto the next board, with nothing to carry there. The flag keeps it
// against the left edge on other sizes, scaled with the board's height, so it still only touches the
// lowest row's corner. The whole pan, far off the board, was read as decoration and grew with the
// text: on an iPad it covered the second row's name.
// The five whole foods share a group with the "Matched for you" label under it, so other sizes move
// them as one piece. On its own the row was decoration, kept near the top edge, and on a Mac, where
// the words sit lower, it ran through the headline. The mushroom and the pea pod, cut by the side
// edges, stay out of the group and keep to their edges: in it, the piece ran past the edges and on a
// Mac, which sets it from the left of its text column, the egg and the pea pod went under the card.
const g3h = group('lb3_head', 'Headline'), g3f = group('lb3_food', 'Food and label'), g3c = group('lb3_card', 'Recipe cards');
const ROWS3 = [
  { name: 'Chicken avocado plate', src: FOOD('834740214'), tint: '#FFF0DB', have: 'You have 4 of 5' },
  { name: 'Crispy chicken burger', src: FOOD('565185576'), tint: '#FDEBD3', have: 'You have 3 of 4' },
  // the pan covers this name's start, as the reference's pan covers its last row's: long enough
  // that a whole "oat bowl" shows past the pan on a phone
  { name: 'Summer berry oat bowl', src: CALORA('180087870'), tint: '#FDEEF2', have: 'You have 3 of 3' },
];
const ROW_Y = [2025, 2259, 2504], ROW_H = [204, 214, 220];
const recipeRows = ROWS3.flatMap((r, i) => {
  const y = ROW_Y[i], h = ROW_H[i], id = `lb3_row_${i + 1}`, T = 132, ty = y + (Math.min(h, 214) - T) / 2;
  return [
    rect({ id: id + '_bg', name: 'Recipe row', x: 46, y, w: 1109, h, radius: 48, fill: CARD, shadow: SH(0.14, 16, 40), group: g3c }),
    rect({ id: id + '_tile', name: 'Photo tile', x: 87, y: ty, w: T, h: T, radius: 32, fill: r.tint, group: g3c }),
    art({ id: id + '_photo', name: 'Food (library photo)', src: r.src, x: 87 + 6, y: ty + 6, w: T - 12, group: g3c }),
    line({ id: id + '_name', name: 'Recipe (sample)', content: r.name, s: 50, weight: 600, align: 'left', x: 252, base: y + 84, w: 860, color: INK, g: g3c }),
    // the last row runs off the board's foot, where its chip would sit wholly below the edge
    ...(y + 112 + 54 <= 2622 ? haveChip(id + '_have', g3c, 252, y + 112, 330, 54, 30, r.have) : []),
  ];
});
const b3 = board({
  id: 'larderbee_3', name: 'Recipes that fit your fridge today', bg: '#DA9E3B', gradient: ORANGE_BG,
  elements: [
    line({ id: 'lb3_title_1', content: 'Recipes that fit', s: 134, base: 232, cx: 601.5, ls: 3.5, color: SNOW, g: g3h }),
    pill('lb3_pill_bg', g3h, 102, 285, 1007, 214, PILL_WHITE, undefined, SH(0.1, 10, 30)),
    line({ id: 'lb3_pill_text', name: 'Title highlight', content: 'your fridge today', s: 120, base: 441, cx: 605, ls: -3, color: AMBER_TEXT, g: g3h }),
    art({ id: 'lb3_mushroom', name: 'Mushroom (library picture)', src: OBJ('mushroom'), x: -66, y: 684, w: 122, rot: 18 }),
    art({ id: 'lb3_tomato', name: 'Tomato (library picture)', src: OBJ('tomato'), x: 119.5, y: 665.2, w: 103, group: g3f }),
    art({ id: 'lb3_carrot', name: 'Carrot (library picture)', src: OBJ('carrot'), x: 302, y: 621, w: 121.6, rot: 75, group: g3f }),
    art({ id: 'lb3_drumstick', name: 'Drumstick (library picture)', src: OBJ('drumstick'), x: 524.1, y: 590.4, w: 205.5, rot: -8, group: g3f }),
    art({ id: 'lb3_broccoli', name: 'Broccoli (library picture)', src: OBJ('broccoli'), x: 793.4, y: 649.3, w: 149.6, rot: -10, group: g3f }),
    art({ id: 'lb3_egg', name: 'Egg (library picture)', src: OBJ('egg'), x: 994.2, y: 660, w: 89.7, group: g3f }),
    art({ id: 'lb3_peapod', name: 'Pea pod (library picture)', src: OBJ('pea-pod'), x: 1146, y: 690, w: 170, rot: -40 }),
    pill('lb3_count_bg', g3f, 295, 926, 326, 107, '#AD7529'),
    line({ id: 'lb3_count_text', name: 'Highlight text', content: 'Matched', s: 76, base: 1001, cx: 458, ls: -2, color: '#FFF4D0', g: g3f }),
    line({ id: 'lb3_count_more', name: 'Title', content: 'for you', s: 78, base: 1001, cx: 782, color: SNOW, g: g3f }),
    rect({ id: 'lb3_card_bg', name: 'Card', x: 46, y: 1140, w: 1109, h: 850, radius: 56, fill: CARD, shadow: SH(0.18, 26, 64), group: g3c }),
    image({ id: 'lb3_card_photo', name: 'Recipe photo (picture)', src: '/data/projects/larderbee-recipe-bowl.jpg', x: 61, y: 1145, w: 1084, h: 514, radius: 46, fit: 'cover', group: g3c }),
    line({ id: 'lb3_dish', name: 'Recipe (sample)', content: 'Shrimp avocado salad', s: 74, weight: 600, align: 'left', x: 102, base: 1761, w: 1000, color: INK, g: g3c }),
    ui({ id: 'lb3_meta', name: 'Time and calories (sample)', content: '25 min · 480 kcal · serves 2', s: 46, color: MUTED, x: 102, base: 1842, w: 900, g: g3c }),
    ...haveChip('lb3_have', g3c, 102, 1883, 427, 61, 34, 'You have 5 of 6'),
    ...recipeRows,
    art({ id: 'lb3_pan', name: 'Frying pan (library picture)', src: OBJ('skillet-corner'), x: -4, y: 2464, w: 716, span: true }),
  ],
});

// =========================================================== board 4: use it before it spoils
// Three lines with the pill in the middle, a use-soon notification turned a little, and the phone
// below it. A carrot lies across the notification's corner and runs on into board 5.
const g4h = group('lb4_head', 'Headline'), g4p = group('lb4_phone', 'Phone'), g4n = group('lb4_note', 'Notification');
const N4 = { x: 76, y: 748, w: 1054, h: 244 };
const b4 = board({
  id: 'larderbee_4', name: "Use it up before it's off", bg: '#F7F4E3', gradient: { color1: '#FBF6DC', color2: '#F1F0EA', angle: 180 },
  elements: [
    line({ id: 'lb4_title_1', content: 'Use it up', s: 150, base: 227, cx: 602, ls: 1.9, color: INK, g: g4h }),
    pill('lb4_pill_bg', g4h, 204, 275, 793, 193, '#DFA247', PILL_AMBER, SH(0.12, 10, 30)),
    line({ id: 'lb4_pill_text', name: 'Title highlight', content: "before it's off", s: 117, base: 420, cx: 600, ls: -2.5, color: CREAM_TEXT, g: g4h }),
    line({ id: 'lb4_title_3', content: 'and bin less', s: 113, base: 607, cx: 602.5, ls: 2.3, color: BROWN, g: g4h }),
    phone('lb4_phone', 92, 1140, 1033, screen('soon'), g4p),
    ...spin([
      rect({ id: 'lb4_note_bg', name: 'Notification card', ...N4, radius: 54, fill: WHITE, shadow: SH(0.2, 26, 64), group: g4n }),
      ...appMark('lb4_note_icon', g4n, 118, 770, 174),
      ui({ id: 'lb4_note_app', name: 'App name', content: 'Larderbee', s: 38, weight: 800, color: INK, x: 324, base: 824, w: 500, g: g4n }),
      ui({ id: 'lb4_note_time', name: 'Time (sample)', content: 'now', s: 32, weight: 600, color: MUTED, align: 'right', right: 1090, base: 822, w: 160, g: g4n }),
      ui({ id: 'lb4_note_title', name: 'Food and date (sample)', content: 'Your spinach is best by tomorrow', s: 38, weight: 600, color: INK, x: 324, base: 884, w: 780, g: g4n }),
      ui({ id: 'lb4_note_text', name: 'Suggestion (sample)', content: '3 recipes can use it up tonight', s: 38, weight: 500, color: BODY, x: 324, base: 944, w: 780, g: g4n }),
    ], N4.x + N4.w / 2, N4.y + N4.h / 2, 1.5),
    art({ id: 'lb4_carrot', name: 'Carrot (library picture)', src: OBJ('carrot'), x: 909.6, y: 985.1, w: 537.2, rot: -3, span: true }),
  ],
});

// =========================================================== board 5: the list fills itself
// A white glow behind the pill and the top of the phone, and the whole phone. A banana lies along
// the bottom and runs on into board 6.
const g5h = group('lb5_head', 'Headline'), g5p = group('lb5_phone', 'Phone');
const GLOW = 'rgba(255,247,222,0.95)';
const b5 = board({
  id: 'larderbee_5', name: 'The list that fills itself', bg: '#DA9E3B', gradient: ORANGE_BG,
  elements: [
    rect({ id: 'lb5_glow', name: 'Glow', x: 180, y: 470, w: 846, h: 230, radius: 115, fill: '#FFF6DA', blur: 50, opacity: 0.9, group: g5p }),
    line({ id: 'lb5_title_1', content: 'The list that', s: 131, base: 233, cx: 605, ls: -1.1, color: SNOW, g: g5h }),
    pill('lb5_pill_bg', g5h, 285, 295, 621, 183, '#FFFDE8', undefined, { x: 0, y: 0, blur: 70, color: GLOW }),
    line({ id: 'lb5_pill_text', name: 'Title highlight', content: 'fills itself', s: 128, base: 435, cx: 603.5, ls: -2, color: AMBER_TEXT, g: g5h }),
    phone('lb5_phone', 153, 631, 905, screen('list'), g5p, { x: 0, y: -6, blur: 70, color: 'rgba(255,244,210,0.8)' }),
    art({ id: 'lb5_banana', name: 'Banana (library picture)', src: OBJ('banana'), x: 786, y: 1934.1, w: 583.3, rot: 7.5, span: true }),
  ],
});

// =========================================================== board 6: one pantry for the house
// The phone, and a card over its lower half that answers the headline, with a full-width button.
const g6h = group('lb6_head', 'Headline'), g6p = group('lb6_phone', 'Phone and card');
const b6 = board({
  id: 'larderbee_6', name: 'Stop buying the milk twice', bg: '#F2D49A', gradient: { color1: '#FBEFD3', color2: '#E6AD47', angle: 180 },
  elements: [
    line({ id: 'lb6_title_1', content: 'Stop buying', s: 148, base: 227, cx: 607.5, ls: -1.9, color: INK, g: g6h }),
    pill('lb6_pill_bg', g6h, 158, 275, 890, 203, '#DFA247', PILL_AMBER, SH(0.12, 10, 30)),
    line({ id: 'lb6_pill_text', name: 'Title highlight', content: 'the milk twice', s: 124, base: 425, cx: 603, color: CREAM_TEXT, g: g6h }),
    phone('lb6_phone', 92, 636, 1027, screen('house'), g6p),
    rect({ id: 'lb6_card_bg', name: 'Card', x: 41, y: 2101, w: 1129, h: 600, radius: 64, fill: CARD, shadow: SH(0.18, -8, 60), group: g6p }),
    line({ id: 'lb6_card_title', name: 'Card title', content: 'Already home', s: 64, weight: 600, base: 2218, cx: 605, color: INK, g: g6p }),
    ui({ id: 'lb6_card_text', name: 'Who and when (sample)', content: 'Sam bought milk at 9:12 today', s: 44, weight: 500, color: MUTED, align: 'center', cx: 605, base: 2288, w: 1000, g: g6p }),
    rect({ id: 'lb6_button_bg', name: 'Button', x: 117, y: 2386, w: 982, h: 128, radius: 64, fill: '#DFA247', gradient: PILL_AMBER, group: g6p }),
    line({ id: 'lb6_button_text', name: 'Button text', content: 'Cross it off', s: 52, weight: 600, base: 2469, cx: 608, color: CREAM_TEXT, g: g6p }),
  ],
});

writeTemplate('larderbee-pantry', {
  id: 'template_larderbee_pantry',
  name: 'Larderbee Pantry Planner',
  description: 'App Store & Play Store screenshots for a pantry, fridge inventory, food expiry tracker, meal planner, recipe or grocery list app. Warm orange boards with cream words take turns with cream boards with dark words, under heavy rounded Fredoka headlines with a pill on one line of each. Six boards: big day chips over the week\'s meal plan, with the phone fading into the orange under a rating laurel; a hand holding a phone tipped towards you that scans a fridge, with a green scan line, over a blurred kitchen; recipe matches under a row of 3D food, with a photo card, recipe rows and a cast-iron pan in the corner; a use-soon notification over the expiry list; the shopping list in a soft glow; and a household card with a button over the family screen. A 3D carrot runs on from board 4 into board 5 and a banana from board 5 into board 6. The day chips, pills, laurel, notification, cards, chips and button are shapes and text, so their colours and words change in the editor. The food, the pan, the small fridge and the hand are pictures from the Images palette, the phone on board 2 is a 3D Studio phone, and the screens in the phones are pictures: swap them for your own. The dates, the rating and award, recipe names, cooking times, ingredient counts, the notification, times and names are samples, marked in the layer names.',
  previewImage: '/data/projects/previews/larderbee-pantry.jpg',
  timestamp: '2026-12-08T00:00:00.000Z',
  projectData: [b1, b2, b3, b4, b5, b6],
});
