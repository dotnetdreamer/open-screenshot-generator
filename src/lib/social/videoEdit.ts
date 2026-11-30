// Quick edit for a video in a post, as plan.video has it: trim the ends,
// crop to 9:16, 16:9, 1:1 or 4:3, or mute the sound. The new video is made
// on this computer, up to 1080p, as H.264 with AAC sound (or none when
// muted), and goes into the media library beside the original, which stays,
// so the edit can be changed or reset.
//
// Frames come from seeking a <video> to each frame's time and drawing the
// kept part onto a canvas, as the App Preview export does
// (src/lib/video/videoExport.ts); the sound from decodeRecordingAudio, the
// same reader the export uses. The size and crop maths are in quickEdit.ts.

import { ArrayBufferTarget, Muxer } from 'mp4-muxer';
import { normalizeAacDescription } from '@/lib/video/mp4Audio';
import { decodeRecordingAudio } from '@/lib/video/recordingAudio';
import { whenVisible } from './mediaPrep';
import { clampTrim, cropRect, outputSize } from './quickEdit';
import type { VideoEditSettings } from './types';

export type VideoEdit = VideoEditSettings;

const FPS = 30;
const SAMPLE_RATE = 48_000;
const CHANNELS = 2;
const AUDIO_CHUNK = 1024;
const H264 = ['avc1.640028', 'avc1.4D4028', 'avc1.42E028', 'avc1.42001F'];

function clamp(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value));
}

/** Moves to `t` and waits for the frame. `fresh` seeks even when already there, to read the frame again. */
export async function seek(video: HTMLVideoElement, t: number, fresh = false): Promise<void> {
  const target = clamp(t, 0, Math.max(0, (video.duration || 0) - 0.001));
  if (!fresh && Math.abs(video.currentTime - target) < 1 / 240 && video.readyState >= 2) return;
  await new Promise<void>((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      video.removeEventListener('seeked', finish);
      clearTimeout(timer);
      resolve();
    };
    // A seek can fail to fire on some files; a repeated frame beats a stuck edit.
    const timer = setTimeout(finish, 1000);
    video.addEventListener('seeked', finish);
    video.currentTime = target;
  });
}

/**
 * Seeks to `t` and comes back once that frame can be read on screen. WebKit
 * hands back blank frames while the page is hidden, and the page can be
 * hidden while a seek runs, so it is checked after the seek too. After a
 * wait the frame is read once and thrown away (`warm`), as the first reads
 * after a hidden spell came back blank.
 */
export async function frameAt(video: HTMLVideoElement, t: number, options: { signal?: AbortSignal; fresh?: boolean; warm?: () => void } = {}): Promise<void> {
  let fresh = options.fresh ?? false;
  let waited = false;
  for (;;) {
    if (document.visibilityState === 'hidden') {
      await whenVisible(options.signal);
      waited = true;
      fresh = true;
    }
    await seek(video, t, fresh);
    if (document.visibilityState === 'hidden') continue;
    if (waited && options.warm) {
      options.warm();
      waited = false;
      fresh = true;
      continue;
    }
    return;
  }
}

async function videoConfig(width: number, height: number): Promise<VideoEncoderConfig> {
  if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') {
    throw new Error("This system can't make videos here. Use the desktop app on a recent macOS, or Chrome");
  }
  for (const codec of H264) {
    const config: VideoEncoderConfig = { codec, width, height, bitrate: width * height >= 1920 * 1080 * 0.9 ? 10_000_000 : 6_000_000, framerate: FPS, latencyMode: 'quality', avc: { format: 'avc' } };
    try {
      const support = await VideoEncoder.isConfigSupported(config);
      if (support.supported) return support.config ?? config;
    } catch {
      // the next profile
    }
  }
  throw new Error("This system can't make H.264 videos. Use the desktop app on a recent macOS, or Chrome");
}

async function audioConfig(): Promise<AudioEncoderConfig | null> {
  if (typeof AudioEncoder === 'undefined' || typeof AudioData === 'undefined') return null;
  const config: AudioEncoderConfig = { codec: 'mp4a.40.2', sampleRate: SAMPLE_RATE, numberOfChannels: CHANNELS, bitrate: 128_000 };
  try {
    return (await AudioEncoder.isConfigSupported(config)).supported ? config : null;
  } catch {
    return null;
  }
}

/** The kept stretch of the video's sound as two channels at 48 kHz, or null when the video has no sound. */
async function soundOf(source: Blob, start: number, end: number): Promise<Float32Array[] | null> {
  if (typeof OfflineAudioContext === 'undefined') return null;
  const context = new OfflineAudioContext(CHANNELS, Math.max(1, Math.ceil((end - start) * SAMPLE_RATE)), SAMPLE_RATE);
  const sound = await decodeRecordingAudio(source, context, start, end);
  if (!sound) return null;
  const node = context.createBufferSource();
  node.buffer = sound.buffer;
  node.connect(context.destination);
  if (sound.duration === null) node.start(sound.lead, sound.offset);
  else if (sound.duration > 0) node.start(sound.lead, sound.offset, sound.duration);
  const rendered = await context.startRendering();
  return Array.from({ length: CHANNELS }, (_, channel) => rendered.getChannelData(Math.min(channel, rendered.numberOfChannels - 1)));
}

