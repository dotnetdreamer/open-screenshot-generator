// Strutly demo screens.
const path = require('path');
const { img, statusBar, homeIndicator, page, ROOT } = require('./common');
const OUT = (n) => path.resolve(ROOT, 'public/data/projects', `strutly-screen-${n}.png`);
const av = (n) => img(`elements/images/cartoon/cartoon-avatar-${n}.png`);
const walker = (n) => img(`elements/images/cartoon/cartoon-${n}.png`);
const comic = (n) => img(`elements/images/comic/comic-${n}.png`);

const CSS = `
:root{--ink:#17171C;--sky:#8ED8F5;--orange:#FF8A3D;--yellow:#FFD84A;--cream:#FFF5E6;--purple:#8B5CF6;--mint:#55D69C;--pink:#FF6FA8;--blue:#4FA3FF;--muted:#6E6A75}
body{background:var(--cream);font-family:'Baloo 2',sans-serif;color:var(--ink)}
.card{background:#fff;border:2.5px solid var(--ink);border-radius:22px;box-shadow:0 4px 0 var(--ink);position:relative}
.lil{font-family:'Lilita One',sans-serif;font-weight:400;letter-spacing:.3px}
.top{position:absolute;top:58px;left:20px;right:20px;display:flex;align-items:center;gap:12px}
.top .me{width:46px;height:46px}
.top .hi{font-weight:800;font-size:22px;line-height:1.05}
.top .sub{font-weight:600;font-size:14px;color:var(--muted);line-height:1.1}
.iconbtn{margin-left:auto;width:44px;height:44px;border-radius:50%;background:#fff;border:2.5px solid var(--ink);box-shadow:0 3px 0 var(--ink);display:flex;align-items:center;justify-content:center}
.chip{display:inline-flex;align-items:center;gap:5px;background:#fff;border:2px solid var(--ink);border-radius:999px;padding:1px 10px 0;font-weight:700;font-size:13px;line-height:22px}
.tabs{position:absolute;left:0;right:0;bottom:0;height:88px;background:#fff;border-top:2.5px solid var(--ink);display:flex;justify-content:space-around;padding:10px 8px 0}
.tab{display:flex;flex-direction:column;align-items:center;gap:1px;font-weight:700;font-size:12px;color:#8C8794;width:76px}
.tab svg{width:28px;height:28px}
.tab.on{color:var(--ink)}
.tab.on .ic{background:var(--orange);border:2px solid var(--ink);border-radius:14px;box-shadow:0 2px 0 var(--ink)}
.ic{width:52px;height:32px;display:flex;align-items:center;justify-content:center}
.btn{display:flex;align-items:center;justify-content:center;gap:8px;height:58px;border-radius:999px;background:var(--orange);border:2.5px solid var(--ink);box-shadow:0 4px 0 var(--ink);font-weight:800;font-size:20px;color:var(--ink)}
.btn.white{background:#fff}
`;

