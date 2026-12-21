// Tapveil demo screens: the home screen with the shield, the streaming list, the list of
// locations and a speed test. Every name, place, time and speed on them is made up, the
// streaming rows are kinds of show rather than real services, and the icons, flags,
// shield and gauge are drawn here.
//
// Board 1 shows the home screen on a 3D phone turned far back, so its parts sit where the
// reference's do under that turn: the label, the three switches, the shield and the
// first list rows were placed by mapping the reference board's pixels back onto the
// screen (the phone's fitted pose gives the mapping). Boards 3 and 4 show the streaming
// list and the locations on flat phones, with each row at the reference row's height.
const path = require('path');
const { statusBar, homeIndicator, page, ROOT } = require('./common');
const OUT = (n) => path.resolve(ROOT, 'public/data/projects', `tapveil-vpn-screen-${n}.jpg`);

const CSS = `
body{font-family:'Inter Tight',sans-serif;color:#fff}
.abs{position:absolute}
.spark{position:absolute}
.disc{position:relative;flex:none;border-radius:50%;display:flex;align-items:center;justify-content:center}
`;

// a four-point sparkle, centred on (x, y), s wide
const spark = (x, y, s, o = 0.9, c = '#FFFFFF') => `<svg class="spark" style="left:${x - s / 2}px;top:${y - s / 2}px" width="${s}" height="${s}" viewBox="0 0 24 24"><path d="M12 0C12.9 7.6 16.4 11.1 24 12C16.4 12.9 12.9 16.4 12 24C11.1 16.4 7.6 12.9 0 12C7.6 11.1 11.1 7.6 12 0Z" fill="${c}" fill-opacity="${o}"/></svg>`;

// round flags (a few simple ones), d wide
const FLAG = {
  germany: '<rect width="30" height="10" fill="#1A1A1A"/><rect y="10" width="30" height="10" fill="#DD1F26"/><rect y="20" width="30" height="10" fill="#FFCE00"/>',
  japan: '<rect width="30" height="30" fill="#FFFFFF"/><circle cx="15" cy="15" r="7" fill="#C8102E"/>',
  sweden: '<rect width="30" height="30" fill="#0A5BA8"/><rect x="8" width="5" height="30" fill="#FECC02"/><rect y="12.5" width="30" height="5" fill="#FECC02"/>',
  france: '<rect width="10" height="30" fill="#1F3F9A"/><rect x="10" width="10" height="30" fill="#FFFFFF"/><rect x="20" width="10" height="30" fill="#E1242C"/>',
  netherlands: '<rect width="30" height="10" fill="#C3272B"/><rect y="10" width="30" height="10" fill="#FFFFFF"/><rect y="20" width="30" height="10" fill="#1E4A98"/>',
  italy: '<rect width="10" height="30" fill="#1C9B48"/><rect x="10" width="10" height="30" fill="#FFFFFF"/><rect x="20" width="10" height="30" fill="#D52B32"/>',
};
const flag = (k, d) => `<svg width="${d}" height="${d}" viewBox="0 0 30 30" style="border-radius:50%;flex:none;box-shadow:0 0 0 1px rgba(255,255,255,.18)"><defs><clipPath id="c${k}${d}"><circle cx="15" cy="15" r="15"/></clipPath></defs><g clip-path="url(#c${k}${d})">${FLAG[k]}</g></svg>`;

