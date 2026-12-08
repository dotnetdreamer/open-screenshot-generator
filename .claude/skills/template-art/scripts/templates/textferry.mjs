// Textferry SMS Forwarding: 6 boards. node textferry.mjs
// Bright green and white boards with heavy all caps Poppins headlines and big phones: a
// notification popping out over the destinations list, destination tiles popping out of their
// grid, a sign-in code card over a phone in a hand, rule cards popping out, a 3D shield with
// privacy pills, and a 3D app icon with two badges and a button. The cards, tiles, chips, pills,
// badges and the button are shapes and text; the shield and the app icon are in the Images
// palette (3D objects).
import { text, rect, circle, vec, image, art, device, board, group, phoneH, spin, writeTemplate } from './lib.mjs';

const INK = '#0F1B14', WHITE = '#FFFFFF', GREEN = '#1FAE4B', SOFT = '#E8F7EC', MUTED = '#5E6E64', BODY_INK = '#3C4A42';
const HEAD = 'Poppins', UI = 'Inter Tight';
const FRAME = '#18201C';
const GREEN_BG = { color1: '#62D150', color2: '#23A33E', angle: 180 };
const WHITE_BG = { color1: '#FFFFFF', color2: '#ECF2EE', angle: 180 };
const SH = (a = 0.18, y = 30, b = 70) => ({ x: 0, y, blur: b, color: `rgba(10,40,20,${a})` });
const screen = (n) => `/data/projects/textferry-screen-${n}.jpg`;
const obj = (n) => `/elements/images/objects/object-${n}.png`;

// Poppins draws 1.4 em tall, so a box of lines x size gets 0.44 em more, or its first and last
// lines poke out of it.
const title = (id, g, content, size, y, color) => {
  const lines = content.split('\n').length;
  return text({ id, name: 'Title', content, font: HEAD, weight: 800, size, lh: 1, color, align: 'center', x: 53, y, w: 1100, h: Math.ceil(lines * size + 0.44 * size), group: g });
};
const subline = (id, g, content, y, color) => text({ id, name: 'Subtitle', content, font: HEAD, weight: 500, size: 46, lh: 1.2, color, align: 'center', x: 53, y, w: 1100, group: g });

// ------------------------------------------------------------- the app's mark
// The same mark as on the screens and the 3D icon (art3d/forward.js): a green rounded square with
// two white speech bubbles, one up on the left and one down on the right, and an arrow round the
// right from the first to the second.
const BUBBLES =
  'M25 18H47A11 11 0 0 1 58 29V32A11 11 0 0 1 47 43H33.4L21.5 52L25.9 43H25A11 11 0 0 1 14 32V29A11 11 0 0 1 25 18Z' +
  'M53 55H75A11 11 0 0 1 86 66V69A11 11 0 0 1 75 80H74.1L78.5 89L66.6 80H53A11 11 0 0 1 42 69V66A11 11 0 0 1 53 55Z';
const ARROW = 'M64 30.5C77 30.5 79.5 38 79.5 45.5M73.5 41L79.5 47.5L85.5 41';
const MARK_FILL = { color1: '#6EDC5F', color2: '#169A43', angle: 180 };
const appMark = (id, g, x, y, s, ring) => [
  rect({ id: id + '_tile', name: 'App icon', x, y, w: s, h: s, radius: s * 0.24, fill: GREEN, gradient: MARK_FILL, stroke: WHITE, sw: ring || 0, group: g }),
  vec({ id: id + '_bubble', name: 'App icon bubbles', path: BUBBLES, viewBox: '0 0 100 100', fill: WHITE, x, y, w: s, h: s, group: g }),
  vec({ id: id + '_arrow', name: 'App icon arrow', path: ARROW, viewBox: '0 0 100 100', strokeOnly: true, baseStroke: 6.5, sw: Math.round(s * 6.5) / 100, fill: WHITE, x, y, w: s, h: s, group: g }),
];
// The app's name beside its mark, centred on the board: 262 px is "Textferry" in Poppins 700 at 56 px.
const appChip = (id, y, dark) => {
  const g = group(id, 'App name'), S = 92, gap = 22, tw = 262, x0 = 603 - (S + gap + tw) / 2;
  return [
    ...appMark(id + '_mark', g, x0, y, S, dark ? 0 : 5),
    text({ id: id + '_name', name: 'App name', content: 'Textferry', font: HEAD, weight: 700, size: 56, lh: 1, color: dark ? INK : WHITE, x: x0 + S + gap, y: y + (S - 74) / 2, w: tw + 24, group: g }),
  ];
};

