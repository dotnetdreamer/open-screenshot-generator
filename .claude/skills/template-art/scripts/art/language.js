// Run with Node to draw the cutouts. Pass --out <dir> to preview them together.
const fs = require('fs');
const path = require('path');
const { ROOT, fromRoot } = require('../paths');
const sharp = fromRoot('sharp');

const body = `M175 1268 C184 1182 213 1148 316 1148
  C407 1148 550 1175 592 1219 C641 1267 588 1336 582 1473
  C578 1553 590 1591 629 1572 C679 1547 765 1409 818 1323
  C865 1246 897 1238 989 1261 C1079 1283 1212 1336 1248 1389
  C1291 1446 1266 1505 1211 1620 C1116 1832 1012 2006 892 2198
  C856 2262 884 2424 825 2498 C790 2542 735 2550 611 2538
  C436 2521 399 2516 360 2399 C327 2296 300 2148 263 2020
  C181 1737 146 1501 175 1268 Z`;

const mascot = `<svg xmlns="http://www.w3.org/2000/svg" width="1160" height="1770" viewBox="136 1118 1160 1770">
  <clipPath id="body"><path d="${body}"/></clipPath>
  <g stroke="#36a86a" stroke-linejoin="round" stroke-width="25" fill="#cbee9e">
    <path d="M466 2437 L365 2680 C280 2695 224 2730 224 2772
      C221 2814 251 2829 336 2829 H451 C520 2829 551 2761 496 2711 L565 2491 Z"/>
    <path d="M680 2485 L772 2725 C730 2819 802 2829 867 2829
      H1008 C1084 2829 1095 2775 1045 2735 Q997 2694 908 2679 L792 2454 Z"/>
    <path fill="#49c27f" stroke="none" d="M437 2500 L427 2528 Q471 2560 523 2567 L543 2510 Z
      M710 2522 L731 2583 Q785 2579 828 2550 L799 2490 Z"/>
    <path d="${body}" fill="#49c27f"/>
  </g>
  <g clip-path="url(#body)">
    <path fill="#74ca83" d="M92 1743 C287 1615 909 1352 1136 1250 L1088 1090 H92 Z"/>
    <path fill="#86d995" d="M218 1289 C221 1252 232 1237 255 1241 C278 1244 265 1268 259 1318
      Q247 1403 250 1469 C251 1520 220 1522 216 1481 Q206 1393 218 1289 Z"/>
  </g>
  <path d="${body}" fill="none" stroke="#36a86a" stroke-width="25"/>
  <g fill="#1e5c35">
    <path d="M285 1861 C244 1694 393 1579 498 1662 C559 1707 577 1803 565 1888
      Q488 1871 408 1883 C403 1830 437 1825 461 1804 C414 1790 403 1799 416 1751
      Q428 1704 455 1653 C364 1626 279 1728 285 1861 Z"/>
    <path d="M628 1843 C588 1640 855 1472 918 1715 Q939 1782 928 1852
      Q840 1833 757 1851 C754 1805 778 1798 816 1771 C760 1758 755 1774 779 1700
      Q794 1654 819 1612 C731 1597 623 1700 628 1843 Z"/>
    <path d="M536 1951 C588 1973 680 1927 718 1907 C733 1902 745 1919 723 1933
      C665 1969 586 1993 531 1975 C518 1968 522 1954 536 1951 Z"/>
  </g>
  <g fill="#fff">
    <path d="M304 1903 C256 1743 370 1640 441 1659 C412 1719 389 1785 410 1795
      Q420 1802 441 1808 C407 1829 401 1831 397 1877 Q345 1884 304 1903 Z"/>
    <path d="M646 1878 C610 1750 710 1612 804 1620 C737 1747 748 1765 794 1775
      C758 1800 750 1795 747 1845 Q700 1853 646 1878 Z"/>
  </g>
  <g fill="#36a86a">
    <ellipse cx="275" cy="1965" rx="91" ry="47" transform="rotate(-4 275 1965)"/>
    <ellipse cx="922" cy="1916" rx="91" ry="47" transform="rotate(-5 922 1916)"/>
  </g>
  <g fill="#cbee9e" stroke="#36a86a" stroke-width="25" stroke-linejoin="round">
    <path d="M405 2204 C427 2147 506 2117 631 2179 C690 2208 809 2169 874 2198
      C996 2257 936 2447 672 2323 L409 2222 Z"/>
    <path d="M409 2191 C402 2246 469 2253 596 2195 C731 2133 808 2133 852 2175
      C874 2197 874 2216 842 2230 C724 2267 596 2356 460 2367
      C303 2382 250 2258 306 2189 Q337 2148 409 2191 Z"/>
  </g>
</svg>`;