const ICON = {
  bell: '<svg width="22" height="22" viewBox="0 0 24 24"><path d="M12 3c-3.3 0-6 2.6-6 6v3.6L4.3 15.4c-.4.7.1 1.6.9 1.6h13.6c.8 0 1.3-.9.9-1.6L18 12.6V9c0-3.4-2.7-6-6-6z" fill="#FFD84A" stroke="#17171C" stroke-width="2" stroke-linejoin="round"/><path d="M9.5 19.5c.5 1 1.4 1.5 2.5 1.5s2-.5 2.5-1.5" fill="none" stroke="#17171C" stroke-width="2" stroke-linecap="round"/></svg>',
  shoe: (c) => `<svg viewBox="0 0 28 28"><path d="M3 19v-5c0-3 2-5 5-5h1.5c1 0 1.7.6 2.1 1.4l.9 1.8c3 .7 6.5 1 9 1.6 2 .5 3.5 1.8 3.5 3.8V19c0 1.2-.9 2-2 2H5c-1.1 0-2-.8-2-2z" fill="${c}" stroke="#17171C" stroke-width="2" stroke-linejoin="round"/><path d="M4 17.5h20" stroke="#17171C" stroke-width="1.8"/></svg>`,
  podium: (c) => `<svg viewBox="0 0 28 28"><rect x="10" y="6" width="8" height="17" rx="1.5" fill="${c}" stroke="#17171C" stroke-width="2"/><rect x="2.5" y="12" width="8" height="11" rx="1.5" fill="#fff" stroke="#17171C" stroke-width="2"/><rect x="17.5" y="15" width="8" height="8" rx="1.5" fill="#fff" stroke="#17171C" stroke-width="2"/></svg>`,
  tee: (c) => `<svg viewBox="0 0 28 28"><path d="M10 4l4 2.5L18 4l7 4-3 5-2.5-1.2V24H8.5V11.8L6 13 3 8z" fill="${c}" stroke="#17171C" stroke-width="2" stroke-linejoin="round"/></svg>`,
  crew: (c) => `<svg viewBox="0 0 28 28"><circle cx="10" cy="10" r="4.5" fill="${c}" stroke="#17171C" stroke-width="2"/><circle cx="19.5" cy="11" r="3.8" fill="#fff" stroke="#17171C" stroke-width="2"/><path d="M2.5 23c.5-4.5 3.6-7 7.5-7s7 2.5 7.5 7z" fill="${c}" stroke="#17171C" stroke-width="2" stroke-linejoin="round"/><path d="M17 16.6c.8-.4 1.6-.6 2.5-.6 3.3 0 5.8 2.2 6.2 6h-7" fill="#fff" stroke="#17171C" stroke-width="2" stroke-linejoin="round"/></svg>`,
  flame: '<svg width="16" height="18" viewBox="0 0 16 18"><path d="M8 1c1 3 4.5 4.5 4.5 9A4.5 4.5 0 0 1 8 15a4.5 4.5 0 0 1-4.5-5c0-2 1-3.2 2-4 .2 1.5.8 2.4 1.6 2.8C7 6 6.8 3.4 8 1z" fill="#FF6A2B" stroke="#17171C" stroke-width="1.6" stroke-linejoin="round"/></svg>',
  flag: '<svg width="30" height="40" viewBox="0 0 30 40"><rect x="2" y="2" width="3" height="36" rx="1.5" fill="#17171C"/><g stroke="#17171C" stroke-width="1.6"><rect x="5" y="3" width="22" height="16" fill="#fff"/></g><rect x="5" y="3" width="5.5" height="5.3" fill="#17171C"/><rect x="16" y="3" width="5.5" height="5.3" fill="#17171C"/><rect x="10.5" y="8.3" width="5.5" height="5.3" fill="#17171C"/><rect x="21.5" y="8.3" width="5.5" height="5.3" fill="#17171C"/><rect x="5" y="13.6" width="5.5" height="5.3" fill="#17171C"/><rect x="16" y="13.6" width="5.5" height="5.3" fill="#17171C"/></svg>',
  coin: '<svg width="20" height="20" viewBox="0 0 20 20"><circle cx="10" cy="10" r="8" fill="#FFD84A" stroke="#17171C" stroke-width="2"/><path d="M10 5.8v8.4M7.6 8c.4-1 1.3-1.4 2.4-1.4 1.3 0 2.3.6 2.3 1.6 0 2.3-4.8 1.2-4.8 3.6 0 1 1 1.7 2.5 1.7 1.2 0 2.1-.5 2.5-1.4" fill="none" stroke="#17171C" stroke-width="1.5" stroke-linecap="round"/></svg>',
  back: '<svg width="22" height="22" viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7" fill="none" stroke="#17171C" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  share: '<svg width="22" height="22" viewBox="0 0 24 24"><path d="M12 15V4M7.5 8.5 12 4l4.5 4.5" fill="none" stroke="#17171C" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/><path d="M5 12v6.5c0 1 .8 1.5 1.6 1.5h10.8c.8 0 1.6-.5 1.6-1.5V12" fill="none" stroke="#17171C" stroke-width="2.6" stroke-linecap="round"/></svg>',
  check: '<svg width="16" height="16" viewBox="0 0 16 16"><path d="M3.5 8.5l3 3 6-7" fill="none" stroke="#17171C" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  plus: '<svg width="20" height="20" viewBox="0 0 20 20"><path d="M10 4v12M4 10h12" stroke="#17171C" stroke-width="3" stroke-linecap="round"/></svg>',
  wave: '<svg width="18" height="18" viewBox="0 0 24 24"><path d="M7 12.5V6.8c0-.9.7-1.6 1.6-1.6s1.6.7 1.6 1.6V11m0-5.5V4.6c0-.9.7-1.6 1.6-1.6s1.6.7 1.6 1.6V11m0-5.4c0-.9.7-1.6 1.6-1.6s1.6.7 1.6 1.6V12m0-3.6c0-.9.7-1.6 1.6-1.6s1.6.7 1.6 1.6v5.2c0 4-3 7.4-7.2 7.4-2.6 0-4.4-1.2-5.8-3.2l-3-4.6c-.5-.8-.2-1.8.6-2.2.7-.3 1.5-.1 1.9.5L7 15" fill="#FFD84A" stroke="#17171C" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>',
};

