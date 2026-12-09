// Pawdive demo screens: a focus timer where every dive earns pearls for an aquarium (navy, yellow, comic art).
const path = require('path');
const { img, statusBar, homeIndicator, page, ROOT } = require('./common');
const OUT = (n) => path.resolve(ROOT, 'public/data/projects', `pawdive-screen-${n}.png`);
const reef = (n) => img(`elements/images/reef/${n}.png`);
// Ranchers is this app's display face; loading it here leaves the shared FONTS (and older screens) alone.
const RANCH = '<link href="https://fonts.googleapis.com/css2?family=Ranchers&display=block" rel="stylesheet">';
const pg = (css, body) => page(css, body).replace('</head>', RANCH + '</head>');

const CSS = `
:root{--navy:#1C1A55;--navy2:#26236E;--card:#2E2B7E;--line:#3D3A93;--yellow:#FFD23F;--pink:#FF5FA8;--teal:#21D3C4;--ink:#14122B;--muted:#A8A6D6}
body{background:linear-gradient(180deg,#2B2B86 0%,#1C1A55 55%,#141245 100%);font-family:'Fredoka',sans-serif;color:#fff}
.rn{font-family:'Ranchers',sans-serif;letter-spacing:.5px}
.card{background:var(--card);border:3px solid var(--ink);border-radius:22px;box-shadow:0 5px 0 var(--ink)}
.pill{display:inline-flex;align-items:center;gap:6px;height:38px;padding:0 12px 0 6px;border-radius:999px;background:var(--navy2);border:3px solid var(--ink);font-weight:600;font-size:16px}
.pill img{width:26px;height:26px}
.btn{display:flex;align-items:center;justify-content:center;height:64px;border-radius:22px;background:var(--yellow);border:3px solid var(--ink);box-shadow:0 6px 0 var(--ink);color:var(--ink);font-family:'Ranchers',sans-serif;font-size:30px;letter-spacing:1px}
.bub{position:absolute;border-radius:50%;border:2.5px solid rgba(255,255,255,.55);background:rgba(255,255,255,.08)}
`;
const I = {
  flame: '<svg width="20" height="20" viewBox="0 0 24 24"><path d="M12 2c1 4 5 5.5 5 11a5 5 0 0 1-10 0c0-2.4 1.2-4 2.6-5.3.2 1.7 1 2.8 2.2 3.3C11.4 8 11 5 12 2z" fill="#FF8A2B" stroke="#14122B" stroke-width="1.6"/></svg>',
  lock: (s = 18) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24"><rect x="5" y="10" width="14" height="11" rx="3" fill="#FFD23F" stroke="#14122B" stroke-width="2"/><path d="M8 10V7.5a4 4 0 0 1 8 0V10" fill="none" stroke="#14122B" stroke-width="2.4"/></svg>`,
  gear: '<svg width="22" height="22" viewBox="0 0 24 24"><circle cx="12" cy="12" r="3.4" fill="none" stroke="#fff" stroke-width="2"/><path d="M12 2.8v2.6M12 18.6v2.6M2.8 12h2.6M18.6 12h2.6M5.5 5.5l1.8 1.8M16.7 16.7l1.8 1.8M5.5 18.5l1.8-1.8M16.7 7.3l1.8-1.8" stroke="#fff" stroke-width="2" stroke-linecap="round"/></svg>',
};
const pearlPill = (n) => `<span class="pill"><img src="${reef('reef-pearl')}">${n}</span>`;
// app icons a dive locks away: plain coloured tiles with a simple glyph (no real brands)
const APPS = [['#FF5FA8', 'M7 7h10v10H7z'], ['#21D3C4', 'M12 5l7 14H5z'], ['#FF8A2B', 'M12 5a7 7 0 1 1 0 14 7 7 0 0 1 0-14z'], ['#8E5CFF', 'M6 8h12M6 12h12M6 16h8'], ['#3FCB6B', 'M8 6l8 6-8 6z'], ['#FFD23F', 'M5 12h14M12 5v14']];
const appTile = ([c, d], s = 46) => `<div class="app" style="width:${s}px;height:${s}px;background:${c}"><svg width="${s * 0.5}" height="${s * 0.5}" viewBox="0 0 24 24"><path d="${d}" fill="${d.includes('h') && !d.includes('z') ? 'none' : '#fff'}" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg><i>${I.lock(16)}</i></div>`;

const SCREENS = {};

