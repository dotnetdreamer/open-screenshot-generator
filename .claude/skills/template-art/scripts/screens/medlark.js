// Medlark demo screens: home, subjects, saved for offline, a flashcard and progress.
const path = require('path');
const { img, statusBar, homeIndicator, page, ROOT } = require('./common');
const OUT = (n) => path.resolve(ROOT, 'public/data/projects', `medlark-screen-${n}.jpg`);
const obj = (n) => img(`elements/images/objects/object-${n}.png`);
const portrait = (n) => img(`elements/images/portraits/portrait-as${n}.png`);

const CSS = `
:root{--ink:#0D1A3A;--muted:#6A789A;--blue:#2F6BFF;--blue2:#5C8DFF;--sky:#EEF4FF;--line:#E4EBF8;--pink:#FF4F8B;--mint:#18B99A;--amber:#FFA51F;--violet:#8B5CFF}
body{background:#F5F8FE;font-family:'Plus Jakarta Sans',sans-serif;color:var(--ink)}
.hdr{position:absolute;top:58px;left:20px;right:20px;height:46px;display:flex;align-items:center;justify-content:space-between}
.hdr h2{margin:0;font-size:27px;font-weight:800;letter-spacing:-.6px}
.ib{width:42px;height:42px;border-radius:50%;background:#fff;display:flex;align-items:center;justify-content:center;box-shadow:0 3px 10px rgba(13,26,58,.07);flex:none}
.card{background:#fff;border-radius:22px;box-shadow:0 6px 18px rgba(13,26,58,.06)}
.sec{position:absolute;left:20px;right:20px;display:flex;align-items:baseline;justify-content:space-between}
.sec h3{margin:0;font-size:18px;font-weight:800;letter-spacing:-.3px}
.sec span{font-size:13px;font-weight:700;color:var(--blue)}
.ico{width:44px;height:44px;border-radius:14px;display:flex;align-items:center;justify-content:center;flex:none}
.tabs{position:absolute;left:0;right:0;bottom:0;height:88px;background:#fff;border-top:1px solid var(--line);display:flex;justify-content:space-around;padding-top:11px}
.tab{display:flex;flex-direction:column;align-items:center;gap:4px;font-size:11px;font-weight:700;color:#A9B4CC}
.tab.on{color:var(--blue)}
`;

