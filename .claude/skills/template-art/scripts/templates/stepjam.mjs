// Stepjam Step Clubs: six boards for a social step challenge app, on lime with dark olive type.
import { text, rect, circle, vec, image, art, device, board, group, phoneH, spin, writeTemplate } from './lib.mjs';

const LIME = '#C8F03C', INK = '#14200A', WHITE = '#FFFFFF', MUTED = '#6B7A57', SOFT = '#E9F7B4', PINK = '#FF5C8A', SKY = '#6EC1FF';
const HEAD = 'Outfit', HAND = 'Caveat';
const CLEAR = 'rgba(255,255,255,0)';
const BG = { color1: '#D3F55A', color2: '#BDE62C', angle: 180 };
const SH = (a = 0.18, y = 28, b = 60) => ({ x: 0, y, blur: b, color: `rgba(20,32,10,${a})` });
const screen = (n) => `/data/projects/stepjam-screen-${n}.jpg`;
const obj = (n) => `/elements/images/objects/object-${n}.png`;
const emo = (n) => `/elements/images/emoji/emoji-${n}.png`;
const FACES = { mia: '133944415', you: '479584352', leo: '488338515', hana: '203786863', theo: '187373690', ava: '168466766', zoe: '572592392', ben: '303512281', nina: '163642346', kofi: '342057151', lina: '171305309', ray: '244803340' };
const face = (k) => `/elements/images/portraits/portrait-as${FACES[k]}.png`;
const FRAME = '#1B2412';

// Headline: two lines of type, then one word set in a dark label that leans a little.
// Label widths are Outfit 900 at 140 px with -1 tracking, measured in a browser.
const HS = 160, LH = 0.95, LS = 140;
const headline = (id, g, lines, label, lw, rot = -3) => {
  const y = 104, n = lines.split('\n').length;
  const lineBox = Math.ceil(n * HS * LH + 0.32 * HS);
  const bw = lw + 84, bh = Math.round(LS * 1.22), by = y + lineBox + 6;
  return [
    text({ id: id + '_title', name: 'Title', content: lines, font: HEAD, weight: 900, size: HS, lh: LH, ls: -1, color: INK, x: 66, y, w: 1080, group: g }),
    ...spin([
      rect({ id: id + '_label_bg', name: 'Label', x: 52, y: by, w: bw, h: bh, radius: 30, fill: INK, group: g }),
      text({ id: id + '_label', name: 'Label text', content: label, font: HEAD, weight: 900, size: LS, lh: 1, ls: -1, color: LIME, align: 'center', x: 52, y: by + (bh - 1.32 * LS) / 2, w: bw, group: g }),
    ], 52 + bw / 2, by + bh / 2, rot),
  ];
};

// A round photo from the Portraits library on a coloured ring.
const avatar = (id, who, cx, cy, d, ring, rw, g) => [
  circle({ id: id + '_ring', name: 'Avatar ring', x: cx - d / 2 - rw, y: cy - d / 2 - rw, w: d + 2 * rw, h: d + 2 * rw, fill: ring, group: g }),
  circle({ id: id + '_fill', name: 'Avatar fill', x: cx - d / 2, y: cy - d / 2, w: d, h: d, fill: '#E3EBCF', group: g }),
  image({ id: id + '_photo', name: 'Photo (library)', src: face(who), x: cx - d / 2, y: cy - d / 2, w: d, h: d, fit: 'cover', radius: d / 2, group: g }),
];

// A one-line label centred in a box: the box is h tall, the text sits in its middle.
const label = (id, name, content, x, y, w, h, size, color, weight, g, o = {}) => text({ id, name, content, font: o.font ?? HEAD, weight, size, lh: 1, ls: o.ls, color, align: o.align ?? 'center', x, y: y + (h - 1.32 * size) / 2, w, group: g });
const pill = (id, x, y, w, h, fill, content, color, size, g, o = {}) => [
  rect({ id: id + '_bg', name: o.box ?? 'Chip', x, y, w, h, radius: h / 2, fill, stroke: o.stroke, sw: o.sw, shadow: o.shadow, group: g }),
  label(id + '_text', o.name ?? 'Chip text', content, x, y, w, h, size, color, o.weight ?? 800, g),
];

