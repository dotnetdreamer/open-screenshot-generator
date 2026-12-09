// Medlark Med School Study: 6 boards. node medlark.mjs
// Two hand-held phones on a blue sky, a question bank card with a 3D stethoscope, an offline
// library, a flashcard popping out of its phone and an exam-ready card. The cards, chips and
// highlights are shapes and text; the 3D props are in the Images palette (3D objects).
import { text, rect, circle, vec, image, art, device, board, group, phoneH, spin, writeTemplate } from './lib.mjs';

const INK = '#0D1A3A', WHITE = '#FFFFFF', BLUE = '#2F6BFF', SKY = '#EEF4FF', MUTED = '#6A789A', LINE = '#E4EBF8', MARK = '#C2D8FF';
const HEAD = 'Unbounded', BODY = 'Plus Jakarta Sans';
// An outline-only ring: fillOpacity 0 counts as "unset" in the shape renderer, so the fill itself is clear.
const CLEAR = 'rgba(255,255,255,0)';
const SH = (a = 0.2, y = 30, b = 60) => ({ x: 0, y, blur: b, color: `rgba(13,26,58,${a})` });
const screen = (n) => `/data/projects/medlark-screen-${n}.jpg`;
const obj = (n) => `/elements/images/objects/object-${n}.png`;
const FRAME = '#16203A';
const SKY_BG = (top, bottom) => ({ color1: top, color2: bottom, angle: 180 });
const PALE_BG = { color1: '#FFFFFF', color2: '#DCE8FF', angle: 180 };
const WHITE_TEXT = { color1: '#FFFFFF', color2: '#D6E7FF', angle: 180 };

const title = (id, g, content, o) => text({
  id, name: o.name || 'Title', content, font: HEAD, weight: o.weight ?? 700, size: o.size, lh: o.lh ?? 1.04,
  color: o.color ?? WHITE, gradient: o.gradient, align: o.align ?? 'center', x: o.x ?? 53, y: o.y, w: o.w ?? 1100, group: g,
});

// A hand photo with a real phone laid over the phone in it, one group, turned rot degrees
// about the phone's centre (cx, cy); w is the phone's width. Per photo: the photographed
// phone's centre and the frame's width, as shares of the photo's width (measured on the photos).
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

// A three-line headline set left, in navy, and a highlight behind one of its lines.
const LH = 1.04, HS = 132;
const navyTitle = (id, g, content, y) => text({ id, name: 'Title', content, font: HEAD, weight: 800, size: HS, lh: LH, color: INK, x: 70, y, w: 1080, group: g });
const mark = (id, g, y, line, width) => {
  const box = Math.ceil(3 * HS * LH + 0.32 * HS), lineBox = HS * LH;
  const top = y + (box - 3 * lineBox) / 2 + line * lineBox;
  return rect({ id, name: 'Highlight', x: 70 - 20, y: top + lineBox * 0.04, w: width + 40, h: lineBox * 0.9, radius: 24, fill: MARK, group: g });
};

const chip = (id, g, x, y, w, label, o = {}) => [
  rect({ id: id + '_bg', name: 'Chip', x, y, w, h: o.h ?? 84, radius: (o.h ?? 84) / 2, fill: o.fill ?? SKY, stroke: o.stroke, sw: o.sw, group: g }),
  text({ id: id + '_text', name: o.name ?? 'Chip text', content: label, font: BODY, weight: o.weight ?? 700, size: o.size ?? 36, lh: 1, color: o.color ?? BLUE, align: o.align ?? 'center', x: o.tx ?? x, y: y + ((o.h ?? 84) - 1.32 * (o.size ?? 36)) / 2, w: o.tw ?? w, group: g }),
];

