// Tickrow demo screens: a minimal black to-do app with huge one-word tasks.
const path = require('path');
const { statusBar, homeIndicator, page: basePage, ROOT } = require('./common');
const OUT = (n) => path.resolve(ROOT, 'public/data/projects', `tickrow-screen-${n}.jpg`);
// Anton draws the task verbs; it is not in the shared font link, so it joins here.
const ANTON = '<link href="https://fonts.googleapis.com/css2?family=Anton&display=block" rel="stylesheet">';
const page = (css, body) => basePage(css, body).replace('</head>', ANTON + '</head>');

const LIME = '#C6F432';
const THEMES = {
  dark: { bg: '#0B0B0D', card: '#17171B', line: '#222228', text: '#FFFFFF', sub: '#A1A1AA', dim: '#4C4C55', strike: '#7A7A84', tileOn: '#FFFFFF', tileOnText: '#0B0B0D', ring: '#2A2A31' },
  light: { bg: '#F4F4F6', card: '#FFFFFF', line: '#E4E4E9', text: '#0B0B0D', sub: '#6E6E78', dim: '#B4B4BD', strike: '#9A9AA4', tileOn: '#0B0B0D', tileOnText: '#FFFFFF', ring: '#E1E1E7' },
};

const CSS = (t) => `
body{background:${t.bg};color:${t.text};font-family:'Inter Tight',sans-serif}
.an{font-family:'Anton',sans-serif;font-weight:400}
.bar{position:absolute;top:60px;left:20px;right:20px;height:44px;display:flex;align-items:center;justify-content:space-between}
.logo{display:flex;align-items:center;gap:9px;font-weight:800;font-size:21px;letter-spacing:-.4px}
.right{display:flex;align-items:center;gap:10px}
.chip{display:inline-flex;align-items:center;gap:6px;height:34px;padding:0 13px;border-radius:999px;border:1.5px solid ${t.line};font-weight:700;font-size:13px;color:${t.text}}
.ring{position:relative;width:42px;height:42px}
.ring b{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;font-family:'Anton',sans-serif;font-weight:400;font-size:17px}
.week{position:absolute;top:118px;left:12px;right:12px;display:flex;gap:7px}
.day{flex:1;height:70px;border-radius:16px;background:${t.card};display:flex;flex-direction:column;align-items:center;justify-content:center;gap:3px}
.day small{font-size:10px;font-weight:800;letter-spacing:.6px;color:${t.sub}}
.day span{font-family:'Anton',sans-serif;font-size:21px;line-height:1}
.day i{width:5px;height:5px;border-radius:50%;background:${t.dim}}
.day.on{background:${t.tileOn};color:${t.tileOnText}}
.day.on small{color:${t.tileOnText};opacity:.6}
.day.on i{background:${LIME}}
.list{position:absolute;top:206px;left:14px;right:14px}
.task{height:70px;display:flex;align-items:center;gap:10px;border-bottom:1.5px solid ${t.line}}
.grip{width:18px;display:flex;flex-direction:column;gap:3.5px}
.grip i{display:block;height:2.4px;border-radius:2px;background:${t.dim}}
.verb{font-family:'Anton',sans-serif;font-size:40px;line-height:1;letter-spacing:.3px}
.sub{flex:1;font-weight:600;font-size:12.5px;line-height:1.25;color:${t.sub}}
.chk{width:28px;height:28px;border-radius:50%;border:2px solid ${t.dim};display:flex;align-items:center;justify-content:center;flex:none}
.task.done .verb{color:${t.dim};text-decoration:line-through;text-decoration-thickness:3px;text-decoration-color:${t.strike}}
.task.done .sub{color:${t.dim}}
.task.done .chk{background:${LIME};border-color:${LIME}}
.add{position:absolute;left:50%;bottom:40px;transform:translateX(-50%);height:56px;padding:0 26px 0 20px;border-radius:999px;background:${LIME};color:#0B0B0D;display:flex;align-items:center;gap:8px;font-weight:800;font-size:17px;box-shadow:0 10px 26px rgba(198,244,50,.28)}
.lbl{font-size:12px;font-weight:800;letter-spacing:1.2px;text-transform:uppercase;color:${t.sub}}
`;

