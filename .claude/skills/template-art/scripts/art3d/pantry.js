// Larderbee's food and kitchen props, modelled in code with three.js:
//   carrot      a carrot with a leafy top (leaves=0 leaves the root alone)
//   banana      a ripe banana, from its stem to its dark tip
//   drumstick   a roast chicken drumstick
//   broccoli    a head of broccoli
//   egg         a white hen's egg
//   tomato      a red tomato with its green top
//   mushroom    a brown cap mushroom
//   peapod      a green pea pod
//   skillet     a black cast-iron frying pan
//   minifridge  a small white fridge with a freezer door on top
// Every scene takes turn= (degrees about the upright), tilt= (top toward the viewer) and angle=
// (in the picture), applied in that order. Surfaces are shaped with seeded noise, so every render
// of a scene is the same picture.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

const deg = THREE.MathUtils.degToRad;
const col = (h) => new THREE.Color(h);
const TAU = Math.PI * 2;

function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Smooth 3D value noise in about -1 to 1.
function makeNoise(seed) {
  const r = rng(seed);
  const p = [...Array(256).keys()];
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [p[i], p[j]] = [p[j], p[i]];
  }
  const perm = new Uint8Array(512);
  for (let i = 0; i < 512; i++) perm[i] = p[i & 255];
  const vals = Float32Array.from({ length: 256 }, () => r() * 2 - 1);
  const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);
  const lerp = (a, b, t) => a + (b - a) * t;
  const h = (x, y, z) => vals[perm[(perm[(perm[x & 255] + (y & 255)) & 255] + (z & 255)) & 255]];
  return (x, y, z = 0) => {
    const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
    const u = fade(x - xi), v = fade(y - yi), w = fade(z - zi);
    const c = (dx, dy, dz) => h(xi + dx, yi + dy, zi + dz);
    return lerp(
      lerp(lerp(c(0, 0, 0), c(1, 0, 0), u), lerp(c(0, 1, 0), c(1, 1, 0), u), v),
      lerp(lerp(c(0, 0, 1), c(1, 0, 1), u), lerp(c(0, 1, 1), c(1, 1, 1), u), v),
      w
    );
  };
}
const fbm = (n, x, y, z = 0, oct = 4) => {
  let s = 0, a = 0.5, f = 1;
  for (let i = 0; i < oct; i++) {
    s += a * n(x * f, y * f, z * f);
    a *= 0.5;
    f *= 2.03;
  }
  return s;
};

function canvasTexture(w, h, draw, color = true) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  if (color) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.RepeatWrapping;
  return t;
}

// Paints per-pixel noise into a canvas: fn(u, v) returns [r, g, b] for u, v in 0..1.
function paint(x, w, h, fn) {
  const img = x.createImageData(w, h);
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const [r, g, b] = fn(i / w, j / h);
      const k = (j * w + i) * 4;
      img.data[k] = r;
      img.data[k + 1] = g;
      img.data[k + 2] = b;
      img.data[k + 3] = 255;
    }
  }
  x.putImageData(img, 0, 0);
}
const mix = (a, b, t) => a + (b - a) * t;
const mixRGB = (a, b, t) => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];
const clamp01 = (t) => Math.min(1, Math.max(0, t));
const smooth = (a, b, x) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

// turn about the upright, then tilt toward the viewer, then angle in the picture
function pose(obj, p, d = {}) {
  const num = (k) => Number(p[k] ?? d[k] ?? 0);
  const a = new THREE.Group(), b = new THREE.Group(), c = new THREE.Group();
  a.add(obj);
  a.rotation.y = deg(num('turn'));
  b.add(a);
  b.rotation.x = deg(num('tilt'));
  c.add(b);
  c.rotation.z = deg(num('angle'));
  return c;
}

