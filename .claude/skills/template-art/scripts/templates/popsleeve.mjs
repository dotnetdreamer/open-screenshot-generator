// Popsleeve Playlist Covers: 6 boards. node popsleeve.mjs
// The covers on the boards come from the same specs as the covers inside the demo screens
// (screens/popsleeve-covers.js). Each is a group of a colour, its pictures and a title, so its
// colours, words and font change in the editor.
import { createRequire } from 'module';
import { text, rect, circle, vec, image, art, device, board, group, phoneH, spin, writeTemplate } from './lib.mjs';

const require = createRequire(import.meta.url);
const { COVERS, artY } = require('../screens/popsleeve-covers.js');

const INK = '#0B0B0F', GREY = '#F2F2F7', WHITE = '#FFFFFF', MUTED = '#6E6A80', GOLD = '#FFB800';
const HEAD = 'Fira Sans Condensed', BODY = 'Plus Jakarta Sans';
// An outline-only ring: fillOpacity 0 counts as "unset" in the shape renderer, so the fill itself is clear.
const CLEAR = 'rgba(255,255,255,0)';
const SH = (a = 0.2, y = 30, b = 60) => ({ x: 0, y, blur: b, color: `rgba(28,18,56,${a})` });
const screen = (n) => `/data/projects/popsleeve-screen-${n}.jpg`;
const obj = (n) => `/elements/images/objects/object-${n}.png`;
const sparkle = (id, cx, cy, s, fill, g, rot = 0) => vec({ id, name: 'Sparkle', lib: 'star-sparkle4', x: cx - s / 2, y: cy - s / 2, w: s, h: s, fill, rot, group: g });

// Two-line headline: the first line in ink, the second in the board's colour or a gradient.
const HS = 172;
const headline = (id, g, l1, l2, fill) => [
  text({ id: id + '_1', name: 'Title', content: l1, font: HEAD, weight: 900, size: HS, lh: 1, color: INK, align: 'center', x: 30, y: 52, w: 1146, group: g }),
  text({
    id: id + '_2', name: 'Title, second line', content: l2, font: HEAD, weight: 900, size: HS, lh: 1,
    color: typeof fill === 'string' ? fill : fill.color1, gradient: typeof fill === 'string' ? undefined : fill,
    align: 'center', x: 30, y: 52 + HS, w: 1146, group: g,
  }),
];

// One phone size and place for every board with a screen.
const P = { x: 138, y: 478, w: 930 };
const phone = (id, n, frame, g) => device({ id, name: 'Phone', x: P.x, y: P.y, w: P.w, h: phoneH(P.w), src: screen(n), frameColor: frame, shadow: SH(0.18, 40, 90), group: g });
// Where a point of the phone's screen (402 x 874 CSS px) lands on the board.
const K = (0.944 * P.w) / 402;
const S = (sx, sy) => [P.x + 0.028 * P.w + sx * K, P.y + 0.024 * P.w + sy * K];

