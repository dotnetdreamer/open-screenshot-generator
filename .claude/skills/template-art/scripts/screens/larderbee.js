// Larderbee demo screens: the week's meal plan, a shelf scan, food to use soon, the shopping
// list and the household. Every name, time, amount and date on them is made up. The food in
// them is the Images library's licensed photos (Food & drink, and two Calora photos); packaged
// goods (milk, yogurt, eggs, bread, oil, chicken, lemons, oat milk) are drawn here as flat icons.
// The fridge on the scan screen is drawn too, with those food photos on its shelves.
const path = require('path');
const { statusBar, homeIndicator, page, img, ROOT } = require('./common');
const OUT = (n) => path.resolve(ROOT, 'public/data/projects', `larderbee-screen-${n}.jpg`);

const FOOD = (n) => img(`elements/images/food-drink/food-drink-as${n}.png`);
const PHOTO = {
  tomato: FOOD('564036246-whole'),
  tomatoSlice: FOOD('564036246-slice'),
  avocado: FOOD('598694052'),
  cucumber: FOOD('377891922'),
  spinach: FOOD('299431825'),
  lettuce: FOOD('522536425'),
  mandarin: FOOD('964112254'),
  shrimp: FOOD('375635271'),
  saladBowl: FOOD('208931948'),
  chickenPlate: FOOD('834740214'),
  burger: FOOD('565185576'),
  berries: img('data/projects/calora-as438421128.png'),
  oats: img('data/projects/calora-as180087870.png'),
};
const FACE = (n) => img(`elements/images/portraits/portrait-as${n}.png`);

const CSS = `
:root{--ink:#2B1D0E;--muted:#8C7B68;--line:#F1E6D6;--orange:#F28C0F;--orange2:#FFB43A;--bg:#FFF8EF;--soft:#FFF0DB;--green:#2EA55A;--greensoft:#E3F5E8;--red:#E5484D;--redsoft:#FDE9E9;--amber:#D98A06;--ambersoft:#FFF0D4}
body{background:var(--bg);font-family:'Plus Jakarta Sans',sans-serif;color:var(--ink)}
.top{position:absolute;top:58px;left:20px;right:20px;height:40px;display:flex;align-items:center;justify-content:space-between}
.brand{display:flex;align-items:center;gap:9px;font:800 19px/1 'Baloo 2',sans-serif;letter-spacing:-.2px;padding-top:3px}
.tr{display:flex;align-items:center;gap:12px}
.av{border-radius:50%;background-repeat:no-repeat;flex:none}
h1{position:absolute;left:20px;margin:0;font-size:30px;font-weight:800;letter-spacing:-.9px}
.sub{position:absolute;left:20px;font-size:14px;font-weight:500;color:var(--muted)}
.card{position:absolute;left:16px;right:16px;background:#fff;border-radius:22px;box-shadow:0 4px 18px rgba(80,50,10,.06)}
.tile{border-radius:14px;display:flex;align-items:center;justify-content:center;flex:none;overflow:hidden}
.tile img{display:block}
.chip{display:inline-flex;align-items:center;gap:5px;height:24px;padding:0 10px;border-radius:12px;font-size:12px;font-weight:700;white-space:nowrap}
.tabs{position:absolute;left:0;right:0;bottom:0;height:88px;background:rgba(255,255,255,.97);border-top:1px solid var(--line);display:flex;justify-content:space-around;padding-top:10px}
.tab{display:flex;flex-direction:column;align-items:center;gap:4px;font-size:10.5px;font-weight:700;color:#B5A795;width:60px}
.tab.on{color:var(--orange)}
.tab.mid{margin-top:-24px}
.tab.mid i{width:56px;height:56px;border-radius:50%;background:linear-gradient(180deg,#FFB43A,#F28000);display:flex;align-items:center;justify-content:center;box-shadow:0 6px 14px rgba(242,128,0,.35)}
`;

// The app's mark, as on the boards (templates/larderbee.mjs): an orange rounded square with a
// white jar, a pale label on the jar and a green leaf over its lid.
const MARK_JAR = 'M36 23.5A3.5 3.5 0 0 1 39.5 20H60.5A3.5 3.5 0 0 1 64 23.5V30.5A3.5 3.5 0 0 1 60.5 34H39.5A3.5 3.5 0 0 1 36 30.5ZM33 37H67A9 9 0 0 1 76 46V73A11 11 0 0 1 65 84H35A11 11 0 0 1 24 73V46A9 9 0 0 1 33 37Z';
const MARK_LABEL = 'M36 53H64A4 4 0 0 1 68 57V65A4 4 0 0 1 64 69H36A4 4 0 0 1 32 65V57A4 4 0 0 1 36 53Z';
const MARK_LEAF = 'M58 19C59 10 67 5 78 6C78 16 71 22 61 21C60.2 20.9 59 20.2 58 19Z';
const mark = (s = 30) => `<svg width="${s}" height="${s}" viewBox="0 0 100 100"><defs><linearGradient id="lbm" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#FFB43A"/><stop offset="1" stop-color="#F07800"/></linearGradient></defs><rect width="100" height="100" rx="24" fill="url(#lbm)"/><path d="${MARK_JAR}" fill="#fff"/><path d="${MARK_LABEL}" fill="#FFD08A"/><path d="${MARK_LEAF}" fill="#3DBE5A"/></svg>`;

