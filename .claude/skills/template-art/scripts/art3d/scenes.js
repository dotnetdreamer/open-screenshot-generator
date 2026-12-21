// 3D scenes drawn with three.js, rendered by render3d.js through stage.html.
// render(name, size, params) builds the scene named `name` on a transparent canvas.
//   mascot  the apricot mascot: face=happy|wink|grin, extra=none|shades|hat, lookx= and looky= (-1 to 1, where
//           open eyes look), turn=<degrees>, tilt=<degrees>
//   stage options for any scene: tone=aces|neutral|agx|none, exp=, env=, key=, rim= (light strengths), margin=, lift=,
//           fov= (the lens, 22 degrees unless given)
//   sunscreen, juice, sunglasses, sunhat, beachball  props
//   footballer, soccerball, goldboot, refcards, whistle  football art, see football.js for their options
//   poolring, watermelon, lollipop, discoball, cassette, headphones, kettlebell, microphone, icecream
//           party and playlist props, see party.js for their options
//   stethoscope, medshield, medplus, puffyheart, capsule, cloudring, dna
//           medical study props, see medical.js for their options
//   medal   a round award medal, see steps.js for its options
//   airliner, earthnight, nightglobe  flight art, see flight.js for their options
//   appforward, checkshield  Textferry's app icon and shield, see forward.js for their options
//   vintagecamera  Orlume's chrome rangefinder camera, see camera.js for its options
//   carrot, banana, drumstick, broccoli, egg, tomato, mushroom, peapod, skillet, minifridge
//           Larderbee's food and kitchen props, see pantry.js for their options
//   peacehand, wandhand  Daisynap's cartoon hands, see hands.js for their options
//   phonenap, meadow  Daisynap's napping phone and its daisy meadow, see nap.js for their options
//   ornateframe, modernframe, stilllife  Gildpop's picture frames and the still lifes its paintings are made from,
//           see gallery.js for their options
//   brain, flask  Hmmwise's glossy brain and potion flask, see study.js for their options
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { footballer, soccerball, goldboot, refcards, whistle } from './football.js';
import { poolring, watermelon, lollipop, discoball, cassette, headphones, kettlebell, microphone, icecream, PARTY_FONTS } from './party.js';
import { stethoscope, medshield, medplus, puffyheart, capsule, cloudring, dna } from './medical.js';
import { medal } from './steps.js';
import { airliner, earthnight, nightglobe } from './flight.js';
import { appforward, checkshield } from './forward.js';
import { vintagecamera } from './camera.js';
import { carrot, banana, drumstick, broccoli, egg, tomato, mushroom, peapod, skillet, minifridge } from './pantry.js';
import { peacehand, wandhand } from './hands.js';
import { phonenap, meadow } from './nap.js';
import { ornateframe, modernframe, stilllife } from './gallery.js';
import { brain, flask } from './study.js';

const deg = THREE.MathUtils.degToRad;
const col = (hex) => new THREE.Color(hex);
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// ---------------------------------------------------------------- stage
function stage(size, p = {}) {
  const canvas = document.createElement('canvas');
  document.body.appendChild(canvas);
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(1);
  renderer.setSize(size, size, false);
  renderer.toneMapping = { aces: THREE.ACESFilmicToneMapping, neutral: THREE.NeutralToneMapping, agx: THREE.AgXToneMapping, none: THREE.NoToneMapping }[p.tone || 'aces'];
  renderer.toneMappingExposure = Number(p.exp || 0.82);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.setClearColor(0x000000, 0);
  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.03).texture;
  scene.environmentIntensity = Number(p.env || 0.35);
  const key = new THREE.DirectionalLight(0xffffff, Number(p.key || 1.3));
  key.position.set(-3, 5, 6);
  const rim = new THREE.DirectionalLight(0xffe2c6, Number(p.rim || 1.2));
  rim.position.set(5, 2.5, -4);
  const fill = new THREE.DirectionalLight(0xffd8c4, 0.45);
  fill.position.set(3, -3, 5);
  scene.add(key, rim, fill);
  const camera = new THREE.PerspectiveCamera(22, 1, 0.1, 100);
  return { renderer, scene, camera };
}

