// Flat, outline-free people (front view, upper body, flat bottom edge).
const G = require('./geo');
const { P, smooth, circle, ellipse } = G;
const S = (pts, t = 1) => smooth(pts.map(([x, y]) => P(x, y)), true, t);
const path = (d, fill, extra = '') => `<path d="${d}" fill="${fill}"${extra}/>`;
const stroke = (d, color, w, extra = '') => `<path d="${d}" fill="none" stroke="${color}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"${extra}/>`;

// Shared torso: shoulders at y~500, flat bottom at 860.
const torso = (fill, shade) =>
  path(S([[110, 860], [118, 690], [160, 584], [250, 526], [350, 500], [450, 500], [550, 526], [640, 584], [682, 690], [690, 860]], 0.9), fill) +
  path(S([[122, 860], [130, 700], [164, 610], [214, 572], [200, 680], [196, 860]], 0.9), shade) +
  path(S([[678, 860], [670, 700], [636, 610], [586, 572], [600, 680], [604, 860]], 0.9), shade);

const head = (skin) => path(S([[400, 176], [486, 196], [520, 268], [514, 352], [486, 418], [440, 452], [400, 460], [360, 452], [314, 418], [286, 352], [280, 268], [314, 196]], 1), skin);
const neck = (skinS) => path(S([[356, 420], [444, 420], [452, 490], [474, 518], [400, 540], [326, 518], [348, 490]], 0.8), skinS);
const collar = (shade) => path(S([[330, 500], [400, 538], [470, 500], [492, 520], [400, 572], [308, 520]], 0.8), shade);

const headphones = (band, cup, cushion, dot, over = 0) =>
  stroke(`M282 ${330 + over} C270 200 330 ${112 - over} 400 ${108 - over} C470 ${112 - over} 530 200 518 ${330 + over}`, band, 30) +
  stroke('M300 250 C306 170 352 132 400 130', '#FFFFFF', 6, ' opacity="0.18"') +
  path(S([[236, 300], [282, 282], [300, 330], [298, 400], [278, 430], [236, 420], [222, 360]], 0.9), cup) +
  path(S([[524, 282], [566, 300], [580, 360], [566, 420], [524, 430], [504, 400], [502, 330]], 0.9), cup) +
  path(S([[502, 300], [526, 290], [534, 360], [526, 424], [502, 414], [494, 360]], 0.9), cushion) +
  path(S([[298, 300], [274, 290], [266, 360], [274, 424], [298, 414], [306, 360]], 0.9), cushion) +
  path(circle(550, 356, 13), dot) + path(circle(250, 356, 13), dot);

// ---------------------------------------------------------------------------
function listener(o = {}) {
  const skin = o.skin || '#F4B892', skinS = o.skinShade || '#E79F78', hair = o.hair || '#2A1D1A', hairHi = o.hairHi || '#43302A';
  const top = o.top || '#FF5A36', topS = o.topShade || '#E8452A';
  let s = '';
  // back hair, over the shoulders
  s += path(S([[400, 128], [520, 150], [588, 250], [600, 380], [612, 480], [650, 590], [590, 640], [516, 600], [470, 500], [400, 470], [330, 500], [284, 600], [210, 640], [150, 590], [188, 480], [200, 380], [212, 250], [280, 150]], 1), hair);
  s += torso(top, topS);
  s += neck(skinS) + collar(topS);
  s += head(skin);
  s += path(ellipse(334, 368, 26, 15), '#FF8C7A', ' opacity="0.45"') + path(ellipse(466, 368, 26, 15), '#FF8C7A', ' opacity="0.45"');
  s += stroke('M318 318 Q340 338 364 318', '#3A2420', 7) + stroke('M436 318 Q460 338 482 318', '#3A2420', 7);
  s += stroke('M314 290 Q336 278 362 286', '#3A2420', 6) + stroke('M438 286 Q464 278 486 290', '#3A2420', 6);
  s += stroke('M402 330 Q394 362 404 372', skinS, 6);
  s += path('M372 398 Q400 424 430 398 Q400 410 372 398 Z', '#C2473B') + stroke('M370 396 Q400 422 432 396', '#3A2420', 6);
  // front hair: side part sweeping across the forehead, strands over the shoulders
  s += path(S([[278, 300], [270, 226], [310, 166], [380, 140], [452, 146], [508, 180], [530, 240], [528, 310], [512, 248], [478, 214], [424, 204], [372, 224], [330, 252], [300, 300], [292, 380]], 0.9), hair);
  s += path(S([[520, 400], [560, 430], [590, 520], [600, 600], [570, 620], [548, 540], [520, 460]], 0.9), hair);
  s += path(S([[280, 400], [240, 430], [210, 520], [200, 600], [230, 620], [252, 540], [280, 460]], 0.9), hair);
  s += stroke('M352 168 Q420 150 486 186', hairHi, 8, ' opacity="0.9"');
  s += headphones(o.phones || '#1F1A19', o.cup || o.phones || '#1F1A19', o.cushion || '#FFD9CC', o.dot || '#FF5A36');
  if (o.laptop) {
    // laptop lid from behind, foreground right
    s += path(S([[430, 860], [452, 640], [470, 624], [780, 650], [790, 668], [780, 860]], 0.4), '#E9E2DF');
    s += path(S([[452, 860], [470, 664], [486, 652], [764, 676], [760, 860]], 0.4), '#F6F1EF');
    s += path(circle(616, 742, 22), '#FF5A36');
    s += path(S([[396, 860], [420, 830], [800, 830], [820, 860]], 0.3), '#D6CDCA');
  }
  return s;
}

