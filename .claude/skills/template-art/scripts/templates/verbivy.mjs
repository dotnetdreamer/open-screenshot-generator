import { text, rect, circle, vec, art, device, board, group, spin, writeTemplate } from './lib.mjs';

const W = 1284, H = 2778;
const white = '#FFFFFF', green = '#40B979', purple = '#7A61F4';
const gradient = (color1, color2, angle = 180) => ({ color1, color2, angle });
const ink = gradient('#000000', '#555555', 90);
const mint = gradient('#69D698', '#3DB874');
const shadow = (color, blur, y = 0, x = 0) => ({ x, y, blur, color });
const object = name => '/elements/images/objects/object-' + name + '.png';
const mascot = '/elements/images/mascots/mascot-green-v';
const emoji = name => '/elements/images/emoji/emoji-' + name + '.png';

function page(n, name, elements) {
  const b = board({ id: 'verbivy_' + n, name, bg: '#FAFAFA', elements: [
    vec({ id: 'vi_rays_' + n, lib: 'decor-sunburst', name: 'Light rays', x: -953, y: -206, w: 3190, h: 3190, fill: '#B6B6B6', opacity: .032, rot: 5 }),
    ...elements,
  ] });
  b.size = { width: W, height: H };
  return b;
}

// Set the first baseline in artboard pixels. Nunito's baseline sits 0.329 em below the line centre.
function words(id, name, content, x, base, w, size, tracking, options = {}) {
  const lh = options.lh ?? 1;
  const h = Math.ceil(size * (1.45 + (content.split('\n').length - 1) * lh));
  return text({ id, name, content, font: 'Nunito', weight: 800, size, x, y: base - size * (.329 + .725), w, h,
    lh, ls: Math.round(tracking * 30) / 100, color: '#151515', align: 'center', ...options });
}

function lead(n, lines) {
  const g = group('vi_head_' + n, 'Headline');
  return lines.map(([copy, x, width, tracking, size = 204], i) => words('vi' + n + '_line_' + i, 'Headline', copy, x, 295 + 204 * i - (204 - size) / 3, width, size, tracking,
    { align: 'left', gradient: copy === 'Speak' ? mint : ink, group: g }));
}

function heading(n, copy, tracking) {
  return words('vi' + n + '_title', 'Headline', copy, 47, n === 3 ? 2446 : 270, 1184,
    n === 3 ? 184 : 176, tracking, { gradient: ink });
}

function laurels(id, g, cx, y, width, h) {
  return ['left', 'right'].map((side, i) => vec({ id: id + '_' + side, name: 'Laurel', group: g,
    lib: 'laurel-bold-' + side, x: cx + (i ? width / 2 - h * .53 : -width / 2), y,
    w: h * .53, h, fill: green, gradient: mint }));
}

function badge(id, cx, label, value, unit) {
  const g = group(id, label + ' (sample)');
  return [
    ...laurels(id, g, cx, 826, 514, 214),
    words(id + '_label', 'Label', label, cx - 156, 871, 312, 40, -1.5, { color: '#969696', weight: 700, group: g }),
    words(id + '_value', 'Value (sample)', value, cx - 144, 975, 288, 97, -1, { gradient: ink, group: g }),
    words(id + '_unit', 'Unit (sample)', unit, cx - 156, 1031, 312, 40, -1.5, { color: '#969696', weight: 700, group: g }),
  ];
}

function flag(country, cx, cy, d, blur, opacity, extra = {}) {
  return art({ id: 'vi_' + country, name: country.replace(/(^|-)(.)/g, (_, sep, ch) => (sep && ' ') + ch.toUpperCase()) + ' flag ball',
    x: cx - d / 2, y: cy - d / 2, w: d, src: object('flag-' + country), opacity, blur,
    shadow: shadow('rgba(67,36,39,0.2)', 23, 16), ...extra });
}

