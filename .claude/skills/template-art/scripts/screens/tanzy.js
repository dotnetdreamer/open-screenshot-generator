// Tanzy demo screens.
const path = require('path');
const { img, statusBar, homeIndicator, page, ROOT } = require('./common');
const OUT = (n) => path.resolve(ROOT, 'public/data/projects', `tanzy-screen-${n}.png`);
const mascot = (n) => img(`elements/images/mascots/mascot-apricot-${n}.png`);
const portrait = (n) => img(`elements/images/portraits/portrait-as${n}.png`);

const CSS = `
:root{--ink:#2B140A;--muted:#8C6A58;--orange:#FF6B1A;--orange2:#FF8F3F;--cream:#FFF6EC;--line:#F3E3D3;--yellow:#FFD23F;--pink:#FF5C8A;--green:#2FBF71}
body{background:var(--cream);font-family:'Plus Jakarta Sans',sans-serif;color:var(--ink)}
.fr{font-family:'Fredoka',sans-serif}
.card{background:#fff;border-radius:22px;box-shadow:0 6px 18px rgba(120,50,0,.08)}
.hdr{position:absolute;top:58px;left:18px;right:18px;display:flex;align-items:center;justify-content:space-between;height:44px}
.hdr .t{font-family:'Fredoka',sans-serif;font-weight:600;font-size:21px}
.ib{width:42px;height:42px;border-radius:50%;background:#fff;display:flex;align-items:center;justify-content:center;box-shadow:0 3px 10px rgba(120,50,0,.08)}
.btn{display:flex;align-items:center;justify-content:center;gap:8px;height:58px;border-radius:999px;background:linear-gradient(90deg,#FF6B1A,#FF8F3F);color:#fff;font-family:'Fredoka',sans-serif;font-weight:600;font-size:19px;box-shadow:0 8px 20px rgba(255,107,26,.35)}
.chip{display:inline-flex;align-items:center;gap:6px;height:32px;padding:0 12px;border-radius:999px;background:#FFE9D6;color:#C24E0C;font-weight:700;font-size:13px}
.tabs{position:absolute;left:0;right:0;bottom:0;height:86px;background:#fff;border-top:1px solid var(--line);display:flex;justify-content:space-around;padding-top:10px}
.tab{display:flex;flex-direction:column;align-items:center;gap:3px;font-size:11px;font-weight:700;color:#C3AA9A}
.tab.on{color:var(--orange)}
`;
const I = {
  back: '<svg width="20" height="20" viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7" fill="none" stroke="#2B140A" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  dots: '<svg width="20" height="20" viewBox="0 0 24 24"><circle cx="5" cy="12" r="2" fill="#2B140A"/><circle cx="12" cy="12" r="2" fill="#2B140A"/><circle cx="19" cy="12" r="2" fill="#2B140A"/></svg>',
  spark: (c = '#FF6B1A', s = 18) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24"><path d="M12 2c.6 4.6 3.4 7.4 8 8-4.6.6-7.4 3.4-8 8-.6-4.6-3.4-7.4-8-8 4.6-.6 7.4-3.4 8-8z" fill="${c}"/></svg>`,
  check: '<svg width="14" height="14" viewBox="0 0 16 16"><path d="M3.5 8.5l3 3 6-7" fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  sun: (c = '#FFB21A', s = 22) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24"><circle cx="12" cy="12" r="5" fill="${c}"/>${[0, 45, 90, 135, 180, 225, 270, 315].map((a) => `<rect x="11" y="1.5" width="2" height="4" rx="1" fill="${c}" transform="rotate(${a} 12 12)"/>`).join('')}</svg>`,
  send: '<svg width="20" height="20" viewBox="0 0 24 24"><path d="M12 19V6M6.5 11.5 12 6l5.5 5.5" fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  mic: '<svg width="20" height="20" viewBox="0 0 24 24"><rect x="9" y="3" width="6" height="11" rx="3" fill="#8C6A58"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21" fill="none" stroke="#8C6A58" stroke-width="2" stroke-linecap="round"/></svg>',
  timer: '<svg width="16" height="16" viewBox="0 0 24 24"><circle cx="12" cy="13" r="8" fill="none" stroke="#C24E0C" stroke-width="2.4"/><path d="M12 9v4l2.5 2M9.5 2.5h5" fill="none" stroke="#C24E0C" stroke-width="2.4" stroke-linecap="round"/></svg>',
  home: (c) => `<svg width="24" height="24" viewBox="0 0 24 24"><path d="M4 10.5 12 4l8 6.5V19a1 1 0 0 1-1 1h-4.5v-5.5h-5V20H5a1 1 0 0 1-1-1z" fill="${c}"/></svg>`,
  chat: (c) => `<svg width="24" height="24" viewBox="0 0 24 24"><path d="M4 6.5C4 5.1 5.1 4 6.5 4h11C18.9 4 20 5.1 20 6.5v8c0 1.4-1.1 2.5-2.5 2.5H10l-4.5 3.5V17h0C4.6 17 4 16.4 4 15.5z" fill="${c}"/></svg>`,
  list: (c) => `<svg width="24" height="24" viewBox="0 0 24 24"><rect x="4" y="5" width="16" height="3" rx="1.5" fill="${c}"/><rect x="4" y="10.5" width="16" height="3" rx="1.5" fill="${c}"/><rect x="4" y="16" width="10" height="3" rx="1.5" fill="${c}"/></svg>`,
  user: (c) => `<svg width="24" height="24" viewBox="0 0 24 24"><circle cx="12" cy="8.5" r="4" fill="${c}"/><path d="M4.5 20c.6-4 3.6-6.3 7.5-6.3s6.9 2.3 7.5 6.3z" fill="${c}"/></svg>`,
};
const tabs = (on) => `<nav class="tabs">${[['Today', 'home'], ['Ask', 'chat'], ['Routine', 'list'], ['Me', 'user']].map(([l, i]) => `<div class="tab${l === on ? ' on' : ''}">${I[i](l === on ? '#FF6B1A' : '#D9C4B6')}${l}</div>`).join('')}</nav>`;

