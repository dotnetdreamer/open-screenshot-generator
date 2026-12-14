// An oil painting made from a picture, in the browser (loaded into a page by paint.js).
// It follows Hertzmann's painterly rendering with curved strokes of several sizes ("Painterly
// rendering with curved brush strokes of multiple sizes", SIGGRAPH 1998): each pass blurs the
// source to its brush size, and where the canvas still differs from that, lays a stroke that
// starts at the worst spot and bends along the colour's edges, across the gradient. Big brushes
// block in, small ones go only where detail is missing. Each stroke is a fill plus bristle
// streaks, and leaves a ridge in a height map that is lit at the end, so the paint stands up.
//
//   window.paintPicture(src, opts) -> data URL of a PNG
//   src   a data URL or a canvas
//   opts  w, h            output size (the source is drawn to cover it)
//         radii           brush radii in px, largest first ([28, 14, 7, 3.5] unless given)
//         threshold       how far the canvas may stay from the source before a stroke goes in (34)
//         minLen, maxLen  stroke length in brush steps (3 and 14)
//         curve           how much a stroke follows its last direction, 0 to 1 (0.65)
//         jitter          [hue degrees, saturation, value] scatter per stroke ([5, 0.06, 0.07])
//         impasto         ridge height (1); 0 leaves the paint flat
//         weave           canvas weave under thin paint (0.35)
//         ground          a colour to start on, or 'blur' for the source blurred (the default)
//         flow            stroke direction in degrees where the picture has no edges to follow (0, level)
//         seed            for the random choices, so a painting comes out the same each time
(function () {
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

  function rng(seed) {
    let s = seed >>> 0 || 1;
    return () => {
      s ^= s << 13; s >>>= 0;
      s ^= s >>> 17;
      s ^= s << 5; s >>>= 0;
      return s / 4294967296;
    };
  }

  function rgbToHsv(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
    let h = 0;
    if (d) {
      if (mx === r) h = ((g - b) / d) % 6;
      else if (mx === g) h = (b - r) / d + 2;
      else h = (r - g) / d + 4;
      h *= 60;
      if (h < 0) h += 360;
    }
    return [h, mx ? d / mx : 0, mx];
  }
  function hsvToRgb(h, s, v) {
    const c = v * s, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = v - c;
    let r, g, b;
    if (h < 60) [r, g, b] = [c, x, 0];
    else if (h < 120) [r, g, b] = [x, c, 0];
    else if (h < 180) [r, g, b] = [0, c, x];
    else if (h < 240) [r, g, b] = [0, x, c];
    else if (h < 300) [r, g, b] = [x, 0, c];
    else [r, g, b] = [c, 0, x];
    return [Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((b + m) * 255)];
  }
  const css = ([r, g, b], a = 1) => `rgba(${r},${g},${b},${a})`;

  function loadImage(url) {
    return new Promise((resolve, reject) => {
      const im = new Image();
      im.onload = () => resolve(im);
      im.onerror = reject;
      im.src = url;
    });
  }

  function canvas(w, h) {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    return c;
  }

  // a smooth path through the points: quadratic curves through their midpoints
  function trace(ctx, pts) {
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    if (pts.length === 2) { ctx.lineTo(pts[1][0], pts[1][1]); return; }
    for (let i = 1; i < pts.length - 1; i++) {
      const mx = (pts[i][0] + pts[i + 1][0]) / 2, my = (pts[i][1] + pts[i + 1][1]) / 2;
      ctx.quadraticCurveTo(pts[i][0], pts[i][1], mx, my);
    }
    const last = pts[pts.length - 1];
    ctx.lineTo(last[0], last[1]);
  }
  function offsetPath(pts, d) {
    return pts.map((p, i) => {
      const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
      let tx = b[0] - a[0], ty = b[1] - a[1];
      const l = Math.hypot(tx, ty) || 1;
      tx /= l; ty /= l;
      return [p[0] - ty * d, p[1] + tx * d];
    });
  }

  window.paintPicture = async function paintPicture(src, opts = {}) {
    const W = opts.w, H = opts.h;
    const radii = opts.radii || [28, 14, 7, 3.5];
    const T = opts.threshold ?? 34;
    const minLen = opts.minLen ?? 3, maxLen = opts.maxLen ?? 14;
    const fc = opts.curve ?? 0.65;
    const [jh, js, jv] = opts.jitter || [5, 0.06, 0.07];
    const impasto = opts.impasto ?? 0.8;
    const weave = opts.weave ?? 0.35;
    const R = rng(opts.seed || 7);

    // the source, drawn to cover W x H
    const srcC = canvas(W, H);
    const sx = srcC.getContext('2d');
    const img = typeof src === 'string' ? await loadImage(src) : src;
    const iw = img.width, ih = img.height, k = Math.max(W / iw, H / ih);
    sx.drawImage(img, (W - iw * k) / 2, (H - ih * k) / 2, iw * k, ih * k);

    // A direction field: the way edges run, from the structure tensor of the source smoothed
    // over a few brush widths, so strokes follow forms; where there are no edges, opts.flow.
    const FS = 4, fw = Math.ceil(W / FS), fh = Math.ceil(H / FS);
    const small = canvas(fw, fh), smx = small.getContext('2d');
    smx.filter = `blur(${Math.max(1, radii[radii.length - 1] / FS)}px)`;
    smx.drawImage(srcC, 0, 0, fw, fh);
    const sd = smx.getImageData(0, 0, fw, fh).data;
    const sl = new Float32Array(fw * fh);
    for (let i = 0; i < sl.length; i++) sl[i] = 0.299 * sd[i * 4] + 0.587 * sd[i * 4 + 1] + 0.114 * sd[i * 4 + 2];
    let jxx = new Float32Array(fw * fh), jyy = new Float32Array(fw * fh), jxy = new Float32Array(fw * fh);
    for (let y = 1; y < fh - 1; y++) for (let x = 1; x < fw - 1; x++) {
      const i = y * fw + x;
      const gx = sl[i - fw + 1] + 2 * sl[i + 1] + sl[i + fw + 1] - sl[i - fw - 1] - 2 * sl[i - 1] - sl[i + fw - 1];
      const gy = sl[i + fw - 1] + 2 * sl[i + fw] + sl[i + fw + 1] - sl[i - fw - 1] - 2 * sl[i - fw] - sl[i - fw + 1];
      jxx[i] = gx * gx; jyy[i] = gy * gy; jxy[i] = gx * gy;
    }
    const boxBlur = (a, rad) => {
      const t = new Float32Array(a.length), o = new Float32Array(a.length);
      for (let y = 0; y < fh; y++) { let acc = 0; for (let x = -rad; x < fw + rad; x++) { const xi = clamp(x, 0, fw - 1); acc += a[y * fw + xi]; if (x - 2 * rad - 1 >= -rad) acc -= a[y * fw + clamp(x - 2 * rad - 1, 0, fw - 1)]; if (x - rad >= 0 && x - rad < fw) t[y * fw + x - rad] = acc / (2 * rad + 1); } }
      for (let x = 0; x < fw; x++) { let acc = 0; for (let y = -rad; y < fh + rad; y++) { const yi = clamp(y, 0, fh - 1); acc += t[yi * fw + x]; if (y - 2 * rad - 1 >= -rad) acc -= t[clamp(y - 2 * rad - 1, 0, fh - 1) * fw + x]; if (y - rad >= 0 && y - rad < fh) o[(y - rad) * fw + x] = acc / (2 * rad + 1); } }
      return o;
    };
    const tr = Math.max(2, Math.round(radii[0] / FS));
    for (let pass = 0; pass < 2; pass++) { jxx = boxBlur(jxx, tr); jyy = boxBlur(jyy, tr); jxy = boxBlur(jxy, tr); }
    let mmax = 1;
    for (let i = 0; i < jxx.length; i++) mmax = Math.max(mmax, jxx[i] + jyy[i]);
    const flow0 = ((opts.flow ?? 0) * Math.PI) / 180;
    const dirAt = (x, y) => {
      const X = clamp(Math.round(x / FS), 0, fw - 1), Y = clamp(Math.round(y / FS), 0, fh - 1), i = Y * fw + X;
      const a = jxx[i], b = jyy[i], c = jxy[i];
      const edge = 0.5 * Math.atan2(2 * c, a - b) + Math.PI / 2;
      // how much there is to follow here, 0 (flat) to 1
      const strength = clamp(Math.sqrt((a + b) / mmax) * 4, 0, 1);
      const wob = 0.25 * Math.sin(x * 0.011 + y * 0.004) + 0.15 * Math.sin(y * 0.017 - x * 0.006);
      const ex = Math.cos(edge), ey = Math.sin(edge), fx = Math.cos(flow0 + wob), fy = Math.sin(flow0 + wob);
      // blend as axes: flip the flow to agree with the edge before mixing
      const sgn = ex * fx + ey * fy < 0 ? -1 : 1;
      const dx = strength * ex + (1 - strength) * sgn * fx, dy = strength * ey + (1 - strength) * sgn * fy;
      const l = Math.hypot(dx, dy) || 1;
      return [dx / l, dy / l];
    };

    const paintC = canvas(W, H), ctx = paintC.getContext('2d');
    const heightC = canvas(W, H), hctx = heightC.getContext('2d');
    if (opts.ground && opts.ground !== 'blur') {
      ctx.fillStyle = opts.ground;
      ctx.fillRect(0, 0, W, H);
    } else {
      ctx.filter = `blur(${radii[0] * 2}px)`;
      ctx.drawImage(srcC, 0, 0);
      ctx.filter = 'none';
    }
    hctx.fillStyle = 'rgb(96,96,96)';
    hctx.fillRect(0, 0, W, H);
    ctx.lineCap = hctx.lineCap = 'round';
    ctx.lineJoin = hctx.lineJoin = 'round';

    for (const r of radii) {
      // the reference: the source blurred to this brush's size
      const refC = canvas(W, H), rx = refC.getContext('2d');
      rx.filter = `blur(${Math.max(0.5, r * 0.5)}px)`;
      rx.drawImage(srcC, 0, 0);
      rx.filter = 'none';
      const ref = rx.getImageData(0, 0, W, H).data;
      const cur = ctx.getImageData(0, 0, W, H).data;
      const lum = new Float32Array(W * H);
      for (let i = 0, j = 0; i < lum.length; i++, j += 4) lum[i] = 0.299 * ref[j] + 0.587 * ref[j + 1] + 0.114 * ref[j + 2];
      const err = new Float32Array(W * H);
      for (let i = 0, j = 0; i < err.length; i++, j += 4) {
        const dr = ref[j] - cur[j], dg = ref[j + 1] - cur[j + 1], db = ref[j + 2] - cur[j + 2];
        err[i] = Math.sqrt(dr * dr + dg * dg + db * db);
      }
      const refAt = (x, y) => { const j = (clamp(Math.round(y), 0, H - 1) * W + clamp(Math.round(x), 0, W - 1)) * 4; return [ref[j], ref[j + 1], ref[j + 2]]; };
      const curAt = (x, y) => { const j = (clamp(Math.round(y), 0, H - 1) * W + clamp(Math.round(x), 0, W - 1)) * 4; return [cur[j], cur[j + 1], cur[j + 2]]; };
      const grad = (x, y) => {
        const X = clamp(Math.round(x), 1, W - 2), Y = clamp(Math.round(y), 1, H - 2), i = Y * W + X;
        const gx = lum[i - W + 1] + 2 * lum[i + 1] + lum[i + W + 1] - lum[i - W - 1] - 2 * lum[i - 1] - lum[i + W - 1];
        const gy = lum[i + W - 1] + 2 * lum[i + W] + lum[i + W + 1] - lum[i - W - 1] - 2 * lum[i - W] - lum[i - W + 1];
        return [gx, gy];
      };
      const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

      const strokes = [];
      const grid = Math.max(2, Math.round(r));
      for (let gy = 0; gy < H; gy += grid) {
        for (let gx = 0; gx < W; gx += grid) {
          let sum = 0, best = -1, bx = gx, by = gy;
          const x1 = Math.min(W, gx + grid), y1 = Math.min(H, gy + grid);
          for (let y = gy; y < y1; y++) for (let x = gx; x < x1; x++) {
            const e = err[y * W + x];
            sum += e;
            if (e > best) { best = e; bx = x; by = y; }
          }
          // the first pass covers everything; later ones only what still differs
          if (r !== radii[0] && sum / ((x1 - gx) * (y1 - gy)) < T) continue;
          // the stroke: from the worst spot, along the edge
          const color = refAt(bx, by);
          const pts = [[bx + (R() - 0.5) * r * 0.5, by + (R() - 0.5) * r * 0.5]];
          let x = pts[0][0], y = pts[0][1], ldx = 0, ldy = 0;
          for (let i = 1; i <= maxLen; i++) {
            const rc = refAt(x, y);
            if (i > minLen && dist(rc, curAt(x, y)) < dist(rc, color)) break;
            if (i > minLen && dist(rc, color) > 60) break;
            let [dx, dy] = dirAt(x, y);
            if (ldx * dx + ldy * dy < 0) { dx = -dx; dy = -dy; }
            dx = fc * dx + (1 - fc) * ldx; dy = fc * dy + (1 - fc) * ldy;
            const l = Math.hypot(dx, dy) || 1;
            dx /= l; dy /= l;
            x += r * dx; y += r * dy;
            if (x < -r || y < -r || x > W + r || y > H + r) break;
            ldx = dx; ldy = dy;
            pts.push([x, y]);
          }
          if (pts.length === 1) { const a = R() * Math.PI; pts.push([pts[0][0] + Math.cos(a) * r * 0.6, pts[0][1] + Math.sin(a) * r * 0.6]); }
          strokes.push({ pts, color });
        }
      }
      // lay the strokes in a random order
      for (let i = strokes.length - 1; i > 0; i--) { const j = Math.floor(R() * (i + 1)); [strokes[i], strokes[j]] = [strokes[j], strokes[i]]; }
      const nb = Math.max(3, Math.round(r / 1.5));
      for (const s of strokes) {
        const [h0, s0, v0] = rgbToHsv(...s.color);
        const base = hsvToRgb((h0 + (R() - 0.5) * 2 * jh + 360) % 360, clamp(s0 + (R() - 0.5) * 2 * js, 0, 1), clamp(v0 + (R() - 0.5) * 2 * jv, 0, 1));
        const w = r * (1.7 + R() * 0.5);
        ctx.globalAlpha = 0.95;
        ctx.strokeStyle = css(base);
        ctx.lineWidth = w;
        trace(ctx, s.pts);
        ctx.stroke();
        // bristle streaks: thin lighter and darker lines along the stroke
        const hb = 112 + Math.floor(R() * 16);
        hctx.globalAlpha = 1;
        hctx.strokeStyle = `rgb(${hb},${hb},${hb})`;
        hctx.lineWidth = w;
        trace(hctx, s.pts);
        hctx.stroke();
        for (let b = 0; b < nb; b++) {
          const off = ((b + 0.5) / nb - 0.5) * w * 0.86;
          const p = offsetPath(s.pts, off + (R() - 0.5) * (w / nb) * 0.6);
          const dv = (R() - 0.5) * 0.12;
          ctx.globalAlpha = 0.35 + R() * 0.3;
          ctx.strokeStyle = css(hsvToRgb(h0, clamp(s0 + dv * 0.3, 0, 1), clamp(v0 + dv, 0, 1)));
          ctx.lineWidth = Math.max(0.8, (w / nb) * (0.5 + R() * 0.5));
          trace(ctx, p);
          ctx.stroke();
          const hv = clamp(hb + (R() - 0.5) * 44, 0, 255);
          hctx.globalAlpha = 0.8;
          hctx.strokeStyle = `rgb(${hv},${hv},${hv})`;
          hctx.lineWidth = Math.max(0.8, (w / nb) * 0.7);
          trace(hctx, p);
          hctx.stroke();
        }
      }
      ctx.globalAlpha = 1;
      hctx.globalAlpha = 1;
    }

    // light the paint's relief from the upper left, with a soft sheen on the ridges
    const out = ctx.getImageData(0, 0, W, H);
    if (impasto > 0 || weave > 0) {
      const hb = canvas(W, H), hbx = hb.getContext('2d');
      hbx.filter = 'blur(1.1px)';
      hbx.drawImage(heightC, 0, 0);
      const hd = hbx.getImageData(0, 0, W, H).data;
      const hgt = new Float32Array(W * H);
      for (let i = 0; i < hgt.length; i++) {
        const x = i % W, y = (i / W) | 0;
        const tw = weave * 3 * Math.sin((x * Math.PI * 2) / 4.2) * Math.sin((y * Math.PI * 2) / 4.2);
        hgt[i] = hd[i * 4] * impasto + tw;
      }
      const L = [-0.55, -0.7, 0.9], ll = Math.hypot(...L);
      const lx = L[0] / ll, ly = L[1] / ll, lz = L[2] / ll;
      const d = out.data, kz = 0.022;
      for (let y = 1; y < H - 1; y++) {
        for (let x = 1; x < W - 1; x++) {
          const i = y * W + x;
          const gx = (hgt[i + 1] - hgt[i - 1]) * kz, gy = (hgt[i + W] - hgt[i - W]) * kz;
          const nl = Math.hypot(gx, gy, 1);
          const nx = -gx / nl, ny = -gy / nl, nz = 1 / nl;
          const dif = (nx * lx + ny * ly + nz * lz) / lz;
          // reflection of the light about the normal, against a viewer straight ahead
          const rz = 2 * (nx * lx + ny * ly + nz * lz) * nz - lz;
          const spec = Math.pow(clamp(rz, 0, 1), 36) * 0.1;
          const shade = 1 + 0.4 * (dif - 1);
          const j = i * 4;
          d[j] = clamp(d[j] * shade + spec * 255, 0, 255);
          d[j + 1] = clamp(d[j + 1] * shade + spec * 255, 0, 255);
          d[j + 2] = clamp(d[j + 2] * shade + spec * 255, 0, 255);
        }
      }
    }
    ctx.putImageData(out, 0, 0);
    return paintC.toDataURL('image/png');
  };
})();
