// Writes public/data/ai/template-embeddings.json: one vector per template, made
// by the same worker and model runtime the app runs, for Quick start's optional
// matching (src/lib/intake/semanticMatching.ts).
//
//   npm run gen:template-embeddings [-- --models <folder>]
//
// Run it after changing a template, its description or templateCategories.ts,
// beside `npm run gen:ai-catalog`; until then the app turns matching off with a
// note, because the shipped vectors no longer describe the catalog. It needs a
// computer whose Chrome has WebGPU. The model's text files (about 207 MB) are
// read from --models when given, and otherwise downloaded once from the pinned
// Hugging Face commit into node_modules/.cache, each checked against its
// SHA-256. Nothing else runs it: install, dev, build and the tests only read
// the file it writes.
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(repo, 'package.json'));
const { build } = require('esbuild');

const args = process.argv.slice(2);
const modelsArg = args.includes('--models') ? args[args.indexOf('--models') + 1] : process.env.TEMPLATE_MATCHING_MODELS;

// --- the app's own modules, bundled for Node ---------------------------------------------
const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'template-embeddings-'));
const entry = path.join(workDir, 'entry.mjs');
fs.writeFileSync(
  entry,
  [
    `export { TEMPLATE_CATEGORIES } from ${JSON.stringify(path.join(repo, 'src/lib/templateCategories.ts'))};`,
    `export { buildTemplateIndex } from ${JSON.stringify(path.join(repo, 'src/lib/intake/templateIndex.ts'))};`,
    `export * from ${JSON.stringify(path.join(repo, 'src/lib/intake/templateSemantics.ts'))};`,
    `export * from ${JSON.stringify(path.join(repo, 'src/lib/intake/semanticModel.ts'))};`,
  ].join('\n')
);
await build({
  entryPoints: [entry],
  bundle: true,
  format: 'esm',
  platform: 'node',
  outfile: path.join(workDir, 'bundle.mjs'),
  alias: { '@': path.join(repo, 'src') },
  logLevel: 'silent',
});
const lib = await import(pathToFileURL(path.join(workDir, 'bundle.mjs')).href);

// --- the catalog, loaded the way projectService.loadProjectTemplates does ----------------
const projectsDir = path.join(repo, 'public/data/projects');
const templates = lib.TEMPLATE_CATEGORIES.flatMap((category) =>
  category.files.map((filename) => {
    const data = JSON.parse(fs.readFileSync(path.join(projectsDir, filename), 'utf8'));
    const baseName = filename.replace('.json', '');
    const displayName = baseName.charAt(0).toUpperCase() + baseName.slice(1);
    const name = (!Array.isArray(data) && data.name) || displayName;
    return {
      id: `template_${baseName}`,
      name,
      description: (!Array.isArray(data) && data.description) || `${name} project template`,
      category: category.id,
      projectData: Array.isArray(data) ? data : data.projectData || [],
    };
  })
);
const index = lib.buildTemplateIndex(templates);
const byId = new Map(templates.map((t) => [t.id, t]));
const items = [...index.values()].map((indexed) => {
  const descriptor = lib.templateDescriptor(byId.get(indexed.id), indexed);
  return { id: indexed.id, descriptor, hash: lib.templateHash(descriptor) };
});

// --- the model's text files ----------------------------------------------------------------
const modelDir = modelsArg
  ? path.resolve(modelsArg)
  : path.join(repo, 'node_modules', '.cache', 'osg-template-matching', lib.SEMANTIC_MODEL.exportRevision);
async function ensureFile(spec) {
  const target = path.join(modelDir, spec.path);
  const sha = (buffer) => crypto.createHash('sha256').update(buffer).digest('hex');
  if (fs.existsSync(target) && fs.statSync(target).size === spec.bytes && sha(fs.readFileSync(target)) === spec.sha256) return;
  if (modelsArg) throw new Error(`${spec.path} in ${modelDir} is missing or does not match the pinned file`);
  console.log(`gen-template-embeddings: downloading ${spec.path} (${Math.round(spec.bytes / 1e6)} MB)`);
  const response = await fetch(lib.fileUrl(spec.path));
  if (!response.ok) throw new Error(`${spec.path}: HTTP ${response.status}`);
  const buffer = Buffer.from(await response.arrayBuffer());
  if (buffer.length !== spec.bytes || sha(buffer) !== spec.sha256) throw new Error(`${spec.path} came through damaged`);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, buffer);
}
for (const spec of lib.TEXT_FILES) await ensureFile(spec);