// small flat food icons
const FOOD = {
  carrot: '<svg width="30" height="30" viewBox="0 0 32 32"><path d="M8 26 21 9c2-2 5 1 3 3L9 27c-.8.6-1.6-.2-1-1z" fill="#FF7A1A"/><path d="M12 21l2 2M15 17l2 2M18 13l2 2" stroke="#E0560A" stroke-width="1.6" stroke-linecap="round"/><path d="M22 9c0-3 1-5 3-6-.2 2 .2 3 1 4 1-1 3-1 4-.5-1.5 1-2.5 2.5-3 4z" fill="#2FBF71"/></svg>',
  tomato: '<svg width="30" height="30" viewBox="0 0 32 32"><circle cx="16" cy="18" r="10" fill="#FF4D3D"/><path d="M16 8l2 3 3.5-1-1.5 3 3 1.5-3.5 1L16 13l-3.5 2.5-3.5-1 3-1.5L10.5 10l3.5 1z" fill="#2FBF71"/><ellipse cx="12" cy="16" rx="2.4" ry="1.4" fill="#fff" opacity=".45"/></svg>',
  fish: '<svg width="30" height="30" viewBox="0 0 32 32"><path d="M4 16c5-7 14-8 20-2l4-4v12l-4-4c-6 6-15 5-20-2z" fill="#FF9A7A"/><circle cx="10" cy="14.5" r="1.4" fill="#2B140A"/><path d="M14 12c1 2 1 6 0 8" fill="none" stroke="#F27A5A" stroke-width="1.5"/></svg>',
  almond: '<svg width="30" height="30" viewBox="0 0 32 32"><path d="M16 4c6 5 8 12 5 19-2 4-8 4-10 0-3-7-1-14 5-19z" fill="#C8834A"/><path d="M16 8c2 4 2.6 9 1 14" fill="none" stroke="#A86630" stroke-width="1.5" stroke-linecap="round"/></svg>',
  water: '<svg width="30" height="30" viewBox="0 0 32 32"><path d="M16 4c5 7 8 11 8 15a8 8 0 0 1-16 0c0-4 3-8 8-15z" fill="#3DA9FF"/><ellipse cx="13" cy="19" rx="2" ry="3" fill="#fff" opacity=".5"/></svg>',
};