const I = {
  logo: (c) => `<svg width="24" height="22" viewBox="0 0 24 22"><rect x="0" y="1" width="24" height="5" rx="2.5" fill="${c}"/><rect x="0" y="8.5" width="15" height="5" rx="2.5" fill="${LIME}"/><rect x="0" y="16" width="20" height="5" rx="2.5" fill="${c}"/></svg>`,
  check: (c = '#0B0B0D', s = 15) => `<svg width="${s}" height="${s}" viewBox="0 0 16 16"><path d="M3.2 8.4l3 3 6.4-7" fill="none" stroke="${c}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  plus: '<svg width="20" height="20" viewBox="0 0 20 20"><path d="M10 3.5v13M3.5 10h13" stroke="#0B0B0D" stroke-width="3" stroke-linecap="round"/></svg>',
  back: (c) => `<svg width="20" height="20" viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7" fill="none" stroke="${c}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  dots: (c) => `<svg width="20" height="20" viewBox="0 0 24 24"><circle cx="5" cy="12" r="2" fill="${c}"/><circle cx="12" cy="12" r="2" fill="${c}"/><circle cx="19" cy="12" r="2" fill="${c}"/></svg>`,
  bell: (c) => `<svg width="22" height="22" viewBox="0 0 24 24"><path d="M12 3.5a6 6 0 0 0-6 6v3.6L4.5 16v1h15v-1L18 13.1V9.5a6 6 0 0 0-6-6z" fill="${c}"/><path d="M9.8 19a2.3 2.3 0 0 0 4.4 0" fill="none" stroke="${c}" stroke-width="2" stroke-linecap="round"/></svg>`,
};
// Generic app tiles for the linked apps row: no real brand marks.
const TILES = {
  Chat: ['#2FBF71', '<path d="M7 9.5C7 8.1 8.1 7 9.5 7h13C23.9 7 25 8.1 25 9.5v9c0 1.4-1.1 2.5-2.5 2.5H14l-5 4v-4h0c-1.1 0-2-.9-2-2z" fill="#fff"/>'],
  Docs: ['#3D7BFF', '<path d="M10 6h9l5 5v14a1.5 1.5 0 0 1-1.5 1.5h-12A1.5 1.5 0 0 1 9 25V7.5A1.5 1.5 0 0 1 10 6z" fill="#fff"/><path d="M12.5 15h8M12.5 18.5h8M12.5 22h5" stroke="#3D7BFF" stroke-width="1.8" stroke-linecap="round"/>'],
  Mail: ['#FF5A4E', '<rect x="6" y="9" width="20" height="15" rx="2.5" fill="#fff"/><path d="M7 10.5l9 7 9-7" fill="none" stroke="#FF5A4E" stroke-width="2" stroke-linejoin="round"/>'],
  Calendar: ['#8B6CFF', '<rect x="7" y="8.5" width="18" height="17" rx="3" fill="#fff"/><rect x="7" y="8.5" width="18" height="5" rx="2" fill="#FFD23F"/><circle cx="12" cy="18" r="1.6" fill="#8B6CFF"/><circle cx="16" cy="18" r="1.6" fill="#8B6CFF"/><circle cx="20" cy="18" r="1.6" fill="#8B6CFF"/><circle cx="12" cy="22" r="1.6" fill="#8B6CFF"/>'],
};
const tile = (name, s = 52) => `<div style="width:${s}px;height:${s}px;border-radius:${Math.round(s * 0.28)}px;background:${TILES[name][0]};display:flex;align-items:center;justify-content:center"><svg width="${Math.round(s * 0.66)}" height="${Math.round(s * 0.66)}" viewBox="0 0 32 32">${TILES[name][1]}</svg></div>`;

