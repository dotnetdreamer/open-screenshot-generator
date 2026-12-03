// Mellowtape Music: 6 boards. node mellowtape.mjs
import { text, rect, circle, vec, image, art, device, board, group, phoneH, writeTemplate } from './lib.mjs';

const BG = '#F7F6F2', INK = '#0E0E10', MUTED = '#7E7E86', LILAC = '#8E7CFF';
const SOFT = (a = 0.14, y = 30, b = 70) => ({ x: 0, y, blur: b, color: `rgba(30,20,60,${a})` });
const screen = (n) => `/data/projects/mellowtape-screen-${n}.png`;
const cover = (n) => `/elements/images/covers/cover-${n}.png`;
const H1 = (o) => text({ font: 'Plus Jakarta Sans', weight: 800, ls: -2, lh: 1.02, color: INK, ...o });
const body = (o) => text({ font: 'Plus Jakarta Sans', weight: 500, lh: 1.3, color: MUTED, ...o });
const glow = (id, x, y, s, fill, g) => circle({ id, name: 'Glow', x, y, w: s, h: s, fill, blur: 120, group: g });
const icon = (id, name, lib, x, y, s, fill, g, o = {}) => vec({ id, name, lib, x, y, w: s, h: o.h || s, fill, stroke: fill, sw: o.sw || 0, group: g, rot: o.rot || 0, ...(o.strokeOnly ? { strokeOnly: true } : {}) });

// small white chip with an icon, above a headline
const chip = (id, x, y, label, lib, tint, g) => {
  const w = 120 + label.length * 25;
  return [
    rect({ id: id + '_bg', name: 'Chip', x, y, w, h: 96, radius: 48, fill: '#FFFFFF', shadow: SOFT(0.08, 8, 24), group: g }),
    icon(id + '_icon', 'Chip icon', lib, x + 30, y + 26, 44, tint, g),
    text({ id: id + '_text', name: 'Chip text', content: label, x: x + 88, y: y + 18, w: w - 100, h: 60, size: 40, font: 'Plus Jakarta Sans', weight: 700, color: INK, group: g }),
  ];
};
// black pill with a white circle arrow
const ctaPill = (id, x, y, w, label, g) => [
  rect({ id: id + '_bg', name: 'Button', x, y, w, h: 170, radius: 85, fill: INK, group: g }),
  text({ id: id + '_text', name: 'Button label', content: label, x: x + 70, y: y + 46, w: w - 260, h: 80, size: 54, font: 'Plus Jakarta Sans', weight: 700, color: '#FFFFFF', group: g }),
  circle({ id: id + '_circle', name: 'Button circle', x: x + w - 150, y: y + 20, w: 130, h: 130, fill: '#FFFFFF', group: g }),
  icon(id + '_arrow', 'Arrow', 'icon-arrow-forward', x + w - 118, y + 52, 66, INK, g, { strokeOnly: true, sw: 8 }),
];
// mood tile: label + cover + play button
const tile = (id, x, y, label, cv, rot) => {
  const g = group(id, 'Mood tile');
  return [
    rect({ id: id + '_bg', name: 'Tile', x, y, w: 330, h: 330, radius: 56, fill: '#FFFFFF', rot, shadow: SOFT(0.16, 24, 60), group: g }),
    text({ id: id + '_label', name: 'Label (sample)', content: label, x: x + 34, y: y + 26, w: 270, size: 44, font: 'Plus Jakarta Sans', weight: 800, color: INK, lh: 1.05, rot, group: g }),
    image({ id: id + '_cover', name: 'Cover', src: cover(cv), x: x + 136, y: y + 136, w: 168, h: 168, radius: 32, rot, group: g }),
    circle({ id: id + '_play_bg', name: 'Play button', x: x + 34, y: y + 210, w: 86, h: 86, fill: INK, rot, group: g }),
    icon(id + '_play', 'Play icon', 'icon-play', x + 60, y + 236, 36, '#FFFFFF', g, { rot }),
  ];
};