// ------------------------------------------------------------- 1 the porthole timer
const bolts = Array.from({ length: 10 }, (_, i) => { const a = (i / 10) * Math.PI * 2; return `<i class="bolt" style="left:${(150 + Math.cos(a) * 131 - 9).toFixed(1)}px;top:${(150 + Math.sin(a) * 131 - 9).toFixed(1)}px"></i>`; }).join('');
SCREENS.timer = {
  out: OUT('timer'),
  html: () => pg(CSS + `
.top{position:absolute;top:58px;left:16px;right:16px;display:flex;align-items:center;gap:8px}
.top .g{margin-left:auto;width:42px;height:42px;border-radius:50%;background:var(--navy2);border:3px solid var(--ink);display:flex;align-items:center;justify-content:center}
.t{position:absolute;top:116px;left:0;right:0;text-align:center;font-size:20px;font-weight:600;color:var(--muted)}
.port{position:absolute;top:152px;left:51px;width:300px;height:300px;border-radius:50%;background:radial-gradient(circle at 35% 30%,#FFE08E,#EBAE45 45%,#C47F27 100%);border:4px solid var(--ink);box-shadow:0 8px 0 var(--ink)}
.port .glass{position:absolute;left:34px;top:34px;width:224px;height:224px;border-radius:50%;background:radial-gradient(circle at 50% 35%,#3EC6E8,#1E6FA8 70%,#164C86);border:4px solid var(--ink);overflow:hidden}
.port .glass:after{content:'';position:absolute;left:30px;top:22px;width:70px;height:34px;border-radius:50%;border-top:7px solid rgba(255,255,255,.7);transform:rotate(-24deg)}
.bolt{position:absolute;width:18px;height:18px;border-radius:50%;background:#FFE08E;border:3px solid var(--ink)}
.clk{position:absolute;left:0;right:0;top:66px;text-align:center;font-family:'Ranchers',sans-serif;font-size:64px;line-height:1;color:#fff;text-shadow:0 4px 0 var(--ink);-webkit-text-stroke:2px var(--ink)}
.min{position:absolute;left:0;right:0;top:140px;text-align:center;font-size:16px;font-weight:600;color:#BFF3FF}
.fish{position:absolute;left:120px;top:168px;width:70px}
.len{position:absolute;top:478px;left:16px;right:16px;display:flex;gap:8px}
.len span{flex:1;height:48px;border-radius:16px;background:var(--navy2);border:3px solid var(--ink);display:flex;align-items:center;justify-content:center;font-weight:600;font-size:17px}
.len span.on{background:var(--yellow);color:var(--ink);box-shadow:0 4px 0 var(--ink)}
.lock{position:absolute;top:552px;left:16px;right:16px;padding:14px 16px}
.lock b{display:flex;align-items:center;gap:8px;font-size:17px;font-weight:600}
.lock small{display:block;color:var(--muted);font-size:13.5px;font-weight:500;margin-top:2px}
.apps{display:flex;gap:9px;margin-top:12px}
.app{position:relative;border-radius:14px;border:3px solid var(--ink);display:flex;align-items:center;justify-content:center;opacity:.85}
.app i{position:absolute;right:-8px;bottom:-8px}
.cta{position:absolute;left:16px;right:16px;bottom:38px}
`, `
${statusBar('#FFFFFF')}
<div class="top">${pearlPill('1,240')}<span class="pill" style="padding-left:10px">${I.flame} 12</span><div class="g">${I.gear}</div></div>
<div class="t">Ready to dive?</div>
<div class="port">${bolts}<div class="glass"><div class="clk">25:00</div><div class="min">minutes of focus</div><img class="fish" src="${reef('reef-fish-orange')}"></div></div>
<div class="len"><span>15</span><span class="on">25</span><span>45</span><span>60</span></div>
<div class="lock card"><b>${I.lock(20)} Locked while you dive</b><small>These apps stay shut until you surface</small><div class="apps">${APPS.map((a) => appTile(a)).join('')}</div></div>
<div class="cta"><div class="btn">DIVE IN</div></div>
${homeIndicator('#FFFFFF')}`),
};

