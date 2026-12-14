// Gildpop's gallery art, modelled in code with three.js:
//   ornateframe  a gilt picture frame round an empty (see-through) opening, seen straight on, so a
//                painting set under it in a template shows through. style=baroque (carved shells at
//                the corners and the middles, a row of beads, leaf tips and fluting) or classic (a
//                smooth gilt moulding); finish=gold|antique; ratio= the opening's width over its
//                height (0.75 unless given); wide= the moulding's width as a share of the opening's
//                width (0.22 for baroque, 0.17 for classic)
//   modernframe  a slim gallery frame round an empty opening: finish=white|black|oak|walnut|plum|
//                sage|navy|gold, or color= any hex; mat=1 adds a white mat inside it; ratio= and wide= as
//                above (0.09 unless given); view=corner looks at its lower right corner from the
//                side, close up, for a frame picker's tiles
// Render them with lift=0, so the camera looks straight at the wall, and a narrow lens (fov=12).
import * as THREE from 'three';

const deg = THREE.MathUtils.degToRad;
const col = (h) => new THREE.Color(h);
const hex = (v, d) => (v ? (v.startsWith('#') ? v : '#' + v) : d);
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const frac = (v) => v - Math.floor(v);

/**
 * A frame as rectangles lofted one inside the next: each profile point (u across the moulding,
 * 0 at the outer edge and 1 at the opening; h its height) is a rectangle inset by u * P, so the
 * corners are mitred for free. `strips` are runs of profile points; strips share no vertices, so
 * a step between them stays sharp. Each side is its own mesh, so the mitres stay sharp too.
 * carve(x, y, t, u) raises the surface (world x and y, t along the side from its middle, all in
 * units of P), tint(x, y, t, u, dz) gives a colour factor, and uv(t, u) a texture place.
 */