const france = group('vi_france_motion', 'France flag ball and motion blur');
const welcome = page(1, 'Speak without the pressure', [
  ...lead(1, [['Speak', 93, 605, -6.6], ['without the', 92, 1070, -4.5, 191], ['Pressure', 91, 840, -6.5]]),
  ...badge('vi_students', 359, 'Loved by', '100K', 'students'),
  ...badge('vi_rating', 924, 'Rating', '4.7', 'out of 5'),
  flag('germany', 801, 266, 168, 7, .31),
  flag('france', 1102, 698, 234, 22, .09, { id: 'vi_france_far', group: france }),
  flag('france', 1062, 646, 234, 12, .2, { id: 'vi_france_near', group: france }),
  flag('france', 1019, 603, 234, 2.5, .78, { group: france }),
  art({ id: 'vi_mascot', name: 'Green V with folded arms', src: mascot + '.png', x: 136, y: 1118, w: 1160 }),
  flag('spain', 185.5, 2109, 325, 2, .91, { shadow: shadow('rgba(182,51,30,.38)', 40, 0, 18) }),
  flag('portugal', 1234, 1589, 331, 2.5, .94, { span: true, shadow: shadow('rgba(54,36,25,.38)', 39, 3, -43) }),
  flag('japan', 1173, 2691, 364, 10, .96, { span: true }),
]);

// The screen on the diagonal crosses both seams. A single screenshot fills all three pieces.
function phone(screen) {
  const chat = screen === 'chat';
  const rotation3d = chat ? { yaw: -32.73, pitch: -21.75, roll: -46.92 } : { yaw: 0, pitch: -1.15, roll: 0 };
  return device({ id: 'vi_phone_' + screen, name: 'iPhone 16 Pro', type: 'iphone-16-pro', style: '3d-studio',
    src: '/data/projects/verbivy-screen-' + screen + '.jpg',
    ...(chat ? { x: -414.7, y: 931.9, w: 2377.2, h: 2095.6, span: true, spanBehind: true }
      : { x: 64.8, y: 492.3, w: 1162.4, h: 2405.5, shadow: shadow('rgba(0,0,0,.18)', 47, 105, -55) }),
    extra: { rotation3d, lens3d: 6, finish3d: 'white-titanium', light3d: { azimuth: 78, elevation: 22, intensity: .86 } } });
}

const tones = {
  blue: ['#22B0D5', '#E3F6FB'], violet: [purple, '#EBE7FF'], sky: ['#5384EA', '#E9F0FF'],
  gold: ['#F6A30C', '#FFF3D6'], green: [green, '#E5F8EC'],
};

// The icon and words rotate together with their pill. The small dots stay above the icon.
function chip(id, label, tone, x, y, width, h, size, ls, rot, icon, blur = 0, opacity = 1) {
  const g = group(id, label);
  const [color, pale] = tones[tone];
  const props = { group: g, blur, opacity };
  const cx = x + h * .56, cy = y + h / 2;
  const d = h * .56;
  const trail = id === 'vi_travel' ? shadow('#806BE945', 16, 85, 100) : shadow(pale, 38, 15);
  const layers = [
    rect({ id: id + '_pill', name: 'Pill', x, y, w: width, h, radius: h / 2, fill: pale,
      gradient: gradient(pale, pale + '00', 90), shadow: shadow(pale, 50, 8), ...props }),
    words(id + '_name', 'Label', label, x + h * .96, cy + size * .34, width - h * .91, size, ls,
      { align: 'left', color, shadow: trail, ...props }),
  ];
  if (icon === 'icon-chat') {
    layers.push(vec({ id: id + '_back', name: 'Chat bubble', lib: icon, fill: color, x: cx - d * .62, y: cy - d * .46, w: d * .85, h: d * .85, ...props }),
      vec({ id: id + '_icon', name: 'Reply', lib: icon, fill: color, stroke: pale, sw: 5, x: cx - d * .28, y: cy - d * .33, w: d * .78, h: d * .78, ...props }));
  } else if (icon.startsWith('icon-')) {
    const s = icon === 'icon-fire-drop' ? d * .9 : d * 1.15;
    layers.push(vec({ id: id + '_icon', name: 'Symbol', lib: icon, fill: color, x: cx - s / 2, y: cy - s * .43,
      w: s, h: s, ...(icon === 'icon-bullseye' ? { sw: s * .055 } : {}), ...props }));
  } else {
    layers.push(art({ id: id + '_icon', name: 'Topic icon', src: icon, x: cx - d / 2, y: cy - d / 2, w: d, ...props }));
  }
  const dots = tone === 'violet'
    ? [[-.26,-.02,.04],[-.19,-.3,.05],[0,-.26,.034],[.13,-.4,.087],[-.09,-.39,.018],[-.21,-.14,.02],[.25,-.03,.018],[.28,.04,.013]]
    : tone === 'blue' ? [[-.06,-.55,.058],[.01,-.42,.041],[-.08,-.32,.028]] : [];
  if (tone === 'gold') {
    const confetti = [[-.32,-.22,15,'#ED5883'],[-.26,-.4,-12,'#4184F7'],[-.07,-.41,12,color],[.07,-.35,27,'#4184F7'],[.24,-.16,-48,green],[.25,.1,18,'#ED5883']];
    confetti.slice(id === 'vi_playful' ? 2 : 0).forEach(([u, v, angle, fill], i) => layers.push(rect({ id: id + '_piece_' + i, name: 'Confetti',
      x: cx + u * h, y: cy + v * h, w: h * .045, h: h * (i % 3 ? .06 : .105), radius: 8, fill, rot: angle, ...props })));
  }
  dots.forEach(([u, v, r], i) => layers.push(circle({ id: id + '_dot_' + i, name: 'Bubble', x: cx + (u - r) * h,
    y: cy + (v - r) * h, w: r * h * 2, h: r * h * 2, fill: color, ...props,
    opacity: tone === 'violet' ? opacity : opacity * (.25 + i * .12) })));
  return spin(layers, x + width / 2, cy, rot);
}

