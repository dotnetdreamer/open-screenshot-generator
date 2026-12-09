// Orlume AI Portraits: 6 boards. node orlume.mjs
// Near-black boards, heavy Inter Tight lines with one big cream word, and a 3D silver camera
// that runs from board 1 onto board 2. Boards 1 to 3 follow their reference's layout point for
// point: a phone turned 4.75 degrees reads a glowing selfie, a wall of style cards with the camera
// over its bottom left stands over a four-line headline, and a clip card plays with hearts
// floating up its right edge over a row of four more clips. Board 4 pops the style picker's
// mood chips and a picked card out of the phone, board 5 shows three badges for where the
// finished photos go, and board 6 ends on a fan of portraits, a rating and a button.
// The style cards, profile pictures, screens and the clip photo are pictures (screens/orlume.js);
// the camera and the hearts are in the Images palette (3D objects); labels, counts, chips,
// badges, the rating and the button are shapes and text.
import { text, rect, circle, vec, image, art, device, board, group, phoneH, spin, writeTemplate } from './lib.mjs';

const INK = '#F7F3EC', CREAM = '#F1DDB8', GOLD = '#E2BF84', DARK = '#1A1411';
const TYPE = 'Inter Tight', NAME_FONT = 'Bricolage Grotesque';
const BG_COLOR = '#15120F';
const BG = { color1: '#1E1A16', color2: '#0B0908', angle: 180 };
// The phones and every card have a thin silver edge, as in the reference.
const SILVER = '#C3BFB8', RIM = 'rgba(214,210,204,0.85)';
const GOLD_FILL = { color1: '#FFF1D2', color2: '#C99D5E', angle: 135 };
const GLOW = (a = 0.16, b = 110) => ({ x: 0, y: 0, blur: b, color: `rgba(241,221,184,${a})` });
const DROP = (a = 0.55, y = 30, b = 70) => ({ x: 0, y, blur: b, color: `rgba(0,0,0,${a})` });
const screen = (n) => `/data/projects/orlume-portraits-screen-${n}.jpg`;
const photo = (n) => `/data/projects/orlume-portraits-style-${n}.jpg`;
const avatar = (n) => `/data/projects/orlume-portraits-avatar-${n}.jpg`;
const obj = (n) => `/elements/images/objects/object-${n}.png`;
const STYLE = {
  linen: 'Linen Studio', sunset: 'Sunset Glow', snow: 'First Snow', sea: 'Sea Breeze', autumn: 'Copper Leaves', neon: 'Neon Night',
  noir: 'Silver Film', velvet: 'Velvet Room', dunes: 'Desert Dusk', bloom: 'Garden Bloom', rooftop: 'Blue Hour', lights: 'Fairy Lights',
};

// ------------------------------------------------------------- type
// Inter Tight's box is 1.21 em tall (0.97 over the baseline, 0.24 under). In lib.mjs's text box
// (1.32 x the size, the line centred in it) the baseline sits 1.025 x the size below the top.
const BASE = 1.025;
// Ink of the placed words in Inter Tight 800 at 100 px (measured in the browser): where it
// starts past the pen and how wide it is with no tracking.
const INK100 = {
  Strike: [1, 274], 'your pose': [-1, 465], 'in bold': [3, 306], lights: [3, 261],
  'Snow at noon,': [1, 661], then: [0, 213], dunes: [1, 293], 'by six': [3, 268],
  'Press play,': [3, 501], it: [3, 60], 'moves.': [3, 337],
};
// One word placed by its ink: x0 is its left ink edge, track the px between letters.
const word = (id, g, content, o) => {
  const [start, w0] = INK100[content], s = o.size, ls = Math.round((o.track ?? 0) * 3) / 10;
  const inkW = (w0 * s) / 100 + (content.length - 1) * (ls / 0.3);
  return text({
    id, name: o.name ?? 'Title', content, font: TYPE, weight: 800, size: s, lh: 1, ls: ls || undefined, color: o.color ?? INK,
    align: 'left', x: o.x0 - 2 - (start * s) / 100, y: o.baseline - BASE * s, w: Math.ceil(inkW + 0.12 * s + 8), group: g,
  });
};
// A centred line placed by its baseline (boards 4 to 6).
const line = (id, g, content, o) => text({
  id, name: o.name ?? 'Title', content, font: TYPE, weight: o.weight ?? 800, size: o.size, lh: 1,
  ls: o.track ? Math.round(o.track * 3) / 10 : undefined, color: o.color ?? INK, align: o.align ?? 'center',
  x: o.x ?? 53, y: Math.round(o.baseline - BASE * o.size), w: o.w ?? 1100, group: g,
});

