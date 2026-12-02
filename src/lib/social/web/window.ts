// The editor's side of Social's windows on the networks' sites
// (social_web.rs): open a profile's window, read its page (reader.ts, which
// changes nothing), act in it through the browser's own input, stage the files
// of a post for the site's file box, and hear when a window closes.
//
// A profile is one account's own browser storage, named by 32 hex digits and
// kept on this computer only, in the account's secrets. Desktop only, and
// safe to import on the web, where nothing reaches Tauri.

import { isTauri } from '@/lib/desktop';
import { SocialSendError } from '../connectors/types';
import type { ReadQuery, SignedIn, WebAction } from './protocol';

/** Must match EVENT in src-tauri/src/social_web.rs. */
export const SOCIAL_WEB_EVENT = 'abs-social-web';

/** The networks whose accounts can be signed in to in a window of the app: every one but Bluesky, whose app password is a sign-in already. */
export type WebNetwork = 'x' | 'linkedin' | 'facebook' | 'instagram' | 'threads' | 'tiktok' | 'youtube' | 'pinterest';

export const WEB_NETWORKS: readonly WebNetwork[] = ['x', 'linkedin', 'facebook', 'instagram', 'threads', 'tiktok', 'youtube', 'pinterest'];

export function isWebNetwork(network: string): network is WebNetwork {
  return (WEB_NETWORKS as readonly string[]).includes(network);
}

type RustEvent =
  | { type: 'closed'; profile: string }
  | { type: 'page'; profile: string; phase: 'started' | 'finished'; url: string }
  | { type: 'blocked'; profile: string; url: string };

const PROFILE = /^[0-9a-f]{32}$/;

export function isProfile(value: unknown): value is string {
  return typeof value === 'string' && PROFILE.test(value);
}

export function newProfile(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * Whether this app can post through a network's website. The window acts
 * through the WebView2 DevTools Protocol, which only Windows has; elsewhere
 * accounts connect through the networks' APIs, as before.
 */
export function siteSignInWorksHere(): boolean {
  return isTauri() && typeof navigator !== 'undefined' && /Windows/i.test(navigator.userAgent);
}

async function invoke<T>(command: string, args?: Record<string, unknown> | Uint8Array, options?: { headers: Record<string, string> }): Promise<T> {
  if (!isTauri()) throw new SocialSendError('Signing in on the website works in the desktop app');
  const { invoke: tauriInvoke } = await import('@tauri-apps/api/core');
  try {
    return await tauriInvoke<T>(command, args, options);
  } catch (error) {
    throw error instanceof Error ? error : new Error(String(error));
  }
}

const closedListeners = new Set<(profile: string) => void>();
let listening: Promise<void> | null = null;

function listen(): Promise<void> {
  if (listening || !isTauri()) return listening ?? Promise.resolve();
  listening = (async () => {
    const { listen: tauriListen } = await import('@tauri-apps/api/event');
    await tauriListen<RustEvent>(SOCIAL_WEB_EVENT, ({ payload }) => {
      if (payload.type === 'closed') closedListeners.forEach((listener) => listener(payload.profile));
      else if (payload.type === 'blocked') console.info(`Social: a sign-in window did not open ${payload.url}`);
    });
  })();
  listening.catch(() => {
    listening = null;
  });
  return listening;
}

/** Called when a profile's window closes, by the person or the app. */
export function onClosed(listener: (profile: string) => void): () => void {
  closedListeners.add(listener);
  return () => closedListeners.delete(listener);
}

export interface OpenOptions {
  /** In front of the person, to sign in or to look. Otherwise a new window starts hidden. */
  show: boolean;
  title: string;
}

export async function openWindow(profile: string, network: WebNetwork, url: string, options: OpenOptions): Promise<void> {
  await listen();
  await invoke('abs_social_web_open', { profile, network, url, show: options.show, title: options.title });
}

export async function showWindow(profile: string, show: boolean): Promise<void> {
  await invoke('abs_social_web_show', { profile, show });
}

export async function closeWindow(profile: string): Promise<void> {
  await invoke('abs_social_web_close', { profile });
}

export async function windowInfo(profile: string): Promise<{ open: boolean; visible: boolean; url: string | null }> {
  return invoke('abs_social_web_info', { profile });
}

/** Deletes a profile: its window closes and the site's sign-in in it goes. */
export async function forgetProfile(profile: string): Promise<void> {
  await invoke('abs_social_web_forget', { profile });
}

/** The profiles with storage on this computer (Windows and Linux keep a folder for each). */
export async function storedProfiles(): Promise<string[]> {
  return invoke('abs_social_web_profiles');
}

/** Whether the window's profile is signed in, from its cookies: nothing runs in the page. */
export async function signedIn(profile: string, network: WebNetwork): Promise<SignedIn> {
  return invoke('abs_social_web_signed_in', { profile, network });
}

/** What the reader says about the page. Null while the page is between documents. */
export async function read<T>(profile: string, query: ReadQuery): Promise<T | null> {
  const text = await invoke<string>('abs_social_web_read', { profile, query: JSON.stringify(query) });
  if (!text) return null;
  try {
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

/** Things done in the page through the browser's own input, one after another. */
export async function act(profile: string, actions: WebAction[]): Promise<void> {
  await invoke('abs_social_web_act', { profile, actions: JSON.stringify(actions) });
}

/** Keeps a file where the site's file box can take it from. Answers with its path. */
export async function stageFile(profile: string, blob: Blob, name: string): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  return invoke<string>('abs_social_web_stage', bytes, { headers: { 'x-osg-profile': profile, 'x-osg-name': name } });
}

export async function unstage(profile: string): Promise<void> {
  await invoke('abs_social_web_unstage', { profile });
}

export interface WaitOptions {
  /** Milliseconds before giving up. */
  timeout: number;
  every?: number;
  signal?: AbortSignal;
  /** What the error says when the time runs out. */
  late: string;
  /** Errors thrown when the time runs out are this kind. */
  retry?: boolean;
  unsure?: boolean;
}

export const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new SocialSendError('Stopped'));
      return;
    }
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        reject(new SocialSendError('Stopped'));
      },
      { once: true }
    );
  });