const SCREENS = {};

// ------------------------------------------------------------- 1 skin check
SCREENS.scan = {
  out: OUT('scan'),
  html: () => page(CSS + `
.photo{position:absolute;top:114px;left:16px;right:16px;height:388px;border-radius:30px;overflow:hidden;background:radial-gradient(circle at 50% 30%,#FFE1C4,#FFB98A 70%,#FF9B66)}
.photo img{position:absolute;left:50%;bottom:-4px;width:330px;transform:translateX(-50%)}
.br{position:absolute;width:44px;height:44px;border:4px solid #fff;border-radius:6px}
.scanline{position:absolute;left:26px;right:26px;top:180px;height:4px;border-radius:2px;background:linear-gradient(90deg,transparent,#fff,transparent);box-shadow:0 0 18px 6px rgba(255,255,255,.55)}
.tag{position:absolute;display:flex;align-items:center;gap:6px;height:30px;padding:0 11px 0 8px;border-radius:999px;background:rgba(255,255,255,.92);font-weight:700;font-size:12.5px;box-shadow:0 4px 12px rgba(0,0,0,.08)}
.tag i{width:10px;height:10px;border-radius:50%}
.res{position:absolute;top:520px;left:16px;right:16px;padding:16px 18px}
.res .k{font-size:12px;font-weight:700;color:var(--muted);text-transform:uppercase;letter-spacing:.8px}
.res .v{font-family:'Fredoka',sans-serif;font-weight:600;font-size:28px;margin-top:2px}
.res .d{font-size:14px;color:var(--muted);font-weight:600}
.meter{margin-top:12px}
.meter .row{display:flex;justify-content:space-between;font-size:13px;font-weight:700;margin-bottom:6px}
.meter .bar{height:10px;border-radius:5px;background:#FBE7D6;overflow:hidden;margin-bottom:10px}
.meter .bar i{display:block;height:100%;border-radius:5px;background:linear-gradient(90deg,#FFB21A,#FF6B1A)}
.cta{position:absolute;left:16px;right:16px;bottom:34px}
`, `
${statusBar()}
<div class="hdr"><div class="ib">${I.back}</div><div class="t">Skin check</div><div class="ib">${I.spark()}</div></div>
<div class="photo"><img src="${portrait('203786863')}">
  <div class="br" style="left:22px;top:22px;border-right:0;border-bottom:0"></div><div class="br" style="right:22px;top:22px;border-left:0;border-bottom:0"></div>
  <div class="br" style="left:22px;bottom:22px;border-right:0;border-top:0"></div><div class="br" style="right:22px;bottom:22px;border-left:0;border-top:0"></div>
  <div class="scanline"></div>
  <div class="tag" style="left:26px;top:92px"><i style="background:#2FBF71"></i>Even tone</div>
  <div class="tag" style="right:24px;top:140px"><i style="background:#FFB21A"></i>Dry cheeks</div>
  <div class="tag" style="left:40px;top:250px"><i style="background:#FF5C8A"></i>Needs SPF</div>
</div>
<div class="res card"><div class="k">Your skin type</div><div class="v">Type III</div><div class="d">Burns sometimes, tans slowly</div>
  <div class="meter"><div class="row"><span>Sun sensitivity</span><span>Medium</span></div><div class="bar"><i style="width:55%"></i></div>
  <div class="row"><span>Hydration</span><span>62%</span></div><div class="bar"><i style="width:62%"></i></div></div></div>
<div class="cta"><div class="btn">See my sun plan</div></div>
${homeIndicator()}`),
};

