// Textferry demo screens: destinations, add a destination, a lock screen, rules and activity.
// Every name, address, number and message on them is made up. Destinations are generic
// (email, team chat, webhook, sheet, bot), drawn with plain icons, never a real service's logo.
const path = require('path');
const { statusBar, homeIndicator, page, ROOT } = require('./common');
const OUT = (n) => path.resolve(ROOT, 'public/data/projects', `textferry-screen-${n}.jpg`);

const CSS = `
:root{--ink:#0F1B14;--muted:#6B7A71;--line:#E6ECE8;--green:#1FAE4B;--green2:#5BD35A;--bg:#F4F7F5;--soft:#E8F7EC}
body{background:var(--bg);font-family:'Inter Tight',sans-serif;color:var(--ink)}
.nav{position:absolute;top:56px;left:16px;right:16px;height:44px;display:flex;align-items:center;justify-content:space-between;font-size:17px}
.nav .l,.nav .r{color:var(--green);font-weight:600;min-width:70px}
.nav .r{text-align:right}
.nav b{font-weight:700;font-size:17px}
.card{position:absolute;left:16px;right:16px;background:#fff;border-radius:20px;box-shadow:0 4px 16px rgba(15,27,20,.05)}
.lab{position:absolute;left:30px;font-size:12.5px;font-weight:700;letter-spacing:.6px;color:var(--muted)}
.ico{width:40px;height:40px;border-radius:12px;display:flex;align-items:center;justify-content:center;flex:none}
.tog{width:51px;height:31px;border-radius:16px;background:var(--green);position:relative;flex:none}
.tog i{position:absolute;top:2px;right:2px;width:27px;height:27px;border-radius:50%;background:#fff;box-shadow:0 2px 4px rgba(0,0,0,.18)}
.tog.off{background:#E3E8E5}
.tog.off i{right:auto;left:2px}
.tabs{position:absolute;left:0;right:0;bottom:0;height:86px;background:rgba(255,255,255,.96);border-top:1px solid var(--line);display:flex;justify-content:space-around;padding-top:10px}
.tab{display:flex;flex-direction:column;align-items:center;gap:4px;font-size:10.5px;font-weight:600;color:#A4B0A9}
.tab.on{color:var(--green)}
`;