/** The window closed under a wait: thrown so the caller can say what that means for it. */
export class WindowClosedError extends SocialSendError {
  constructor() {
    super('The window was closed');
    this.name = 'WindowClosedError';
  }
}

/**
 * Asks `probe` until it answers something, the time runs out, the work is
 * stopped or the window closes. A probe that throws because the page was
 * between documents is asked again.
 */
export async function waitFor<T>(profile: string, probe: () => Promise<T | null | undefined | false>, options: WaitOptions): Promise<T> {
  let closed = false;
  const stop = onClosed((which) => {
    if (which === profile) closed = true;
  });
  const end = Date.now() + options.timeout;
  try {
    for (;;) {
      if (options.signal?.aborted) throw new SocialSendError('Stopped');
      if (closed) throw new WindowClosedError();
      let found: T | null | undefined | false = null;
      try {
        found = await probe();
      } catch (error) {
        if (error instanceof SocialSendError) throw error;
        if (/window is closed/i.test(error instanceof Error ? error.message : '')) throw new WindowClosedError();
        // The page was between documents, or busy: ask again.
      }
      if (found) return found;
      if (Date.now() >= end) throw new SocialSendError(options.late, { retry: options.retry, unsure: options.unsure });
      await sleep(options.every ?? 500, options.signal);
    }
  } finally {
    stop();
  }
}

/**
 * Work in one profile's window, one piece of work at a time across the
 * app's windows: a post and a Check again never type into the same page.
 */
export async function withProfile<T>(profile: string, work: () => Promise<T>): Promise<T> {
  const locks = typeof navigator !== 'undefined' ? (navigator as Navigator & { locks?: LockManager }).locks : undefined;
  if (!locks) return work();
  return locks.request(`osg-social-web-${profile}`, () => work()) as Promise<T>;
}
