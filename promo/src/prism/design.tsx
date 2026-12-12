import React from "react";
import { AbsoluteFill } from "remotion";
import {
  cursor,
  ease,
  glide,
  gold,
  Handles,
  ink,
  layer,
  Light,
  mint,
  mix,
  sans,
  Pic,
  Place,
  shadow,
  Stage,
  Title,
} from "./stage";

export const board = (i: number, locale = "en") => "features2/juniper-set/" + locale + "/b" + i;
const aspect = 2622 / 1206;
const gallery = [
  "inquira",
  "beauty-glam",
  "coinly-crypto",
  "breathora-breathing",
  "nexmind",
  "budgetly-finance",
  "lingua-learn",
  "nookly-focus",
  "plannio-student",
  "luxe-glow",
  "trackio-fitness",
  "kicksy-sneakers",
];
export const Deck = ({ s, finish = false }: { s: Stage; finish?: boolean }) => {
  const { portrait: p, t, w, h, sec } = s;
  const step = p ? 1050 : 1400;
  const rh = step / 3 + 30;
  return (
    <AbsoluteFill style={{ overflow: "hidden" }}>
      <Place
        x={w / 2}
        y={h / 2}
        w={1}
        h={1}
        style={{
          opacity: finish ? 0.84 : 1,
          transform: layer(
            finish ? -11 + t * 7 : 7 - 6 * t,
            finish ? -12 : 14,
            (p ? 0.95 : 1.04) + 0.35 * (1 - glide(t * 3)),
            0,
            0,
            -8,
          ),
        }}
      >
        {Array.from({ length: p ? 7 : 5 }, (_, i) => i - (p ? 3 : 2)).map((i) => (
          <React.Fragment key={i}>
            {[-1, 0, 1].map((j) => {
              const u = (i % 2 === 0 ? 1 : -1) * (sec * 0.095 + i * 0.38) + 21.5;
              const pos = (u % 1) - 0.5;
              return (
                <Place
                  key={j}
                  x={(j + pos) * step}
                  y={rh * i}
                  w={step - 22}
                  h={rh - 30}
                  style={{ overflow: "hidden", borderRadius: 32, boxShadow: shadow }}
                >
                  <Pic file={"vs/wall/" + gallery[(i * 3 + j + 51 - Math.floor(u)) % gallery.length]} />
                </Place>
              );
            })}
          </React.Fragment>
        ))}
      </Place>
      <AbsoluteFill
        style={{
          background:
            "linear-gradient(180deg,#04081755,transparent 11%,#010610ed 43%,#010610ed 58%,transparent 89%,#04081755)",
        }}
      />
    </AbsoluteFill>
  );
};

