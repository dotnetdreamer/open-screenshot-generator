// "Something in the Social database changed": the sender says so after each
// send, the store after each edit, and an open Social view reads again.
// Other tabs of the web build hear it through a BroadcastChannel.

const listeners = new Set<() => void>();
let channel: BroadcastChannel | null = null;
let queued = false;

function ensureChannel(): BroadcastChannel | null {
  if (channel || typeof BroadcastChannel === 'undefined') return channel;
  channel = new BroadcastChannel('osg-social');
  channel.onmessage = () => notify();
  return channel;
}

function notify(): void {
  if (queued) return;
  queued = true;
  // Many writes in a row make one read.
  setTimeout(() => {
    queued = false;
    for (const listener of listeners) listener();
  }, 50);
}

export function onSocialChange(listener: () => void): () => void {
  ensureChannel();
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function announceSocial(): void {
  notify();
  try {
    ensureChannel()?.postMessage('changed');
  } catch {
    // A closed channel in a page being torn down.
  }
}
