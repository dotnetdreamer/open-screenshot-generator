// Bluffjam demo screens: the game lobby, a question with its answers, and the leaderboard.
// Every name, score, question and timer on them is made up; the characters, buttons, badges
// and the diamond floor are drawn here.
//
// The lobby shows on the 3D phone that runs across boards 1 and 2. Its parts follow the
// reference's screen as seen through that phone's fitted pose (the reference board's pixels
// mapped back onto the screen): the menu and bell buttons in the top corners, a big game
// cabinet with a screen and two buttons, and a line under it. The bubble on top sits a little
// lower than the reference's, below the phone's camera island. The question screen keeps the
// reference's top bar, question card and answer list at the reference's heights; the
// leaderboard's list sits where the reference's last board shows its first rows.
const path = require('path');
const { page, ROOT } = require('./common');
const OUT = (n) => path.resolve(ROOT, 'public/data/projects', `bluffjam-trivia-screen-${n}.jpg`);

const INK = '#0B0B22';
const CSS = `
body{font-family:'Fredoka',sans-serif;color:#fff;background:#0A1670}
.abs{position:absolute}
.lil{font-family:'Lilita One',sans-serif;letter-spacing:.02em}
/* a chunky button: a black outline, a lighter face and a darker foot */
.chunk{position:absolute;border:3px solid ${INK};border-radius:12px;box-shadow:inset 0 -6px 0 rgba(0,0,0,.22),inset 0 3px 0 rgba(255,255,255,.35),0 3px 0 ${INK}}
.ink-text{text-shadow:0 2px 0 ${INK},2px 0 0 ${INK},-2px 0 0 ${INK},0 -2px 0 ${INK},2px 2px 0 ${INK},-2px 2px 0 ${INK},2px -2px 0 ${INK},-2px -2px 0 ${INK},0 4px 0 ${INK}}
`;

// The floor of every screen: navy diamonds 44 px wide (the board's own pattern at the screen's
// scale) with darker joints, lit from the middle. base and tile change the two blues; top is how
// dark the shade along the screen's top edge starts and reach how far down it fades out (a share
// of the screen's height).
const floor = (glowY = 400, glow = 'rgba(64,120,255,.55)', base = '#0B1A86', tile = '#1027A6', top = 0.55, reach = 0.3) => `
<svg class="abs" style="left:0;top:0" width="402" height="874" viewBox="0 0 402 874">
  <defs>
    <pattern id="dia" width="44" height="44" patternUnits="userSpaceOnUse" patternTransform="translate(10 6)">
      <rect width="44" height="44" fill="${base}"/>
      <path d="M22 1.5L42.5 22L22 42.5L1.5 22Z" fill="${tile}"/>
      <path d="M22 4L40 22" stroke="rgba(255,255,255,.07)" stroke-width="2"/>
    </pattern>
    <radialGradient id="lit" cx="0.5" cy="${glowY / 874}" r="0.62">
      <stop offset="0" stop-color="${glow}"/><stop offset="1" stop-color="rgba(10,20,110,0)"/>
    </radialGradient>
    <linearGradient id="dim" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="rgba(0,4,60,${top})"/><stop offset="${reach}" stop-color="rgba(0,4,60,0)"/><stop offset=".8" stop-color="rgba(0,4,60,0)"/><stop offset="1" stop-color="rgba(0,4,60,.6)"/></linearGradient>
  </defs>
  <rect width="402" height="874" fill="url(#dia)"/>
  <rect width="402" height="874" fill="url(#lit)"/>
  <rect width="402" height="874" fill="url(#dim)"/>
</svg>`;

