// Kelpwell demo screens: the day's summary, the treatment page and a meal scan. Every dose,
// time, date and amount on them is made up. The meal on the scan screen is the Images
// library's licensed photo of a chicken and salad plate (food-drink-as834740214) on a table
// drawn here; the icons, rings, the chart and the body map are drawn here too.
const path = require('path');
const { statusBar, page, img, ROOT } = require('./common');
const OUT = (n) => path.resolve(ROOT, 'public/data/projects', `kelpwell-glp1-screen-${n}.jpg`);
const INTER = '<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=block" rel="stylesheet">';
const withInter = (html) => html.replace('</head>', INTER + '</head>');
const PLATE = img('elements/images/food-drink/food-drink-as834740214.png');

const CSS = `
:root{--ink:#16152B;--muted:#8A88A0;--line:#ECEAF4;--bg:#F5F4FA;--purple:#6B57D8;--deep:#3D2F8C;--lav:#EEEBFD;--flame:#F0506E;--flamesoft:#FDE8EC;--blue:#3B82D6;--bluesoft:#E6F0FB;--green:#74B33C;--greensoft:#EEF6E4;--orange:#F08A24;--orangesoft:#FDF0E2;--teal:#22BFA9;--tealsoft:#E2F7F3}
body{background:var(--bg);font-family:'Inter',sans-serif;color:var(--ink)}
.status{top:-4px;padding:6px 46px 0 66px}
.card{position:absolute;background:#fff;border-radius:20px;box-shadow:0 2px 10px rgba(40,30,90,.05)}
.ic{border-radius:11px;display:flex;align-items:center;justify-content:center;flex:none}
.lbl{font-size:15px;font-weight:600;letter-spacing:-.2px}
.big{font-size:25px;font-weight:700;letter-spacing:-.6px}
.big small{font-size:14px;font-weight:500;color:var(--muted);letter-spacing:0}
.note{font-size:12px;font-weight:500;color:var(--muted)}
.bar{height:5px;border-radius:3px;background:#EDECF3;overflow:hidden}
.bar i{display:block;height:5px;border-radius:3px}
.plus{width:30px;height:30px;border-radius:50%;background:#F3F2F8;display:flex;align-items:center;justify-content:center}
.tabs{position:absolute;left:0;right:0;bottom:0;height:84px;background:rgba(255,255,255,.97);border-top:1px solid var(--line);display:flex;justify-content:space-around;padding-top:9px}
.tab{display:flex;flex-direction:column;align-items:center;gap:4px;font-size:10.5px;font-weight:600;color:#A9A7BC;width:64px}
.tab.on{color:var(--purple)}
`;