// Flat icons for packaged goods, drawn on a 48 unit grid.
const ICON = {
  milk: '<path d="M30 16l6-4v30l-6 2z" fill="#D3DDE7"/><path d="M14 16h16v28H14z" fill="#fff"/><path d="M14 16l8-8 8 8z" fill="#EEF2F6"/><path d="M22 8l6-3 8 7-6 4z" fill="#D9E2EB"/><path d="M14 26h16v9H14z" fill="#3A8DDE"/><path d="M30 26l6-2.5v9L30 35z" fill="#2F75BD"/><path d="M22 27.6c1.6 2 2.4 3.4 2.4 4.4a2.4 2.4 0 0 1-4.8 0c0-1 .8-2.4 2.4-4.4z" fill="#fff"/><path d="M14 16h16v28H14z" fill="none" stroke="#C9D3DD" stroke-width="1"/>',
  oatmilk: '<path d="M30 16l6-4v30l-6 2z" fill="#E3D6C4"/><path d="M14 16h16v28H14z" fill="#FFFDF8"/><path d="M14 16l8-8 8 8z" fill="#F4EEE4"/><path d="M22 8l6-3 8 7-6 4z" fill="#E8DECF"/><path d="M14 26h16v9H14z" fill="#C79A5B"/><path d="M30 26l6-2.5v9L30 35z" fill="#AE8348"/><path d="M22 28.5c2.6 0 3.6 2 3.6 3.2-1.4.6-2.8.6-3.6-.6-.8 1.2-2.2 1.2-3.6.6 0-1.2 1-3.2 3.6-3.2z" fill="#fff"/><path d="M14 16h16v28H14z" fill="none" stroke="#DDD0BD" stroke-width="1"/>',
  yogurt: '<path d="M11 17h26l-3.4 25a2.5 2.5 0 0 1-2.5 2H16.9a2.5 2.5 0 0 1-2.5-2z" fill="#fff"/><path d="M12.3 26h23.4l-1.6 11.5H13.9z" fill="#F59BB0"/><circle cx="24" cy="31.5" r="3.2" fill="#E0567A"/><ellipse cx="24" cy="17" rx="14" ry="4.5" fill="#E9EDF2"/><ellipse cx="24" cy="16.4" rx="11.5" ry="3" fill="#F7F9FB"/><path d="M11 17h26l-3.4 25a2.5 2.5 0 0 1-2.5 2H16.9a2.5 2.5 0 0 1-2.5-2z" fill="none" stroke="#E1D9DD" stroke-width="1"/>',
  eggs: '<ellipse cx="18.5" cy="27" rx="9" ry="11.5" fill="#FBEBD0"/><path d="M18.5 15.5c5 0 9 6.5 9 11.5s-4 11.5-9 11.5c4.2-2.6 6-6.6 6-11.5s-1.8-8.9-6-11.5z" fill="#EBCF9F"/><ellipse cx="30.5" cy="30" rx="9" ry="11.5" fill="#FFF6E6"/><path d="M30.5 18.5c5 0 9 6.5 9 11.5s-4 11.5-9 11.5c4.2-2.6 6-6.6 6-11.5s-1.8-8.9-6-11.5z" fill="#F0DAB3"/><ellipse cx="27.8" cy="24.8" rx="2.2" ry="3.4" fill="#fff" opacity=".8"/>',
  bread: '<path d="M8 22c0-6 7.2-9 16-9s16 3 16 9c0 2.2-1.4 3.6-3 4v14a2.5 2.5 0 0 1-2.5 2.5h-21A2.5 2.5 0 0 1 11 40V26c-1.6-.4-3-1.8-3-4z" fill="#E7A95E"/><path d="M12 18.5c2.6-2.2 6.8-3.5 12-3.5s9.4 1.3 12 3.5" fill="none" stroke="#F4C88E" stroke-width="2.4" stroke-linecap="round"/><path d="M17 23l-3 4M25 22l-3 4.5M33 23l-3 4" stroke="#C98436" stroke-width="2" stroke-linecap="round"/><path d="M11 30h26v10a2.5 2.5 0 0 1-2.5 2.5h-21A2.5 2.5 0 0 1 11 40z" fill="#D4924A"/>',
  oil: '<path d="M21 6h6v5h-6z" fill="#2F6B2F"/><path d="M20.5 11h7v6.5c0 1 .6 1.8 1.5 2.4 3 2 5 5 5 8.6V41a3 3 0 0 1-3 3H17a3 3 0 0 1-3-3V28.5c0-3.6 2-6.6 5-8.6.9-.6 1.5-1.4 1.5-2.4z" fill="#E9F0D8"/><path d="M14.4 27h19.2v14a3 3 0 0 1-3 3H17.4a3 3 0 0 1-3-3z" fill="#B7B03A"/><path d="M17 31h14v7H17z" fill="#FFF7DF"/><circle cx="24" cy="34.5" r="2" fill="#6E8F2E"/>',
  chicken: '<path d="M7 33h34l-3 7H10z" fill="#E8EEF3"/><path d="M11 30c-1.6-6 3.6-12.4 11.6-13.4 8.6-1 15.8 3 16.6 8.4.8 5.4-4.6 9-12.6 9.6-7.6.6-14.4-.6-15.6-4.6z" fill="#F4B1A2"/><path d="M15 27c2.6-4 7.4-6.2 12.6-6" fill="none" stroke="#FAD3CA" stroke-width="2.6" stroke-linecap="round"/>',
  lemon: '<path d="M9 27c0-8 6.8-13 15-13 3.6 0 7 1 9.6 3 2-.4 3.8 0 5 1.2-1 1-1.6 2.6-1.4 4.6.8 1.6 1.2 3.2 1.2 4.6 0 8-6.8 13-14.4 13-3.6 0-7-1-9.6-3-2 .4-3.8 0-5-1.2 1-1 1.6-2.6 1.4-4.6-.6-1.4-.8-3-.8-4.6z" fill="#FFD43B"/><path d="M16 22c2.4-2.4 6-3.6 9.4-3.4" fill="none" stroke="#FFF0A8" stroke-width="2.4" stroke-linecap="round"/><path d="M33 13c2-4 6.6-5.2 9-4.4-.6 3.6-4.6 6-9 4.4z" fill="#47B04B"/>',
};
const icon = (k, s = 40) => `<svg width="${s}" height="${s}" viewBox="4 4 40 40">${ICON[k]}</svg>`;
// A food photo in a tinted tile.
const photoTile = (src, s, bg = '#FFF1DD', fit = 'contain', pad = 4) => `<div class="tile" style="width:${s}px;height:${s}px;background:${bg}"><img src="${src}" style="width:${s - pad * 2}px;height:${s - pad * 2}px;object-fit:${fit}"></div>`;
const iconTile = (k, s, bg = '#EEF4FA') => `<div class="tile" style="width:${s}px;height:${s}px;background:${bg}">${icon(k, Math.round(s * 0.82))}</div>`;
// A round head crop of a library portrait: zoom and offset pick the face out of the photo.
const face = (n, s, bg, zoom, ox, oy) => `<div class="av" style="width:${s}px;height:${s}px;background-color:${bg};background-image:url('${FACE(n)}');background-size:${zoom}%;background-position:${ox}% ${oy}%"></div>`;

