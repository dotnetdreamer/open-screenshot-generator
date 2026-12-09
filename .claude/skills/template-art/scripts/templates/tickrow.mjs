// Tickrow Tasks: 7 boards. node tickrow.mjs
// A minimal black to-do app on pale grey boards. Anton headlines, doodles drawn as shapes
// (so they take any colour), a red-haired student drawn in code (art/student.js), and task
// cards, toggle pills and widgets built from shapes and text.
// Board 2 owns one big phone that runs onto board 1 (spanArtboards, drawn behind board 1's
// own layers) and leaves through the bottom. It crosses board 2's left edge only, and the
// arc pointing at it belongs to board 1 and crosses board 1's right edge only: on iPad and
// Mac sizes the device layouts keep a layer that crosses one side against that side, so the
// two still meet at the same seam. A phone that crossed both sides of board 2 kept only one
// of its joins there, and board 1 lost its slice of it.
// Boards 1, 3 and 5 have no phone of their own; boards 2, 4, 6 and 7 do, so no two
// phoneless boards are neighbours.
import { text, rect, circle, vec, art, device, board, group, phoneH, spin, writeTemplate } from './lib.mjs';

const INK = '#0B0B0D', BG = '#F2F2F5', LIME = '#C6F432', LAV = '#B9BEFA', RED = '#F2483A', GREEN = '#22B45E';
const CARD = '#141418', DIM = '#55555E', NOTE = '#A1A1AA', MUTED = '#5B5B66', WHITE = '#FFFFFF', RING = '#4C4C55';
const HEAD = 'Anton', BODY = 'Inter Tight', MARK = 'Permanent Marker', SCRIPT = 'Caveat';
// An outline-only ring: fillOpacity 0 counts as "unset" in the shape renderer, so the fill itself is clear.
const CLEAR = 'rgba(255,255,255,0)';
const SH = (a = 0.22, y = 30, b = 60) => ({ x: 0, y, blur: b, color: `rgba(11,11,13,${a})` });
const screen = (n) => `/data/projects/tickrow-screen-${n}.jpg`;
const student = (n) => `/elements/images/cartoon/cartoon-student-${n}.png`;
const r1 = (n) => Math.round(n * 10) / 10;
const DARK_FRAME = '#1A1A1E', LIGHT_FRAME = '#E9E9EE';

// Anton widths at 100 px, measured in the editor's font (scale by size / 100).
const ANTON = { CALL: 175, FINISH: 231, GO: 97, PRACTICE: 342, DRINK: 217, CLEAN: 227, READ: 187, PLAY: 178, BUY: 140, BOOK: 192 };
const verbW = (v, size) => (ANTON[v] * size) / 100;

// Anton and Permanent Marker draw taller than lib.mjs's usual box (lines + 0.32 em), so their
// boxes get more room (measured in the editor): a box that is too short clips the text.
const boxH = (content, size, lh) => {
  const lines = (content.match(/\n/g) || []).length + 1;
  return Math.ceil(lines * size * lh + (lines === 1 ? 0.5 : 0.44) * size);
};
const headline = (id, g, content, o = {}) => text({
  id, name: o.name || 'Headline', content, font: o.font || HEAD, weight: o.weight ?? 400, size: o.size, lh: o.lh ?? 1.04,
  h: boxH(content, o.size, o.lh ?? 1.04), color: o.color || INK, align: o.align || 'left', x: o.x ?? 80, y: o.y ?? 150, w: o.w ?? 1046, rot: o.rot, group: g,
});
// One line of Anton centred on cy.
const antonLine = (o) => text({ ...o, font: HEAD, lh: 1, h: boxH(o.content, o.size, 1), y: o.cy - boxH(o.content, o.size, 1) / 2 });
// A doodle: a stroke-only path drawn in its own box (view box = box), so it takes any colour.
const doodle = (o) => vec({ ...o, viewBox: `0 0 ${o.w} ${o.h}`, strokeOnly: true, baseStroke: o.sw ?? 10, sw: o.sw ?? 10, fill: o.fill ?? INK });
const TICK = 'M24 52 L43 71 L78 31';
const tick = (id, g, x, y, s, color = INK, name = 'Check') => vec({ id, name, path: TICK, viewBox: '0 0 100 100', strokeOnly: true, baseStroke: 8, sw: Math.max(5, Math.round(s * 0.12)), fill: color, x, y, w: s, h: s, group: g });
const CROSS = 'M30 30 L70 70 M70 30 L30 70';

// A scalloped cloud outline in a w x h box: n bumps round an ellipse.
function cloudPath(w, h, n = 9, bumpK = 0.15, wobble = 0) {
  const cx = w / 2, cy = h / 2, b = bumpK * Math.min(w, h);
  const rx = w / 2 - b, ry = h / 2 - b;
  const pt = (a, k = 0) => [cx + (rx + k) * Math.cos(a), cy + (ry + k) * Math.sin(a)];
  let d = '';
  for (let i = 0; i < n; i++) {
    const a0 = (2 * Math.PI * i) / n - Math.PI / 2, a1 = (2 * Math.PI * (i + 1)) / n - Math.PI / 2;
    const p0 = pt(a0), p1 = pt(a1);
    const c = pt((a0 + a1) / 2, 2 * b * (1 + Math.sin(i * 2.3) * wobble));
    if (i === 0) d += `M${r1(p0[0])} ${r1(p0[1])}`;
    d += ` Q${r1(c[0])} ${r1(c[1])} ${r1(p1[0])} ${r1(p1[1])}`;
  }
  return d + ' Z';
}