const ICON = {
  flame: (c = '#F0506E') => `<svg width="18" height="18" viewBox="0 0 24 24"><path d="M12.5 2.5c.6 3.2-1.1 5-2.6 6.6C8.3 10.8 7 12.4 7 15a5 5 0 0 0 10 0c0-2.1-.9-3.6-1.9-4.9-.3 1.3-1 2.2-2 2.6.6-3.6-.1-7.2-.6-10.2z" fill="${c}"/></svg>`,
  drop: (c = '#3B82D6') => `<svg width="18" height="18" viewBox="0 0 24 24"><path d="M12 2.8c3.6 4.4 6.3 8.2 6.3 11.6a6.3 6.3 0 0 1-12.6 0C5.7 11 8.4 7.2 12 2.8z" fill="${c}"/></svg>`,
  steps: (c = '#74B33C') => `<svg width="18" height="18" viewBox="0 0 24 24"><ellipse cx="8.2" cy="8.5" rx="3" ry="5" fill="${c}"/><ellipse cx="15.8" cy="11.5" rx="3" ry="5" fill="${c}"/><circle cx="8.2" cy="16.6" r="2" fill="${c}"/><circle cx="15.8" cy="19.4" r="2" fill="${c}"/></svg>`,
  egg: (c = '#F08A24') => `<svg width="18" height="18" viewBox="0 0 24 24"><path d="M12 3c3.6 0 6.5 5.6 6.5 10a6.5 6.5 0 0 1-13 0C5.5 8.6 8.4 3 12 3z" fill="${c}"/></svg>`,
  leaf: (c = '#22BFA9') => `<svg width="18" height="18" viewBox="0 0 24 24"><path d="M5 19c0-8 5-13.5 14-14-.2 9-5.6 14-13 14H5z" fill="${c}"/><path d="M6 18c3-4 6-6.6 9.5-8.5" stroke="#fff" stroke-width="1.6" fill="none" stroke-linecap="round"/></svg>`,
  star: (c = '#6B57D8', s = 20) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24"><path d="M12 3v18M4.2 7.5l15.6 9M4.2 16.5l15.6-9" stroke="${c}" stroke-width="2.6" stroke-linecap="round"/></svg>`,
  plus: '<svg width="14" height="14" viewBox="0 0 24 24"><path d="M12 5v14M5 12h14" stroke="#16152B" stroke-width="2.6" stroke-linecap="round"/></svg>',
  cal: '<svg width="15" height="15" viewBox="0 0 24 24"><rect x="3.5" y="5" width="17" height="15.5" rx="3" fill="#16152B"/><rect x="5.5" y="9.5" width="13" height="9" rx="1.5" fill="#fff"/><path d="M8 3v4M16 3v4" stroke="#16152B" stroke-width="2.2" stroke-linecap="round"/><rect x="7.5" y="11.5" width="3" height="2.6" rx=".6" fill="#16152B"/></svg>',
  chev: '<svg width="12" height="12" viewBox="0 0 24 24"><path d="M6 15l6-6 6 6" stroke="#16152B" stroke-width="2.8" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  clock: '<svg width="18" height="18" viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5" stroke="#6B57D8" stroke-width="2.2" fill="none"/><path d="M12 7.5V12l3 2" stroke="#6B57D8" stroke-width="2.2" fill="none" stroke-linecap="round"/></svg>',
  pulse: '<svg width="20" height="20" viewBox="0 0 24 24"><path d="M2.5 12.5h4l2.2-5 3.6 10 2.6-7 1.6 2h5" stroke="#6B57D8" stroke-width="2.1" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  pin: '<svg width="16" height="18" viewBox="0 0 24 24"><path d="M12 3.5l1.6 4.6 4.7.1-3.8 2.9 1.4 4.6L12 13l-3.9 2.7 1.4-4.6-3.8-2.9 4.7-.1z" fill="#6B57D8"/><path d="M12 15v6" stroke="#6B57D8" stroke-width="2" stroke-linecap="round"/></svg>',
};
const TAB = {
  home: (c) => `<svg width="24" height="24" viewBox="0 0 24 24"><path d="M4.5 10.5L12 4.5l7.5 6V19a1.5 1.5 0 0 1-1.5 1.5H6A1.5 1.5 0 0 1 4.5 19z" fill="none" stroke="${c}" stroke-width="2.1" stroke-linejoin="round"/></svg>`,
  dose: (c) => ICON.star(c, 24),
  food: (c) => `<svg width="24" height="24" viewBox="0 0 24 24"><path d="M7 3v8M5 3v5a2 2 0 0 0 4 0V3M7 11v10M16.5 3c-2 1.2-3 3.4-3 6v4h3v8" fill="none" stroke="${c}" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  progress: (c) => `<svg width="24" height="24" viewBox="0 0 24 24"><path d="M4 19l5-6 4 3.5L20 7" fill="none" stroke="${c}" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  me: (c) => `<svg width="24" height="24" viewBox="0 0 24 24"><circle cx="12" cy="8.5" r="3.8" fill="none" stroke="${c}" stroke-width="2.1"/><path d="M4.5 20c1.2-3.8 4-5.6 7.5-5.6s6.3 1.8 7.5 5.6" fill="none" stroke="${c}" stroke-width="2.1" stroke-linecap="round"/></svg>`,
};
const tabs = (on) => `<nav class="tabs">${[['Today', 'home'], ['Doses', 'dose'], ['Food', 'food'], ['Progress', 'progress'], ['Me', 'me']].map(([l, k]) => `<div class="tab${k === on ? ' on' : ''}">${TAB[k](k === on ? '#6B57D8' : '#B4B2C6')}${l}</div>`).join('')}</nav>`;
const tile = (icon, bg, s = 36) => `<div class="ic" style="width:${s}px;height:${s}px;background:${bg}">${icon}</div>`;
// A ring: share 0..1 of the circle drawn in the colour, the rest in a pale track.
const ring = (s, w, share, color, track = '#EFEEF5', inner = '') => {
  const r = (s - w) / 2, c = 2 * Math.PI * r;
  return `<div style="position:relative;width:${s}px;height:${s}px"><svg width="${s}" height="${s}" style="transform:rotate(-90deg)"><circle cx="${s / 2}" cy="${s / 2}" r="${r}" stroke="${track}" stroke-width="${w}" fill="none"/><circle cx="${s / 2}" cy="${s / 2}" r="${r}" stroke="${color}" stroke-width="${w}" fill="none" stroke-linecap="round" stroke-dasharray="${(c * share).toFixed(1)} ${c.toFixed(1)}"/></svg><div style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center">${inner}</div></div>`;
};
// A small stat card: icon, an optional plus, label, amount and a bar.
const stat = (o) => `<div class="card" style="left:${o.x}px;top:${o.y}px;width:${o.w}px;height:${o.h}px;padding:14px 14px 0">
  <div style="display:flex;justify-content:space-between;align-items:flex-start">${tile(o.icon, o.soft)}${o.plus ? `<div class="plus">${ICON.plus}</div>` : ''}</div>
  <div class="lbl" style="margin-top:12px;font-size:13.5px;font-weight:500;color:#5D5B73">${o.label}</div>
  <div class="big" style="font-size:21px;margin-top:2px">${o.amount} <small>${o.of}</small></div>
  <div class="bar" style="margin-top:9px"><i style="width:${o.share * 100}%;background:${o.color}"></i></div>
</div>`;