// line icons, drawn on a 24 grid
const ICON = {
  lock: (c) => `<svg width="20" height="20" viewBox="0 0 24 24"><rect x="5" y="10.5" width="14" height="10" rx="2.6" fill="${c}"/><path d="M8.2 10.5V8a3.8 3.8 0 0 1 7.6 0v2.5" fill="none" stroke="${c}" stroke-width="2.4"/></svg>`,
  route: (c) => `<svg width="20" height="20" viewBox="0 0 24 24"><circle cx="6" cy="18" r="2.6" fill="${c}"/><circle cx="18" cy="6" r="2.6" fill="${c}"/><path d="M8.5 18H15a3.2 3.2 0 0 0 0-6.4H9a3.2 3.2 0 0 1 0-6.4h6.5" fill="none" stroke="${c}" stroke-width="2.2" stroke-linecap="round"/></svg>`,
  eye: (c) => `<svg width="21" height="21" viewBox="0 0 24 24"><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" fill="none" stroke="${c}" stroke-width="2.2" stroke-linejoin="round"/><circle cx="12" cy="12" r="3" fill="${c}"/><path d="M4 20L20 4" stroke="${c}" stroke-width="2.2" stroke-linecap="round"/></svg>`,
  globe: (c, s = 18) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" fill="none" stroke="${c}" stroke-width="2"/><path d="M3 12h18M12 3c2.6 2.6 3.8 5.6 3.8 9s-1.2 6.4-3.8 9c-2.6-2.6-3.8-5.6-3.8-9S9.4 5.6 12 3z" fill="none" stroke="${c}" stroke-width="2"/></svg>`,
  chev: (c) => `<svg width="10" height="16" viewBox="0 0 10 16"><path d="M2 2l6 6-6 6" fill="none" stroke="${c}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  back: (c) => `<svg width="12" height="20" viewBox="0 0 12 20"><path d="M10 2L2 10l8 8" fill="none" stroke="${c}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  search: (c) => `<svg width="18" height="18" viewBox="0 0 24 24"><circle cx="10.5" cy="10.5" r="6.8" fill="none" stroke="${c}" stroke-width="2.6"/><path d="M15.6 15.6L21 21" stroke="${c}" stroke-width="2.8" stroke-linecap="round"/></svg>`,
  play: (c) => `<svg width="32" height="32" viewBox="0 0 32 32"><circle cx="16" cy="16" r="14.4" fill="none" stroke="${c}" stroke-width="2.2"/><path d="M13 10.5v11l9-5.5z" fill="none" stroke="${c}" stroke-width="2.2" stroke-linejoin="round"/></svg>`,
  home: (c) => `<svg width="24" height="24" viewBox="0 0 24 24"><path d="M4.5 10.5L12 4.5l7.5 6V19a1.5 1.5 0 0 1-1.5 1.5H6A1.5 1.5 0 0 1 4.5 19z" fill="none" stroke="${c}" stroke-width="2.1" stroke-linejoin="round"/></svg>`,
  pin: (c) => `<svg width="24" height="24" viewBox="0 0 24 24"><path d="M12 21s-6.5-6.2-6.5-11.2a6.5 6.5 0 0 1 13 0C18.5 14.8 12 21 12 21z" fill="none" stroke="${c}" stroke-width="2.1"/><circle cx="12" cy="9.8" r="2.4" fill="${c}"/></svg>`,
  gauge: (c, s = 24) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24"><path d="M4 17a8 8 0 1 1 16 0" fill="none" stroke="${c}" stroke-width="2.1" stroke-linecap="round"/><path d="M12 17l4-5" stroke="${c}" stroke-width="2.1" stroke-linecap="round"/></svg>`,
  gear: (c) => `<svg width="24" height="24" viewBox="0 0 24 24"><circle cx="12" cy="12" r="3.2" fill="none" stroke="${c}" stroke-width="2.1"/><path d="M12 3v2.6M12 18.4V21M3 12h2.6M18.4 12H21M5.6 5.6l1.9 1.9M16.5 16.5l1.9 1.9M5.6 18.4l1.9-1.9M16.5 7.5l1.9-1.9" stroke="${c}" stroke-width="2.1" stroke-linecap="round"/></svg>`,
};

// The Tapveil mark: a shield with a veil's soft fold and a keyhole, the same shape the
// boards draw.
const SHIELD = (w, fill = '#FFFFFF', hole = '#4B2BD8') => `<svg width="${w}" height="${w * 1.12}" viewBox="0 0 100 112"><path d="M50 4C64 13 78 16 92 16V50C92 79 74 98 50 108C26 98 8 79 8 50V16C22 16 36 13 50 4Z" fill="${fill}"/><path d="M8 46C26 58 42 52 50 42C58 52 74 58 92 46" fill="none" stroke="${hole}" stroke-opacity=".18" stroke-width="5" stroke-linecap="round"/><circle cx="50" cy="62" r="9" fill="${hole}"/><path d="M45.5 66h9l3 18h-15z" fill="${hole}"/></svg>`;

const SCREENS = {};