const tabs = (on) => `<nav class="tabs">${[['Race', 'shoe'], ['Ranks', 'podium'], ['Closet', 'tee'], ['Crew', 'crew']].map(([l, i]) => `<div class="tab${l === on ? ' on' : ''}"><div class="ic">${ICON[i](l === on ? '#FFFFFF' : '#FFFFFF')}</div>${l}</div>`).join('')}</nav>`;

// a small desert scene, drawn in SVG behind the walkers
const desert = (w, h, opts = {}) => `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" style="position:absolute;inset:0">
  <defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#7CCFF2"/><stop offset="1" stop-color="#BFE9F9"/></linearGradient></defs>
  <rect width="${w}" height="${h}" fill="url(#sky)"/>
  <circle cx="${w * 0.82}" cy="${h * 0.22}" r="${h * 0.12}" fill="#FFD84A" stroke="#17171C" stroke-width="2.5"/>
  <path d="M${w * 0.06} ${h * 0.3} a14 14 0 0 1 20 -12 a18 18 0 0 1 32 -4 a14 14 0 0 1 22 10 a10 10 0 0 1 4 14 h-70 a8 8 0 0 1 -8 -8z" fill="#fff" stroke="#17171C" stroke-width="2.2"/>
  <path d="M0 ${h * 0.62} L${w * 0.08} ${h * 0.62} L${w * 0.11} ${h * 0.46} L${w * 0.27} ${h * 0.46} L${w * 0.3} ${h * 0.62} L${w * 0.58} ${h * 0.62} L${w * 0.6} ${h * 0.52} L${w * 0.72} ${h * 0.52} L${w * 0.75} ${h * 0.62} L${w} ${h * 0.62} V${h} H0 Z" fill="#F3A15C" stroke="#17171C" stroke-width="2.2" stroke-linejoin="round"/>
  <path d="M0 ${h * 0.7} Q${w * 0.3} ${h * 0.64} ${w * 0.55} ${h * 0.68} T${w} ${h * 0.66} V${h} H0 Z" fill="#F8C26E" stroke="#17171C" stroke-width="2.2"/>
  <path d="M-10 ${h * 0.95} Q${w * 0.35} ${h * 0.78} ${w * 0.6} ${h * 0.84} T${w + 10} ${h * 0.78}" fill="none" stroke="#FFE3A6" stroke-width="${h * 0.09}" stroke-linecap="round"/>
  <path d="M-10 ${h * 0.95} Q${w * 0.35} ${h * 0.78} ${w * 0.6} ${h * 0.84} T${w + 10} ${h * 0.78}" fill="none" stroke="#E9A55A" stroke-width="2" stroke-dasharray="7 8" stroke-linecap="round"/>
  ${opts.cactus !== false ? `<path transform="translate(${w * 0.08} ${h * 0.56}) scale(${h / 420})" d="M40 96 L40 60 L30 60 Q18 60 18 48 L18 30 Q18 24 25 24 Q32 24 32 30 L32 46 L40 46 L40 18 Q40 8 50 8 Q60 8 60 18 L60 40 L68 40 L68 24 Q68 18 75 18 Q82 18 82 24 L82 42 Q82 54 70 54 L60 54 L60 96 Z" fill="#3FB56B" stroke="#17171C" stroke-width="${2.2 * 420 / h}" stroke-linejoin="round"/>` : ''}
</svg>`;