function loftFrame({ ox, oy, P, strips, step, carve, tint, material, uvScale = 1, rings = 6 }) {
  const group = new THREE.Group();
  const sides = [
    // [corner A at (sx, sy) * (a, b), corner B, the unit vector along the side, the world axis t follows]
    { a: [-1, 1], b: [1, 1] },
    { a: [1, 1], b: [1, -1] },
    { a: [1, -1], b: [-1, -1] },
    { a: [-1, -1], b: [-1, 1] },
  ];
  for (const side of sides) {
    const pos = [], nor = [], colr = [], uvs = [], idx = [];
    let base = 0;
    for (const strip of strips) {
      // subdivide the strip's polyline into rings
      const pts = [];
      for (let k = 0; k < strip.length - 1; k++) {
        const [u0, h0] = strip[k], [u1, h1] = strip[k + 1];
        const n = Math.max(1, Math.ceil((Math.hypot(u1 - u0, h1 - h0) * P) / (step * (strip.coarse ? 4 : 1))));
        for (let s = 0; s < n; s++) pts.push([u0 + ((u1 - u0) * s) / n, h0 + ((h1 - h0) * s) / n]);
      }
      pts.push(strip[strip.length - 1]);
      const outerLen = 2 * Math.max(ox, oy) + 2 * P;
      const M = Math.ceil(outerLen / step);
      for (const [u, h] of pts) {
        const a = ox + P - u * P, b = oy + P - u * P;
        const A = [side.a[0] * a, side.a[1] * b], B = [side.b[0] * a, side.b[1] * b];
        const len = Math.hypot(B[0] - A[0], B[1] - A[1]);
        const dir = [(B[0] - A[0]) / len, (B[1] - A[1]) / len];
        for (let j = 0; j <= M; j++) {
          const f = j / M;
          const x = A[0] + (B[0] - A[0]) * f, y = A[1] + (B[1] - A[1]) * f;
          const t = (f - 0.5) * len;
          const dz = carve && !strip.plain ? carve(x / P, y / P, t / P, u) : 0;
          pos.push(x, y, h * P + dz * P);
          const c = tint ? tint(x / P, y / P, t / P, u, dz) : 1;
          colr.push(c, c, c);
          uvs.push((t / P) * uvScale * (dir[0] !== 0 ? 1 : 1), u);
        }
      }
      const rows = pts.length, cols = M + 1;
      for (let r = 0; r < rows - 1; r++) {
        for (let c = 0; c < cols - 1; c++) {
          const i0 = base + r * cols + c, i1 = i0 + 1, i2 = i0 + cols, i3 = i2 + 1;
          idx.push(i0, i2, i1, i1, i2, i3);
        }
      }
      base += rows * cols;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colr, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    // the winding depends on the side's direction; flip faces whose normals point into the wall
    const n = geo.attributes.normal;
    let zsum = 0;
    for (let i = 0; i < n.count; i++) zsum += n.getZ(i);
    if (zsum < 0) {
      const ix = geo.index.array;
      for (let i = 0; i < ix.length; i += 3) { const t = ix[i + 1]; ix[i + 1] = ix[i + 2]; ix[i + 2] = t; }
      geo.computeVertexNormals();
    }
    group.add(new THREE.Mesh(geo, material));
  }
  return group;
}

// ---------------------------------------------------------------- carved ornaments (units of P)
// A pointed leaf across a band: a in -1..1 along the band's repeat, b in 0..1 across it.
function leaf(a, b, height) {
  if (b <= 0 || b >= 1) return 0;
  const w = 0.9 * Math.pow(Math.sin(Math.PI * Math.min(1, b * 1.1)), 0.55) * (1 - 0.55 * b);
  if (Math.abs(a) >= w) return 0;
  const body = Math.sqrt(1 - (a / w) ** 2) * (0.35 + 0.65 * Math.sin(Math.PI * b));
  const vein = 0.28 * Math.exp(-((a / 0.09) ** 2)) * Math.sin(Math.PI * b);
  return height * Math.max(0, body - vein);
}

// A scallop shell opening along `axis` (a unit vector) from a hinge at (cx, cy), radius R.
function shell(x, y, cx, cy, axis, R, height, ribs = 11) {
  const dx = x - cx, dy = y - cy;
  const r = Math.hypot(dx, dy);
  if (r > R) return 0;
  const along = dx * axis[0] + dy * axis[1], across = -dx * axis[1] + dy * axis[0];
  const ang = Math.atan2(across, along);
  const spread = deg(78);
  // the hinge knob
  const knob = 0.55 * height * Math.max(0, 1 - (r / (R * 0.22)) ** 2);
  if (Math.abs(ang) > spread) return knob;
  const q = r / R;
  const dome = Math.sqrt(Math.max(0, 1 - q * q)) * (0.25 + 0.75 * smooth(0, 0.25, q));
  const rib = 0.72 + 0.28 * Math.cos((ang / spread) * Math.PI * (ribs / 2));
  // a scalloped rim: the ribs end in round lobes
  const lobe = Math.cos((ang / spread) * Math.PI * (ribs / 2));
  const rim = q > 0.82 + 0.1 * lobe ? 0 : 1;
  const edge = 1 - smooth(0.7, 1, Math.abs(ang) / spread);
  return Math.max(knob, height * dome * rib * rim * (0.6 + 0.4 * edge));
}

// A C-scroll: a ridge along an arc, curling in at its end.
function scroll(x, y, cx, cy, R, a0, a1, height, width) {
  const dx = x - cx, dy = y - cy;
  const r = Math.hypot(dx, dy);
  let a = Math.atan2(dy, dx);
  // find the arc angle in [a0, a1]
  const lo = Math.min(a0, a1), hi = Math.max(a0, a1);
  while (a < lo) a += Math.PI * 2;
  while (a > hi + Math.PI) a -= Math.PI * 2;
  if (a < lo || a > hi) return 0;
  const f = (a - lo) / (hi - lo);
  const rr = R * (1 - 0.35 * f); // the curl tightens
  const d = Math.abs(r - rr);
  if (d > width) return 0;
  return height * Math.sqrt(1 - (d / width) ** 2) * (0.6 + 0.4 * Math.sin(Math.PI * f));
}

// A dark studio with a big softbox overhead, a warm strip on the left and a cooler one on the
// right, for metal to reflect: gilt only reads as gilt with dark and bright in its reflections.
function studioEnv() {
  const env = new THREE.Scene();
  const room = new THREE.Mesh(new THREE.SphereGeometry(20, 32, 16), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.32, 0.29, 0.25), side: THREE.BackSide }));
  env.add(room);
  const panel = (w, h, rgb, k, pos, look) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(...rgb).multiplyScalar(k), side: THREE.DoubleSide }));
    m.position.set(...pos);
    m.lookAt(...look);
    env.add(m);
  };
  panel(14, 7, [1, 0.97, 0.92], 6.5, [-2, 9, 7], [0, 0, 0]);
  panel(3, 12, [1, 0.88, 0.7], 3.6, [-11, 1, 4], [0, 0, 0]);
  panel(2.4, 10, [0.85, 0.9, 1], 2.0, [11, 0, 5], [0, 0, 0]);
  panel(18, 6, [1, 0.82, 0.6], 1.1, [0, -9, 4], [0, 0, 0]);
  // a broad softbox behind the camera: what the faces that look at the viewer reflect
  panel(13, 10, [1, 0.94, 0.84], 4.2, [1, 1.5, 14], [0, 0, 0]);
  return env;
}