// A loose hand-drawn double underline in a w x h box.
const underline2 = (w, h) =>
  `M${r1(w * 0.01)} ${r1(h * 0.36)} C${r1(w * 0.3)} ${r1(h * 0.14)} ${r1(w * 0.62)} ${r1(h * 0.22)} ${r1(w * 0.99)} ${r1(h * 0.26)} ` +
  `M${r1(w * 0.07)} ${r1(h * 0.84)} C${r1(w * 0.36)} ${r1(h * 0.62)} ${r1(w * 0.66)} ${r1(h * 0.66)} ${r1(w * 0.93)} ${r1(h * 0.7)}`;

// A dark task card: grip, a huge verb, a two-line note and a check; a done task is struck through.
function taskCard(id, g, x, y, w, h, verb, note, done, o = {}) {
  const vs = o.vs ?? Math.round(h * 0.6), ns = o.ns ?? Math.round(h * 0.2);
  const vw = verbW(verb, vs);
  const gx = x + Math.round(h * 0.22), vx = gx + 58;
  const cd = Math.round(h * 0.4);
  const label = verb[0] + verb.slice(1).toLowerCase();
  const els = [
    rect({ id: id + '_bg', name: `Card, ${label}`, x, y, w, h, radius: Math.round(h * 0.26), fill: o.fill ?? CARD, shadow: o.shadow ?? SH(0.28, 22, 44), group: g }),
    vec({ id: id + '_grip', name: 'Grip', path: 'M3 4 H33 M3 16 H33 M3 28 H33', viewBox: '0 0 36 32', strokeOnly: true, baseStroke: 5, sw: 5, fill: RING, x: gx, y: y + h / 2 - 16, w: 36, h: 32, group: g }),
    antonLine({ id: id + '_verb', name: `Task (sample)`, content: verb, size: vs, color: done ? DIM : o.ink ?? WHITE, x: vx, cy: y + h / 2, w: Math.ceil(vw + 24), group: g }),
  ];
  if (done) els.push(rect({ id: id + '_strike', name: 'Strike', x: vx - 6, y: y + h / 2 - 4, w: Math.ceil(vw + 12), h: 9, radius: 4, fill: o.strike ?? '#8A8A94', group: g }));
  els.push(text({
    id: id + '_note', name: 'Task note (sample)', content: note, font: BODY, weight: 600, size: ns, lh: 1.18, color: done ? DIM : o.noteInk ?? NOTE,
    x: vx + vw + 22, y: y + (h - (2 * ns * 1.18 + 0.32 * ns)) / 2, w: o.nw ?? 280, group: g,
  }));
  els.push(circle({ id: id + '_check', name: done ? 'Check, done' : 'Check', x: x + w - Math.round(h * 0.24) - cd, y: y + (h - cd) / 2, w: cd, h: cd, fill: done ? LIME : CLEAR, stroke: RING, sw: done ? 0 : 5, group: g }));
  if (done) els.push(tick(id + '_tick', g, x + w - Math.round(h * 0.24) - cd + cd * 0.14, y + (h - cd) / 2 + cd * 0.14, cd * 0.72));
  return els;
}

// =========================================================== board 1: later ends today
const g1h = group('tr1_head', 'Headline'), g1b = group('tr1_badge', 'Badge, simple to-do app');
// The arc leaves board 1 over the top of the phone's slice and ends in an arrow on board 2,
// pointing down at the phone.
const ARC = { x: 600, y: 800, w: 1040, h: 300 };
const arcPath = (() => {
  const P0 = [100, 270], P1 = [330, -30], P2 = [780, -40], P3 = [950, 240];
  const d = [P3[0] - P2[0], P3[1] - P2[1]], l = Math.hypot(...d), u = [d[0] / l, d[1] / l];
  const head = (deg) => {
    const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a), bx = -u[0], by = -u[1];
    return [r1(P3[0] + 74 * (bx * c - by * s)), r1(P3[1] + 74 * (bx * s + by * c))];
  };
  const h1 = head(28), h2 = head(-28);
  return `M${P0} C${P1} ${P2} ${P3} M${h1} L${P3} L${h2}`.replace(/,/g, ' ');
})();
const b1 = board({
  id: 'tickrow_1', name: 'Later ends today', bg: BG,
  elements: [
    circle({ id: 'tr1_ring', name: 'Ring doodle', x: 990, y: -190, w: 400, h: 400, fill: CLEAR, stroke: LAV, sw: 44 }),
    headline('tr1_title', g1h, 'Later ends\ntoday.', { size: 215, y: 140 }),
    doodle({ id: 'tr1_under', name: 'Underline', path: underline2(580, 74), x: 70, y: 628, w: 580, h: 74, sw: 11, group: g1h }),
    text({ id: 'tr1_sub', name: 'Subhead', content: 'A short list that gets you moving.', font: BODY, weight: 600, size: 50, lh: 1.2, color: MUTED, x: 80, y: 736, w: 1000, group: g1h }),
    rect({ id: 'tr1_badge_bg', name: 'Frosted glass', x: 80, y: 872, w: 560, h: 210, radius: 105, fill: WHITE, fillOpacity: 0.72, stroke: WHITE, sw: 4, shadow: SH(0.1, 18, 44), group: g1b }),
    vec({ id: 'tr1_badge_l', name: 'Laurel, left', lib: 'laurel-bold-left', fill: INK, x: 122, y: 900, w: 62, h: 154, group: g1b }),
    vec({ id: 'tr1_badge_r', name: 'Laurel, right', lib: 'laurel-bold-right', fill: INK, x: 536, y: 900, w: 62, h: 154, group: g1b }),
    text({ id: 'tr1_badge_t', name: 'Badge text', content: 'Simple\nto-do app', font: BODY, weight: 800, size: 52, lh: 1.08, align: 'center', color: INK, x: 190, y: 913, w: 340, group: g1b }),
    doodle({ id: 'tr1_arc', name: 'Arc doodle with arrow, runs onto board 2', path: arcPath, ...ARC, sw: 12, span: true, spanBehind: true }),
    // three marks fanned out from the student's head
    doodle({ id: 'tr1_stress', name: 'Stress marks', path: 'M206 234 L258 204 M123 139 L170 80 M11 82 L30 15', x: 510, y: 1425, w: 270, h: 245, sw: 12 }),
    art({ id: 'tr1_student', name: 'Student, worried (cartoon)', src: student('worried'), x: -90, y: 1499, w: 1040 }),
  ],
});