// The app's own mark, as in the template and the 3D icon (art3d/forward.js): a green rounded
// square with two white speech bubbles, one up on the left and one down on the right, and an
// arrow round the right from the first to the second.
const mark = (s = 30) => `<svg width="${s}" height="${s}" viewBox="0 0 100 100"><defs><linearGradient id="tfm" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#6EDC5F"/><stop offset="1" stop-color="#1FA84A"/></linearGradient></defs><rect width="100" height="100" rx="24" fill="url(#tfm)"/><path d="M25 18H47A11 11 0 0 1 58 29V32A11 11 0 0 1 47 43H33.4L21.5 52L25.9 43H25A11 11 0 0 1 14 32V29A11 11 0 0 1 25 18ZM53 55H75A11 11 0 0 1 86 66V69A11 11 0 0 1 75 80H74.1L78.5 89L66.6 80H53A11 11 0 0 1 42 69V66A11 11 0 0 1 53 55Z" fill="#fff"/><path d="M64 30.5C77 30.5 79.5 38 79.5 45.5M73.5 41L79.5 47.5L85.5 41" fill="none" stroke="#fff" stroke-width="6.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

// Plain line icons for the kinds of destination, white on a coloured tile.
const G = {
  email: '<path d="M4 7.5A1.5 1.5 0 0 1 5.5 6h13A1.5 1.5 0 0 1 20 7.5v9a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 16.5z M4.6 7l7.4 5.6L19.4 7" fill="none" stroke="#fff" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>',
  chat: '<path d="M4 6.5A2.5 2.5 0 0 1 6.5 4h7A2.5 2.5 0 0 1 16 6.5v4a2.5 2.5 0 0 1-2.5 2.5H9l-3.5 3v-3h0A2.5 2.5 0 0 1 4 10.5z" fill="#fff"/><path d="M18 9.5h.5A1.5 1.5 0 0 1 20 11v4a1.5 1.5 0 0 1-1.5 1.5H18V19l-3-2.5h-3.5A1.5 1.5 0 0 1 10 15v-.5" fill="none" stroke="#fff" stroke-width="1.9" stroke-linejoin="round" stroke-linecap="round"/>',
  hook: '<path d="M9.5 14.5l5-5" stroke="#fff" stroke-width="2.2" stroke-linecap="round"/><path d="M11 6.8l1.6-1.6a3.8 3.8 0 0 1 5.4 5.4l-1.6 1.6M13 17.2l-1.6 1.6a3.8 3.8 0 0 1-5.4-5.4l1.6-1.6" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round"/>',
  sheet: '<rect x="4.5" y="5" width="15" height="14" rx="2.2" fill="none" stroke="#fff" stroke-width="2"/><path d="M4.5 10h15M4.5 14.5h15M10 10v9" stroke="#fff" stroke-width="2"/>',
  bot: '<rect x="5" y="8" width="14" height="10.5" rx="3.5" fill="#fff"/><path d="M12 8V5.2" stroke="#fff" stroke-width="2" stroke-linecap="round"/><circle cx="12" cy="4.6" r="1.6" fill="#fff"/><circle cx="9.4" cy="13" r="1.5" fill="#2F8CFF"/><circle cx="14.6" cy="13" r="1.5" fill="#2F8CFF"/>',
  phone: '<path d="M7.2 4.5l2.3-.4 1.6 3.9-1.8 1.3a10 10 0 0 0 5.4 5.4l1.3-1.8 3.9 1.6-.4 2.3a2 2 0 0 1-2.1 1.7A14 14 0 0 1 5.5 6.6a2 2 0 0 1 1.7-2.1z" fill="#fff"/>',
  laptop: '<rect x="5.5" y="5.5" width="13" height="9.5" rx="1.6" fill="none" stroke="#fff" stroke-width="2"/><path d="M3 18.2h18" stroke="#fff" stroke-width="2.2" stroke-linecap="round"/>',
  cloud: '<path d="M7.5 18a4 4 0 0 1-.6-8 5.5 5.5 0 0 1 10.6 1.3A3.4 3.4 0 0 1 17 18z" fill="#fff"/>',
  filter: '<path d="M5 7h14M7.5 12h9M10 17h4" stroke="#fff" stroke-width="2.4" stroke-linecap="round"/>',
  more: '<path d="M12 6v12M6 12h12" stroke="#fff" stroke-width="2.6" stroke-linecap="round"/>',
};
const TINT = { email: '#FF6A55', chat: '#7C5CFF', hook: '#FF9F1C', sheet: '#1FAE4B', bot: '#2F8CFF', phone: '#14B8A6', laptop: '#24302A', cloud: '#5AA9FF', filter: '#1FAE4B', more: '#B9C4BE' };
const icon = (k, s = 40, r = 12) => `<div class="ico" style="width:${s}px;height:${s}px;border-radius:${r}px;background:${TINT[k]}"><svg width="${Math.round(s * 0.6)}" height="${Math.round(s * 0.6)}" viewBox="0 0 24 24">${G[k]}</svg></div>`;

const TAB = {
  home: (c) => `<svg width="24" height="24" viewBox="0 0 24 24"><path d="M5 6.5A2.5 2.5 0 0 1 7.5 4h9A2.5 2.5 0 0 1 19 6.5v6a2.5 2.5 0 0 1-2.5 2.5H11l-4 3.5V15h0A2.5 2.5 0 0 1 5 12.5z" fill="${c}"/></svg>`,
  rules: (c) => `<svg width="24" height="24" viewBox="0 0 24 24"><path d="M4 7h9M17 7h3M4 17h3M11 17h9" stroke="${c}" stroke-width="2.2" stroke-linecap="round"/><circle cx="15" cy="7" r="2.4" fill="none" stroke="${c}" stroke-width="2.2"/><circle cx="9" cy="17" r="2.4" fill="none" stroke="${c}" stroke-width="2.2"/></svg>`,
  activity: (c) => `<svg width="24" height="24" viewBox="0 0 24 24"><path d="M3.5 12.5h3.5l2.5-6 4.5 12 2.5-6h4" fill="none" stroke="${c}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  settings: (c) => `<svg width="24" height="24" viewBox="0 0 24 24"><circle cx="12" cy="12" r="3" fill="none" stroke="${c}" stroke-width="2.2"/><path d="M12 3.5v2.2M12 18.3v2.2M3.5 12h2.2M18.3 12h2.2M6 6l1.6 1.6M16.4 16.4 18 18M6 18l1.6-1.6M16.4 7.6 18 6" stroke="${c}" stroke-width="2.2" stroke-linecap="round"/></svg>`,
};
const tabs = (on) => `<nav class="tabs">${[['Places', 'home'], ['Rules', 'rules'], ['Activity', 'activity'], ['Settings', 'settings']].map(([l, k]) => `<div class="tab${k === on ? ' on' : ''}">${TAB[k](k === on ? '#1FAE4B' : '#C2CCC6')}${l}</div>`).join('')}</nav>`;
const chev = '<svg width="14" height="14" viewBox="0 0 24 24"><path d="M9 5l7 7-7 7" fill="none" stroke="#B5C0BA" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const SCREENS = {};

