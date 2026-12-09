// Jetpeek Flight Tracker: 6 boards. node jetpeek.mjs
// A night sky over the Earth's lit-up horizon, a 3D airliner that climbs from board 1 into
// board 2, a boarding pass card, a live route map, a status timeline and a Lock Screen live
// activity, gate alerts, a trips list and a year in numbers with a 3D night globe. Headlines are
// white Baloo 2 with one glowing blue word and one word on a pill. The cards, pills, timeline,
// laurel badge and small planes are shapes and text; the airliners, the two Earth horizons, the
// globe and the bell are 3D pictures in the Images palette (3D objects).
import { createRequire } from 'module';
import { text, rect, circle, vec, art, device, board, group, phoneH, spin, writeTemplate } from './lib.mjs';

const { PLANE } = createRequire(import.meta.url)('../screens/jetpeek.js');

const WHITE = '#FFFFFF', INK = '#0B1430', BLUE = '#2F7BFF', SKY = '#6CB6FF', GREEN = '#22C55E', AMBER = '#F5A524', MUTED = '#6E7C9F', GREY = '#5B6787';
const HEAD = 'Baloo 2', BODY = 'Inter Tight', HAND = 'Caveat';
const BG = { color1: '#0F1E4D', color2: '#040917', angle: 180 };
const FRAME = '#C9D3E4';
const SH = (a = 0.45, y = 34, b = 80) => ({ x: 0, y, blur: b, color: `rgba(1,4,16,${a})` });
const GLOW = (a = 0.7, b = 44) => ({ x: 0, y: 0, blur: b, color: `rgba(47,123,255,${a})` });
const GLOW_FILL = { color1: '#F2F8FF', color2: '#62AEFF', angle: 180 };
const GOLD_FILL = { color1: '#FFE7A3', color2: '#E0A93A', angle: 180 };
const screen = (n) => `/data/projects/jetpeek-screen-${n}.jpg`;
const obj = (n) => `/elements/images/objects/object-${n}.png`;

// Baloo 2 in a one-line box 1.62 x its size tall: the font's own height is 1.6 em, and the text
// check reads a shorter box as clipped. The baseline then sits 1.09 x size below the box's top,
// and lowercase letters are 0.51 x size tall (measured).
const BASE = 1.09, BOX = 1.62, XH = 0.51;
const boxTop = (baseline, size) => Math.round(baseline - BASE * size);
const word = (id, g, content, o) => text({
  id, name: o.name || 'Title', content, font: HEAD, weight: o.weight ?? 800, size: o.size, lh: 1.0, h: Math.round(o.size * BOX),
  color: o.color ?? WHITE, gradient: o.gradient, outline: o.outline, shadow: o.shadow, align: o.align ?? 'left',
  x: o.x, y: boxTop(o.baseline, o.size), w: o.w, group: g,
});
// The glowing blue word: a pale blue fill, a blue rim and a blue glow.
const glowWord = (id, g, content, o) => word(id, g, content, { name: 'Glowing word', gradient: GLOW_FILL, outline: { color: '#2A6BEA', width: 12 }, shadow: GLOW(0.95, 46), align: 'center', x: 30, w: 1146, ...o });
// A word on a pill, its middle on cy. tw is the word's width at size.
const pillWord = (id, g, content, x, cy, tw, o = {}) => {
  const size = o.size ?? 120, pad = o.pad ?? 0.3 * size, dot = o.dot ? 0.42 * size : 0;
  const h = Math.round(size * 1.3), w = Math.round(tw + 2 * pad + dot);
  const baseline = cy + 0.5 * XH * size + 0.03 * size;
  return [
    rect({ id: id + '_bg', name: 'Pill', x, y: cy - h / 2, w, h, radius: h / 2, fill: o.fill ?? WHITE, gradient: o.gradient, stroke: o.stroke, sw: o.sw, shadow: o.shadow ?? GLOW(0.55, 34), group: g }),
    o.dot ? circle({ id: id + '_dot', name: 'Live dot', x: x + pad, y: cy - 0.13 * size, w: 0.26 * size, h: 0.26 * size, fill: o.color ?? BLUE, group: g }) : null,
    word(id + '_text', g, content, { name: 'Pill word', size, color: o.color ?? BLUE, align: 'center', x: x + dot, w: w - dot, baseline }),
  ];
};