// ------------------------------------------------------------------ 1 home (board 1)
// Positions in CSS px come from the reference board mapped through the fitted 3D pose:
// the label's middle at (196, 86), the switches at (70, 175), (200, 179) and (328, 188),
// the shield's disc round (212, 385), the caption at (207, 474), and the list's top
// edge at 550.
const SWITCHES = [
  { x: 70.5, y: 175.2, icon: ICON.lock, name: 'Kill switch', state: 'On' },
  { x: 199.6, y: 179.1, icon: ICON.route, name: 'Smart route', state: 'On' },
  { x: 327.5, y: 188.3, icon: ICON.eye, name: 'Tracker block', state: 'Off' },
];
// The screen's light follows the reference's: violet down the left edge, near black under the
// island, a teal blue across the middle and a brighter blue to the right. It is a cubic in x and
// y for each colour channel (terms 1, y, x, y², xy, x², y³, xy², x²y, x³ of x/402 and y/874),
// fitted to the reference screen's colour at 1314 points clear of every icon and word, read
// through the fitted 3D pose and corrected by what our own render does to the screen, with a
// light ridge so it stays smooth where the board hides the screen. Below the list's top edge,
// which covers it, it holds the last row.
const HOME_LIGHT = [[35.51, -29.14, 197.96], [18.66, 314.09, 174.69], [-99.55, 44.1, -438.48], [-34.9, -147.58, -293.39], [87.65, 116.48, 511.85], [35.53, -54.96, 194.22], [-83.9, -312.98, -347.13], [24.57, -84.61, 49.09], [117.14, 73.38, 226.22], [0.19, -28.46, -37.34]];
const paintHomeLight = () => `(() => {
  const C = ${JSON.stringify(HOME_LIGHT)};
  const g = document.querySelector('canvas.bg').getContext('2d'), img = g.createImageData(402, 874);
  for (let Y = 0; Y < 874; Y++) {
    const y = (Math.min(Y, 559) + 0.5) / 874;
    for (let X = 0; X < 402; X++) {
      const x = (X + 0.5) / 402, t = [1, y, x, y * y, x * y, x * x, y * y * y, x * y * y, x * x * y, x * x * x];
      for (let c = 0; c < 3; c++) {
        let v = 0;
        for (let k = 0; k < 10; k++) v += C[k][c] * t[k];
        img.data[(Y * 402 + X) * 4 + c] = Math.max(0, Math.min(255, Math.round(v)));
      }
      img.data[(Y * 402 + X) * 4 + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
})();`;
SCREENS.home = {
  out: OUT('home'),
  html: () => page(CSS + `
body{background:#03021C}
.bg{position:absolute;left:0;top:0;width:402px;height:874px}
.label{position:absolute;left:96px;width:200px;top:76px;text-align:center;font:800 16.5px/20px 'Inter Tight';letter-spacing:2.6px;color:#E9E6FF}
.sw{position:absolute;width:40px;height:40px;border-radius:50%;background:#EEEBFF;display:flex;align-items:center;justify-content:center;box-shadow:0 0 0 5px rgba(238,235,255,.14),0 6px 14px rgba(0,0,0,.35)}
.swl{position:absolute;width:120px;text-align:center;font:600 12.5px/15px 'Inter Tight';color:rgba(255,255,255,.9)}
.swl i{display:block;font-style:normal;font-weight:500;font-size:11px;color:rgba(255,255,255,.55)}
.emb{position:absolute;left:132px;top:305px;width:160px;height:160px;border-radius:50%;background:radial-gradient(circle at 38% 30%,#A0247A 0%,#6A1356 46%,#2C0631 100%);box-shadow:0 14px 34px rgba(0,0,0,.45),inset 0 0 0 3px rgba(255,255,255,.08)}
.cap{position:absolute;left:80px;width:254px;top:466px;text-align:center;font:600 12.5px/16px 'Inter Tight';color:rgba(220,226,255,.6)}
.panel{position:absolute;left:12px;right:12px;top:550px;height:360px;border-radius:24px;background:#F2F1FA}
.row{position:absolute;left:12px;right:12px;height:58px;border-radius:16px;background:#FFFFFF;display:flex;align-items:center;padding:0 14px;gap:12px;color:#17143A;box-shadow:0 1px 4px rgba(30,20,90,.06)}
.row b{font:700 15px/18px 'Inter Tight'}
.row small{display:block;font:500 12px/15px 'Inter Tight';color:#8C88A8;margin-top:1px}
.row .ms{margin-left:auto;font:600 13px/16px 'Inter Tight';color:#2BA36A}
.tabs{position:absolute;left:0;right:0;bottom:0;height:84px;background:#FFFFFF;border-top:1px solid #ECEAF5;display:flex;justify-content:space-around;padding-top:10px}
.tab{display:flex;flex-direction:column;align-items:center;gap:3px;font:600 10.5px/12px 'Inter Tight';color:#A6A3BF;width:70px}
.tab.on{color:#4B2BD8}
`, `
<canvas class="bg" width="402" height="874"></canvas>
<script>${paintHomeLight()}</script>
${statusBar('#FFFFFF')}
${spark(79, 93, 12, 0.75)}${spark(363, 128, 11, 0.6)}${spark(26, 250, 8, 0.5)}${spark(380, 300, 9, 0.45)}
<div class="label">PROTECTED</div>
${SWITCHES.map((s) => `<div class="sw" style="left:${s.x - 20}px;top:${s.y - 20}px">${s.icon('#4B2BD8')}</div><div class="swl" style="left:${s.x - 60}px;top:${s.y + 26}px">${s.name}<i>${s.state}</i></div>`).join('')}
<div class="emb"></div>
<div class="abs" style="left:136px;top:286px;filter:drop-shadow(0 10px 16px rgba(0,0,0,.45))">${SHIELD(104)}</div>
${spark(262, 300, 30, 1, '#FFD45C')}${spark(140, 290, 14, 0.85)}${spark(290, 420, 12, 0.7)}${spark(118, 440, 10, 0.6)}
<div class="cap">Tap the shield to connect</div>
<div class="panel"></div>
<div class="row" style="top:562px"><div class="disc" style="width:34px;height:34px;background:#E9E5FF">${ICON.globe('#4B2BD8')}</div><div><b>Fastest server</b><small>Picked for you</small></div><div class="ms">Auto</div>${ICON.chev('#B9B5D3')}</div>
<div class="row" style="top:628px">${flag('germany', 34)}<div><b>Frankfurt</b><small>Germany</small></div><div class="ms">21 ms</div>${ICON.chev('#B9B5D3')}</div>
<div class="row" style="top:694px">${flag('japan', 34)}<div><b>Tokyo</b><small>Japan</small></div><div class="ms">48 ms</div>${ICON.chev('#B9B5D3')}</div>
<nav class="tabs"><div class="tab on">${ICON.home('#4B2BD8')}Home</div><div class="tab">${ICON.pin('#A6A3BF')}Locations</div><div class="tab">${ICON.gauge('#A6A3BF')}Speed</div><div class="tab">${ICON.gear('#A6A3BF')}Settings</div></nav>
${homeIndicator('#17143A')}
`),
};