const tutor = group('vi_tutor', 'Tutor and sound waves');
const thoughts = group('vi_thoughts', 'Tutor hint bubbles');
const disc = (id, name, d, style) => circle({ id: 'vi_tutor_' + id, name, x: 844 - d / 2, y: 1348 - d / 2, w: d, h: d, group: tutor, ...style });
const choose = page(2, 'Choose a tutor', [
  ...lead(2, [['Choose', 91, 734, -2.5], ['your tutor’s', 94, 1080, -5.15, 195], ['personality', 91, 1058, -4, 195]]),
  ...chip('vi_calm', 'Calm', 'blue', -38, 750, 590, 242, 101, -1.5, -20, 'icon-coffee-cup', 1),
  ...chip('vi_natural', 'Natural', 'sky', 455, 754, 520, 177, 69, -3, -9, 'icon-chat', 5, .75),
  ...chip('vi_blunt', 'Blunt', 'green', 750, 822, 512, 214, 87, -2.5, -20, 'icon-bullseye', 3),
  ...chip('vi_mean', 'Mean', 'violet', 55, 992, 760, 311, 126, -1, -10, 'icon-fire-drop'),
  ...chip('vi_playful', 'Playful', 'gold', -183, 1340, 820, 315, 120, -4, 20, 'icon-party-hat', 3),
  phone('chat'),
  disc('light', 'Green glow', 675, { fill: '#31D36C', opacity: .38, blur: 121 }),
  ...[560, 704, 866, 1030].map((d, i) => disc('wave_' + i, 'Sound wave', d,
    { fill: 'transparent', stroke: '#4DBB79', sw: [10, 6, 4, 3][i], opacity: [.32, .25, .18, .1][i] })),
  disc('ring', 'White rim', 417, { fill: white, shadow: shadow('rgba(89,40,65,.25)', 6, 11) }),
  disc('back', 'Portrait background', 368, { fill: '#57C18C', shadow: shadow('rgba(17,55,32,.18)', 6, -2) }),
  disc('halo', 'Portrait light', 235, { fill: '#E8F7DF', blur: 38 }),
  art({ id: 'vi_tutor_face', name: 'Tutor giving a thumbs up', src: '/elements/images/cartoon/cartoon-language-tutor.png',
    x: 654, y: 1045, w: 400, group: tutor, shadow: shadow('rgba(56,17,29,.26)', 20, 0) }),
  art({ id: 'vi_cheer', name: 'Cheering green V', src: mascot + '-cheer.png', x: 1024, y: 1416, w: 268,
    shadow: shadow('rgba(25,101,43,.18)', 18, 3), blur: .8 }),
  ...[[1204, 1246, 82], [1129, 1298, 47]].map(([x, y, d], i) =>
    circle({ id: 'vi_thought_' + i, name: 'Thought bubble', x, y, w: d, h: d, fill: purple, gradient: gradient('#AB99FE', purple), group: thoughts })),
  flag('russia', 1284, 486, 184, 8, .59, { span: true }),
]);