// Small white planes seen from above, each trailing a faint contrail: [x, y, size, heading].
const planes = (id, list, o = {}) => list.flatMap(([x, y, s, deg], i) => {
  const g = group(`${id}_${i + 1}`, 'Small plane');
  const trail = Math.round(s * (o.trail ?? 2.6));
  return spin([
    rect({ id: `${id}_${i + 1}_trail`, name: 'Contrail', x: x - trail + s * 0.08, y: y + s / 2 - 2, w: trail, h: 4, radius: 2, fill: WHITE, gradient: { color1: 'rgba(255,255,255,0)', color2: 'rgba(255,255,255,0.55)', angle: 90 }, group: g }),
    vec({ id: `${id}_${i + 1}_plane`, name: 'Plane', path: PLANE, viewBox: '0 0 100 100', fill: WHITE, x, y, w: s, h: s, opacity: o.opacity ?? 0.9, group: g }),
  ], x + s / 2, y + s / 2, deg);
});

// A phone's screen point (402 x 874 CSS px) on the board, for a flat phone at (x, y), w wide.
const onScreen = (x, y, w) => { const k = (0.944 * w) / 402; return (sx, sy) => [x + 0.028 * w + sx * k, y + 0.024 * w + sy * k]; };
const phone = (id, n, x, y, w, g, o = {}) => device({ id, name: 'Phone', x, y, w, h: phoneH(w), src: screen(n), frameColor: FRAME, rot: o.rot || 0, shadow: o.shadow ?? SH(0.55, 40, 100), group: g });

// A boarding pass: one outline with a round notch in each side at the tear line.
const ticketPath = (w, h, r, notchY, n) =>
  `M${r} 0H${w - r}A${r} ${r} 0 0 1 ${w} ${r}V${notchY - n}A${n} ${n} 0 0 0 ${w} ${notchY + n}V${h - r}A${r} ${r} 0 0 1 ${w - r} ${h}H${r}A${r} ${r} 0 0 1 0 ${h - r}V${notchY + n}A${n} ${n} 0 0 0 0 ${notchY - n}V${r}A${r} ${r} 0 0 1 ${r} 0Z`;
const dashes = (w, dash, gap) => Array.from({ length: Math.floor((w + gap) / (dash + gap)) }, (_, i) => `M${i * (dash + gap)} 2h${dash}`).join('');

