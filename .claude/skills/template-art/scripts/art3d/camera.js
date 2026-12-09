// Orlume's prop, modelled in code with three.js:
//   vintagecamera  a made-up 35 mm rangefinder: chrome top and bottom plates, a black pebbled
//                  body, a big lens with a coated front glass, knurled dials, a shutter button,
//                  an advance lever and two viewfinder windows. No maker's name or logo.
//                  Options: body= (the covering's colour), metal= (the plates), turn=, tilt=, angle=,
//                  lensx= (the lens's place along the body, 0.12 unless given) and lens= (its scale)
// Colours are hex, with or without the #.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

const deg = THREE.MathUtils.degToRad;
const hex = (v, d) => (v ? (v.startsWith('#') ? v : '#' + v) : d);
const col = (h) => new THREE.Color(h);

function canvasTexture(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}

// The body's covering: small raised pebbles, drawn as a height map for the bump.
function pebbles() {
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  return canvasTexture(512, 512, (g, w, h) => {
    g.fillStyle = '#303030';
    g.fillRect(0, 0, w, h);
    for (let i = 0; i < 5200; i++) {
      const x = rnd() * w, y = rnd() * h, r = 2 + rnd() * 3.2;
      const v = 120 + Math.floor(rnd() * 110);
      const grd = g.createRadialGradient(x, y, 0, x, y, r);
      grd.addColorStop(0, `rgb(${v},${v},${v})`);
      grd.addColorStop(1, 'rgba(48,48,48,0)');
      g.fillStyle = grd;
      g.beginPath();
      g.arc(x, y, r, 0, Math.PI * 2);
      g.fill();
    }
  });
}

// A cylinder along y whose side is ridged: n ridges, each `depth` deep.
function knurled(r, h, n, depth, seg = 360) {
  const geo = new THREE.CylinderGeometry(r, r, h, seg, 1, false);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i), rr = Math.hypot(x, z);
    if (Math.abs(rr - r) > 1e-4) continue; // the caps' centres
    const a = Math.atan2(z, x);
    const k = 1 - depth * Math.pow(0.5 + 0.5 * Math.cos(a * n), 2) / r;
    pos.setX(i, x * k);
    pos.setZ(i, z * k);
  }
  geo.computeVertexNormals();
  return geo;
}

function roundedRectShape(w, h, r) {
  const s = new THREE.Shape();
  const x = -w / 2, y = -h / 2;
  s.moveTo(x + r, y);
  s.lineTo(x + w - r, y);
  s.quadraticCurveTo(x + w, y, x + w, y + r);
  s.lineTo(x + w, y + h - r);
  s.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  s.lineTo(x + r, y + h);
  s.quadraticCurveTo(x, y + h, x, y + h - r);
  s.lineTo(x, y + r);
  s.quadraticCurveTo(x, y, x + r, y);
  return s;
}

