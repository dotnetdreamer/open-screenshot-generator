// Football art for the Kikzo template, modelled in code with three.js:
//   footballer  a chibi player, posed by joint directions. Options: kit=blue|red|green|white, skin=light|tan|brown|dark,
//               hair=spiky|curly|buzz, haircolor=dark|black|blond|ginger, face=grin|shout|happy|smile, pose=point|cheer|fist|ready|wave,
//               turn=<degrees>, lookx=, looky= (-1 to 1)
//   soccerball  the classic 12 pentagon ball; spin=<degrees>
//   goldboot    a golden boot trophy on a plinth
//   refcards    a yellow and a red referee card
//   whistle     a referee whistle on its cord ring
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

const deg = THREE.MathUtils.degToRad;
const col = (hex) => new THREE.Color(hex);
const V = (x, y, z) => new THREE.Vector3(x, y, z);
const UP = V(0, 1, 0), DOWN = V(0, -1, 0), FWD = V(0, 0, 1);

export const KITS = {
  blue: { shirt: '#2F6BFF', trim: '#FFFFFF', shorts: '#FFFFFF', socks: '#2F6BFF', band: '#FFFFFF', boots: '#17191F', sole: '#B8FF3C' },
  red: { shirt: '#F43B3B', trim: '#FFFFFF', shorts: '#F4F4F6', socks: '#F43B3B', band: '#FFFFFF', boots: '#F4F4F6', sole: '#F43B3B' },
  green: { shirt: '#19B35A', trim: '#FFFFFF', shorts: '#14161B', socks: '#19B35A', band: '#FFFFFF', boots: '#14161B', sole: '#B8FF3C' },
  white: { shirt: '#F5F6F8', trim: '#17191F', shorts: '#17191F', socks: '#F5F6F8', band: '#17191F', boots: '#17191F', sole: '#F5F6F8' },
};
const SKINS = { light: '#F2C6A0', tan: '#DDA376', brown: '#AE7049', dark: '#70432A' };
const HAIRS = { dark: '#2C1B12', black: '#17120F', blond: '#E4AE45', ginger: '#B9501E' };

// ------------------------------------------------------------------ materials
const skinMat = (c) => new THREE.MeshPhysicalMaterial({ color: col(c), roughness: 0.5, sheen: 0.45, sheenRoughness: 0.6, sheenColor: col('#FFD9C4'), clearcoat: 0.12, clearcoatRoughness: 0.55 });
const cloth = (c) => new THREE.MeshPhysicalMaterial({ color: col(c), roughness: 0.6, sheen: 0.7, sheenRoughness: 0.45, sheenColor: col('#FFFFFF').lerp(col(c), 0.5) });
const gloss = (c, o = {}) => new THREE.MeshPhysicalMaterial({ color: col(c), roughness: 0.24, clearcoat: 1, clearcoatRoughness: 0.12, ...o });

const mesh = (geo, mat) => new THREE.Mesh(geo, mat);
// A capsule from point a to point b (both ends rounded), radius r.
function bone(a, b, r, mat, seg = 32) {
  const d = b.clone().sub(a), len = d.length();
  const m = mesh(new THREE.CapsuleGeometry(r, Math.max(0.0001, len), 12, seg), mat);
  m.position.copy(a).add(b).multiplyScalar(0.5);
  m.quaternion.setFromUnitVectors(UP, d.normalize());
  return m;
}
// An open-ended tube from a to b with radii ra (at a) and rb (at b).
function tube(a, b, ra, rb, mat, seg = 40) {
  const d = b.clone().sub(a), len = d.length();
  const m = mesh(new THREE.CylinderGeometry(rb, ra, len, seg, 1, false), mat);
  m.position.copy(a).add(b).multiplyScalar(0.5);
  m.quaternion.setFromUnitVectors(UP, d.normalize());
  return m;
}
const lathe = (pts, segs = 96) => new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(r, y)), segs);
const unit = (a) => V(...a).normalize();

// ------------------------------------------------------------------ head
const R = 0.6;
const HS = V(1.0, 0.97, 0.94); // head radii scale
/** A point on the head and its normal: theta degrees round from the front (+ toward the player's left, +x), phi degrees up. */
function onHead(theta, phi, r = R) {
  const t = deg(theta), p = deg(phi);
  const d = V(Math.sin(t) * Math.cos(p), Math.sin(p), Math.cos(t) * Math.cos(p));
  const ax = V(r * HS.x, r * HS.y, r * HS.z);
  const s = 1 / Math.sqrt((d.x / ax.x) ** 2 + (d.y / ax.y) ** 2 + (d.z / ax.z) ** 2);
  const point = d.multiplyScalar(s);
  const normal = V(point.x / ax.x ** 2, point.y / ax.y ** 2, point.z / ax.z ** 2).normalize();
  return { point, normal };
}
function placeOnHead(obj, theta, phi, lift = 0, r = R) {
  const { point, normal } = onHead(theta, phi, r);
  obj.position.copy(point).addScaledVector(normal, lift);
  obj.quaternion.setFromUnitVectors(FWD, normal);
  return obj;
}

