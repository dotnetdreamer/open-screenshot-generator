import React from "react";
import { AbsoluteFill, useVideoConfig } from "remotion";
import { board } from "./design";
import { Silk } from "./silk";
import {
  glass,
  gold,
  Handles,
  ink,
  layer,
  Light,
  LocalFonts,
  mint,
  Pic,
  Place,
  sans,
  Title,
} from "./stage";

export const Cover = () => {
  const { width: w, height: h } = useVideoConfig();
  const p = h > w;
  const s = { w, h, portrait: p, t: 0.66, bar: 1, sec: 3.32, accent: mint };
  const cx = p ? w / 2 : 479;
  const cy = p ? 568 : 516;
  const bw = p ? 329 : 353;
  const bh = (bw * 2622) / 1206;
  return (
    <AbsoluteFill style={{ background: "#061419", overflow: "hidden" }}>
      <LocalFonts>
        <Silk s={s} />
        <Place
          x={cx}
          y={cy - (p ? 257 : 270)}
          w={p ? 136 : 124}
          h={p ? 136 : 124}
          style={{ boxShadow: "0 20px 72px #7dffe63b", borderRadius: "22%" }}
        >
          <Pic file="logo.svg" />
        </Place>
        <Title
          s={s}
          align="center"
          x={cx}
          y={cy}
          lines={["Open Screenshot", "Generator"]}
          size={157}
          width={p ? 929 : 808}
        />
        <Place
          x={cx}
          y={cy + 197}
          w={875}
          h={73}
          style={{ textAlign: "center", font: "580 53px " + sans, color: ink }}
        >
          App Store &nbsp;<span style={{ color: gold }}>·</span>&nbsp; Google Play
        </Place>
        <Place
          x={p ? 540 : 1413}
          y={p ? 1255 : 547}
          w={0}
          h={0}
          style={{ transform: layer(p ? -4 : -5, p ? 0 : -11) }}
        >
          {[-1, 1, 0].map((i) => (
            <Place
              key={i}
              x={i * bw * 0.707}
              y={Math.abs(i) * 52}
              w={bw}
              h={bh}
              style={{ transform: layer(i * 13, -11 * i, i ? 0.906 : 1) }}
            >
              <AbsoluteFill style={{ ...glass, background: "#092727" }}>
                <Pic file={board(i === -1 ? 2 : i === 1 ? 5 : 1)} />
              </AbsoluteFill>
              {i === 0 && (
                <Place x={bw / 2} y={bh / 2} w={bw + 23} h={bh + 23}>
                  <Handles w={bw + 23} h={bh + 23} />
                  <Light x={bw + 23} y={0} r={53} color={gold} />
                </Place>
              )}
            </Place>
          ))}
        </Place>
        {p && (
          <Place
            x={540}
            y={1768}
            w={920}
            h={82}
            style={{ font: "650 62px " + sans, color: mint, textAlign: "center" }}
          >
            openscrgen.app
          </Place>
        )}
      </LocalFonts>
    </AbsoluteFill>
  );
};
