// Voxlark AI Voiceover: 6 boards. node voxlark.mjs
import { text, rect, circle, vec, image, art, device, board, group, phoneH, writeTemplate, libItem } from './lib.mjs';

const CORAL = '#FF5A36', DEEP = '#E8452A', INK = '#121212', BLUSH = '#FDE7E1', PEACH = '#FFB59E', CARD_DK = '#1E1E20', MUTED = '#8E8580', GRAY_DK = '#A7A09C';
const W = 1206;
const SOFT = (a = 0.18, y = 30, b = 60) => ({ x: 0, y, blur: b, color: `rgba(18,18,18,${a})` });
const WARM = { x: 0, y: 34, blur: 70, color: 'rgba(110,20,0,0.30)' };
const screen = (n) => `/data/projects/voxlark-screen-${n}.png`;
const flat = (n) => `/elements/images/flat/flat-${n}.png`;
const H1 = (o) => text({ font: 'Inter Tight', weight: 800, ls: -2.2, lh: 1.0, ...o });
const body = (o) => text({ font: 'Inter Tight', weight: 500, lh: 1.25, ...o });

// Two-tone waveform from the library's waveformBarsSub geometry (44 bars, 200 x 50 box).
const level = (i, bars) => {
  const t = i / (bars - 1);
  const env = 0.3 + 0.7 * Math.pow(Math.sin(Math.PI * t), 0.6);
  const wob = Math.abs(0.55 * Math.sin(i * 1.93 + 0.4) + 0.3 * Math.sin(i * 0.71 + 1.9) + 0.15 * Math.sin(i * 3.7));
  return Math.max(0.12, env * (0.3 + 0.7 * wob));
};
const r2 = (n) => Math.round(n * 100) / 100;
const barsPath = (bars, from, to) => {
  const step = 200 / bars, w = step * 0.56;
  let d = '';
  for (let i = from; i < to; i++) {
    const h = Math.max(w, 46 * level(i, bars));
    const x = i * step + (step - w) / 2, y = 25 - h / 2, r = w / 2;
    d += `M${r2(x + r)} ${r2(y)} H${r2(x + w - r)} A${r2(r)} ${r2(r)} 0 0 1 ${r2(x + w)} ${r2(y + r)} V${r2(y + h - r)} A${r2(r)} ${r2(r)} 0 0 1 ${r2(x + w - r)} ${r2(y + h)} H${r2(x + r)} A${r2(r)} ${r2(r)} 0 0 1 ${r2(x)} ${r2(y + h - r)} V${r2(y + r)} A${r2(r)} ${r2(r)} 0 0 1 ${r2(x + r)} ${r2(y)} Z `;
  }
  return d.trim();
};
// played + rest layers sharing one box, so the split never drifts
const waveform = (id, x, y, w, h, played, on, off, g, rot = 0, bars = 44) => {
  const k = Math.round(bars * played);
  const out = [vec({ id: id + '_on', name: 'Waveform, played', x, y, w, h, path: barsPath(bars, 0, k), viewBox: '0 0 200 50', fill: on, rot, group: g })];
  if (k < bars) out.push(vec({ id: id + '_off', name: 'Waveform, rest', x, y, w, h, path: barsPath(bars, k, bars), viewBox: '0 0 200 50', fill: off, rot, group: g }));
  return out;
};
const icon = (id, name, lib, x, y, s, fill, g, o = {}) => vec({ id, name, lib, x, y, w: s, h: s, fill, stroke: o.stroke || fill, sw: o.sw || 0, group: g, rot: o.rot || 0, ...(o.strokeOnly ? { strokeOnly: true } : {}) });
const playBtn = (id, x, y, s, bg, fg, g, rot = 0, pause = false) => [
  circle({ id: id + '_bg', name: 'Play button', x, y, w: s, h: s, fill: bg, group: g, rot }),
  icon(id + '_icon', pause ? 'Pause icon' : 'Play icon', pause ? 'icon-pause' : 'icon-play', x + s * 0.3 + (pause ? -s * 0.02 : s * 0.03), y + s * 0.3, s * 0.4, fg, g, { rot }),
];
const tagPill = (id, x, y, label, bg, fg, g, rot = 0) => {
  const w = 40 + label.length * 21;
  return [
    rect({ id: id + '_bg', name: 'Tag', x, y, w, h: 62, radius: 31, fill: bg, group: g, rot }),
    text({ id: id + '_text', name: 'Tag text (sample)', content: label, x, y: y + 2, w, h: 58, size: 34, font: 'Inter Tight', weight: 600, color: fg, align: 'center', group: g, rot }),
  ];
};