const FM = {
  white: () => new THREE.MeshPhysicalMaterial({ color: col('#FFFFFF'), roughness: 0.15, clearcoat: 1, clearcoatRoughness: 0.08 }),
  iris: (c) => new THREE.MeshPhysicalMaterial({ color: col(c), roughness: 0.2, clearcoat: 1, clearcoatRoughness: 0.05 }),
  black: () => new THREE.MeshPhysicalMaterial({ color: col('#0E0A08'), roughness: 0.1, clearcoat: 1, clearcoatRoughness: 0.05 }),
  shine: () => new THREE.MeshBasicMaterial({ color: col('#FFFFFF') }),
  mouth: () => new THREE.MeshPhysicalMaterial({ color: col('#4B1216'), roughness: 0.4, clearcoat: 0.5 }),
  tongue: () => new THREE.MeshPhysicalMaterial({ color: col('#F2707A'), roughness: 0.45 }),
  teeth: () => new THREE.MeshPhysicalMaterial({ color: col('#FFFFFF'), roughness: 0.25, clearcoat: 0.6 }),
  blush: () => new THREE.MeshStandardMaterial({ color: col('#FF7F7F'), roughness: 0.8, transparent: true, opacity: 0.32 }),
};

function eye(theta, phi, look, skin, o = {}) {
  const g = new THREE.Group();
  const sclera = mesh(new THREE.SphereGeometry(1, 48, 32), FM.white());
  sclera.scale.set(0.125, 0.155, 0.06);
  const iris = mesh(new THREE.SphereGeometry(1, 40, 24), FM.iris(o.iris || '#5A3218'));
  iris.scale.set(0.085, 0.1, 0.035);
  iris.position.set(look.x * 0.035, look.y * 0.04 - 0.005, 0.042);
  const pupil = mesh(new THREE.SphereGeometry(1, 32, 16), FM.black());
  pupil.scale.set(0.048, 0.058, 0.02);
  pupil.position.set(iris.position.x, iris.position.y, 0.066);
  const s1 = mesh(new THREE.SphereGeometry(1, 16, 12), FM.shine());
  s1.scale.set(0.028, 0.032, 0.01);
  s1.position.set(iris.position.x - 0.03, iris.position.y + 0.04, 0.08);
  const s2 = mesh(new THREE.SphereGeometry(1, 12, 8), FM.shine());
  s2.scale.set(0.013, 0.015, 0.008);
  s2.position.set(iris.position.x + 0.035, iris.position.y - 0.035, 0.08);
  // upper lid: a skin cap over the top of the eye, tilted for a determined look
  const lid = mesh(new THREE.SphereGeometry(1, 40, 24, 0, Math.PI * 2, 0, Math.PI * 0.42), skinMat(skin));
  lid.scale.set(0.138, 0.168, 0.075);
  lid.rotation.x = deg(-14);
  lid.rotation.z = deg(o.lidTilt || 0);
  lid.position.y = o.lidDrop ?? -0.02;
  const lash = mesh(new THREE.TorusGeometry(0.128, 0.013, 10, 48, Math.PI * 0.95), FM.black());
  lash.rotation.z = deg(2 + (o.lidTilt || 0));
  lash.position.set(0, -0.002 + (o.lidDrop ?? -0.02) * 0.6, 0.03);
  lash.scale.set(1, 1.05, 1);
  g.add(sclera, iris, pupil, s1, s2, lid, lash);
  return placeOnHead(g, theta, phi, -0.025);
}

function eyeHappy(theta, phi) {
  const arc = mesh(new THREE.TorusGeometry(0.1, 0.026, 14, 48, Math.PI), FM.black());
  arc.position.y = -0.04;
  const g = new THREE.Group();
  g.add(arc);
  return placeOnHead(g, theta, phi, -0.004);
}

function brow(theta, phi, angle, color) {
  const m = mesh(new THREE.CapsuleGeometry(0.032, 0.15, 8, 16), gloss(color, { roughness: 0.4, clearcoat: 0.4 }));
  m.rotation.z = deg(90 + angle);
  const g = new THREE.Group();
  g.add(m);
  return placeOnHead(g, theta, phi, 0.0);
}