// =========================================================== board 1: hero
const g1h = group('ml1_head', 'Headline'), g1p = group('ml1_phone', 'Hand and phone'), g1s = group('ml1_sky', 'Clouds');
const P1 = { w: 840, top: 700 };
const b1 = board({
  id: 'medlark_1', name: 'Medicine made memorable', bg: '#5E98FF', gradient: SKY_BG('#93C5FF', '#2F6BFF'),
  elements: [
    art({ id: 'ml1_cloud_1', name: 'Cloud (3D picture)', src: obj('cloud'), x: -190, y: 1250, w: 660, opacity: 0.95, group: g1s }),
    art({ id: 'ml1_cloud_2', name: 'Cloud (3D picture)', src: obj('cloud-puff'), x: 840, y: 880, w: 560, opacity: 0.9, group: g1s }),
    title('ml1_title', g1h, 'Medicine\nmade\nmemorable', { size: 140, y: 96, gradient: WHITE_TEXT }),
    ...heldPhone('ml1', 'light', 603, P1.top + phoneH(P1.w) / 2, P1.w, 5, screen('home'), g1p),
    art({ id: 'ml1_shield', name: 'Shield (3D picture)', src: obj('medical-shield'), x: 30, y: 2140, h: 440, rot: -8 }),
  ],
});

// =========================================================== board 2: every subject
const g2h = group('ml2_head', 'Headline'), g2p = group('ml2_phone', 'Hand and phone'), g2s = group('ml2_sky', 'Clouds');
const P2 = { w: 800, top: 700 };
const b2 = board({
  id: 'medlark_2', name: 'Every subject in one place', bg: '#4F86FF', gradient: SKY_BG('#86BCFF', '#2A5CF0'),
  elements: [
    art({ id: 'ml2_cloud_1', name: 'Cloud (3D picture)', src: obj('cloud-puff'), x: -230, y: 960, w: 600, opacity: 0.9, group: g2s }),
    art({ id: 'ml2_cloud_2', name: 'Cloud (3D picture)', src: obj('cloud'), x: 860, y: 1500, w: 620, opacity: 0.9, group: g2s }),
    title('ml2_title', g2h, 'Every\nsubject in\none place', { size: 150, y: 92, gradient: WHITE_TEXT }),
    ...heldPhone('ml2', 'deep', 603, P2.top + phoneH(P2.w) / 2, P2.w, -5, screen('subjects'), g2p),
    art({ id: 'ml2_plus', name: 'Plus sign (3D picture)', src: obj('plus-blue'), x: 50, y: 2040, h: 420 }),
  ],
});

// =========================================================== board 3: question bank
// The heart crosses the edge into board 4 (spanArtboards), where it sits under the topic chips.
const g3c = group('ml3_card', 'Question bank card'), g3h = group('ml3_head', 'Headline');
const C3 = { x: 70, y: 120, w: 1066, h: 600 };
const T3 = 1850;
const b3 = board({
  id: 'medlark_3', name: 'Turn weak spots into strengths', bg: '#EEF4FF', gradient: PALE_BG,
  elements: [
    art({ id: 'ml3_cloud', name: 'Cloud (3D picture)', src: obj('cloud'), x: -30, y: 1040, w: 760, opacity: 0.85 }),
    rect({ id: 'ml3_card_bg', name: 'Card', ...C3, radius: 64, fill: WHITE, shadow: SH(0.1, 26, 70), group: g3c }),
    rect({ id: 'ml3_card_icon', name: 'Icon tile', x: 130, y: 178, w: 116, h: 116, radius: 36, fill: BLUE, group: g3c }),
    text({ id: 'ml3_card_icon_q', name: 'Icon', content: '?', font: BODY, weight: 800, size: 80, lh: 1, color: WHITE, align: 'center', x: 130, y: 182, w: 116, group: g3c }),
    text({ id: 'ml3_card_label', name: 'Card title', content: 'Question bank', font: BODY, weight: 800, size: 54, lh: 1, color: INK, x: 276, y: 206, w: 760, group: g3c }),
    text({ id: 'ml3_card_text', name: 'Card text', content: 'Build a quiz from your weak\ntopics and see why every\nanswer is right', font: BODY, weight: 600, size: 46, lh: 1.32, color: MUTED, x: 130, y: 334, w: 940, group: g3c }),
    ...chip('ml3_chip_1', g3c, 130, 578, 300, 'Timed mode'),
    ...chip('ml3_chip_2', g3c, 450, 578, 304, 'Weak topics'),
    circle({ id: 'ml3_card_go', name: 'Button', x: 978, y: 558, w: 124, h: 124, fill: INK, group: g3c }),
    vec({ id: 'ml3_card_go_arrow', name: 'Arrow', path: 'M30 70 L70 30 M40 30 H70 V60', strokeOnly: true, sw: 11, fill: WHITE, x: 1004, y: 584, w: 72, h: 72, group: g3c }),
    art({ id: 'ml3_stethoscope', name: 'Stethoscope (3D picture)', src: obj('stethoscope'), x: 474, y: 650, h: 1100, rot: 4 }),
    mark('ml3_mark', g3h, T3, 2, 856),
    navyTitle('ml3_title', g3h, 'Turn weak\nspots into\nstrengths', T3),
    art({ id: 'ml3_heart', name: 'Heart (3D picture)', src: obj('heart-pink'), x: 1046, y: 2330, w: 320, rot: -12, span: true }),
  ],
});

