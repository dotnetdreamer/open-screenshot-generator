// Daisynap demo screens: today's goal, a blocked app, a photo to prove a habit, and a time-out
// timer, plus four pictures for the rule cards. Every name, time and count on them is made up.
// The blocked app is one of the library's invented app icons, never a real app's logo.
const path = require('path');
const { statusBar, homeIndicator, page, img, ROOT } = require('./common');
const OUT = (n) => path.resolve(ROOT, 'public/data/projects', `daisynap-${n}.jpg`);

const FONTS = '<link href="https://fonts.googleapis.com/css2?family=Nunito:wght@600;700;800;900&family=Gochi+Hand&display=block" rel="stylesheet">';
const withFonts = (html) => html.replace('</head>', FONTS + '</head>');

const CSS = `
body{font-family:'Nunito',sans-serif;color:#fff}
.chip{position:absolute;display:flex;align-items:center;gap:8px;border-radius:999px;font-weight:800}
.card{position:absolute;background:#fff;border-radius:22px;color:#14213D;box-shadow:0 10px 30px rgba(10,40,120,.25)}
.lab{font-size:13px;font-weight:700;color:#7B8AA8}
.big{font-size:30px;font-weight:900;letter-spacing:-.5px}
.bars{position:absolute;left:16px;right:16px;bottom:16px;height:66px;display:flex;align-items:flex-end;gap:7px}
.bars i{flex:1;border-radius:6px;background:#D7E6FF}
.bars i.on{background:#2F7BFF}
.bars i.hot{background:#FF8A3D}
`;

const check = (s = 22, ring = '#2BD46F') => `<svg width="${s}" height="${s}" viewBox="0 0 24 24"><circle cx="12" cy="12" r="11" fill="${ring}"/><path d="M6.8 12.4l3.4 3.3 7-7.2" fill="none" stroke="#fff" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const lock = (s = 14, c = '#fff') => `<svg width="${s}" height="${s}" viewBox="0 0 24 24"><rect x="5" y="10.5" width="14" height="10.5" rx="2.6" fill="${c}"/><path d="M8.3 10.5V8a3.7 3.7 0 0 1 7.4 0v2.5" fill="none" stroke="${c}" stroke-width="2.4"/></svg>`;
const daisy = (s = 18) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24">${[0, 45, 90, 135, 180, 225, 270, 315].map((a) => `<ellipse cx="12" cy="5.6" rx="2.6" ry="4.4" fill="#fff" transform="rotate(${a} 12 12)"/>`).join('')}<circle cx="12" cy="12" r="3.6" fill="#FFC83A"/></svg>`;

const SCREENS = {};

// ------------------------------------------------------------- 1 today's goal (board 1)
SCREENS.goal = {
  out: OUT('screen-goal'),
  html: () => withFonts(page(CSS + `
body{background:linear-gradient(180deg,#5EA8FF 0%,#2F86FF 38%,#1E6FF2 100%)}
.cloud{position:absolute;border-radius:50%;background:#fff;filter:blur(18px);opacity:.42}
`, `
${statusBar('#FFFFFF')}
<div class="cloud" style="left:-40px;top:70px;width:220px;height:90px"></div>
<div class="cloud" style="left:230px;top:120px;width:200px;height:80px"></div>
<div style="position:absolute;top:139px;left:0;right:0;text-align:center;font-size:15px;font-weight:800;opacity:.8">Daily goal</div>
<div class="chip" style="top:172px;left:76px;right:76px;height:50px;justify-content:center;background:rgba(255,255,255,.22);border:1.5px solid rgba(255,255,255,.45);font-size:20px">${check(26)} Under 2 hours</div>
<div class="card" style="left:22px;top:296px;width:164px;height:226px;transform:rotate(-4deg)">
  <div style="position:absolute;left:16px;top:18px" class="lab">Last week</div>
  <div style="position:absolute;left:16px;top:38px" class="big">7h 40m</div>
  <div class="bars"><i style="height:70%"></i><i style="height:95%"></i><i class="hot" style="height:100%"></i><i style="height:80%"></i></div>
</div>
<div class="card" style="left:154px;top:256px;width:228px;height:300px;transform:rotate(3deg)">
  <div style="position:absolute;left:18px;top:20px" class="lab">Today</div>
  <div style="position:absolute;left:18px;top:40px;font-size:38px" class="big">1h 52m</div>
  <div style="position:absolute;left:18px;top:94px;display:flex;align-items:center;gap:6px;font-size:13px;font-weight:800;color:#18A957">${check(16)} 68 min less</div>
  <div class="bars" style="height:120px"><i style="height:40%"></i><i style="height:28%"></i><i class="on" style="height:55%"></i><i style="height:22%"></i><i style="height:34%"></i></div>
</div>
${homeIndicator('#FFFFFF')}`)),
};