function mouthOpen(scaleY = 1, width = 1) {
  const s = new THREE.Shape();
  s.moveTo(-0.15, 0.02);
  s.quadraticCurveTo(0, 0.06, 0.15, 0.02);
  s.bezierCurveTo(0.13, -0.16, -0.13, -0.16, -0.15, 0.02);
  const g = new THREE.Group();
  const lip = mesh(new THREE.ExtrudeGeometry(s, { depth: 0.04, bevelEnabled: true, bevelThickness: 0.012, bevelSize: 0.012, bevelSegments: 4, curveSegments: 40 }), FM.mouth());
  const teeth = mesh(new RoundedBoxGeometry(0.22, 0.045, 0.03, 3, 0.012), FM.teeth());
  teeth.position.set(0, 0.0, 0.045);
  const tongue = mesh(new THREE.SphereGeometry(1, 32, 16), FM.tongue());
  tongue.scale.set(0.075, 0.04, 0.03);
  tongue.position.set(0, -0.085, 0.045);
  g.add(lip, teeth, tongue);
  g.scale.set(width, scaleY, 1);
  return g;
}

function mouthSmile() {
  const g = new THREE.Group();
  const arc = mesh(new THREE.TorusGeometry(0.1, 0.022, 14, 48, Math.PI * 0.9), FM.mouth());
  arc.rotation.z = Math.PI + Math.PI * 0.05;
  arc.position.y = 0.05;
  g.add(arc);
  return g;
}

function spikeGeo(len, b) {
  return lathe([[0, 0], [b, 0], [b * 0.97, len * 0.18], [b * 0.8, len * 0.44], [b * 0.48, len * 0.72], [b * 0.17, len * 0.92], [0, len]], 40);
}

function hair(style, color) {
  const g = new THREE.Group();
  const mat = gloss(color, { roughness: 0.38, clearcoat: 0.7, clearcoatRoughness: 0.3, sheen: 0.4, sheenColor: col('#FFFFFF').lerp(col(color), 0.6) });
  const capR = R * (style === 'buzz' ? 1.015 : 1.035);
  const cap = mesh(new THREE.SphereGeometry(capR, 96, 48, 0, Math.PI * 2, 0, style === 'buzz' ? 1.25 : 1.48), mat);
  cap.scale.copy(HS);
  cap.rotation.x = deg(style === 'buzz' ? -22 : -7);
  g.add(cap);
  if (style === 'spiky') {
    // [theta, phi, length, base radius, weights for (normal, up, forward, the player's left)]
    const S = [
      [0, 80, 0.52, 0.27, [0.3, 1, -0.45, 0]], [36, 68, 0.5, 0.26, [0.6, 1, -0.4, 0]], [-36, 68, 0.5, 0.26, [0.6, 1, -0.4, 0]],
      [76, 52, 0.42, 0.24, [1, 0.55, -0.45, 0]], [-76, 52, 0.42, 0.24, [1, 0.55, -0.45, 0]],
      [122, 50, 0.42, 0.25, [1, 0.45, -0.6, 0]], [-122, 50, 0.42, 0.25, [1, 0.45, -0.6, 0]],
      [168, 48, 0.44, 0.26, [1, 0.4, -0.7, 0]], [-168, 48, 0.44, 0.26, [1, 0.4, -0.7, 0]],
      // the fringe: flat blades lying on the forehead, swept toward the player's left
      [-42, 60, 0.46, 0.21, [0.2, -0.55, 0.6, 0.5], 0.55], [-14, 64, 0.5, 0.22, [0.15, -0.6, 0.62, 0.45], 0.55], [16, 62, 0.44, 0.2, [0.2, -0.58, 0.58, 0.5], 0.55], [44, 54, 0.36, 0.17, [0.35, -0.55, 0.45, 0.5], 0.6],
    ];
    for (const [t, p, len, b, w, flat = 0.82] of S) {
      const { point, normal } = onHead(t, p, R * 1.02);
      const dir = normal.clone().multiplyScalar(w[0]).addScaledVector(UP, w[1]).addScaledVector(FWD, w[2]).addScaledVector(V(1, 0, 0), w[3]).normalize();
      const s = mesh(spikeGeo(len, b), mat);
      s.position.copy(point).addScaledVector(normal, -0.06);
      s.quaternion.setFromUnitVectors(UP, dir);
      s.scale.set(1, 1, flat);
      g.add(s);
    }
  } else if (style === 'curly') {
    let k = 0;
    for (let p = 30; p <= 88; p += 14) {
      const n = Math.max(1, Math.round(14 * Math.cos(deg(p))));
      for (let i = 0; i < n; i++) {
        const t = (i / n) * 360 + (k % 2) * (180 / n);
        if (p < 44 && Math.abs(((t + 540) % 360) - 180) > 130) continue; // keep the forehead clear
        const { point, normal } = onHead(t, p, R * 1.03);
        const r = 0.15 + 0.03 * Math.sin(i * 2.3 + p);
        const ball = mesh(new THREE.SphereGeometry(r, 32, 20), mat);
        ball.position.copy(point).addScaledVector(normal, 0.02);
        g.add(ball);
      }
      k++;
    }
  }
  return g;
}