const TAB = {
  plan: (c) => `<svg width="24" height="24" viewBox="0 0 24 24"><rect x="4" y="5.5" width="16" height="14.5" rx="3" fill="none" stroke="${c}" stroke-width="2.1"/><path d="M8 3.5v4M16 3.5v4M4 10h16" stroke="${c}" stroke-width="2.1" stroke-linecap="round"/></svg>`,
  pantry: (c) => `<svg width="24" height="24" viewBox="0 0 24 24"><rect x="5" y="3.5" width="14" height="17" rx="3" fill="none" stroke="${c}" stroke-width="2.1"/><path d="M5 10h14M9 6.5v1.5M9 13v2.5" stroke="${c}" stroke-width="2.1" stroke-linecap="round"/></svg>`,
  scan: () => `<svg width="26" height="26" viewBox="0 0 24 24"><path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2M7 12h10" fill="none" stroke="#fff" stroke-width="2.3" stroke-linecap="round"/></svg>`,
  list: (c) => `<svg width="24" height="24" viewBox="0 0 24 24"><path d="M9 7h11M9 12h11M9 17h11" stroke="${c}" stroke-width="2.1" stroke-linecap="round"/><circle cx="4.8" cy="7" r="1.4" fill="${c}"/><circle cx="4.8" cy="12" r="1.4" fill="${c}"/><circle cx="4.8" cy="17" r="1.4" fill="${c}"/></svg>`,
  home: (c) => `<svg width="24" height="24" viewBox="0 0 24 24"><path d="M4.5 10.5L12 4.5l7.5 6V19a1.5 1.5 0 0 1-1.5 1.5H6A1.5 1.5 0 0 1 4.5 19z" fill="none" stroke="${c}" stroke-width="2.1" stroke-linejoin="round"/><path d="M10 20.5v-5h4v5" fill="none" stroke="${c}" stroke-width="2.1"/></svg>`,
};
const tabs = (on) => `<nav class="tabs">${[['Plan', 'plan'], ['Pantry', 'pantry'], ['', 'scan'], ['List', 'list'], ['Home', 'home']].map(([l, k]) => k === 'scan'
  ? `<div class="tab mid"><i>${TAB.scan()}</i></div>`
  : `<div class="tab${k === on ? ' on' : ''}">${TAB[k](k === on ? '#F28C0F' : '#C9BCAB')}${l}</div>`).join('')}</nav>`;
const bell = `<svg width="22" height="22" viewBox="0 0 24 24"><path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2h-15z" fill="none" stroke="#2B1D0E" stroke-width="2" stroke-linejoin="round"/><path d="M10 20.5a2.2 2.2 0 0 0 4 0" fill="none" stroke="#2B1D0E" stroke-width="2" stroke-linecap="round"/></svg>`;
const ME = (s) => face('555020605', s, '#FFE2B8', 190, 50, 8);
const topBar = () => `<div class="top"><div class="brand">${mark(30)}Larderbee</div><div class="tr">${bell}${ME(34)}</div></div>`;
const SCREENS = {};

