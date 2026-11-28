// Imported first by a test that runs as a sub-path deploy (GitHub Pages):
// src/lib/basePath.ts reads NEXT_PUBLIC_BASE_PATH once, as it loads, so it has
// to be set before anything imports that module.
process.env.NEXT_PUBLIC_BASE_PATH = '/artboard-studio';