export const Open = ({ s }: { s: Stage }) => {
  const { sec, w, h, portrait: p, t } = s;
  const land = glide(sec / 0.8),
    open = glide((sec - 1.83) / 0.61),
    fan = glide((sec - 1.98) / 0.78);
  const raise = ease((sec - 1.58) / 0.44);
  const cx = mix(p ? 512 : 1390, p ? 514 : 960, open);
  const cy = mix(p ? 1152 : 533, p ? 1107 : 626, open);
  const size = mix(p ? 396 : 393, p ? 343 : 339, open);
  const tilt = mix(-22 + 32 * land - 6 * sec, -4 + 3 * t, open);
  const zoom = 1 + 1.94 * (1 - land) + 0.19 * Math.sin(Math.PI * raise) - 0.035 * t;
  const cover = ease((sec - 1.9) / 0.24);
  const late = ease((sec - 3.78) / 0.25);
  return (
    <>
      {sec < 2 && (
        <Title
          s={s}
          lines={["Your app", "screenshots"]}
          size={p ? 159 : 167}
          y={p ? 450 : 540}
          opacity={1 - raise}
        />
      )}
      {sec < 2 && (
        <Place
          x={p ? 512 : 479}
          y={p ? 646 : 749}
          w={p ? 890 : 745}
          h={62}
          style={{
            opacity: glide((sec - 0.27) * 2.5) * (1 - raise),
            display: "flex",
            alignItems: "center",
            justifyContent: p ? "center" : "flex-start",
            gap: 18,
            font: "580 44px " + sans,
            color: ink,
          }}
        >
          <Pic file="logo.svg" style={{ width: 60, height: 60 }} />
          Open Screenshot Generator
        </Place>
      )}
      {sec >= 2 && (
        <Title
          s={s}
          lines={p ? ["Ready for", "the store"] : ["Ready for the store"]}
          x={p ? 515 : 960}
          y={p ? 424 : 135}
          align="center"
          size={p ? 150 : 143}
          width={p ? 863 : 1420}
        />
      )}
      <Place
        x={cx}
        y={cy}
        w={0}
        h={0}
        style={{
          transform: layer(
            tilt,
            -32 * (1 - land) + 14 * (1 - open) - 6 * open,
            zoom + late * 0.29,
            0,
            late * 104,
            15 * (1 - land),
          ),
        }}
      >
        {[-2, 2, -1, 1, 0].map((i) => {
          if (i !== 0 && !open) return null;
          const split = glide((sec - 1.93 - 0.042 * Math.abs(i)) / 0.73);
          const j = (i + 5) % 5;
          const b = [1, 4, 3, 2, 5][j];
          const rise = (p ? 120 : 36) * Math.abs(i) * split;
          return (
            <Place
              key={i}
              x={i * size * (p ? 0.555 : 1.015) * split}
              y={rise - (p ? 88 : 21) * fan}
              w={size}
              h={size * aspect}
              style={{
                transform: layer(
                  i * (p ? 11 : 4) * split,
                  i * (p ? -14 : -7) * split,
                  1 - Math.abs(i) * (p ? 0.067 : 0.049) * split,
                ),
                opacity: i === 0 ? 1 : open,
              }}
            >
              <AbsoluteFill
                style={{
                  boxShadow: shadow,
                  borderRadius: mix(48, 22, open),
                  overflow: "hidden",
                  background: "#0a1416",
                }}
              >
                {i === 0 && <Pic file="juniper/en/today" />}
                <Pic
                  file={board(b)}
                  style={{
                    position: "absolute",
                    inset: 0,
                    clipPath: "inset(" + 100 * (1 - cover) + "% 0 0 0)",
                  }}
                />
                {i === 0 && cover > 0 && cover < 1 && (
                  <Place
                    x={size / 2}
                    y={(1 - cover) * size * aspect}
                    w={size}
                    h={5}
                    style={{ background: ink, boxShadow: "0 0 32px 15px " + mint }}
                  />
                )}
              </AbsoluteFill>
              {i === 0 && sec < 2.32 && (
                <Place
                  x={size / 2}
                  y={(size * aspect) / 2}
                  w={size + 32}
                  h={size * aspect + 32}
                  style={{ opacity: glide(sec * 4) * (1 - glide((sec - 1.98) * 3)) }}
                >
                  <Handles w={size + 32} h={size * aspect + 32} />
                </Place>
              )}
            </Place>
          );
        })}
      </Place>
      {sec < 2.2 && (
        <div style={{ opacity: glide((sec - 0.65) * 4) * (1 - open) }}>
          {cursor(
            cx + size / 2 + 278 * (1 - glide((sec - 0.67) / 0.91)),
            cy - size * 0.7 + 160 * (1 - glide((sec - 0.67) / 0.91)),
            ease((sec - 1.55) / 0.4),
          )}
        </div>
      )}
    </>
  );
};

export const Spin = ({ s }: { s: Stage }) => {
  const { t, portrait: p } = s;
  const idx = Math.min(47, Math.floor(t * 48));
  const f = "features2/design/studio3d/";
  const y = p ? 1140 : 548,
    x = p ? 512 : 1360;
  const a = glide(t / 0.37);
  const width = (p ? 995 : 1100) + 850 * (1 - a);
  return (
    <>
      <Place
        x={x}
        y={y}
        w={width}
        h={width}
        style={{
          transform: layer(-14 + 23 * t, 0, 1),
          maskImage: "radial-gradient(ellipse 29% 56% at 50% 50%, #000 81%, transparent 98%)",
        }}
      >
        <Pic file={f + "turn-" + String(idx).padStart(2, "0")} />
      </Place>
      <Title
        s={s}
        lines={["Turn it", "in 3D"]}
        sub="iPhone, Pixel and foldable phones"
        size={p ? 135 : 176}
      />
      <Place
        x={p ? 508 : 325}
        y={p ? 648 : 813}
        w={390}
        h={5}
        style={{ background: "#ffffff35", opacity: a }}
      >
        {Array.from({ length: 25 }, (_, i) => (
          <Place key={i} x={(i * 390) / 24} y={0} w={2} h={i % 4 ? 10 : 21} style={{ background: ink }} />
        ))}
        <Place
          x={195 - 190 * Math.cos(t * 2 * Math.PI)}
          y={1}
          w={18}
          h={38}
          style={{ background: s.accent, boxShadow: "0 0 16px " + s.accent, borderRadius: 5 }}
        />
      </Place>
    </>
  );
};

