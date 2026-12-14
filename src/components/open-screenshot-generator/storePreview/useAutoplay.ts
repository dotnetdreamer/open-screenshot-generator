"use client";
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import {
  AUTOPLAY_FPS,
  PAUSE_VISIBILITY,
  PLAY_VISIBILITY,
  STOP_LOOPING_AFTER_MS,
  loopedTime,
  playsAt,
} from '@/lib/storePreview/autoplay';

export interface Autoplay {
  /** The second on screen, or null until it first plays, while the poster frame shows. */
  time: number | null;
  /** Whether it is playing, as the play button shows it. */
  playing: boolean;
  /** Whether its frames move now: playing, with the page on screen. */
  running: boolean;
  /** Plays it, as pressing the play button does. */
  play: () => void;
}

const REDUCED_MOTION = '(prefers-reduced-motion: reduce)';

/** Whether the system asks for less motion. App Store Connect has no such check; iOS has its own switch for video autoplay. */
function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() => typeof window !== 'undefined' && !!window.matchMedia?.(REDUCED_MOTION).matches);
  useEffect(() => {
    const query = window.matchMedia?.(REDUCED_MOTION);
    if (!query) return;
    const sync = () => setReduced(query.matches);
    sync();
    query.addEventListener?.('change', sync);
    return () => query.removeEventListener?.('change', sync);
  }, []);
  return reduced;
}

/**
 * An app preview in the listing playing as App Store Connect plays one
 * (lib/storePreview/autoplay.ts): from the start, muted and looping, once
 * three quarters of `target` is on screen, paused once half of it has gone,
 * and stopped back at the start 5 minutes after it appears. With reduced
 * motion asked for, it waits for its play button. `duration` is how long it
 * runs before it loops; `enabled` false makes it do nothing, for a screenshot.
 */
export function useAutoplay(target: RefObject<HTMLElement | null>, duration: number, enabled: boolean): Autoplay {
  const reducedMotion = useReducedMotion();
  const [time, setTime] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const [pageShown, setPageShown] = useState(() => typeof document === 'undefined' || document.visibilityState === 'visible');
  const clock = useRef(0);
  // Goes up when the 5 minutes run out, so a frame already asked for can't move the clock off the start.
  const stops = useRef(0);

  useEffect(() => {
    const node = target.current;
    if (!enabled || !node || typeof IntersectionObserver === 'undefined') return;
    const auto = !reducedMotion;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const ratio = entry.intersectionRatio;
          setPlaying((was) => (auto ? playsAt(ratio, was) : was && ratio > PAUSE_VISIBILITY));
        }
      },
      { threshold: [PAUSE_VISIBILITY, PLAY_VISIBILITY] }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [target, enabled, reducedMotion]);

  useEffect(() => {
    if (!enabled) return;
    const timer = window.setTimeout(() => {
      stops.current += 1;
      setPlaying(false);
      clock.current = 0;
      setTime((was) => (was === null ? null : 0));
    }, STOP_LOOPING_AFTER_MS);
    return () => window.clearTimeout(timer);
  }, [enabled]);

  // A hidden page draws no frames, so the recording waits for it too.
  useEffect(() => {
    if (!enabled) return;
    const sync = () => setPageShown(document.visibilityState === 'visible');
    document.addEventListener('visibilitychange', sync);
    return () => document.removeEventListener('visibilitychange', sync);
  }, [enabled]);

  const running = enabled && playing && pageShown;

  useEffect(() => {
    if (!running) return;
    setTime((was) => was ?? clock.current);
    let frame = 0;
    let last = 0;
    let drawn = Math.floor(clock.current * AUTOPLAY_FPS);
    const stopsAtStart = stops.current;
    const tick = (now: number) => {
      if (stops.current !== stopsAtStart) return;
      if (last) {
        clock.current = loopedTime(clock.current, (now - last) / 1000, duration);
        const at = Math.floor(clock.current * AUTOPLAY_FPS);
        if (at !== drawn) {
          drawn = at;
          setTime(clock.current);
        }
      }
      last = now;
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [running, duration]);

  const play = useCallback(() => setPlaying(true), []);
  return { time, playing: enabled && playing, running, play };
}
