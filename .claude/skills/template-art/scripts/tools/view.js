// Put pictures side by side on an HTML page in the scratch folder, to look at them together.
//   node view.js <page-name> <width-px> <file-or-folder ...>
// A folder adds every PNG and JPEG in it, sorted by name. Prints the page's path.
const fs = require('fs');
const path = require('path');
const { SCRATCH, fileUrl } = require('../paths');
const [name, width, ...inputs] = process.argv.slice(2);
if (!name || !width || !inputs.length) {
  console.error('usage: node view.js <page-name> <width-px> <file-or-folder ...>');
  process.exit(1);
}
const files = inputs.flatMap((p) => {
  const abs = path.resolve(p);
  if (fs.statSync(abs).isDirectory()) return fs.readdirSync(abs).filter((f) => /\.(png|jpe?g)$/i.test(f)).sort().map((f) => path.join(abs, f));
  return [abs];
});
const stamp = Date.now();
const html = `<!doctype html><html><body style="margin:0;background:#cfcfcf;display:flex;flex-wrap:wrap;gap:6px;padding:6px;align-items:flex-start">${files
  .map((f) => `<img src="${fileUrl(f)}?v=${stamp}" title="${path.basename(f)}" style="width:${width}px;display:block;outline:1px solid #999">`)
  .join('')}</body></html>`;
const out = path.join(SCRATCH, name.endsWith('.html') ? name : name + '.html');
fs.writeFileSync(out, html);
console.log(out);