// =========================================================== board 1: coral hero
const g1b = group('vx1_bg', 'Background'), g1h = group('vx1_head', 'Headline'), g1p = group('vx1_phone', 'Phone'), g1s = group('vx1_script', 'Script card'), g1v = group('vx1_voice', 'Voice card');
const b1 = board({
  id: 'voxlark_1', name: 'Text in. Voice out.', bg: CORAL,
  elements: [
    circle({ id: 'vx1_glow_1', name: 'Glow', x: 520, y: 520, w: 1100, h: 1100, fill: '#FF7452', group: g1b }),
    circle({ id: 'vx1_glow_2', name: 'Glow', x: -420, y: 1900, w: 1000, h: 1000, fill: '#FF7452', group: g1b }),
    H1({ id: 'vx1_title', name: 'Title', content: 'Text in.\nVoice out.', x: 76, y: 150, w: 1080, size: 200, color: '#FFFFFF', group: g1h }),
    body({ id: 'vx1_sub', name: 'Subtitle', content: 'Paste any script and hear it\nread by a voice that sounds real.', x: 82, y: 610, w: 1060, size: 54, color: 'rgba(255,255,255,0.88)', group: g1h }),
    device({ id: 'vx1_phone', name: 'Phone', x: 360, y: 880, w: 840, h: phoneH(840), src: screen('editor'), frameColor: INK, shadow: WARM, group: g1p }),
    rect({ id: 'vx1_script_bg', name: 'Card', x: 46, y: 1040, w: 640, h: 330, radius: 52, fill: '#FFFFFF', rot: -4, shadow: WARM, group: g1s }),
    text({ id: 'vx1_script_label', name: 'Label', content: 'Your script', x: 96, y: 1080, w: 540, size: 40, font: 'Inter Tight', weight: 700, color: CORAL, rot: -4, group: g1s }),
    text({ id: 'vx1_script_text', name: 'Script (sample)', content: 'Welcome back to\nMorning Notes, the\nshow about small wins.', x: 96, y: 1140, w: 560, size: 50, font: 'Inter Tight', weight: 600, color: INK, lh: 1.2, rot: -4, group: g1s }),
    vec({ id: 'vx1_arrow', name: 'Arrow', lib: 'arrow-curl', x: 70, y: 1390, w: 230, h: 230, fill: '#FFFFFF', stroke: '#FFFFFF', sw: 10, rot: 160, group: g1s }),
    icon('vx1_spark_1', 'Sparkle', 'star-sparkle4', 250, 1430, 84, '#FFFFFF', g1s),
    icon('vx1_spark_2', 'Sparkle', 'star-sparkle4', 330, 1530, 50, '#FFFFFF', g1s),
    rect({ id: 'vx1_voice_bg', name: 'Card', x: 40, y: 1640, w: 760, h: 200, radius: 100, fill: INK, rot: 3, shadow: WARM, group: g1v }),
    ...playBtn('vx1_voice_play', 70, 1672, 136, CORAL, '#FFFFFF', g1v, 3, true),
    ...waveform('vx1_voice_wave', 236, 1702, 420, 100, 0.45, CORAL, '#4A4A4C', g1v, 3),
    text({ id: 'vx1_voice_time', name: 'Time (sample)', content: '0:28', x: 664, y: 1712, w: 110, size: 40, font: 'Inter Tight', weight: 700, color: '#FFFFFF', rot: 3, group: g1v }),
  ],
});

