// Social sync's state, in localStorage: whether it is on, where it last got
// to, and whether this computer has synced (which is when it starts keeping
// to the one computer that sends a workspace's posts). Small and free of the
// storage code, so the sender and the port read it without loading any.

const ON_KEY = 'open-screenshot-generator.social.sync';
const STATUS_KEY = 'open-screenshot-generator.social.sync.status';
const SYNCED_KEY = 'open-screenshot-generator.social.sync.synced';
const USED_KEY = 'open-screenshot-generator.social.used';
/** Fired in this window when the status changes; other windows hear the storage event. */
export const SYNC_STATUS_EVENT = 'osg-social-sync';
/** Fired when something in Social changed on this computer (not by a sync), so a sync follows soon. */
export const LOCAL_CHANGE_EVENT = 'osg-social-local-change';

/** `choose`: signed in to another account than the one Social here was kept with; nothing moves until the person picks. */
export type SyncState = 'idle' | 'syncing' | 'done' | 'failed' | 'sign-in' | 'off' | 'choose';

export interface SyncStatus {
  state: SyncState;
  /** When it last finished, well or not. */
  at?: number;
  /** Where it syncs to: Google Drive, GitHub, the app's cloud. */
  place?: string;
  /** In plain words, for the UI. */
  message?: string;
  /** Files that stay on this computer (too big for the place, say). */
  kept?: number;
  /** With `choose`: the account signed in now, and the one Social here was kept with. */
  owner?: string;
  who?: string;
  before?: string;
}

const HOLDER_KEY = 'open-screenshot-generator.social.sync.holder';

/** The account Social on this computer is kept with, once it synced: `{ owner, who }`. */
export interface SyncHolder {
  owner: string;
  who: string;
}

/**
 * The account this computer's Social was last kept in sync with. Turning sync
 * off doesn't forget it: the calendar here is still that account's, and
 * signing in with another one mustn't copy it there unasked.
 */
export function syncHolder(): SyncHolder | null {
  try {
    const holder = JSON.parse(read(HOLDER_KEY) ?? '') as Partial<SyncHolder>;
    return typeof holder.owner === 'string' ? { owner: holder.owner, who: typeof holder.who === 'string' ? holder.who : 'another account' } : null;
  } catch {
    return null;
  }
}

export function setSyncHolder(holder: SyncHolder | null): void {
  write(HOLDER_KEY, holder ? JSON.stringify(holder) : null);
}

function read(key: string): string | null {
  try {
    return globalThis.localStorage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function write(key: string, value: string | null): void {
  try {
    if (value === null) globalThis.localStorage?.removeItem(key);
    else globalThis.localStorage?.setItem(key, value);
  } catch {
    // Storage refused: the state lasts as long as the window.
  }
}

/** On unless the person turned it off. It only does anything while they are signed in somewhere. */
export function socialSyncOn(): boolean {
  return read(ON_KEY) !== 'off';
}

export function setSocialSyncOn(on: boolean): void {
  write(ON_KEY, on ? null : 'off');
  if (!on) write(SYNCED_KEY, null);
  announceStatus();
}

/** Whether a sign-in exists that sync could use, read from storage without loading the account code. */
export function signedInSomewhere(): boolean {
  return !!read('open-screenshot-generator.account') || !!read('open-screenshot-generator.discover.session');
}

/**
 * Whether this computer syncs Social now: on, signed in, and synced at least
 * once. Only then does it keep to the computer a workspace names to send.
 */
export function socialSyncing(): boolean {
  return socialSyncOn() && signedInSomewhere() && !!read(SYNCED_KEY);
}

export function markSynced(owner: string): void {
  write(SYNCED_KEY, owner);
}

export function syncedOwner(): string | null {
  return read(SYNCED_KEY);
}

export function readSyncStatus(): SyncStatus {
  try {
    const status = JSON.parse(read(STATUS_KEY) ?? '') as SyncStatus;
    if (status && typeof status.state === 'string') return status;
  } catch {
    // Never written, or damaged.
  }
  return { state: 'idle' };
}

export function writeSyncStatus(status: SyncStatus): void {
  write(STATUS_KEY, JSON.stringify(status));
  announceStatus();
}

function announceStatus(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(SYNC_STATUS_EVENT));
}

/** Social was opened on this computer, so background sync has something to keep. */
export function markSocialUsed(): void {
  write(USED_KEY, '1');
}

export function socialUsed(): boolean {
  return read(USED_KEY) === '1';
}