// ------------------------------------------------------------- 1 destinations (home)
SCREENS.home = {
  out: OUT('home'),
  html: () => page(CSS + `
.top{position:absolute;top:58px;left:20px;right:20px;height:40px;display:flex;align-items:center;justify-content:space-between}
.brand{display:flex;align-items:center;gap:9px;font-size:18px;font-weight:800;letter-spacing:-.3px}
.live{display:flex;align-items:center;gap:7px;height:32px;padding:0 12px;border-radius:16px;background:var(--soft);color:var(--green);font-size:13px;font-weight:700}
.live i{width:8px;height:8px;border-radius:50%;background:var(--green)}
h1{position:absolute;top:112px;left:20px;margin:0;font-size:32px;font-weight:800;letter-spacing:-.8px}
.sub{position:absolute;top:154px;left:20px;font-size:14px;font-weight:500;color:var(--muted)}
.list{top:190px;padding:4px 0}
.row{display:flex;align-items:center;gap:12px;height:66px;padding:0 14px}
.row + .row{border-top:1px solid var(--line)}
.row .t{flex:1;min-width:0}
.row b{display:block;font-size:16px;font-weight:700;letter-spacing:-.2px}
.row small{display:block;font-size:12.5px;font-weight:500;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.sec{position:absolute;top:546px;left:20px;right:20px;display:flex;justify-content:space-between;align-items:baseline}
.sec h3{margin:0;font-size:18px;font-weight:800;letter-spacing:-.3px}
.sec span{font-size:13px;font-weight:700;color:var(--green)}
.recent{top:580px;padding:4px 0}
.msg{display:flex;gap:12px;padding:12px 14px;align-items:flex-start}
.msg + .msg{border-top:1px solid var(--line)}
.av{width:36px;height:36px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:14px;font-weight:800;color:#fff;flex:none}
.msg .t{flex:1;min-width:0}
.msg .h{display:flex;justify-content:space-between;font-size:14.5px;font-weight:700}
.msg .h em{font-style:normal;font-size:12px;font-weight:600;color:var(--muted)}
.msg p{margin:2px 0 6px;font-size:13px;font-weight:500;color:#3C4A42;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.to{display:flex;gap:6px}
.to span{display:inline-flex;align-items:center;gap:4px;height:22px;padding:0 8px;border-radius:11px;background:var(--soft);color:#178A3D;font-size:11px;font-weight:700}
`, `
${statusBar('#0F1B14')}
<div class="top"><div class="brand">${mark(30)}Textferry</div><div class="live"><i></i>Forwarding on</div></div>
<h1>Destinations</h1>
<div class="sub">Every new text goes to these places</div>
<div class="card list">
  <div class="row">${icon('email')}<div class="t"><b>Email</b><small>work@example.com</small></div><div class="tog"><i></i></div></div>
  <div class="row">${icon('chat')}<div class="t"><b>Team chat</b><small>#ops-alerts</small></div><div class="tog"><i></i></div></div>
  <div class="row">${icon('hook')}<div class="t"><b>Webhook</b><small>example.com/hooks/sms</small></div><div class="tog"><i></i></div></div>
  <div class="row">${icon('sheet')}<div class="t"><b>Sheet</b><small>Text log</small></div><div class="tog off"><i></i></div></div>
  <div class="row">${icon('phone')}<div class="t"><b>Second phone</b><small>+1 555 0142</small></div><div class="tog"><i></i></div></div>
</div>
<div class="sec"><h3>Just sent</h3><span>See all</span></div>
<div class="card recent">
  <div class="msg"><div class="av" style="background:#2F8CFF">B</div><div class="t"><div class="h">Bank<em>9:41</em></div><p>Your sign-in code is 662 194</p><div class="to"><span>Email</span><span>Team chat</span></div></div></div>
  <div class="msg"><div class="av" style="background:#FF9F1C">D</div><div class="t"><div class="h">Delivery<em>9:12</em></div><p>Your parcel arrives today by 6 pm</p><div class="to"><span>Sheet</span></div></div></div>
</div>
${tabs('home')}
${homeIndicator('#0F1B14')}
`),
};

