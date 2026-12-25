"use client";
import type React from 'react';
import type { DeviceType } from '@/types/artboard';
import { getDeviceDescriptor } from '@/lib/deviceRegistry';
import { displayInsetsOf, displayRadiiOf, flatFaceOf, measuredModelFor } from '@/lib/device3dModels';
import { cutoutPolygons } from '@/lib/device3dGeometry';
import { hexToRgb, rgbToHex } from '@/lib/graphics/color';

// The flat (non-3D) device frame's own chrome: outer corner radius, body
// colour, and the notch / Dynamic Island / punch-hole JSX. Shared by
// DeviceFrameElement (screenshot inside the screen) and VideoDeviceElement
// (screen recording inside the screen) so a bezel or cutout fix lands in ONE
// place and both element types stay identical.
//
// Sizes derive from the element's EFFECTIVE width (size * scale), matching how
// DraggableElement renders the wrapper. Cutouts are anchored inside the screen
// (percentages + aspect-ratio), so they stay glued to its top edge at any size
// or aspect ratio, and they read --notch-bg / --frame-bg from the frame style
// below so per-element colour overrides work without prop drilling.

export interface FlatDeviceChrome {
  /** CSS border-radius for the device body. */
  outerBorderRadius: string;
  /** Default body colour (element.frameColor overrides it). */
  bodyColor: string;
  /** Notch / island / punch-hole, or null for devices without a cutout. */
  notch: React.ReactNode;
  /** CSS border-radius of the screen area. */
  screenBorderRadius: string;
  /** Bezel insets as % of the effective width (all four derive from width). */
  paddingPercent: { top: number; right: number; bottom: number; left: number };
  label: string;
  /**
   * Non-slab devices (MacBook lid + base, iMac slab + stand): the body is
   * drawn by these absolutely-positioned nodes instead of the frame div's own
   * background, which goes fully transparent (see getFlatFrameStyles). Nodes
   * read var(--frame-bg) so the recolour presets still tint the display shell.
   */
  chassis?: React.ReactNode;
  /** iPads and Android tablets: the glass and the camera round the screen. */
  tabletFront?: TabletFront;
}

/**
 * The front of a tablet as its maker builds it: where the camera sits, with
 * the tablet upright. A phone is told apart by its island or its camera hole,
 * which are inside the screen. A tablet has nothing inside the screen, so
 * without this an iPad and an Android tablet are the same dark slab.
 */
interface TabletFront {
  /** The bezel that holds the camera. */
  bezel: 'right' | 'top';
  /** Lens and sensors: how far along that bezel (0 to 1), and how long and
   *  wide they are as a fraction of the tablet's short side. */
  parts: { kind: 'lens' | 'sensor'; at: number; length: number; width: number }[];
}

// Measured from the makers' own front pictures: the 11-inch iPad Pro (M4), the
// Galaxy Tab S9 for the 10-inch tablet and the Galaxy Tab A9 for the 7-inch.
// The iPad's lens is a little off the middle, between the Face ID sensors.
const IPAD_FRONT: TabletFront = {
  bezel: 'right',
  parts: [
    { kind: 'sensor', at: 0.43, length: 0.03, width: 0.014 },
    { kind: 'lens', at: 0.466, length: 0.0135, width: 0.0135 },
    { kind: 'sensor', at: 0.559, length: 0.012, width: 0.012 },
  ],
};
const TABLET_FRONTS: Partial<Record<DeviceType, TabletFront>> = {
  'ipad-pro-13': IPAD_FRONT,
  'ipad-11': IPAD_FRONT,
  'tablet-10': {
    bezel: 'right',
    parts: [
      { kind: 'lens', at: 0.5, length: 0.0135, width: 0.0135 },
      { kind: 'sensor', at: 0.54, length: 0.011, width: 0.011 },
    ],
  },
  'tablet-7': { bezel: 'top', parts: [{ kind: 'lens', at: 0.5, length: 0.017, width: 0.017 }] },
};

const DEFAULT_PADDING = { top: 3.5, right: 3.5, bottom: 3.5, left: 3.5 };

/** The black glass round the screen of a tablet or a MacBook. */
const GLASS = '#070708';