// Blend successive levels of defocus from the eyes down to the feet.
async function softenLegs() {
  const { data, info } = await sharp(Buffer.from(mascot)).raw().toBuffer({ resolveWithObject: true });
  let prev = data;
  for (const [start, end, sigma] of [[640, 800, 2.5], [800, 1090, 6], [1090, 1440, 10], [1440, 1770, 14]]) {
    const next = await sharp(Buffer.from(mascot)).blur(sigma).raw().toBuffer();
    for (let y = start; y < end; y++) {
      const t = (y - start) / (end - start);
      for (let i = y * info.width * 4; i < (y + 1) * info.width * 4; i += 4) {
        const a = (1 - t) * prev[i + 3];
        const b = t * next[i + 3];
        if (!a && !b) continue;
        for (let c = i; c < i + 3; c++) data[c] = Math.round((a * prev[c] + b * next[c]) / (a + b));
        data[i + 3] = Math.round(a + b);
      }
    }
    prev = next;
  }
  return sharp(data, { raw: info });
}

const cheer = `<svg xmlns="http://www.w3.org/2000/svg" width="1072" height="944" viewBox="24 26 268 236">
  <g stroke="#36a86a" stroke-linejoin="round" stroke-width="2.4" fill="#cbee9e">
    <path d="M83 183 L60 218 C48 210 42 214 39 218 Q36 222 41 225 L65 238
      Q72 228 68 221 L90 190 Z"/>
    <path d="M94 188 L70 222 C64 223 56 230 59 235 L78 246
      C84 250 94 243 83 230 L107 196 Z"/>
    <path d="M84 190 L76 205 L72 200 L81 187 Z M93 193 L84 205 L91 209 L102 198 Z" fill="#49c27f"/>
    <path d="M87 143 L62 140 C51 138 49 160 62 160 L81 160 Z"/>
    <path fill="#49c27f" d="M69 168 Q86 116 171 46 Q183 34 194 43
      C225 65 235 77 213 85 Q179 103 184 112 Q187 119 240 105 Q253 101 262 115
      C274 133 287 153 269 160 Q185 192 127 207 C101 214 89 220 70 197 Q59 188 69 168 Z"/>
    <path d="M129 218 C127 211 135 202 142 201 Q151 197 154 216 C157 227 131 229 129 218 Z"/>
  </g>
  <path fill="#74ca83" d="M126 89 L175 46 Q183 38 192 44 C213 58 234 76 215 82
    Q199 90 186 103 Z M224 111 L245 106 Q257 104 265 122 Z"/>
  <path fill="#86d995" d="M147 78 Q168 55 178 51 Q188 47 176 57 L151 78 Q142 86 147 78 Z"/>
  <g fill="#1e5c35">
    <path d="M101 127 C133 86 189 95 141 145 Q123 133 101 127 Z"/>
    <path d="M143 146 C177 112 231 124 184 172 Q165 156 143 146 Z"/>
    <path d="M115 153 C116 145 129 153 147 161 Q164 168 156 174 C143 185 108 173 115 153 Z"/>
  </g>
  <g fill="white">
    <path d="M106 126 Q130 97 155 105 Q142 108 134 121 L137 125 Q126 124 122 131 Z"/>
    <path d="M149 147 Q175 123 198 134 Q183 139 179 149 L184 152 Q171 150 167 156 Z"/>
  </g>
  <path fill="#cbee9e" d="M119 168 Q134 157 157 171 C151 182 128 177 119 168 Z"/>
  <g fill="#36a86a" transform="rotate(26 135 154)">
    <ellipse cx="93" cy="148" rx="13" ry="5.6"/><ellipse cx="180" cy="162" rx="13" ry="5.6"/>
  </g>
</svg>`;