// ------------------------------------------------------------- 2 add a destination
// The tiles sit on a fixed grid (16 px margins, two 179 px columns, 12 px gaps, 120 px rows from
// y 158), so the template can lay a copy of one exactly over it.
// Team chat (row 1, right) and Webhook (row 3, left) pop out of this grid on board 2 of the
// template, so they are not neighbours: a popped tile is bigger than its slot.
const TILES = [
  ['email', 'Email', 'Send to an inbox'],
  ['chat', 'Team chat', 'Post in a channel'],
  ['sheet', 'Sheet', 'Add each text as a row'],
  ['bot', 'Bot', 'Message your own bot'],
  ['hook', 'Webhook', 'Call any web address'],
  ['phone', 'Another phone', 'Text a second number'],
  ['laptop', 'Computer', 'Show on your desktop'],
  ['cloud', 'Cloud folder', 'Save each text as a file'],
];
SCREENS.add = {
  out: OUT('add'),
  html: () => page(CSS + `
.search{position:absolute;top:106px;left:16px;right:16px;height:38px;border-radius:12px;background:#E7ECE9;display:flex;align-items:center;gap:8px;padding:0 12px;font-size:15px;font-weight:500;color:#8C9992}
.tile{position:absolute;width:179px;height:120px;background:#fff;border-radius:20px;box-shadow:0 4px 16px rgba(15,27,20,.05);padding:14px}
.tile b{position:absolute;left:14px;top:66px;font-size:16px;font-weight:700;letter-spacing:-.2px}
.tile small{position:absolute;left:14px;right:10px;top:89px;font-size:12px;font-weight:500;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.tile .plus{position:absolute;right:12px;top:14px;width:26px;height:26px;border-radius:50%;background:var(--soft);display:flex;align-items:center;justify-content:center}
.foot{position:absolute;left:16px;right:16px;top:700px;height:84px;border-radius:20px;border:1.5px dashed #C9D3CD;display:flex;align-items:center;gap:12px;padding:0 16px;font-size:14px;font-weight:600;color:var(--muted)}
.foot b{display:block;font-size:15.5px;color:var(--ink)}
`, `
${statusBar('#0F1B14')}
<div class="nav"><span class="l">Cancel</span><b>Add destination</b><span class="r"></span></div>
<div class="search"><svg width="16" height="16" viewBox="0 0 24 24"><circle cx="11" cy="11" r="6.5" fill="none" stroke="#8C9992" stroke-width="2.4"/><path d="M16 16l4 4" stroke="#8C9992" stroke-width="2.6" stroke-linecap="round"/></svg>Search destinations</div>
${TILES.map(([k, t, d], i) => `<div class="tile" style="left:${16 + (i % 2) * 191}px;top:${158 + Math.floor(i / 2) * 132}px">${icon(k, 42, 13)}<span class="plus"><svg width="12" height="12" viewBox="0 0 24 24"><path d="M12 5v14M5 12h14" stroke="#1FAE4B" stroke-width="3.2" stroke-linecap="round"/></svg></span><b>${t}</b><small>${d}</small></div>`).join('')}
<div class="foot">${icon('more', 40, 12)}<div><b>Something else?</b>Add a web address</div></div>
${homeIndicator('#0F1B14')}
`),
};