// =========================================================== board 2: crossed it off
const g2h = group('tr2_head', 'Headline'), g2b = group('tr2_badge', 'Check badge'), g2p = group('tr2_phone', 'Phone, runs onto board 1');
// Over the left edge by about a third of the phone's width, and short of the right edge.
const BIG = { x: -380, y: 1090, w: 1500 };
const b2 = board({
  id: 'tickrow_2', name: 'Crossed it off', bg: BG,
  elements: [
    device({ id: 'tr2_phone', name: 'Phone', x: BIG.x, y: BIG.y, w: BIG.w, h: phoneH(BIG.w), src: screen('today'), frameColor: DARK_FRAME, shadow: SH(0.22, 40, 90), span: true, spanBehind: true, group: g2p }),
    headline('tr2_title', g2h, 'Crossed\nit off!!', { font: MARK, size: 225, lh: 1.02, y: 130, w: 960, rot: -4 }),
    circle({ id: 'tr2_badge_ring', name: 'Offset ring', x: 888, y: 448, w: 250, h: 250, fill: CLEAR, stroke: INK, sw: 7, group: g2b }),
    circle({ id: 'tr2_badge_disc', name: 'Badge', x: 870, y: 430, w: 250, h: 250, fill: LIME, group: g2b }),
    tick('tr2_badge_tick', g2b, 905, 465, 180),
  ],
});

// =========================================================== board 3: done before due
const g3h = group('tr3_head', 'Headline'), g3c = group('tr3_cloud', 'Thought cloud');
// The cloud and the student sit in the middle: no phone comes onto this board.
const C3 = { x: 280, y: 1060, w: 690, h: 430 };
const b3 = board({
  id: 'tickrow_3', name: 'Done before due', bg: BG,
  elements: [
    vec({ id: 'tr3_blob', name: 'Green blob', lib: 'blob-6', fill: GREEN, x: 960, y: -120, w: 500, h: 460, rot: 18, span: true, spanBehind: true }),
    headline('tr3_title', g3h, 'Done\nbefore due.', { size: 205, align: 'right', y: 140 }),
    text({ id: 'tr3_sub', name: 'Subhead', content: 'Tasks get done before they nag you.', font: BODY, weight: 600, size: 50, lh: 1.2, color: MUTED, align: 'right', x: 80, y: 650, w: 1046, group: g3h }),
    vec({ id: 'tr3_cloud', name: 'Cloud', path: cloudPath(C3.w, C3.h, 9), viewBox: `0 0 ${C3.w} ${C3.h}`, fill: WHITE, stroke: INK, sw: 8, ...C3, group: g3c }),
    circle({ id: 'tr3_bubble_1', name: 'Thought bubble', x: 592, y: 1508, w: 70, h: 70, fill: WHITE, stroke: INK, sw: 7, group: g3c }),
    circle({ id: 'tr3_bubble_2', name: 'Thought bubble', x: 566, y: 1594, w: 42, h: 42, fill: WHITE, stroke: INK, sw: 6, group: g3c }),
    antonLine({ id: 'tr3_cloud_1', name: 'Cloud text', content: "What's", size: 124, align: 'center', color: INK, x: C3.x, cy: C3.y + 152, w: C3.w, group: g3c }),
    antonLine({ id: 'tr3_cloud_2', name: 'Cloud text, green', content: 'next?', size: 124, align: 'center', color: GREEN, x: C3.x, cy: C3.y + 278, w: C3.w, group: g3c }),
    art({ id: 'tr3_student', name: 'Student, thumbs up (cartoon)', src: student('thumbs-up'), x: 150, y: 1682, w: 900 }),
  ],
});

