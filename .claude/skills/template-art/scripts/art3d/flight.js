// Flight props for the Jetpeek template, modelled in code with three.js:
//   airliner    a twin-engine airliner in a made-up livery: white with a navy tail and a sky blue
//               line (turn=, pitch=, bank= in degrees; tail= and line= colours; finsweep= the
//               fin's leading edge in degrees, finh= its height and fintip= its tip's chord, in
//               the fuselage's tenths, for a fin swept further back like Roamo's; tailup= how far
//               the tail cone rises to the top line, 1 as drawn and 0 straight back along the
//               middle, with stabh= the tailplane's root height, finy= the fin's foot, finx= where
//               its leading edge meets that foot and finchord= its chord there)
//   earthnight  the night side of the Earth seen from orbit: the horizon's arc, made-up continents
//               with city lights and wisps of cloud, and the blue glow of the air over the edge
//               (roll= tilts the horizon, alt= height above the ground, down= how far the camera
//               looks down, seed= another planet's coasts, land= the sea level, lower for more
//               land, dawn= a brighter glow on the right). render3d.js's fadel= and fader= melt
//               the ground's ends, for a horizon that runs on behind a phone.
// The airliner's nose points along +x, up is +y and its right wing is +z, so with no turn the
// camera (on +z) sees its right side. Lengths are in tenths of the fuselage (L = 10).
import * as THREE from 'three';

const deg = THREE.MathUtils.degToRad;
const col = (hex) => new THREE.Color(hex);
const hexOf = (v, fallback) => (v ? (v.startsWith('#') ? v : '#' + v) : fallback);

function canvasTexture(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 16;
  return t;
}

// ---------------------------------------------------------------- fuselage
const L = 10, R = 0.5;
const NOSE = 1.75, TAIL = 3.4;
// How far the tail cone rises toward the top line (1 as first drawn, 0 straight back along the
// middle). airliner() sets it from its scene's tailup before it builds anything.
let tailUp = 1;

/** The fuselage at station x (0 at the tail's tip, L at the nose): its radius and how high its middle sits. */
function station(x) {
  let r = R, yc = 0;
  if (x > L - NOSE) {
    const t = Math.max(0, (L - x) / NOSE); // 0 at the tip, 1 where the tube starts
    const p = 2.25;
    r = R * Math.pow(1 - Math.pow(1 - t, p), 1 / p);
    yc = -0.24 * R * Math.pow(1 - t, 1.7);
  } else if (x < TAIL) {
    const s = Math.max(0, x / TAIL); // 0 at the tail's tip
    r = R * (0.07 + 0.93 * (1 - Math.pow(1 - s, 1.75)));
    // the top runs on nearly level while the belly sweeps up to it
    const top = R - 0.2 * R * Math.pow(1 - s, 2.3);
    yc = (top - r) * tailUp;
  }
  return { r, yc };
}
const RY = 1.03; // a little taller than wide

