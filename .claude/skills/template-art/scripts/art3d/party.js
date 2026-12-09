// Playlist cover props for the Popsleeve template, modelled in code with three.js:
//   poolring     a striped pool float ring (color=, stripe=)
//   watermelon   a half-moon watermelon slice
//   lollipop     a heart lollipop with a candy swirl (color=, light=, bow=)
//   discoball    a mirror ball with tinted tiles (tints=FF7AD9,7FD8FF as hex
//                without #; env=1.1 or so reads as mirror)
//   cassette     a mixtape: shell, label, window, reels (color=, label=, text=)
//   headphones   over-ear headphones (color=, pad=)
//   kettlebell   a coated kettlebell (color=)
//   microphone   a handheld microphone with a mesh grille (color=, trim=)
//   icecream     a waffle cone with two scoops, drips, sprinkles and a cherry
//                (color= the lower scoop, top= the upper one)
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

const deg = THREE.MathUtils.degToRad;
const col = (hex) => new THREE.Color(hex);
const glossy = (color, o = {}) => new THREE.MeshPhysicalMaterial({ color: col(color), roughness: 0.28, clearcoat: 0.9, clearcoatRoughness: 0.15, ...o });

// A seeded random, so every render of a scene is the same picture.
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

// UVs from x and y, so a texture lies flat on the front of an extruded shape.
function planarUV(geo) {
  geo.computeBoundingBox();
  const b = geo.boundingBox, pos = geo.attributes.position;
  const uv = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    uv[i * 2] = (pos.getX(i) - b.min.x) / (b.max.x - b.min.x);
    uv[i * 2 + 1] = (pos.getY(i) - b.min.y) / (b.max.y - b.min.y);
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return geo;
}

const puffy = (shape, depth, bevel, segs = 10) =>
  new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel * 0.9, bevelSegments: segs, curveSegments: 96 });

// ---------------------------------------------------------------- pool ring
export function poolring(p) {
  const base = p.color || '#FF4F7B', stripe = p.stripe || '#FFF5EC';
  const tex = canvasTexture(2048, 256, (x, w, h) => {
    const n = 8;
    for (let i = 0; i < n; i++) {
      x.fillStyle = i % 2 ? stripe : base;
      x.fillRect((i * w) / n, 0, w / n + 1, h);
    }
  });
  tex.wrapS = THREE.RepeatWrapping;
  const ring = new THREE.Mesh(
    new THREE.TorusGeometry(1, 0.44, 96, 220),
    new THREE.MeshPhysicalMaterial({ map: tex, roughness: 0.22, clearcoat: 1, clearcoatRoughness: 0.08, sheen: 0.2, sheenColor: col('#FFFFFF') })
  );
  const valve = new THREE.Group();
  const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.085, 0.12, 32), glossy(stripe, { roughness: 0.35 }));
  const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 0.05, 32), glossy(stripe, { roughness: 0.35 }));
  cap.position.y = 0.07;
  valve.add(stem, cap);
  valve.position.set(Math.cos(deg(60)) * 1.0, Math.sin(deg(60)) * 1.0, 0.43);
  valve.rotation.x = Math.PI / 2;
  const g = new THREE.Group();
  g.add(ring, valve);
  g.rotation.set(deg(-58), deg(8), deg(-14));
  return g;
}

