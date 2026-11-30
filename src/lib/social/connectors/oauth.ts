// Signing in to a network through the browser, desktop app only.
//
// The person makes an app of their own on the network's developer site and
// registers one address there for coming back: SOCIAL_REDIRECT_URI. The
// desktop app listens on that address on this computer (oauth.rs), opens the
// network's sign-in page in the real browser, and catches the code the
// network sends back. PKCE stands in for a secret where the network takes it.

import { isTauri, openExternal } from '@/lib/desktop';
import { SocialSendError } from './types';

/** The port the Social view's sign-ins come back to. One fixed number, because the networks match the address exactly. */
export const SOCIAL_REDIRECT_PORT = 47823;
export const SOCIAL_REDIRECT_URI = `http://127.0.0.1:${SOCIAL_REDIRECT_PORT}/callback`;

function randomBytes(count: number): Uint8Array {
  const bytes = new Uint8Array(count);
  crypto.getRandomValues(bytes);
  return bytes;
}

function base64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function hex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export function randomState(): string {
  return base64Url(randomBytes(24));
}

/**
 * A PKCE verifier and its challenge. TikTok's desktop sign-in wants the
 * challenge as hex; everyone else as base64url.
 */
export async function pkcePair(encoding: 'base64url' | 'hex' = 'base64url'): Promise<{ verifier: string; challenge: string }> {
  const verifier = base64Url(randomBytes(48));
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
  return { verifier, challenge: encoding === 'hex' ? hex(digest) : base64Url(digest) };
}

type Invoke = <T>(command: string, args?: Record<string, unknown>) => Promise<T>;

async function tauriInvoke(): Promise<Invoke> {
  const core = await import('@tauri-apps/api/core');
  return core.invoke as Invoke;
}

/**
 * The sign-in the port belongs to now. The port is one number for every
 * Social sign-in, so an older one ending late must not close a newer one's
 * listener.
 */
let portOwner: object | null = null;

/**
 * Opens the network's sign-in page and waits for the code. `authorizeUrl`
 * gets the address to come back to. Throws a SocialSendError a person can act
 * on: cancelled, timed out, or the port taken by another program. However it
 * ends, the port is free again afterwards.
 */
export async function signInInBrowser(
  authorizeUrl: (redirectUri: string) => string,
  options: {
    expectedState: string;
    signal?: AbortSignal;
    timeoutSecs?: number;
    /** The path after the port. Google's installed-app sign-in takes the bare address, as the app's Drive sign-in uses it. */
    path?: string;
  }
): Promise<{ code: string; redirectUri: string }> {
  if (!isTauri()) throw new SocialSendError('Signing in through the browser works in the desktop app');
  const invoke = await tauriInvoke();
  const mine = {};
  portOwner = mine;
  let started: { port: number; redirect_uri: string };
  try {
    // Only Social signs in on this port, so a sign-in still waiting there (its dialog closed) makes way for this one.
    await invoke('abs_oauth_cancel', { port: SOCIAL_REDIRECT_PORT }).catch(() => {});
    started = await invoke<{ port: number; redirect_uri: string }>('abs_oauth_start', { port: SOCIAL_REDIRECT_PORT });
  } catch (error) {
    if (portOwner === mine) portOwner = null;
    const text = typeof error === 'string' ? error : error instanceof Error ? error.message : '';
    console.error('Social: the sign-in listener did not start', error);
    throw new SocialSendError(/in use/i.test(text) ? `Another program is using port ${SOCIAL_REDIRECT_PORT}. Close it and try again` : "Sign-in couldn't start. Try again");
  }
  const cancel = () => {
    if (portOwner !== mine) return;
    portOwner = null;
    void invoke('abs_oauth_cancel', { port: started.port }).catch(() => {});
  };
  const onAbort = () => cancel();
  options.signal?.addEventListener('abort', onAbort, { once: true });
  try {
    const redirectUri = `${started.redirect_uri}${options.path ?? '/callback'}`;
    await openExternal(authorizeUrl(redirectUri));
    const result = await invoke<{ code?: string; state?: string; error?: string }>('abs_oauth_await', { port: started.port, timeoutSecs: options.timeoutSecs ?? 300 });
    if (result.error) {
      if (/denied|cancel/i.test(result.error)) throw new SocialSendError('Sign-in was cancelled');
      console.error('Social: the network refused the sign-in', result.error);
      throw new SocialSendError(`The network said no: ${result.error.replace(/_/g, ' ')}`);
    }
    if (!result.code) throw new SocialSendError('Sign-in was cancelled');
    if (result.state !== options.expectedState) throw new SocialSendError("The sign-in answer didn't match. Try again");
    return { code: result.code, redirectUri };
  } catch (error) {
    if (error instanceof SocialSendError) throw error;
    const text = typeof error === 'string' ? error : error instanceof Error ? error.message : '';
    if (/timed out/i.test(text)) throw new SocialSendError('Sign-in took too long. Try again');
    if (/cancel/i.test(text)) throw new SocialSendError('Sign-in was cancelled');
    console.error('Social: sign-in failed', error);
    throw new SocialSendError("Sign-in didn't finish. Try again");
  } finally {
    options.signal?.removeEventListener('abort', onAbort);
    // A failure before the wait (the browser didn't open) would keep the port for good otherwise. After a finished wait it does nothing.
    cancel();
  }
}

/** A form body for token endpoints. */
export function formBody(values: Record<string, string | undefined>): URLSearchParams {
  const body = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) if (value !== undefined) body.set(key, value);
  return body;
}
