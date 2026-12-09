// The desktop's fetch (desktopFetch.ts) against a stand-in for
// tauri-plugin-http's Rust side that opens and closes resource ids as the
// app's copy does (2.5.9 as patched in src-tauri/vendor/tauri-plugin-http): a
// request stays open once answered, a body closes when a read finds its end,
// closing a body ends a read that waits for the server and lets its
// connection go, closing a body that is gone already is no error, and any
// other command for a closed id fails with "The resource id N is invalid." A
// look a to z shares one signal across its requests, and Stop comes after
// some are over, while one waits for its answer, or while an answer's body is
// still coming. Up to 64 KB of a body are read before the caller asks, so an
// answer nobody reads, such as an upload's, leaves nothing open.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dropBody } from '@/lib/account/transport';
import { desktopFetch } from '@/lib/desktopFetch';

type Resource =
  | { kind: 'request'; sender: boolean; cancel?: () => void }
  | { kind: 'body'; chunks: Uint8Array[]; reads: number; held: number[]; slowEnd: boolean; cutShort?: () => void };

/**
 * The Rust side. `heldAnswers` wait for release() before their answer;
 * `heldReads` names, per URL, which reads of the body wait for release(),
 * counted from 0, as when the server hasn't sent that part yet; `slowEnds`
 * are URLs whose read that finds the end closes the body at once and then
 * waits for release() before it answers, as when that answer is on its way.
 * `bodyText` is every answer's body, "an answer" unless given; "" is empty.
 * `chunkBytes` hands it over in pieces of that size, as the network may.
 * `contentType` is every answer's type, "text/plain" unless given.
 */
function rustSide(options: { heldAnswers?: string[]; heldReads?: Record<string, number[]>; slowEnds?: string[]; status?: number; bodyText?: string; chunkBytes?: number; contentType?: string } = {}) {
  let next = 1;
  const open = new Map<number, Resource>();
  const invalid: string[] = [];
  const sent: string[] = [];
  const configs: Array<{ method: string; url: string; headers: Array<[string, string]>; data: number[] | null }> = [];
  const urls = new Map<number, string>();
  const waiting: Array<() => void> = [];
  /** Bodies closed while a read waited for the server: their connections went then. */
  const cutShort: number[] = [];
  /** Closes for a body that was gone already, which the patched plugin answers with no error. */
  const closedAgain: number[] = [];
  const fail = (cmd: string, rid: number) => {
    invalid.push(`${cmd.replace('plugin:http|', '')} ${rid}`);
    return Promise.reject(`The resource id ${rid} is invalid.`);
  };
  const invoke = async <T>(cmd: string, args: Record<string, unknown> = {}): Promise<T> => {
    const rid = (args.rid as number | undefined) ?? 0;
    sent.push(`${cmd.replace('plugin:http|', '')}${args.rid === undefined ? '' : ` ${rid}`}`);
    const resource = open.get(rid);
    switch (cmd) {
      case 'plugin:http|fetch': {
        const config = args.clientConfig as (typeof configs)[number];
        const id = next++;
        open.set(id, { kind: 'request', sender: true });
        urls.set(id, config.url);
        configs.push(config);
        return id as T;
      }
      case 'plugin:http|fetch_send': {
        if (resource?.kind !== 'request') return fail(cmd, rid);
        const url = urls.get(rid)!;
        return new Promise((resolve, reject) => {
          const answer = () => {
            const body = next++;
            open.set(body, {
              kind: 'body',
              chunks: options.bodyText === '' ? [] : pieces(new TextEncoder().encode(options.bodyText ?? 'an answer'), options.chunkBytes),
              reads: 0,
              held: options.heldReads?.[url] ?? [],
              slowEnd: options.slowEnds?.includes(url) ?? false,
            });
            resolve({ status: options.status ?? 200, statusText: 'OK', url, headers: [['content-type', options.contentType ?? 'text/plain'], ['set-cookie', 'seen=1']], rid: body } as T);
          };
          resource.cancel = () => {
            open.delete(rid);
            reject('Request canceled');
          };
          if (options.heldAnswers?.includes(url)) waiting.push(answer);
          else answer();
        });
      }
      case 'plugin:http|fetch_cancel': {
        if (resource?.kind !== 'request' || !resource.sender) return fail(cmd, rid);
        resource.sender = false;
        resource.cancel?.();
        return null as T;
      }
      case 'plugin:http|fetch_read_body': {
        if (resource?.kind !== 'body') return fail(cmd, rid);
        if (resource.held.includes(resource.reads++)) {
          // Waiting for the server, until release() or until the body is closed.
          await new Promise<void>((resolve, reject) => {
            waiting.push(resolve);
            resource.cutShort = () => reject('Request canceled');
          });
          resource.cutShort = undefined;
        }
        const chunk = resource.chunks.shift();
        if (!chunk) {
          // The end of the body: the Rust side closes it, unless a close came first.
          open.delete(rid);
          if (resource.slowEnd) await new Promise<void>((resolve) => waiting.push(resolve));
          return [1] as T;
        }
        return [...chunk, 0] as T;
      }
      case 'plugin:http|fetch_cancel_body': {
        if (resource?.kind !== 'body') {
          closedAgain.push(rid);
          return null as T;
        }
        open.delete(rid);
        if (resource.cutShort) {
          cutShort.push(rid);
          resource.cutShort();
        }
        return null as T;
      }
      default:
        throw new Error(`no ${cmd}`);
    }
  };
  const release = () => waiting.splice(0).forEach((each) => each());
  return { fetch: desktopFetch(invoke), invalid, sent, open, configs, release, cutShort, closedAgain };
}