// ---------------------------------------------------------------- watermelon slice
function halfDisc(r0, r1) {
  const s = new THREE.Shape();
  if (r0 <= 0) {
    s.moveTo(-r1, 0);
    s.absarc(0, 0, r1, Math.PI, 0, true);
    s.lineTo(-r1, 0);
    return s;
  }
  s.moveTo(-r1, 0);
  s.absarc(0, 0, r1, Math.PI, 0, true);
  s.lineTo(r0, 0);
  s.absarc(0, 0, r0, 0, Math.PI, false);
  s.lineTo(-r1, 0);
  return s;
}
export function watermelon() {
  const g = new THREE.Group();
  const D = 0.34;
  const flesh = new THREE.Mesh(
    puffy(halfDisc(0, 0.84), D, 0.06, 6),
    new THREE.MeshPhysicalMaterial({ color: col('#FF3D57'), roughness: 0.32, clearcoat: 0.7, clearcoatRoughness: 0.2, sheen: 0.5, sheenColor: col('#FF9BAA') })
  );
  // the flesh is a little lighter in its middle
  const heart = new THREE.Mesh(
    puffy(halfDisc(0, 0.6), D + 0.02, 0.06, 6),
    new THREE.MeshPhysicalMaterial({ color: col('#FF5468'), roughness: 0.3, clearcoat: 0.7, transparent: true, opacity: 0.55 })
  );
  heart.position.set(0, 0.03, -0.01);
  const pale = new THREE.Mesh(puffy(halfDisc(0.83, 0.92), D, 0.05, 5), glossy('#EAF7C9', { roughness: 0.35 }));
  const rindTex = canvasTexture(2048, 256, (x, w, h) => {
    x.fillStyle = '#2C9A44';
    x.fillRect(0, 0, w, h);
    x.strokeStyle = '#1E6E31';
    x.lineWidth = 34;
    for (let i = 0; i < 24; i++) {
      const cx = (i + 0.5) * (w / 24);
      x.beginPath();
      for (let y = 0; y <= h; y += 8) x.lineTo(cx + Math.sin(y / 18 + i) * 10, y);
      x.stroke();
    }
  });
  const rindGeo = puffy(halfDisc(0.91, 1.0), D, 0.05, 5);
  // wrap the stripes round the arc: u from the angle, v from depth
  const pos = rindGeo.attributes.position, uv = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    uv[i * 2] = Math.atan2(pos.getY(i), pos.getX(i)) / Math.PI;
    uv[i * 2 + 1] = pos.getZ(i) / D;
  }
  rindGeo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  const rind = new THREE.Mesh(rindGeo, new THREE.MeshPhysicalMaterial({ map: rindTex, roughness: 0.3, clearcoat: 0.8, clearcoatRoughness: 0.15 }));
  // the flat sides would show the halves' curved y < 0 if left open: they are flipped down
  const slice = new THREE.Group();
  slice.add(flesh, heart, pale, rind);
  slice.rotation.z = Math.PI; // dome down, flat cut on top, like a slice held up
  slice.position.y = 0.0;
  // seeds on both faces, along two arcs
  const seedMat = new THREE.MeshPhysicalMaterial({ color: col('#24140F'), roughness: 0.2, clearcoat: 1 });
  const rand = rng(7);
  const seeds = new THREE.Group();
  for (const [r, n] of [[0.42, 6], [0.64, 8]]) {
    for (let i = 0; i < n; i++) {
      const a = Math.PI * (0.12 + (0.76 * (i + 0.5)) / n) + (rand() - 0.5) * 0.12;
      const s = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 16), seedMat);
      s.scale.set(0.032, 0.055, 0.02);
      const x = Math.cos(a) * r, y = -Math.sin(a) * r; // the slice hangs below its cut
      s.position.set(x, y, D + 0.065);
      s.rotation.z = a - Math.PI / 2;
      seeds.add(s);
    }
  }
  g.add(slice, seeds);
  g.rotation.set(deg(14), deg(-30), deg(-12));
  return g;
}