// An acanthus leaf lying on the frame, from a base point along `dir` (unit), in units of P:
// scalloped edges, a midrib groove and side veins, and a tip that curls a little to one side.
function acanthus(x, y, bx, by, dir, L, W, H, bend = 0.25) {
  const dx = x - bx, dy = y - by;
  const s = dx * dir[0] + dy * dir[1];
  if (s < 0 || s > L) return 0;
  const n = -dx * dir[1] + dy * dir[0];
  const q = s / L;
  const c = bend * W * q * q;
  let w = W * Math.pow(Math.sin(Math.PI * Math.min(1, q * 1.08)), 0.65) * (1 - 0.3 * q);
  w *= 0.82 + 0.18 * Math.cos(2 * Math.PI * q * 4.5);
  const m = n - c;
  if (Math.abs(m) >= w) return 0;
  const across = m / w;
  let h = Math.sqrt(1 - across * across) * (0.45 + 0.55 * Math.sin(Math.PI * Math.min(1, q * 1.15)));
  h -= 0.35 * Math.exp(-((across / 0.1) ** 2)) * (1 - q);
  h -= 0.12 * Math.pow(Math.max(0, Math.cos(Math.PI * 7 * (q + 0.6 * Math.abs(across)))), 6) * (1 - Math.abs(across));
  return H * Math.max(0, h);
}

const GOLD = {
  gold: { color: '#F2C56A', rough: 0.22, cavity: 0.6, deep: '#6E3F10' },
  antique: { color: '#DDA94C', rough: 0.3, cavity: 0.85, deep: '#3E2208' },
};