// ================================================================ board 1: every step earns points
const g1h = group('sj1_head', 'Headline'), g1r = group('sj1_route', 'Route and players');
const cubic = (p0, c1, c2, p1, t) => {
  const u = 1 - t;
  return [0, 1].map((k) => u * u * u * p0[k] + 3 * u * u * t * c1[k] + 3 * u * t * t * c2[k] + t * t * t * p1[k]);
};
// The route climbs from a start dot to the trophy, which stands where it ends. It stays on the
// board: a picture hanging off a side edge keeps to that edge in Every device instead of centring.
const ROUTE = [
  [[60, 1560], [210, 1585], [215, 1330], [400, 1290]],
  [[400, 1290], [610, 1250], [630, 1460], [830, 1410]],
  [[830, 1410], [1000, 1365], [975, 1130], [1030, 1050]],
];
const RB = { x: 20, y: 1010, w: 1040, h: 640 };
const routePath = 'M ' + ROUTE[0][0].map((v, k) => v - (k ? RB.y : RB.x)).join(' ') + ROUTE.map((s) => ' C ' + s.slice(1).map((p) => `${p[0] - RB.x} ${p[1] - RB.y}`).join(' ')).join('');
const at = (seg, t) => cubic(...ROUTE[seg], t);
// A pointer like the ones in shared design tools, and a tag with the player's name.
// The tag hangs below and to the right of the photo, or to the left near the board's right edge.
const CURSOR = 'M6 4 L6 80 L26 62 L40 94 L56 87 L42 56 L70 55 Z';
const CURSOR_LEFT = 'M70 4 L70 80 L50 62 L36 94 L20 87 L34 56 L6 55 Z';
const player = (id, who, seg, t, ring, tagFill, tagText, name, left = false) => {
  const [cx, cy] = at(seg, t), d = 176, rw = 12, R = d / 2 + rw, tw = 150, cw = 64, ch = 84;
  const cx0 = left ? cx - 0.5 * R - cw : cx + 0.5 * R, cy0 = cy + 0.5 * R;
  return [
    ...avatar(id, who, cx, cy, d, ring, rw, g1r),
    vec({ id: id + '_cursor', name: 'Cursor', path: left ? CURSOR_LEFT : CURSOR, viewBox: '0 0 76 100', x: cx0, y: cy0, w: cw, h: ch, fill: tagFill, stroke: WHITE, sw: 5, group: g1r }),
    ...pill(id + '_tag', left ? cx0 + 14 - tw : cx0 + 50, cy0 + 64, tw, 86, tagFill, name, tagText, 44, g1r, { box: 'Name tag', name: 'Name (sample)' }),
  ];
};
const result = (id, gname, x, y, rot, dark, medal, title, steps, pts) => {
  const g = group(id, gname), W = 900, H = 216;
  return spin([
    rect({ id: id + '_bg', name: 'Result card', x, y, w: W, h: H, radius: 50, fill: dark ? INK : WHITE, shadow: SH(0.16, 24, 50), group: g }),
    art({ id: id + '_medal', name: 'Medal (3D picture)', src: obj('medal-' + medal), x: x + 36, y: y + 28, h: 160, group: g }),
    text({ id: id + '_title', name: 'Result (sample)', content: title, font: HEAD, weight: 800, size: 50, lh: 1.1, color: dark ? WHITE : INK, x: x + 222, y: y + 40, w: 450, group: g }),
    text({ id: id + '_steps', name: 'Steps (sample)', content: steps, font: HEAD, weight: 500, size: 36, lh: 1.1, color: dark ? '#A9B693' : MUTED, x: x + 222, y: y + 112, w: 450, group: g }),
    ...pill(id + '_pts', x + W - 40 - 196, y + (H - 84) / 2, 196, 84, dark ? LIME : SOFT, pts, INK, 40, g, { box: 'Points chip', name: 'Points (sample)' }),
  ], x + W / 2, y + H / 2, rot);
};
const b1 = board({
  id: 'sj_b1', name: 'Every step earns you points', bg: LIME, gradient: BG,
  elements: [
    ...headline('sj1', g1h, 'Every step\nearns you', 'POINTS', 511),
    art({ id: 'sj1_trophy', name: 'Trophy (3D picture)', src: obj('trophy'), x: 905, y: 760, h: 300, rot: 8, group: g1r }),
    vec({ id: 'sj1_road', name: 'Route', path: routePath, viewBox: `0 0 ${RB.w} ${RB.h}`, x: RB.x, y: RB.y, w: RB.w, h: RB.h, fill: WHITE, strokeOnly: true, baseStroke: 44, sw: 44, group: g1r }),
    vec({ id: 'sj1_road_line', name: 'Route centre line', path: routePath, viewBox: `0 0 ${RB.w} ${RB.h}`, x: RB.x, y: RB.y, w: RB.w, h: RB.h, fill: INK, strokeOnly: true, baseStroke: 6, sw: 6, group: g1r }),
    circle({ id: 'sj1_start', name: 'Start', x: 60 - 34, y: 1560 - 34, w: 68, h: 68, fill: WHITE, stroke: INK, sw: 12, group: g1r }),
    ...player('sj1_leo', 'leo', 0, 0.78, WHITE, SKY, INK, 'Leo'),
    ...player('sj1_you', 'you', 1, 0.5, INK, INK, LIME, 'You'),
    ...player('sj1_mia', 'mia', 2, 0.6, WHITE, PINK, WHITE, 'Mia', true),
    ...result('sj1_gold', 'Gold result card', 120, 1690, -2, false, 'gold', 'Mia took gold', '14,208 steps', '+120 pts'),
    ...result('sj1_silver', 'Silver result card', 190, 1946, 1.5, true, 'silver', 'You took silver', '13,950 steps', '+80 pts'),
    ...result('sj1_bronze', 'Bronze result card', 136, 2202, -1.5, false, 'bronze', 'Leo took bronze', '12,746 steps', '+50 pts'),
  ],
});