// ---------------------------------------------------------------- heart lollipop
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
export function lollipop(p) {
  const a = p.color || '#FF2E86', b = p.light || '#FFD3E8';
  const swirl = canvasTexture(1024, 1024, (x, w, h) => {
    const img = x.createImageData(w, h);
    const ca = col(a), cb = col(b);
    const A = [ca.r, ca.g, ca.b].map((v) => Math.round(Math.pow(v, 1 / 2.2) * 255));
    const B = [cb.r, cb.g, cb.b].map((v) => Math.round(Math.pow(v, 1 / 2.2) * 255));
    for (let j = 0; j < h; j++) {
      for (let i = 0; i < w; i++) {
        const dx = i / w - 0.5, dy = j / h - 0.56;
        const r = Math.hypot(dx, dy), th = Math.atan2(dy, dx);
        const v = (th / (Math.PI * 2) + r * 5.2) * 6;
        const f = v - Math.floor(v);
        const t = THREE.MathUtils.smoothstep(f, 0.46, 0.54) - THREE.MathUtils.smoothstep(f, 0.96, 1.0);
        const c = A.map((av, k) => Math.round(av + (B[k] - av) * t));
        const o = (j * w + i) * 4;
        img.data[o] = c[0]; img.data[o + 1] = c[1]; img.data[o + 2] = c[2]; img.data[o + 3] = 255;
      }
    }
    x.putImageData(img, 0, 0);
  });
  const geo = planarUV(puffy(heartShape(1.05), 0.16, 0.2, 14));
  geo.translate(0, 0, -0.08);
  const candy = new THREE.Mesh(geo, new THREE.MeshPhysicalMaterial({ map: swirl, roughness: 0.12, clearcoat: 1, clearcoatRoughness: 0.04, sheen: 0.3, sheenColor: col('#FFFFFF') }));
  const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 2.3, 32), glossy('#FBF7F2', { roughness: 0.45, clearcoat: 0.3 }));
  stick.position.set(0, -1.85, -0.02);
  // a satin bow where the stick meets the heart: two puffed loops, two tails, a knot
  const bowMat = glossy(p.bow || '#3EC6E0', { roughness: 0.25, sheen: 0.7, sheenColor: col('#D9F7FF') });
  const bow = new THREE.Group();
  for (const side of [-1, 1]) {
    const loop = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 32), bowMat);
    loop.scale.set(0.24, 0.13, 0.08);
    loop.position.set(side * 0.2, 0.03, 0);
    loop.rotation.z = side * deg(-16);
    bow.add(loop);
    const tail = new THREE.Mesh(new RoundedBoxGeometry(0.11, 0.38, 0.04, 3, 0.02), bowMat);
    tail.position.set(side * 0.11, -0.2, 0);
    tail.rotation.z = side * deg(20);
    bow.add(tail);
  }
  const knot = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 24), bowMat);
  knot.scale.set(0.09, 0.085, 0.07);
  bow.add(knot);
  bow.position.set(0, -0.95, 0.12);
  const g = new THREE.Group();
  g.add(candy, stick, bow);
  g.rotation.set(deg(6), deg(-22), deg(-10));
  return g;
}