// =========================================================== board 4: do more with a clear list
// The cards lie over the list rows on the phone's screen, so they are in the phone's group.
const g4h = group('tr4_head', 'Headline'), g4p = group('tr4_phone', 'Phone and task cards');
const P4 = { x: 243, y: 1280, w: 720 };
const pill = (id, x, y, label, yes, rot) => {
  const g = group(id, `Pill, ${label}`);
  const size = 58, tw = (({ Plans: 260, Focus: 283, Scrolling: 414 })[label] * size) / 100;
  const w = Math.ceil(22 + 84 + 26 + tw + 50), h = 128;
  const els = [
    rect({ id: id + '_bg', name: 'Pill', x, y, w, h, radius: 64, fill: INK, shadow: SH(0.22, 18, 40), group: g }),
    circle({ id: id + '_dot', name: yes ? 'Yes dot' : 'No dot', x: x + 22, y: y + 22, w: 84, h: 84, fill: yes ? LIME : RED, group: g }),
    yes
      ? tick(id + '_icon', g, x + 32, y + 32, 64)
      : vec({ id: id + '_icon', name: 'Cross', path: CROSS, viewBox: '0 0 100 100', strokeOnly: true, baseStroke: 8, sw: 9, fill: WHITE, x: x + 32, y: y + 32, w: 64, h: 64, group: g }),
    text({ id: id + '_text', name: 'Pill text', content: label, font: BODY, weight: 800, size, lh: 1, color: WHITE, x: x + 132, y: y + (h - 1.32 * size) / 2, w: Math.ceil(tw + 30), group: g }),
  ];
  return spin(els, x + w / 2, y + h / 2, rot);
};
// A neat column of cards with a little hand-stacked jitter, tilted as one piece.
const CARDS4 = [
  ['CALL', 'Sam about\nthe books', false, -10, -1],
  ['FINISH', 'the story\nfor Mia', false, 14, 0.8],
  ['GO', 'to the gym\nat six', true, -6, -0.6],
  ['PRACTICE', 'past papers\nfor the test', false, 10, 1],
  ['DRINK', 'three glasses\nof water', true, -12, -0.4],
];
const COL4 = { x: 173, y: 1620, w: 860, h: 150, pitch: 138, tilt: -6 };
const b4 = board({
  id: 'tickrow_4', name: 'Do more with a clear list', bg: BG,
  elements: [
    headline('tr4_title_1', g4h, 'Do more', { size: 200, y: 150 }),
    text({ id: 'tr4_with', name: 'Headline, script', content: 'with', font: SCRIPT, weight: 700, size: 150, lh: 1, color: INK, x: 772, y: 214, w: 270, rot: -10, group: g4h }),
    headline('tr4_title_2', g4h, 'a clear list', { size: 200, y: 400 }),
    doodle({ id: 'tr4_scribble', name: 'Scribble circle', path: 'M330 52 C282 6 92 8 36 86 C-6 146 74 236 214 232 C344 228 392 150 352 82 C320 30 236 14 156 24', x: 636, y: 424, w: 380, h: 250, sw: 11, fill: RED, rot: -4, group: g4h }),
    ...pill('tr4_pill_plans', 92, 770, 'Plans', true, -7),
    ...pill('tr4_pill_focus', 560, 812, 'Focus', true, 5),
    ...pill('tr4_pill_scroll', 250, 1002, 'Scrolling', false, -3),
    device({ id: 'tr4_phone', name: 'Phone', x: P4.x, y: P4.y, w: P4.w, h: phoneH(P4.w), src: screen('tuesday'), frameColor: DARK_FRAME, shadow: SH(0.22, 40, 90), group: g4p }),
    ...spin(CARDS4.flatMap(([v, n, done, dx, rot], i) => {
      const { w, h } = COL4, x = COL4.x + dx, y = COL4.y + i * COL4.pitch;
      return spin(taskCard(`tr4_card_${i + 1}`, g4p, x, y, w, h, v, n, done, { vs: 88, ns: 30, nw: 300 }), x + w / 2, y + h / 2, rot);
    }), COL4.x + COL4.w / 2, COL4.y + (4 * COL4.pitch + COL4.h) / 2, COL4.tilt),
  ],
});