// ------------------------------------------------------------- 1 the week's meal plan
// The board above the phone repeats the day strip in big chips, with Tue 10 picked: the screen
// picks the same day.
SCREENS.plan = {
  out: OUT('plan'),
  html: () => page(CSS + `
h1{top:110px}.sub{top:150px}
.days{position:absolute;top:184px;left:16px;right:16px;display:flex;justify-content:space-between}
.day{width:48px;height:66px;border-radius:16px;background:#fff;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:3px;box-shadow:0 2px 8px rgba(80,50,10,.05)}
.day span{font-size:11.5px;font-weight:700;color:var(--muted)}
.day b{font-size:18px;font-weight:800}
.day.on{background:linear-gradient(180deg,#FFB43A,#F28000)}
.day.on span,.day.on b{color:#fff}
.day i{width:5px;height:5px;border-radius:50%;background:var(--orange)}
.day.on i{background:#fff}
.meal{display:flex;align-items:center;gap:13px;padding:12px 14px}
.meal + .meal{border-top:1px solid var(--line)}
.meal .t{flex:1;min-width:0}
.meal em{display:block;font-style:normal;font-size:11px;font-weight:800;letter-spacing:.8px;color:var(--orange)}
.meal b{display:block;font-size:16.5px;font-weight:800;letter-spacing:-.3px;margin-top:2px}
.meal small{display:block;font-size:12.5px;font-weight:600;color:var(--muted);margin-top:2px}
.done{width:26px;height:26px;border-radius:50%;background:var(--green);display:flex;align-items:center;justify-content:center;flex:none}
.todo{width:26px;height:26px;border-radius:50%;border:2.4px solid #E6D9C6;flex:none}
.dinner{top:470px;height:206px;overflow:hidden;background:linear-gradient(120deg,#FFFFFF 55%,#FFF1DC)}
.dinner .pic{position:absolute;right:-30px;top:8px;width:196px;height:196px}
.dinner .pic img{width:196px;height:196px;object-fit:contain;filter:drop-shadow(0 10px 12px rgba(80,50,10,.18))}
.dinner .in{position:absolute;left:16px;top:18px;width:190px}
.dinner em{font-style:normal;font-size:11px;font-weight:800;letter-spacing:.8px;color:var(--orange)}
.dinner b{display:block;font-size:20px;line-height:1.15;font-weight:800;letter-spacing:-.5px;margin:4px 0 12px}
.dinner .chip{margin-bottom:7px}
`, `
${statusBar('#2B1D0E')}
${topBar()}
<h1>This week</h1>
<div class="sub">Planned from what is in your pantry</div>
<div class="days">
  ${[['Mon', 9], ['Tue', 10], ['Wed', 11], ['Thu', 12], ['Fri', 13], ['Sat', 14], ['Sun', 15]].map(([d, n]) => `<div class="day${d === 'Tue' ? ' on' : ''}"><span>${d}</span><b>${n}</b>${d === 'Sat' || d === 'Sun' ? '' : '<i></i>'}</div>`).join('')}
</div>
<div class="card" style="top:268px">
  <div class="meal">${photoTile(PHOTO.oats, 62)}<div class="t"><em>BREAKFAST</em><b>Oats with berries</b><small>10 min · uses 2 things you have</small></div><div class="done"><svg width="14" height="14" viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="#fff" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"/></svg></div></div>
  <div class="meal">${photoTile(PHOTO.saladBowl, 62, '#EAF6EC', 'contain', 2)}<div class="t"><em>LUNCH</em><b>Shrimp avocado salad</b><small>15 min · uses 3 things you have</small></div><div class="todo"></div></div>
</div>
<div class="card dinner">
  <div class="pic"><img src="${PHOTO.chickenPlate}"></div>
  <div class="in"><em>DINNER</em><b>Chicken avocado plate</b>
    <span class="chip" style="background:var(--greensoft);color:var(--green)">You have 5 of 6</span><br>
    <span class="chip" style="background:var(--soft);color:var(--amber)">25 min</span>
    <span class="chip" style="background:#F2ECE4;color:var(--muted);margin-left:4px">Serves 4</span>
  </div>
</div>
${tabs('plan')}
${homeIndicator('#2B1D0E')}
`),
};