function frame(camera, object, margin = 1.05, lift = 0.1) {
  const box = new THREE.Box3().setFromObject(object);
  const sphere = box.getBoundingSphere(new THREE.Sphere());
  const dist = (sphere.radius * margin) / Math.sin(deg(camera.fov) / 2);
  const dir = new THREE.Vector3(0, lift, 1).normalize();
  camera.position.copy(sphere.center).addScaledVector(dir, dist);
  camera.lookAt(sphere.center);
  camera.near = dist / 20;
  camera.far = dist * 4;
  camera.updateProjectionMatrix();
}

const glossy = (color, o = {}) => new THREE.MeshPhysicalMaterial({ color: col(color), roughness: 0.32, clearcoat: 0.8, clearcoatRoughness: 0.2, ...o });

function canvasTexture(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

function roundedRect(w, h, r) {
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

// ---------------------------------------------------------------- the apricot mascot
const AX = new THREE.Vector3(1.06, 0.96, 1.0); // body radii

/** A point on the body and its normal, theta degrees round from the front (positive toward +x), phi degrees up. */
function onBody(theta, phi) {
  const t = deg(theta), p = deg(phi);
  const d = new THREE.Vector3(Math.sin(t) * Math.cos(p), Math.sin(p), Math.cos(t) * Math.cos(p));
  const s = 1 / Math.sqrt((d.x / AX.x) ** 2 + (d.y / AX.y) ** 2 + (d.z / AX.z) ** 2);
  const point = d.multiplyScalar(s);
  const normal = new THREE.Vector3(point.x / AX.x ** 2, point.y / AX.y ** 2, point.z / AX.z ** 2).normalize();
  return { point, normal };
}
function placeOn(obj, theta, phi, lift = 0) {
  const { point, normal } = onBody(theta, phi);
  obj.position.copy(point).addScaledVector(normal, lift);
  obj.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), normal);
  return obj;
}

function body() {
  const geo = new THREE.SphereGeometry(1, 192, 144);
  const pos = geo.attributes.position;
  const colors = [];
  const low = col('#FF4E1F'), mid = col('#FF7F24'), top = col('#FFB02E'), blush = col('#FF3B3B');
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i) * AX.x, y = pos.getY(i) * AX.y, z = pos.getZ(i) * AX.z;
    const r = Math.hypot(x, z);
    // a dimple where the stem sits
    if (y > 0) y -= 0.16 * Math.exp(-(r * r) / 0.035) * smooth(0.5, 0.95, y);
    // the apricot's groove, down its left side
    const phi = Math.atan2(x, z);
    let d = phi + 1.05;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    const k = Math.exp(-(d * d) / 0.006) * (1 - Math.abs(y) ** 3);
    x -= Math.sin(phi) * 0.045 * k;
    z -= Math.cos(phi) * 0.045 * k;
    pos.setXYZ(i, x, y, z);
    const t = (y + 1) / 2;
    const c = low.clone().lerp(mid, Math.min(1, t * 1.25)).lerp(top, Math.max(0, t - 0.5) * 1.7);
    const b = Math.exp(-((phi - 0.95) ** 2) / 0.45 - ((y + 0.05) ** 2) / 0.35) * 0.32;
    c.lerp(blush, b);
    colors.push(c.r, c.g, c.b);
  }
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  const mat = new THREE.MeshPhysicalMaterial({
    vertexColors: true, roughness: 0.38, clearcoat: 0.55, clearcoatRoughness: 0.25,
    sheen: 0.25, sheenRoughness: 0.5, sheenColor: col('#FFD9B8'),
  });
  return new THREE.Mesh(geo, mat);
}

const M = {
  eye: () => new THREE.MeshPhysicalMaterial({ color: col('#24130B'), roughness: 0.12, clearcoat: 1, clearcoatRoughness: 0.05 }),
  white: () => new THREE.MeshBasicMaterial({ color: col('#FFFFFF') }),
  mouth: () => new THREE.MeshPhysicalMaterial({ color: col('#5C1418'), roughness: 0.35, clearcoat: 0.6 }),
  tongue: () => new THREE.MeshPhysicalMaterial({ color: col('#FF6F7E'), roughness: 0.4 }),
  cheek: () => new THREE.MeshStandardMaterial({ color: col('#FF6B7A'), roughness: 0.7, transparent: true, opacity: 0.62 }),
  line: () => new THREE.MeshPhysicalMaterial({ color: col('#2A140B'), roughness: 0.25, clearcoat: 0.8 }),
};