// ---------------------------------------------------------------- covers
const artName = (src) => {
  const f = src.split('/').pop().replace(/\.png$/, '');
  if (f.startsWith('object-')) {
    const n = f.slice(7).replace(/-black$/, '').replace(/-/g, ' ');
    return n[0].toUpperCase() + n.slice(1) + ' (3D picture)';
  }
  if (f.startsWith('family-')) return 'Family (library photo)';
  if (f.startsWith('group-')) return 'Friends (library photo)';
  if (f.startsWith('portrait-')) return 'Portrait (library photo)';
  if (f.startsWith('sticker-')) return 'Confetti (sticker)';
  return 'Picture';
};
// A cover s px square centred on (cx, cy), turned rot degrees as one piece.
const cover = (key, id, cx, cy, s, rot = 0, shadow) => {
  const c = COVERS[key];
  if (!c) throw new Error('no cover ' + key);
  const g = group(id, 'Cover: ' + c.name);
  const x = cx - s / 2, y = cy - s / 2, r = Math.round(s * 0.07);
  const fill = typeof c.bg === 'string' ? { fill: c.bg } : c.bg ? { fill: c.bg.color1, gradient: c.bg } : { fill: '#000000' };
  const els = [rect({ id: id + '_bg', name: 'Cover colour', x, y, w: s, h: s, radius: r, ...fill, shadow, group: g })];
  if (c.image) els.push(image({ id: id + '_pic', name: 'Cover art (picture)', src: c.image, x, y, w: s, h: s, fit: 'cover', radius: r, group: g }));
  const arts = (c.art || []).map((a, i) => art({
    id: `${id}_art${i + 1}`, name: artName(a.src), src: a.src, x: x + a.x * s, y: y + artY(a) * s, w: a.w * s, rot: a.rot || 0,
    // a picture as wide as the cover, standing on its bottom edge, follows its round corners
    radius: a.x === 0 && a.w === 1 && a.y === 'bottom' ? r : undefined, group: g,
  }));
  const t = c.title;
  const title = text({
    id: id + '_title', name: 'Cover title', content: t.text, font: t.font, weight: t.weight || 400, size: t.size * s, lh: t.lh,
    color: t.color, align: t.align || 'left', x: x + t.x * s, y: y + t.y * s, w: t.w * s, group: g,
  });
  els.push(...(t.behind ? [title, ...arts] : [...arts, title]));
  return rot ? spin(els, cx, cy, rot) : els;
};

// =========================================================== board 1: hero
// The panel and its headline are one group and the panel stays under 92% of the board's
// width, so the Every device layouts move panel, covers and headline as one piece (a wider
// panel reads as a band and is stretched apart from its words). The award card is more than
// 2.5% of the board's height below it, so it stays a row of its own.
const g1h = group('ps1_head', 'Panel and headline'), g1a = group('ps1_award', 'Award card');
const H1S = 190, H1LH = 0.96, H1Y = 1216, AW = { y: 1952, h: 626 };
const b1 = board({
  id: 'popsleeve_1', name: 'Dress up your playlists', bg: WHITE,
  elements: [
    rect({ id: 'ps1_panel', name: 'Panel', x: 50, y: 44, w: 1106, h: 1830, radius: 96, fill: GREY, group: g1h }),
    ...cover('road-trip', 'ps1_cover_1', 858, 432, 500, 8, SH(0.2, 30, 60)),
    ...cover('party-people', 'ps1_cover_2', 606, 630, 560, -4, SH(0.24, 34, 70)),
    ...cover('summer-crush', 'ps1_cover_3', 376, 860, 540, -10, SH(0.28, 36, 76)),
    text({ id: 'ps1_title', name: 'Title', content: 'DRESS UP\nYOUR', font: HEAD, weight: 900, size: H1S, lh: H1LH, color: INK, align: 'center', x: 50, y: H1Y, w: 1106, group: g1h }),
    text({
      id: 'ps1_title_2', name: 'Title, last line', content: 'PLAYLISTS!', font: HEAD, weight: 900, size: H1S, lh: H1LH,
      color: '#FF2E86', gradient: { color1: '#FF2E86', color2: '#FF8A1F', angle: 90 }, align: 'center', x: 50, y: H1Y + 2 * H1S * H1LH, w: 1106, group: g1h,
    }),
    rect({ id: 'ps1_award_bg', name: 'Card', x: 50, y: AW.y, w: 1106, h: AW.h, radius: 96, fill: '#EDE4FF', gradient: { color1: '#F5F0FF', color2: '#E3D5FF', angle: 160 }, group: g1a }),
    art({ id: 'ps1_award_trophy', name: 'Trophy (3D picture)', src: obj('trophy'), x: 521, y: AW.y + 102, h: 210, group: g1a }),
    vec({ id: 'ps1_award_laurel_l', name: 'Laurel', lib: 'laurel-bold-left', x: 154, y: AW.y + 258, w: 116, h: 286, fill: '#2A2440', group: g1a }),
    text({ id: 'ps1_award_title', name: 'Award (sample)', content: 'DESIGN AWARD', font: HEAD, weight: 900, size: 100, lh: 1, color: '#2A2440', align: 'center', x: 280, y: AW.y + 332, w: 646, group: g1a }),
    text({ id: 'ps1_award_note', name: 'Award category (sample)', content: 'Finalist · Most fun to use', font: BODY, weight: 600, size: 46, lh: 1, color: MUTED, align: 'center', x: 280, y: AW.y + 460, w: 646, group: g1a }),
    vec({ id: 'ps1_award_laurel_r', name: 'Laurel', lib: 'laurel-bold-right', x: 936, y: AW.y + 258, w: 116, h: 286, fill: '#2A2440', group: g1a }),
  ],
});

