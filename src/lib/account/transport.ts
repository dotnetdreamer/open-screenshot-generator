// Shared plumbing for the cloud providers: an HTTP call that works in both
// builds, and the desktop OAuth loopback.
//
// Why desktop differs from web at all, given the shell is a browser engine:
// the packaged app is served from a custom protocol (tauri://localhost /
// http://tauri.localhost), which Google will not accept as an authorized
// JavaScript origin, and there is no public URL to redirect back to. The
// installed-app loopback flow is the supported answer, and it hands back a
// refresh token so desktop stays signed in across restarts (the browser token
// flow cannot). GitHub additionally serves no CORS headers on its OAuth
// endpoints, so those calls have to leave the webview entirely.

import { isTauri, openExternal } from '@/lib/desktop';
import { desktopFetch } from '@/lib/desktopFetch';
import { AccountCancelledError } from './types';

export function throwIfSignInCancelled(signal?: AbortSignal | null): void {
  if (signal?.aborted) throw new AccountCancelledError();
}

/** Stop waiting for a sign-in operation and discard its late result. */
export function abortableSignIn<T>(promise: Promise<T>, signal?: AbortSignal | null): Promise<T> {
  if (!signal) return promise;
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      signal.removeEventListener('abort', onAbort);
      reject(new AccountCancelledError());
    };
    signal.addEventListener('abort', onAbort, { once: true });
    if (signal.aborted) onAbort();
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        if (signal.aborted) reject(new AccountCancelledError());
        else resolve(value);
      },
      (error) => {
        signal.removeEventListener('abort', onAbort);
        reject(signal.aborted ? new AccountCancelledError() : error);
      }
    );
  });
}

/**
 * fetch that ignores CORS on desktop: the Tauri HTTP plugin's Rust side, as
 * desktopFetch asks it (that file says why not through the plugin's own
 * fetch). Dynamic import keeps Tauri's API out of the web bundle, mirroring
 * src/lib/desktop.ts and src/lib/ai/freeProviders.ts.
 */
export async function bridgeFetch(): Promise<typeof fetch> {
  if (isTauri()) {
    const { invoke } = await import('@tauri-apps/api/core');
    return desktopFetch(invoke);
  }
  return window.fetch.bind(window);
}

/**
 * Lets go of an answer nobody will read, such as an error page. In the
 * desktop app a body over 64 KB stays open on the Rust side until it is read
 * or cancelled (desktopFetch.ts); the seventh audit found both rank searches
 * leaving a 65 KB error page open. In a browser this stops the download.
 */
export function dropBody(response: Response): void {
  if (response.body && !response.bodyUsed) void response.body.cancel().catch(() => undefined);
}

/** A request that got no answer, or lost it halfway: no connection, or one that dropped. */
export class ConnectionError extends Error {
  constructor() {
    super("The app couldn't connect. Check your internet connection, then try again.");
    this.name = 'ConnectionError';
  }
}

/**
 * Turns a failed request into a ConnectionError. The desktop's HTTP plugin
 * fails with a plain string, which a toast shows as nothing at all, and a
 * browser's fetch with a TypeError whose words ("Failed to fetch", "Load
 * failed") differ by browser; both mean no answer came, for the request or
 * for reading the answer. Any other Error (a cancelled sign-in) goes through
 * as it is. Use as `.catch(throwConnectionFailure(url))` on both steps.
 */
export function throwConnectionFailure(url: string): (error: unknown) => never {
  return (error) => {
    if (error instanceof Error && !(error instanceof TypeError)) throw error;
    console.error('A request failed', url, error);
    throw new ConnectionError();
  };
}

/**
 * JSON request with the error body surfaced, since these APIs explain failures
 * well.
 *
 * `no-store` by default, and it is not a micro optimisation in reverse: GitHub
 * serves its REST API with `Cache-Control: private, max-age=60`, so without
 * this the browser answers a GET from its own cache for a minute and the app
 * reads a version of the world that is up to a minute out of date. Three things
 * go wrong with that, in rising order of seriousness:
 *
 *   - the account dialog does not list a project that was just saved, which is
 *     the visible symptom, and "it appears once I open devtools with Disable
 *     cache ticked" is the fingerprint
 *   - a sync reads a stale HEAD sha, which is the same sha it stored, so it
 *     concludes nothing has changed remotely and pushes over a copy that did
 *   - worst: the gist save decides "update or create" from a listing. A second
 *     save inside that minute cannot see the gist the first one created, so it
 *     creates a SECOND gist for the same project
 *
 * Drive is less exposed (its API sends no-store style headers already) but the
 * same rule is right for it, and one place to say so beats two. The cost is a
 * real request every time instead of a possible 304; at the handful of calls
 * this app makes, against a 5000 an hour budget, that is not a cost.
 *
 * The desktop build goes through tauri-plugin-http, which has no browser cache
 * at all, so there it is simply inert.
 */