function eyeOpen(theta, phi, lookX = 0, lookY = 0) {
  const g = new THREE.Group();
  const ball = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 32), M.eye());
  ball.scale.set(0.13, 0.185, 0.08);
  const hi1 = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 16), M.white());
  hi1.scale.set(0.045, 0.055, 0.024);
  hi1.position.set(-0.04 + lookX * 0.035, 0.068 + lookY * 0.035, 0.066);
  const hi2 = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 12), M.white());
  hi2.scale.set(0.021, 0.025, 0.014);
  hi2.position.set(0.045 + lookX * 0.025, -0.056 + lookY * 0.025, 0.068);
  g.add(ball, hi1, hi2);
  return placeOn(g, theta, phi, -0.012);
}

function eyeClosed(theta, phi) {
  const arc = new THREE.Mesh(new THREE.TorusGeometry(0.1, 0.026, 16, 48, Math.PI), M.line());
  const g = new THREE.Group();
  arc.position.y = -0.03;
  g.add(arc);
  return placeOn(g, theta, phi, -0.004);
}

function mouthOpen(scale = 1) {
  const s = new THREE.Shape();
  s.moveTo(-0.13, 0.025);
  s.quadraticCurveTo(0, 0.05, 0.13, 0.025);
  s.bezierCurveTo(0.12, -0.13, -0.12, -0.13, -0.13, 0.025);
  const lip = new THREE.Mesh(new THREE.ExtrudeGeometry(s, { depth: 0.05, bevelEnabled: true, bevelThickness: 0.012, bevelSize: 0.012, bevelSegments: 4, curveSegments: 40 }), M.mouth());
  const tongue = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 16), M.tongue());
  tongue.scale.set(0.075, 0.042, 0.03);
  tongue.position.set(0, -0.058, 0.048);
  const g = new THREE.Group();
  g.add(lip, tongue);
  g.scale.setScalar(scale);
  return placeOn(g, 0, -19, -0.045);
}

function mouthSmile() {
  const g = new THREE.Group();
  const arc = new THREE.Mesh(new THREE.TorusGeometry(0.11, 0.026, 16, 48, Math.PI), M.line());
  arc.rotation.z = Math.PI;
  arc.position.y = 0.04;
  g.add(arc);
  return placeOn(g, 2, -15, -0.006);
}

function cheek(theta, phi) {
  const m = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 16), M.cheek());
  m.scale.set(0.15, 0.085, 0.022);
  return placeOn(m, theta, phi, -0.008);
}

function stemAndLeaf() {
  const g = new THREE.Group();
  const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.045, 0.24, 24), glossy('#6B3F22', { roughness: 0.5, clearcoat: 0.3 }));
  stem.position.set(0.02, 0.86, 0);
  stem.rotation.z = -0.25;
  const leafShape = new THREE.Shape();
  leafShape.moveTo(0, 0);
  leafShape.bezierCurveTo(0.12, 0.1, 0.34, 0.14, 0.52, 0.0);
  leafShape.bezierCurveTo(0.34, -0.11, 0.14, -0.09, 0, 0);
  const leaf = new THREE.Mesh(
    new THREE.ExtrudeGeometry(leafShape, { depth: 0.015, bevelEnabled: true, bevelThickness: 0.012, bevelSize: 0.012, bevelSegments: 3, curveSegments: 32 }),
    glossy('#13A045', { roughness: 0.3 })
  );
  leaf.position.set(0.06, 0.93, 0.02);
  leaf.rotation.set(-0.35, -0.5, 0.55);
  const vein = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.006, 0.42, 8), glossy('#178A3A'));
  vein.position.set(0.24, 0.0, 0.03);
  vein.rotation.z = Math.PI / 2;
  leaf.add(vein);
  g.add(stem, leaf);
  return g;
}