const book = `<svg xmlns="http://www.w3.org/2000/svg" width="872" height="748" viewBox="96 120 436 374">
  <defs>
    <linearGradient id="cover" x2="0" y2="1">
      <stop stop-color="#6ce1fa"/><stop offset=".95" stop-color="#41acf5"/><stop offset="1" stop-color="#386dd2"/>
    </linearGradient>
    <linearGradient id="paper">
      <stop stop-color="#babbc7"/><stop offset=".15" stop-color="#eaeaf0"/>
      <stop offset=".91" stop-color="#eeecf4"/><stop offset="1" stop-color="#cfd2df"/>
    </linearGradient>
    <linearGradient id="edge" x2="0" y2="1">
      <stop offset=".72" stop-color="#aea5cb" stop-opacity="0"/><stop offset="1" stop-color="#aba0c7"/>
    </linearGradient>
    <linearGradient id="pages">
      <stop stop-color="#f5f4fb"/><stop offset=".30" stop-color="#f0edf8"/>
      <stop offset=".45" stop-color="#f5f0fb"/><stop offset=".49" stop-color="#e5deef"/>
      <stop offset=".50" stop-color="#c9bfd7"/><stop offset=".52" stop-color="#e5e0ed"/>
      <stop offset=".72" stop-color="#edeaf3"/><stop offset=".93" stop-color="#f0eef9"/>
      <stop offset="1" stop-color="#fcfbff"/>
    </linearGradient>
    <linearGradient id="violet" x2="0" y2="1">
      <stop offset=".36" stop-color="#eadcff" stop-opacity="0"/><stop offset=".84" stop-color="#eadcff" stop-opacity=".28"/>
      <stop offset="1" stop-color="#d1bcf4" stop-opacity=".53"/>
    </linearGradient>
    <path id="coverFace" d="M-31 45 Q-31 26 -13 26 H328 Q346 26 346 45 V263
      Q346 281 328 281 H179 C168 299 145 299 135 281 H-13 Q-31 281 -31 263 Z"/>
    <path id="block" d="M-17 42 L3 7 H309 L333 44 V238 Q333 257 316 257 H0 Q-17 257 -17 238 Z"/>
    <path id="leaves" d="M0 16 Q0 0 17 0 H115 Q148 0 156 30 Q164 0 197 0 H295
      Q312 0 312 16 V213 Q312 231 295 231 H199 Q165 231 156 256
      Q147 231 113 231 H17 Q0 231 0 213 Z"/>
    <filter id="soft"><feGaussianBlur stdDeviation="3"/></filter>
  </defs>
  <g transform="translate(130 187) rotate(-10.6)">
    <use href="#coverFace" transform="translate(-2 13)" fill="#396cc3"/>
    <use href="#coverFace" fill="url(#cover)"/>
    <circle cx="156" cy="259" r="20" fill="#2464b1"/>
    <use href="#block" transform="translate(-2 3)" filter="url(#soft)" fill="#2b68bf" opacity=".54"/>
    <use href="#block" fill="url(#paper)"/><use href="#block" fill="url(#edge)"/>
    <use href="#leaves" transform="translate(-1 1)" filter="url(#soft)" fill="#b9aacb" opacity=".54"/>
    <use href="#leaves" fill="url(#pages)"/><use href="#leaves" fill="url(#violet)"/>
  </g>
</svg>`;

const outIndex = process.argv.indexOf('--out');
async function save(picture, category, name) {
  const dir = outIndex >= 0 ? process.argv[outIndex + 1] : path.join(ROOT, 'public/elements/images', category);
  fs.mkdirSync(dir, { recursive: true });
  await picture.png({ compressionLevel: 9 }).toFile(path.join(dir, name + '.png'));
}

(async () => {
  await save(await softenLegs(), 'mascots', 'mascot-green-v');
  await save(sharp(Buffer.from(cheer)), 'mascots', 'mascot-green-v-cheer');
  await save(sharp(Buffer.from(book)).blur(1.7), 'objects', 'object-blue-book');
})();
