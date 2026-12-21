// Hmmwise demo screen: the tutor's chat, where a riddle gets a nudge instead of the answer.
// The riddle, the replies and the times are made up, and the icons are drawn here.
//
// Board 2 shows it on a flat phone with an outline frame, 1034 px wide at (80, 819). The outline
// frame insets the screen more than the usual bezel: measured on the export, the screen runs from
// (122.6, 857.5) to x 1070.6, so a CSS px on this screen is 2.358 board px. Each part sits where
// the reference board has its counterpart, measured by ink on both boards: the status row, the
// nav row, the question bubble, the reply's two lines and its buttons. The board lays a bigger
// copy of the answer bubble over the screen's own (at 396 to 480), so the screen keeps one there
// for when the phone is shown alone.
const path = require('path');
const { statusBar, homeIndicator, page, ROOT } = require('./common');
const OUT = (n) => path.resolve(ROOT, 'public/data/projects', `hmmwise-tutor-screen-${n}.jpg`);

const BLUE = '#2F5BE0';
const CSS = `
body{font-family:'Inter Tight',sans-serif;color:#17181C;background:#F7F8F8}
/* this phone's status row sits 7 px higher and further in than the shared one, as on the
   reference's phone (only this app's page takes the change) */
.status{height:45.6px;padding:0 28px 0 49px}
.abs{position:absolute}
.nav{position:absolute;left:0;right:0;top:55.3px;height:34px;display:flex;align-items:center;justify-content:center}
.nav .title{font:700 16px/1 'Inter Tight',sans-serif;letter-spacing:-.1px}
.nav .side{position:absolute;top:7px}
.ask{position:absolute;left:74px;width:316px;top:113.4px;height:66.1px;background:#E6E8EA;border-radius:16px;
  padding:18.6px 14px 0 12px;font:500 13.4px/17px 'Inter Tight',sans-serif;color:#3A3D44}
.reply{position:absolute;left:17px;right:10.5px;top:211.2px;font:500 16px/25px 'Inter Tight',sans-serif;color:#2A2D33;letter-spacing:-.1px}
.reply b{font-weight:800;color:#17181C}
.tools{position:absolute;left:27.2px;display:flex;gap:16px;align-items:center;font:600 11px/1 'Inter Tight',sans-serif;color:#9A9EA6}
.tools span{display:flex;align-items:center;gap:5px}
.answer{position:absolute;left:14px;width:318px;top:396px;height:84px;background:${BLUE};border-radius:16px;
  padding:12px 14px;font:600 12.6px/17.5px 'Inter Tight',sans-serif;color:#fff}
.input{position:absolute;left:14px;right:14px;bottom:30px;height:50px;border-radius:25px;background:#fff;
  box-shadow:0 0 0 1px #E1E3E6;display:flex;align-items:center;padding:0 8px 0 18px;justify-content:space-between;
  font:500 15px/1 'Inter Tight',sans-serif;color:#A3A7AE}
.send{width:36px;height:36px;border-radius:50%;background:${BLUE};display:flex;align-items:center;justify-content:center}
`;

// line icons on a 24 grid
const ICON = {
  menu: (c) => `<svg width="20" height="20" viewBox="0 0 24 24"><path d="M4 6.5h16M4 12h16M4 17.5h16" stroke="${c}" stroke-width="2.2" stroke-linecap="round"/></svg>`,
  newchat: (c) => `<svg width="22" height="22" viewBox="0 0 24 24"><path d="M12 3.2a8.8 8.8 0 0 0-7.7 13L3.2 20.8l4.6-1.1A8.8 8.8 0 1 0 12 3.2z" fill="none" stroke="${c}" stroke-width="2" stroke-linejoin="round"/><path d="M12 8.6v6.8M8.6 12h6.8" stroke="${c}" stroke-width="2" stroke-linecap="round"/></svg>`,
  copy: (c) => `<svg width="13" height="13" viewBox="0 0 24 24"><rect x="8" y="8" width="12.5" height="12.5" rx="3" fill="none" stroke="${c}" stroke-width="2.4"/><path d="M15.5 4.8A2.5 2.5 0 0 0 13 3.5H6A2.5 2.5 0 0 0 3.5 6v7a2.5 2.5 0 0 0 1.3 2.2" fill="none" stroke="${c}" stroke-width="2.4" stroke-linecap="round"/></svg>`,
  hint: (c) => `<svg width="13" height="13" viewBox="0 0 24 24"><path d="M12 3a6.5 6.5 0 0 0-3.8 11.8c.6.5 1 1.2 1 2V18h5.6v-1.2c0-.8.4-1.5 1-2A6.5 6.5 0 0 0 12 3z" fill="none" stroke="${c}" stroke-width="2.3" stroke-linejoin="round"/><path d="M9.6 21h4.8" stroke="${c}" stroke-width="2.3" stroke-linecap="round"/></svg>`,
  up: (c) => `<svg width="18" height="18" viewBox="0 0 24 24"><path d="M12 19V5.5M6 11l6-6 6 6" fill="none" stroke="${c}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
};

const tools = (top) => `<div class="tools" style="top:${top}px"><span>${ICON.copy('#A3A7AE')}Copy</span><span>${ICON.hint('#A3A7AE')}Hint</span></div>`;

const SCREENS = {};

SCREENS.chat = {
  out: OUT('chat'),
  html: () => page(CSS, `
${statusBar('#17181C', '12:30')}
<div class="nav">
  <span class="side" style="left:8px">${ICON.menu('#5E626B')}</span>
  <span class="title">Hmmwise</span>
  <span class="side" style="right:10px;top:6px">${ICON.newchat('#5E626B')}</span>
</div>
<div class="ask">A farmer has 17 sheep. All but 9 run off. How many are left?</div>
<div class="reply">Read it slowly. "All but 9 run off" means 9 sheep do <b>not</b> run off. How many sheep does that leave?</div>
${tools(275.2)}
<div class="answer">That's it! 9 sheep are left. "All but 9" means every sheep except 9 ran off. So the 9 that stayed put are still there.</div>
${tools(507.5)}
<div class="input"><span>Type your answer...</span><span class="send">${ICON.up('#fff')}</span></div>
${homeIndicator('#17181C')}
`),
};

module.exports = { SCREENS, BLUE };
