import React from "react";
import { AbsoluteFill } from "remotion";
import {
  clamp,
  cursor,
  ease,
  glide,
  glass,
  gold,
  layer,
  Light,
  mint,
  mix,
  Pic,
  Place,
  Stage,
  Title,
} from "./stage";

type Region = [number, number, number, number];
type Take = {
  lines: string[];
  sub: string;
  file: string;
  crop: Region;
  focus?: Region;
  note?: string;
  reverse?: boolean;
  wide?: boolean;
  float?: [string, Region, number];
};
const desktop = "Desktop app";
const shots: Record<number, Take> = {
  2: {
    lines: ["Capture", "every screen"],
    sub: "Record on iOS and Android",
    note: desktop,
    file: "flows/capture-done",
    crop: [46, 60, 1140, 770],
    focus: [363, 63, 880, 736],
  },
  4: {
    lines: ["Make it yours"],
    sub: "Custom fonts, layers and color",
    file: "design/editor-color",
    crop: [12, 5, 1420, 820],
    focus: [328, 90, 1110, 705],
    wide: true,
  },
  9: {
    lines: ["Make a", "preview video"],
    sub: "Add music to a screen recording",
    file: "design/video/editor-timeline",
    crop: [330, 48, 810, 800],
    focus: [346, 118, 763, 710],
    reverse: true,
  },
  12: {
    lines: ["Edit together"],
    sub: "Live cursors and a second window",
    file: "more/together-canvas",
    crop: [0, 0, 1440, 840],
    focus: [300, 14, 868, 779],
    wide: true,
  },
  13: {
    lines: ["Keep every", "version"],
    sub: "Save locally, to Drive or GitHub",
    file: "more/versions",
    crop: [322, 0, 1118, 625],
    reverse: true,
    float: ["more/save-storage", [467, 268, 506, 361], 0.61],
  },
  14: {
    lines: ["Your icon", "in every size"],
    sub: "Preview light, dark and tinted icons",
    file: "@icon",
    crop: [182, 79, 1560, 1110],
    focus: [270, 175, 1020, 995],
  },
  15: {
    lines: ["One design, every device"],
    sub: "Export PNGs for phones, tablets and Mac",
    file: "@sizes",
    crop: [35, 40, 1850, 1177],
    focus: [431, 107, 1005, 1012],
    wide: true,
  },
  17: {
    lines: ["Ready for", "review?"],
    sub: "Check both stores' requirements",
    file: "@compliance",
    crop: [614, 107, 1120, 1120],
    focus: [615, 107, 1120, 1120],
    reverse: true,
  },
  18: {
    lines: ["Upload", "directly"],
    sub: "App Store Connect and Google Play",
    note: desktop,
    file: "flows/publish-done",
    crop: [386, 71, 668, 760],
    focus: [391, 104, 660, 739],
  },
  19: {
    lines: ["Publish a", "website"],
    sub: "Home, support and privacy pages",
    file: "flows/website-home",
    crop: [637, 127, 785, 755],
    focus: [638, 127, 774, 752],
    reverse: true,
  },
  20: {
    lines: ["Check your", "site's SEO"],
    sub: "Find fixes for search and speed",
    file: "@seo",
    crop: [438, 104, 1458, 960],
    focus: [404, 98, 1301, 926],
  },
  21: {
    lines: ["All your apps at a glance"],
    sub: "Downloads, revenue, ratings and crashes",
    note: "Desktop app · Sample data",
    file: "@today",
    crop: [580, 520, 2012, 1590],
    focus: [577, 1500, 2017, 1076],
    wide: true,
  },
  22: {
    lines: ["Did the new", "screens work?"],
    sub: "Compare conversion before and after",
    file: "growth/impact",
    crop: [264, 68, 1168, 729],
    focus: [263, 262, 1154, 555],
    note: "Desktop app · Sample data",
  },
  23: {
    lines: ["Find the", "right words"],
    sub: "Track keyword rank and difficulty",
    file: "@ranks",
    crop: [570, 802, 2860, 1510],
    focus: [1935, 818, 1490, 1349],
    reverse: true,
  },
  24: {
    lines: ["See what", "changed"],
    sub: "Compare competitors and get alerts",
    file: "growth/competitors",
    crop: [276, 76, 798, 797],
    focus: [286, 131, 771, 712],
  },
  25: {
    lines: ["Summarize reviews"],
    sub: "Let AI group requests and complaints",
    note: desktop,
    file: "growth/review-summary",
    crop: [263, 318, 1170, 582],
    focus: [270, 389, 1164, 518],
    wide: true,
  },
  26: {
    lines: ["Draft a reply"],
    sub: "Answer in the reviewer's language",
    note: desktop,
    file: "growth/reply",
    crop: [268, 313, 1160, 340],
    focus: [268, 313, 1160, 340],
    wide: true,
  },
  27: {
    lines: ["Share your", "designs"],
    sub: "Explore community projects",
    file: "more/discover",
    crop: [16, 74, 1342, 744],
    focus: [25, 134, 658, 625],
    reverse: true,
  },
};
const pathFor = (file: string) => (file.startsWith("@") ? "prism/" + file.slice(1) : "features2/" + file);
const dims = (file: string) =>
  file === "@today"
    ? [3320, 3360]
    : file === "@ranks"
      ? [3440, 2700]
      : file[0] === "@"
        ? [1920, 1260]
        : [1440, 900];