// =========================================================== board 1: hero
const g1b = group('mw1_bg', 'Background'), g1c = group('mw1_card', 'Portrait card'), g1h = group('mw1_head', 'Headline'), g1t = group('mw1_tiles', 'Mood tiles');
const cardX = 193, cardW = 820, cardY = 700, cardH = 640, imgH = Math.round(cardW * 897 / 1000);
const b1 = board({
  id: 'mellowtape_1', name: 'Every mood has a song', bg: BG,
  elements: [
    glow('mw1_glow_1', 560, -160, 900, '#D9D0FF', g1b),
    glow('mw1_glow_2', -380, 980, 820, '#CFF3DA', g1b),
    glow('mw1_glow_3', 700, 1600, 800, '#FFE0D2', g1b),
    rect({ id: 'mw1_card', name: 'Card', x: cardX, y: cardY, w: cardW, h: cardH, radius: 96, fill: LILAC, gradient: { color1: '#D4CAFF', color2: '#8E7CFF', angle: 160 }, shadow: SOFT(0.22, 40, 90), group: g1c }),
    image({ id: 'mw1_person', name: 'Person', src: '/elements/images/portraits/portrait-as163642346.png', x: cardX, y: cardY + cardH - imgH, w: cardW, h: imgH, radius: 96, group: g1c }),
    ...tile('mw1_tile_1', 40, 360, 'Slow\nSunday', 'golden-hour', -7),
    ...tile('mw1_tile_2', 850, 560, 'Deep\nFocus', 'leaf-focus', 7),
    ...tile('mw1_tile_3', 20, 1130, 'Leg\nDay', 'pulse', 5),
    ...tile('mw1_tile_4', 860, 1170, 'Lights\nOut', 'moon-sleep', -6),
    H1({ id: 'mw1_title', name: 'Title', content: 'Every mood\nhas a song', x: 80, y: 1560, w: 1100, size: 190, group: g1h }),
    body({ id: 'mw1_sub', name: 'Subtitle', content: 'Songs, mixes and podcasts for\nevery moment of your day.', x: 84, y: 2040, w: 1060, size: 54, group: g1h }),
    ...ctaPill('mw1_cta', 80, 2290, 1046, 'Get started', g1h),
  ],
});

// =========================================================== board 2: made for you
const g2b = group('mw2_bg', 'Background'), g2h = group('mw2_head', 'Headline'), g2p = group('mw2_phone', 'Phone'), g2c = group('mw2_cover', 'Mix card');
const b2 = board({
  id: 'mellowtape_2', name: 'Mixes made just for you', bg: BG,
  elements: [
    glow('mw2_glow_1', -300, 700, 900, '#D9D0FF', g2b),
    glow('mw2_glow_2', 620, 1500, 900, '#FFE0D2', g2b),
    ...chip('mw2_chip', 80, 140, 'Personalized', 'star-sparkle4', LILAC, g2h),
    H1({ id: 'mw2_title', name: 'Title', content: 'Mixes made\njust for you', x: 80, y: 280, w: 1080, size: 176, group: g2h }),
    body({ id: 'mw2_sub', name: 'Subtitle', content: 'Fresh picks every morning,\nbased on what you play.', x: 84, y: 680, w: 1060, size: 54, group: g2h }),
    device({ id: 'mw2_phone', name: 'Phone', x: 223, y: 930, w: 760, h: phoneH(760), src: screen('home'), frameColor: INK, shadow: SOFT(0.2, 40, 90), group: g2p }),
    rect({ id: 'mw2_card', name: 'Card', x: 640, y: 1230, w: 520, h: 640, radius: 64, fill: '#FFFFFF', rot: 6, shadow: SOFT(0.22, 34, 80), group: g2c }),
    image({ id: 'mw2_card_cover', name: 'Cover', src: cover('golden-hour'), x: 680, y: 1270, w: 440, h: 440, radius: 44, rot: 6, group: g2c }),
    text({ id: 'mw2_card_title', name: 'Mix name (sample)', content: 'Daily Mix 1', x: 666, y: 1724, w: 440, size: 54, font: 'Plus Jakarta Sans', weight: 800, color: INK, rot: 6, group: g2c }),
    text({ id: 'mw2_card_sub', name: 'Mix note (sample)', content: 'Warm indie, soft pop', x: 660, y: 1788, w: 440, size: 38, font: 'Plus Jakarta Sans', weight: 600, color: MUTED, rot: 6, group: g2c }),
  ],
});