export function ornateframe(p) {
  const style = p.style || 'baroque';
  const finish = GOLD[p.finish] || GOLD[style === 'baroque' ? 'antique' : 'gold'];
  const ratio = Number(p.ratio || 0.75);
  const ow = 3, oh = ow / ratio;
  const P = ow * Number(p.wide || (style === 'baroque' ? 0.22 : 0.17));
  const ox = ow / 2, oy = oh / 2;
  const step = Number(p.step || (style === 'baroque' ? 0.0062 : 0.012));
  // the outer corner, in units of P, for ornaments placed by world position
  const X = (ox + P) / P, Y = (oy + P) / P;

  let strips, carve = null;
  if (style === 'baroque') {
    strips = [
      Object.assign([[0, 0], [0, 0.44]], { plain: true, coarse: true }),
      // outer roll with leaf tips
      [[0, 0.44], ...Array.from({ length: 12 }, (_, i) => { const u = (0.3 * (i + 1)) / 12; return [u, 0.44 + 0.2 * Math.sin((Math.PI * u) / 0.3)]; })],
      // a fillet, the bead row, then the hollow with its fluting
      [[0.3, 0.44], [0.33, 0.4], [0.36, 0.41], [0.44, 0.41], [0.47, 0.39], ...Array.from({ length: 10 }, (_, i) => { const u = 0.47 + (0.23 * (i + 1)) / 10; return [u, 0.39 - 0.11 * Math.sin((Math.PI * (u - 0.47)) / 0.23)]; })],
      // the inner ogee with small leaves, and the sight edge
      [[0.7, 0.39], ...Array.from({ length: 9 }, (_, i) => { const u = 0.7 + (0.18 * (i + 1)) / 9; return [u, 0.39 + 0.1 * Math.sin((Math.PI * 0.5 * (u - 0.7)) / 0.18)]; }), [0.91, 0.47], [0.94, 0.43], [0.95, 0.36]],
      Object.assign([[0.95, 0.36], [1, 0.36], [1, 0.05]], { plain: true }),
    ];
    carve = (x, y, t, u) => {
      let dz = 0;
      // gadrooning: slanted ridges round the outer roll
      if (u > 0.012 && u < 0.29) {
        const per = 0.13, k = (u - 0.012) / 0.278;
        const ph = frac((t + 0.55 * (u - 0.15)) / per);
        dz += 0.045 * Math.pow(Math.sin(Math.PI * ph), 0.7) * Math.pow(Math.sin(Math.PI * k), 0.6);
      }
      // beads
      if (u > 0.355 && u < 0.445) {
        const per = 0.085;
        const a = (frac(t / per + 0.5) - 0.5) * per, b = u - 0.4;
        const r2 = a * a + b * b, rb = 0.036;
        if (r2 < rb * rb) dz += 1.15 * Math.sqrt(rb * rb - r2);
      }
      // a fine fluting in the hollow
      if (u > 0.47 && u < 0.7) dz += 0.006 * Math.sin((2 * Math.PI * t) / 0.04) * Math.sin((Math.PI * (u - 0.47)) / 0.23);
      // leaf and tongue on the ogee
      if (u > 0.71 && u < 0.885) {
        const a = (frac(t / 0.15 + 0.5) - 0.5) * 2;
        dz += leaf(a, (u - 0.71) / 0.175, 0.035);
      }
      // the carved corners and middles: a shell, with acanthus leaves running along the rails
      let orn = 0;
      for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
        const cx = sx * (X - 0.5), cy = sy * (Y - 0.5);
        orn = Math.max(orn, shell(x, y, cx, cy, [sx / Math.SQRT2, sy / Math.SQRT2], 0.52, 0.3, 13));
        orn = Math.max(orn, acanthus(x, y, sx * (X - 0.78), sy * (Y - 0.2), [-sx, 0], 1.05, 0.15, 0.2, sy * 0.3));
        orn = Math.max(orn, acanthus(x, y, sx * (X - 0.2), sy * (Y - 0.78), [0, -sy], 1.05, 0.15, 0.2, -sx * 0.3));
        orn = Math.max(orn, acanthus(x, y, sx * (X - 0.66), sy * (Y - 0.66), [-sx / Math.SQRT2, -sy / Math.SQRT2], 0.42, 0.12, 0.14, 0));
      }
      for (const [cx, cy, ax] of [[0, Y - 0.26, [0, 1]], [0, -(Y - 0.26), [0, -1]], [X - 0.26, 0, [1, 0]], [-(X - 0.26), 0, [-1, 0]]]) {
        orn = Math.max(orn, shell(x, y, cx, cy, ax, 0.4, 0.22, 11));
        const along = [ax[1], -ax[0]];
        for (const sgn of [-1, 1]) {
          const bx = cx + sgn * along[0] * 0.3 - ax[0] * 0.02, by = cy + sgn * along[1] * 0.3 - ax[1] * 0.02;
          orn = Math.max(orn, acanthus(x, y, bx, by, [sgn * along[0], sgn * along[1]], 0.85, 0.13, 0.17, 0.25 * sgn));
        }
      }
      return orn > 0 ? Math.max(dz, orn + 0.35 * dz) : dz;
    };
  } else {
    strips = [
      Object.assign([[0, 0], [0, 0.5]], { plain: true, coarse: true }),
      [[0, 0.5], ...Array.from({ length: 16 }, (_, i) => { const u = (0.42 * (i + 1)) / 16; return [u, 0.5 + 0.22 * Math.sin((Math.PI * u) / 0.42)]; })],
      [[0.42, 0.5], [0.45, 0.46], ...Array.from({ length: 10 }, (_, i) => { const u = 0.45 + (0.33 * (i + 1)) / 10; return [u, 0.46 - 0.12 * Math.sin((Math.PI * (u - 0.45)) / 0.33)]; })],
      [[0.78, 0.46], ...Array.from({ length: 8 }, (_, i) => { const u = 0.78 + (0.16 * (i + 1)) / 8; return [u, 0.46 + 0.1 * Math.sin((Math.PI * (u - 0.78)) / 0.16)]; }), [0.96, 0.43], [0.97, 0.38]],
      Object.assign([[0.97, 0.38], [1, 0.38], [1, 0.05]], { plain: true }),
    ];
    // a fine bead along the top of the roll catches the light
    carve = (x, y, t, u) => {
      let dz = 0;
      if (u > 0.4 && u < 0.47) {
        const per = 0.06, a = (frac(t / per + 0.5) - 0.5) * per, b = u - 0.435, rb = 0.026;
        const r2 = a * a + b * b;
        if (r2 < rb * rb) dz += Math.sqrt(rb * rb - r2);
      }
      return dz;
    };
  }

  // gilding: recesses darker, worn high points brighter, a little warm variation
  const deep = col(finish.deep), bright = col(finish.color);
  const tint = (x, y, t, u, dz) => {
    if (!carve) return 1;
    const lapAt = (e) => (carve(x + e, y, t + e, u) + carve(x - e, y, t - e, u) + carve(x, y + e, t, u + e) + carve(x, y - e, t, u - e)) / 4 - dz;
    const cav = clamp(lapAt(0.01) * 60 + lapAt(0.05) * 9);
    const hollow = u > 0.47 && u < 0.7 ? 0.16 : 0;
    return clamp(1 - finish.cavity * cav - hollow + 0.06 * Math.sin(t * 3.1 + u * 7), 0.12, 1.1);
  };
  const mat = new THREE.MeshPhysicalMaterial({
    color: bright, metalness: 1, roughness: finish.rough, vertexColors: true,
    clearcoat: 0.25, clearcoatRoughness: 0.3,
  });
  // vertex colour darkens toward a warm brown rather than grey
  mat.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <color_fragment>',
      `#include <color_fragment>\n diffuseColor.rgb = mix(vec3(${deep.r.toFixed(3)}, ${deep.g.toFixed(3)}, ${deep.b.toFixed(3)}), diffuseColor.rgb, smoothstep(0.2, 1.0, vColor.r));`
    );
  };
  const g = loftFrame({ ox, oy, P, strips, step, carve, tint, material: mat });
  g.userData.envScene = studioEnv();
  return g;
}

