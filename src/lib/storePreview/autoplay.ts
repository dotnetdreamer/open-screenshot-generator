// How App Store Connect's device preview plays an app preview on its own
// (its video component, read from its script on 13 December 2026): muted and
// looping, once most of it is on screen.

/** It plays once this share of the video is on screen ("playVisibility")... */
export const PLAY_VISIBILITY = 0.75;
/** ...and pauses once no more than this share is ("pauseVisibility"). */
export const PAUSE_VISIBILITY = 0.5;
/** It stops this long after it appears, paused at the start ("disableLoopingAfter", 5 minutes). */
export const STOP_LOOPING_AFTER_MS = 300_000;
/** How many frames a second the listing redraws a playing preview's text at: the rate the upload is encoded at. */
export const AUTOPLAY_FPS = 30;

/**
 * Whether a preview plays after the share of it on screen has crossed to
 * `ratio`. Between the two thresholds it carries on as it was.
 */
export function playsAt(ratio: number, playing: boolean): boolean {
  if (ratio >= PLAY_VISIBILITY) return true;
  if (ratio <= PAUSE_VISIBILITY) return false;
  return playing;
}

/**
 * The second a looping preview `duration` seconds long is at, `delta`
 * seconds after `time`. A long gap, such as a tab coming back from the
 * background, counts as a quarter of a second, as the editor's transport does.
 */
export function loopedTime(time: number, delta: number, duration: number): number {
  const next = time + Math.min(0.25, Math.max(0, delta));
  return duration > 0 ? next % duration : next;
}