// ------------------------------------------------------------- 2 a dive in progress
SCREENS.dive = {
  out: OUT('dive'),
  html: () => pg(CSS + `
body{background:linear-gradient(180deg,#2F8FD8 0%,#235FB4 30%,#1E2F86 62%,#151245 100%)}
.ray{position:absolute;top:-40px;width:60px;height:520px;background:linear-gradient(180deg,rgba(255,255,255,.28),rgba(255,255,255,0));transform-origin:top center}
.depth{position:absolute;top:66px;left:0;right:0;text-align:center;font-size:17px;font-weight:600;color:#D8F6FF}
.clk{position:absolute;top:96px;left:0;right:0;text-align:center;font-family:'Ranchers',sans-serif;font-size:104px;line-height:1;color:#fff;-webkit-text-stroke:3px var(--ink);text-shadow:0 6px 0 var(--ink)}
.cat{position:absolute;left:30px;top:300px;width:330px}
.earn{position:absolute;top:560px;left:50%;transform:translateX(-50%);display:flex;align-items:center;gap:8px;height:52px;padding:0 18px 0 8px;border-radius:999px;background:var(--yellow);border:3px solid var(--ink);box-shadow:0 5px 0 var(--ink);color:var(--ink);font-family:'Ranchers',sans-serif;font-size:26px;white-space:nowrap}
.earn img{width:38px;height:38px}
.meter{position:absolute;top:650px;left:24px;right:24px}
.meter .row{display:flex;justify-content:space-between;font-size:15px;font-weight:600;color:#D8F6FF;margin-bottom:8px}
.meter .bar{height:18px;border-radius:9px;background:rgba(0,0,0,.25);border:3px solid var(--ink);overflow:hidden}
.meter .bar i{display:block;width:42%;height:100%;background:linear-gradient(90deg,#21D3C4,#3FE0FF)}
.out{position:absolute;left:16px;right:16px;bottom:38px;height:58px;border-radius:20px;border:3px dashed rgba(255,255,255,.5);display:flex;align-items:center;justify-content:center;font-weight:600;font-size:18px;color:#D8F6FF}
.fish{position:absolute}
`, `
${statusBar('#FFFFFF')}
<i class="ray" style="left:40px;transform:rotate(18deg)"></i><i class="ray" style="left:170px;transform:rotate(6deg);width:80px"></i><i class="ray" style="left:300px;transform:rotate(-12deg)"></i>
<div class="depth">Depth 18 m · lock is on</div>
<div class="clk">24:56</div>
<img class="fish" src="${reef('reef-fish-violet')}" style="left:276px;top:250px;width:92px;transform:scaleX(-1)">
<img class="fish" src="${reef('reef-jellyfish')}" style="left:24px;top:240px;width:54px">
<img class="cat" src="${reef('pawdive-cat-swim')}">
<i class="bub" style="left:330px;top:330px;width:22px;height:22px"></i><i class="bub" style="left:350px;top:296px;width:14px;height:14px"></i><i class="bub" style="left:340px;top:270px;width:10px;height:10px"></i>
<div class="earn"><img src="${reef('reef-pearl')}">+12 PEARLS</div>
<div class="meter"><div class="row"><span>Dive progress</span><span>42%</span></div><div class="bar"><i></i></div></div>
<div class="out">Surface early</div>
${homeIndicator('#FFFFFF')}`),
};

// ------------------------------------------------------------- 3 the clam shop
const clamCard = (name, price, hue, glow) => `<div class="cl card"><div class="gl" style="background:${glow}"></div><img src="${reef('reef-clam')}" style="filter:hue-rotate(${hue}deg) saturate(1.1)"><b>${name}</b><span><img src="${reef('reef-pearl')}">${price}</span></div>`;
SCREENS.shop = {
  out: OUT('shop'),
  html: () => pg(CSS + `
.tabs{position:absolute;top:60px;left:16px;right:16px;display:flex;gap:6px;padding:5px;border-radius:20px;background:var(--navy2);border:3px solid var(--ink)}
.tabs span{flex:1;height:38px;border-radius:14px;display:flex;align-items:center;justify-content:center;font-weight:600;font-size:15px;color:var(--muted)}
.tabs span.on{background:var(--yellow);color:var(--ink)}
.h{position:absolute;top:128px;left:16px;right:16px;display:flex;align-items:center;justify-content:space-between}
.h b{font-family:'Ranchers',sans-serif;font-size:30px;letter-spacing:.5px}
.grid{position:absolute;top:184px;left:16px;right:16px;display:grid;grid-template-columns:1fr 1fr;gap:12px}
.cl{position:relative;height:214px;display:flex;flex-direction:column;align-items:center;justify-content:flex-end;padding-bottom:12px;overflow:hidden}
.cl .gl{position:absolute;left:50%;top:34px;width:150px;height:110px;margin-left:-75px;border-radius:50%;filter:blur(16px);opacity:.75}
.cl > img{position:relative;width:128px;margin-bottom:8px}
.cl b{position:relative;font-family:'Ranchers',sans-serif;font-size:20px;letter-spacing:.5px}
.cl span{position:relative;display:flex;align-items:center;gap:4px;margin-top:4px;height:30px;padding:0 10px 0 4px;border-radius:999px;background:rgba(0,0,0,.25);font-weight:600;font-size:15px}
.cl span img{width:22px;height:22px}
.myst{position:absolute;top:648px;left:16px;right:16px;height:96px;display:flex;align-items:center;gap:14px;padding:0 16px;background:linear-gradient(90deg,#3B2F9E,#6B3FE0)}
.myst .q{width:62px;height:62px;border-radius:18px;background:rgba(0,0,0,.25);border:3px solid var(--ink);display:flex;align-items:center;justify-content:center;font-family:'Ranchers',sans-serif;font-size:34px;color:var(--yellow)}
.myst b{display:block;font-family:'Ranchers',sans-serif;font-size:22px}
.myst small{font-size:13.5px;color:#D9D2FF;font-weight:500}
`, `
${statusBar('#FFFFFF')}
<div class="tabs"><span class="on">Clams</span><span>My fish</span><span>Stats</span></div>
<div class="h"><b>Mystery clams</b>${pearlPill('1,240')}</div>
<div class="grid">${clamCard('COMMON', '50', 140, '#3FE0FF')}${clamCard('UNCOMMON', '250', 0, '#FF9BD5')}${clamCard('RARE', '1,200', 230, '#8E5CFF')}${clamCard('LEGENDARY', '5,000', 300, '#FFD23F')}</div>
<div class="myst card"><div class="q">??</div><div><b>MYTHIC CLAM</b><small>Keep a 30 day streak to unlock</small></div><span style="margin-left:auto">${I.lock(26)}</span></div>
${homeIndicator('#FFFFFF')}`),
};