// =========================================================== board 3: offline + features card
const g3b = group('mw3_bg', 'Background'), g3h = group('mw3_head', 'Headline'), g3p = group('mw3_phone', 'Phone'), g3f = group('mw3_features', 'Feature list');
const fy = 860, rowH = 200;
const feature = (i, lib, tint, bg, title, sub) => {
  const y = fy + 40 + i * rowH;
  const g = group('mw3_row_' + i, 'Feature');
  return [
    rect({ id: `mw3_row_${i}_icon_bg`, name: 'Icon tile', x: 110, y: y + 24, w: 130, h: 130, radius: 38, fill: bg, group: g }),
    icon(`mw3_row_${i}_icon`, 'Icon', lib, 143, y + 57, 64, tint, g),
    text({ id: `mw3_row_${i}_title`, name: 'Title', content: title, x: 280, y: y + 30, w: 700, size: 52, font: 'Plus Jakarta Sans', weight: 800, color: INK, lh: 1.05, group: g }),
    text({ id: `mw3_row_${i}_sub`, name: 'Note', content: sub, x: 280, y: y + 96, w: 700, size: 40, font: 'Plus Jakarta Sans', weight: 500, color: MUTED, lh: 1.1, group: g }),
    icon(`mw3_row_${i}_chev`, 'Chevron', 'icon-chevron-right', 1030, y + 66, 52, '#B5B5BB', g, { strokeOnly: true, sw: 6 }),
  ];
};
const b3 = board({
  id: 'mellowtape_3', name: 'No signal? No problem.', bg: BG,
  elements: [
    glow('mw3_glow_1', 500, -200, 900, '#CFF3DA', g3b),
    glow('mw3_glow_2', -400, 1800, 900, '#D9E9FF', g3b),
    ...chip('mw3_chip', 80, 140, 'Listen anywhere', 'icon-headphones', '#2FBF71', g3h),
    H1({ id: 'mw3_title', name: 'Title', content: 'No signal?\nNo problem.', x: 80, y: 280, w: 1080, size: 176, group: g3h }),
    body({ id: 'mw3_sub', name: 'Subtitle', content: 'Save songs to your phone and\nplay them on planes, trains and hikes.', x: 84, y: 680, w: 1080, size: 50, group: g3h }),
    device({ id: 'mw3_phone', name: 'Phone', x: 223, y: 1640, w: 760, h: phoneH(760), src: screen('library'), frameColor: INK, shadow: SOFT(0.2, 40, 90), group: g3p }),
    rect({ id: 'mw3_card', name: 'Card', x: 60, y: fy, w: 1086, h: 4 * rowH + 80, radius: 64, fill: '#FFFFFF', shadow: SOFT(0.16, 34, 80), group: g3f }),
    ...feature(0, 'icon-download', '#2FBF71', '#E3F7E8', 'Offline listening', 'Play songs with no signal'),
    ...feature(1, 'icon-playlist', '#FF7A45', '#FFE9DF', 'Smart playlists', 'Built from what you love'),
    ...feature(2, 'icon-heart', LILAC, '#EDE9FF', 'Daily mixes', 'New picks every morning'),
    ...feature(3, 'decor-soundwave', '#3D8BFF', '#E2EEFF', 'Lossless sound', 'Studio quality audio'),
  ],
});