/** `bytes` in pieces of `size`, or whole. */
function pieces(bytes: Uint8Array, size?: number): Uint8Array[] {
  if (!size) return [bytes];
  const out: Uint8Array[] = [];
  for (let at = 0; at < bytes.length; at += size) out.push(bytes.slice(at, at + size));
  return out;
}

/** Runs a test's body and gives back the promises nothing caught meanwhile. */
async function uncaughtDuring(run: () => Promise<void>): Promise<unknown[]> {
  const uncaught: unknown[] = [];
  const onUncaught = (reason: unknown) => uncaught.push(reason);
  process.on('unhandledRejection', onUncaught);
  try {
    await run();
    await new Promise((resolve) => setTimeout(resolve, 50));
    return uncaught;
  } finally {
    process.off('unhandledRejection', onUncaught);
  }
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 10));
// A test whose read never settles fails after 5 s instead of waiting for ever.
const stopped = (error: unknown) => (error as Error)?.name === 'AbortError';

test('Stop on a signal shared by several requests cancels the one waiting for its answer and leaves the finished ones alone', { timeout: 5_000 }, async () => {
  const side = rustSide({ heldAnswers: ['https://example.com/4'] });
  const uncaught = await uncaughtDuring(async () => {
    const stop = new AbortController();
    for (const n of [1, 2, 3]) assert.equal(await (await side.fetch(`https://example.com/${n}`, { signal: stop.signal })).text(), 'an answer');
    const inFlight = side.fetch('https://example.com/4', { signal: stop.signal });
    await tick();
    stop.abort();
    await assert.rejects(inFlight, stopped);
  });
  assert.deepEqual(uncaught, []);
  assert.deepEqual(side.invalid, []);
  // One cancel, for the fourth request, and no body closed twice.
  assert.deepEqual(side.sent.filter((each) => each.startsWith('fetch_cancel')), ['fetch_cancel 7']);
  assert.equal(side.open.size, 3);
});

test('Stop while the body is on its way fails the read at once and closes the body, which ends the read that waits and its connection', { timeout: 5_000 }, async () => {
  const url = 'https://example.com/slow-body';
  const side = rustSide({ heldReads: { [url]: [0] } });
  const uncaught = await uncaughtDuring(async () => {
    const stop = new AbortController();
    const response = await side.fetch(url, { signal: stop.signal });
    assert.equal(response.status, 200);
    const reading = response.text();
    await tick();
    stop.abort();
    // Before the server sends anything more.
    const early = await Promise.race([reading.then(() => 'read', (error) => (stopped(error) ? 'stopped' : error)), tick().then(() => 'still waiting')]);
    assert.equal(early, 'stopped');
    // The fifth audit: the close went only once the read came back, so a stalled server kept the connection.
    assert.deepEqual(side.sent.filter((each) => each.startsWith('fetch_cancel')), ['fetch_cancel_body 2']);
    assert.deepEqual(side.cutShort, [2]);
    side.release();
    await tick();
  });
  assert.deepEqual(uncaught, []);
  assert.deepEqual(side.invalid, []);
  assert.deepEqual(side.closedAgain, []);
  // The request stays open, as an answered one does on the Rust side; the body is gone.
  assert.deepEqual([...side.open.keys()], [1]);
});

test('Stop while a later read waits ends it the same way, after the part that came', { timeout: 5_000 }, async () => {
  const url = 'https://example.com/ending';
  const side = rustSide({ heldReads: { [url]: [1] } });
  const uncaught = await uncaughtDuring(async () => {
    const stop = new AbortController();
    const response = await side.fetch(url, { signal: stop.signal });
    const reader = response.body!.getReader();
    assert.equal(new TextDecoder().decode((await reader.read()).value), 'an answer');
    const end = reader.read();
    await tick();
    stop.abort();
    await assert.rejects(end, stopped);
    assert.deepEqual(side.cutShort, [2]);
    side.release();
    await tick();
  });
  assert.deepEqual(uncaught, []);
  assert.deepEqual(side.invalid, []);
  assert.deepEqual(side.sent.filter((each) => each.startsWith('fetch_cancel')), ['fetch_cancel_body 2']);
  assert.deepEqual([...side.open.keys()], [1]);
});