// ------------------------------------------------------------- 2 chat
SCREENS.chat = {
  out: OUT('chat'),
  html: () => page(CSS + `
.who{position:absolute;top:58px;left:18px;right:18px;display:flex;align-items:center;gap:10px;height:48px}
.who img{width:46px;height:48px;object-fit:contain}
.who b{display:block;font-family:'Fredoka',sans-serif;font-weight:600;font-size:19px;line-height:1.05}
.who span{font-size:12.5px;color:var(--muted);font-weight:600}
.who span i{display:inline-block;width:8px;height:8px;border-radius:50%;background:#2FBF71;margin-right:5px}
.day{position:absolute;top:122px;left:0;right:0;text-align:center;font-size:12px;font-weight:700;color:#C3AA9A}
.me{position:absolute;right:16px;top:150px;max-width:270px;padding:12px 16px;border-radius:22px 22px 6px 22px;background:linear-gradient(135deg,#FF6B1A,#FF8F3F);color:#fff;font-weight:700;font-size:15.5px;line-height:1.35}
.ai{position:absolute;left:16px;top:232px;right:46px;padding:14px 16px;border-radius:22px 22px 22px 6px;font-size:15px;line-height:1.45;font-weight:500}
.ai b{color:#C24E0C}
.uvbox{display:flex;gap:8px;margin-top:10px}
.uvbox div{flex:1;border-radius:14px;background:#FFF3E6;padding:8px 10px;font-size:12px;font-weight:700;color:var(--muted)}
.uvbox div b{display:block;font-family:'Fredoka',sans-serif;font-size:19px;color:var(--ink)}
.me2{position:absolute;right:16px;top:430px;padding:12px 16px;border-radius:22px 22px 6px 22px;background:linear-gradient(135deg,#FF6B1A,#FF8F3F);color:#fff;font-weight:700;font-size:15.5px}
.ai2{position:absolute;left:16px;top:494px;right:70px;padding:12px 16px;border-radius:22px 22px 22px 6px;font-size:15px;line-height:1.45;font-weight:500}
.chips{position:absolute;left:16px;right:0;top:600px;display:flex;flex-wrap:wrap;gap:8px}
.chips span{height:36px;padding:0 14px;border-radius:999px;background:#fff;border:1.5px solid #FFD5B5;font-weight:700;font-size:13.5px;display:flex;align-items:center;gap:6px}
.input{position:absolute;left:14px;right:14px;bottom:30px;height:58px;border-radius:999px;background:#fff;box-shadow:0 6px 18px rgba(120,50,0,.1);display:flex;align-items:center;gap:10px;padding:0 8px 0 20px;color:#B9A090;font-weight:600;font-size:15px}
.input .go{margin-left:auto;width:44px;height:44px;border-radius:50%;background:var(--orange);display:flex;align-items:center;justify-content:center}
`, `
${statusBar()}
<div class="who"><img src="${mascot('happy')}"><div><b>Tanzy</b><span><i></i>Your sun buddy</span></div><div class="ib" style="margin-left:auto">${I.dots}</div></div>
<div class="day">Today, 10:24 AM</div>
<div class="me">Do I need SPF on a cloudy day?</div>
<div class="ai card">Yes! <b>Most UV gets through clouds</b>, so your skin still needs it. Use SPF 30 or higher and top it up every 2 hours outside.
  <div class="uvbox"><div>UV now<b>6 · High</b></div><div>Reapply at<b>12:30 PM</b></div></div></div>
<div class="me2">And after the beach?</div>
<div class="ai2 card">A cool shower, then aloe. Your skin will thank you.</div>
<div class="chips"><span>${I.sun('#FFB21A', 16)} Best time to tan</span><span>What to wear</span><span>After-sun care</span><span>Glow snacks</span></div>
<div class="input">Ask Tanzy anything ${I.mic}<div class="go">${I.send}</div></div>
${homeIndicator()}`),
};