// ------------------------------------------------------------- 2 a blocked app (board 2)
SCREENS.blocked = {
  // Board 2 shows only the top of this screen: a strip of the board's blue hides the phone below
  // its button, and the button is a layer of the board over that cut, so it has none here. The
  // short screen the first version shipped (daisynap-screen-blocked.jpg) stays as it was, for
  // projects made from it (AGENTS.md rule 89).
  out: OUT('screen-blocked-full'),
  html: () => {
    const tiles = [];
    for (let r = 0; r < 9; r++) for (let c = 0; c < 4; c++) tiles.push(`<div style="width:74px;height:74px;border-radius:${(r + c) % 3 ? 20 : 37}px;background:hsl(${(r * 53 + c * 97) % 360},45%,${22 + ((r + c) % 3) * 6}%)"></div>`);
    return withFonts(page(CSS + `
body{background:#07090F}
.feed{position:absolute;left:16px;right:16px;top:86px;display:grid;grid-template-columns:repeat(4,74px);justify-content:space-between;row-gap:22px;filter:blur(13px);opacity:.75}
.glow{position:absolute;left:101px;top:126px;width:194px;height:194px;border-radius:50%;background:radial-gradient(circle,rgba(255,110,150,.55),rgba(255,140,60,.18) 55%,transparent 72%);filter:blur(10px)}
.veil{position:absolute;inset:0;background:linear-gradient(180deg,rgba(7,9,15,.35),rgba(7,9,15,.7) 40%,rgba(7,9,15,.92) 62%)}
.blue{position:absolute;left:-60px;top:430px;width:560px;height:200px;border-radius:50%;background:radial-gradient(closest-side,rgba(24,72,214,.5),rgba(24,72,214,.16) 60%,transparent);filter:blur(16px)}
`, `
<div class="feed">${tiles.join('')}</div>
<div class="veil"></div>
<div class="blue"></div>
${statusBar('#FFFFFF')}
<div class="glow"></div>
<img src="${img('elements/images/objects/object-app-heart.png')}" style="position:absolute;left:130px;top:148px;width:135px">
<img src="${img('elements/images/objects/object-padlock.png')}" style="position:absolute;left:222px;top:221px;width:60px;transform:rotate(8deg)">
<div style="position:absolute;top:334px;left:0;right:0;text-align:center;font-size:28.5px;line-height:1;font-weight:900;letter-spacing:-.3px">This app is blocked</div>
<div style="position:absolute;top:383.5px;left:20px;right:20px;text-align:center;font-size:17.5px;font-weight:700;line-height:30.6px;color:#9AA3B8">Take a breath. It opens<br>again at 6 PM.</div>
${homeIndicator('#FFFFFF')}`));
  },
};