// A tube along `curve` with radius(t, a): t 0..1 along it, a 0..2pi round it. uv is (t, a / 2pi).
// A radius of 0 at an end closes it.
function sweep(curve, radius, n = 200, m = 64) {
  const frames = curve.computeFrenetFrames(n, false);
  const pos = [], uv = [], idx = [];
  const P = new THREE.Vector3();
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    curve.getPointAt(t, P);
    const N = frames.normals[i], B = frames.binormals[i];
    for (let j = 0; j <= m; j++) {
      const a = (j / m) * TAU;
      const r = radius(t, a);
      const ca = Math.cos(a), sa = Math.sin(a);
      pos.push(P.x + r * (ca * N.x + sa * B.x), P.y + r * (ca * N.y + sa * B.y), P.z + r * (ca * N.z + sa * B.z));
      uv.push(t, j / m);
    }
  }
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < m; j++) {
      const a = i * (m + 1) + j, b = (i + 1) * (m + 1) + j;
      idx.push(a, b, a + 1, b, b + 1, a + 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  // the seam's two copies of each ring point share one normal
  const nor = g.attributes.normal;
  for (let i = 0; i <= n; i++) {
    const a = i * (m + 1), b = a + m;
    const x = nor.getX(a) + nor.getX(b), y = nor.getY(a) + nor.getY(b), z = nor.getZ(a) + nor.getZ(b);
    const l = Math.hypot(x, y, z) || 1;
    nor.setXYZ(a, x / l, y / l, z / l);
    nor.setXYZ(b, x / l, y / l, z / l);
  }
  return g;
}

// A lathe whose radius is r(t) for t 0 (bottom) to 1 (top) over height h, with noise on it.
function lathe(r, h, n = 160, m = 128, bump = () => 0) {
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    pts.push(new THREE.Vector2(Math.max(r(t), 0), (t - 0.5) * h));
  }
  const g = new THREE.LatheGeometry(pts, m);
  const pos = g.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const rr = Math.hypot(x, z);
    if (rr < 1e-6) continue;
    const k = 1 + bump(Math.atan2(z, x), y / h + 0.5, x, y, z);
    pos.setXYZ(i, x * k, y, z * k);
  }
  g.computeVertexNormals();
  return g;
}

const DOUBLE = { side: THREE.DoubleSide };

// ---------------------------------------------------------------- carrot
// The root is a tapered tube with lumps, its rings painted and bumped in; the leafy top is a
// fan of stems carrying lobed, cupped leaflets.
function leafletShape(len, wid, lobes, seed) {
  const r = rng(seed);
  const s = new THREE.Shape();
  const N = 90;
  const side = (sign) => {
    const pts = [];
    for (let i = 0; i <= N; i++) {
      const u = i / N;
      let w = wid * Math.pow(Math.sin(Math.PI * Math.min(1, u * 1.08)), 0.75) * (1 - 0.35 * u);
      w *= 1 + 0.32 * Math.sin(lobes * Math.PI * u + r() * 0.15) ** 2 - 0.16;
      w += wid * 0.06 * Math.sin(u * 46 + sign);
      pts.push([u * len, Math.max(w, 0) * sign]);
    }
    return pts;
  };
  const right = side(1), left = side(-1).reverse();
  s.moveTo(0, 0);
  for (const [x, y] of right) s.lineTo(x, y);
  for (const [x, y] of left) s.lineTo(x, y);
  return s;
}

function leaflet(len, wid, cup, curl, mat, seed) {
  const g = new THREE.ShapeGeometry(leafletShape(len, wid, 3, seed), 6);
  const pos = g.attributes.position;
  const n = makeNoise(seed);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i);
    const u = x / len;
    const z = cup * (y / wid) ** 2 * wid - curl * u * u * len + 0.02 * len * n(x * 9, y * 9);
    pos.setZ(i, z);
  }
  g.computeVertexNormals();
  return new THREE.Mesh(g, mat);
}

function carrotLeaves(rand, crown, leafK = 1, fan = 0, spreadK = 1) {
  const g = new THREE.Group();
  const stemMat = new THREE.MeshPhysicalMaterial({ color: col('#6FA43A'), roughness: 0.45, clearcoat: 0.3, ...DOUBLE });
  const greens = ['#3F8F2A', '#4C9C30', '#5AAA38', '#468F2C', '#3A8526'];
  const STEMS = 9;
  for (let s = 0; s < STEMS; s++) {
    const spread = (s / (STEMS - 1) - 0.5) * 1.5 * spreadK + fan + (rand() - 0.5) * 0.18; // fan across, left to right
    const depth = (rand() - 0.5) * 0.9;
    const len = 1.25 + rand() * 0.55 - Math.abs(spread) * 0.25;
    const dir = new THREE.Vector3(Math.sin(spread), Math.cos(spread), depth * 0.5).normalize();
    const bend = new THREE.Vector3(Math.sin(spread) * 0.35, -0.1, depth * 0.2);
    const p0 = crown.clone();
    const p1 = p0.clone().addScaledVector(dir, len * 0.45);
    const p2 = p0.clone().addScaledVector(dir, len).add(bend);
    const curve = new THREE.QuadraticBezierCurve3(p0, p1, p2);
    g.add(new THREE.Mesh(sweep(curve, (t) => 0.034 * (1 - 0.6 * t) + 0.004, 40, 12), stemMat));
    const mat = new THREE.MeshPhysicalMaterial({ color: col(greens[s % greens.length]), roughness: 0.48, clearcoat: 0.35, clearcoatRoughness: 0.4, sheen: 0.4, sheenColor: col('#B9E58A'), ...DOUBLE });
    // pairs of leaflets along the stem's outer half, and one at its end
    const at = [0.42, 0.6, 0.78, 1.0];
    at.forEach((t, k) => {
      const P = curve.getPointAt(t);
      const T = curve.getTangentAt(t);
      const size = (0.42 + 0.22 * t + rand() * 0.08) * leafK;
      const pairs = t === 1 ? [0] : [-1, 1];
      for (const side of pairs) {
        const lf = leaflet(size, size * 0.34, 0.35, 0.12, mat, Math.floor(rand() * 1e6));
        const holder = new THREE.Group();
        holder.add(lf);
        holder.position.copy(P);
        // point the leaf's length along the stem, swung out to its side
        const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(1, 0, 0), T);
        holder.quaternion.copy(q);
        holder.rotateZ(side * deg(48 + rand() * 18));
        holder.rotateX(deg((rand() - 0.5) * 70));
        g.add(holder);
      }
    });
  }
  return g;
}