// The question screen's floor: one even royal blue under the same diamond weave, darkened
// toward the sides and the top by an oval shade, the way the reference's quiz screen is lit
// (bright from the question card down to the answers, near navy at the screen's edges). The
// stops are the shade's strength from the middle out; the blues, the tiles' size (43 by 46.6)
// and where they fall were read off the reference.
const quizFloor = () => `
<svg class="abs" style="left:0;top:0" width="402" height="874" viewBox="0 0 402 874">
  <defs>
    <pattern id="dia" width="43" height="46.6" patternUnits="userSpaceOnUse" patternTransform="translate(20.5 10.1)">
      <rect width="43" height="46.6" fill="#0E1ACA"/>
      <path d="M21.5 1.6L41.5 23.3L21.5 45L1.5 23.3Z" fill="#2431E0"/>
      <path d="M21.5 4.2L39.2 23.3" stroke="rgba(255,255,255,.07)" stroke-width="2"/>
    </pattern>
    <radialGradient id="shade" gradientUnits="userSpaceOnUse" cx="201" cy="230" r="205" gradientTransform="translate(201 230) scale(1 1.4) translate(-201 -230)">
      <stop offset=".36" stop-color="#000432" stop-opacity="0"/>
      <stop offset=".5" stop-color="#000432" stop-opacity=".12"/>
      <stop offset=".65" stop-color="#000432" stop-opacity=".32"/>
      <stop offset=".8" stop-color="#000432" stop-opacity=".5"/>
      <stop offset=".95" stop-color="#000432" stop-opacity=".7"/>
      <stop offset="1" stop-color="#000432" stop-opacity=".78"/>
    </radialGradient>
  </defs>
  <rect width="402" height="874" fill="url(#dia)"/>
  <rect width="402" height="874" fill="url(#shade)"/>
</svg>`;

// Square icon buttons for the top corners: dark slate, outlined, with a white glyph.
const GLYPH = {
  menu: '<path d="M8 10h16M8 16h16M8 22h16" stroke="#fff" stroke-width="3.6" stroke-linecap="round"/>',
  bell: '<path d="M16 7.5c-3.6 0-6 2.7-6 6.3v3.6l-2 3.1h16l-2-3.1v-3.6c0-3.6-2.4-6.3-6-6.3z" fill="#fff"/><circle cx="16" cy="23.2" r="2.4" fill="#fff"/>',
  back: '<path d="M19 8l-8 8 8 8" stroke="#fff" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round" fill="none"/>',
};
const iconBtn = (x, y, glyph, s = 40) => `<div class="chunk" style="left:${x}px;top:${y}px;width:${s}px;height:${s - 2}px;background:#343A57;border-radius:10px;display:flex;align-items:center;justify-content:center"><svg width="${s - 8}" height="${s - 8}" viewBox="0 0 32 32">${GLYPH[glyph]}</svg></div>`;