function bubble(id, label, content, x, y, w, h, rot, side, tail, size, inset, ls, children = []) {
  const g = group(id, label);
  const left = side === 'left';
  const fill = left ? purple : id === 'vi_error' ? '#9DDCBB' : green;
  const light = left ? '#9583FA' : id === 'vi_error' ? '#AAE5C8' : '#56D08F';
  const span = id === 'vi_hint';
  const props = { group: g, span };
  const top = y + h;
  const mark = (suffix, name, x0, y0, width) => rect({ id: id + suffix, name, x: x + x0, y: y + y0, w: width, h: 8, fill: white, ...props });
  const layers = [
    vec({ id: id + '_tail', name: 'Speech bubble tail', lib: 'decor-chat-tail-' + side, x: x + tail, y: top - 52, w: 154, h: 112, fill, ...props }),
    rect({ id: id + '_bubble', name: 'Speech bubble', x, y, w, h, radius: h * .285, fill, gradient: gradient(light, fill), ...props }),
    rect({ id: id + '_shine', name: 'Top highlight', x: x + 24, y: y + 3, w: w - 48, h: 27, radius: 14,
      fill: white, blur: 15, ...props, opacity: .24 }),
    words(id + '_text', 'Message (sample)', content, x + inset, y + h / 2 + size * (span ? -.26 : .33), w - inset - 8,
      size, ls, { weight: 700, color: white, align: 'left', lh: 1.18, group: g }),
    ...children.map(([dx, dy, d], i) => circle({ id: id + '_thought_' + i, name: 'Thought bubble', x: x + tail + dx,
      y: top + dy, w: d, h: d, fill, gradient: gradient(light, fill), ...props })),
  ];
  if (id === 'vi_error') layers.push(mark('_strike', 'Strikethrough', 109, 124, 427));
  if (id === 'vi_fix') {
    layers.push(mark('_underline', 'Underline', 111, 172, 524));
    layers.push(vec({ id: 'vi_check', name: 'Check mark', lib: 'icon-check', x: x + 1099, y: y + 81, w: 76, h: 84,
      fill: white, group: g }));
  }
  if (id === 'vi_praise') layers.push(art({ id: 'vi_clap', name: 'Clapping hands', src: emoji('clapping'), x: x + 494, y: y + 64, w: 100, group: g }));
  return spin(layers, x + w / 2, y + h / 2, rot);
}

const feedback = page(3, 'Feedback as you speak', [
  ...bubble('vi_error', 'First try', 'Ho andato al mercato', 215, 239, 1100, 240, 4, 'right', 879, 96, 103, -4.1,
    [[130, 77, 84], [195, 175, 48]]),
  ...bubble('vi_hint', 'Tutor hint', 'Almost! Say\n"sono andato"', -80, 670, 1067, 470, -6, 'left', 64, 128, 117, -4.3),
  ...bubble('vi_fix', 'Correction', 'Sono andato al mercato', 50, 1363, 1294, 240, 4, 'right', 1065, 96, 107, -4.25, [[132, 76, 84]]),
  ...bubble('vi_praise', 'Encouragement', 'Perfetto!', 89, 1720, 694, 240, -7, 'left', 63, 96, 105, -3.8,
    [[-39, 78, 84], [-67, 181, 47]]),
  circle({ id: 'vi_italy_glow', name: 'Soft light', x: 953, y: 799, w: 291, h: 291, fill: white, blur: 20 }),
  flag('italy', 1097, 946, 284, 3.7, .76),
  flag('china', 1042, 1810, 196, 6, .46),
  flag('south-korea', 674, 2141, 260, 6, .58),
  heading(3, 'Get feedback\nas you speak', -5.3),
]);

function fade(n, start, end) {
  const g = group('vi' + n + '_footer', 'Screen fade');
  return [
    rect({ id: 'vi' + n + '_fade', name: 'Screen fade', group: g, x: 0, y: start, w: W, h: end - start + 2, fill: white,
      gradient: gradient('rgba(255,255,255,0)', white) }),
    rect({ id: 'vi' + n + '_base', name: 'White footer', group: g, x: 0, y: end, w: W, h: H - end, fill: white }),
  ];
}