const SCREENS = {};

// ---------------------------------------------------------------- 1 race
SCREENS.race = {
  out: OUT('race'),
  html: () => page(CSS + `
.race{position:absolute;top:122px;left:16px;right:16px;height:196px;background:var(--sky);padding:14px 16px}
.race .row{display:flex;justify-content:space-between;align-items:center}
.race .label{font-weight:800;font-size:19px}
.track{position:relative;margin-top:22px;height:58px;border-radius:999px;background:var(--ink);border:2.5px solid var(--ink)}
.track .dash{position:absolute;left:22px;right:46px;top:26px;height:0;border-top:3px dashed #ffffff88}
.mk{position:absolute;top:-20px;width:46px;height:47px;margin-left:-23px}
.mk.you{top:-30px;width:58px;height:60px;margin-left:-29px;filter:drop-shadow(0 0 0 #fff)}
.you-ring{position:absolute;top:-34px;width:66px;height:66px;margin-left:-33px;border-radius:50%;border:4px solid var(--orange)}
.track .flag{position:absolute;right:6px;top:-16px}
.race .note{margin-top:18px;font-weight:700;font-size:16px;display:flex;justify-content:space-between}
.race .note b{font-weight:800}
.steps{position:absolute;top:336px;left:22px;right:22px}
.steps .big{font-size:76px;line-height:.9}
.steps .unit{font-weight:700;font-size:18px;color:var(--muted);margin-top:2px}
.steps .rowx{display:flex;align-items:flex-end;justify-content:space-between}
.streak{display:flex;align-items:center;gap:6px;background:#fff;border:2.5px solid var(--ink);border-radius:16px;box-shadow:0 3px 0 var(--ink);padding:6px 12px 4px;font-weight:800;font-size:16px}
.bar{margin-top:14px;height:22px;border-radius:999px;background:#fff;border:2.5px solid var(--ink);overflow:hidden}
.bar i{display:block;height:100%;background:var(--orange);border-right:2.5px solid var(--ink)}
.goal{display:flex;justify-content:space-between;font-weight:700;font-size:14px;color:var(--muted);margin-top:6px}
.scene{position:absolute;top:516px;left:16px;right:16px;height:258px;overflow:hidden}
.scene img{position:absolute}
.scene .tag{position:absolute;left:12px;top:12px;z-index:3}
`, `
${statusBar()}
<div class="top"><img class="me" src="${av('ponytail')}"><div><div class="hi">Morning, Maya</div><div class="sub">Family race · day 12</div></div><div class="iconbtn">${ICON.bell}</div></div>
<div class="race card">
  <div class="row"><span class="label">Today's race</span><span class="chip">Ends in 6h 12m</span></div>
  <div class="track"><div class="dash"></div>
    <img class="mk" style="left:13%" src="${av('cap')}">
    <img class="mk" style="left:36%" src="${av('shades')}">
    <div class="you-ring" style="left:58%"></div><img class="mk you" style="left:58%" src="${av('ponytail')}">
    <img class="mk" style="left:79%" src="${av('curls')}">
    <div class="flag">${ICON.flag}</div>
  </div>
  <div class="note"><span><b>2nd</b> · 340 steps behind Leo</span><span>4 racing</span></div>
</div>
<div class="steps">
  <div class="rowx"><div><div class="big lil">8,412</div><div class="unit">steps today</div></div><div class="streak">${ICON.flame} 12 day streak</div></div>
  <div class="bar"><i style="width:84%"></i></div>
  <div class="goal"><span>84% of your 10,000 goal</span><span>5.9 km</span></div>
</div>
<div class="scene card">${desert(366, 254)}
  <span class="chip tag">Live race view</span>
  <img src="${walker('sprint-hoodie')}" style="height:118px;left:20px;top:110px">
  <img src="${walker('ponytail-walk')}" style="height:136px;left:150px;top:96px">
  <img src="${walker('power-walk')}" style="height:126px;left:256px;top:104px">
</div>
${tabs('Race')}
${homeIndicator()}`),
};