// ---------------------------------------------------------------- disco ball
export function discoball(p) {
  const g = new THREE.Group();
  const R = 1;
  g.add(new THREE.Mesh(new THREE.SphereGeometry(R * 0.985, 96, 64), new THREE.MeshStandardMaterial({ color: col('#1B1B24'), roughness: 0.6 })));
  const rand = rng(11);
  const tints = (p.tints || 'FF7AD9,7FD8FF,FFE27A,B99CFF').split(',').map((h) => col('#' + h));
  const bands = 26;
  let count = 0;
  for (let i = 0; i < bands; i++) {
    const lat = -Math.PI / 2 + ((i + 0.5) / bands) * Math.PI;
    count += Math.max(4, Math.round((Math.PI * 2 * Math.cos(lat)) / (Math.PI / bands)));
  }
  const tile = new THREE.BoxGeometry(1, 1, 0.05);
  const mat = new THREE.MeshPhysicalMaterial({ color: col('#FFFFFF'), metalness: 1, roughness: 0.14, clearcoat: 0.6, clearcoatRoughness: 0.05 });
  const mesh = new THREE.InstancedMesh(tile, mat, count);
  const m4 = new THREE.Matrix4(), up = new THREE.Vector3(0, 1, 0), centre = new THREE.Vector3();
  let k = 0;
  const silver = col('#DCE2EA');
  for (let i = 0; i < bands; i++) {
    const lat = -Math.PI / 2 + ((i + 0.5) / bands) * Math.PI;
    const n = Math.max(4, Math.round((Math.PI * 2 * Math.cos(lat)) / (Math.PI / bands)));
    const h = (Math.PI / bands) * R * 0.9;
    const w = ((Math.PI * 2 * Math.cos(lat)) / n) * R * 0.9;
    const off = rand() * Math.PI * 2;
    for (let j = 0; j < n; j++) {
      const lon = off + (j / n) * Math.PI * 2;
      const nrm = new THREE.Vector3(Math.cos(lat) * Math.sin(lon), Math.sin(lat), Math.cos(lat) * Math.cos(lon));
      // the tile faces out with its rows level, then tips a little at random so
      // neighbours catch the light differently
      const look = new THREE.Matrix4().lookAt(nrm, centre, up);
      const qq = new THREE.Quaternion().setFromRotationMatrix(look);
      qq.multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler((rand() - 0.5) * 0.1, (rand() - 0.5) * 0.1, 0)));
      m4.compose(nrm.clone().multiplyScalar(R), qq, new THREE.Vector3(Math.max(0.02, w), h, 1));
      mesh.setMatrixAt(k, m4);
      const r = rand();
      const c = r < 0.2 ? tints[Math.floor(rand() * tints.length)].clone() : silver.clone().multiplyScalar(0.75 + rand() * 0.35);
      mesh.setColorAt(k, c);
      k++;
    }
  }
  mesh.count = k;
  g.add(mesh);
  const capMat = new THREE.MeshPhysicalMaterial({ color: col('#E9EDF2'), metalness: 1, roughness: 0.2 });
  const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.14, 0.12, 32), capMat);
  cap.position.y = R + 0.03;
  const loop = new THREE.Mesh(new THREE.TorusGeometry(0.08, 0.022, 16, 48), capMat);
  loop.position.y = R + 0.16;
  g.add(cap, loop);
  g.rotation.set(deg(14), deg(20), deg(-8));
  return g;
}

