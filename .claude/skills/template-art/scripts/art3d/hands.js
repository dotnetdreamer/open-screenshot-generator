// Daisynap's cartoon hands, modelled in code with three.js: chubby glossy hands with no outline,
// cut off at the wrist.
//   peacehand  two fingers up in a V, the other two folded under the thumb
//              (color= the skin, turn=, tilt=, angle=, bend= the wrist in degrees, arm= its length,
//              mirror=1 for the other hand)
//   wandhand   a fist round a thin wand with a puffy star on its far end
//              (color=, star= the star's colour, stick= the wand's, turn=, tilt=, angle=, reach= the wand's length)
// Colours are hex, with or without the #.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

const deg = THREE.MathUtils.degToRad;
const hex = (v, d) => (v ? (v.startsWith('#') ? v : '#' + v) : d);
const col = (h) => new THREE.Color(h);
const skin = (color) => new THREE.MeshPhysicalMaterial({ color: col(color), roughness: 0.3, clearcoat: 0.9, clearcoatRoughness: 0.18, sheen: 0.3, sheenColor: col('#A9D0FF'), sheenRoughness: 0.5 });

// A finger as a round tube along a smooth curve through the given points, closed with balls.
function digit(points, r, material, tipScale = 1) {
  const v = points.map(([x, y, z]) => new THREE.Vector3(x, y, z));
  const path = new THREE.CatmullRomCurve3(v, false, 'centripetal');
  const g = new THREE.Group();
  g.add(new THREE.Mesh(new THREE.TubeGeometry(path, 48, r, 40, false), material));
  const a = new THREE.Mesh(new THREE.SphereGeometry(r, 40, 28), material);
  a.position.copy(v[0]);
  const b = new THREE.Mesh(new THREE.SphereGeometry(r * tipScale, 40, 28), material);
  b.position.copy(v[v.length - 1]);
  g.add(a, b);
  return g;
}

// The palm and the wrist under it. bend turns the wrist at the heel (positive toward +x) and len
// is its length; at 0 and 0.7 it hangs straight down, as the first renders had it.
function palmAndWrist(material, bend = 0, len = 0.7) {
  const g = new THREE.Group();
  const palm = new THREE.Mesh(new RoundedBoxGeometry(1.36, 1.3, 0.74, 12, 0.36), material);
  const heel = new THREE.Mesh(new THREE.SphereGeometry(0.66, 48, 32), material);
  heel.scale.set(1.02, 0.6, 0.6);
  heel.position.set(0, -0.5, 0.02);
  const wrist = new THREE.Mesh(new THREE.CylinderGeometry(0.47, 0.52, len, 48, 1, false), material);
  const joint = new THREE.Group();
  joint.position.set(0.02, -0.63, -0.02);
  wrist.position.set(0, -len / 2, 0);
  joint.add(wrist);
  joint.rotation.z = deg(bend);
  // a bent wrist would show the cylinder's rim at the heel: a ball fills the joint
  if (bend) joint.add(new THREE.Mesh(new THREE.SphereGeometry(0.5, 48, 32), material));
  g.add(palm, heel, joint);
  return g;
}

// ---------------------------------------------------------------- peace sign
export function peacehand(p) {
  const m = skin(hex(p.color, '#0A84FF'));
  const g = new THREE.Group();
  g.add(palmAndWrist(m, Number(p.bend ?? 0), Number(p.arm ?? 0.7)));
  // index and middle fingers up in a V, thick and a little bent back at the tip
  g.add(digit([[-0.36, 0.46, 0.04], [-0.46, 0.95, 0.06], [-0.56, 1.42, 0.02]], 0.235, m, 1.0));
  g.add(digit([[0.04, 0.5, 0.04], [0.09, 1.02, 0.06], [0.15, 1.52, 0.02]], 0.245, m, 1.0));
  // ring and little fingers folded down to the palm, their knuckles up
  g.add(digit([[0.34, 0.48, 0.02], [0.38, 0.72, 0.26], [0.34, 0.52, 0.56]], 0.205, m));
  g.add(digit([[0.62, 0.38, 0.0], [0.66, 0.6, 0.22], [0.6, 0.42, 0.5]], 0.18, m));
  // the thumb over them
  g.add(digit([[-0.6, -0.2, 0.18], [-0.32, 0.12, 0.56], [0.14, 0.3, 0.72]], 0.235, m, 1.04));
  g.rotation.set(deg(Number(p.tilt ?? -8)), deg(Number(p.turn ?? -18)), deg(Number(p.angle ?? 18)));
  if (!Number(p.mirror)) return g;
  // The other hand: the posed hand mirrored, under the same lights, so its shine stays top left.
  const other = new THREE.Group();
  other.add(g);
  other.scale.x = -1;
  return other;
}