// ------------------------------------------------------------- icons of the destinations
// White glyphs on a coloured tile, drawn on a 24 unit grid like the screens' icons.
const TINT = { email: '#FF6A55', chat: '#7C5CFF', hook: '#FF9F1C', sheet: '#1FAE4B', laptop: '#24302A', filter: '#1FAE4B' };
const GLYPH = {
  chat: [
    { path: 'M4 6.5A2.5 2.5 0 0 1 6.5 4h7A2.5 2.5 0 0 1 16 6.5v4a2.5 2.5 0 0 1-2.5 2.5H9l-3.5 3v-3A2.5 2.5 0 0 1 4 10.5z' },
    { path: 'M18 9.5h.5A1.5 1.5 0 0 1 20 11v4a1.5 1.5 0 0 1-1.5 1.5H18V19l-3-2.5h-3.5A1.5 1.5 0 0 1 10 15v-.5', line: 1.9 },
  ],
  hook: [{ path: 'M9.5 14.5l5-5M11 6.8l1.6-1.6a3.8 3.8 0 0 1 5.4 5.4l-1.6 1.6M13 17.2l-1.6 1.6a3.8 3.8 0 0 1-5.4-5.4l1.6-1.6', line: 2.2 }],
  laptop: [{ path: 'M7.1 5.5h9.8a1.6 1.6 0 0 1 1.6 1.6v6.3a1.6 1.6 0 0 1-1.6 1.6H7.1a1.6 1.6 0 0 1-1.6-1.6V7.1a1.6 1.6 0 0 1 1.6-1.6zM3 18.2h18', line: 2.1 }],
  filter: [{ path: 'M5 7h14M7.5 12h9M10 17h4', line: 2.4 }],
};
const iconTile = (id, g, kind, x, y, s) => [
  rect({ id: id + '_bg', name: 'Icon tile', x, y, w: s, h: s, radius: s * 0.3, fill: TINT[kind], group: g }),
  ...GLYPH[kind].map((p, i) => vec({
    id: `${id}_glyph${i ? '_' + (i + 1) : ''}`, name: 'Icon', path: p.path, viewBox: '0 0 24 24', fill: WHITE,
    ...(p.line ? { strokeOnly: true, baseStroke: p.line, sw: (p.line * s * 0.6) / 24 } : {}),
    x: x + s * 0.2, y: y + s * 0.2, w: s * 0.6, h: s * 0.6, group: g,
  })),
];
const check = (id, g, x, y, s, ring = GREEN, tick = WHITE) => [
  circle({ id: id + '_dot', name: 'Check', x, y, w: s, h: s, fill: ring, group: g }),
  vec({ id: id + '_tick', name: 'Check mark', path: 'M27 52 L43 67 L74 35', viewBox: '0 0 100 100', strokeOnly: true, baseStroke: 12, sw: s * 0.12, fill: tick, x, y, w: s, h: s, group: g }),
];

// A phone that keeps the 1206 x 2622 screen shape; a point (sx, sy) of its screen (in the
// screens' 402 x 874 CSS px) lands at at(sx, sy).
const phone = (id, x, y, w, src, g, extra = {}) => device({ id, name: 'Phone', x, y, w, h: phoneH(w), src, frameColor: FRAME, shadow: SH(0.22, 40, 90), group: g, ...extra });
const screenAt = (x, y, w) => {
  const k = (0.944 * w) / 402;
  return { k, at: (sx, sy) => [x + 0.028 * w + k * sx, y + 0.024 * w + k * sy] };
};

