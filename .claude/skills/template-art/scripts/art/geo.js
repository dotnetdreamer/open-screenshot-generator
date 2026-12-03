// Small 2D geometry and SVG path helpers for the drawn art.
const f = (n) => (Math.round(n * 10) / 10).toString();
const P = (x, y) => ({ x, y });
const add = (a, b) => P(a.x + b.x, a.y + b.y);
const sub = (a, b) => P(a.x - b.x, a.y - b.y);
const mul = (a, k) => P(a.x * k, a.y * k);
const len = (a) => Math.hypot(a.x, a.y);
const norm = (a) => { const l = len(a) || 1; return P(a.x / l, a.y / l); };
const lerp = (a, b, t) => P(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t);
const rad = (d) => (d * Math.PI) / 180;
// Limb direction: 0 = straight down, positive = toward +x (forward).
const dirDeg = (a) => P(Math.sin(rad(a)), Math.cos(rad(a)));
// Rotate point p around origin o by deg (screen coords, positive = clockwise).
const rot = (p, deg, o = P(0, 0)) => {
  const c = Math.cos(rad(deg)), s = Math.sin(rad(deg));
  const d = sub(p, o);
  return P(o.x + d.x * c - d.y * s, o.y + d.x * s + d.y * c);
};

const poly = (pts, closed = true) => 'M' + pts.map((p) => f(p.x) + ' ' + f(p.y)).join(' L') + (closed ? ' Z' : '');

// Catmull-Rom spline through points -> cubic bezier path.
function smooth(pts, closed = true, t = 1) {
  const n = pts.length;
  if (n < 3) return poly(pts, closed);
  const get = (i) => (closed ? pts[(i + n) % n] : pts[Math.max(0, Math.min(n - 1, i))]);
  let d = `M${f(pts[0].x)} ${f(pts[0].y)}`;
  const last = closed ? n : n - 1;
  for (let i = 0; i < last; i++) {
    const p0 = get(i - 1), p1 = get(i), p2 = get(i + 1), p3 = get(i + 2);
    const c1 = P(p1.x + ((p2.x - p0.x) / 6) * t, p1.y + ((p2.y - p0.y) / 6) * t);
    const c2 = P(p2.x - ((p3.x - p1.x) / 6) * t, p2.y - ((p3.y - p1.y) / 6) * t);
    d += ` C${f(c1.x)} ${f(c1.y)} ${f(c2.x)} ${f(c2.y)} ${f(p2.x)} ${f(p2.y)}`;
  }
  return d + (closed ? ' Z' : '');
}

// Points on an ellipse arc, angles in degrees, screen coords (0 = +x, 90 = down).
function arc(cx, cy, rx, ry, a0, a1, steps = 24) {
  const out = [];
  for (let i = 0; i <= steps; i++) {
    const a = rad(a0 + ((a1 - a0) * i) / steps);
    out.push(P(cx + rx * Math.cos(a), cy + ry * Math.sin(a)));
  }
  return out;
}
const circlePts = (cx, cy, r, n = 40) => arc(cx, cy, r, r, 0, 360 - 360 / n, n - 1);
const circle = (cx, cy, r) => `M${f(cx - r)} ${f(cy)} a${f(r)} ${f(r)} 0 1 0 ${f(2 * r)} 0 a${f(r)} ${f(r)} 0 1 0 ${f(-2 * r)} 0 Z`;
const ellipse = (cx, cy, rx, ry) => `M${f(cx - rx)} ${f(cy)} a${f(rx)} ${f(ry)} 0 1 0 ${f(2 * rx)} 0 a${f(rx)} ${f(ry)} 0 1 0 ${f(-2 * rx)} 0 Z`;

// Convex hull of two circles (a tapered capsule), as a polygon.
function capsulePts(A, B, ra, rb, steps = 16) {
  const d = len(sub(B, A));
  if (d < 1e-6) return circlePts(A.x, A.y, Math.max(ra, rb));
  const phi = Math.atan2(B.y - A.y, B.x - A.x);
  const c = Math.max(-1, Math.min(1, (ra - rb) / d));
  const al = Math.acos(c);
  const pts = [];
  // around B: from phi+al to phi-al through phi (far side of B)
  for (let i = 0; i <= steps; i++) {
    const a = phi + al - (2 * al * i) / steps;
    pts.push(P(B.x + rb * Math.cos(a), B.y + rb * Math.sin(a)));
  }
  // around A: from phi-al to phi+al - 2pi through phi+pi
  for (let i = 0; i <= steps; i++) {
    const a = phi - al - ((2 * Math.PI - 2 * al) * i) / steps;
    pts.push(P(A.x + ra * Math.cos(a), A.y + ra * Math.sin(a)));
  }
  return pts;
}
const capsule = (A, B, ra, rb) => poly(capsulePts(A, B, ra, rb));

// A chain of capsules (A-B-C ...) with radii per joint.
function chain(pts, radii) {
  const out = [];
  for (let i = 0; i < pts.length - 1; i++) out.push(capsule(pts[i], pts[i + 1], radii[i], radii[i + 1]));
  return out;
}

// Transform a list of local points: rotate by deg around origin, then translate.
const place = (pts, at, deg = 0) => pts.map((p) => add(rot(p, deg), at));

// Apply a local->world transform to every number pair of an absolute path built from points.
// (We always build from point lists, so callers use place() instead.)

module.exports = { f, P, add, sub, mul, len, norm, lerp, rad, dirDeg, rot, poly, smooth, arc, circlePts, circle, ellipse, capsulePts, capsule, chain, place };