// ------------------------------------------------------------- 3 routine
const task = (done, text, sub, chip) => `<div class="tk"><div class="cb${done ? ' on' : ''}">${done ? I.check : ''}</div><div style="flex:1"><b${done ? ' class="done"' : ''}>${text}</b>${sub ? `<span>${sub}</span>` : ''}</div>${chip ? `<span class="chip">${chip}</span>` : ''}</div>`;
SCREENS.routine = {
  out: OUT('routine'),
  html: () => page(CSS + `
.uv{position:absolute;top:110px;left:16px;right:16px;height:150px;border-radius:28px;background:linear-gradient(140deg,#FF6B1A,#FFA24A);color:#fff;padding:18px 20px;overflow:hidden}
.uv small{font-weight:700;font-size:12.5px;opacity:.9;text-transform:uppercase;letter-spacing:.8px}
.uv .big{font-family:'Fredoka',sans-serif;font-weight:700;font-size:46px;line-height:1;margin-top:4px}
.uv .big span{font-size:20px;font-weight:600;margin-left:6px}
.uv .when{font-weight:600;font-size:14px;margin-top:6px;opacity:.95}
.uv .ring{position:absolute;right:18px;top:22px;width:104px;height:104px}
.sec{position:absolute;left:24px;font-family:'Fredoka',sans-serif;font-weight:600;font-size:17px}
.box{position:absolute;left:16px;right:16px;padding:4px 14px}
.tk{display:flex;align-items:center;gap:12px;min-height:58px;border-bottom:1px solid var(--line)}
.tk:last-child{border-bottom:0}
.tk b{display:block;font-weight:700;font-size:15px}
.tk b.done{color:#B9A090;text-decoration:line-through}
.tk span{font-size:12.5px;color:var(--muted);font-weight:600}
.cb{width:28px;height:28px;border-radius:50%;border:2px solid #FFC9A3;display:flex;align-items:center;justify-content:center;flex:none}
.cb.on{background:var(--orange);border-color:var(--orange)}
`, `
${statusBar()}
<div class="hdr"><div class="t">Today's plan</div><div class="ib">${I.dots}</div></div>
<div class="uv"><small>UV index</small><div class="big">8<span>Very high</span></div><div class="when">Peak from 12 PM to 3 PM</div>
  <svg class="ring" viewBox="0 0 104 104"><circle cx="52" cy="52" r="42" fill="none" stroke="rgba(255,255,255,.3)" stroke-width="10"/><circle cx="52" cy="52" r="42" fill="none" stroke="#fff" stroke-width="10" stroke-linecap="round" stroke-dasharray="${(2 * Math.PI * 42 * 0.73).toFixed(1)} 999" transform="rotate(-90 52 52)"/><g transform="translate(36 36)">${I.sun('#FFFFFF', 32)}</g></svg></div>
<div class="sec" style="top:280px">Before you go out</div>
<div class="box card" style="top:308px">${task(true, 'SPF 50 on face and body', '15 minutes before', '')}${task(true, 'Lip balm with SPF', '', '')}${task(false, 'Sunglasses and a hat', '', '')}</div>
<div class="sec" style="top:510px">In the sun</div>
<div class="box card" style="top:538px">${task(false, 'Reapply sunscreen', 'Every 2 hours', I.timer + ' 1:30 PM')}${task(false, 'Shade from 12 to 3', 'UV is highest', '')}</div>
<div class="sec" style="top:684px">After</div>
<div class="box card" style="top:712px">${task(false, 'Cool shower and aloe', '', '')}</div>
${homeIndicator()}`),
};