// =========================================================== board 1: texts go out on their own
// The notification card lies over the top of the screen (its header repeats the app's name), so
// it is in the phone's group and moves with it. It reaches down past the screen's "Every new
// text goes to these places" line, which would otherwise show half cut under its edge.
const g1h = group('tf1_head', 'Headline'), g1p = group('tf1_phone', 'Phone and notification');
const P1 = { x: 143, y: 900, w: 920 };
const N1 = { x: 60, y: 1030, w: 1086, h: 284 };
const b1 = board({
  id: 'textferry_1', name: 'SMS on autopilot', bg: '#3DBA47', gradient: GREEN_BG,
  elements: [
    ...appChip('tf1_app', 140, false),
    title('tf1_title', g1h, 'SMS ON\nAUTOPILOT', 186, 268, WHITE),
    subline('tf1_sub', g1h, 'Texts land in your inbox and chat', 744, WHITE),
    phone('tf1_phone', P1.x, P1.y, P1.w, screen('home'), g1p),
    rect({ id: 'tf1_note_bg', name: 'Notification card', ...N1, radius: 54, fill: WHITE, shadow: SH(0.2, 30, 70), group: g1p }),
    ...appMark('tf1_note_icon', g1p, N1.x + 40, N1.y + 82, 120, 0),
    text({ id: 'tf1_note_app', name: 'App name', content: 'Textferry', font: UI, weight: 600, size: 36, lh: 1, color: MUTED, x: N1.x + 196, y: N1.y + 46, w: 500, group: g1p }),
    text({ id: 'tf1_note_time', name: 'Time (sample)', content: 'now', font: UI, weight: 600, size: 36, lh: 1, color: MUTED, align: 'right', x: N1.x + N1.w - 44 - 200, y: N1.y + 46, w: 200, group: g1p }),
    text({ id: 'tf1_note_title', name: 'Where it went', content: 'Sent to Email and Team chat', font: UI, weight: 700, size: 48, lh: 1, color: INK, x: N1.x + 196, y: N1.y + 102, w: 850, group: g1p }),
    text({ id: 'tf1_note_text', name: 'Message (sample)', content: 'Delivery: your parcel arrives today by 6 pm', font: UI, weight: 500, size: 40, lh: 1, color: BODY_INK, x: N1.x + 196, y: N1.y + 172, w: 850, group: g1p }),
  ],
});