// ------------------------------------------------------------- the app's mark and name
// A gold ring with a spark at its upper right, as on the screens. Its ink fills x 9.5 to 92 and
// y 6 to 91.5 of its 100 x 100 box.
const RING = 'M9.5 56A35.5 35.5 0 1 0 80.5 56A35.5 35.5 0 1 0 9.5 56ZM20.5 56A24.5 24.5 0 1 0 69.5 56A24.5 24.5 0 1 0 20.5 56Z';
const SPARK = 'M76 6C77.6 17 81 20.4 92 22C81 23.6 77.6 27 76 38C74.4 27 71 23.6 60 22C71 20.4 74.4 17 76 6Z';
const mark = (id, g, x, y, s) => vec({ id, name: 'Logo mark', path: RING + SPARK, viewBox: '0 0 100 100', evenodd: true, fill: GOLD, gradient: GOLD_FILL, x, y, w: s, h: s, group: g });
// "orlume" in Bricolage Grotesque 700 with -2.8 % tracking: its ink is 3.27 x the size wide and
// starts 0.03 x the size past the pen; its baseline sits 0.99 x the size below its box's top and
// its lowercase letters are about half the size tall.
const nameText = (id, g, inkX, baseline, s) => text({
  id, name: 'App name', content: 'orlume', font: NAME_FONT, weight: 700, size: s, lh: 1, ls: Math.round(-0.028 * s * 3) / 10, color: CREAM,
  x: inkX - 2 - 0.03 * s, y: baseline - 0.99 * s, w: Math.ceil(3.27 * s + 30), group: g,
});
// The mark and name with their ink in the box (x0, x1) across and centred on cy.
const wordmark = (id, x0, x1, cy, S) => {
  const g = group(id, 'App name'), gap = 0.12 * S, s = (x1 - x0 - 0.825 * S - gap) / 3.27;
  const mx = x0 - 0.095 * S, my = cy - 0.4875 * S;
  return [mark(id + '_mark', g, mx, my, S), nameText(id + '_name', g, mx + 0.92 * S + gap, my + 0.56 * S + 0.25 * s, s)];
};
// The app icon (the mark on a dark tile) beside the name.
const appChip = (id, y) => {
  const g = group(id, 'App icon and name'), S = 132, gap = 26, s = 72, nameW = 3.27 * s, x0 = 603 - (S + gap + nameW) / 2;
  return [
    rect({ id: id + '_tile', name: 'App icon', x: x0, y, w: S, h: S, radius: S * 0.24, fill: '#1E1915', gradient: { color1: '#30281F', color2: '#0E0B09', angle: 160 }, stroke: 'rgba(241,221,184,0.3)', sw: 2, shadow: GLOW(0.22, 50), group: g }),
    mark(id + '_mark', g, x0 + S * 0.15, y + S * 0.15, S * 0.7),
    nameText(id + '_name', g, x0 + S + gap, y + S / 2 + 18, s),
  ];
};

// ------------------------------------------------------------- cards
const bottomCorners = (r) => ({ borderRadiusType: 'individual', borderRadiusTopLeft: 0, borderRadiusTopRight: 0, borderRadiusBottomRight: r, borderRadiusBottomLeft: r });
const shade = (id, g, x, y, w, h, r, a = 0.62) => ({ ...rect({ id, name: 'Label shade', x, y, w, h, fill: 'rgba(0,0,0,0)', gradient: { color1: 'rgba(0,0,0,0)', color2: `rgba(0,0,0,${a})`, angle: 180 }, group: g }), ...bottomCorners(r) });
// A style photo with a shade under its label, the label and a thin silver rim; (x, y) is its
// top left. o.label: false leaves the shade and the label out (a card mostly hidden or cut).
const card = (id, g, style, x, y, w, h, o = {}) => {
  const r = o.radius ?? w * 0.11, size = o.size ?? w * 0.098;
  return [
    image({ id: id + '_photo', name: 'Style photo (picture)', src: photo(style), x, y, w, h, fit: 'cover', radius: r, shadow: o.shadow, group: g }),
    o.label === false ? null : shade(id + '_shade', g, x, y + h * 0.7, w, h * 0.3, r),
    o.label === false ? null : text({ id: id + '_label', name: 'Style name (sample)', content: STYLE[style], font: TYPE, weight: 600, size, lh: 1, color: '#FFFFFF', x: x + w * 0.045, y: y + h - w * 0.086 - BASE * size, w: w * 0.92, group: g }),
    rect({ id: id + '_rim', name: 'Rim', x, y, w, h, radius: r, fill: 'rgba(255,255,255,0)', stroke: RIM, sw: o.rim ?? 4, group: g }),
  ].filter(Boolean);
};

