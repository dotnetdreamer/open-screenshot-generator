// A stand-in for the app's own server, in node, for the sync routes
// (infra/vps/pb-hooks/080_sync.pb.js): a build that has one, a browser's
// localStorage, and a fetch that answers the routes and notes each request.
// Imported first by a test file, so the build setting is there before
// src/lib/discover/session.ts reads it.

process.env.NEXT_PUBLIC_DISCOVER_URL = 'https://box.example';

const storage = new Map<string, string>();
Object.assign(globalThis, {
  window: globalThis,
  localStorage: {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => void storage.set(key, String(value)),
    removeItem: (key: string) => void storage.delete(key),
  },
});

export interface BoxRequest {
  method: string;
  path: string;
  authorization: string | null;
}

/** Every request the box got, in order. */
export const requests: BoxRequest[] = [];
/** The answer to the next request, when a test wants a particular one (a 401, say). */
export const next: { status?: number } = {};

const documents = new Map<string, { text: string; updated: string }>();
let writes = 0;

globalThis.fetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
  const url = new URL(String(input));
  const method = init.method ?? 'GET';
  const headers = new Headers(init.headers);
  requests.push({ method, path: url.pathname, authorization: headers.get('authorization') });
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  if (next.status) {
    const status = next.status;
    delete next.status;
    return json(status, { error: 'stand-in' });
  }
  const folder = /^\/api\/openscreengen\/sync\/([^/]+)$/.exec(url.pathname);
  if (folder) return json(200, { exists: true, documents: [...documents].map(([name, entry]) => ({ name, updated: entry.updated })), blobs: [] });
  const document = /^\/api\/openscreengen\/sync\/[^/]+\/documents\/([^/]+)$/.exec(url.pathname);
  if (document && method === 'POST') {
    const file = (init.body as FormData).get('file') as Blob;
    writes += 1;
    const entry = { text: await file.text(), updated: `2030-03-18 12:00:0${writes}.000Z` };
    documents.set(decodeURIComponent(document[1]), entry);
    return json(200, { name: decodeURIComponent(document[1]), size: entry.text.length, updated: entry.updated });
  }
  if (document) {
    const entry = documents.get(decodeURIComponent(document[1]));
    return entry ? new Response(entry.text, { status: 200 }) : json(404, { error: 'no such document' });
  }
  return json(404, { error: 'no such place' });
}) as typeof fetch;
