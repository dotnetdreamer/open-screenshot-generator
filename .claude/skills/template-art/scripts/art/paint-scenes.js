// Flat pictures for painter.js to paint, drawn in the browser (loaded into a page by paint.js).
//   window.paintScene(name, w, h, seed) -> a canvas
//   cypress    a modern landscape: two cypresses and a round tree before a low pink sun, over
//              banded hills in ochre, terracotta and sage (Gildpop board 1)
//   wallpaper  a dense floral wallpaper: peonies, roses, small blossoms and leaves on dark green
//   lavender   rows of lavender running to a low sun, a lone tree and a farmhouse, under a pink and
//              apricot sky
(function () {
  function rng(seed) {
    let s = seed >>> 0 || 1;
    return () => {
      s ^= s << 13; s >>>= 0;
      s ^= s >>> 17;
      s ^= s << 5; s >>>= 0;
      return s / 4294967296;
    };
  }
  const lerp = (a, b, t) => a + (b - a) * t;

  // a wavy band: the area under a curve y(x) down to the next band
  function band(g, w, h, top, amp, freq, phase, color, rnd) {
    g.fillStyle = color;
    g.beginPath();
    g.moveTo(-10, h + 10);
    for (let x = -10; x <= w + 10; x += 8) {
      const y = top + amp * Math.sin(x * freq + phase) + amp * 0.35 * Math.sin(x * freq * 2.7 + phase * 1.3) + (rnd() - 0.5) * 1.5;
      g.lineTo(x, y);
    }
    g.lineTo(w + 10, h + 10);
    g.closePath();
    g.fill();
  }

  function cypress(w, h, seed) {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const g = c.getContext('2d');
    const rnd = rng(seed);
    // sky: warm cream, a little peach toward the horizon
    const sky = g.createLinearGradient(0, 0, 0, h * 0.62);
    sky.addColorStop(0, '#E9E1CF');
    sky.addColorStop(0.7, '#F1D9BE');
    sky.addColorStop(1, '#F3C9A8');
    g.fillStyle = sky;
    g.fillRect(0, 0, w, h);
    // a few long clouds in slate
    g.fillStyle = 'rgba(88,96,112,0.85)';
    for (const [cx, cy, cw, ch] of [[0.22, 0.12, 0.34, 0.035], [0.68, 0.2, 0.42, 0.03], [0.4, 0.27, 0.26, 0.022]]) {
      g.beginPath();
      g.ellipse(cx * w, cy * h, (cw * w) / 2, (ch * h) / 2, 0, 0, Math.PI * 2);
      g.fill();
    }
    // the sun, low and pink, half behind the far hill
    const sun = g.createRadialGradient(w * 0.33, h * 0.5, 0, w * 0.33, h * 0.5, w * 0.2);
    sun.addColorStop(0, '#F36B5B');
    sun.addColorStop(0.85, '#E9504C');
    sun.addColorStop(1, '#D9453F');
    g.fillStyle = sun;
    g.beginPath();
    g.arc(w * 0.33, h * 0.5, w * 0.19, 0, Math.PI * 2);
    g.fill();
    // banded hills, far to near
    const bands = [
      [0.52, '#6F7C86', 0.012], [0.56, '#C79A57', 0.01], [0.6, '#E3C79A', 0.008], [0.64, '#B8573E', 0.011],
      [0.68, '#E8D8BC', 0.009], [0.72, '#7C9474', 0.012], [0.77, '#2F4A45', 0.01], [0.81, '#D9B271', 0.012],
      [0.86, '#9E4A36', 0.01], [0.9, '#EADFCB', 0.008], [0.94, '#5E7A68', 0.01],
    ];
    for (const [t, col, a] of bands) band(g, w, h, t * h, a * h, 0.006 + rnd() * 0.004, rnd() * 6, col, rnd);
    // trees: two tall cypresses and a round umbrella tree, all near black-green
    const ink = '#1E2A26';
    g.fillStyle = ink;
    const cyp = (x, base, tall, wid) => {
      g.beginPath();
      g.moveTo(x, base - tall);
      g.bezierCurveTo(x + wid * 0.9, base - tall * 0.75, x + wid, base - tall * 0.2, x + wid * 0.25, base);
      g.lineTo(x - wid * 0.25, base);
      g.bezierCurveTo(x - wid, base - tall * 0.2, x - wid * 0.9, base - tall * 0.75, x, base - tall);
      g.fill();
    };
    cyp(w * 0.7, h * 0.79, h * 0.42, w * 0.07);
    cyp(w * 0.8, h * 0.8, h * 0.31, w * 0.055);
    // the round tree: a trunk and three overlapping crowns
    g.strokeStyle = ink;
    g.lineWidth = w * 0.022;
    g.lineCap = 'round';
    g.beginPath();
    g.moveTo(w * 0.5, h * 0.82);
    g.bezierCurveTo(w * 0.49, h * 0.7, w * 0.52, h * 0.62, w * 0.5, h * 0.52);
    g.stroke();
    g.lineWidth = w * 0.01;
    g.beginPath();
    g.moveTo(w * 0.505, h * 0.62);
    g.quadraticCurveTo(w * 0.56, h * 0.57, w * 0.6, h * 0.55);
    g.stroke();
    for (const [x, y, rx, ry] of [[0.46, 0.44, 0.15, 0.085], [0.58, 0.47, 0.11, 0.07], [0.52, 0.38, 0.1, 0.06]]) {
      g.beginPath();
      g.ellipse(x * w, y * h, rx * w, ry * h, 0, 0, Math.PI * 2);
      g.fill();
    }
    // a thin stripe of light along the water
    g.fillStyle = 'rgba(244,226,196,0.9)';
    g.fillRect(0, h * 0.745, w, h * 0.006);
    return c;
  }

  // ---------------------------------------------------------------- wallpaper flowers
  function petal(g, cx, cy, ang, len, wid, c0, c1) {
    g.save();
    g.translate(cx, cy);
    g.rotate(ang);
    const grd = g.createLinearGradient(0, 0, len, 0);
    grd.addColorStop(0, c1);
    grd.addColorStop(1, c0);
    g.fillStyle = grd;
    g.beginPath();
    g.moveTo(0, 0);
    g.bezierCurveTo(len * 0.25, -wid, len * 0.95, -wid * 1.05, len, 0);
    g.bezierCurveTo(len * 0.95, wid * 1.05, len * 0.25, wid, 0, 0);
    g.fill();
    g.restore();
  }
  function peony(g, x, y, r, pal, rnd) {
    const [light, mid, dark] = pal;
    for (let ring = 0; ring < 4; ring++) {
      const n = 9 - ring, rr = r * (1 - ring * 0.2);
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2 + ring * 0.4 + rnd() * 0.3;
        petal(g, x, y, a, rr, rr * (0.42 + rnd() * 0.12), ring % 2 ? mid : light, dark);
      }
    }
    g.fillStyle = dark;
    g.beginPath();
    g.arc(x, y, r * 0.18, 0, Math.PI * 2);
    g.fill();
  }
  function rose(g, x, y, r, pal, rnd) {
    const [light, mid, dark] = pal;
    g.fillStyle = mid;
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fill();
    g.lineCap = 'round';
    for (let k = 0; k < 7; k++) {
      const rr = r * (0.92 - k * 0.12);
      g.strokeStyle = k % 2 ? dark : light;
      g.lineWidth = r * 0.13;
      const a0 = rnd() * Math.PI * 2;
      g.beginPath();
      g.arc(x + (rnd() - 0.5) * r * 0.35, y + (rnd() - 0.5) * r * 0.35, rr, a0, a0 + Math.PI * (0.8 + rnd() * 0.6));
      g.stroke();
    }
  }
  function blossom(g, x, y, r, pal, rnd) {
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2 + rnd();
      g.fillStyle = pal[i % 2];
      g.beginPath();
      g.ellipse(x + Math.cos(a) * r * 0.55, y + Math.sin(a) * r * 0.55, r * 0.5, r * 0.36, a, 0, Math.PI * 2);
      g.fill();
    }
    g.fillStyle = '#E2B54E';
    g.beginPath();
    g.arc(x, y, r * 0.22, 0, Math.PI * 2);
    g.fill();
  }
  function leafShape(g, x, y, ang, len, wid, col, vein) {
    g.save();
    g.translate(x, y);
    g.rotate(ang);
    g.fillStyle = col;
    g.beginPath();
    g.moveTo(0, 0);
    g.bezierCurveTo(len * 0.3, -wid, len * 0.75, -wid * 0.8, len, 0);
    g.bezierCurveTo(len * 0.75, wid * 0.8, len * 0.3, wid, 0, 0);
    g.fill();
    g.strokeStyle = vein;
    g.lineWidth = Math.max(1.5, wid * 0.08);
    g.beginPath();
    g.moveTo(0, 0);
    g.quadraticCurveTo(len * 0.5, -wid * 0.08, len * 0.95, 0);
    g.stroke();
    g.restore();
  }

  function wallpaper(w, h, seed) {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const g = c.getContext('2d');
    const rnd = rng(seed);
    const bg = g.createLinearGradient(0, 0, w, h);
    bg.addColorStop(0, '#26352B');
    bg.addColorStop(1, '#1D2A22');
    g.fillStyle = bg;
    g.fillRect(0, 0, w, h);
    const leaves = ['#3F5A43', '#55704F', '#6E8862', '#2E4434', '#7D8F5E'];
    const flowers = [
      ['#E9D9C1', '#D9B99C', '#9A6E5A'], // cream
      ['#E09A86', '#C9746A', '#7E3F3C'], // dusty rose
      ['#E8865E', '#D4643F', '#8A3424'], // coral
      ['#C998A8', '#A87084', '#5E3546'], // mauve
      ['#EBC287', '#D69D57', '#8A5A2A'], // ochre
    ];
    const S = w / 1206;
    // a back layer of leaves everywhere
    for (let i = 0; i < 520; i++) {
      const x = rnd() * w, y = rnd() * h;
      leafShape(g, x, y, rnd() * Math.PI * 2, (60 + rnd() * 90) * S, (16 + rnd() * 18) * S, leaves[Math.floor(rnd() * leaves.length)], 'rgba(20,32,24,0.55)');
    }
    // flowers on a jittered grid, so they cover evenly
    const step = 300 * S;
    for (let gy = -step / 2; gy < h + step; gy += step * 0.82) {
      for (let gx = -step / 2; gx < w + step; gx += step) {
        const x = gx + (rnd() - 0.5) * step * 0.7 + ((gy / step) % 2 ? step / 2 : 0), y = gy + (rnd() - 0.5) * step * 0.6;
        const pal = flowers[Math.floor(rnd() * flowers.length)];
        const kind = rnd();
        for (let l = 0; l < 3; l++) leafShape(g, x, y, rnd() * Math.PI * 2, (90 + rnd() * 60) * S, (22 + rnd() * 12) * S, leaves[Math.floor(rnd() * 3)], 'rgba(20,32,24,0.5)');
        if (kind < 0.55) peony(g, x, y, (78 + rnd() * 40) * S, pal, rnd);
        else if (kind < 0.8) rose(g, x, y, (56 + rnd() * 24) * S, pal, rnd);
        else {
          for (let b = 0; b < 4; b++) blossom(g, x + (rnd() - 0.5) * 90 * S, y + (rnd() - 0.5) * 90 * S, (16 + rnd() * 10) * S, pal, rnd);
        }
      }
    }
    // small buds scattered over it all
    for (let i = 0; i < 160; i++) {
      const pal = flowers[Math.floor(rnd() * flowers.length)];
      g.fillStyle = pal[Math.floor(rnd() * 2)];
      g.beginPath();
      g.arc(rnd() * w, rnd() * h, (5 + rnd() * 9) * S, 0, Math.PI * 2);
      g.fill();
    }
    return c;
  }

  function lavender(w, h, seed) {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const g = c.getContext('2d');
    const rnd = rng(seed);
    const hz = h * 0.46;
    const sky = g.createLinearGradient(0, 0, 0, hz);
    sky.addColorStop(0, '#7C86B8');
    sky.addColorStop(0.45, '#E3A3B2');
    sky.addColorStop(0.8, '#F6C08F');
    sky.addColorStop(1, '#FBDDA4');
    g.fillStyle = sky;
    g.fillRect(0, 0, w, hz + 2);
    // the sun on the horizon, and a few glowing clouds
    const sun = g.createRadialGradient(w * 0.62, hz, 0, w * 0.62, hz, w * 0.22);
    sun.addColorStop(0, 'rgba(255,246,214,1)');
    sun.addColorStop(0.25, 'rgba(255,214,150,0.9)');
    sun.addColorStop(1, 'rgba(255,190,140,0)');
    g.fillStyle = sun;
    g.fillRect(0, 0, w, hz);
    for (const [x, y, rx, ry, col] of [[0.25, 0.14, 0.2, 0.025, '#F0B9C0'], [0.72, 0.22, 0.24, 0.02, '#F9CFA6'], [0.45, 0.3, 0.18, 0.016, '#FCE0B8']]) {
      g.fillStyle = col;
      g.beginPath();
      g.ellipse(x * w, y * h, rx * w, ry * h, 0, 0, Math.PI * 2);
      g.fill();
    }
    // far hills
    g.fillStyle = '#8D7FA8';
    g.beginPath();
    g.moveTo(0, hz);
    for (let x = 0; x <= w; x += 10) g.lineTo(x, hz - h * 0.03 - h * 0.018 * Math.sin(x * 0.006 + 1) - h * 0.01 * Math.sin(x * 0.019));
    g.lineTo(w, hz + 2);
    g.lineTo(0, hz + 2);
    g.fill();
    // the field: soil, then rows of lavender converging on a point on the horizon
    g.fillStyle = '#6B4E6E';
    g.fillRect(0, hz, w, h - hz);
    const vx = w * 0.58, rows = 15;
    for (let i = -rows; i <= rows; i++) {
      const xb = vx + i * w * 0.16;
      const grd = g.createLinearGradient(0, hz, 0, h);
      grd.addColorStop(0, '#9A86C9');
      grd.addColorStop(0.5, '#7D5DB8');
      grd.addColorStop(1, '#5B3E98');
      g.fillStyle = grd;
      g.beginPath();
      g.moveTo(vx + i * 4, hz);
      g.lineTo(xb - w * 0.045, h);
      g.lineTo(xb + w * 0.045, h);
      g.lineTo(vx + i * 4 + 2, hz);
      g.fill();
      // flower heads catching the low sun along the row's top
      g.fillStyle = 'rgba(214,186,240,0.55)';
      for (let k = 0; k < 40; k++) {
        const t = Math.pow(rnd(), 0.7), x = vx + i * 4 + (xb - vx - i * 4) * t + (rnd() - 0.5) * w * 0.07 * t, y = hz + (h - hz) * t;
        g.beginPath();
        g.ellipse(x, y, 3 + 10 * t, 2 + 6 * t, 0, 0, Math.PI * 2);
        g.fill();
      }
    }
    // a lone tree and a small farmhouse on the horizon
    g.fillStyle = '#3A2F4E';
    g.fillRect(w * 0.21, hz - h * 0.075, w * 0.012, h * 0.075);
    g.beginPath();
    g.ellipse(w * 0.215, hz - h * 0.1, w * 0.07, h * 0.045, 0, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#E9C9A4';
    g.fillRect(w * 0.78, hz - h * 0.03, w * 0.07, h * 0.03);
    g.fillStyle = '#B5655A';
    g.beginPath();
    g.moveTo(w * 0.775, hz - h * 0.03);
    g.lineTo(w * 0.815, hz - h * 0.052);
    g.lineTo(w * 0.855, hz - h * 0.03);
    g.fill();
    return c;
  }

  const SCENES = { cypress, wallpaper, lavender };
  window.paintScene = (name, w, h, seed = 3) => {
    const f = SCENES[name];
    if (!f) throw new Error('no paint scene ' + name);
    return f(w, h, seed);
  };
})();