// ------------------------------------------------------------- phones
// A flat phone with a hollow silver frame (outline style): the frame is a border 1.4 % of the
// width, and the screen sits inside it by 2.8 % of the width across and 2.4 % down, the
// screenshot covering it. screenAt maps a point (sx, sy) of the screens' 402 x 874 CSS px to
// the board, for a phone that is not turned.
const phone = (id, x, y, w, src, g, extra = {}) => device({ id, name: 'Phone', x, y, w, h: phoneH(w), src, frameColor: SILVER, group: g, extra: { frameStyle: 'outline' }, ...extra });
const screenAt = (x, y, w) => {
  const b = Math.max(2, 0.014 * w), iw = w - 2 * b - 0.056 * w, ih = phoneH(w) - 2 * b - 0.048 * w;
  const sc = Math.max(iw / 1206, ih / 2622), k = 3 * sc;
  const ox = x + b + 0.028 * w + (iw - 1206 * sc) / 2, oy = y + b + 0.024 * w + (ih - 2622 * sc) / 2;
  return { k, at: (sx, sy) => [ox + k * sx, oy + k * sy] };
};

// =========================================================== board 1: strike your pose
// The phone turns 5.6 degrees clockwise (the reference's edges fit at 5.3 to 6) and runs off
// the bottom; its left frame leaves the board near the bottom left corner. Its island is clear,
// as the reference shows none and the app's name sits under it. Its screen (screens/orlume.js)
// was laid out so the selfie, heading and button land where the reference has them. A line of
// light crosses the phone and runs past its right edge. The camera is board 2's.
const g1h = group('or1_head', 'Headline'), g1p = group('or1_phone', 'Phone and light');
const P1 = { cx: 546.8, cy: 1902.4, w: 1006, rot: 5.6 };
const STREAK = { cx: 550, cy: 2004.5, rot: 6.07 };
const streak = (id, name, len, h, fill, opacity, blur, along = 0) => {
  const a = (STREAK.rot * Math.PI) / 180, cx = STREAK.cx + along * Math.cos(a), cy = STREAK.cy + along * Math.sin(a);
  return circle({ id, name, x: cx - len / 2, y: cy - h / 2, w: len, h, rot: STREAK.rot, fill, opacity, blur, group: g1p });
};
const b1 = board({
  id: 'orlume_1', name: 'Strike your pose', bg: BG_COLOR, gradient: BG,
  elements: [
    ...wordmark('or1_app', 463, 746, 170, 104),
    word('or1_title_1', g1h, 'Strike', { size: 146, track: 2.8, x0: 186, baseline: 423 }),
    word('or1_title_2', g1h, 'your pose', { size: 91, track: -4, x0: 630, baseline: 423 }),
    word('or1_title_3', g1h, 'in bold', { size: 90, x0: 465, baseline: 490 }),
    word('or1_title_4', g1h, 'lights', { size: 296, track: 7, x0: 203, baseline: 708, color: CREAM }),
    phone('or1_phone', P1.cx - P1.w / 2, P1.cy - phoneH(P1.w) / 2, P1.w, screen('add'), g1p, { rot: P1.rot, extra: { frameStyle: 'outline', notchColor: 'transparent' } }),
    streak('or1_light_glow', 'Light glow', 1120, 50, '#F3D9B0', 0.4, 18),
    streak('or1_light_hot', 'Light glow', 560, 16, '#FFF6E6', 0.75, 5, 60),
    streak('or1_light', 'Line of light', 1110, 8, '#FFFFFF', 0.95, 1.5),
  ],
});