// ---------------------------------------------------------------- 2 results
const row = (rank, a, name, handle, steps, me) => `<div class="lr${me ? ' me' : ''}"><span class="rk lil">${rank}</span><img src="${av(a)}"><div class="nm"><b>${name}</b><span>${handle}</span></div><div class="st"><b class="lil">${steps}</b><span>steps</span></div></div>`;
SCREENS.results = {
  out: OUT('results'),
  html: () => page(CSS + `
.hdr{position:absolute;top:60px;left:18px;right:18px;display:flex;align-items:center;justify-content:space-between}
.hdr .t{font-weight:800;font-size:21px}
.hero{position:absolute;top:120px;left:16px;right:16px;height:206px;background:var(--orange);padding:18px 20px;overflow:hidden}
.hero .crown{position:absolute;right:14px;top:16px;width:96px;transform:rotate(12deg)}
.hero .place{font-size:50px;color:#fff;-webkit-text-stroke:2.5px var(--ink);paint-order:stroke fill;text-shadow:0 4px 0 var(--ink);line-height:1}
.hero .what{font-weight:800;font-size:19px;margin-top:6px}
.hero .meta{display:flex;gap:8px;margin-top:14px}
.board{position:absolute;top:346px;left:16px;right:16px}
.board h3{margin:0 4px 8px;font-size:18px;font-weight:800;display:flex;justify-content:space-between}
.board h3 span{font-weight:700;color:var(--muted);font-size:14px}
.lr{display:flex;align-items:center;gap:12px;height:66px;padding:0 14px;background:#fff;border:2.5px solid var(--ink);border-radius:18px;margin-bottom:9px;box-shadow:0 3px 0 var(--ink)}
.lr .rk{width:26px;font-size:24px;text-align:center}
.lr img{width:44px;height:45px}
.lr .nm{display:flex;flex-direction:column;line-height:1.1;flex:1}
.lr .nm b{font-size:18px;font-weight:800}
.lr .nm span{font-size:13px;color:var(--muted);font-weight:600}
.lr .st{display:flex;flex-direction:column;align-items:flex-end;line-height:1}
.lr .st b{font-size:22px;font-weight:400}
.lr .st span{font-size:12px;color:var(--muted);font-weight:700}
.lr.me{background:var(--yellow)}
.cta{position:absolute;left:16px;right:16px;bottom:36px}
`, `
${statusBar()}
<div class="hdr"><div class="iconbtn" style="margin:0">${ICON.back}</div><div class="t">Tuesday's race</div><div class="iconbtn" style="margin:0">${ICON.share}</div></div>
<div class="hero card"><img class="crown" src="${comic('crown')}"><div class="place lil">1st place!</div><div class="what">You beat 4 friends today</div><div class="meta"><span class="chip">18,204 steps</span><span class="chip">12.8 km</span></div></div>
<div class="board"><h3>Final standings <span>Dec 1</span></h3>
${row(1, 'ponytail', 'You', '@maya', '18,204', true)}
${row(2, 'curls', 'Leo', '@leo.walks', '15,690')}
${row(3, 'cap', 'Priya', '@priyastep', '11,322')}
${row(4, 'shades', 'Sam', '@samstruts', '9,815')}
${row(5, 'afro', 'Jonah', '@jojo', '7,402')}
</div>
<div class="cta"><div class="btn">New race at 6:00 AM</div></div>
${homeIndicator()}`),
};