// ------------------------------------------------------------- 3 lock screen with a forwarded code
SCREENS.lock = {
  out: OUT('lock'),
  html: () => page(`
body{background:radial-gradient(120% 70% at 20% 10%,#7BE08A 0,rgba(123,224,138,0) 60%),radial-gradient(100% 60% at 90% 70%,#0E7F5C 0,rgba(14,127,92,0) 65%),linear-gradient(170deg,#2FB86A 0%,#11695A 55%,#0B3B3A 100%);font-family:'Inter Tight',sans-serif;color:#fff}
.blob{position:absolute;border-radius:50%;filter:blur(2px)}
.lock{position:absolute;top:66px;left:0;right:0;display:flex;justify-content:center}
.date{position:absolute;top:96px;left:0;right:0;text-align:center;font-size:20px;font-weight:600;opacity:.92}
.clock{position:absolute;top:118px;left:0;right:0;text-align:center;font-size:104px;font-weight:700;letter-spacing:-3px;line-height:1.1}
.note{position:absolute;left:12px;right:12px;border-radius:24px;background:rgba(255,255,255,.62);backdrop-filter:blur(20px);color:#0F1B14;padding:13px 14px;display:flex;gap:11px}
.note .t{flex:1;min-width:0}
.note .h{display:flex;justify-content:space-between;font-size:13px;font-weight:600;color:#3A4A41}
.note b{display:block;font-size:15px;font-weight:700;margin-top:1px}
.note p{margin:1px 0 0;font-size:14.5px;font-weight:500;line-height:1.3}
.note.dim{opacity:.92;transform:scale(.97)}
.btn{position:absolute;bottom:44px;width:50px;height:50px;border-radius:50%;background:rgba(10,30,24,.35);display:flex;align-items:center;justify-content:center}
`, `
${statusBar('#FFFFFF')}
<div class="blob" style="width:260px;height:260px;left:-80px;top:470px;background:rgba(120,230,150,.25)"></div>
<div class="blob" style="width:200px;height:200px;right:-60px;top:300px;background:rgba(255,255,255,.12)"></div>
<div class="lock"><svg width="18" height="22" viewBox="0 0 18 22"><rect x="1" y="9" width="16" height="12" rx="3" fill="#fff"/><path d="M4.5 9V6.5a4.5 4.5 0 0 1 9 0V9" fill="none" stroke="#fff" stroke-width="2.2"/></svg></div>
<div class="date">Tuesday 9 June</div>
<div class="clock">9:41</div>
<div class="note" style="top:270px">${mark(38)}<div class="t"><div class="h"><span>Textferry</span><span>now</span></div><b>Sent to your computer and team chat</b><p>Bank: your sign-in code is 662 194</p></div></div>
<div class="note dim" style="top:378px">${mark(38)}<div class="t"><div class="h"><span>Textferry</span><span>12m ago</span></div><b>Added to your sheet</b><p>Delivery: your parcel arrives today</p></div></div>
<div class="btn" style="left:46px"><svg width="20" height="22" viewBox="0 0 24 24"><path d="M8 3h8l-1.5 5h-5zM9.5 8h5v12a1 1 0 0 1-1 1h-3a1 1 0 0 1-1-1z" fill="#fff"/></svg></div>
<div class="btn" style="right:46px"><svg width="24" height="22" viewBox="0 0 24 24"><path d="M4 8a2 2 0 0 1 2-2h2.5l1.5-2h4l1.5 2H18a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z" fill="#fff"/><circle cx="12" cy="12.5" r="3.6" fill="#28584A"/></svg></div>
${homeIndicator('#FFFFFF')}
`),
};