// ------------------------------------------------------------------ 2 streaming (board 3)
// Board 3 shows this list under a phone cut by the board's top: rows 3 to 9 show, with
// their middles at 374.7 + 68.6 n, the logos 31 px wide at x 26, the names at x 72.5
// and the round checks at x 362.
const SHOW_KINDS = [
  { name: 'Movie nights', bg: 'linear-gradient(140deg,#FF5A5F,#C41D4B)', glyph: '<rect x="6" y="7" width="12" height="10" rx="1.6" fill="none" stroke="#fff" stroke-width="2"/><path d="M6 10.5h12M9 7v10M15 7v10" stroke="#fff" stroke-width="1.6"/>' },
  { name: 'Kids cartoons', bg: 'linear-gradient(140deg,#FFC94A,#F08A1C)', glyph: '<path d="M12 5.5l1.9 4 4.4.5-3.3 3 .9 4.3-3.9-2.2-3.9 2.2.9-4.3-3.3-3 4.4-.5z" fill="#fff"/>' },
  { name: 'Live sports', bg: 'linear-gradient(140deg,#3DDC84,#0E9F5A)', glyph: '<circle cx="12" cy="12" r="6.4" fill="none" stroke="#fff" stroke-width="2"/><path d="M12 8.6l2.6 1.9-1 3h-3.2l-1-3z" fill="#fff"/>' },
  { name: 'Music videos', bg: 'linear-gradient(140deg,#FF6FD8,#B0179E)', glyph: '<path d="M10 16.2V7.4l7-1.6v8.6" fill="none" stroke="#fff" stroke-width="2"/><circle cx="8.3" cy="16.4" r="2.2" fill="#fff"/><circle cx="15.3" cy="14.8" r="2.2" fill="#fff"/>' },
  { name: 'Nature docs', bg: 'linear-gradient(140deg,#4FD1C5,#1B8A86)', glyph: '<path d="M6.5 17c0-6 4-10 11-10.5-.2 7-4.4 10.5-10 10.5z" fill="#fff"/><path d="M7.5 16.5c2.4-3 4.6-5 7.6-6.6" stroke="#1B8A86" stroke-width="1.4" fill="none" stroke-linecap="round"/>' },
  { name: 'Late shows', bg: 'linear-gradient(140deg,#7C7CFF,#3A2FD0)', glyph: '<path d="M14.6 5.8a6.6 6.6 0 1 0 3.6 11.4A7.4 7.4 0 0 1 14.6 5.8z" fill="#fff"/>' },
  { name: 'Anime club', bg: 'linear-gradient(140deg,#FF8A5B,#E0405A)', glyph: '<path d="M12 4.8l1.3 5.9 5.9 1.3-5.9 1.3-1.3 5.9-1.3-5.9-5.9-1.3 5.9-1.3z" fill="#fff"/>' },
  { name: 'Cooking shows', bg: 'linear-gradient(140deg,#F7D046,#D99B12)', glyph: '<path d="M5.5 11.5h13v2a5 5 0 0 1-5 5h-3a5 5 0 0 1-5-5z" fill="#fff"/><path d="M18.5 12.5H21M9 9c0-1.2 1-1.4 1-2.6M13 9c0-1.2 1-1.4 1-2.6" stroke="#fff" stroke-width="1.6" stroke-linecap="round" fill="none"/>' },
  { name: 'World news', bg: 'linear-gradient(140deg,#5AA8FF,#1F5FD6)', glyph: '<circle cx="12" cy="12" r="6.4" fill="none" stroke="#fff" stroke-width="1.9"/><path d="M5.6 12h12.8M12 5.6c1.8 1.8 2.6 4 2.6 6.4s-.8 4.6-2.6 6.4c-1.8-1.8-2.6-4-2.6-6.4s.8-4.6 2.6-6.4z" fill="none" stroke="#fff" stroke-width="1.6"/>' },
];
SCREENS.streaming = {
  out: OUT('streaming'),
  html: () => page(CSS + `
body{background:#0E0033}
h1{position:absolute;left:22px;top:66px;margin:0;font:800 30px/34px 'Inter Tight';letter-spacing:-.6px}
.sub{position:absolute;left:22px;top:104px;font:500 14px/18px 'Inter Tight';color:rgba(220,214,255,.6)}
.find{position:absolute;left:16px;right:16px;top:140px;height:44px;border-radius:14px;background:rgba(255,255,255,.08);display:flex;align-items:center;gap:10px;padding:0 14px;font:500 15px/18px 'Inter Tight';color:rgba(230,226,255,.55)}
.kind{position:absolute;left:0;right:0;height:56px}
.kind .logo{position:absolute;left:26px;top:12.5px;width:31px;height:31px;border-radius:50%;display:flex;align-items:center;justify-content:center;box-shadow:0 0 0 1.5px rgba(255,255,255,.85)}
.kind .nm{position:absolute;left:72.5px;top:18px;font:600 15.5px/20px 'Inter Tight';color:#FFFFFF;letter-spacing:-.1px}
.kind .tick{position:absolute;left:362.5px;top:20.5px;width:15px;height:15px;border-radius:50%;border:1.7px solid rgba(255,255,255,.82)}
`, `
${statusBar('#FFFFFF')}
<h1>Streaming</h1>
<div class="sub">Pick what you watch, we pick the route</div>
<div class="find">${ICON.search('rgba(230,226,255,.55)')}Search shows and apps</div>
${SHOW_KINDS.map((k, i) => `<div class="kind" style="top:${(237.5 + 68.6 * i - 28).toFixed(1)}px"><div class="logo" style="background:${k.bg}"><svg width="20" height="20" viewBox="0 0 24 24">${k.glyph}</svg></div><div class="nm">${k.name}</div><div class="tick"></div></div>`).join('')}
${homeIndicator('#FFFFFF')}
`),
};