// ---------------------------------------------------------------- modern frames
const FINISHES = {
  white: { color: '#F3F1EC', rough: 0.62 },
  black: { color: '#1A1A1D', rough: 0.4, clearcoat: 0.25 },
  oak: { color: '#D9AE76', rough: 0.55, grain: ['#C4935A', '#E8C595', '#B57F47'] },
  walnut: { color: '#6A4630', rough: 0.5, grain: ['#553522', '#7E5638', '#432818'] },
  plum: { color: '#7A4A5E', rough: 0.42, clearcoat: 0.3 },
  sage: { color: '#9DB09A', rough: 0.55 },
  navy: { color: '#26365C', rough: 0.42, clearcoat: 0.3 },
  gold: { color: '#E6BC62', rough: 0.24, metal: true },
};

function grainTexture(colors, seed = 3) {
  let s = seed;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const c = document.createElement('canvas');
  c.width = 2048;
  c.height = 256;
  const x = c.getContext('2d');
  x.fillStyle = colors[0];
  x.fillRect(0, 0, c.width, c.height);
  for (let i = 0; i < 420; i++) {
    const y = rnd() * c.height, w = 0.6 + rnd() * 2.6, amp = 2 + rnd() * 6, k = 0.002 + rnd() * 0.006, ph = rnd() * 6;
    x.strokeStyle = colors[1 + (i % 2)];
    x.globalAlpha = 0.18 + rnd() * 0.35;
    x.lineWidth = w;
    x.beginPath();
    for (let X = 0; X <= c.width; X += 16) {
      const Y = y + amp * Math.sin(X * k + ph) + 2 * Math.sin(X * k * 5.3 + ph * 2);
      if (X === 0) x.moveTo(X, Y);
      else x.lineTo(X, Y);
    }
    x.stroke();
  }
  // a few pores
  x.globalAlpha = 0.25;
  for (let i = 0; i < 2600; i++) {
    x.fillStyle = colors[2];
    x.fillRect(rnd() * c.width, rnd() * c.height, 3 + rnd() * 5, 1);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}

export function modernframe(p) {
  const f = p.color ? { color: hex(p.color), rough: 0.45 } : FINISHES[p.finish || 'white'] || FINISHES.white;
  const ratio = Number(p.ratio || 0.75);
  const ow = 3, oh = ow / ratio;
  const P = ow * Number(p.wide || 0.09);
  const ox = ow / 2, oy = oh / 2;
  const step = 0.02;
  // a square-edged moulding with soft arrises, and a deep rebate
  const strips = [
    Object.assign([[0, 0], [0, 0.95]], { coarse: true }),
    [[0, 0.95], [0.02, 1.02], [0.06, 1.05], [0.94, 1.05], [0.98, 1.02], [1, 0.95]],
    Object.assign([[1, 0.95], [1, 0.2]], { coarse: true }),
  ];
  const opts = { color: col(f.color), roughness: f.rough, clearcoat: f.clearcoat || 0, clearcoatRoughness: 0.35, metalness: f.metal ? 1 : 0 };
  if (f.grain) {
    opts.map = grainTexture(f.grain);
    opts.map.repeat.set(0.18, 1);
    opts.color = col('#FFFFFF');
  }
  const mat = new THREE.MeshPhysicalMaterial(opts);
  const g = new THREE.Group();
  g.add(loftFrame({ ox, oy, P, strips, step, material: mat }));
  if (p.mat === '1' || p.mat === 1) {
    // a white mat with a bevelled window, sitting in the rebate
    const M = ow * 0.13;
    const matMat = new THREE.MeshPhysicalMaterial({ color: col('#FFFFFF'), roughness: 0.9, emissive: col('#5A5854') });
    const core = new THREE.MeshPhysicalMaterial({ color: col('#FFFFFF'), roughness: 0.9, emissive: col('#707070') });
    const mstrips = [
      Object.assign([[0, 0.2], [0.92, 0.2]], { coarse: true }),
      [[0.92, 0.2], [1, 0.12]],
    ];
    const matGroup = loftFrame({ ox: ox - M, oy: oy - M, P: M, strips: mstrips.slice(0, 1), step: 0.03, material: matMat });
    const bevel = loftFrame({ ox: ox - M, oy: oy - M, P: M, strips: mstrips.slice(1), step: 0.03, material: core });
    g.add(matGroup, bevel);
  }
  // metal reflects the studio, as the gilt frames do
  if (f.metal) g.userData.envScene = studioEnv();
  if (p.view === 'corner') {
    // look at the lower right corner from below and to the side, close up
    g.userData.view = {
      fov: 30,
      from: new THREE.Vector3(ox + P * 3.2, -oy - P * 2.6, P * 7.5),
      at: new THREE.Vector3(ox + P * 0.15, -oy + P * 0.35, P * 0.5),
      up: new THREE.Vector3(0, 1, 0),
      near: 0.05,
      far: 100,
    };
  }
  return g;
}

// ---------------------------------------------------------------- still lifes, for paint.js to paint
//   stilllife  subject=oranges: blood oranges, two halves cut open and a whole one with leaves, on
//              linen before a dusty teal wall; subject=tulips: tulips in a blue glazed jug on a
//              wooden table before an ochre wall. Opaque, with its own camera; render with full=1.
function tex(w, h, draw, srgb = true) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}
function seeded(seed) {
  let s = seed >>> 0 || 1;
  return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
}