async function encodeSound(muxer: Muxer<ArrayBufferTarget>, mix: Float32Array[], config: AudioEncoderConfig): Promise<void> {
  let failure: unknown = null;
  const encoder = new AudioEncoder({
    output: (chunk, meta) => {
      // WebKit's description is a whole ES_Descriptor; the MP4 needs the AudioSpecificConfig (see mp4Audio.ts).
      const description = meta?.decoderConfig?.description;
      muxer.addAudioChunk(chunk, description && meta?.decoderConfig ? { ...meta, decoderConfig: { ...meta.decoderConfig, description: normalizeAacDescription(description) } } : meta);
    },
    error: (error) => {
      failure = error;
    },
  });
  encoder.configure(config);
  const total = mix[0].length;
  for (let frame = 0; frame < total && !failure; frame += AUDIO_CHUNK) {
    const count = Math.min(AUDIO_CHUNK, total - frame);
    const samples = new Float32Array(count * CHANNELS);
    mix.forEach((channel, index) => samples.set(channel.subarray(frame, frame + count), index * count));
    const data = new AudioData({ format: 'f32-planar', sampleRate: SAMPLE_RATE, numberOfFrames: count, numberOfChannels: CHANNELS, timestamp: Math.round((frame / SAMPLE_RATE) * 1_000_000), data: samples });
    encoder.encode(data);
    data.close();
  }
  if (!failure) await encoder.flush();
  if (encoder.state !== 'closed') encoder.close();
  if (failure) throw new Error("The video's sound couldn't be kept. Mute it, or use the video as it is");
}

/**
 * Makes the edited video. `size` is the original's width, height and length
 * in milliseconds, as the media library has them. Throws a sentence a
 * person can act on when this system can't make it.
 */
export async function renderVideoEdit(
  source: Blob,
  edit: Omit<VideoEdit, 'original'>,
  size: { width: number; height: number; duration: number },
  options: { onProgress?: (share: number) => void; signal?: AbortSignal } = {}
): Promise<Blob> {
  const seconds = size.duration / 1000;
  const { start, end } = clampTrim(edit.start, edit.end, seconds);
  const crop = cropRect(size.width, size.height, edit.shape, edit.x, edit.y);
  const out = outputSize(crop.width, crop.height);
  const config = await videoConfig(out.width, out.height);
  const sound = edit.mute ? null : await soundOf(source, start, end).catch((error: unknown) => {
    console.error("Social: a video's sound couldn't be read", error);
    throw new Error("The video's sound couldn't be read. Mute it, or use the video as it is");
  });
  const soundConfig = sound ? await audioConfig() : null;
  if (sound && !soundConfig) throw new Error("This system can't keep the sound. Mute it, or use the video as it is");

  const target = new ArrayBufferTarget();
  const muxer = new Muxer({
    target,
    fastStart: 'in-memory',
    video: { codec: 'avc', width: out.width, height: out.height, frameRate: FPS },
    ...(soundConfig ? { audio: { codec: 'aac' as const, numberOfChannels: CHANNELS, sampleRate: SAMPLE_RATE } } : {}),
  });
  let failure: unknown = null;
  const encoder = new VideoEncoder({ output: (chunk, meta) => muxer.addVideoChunk(chunk, meta), error: (error) => (failure = error) });
  encoder.configure(config);

  const url = URL.createObjectURL(source);
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.src = url;
  try {
    await new Promise<void>((resolve, reject) => {
      if (video.readyState >= 2) return resolve();
      video.addEventListener('loadeddata', () => resolve(), { once: true });
      video.addEventListener('error', () => reject(new Error("The video couldn't be opened here")), { once: true });
    });
    const canvas = document.createElement('canvas');
    canvas.width = out.width;
    canvas.height = out.height;
    const context = canvas.getContext('2d');
    if (!context) throw new Error("The video couldn't be drawn here");
    const frames = Math.max(1, Math.round((end - start) * FPS));
    const draw = () => context.drawImage(video, crop.x, crop.y, crop.width, crop.height, 0, 0, out.width, out.height);
    // WebKit hands back blank frames while the page is hidden: a render made under a locked screen
    // began with two black frames. Frames are read on screen only (frameAt), and the first read after
    // loading, or after a wait, is thrown away.
    await frameAt(video, start, { signal: options.signal, fresh: true });
    draw();
    for (let index = 0; index < frames; index += 1) {
      if (options.signal?.aborted) throw new DOMException('Stopped', 'AbortError');
      if (failure) throw failure;
      await frameAt(video, start + index / FPS, { signal: options.signal, warm: draw });
      draw();
      const frame = new VideoFrame(canvas, { timestamp: Math.round((index * 1_000_000) / FPS), duration: Math.round(1_000_000 / FPS) });
      encoder.encode(frame, { keyFrame: index % (FPS * 2) === 0 });
      frame.close();
      while (encoder.encodeQueueSize > 8) await new Promise((resolve) => setTimeout(resolve, 4));
      options.onProgress?.(((index + 1) / frames) * (sound ? 0.9 : 1));
    }
    await encoder.flush();
    if (failure) throw failure;
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    console.error('Social: the video edit failed', error);
    throw error instanceof Error && !(error instanceof DOMException) ? error : new Error("The video couldn't be made. Try again, or use it as it is");
  } finally {
    if (encoder.state !== 'closed') encoder.close();
    URL.revokeObjectURL(url);
    video.removeAttribute('src');
  }
  if (sound && soundConfig) await encodeSound(muxer, sound, soundConfig);
  options.onProgress?.(1);
  muxer.finalize();
  return new Blob([target.buffer], { type: 'video/mp4' });
}