export function carrot(p) {
  const L = 3.3, R = 0.56;
  const noise = makeNoise(11);
  const rand = rng(23);
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, L / 2, 0),
    new THREE.Vector3(0.04, L / 6, 0.01),
    new THREE.Vector3(0.01, -L / 6, 0.03),
    new THREE.Vector3(-0.07, -L / 2, 0),
  ]);
  const radius = (t, a) => {
    const crown = Math.pow(Math.sin((Math.PI / 2) * Math.min(1, t / 0.075)), 0.45);
    let r = R * crown * Math.pow(1 - t, 0.82) + 0.006 * (1 - t);
    r *= 1 + 0.045 * fbm(noise, Math.cos(a) * 1.2, Math.sin(a) * 1.2, t * 7, 3);
    return r;
  };
  // rings round the root: short dark grooves, painted and bumped
  const rings = Array.from({ length: 34 }, () => ({ t: 0.06 + rand() * 0.88, v: rand(), span: 0.12 + rand() * 0.3, w: 0.6 + rand() * 0.8 }));
  const drawRings = (x, w, h, stroke) => {
    for (const g of rings) {
      x.strokeStyle = stroke(g);
      x.lineWidth = 3 + g.w * 4;
      x.lineCap = 'round';
      const cx = g.t * w;
      for (const off of [-1, 0, 1]) {
        x.beginPath();
        const y0 = (g.v + off) * h, y1 = y0 + g.span * h;
        x.moveTo(cx, y0);
        x.quadraticCurveTo(cx + 6, (y0 + y1) / 2, cx - 2, y1);
        x.stroke();
      }
    }
  };
  const map = canvasTexture(2048, 512, (x, w, h) => {
    const n2 = makeNoise(4);
    const top = rgb('#C95E14'), body = rgb('#EE7A1A'), tip = rgb('#F39343');
    paint(x, w, h, (u, v) => {
      let c = u < 0.08 ? mixRGB(top, body, smooth(0, 0.08, u)) : mixRGB(body, tip, smooth(0.55, 1, u));
      const s = 0.07 * fbm(n2, u * 30, v * 6, 0, 3) + 0.05 * n2(u * 4, v * 40);
      return c.map((k) => Math.min(255, Math.max(0, k * (1 + s))));
    });
    drawRings(x, w, h, () => 'rgba(150, 62, 8, 0.55)');
    // fine pale streaks along the root
    x.strokeStyle = 'rgba(255, 196, 130, 0.18)';
    x.lineWidth = 2;
    for (let i = 0; i < 70; i++) {
      const y = rand() * h, x0 = rand() * w, len = 60 + rand() * 260;
      x.beginPath();
      x.moveTo(x0, y);
      x.lineTo(x0 + len, y + (rand() - 0.5) * 10);
      x.stroke();
    }
  });
  const bumpMap = canvasTexture(2048, 512, (x, w, h) => {
    x.fillStyle = '#808080';
    x.fillRect(0, 0, w, h);
    drawRings(x, w, h, () => 'rgba(20, 20, 20, 0.8)');
  }, false);
  const root = new THREE.Mesh(
    sweep(curve, radius, 280, 128),
    new THREE.MeshPhysicalMaterial({ map, bumpMap, bumpScale: 2.2, roughness: 0.42, clearcoat: 0.55, clearcoatRoughness: 0.3, ...DOUBLE })
  );
  const g = new THREE.Group();
  g.add(root);
  // a pale green ring where the leaves come out
  const crownMat = new THREE.MeshPhysicalMaterial({ color: col('#8DB04A'), roughness: 0.5, clearcoat: 0.3 });
  const cap = new THREE.Mesh(new THREE.SphereGeometry(0.15, 32, 16, 0, TAU, 0, Math.PI / 2), crownMat);
  cap.position.set(0, L / 2 - 0.01, 0);
  cap.scale.y = 0.45;
  g.add(cap);
  // top=<k> scales the leaves about the crown: 1 is a full bunch, about 0.6 a trimmed one;
  // leaf=<k> makes each leaflet bigger, for a fuller bunch on short stems; fan=<deg> swings the
  // bunch to one side (negative: to the left) and spread=<k> opens or closes it.
  if (p.leaves !== '0') {
    const top = carrotLeaves(rand, new THREE.Vector3(0, 0, 0), Number(p.leaf || 1), deg(Number(p.fan || 0)), Number(p.spread || 1));
    top.position.set(0, L / 2 - 0.02, 0);
    top.scale.setScalar(Number(p.top || 1));
    g.add(top);
  }
  return pose(g, p);
}