// ------------------------------------------------------------- 4 glow food
const food = (icon, name, sub, done) => `<div class="fd"><div class="fi">${FOOD[icon]}</div><div style="flex:1"><b>${name}</b><span>${sub}</span></div><div class="cb${done ? ' on' : ''}">${done ? I.check : ''}</div></div>`;
SCREENS.food = {
  out: OUT('food'),
  html: () => page(CSS + `
.top{position:absolute;top:110px;left:16px;right:16px;height:118px;border-radius:28px;background:linear-gradient(140deg,#FFE3C8,#FFD0A8);padding:18px 20px;overflow:hidden}
.top b{font-family:'Fredoka',sans-serif;font-weight:600;font-size:23px;display:block;line-height:1.05;margin-bottom:4px}
.top span{font-size:14px;font-weight:600;color:#8C5A3A}
.top img{position:absolute;right:-14px;bottom:-22px;height:104px}
.sec{position:absolute;left:24px;font-family:'Fredoka',sans-serif;font-weight:600;font-size:17px}
.box{position:absolute;left:16px;right:16px;padding:4px 14px}
.fd{display:flex;align-items:center;gap:12px;height:62px;border-bottom:1px solid var(--line)}
.fd:last-child{border-bottom:0}
.fd b{display:block;font-weight:700;font-size:15px}
.fd span{font-size:12.5px;color:var(--muted);font-weight:600}
.fi{width:42px;height:42px;border-radius:14px;background:#FFF3E6;display:flex;align-items:center;justify-content:center}
.cb{width:28px;height:28px;border-radius:50%;border:2px solid #FFC9A3;display:flex;align-items:center;justify-content:center;flex:none}
.cb.on{background:var(--orange);border-color:var(--orange)}
.water{position:absolute;left:16px;right:16px;padding:14px 16px}
.water .row{display:flex;justify-content:space-between;align-items:center;font-weight:700;font-size:15px}
.glasses{display:flex;gap:6px;margin-top:10px}
.glasses i{flex:1;height:30px;border-radius:8px;background:#E6F3FF}
.glasses i.on{background:linear-gradient(180deg,#7CC6FF,#3DA9FF)}
.cta{position:absolute;left:16px;right:16px;bottom:34px}
`, `
${statusBar()}
<div class="hdr"><div class="ib">${I.back}</div><div class="t">Glow food</div><div class="ib">${I.dots}</div></div>
<div class="top"><b>Eat for<br>your glow</b><span>Picked for today's sun</span><img src="${mascot('hat')}"></div>
<div class="sec" style="top:248px">Nutrients</div>
<div class="box card" style="top:276px">${food('carrot', 'Beta carotene', 'Carrots, mango, sweet potato', true)}${food('tomato', 'Lycopene', 'Tomatoes, watermelon', true)}${food('fish', 'Omega 3', 'Salmon, walnuts', false)}${food('almond', 'Vitamin E', 'Almonds, sunflower seeds', false)}</div>
<div class="sec" style="top:556px">Hydration</div>
<div class="water card" style="top:584px"><div class="row"><span style="display:flex;align-items:center;gap:10px"><span class="fi">${FOOD.water}</span>Drink 2 L of water</span><span style="color:#3DA9FF">5 of 8</span></div><div class="glasses">${[1, 1, 1, 1, 1, 0, 0, 0].map((g) => `<i class="${g ? 'on' : ''}"></i>`).join('')}</div></div>
<div class="cta"><div class="btn">Make my snack list</div></div>
${homeIndicator()}`),
};