// =========================================================== board 2: snow at noon
// Three rows of tall style cards on a pitch of 361 px, the middle row half a pitch over, cut by
// the board's edges as in the reference. The camera from board 1 lies over row 3's two left
// cards, so those have no labels; neither do the two cards the edges cut. The headline is four
// lines, the third one huge and cream.
// The cards' photos, shades and rims are one group and their names another. Every device reads
// a board with no phone by its main picture, the largest cluster of cards fully on the board,
// and a group joins whole: so the wall is one picture there, cut cards and all. With a group a
// card, five cards made the picture and the cut ones were strewn round the corners; with the
// names in the wall's group too, the wall became a row of text and the board fell back to
// plain scaling.
const g2h = group('or2_head', 'Headline');
const CARD2 = { w: 326, h: 584, r: 36 };
// Each card has the reference card's tone at its place: light and warm at the top left, a red
// jacket in the snow, a black and white close-up, flowers, autumn leaves, the sea, a dark
// evening, and a light studio at the bottom right.
const ROWS = [
  { y: -100, xs: [-164, 198, 559, 921], styles: ['sunset', 'snow', 'noir', 'bloom'], labels: [false, true, true, true] },
  { y: 522, xs: [15, 378, 739, 1100], styles: ['autumn', 'sea', 'dunes', 'lights'], labels: [true, true, true, false] },
  { y: 1144, xs: [-164, 198, 559, 921], styles: ['neon', 'rooftop', 'velvet', 'linen'], labels: [false, false, true, true] },
];
const gWall = group('or2_wall', 'Style wall'), gNames = group('or2_names', 'Style names');
const wall = ROWS.flatMap((row, r) => row.xs.flatMap((x, c) => {
  const n = r * 4 + c + 1;
  const els = card(`or2_card_${n}`, gWall, row.styles[c], x, row.y, CARD2.w, CARD2.h, { radius: CARD2.r, size: 32, label: row.labels[c] });
  for (const e of els) if (e.type === 'text') { e.groupId = gNames.id; e.groupName = gNames.name; }
  return els;
}));
// The camera: a 1323 x 1084 picture, its lens 688 px across with its middle at (963, 750). At
// this size, turned 3 degrees back, its left end and lens sit on the reference's; its right end
// stops 60 px short of the reference camera's.
const CAM = { x: -326.7, y: 1244.7, w: 873, rot: -3 };
const b2 = board({
  id: 'orlume_2', name: 'Snow at noon, dunes by six', bg: BG_COLOR, gradient: BG,
  elements: [
    ...wall,
    art({ id: 'or2_camera', name: 'Vintage camera (3D picture), runs onto board 1', src: obj('vintage-camera'), x: CAM.x, y: CAM.y, w: CAM.w, rot: CAM.rot, shadow: DROP(0.6, 36, 72), span: true }),
    word('or2_title_1', g2h, 'Snow at noon,', { size: 113, track: 0.5, x0: 232, baseline: 2078 }),
    word('or2_title_3', g2h, 'dunes', { size: 312, track: -15, x0: 174, baseline: 2375, color: CREAM }),
    word('or2_title_2', g2h, 'then', { size: 99, track: -1, x0: 512, baseline: 2158 }),
    word('or2_title_4', g2h, 'by six', { size: 103, track: -3.8, x0: 481, baseline: 2478 }),
  ],
});
// On a Mac the headline goes beside the wall. The camera keeps to the left edge it crosses, so
// with the words on the left (the automatic pick) it lay over "dunes"; with the wall on the
// left it lies over the wall's corner, as here.
b2.deviceSets = { mac: { layout: 'beside-flipped' } };

