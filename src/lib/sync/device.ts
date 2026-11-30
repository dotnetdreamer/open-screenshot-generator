// This computer, as every synced part of the app names it.
//
// The id is the picture library's (src/lib/cutout/backup.ts keeps it under
// the same key), so a computer has one name in the person's storage whatever
// it backs up. The name is what the person reads: "Mac, desktop app".

import { isTauri } from '@/lib/desktop';

const DEVICE_KEY = 'osg.library.computer';
let windowDevice: string | undefined;

/** This computer's id, made the first time and kept with the browser's storage. */
export function syncDevice(): string {
  const made = () => `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  try {
    const storage = globalThis.localStorage;
    if (storage) {
      const known = storage.getItem(DEVICE_KEY);
      if (known && /^[a-z0-9]{4,40}$/.test(known)) return known;
      const device = made();
      storage.setItem(DEVICE_KEY, device);
      return device;
    }
  } catch {
    // Storage refused (a private window): a name for as long as the window is open.
  }
  return (windowDevice ??= made());
}

let computerName: string | null | undefined;

/**
 * Asks the desktop app, once, for the computer's own name (computer_name.rs),
 * so two Macs aren't both "Mac, desktop app". A browser has none to give.
 */
export async function loadComputerName(): Promise<void> {
  if (computerName !== undefined) return;
  computerName = null;
  if (!isTauri()) return;
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    const name = await invoke<string | null>('abs_computer_name');
    computerName = typeof name === 'string' && name.trim() ? name.trim() : null;
  } catch (error) {
    console.error('The computer name could not be read', error);
  }
}

/** What the person calls this computer: its own name in the desktop app, else its system and the app or browser. */
export function syncDeviceName(): string {
  if (typeof navigator === 'undefined') return 'This computer';
  const agent = navigator.userAgent;
  const system = /Mac OS X|Macintosh/.test(agent) ? 'Mac' : /Windows/.test(agent) ? 'Windows' : /CrOS/.test(agent) ? 'Chromebook' : /Linux/.test(agent) ? 'Linux' : /iPhone|iPad/.test(agent) ? 'iPhone or iPad' : 'Computer';
  if (isTauri()) return computerName ?? `${system}, desktop app`;
  const browser = /Edg\//.test(agent) ? 'Edge' : /Chrome\//.test(agent) ? 'Chrome' : /Firefox\//.test(agent) ? 'Firefox' : /Safari\//.test(agent) ? 'Safari' : 'a browser';
  return `${system}, ${browser}`;
}