const I = {
  bell: '<svg width="20" height="20" viewBox="0 0 24 24"><path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2h-15zM10 20.5a2 2 0 0 0 4 0" fill="none" stroke="#0D1A3A" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/></svg>',
  search: '<svg width="20" height="20" viewBox="0 0 24 24"><circle cx="11" cy="11" r="6.5" fill="none" stroke="#0D1A3A" stroke-width="2.2"/><path d="M16 16l4 4" stroke="#0D1A3A" stroke-width="2.4" stroke-linecap="round"/></svg>',
  play: (c = '#2F6BFF', s = 14) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24"><path d="M7 4.5v15l13-7.5z" fill="${c}"/></svg>`,
  check: (c = '#fff') => `<svg width="14" height="14" viewBox="0 0 16 16"><path d="M3.5 8.5l3 3 6-7" fill="none" stroke="${c}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  quiz: (c = '#fff') => `<svg width="22" height="22" viewBox="0 0 24 24"><path d="M9.2 9.2a2.8 2.8 0 1 1 3.9 2.6c-.8.3-1.1.9-1.1 1.7v.7" fill="none" stroke="${c}" stroke-width="2.4" stroke-linecap="round"/><circle cx="12" cy="17.6" r="1.4" fill="${c}"/></svg>`,
  cards: (c = '#fff') => `<svg width="22" height="22" viewBox="0 0 24 24"><rect x="3.5" y="7" width="13" height="13" rx="3" fill="none" stroke="${c}" stroke-width="2"/><path d="M8 4h9.5A2.5 2.5 0 0 1 20 6.5V16" fill="none" stroke="${c}" stroke-width="2" stroke-linecap="round"/></svg>`,
  video: (c = '#fff') => `<svg width="22" height="22" viewBox="0 0 24 24"><rect x="3" y="5.5" width="18" height="13" rx="3.5" fill="none" stroke="${c}" stroke-width="2"/><path d="M10 9.3v5.4l4.6-2.7z" fill="${c}"/></svg>`,
  doc: (c = '#2F6BFF') => `<svg width="20" height="20" viewBox="0 0 24 24"><path d="M6.5 3h7l5 5v11.5a1.5 1.5 0 0 1-1.5 1.5h-10.5A1.5 1.5 0 0 1 5 19.5v-15A1.5 1.5 0 0 1 6.5 3z" fill="none" stroke="${c}" stroke-width="2" stroke-linejoin="round"/><path d="M13 3v5.5h5.5M8.5 13h7M8.5 16.5h5" fill="none" stroke="${c}" stroke-width="2" stroke-linecap="round"/></svg>`,
  down: (c = '#18B99A') => `<svg width="16" height="16" viewBox="0 0 24 24"><path d="M12 4v11M7 10.5l5 5 5-5M5 20h14" fill="none" stroke="${c}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  chev: (c = '#A9B4CC') => `<svg width="16" height="16" viewBox="0 0 24 24"><path d="M9 5l7 7-7 7" fill="none" stroke="${c}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  back: '<svg width="20" height="20" viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7" fill="none" stroke="#0D1A3A" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  flame: (s = 20) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24"><path d="M12 2.5c1 3.6 5.5 5.6 5.5 11a5.5 5.5 0 0 1-11 0c0-2.6 1.3-4.2 2.6-5.4.2 1.7.9 2.8 2 3.4-.4-3.3.1-6.4.9-9z" fill="#FF7A1A"/><path d="M12 12.5c.6 1.6 2.6 2.4 2.6 4.6a2.6 2.6 0 0 1-5.2 0c0-1.4.9-2.3 1.6-2.9.2.7.5 1.1 1 1.3-.2-1.1-.2-2 0-3z" fill="#FFD23F"/></svg>`,
  home: (c) => `<svg width="24" height="24" viewBox="0 0 24 24"><path d="M4 10.5 12 4l8 6.5V19a1 1 0 0 1-1 1h-4.5v-5.5h-5V20H5a1 1 0 0 1-1-1z" fill="${c}"/></svg>`,
  grid: (c) => `<svg width="24" height="24" viewBox="0 0 24 24"><rect x="4" y="4" width="7" height="7" rx="2" fill="${c}"/><rect x="13" y="4" width="7" height="7" rx="2" fill="${c}"/><rect x="4" y="13" width="7" height="7" rx="2" fill="${c}"/><rect x="13" y="13" width="7" height="7" rx="2" fill="${c}"/></svg>`,
  quizTab: (c) => `<svg width="24" height="24" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" fill="${c}"/><path d="M9.6 9.6a2.4 2.4 0 1 1 3.4 2.2c-.7.3-1 .8-1 1.5v.4" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round"/><circle cx="12" cy="16.6" r="1.2" fill="#fff"/></svg>`,
  saved: (c) => `<svg width="24" height="24" viewBox="0 0 24 24"><path d="M6 4h12a1 1 0 0 1 1 1v15.5l-7-4.5-7 4.5V5a1 1 0 0 1 1-1z" fill="${c}"/></svg>`,
  me: (c) => `<svg width="24" height="24" viewBox="0 0 24 24"><circle cx="12" cy="8.5" r="4" fill="${c}"/><path d="M4.5 20c.6-4 3.6-6.3 7.5-6.3s6.9 2.3 7.5 6.3z" fill="${c}"/></svg>`,
};
const tabs = (on) => `<nav class="tabs">${[['Home', 'home'], ['Subjects', 'grid'], ['Quiz', 'quizTab'], ['Saved', 'saved'], ['Me', 'me']].map(([l, i]) => `<div class="tab${l === on ? ' on' : ''}">${I[i](l === on ? '#2F6BFF' : '#C5CEE0')}${l}</div>`).join('')}</nav>`;
const ring = (pct, color, size = 44, stroke = 5, label = `${pct}%`) => {
  const r = (size - stroke) / 2, c = 2 * Math.PI * r;
  return `<div style="position:relative;width:${size}px;height:${size}px;flex:none"><svg width="${size}" height="${size}" style="transform:rotate(-90deg)"><circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="#E8EEF9" stroke-width="${stroke}"/><circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="${color}" stroke-width="${stroke}" stroke-linecap="round" stroke-dasharray="${(c * pct) / 100} ${c}"/></svg><b style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center;font-size:${size > 60 ? 26 : 11}px;font-weight:800">${label}</b></div>`;
};