// ---------------------------------------------------------------- characters
// Two bluffers made of speech bubbles, thick ink outlines and flat colour. Fib has a stuck-on
// mustache and a sly grin; Huh squints, one brow up, sure somebody is lying.
const fib = (x, y, s, turn) => `
<svg class="abs" style="left:${x}px;top:${y}px;transform:rotate(${turn}deg)" width="${s}" height="${s}" viewBox="0 0 120 120">
  <path d="M22 14h76a14 14 0 0 1 14 14v50a14 14 0 0 1-14 14H58l-20 18 4-18H22A14 14 0 0 1 8 78V28A14 14 0 0 1 22 14z" fill="#8FE3C4" stroke="${INK}" stroke-width="5" stroke-linejoin="round"/>
  <path d="M16 30a10 10 0 0 1 10-9h18" stroke="#fff" stroke-opacity=".55" stroke-width="4" stroke-linecap="round" fill="none"/>
  <rect x="22" y="28" width="76" height="46" rx="10" fill="#22283E" stroke="${INK}" stroke-width="4"/>
  <ellipse cx="45" cy="46" rx="9" ry="10" fill="#fff"/><ellipse cx="76" cy="46" rx="9" ry="10" fill="#fff"/>
  <circle cx="48" cy="48" r="4.6" fill="${INK}"/><circle cx="79" cy="48" r="4.6" fill="${INK}"/>
  <path d="M36 34l16 3M85 33l-14 4" stroke="#fff" stroke-width="3.4" stroke-linecap="round"/>
  <path d="M42 63c4 6 32 6 38 -2" stroke="#fff" stroke-width="3.4" fill="none" stroke-linecap="round"/>
  <path d="M60 60c-6-7-20-6-24 2c6-2 12 0 16 4c2-3 5-5 8-6c3 1 6 3 8 6c4-4 10-6 16-4c-4-8-18-9-24-2z" fill="#7A4A2A" stroke="${INK}" stroke-width="2.6" stroke-linejoin="round"/>
</svg>`;
const huh = (x, y, s, turn) => `
<svg class="abs" style="left:${x}px;top:${y}px;transform:rotate(${turn}deg)" width="${s}" height="${s}" viewBox="0 0 120 120">
  <path d="M60 12c27 0 48 17 48 40s-21 40-48 40c-6 0-12-1-17-2L22 104l6-18C17 79 12 66 12 52 12 29 33 12 60 12z" fill="#FFB3CF" stroke="${INK}" stroke-width="5" stroke-linejoin="round"/>
  <path d="M26 40c4-10 14-17 26-19" stroke="#fff" stroke-opacity=".6" stroke-width="4" stroke-linecap="round" fill="none"/>
  <path d="M36 50c5-3 12-3 17 0M68 50c5-3 12-3 17 0" stroke="${INK}" stroke-width="4" stroke-linecap="round" fill="none"/>
  <path d="M38 41l14-4M70 33l14 6" stroke="${INK}" stroke-width="4" stroke-linecap="round"/>
  <path d="M52 70c5-3 12-3 17 1" stroke="${INK}" stroke-width="4" stroke-linecap="round" fill="none"/>
  <circle cx="36" cy="62" r="5" fill="#FF7FA8" opacity=".8"/><circle cx="86" cy="62" r="5" fill="#FF7FA8" opacity=".8"/>
  <path d="M88 14l6-8 4 10 9-4-4 10" fill="#FFD23F" stroke="${INK}" stroke-width="3" stroke-linejoin="round"/>
</svg>`;
// a little 3D star with an ink outline, for screen corners
const star = (x, y, s, turn = 0) => `<svg class="abs" style="left:${x}px;top:${y}px;transform:rotate(${turn}deg)" width="${s}" height="${s}" viewBox="0 0 40 40"><path d="M20 4.5l4.6 9.6 10.4 1.3-7.6 7.2 2 10.4L20 28l-9.4 5 2-10.4L5 15.4l10.4-1.3z" fill="#E59A0C" stroke="${INK}" stroke-width="3" stroke-linejoin="round" transform="translate(0 2.5)"/><path d="M20 4.5l4.6 9.6 10.4 1.3-7.6 7.2 2 10.4L20 28l-9.4 5 2-10.4L5 15.4l10.4-1.3z" fill="#FFD43B" stroke="${INK}" stroke-width="3" stroke-linejoin="round"/></svg>`;

// rays from a point, for the cabinet's screen
const rays = (w, h, cx, cy, n, c) => {
  let d = '';
  for (let i = 0; i < n; i++) {
    const a0 = (i / n) * Math.PI * 2, a1 = a0 + Math.PI / n, R = 600;
    d += `M${cx} ${cy}L${(cx + R * Math.cos(a0)).toFixed(1)} ${(cy + R * Math.sin(a0)).toFixed(1)}L${(cx + R * Math.cos(a1)).toFixed(1)} ${(cy + R * Math.sin(a1)).toFixed(1)}Z`;
  }
  return `<svg class="abs" style="left:0;top:0" width="${w}" height="${h}"><path d="${d}" fill="${c}"/></svg>`;
};

const SCREENS = {};