// =========================================================== board 2: find your vibe
const g2h = group('ps2_head', 'Headline'), g2p = group('ps2_phone', 'Phone'), g2x = group('ps2_sparkles', 'Sparkles');
// The first gallery cover, lifted: it covers its copy on the screen but stays under the
// section's subtitle (bottom at screen y 208) and above the next section's title (y 422).
const [c2x] = S(97, 299);
const b2 = board({
  id: 'popsleeve_2', name: 'Find your vibe', bg: GREY,
  elements: [
    ...headline('ps2_title', g2h, '1. FIND', 'YOUR VIBE', '#1A8CFF'),
    phone('ps2_phone', 'gallery', '#B3C4E0', g2p),
    ...cover('pool-day', 'ps2_cover', c2x - 34, 1181, 424, 3, SH(0.32, 30, 64)),
    sparkle('ps2_spark_1', 92, 1500, 80, '#1A8CFF', g2x, -8),
    sparkle('ps2_spark_2', 1124, 600, 56, '#FFC21A', g2x, 10),
  ],
});

// =========================================================== board 3: cover art your way
const g3h = group('ps3_head', 'Headline'), g3a = group('ps3_tile_photos', 'Tile: your photos'), g3b = group('ps3_tile_web', 'Tile: web images');
const g3w = group('ps3_wall', 'Cover wall'), g3c = group('ps3_caption', 'Caption');
const tile = (id, x, g, o) => [
  rect({ id: id + '_bg', name: 'Tile', x, y: 478, w: 523, h: 620, radius: 72, fill: o.fill, gradient: o.gradient, shadow: SH(0.06, 14, 40), group: g }),
  art({ id: id + '_icon', name: o.iconName, src: obj(o.icon), x: x + 161.5, y: 568, w: 200, group: g }),
  text({ id: id + '_text', name: 'Tile text', content: o.text, font: BODY, weight: 800, size: 84, lh: 1.08, color: o.color, align: 'center', x, y: 820, w: 523, group: g }),
];
// a 3 x 4 grid of covers, turned 8 degrees about the middle of the dark card
const WALL = { x: 60, y: 1158, w: 1086, h: 1404 }, WC = [WALL.x + WALL.w / 2, WALL.y + WALL.h / 2];
// no two neighbours alike in colour; the bottom row runs under the caption's fade
const WALL_COVERS = [
  ['sunny-side', 'brain-freeze', 'leg-day'],
  ['rewind', 'karaoke', 'beach-days'],
  ['late-nights', 'fresh-cuts', 'heartbreak'],
  ['golden-hour', 'night-drive', 'cloud-nine'],
];
const CS = 270, GAP = 24, TURN = 8;
const wallCovers = WALL_COVERS.flatMap((row, r) => row.map((key, c) => {
  const a = (TURN * Math.PI) / 180;
  const dx = (c - 1) * (CS + GAP), dy = (r - 1.5) * (CS + GAP);
  return cover(key, `ps3_wall_${r + 1}_${c + 1}`, WC[0] + dx * Math.cos(a) - dy * Math.sin(a), WC[1] + dx * Math.sin(a) + dy * Math.cos(a), CS, TURN);
})).flat();
const b3 = board({
  id: 'popsleeve_3', name: 'Cover art your way', bg: GREY,
  elements: [
    ...headline('ps3_title', g3h, 'COVER ART', 'YOUR WAY', { color1: '#6A3DF5', color2: '#FF2E9A', angle: 90 }),
    ...tile('ps3_tile_photos', 60, g3a, { fill: WHITE, icon: 'app-gallery', iconName: 'Photos icon (picture)', text: 'Your own\nphotos', color: INK }),
    ...tile('ps3_tile_web', 623, g3b, { fill: '#4F2BFF', gradient: { color1: '#3D5BFF', color2: '#E52EC8', angle: 160 }, icon: 'app-globe', iconName: 'Web icon (picture)', text: 'Free web\nimages', color: WHITE }),
    rect({ id: 'ps3_wall_bg', name: 'Card', ...WALL, radius: 80, fill: '#141218', group: g3w }),
    ...wallCovers,
    rect({ id: 'ps3_wall_fade', name: 'Fade', x: WALL.x, y: WALL.y + WALL.h - 470, w: WALL.w, h: 470, radius: 80, fill: '#141218', gradient: { color1: 'rgba(20,18,24,0)', color2: '#141218', angle: 180 }, group: g3w }),
    text({ id: 'ps3_caption_1', name: 'Caption', content: 'Or start from', font: BODY, weight: 800, size: 84, lh: 1, color: WHITE, align: 'center', x: WALL.x, y: 2318, w: WALL.w, group: g3c }),
    text({ id: 'ps3_caption_count', name: 'Design count (sample)', content: '200+', font: BODY, weight: 800, size: 84, lh: 1, color: '#FFE14D', x: 322, y: 2418, w: 236, group: g3c }),
    text({ id: 'ps3_caption_2', name: 'Caption, end', content: 'designs', font: BODY, weight: 800, size: 84, lh: 1, color: WHITE, x: 562, y: 2418, w: 340, group: g3c }),
  ],
});