const SCREENS = {};

// ------------------------------------------------------------- 1 home
SCREENS.home = {
  out: OUT('home'),
  html: () => page(CSS + `
.me{display:flex;align-items:center;gap:11px}
.me .av{width:44px;height:44px;border-radius:50%;background:#DCE8FF;overflow:hidden;flex:none}
.me .av img{width:100%;height:100%;object-fit:cover;object-position:50% 20%}
.me small{display:block;font-size:12.5px;font-weight:600;color:var(--muted)}
.me b{font-size:16px;font-weight:800}
h1{position:absolute;top:122px;left:20px;right:20px;margin:0;font-size:29px;line-height:1.16;font-weight:500;letter-spacing:-.7px}
h1 b{font-weight:800;color:var(--blue)}
.go{position:absolute;top:212px;left:20px;right:20px;height:236px;border-radius:28px;overflow:hidden;background:radial-gradient(circle at 85% 20%,#5C8DFF 0,rgba(92,141,255,0) 55%),linear-gradient(150deg,#16307A,#2F6BFF);color:#fff;padding:20px 20px}
.go .tag{display:inline-flex;align-items:center;height:26px;padding:0 11px;border-radius:999px;background:rgba(255,255,255,.18);font-size:12px;font-weight:700}
.go h4{margin:14px 0 6px;font-size:23px;line-height:1.14;font-weight:800;letter-spacing:-.4px;width:200px}
.go p{margin:0;font-size:13px;font-weight:600;opacity:.78}
.go .bar{width:170px;height:6px;border-radius:3px;background:rgba(255,255,255,.22);margin:14px 0 16px}
.go .bar i{display:block;width:35%;height:100%;border-radius:3px;background:#fff}
.go .btn{display:inline-flex;align-items:center;gap:8px;height:42px;padding:0 18px 0 14px;border-radius:999px;background:#fff;color:var(--blue);font-size:15px;font-weight:800}
.go img{position:absolute;right:-12px;top:22px;height:214px;transform:rotate(-8deg)}
.row{position:absolute;left:20px;right:20px;height:72px;display:flex;align-items:center;gap:13px;padding:0 14px}
.row .t{flex:1}
.row b{display:block;font-size:15.5px;font-weight:800}
.row small{font-size:12.5px;font-weight:600;color:var(--muted)}
.done{width:26px;height:26px;border-radius:50%;background:var(--mint);display:flex;align-items:center;justify-content:center}
.todo{width:26px;height:26px;border-radius:50%;border:2.5px solid #D5DEEF}
`, `
${statusBar('#0D1A3A')}
<div class="hdr"><div class="me"><div class="av"><img src="${portrait('244803340')}"></div><div><small>Good morning</small><b>Sam</b></div></div><div class="ib">${I.bell}</div></div>
<h1>Pick up where<br>you <b>left off</b></h1>
<div class="go"><span class="tag">Cardiology</span><h4>Heart sounds and murmurs</h4><p>Lesson 4 of 12 · 18 min</p><div class="bar"><i></i></div><span class="btn">${I.play('#2F6BFF', 14)}Resume</span><img src="${obj('stethoscope')}"></div>
<div class="sec" style="top:474px"><h3>Today's plan</h3><span>See all</span></div>
<div class="row card" style="top:510px"><div class="ico" style="background:var(--blue)">${I.quiz()}</div><div class="t"><b>20 questions</b><small>Pharmacology · 15 min</small></div><div class="done">${I.check()}</div></div>
<div class="row card" style="top:594px"><div class="ico" style="background:var(--pink)">${I.cards()}</div><div class="t"><b>Flashcards</b><small>35 due · Renal</small></div><div class="todo"></div></div>
<div class="row card" style="top:678px"><div class="ico" style="background:var(--mint)">${I.video()}</div><div class="t"><b>Video lesson</b><small>Acid and base balance · 12 min</small></div><div class="todo"></div></div>
${tabs('Home')}
${homeIndicator('#0D1A3A')}
`),
};

