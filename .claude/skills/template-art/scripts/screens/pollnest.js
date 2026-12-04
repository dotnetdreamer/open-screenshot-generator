// Pollnest demo screens: a paid-surveys app (Outfit, electric blue, warm orange).
const path = require('path');
const { img, statusBar, homeIndicator, page, ROOT } = require('./common');
const OUT = (n) => path.resolve(ROOT, 'public/data/projects', `pollnest-screen-${n}.png`);
const coin = img('elements/images/objects/object-coin-dollar.png');
const portrait = (n) => img(`elements/images/portraits/portrait-as${n}.png`);
// Outfit is this app's own face; loading it here leaves the shared FONTS (and older screens) alone.
const OUTFIT = '<link href="https://fonts.googleapis.com/css2?family=Outfit:wght@400;500;600;700;800&display=block" rel="stylesheet">';
const pg = (css, body) => page(css, body).replace('</head>', OUTFIT + '</head>');

const CSS = `
:root{--ink:#0D1440;--muted:#6B74A8;--line:#E6EAFB;--blue:#2449FF;--blue2:#4B6BFF;--bg:#F3F5FF;--orange:#FF8A1F;--green:#14B866;--yellow:#FFD93B}
body{background:var(--bg);font-family:'Outfit',sans-serif;color:var(--ink)}
.card{background:#fff;border-radius:22px;box-shadow:0 6px 20px rgba(20,30,110,.07)}
.ib{width:42px;height:42px;border-radius:50%;background:#fff;display:flex;align-items:center;justify-content:center;box-shadow:0 3px 12px rgba(20,30,110,.08)}
.btn{display:flex;align-items:center;justify-content:center;gap:8px;height:58px;border-radius:999px;background:var(--blue);color:#fff;font-weight:700;font-size:18px;box-shadow:0 10px 22px rgba(36,73,255,.32)}
.tabs{position:absolute;left:0;right:0;bottom:0;height:86px;background:#fff;border-top:1px solid var(--line);display:flex;justify-content:space-around;padding-top:10px}
.tab{display:flex;flex-direction:column;align-items:center;gap:3px;font-size:11.5px;font-weight:600;color:#A9B0D6}
.tab.on{color:var(--blue)}
`;
const I = {
  x: '<svg width="16" height="16" viewBox="0 0 16 16"><path d="M3.5 3.5l9 9M12.5 3.5l-9 9" stroke="#0D1440" stroke-width="2.2" stroke-linecap="round"/></svg>',
  back: '<svg width="20" height="20" viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7" fill="none" stroke="#0D1440" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  help: '<svg width="20" height="20" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" fill="none" stroke="#0D1440" stroke-width="2.2"/><path d="M9.6 9.4a2.5 2.5 0 1 1 3.6 2.3c-.8.4-1.2.9-1.2 1.8" fill="none" stroke="#0D1440" stroke-width="2.2" stroke-linecap="round"/><circle cx="12" cy="16.8" r="1.3" fill="#0D1440"/></svg>',
  bell: '<svg width="20" height="20" viewBox="0 0 24 24"><path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z" fill="#fff"/><path d="M10 20.5a2 2 0 0 0 4 0" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round"/></svg>',
  clock: (c = '#6B74A8') => `<svg width="14" height="14" viewBox="0 0 16 16"><circle cx="8" cy="8" r="6.2" fill="none" stroke="${c}" stroke-width="1.8"/><path d="M8 4.8V8l2.2 1.4" fill="none" stroke="${c}" stroke-width="1.8" stroke-linecap="round"/></svg>`,
  check: (c = '#fff', s = 14) => `<svg width="${s}" height="${s}" viewBox="0 0 16 16"><path d="M3.5 8.5l3 3 6-7" fill="none" stroke="${c}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  home: (c) => `<svg width="24" height="24" viewBox="0 0 24 24"><path d="M4 10.5 12 4l8 6.5V19a1 1 0 0 1-1 1h-4.5v-5.5h-5V20H5a1 1 0 0 1-1-1z" fill="${c}"/></svg>`,
  list: (c) => `<svg width="24" height="24" viewBox="0 0 24 24"><rect x="4" y="4" width="16" height="16" rx="4" fill="${c}"/><path d="M8 9h8M8 13h8M8 17h5" stroke="#fff" stroke-width="1.8" stroke-linecap="round"/></svg>`,
  wallet: (c) => `<svg width="24" height="24" viewBox="0 0 24 24"><rect x="3" y="6" width="18" height="14" rx="3.5" fill="${c}"/><path d="M5 6.5 15.5 3.6c1-.3 2 .4 2 1.5V6" fill="none" stroke="${c}" stroke-width="2"/><circle cx="16.5" cy="13" r="1.6" fill="#fff"/></svg>`,
  user: (c) => `<svg width="24" height="24" viewBox="0 0 24 24"><circle cx="12" cy="8.5" r="4" fill="${c}"/><path d="M4.5 20c.6-4 3.6-6.3 7.5-6.3s6.9 2.3 7.5 6.3z" fill="${c}"/></svg>`,
  share: '<svg width="18" height="18" viewBox="0 0 24 24"><path d="M12 15V4M7.5 8.5 12 4l4.5 4.5" fill="none" stroke="#2449FF" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/><path d="M5 13v5a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-5" fill="none" stroke="#2449FF" stroke-width="2.4" stroke-linecap="round"/></svg>',
};
const tabs = (on) => `<nav class="tabs">${[['Home', 'home'], ['Surveys', 'list'], ['Cash out', 'wallet'], ['Profile', 'user']].map(([l, i]) => `<div class="tab${l === on ? ' on' : ''}">${I[i](l === on ? '#2449FF' : '#C9CEEA')}${l}</div>`).join('')}</nav>`;

const SCREENS = {};

// ------------------------------------------------------------- a poll with sliders
const slider = (n, label, v) => `<div class="row"><div class="l"><span>${n}. ${label}</span><b>${v}%</b></div><div class="track"><i style="width:${v}%"></i><u style="left:${v}%"></u></div></div>`;
SCREENS.poll = {
  out: OUT('poll'),
  html: () => pg(CSS + `
body{background:#fff}
.top{position:absolute;top:62px;left:22px;right:20px;height:42px;display:flex;align-items:center;gap:16px}
.prog{flex:1;height:8px;border-radius:4px;background:var(--line);overflow:hidden}
.prog i{display:block;height:100%;border-radius:4px;background:var(--blue)}
.top .ib{background:#F1F3FC;box-shadow:none}
.meta{position:absolute;top:122px;left:22px;right:22px;display:flex;justify-content:space-between;align-items:center;font-size:14px;font-weight:600;color:var(--muted)}
.earn{display:flex;align-items:center;gap:6px;height:30px;padding:0 12px 0 6px;border-radius:999px;background:#E7F8EF;color:#0E9A55;font-weight:700;font-size:14px}
.earn img{width:22px;height:22px}
h1{position:absolute;top:160px;left:22px;right:22px;margin:0;font-weight:700;font-size:30px;line-height:1.14;letter-spacing:-.3px}
.hint{position:absolute;top:240px;left:22px;margin:0;font-size:15px;font-weight:500;color:var(--muted)}
.rows{position:absolute;top:292px;left:22px;right:22px}
.row{height:84px;padding-top:10px}
.row .l{display:flex;justify-content:space-between;font-size:17px;font-weight:500}
.row .l b{font-weight:700}
.track{position:relative;height:8px;border-radius:4px;background:var(--line);margin-top:18px}
.track i{position:absolute;left:0;top:0;bottom:0;border-radius:4px;background:var(--blue)}
.track u{position:absolute;top:50%;width:26px;height:26px;margin:-13px 0 0 -13px;border-radius:50%;background:var(--blue);border:4px solid #fff;box-shadow:0 2px 8px rgba(36,73,255,.4)}
.foot{position:absolute;left:22px;right:22px;bottom:34px;display:flex;align-items:center;gap:14px}
.total{display:flex;align-items:center;gap:8px;font-weight:600;font-size:15px;color:var(--green)}
.total i{width:24px;height:24px;border-radius:50%;background:var(--green);display:flex;align-items:center;justify-content:center}
.foot .btn{flex:1;margin-left:auto}
`, `
${statusBar('#0D1440')}
<div class="top"><div class="prog"><i style="width:37.5%"></i></div><div class="ib">${I.x}</div></div>
<div class="meta"><span>Question 3 of 8</span><span class="earn"><img src="${coin}">+$0.50</span></div>
<h1>How do you spend a free weekend?</h1>
<p class="hint">Move the sliders until they add up to 100%</p>
<div class="rows">${slider(1, 'Outdoors', 35)}${slider(2, 'Family and friends', 30)}${slider(3, 'Screens', 20)}${slider(4, 'Chores', 10)}${slider(5, 'Sleeping in', 5)}</div>
<div class="foot"><span class="total"><i>${I.check()}</i>100%</span><div class="btn">Next</div></div>
${homeIndicator('#0D1440')}`),
};

// ------------------------------------------------------------- the survey list and balance
const survey = (coins, topic, mins, hot) => `<div class="sv card"><img src="${coin}"><div class="tx"><b>${topic}${hot ? '<span class="hot">New</span>' : ''}</b><span>Up to <em>${coins}</em> coins<i></i>${I.clock()} ${mins} min</span></div><div class="go">Start</div></div>`;
SCREENS.surveys = {
  out: OUT('surveys'),
  html: () => pg(CSS + `
.hero{position:absolute;top:0;left:0;right:0;height:318px;border-radius:0 0 34px 34px;background:linear-gradient(160deg,#FFC25A,#FF8A1F 62%,#FF7414);color:#fff;overflow:hidden}
.hero:before{content:'';position:absolute;right:-80px;top:-60px;width:260px;height:260px;border-radius:50%;background:rgba(255,255,255,.14)}
.hrow{position:absolute;top:62px;left:20px;right:20px;display:flex;align-items:center;gap:10px}
.hrow .av{width:42px;height:42px;border-radius:50%;background:#FFE3BF;overflow:hidden;border:2px solid rgba(255,255,255,.8)}
.hrow .av img{width:100%;height:100%;object-fit:cover;object-position:50% 20%}
.hrow b{font-size:18px;font-weight:700;display:block;line-height:1.1}
.hrow small{font-size:13px;font-weight:500;opacity:.92}
.hrow .bell{margin-left:auto;width:42px;height:42px;border-radius:50%;background:rgba(255,255,255,.22);display:flex;align-items:center;justify-content:center}
.lab{position:absolute;top:128px;left:22px;font-size:14px;font-weight:600;opacity:.92}
.bal{position:absolute;top:148px;left:16px;display:flex;align-items:center;gap:8px}
.bal img{width:58px;height:58px}
.bal b{font-size:52px;font-weight:800;letter-spacing:-1px;line-height:1}
.usd{position:absolute;top:214px;left:22px;font-size:15px;font-weight:600;opacity:.95}
.goal{position:absolute;top:248px;left:22px;right:22px}
.goal .t{display:flex;justify-content:space-between;font-size:13px;font-weight:600;margin-bottom:7px}
.goal .b{height:10px;border-radius:5px;background:rgba(255,255,255,.3);overflow:hidden}
.goal .b i{display:block;height:100%;width:66%;border-radius:5px;background:#fff}
.sec{position:absolute;top:338px;left:22px;right:22px;display:flex;justify-content:space-between;align-items:baseline}
.sec b{font-size:21px;font-weight:700}
.sec span{font-size:14px;font-weight:600;color:var(--blue)}
.list{position:absolute;top:378px;left:14px;right:14px;display:flex;flex-direction:column;gap:10px}
.sv{height:74px;display:flex;align-items:center;gap:12px;padding:0 12px 0 10px;border-radius:20px}
.sv img{width:50px;height:50px;flex:none}
.sv .tx{flex:1;min-width:0}
.sv .tx b{display:block;font-size:16.5px;font-weight:700;line-height:1.15}
.sv .tx span{white-space:nowrap;display:flex;align-items:center;gap:4px;font-size:13px;font-weight:500;color:var(--muted);margin-top:3px}
.sv .tx em{font-style:normal;font-weight:700;color:var(--ink)}
.sv .tx i{width:4px;height:4px;border-radius:50%;background:#C9CEEA;margin:0 4px}
.sv .tx .hot{display:inline-flex;vertical-align:2px;margin:0 0 0 8px;height:21px;padding:0 8px;border-radius:999px;background:#FFF1DE;color:#E46C00;font-size:11.5px;font-weight:700;align-items:center}
.go{height:38px;padding:0 16px;border-radius:999px;background:var(--blue);color:#fff;font-weight:700;font-size:15px;display:flex;align-items:center}
`, `
<div class="hero">${statusBar('#FFFFFF')}
  <div class="hrow"><div class="av"><img src="${portrait('555020605')}"></div><div><b>Hi, Maya</b><small>3 surveys picked for you</small></div><div class="bell">${I.bell}</div></div>
  <div class="lab">Your balance</div>
  <div class="bal"><img src="${coin}"><b>3,280</b></div>
  <div class="usd">About $3.28 in cash</div>
  <div class="goal"><div class="t"><span>Next cash out at 5,000</span><span>66%</span></div><div class="b"><i></i></div></div>
</div>
<div class="sec"><b>Paid surveys</b><span>See all</span></div>
<div class="list">${survey(830, 'Shopping habits', 12, true)}${survey(500, 'Streaming and TV', 8)}${survey(360, 'Weekend travel', 6)}${survey(220, 'Food delivery', 4)}${survey(750, 'Sleep and fitness', 10)}</div>
${tabs('Surveys')}
${homeIndicator('#0D1440')}`),
};

// ------------------------------------------------------------- payout sent
const rec = (k, v, strong) => `<div class="rr"><span>${k}</span><b${strong ? ' class="g"' : ''}>${v}</b></div>`;
const dots = [[40, 152, '#FFD93B', 10], [352, 140, '#2449FF', 8], [70, 286, '#FF8A1F', 9], [330, 300, '#14B866', 11], [112, 110, '#14B866', 7], [292, 96, '#FF8A1F', 7], [24, 222, '#2449FF', 6], [376, 226, '#FFD93B', 8]];
const bits = [[96, 190, '#2449FF', 28], [306, 176, '#FFD93B', -24], [146, 300, '#FF8A1F', 40], [262, 286, '#2449FF', -36]];
SCREENS.payout = {
  out: OUT('payout'),
  html: () => pg(CSS + `
body{background:#fff}
.hdr{position:absolute;top:58px;left:18px;right:18px;display:flex;align-items:center;justify-content:space-between;height:44px}
.hdr .t{font-weight:700;font-size:19px}
.hdr .ib{background:#F1F3FC;box-shadow:none}
.burst{position:absolute;top:118px;left:0;right:0;height:220px}
.ok{position:absolute;left:50%;top:40px;width:136px;height:136px;margin-left:-68px;border-radius:50%;background:linear-gradient(150deg,#3BE08C,#0FA85A);display:flex;align-items:center;justify-content:center;box-shadow:0 16px 34px rgba(20,184,102,.35),inset 0 -8px 0 rgba(0,0,0,.08)}
.ring{position:absolute;left:50%;top:24px;width:168px;height:168px;margin-left:-84px;border-radius:50%;border:2px dashed #BDEFD5}
.dot{position:absolute;border-radius:50%}
.bit{position:absolute;width:8px;height:22px;border-radius:4px}
h1{position:absolute;top:348px;left:0;right:0;margin:0;text-align:center;font-weight:800;font-size:32px;letter-spacing:-.4px}
.amt{position:absolute;top:392px;left:0;right:0;text-align:center;font-weight:800;font-size:60px;letter-spacing:-1.5px;color:var(--green)}
.to{position:absolute;top:470px;left:0;right:0;text-align:center;font-size:16px;font-weight:500;color:var(--muted)}
.rec{position:absolute;top:516px;left:18px;right:18px;padding:6px 18px;border:1px solid var(--line);box-shadow:none}
.rr{display:flex;justify-content:space-between;align-items:center;height:50px;border-bottom:1px dashed var(--line);font-size:15.5px;font-weight:500;color:var(--muted)}
.rr:last-child{border-bottom:0}
.rr b{color:var(--ink);font-weight:700}
.rr b.g{color:var(--green)}
.b1{position:absolute;left:18px;right:18px;bottom:104px}
.b2{position:absolute;left:18px;right:18px;bottom:34px;height:56px;border-radius:999px;border:2px solid #D6DDFF;display:flex;align-items:center;justify-content:center;gap:8px;color:var(--blue);font-weight:700;font-size:17px}
`, `
${statusBar('#0D1440')}
<div class="hdr"><div class="ib">${I.back}</div><div class="t">Cash out</div><div class="ib">${I.help}</div></div>
<div class="burst"><div class="ring"></div><div class="ok">${I.check('#fff', 70)}</div>
  ${dots.map(([x, y, c, s]) => `<i class="dot" style="left:${x}px;top:${y - 118}px;width:${s}px;height:${s}px;background:${c}"></i>`).join('')}
  ${bits.map(([x, y, c, r]) => `<i class="bit" style="left:${x}px;top:${y - 118}px;background:${c};transform:rotate(${r}deg)"></i>`).join('')}</div>
<h1>Payout sent!</h1>
<div class="amt">$25.00</div>
<div class="to">to your mobile wallet ending 4821</div>
<div class="rec card">${rec('Coins used', '25,000')}${rec('Fee', 'Free', true)}${rec('Arrives', 'In about 5 min')}</div>
<div class="b1"><div class="btn">Back to surveys</div></div>
<div class="b2">${I.share} Share the win</div>
${homeIndicator('#0D1440')}`),
};

module.exports = { SCREENS };