// ------------------------------------------------------------- 4 the aquarium
SCREENS.aquarium = {
  out: OUT('aquarium'),
  html: () => pg(CSS + `
body{background:linear-gradient(180deg,#3FC6EE 0%,#2A86D6 38%,#2B3FA8 75%,#2A2770 100%)}
.ray{position:absolute;top:-30px;width:70px;height:600px;background:linear-gradient(180deg,rgba(255,255,255,.3),rgba(255,255,255,0));transform-origin:top center}
.hd{position:absolute;top:58px;left:16px;right:16px;display:flex;align-items:center;justify-content:space-between}
.hd b{font-family:'Ranchers',sans-serif;font-size:30px;-webkit-text-stroke:1.5px var(--ink);text-shadow:0 4px 0 var(--ink)}
.cnt{position:absolute;top:104px;left:16px;font-size:16px;font-weight:600;color:#E6FBFF}
.a{position:absolute}
.sand{position:absolute;left:-20px;right:-20px;bottom:-30px;height:150px;border-radius:50% 50% 0 0/40px 40px 0 0;background:#F2C47A;border-top:4px solid var(--ink)}
.feed{position:absolute;right:16px;bottom:36px;height:52px;padding:0 18px;border-radius:18px;background:var(--yellow);border:3px solid var(--ink);box-shadow:0 5px 0 var(--ink);display:flex;align-items:center;font-family:'Ranchers',sans-serif;font-size:22px;color:var(--ink)}
.new{position:absolute;left:16px;bottom:36px;height:52px;padding:0 14px;border-radius:18px;background:rgba(20,18,43,.55);border:3px solid var(--ink);display:flex;align-items:center;gap:8px;font-weight:600;font-size:15px}
.new img{width:34px}
`, `
${statusBar('#FFFFFF')}
<i class="ray" style="left:30px;transform:rotate(16deg)"></i><i class="ray" style="left:190px;transform:rotate(4deg);width:90px"></i><i class="ray" style="left:320px;transform:rotate(-14deg)"></i>
<div class="hd"><b>MY AQUARIUM</b>${pearlPill('1,240')}</div>
<div class="cnt">14 fish · 3 rare</div>
<img class="a" src="${reef('reef-fish-angel')}" style="left:240px;top:150px;width:96px">
<img class="a" src="${reef('reef-fish-orange')}" style="left:36px;top:206px;width:150px">
<img class="a" src="${reef('reef-jellyfish')}" style="left:300px;top:330px;width:62px">
<img class="a" src="${reef('reef-fish-puffer')}" style="left:150px;top:340px;width:110px">
<img class="a" src="${reef('reef-fish-violet')}" style="left:20px;top:430px;width:140px;transform:scaleX(-1)">
<img class="a" src="${reef('reef-fish-angler')}" style="left:232px;top:500px;width:140px;transform:scaleX(-1)">
<i class="bub" style="left:60px;top:150px;width:16px;height:16px"></i><i class="bub" style="left:76px;top:126px;width:10px;height:10px"></i><i class="bub" style="left:340px;top:250px;width:14px;height:14px"></i>
<img class="a" src="${reef('reef-seaweed')}" style="left:-10px;top:570px;width:110px">
<img class="a" src="${reef('reef-coral-pink')}" style="left:252px;top:600px;width:150px">
<div class="sand"></div>
<img class="a" src="${reef('reef-brain-coral')}" style="left:110px;top:716px;width:130px">
<img class="a" src="${reef('reef-starfish')}" style="left:226px;top:752px;width:56px">
<div class="new"><img src="${reef('reef-clam')}">New fish today</div>
<div class="feed">FEED</div>
${homeIndicator('#FFFFFF')}`),
};