// ------------------------------------------------------------- 4 rules
// The switch card (y 108, 78 tall) and the words card (label at 206, card at 228, 104 tall) are
// at fixed places, so the template can lay copies of them over the screen.
const chip = (w, on = true) => `<span class="w${on ? '' : ' x'}">${w}</span>`;
SCREENS.rules = {
  out: OUT('rules'),
  html: () => page(CSS + `
.sw{top:108px;height:78px;display:flex;align-items:center;gap:12px;padding:0 16px}
.sw .t{flex:1}
.sw b{display:block;font-size:17px;font-weight:700;letter-spacing:-.2px}
.sw small{display:block;font-size:13px;font-weight:500;color:var(--muted);margin-top:2px}
.words{top:248px;height:104px;padding:14px 14px;display:flex;flex-wrap:wrap;gap:8px;align-content:flex-start}
.w{display:inline-flex;align-items:center;gap:6px;height:34px;padding:0 13px;border-radius:17px;background:var(--soft);color:#178A3D;font-size:14.5px;font-weight:700}
.w.x{background:#FDECEC;color:#D64545}
.w.add{background:#fff;border:1.5px dashed #BCC8C1;color:var(--muted)}
.skip{top:398px;height:64px;padding:15px 14px;display:flex;gap:8px}
.from{top:508px;padding:2px 0}
.fr{display:flex;align-items:center;gap:12px;height:54px;padding:0 14px}
.fr + .fr{border-top:1px solid var(--line)}
.fr .av{width:32px;height:32px;border-radius:50%;display:flex;align-items:center;justify-content:center;color:#fff;font-size:13px;font-weight:800}
.fr b{flex:1;font-size:15.5px;font-weight:600}
.quiet{top:712px;height:60px;display:flex;align-items:center;gap:12px;padding:0 16px}
.quiet .t{flex:1}
.quiet b{display:block;font-size:15.5px;font-weight:700}
.quiet small{font-size:12.5px;color:var(--muted);font-weight:500}
`, `
${statusBar('#0F1B14')}
<div class="nav"><span class="l">‹ Back</span><b>Rules</b><span class="r">Done</span></div>
<div class="card sw">${icon('filter', 40, 12)}<div class="t"><b>Use rules</b><small>Only forward texts that match</small></div><div class="tog"><i></i></div></div>
<div class="lab" style="top:226px">SEND TEXTS THAT HAVE</div>
<div class="card words">${['code', 'OTP', 'verify', 'login', 'order', 'delivery'].map((w) => chip(w)).join('')}<span class="w add">+ Add word</span></div>
<div class="lab" style="top:376px">SKIP TEXTS WITH</div>
<div class="card skip">${['promo', 'sale', 'STOP'].map((w) => chip(w, false)).join('')}</div>
<div class="lab" style="top:486px">ONLY FROM THESE SENDERS</div>
<div class="card from">
  <div class="fr"><div class="av" style="background:#2F8CFF">B</div><b>Bank</b>${chev}</div>
  <div class="fr"><div class="av" style="background:#FF9F1C">D</div><b>Delivery</b>${chev}</div>
  <div class="fr"><div class="av" style="background:#7C5CFF">+</div><b>+1 555 0142</b>${chev}</div>
</div>
<div class="lab" style="top:690px">QUIET HOURS</div>
<div class="card quiet"><div class="t"><b>11 pm to 7 am</b><small>Hold texts until morning</small></div><div class="tog off"><i></i></div></div>
${homeIndicator('#0F1B14')}
`),
};