// =========================================================== board 5: small widget, big day
// Three widgets and a quote cloud, all shapes and text, so their colours and words change.
const g5h = group('tr5_head', 'Headline');
function squareWidget() {
  const g = group('tr5_w1', 'Widget, today'), x = 70, y = 775, s = 560;
  const rows = [['DRINK', 'water,\nall day', false], ['CLEAN', 'the desk', true], ['READ', 'ten pages', false]];
  const els = [
    rect({ id: 'tr5_w1_bg', name: 'Widget', x, y, w: s, h: s, radius: 84, fill: INK, shadow: SH(0.3, 30, 60), group: g }),
    text({ id: 'tr5_w1_title', name: 'Widget title', content: 'Today', font: BODY, weight: 800, size: 46, lh: 1, color: WHITE, x: x + 44, y: y + 40, w: 220, group: g }),
    rect({ id: 'tr5_w1_chip', name: 'Date chip', x: x + s - 44 - 150, y: y + 38, w: 150, h: 60, radius: 30, fill: LIME, group: g }),
    text({ id: 'tr5_w1_chip_t', name: 'Date (sample)', content: 'Sun 15', font: BODY, weight: 800, size: 30, lh: 1, align: 'center', color: INK, x: x + s - 44 - 150, y: y + 48, w: 150, group: g }),
  ];
  rows.forEach(([v, n, done], i) => {
    const ry = y + 132 + i * 136, vs = 84, vw = verbW(v, vs);
    if (i) els.push(rect({ id: `tr5_w1_rule_${i}`, name: 'Divider', x: x + 44, y: ry - 10, w: s - 88, h: 3, fill: '#26262C', group: g }));
    els.push(antonLine({ id: `tr5_w1_verb_${i + 1}`, name: 'Task (sample)', content: v, size: vs, color: done ? DIM : WHITE, x: x + 44, cy: ry + 8 + 0.66 * vs, w: Math.ceil(vw + 20), group: g }));
    if (done) els.push(rect({ id: `tr5_w1_strike_${i + 1}`, name: 'Strike', x: x + 38, y: ry + 8 + 0.66 * vs - 4, w: Math.ceil(vw + 12), h: 8, radius: 4, fill: '#8A8A94', group: g }));
    els.push(text({ id: `tr5_w1_note_${i + 1}`, name: 'Task note (sample)', content: n, font: BODY, weight: 600, size: 26, lh: 1.18, color: done ? DIM : NOTE, x: x + 44 + vw + 18, y: ry + 8 + (1.32 * vs - (n.includes('\n') ? 2 : 1) * 26 * 1.18 - 8.3) / 2, w: 200, group: g }));
    els.push(circle({ id: `tr5_w1_check_${i + 1}`, name: done ? 'Check, done' : 'Check', x: x + s - 44 - 52, y: ry + 8 + (1.32 * vs - 52) / 2, w: 52, h: 52, fill: done ? LIME : CLEAR, stroke: RING, sw: done ? 0 : 5, group: g }));
    if (done) els.push(tick(`tr5_w1_tick_${i + 1}`, g, x + s - 44 - 52 + 7, ry + 8 + (1.32 * vs - 52) / 2 + 7, 38));
  });
  return spin(els, x + s / 2, y + s / 2, -6);
}
function miniWidget() {
  const g = group('tr5_w2', 'Widget, mini'), x = 690, y = 815, s = 440;
  const rows = [['PLAY', 'guitar', false], ['BUY', 'milk', true], ['BOOK', 'tickets', false]];
  const els = [rect({ id: 'tr5_w2_bg', name: 'Widget', x, y, w: s, h: s, radius: 72, fill: WHITE, shadow: SH(0.16, 26, 56), group: g })];
  rows.forEach(([v, n, done], i) => {
    const ry = y + 44 + i * 124, vs = 76, vw = verbW(v, vs);
    els.push(antonLine({ id: `tr5_w2_verb_${i + 1}`, name: 'Task (sample)', content: v, size: vs, color: done ? '#B4B4BD' : INK, x: x + 40, cy: ry + 0.66 * vs, w: Math.ceil(vw + 20), group: g }));
    if (done) els.push(rect({ id: `tr5_w2_strike_${i + 1}`, name: 'Strike', x: x + 34, y: ry + 0.66 * vs - 4, w: Math.ceil(vw + 12), h: 8, radius: 4, fill: '#8A8A94', group: g }));
    els.push(text({ id: `tr5_w2_note_${i + 1}`, name: 'Task note (sample)', content: n, font: BODY, weight: 600, size: 28, lh: 1, color: done ? '#B4B4BD' : MUTED, x: x + 40 + vw + 16, y: ry + (1.32 * vs - 1.32 * 28) / 2 + 4, w: 150, group: g }));
    els.push(circle({ id: `tr5_w2_check_${i + 1}`, name: done ? 'Check, done' : 'Check', x: x + s - 40 - 46, y: ry + (1.32 * vs - 46) / 2, w: 46, h: 46, fill: done ? LIME : CLEAR, stroke: '#C9C9D0', sw: done ? 0 : 5, group: g }));
    if (done) els.push(tick(`tr5_w2_tick_${i + 1}`, g, x + s - 40 - 46 + 6, ry + (1.32 * vs - 46) / 2 + 6, 34));
  });
  return spin(els, x + s / 2, y + s / 2, 7);
}
function weekWidget() {
  const g = group('tr5_w3', 'Widget, this week'), x = 100, y = 1435, w = 1006, h = 480;
  const rows = [['Reading', 4, 8], ['Workouts', 2, 5], ['Water', 6, 10], ['Calls', 5, 5]];
  const els = [
    rect({ id: 'tr5_w3_bg', name: 'Widget', x, y, w, h, radius: 84, fill: INK, shadow: SH(0.3, 30, 60), group: g }),
    text({ id: 'tr5_w3_title', name: 'Widget title', content: 'This week', font: BODY, weight: 800, size: 44, lh: 1, color: WHITE, x: x + 52, y: y + 40, w: 400, group: g }),
    text({ id: 'tr5_w3_total', name: 'Total (sample)', content: '17 of 28 done', font: BODY, weight: 700, size: 30, lh: 1, align: 'right', color: NOTE, x: x + w - 52 - 360, y: y + 50, w: 360, group: g }),
  ];
  rows.forEach(([label, a, b], i) => {
    const ry = y + 140 + i * 78, bx = x + 300, bw = 520;
    els.push(text({ id: `tr5_w3_label_${i + 1}`, name: 'Goal', content: label, font: BODY, weight: 700, size: 32, lh: 1, color: WHITE, x: x + 52, y: ry, w: 240, group: g }));
    els.push(rect({ id: `tr5_w3_track_${i + 1}`, name: 'Bar track', x: bx, y: ry + 10, w: bw, h: 24, radius: 12, fill: '#26262C', group: g }));
    els.push(rect({ id: `tr5_w3_bar_${i + 1}`, name: 'Bar (sample)', x: bx, y: ry + 10, w: Math.round((bw * a) / b), h: 24, radius: 12, fill: a === b ? LIME : WHITE, group: g }));
    els.push(text({ id: `tr5_w3_count_${i + 1}`, name: 'Count (sample)', content: `${a} of ${b}`, font: BODY, weight: 800, size: 30, lh: 1, align: 'right', color: a === b ? LIME : NOTE, x: x + w - 52 - 130, y: ry + 2, w: 130, group: g }));
  });
  return spin(els, x + w / 2, y + h / 2, 3);
}
const Q5 = { x: 60, y: 1990, w: 780, h: 480 };
const g5q = group('tr5_quote', 'Quote cloud'), g5s = group('tr5_sticker', 'Thumbs-up sticker');
const b5 = board({
  id: 'tickrow_5', name: 'Small widget, big day', bg: BG,
  elements: [
    headline('tr5_title', g5h, 'Small widget.\nBig day.', { size: 185, y: 140 }),
    doodle({ id: 'tr5_under', name: 'Underline', path: 'M6 44 C120 12 240 66 360 36 S560 20 594 40', x: 74, y: 578, w: 600, h: 70, sw: 11, group: g5h }),
    ...weekWidget(),
    ...squareWidget(),
    ...miniWidget(),
    vec({ id: 'tr5_quote_cloud', name: 'Cloud', path: cloudPath(Q5.w, Q5.h, 10, 0.13, 0.25), viewBox: `0 0 ${Q5.w} ${Q5.h}`, fill: WHITE, stroke: INK, sw: 7, ...Q5, group: g5q }),
    // the tail's white wedge covers the cloud's outline where they meet, so the two read as one shape
    vec({ id: 'tr5_quote_tail', name: 'Cloud tail', path: 'M50 0 L130 0 L12 146 Z', viewBox: '0 0 140 150', fill: WHITE, x: 240, y: 2430, w: 140, h: 150, group: g5q }),
    vec({ id: 'tr5_quote_tail_edge', name: 'Cloud tail outline', path: 'M50 0 L12 146 L130 0', viewBox: '0 0 140 150', strokeOnly: true, baseStroke: 7, sw: 7, fill: INK, x: 240, y: 2430, w: 140, h: 150, group: g5q }),
    text({ id: 'tr5_quote_text', name: 'Quote (sample)', content: 'Kept my whole\nweek on track!', font: MARK, size: 60, lh: 1.15, align: 'center', color: INK, x: Q5.x + 70, y: Q5.y + 132, w: Q5.w - 140, group: g5q }),
    text({ id: 'tr5_quote_by', name: 'Quote by (sample)', content: 'Maya, design student', font: BODY, weight: 700, size: 30, lh: 1, align: 'center', color: MUTED, x: Q5.x + 70, y: Q5.y + 312, w: Q5.w - 140, group: g5q }),
    vec({ id: 'tr5_burst', name: 'Burst', lib: 'star-burst12', fill: GREEN, stroke: INK, sw: 6, x: 836, y: 2040, w: 330, h: 330, rot: 8, group: g5s }),
    art({ id: 'tr5_glove', name: 'Thumbs-up glove (sticker)', src: '/elements/images/comic/comic-thumbs-up.png', x: 912, y: 2058, w: 180, rot: -8, group: g5s }),
  ],
});