// =========================================================== board 2: destinations
// Two tiles of the screen's grid pop out of it: each copy is centred where its tile is on the
// screen, bigger, nudged outward and tilted, in the phone's group. The copy is big enough to hide
// its own tile after the nudge, and the two are a row apart so they never touch.
const g2h = group('tf2_head', 'Headline'), g2p = group('tf2_phone', 'Phone and tiles');
const P2 = { x: 143, y: 860, w: 920 };
const S2 = screenAt(P2.x, P2.y, P2.w);
const TILE = { w: 179, h: 120 }; // a tile on the screen, in CSS px (screens/textferry.js)
const popTile = (id, kind, label, desc, col, row, push, deg) => {
  const s = S2.k * 1.36, W = TILE.w * s, H = TILE.h * s;
  const [sx, sy] = S2.at(16 + col * 191 + TILE.w / 2, 158 + row * 132 + TILE.h / 2);
  const cx = sx + push, cy = sy, x = cx - W / 2, y = cy - H / 2;
  return spin([
    rect({ id: id + '_bg', name: 'Tile', x, y, w: W, h: H, radius: 20 * s, fill: WHITE, shadow: SH(0.22, 30, 70), group: g2p }),
    ...iconTile(id + '_icon', g2p, kind, x + 14 * s, y + 14 * s, 42 * s),
    circle({ id: id + '_add', name: 'Add button', x: x + W - 38 * s, y: y + 14 * s, w: 26 * s, h: 26 * s, fill: SOFT, group: g2p }),
    vec({ id: id + '_add_plus', name: 'Plus', path: 'M12 8.5v7M8.5 12h7', viewBox: '0 0 24 24', strokeOnly: true, baseStroke: 3.2, sw: 1.6 * s, fill: GREEN, x: x + W - 38 * s, y: y + 14 * s, w: 26 * s, h: 26 * s, group: g2p }),
    text({ id: id + '_label', name: 'Destination', content: label, font: UI, weight: 700, size: 16 * s, lh: 1, color: INK, x: x + 14 * s, y: y + 60 * s, w: W - 20 * s, group: g2p }),
    text({ id: id + '_desc', name: 'What it does', content: desc, font: UI, weight: 500, size: 12 * s, lh: 1, color: MUTED, x: x + 14 * s, y: y + 86 * s, w: W - 20 * s, group: g2p }),
  ], cx, cy, deg);
};
const b2 = board({
  id: 'textferry_2', name: 'Send it anywhere', bg: '#3DBA47', gradient: GREEN_BG,
  elements: [
    title('tf2_title', g2h, 'SEND IT\nANYWHERE', 186, 170, WHITE),
    subline('tf2_sub', g2h, 'Email, chat, webhooks and sheets', 646, WHITE),
    phone('tf2_phone', P2.x, P2.y, P2.w, screen('add'), g2p),
    ...popTile('tf2_chat', 'chat', 'Team chat', 'Post in a channel', 1, 0, 46, 4),
    ...popTile('tf2_hook', 'hook', 'Webhook', 'Call any web address', 0, 2, -46, -4),
  ],
});

// =========================================================== board 3: codes, held in a hand
// The hand and the phone are one group with the phone on top, so they move and turn together.
const HANDS = {
  light: { src: '/elements/images/touch/touch-as451105828.png', cx: 0.2855, cy: 0.42, dw: 0.432, hw: 991 / 1000 },
  deep: { src: '/elements/images/touch/touch-as522881486.png', cx: 0.2797, cy: 0.4591, dw: 0.4475, hw: 1000 / 733 },
};
const heldPhone = (id, hand, cx, cy, w, rot, src, g) => {
  const H = HANDS[hand], W = w / H.dw, h = phoneH(w);
  return spin([
    image({ id: id + '_hand', name: 'Hand (library photo)', src: H.src, x: cx - H.cx * W, y: cy - H.cy * W, w: W, h: W * H.hw, group: g }),
    device({ id: id + '_phone', name: 'Phone', x: cx - w / 2, y: cy - h / 2, w, h, src, frameColor: FRAME, group: g }),
  ], cx, cy, rot);
};
// The code card and the drawn arrow are in that group too: as a fourth row of its own the card
// turned the Mac layout into a stack with the phone shrunk into a corner.
const g3h = group('tf3_head', 'Headline'), g3p = group('tf3_phone', 'Hand, phone and code card'), g3c = g3p;
const P3 = { w: 760, top: 1170 };
const C3 = { x: 80, y: 846, w: 1046, h: 214 };
const b3 = board({
  id: 'textferry_3', name: 'Codes that find you', bg: '#F4F7F5', gradient: WHITE_BG,
  elements: [
    ...appChip('tf3_app', 140, true),
    title('tf3_title', g3h, 'CODES THAT\nFIND YOU', 170, 268, INK),
    subline('tf3_sub', g3h, 'Sign-in codes reach your laptop', 712, MUTED),
    ...heldPhone('tf3', 'deep', 603, P3.top + phoneH(P3.w) / 2, P3.w, -5, screen('lock'), g3p),
    ...spin([
      rect({ id: 'tf3_card_bg', name: 'Card', ...C3, radius: 52, fill: WHITE, shadow: SH(0.16, 28, 70), group: g3c }),
      ...iconTile('tf3_card_icon', g3c, 'laptop', C3.x + 36, C3.y + 46, 112),
      text({ id: 'tf3_card_from', name: 'Where it went', content: 'Textferry on your laptop', font: UI, weight: 600, size: 34, lh: 1, color: MUTED, x: C3.x + 180, y: C3.y + 46, w: 600, group: g3c }),
      text({ id: 'tf3_card_time', name: 'Time (sample)', content: 'now', font: UI, weight: 600, size: 34, lh: 1, color: MUTED, align: 'right', x: C3.x + C3.w - 40 - 200, y: C3.y + 46, w: 200, group: g3c }),
      text({ id: 'tf3_card_code', name: 'Message (sample)', content: 'Bank: your sign-in code is 662 194', font: UI, weight: 700, size: 44, lh: 1, color: INK, x: C3.x + 180, y: C3.y + 104, w: 840, group: g3c }),
    ], C3.x + C3.w / 2, C3.y + C3.h / 2, -2),
    // a drawn arrow from the phone up to the card: the code goes from the one to the other
    vec({ id: 'tf3_swirl', name: 'Doodle', lib: 'arrow-loop', fill: INK, x: 930, y: 1100, w: 250, h: 180, rot: -140, sw: 6, group: g3p }),
  ],
});

