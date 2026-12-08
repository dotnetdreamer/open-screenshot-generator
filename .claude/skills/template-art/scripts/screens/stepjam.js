// Stepjam demo screens: a weekend duel leaderboard, a streak calendar and a night walk map.
const path = require('path');
const { img, statusBar, homeIndicator, page: basePage, ROOT } = require('./common');
const OUT = (n) => path.resolve(ROOT, 'public/data/projects', `stepjam-screen-${n}.jpg`);
const face = (n) => img(`elements/images/portraits/portrait-as${n}.png`);
const emoji = (n) => img(`elements/images/emoji/emoji-${n}.png`);

// Outfit is this app's own font, so it loads here and common.js stays as it is.
const FONT = '<link href="https://fonts.googleapis.com/css2?family=Outfit:wght@400;500;600;700;800;900&display=block" rel="stylesheet">';
const page = (css, body) => basePage(css, body).replace('</head>', FONT + '</head>');

const P = { mia: '133944415', you: '479584352', leo: '488338515', hana: '203786863', theo: '187373690', ava: '168466766' };

const CSS = `
:root{--lime:#C8F03C;--ink:#14200A;--dark:#0E1309;--card:#1A2312;--card2:#232E18;--muted:#8E9B7C;--line:#283320;--pink:#FF5C8A;--sky:#6EC1FF;--orange:#FF8A1F;--gold:#F2BE4A;--silver:#C9D1DC;--bronze:#D08752}
body{font-family:'Outfit',sans-serif}
.av{border-radius:50%;overflow:hidden;flex:none;background:#DDE6C8}
.av img{width:100%;height:100%;object-fit:cover;object-position:50% 18%}
.hdr{position:absolute;top:58px;left:18px;right:18px;height:44px;display:flex;align-items:center;justify-content:space-between}
.hdr h2{margin:0;font-size:22px;font-weight:800;letter-spacing:-.4px}
.ib{width:42px;height:42px;border-radius:50%;display:flex;align-items:center;justify-content:center;flex:none}
.tabs{position:absolute;left:0;right:0;bottom:0;height:88px;display:flex;justify-content:space-around;padding-top:11px}
.tab{display:flex;flex-direction:column;align-items:center;gap:4px;font-size:11px;font-weight:600;width:62px}
`;