function fuselageGeometry() {
  const NS = 260, NT = 144;
  const pos = [], nor = [], uv = [], idx = [];
  const h = 1e-3;
  for (let i = 0; i <= NS; i++) {
    const x = L * (0.5 - 0.5 * Math.cos((Math.PI * i) / NS));
    const { r, yc } = station(x);
    const a = station(Math.max(0, x - h)), b = station(Math.min(L, x + h));
    const span = Math.min(L, x + h) - Math.max(0, x - h);
    const dr = (b.r - a.r) / span, dyc = (b.yc - a.yc) / span;
    for (let j = 0; j <= NT; j++) {
      // theta 0 is the belly, a quarter turn is the right side (+z), half a turn the top
      const th = (j / NT) * Math.PI * 2;
      const c = Math.cos(th), s = Math.sin(th);
      pos.push(x, yc - r * RY * c, r * s);
      // normal = d/dx x d/dtheta, pointing out
      const px = new THREE.Vector3(1, dyc - dr * RY * c, dr * s);
      const pt = new THREE.Vector3(0, r * RY * s, r * c);
      let n = new THREE.Vector3().crossVectors(px, pt);
      if (n.lengthSq() < 1e-10) n.set(1, 0, 0);
      n.normalize();
      nor.push(n.x, n.y, n.z);
      uv.push(x / L, j / NT);
    }
  }
  for (let i = 0; i < NS; i++) {
    for (let j = 0; j < NT; j++) {
      const a = i * (NT + 1) + j, b = a + NT + 1;
      idx.push(a, b, a + 1, b, b + 1, a + 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

// The livery, drawn in the fuselage's own (length, round) space: u = x / L, v = theta / 2pi.
const TEX_W = 8192, TEX_H = 2048;
const UPX = TEX_W / L; // pixels per unit along the body
const vOf = (theta) => (theta / (Math.PI * 2)) * TEX_H;
/** Pixels per unit round the body at station x. */
const VPX = (x) => TEX_H / (Math.PI * 2 * Math.max(0.05, station(x).r));
/** The angle at which a point sits `k` of the radius above the middle (k from -1 to 1), right side. */
const sideAngle = (k) => Math.acos(-k / RY);

function fuselageTexture(o) {
  return canvasTexture(TEX_W, TEX_H, (g, w, hgt) => {
    g.fillStyle = '#F6F8FC';
    g.fillRect(0, 0, w, hgt);
    // a faint grey on the belly, so the white reads as paint under the sky
    const belly = g.createLinearGradient(0, 0, 0, vOf(Math.PI * 0.42));
    belly.addColorStop(0, 'rgba(196,205,222,0.55)');
    belly.addColorStop(1, 'rgba(196,205,222,0)');
    g.fillStyle = belly;
    g.fillRect(0, 0, w, vOf(Math.PI * 0.42));
    const belly2 = g.createLinearGradient(0, hgt, 0, vOf(Math.PI * 1.58));
    belly2.addColorStop(0, 'rgba(196,205,222,0.55)');
    belly2.addColorStop(1, 'rgba(196,205,222,0)');
    g.fillStyle = belly2;
    g.fillRect(0, vOf(Math.PI * 1.58), w, hgt - vOf(Math.PI * 1.58));

    for (const side of [1, -1]) {
      // theta on this side: the right side runs 0..pi, the left side mirrors it (2pi - theta)
      const at = (theta) => (side > 0 ? vOf(theta) : vOf(Math.PI * 2 - theta));
      // the line under the windows, sweeping up toward the tail
      g.strokeStyle = o.line;
      g.lineCap = 'round';
      g.lineWidth = 0.035 * VPX(5);
      g.beginPath();
      for (let x = 2.2; x <= 9.0; x += 0.02) {
        const k = x > 3.2 ? -0.06 : -0.06 + (3.2 - x) * 0.32;
        const px = x * UPX, py = at(sideAngle(Math.min(0.8, k)));
        if (x === 2.2) g.moveTo(px, py);
        else g.lineTo(px, py);
      }
      g.stroke();
      // passenger windows, with gaps at the doors and over the wing exits
      const doors = [[8.32, 8.72], [5.18, 5.32], [5.62, 5.76], [2.55, 2.95]];
      for (let x = 2.98; x <= 8.2; x += 0.142) {
        if (doors.some(([a, b]) => x > a - 0.06 && x < b + 0.06)) continue;
        const vp = VPX(x);
        const ww = 0.058 * UPX, wh = 0.078 * vp;
        const cx = x * UPX, cy = at(sideAngle(0.26));
        g.fillStyle = '#1B2742';
        roundRect(g, cx - ww / 2, cy - wh / 2, ww, wh, ww * 0.42);
        g.fill();
        g.fillStyle = 'rgba(120,150,200,0.45)';
        roundRect(g, cx - ww / 2 + ww * 0.18, cy - wh / 2 + wh * 0.12, ww * 0.3, wh * 0.4, ww * 0.12);
        g.fill();
      }
      // door outlines
      g.strokeStyle = 'rgba(120,132,156,0.75)';
      g.lineWidth = 5;
      for (const [a, b, top, bottom] of [[8.36, 8.68, 0.62, -0.42], [2.6, 2.9, 0.6, -0.4], [5.2, 5.3, 0.42, 0.02], [5.64, 5.74, 0.42, 0.02]]) {
        const y0 = at(sideAngle(top)), y1 = at(sideAngle(bottom));
        roundRect(g, a * UPX, Math.min(y0, y1), (b - a) * UPX, Math.abs(y1 - y0), 18);
        g.stroke();
      }
    }
    paintCockpit(g, hgt);
  });
}

// The cockpit glass: a windscreen and two side windows on each side, cut from the nose by planes
// in the airliner's own space. Every pane sits between one sill line and one top line, the posts
// lean alike and the side windows are one width, so from the side the panes match and the
// windscreen carries on along the same two lines before it wraps over the nose. The nose
// stretches the texture, so each texel is tested where it lands on the body; a shape drawn on
// the canvas would come out skewed.
const COCKPIT = {
  sill: 0.058, // the sill line's height at x = 9.5
  slope: 0.2, // how far the sill and top lines rise per unit toward the nose
  height: 0.136, // from the sill line up to the top line
  posts: [9.175, 9.365, 9.555], // each post's foot on the sill, tail first: the band's end, then the posts between panes
  lean: 0.3, // a post's top sits this far toward the tail per unit of height
  post: 0.022, // a post's width
  centre: 0.012, // half the width of the windscreen's middle post
  round: 0.012, // the panes' corner radius
  low: [11, 19, 34], // the glass at the sill
  high: [34, 50, 79], // and at the top line
};

function paintCockpit(g, h) {
  const C = COCKPIT;
  const sillAt = (x) => C.sill + C.slope * (x - 9.5);
  // along the band: equal to x on the sill, constant along a post
  const along = (x, y) => x + C.lean * (y - sillAt(x));
  const i0 = Math.floor((C.posts[0] - 0.08) * UPX), i1 = Math.ceil(9.95 * UPX);
  const cols = i1 - i0;
  // each column's station and each row's angle (three flips the canvas, so row 0 is theta = 2pi)
  const colX = [], colR = [], colY = [];
  for (let i = 0; i <= cols; i++) {
    const x = (i0 + i + 0.5) / UPX;
    const s = station(x);
    colX.push(x);
    colR.push(s.r);
    colY.push(s.yc);
  }
  const rowC = [], rowS = [];
  for (let j = 0; j <= h; j++) {
    const th = Math.PI * 2 * (1 - (j + 0.5) / h);
    rowC.push(Math.cos(th));
    rowS.push(Math.sin(th));
  }
  const point = (i, j) => [colX[i], colY[i] - colR[i] * RY * rowC[j], colR[i] * rowS[j]];
  // pane k's edges, each positive outside it: sill, top line, rear post, then the front post
  // (or, for the windscreen, the middle post)
  const edges = (k, [x, y, z]) => {
    const a = along(x, y);
    return [
      sillAt(x) - y,
      y - sillAt(x) - C.height,
      C.posts[k] + C.post / 2 - a,
      k < C.posts.length - 1 ? a - (C.posts[k + 1] - C.post / 2) : C.centre - Math.abs(z),
    ];
  };
  const img = g.getImageData(i0, 0, cols, h);
  const px = img.data;
  for (let j = 0; j < h; j++) {
    if (rowC[j] > 0.1) continue; // the glass is all on the upper half
    for (let i = 0; i < cols; i++) {
      const p0 = point(i, j), p1 = point(i + 1, j), p2 = point(i, j + 1);
      const a = along(p0[0], p0[1]);
      if (a < C.posts[0] - 0.03) continue;
      let k = 0;
      while (k + 1 < C.posts.length && a > C.posts[k + 1]) k++;
      // each edge's distance over the body's surface, from its change to the next texel across
      // and down and the texel's own size and shape there
      const ti = [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]], tj = [p2[0] - p0[0], p2[1] - p0[1], p2[2] - p0[2]];
      const gii = ti[0] * ti[0] + ti[1] * ti[1] + ti[2] * ti[2];
      const gij = ti[0] * tj[0] + ti[1] * tj[1] + ti[2] * tj[2];
      const gjj = tj[0] * tj[0] + tj[1] * tj[1] + tj[2] * tj[2];
      const det = gii * gjj - gij * gij;
      const e0 = edges(k, p0), e1 = edges(k, p1), e2 = edges(k, p2);
      let out = 0, inside = -Infinity;
      for (let m = 0; m < e0.length; m++) {
        const fi = e1[m] - e0[m], fj = e2[m] - e0[m];
        const grad = Math.sqrt(Math.max(1e-18, (gjj * fi * fi - 2 * gij * fi * fj + gii * fj * fj) / det));
        const q = e0[m] / grad + C.round;
        if (q > 0) out += q * q;
        if (q > inside) inside = q;
      }
      const dist = Math.sqrt(out) + Math.min(inside, 0) - C.round;
      const texel = Math.sqrt(Math.sqrt(gii * gjj));
      const cover = Math.min(1, Math.max(0, 0.5 - dist / texel));
      if (cover <= 0) continue;
      // the glass darkens toward the sill, as a windscreen does under a bright sky
      const t = Math.min(1, Math.max(0, (p0[1] - sillAt(p0[0])) / C.height));
      const o = (j * cols + i) * 4;
      for (let c = 0; c < 3; c++) {
        const glass = C.low[c] + (C.high[c] - C.low[c]) * t;
        px[o + c] = px[o + c] * (1 - cover) + glass * cover;
      }
    }
  }
  g.putImageData(img, i0, 0);
}

function roundRect(g, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  g.beginPath();
  g.moveTo(x + rr, y);
  g.lineTo(x + w - rr, y);
  g.quadraticCurveTo(x + w, y, x + w, y + rr);
  g.lineTo(x + w, y + h - rr);
  g.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
  g.lineTo(x + rr, y + h);
  g.quadraticCurveTo(x, y + h, x, y + h - rr);
  g.lineTo(x, y + rr);
  g.quadraticCurveTo(x, y, x + rr, y);
  g.closePath();
}

// ---------------------------------------------------------------- lofted surfaces
/** A cambered airfoil as a closed loop, chord 0..1 from the leading edge, thickness t. */
function airfoil(t, camber = 0.02, n = 34) {
  const m = camber, p = 0.4;
  const pts = (x) => {
    const yt = 5 * t * (0.2969 * Math.sqrt(x) - 0.126 * x - 0.3516 * x * x + 0.2843 * x ** 3 - 0.1036 * x ** 4);
    const yc = x < p ? (m / (p * p)) * (2 * p * x - x * x) : (m / ((1 - p) ** 2)) * (1 - 2 * p + 2 * p * x - x * x);
    return [yc + yt, yc - yt];
  };
  const loop = [];
  for (let i = n; i >= 0; i--) {
    const x = 0.5 * (1 - Math.cos((Math.PI * i) / n));
    loop.push([x, pts(x)[0]]);
  }
  for (let i = 1; i < n; i++) {
    const x = 0.5 * (1 - Math.cos((Math.PI * i) / n));
    loop.push([x, pts(x)[1]]);
  }
  return loop;
}

/**
 * A surface lofted through sections, each a closed loop of points with the same count.
 * The far end is closed with a fan; uvOf maps a point to its texture place.
 */
function loft(sections, uvOf) {
  const M = sections[0].length;
  const pos = [], uv = [], idx = [];
  for (const sec of sections) {
    for (const p of sec) {
      pos.push(p.x, p.y, p.z);
      const [u, v] = uvOf ? uvOf(p) : [0, 0];
      uv.push(u, v);
    }
  }
  for (let k = 0; k < sections.length - 1; k++) {
    for (let m = 0; m < M; m++) {
      const a = k * M + m, b = k * M + ((m + 1) % M), c = a + M, d = b + M;
      idx.push(a, c, b, b, c, d);
    }
  }
  // close the last section with a fan round its middle
  const last = sections[sections.length - 1];
  const mid = last.reduce((s, p) => s.add(p), new THREE.Vector3()).multiplyScalar(1 / M);
  const ci = pos.length / 3;
  pos.push(mid.x, mid.y, mid.z);
  uv.push(...(uvOf ? uvOf(mid) : [0, 0]));
  const base = (sections.length - 1) * M;
  for (let m = 0; m < M; m++) idx.push(base + m, base + ((m + 1) % M), ci);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/**
 * Sections of a wing-like surface along a path. stations: { at: Vector3 (leading edge), chord,
 * t (thickness), up: Vector3 (thickness direction) }. The chord runs toward -x.
 */
function wingSections(stations, camber) {
  return stations.map((s) => {
    const foil = airfoil(s.t, camber);
    return foil.map(([cx, cy]) => new THREE.Vector3(s.at.x - cx * s.chord, s.at.y, s.at.z).addScaledVector(s.up, cy * s.chord));
  });
}

const lerp = (a, b, t) => a + (b - a) * t;

/** One wing (side +1 is the right wing, +z), from inside the body to the winglet's tip. */
function wingGeometry(side) {
  const st = [];
  // planform: root inside the body, a kink in the trailing edge, a swept outer panel
  const root = { z: 0.2, le: 6.3, chord: 1.9 }, kink = { z: 1.75, chord: 1.08 }, tip = { z: 4.45, chord: 0.42 };
  const sweep = Math.tan(deg(27)), dihedral = Math.tan(deg(5.5)), y0 = -0.3;
  const N = 26;
  for (let i = 0; i <= N; i++) {
    const z = lerp(root.z, tip.z, i / N);
    const chord = z < kink.z ? lerp(root.chord, kink.chord, (z - root.z) / (kink.z - root.z)) : lerp(kink.chord, tip.chord, (z - kink.z) / (tip.z - kink.z));
    const t = lerp(0.14, 0.105, (z - root.z) / (tip.z - root.z));
    st.push({ at: new THREE.Vector3(root.le - (z - root.z) * sweep, y0 + (z - root.z) * dihedral, z * side), chord, t, up: new THREE.Vector3(0, 1, 0) });
  }
  // the winglet: the span turns up through a quarter circle, then runs on up and back
  const tipLe = st[st.length - 1].at.clone();
  const rho = 0.16;
  for (let i = 1; i <= 8; i++) {
    const a = (i / 8) * deg(80);
    const at = new THREE.Vector3(tipLe.x - 0.06 * (i / 8), tipLe.y + rho * (1 - Math.cos(a)), tipLe.z + side * rho * Math.sin(a));
    st.push({ at, chord: lerp(tip.chord, 0.34, i / 8), t: 0.1, up: new THREE.Vector3(0, Math.cos(a), -side * Math.sin(a)) });
  }
  const top = st[st.length - 1];
  for (let i = 1; i <= 5; i++) {
    const f = i / 5;
    const at = new THREE.Vector3(top.at.x - 0.3 * f, top.at.y + 0.42 * f, top.at.z + side * 0.05 * f);
    st.push({ at, chord: lerp(0.34, 0.14, f), t: 0.09, up: top.up.clone() });
  }
  return loft(wingSections(st, 0.022));
}

function tailplaneGeometry(side, rootY = 0.2) {
  const st = [];
  const root = { z: 0.12, le: 1.72, chord: 1.02 }, tip = { z: 1.78, chord: 0.38 };
  const sweep = Math.tan(deg(32)), dihedral = Math.tan(deg(6));
  const N = 14;
  for (let i = 0; i <= N; i++) {
    const z = lerp(root.z, tip.z, i / N);
    st.push({
      at: new THREE.Vector3(root.le - (z - root.z) * sweep, rootY + (z - root.z) * dihedral, z * side),
      chord: lerp(root.chord, tip.chord, i / N),
      t: 0.1,
      up: new THREE.Vector3(0, 1, 0),
    });
  }
  return loft(wingSections(st, 0));
}

const FIN = { y0: 0.25, h: 1.9, le: 2.45, chord: 1.62, tipChord: 0.66, sweep: 36 };
// The fin's shape: the defaults, or a scene's finsweep, finh and fintip.
function finGeometry(FIN) {
  const st = [];
  const N = 16;
  for (let i = 0; i <= N; i++) {
    const f = i / N;
    const y = FIN.y0 + FIN.h * f;
    st.push({
      at: new THREE.Vector3(FIN.le - FIN.h * f * Math.tan(deg(FIN.sweep)), y, 0),
      chord: lerp(FIN.chord, FIN.tipChord, f),
      t: 0.11,
      up: new THREE.Vector3(0, 0, 1),
    });
  }
  // flat sections must face along z: the loop's thickness goes to z, its height is y
  const sections = st.map((s) => airfoil(s.t, 0).map(([cx, cy]) => new THREE.Vector3(s.at.x - cx * s.chord, s.at.y, cy * s.chord)));
  // planar texture place on the fin's side: u along x, v up
  const x0 = FIN.le - FIN.h * Math.tan(deg(FIN.sweep)) - FIN.tipChord - 0.3, x1 = FIN.le + 0.1;
  return loft(sections, (p) => [(p.x - x0) / (x1 - x0), (p.y - FIN.y0) / FIN.h]);
}

function finTexture(o) {
  return canvasTexture(1024, 1024, (g, w, h) => {
    const grad = g.createLinearGradient(0, h, w, 0);
    grad.addColorStop(0, o.tail);
    grad.addColorStop(1, o.tailTop);
    g.fillStyle = grad;
    g.fillRect(0, 0, w, h);
    // a made-up mark: two swept wings of light, like a bird in a glide
    g.save();
    g.translate(w * 0.5, h * 0.46);
    g.rotate(-0.5);
    g.fillStyle = o.line;
    g.beginPath();
    g.moveTo(-300, 40);
    g.bezierCurveTo(-120, -90, 110, -120, 330, -210);
    g.bezierCurveTo(170, -40, -20, 40, -300, 130);
    g.closePath();
    g.fill();
    g.fillStyle = 'rgba(255,255,255,0.95)';
    g.beginPath();
    g.moveTo(-250, 190);
    g.bezierCurveTo(-80, 70, 120, 20, 310, -70);
    g.bezierCurveTo(170, 80, -10, 170, -250, 250);
    g.closePath();
    g.fill();
    g.restore();
  });
}

// ---------------------------------------------------------------- engines
function lathe(points, segments = 96) {
  const g = new THREE.LatheGeometry(points.map(([r, y]) => new THREE.Vector2(r, y)), segments);
  g.rotateZ(-Math.PI / 2); // the lathe's axis (y) becomes the body's x
  return g;
}

function engine(M) {
  const g = new THREE.Group();
  // polished intake lip, then the painted cowl back to the fan nozzle
  g.add(new THREE.Mesh(lathe([[0.236, -0.1], [0.248, -0.02], [0.258, 0.012], [0.272, 0.024], [0.287, 0.018], [0.297, 0.0], [0.302, -0.03]]), M.metal));
  g.add(new THREE.Mesh(lathe([[0.302, -0.03], [0.307, -0.12], [0.308, -0.3], [0.3, -0.55], [0.28, -0.82], [0.252, -1.02], [0.24, -1.06], [0.226, -1.05], [0.216, -0.96]]), M.cowl));
  // the dark inside of the intake, and the fan behind it
  g.add(new THREE.Mesh(lathe([[0.236, -0.1], [0.232, -0.36], [0.2, -0.4]]), M.dark));
  const back = new THREE.Mesh(new THREE.CircleGeometry(0.24, 64), M.deep);
  back.rotation.y = -Math.PI / 2;
  back.position.x = -0.42;
  g.add(back);
  g.add(new THREE.Mesh(lathe([[0.0, -0.1], [0.035, -0.135], [0.07, -0.2], [0.092, -0.27], [0.095, -0.32]]), M.spinner));
  const blade = new THREE.BoxGeometry(0.01, 0.152, 0.085);
  blade.translate(0, 0.16, 0);
  for (let i = 0; i < 30; i++) {
    const b = new THREE.Mesh(blade, M.fan);
    b.rotation.set((i / 30) * Math.PI * 2, 0, 0, 'XYZ');
    b.rotateY(deg(52));
    b.position.x = -0.3;
    g.add(b);
  }
  // the core: a grey cowl and its exhaust cone
  g.add(new THREE.Mesh(lathe([[0.2, -0.95], [0.19, -1.12], [0.165, -1.24]]), M.core));
  g.add(new THREE.Mesh(lathe([[0.13, -1.24], [0.09, -1.34], [0.04, -1.42], [0.0, -1.45]]), M.metal));
  return g;
}

// ---------------------------------------------------------------- the airliner
export function airliner(p) {
  tailUp = Number(p.tailup ?? 1);
  const o = {
    tail: hexOf(p.tail, '#0B2A6B'),
    tailTop: hexOf(p.tailtop, '#1D5BD8'),
    line: hexOf(p.line, '#39A0FF'),
  };
  const paint = new THREE.MeshPhysicalMaterial({ map: fuselageTexture(o), roughness: 0.28, clearcoat: 1, clearcoatRoughness: 0.1 });
  const M = {
    wing: new THREE.MeshPhysicalMaterial({ color: col('#E3E8F0'), roughness: 0.32, clearcoat: 0.7, clearcoatRoughness: 0.15, side: THREE.DoubleSide }),
    fin: new THREE.MeshPhysicalMaterial({ map: finTexture(o), roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.1, side: THREE.DoubleSide }),
    cowl: new THREE.MeshPhysicalMaterial({ color: col('#F4F6FA'), roughness: 0.26, clearcoat: 1, clearcoatRoughness: 0.08, side: THREE.DoubleSide }),
    metal: new THREE.MeshPhysicalMaterial({ color: col('#C9D0DA'), metalness: 1, roughness: 0.2, side: THREE.DoubleSide }),
    dark: new THREE.MeshStandardMaterial({ color: col('#1C222D'), roughness: 0.7, side: THREE.DoubleSide }),
    deep: new THREE.MeshStandardMaterial({ color: col('#07090D'), roughness: 0.9, side: THREE.DoubleSide }),
    fan: new THREE.MeshPhysicalMaterial({ color: col('#9AA3B2'), metalness: 0.95, roughness: 0.26 }),
    // a dark spinner with the white spiral painted on it, so the fan reads as turning
    spinner: new THREE.MeshPhysicalMaterial({
      map: canvasTexture(512, 512, (g, w, h) => {
        g.fillStyle = '#262C37';
        g.fillRect(0, 0, w, h);
        g.strokeStyle = '#F2F4F8';
        g.lineWidth = 46;
        g.beginPath();
        g.moveTo(-40, h + 40);
        g.bezierCurveTo(w * 0.3, h * 0.6, w * 0.55, h * 0.3, w + 40, -40);
        g.stroke();
      }),
      metalness: 0.4, roughness: 0.25, clearcoat: 1, side: THREE.DoubleSide,
    }),
    core: new THREE.MeshPhysicalMaterial({ color: col('#8E97A6'), metalness: 0.7, roughness: 0.35, side: THREE.DoubleSide }),
  };

  const plane = new THREE.Group();
  plane.add(new THREE.Mesh(fuselageGeometry(), paint));
  for (const side of [1, -1]) {
    plane.add(new THREE.Mesh(wingGeometry(side), M.wing));
    plane.add(new THREE.Mesh(tailplaneGeometry(side, Number(p.stabh ?? 0.2)), M.wing));
    // an engine under each wing, hung forward of it on a pylon
    const e = engine(M);
    e.position.set(6.62, -0.6, side * 1.62);
    plane.add(e);
    const pylon = loft(wingSections([
      { at: new THREE.Vector3(6.5, -0.36, side * 1.62), chord: 1.45, t: 0.07, up: new THREE.Vector3(0, 0, 1) },
      { at: new THREE.Vector3(5.9, -0.2, side * 1.62), chord: 1.1, t: 0.07, up: new THREE.Vector3(0, 0, 1) },
    ], 0));
    plane.add(new THREE.Mesh(pylon, M.cowl));
    // flap track fairings under the trailing edge
    for (const z of [1.1, 2.35, 3.3]) {
      const f = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 12), M.wing);
      const le = 6.3 - (z - 0.2) * Math.tan(deg(27));
      const chord = z < 1.75 ? lerp(1.9, 1.08, (z - 0.2) / 1.55) : lerp(1.08, 0.42, (z - 1.75) / 2.7);
      f.scale.set(0.42, 0.05, 0.045);
      f.position.set(le - chord * 0.92, -0.3 + (z - 0.2) * Math.tan(deg(5.5)) - 0.06, side * z);
      plane.add(f);
    }
  }
  plane.add(new THREE.Mesh(finGeometry({
    ...FIN,
    y0: Number(p.finy ?? FIN.y0),
    le: Number(p.finx ?? FIN.le),
    chord: Number(p.finchord ?? FIN.chord),
    sweep: Number(p.finsweep ?? FIN.sweep),
    h: Number(p.finh ?? FIN.h),
    tipChord: Number(p.fintip ?? FIN.tipChord),
  }), M.fin));
  // the fairing where the wing meets the belly
  const fairing = new THREE.Mesh(new THREE.SphereGeometry(1, 64, 32), M.cowl);
  fairing.scale.set(1.75, 0.22, 0.47);
  fairing.position.set(5.35, -0.36, 0);
  plane.add(fairing);

  plane.position.x = -L / 2;
  const roll = new THREE.Group();
  roll.add(plane);
  roll.rotation.x = deg(Number(p.bank ?? 0));
  const pitch = new THREE.Group();
  pitch.add(roll);
  pitch.rotation.z = deg(Number(p.pitch ?? 0));
  const yaw = new THREE.Group();
  yaw.add(pitch);
  yaw.rotation.y = deg(Number(p.turn ?? 0));
  // the night sky lights it from below and behind with a cool blue
  const glow = new THREE.DirectionalLight(0x7fb2ff, Number(p.glow ?? 0.9));
  glow.position.set(2, -4, -3);
  const out = new THREE.Group();
  out.add(yaw, glow);
  return out;
}

// ---------------------------------------------------------------- the Earth at night
// Value noise and cell noise from a hash of the lattice corners, summed over octaves. Our
// own, so the continents are no real map: a seed gives another planet's worth of coasts.
const NOISE = `
float hash3(vec3 p) {
  p = fract(p * vec3(0.1031, 0.1030, 0.0973));
  p += dot(p, p.yxz + 33.33);
  return fract((p.x + p.y) * p.z);
}
float vnoise(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(hash3(i), hash3(i + vec3(1.0, 0.0, 0.0)), f.x), mix(hash3(i + vec3(0.0, 1.0, 0.0)), hash3(i + vec3(1.0, 1.0, 0.0)), f.x), f.y),
    mix(mix(hash3(i + vec3(0.0, 0.0, 1.0)), hash3(i + vec3(1.0, 0.0, 1.0)), f.x), mix(hash3(i + vec3(0.0, 1.0, 1.0)), hash3(i + vec3(1.0, 1.0, 1.0)), f.x), f.y),
    f.z);
}
float fbm(vec3 p) {
  float a = 0.5, s = 0.0;
  for (int i = 0; i < 7; i++) {
    s += a * vnoise(p);
    p = p * 2.03 + vec3(1.7, 9.2, 3.1);
    a *= 0.5;
  }
  return s;
}
// distance to the nearest of one random point per cell, and that point's own random value
vec2 cells(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  float best = 9.0, id = 0.0;
  for (int x = -1; x <= 1; x++)
  for (int y = -1; y <= 1; y++)
  for (int z = -1; z <= 1; z++) {
    vec3 o = vec3(float(x), float(y), float(z));
    vec3 c = i + o;
    vec3 r = o + vec3(hash3(c), hash3(c + 17.13), hash3(c + 41.77)) - f;
    float d = dot(r, r);
    if (d < best) { best = d; id = hash3(c + 7.31); }
  }
  return vec2(sqrt(best), id);
}
`;

const EARTH_R = 10;

// The night ground of a planet of radius EARTH_R centred on the origin: made-up continents,
// city lights, cloud, and the blue of the air toward the edge. The noise follows the mesh,
// so a turned globe shows other coasts; the edge glow follows the world.
function groundMaterial(seed, land, detail = 1, grain = 1, moon = 0) {
  return new THREE.ShaderMaterial({
    uniforms: { seed: { value: seed }, land: { value: land }, detail: { value: detail }, grain: { value: grain }, moon: { value: moon }, camPos: { value: new THREE.Vector3() } },
    vertexShader: `
      varying vec3 vPos;
      varying vec3 vWorld;
      void main() {
        vPos = position;
        vec4 w = modelMatrix * vec4(position, 1.0);
        vWorld = w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: `
      uniform float seed;
      uniform float land;
      uniform float detail;
      uniform float grain;
      uniform float moon;
      uniform vec3 camPos;
      varying vec3 vPos;
      varying vec3 vWorld;
      ${NOISE}
      void main() {
        vec3 n = normalize(vPos);
        // continents, with ragged coasts
        float height = fbm(n * 3.0 + vec3(seed)) + 0.1 * fbm(n * 14.0 + seed);
        float coast = height - land;
        float isLand = smoothstep(-0.003, 0.004, coast);
        vec3 col = mix(vec3(0.008, 0.022, 0.07), vec3(0.026, 0.04, 0.075), isLand);
        col += isLand * vec3(0.012, 0.016, 0.024) * (fbm(n * 46.0 + seed) - 0.3) * detail;
        // cities: round points of light, gathered in regions and along the coasts, with a
        // warm haze over the biggest
        float region = smoothstep(0.44, 0.7, fbm(n * 9.0 + seed * 3.1));
        float metro = smoothstep(0.58, 0.82, fbm(n * 34.0 + seed * 1.3)) * region;
        float nearCoast = 1.0 - smoothstep(0.0, 0.05, abs(coast));
        float density = isLand * clamp(region + nearCoast * 0.6, 0.0, 1.2);
        vec2 town = cells(n * 320.0 * grain + seed * 7.0);
        vec2 village = cells(n * 1100.0 * grain + seed * 5.0);
        vec2 hamlet = cells(n * 2600.0 * grain + seed * 3.0);
        float towns = exp(-pow(town.x / 0.12, 2.0)) * smoothstep(0.12, 0.32, town.y) * (0.4 + town.y);
        float villages = exp(-pow(village.x / 0.18, 2.0)) * smoothstep(0.2, 0.45, village.y);
        float hamlets = exp(-pow(hamlet.x / 0.22, 2.0)) * smoothstep(0.3, 0.55, hamlet.y);
        float haze = metro * (0.4 + 0.6 * fbm(n * 140.0 + seed));
        float lights = density * (towns * 1.5 + (villages * (0.35 + region) * 0.9 + hamlets * region * 0.7) * detail + metro * villages * 1.2)
          + isLand * haze * 0.4;
        vec3 warm = mix(vec3(1.0, 0.42, 0.1), vec3(1.0, 0.86, 0.58), clamp(towns * 1.4 + metro * 0.3, 0.0, 1.0));
        col += warm * lights * 1.7;
        // thin cloud over part of it, dimming what is under
        float cloud = smoothstep(0.56, 0.84, fbm(n * 5.0 + vec3(seed * 1.9, 0.0, 4.0)));
        col = mix(col, vec3(0.05, 0.08, 0.15), cloud * 0.5);
        // toward the edge the ground is seen through more air, which glows blue
        vec3 view = normalize(camPos - vWorld);
        vec3 nw = normalize(vWorld);
        float graze = 1.0 - max(dot(nw, view), 0.0);
        // moonlight from the upper left: a faint shading and a glint on the sea
        vec3 moonDir = normalize(vec3(-0.6, 0.65, 0.45));
        float lit = max(dot(nw, moonDir), 0.0);
        col += moon * vec3(0.02, 0.035, 0.07) * lit;
        col += moon * (1.0 - isLand) * vec3(0.35, 0.5, 0.8) * pow(max(dot(reflect(-moonDir, nw), view), 0.0), 60.0) * 0.5;
        col += vec3(0.08, 0.28, 1.0) * pow(graze, 5.0) * 1.15;
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
}

// The air: a shell drawn from inside, a bright line just over the edge and a soft glow above
// it, from how high each line of sight passes over the ground. thick scales the glow's
// heights, for a globe seen from far away.
function airMaterial(dawn, thick = 1) {
  return new THREE.ShaderMaterial({
    uniforms: { camPos: { value: new THREE.Vector3() }, dawn: { value: dawn }, thick: { value: thick } },
    transparent: true,
    depthWrite: false,
    side: THREE.BackSide,
    vertexShader: `
      varying vec3 vWorld;
      void main() {
        vec4 w = modelMatrix * vec4(position, 1.0);
        vWorld = w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: `
      uniform vec3 camPos;
      uniform float dawn;
      uniform float thick;
      varying vec3 vWorld;
      void main() {
        vec3 dir = normalize(vWorld - camPos);
        float along = max(-dot(camPos, dir), 0.0);
        vec3 closest = camPos + along * dir;
        float h = (length(closest) - ${EARTH_R.toFixed(1)}) / thick;
        if (h < 0.0) discard;
        float glow = exp(-h / 0.012) * 0.95 + exp(-h / 0.055) * 0.7 + exp(-h / 0.2) * 0.12;
        // a brighter stretch toward the right, where the sun is about to come up
        float side = smoothstep(-0.2, 0.9, closest.x / ${EARTH_R.toFixed(1)});
        glow *= 1.0 + dawn * side * 1.4;
        vec3 col = mix(vec3(0.12, 0.38, 1.0), vec3(0.7, 0.9, 1.0), clamp(exp(-h / 0.02), 0.0, 1.0));
        gl_FragColor = vec4(col, clamp(glow, 0.0, 1.0));
      }`,
  });
}

export function earthnight(p) {
  const g = new THREE.Group();
  const ground = groundMaterial(Number(p.seed ?? 3.7), Number(p.land ?? 0.56));
  const air = airMaterial(Number(p.dawn ?? 0));
  g.add(new THREE.Mesh(new THREE.SphereGeometry(EARTH_R, 512, 256), ground));
  g.add(new THREE.Mesh(new THREE.SphereGeometry(EARTH_R * 1.12, 512, 256), air));

  // the camera: high over the ground, looking down past the horizon, turned by roll
  const from = new THREE.Vector3(0, EARTH_R + Number(p.alt ?? 1.05), 0);
  const down = deg(Number(p.down ?? 28));
  const at = from.clone().add(new THREE.Vector3(0, -Math.sin(down), -Math.cos(down)));
  const forward = at.clone().sub(from).normalize();
  const up = new THREE.Vector3(0, 1, 0).applyAxisAngle(forward, deg(Number(p.roll ?? 0)));
  ground.uniforms.camPos.value.copy(from);
  air.uniforms.camPos.value.copy(from);
  g.userData.view = { from, at, up, fov: Number(p.fov ?? 52), near: 0.01, far: 100 };
  return g;
}

// A point on the globe from latitude and longitude in degrees (made-up places on made-up land).
const onGlobe = (lat, lon, r = EARTH_R) => new THREE.Vector3().setFromSphericalCoords(r, deg(90 - lat), deg(lon));

// The whole night globe from space, with glowing flight paths that rise off the ground between
// pins: tilt= and spin= turn it (degrees), seed= and land= as earthnight, moon= the strength of
// the moonlight and its glint on the sea, routes=0 for none.
export function nightglobe(p) {
  const g = new THREE.Group();
  const globe = new THREE.Group();
  const ground = groundMaterial(Number(p.seed ?? 12.4), Number(p.land ?? 0.6), Number(p.detail ?? 0.25), Number(p.grain ?? 0.3), Number(p.moon ?? 3));
  globe.add(new THREE.Mesh(new THREE.SphereGeometry(EARTH_R, 256, 128), ground));

  if (p.routes !== '0') {
    const halo = new THREE.MeshBasicMaterial({ color: 0x2f7bff, transparent: true, opacity: 0.35, depthWrite: false, toneMapped: false });
    const line = new THREE.MeshBasicMaterial({ color: 0x9ad4ff, toneMapped: false });
    const pin = new THREE.MeshBasicMaterial({ color: 0x3d8bff, toneMapped: false });
    const white = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
    // flights from one home airport, as latitude and longitude pairs on the side facing us
    const home = [14, -18];
    const trips = [[44, 14], [26, 40], [-16, 22], [40, -46]];
    const dot = (at, r, m) => { const s = new THREE.Mesh(new THREE.SphereGeometry(r, 32, 16), m); s.position.copy(at); globe.add(s); };
    for (const end of trips) {
      const a = onGlobe(...home).normalize(), b = onGlobe(...end).normalize();
      const angle = a.angleTo(b);
      const pts = [];
      for (let i = 0; i <= 96; i++) {
        const t = i / 96;
        // along the great circle, lifted off the ground most in the middle
        const dir = new THREE.Vector3().copy(a).multiplyScalar(Math.sin((1 - t) * angle)).addScaledVector(b, Math.sin(t * angle)).normalize();
        pts.push(dir.multiplyScalar(EARTH_R * (1.006 + Math.sin(Math.PI * t) * angle * 0.22)));
      }
      const curve = new THREE.CatmullRomCurve3(pts);
      globe.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 192, 0.09, 12), halo));
      globe.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 192, 0.035, 10), line));
      dot(b.multiplyScalar(EARTH_R * 1.004), 0.16, pin);
      dot(b, 0.075, white);
    }
    const h = onGlobe(...home, EARTH_R * 1.004);
    dot(h, 0.24, pin);
    dot(h, 0.11, white);
  }
  globe.rotation.y = deg(Number(p.spin ?? 0));
  globe.rotation.x = deg(Number(p.tilt ?? 22));
  g.add(globe);

  const air = airMaterial(Number(p.dawn ?? 0.4), Number(p.thick ?? 3));
  g.add(new THREE.Mesh(new THREE.SphereGeometry(EARTH_R * 1.12, 256, 128), air));
  // seen from far off, on the +z axis, with a long lens
  const from = new THREE.Vector3(0, 0, EARTH_R * 5.2);
  ground.uniforms.camPos.value.copy(from);
  air.uniforms.camPos.value.copy(from);
  g.userData.view = { from, at: new THREE.Vector3(0, 0, 0), up: new THREE.Vector3(0, 1, 0), fov: Number(p.fov ?? 26), near: 0.1, far: 200 };
  return g;
}