// a soft shadow lying on the table under something
function contactShadow(rx, rz, alpha = 0.5) {
  const t = tex(256, 256, (g, w, h) => {
    const grd = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
    grd.addColorStop(0, `rgba(20,14,10,${alpha})`);
    grd.addColorStop(0.55, `rgba(20,14,10,${alpha * 0.45})`);
    grd.addColorStop(1, 'rgba(20,14,10,0)');
    g.fillStyle = grd;
    g.fillRect(0, 0, w, h);
  });
  const m = new THREE.Mesh(new THREE.PlaneGeometry(rx * 2, rz * 2), new THREE.MeshBasicMaterial({ map: t, transparent: true, depthWrite: false }));
  m.rotation.x = -Math.PI / 2;
  return m;
}

function orangeSkin(seed) {
  const rnd = seeded(seed);
  const color = tex(1024, 512, (g, w, h) => {
    g.fillStyle = '#E8661F';
    g.fillRect(0, 0, w, h);
    for (let i = 0; i < 60; i++) {
      const x = rnd() * w, y = rnd() * h, r = 40 + rnd() * 140;
      const grd = g.createRadialGradient(x, y, 0, x, y, r);
      grd.addColorStop(0, rnd() < 0.5 ? 'rgba(178,40,24,0.55)' : 'rgba(245,140,48,0.5)');
      grd.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = grd;
      g.fillRect(x - r, y - r, r * 2, r * 2);
    }
  });
  const bump = tex(1024, 512, (g, w, h) => {
    g.fillStyle = '#808080';
    g.fillRect(0, 0, w, h);
    for (let i = 0; i < 9000; i++) {
      const v = Math.floor(rnd() * 80);
      g.fillStyle = `rgb(${v},${v},${v})`;
      g.beginPath();
      g.arc(rnd() * w, rnd() * h, 1.5 + rnd() * 2.5, 0, Math.PI * 2);
      g.fill();
    }
  }, false);
  return new THREE.MeshPhysicalMaterial({ map: color, bumpMap: bump, bumpScale: 1.2, roughness: 0.45, clearcoat: 0.35, clearcoatRoughness: 0.4 });
}