// ---------------------------------------------------------------- cassette
export function cassette(p) {
  const body = p.color || '#FF7A2F';
  const W = 2.5, H = 1.6, T = 0.28;
  const g = new THREE.Group();
  const shell = new THREE.Mesh(new RoundedBoxGeometry(W, H, T, 6, 0.08), glossy(body, { roughness: 0.3 }));
  g.add(shell);
  // label with a see-through window cut out of it
  const label = canvasTexture(2000, 1100, (x, w, h) => {
    x.fillStyle = p.label || '#FFF4DF';
    x.beginPath();
    x.roundRect(0, 0, w, h, 60);
    x.fill();
    const stripes = ['#FF4F7B', '#FFB238', '#2FC3B4'];
    stripes.forEach((c, i) => { x.fillStyle = c; x.fillRect(0, h * 0.72 + i * 70, w, 62); });
    x.strokeStyle = 'rgba(40,30,30,0.28)';
    x.lineWidth = 6;
    for (const y of [190, 280]) { x.beginPath(); x.moveTo(110, y); x.lineTo(w - 110, y); x.stroke(); }
    x.fillStyle = '#2A1E1E';
    x.font = '120px "Permanent Marker"';
    x.textBaseline = 'alphabetic';
    x.fillText(p.text || 'MIXTAPE', 130, 250);
    x.font = '84px "Permanent Marker"';
    x.textAlign = 'right';
    x.fillText('A', w - 120, 250);
    // the window
    x.globalCompositeOperation = 'destination-out';
    x.beginPath();
    x.roundRect(w * 0.22, h * 0.36, w * 0.56, h * 0.3, 70);
    x.fill();
  });
  const labelMesh = new THREE.Mesh(new THREE.PlaneGeometry(W * 0.86, H * 0.66), new THREE.MeshPhysicalMaterial({ map: label, transparent: true, roughness: 0.55, clearcoat: 0.3 }));
  labelMesh.position.set(0, H * 0.08, T / 2 + 0.006);
  // the window behind it: smoky, with the tape wound on two reels, drawn flat
  const WW = W * 0.5, WH = H * 0.22;
  const winTex = canvasTexture(1250, 352, (x, w, h) => {
    x.fillStyle = '#2B2230';
    x.fillRect(0, 0, w, h);
    const s = w / WW; // texture px per unit
    for (const [cx, rTape] of [[-W * 0.15, 0.25], [W * 0.15, 0.17]]) {
      const px = w / 2 + cx * s, py = h / 2;
      x.fillStyle = '#5B3A2C';
      x.beginPath(); x.arc(px, py, rTape * s, 0, Math.PI * 2); x.fill();
      x.fillStyle = '#F6F1EA';
      x.beginPath(); x.arc(px, py, 0.1 * s, 0, Math.PI * 2); x.fill();
      x.fillStyle = '#2B2230';
      x.beginPath(); x.arc(px, py, 0.055 * s, 0, Math.PI * 2); x.fill();
      x.fillStyle = '#F6F1EA';
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        x.save(); x.translate(px + Math.cos(a) * 0.05 * s, py + Math.sin(a) * 0.05 * s); x.rotate(a);
        x.fillRect(-0.012 * s, -0.012 * s, 0.03 * s, 0.024 * s);
        x.restore();
      }
    }
    // a soft reflection across the plastic
    const gr = x.createLinearGradient(0, 0, w, h);
    gr.addColorStop(0, 'rgba(255,255,255,0.16)');
    gr.addColorStop(0.45, 'rgba(255,255,255,0.02)');
    gr.addColorStop(1, 'rgba(255,255,255,0.1)');
    x.fillStyle = gr;
    x.fillRect(0, 0, w, h);
  });
  const win = new THREE.Mesh(new THREE.PlaneGeometry(WW, WH), new THREE.MeshPhysicalMaterial({ map: winTex, roughness: 0.15, clearcoat: 1 }));
  win.position.set(0, H * 0.08 - H * 0.66 * 0.01, T / 2 + 0.002);
  const reels = new THREE.Group();
  // the head opening along the bottom
  const trap = new THREE.Shape();
  trap.moveTo(-W * 0.34, -H / 2 + 0.02);
  trap.lineTo(W * 0.34, -H / 2 + 0.02);
  trap.lineTo(W * 0.28, -H / 2 + 0.34);
  trap.lineTo(-W * 0.28, -H / 2 + 0.34);
  trap.closePath();
  const head = new THREE.Mesh(new THREE.ExtrudeGeometry(trap, { depth: 0.03, bevelEnabled: true, bevelThickness: 0.015, bevelSize: 0.015, bevelSegments: 3 }), glossy(new THREE.Color(body).multiplyScalar(0.82).getStyle(), { roughness: 0.35 }));
  head.position.z = T / 2 - 0.005;
  const holeMat = new THREE.MeshStandardMaterial({ color: col('#1E1416'), roughness: 0.6 });
  for (const hx of [-0.62, -0.2, 0.2, 0.62]) {
    const hole = new THREE.Mesh(new THREE.CircleGeometry(hx === -0.2 || hx === 0.2 ? 0.05 : 0.07, 32), holeMat);
    hole.position.set(hx * W * 0.32, -H / 2 + 0.17, T / 2 + 0.05);
    g.add(hole);
  }
  const screwMat = new THREE.MeshPhysicalMaterial({ color: col('#D9DDE3'), metalness: 1, roughness: 0.25 });
  for (const [sx, sy] of [[-1, 1], [1, 1], [-1, -1], [1, -1]]) {
    const s = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.02, 24), screwMat);
    s.rotation.x = Math.PI / 2;
    s.position.set(sx * (W / 2 - 0.13), sy * (H / 2 - 0.13), T / 2 + 0.006);
    g.add(s);
  }
  g.add(labelMesh, win, reels, head);
  g.rotation.set(deg(-14), deg(26), deg(-12));
  return g;
}