// =========================================================== board 4: rules
// The switch and the words card pop out of the screen over their own copies on it. The words
// card also hides the screen's "SEND TEXTS THAT HAVE" and "SKIP TEXTS WITH" lines whole, since
// its own title says the same.
const g4h = group('tf4_head', 'Headline'), g4p = group('tf4_phone', 'Phone and rule cards');
const P4 = { x: 143, y: 800, w: 920 };
const SW = { x: 96, y: 1030, w: 1014, h: 214 };
const WC = { x: 86, y: 1308, w: 1034, h: 380 };
const word = (id, label, x, y, w, o = {}) => [
  rect({ id: id + '_bg', name: 'Keyword', x, y, w, h: 88, radius: 44, fill: o.fill ?? SOFT, stroke: o.stroke, sw: o.sw, group: g4p }),
  text({ id: id + '_text', name: o.name ?? 'Keyword (sample)', content: label, font: UI, weight: 700, size: 38, lh: 1, color: o.color ?? '#178A3D', align: 'center', x, y: y + 19, w, group: g4p }),
];
// word widths: the measured text plus 40 px each side
const ROW1 = [['code', 87], ['OTP', 75], ['verify', 100], ['login', 86]];
let wx = WC.x + 44;
const row1 = ROW1.flatMap(([w, tw], i) => { const out = word(`tf4_word_${i + 1}`, w, wx, WC.y + 134, tw + 80); wx += tw + 80 + 18; return out; });
const b4 = board({
  id: 'textferry_4', name: 'Only what matters', bg: '#3DBA47', gradient: GREEN_BG,
  elements: [
    title('tf4_title', g4h, 'ONLY WHAT\nMATTERS', 176, 170, WHITE),
    subline('tf4_sub', g4h, 'Rules by keyword, sender or time', 600, WHITE),
    phone('tf4_phone', P4.x, P4.y, P4.w, screen('rules'), g4p),
    ...spin([
      rect({ id: 'tf4_switch_bg', name: 'Switch card', ...SW, radius: 52, fill: WHITE, shadow: SH(0.22, 30, 70), group: g4p }),
      ...iconTile('tf4_switch_icon', g4p, 'filter', SW.x + 40, SW.y + 51, 112),
      text({ id: 'tf4_switch_title', name: 'Rule name', content: 'Use rules', font: UI, weight: 700, size: 46, lh: 1, color: INK, x: SW.x + 184, y: SW.y + 55, w: 560, group: g4p }),
      text({ id: 'tf4_switch_text', name: 'Rule text', content: 'Only forward texts that match', font: UI, weight: 500, size: 34, lh: 1, color: MUTED, x: SW.x + 184, y: SW.y + 117, w: 560, group: g4p }),
      rect({ id: 'tf4_switch_track', name: 'Switch', x: SW.x + SW.w - 40 - 150, y: SW.y + 61, w: 150, h: 92, radius: 46, fill: GREEN, group: g4p }),
      circle({ id: 'tf4_switch_knob', name: 'Switch knob', x: SW.x + SW.w - 40 - 86, y: SW.y + 67, w: 80, h: 80, fill: WHITE, shadow: { x: 0, y: 4, blur: 10, color: 'rgba(0,0,0,0.18)' }, group: g4p }),
    ], SW.x + SW.w / 2, SW.y + SW.h / 2, -2),
    ...spin([
      rect({ id: 'tf4_words_bg', name: 'Keywords card', ...WC, radius: 52, fill: WHITE, shadow: SH(0.22, 30, 70), group: g4p }),
      text({ id: 'tf4_words_title', name: 'Card title', content: 'Send texts that have', font: UI, weight: 700, size: 44, lh: 1, color: INK, x: WC.x + 44, y: WC.y + 52, w: 700, group: g4p }),
      ...row1,
      ...word('tf4_word_5', 'order', WC.x + 44, WC.y + 240, 94 + 80),
      ...word('tf4_word_add', '+ Add word', WC.x + 44 + 174 + 18, WC.y + 240, 200 + 80, { fill: WHITE, stroke: '#BCC8C1', sw: 4, color: MUTED, name: 'Add button' }),
    ], WC.x + WC.w / 2, WC.y + WC.h / 2, 2),
  ],
});