function sunglassesGroup(frameColor = '#FF4F8B', withTemples = false) {
  const g = new THREE.Group();
  const lensMat = new THREE.MeshPhysicalMaterial({ color: col('#2A1830'), roughness: 0.04, metalness: 0.2, clearcoat: 1, clearcoatRoughness: 0.02, transparent: true, opacity: 0.94 });
  const frameMat = glossy(frameColor, { roughness: 0.25 });
  for (const side of [-1, 1]) {
    const outer = roundedRect(0.36, 0.27, 0.11);
    outer.holes.push(roundedRect(0.29, 0.2, 0.08));
    const fr = new THREE.Mesh(new THREE.ExtrudeGeometry(outer, { depth: 0.035, bevelEnabled: true, bevelThickness: 0.012, bevelSize: 0.01, bevelSegments: 3, curveSegments: 24 }), frameMat);
    const lens = new THREE.Mesh(new THREE.ExtrudeGeometry(roundedRect(0.3, 0.21, 0.085), { depth: 0.012, bevelEnabled: false, curveSegments: 24 }), lensMat);
    lens.position.z = 0.012;
    const piece = new THREE.Group();
    piece.add(fr, lens);
    piece.position.x = side * 0.205;
    piece.rotation.y = side * deg(12);
    g.add(piece);
    if (withTemples) {
      const temple = new THREE.Mesh(new RoundedBoxGeometry(0.03, 0.04, 0.72, 2, 0.012), frameMat);
      temple.position.set(side * 0.4, 0.05, -0.33);
      temple.rotation.y = side * deg(-8);
      g.add(temple);
    }
  }
  const bridge = new THREE.Mesh(new THREE.TorusGeometry(0.045, 0.016, 12, 32, Math.PI), frameMat);
  bridge.position.set(0, 0.045, 0.02);
  g.add(bridge);
  return g;
}

function strawTexture() {
  return canvasTexture(1024, 1024, (x, w, h) => {
    x.fillStyle = '#E8C384';
    x.fillRect(0, 0, w, h);
    for (let i = -h; i < w + h; i += 22) {
      x.strokeStyle = 'rgba(160,110,50,0.35)';
      x.lineWidth = 7;
      x.beginPath(); x.moveTo(i, 0); x.lineTo(i + h, h); x.stroke();
      x.strokeStyle = 'rgba(255,240,205,0.45)';
      x.lineWidth = 4;
      x.beginPath(); x.moveTo(i + h, 0); x.lineTo(i, h); x.stroke();
    }
  });
}

function sunHatGroup(band = '#FF6F3C') {
  const g = new THREE.Group();
  const straw = strawTexture();
  straw.wrapS = straw.wrapT = THREE.RepeatWrapping;
  straw.repeat.set(6, 2);
  const mat = new THREE.MeshPhysicalMaterial({ map: straw, roughness: 0.75, sheen: 0.4, sheenColor: col('#FFF1D2'), side: THREE.DoubleSide });
  const crown = new THREE.Mesh(new THREE.LatheGeometry([[0, 0.44], [0.22, 0.435], [0.42, 0.38], [0.55, 0.22], [0.6, 0.06], [0.61, 0]].map(([a, b]) => new THREE.Vector2(a, b)), 96), mat);
  const brim = new THREE.Mesh(new THREE.LatheGeometry([[0.58, 0.01], [0.8, -0.02], [1.05, -0.01], [1.25, 0.05], [1.31, 0.1], [1.3, 0.12]].map(([a, b]) => new THREE.Vector2(a, b)), 128), mat);
  const ribbon = new THREE.Mesh(new THREE.CylinderGeometry(0.612, 0.62, 0.11, 96, 1, true), glossy(band, { side: THREE.DoubleSide, roughness: 0.4 }));
  ribbon.position.y = 0.075;
  g.add(crown, brim, ribbon);
  return g;
}

