// node .claude/skills/template-art/scripts/art/flag-balls.js [--out dir]
const fs = require('node:fs');
const path = require('node:path');
const { ROOT, fromRoot } = require('../paths');
const sharp = fromRoot('sharp');

const out = process.argv.indexOf('--out');
const dir = out < 0 ? path.join(ROOT, 'public/elements/images/objects') : path.resolve(process.argv[out + 1]);

// The flag bends around a 320-unit sphere.
const bands = {
  white: ['fff', 'f7f7f7', 'd4d3d4', 'd0d0d0', 'd9d8d8', 'd0d0d0'],
  pearl: ['fff', 'f9f9f9', 'e3e3e3', 'd9d9d9', 'd8d8d8', 'cbcbcb'],
  green: ['43c378', '179356', '006233', '166d43', '6a9880', 'a4acaa'],
  blue: ['447dca', '245cb3', '0a3375', '1d437f', '7089b3', 'adb7c9'],
  black: ['444', '151515', '080808', '131313', '747474', 'aaa'],
  gold: ['ffe782', 'ffcb37', 'dda523', 'd9a83b', 'dabc7b', 'cabc98'],
  red: ['ff4d54', 'ed2432', 'bd1928', 'bf3544', 'c68286', 'c7aaac'],
  scarlet: ['ff5645', 'f32215', 'c5140e', 'be241b', 'c77770', 'c5a197'],
  crimson: ['ff556d', 'ed2f4d', 'ab223c', 'a0233b', 'af4250', 'c8999a'],
};
const bandStops = [0, 0.18, 0.48, 0.56, 0.8, 1];
const gradients = Object.entries(bands).map(([id, colors]) =>
  `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="0" x2="0" y1="0" y2="320">
    ${colors.map((c, i) => `<stop offset="${bandStops[i]}" stop-color="#${c}"/>`).join('')}
  </linearGradient>`
).join('');

const circle = (cx, cy, r, color) => `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${color}"/>`;
const field = (color) => `<rect width="320" height="320" fill="url(#${color})"/>`;
const stripe = (d, color) => `<path d="${d}" fill="url(#${color})"/>`;
const repeat = (n, fn) => Array.from({ length: n }, (_, i) => fn(i)).join('');

function portugal() {
  const arms = [[0, -23], [-18, -3], [0, -3], [18, -3], [0, 19]];
  const towers = [[-41, -43], [0, -43], [41, -43], [-41, -4], [41, -4], [-30, 31], [30, 31]];
  return `<g transform="translate(126 155) rotate(-22) scale(.96 1)">
    <g fill="none" stroke="#f1ca26" stroke-width="6">
      <circle r="85"/><ellipse rx="85" ry="29"/>
      <path d="M-78 -33Q0 -53 78 -33M-78 33Q0 21 78 33M-60 60Q0 47 60 60M-42 -74L57 62M-81 19L80 -27M0 -85V85"/>
    </g>
    <path d="M-51 -53H51V6a51 51 0 0 1-102 0Z" fill="#ca211d" stroke="#d3bb6a" stroke-width="2"/>
    <path d="M-31 -34H31V6a31 31 0 0 1-62 0Z" fill="#ddd"/>
    ${towers.map(([x, y]) => `<path transform="translate(${x} ${y})" fill="#d9ad26" d="M-7 7L-5 -3H-7V-7H-4V-5H-2V-7H2V-5H4V-7H7V-3H5L7 7H2V3H-2V7Z"/>`).join('')}
    ${arms.map(([x, y]) => `<g transform="translate(${x} ${y})">
      <path d="M-7 -8H7V2a7 7 0 0 1-14 0Z" fill="#234e7e"/>
      ${[[-3, -5], [3, -5], [0, -1], [-3, 3], [3, 3]].map(([u, v]) => circle(u, v, 1.2, '#fff')).join('')}
    </g>`).join('')}
  </g>`;
}

function spain() {
  return `<g transform="translate(88 156) rotate(12) scale(.89 .97)">
    ${[-51, 51].map((x) => `<g transform="translate(${x})">
      <path d="M-7 -36H7V57H-7Z" fill="#f2dfa5" stroke="#937031"/>
      <path d="M-10 -38H10V-30H-10ZM-11 50H11V61H-11Z" fill="#b48720"/>
      <path d="M-10 -39L-8 -47H8L10 -39Z" fill="#784c22"/>
      <path d="M-11 63H11" stroke="#5e8cb2" stroke-width="5"/>
      <path d="M-14 -12Q28 -16 5 -1T-4 14L10 22" fill="none" stroke="#a42c3a" stroke-width="5"/>
    </g>`).join('')}
    <g fill="#c61d36" stroke="#9c7d18" stroke-width="3">
      <path d="M-27 -45C-59 -72 48 -72 27 -45L23 -35H-23Z"/>
      ${[-15, 0, 15].map(x => `<ellipse cx="${x}" cy="-54" rx="14" ry="14" fill="none"/>`).join('')}
      <path d="M0 -67V-81M-5 -76H5M-26 -45H26M-27 -39H27"/>
    </g>
    <path d="M-36 -31H36V26Q36 58 0 58Q-36 58 -36 26Z" fill="#be2130" stroke="#ab8d48" stroke-width="2"/>
    <path d="M0 -30H35V10H0Z" fill="#eee7d9"/>
    <path d="M12 -22L16 -25L23 -22L20 -14L24 -11L27 -18L31 -20L29 -9L23 -4L28 1V7L24 0H19L15 6H10L15 -4L8 -6L6 -11L16 -10L13 -15L6 -17L4 -22L12 -18L17 -17Z" fill="#ca3683"/>
    <path d="M-27 4L-24 -15H-26V-22H-20V-17H-17V-24H-11V-17H-8V-22H-4V-15H-6L-4 4Z" fill="#d7a01a"/>
    <path d="M-34 10H0V55Q-32 55 -34 26Z" fill="#d6b146"/>
    ${repeat(4, i => `<path d="M${-30 + 8 * i} 11v${25 + 6 * i}" stroke="#ad332b" stroke-width="4"/>`)}
    <path d="M5 11H32V30Q29 47 6 50Z M5 11L28 39M32 11L5 49M18 11V46M5 27H30" fill="none" stroke="#d39a2e" stroke-width="2.8"/>
    <path d="M11 17H26V30Q22 38 11 39Z" fill="none" stroke="#d39a2e" stroke-width="2"/>
    ${circle(0, 9, 12, '#244c7a')}${[[-4, 6], [4, 6], [0, 13]].map(([x, y]) => circle(x, y, 2, '#facc20')).join('')}
  </g>`;
}