// ------------------------------------------------------------- 2 subjects
const GLYPH = {
  anatomy: '<svg width="22" height="22" viewBox="0 0 24 24"><circle cx="12" cy="5" r="2.6" fill="#fff"/><path d="M12 8.5v7M8 10.5l4 1.5 4-1.5M12 15.5l-3 5M12 15.5l3 5" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  physiology: '<svg width="22" height="22" viewBox="0 0 24 24"><path d="M3 12.5h4l2-4 3 8 2.5-6 1.5 2h5" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  biochem: '<svg width="22" height="22" viewBox="0 0 24 24"><circle cx="6" cy="7" r="2.6" fill="#fff"/><circle cx="18" cy="7" r="2.6" fill="#fff"/><circle cx="12" cy="17" r="2.6" fill="#fff"/><path d="M8 8.5l2.8 6.3M16 8.5l-2.8 6.3M8.6 7h6.8" stroke="#fff" stroke-width="1.8"/></svg>',
  pharma: '<svg width="22" height="22" viewBox="0 0 24 24"><rect x="3.5" y="8.5" width="17" height="7" rx="3.5" fill="none" stroke="#fff" stroke-width="2.2" transform="rotate(-40 12 12)"/><path d="M9.2 9.2l5.6 5.6" stroke="#fff" stroke-width="2.2" transform="rotate(0 12 12)"/></svg>',
  patho: '<svg width="22" height="22" viewBox="0 0 24 24"><path d="M9 3.5h4M11 3.5v5M7.5 8.5h7v3h-7z" fill="none" stroke="#fff" stroke-width="2" stroke-linejoin="round"/><path d="M11 11.5v3a4 4 0 0 0 7.5 2M5 20.5h14" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round"/></svg>',
  micro: '<svg width="22" height="22" viewBox="0 0 24 24"><ellipse cx="12" cy="12" rx="5.5" ry="7" fill="none" stroke="#fff" stroke-width="2.2"/><path d="M12 5V2.5M12 21.5V19M6.5 12H4M20 12h-2.5M7.5 7 6 5.5M16.5 7 18 5.5M7.5 17 6 18.5M16.5 17l1.5 1.5" stroke="#fff" stroke-width="2" stroke-linecap="round"/><circle cx="10.5" cy="10.5" r="1.3" fill="#fff"/><circle cx="13.5" cy="14" r="1.1" fill="#fff"/></svg>',
  immuno: '<svg width="22" height="22" viewBox="0 0 24 24"><path d="M12 3l7 3v5.5c0 4.3-3 7.6-7 9.5-4-1.9-7-5.2-7-9.5V6z" fill="none" stroke="#fff" stroke-width="2.2" stroke-linejoin="round"/><path d="M8.8 12l2.3 2.3 4.2-4.6" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  genetics: '<svg width="22" height="22" viewBox="0 0 24 24"><path d="M7 3c0 6 10 6 10 12s-10 6-10 6M17 3c0 6-10 6-10 12M7 21" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round"/><path d="M8.5 6.5h7M8.5 17.5h7" stroke="#fff" stroke-width="1.8" stroke-linecap="round"/></svg>',
};
const SUBJECTS = [
  ['Anatomy', 'anatomy', '#FF7A59', '52 lessons · 740 questions', 68],
  ['Physiology', 'physiology', '#2F6BFF', '46 lessons · 810 questions', 74],
  ['Biochemistry', 'biochem', '#18B99A', '38 lessons · 520 questions', 41],
  ['Pharmacology', 'pharma', '#8B5CFF', '60 lessons · 960 questions', 57],
  ['Pathology', 'patho', '#FF4F8B', '58 lessons · 880 questions', 33],
  ['Microbiology', 'micro', '#FFA51F', '40 lessons · 610 questions', 62],
  ['Immunology', 'immuno', '#2FB4F5', '28 lessons · 390 questions', 49],
  ['Genetics', 'genetics', '#5C8DFF', '24 lessons · 350 questions', 25],
];
SCREENS.subjects = {
  out: OUT('subjects'),
  html: () => page(CSS + `
.seg{position:absolute;top:118px;left:20px;right:20px;height:46px;border-radius:999px;background:#E6EDFB;display:flex;padding:4px}
.seg div{flex:1;border-radius:999px;display:flex;align-items:center;justify-content:center;font-size:14px;font-weight:700;color:var(--muted)}
.seg .on{background:#fff;color:var(--ink);box-shadow:0 2px 8px rgba(13,26,58,.08)}
.list{position:absolute;top:182px;left:20px;right:20px;padding:6px 16px}
.it{height:68px;display:flex;align-items:center;gap:13px;border-bottom:1px solid var(--line)}
.it:last-child{border-bottom:0}
.it .ico{border-radius:50%}
.it .t{flex:1}
.it b{display:block;font-size:15.5px;font-weight:800}
.it small{font-size:12px;font-weight:600;color:var(--muted)}
`, `
${statusBar('#0D1A3A')}
<div class="hdr"><h2>Subjects</h2><div class="ib">${I.search}</div></div>
<div class="seg"><div class="on">Basic sciences</div><div>Clinical</div></div>
<div class="list card">${SUBJECTS.map(([n, g, c, s, p]) => `<div class="it"><div class="ico" style="background:${c}">${GLYPH[g]}</div><div class="t"><b>${n}</b><small>${s}</small></div>${ring(p, c)}</div>`).join('')}</div>
${tabs('Subjects')}
${homeIndicator('#0D1A3A')}
`),
};

