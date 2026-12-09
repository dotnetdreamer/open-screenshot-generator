// Medical study props for the Medlark template, modelled in code with three.js:
//   stethoscope  chrome chest piece, rubber tube, metal ear tubes and soft ear tips
//                (tube= the tube, tips= the ear tips); render it with env=0.9 so the metal reflects
//   medshield    a pearly shield with a puffy cross on it (color=, cross=)
//   medplus      a puffy plus sign with a pearly sheen (color=)
//   puffyheart   an inflated heart (color=)
//   capsule      a two-tone pill (color= one half, other= the other half)
//   cloudring    the outline of a cloud as one soft tube (color=)
//   dna          a double helix with rungs (color= one strand, other= the other)
// Colours are hex, with or without the #.
import * as THREE from 'three';

const deg = THREE.MathUtils.degToRad;
const hex = (v, d) => (v ? (v.startsWith('#') ? v : '#' + v) : d);
const col = (h) => new THREE.Color(h);
const glossy = (color, o = {}) => new THREE.MeshPhysicalMaterial({ color: col(color), roughness: 0.28, clearcoat: 0.9, clearcoatRoughness: 0.15, ...o });
const metal = (o = {}) => new THREE.MeshPhysicalMaterial({ color: col('#E6EAF0'), metalness: 1, roughness: 0.17, ...o });
const puffy = (shape, depth, bevel, size = bevel * 0.9, segs = 12) =>
  new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelThickness: bevel, bevelSize: size, bevelSegments: segs, curveSegments: 96 });
const v3 = ([x, y, z]) => new THREE.Vector3(x, y, z);
const curveOf = (pts, closed = false) => new THREE.CatmullRomCurve3(pts.map(v3), closed, 'centripetal');