function korea() {
  const trigrams = [[-97, -79, 38, '000'], [99, -67, -33, '101'], [-111, 58, -28, '010'], [97, 77, 41, '111']];
  return `${circle(160, 157, 77, 'url(#blue)')}
    ${stripe('M96 114A77 77 0 0 1 224 200A38.5 38.5 0 0 0 160 157A38.5 38.5 0 0 1 96 114Z', 'crimson')}
    ${trigrams.map(([x, y, turn, gaps]) => `<g transform="translate(${160 + x} ${157 + y}) rotate(${turn})" stroke="url(#black)" stroke-width="9">
      ${repeat(3, i => `<path d="M${i * 13 - 13} -31${gaps[i] === '1' ? 'V-3m0 6V31' : 'V31'}"/>`)}
    </g>`).join('')}`;
}

function china() {
  return [[56, 96, 37, 5], [130, 48, 15, 22], [164, 77, 15, 4], [160, 129, 16, -16], [126, 158, 16, -32]]
    .map(([x, y, r, a]) => `<path transform="translate(${x} ${y}) rotate(${a}) scale(${r / 100})" d="M0 -100L22 -31L95 -31L36 12L59 81L0 38L-59 81L-36 12L-95 -31L-22 -31Z" fill="#ffda16"/>`).join('');
}

const flags = {
  france: field('white') + stripe('M0 0H82C68 50 102 240 141 320H0Z', 'blue')
    + stripe('M168 0C205 35 251 251 240 320H320V0Z', 'red'),
  italy: field('white') + stripe('M0 0H140C115 43 77 274 93 320H0Z', 'green')
    + stripe('M226 0C245 46 219 270 183 320H320V0Z', 'red'),
  germany: field('red') + stripe('M0 0H320V87Q110 95 0 129Z', 'black')
    + stripe('M0 241Q233 226 320 190V320H0Z', 'gold'),
  russia: field('blue') + stripe('M0 0H320V108Q160 90 0 108Z', 'white')
    + stripe('M0 210Q160 224 320 210V320H0Z', 'scarlet'),
  japan: field('pearl') + circle(160, 157, 97, 'url(#crimson)'),
  'south-korea': field('pearl') + korea(),
  portugal: field('scarlet') + stripe('M0 0H64L195 320H0Z', 'green') + portugal(),
  spain: field('red') + stripe('M0 57C57 47 273 91 320 127V274C239 277 87 243 0 212Z', 'gold') + spain(),
  china: field('scarlet') + china(),
};

const turns = { france: -13, italy: 6, germany: -6, portugal: -5, spain: 12 };

function sphere(flag, tilt = 0) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="1280" viewBox="0 0 320 320">
    <defs>
      ${gradients}
      <clipPath id="disc"><circle cx="160" cy="160" r="160"/></clipPath>
      <radialGradient id="rim">
        <stop offset=".73" stop-opacity="0"/>
        <stop offset=".93" stop-color="#2e1018" stop-opacity=".05"/>
        <stop offset=".99" stop-color="white" stop-opacity=".11"/>
        <stop offset="1" stop-color="white" stop-opacity=".37"/>
      </radialGradient>
      <linearGradient id="cap" x2="0" y2="1">
        <stop stop-color="white" stop-opacity=".19"/>
        <stop offset=".58" stop-color="white" stop-opacity=".07"/>
        <stop offset="1" stop-color="white" stop-opacity=".04"/>
      </linearGradient>
      <filter id="soft" x="-35%" y="-70%" width="170%" height="240%"><feGaussianBlur stdDeviation="2.5"/></filter>
    </defs>
    <g clip-path="url(#disc)">
      ${flag}
      ${circle(160, 160, 160, 'url(#rim)')}
      <g fill="white" filter="url(#soft)" transform="rotate(${tilt} 160 160)">
        <path opacity=".42" d="M52 72Q133 -46 254 46Q153 -21 52 72"/>
        <ellipse cx="149" cy="75" rx="105" ry="61" fill="url(#cap)" transform="rotate(-8 149 75)"/>
        <path opacity=".33" d="M34 157Q28 113 61 80L77 98Q56 123 61 163Z"/>
        <path opacity=".28" d="M260 86Q288 108 284 169L257 179Q261 118 243 102Z"/>
        <path opacity=".29" d="M266 81Q297 111 290 167L300 159Q310 111 270 74Z"/>
      </g>
    </g>
  </svg>`;
}

async function generate() {
  fs.mkdirSync(dir, { recursive: true });
  for (const [country, art] of Object.entries(flags)) {
    await sharp(Buffer.from(sphere(art, turns[country]))).resize(640).png({ compressionLevel: 9 })
      .toFile(path.join(dir, `object-flag-${country}.png`));
  }
}

generate().catch((error) => { console.error(error); process.exitCode = 1; });