test('a Stop that comes after a read found the end, while that answer is on its way, closes a body that is gone, which is no error', { timeout: 5_000 }, async () => {
  const url = 'https://example.com/just-ended';
  const side = rustSide({ slowEnds: [url] });
  const uncaught = await uncaughtDuring(async () => {
    const stop = new AbortController();
    const response = await side.fetch(url, { signal: stop.signal });
    const reader = response.body!.getReader();
    await reader.read();
    const end = reader.read();
    await tick();
    // The Rust side has closed the body; its answer that the body ended is not back yet.
    assert.deepEqual([...side.open.keys()], [1]);
    stop.abort();
    await assert.rejects(end, stopped);
    side.release();
    await tick();
  });
  assert.deepEqual(uncaught, []);
  assert.deepEqual(side.invalid, []);
  assert.deepEqual(side.cutShort, []);
  assert.deepEqual(side.closedAgain, [2]);
  assert.deepEqual([...side.open.keys()], [1]);
});

test('a signal aborted before the request goes out stops it before anything is sent', { timeout: 5_000 }, async () => {
  const side = rustSide();
  const stop = new AbortController();
  stop.abort();
  await assert.rejects(side.fetch('https://example.com/early', { signal: stop.signal }), stopped);
  assert.deepEqual(side.sent, []);
});

/** A body bigger than desktopFetch reads ahead, 64 KB. */
const BIG = 'x'.repeat(70 * 1024);

test('a big body is read ahead only so far, and a body the caller cancels is closed once', { timeout: 5_000 }, async () => {
  const side = rustSide({ bodyText: BIG });
  const response = await side.fetch('https://example.com/unread', { signal: new AbortController().signal });
  await tick();
  // One read came back with more than 64 KB, so the next waits for the caller.
  assert.deepEqual(side.sent, ['fetch', 'fetch_send 1', 'fetch_read_body 2']);
  await response.body!.cancel();
  await tick();
  assert.deepEqual(side.sent.slice(3), ['fetch_cancel_body 2']);
  // Read by the caller, the rest comes, and the read that finds the end closes the body.
  assert.equal(await (await side.fetch('https://example.com/read')).text(), BIG);
  assert.deepEqual(side.sent.slice(4), ['fetch', 'fetch_send 3', 'fetch_read_body 4', 'fetch_read_body 4']);
  assert.deepEqual([...side.open.keys()], [1, 3]);
  assert.deepEqual(side.invalid, []);
  assert.deepEqual(side.closedAgain, []);
});

test("a small answer nobody reads is read to its end at once, which closes it on the Rust side, as an upload's answer is", { timeout: 5_000 }, async () => {
  // As reserveUploadCommit looks at the answer to a PUT: whether it went well, and nothing more.
  const upload = async (side: ReturnType<typeof rustSide>) => (await side.fetch('https://example.com/upload', { method: 'PUT', body: new Uint8Array(8) })).ok;
  // The sixth audit: an empty answer's body stayed open on the Rust side, as only fetch and fetch_send went.
  const empty = rustSide({ bodyText: '' });
  assert.equal(await upload(empty), true);
  await tick();
  assert.deepEqual(empty.sent, ['fetch', 'fetch_send 1', 'fetch_read_body 2']);
  assert.deepEqual([...empty.open.keys()], [1]);
  // A few bytes, such as the JSON Google answers an upload with, are read to the end too.
  const small = rustSide();
  assert.equal(await upload(small), true);
  await tick();
  assert.deepEqual(small.sent, ['fetch', 'fetch_send 1', 'fetch_read_body 2', 'fetch_read_body 2']);
  assert.deepEqual([...small.open.keys()], [1]);
  assert.deepEqual([...empty.invalid, ...small.invalid], []);
});

test('a body of exactly 64 KB nobody reads is read on to its end too, whole or in pieces', { timeout: 5_000 }, async () => {
  // The seventh audit: the end comes in a read of its own after the last bytes, and the read-ahead was full before it.
  for (const chunkBytes of [undefined, 16 * 1024]) {
    const side = rustSide({ bodyText: 'x'.repeat(64 * 1024), chunkBytes });
    assert.equal((await side.fetch('https://example.com/exact')).ok, true);
    await tick();
    assert.deepEqual([...side.open.keys()], [1], `in pieces of ${chunkBytes ?? 'all the'} bytes`);
    assert.equal(side.sent.filter((sent) => sent.startsWith('fetch_read_body')).length, (chunkBytes ? 4 : 1) + 1);
    assert.deepEqual(side.invalid, []);
  }
});

