// Roamo demo screen for the refreshed Roamo eSIM set: the "keep your local number" screen that
// board 3 shows on a flat phone cut by the board's top. Two incoming call pills hang over a
// drawn phone, with arrows from one to the other; a sheet below holds the title, the text and
// a button. The caller's name is a sample and the icons are drawn here.
//
// Every part was placed by mapping the reference board's pixels back onto this screen. Board 3's
// phone is a flat iphone-17-pro-max at x 156, y -208, 895 wide, so a screen point (sx, sy) lands
// on the board at (181.06 + k sx, -186.52 + k sy) with k = 0.944 x 895 / 402 = 2.1017. The part
// above sy 89 sits above the board's top and never shows; the sheet's top edge hides under the
// board's "Swipe to answer" bar.
//
// The big phone on boards 1 to 3 keeps the shipped roamo-screen-data.png: mapped back through the
// 3D phone's fitted pose, the reference's rows land within a few px of that screen's own rows.
const path = require('path');
const { statusBar, page, ROOT } = require('./common');
const OUT = (n) => path.resolve(ROOT, 'public/data/projects', `roamo-esim-screen-${n}.jpg`);
// Outfit, as on the shipped Roamo screens, comes in through this module so common.js and the
// other apps' screens stay byte-identical.
const OUTFIT = '<link href="https://fonts.googleapis.com/css2?family=Outfit:wght@400;500;600;700&display=block" rel="stylesheet">';
const withOutfit = (html) => html.replace('</head>', OUTFIT + '</head>');

const INK = '#16181D', GREY = '#8B9099', BLUE = '#3F69E4';

// An incoming call as a black pill: the caller's round photo, a name under a small label, and
// the decline and answer buttons. Centred on (cx, cy) and turned deg.
const callPill = (cx, cy, deg, name) => `
<div class="call" style="left:${cx - 81}px;top:${cy - 19}px;transform:rotate(${deg}deg)">
  <div class="who"><svg width="25" height="25" viewBox="0 0 24 24"><circle cx="12" cy="9.6" r="4.4" fill="#F7F8FA"/><path d="M3.6 24c.8-5 4.2-8 8.4-8s7.6 3 8.4 8z" fill="#F7F8FA"/></svg></div>
  <div class="name"><i>mobile</i>${name}</div>
  <div class="btn no"><svg width="13" height="13" viewBox="0 0 24 24"><path d="M2.6 13.4c5.2-4.8 13.6-4.8 18.8 0l-2.3 2.8-3.9-1.7v-2.8c-2.2-.7-4.4-.7-6.6 0v2.8l-3.9 1.7z" fill="#fff"/></svg></div>
  <div class="btn yes"><svg width="12" height="12" viewBox="0 0 24 24"><path d="M6.4 2.8l3.4 3.6-1.8 2.7c1.2 2.7 3.4 4.9 6.1 6.1l2.7-1.8 3.6 3.4-2 3.4C9.8 19.8 3.4 13.4 3 4.8z" fill="#fff"/></svg></div>
</div>`;

// A drawn arrow: a curve and an open head at its end.
const arrow = (d, head) => `<path d="${d}" fill="none" stroke="#1B1F28" stroke-width="2.4" stroke-linecap="round"/><path d="${head}" fill="none" stroke="#1B1F28" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>`;

const SCREENS = {};