// ---------------------------------------------------------------- stethoscope
export function stethoscope(p) {
  const rubber = glossy(hex(p.tube, '#23262E'), { roughness: 0.34, clearcoat: 0.7, clearcoatRoughness: 0.18 });
  const soft = new THREE.MeshPhysicalMaterial({ color: col(hex(p.tips, '#5A6070')), roughness: 0.55, sheen: 0.5, sheenColor: col('#C9CEDA') });
  const steel = metal();
  const g = new THREE.Group();

  // the rubber tube: down from the yoke, round the bottom and up to the chest piece
  const main = curveOf([
    [-0.25, 0.34, 0], [-0.3, -0.05, 0.04], [-0.28, -0.55, 0.1], [-0.05, -1.0, 0.14], [0.38, -1.2, 0.14],
    [0.86, -1.06, 0.08], [1.14, -0.72, 0.03], [1.2, -0.3, 0], [1.15, 0.0, 0],
  ]);
  g.add(new THREE.Mesh(new THREE.TubeGeometry(main, 480, 0.088, 48, false), rubber));

  // the ear tubes, from the yoke up to the ear tips, which point at each other
  const ears = [
    [[-0.31, 0.42, 0], [-0.47, 0.74, 0.02], [-0.66, 1.16, 0.04], [-0.72, 1.48, 0.06], [-0.63, 1.72, 0.08], [-0.47, 1.83, 0.1]],
    [[-0.19, 0.42, 0], [-0.02, 0.74, -0.02], [0.16, 1.16, -0.04], [0.22, 1.48, -0.06], [0.13, 1.72, -0.08], [-0.03, 1.83, -0.1]],
  ];
  for (const pts of ears) {
    const c = curveOf(pts);
    g.add(new THREE.Mesh(new THREE.TubeGeometry(c, 240, 0.044, 28, false), steel));
    const end = c.getPoint(1), t = c.getTangent(1);
    const tip = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 32), soft);
    tip.scale.set(0.115, 0.145, 0.115);
    tip.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), t);
    tip.position.copy(end).addScaledVector(t, 0.09);
    g.add(tip);
  }
  // the yoke where the three tubes meet
  const yoke = new THREE.Mesh(new THREE.SphereGeometry(0.105, 48, 32), steel);
  yoke.position.set(-0.25, 0.4, 0);
  yoke.scale.set(1.15, 1, 1);
  g.add(yoke);

  // the chest piece, built with its stem's foot at the origin and the stem along +y
  const head = new THREE.Group();
  const ferrule = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.075, 0.1, 48), steel);
  ferrule.position.y = 0.0;
  const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.044, 0.05, 0.32, 40), steel);
  stem.position.y = 0.16;
  const drum = new THREE.Mesh(
    new THREE.LatheGeometry([[0, -0.095], [0.3, -0.095], [0.348, -0.08], [0.372, -0.042], [0.372, 0.042], [0.348, 0.08], [0.3, 0.095], [0, 0.095]].map(([r, y]) => new THREE.Vector2(r, y)), 160),
    steel
  );
  drum.rotation.x = Math.PI / 2;
  drum.position.y = 0.32 + 0.36;
  const membrane = new THREE.Mesh(new THREE.CylinderGeometry(0.29, 0.29, 0.014, 128), glossy('#363B46', { roughness: 0.4, clearcoat: 0.5 }));
  membrane.rotation.x = Math.PI / 2;
  membrane.position.set(0, 0.68, 0.096);
  const rim = new THREE.Mesh(new THREE.TorusGeometry(0.305, 0.03, 24, 160), steel);
  rim.position.set(0, 0.68, 0.1);
  const bell = new THREE.Mesh(
    new THREE.LatheGeometry([[0, -0.09], [0.2, -0.09], [0.225, -0.13], [0.21, -0.2], [0.17, -0.225], [0, -0.225]].map(([r, y]) => new THREE.Vector2(r, y)), 128),
    steel
  );
  bell.rotation.x = Math.PI / 2;
  bell.position.y = 0.68;
  head.add(ferrule, stem, drum, membrane, rim, bell);
  head.scale.setScalar(1.3);
  const t = main.getTangent(1), up = new THREE.Vector3(0, 1, 0);
  head.quaternion.setFromUnitVectors(up, t).multiply(new THREE.Quaternion().setFromAxisAngle(up, deg(Number(p.face ?? -32))));
  head.position.copy(main.getPoint(1));
  g.add(head);

  g.rotation.set(deg(8), deg(-10), deg(Number(p.angle ?? -6)));
  return g;
}

// ---------------------------------------------------------------- shield with a cross
function shieldShape(k = 1) {
  const s = new THREE.Shape();
  const P = (x, y) => [x * k, y * k];
  s.moveTo(...P(0, 0.97));
  s.quadraticCurveTo(...P(0.46, 0.97), ...P(0.78, 0.86));
  s.quadraticCurveTo(...P(0.9, 0.82), ...P(0.9, 0.68));
  s.lineTo(...P(0.9, 0.14));
  s.bezierCurveTo(...P(0.9, -0.52), ...P(0.46, -0.86), ...P(0, -1.04));
  s.bezierCurveTo(...P(-0.46, -0.86), ...P(-0.9, -0.52), ...P(-0.9, 0.14));
  s.lineTo(...P(-0.9, 0.68));
  s.quadraticCurveTo(...P(-0.9, 0.82), ...P(-0.78, 0.86));
  s.quadraticCurveTo(...P(-0.46, 0.97), ...P(0, 0.97));
  return s;
}
// A plus sign: arms a wide (half width) and L long (centre to tip), tips rounded by rc, inner corners by ri.
function plusShape(a, L, rc, ri) {
  const s = new THREE.Shape();
  s.moveTo(-a + rc, L);
  s.lineTo(a - rc, L);
  s.quadraticCurveTo(a, L, a, L - rc);
  s.lineTo(a, a + ri);
  s.quadraticCurveTo(a, a, a + ri, a);
  s.lineTo(L - rc, a);
  s.quadraticCurveTo(L, a, L, a - rc);
  s.lineTo(L, -a + rc);
  s.quadraticCurveTo(L, -a, L - rc, -a);
  s.lineTo(a + ri, -a);
  s.quadraticCurveTo(a, -a, a, -a - ri);
  s.lineTo(a, -L + rc);
  s.quadraticCurveTo(a, -L, a - rc, -L);
  s.lineTo(-a + rc, -L);
  s.quadraticCurveTo(-a, -L, -a, -L + rc);
  s.lineTo(-a, -a - ri);
  s.quadraticCurveTo(-a, -a, -a - ri, -a);
  s.lineTo(-L + rc, -a);
  s.quadraticCurveTo(-L, -a, -L, -a + rc);
  s.lineTo(-L, a - rc);
  s.quadraticCurveTo(-L, a, -L + rc, a);
  s.lineTo(-a - ri, a);
  s.quadraticCurveTo(-a, a, -a, a + ri);
  s.lineTo(-a, L - rc);
  s.quadraticCurveTo(-a, L, -a + rc, L);
  return s;
}

