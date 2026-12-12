import React, { useLayoutEffect, useRef } from "react";
import type { Stage } from "./stage";

const colors = [
  [
    [3, 14, 20],
    [0, 116, 124],
    [94, 255, 214],
    [255, 184, 68],
  ],
  [
    [8, 7, 23],
    [52, 50, 175],
    [187, 142, 255],
    [79, 209, 255],
  ],
  [
    [2, 9, 21],
    [4, 88, 164],
    [74, 221, 255],
    [66, 255, 188],
  ],
  [
    [22, 6, 9],
    [170, 45, 19],
    [255, 139, 68],
    [255, 215, 104],
  ],
  [
    [8, 5, 21],
    [74, 31, 158],
    [170, 127, 255],
    [40, 239, 244],
  ],
];
const width = 960,
  height = 540;
const sq = (x: number) => x * x;
const exp = (x: number) => Math.exp(-sq(x));
const size = 1640;
const haze = new Float32Array(size * 2);
const edge = new Float32Array(size * 2);
const shade = new Float32Array(size * 2);
for (let n = 0; n < 2 * size; n++) {
  const y = (n - size) / 2;
  const lit = y >= 0;
  haze[n] = (lit ? 0.83 : 0.23) * Math.exp(-Math.abs(y) / 68) + 0.23 * exp(y / 18);
  edge[n] =
    0.77 * exp(y / 1.26) + 0.2 * exp(y / 6) + 0.16 * exp((y - 10) / 3.2) + 0.066 * exp((y - 21) / 5.5);
  shade[n] = 1 - (lit ? 0.69 : 0.06) * exp(y / 137);
}

// The three folds have the same cross section. Only their heights and
// reflections have to be recomputed for each column of the image.
function light(canvas: HTMLCanvasElement, s: Stage) {
  const ctx = canvas.getContext("2d", { alpha: false })!;
  const img = ctx.createImageData(width, height);
  const pixels = img.data;
  const { sec, bar } = s;
  const [base, rim, hot, second] =
    colors[bar < 5 ? 0 : bar < 10 ? 1 : bar < 15 ? 2 : bar < 21 ? 3 : bar < 28 ? 4 : 0];
  const time = 0.76 * sec + 0.26 * Math.sin(1.7 * sec);
  const pulse = 0.98 + 0.14 * Math.exp(-10 * ((sec * 2) % 1));
  const beamX = width * (0.5 + 0.43 * Math.cos(0.92 * time));
  const beamY = height * (0.45 + 0.22 * Math.sin(time));
  const slope = new Float32Array(3),
    centre = new Float32Array(3),
    peak = new Float32Array(3),
    flame = new Float32Array(3);
  const shine = [hot, hot, second];
  for (let x = 0; x < width; x++) {
    const u = x / width;
    for (let i = 0; i < 3; i++) {
      const a = time * (i === 1 ? -0.77 : 0.88) + 3.58 * i;
      const theta = u * (5.2 + i * 0.53) + a + Math.sin(1.4 * a) * 0.6;
      const amp = (121 + 31 * Math.cos(a + i)) * (i === 2 ? 0.75 : 1);
      const tilt = 76 * Math.sin(0.82 * a);
      centre[i] = 270 + amp * Math.sin(theta) + 55 * Math.sin(a * 0.84) + tilt * (u - 0.5);
      slope[i] =
        (i === 1 ? -2 : 2) / Math.sqrt(1 + sq((amp * (5.2 + i * 0.53) * Math.cos(theta) + tilt) / width));
      peak[i] = pulse * (0.25 + 0.64 * sq(Math.sin(3.6 * u - a * 0.69))) * (i === 2 ? 0.72 : 0.97);
      flame[i] = exp((u - 0.5 - 0.46 * Math.sin(a)) / 0.029);
    }
    const fog = 0.29 * exp((x - beamX) / 410);
    for (let y = 0; y < height; y++) {
      const ambient = fog / (1 + sq((y - beamY) / 190));
      let r = base[0] + rim[0] * ambient,
        g = base[1] + rim[1] * ambient,
        b = base[2] + rim[2] * ambient;
      for (let j = 0; j < 3; j++) {
        const d = ((y - centre[j]) * slope[j] + size) | 0;
        const factor = shade[d];
        const e = edge[d] * peak[j] * (1 + flame[j] * 3);
        const a = haze[d] * (peak[j] + flame[j] * 0.32);
        const c = shine[j];
        r = r * factor + (j === 2 ? c[0] * 0.37 : rim[0]) * a + e * c[0];
        g = g * factor + (j === 2 ? c[1] * 0.37 : rim[1]) * a + e * c[1];
        b = b * factor + (j === 2 ? c[2] * 0.37 : rim[2]) * a + e * c[2];
      }
      const at = (y * width + x) * 4;
      const vignette = 0.98 - 0.56 * sq(u - 0.5) - 0.73 * sq(y / height - 0.5);
      const noise = ((x * 77 + y * 17 + x * y * 9) & 15) * 0.15 - 1;
      pixels[at] = r * vignette + noise;
      pixels[at + 1] = g * vignette + noise;
      pixels[at + 2] = b * vignette + noise;
      pixels[at + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
}

export const Silk = ({ s }: { s: Stage }) => {
  const ref = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    if (ref.current) light(ref.current, s);
  }, [s]);
  return (
    <canvas
      width={width}
      height={height}
      ref={ref}
      style={{
        width: 1920,
        height: 1080,
        position: "absolute",
        left: s.w / 2 - 960,
        top: s.h / 2 - 540,
        transform: s.portrait ? "rotate(90deg)" : "none",
      }}
    />
  );
};
