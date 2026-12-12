import React, { type CSSProperties, type ReactNode, useEffect, useState } from "react";
import { AbsoluteFill, Img, continueRender, delayRender, staticFile } from "remotion";

export const clamp = (x: number) => Math.min(1, Math.max(0, x));
export const ease = (x: number) => {
  const t = clamp(x);
  return t * t * (3 - 2 * t);
};
export const glide = (x: number) => 1 - (1 - clamp(x)) ** 4;
export const mix = (x: number, y: number, t: number) => x + (y - x) * t;
export const ink = "#fff9ef";
export const mint = "#8fffea";
export const gold = "#ffca78";
export const head = "PrismDisplay";
export const sans = "PrismBody";
export const mono = "PrismCode";
const faces = [
  [head, "big-shoulders-display"],
  [sans, "atkinson-hyperlegible-next"],
  [mono, "atkinson-hyperlegible-mono"],
];
let fonts: Promise<unknown> | undefined;
export const LocalFonts: React.FC<{ children: ReactNode }> = ({ children }) => {
  const [handle] = useState(() => delayRender("Loading the three local typefaces"));
  const [ready, set] = useState(false);
  useEffect(() => {
    fonts ??= Promise.all(
      faces.map(async ([name, file]) => {
        const face = new FontFace(
          name,
          "url(" + staticFile("prism/" + file + "-latin-wght-normal.woff2") + ")",
          { weight: "100 900" },
        );
        (document.fonts as FontFaceSet & { add: (f: FontFace) => void }).add(await face.load());
      }),
    );
    fonts.then(() => {
      set(true);
      continueRender(handle);
    });
  }, [handle]);
  return ready ? <>{children}</> : null;
};

type Box = {
  x: number;
  y: number;
  w: number;
  h: number;
  style?: JSX.IntrinsicElements["div"]["style"];
  children?: ReactNode;
};
export const Place = ({ x, y, w, h, style, children }: Box) => (
  <div style={{ position: "absolute", left: x - w / 2, top: y - h / 2, width: w, height: h, ...style }}>
    {children}
  </div>
);
export const photo = (file: string) => staticFile(file.includes(".") ? file : file + ".png");
export const Pic = ({ file, style }: { file: string; style?: CSSProperties }) => (
  <Img
    src={photo(file)}
    style={{ width: "100%", height: "100%", objectFit: "cover", display: "block", ...style }}
  />
);
export const shadow = "0 35px 52px -16px #000b,0 6px 10px #0006";
export const glass = {
  overflow: "hidden",
  borderRadius: 28,
  boxShadow: shadow,
  outline: "1px solid #e8ffff54",
  outlineOffset: -1,
} satisfies CSSProperties;
export const layer = (tilt: number, yaw: number, zoom = 1, tx = 0, ty = 0, pitch = 0) =>
  "perspective(2400px) translate(" +
  tx +
  "px," +
  ty +
  "px) rotateZ(" +
  tilt +
  "deg) rotateY(" +
  yaw +
  "deg) rotateX(" +
  pitch +
  "deg) scale(" +
  zoom +
  ")";

export type Stage = {
  bar: number;
  t: number;
  sec: number;
  portrait: boolean;
  w: number;
  h: number;
  accent: string;
};
export const hue = (bar: number) =>
  bar < 5
    ? mint
    : bar < 10
      ? "#bdb3ff"
      : bar < 15
        ? "#8feeff"
        : bar < 21
          ? gold
          : bar < 28
            ? "#b8baff"
            : mint;
export const Light = ({
  x,
  y,
  r = 50,
  color = ink,
}: {
  x: number;
  y: number;
  r?: number;
  color?: string;
}) => (
  <Place
    x={x}
    y={y}
    w={2 * r}
    h={2 * r}
    style={{
      background:
        "radial-gradient(closest-side,white," + color + "ae 6%," + color + "33 32%,transparent)",
    }}
  >
    {[0, 90].map((a, i) => (
      <Place
        key={a}
        x={r}
        y={r}
        w={r * (i ? 0.7 : 3)}
        h={r * 0.04 + 1}
        style={{
          transform: "rotate(" + a + "deg)",
          background: "linear-gradient(90deg, transparent, white, transparent)",
        }}
      />
    ))}
  </Place>
);