// ================================================================ board 2: duel a friend
// The You vs Leo card pops out of the phone over the same card on its screen, so it is in the phone's group.
const g2h = group('sj2_head', 'Headline'), g2p = group('sj2_phone', 'Phone and duel card');
const P2 = { x: 173, y: 704, w: 860 };
const k2 = (0.944 * P2.w) / 402, q = k2 * 1.1;
const VC = { x: P2.x + 0.028 * P2.w + k2 * 201, y: P2.y + 0.024 * P2.w + k2 * 261 };
const V = (lx, ly) => [VC.x + q * (lx - 185), VC.y + q * (ly - 111)];
const vsText = (id, name, content, lx, ly, lw, size, color, weight, o = {}) => {
  const [x, y] = V(lx, ly);
  return text({ id, name, content, font: HEAD, weight, size: size * q, lh: 1, ls: o.ls, color, align: 'center', x, y: y - (1.32 * size * q) / 2, w: lw * q, group: g2p });
};
const vsAvatar = (id, who, lx) => { const [cx, cy] = V(lx, 53); return avatar(id, who, cx, cy, 70 * q, WHITE, 4 * q, g2p); };
const duelCard = () => {
  const [x0, y0] = V(0, 0), [tx, ty] = V(22, 162), [kx, ky] = V(191.5 - 12, 157), [mx, my] = V(160, 44);
  return spin([
    rect({ id: 'sj2_vs_bg', name: 'Duel card', x: x0, y: y0, w: 370 * q, h: 222 * q, radius: 28 * q, fill: LIME, shadow: SH(0.3, 34, 70), group: g2p }),
    ...vsAvatar('sj2_vs_you', 'you', 74),
    ...vsAvatar('sj2_vs_leo', 'leo', 296),
    vsText('sj2_vs_you_name', 'Name (sample)', 'You', 14, 106, 120, 15, INK, 700),
    vsText('sj2_vs_you_steps', 'Steps (sample)', '13,950', 14, 131, 120, 30, INK, 900, { ls: -0.8 }),
    vsText('sj2_vs_you_unit', 'Unit', 'steps', 14, 154, 120, 12, '#55643F', 600),
    vsText('sj2_vs_leo_name', 'Name (sample)', 'Leo', 236, 106, 120, 15, INK, 700),
    vsText('sj2_vs_leo_steps', 'Steps (sample)', '12,746', 236, 131, 120, 30, INK, 900, { ls: -0.8 }),
    vsText('sj2_vs_leo_unit', 'Unit', 'steps', 236, 154, 120, 12, '#55643F', 600),
    circle({ id: 'sj2_vs_mid', name: 'VS badge', x: mx, y: my, w: 50 * q, h: 50 * q, fill: INK, group: g2p }),
    vsText('sj2_vs_mid_text', 'VS', 'VS', 160, 69, 50, 17, LIME, 900),
    rect({ id: 'sj2_vs_track', name: 'Tug track', x: tx, y: ty, w: 326 * q, h: 14 * q, radius: 7 * q, fill: 'rgba(20,32,10,0.16)', group: g2p }),
    rect({ id: 'sj2_vs_fill', name: 'Tug fill (sample)', x: tx, y: ty, w: 169.5 * q, h: 14 * q, radius: 7 * q, fill: INK, group: g2p }),
    circle({ id: 'sj2_vs_knob', name: 'Tug knob', x: kx, y: ky, w: 24 * q, h: 24 * q, fill: WHITE, stroke: INK, sw: 4 * q, group: g2p }),
    vsText('sj2_vs_lead', 'Lead (sample)', "You're 1,204 steps ahead", 22, 197, 326, 14, INK, 700),
  ], VC.x, VC.y, -4);
};
const b2 = board({
  id: 'sj_b2', name: 'Dare friends to a step duel', bg: LIME, gradient: BG,
  elements: [
    ...headline('sj2', g2h, 'Dare friends\nto a', 'STEP DUEL', 727),
    device({ id: 'sj2_phone', name: 'Phone', x: P2.x, y: P2.y, w: P2.w, h: phoneH(P2.w), src: screen('duel'), frameColor: FRAME, shadow: SH(0.3, 40, 90), group: g2p }),
    ...duelCard(),
    art({ id: 'sj2_bolt', name: 'Lightning bolt (3D picture)', src: obj('bolt'), x: 930, y: 560, h: 380, rot: 14 }),
    art({ id: 'sj2_fire', name: 'Fire (emoji picture)', src: emo('fire'), x: 30, y: 2160, h: 330, rot: -10 }),
  ],
});

