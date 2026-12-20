/**
 * Colour arithmetic for generated graphics.
 *
 * Small on purpose. The intake flow already pulls a palette out of the user's
 * screenshots (`mergePalettes` in screenshotAnalysis.ts); everything here is
 * about turning one of those colours into a whole readable board: a ground, a
 * second gradient stop, and type that survives on top of it.
 *
 * Every function is pure and total. An unparseable colour degrades to the
 * fallback rather than throwing, because these run on a colour the user picked
 * out of a swatch grid on every keystroke.
 */

export interface Rgb {
  r: number;
  g: number;
  b: number;
}

export function hexToRgb(value: string): Rgb | null {
  const hex = value.trim().replace(/^#/, '');
  if (/^[0-9a-f]{3}$/i.test(hex)) {
    return {
      r: parseInt(hex[0] + hex[0], 16),
      g: parseInt(hex[1] + hex[1], 16),
      b: parseInt(hex[2] + hex[2], 16),
    };
  }
  if (/^[0-9a-f]{6}$/i.test(hex)) {
    return {
      r: parseInt(hex.slice(0, 2), 16),
      g: parseInt(hex.slice(2, 4), 16),
      b: parseInt(hex.slice(4, 6), 16),
    };
  }
  return null;
}

function clamp255(value: number): number {
  return Math.max(0, Math.min(255, Math.round(value)));
}

export function rgbToHex({ r, g, b }: Rgb): string {
  const hex = (n: number) => clamp255(n).toString(16).padStart(2, '0');
  return `#${hex(r)}${hex(g)}${hex(b)}`.toUpperCase();
}

export interface Rgba extends Rgb {
  /** 0 (see-through) to 1 (solid). */
  a: number;
}

/** The colours CSS has names for. */
const NAMED: Record<string, string> = {
  aliceblue: '#f0f8ff', antiquewhite: '#faebd7', aqua: '#00ffff', aquamarine: '#7fffd4', azure: '#f0ffff',
  beige: '#f5f5dc', bisque: '#ffe4c4', black: '#000000', blanchedalmond: '#ffebcd', blue: '#0000ff',
  blueviolet: '#8a2be2', brown: '#a52a2a', burlywood: '#deb887', cadetblue: '#5f9ea0', chartreuse: '#7fff00',
  chocolate: '#d2691e', coral: '#ff7f50', cornflowerblue: '#6495ed', cornsilk: '#fff8dc', crimson: '#dc143c',
  cyan: '#00ffff', darkblue: '#00008b', darkcyan: '#008b8b', darkgoldenrod: '#b8860b', darkgray: '#a9a9a9',
  darkgreen: '#006400', darkgrey: '#a9a9a9', darkkhaki: '#bdb76b', darkmagenta: '#8b008b', darkolivegreen: '#556b2f',
  darkorange: '#ff8c00', darkorchid: '#9932cc', darkred: '#8b0000', darksalmon: '#e9967a', darkseagreen: '#8fbc8f',
  darkslateblue: '#483d8b', darkslategray: '#2f4f4f', darkslategrey: '#2f4f4f', darkturquoise: '#00ced1',
  darkviolet: '#9400d3', deeppink: '#ff1493', deepskyblue: '#00bfff', dimgray: '#696969', dimgrey: '#696969',
  dodgerblue: '#1e90ff', firebrick: '#b22222', floralwhite: '#fffaf0', forestgreen: '#228b22', fuchsia: '#ff00ff',
  gainsboro: '#dcdcdc', ghostwhite: '#f8f8ff', gold: '#ffd700', goldenrod: '#daa520', gray: '#808080',
  green: '#008000', greenyellow: '#adff2f', grey: '#808080', honeydew: '#f0fff0', hotpink: '#ff69b4',
  indianred: '#cd5c5c', indigo: '#4b0082', ivory: '#fffff0', khaki: '#f0e68c', lavender: '#e6e6fa',
  lavenderblush: '#fff0f5', lawngreen: '#7cfc00', lemonchiffon: '#fffacd', lightblue: '#add8e6', lightcoral: '#f08080',
  lightcyan: '#e0ffff', lightgoldenrodyellow: '#fafad2', lightgray: '#d3d3d3', lightgreen: '#90ee90',
  lightgrey: '#d3d3d3', lightpink: '#ffb6c1', lightsalmon: '#ffa07a', lightseagreen: '#20b2aa',
  lightskyblue: '#87cefa', lightslategray: '#778899', lightslategrey: '#778899', lightsteelblue: '#b0c4de',
  lightyellow: '#ffffe0', lime: '#00ff00', limegreen: '#32cd32', linen: '#faf0e6', magenta: '#ff00ff',
  maroon: '#800000', mediumaquamarine: '#66cdaa', mediumblue: '#0000cd', mediumorchid: '#ba55d3',
  mediumpurple: '#9370db', mediumseagreen: '#3cb371', mediumslateblue: '#7b68ee', mediumspringgreen: '#00fa9a',
  mediumturquoise: '#48d1cc', mediumvioletred: '#c71585', midnightblue: '#191970', mintcream: '#f5fffa',
  mistyrose: '#ffe4e1', moccasin: '#ffe4b5', navajowhite: '#ffdead', navy: '#000080', oldlace: '#fdf5e6',
  olive: '#808000', olivedrab: '#6b8e23', orange: '#ffa500', orangered: '#ff4500', orchid: '#da70d6',
  palegoldenrod: '#eee8aa', palegreen: '#98fb98', paleturquoise: '#afeeee', palevioletred: '#db7093',
  papayawhip: '#ffefd5', peachpuff: '#ffdab9', peru: '#cd853f', pink: '#ffc0cb', plum: '#dda0dd',
  powderblue: '#b0e0e6', purple: '#800080', rebeccapurple: '#663399', red: '#ff0000', rosybrown: '#bc8f8f',
  royalblue: '#4169e1', saddlebrown: '#8b4513', salmon: '#fa8072', sandybrown: '#f4a460', seagreen: '#2e8b57',
  seashell: '#fff5ee', sienna: '#a0522d', silver: '#c0c0c0', skyblue: '#87ceeb', slateblue: '#6a5acd',
  slategray: '#708090', slategrey: '#708090', snow: '#fffafa', springgreen: '#00ff7f', steelblue: '#4682b4',
  tan: '#d2b48c', teal: '#008080', thistle: '#d8bfd8', tomato: '#ff6347', turquoise: '#40e0d0', violet: '#ee82ee',
  wheat: '#f5deb3', white: '#ffffff', whitesmoke: '#f5f5f5', yellow: '#ffff00', yellowgreen: '#9acd32',
};

/** A number, or with % a share of `whole`. `none` is none of it. Null for anything else. */
function amount(raw: string, whole: number): number | null {
  if (raw === 'none') return 0;
  const percent = raw.endsWith('%');
  const digits = percent ? raw.slice(0, -1) : raw;
  if (!/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/.test(digits)) return null;
  const n = Number(digits);
  return percent ? (n / 100) * whole : n;
}

/** A hue in degrees, from 0 up to 360: a number, or one in deg, rad, grad or turn. */
function hueOf(raw: string): number | null {
  const unit = /(deg|rad|grad|turn)$/.exec(raw)?.[1];
  const n = amount(unit ? raw.slice(0, -unit.length) : raw, 1);
  if (n === null || raw.endsWith('%')) return null;
  const degrees = unit === 'rad' ? (n * 180) / Math.PI : unit === 'grad' ? n * 0.9 : unit === 'turn' ? n * 360 : n;
  return ((degrees % 360) + 360) % 360;
}

/** What is inside the brackets of rgb(), hsl() or hwb(), split into its three channels and its alpha, with commas or without. */
function channelsOf(inside: string): { parts: string[]; alpha: string | null } | null {
  const text = inside.trim();
  if (text.includes(',')) {
    const parts = text.split(',').map((part) => part.trim());
    return parts.length === 3 || parts.length === 4 ? { parts: parts.slice(0, 3), alpha: parts[3] ?? null } : null;
  }
  const [main, alpha, ...more] = text.split('/');
  const parts = main.trim().split(/\s+/);
  if (more.length > 0 || parts.length !== 3) return null;
  return { parts, alpha: alpha === undefined ? null : alpha.trim() };
}

/** Hue, saturation and lightness as sRGB, by the formula in CSS Color 4. */
function fromHsl(hue: number, saturation: number, lightness: number): Rgb {
  const reach = saturation * Math.min(lightness, 1 - lightness);
  const channel = (n: number) => {
    const k = (n + hue / 30) % 12;
    return (lightness - reach * Math.max(-1, Math.min(k - 3, 9 - k, 1))) * 255;
  };
  return { r: channel(0), g: channel(8), b: channel(4) };
}

/** Hue, whiteness and blackness as sRGB: the pure hue with white and black mixed in. */
function fromHwb(hue: number, white: number, black: number): Rgb {
  if (white + black >= 1) {
    const grey = (white / (white + black)) * 255;
    return { r: grey, g: grey, b: grey };
  }
  const pure = fromHsl(hue, 1, 0.5);
  const mix = (channel: number) => channel * (1 - white - black) + white * 255;
  return { r: mix(pure.r), g: mix(pure.g), b: mix(pure.b) };
}

/**
 * A CSS colour as sRGB and alpha: a name, a hex colour, or rgb(), hsl() or
 * hwb() written either way, with commas or with spaces and a slash. Null for
 * anything else, such as oklch() or a variable, which only a page can work out.
 */
export function parseCssColor(value: string | undefined | null): Rgba | null {
  if (!value) return null;
  const text = value.trim().toLowerCase();
  if (text === 'transparent') return { r: 0, g: 0, b: 0, a: 0 };
  const hex = /^#([0-9a-f]{3,8})$/.exec(NAMED[text] ?? text)?.[1];
  if (hex) {
    const digits = hex.length === 3 || hex.length === 4 ? hex.split('').map((digit) => digit + digit).join('') : hex;
    if (digits.length !== 6 && digits.length !== 8) return null;
    const part = (at: number) => parseInt(digits.slice(at, at + 2), 16);
    return { r: part(0), g: part(2), b: part(4), a: digits.length === 8 ? part(6) / 255 : 1 };
  }
  const call = /^(rgba?|hsla?|hwb)\((.*)\)$/.exec(text);
  const channels = call ? channelsOf(call[2]) : null;
  if (!call || !channels) return null;
  const alpha = channels.alpha === null ? 1 : amount(channels.alpha, 1);
  if (alpha === null) return null;
  const a = Math.max(0, Math.min(1, alpha));
  const [first, second, third] = channels.parts;
  let rgb: Rgb;
  if (call[1].startsWith('rgb')) {
    const [r, g, b] = [first, second, third].map((part) => amount(part, 255));
    if (r === null || g === null || b === null) return null;
    rgb = { r, g, b };
  } else {
    // Percentages, which the newer syntax lets go without the % sign.
    const share = (raw: string) => {
      const n = amount(raw.endsWith('%') || raw === 'none' ? raw : `${raw}%`, 1);
      return n === null ? null : Math.max(0, Math.min(1, n));
    };
    const [hue, x, y] = [hueOf(first), share(second), share(third)];
    if (hue === null || x === null || y === null) return null;
    rgb = call[1] === 'hwb' ? fromHwb(hue, x, y) : fromHsl(hue, x, y);
  }
  return { r: clamp255(rgb.r), g: clamp255(rgb.g), b: clamp255(rgb.b), a };
}

/** Relative luminance the way WCAG 2 defines it, with each channel gamma corrected first. */
export function wcagLuminance({ r, g, b }: Rgb): number {
  const channel = (value: number) => {
    const c = value / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

/**
 * CIELAB lightness, 0 (black) to 100 (white). Equal steps of it look equal, so
 * the gap between two colours says how well one stands out on the other.
 */
export function perceivedLightness(rgb: Rgb): number {
  const y = wcagLuminance(rgb);
  return y > 216 / 24389 ? 116 * Math.cbrt(y) - 16 : (y * 24389) / 27;
}

/** Relative luminance, 0 (black) to 1 (white). The plain sRGB weighting. */
export function luminance(value: string): number {
  const rgb = hexToRgb(value);
  if (!rgb) return 0.5;
  return (0.2126 * rgb.r + 0.7152 * rgb.g + 0.0722 * rgb.b) / 255;
}

export function isDark(value: string): boolean {
  return luminance(value) < 0.5;
}

/**
 * How far apart two colours are, on WCAG's 1 to 21 scale. 1 is the same colour
 * twice, 21 is black on white.
 *
 * WCAG's own figure gamma-corrects each channel first; `luminance` above does
 * not, so this reads a little high in the midtones. That is fine for what it is
 * used for, which is catching type that has collapsed into its own background,
 * not grading a palette for an audit.
 */
export function contrastRatio(a: string, b: string): number {
  const first = luminance(a);
  const second = luminance(b);
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
}

/** `amount` 0 keeps `a`, 1 gives `b`. */
export function mix(a: string, b: string, amount: number): string {
  const x = hexToRgb(a);
  const y = hexToRgb(b);
  if (!x || !y) return a;
  const t = Math.max(0, Math.min(1, amount));
  return rgbToHex({
    r: x.r + (y.r - x.r) * t,
    g: x.g + (y.g - x.g) * t,
    b: x.b + (y.b - x.b) * t,
  });
}

export function darken(value: string, amount: number): string {
  return mix(value, '#000000', amount);
}

export function lighten(value: string, amount: number): string {
  return mix(value, '#FFFFFF', amount);
}

/**
 * Type that reads on a given ground.
 *
 * Deliberately not a pure black/white flip: near-white type on a mid-tone brand
 * colour reads better with a trace of that colour in it, and pure black on a
 * pale tint looks like a bug report rather than a design.
 */
export function readableOn(ground: string): string {
  return isDark(ground) ? lighten(ground, 0.94) : darken(ground, 0.86);
}

/** The same, softened, for a subheading under a headline. */
export function mutedOn(ground: string): string {
  return isDark(ground) ? lighten(ground, 0.66) : darken(ground, 0.55);
}

/**
 * A brand colour pushed to somewhere it can carry a whole board.
 *
 * Screenshot palettes routinely come back near-white or near-black (a light app
 * on a light ground), and a board painted in those has no identity at all. This
 * pulls anything too pale or too dark back toward a usable mid tone while
 * keeping its hue.
 */
export function usableAccent(value: string, fallback = '#4F46E5'): string {
  const rgb = hexToRgb(value);
  if (!rgb) return fallback;
  const lum = luminance(value);
  // Grey has no hue to keep, so it cannot stand in as a brand colour.
  const spread = Math.max(rgb.r, rgb.g, rgb.b) - Math.min(rgb.r, rgb.g, rgb.b);
  if (spread < 18) return fallback;
  if (lum > 0.82) return darken(value, 0.42);
  if (lum < 0.1) return lighten(value, 0.34);
  return value;
}

/** The second stop of a gradient built from one brand colour. */
export function gradientPartner(value: string): string {
  const rgb = hexToRgb(value);
  if (!rgb) return darken(value, 0.35);
  // Rotating toward the neighbouring channel keeps the sweep from reading as a
  // brightness ramp of one flat colour, which is what a plain darken() gives.
  const rotated = rgbToHex({ r: rgb.b * 0.6 + rgb.r * 0.4, g: rgb.r * 0.45 + rgb.g * 0.55, b: rgb.g * 0.5 + rgb.b * 0.5 });
  return darken(mix(value, rotated, 0.5), 0.3);
}