// =========================================================== board 4: saved for offline
const g4p = group('ml4_phone', 'Phone'), g4h = group('ml4_head', 'Headline'), g4t = group('ml4_chips', 'Topic chips');
const P4 = { x: 223, y: 84, w: 760 };
const T4 = 1846, CY = 2352;
const b4 = board({
  id: 'medlark_4', name: 'Your study kit works offline', bg: '#EEF4FF', gradient: PALE_BG,
  elements: [
    circle({ id: 'ml4_glow', name: 'Glow', x: 153, y: 520, w: 900, h: 900, fill: '#B9D2FF', blur: 140, opacity: 0.7 }),
    device({ id: 'ml4_phone', name: 'Phone', x: P4.x, y: P4.y, w: P4.w, h: phoneH(P4.w), src: screen('saved'), frameColor: FRAME, shadow: SH(0.2, 40, 90), group: g4p }),
    art({ id: 'ml4_cloud', name: 'Cloud outline (3D picture)', src: obj('cloud-outline'), x: 290, y: 1404, w: 630, rot: -5 }),
    mark('ml4_mark', g4h, T4, 2, 541),
    navyTitle('ml4_title', g4h, 'Your study\nkit works\noffline', T4),
    // The whole row stays on the board: its words measure 164, 141 and 255 px in the
    // editor's font, with 44 px either side of each, so it ends 118 px from the right edge.
    // It starts at 136 so the heart only touches the first chip's end.
    rect({ id: 'ml4_chip_1_bg', name: 'Chip', x: 136, y: CY, w: 342, h: 130, radius: 65, fill: WHITE, stroke: INK, sw: 5, group: g4t }),
    circle({ id: 'ml4_chip_1_dot', name: 'Play button', x: 156, y: CY + 19, w: 92, h: 92, fill: INK, group: g4t }),
    vec({ id: 'ml4_chip_1_play', name: 'Play', path: 'M34 22 L80 50 L34 78 Z', fill: WHITE, x: 180, y: CY + 43, w: 44, h: 44, group: g4t }),
    text({ id: 'ml4_chip_1_text', name: 'Chip text', content: 'Videos', font: BODY, weight: 800, size: 48, lh: 1, color: INK, x: 270, y: CY + 33, w: 200, group: g4t }),
    ...chip('ml4_chip_2', g4t, 496, CY, 230, 'Notes', { h: 130, fill: WHITE, stroke: INK, sw: 5, color: INK, size: 48, weight: 800 }),
    ...chip('ml4_chip_3', g4t, 744, CY, 344, 'Flashcards', { h: 130, fill: WHITE, stroke: INK, sw: 5, color: INK, size: 48, weight: 800 }),
  ],
});