// ------------------------------------------------------------------ 3 locations (board 4)
// The header and rows sit where the reference's do on board 4's phone: the round play
// button at (41, 72), the title's middle at 112, the pill from 136 to 175, the search at
// 210, the header's foot at 242, the sections at 284 and 562 and the rows at 352, 422
// and 492, then every 70 px.
const REGIONS = ['Europe', 'Asia Pacific', 'The Americas', 'Africa', 'Middle East'];
SCREENS.locations = {
  out: OUT('locations'),
  html: () => page(CSS + `
body{background:linear-gradient(180deg,#26007A 0%,#1C0162 22%,#160048 48%,#150140 100%)}
.head{position:absolute;left:0;right:0;top:0;height:242px;background:linear-gradient(90deg,#8C06E8 0%,#7A04C2 38%,#5E0274 100%)}
.play{position:absolute;left:25px;top:56.5px}
.title{position:absolute;left:0;right:0;top:98px;text-align:center;font:800 22px/28px 'Inter Tight';letter-spacing:-.3px}
.pill{position:absolute;left:53px;right:53px;top:136.5px;height:39px;border-radius:20px;background:#7B46F2;display:flex;align-items:center;justify-content:center;font:700 15px/18px 'Inter Tight';box-shadow:inset 0 1px 0 rgba(255,255,255,.25)}
.find{position:absolute;left:25px;top:200px;display:flex;align-items:center;gap:9px;font:500 15.5px/20px 'Inter Tight';color:rgba(255,236,255,.78)}
.sec{position:absolute;left:25px;display:flex;align-items:center;gap:14px;font:italic 800 18px/22px 'Inter Tight';letter-spacing:-.2px}
.sec i{display:block;width:28px;height:3.5px;border-radius:2px;background:#FFFFFF}
.loc{position:absolute;left:23px;right:20px;height:40px;display:flex;align-items:center;gap:13px;font:600 18px/22px 'Inter Tight'}
.loc .ms{margin-left:auto;font:600 13px/16px 'Inter Tight';color:rgba(214,206,255,.6)}
.loc .disc{width:31.5px;height:31.5px;background:rgba(255,255,255,.12)}
`, `
<div class="head"></div>
${statusBar('#FFFFFF')}
<div class="play">${ICON.play('#FFFFFF')}</div>
<div class="title">Choose a location</div>
<div class="pill">Fastest server for you</div>
<div class="find">${ICON.search('rgba(255,236,255,.85)')}Search countries</div>
<div class="sec" style="top:273.5px"><i></i>Favourites</div>
<div class="loc" style="top:332.3px">${flag('germany', 31.5)}Germany<span class="ms">21 ms</span></div>
<div class="loc" style="top:401.6px">${flag('sweden', 31.5)}Sweden<span class="ms">34 ms</span></div>
<div class="loc" style="top:471.9px">${flag('japan', 31.5)}Japan<span class="ms">48 ms</span></div>
<div class="sec" style="top:551.2px"><i></i>All regions</div>
${REGIONS.map((r, i) => `<div class="loc" style="top:${(608.9 + 70.2 * i).toFixed(1)}px"><div class="disc">${ICON.globe('#E4DEFF', 19)}</div>${r}<span class="ms">${ICON.chev('rgba(214,206,255,.6)')}</span></div>`).join('')}
${homeIndicator('#FFFFFF')}
`),
};

