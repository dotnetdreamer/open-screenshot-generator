// Step challenge props for the Stepjam template, modelled in code with three.js:
//   medal  a round award medal with a raised rim, a laurel wreath and a star
//          (metal=gold|silver|bronze, or color= any hex); render it with env=1.3 so it reads as metal
import * as THREE from 'three';

const deg = THREE.MathUtils.degToRad;
const col = (h) => new THREE.Color(h);
const METALS = { gold: '#F2BE4A', silver: '#D5DBE4', bronze: '#D08752' };

function starShape(R, r, n = 5) {
  const s = new THREE.Shape();
  for (let i = 0; i <= n * 2; i++) {
    const a = Math.PI / 2 + (i * Math.PI) / n, rad = i % 2 ? r : R;
    const x = Math.cos(a) * rad, y = Math.sin(a) * rad;
    if (i === 0) s.moveTo(x, y);
    else s.lineTo(x, y);
  }
  return s;
}

export function medal(p) {
  const color = p.color ? (p.color.startsWith('#') ? p.color : '#' + p.color) : METALS[p.metal || 'gold'] || METALS.gold;
  const shiny = new THREE.MeshPhysicalMaterial({ color: col(color), metalness: 1, roughness: 0.24, clearcoat: 0.4, clearcoatRoughness: 0.2 });
  const satin = new THREE.MeshPhysicalMaterial({ color: col(color).multiplyScalar(0.86), metalness: 1, roughness: 0.42 });
  const g = new THREE.Group();

  // the disc: a raised rim round a sunken field, turned so its face looks along +z
  const prof = [[0, -0.12], [0.95, -0.12], [1.0, -0.075], [1.0, 0.075], [0.96, 0.13], [0.88, 0.15], [0.82, 0.12], [0.8, 0.07], [0, 0.07]];
  const disc = new THREE.Mesh(new THREE.LatheGeometry(prof.map(([r, y]) => new THREE.Vector2(r, y)), 160), shiny);
  disc.rotation.x = Math.PI / 2;
  // the field is matte, so the shiny wreath and star stand out
  const field = new THREE.Mesh(new THREE.CircleGeometry(0.8, 128), satin);
  field.position.z = 0.071;
  g.add(disc, field);

  // the laurel: two arcs of leaves round the lower part of the field
  const leafGeo = new THREE.SphereGeometry(1, 32, 20);
  for (const side of [-1, 1]) {
    for (let i = 0; i < 8; i++) {
      const a = deg(-90 + side * (22 + i * 17));
      const rr = 0.6;
      const leaf = new THREE.Mesh(leafGeo, shiny);
      leaf.scale.set(0.055, 0.115, 0.035);
      leaf.position.set(Math.cos(a) * rr, Math.sin(a) * rr, 0.1);
      // each leaf lies along the arc (an ellipsoid points both ways) and leans 25 degrees outward
      leaf.rotation.z = a - side * deg(25);
      g.add(leaf);
    }
  }
  // a raised star in the middle
  const star = new THREE.Mesh(
    new THREE.ExtrudeGeometry(starShape(0.36, 0.16), { depth: 0.05, bevelEnabled: true, bevelThickness: 0.06, bevelSize: 0.04, bevelSegments: 8, curveSegments: 12 }),
    shiny
  );
  star.position.set(0, 0.05, 0.07);
  g.add(star);

  g.rotation.set(deg(6), deg(Number(p.turn ?? -26)), deg(Number(p.angle ?? 4)));
  return g;
}