const SCREENS = {};

// ------------------------------------------------------------------ 1 the day's summary
// Board 1 lays its dose card over this screen's own, so the two say the same thing.
SCREENS.summary = {
  out: OUT('summary'),
  html: () => withInter(page(CSS + `
h1{position:absolute;left:20px;top:65px;margin:0;font-size:28px;font-weight:800;letter-spacing:-.8px}
.today{position:absolute;right:16px;top:69px;height:32px;padding:0 12px;border-radius:16px;background:#fff;box-shadow:0 1px 6px rgba(40,30,90,.08);display:flex;align-items:center;gap:6px;font-size:13.5px;font-weight:600}
.dose{position:absolute;left:12px;right:12px;top:112px;height:142px;border-radius:22px;background:var(--deep);color:#fff;padding:14px 14px 0}
.dose .row{display:flex;align-items:center;gap:12px}
.dose .ic{width:46px;height:46px;border-radius:13px;background:#fff}
.dose b{display:block;font-size:17px;font-weight:700;letter-spacing:-.3px}
.dose small{display:block;font-size:12.5px;font-weight:500;color:#CFC8F5;margin-top:2px}
.dose .t{margin-left:auto;font-size:13px;font-weight:600;align-self:flex-end;margin-bottom:6px}
.dose .btn{margin-top:13px;height:42px;border-radius:21px;background:#fff;color:var(--purple);font-size:14.5px;font-weight:600;display:flex;align-items:center;justify-content:center}
`, `
${statusBar('#16152B')}
<h1>Summary</h1>
<div class="today">${ICON.cal}Today ${ICON.chev}</div>
<div class="dose"><div class="row"><div class="ic">${ICON.star('#6B57D8', 26)}</div><div><b>Your dose is due</b><small>Semaglutide 0.5 mg · Weekly</small></div><div class="t">8:30 PM</div></div><div class="btn">Mark dose as taken</div></div>
<div class="card" style="left:16px;right:16px;top:266px;height:140px;padding:16px">
  <div style="display:flex;align-items:center;gap:10px">${tile(ICON.flame(), 'var(--flamesoft)')}<span class="lbl">Calories</span></div>
  <div class="big" style="margin-top:18px">1,140 <small>/ 1,650 cal</small></div>
  <div class="note" style="margin-top:4px">510 remaining</div>
  <div style="position:absolute;right:18px;top:30px">${ring(82, 9, 0.69, '#F0506E', '#F4F2F8', '<span style="font-size:16px;font-weight:700">69%</span>')}</div>
</div>
${stat({ x: 16, y: 420, w: 179, h: 132, icon: ICON.drop(), soft: 'var(--bluesoft)', plus: true, label: 'Water', amount: '1,500', of: '/ 2,500 ml', share: 0.6, color: 'var(--blue)' })}
${stat({ x: 207, y: 420, w: 179, h: 132, icon: ICON.egg(), soft: 'var(--orangesoft)', plus: true, label: 'Protein', amount: '64', of: '/ 90 g', share: 0.71, color: 'var(--orange)' })}
${stat({ x: 16, y: 566, w: 179, h: 132, icon: ICON.steps(), soft: 'var(--greensoft)', plus: true, label: 'Activity', amount: '52', of: '/ 100 %', share: 0.52, color: 'var(--green)' })}
${stat({ x: 207, y: 566, w: 179, h: 132, icon: ICON.leaf(), soft: 'var(--tealsoft)', plus: true, label: 'Fiber', amount: '17', of: '/ 25 g', share: 0.68, color: 'var(--teal)' })}
<div class="card" style="left:16px;right:16px;top:712px;height:120px;padding:16px">
  <div style="display:flex;align-items:center;gap:10px">${tile(ICON.star('#6B57D8', 18), 'var(--lav)')}<span class="lbl">This week</span></div>
  <div class="big" style="margin-top:14px">-1.2 <small>lb since Sunday</small></div>
</div>
${tabs('home')}
`)),
};