// ---------------------------------------------------------------- 3 closet
const item = (src, price, sel, w = 86) => `<div class="it${sel ? ' sel' : ''}"><img src="${comic(src)}" style="width:${w}px">${sel ? `<span class="ok">${ICON.check}</span>` : ''}<span class="pr">${price === 'Owned' ? 'Owned' : ICON.coin + ' ' + price}</span></div>`;
SCREENS.closet = {
  out: OUT('closet'),
  html: () => page(CSS + `
.hdr{position:absolute;top:60px;left:20px;right:20px;display:flex;align-items:center;justify-content:space-between}
.hdr .t{font-size:30px}
.stage{position:absolute;top:116px;left:16px;right:16px;height:330px;background:var(--sky);overflow:hidden}
.stage .disc{position:absolute;left:50%;bottom:26px;width:230px;height:54px;margin-left:-115px;border-radius:50%;background:#FFD84A;border:2.5px solid var(--ink)}
.stage .hero{position:absolute;left:50%;bottom:44px;height:262px;transform:translateX(-50%)}
.stage .name{position:absolute;left:14px;top:12px}
.stage .rot{position:absolute;right:14px;top:12px}
.seg{position:absolute;top:462px;left:16px;right:16px;height:48px;border-radius:999px;background:#fff;border:2.5px solid var(--ink);display:flex;padding:4px;gap:4px}
.seg div{flex:1;border-radius:999px;display:flex;align-items:center;justify-content:center;font-weight:800;font-size:16px;color:#77727F}
.seg .on{background:var(--ink);color:#fff}
.grid{position:absolute;top:526px;left:16px;right:16px;display:grid;grid-template-columns:repeat(3,1fr);gap:10px}
.it{height:112px;background:#fff;border:2.5px solid var(--ink);border-radius:18px;box-shadow:0 3px 0 var(--ink);display:flex;flex-direction:column;align-items:center;justify-content:center;position:relative;padding-bottom:20px}
.it img{max-height:64px;object-fit:contain}
.it .pr{position:absolute;bottom:6px;display:flex;align-items:center;gap:3px;font-weight:800;font-size:14px}
.it .pr svg{width:16px;height:16px}
.it.sel{background:#FFF1C2;border-color:var(--ink);box-shadow:0 0 0 3px var(--orange),0 3px 0 3px var(--ink)}
.it .ok{position:absolute;top:-9px;right:-9px;width:26px;height:26px;border-radius:50%;background:var(--mint);border:2.5px solid var(--ink);display:flex;align-items:center;justify-content:center}
.cta{position:absolute;left:16px;right:16px;bottom:36px}
`, `
${statusBar()}
<div class="hdr"><div class="t lil">Closet</div><span class="chip" style="font-size:16px;line-height:28px;padding:2px 12px 0">${ICON.coin} 1,240</span></div>
<div class="stage card"><span class="chip name">Maya · Level 9</span><span class="chip rot">Spin</span><div class="disc"></div><img class="hero" src="${walker('wave')}"></div>
<div class="seg"><div>Hair</div><div class="on">Tops</div><div>Bottoms</div><div>Kicks</div></div>
<div class="grid">
${item('tee', 'Owned', true, 84)}${item('cap', '120', false, 92)}${item('bucket-hat', '180', false, 92)}
${item('shades', '90', false, 96)}${item('sneaker', '240', false, 98)}${item('bottle', '60', false, 34)}
</div>
<div class="cta"><div class="btn">Wear it</div></div>
${homeIndicator()}`),
};