/**
 * The colour of the thin metal edge round that glass, or null when the frame
 * is painted all over.
 *
 * A dark frame colour is the metal, and the glass inside it is black, as on
 * every iPad Pro, Galaxy Tab and MacBook: the grey-brown that marks a phone's
 * thin edge on a dark artboard would otherwise fill the whole wide bezel. A
 * light or a bright colour is the painted "clay" look, which covers the front
 * too. The edge is a step lighter than the colour, to show against the glass.
 */
function metalEdgeColor(frameFill: string): string | null {
  const metal = hexToRgb(frameFill);
  if (!metal || Math.max(metal.r, metal.g, metal.b) >= 0x70) return null;
  const lighter = (value: number) => value + (255 - value) * 0.3;
  return rgbToHex({ r: lighter(metal.r), g: lighter(metal.g), b: lighter(metal.b) });
}

/** Dynamic Island pill (iPhone 15/15 Pro/17 Pro Max). */
function islandNotch(topPercent: string, widthPercent: string, aspect: string): React.ReactNode {
  return (
    <div
      data-device-notch="true"
      style={{
        position: 'absolute',
        top: topPercent,
        left: '50%',
        transform: 'translateX(-50%)',
        width: widthPercent,
        aspectRatio: aspect,
        backgroundColor: 'var(--notch-bg, #000)',
        borderRadius: '9999px',
        zIndex: 3, // Above screen content
      }}
    />
  );
}

/** Classic notch glued to the screen's top edge (iPhone X/13/14, Android). */
function classicNotch(
  widthPercent: string,
  aspect: string,
  radiusX: string,
  radiusY: string,
  bodyColor: string,
  /** The glass the notch is part of, where that is not the frame's colour. */
  glass?: string
): React.ReactNode {
  return (
    <div
      data-device-notch="true"
      style={{
        position: 'absolute',
        top: 0,
        left: '50%',
        transform: 'translateX(-50%)',
        width: widthPercent,
        aspectRatio: aspect,
        backgroundColor: `var(--notch-bg, ${glass ?? `var(--frame-bg, ${bodyColor})`})`,
        borderBottomLeftRadius: `${radiusX} ${radiusY}`,
        borderBottomRightRadius: `${radiusX} ${radiusY}`,
        zIndex: 3,
      }}
    />
  );
}

/**
 * A notch drawn from the phone's own cutout path (display pixels from the
 * screen's top centre, y down), glued to the screen's top edge and sized as
 * a share of the screen's width, `displayPixels` across.
 */
function pathNotch(d: string, displayPixels: number, bodyColor: string): React.ReactNode {
  const points = cutoutPolygons(d, 1).flat();
  const halfWidth = Math.max(...points.map(([x]) => Math.abs(x)));
  const depth = Math.max(...points.map(([, y]) => y));
  return (
    <svg
      data-device-notch="true"
      viewBox={`${-halfWidth} 0 ${2 * halfWidth} ${depth}`}
      style={{
        position: 'absolute',
        top: 0,
        left: '50%',
        transform: 'translateX(-50%)',
        width: `${((2 * halfWidth) / displayPixels) * 100}%`,
        aspectRatio: `${2 * halfWidth} / ${depth}`,
        zIndex: 3,
      }}
    >
      <path d={d} fill={`var(--notch-bg, var(--frame-bg, ${bodyColor}))`} />
    </svg>
  );
}

/** Circular camera cutout (Android punch hole), as percentages of the screen. */
function punchHoleNotch(topPercent = '1.2%', widthPercent = '5%'): React.ReactNode {
  return (
    <div
      data-device-notch="true"
      style={{
        position: 'absolute',
        top: topPercent,
        left: '50%',
        transform: 'translateX(-50%)',
        width: widthPercent,
        aspectRatio: '1 / 1',
        backgroundColor: 'var(--notch-bg, #000)',
        borderRadius: '50%',
        zIndex: 3,
      }}
    />
  );
}