// ------------------------------------------------------------- 3 saved for offline
SCREENS.saved = {
  out: OUT('saved'),
  html: () => page(CSS + `
.chips{position:absolute;top:116px;left:20px;display:flex;gap:8px}
.chips div{height:36px;padding:0 16px;border-radius:999px;background:#fff;display:flex;align-items:center;font-size:14px;font-weight:700;color:var(--muted);box-shadow:0 2px 8px rgba(13,26,58,.05)}
.chips .on{background:var(--ink);color:#fff}
.off{position:absolute;top:172px;left:20px;right:20px;height:58px;border-radius:18px;background:#E3F7F2;display:flex;align-items:center;gap:12px;padding:0 16px;font-size:14px;font-weight:700;color:#0E6E5B}
.off .ic{width:32px;height:32px;border-radius:50%;background:#fff;display:flex;align-items:center;justify-content:center}
.off span{margin-left:auto;font-weight:600;color:#3A8F7E;font-size:12.5px}
.vids{position:absolute;top:288px;left:20px;right:20px;display:flex;gap:12px}
.vid{flex:1}
.th{position:relative;height:120px;border-radius:20px;overflow:hidden}
.th img{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%)}
.th .d{position:absolute;left:10px;bottom:10px;height:24px;padding:0 9px;border-radius:999px;background:rgba(13,26,58,.6);color:#fff;font-size:11.5px;font-weight:700;display:flex;align-items:center;gap:5px}
.vid b{display:block;margin-top:9px;font-size:14.5px;font-weight:800;line-height:1.2}
.vid small{font-size:12px;font-weight:600;color:var(--muted)}
.notes{position:absolute;top:530px;left:20px;right:20px;padding:4px 16px}
.nt{height:68px;display:flex;align-items:center;gap:13px;border-bottom:1px solid var(--line)}
.nt:last-child{border-bottom:0}
.nt .ico{background:var(--sky);border-radius:13px;width:42px;height:42px}
.nt .t{flex:1}
.nt b{display:block;font-size:15px;font-weight:800}
.nt small{font-size:12px;font-weight:600;color:var(--muted)}
`, `
${statusBar('#0D1A3A')}
<div class="hdr"><h2>Saved</h2><div class="ib">${I.search}</div></div>
<div class="chips"><div class="on">All</div><div>Videos</div><div>Notes</div><div>Cards</div></div>
<div class="off"><div class="ic">${I.down()}</div>Ready to study offline<span>24 items</span></div>
<div class="sec" style="top:252px"><h3>Videos</h3><span>See all</span></div>
<div class="vids">
  <div class="vid"><div class="th" style="background:linear-gradient(150deg,#FFD6E6,#FF8DB8)"><img src="${obj('dna')}" style="height:132px;transform:translate(-50%,-50%) rotate(18deg)"><span class="d">${I.play('#fff', 10)}14:20</span></div><b>DNA replication</b><small>Genetics</small></div>
  <div class="vid"><div class="th" style="background:linear-gradient(150deg,#D7E5FF,#7FA6FF)"><img src="${obj('capsule')}" style="height:96px"><span class="d">${I.play('#fff', 10)}11:05</span></div><b>How drugs are absorbed</b><small>Pharmacology</small></div>
</div>
<div class="sec" style="top:494px"><h3>Notes</h3><span>See all</span></div>
<div class="notes card">
  <div class="nt"><div class="ico">${I.doc()}</div><div class="t"><b>Cardiac cycle summary</b><small>PDF · 6 pages</small></div>${I.chev()}</div>
  <div class="nt"><div class="ico">${I.doc('#FF4F8B')}</div><div class="t"><b>Cranial nerves table</b><small>Note · edited yesterday</small></div>${I.chev()}</div>
  <div class="nt"><div class="ico">${I.doc('#18B99A')}</div><div class="t"><b>Antibiotics by class</b><small>PDF · 4 pages</small></div>${I.chev()}</div>
</div>
${tabs('Saved')}
${homeIndicator('#0D1A3A')}
`),
};