// ---------------------------------------------------------------- banana
// A curved five-sided tube, thick in the middle, narrowing to a woody stem at one end and a
// dark nub at the other; green near the stem, a few brown freckles, the ridges a shade darker.
export function banana(p) {
  const bendDeg = Number(p.bend || 78);
  const Rc = 2.4, A = deg(bendDeg);
  const pts = [];
  for (let i = 0; i <= 24; i++) {
    const a = -A / 2 + (A * i) / 24;
    pts.push(new THREE.Vector3(Math.sin(a) * Rc, -Math.cos(a) * Rc, 0));
  }
  const curve = new THREE.CatmullRomCurve3(pts);
  const noise = makeNoise(7);
  // fat=<k> makes the fruit thicker (1 is a slim banana)
  const Rmax = 0.42 * Number(p.fat || 1);
  // t 0: the stem end, t 1: the blossom end
  const body = (t) => {
    const neck = smooth(0.0, 0.3, t);
    const end = Math.pow(Math.max(0, 1 - Math.pow(Math.max(0, (t - 0.78) / 0.22), 2)), 0.5);
    return Rmax * (0.18 + 0.82 * neck) * end * (1 - 0.08 * t);
  };
  const radius = (t, a) => {
    const ridge = 1 - 0.07 * Math.pow(Math.abs(Math.cos((5 * a) / 2)), 0.6);
    return body(t) * ridge * (1 + 0.012 * noise(t * 20, Math.cos(a), Math.sin(a)));
  };
  const rand = rng(9);
  const map = canvasTexture(2048, 512, (x, w, h) => {
    const n2 = makeNoise(3);
    const green = rgb('#93A63A'), yellow = rgb('#F6C823'), deep = rgb('#E8AE12'), brown = rgb('#4A3214');
    paint(x, w, h, (u, v) => {
      let c = mixRGB(green, yellow, smooth(0.04, 0.28, u));
      c = mixRGB(c, deep, 0.35 * smooth(0.3, 0.9, u) * (0.5 + 0.5 * n2(u * 8, v * 3)));
      // the ridges run darker along the fruit
      const ridge = Math.pow(Math.abs(Math.cos((5 * v * TAU) / 2)), 8);
      c = c.map((k) => k * (1 - 0.1 * ridge));
      c = mixRGB(c, brown, smooth(0.93, 0.985, u));
      const s = 0.05 * fbm(n2, u * 40, v * 10, 0, 3);
      return c.map((k) => Math.min(255, Math.max(0, k * (1 + s))));
    });
    // sugar freckles
    for (let i = 0; i < 55; i++) {
      const u = 0.2 + rand() * 0.7, v = rand();
      x.fillStyle = `rgba(95, 60, 18, ${0.25 + rand() * 0.35})`;
      x.beginPath();
      x.ellipse(u * w, v * h, 2 + rand() * 4, 1.5 + rand() * 3, 0, 0, TAU);
      x.fill();
    }
  });
  const peel = new THREE.MeshPhysicalMaterial({ map, roughness: 0.38, clearcoat: 0.6, clearcoatRoughness: 0.25, ...DOUBLE });
  const g = new THREE.Group();
  g.add(new THREE.Mesh(sweep(curve, radius, 260, 120), peel));
  // the stem: a short woody stalk continuing the curve past t 0, cut flat
  const t0 = curve.getPointAt(0), d0 = curve.getTangentAt(0).negate();
  const stemCurve = new THREE.LineCurve3(t0.clone().addScaledVector(d0, -0.05), t0.clone().addScaledVector(d0, 0.42));
  const stemMat = new THREE.MeshPhysicalMaterial({ color: col('#7C7A2E'), roughness: 0.6, clearcoat: 0.2, ...DOUBLE });
  const stemR = (t, a) => (0.105 - 0.025 * t) * (1 - 0.08 * Math.abs(Math.cos((5 * a) / 2)));
  g.add(new THREE.Mesh(sweep(stemCurve, stemR, 12, 40), stemMat));
  const cut = new THREE.Mesh(new THREE.CircleGeometry(0.08, 30), new THREE.MeshPhysicalMaterial({ color: col('#5B4A23'), roughness: 0.8, ...DOUBLE }));
  cut.position.copy(t0.clone().addScaledVector(d0, 0.42));
  cut.lookAt(cut.position.clone().add(d0));
  g.add(cut);
  // the dark nub at the blossom end
  const t1 = curve.getPointAt(1), d1 = curve.getTangentAt(1);
  const nub = new THREE.Mesh(new THREE.SphereGeometry(0.075, 24, 16), new THREE.MeshPhysicalMaterial({ color: col('#2E2010'), roughness: 0.6 }));
  nub.position.copy(t1.clone().addScaledVector(d1, -0.02));
  nub.scale.set(1, 1, 1);
  g.add(nub);
  return pose(g, p);
}

