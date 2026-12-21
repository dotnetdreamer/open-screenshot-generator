// Checks a template before it ships:
//   ids are unique, every picture it points at exists, no layer lies wholly off its board,
//   fonts are ones the editor knows, copy has no en or em dashes, every layer has a name,
//   the preview is the slug's own JPEG (<slug>.jpg, or <slug>-v2.jpg and on after a redraw,
//   with the earlier ones kept), no <slug>-* picture in public/data/projects goes unused,
//   the template adds no PNG there, and no picture it uses that has shipped was changed in
//   place. Text with digits that is not marked "(sample)" is listed for a second look.
//   node validate-template.mjs <slug> [slug ...]
import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import { createRequire } from 'module';
const { ROOT } = createRequire(import.meta.url)('../paths.js');
const projects = path.join(ROOT, 'public', 'data', 'projects');
const fonts = fs.readFileSync(path.join(ROOT, 'src', 'services', 'fontService.ts'), 'utf8');

// A template's own pictures (screens, photos) are JPEG. PNG is only for see-through
// cut-outs, and those go in the Images library (/elements/images/). The PNGs older
// templates shipped stay: desktop apps and published CLIs still fetch them by name
// (AGENTS.md rule 89). Shipped means on origin/main, the branch the website deploys.
let shipped = null;
try {
  const files = execFileSync('git', ['ls-tree', '-r', '--name-only', 'origin/main', '--', 'public/data/projects'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 << 20, stdio: ['ignore', 'pipe', 'ignore'] });
  shipped = new Set(files.split('\n').filter(Boolean).map((f) => f.replace(/^public/, '')));
} catch {
  // no git or no origin/main: every PNG counts as new
}

// A picture that has shipped keeps its bytes: desktop builds and published CLIs download it by
// name and refuse one whose SHA-256 is not the one they hold (AGENTS.md rule 89). Git's blob
// ids stand in for the digests: the copy on disk against the copy on origin/main. Returns
// undefined when the picture is not on origin/main (or there is no origin/main to ask).
function changedSinceShipped(src) {
  const rel = 'public' + src;
  let was;
  try {
    was = execFileSync('git', ['rev-parse', '--verify', '--quiet', `origin/main:${rel}`], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return undefined;
  }
  if (!fs.existsSync(path.join(ROOT, rel))) return 'is gone';
  const now = execFileSync('git', ['hash-object', '--', rel], { cwd: ROOT, encoding: 'utf8' }).trim();
  return now === was ? null : 'changed in place';
}

// The template's own preview: <slug>.jpg, or <slug>-v2.jpg, -v3.jpg and on once a redraw
// needed a new picture. Returns the version (1 for <slug>.jpg), or 0 when it is not its own.
function previewVersion(slug, src) {
  const esc = slug.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = new RegExp(`^/data/projects/previews/${esc}(?:-v([2-9]|[1-9][0-9]+))?\\.jpg$`).exec(src || '');
  return m ? Number(m[1] || 1) : 0;
}
const previewName = (slug, v) => `/data/projects/previews/${slug}${v > 1 ? '-v' + v : ''}.jpg`;

let failed = false;
for (const slug of process.argv.slice(2)) {
  const t = JSON.parse(fs.readFileSync(path.join(projects, slug + '.json'), 'utf8'));
  const problems = [];
  const notes = [];
  const ids = new Set();
  const used = new Set();
  for (const b of t.projectData) {
    if (ids.has(b.id)) problems.push('duplicate board id ' + b.id);
    ids.add(b.id);
    for (const e of b.elements) {
      if (ids.has(e.id)) problems.push('duplicate id ' + e.id);
      ids.add(e.id);
      if (!e.name) problems.push(`${e.id}: no name`);
      for (const key of ['imageSrc', 'screenshotSrc']) {
        if (!e[key]) continue;
        used.add(e[key]);
        if (!fs.existsSync(path.join(ROOT, 'public', e[key]))) problems.push(`${e.id}: missing ${e[key]}`);
      }
      const x0 = e.position.x, y0 = e.position.y;
      const x1 = x0 + e.size.width * e.scale, y1 = y0 + e.size.height * e.scale;
      if (x1 <= 0 || y1 <= 0 || x0 >= b.size.width || y0 >= b.size.height) problems.push(`${e.id}: wholly off board "${b.name}"`);
      if (e.type === 'text') {
        if (!fonts.includes(`family: '${e.fontFamily}'`)) problems.push(`${e.id}: unknown font ${e.fontFamily}`);
        if (/[\u2013\u2014]/.test(e.content)) problems.push(`${e.id}: en or em dash in copy`);
        if (/\d/.test(e.content) && !/\(sample\)/.test(e.name)) notes.push(`${e.id} "${e.content.replace(/\n/g, ' ')}": digits, not marked (sample)`);
      }
    }
  }
  if (/[\u2013\u2014]/.test(t.name + t.description)) problems.push('en or em dash in the name or description');
  const version = previewVersion(slug, t.previewImage);
  if (!version) problems.push(`previewImage should be /data/projects/previews/${slug}.jpg, or ${slug}-v2.jpg and on for a redrawn template`);
  else if (!fs.existsSync(path.join(ROOT, 'public', t.previewImage))) notes.push(`no ${t.previewImage.replace('/data/projects/', '')} yet (gen-previews.js makes it)`);
  // the previews before it stay, byte for byte, for the builds that still ask for them
  for (let v = 1; v < version; v++) {
    if (!fs.existsSync(path.join(ROOT, 'public', previewName(slug, v)))) problems.push(`${previewName(slug, v)} is gone: an earlier preview stays for the builds that still ask for it`);
  }
  for (const src of [...used, ...Array.from({ length: version }, (_, i) => previewName(slug, i + 1))]) {
    const change = changedSinceShipped(src);
    if (change) problems.push(`${src} has shipped and ${change}: put origin/main's copy back and save the new picture under a new name (AGENTS.md rule 89)`);
  }
  for (const f of fs.readdirSync(projects)) {
    if (f.startsWith(slug + '-') && /\.(png|jpe?g|webp)$/i.test(f) && !used.has('/data/projects/' + f)) problems.push(`unused picture ${f}`);
  }
  for (const src of used) {
    if (!src.startsWith('/data/projects/') || !/\.png$/i.test(src) || shipped?.has(src)) continue;
    problems.push(`${src} is a new PNG: save a template's own pictures as JPEG (quality 85, progressive) and see-through cut-outs in the Images library`);
  }
  if (!shipped) notes.push('could not read origin/main, so every PNG counted as new');
  const count = t.projectData.reduce((a, b) => a + b.elements.length, 0);
  console.log(`${slug}: ${t.projectData.length} boards, ${count} layers, ${problems.length ? problems.length + ' problem(s)' : 'OK'}`);
  for (const p of problems) console.log('  problem: ' + p);
  for (const n of notes) console.log('  look: ' + n);
  if (problems.length) failed = true;
}
process.exit(failed ? 1 : 0);