const vocabTitle = group('vi_head_4', 'Headline');
const vocabulary = page(4, 'Everyday vocabulary', [
  words('vi4_line_0', 'Headline', 'Vocabulary', 47, 268, 1184, 170, -4, { group: vocabTitle, gradient: ink }),
  words('vi4_line_1', 'Headline', 'for real life', 47, 443, 1184, 168, -6.8, { group: vocabTitle, gradient: ink }),
  phone('quiz'),
  ...fade(4, 1560, 2190),
  ...chip('vi_shopping', 'Shopping', 'sky', 783, 1792, 547, 170, 72, -2.6, -10, emoji('shopping-bags'), 5, .74),
  ...chip('vi_routine', 'Daily routine', 'gold', -43, 2114, 701, 182, 78, -2.4, 19, '/data/projects/sunup-clock.png', 2),
  ...chip('vi_food', 'Food & cafes', 'blue', 613, 2155, 710, 176, 75, -3.3, -2, emoji('coffee')),
  ...chip('vi_jobs', 'Job interviews', 'green', 493, 2539, 789, 175, 75, -2.4, 5, emoji('briefcase'), 1.8),
  ...chip('vi_travel', 'Transportation', 'violet', 34, 2331, 1040, 247, 96, -2.3, -10, emoji('train')),
]);

function review(n, copy) {
  const id = 'vi' + n + '_review', g = group(id, 'App Store review (sample)');
  return [
    ...laurels(id, g, 642, 2186, 482, 130),
    ...Array.from({ length: 5 }, (_, i) => vec({ id: id + '_star_' + i, name: 'Star (sample)', group: g,
      lib: 'star-rounded5', x: 642 + (i - 2) * 63 - 30, y: 2215, w: 60, h: 60, fill: '#3AA976' })),
    words(id + '_text', 'Review (sample)', copy, 63, 2454, 1155, 84, -3.65, { group: g, lh: 1.18 }),
    words(id + '_source', 'Review source (sample)', 'App Store review', 340, 2649, 604, 38, -1.5, { weight: 700, group: g, color: '#888888' }),
  ];
}

const book = group('vi_book', 'Book and letters');
const practice = page(5, 'Daily practice', [
  words('vi5_title', 'Headline', 'Practice your\nway everyday', 48, 266, 1184, 164, 1.4, { gradient: ink, lh: 176 / 164 }),
  phone('practice'),
  ...fade(5, 1730, 2225),
  art({ id: 'vi_pages_trail', name: 'Book shadow', group: book, src: object('blue-book'), x: 744, y: 1140, w: 436, blur: 22, opacity: .27 }),
  art({ id: 'vi_pages', name: 'Open blue book', group: book, src: object('blue-book'), x: 804, y: 1080, w: 436,
    shadow: shadow('rgba(43,132,240,.42)', 44, 49, 14) }),
  ...[['Aa', 815, 1057, 60, -17, 4, '#AD95FF'], ['ä', 908, 1026, 93, -20, 1, '#4894FF'], ['ß', 1071, 1058, 131, 7, 0, purple]]
    .map(([copy, x, base, size, rot, blur, color], i) => words('vi_letter_' + i, 'Letter', copy, x, base, 128, size, -3,
      { color, rot, blur, weight: 900, group: book, shadow: shadow(color + '55', 9, 32, -11) })),
  ...[[905, 1094, 12], [1027, 1075, 21], [1070, 944, 9], [1194, 989, 11]].map(([x, y, d], i) =>
    circle({ id: 'vi_speck_' + i, name: 'Dot', x, y, w: d, h: d, group: book, fill: i % 2 ? purple : '#4894FF' })),
  ...review(5, 'It’s actually correcting me\nand helping me learn faster.'),
]);

const progress = page(6, 'Speaking progress', [
  heading(6, 'Your speaking\nprogress', -6.2),
  art({ id: 'vi_cup', name: 'Trophy', src: object('trophy'), x: -55, y: 774, w: 204, opacity: .46, blur: 10, rot: 13 }),
  art({ id: 'vi_fire', name: 'Flame', src: emoji('fire'), x: 1183, y: 1925, w: 117, opacity: .6, blur: 9, rot: 13 }),
  phone('progress'),
  vec({ id: 'vi_progress', name: 'Progress curve', lib: 'decor-progress-curve', x: 22, y: 730, w: 1390, h: 1590,
    fill: green, gradient: gradient('#FFCA4C', '#35C17D', 63), sw: 35, shadow: shadow('rgba(118,194,61,.64)', 27, 0) }),
  ...fade(6, 1690, 2225),
  ...review(6, 'This was the first\nthat kept me engaged.'),
]);

