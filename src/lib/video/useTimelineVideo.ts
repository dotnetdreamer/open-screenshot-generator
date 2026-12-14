"use client";
// Binds a <video> on the canvas to the artboard's playback clock.
//
// Idle (nothing playing on this board) the recording loops muted so a mockup
// never sits on a frozen frame while you design, but only while it can be
// seen: a playing <video> holds a live hardware decode pipeline (tens of MB
// each in WebKit), and every board decoding forever offscreen is standing
// memory pressure that helps get the macOS WKWebView killed (issue #19).
// Out of sight, the video pauses and its current frame stands in as the
// poster. Once the board is previewing, the clock owns it: the recording
// starts at trimStart, stops at trimEnd, pauses when the transport pauses,
// and jumps back with the loop. Trim math is the export's
// (videoExport.sourceTimeAt), so the preview and the MP4 show the same frames.
//
// Sound: idle, every recording is muted. A recording with keepAudio is heard
// only while its own board's transport is running, and only until its trim
// runs out, which is also where the export mix stops it. Copies rendered
// without a board (the preview dialog, thumbnails) never preview, so they
// never make a noise. A copy inside a StillTimeContext (an app preview's
// poster frame in the store listing preview) is paused on that second, and
// plays muted while StillRunningContext says that second is moving on.

import { useContext, useEffect, useRef, type RefObject } from 'react';
import { PREVIEW_MAX_FPS, previewFrameStart } from '@/lib/publish/storeTargets';
import {
  StillRunningContext,
  StillTimeContext,
  usePlaybackDuration,
  usePlaybackRunning,
  usePlaybackTime,
} from './playback';

// How far a playing element may drift from the timeline before it is
// re-seeked. A playing <video> advances on its own clock, so small drift is
// normal and correcting it every frame would stutter; a loop or a scrub blows
// past this.
const RESYNC_THRESHOLD_SECONDS = 0.25;
// The same for a paused one, whose frame is the one being looked at, such as
// a poster frame being picked: half a frame at 30 fps.
const PAUSED_THRESHOLD_SECONDS = 1 / 60;
// A still frame stands for a frame of the 30 a second video the store gets,
// and reads its recording a quarter of a frame in, where the video export
// reads it (RECORDING_FRAME_OFFSET in videoExport.ts). Read at the frame's
// exact start, rounding can show the frame before it.
const STILL_FRAME_OFFSET_SECONDS = 0.25 / PREVIEW_MAX_FPS;

export interface TimelineVideoTrim {
  trimStart?: number;
  trimEnd?: number;
  durationSeconds?: number;
  keepAudio?: boolean;
  volume?: number;
}

