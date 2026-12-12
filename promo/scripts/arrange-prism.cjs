const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");

const root = path.resolve(__dirname, "..");
const binDir = path.join(root, "node_modules", "@remotion");
const bundled = fs
  .readdirSync(binDir)
  .find((name) => name.startsWith("compositor-" + process.platform + "-" + process.arch));
const cwd = bundled ? path.join(binDir, bundled) : root;
const ffmpeg = bundled
  ? path.join(cwd, process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg")
  : "ffmpeg";
const source = process.argv[2]
  ? path.resolve(process.argv[2])
  : path.join(os.homedir(), "Downloads", "xTn6r94StZG-rmxx.mp4");
const target = path.join(root, "public", "prism", "score.m4a");
const rate = 48000;
const length = rate * 64;
const overlap = Math.round(rate * 0.09);
const bpm = 127;

// Each pair gives a return point in source samples and the number of bars to repeat.
// The short turn keeps the bass on C before the device export scene.
const joins = [
  [480950, 4],
  [231814, 4],
  [454217, 3],
  [414431, 4],
  [321346, 4],
  [480950, 4],
];

function run(args, input) {
  const result = spawnSync(ffmpeg, ["-v", "error", "-y", ...args], { cwd, input });
  if (result.status !== 0) throw result.error || new Error(result.stderr.toString());
}

function readStereo(file) {
  const wav = fs.readFileSync(file);
  let offset = 12;
  while (offset + 8 <= wav.length) {
    const bytes = wav.readUInt32LE(offset + 4);
    if (wav.toString("ascii", offset, offset + 4) === "data") {
      if (bytes !== 998400 * 6) throw new Error("Use the 20.8 second track from Longcord");
      const samples = new Float32Array(bytes / 3);
      for (let i = 0; i < samples.length; i++)
        samples[i] = wav.readIntLE(offset + 8 + 3 * i, 3) / 8388608;
      return samples;
    }
    offset += 8 + bytes + (bytes % 2);
  }
  throw new Error("No PCM audio in the decoded track");
}

function arrange(samples) {
  const audio = new Float32Array(length * 2);
  let written = 0,
    added = 0;
  for (const [back, bars] of joins) {
    const lag = Math.round((rate * 240 * bars) / bpm);
    const out = back + lag + added;
    audio.set(samples.subarray(2 * (written - added), 2 * (out - added)), 2 * written);
    let ab = 0,
      aa = 0,
      bb = 0;
    for (let i = 0; i < overlap; i++) {
      const weight = 0.5 - 0.5 * Math.cos((Math.PI * i) / (overlap - 1));
      for (let channel = 0; channel < 2; channel++) {
        const a = samples[2 * (back + lag + i) + channel];
        const b = samples[2 * (back + i) + channel];
        audio[2 * (out + i) + channel] = a + (b - a) * weight;
        ab += a * b;
        aa += a * a;
        bb += b * b;
      }
    }
    const similarity = ab / Math.sqrt(aa * bb);
    if (!(similarity > 0.9))
      throw new Error("The audio differs from the Longcord track at " + (out / rate).toFixed(3) + " s");
    console.log((out / rate).toFixed(3) + " s, " + bars + " bars, correlation " + similarity.toFixed(3));
    written = out + overlap;
    added += lag;
  }
  audio.set(samples.subarray(2 * (written - added), 2 * (length - added)), 2 * written);
  // The last 150 ms are already below the music's reverb tail.
  for (let i = 0; i < length; i++) {
    const gain = 0.965 * Math.min(1, (length - i - 1) / (0.15 * rate));
    audio[2 * i] *= gain;
    audio[2 * i + 1] *= gain;
  }
  return Buffer.from(audio.buffer);
}

if (!fs.existsSync(source))
  throw new Error("Pass the downloaded clip or Longcord.mp4 to npm run music:prism -- /path/to/clip.mp4");
const dir = fs.mkdtempSync(path.join(path.dirname(target), "audio-tmp-"));
const wav = path.join(dir, "source.wav");
const mix = path.join(dir, "track.m4a");
try {
  run(["-i", source, "-map", "0:a:0", "-ar", String(rate), "-ac", "2", "-c:a", "pcm_s24le", wav]);
  const audio = arrange(readStereo(wav));
  run(
    [
      "-f",
      "f32le",
      "-ar",
      String(rate),
      "-ac",
      "2",
      "-i",
      "pipe:0",
      "-c:a",
      "aac",
      "-b:a",
      "320k",
      "-movflags",
      "+faststart",
      "-f",
      "mp4",
      mix,
    ],
    audio,
  );
  fs.renameSync(mix, target);
  console.log("Wrote", target);
} finally {
  for (const file of [wav, mix]) if (fs.existsSync(file)) fs.unlinkSync(file);
  fs.rmdirSync(dir);
}
