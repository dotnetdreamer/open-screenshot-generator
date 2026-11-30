"use client";

// Social sync in the background, so a post made on one computer reaches the
// one that sends it without anybody opening Social there: a little after the
// app opens, every few minutes, and a little after something in Social
// changes here. Only on a computer where Social has been used, with sync on
// and somebody signed in; the sync itself (sync.ts) loads only then, so the
// app stays as light as before for everybody else.

import { useEffect } from 'react';
import { LOCAL_CHANGE_EVENT, signedInSomewhere, socialSyncOn, socialUsed } from './syncState';

const FIRST_AFTER = 20_000;
const EVERY = 5 * 60_000;
const AFTER_CHANGE = 15_000;

export function useSocialSync(enabled: boolean): void {
  useEffect(() => {
    if (!enabled) return;
    let stopped = false;
    let running = false;
    let soon: ReturnType<typeof setTimeout> | undefined;
    const run = () => {
      if (stopped || running || !socialUsed() || !socialSyncOn() || !signedInSomewhere()) return;
      running = true;
      import('./sync')
        .then((sync) => sync.syncSocial())
        .catch((error: unknown) => console.error('Social: the background sync failed', error))
        .finally(() => {
          running = false;
        });
    };
    const first = setTimeout(run, FIRST_AFTER);
    const every = setInterval(run, EVERY);
    const onChange = () => {
      if (soon !== undefined) clearTimeout(soon);
      soon = setTimeout(run, AFTER_CHANGE);
    };
    window.addEventListener(LOCAL_CHANGE_EVENT, onChange);
    return () => {
      stopped = true;
      clearTimeout(first);
      clearInterval(every);
      if (soon !== undefined) clearTimeout(soon);
      window.removeEventListener(LOCAL_CHANGE_EVENT, onChange);
    };
  }, [enabled]);
}