/**
 * MacBook chassis: dark display lid (wide top block) over the classic wider
 * aluminum base bar with a centred thumb scoop. All lengths are % of the
 * effective width, matching the macbook screen paddings in the device
 * registry (lid side = 8, lid bezel = 2, lid bottom = base 3.4 + bezel 2.5).
 */
function macbookChassis(px: (percent: number) => number, edge: string | null): React.ReactNode {
  const baseH = px(3.4);
  return (
    <>
      <div
        data-device-chassis="lid"
        style={{
          position: 'absolute',
          left: px(8),
          right: px(8),
          top: 0,
          bottom: baseH,
          boxSizing: 'border-box',
          backgroundColor: edge ? GLASS : 'var(--frame-bg, #1a1a1e)',
          // The hinge hides the lid's lower edge.
          border: edge ? `${Math.max(1, px(0.35))}px solid ${edge}` : undefined,
          borderBottom: edge ? 'none' : undefined,
          borderRadius: `${px(1.8)}px ${px(1.8)}px ${px(0.4)}px ${px(0.4)}px`,
        }}
      />
      <div
        data-device-chassis="base"
        style={{
          position: 'absolute',
          left: 0,
          right: 0,
          bottom: 0,
          height: baseH,
          background: 'linear-gradient(180deg, #eceded 0%, #c6c7cc 55%, #8f9096 100%)',
          borderRadius: `${px(0.4)}px ${px(0.4)}px ${px(1.7)}px ${px(1.7)}px`,
        }}
      />
      <div
        data-device-chassis="scoop"
        style={{
          position: 'absolute',
          left: '50%',
          transform: 'translateX(-50%)',
          bottom: baseH - px(1.15),
          width: px(12),
          height: px(1.15),
          background: 'linear-gradient(180deg, #94959b, #b9bac0)',
          borderRadius: `0 0 ${px(1.15)}px ${px(1.15)}px`,
        }}
      />
    </>
  );
}

/**
 * iMac chassis: silver display slab (its own background shows through as the
 * chin below the screen) on a tapered leg + flat foot. Lengths are % of the
 * effective width, matching the imac registry paddings (bottom 18.1 = stand
 * 10.6 + chin 7.5).
 */
function imacChassis(px: (percent: number) => number): React.ReactNode {
  const standH = px(10.6);
  return (
    <>
      <div
        data-device-chassis="slab"
        style={{
          position: 'absolute',
          left: 0,
          right: 0,
          top: 0,
          bottom: standH,
          backgroundColor: 'var(--frame-bg, #e3e3e8)',
          borderRadius: `${px(1.2)}px`,
          boxShadow: '0 2px 8px rgba(0,0,0,0.18)',
        }}
      />
      <div
        data-device-chassis="leg"
        style={{
          position: 'absolute',
          left: '50%',
          transform: 'translateX(-50%)',
          bottom: px(1.2),
          width: px(12),
          height: standH - px(1.2),
          background: 'linear-gradient(180deg, #c9cacf, #a9aab0)',
          clipPath: 'polygon(6% 0, 94% 0, 100% 100%, 0 100%)',
        }}
      />
      <div
        data-device-chassis="foot"
        style={{
          position: 'absolute',
          left: '50%',
          transform: 'translateX(-50%)',
          bottom: 0,
          width: px(26),
          height: px(1.2),
          background: 'linear-gradient(180deg, #d4d5da, #97989e)',
          borderRadius: `${px(0.6)}px`,
        }}
      />
    </>
  );
}

/**
 * Chrome for one flat device frame at the given effective width.
 * `custom` devices (user-uploaded frame image) have no generated chrome.
 */