// ================================================================ lobby (boards 1 and 2)
SCREENS.lobby = {
  out: OUT('lobby'),
  html: () => page(CSS + `
.bubble{position:absolute;left:50%;top:56px;transform:translateX(-50%);background:${INK};border-radius:14px;padding:7px 16px 6px;font:17px 'Lilita One';letter-spacing:.04em;white-space:nowrap}
.bubble:after{content:'';position:absolute;left:50%;bottom:-7px;margin-left:-7px;border:7px solid transparent;border-bottom:0;border-top-color:${INK}}
.shelf{position:absolute;left:32px;top:96px;width:338px;height:62px;background:#2A3456;border:3px solid ${INK};border-radius:14px 14px 0 0;box-shadow:inset 0 4px 0 rgba(255,255,255,.12)}
.shelf i{position:absolute;left:22px;right:22px;top:16px;height:12px;border-radius:6px;background:#1A2240}
.cab{position:absolute;left:10px;top:135px;width:382px;height:488px;background:#1E5BEA;border:3px solid ${INK};border-radius:18px;box-shadow:inset 0 5px 0 rgba(255,255,255,.28),inset 0 -8px 0 rgba(0,0,0,.25),0 5px 0 ${INK}}
.dots{position:absolute;top:22px;display:grid;grid-template-columns:repeat(4,8px);gap:5px}
.dots b{width:8px;height:8px;border-radius:50%;background:#0B2E9A;box-shadow:inset 0 2px 0 rgba(0,0,0,.35)}
.logo{position:absolute;left:0;right:0;top:12px;text-align:center;font:30px 'Lilita One';letter-spacing:.03em;color:#174BC9;text-shadow:0 2px 0 rgba(255,255,255,.25),0 -2px 0 rgba(0,0,0,.25)}
.tv{position:absolute;left:10px;top:69px;width:362px;height:268px;border:5px solid ${INK};border-radius:12px;background:#2C86E6;overflow:hidden;box-shadow:inset 0 0 0 4px rgba(255,255,255,.12)}
.big{position:absolute;font:74px 'Lilita One';color:#fff;letter-spacing:-.02em;transform:rotate(-8deg)}
.btn{position:absolute;top:348px;height:52px;display:flex;align-items:center;justify-content:center;font:21px 'Lilita One';letter-spacing:.04em}
.cont{position:absolute;left:0;right:0;top:430px;text-align:center;font:600 13px 'Fredoka';color:rgba(210,224,255,.75)}
.streak{position:absolute;left:28px;right:28px;top:648px;height:64px;border-radius:16px;background:rgba(10,16,80,.65);border:3px solid ${INK};display:flex;align-items:center;gap:12px;padding:0 16px;font:600 15px 'Fredoka'}
.streak b{font:22px 'Lilita One';color:#FFD43B;letter-spacing:.03em}
`, `
${floor(420, undefined, undefined, undefined, 0.97, 0.45)}
${iconBtn(20, 14, 'menu')}
${iconBtn(342, 14, 'bell')}
<div class="bubble">PICK A GAME</div>
<div class="shelf"><i></i></div>
<div class="cab">
  <div class="dots" style="left:22px">${'<b></b>'.repeat(8)}</div>
  <div class="dots" style="right:22px">${'<b></b>'.repeat(8)}</div>
  <div class="logo">BLUFFJAM</div>
  <div class="tv">
    ${rays(362, 268, 181, 150, 14, 'rgba(255,255,255,.13)')}
    ${fib(18, 40, 150, -9)}
    ${huh(178, 30, 150, 8)}
    <div class="big ink-text" style="left:118px;top:150px">?!</div>
    ${star(320, 22, 26, 12)}${star(14, 200, 22, -10)}
  </div>
  <div class="btn chunk" style="left:10px;width:178px;background:#FFC928;color:#fff"><span class="ink-text">HOST GAME</span></div>
  <div class="btn chunk" style="left:196px;width:176px;background:#FF4F6E;color:#fff"><span class="ink-text">JOIN GAME</span></div>
  <div class="cont">Pick up your last game</div>
</div>
${star(2, 520, 30, -14)}
<div class="streak"><b>7</b><span>day streak! Play tonight to keep it</span></div>
`),
};

