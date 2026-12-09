// The desktop app's fetch: tauri-plugin-http's Rust side, asked through its
// own commands, with Stop followed until the answer's body has been read.
//
// The plugin's own fetch (2.5.9) has three faults this file goes around. It
// puts listeners on the caller's AbortSignal and never takes them off, so a
// Stop on a signal shared by many requests, as a look a to z shares one,
// closed the body of every request that had finished. Each of those bodies
// was closed already, and the second close failed with "The resource id N is
// invalid" in a promise nothing catches. Its body stream asks the Rust side
// for the next chunk on its own, so reads go on after Stop. And its Response
// has no headers of its own, so blob() gave every download no type.
//
// Here every read is this file's: up to 64 KB are read as soon as the answer
// comes, as a browser's fetch reads ahead, and the rest when the caller
// reads. So a small body, an empty one too, is read to its end and closed on
// the Rust side at once, whether the caller reads it or not (sixth audit: an
// upload's answer, dropped when it went well, stayed open there). An error
// answer (status 400 and up) is read ahead up to 4 MB, so an error page
// closes itself however the caller drops it (eighth audit: Apple Ads' 65 KB
// rate limit page stayed open after a retry that went well). A bigger body
// stays open there until the caller reads it or cancels it, so a caller
// that drops an answer cancels its body (dropBody in
// src/lib/account/transport.ts), or hands in its Stop signal, which closes
// the body on Stop. Stop before
// the answer cancels the request. Stop while the body comes fails the
// caller's read at once and closes the body on the Rust side, which ends a
// read that's still waiting for the server, and its connection. That last
// part needs the plugin as patched in src-tauri/vendor/tauri-plugin-http: in
// 2.5.9 a waiting read kept the response, so a server that stalled kept the
// connection open after Stop (fifth audit). A read that finds the end closes
// the body itself, and the patched plugin takes a close after that as no
// error; any error from these closes is caught here anyway. After the end,
// Stop does nothing. The commands and their arguments are the plugin's own
// (guest-js/index.ts in tauri-plugin-http 2.5.9): check them when the plugin
// is updated.

type Invoke = <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;

/** The plugin's options beyond fetch's own, passed through as its fetch does. */
type DesktopInit = RequestInit & { maxRedirections?: number; connectTimeout?: number; proxy?: unknown; danger?: unknown };

interface Answer {
  status: number;
  statusText: string;
  url: string;
  headers: Array<[string, string]>;
  rid: number;
}

/** Statuses whose answer has no body, as the plugin's fetch has them. */
const NO_BODY = [101, 103, 204, 205, 304];

/**
 * How much of a body is read before the caller asks, as a browser's fetch
 * reads ahead. An answer this small, such as an upload's or Slack's "ok",
 * is read to its end at once, which closes it on the Rust side, so it leaves
 * nothing open there when the caller drops it unread (sixth audit).
 */
const READ_AHEAD_BYTES = 64 * 1024;

/**
 * How much of an error answer is read before the caller asks. Callers drop
 * error pages more than any other answer, on a retry or a status they turn
 * into a message, and an error page read to its end is closed on the Rust
 * side with nothing more to do.
 */
const ERROR_READ_AHEAD_BYTES = 4 * 1024 * 1024;

/** What a stopped request fails with: the signal's reason, as a browser's fetch does. */
function stopError(signal: AbortSignal): unknown {
  return signal.reason ?? new DOMException('The request was stopped', 'AbortError');
}

const quiet = () => undefined;

/**
 * The answer's body. `done` is the caller's side (read to the end, failed,
 * stopped or cancelled), `letGo` the Rust side's: once the body is closed
 * there, by the read that found its end or by the close sent here, nothing
 * is sent for it again.
 */