// ------------------------------------------------------------- 3 a photo to prove a habit (board 4)
// The photo: a licensed library portrait (Adobe Stock 133944415, section 1 of the licence record)
// over a warm, out-of-focus park drawn in CSS.
SCREENS.proof = {
  out: OUT('screen-proof'),
  html: () => {
    const bokeh = [];
    const seed = [0.12, 0.83, 0.45, 0.67, 0.29, 0.91, 0.05, 0.58, 0.36, 0.74, 0.21, 0.49, 0.95, 0.14, 0.62, 0.39, 0.86, 0.27, 0.71, 0.53];
    seed.forEach((u, i) => {
      const v = seed[(i * 7) % seed.length];
      const r = 18 + ((i * 37) % 40);
      const hue = [38, 28, 48, 18, 60][i % 5];
      bokeh.push(`<div style="position:absolute;left:${Math.round(u * 402 - r)}px;top:${Math.round(60 + v * 560 - r)}px;width:${2 * r}px;height:${2 * r}px;border-radius:50%;background:hsla(${hue},95%,${62 + (i % 3) * 8}%,.55);filter:blur(${4 + (i % 4)}px)"></div>`);
    });
    return withFonts(page(CSS + `
body{background:linear-gradient(180deg,#3A4A2A 0%,#6E6238 30%,#A8823F 55%,#C9A061 75%,#7E6A4C 100%)}
.path{position:absolute;left:-60px;right:-60px;top:560px;bottom:0;background:linear-gradient(180deg,#D8C3A0,#B79C76);transform:perspective(600px) rotateX(40deg);transform-origin:bottom;filter:blur(2px)}
.leaf{position:absolute;width:12px;height:7px;border-radius:50%;background:#E3A23A;opacity:.85;filter:blur(.6px)}
.shade{position:absolute;inset:0;background:linear-gradient(180deg,rgba(0,0,0,.55),rgba(0,0,0,0) 30%,rgba(0,0,0,0) 72%,rgba(0,0,0,.5))}
.proofchip{position:absolute;top:78px;left:50%;transform:translateX(-50%);height:38px;padding:0 16px 0 8px;border-radius:19px;background:rgba(20,24,32,.6);border:1px solid rgba(255,255,255,.25);display:flex;align-items:center;gap:7px;font-size:15px;font-weight:800;white-space:nowrap}
`, `
<div style="position:absolute;inset:0;filter:blur(3px)">${bokeh.join('')}</div>
<div class="path"></div>
${Array.from({ length: 26 }, (_, i) => `<div class="leaf" style="left:${(i * 61) % 380 + 10}px;top:${600 + ((i * 37) % 250)}px;transform:rotate(${(i * 47) % 180}deg)"></div>`).join('')}
<img src="${img('elements/images/portraits/portrait-as133944415.png')}" style="position:absolute;left:-28px;top:262px;width:470px;transform:rotate(-4deg)">
<div class="shade"></div>
${statusBar('#FFFFFF')}
<div class="proofchip"><span style="width:24px;height:24px;border-radius:7px;background:#2F7BFF;display:flex;align-items:center;justify-content:center">${daisy(18)}</span>${lock(13)} Morning jog</div>
<div style="position:absolute;top:136px;left:0;right:0;text-align:center;font-size:24px;font-weight:900;text-shadow:0 2px 10px rgba(0,0,0,.4)">Snap a photo of</div>
<div style="position:absolute;top:168px;left:0;right:0;text-align:center;font-size:22px;font-weight:800;color:#8FC2FF;text-shadow:0 2px 10px rgba(0,0,0,.4)">'morning jog'</div>
<div style="position:absolute;left:28px;right:28px;top:786px;height:56px;border-radius:28px;background:rgba(30,34,44,.78);display:flex;align-items:center;justify-content:center;font-size:17px;font-weight:800">Take photo</div>
${homeIndicator('#FFFFFF')}`));
  },
};

// ------------------------------------------------------------- 4 a time-out timer (board 5)
SCREENS.timer = {
  out: OUT('screen-timer'),
  html: () => withFonts(page(CSS + `
body{background:linear-gradient(180deg,#FFF9F2 0%,#F4F7FF 60%,#E8F0FF 100%);color:#14213D}
.opt{position:absolute;left:24px;right:24px;height:62px;border-radius:18px;background:#fff;box-shadow:0 4px 14px rgba(20,40,90,.08);display:flex;align-items:center;gap:12px;padding:0 16px;font-size:16px;font-weight:800}
.opt i{width:34px;height:34px;border-radius:10px;background:#E7F0FF;display:flex;align-items:center;justify-content:center;font-style:normal;color:#2F7BFF;font-weight:900}
`, `
${statusBar('#14213D')}
<div style="position:absolute;top:124px;left:0;right:0;text-align:center;font-size:27px;font-weight:900;letter-spacing:-.3px">Time out</div>
<div style="position:absolute;top:160px;left:0;right:0;text-align:center;font-size:15px;font-weight:700;color:#7B8AA8">Breathe, then decide</div>
<div style="position:absolute;left:28px;right:28px;top:190px;height:214px;border-radius:30px;background:linear-gradient(180deg,#4B97FF,#1E6CF0);box-shadow:0 16px 34px rgba(30,108,240,.35);display:flex;align-items:center;justify-content:center;color:#fff;font-size:66px;font-weight:900;letter-spacing:1px">00:15:00</div>
${homeIndicator('#14213D')}`)),
};