const ringSvg = (t, done, total) => {
  const r = 18, c = 2 * Math.PI * r;
  return `<svg width="42" height="42" viewBox="0 0 42 42"><circle cx="21" cy="21" r="${r}" fill="none" stroke="${t.ring}" stroke-width="4"/><circle cx="21" cy="21" r="${r}" fill="none" stroke="${LIME}" stroke-width="4" stroke-linecap="round" stroke-dasharray="${((c * done) / total).toFixed(1)} ${c.toFixed(1)}" transform="rotate(-90 21 21)"/></svg>`;
};

const DAYS = [['SUN', 15], ['MON', 16], ['TUE', 17], ['WED', 18], ['THU', 19], ['FRI', 20], ['SAT', 21]];

function listScreen(themeName, onDay, tasks) {
  const t = THEMES[themeName];
  const done = tasks.filter((k) => k.done).length;
  const rows = tasks.map((k) => `<div class="task${k.done ? ' done' : ''}"><span class="grip"><i></i><i></i><i></i></span><span class="verb">${k.verb}</span><span class="sub">${k.sub}</span><span class="chk">${k.done ? I.check() : ''}</span></div>`).join('');
  return page(CSS(t), `
${statusBar(t.text)}
<div class="bar"><div class="logo">${I.logo(t.text)}tickrow</div><div class="right"><span class="chip">DEC <b>${onDay}</b></span><div class="ring">${ringSvg(t, done, tasks.length)}<b>${done}</b></div></div></div>
<div class="week">${DAYS.map(([d, n]) => `<div class="day${n === onDay ? ' on' : ''}"><small>${d}</small><span>${n}</span><i></i></div>`).join('')}</div>
<div class="list">${rows}</div>
<div class="add">${I.plus}New task</div>
${homeIndicator(t.text)}`);
}

const SUNDAY = [
  { verb: 'BUILD', sub: 'the app with<br>clean code' },
  { verb: 'FINISH', sub: 'the story and<br>send it to Mia' },
  { verb: 'CALL', sub: 'Sam about<br>the books', done: true },
  { verb: 'GO', sub: 'to the gym<br>at six', done: true },
  { verb: 'PRACTICE', sub: 'past papers<br>for the test' },
  { verb: 'DRINK', sub: 'three glasses<br>of water', done: true },
  { verb: 'READ', sub: 'ten pages<br>before bed' },
];
const MONDAY = [
  { verb: 'PLAN', sub: 'the week in<br>ten minutes', done: true },
  { verb: 'WALK', sub: 'the dog round<br>the park', done: true },
  { verb: 'SEND', sub: 'the invoice<br>to Theo' },
  { verb: 'COOK', sub: 'pasta for<br>four friends' },
  { verb: 'CLEAN', sub: 'the desk and<br>the inbox' },
  { verb: 'STRETCH', sub: 'for ten<br>minutes', done: true },
  { verb: 'CALL', sub: 'Grandma after<br>dinner' },
];

const TUESDAY = [
  { verb: 'CALL', sub: 'Sam about<br>the books' },
  { verb: 'FINISH', sub: 'the story<br>for Mia' },
  { verb: 'GO', sub: 'to the gym<br>at six', done: true },
  { verb: 'PRACTICE', sub: 'past papers<br>for the test' },
  { verb: 'DRINK', sub: 'three glasses<br>of water', done: true },
  { verb: 'PLAN', sub: 'the weekend<br>trip' },
  { verb: 'READ', sub: 'ten pages<br>before bed' },
];

const SCREENS = {};

SCREENS.today = { out: OUT('today'), html: () => listScreen('dark', 15, SUNDAY) };
SCREENS.tuesday = { out: OUT('tuesday'), html: () => listScreen('dark', 17, TUESDAY) };
SCREENS.light = { out: OUT('light'), html: () => listScreen('light', 16, MONDAY) };
SCREENS.night = { out: OUT('night'), html: () => listScreen('dark', 16, MONDAY) };