export function getFlatDeviceChrome(
  deviceType: DeviceType,
  effectiveWidth: number,
  frameColor?: string
): FlatDeviceChrome {
  const descriptor = getDeviceDescriptor(deviceType);
  const chrome: FlatDeviceChrome = {
    // The body corner of every slab comes from the registry, which the swap
    // code reads too. A frame with a chassis draws none (flatFrameStyle).
    outerBorderRadius:
      descriptor.bodyRadiusFactor !== undefined
        ? `${effectiveWidth * descriptor.bodyRadiusFactor}px`
        : 'calc(1rem * var(--scale-factor, 1))',
    bodyColor: '#111',
    notch: null,
    screenBorderRadius: descriptor.screen
      ? `${effectiveWidth * descriptor.screen.radiusFactor}px`
      : 'calc(0.8rem * var(--scale-factor, 1))',
    paddingPercent: descriptor.screen?.paddingPercent ?? DEFAULT_PADDING,
    label: descriptor.label,
    tabletFront: TABLET_FRONTS[deviceType],
  };
  const radius = (factor: number) => `${effectiveWidth * factor}px`;

  // The measured phones (iPhones from Apple's drawings, Pixels from Google's
  // device art) take their corners and cutout from the model; a foldable's
  // flat frame is its inner display held tall. The 17 Pro Max keeps its older
  // hand-tuned chrome below, so frames already placed in projects do not shift.
  const model = deviceType === 'iphone-17-pro-max' ? undefined : measuredModelFor(deviceType);
  const measured = model && flatFaceOf(model);
  if (measured) {
    const insets = displayInsetsOf(measured);
    const display = measured.display;
    chrome.bodyColor = '#1e1e1e';
    const corners = displayRadiiOf(measured);
    if (corners.bottom !== corners.top) {
      const top = radius(corners.top / measured.width);
      const bottom = radius(corners.bottom / measured.width);
      chrome.screenBorderRadius = `${top} ${top} ${bottom} ${bottom}`;
    }
    const cutout = measured.cutout;
    if (cutout.kind === 'island') {
      const top = ((cutout.center - cutout.height / 2 - insets.top) / display.height) * 100;
      chrome.notch = islandNotch(`${top.toFixed(2)}%`, `${((cutout.width / display.width) * 100).toFixed(2)}%`, `${cutout.width} / ${cutout.height}`);
    } else if (cutout.kind === 'punch') {
      const top = ((cutout.center - cutout.d / 2 - insets.top) / display.height) * 100;
      chrome.notch = punchHoleNotch(`${top.toFixed(2)}%`, `${((cutout.d / display.width) * 100).toFixed(2)}%`);
    } else if (cutout.kind === 'notch' && cutout.path) {
      chrome.notch = pathNotch(cutout.path.d, display.width / cutout.path.pixel, chrome.bodyColor);
    } else if (cutout.kind === 'notch') {
      chrome.notch = classicNotch(
        `${((cutout.width / display.width) * 100).toFixed(2)}%`,
        `${cutout.width} / ${cutout.depth}`,
        `${((cutout.radius / cutout.width) * 100).toFixed(2)}%`,
        `${((cutout.radius / cutout.depth) * 100).toFixed(2)}%`,
        chrome.bodyColor
      );
    }
    return chrome;
  }

  switch (deviceType) {
    case 'iphone-15':
      chrome.notch = islandNotch('1.6%', '26%', '3.5 / 1');
      break;
    case 'iphone-15-pro':
      chrome.bodyColor = '#1e1e1e'; // Darker titanium color
      chrome.notch = islandNotch('1.6%', '26%', '3.5 / 1');
      break;
    case 'iphone-17-pro-max':
      chrome.bodyColor = '#1e1e1e';
      chrome.notch = islandNotch('1.5%', '25%', '3.6 / 1');
      break;
    case 'iphone-14':
      chrome.notch = classicNotch('32%', '4.6 / 1', '11%', '50%', chrome.bodyColor);
      break;
    case 'iphone-13':
      chrome.notch = classicNotch('34%', '4.4 / 1', '11%', '48%', chrome.bodyColor);
      break;
    case 'iphone-x':
      chrome.notch = classicNotch('36%', '4.2 / 1', '12%', '50%', chrome.bodyColor);
      break;
    case 'android-notch':
      chrome.notch = classicNotch('32%', '5 / 1', '12%', '60%', chrome.bodyColor);
      break;
    case 'android-punch-hole':
      chrome.notch = punchHoleNotch();
      break;
    case 'ipad-pro-13':
    case 'ipad-11':
      chrome.bodyColor = '#1e1e1e';
      break;
    case 'desktop':
      chrome.bodyColor = '#333';
      break;
    case 'macbook': {
      const px = (percent: number) => (effectiveWidth * percent) / 100;
      chrome.bodyColor = '#1a1a1e';
      const edge = metalEdgeColor(frameColor ?? chrome.bodyColor);
      chrome.chassis = macbookChassis(px, edge);
      // Camera-housing notch glued to the screen's top edge. Measured off the
      // real MacBook Pro: ~11% of the screen width, ~3.5:1, squared top and a
      // bottom corner radius of about a third of its height — NOT a pill.
      chrome.notch = classicNotch('11%', '3.5 / 1', '9%', '32%', chrome.bodyColor, edge ? GLASS : undefined);
      break;
    }
    case 'imac': {
      const px = (percent: number) => (effectiveWidth * percent) / 100;
      chrome.bodyColor = '#e3e3e8';
      chrome.chassis = imacChassis(px);
      break;
    }
    // Nothing but the body corner and the bezels, which the registry holds.
    case 'iphone':
    case 'android-bar':
    case 'tablet':
    case 'tablet-7':
    case 'tablet-10':
    case 'apple-watch':
    case 'custom':
      break;
  }
  return chrome;
}