// ------------------------------------------------------------------ 2 the treatment page
// Board 3 lays the dose level chart and the last and next dose cards over this screen's own.
const CURVE = 'M14 150 C40 148 56 40 84 32 C104 26 116 44 140 62 C176 90 220 112 262 124 C292 132 318 136 338 138';
SCREENS.treatment = {
  out: OUT('treatment'),
  html: () => withInter(page(CSS + `
body{background:#fff}
h1{position:absolute;left:13.5px;top:67px;margin:0;font-size:27.5px;font-weight:800;letter-spacing:-.15px}
.chart{position:absolute;left:12px;right:12px;top:118px;height:300px;padding:16px}
.seg{position:absolute;right:16px;top:14px;height:30px;border-radius:9px;background:#F1F0F6;display:flex;padding:3px;font-size:12.5px;font-weight:600}
.seg span{width:38px;display:flex;align-items:center;justify-content:center;border-radius:7px;color:#6E6C85}
.seg span.on{background:#fff;color:var(--purple);box-shadow:0 1px 3px rgba(0,0,0,.08)}
.ax{position:absolute;left:16px;font-size:10px;font-weight:500;color:#A3A1B6}
.day{position:absolute;bottom:14px;font-size:11px;font-weight:500;color:#A3A1B6;width:30px;text-align:center}
.site{position:absolute;left:16px;right:16px;top:620px;height:150px;padding:14px 16px}
`, `
${statusBar('#16152B')}
<h1>Treatment</h1>
<div class="card chart" style="box-shadow:0 2px 14px rgba(40,30,90,.07)">
  <div style="display:flex;align-items:center;gap:8px">${ICON.pulse}<span class="lbl" style="font-size:16px">Absorption Level</span></div>
  <div class="seg"><span class="on">7d</span><span>30d</span></div>
  ${['0.5 mg', '0.4', '0.3', '0.2'].map((t, i) => `<div class="ax" style="top:${78 + i * 40}px">${t}</div>`).join('')}
  <svg width="352" height="190" viewBox="0 0 352 190" style="position:absolute;left:20px;top:64px"><path d="${CURVE} L338 170 L14 170 Z" fill="rgba(107,87,216,.08)"/><path d="${CURVE}" stroke="#6B57D8" stroke-width="2.6" fill="none"/><path d="M84 36v134" stroke="#6B57D8" stroke-width="1.3" stroke-dasharray="4 4"/><circle cx="84" cy="32" r="6" fill="#fff" stroke="#6B57D8" stroke-width="2.6"/></svg>
  ${['Thu', 'Fri', 'Sat', 'Sun', 'Mon', 'Tue', 'Wed'].map((d, i) => `<div class="day" style="left:${44 + i * 47}px;${d === 'Fri' ? 'color:#6B57D8;font-weight:700' : ''}">${d}</div>`).join('')}
</div>
<div class="card" style="left:16px;top:432px;width:179px;height:176px;padding:14px">
  <div style="display:flex;align-items:center;gap:7px">${ICON.star('#6B57D8', 16)}<span class="lbl" style="font-size:14px">Last dose</span></div>
  <div class="big" style="margin-top:22px;font-size:26px">0.5 mg</div>
  <div class="note" style="margin-top:3px;font-size:13px">Semaglutide</div>
  <div class="note" style="margin-top:6px">Fri, Mar 6 · 8:30 PM</div>
</div>
<div class="card" style="left:207px;top:432px;width:179px;height:176px;padding:14px">
  <div style="display:flex;align-items:center;gap:7px">${ICON.clock}<span class="lbl" style="font-size:14px">Next dose</span></div>
  <div class="note" style="margin-top:4px">Mar 13 · 8:30 PM</div>
  <div style="position:absolute;left:44px;top:76px">${ring(94, 9, 0.81, '#6B57D8', '#EEEBFB', '<span style="font-size:17px;font-weight:700">1d 8h</span>')}</div>
</div>
<div class="card site" style="box-shadow:0 2px 10px rgba(40,30,90,.05)">
  <svg width="12" height="14" viewBox="0 0 12 14" style="position:absolute;left:18.9px;top:14.8px"><circle cx="6" cy="2.4" r="1.9" fill="#6B57D8"/><path d="M1.2 5.6L6 7.4l4.8-1.8M6 7.4v1.8M6 9.2L3 13M6 9.2l3 3.8" stroke="#6B57D8" stroke-width="1.9" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>
  <span class="lbl" style="position:absolute;left:44.3px;top:12.9px;font-size:16.5px;letter-spacing:.38px">Injection Site</span>
  <svg width="70" height="46" viewBox="0 0 70 46" style="position:absolute;left:20.5px;top:43.6px"><circle cx="34.7" cy="9.8" r="9.8" fill="#E3E0F1"/><rect x="12.4" y="24.2" width="20.8" height="16.3" rx="4.5" fill="#E3E0F1"/><rect x="35.5" y="24.2" width="21.6" height="16.3" rx="4.5" fill="#E3E0F1"/><rect x="0.9" y="26.7" width="7.3" height="18.3" rx="3.6" fill="#E3E0F1"/><rect x="61.2" y="26.7" width="7.3" height="18.3" rx="3.6" fill="#E3E0F1"/></svg>
  <svg width="22" height="20" viewBox="0 0 22 20" style="position:absolute;left:32.9px;top:85.8px"><rect x="0" y="0" width="21.2" height="20" rx="4.5" fill="#C0B6F4"/></svg>
  <div style="position:absolute;left:113.4px;top:55.4px;font-size:19.7px;font-weight:700;letter-spacing:-.5px">Thigh · Right</div>
  <div class="note" style="position:absolute;left:113.4px;top:84.4px;font-size:12.5px">Next time: Abdomen · Left</div>
</div>
${tabs('dose')}
`)),
};