test('an error page up to 4 MB nobody reads is read to its end at once and closed, whole or in pieces', { timeout: 5_000 }, async () => {
  // The eighth audit: Apple Ads' 65 KB rate limit page, dropped by a retry that went well, stayed open on the Rust side.
  for (const [status, bodyText, chunkBytes] of [
    [429, 'x'.repeat(65 * 1024 + 1), undefined],
    [429, 'x'.repeat(65 * 1024 + 1), 16 * 1024],
    [404, 'x'.repeat(4 * 1024 * 1024), 512 * 1024],
  ] as const) {
    const side = rustSide({ status, bodyText, chunkBytes });
    assert.equal((await side.fetch('https://example.com/limited')).status, status);
    for (let wait = 0; wait < 20 && side.open.size > 1; wait++) await tick();
    assert.deepEqual([...side.open.keys()], [1], `${status}, ${bodyText.length} bytes in pieces of ${chunkBytes ?? 'all the'} bytes`);
    assert.deepEqual(side.invalid, []);
  }
  // A body that went well keeps the 64 KB read-ahead: the same 65 KB waits for its reader.
  const fine = rustSide({ bodyText: 'x'.repeat(65 * 1024 + 1) });
  assert.equal((await fine.fetch('https://example.com/fine')).status, 200);
  await tick();
  assert.deepEqual([...fine.open.keys()], [1, 2]);
});

test('an error page dropped with dropBody is closed on the Rust side, however big', { timeout: 5_000 }, async () => {
  const side = rustSide({ status: 503, bodyText: 'x'.repeat(4 * 1024 * 1024 + 70 * 1024) });
  const response = await side.fetch('https://example.com/busy');
  assert.equal(response.status, 503);
  await tick();
  // Over 4 MB, so the read-ahead stopped and the body waits for a reader, as a refused search's did over 64 KB (seventh audit).
  assert.deepEqual([...side.open.keys()], [1, 2]);
  dropBody(response);
  await tick();
  assert.deepEqual([...side.open.keys()], [1]);
  assert.equal(side.sent.at(-1), 'fetch_cancel_body 2');
  assert.deepEqual(side.invalid, []);
});

test('the request goes out as the caller wrote it, and the answer keeps its address and every header', { timeout: 5_000 }, async () => {
  const side = rustSide();
  const response = await side.fetch('https://example.com/form', {
    method: 'POST',
    headers: { 'X-Apple-Store-Front': '143441-1,29' },
    body: new URLSearchParams({ q: 'ludo' }),
  });
  const [config] = side.configs;
  assert.equal(config.method, 'POST');
  assert.equal(new TextDecoder().decode(new Uint8Array(config.data!)), 'q=ludo');
  // The caller's header, and the type the form adds.
  assert.deepEqual(new Headers(config.headers).get('x-apple-store-front'), '143441-1,29');
  assert.match(new Headers(config.headers).get('content-type') ?? '', /^application\/x-www-form-urlencoded/);
  assert.equal(response.url, 'https://example.com/form');
  assert.equal(response.headers.get('set-cookie'), 'seen=1');
  const copy = response.clone();
  assert.equal(copy.url, 'https://example.com/form');
  assert.equal(await copy.text(), 'an answer');
  assert.equal(await response.text(), 'an answer');
});

test('a downloaded blob has the type the server gave, as from a browser fetch, so an SVG picture from Drive draws', { timeout: 5_000 }, async () => {
  const side = rustSide({ contentType: 'image/svg+xml', bodyText: '<svg xmlns="http://www.w3.org/2000/svg"/>' });
  const response = await side.fetch('https://example.com/picture.svg');
  const copy = response.clone();
  assert.equal((await response.blob()).type, 'image/svg+xml');
  assert.equal((await copy.blob()).type, 'image/svg+xml');
  // The headers property still shows set-cookie, which a Response leaves out.
  assert.equal(response.headers.get('set-cookie'), 'seen=1');
  assert.equal(copy.headers.get('set-cookie'), 'seen=1');
});

test('an answer with no body leaves nothing open on the Rust side', { timeout: 5_000 }, async () => {
  const side = rustSide({ status: 204 });
  const response = await side.fetch('https://example.com/empty');
  assert.equal(response.status, 204);
  assert.equal(response.body, null);
  await tick();
  assert.deepEqual(side.sent, ['fetch', 'fetch_send 1', 'fetch_cancel_body 2']);
  assert.deepEqual(side.invalid, []);
});