SCREENS.calls = {
  out: OUT('calls'),
  html: () => withOutfit(page(`
body{font-family:'Outfit',sans-serif;color:${INK};background:linear-gradient(180deg,#80A9E3 0%,#8FB3E6 18%,#A3C0E8 36%,#BCD0EB 52%,#CCDAEC 62%)}
.abs{position:absolute}
.back{position:absolute;left:17px;top:62px;width:38px;height:38px;border-radius:50%;background:rgba(255,255,255,.92);display:flex;align-items:center;justify-content:center}
.call{position:absolute;width:162px;height:38px;border-radius:19px;background:#111216;display:flex;align-items:center;padding:0 7px;gap:6px;box-shadow:0 8px 16px rgba(18,30,66,.25)}
.call .who{width:25px;height:25px;border-radius:50%;background:#B4B9C3;overflow:hidden;flex:none}
.call .name{font:600 10px/11px 'Outfit';color:#fff;flex:1}
.call .name i{display:block;font:500 7px/8px 'Outfit';font-style:normal;color:#9A9FA9}
.call .btn{width:23px;height:23px;border-radius:50%;display:flex;align-items:center;justify-content:center;flex:none}
.call .no{background:#EE4343}
.call .yes{background:#2BC657}
.mini{position:absolute;left:73px;top:236px;width:238px;height:330px;border-radius:38px;background:#FBFBFC;border:3.6px solid #DCDFE4}
.mini .t{position:absolute;left:23px;top:27px;font:700 9.5px/10px 'Outfit';color:${INK}}
.mini .island{position:absolute;left:84px;top:21px;width:67px;height:15px;border-radius:8px;background:#E3E6EB}
.mini .ic{position:absolute;right:17px;top:28px;display:flex;gap:3px;align-items:center}
.mini .label{position:absolute;left:0;right:0;top:152px;text-align:center;color:${INK}}
.mini .label b{display:block;font:700 15px/20px 'Outfit'}
.mini .label span{display:block;font:500 12.5px/17px 'Outfit';color:#3A3F49}
.sheet{position:absolute;left:0;right:0;top:490px;bottom:0;border-radius:30px 30px 0 0;background:#F3F4F6;box-shadow:0 -6px 22px rgba(30,50,90,.10)}
.title{position:absolute;left:20px;right:20px;top:553px;text-align:center;font:600 24.5px/33.4px 'Outfit';color:${INK}}
.text{position:absolute;left:10px;right:10px;top:640px;text-align:center;font:400 16px/25.4px 'Outfit';color:${GREY}}
.go{position:absolute;left:21px;top:762px;width:359px;height:55px;border-radius:28px;background:${BLUE};color:#fff;display:flex;align-items:center;justify-content:center;font:500 17px/1 'Outfit'}
`, `
${statusBar(INK)}
<div class="back"><svg width="10" height="16" viewBox="0 0 10 16"><path d="M8 2L2 8l6 6" fill="none" stroke="${INK}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg></div>
${callPill(114.6, 189.9, -13.3, 'Mia')}
${callPill(301.6, 201.5, 9.9, 'Mia')}
<div class="mini">
  <div class="t">9:41</div>
  <div class="island"></div>
  <div class="ic">
    <svg width="11" height="7" viewBox="0 0 19 12"><rect x="0" y="8" width="3.2" height="4" rx="1" fill="${INK}"/><rect x="5.2" y="5.5" width="3.2" height="6.5" rx="1" fill="${INK}"/><rect x="10.4" y="3" width="3.2" height="9" rx="1" fill="${INK}"/><rect x="15.6" y="0" width="3.2" height="12" rx="1" fill="${INK}"/></svg>
    <svg width="10" height="7" viewBox="0 0 17 12"><path d="M8.5 2.2c2.6 0 5 1 6.8 2.7l1.2-1.3C14.4 1.6 11.6.4 8.5.4S2.6 1.6.5 3.6l1.2 1.3C3.5 3.2 5.9 2.2 8.5 2.2zM8.5 5.6c1.6 0 3.1.6 4.3 1.7l1.2-1.3C12.5 4.6 10.6 3.8 8.5 3.8S4.5 4.6 3 6l1.2 1.3c1.2-1.1 2.7-1.7 4.3-1.7zM8.5 9c.7 0 1.3.3 1.8.7L8.5 11.6 6.7 9.7C7.2 9.3 7.8 9 8.5 9z" fill="${INK}"/></svg>
    <svg width="16" height="8" viewBox="0 0 27 13"><rect x="0.6" y="0.6" width="22.8" height="11.8" rx="3.6" fill="none" stroke="${INK}" stroke-opacity="0.4" stroke-width="1.2"/><rect x="2.4" y="2.4" width="19.2" height="8.2" rx="2.2" fill="${INK}"/></svg>
  </div>
  <!-- the call icon: an outlined handset with two arrows passing at its top right, placed by the
       reference's icon (1 unit = 1 CSS px; the box's corner is at screen 170, 332) -->
  <svg class="abs" style="left:93.4px;top:92.4px" width="48" height="48" viewBox="0 0 48 48">
    <path d="M5.5 6.5C8 5.5 11 6 13 8L16.5 12C17.8 13.6 17.6 15.6 16.2 17L14.6 18.4C15.2 22.8 20.5 28.6 25.2 30.6L26.8 29.2C28.2 27.8 30.2 27.7 31.8 29L39.6 35.4C41.6 37.2 41.6 40.4 39.4 42.2C36.6 44.6 31.4 45.8 25.6 44.6C13.6 42 3.8 31.6 1.8 19.6C1 14.4 2.2 8.6 5.5 6.5Z" fill="none" stroke="#3657D9" stroke-width="2.6" stroke-linejoin="round"/>
    <path d="M36 3L28 11M28 5.2V11H33.8" fill="none" stroke="#3657D9" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="M36.5 21L44.5 13M38.7 13H44.5V18.8" fill="none" stroke="#3657D9" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>
  </svg>
  <div class="label"><b>International</b><span>Phone Calls</span></div>
</div>
<svg class="abs" style="left:0;top:0" width="402" height="400" viewBox="0 0 402 400">
  ${arrow('M127 213 C150 212 168 226 172 250', 'M165.5 244.5 L172 251.5 L176.5 242.5')}
  ${arrow('M262 277 C293 285 320 268 331 239', 'M323.5 242 L331.5 237 L334 246.5')}
</svg>
<div class="sheet"></div>
<div class="title">Keep Your Local Number<br>Abroad</div>
<div class="text">Worried about missing important calls while you<br>travel? Stay reachable wherever you land.<br>Turn it on in two taps and your number comes<br>with you!</div>
<div class="go">Got it, continue</div>
`)),
};

module.exports = { SCREENS };