// =========================================================== board 2: voices (black)
const g2b = group('vx2_bg', 'Background'), g2h = group('vx2_head', 'Headline'), g2p = group('vx2_phone', 'Phone'), g2c = group('vx2_card', 'Voice card');
const cy = 1150;
const b2 = board({
  id: 'voxlark_2', name: 'Pick a voice that fits', bg: INK,
  elements: [
    circle({ id: 'vx2_glow', name: 'Glow', x: 260, y: 980, w: 1200, h: 1200, fill: '#5A2416', blur: 180, opacity: 0.8, group: g2b }),
    H1({ id: 'vx2_title', name: 'Title', content: 'Pick a voice\nthat fits', x: 76, y: 150, w: 1080, size: 186, color: '#FFFFFF', group: g2h }),
    body({ id: 'vx2_sub', name: 'Subtitle (sample)', content: '240 natural voices for\nevery kind of story.', x: 82, y: 580, w: 1000, size: 54, color: GRAY_DK, group: g2h }),
    device({ id: 'vx2_phone', name: 'Phone', x: 203, y: 830, w: 800, h: phoneH(800), src: screen('voices'), frameColor: '#2C2C2E', shadow: SOFT(0.5, 30, 80), group: g2p }),
    rect({ id: 'vx2_card_bg', name: 'Card', x: 30, y: cy, w: 1146, h: 250, radius: 64, fill: '#262628', stroke: CORAL, sw: 7, rot: -3, shadow: SOFT(0.55, 34, 70), group: g2c }),
    ...playBtn('vx2_card_play', 72, cy + 58, 136, CORAL, '#FFFFFF', g2c, -3, true),
    circle({ id: 'vx2_card_orb', name: 'Voice orb', x: 236, y: cy + 66, w: 118, h: 118, fill: CORAL, gradient: { color1: '#FFD3C2', color2: '#E8452A', angle: 135 }, rot: -3, group: g2c }),
    text({ id: 'vx2_card_name', name: 'Voice name (sample)', content: 'Mara', x: 384, y: cy + 40, w: 400, size: 76, font: 'Inter Tight', weight: 800, color: '#FFFFFF', lh: 1.0, rot: -3, group: g2c }),
    ...(() => {
      // lay the tags out from their own widths, following the card's -3 degree slope
      let x = 388;
      return ['Warm', 'Female', 'English'].flatMap((label, i) => {
        const w = 40 + label.length * 21;
        const pill = tagPill(`vx2_tag_${i + 1}`, x, cy + 152 - Math.tan((3 * Math.PI) / 180) * (x - 388), label, '#3A3A3C', '#E5E5EA', g2c, -3);
        x += w + 16;
        return pill;
      });
    })(),
    icon('vx2_card_heart', 'Heart', 'icon-heart', 1030, cy + 70, 96, CORAL, g2c, { rot: -3 }),
  ],
});

