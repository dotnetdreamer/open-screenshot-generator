// Jetpeek demo screens: a flight tracker on a night-blue theme. The airline (Auroline), its
// flight numbers, times, gates and seats are made up; the airports are real codes used as
// sample data. The map is drawn here: no map tiles, and its coasts are invented.
const path = require('path');
const { statusBar, homeIndicator, page, ROOT } = require('./common');
const OUT = (n) => path.resolve(ROOT, 'public/data/projects', `jetpeek-screen-${n}.jpg`);

const NAVY = '#0A1330', DEEP = '#060B1E', BLUE = '#2F7BFF', SKY = '#6CB6FF', GREEN = '#22C55E', AMBER = '#F5A524';
const INK = '#0B1430', MUTED = '#7C89A8', LINE = '#E6EBF5', CARD = '#111B3D';

// Our own airliner seen from above, nose to the right (also drawn in templates/jetpeek.mjs).
const PLANE = 'M97 50C97 47.2 93 45.5 88 45.5L62 45.5L38 9L31 9L46 45.5L20 45.5L9 32L5 32L9 46L4 50L9 54L5 68L9 68L20 54.5L46 54.5L31 91L38 91L62 54.5L88 54.5C93 54.5 97 52.8 97 50Z';
const plane = (fill, size, rot = 0) => `<svg width="${size}" height="${size}" viewBox="0 0 100 100" style="transform:rotate(${rot}deg)"><path d="${PLANE}" fill="${fill}"/></svg>`;

const I = {
  back: (c) => `<svg width="20" height="20" viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7" fill="none" stroke="${c}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  layers: (c) => `<svg width="20" height="20" viewBox="0 0 24 24"><path d="M12 3l9 5-9 5-9-5 9-5z" fill="none" stroke="${c}" stroke-width="2" stroke-linejoin="round"/><path d="M3 13l9 5 9-5" fill="none" stroke="${c}" stroke-width="2" stroke-linejoin="round"/></svg>`,
  share: (c) => `<svg width="20" height="20" viewBox="0 0 24 24"><path d="M12 3v12M7 8l5-5 5 5" fill="none" stroke="${c}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/><path d="M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6" fill="none" stroke="${c}" stroke-width="2.2" stroke-linecap="round"/></svg>`,
  bookmark: (c) => `<svg width="20" height="20" viewBox="0 0 24 24"><path d="M6 3.5h12v17l-6-4-6 4z" fill="none" stroke="${c}" stroke-width="2.2" stroke-linejoin="round"/></svg>`,
  clock: (c) => `<svg width="18" height="18" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" fill="none" stroke="${c}" stroke-width="2.2"/><path d="M12 7v5l3.5 2" fill="none" stroke="${c}" stroke-width="2.2" stroke-linecap="round"/></svg>`,
  gate: (c) => `<svg width="18" height="18" viewBox="0 0 24 24"><path d="M5 21V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16" fill="none" stroke="${c}" stroke-width="2.2"/><path d="M3 21h18" stroke="${c}" stroke-width="2.2" stroke-linecap="round"/><circle cx="15" cy="12.5" r="1.4" fill="${c}"/></svg>`,
  seat: (c) => `<svg width="18" height="18" viewBox="0 0 24 24"><path d="M7 4v9a2 2 0 0 0 2 2h7l2 5" fill="none" stroke="${c}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/><path d="M10 15v5" stroke="${c}" stroke-width="2.2" stroke-linecap="round"/></svg>`,
  bag: (c) => `<svg width="18" height="18" viewBox="0 0 24 24"><rect x="5" y="7" width="14" height="13" rx="2.5" fill="none" stroke="${c}" stroke-width="2.2"/><path d="M9 7V4.5h6V7M9 11v5M15 11v5" fill="none" stroke="${c}" stroke-width="2.2" stroke-linecap="round"/></svg>`,
  bell: (c) => `<svg width="18" height="18" viewBox="0 0 24 24"><path d="M12 3.5a6 6 0 0 0-6 6v3.6L4.5 16v1h15v-1L18 13.1V9.5a6 6 0 0 0-6-6z" fill="${c}"/><path d="M9.8 19a2.3 2.3 0 0 0 4.4 0" fill="none" stroke="${c}" stroke-width="2" stroke-linecap="round"/></svg>`,
  plus: (c) => `<svg width="20" height="20" viewBox="0 0 20 20"><path d="M10 3.5v13M3.5 10h13" stroke="${c}" stroke-width="2.8" stroke-linecap="round"/></svg>`,
  lock: (c) => `<svg width="14" height="18" viewBox="0 0 14 18"><rect x="1" y="7.5" width="12" height="9.5" rx="2.4" fill="${c}"/><path d="M3.6 7.5V5a3.4 3.4 0 0 1 6.8 0v2.5" fill="none" stroke="${c}" stroke-width="2"/></svg>`,
  torch: '<svg width="22" height="22" viewBox="0 0 24 24"><path d="M8 3h8l-1 5H9z" fill="#fff"/><path d="M9 8h6v12a2 2 0 0 1-2 2h-2a2 2 0 0 1-2-2z" fill="#fff"/></svg>',
  camera: '<svg width="22" height="22" viewBox="0 0 24 24"><path d="M4 8a2 2 0 0 1 2-2h2l1.5-2h5L16 6h2a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z" fill="#fff"/><circle cx="12" cy="12.5" r="3.4" fill="#222"/></svg>',
};