// =========================================================== board 4: make it yours
const g4h = group('ps4_head', 'Headline'), g4p = group('ps4_phone', 'Phone'), g4s = group('ps4_style', 'Style panel'), g4x = group('ps4_sparkles', 'Sparkles');
const PAN = { x: 98, y: 1474, w: 1010 };
const FONT_TILES = [['Anton', 'Aa', 'Bold'], ['Pacifico', 'Aa', 'Script'], ['Bungee', 'AA', 'Retro'], ['Alfa Slab One', 'Aa', 'Slab'], ['Instrument Serif', 'Aa', 'Serif']];
const SWATCHES = ['#E8243F', '#FFFFFF', '#111114', '#FF8A1F', '#2E5BFF', '#3BE37F', '#B57BFF'];
const TW = 170, TH = 196, TG = 22, TY = PAN.y + 92, SWY = TY + TH + 100;
const PAN_H = SWY + 80 + 40 - PAN.y;
const stylePanel = spin([
  rect({ id: 'ps4_style_bg', name: 'Panel', x: PAN.x, y: PAN.y, w: PAN.w, h: PAN_H, radius: 56, fill: '#0C1A13', shadow: SH(0.38, 36, 80), group: g4s }),
  text({ id: 'ps4_style_label', name: 'Label', content: 'TEXT STYLE', font: BODY, weight: 700, size: 34, lh: 1, ls: 1, color: '#8FB7A0', x: PAN.x + 38, y: PAN.y + 30, w: 500, group: g4s }),
  ...FONT_TILES.flatMap(([font, sample, label], i) => {
    const x = PAN.x + 36 + i * (TW + TG), on = i === 0;
    return [
      rect({ id: `ps4_font_${i + 1}_bg`, name: 'Font tile', x, y: TY, w: TW, h: TH, radius: 40, fill: on ? '#1F3A2B' : '#16291F', stroke: '#3BE37F', sw: on ? 6 : 0, group: g4s }),
      text({ id: `ps4_font_${i + 1}_sample`, name: 'Font sample', content: sample, font, size: font === 'Instrument Serif' ? 92 : 76, lh: 1, color: WHITE, align: 'center', x, y: TY + (font === 'Instrument Serif' ? 22 : 30), w: TW, group: g4s }),
      text({ id: `ps4_font_${i + 1}_label`, name: 'Font name', content: label, font: BODY, weight: 700, size: 28, lh: 1, color: on ? '#3BE37F' : '#8FB7A0', align: 'center', x, y: TY + 136, w: TW, group: g4s }),
    ];
  }),
  text({ id: 'ps4_color_label', name: 'Label', content: 'COLOR', font: BODY, weight: 700, size: 34, lh: 1, ls: 1, color: '#8FB7A0', x: PAN.x + 38, y: SWY - 64, w: 500, group: g4s }),
  circle({ id: 'ps4_swatch_ring', name: 'Picked ring', x: PAN.x + 36 - 12, y: SWY - 12, w: 104, h: 104, fill: CLEAR, stroke: '#3BE37F', sw: 6, group: g4s }),
  ...SWATCHES.map((c, i) => circle({ id: `ps4_swatch_${i + 1}`, name: 'Swatch', x: PAN.x + 36 + i * 112, y: SWY, w: 80, h: 80, fill: c, stroke: 'rgba(255,255,255,0.16)', sw: c === '#111114' ? 3 : 0, group: g4s })),
], PAN.x + PAN.w / 2, PAN.y + PAN_H / 2, -2);
const b4 = board({
  id: 'popsleeve_4', name: 'Make it yours', bg: GREY,
  elements: [
    ...headline('ps4_title', g4h, '2. MAKE IT', 'YOURS', '#12B76A'),
    phone('ps4_phone', 'editor', '#A6DDBD', g4p),
    ...stylePanel,
    sparkle('ps4_spark_1', 1110, 1420, 80, '#12B76A', g4x, 12),
    sparkle('ps4_spark_2', 70, 2080, 56, '#FFC21A', g4x),
  ],
});

