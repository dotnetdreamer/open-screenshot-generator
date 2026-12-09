// Element builders for template JSON (artboard coordinates, 1206 x 2622 boards).
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import { pathToFileURL } from 'url';
export const ROOT = createRequire(import.meta.url)('../paths.js').ROOT;
const libMod = await import(pathToFileURL(path.join(ROOT, 'src/lib/elementLibrary.ts')).href);
const LIB = Object.fromEntries(libMod.ELEMENT_CATEGORIES.flatMap((c) => c.items).map((i) => [i.id, i]));
export const libItem = (id) => {
  const it = LIB[id];
  if (!it) throw new Error('no library item ' + id);
  return it;
};

const r1 = (n) => Math.round(n * 10) / 10;
const base = (o, type) => {
  const e = {
    id: o.id,
    type,
    name: o.name,
    position: { x: r1(o.x), y: r1(o.y) },
    size: { width: r1(o.w), height: r1(o.h) },
    rotation: o.rot || 0,
    scale: 1,
  };
  if (o.opacity != null) e.opacity = o.opacity;
  if (o.shadow) e.shadow = o.shadow;
  if (o.blur) e.blur = o.blur;
  if (o.group) { e.groupId = o.group.id; e.groupName = o.group.name; }
  if (o.span) e.spanArtboards = true;
  if (o.spanBehind) e.spanBehind = true;
  if (o.libraryId) e.libraryId = o.libraryId;
  return e;
};

// Text: size is the display size in px (fontSize = size * 0.3). Box height hugs the lines unless h is given.
export const text = (o) => {
  const fontSize = r1(o.size * 0.3);
  const lines = (o.content.match(/\n/g) || []).length + 1;
  const lh = o.lh ?? 1.1;
  const h = o.h ?? Math.ceil(lines * o.size * lh + 0.32 * o.size);
  const e = {
    ...base({ ...o, h }, 'text'),
    content: o.content,
    fontSize,
    color: o.color || '#17171C',
    fontFamily: o.font,
    fontWeight: String(o.weight ?? 400),
    textAlign: o.align || 'left',
    lineHeight: lh,
  };
  if (o.ls != null) e.letterSpacing = o.ls;
  if (o.outline) { e.outlineColor = o.outline.color; e.outlineWidth = r1(o.outline.width * 0.3); }
  if (o.gradient) e.fillGradient = o.gradient;
  if (o.fontStyle) e.fontStyle = o.fontStyle;
  return e;
};

export const rect = (o) => {
  const e = { ...base(o, 'shape'), shapeType: 'rectangle', fillColor: o.fill ?? '#FFFFFF', strokeColor: o.stroke || '#17171C', strokeWidth: o.sw || 0 };
  if (o.radius != null) e.borderRadius = o.radius;
  if (o.gradient) e.fillGradient = o.gradient;
  if (o.fillOpacity != null) e.fillOpacity = o.fillOpacity;
  return e;
};

export const circle = (o) => {
  const e = { ...base(o, 'shape'), shapeType: 'circle', fillColor: o.fill ?? '#FFFFFF', strokeColor: o.stroke || '#17171C', strokeWidth: o.sw || 0 };
  if (o.gradient) e.fillGradient = o.gradient;
  if (o.fillOpacity != null) e.fillOpacity = o.fillOpacity;
  return e;
};

// A custom-svg shape. Either { lib: 'decor-puffy-cloud' } or { path, viewBox, strokeOnly, baseStroke, evenodd }.
export const vec = (o) => {
  let customPath = o.path, sp = {};
  if (o.lib) {
    const it = libItem(o.lib);
    customPath = it.styleProps.customPath;
    sp = { ...(it.styleProps.specialProps || {}) };
  }
  if (o.viewBox) sp.viewBox = o.viewBox;
  if (!sp.viewBox) sp.viewBox = '0 0 100 100';
  if (o.strokeOnly != null) { if (o.strokeOnly) { sp.strokeOnly = true; sp.baseStrokeWidth = o.baseStroke ?? sp.baseStrokeWidth ?? 4; } else { delete sp.strokeOnly; delete sp.baseStrokeWidth; } }
  if (o.evenodd) sp.fillRule = 'evenodd';
  const e = {
    ...base(o, 'shape'),
    shapeType: 'custom-svg',
    fillColor: o.fill ?? '#FFFFFF',
    strokeColor: o.stroke || '#17171C',
    strokeWidth: o.sw || 0,
    customPath,
    specialProps: sp,
  };
  if (o.gradient) e.fillGradient = o.gradient;
  if (o.fillOpacity != null) e.fillOpacity = o.fillOpacity;
  return e;
};