// ---------------------------------------------------------------- headphones
export function headphones(p) {
  const main = p.color || '#7C5CFF', pad = p.pad || '#2B2440';
  const g = new THREE.Group();
  const shellMat = glossy(main, { roughness: 0.3 });
  const padMat = new THREE.MeshPhysicalMaterial({ color: col(pad), roughness: 0.7, sheen: 0.6, sheenColor: col('#8D84B8') });
  const metal = new THREE.MeshPhysicalMaterial({ color: col('#E8EAF0'), metalness: 1, roughness: 0.22 });
  const band = new THREE.Mesh(new THREE.TorusGeometry(1.0, 0.085, 32, 128, Math.PI), shellMat);
  band.scale.set(1, 1.08, 1.6);
  const cushion = new THREE.Mesh(new THREE.TorusGeometry(0.9, 0.075, 32, 96, Math.PI * 0.62), padMat);
  cushion.rotation.z = Math.PI * 0.19;
  cushion.scale.set(1, 1.08, 1.9);
  g.add(band, cushion);
  for (const sx of [-1, 1]) {
    const slider = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.5, 16), metal);
    slider.position.set(sx * 1.0, -0.22, 0);
    g.add(slider);
    // the yoke arches over the cup from its front pivot to its back pivot
    const yoke = new THREE.Mesh(new THREE.TorusGeometry(0.53, 0.04, 16, 64, Math.PI), metal);
    yoke.rotation.set(0, Math.PI / 2, 0);
    yoke.position.set(sx * 1.04, -0.98, 0);
    g.add(yoke);
    // the cup: a short rounded cylinder lying along x, its flat back outward
    const cupGeo = new THREE.LatheGeometry([[0, -0.2], [0.38, -0.2], [0.44, -0.16], [0.46, -0.06], [0.46, 0.06], [0.44, 0.14], [0.4, 0.18], [0, 0.18]].map(([r, y]) => new THREE.Vector2(r, y)), 96);
    const cup = new THREE.Mesh(cupGeo, shellMat);
    cup.rotation.z = sx * Math.PI / 2;
    cup.position.set(sx * 1.08, -0.98, 0);
    cup.scale.set(1, 1, 1.08);
    g.add(cup);
    const ear = new THREE.Mesh(new THREE.TorusGeometry(0.3, 0.13, 32, 96), padMat);
    ear.rotation.y = Math.PI / 2;
    ear.position.set(sx * 0.86, -0.98, 0);
    ear.scale.set(1, 1.08, 1);
    g.add(ear);
    const inner = new THREE.Mesh(new THREE.CircleGeometry(0.3, 48), new THREE.MeshStandardMaterial({ color: col('#1C1828'), roughness: 0.9, side: THREE.DoubleSide }));
    inner.rotation.y = Math.PI / 2;
    inner.position.set(sx * 0.9, -0.98, 0);
    g.add(inner);
    const badge = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.02, 48), metal);
    badge.rotation.z = Math.PI / 2;
    badge.position.set(sx * 1.29, -0.98, 0);
    g.add(badge);
  }
  g.rotation.set(deg(8), deg(-38), deg(-6));
  return g;
}

// ---------------------------------------------------------------- kettlebell
export function kettlebell(p) {
  const main = p.color || '#FF4F8B';
  const mat = glossy(main, { roughness: 0.24 });
  // the bell's outline, smoothed: a ball with a flat foot and a shoulder where the handle starts
  const outline = new THREE.SplineCurve([[0, -0.97], [0.5, -0.97], [0.74, -0.86], [0.93, -0.56], [1.0, -0.12], [0.95, 0.3], [0.78, 0.62], [0.48, 0.83], [0, 0.9]].map(([r, y]) => new THREE.Vector2(r, y)));
  const prof = outline.getPoints(90);
  prof[0].x = 0;
  prof[prof.length - 1].x = 0;
  const body = new THREE.Mesh(new THREE.LatheGeometry(prof, 160), mat);
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.58, 0.48, 0), new THREE.Vector3(-0.7, 0.95, 0), new THREE.Vector3(-0.58, 1.42, 0),
    new THREE.Vector3(0, 1.62, 0), new THREE.Vector3(0.58, 1.42, 0), new THREE.Vector3(0.7, 0.95, 0), new THREE.Vector3(0.58, 0.48, 0),
  ]);
  const handle = new THREE.Mesh(new THREE.TubeGeometry(curve, 160, 0.155, 40, false), mat);
  const g = new THREE.Group();
  g.add(body, handle);
  g.rotation.set(deg(10), deg(-20), deg(9));
  return g;
}

