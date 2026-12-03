// Mellowtape demo screens.
const path = require('path');
const { img, statusBar, homeIndicator, page, ROOT } = require('./common');
const OUT = (n) => path.resolve(ROOT, 'public/data/projects', `mellowtape-screen-${n}.png`);
const cover = (n) => img(`elements/images/covers/cover-${n}.png`);
const portrait = (n) => img(`elements/images/portraits/portrait-as${n}.png`);

const CSS = `
:root{--ink:#0E0E10;--muted:#8A8A90;--lilac:#8E7CFF;--line:#ECEBE6;--bg:#F7F6F2}
body{font-family:'Plus Jakarta Sans',sans-serif;color:var(--ink);background:var(--bg)}
.cv{border-radius:14px;object-fit:cover;display:block}
.h2{font-weight:800;font-size:20px;letter-spacing:-.4px}
.row{display:flex;align-items:center}
.tabs{position:absolute;left:0;right:0;bottom:0;height:86px;background:rgba(255,255,255,.96);border-top:1px solid var(--line);display:flex;justify-content:space-around;padding-top:10px}
.tab{display:flex;flex-direction:column;align-items:center;gap:3px;font-size:11px;font-weight:700;color:#A3A3A9}
.tab.on{color:var(--ink)}
.mini{position:absolute;left:12px;right:12px;bottom:94px;height:64px;border-radius:20px;background:#fff;box-shadow:0 6px 24px rgba(0,0,0,.08);display:flex;align-items:center;gap:12px;padding:0 10px}
.mini img{width:44px;height:44px;border-radius:12px}
.mini b{font-size:14.5px;font-weight:700;display:block}
.mini span{font-size:12.5px;color:var(--muted);font-weight:600}
.pbtn{width:40px;height:40px;border-radius:50%;background:var(--ink);display:flex;align-items:center;justify-content:center;flex:none}
.chip{height:34px;padding:0 15px;border-radius:999px;background:#fff;border:1px solid var(--line);font-weight:700;font-size:13.5px;display:flex;align-items:center;gap:6px;white-space:nowrap}
.chip.on{background:var(--ink);color:#fff;border-color:var(--ink)}
`;
const I = {
  play: (c = '#fff', s = 16) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24"><path d="M8 5.5v13c0 .8.9 1.3 1.6.8l10-6.5c.6-.4.6-1.3 0-1.7l-10-6.4C8.9 4.2 8 4.7 8 5.5z" fill="${c}"/></svg>`,
  pause: (c = '#fff', s = 16) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24"><rect x="6" y="5" width="4.2" height="14" rx="1.4" fill="${c}"/><rect x="13.8" y="5" width="4.2" height="14" rx="1.4" fill="${c}"/></svg>`,
  next: (c = '#0E0E10', s = 28) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24"><path d="M5 6.2v11.6c0 .8.9 1.3 1.6.8l8.3-5.8c.6-.4.6-1.2 0-1.6L6.6 5.4C5.9 4.9 5 5.4 5 6.2z" fill="${c}"/><rect x="16.5" y="5" width="2.6" height="14" rx="1.3" fill="${c}"/></svg>`,
  prev: (c = '#0E0E10', s = 28) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" style="transform:scaleX(-1)"><path d="M5 6.2v11.6c0 .8.9 1.3 1.6.8l8.3-5.8c.6-.4.6-1.2 0-1.6L6.6 5.4C5.9 4.9 5 5.4 5 6.2z" fill="${c}"/><rect x="16.5" y="5" width="2.6" height="14" rx="1.3" fill="${c}"/></svg>`,
  shuffle: (c = '#0E0E10') => `<svg width="22" height="22" viewBox="0 0 100 100"><path d="M10 30 L26 30 C46 30 54 70 74 70 L88 70 M10 70 L26 70 C35 70 41 62 45 55 M55 45 C59 38 65 30 74 30 L88 30 M79 21 L88 30 L79 39 M79 61 L88 70 L79 79" fill="none" stroke="${c}" stroke-width="8" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  repeat: (c = '#0E0E10') => `<svg width="22" height="22" viewBox="0 0 100 100"><path d="M18 54 L18 44 C18 35 24 30 33 30 L82 30 M73 21 L82 30 L73 39 M82 46 L82 56 C82 65 76 70 67 70 L18 70 M27 61 L18 70 L27 79" fill="none" stroke="${c}" stroke-width="8" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  heart: (c = '#0E0E10', fill = 'none') => `<svg width="22" height="22" viewBox="0 0 24 24"><path d="M12 20s-7.5-4.6-7.5-10.2C4.5 7 6.5 5 9 5c1.4 0 2.4.7 3 1.6.6-.9 1.6-1.6 3-1.6 2.5 0 4.5 2 4.5 4.8C19.5 15.4 12 20 12 20z" fill="${fill}" stroke="${c}" stroke-width="2" stroke-linejoin="round"/></svg>`,
  down: (c = '#0E0E10') => `<svg width="22" height="22" viewBox="0 0 24 24"><path d="M6 9l6 6 6-6" fill="none" stroke="${c}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  dots: (c = '#0E0E10') => `<svg width="22" height="22" viewBox="0 0 24 24"><circle cx="5" cy="12" r="2" fill="${c}"/><circle cx="12" cy="12" r="2" fill="${c}"/><circle cx="19" cy="12" r="2" fill="${c}"/></svg>`,
  bell: (c = '#0E0E10') => `<svg width="20" height="20" viewBox="0 0 24 24"><path d="M12 3.5c-3.3 0-5.5 2.4-5.5 5.6v3.4L5 15.2c-.3.6.1 1.3.8 1.3h12.4c.7 0 1.1-.7.8-1.3l-1.5-2.7V9.1c0-3.2-2.2-5.6-5.5-5.6z" fill="none" stroke="${c}" stroke-width="2"/><path d="M10 19.5c.4.7 1.1 1 2 1s1.6-.3 2-1" fill="none" stroke="${c}" stroke-width="2" stroke-linecap="round"/></svg>`,
  dl: (c = '#2FBF71') => `<svg width="16" height="16" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" fill="${c}"/><path d="M12 7v8M8.5 11.5 12 15l3.5-3.5" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  home: (c) => `<svg width="24" height="24" viewBox="0 0 24 24"><path d="M4 10.5 12 4l8 6.5V19a1 1 0 0 1-1 1h-4.5v-5.5h-5V20H5a1 1 0 0 1-1-1z" fill="${c}"/></svg>`,
  search: (c) => `<svg width="24" height="24" viewBox="0 0 24 24"><circle cx="11" cy="11" r="6.5" fill="none" stroke="${c}" stroke-width="2.4"/><path d="M16 16l4 4" stroke="${c}" stroke-width="2.4" stroke-linecap="round"/></svg>`,
  lib: (c) => `<svg width="24" height="24" viewBox="0 0 24 24"><rect x="4" y="4" width="3" height="16" rx="1.2" fill="${c}"/><rect x="9" y="4" width="3" height="16" rx="1.2" fill="${c}"/><path d="M14.5 5.2l2.8-.9 4 14.6-2.8.9z" fill="${c}"/></svg>`,
  user: (c) => `<svg width="24" height="24" viewBox="0 0 24 24"><circle cx="12" cy="8.5" r="4" fill="${c}"/><path d="M4.5 20c.6-4 3.6-6.3 7.5-6.3s6.9 2.3 7.5 6.3z" fill="${c}"/></svg>`,
  arrow: (c = '#0E0E10') => `<svg width="18" height="18" viewBox="0 0 24 24"><path d="M5 12h13M13 6l6 6-6 6" fill="none" stroke="${c}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  airplay: (c = '#0E0E10') => `<svg width="22" height="22" viewBox="0 0 24 24"><path d="M6 17H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-1" fill="none" stroke="${c}" stroke-width="2" stroke-linecap="round"/><path d="M12 14l5 6H7z" fill="${c}"/></svg>`,
  list: (c = '#0E0E10') => `<svg width="22" height="22" viewBox="0 0 24 24"><path d="M4 6h16M4 12h16M4 18h10" stroke="${c}" stroke-width="2.2" stroke-linecap="round"/></svg>`,
};
const tabs = (on) => `<nav class="tabs">${[['Home', 'home'], ['Search', 'search'], ['Library', 'lib'], ['Profile', 'user']].map(([l, i]) => `<div class="tab${l === on ? ' on' : ''}">${I[i](l === on ? '#0E0E10' : '#B5B5BB')}${l}</div>`).join('')}</nav>`;
const mini = (c, t, a) => `<div class="mini"><img src="${cover(c)}"><div style="flex:1"><b>${t}</b><span>${a}</span></div>${I.heart('#0E0E10')}<div class="pbtn">${I.pause('#fff', 16)}</div></div>`;

const SCREENS = {};

// ------------------------------------------------------------- 1 home
const made = (c, t, s) => `<div class="mf"><img class="cv" src="${cover(c)}"><b>${t}</b><span>${s}</span></div>`;
const recent = (c, t, a, d, dl) => `<div class="rc"><img class="cv" src="${cover(c)}"><div style="flex:1"><b>${t}</b><span>${dl ? I.dl() + ' ' : ''}${a}</span></div><em>${d}</em></div>`;
SCREENS.home = {
  out: OUT('home'),
  html: () => page(CSS + `
.top{position:absolute;top:60px;left:20px;right:20px;display:flex;align-items:center;gap:12px}
.av{width:44px;height:44px;border-radius:50%;background:#E3DCFF;overflow:hidden;position:relative}
.av img{position:absolute;left:-4px;top:2px;width:52px}
.top b{font-weight:800;font-size:21px;letter-spacing:-.4px;display:block;line-height:1.1}
.top span{font-size:13px;color:var(--muted);font-weight:600}
.ib{margin-left:auto;width:42px;height:42px;border-radius:50%;background:#fff;display:flex;align-items:center;justify-content:center;border:1px solid var(--line)}
.chips{position:absolute;top:122px;left:20px;right:0;display:flex;gap:8px}
.sec{position:absolute;left:20px;right:20px;display:flex;justify-content:space-between;align-items:baseline}
.sec a{font-size:13px;font-weight:700;color:var(--muted)}
.made{position:absolute;top:208px;left:20px;right:0;display:flex;gap:12px}
.mf{width:132px}
.mf img{width:132px;height:132px;border-radius:18px}
.mf b{display:block;font-size:14.5px;font-weight:800;margin-top:8px}
.mf span{font-size:12px;color:var(--muted);font-weight:600}
.mood{position:absolute;top:418px;left:20px;right:20px;height:128px;border-radius:24px;background:linear-gradient(120deg,#C9BDFF,#8E7CFF);display:flex;align-items:center;gap:14px;padding:0 16px;color:#fff;overflow:hidden}
.mood img{width:96px;height:96px;border-radius:16px;box-shadow:0 8px 20px rgba(40,20,120,.3)}
.mood small{font-size:12px;font-weight:700;opacity:.85;text-transform:uppercase;letter-spacing:.8px}
.mood b{display:block;font-size:22px;font-weight:800;letter-spacing:-.4px;margin:2px 0}
.mood span{font-size:13px;font-weight:600;opacity:.9}
.mood .pbtn{margin-left:auto;background:#fff;width:48px;height:48px}
.recent{position:absolute;top:600px;left:20px;right:20px}
.rc{display:flex;align-items:center;gap:12px;height:62px}
.rc img{width:50px;height:50px;border-radius:12px}
.rc b{display:block;font-size:15px;font-weight:700}
.rc span{display:flex;align-items:center;gap:5px;font-size:12.5px;color:var(--muted);font-weight:600}
.rc em{font-style:normal;font-size:12.5px;color:var(--muted);font-weight:600}
`, `
${statusBar()}
<div class="top"><div class="av"><img src="${portrait('555020605')}"></div><div><b>Good evening, Ana</b><span>Your Sunday soundtrack is ready</span></div><div class="ib">${I.bell()}</div></div>
<div class="chips"><div class="chip on">For you</div><div class="chip">Chill</div><div class="chip">Focus</div><div class="chip">Workout</div><div class="chip">Sleep</div></div>
<div class="sec h2" style="top:172px">Made for you <a>See all</a></div>
<div class="made">${made('golden-hour', 'Daily Mix 1', 'Warm indie, soft pop')}${made('leaf-focus', 'Focus Flow', 'Deep work, no lyrics')}${made('dream-blobs', 'Chill Hours', 'Slow and easy')}</div>
<div class="mood"><img class="cv" src="${cover('moon-sleep')}"><div><small>Mood of the moment</small><b>Sunday Slow</b><span>32 songs · 1 h 48 min</span></div><div class="pbtn">${I.play('#0E0E10', 20)}</div></div>
<div class="sec h2" style="top:566px">Recently played <a>See all</a></div>
<div class="recent">${recent('night-drive', 'Neon Coastline', 'Pale Arcadia', '3:42', true)}${recent('ocean', 'Salt and Static', 'Okio Tide', '4:05', true)}</div>
${mini('golden-hour', 'Golden Hour Drive', 'Lumenvale')}
${tabs('Home')}
${homeIndicator()}`),
};

// ------------------------------------------------------------- 2 player
SCREENS.player = {
  out: OUT('player'),
  html: () => page(CSS + `
body{background:linear-gradient(180deg,#FFE2D2 0%,#F7F6F2 62%)}
.hd{position:absolute;top:60px;left:20px;right:20px;display:flex;align-items:center;justify-content:space-between}
.hd .t{text-align:center;font-size:12px;font-weight:700;color:var(--muted);text-transform:uppercase;letter-spacing:.8px}
.hd .t b{display:block;font-size:14.5px;color:var(--ink);text-transform:none;letter-spacing:0}
.art{position:absolute;top:126px;left:28px;width:346px;height:346px;border-radius:28px;box-shadow:0 24px 50px rgba(110,40,80,.28)}
.meta{position:absolute;top:500px;left:28px;right:28px;display:flex;align-items:center;justify-content:space-between}
.meta b{display:block;font-size:25px;font-weight:800;letter-spacing:-.6px}
.meta span{font-size:15px;color:var(--muted);font-weight:600}
.bar{position:absolute;top:578px;left:28px;right:28px;height:6px;border-radius:3px;background:#E4E1DA}
.bar i{position:absolute;left:0;top:0;bottom:0;width:38%;border-radius:3px;background:var(--ink)}
.bar em{position:absolute;left:38%;top:50%;width:16px;height:16px;margin:-8px 0 0 -8px;border-radius:50%;background:var(--ink)}
.tm{position:absolute;top:594px;left:28px;right:28px;display:flex;justify-content:space-between;font-size:12px;font-weight:700;color:var(--muted)}
.ctl{position:absolute;top:630px;left:28px;right:28px;display:flex;align-items:center;justify-content:space-between}
.big{width:76px;height:76px;border-radius:50%;background:var(--ink);display:flex;align-items:center;justify-content:center;box-shadow:0 10px 24px rgba(0,0,0,.2)}
.ly{position:absolute;top:734px;left:20px;right:20px;height:98px;border-radius:22px;background:#fff;padding:14px 18px;box-shadow:0 4px 18px rgba(0,0,0,.05)}
.ly small{font-size:12px;font-weight:800;color:var(--lilac);text-transform:uppercase;letter-spacing:.8px}
.ly p{margin:4px 0 0;font-size:17px;font-weight:800;line-height:1.3;letter-spacing:-.2px}
.ly p span{color:#B9B9BF}
.dev{position:absolute;top:96px;right:20px}
`, `
${statusBar()}
<div class="hd"><div>${I.down()}</div><div class="t">Playing from<b>Daily Mix 1</b></div><div>${I.dots()}</div></div>
<img class="art cv" src="${cover('golden-hour')}">
<div class="meta"><div><b>Golden Hour Drive</b><span>Lumenvale</span></div>${I.heart('#FF4F7B', '#FF4F7B')}</div>
<div class="bar"><i></i><em></em></div>
<div class="tm"><span>1:24</span><span>3:41</span></div>
<div class="ctl">${I.shuffle()}${I.prev()}<div class="big">${I.pause('#fff', 30)}</div>${I.next()}${I.repeat()}</div>
<div class="ly"><small>Lyrics</small><p>We drove into the orange light,<br><span>the radio low, the windows down</span></p></div>
${homeIndicator()}`),
};

// ------------------------------------------------------------- 3 lyrics
SCREENS.lyrics = {
  out: OUT('lyrics'),
  html: () => page(CSS + `
body{background:linear-gradient(170deg,#7B5BD6 0%,#B263A8 55%,#F08A8A 100%);color:#fff}
.hd{position:absolute;top:60px;left:20px;right:20px;display:flex;align-items:center;gap:12px}
.hd img{width:46px;height:46px;border-radius:12px}
.hd b{display:block;font-size:15.5px;font-weight:800}
.hd span{font-size:13px;font-weight:600;opacity:.8}
.lines{position:absolute;top:150px;left:26px;right:26px;font-size:30px;font-weight:800;line-height:1.28;letter-spacing:-.6px}
.lines p{margin:0 0 18px;color:rgba(255,255,255,.42)}
.lines p.now{color:#fff}
.lines p.past{color:rgba(255,255,255,.6)}
.foot{position:absolute;left:20px;right:20px;bottom:40px;display:flex;align-items:center;gap:14px}
.foot .bar{flex:1;height:5px;border-radius:3px;background:rgba(255,255,255,.3);position:relative}
.foot .bar i{position:absolute;left:0;top:0;bottom:0;width:46%;border-radius:3px;background:#fff}
.foot .pb{width:58px;height:58px;border-radius:50%;background:#fff;display:flex;align-items:center;justify-content:center}
`, `
${statusBar('#fff')}
<div class="hd"><img src="${cover('golden-hour')}"><div><b>Golden Hour Drive</b><span>Lumenvale</span></div><div style="margin-left:auto">${I.dots('#fff')}</div></div>
<div class="lines">
<p class="past">The road was long, the map was gone,</p>
<p class="past">we sang the parts we got wrong</p>
<p class="now">We drove into the orange light,</p>
<p>the radio low, the windows down</p>
<p>and every song felt like a sign</p>
<p>that we were never turning round</p>
</div>
<div class="foot"><div class="pb">${I.pause('#0E0E10', 24)}</div><div class="bar"><i></i></div><span style="font-weight:700;font-size:13px">1:42</span></div>
${homeIndicator('#fff')}`),
};

// ------------------------------------------------------------- 4 library
const pl = (c, t, s, dl) => `<div class="pl"><img class="cv" src="${cover(c)}"><div style="flex:1"><b>${t}</b><span>${dl ? I.dl() + ' ' : ''}${s}</span></div>${I.dots('#B5B5BB')}</div>`;
SCREENS.library = {
  out: OUT('library'),
  html: () => page(CSS + `
.ttl{position:absolute;top:64px;left:20px;font-weight:800;font-size:32px;letter-spacing:-1px}
.add{position:absolute;top:66px;right:20px;width:42px;height:42px;border-radius:50%;background:var(--ink);display:flex;align-items:center;justify-content:center}
.chips{position:absolute;top:122px;left:20px;right:0;display:flex;gap:8px}
.off{position:absolute;top:174px;left:20px;right:20px;height:76px;border-radius:22px;background:#E3F7E8;display:flex;align-items:center;gap:12px;padding:0 16px}
.off b{display:block;font-size:15.5px;font-weight:800}
.off span{font-size:12.5px;color:#4F7A5E;font-weight:600}
.off .sw{margin-left:auto;width:50px;height:30px;border-radius:999px;background:#2FBF71;position:relative}
.off .sw:after{content:'';position:absolute;right:3px;top:3px;width:24px;height:24px;border-radius:50%;background:#fff}
.list{position:absolute;top:266px;left:20px;right:20px}
.pl{display:flex;align-items:center;gap:14px;height:76px}
.pl img{width:62px;height:62px;border-radius:14px}
.pl b{display:block;font-size:16px;font-weight:800;letter-spacing:-.2px}
.pl span{display:flex;align-items:center;gap:5px;font-size:13px;color:var(--muted);font-weight:600}
`, `
${statusBar()}
<div class="ttl">Your library</div>
<div class="add"><svg width="18" height="18" viewBox="0 0 20 20"><path d="M10 3v14M3 10h14" stroke="#fff" stroke-width="2.6" stroke-linecap="round"/></svg></div>
<div class="chips"><div class="chip on">Playlists</div><div class="chip">Albums</div><div class="chip">Artists</div><div class="chip">Downloaded</div></div>
<div class="off"><svg width="34" height="34" viewBox="0 0 24 24"><circle cx="12" cy="12" r="11" fill="#2FBF71"/><path d="M12 6.5v8M8.3 11.2 12 14.9l3.7-3.7M7.5 17.5h9" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg><div><b>Offline mode</b><span>148 songs saved on this phone</span></div><div class="sw"></div></div>
<div class="list">
${pl('golden-hour', 'Road Trip Summer', 'Playlist · 42 songs', true)}
${pl('leaf-focus', 'Deep Focus', 'Playlist · 58 songs', true)}
${pl('pulse', 'Leg Day', 'Playlist · 30 songs', true)}
${pl('moon-sleep', 'Lights Out', 'Playlist · 24 songs', false)}
${pl('bauhaus', 'Sunday Jazz', 'Playlist · 36 songs', false)}
${pl('vinyl', 'Classics, Remastered', 'Album · Juniper Static', false)}
</div>
${mini('golden-hour', 'Golden Hour Drive', 'Lumenvale')}
${tabs('Library')}
${homeIndicator()}`),
};

// ------------------------------------------------------------- 5 moods
const tile = (c, t, s, bg) => `<div class="tl" style="background:${bg}"><b>${t}</b><span>${s}</span><img class="cv" src="${cover(c)}"></div>`;
SCREENS.moods = {
  out: OUT('moods'),
  html: () => page(CSS + `
.ttl{position:absolute;top:64px;left:20px;font-weight:800;font-size:32px;letter-spacing:-1px}
.sub{position:absolute;top:106px;left:20px;font-weight:600;font-size:14.5px;color:var(--muted)}
.grid{position:absolute;top:146px;left:16px;right:16px;display:grid;grid-template-columns:1fr 1fr;gap:12px}
.tl{height:150px;border-radius:24px;padding:16px;position:relative;overflow:hidden}
.tl b{display:block;font-size:19px;font-weight:800;letter-spacing:-.4px}
.tl span{font-size:12.5px;font-weight:700;opacity:.7}
.tl img{position:absolute;right:-14px;bottom:-14px;width:92px;height:92px;border-radius:18px;transform:rotate(-12deg);box-shadow:0 8px 18px rgba(0,0,0,.18)}
`, `
${statusBar()}
<div class="ttl">Moods</div>
<div class="sub">Pick a feeling. We'll pick the songs.</div>
<div class="grid">
${tile('dream-blobs', 'Chill', '8 mixes', '#EDE9FF')}
${tile('leaf-focus', 'Focus', '6 mixes', '#E3F7E8')}
${tile('pulse', 'Workout', '9 mixes', '#FFE5DA')}
${tile('moon-sleep', 'Sleep', '5 mixes', '#E2E6FF')}
${tile('golden-hour', 'Road trip', '7 mixes', '#FFF1D2')}
${tile('ocean', 'Rainy day', '4 mixes', '#E0F0FF')}
${tile('night-drive', 'Late night', '6 mixes', '#F1E3FF')}
${tile('bauhaus', 'Cooking', '3 mixes', '#FFF4CC')}
</div>
${tabs('Search')}
${homeIndicator()}`),
};

module.exports = { SCREENS };
