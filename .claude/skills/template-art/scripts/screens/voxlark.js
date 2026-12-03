// Voxlark demo screens.
const path = require('path');
const { statusBar, homeIndicator, page, ROOT } = require('./common');
const OUT = (n) => path.resolve(ROOT, 'public/data/projects', `voxlark-screen-${n}.png`);

// Same waveform as the library's waveformBarsSub, drawn into an SVG box.
const level = (i, bars) => {
  const t = i / (bars - 1);
  const env = 0.3 + 0.7 * Math.pow(Math.sin(Math.PI * t), 0.6);
  const wob = Math.abs(0.55 * Math.sin(i * 1.93 + 0.4) + 0.3 * Math.sin(i * 0.71 + 1.9) + 0.15 * Math.sin(i * 3.7));
  return Math.max(0.12, env * (0.3 + 0.7 * wob));
};
const wave = (w, h, bars, played, on = '#FF5A36', off = '#D9D2CE', seed = 0) => {
  const step = w / bars, bw = step * 0.56;
  let s = `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">`;
  for (let i = 0; i < bars; i++) {
    const bh = Math.max(bw, h * 0.92 * level(i + seed, bars + seed));
    s += `<rect x="${(i * step + (step - bw) / 2).toFixed(2)}" y="${((h - bh) / 2).toFixed(2)}" width="${bw.toFixed(2)}" height="${bh.toFixed(2)}" rx="${(bw / 2).toFixed(2)}" fill="${i / bars < played ? on : off}"/>`;
  }
  return s + '</svg>';
};

const ORB = {
  mara: 'radial-gradient(circle at 30% 30%, #FFD3C2, #FF7A52 55%, #E8452A)',
  theo: 'radial-gradient(circle at 30% 30%, #C9D3FF, #6B7CFF 55%, #3D3FD1)',
  ines: 'radial-gradient(circle at 30% 30%, #FFE9A8, #FFB23F 55%, #E07B12)',
  kai: 'radial-gradient(circle at 30% 30%, #BFF5E4, #34C7A0 55%, #138B74)',
  noor: 'radial-gradient(circle at 30% 30%, #F4CCFF, #C46BFF 55%, #8A2BD9)',
  ruben: 'radial-gradient(circle at 30% 30%, #D7D7D7, #8E8E93 55%, #4A4A4E)',
};