// ---------------------------------------------------------------- microphone
export function microphone(p) {
  const main = p.color || '#1D1B22';
  const g = new THREE.Group();
  const handle = new THREE.Mesh(
    new THREE.LatheGeometry([[0, -1.75], [0.12, -1.75], [0.14, -1.7], [0.15, -1.5], [0.22, 0.05], [0.26, 0.2], [0, 0.2]].map(([r, y]) => new THREE.Vector2(r, y)), 96),
    glossy(main, { roughness: 0.22 })
  );
  const metal = new THREE.MeshPhysicalMaterial({ color: col(p.trim || '#F2C14E'), metalness: 1, roughness: 0.2 });
  const ring = new THREE.Mesh(new THREE.CylinderGeometry(0.31, 0.27, 0.22, 96), metal);
  ring.position.y = 0.3;
  const grille = canvasTexture(1024, 512, (x, w, h) => {
    x.fillStyle = '#C9CED6';
    x.fillRect(0, 0, w, h);
    x.strokeStyle = '#5E6470';
    x.lineWidth = 5;
    for (let i = -h; i < w; i += 22) {
      x.beginPath(); x.moveTo(i, 0); x.lineTo(i + h, h); x.stroke();
      x.beginPath(); x.moveTo(i + h, 0); x.lineTo(i, h); x.stroke();
    }
  });
  grille.wrapS = grille.wrapT = THREE.RepeatWrapping;
  grille.repeat.set(3, 2);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.5, 96, 64), new THREE.MeshPhysicalMaterial({ map: grille, metalness: 0.9, roughness: 0.32, bumpMap: grille, bumpScale: 2 }));
  head.position.y = 0.82;
  const belt = new THREE.Mesh(new THREE.TorusGeometry(0.5, 0.035, 16, 96), metal);
  belt.rotation.x = Math.PI / 2;
  belt.position.y = 0.82;
  const sw = new THREE.Mesh(new RoundedBoxGeometry(0.1, 0.24, 0.06, 2, 0.02), glossy('#FFFFFF'));
  sw.position.set(0, -0.55, 0.19);
  sw.rotation.x = deg(-4);
  g.add(handle, ring, head, belt, sw);
  g.rotation.set(deg(10), deg(-10), deg(-32));
  return g;
}