// =========================================================== board 5: add it to a playlist
const g5h = group('ps5_head', 'Headline'), g5p = group('ps5_phone', 'Phone'), g5x = group('ps5_sparkles', 'Sparkles');
const [c5x, c5y] = S(201, 316); // centre of the big cover on the screen
const b5 = board({
  id: 'popsleeve_5', name: 'Add it to a playlist', bg: GREY,
  elements: [
    ...headline('ps5_title', g5h, '3. ADD IT TO', 'A PLAYLIST', '#F0347A'),
    phone('ps5_phone', 'playlist', '#D8C3EE', g5p),
    ...cover('sugar-rush', 'ps5_cover', c5x, c5y + 54, 940, -4, SH(0.34, 44, 90)),
    sparkle('ps5_spark_1', 104, 1820, 90, '#F0347A', g5x, -10),
    sparkle('ps5_spark_2', 1120, 640, 60, '#FFC21A', g5x),
  ],
});

// =========================================================== board 6: a cover for every mood
const g6h = group('ps6_head', 'Headline'), g6r = group('ps6_review', 'Review card'), g6s = group('ps6_rating', 'Rating');
const RV = { x: 70, y: 1282, w: 1066, h: 580 };
const RT = 1972; // top of the rating's number box
const stars = (id, x, y, s, gap, g) => [0, 1, 2, 3, 4].map((i) => vec({ id: `${id}_${i + 1}`, name: 'Star', lib: 'star-5', x: x + i * (s + gap), y, w: s, h: s, fill: GOLD, group: g }));
const b6 = board({
  id: 'popsleeve_6', name: 'A cover for every mood', bg: GREY,
  elements: [
    ...headline('ps6_title', g6h, 'A COVER FOR', 'EVERY MOOD', { color1: '#6A3DF5', color2: '#FF2E86', angle: 90 }),
    // fanned from the left: each cover lies on the one before it, so every title shows
    ...cover('late-nights', 'ps6_cover_1', 300, 856, 480, -10, SH(0.22, 30, 60)),
    ...cover('disco-nights', 'ps6_cover_2', 603, 806, 520, 0, SH(0.26, 34, 70)),
    ...cover('sunny-side', 'ps6_cover_3', 906, 856, 480, 10, SH(0.28, 34, 70)),
    rect({ id: 'ps6_review_bg', name: 'Card', ...RV, radius: 64, fill: WHITE, shadow: SH(0.1, 24, 60), group: g6r }),
    ...stars('ps6_review_star', RV.x + 70, RV.y + 70, 60, 14, g6r),
    text({ id: 'ps6_review_quote', name: 'Review (sample)', content: 'My playlists finally look\nas good as they sound', font: BODY, weight: 800, size: 62, lh: 1.24, color: INK, x: RV.x + 70, y: RV.y + 164, w: RV.w - 140, group: g6r }),
    circle({ id: 'ps6_review_disc', name: 'Photo backdrop', x: RV.x + 70, y: RV.y + 398, w: 118, h: 118, fill: '#FFD9E8', group: g6r }),
    image({ id: 'ps6_review_photo', name: 'Photo (library)', src: '/elements/images/portraits/portrait-as572592392.png', x: RV.x + 70, y: RV.y + 398, w: 118, h: 118, fit: 'cover', radius: 59, group: g6r }),
    text({ id: 'ps6_review_name', name: 'Name (sample)', content: 'Maya R.', font: BODY, weight: 800, size: 48, lh: 1, color: INK, x: RV.x + 218, y: RV.y + 404, w: 600, group: g6r }),
    text({ id: 'ps6_review_role', name: 'Who (sample)', content: 'Makes playlists for her running club', font: BODY, weight: 600, size: 40, lh: 1, color: MUTED, x: RV.x + 218, y: RV.y + 464, w: 800, group: g6r }),
    vec({ id: 'ps6_rating_laurel_l', name: 'Laurel', lib: 'laurel-bold-left', x: 268, y: RT + 74, w: 132, h: 326, fill: INK, group: g6s }),
    text({ id: 'ps6_rating_value', name: 'Rating (sample)', content: '4.9', font: HEAD, weight: 900, size: 250, lh: 1, color: INK, align: 'center', x: 403, y: RT, w: 400, group: g6s }),
    ...stars('ps6_rating_star', 443, RT + 280, 56, 10, g6s),
    text({ id: 'ps6_rating_note', name: 'Ratings (sample)', content: 'from 18K ratings', font: BODY, weight: 600, size: 44, lh: 1, color: MUTED, align: 'center', x: 303, y: RT + 362, w: 600, group: g6s }),
    vec({ id: 'ps6_rating_laurel_r', name: 'Laurel', lib: 'laurel-bold-right', x: 806, y: RT + 74, w: 132, h: 326, fill: INK, group: g6s }),
  ],
});