// =========================================================== board 3: press play
// A clip card (a photo, not a phone) with a play button, its counts up the right edge and 3D
// hearts floating up over that edge; the handle, caption and a progress bar at its foot; then
// a row of four more clips. The counts, handle, caption and times are samples.
const g3h = group('or3_head', 'Headline'), g3c = group('or3_clip', 'Clip card'), g3r = group('or3_row', 'More clips');
const CLIP = { x: 107, y: 560, w: 997, h: 1506, r: 50 };
const HEART_AR = 740 / 760;
// [middle x, middle y, width, turn]; the last two make the big double heart
const HEARTS = [[1094, 527, 40, 10], [1026, 740, 52, -8], [1105, 912, 58, 12], [999, 1052, 78, -10], [1072, 1243, 106, 12], [1017, 1295, 82, -10]];
const count = (id, content, baseline) => text({ id, name: 'Count (sample)', content, font: TYPE, weight: 700, size: 36, lh: 1, color: '#FFFFFF', align: 'center', x: 959, y: baseline - BASE * 36, w: 120, group: g3c });
// A path in a 24 x 24 box, scaled so its ink (bx0, by0)-(bx1, by1) fills the board box (x, y, w).
const icon = (id, name, path, ink, x, y, w) => {
  const k = w / (ink[2] - ink[0]);
  return vec({ id, name, path, viewBox: '0 0 24 24', fill: '#FFFFFF', x: x - ink[0] * k, y: y - ink[1] * k, w: 24 * k, h: 24 * k, group: g3c });
};
// The four clips are one group: as four groups they were four rows of their own, and the
// Mac's text column stacked them one under another.
const THUMBS = [[82, 'linen', '0:05'], [347, 'snow', '0:08'], [616, 'bloom', '0:06'], [881, 'autumn', '0:04']];
const thumb = ([x, style, time], i) => {
  const n = i + 1, y = 2162, w = 244, h = 376, r = 34, id = `or3_clip_${n}`, g = g3r;
  return [
    image({ id: id + '_photo', name: 'Style photo (picture)', src: photo(style), x, y, w, h, fit: 'cover', radius: r, group: g }),
    shade(id + '_shade', g, x, y + h - 120, w, 120, r, 0.6),
    rect({ id: id + '_time_bg', name: 'Time chip', x: x + w - 82, y: y + 22, w: 68, h: 30, radius: 15, fill: 'rgba(15,13,12,0.55)', group: g }),
    text({ id: id + '_time', name: 'Clip length (sample)', content: time, font: TYPE, weight: 700, size: 20, lh: 1, color: '#FFFFFF', align: 'center', x: x + w - 82, y: y + 22, w: 68, h: 30, group: g }),
    vec({ id: id + '_play', name: 'Play', path: 'M2 1.5v17l15-8.5z', viewBox: '0 0 20 20', fill: '#FFFFFF', x: x + 18, y: y + h - 40, w: 22, h: 22, group: g }),
    text({ id: id + '_name', name: 'Style name (sample)', content: STYLE[style], font: TYPE, weight: 600, size: 22, lh: 1, color: '#FFFFFF', x: x + 44, y: y + h - 22 - BASE * 22 + 1, w: w - 52, group: g }),
    rect({ id: id + '_rim', name: 'Rim', x, y, w, h, radius: r, fill: 'rgba(255,255,255,0)', stroke: RIM, sw: 3, group: g }),
  ];
};
const b3 = board({
  id: 'orlume_3', name: 'Press play, it moves', bg: BG_COLOR, gradient: BG,
  elements: [
    word('or3_title_1', g3h, 'Press play,', { size: 119, track: 1.4, x0: 295, baseline: 213 }),
    // "it" is narrower than the reference's first word, so both words are tracked a little
    // looser and the gap between them is wider: the line still runs from x 120 to 1085.
    word('or3_title_2', g3h, 'it', { size: 218, track: 6, x0: 118.5, baseline: 423 }),
    word('or3_title_3', g3h, 'moves.', { size: 218, track: 7, x0: 316, baseline: 423, color: CREAM }),
    image({ id: 'or3_clip_photo', name: 'Clip photo (picture)', src: '/data/projects/orlume-portraits-clip.jpg', x: CLIP.x, y: CLIP.y, w: CLIP.w, h: CLIP.h, fit: 'cover', radius: CLIP.r, group: g3c }),
    shade('or3_clip_shade', g3c, CLIP.x, CLIP.y + CLIP.h - 520, CLIP.w, 520, CLIP.r, 0.66),
    circle({ id: 'or3_play_bg', name: 'Play button', x: 508, y: 1221, w: 184, h: 184, fill: '#FFFFFF', opacity: 0.94, shadow: DROP(0.3, 10, 30), group: g3c }),
    vec({ id: 'or3_play', name: 'Play', path: 'M2 1.5v17l15-8.5z', viewBox: '0 0 20 20', fill: '#8A3A2A', x: 574, y: 1281, w: 64, h: 64, group: g3c }),
    count('or3_likes', '24.1K', 1387),
    icon('or3_comment_icon', 'Comments', 'M12 4.5c4.6 0 8 3 8 6.8s-3.4 6.8-8 6.8c-1 0-2-.1-2.9-.4L5 19.5l1.2-3.6C4.8 14.7 4 13.1 4 11.3 4 7.5 7.4 4.5 12 4.5z', [4, 4.5, 20, 19.5], 979, 1450, 82),
    count('or3_comments', '860', 1575),
    icon('or3_share_icon', 'Share', 'M20 4.5L3.5 11l6.2 2.3L12 19.5l8-15z', [3.5, 4.5, 20, 19.5], 980, 1636, 80),
    count('or3_shares', '3.2K', 1763),
    circle({ id: 'or3_me_ring', name: 'Picture ring', x: 166, y: 1862, w: 129, h: 129, fill: '#FFFFFF', group: g3c }),
    image({ id: 'or3_me', name: 'Profile picture (picture)', src: avatar('linen'), x: 172, y: 1868, w: 117, h: 117, fit: 'cover', radius: 58.5, group: g3c }),
    text({ id: 'or3_handle', name: 'Handle (sample)', content: '@you', font: TYPE, weight: 700, size: 52, lh: 1, color: '#FFFFFF', x: 320, y: 1909 - BASE * 52, w: 220, group: g3c }),
    text({ id: 'or3_caption', name: 'Caption (sample)', content: 'Sunday in the park, now moving', font: TYPE, weight: 500, size: 42, lh: 1, color: 'rgba(255,255,255,0.86)', x: 320, y: 1976 - BASE * 42, w: 740, group: g3c }),
    rect({ id: 'or3_bar', name: 'Progress bar', x: 121, y: 2049, w: 968, h: 16, radius: 8, fill: 'rgba(255,255,255,0.3)', group: g3c }),
    rect({ id: 'or3_bar_done', name: 'Progress', x: 121, y: 2049, w: 562, h: 16, radius: 8, fill: '#FFFFFF', group: g3c }),
    rect({ id: 'or3_clip_rim', name: 'Rim', x: CLIP.x, y: CLIP.y, w: CLIP.w, h: CLIP.h, radius: CLIP.r, fill: 'rgba(255,255,255,0)', stroke: RIM, sw: 4, group: g3c }),
    ...HEARTS.map(([cx, cy, w, rot], i) => art({ id: `or3_heart_${i + 1}`, name: 'Heart (3D picture)', src: obj('heart'), x: cx - w / 2, y: cy - (w * HEART_AR) / 2, w, rot, shadow: DROP(0.4, 8, 20), group: g3c })),
    ...THUMBS.flatMap(thumb),
  ],
});