// =========================================================== board 6: light by day, dark by night
// The eye sits on the edge and carries on onto board 7. Every part of it crosses the edge,
// so the layouts for other screen sizes keep its parts together.
const g6h = group('tr6_head', 'Headline'), g6e = group('tr6_eye', 'Eye, runs onto board 7'), g6t = group('tr6_toggle', 'Moon toggle');
const EYE = { cx: 1206, cy: 830, w: 600, h: 360 };
const eyeBox = { x: EYE.cx - EYE.w / 2, y: EYE.cy - EYE.h / 2, w: EYE.w, h: EYE.h };
const LID = 'M6 180 C150 -40 450 -40 594 180';
const lashes = (() => {
  const P = [[6, 180], [150, -40], [450, -40], [594, 180]];
  const at = (t) => {
    const m = 1 - t;
    const x = m * m * m * P[0][0] + 3 * m * m * t * P[1][0] + 3 * m * t * t * P[2][0] + t * t * t * P[3][0];
    const y = m * m * m * P[0][1] + 3 * m * m * t * P[1][1] + 3 * m * t * t * P[2][1] + t * t * t * P[3][1];
    const dx = 3 * m * m * (P[1][0] - P[0][0]) + 6 * m * t * (P[2][0] - P[1][0]) + 3 * t * t * (P[3][0] - P[2][0]);
    const dy = 3 * m * m * (P[1][1] - P[0][1]) + 6 * m * t * (P[2][1] - P[1][1]) + 3 * t * t * (P[3][1] - P[2][1]);
    const l = Math.hypot(dx, dy);
    return [x, y, dy / l, -dx / l];
  };
  // the view box starts 70 above the lid's box, so the lashes have room
  return [0.18, 0.34, 0.5, 0.66, 0.82].map((t) => {
    const [x, y, nx, ny] = at(t);
    return `M${r1(x)} ${r1(y + 70)} L${r1(x + nx * 54)} ${r1(y + 70 + ny * 54)}`;
  }).join(' ');
})();
const IRIS = { x: EYE.cx - 110, y: EYE.cy - 110, w: 220, h: 220 };
// The caption makes the toggle a group of shapes and words, which the layouts for other screen
// sizes move as one piece; a group of shapes alone is taken apart there.
const toggle = (() => {
  const x = 80, y = 700, w = 440, h = 200;
  const els = [
    text({ id: 'tr6_toggle_caption', name: 'Caption', content: 'Turns dark at sunset', font: BODY, weight: 700, size: 50, lh: 1.1, color: INK, x: x + 6, y: y + h + 34, w: 540, group: g6t }),
    rect({ id: 'tr6_toggle_track', name: 'Track', x, y, w, h, radius: 100, fill: INK, shadow: SH(0.25, 22, 46), group: g6t }),
    circle({ id: 'tr6_toggle_sun', name: 'Sun', x: x + 72, y: y + 72, w: 56, h: 56, fill: WHITE, group: g6t }),
    vec({ id: 'tr6_toggle_rays', name: 'Sun rays', path: 'M55 6 V18 M55 92 V104 M6 55 H18 M92 55 H104 M20 20 L28 28 M82 82 L90 90 M90 20 L82 28 M28 82 L20 90', viewBox: '0 0 110 110', strokeOnly: true, baseStroke: 7, sw: 7, fill: WHITE, x: x + 45, y: y + 45, w: 110, h: 110, group: g6t }),
    circle({ id: 'tr6_toggle_knob', name: 'Knob', x: x + w - 18 - 164, y: y + 18, w: 164, h: 164, fill: LAV, group: g6t }),
    vec({ id: 'tr6_toggle_moon', name: 'Moon', lib: 'icon-moon', fill: INK, x: x + w - 18 - 164 + 30, y: y + 18 + 30, w: 104, h: 104, group: g6t }),
  ];
  return spin(els, x + w / 2, y + h / 2, -8);
})();
const b6 = board({
  id: 'tickrow_6', name: 'Light by day, dark by night', bg: BG,
  elements: [
    headline('tr6_title', g6h, 'Light by day.\nDark by night.', { size: 180, y: 140 }),
    vec({ id: 'tr6_eye_white', name: 'Eye white', path: LID + ' C450 400 150 400 6 180 Z', viewBox: '0 0 600 360', fill: WHITE, stroke: INK, sw: 9, ...eyeBox, span: true, group: g6e }),
    circle({ id: 'tr6_eye_iris', name: 'Iris', ...IRIS, fill: LAV, stroke: INK, sw: 8, span: true, group: g6e }),
    circle({ id: 'tr6_eye_pupil', name: 'Pupil', x: EYE.cx - 56, y: EYE.cy - 56, w: 112, h: 112, fill: INK, span: true, group: g6e }),
    vec({ id: 'tr6_eye_glint', name: 'Glint', path: 'M52 74 a24 24 0 1 0 48 0 a24 24 0 1 0 -48 0 Z', viewBox: '0 0 220 220', fill: WHITE, ...IRIS, span: true, group: g6e }),
    vec({ id: 'tr6_eye_lid', name: 'Lid', path: LID, viewBox: '0 0 600 360', strokeOnly: true, baseStroke: 18, sw: 18, fill: INK, ...eyeBox, span: true, group: g6e }),
    vec({ id: 'tr6_eye_lashes', name: 'Lashes', path: lashes, viewBox: '0 0 600 430', strokeOnly: true, baseStroke: 12, sw: 12, fill: INK, x: eyeBox.x, y: eyeBox.y - 70, w: 600, h: 430, span: true, group: g6e }),
    ...toggle,
    device({ id: 'tr6_phone_light', name: 'Phone, light mode', x: 95, y: 1150, w: 720, h: phoneH(720), rot: -4, src: screen('light'), frameColor: LIGHT_FRAME, shadow: SH(0.18, 40, 90), group: group('tr6_light', 'Phone, light mode') }),
    device({ id: 'tr6_phone_dark', name: 'Phone, dark mode', x: 391, y: 1300, w: 720, h: phoneH(720), rot: 4, src: screen('night'), frameColor: DARK_FRAME, shadow: SH(0.28, 40, 90), group: group('tr6_dark', 'Phone, dark mode') }),
  ],
});

