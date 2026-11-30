// The fetch every connector gets.
//
// In the browser it is the page's own fetch, which only reaches networks that
// allow calls from web pages (Bluesky does). In the desktop app it is
// tauri-plugin-http's, which goes out through Rust where CORS doesn't apply,
// except for big bodies: that plugin sends a body as a JSON array of
// numbers, so a video would never make it. Anything over a megabyte goes as
// raw bytes through abs_social_upload (social_upload.rs) instead.

import { isTauri } from '@/lib/desktop';

const RAW_FROM = 1024 * 1024;

type Invoke = <T>(command: string, payload?: unknown, options?: { headers: Record<string, string> }) => Promise<T>;

function bodySize(body: BodyInit | null | undefined): number {
  if (!body) return 0;
  // A long string is a picture sent as base64 (Pinterest), heavy in the plugin's number array too.
  if (typeof body === 'string') return body.length;
  if (typeof Blob !== 'undefined' && body instanceof Blob) return body.size;
  if (body instanceof ArrayBuffer) return body.byteLength;
  if (ArrayBuffer.isView(body)) return body.byteLength;
  // FormData can hold files; it goes the raw way so its size never matters.
  if (typeof FormData !== 'undefined' && body instanceof FormData) return RAW_FROM;
  return 0;
}

async function rawRequest(url: string, init: RequestInit): Promise<Response> {
  // A Request writes out FormData with its boundary, and the content type to match.
  const request = new Request(url, { method: init.method ?? 'POST', headers: init.headers, body: init.body });
  const bytes = new Uint8Array(await request.arrayBuffer());
  const headers: Array<[string, string]> = [];
  request.headers.forEach((value, name) => headers.push([name, value]));
  const { invoke } = (await import('@tauri-apps/api/core')) as unknown as { invoke: Invoke };
  const answer = await invoke<{ status: number; headers: Array<[string, string]>; body: string }>('abs_social_upload', bytes, {
    headers: {
      'x-osg-url': encodeURIComponent(url),
      'x-osg-method': request.method,
      'x-osg-headers': encodeURIComponent(JSON.stringify(headers)),
    },
  }).catch((error: unknown) => {
    throw new TypeError(typeof error === 'string' ? error : error instanceof Error ? error.message : 'The upload failed');
  });
  const empty = answer.status === 204 || answer.status === 304 || answer.status < 200;
  // Response refuses statuses outside 200 to 599; an upload never answers those.
  const status = Math.min(599, Math.max(200, answer.status));
  return new Response(empty ? null : answer.body, { status, headers: answer.headers });
}

let desktopFetch: Promise<typeof fetch> | null = null;

function pluginFetch(): Promise<typeof fetch> {
  if (!desktopFetch) {
    desktopFetch = import('@tauri-apps/plugin-http')
      .then((module) => module.fetch as unknown as typeof fetch)
      .catch(() => window.fetch.bind(window));
  }
  return desktopFetch;
}

/** The fetch for connectors: CORS-free on the desktop, the page's own in a browser. */
export function socialFetch(): typeof fetch {
  if (!isTauri()) return window.fetch.bind(window);
  return (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (bodySize(init.body) >= RAW_FROM && url.startsWith('https://')) return rawRequest(url, init);
    const plugin = await pluginFetch();
    return plugin(input, init);
  }) as typeof fetch;
}