export async function requestJson<T>(
  url: string,
  init: RequestInit & { fetchImpl?: typeof fetch } = {}
): Promise<T> {
  const { fetchImpl, ...rest } = init;
  throwIfSignInCancelled(rest.signal);
  const doFetch = fetchImpl ?? (await abortableSignIn(bridgeFetch(), rest.signal));
  throwIfSignInCancelled(rest.signal);
  // The desktop HTTP plugin keeps abort listeners after reading the response.
  // A completed request must stop receiving cancellation from later sign-in steps.
  const requestController = rest.signal ? new AbortController() : undefined;
  const onAbort = () => requestController?.abort();
  rest.signal?.addEventListener('abort', onAbort, { once: true });
  try {
    throwIfSignInCancelled(rest.signal);
    const response = await abortableSignIn(doFetch(url, {
      cache: 'no-store', ...rest, signal: requestController?.signal ?? rest.signal,
    }), rest.signal).catch(throwConnectionFailure(url));
    const text = await abortableSignIn(response.text(), rest.signal).catch(throwConnectionFailure(url));
    if (!response.ok) {
      throw new Error(describeHttpError(response.status, text));
    }
    return (text ? JSON.parse(text) : {}) as T;
  } finally {
    rest.signal?.removeEventListener('abort', onAbort);
  }
}

function describeHttpError(status: number, body: string): string {
  try {
    const parsed = JSON.parse(body);
    const message =
      parsed?.error?.message ?? parsed?.error_description ?? parsed?.message ?? parsed?.error;
    if (typeof message === 'string' && message) return `${message} (HTTP ${status})`;
  } catch {
    // Not JSON; fall through to the raw body.
  }
  const trimmed = body.trim().slice(0, 200);
  return trimmed ? `${trimmed} (HTTP ${status})` : `Request failed (HTTP ${status})`;
}

// --- PKCE -------------------------------------------------------------------

export interface PkcePair {
  verifier: string;
  challenge: string;
}

export async function createPkcePair(): Promise<PkcePair> {
  const verifier = base64Url(crypto.getRandomValues(new Uint8Array(32)));
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return { verifier, challenge: base64Url(new Uint8Array(digest)) };
}

export function randomState(): string {
  return base64Url(crypto.getRandomValues(new Uint8Array(16)));
}

function base64Url(bytes: Uint8Array): string {
  let binary = '';
  bytes.forEach((b) => {
    binary += String.fromCharCode(b);
  });
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// --- desktop loopback -------------------------------------------------------

export interface LoopbackResult {
  code: string;
  state?: string;
  redirectUri: string;
}

/**
 * The loopback commands in src-tauri/src/oauth.rs fail with a plain string,
 * which a toast cannot show. This puts their meaning in words the person can
 * act on; Rust's own text goes to the console.
 */
function signInFailure(error: unknown, timeoutSecs: number): Error {
  if (error instanceof Error) return error;
  const text = String(error ?? '');
  console.error('The sign-in stopped', text);
  if (/cancelled/i.test(text)) return new AccountCancelledError();
  if (/timed out/i.test(text)) {
    const minutes = Math.max(1, Math.round(timeoutSecs / 60));
    return new Error(`Signing in took longer than ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}, so it stopped. Try again, and finish in your browser.`);
  }
  return new Error("The sign-in didn't finish. Try again.");
}

/**
 * Open `buildUrl(redirectUri)` in the system browser and wait for the provider
 * to redirect back to a one-shot local listener.
 *
 * The listener is Rust-side (src-tauri/src/oauth.rs) because a webview cannot
 * bind a socket. Using the real browser also means the user's existing Google
 * session is already there, so consent is usually one click.
 */
export async function runLoopbackFlow(
  buildUrl: (redirectUri: string) => string,
  options: { expectedState?: string; timeoutSecs?: number; signal?: AbortSignal } = {}
): Promise<LoopbackResult> {
  throwIfSignInCancelled(options.signal);
  const { invoke } = await import('@tauri-apps/api/core');
  throwIfSignInCancelled(options.signal);
  const timeoutSecs = options.timeoutSecs ?? 300;

  // Rust binds first and reports the port, so the redirect URI is known before
  // the browser opens and there is no race with the provider's redirect.
  const start = invoke<{ port: number; redirect_uri: string }>('abs_oauth_start');
  let cancellation: Promise<unknown> | undefined;
  const cancel = (port: number) =>
    cancellation ??= invoke('abs_oauth_cancel', { port }).catch(() => {});
  // Cancellation may arrive before Rust reports which port it opened.
  void start.then((result) => {
    if (options.signal?.aborted) void cancel(result.port);
  }, () => {});
  const { port, redirect_uri: redirectUri } = await abortableSignIn(start, options.signal).catch((error: unknown) => {
    throw signInFailure(error, timeoutSecs);
  });
  const onAbort = () => { void cancel(port); };
  options.signal?.addEventListener('abort', onAbort, { once: true });

  try {
    throwIfSignInCancelled(options.signal);
    await abortableSignIn(openExternal(buildUrl(redirectUri)), options.signal);
    throwIfSignInCancelled(options.signal);
    const result = await abortableSignIn(
      invoke<{ code?: string; state?: string; error?: string }>(
        'abs_oauth_await',
        { port, timeoutSecs }
      ),
      options.signal
    );

    if (result.error) {
      if (/access_denied/i.test(result.error)) throw new AccountCancelledError();
      throw new Error(result.error);
    }
    if (!result.code) throw new AccountCancelledError('No authorization code came back.');
    if (options.expectedState && result.state !== options.expectedState) {
      throw new Error('The sign-in response did not match this request. Please try again.');
    }
    return { code: result.code, state: result.state, redirectUri };
  } catch (error) {
    throw signInFailure(error, timeoutSecs);
  } finally {
    options.signal?.removeEventListener('abort', onAbort);
    await cancel(port);
  }
}

export function formEncode(params: Record<string, string>): string {
  return new URLSearchParams(params).toString();
}