const CSS = `
:root{--ink:#121212;--coral:#FF5A36;--blush:#FFF4F0;--line:#EFE6E2;--muted:#8E8580}
body{font-family:'Inter Tight',sans-serif;color:var(--ink);background:#FFFAF8}
.hdr{position:absolute;top:58px;left:18px;right:18px;display:flex;align-items:center;justify-content:space-between;height:44px}
.hdr .t{font-weight:700;font-size:18px}
.ib{width:40px;height:40px;border-radius:50%;display:flex;align-items:center;justify-content:center;background:#fff;box-shadow:0 1px 0 rgba(0,0,0,.04),0 2px 10px rgba(0,0,0,.06)}
.big{font-weight:800;font-size:34px;letter-spacing:-1px;line-height:1.05}
.orb{border-radius:50%;flex:none}
.pill{display:inline-flex;align-items:center;gap:6px;height:28px;padding:0 11px;border-radius:999px;font-weight:600;font-size:13px;background:#F3ECE9;color:#5E5652}
.cta{display:flex;align-items:center;justify-content:space-between;height:60px;border-radius:999px;background:var(--ink);color:#fff;font-weight:700;font-size:17px;padding:0 8px 0 26px}
.cta i{width:44px;height:44px;border-radius:50%;background:#fff;display:flex;align-items:center;justify-content:center}
.dark body,body.dark{background:#0E0E0F;color:#fff}
`;
const I = {
  back: (c = '#121212') => `<svg width="20" height="20" viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7" fill="none" stroke="${c}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  more: (c = '#121212') => `<svg width="20" height="20" viewBox="0 0 24 24"><circle cx="5" cy="12" r="2" fill="${c}"/><circle cx="12" cy="12" r="2" fill="${c}"/><circle cx="19" cy="12" r="2" fill="${c}"/></svg>`,
  play: (c = '#fff', s = 18) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24"><path d="M8 5.5v13c0 .8.9 1.3 1.6.8l10-6.5c.6-.4.6-1.3 0-1.7l-10-6.4C8.9 4.2 8 4.7 8 5.5z" fill="${c}"/></svg>`,
  pause: (c = '#fff', s = 18) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24"><rect x="6" y="5" width="4.2" height="14" rx="1.4" fill="${c}"/><rect x="13.8" y="5" width="4.2" height="14" rx="1.4" fill="${c}"/></svg>`,
  arrow: (c = '#121212') => `<svg width="20" height="20" viewBox="0 0 24 24"><path d="M5 12h13M13 6l6 6-6 6" fill="none" stroke="${c}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  heart: (fill, s = 20) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24"><path d="M12 20s-7.5-4.6-7.5-10.2C4.5 7 6.5 5 9 5c1.4 0 2.4.7 3 1.6.6-.9 1.6-1.6 3-1.6 2.5 0 4.5 2 4.5 4.8C19.5 15.4 12 20 12 20z" fill="${fill}" stroke="${fill === 'none' ? '#8E8580' : fill}" stroke-width="1.8" stroke-linejoin="round"/></svg>`,
  search: (c = '#8E8580') => `<svg width="18" height="18" viewBox="0 0 24 24"><circle cx="11" cy="11" r="6.5" fill="none" stroke="${c}" stroke-width="2.2"/><path d="M16 16l4 4" stroke="${c}" stroke-width="2.2" stroke-linecap="round"/></svg>`,
  check: (c = '#fff') => `<svg width="14" height="14" viewBox="0 0 16 16"><path d="M3.5 8.5l3 3 6-7" fill="none" stroke="${c}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  sparkle: (c = '#FF5A36') => `<svg width="16" height="16" viewBox="0 0 24 24"><path d="M12 2c.6 4.6 3.4 7.4 8 8-4.6.6-7.4 3.4-8 8-.6-4.6-3.4-7.4-8-8 4.6-.6 7.4-3.4 8-8z" fill="${c}"/></svg>`,
  chevron: (c = '#8E8580') => `<svg width="14" height="14" viewBox="0 0 24 24"><path d="M9 6l6 6-6 6" fill="none" stroke="${c}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  r15: (c = '#121212') => `<svg width="30" height="30" viewBox="0 0 100 100"><path d="M50 20 C70 20 84 36 84 54 C84 73 69 88 50 88 C31 88 16 73 16 54 C16 43 21 34 28 28" fill="none" stroke="${c}" stroke-width="7" stroke-linecap="round"/><path d="M58 12 L49 20 L58 28" fill="none" stroke="${c}" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/><text x="50" y="66" font-family="Inter Tight" font-weight="700" font-size="30" text-anchor="middle" fill="${c}">15</text></svg>`,
  f15: (c = '#121212') => `<svg width="30" height="30" viewBox="0 0 100 100"><g transform="translate(100 0) scale(-1 1)"><path d="M50 20 C70 20 84 36 84 54 C84 73 69 88 50 88 C31 88 16 73 16 54 C16 43 21 34 28 28" fill="none" stroke="${c}" stroke-width="7" stroke-linecap="round"/><path d="M58 12 L49 20 L58 28" fill="none" stroke="${c}" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/></g><text x="50" y="66" font-family="Inter Tight" font-weight="700" font-size="30" text-anchor="middle" fill="${c}">15</text></svg>`,
  mic: (c = '#fff') => `<svg width="20" height="20" viewBox="0 0 24 24"><rect x="9" y="3" width="6" height="11" rx="3" fill="${c}"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21" fill="none" stroke="${c}" stroke-width="2" stroke-linecap="round"/></svg>`,
  globe: (c = '#121212') => `<svg width="18" height="18" viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5" fill="none" stroke="${c}" stroke-width="2"/><path d="M3.5 12h17M12 3.5c2.6 2.6 3.6 5.4 3.6 8.5s-1 5.9-3.6 8.5c-2.6-2.6-3.6-5.4-3.6-8.5s1-5.9 3.6-8.5z" fill="none" stroke="${c}" stroke-width="2"/></svg>`,
};

const SCREENS = {};