// ---------------------------------------------------------------- fist holding a star wand
function starShape(R, r, points = 5) {
  const s = new THREE.Shape();
  for (let i = 0; i <= points * 2; i++) {
    const a = Math.PI / 2 + (i * Math.PI) / points;
    const rad = i % 2 === 0 ? R : r;
    const x = Math.cos(a) * rad, y = Math.sin(a) * rad;
    if (i === 0) s.moveTo(x, y); else s.lineTo(x, y);
  }
  return s;
}

export function wandhand(p) {
  const m = skin(hex(p.color, '#0A84FF'));
  const reach = Number(p.reach ?? 3.4);
  const g = new THREE.Group();
  // the fist, its knuckles toward the viewer: the palm turned on its side
  const fist = new THREE.Group();
  const palm = new THREE.Mesh(new RoundedBoxGeometry(1.05, 1.25, 0.9, 10, 0.34), m);
  fist.add(palm);
  // four fingers wrapped round the wand, one above the other
  const rows = [0.43, 0.15, -0.13, -0.39];
  rows.forEach((y, i) => {
    const r = [0.19, 0.19, 0.18, 0.16][i];
    const len = [0.62, 0.66, 0.6, 0.5][i];
    fist.add(digit([[0.34, y, 0.05], [0.06, y + 0.02, 0.44], [-len + 0.38, y, 0.48]], r, m));
  });
  // the thumb along the top, pressing on the wand
  fist.add(digit([[0.32, 0.58, 0.12], [0.0, 0.74, 0.34], [-0.46, 0.66, 0.38]], 0.2, m, 1.05));
  // the wrist going off to the right
  const wrist = new THREE.Mesh(new THREE.CylinderGeometry(0.44, 0.48, 0.7, 48), m);
  wrist.rotation.z = deg(90);
  wrist.position.set(0.72, 0.02, -0.05);
  fist.add(wrist);
  g.add(fist);
  // the wand: a thin rod through the fist, out to the left, with a star on its end
  const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.075, reach, 32), new THREE.MeshPhysicalMaterial({ color: col(hex(p.stick, '#BFE0FF')), roughness: 0.25, clearcoat: 1 }));
  stick.rotation.z = deg(90);
  stick.position.set(-reach / 2 + 0.1, 0.02, 0.26);
  g.add(stick);
  const star = new THREE.Mesh(new THREE.ExtrudeGeometry(starShape(0.66, 0.36), { depth: 0.02, bevelEnabled: true, bevelThickness: 0.34, bevelSize: 0.26, bevelSegments: 28, curveSegments: 24 }),
    new THREE.MeshPhysicalMaterial({ color: col(hex(p.star, '#F4F7FF')), roughness: 0.22, clearcoat: 1, clearcoatRoughness: 0.08, sheen: 0.5, sheenColor: col('#FFFFFF') }));
  star.position.set(-reach - 0.12, 0.02, 0.12);
  star.rotation.set(deg(-8), deg(18), deg(-12));
  g.add(star);
  g.rotation.set(deg(Number(p.tilt ?? 14)), deg(Number(p.turn ?? -24)), deg(Number(p.angle ?? 12)));
  return g;
}