// ------------------------------------------------------------------ 3 a meal scan
// The plate on a pale table fills the camera; board 4 lays the protein and fiber cards over it.
SCREENS.scan = {
  out: OUT('scan'),
  html: () => withInter(page(CSS + `
body{background:#ECEAF8}
.cam{position:absolute;left:0;right:0;top:118px;height:520px;overflow:hidden;background:radial-gradient(120% 90% at 50% 45%,#F4EFE8 0%,#E6DDD1 60%,#D8CCBE 100%)}
.cam img{position:absolute;left:-58px;top:-36px;width:518px;height:518px;object-fit:contain;filter:drop-shadow(0 18px 22px rgba(70,50,30,.28))}
.corner{position:absolute;width:52px;height:52px;border:5px solid rgba(255,255,255,.95);border-radius:6px}
.top{position:absolute;left:16px;right:16px;top:60px;height:40px;display:flex;align-items:center;justify-content:space-between}
.round{width:36px;height:36px;border-radius:50%;background:#fff;display:flex;align-items:center;justify-content:center;box-shadow:0 1px 6px rgba(40,30,90,.08)}
.sheet{position:absolute;left:0;right:0;top:612px;bottom:-30px;background:#fff;border-radius:28px 28px 0 0;box-shadow:0 -6px 24px rgba(40,30,90,.10);padding:28.8px 26px 0}
.pick{display:flex;align-items:center;justify-content:center;gap:8px;height:22px;font-size:20px;font-weight:600;letter-spacing:-.2px}
.tiles{display:flex;gap:18px;margin-top:15.8px}
.tiles>div{flex:1;height:62px;border-radius:16px;background:#F7F6FB;display:flex;align-items:center;gap:12.5px;padding:0 9.5px}
.tiles small{display:block;font-size:14.5px;font-weight:500;color:var(--muted)}
.tiles b{display:block;font-size:19.6px;font-weight:700;margin-top:2.6px;letter-spacing:-.3px}
.go{margin-top:14.8px;height:64px;border-radius:32px;background:#C93E3B;color:#fff;font-size:20px;font-weight:600;display:flex;align-items:center;justify-content:center}
`, `
${statusBar('#16152B')}
<div class="top"><div class="round"><svg width="14" height="14" viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18" stroke="#16152B" stroke-width="2.8" stroke-linecap="round"/></svg></div><div></div><div class="round"><svg width="16" height="16" viewBox="0 0 24 24"><path d="M13 2.5L5.5 13.5h5.2L9.5 21.5 18.5 9.5h-5.4z" fill="#16152B"/></svg></div></div>
<div class="cam"><img src="${PLATE}">
  <div class="corner" style="left:46px;top:46px;border-right:0;border-bottom:0"></div>
  <div class="corner" style="right:46px;top:46px;border-left:0;border-bottom:0"></div>
  <div class="corner" style="left:46px;bottom:159px;border-right:0;border-top:0"></div>
  <div class="corner" style="right:46px;bottom:159px;border-left:0;border-top:0"></div>
</div>
<div class="sheet">
  <div class="pick">1 plate · 340 g · from photo <svg width="12" height="12" viewBox="0 0 24 24"><path d="M6 9l6 6 6-6" stroke="#8A88A0" stroke-width="2.8" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg></div>
  <div class="tiles"><div>${tile(ICON.flame('#E5484D'), '#FDE8EC', 36)}<div><small>Carbs</small><b>31 g</b></div></div><div>${tile(ICON.drop('#F2A516'), '#FEF3DC', 36)}<div><small>Fat</small><b>15 g</b></div></div></div>
  <div class="go">Add to today</div>
</div>
`)),
};

module.exports = { SCREENS, ICON };