// --- the worker and the runtime, as the app ships them --------------------------------------
for (const script of ['build-cutout.mjs', 'build-template-matching.mjs']) {
  const run = spawnSync(process.execPath, [path.join(repo, 'scripts', script)], { cwd: repo, stdio: 'inherit' });
  if (run.status !== 0) throw new Error(`${script} failed`);
}

const ROUTES = [
  ['/template-matching/', path.join(repo, 'public/template-matching')],
  ['/cutout/ort/', path.join(repo, 'public/cutout/ort')],
  ['/models/', modelDir],
];
const TYPES = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.wasm': 'application/wasm', '.json': 'application/json' };
const PAGE = `<!doctype html><meta charset="utf-8"><title>template embeddings</title><script type="module">
let next = 1; const waiting = new Map();
const worker = new Worker('/template-matching/template-matching-worker.js', { type: 'module' });
worker.onmessage = (e) => { const w = waiting.get(e.data.id); if (!w || e.data.type === 'progress') return; waiting.delete(e.data.id); e.data.type === 'done' ? w.resolve(e.data.result) : w.reject(new Error(e.data.error)); };
const ask = (body) => new Promise((resolve, reject) => { const id = next++; waiting.set(id, { resolve, reject }); worker.postMessage({ ...body, id }); });
window.embed = async (files, texts, dims) => {
  await ask({ type: 'download', files, mirror: location.origin + '/models' });
  const out = [];
  for (let i = 0; i < texts.length; i += 16) {
    const vectors = await ask({ type: 'texts', texts: texts.slice(i, i + 16), dims });
    for (const v of vectors) out.push(Array.from(v));
  }
  return out;
};
document.title = 'ready';
</script>`;
const server = http.createServer((req, res) => {
  const pathname = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (pathname === '/') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(PAGE);
    return;
  }
  const route = ROUTES.find(([prefix]) => pathname.startsWith(prefix));
  const file = route && path.join(route[1], pathname.slice(route[0].length));
  if (!file || !file.startsWith(route[1]) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404);
    res.end();
    return;
  }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Content-Length': fs.statSync(file).size });
  fs.createReadStream(file).pipe(res);
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;

const { chromium } = require('@playwright/test');
const launch = (options) => chromium.launch({ headless: true, args: ['--enable-unsafe-webgpu'], ...options });
const browser = await launch({ channel: 'chrome' }).catch(() => launch({}));
let vectors;
try {
  const page = await browser.newPage();
  await page.goto(origin);
  await page.waitForFunction(() => document.title === 'ready');
  const texts = items.map((item) => item.descriptor);
  vectors = await page.evaluate(([files, texts, dims]) => window.embed(files, texts, dims), [lib.TEXT_FILES, texts, lib.MATCHING.dims]);
} finally {
  await browser.close();
  server.close();
  fs.rmSync(workDir, { recursive: true, force: true });
}

// --- the file ----------------------------------------------------------------------------------
const ortVersion = JSON.parse(fs.readFileSync(path.join(repo, 'node_modules/onnxruntime-web/package.json'), 'utf8')).version;
const header = {
  schema: lib.BANK_SCHEMA,
  descriptorVersion: lib.DESCRIPTOR_VERSION,
  model: {
    model: lib.SEMANTIC_MODEL.model,
    modelRevision: lib.SEMANTIC_MODEL.modelRevision,
    export: lib.SEMANTIC_MODEL.export,
    exportRevision: lib.SEMANTIC_MODEL.exportRevision,
    dtype: lib.SEMANTIC_MODEL.dtype,
  },
  runtime: `onnxruntime-web ${ortVersion}, WebGPU`,
  dims: lib.MATCHING.dims,
  queryPrefix: lib.QUERY_PREFIX,
  encoding: 'int8',
  catalog: lib.catalogFingerprint(items),
};
const rows = items.map((item, i) => {
  const v = vectors[i];
  if (!v || v.length !== lib.MATCHING.dims || !v.every(Number.isFinite)) throw new Error(`No usable vector for ${item.id}`);
  return JSON.stringify({ id: item.id, hash: item.hash, ...lib.encodeVector(v) });
});
const text = `${JSON.stringify(header, null, 2).replace(/\n}$/, ',\n  "templates": [\n')}    ${rows.join(',\n    ')}\n  ]\n}\n`;
JSON.parse(text);
const target = path.join(repo, 'public', ...lib.BANK_PATH.split('/').filter(Boolean));
fs.mkdirSync(path.dirname(target), { recursive: true });
fs.writeFileSync(target, text);
console.log(`gen-template-embeddings: wrote ${path.relative(repo, target)} (${items.length} templates, ${Math.round(text.length / 1024)} KB)`);