// =========================================================== board 4: lyrics (gradient)
const g4b = group('mw4_bg', 'Background'), g4h = group('mw4_head', 'Headline'), g4p = group('mw4_phone', 'Phone'), g4l = group('mw4_line', 'Lyric line');
const b4 = board({
  id: 'mellowtape_4', name: 'Never miss a lyric', bg: '#7B5BD6', gradient: { color1: '#6E54D1', color2: '#F08A8A', angle: 165 },
  elements: [
    glow('mw4_glow', 500, 900, 1000, 'rgba(255,214,190,0.55)', g4b),
    H1({ id: 'mw4_title', name: 'Title', content: 'Never miss\na lyric', x: 80, y: 160, w: 1100, size: 186, color: '#FFFFFF', group: g4h }),
    body({ id: 'mw4_sub', name: 'Subtitle', content: 'Lyrics that scroll with the song,\nline by line.', x: 84, y: 610, w: 1060, size: 54, color: 'rgba(255,255,255,0.85)', group: g4h }),
    device({ id: 'mw4_phone', name: 'Phone', x: 223, y: 820, w: 760, h: phoneH(760), src: screen('lyrics'), frameColor: INK, shadow: SOFT(0.35, 40, 90), group: g4p }),
    rect({ id: 'mw4_line_bg', name: 'Card', x: 50, y: 1330, w: 1106, h: 250, radius: 60, fill: '#FFFFFF', rot: -3, shadow: SOFT(0.3, 34, 80), group: g4l }),
    text({ id: 'mw4_line_text', name: 'Lyric (sample)', content: 'We drove into the\norange light,', x: 110, y: 1352, w: 900, size: 78, font: 'Plus Jakarta Sans', weight: 800, color: INK, lh: 1.08, rot: -3, ls: -1.2, group: g4l }),
    icon('mw4_line_note', 'Music note', 'icon-note', 1010, 1390, 100, LILAC, g4l, { rot: -3 }),
    icon('mw4_note_1', 'Music note', 'icon-note', 60, 1010, 110, '#FFFFFF', g4b, { rot: -12 }),
    icon('mw4_note_2', 'Music note', 'icon-note', 1040, 2000, 90, '#FFFFFF', g4b, { rot: 10 }),
  ],
});

// =========================================================== board 5: moods
const g5b = group('mw5_bg', 'Background'), g5h = group('mw5_head', 'Headline'), g5p = group('mw5_phone', 'Phone'), g5c = group('mw5_covers', 'Floating covers');
const floatCover = (id, src, x, y, s, rot) => image({ id, name: 'Cover', src: cover(src), x, y, w: s, h: s, radius: Math.round(s * 0.16), rot, shadow: SOFT(0.22, 26, 60), group: g5c });
const b5 = board({
  id: 'mellowtape_5', name: 'Set the mood', bg: BG,
  elements: [
    glow('mw5_glow_1', -260, 300, 820, '#FFE0D2', g5b),
    glow('mw5_glow_2', 640, 1300, 900, '#D9D0FF', g5b),
    ...chip('mw5_chip', 80, 140, 'Moods', 'icon-smile', '#FF7A45', g5h),
    H1({ id: 'mw5_title', name: 'Title', content: 'Set the\nmood', x: 80, y: 280, w: 1100, size: 186, group: g5h }),
    body({ id: 'mw5_sub', name: 'Subtitle', content: 'Chill, focus, sleep or sweat:\nthere is a mix for it.', x: 84, y: 720, w: 1060, size: 54, group: g5h }),
    device({ id: 'mw5_phone', name: 'Phone', x: 223, y: 930, w: 760, h: phoneH(760), src: screen('moods'), frameColor: INK, shadow: SOFT(0.2, 40, 90), group: g5p }),
    floatCover('mw5_cover_1', 'night-drive', 30, 1010, 300, -10),
    floatCover('mw5_cover_2', 'ocean', 900, 1260, 260, 9),
    floatCover('mw5_cover_3', 'bauhaus', 40, 2060, 260, 8),
    floatCover('mw5_cover_4', 'dream-blobs', 900, 2150, 300, -7),
  ],
});