// ------------------------------------------------------------- rule card pictures (board 3)
const cardPic = (name, css, body) => ({
  out: OUT('card-' + name),
  size: { w: 274, h: 127 },
  html: () => withFonts(page(`body{width:274px;height:127px;position:relative;overflow:hidden}` + css, body)),
});
SCREENS['card-night'] = cardPic('night', `body{background:linear-gradient(160deg,#1B3C8F 0%,#3A5FC7 45%,#7E8FE0 100%)}
.c{position:absolute;border-radius:50%;background:#fff;filter:blur(9px);opacity:.55}`, `
<div class="c" style="left:60px;top:58px;width:130px;height:46px"></div><div class="c" style="left:150px;top:72px;width:120px;height:52px"></div><div class="c" style="left:-20px;top:86px;width:120px;height:42px"></div>
<div style="position:absolute;left:206px;top:14px;width:30px;height:30px;border-radius:50%;box-shadow:-8px 6px 0 0 #FFF3C4"></div>
${[[24, 12], [118, 10], [168, 18], [250, 60], [236, 30], [140, 110]].map(([x, y]) => `<div style="position:absolute;left:${x}px;top:${y}px;width:3px;height:3px;border-radius:50%;background:#fff;opacity:.85"></div>`).join('')}`);
SCREENS['card-neon'] = cardPic('neon', `body{background:linear-gradient(135deg,#120A2E,#2A0E4A 50%,#0B1540)}
.s{position:absolute;height:9px;border-radius:5px;filter:blur(1.5px)}`, `
${[[10, 30, 120, '#FF3DCE', -18], [60, 60, 160, '#7C4DFF', -18], [120, 22, 110, '#FF5FA2', -18], [150, 80, 130, '#3DD6FF', -18], [20, 92, 90, '#B44DFF', -18], [190, 46, 80, '#FF3DCE', -18]].map(([x, y, w, c, a]) => `<div class="s" style="left:${x}px;top:${y}px;width:${w}px;background:${c};box-shadow:0 0 14px 4px ${c};transform:rotate(${a}deg)"></div>`).join('')}`);
SCREENS['card-paint'] = cardPic('paint', `body{background:#FFB23F}
.b{position:absolute;border-radius:10px}`, `
${[[0, 0, 70, 80, '#FF4F6D', 12], [52, 40, 80, 90, '#FFD23F', -8], [110, -10, 70, 70, '#3DCB8A', 18], [150, 50, 80, 90, '#3D8BFF', -14], [210, 0, 80, 70, '#B24DFF', 10], [20, 80, 70, 60, '#FF7A2E', -20], [230, 80, 60, 60, '#FF4F9E', 22], [90, 96, 60, 40, '#2DD4D0', 6]].map(([x, y, w, h, c, a]) => `<div class="b" style="left:${x}px;top:${y}px;width:${w}px;height:${h}px;background:${c};transform:rotate(${a}deg)"></div>`).join('')}`);
SCREENS['card-rainbow'] = cardPic('rainbow', `body{background:radial-gradient(circle at 70% 120%,#1E2A6B,#0A0F2A 70%)}`, `
${['#FF4F6D', '#FF9A3D', '#FFD84D', '#4DDB8A', '#3DA9FF', '#8B5CFF'].map((c, i) => `<div style="position:absolute;left:${120 + i * 11}px;top:${30 + i * 11}px;width:${200 - i * 22}px;height:${200 - i * 22}px;border-radius:50%;border:10px solid ${c};filter:blur(1px);opacity:.9"></div>`).join('')}`);

module.exports = { SCREENS };