// ---------------------------------------------------------------- 5 crew
const friend = (a, name, status, btn, live) => `<div class="fr"><div class="ava"><img src="${av(a)}">${live ? '<i></i>' : ''}</div><div class="nm"><b>${name}</b><span>${status}</span></div><div class="nb${btn === 'Nudge' ? '' : ' alt'}">${btn === 'Nudge' ? ICON.wave : ''}${btn}</div></div>`;
SCREENS.crew = {
  out: OUT('crew'),
  html: () => page(CSS + `
.hdr{position:absolute;top:60px;left:20px;right:20px;display:flex;align-items:center;justify-content:space-between}
.hdr .t{font-size:30px}
.inv{position:absolute;top:118px;left:16px;right:16px;height:178px;background:var(--purple);padding:16px 18px;overflow:hidden;color:#fff}
.inv h4{margin:0;font-size:24px;line-height:1.05;font-weight:400;-webkit-text-stroke:2px var(--ink);paint-order:stroke fill;text-shadow:0 3px 0 var(--ink);max-width:200px}
.inv p{margin:6px 0 0;font-weight:700;font-size:15px;max-width:210px;line-height:1.2}
.inv img{position:absolute;right:-6px;bottom:-18px;height:178px}
.inv .btn{position:absolute;left:18px;bottom:14px;height:44px;font-size:16px;padding:0 16px}
.sec{position:absolute;top:314px;left:22px;right:22px;font-weight:800;font-size:18px;display:flex;justify-content:space-between}
.sec span{color:var(--muted);font-size:14px;font-weight:700}
.list{position:absolute;top:350px;left:16px;right:16px}
.fr{display:flex;align-items:center;gap:12px;height:72px;padding:0 12px;background:#fff;border:2.5px solid var(--ink);border-radius:18px;margin-bottom:9px;box-shadow:0 3px 0 var(--ink)}
.fr .ava{position:relative;width:48px;height:49px}
.fr .ava img{width:48px;height:49px}
.fr .ava i{position:absolute;right:-2px;bottom:0;width:15px;height:15px;border-radius:50%;background:#2ECC71;border:2.5px solid var(--ink)}
.fr .nm{display:flex;flex-direction:column;line-height:1.12;flex:1}
.fr .nm b{font-size:18px;font-weight:800}
.fr .nm span{font-size:13.5px;color:var(--muted);font-weight:600}
.nb{display:flex;align-items:center;gap:4px;height:38px;padding:0 12px;border-radius:999px;background:var(--yellow);border:2.5px solid var(--ink);font-weight:800;font-size:15px;box-shadow:0 2px 0 var(--ink)}
.nb.alt{background:#fff}
`, `
${statusBar()}
<div class="hdr"><div class="t lil">Your crew</div><div class="iconbtn" style="margin:0">${ICON.plus}</div></div>
<div class="inv card"><h4 class="lil">Race with friends</h4><p>Send a link. Your first race starts tomorrow.</p><img src="${walker('fist-pump')}"><div class="btn">Share invite</div></div>
<div class="sec">Walking now <span>6 friends</span></div>
<div class="list">
${friend('curls', 'Leo', 'Out walking · 3,210 steps', 'Nudge', true)}
${friend('cap', 'Priya', 'Out walking · 2,874 steps', 'Nudge', true)}
${friend('shades', 'Sam', 'Last walk 2h ago', 'Cheer', false)}
${friend('headphones', 'Kofi', 'Last walk 5h ago', 'Cheer', false)}
${friend('spiky', 'Ana', 'Joined this week', 'Cheer', false)}
</div>
${tabs('Crew')}
${homeIndicator()}`),
};

module.exports = { SCREENS };
