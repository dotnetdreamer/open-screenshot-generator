// Hmmwise's study props, modelled in code with three.js:
//   brain   a glossy rose-red brain: two folded hemispheres with a gap between them, a ridged
//           cerebellum and the stem (color= the ridges, deep= the grooves, seed= the fold pattern,
//           folds= how close the folds run, 4.2 unless given; more is closer)
//   flask   a potion bottle (an onion-shaped bowl, a short wide neck with a thick lip, a big cork)
//           of blue glass, its lower part full of magenta liquid with bubbles in it (liquid= its
//           colour, glass= the glass tint, level= the liquid's top, -0.5 to 0.4)
// Both take turn= (degrees about the upright), tilt= (top toward the viewer) and angle= (in the
// picture), applied in that order. The folds and the bubbles come from seeded noise, so a render
// of a scene is the same picture every time.
import * as THREE from 'three';

const deg = THREE.MathUtils.degToRad;
const col = (h) => new THREE.Color(h);
const hex = (v, d) => (v ? (v.startsWith('#') ? v : '#' + v) : d);
const clamp01 = (t) => Math.min(1, Math.max(0, t));
const smooth = (a, b, x) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

// polynomial smooth minimum: like Math.min, but rounded over a width of k where a and b meet
const smin = (a, b, k) => {
  const h = clamp01(0.5 + (0.5 * (b - a)) / k);
  return b + (a - b) * h - k * h * (1 - h);
};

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

// Smooth 3D gradient noise in about -1 to 1. Gradient noise (not value noise) crosses zero along
// even, winding lines, which is what the folds are cut along.
function makeNoise(seed) {
  const r = rng(seed);
  const p = [...Array(256).keys()];
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [p[i], p[j]] = [p[j], p[i]];
  }
  const perm = new Uint8Array(512);
  for (let i = 0; i < 512; i++) perm[i] = p[i & 255];
  // 256 random unit gradients
  const G = new Float32Array(768);
  for (let i = 0; i < 256; i++) {
    const z = r() * 2 - 1, a = r() * Math.PI * 2, s = Math.sqrt(1 - z * z);
    G[i * 3] = s * Math.cos(a);
    G[i * 3 + 1] = s * Math.sin(a);
    G[i * 3 + 2] = z;
  }
  const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);
  const lerp = (a, b, t) => a + (b - a) * t;
  return (x, y, z) => {
    const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
    const xf = x - xi, yf = y - yi, zf = z - zi;
    const dot = (dx, dy, dz) => {
      const h = perm[(perm[(perm[(xi + dx) & 255] + ((yi + dy) & 255)) & 255] + ((zi + dz) & 255)) & 255] * 3;
      return G[h] * (xf - dx) + G[h + 1] * (yf - dy) + G[h + 2] * (zf - dz);
    };
    const u = fade(xf), v = fade(yf), w = fade(zf);
    return 1.6 * lerp(
      lerp(lerp(dot(0, 0, 0), dot(1, 0, 0), u), lerp(dot(0, 1, 0), dot(1, 1, 0), u), v),
      lerp(lerp(dot(0, 0, 1), dot(1, 0, 1), u), lerp(dot(0, 1, 1), dot(1, 1, 1), u), v),
      w
    );
  };
}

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