// ------------------------------------------------------------- 4 flashcard
SCREENS.card = {
  out: OUT('card'),
  html: () => page(CSS + `
.top{position:absolute;top:60px;left:20px;right:20px;height:44px;display:flex;align-items:center;justify-content:space-between}
.top b{font-size:16px;font-weight:800}
.top span{font-size:14px;font-weight:700;color:var(--muted)}
.prog{position:absolute;top:116px;left:20px;right:20px;height:8px;border-radius:4px;background:#E3EAF7}
.prog i{display:block;width:34%;height:100%;border-radius:4px;background:var(--blue)}
.fc{position:absolute;top:150px;left:20px;right:20px;height:462px;border-radius:30px;padding:26px 24px}
.fc .k{font-size:12px;font-weight:800;letter-spacing:1.2px;color:var(--muted)}
.fc .q{margin:12px 0 0;font-size:24px;line-height:1.25;font-weight:800;letter-spacing:-.4px}
.fc hr{border:0;border-top:2px dashed var(--line);margin:26px 0}
.fc .a{margin:12px 0 0;font-size:21px;line-height:1.28;font-weight:800;color:var(--blue);letter-spacing:-.3px}
.fc .n{margin:14px 0 0;font-size:14px;line-height:1.45;font-weight:600;color:var(--muted)}
.fc .tags{position:absolute;left:24px;right:24px;bottom:24px;display:flex;align-items:center;gap:8px}
.fc .tags span{height:30px;padding:0 12px;border-radius:999px;background:var(--sky);color:var(--blue);font-size:12.5px;font-weight:700;display:flex;align-items:center}
.fc .tags em{margin-left:auto;font-style:normal;font-size:12.5px;font-weight:600;color:var(--muted)}
.back{position:absolute;left:34px;right:34px;top:604px;height:30px;border-radius:0 0 26px 26px;background:#E7EEFC}
.rate{position:absolute;top:668px;left:20px;right:20px;display:flex;gap:9px}
.rate div{flex:1;height:76px;border-radius:20px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:3px;font-size:15px;font-weight:800}
.rate small{font-size:12px;font-weight:700;opacity:.7}
`, `
${statusBar('#0D1A3A')}
<div class="top"><div class="ib">${I.back}</div><b>Renal · 35 due</b><span>12 / 35</span></div>
<div class="prog"><i></i></div>
<div class="back"></div>
<div class="fc card"><div class="k">QUESTION</div><p class="q">Which part of the nephron does not let water through?</p><hr><div class="k">ANSWER</div><p class="a">The thick ascending limb of the loop of Henle</p><p class="n">It pumps salt out but keeps water in, so the fluid leaving it is dilute.</p><div class="tags"><span>Renal physiology</span><span>High yield</span><em>Seen 3 times</em></div></div>
<div class="rate">
  <div style="background:#FFE3EC;color:#D62E6A">Again<small>1 min</small></div>
  <div style="background:#FFF0D9;color:#B86E00">Hard<small>8 min</small></div>
  <div style="background:#E1EAFF;color:#2F6BFF">Good<small>1 day</small></div>
  <div style="background:#DDF5EF;color:#0E8A70">Easy<small>4 days</small></div>
</div>
${homeIndicator('#0D1A3A')}
`),
};

