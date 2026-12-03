// Where things are: the repository root, packages from its node_modules, and the
// git-ignored scratch folder that previews, screen HTML and exports go to.
const fs = require('fs');
const path = require('path');

function findRoot(from) {
  let dir = from;
  for (;;) {
    if (fs.existsSync(path.join(dir, 'package.json')) && fs.existsSync(path.join(dir, 'src', 'lib', 'imageLibrary.ts'))) return dir;
    const up = path.dirname(dir);
    if (up === dir) throw new Error('template-art: run it inside the open-screenshot-generator repository');
    dir = up;
  }
}

const ROOT = findRoot(__dirname);
const SCRATCH = path.join(ROOT, 'tests', 'e2e', '.tmp', 'template-art');
fs.mkdirSync(SCRATCH, { recursive: true });

/** A package installed for the repository (playwright, sharp), loaded from its node_modules. */
const fromRoot = (name) => require(require.resolve(name, { paths: [ROOT] }));

/** A file:// URL for an absolute path, for pages that load local pictures. */
const fileUrl = (abs) => 'file:///' + abs.replace(/\\/g, '/').replace(/^\//, '');

module.exports = { ROOT, SCRATCH, fromRoot, fileUrl };