// ------------------------------------------------------------- task detail
SCREENS.detail = {
  out: OUT('detail'),
  html: () => {
    const t = THEMES.dark;
    const steps = [['Outline the ending', true], ['Write the last scene', true], ['Read it out loud once', false], ['Send the file to Mia', false]];
    return page(CSS(t) + `
.top{position:absolute;top:58px;left:16px;right:16px;height:46px;display:flex;align-items:center;justify-content:space-between}
.cb{width:44px;height:44px;border-radius:50%;background:${t.card};display:flex;align-items:center;justify-content:center}
.top .t{font-weight:700;font-size:17px}
.head{position:absolute;top:116px;left:22px;right:22px}
.head .an{font-size:76px;line-height:1;letter-spacing:.5px}
.head p{margin:6px 0 0;font-weight:600;font-size:19px;color:#D4D4DA}
.tags{position:absolute;top:240px;left:22px;display:flex;gap:8px}
.tag{height:32px;padding:0 13px;border-radius:999px;display:flex;align-items:center;gap:7px;font-weight:700;font-size:13px}
.notes{position:absolute;top:294px;left:22px;right:22px}
.notes p{margin:8px 0 0;font-size:14.5px;line-height:1.45;color:#B4B4BC;font-weight:500}
.steps{position:absolute;top:404px;left:16px;right:16px;background:${t.card};border-radius:22px;padding:6px 16px}
.step{height:44px;display:flex;align-items:center;gap:12px;font-weight:600;font-size:15px;border-bottom:1.5px solid ${t.line}}
.step:last-child{border-bottom:0}
.step .chk{width:24px;height:24px}
.step.done span{color:${t.dim};text-decoration:line-through;text-decoration-thickness:2px}
.step.done .chk{background:${LIME};border-color:${LIME}}
.rem{position:absolute;top:614px;left:16px;right:16px;height:62px;border-radius:20px;background:${t.card};display:flex;align-items:center;gap:12px;padding:0 14px 0 16px}
.rem .bi{width:38px;height:38px;border-radius:12px;background:#24242A;display:flex;align-items:center;justify-content:center}
.rem .k{flex:1;font-weight:700;font-size:15px}
.rem .k small{display:block;font-size:12px;color:${t.sub};font-weight:600;margin-top:1px}
.rem .tm{height:34px;padding:0 13px;border-radius:999px;background:${LIME};color:#0B0B0D;display:flex;align-items:center;font-weight:800;font-size:14px}
.apps{position:absolute;top:694px;left:22px;right:22px}
.apps .row{display:flex;gap:16px;margin-top:10px}
.apps .row div.a{display:flex;flex-direction:column;align-items:center;gap:5px;font-size:11.5px;font-weight:700;color:${t.sub}}
.apps .more{width:52px;height:52px;border-radius:15px;border:2px dashed #3A3A42;display:flex;align-items:center;justify-content:center;color:${t.sub};font-size:26px;font-weight:500}
`, `
${statusBar(t.text)}
<div class="top"><div class="cb">${I.back('#fff')}</div><div class="t">Task</div><div class="cb">${I.dots('#fff')}</div></div>
<div class="head"><div class="an">FINISH</div><p>the story and send it to Mia</p></div>
<div class="tags"><span class="tag" style="background:#B9BEFA;color:#0B0B0D">Writing</span><span class="tag" style="border:1.5px solid ${t.line}">Due Sun 15</span><span class="tag" style="border:1.5px solid ${t.line}"><i style="width:8px;height:8px;border-radius:50%;background:#FF5A4E"></i>High</span></div>
<div class="notes"><div class="lbl">Notes</div><p>Wrap up chapter ten, read it once out loud, then email the file to Mia before dinner.</p></div>
<div class="steps">${steps.map(([s, d]) => `<div class="step${d ? ' done' : ''}"><span class="chk">${d ? I.check('#0B0B0D', 13) : ''}</span><span>${s}</span></div>`).join('')}</div>
<div class="rem"><div class="bi">${I.bell(LIME)}</div><div class="k">Reminder<small>Sunday, Dec 15</small></div><div class="tm">10:00 AM</div></div>
<div class="apps"><div class="lbl">Linked apps</div><div class="row">${Object.keys(TILES).map((n) => `<div class="a">${tile(n)}${n}</div>`).join('')}<div class="a"><div class="more">+</div>Add</div></div></div>
${homeIndicator('#fff')}`);
  },
};

module.exports = { SCREENS };