// ---------------------------------------------------------------- drumstick
export function drumstick(p) {
  const g = new THREE.Group();
  const noise = makeNoise(31);
  // meat: a round bulb tapering to the bone, roasted skin with bumps
  const meatR = (t) => {
    // t 0 the round end of the bulb, 1 where the bone comes out: a long teardrop
    if (t < 0.36) return 0.56 * Math.sqrt(Math.max(0, 1 - Math.pow((0.36 - t) / 0.36, 2)));
    return 0.56 - 0.43 * Math.pow(smooth(0.36, 1, t), 0.85);
  };
  const meatGeo = lathe(meatR, 2.2, 160, 128, (a, t, x, y, z) => 0.035 * fbm(noise, x * 3, y * 3, z * 3, 3) * smooth(0.0, 0.1, t) * (1 - smooth(0.85, 1, t)));
  const map = canvasTexture(1024, 1024, (x, w, h) => {
    const n2 = makeNoise(8);
    const dark = rgb('#7A3A12'), mid = rgb('#B9661F'), light = rgb('#DB933F');
    paint(x, w, h, (u, v) => {
      // an even golden roast, browner in small crisp patches
      const f = 0.6 * fbm(n2, u * 26, v * 20, 0, 4) + 0.4 * n2(u * 70, v * 60);
      let c = mixRGB(light, mid, smooth(-0.3, 0.15, f));
      c = mixRGB(c, dark, smooth(0.22, 0.5, f) * 0.75);
      // paler where the skin pulls back toward the bone
      c = mixRGB(c, rgb('#E2B07A'), smooth(0.82, 0.97, v) * 0.55);
      return c;
    });
  });
  const bumpMap = canvasTexture(512, 512, (x, w, h) => {
    const n3 = makeNoise(12);
    paint(x, w, h, (u, v) => {
      const k = 128 + 110 * fbm(n3, u * 30, v * 30, 0, 4);
      return [k, k, k];
    });
  }, false);
  const meat = new THREE.Mesh(meatGeo, new THREE.MeshPhysicalMaterial({ map, bumpMap, bumpScale: 3, roughness: 0.38, clearcoat: 0.75, clearcoatRoughness: 0.25 }));
  g.add(meat);
  // the bone: a shaft and a knuckle of two knobs
  const boneMat = new THREE.MeshPhysicalMaterial({ color: col('#F1E7D3'), roughness: 0.45, clearcoat: 0.4, sheen: 0.3, sheenColor: col('#FFF6E6') });
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.12, 0.8, 40), boneMat);
  shaft.position.y = 1.1 + 0.25;
  g.add(shaft);
  for (const sx of [-1, 1]) {
    const knob = new THREE.Mesh(new THREE.SphereGeometry(0.15, 40, 24), boneMat);
    knob.position.set(sx * 0.1, 1.77, 0);
    knob.scale.set(1, 0.9, 0.85);
    g.add(knob);
  }
  return pose(g, p);
}

