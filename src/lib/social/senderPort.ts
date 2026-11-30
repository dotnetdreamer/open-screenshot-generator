// The only Social code the editor loads before the Social view is opened.
//
// Posts go out from this computer while the app is open, whichever view is
// on screen, so something has to watch the clock all the time. That watcher
// is this file: it reads one number from localStorage, the time the next
// thing is due (a post, a try again, a follow-up, a plug check), and imports
// the sender (sender.ts, its database and every connector) only when that time
// comes. Someone who never schedules a post never loads any of it.
//
// The Social view and the sender write the number after every change. The
// count on the Social button (failed posts and other notices nobody has read
// yet) travels the same way, so the button can show it without the view.

import { useEffect, useRef, useState } from 'react';

export const SOCIAL_DUE_KEY = 'open-screenshot-generator.social.due';
export const SOCIAL_BADGE_KEY = 'open-screenshot-generator.social.badge';
/** Fired in this window when either number changes. Other windows hear the storage event. */
export const SOCIAL_PORT_EVENT = 'osg-social-port';
/** Fired when the sender has news for a toast: a post that didn't go out, a plug that ran. */
export const SOCIAL_NOTICE_EVENT = 'osg-social-notice';

export interface PortNotice {
  kind: string;
  title: string;
  body: string;
}

export function announceNotice(notice: PortNotice): void {
  window.dispatchEvent(new CustomEvent<PortNotice>(SOCIAL_NOTICE_EVENT, { detail: notice }));
}

/** Never sleep longer than this between looks, so a laptop waking up or a clock change is noticed within a minute. */
const LONGEST_WAIT = 60_000;

function readNumber(key: string): number | null {
  try {
    const raw = window.localStorage.getItem(key);
    if (raw === null) return null;
    const value = Number(raw);
    return Number.isFinite(value) ? value : null;
  } catch {
    return null;
  }
}

function writeNumber(key: string, value: number | null): void {
  try {
    if (value === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, String(Math.round(value)));
  } catch {
    // Private mode or a full quota: the watcher looks again when the view opens.
  }
  window.dispatchEvent(new Event(SOCIAL_PORT_EVENT));
}

/** When the next thing is due, or null when nothing is waiting. */
export function setSocialDue(at: number | null): void {
  writeNumber(SOCIAL_DUE_KEY, at);
}

export function setSocialBadge(count: number): void {
  writeNumber(SOCIAL_BADGE_KEY, count > 0 ? count : null);
}

/**
 * Watches for due posts and sends them, and returns the count for the Social
 * button. `enabled` is false in a window that must not send (a project tab
 * moved to a window of its own), so a post never has two senders in one app.
 */
export function useSocialSender(enabled: boolean, onNotice?: (notice: PortNotice) => void): number {
  const [badge, setBadge] = useState(0);
  const noticeRef = useRef(onNotice);
  noticeRef.current = onNotice;
  useEffect(() => {
    if (!enabled) return;
    const onNews = (event: Event) => {
      const detail = (event as CustomEvent<PortNotice>).detail;
      if (detail) noticeRef.current?.(detail);
    };
    window.addEventListener(SOCIAL_NOTICE_EVENT, onNews);
    return () => window.removeEventListener(SOCIAL_NOTICE_EVENT, onNews);
  }, [enabled]);
  useEffect(() => {
    if (!enabled) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let running = false;
    let stopped = false;

    const send = () => {
      running = true;
      import('./sender')
        .then((sender) => sender.sendDue())
        .catch((error: unknown) => {
          console.error('Social: sending what was due failed', error);
          // Look again in a minute rather than in a loop.
          setSocialDue(Date.now() + LONGEST_WAIT);
        })
        .finally(() => {
          running = false;
          if (!stopped) arm();
        });
    };

    const arm = () => {
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
      if (stopped || running) return;
      const due = readNumber(SOCIAL_DUE_KEY);
      if (due === null) return;
      const wait = due - Date.now();
      if (wait <= 0) send();
      else timer = setTimeout(arm, Math.min(wait, LONGEST_WAIT));
    };

    const refresh = () => {
      setBadge(readNumber(SOCIAL_BADGE_KEY) ?? 0);
      arm();
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === SOCIAL_DUE_KEY || event.key === SOCIAL_BADGE_KEY || event.key === null) refresh();
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') arm();
    };

    refresh();
    window.addEventListener(SOCIAL_PORT_EVENT, refresh);
    window.addEventListener('storage', onStorage);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      stopped = true;
      if (timer !== undefined) clearTimeout(timer);
      window.removeEventListener(SOCIAL_PORT_EVENT, refresh);
      window.removeEventListener('storage', onStorage);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [enabled]);
  return badge;
}
