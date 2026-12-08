// Textferry's props, modelled in code with three.js:
//   appforward  an app icon: a glossy green rounded tile with two white speech bubbles and an arrow
//               from one to the other (color= the tile's top, deep= its bottom, arrow=, turn=, tilt=, angle=)
//   checkshield a glossy shield with a puffy check mark on it (color=, face=, check=, turn=, angle=)
// Colours are hex, with or without the #.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

const deg = THREE.MathUtils.degToRad;
const hex = (v, d) => (v ? (v.startsWith('#') ? v : '#' + v) : d);
const col = (h) => new THREE.Color(h);
const glossy = (color, o = {}) => new THREE.MeshPhysicalMaterial({ color: col(color), roughness: 0.22, clearcoat: 1, clearcoatRoughness: 0.08, ...o });
const puffy = (shape, depth, bevel, size = bevel * 0.9, segs = 12) =>
  new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelThickness: bevel, bevelSize: size, bevelSegments: segs, curveSegments: 96 });

// A round tube along a polyline, with balls at its ends and corners, flattened toward the
// viewer so it reads as a soft raised stroke rather than a pipe.
function stroke(points, r, material, flat = 0.62) {
  const g = new THREE.Group();
  const v = points.map(([x, y]) => new THREE.Vector3(x, y, 0));
  for (let i = 0; i < v.length - 1; i++) {
    const tube = new THREE.Mesh(new THREE.TubeGeometry(new THREE.LineCurve3(v[i], v[i + 1]), 8, r, 48, false), material);
    g.add(tube);
  }
  for (const p of v) {
    const ball = new THREE.Mesh(new THREE.SphereGeometry(r, 48, 32), material);
    ball.position.copy(p);
    g.add(ball);
  }
  g.scale.z = flat;
  return g;
}

// A soft raised stroke along a cubic curve, with balls at its ends, flattened like stroke().
function curve(a, b, c, d, r, material, flat = 0.62) {
  const g = new THREE.Group();
  const v = [a, b, c, d].map(([x, y]) => new THREE.Vector3(x, y, 0));
  g.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CubicBezierCurve3(...v), 64, r, 48, false), material));
  for (const p of [v[0], v[3]]) {
    const ball = new THREE.Mesh(new THREE.SphereGeometry(r, 48, 32), material);
    ball.position.copy(p);
    g.add(ball);
  }
  g.scale.z = flat;
  return g;
}

// A speech bubble: a rounded rectangle from (x0, y0) to (x1, y1) with corner radius r and a
// short tail under its left side (side 'l') or its right side ('r'). The tail leaves the bottom
// edge past the corner's curve, dips `drop` below it to a rounded tip and comes back.
function bubbleShape(x0, y0, x1, y1, r, side = 'l', drop = 0.16) {
  const w = x1 - x0;
  const near = (f) => (side === 'l' ? x0 + w * f : x1 - w * f);
  const s = new THREE.Shape();
  s.moveTo(x0 + r, y1);
  s.lineTo(x1 - r, y1);
  s.quadraticCurveTo(x1, y1, x1, y1 - r);
  s.lineTo(x1, y0 + r);
  s.quadraticCurveTo(x1, y0, x1 - r, y0);
  // along the bottom edge from right to left: the tail's far side first on the right, its near
  // side first on the left
  const [first, last] = side === 'l' ? [near(0.44), near(0.27)] : [near(0.27), near(0.44)];
  const tip = [near(0.17), y0 - drop];
  // the tip is rounded: each side stops short of it and a curve through it joins them
  const short = (x, y, d = 0.03) => {
    const len = Math.hypot(x - tip[0], y - tip[1]);
    return [tip[0] + ((x - tip[0]) * d) / len, tip[1] + ((y - tip[1]) * d) / len];
  };
  s.lineTo(first, y0);
  s.lineTo(...short(first, y0));
  s.quadraticCurveTo(tip[0], tip[1], ...short(last, y0));
  s.lineTo(last, y0);
  s.lineTo(x0 + r, y0);
  s.quadraticCurveTo(x0, y0, x0, y0 + r);
  s.lineTo(x0, y1 - r);
  s.quadraticCurveTo(x0, y1, x0 + r, y1);
  return s;
}