// ---------------------------------------------------------------- broccoli
export function broccoli(p) {
  const g = new THREE.Group();
  const rand = rng(41);
  const stalkMat = new THREE.MeshPhysicalMaterial({ color: col('#9CC25E'), roughness: 0.45, clearcoat: 0.35 });
  const stalk = new THREE.Mesh(sweep(new THREE.LineCurve3(new THREE.Vector3(0, -0.62, 0), new THREE.Vector3(0, 0.1, 0)), (t) => 0.19 + 0.07 * t, 20, 40), stalkMat);
  g.add(stalk);
  const cut = new THREE.Mesh(new THREE.CircleGeometry(0.19, 40), new THREE.MeshPhysicalMaterial({ color: col('#D3E3A6'), roughness: 0.6, ...DOUBLE }));
  cut.position.y = -0.62;
  cut.rotation.x = Math.PI / 2;
  g.add(cut);
  // instance colours tint a white material bud by bud
  const budMat = new THREE.MeshPhysicalMaterial({ color: col('#FFFFFF'), roughness: 0.55, clearcoat: 0.25, clearcoatRoughness: 0.5 });
  const budGeo = new THREE.SphereGeometry(1, 10, 8);
  const florets = [[0, 0.62, 0, 0.62], [-0.5, 0.42, 0.12, 0.45], [0.5, 0.45, 0.05, 0.47], [-0.22, 0.48, 0.42, 0.42], [0.25, 0.4, 0.4, 0.42], [0.05, 0.5, -0.4, 0.44]];
  const count = 2600;
  const buds = new THREE.InstancedMesh(budGeo, budMat, count);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), v = new THREE.Vector3();
  const cA = col('#2F6B24'), cB = col('#4C8A32'), cC = col('#25591D'), tmp = new THREE.Color();
  let k = 0;
  for (const [fx, fy, fz, fr] of florets) {
    // a branch from the stalk to the floret
    const branch = new THREE.QuadraticBezierCurve3(new THREE.Vector3(0, 0.05, 0), new THREE.Vector3(fx * 0.4, 0.2, fz * 0.4), new THREE.Vector3(fx, fy - fr * 0.4, fz));
    g.add(new THREE.Mesh(sweep(branch, (t) => 0.11 - 0.04 * t, 16, 20), stalkMat));
    const per = Math.floor(count / florets.length);
    for (let i = 0; i < per && k < count; i++, k++) {
      // points on the floret's dome, packed toward its top
      const u = rand(), w = rand();
      const theta = u * TAU, phi = Math.acos(1 - w * 1.15);
      v.set(Math.sin(phi) * Math.cos(theta), Math.cos(phi), Math.sin(phi) * Math.sin(theta));
      const r = fr * (0.92 + 0.08 * rand());
      const bs = fr * (0.06 + 0.05 * rand());
      m4.compose(new THREE.Vector3(fx + v.x * r, fy + v.y * r * 0.8, fz + v.z * r), q.identity(), s.set(bs, bs, bs));
      buds.setMatrixAt(k, m4);
      tmp.copy(cA).lerp(rand() < 0.5 ? cB : cC, rand());
      buds.setColorAt(k, tmp);
    }
  }
  buds.count = k;
  g.add(buds);
  return pose(g, p);
}

// ---------------------------------------------------------------- egg
export function egg(p) {
  const r = (t) => {
    const y = t * 2 - 1;
    return 0.74 * Math.sqrt(Math.max(0, 1 - y * y)) * (1 - 0.14 * y);
  };
  const map = canvasTexture(512, 512, (x, w, h) => {
    const n2 = makeNoise(5);
    const base = rgb(p.brown === '1' ? '#D7A273' : '#F4EEE4');
    paint(x, w, h, (u, v) => {
      const s = 0.035 * fbm(n2, u * 20, v * 20, 0, 4);
      return base.map((k) => Math.min(255, k * (1 + s)));
    });
  });
  const mesh = new THREE.Mesh(lathe(r, 2, 120, 96), new THREE.MeshPhysicalMaterial({ map, roughness: 0.5, clearcoat: 0.35, clearcoatRoughness: 0.4, sheen: 0.3, sheenColor: col('#FFFFFF') }));
  return pose(mesh, p);
}

// ---------------------------------------------------------------- tomato
export function tomato(p) {
  const g = new THREE.Group();
  const n = makeNoise(17);
  const geo = new THREE.SphereGeometry(1, 128, 96);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const a = Math.atan2(z, x);
    // soft lobes toward the top, a dip where the stem sits, a flatter base
    const lobe = 1 - 0.035 * (1 - Math.cos(5 * a)) * smooth(-0.2, 0.9, y);
    const dip = 1 - 0.18 * Math.exp(-((1 - y) * (1 - y)) / 0.02);
    const k = lobe * (1 + 0.01 * n(x * 4, y * 4, z * 4));
    pos.setXYZ(i, x * k, y * 0.84 * dip, z * k);
  }
  geo.computeVertexNormals();
  const map = canvasTexture(1024, 512, (x, w, h) => {
    const n2 = makeNoise(2);
    paint(x, w, h, (u, v) => {
      let c = mixRGB(rgb('#C8200F'), rgb('#E1371C'), 0.5 + 0.5 * fbm(n2, u * 6, v * 6, 0, 3));
      c = mixRGB(c, rgb('#E6762E'), 0.35 * smooth(0.0, 0.12, 0.12 - v)); // a warmer shoulder by the stem
      return c;
    });
  });
  g.add(new THREE.Mesh(geo, new THREE.MeshPhysicalMaterial({ map, roughness: 0.22, clearcoat: 1, clearcoatRoughness: 0.1 })));
  const green = new THREE.MeshPhysicalMaterial({ color: col('#3F7F26'), roughness: 0.5, clearcoat: 0.3, ...DOUBLE });
  for (let i = 0; i < 5; i++) {
    const sep = leaflet(0.52, 0.11, 0.2, -0.25, green, 100 + i);
    const h = new THREE.Group();
    h.add(sep);
    h.position.set(0, 0.8, 0);
    h.rotation.y = (i / 5) * TAU + 0.3;
    h.rotateZ(deg(-12));
    g.add(h);
  }
  const stem = new THREE.Mesh(sweep(new THREE.QuadraticBezierCurve3(new THREE.Vector3(0, 0.76, 0), new THREE.Vector3(0, 0.98, 0), new THREE.Vector3(0.08, 1.05, 0)), () => 0.05, 12, 16), green);
  g.add(stem);
  return pose(g, p);
}