// =========================================================== board 5: privacy
const g5h = group('tf5_head', 'Headline'), g5l = group('tf5_pills', 'Privacy points'), g5p = group('tf5_phone', 'Phone');
const PILLS = [['No sign-up needed', 431], ['No server in between', 468], ['Locked with a passcode', 533]];
const pills = PILLS.flatMap(([label, tw], i) => {
  const w = 44 + 64 + 24 + tw + 48, x = 603 - w / 2, y = 1180 + i * 138;
  return [
    rect({ id: `tf5_pill_${i + 1}_bg`, name: 'Pill', x, y, w, h: 112, radius: 56, fill: WHITE, stroke: '#D6E3DA', sw: 3, shadow: SH(0.06, 10, 30), group: g5l }),
    ...check(`tf5_pill_${i + 1}_check`, g5l, x + 44, y + 24, 64),
    text({ id: `tf5_pill_${i + 1}_text`, name: 'Point', content: label, font: HEAD, weight: 600, size: 44, lh: 1, color: INK, x: x + 44 + 64 + 24, y: y + 33, w: tw + 30, group: g5l }),
  ];
});
const b5 = board({
  id: 'textferry_5', name: 'Your texts stay yours', bg: '#F4F7F5', gradient: WHITE_BG,
  elements: [
    art({ id: 'tf5_shield', name: 'Shield (3D picture)', src: obj('shield-check'), x: 603 - 214, y: 96, h: 492 }),
    title('tf5_title', g5h, 'YOUR TEXTS\nSTAY YOURS', 168, 640, INK),
    // The claim is about Textferry alone: the places texts go to keep their own copies.
    subline('tf5_sub', g5h, 'Textferry never keeps a copy', 1068, MUTED),
    ...pills,
    phone('tf5_phone', 173, 1712, 860, screen('activity'), g5p),
  ],
});

