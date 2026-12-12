// Daisynap's mascot and its meadow, modelled in code with three.js:
//   phonenap  a white phone with a sleepy face on its screen, lying back with its arms behind its head
//             (limbs= arm and leg colour, screen= the screen's colour, turn=, tilt=, angle=)
//   meadow    a strip of long grass with daisies and a few orange flowers, seen from the front, for
//             the foot of a board (seed= picks the layout, width= in scene units, daisies=, orange=)
// Colours are hex, with or without the #.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

const deg = THREE.MathUtils.degToRad;
const hex = (v, d) => (v ? (v.startsWith('#') ? v : '#' + v) : d);
const col = (h) => new THREE.Color(h);
const glossy = (color, o = {}) => new THREE.MeshPhysicalMaterial({ color: col(color), roughness: 0.28, clearcoat: 0.9, clearcoatRoughness: 0.15, ...o });

function limb(points, r, material) {
  const v = points.map(([x, y, z]) => new THREE.Vector3(x, y, z));
  const g = new THREE.Group();
  g.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(v), 40, r, 32, false), material));
  for (const p of [v[0], v[v.length - 1]]) {
    const b = new THREE.Mesh(new THREE.SphereGeometry(r, 32, 24), material);
    b.position.copy(p);
    g.add(b);
  }
  return g;
}