function head(o) {
  const g = new THREE.Group();
  const skin = skinMat(o.skin);
  const skull = mesh(new THREE.SphereGeometry(R, 128, 96), skin);
  skull.scale.copy(HS);
  g.add(skull);
  // ears
  for (const sx of [-1, 1]) {
    const ear = mesh(new THREE.SphereGeometry(1, 32, 24), skin);
    ear.scale.set(0.07, 0.13, 0.1);
    const { point } = onHead(sx * 90, -6);
    ear.position.copy(point).add(V(sx * 0.02, 0, -0.02));
    ear.rotation.y = sx * deg(20);
    g.add(ear);
  }
  // nose and cheeks
  const nose = mesh(new THREE.SphereGeometry(1, 32, 24), skinMat(o.skin));
  nose.scale.set(0.06, 0.05, 0.05);
  placeOnHead(nose, 0, -9, 0.01);
  g.add(nose);
  for (const sx of [-1, 1]) {
    const c = mesh(new THREE.SphereGeometry(1, 24, 16), FM.blush());
    c.scale.set(0.11, 0.065, 0.02);
    placeOnHead(c, sx * 36, -16, -0.01);
    g.add(c);
  }
  const look = { x: Number(o.lookx || 0), y: Number(o.looky || 0) };
  const face = o.face || 'grin';
  const browColor = HAIRS[o.haircolor] || o.hairColor;
  if (face === 'happy') {
    g.add(eyeHappy(-22, 4), eyeHappy(22, 4));
    g.add(brow(-22, 22, -8, browColor), brow(22, 22, 8, browColor));
  } else {
    const fierce = face === 'grin' || face === 'shout';
    // theta -21 is the eye on the viewer's left; a negative tilt lowers its inner end (toward the nose)
    g.add(eye(-21, 2, look, o.skin, { lidTilt: fierce ? -12 : 0, lidDrop: fierce ? -0.008 : -0.035 }), eye(21, 2, look, o.skin, { lidTilt: fierce ? 12 : 0, lidDrop: fierce ? -0.008 : -0.035 }));
    // brows: inner ends low when fierce
    g.add(brow(-21, 18, fierce ? -18 : 4, browColor), brow(21, 18, fierce ? 18 : -4, browColor));
  }
  let m;
  if (face === 'shout') m = mouthOpen(1.7, 0.95);
  else if (face === 'smile') m = mouthSmile();
  else if (face === 'happy') m = mouthOpen(1.3, 1.1);
  else m = mouthOpen(1.05, 1.15);
  placeOnHead(m, 0, face === 'shout' ? -27 : -24, face === 'smile' ? -0.004 : -0.035);
  g.add(m);
  g.add(hair(o.hair || 'spiky', o.hairColor));
  return g;
}

// ------------------------------------------------------------------ body
// Poses give joint directions in the torso's frame (arms) and the hips' frame (legs): x is the player's left, y up, z forward.
const POSES = {
  ready: { lean: 4, twist: 0, headYaw: 0, headPitch: -4, headRoll: 0,
    armR: { up: [-0.45, -0.88, 0.12], fore: [-0.2, -0.6, 0.78], hand: 'fist' }, armL: { up: [0.45, -0.88, 0.12], fore: [0.2, -0.6, 0.78], hand: 'fist' },
    legR: { thigh: [-0.16, -1, 0.04], shin: [-0.12, -1, -0.04] }, legL: { thigh: [0.16, -1, 0.04], shin: [0.12, -1, -0.04] } },
  point: { lean: 6, twist: -10, headYaw: -14, headPitch: -2, headRoll: -4,
    armR: { up: [-0.86, 0.12, 0.5], fore: [-0.72, 0.3, 0.62], hand: 'point' }, armL: { up: [0.42, -0.86, 0.2], fore: [0.1, -0.35, 0.93], hand: 'fist' },
    legR: { thigh: [-0.2, -1, 0.06], shin: [-0.14, -1, -0.02] }, legL: { thigh: [0.14, -1, -0.04], shin: [0.1, -1, -0.08] } },
  cheer: { lean: -4, twist: 0, headYaw: 0, headPitch: 10, headRoll: 0,
    armR: { up: [-0.62, 0.76, 0.18], fore: [-0.18, 0.96, 0.2], hand: 'fist' }, armL: { up: [0.62, 0.76, 0.18], fore: [0.18, 0.96, 0.2], hand: 'fist' },
    legR: { thigh: [-0.2, -0.95, 0.1], shin: [-0.18, -0.96, -0.12] }, legL: { thigh: [0.2, -0.8, 0.56], shin: [0.12, -0.96, -0.24] } },
  fist: { lean: 2, twist: 8, headYaw: 8, headPitch: 6, headRoll: 6,
    armR: { up: [-0.55, 0.8, 0.22], fore: [-0.12, 0.98, 0.1], hand: 'fist' }, armL: { up: [0.4, -0.85, 0.32], fore: [-0.2, 0.1, 0.97], hand: 'fist' },
    legR: { thigh: [-0.18, -1, 0.02], shin: [-0.14, -1, -0.04] }, legL: { thigh: [0.2, -1, 0.1], shin: [0.16, -1, 0] } },
  wave: { lean: 2, twist: 6, headYaw: 6, headPitch: 0, headRoll: 6,
    armR: { up: [-0.8, 0.45, 0.25], fore: [-0.3, 0.95, 0.1], hand: 'open' }, armL: { up: [0.45, -0.88, 0.12], fore: [0.2, -0.6, 0.78], hand: 'fist' },
    legR: { thigh: [-0.16, -1, 0.04], shin: [-0.12, -1, -0.04] }, legL: { thigh: [0.16, -1, 0.04], shin: [0.12, -1, -0.04] } },
};