const I = {
  back: (c) => `<svg width="20" height="20" viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7" fill="none" stroke="${c}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  more: (c) => `<svg width="20" height="20" viewBox="0 0 24 24"><circle cx="5" cy="12" r="2" fill="${c}"/><circle cx="12" cy="12" r="2" fill="${c}"/><circle cx="19" cy="12" r="2" fill="${c}"/></svg>`,
  share: (c) => `<svg width="20" height="20" viewBox="0 0 24 24"><path d="M12 15V4M7.5 8.5 12 4l4.5 4.5M5 13v5.5A1.5 1.5 0 0 0 6.5 20h11a1.5 1.5 0 0 0 1.5-1.5V13" fill="none" stroke="${c}" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  clock: (c) => `<svg width="15" height="15" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" fill="none" stroke="${c}" stroke-width="2.4"/><path d="M12 7v5.5l3.5 2" fill="none" stroke="${c}" stroke-width="2.4" stroke-linecap="round"/></svg>`,
  chevDown: (c) => `<svg width="14" height="14" viewBox="0 0 24 24"><path d="M6 9l6 6 6-6" fill="none" stroke="${c}" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  chev: (c, d = 'M9 5l7 7-7 7') => `<svg width="18" height="18" viewBox="0 0 24 24"><path d="${d}" fill="none" stroke="${c}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  shield: (c) => `<svg width="26" height="26" viewBox="0 0 24 24"><path d="M12 2.8 19.5 5.6v5.6c0 4.8-3.2 8.6-7.5 10-4.3-1.4-7.5-5.2-7.5-10V5.6z" fill="${c}"/><path d="M8.6 12.1l2.4 2.4 4.6-5" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  shoe: (c) => `<svg width="24" height="24" viewBox="0 0 24 24"><path d="M3 15.5V9.8c0-.7.6-1.2 1.3-1l2.7.8 1.6-2.6c.3-.5 1-.6 1.4-.2l1.6 1.4c.4.3.4.9.1 1.3l-.4.5 2.4 1.4 4.6 1.2c1.7.4 2.7 1.6 2.7 3v.5a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z" fill="${c}"/></svg>`,
  duel: (c) => `<svg width="24" height="24" viewBox="0 0 24 24"><path d="M13.5 2.5 5 13.5h6l-1 8 8.5-11h-6z" fill="${c}"/></svg>`,
  clubs: (c) => `<svg width="24" height="24" viewBox="0 0 24 24"><circle cx="9" cy="8" r="3.6" fill="${c}"/><circle cx="17" cy="9" r="2.8" fill="${c}"/><path d="M2.5 19.5c.4-3.6 3-5.6 6.5-5.6s6.1 2 6.5 5.6zM15.6 13.4c3.2-.4 5.6 1.4 6 4.6h-4.9c-.2-1.8-.5-3.3-1.1-4.6z" fill="${c}"/></svg>`,
  pin: (c) => `<svg width="24" height="24" viewBox="0 0 24 24"><path d="M12 2.5a7 7 0 0 1 7 7c0 5-7 12-7 12s-7-7-7-12a7 7 0 0 1 7-7z" fill="${c}"/><circle cx="12" cy="9.5" r="2.6" fill="var(--bgc)"/></svg>`,
  me: (c) => `<svg width="24" height="24" viewBox="0 0 24 24"><circle cx="12" cy="8.5" r="4" fill="${c}"/><path d="M4.5 20c.6-4 3.6-6.3 7.5-6.3s6.9 2.3 7.5 6.3z" fill="${c}"/></svg>`,
  crown: '<svg width="16" height="16" viewBox="0 0 24 24"><path d="M3 8l4.5 4L12 5l4.5 7L21 8l-2 10H5z" fill="#F2BE4A"/></svg>',
  up: (c) => `<svg width="12" height="12" viewBox="0 0 24 24"><path d="M12 5 20 15H4z" fill="${c}"/></svg>`,
  down: (c) => `<svg width="12" height="12" viewBox="0 0 24 24"><path d="M12 19 4 9h16z" fill="${c}"/></svg>`,
};
const TABS = [['Today', 'shoe'], ['Duels', 'duel'], ['Clubs', 'clubs'], ['Map', 'pin'], ['Me', 'me']];
const tabs = (on, dark) => {
  const off = dark ? '#5D6A4E' : '#B3BCA4', bg = dark ? '#0E1309' : '#FFFFFF', onC = dark ? '#C8F03C' : '#14200A';
  return `<nav class="tabs" style="background:${bg};border-top:1px solid ${dark ? '#202A18' : '#E6EADD'};--bgc:${bg}">${TABS.map(([l, i]) => `<div class="tab" style="color:${l === on ? onC : off}">${I[i](l === on ? onC : off)}${l}</div>`).join('')}</nav>`;
};
const av = (who, size, ring = '') => `<div class="av" style="width:${size}px;height:${size}px;${ring}"><img src="${face(P[who])}"></div>`;

const SCREENS = {};