// ------------------------------------------------------------- 1 editor
SCREENS.editor = {
  out: OUT('editor'),
  html: () => page(CSS + `
.voice{position:absolute;top:116px;left:18px;right:18px;height:64px;border-radius:20px;background:#fff;display:flex;align-items:center;gap:12px;padding:0 14px;box-shadow:0 2px 14px rgba(0,0,0,.06)}
.voice .orb{width:40px;height:40px}
.voice b{font-weight:700;font-size:16px;display:block}
.voice span{font-size:13px;color:var(--muted);font-weight:500}
.voice .ch{margin-left:auto;display:flex;align-items:center;gap:6px;font-weight:600;font-size:13px;color:#5E5652}
.doc{position:absolute;top:198px;left:22px;right:22px;font-size:20px;line-height:1.55;font-weight:500;color:#3A3431}
.doc h2{font-size:26px;font-weight:800;letter-spacing:-.6px;color:var(--ink);margin:0 0 10px}
.doc p{margin:0 0 14px}
.doc mark{background:var(--coral);color:#fff;border-radius:6px;padding:1px 5px}
.doc .read{color:var(--ink)}
.doc .todo{color:#B5ACA8}
.pause{display:inline-flex;align-items:center;justify-content:center;height:22px;padding:0 7px;border-radius:6px;background:#FFE3DA;color:#E8452A;font-size:12px;font-weight:700;vertical-align:2px}
.player{position:absolute;left:14px;right:14px;bottom:110px;height:92px;border-radius:26px;background:#fff;box-shadow:0 4px 24px rgba(0,0,0,.08);display:flex;align-items:center;gap:12px;padding:0 14px}
.player .pb{width:56px;height:56px;border-radius:50%;background:var(--ink);display:flex;align-items:center;justify-content:center;flex:none}
.player .tm{font-size:12px;font-weight:600;color:var(--muted);display:flex;justify-content:space-between;margin-top:4px}
.bottom{position:absolute;left:18px;right:18px;bottom:30px}
`, `
${statusBar()}
<div class="hdr"><div class="ib">${I.back()}</div><div class="t">Podcast intro</div><div class="ib">${I.more()}</div></div>
<div class="voice"><div class="orb" style="background:${ORB.mara}"></div><div><b>Mara</b><span>Warm · English (US)</span></div><div class="ch">Change ${I.chevron()}</div></div>
<div class="doc">
  <h2>Episode 12: Small wins</h2>
  <p class="read">Welcome back to <mark>Morning</mark> Notes, the show about the small habits that change a day.</p>
  <p class="todo">Today we talk to a baker who wakes up at four <span class="pause">0.5s</span> and still calls it the best part of her job.</p>
  <p class="todo">Grab a coffee, get comfortable, and let's begin.</p>
</div>
<div class="player"><div class="pb">${I.pause('#fff', 22)}</div><div style="flex:1">${wave(276, 44, 46, 0.36)}<div class="tm"><span>0:09</span><span>0:28</span></div></div></div>
<div class="bottom"><div class="cta">Create voiceover<i>${I.arrow()}</i></div></div>
${homeIndicator()}`),
};