// ---------------------------------------------------------------- ice cream
export function icecream(p) {
  const g = new THREE.Group();
  const waffle = canvasTexture(1024, 1024, (x, w, h) => {
    x.fillStyle = '#E3A458';
    x.fillRect(0, 0, w, h);
    x.strokeStyle = '#B9762F';
    x.lineWidth = 16;
    for (let i = -h; i < w + h; i += 96) {
      x.beginPath(); x.moveTo(i, 0); x.lineTo(i + h, h); x.stroke();
      x.beginPath(); x.moveTo(i + h, 0); x.lineTo(i, h); x.stroke();
    }
  });
  waffle.wrapS = waffle.wrapT = THREE.RepeatWrapping;
  waffle.repeat.set(3, 2);
  const cone = new THREE.Mesh(new THREE.ConeGeometry(0.58, 1.7, 96, 1, true), new THREE.MeshPhysicalMaterial({ map: waffle, bumpMap: waffle, bumpScale: 3, roughness: 0.6, side: THREE.DoubleSide }));
  cone.rotation.x = Math.PI;
  cone.position.y = -0.85;
  const lip = new THREE.Mesh(new THREE.TorusGeometry(0.58, 0.07, 24, 96), new THREE.MeshPhysicalMaterial({ map: waffle, roughness: 0.6 }));
  lip.rotation.x = Math.PI / 2;
  g.add(cone, lip);
  const scoop = (r, color, y, seed) => {
    const geo = new THREE.SphereGeometry(r, 128, 96);
    const pos = geo.attributes.position;
    const rand = rng(seed);
    const ph = [rand() * 6, rand() * 6, rand() * 6];
    for (let i = 0; i < pos.count; i++) {
      const v = new THREE.Vector3(pos.getX(i), pos.getY(i), pos.getZ(i));
      const a = Math.atan2(v.z, v.x);
      const t = v.y / r; // -1 bottom, 1 top
      // a soft lumpy top and a frilled rim near the bottom, where the scoop was pressed
      let k = 1 + 0.03 * Math.sin(a * 3 + ph[0]) * Math.cos(t * 4 + ph[1]);
      const rim = Math.exp(-((t + 0.35) ** 2) / 0.02);
      k += rim * (0.1 + 0.05 * Math.sin(a * 9 + ph[2]));
      if (t < -0.35) k *= 0.92 + 0.08 * (1 + t) / 0.65;
      v.multiplyScalar(k);
      v.y *= 0.86;
      pos.setXYZ(i, v.x, v.y, v.z);
    }
    geo.computeVertexNormals();
    const m = new THREE.Mesh(geo, new THREE.MeshPhysicalMaterial({ color: col(color), roughness: 0.42, clearcoat: 0.35, sheen: 0.6, sheenColor: col('#FFFFFF') }));
    m.position.y = y;
    return m;
  };
  const pink = p.color || '#FF8FB8', mint = p.top || '#8FE3C6';
  g.add(scoop(0.68, pink, 0.36, 3));
  g.add(scoop(0.56, mint, 1.06, 5));
  // drips over the cone's lip
  const dripMat = new THREE.MeshPhysicalMaterial({ color: col(pink), roughness: 0.38, clearcoat: 0.4, sheen: 0.5, sheenColor: col('#FFFFFF') });
  for (const [a, len] of [[deg(-70), 0.36], [deg(-35), 0.2], [deg(-110), 0.26], [deg(-150), 0.16]]) {
    const d = new THREE.Mesh(new THREE.CapsuleGeometry(0.075, len, 8, 24), dripMat);
    d.position.set(Math.cos(a) * 0.6, 0.02 - len / 2, -Math.sin(a) * 0.6);
    g.add(d);
  }
  // sprinkles on the top scoop
  const rand = rng(21);
  const colors = ['#FF4F7B', '#FFD23F', '#3DB8FF', '#FFFFFF', '#9B6CFF', '#FF8A3D'];
  for (let i = 0; i < 46; i++) {
    const th = rand() * Math.PI * 2, ph = Math.acos(0.15 + rand() * 0.85);
    const n = new THREE.Vector3(Math.sin(ph) * Math.cos(th), Math.cos(ph), Math.sin(ph) * Math.sin(th));
    const s = new THREE.Mesh(new THREE.CapsuleGeometry(0.022, 0.08, 4, 12), glossy(colors[i % colors.length], { roughness: 0.25 }));
    s.position.copy(n.clone().multiply(new THREE.Vector3(0.57, 0.5, 0.57))).add(new THREE.Vector3(0, 1.06, 0));
    s.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(-n.z, rand() - 0.5, n.x).normalize());
    g.add(s);
  }
  const cherry = new THREE.Mesh(new THREE.SphereGeometry(0.17, 48, 32), glossy('#E0123A', { roughness: 0.12 }));
  cherry.position.set(0.05, 1.62, 0.05);
  const stem = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([new THREE.Vector3(0.05, 1.75, 0.05), new THREE.Vector3(0.1, 1.95, 0.02), new THREE.Vector3(0.24, 2.08, -0.02)]), 32, 0.018, 12, false), glossy('#5B8A2E'));
  g.add(cherry, stem);
  g.rotation.set(deg(10), deg(-20), deg(-12));
  return g;
}

export const PARTY_FONTS = {
  cassette: { css: 'https://fonts.googleapis.com/css2?family=Permanent+Marker&display=block', face: '120px "Permanent Marker"' },
};
