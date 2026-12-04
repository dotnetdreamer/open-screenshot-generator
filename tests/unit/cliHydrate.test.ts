// The CLI downloads what its tarball leaves out (cli/src/editor/assets.ts
// hydrate), checked against the manifest's sha256. An entry with its own
// address (the background remover's engine, pinned on jsDelivr by
// cli/scripts/pack-editor.mjs) comes from there first, and from the editor's
// site when that address fails or sends other bytes.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';

process.env.OSG_CACHE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'osg-hydrate-'));
const { hydrate } = await import('../../cli/src/editor/assets');

const sha256 = (body: Buffer) => crypto.createHash('sha256').update(body).digest('hex');

/** Bytes of its own for each case: the cache is by content, so a file another case fetched is never fetched again. */
const fileFor = (name: string) => Buffer.from(`\0asm the engine for ${name}`);

/** A server answering every path with `body` (or 404 for null), counting its requests, closed after the test. */
async function serve(t: { after: (fn: () => void) => void }, body: Buffer | null): Promise<{ url: string; hits: () => number }> {
  let hits = 0;
  const server = http.createServer((_request, response) => {
    hits += 1;
    // No kept-alive connection, so closing the server ends the test run.
    response.setHeader('Connection', 'close');
    if (body) response.end(body);
    else {
      response.statusCode = 404;
      response.end('not here');
    }
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, hits: () => hits };
}

function manifestFor(requestPath: string, file: Buffer, url?: string) {
  const entry = { path: requestPath, bytes: file.length, sha256: sha256(file), ...(url ? { url } : {}) };
  return { version: 'test', tiers: { templates: [requestPath] }, entries: { [requestPath]: entry } };
}

test('an entry with its own address comes from there, and the site is not asked', async (t) => {
  const file = fileFor('pinned');
  const pinned = await serve(t, file);
  const site = await serve(t, file);
  const manifest = manifestFor('/cutout/ort/one.wasm', file, `${pinned.url}/npm/one.wasm`);
  const body = await hydrate('/cutout/ort/one.wasm', { manifest, assetsBaseUrl: site.url, offline: false });
  assert.deepEqual(body, file);
  assert.equal(pinned.hits(), 1);
  assert.equal(site.hits(), 0);
});

test('when its own address fails or sends other bytes, it comes from the site', async (t) => {
  for (const [name, answer] of [['gone.wasm', null], ['other.wasm', Buffer.from('another version')]] as const) {
    const file = fileFor(name);
    const pinned = await serve(t, answer);
    const site = await serve(t, file);
    const manifest = manifestFor(`/cutout/ort/${name}`, file, `${pinned.url}/npm/${name}`);
    const body = await hydrate(`/cutout/ort/${name}`, { manifest, assetsBaseUrl: site.url, offline: false });
    assert.deepEqual(body, file, name);
    assert.equal(pinned.hits(), 1, name);
    assert.equal(site.hits(), 1, name);
  }
});

test('when neither serves the recorded bytes, the call fails and says why', async (t) => {
  const file = fileFor('none');
  const pinned = await serve(t, null);
  const site = await serve(t, Buffer.from('the site moved on'));
  const manifest = manifestFor('/cutout/ort/none.wasm', file, `${pinned.url}/npm/none.wasm`);
  await assert.rejects(hydrate('/cutout/ort/none.wasm', { manifest, assetsBaseUrl: site.url, offline: false }), /digest mismatch/);
});

test('an address that answers and then drops the connection partway falls back to the site', async (t) => {
  const file = fileFor('dropped');
  // Says the whole file is coming, sends some of it, and hangs up.
  const dropping = http.createServer((_request, response) => {
    response.writeHead(200, { 'Content-Length': String(file.length * 4), Connection: 'close' });
    response.write(file.subarray(0, 4));
    setTimeout(() => response.socket?.destroy(), 20);
  });
  await new Promise<void>((done) => dropping.listen(0, '127.0.0.1', done));
  t.after(() => {
    dropping.closeAllConnections();
    dropping.close();
  });
  const site = await serve(t, file);
  const pinned = `http://127.0.0.1:${(dropping.address() as AddressInfo).port}/npm/dropped.wasm`;
  const manifest = manifestFor('/cutout/ort/dropped.wasm', file, pinned);
  const body = await hydrate('/cutout/ort/dropped.wasm', { manifest, assetsBaseUrl: site.url, offline: false });
  assert.deepEqual(body, file);
  assert.equal(site.hits(), 1);
});