// ------------------------------------------------------------- 5 today (alerts)
SCREENS.today = {
  out: OUT('today'),
  html: () => page(CSS + `
.hi{position:absolute;top:60px;left:20px;right:20px;display:flex;align-items:center;gap:10px}
.hi b{font-family:'Fredoka',sans-serif;font-weight:600;font-size:24px;display:block;line-height:1.05}
.hi span{font-size:13px;color:var(--muted);font-weight:600}
.hi img{width:52px;height:55px;margin-left:auto;object-fit:contain}
.gauge{position:absolute;top:132px;left:16px;right:16px;height:236px;border-radius:30px;background:linear-gradient(160deg,#FF6B1A,#FFA24A);color:#fff;overflow:hidden}
.gauge svg{position:absolute;left:50%;top:18px;margin-left:-115px}
.gauge .n{position:absolute;left:0;right:0;top:88px;text-align:center;font-family:'Fredoka',sans-serif;font-weight:700;font-size:56px;line-height:1}
.gauge .l{position:absolute;left:0;right:0;top:148px;text-align:center;font-weight:700;font-size:15px}
.gauge .f{position:absolute;left:18px;right:18px;bottom:14px;display:flex;justify-content:space-between;align-items:flex-end;font-size:12px;font-weight:700;opacity:.95}
.gauge .f div{display:flex;flex-direction:column;align-items:center;gap:4px}
.gauge .f i{width:10px;border-radius:5px;background:rgba(255,255,255,.9)}
.timer{position:absolute;top:384px;left:16px;right:16px;height:96px;display:flex;align-items:center;gap:14px;padding:0 16px}
.timer .ring{width:64px;height:64px;flex:none}
.timer b{display:block;font-weight:800;font-size:16px}
.timer span{font-size:13px;color:var(--muted);font-weight:600}
.sunbar{position:absolute;top:496px;left:16px;right:16px;padding:14px 16px}
.sunbar .row{display:flex;justify-content:space-between;font-weight:700;font-size:15px}
.sunbar .bar{height:12px;border-radius:6px;background:#FBE7D6;margin-top:10px;overflow:hidden}
.sunbar .bar i{display:block;height:100%;width:70%;border-radius:6px;background:linear-gradient(90deg,#FFB21A,#FF6B1A)}
.nx{position:absolute;top:590px;left:16px;right:16px;padding:14px 16px;display:flex;gap:12px;align-items:center}
.nx .ic{width:46px;height:46px;border-radius:15px;background:#FFF3E6;display:flex;align-items:center;justify-content:center}
.nx b{display:block;font-weight:700;font-size:15px}
.nx span{font-size:13px;color:var(--muted);font-weight:600}
`, `
${statusBar()}
<div class="hi"><div><b>Morning, Leila</b><span>Sunny, 29 degrees</span></div><img src="${mascot('shades')}"></div>
<div class="gauge"><svg width="230" height="130" viewBox="0 0 230 130"><path d="M20 115 A95 95 0 0 1 210 115" fill="none" stroke="rgba(255,255,255,.3)" stroke-width="16" stroke-linecap="round"/><path d="M20 115 A95 95 0 0 1 172 38" fill="none" stroke="#fff" stroke-width="16" stroke-linecap="round"/></svg>
  <div class="n">7</div><div class="l">UV now · High</div>
  <div class="f">${[['9 AM', 3], ['12 PM', 8], ['3 PM', 6], ['6 PM', 2]].map(([t, v]) => `<div><i style="height:${v * 3}px"></i>${t}</div>`).join('')}</div></div>
<div class="timer card"><svg class="ring" viewBox="0 0 64 64"><circle cx="32" cy="32" r="26" fill="none" stroke="#FBE7D6" stroke-width="7"/><circle cx="32" cy="32" r="26" fill="none" stroke="#FF6B1A" stroke-width="7" stroke-linecap="round" stroke-dasharray="${(2 * Math.PI * 26 * 0.85).toFixed(1)} 999" transform="rotate(-90 32 32)"/><text x="32" y="37" text-anchor="middle" font-family="Fredoka" font-weight="600" font-size="15" fill="#2B140A">18m</text></svg><div><b>Reapply sunscreen soon</b><span>Next top-up at 11:42 AM</span></div></div>
<div class="sunbar card"><div class="row"><span>Sun time today</span><span>42 of 60 min</span></div><div class="bar"><i></i></div></div>
<div class="nx card"><div class="ic">${I.sun('#FFB21A', 26)}</div><div><b>Shade break at 1 PM</b><span>UV peaks at 8 around lunch</span></div></div>
${tabs('Today')}
${homeIndicator()}`),
};

module.exports = { SCREENS };