// ------------------------------------------------------------- 2 scanning a fridge shelf
// The camera view is a drawn fridge filling the screen: back wall, side walls, three glass
// shelves and a crisper drawer under a ceiling light, with the library's food photos and the
// drawn packaged goods on the shelves. Corner marks at the top and the bottom frame the shot and
// the shutter sits between the lower two; the board draws the scan line across the phone.
const shelfItem = (src, x, y, w, extra = '') => `<img src="${src}" style="position:absolute;left:${x}px;top:${y}px;width:${w}px;${extra}">`;
const shade = (x, y, w) => `<div style="position:absolute;left:${x}px;top:${y}px;width:${w}px;height:10px;border-radius:50%;background:radial-gradient(closest-side,rgba(60,70,80,.32),rgba(60,70,80,0))"></div>`;
const svgItem = (k, x, y, s) => `<svg style="position:absolute;left:${x}px;top:${y}px" width="${s}" height="${s}" viewBox="0 0 48 48">${ICON[k]}</svg>`;
SCREENS.scan = {
  out: OUT('scan'),
  html: () => page(CSS + `
body{background:#1C1F22}
.fridge{position:absolute;inset:0;overflow:hidden;background:linear-gradient(180deg,#F6F9FA 0%,#E4EBEE 55%,#D3DCE0 100%)}
.wallL{position:absolute;left:0;top:0;bottom:0;width:44px;background:linear-gradient(90deg,#C6D0D5,#E2E9EC);clip-path:polygon(0 0,100% 6%,100% 94%,0 100%)}
.wallR{position:absolute;right:0;top:0;bottom:0;width:44px;background:linear-gradient(270deg,#BFC9CF,#E0E7EA);clip-path:polygon(0 6%,100% 0,100% 100%,0 94%)}
.lamp{position:absolute;left:50%;top:-80px;width:420px;height:260px;margin-left:-210px;border-radius:50%;background:radial-gradient(closest-side,rgba(255,250,235,.95),rgba(255,250,235,0))}
.shelf{position:absolute;left:40px;right:40px;height:16px}
.shelf .top{position:absolute;left:0;right:0;top:0;height:8px;background:linear-gradient(180deg,rgba(255,255,255,.55),rgba(210,225,232,.65));border-radius:2px}
.shelf .edge{position:absolute;left:-4px;right:-4px;top:7px;height:8px;border-radius:3px;background:linear-gradient(180deg,#FFFFFF,#C9D6DC);box-shadow:0 5px 10px rgba(70,90,100,.25)}
.drawer{position:absolute;left:36px;right:36px;top:668px;height:230px;border-radius:14px 14px 0 0;background:linear-gradient(180deg,rgba(255,255,255,.5),rgba(220,233,238,.72));border:2px solid rgba(255,255,255,.9);box-shadow:inset 0 2px 0 rgba(255,255,255,.8)}
.dim{position:absolute;inset:0;background:radial-gradient(ellipse at 50% 46%,rgba(0,0,0,0) 56%,rgba(0,0,0,.24) 100%)}
.mk{position:absolute;width:50px;height:50px;border:5px solid rgba(255,255,255,.96);filter:drop-shadow(0 1px 3px rgba(0,0,0,.25))}
.mk.a{border-right:0;border-bottom:0;border-radius:20px 0 0 0}
.mk.b{border-left:0;border-bottom:0;border-radius:0 20px 0 0}
.mk.c{border-right:0;border-top:0;border-radius:0 0 0 20px}
.mk.d{border-left:0;border-top:0;border-radius:0 0 20px 0}
.low{position:absolute;left:0;right:0;bottom:0;height:300px;background:linear-gradient(180deg,rgba(25,30,36,0),rgba(25,30,36,.42))}
.shutter{position:absolute;left:50%;margin-left:-33px;width:66px;height:66px;border-radius:50%;background:#fff;box-shadow:0 0 0 5px rgba(255,255,255,.38),0 4px 14px rgba(0,0,0,.25)}
`, `
<div class="fridge">
  <div class="lamp"></div>
  <div class="wallL"></div><div class="wallR"></div>
  <!-- under the light: a jar shelf -->
  ${shade(70, 112, 60)}${svgItem('oil', 60, 50, 66)}
  ${shade(282, 112, 60)}${svgItem('lemon', 272, 70, 52)}${svgItem('lemon', 312, 74, 48)}
  <div class="shelf" style="top:114px"><div class="top"></div><div class="edge"></div></div>
  <!-- top shelf: milk, oat milk, yogurt, eggs -->
  ${shade(62, 262, 70)}${svgItem('milk', 52, 158, 112)}
  ${shade(140, 262, 60)}${svgItem('oatmilk', 128, 170, 100)}
  ${shade(222, 264, 62)}${svgItem('yogurt', 214, 204, 70)}${svgItem('yogurt', 262, 210, 62)}
  ${shade(300, 264, 62)}${svgItem('eggs', 300, 208, 70)}
  <div class="shelf" style="top:266px"><div class="top"></div><div class="edge"></div></div>
  <!-- middle shelf: salad bowl, oats, berries -->
  ${shade(56, 430, 120)}${shelfItem(PHOTO.saladBowl, 46, 356, 150)}
  ${shade(196, 432, 96)}${shelfItem(PHOTO.oats, 192, 364, 104)}
  ${shade(296, 432, 74)}${shelfItem(PHOTO.berries, 288, 378, 96)}
  <div class="shelf" style="top:434px"><div class="top"></div><div class="edge"></div></div>
  <!-- low shelf: tomatoes, avocado, mandarins -->
  ${shade(54, 594, 120)}${shelfItem(PHOTO.tomato, 50, 522, 76)}${shelfItem(PHOTO.tomato, 104, 532, 66, 'transform:rotate(-24deg)')}
  ${shade(176, 596, 92)}${shelfItem(PHOTO.avocado, 168, 536, 108)}
  ${shade(274, 596, 92)}${shelfItem(PHOTO.mandarin, 278, 548, 88)}
  <div class="shelf" style="top:598px"><div class="top"></div><div class="edge"></div></div>
  <!-- crisper drawer: lettuce, spinach, cucumber -->
  ${shelfItem(PHOTO.lettuce, 46, 640, 160, 'transform:rotate(-8deg)')}
  ${shelfItem(PHOTO.spinach, 186, 652, 136, 'transform:rotate(10deg)')}
  ${shelfItem(PHOTO.cucumber, 272, 690, 100)}
  <div class="drawer"></div>
</div>
<div class="dim"></div><div class="low"></div>
${statusBar('#FFFFFF')}
<div class="mk a" style="left:22px;top:58px"></div><div class="mk b" style="right:22px;top:58px"></div>
<div class="mk c" style="left:74px;top:770px"></div><div class="mk d" style="right:74px;top:770px"></div>
<div class="shutter" style="top:752px"></div>
${homeIndicator('#FFFFFF')}
`),
};

// ------------------------------------------------------------- 4 food to use soon
// The notification on board 4 lies over this screen's top bar and title, so the rows begin
// below it.
const soonRow = (thumb, name, where, chip, tone) => `<div class="row">${thumb}<div class="t"><b>${name}</b><small>${where}</small></div><span class="chip" style="background:var(--${tone}soft);color:var(--${tone})">${chip}</span></div>`;
SCREENS.soon = {
  out: OUT('soon'),
  html: () => page(CSS + `
h1{top:110px}.sub{top:150px}
.seg{position:absolute;top:184px;left:16px;right:16px;height:42px;border-radius:21px;background:#F3E8D8;display:flex;padding:4px}
.seg span{flex:1;border-radius:17px;display:flex;align-items:center;justify-content:center;font-size:13.5px;font-weight:700;color:var(--muted)}
.seg span.on{background:#fff;color:var(--ink);font-weight:800;box-shadow:0 2px 6px rgba(80,50,10,.08)}
.list{top:242px;padding:2px 0}
.row{display:flex;align-items:center;gap:13px;height:72px;padding:0 14px}
.row + .row{border-top:1px solid var(--line)}
.row .t{flex:1;min-width:0}
.row b{display:block;font-size:16px;font-weight:800;letter-spacing:-.3px}
.row small{display:block;font-size:12.5px;font-weight:600;color:var(--muted);margin-top:2px}
.tip{top:690px;height:76px;background:linear-gradient(90deg,#FFF0DB,#FFE3BD);display:flex;align-items:center;gap:12px;padding:0 14px;box-shadow:none}
.tip b{display:block;font-size:14.5px;font-weight:800}
.tip small{display:block;font-size:12px;font-weight:600;color:var(--muted);margin-top:2px}
.tip .go{margin-left:auto;height:34px;border-radius:17px;background:var(--orange);color:#fff;font-size:13px;font-weight:800;display:flex;align-items:center;padding:0 14px}
`, `
${statusBar('#2B1D0E')}
${topBar()}
<h1>Use soon</h1>
<div class="sub">6 things to eat before they spoil</div>
<div class="seg"><span class="on">This week</span><span>Freezer</span><span>Everything</span></div>
<div class="card list">
  ${soonRow(photoTile(PHOTO.spinach, 50, '#EAF6EC'), 'Baby spinach', 'Fridge · crisper', 'Tomorrow', 'red')}
  ${soonRow(iconTile('yogurt', 50, '#FDEEF2'), 'Greek yogurt', 'Fridge · opened Monday', '2 days', 'amber')}
  ${soonRow(photoTile(PHOTO.tomato, 50, '#FDEBE6'), 'Tomatoes', 'Counter · 4 left', '3 days', 'amber')}
  ${soonRow(iconTile('milk', 50), 'Whole milk', 'Fridge door · 1 L', '4 days', 'amber')}
  ${soonRow(photoTile(PHOTO.avocado, 50, '#EEF5E2'), 'Avocados', 'Counter · 2 left', '5 days', 'green')}
  ${soonRow(photoTile(PHOTO.shrimp, 50, '#FFEDE4'), 'Shrimp', 'Freezer · 400 g', '3 weeks', 'green')}
</div>
<div class="card tip">
  ${photoTile(PHOTO.spinach, 46, '#fff')}
  <div><b>3 recipes use your spinach</b><small>Ready in 20 minutes or less</small></div>
  <div class="go">Cook</div>
</div>
${tabs('pantry')}
${homeIndicator('#2B1D0E')}
`),
};