// ------------------------------------------------------------- 1 weekend duel
const ROWS = [
  ['mia', 'Mia', '11.2 km', '14,208', 'gold', 'up'],
  ['you', 'You', '10.9 km', '13,950', 'silver', 'up'],
  ['leo', 'Leo', '9.8 km', '12,746', 'bronze', 'down'],
  ['hana', 'Hana', '8.6 km', '11,032', '', 'up'],
  ['theo', 'Theo', '7.7 km', '9,870', '', 'down'],
];
SCREENS.duel = {
  out: OUT('duel'),
  html: () => page(CSS + `
body{background:var(--dark);color:#fff}
.ib{background:var(--card)}
.when{position:absolute;top:112px;left:18px;right:18px;display:flex;align-items:center;justify-content:center;gap:8px;font-size:13.5px;font-weight:600;color:var(--muted)}
.when b{display:flex;align-items:center;gap:6px;padding:6px 12px;border-radius:20px;background:var(--card);color:var(--lime);font-weight:700}
.vs{position:absolute;top:150px;left:16px;right:16px;height:222px;border-radius:28px;background:var(--lime);color:var(--ink);padding:20px 22px}
.vs .side{position:absolute;top:18px;width:120px;display:flex;flex-direction:column;align-items:center}
.vs .side span{font-size:15px;font-weight:700;margin-top:8px}
.vs .side b{font-size:30px;font-weight:900;letter-spacing:-.8px;line-height:1.05}
.vs .side small{font-size:12px;font-weight:600;opacity:.62}
.vs .mid{position:absolute;top:44px;left:50%;margin-left:-25px;width:50px;height:50px;border-radius:50%;background:var(--ink);color:var(--lime);display:flex;align-items:center;justify-content:center;font-size:17px;font-weight:900;font-style:italic}
.tug{position:absolute;left:22px;right:22px;bottom:46px;height:14px;border-radius:7px;background:rgba(20,32,10,.16)}
.tug i{position:absolute;left:0;top:0;bottom:0;width:52%;border-radius:7px;background:var(--ink)}
.tug em{position:absolute;left:52%;top:-5px;width:24px;height:24px;margin-left:-12px;border-radius:50%;background:#fff;border:4px solid var(--ink)}
.lead{position:absolute;left:22px;right:22px;bottom:16px;text-align:center;font-size:14px;font-weight:700}
.sec{position:absolute;top:394px;left:18px;right:18px;display:flex;align-items:center;justify-content:space-between}
.sec h3{margin:0;font-size:19px;font-weight:800;letter-spacing:-.3px}
.sec span{display:flex;align-items:center;gap:5px;padding:7px 12px;border-radius:18px;background:var(--card);font-size:13px;font-weight:600;color:#DCE4CF}
.rows{position:absolute;top:438px;left:14px;right:14px;display:flex;flex-direction:column;gap:8px}
.row{height:61px;border-radius:20px;background:var(--card);display:flex;align-items:center;gap:12px;padding:0 16px 0 12px}
.row.me{background:var(--card2);box-shadow:inset 0 0 0 1.6px var(--lime)}
.rk{width:26px;height:26px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:13.5px;font-weight:800;color:var(--muted);flex:none}
.rk.gold{background:var(--gold);color:var(--ink)}.rk.silver{background:var(--silver);color:var(--ink)}.rk.bronze{background:var(--bronze);color:var(--ink)}
.nm{flex:1;display:flex;flex-direction:column;gap:1px}
.nm b{font-size:16.5px;font-weight:700;display:flex;align-items:center;gap:5px}
.nm small{font-size:12px;font-weight:500;color:var(--muted)}
.st{text-align:right;display:flex;flex-direction:column;align-items:flex-end}
.st b{font-size:17.5px;font-weight:800;letter-spacing:-.3px;display:flex;align-items:center;gap:5px}
.st small{font-size:11px;font-weight:500;color:var(--muted)}
.me .nm b{color:var(--lime)}
`, `
${statusBar('#FFFFFF')}
<div class="hdr"><div class="ib">${I.back('#fff')}</div><h2>Weekend Duel</h2><div class="ib">${I.more('#fff')}</div></div>
<div class="when"><b>${I.clock('#C8F03C')}Ends in 1d 6h</b>3 day duel</div>
<div class="vs">
  <div class="side" style="left:14px">${av('you', 70, 'box-shadow:0 0 0 4px #fff')}<span>You</span><b>13,950</b><small>steps</small></div>
  <div class="mid">VS</div>
  <div class="side" style="right:14px">${av('leo', 70, 'box-shadow:0 0 0 4px #fff')}<span>Leo</span><b>12,746</b><small>steps</small></div>
  <div class="tug"><i></i><em></em></div>
  <div class="lead">You're 1,204 steps ahead</div>
</div>
<div class="sec"><h3>Leaderboard</h3><span>Friends ${I.chevDown('#DCE4CF')}</span></div>
<div class="rows">${ROWS.map(([who, name, km, steps, medal, dir]) => `
  <div class="row${who === 'you' ? ' me' : ''}"><div class="rk ${medal}">${ROWS.findIndex((r) => r[0] === who) + 1}</div>${av(who, 40)}
  <div class="nm"><b>${name}${who === 'mia' ? I.crown : ''}</b><small>${km}</small></div>
  <div class="st"><b>${dir === 'up' ? I.up('#C8F03C') : I.down('#FF5C8A')}${steps}</b><small>steps</small></div></div>`).join('')}
</div>
${tabs('Duels', true)}
${homeIndicator('#FFFFFF')}
`),
};