export const Panorama = ({ s }: { s: Stage }) => {
  const { t, portrait: p } = s;
  const a = glide(t / 0.58),
    gap = ease((t - 0.53) / 0.22);
  const z = (p ? 289 : 325) * (1 + 1.7 * (1 - a));
  return (
    <>
      <Place
        x={(p ? 518 : 960) + 0.52 * z * (1 - a)}
        y={p ? 1100 : 661}
        w={0}
        h={0}
        style={{ transform: layer(9 * (1 - a) - 2 * t, 24 * (1 - a), 1) }}
      >
        {[-1, 0, 1].map((i) => (
          <Place
            key={i}
            x={i * (z + gap * 22)}
            y={0}
            w={z + 0.7}
            h={z * aspect}
            style={{
              borderRadius: gap * 20,
              overflow: "hidden",
              boxShadow: gap > 0.05 ? shadow : undefined,
            }}
          >
            <Pic file={"features2/design/panorama/b" + (i + 2)} />
          </Place>
        ))}
      </Place>
      <Title
        s={s}
        lines={p ? ["One picture", "across all three"] : ["One picture across all three"]}
        size={p ? 120 : 128}
        y={p ? 437 : 152}
        align="center"
        x={p ? 511 : 960}
        width={p ? 853 : 1630}
      />
    </>
  );
};

export const Cutout = ({ s }: { s: Stage }) => {
  const { t, portrait: p } = s;
  const a = glide(t / 0.23),
    wipe = ease((t - 0.15) / 0.47);
  const x = p ? 510 : 1374,
    y = p ? 1085 : 540;
  return (
    <>
      <Place
        x={x}
        y={y}
        w={704}
        h={704}
        style={{ transform: layer(-8 + 12 * t, 14 - 23 * t, 1 + 0.46 * (1 - a)) }}
      >
        <AbsoluteFill
          style={{
            overflow: "hidden",
            borderRadius: 42,
            clipPath: "inset(0 0 0 " + 100 * wipe + "%)",
            background: "radial-gradient(circle at 54% 37%,#fff5b4,#e3a244)",
          }}
        />
        {["sunglasses-amber", "perfume", "earbuds"].map((item, i) => {
          const float = glide((t - 0.36 - i * 0.055) * 3.9);
          const side = i === 0 ? -1 : 1;
          return (
            <Place
              key={item}
              x={352 + side * (i === 0 ? 245 : 252) * float}
              y={350 + (i === 0 ? -213 : i === 1 ? 184 : -222) * float}
              w={i === 0 ? 283 : 228}
              h={250}
              style={{ opacity: float, transform: layer(32 * float * side, 10, 0.7 + 0.3 * float) }}
            >
              <Pic file={"rack/cutout-" + item} style={{ objectFit: "contain" }} />
            </Place>
          );
        })}
        <Place
          x={350 - 58 * wipe}
          y={362 + 46 * wipe}
          w={610}
          h={550}
          style={{ transform: layer(-21 * wipe, 0, 1 - 0.08 * wipe) }}
        >
          <Pic file="rack/cutout-cap" style={{ objectFit: "contain" }} />
        </Place>
        {wipe > 0 && wipe < 1 && (
          <Place
            x={704 * wipe}
            y={352}
            w={4}
            h={704}
            style={{ background: ink, boxShadow: "0 0 30px 6px " + mint }}
          >
            <Light x={2} y={350} r={90} />
          </Place>
        )}
      </Place>
      <Title s={s} lines={["Remove the", "background"]} sub="Save cutouts in your library" />
    </>
  );
};

export const Translate = ({ s }: { s: Stage }) => {
  const { portrait: p, t } = s;
  return (
    <>
      <Title
        s={s}
        lines={p ? ["57 language", "options"] : ["57 language options"]}
        sub="Translate captions and swap screens"
        width={p ? 882 : 1500}
        x={p ? 516 : 960}
        y={p ? 430 : 178}
        align="center"
        size={p ? 131 : 126}
      />
      <Place
        x={p ? 515 : 960}
        y={p ? 1104 : 686}
        w={0}
        h={0}
        style={{ transform: layer(0, 10 - 16 * t, 1) }}
      >
        {["en", "de", "ja", "ar"].map((lang, i) => {
          const z = glide((t - i * 0.077) / 0.28);
          const w = p ? 313 : 290;
          return (
            <Place
              key={lang}
              x={(i - 1.5) * (p ? 188 : 343)}
              y={(i === 0 || i === 3 ? 1 : -1) * (p ? 38 : 14) + 466 * (1 - z)}
              w={w}
              h={w * aspect}
              style={{
                boxShadow: shadow,
                borderRadius: 20,
                overflow: "hidden",
                opacity: z,
                transform: layer((i - 1.5) * (p ? 9 : 4), -12 + 16 * t, 0.84 + 0.16 * z),
              }}
            >
              <Pic file={board(1, lang)} />
            </Place>
          );
        })}
      </Place>
    </>
  );
};