export function medshield(p) {
  const g = new THREE.Group();
  const pearl = (c) => new THREE.MeshPhysicalMaterial({
    color: col(c), roughness: 0.2, clearcoat: 1, clearcoatRoughness: 0.08, sheen: 0.6, sheenColor: col('#FFFFFF'),
    iridescence: 0.35, iridescenceIOR: 1.4, iridescenceThicknessRange: [180, 420],
  });
  const base = hex(p.color, '#94BEFF');
  const shield = new THREE.Mesh(puffy(shieldShape(1), 0.16, 0.12, 0.1), pearl(base));
  // a lighter face, a little smaller and in front, so the shield has a rim
  const face = new THREE.Mesh(puffy(shieldShape(0.84), 0.04, 0.07, 0.05, 10), pearl(col(base).lerp(col('#FFFFFF'), 0.42).getStyle()));
  face.position.set(0, 0.015, 0.2);
  const cross = new THREE.Mesh(
    puffy(plusShape(0.15, 0.46, 0.08, 0.08), 0.05, 0.09, 0.06, 12),
    glossy(hex(p.cross, '#FF3B4E'), { roughness: 0.16, clearcoat: 1, clearcoatRoughness: 0.05, sheen: 0.3, sheenColor: col('#FFB3BC') })
  );
  cross.position.set(0, 0.03, 0.33);
  g.add(shield, face, cross);
  g.rotation.set(deg(8), deg(Number(p.turn ?? -24)), deg(Number(p.angle ?? 6)));
  return g;
}

// ---------------------------------------------------------------- plus sign
export function medplus(p) {
  const mat = new THREE.MeshPhysicalMaterial({
    color: col(hex(p.color, '#1F4BFF')), roughness: 0.12, clearcoat: 1, clearcoatRoughness: 0.05,
    iridescence: 0.85, iridescenceIOR: 1.5, iridescenceThicknessRange: [240, 680], sheen: 0.4, sheenColor: col('#A8D4FF'),
  });
  const geo = puffy(plusShape(0.27, 1.0, 0.22, 0.16), 0.2, 0.22, 0.12, 16);
  geo.center();
  const plus = new THREE.Mesh(geo, mat);
  const g = new THREE.Group();
  g.add(plus);
  g.rotation.set(deg(18), deg(Number(p.turn ?? -28)), deg(Number(p.angle ?? 14)));
  return g;
}

