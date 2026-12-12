import React from "react";
import { AbsoluteFill, Audio, staticFile, useCurrentFrame, useVideoConfig } from "remotion";
import { Silk } from "./silk";
import { board, Cutout, Deck, Open, Panorama, Spin, Translate } from "./design";
import { Social, Tools } from "./shots";
import {
  clamp,
  ease,
  glide,
  glass,
  gold,
  hue,
  ink,
  layer,
  Light,
  LocalFonts,
  mint,
  mono,
  Pic,
  Place,
  sans,
  Stage,
  Title,
} from "./stage";

export const PRISM_FPS = 60;
export const PRISM_LENGTH = 64 * PRISM_FPS;

function Agent({ s }: { s: Stage }) {
  const { t, portrait: p, bar } = s;
  const code = bar === 11;
  const a = glide(t / 0.26);
  const x = p ? 514 : 960,
    y = p ? 1061 : 624;
  const w = p ? 810 : 1160,
    h = code ? (p ? 506 : 440) : p ? 383 : 259;
  const prompt = code ? "osg fill --screenshots ./shots" : "Make a set for my habit tracker";
  const run = glide((t - 0.495) / 0.33);
  return (
    <>
      <Title
        s={s}
        lines={code ? ["Automate it"] : p ? ["Ask your", "AI agent"] : ["Ask your AI agent"]}
        sub={code ? "CLI and MCP tools" : "Claude Code and Codex on desktop"}
        width={p ? 843 : 1450}
        size={p ? 132 : 144}
        x={p ? 512 : 960}
        y={p ? 434 : 210}
        align="center"
      />
      <Place
        x={x}
        y={y}
        w={w}
        h={h}
        style={{
          ...glass,
          background: "linear-gradient(125deg,#203038,#0b141a 75%)",
          border: "2px solid #ffffff3a",
          color: ink,
          fontFamily: code ? mono : sans,
          transform: layer(
            -2.2 + 3.4 * t,
            9 - 17 * t,
            1 + 0.33 * (1 - a),
            0,
            (1 - a) * 224 - (code ? 0 : 75 * run),
          ),
        }}
      >
        <div
          style={{
            position: "absolute",
            left: 52,
            top: 44,
            fontSize: 32,
            color: mint,
            display: "flex",
            alignItems: "center",
            gap: 14,
          }}
        >
          {code ? (
            <>
              {[gold, mint, ink].map((c) => (
                <div key={c} style={{ background: c, width: 18, height: 18, borderRadius: 18 }} />
              ))}
            </>
          ) : (
            <>
              <Pic file="logo.svg" style={{ width: 48, height: 48 }} />
              Agent
            </>
          )}
        </div>
        <div
          style={{
            position: "absolute",
            left: 52,
            right: 44,
            top: 120,
            fontSize: code ? (p ? 32 : 48) : p ? 54 : 58,
            lineHeight: 1.31,
            fontWeight: 550,
          }}
        >
          {code && <span style={{ color: mint }}>$ </span>}
          {prompt.slice(0, Math.floor(clamp(t / 0.46) * prompt.length))}
          <span style={{ color: gold, opacity: t < 0.53 ? 1 : 0 }}>|</span>
          {code && (
            <div style={{ opacity: run, marginTop: 10 }}>
              <span style={{ color: mint }}>$ </span>osg render
            </div>
          )}
        </div>
      </Place>
      {code ? (
        <Place x={x} y={y + 119} w={w - 106} h={7} style={{ background: "#ffffff18" }}>
          <div
            style={{
              width: 100 * ease((t - 0.54) / 0.38) + "%",
              height: 7,
              background: mint,
              boxShadow: "0 0 24px " + mint,
            }}
          />
        </Place>
      ) : (
        [1, 2, 3, 4, 5].map((n) => {
          const lift = glide((t - 0.405 - 0.046 * n) / 0.28);
          return (
            <Place
              key={n}
              x={x + (n - 3) * (p ? 146 : 187)}
              y={y + (p ? 274 : 192) + 180 * (1 - lift)}
              w={p ? 146 : 161}
              h={p ? 317 : 350}
              style={{
                ...glass,
                borderRadius: 15,
                opacity: lift,
                transform: layer(4 * (n - 3), 0, 0.62 + 0.38 * lift),
              }}
            >
              <Pic file={board(n)} />
            </Place>
          );
        })
      )}
    </>
  );
}