// The cream lines of boards 4 to 6, in px. On a Mac the words go in a column 946 px wide with
// type 1.14 times bigger, so each line keeps to about 790 px of ink here: bigger, "skip the trip",
// "every profile" and "your close-up" broke there and left a word alone on the second line.
const CREAM_FIT = { 'skip the trip': 157, 'every profile': 148, 'your close-up': 131 };

// =========================================================== board 4: pick a mood
// The mood chips and the picked Sunset Glow card pop out of the styles screen. Each copy is
// centred where its original is (screens/orlume.js), bigger and turned a little, so it hides
// the original after the nudge. The chips sit on a bar of their own: popped one by one, the gaps
// between the bigger chips showed slivers of the chips under them. The card goes up a little, so
// its top edge covers the Linen Studio label of the card above whole (lower down, the label
// showed half cut, and the card's bottom cut into the Shoot button's words). It turns clockwise,
// since turned the other way its bottom corner hid the N of Neon Night beside it, and goes left
// by 20 px, so its top corner stays off the F of First Snow. The chips keep the screen's font.
const g4h = group('or4_head', 'Headline'), g4p = group('or4_phone', 'Phone, mood chips and style card');
const P4 = { x: 163, y: 600, w: 880 };
const S4 = screenAt(P4.x, P4.y, P4.w);
// The chips on the screen, in CSS px: [label, left, width]; all of them 34 px tall at y 150.
const CHIPS = [['All', 16, 47], ['Studio', 71, 74.1], ['Outdoor', 153.1, 85.7], ['Night', 246.8, 66.8], ['Film', 321.7, 58.7]];
const chipBar = (() => {
  const s = S4.k * 1.36, pad = 10, left = 16, right = 380.4;
  const [cx] = S4.at((left + right) / 2, 0), cy = S4.at(0, 167)[1] + 6;
  const W = (right - left) * s + 2 * pad, H = 34 * s + 2 * pad;
  return spin([
    rect({ id: 'or4_chips_bg', name: 'Chip bar', x: cx - W / 2, y: cy - H / 2, w: W, h: H, radius: H / 2, fill: '#120F0D', stroke: 'rgba(241,221,184,0.22)', sw: 2, shadow: DROP(0.6, 24, 60), group: g4p }),
    ...CHIPS.flatMap(([label, x, w], i) => {
      const on = i === 0, bx = cx + (x - (left + right) / 2) * s, by = cy - (34 * s) / 2;
      return [
        rect({ id: `or4_chip_${i + 1}_bg`, name: 'Chip', x: bx, y: by, w: w * s, h: 34 * s, radius: 17 * s, fill: on ? CREAM : '#26211D', group: g4p }),
        text({ id: `or4_chip_${i + 1}_text`, name: 'Mood', content: label, font: NAME_FONT, weight: 600, size: 14 * s, lh: 1, color: on ? DARK : INK, align: 'center', x: bx, y: by, w: w * s, h: 34 * s, group: g4p }),
      ];
    }),
  ], cx, cy, -1.5);
})();
const pickedCard = (() => {
  // The Sunset Glow card: 179 x 268 at (16, 476) on the screen, its label 12 px in from the left
  // with its baseline 253 px below the card's top, in the screen's font.
  const s = S4.k * 1.3, [ox, oy] = S4.at(16 + 179 / 2, 476 + 268 / 2);
  const cx = ox - 20, cy = oy - 10, W = 179 * s, H = 268 * s, x = cx - W / 2, y = cy - H / 2, r = 18 * s;
  const tick = { x: x + W - 36 * s, y: y + 10 * s, d: 26 * s };
  return spin([
    image({ id: 'or4_card_photo', name: 'Style photo (picture)', src: photo('sunset'), x, y, w: W, h: H, fit: 'cover', radius: r, shadow: DROP(0.6, 30, 70), group: g4p }),
    shade('or4_card_shade', g4p, x, y + H - 64 * s, W, 64 * s, r),
    text({ id: 'or4_card_label', name: 'Style name (sample)', content: STYLE.sunset, font: NAME_FONT, weight: 600, size: 14 * s, lh: 1, color: '#FFFFFF', x: x + 12 * s, y: Math.round(y + 253.2 * s - 0.99 * 14 * s), w: W - 20 * s, group: g4p }),
    rect({ id: 'or4_card_rim', name: 'Picked rim', x, y, w: W, h: H, radius: r, fill: 'rgba(255,255,255,0)', stroke: CREAM, sw: 3 * s, group: g4p }),
    circle({ id: 'or4_card_check', name: 'Check', x: tick.x, y: tick.y, w: tick.d, h: tick.d, fill: CREAM, group: g4p }),
    vec({ id: 'or4_card_tick', name: 'Check mark', path: 'M5 12.5l4.5 4.5L19 7.5', viewBox: '0 0 24 24', strokeOnly: true, baseStroke: 3, sw: (3 * 14 * s) / 24, fill: DARK, x: tick.x + 6 * s, y: tick.y + 6 * s, w: 14 * s, h: 14 * s, group: g4p }),
  ], cx, cy, 3);
})();
const b4 = board({
  id: 'orlume_4', name: 'Pick a mood', bg: BG_COLOR, gradient: BG,
  elements: [
    line('or4_title_1', g4h, 'Pick a mood', { size: 118, track: -4.7, baseline: 250 }),
    line('or4_title_2', g4h, 'skip the trip', { size: CREAM_FIT['skip the trip'], track: -6.2, baseline: 416, color: CREAM }),
    phone('or4_phone', P4.x, P4.y, P4.w, screen('styles'), g4p),
    ...chipBar,
    ...pickedCard,
  ],
});