// ---------------------------------------------------------------------------
function narrator(o = {}) {
  const skin = o.skin || '#A8694A', skinS = o.skinShade || '#8E553A', hair = o.hair || '#1E1614';
  const shirt = o.shirt || '#FFB59E', shirtS = o.shirtShade || '#F29D84', tee = o.tee || '#1F1A19';
  const mic = o.mic || '#FF5A36', micS = o.micShade || '#D94428';
  let s = '';
  s += torso(shirt, shirtS);
  s += path(S([[316, 860], [326, 640], [356, 520], [400, 560], [444, 520], [474, 640], [484, 860]], 0.9), tee);
  s += neck(skinS);
  s += path(ellipse(286, 338, 22, 36), skinS) + path(ellipse(514, 338, 22, 36), skinS);
  s += head(skin);
  const bumps = [[300, 254, 42], [322, 202, 46], [366, 166, 48], [420, 158, 50], [470, 178, 46], [506, 222, 42], [514, 266, 30], [292, 296, 26], [400, 198, 58], [350, 214, 40], [452, 210, 40]];
  s += bumps.map(([x, y, r]) => path(circle(x, y, r), hair)).join('');
  s += path(ellipse(350, 318, 11, 14), '#1E1614') + path(ellipse(450, 318, 11, 14), '#1E1614');
  s += path(circle(354, 313, 4), '#FFFFFF') + path(circle(454, 313, 4), '#FFFFFF');
  s += stroke('M324 284 Q348 272 372 282', '#1E1614', 8) + stroke('M428 282 Q452 272 476 284', '#1E1614', 8);
  s += stroke('M404 330 Q396 362 408 370', skinS, 6);
  s += path('M366 394 Q400 382 434 394 Q430 434 400 438 Q370 434 366 394 Z', '#3A1712');
  s += path('M378 422 Q400 412 422 422 Q412 434 400 435 Q388 434 378 422 Z', '#E86A6A');
  s += path('M372 396 Q400 390 428 396 L426 404 Q400 399 374 404 Z', '#FFFFFF');
  s += path(ellipse(326, 372, 22, 12), '#E07A62', ' opacity="0.35"') + path(ellipse(474, 372, 22, 12), '#E07A62', ' opacity="0.35"');
  s += headphones(o.phones || '#1F1A19', o.cup || '#1F1A19', o.cushion || '#3A3230', o.dot || mic, 8);
  // studio mic on a stand, in front of the chin
  s += stroke('M556 860 L556 650', '#3B3432', 20);
  s += path(S([[512, 640], [600, 640], [604, 668], [508, 668]], 0.3), '#3B3432');
  s += path(S([[500, 470], [556, 448], [612, 470], [622, 560], [604, 636], [556, 652], [508, 636], [490, 560]], 0.95), mic);
  s += path(S([[512, 488], [556, 470], [600, 488], [606, 560], [592, 620], [556, 632], [520, 620], [506, 560]], 0.95), micS);
  for (let i = 0; i < 5; i++) s += stroke(`M${520 + (i === 0 || i === 4 ? 6 : 0)} ${498 + i * 28} L${592 - (i === 0 || i === 4 ? 6 : 0)} ${498 + i * 28}`, mic, 5);
  s += path(S([[540, 470], [556, 462], [572, 470], [566, 486], [546, 486]], 0.8), '#FFFFFF', ' opacity="0.35"');
  return s;
}

const FLAT = {
  'flat-listener-headphones': { label: 'Listening, eyes closed', build: () => listener({ phones: '#FF5A36', cushion: '#FFE6DD', dot: '#FFFFFF', top: '#FFB59E', topShade: '#F29D84', skin: '#8D5B3E', skinShade: '#784A31', hair: '#151010', hairHi: '#2B201C' }) },
  'flat-listener-laptop': { label: 'Listening at a laptop', build: () => listener({ laptop: true }) },
  'flat-narrator-mic': { label: 'Talking into a mic', build: () => narrator() },
};

module.exports = { FLAT, listener, narrator };