// =========================================================== board 3: blush, listen (illustration + player)
const g3b = group('vx3_bg', 'Background'), g3h = group('vx3_head', 'Headline'), g3a = group('vx3_art', 'Illustration'), g3p = group('vx3_player', 'Player card'), g3s = group('vx3_bubble', 'Speech bubble');
const py = 1860;
const b3 = board({
  id: 'voxlark_3', name: 'Hear it before you share it', bg: BLUSH,
  elements: [
    H1({ id: 'vx3_title', name: 'Title', content: 'Hear it before\nyou share it', x: 76, y: 150, w: 1080, size: 172, color: INK, group: g3h }),
    body({ id: 'vx3_sub', name: 'Subtitle', content: 'Play your script, fix a word,\nplay it again.', x: 82, y: 560, w: 1000, size: 54, color: MUTED, group: g3h }),
    vec({ id: 'vx3_hill', name: 'Hill', x: -60, y: 1180, w: 1330, h: 1500, path: 'M0 260 C 180 120, 360 40, 560 90 C 760 140, 900 40, 1100 20 C 1220 10, 1300 60, 1330 100 L1330 1500 L0 1500 Z', viewBox: '0 0 1330 1500', fill: '#FFC7B6', group: g3b }),
    vec({ id: 'vx3_hill_2', name: 'Hill', x: -60, y: 1420, w: 1330, h: 1260, path: 'M0 200 C 220 80, 420 150, 640 110 C 860 70, 1020 0, 1330 60 L1330 1260 L0 1260 Z', viewBox: '0 0 1330 1260', fill: '#FF9E85', group: g3b }),
    art({ id: 'vx3_person', name: 'Person with headphones', src: flat('listener-laptop'), x: 60, y: 820, w: 980, group: g3a }),
    vec({ id: 'vx3_bubble_bg', name: 'Bubble', x: 760, y: 760, w: 390, h: 300, path: 'M40 0 H350 Q390 0 390 40 V200 Q390 240 350 240 H150 L90 300 L100 240 H40 Q0 240 0 200 V40 Q0 0 40 0 Z', viewBox: '0 0 390 300', fill: '#FFFFFF', shadow: SOFT(0.14, 20, 40), group: g3s }),
    ...waveform('vx3_bubble_wave', 800, 820, 310, 120, 1, CORAL, CORAL, g3s, 0, 18),
    rect({ id: 'vx3_card', name: 'Card', x: 56, y: py, w: 1094, h: 640, radius: 64, fill: '#FFFFFF', shadow: SOFT(0.16, 34, 80), group: g3p }),
    text({ id: 'vx3_card_title', name: 'Title (sample)', content: 'My script', x: 116, y: py + 52, w: 600, size: 58, font: 'Inter Tight', weight: 800, color: INK, group: g3p }),
    text({ id: 'vx3_card_time', name: 'Time (sample)', content: '0:12 / 0:28', x: 690, y: py + 58, w: 400, size: 44, font: 'Inter Tight', weight: 600, color: MUTED, align: 'right', group: g3p }),
    ...waveform('vx3_card_wave', 116, py + 160, 974, 140, 0.42, CORAL, '#E4DCD8', g3p, 0, 56),
    rect({ id: 'vx3_card_head', name: 'Playhead', x: 520, y: py + 140, w: 8, h: 180, radius: 4, fill: INK, group: g3p }),
    icon('vx3_card_back', 'Back 15 seconds', 'icon-replay-15', 286, py + 376, 130, INK, g3p, { strokeOnly: true, sw: 9, stroke: INK }),
    circle({ id: 'vx3_card_play_bg', name: 'Play button', x: 524, y: py + 354, w: 170, h: 170, fill: INK, group: g3p }),
    icon('vx3_card_play', 'Play icon', 'icon-play', 580, py + 404, 70, '#FFFFFF', g3p),
    icon('vx3_card_fwd', 'Forward 15 seconds', 'icon-forward-15', 800, py + 376, 130, INK, g3p, { strokeOnly: true, sw: 9, stroke: INK }),
    icon('vx3_card_vol', 'Volume icon', 'icon-volume', 116, py + 552, 58, INK, g3p),
    rect({ id: 'vx3_card_track', name: 'Volume track', x: 200, y: py + 574, w: 760, h: 16, radius: 8, fill: '#ECE5E2', group: g3p }),
    rect({ id: 'vx3_card_fill', name: 'Volume level', x: 200, y: py + 574, w: 608, h: 16, radius: 8, fill: CORAL, group: g3p }),
    circle({ id: 'vx3_card_knob', name: 'Volume knob', x: 784, y: py + 558, w: 48, h: 48, fill: '#FFFFFF', shadow: SOFT(0.25, 4, 10), group: g3p }),
    text({ id: 'vx3_card_vol_text', name: 'Volume (sample)', content: '80%', x: 980, y: py + 548, w: 120, size: 42, font: 'Inter Tight', weight: 700, color: INK, align: 'right', group: g3p }),
  ],
});