// =========================================================== board 6: player + sound quality
const g6h = group('mw6_head', 'Headline'), g6p = group('mw6_phone', 'Phone'), g6q = group('mw6_quality', 'Sound card');
const qy = 1840;
const b6 = board({
  id: 'mellowtape_6', name: 'Hear every little detail', bg: '#FFE6D9', gradient: { color1: '#FFE2D2', color2: '#F7F6F2', angle: 180 },
  elements: [
    ...chip('mw6_chip', 80, 140, 'Lossless audio', 'decor-soundwave', '#FF7A45', g6h),
    H1({ id: 'mw6_title', name: 'Title', content: 'Hear every\nlittle detail', x: 80, y: 280, w: 1080, size: 176, group: g6h }),
    body({ id: 'mw6_sub', name: 'Subtitle', content: 'Studio sound in your headphones,\nwith no extra fee.', x: 84, y: 680, w: 1060, size: 54, group: g6h }),
    device({ id: 'mw6_phone', name: 'Phone', x: 223, y: 930, w: 760, h: phoneH(760), src: screen('player'), frameColor: INK, shadow: SOFT(0.22, 40, 90), group: g6p }),
    rect({ id: 'mw6_card', name: 'Card', x: 60, y: qy, w: 1086, h: 250, radius: 64, fill: '#FFFFFF', rot: -2, shadow: SOFT(0.2, 34, 80), group: g6q }),
    rect({ id: 'mw6_card_icon_bg', name: 'Icon tile', x: 110, y: qy + 60, w: 130, h: 130, radius: 38, fill: '#FFE9DF', rot: -2, group: g6q }),
    icon('mw6_card_icon', 'Icon', 'icon-headphones', 141, qy + 91, 68, '#FF7A45', g6q, { rot: -2 }),
    text({ id: 'mw6_card_title', name: 'Title', content: 'Sound quality', x: 280, y: qy + 60, w: 560, size: 52, font: 'Plus Jakarta Sans', weight: 800, color: INK, rot: -2, group: g6q }),
    text({ id: 'mw6_card_sub', name: 'Note (sample)', content: 'Lossless · 24-bit', x: 280, y: qy + 128, w: 560, size: 40, font: 'Plus Jakarta Sans', weight: 600, color: MUTED, rot: -2, group: g6q }),
    rect({ id: 'mw6_card_switch', name: 'Switch', x: 900, y: qy + 82, w: 170, h: 100, radius: 50, fill: '#2FBF71', rot: -2, group: g6q }),
    circle({ id: 'mw6_card_knob', name: 'Switch knob', x: 978, y: qy + 90, w: 84, h: 84, fill: '#FFFFFF', rot: -2, shadow: SOFT(0.2, 4, 10), group: g6q }),
  ],
});

writeTemplate('mellowtape-music', {
  id: 'template_mellowtape_music',
  name: 'Mellowtape Music',
  description: 'App Store & Play Store screenshots for a music streaming, playlist, radio or podcast app. Airy warm white boards with soft colour glows, big Plus Jakarta Sans headlines, a portrait in a lilac card, floating mood tiles, a feature list card and album covers. Six boards: a hero, mixes made for you, offline listening, synced lyrics, moods and lossless sound. Every tile, chip and button is an editable shape, and the covers are in the Images palette (Album covers). Playlist and mix names, the lyric and the sound specs are samples, marked in the layer names. The portrait, covers and the screens in the phones are pictures: swap them for your own.',
  previewImage: '/data/projects/previews/mellowtape-music.jpg',
  timestamp: '2026-12-02T00:00:00.000Z',
  projectData: [b1, b2, b3, b4, b5, b6],
});