// ---------------------------------------------------------------- mushroom
export function mushroom(p) {
  const g = new THREE.Group();
  const n = makeNoise(51);
  const capR = (t) => 1.0 * Math.pow(Math.sin((Math.PI / 2) * (1 - t)), 0.55);
  const capGeo = lathe(capR, 0.75, 80, 96, (a, t, x, y, z) => 0.02 * n(x * 3, y * 3, z * 3));
  const map = canvasTexture(512, 512, (x, w, h) => {
    const n2 = makeNoise(6);
    paint(x, w, h, (u, v) => {
      let c = mixRGB(rgb('#C49470'), rgb('#7A4B2C'), smooth(0.0, 0.7, v));
      return c.map((k) => k * (1 + 0.08 * fbm(n2, u * 20, v * 12, 0, 3)));
    });
  });
  const cap = new THREE.Mesh(capGeo, new THREE.MeshPhysicalMaterial({ map, roughness: 0.45, clearcoat: 0.4, ...DOUBLE }));
  cap.position.y = 0.55;
  g.add(cap);
  const under = new THREE.Mesh(new THREE.CircleGeometry(0.98, 64), new THREE.MeshPhysicalMaterial({ color: col('#D9C3A5'), roughness: 0.8, ...DOUBLE }));
  under.rotation.x = Math.PI / 2;
  under.position.y = 0.18;
  g.add(under);
  const stem = new THREE.Mesh(lathe((t) => 0.3 + 0.05 * (1 - t) * (1 - t), 0.8, 20, 48), new THREE.MeshPhysicalMaterial({ color: col('#EFE4D2'), roughness: 0.55, clearcoat: 0.2 }));
  stem.position.y = -0.2;
  g.add(stem);
  return pose(g, p);
}

// ---------------------------------------------------------------- pea pod
export function peapod(p) {
  const g = new THREE.Group();
  const curve = new THREE.QuadraticBezierCurve3(new THREE.Vector3(-1.2, 0, 0), new THREE.Vector3(0, 0.35, 0), new THREE.Vector3(1.2, 0, 0));
  const radius = (t, a) => {
    const ends = Math.pow(Math.sin(Math.PI * t), 0.6);
    const peas = 1 + 0.16 * Math.pow(Math.abs(Math.sin(t * Math.PI * 6)), 0.7) * smooth(0.06, 0.2, t) * smooth(0.06, 0.2, 1 - t);
    const flat = 1 / Math.sqrt(Math.cos(a) ** 2 / 1 + Math.sin(a) ** 2 / 0.55);
    return 0.27 * ends * peas * flat;
  };
  const mat = new THREE.MeshPhysicalMaterial({ color: col('#5FAE34'), roughness: 0.32, clearcoat: 0.7, clearcoatRoughness: 0.2, sheen: 0.3, sheenColor: col('#CFF2A0'), ...DOUBLE });
  g.add(new THREE.Mesh(sweep(curve, radius, 200, 64), mat));
  const stem = new THREE.Mesh(sweep(new THREE.QuadraticBezierCurve3(new THREE.Vector3(-1.18, 0.0, 0), new THREE.Vector3(-1.35, 0.06, 0), new THREE.Vector3(-1.45, 0.2, 0)), () => 0.04, 12, 12), new THREE.MeshPhysicalMaterial({ color: col('#4E8C2A'), roughness: 0.5 }));
  g.add(stem);
  return pose(g, p);
}