// ------------------------------------------------------------- 2 streak calendar
// December 2026 starts on a Tuesday; days 1 to 23 are walked, 23 is today.
const BIG = [5, 12, 13, 19];
const cal = () => {
  const cells = [''];
  for (let d = 1; d <= 31; d++) cells.push(d);
  while (cells.length % 7) cells.push('');
  return cells.map((d) => {
    if (d === '') return '<i></i>';
    if (d === 23) return `<i class="today">${d}</i>`;
    if (d < 23) return `<i class="${BIG.includes(d) ? 'big' : 'done'}">${d}</i>`;
    return `<i class="later">${d}</i>`;
  }).join('');
};
SCREENS.streak = {
  out: OUT('streak'),
  html: () => page(CSS + `
body{background:#F3F5EC;color:var(--ink)}
.ib{background:#fff;box-shadow:0 3px 10px rgba(20,32,10,.07)}
.hero{position:absolute;top:116px;left:16px;right:16px;height:204px;border-radius:30px;background:var(--ink);color:#fff;padding:22px 22px}
.hero .fire{position:absolute;left:18px;top:22px;width:78px;height:78px}
.hero .n{position:absolute;left:104px;top:8px;font-size:92px;font-weight:900;letter-spacing:-3px;color:var(--lime);line-height:1}
.hero .l{position:absolute;left:106px;top:100px;font-size:17px;font-weight:700}
.hero .best{position:absolute;right:20px;top:24px;padding:7px 12px;border-radius:16px;background:#26321B;font-size:13px;font-weight:700;color:#DCE4CF}
.nb{position:absolute;left:22px;right:22px;bottom:22px}
.nb div{display:flex;justify-content:space-between;font-size:13px;font-weight:600;color:#B9C4A8;margin-bottom:9px}
.nb div b{color:#fff;font-weight:700}
.nb p{margin:0;height:12px;border-radius:6px;background:#2C3822;position:relative}
.nb p i{position:absolute;left:0;top:0;bottom:0;width:76.6%;border-radius:6px;background:var(--lime)}
.cal{position:absolute;top:338px;left:16px;right:16px;height:334px;border-radius:28px;background:#fff;box-shadow:0 6px 18px rgba(20,32,10,.06);padding:18px 16px}
.cal .top{display:flex;align-items:center;justify-content:space-between;padding:0 4px}
.cal .top h3{margin:0;font-size:19px;font-weight:800;letter-spacing:-.3px}
.cal .top div{display:flex;gap:8px}
.wk,.days{display:grid;grid-template-columns:repeat(7,1fr);justify-items:center}
.wk{margin:14px 0 6px;font-size:12px;font-weight:700;color:#A3AD93}
.days{row-gap:7px}
.days i{font-style:normal;width:40px;height:40px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:15px;font-weight:700}
.days .done{background:var(--lime)}
.days .big{background:var(--ink);color:var(--lime)}
.days .today{background:#fff;box-shadow:inset 0 0 0 3px var(--ink);font-weight:900}
.days .later{color:#C3CAB6;font-weight:600}
.key{position:absolute;left:20px;right:20px;bottom:14px;display:flex;gap:16px;font-size:12px;font-weight:600;color:#7C876C}
.key span{display:flex;align-items:center;gap:6px}
.key i{width:12px;height:12px;border-radius:50%}
.shields{position:absolute;top:690px;left:16px;right:16px;height:78px;border-radius:24px;background:#fff;box-shadow:0 6px 18px rgba(20,32,10,.06);display:flex;align-items:center;gap:14px;padding:0 18px}
.shields .ic{width:48px;height:48px;border-radius:16px;background:#E5F1FF;display:flex;align-items:center;justify-content:center}
.shields div b{display:block;font-size:16px;font-weight:800}
.shields div small{font-size:12.5px;font-weight:500;color:#7C876C}
.shields em{margin-left:auto;font-style:normal;font-size:22px;font-weight:900}
`, `
${statusBar('#14200A')}
<div class="hdr"><h2 style="font-size:27px">Your streak</h2><div class="ib">${I.share('#14200A')}</div></div>
<div class="hero">
  <img class="fire" src="${emoji('fire')}">
  <div class="n">23</div><div class="l">days in a row</div>
  <div class="best">Best 41</div>
  <div class="nb"><div><span>Next badge</span><b>23 of 30 days</b></div><p><i></i></p></div>
</div>
<div class="cal">
  <div class="top"><h3>December</h3><div><div class="ib" style="width:34px;height:34px;background:#F3F5EC">${I.chev('#14200A', 'M15 5l-7 7 7 7')}</div><div class="ib" style="width:34px;height:34px;background:#F3F5EC">${I.chev('#14200A')}</div></div></div>
  <div class="wk"><span>M</span><span>T</span><span>W</span><span>T</span><span>F</span><span>S</span><span>S</span></div>
  <div class="days">${cal()}</div>
</div>
<div class="shields"><div class="ic">${I.shield('#3D8BFF')}</div><div><b>Streak shields</b><small>A shield saves a day you miss</small></div><em>2</em></div>
${tabs('Today', false)}
${homeIndicator('#14200A')}
`),
};