/**
 * What goes inside the frame div behind the screen: the shell of a Mac, or the
 * glass and camera of a tablet. Nothing for a phone.
 *
 * The transparent-device preset (frameOpacity) fades the WHOLE Mac shell (lid +
 * base / slab + stand). The wrapper div is static, so the absolutely-positioned
 * chassis nodes still anchor to the frame div.
 */
export function renderDeviceBody(
  chrome: FlatDeviceChrome,
  box: { width: number; height: number },
  opts: Pick<FlatFrameStyleOptions, 'frameColor' | 'frameOpacity' | 'frameStyle'>
): React.ReactNode {
  const alpha = opts.frameOpacity ?? 1;
  if (chrome.chassis) {
    if (alpha >= 1) return chrome.chassis;
    return <div data-device-chassis-root="true" style={{ opacity: alpha }}>{chrome.chassis}</div>;
  }
  // A hollow or see-through frame is a drawing of a device, with no glass.
  if (!chrome.tabletFront || alpha < 1 || opts.frameStyle === 'outline') return null;
  return tabletFrontNodes(chrome, chrome.tabletFront, box, opts.frameColor ?? chrome.bodyColor);
}

/**
 * Black glass inside a thin metal edge, and the camera in the bezel. A frame
 * painted all over (metalEdgeColor) gets the camera only.
 */
function tabletFrontNodes(
  chrome: FlatDeviceChrome,
  front: TabletFront,
  { width, height }: { width: number; height: number },
  frameFill: string
): React.ReactNode {
  const short = Math.min(width, height);
  const metal = metalEdgeColor(frameFill);
  // Twice what a real edge measures from the front (0.66 mm of an 11-inch
  // iPad's 177.5 mm). At its true width it is lost at the size a store shows a
  // screenshot, and on a dark artboard it is all that marks the tablet out.
  const edge = Math.max(1, short * 0.0075);
  // The camera sits midway between the edge and the screen.
  const bezel = (width * chrome.paddingPercent.right) / 100;
  const depth = metal ? (edge + bezel) / 2 : bezel / 2;
  const lying = width > height;
  return (
    <>
      {metal && (
        <div
          data-device-glass="true"
          style={{
            position: 'absolute',
            inset: 0,
            boxSizing: 'border-box',
            borderRadius: chrome.outerBorderRadius,
            border: `${edge}px solid ${metal}`,
            backgroundColor: GLASS,
          }}
        />
      )}
      {front.parts.map(({ kind, at, length, width: across }, index) => {
        // A tablet on its side is turned to the left: its right side is on top
        // and its top is on the left.
        const side = front.bezel === 'right' ? (lying ? 'top' : 'right') : lying ? 'left' : 'top';
        const alongTop = side === 'top';
        const along = side === 'left' ? 1 - at : at;
        return (
          <div
            key={index}
            data-device-camera={kind}
            style={{
              position: 'absolute',
              [side]: `${depth}px`,
              [alongTop ? 'left' : 'top']: `${along * 100}%`,
              width: `${short * (alongTop ? length : across)}px`,
              height: `${short * (alongTop ? across : length)}px`,
              transform: `translate(${side === 'right' ? '50%' : '-50%'}, -50%)`,
              borderRadius: '9999px',
              backgroundColor: kind === 'lens' ? '#191b21' : metal ? '#101013' : 'rgba(0,0,0,0.16)',
            }}
          >
            {/* The blue glint of the lens coating. */}
            {kind === 'lens' && (
              <div
                style={{
                  position: 'absolute',
                  inset: '27%',
                  borderRadius: '9999px',
                  backgroundColor: '#33498c',
                }}
              />
            )}
          </div>
        );
      })}
    </>
  );
}