const L = { pelvisY: 1.0, hipX: 0.19, thigh: 0.4, shin: 0.38, shX: 0.43, shY: 0.64, upper: 0.32, fore: 0.3 };

function hand(at, dir, kind, skin) {
  const g = new THREE.Group();
  const mat = skinMat(skin);
  const fist = mesh(new THREE.SphereGeometry(0.13, 40, 28), mat);
  fist.scale.set(1, 1.08, 0.92);
  g.add(fist);
  const thumb = bone(V(0.07, 0.02, 0.05), V(0.05, -0.06, 0.1), 0.045, mat);
  g.add(thumb);
  if (kind === 'point') {
    const finger = bone(V(0, -0.06, 0.03), V(0, -0.27, 0.05), 0.045, mat);
    g.add(finger);
  } else if (kind === 'open') {
    fist.scale.set(1.05, 1.15, 0.7);
    for (let i = 0; i < 4; i++) g.add(bone(V(-0.07 + i * 0.047, -0.08, 0), V(-0.09 + i * 0.06, -0.24 + Math.abs(i - 1.5) * 0.02, 0), 0.032, mat));
  }
  g.position.copy(at);
  g.quaternion.setFromUnitVectors(DOWN, dir.clone().normalize());
  return g;
}

function sockTexture(kit) {
  const c = document.createElement('canvas');
  c.width = 64; c.height = 256;
  const x = c.getContext('2d');
  x.fillStyle = kit.socks; x.fillRect(0, 0, 64, 256);
  x.fillStyle = kit.band; x.fillRect(0, 26, 64, 22); x.fillRect(0, 62, 64, 12);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function boot(ankle, shinDir, kit) {
  const g = new THREE.Group();
  const up = shinDir.clone().negate().normalize();
  const fwd = FWD.clone().addScaledVector(up, -FWD.dot(up)).normalize();
  const side = new THREE.Vector3().crossVectors(up, fwd).normalize();
  const basis = new THREE.Matrix4().makeBasis(side, up, fwd);
  g.quaternion.setFromRotationMatrix(basis);
  g.position.copy(ankle);
  const upper = mesh(new THREE.CapsuleGeometry(0.12, 0.2, 12, 32), gloss(kit.boots, { roughness: 0.3 }));
  upper.rotation.x = Math.PI / 2;
  upper.scale.set(1.0, 1.0, 0.82);
  upper.position.set(0, -0.09, 0.08);
  const sole = mesh(new RoundedBoxGeometry(0.25, 0.05, 0.5, 4, 0.02), gloss(kit.sole, { roughness: 0.35 }));
  sole.position.set(0, -0.19, 0.08);
  const collar = mesh(new THREE.TorusGeometry(0.115, 0.03, 12, 40), gloss(kit.boots));
  collar.rotation.x = Math.PI / 2;
  collar.position.set(0, -0.02, 0.0);
  g.add(upper, sole, collar);
  return g;
}

export function footballer(params) {
  const kit = KITS[params.kit] || KITS.blue;
  const skin = SKINS[params.skin] || SKINS.tan;
  const hairColor = HAIRS[params.haircolor] || HAIRS.dark;
  const pose = POSES[params.pose] || POSES.ready;
  const root = new THREE.Group();
  const skinM = skinMat(skin);

  // ---- hips, shorts and legs (root frame)
  const pelvis = V(0, L.pelvisY, 0);
  const shorts = cloth(kit.shorts);
  const hips = mesh(lathe([[0, 0.16], [0.36, 0.16], [0.41, 0.1], [0.44, 0.0], [0.45, -0.1], [0.43, -0.18], [0.3, -0.23], [0, -0.24]]), shorts);
  hips.scale.set(1, 1, 0.78);
  hips.position.copy(pelvis);
  root.add(hips);
  for (const [side, sx] of [['legR', -1], ['legL', 1]]) {
    const p = pose[side];
    const hip = V(sx * L.hipX, L.pelvisY - 0.02, 0);
    const knee = hip.clone().addScaledVector(unit(p.thigh), L.thigh);
    const ankle = knee.clone().addScaledVector(unit(p.shin), L.shin);
    root.add(bone(hip, knee, 0.135, skinM), bone(knee, ankle, 0.12, skinM));
    root.add(bone(hip.clone().add(V(0, 0.02, 0)), hip.clone().addScaledVector(unit(p.thigh), 0.17), 0.195, shorts));
    const sockTop = knee.clone().addScaledVector(unit(p.shin), 0.06);
    const sock = tube(sockTop, ankle.clone().addScaledVector(unit(p.shin), 0.02), 0.138, 0.128, new THREE.MeshPhysicalMaterial({ map: sockTexture(kit), roughness: 0.65, sheen: 0.2, sheenColor: col('#FFFFFF') }));
    root.add(sock);
    root.add(boot(ankle, unit(p.shin), kit));
  }

  // ---- torso (leans and twists about the pelvis)
  const torso = new THREE.Group();
  torso.position.copy(pelvis);
  torso.rotation.set(deg(pose.lean || 0), deg(pose.twist || 0), 0);
  root.add(torso);
  const shirt = cloth(kit.shirt);
  const body = mesh(lathe([[0, -0.1], [0.37, -0.1], [0.4, 0.02], [0.42, 0.2], [0.45, 0.42], [0.49, 0.58], [0.5, 0.66], [0.46, 0.75], [0.32, 0.81], [0.16, 0.84], [0, 0.84]]), shirt);
  body.scale.set(1, 1, 0.74);
  torso.add(body);
  const trim = gloss(kit.trim, { roughness: 0.4, clearcoat: 0.3 });
  const collar = mesh(new THREE.TorusGeometry(0.17, 0.035, 16, 48), trim);
  collar.rotation.x = Math.PI / 2;
  collar.scale.set(1, 0.8, 1);
  collar.position.set(0, 0.835, 0.0);
  torso.add(collar);
  // a plain crest on the chest
  const crest = new THREE.Shape();
  crest.moveTo(-0.07, 0.08); crest.lineTo(0.07, 0.08); crest.lineTo(0.07, 0.0); crest.quadraticCurveTo(0.06, -0.07, 0, -0.1); crest.quadraticCurveTo(-0.06, -0.07, -0.07, 0.0); crest.closePath();
  const crestM = mesh(new THREE.ExtrudeGeometry(crest, { depth: 0.015, bevelEnabled: true, bevelThickness: 0.008, bevelSize: 0.008, bevelSegments: 3 }), gloss(kit.trim));
  crestM.position.set(0.2, 0.5, 0.36);
  crestM.rotation.y = deg(18);
  torso.add(crestM);
  const neck = mesh(new THREE.CylinderGeometry(0.14, 0.15, 0.2, 32), skinM);
  neck.position.set(0, 0.9, 0);
  torso.add(neck);

  // arms
  for (const [side, sx] of [['armR', -1], ['armL', 1]]) {
    const p = pose[side];
    const sh = V(sx * L.shX, L.shY, 0);
    const el = sh.clone().addScaledVector(unit(p.up), L.upper);
    const wr = el.clone().addScaledVector(unit(p.fore), L.fore);
    torso.add(bone(sh, el, 0.11, skinM), bone(el, wr, 0.1, skinM));
    const sleeveEnd = sh.clone().addScaledVector(unit(p.up), 0.2);
    torso.add(tube(sh.clone().addScaledVector(unit(p.up), -0.04), sleeveEnd, 0.17, 0.155, shirt));
    const cuff = mesh(new THREE.TorusGeometry(0.152, 0.024, 12, 40), trim);
    cuff.position.copy(sleeveEnd);
    cuff.quaternion.setFromUnitVectors(FWD, unit(p.up));
    torso.add(cuff);
    torso.add(mesh(new THREE.SphereGeometry(0.17, 32, 24), shirt).translateX(sh.x).translateY(sh.y));
    torso.add(hand(wr.clone().addScaledVector(unit(p.fore), 0.06), unit(p.fore), p.hand, skin));
  }

  // head
  const h = head({ ...params, skin, hairColor, hair: params.hair || 'spiky' });
  h.position.set(0, 1.36, 0.03);
  h.rotation.set(deg(pose.headPitch || 0), deg(pose.headYaw || 0), deg(pose.headRoll || 0), 'YXZ');
  torso.add(h);

  root.rotation.y = deg(Number(params.turn || 0));
  if (params.mirror) {
    // three.js flips the face winding of mirrored meshes itself
    const m = new THREE.Group();
    m.add(root);
    m.scale.x = -1;
    return m;
  }
  return root;
}

// ------------------------------------------------------------------ the ball
function ballTexture(w = 2048, h = 1024) {
  const phi = (1 + Math.sqrt(5)) / 2;
  const verts = [[0, 1, phi], [0, -1, phi], [0, 1, -phi], [0, -1, -phi], [1, phi, 0], [-1, phi, 0], [1, -phi, 0], [-1, -phi, 0], [phi, 0, 1], [-phi, 0, 1], [phi, 0, -1], [-phi, 0, -1]].map((a) => V(...a).normalize());
  const nb = verts.map((c) => verts.filter((n) => n !== c && c.dot(n) > 0.4));
  const edges = [];
  verts.forEach((c, i) => verts.forEach((n, j) => { if (j > i && c.dot(n) > 0.4) edges.push([c, n, new THREE.Vector3().crossVectors(c, n).normalize()]); }));
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  const ctx = cv.getContext('2d');
  const img = ctx.createImageData(w, h);
  const S = 0.193, SEAM = 0.012;
  const p = V(0, 0, 0);
  for (let j = 0; j < h; j++) {
    const th = ((j + 0.5) / h) * Math.PI;
    for (let i = 0; i < w; i++) {
      const ph = ((i + 0.5) / w) * Math.PI * 2;
      p.set(-Math.cos(ph) * Math.sin(th), Math.cos(th), Math.sin(ph) * Math.sin(th));
      let best = 0, bd = -2;
      for (let k = 0; k < 12; k++) { const d = p.dot(verts[k]); if (d > bd) { bd = d; best = k; } }
      const c = verts[best];
      let e = 9;
      for (const n of nb[best]) e = Math.min(e, bd - p.dot(n));
      const inPent = e > S;
      let seam = Math.abs(e - S) < SEAM * 1.1;
      if (!seam && !inPent) {
        for (const [a, b, nrm] of edges) {
          if (Math.abs(p.dot(nrm)) < SEAM * 0.9) {
            const ang = Math.acos(Math.max(-1, Math.min(1, p.dot(a))));
            const total = Math.acos(a.dot(b));
            const along = ang / total;
            if (along > 0.33 && along < 0.67 && p.dot(a) > 0 && p.dot(b) > 0) { seam = true; break; }
          }
        }
      }
      const o = (j * w + i) * 4;
      let r = 246, g = 246, bb = 242;
      if (inPent) { r = 24; g = 26; bb = 31; }
      if (seam) { r = inPent ? 10 : 150; g = inPent ? 10 : 152; bb = inPent ? 12 : 156; }
      img.data[o] = r; img.data[o + 1] = g; img.data[o + 2] = bb; img.data[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

export function soccerball(params) {
  const g = new THREE.Group();
  const m = mesh(new THREE.SphereGeometry(1, 160, 120), new THREE.MeshPhysicalMaterial({ map: ballTexture(), roughness: 0.38, clearcoat: 0.7, clearcoatRoughness: 0.2 }));
  g.add(m);
  g.rotation.set(deg(20), deg(Number(params.spin ?? 30)), deg(-12));
  return g;
}

// ------------------------------------------------------------------ the golden boot
export function goldboot() {
  const g = new THREE.Group();
  const gold = new THREE.MeshPhysicalMaterial({ color: col('#FFD25C'), metalness: 1, roughness: 0.16, clearcoat: 0.7, clearcoatRoughness: 0.1 });
  const goldDark = new THREE.MeshPhysicalMaterial({ color: col('#F0B43A'), metalness: 1, roughness: 0.28 });
  // side profile of a low football boot (x toward the toe, y up), extruded across and rounded by the bevel
  const s = new THREE.Shape();
  s.moveTo(-0.6, 0.04);
  s.bezierCurveTo(-0.7, 0.12, -0.7, 0.36, -0.64, 0.5);
  s.bezierCurveTo(-0.6, 0.6, -0.52, 0.64, -0.42, 0.62);
  s.bezierCurveTo(-0.34, 0.6, -0.26, 0.56, -0.16, 0.56);
  s.bezierCurveTo(0.0, 0.54, 0.16, 0.42, 0.34, 0.32);
  s.bezierCurveTo(0.52, 0.24, 0.7, 0.22, 0.8, 0.16);
  s.bezierCurveTo(0.88, 0.1, 0.86, 0.02, 0.76, 0.0);
  s.lineTo(-0.5, 0.0);
  s.quadraticCurveTo(-0.58, 0.0, -0.6, 0.04);
  const body = mesh(new THREE.ExtrudeGeometry(s, { depth: 0.2, bevelEnabled: true, bevelThickness: 0.11, bevelSize: 0.1, bevelSegments: 12, curveSegments: 60 }), gold);
  body.position.z = -0.1;
  const collar = mesh(new THREE.TorusGeometry(1, 0.035, 16, 64), goldDark);
  collar.scale.set(0.22, 0.17, 1);
  collar.rotation.set(Math.PI / 2, 0, deg(8));
  collar.position.set(-0.4, 0.69, 0);
  const tab = mesh(new RoundedBoxGeometry(0.1, 0.22, 0.14, 3, 0.04), goldDark);
  tab.position.set(-0.66, 0.6, 0);
  tab.rotation.z = deg(-12);
  // the ankle opening
  const opening = mesh(new THREE.SphereGeometry(1, 40, 20), new THREE.MeshPhysicalMaterial({ color: col('#3A2606'), metalness: 0.6, roughness: 0.5 }));
  opening.scale.set(0.2, 0.05, 0.17);
  opening.position.set(-0.4, 0.66, 0);
  opening.rotation.z = deg(8);
  const sole = mesh(new RoundedBoxGeometry(1.62, 0.07, 0.52, 4, 0.03), goldDark);
  sole.position.set(0.1, -0.06, 0);
  const studs = [];
  for (const sx of [-0.48, -0.3, 0.24, 0.44, 0.64]) {
    for (const sz of [-0.15, 0.15]) {
      const st = mesh(new THREE.CylinderGeometry(0.045, 0.032, 0.1, 20), goldDark);
      st.position.set(sx, -0.14, sz);
      studs.push(st);
    }
  }
  const laces = [];
  for (let i = 0; i < 4; i++) {
    const l = mesh(new RoundedBoxGeometry(0.06, 0.045, 0.44, 3, 0.018), goldDark);
    l.position.set(0.22 - i * 0.13, 0.48 + i * 0.055, 0);
    l.rotation.z = deg(-24);
    laces.push(l);
  }
  const boot = new THREE.Group();
  boot.add(body, opening, collar, tab, sole, ...studs, ...laces);
  boot.position.y = 0.6;
  boot.rotation.z = deg(6);
  // plinth
  const base = mesh(lathe([[0, 0], [0.72, 0], [0.74, 0.04], [0.74, 0.18], [0.68, 0.22], [0.6, 0.24], [0.6, 0.3], [0.5, 0.36], [0, 0.36]], 96), new THREE.MeshPhysicalMaterial({ color: col('#1A1D22'), roughness: 0.25, clearcoat: 1, clearcoatRoughness: 0.1 }));
  const band = mesh(new THREE.CylinderGeometry(0.745, 0.745, 0.06, 96, 1, true), gold);
  band.position.y = 0.11;
  const post = mesh(new THREE.CylinderGeometry(0.16, 0.22, 0.24, 48), gold);
  post.position.y = 0.46;
  g.add(base, band, post, boot);
  g.rotation.set(deg(16), deg(-38), 0);
  return g;
}

// ------------------------------------------------------------------ referee cards and whistle
export function refcards() {
  const g = new THREE.Group();
  const card = (color, x, y, rz) => {
    const m = mesh(new RoundedBoxGeometry(0.66, 0.94, 0.035, 6, 0.06), gloss(color, { roughness: 0.18 }));
    m.position.set(x, y, 0);
    m.rotation.z = deg(rz);
    return m;
  };
  const yellow = card('#FFDC2A', -0.18, 0.04, 12);
  yellow.position.z = -0.03;
  const red = card('#FF2E2E', 0.18, -0.02, -10);
  g.add(yellow, red);
  g.rotation.set(deg(-12), deg(24), deg(4));
  return g;
}

export function whistle(params) {
  const g = new THREE.Group();
  const mat = gloss(params.color || '#B8FF3C', { roughness: 0.2 });
  const chrome = new THREE.MeshPhysicalMaterial({ color: col('#E9EDF2'), metalness: 1, roughness: 0.15 });
  const chamber = mesh(new THREE.CylinderGeometry(0.42, 0.42, 0.5, 64), mat);
  chamber.rotation.x = Math.PI / 2;
  const mouth = mesh(new RoundedBoxGeometry(0.8, 0.26, 0.5, 6, 0.08), mat);
  mouth.position.set(0.5, 0.2, 0);
  const hole = mesh(new RoundedBoxGeometry(0.16, 0.06, 0.4, 3, 0.02), new THREE.MeshPhysicalMaterial({ color: col('#20242A'), roughness: 0.6 }));
  hole.position.set(0.12, 0.42, 0);
  const ring = mesh(new THREE.TorusGeometry(0.16, 0.035, 16, 48), chrome);
  ring.position.set(-0.46, 0.3, 0);
  g.add(chamber, mouth, hole, ring);
  g.rotation.set(deg(18), deg(-28), deg(-10));
  return g;
}