// The sleepy face, drawn on the screen's texture: closed eyes as arcs, a smile and two blushes.
function faceTexture(screen) {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 1024;
  const g = c.getContext('2d');
  const grd = g.createLinearGradient(0, 0, 0, 1024);
  grd.addColorStop(0, '#EAF4FF');
  grd.addColorStop(1, screen);
  g.fillStyle = grd;
  g.fillRect(0, 0, 512, 1024);
  g.strokeStyle = '#1F5FD6';
  g.lineCap = 'round';
  g.lineWidth = 26;
  g.lineWidth = 30;
  for (const x of [150, 362]) {
    g.beginPath();
    g.arc(x, 420, 62, deg(200), deg(340));
    g.stroke();
  }
  g.lineWidth = 34;
  g.beginPath();
  g.arc(256, 500, 118, deg(28), deg(152));
  g.stroke();
  g.fillStyle = 'rgba(255,120,160,0.45)';
  for (const x of [96, 416]) {
    g.beginPath();
    g.ellipse(x, 540, 50, 30, 0, 0, Math.PI * 2);
    g.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

export function phonenap(p) {
  const g = new THREE.Group();
  const body = new THREE.Mesh(new RoundedBoxGeometry(1.1, 2.1, 0.26, 10, 0.2), glossy('#FBFCFF', { sheen: 0.4, sheenColor: col('#FFFFFF') }));
  g.add(body);
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(0.92, 1.9), new THREE.MeshPhysicalMaterial({ map: faceTexture(hex(p.screen, '#BFDDFF')), roughness: 0.2, clearcoat: 1 }));
  screen.position.z = 0.135;
  g.add(screen);
  const island = new THREE.Mesh(new RoundedBoxGeometry(0.3, 0.08, 0.02, 4, 0.035), glossy('#1B2A44'));
  island.position.set(0, 0.84, 0.14);
  g.add(island);
  const m = glossy(hex(p.limbs, '#2F7BFF'));
  // arms resting out to the sides, hands open on the grass
  g.add(limb([[-0.56, 0.3, 0.0], [-0.86, 0.12, 0.04], [-1.06, -0.18, 0.06]], 0.09, m));
  g.add(limb([[0.56, 0.3, 0.0], [0.86, 0.12, 0.04], [1.06, -0.18, 0.06]], 0.09, m));
  for (const x of [-1.08, 1.08]) {
    const hand = new THREE.Mesh(new THREE.SphereGeometry(0.15, 32, 24), m);
    hand.scale.set(1, 0.85, 0.7);
    hand.position.set(x, -0.24, 0.06);
    g.add(hand);
  }
  // legs, one crossed over the other at the ankle
  g.add(limb([[-0.22, -1.02, 0.0], [-0.26, -1.5, 0.05], [0.12, -1.86, 0.12]], 0.095, m));
  g.add(limb([[0.22, -1.02, 0.0], [0.3, -1.45, 0.02], [-0.08, -1.84, -0.02]], 0.095, m));
  for (const [x, y, z] of [[0.18, -1.9, 0.14], [-0.14, -1.88, -0.02]]) {
    const foot = new THREE.Mesh(new THREE.SphereGeometry(0.15, 32, 24), m);
    foot.scale.set(1.3, 0.8, 1);
    foot.position.set(x, y, z);
    g.add(foot);
  }
  g.rotation.set(deg(Number(p.tilt ?? -18)), deg(Number(p.turn ?? 10)), deg(Number(p.angle ?? -58)));
  return g;
}

// ---------------------------------------------------------------- meadow
function rng(seed) {
  let s = Math.floor(seed * 9973) % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

function blade() {
  // a thin tapered blade, bent forward near its tip
  const shape = new THREE.Shape();
  shape.moveTo(-0.5, 0);
  shape.quadraticCurveTo(-0.3, 0.6, 0.05, 1);
  shape.quadraticCurveTo(0.1, 0.55, 0.5, 0);
  shape.lineTo(-0.5, 0);
  const geo = new THREE.ShapeGeometry(shape, 6);
  return geo;
}

function daisy(petals, center, r, n = 11) {
  const g = new THREE.Group();
  const pm = new THREE.MeshPhysicalMaterial({ color: col(petals), roughness: 0.45, sheen: 0.5, sheenColor: col('#FFFFFF') });
  const pg = new THREE.SphereGeometry(1, 16, 10);
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const p = new THREE.Mesh(pg, pm);
    p.scale.set(r * 0.5, r * 0.2, r * 0.12);
    p.position.set(Math.cos(a) * r * 0.55, Math.sin(a) * r * 0.55, 0);
    p.rotation.z = a;
    g.add(p);
  }
  const c = new THREE.Mesh(new THREE.SphereGeometry(r * 0.32, 24, 16), new THREE.MeshPhysicalMaterial({ color: col(center), roughness: 0.5 }));
  c.scale.z = 0.6;
  c.position.z = r * 0.06;
  g.add(c);
  return g;
}

export function meadow(p) {
  const rand = rng(Number(p.seed ?? 7.3));
  const W = Number(p.width ?? 12), D = 8, zFar = -7;
  const g = new THREE.Group();
  // dark ground under the blades, so no gap shows through
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(W * 1.2, D + 8), new THREE.MeshStandardMaterial({ color: col('#3C9A2A'), roughness: 0.95 }));
  ground.rotation.x = -Math.PI / 2;
  ground.position.set(0, 0, zFar + (D + 8) / 2);
  // (the picture is cut a little above where the blades end, so this plain ground never shows)
  g.add(ground);
  const geo = blade();
  const n = Math.round(W * (D + 6) * 520);
  const blades = new THREE.InstancedMesh(geo, new THREE.MeshStandardMaterial({ roughness: 0.7, side: THREE.DoubleSide }), n);
  const dummy = new THREE.Object3D();
  const light = col('#A6EC52'), dark = col('#3A9A2A'), c = new THREE.Color();
  for (let i = 0; i < n; i++) {
    const z = zFar + rand() * (D + 6);
    const x = (rand() - 0.5) * W * 1.15;
    const back = z < zFar + 0.8 ? 1.5 : 1;  // the last rows stand taller and make the top edge
    const h = (0.22 + rand() * 0.3) * back;
    dummy.position.set(x, 0, z);
    dummy.rotation.set(deg(-6 + rand() * 12), deg((rand() - 0.5) * 90), deg((rand() - 0.5) * 36));
    dummy.scale.set(0.045 + rand() * 0.03, h, 1);
    dummy.updateMatrix();
    blades.setMatrixAt(i, dummy.matrix);
    c.copy(dark).lerp(light, Math.min(1, Math.max(0, 0.2 + rand() * 0.75)));
    blades.setColorAt(i, c);
  }
  g.add(blades);
  const flower = (colorA, colorB, r, k, nPet) => {
    const f = daisy(colorA, colorB, r, nPet);
    f.position.set((rand() - 0.5) * W * 1.1, 0.16 + rand() * 0.14, zFar + 0.6 + rand() * (D + 4));
    f.rotation.set(deg(-62 + rand() * 24), deg((rand() - 0.5) * 30), deg(rand() * 60));
    g.add(f);
  };
  const nd = Number(p.daisies ?? Math.round(W * 13));
  for (let i = 0; i < nd; i++) flower('#FFFFFF', '#FFC83A', 0.17 + rand() * 0.09, 1, 11);
  const no = Number(p.orange ?? Math.round(W * 2.5));
  for (let i = 0; i < no; i++) flower('#FF6B2C', '#FFD34D', 0.13 + rand() * 0.06, 1, 7);
  // seen from the front and a little above, so the field fills the picture and the far blades
  // make its top edge; the lens sees a little less than the strip, so the grass runs off both sides
  const fov = 14, dist = (W * 0.86) / (2 * Math.tan(deg(fov / 2)));
  g.userData.view = { fov, from: new THREE.Vector3(0, dist * 0.22, dist), at: new THREE.Vector3(0, 0, zFar + 2.5), up: new THREE.Vector3(0, 1, 0), near: 1, far: dist * 4 };
  return g;
}