// ------------------------------------------------------------- 2 voices (dark)
const vrow = (orb, name, tags, sel, heart) => `<div class="vr${sel ? ' sel' : ''}"><div class="pb" style="background:${sel ? '#FF5A36' : '#2A2A2C'}">${sel ? I.pause('#fff', 18) : I.play('#fff', 18)}</div><div class="orb" style="width:38px;height:38px;background:${orb}"></div><div class="nm"><b>${name}</b><div class="tg">${tags.map((t) => `<span>${t}</span>`).join('')}</div></div>${I.heart(heart ? '#FF5A36' : 'none', 22)}</div>`;
SCREENS.voices = {
  out: OUT('voices'),
  html: () => page(CSS + `
body{background:#0E0E0F;color:#fff}
.ttl{position:absolute;top:110px;left:20px;font-weight:800;font-size:34px;letter-spacing:-1px}
.srch{position:absolute;top:164px;left:18px;right:18px;height:46px;border-radius:14px;background:#1C1C1E;display:flex;align-items:center;gap:8px;padding:0 14px;color:#8E8E93;font-size:15px;font-weight:500}
.chips{position:absolute;top:224px;left:18px;right:0;display:flex;gap:8px}
.chips span{height:34px;padding:0 14px;border-radius:999px;background:#1C1C1E;color:#D1D1D6;font-weight:600;font-size:14px;display:flex;align-items:center}
.chips .on{background:#fff;color:#121212}
.list{position:absolute;top:276px;left:14px;right:14px}
.vr{display:flex;align-items:center;gap:12px;height:86px;padding:0 14px;border-radius:22px;background:#1A1A1C;margin-bottom:10px}
.vr.sel{background:#232325;box-shadow:inset 0 0 0 1.5px #FF5A36}
.vr .pb{width:44px;height:44px;border-radius:50%;display:flex;align-items:center;justify-content:center;flex:none}
.vr .nm{flex:1}
.vr .nm b{font-weight:700;font-size:17px}
.tg{display:flex;gap:5px;margin-top:5px}
.tg span{height:22px;padding:0 8px;border-radius:999px;background:#2C2C2E;color:#C7C7CC;font-size:11.5px;font-weight:600;display:flex;align-items:center}
.wv{position:absolute;left:14px;right:14px;bottom:112px;height:84px;border-radius:22px;background:#1A1A1C;display:flex;align-items:center;gap:12px;padding:0 16px}
.bottom{position:absolute;left:18px;right:18px;bottom:30px}
.bottom .cta{background:#fff;color:#121212}
.bottom .cta i{background:#121212}
`, `
${statusBar('#fff')}
<div class="hdr"><div class="ib" style="background:#1C1C1E">${I.back('#fff')}</div><div class="ib" style="background:#1C1C1E">${I.more('#fff')}</div></div>
<div class="ttl">Voices</div>
<div class="srch">${I.search('#8E8E93')} Search 240 voices</div>
<div class="chips"><span class="on">All</span><span>Warm</span><span>Deep</span><span>Bright</span><span>Calm</span></div>
<div class="list">
${vrow(ORB.mara, 'Mara', ['Warm', 'Female', 'English'], true, true)}
${vrow(ORB.theo, 'Theo', ['Deep', 'Male', 'English'], false, false)}
${vrow(ORB.ines, 'Inès', ['Bright', 'Female', 'French'], false, true)}
${vrow(ORB.kai, 'Kai', ['Calm', 'Male', 'Spanish'], false, false)}
</div>
<div class="wv"><div style="font-weight:700;font-size:14px;width:56px;color:#FF5A36">Mara</div>${wave(250, 40, 44, 0.42, '#FF5A36', '#3A3A3C')}</div>
<div class="bottom"><div class="cta">Use this voice<i>${I.arrow('#fff')}</i></div></div>
${homeIndicator('#fff')}`),
};

// ------------------------------------------------------------- 3 languages
const lrow = (name, native, accent, sel) => `<div class="lr${sel ? ' sel' : ''}"><div><b>${name}</b><span>${native}${accent ? ' · ' + accent : ''}</span></div>${sel ? `<i>${I.check()}</i>` : I.chevron('#C4BAB6')}</div>`;
SCREENS.languages = {
  out: OUT('languages'),
  html: () => page(CSS + `
.ttl{position:absolute;top:110px;left:20px;font-weight:800;font-size:34px;letter-spacing:-1px}
.sub{position:absolute;top:154px;left:20px;font-weight:500;font-size:15px;color:var(--muted)}
.srch{position:absolute;top:190px;left:18px;right:18px;height:46px;border-radius:14px;background:#fff;display:flex;align-items:center;gap:8px;padding:0 14px;color:var(--muted);font-size:15px;font-weight:500;box-shadow:0 2px 12px rgba(0,0,0,.05)}
.list{position:absolute;top:254px;left:16px;right:16px;border-radius:22px;background:#fff;box-shadow:0 2px 16px rgba(0,0,0,.05);overflow:hidden}
.lr{display:flex;align-items:center;justify-content:space-between;height:64px;padding:0 18px;border-bottom:1px solid var(--line)}
.lr:last-child{border-bottom:0}
.lr b{display:block;font-weight:700;font-size:16.5px}
.lr span{font-size:13.5px;color:var(--muted);font-weight:500}
.lr.sel{background:#FFF1EC}
.lr i{width:26px;height:26px;border-radius:50%;background:var(--coral);display:flex;align-items:center;justify-content:center}
.bottom{position:absolute;left:18px;right:18px;bottom:30px}
`, `
${statusBar()}
<div class="hdr"><div class="ib">${I.back()}</div><div class="ib">${I.globe()}</div></div>
<div class="ttl">Language</div>
<div class="sub">Mara speaks 32 languages</div>
<div class="srch">${I.search()} Search languages</div>
<div class="list">
${lrow('English', 'English', 'US', false)}
${lrow('Spanish', 'Español', 'Mexico', true)}
${lrow('French', 'Français', 'France', false)}
${lrow('German', 'Deutsch', '', false)}
${lrow('Italian', 'Italiano', '', false)}
${lrow('Portuguese', 'Português', 'Brazil', false)}
${lrow('Turkish', 'Türkçe', '', false)}
${lrow('Dutch', 'Nederlands', '', false)}
</div>
<div class="bottom"><div class="cta">Translate and read<i>${I.arrow()}</i></div></div>
${homeIndicator()}`),
};