// =========================================================== board 1: every flight in sight
// The Earth's horizon runs from board 1 into board 2, behind the phone there (span, behind).
// The airliner climbs out of board 1 across the seam, in front of board 2's phone.
const g1h = group('jp1_head', 'Headline'), g1c = group('jp1_card', 'Boarding pass (sample)'), g1p = group('jp1_pin', 'Airport pin (sample)');
// The badge sits within 65 px of the pin's chip, so Every device reads pass, route, pin and
// badge as one picture with nothing below it. With the badge as a row of its own, the picture
// got only the room between the headline and the badge and the pass came out a third of the
// iPad's width.
const g1b = group('jp1_badge', 'Rating badge (sample)');
const CARD = { x: 104, y: 752, w: 998, h: 440, notch: 300 };
const card1 = spin([
  vec({ id: 'jp1_card_bg', name: 'Pass', path: ticketPath(CARD.w, CARD.h, 52, CARD.notch, 30), viewBox: `0 0 ${CARD.w} ${CARD.h}`, fill: WHITE, gradient: { color1: '#FFFFFF', color2: '#E4ECFA', angle: 180 }, x: CARD.x, y: CARD.y, w: CARD.w, h: CARD.h, shadow: GLOW(0.5, 60), group: g1c }),
  text({ id: 'jp1_card_from', name: 'From (sample)', content: 'LIS', font: BODY, weight: 600, size: 128, lh: 1.0, color: INK, x: CARD.x + 64, y: CARD.y + 46, w: 300, group: g1c }),
  text({ id: 'jp1_card_from_city', name: 'From city (sample)', content: 'Lisbon', font: BODY, weight: 500, size: 46, lh: 1.0, color: MUTED, x: CARD.x + 68, y: CARD.y + 196, w: 300, group: g1c }),
  text({ id: 'jp1_card_to', name: 'To (sample)', content: 'JFK', font: BODY, weight: 600, size: 128, lh: 1.0, color: INK, align: 'right', x: CARD.x + CARD.w - 364, y: CARD.y + 46, w: 300, group: g1c }),
  text({ id: 'jp1_card_to_city', name: 'To city (sample)', content: 'New York', font: BODY, weight: 500, size: 46, lh: 1.0, color: MUTED, align: 'right', x: CARD.x + CARD.w - 368, y: CARD.y + 196, w: 300, group: g1c }),
  rect({ id: 'jp1_card_line', name: 'Route line', x: CARD.x + 330, y: CARD.y + 128, w: CARD.w - 660, h: 5, radius: 3, fill: '#C9D4EA', group: g1c }),
  rect({ id: 'jp1_card_flown', name: 'Flown part', x: CARD.x + 330, y: CARD.y + 128, w: (CARD.w - 660) * 0.5, h: 5, radius: 3, fill: BLUE, group: g1c }),
  circle({ id: 'jp1_card_dot', name: 'Plane disc', x: CARD.x + CARD.w / 2 - 46, y: CARD.y + 84, w: 92, h: 92, fill: BLUE, stroke: '#CFE2FF', sw: 8, shadow: GLOW(0.6, 24), group: g1c }),
  vec({ id: 'jp1_card_plane', name: 'Plane', path: PLANE, viewBox: '0 0 100 100', fill: WHITE, x: CARD.x + CARD.w / 2 - 28, y: CARD.y + 102, w: 56, h: 56, group: g1c }),
  vec({ id: 'jp1_card_tear', name: 'Tear line', path: dashes(CARD.w - 120, 18, 14), viewBox: `0 0 ${CARD.w - 120} 4`, strokeOnly: true, baseStroke: 4, sw: 4, fill: '#B9C6E0', x: CARD.x + 60, y: CARD.y + CARD.notch - 2, w: CARD.w - 120, h: 4, group: g1c }),
  text({ id: 'jp1_card_left', name: 'Time left (sample)', content: '2h 48m left', font: BODY, weight: 600, size: 50, lh: 1.0, color: INK, x: CARD.x + 68, y: CARD.y + 340, w: 420, group: g1c }),
  circle({ id: 'jp1_card_ok_dot', name: 'On time dot', x: CARD.x + CARD.w - 300, y: CARD.y + 363, w: 22, h: 22, fill: GREEN, group: g1c }),
  text({ id: 'jp1_card_ok', name: 'Status (sample)', content: 'On time', font: BODY, weight: 700, size: 50, lh: 1.0, color: '#16A34A', align: 'right', x: CARD.x + CARD.w - 268, y: CARD.y + 340, w: 200, group: g1c }),
], CARD.x + CARD.w / 2, CARD.y + CARD.h / 2, -3);