// ---------------------------------------------------------------- skillet
// Cast iron: a lathed pan with a rolled rim, a long handle with a hanging hole, dark and only
// softly shiny, with a fine grain bumped in.
export function skillet(p) {
  const g = new THREE.Group();
  const prof = [
    [0, -0.05], [0.95, -0.05], [1.02, -0.03], [1.06, 0.03], [1.1, 0.16], [1.14, 0.29], [1.17, 0.34], [1.18, 0.37],
    [1.16, 0.395], [1.12, 0.39], [1.09, 0.35], [1.06, 0.25], [1.02, 0.12], [0.98, 0.05], [0.92, 0.035], [0, 0.035],
  ].map(([x, y]) => new THREE.Vector2(x, y));
  const grain = canvasTexture(1024, 1024, (x, w, h) => {
    const n2 = makeNoise(77);
    paint(x, w, h, (u, v) => {
      const k = 128 + 70 * n2(u * 180, v * 180) + 40 * n2(u * 40, v * 40);
      return [k, k, k];
    });
  }, false);
  const iron = new THREE.MeshPhysicalMaterial({ color: col('#2A2A2C'), metalness: 0.55, roughness: 0.42, clearcoat: 0.25, clearcoatRoughness: 0.5, bumpMap: grain, bumpScale: 1.2 });
  const body = new THREE.Mesh(new THREE.LatheGeometry(prof, 160), iron);
  g.add(body);
  // the handle: a flat bar with rounded ends and a hole, rising a little from the rim
  const hs = new THREE.Shape();
  const Lh = 1.55, w0 = 0.15, w1 = 0.12;
  hs.moveTo(0, -w0);
  hs.lineTo(Lh - w1, -w1);
  hs.absarc(Lh - w1, 0, w1, -Math.PI / 2, Math.PI / 2, false);
  hs.lineTo(0, w0);
  hs.lineTo(0, -w0);
  const hole = new THREE.Path();
  hole.absellipse(Lh - 0.2, 0, 0.09, 0.045, 0, TAU, false, 0);
  hs.holes.push(hole);
  const handleGeo = new THREE.ExtrudeGeometry(hs, { depth: 0.07, bevelEnabled: true, bevelThickness: 0.025, bevelSize: 0.025, bevelSegments: 6, curveSegments: 48 });
  const handle = new THREE.Mesh(handleGeo, iron);
  handle.rotation.x = -Math.PI / 2;
  handle.rotation.z = 0; // along +x
  handle.position.set(1.05, 0.33, 0.0);
  const tilt = new THREE.Group();
  tilt.add(handle);
  tilt.rotation.z = deg(10);
  g.add(tilt);
  // a little lip opposite the handle
  return pose(g, p, { tilt: 55, turn: 0 });
}

// ---------------------------------------------------------------- small fridge
export function minifridge(p) {
  const g = new THREE.Group();
  const W = 1, H = 1.9, D = 0.8;
  const enamel = new THREE.MeshPhysicalMaterial({ color: col('#F6F5F1'), roughness: 0.22, clearcoat: 1, clearcoatRoughness: 0.1 });
  const body = new THREE.Mesh(new RoundedBoxGeometry(W, H, D, 8, 0.12), enamel);
  g.add(body);
  // the door gap and the freezer's: thin dark grooves on the front
  const groove = new THREE.MeshPhysicalMaterial({ color: col('#9C9C98'), roughness: 0.6 });
  const split = new THREE.Mesh(new RoundedBoxGeometry(W * 0.94, 0.018, 0.02, 2, 0.008), groove);
  split.position.set(0, H * 0.18, D / 2 + 0.002);
  g.add(split);
  const chrome = new THREE.MeshPhysicalMaterial({ color: col('#D8DBDF'), metalness: 1, roughness: 0.18 });
  for (const [y, h] of [[H * 0.34, 0.34], [-H * 0.05, 0.62]]) {
    const bar = new THREE.Mesh(new RoundedBoxGeometry(0.06, h, 0.07, 4, 0.03), chrome);
    bar.position.set(W * 0.36, y, D / 2 + 0.06);
    g.add(bar);
    for (const dy of [-h / 2 + 0.04, h / 2 - 0.04]) {
      const post = new THREE.Mesh(new RoundedBoxGeometry(0.05, 0.05, 0.06, 3, 0.02), chrome);
      post.position.set(W * 0.36, y + dy, D / 2 + 0.03);
      g.add(post);
    }
  }
  // feet
  for (const sx of [-1, 1]) {
    const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.05, 20), new THREE.MeshPhysicalMaterial({ color: col('#3A3A3A'), roughness: 0.5 }));
    foot.position.set(sx * W * 0.38, -H / 2 - 0.02, D * 0.3);
    g.add(foot);
  }
  return pose(g, p, { turn: -28, tilt: 8 });
}