// =========================================================== board 5: flashcards
// The flashcard pops out of the phone over the card on its screen, so it is in the phone's group.
const g5h = group('ml5_head', 'Headline'), g5p = group('ml5_phone', 'Phone and flashcard');
const P5 = { x: 183, y: 560, w: 840 };
const FC = { x: 223, y: 852, w: 760, h: 960 };
const fcLabel = (id, content, y) => text({ id, name: 'Label', content, font: BODY, weight: 800, size: 26, lh: 1, ls: 0.8, color: MUTED, x: FC.x + 56, y: FC.y + y, w: 400, group: g5p });
const flashcard = spin([
  rect({ id: 'ml5_card_bg', name: 'Flashcard', ...FC, radius: 64, fill: WHITE, shadow: SH(0.28, 36, 80), group: g5p }),
  fcLabel('ml5_card_q_label', 'QUESTION', 62),
  text({ id: 'ml5_card_q', name: 'Question (sample)', content: 'Which part of the nephron\ndoes not let water through?', font: BODY, weight: 800, size: 48, lh: 1.25, color: INK, x: FC.x + 56, y: FC.y + 104, w: 680, group: g5p }),
  rect({ id: 'ml5_card_rule', name: 'Divider', x: FC.x + 56, y: FC.y + 296, w: FC.w - 112, h: 4, radius: 2, fill: LINE, group: g5p }),
  fcLabel('ml5_card_a_label', 'ANSWER', 346),
  text({ id: 'ml5_card_a', name: 'Answer (sample)', content: 'The thick ascending limb\nof the loop of Henle', font: BODY, weight: 800, size: 46, lh: 1.26, color: BLUE, x: FC.x + 56, y: FC.y + 388, w: 680, group: g5p }),
  text({ id: 'ml5_card_note', name: 'Note (sample)', content: 'It pumps salt out but keeps water\nin, so the fluid leaving it is dilute', font: BODY, weight: 600, size: 33, lh: 1.45, color: MUTED, x: FC.x + 56, y: FC.y + 560, w: 680, group: g5p }),
  ...chip('ml5_card_tag_1', g5p, FC.x + 56, FC.y + 836, 318, 'Renal physiology', { h: 72, size: 30 }),
  ...chip('ml5_card_tag_2', g5p, FC.x + 390, FC.y + 836, 196, 'High yield', { h: 72, size: 30 }),
  text({ id: 'ml5_card_seen', name: 'Times seen (sample)', content: 'Seen 3 times', font: BODY, weight: 700, size: 27, lh: 1, color: BLUE, align: 'right', x: FC.x + FC.w - 56 - 260, y: FC.y + 61, w: 260, group: g5p }),
], FC.x + FC.w / 2, FC.y + FC.h / 2, -3);
const b5 = board({
  id: 'medlark_5', name: 'Flashcards that stick', bg: '#4F86FF', gradient: SKY_BG('#8DC0FF', '#2C60F2'),
  elements: [
    art({ id: 'ml5_cloud', name: 'Cloud (3D picture)', src: obj('cloud'), x: 760, y: 2150, w: 640, opacity: 0.9 }),
    title('ml5_title', g5h, 'Flashcards\nthat stick', { size: 150, y: 92, gradient: WHITE_TEXT }),
    device({ id: 'ml5_phone', name: 'Phone', x: P5.x, y: P5.y, w: P5.w, h: phoneH(P5.w), src: screen('card'), frameColor: '#0F1C40', shadow: SH(0.3, 40, 90), group: g5p }),
    ...flashcard,
    art({ id: 'ml5_capsule', name: 'Pill (3D picture)', src: obj('capsule'), x: 872, y: 452, w: 330, rot: 8 }),
    art({ id: 'ml5_dna', name: 'DNA (3D picture)', src: obj('dna'), x: -36, y: 2040, h: 540, rot: -14 }),
  ],
});