// ================================================================ question (board 3)
// The phone is flat on board 3: 1069 wide at (61, 750), so a CSS px is 2.51 board px and the
// screen starts at (91, 776). The reference's parts, mapped back to CSS px: menu and bell buttons
// at x 34 and 338, y 20 to 51; two counters at x 129 and 244, y 28 to 52, with the round timer
// badge between them centred at x 213; the question card's white rim at x 35.5 to 367.5, y 128.4
// to 214.5, thicker at the foot, with two lines of words 14 px apart; the "pick" tab at y 345 to
// 362; then a list as wide as the screen from y 366, its answer rows 370 wide from x 14, light
// grey with a blue-grey lip, 60 tall with their outline, the first at y 381 and one every 67.7 px.
const ANSWERS = ['Atlantic', 'Pacific', 'Indian', 'Arctic', 'Southern', 'Caspian'];
SCREENS.quiz = {
  out: OUT('quiz'),
  html: () => page(CSS + `
.pillc{position:absolute;top:25px;height:28px;padding:0 14px;display:flex;align-items:center;justify-content:center;background:#2B3352;border:3px solid ${INK};border-radius:9px;font:16px 'Lilita One';letter-spacing:.04em;color:#D8E0FF}
.badge{position:absolute;left:183px;top:6px;width:60px;height:60px;border-radius:50%;background:#E8354E;border:4px solid ${INK};box-shadow:inset 0 -5px 0 rgba(0,0,0,.25),0 3px 0 ${INK};display:flex;align-items:center;justify-content:center}
.q{position:absolute;left:35.5px;top:128.4px;width:332px;height:86px;border-radius:12px;background:#E8455E;border:4px solid #F7F3EE;border-bottom-width:7.5px;outline:3px solid ${INK};display:flex;align-items:center;justify-content:center;text-align:center;font:14.5px/0.985 'Lilita One';letter-spacing:.045em;padding:0 22px;overflow:hidden}
.q .ht{position:absolute;right:-14px;top:-10px;width:150px;height:110px;opacity:.22;background:radial-gradient(circle,#fff 2.2px,transparent 2.6px) 0 0/12px 12px}
.tab{position:absolute;left:50%;top:342px;transform:translateX(-50%);padding:6px 14px 5px;background:#F3EFE8;border:3px solid ${INK};border-bottom:0;border-radius:10px 10px 0 0;font:11px 'Lilita One';letter-spacing:.08em;color:#1C2140}
.list{position:absolute;left:-4px;top:364px;width:410px;height:560px;background:#1F63F0;border:3px solid ${INK};border-radius:14px;box-shadow:inset 0 4px 0 rgba(255,255,255,.25)}
.ans{position:absolute;left:15px;width:370px;height:60px;border-radius:11px;background:#DBDBDA;border:3px solid ${INK};box-shadow:inset 0 -9px 0 #818FAE;display:flex;align-items:center;justify-content:center;font:15px 'Lilita One';letter-spacing:.03em;color:#232842}
.ans.ok{background:#7BE03A;box-shadow:inset 0 -9px 0 #4FB01E;color:#173A08}
`, `
${quizFloor()}
${iconBtn(34, 18, 'menu', 37)}
<div class="pillc" style="left:124px;width:66px">3/5</div>
<div class="badge"><svg width="36" height="36" viewBox="0 0 30 30"><circle cx="15" cy="16" r="10" fill="#fff" stroke="${INK}" stroke-width="2.4"/><path d="M15 9.5v7l4.5 3" stroke="${INK}" stroke-width="2.8" stroke-linecap="round" fill="none"/><rect x="12" y="2" width="6" height="4" rx="1.5" fill="#fff" stroke="${INK}" stroke-width="2"/></svg></div>
<div class="pillc" style="left:237px;width:66px">0:12</div>
${iconBtn(338, 18, 'bell', 37)}
<div class="q"><div class="ht"></div><span class="ink-text">Which ocean is the biggest<br>one on planet Earth?</span></div>
<div class="tab">PICK THE REAL ONE</div>
<div class="list">
  ${ANSWERS.map((a, i) => `<div class="ans${i === 1 ? ' ok' : ''}" style="top:${14 + i * 67.7}px">${a}</div>`).join('')}
</div>
`),
};