// ---------------------------------------------------------------- inflated heart
function heartShape(k = 1) {
  const s = new THREE.Shape();
  const pts = [];
  for (let i = 0; i <= 240; i++) {
    const t = (i / 240) * Math.PI * 2;
    const x = 16 * Math.sin(t) ** 3;
    const y = 13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t);
    pts.push(new THREE.Vector2((x / 17) * k, ((y + 2) / 17) * k));
  }
  s.setFromPoints(pts);
  return s;
}
// A sphere pressed into the heart's outline: each point keeps its distance from the middle as a
// share of the outline's distance there, so the heart bulges like a balloon with no seams.
export function puffyheart(p) {
  const outline = heartShape(1).getPoints(720);
  const cx = 0, cy = outline.reduce((s, q) => s + q.y, 0) / outline.length;
  const polar = outline.map((q) => [Math.atan2(q.y - cy, q.x - cx), Math.hypot(q.x - cx, q.y - cy)]).sort((a, b) => a[0] - b[0]);
  const reach = (a) => {
    let i = polar.findIndex(([b]) => b >= a);
    if (i <= 0) i = i < 0 ? 0 : polar.length;
    const [a0, r0] = polar[(i - 1 + polar.length) % polar.length], [a1, r1] = polar[i % polar.length];
    let span = a1 - a0, at = a - a0;
    if (span < 0) span += Math.PI * 2;
    if (at < 0) at += Math.PI * 2;
    return span > 1e-6 ? r0 + ((r1 - r0) * at) / span : r0;
  };
  const geo = new THREE.SphereGeometry(1, 240, 160);
  const pos = geo.attributes.position, D = 0.46;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const a = Math.atan2(y, x), rho = Math.hypot(x, y), r = reach(a);
    pos.setXYZ(i, cx + Math.cos(a) * r * rho, cy + Math.sin(a) * r * rho, Math.sign(z) * D * Math.abs(z) ** 0.75);
  }
  geo.computeVertexNormals();
  geo.center();
  const heart = new THREE.Mesh(geo, glossy(hex(p.color, '#FF6FA8'), { roughness: 0.2, clearcoat: 1, clearcoatRoughness: 0.06, sheen: 0.3, sheenColor: col('#FFD0E2') }));
  const g = new THREE.Group();
  g.add(heart);
  g.rotation.set(deg(10), deg(Number(p.turn ?? 26)), deg(Number(p.angle ?? -12)));
  return g;
}

// ---------------------------------------------------------------- capsule
export function capsule(p) {
  const R = 0.3, L = 0.52;
  // each half is a tube with a round end, closed at its open end; the cap is a little wider
  // and reaches past the middle, so the step where it ends reads as the seam
  const half = (r, from) => {
    const pts = [new THREE.Vector2(0, from), new THREE.Vector2(r, from)];
    for (let i = 0; i <= 32; i++) {
      const a = (Math.PI / 2) * (1 - i / 32);
      pts.push(new THREE.Vector2(r * Math.sin(a), L + r * Math.cos(a)));
    }
    return new THREE.LatheGeometry(pts, 128);
  };
  const a = new THREE.Mesh(half(R, -0.07), glossy(hex(p.color, '#3E7BFF'), { roughness: 0.18, clearcoat: 1, clearcoatRoughness: 0.05 }));
  const b = new THREE.Mesh(half(R * 0.965, 0), glossy(hex(p.other, '#F4F7FC'), { roughness: 0.22, clearcoat: 1, clearcoatRoughness: 0.06 }));
  b.rotation.z = Math.PI;
  const g = new THREE.Group();
  g.add(a, b);
  g.rotation.set(deg(16), deg(-18), deg(Number(p.angle ?? -42)));
  return g;
}