// ---------------------------------------------------------------- brain
// The brain's own frame: x to its right, y up, z to its front.
export function brain(p) {
  const seed = Number(p.seed || 7);
  const folds = Number(p.folds || 4.2);
  const ridge = col(hex(p.color, '#CC5F64'));
  const groove = col(hex(p.deep, '#7A1018'));
  const warp = [makeNoise(seed + 1), makeNoise(seed + 2), makeNoise(seed + 3)];
  const fold = makeNoise(seed);
  const g = new THREE.Group();

  const material = new THREE.MeshPhysicalMaterial({
    vertexColors: true, roughness: 0.34, clearcoat: 0.75, clearcoatRoughness: 0.22,
    sheen: 0.45, sheenRoughness: 0.5, sheenColor: col('#FFD6E0'),
  });

  // Folds: the grooves run along the lines where either of two warped noise fields crosses zero,
  // so they wind and branch into one another, and the surface rises in a rounded ridge with
  // the distance from the nearest groove (a field's value over the length of its gradient).
  // Returns the depth: 0 on a ridge's crest, 1 at the bottom of a groove.
  const fold2 = makeNoise(seed + 9);
  const fold3 = makeNoise(seed + 13);
  const W = 0.036; // half a ridge's width, in the brain's units
  const groove01 = (x, y, z, f) => {
    const q = 0.16;
    const wx = x + q * warp[0](x * 1.3, y * 1.3, z * 1.3);
    const wy = y + q * warp[1](x * 1.3, y * 1.3, z * 1.3);
    const wz = z + q * warp[2](x * 1.3, y * 1.3, z * 1.3);
    const e = 0.003;
    const dist = (n, k, o) => {
      const v = n(wx * k + o, wy * k, wz * k);
      const gx = (n((wx + e) * k + o, wy * k, wz * k) - v) / e;
      const gy = (n(wx * k + o, (wy + e) * k, wz * k) - v) / e;
      const gz = (n(wx * k + o, wy * k, (wz + e) * k) - v) / e;
      return Math.abs(v) / (Math.hypot(gx, gy, gz) + 1e-3);
    };
    // A third field cuts the odd wide patch the first two leave. The three distances meet in a
    // soft minimum: a hard one leaves a sharp crease along the middle of a ridge.
    const d = smin(smin(dist(fold, f, 0), dist(fold2, f * 1.12, 3.7), 0.4 * W), dist(fold3, f * 0.9, 8.1) * 1.25, 0.4 * W);
    // a ridge's shoulders round over into its top, which is level where it is wider than usual
    const s = clamp01(d / W);
    return (1 - s) * (1 - s);
  };

  // one hemisphere, the right one; the left is its mirror image with the folds taken elsewhere
  // in the noise, so the two halves do not match fold for fold
  const hemisphere = (side) => {
    // fine enough that a groove's walls take several rows of points each
    const geo = new THREE.SphereGeometry(1, 900, 600);
    const pos = geo.attributes.position;
    const colors = new Float32Array(pos.count * 3);
    const c = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      const sx = pos.getX(i), sy = pos.getY(i), sz = pos.getZ(i);
      // the inner face is nearly flat, against the gap down the middle
      let x = sx >= 0 ? 0.47 * sx : -0.4 * Math.pow(-sx, 0.22);
      let y = sy >= 0 ? 0.8 * sy : 0.52 * sy;
      let z = 1.0 * sz;
      // lower and narrower toward the front, highest a little behind the middle
      y *= 1 - 0.16 * smooth(0.1, 1, sz) * (sy > 0 ? 1 : 0.4);
      y *= 1 + 0.06 * Math.exp(-((sz + 0.25) ** 2) / 0.18) * (sy > 0 ? 1 : 0);
      if (sx > 0) x *= 1 - 0.18 * smooth(0.45, 1, sz);
      // the temporal lobe bulges down at the lower front of the outer side
      const temporal = smooth(0.05, 0.6, sx) * smooth(-0.05, -0.55, sy) * Math.exp(-((sz - 0.15) ** 2) / 0.22);
      y -= 0.16 * temporal;
      x += 0.04 * temporal;
      // a flatter base, where the cerebellum tucks under the back: what reaches below -0.42 is
      // squeezed to a quarter of its depth
      if (y < -0.42) y = -0.42 + 0.25 * (y + 0.42);
      // the lateral groove: from the front of the temporal lobe up and back along the side
      const along = sz - 0.55, up = sy + 0.02 - 0.45 * (0.55 - sz);
      const lateral = smooth(0.2, 0.75, sx) * Math.exp(-(up * up) / 0.004) * smooth(0.05, -0.75, along) * smooth(-1.1, -0.6, along);
      // the folds, deepest on the outside, fading out on the flat inner face
      const depth = groove01(x * side + (side < 0 ? 11.3 : 0), y, z, folds);
      // only the flat inner face, not the top of the dome beside the gap
      const inner = sx < 0 ? smooth(-0.5, -0.85, sx) : 0;
      const d = 0.045 * depth * (1 - 0.85 * inner) + 0.07 * lateral;
      // push in along the outward direction of the ellipsoid
      const nx = x / 0.47, ny = y / 0.8, nz = z;
      const nl = Math.hypot(nx, ny, nz) || 1;
      x -= (d * nx) / nl;
      y -= (d * ny) / nl;
      z -= (d * nz) / nl;
      // set off the middle so a clear gap runs between the halves
      pos.setXYZ(i, x + 0.455, y, z);
      // grooves are darker, so the folds read even where the light is flat
      const t = clamp01(Math.max(depth, lateral * 1.2));
      // the inner face is in the gap's shade, so the gap reads as a dark line between the halves
      c.copy(ridge).lerp(groove, Math.max(Math.pow(t, 0.8) * (1 - 0.6 * inner), 0.75 * inner));
      colors[i * 3] = c.r;
      colors[i * 3 + 1] = c.g;
      colors[i * 3 + 2] = c.b;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.computeVertexNormals();
    const m = new THREE.Mesh(geo, material);
    // the left half is the right one mirrored; three.js turns a mirrored mesh's faces round itself
    if (side < 0) m.scale.x = -1;
    return m;
  };
  g.add(hemisphere(1), hemisphere(-1));

  // the cerebellum: tucked under the back, with fine ridges running across it
  const cgeo = new THREE.SphereGeometry(1, 360, 240);
  const cpos = cgeo.attributes.position;
  const ccol = new Float32Array(cpos.count * 3);
  const cc = new THREE.Color();
  const cridge = ridge.clone().lerp(groove, 0.18);
  for (let i = 0; i < cpos.count; i++) {
    const sx = cpos.getX(i), sy = cpos.getY(i), sz = cpos.getZ(i);
    let x = 0.66 * sx, y = 0.27 * sy, z = 0.36 * sz;
    // two lobes with a notch between them at the back
    x *= 1 + 0.06 * Math.abs(sx);
    const notch = Math.exp(-(sx * sx) / 0.02) * smooth(0, -0.8, sz);
    z += 0.05 * notch;
    const rows = 0.5 + 0.5 * Math.cos(sy * 34 + 0.6 * Math.sin(sx * 4));
    const d = 0.016 * Math.pow(rows, 3);
    const nl = Math.hypot(x / 0.66, y / 0.27, z / 0.36) || 1;
    x -= (d * x) / 0.66 / nl;
    y -= (d * y) / 0.27 / nl;
    z -= (d * z) / 0.36 / nl;
    cpos.setXYZ(i, x, y - 0.5, z - 0.6);
    cc.copy(cridge).lerp(groove, Math.pow(rows, 2) * 0.8);
    ccol[i * 3] = cc.r;
    ccol[i * 3 + 1] = cc.g;
    ccol[i * 3 + 2] = cc.b;
  }
  cgeo.setAttribute('color', new THREE.BufferAttribute(ccol, 3));
  cgeo.computeVertexNormals();
  g.add(new THREE.Mesh(cgeo, material));

  // the stem, down and a little back from under the middle
  const stemCurve = new THREE.QuadraticBezierCurve3(new THREE.Vector3(0, -0.3, -0.12), new THREE.Vector3(0, -0.62, -0.2), new THREE.Vector3(0, -0.98, -0.32));
  const TS = 64, RS = 64;
  const stemGeo = new THREE.TubeGeometry(stemCurve, TS, 0.15, RS, false);
  const sp = stemGeo.attributes.position;
  const onCurve = new THREE.Vector3();
  for (let i = 0; i < sp.count; i++) {
    // narrower toward its foot: each ring is pulled toward its own point on the curve
    const t = Math.floor(i / (RS + 1)) / TS, k = 1 - 0.35 * t;
    stemCurve.getPointAt(t, onCurve);
    sp.setXYZ(i, onCurve.x + (sp.getX(i) - onCurve.x) * k, onCurve.y + (sp.getY(i) - onCurve.y) * k, onCurve.z + (sp.getZ(i) - onCurve.z) * k);
  }
  stemGeo.computeVertexNormals();
  const stemColors = new Float32Array(sp.count * 3);
  const stemC = ridge.clone().lerp(col('#FFFFFF'), 0.08);
  for (let i = 0; i < sp.count; i++) {
    stemColors[i * 3] = stemC.r;
    stemColors[i * 3 + 1] = stemC.g;
    stemColors[i * 3 + 2] = stemC.b;
  }
  stemGeo.setAttribute('color', new THREE.BufferAttribute(stemColors, 3));
  g.add(new THREE.Mesh(stemGeo, material));

  return pose(g, p, { turn: -38, tilt: 16, angle: 0 });
}