// ================================================================ board 3: clubs
const club = (id, gname, y, tone, pic, picH, name, sub, faces, more, btn, btnDark, btnW) => {
  const g = group(id, gname), x = 70, W = 1066, H = 420;
  const els = [
    rect({ id: id + '_bg', name: 'Club card', x, y, w: W, h: H, radius: 56, fill: WHITE, shadow: SH(0.14, 24, 50), group: g }),
    rect({ id: id + '_badge', name: 'Club badge', x: x + 44, y: y + 44, w: 196, h: 196, radius: 54, fill: tone, group: g }),
    art({ id: id + '_pic', name: 'Club picture', src: pic, x: x + 142 - 75, y: y + 142 - picH / 2, h: picH, group: g }),
    text({ id: id + '_name', name: 'Club name (sample)', content: name, font: HEAD, weight: 800, size: 58, lh: 1.1, ls: -0.5, color: INK, x: x + 276, y: y + 60, w: 740, group: g }),
    text({ id: id + '_sub', name: 'Club details (sample)', content: sub, font: HEAD, weight: 500, size: 38, lh: 1.1, color: MUTED, x: x + 276, y: y + 140, w: 740, group: g }),
  ];
  faces.forEach((who, i) => els.push(...avatar(`${id}_m${i + 1}`, who, x + 96 + i * 78, y + 334, 92, WHITE, 7, g)));
  const mx = x + 96 + faces.length * 78 - 30;
  els.push(...pill(id + '_more', mx, y + 334 - 40, 132, 80, '#EEF3E2', more, INK, 34, g, { box: 'Member count', name: 'Member count (sample)' }));
  els.push(...pill(id + '_btn', x + W - 44 - btnW, y + 334 - 52, btnW, 104, btnDark ? INK : SOFT, btn, btnDark ? LIME : INK, 42, g, { box: 'Button', name: 'Button text' }));
  return els;
};
const g3h = group('sj3_head', 'Headline'), g3c = group('sj3_create', 'Create a club');
const CY3 = 2180;
const b3 = board({
  id: 'sj_b3', name: 'Start your own club, or join one', bg: LIME, gradient: BG,
  elements: [
    ...headline('sj3', g3h, 'Start your\nown club, or', 'JOIN ONE', 655),
    ...club('sj3_c1', 'Club card', 740, '#FFE2CC', obj('sneaker'), 112, 'Sunrise Striders', 'Public, 1.2 km away', ['zoe', 'ben', 'nina', 'kofi'], '+38', 'Join', true, 220),
    ...club('sj3_c2', 'Club card', 1196, '#DDEFFF', emo('party'), 150, 'Lunch Loop Crew', 'Invite only, 12 members', ['mia', 'leo', 'hana'], '+9', 'Joined', false, 250),
    ...club('sj3_c3', 'Club card', 1652, '#FFE1EA', emo('target'), 150, '10K a Day Club', 'Public, 86 members', ['ava', 'theo', 'lina', 'ray'], '+82', 'Join', true, 220),
    rect({ id: 'sj3_create_bg', name: 'Create card', x: 70, y: CY3, w: 1066, h: 230, radius: 56, fill: CLEAR, stroke: INK, sw: 6, group: g3c }),
    circle({ id: 'sj3_create_plus_bg', name: 'Plus button', x: 120, y: CY3 + 50, w: 130, h: 130, fill: INK, group: g3c }),
    vec({ id: 'sj3_create_plus', name: 'Plus', path: 'M50 18 V82 M18 50 H82', viewBox: '0 0 100 100', x: 145, y: CY3 + 75, w: 80, h: 80, fill: LIME, strokeOnly: true, baseStroke: 12, sw: 12, group: g3c }),
    text({ id: 'sj3_create_title', name: 'Create title', content: 'Create a club', font: HEAD, weight: 800, size: 58, lh: 1.1, ls: -0.5, color: INK, x: 290, y: CY3 + 44, w: 800, group: g3c }),
    text({ id: 'sj3_create_sub', name: 'Create details', content: 'Pick a name, then invite your people', font: HEAD, weight: 500, size: 38, lh: 1.1, color: '#3E4C2B', x: 290, y: CY3 + 122, w: 800, group: g3c }),
  ],
});