// ---------------------------------------------------------------- cloud outline
export function cloudring(p) {
  // a cloud is three circles on a flat base; its outline is where a ray from inside last leaves them
  const circles = [[-0.78, -0.08, 0.46], [-0.05, 0.22, 0.66], [0.78, -0.02, 0.52]];
  const inside = (x, y) => circles.some(([cx, cy, r]) => (x - cx) ** 2 + (y - cy) ** 2 <= r * r) || (x >= -0.78 && x <= 0.78 && y >= -0.54 && y <= -0.06);
  const N = 720, c = [0, -0.1], rs = [];
  for (let i = 0; i < N; i++) {
    const a = (i / N) * Math.PI * 2, dx = Math.cos(a), dy = Math.sin(a);
    let last = 0;
    for (let t = 0; t < 3; t += 0.002) if (inside(c[0] + dx * t, c[1] + dy * t)) last = t;
    rs.push(last);
  }
  // round the dips between the bumps, so the tube bends there instead of folding
  const W = 14, smooth = rs.map((_, i) => {
    let s = 0, w = 0;
    for (let k = -W; k <= W; k++) { const f = 1 - Math.abs(k) / (W + 1); s += rs[(i + k + N) % N] * f; w += f; }
    return s / w;
  });
  const pts = smooth.filter((_, i) => i % 4 === 0).map((r, j) => {
    const a = ((j * 4) / N) * Math.PI * 2;
    return [c[0] + Math.cos(a) * r, c[1] + Math.sin(a) * r, 0];
  });
  const curve = curveOf(pts, true);
  const mat = new THREE.MeshPhysicalMaterial({
    color: col(hex(p.color, '#F5F8FF')), roughness: 0.24, clearcoat: 1, clearcoatRoughness: 0.08, sheen: 0.6, sheenColor: col('#DCE8FF'),
  });
  const ring = new THREE.Mesh(new THREE.TubeGeometry(curve, 720, 0.15, 48, true), mat);
  const g = new THREE.Group();
  g.add(ring);
  g.rotation.set(deg(-14), deg(Number(p.turn ?? 20)), deg(Number(p.angle ?? -4)));
  return g;
}

// ---------------------------------------------------------------- DNA
export function dna(p) {
  const A = hex(p.color, '#3E7BFF'), B = hex(p.other, '#FF7AB6');
  const R = 0.5, H = 3.0, turns = 1.5;
  const at = (t, phase) => {
    const a = t * turns * Math.PI * 2 + phase;
    return new THREE.Vector3(R * Math.cos(a), (t - 0.5) * H, R * Math.sin(a));
  };
  const strand = (phase) => {
    const pts = [];
    for (let i = 0; i <= 200; i++) pts.push(at(i / 200, phase));
    return new THREE.CatmullRomCurve3(pts);
  };
  const g = new THREE.Group();
  const mA = glossy(A, { roughness: 0.18, clearcoat: 1 }), mB = glossy(B, { roughness: 0.18, clearcoat: 1 });
  for (const [phase, m] of [[0, mA], [Math.PI, mB]]) {
    const c = strand(phase);
    g.add(new THREE.Mesh(new THREE.TubeGeometry(c, 400, 0.1, 32, false), m));
    for (const t of [0, 1]) {
      const cap = new THREE.Mesh(new THREE.SphereGeometry(0.1, 32, 24), m);
      cap.position.copy(c.getPoint(t));
      g.add(cap);
    }
  }
  const lightA = glossy(col(A).lerp(col('#FFFFFF'), 0.45).getStyle(), { roughness: 0.22 });
  const lightB = glossy(col(B).lerp(col('#FFFFFF'), 0.45).getStyle(), { roughness: 0.22 });
  const rungs = 16;
  for (let i = 0; i < rungs; i++) {
    const t = (i + 0.5) / rungs;
    const a = at(t, 0), b = at(t, Math.PI), mid = a.clone().lerp(b, 0.5);
    for (const [from, m] of [[a, lightA], [b, lightB]]) {
      const len = from.distanceTo(mid);
      const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.056, 0.056, len, 24), m);
      rod.position.copy(from).lerp(mid, 0.5);
      rod.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), mid.clone().sub(from).normalize());
      g.add(rod);
    }
    const knot = new THREE.Mesh(new THREE.SphereGeometry(0.066, 24, 16), lightA);
    knot.position.copy(mid);
    g.add(knot);
  }
  g.rotation.set(deg(10), deg(0), deg(Number(p.angle ?? -28)));
  return g;
}