// ---------------------------------------------------------------- app icon
// Two speech bubbles, one up on the left and one down on the right, and an arrow that runs round
// from the first to the second: a text that arrives and is sent on. The same mark is drawn flat
// in screens/textferry.js and templates/textferry.mjs (100 units there are 2 units here, with y
// turned over); the bubbles here are drawn a bevel smaller, since the bevel grows them.
export function appforward(p) {
  const top = col(hex(p.color, '#46D35E')), bottom = col(hex(p.deep, '#0B8C3A'));
  // the tile, its colour running from light at the top to deep at the bottom
  const tileGeo = new RoundedBoxGeometry(2, 2, 0.46, 12, 0.46);
  const pos = tileGeo.attributes.position, colors = [];
  for (let i = 0; i < pos.count; i++) {
    const t = THREE.MathUtils.clamp((pos.getY(i) + 1) / 2, 0, 1);
    const c = bottom.clone().lerp(top, t * t * (3 - 2 * t));
    colors.push(c.r, c.g, c.b);
  }
  tileGeo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  const tile = new THREE.Mesh(tileGeo, new THREE.MeshPhysicalMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.2, clearcoat: 1, clearcoatRoughness: 0.06, sheen: 0.25, sheenColor: col('#E8FFE6') }));

  // the two white bubbles, raised off the tile's face
  const white = glossy('#FFFFFF', { roughness: 0.18, sheen: 0.4, sheenColor: col('#FFFFFF') });
  const bevel = 0.05;
  const raised = (x0, y0, x1, y1, side) => {
    // the tail keeps its full drop: it starts a bevel higher and the bevel takes it a bevel lower
    const m = new THREE.Mesh(puffy(bubbleShape(x0 + bevel, y0 + bevel, x1 - bevel, y1 - bevel, 0.22 - bevel, side, 0.18), 0.05, 0.08, bevel, 14), white);
    m.position.z = 0.25;
    return m;
  };
  const first = raised(-0.72, 0.14, 0.16, 0.64, 'l');
  const second = raised(-0.16, -0.6, 0.72, -0.1, 'r');

  // the arrow, round the right from the first bubble down to the second
  const ink = glossy(hex(p.arrow, '#FFFFFF'), { roughness: 0.16, sheen: 0.4, sheenColor: col('#FFFFFF') });
  const shaft = curve([0.28, 0.39], [0.54, 0.39], [0.59, 0.24], [0.59, 0.09], 0.065, ink);
  const head = stroke([[0.47, 0.18], [0.59, 0.05], [0.71, 0.18]], 0.065, ink);
  for (const s of [shaft, head]) s.position.z = 0.27;

  const g = new THREE.Group();
  g.add(tile, first, second, shaft, head);
  g.rotation.set(deg(Number(p.tilt ?? 10)), deg(Number(p.turn ?? -22)), deg(Number(p.angle ?? 5)));
  return g;
}

// ---------------------------------------------------------------- shield with a check
// A shield whose top rises a little toward the middle, with rounded shoulders and a point below.
function shieldShape(k = 1) {
  const s = new THREE.Shape();
  const P = (x, y) => [x * k, y * k];
  s.moveTo(...P(0, 1.0));
  s.quadraticCurveTo(...P(0.42, 0.98), ...P(0.74, 0.86));
  s.quadraticCurveTo(...P(0.88, 0.8), ...P(0.88, 0.64));
  s.lineTo(...P(0.88, 0.12));
  s.bezierCurveTo(...P(0.88, -0.48), ...P(0.5, -0.86), ...P(0, -1.06));
  s.bezierCurveTo(...P(-0.5, -0.86), ...P(-0.88, -0.48), ...P(-0.88, 0.12));
  s.lineTo(...P(-0.88, 0.64));
  s.quadraticCurveTo(...P(-0.88, 0.8), ...P(-0.74, 0.86));
  s.quadraticCurveTo(...P(-0.42, 0.98), ...P(0, 1.0));
  return s;
}

export function checkshield(p) {
  const g = new THREE.Group();
  const base = hex(p.color, '#0E8F3C');
  const shield = new THREE.Mesh(puffy(shieldShape(1), 0.18, 0.12, 0.1), glossy(base, { sheen: 0.3, sheenColor: col('#BDF5C4') }));
  // a brighter face, a little smaller and in front, so the shield has a rim
  const face = new THREE.Mesh(puffy(shieldShape(0.82), 0.04, 0.07, 0.05, 10), glossy(hex(p.face, '#34C95A'), { sheen: 0.3, sheenColor: col('#D8FFE0') }));
  face.position.set(0, 0.01, 0.22);
  const check = stroke([[-0.38, 0.0], [-0.1, -0.3], [0.42, 0.3]], 0.11, glossy(hex(p.check, '#FFFFFF'), { roughness: 0.14, sheen: 0.5, sheenColor: col('#FFFFFF') }), 0.7);
  check.position.set(-0.01, 0.02, 0.4);
  g.add(shield, face, check);
  g.rotation.set(deg(8), deg(Number(p.turn ?? -22)), deg(Number(p.angle ?? 5)));
  return g;
}
