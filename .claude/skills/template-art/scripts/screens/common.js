// Shared bits for the demo app screens (402 x 874 CSS px, shot at 3x = 1206 x 2622).
const path = require('path');
const ROOT = require('../paths').ROOT.replace(/\\/g, '/');
const img = (rel) => `file:///${ROOT}/public/${rel}`;

const statusBar = (color = '#17171C', time = '9:41') => `
<div class="status" style="color:${color}">
  <span class="time">${time}</span>
  <span class="sicons">
    <svg width="19" height="12" viewBox="0 0 19 12"><rect x="0" y="8" width="3.2" height="4" rx="1" fill="${color}"/><rect x="5.2" y="5.5" width="3.2" height="6.5" rx="1" fill="${color}"/><rect x="10.4" y="3" width="3.2" height="9" rx="1" fill="${color}"/><rect x="15.6" y="0" width="3.2" height="12" rx="1" fill="${color}"/></svg>
    <svg width="17" height="12" viewBox="0 0 17 12"><path d="M8.5 2.2c2.6 0 5 1 6.8 2.7l1.2-1.3C14.4 1.6 11.6.4 8.5.4S2.6 1.6.5 3.6l1.2 1.3C3.5 3.2 5.9 2.2 8.5 2.2z" fill="${color}"/><path d="M8.5 5.6c1.6 0 3.1.6 4.3 1.7l1.2-1.3C12.5 4.6 10.6 3.8 8.5 3.8S4.5 4.6 3 6l1.2 1.3c1.2-1.1 2.7-1.7 4.3-1.7z" fill="${color}"/><path d="M8.5 9c.7 0 1.3.3 1.8.7L8.5 11.6 6.7 9.7C7.2 9.3 7.8 9 8.5 9z" fill="${color}"/></svg>
    <svg width="27" height="13" viewBox="0 0 27 13"><rect x="0.6" y="0.6" width="22.8" height="11.8" rx="3.6" fill="none" stroke="${color}" stroke-opacity="0.4" stroke-width="1.2"/><rect x="2.4" y="2.4" width="19.2" height="8.2" rx="2.2" fill="${color}"/><path d="M25 4.4v4.2c.9-.3 1.5-1.2 1.5-2.1s-.6-1.8-1.5-2.1z" fill="${color}" fill-opacity="0.45"/></svg>
  </span>
</div>`;

const homeIndicator = (color = '#17171C') => `<div class="homebar" style="background:${color}"></div>`;

const BASE_CSS = `
*{box-sizing:border-box}
html,body{margin:0;padding:0}
body{width:402px;height:874px;overflow:hidden;position:relative;-webkit-font-smoothing:antialiased}
.status{position:absolute;top:0;left:0;right:0;height:54px;display:flex;align-items:center;justify-content:space-between;padding:6px 26px 0 44px;font:600 17px/1 'Inter Tight',sans-serif;z-index:50}
.status .sicons{display:flex;gap:6px;align-items:center}
.homebar{position:absolute;bottom:8px;left:50%;width:140px;height:5px;border-radius:3px;margin-left:-70px;z-index:50}
`;

const FONTS = '<link href="https://fonts.googleapis.com/css2?family=Lilita+One&family=Baloo+2:wght@500;600;700;800&family=Inter+Tight:wght@400;500;600;700;800&family=Plus+Jakarta+Sans:wght@400;500;600;700;800&family=Fredoka:wght@500;600;700&display=block" rel="stylesheet">';

const page = (css, body) => `<!doctype html><html><head><meta charset="utf-8">${FONTS}<style>${BASE_CSS}${css}</style></head><body>${body}</body></html>`;

module.exports = { ROOT, img, statusBar, homeIndicator, page, FONTS };