// ------------------------------------------------------------- 4 tune
const slider = (label, value, pct) => `<div class="sl"><div class="row"><span>${label}</span><b>${value}</b></div><div class="tr"><i style="width:${pct}%"></i><em style="left:${pct}%"></em></div></div>`;
SCREENS.tune = {
  out: OUT('tune'),
  html: () => page(CSS + `
body{background:#0E0E0F;color:#fff}
.doc{position:absolute;top:128px;left:22px;right:22px;font-size:22px;line-height:1.55;font-weight:500;color:#8E8E93}
.doc p{margin:0}
.doc b{color:#fff;font-weight:600}
.doc .w{position:relative;background:#FF5A36;color:#fff;border-radius:8px;padding:2px 6px}
.tool{position:relative;margin:14px 0 18px 30px;width:max-content;height:46px;border-radius:14px;background:#fff;color:#121212;display:flex;align-items:center;gap:2px;padding:0 6px;box-shadow:0 8px 24px rgba(0,0,0,.4)}
.tool:before{content:'';position:absolute;left:34px;top:-7px;width:14px;height:14px;background:#fff;transform:rotate(45deg);border-radius:2px}
.mini{position:absolute;top:60px;left:18px;right:18px;display:flex;align-items:center;justify-content:space-between;height:44px}
.mini .t{font-weight:700;font-size:18px;color:#fff}
.tool span{height:34px;padding:0 10px;border-radius:10px;display:flex;align-items:center;gap:5px;font-weight:700;font-size:13.5px}
.tool .on{background:#FFE3DA;color:#E8452A}
.sheet{position:absolute;left:0;right:0;bottom:0;height:470px;border-radius:30px 30px 0 0;background:#1A1A1C;padding:14px 22px 0}
.grab{width:40px;height:5px;border-radius:3px;background:#3A3A3C;margin:0 auto 14px}
.sheet h3{margin:0 0 4px;font-size:22px;font-weight:800;letter-spacing:-.5px}
.sheet p{margin:0 0 16px;font-size:14px;color:#8E8E93;font-weight:500}
.sl{margin-bottom:20px}
.sl .row{display:flex;justify-content:space-between;font-size:15px;font-weight:600;color:#D1D1D6;margin-bottom:10px}
.sl .row b{color:#fff}
.tr{position:relative;height:8px;border-radius:4px;background:#3A3A3C}
.tr i{position:absolute;left:0;top:0;bottom:0;border-radius:4px;background:#FF5A36}
.tr em{position:absolute;top:50%;width:26px;height:26px;margin:-13px 0 0 -13px;border-radius:50%;background:#fff;box-shadow:0 2px 8px rgba(0,0,0,.4)}
.sheet .cta{background:#fff;color:#121212;margin-top:6px}
.sheet .cta i{background:#121212}
`, `
${statusBar('#fff')}
<div class="mini"><div class="ib" style="background:#1C1C1E">${I.back('#fff')}</div><div class="t">Podcast intro</div><div class="ib" style="background:#1C1C1E">${I.more('#fff')}</div></div>
<div class="doc"><p><b>Grab a coffee, get comfortable, and</b> <span class="w">really</span> <b>listen.</b></p>
<div class="tool"><span class="on">${I.sparkle('#E8452A')} Emphasis</span><span>Pause</span><span>Slower</span><span>Spell</span></div>
<p>Today we talk to a baker who wakes up at four and still calls it the best part of her job.</p></div>
<div class="sheet"><div class="grab"></div><h3>Fine-tune</h3><p>Changes apply to the selected words</p>
${slider('Speed', '1.1x', 58)}${slider('Pitch', '+2', 64)}${slider('Emotion', 'Upbeat', 76)}
<div class="cta">Apply to "really"<i>${I.arrow('#fff')}</i></div></div>
${homeIndicator('#fff')}`),
};