// =========================================================== board 5: one shoot, every profile
// Three badges, each a profile picture and where it goes, lie half over the phone (so they are
// in its group): beside her head, under her chin on the right, and over her shoulder.
const g5h = group('or5_head', 'Headline'), g5p = group('or5_phone', 'Phone and badges');
// label widths in Inter Tight 600 at 40 px (measured)
const badge = (id, label, tw, style, x, y) => {
  const H = 116, A = 92, pad = 12, gap = 20, w = pad + A + gap + tw + 40, ay = y + (H - A) / 2;
  const left = x === 'right' ? 1170 - w : x;
  return [
    rect({ id: id + '_bg', name: 'Badge', x: left, y, w, h: H, radius: H / 2, fill: '#1B1714', stroke: 'rgba(214,210,204,0.45)', sw: 2, shadow: DROP(0.55, 20, 50), group: g5p }),
    circle({ id: id + '_ring', name: 'Picture ring', x: left + pad - 3, y: ay - 3, w: A + 6, h: A + 6, fill: CREAM, group: g5p }),
    image({ id: id + '_photo', name: 'Profile picture (picture)', src: avatar(style), x: left + pad, y: ay, w: A, h: A, fit: 'cover', radius: A / 2, group: g5p }),
    text({ id: id + '_text', name: 'Where it goes', content: label, font: TYPE, weight: 600, size: 40, lh: 1, color: INK, x: left + pad + A + gap, y, w: tw + 24, h: H, group: g5p }),
  ];
};
const b5 = board({
  id: 'orlume_5', name: 'One shoot, every profile', bg: BG_COLOR, gradient: BG,
  elements: [
    line('or5_title_1', g5h, 'One shoot,', { size: 118, track: -4.7, baseline: 250 }),
    line('or5_title_2', g5h, 'every profile', { size: CREAM_FIT['every profile'], track: -5.9, baseline: 416, color: CREAM }),
    phone('or5_phone', 163, 590, 880, screen('shoot'), g5p),
    ...badge('or5_work', 'Work profile', 217, 'linen', 36, 980),
    ...badge('or5_dating', 'Dating app', 195, 'velvet', 'right', 1330),
    ...badge('or5_feed', 'Your feed', 172, 'sea', 36, 1690),
  ],
});