function bodyOf(invoke: Invoke, rid: number, signal: AbortSignal | undefined, readAhead: number): ReadableStream<Uint8Array> {
  let gone = false;
  let done = false;
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const letGo = () => {
    if (gone) return;
    gone = true;
    void invoke('plugin:http|fetch_cancel_body', { rid }).catch(quiet);
  };
  const finish = () => {
    done = true;
    signal?.removeEventListener('abort', onAbort);
  };
  // The close goes at once, even with a read out: the patched plugin ends that
  // read, and the connection with it, rather than wait for the server.
  const stop = (error?: unknown) => {
    if (done) return;
    finish();
    if (error !== undefined) controller.error(error);
    letGo();
  };
  const onAbort = () => stop(stopError(signal!));
  signal?.addEventListener('abort', onAbort, { once: true });
  // Up to `readAhead` bytes are read before the caller asks. A read that finds
  // the end closes the body on the Rust side, so a small answer nobody reads
  // leaves nothing open there; a bigger one waits for the caller to read it
  // or cancel it. Nothing closes a body when its Response is collected: in
  // WebKit a FinalizationRegistry reports the body's stream gone while the
  // Response's own text() is still reading it (measured in the desktop app,
  // sixth audit), so a close then would cut that read short.
  return new ReadableStream<Uint8Array>(
    {
      start(each) {
        controller = each;
      },
      async pull(each) {
        let chunk: ArrayBuffer | number[];
        try {
          chunk = await invoke<ArrayBuffer | number[]>('plugin:http|fetch_read_body', { rid });
        } catch (error) {
          // A read that failed halfway may leave the body open on the Rust side.
          letGo();
          if (!done) {
            finish();
            each.error(error);
          }
          return;
        }
        const bytes = new Uint8Array(chunk);
        // The last byte says what came: 1 for the end, which closed the body, 0 for data.
        if (bytes[bytes.length - 1] === 1) {
          gone = true;
          if (!done) {
            finish();
            each.close();
          }
          return;
        }
        if (done) return letGo();
        each.enqueue(bytes.slice(0, -1));
      },
      cancel() {
        stop();
      },
    },
    // One byte over, because the end comes in a read of its own after the
    // last bytes: at exactly 64 KB the queue was full before that read, so a
    // body of that size stayed open (seventh audit).
    { highWaterMark: readAhead + 1, size: (chunk) => chunk.byteLength }
  );
}

export function desktopFetch(invoke: Invoke): typeof fetch {
  const run = async (input: RequestInfo | URL, init: DesktopInit = {}): Promise<Response> => {
    const { maxRedirections, connectTimeout, proxy, danger, signal: given, ...rest } = init;
    const signal = given ?? undefined;
    if (signal?.aborted) throw stopError(signal);
    // The caller's headers as given, since a Request drops the ones a browser
    // keeps for itself, then what the Request adds, such as a form's type.
    const headers = new Headers(rest.headers);
    const request = new Request(input, rest);
    const sent = await request.arrayBuffer();
    for (const [name, value] of request.headers) if (!headers.has(name)) headers.set(name, value);
    if (signal?.aborted) throw stopError(signal);
    const rid = await invoke<number>('plugin:http|fetch', {
      clientConfig: {
        method: request.method,
        url: request.url,
        headers: Array.from(headers.entries()),
        data: sent.byteLength > 0 ? Array.from(new Uint8Array(sent)) : null,
        maxRedirections,
        connectTimeout,
        proxy,
        danger,
      },
    });
    const cancel = () => void invoke('plugin:http|fetch_cancel', { rid }).catch(quiet);
    if (signal?.aborted) {
      cancel();
      throw stopError(signal);
    }
    signal?.addEventListener('abort', cancel, { once: true });
    let answer: Answer;
    try {
      answer = await invoke<Answer>('plugin:http|fetch_send', { rid });
    } catch (error) {
      throw signal?.aborted ? stopError(signal) : error;
    } finally {
      signal?.removeEventListener('abort', cancel);
    }
    const empty = NO_BODY.includes(answer.status);
    if (empty || signal?.aborted) {
      // The Rust side keeps a body for these too, which nothing would read.
      void invoke('plugin:http|fetch_cancel_body', { rid: answer.rid }).catch(quiet);
      if (signal?.aborted) throw stopError(signal);
    }
    const readAhead = answer.status >= 400 ? ERROR_READ_AHEAD_BYTES : READ_AHEAD_BYTES;
    // The headers go to the Response itself as well: blob() takes its type
    // from these, not from the headers property set below. The plugin's fetch
    // gives its Response none, so every download's blob had no type, and an
    // SVG with no type draws nothing (a project opened from Google Drive lost
    // its SVG pictures). The Response leaves out set-cookie by itself.
    const response = new Response(empty ? null : bodyOf(invoke, answer.rid, signal, readAhead), {
      status: answer.status,
      statusText: answer.statusText,
      headers: answer.headers,
    });
    // A Response made here has no url and drops set-cookie from its headers,
    // so both are set as the plugin's fetch sets them, on its copies too.
    const shape = (each: Response) => {
      Object.defineProperty(each, 'url', { value: answer.url, writable: false });
      Object.defineProperty(each, 'headers', { value: new Headers(answer.headers), writable: false });
      return each;
    };
    const copy = response.clone.bind(response);
    Object.defineProperty(response, 'clone', { value: () => shape(copy()) });
    return shape(response);
  };
  return run as typeof fetch;
}