// =========================================================== board 7: works with your apps
// Generic app tiles fly in toward the phone; none of them is a real brand's mark.
// The tiles are in the phone's group: the layouts for other screen sizes keep the phone's
// group whole, while a group of shapes alone would be taken apart there.
const g7h = group('tr7_head', 'Headline'), g7p = group('tr7_phone', 'Phone and app tiles');
const TILE_ART = {
  chat: ['#2FBF71', [['M7 9.5C7 8.1 8.1 7 9.5 7h13C23.9 7 25 8.1 25 9.5v9c0 1.4-1.1 2.5-2.5 2.5H14l-5 4v-4c-1.1 0-2-.9-2-2z', 'fill']]],
  docs: ['#3D7BFF', [['M10 6h9l5 5v14a1.5 1.5 0 0 1-1.5 1.5h-12A1.5 1.5 0 0 1 9 25V7.5A1.5 1.5 0 0 1 10 6z', 'fill'], ['M12.5 15h8M12.5 18.5h8M12.5 22h5', 'line']]],
  mail: ['#FF5A4E', [['M8.5 9h15a2.5 2.5 0 0 1 2.5 2.5v10a2.5 2.5 0 0 1-2.5 2.5h-15A2.5 2.5 0 0 1 6 21.5v-10A2.5 2.5 0 0 1 8.5 9z', 'fill'], ['M7.5 11l8.5 6.5 8.5-6.5', 'line']]],
  calendar: ['#8B6CFF', [['M10 8.5h12a3 3 0 0 1 3 3v11a3 3 0 0 1-3 3H10a3 3 0 0 1-3-3v-11a3 3 0 0 1 3-3z', 'fill'], ['M11.5 17.5h1M16 17.5h1M20.5 17.5h1M11.5 21.5h1M16 21.5h1', 'line'], ['M7.5 13.5h17', 'line']]],
};
const appTile = (key, cx, cy, s, rot, trail) => {
  const [color, parts] = TILE_ART[key];
  const name = key[0].toUpperCase() + key.slice(1);
  const g = g7p;
  const x = cx - s / 2, y = cy - s / 2, gs = s * 0.7;
  const els = [rect({ id: `tr7_${key}_bg`, name: `Tile, ${key}`, x, y, w: s, h: s, radius: Math.round(s * 0.27), fill: color, shadow: SH(0.24, 20, 44), group: g })];
  parts.forEach(([d, kind], i) => els.push(vec({
    id: `tr7_${key}_glyph_${i + 1}`, name: kind === 'fill' ? `${name} icon` : `${name} icon lines`, path: d, viewBox: '0 0 32 32',
    fill: kind === 'fill' ? WHITE : color, ...(kind === 'line' ? { strokeOnly: true, baseStroke: 4, sw: Math.round(s * 0.03) } : {}),
    x: cx - gs / 2, y: cy - gs / 2, w: gs, h: gs, group: g,
  })));
  const spun = spin(els, cx, cy, rot);
  // three speed lines behind the tile, pointing back the way it came
  const [tx, ty] = trail, L = 120;
  const a = Math.atan2(ty, tx), n = [-Math.sin(a), Math.cos(a)];
  const start = (k) => [cx + tx * s * 0.72 + n[0] * k * 46, cy + ty * s * 0.72 + n[1] * k * 46];
  const segs = [-1, 0, 1].map((k) => { const [sx, sy] = start(k); const len = k === 0 ? L : L * 0.7; return [[sx, sy], [sx + tx * len, sy + ty * len]]; });
  const xs = segs.flat().map((p) => p[0]), ys = segs.flat().map((p) => p[1]);
  const bx = Math.min(...xs) - 10, by = Math.min(...ys) - 10, bw = Math.max(...xs) - bx + 10, bh = Math.max(...ys) - by + 10;
  // Lines that ran off a side would be cut there, and moved apart from the tile on other screen sizes.
  if (bx < 12 || bx + bw > 1194) throw new Error(`${key} speed lines leave the board (${r1(bx)} to ${r1(bx + bw)})`);
  const path = segs.map(([p, q]) => `M${r1(p[0] - bx)} ${r1(p[1] - by)} L${r1(q[0] - bx)} ${r1(q[1] - by)}`).join(' ');
  spun.unshift(doodle({ id: `tr7_${key}_trail`, name: `Speed lines, ${key}`, path, x: r1(bx), y: r1(by), w: r1(bw), h: r1(bh), sw: 9, group: g }));
  return spun;
};
const n2 = (x, y) => { const l = Math.hypot(x, y); return [x / l, y / l]; };
const b7 = board({
  id: 'tickrow_7', name: 'Works with your apps', bg: BG,
  elements: [
    headline('tr7_title', g7h, 'Works with\nyour apps.', { size: 190, align: 'right', y: 140 }),
    device({ id: 'tr7_phone', name: 'Phone', x: 243, y: 1200, w: 720, h: phoneH(720), src: screen('detail'), frameColor: DARK_FRAME, shadow: SH(0.24, 40, 90), group: g7p }),
    ...appTile('chat', 140, 1330, 230, -12, n2(-0.25, -1)),
    ...appTile('docs', 1010, 1060, 230, 10, n2(0.3, -1)),
    ...appTile('mail', 180, 2040, 220, 8, n2(-0.3, 1)),
    ...appTile('calendar', 1030, 1790, 220, -9, n2(0.3, 1)),
  ],
});

writeTemplate('tickrow-tasks', {
  id: 'template_tickrow_tasks',
  name: 'Tickrow Tasks',
  description:
    'App Store & Play Store screenshots for a to-do list, task manager, planner, habit tracker or productivity app. Bold Anton headlines on pale grey with hand-drawn doodles, a red-haired cartoon student who goes from worried to thumbs up, a lime check badge, a big black phone that runs from the second board onto the first, and dark task cards, toggle pills and home screen widgets made of shapes and text. A light and a dark phone sit under a big cartoon eye that crosses into the last board, where generic app tiles fly in. The student and the glove are pictures from the Images palette and the phone screens are pictures; task names, dates, counts and the quote are samples.',
  previewImage: '/data/projects/previews/tickrow-tasks.jpg',
  timestamp: '2026-12-06T00:00:00.000Z',
  projectData: [b1, b2, b3, b4, b5, b6, b7],
});