writeTemplate('popsleeve-covers', {
  id: 'template_popsleeve_covers',
  name: 'Popsleeve Playlist Covers',
  description: 'App Store & Play Store screenshots for a playlist cover maker, album art, cover art, music, photo editor or design app. Heavy condensed Fira Sans Condensed headlines in black with a blue, green, pink or gradient second line on soft grey, numbered steps and big phones with blue, mint and lilac frames. Six boards: a hero with a stack of photo covers and a design award card, a gallery screen with a cover popping out, tiles for your own photos and web images over a tilted wall of twelve covers, an editor with a floating text style and colour panel, a playlist picker with its cover popping out, and a fan of mood covers with a review and a rating. Every cover on the boards is a group of shapes, pictures and text, so its colours, title and font change in the editor. The 3D objects on the covers (pool ring, watermelon, heart lollipop, disco ball, cassette, headphones, kettlebell, microphone, ice cream and more) are in the Images palette (3D objects), the people are library photos, and the screens in the phones are pictures: swap them for your own. The award, the review, its name, the rating, the ratings count and the design count are samples, marked in the layer names.',
  previewImage: '/data/projects/previews/popsleeve-covers.jpg',
  timestamp: '2026-12-05T00:00:00.000Z',
  projectData: [b1, b2, b3, b4, b5, b6],
});