// ---------------------------------------------------------------- flask
export function flask(p) {
  const r = rng(Number(p.seed || 3));
  const level = Number(p.level ?? -0.15);
  const g = new THREE.Group();

  // The glass: a potion bottle's outline turned on a lathe, through points read off the
  // reference's bottle stood upright: a flattish base, widest a third of the way up, wider than
  // it is tall, round shoulders and a short neck. A thick glass collar rings the neck's top.
  const outline = [
    [0.0, -0.6], [0.4, -0.595], [0.54, -0.575], [0.61, -0.51], [0.64, -0.41], [0.645, -0.3],
    [0.635, -0.17], [0.6, -0.05], [0.55, 0.08], [0.41, 0.25], [0.31, 0.33], [0.28, 0.38], [0.27, 0.45],
  ].map(([x, y]) => new THREE.Vector2(x, y));
  const prof = new THREE.SplineCurve(outline).getPoints(140);
  const glassGeo = new THREE.LatheGeometry(prof, 160);
  const glassTint = col(hex(p.glass, '#3A5A9E'));
  // Glass on a clear canvas: the far side of the bottle is tinted blue and fairly solid, so the
  // empty top of the bottle reads as blue glass over whatever the picture lands on; the near side
  // is mostly clear face on, so the liquid keeps its colour, and solid toward the outline.
  const glassMat = (side, face, rim) => {
    const m = new THREE.MeshPhysicalMaterial({
      color: glassTint, roughness: 0.04, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.02,
      transparent: true, opacity: 1, side, depthWrite: false, envMapIntensity: 1.6,
    });
    // three.js shares a compiled shader between materials whose onBeforeCompile reads the same,
    // so each pair of alphas needs a key of its own, or every glass takes the first one's
    m.customProgramCacheKey = () => `glass-${face}-${rim}`;
    m.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <opaque_fragment>',
        `float fres = pow(1.0 - abs(dot(normalize(vViewPosition), normal)), 2.2);
         diffuseColor.a = mix(${face.toFixed(2)}, ${rim.toFixed(2)}, fres);
         #include <opaque_fragment>`
      );
    };
    return m;
  };
  const back = new THREE.Mesh(glassGeo, glassMat(THREE.BackSide, 0.8, 0.92));
  const front = new THREE.Mesh(glassGeo, glassMat(THREE.FrontSide, 0.08, 0.75));
  back.renderOrder = 1;
  front.renderOrder = 4;
  // the collar: a band of thick glass round the neck's top, a rounded rectangle turned on the
  // lathe, from the neck out to 0.36 and from 0.43 up to 0.66
  const collarProf = [];
  const ring = (cx, cy, a0, a1) => {
    for (let i = 0; i <= 8; i++) {
      const a = a0 + ((a1 - a0) * i) / 8;
      collarProf.push(new THREE.Vector2(cx + 0.05 * Math.cos(a), cy + 0.05 * Math.sin(a)));
    }
  };
  collarProf.push(new THREE.Vector2(0.27, 0.43));
  ring(0.31, 0.48, -Math.PI / 2, 0);
  ring(0.31, 0.61, 0, Math.PI / 2);
  collarProf.push(new THREE.Vector2(0.27, 0.66));
  const lipMat = glassMat(THREE.FrontSide, 0.45, 0.9);
  lipMat.color = col('#9DBBE8');
  const lip = new THREE.Mesh(new THREE.LatheGeometry(collarProf, 128), lipMat);
  lip.renderOrder = 6;
  // Highlights: the light's reflection as soft white strips on the left of the glass, one down
  // the neck and shoulder and a broader, fainter one down the bowl, as the reference draws them.
  const shine = (y0, y1, phi0, phi1, opacity) => {
    const pts = prof.filter((v) => v.y >= y0 && v.y <= y1).map((v) => new THREE.Vector2(v.x * 1.006, v.y));
    const m = new THREE.Mesh(new THREE.LatheGeometry(pts, 24, deg(phi0), deg(phi1 - phi0)),
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity, depthWrite: false, side: THREE.DoubleSide }));
    m.renderOrder = 7;
    return m;
  };
  g.add(shine(0.12, 0.44, -52, -40, 0.55), shine(-0.46, 0.04, -78, -52, 0.3));
  lip.renderOrder = 4;

  // the liquid: the bottle's inside (its outline drawn in a little) up to the level, flat on top
  const inside = prof.map((v) => new THREE.Vector2(Math.max(0, v.x - 0.035), v.y * 0.95 + 0.002));
  const radiusAt = (y) => {
    for (let i = 1; i < inside.length; i++) {
      const a = inside[i - 1], b = inside[i];
      if ((a.y - y) * (b.y - y) <= 0 && a.y !== b.y) return a.x + ((y - a.y) / (b.y - a.y)) * (b.x - a.x);
    }
    return 0;
  };
  const lprof = inside.filter((v) => v.y < level);
  lprof.push(new THREE.Vector2(radiusAt(level), level));
  const liquidColor = col(hex(p.liquid, '#6E1E3E'));
  const liquid = new THREE.Mesh(new THREE.LatheGeometry(lprof, 160), new THREE.MeshPhysicalMaterial({
    color: liquidColor, roughness: 0.12, clearcoat: 1, clearcoatRoughness: 0.08,
    emissive: liquidColor.clone().multiplyScalar(0.03), transparent: true, opacity: 0.97, depthWrite: false,
  }));
  liquid.renderOrder = 2;
  // The flat top faces the room's light, so a mirror finish turned it almost white: a satin one,
  // a little lighter than the sides, keeps it reading as the same liquid.
  const surface = new THREE.Mesh(new THREE.CircleGeometry(radiusAt(level), 160), new THREE.MeshPhysicalMaterial({
    color: liquidColor.clone().lerp(col('#E46AA8'), 0.35), roughness: 0.55, clearcoat: 0.2, clearcoatRoughness: 0.4,
    transparent: true, opacity: 0.97, depthWrite: false, side: THREE.DoubleSide,
  }));
  surface.rotation.x = -Math.PI / 2;
  surface.position.y = level;
  surface.renderOrder = 2;
  g.add(surface);
  g.add(back, liquid);

  // Bubbles: rings of light in the liquid, so they read as bubbles and not as dots, and a few
  // more fizzing up in the empty top of the bottle. They sit behind the liquid's front, so they
  // skip the depth test and draw over it; the front glass draws after them.
  const bubbleMat = new THREE.MeshPhysicalMaterial({ color: col('#F49AD0'), roughness: 0.05, clearcoat: 1, transparent: true, opacity: 0.75, depthWrite: false, depthTest: false });
  const bottom = inside[0].y;
  const addBubble = (y0, y1, br) => {
    let x, y, z, tries = 0;
    do {
      y = y0 + r() * (y1 - y0);
      const rad = radiusAt(y);
      x = (r() * 2 - 1) * rad;
      z = r() * rad;
      tries++;
    } while (tries < 200 && Math.hypot(x, z) > radiusAt(y) - br - 0.03);
    const b = new THREE.Mesh(new THREE.SphereGeometry(br, 24, 16), bubbleMat);
    b.position.set(x, y, z);
    b.renderOrder = 3;
    g.add(b);
  };
  for (let i = 0; i < 12; i++) addBubble(bottom + 0.06, level - 0.04, 0.016 + 0.032 * r() * r());
  for (let i = 0; i < 7; i++) addBubble(level + 0.08, 0.4, 0.02 + 0.02 * r());

  // the cork, a little wider at the top, with a pitted surface
  const corkGeo = new THREE.CylinderGeometry(0.265, 0.24, 0.44, 64, 16);
  const cn = makeNoise(41);
  const cpos = corkGeo.attributes.position;
  for (let i = 0; i < cpos.count; i++) {
    const x = cpos.getX(i), y = cpos.getY(i), z = cpos.getZ(i);
    const k = 1 + 0.012 * cn(x * 30, y * 30, z * 30);
    cpos.setXYZ(i, x * k, y, z * k);
  }
  corkGeo.computeVertexNormals();
  const corkTex = (() => {
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 256;
    const x = c.getContext('2d');
    x.fillStyle = '#B9814C';
    x.fillRect(0, 0, 512, 256);
    const rr = rng(77);
    for (let i = 0; i < 2600; i++) {
      const dark = rr() < 0.55;
      x.fillStyle = dark ? `rgba(110,64,30,${0.25 + 0.4 * rr()})` : `rgba(230,180,120,${0.2 + 0.3 * rr()})`;
      x.beginPath();
      x.ellipse(rr() * 512, rr() * 256, 1 + 3 * rr(), 1 + 2 * rr(), rr() * 3, 0, Math.PI * 2);
      x.fill();
    }
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  })();
  const cork = new THREE.Mesh(corkGeo, new THREE.MeshPhysicalMaterial({ map: corkTex, roughness: 0.85, sheen: 0.2 }));
  cork.position.y = 0.72;
  cork.renderOrder = 5;
  g.add(cork, front, lip);

  return pose(g, p, { turn: 0, tilt: 5, angle: 13 });
}