// ------------------------------------------------------------------ 4 speed test (board 5)
// A half-ring gauge with the speed, the two figures under it and the server card.
const arc = (r, share) => {
  const a0 = Math.PI, a1 = Math.PI + Math.PI * share;
  const p = (a) => `${(150 + r * Math.cos(a)).toFixed(1)} ${(150 + r * Math.sin(a)).toFixed(1)}`;
  return `M${p(a0)} A${r} ${r} 0 ${share > 1 ? 1 : 0} 1 ${p(a1)}`;
};
SCREENS.speed = {
  out: OUT('speed'),
  html: () => page(CSS + `
body{background:linear-gradient(180deg,#1A0670 0%,#13034F 45%,#0E0233 100%)}
h1{position:absolute;left:0;right:0;top:70px;margin:0;text-align:center;font:800 20px/26px 'Inter Tight'}
.gauge{position:absolute;left:51px;top:130px;width:300px;height:170px}
.big{position:absolute;left:0;right:0;top:218px;text-align:center;font:800 56px/60px 'Inter Tight';letter-spacing:-2px}
.unit{position:absolute;left:0;right:0;top:280px;text-align:center;font:600 15px/18px 'Inter Tight';color:rgba(214,206,255,.65)}
.figs{position:absolute;left:20px;right:20px;top:336px;display:flex;gap:12px}
.fig{flex:1;height:92px;border-radius:20px;background:rgba(255,255,255,.07);padding:14px 16px}
.fig small{display:flex;align-items:center;gap:7px;font:600 13px/16px 'Inter Tight';color:rgba(214,206,255,.7)}
.fig b{display:block;margin-top:10px;font:800 26px/30px 'Inter Tight';letter-spacing:-.6px}
.fig b span{font-size:14px;font-weight:600;color:rgba(214,206,255,.65);letter-spacing:0}
.srv{position:absolute;left:20px;right:20px;top:446px;height:72px;border-radius:20px;background:rgba(255,255,255,.07);display:flex;align-items:center;gap:13px;padding:0 16px;font:700 16px/20px 'Inter Tight'}
.srv small{display:block;font:500 13px/16px 'Inter Tight';color:rgba(214,206,255,.6);margin-top:2px}
.go{position:absolute;left:20px;right:20px;top:540px;height:58px;border-radius:29px;background:linear-gradient(90deg,#5B2BF2,#8A3CF6);display:flex;align-items:center;justify-content:center;font:800 17px/20px 'Inter Tight';box-shadow:0 10px 24px rgba(91,43,242,.45)}
.hist{position:absolute;left:20px;right:20px;top:622px;font:700 15px/18px 'Inter Tight'}
.hrow{position:absolute;left:20px;right:20px;height:50px;border-bottom:1px solid rgba(255,255,255,.08);display:flex;align-items:center;font:600 14px/18px 'Inter Tight';color:rgba(255,255,255,.88)}
.hrow span{margin-left:auto;color:rgba(214,206,255,.6);font-weight:500}
`, `
${statusBar('#FFFFFF')}
<h1>Speed test</h1>
<svg class="gauge" viewBox="0 8 300 170"><defs><linearGradient id="g" x1="0" x2="1"><stop offset="0" stop-color="#4FD1FF"/><stop offset="1" stop-color="#9B5CFF"/></linearGradient></defs>
<path d="${arc(128, 1)}" fill="none" stroke="rgba(255,255,255,.1)" stroke-width="22" stroke-linecap="round"/>
<path d="${arc(128, 0.78)}" fill="none" stroke="url(#g)" stroke-width="22" stroke-linecap="round"/></svg>
<div class="big">312</div><div class="unit">Mbps download</div>
<div class="figs"><div class="fig"><small>${ICON.gauge('#4FD1FF', 16)}Upload</small><b>96 <span>Mbps</span></b></div><div class="fig"><small>${ICON.route('#9B5CFF').replace(/width="20" height="20"/, 'width="16" height="16"')}Ping</small><b>18 <span>ms</span></b></div></div>
<div class="srv">${flag('netherlands', 36)}<div>Amsterdam<small>Netherlands · 2,140 km away</small></div></div>
<div class="go">Test again</div>
<div class="hist">Earlier today</div>
<div class="hrow" style="top:648px">Paris<span>287 Mbps</span></div>
<div class="hrow" style="top:698px">Milan<span>264 Mbps</span></div>
<div class="hrow" style="top:748px">Frankfurt<span>301 Mbps</span></div>
${homeIndicator('#FFFFFF')}
`),
};

module.exports = { SCREENS, SHIELD };