// ------------------------------------------------------------- 5 the shopping list
// Rows sit on a fixed grid (62 px each) so the template can lift the Eggs row out of it.
const box = (on) => on
  ? '<div class="cb on"><svg width="14" height="14" viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="#fff" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"/></svg></div>'
  : '<div class="cb"></div>';
const item = (thumb, name, qty, on) => `<div class="it${on ? ' got' : ''}">${box(on)}${thumb}<b>${name}</b><span>${qty}</span></div>`;
SCREENS.list = {
  out: OUT('list'),
  html: () => page(CSS + `
h1{top:110px}.sub{top:150px}
.ai{position:absolute;top:184px;left:16px;right:16px;height:50px;border-radius:16px;background:linear-gradient(90deg,#FFF0DB,#FFE6C2);display:flex;align-items:center;gap:10px;padding:0 14px;font-size:13.5px;font-weight:700;color:#8A5300}
.sec{position:absolute;left:30px;font-size:12px;font-weight:800;letter-spacing:.8px;color:var(--muted)}
.grp{padding:3px 0}
.it{display:flex;align-items:center;gap:12px;height:62px;padding:0 14px}
.it + .it{border-top:1px solid var(--line)}
.it b{flex:1;font-size:16px;font-weight:800;letter-spacing:-.3px}
.it span{font-size:13px;font-weight:700;color:var(--muted)}
.it.got b{color:#B9AC9B;text-decoration:line-through;text-decoration-thickness:2px}
.cb{width:26px;height:26px;border-radius:9px;border:2.4px solid #E3D3BD;flex:none}
.cb.on{border:0;background:var(--green);display:flex;align-items:center;justify-content:center}
.btns{position:absolute;left:16px;right:16px;top:712px;display:flex;gap:10px}
.btns div{flex:1;height:50px;border-radius:25px;display:flex;align-items:center;justify-content:center;font-size:15px;font-weight:800}
`, `
${statusBar('#2B1D0E')}
${topBar()}
<h1>Shopping list</h1>
<div class="sub">Built from this week's meals</div>
<div class="ai"><svg width="22" height="22" viewBox="0 0 24 24"><path d="M12 2.5l1.9 5.6 5.6 1.9-5.6 1.9L12 17.5l-1.9-5.6-5.6-1.9 5.6-1.9z" fill="#F28C0F"/><path d="M19 15l.9 2.3 2.3.9-2.3.9L19 21.4l-.9-2.3-2.3-.9 2.3-.9z" fill="#FFB43A"/></svg>6 items added for you from your plan</div>
<div class="sec" style="top:252px">FOR YOUR MEALS</div>
<div class="card grp" style="top:274px">
  ${item(iconTile('chicken', 40, '#FDEEEA'), 'Chicken breast', '500 g', false)}
  ${item(iconTile('lemon', 40, '#FFF6D8'), 'Lemons', '2', false)}
  ${item(iconTile('oatmilk', 40, '#F6EFE6'), 'Oat milk', '1 L', true)}
</div>
<div class="sec" style="top:486px">RUNNING LOW</div>
<div class="card grp" style="top:508px">
  ${item(iconTile('eggs', 40, '#EEF2F7'), 'Eggs', '12', false)}
  ${item(iconTile('oil', 40, '#F3F5E4'), 'Olive oil', '1 bottle', false)}
  ${item(iconTile('bread', 40, '#FCEEDD'), 'Bread', '1 loaf', true)}
</div>
<div class="btns"><div style="background:#fff;border:2px solid #F1DFC6;color:var(--ink)">Share list</div><div style="background:linear-gradient(180deg,#FFB43A,#F28000);color:#fff">Start shopping</div></div>
${tabs('list')}
${homeIndicator('#2B1D0E')}
`),
};