// =========================================================== board 6: progress
// The exam-ready card pops out of the phone to the left, over the same card on its screen.
const g6h = group('ml6_head', 'Headline'), g6p = group('ml6_phone', 'Phone and score card');
const P6 = { x: 153, y: 560, w: 900 };
// wide enough to cover the whole card on the screen (board x 220 to 985), so none of it peeks out
const EC = { x: 96, y: 792, w: 916, h: 372 };
const R = { x: EC.x + 46, y: EC.y + 55, d: 240, sw: 26 };
const ringR = (R.d - R.sw) / 2 / (R.d / 100); // the ring's middle line in the arc's 0-100 view box
const arcEnd = (pct) => {
  const a = (-90 + 3.6 * pct) * (Math.PI / 180);
  return [(50 + ringR * Math.cos(a)).toFixed(2), (50 + ringR * Math.sin(a)).toFixed(2)];
};
const [ax, ay] = arcEnd(82);
const scoreCard = spin([
  rect({ id: 'ml6_card_bg', name: 'Card', ...EC, radius: 60, fill: WHITE, shadow: SH(0.22, 34, 80), group: g6p }),
  circle({ id: 'ml6_card_track', name: 'Ring track', x: R.x, y: R.y, w: R.d, h: R.d, fill: CLEAR, stroke: '#E8EEF9', sw: R.sw, group: g6p }),
  vec({ id: 'ml6_card_arc', name: 'Ring (sample)', path: `M50 ${(50 - ringR).toFixed(2)} A${ringR.toFixed(2)} ${ringR.toFixed(2)} 0 1 1 ${ax} ${ay}`, strokeOnly: true, sw: R.sw, fill: BLUE, x: R.x, y: R.y, w: R.d, h: R.d, group: g6p }),
  text({ id: 'ml6_card_score', name: 'Score (sample)', content: '82%', font: BODY, weight: 800, size: 64, lh: 1, color: INK, align: 'center', x: R.x, y: R.y + R.d / 2 - 42, w: R.d, group: g6p }),
  text({ id: 'ml6_card_title', name: 'Card title', content: 'Exam ready', font: BODY, weight: 800, size: 54, lh: 1, color: INK, x: EC.x + 330, y: EC.y + 64, w: 460, group: g6p }),
  text({ id: 'ml6_card_note', name: 'Based on (sample)', content: 'Based on your last\n400 answers', font: BODY, weight: 600, size: 34, lh: 1.32, color: MUTED, x: EC.x + 330, y: EC.y + 138, w: 460, group: g6p }),
  ...chip('ml6_card_up', g6p, EC.x + 330, EC.y + 246, 320, 'Up 6% this week', { h: 64, size: 29, weight: 800, fill: '#DDF5EF', color: '#0E8A70', name: 'Weekly change (sample)' }),
], EC.x + EC.w / 2, EC.y + EC.h / 2, -3);
const b6 = board({
  id: 'medlark_6', name: 'Watch your scores climb', bg: '#EEF4FF', gradient: PALE_BG,
  elements: [
    circle({ id: 'ml6_glow', name: 'Glow', x: 153, y: 900, w: 900, h: 900, fill: '#B9D2FF', blur: 140, opacity: 0.7 }),
    title('ml6_title_1', g6h, 'Watch your', { size: 126, y: 96, color: INK, weight: 800 }),
    title('ml6_title_2', g6h, 'scores climb', { name: 'Title, second line', size: 126, y: 96 + 126 * 1.04, color: BLUE, weight: 800 }),
    device({ id: 'ml6_phone', name: 'Phone', x: P6.x, y: P6.y, w: P6.w, h: phoneH(P6.w), src: screen('progress'), frameColor: FRAME, shadow: SH(0.2, 40, 90), group: g6p }),
    ...scoreCard,
    art({ id: 'ml6_medal', name: 'Medal (3D picture)', src: obj('medal-gold'), x: 930, y: 452, w: 250, rot: 12 }),
    art({ id: 'ml6_brain', name: 'Brain (3D picture)', src: obj('brain'), x: -46, y: 2170, w: 400, rot: -8 }),
  ],
});

writeTemplate('medlark-study', {
  id: 'template_medlark_study',
  name: 'Medlark Med School Study',
  description: 'App Store & Play Store screenshots for a medical study, med school, nursing, exam prep, question bank or flashcard app. Wide Unbounded headlines in white on a blue sky with soft 3D clouds, and in navy on pale blue with a highlighted word. Six boards: a hand holding the home screen beside a 3D shield, a hand holding the subject list with a glossy plus sign, a question bank card with a 3D stethoscope, a saved-for-offline library with a cloud outline and topic chips, a flashcard popping out of its phone, and an exam-ready card over a progress screen with a gold medal and a brain. The cards, chips, highlights, the flashcard and the score ring are shapes and text, so their colours and words change in the editor. The stethoscope, shield, plus sign, heart, pill, DNA, cloud outline and medal are 3D pictures in the Images palette (3D objects), the hands are library photos, and the screens in the phones are pictures: swap them for your own. The flashcard, the exam score, the answer count and the weekly change are samples, marked in the layer names.',
  previewImage: '/data/projects/previews/medlark-study.jpg',
  timestamp: '2026-12-06T00:00:00.000Z',
  projectData: [b1, b2, b3, b4, b5, b6],
});
