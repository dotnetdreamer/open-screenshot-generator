// Builds Quick start's optional matching worker, and the model runtime it
// loads on the first match, into public/template-matching/. Run by
// `npm run dev` and `npm run build` after build-cutout.mjs, whose copy of
// onnxruntime-web's WebAssembly in public/cutout/ort/ the runtime uses;
// `--watch` rebuilds both on every change. Nothing it writes is committed.
//
// Two files rather than one so the download path stays light: the worker must
// never contain onnxruntime or the tokenizer, and the build stops if it does.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(repo, 'package.json'));
const esbuild = require('esbuild');

const watch = process.argv.includes('--watch');
const outDir = path.join(repo, 'public', 'template-matching');
fs.mkdirSync(outDir, { recursive: true });

const common = {
  bundle: true,
  format: 'esm',
  // WKWebView on the oldest macOS the app supports, WebView2 and WebKitGTK.
  // The model itself only runs where WebGPU does, but the worker has to load
  // everywhere to say so.
  target: ['safari15', 'chrome110'],
  platform: 'browser',
  alias: { '@': path.join(repo, 'src') },
  minify: !watch,
  sourcemap: watch ? 'inline' : false,
  logLevel: 'warning',
  legalComments: 'none',
  metafile: true,
};

const worker = {
  ...common,
  entryPoints: [path.join(repo, 'src', 'lib', 'intake', 'worker', 'semanticMatchingWorker.ts')],
  outfile: path.join(outDir, 'template-matching-worker.js'),
};
const runtime = {
  ...common,
  entryPoints: [path.join(repo, 'src', 'lib', 'intake', 'worker', 'semanticRuntime.ts')],
  outfile: path.join(outDir, 'template-matching-runtime.js'),
};

function checkWorker(result) {
  const heavy = Object.keys(result.metafile.inputs).filter((input) => /onnxruntime|@huggingface/.test(input));
  if (heavy.length) {
    throw new Error(`template-matching-worker.js must not contain the model runtime, but bundles:\n  ${heavy.join('\n  ')}`);
  }
}

if (watch) {
  const plugin = { name: 'check-worker', setup: (build) => build.onEnd((result) => result.metafile && checkWorker(result)) };
  for (const options of [{ ...worker, plugins: [plugin] }, runtime]) await (await esbuild.context(options)).watch();
  console.log('template matching worker: watching');
} else {
  checkWorker(await esbuild.build(worker));
  await esbuild.build(runtime);
}