function Crop({ file, rect, w, h }: { file: string; rect: Region; w: number; h: number }) {
  const [fw, fh] = dims(file);
  const [x, y, rw, rh] = rect;
  const scale = Math.max(w / rw, h / rh);
  const dx = clamp((scale * (x + rw / 2) - w / 2) / (fw * scale - w || 1));
  const dy = clamp((scale * (y + rh / 2) - h / 2) / (fh * scale - h || 1));
  return (
    <Pic
      file={pathFor(file)}
      style={{
        position: "absolute",
        width: fw * scale,
        height: fh * scale,
        left: -(fw * scale - w) * dx,
        top: -(fh * scale - h) * dy,
      }}
    />
  );
}

export const Tools = ({ s }: { s: Stage }) => {
  const { t, bar, portrait: p } = s;
  const shot = shots[bar];
  const wide = shot.wide && !p;
  const side = shot.reverse ? -1 : 1;
  const x = p ? 514 : wide ? 960 : 960 + side * 405;
  const y = p ? (shot.note ? 1144 : 1107) : wide ? (shot.note ? 688 : 663) : 544;
  const a = glide(t / 0.265);
  const push = ease((t - 0.155) / 0.78);
  const [, , cw, ch] = shot.crop;
  const ratio = cw / ch;
  const w = p
    ? Math.min(875, 859 * ratio)
    : wide
      ? Math.min(bar === 25 ? 1355 : 1534, bar === 21 ? 1180 : 715 * ratio)
      : Math.min(927, 814 * ratio);
  const h =
    w /
    (p
      ? [20, 25, 26].includes(bar)
        ? ratio
        : Math.min(ratio, 1.22)
      : wide
        ? Math.max(1.78, ratio)
        : Math.min(1.53, ratio));
  const incoming = 1 - a;
  const target = shot.focus ?? shot.crop;
  const zoom = bar === 22 || bar === 23 ? ease((t - 0.22) / 0.42) : 0.05 + 0.8 * push;
  const pan = shot.crop.map((n, i) => mix(n, target[i], zoom)) as Region;
  if (p && bar === 2) {
    pan[0] = 354;
    pan[2] = 903;
  }
  if (p && bar === 23) {
    pan[0] = mix(598, 2637, zoom);
    pan[2] = mix(1840, 784, zoom);
    pan[3] = mix(1510, 960, zoom);
  }
  if (p && bar === 25) {
    pan[1] = 412;
    pan[3] = 480;
  }
  if (p && bar === 20) {
    pan[0] = 434;
    pan[2] = 1410;
  }
  let img = shot.file;
  if (bar === 2 && t < 0.53) img = t < 0.31 ? "flows/capture-live" : "flows/capture-progress";
  if (bar === 4 && t < 0.397) img = "design/quickstart-result";
  if (bar === 12 && t < 0.27) img = "more/panels";
  if (bar === 18 && t < 0.56) img = t < 0.19 ? "flows/publish-ready" : "flows/publish-uploading";
  if (bar === 19 && t > 0.55) img = t > 0.778 ? "flows/website-privacy" : "flows/website-support";
  if (bar === 26 && t < 0.394) img = "growth/reply-open";
  const lift = glide((t - 0.266) / 0.315);

  const rot = wide ? -0.7 + 1.55 * t : side * (-3.6 + 6.6 * t);
  const tilt = wide ? 4 - 6 * t : side * (-13 + 19 * t);
  const launch = bar === 2 || bar === 14 || bar === 21;
  const height = shot.note ? 426 : 418;
  return (
    <>
      <Place
        x={x}
        y={y}
        w={w}
        h={h}
        style={{
          opacity: Math.min(1, a * 3.4),
          transform: layer(
            rot + (launch ? 11 : -7) * incoming,
            tilt + side * 27 * incoming,
            1.005 + 0.03 * t + (launch ? 0.52 : -0.12) * incoming,
            side * incoming * (wide ? 0 : 172),
            incoming * (p || wide ? 208 : 45),
            -5 + 8 * t,
          ),
        }}
      >
        <AbsoluteFill style={{ ...glass, background: "#12141b", borderRadius: 26 }}>
          <Crop file={img} rect={pan} w={w} h={h} />
          {bar === 9 && (
            <Place
              x={w * (0.04 + 0.9 * t)}
              y={h * 0.839}
              w={4}
              h={h * 0.27}
              style={{ background: gold, boxShadow: "0 0 11px #ffbe51" }}
            >
              <Light x={2} y={4} color={gold} r={30} />
            </Place>
          )}
          {bar === 18 && t > 0.55 && (
            <Place
              x={w * 0.5}
              y={h * 0.87}
              w={w * 0.93}
              h={h * 0.116}
              style={{
                borderRadius: 12,
                border: "3px solid " + mint,
                opacity: Math.sin(Math.PI * clamp((t - 0.55) / 0.43)),
              }}
            />
          )}
          <AbsoluteFill
            style={{
              background:
                "linear-gradient(112deg,transparent " +
                (148 * t - 35) +
                "%,#deffff10 " +
                (148 * t - 23) +
                "%,transparent " +
                (148 * t - 3) +
                "%)",
              border: "2px solid #defaff3a",
              borderRadius: 26,
            }}
          />
        </AbsoluteFill>
        {bar === 22 && (
          <Place
            x={w * 0.5}
            y={h * 0.47}
            w={w * 0.95}
            h={(w * 0.95 * 58) / 316}
            style={{
              ...glass,
              opacity: lift,
              border: "2px solid #6aff9a78",
              transform: layer(-rot, 0, 0.51 + 0.61 * lift, 0, 124 * (1 - lift)),
            }}
          >
            <Crop
              file="growth/impact"
              rect={[280, 141, 316, 58]}
              w={w * 0.95}
              h={(w * 0.95 * 58) / 316}
            />
          </Place>
        )}
        {bar === 23 && !p && (
          <Place
            x={w * 0.692}
            y={h * 0.53}
            w={w * 0.466}
            h={(w * 0.466 * 900) / 760}
            style={{
              ...glass,
              opacity: lift,
              transform: layer(-rot, 0, 0.64 + 0.58 * lift, 0, 118 * (1 - lift)),
            }}
          >
            <Crop file="@ranks" rect={[2648, 834, 760, 900]} w={w * 0.466} h={(w * 0.466 * 900) / 760} />
          </Place>
        )}
        {bar === 26 && (
          <Place
            x={w * 0.5}
            y={h * 0.625}
            w={w * 0.94}
            h={(w * 0.94 * 113) / 1080}
            style={{
              ...glass,
              opacity: glide((t - 0.386) * 5),
              borderRadius: 13,
              transform: layer(-rot, 0, 0.7 + 0.385 * lift, 0, 45 * (1 - lift)),
              clipPath: "inset(-50px " + ((1 - glide((t - 0.38) * 2.5)) * 110 - 10) + "% -50px -10%)",
            }}
          >
            <Crop
              file="growth/reply"
              rect={[322, 450, 1080, 113]}
              w={w * 0.94}
              h={(w * 0.94 * 113) / 1080}
            />
          </Place>
        )}
        {bar === 12 && t > 0.25 && (
          <>
            {cursor(w * (0.42 + 0.21 * lift), h * (0.41 + 0.14 * t), ease((t - 0.47) * 4), gold, "Alex")}
            {cursor(w * (0.23 + 0.055 * Math.sin(t * 7)), h * (0.74 - 0.13 * t), 0, mint, "Maya")}
          </>
        )}
        {bar === 4 &&
          cursor(
            w * (0.56 + 0.346 * glide(t / 0.42)),
            h * (0.78 - 0.13 * glide(t / 0.42)),
            ease((t - 0.36) / 0.3),
          )}
        {bar === 14 && (
          <Place
            x={w * 0.23}
            y={h * 0.74}
            w={w * 0.29}
            h={w * 0.29}
            style={{
              ...glass,
              opacity: lift,
              borderRadius: "23%",
              transform: layer(
                -14 + 14 * t,
                12 * lift,
                0.45 + 0.6 * lift,
                -130 * (1 - lift),
                160 * (1 - lift),
              ),
            }}
          >
            <Pic file="prism/otter" />
          </Place>
        )}
        {shot.float && (
          <Place
            x={w * 0.46}
            y={h * 0.59}
            w={w * shot.float[2]}
            h={(w * shot.float[2] * shot.float[1][3]) / shot.float[1][2]}
            style={{
              ...glass,
              opacity: lift,
              transform: layer(-rot, 0, 0.62 + 0.42 * lift, 0, 130 * (1 - lift)),
            }}
          >
            <Crop
              file={shot.float[0]}
              rect={shot.float[1]}
              w={w * shot.float[2]}
              h={(w * shot.float[2] * shot.float[1][3]) / shot.float[1][2]}
            />
          </Place>
        )}
      </Place>
      <Title
        s={s}
        lines={
          p && bar === 15
            ? ["One design", "every device"]
            : p && bar === 21
              ? ["All your apps", "at a glance"]
              : shot.lines
        }
        sub={shot.sub}
        note={shot.note}
        x={p ? 512 : wide ? 960 : 960 - side * 521}
        y={p ? height : wide ? (shot.note ? 165 : 154) : 540}
        align={p || wide ? "center" : "left"}
        width={p ? 853 : wide ? 1550 : 701}
        size={p ? (shot.lines.length === 1 ? 138 : 146) : wide ? 113 : 155}
      />
    </>
  );
};

export const Social = ({ s }: { s: Stage }) => {
  const { portrait: p, t } = s;
  return (
    <>
      <Title s={s} lines={["Launch day", "artwork"]} sub="Store headers, social posts and banners" />
      <Place
        x={p ? 510 : 1360}
        y={p ? 1080 : 543}
        w={0}
        h={0}
        style={{ transform: layer(-7 + 11 * t, -14 + 22 * t, p ? 0.9 : 1) }}
      >
        {(
          [
            ["header/product-page-header", -134, -250, 699, 300],
            ["social/story", 282, 0, 410, 730],
            ["social/post", -247, 65, 432, 432],
            ["social/x-header", -26, 278, 718, 240],
          ] as const
        ).map(([file, x, y, w, h], i) => {
          const z = glide((t - 0.103 * i) / 0.34);
          return (
            <Place
              key={i}
              x={x}
              y={y}
              w={w}
              h={h}
              style={{
                ...glass,
                opacity: z,
                transform: layer(i * 3 - 5, 0, 0.7 + 0.3 * z, 0, 410 * (1 - z)),
              }}
            >
              <Pic file={"features2/more/" + file} />
            </Place>
          );
        })}
      </Place>
    </>
  );
};