export interface FlatFrameStyleOptions {
  frameColor?: string;
  frameOpacity?: number;
  frameStyle?: 'solid' | 'outline';
  notchColor?: string;
  scale?: number;
}

/**
 * The body + screen CSS for a flat frame, honouring the colored-device presets
 * (recolour, translucent "clay", hollow outline). Element id is stamped on the
 * nodes so the video exporter can find the screen and frame while capturing
 * chrome sprites.
 */
export function getFlatFrameStyles(
  chrome: FlatDeviceChrome,
  effectiveWidth: number,
  opts: FlatFrameStyleOptions
): { frame: React.CSSProperties; screen: React.CSSProperties; isOutline: boolean } {
  const frameFill = opts.frameColor ?? chrome.bodyColor;
  const frameAlpha = opts.frameOpacity ?? 1;
  // Chassis devices draw their body via chrome.chassis nodes; the frame div
  // itself must stay invisible or it would paint a slab behind the silhouette.
  // The outline preset has no chassis equivalent (a hollow laptop reads as
  // nothing), so it is ignored there — otherwise its only visible effect
  // would be the shadow suppression below, an incoherent half-applied state.
  // Opacity DOES apply: the components wrap chrome.chassis in an
  // opacity-carrying div (see renderChassis) so the whole body fades.
  const hasChassis = !!chrome.chassis;
  const isOutline = !hasChassis && opts.frameStyle === 'outline';
  const frameFillCss =
    frameAlpha >= 1
      ? frameFill
      : `color-mix(in srgb, ${frameFill} ${Math.round(frameAlpha * 100)}%, transparent)`;

  const frame: React.CSSProperties = {
    width: '100%',
    height: '100%',
    // A drop shadow behind a see-through or hollow frame reads as a dark slab
    boxShadow: hasChassis || isOutline || frameAlpha < 1 ? 'none' : '0 4px 12px rgba(0,0,0,0.3)',
    display: 'flex',
    justifyContent: 'center',
    alignItems: 'center',
    position: 'relative',
    borderRadius: hasChassis ? 0 : chrome.outerBorderRadius,
    backgroundColor: hasChassis || isOutline ? 'transparent' : frameFillCss,
    border: !hasChassis && isOutline ? `${Math.max(2, effectiveWidth * 0.014)}px solid ${frameFillCss}` : undefined,
    boxSizing: 'border-box',
    ['--frame-bg' as any]: frameFill,
    ...(opts.notchColor ? { ['--notch-bg' as any]: opts.notchColor } : {}),
    ['--scale-factor' as any]: opts.scale || 1,
    overflow: 'visible',
  };

  // Absolutely positioned with px insets derived from the effective width so
  // the bezel is uniform on all sides at any aspect ratio (CSS % margins would
  // resolve top/bottom against the WIDTH and skew tall frames).
  const bezelPx = (percent: number) => (effectiveWidth * percent) / 100;
  const screen: React.CSSProperties = {
    position: 'absolute',
    top: `${bezelPx(chrome.paddingPercent.top)}px`,
    right: `${bezelPx(chrome.paddingPercent.right)}px`,
    bottom: `${bezelPx(chrome.paddingPercent.bottom)}px`,
    left: `${bezelPx(chrome.paddingPercent.left)}px`,
    backgroundColor: '#000',
    overflow: 'hidden',
    borderRadius: chrome.screenBorderRadius,
    zIndex: 1,
  };

  return { frame, screen, isOutline };
}