export const image = (o) => {
  const e = { ...base(o, 'image'), imageSrc: o.src, objectFit: o.fit || 'contain' };
  if (o.alt) e.imageAlt = o.alt;
  if (o.radius) e.borderRadius = o.radius;
  if (o.tint) { e.tintColor = o.tint.color; e.tintOpacity = o.tint.opacity; }
  return e;
};

export const device = (o) => {
  const e = {
    ...base(o, 'device'),
    deviceType: o.type || 'iphone-17-pro-max',
    screenshotSrc: o.src,
    naturalScreenshotWidth: 1206,
    naturalScreenshotHeight: 2622,
    screenshotObjectFit: 'cover',
    screenshotRect: { left: 0, top: 0, width: 100, height: 100 },
  };
  if (o.style) e.styleType = o.style;
  if (o.frameColor) e.frameColor = o.frameColor;
  if (o.extra) Object.assign(e, o.extra);
  return e;
};

// Box for a flat iphone-17-pro-max whose screen keeps the 1206 x 2622 shape.
export const phoneH = (w) => Math.round(w * (0.944 / 0.46 + 0.048));

export const board = (o) => {
  const b = {
    id: o.id,
    name: o.name,
    position: { x: 0, y: 0 },
    size: { width: 1206, height: 2622 },
    backgroundColor: o.bg,
    zoom: 1,
    elements: o.elements.flat().filter(Boolean),
  };
  if (o.gradient) { b.backgroundType = 'gradient'; b.backgroundGradient = o.gradient; }
  return b;
};

export const group = (id, name) => ({ id, name });

// Turn built layers as one piece: each layer's centre turns about (cx, cy) by deg (clockwise)
// and its own rotation grows by deg, so a tilted card keeps its words, icons and buttons in place.
export const spin = (els, cx, cy, deg) => {
  const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  for (const e of els.flat().filter(Boolean)) {
    const dx = e.position.x + e.size.width / 2 - cx, dy = e.position.y + e.size.height / 2 - cy;
    e.position = { x: r1(cx + dx * c - dy * s - e.size.width / 2), y: r1(cy + dx * s + dy * c - e.size.height / 2) };
    e.rotation = r1((e.rotation || 0) + deg);
  }
  return els;
};

// Precise dimensions of a PNG under public/ (for images keeping their aspect).
export const pngSize = (rel) => {
  const b = fs.readFileSync(path.join(ROOT, 'public', rel));
  return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
};
// Image sized by height (or width), keeping the file's aspect.
export const art = (o) => {
  const s = pngSize(o.src.replace(/^\//, ''));
  const w = o.w ?? (o.h * s.w) / s.h;
  const h = o.h ?? (o.w * s.h) / s.w;
  return image({ ...o, w, h });
};

// Writes public/data/projects/<slug>.json, or <dir>/<slug>.json when the script runs with --out <dir>.
export const writeTemplate = (slug, tpl) => {
  const outAt = process.argv.indexOf('--out');
  const dir = outAt >= 0 ? path.resolve(process.argv[outAt + 1]) : path.join(ROOT, 'public/data/projects');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, slug + '.json');
  fs.writeFileSync(file, JSON.stringify(tpl, null, 2) + '\n');
  const n = tpl.projectData.reduce((a, b) => a + b.elements.length, 0);
  console.log('wrote', path.relative(ROOT, file), tpl.projectData.length, 'boards', n, 'elements');
};