const PIN = { x: 160, y: 1990 };
const b1 = board({
  id: 'jetpeek_1', name: 'Every flight in sight', bg: '#0A1636', gradient: BG,
  elements: [
    art({ id: 'jp1_earth', name: 'Earth at night (3D picture), runs onto board 2', src: obj('earth-night'), x: -450, y: 1043, w: 2356, span: true, spanBehind: true }),
    word('jp1_title_1', g1h, 'Every', { size: 223, x: 111, w: 600, baseline: 270 }),
    ...pillWord('jp1_flight', g1h, 'flight', 718, 196, 305, { size: 120 }),
    glowWord('jp1_title_2', g1h, 'in sight', { size: 255, baseline: 516 }),
    ...card1,
    // The route's box reaches up to the pass (the line itself ends under the wing), so Every
    // device reads pass, route and pin as one picture and keeps the headline as text above it.
    vec({ id: 'jp1_route', name: 'Route line', path: 'M10 730 C40 540 160 360 356 240', viewBox: '0 0 480 740', strokeOnly: true, baseStroke: 10, sw: 10, fill: SKY, x: PIN.x + 4, y: 1240, w: 480, h: 740, shadow: GLOW(0.95, 30) }),
    ...planes('jp1_sky', [[640, 1840, 74, -28], [930, 2020, 64, 205], [560, 2080, 52, -20], [1040, 1760, 54, -120], [1010, 2110, 50, 150], [360, 1730, 46, -10]]),
    circle({ id: 'jp1_pin_ring', name: 'Pin glow', x: PIN.x - 40, y: PIN.y - 40, w: 80, h: 80, fill: BLUE, fillOpacity: 0.3, group: g1p }),
    circle({ id: 'jp1_pin_dot', name: 'Pin', x: PIN.x - 20, y: PIN.y - 20, w: 40, h: 40, fill: SKY, stroke: WHITE, sw: 8, shadow: GLOW(1, 24), group: g1p }),
    rect({ id: 'jp1_pin_chip', name: 'Chip', x: PIN.x - 110, y: PIN.y + 62, w: 330, h: 84, radius: 42, fill: '#0B1433', fillOpacity: 0.85, stroke: '#3B5BA8', sw: 2, group: g1p }),
    text({ id: 'jp1_pin_text', name: 'Airport (sample)', content: 'LIS · Lisbon', font: BODY, weight: 600, size: 42, lh: 1.0, color: WHITE, align: 'center', x: PIN.x - 110, y: PIN.y + 79, w: 330, group: g1p }),
    art({ id: 'jp1_plane', name: 'Airliner climbing (3D picture), runs onto board 2', src: obj('airliner-climb'), x: -411, y: 882, w: 2000, rot: 6, shadow: GLOW(0.55, 60), span: true }),
    vec({ id: 'jp1_laurel_l', name: 'Laurel', lib: 'laurel-bold-left', fill: '#E7B84B', gradient: GOLD_FILL, x: 150, y: 2190, w: 100, h: 246, group: g1b }),
    vec({ id: 'jp1_laurel_r', name: 'Laurel', lib: 'laurel-bold-right', fill: '#E7B84B', gradient: GOLD_FILL, x: 956, y: 2190, w: 100, h: 246, group: g1b }),
    word('jp1_badge_1', g1b, 'Loved by', { name: 'Badge line', size: 76, gradient: GOLD_FILL, align: 'center', x: 250, w: 706, baseline: 2262 }),
    word('jp1_badge_2', g1b, 'frequent flyers', { name: 'Badge line', size: 86, align: 'center', x: 250, w: 706, baseline: 2352 }),
    ...[0, 1, 2, 3, 4].map((i) => vec({ id: `jp1_badge_star_${i + 1}`, name: 'Star', lib: 'star-5', fill: '#F2C14E', x: 478 + i * 52, y: 2382, w: 44, h: 44, group: g1b })),
  ],
});

// =========================================================== board 2: see where it is right now
const g2h = group('jp2_head', 'Headline'), g2p = group('jp2_phone', 'Phone');
const P2 = { x: 160, y: 660, w: 900 };
const b2 = board({
  id: 'jetpeek_2', name: 'See where it is right now', bg: '#0A1636', gradient: BG,
  elements: [
    word('jp2_title_1', g2h, 'See where it is', { size: 116, weight: 700, align: 'center', x: 40, w: 1126, baseline: 205 }),
    word('jp2_title_2', g2h, 'right', { size: 223, x: 161, w: 520, baseline: 421 }),
    ...pillWord('jp2_now', g2h, 'now', 688, 352, 235, { size: 120, fill: BLUE, gradient: { color1: '#4D92FF', color2: '#1F5FE0', angle: 180 }, color: WHITE, dot: true, stroke: '#9CC8FF', sw: 4, shadow: GLOW(0.9, 40) }),
    vec({ id: 'jp2_swoosh', name: 'Underline', path: 'M4 26 C180 8 420 4 600 14', viewBox: '0 0 610 30', strokeOnly: true, baseStroke: 9, sw: 9, fill: SKY, x: 210, y: 470, w: 610, h: 30, shadow: GLOW(0.9, 20), group: g2h }),
    vec({ id: 'jp2_swoosh_plane', name: 'Plane', path: PLANE, viewBox: '0 0 100 100', fill: WHITE, x: 800, y: 446, w: 70, h: 70, rot: -4, group: g2h }),
    ...planes('jp2_sky', [[150, 700, 50, -40], [1090, 2430, 48, -120]], { opacity: 0.8 }),
    phone('jp2_phone', 'map', P2.x, P2.y, P2.w, g2p, { rot: 5 }),
  ],
});