// =========================================================== board 6: set it and forget it
const g6h = group('tf6_head', 'Headline'), g6r = group('tf6_rating', 'Rating badge'), g6a = group('tf6_privacy', 'Privacy badge'), g6b = group('tf6_button', 'Button');
const laurels = (id, g, cy, h = 290) => [
  vec({ id: id + '_l', name: 'Laurel', lib: 'laurel-bold-left', x: 603 - 330 - 118, y: cy - h / 2, w: 118, h, fill: WHITE, group: g }),
  vec({ id: id + '_r', name: 'Laurel', lib: 'laurel-bold-right', x: 603 + 330, y: cy - h / 2, w: 118, h, fill: WHITE, group: g }),
];
const stars = (id, g, y, s = 54, gap = 12) => [0, 1, 2, 3, 4].map((i) => vec({ id: `${id}_${i + 1}`, name: 'Star', lib: 'star-5', x: 603 - (5 * s + 4 * gap) / 2 + i * (s + gap), y, w: s, h: s, fill: '#FFE066', group: g }));
const R6 = 1500, A6 = 1850; // the badges' middles
const b6 = board({
  id: 'textferry_6', name: 'Set it and forget it', bg: '#3DBA47', gradient: GREEN_BG,
  elements: [
    art({ id: 'tf6_icon', name: 'App icon (3D picture)', src: obj('app-forward'), x: 603 - 260, y: 130, w: 520 }),
    title('tf6_title', g6h, 'SET IT AND\nFORGET IT', 186, 720, WHITE),
    subline('tf6_sub', g6h, 'Pick a place, add a rule, done', 1196, WHITE),
    ...laurels('tf6_rating_laurel', g6r, R6),
    text({ id: 'tf6_rating_value', name: 'Rating (sample)', content: '4.8', font: HEAD, weight: 800, size: 130, lh: 1, color: WHITE, align: 'center', x: 353, y: R6 - 150, w: 500, h: 186, group: g6r }),
    ...stars('tf6_rating_star', g6r, R6 + 34),
    text({ id: 'tf6_rating_note', name: 'Ratings (sample)', content: 'from 9K ratings', font: HEAD, weight: 500, size: 40, lh: 1, color: WHITE, align: 'center', x: 353, y: R6 + 98, w: 500, group: g6r }),
    ...laurels('tf6_privacy_laurel', g6a, A6),
    text({ id: 'tf6_privacy_value', name: 'Badge title', content: 'Zero ads', font: HEAD, weight: 800, size: 96, lh: 1, color: WHITE, align: 'center', x: 303, y: A6 - 110, w: 600, h: 140, group: g6a }),
    text({ id: 'tf6_privacy_note', name: 'Badge text', content: 'and no tracking', font: HEAD, weight: 500, size: 40, lh: 1, color: WHITE, align: 'center', x: 353, y: A6 + 36, w: 500, group: g6a }),
    rect({ id: 'tf6_button_bg', name: 'Button', x: 253, y: 2196, w: 700, h: 156, radius: 78, fill: WHITE, shadow: SH(0.2, 20, 50), group: g6b }),
    text({ id: 'tf6_button_text', name: 'Button text', content: 'Get started', font: HEAD, weight: 700, size: 56, lh: 1, color: GREEN, align: 'center', x: 253, y: 2196 + (156 - 74) / 2 + 2, w: 700, group: g6b }),
  ],
});

writeTemplate('textferry-sms', {
  id: 'template_textferry_sms',
  name: 'Textferry SMS Forwarding',
  description: 'App Store & Play Store screenshots for an SMS forwarder, message forwarding, OTP and two-factor code, text automation, webhook or notification app. Bright green gradient boards and clean white ones, heavy all caps Poppins headlines and big phones. Six boards: a notification popping out over a list of destinations, a grid of destinations with team chat and webhook tiles popping out, a sign-in code card over a phone held in a hand, a rule switch and keyword chips popping out of the rules screen, a 3D shield with three privacy points over the activity screen, and a 3D app icon with a rating badge, a privacy badge and a button. The notification, the code card, tiles, switch, keyword chips, pills, badges and the button are shapes and text, so their colours and words change in the editor. The shield and the app icon are 3D pictures in the Images palette (3D objects), the hand is a library photo, and the screens in the phones are pictures: swap them for your own. The messages, times, keywords, the rating and the ratings count are samples, marked in the layer names.',
  previewImage: '/data/projects/previews/textferry-sms.jpg',
  timestamp: '2026-12-08T00:00:00.000Z',
  projectData: [b1, b2, b3, b4, b5, b6],
});