// ------------------------------------------------------------- 5 export
const fmt = (ext, label, size, sel) => `<div class="fm${sel ? ' sel' : ''}"><div class="ic">${ext}</div><div class="nm"><b>${label}</b><span>${size}</span></div><div class="rd">${sel ? '<i></i>' : ''}</div></div>`;
SCREENS.export = {
  out: OUT('export'),
  html: () => page(CSS + `
.card{position:absolute;top:110px;left:16px;right:16px;height:190px;border-radius:28px;background:linear-gradient(150deg,#FF7A52,#FF5A36 60%,#E8452A);color:#fff;padding:18px 20px;overflow:hidden}
.card b{font-weight:800;font-size:24px;letter-spacing:-.5px}
.card span{display:block;font-size:14px;font-weight:600;opacity:.85;margin-top:2px}
.card .w{position:absolute;left:20px;right:20px;bottom:22px;display:flex;align-items:center;gap:12px}
.card .pb{width:48px;height:48px;border-radius:50%;background:#fff;display:flex;align-items:center;justify-content:center;flex:none}
.ttl{position:absolute;top:322px;left:22px;font-weight:800;font-size:20px;letter-spacing:-.4px}
.list{position:absolute;top:360px;left:16px;right:16px}
.fm{display:flex;align-items:center;gap:14px;height:76px;padding:0 16px;border-radius:22px;background:#fff;margin-bottom:10px;box-shadow:0 2px 14px rgba(0,0,0,.05)}
.fm.sel{box-shadow:inset 0 0 0 2px #FF5A36,0 2px 14px rgba(0,0,0,.05)}
.fm .ic{width:48px;height:48px;border-radius:14px;background:#FFF1EC;color:#E8452A;font-weight:800;font-size:13px;display:flex;align-items:center;justify-content:center}
.fm .nm{flex:1}
.fm .nm b{display:block;font-weight:700;font-size:16.5px}
.fm .nm span{font-size:13.5px;color:var(--muted);font-weight:500}
.rd{width:26px;height:26px;border-radius:50%;border:2px solid #D9D2CE;display:flex;align-items:center;justify-content:center}
.fm.sel .rd{border-color:#FF5A36}
.rd i{width:14px;height:14px;border-radius:50%;background:#FF5A36}
.tog{position:absolute;top:628px;left:16px;right:16px;height:64px;border-radius:22px;background:#fff;display:flex;align-items:center;justify-content:space-between;padding:0 18px;font-weight:600;font-size:16px;box-shadow:0 2px 14px rgba(0,0,0,.05)}
.sw{width:52px;height:32px;border-radius:999px;background:#34C759;position:relative}
.sw:after{content:'';position:absolute;right:3px;top:3px;width:26px;height:26px;border-radius:50%;background:#fff;box-shadow:0 2px 4px rgba(0,0,0,.2)}
.bottom{position:absolute;left:18px;right:18px;bottom:30px}
`, `
${statusBar()}
<div class="hdr"><div class="ib">${I.back()}</div><div class="t">Export</div><div class="ib">${I.more()}</div></div>
<div class="card"><b>Podcast intro</b><span>Mara · 0:28</span><div class="w"><div class="pb">${I.play('#FF5A36', 22)}</div>${wave(250, 44, 44, 1, 'rgba(255,255,255,0.95)', '#fff', 3)}</div></div>
<div class="ttl">Format</div>
<div class="list">
${fmt('MP3', 'Audio, MP3', '0.4 MB · for podcasts', true)}
${fmt('WAV', 'Studio, WAV', '4.9 MB · lossless', false)}
${fmt('MP4', 'Video with captions', '2.1 MB · for Reels and Shorts', false)}
</div>
<div class="tog">Add background music<div class="sw"></div></div>
<div class="bottom"><div class="cta">Export and share<i>${I.arrow()}</i></div></div>
${homeIndicator()}`),
};

module.exports = { SCREENS, wave, level, ORB };