// =========================================================== board 3: always one step ahead
// The second horizon belongs to board 3 and runs back onto board 2, behind the phone there.
const g3h = group('jp3_head', 'Headline'), g3t = group('jp3_steps', 'Status timeline'), g3n = group('jp3_note', 'Note'), g3p = group('jp3_phone', 'Phone');
const STEP_Y = 1010, STEPS = [165, 460, 754, 1049];
const step = (i, label, o) => {
  const cx = STEPS[i], r = o.r ?? 70;
  return [
    circle({ id: `jp3_step_${i + 1}_ring`, name: 'Step', x: cx - r, y: STEP_Y - r, w: 2 * r, h: 2 * r, fill: o.fill, stroke: o.stroke, sw: o.sw ?? 6, shadow: o.shadow, group: g3t }),
    o.icon,
    text({ id: `jp3_step_${i + 1}_label`, name: 'Step name', content: label, font: BODY, weight: o.bold ? 800 : 600, size: o.bold ? 44 : 40, lh: 1.0, color: o.labelColor ?? '#C6D2EE', align: 'center', x: cx - 150, y: STEP_Y + (o.r ?? 70) + 34, w: 300, group: g3t }),
  ];
};
const iconAt = (id, lib, cx, s, fill, o = {}) => vec({ id, name: o.name || 'Icon', lib, path: o.path, viewBox: o.viewBox, fill, x: cx - s / 2, y: STEP_Y - s / 2, w: s, h: s, rot: o.rot || 0, group: g3t });
const P3 = { x: 56, y: 1730, w: 1094 };
const b3 = board({
  id: 'jetpeek_3', name: 'Always one step ahead', bg: '#0A1636', gradient: BG,
  elements: [
    art({ id: 'jp3_earth', name: 'Earth at night with a dawn glow (3D picture), runs onto board 2', src: obj('earth-night-dawn'), x: -1094, y: 1041, w: 2300, span: true, spanBehind: true }),
    word('jp3_title_1', g3h, 'Always', { size: 220, align: 'center', x: 40, w: 1126, baseline: 272 }),
    word('jp3_title_2', g3h, 'one', { size: 126, x: 317, w: 235, baseline: 440 }),
    ...pillWord('jp3_step', g3h, 'step', 559, 398, 255, { size: 126 }),
    glowWord('jp3_title_3', g3h, 'ahead', { size: 240, baseline: 708 }),
    rect({ id: 'jp3_link_1', name: 'Done link', x: STEPS[0] + 72, y: STEP_Y - 4, w: STEPS[1] - STEPS[0] - 144, h: 8, radius: 4, fill: GREEN, group: g3t }),
    rect({ id: 'jp3_link_2', name: 'Done link', x: STEPS[1] + 72, y: STEP_Y - 4, w: STEPS[2] - STEPS[1] - 164, h: 8, radius: 4, fill: GREEN, group: g3t }),
    vec({ id: 'jp3_link_3', name: 'Next link', path: dashes(STEPS[3] - STEPS[2] - 164, 10, 12), viewBox: `0 0 ${STEPS[3] - STEPS[2] - 164} 4`, strokeOnly: true, baseStroke: 6, sw: 6, fill: GREY, x: STEPS[2] + 92, y: STEP_Y - 2, w: STEPS[3] - STEPS[2] - 164, h: 4, group: g3t }),
    ...step(0, 'Scheduled', { fill: '#0F2A2A', stroke: GREEN, icon: iconAt('jp3_step_1_icon', 'icon-clock', STEPS[0], 70, GREEN) }),
    ...step(1, 'Boarding', { fill: '#0F2A2A', stroke: GREEN, icon: iconAt('jp3_step_2_icon', 'icon-briefcase', STEPS[1], 70, GREEN) }),
    ...step(2, 'In flight', { r: 92, fill: BLUE, gradient: null, stroke: '#A9D0FF', sw: 8, shadow: GLOW(1, 50), bold: true, labelColor: WHITE, icon: iconAt('jp3_step_3_icon', null, STEPS[2], 104, WHITE, { path: PLANE, viewBox: '0 0 100 100' }) }),
    ...step(3, 'Landed', { fill: '#1A2440', stroke: '#3A4666', icon: iconAt('jp3_step_4_icon', null, STEPS[3], 70, '#8D99B8', { path: PLANE, viewBox: '0 0 100 100', rot: 28 }) }),
    ...planes('jp3_sky', [[120, 1560, 56, -30], [470, 1440, 50, 200], [980, 1600, 54, -150], [560, 1640, 46, 20]], { opacity: 0.75 }),
    text({ id: 'jp3_note_text', name: 'Handwritten note', content: 'no need to unlock', font: HAND, weight: 700, size: 104, lh: 1.0, color: WHITE, align: 'center', x: 153, y: 1262, w: 900, rot: -6, group: g3n }),
    // Centred, with the arrow's tip near the middle: on wider boards the note keeps its
    // offset from the centre while the phone shrinks, and an arrow near the edge missed it.
    vec({ id: 'jp3_note_arrow', name: 'Arrow', path: 'M150 8 C170 120 140 250 60 330 M60 330 L64 268 M60 330 L118 306', viewBox: '0 0 180 340', strokeOnly: true, baseStroke: 10, sw: 10, fill: WHITE, x: 700, y: 1410, w: 180, h: 340, group: g3n }),
    phone('jp3_phone', 'lock', P3.x, P3.y, P3.w, g3p, { shadow: SH(0.6, 40, 110) }),
  ],
});