// ------------------------------------------------------------- 5 stats: how deep this week went
const DAYS = [['M', 45], ['T', 70], ['W', 35], ['T', 95], ['F', 120], ['S', 60], ['S', 25]];
SCREENS.stats = {
  out: OUT('stats'),
  html: () => pg(CSS + `
.hd{position:absolute;top:60px;left:16px;right:16px;display:flex;align-items:center;justify-content:space-between}
.hd b{font-family:'Ranchers',sans-serif;font-size:30px}
.big{position:absolute;top:120px;left:16px;right:16px;padding:16px 18px;display:flex;align-items:center;gap:14px}
.big .n{font-family:'Ranchers',sans-serif;font-size:64px;line-height:1;color:var(--yellow);-webkit-text-stroke:2px var(--ink);text-shadow:0 4px 0 var(--ink)}
.big small{display:block;font-size:14px;color:var(--muted);font-weight:600}
.big b{font-size:19px;font-weight:600}
.chart{position:absolute;top:262px;left:16px;right:16px;height:300px;padding:14px 14px 0}
.chart .lab{font-size:15px;font-weight:600;color:var(--muted)}
.bars{position:absolute;left:14px;right:14px;top:48px;bottom:36px;display:flex;gap:10px;align-items:flex-start;border-top:3px dashed rgba(63,224,255,.5)}
.bars div{flex:1;border-radius:0 0 14px 14px;border:3px solid var(--ink);border-top:0;background:linear-gradient(180deg,#3FE0FF,#2A6FD6)}
.bars div.top{background:linear-gradient(180deg,#FFE27A,#FF8A2B)}
.days{position:absolute;left:14px;right:14px;bottom:8px;display:flex;gap:10px}
.days span{flex:1;text-align:center;font-size:13px;font-weight:600;color:var(--muted)}
.tiles{position:absolute;top:580px;left:16px;right:16px;display:grid;grid-template-columns:1fr 1fr;gap:12px}
.tile{height:92px;padding:12px 14px}
.tile small{font-size:13px;color:var(--muted);font-weight:600}
.tile b{display:flex;align-items:center;gap:6px;font-family:'Ranchers',sans-serif;font-size:32px;margin-top:4px}
.tile b img{width:30px}
.tip{position:absolute;left:16px;right:16px;bottom:40px;text-align:center;font-size:15px;font-weight:500;color:var(--muted)}
`, `
${statusBar('#FFFFFF')}
<div class="hd"><b>YOUR DIVES</b><span class="pill" style="padding-left:10px">${I.flame} 12 days</span></div>
<div class="big card"><div class="n">120</div><div><small>DEEPEST DIVE</small><b>minutes on Friday</b></div><img src="${reef('reef-fish-angler')}" style="margin-left:auto;width:78px"></div>
<div class="chart card"><div class="lab">Minutes this week</div><div class="bars">${DAYS.map(([, m]) => `<div class="${m === 120 ? 'top' : ''}" style="height:${Math.round((m / 120) * 100)}%"></div>`).join('')}</div><div class="days">${DAYS.map(([d]) => `<span>${d}</span>`).join('')}</div></div>
<div class="tiles"><div class="tile card"><small>Focus time</small><b>7 h 30</b></div><div class="tile card"><small>Pearls earned</small><b><img src="${reef('reef-pearl')}">860</b></div><div class="tile card"><small>Apps kept shut</small><b>214</b></div><div class="tile card"><small>Fish found</small><b><img src="${reef('reef-fish-orange')}" style="width:40px">14</b></div></div>
<div class="tip">Dive 3 more days to hatch a rare clam</div>
${homeIndicator('#FFFFFF')}`),
};

module.exports = { SCREENS };