// The made-up airline's mark: a sky blue disc with two swooshes, as on the 3D airliner's tail.
const logo = (s = 34) => `<svg width="${s}" height="${s}" viewBox="0 0 40 40"><defs><linearGradient id="lg${s}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#1D5BD8"/><stop offset="1" stop-color="#0B2A6B"/></linearGradient></defs><circle cx="20" cy="20" r="20" fill="url(#lg${s})"/><path d="M9 26c6-1 13-6 19-15" fill="none" stroke="#39A0FF" stroke-width="4" stroke-linecap="round"/><path d="M14 30c6-2 12-7 17-14" fill="none" stroke="#fff" stroke-width="3.4" stroke-linecap="round"/></svg>`;

// ------------------------------------------------------------------ map
// The route is one curve from the airport it left to the one it lands at; the plane sits at
// FLOWN of its length, turned along it.
const ROUTE = [[66, 452], [150, 340], [250, 258], [344, 176]];
const FLOWN = 0.56;
const bez = (t) => {
  const [a, b, c, d] = ROUTE, u = 1 - t;
  return [0, 1].map((k) => u * u * u * a[k] + 3 * u * u * t * b[k] + 3 * u * t * t * c[k] + t * t * t * d[k]);
};
const along = (() => {
  const pts = Array.from({ length: 401 }, (_, i) => bez(i / 400));
  const len = [0];
  for (let i = 1; i < pts.length; i++) len.push(len[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  const i = len.findIndex((l) => l >= FLOWN * len[len.length - 1]);
  const [x, y] = pts[i], [x2, y2] = pts[Math.min(i + 1, pts.length - 1)];
  return { x, y, deg: (Math.atan2(y2 - y, x2 - x) * 180) / Math.PI };
})();
const ROUTE_D = `M${ROUTE[0]} C${ROUTE[1]} ${ROUTE[2]} ${ROUTE[3]}`;
// Other flights nearby, faint: [x, y, heading in degrees].
const TRAFFIC = [[84, 236, 20], [318, 404, -150], [190, 158, 70], [352, 300, 110], [40, 330, -60], [262, 470, -20]];

// Invented coasts: a shore at the lower left (where the flight left) and one at the upper
// right (where it lands), with islands between, and the sea's depth lines.
const MAP_SVG = `
<svg width="402" height="874" viewBox="0 0 402 874" style="position:absolute;inset:0">
  <defs>
    <linearGradient id="sea" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#0E1D46"/><stop offset="1" stop-color="#081230"/></linearGradient>
    <linearGradient id="landG" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#1B3A5E"/><stop offset="1" stop-color="#15304F"/></linearGradient>
    <linearGradient id="flown" x1="0" y1="1" x2="1" y2="0"><stop offset="0" stop-color="#2F7BFF"/><stop offset="1" stop-color="#7FC4FF"/></linearGradient>
    <filter id="glow" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="5"/></filter>
    <pattern id="grid" width="58" height="58" patternUnits="userSpaceOnUse" patternTransform="rotate(-8)"><path d="M58 0H0V58" fill="none" stroke="#1A2B5C" stroke-width="1"/></pattern>
  </defs>
  <rect width="402" height="874" fill="url(#sea)"/>
  <rect width="402" height="874" fill="url(#grid)" opacity=".7"/>
  <g fill="none" stroke="#16295A" stroke-width="1.2">
    <path d="M-10 300 C60 280 90 330 150 320 C210 310 230 360 300 350 C350 344 380 380 412 372"/>
    <path d="M-10 250 C70 226 110 280 170 268 C230 256 260 300 320 292 C360 288 390 318 412 312"/>
    <path d="M-10 560 C50 540 90 580 150 566 C200 554 240 600 300 590 C350 582 380 610 412 606"/>
  </g>
  <path d="M-10 404 C18 398 40 420 62 414 C86 408 98 430 122 440 C148 450 158 478 146 502 C136 522 158 546 150 572 C140 600 110 610 92 640 C76 664 40 700 -10 704 Z" fill="url(#landG)" stroke="#2E5683" stroke-width="1.2"/>
  <path d="M-10 338 C10 332 24 344 36 338 C46 334 56 346 50 358 C44 370 18 376 -10 372 Z" fill="url(#landG)" stroke="#2E5683" stroke-width="1.2"/>
  <path d="M412 60 C380 70 362 96 330 98 C300 100 284 124 292 150 C300 176 330 178 336 204 C342 230 322 250 334 276 C346 300 380 300 412 296 Z" fill="url(#landG)" stroke="#2E5683" stroke-width="1.2"/>
  <path d="M248 196 C258 188 274 192 276 204 C278 216 262 224 252 218 C244 214 242 202 248 196 Z" fill="url(#landG)" stroke="#2E5683" stroke-width="1.2"/>
  <path d="M206 338 C212 332 224 334 224 344 C224 352 212 356 206 350 Z" fill="url(#landG)" stroke="#2E5683" stroke-width="1.2"/>
  <path d="M110 268 C118 260 132 264 130 276 C128 286 114 288 108 280 Z" fill="url(#landG)" stroke="#2E5683" stroke-width="1.2"/>
  <path d="M40 440 C60 446 76 462 100 462" fill="none" stroke="#2E5683" stroke-width="1" stroke-dasharray="3 4" opacity=".8"/>
  <path d="M352 140 C362 160 352 186 366 206" fill="none" stroke="#2E5683" stroke-width="1" stroke-dasharray="3 4" opacity=".8"/>
  ${TRAFFIC.map(([x, y, r]) => `<g transform="translate(${x} ${y}) rotate(${r}) translate(-9 -9) scale(0.18)" opacity=".42"><path d="${PLANE}" fill="#B8C8EA"/></g>`).join('')}
  <!-- the route: flown in glowing blue, still to fly in dashes -->
  <path d="${ROUTE_D}" fill="none" stroke="#FFFFFF" stroke-width="3" stroke-dasharray="2 9" stroke-linecap="round" opacity=".85"/>
  <path d="${ROUTE_D}" pathLength="100" stroke-dasharray="${FLOWN * 100} 100" fill="none" stroke="#2F7BFF" stroke-width="10" filter="url(#glow)" opacity=".85"/>
  <path d="${ROUTE_D}" pathLength="100" stroke-dasharray="${FLOWN * 100} 100" fill="none" stroke="url(#flown)" stroke-width="4.5" stroke-linecap="round"/>
  <circle cx="${ROUTE[0][0]}" cy="${ROUTE[0][1]}" r="7" fill="#fff"/><circle cx="${ROUTE[0][0]}" cy="${ROUTE[0][1]}" r="3.5" fill="${BLUE}"/>
  <circle cx="${ROUTE[3][0]}" cy="${ROUTE[3][1]}" r="7" fill="#fff"/><circle cx="${ROUTE[3][0]}" cy="${ROUTE[3][1]}" r="3.5" fill="${GREEN}"/>
</svg>`;

const MAP_CSS = `
body{background:${NAVY};color:#fff;font-family:'Inter Tight',sans-serif}
.tag{position:absolute;padding:5px 9px;border-radius:9px;background:rgba(6,11,30,.82);border:1px solid rgba(127,196,255,.28);font-weight:700;font-size:12.5px;letter-spacing:.3px}
.tag small{display:block;font-weight:600;font-size:10px;color:${SKY};letter-spacing:.2px;margin-top:1px}
.top{position:absolute;top:58px;left:16px;right:16px;display:flex;align-items:center;justify-content:space-between}
.round{width:44px;height:44px;border-radius:50%;background:rgba(10,19,48,.78);border:1px solid rgba(255,255,255,.14);display:flex;align-items:center;justify-content:center}
.pillbar{height:44px;padding:0 16px 0 8px;border-radius:22px;background:rgba(10,19,48,.78);border:1px solid rgba(255,255,255,.14);display:flex;align-items:center;gap:8px;font-weight:700;font-size:15px}
.live{display:inline-flex;align-items:center;gap:5px;font-size:11.5px;font-weight:800;color:${GREEN};letter-spacing:.4px}
.live i{width:7px;height:7px;border-radius:50%;background:${GREEN};box-shadow:0 0 0 3px rgba(34,197,94,.25)}
.me{position:absolute;width:0;height:0}
.me .ring{position:absolute;left:-34px;top:-34px;width:68px;height:68px;border-radius:50%;background:rgba(47,123,255,.22);border:1.5px solid rgba(127,196,255,.55)}
.me .dot{position:absolute;left:-21px;top:-21px;width:42px;height:42px;border-radius:50%;background:#fff;display:flex;align-items:center;justify-content:center;box-shadow:0 6px 18px rgba(0,0,0,.35)}
.sheet{position:absolute;left:0;right:0;bottom:0;height:356px;background:#fff;color:${INK};border-radius:30px 30px 0 0;padding:12px 20px 0;box-shadow:0 -12px 40px rgba(0,0,0,.35)}
.grab{width:40px;height:5px;border-radius:3px;background:#D5DCEA;margin:0 auto 14px}
.row{display:flex;align-items:center;gap:11px}
.fl b{display:block;font-size:18px;font-weight:800;letter-spacing:-.2px}
.fl span{font-size:12.5px;color:${MUTED};font-weight:600}
.ok{margin-left:auto;height:28px;padding:0 11px;border-radius:14px;background:#E6F8EE;color:#15803D;font-weight:800;font-size:12.5px;display:flex;align-items:center;gap:5px}
.ok i{width:7px;height:7px;border-radius:50%;background:${GREEN}}
.route{display:flex;align-items:center;margin-top:18px}
.end b{display:block;font-size:30px;font-weight:800;letter-spacing:-.6px;line-height:1}
.end span{font-size:12px;color:${MUTED};font-weight:600}
.end em{display:block;font-style:normal;font-size:14px;font-weight:700;margin-top:4px}
.end.r{text-align:right}
.track{flex:1;position:relative;height:30px;margin:0 12px}
.track .base{position:absolute;left:0;right:0;top:14px;height:3px;border-radius:2px;background:#E3E8F2}
.track .done{position:absolute;left:0;width:62%;top:14px;height:3px;border-radius:2px;background:linear-gradient(90deg,${BLUE},${SKY})}
.track .pl{position:absolute;left:62%;top:2px;margin-left:-14px;width:28px;height:28px;border-radius:50%;background:${BLUE};display:flex;align-items:center;justify-content:center;box-shadow:0 4px 10px rgba(47,123,255,.4)}
.tiles{display:flex;gap:9px;margin-top:18px}
.tile{flex:1;border-radius:16px;background:#F2F5FB;padding:10px 11px}
.tile small{display:block;font-size:11px;color:${MUTED};font-weight:700}
.tile b{display:block;font-size:16.5px;font-weight:800;margin-top:3px;letter-spacing:-.2px}
.acts{display:flex;gap:10px;margin-top:16px}
.btn{flex:1;height:50px;border-radius:25px;background:${BLUE};color:#fff;display:flex;align-items:center;justify-content:center;gap:8px;font-weight:800;font-size:15.5px}
.sq{width:50px;height:50px;border-radius:25px;background:#EEF3FF;display:flex;align-items:center;justify-content:center}
`;

const mapScreen = () => page(MAP_CSS, `
${MAP_SVG}
${statusBar('#FFFFFF')}
<div class="top">
  <div class="round">${I.back('#fff')}</div>
  <div class="pillbar">${logo(28)} Auroline 214 <span class="live"><i></i>LIVE</span></div>
  <div class="round">${I.layers('#fff')}</div>
</div>
<div class="tag" style="left:20px;top:468px">LIS<small>Lisbon</small></div>
<div class="tag" style="left:300px;top:118px">JFK<small>New York</small></div>
<div class="me" style="left:${along.x.toFixed(1)}px;top:${along.y.toFixed(1)}px"><div class="ring"></div><div class="dot">${plane(BLUE, 26, along.deg.toFixed(1))}</div></div>
<div class="sheet">
  <div class="grab"></div>
  <div class="row">${logo(40)}<div class="fl"><b>Auroline 214</b><span>Lisbon to New York</span></div><div class="ok"><i></i>On time</div></div>
  <div class="route">
    <div class="end"><b>LIS</b><span>Lisbon</span><em>10:40</em></div>
    <div class="track"><div class="base"></div><div class="done"></div><div class="pl">${plane('#fff', 17)}</div></div>
    <div class="end r"><b>JFK</b><span>New York</span><em>13:05</em></div>
  </div>
  <div class="tiles">
    <div class="tile"><small>Altitude</small><b>38,000 ft</b></div>
    <div class="tile"><small>Speed</small><b>870 km/h</b></div>
    <div class="tile"><small>Lands in</small><b>2h 48m</b></div>
  </div>
  <div class="acts"><div class="btn">${I.share('#fff')} Share live link</div><div class="sq">${I.bookmark(BLUE)}</div></div>
</div>
${homeIndicator('#0B1430')}`);

// ------------------------------------------------------------------ Lock Screen with the live activity
const LOCK_CSS = `
body{background:linear-gradient(180deg,#0C1B4D 0%,#132A6E 38%,#1B2F7A 60%,#0B1433 100%);color:#fff;font-family:'Inter Tight',sans-serif}
.stars{position:absolute;inset:0}
.when{position:absolute;top:222px;left:0;right:0;text-align:center}
.when .lk{display:flex;justify-content:center;margin-bottom:8px;opacity:.9}
.when .d{font-weight:600;font-size:19px;opacity:.92}
.when .t{font-weight:700;font-size:98px;line-height:1;letter-spacing:-2px;margin-top:2px}
.la{position:absolute;left:9px;right:9px;top:9px;border-radius:46px;background:#000;padding:15px 22px 18px;box-shadow:0 16px 40px rgba(0,0,0,.35)}
.la .h{display:flex;align-items:center;gap:9px;font-weight:700;font-size:15px}
.la .h .b{width:28px;height:28px;border-radius:9px;background:${BLUE};display:flex;align-items:center;justify-content:center}
.la .h span{margin-left:auto;color:#AFC2E8;font-weight:700;font-size:14px;letter-spacing:.3px}
.la .h .gap{width:118px;flex:none}
.la .mid{display:flex;align-items:flex-end;justify-content:space-between;margin-top:14px}
.la .left b{display:block;font-weight:800;font-size:34px;letter-spacing:-.8px;line-height:1}
.la .left small{display:block;margin-top:5px;color:${GREEN};font-weight:700;font-size:13.5px}
.la .right{text-align:right}
.la em{display:block;font-style:normal;color:#AFC2E8;font-weight:600;font-size:12.5px;margin-bottom:5px}
.la .right b{display:block;font-weight:800;font-size:24px;letter-spacing:-.3px;line-height:1}
.la .right small{display:block;margin-top:5px;color:#AFC2E8;font-weight:600;font-size:13px}
.prog{position:relative;height:30px;margin-top:14px}
.prog .base{position:absolute;left:6px;right:6px;top:13px;height:4px;border-radius:2px;background:rgba(255,255,255,.18)}
.prog .done{position:absolute;left:6px;width:58%;top:13px;height:4px;border-radius:2px;background:linear-gradient(90deg,#1FAE5B,${GREEN})}
.prog .a,.prog .z{position:absolute;top:9px;width:12px;height:12px;border-radius:50%}
.prog .a{left:0;background:${GREEN}}
.prog .z{right:0;border:2.5px solid rgba(255,255,255,.55)}
.prog .pl{position:absolute;left:58%;top:0;margin-left:-15px;width:30px;height:30px;border-radius:50%;background:#fff;display:flex;align-items:center;justify-content:center;box-shadow:0 0 0 4px rgba(34,197,94,.25)}
.note{position:absolute;left:12px;right:12px;border-radius:22px;background:rgba(255,255,255,.16);padding:13px 15px;display:flex;gap:11px;align-items:flex-start}
.note .ic{width:34px;height:34px;border-radius:9px;flex:none;overflow:hidden}
.note .tx{flex:1;font-size:13.5px;line-height:1.3}
.note .tx b{display:flex;justify-content:space-between;font-weight:700;font-size:14px}
.note .tx b span{font-weight:500;opacity:.7;font-size:12.5px}
.corner{position:absolute;bottom:46px;width:50px;height:50px;border-radius:50%;background:rgba(255,255,255,.16);display:flex;align-items:center;justify-content:center}
`;

const STARS = Array.from({ length: 60 }, (_, i) => {
  const x = (i * 97.3) % 402, y = (i * 53.7 + (i % 7) * 31) % 860, r = 0.5 + ((i * 13) % 10) / 12;
  return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${r.toFixed(2)}" fill="#fff" opacity="${(0.25 + ((i * 29) % 10) / 16).toFixed(2)}"/>`;
}).join('');

const lockScreen = () => page(LOCK_CSS, `
<svg class="stars" width="402" height="874">${STARS}</svg>
<div class="when"><div class="lk">${I.lock('#fff')}</div><div class="d">Friday, June 12</div><div class="t">9:41</div></div>
<div class="la">
  <div class="h"><div class="b">${plane('#fff', 18)}</div>In flight<div class="gap"></div><span>LIS to JFK</span></div>
  <div class="mid">
    <div class="left"><em>Auroline 214</em><b>2h 48m</b><small>Lands on time</small></div>
    <div class="right"><em>Lands at</em><b>13:05</b><small>Terminal 4</small></div>
  </div>
  <div class="prog"><div class="base"></div><div class="done"></div><div class="a"></div><div class="z"></div><div class="pl">${plane(BLUE, 19)}</div></div>
</div>
<div class="note" style="top:430px"><div class="ic">${logo(34)}</div><div class="tx"><b>Jetpeek <span>now</span></b>You are over the ocean. Wi-Fi on board is open until landing.</div></div>
<div class="note" style="top:516px;opacity:.85"><div class="ic">${logo(34)}</div><div class="tx"><b>Jetpeek <span>2h ago</span></b>Auroline 214 took off from Lisbon at 10:52.</div></div>
<div class="corner" style="left:46px">${I.torch}</div>
<div class="corner" style="right:46px">${I.camera}</div>
${homeIndicator('#FFFFFF')}`);

// ------------------------------------------------------------------ flight details with its alerts
const DETAIL_CSS = `
body{background:#F3F6FC;color:${INK};font-family:'Inter Tight',sans-serif}
.hd{position:absolute;top:56px;left:16px;right:16px;height:44px;display:flex;align-items:center;justify-content:space-between}
.hd .r{width:42px;height:42px;border-radius:50%;background:#fff;display:flex;align-items:center;justify-content:center;box-shadow:0 2px 8px rgba(11,20,48,.06)}
.hd b{font-weight:800;font-size:17px}
.hero{position:absolute;top:112px;left:16px;right:16px;border-radius:24px;background:linear-gradient(160deg,#13245A,#0A1330);color:#fff;padding:18px 18px 16px;overflow:hidden}
.hero .rt{display:flex;align-items:center;justify-content:space-between;margin-top:14px}
.hero .rt b{display:block;font-weight:800;font-size:34px;letter-spacing:-.8px;line-height:1}
.hero .rt span{font-size:12.5px;color:#AFC2E8;font-weight:600}
.hero .mid{flex:1;margin:0 12px;position:relative;height:24px}
.hero .mid i{position:absolute;left:0;right:0;top:11px;border-top:2px dashed rgba(255,255,255,.35)}
.hero .mid div{position:absolute;left:50%;top:0;margin-left:-12px}
.hero .top{display:flex;align-items:center;gap:9px;font-weight:700;font-size:15px}
.chip{margin-left:auto;height:26px;padding:0 10px;border-radius:13px;font-weight:800;font-size:12px;display:inline-flex;align-items:center;gap:5px}
.chip.amb{background:rgba(245,165,36,.18);color:#FFC861}
.grid4{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin-top:16px}
.grid4 div{background:rgba(255,255,255,.08);border-radius:14px;padding:8px 9px}
.grid4 small{display:block;font-size:10.5px;color:#AFC2E8;font-weight:700}
.grid4 b{display:block;font-size:17px;font-weight:800;margin-top:2px}
.grid4 .new b{color:#FFC861}
.lbl{position:absolute;left:22px;font-size:12px;font-weight:800;letter-spacing:1.2px;color:${MUTED}}
.tl{position:absolute;left:16px;right:16px;top:344px;background:#fff;border-radius:22px;padding:6px 16px;box-shadow:0 2px 10px rgba(11,20,48,.05)}
.ev{display:flex;gap:12px;padding:12px 0;border-bottom:1px solid ${LINE};position:relative}
.ev:last-child{border-bottom:none}
.ev .ic{width:36px;height:36px;border-radius:12px;display:flex;align-items:center;justify-content:center;flex:none}
.ev .tx{flex:1}
.ev .tx b{display:block;font-weight:800;font-size:15px}
.ev .tx span{font-size:12.5px;color:${MUTED};font-weight:600}
.ev em{font-style:normal;font-weight:700;font-size:13px;color:${MUTED}}
.al{position:absolute;left:16px;right:16px;top:696px;background:#fff;border-radius:22px;padding:14px 16px;box-shadow:0 2px 10px rgba(11,20,48,.05)}
.al .h{display:flex;align-items:center;gap:8px;font-weight:800;font-size:15px}
.al .tg{display:flex;gap:8px;margin-top:11px}
.al .tg div{flex:1;height:34px;border-radius:12px;background:#EEF3FF;color:${BLUE};font-weight:800;font-size:12.5px;display:flex;align-items:center;justify-content:center;gap:5px}
.al .tg i{width:14px;height:14px;border-radius:50%;background:${BLUE};display:inline-flex;align-items:center;justify-content:center}
`;

const ev = (bg, icon, title, sub, at) => `<div class="ev"><div class="ic" style="background:${bg}">${icon}</div><div class="tx"><b>${title}</b><span>${sub}</span></div><em>${at}</em></div>`;

const detailScreen = () => page(DETAIL_CSS, `
${statusBar(INK)}
<div class="hd"><div class="r">${I.back(INK)}</div><b>Flight details</b><div class="r">${I.share(INK)}</div></div>
<div class="hero">
  <div class="top">${logo(30)} Auroline 214<span class="chip amb">Gate changed</span></div>
  <div class="rt"><div><b>LIS</b><span>Lisbon, 10:40</span></div><div class="mid"><i></i><div>${plane('#fff', 24)}</div></div><div style="text-align:right"><b>JFK</b><span>New York, 13:05</span></div></div>
  <div class="grid4"><div><small>Terminal</small><b>1</b></div><div class="new"><small>Gate</small><b>B32</b></div><div><small>Seat</small><b>14A</b></div><div><small>Boards</small><b>10:10</b></div></div>
</div>
<div class="lbl" style="top:322px">TODAY</div>
<div class="tl">
  ${ev('#FFF4DF', I.gate(AMBER), 'Gate changed to B32', 'It was B28, a 6 min walk', '09:52')}
  ${ev('#E8F0FF', I.clock(BLUE), 'Boarding starts', 'Group 2 boards at 10:18', '10:10')}
  ${ev('#E8F0FF', plane(BLUE, 20, -30), 'Take off', 'Runway 21, on time', '10:40')}
  ${ev('#E6F8EE', plane('#16A34A', 20, 30), 'Landing in New York', 'Terminal 4, 2 min early', '13:05')}
  ${ev('#F1EEFF', I.bag('#7C5CFF'), 'Bags on belt 6', 'About 20 min after landing', '13:25')}
</div>
<div class="al"><div class="h">${I.bell(BLUE)} Alerts for this flight</div>
  <div class="tg">${['Gate', 'Delays', 'Boarding'].map((t) => `<div><i><svg width="9" height="9" viewBox="0 0 16 16"><path d="M3 8.4l3 3 7-7" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg></i>${t}</div>`).join('')}</div>
</div>
${homeIndicator(INK)}`);

// ------------------------------------------------------------------ trips
const TRIPS_CSS = `
body{background:${DEEP};color:#fff;font-family:'Inter Tight',sans-serif}
.hd{position:absolute;top:58px;left:20px;right:20px;display:flex;align-items:center;justify-content:space-between}
.hd h1{margin:0;font-weight:800;font-size:32px;letter-spacing:-.6px}
.hd .add{width:44px;height:44px;border-radius:50%;background:${BLUE};display:flex;align-items:center;justify-content:center;box-shadow:0 6px 16px rgba(47,123,255,.45)}
.seg{position:absolute;top:116px;left:20px;right:20px;height:40px;border-radius:20px;background:${CARD};display:flex;padding:4px}
.seg div{flex:1;border-radius:16px;display:flex;align-items:center;justify-content:center;font-weight:700;font-size:14px;color:#9AA8CC}
.seg .on{background:#fff;color:${INK}}
.list{position:absolute;top:172px;left:16px;right:16px;display:flex;flex-direction:column;gap:12px}
.pass{border-radius:22px;background:${CARD};padding:14px 16px 14px;position:relative;border:1px solid rgba(127,196,255,.12)}
.pass .t{display:flex;align-items:center;gap:9px;font-weight:700;font-size:14px}
.pass .t small{margin-left:auto;font-weight:700;font-size:12px;color:#9AA8CC}
.pass .r{display:flex;align-items:center;margin-top:12px}
.pass .r b{display:block;font-weight:800;font-size:28px;letter-spacing:-.6px;line-height:1}
.pass .r span{font-size:12px;color:#9AA8CC;font-weight:600}
.pass .r .m{flex:1;margin:0 10px;position:relative;height:22px}
.pass .r .m i{position:absolute;left:0;right:0;top:10px;border-top:2px dashed rgba(255,255,255,.25)}
.pass .r .m div{position:absolute;left:50%;top:0;margin-left:-11px}
.pass .f{display:flex;justify-content:space-between;align-items:center;margin-top:12px;padding-top:11px;border-top:1.5px dashed rgba(255,255,255,.14);font-size:12.5px;color:#9AA8CC;font-weight:600}
.pass .f b{color:#fff;font-weight:800}
.st{height:24px;padding:0 9px;border-radius:12px;font-weight:800;font-size:11.5px;display:inline-flex;align-items:center}
.st.g{background:rgba(34,197,94,.16);color:#4ADE80}
.st.b{background:rgba(47,123,255,.2);color:#8CC2FF}
.st.y{background:rgba(245,165,36,.18);color:#FFC861}
.pass::before,.pass::after{content:'';position:absolute;top:96px;width:16px;height:16px;border-radius:50%;background:${DEEP}}
.pass::before{left:-9px}.pass::after{right:-9px}
.tab{position:absolute;left:16px;right:16px;bottom:30px;height:64px;border-radius:32px;background:#111B3D;box-shadow:0 -18px 30px 10px ${DEEP};display:flex;align-items:center;justify-content:space-around;border:1px solid rgba(255,255,255,.08)}
.tab div{display:flex;flex-direction:column;align-items:center;gap:3px;font-size:10.5px;font-weight:700;color:#7D8AB0}
.tab .on{color:#fff}
`;

const pass = (date, flight, from, fromCity, to, toCity, dep, arr, status, cls, rot = 0) => `
<div class="pass">
  <div class="t">${logo(26)} ${flight}<small>${date}</small></div>
  <div class="r"><div><b>${from}</b><span>${fromCity}</span></div><div class="m"><i></i><div>${plane(SKY, 22, rot)}</div></div><div style="text-align:right"><b>${to}</b><span>${toCity}</span></div></div>
  <div class="f"><span>Departs <b>${dep}</b></span><span>Lands <b>${arr}</b></span><span class="st ${cls}">${status}</span></div>
</div>`;

const tripsScreen = () => page(TRIPS_CSS, `
${statusBar('#FFFFFF')}
<div class="hd"><h1>My trips</h1><div class="add">${I.plus('#fff')}</div></div>
<div class="seg"><div class="on">Upcoming</div><div>Past</div></div>
<div class="list">
  ${pass('Fri 12 Jun', 'Auroline 214', 'LIS', 'Lisbon', 'JFK', 'New York', '10:40', '13:05', 'In flight', 'b')}
  ${pass('Mon 22 Jun', 'Auroline 731', 'JFK', 'New York', 'SFO', 'San Francisco', '08:15', '11:40', 'On time', 'g')}
  ${pass('Fri 3 Jul', 'Auroline 52', 'SFO', 'San Francisco', 'NRT', 'Tokyo', '12:30', '16:20', 'Check-in opens', 'y')}
  ${pass('Sun 19 Jul', 'Auroline 9', 'NRT', 'Tokyo', 'LIS', 'Lisbon', '21:10', '05:55', 'In 37 days', 'b')}
</div>
<div class="tab">
  <div class="on">${plane('#fff', 22, -45)}Trips</div>
  <div>${I.clock('#7D8AB0')}Live</div>
  <div>${I.bell('#7D8AB0')}Alerts</div>
  <div><svg width="20" height="20" viewBox="0 0 24 24"><circle cx="12" cy="8" r="4" fill="#7D8AB0"/><path d="M4 21c0-4.4 3.6-7 8-7s8 2.6 8 7" fill="#7D8AB0"/></svg>Me</div>
</div>
${homeIndicator('#FFFFFF')}`);

// ------------------------------------------------------------------ your year in the air
const STATS_CSS = `
body{background:linear-gradient(180deg,#0B1640 0%,${DEEP} 62%);color:#fff;font-family:'Inter Tight',sans-serif}
.hd{position:absolute;top:58px;left:20px;right:20px}
.hd small{display:block;font-weight:700;font-size:13px;color:${SKY};letter-spacing:.4px}
.hd h1{margin:4px 0 0;font-weight:800;font-size:30px;letter-spacing:-.6px;line-height:1.1}
.big{position:absolute;top:150px;left:16px;right:16px;border-radius:24px;background:linear-gradient(150deg,#1F57E0,#2F7BFF 55%,#5AA8FF);padding:18px 18px 16px;box-shadow:0 14px 30px rgba(47,123,255,.3);overflow:hidden}
.big small{font-weight:700;font-size:13px;opacity:.85}
.big b{display:block;font-weight:800;font-size:46px;letter-spacing:-1.2px;line-height:1.05;margin-top:2px}
.big span{font-weight:600;font-size:13px;opacity:.85}
.big svg{position:absolute;right:-20px;top:-10px;opacity:.22}
.four{position:absolute;top:296px;left:16px;right:16px;display:grid;grid-template-columns:1fr 1fr;gap:10px}
.four div{border-radius:20px;background:${CARD};padding:13px 14px;border:1px solid rgba(127,196,255,.1)}
.four small{display:block;font-weight:700;font-size:12px;color:#9AA8CC}
.four b{display:block;font-weight:800;font-size:26px;letter-spacing:-.5px;margin-top:3px}
.chart{position:absolute;top:480px;left:16px;right:16px;border-radius:22px;background:${CARD};padding:14px 16px 12px;border:1px solid rgba(127,196,255,.1)}
.chart .h{display:flex;justify-content:space-between;font-weight:800;font-size:15px}
.chart .h span{font-weight:700;font-size:12px;color:#9AA8CC}
.bars{display:flex;align-items:flex-end;gap:7px;height:110px;margin-top:12px}
.bars div{flex:1;border-radius:7px 7px 3px 3px;background:#22356E}
.bars .hi{background:linear-gradient(180deg,${SKY},${BLUE})}
.months{display:flex;gap:7px;margin-top:7px}
.months span{flex:1;text-align:center;font-size:10px;font-weight:700;color:#7D8AB0}
.long{position:absolute;top:694px;left:16px;right:16px;border-radius:22px;background:${CARD};padding:14px 16px;display:flex;align-items:center;gap:12px;border:1px solid rgba(127,196,255,.1)}
.long .ic{width:44px;height:44px;border-radius:14px;background:rgba(47,123,255,.2);display:flex;align-items:center;justify-content:center}
.long b{display:block;font-weight:800;font-size:16px}
.long span{font-size:12.5px;color:#9AA8CC;font-weight:600}
.long em{margin-left:auto;font-style:normal;font-weight:800;font-size:17px;color:${SKY}}
`;

const BARS = [3, 5, 2, 6, 4, 9, 7, 3, 5, 8, 4, 6];
const statsScreen = () => page(STATS_CSS, `
${statusBar('#FFFFFF')}
<div class="hd"><small>THIS YEAR</small><h1>Your year in the air</h1></div>
<div class="big"><small>Distance flown</small><b>48,210 km</b><span>1.2 times around the Earth</span>
  <svg width="170" height="170" viewBox="0 0 100 100"><circle cx="50" cy="50" r="44" fill="none" stroke="#fff" stroke-width="3"/><ellipse cx="50" cy="50" rx="20" ry="44" fill="none" stroke="#fff" stroke-width="3"/><path d="M6 50h88M12 28h76M12 72h76" stroke="#fff" stroke-width="3"/></svg>
</div>
<div class="four">
  <div><small>Flights</small><b>14</b></div>
  <div><small>Hours in the air</small><b>62 h</b></div>
  <div><small>Countries</small><b>9</b></div>
  <div><small>Airports</small><b>11</b></div>
</div>
<div class="chart"><div class="h">Flights by month<span>Jan to Dec</span></div>
  <div class="bars">${BARS.map((v, i) => `<div class="${i === 5 || i === 9 ? 'hi' : ''}" style="height:${v * 11}px"></div>`).join('')}</div>
  <div class="months">${'JFMAMJJASOND'.split('').map((m) => `<span>${m}</span>`).join('')}</div>
</div>
<div class="long"><div class="ic">${plane(SKY, 26, -20)}</div><div><b>Longest flight</b><span>San Francisco to Tokyo</span></div><em>10h 50m</em></div>
${homeIndicator('#FFFFFF')}`);

const SCREENS = {
  map: { out: OUT('map'), html: mapScreen },
  lock: { out: OUT('lock'), html: lockScreen },
  detail: { out: OUT('detail'), html: detailScreen },
  trips: { out: OUT('trips'), html: tripsScreen },
  stats: { out: OUT('stats'), html: statsScreen },
};

module.exports = { SCREENS, PLANE };