// =========================================================== board 4: never miss a gate change
const g4h = group('jp4_head', 'Headline'), g4p = group('jp4_phone', 'Phone'), g4a = group('jp4_alert_1', 'Gate alert (sample)'), g4b = group('jp4_alert_2', 'Boarding alert (sample)');
const P4 = { x: 153, y: 820, w: 900 };
const alertCard = (id, g, x, y, w, o) => [
  rect({ id: id + '_bg', name: 'Alert card', x, y, w, h: 214, radius: 52, fill: WHITE, gradient: { color1: '#FFFFFF', color2: '#EEF3FC', angle: 180 }, shadow: SH(0.5, 30, 80), group: g }),
  rect({ id: id + '_icon_bg', name: 'Icon tile', x: x + 34, y: y + 42, w: 130, h: 130, radius: 36, fill: o.tile, group: g }),
  vec({ id: id + '_icon', name: 'Icon', lib: o.lib, path: o.path, viewBox: o.viewBox, fill: o.iconColor, x: x + 64, y: y + 72, w: 70, h: 70, rot: o.rot || 0, group: g }),
  text({ id: id + '_title', name: 'Alert title (sample)', content: o.title, font: BODY, weight: 700, size: 52, lh: 1.0, color: INK, x: x + 198, y: y + 46, w: w - 330, group: g }),
  text({ id: id + '_time', name: 'Alert time (sample)', content: o.time, font: BODY, weight: 600, size: 40, lh: 1.0, color: MUTED, align: 'right', x: x + w - 160, y: y + 50, w: 120, group: g }),
  text({ id: id + '_body', name: 'Alert text (sample)', content: o.body, font: BODY, weight: 500, size: 44, lh: 1.0, color: MUTED, x: x + 198, y: y + 124, w: w - 240, group: g }),
];
const b4 = board({
  id: 'jetpeek_4', name: 'Never miss a gate change', bg: '#0A1636', gradient: BG,
  elements: [
    word('jp4_title_1', g4h, 'Never miss a', { size: 140, align: 'center', x: 40, w: 1126, baseline: 250 }),
    ...pillWord('jp4_gate', g4h, 'gate', 82, 410, 247, { size: 120 }),
    word('jp4_title_2', g4h, 'change', { name: 'Glowing word', size: 210, gradient: GLOW_FILL, outline: { color: '#2A6BEA', width: 12 }, shadow: GLOW(0.95, 46), x: 429, w: 740, baseline: 470 }),
    art({ id: 'jp4_bell', name: 'Gold bell (3D picture)', src: obj('bell-gold'), x: 870, y: 640, h: 380, rot: 16 }),
    ...planes('jp4_sky', [[180, 650, 56, -35], [1105, 1260, 46, -100], [55, 2330, 46, -80]], { opacity: 0.8 }),
    phone('jp4_phone', 'detail', P4.x, P4.y, P4.w, g4p),
    ...alertCard('jp4_alert_1', g4a, 40, 1420, 980, { tile: '#FFF1D6', lib: 'icon-bell', iconColor: AMBER, title: 'Gate changed to B32', time: 'now', body: 'Auroline 214 now boards at B32' }),
    ...alertCard('jp4_alert_2', g4b, 186, 1980, 980, { tile: '#E3EEFF', path: PLANE, viewBox: '0 0 100 100', iconColor: BLUE, rot: -45, title: 'Boarding in 20 min', time: '9:50', body: 'Group 2 boards at 10:18' }),
  ],
});

