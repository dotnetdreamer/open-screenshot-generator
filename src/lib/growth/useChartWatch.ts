"use client";

// Keeps the charts the user follows, and the charts of the user's own apps,
// captured once a day while the editor is open (chartWatch.ts). App Store
// charts need no key, so this runs in the web build too.
//
// The first pass waits three minutes after the editor opens, after the
// competitors' and the keywords' first passes have had their turns at the
// same servers; then a pass runs every hour. A pass asks only for the charts
// with no capture from today, so most passes ask nothing.

import { useEffect } from 'react';
import { runChartPass } from './chartWatch';

const FIRST_PASS_MS = 3 * 60_000;
const PASS_EVERY_MS = 60 * 60_000;

/** `enabled` is off in the desktop app's tab windows: the main window checks for them. */
export function useChartWatch({ enabled }: { enabled: boolean }): void {
  useEffect(() => {
    if (!enabled) return;
    const stop = new AbortController();
    const pass = () => void runChartPass({ signal: stop.signal }).catch((error) => console.error('The charts check failed', error));
    const first = window.setTimeout(pass, FIRST_PASS_MS);
    const interval = window.setInterval(pass, PASS_EVERY_MS);
    return () => {
      stop.abort();
      window.clearTimeout(first);
      window.clearInterval(interval);
    };
  }, [enabled]);
}