function mascot(params) {
  const g = new THREE.Group();
  g.add(body());
  const face = params.face || 'happy';
  const extra = params.extra || 'none';
  if (face === 'wink') {
    g.add(eyeClosed(-22, 11), eyeOpen(22, 11, 0.3, 0));
    g.add(mouthOpen(1.3));
  } else if (face === 'grin') {
    g.add(eyeClosed(-22, 11), eyeClosed(22, 11));
    g.add(mouthOpen(1.45));
  } else {
    g.add(eyeOpen(-22, 11, Number(params.lookx || 0), Number(params.looky || 0)), eyeOpen(22, 11, Number(params.lookx || 0), Number(params.looky || 0)));
    g.add(extra === 'shades' ? mouthSmile() : mouthOpen(1.3));
  }
  g.add(cheek(-40, -8), cheek(40, -8));
  if (extra === 'shades') {
    const s = sunglassesGroup(params.frame || '#FF4F8B');
    const { point } = onBody(0, 12);
    s.position.set(0, point.y + 0.01, point.z + 0.11);
    s.scale.setScalar(1.22);
    g.add(s);
  }
  if (extra === 'hat') {
    const h = sunHatGroup(params.band || '#FF6F3C');
    // the crown's base sits where the head is as wide as the crown (0.81 across at y 0.62)
    h.position.set(-0.02, 0.6, 0);
    h.rotation.set(deg(6), 0, deg(7));
    h.scale.setScalar(1.32);
    g.add(h);
  } else {
    g.add(stemAndLeaf());
  }
  g.rotation.y = deg(Number(params.turn || 0));
  g.rotation.z = deg(Number(params.tilt || 0));
  return g;
}

// ---------------------------------------------------------------- props
function sunscreen(params) {
  const len = 2.4, r = 0.36;
  const label = canvasTexture(2048, 1024, (x, w, h) => {
    x.fillStyle = '#FFFFFF';
    x.fillRect(0, 0, w, h);
    x.fillStyle = params.color || '#FF7A1A';
    x.fillRect(0, h * 0.36, w, h * 0.3);
    x.fillStyle = '#FFFFFF';
    x.font = '700 210px Fredoka';
    x.textAlign = 'center';
    x.textBaseline = 'middle';
    x.save();
    x.translate(w * 0.5, h * 0.51);
    x.scale(0.72, 1);
    x.fillText(params.text || 'SPF 50', 0, 8);
    x.restore();
    x.fillStyle = '#FFD84A';
    x.beginPath();
    x.arc(w * 0.5, h * 0.22, 70, 0, Math.PI * 2);
    x.fill();
  });
  const geo = new THREE.CylinderGeometry(r, r, len, 128, 80, false, Math.PI, Math.PI * 2);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    const t = (y + len / 2) / len;
    const flat = smooth(0.12, 1.0, t);
    pos.setX(i, pos.getX(i) * (1 + flat * 0.55));
    pos.setZ(i, pos.getZ(i) * (1 - flat * 0.86));
  }
  geo.computeVertexNormals();
  const tube = new THREE.Mesh(geo, new THREE.MeshPhysicalMaterial({ map: label, roughness: 0.3, clearcoat: 0.9, clearcoatRoughness: 0.15 }));
  const capColor = params.color || '#FF7A1A';
  const cap = new THREE.Mesh(new THREE.LatheGeometry([[0, -0.5], [0.33, -0.5], [0.39, -0.46], [0.4, -0.38], [0.4, -0.04], [0.37, 0], [0.3, 0.01], [0, 0.01]].map(([a, b]) => new THREE.Vector2(a, b)), 96), glossy(capColor));
  cap.position.y = -len / 2;
  const crimp = new THREE.Mesh(new RoundedBoxGeometry(r * 2 * 1.62, 0.2, 0.07, 4, 0.03), glossy('#F4F1EC', { roughness: 0.4 }));
  crimp.position.y = len / 2 + 0.06;
  const g = new THREE.Group();
  g.add(tube, cap, crimp);
  for (let i = 0; i < 6; i++) {
    const ridge = new THREE.Mesh(new RoundedBoxGeometry(r * 2 * 1.6, 0.012, 0.085, 2, 0.005), glossy('#E2DED8'));
    ridge.position.y = len / 2 + i * 0.026;
    g.add(ridge);
  }
  g.rotation.set(deg(8), deg(-18), deg(Number(params.angle ?? -38)));
  return g;
}