// =========================================================== board 5: all your trips in one place
const g5h = group('jp5_head', 'Headline'), g5p = group('jp5_phone', 'Phone');
const P5 = { x: 153, y: 820, w: 900 };
const b5 = board({
  id: 'jetpeek_5', name: 'All your trips in one place', bg: '#0A1636', gradient: BG,
  elements: [
    word('jp5_title_1', g5h, 'All your', { size: 150, x: 163, w: 560, baseline: 246 }),
    ...pillWord('jp5_trips', g5h, 'trips', 719, 196, 260, { size: 120 }),
    glowWord('jp5_title_2', g5h, 'in one place', { size: 180, baseline: 470 }),
    ...planes('jp5_sky', [[960, 690, 54, -150], [180, 740, 50, -30], [1105, 1500, 46, -100]], { opacity: 0.8 }),
    phone('jp5_phone', 'trips', P5.x, P5.y, P5.w, g5p),
    art({ id: 'jp5_plane', name: 'Airliner from the side (3D picture)', src: obj('airliner-side'), x: 65, y: 2259, w: 730, rot: -5, shadow: GLOW(0.5, 50) }),
  ],
});

// =========================================================== board 6: your year in the air
const g6h = group('jp6_head', 'Headline'), g6p = group('jp6_phone', 'Phone'), g6c = group('jp6_chip', 'Distance chip (sample)');
const P6 = { x: 153, y: 820, w: 900 };
const b6 = board({
  id: 'jetpeek_6', name: 'Your year in the air', bg: '#0A1636', gradient: BG,
  elements: [
    word('jp6_title_1', g6h, 'Your', { size: 150, x: 280, w: 340, baseline: 246 }),
    ...pillWord('jp6_year', g6h, 'year', 624, 196, 245, { size: 120 }),
    glowWord('jp6_title_2', g6h, 'in the air', { size: 210, baseline: 476 }),
    ...planes('jp6_sky', [[960, 690, 54, -150], [55, 1300, 46, -80]], { opacity: 0.8 }),
    phone('jp6_phone', 'stats', P6.x, P6.y, P6.w, g6p),
    art({ id: 'jp6_globe', name: 'Night globe with flight paths (3D picture)', src: obj('night-globe-routes'), x: 40, y: 1790, w: 720, shadow: GLOW(0.8, 60) }),
    rect({ id: 'jp6_chip_bg', name: 'Chip', x: 666, y: 2300, w: 500, h: 150, radius: 75, fill: WHITE, shadow: SH(0.5, 24, 60), group: g6c }),
    text({ id: 'jp6_chip_text', name: 'Countries (sample)', content: '9 countries', font: BODY, weight: 800, size: 64, lh: 1.0, color: INK, align: 'center', x: 666, y: 2335, w: 500, group: g6c }),
  ],
});

writeTemplate('jetpeek-flights', {
  id: 'template_jetpeek_flights',
  name: 'Jetpeek Flight Tracker',
  description: 'App Store & Play Store screenshots for a flight tracker, live flight status, travel, trip planner or airport app. A deep navy night sky over the glowing horizon of the Earth at night, white rounded Baloo 2 headlines with one glowing blue word and one word on a pill. Six boards: a 3D airliner that climbs from the first board into the second over a boarding pass card, an airport pin and a laurel rating badge, a live route map in a tilted phone, a status timeline over a second horizon with a handwritten note pointing at a Lock Screen live activity, gate and boarding alerts popping out of the flight details beside a gold bell, a trips list with an airliner seen from the side, and a year in numbers with a 3D night globe. The boarding pass, pills, timeline, alerts, badge and small planes are shapes and text, so their colours and words change in the editor. The airliners, the two Earth horizons, the globe and the bell are 3D pictures in the Images palette (3D objects), and the screens in the phones are pictures: swap them for your own. The airline, flight numbers, times, gates, rating and the year in numbers are samples, marked in the layer names.',
  previewImage: '/data/projects/previews/jetpeek-flights.jpg',
  timestamp: '2026-12-07T00:00:00.000Z',
  projectData: [b1, b2, b3, b4, b5, b6],
});