let ctx: CanvasRenderingContext2D | null;
export const fit = (text: string, width: number, max: number, family = head, weight = 870) => {
  ctx ||= document.createElement("canvas").getContext("2d");
  if (!ctx) return max;
  ctx.font = weight + " 100px " + family;
  return Math.min(max, (width * 100) / ctx.measureText(text).width);
};
type TitleProps = {
  s: Stage;
  lines: string[];
  sub?: string;
  note?: string;
  x?: number;
  y?: number;
  width?: number;
  size?: number;
  align?: "left" | "center";
  opacity?: number;
};
export const Title = ({ s, lines, sub, note, x, y, width, size, align, opacity = 1 }: TitleProps) => {
  const p = s.portrait,
    t = s.t;
  const w = width ?? (p ? 860 : 760),
    center = (align ?? (p ? "center" : "left")) === "center";
  const label = lines.map((a) => a.toUpperCase());
  const fs = Math.min(...label.map((a) => fit(a, w, size ?? (p ? 148 : 164))));
  const subsize = sub ? fit(sub, w, p ? 50 : 46, sans, 520) : 0;
  const lead = fs * 0.984;
  const h = lead * lines.length + (sub ? subsize * 1.24 + 26 : 0) + (note ? 58 : 0);
  const a = glide((t - 0.05) / 0.21);
  const enter = glide((t + 0.005) / 0.24);
  return (
    <Place
      w={w}
      h={h}
      x={x ?? (p ? 515 : 480)}
      y={y ?? (p ? 448 : 540)}
      style={{
        textAlign: center ? "center" : "left",
        opacity,
        transform: "translateY(" + (22 * (1 - enter) - 8 * t) + "px)",
        color: ink,
        whiteSpace: "nowrap",
      }}
    >
      <AbsoluteFill
        style={{
          background: "radial-gradient(ellipse at center,#01071191 3%,#01071158 44%,transparent 73%)",
          transform: "scale(1.69,1.56)",
          opacity: enter,
        }}
      />
      {note && (
        <div
          style={{
            position: "relative",
            color: s.accent,
            height: 58,
            fontFamily: mono,
            fontWeight: 650,
            fontSize: 26,
            letterSpacing: 2.4,
            opacity: enter,
          }}
        >
          {note.toUpperCase()}
        </div>
      )}
      {label.map((line, i) => {
        const on = glide((t - i * 0.023 + 0.014) / 0.235);
        const gradient = label.length === 1 || i === label.length - 1;
        return (
          <div
            key={line}
            style={{ position: "relative", height: lead + 6, marginBottom: -6, overflow: "hidden" }}
          >
            <div
              style={{
                fontFamily: head,
                fontWeight: 870,
                fontSize: fs,
                lineHeight: lead + "px",
                transform: "translateY(" + 97 * (1 - on) + "%)",
                opacity: Math.min(1, on * 1.6),
                background: gradient
                  ? "linear-gradient(110deg," + ink + " -20%," + s.accent + " 77%)"
                  : ink,
                WebkitBackgroundClip: "text",
                color: "transparent",
              }}
            >
              {line}
            </div>
          </div>
        );
      })}
      {sub && (
        <div
          style={{
            marginTop: 26,
            opacity: a,
            fontSize: subsize,
            lineHeight: 1.13,
            fontFamily: sans,
            fontWeight: 520,
            transform: "translateY(" + (1 - a) * 23 + "px)",
          }}
        >
          {sub}
        </div>
      )}
    </Place>
  );
};

export const Handles = ({ w, h, color = gold }: { w: number; h: number; color?: string }) => (
  <AbsoluteFill style={{ outline: "2px solid " + color }}>
    {[0, w].flatMap((x) =>
      [0, h].map((y) => (
        <Place
          key={x + "-" + y}
          x={x}
          y={y}
          w={19}
          h={19}
          style={{ borderRadius: 4, background: color, boxShadow: "0 0 16px " + color + "99" }}
        />
      )),
    )}
  </AbsoluteFill>
);
export const cursor = (x: number, y: number, press: number, color = ink, name?: string) => (
  <Place
    x={x + 24}
    y={y + 30}
    w={48}
    h={60}
    style={{ transform: "scale(" + (1 - 0.16 * Math.sin(press * Math.PI)) + ")", transformOrigin: "0 0" }}
  >
    <svg viewBox="0 0 48 60" width="48" height="60" style={{ filter: "drop-shadow(0 4px 4px #0008)" }}>
      <path
        d="M3 3 L43 33 L25 34 L16 52Z"
        fill={color}
        stroke="#111522"
        strokeWidth="3"
        strokeLinejoin="round"
      />
    </svg>
    {name && (
      <div
        style={{
          position: "absolute",
          left: 26,
          top: 43,
          background: color,
          color: "#07131d",
          font: "700 28px " + sans,
          padding: "5px 16px",
          borderRadius: "2px 20px 20px",
        }}
      >
        {name}
      </div>
    )}
    {press > 0 && press < 1 && (
      <Place
        x={0}
        y={0}
        w={132 * press}
        h={132 * press}
        style={{ borderRadius: "100%", border: "4px solid " + color, opacity: 1 - press }}
      />
    )}
  </Place>
);