// the cut face of a blood orange: rind, pith, ten mottled segments with membranes and juice sacs
function orangeFace(seed) {
  const rnd = seeded(seed);
  return tex(1024, 1024, (g, w, h) => {
    const cx = w / 2, cy = h / 2, R = w / 2;
    g.fillStyle = '#E2601E'; g.beginPath(); g.arc(cx, cy, R, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#F2DDBB'; g.beginPath(); g.arc(cx, cy, R * 0.955, 0, Math.PI * 2); g.fill();
    const n = 10, rs = R * 0.9;
    const cuts = [0];
    for (let i = 1; i < n; i++) cuts.push((i + (rnd() - 0.5) * 0.5) / n);
    cuts.push(1);
    for (let i = 0; i < n; i++) {
      const a0 = cuts[i] * Math.PI * 2 + 0.016, a1 = cuts[i + 1] * Math.PI * 2 - 0.016;
      const grd = g.createRadialGradient(cx, cy, R * 0.06, cx, cy, rs);
      const deep = rnd() < 0.5;
      grd.addColorStop(0, deep ? '#7E0A20' : '#9E1428');
      grd.addColorStop(0.55, deep ? '#B01730' : '#C8302F');
      grd.addColorStop(1, rnd() < 0.6 ? '#E2572B' : '#C9283A');
      g.fillStyle = grd;
      g.beginPath();
      g.moveTo(cx + Math.cos(a0) * R * 0.07, cy + Math.sin(a0) * R * 0.07);
      g.arc(cx, cy, rs, a0, a1);
      g.lineTo(cx + Math.cos(a1) * R * 0.07, cy + Math.sin(a1) * R * 0.07);
      g.closePath();
      g.fill();
      // juice sacs: short radial strokes, lighter and darker
      g.save();
      g.clip();
      for (let k = 0; k < 420; k++) {
        const a = a0 + rnd() * (a1 - a0), r = R * (0.1 + rnd() * 0.75);
        const x = cx + Math.cos(a) * r, y = cy + Math.sin(a) * r;
        g.strokeStyle = rnd() < 0.5 ? 'rgba(255,150,120,0.35)' : 'rgba(80,0,20,0.35)';
        g.lineWidth = 2 + rnd() * 3;
        g.beginPath();
        g.moveTo(x, y);
        g.lineTo(x + Math.cos(a) * (10 + rnd() * 18), y + Math.sin(a) * (10 + rnd() * 18));
        g.stroke();
      }
      g.restore();
    }
    g.fillStyle = '#F3E2CC';
    g.beginPath(); g.ellipse(cx, cy, R * 0.07, R * 0.05, 0.4, 0, Math.PI * 2); g.fill();
  });
}

function orangeHalf(r, seed) {
  const g = new THREE.Group();
  const dome = new THREE.Mesh(new THREE.SphereGeometry(r, 128, 64, 0, Math.PI * 2, 0, Math.PI / 2), orangeSkin(seed));
  dome.rotation.x = Math.PI; // dome down, the cut up
  const face = new THREE.Mesh(new THREE.CircleGeometry(r * 0.995, 128), new THREE.MeshPhysicalMaterial({ map: orangeFace(seed + 11), roughness: 0.55, clearcoat: 0.25, clearcoatRoughness: 0.35 }));
  face.rotation.x = -Math.PI / 2;
  face.position.y = 0.001;
  g.add(dome, face);
  return g;
}

function leafMesh(len, wid, color = '#2F5B2C', curl = 0.22) {
  // a subdivided strip pinched to a leaf outline, arched along its length and folded at its rib
  const geo = new THREE.PlaneGeometry(len, 2, 80, 16);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i) + len / 2, v = pos.getY(i) / 2; // x 0..len, v -1..1 across
    const q = x / len;
    const half = wid * Math.pow(Math.sin(Math.PI * Math.min(1, q * 1.02)), 0.8) * (1 - 0.25 * q);
    const y = v * half;
    const z = curl * len * Math.sin(Math.PI * q) * (1 - 0.3 * q) + 0.45 * Math.abs(y) - 0.15 * y * y / (wid + 1e-6);
    pos.setXYZ(i, x, y, z);
  }
  geo.computeVertexNormals();
  const ribTex = tex(512, 64, (g, w, h) => {
    g.fillStyle = color; g.fillRect(0, 0, w, h);
    g.fillStyle = 'rgba(200,230,150,0.35)'; g.fillRect(0, h / 2 - 2, w, 4);
  });
  return new THREE.Mesh(geo, new THREE.MeshPhysicalMaterial({ map: ribTex, roughness: 0.28, clearcoat: 0.8, clearcoatRoughness: 0.2, side: THREE.DoubleSide }));
}