// ================================================================ board 4: streak, phone in a hand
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
const g4h = group('sj4_head', 'Headline'), g4p = group('sj4_phone', 'Hand and phone');
const P4 = { w: 820, top: 720 };
const b4 = board({
  id: 'sj_b4', name: 'Never break the streak', bg: LIME, gradient: BG,
  elements: [
    ...headline('sj4', g4h, 'Never break\nthe', 'STREAK', 546),
    ...heldPhone('sj4', 'deep', 603, P4.top + phoneH(P4.w) / 2, P4.w, -4, screen('streak'), g4p),
    art({ id: 'sj4_flame', name: 'Flame (3D picture)', src: obj('flame'), x: 880, y: 560, h: 440, rot: 10 }),
  ],
});

// ================================================================ board 5: stats worth showing off
const g5h = group('sj5_head', 'Headline'), g5s = group('sj5_stats', 'Stats card'), g5c = group('sj5_chat', 'Chat'), g5l = group('sj5_list', 'Checklist');
const SC = { x: 70, y: 590, w: 1066, h: 970 };
const WEEK = [['M', 9.2], ['T', 11.0], ['W', 7.4], ['T', 10.6], ['F', 8.9], ['S', 14.2], ['S', 6.9]];
const BAR = { w: 100, base: SC.y + 870, max: 250 };
const barGap = (SC.w - 120 - 7 * BAR.w) / 6;
const bars = WEEK.flatMap(([d, v], i) => {
  const x = SC.x + 60 + i * (BAR.w + barGap), h = (BAR.max * v) / 14.2, best = i === 5;
  return [
    rect({ id: `sj5_bar_${i + 1}`, name: `Bar ${d} (sample)`, x, y: BAR.base - h, w: BAR.w, h, radius: 26, fill: best ? INK : SOFT, group: g5s }),
    label(`sj5_day_${i + 1}`, 'Day', d, x, BAR.base + 14, BAR.w, 50, 32, best ? INK : MUTED, 700, g5s),
  ];
});
const bubble = (id, x, y, w, content, dark) => [
  rect({ id: id + '_bg', name: 'Bubble', x, y, w, h: 118, radius: 59, fill: dark ? INK : WHITE, shadow: SH(0.12, 16, 36), group: g5c }),
  label(id + '_text', 'Message (sample)', content, x, y, w, 118, 42, dark ? LIME : INK, 600, g5c),
];
const LST = { x: 76, y: 2120, w: 600, h: 420 };
const tick = (id, i, content) => {
  const y = LST.y + 140 + i * 88;
  return [
    rect({ id: id + '_box', name: 'Checkbox', x: LST.x + 44, y, w: 56, h: 56, radius: 14, fill: CLEAR, stroke: INK, sw: 5, group: g5l }),
    vec({ id: id + '_tick', name: 'Tick', path: 'M14 52 L40 76 L88 18', viewBox: '0 0 100 100', x: LST.x + 50, y: y - 8, w: 56, h: 56, fill: INK, strokeOnly: true, baseStroke: 9, sw: 9, group: g5l }),
    text({ id: id + '_text', name: 'Checklist item (sample)', content, font: HAND, weight: 700, size: 60, lh: 1, color: INK, x: LST.x + 124, y: y + 28 - (1.32 * 60) / 2, w: 460, group: g5l }),
  ];
};
const b5 = board({
  id: 'sj_b5', name: 'Stats worth showing off', bg: LIME, gradient: BG,
  elements: [
    ...headline('sj5', g5h, 'Stats worth', 'SHOWING OFF', 984, -2.5),
    rect({ id: 'sj5_card_bg', name: 'Stats card', ...SC, radius: 64, fill: WHITE, shadow: SH(0.16, 30, 70), group: g5s }),
    text({ id: 'sj5_card_title', name: 'Card title', content: 'This week', font: HEAD, weight: 800, size: 54, lh: 1.1, ls: -0.5, color: INK, x: SC.x + 60, y: SC.y + 66, w: 420, group: g5s }),
    rect({ id: 'sj5_toggle_bg', name: 'Toggle', x: SC.x + SC.w - 60 - 440, y: SC.y + 50, w: 440, h: 104, radius: 52, fill: '#F0F4E6', group: g5s }),
    ...pill('sj5_toggle_on', SC.x + SC.w - 60 - 440 + 10, SC.y + 60, 206, 84, INK, 'Steps', LIME, 38, g5s, { box: 'Toggle on', name: 'Toggle label' }),
    label('sj5_toggle_off', 'Toggle label', 'Distance', SC.x + SC.w - 60 - 440 + 216, SC.y + 60, 214, 84, 38, MUTED, 700, g5s),
    text({ id: 'sj5_total', name: 'Total steps (sample)', content: '68,412', font: HEAD, weight: 900, size: 210, lh: 1, ls: -2, color: INK, x: SC.x + 52, y: SC.y + 176, w: 800, group: g5s }),
    text({ id: 'sj5_total_unit', name: 'Unit', content: 'steps this week', font: HEAD, weight: 600, size: 44, lh: 1.1, color: MUTED, x: SC.x + 62, y: SC.y + 432, w: 600, group: g5s }),
    ...pill('sj5_up', SC.x + SC.w - 60 - 364, SC.y + 420, 364, 84, LIME, '+18% on last week', INK, 36, g5s, { name: 'Weekly change (sample)' }),
    ...bars,
    ...pill('sj5_best', SC.x + 60 + 5 * (BAR.w + barGap) + BAR.w / 2 - 105, BAR.base - BAR.max - 96, 210, 76, INK, '14,208', LIME, 36, g5s, { box: 'Best day tag', name: 'Best day (sample)' }),
    ...avatar('sj5_mia', 'mia', 150, 1690, 116, WHITE, 8, g5c),
    ...bubble('sj5_b1', 232, 1631, 600, '68k? Teach me your ways', false),
    ...avatar('sj5_leo', 'leo', 150, 1846, 116, WHITE, 8, g5c),
    ...bubble('sj5_b2', 232, 1787, 470, 'Rematch next week', false),
    ...bubble('sj5_b3', 640, 1943, 496, 'Bring comfy shoes', true),
    ...spin([
      rect({ id: 'sj5_list_bg', name: 'Note card', ...LST, radius: 36, fill: '#FFFDF2', shadow: SH(0.16, 22, 44), group: g5l }),
      text({ id: 'sj5_list_title', name: 'Note title', content: "Today's wins", font: HAND, weight: 700, size: 70, lh: 1, color: INK, x: LST.x + 44, y: LST.y + 34, w: 520, group: g5l }),
      ...tick('sj5_t1', 0, '10k before lunch'),
      ...tick('sj5_t2', 1, 'Beat Leo'),
      ...tick('sj5_t3', 2, 'Walk the dog twice'),
    ], LST.x + LST.w / 2, LST.y + LST.h / 2, -4),
    art({ id: 'sj5_sneaker', name: 'Sneaker (3D picture)', src: obj('sneaker'), x: 626, y: 2150, w: 560, rot: -12 }),
  ],
});