function End({ s }: { s: Stage }) {
  const { sec, w, h, portrait: p } = s;
  const t = (sec - 60) / 4;
  const a = glide(t / 0.233);
  const reveal = glide((t - 0.08) / 0.25);
  const cta = glide((t - 0.234) / 0.15);
  const x = p ? 513 : 960;
  const y = p ? 878 : h / 2;
  const size = p ? 264 : 198;
  return (
    <>
      <AbsoluteFill
        style={{ background: "radial-gradient(ellipse at center, #020b15b5, transparent 82%)" }}
      />
      <Place
        x={x + (p ? 0 : -599 * reveal)}
        y={y - (p ? 353 : 83) * reveal}
        w={size}
        h={size}
        style={{
          borderRadius: "23%",
          boxShadow: "0 32px 80px #011512,0 0 122px #7af9ce66",
          transform: layer(-24 * (1 - a), -80 * (1 - a), 1 + 1.6 * (1 - a) + 0.04 * Math.sin(t * 7)),
        }}
      >
        <Pic file="logo.svg" />
      </Place>
      <div style={{ opacity: reveal }}>
        <Title
          s={{ ...s, t: clamp((t - 0.075) * 2) }}
          lines={p ? ["Open Screenshot", "Generator"] : ["Open Screenshot Generator"]}
          size={p ? 148 : 122}
          width={p ? 861 : 1134}
          x={p ? x : 1091}
          y={p ? y + 7 : y - 79}
          align="center"
        />
      </div>
      <Place
        x={x}
        y={y + (p ? 272 : 129)}
        w={p ? 910 : 1510}
        h={132}
        style={{ textAlign: "center", opacity: cta, transform: "translateY(" + 38 * (1 - cta) + "px)" }}
      >
        <div style={{ font: "700 " + (p ? 82 : 78) + "px " + sans, color: gold, letterSpacing: -2 }}>
          openscrgen.app
        </div>
        <div style={{ font: "500 " + (p ? 43 : 46) + "px " + sans, color: ink, marginTop: 18 }}>
          Web &nbsp;·&nbsp; Mac &nbsp;·&nbsp; Windows &nbsp;·&nbsp; Linux
        </div>
      </Place>
    </>
  );
}

function Shot({ s }: { s: Stage }) {
  const { bar, portrait: p } = s;
  if (bar < 2) return <Open s={s} />;
  if (bar >= 30) return <End s={s} />;
  if (bar === 3 || bar >= 28)
    return (
      <>
        <Deck s={s} finish={bar >= 28} />
        <Title
          s={s}
          lines={
            bar === 3 ? ["150+ templates"] : bar === 28 ? ["Free and", "open source"] : ["No watermark"]
          }
          sub={
            bar === 3
              ? "Match designs on your device"
              : bar === 28
                ? "Start without an account"
                : "Export as often as you like"
          }
          size={p ? 148 : 185}
          width={p ? 876 : 1480}
          align="center"
          x={p ? 516 : 960}
          y={s.h / 2}
        />
      </>
    );
  if (bar === 5) return <Spin s={s} />;
  if (bar === 6) return <Panorama s={s} />;
  if (bar === 7) return <Cutout s={s} />;
  if (bar === 8) return <Translate s={s} />;
  if (bar === 10 || bar === 11) return <Agent s={s} />;
  if (bar === 16) return <Social s={s} />;
  return <Tools s={s} />;
}

export const Prism: React.FC = () => {
  const { width: w, height: h, fps } = useVideoConfig();
  const sec = useCurrentFrame() / fps;
  const bar = Math.floor(sec / 2),
    t = sec / 2 - bar;
  const s: Stage = { sec, w, h, portrait: h > w, t, bar, accent: hue(bar) };
  const strong = [1, 5, 8, 10, 15, 18, 21, 28, 30].includes(bar);
  const flare = strong ? 1 - ease(t / 0.125) : 0;
  const tail = bar < 30 && bar !== 0 ? ease((t - 0.918) / 0.09) : 0;
  return (
    <AbsoluteFill style={{ background: "#010608", overflow: "hidden" }}>
      <Audio src={staticFile("prism/score.m4a")} />
      <LocalFonts>
        <AbsoluteFill
          style={{ opacity: (1 - ease((sec - 63.57) / 0.43)) * (0.72 + 0.28 * glide(sec / 0.25)) }}
        >
          <Silk s={s} />
          <AbsoluteFill
            style={{ opacity: 1 - tail * 0.52, transform: "scale(" + (1 + 0.059 * tail) + ")" }}
          >
            <Shot s={s} />
          </AbsoluteFill>
          {flare > 0 && (
            <AbsoluteFill
              style={{
                opacity: flare,
                background: "radial-gradient(ellipse at center, #ffffffab, " + s.accent + "26)",
              }}
            >
              <Light x={w / 2} y={h / 2} r={190 + 420 * flare} color={s.accent} />
            </AbsoluteFill>
          )}
        </AbsoluteFill>
      </LocalFonts>
    </AbsoluteFill>
  );
};