// On Mac, compose the opening scenes in two columns. Move each group as one
// so the badge lettering, tutor rings and correction marks stay registered.
function place(k, x, y, left, top) {
  return { k, dx: left - x * k, dy: top - y * k };
}
function macLayout(board, placements) {
  const templateLayout = {};
  for (const el of board.elements) {
    const { k, dx, dy } = placements[el.groupId || el.id];
    const scale = (el.scale || 1) * k;
    templateLayout[el.id] = {
      x: el.position.x * k + dx, y: el.position.y * k + dy,
      width: el.size.width * scale, height: el.size.height * scale,
    };
  }
  return { templateLayout };
}
const raysOnMac = place(1.1, 642, 1389, 1280, 800);
const opening = place(1.06, 91, 80, 146, 242);
welcome.deviceSets = { mac: macLayout(welcome, {
  vi_rays_1: raysOnMac,
  vi_head_1: opening, vi_students: opening, vi_rating: opening,
  vi_germany: place(.98, 801, 266, 905, 414),
  vi_france_motion: place(.91, 1061, 651, 1170, 850),
  vi_mascot: place(.815, 136, 1118, 1410, 80),
  vi_spain: place(.93, 186, 2109, 1460, 942),
  vi_portugal: place(.96, 1234, 1589, 2310, 473),
  vi_japan: place(.88, 1173, 2691, 2240, 1355),
}) };
choose.deviceSets = { mac: macLayout(choose, {
  vi_rays_2: raysOnMac,
  vi_head_2: place(1, 91, 80, 146, 170),
  vi_calm: place(.83, 257, 871, 350, 1000),
  vi_natural: place(.92, 715, 842, 795, 930),
  vi_blunt: place(.83, 1006, 929, 1054, 1085),
  vi_mean: place(.79, 435, 1147, 452, 1298),
  vi_playful: place(.73, 227, 1498, 977, 1365),
  vi_phone_chat: place(.54, -414.7, 931.9, 1210, 400),
  vi_tutor: place(.96, 844, 1348, 1705, 385),
  vi_cheer: place(1, 1158, 1534, 2160, 395),
  vi_thoughts: place(.86, 1208, 1296, 1980, 271),
  vi_russia: place(.94, 1284, 486, 1075, 269),
}) };
// In wider portrait formats keep messages in their bubbles and topic labels
// below the quiz. The Mac has space to show both beside their headlines.
const widerPortraits = ['ipad-pro-13', 'ipad-11', 'android', 'tablet-7', 'tablet-10'];
const shrinkToFit = formats => Object.fromEntries(formats.map(id => [id, { layout: 'scaled' }]));
const hint = place(.74, -80, 670, 1360, 389);
feedback.deviceSets = { ...shrinkToFit(widerPortraits), mac: macLayout(feedback, {
  vi_rays_3: raysOnMac,
  vi3_title: place(1.03, 639, 2478, 670, 800),
  vi_error: place(.77, 215, 239, 1550, 112),
  vi_hint: hint, vi_italy_glow: hint, vi_italy: hint,
  vi_fix: place(.79, 50, 1363, 1435, 888),
  vi_praise: place(.77, 89, 1720, 1360, 1172),
  vi_china: place(1, 1042, 1810, 2130, 1330),
  'vi_south-korea': place(.93, 674, 2141, 966, 1230),
}) };
vocabulary.deviceSets = shrinkToFit(widerPortraits);

writeTemplate('verbivy-language', {
  id: 'template_verbivy-language',
  name: 'Verbivy Language Tutor',
  description: 'App Store & Play Store screenshots for a language learning app. Six artboards show a speaking tutor, instant feedback, vocabulary, daily practice and progress. One angled iPhone spans the first three artboards. Edit the headlines, badges, speech bubbles, topic labels, reviews and progress curve. Replace the four phone screens with your own screenshots. The green V mascots, tutor, flag balls, book, clock, trophy and emoji are pictures you can swap or reuse from the Images palette. The student count, rating, conversation and reviews are samples.',
  previewImage: '/data/projects/previews/verbivy-language.jpg',
  timestamp: '2026-12-12T00:00:00.000Z',
  projectData: [welcome, choose, feedback, vocabulary, practice, progress],
});