function juice(params) {
  const g = new THREE.Group();
  const shell = new THREE.Mesh(
    new THREE.LatheGeometry([[0, -0.8], [0.4, -0.8], [0.43, -0.77], [0.52, 0.55], [0.55, 0.58], [0.54, 0.6]].map(([a, b]) => new THREE.Vector2(a, b)), 96),
    new THREE.MeshPhysicalMaterial({ color: col('#FFFFFF'), roughness: 0.05, clearcoat: 1, transparent: true, opacity: 0.32, side: THREE.DoubleSide, depthWrite: false })
  );
  const liquid = new THREE.Mesh(
    new THREE.LatheGeometry([[0, -0.76], [0.385, -0.76], [0.405, -0.73], [0.485, 0.38], [0, 0.38]].map(([a, b]) => new THREE.Vector2(a, b)), 96),
    new THREE.MeshPhysicalMaterial({ color: col(params.color || '#FF7A0A'), roughness: 0.25, clearcoat: 0.6, sheen: 0.3, sheenColor: col('#FFC27A') })
  );
  const lid = new THREE.Mesh(
    new THREE.SphereGeometry(0.56, 64, 32, 0, Math.PI * 2, 0, Math.PI / 2.6),
    new THREE.MeshPhysicalMaterial({ color: col('#FFFFFF'), roughness: 0.05, clearcoat: 1, transparent: true, opacity: 0.3, side: THREE.DoubleSide, depthWrite: false })
  );
  lid.position.y = 0.42;
  const stripes = canvasTexture(256, 1024, (x, w, h) => {
    x.fillStyle = '#FFFFFF';
    x.fillRect(0, 0, w, h);
    x.fillStyle = '#FF5E8A';
    for (let i = -w; i < h; i += 90) {
      x.beginPath(); x.moveTo(0, i); x.lineTo(w, i + 60); x.lineTo(w, i + 105); x.lineTo(0, i + 45); x.closePath(); x.fill();
    }
  });
  const straw = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 1.7, 32), new THREE.MeshPhysicalMaterial({ map: stripes, roughness: 0.3, clearcoat: 0.8 }));
  straw.position.set(0.12, 0.62, 0.02);
  straw.rotation.z = deg(-16);
  const slice = canvasTexture(1024, 1024, (x, w, h) => {
    const cx = w / 2, cy = h / 2;
    x.fillStyle = '#FF9B2E'; x.beginPath(); x.arc(cx, cy, 500, 0, Math.PI * 2); x.fill();
    x.fillStyle = '#FFF3DA'; x.beginPath(); x.arc(cx, cy, 455, 0, Math.PI * 2); x.fill();
    for (let i = 0; i < 10; i++) {
      const a0 = (i / 10) * Math.PI * 2 + 0.05, a1 = ((i + 1) / 10) * Math.PI * 2 - 0.05;
      x.fillStyle = i % 2 ? '#FFB347' : '#FFA93A';
      x.beginPath(); x.moveTo(cx, cy); x.arc(cx, cy, 420, a0, a1); x.closePath(); x.fill();
    }
    x.fillStyle = '#FFF3DA'; x.beginPath(); x.arc(cx, cy, 40, 0, Math.PI * 2); x.fill();
  });
  const sliceMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.36, 0.07, 64), [glossy('#FF9B2E'), new THREE.MeshPhysicalMaterial({ map: slice, roughness: 0.4, clearcoat: 0.6 }), new THREE.MeshPhysicalMaterial({ map: slice, roughness: 0.4 })]);
  sliceMesh.position.set(-0.46, 0.5, 0.1);
  sliceMesh.rotation.set(deg(70), deg(10), deg(-30));
  g.add(liquid, straw, sliceMesh, shell, lid);
  g.rotation.set(deg(10), deg(-12), deg(Number(params.angle ?? 6)));
  return g;
}