// =========================================================== board 6: ready for your close-up
// A fan of three styled portraits, a line of stars and a button. Only the middle card has a
// label: on the two behind it, the label ran under its edge. A tag on the middle card gives the
// fan a second line of words: with one, Every device read the fan as a row of text, not as the
// main picture, and the iPad and Mac layouts fell back to plain scaling. The fan is no more than
// 1.2 times as wide as it is tall, so on a Mac the words go beside it (wider, they went above it
// and the fan came out a sixth of the board's width), and the rating is one line rather than a
// laurel badge, which left the fan a quarter of an iPad's height.
const g6h = group('or6_head', 'Headline'), g6c = group('or6_cards', 'Style cards'), g6r = group('or6_rating', 'Rating (sample)'), g6b = group('or6_button', 'Button');
const fanCard = (id, style, cx, cy, w, deg, label) => spin(card(id, g6c, style, cx - w / 2, cy - w * 0.75, w, w * 1.5, { shadow: DROP(0.6, 30, 70), label, size: w * 0.088 }), cx, cy, deg);
const FAN = { cy: 1470, mid: 680, side: 580, dx: 230 };
// Stars, then "4.9 from 18K ratings" in Inter Tight 600 at 40 px: 360 px (measured).
const R6 = { y: 2060, s: 44, gap: 8, tw: 360 };
const ratingLine = (() => {
  const starsW = 5 * R6.s + 4 * R6.gap, x0 = 603 - (starsW + 22 + R6.tw) / 2;
  return [
    ...[0, 1, 2, 3, 4].map((i) => vec({ id: `or6_rating_star_${i + 1}`, name: 'Star', lib: 'star-5', x: x0 + i * (R6.s + R6.gap), y: R6.y, w: R6.s, h: R6.s, fill: GOLD, group: g6r })),
    line('or6_rating_text', g6r, '4.9 from 18K ratings', { name: 'Rating (sample)', size: 40, weight: 600, align: 'left', x: x0 + starsW + 22, w: R6.tw + 30, baseline: R6.y + R6.s / 2 + 14 }),
  ];
})();
const b6 = board({
  id: 'orlume_6', name: 'Ready for your close-up', bg: BG_COLOR, gradient: BG,
  elements: [
    ...appChip('or6_app', 190),
    line('or6_title_1', g6h, 'Ready for', { size: 100, track: -4, baseline: 528 }),
    line('or6_title_2', g6h, 'your close-up', { size: CREAM_FIT['your close-up'], track: -5.3, baseline: 666, color: CREAM }),
    circle({ id: 'or6_glow', name: 'Glow', x: 153, y: FAN.cy - 450, w: 900, h: 900, fill: GOLD, opacity: 0.14, blur: 140, group: g6c }),
    ...fanCard('or6_card_1', 'linen', 603 - FAN.dx, FAN.cy, FAN.side, -8, false),
    ...fanCard('or6_card_3', 'sunset', 603 + FAN.dx, FAN.cy, FAN.side, 8, false),
    ...fanCard('or6_card_2', 'neon', 603, FAN.cy, FAN.mid, 0),
    rect({ id: 'or6_card_2_tag_bg', name: 'Tag', x: 603 - FAN.mid / 2 + 32, y: FAN.cy - FAN.mid * 0.75 + 32, w: 134, h: 66, radius: 33, fill: CREAM, group: g6c }),
    text({ id: 'or6_card_2_tag', name: 'Tag', content: 'New', font: TYPE, weight: 700, size: 36, lh: 1, color: DARK, align: 'center', x: 603 - FAN.mid / 2 + 32, y: FAN.cy - FAN.mid * 0.75 + 32, w: 134, h: 66, group: g6c }),
    ...ratingLine,
    rect({ id: 'or6_button_bg', name: 'Button', x: 303, y: 2190, w: 600, h: 150, radius: 75, fill: CREAM, shadow: GLOW(0.3, 60), group: g6b }),
    text({ id: 'or6_button_text', name: 'Button text', content: 'Start your shoot', font: TYPE, weight: 700, size: 54, lh: 1, ls: -0.5, color: DARK, align: 'center', x: 303, y: 2190, w: 600, h: 150, group: g6b }),
  ],
});

writeTemplate('orlume-portraits', {
  id: 'template_orlume_portraits',
  name: 'Orlume AI Portraits',
  description: 'App Store & Play Store screenshots for an AI photo, AI headshot, AI portrait, AI selfie styles, avatar or photo to video app. Near-black boards with heavy Inter Tight headlines, each with one big cream word, and a 3D silver vintage camera that runs from board 1 onto board 2. Six boards: a tilted phone reading a glowing selfie, a wall of portrait style cards with the camera over its corner, a clip card with a play button, counts and 3D hearts floating up its edge over a row of four more clips, a style picker with its mood chips and a picked card popping out, a finished shoot with three badges for where the photos go, and a fan of styled portraits with a star rating and a button. The style cards, profile pictures and the clip are photos: library portraits set in scenes drawn in code. The labels, counts, chips, badges, the rating and the button are shapes and text, so their colours and words change in the editor. The camera and the hearts are 3D pictures in the Images palette (3D objects), and the screens in the phones are pictures: swap them for your own. The style names, the clip counts, handle, caption and times, and the rating with its count are samples, marked in the layer names, and so are the names and numbers on the screens.',
  previewImage: '/data/projects/previews/orlume-portraits.jpg',
  timestamp: '2026-12-08T00:00:00.000Z',
  projectData: [b1, b2, b3, b4, b5, b6],
});
