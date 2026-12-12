const path = require('path');
const { ROOT, page, statusBar, homeIndicator } = require('./common');

const fonts = '<link href="https://fonts.googleapis.com/css2?family=Poppins:wght@400;500;600;700&family=Nunito:wght@900&display=block" rel="stylesheet">';
const base = `
body{background:white;color:#0c0b0c;font:400 16px/1.5 Poppins,sans-serif}
.status{height:62px;padding:6px 34px 0 56px;font:600 17.5px/1 system-ui,sans-serif}
.status .sicons{gap:7px}
.homebar{opacity:.08}
h1,h2,p{margin:0}
h1{font-size:34px;line-height:43px}
h2{font-size:20px;letter-spacing:-.35px}
header{display:flex;align-items:center;gap:8px;position:absolute;left:31px;right:33px;top:88px;font-weight:700}
.flag{height:20px;width:20px;border-radius:50%;background:linear-gradient(black 33%,#e00 33% 66%,#ffce00 66%)}
.french{background:linear-gradient(90deg,#153f93 27%,#fff 27% 73%,#e52f40 73%);box-shadow:0 1px 6px #0001}
.count{margin-left:auto;display:flex;gap:8px;align-items:center;font-size:14px}
main{position:absolute;top:140px;left:21px;right:20px}
main>p{color:#706f74;margin-top:3px}
section{position:relative;overflow:hidden;border-radius:28px;color:white}
`;

const SCREENS = {};
const focus = `
body::before,body::after{content:"";position:absolute;inset:420px 0 0;pointer-events:none;z-index:2;backdrop-filter:blur(1.1px);mask-image:linear-gradient(transparent,black 130px)}
body::after{top:490px;backdrop-filter:blur(2.4px);mask-image:linear-gradient(transparent,black 145px)}
`;
function screen(name, css, body) {
  SCREENS[name] = {
    out: path.join(ROOT, 'public/data/projects', `verbivy-screen-${name}.jpg`),
    html: () => page(base + css, statusBar('#000') + body + homeIndicator()).replace('</head>', fonts + '</head>'),
  };
}

const check = `<svg width="16" height="16" viewBox="0 0 16 16"><path d="M2 8l4 4 8-8" stroke="currentColor" fill="none" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const flame = `<svg width="12" height="15" viewBox="0 0 12 15"><path fill="currentColor" fill-rule="evenodd" d="M4 0C11 2 14 14 6 14 1 14 0 10 2 7 3 5 5 4 4 0M6 7C5 9 3 12 6 12 8 12 7 8 6 7"/></svg>`;
const header = (lang, days) => `<header>
  <span class="flag ${lang.toLowerCase()}"></span>${lang}
  <svg width="15" height="14"><path d="M3 5l4.5 4.5L12 5" stroke="#78787c" fill="none" stroke-width="1.25"/></svg>
  <div class="count"><span style="display:flex;color:#ff8b36">${flame}</span>${days}</div>
</header>`;

const user = `<svg width="35" height="35" viewBox="0 0 35 35">
  <circle cx="17.5" cy="17.5" r="17.5" fill="var(--pale)"/>
  <g fill="currentColor"><circle cx="17.5" cy="13" r="4.3"/><path d="M10 26c0-9 15-9 15 0Z"/></g>
</svg>`;
const message = (speaker, text) => `<article class="${speaker}">
  <div class="speaker">${user}${speaker === 'me' ? 'You' : 'Your tutor'}</div>
  <p>${text}</p>