export function useTimelineVideo(
  ref: RefObject<HTMLVideoElement | null>,
  trim: TimelineVideoTrim,
  artboardId: string | null | undefined,
  // The resolved source. A dependency because media-store recordings mount
  // their <video> only after the blob URL arrives; without it this effect
  // would run once against a null ref and the recording would never start
  // (the autoplay attribute used to paper over that).
  src?: string
) {
  const playing = usePlaybackTime(artboardId);
  // A board drawn as one still frame holds its recording at that second, paused.
  const still = useContext(StillTimeContext);
  const time = playing ?? still;
  const transportRunning = usePlaybackRunning(artboardId);
  // How long the board's video runs, while the board is in the transport.
  const loop = usePlaybackDuration(artboardId);
  const stillRunning = useContext(StillRunningContext);
  const running = transportRunning || (playing === null && still !== null && stillRunning);
  const previewing = time !== null;
  const { trimStart, trimEnd, durationSeconds, keepAudio, volume } = trim;
  // Set when the browser refused to play this recording with sound, so the
  // effect does not unmute it again on every frame. Cleared by the next press
  // of play, which is a user gesture.
  const soundRefused = useRef(false);

  // Ownership handover in both directions, plus the idle visibility gate.
  useEffect(() => {
    const video = ref.current;
    if (!video) return;
    if (previewing) {
      video.loop = false;
      return;
    }
    video.loop = true;
    video.muted = true;

    // Idle playback runs only while the element is near the viewport and the
    // tab is shown; otherwise pause and keep the current frame on screen.
    let nearViewport = false;
    const sync = () => {
      if (nearViewport && document.visibilityState === 'visible') {
        if (video.paused) {
          void video.play().catch(() => {
            // Autoplay can be refused; the poster frame is a fine fallback.
          });
        }
      } else if (!video.paused) {
        video.pause();
      }
    };

    if (typeof IntersectionObserver === 'undefined') {
      // No observer (old engines, bare test DOMs): the old always-play idle.
      nearViewport = true;
      sync();
      return;
    }

    // 300px of margin so a recording is already rolling by the time it
    // scrolls into view, instead of visibly starting up at the edge.
    const observer = new IntersectionObserver(
      (entries) => {
        nearViewport = entries[entries.length - 1]?.isIntersecting ?? false;
        sync();
      },
      { rootMargin: '300px', threshold: 0 }
    );
    observer.observe(video);
    document.addEventListener('visibilitychange', sync);
    return () => {
      observer.disconnect();
      document.removeEventListener('visibilitychange', sync);
    };
  }, [previewing, ref, src]);

  useEffect(() => {
    const video = ref.current;
    if (!video || time === null) return;
    const start = trimStart ?? 0;
    // A trim end past the end of the file stops at the file, as the export does.
    const fileEnd = Number.isFinite(video.duration) ? video.duration : durationSeconds;
    const sourceEnd = Math.min(trimEnd ?? Infinity, fileEnd || Infinity);
    const playable = Number.isFinite(sourceEnd) ? Math.max(0, sourceEnd - start) : 0;
    // Held still, in the editor or the listing, the picture is the frame of
    // the store's video that holds this second, read where the export reads
    // it. A trimmed recording's frames start between the video's, so the
    // exact second can be a frame the video never shows, and a poster picked
    // there would not be the one the store gets. A playhead resting at the
    // very end shows the video's last frame, as the listing's poster does
    // (posterFrameTime): the second the timeline ends on starts a frame the
    // video does not have.
    const held = playing !== null && loop ? Math.min(time, Math.max(0, loop - 1 / PREVIEW_MAX_FPS)) : time;
    const at = !running
      ? previewFrameStart(held) + STILL_FRAME_OFFSET_SECONDS
      : playing === null
        ? time + STILL_FRAME_OFFSET_SECONDS
        : time;
    const target = start + (playable > 0 ? Math.min(at, playable) : at);
    // Past the trim the picture holds its last frame, and the sound stops.
    const holding = playable > 0 && time >= playable;
    if (!transportRunning) soundRefused.current = false;
    // Only the transport is heard: the listing plays its previews muted, as the store does.
    const audible = transportRunning && !!keepAudio && !holding && !soundRefused.current;
    video.volume = Math.max(0, Math.min(1, volume ?? 1));
    if (video.muted === audible) {
      const wasPlaying = !video.paused;
      video.muted = !audible;
      // Chromium and WebKit pause a playing video on the spot when it is
      // unmuted without a user gesture. A paused one finds out from play().
      if (audible && wasPlaying && video.paused) {
        soundRefused.current = true;
        video.muted = true;
      }
    }

    const moving = running && !holding;
    const threshold = moving ? RESYNC_THRESHOLD_SECONDS : PAUSED_THRESHOLD_SECONDS;
    if (Math.abs(video.currentTime - target) > threshold) {
      try {
        video.currentTime = target;
      } catch {
        // Seeking before metadata lands throws; the next frame retries.
      }
    }

    if (moving) {
      if (video.paused) {
        void video.play().catch((error: unknown) => {
          // Sound refused without a user gesture. Pressing play is one, so
          // this only happens when playback started some other way; the
          // picture still runs, muted. An AbortError is a pause or a new
          // source cutting in, not a refusal.
          if (!video.muted && (error as DOMException | undefined)?.name === 'NotAllowedError') {
            soundRefused.current = true;
            video.muted = true;
            void video.play().catch(() => {});
          }
        });
      }
    } else if (!video.paused) {
      // Paused, or holding the last frame: a play() here would restart an
      // ended recording from the top and the resync would drag it back.
      video.pause();
    }

    // A still frame gets no next frame to retry an early seek on, so it seeks
    // once more when the recording has a frame to show.
    if (playing === null && video.readyState < 2) {
      const seekAgain = () => {
        try {
          video.currentTime = target;
        } catch {
          // Nothing more to try: the recording shows its first frame.
        }
      };
      video.addEventListener('loadeddata', seekAgain, { once: true });
      return () => video.removeEventListener('loadeddata', seekAgain);
    }
    // src for the same reason as the idle effect: a recording that resolves
    // mid-preview mounts its <video> late, and a paused transport would
    // otherwise leave it un-seeked at frame 0 until the next play or scrub.
  }, [time, playing, running, transportRunning, loop, trimStart, trimEnd, durationSeconds, keepAudio, volume, ref, src]);
}