export function vintagecamera(p) {
  const chrome = new THREE.MeshPhysicalMaterial({ color: col(hex(p.metal, '#D9DBE0')), metalness: 1, roughness: 0.2, clearcoat: 0.4, clearcoatRoughness: 0.1 });
  const brushed = new THREE.MeshPhysicalMaterial({ color: col(hex(p.metal, '#CDD0D6')), metalness: 1, roughness: 0.34 });
  const bump = pebbles();
  bump.repeat.set(3, 1.2);
  const leather = new THREE.MeshPhysicalMaterial({ color: col(hex(p.body, '#1B1B1F')), roughness: 0.62, bumpMap: bump, bumpScale: 1.6, clearcoat: 0.25, clearcoatRoughness: 0.5 });
  const black = new THREE.MeshPhysicalMaterial({ color: col('#121215'), roughness: 0.38, clearcoat: 0.6, clearcoatRoughness: 0.2 });
  const glass = new THREE.MeshPhysicalMaterial({ color: col('#0B0E1C'), roughness: 0.04, metalness: 0.1, clearcoat: 1, clearcoatRoughness: 0.02, iridescence: 0.85, iridescenceIOR: 1.7, iridescenceThicknessRange: [180, 520] });
  const window = new THREE.MeshPhysicalMaterial({ color: col('#1A2030'), roughness: 0.05, clearcoat: 1, clearcoatRoughness: 0.02, iridescence: 0.4 });

  const g = new THREE.Group();
  const W = 2.6, D = 0.8;
  const add = (geo, mat, x, y, z, rx = 0, ry = 0, rz = 0) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.rotation.set(rx, ry, rz);
    g.add(m);
    return m;
  };

  // body: chrome bottom plate, pebbled middle, chrome top plate
  add(new RoundedBoxGeometry(W, 0.24, D, 6, 0.09), chrome, 0, -0.64, 0);
  add(new RoundedBoxGeometry(W - 0.03, 0.94, D - 0.05, 6, 0.07), leather, 0, -0.08, 0);
  add(new RoundedBoxGeometry(W, 0.38, D, 6, 0.11), chrome, 0, 0.52, 0);
  // a thin dark seam where the top plate meets the covering
  add(new RoundedBoxGeometry(W - 0.01, 0.025, D - 0.01, 2, 0.01), black, 0, 0.335, 0);

  // lens, pointing at the viewer: from the body's front (Z0) a chrome mount, a knurled focus
  // ring, a chrome band, the barrel, then a bezel ring round the glass and a rolled chrome lip.
  // lensx moves it along the body and lens scales it (Orlume's boards use a bigger one, right of
  // the middle). Its parts sit in their own group, placed at the mount and scaled as one.
  const LX = Number(p.lensx ?? 0.12), LY = -0.08, Z0 = D / 2;
  const lensGroup = new THREE.Group();
  lensGroup.position.set(LX, LY, Z0);
  lensGroup.scale.setScalar(Number(p.lens ?? 1));
  g.add(lensGroup);
  const part = (geo, mat, z, rx = Math.PI / 2) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(0, 0, z);
    m.rotation.set(rx, 0, 0);
    lensGroup.add(m);
    return m;
  };
  part(new THREE.CylinderGeometry(0.6, 0.6, 0.08, 128), chrome, 0.04);
  part(knurled(0.55, 0.3, 72, 0.025), black, 0.23);
  part(new THREE.CylinderGeometry(0.54, 0.54, 0.05, 128), chrome, 0.405);
  part(new THREE.CylinderGeometry(0.51, 0.53, 0.2, 128), black, 0.53);
  const bezel = [[0.44, -0.03], [0.53, -0.03], [0.53, 0.03], [0.44, 0.03], [0.44, -0.03]].map(([r, y]) => new THREE.Vector2(r, y));
  part(new THREE.LatheGeometry(bezel, 128), brushed, 0.66);
  part(new THREE.TorusGeometry(0.485, 0.045, 32, 128), chrome, 0.69, 0);
  // the glass: a shallow dome, its rim inside the bezel (a sphere's cap, flattened along its axis)
  const R = 0.62, cap = deg(44), flat = 0.35;
  const lens = part(new THREE.SphereGeometry(R, 96, 48, 0, Math.PI * 2, 0, cap), glass, 0.635 - R * Math.cos(cap) * flat);
  lens.scale.set(1, flat, 1);
  // a thin ring on the glass, the edge of an element inside catching the light
  part(new THREE.TorusGeometry(0.3, 0.01, 16, 96), brushed, 0.675, 0);

  // windows on the top plate's front: a wide viewfinder on the left, a small one on the right
  const frame = (w, h, x) => {
    add(new THREE.ExtrudeGeometry(roundedRectShape(w + 0.08, h + 0.08, 0.05), { depth: 0.03, bevelEnabled: true, bevelThickness: 0.015, bevelSize: 0.015, bevelSegments: 4 }), brushed, x, 0.53, Z0 - 0.005);
    add(new THREE.ExtrudeGeometry(roundedRectShape(w, h, 0.035), { depth: 0.04, bevelEnabled: false }), window, x, 0.53, Z0 + 0.012);
  };
  frame(0.42, 0.2, -0.86);
  frame(0.17, 0.17, 0.72);

  // top: rewind knob on the left, shoe in the middle, speed dial, button and lever on the right
  const TOP = 0.71;
  add(knurled(0.22, 0.16, 48, 0.018), chrome, -0.88, TOP + 0.08, -0.02);
  add(new THREE.CylinderGeometry(0.16, 0.2, 0.05, 64), brushed, -0.88, TOP + 0.185, -0.02);
  add(new RoundedBoxGeometry(0.5, 0.06, 0.4, 3, 0.02), brushed, -0.12, TOP + 0.03, 0);
  add(new RoundedBoxGeometry(0.4, 0.04, 0.05, 2, 0.015), chrome, -0.12, TOP + 0.075, 0.15);
  add(new RoundedBoxGeometry(0.4, 0.04, 0.05, 2, 0.015), chrome, -0.12, TOP + 0.075, -0.15);
  add(knurled(0.25, 0.13, 60, 0.016), chrome, 0.66, TOP + 0.065, -0.05);
  add(new THREE.CylinderGeometry(0.19, 0.19, 0.02, 64), black, 0.66, TOP + 0.14, -0.05);
  add(new THREE.CylinderGeometry(0.075, 0.085, 0.1, 48), chrome, 1.0, TOP + 0.05, 0.16);
  add(new THREE.CylinderGeometry(0.05, 0.05, 0.05, 48), brushed, 1.0, TOP + 0.12, 0.16);
  const lever = add(new RoundedBoxGeometry(0.62, 0.035, 0.11, 2, 0.015), chrome, 1.0, TOP + 0.02, -0.26, 0, deg(28), 0);
  lever.position.x += 0.12;
  add(new THREE.CylinderGeometry(0.06, 0.06, 0.1, 32), black, 1.36, TOP + 0.03, -0.42);

  // strap lugs on the ends
  for (const s of [-1, 1]) add(new THREE.TorusGeometry(0.07, 0.022, 16, 48), chrome, s * (W / 2 + 0.03), 0.48, 0, 0, Math.PI / 2, 0);
  // a self-timer lever beside the lens
  add(new RoundedBoxGeometry(0.1, 0.24, 0.06, 2, 0.03), chrome, -0.62, 0.06, Z0 + 0.03, 0, 0, deg(-20));

  g.rotation.set(deg(Number(p.tilt ?? 16)), deg(Number(p.turn ?? -28)), deg(Number(p.angle ?? -6)));
  return g;
}
