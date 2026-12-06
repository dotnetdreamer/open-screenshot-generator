// Popsleeve demo screens: the gallery, the cover editor and the add-to-playlist sheet.
const path = require('path');
const { img, statusBar, homeIndicator, page, ROOT } = require('./common');
const { FONT_LINK, coverHTML } = require('./popsleeve-covers');
const OUT = (n) => path.resolve(ROOT, 'public/data/projects', `popsleeve-screen-${n}.jpg`);
const pic = (rel) => img(rel.replace(/^\//, ''));
const cover = (id, s, o) => coverHTML(id, s, pic, o);
const withFonts = (html) => html.replace('</head>', FONT_LINK + '</head>');

const CSS = `
body{font-family:'Plus Jakarta Sans',sans-serif}
.cover{box-shadow:0 6px 16px rgba(20,10,40,.12)}
.ps-round{width:40px;height:40px;border-radius:50%;display:flex;align-items:center;justify-content:center;flex:none}
`;

const I = {
  gear: (c) => `<svg width="22" height="22" viewBox="0 0 24 24"><path d="M12 8.6a3.4 3.4 0 1 0 0 6.8 3.4 3.4 0 0 0 0-6.8z" fill="none" stroke="${c}" stroke-width="2"/><path d="M19.4 13.5c.1-.5.1-1 .1-1.5s0-1-.1-1.5l2-1.6-2-3.4-2.4 1a7.6 7.6 0 0 0-2.6-1.5L14 2.5h-4l-.4 2.5A7.6 7.6 0 0 0 7 6.5l-2.4-1-2 3.4 2 1.6c-.1.5-.1 1-.1 1.5s0 1 .1 1.5l-2 1.6 2 3.4 2.4-1c.8.6 1.6 1.1 2.6 1.5l.4 2.5h4l.4-2.5c1-.4 1.8-.9 2.6-1.5l2.4 1 2-3.4z" fill="none" stroke="${c}" stroke-width="1.8" stroke-linejoin="round"/></svg>`,
  plus: (c, s = 20) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24"><path d="M12 5v14M5 12h14" stroke="${c}" stroke-width="2.6" stroke-linecap="round"/></svg>`,
  sun: () => `<svg width="20" height="20" viewBox="0 0 24 24"><circle cx="12" cy="12" r="5" fill="#FFB703"/>${[0, 45, 90, 135, 180, 225, 270, 315].map((a) => `<rect x="11" y="1.5" width="2" height="4" rx="1" fill="#FFB703" transform="rotate(${a} 12 12)"/>`).join('')}</svg>`,
  palm: () => `<svg width="20" height="20" viewBox="0 0 24 24"><path d="M12.5 11c.3 4 .1 7.8-1 11h2c.9-3.3 1-7 .6-11z" fill="#B7793A"/><path d="M13 10.5C11 6 6.5 5.2 3 7.5c3-.3 5.6.6 7.4 3.3-2.8-1-6-.3-7.9 2.4 3.2-1.3 6.8-1.2 9.5-1.9zM13 10.5c2-4.5 6.5-5.3 10-3-3-.3-5.6.6-7.4 3.3 2.8-1 6-.3 7.9 2.4-3.2-1.3-6.8-1.2-9.5-1.9zM12.8 10.8c-.5-3.6.9-6.8 3.4-8.3-1 2.2-1.4 4.7-1 7.2" fill="#2BB673"/></svg>`,
  bolt: () => `<svg width="18" height="20" viewBox="0 0 24 24"><path d="M14 1.5 4 13.5h7l-1.5 9 10-12.5h-7z" fill="#FF4D6D"/></svg>`,
  grid: (c) => `<svg width="20" height="20" viewBox="0 0 24 24"><rect x="3" y="3" width="8" height="8" rx="2.2" fill="${c}"/><rect x="13" y="3" width="8" height="8" rx="2.2" fill="${c}"/><rect x="3" y="13" width="8" height="8" rx="2.2" fill="${c}"/><rect x="13" y="13" width="8" height="8" rx="2.2" fill="${c}"/></svg>`,
  spark: (c) => `<svg width="20" height="20" viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="5" fill="${c}"/><path d="M12 6.5c.5 2.6 1.9 4 4.5 4.5-2.6.5-4 1.9-4.5 4.5-.5-2.6-1.9-4-4.5-4.5 2.6-.5 4-1.9 4.5-4.5z" fill="#fff"/></svg>`,
  back: (c) => `<svg width="20" height="20" viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7" fill="none" stroke="${c}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  undo: (c) => `<svg width="22" height="22" viewBox="0 0 24 24"><path d="M9 7 4.5 11.5 9 16" fill="none" stroke="${c}" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"/><path d="M5 11.5h9.5a5 5 0 0 1 0 10H12" fill="none" stroke="${c}" stroke-width="2.3" stroke-linecap="round"/></svg>`,
  redo: (c) => `<svg width="22" height="22" viewBox="0 0 24 24" style="transform:scaleX(-1)"><path d="M9 7 4.5 11.5 9 16" fill="none" stroke="${c}" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"/><path d="M5 11.5h9.5a5 5 0 0 1 0 10H12" fill="none" stroke="${c}" stroke-width="2.3" stroke-linecap="round"/></svg>`,
  text: (c) => `<svg width="24" height="24" viewBox="0 0 24 24"><path d="M5 6V4.5h14V6M12 4.5v15M9 19.5h6" fill="none" stroke="${c}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  sticker: (c) => `<svg width="24" height="24" viewBox="0 0 24 24"><path d="M20 13.5V7a3 3 0 0 0-3-3H7a3 3 0 0 0-3 3v10a3 3 0 0 0 3 3h6.5z" fill="none" stroke="${c}" stroke-width="2" stroke-linejoin="round"/><path d="M13.5 20v-3.5a3 3 0 0 1 3-3H20" fill="none" stroke="${c}" stroke-width="2" stroke-linejoin="round"/><circle cx="9.3" cy="10" r="1.2" fill="${c}"/><circle cx="14.7" cy="10" r="1.2" fill="${c}"/></svg>`,
  photo: (c) => `<svg width="24" height="24" viewBox="0 0 24 24"><rect x="3" y="4.5" width="18" height="15" rx="3" fill="none" stroke="${c}" stroke-width="2"/><circle cx="9" cy="10" r="1.8" fill="${c}"/><path d="M4 17.5l5-4.5 3.5 3 3-2.5 4.5 4" fill="none" stroke="${c}" stroke-width="2" stroke-linejoin="round"/></svg>`,
  drop: (c) => `<svg width="24" height="24" viewBox="0 0 24 24"><path d="M12 3.5s-6 6.3-6 10.5a6 6 0 0 0 12 0c0-4.2-6-10.5-6-10.5z" fill="none" stroke="${c}" stroke-width="2" stroke-linejoin="round"/></svg>`,
  wand: (c) => `<svg width="24" height="24" viewBox="0 0 24 24"><path d="M4 20 15 9" stroke="${c}" stroke-width="2.2" stroke-linecap="round"/><path d="M16.5 3.5l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7zM20 10l.5 1.2 1.2.5-1.2.5-.5 1.2-.5-1.2-1.2-.5 1.2-.5z" fill="${c}"/></svg>`,
  info: (c) => `<svg width="18" height="18" viewBox="0 0 24 24"><circle cx="12" cy="6.5" r="1.6" fill="${c}"/><path d="M12 10.5v8" stroke="${c}" stroke-width="2.4" stroke-linecap="round"/></svg>`,
  close: (c) => `<svg width="18" height="18" viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18" stroke="${c}" stroke-width="2.4" stroke-linecap="round"/></svg>`,
  chevDown: (c) => `<svg width="14" height="14" viewBox="0 0 24 24"><path d="M6 9l6 6 6-6" fill="none" stroke="${c}" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  addCover: (c) => `<svg width="20" height="20" viewBox="0 0 24 24"><rect x="3" y="6" width="13" height="13" rx="3" fill="${c}"/><path d="M19.5 3v6M16.5 6h6" stroke="${c}" stroke-width="2.2" stroke-linecap="round"/><path d="M6 16l2.8-3 2 2 1.4-1.3L15 16" fill="none" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>`,
  note: (c) => `<svg width="14" height="14" viewBox="0 0 24 24"><path d="M9 18.5V5.5l11-2v12.5" fill="none" stroke="${c}" stroke-width="2.4" stroke-linejoin="round"/><circle cx="6.5" cy="18.5" r="2.8" fill="${c}"/><circle cx="17.5" cy="16" r="2.8" fill="${c}"/></svg>`,
};

const SCREENS = {};

// ------------------------------------------------------------- 1 gallery
const row = (ids) => `<div class="row">${ids.map((id) => cover(id, 150, { radius: 16 })).join('')}</div>`;
const section = (title, icon, sub, ids, top) => `<section style="top:${top}px"><h3>${title} ${icon}</h3><p>${sub}</p>${row(ids)}</section>`;
SCREENS.gallery = {
  out: OUT('gallery'),
  html: () => withFonts(page(CSS + `
body{background:#FFFFFF;color:#111114}
.top{position:absolute;top:60px;left:20px;right:20px;display:flex;justify-content:space-between}
.top .ps-round{background:#F2F2F6}
.top .new{background:#111114}
h1{position:absolute;top:110px;left:22px;margin:0;font-weight:800;font-size:33px;letter-spacing:-.6px}
section{position:absolute;left:0;right:0;padding:16px 0 18px 22px;background:#fff}
section h3{margin:0;font-size:18px;font-weight:800;letter-spacing:-.2px;display:flex;align-items:center;gap:6px}
section p{margin:4px 0 14px;font-size:13.5px;color:#8A8A92;font-weight:500}
.row{display:flex;gap:12px}
.band{position:absolute;left:0;right:0;height:10px;background:#F2F2F6}
.tabs{position:absolute;bottom:30px;left:50%;transform:translateX(-50%);height:62px;padding:6px;border-radius:31px;background:rgba(255,255,255,.96);box-shadow:0 10px 30px rgba(20,20,40,.16);display:flex;gap:4px}
.tabs div{width:104px;border-radius:26px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:3px;font-size:11px;font-weight:700;color:#8A8A92}
.tabs .on{background:#F0EDFF;color:#5B3DF5}
.fade{position:absolute;left:0;right:0;bottom:0;height:150px;background:linear-gradient(rgba(255,255,255,0),#fff 70%)}
`, `
${statusBar('#111114')}
<div class="top"><div class="ps-round">${I.gear('#111114')}</div><div class="ps-round new">${I.plus('#fff')}</div></div>
<h1>Gallery</h1>
${section('Hello, summer', I.sun(), 'Sunny covers for long, lazy days.', ['pool-day', 'hot-hits', 'golden-hour'], 150)}
<div class="band" style="top:392px"></div>
${section('Beach mode', I.palm(), 'Make any playlist feel like a holiday.', ['beach-days', 'fresh-cuts', 'sunny-side'], 402)}
<div class="band" style="top:644px"></div>
${section('Gym hours', I.bolt(), 'Covers that lift you up.', ['leg-day', 'karaoke', 'disco-nights'], 654)}
<div class="fade"></div>
<nav class="tabs"><div>${I.grid('#8A8A92')}My covers</div><div class="on">${I.spark('#5B3DF5')}Gallery</div></nav>
${homeIndicator('#111114')}
`)),
};

// ------------------------------------------------------------- 2 editor
const fontTile = (font, label, on, style = '') => `<div class="ft${on ? ' on' : ''}"><b style="font-family:'${font}';${style}">Aa</b><span>${label}</span></div>`;
const swatch = (c, on) => `<i class="sw${on ? ' on' : ''}" style="background:${c}"></i>`;
SCREENS.editor = {
  out: OUT('editor'),
  html: () => withFonts(page(CSS + `
body{background:#0C1A13;color:#fff}
.bar{position:absolute;top:58px;left:18px;right:18px;display:flex;align-items:center;justify-content:space-between}
.bar .ps-round{background:rgba(255,255,255,.1)}
.bar .mid{display:flex;gap:18px;opacity:.9}
.save{height:38px;padding:0 18px;border-radius:19px;background:#3BE37F;color:#06200F;font-weight:800;font-size:15px;display:flex;align-items:center}
.canvas{position:absolute;top:116px;left:41px}
.canvas .cover{box-shadow:0 18px 40px rgba(0,0,0,.45)}
.sel{position:absolute;left:18px;top:14px;width:164px;height:138px;border:2px dashed rgba(255,255,255,.95);border-radius:6px}
.sel i{position:absolute;width:12px;height:12px;border-radius:50%;background:#fff;box-shadow:0 1px 4px rgba(0,0,0,.4)}
.lbl{position:absolute;left:22px;font-size:13px;font-weight:700;color:#8FB7A0;letter-spacing:.4px;text-transform:uppercase}
.fonts{position:absolute;top:500px;left:22px;right:0;display:flex;gap:10px}
.ft{width:66px;height:80px;border-radius:18px;background:#16291F;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px;flex:none}
.ft b{font-size:28px;font-weight:400;line-height:1}
.ft span{font-size:10.5px;color:#8FB7A0;font-weight:600}
.ft.on{background:#1F3A2B;box-shadow:inset 0 0 0 2.5px #3BE37F}
.ft.on span{color:#3BE37F}
.sws{position:absolute;top:628px;left:22px;display:flex;gap:12px}
.sw{width:34px;height:34px;border-radius:50%;display:block;box-shadow:inset 0 0 0 2px rgba(255,255,255,.12)}
.sw.on{box-shadow:0 0 0 3px #0C1A13,0 0 0 5.5px #3BE37F}
.slider{position:absolute;top:700px;left:22px;right:22px;display:flex;align-items:center;gap:12px;font-size:13px;color:#8FB7A0;font-weight:700}
.track{flex:1;height:6px;border-radius:3px;background:#1F3A2B;position:relative}
.track:before{content:'';position:absolute;left:0;top:0;bottom:0;width:62%;border-radius:3px;background:#3BE37F}
.knob{position:absolute;left:62%;top:50%;width:22px;height:22px;margin:-11px 0 0 -11px;border-radius:50%;background:#fff;box-shadow:0 2px 6px rgba(0,0,0,.4)}
.tools{position:absolute;left:0;right:0;bottom:0;height:96px;background:#0F2218;border-top:1px solid rgba(255,255,255,.06);display:flex;justify-content:space-around;padding-top:12px}
.tools div{display:flex;flex-direction:column;align-items:center;gap:4px;font-size:11px;font-weight:700;color:#7E9C8B}
.tools .on{color:#3BE37F}
`, `
${statusBar('#FFFFFF')}
<div class="bar"><div class="ps-round">${I.back('#fff')}</div><div class="mid">${I.undo('#fff')}${I.redo('rgba(255,255,255,.45)')}</div><div class="save">Save</div></div>
<div class="canvas">${cover('fresh-cuts', 320, { radius: 26 })}<div class="sel"><i style="left:-7px;top:-7px"></i><i style="right:-7px;top:-7px"></i><i style="left:-7px;bottom:-7px"></i><i style="right:-7px;bottom:-7px"></i></div></div>
<div class="lbl" style="top:470px">Text style</div>
<div class="fonts">${fontTile('Anton', 'Bold', true)}${fontTile('Pacifico', 'Script')}${fontTile('Bungee', 'Retro')}${fontTile('Alfa Slab One', 'Slab')}${fontTile('Instrument Serif', 'Serif', false, 'font-size:32px')}</div>
<div class="lbl" style="top:598px">Color</div>
<div class="sws">${swatch('#E8243F', true)}${swatch('#FFFFFF')}${swatch('#111114')}${swatch('#FF8A1F')}${swatch('#2E5BFF')}${swatch('#3BE37F')}${swatch('#B57BFF')}</div>
<div class="slider">Size<div class="track"><div class="knob"></div></div></div>
<nav class="tools"><div class="on">${I.text('#3BE37F')}Text</div><div>${I.sticker('#7E9C8B')}Stickers</div><div>${I.photo('#7E9C8B')}Photo</div><div>${I.drop('#7E9C8B')}Colors</div><div>${I.wand('#7E9C8B')}Effects</div></nav>
${homeIndicator('#FFFFFF')}
`)),
};

// ------------------------------------------------------------- 3 add to playlist
const chip = (t, on) => `<div class="chip${on ? ' on' : ''}">${t}</div>`;
SCREENS.playlist = {
  out: OUT('playlist'),
  html: () => withFonts(page(CSS + `
body{background:linear-gradient(180deg,#4A1238 0%,#260A1E 45%,#140611 100%);color:#fff}
.head{position:absolute;top:60px;left:22px;right:20px;display:flex;align-items:center;justify-content:space-between}
.head b{font-size:21px;font-weight:800;letter-spacing:-.3px}
.head .btns{display:flex;gap:10px}
.head .ps-round{background:rgba(255,255,255,.12);box-shadow:inset 0 0 0 1px rgba(255,255,255,.14)}
.stage{position:absolute;top:146px;left:31px}
.stage .cover{box-shadow:0 24px 50px rgba(0,0,0,.5)}
.peek{position:absolute;top:168px;left:386px}
.dots{position:absolute;top:516px;left:0;right:0;display:flex;justify-content:center;gap:9px}
.dots i{width:7px;height:7px;border-radius:50%;background:rgba(255,255,255,.3);display:block}
.dots i.on{background:#fff}
.sheet{position:absolute;left:10px;right:10px;bottom:10px;height:256px;border-radius:34px;background:#21121C;box-shadow:inset 0 0 0 1px rgba(255,255,255,.07);padding:24px 0 0 22px}
.sheet h4{margin:0;font-size:19px;font-weight:800}
.sheet .src{position:absolute;right:22px;top:26px;display:flex;align-items:center;gap:5px;font-size:13.5px;font-weight:700;color:#C7AFC0}
.sheet p{margin:6px 0 18px;font-size:13.5px;color:#A88C9F;font-weight:500}
.chips{display:flex;gap:8px;white-space:nowrap}
.chip{height:38px;padding:0 16px;border-radius:19px;background:#33202D;font-size:14px;font-weight:700;color:#E9DCE4;display:flex;align-items:center;flex:none}
.chip.on{background:#7C5CFF;color:#fff}
.go{position:absolute;left:12px;right:12px;bottom:34px;height:58px;border-radius:29px;background:#fff;color:#16060F;font-size:16.5px;font-weight:800;display:flex;align-items:center;justify-content:center;gap:9px}
`, `
${statusBar('#FFFFFF')}
<div class="head"><b>Your covers</b><div class="btns"><div class="ps-round">${I.info('#fff')}</div><div class="ps-round">${I.close('#fff')}</div></div></div>
<div class="stage">${cover('sugar-rush', 340, { radius: 28 })}</div>
<div class="peek">${cover('leg-day', 296, { radius: 24 })}</div>
<div class="dots"><i class="on"></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i></div>
<div class="sheet"><h4>Looking sweet!</h4><div class="src">${I.note('#C7AFC0')}My library ${I.chevDown('#C7AFC0')}</div><p>Pick a playlist for this cover.</p>
<div class="chips">${chip('Sugar Rush', true)}${chip('Road Trip')}${chip('Gym Hours')}${chip('Sunday Chill')}</div>
<div class="go">${I.addCover('#16060F')}Set as playlist cover</div></div>
${homeIndicator('#FFFFFF')}
`)),
};

module.exports = { SCREENS };