function oranges() {
  const g = new THREE.Group();
  const wall = new THREE.Mesh(new THREE.PlaneGeometry(30, 16), new THREE.MeshStandardMaterial({
    map: tex(64, 512, (x, w, h) => { const grd = x.createLinearGradient(0, 0, 0, h); grd.addColorStop(0, '#4F6E6C'); grd.addColorStop(1, '#86A39E'); x.fillStyle = grd; x.fillRect(0, 0, w, h); }),
    roughness: 1,
  }));
  wall.position.set(0, 5, -3.2);
  const linen = new THREE.Mesh(new THREE.PlaneGeometry(30, 14), new THREE.MeshStandardMaterial({ color: col('#E6DCCB'), roughness: 0.95 }));
  linen.rotation.x = -Math.PI / 2;
  linen.position.set(0, 0, 3.6);
  g.add(wall, linen);
  // the whole orange at the back, with two leaves
  const whole = new THREE.Mesh(new THREE.SphereGeometry(0.95, 128, 96), orangeSkin(5));
  whole.scale.set(1, 0.93, 1);
  whole.position.set(-0.85, 0.86, -0.75);
  const sh1 = contactShadow(1.2, 0.8, 0.55);
  sh1.position.set(-0.62, 0.003, -0.55);
  const l1 = leafMesh(1.5, 0.34, '#2C5729');
  l1.position.set(-0.75, 1.66, -0.8);
  l1.rotation.set(-0.35, 0.5, 0.35);
  const l2 = leafMesh(1.25, 0.3, '#3B6A33');
  l2.position.set(-0.9, 1.6, -0.72);
  l2.rotation.set(-0.15, 2.5, 0.45);
  // two halves in front, cut faces turned toward the viewer
  const h1 = orangeHalf(0.86, 21);
  h1.position.set(0.66, 0.86, 0.3);
  h1.rotation.set(deg(34), deg(-16), deg(5));
  const sh2 = contactShadow(1.05, 0.62, 0.5);
  sh2.position.set(0.86, 0.003, 0.52);
  const h2 = orangeHalf(0.78, 33);
  h2.position.set(-0.55, 0.78, 1.05);
  h2.rotation.set(deg(40), deg(22), deg(-8));
  const sh3 = contactShadow(0.95, 0.56, 0.5);
  sh3.position.set(-0.38, 0.003, 1.12);
  g.add(sh1, sh2, sh3, whole, l1, l2, h1, h2);
  g.userData.view = { fov: 33, from: new THREE.Vector3(0.15, 3.4, 6.4), at: new THREE.Vector3(0.02, 0.7, 0.15), up: new THREE.Vector3(0, 1, 0), near: 0.1, far: 60 };
  return g;
}

export function stilllife(p) {
  const subject = p.subject || 'oranges';
  if (subject === 'oranges') return oranges(p);
  throw new Error('no still life ' + subject);
}