// ================================================================ leaderboard (board 5)
// The phone on board 5 is 1186 wide at (10, 560): a CSS px is 2.785 board px, the screen starts
// at (43, 589). The list card's header, gold first row and the next rows sit where the
// reference board shows its own (header from board y 1840, rows 200 px tall from 2010).
const ROWS = [['Maya', 2480, '#FFD43B'], ['Theo', 2135, '#F3EFE8'], ['Priya', 1990, '#F3EFE8'], ['Sam', 1720, '#F3EFE8'], ['Lena', 1405, '#F3EFE8']];
const face = (c, s) => `<svg width="${s}" height="${s}" viewBox="0 0 40 40"><circle cx="20" cy="20" r="18" fill="${c}" stroke="${INK}" stroke-width="3"/><circle cx="14" cy="18" r="2.6" fill="${INK}"/><circle cx="26" cy="18" r="2.6" fill="${INK}"/><path d="M13 25c4 4 10 4 14 0" stroke="${INK}" stroke-width="2.6" fill="none" stroke-linecap="round"/></svg>`;
SCREENS.leaders = {
  out: OUT('leaders'),
  html: () => page(CSS + `
.title{position:absolute;left:0;right:0;top:62px;text-align:center;font:30px 'Lilita One';letter-spacing:.03em}
.seg{position:absolute;left:60px;right:60px;top:112px;height:40px;border-radius:12px;background:#0A1260;border:3px solid ${INK};display:flex;padding:3px;gap:3px}
.seg span{flex:1;border-radius:8px;display:flex;align-items:center;justify-content:center;font:15px 'Lilita One';letter-spacing:.04em;color:#9FB0F0}
.seg span.on{background:#FFC928;color:#fff}
.pod{position:absolute;bottom:0;display:flex;flex-direction:column;align-items:center}
.step{width:100px;border:3px solid ${INK};border-bottom:0;border-radius:12px 12px 0 0;display:flex;justify-content:center;padding-top:8px;font:34px 'Lilita One';box-shadow:inset 0 4px 0 rgba(255,255,255,.3)}
.who{font:16px 'Lilita One';letter-spacing:.03em;margin:6px 0 2px}
.pts{font:600 13px 'Fredoka';color:#C9D4FF;margin-bottom:8px}
.card{position:absolute;left:4px;right:4px;top:448px;bottom:-20px;border:3px solid ${INK};border-radius:14px;background:#F3EFE8;overflow:hidden}
.head{height:60px;background:#48508A;border-bottom:3px solid ${INK};display:flex;align-items:center;padding:0 18px;font:17px 'Lilita One';letter-spacing:.05em;color:#E4E8FF}
.head span{margin-left:auto}
.row{height:71px;border-bottom:3px solid #D5CEC2;display:flex;align-items:center;gap:12px;padding:0 16px 0 18px;color:#232842}
.rank{width:34px;height:34px;border-radius:9px;border:3px solid #6B6F86;display:flex;align-items:center;justify-content:center;font:18px 'Lilita One';color:#4A4F68;background:#FBF8F3}
.row.gold .rank{border-color:#B48A00;background:#FFE27A;color:#7A5A00}
.nm{display:flex;flex-direction:column;gap:5px;flex:1}
.nm b{font:16px 'Lilita One';letter-spacing:.03em}
.bar{height:11px;border-radius:6px;background:#D9D2C6;border:2px solid #A9A296;overflow:hidden}
.bar i{display:block;height:100%;background:#4F8BFF}
.sc{font:18px 'Lilita One';letter-spacing:.02em}
`, `
${floor(300, 'rgba(150,205,255,.35)', '#2A6FD8', '#3380E6')}
${iconBtn(18, 14, 'back', 36)}
<div class="title ink-text">LEADERBOARD</div>
<div class="seg"><span class="on ink-text">TONIGHT</span><span>ALL TIME</span></div>
<div class="abs" style="left:0;right:0;top:170px;height:262px">
  <div class="pod" style="left:30px">${face('#FFB3CF', 52)}<div class="who">Theo</div><div class="pts">2,135</div><div class="step" style="height:88px;background:#C9D2E8;color:#5A6386">2</div></div>
  <div class="pod" style="left:151px"><svg width="46" height="30" viewBox="0 0 46 30"><path d="M4 26L2 6l12 9 9-13 9 13 12-9-2 20z" fill="#FFD43B" stroke="${INK}" stroke-width="3" stroke-linejoin="round"/></svg>${face('#8FE3C4', 62)}<div class="who">Maya</div><div class="pts">2,480</div><div class="step" style="height:118px;background:#FFC928;color:#fff"><span class="ink-text">1</span></div></div>
  <div class="pod" style="left:272px">${face('#FFD8A8', 52)}<div class="who">Priya</div><div class="pts">1,990</div><div class="step" style="height:68px;background:#E8B38C;color:#7A4A2A">3</div></div>
</div>
<div class="card">
  <div class="head">PLAYER<span>POINTS</span></div>
  ${ROWS.map(([n, p, c], i) => `<div class="row${i === 0 ? ' gold' : ''}" style="background:${c}"><div class="rank">${i + 1}</div><div class="nm"><b>${n}</b><div class="bar"><i style="width:${Math.round((p / 2600) * 100)}%"></i></div></div><div class="sc">${p.toLocaleString('en-US')}</div></div>`).join('')}
</div>
`),
};

module.exports = { SCREENS };
