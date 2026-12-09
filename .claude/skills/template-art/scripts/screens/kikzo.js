// Kikzo demo screens: a football quiz game (dark pitch UI, lime accents, Oswald and Anton).
const path = require('path');
const { img, statusBar, homeIndicator, page, ROOT } = require('./common');
const OUT = (n) => path.resolve(ROOT, 'public/data/projects', `kikzo-screen-${n}.png`);
const player = (n) => img(`elements/images/mascots/mascot-footballer-${n}.png`);
const coinImg = img('elements/images/objects/object-coin.png');
// Oswald and Anton are this app's faces; loading them here leaves the shared FONTS (and older screens) alone.
const SPORT = '<link href="https://fonts.googleapis.com/css2?family=Anton&family=Oswald:wght@500;600;700&display=block" rel="stylesheet">';
const pg = (css, body) => page(css, body).replace('</head>', SPORT + '</head>');

const CSS = `
:root{--bg:#0C120E;--card:#161E19;--card2:#1E2822;--line:#28352C;--lime:#B8FF3C;--lime2:#8EDB1F;--red:#FF4D4D;--gold:#FFC83D;--blue:#3B7BFF;--muted:#8C9A90}
body{background:radial-gradient(120% 70% at 50% 0%,#15301F 0%,#0C120E 60%);font-family:'Inter Tight',sans-serif;color:#fff}
.card{background:var(--card);border:1px solid var(--line);border-radius:20px}
.pill{display:inline-flex;align-items:center;gap:6px;height:34px;padding:0 12px;border-radius:999px;background:var(--card2);border:1px solid var(--line);font-family:'Oswald',sans-serif;font-weight:600;font-size:15px}
.pill img{width:22px;height:22px}
.ib{width:42px;height:42px;border-radius:50%;background:var(--card2);border:1px solid var(--line);display:flex;align-items:center;justify-content:center}
.btn{display:flex;align-items:center;justify-content:center;gap:8px;height:58px;border-radius:18px;background:linear-gradient(180deg,#C8FF5A,#8EDB1F);color:#0B110D;font-family:'Oswald',sans-serif;font-weight:700;font-size:20px;letter-spacing:1px;box-shadow:0 8px 24px rgba(142,219,31,.35)}
.av{position:relative;border-radius:50%;overflow:hidden;flex:none}
.av img{position:absolute;left:50%;transform:translateX(-50%)}
`;
const I = {
  x: '<svg width="16" height="16" viewBox="0 0 16 16"><path d="M3.5 3.5l9 9M12.5 3.5l-9 9" stroke="#fff" stroke-width="2.2" stroke-linecap="round"/></svg>',
  back: '<svg width="20" height="20" viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7" fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  gear: '<svg width="20" height="20" viewBox="0 0 24 24"><path d="M12 8.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7zm8.4 4.6-.1-2.2 2-1.6-2-3.4-2.4.9-1.9-1.1L15.6 3h-4l-.4 2.6-1.9 1.1-2.4-.9-2 3.4 2 1.6v2.2l-2 1.6 2 3.4 2.4-.9 1.9 1.1.4 2.6h4l.4-2.6 1.9-1.1 2.4.9 2-3.4z" fill="none" stroke="#8C9A90" stroke-width="1.8" stroke-linejoin="round"/></svg>',
  heart: (c = '#FF4D4D') => `<svg width="18" height="18" viewBox="0 0 24 24"><path d="M12 21s-7.5-4.6-9.6-9.3C.9 8.2 3.1 4.5 6.8 4.5c2.1 0 3.6 1.2 5.2 3 1.6-1.8 3.1-3 5.2-3 3.7 0 5.9 3.7 4.4 7.2C19.5 16.4 12 21 12 21z" fill="${c}"/></svg>`,
  flame: (s = 22) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24"><path d="M12 2c1 4 5 5.5 5 11a5 5 0 0 1-10 0c0-2.4 1.2-4 2.6-5.3.2 1.7 1 2.8 2.2 3.3C11.4 8 11 5 12 2z" fill="#FF8A1F"/><path d="M12 12.5c.5 1.8 2.4 2.4 2.4 4.6a2.4 2.4 0 0 1-4.8 0c0-1.3.7-2 1.4-2.6.1.8.5 1.2 1 1.4-.3-1.3-.2-2.3 0-3.4z" fill="#FFD84A"/></svg>`,
  check: (c = '#0B110D', s = 16) => `<svg width="${s}" height="${s}" viewBox="0 0 16 16"><path d="M3.5 8.5l3 3 6-7" fill="none" stroke="${c}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  lock: '<svg width="20" height="20" viewBox="0 0 24 24"><rect x="5" y="10" width="14" height="11" rx="3" fill="#5D6B61"/><path d="M8 10V7.5a4 4 0 0 1 8 0V10" fill="none" stroke="#5D6B61" stroke-width="2.4"/></svg>',
  shield: '<svg width="26" height="26" viewBox="0 0 24 24"><path d="M12 2.5 20 5.5v6c0 5-3.5 8.6-8 10-4.5-1.4-8-5-8-10v-6z" fill="#2FD16B"/><path d="M12 7.5v8M8 11.5h8" stroke="#fff" stroke-width="2.6" stroke-linecap="round"/></svg>',
  bulb: '<svg width="24" height="24" viewBox="0 0 24 24"><path d="M12 3a6.5 6.5 0 0 0-3.8 11.8c.5.4.8 1 .8 1.6V18h6v-1.6c0-.6.3-1.2.8-1.6A6.5 6.5 0 0 0 12 3z" fill="#FFC83D"/><rect x="9" y="19" width="6" height="2.4" rx="1.2" fill="#FFC83D"/></svg>',
  skip: '<svg width="24" height="24" viewBox="0 0 24 24"><path d="M5 5.5v13l9-6.5zM15 5.5h3.5v13H15z" fill="#B8FF3C"/></svg>',
  crown: '<svg width="30" height="22" viewBox="0 0 30 22"><path d="M2 6l6.5 6L15 2l6.5 10L28 6l-2.5 14h-21z" fill="#FFC83D"/></svg>',
  trophy: (c = '#FFC83D') => `<svg width="20" height="20" viewBox="0 0 24 24"><path d="M7 3h10v5a5 5 0 0 1-10 0z" fill="${c}"/><path d="M7 5H3.5a3.5 3.5 0 0 0 4 4M17 5h3.5a3.5 3.5 0 0 1-4 4" fill="none" stroke="${c}" stroke-width="2"/><rect x="10.5" y="12.5" width="3" height="4.5" fill="${c}"/><rect x="7" y="17" width="10" height="3.5" rx="1.2" fill="${c}"/></svg>`,
  ball: '<svg width="20" height="20" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" fill="#fff"/><path d="M12 7.2l3.6 2.6-1.4 4.3H9.8L8.4 9.8z" fill="#0B110D"/><path d="M12 2v5.2M15.6 9.8l5-1.6M14.2 14.1l3 4.3M9.8 14.1l-3 4.3M8.4 9.8l-5-1.6" stroke="#0B110D" stroke-width="1.3"/></svg>',
};
// Where each player's face is in its picture (fractions of width and height) and the picture's aspect.
const FACE = { ready: [0.52, 0.27, 523 / 1200], rival: [0.5, 0.29, 578 / 1200], 'rival-wave': [0.57, 0.29, 669 / 1200], point: [0.63, 0.26, 696 / 1200] };
// A round avatar showing the face of one of the 3D players; k is the picture's height in circle sizes.
const avatar = (file, size, bg, o = {}) => {
  const [fx, fy, aspect] = FACE[file];
  const h = size * (o.k || 2.3), w = h * aspect;
  return `<div class="av" style="width:${size}px;height:${size}px;background:${bg};${o.ring ? `box-shadow:0 0 0 3px ${o.ring};` : ''}"><img src="${player(file)}" style="height:${h.toFixed(1)}px;left:${(size / 2 - fx * w).toFixed(1)}px;top:${(size * 0.54 - fy * h).toFixed(1)}px;transform:none"></div>`;
};

const SCREENS = {};

// ------------------------------------------------------------- 1 a quiz question
const ans = (k, v, state) => `<div class="an-row ${state || ''}"><span class="k">${k}</span><b>${v}</b>${state === 'ok' ? `<i>${I.check()}</i>` : ''}</div>`;
SCREENS.quiz = {
  out: OUT('quiz'),
  html: () => pg(CSS + `
.top{position:absolute;top:58px;left:16px;right:16px;display:flex;align-items:center;gap:10px}
.segs{flex:1;display:flex;gap:4px}
.segs i{flex:1;height:7px;border-radius:4px;background:#26332A}
.segs i.on{background:var(--lime)}
.meta{position:absolute;top:118px;left:16px;right:16px;display:flex;align-items:center;gap:8px}
.lvl{height:32px;padding:0 12px;border-radius:10px;border:1.5px solid var(--lime);color:var(--lime);font-family:'Oswald',sans-serif;font-weight:600;font-size:15px;display:flex;align-items:center;letter-spacing:.5px}
.hard{height:32px;padding:0 10px;border-radius:10px;background:rgba(255,77,77,.16);color:#FF7A7A;font-family:'Oswald',sans-serif;font-weight:600;font-size:14px;display:flex;align-items:center;letter-spacing:.5px}
.timer{margin-left:auto;display:flex;align-items:center;gap:8px;font-family:'Oswald',sans-serif;font-weight:600;font-size:20px}
.q{position:absolute;top:172px;left:16px;right:16px;padding:20px 20px 22px}
.q small{display:flex;align-items:center;gap:6px;font-size:13px;font-weight:600;color:var(--muted);text-transform:uppercase;letter-spacing:1px}
.q h2{margin:10px 0 0;font-family:'Oswald',sans-serif;font-weight:600;font-size:29px;line-height:1.18}
.answers{position:absolute;top:366px;left:16px;right:16px;display:flex;flex-direction:column;gap:12px}
.an-row{height:66px;border-radius:18px;background:var(--card);border:1.5px solid var(--line);display:flex;align-items:center;gap:14px;padding:0 16px}
.an-row .k{width:34px;height:34px;border-radius:10px;background:var(--card2);display:flex;align-items:center;justify-content:center;font-family:'Oswald',sans-serif;font-weight:600;font-size:16px;color:var(--muted)}
.an-row b{font-family:'Oswald',sans-serif;font-weight:600;font-size:22px}
.an-row.ok{background:linear-gradient(180deg,#C8FF5A,#8EDB1F);border-color:#C8FF5A;color:#0B110D;box-shadow:0 8px 24px rgba(142,219,31,.35)}
.an-row.ok .k{background:rgba(11,17,13,.15);color:#0B110D}
.an-row.ok i{margin-left:auto;width:30px;height:30px;border-radius:50%;background:rgba(11,17,13,.15);display:flex;align-items:center;justify-content:center}
.streak{position:absolute;left:16px;right:16px;bottom:96px;height:70px;display:flex;align-items:center;gap:10px;padding:0 16px}
.streak .x{font-family:'Anton',sans-serif;font-size:30px;color:#FFB23C}
.streak .bar{flex:1;height:10px;border-radius:5px;background:#26332A;overflow:hidden}
.streak .bar i{display:block;width:70%;height:100%;border-radius:5px;background:linear-gradient(90deg,#FF8A1F,#FFC83D)}
.streak .xp{font-family:'Oswald',sans-serif;font-weight:600;font-size:16px;color:var(--lime)}
.skip{position:absolute;right:16px;bottom:34px;display:flex;align-items:center;gap:6px;color:var(--muted);font-family:'Oswald',sans-serif;font-weight:600;font-size:17px}
.hint{position:absolute;left:16px;bottom:34px;display:flex;align-items:center;gap:6px;color:var(--muted);font-family:'Oswald',sans-serif;font-weight:600;font-size:17px}
`, `
${statusBar('#FFFFFF')}
<div class="top"><div class="ib">${I.x}</div><div class="segs">${[1, 1, 1, 1, 0, 0, 0, 0, 0, 0].map((s) => `<i class="${s ? 'on' : ''}"></i>`).join('')}</div><span class="pill"><img src="${coinImg}">12,480</span></div>
<div class="meta"><span class="lvl">LEVEL 212</span><span class="hard">HARD</span><span class="timer"><svg width="30" height="30" viewBox="0 0 30 30"><circle cx="15" cy="15" r="12" fill="none" stroke="#26332A" stroke-width="4"/><circle cx="15" cy="15" r="12" fill="none" stroke="#B8FF3C" stroke-width="4" stroke-linecap="round" stroke-dasharray="${(2 * Math.PI * 12 * 0.6).toFixed(1)} 99" transform="rotate(-90 15 15)"/></svg>0:08</span></div>
<div class="q card"><small>${I.ball} Positions</small><h2>Which shirt number does a goalkeeper usually wear?</h2></div>
<div class="answers">${ans('A', '1', 'ok')}${ans('B', '7')}${ans('C', '9')}${ans('D', '10')}</div>
<div class="streak card">${I.flame(26)}<span class="x">X3</span><div class="bar"><i></i></div><span class="xp">+20 XP</span></div>
<div class="hint">${I.bulb} Hint</div>
<div class="skip">Skip ${I.skip}</div>
${homeIndicator('#FFFFFF')}`),
};

// ------------------------------------------------------------- 2 a duel
SCREENS.duel = {
  out: OUT('duel'),
  html: () => pg(CSS + `
body{background:radial-gradient(90% 60% at 50% 45%,#1C4A2C 0%,#0C120E 70%)}
.t{position:absolute;top:64px;left:0;right:0;text-align:center;font-family:'Anton',sans-serif;font-size:30px;letter-spacing:2px}
.t small{display:block;font-family:'Oswald',sans-serif;font-weight:500;font-size:14px;letter-spacing:1px;color:var(--muted)}
.slash{position:absolute;left:50%;top:150px;width:8px;height:430px;margin-left:-4px;background:linear-gradient(180deg,transparent,rgba(184,255,60,.6),transparent);transform:rotate(14deg)}
.p{position:absolute;top:156px;height:430px}
.p img{height:100%}
.vs{position:absolute;left:0;right:0;top:300px;text-align:center;font-family:'Anton',sans-serif;font-size:88px;color:#fff;text-shadow:0 0 24px rgba(184,255,60,.75),0 6px 0 #0B110D}
.plate{position:absolute;top:606px;width:170px;text-align:center}
.plate b{display:block;font-family:'Oswald',sans-serif;font-weight:700;font-size:22px}
.plate span{display:inline-block;margin-top:6px;height:26px;line-height:26px;padding:0 10px;border-radius:8px;font-family:'Oswald',sans-serif;font-weight:600;font-size:13px}
.found{position:absolute;top:696px;left:0;right:0;text-align:center;font-family:'Oswald',sans-serif;font-weight:600;font-size:22px}
.tip{position:absolute;top:740px;left:50%;transform:translateX(-50%);white-space:nowrap;height:34px;padding:0 14px;border-radius:999px;background:var(--card2);border:1px solid var(--line);display:flex;align-items:center;gap:6px;font-size:13px;font-weight:600;color:var(--muted)}
.tip b{color:#fff}
.go{position:absolute;left:16px;right:16px;bottom:30px;height:40px;display:flex;justify-content:center;align-items:center;gap:8px;font-family:'Oswald',sans-serif;font-weight:600;font-size:16px;color:var(--lime)}
`, `
${statusBar('#FFFFFF')}
<div class="t">DUELS<small>RANKED MATCH</small></div>
<div class="slash"></div>
<div class="p" style="left:-6px"><img src="${player('ready')}"></div>
<div class="p" style="right:-10px"><img src="${player('rival')}"></div>
<div class="vs">VS</div>
<div class="plate" style="left:14px"><b>You</b><span style="background:rgba(59,123,255,.2);color:#7FA8FF">LEVEL 14</span></div>
<div class="plate" style="right:14px"><b>Rico_7</b><span style="background:rgba(255,77,77,.18);color:#FF8A8A">LEVEL 15</span></div>
<div class="found">Opponent found!</div>
<div class="tip">${I.bulb} <b>PRO TIP:</b> faster answers score more</div>
<div class="go">Kick-off in 3</div>
${homeIndicator('#FFFFFF')}`),
};

// ------------------------------------------------------------- 3 the level path
const hex = (x, y, n, state, label) => {
  const s = state === 'now' ? 92 : 78;
  const fill = state === 'now' ? 'url(#gNow)' : state === 'done' ? 'url(#gDone)' : 'url(#gLock)';
  const stroke = state === 'now' ? '#C8FF5A' : state === 'done' ? '#3C5A43' : '#26332A';
  const pts = Array.from({ length: 6 }, (_, i) => { const a = (Math.PI / 3) * i - Math.PI / 2; return `${(s / 2 + (s / 2) * Math.cos(a)).toFixed(1)},${(s / 2 + (s / 2) * Math.sin(a)).toFixed(1)}`; }).join(' ');
  return `<div class="hx ${state}" style="left:${x - s / 2}px;top:${y - s / 2}px;width:${s}px;height:${s}px"><svg width="${s}" height="${s}" viewBox="0 0 ${s} ${s}" style="overflow:visible"><polygon points="${pts}" fill="${fill}" stroke="${stroke}" stroke-width="3" stroke-linejoin="round"/></svg><b>${state === 'lock' ? I.lock : n}</b>${label ? `<em>${label}</em>` : ''}</div>`;
};
const LV = [[201, 140, 213, 'lock'], [201, 262, 212, 'now', 'HARD'], [201, 392, 211, 'done'], [201, 506, 210, 'done'], [201, 620, 209, 'done'], [201, 734, 208, 'done'], [201, 848, 207, 'done']];
SCREENS.levels = {
  out: OUT('levels'),
  html: () => pg(CSS + `
.top{position:absolute;top:58px;left:16px;right:16px;display:flex;align-items:center;gap:8px}
.top .ib{margin-left:auto}
.road{position:absolute;left:197px;top:140px;width:8px;height:760px;border-radius:4px;background:repeating-linear-gradient(180deg,#26332A 0 14px,transparent 14px 24px)}
.hx{position:absolute;display:flex;align-items:center;justify-content:center}
.hx svg{position:absolute;left:0;top:0;filter:drop-shadow(0 6px 10px rgba(0,0,0,.45))}
.hx b{position:relative;font-family:'Anton',sans-serif;font-size:26px;color:#fff}
.hx.now b{font-size:32px;color:#0B110D}
.hx.now svg{filter:drop-shadow(0 0 18px rgba(184,255,60,.65))}
.hx.done b{color:#DDE8DF}
.hx em{position:absolute;bottom:-14px;left:50%;transform:translateX(-50%);height:22px;line-height:22px;padding:0 8px;border-radius:7px;background:var(--red);font-style:normal;font-family:'Oswald',sans-serif;font-weight:700;font-size:12px;letter-spacing:.5px}
.boost{position:absolute;width:64px;height:64px;border-radius:50%;background:var(--card2);border:1.5px solid var(--line);display:flex;align-items:center;justify-content:center;box-shadow:0 8px 18px rgba(0,0,0,.4)}
.boost i{position:absolute;right:-4px;bottom:-4px;width:24px;height:24px;border-radius:50%;background:var(--lime);color:#0B110D;font-style:normal;font-family:'Oswald',sans-serif;font-weight:700;font-size:13px;display:flex;align-items:center;justify-content:center}
.boost u{position:absolute;left:-4px;top:-6px;width:24px;height:24px;border-radius:50%;background:#26332A;text-decoration:none;font-family:'Oswald',sans-serif;font-weight:700;font-size:12px;display:flex;align-items:center;justify-content:center}
`, `
${statusBar('#FFFFFF')}
<div class="top"><span class="pill">${I.heart()} 5/5</span><span class="pill"><img src="${coinImg}">12,480</span><div class="ib">${I.gear}</div></div>
<svg width="0" height="0" style="position:absolute"><defs>
<linearGradient id="gNow" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#D6FF7A"/><stop offset="1" stop-color="#8EDB1F"/></linearGradient>
<linearGradient id="gDone" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2A3B2F"/><stop offset="1" stop-color="#1A241D"/></linearGradient>
<linearGradient id="gLock" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1A221D"/><stop offset="1" stop-color="#121813"/></linearGradient></defs></svg>
<div class="road"></div>
${LV.map(([x, y, n, s, l]) => hex(x, y, n, s, l)).join('')}
<div class="boost" style="left:42px;top:236px"><u>0</u>${I.shield}<i>+</i></div>
<div class="boost" style="left:58px;top:420px"><u>4</u>${I.bulb}<i>+</i></div>
<div class="boost" style="right:42px;top:300px"><u>1</u>${I.skip}<i>+</i></div>
${homeIndicator('#FFFFFF')}`),
};

// ------------------------------------------------------------- 4 profile and stats
const stat = (k, v, c) => `<div class="st"><span>${k}</span><b${c ? ` style="color:${c}"` : ''}>${v}</b></div>`;
const match = (res, vs, score, date) => `<div class="m"><span class="r ${res === 'WIN' ? 'w' : 'l'}">${res}</span><span class="vs">vs <b>${vs}</b></span><span class="sc">${score}</span><span class="d">${date}</span></div>`;
SCREENS.profile = {
  out: OUT('profile'),
  html: () => pg(CSS + `
.hdr{position:absolute;top:58px;left:16px;right:16px;height:44px;display:flex;align-items:center;justify-content:space-between}
.hdr .t{font-family:'Anton',sans-serif;font-size:22px;letter-spacing:2px}
.me{position:absolute;top:112px;left:0;right:0;display:flex;flex-direction:column;align-items:center}
.me .name{margin-top:12px;font-family:'Oswald',sans-serif;font-weight:700;font-size:28px;line-height:1}
.me .h{margin-top:4px;font-size:14px;font-weight:600;color:var(--muted)}
.grid{position:absolute;top:338px;left:16px;right:16px;display:grid;grid-template-columns:repeat(3,1fr);gap:10px}
.st{height:76px;border-radius:16px;background:var(--card);border:1px solid var(--line);display:flex;flex-direction:column;justify-content:center;padding:0 14px}
.st span{font-size:11.5px;font-weight:700;color:var(--muted);letter-spacing:.8px;text-transform:uppercase}
.st b{font-family:'Oswald',sans-serif;font-weight:700;font-size:26px;line-height:1.15}
.medals{position:absolute;top:530px;left:16px;right:16px;height:60px;display:flex;align-items:center;justify-content:space-around;padding:0 6px}
.medals div{display:flex;align-items:center;gap:8px;font-family:'Oswald',sans-serif;font-weight:600;font-size:19px}
.medals i{width:24px;height:24px;border-radius:50%;box-shadow:inset 0 -3px 0 rgba(0,0,0,.2)}
.sec{position:absolute;top:612px;left:22px;font-family:'Oswald',sans-serif;font-weight:600;font-size:17px;letter-spacing:1px;color:var(--muted)}
.list{position:absolute;top:642px;left:16px;right:16px;display:flex;flex-direction:column;gap:8px}
.m{height:52px;border-radius:14px;background:var(--card);border:1px solid var(--line);display:flex;align-items:center;gap:12px;padding:0 14px;font-size:15px;font-weight:600}
.m .r{width:52px;height:26px;border-radius:7px;display:flex;align-items:center;justify-content:center;font-family:'Oswald',sans-serif;font-weight:700;font-size:13px}
.m .r.w{background:rgba(184,255,60,.16);color:var(--lime)}
.m .r.l{background:rgba(255,77,77,.16);color:#FF7A7A}
.m .vs{flex:1;color:var(--muted)}
.m .vs b{color:#fff}
.m .sc{font-family:'Oswald',sans-serif;font-weight:700;font-size:18px}
.m .d{width:52px;text-align:right;font-size:12px;color:var(--muted)}
`, `
${statusBar('#FFFFFF')}
<div class="hdr"><div class="ib">${I.back}</div><div class="t">PROFILE</div><div class="ib">${I.gear}</div></div>
<div class="me">${avatar('ready', 132, 'linear-gradient(180deg,#2A5BD8,#163A9A)', { ring: '#B8FF3C' })}<div class="name">Kai Rivera</div><div class="h">@kaikicks · joined 20 days ago</div></div>
<div class="grid">${stat('Level', '14', '#B8FF3C')}${stat('Games', '236')}${stat('Wins', '180')}${stat('Duel rank', '#1', '#FFC83D')}${stat('Streak', '12')}${stat('ELO', '1782')}</div>
<div class="medals card"><div><i style="background:#FFC83D"></i>10</div><div><i style="background:#D6DDE3"></i>18</div><div><i style="background:#E0894A"></i>9</div><div>${I.trophy()} 3</div></div>
<div class="sec">RECENT MATCHES</div>
<div class="list">${match('WIN', 'Rico_7', '3 - 1', 'Today')}${match('LOSS', 'Dre.fc', '1 - 2', 'Mon')}${match('WIN', 'Theo', '4 - 0', 'Sun')}</div>
${homeIndicator('#FFFFFF')}`),
};

// ------------------------------------------------------------- 5 daily challenge
const day = (d, state) => `<div class="dy ${state}"><span>${d}</span><i>${state === 'done' ? I.check('#0B110D', 14) : state === 'today' ? I.flame(18) : ''}</i></div>`;
SCREENS.daily = {
  out: OUT('daily'),
  html: () => pg(CSS + `
.t{position:absolute;top:64px;left:0;right:0;text-align:center;font-family:'Anton',sans-serif;font-size:28px;letter-spacing:2px}
.ring{position:absolute;top:116px;left:50%;margin-left:-110px;width:220px;height:220px}
.ring .n{position:absolute;left:0;right:0;top:66px;text-align:center;font-family:'Anton',sans-serif;font-size:60px;line-height:1}
.ring .l{position:absolute;left:0;right:0;top:136px;text-align:center;font-family:'Oswald',sans-serif;font-weight:500;font-size:15px;color:var(--muted);letter-spacing:1px}
.theme{position:absolute;top:356px;left:16px;right:16px;padding:16px 18px}
.theme small{font-size:12px;font-weight:700;color:var(--muted);letter-spacing:1px}
.theme b{display:block;font-family:'Oswald',sans-serif;font-weight:700;font-size:26px;margin-top:2px}
.dots{display:flex;gap:8px;margin-top:12px}
.dots i{flex:1;height:10px;border-radius:5px;background:#26332A}
.dots i.on{background:var(--lime)}
.week{position:absolute;top:500px;left:16px;right:16px;padding:14px 12px;display:flex;justify-content:space-between}
.dy{display:flex;flex-direction:column;align-items:center;gap:8px;font-size:12px;font-weight:700;color:var(--muted)}
.dy i{width:36px;height:36px;border-radius:50%;background:#1E2822;border:1.5px solid var(--line);display:flex;align-items:center;justify-content:center}
.dy.done i{background:var(--lime);border-color:var(--lime)}
.dy.today i{border:2px solid #FF8A1F;background:rgba(255,138,31,.15)}
.dy.today span{color:#FFB23C}
.rw{position:absolute;top:610px;left:16px;right:16px;height:78px;display:flex;align-items:center;gap:12px;padding:0 16px}
.rw img{width:46px;height:46px}
.rw b{display:block;font-family:'Oswald',sans-serif;font-weight:700;font-size:19px}
.rw span{font-size:13px;font-weight:600;color:var(--muted)}
.rw em{margin-left:auto;font-style:normal;font-family:'Oswald',sans-serif;font-weight:700;font-size:20px;color:var(--gold)}
.cta{position:absolute;left:16px;right:16px;bottom:34px}
`, `
${statusBar('#FFFFFF')}
<div class="t">DAILY CHALLENGE</div>
<div class="ring"><svg width="220" height="220" viewBox="0 0 220 220"><circle cx="110" cy="110" r="94" fill="#121915" stroke="#26332A" stroke-width="16"/><circle cx="110" cy="110" r="94" fill="none" stroke="url(#gr)" stroke-width="16" stroke-linecap="round" stroke-dasharray="${(2 * Math.PI * 94 * 0.75).toFixed(1)} 999" transform="rotate(-90 110 110)"/><defs><linearGradient id="gr" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#D6FF7A"/><stop offset="1" stop-color="#8EDB1F"/></linearGradient></defs></svg><div class="n">0:45</div><div class="l">PER QUESTION</div></div>
<div class="theme card"><small>TODAY'S THEME</small><b>Legendary goalkeepers</b><div class="dots"><i class="on"></i><i class="on"></i><i></i><i></i><i></i></div></div>
<div class="week card">${day('M', 'done')}${day('T', 'done')}${day('W', 'done')}${day('T', 'done')}${day('F', 'today')}${day('S', '')}${day('S', '')}</div>
<div class="rw card"><img src="${coinImg}"><div><b>Finish all 5</b><span>Keep your 4 day streak</span></div><em>+150</em></div>
<div class="cta"><div class="btn">PLAY NOW</div></div>
${homeIndicator('#FFFFFF')}`),
};

// ------------------------------------------------------------- 6 the league table
const row = (n, name, pts, file, bg, me) => `<div class="lr${me ? ' me' : ''}"><span class="n">${n}</span>${file ? avatar(file, 40, bg) : `<div class="ini" style="background:${bg}">${name[0]}</div>`}<b>${name}</b><span class="p">${pts}</span></div>`;
SCREENS.league = {
  out: OUT('league'),
  html: () => pg(CSS + `
.t{position:absolute;top:62px;left:0;right:0;text-align:center;font-family:'Anton',sans-serif;font-size:28px;letter-spacing:2px}
.tabs{position:absolute;top:108px;left:50%;transform:translateX(-50%);display:flex;gap:4px;padding:4px;border-radius:14px;background:var(--card);border:1px solid var(--line)}
.tabs span{height:34px;padding:0 18px;border-radius:10px;display:flex;align-items:center;font-family:'Oswald',sans-serif;font-weight:600;font-size:15px;color:var(--muted);white-space:nowrap}
.tabs span.on{background:var(--lime);color:#0B110D}
.pod{position:absolute;top:168px;left:16px;right:16px;height:292px}
.col{position:absolute;bottom:0;width:112px;display:flex;flex-direction:column;align-items:center}
.col .nm{margin-top:6px;font-family:'Oswald',sans-serif;font-weight:600;font-size:15px}
.col .pt{font-size:12px;font-weight:700;color:var(--muted)}
.col .bar{margin-top:8px;width:100%;border-radius:14px 14px 0 0;display:flex;align-items:flex-start;justify-content:center;padding-top:8px;font-family:'Anton',sans-serif;font-size:34px;color:rgba(11,17,13,.75)}
.col .cr{position:absolute;top:-24px}
.list{position:absolute;top:474px;left:16px;right:16px;display:flex;flex-direction:column;gap:8px}
.lr{height:56px;border-radius:16px;background:var(--card);border:1px solid var(--line);display:flex;align-items:center;gap:12px;padding:0 14px}
.lr .n{width:22px;font-family:'Oswald',sans-serif;font-weight:700;font-size:17px;color:var(--muted)}
.lr b{flex:1;font-family:'Oswald',sans-serif;font-weight:600;font-size:17px}
.lr .p{font-family:'Oswald',sans-serif;font-weight:700;font-size:17px}
.lr .ini{width:40px;height:40px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-family:'Oswald',sans-serif;font-weight:700;font-size:17px}
.lr.me{background:rgba(184,255,60,.12);border-color:rgba(184,255,60,.6)}
.lr.me .n,.lr.me .p{color:var(--lime)}
.up{position:absolute;left:16px;right:16px;bottom:30px;height:44px;border-radius:14px;border:1.5px dashed rgba(184,255,60,.5);display:flex;align-items:center;justify-content:center;gap:8px;font-family:'Oswald',sans-serif;font-weight:600;font-size:15px;color:var(--lime)}
`, `
${statusBar('#FFFFFF')}
<div class="t">LEAGUE</div>
<div class="tabs"><span class="on">This week</span><span>All time</span></div>
<div class="pod">
  <div class="col" style="left:4px">${avatar('rival', 72, 'linear-gradient(180deg,#E54848,#A42424)', { ring: '#D6DDE3' })}<div class="nm">Rico_7</div><div class="pt">2,410</div><div class="bar" style="height:110px;background:linear-gradient(180deg,#E4EAEF,#AEB8C0)">2</div></div>
  <div class="col" style="left:123px"><span class="cr">${I.crown}</span>${avatar('ready', 84, 'linear-gradient(180deg,#2A5BD8,#163A9A)', { ring: '#FFC83D' })}<div class="nm">Kai Rivera</div><div class="pt">2,660</div><div class="bar" style="height:146px;background:linear-gradient(180deg,#FFE08A,#F0A91E)">1</div></div>
  <div class="col" style="left:242px">${avatar('rival-wave', 72, 'linear-gradient(180deg,#E54848,#A42424)', { ring: '#E0894A' })}<div class="nm">Dre.fc</div><div class="pt">2,250</div><div class="bar" style="height:84px;background:linear-gradient(180deg,#F2B07A,#C7682C)">3</div></div>
</div>
<div class="list">${row(4, 'Theo', '2,140', '', '#3B7BFF')}${row(5, 'Mia_10', '2,020', '', '#B65CFF')}${row(6, 'You', '1,980', 'point', 'linear-gradient(180deg,#2A5BD8,#163A9A)', true)}${row(7, 'Sam', '1,870', '', '#FF8A1F')}</div>
<div class="up">${I.trophy('#B8FF3C')} Top 5 move up to the Gold league</div>
${homeIndicator('#FFFFFF')}`),
};

module.exports = { SCREENS };