// ------------------------------------------------------------- 3 night walk map
// Streets are two families of straight lines; the route turns only where two streets meet.
const M1 = Math.tan((-7 * Math.PI) / 180), M2 = Math.tan((9 * Math.PI) / 180);
const A = [8, 62, 116, 172, 226, 284, 340, 396, 452, 510, 566, 624, 684, 744, 804, 864];
const B = [-60, -2, 58, 116, 178, 236, 298, 356, 418, 476];
const MAJOR_A = [5, 10], MAJOR_B = [3, 7];
const at = (i, j) => { const x = (B[j] + M2 * A[i]) / (1 - M1 * M2); return [x, A[i] + M1 * x]; };
const lineA = (a) => `M -40 ${a + M1 * -40} L 450 ${a + M1 * 450}`;
const lineB = (b) => `M ${b + M2 * -40} -40 L ${b + M2 * 920} 920`;
const poly = (pts) => 'M ' + pts.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join(' L ') + ' Z';
const LOOP = [[8, 1], [5, 1], [5, 3], [2, 3], [2, 5], [6, 5], [6, 4], [8, 4]];
const ROUTE = poly(LOOP.map(([i, j]) => at(i, j)));
const PARK = poly([at(2, 6), at(2, 8), at(5, 8), at(5, 6)]);
const PARK_INNER = poly([at(2, 6), at(2, 8), at(5, 8), at(5, 6)].map(([x, y], k, all) => {
  const cx = all.reduce((s, p) => s + p[0], 0) / 4, cy = all.reduce((s, p) => s + p[1], 0) / 4;
  return [cx + (x - cx) * 0.86, cy + (y - cy) * 0.86];
}));
const TREES = [];
for (let k = 0; k < 26; k++) {
  const u = ((k * 37) % 26) / 26, v = ((k * 11) % 13) / 13;
  const p00 = at(2, 6), p10 = at(5, 6), p01 = at(2, 8);
  TREES.push([p00[0] + (p10[0] - p00[0]) * (0.12 + 0.76 * v) + (p01[0] - p00[0]) * (0.1 + 0.8 * u), p00[1] + (p10[1] - p00[1]) * (0.12 + 0.76 * v) + (p01[1] - p00[1]) * (0.1 + 0.8 * u)]);
}
const [youX, youY] = at(6, 5), [startX, startY] = at(8, 1), [miaX, miaY] = at(4, 6);
const MAP = `<svg class="map" width="402" height="874" viewBox="0 0 402 874">
  <defs><filter id="glow" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="7"/></filter></defs>
  <rect width="402" height="874" fill="#10150C"/>
  <path d="${PARK}" fill="#16230F"/><path d="${PARK_INNER}" fill="#1A2B12"/>
  ${TREES.map(([x, y]) => `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="4.2" fill="#22381A"/>`).join('')}
  <path d="M 214 -20 C 236 60 300 118 420 128 L 420 176 C 290 168 206 104 170 -20 Z" fill="#0C1A21"/>
  ${A.map((a, i) => `<path d="${lineA(a)}" stroke="${MAJOR_A.includes(i) ? '#2C3723' : '#1E2717'}" stroke-width="${MAJOR_A.includes(i) ? 9 : 3.4}" fill="none"/>`).join('')}
  ${B.map((b, j) => `<path d="${lineB(b)}" stroke="${MAJOR_B.includes(j) ? '#2C3723' : '#1E2717'}" stroke-width="${MAJOR_B.includes(j) ? 9 : 3.4}" fill="none"/>`).join('')}
  <text x="${(at(3, 6)[0] + 8).toFixed(1)}" y="${(at(3, 6)[1] + 24).toFixed(1)}" fill="#3F5232" font-size="9.5" font-weight="700" letter-spacing="2" transform="rotate(-7 ${at(3, 6)[0].toFixed(1)} ${at(3, 6)[1].toFixed(1)})">ELM PARK</text>
  <text x="292" y="${(284 + M1 * 292 - 8).toFixed(1)}" fill="#4A5A3C" font-size="9" font-weight="700" letter-spacing="1.6" transform="rotate(-7 292 ${(284 + M1 * 292).toFixed(1)})">HARBOR ST</text>
  <path d="${ROUTE}" fill="none" stroke="#C8F03C" stroke-width="16" stroke-linejoin="round" opacity=".5" filter="url(#glow)"/>
  <path d="${ROUTE}" fill="none" stroke="#C8F03C" stroke-width="6" stroke-linejoin="round"/>
  <circle cx="${startX.toFixed(1)}" cy="${startY.toFixed(1)}" r="9" fill="#10150C" stroke="#fff" stroke-width="4"/>
</svg>`;
SCREENS.map = {
  out: OUT('map'),
  html: () => page(CSS + `
body{background:#10150C;color:#fff}
.map{position:absolute;left:0;top:0}
.ib{background:rgba(26,35,18,.92);box-shadow:0 4px 14px rgba(0,0,0,.3)}
.seg{display:flex;gap:4px;padding:4px;border-radius:22px;background:rgba(26,35,18,.92);box-shadow:0 4px 14px rgba(0,0,0,.3)}
.seg span{padding:8px 13px;border-radius:18px;font-size:13px;font-weight:700;color:#B9C4A8}
.seg .on{background:var(--lime);color:var(--ink)}
.you{position:absolute;width:70px;height:70px;margin:-35px 0 0 -35px;border-radius:50%;background:rgba(200,240,60,.2);display:flex;align-items:center;justify-content:center}
.mia{position:absolute;display:flex;align-items:center;gap:6px;padding:3px 10px 3px 3px;border-radius:20px;background:#fff;color:var(--ink);font-size:12.5px;font-weight:700;transform:translate(-17px,-17px);box-shadow:0 4px 12px rgba(0,0,0,.3)}
.sheet{position:absolute;left:0;right:0;top:542px;bottom:0;border-radius:30px 30px 0 0;background:var(--card);box-shadow:0 -8px 24px rgba(0,0,0,.35)}
.handle{position:absolute;top:9px;left:50%;width:40px;height:5px;margin-left:-20px;border-radius:3px;background:#3A4630}
.sheet h3{position:absolute;top:24px;left:20px;margin:0;font-size:23px;font-weight:800;letter-spacing:-.4px}
.sheet .sub{position:absolute;top:56px;left:20px;display:flex;align-items:center;gap:8px;font-size:13px;font-weight:500;color:var(--muted)}
.sheet .sub .av{box-shadow:0 0 0 2px var(--card)}
.pb{position:absolute;top:22px;right:18px;padding:7px 12px;border-radius:16px;background:#2B3820;color:var(--lime);font-size:12.5px;font-weight:700}
.stats{position:absolute;top:96px;left:14px;right:14px;display:grid;grid-template-columns:repeat(4,1fr);gap:8px}
.stats div{height:66px;border-radius:18px;background:#222D18;display:flex;flex-direction:column;justify-content:center;padding-left:12px}
.stats b{font-size:19px;font-weight:800;letter-spacing:-.4px}
.stats small{font-size:11.5px;font-weight:500;color:var(--muted)}
.go{position:absolute;top:178px;left:14px;right:14px;height:50px;border-radius:25px;background:var(--lime);color:var(--ink);display:flex;align-items:center;justify-content:center;gap:8px;font-size:16px;font-weight:800}
`, `
${MAP}
<div class="you" style="left:${youX.toFixed(1)}px;top:${youY.toFixed(1)}px">${av('you', 40, 'box-shadow:0 0 0 3.5px #C8F03C')}</div>
<div class="mia" style="left:${miaX.toFixed(1)}px;top:${miaY.toFixed(1)}px">${av('mia', 28, 'box-shadow:0 0 0 2px #FF5C8A')}Mia</div>
${statusBar('#FFFFFF')}
<div class="hdr"><div class="ib">${I.back('#fff')}</div><div class="seg"><span class="on">Tonight</span><span>Week</span><span>All</span></div><div class="ib">${I.share('#fff')}</div></div>
<div class="sheet">
  <div class="handle"></div>
  <h3>Night loop</h3>
  <div class="sub">${av('mia', 22)}Tue, 9:12 pm, with Mia</div>
  <div class="pb">New best</div>
  <div class="stats"><div><b>5.2 km</b><small>distance</small></div><div><b>6,940</b><small>steps</small></div><div><b>58 min</b><small>time</small></div><div><b>412</b><small>kcal</small></div></div>
  <div class="go">${I.share('#14200A')}Share route</div>
</div>
${tabs('Map', true)}
${homeIndicator('#FFFFFF')}
`),
};

module.exports = { SCREENS };
