// A local room for the live collaboration specs, so they never reach the
// production relay or the production Discover box.
//
// It runs the signalling relay from infra/vps/mcp-relay with no PocketBase
// (the relay then lets anybody signal), and a stand-in for the Discover box
// that answers only the capabilities probe, with cloud projects off. Point an
// editor at it, then run the specs that need it with E2E_COLLAB_RIG=1:
//
//   NEXT_PUBLIC_COLLAB_URL=http://127.0.0.1:8898
//   NEXT_PUBLIC_DISCOVER_URL=http://127.0.0.1:8899
//   NEXT_PUBLIC_STUN_URLS=" "    (a space: no STUN, both peers are on this machine)
//
// The editor reads those when its dev server starts, and the shared dev server
// on :9002 points at production, so this needs a dev server of its own on
// another port, run from a copy of the app (two `next dev` in one checkout
// share .next). Then:
//
//   E2E_COLLAB_RIG=1 E2E_BASE_URL=http://localhost:9010 E2E_NO_SERVER=1 \
//     npx playwright test --project=web tests/e2e/specs/translation-landing-collab.spec.ts
//
// Usage: node tests/e2e/tools/collab-rig.mjs [--relay 8898] [--discover 8899]

import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i === -1 ? fallback : args[i + 1];
};
const relayPort = Number(flag('relay', 8898));
const discoverPort = Number(flag('discover', 8899));
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

const env = { ...process.env, PORT: String(relayPort) };
delete env.POCKETBASE_URL;
const relay = spawn(process.execPath, [path.join(repo, 'infra', 'vps', 'mcp-relay', 'src', 'server.js')], {
  env,
  stdio: 'inherit',
});
relay.on('exit', (code) => {
  console.log(`[collab-rig] the relay stopped (${code})`);
  process.exit(code ?? 1);
});

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
};
const CAPABILITIES = { enabled: true, writes: false, signin: false, google: false, github: false, githubPat: false, cloudProjects: false };

createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost');
  if (req.method === 'OPTIONS') {
    res.writeHead(204, CORS);
    res.end();
    return;
  }
  if (url.pathname === '/api/openscreengen/auth/methods') {
    res.writeHead(200, { ...CORS, 'content-type': 'application/json' });
    res.end(JSON.stringify(CAPABILITIES));
    return;
  }
  res.writeHead(404, { ...CORS, 'content-type': 'application/json' });
  res.end('{"message":"not in the rig"}');
}).listen(discoverPort, '127.0.0.1', () => {
  console.log(`[collab-rig] relay on http://127.0.0.1:${relayPort}, Discover stand-in on http://127.0.0.1:${discoverPort}`);
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    relay.kill();
    process.exit(0);
  });
}