// ================================================================ board 6: every route lights up
const g6h = group('sj6_head', 'Headline'), g6p = group('sj6_phone', 'Phone');
const P6 = { w: 840, top: 730 };
const P6h = phoneH(P6.w);
const b6 = board({
  id: 'sj_b6', name: 'Watch every route light up', bg: LIME, gradient: BG,
  elements: [
    circle({ id: 'sj6_glow', name: 'Glow', x: 153, y: 1000, w: 900, h: 1100, fill: WHITE, opacity: 0.55, blur: 140 }),
    ...headline('sj6', g6h, 'Watch every\nroute', 'LIGHT UP', 623),
    ...spin([device({ id: 'sj6_phone', name: 'Phone', x: 603 - P6.w / 2, y: P6.top, w: P6.w, h: P6h, src: screen('map'), frameColor: FRAME, shadow: SH(0.32, 40, 90), group: g6p })], 603, P6.top + P6h / 2, 5),
    art({ id: 'sj6_party', name: 'Party popper (emoji picture)', src: emo('party'), x: 860, y: 330, h: 300, rot: 8 }),
    art({ id: 'sj6_medal', name: 'Medal (3D picture)', src: obj('medal-gold'), x: 40, y: 2080, h: 340, rot: -12 }),
  ],
});

writeTemplate('stepjam-clubs', {
  id: 'template_stepjam_clubs',
  name: 'Stepjam Step Clubs',
  description: 'App Store & Play Store screenshots for a step counter, walking challenge, step club, pedometer or fitness game app. Heavy Outfit headlines in dark olive on lime, each with one word in a dark label that leans. Six boards: friends on a walking route with name tags and pointers above gold, silver and bronze result cards, a You vs Leo duel card popping out of a dark leaderboard, club cards with member photos and join buttons, a hand holding a streak calendar beside a 3D flame, a weekly stats card with chat bubbles and a handwritten checklist, and a tilted phone with a glowing night walk map. The route, cards, chips, labels, bars, bubbles and the checklist are shapes and text, so their colours and words change in the editor. The medals, trophy, bolt, flame and sneaker are 3D pictures and the fire, party popper and bullseye are emoji pictures in the Images palette, the faces are Portraits library photos, the hand is a library photo, and the screens in the phones are pictures: swap them for your own. Names, step counts, points, club details and messages are samples, marked in the layer names.',
  previewImage: '/data/projects/previews/stepjam-clubs.jpg',
  timestamp: '2026-12-06T00:00:00.000Z',
  projectData: [b1, b2, b3, b4, b5, b6],
});