function beachball() {
  const tex = canvasTexture(2048, 1024, (x, w, h) => {
    const colors = ['#FF5A4E', '#FFFFFF', '#FFC83D', '#3DA9FF', '#FFFFFF', '#FF8A1F'];
    colors.forEach((c, i) => { x.fillStyle = c; x.fillRect((i * w) / 6, 0, w / 6 + 1, h); });
    x.fillStyle = '#FFFFFF';
    x.fillRect(0, 0, w, h * 0.08);
    x.fillRect(0, h * 0.92, w, h * 0.08);
  });
  const ball = new THREE.Mesh(new THREE.SphereGeometry(1, 128, 96), new THREE.MeshPhysicalMaterial({ map: tex, roughness: 0.28, clearcoat: 0.9, clearcoatRoughness: 0.12 }));
  const g = new THREE.Group();
  g.add(ball);
  g.rotation.set(deg(28), deg(-30), deg(-18));
  return g;
}

const SCENES = {
  mascot,
  sunscreen,
  juice,
  beachball,
  footballer,
  soccerball,
  goldboot,
  refcards,
  whistle,
  poolring,
  watermelon,
  lollipop,
  discoball,
  cassette,
  headphones,
  kettlebell,
  microphone,
  stethoscope,
  medshield,
  medplus,
  puffyheart,
  capsule,
  cloudring,
  dna,
  medal,
  airliner,
  earthnight,
  nightglobe,
  appforward,
  checkshield,
  vintagecamera,
  carrot,
  banana,
  drumstick,
  broccoli,
  egg,
  tomato,
  mushroom,
  peapod,
  skillet,
  minifridge,
  icecream,
  peacehand,
  wandhand,
  phonenap,
  meadow,
  ornateframe,
  modernframe,
  stilllife,
  brain,
  flask,
  sunglasses: (p) => {
    const s = sunglassesGroup(p.frame || '#FF4F8B', true);
    s.rotation.set(deg(12), deg(-24), deg(-6));
    return s;
  },
  sunhat: (p) => {
    const h = sunHatGroup(p.band || '#FF6F3C');
    h.rotation.set(deg(24), deg(0), deg(-8));
    return h;
  },
};

// Scenes that set words in a canvas texture, and the Google Font (SIL Open Font License) they use.
// The font loads before the scene is built; a missing font is an error, never a silent fallback.
const FONTS = {
  sunscreen: { css: 'https://fonts.googleapis.com/css2?family=Fredoka:wght@700&display=block', face: '700 210px Fredoka' },
  ...PARTY_FONTS,
};

async function loadFont({ css, face }) {
  if (!document.querySelector(`link[href="${css}"]`)) {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = css;
    const loaded = new Promise((resolve, reject) => {
      link.onload = resolve;
      link.onerror = () => reject(new Error('could not load ' + css));
    });
    document.head.appendChild(link);
    await loaded;
  }
  await document.fonts.load(face);
  if (!document.fonts.check(face)) throw new Error('font did not load: ' + face);
}

export async function render(name, size, params) {
  const build = SCENES[name];
  if (!build) throw new Error('no scene ' + name);
  if (FONTS[name]) await loadFont(FONTS[name]);
  const { renderer, scene, camera } = stage(size, params);
  // a wider lens brings the camera closer, so the near end of a long object looms larger
  if (params.fov) camera.fov = Number(params.fov);
  const object = build(params);
  scene.add(object);
  // A scene can bring its own surroundings to reflect (gilt wants a dark room with a few bright
  // softboxes; the shared room makes metal look flat).
  if (object.userData.envScene) {
    const pm = new THREE.PMREMGenerator(renderer);
    scene.environment = pm.fromScene(object.userData.envScene, 0.02).texture;
  }
  // A scene can set its own view (the Earth's horizon, seen from orbit); the rest are framed whole.
  const view = object.userData.view;
  if (view) {
    camera.fov = view.fov;
    camera.position.copy(view.from);
    camera.up.copy(view.up);
    camera.lookAt(view.at);
    camera.near = view.near;
    camera.far = view.far;
    camera.updateProjectionMatrix();
  } else {
    frame(camera, object, Number(params.margin || 1.04), Number(params.lift ?? 0.1));
  }
  renderer.render(scene, camera);
}