// ------------------------------------------------------------- 6 the household
// Four people share the pantry; today's activity shows who bought and used what. Board 6's
// card about the milk lies over the first activity row, which says the same.
const member = (faceHtml, name, role, badge) => `<div class="mb">${faceHtml}<div class="t"><b>${name}</b><small>${role}</small></div>${badge || ''}</div>`;
const act = (dot, text, time) => `<div class="ac"><div class="dot" style="background:${dot.bg}">${dot.svg}</div><p>${text}</p><em>${time}</em></div>`;
const TICK = '<svg width="14" height="14" viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="#fff" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const PLUS = '<svg width="14" height="14" viewBox="0 0 24 24"><path d="M12 6v12M6 12h12" stroke="#fff" stroke-width="3.2" stroke-linecap="round"/></svg>';
const SPOON = '<svg width="14" height="14" viewBox="0 0 24 24"><path d="M12 3c2.4 0 4 2.2 4 4.8 0 2.2-1.4 3.8-3 4.2V21h-2v-9c-1.6-.4-3-2-3-4.2C8 5.2 9.6 3 12 3z" fill="#fff"/></svg>';
SCREENS.house = {
  out: OUT('house'),
  html: () => page(CSS + `
h1{top:110px}.sub{top:150px}
.inv{position:absolute;top:118px;right:20px;height:36px;border-radius:18px;background:var(--soft);color:var(--orange);font-size:13.5px;font-weight:800;display:flex;align-items:center;gap:6px;padding:0 13px}
.mem{top:192px;padding:2px 0}
.mb{display:flex;align-items:center;gap:12px;height:66px;padding:0 14px}
.mb + .mb{border-top:1px solid var(--line)}
.mb .t{flex:1}
.mb b{display:block;font-size:16px;font-weight:800;letter-spacing:-.3px}
.mb small{display:block;font-size:12.5px;font-weight:600;color:var(--muted);margin-top:2px}
.sec{position:absolute;left:30px;font-size:12px;font-weight:800;letter-spacing:.8px;color:var(--muted)}
.acts{top:512px;padding:4px 0}
.ac{display:flex;align-items:center;gap:12px;height:58px;padding:0 14px}
.ac + .ac{border-top:1px solid var(--line)}
.ac .dot{width:30px;height:30px;border-radius:50%;display:flex;align-items:center;justify-content:center;flex:none}
.ac p{flex:1;margin:0;font-size:14.5px;font-weight:600;color:#4A3A28}
.ac p b{font-weight:800;color:var(--ink)}
.ac em{font-style:normal;font-size:12px;font-weight:700;color:var(--muted)}
`, `
${statusBar('#2B1D0E')}
${topBar()}
<h1>Household</h1>
<div class="sub">4 people share this pantry</div>
<div class="inv"><svg width="14" height="14" viewBox="0 0 24 24"><path d="M12 6v12M6 12h12" stroke="#F28C0F" stroke-width="3" stroke-linecap="round"/></svg>Invite</div>
<div class="card mem">
  ${member(ME(44), 'Maya (you)', 'Plans the meals', '<span class="chip" style="background:var(--soft);color:var(--orange)">Owner</span>')}
  ${member(face('244803340', 44, '#DCEBFB', 200, 50, 8), 'Sam', 'Shops on Saturdays')}
  ${member(face('187373690', 44, '#E5E4F7', 200, 50, 6), 'Leo', 'Adds to the list')}
  ${member(face('168466766', 44, '#FDEBD6', 205, 50, 4), 'Ivy', 'Cooks on Fridays')}
</div>
<div class="sec" style="top:486px">TODAY</div>
<div class="card acts">
  ${act({ bg: 'var(--green)', svg: TICK }, '<b>Sam</b> bought milk', '9:12')}
  ${act({ bg: 'var(--orange)', svg: PLUS }, '<b>Leo</b> added lemons to the list', '8:40')}
  ${act({ bg: '#8C7B68', svg: SPOON }, '<b>Ivy</b> used the last yogurt', '7:55')}
  ${act({ bg: 'var(--orange)', svg: PLUS }, '<b>Maya</b> planned Friday dinner', '7:30')}
</div>
${tabs('home')}
${homeIndicator('#2B1D0E')}
`),
};