// ------------------------------------------------------------- 5 progress
const WEEK = [['M', 42], ['T', 66], ['W', 38], ['T', 80], ['F', 58], ['S', 92], ['S', 24]];
SCREENS.progress = {
  out: OUT('progress'),
  html: () => page(CSS + `
.pill{height:36px;padding:0 14px;border-radius:999px;background:#fff;display:flex;align-items:center;gap:6px;font-size:13.5px;font-weight:700;box-shadow:0 2px 8px rgba(13,26,58,.06)}
.ready{position:absolute;top:118px;left:20px;right:20px;height:150px;display:flex;align-items:center;gap:20px;padding:0 22px}
.ready b{display:block;font-size:20px;font-weight:800;letter-spacing:-.3px}
.ready small{display:block;margin-top:5px;font-size:13px;font-weight:600;color:var(--muted);line-height:1.4}
.ready .up{display:inline-flex;margin-top:10px;height:26px;padding:0 10px;border-radius:999px;background:#DDF5EF;color:#0E8A70;font-size:12px;font-weight:800;align-items:center}
.tiles{position:absolute;top:286px;left:20px;right:20px;display:flex;gap:10px}
.tiles div{flex:1;height:92px;padding:14px 14px}
.tiles b{display:flex;align-items:center;gap:5px;font-size:22px;font-weight:800;letter-spacing:-.4px}
.tiles small{font-size:12px;font-weight:600;color:var(--muted)}
.chart{position:absolute;top:398px;left:20px;right:20px;height:188px;padding:16px 18px}
.chart h4{margin:0;font-size:15px;font-weight:800}
.bars{display:flex;align-items:flex-end;gap:12px;height:110px;margin-top:14px}
.bars div{flex:1;display:flex;flex-direction:column;align-items:center;gap:7px;font-size:11.5px;font-weight:700;color:var(--muted)}
.bars i{display:block;width:100%;border-radius:8px;background:#DCE6FB}
.bars .on i{background:var(--blue)}
.bars .on{color:var(--blue)}
.subs{position:absolute;top:604px;left:20px;right:20px;padding:12px 18px}
.sb{display:flex;align-items:center;gap:12px;height:44px}
.sb span{width:104px;font-size:14px;font-weight:700}
.sb .tr{flex:1;height:9px;border-radius:5px;background:#E8EEF9}
.sb .tr i{display:block;height:100%;border-radius:5px}
.sb b{width:40px;text-align:right;font-size:14px;font-weight:800}
`, `
${statusBar('#0D1A3A')}
<div class="hdr"><h2>Progress</h2><div class="pill">This week ${I.chev('#0D1A3A')}</div></div>
<div class="ready card">${ring(82, '#2F6BFF', 104, 11)}<div><b>Exam ready</b><small>Based on your last<br>400 answers</small><span class="up">Up 6% this week</span></div></div>
<div class="tiles"><div class="card"><b>${I.flame(22)}21</b><small>day streak</small></div><div class="card"><b>1,240</b><small>questions done</small></div><div class="card"><b>86%</b><small>right first time</small></div></div>
<div class="chart card"><h4>Questions per day</h4><div class="bars">${WEEK.map(([d, v], i) => `<div class="${i === 5 ? 'on' : ''}"><i style="height:${v}px"></i>${d}</div>`).join('')}</div></div>
<div class="subs card">
  <div class="sb"><span>Cardiology</span><div class="tr"><i style="width:91%;background:#2F6BFF"></i></div><b>91%</b></div>
  <div class="sb"><span>Pharmacology</span><div class="tr"><i style="width:78%;background:#8B5CFF"></i></div><b>78%</b></div>
  <div class="sb"><span>Renal</span><div class="tr"><i style="width:58%;background:#FF4F8B"></i></div><b>58%</b></div>
</div>
${tabs('Me')}
${homeIndicator('#0D1A3A')}
`),
};

module.exports = { SCREENS };