</article>`;

screen('chat', `
body{background:#f8f7f5}
.title{text-align:center;margin:0;padding-top:74px;font-size:17px;font-weight:700}
.subtitle{text-align:center;font-size:13px;color:#777}
.conversation{position:absolute;top:271px;left:21px;right:19px}
article{height:122px;--pale:#efebfe;color:#8062f6}
.me{--pale:#e7f5ee;color:#4ea984}
.speaker{display:flex;align-items:center;gap:9px;font-size:15px;font-weight:600}
.me .speaker{flex-direction:row-reverse}
article p{font-size:16px;line-height:24.5px;padding:11px 13px;background:var(--pale);color:#171618;border-radius:12px;margin:5px 0 0 41px}
.me p{margin:5px 41px 0 0}
article:last-child p{padding:10px 13px 7px}
.mic{position:absolute;top:749px;left:167px;width:68px;height:68px;display:grid;place-items:center;border-radius:50%;background:#50aa84;box-shadow:0 5px 12px #39795324}
.hint{position:absolute;left:0;right:0;top:823px;text-align:center;color:#828181;font-size:13px}
`, `
<div class="title">Speaking practice</div>
<p class="subtitle">Lesson 1 · Italian</p>
<div class="conversation">
  ${message('tutor', "Ciao! Com'è andata la tua<br>giornata?")}
  ${message('me', 'Bene, grazie. Oggi ho andato al<br>mercato.')}
  ${message('tutor', 'Quasi! Con "andare" si dice "sono<br>andato", non "ho andato".')}
  ${message('me', 'Ah, ok. Oggi sono andato al mercato<br>e ho comprato della frutta.')}
</div>
<div class="mic">
  <svg width="26" height="26" viewBox="0 0 26 26">
    <rect x="9" y="2" width="8" height="14" rx="4" fill="white"/>
    <path d="M5 11a8 8 0 0016 0M13 19v4m-4 0h8" stroke="white" fill="none" stroke-width="2" stroke-linecap="round"/>
  </svg>
</div>
<div class="hint">Hold to speak</div>
`);

screen('quiz', focus + `
body{text-align:center;background:#f7f6f4;color:#262527}
.close{position:absolute;left:22px;top:74px}
.meter{position:absolute;left:62px;right:14px;top:79px;height:7.5px;background:#d7d4d0;border-radius:6px}
.meter div{width:10%;height:100%;border-radius:inherit;background:#59ab89}
main{top:144px;right:21px}
.question{height:161px;background:white;border-radius:21px;padding-top:35px;color:#747378;font-size:13px;box-shadow:0 4px 28px #17121714}
.question strong{font-weight:500;font-size:12.8px}
.question h1{color:#242325;font-size:31px;line-height:43px;letter-spacing:0;margin:1px 0 7px}
.answers{display:grid;gap:17px;margin-top:29px}
.answer{color:#67676b;font:600 18px/1 'Hiragino Sans',sans-serif;position:relative;display:grid;place-items:center;height:73px;padding:0 24px 5px 0;border-radius:50px;border:1px solid #d5d4d1;background:white}
.answer:nth-child(2){font-weight:700;color:#525255}
.chosen{font-weight:800;color:#319a6e;border:2.5px solid #59ab89;background:#e8f6ef;padding-bottom:2px}
.chosen span{position:absolute;right:16px;top:22px;width:26px;height:26px;background:#59ab89;color:#fff;display:grid;place-items:center;border-radius:50%}
.correct{margin-top:42px;font-size:18px;font-weight:600}
.translation{font-size:14px;color:#747378;margin-top:10px}
.continue{background:#4faa82;border-radius:36px;margin-top:53px;color:white;font-size:18px;line-height:64px;font-weight:600}
`, `
<svg class="close" width="18" height="18" viewBox="0 0 18 18"><path d="M3 3l12 12M3 15L15 3" fill="none" stroke="#101010" stroke-width="2.2" stroke-linecap="round"/></svg>
<div class="meter"><div></div></div>
<main>
  <div class="question"><strong>WHICH PHRASE MATCHES THIS MEANING?</strong><h1>to buy ticket</h1>(verb)</div>
  <div class="answers" lang="ja">
    <div class="answer">前に</div>
    <div class="answer">早く</div>
    <div class="answer chosen">チケットを買う<span>${check}</span></div>
  </div>
  <div class="correct">That's correct!</div>
  <p class="translation">Chiketto o kau</p>
  <div class="continue">Continue</div>
</main>
`);

const arrow = `<svg width="36" height="36"><circle cx="18" cy="18" r="18" fill="#ffffff38"/><path d="M12 18h12m-5-5 5 5-5 5" stroke="white" stroke-width="2" stroke-linejoin="round" fill="none" stroke-linecap="round"/></svg>`;
const clipboard = `<svg width="54" height="48" viewBox="0 0 54 48">
  <rect x="9" y="3" width="36" height="44" rx="3" fill="#e2a04b"/>
  <path d="M12 6h30v27L32 43H12Z" fill="#fffdfd"/>
  <path d="M32 43V33h10" fill="#eee7f6"/>
  <path d="M19 11V5h5a3 3 0 016 0h5v6Z" fill="#86778b"/>
  <path d="M15 18h24M15 23h24M15 28h24M15 33h14" fill="none" stroke="#9692ac" stroke-width="1.6"/>
</svg>`;
const headphones = `<svg width="54" height="48" viewBox="0 0 54 48">
  <path d="M8 32v-8a19 19 0 0138 0v8" stroke="#d7dee6" stroke-width="4" fill="none"/>
  <path d="M8 26v-5a19 19 0 0138 0v5" stroke="#e0b0a5" stroke-width="2" fill="none"/>
  ${[1, -1].map(s => `<g transform="translate(27 25) scale(${s} 1) rotate(-17)">
    <rect x="-24" y="-2" width="8" height="16" rx="3" fill="#f3ddd9"/>
    <rect x="-20" y="-4" width="8" height="20" rx="3" fill="#8f9db3"/>
  </g>`).join('')}
</svg>`;
const skill = (icon, label, title, caption) => `<section class="skill">
  <div class="icon">${icon}${arrow}</div>
  <b>${label}</b>
  <h2>${title}</h2>
  <p>${caption}</p>
</section>`;
screen('practice', focus + `
header{left:32px;top:86px}
h1{position:relative;top:1px}
main>p{letter-spacing:.15px;position:relative;top:-1px}
.vocab{margin-top:19px;background:linear-gradient(#44bb83,#51b482 35%,#64c995);padding:33px 20px 20px;height:212px}
.vocab::before{content:"";position:absolute;right:-20px;top:-18px;border:39px solid #ffffff20;width:34px;height:85px;transform:rotate(-13deg);border-radius:56px}
.vocab h2{font:900 28px/36px Nunito,sans-serif;letter-spacing:-.3px}
.vocab p{font-size:14.5px;margin-top:5px}
.practice{position:absolute;left:20px;right:20px;bottom:21px;text-align:center;font-size:19.5px;line-height:66px;background:#1f634972;border-radius:40px;font-weight:600}
.skills{display:grid;grid-template-columns:1fr 1fr;gap:14px;margin-top:18px}
.skill{background:linear-gradient(#8d63d5,#c5a5ef);height:204px;padding:20px 18px}
.skill:nth-child(2){background:linear-gradient(#32aacc,#7fd9ec)}
.skill::before{content:"";position:absolute;left:65%;top:-20px;width:90px;height:117px;border-radius:40px;transform:rotate(-18deg);background:#ffffff24}
.skill:nth-child(2)::before{background:none;border-radius:60%;border:10px solid #ffffff2a}
.icon{display:flex;align-items:center;justify-content:space-between;margin-bottom:19px}
.skill b{font-size:12px;opacity:.88}
.skill h2{font:900 20px/1.4 Nunito,sans-serif;margin:7px 0}
.skill p{font-size:13px}
.dialogue{margin-top:18px;padding:28px 20px;background:linear-gradient(105deg,#ffa249,#f88741);height:125px}
.dialogue p{font-size:14px;margin-top:8px}
`, `
${header('German', 0)}
<main>
  <h1>Practice</h1>
  <p>Build skills with quick, focused exercises.</p>
  <section class="vocab">
    <h2>Vocabulary</h2>
    <p>Learn and practice new words.</p>
    <div class="practice">Practice</div>
  </section>
  <div class="skills">
    ${skill(clipboard, 'Skill drills', 'Grammar', 'Build sentences one step at a time.')}
    ${skill(headphones, 'Audio practice', 'Listening', 'Improve your listening skills.')}
  </div>
  <section class="dialogue"><h2>Conversation</h2><p>Talk to your tutor about your day.</p></section>
</main>
`);

const clock = `<svg width="32" height="32" viewBox="0 0 32 32">
  <defs><radialGradient id="face"><stop stop-color="#f8f7fa"/><stop offset="1" stop-color="#d3d1db"/></radialGradient></defs>
  <circle cx="16" cy="16" r="13.5" stroke="#67686a" stroke-width="3.5" fill="url(#face)"/>
  <path d="M16 16V7" stroke="#8f4b60" stroke-width="2.5" stroke-linecap="round"/>
  <circle cx="16" cy="16" r="2" fill="#b9acba"/>
</svg>`;
const cup = `<svg width="32" height="32" viewBox="0 0 32 32">
  <defs><linearGradient id="gold" x2="1" y2=".3"><stop stop-color="#cd581d"/><stop offset="1" stop-color="#ffdf53"/></linearGradient></defs>
  <path d="M10 6C-2 2 4 12 12 12M22 6c12-4 6 6-2 6" fill="none" stroke="url(#gold)" stroke-width="2"/>
  <path d="M8 1h16Q24 14 18 17V22H14V17Q8 14 8 1" fill="url(#gold)"/>
  <path d="M7 22Q7 21 9 21H23Q25 21 25 22L27 31H5Z" fill="#914c5f"/>
  <rect x="12" y="24" width="8" height="3" rx=".7" fill="#ffca59"/>
</svg>`;
const stat = (icon, value, caption) => `<div><div class="symbol">${icon}</div><b>${value}</b><p>${caption}</p></div>`;
const week = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((day, i) =>
  `<div>${day}<div class="day">${i < 2 ? check : ''}</div></div>`).join('');

screen('progress', focus + `
header{left:30px;right:32px;top:97px}
main{left:20px;top:160px}
h1{font-size:31px;letter-spacing:-.5px}
main>p{font-size:15px;margin-top:12px}
.stats{display:grid;grid-template-columns:repeat(3,1fr);margin-top:22px;padding:26px 5px 0;height:168px;background:#f1f0ee;border-radius:28px;text-align:center}
.symbol{display:grid;justify-items:center;align-items:start;height:42px}
.speech{margin-top:5px}
.stats b{font-size:23px}
.stats p{margin-top:10px;font-size:11.5px;line-height:16px;color:#555}
.speech{display:inline-block;width:29px;height:21px;position:relative;background:linear-gradient(150deg,#fbf8ff,#d1c8f6);border-radius:50%;box-shadow:inset 1px -2px 3px #906eb840}
.speech::before{content:"";position:absolute;bottom:-2px;left:5px;border-right:6px solid transparent;border-bottom:5px solid #cac0e4}
.streak{margin-top:20px;padding:16px 22px 0;height:206px;background:linear-gradient(#f06e0e,#ffb839)}
.streak h2{font-size:20px}
.streak p{font-size:13px;margin-top:6px;font-weight:500}
.week{display:grid;grid-template-columns:repeat(7,1fr);text-align:center;font-size:10px;font-weight:600;margin-top:15px}
.day{margin:8px auto;width:32px;height:32px;display:grid;place-items:center;background:#ffffff69;border-radius:50%}
.week>div:nth-child(-n+2) .day{color:#f88d31;background:white}
.week>div:nth-child(2) .day{border:2px solid #a9501d}
.streak>svg{position:absolute;top:-32px;right:-30px;width:156px;height:auto;color:#ffffff29;transform:rotate(-21deg)}
.record{margin-top:24px;font-size:18px}
.recent{padding:10px 0;border-bottom:1px solid #eee;display:flex;justify-content:space-between;font-size:14px}
.recent span{color:#666}
`, `
${header('French', 6)}
<main>
  <h1>Every little bit adds up.</h1>
  <p>Look how far you've come.</p>
  <div class="stats">
    ${stat('<span class="speech"></span>', '189', 'Practice<br>sessions')}
    ${stat(clock, '1h 58m', 'Time<br>practiced')}
    ${stat(cup, '218', 'Lessons<br>completed')}
  </div>
  <section class="streak">
    ${flame}
    <h2>6-day streak</h2>
    <p>Small steps. A stronger habit.</p>
    <div class="week">${week}</div>
  </section>
  <h2 class="record">Recent practice</h2>
  <div class="recent">At the café <span>8 min</span></div>
  <div class="recent">Making plans <span>5 min</span></div>
  <div class="recent">Buying a train ticket <span>7 min</span></div>
</main>
`);

module.exports = { SCREENS };