// =========================================================== board 4: languages (coral)
const g4b = group('vx4_bg', 'Background'), g4h = group('vx4_head', 'Headline'), g4p = group('vx4_phone', 'Phone');
const hello = (id, x, y, word, code, rot) => {
  const g = group(id, 'Greeting');
  const w = 150 + word.length * 46;
  return [
    rect({ id: id + '_bg', name: 'Bubble', x, y, w, h: 130, radius: 65, fill: '#FFFFFF', rot, shadow: WARM, group: g }),
    circle({ id: id + '_dot', name: 'Language badge', x: x + 22, y: y + 22, w: 86, h: 86, fill: '#FFE3DA', rot, group: g }),
    text({ id: id + '_code', name: 'Language code (sample)', content: code, x: x + 22, y: y + 38, w: 86, h: 56, size: 32, font: 'Inter Tight', weight: 800, color: DEEP, align: 'center', rot, group: g }),
    text({ id: id + '_word', name: 'Greeting (sample)', content: word, x: x + 124, y: y + 24, w: w - 140, h: 84, size: 58, font: 'Inter Tight', weight: 800, color: INK, rot, group: g }),
  ];
};
const b4 = board({
  id: 'voxlark_4', name: 'Speak their language', bg: CORAL,
  elements: [
    circle({ id: 'vx4_glow', name: 'Glow', x: -300, y: 900, w: 1800, h: 1800, fill: '#FF7452', group: g4b }),
    H1({ id: 'vx4_title', name: 'Title', content: 'Speak their\nlanguage', x: 76, y: 150, w: 1100, size: 186, color: '#FFFFFF', group: g4h }),
    body({ id: 'vx4_sub', name: 'Subtitle (sample)', content: 'Translate and read it aloud\nin 32 languages.', x: 82, y: 560, w: 1000, size: 54, color: 'rgba(255,255,255,0.88)', group: g4h }),
    device({ id: 'vx4_phone', name: 'Phone', x: 223, y: 860, w: 760, h: phoneH(760), src: screen('languages'), frameColor: INK, shadow: WARM, group: g4p }),
    ...hello('vx4_hi_1', 40, 980, 'Hola', 'ES', -6),
    ...hello('vx4_hi_2', 690, 1140, 'Bonjour', 'FR', 5),
    ...hello('vx4_hi_3', 20, 1520, 'Ciao', 'IT', 4),
    ...hello('vx4_hi_4', 720, 1720, 'Hallo', 'DE', -5),
    ...hello('vx4_hi_5', 60, 2100, 'Olá', 'PT', -3),
    ...hello('vx4_hi_6', 640, 2330, 'Merhaba', 'TR', 4),
  ],
});

// =========================================================== board 5: tune (black)
const g5h = group('vx5_head', 'Headline'), g5p = group('vx5_phone', 'Phone'), g5s = group('vx5_slider', 'Speed card'), g5e = group('vx5_chip', 'Emphasis chip');
const sy = 1960;
const b5 = board({
  id: 'voxlark_5', name: 'Tune every word', bg: INK,
  elements: [
    H1({ id: 'vx5_title', name: 'Title', content: 'Tune every\nword', x: 76, y: 150, w: 1080, size: 186, color: '#FFFFFF', group: g5h }),
    body({ id: 'vx5_sub', name: 'Subtitle', content: 'Add emphasis, pauses and pace\nexactly where you want them.', x: 82, y: 580, w: 1060, size: 54, color: GRAY_DK, group: g5h }),
    device({ id: 'vx5_phone', name: 'Phone', x: 203, y: 840, w: 800, h: phoneH(800), src: screen('tune'), frameColor: '#2C2C2E', shadow: SOFT(0.5, 30, 80), group: g5p }),
    rect({ id: 'vx5_chip_bg', name: 'Chip', x: 40, y: 1080, w: 470, h: 140, radius: 70, fill: '#FFFFFF', rot: -6, shadow: SOFT(0.5, 24, 50), group: g5e }),
    icon('vx5_chip_icon', 'Sparkle', 'star-sparkle4', 84, 1118, 66, CORAL, g5e, { rot: -6 }),
    text({ id: 'vx5_chip_text', name: 'Chip text', content: 'Emphasis', x: 168, y: 1102, w: 320, h: 100, size: 60, font: 'Inter Tight', weight: 800, color: INK, rot: -6, group: g5e }),
    rect({ id: 'vx5_card', name: 'Card', x: 386, y: sy, w: 780, h: 300, radius: 60, fill: '#FFFFFF', rot: 4, shadow: SOFT(0.5, 30, 70), group: g5s }),
    text({ id: 'vx5_card_label', name: 'Label', content: 'Speed', x: 446, y: sy + 44, w: 400, size: 54, font: 'Inter Tight', weight: 700, color: INK, rot: 4, group: g5s }),
    text({ id: 'vx5_card_value', name: 'Value (sample)', content: '1.1x', x: 870, y: sy + 66, w: 240, size: 54, font: 'Inter Tight', weight: 800, color: CORAL, align: 'right', rot: 4, group: g5s }),
    rect({ id: 'vx5_card_track', name: 'Track', x: 446, y: sy + 180, w: 660, h: 22, radius: 11, fill: '#ECE5E2', rot: 4, group: g5s }),
    rect({ id: 'vx5_card_fill', name: 'Level', x: 446, y: sy + 180, w: 400, h: 22, radius: 11, fill: CORAL, rot: 4, group: g5s }),
    circle({ id: 'vx5_card_knob', name: 'Knob', x: 812, y: sy + 150, w: 80, h: 80, fill: '#FFFFFF', stroke: '#ECE5E2', sw: 3, rot: 4, shadow: SOFT(0.3, 6, 14), group: g5s }),
  ],
});