// ------------------------------------------------------------- board pictures
// Board 2's lower half: a warm kitchen behind the hand, drawn in soft shapes (cabinets, a
// window, plants, a counter, lights) and blurred like a shallow-focus photo. Its top melts into
// the board's cream, so it has no edge there. The picture is three phone widths wide: the board
// shows the middle one, and a wide Mac board, which stretches the strip sideways, crops the sides
// instead of the faded top.
SCREENS.kitchen = {
  out: path.resolve(ROOT, 'public/data/projects', 'larderbee-kitchen.jpg'),
  size: { w: 1206, h: 574 },
  html: () => page(`
body{width:1206px;height:574px;background:#F3E6C6;overflow:hidden}
.k{position:absolute;inset:-30px;filter:blur(9px)}
.k div{position:absolute}
.fade{position:absolute;left:0;right:0;top:0;height:170px;background:linear-gradient(180deg,#FBF3D8 0%,rgba(251,243,216,.92) 35%,rgba(251,243,216,0) 100%)}
.cab{border-radius:8px;background:linear-gradient(180deg,#F4E7C9,#E8D5AB);box-shadow:inset -6px 0 0 #DBC394}
.door{top:392px;width:170px;height:190px;border-radius:6px;box-shadow:inset 0 0 0 4px rgba(120,80,35,.35)}
.lamp{width:44px;height:44px;border-radius:50%;background:radial-gradient(closest-side,rgba(255,236,190,.92),rgba(255,236,190,0))}
`, `
<div class="k">
  <div style="inset:0;background:linear-gradient(180deg,#F6EBD0 0%,#EEDDB8 45%,#E2C88F 70%,#C9A15C 100%)"></div>
  <!-- left third: two wall cabinets, a kettle and a pot of herbs -->
  <div class="cab" style="left:70px;top:58px;width:140px;height:192px"></div>
  <div class="cab" style="left:226px;top:62px;width:126px;height:186px"></div>
  <div class="lamp" style="left:150px;top:18px"></div>
  <div style="left:96px;top:262px;width:74px;height:80px;border-radius:44% 44% 18% 18%;background:#F4EBDA"></div>
  <div style="left:262px;top:250px;width:90px;height:100px;border-radius:50%;background:radial-gradient(closest-side,#6F8F45,#8FA65A 60%,rgba(143,166,90,0))"></div>
  <div style="left:280px;top:306px;width:54px;height:40px;border-radius:6px 6px 14px 14px;background:#C9774A"></div>
  <!-- middle third, the part the phone board shows: a window, plants, a kettle, a fruit bowl -->
  <div style="left:552px;top:70px;width:150px;height:230px;border-radius:10px;background:radial-gradient(ellipse at 50% 40%,#FFFDF2 0%,#FFF4D6 55%,rgba(255,244,214,0) 100%)"></div>
  <div style="left:422px;top:60px;width:140px;height:190px;border-radius:8px;background:linear-gradient(180deg,#F4E7C9,#E8D5AB);box-shadow:inset -6px 0 0 #DBC394"></div>
  <div style="left:702px;top:50px;width:150px;height:200px;border-radius:8px;background:linear-gradient(180deg,#F2E4C3,#E3CD9E);box-shadow:inset 6px 0 0 #D6BC88"></div>
  <div style="left:362px;top:170px;width:150px;height:210px;border-radius:50%;background:radial-gradient(closest-side,#6F8F45,#8FA65A 60%,rgba(143,166,90,0))"></div>
  <div style="left:732px;top:150px;width:140px;height:230px;border-radius:50%;background:radial-gradient(closest-side,#7D9A4C,#A1AE68 60%,rgba(161,174,104,0))"></div>
  <div style="left:522px;top:250px;width:70px;height:90px;border-radius:40% 40% 20% 20%;background:#F7F0E0"></div>
  <div style="left:612px;top:290px;width:110px;height:56px;border-radius:0 0 55px 55px;background:radial-gradient(ellipse at 50% 20%,#F6B23A,#E48A1E)"></div>
  <div style="left:632px;top:276px;width:34px;height:34px;border-radius:50%;background:#F4C542"></div>
  <div style="left:664px;top:272px;width:30px;height:30px;border-radius:50%;background:#E2562E"></div>
  <!-- right third: wall cabinets, a cutting board and a stack of bowls -->
  <div class="cab" style="left:880px;top:52px;width:146px;height:196px;box-shadow:inset 6px 0 0 #D6BC88"></div>
  <div class="cab" style="left:1046px;top:58px;width:150px;height:190px;box-shadow:inset 6px 0 0 #D6BC88"></div>
  <div class="lamp" style="left:1000px;top:24px"></div>
  <div style="left:920px;top:300px;width:96px;height:44px;border-radius:0 0 48px 48px;background:#F6EEDD"></div>
  <div style="left:930px;top:286px;width:76px;height:22px;border-radius:0 0 38px 38px;background:#EFE3CB"></div>
  <div style="left:1060px;top:236px;width:84px;height:108px;border-radius:14px;background:linear-gradient(180deg,#D3A266,#B98547)"></div>
  <!-- counter, lower cabinets and their doors, then the ceiling lights -->
  <div style="left:0;right:0;top:338px;height:30px;background:linear-gradient(180deg,#D9B676,#C69A55)"></div>
  <div style="left:0;right:0;top:366px;bottom:0;background:linear-gradient(180deg,#B88A48,#A5763A 60%,#8E632E)"></div>
  <div class="door" style="left:40px"></div>
  <div class="door" style="left:232px"></div>
  <div style="left:422px;top:392px;width:170px;height:190px;border-radius:6px;box-shadow:inset 0 0 0 4px rgba(120,80,35,.35)"></div>
  <div style="left:614px;top:392px;width:170px;height:190px;border-radius:6px;box-shadow:inset 0 0 0 4px rgba(120,80,35,.35)"></div>
  <div class="door" style="left:806px"></div>
  <div class="door" style="left:998px"></div>
  <div class="door" style="left:1190px"></div>
  <div style="left:462px;top:20px;width:46px;height:46px;border-radius:50%;background:radial-gradient(closest-side,rgba(255,236,190,.95),rgba(255,236,190,0))"></div>
  <div style="left:732px;top:30px;width:40px;height:40px;border-radius:50%;background:radial-gradient(closest-side,rgba(255,236,190,.9),rgba(255,236,190,0))"></div>
</div>
<div class="fade"></div>
`),
};

// Board 3's recipe photo: the library's salad bowl on a soft grey table, lit from the left.
SCREENS.bowl = {
  out: path.resolve(ROOT, 'public/data/projects', 'larderbee-recipe-bowl.jpg'),
  size: { w: 362, h: 172 },
  html: () => page(`
body{width:362px;height:172px;margin:0;background:linear-gradient(160deg,#F1EEF3 0%,#E2DEE6 60%,#D7D2DC 100%);overflow:hidden}
.sh{position:absolute;left:62px;top:118px;width:220px;height:46px;border-radius:50%;background:radial-gradient(closest-side,rgba(70,60,80,.32),rgba(70,60,80,0));filter:blur(3px)}
.bw{position:absolute;left:38px;top:6px;width:262px}
.lt{position:absolute;inset:0;background:radial-gradient(ellipse at 20% 10%,rgba(255,255,255,.45),rgba(255,255,255,0) 60%)}
`, `
<div class="sh"></div>
<img class="bw" src="${PHOTO.saladBowl}">
<div class="lt"></div>
`),
};

module.exports = { SCREENS, MARK_JAR, MARK_LABEL, MARK_LEAF };