// ------------------------------------------------------------- 5 activity
SCREENS.activity = {
  out: OUT('activity'),
  html: () => page(CSS + `
.top{position:absolute;top:58px;left:20px;right:20px;height:40px;display:flex;align-items:center;justify-content:space-between}
.top h1{margin:0;font-size:30px;font-weight:800;letter-spacing:-.8px}
.pill{height:32px;padding:0 12px;border-radius:16px;background:#fff;box-shadow:0 2px 8px rgba(15,27,20,.06);display:flex;align-items:center;gap:6px;font-size:13px;font-weight:700}
.sum{top:112px;height:118px;padding:16px;display:flex;gap:10px}
.st{flex:1;border-radius:14px;background:var(--bg);padding:12px}
.st b{display:block;font-size:26px;font-weight:800;letter-spacing:-.6px}
.st small{font-size:12px;font-weight:600;color:var(--muted)}
.st.g b{color:var(--green)}
.safe{position:absolute;top:244px;left:16px;right:16px;height:44px;border-radius:14px;background:var(--soft);display:flex;align-items:center;gap:9px;padding:0 14px;font-size:13px;font-weight:600;color:#178A3D}
.feed{top:302px;padding:2px 0}
.it{display:flex;gap:12px;padding:12px 14px;align-items:flex-start}
.it + .it{border-top:1px solid var(--line)}
.it .av{width:38px;height:38px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:14px;font-weight:800;color:#fff;flex:none}
.it .t{flex:1;min-width:0}
.it .h{display:flex;justify-content:space-between;font-size:15px;font-weight:700}
.it .h em{font-style:normal;font-size:12px;font-weight:600;color:var(--muted)}
.it p{margin:2px 0 7px;font-size:13.5px;font-weight:500;color:#3C4A42;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.to{display:flex;gap:6px;align-items:center}
.to span{display:inline-flex;align-items:center;height:22px;padding:0 8px;border-radius:11px;background:var(--soft);color:#178A3D;font-size:11px;font-weight:700}
.to i{font-style:normal;font-size:11px;font-weight:700;color:var(--green);margin-left:auto}
`, `
${statusBar('#0F1B14')}
<div class="top"><h1>Activity</h1><div class="pill">Today<svg width="12" height="12" viewBox="0 0 24 24"><path d="M6 9l6 6 6-6" fill="none" stroke="#0F1B14" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/></svg></div></div>
<div class="card sum"><div class="st g"><b>128</b><small>texts sent</small></div><div class="st"><b>3</b><small>places</small></div><div class="st"><b>0</b><small>failed</small></div></div>
<div class="safe"><svg width="16" height="18" viewBox="0 0 18 22"><rect x="1" y="9" width="16" height="12" rx="3" fill="#1FAE4B"/><path d="M4.5 9V6.5a4.5 4.5 0 0 1 9 0V9" fill="none" stroke="#1FAE4B" stroke-width="2.4"/></svg>Passcode lock is on</div>
<div class="card feed">
  <div class="it"><div class="av" style="background:#2F8CFF">B</div><div class="t"><div class="h">Bank<em>9:41</em></div><p>Your sign-in code is 662 194</p><div class="to"><span>Email</span><span>Team chat</span><i>Sent</i></div></div></div>
  <div class="it"><div class="av" style="background:#FF9F1C">D</div><div class="t"><div class="h">Delivery<em>9:12</em></div><p>Your parcel arrives today by 6 pm</p><div class="to"><span>Sheet</span><i>Sent</i></div></div></div>
  <div class="it"><div class="av" style="background:#FF6A55">M</div><div class="t"><div class="h">Mom<em>8:57</em></div><p>Call me when you land</p><div class="to"><span>Email</span><i>Sent</i></div></div></div>
  <div class="it"><div class="av" style="background:#7C5CFF">+</div><div class="t"><div class="h">+1 555 0142<em>8:30</em></div><p>Standup moved to 10:30</p><div class="to"><span>Team chat</span><i>Sent</i></div></div></div>
  <div class="it"><div class="av" style="background:#14B8A6">C</div><div class="t"><div class="h">Clinic<em>8:02</em></div><p>Reminder: your visit is on Friday at 9</p><div class="to"><span>Email</span><span>Second phone</span><i>Sent</i></div></div></div>
</div>
${tabs('activity')}
${homeIndicator('#0F1B14')}
`),
};

module.exports = { SCREENS, TILES, TINT };