// =========================================================== board 6: export (blush)
const g6h = group('vx6_head', 'Headline'), g6p = group('vx6_phone', 'Phone'), g6a = group('vx6_art', 'Illustration'), g6f = group('vx6_files', 'File chips');
const fileChip = (id, x, y, ext, label, fill, rot) => {
  const g = group(id, 'File');
  return [
    rect({ id: id + '_bg', name: 'Card', x, y, w: 380, h: 150, radius: 44, fill: '#FFFFFF', rot, shadow: SOFT(0.14, 20, 44), group: g }),
    rect({ id: id + '_icon', name: 'File badge', x: x + 22, y: y + 22, w: 106, h: 106, radius: 30, fill, rot, group: g }),
    text({ id: id + '_ext', name: 'Extension (sample)', content: ext, x: x + 22, y: y + 46, w: 106, h: 58, size: 36, font: 'Inter Tight', weight: 800, color: '#FFFFFF', align: 'center', rot, group: g }),
    text({ id: id + '_label', name: 'Label (sample)', content: label, x: x + 148, y: y + 38, w: 220, h: 76, size: 46, font: 'Inter Tight', weight: 700, color: INK, rot, group: g }),
  ];
};
const b6 = board({
  id: 'voxlark_6', name: 'Export in one tap', bg: BLUSH,
  elements: [
    H1({ id: 'vx6_title', name: 'Title', content: 'Export in\none tap', x: 76, y: 150, w: 1080, size: 186, color: INK, group: g6h }),
    body({ id: 'vx6_sub', name: 'Subtitle', content: 'Audio for your podcast, video\nwith captions for your feed.', x: 82, y: 580, w: 1060, size: 54, color: MUTED, group: g6h }),
    device({ id: 'vx6_phone', name: 'Phone', x: 430, y: 840, w: 740, h: phoneH(740), src: screen('export'), frameColor: INK, rot: 4, shadow: SOFT(0.2, 34, 80), group: g6p }),
    ...fileChip('vx6_file_1', 40, 1000, 'MP3', 'Podcast', CORAL, -4),
    ...fileChip('vx6_file_2', 70, 1220, 'WAV', 'Studio', INK, 3),
    ...fileChip('vx6_file_3', 30, 1440, 'MP4', 'Reels', '#8A5CF6', -3),
    art({ id: 'vx6_person', name: 'Person with a mic', src: flat('narrator-mic'), x: -40, y: 1740, h: 900, group: g6a }),
  ],
});

writeTemplate('voxlark-voices', {
  id: 'template_voxlark_voices',
  name: 'Voxlark AI Voiceover',
  description: 'App Store & Play Store screenshots for a text to speech, AI voice, voiceover or podcast app. Big Inter Tight headlines on coral, black and blush, with pop-out voice cards, two-tone waveforms, a player card and flat illustrated people. Six boards: a hero, a voice picker, a listening illustration with a player, languages, fine-tuning and export. Every card, waveform and button is an editable shape. The people are in the Images palette (Flat people). The script, voice name and tags, times, volume, speed, greetings and file types are samples, as are the voice and language counts, all marked in the layer names. The people and the screens in the phones are pictures: swap them for your own.',
  previewImage: '/data/projects/previews/voxlark-voices.jpg',
  timestamp: '2026-12-02T00:00:00.000Z',
  projectData: [b1, b2, b3, b4, b5, b6],
});
