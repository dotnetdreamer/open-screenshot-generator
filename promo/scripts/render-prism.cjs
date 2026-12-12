const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const bin = path.join(
  root,
  "node_modules",
  ".bin",
  process.platform === "win32" ? "remotion.cmd" : "remotion",
);
const binaries = fs.readdirSync(path.join(root, "node_modules", "@remotion"));
const packageName = binaries.find((name) =>
  name.startsWith("compositor-" + process.platform + "-" + process.arch),
);
const cwd = packageName ? path.join(root, "node_modules", "@remotion", packageName) : root;
const ffmpeg = packageName
  ? path.join(cwd, process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg")
  : "ffmpeg";

function run(file, args, dir = root) {
  const result = spawnSync(file, args, { cwd: dir, stdio: "inherit", shell: file.endsWith(".cmd") });
  if (result.status !== 0) throw result.error || new Error(file + " exited with " + result.status);
}
fs.mkdirSync(path.join(root, "out"), { recursive: true });
const audioOnly = process.argv.includes("--audio-only");
const requested = process.argv.slice(2).filter((arg) => arg !== "--covers" && arg !== "--audio-only");
if (requested.some((id) => !["Prism", "PrismMobile"].includes(id)))
  throw new Error("Choose Prism or PrismMobile");
for (const mobile of [false, true]) {
  const id = mobile ? "PrismMobile" : "Prism";
  if (requested.length && !requested.includes(id)) continue;
  const name = path.join(root, "out", "open-screenshot-generator-prism" + (mobile ? "-mobile" : ""));
  if (!audioOnly) run(bin, ["still", "src/prism/index.tsx", id + "Cover", name + "-cover.png"]);
  if (process.argv.includes("--covers")) continue;
  const temp = fs.mkdtempSync(path.join(root, "out", "prism-tmp-"));
  const picture = path.join(temp, "picture.mp4");
  const movie = path.join(temp, "movie.mp4");
  try {
    if (!audioOnly)
      run(bin, [
        "render",
        "src/prism/index.tsx",
        id,
        picture,
        "--codec=h264",
        "--pixel-format=yuv420p",
        "--crf=16",
        "--jpeg-quality=95",
        "--concurrency=5",
        "--muted",
      ]);
    // The score already starts on frame zero. Copy it so AAC encoder
    // priming cannot move the first drum hit by a frame.
    run(
      ffmpeg,
      [
        "-v",
        "error",
        "-y",
        "-i",
        audioOnly ? name + ".mp4" : picture,
        "-i",
        path.join(root, "public/prism/score.m4a"),
        "-map",
        "0:v",
        "-map",
        "1:a",
        "-c",
        "copy",
        "-movflags",
        "+faststart",
        movie,
      ],
      cwd,
    );
    fs.renameSync(movie, name + ".mp4");
    console.log("Wrote", name + ".mp4");
  } finally {
    for (const f of [movie, picture]) if (fs.existsSync(f)) fs.unlinkSync(f);
    fs.rmdirSync(temp);
  }
}
