/**
 * Header and search art composed from the project the user already has.
 *
 * A project of store screenshots already says what the brand looks like: its
 * ground, its typeface, its headline and its screens. So the creative boards
 * are built from those rather than from a stock look. The copy keeps every
 * language the project has, because the source text elements' overrides are
 * carried onto the new ones, and the screens keep their per-language
 * screenshots the same way.
 *
 * The copy sits inside Apple's art safe area (specs.ts), the part every device
 * shows, at the largest size that fits. The two lines a design can do without,
 * the tagline under a name and the line under a headline, are left out when
 * they have no room at a size that reads on a phone. The app name and the
 * headline are always set, and set whole: with no room at that size they take
 * more lines, and after that they go under it. The store check reports type
 * that comes out under 10pt on an iPhone.
 * The screens are sized for what an iPhone shows, which is far more than the
 * safe area, so they run past it: a design drawn to fit the safe area alone
 * sits small in the middle of a phone with empty space around it. Each one
 * keeps the shape of its own device, and every device App Store Connect
 * previews shows most of at least one of them.
 *
 * Nothing here adds a filter: no blur, no glow, no drop shadow. These boards
 * are up to 5244px wide and WebKit (the desktop app is a WKWebView) filters a
 * layer at its full size: a soft drop shadow under each phone was enough to
 * freeze the add dialog in WebKit for longer than a test would wait, with all
 * of its cards on screen. AGENTS rule 4c is the same lesson for backgrounds.
 * The phones still carry the small drop shadow every flat device frame gets
 * from `.device-container` in globals.css (0 2px 5px). WebKit got through
 * that one in the e2e runs, but it is a filter, so the art is not filter free.
 *
 * The add dialog rebuilds every card on each render, so nothing here waits or
 * reads the project's files. One thing does read the page: the type is fitted
 * by measuring it (typeFit.ts), because a line count guessed from an average
 * letter is what cut "MOMMY MORNINGS" off in its box. A few cached
 * measurements per design, and an estimate where there is no page.
 */

import type {
  ArtboardElement,
  ArtboardState,
  CreativeAssetKind,
  DeviceFrameElementProps,
  DeviceType,
  ElementLocaleOverride,
  LocaleEntry,
  Size,
  TextElementProps,
} from '@/types/artboard';
import { getDeviceDescriptor, sameScreenShape as sameShape } from '@/lib/deviceRegistry';
import { isDevice3dStyle } from '@/lib/devicePerspective';
import { hash32 } from '@/lib/i18n/hash';
import { getLocalization } from '@/lib/i18n/localization';
import { MEDIA_DETAILS, MIN_RATIO, resolveElementForLocale, withLanguageMedia } from '@/lib/i18n/project';
import { isDark, readableOn, type Rgb } from '@/lib/graphics/color';
import { headerClearance } from '@/lib/storePreview/appStoreDevice';
import { boundsOf, boundsOfPart, cornersOfPart, onShape, sharedArea } from './bounds';
import { breaksStoreRules } from './check';
import { PART } from './designIds';
import { inkReach, linesApart } from './ink';
import {
  behindWords,
  bigTypeColor,
  groundColors,
  groundTone,
  hardToRead,
  mostReadable,
  readableAt,
  readCssColor,
  readsOnAsMuch,
  readsOnMore,
  smallTypeColor,
  vanishesOn,
  type BehindWords,
} from './legible';
import { breaksAnywhere, breaksCost, listItems, onOneLine, typedInPhrases, waysToBreak } from './lineBreaks';
import { readProjectCopy, wordmarkOn, type Phrase } from './screenshotCopy';
import {
  creativeSpec,
  EXAMPLE_SCREENS,
  iphoneAreaFor,
  isCreativeAssetKind,
  minReadableGlyph,
  safeAreaFor,
  screenOf,
  screenshotBoards,
  type PixelRect,
} from './specs';
import {
  evenLines,
  faceOf,
  facesOnTheirWay,
  facesPending,
  fitGlyph,
  linesHeight,
  linesIn,
  longestLine,
  roughWidth,
  showsWhole,
  storedFontSize,
  storedTracking,
  takenWidth,
  unbreakable,
  wordsArea,
  type Face,
  type GlyphFit,
  type SetCopy,
  type WantedFace,
} from './typeFit';

// --- looks ------------------------------------------------------------------

export interface CreativeLook {
  id: string;
  label: string;
  blurb: string;
}

/** The choices the add dialog offers for each kind, default first. */
export const CREATIVE_LOOKS: Record<CreativeAssetKind, CreativeLook[]> = {
  header: [
    { id: 'wordmark', label: 'Wordmark', blurb: 'Your app name on your own colours' },
    { id: 'name-phone', label: 'Name and screen', blurb: 'Name and tagline with your first screen' },
    { id: 'showcase', label: 'Showcase', blurb: 'A row of your screens under the name' },
  ],
  search: [
    { id: 'headline-phone', label: 'Headline and screen', blurb: 'What the app does, with a real screen' },
    { id: 'two-phones', label: 'Two screens', blurb: 'Headline with a pair of screens' },
    { id: 'wordmark', label: 'Wordmark', blurb: 'Matches a wordmark header' },
  ],
  universal: [
    { id: 'wordmark', label: 'Wordmark', blurb: 'Your app name, for both placements' },
    { id: 'name-phone', label: 'Name and screen', blurb: 'Your app name with your first screen' },
  ],
};

export function defaultLook(kind: CreativeAssetKind): string {
  return CREATIVE_LOOKS[kind][0].id;
}

// --- what the project looks like ---------------------------------------------

/** A source element and its per-language overrides, already trimmed to what carries over. */
export interface Sourced<T> {
  element: T;
  overrides: Record<string, ElementLocaleOverride>;
}

export interface ProjectLook {
  appName: string;
  ground: Pick<
    ArtboardState,
    | 'backgroundColor'
    | 'backgroundType'
    | 'backgroundGradient'
    | 'backgroundImage'
    | 'backgroundImageFit'
    | 'backgroundImageTintColor'
    | 'backgroundImageTintOpacity'
  >;
  /** Light type reads on this ground. */
  darkGround: boolean;
  /** The ground is a picture, whose colour only the type over it can tell. */
  pictureGround: boolean;
  fontFamily: string;
  /** The colours the headline is set in, the one most of it wears first. */
  textColors: string[];
  /** The colour of the line under it. Null when there is no such line. */
  lineColor: string | null;
  /**
   * How the screenshots set the app name, when they do. A wordmark keeps its
   * own face, colour and weight on the art, whatever face the headline uses.
   */
  nameStyle: Pick<TextElementProps, 'fontFamily' | 'color' | 'fontWeight' | 'fontStyle'> | null;
  /**
   * The faces of art laid out again: the headline's under '700' and the line
   * under it under '400', the weights new art sets them in. Unset, the copy is
   * in `fontFamily` at those weights.
   */
  copyStyles?: Partial<Record<'700' | '400', Pick<TextElementProps, 'fontFamily' | 'fontWeight' | 'fontStyle'>>>;
  headline: Sourced<TextElementProps> | null;
  subhead: Sourced<TextElementProps> | null;
  /** The first screenshot's screen first. */
  devices: Sourced<DeviceFrameElementProps>[];
  /** Languages the project exports besides the base one. */
  locales: LocaleEntry[];
}

/**
 * The project's house face for a project with no text yet. It is in
 * GOOGLE_FONTS, so it loads; a family that is not falls back to a serif.
 */
const FALLBACK_FONT = 'Bricolage Grotesque';
const FALLBACK_DEVICE: DeviceType = 'iphone-16-pro';
/** How many screens a Showcase sets in its row. */
const MIN_ROW = 3;
const MAX_ROW = 5;
const FALLBACK_GROUND: ProjectLook['ground'] = {
  backgroundColor: '#1E1B4B',
  backgroundType: 'gradient',
  backgroundGradient: { color1: '#312E81', color2: '#0F0D2E', angle: 160 },
};

/**
 * Detachable keys that describe the type rather than where it sits or how it is
 * set, how a layer is drawn, and how a screenshot sits in its frame. The line
 * height is not one: a design sets its lines as close as they go in every
 * language, and works it out again when it is rebuilt.
 */
const CARRIED_DETACHED = new Set([
  'fontFamily',
  'fontWeight',
  'fontStyle',
  'textDecoration',
  'color',
  'fillGradient',
  'letterSpacing',
  'textAlign',
  'outlineColor',
  'outlineWidth',
  'opacity',
  'shadow',
  'blur',
  'screenshotRect',
  'screenshotObjectFit',
]);

/**
 * One element's overrides in every language, minus geometry. Position, size and
 * font size were tuned for a phone screenshot and mean nothing on a 21:9 board;
 * the words, the pictures and any type choices still apply. A language's own
 * screenshot or recording comes with the size and length it holds for it.
 */
function carriedOverrides(board: ArtboardState, elementId: string): Record<string, ElementLocaleOverride> {
  const out: Record<string, ElementLocaleOverride> = {};
  for (const [locale, map] of Object.entries(board.localized ?? {})) {
    const ov = map?.[elementId];
    if (!ov) continue;
    const next: ElementLocaleOverride = {};
    if (ov.content !== undefined) next.content = ov.content;
    if (ov.screenshotSrc !== undefined) next.screenshotSrc = ov.screenshotSrc;
    if (ov.imageSrc !== undefined) next.imageSrc = ov.imageSrc;
    if (ov.mediaId !== undefined) next.mediaId = ov.mediaId;
    if (ov.hidden !== undefined) next.hidden = ov.hidden;
    if (ov.origin) next.origin = ov.origin;
    if (ov.sourceHash) next.sourceHash = ov.sourceHash;
    const record = ov as unknown as Record<string, unknown>;
    const carried = new Set(CARRIED_DETACHED);
    for (const [media, details] of Object.entries(MEDIA_DETAILS)) {
      if (record[media] !== undefined) for (const key of details) carried.add(key);
    }
    const detached = (ov.detached ?? []).filter(
      // Tracking is stored in the units of the size it was set at, so only none of it means the same here.
      (key) => carried.has(key) && record[key] !== undefined && (key !== 'letterSpacing' || record[key] === 0)
    );
    if (detached.length > 0) {
      next.detached = detached;
      for (const key of detached) (next as unknown as Record<string, unknown>)[key] = record[key];
    }
    if (Object.keys(next).length > 0) out[locale] = next;
  }
  return out;
}

/**
 * A phrase read off the screenshot as one layer, with the translations of the
 * layers it was read from.
 *
 * A language gets the phrase only when every part has its own words there, or
 * is switched off there. Half translated, it would read in two languages at
 * once, so instead it shows as not translated, which the check reports.
 */
function sourcedPhrase(board: ArtboardState, phrase: Phrase): Sourced<TextElementProps> {
  const { lead, parts, content, join } = phrase;
  if (parts.length === 1) return { element: lead, overrides: carriedOverrides(board, lead.id) };
  const perPart = parts.map((part) => ({ part, overrides: carriedOverrides(board, part.id) }));
  const locales = new Set(perPart.flatMap((entry) => Object.keys(entry.overrides)));
  const overrides: Record<string, ElementLocaleOverride> = {};
  for (const locale of locales) {
    const own = new Map(perPart.map((entry) => [entry.part, entry.overrides[locale]]));
    const shown = parts.filter((part) => !own.get(part)?.hidden);
    if (shown.some((part) => !own.get(part)?.content?.trim())) continue;
    const { hidden: _hidden, sourceHash: _stamp, ...type } = own.get(lead) ?? {};
    if (shown.length === 0) {
      overrides[locale] = { ...type, hidden: true };
      continue;
    }
    const stamps = shown.map((part) => ({ part, stamp: own.get(part)!.sourceHash }));
    const stale = stamps.find(({ part, stamp }) => stamp && stamp !== hash32(part.content));
    const allStamped = stamps.every(({ stamp }) => !!stamp);
    // Stale if any part was; current if every part was stamped current; no
    // stamp at all when some part never had one, like the parts themselves.
    const sourceHash = stale ? stale.stamp : allStamped ? hash32(content) : undefined;
    overrides[locale] = {
      ...type,
      content: join((part) => (shown.includes(part) ? own.get(part)!.content! : '')),
      origin: shown.some((part) => own.get(part)!.origin !== 'auto') ? 'manual' : 'auto',
      ...(sourceHash ? { sourceHash } : {}),
    };
  }
  return { element: { ...lead, content }, overrides };
}

/**
 * The app name the add dialog starts with: the project's name without the
 * " Copy" a template adds to it. Some templates are named after a look rather
 * than an app, and "Editors Choice" set as the app name fails the store check
 * on every design, so a name the check turns away starts the field empty.
 */
export function suggestedAppName(projectName: string): string {
  const name = projectName.replace(/\s+copy(?:\s+\d+)?$/i, '').trim();
  return breaksStoreRules(name) ? '' : name;
}

function groundOf(board: ArtboardState): ProjectLook['ground'] {
  return {
    backgroundColor: board.backgroundColor,
    backgroundType: board.backgroundType,
    backgroundGradient: board.backgroundGradient,
    backgroundImage: board.backgroundImage,
    backgroundImageFit: board.backgroundImageFit,
    backgroundImageTintColor: board.backgroundImageTintColor,
    backgroundImageTintOpacity: board.backgroundImageTintOpacity,
  };
}

/** Wider than it is tall, like a MacBook or a TV, so it goes under the copy and not beside it. */
const isWide = (aspect: number) => aspect > 1;

function aspectOf(device: DeviceFrameElementProps | undefined): number {
  return getDeviceDescriptor(device?.deviceType ?? FALLBACK_DEVICE).nativeAspect;
}

/** A phone on a screenshot. */
interface Phone {
  board: ArtboardState;
  element: DeviceFrameElementProps;
}

/**
 * The phone as a language shows it, or null where it is switched off there,
 * or drawn see-through. Null `entry` is the base language.
 */
function phoneIn({ board, element }: Phone, entry: LocaleEntry | null): DeviceFrameElementProps | null {
  const ov = entry ? board.localized?.[entry.code]?.[element.id] : undefined;
  if (ov?.hidden) return null;
  const shown = entry ? (resolveElementForLocale(element, ov, entry, { fit: false }) as DeviceFrameElementProps) : element;
  return (shown.opacity ?? 1) > 0 ? shown : null;
}

/** True for a flat phone whose picture is moved wholly out of its screen, so it shows none of it. A 3D one draws all of it. */
function pictureOutOfScreen(device: DeviceFrameElementProps): boolean {
  if (isDevice3dStyle(device.styleType) || !device.screenshotRect) return false;
  const { left, top, width, height } = device.screenshotRect;
  return !(left < 100 && left + width > 0 && top < 100 && top + height > 0);
}

/**
 * A phone's overrides on a screenshot as a design's screen takes them: the
 * picture each language shows in it and how it sits there, and not how the
 * screenshot draws the phone, so one faded there is not faded in the design.
 * A language that switches the phone off, or draws it see-through, has the
 * screen switched off.
 */
function screenOverrides(phone: Phone, locales: LocaleEntry[]): Record<string, ElementLocaleOverride> {
  const out = carriedOverrides(phone.board, phone.element.id);
  for (const [code, ov] of Object.entries(out)) {
    const next = { ...ov } as Record<string, unknown>;
    for (const key of DRAWN_ONLY) delete next[key];
    const detached = (ov.detached ?? []).filter((key) => !(DRAWN_ONLY as readonly string[]).includes(key));
    if (detached.length > 0) next.detached = detached;
    else delete next.detached;
    if (Object.keys(next).length > 0) out[code] = next as ElementLocaleOverride;
    else delete out[code];
  }
  for (const entry of locales) {
    if (!phoneIn(phone, entry)) out[entry.code] = { ...out[entry.code], hidden: true };
  }
  return out;
}

/** How a layer is drawn over and above what it is: faded, with a shadow, blurred. */
const DRAWN_ONLY = ['opacity', 'shadow', 'blur'] as const;

const sameRect = (one: NonNullable<DeviceFrameElementProps['screenshotRect']>, other: NonNullable<DeviceFrameElementProps['screenshotRect']>) =>
  one.left === other.left && one.top === other.top && one.width === other.width && one.height === other.height;

/**
 * A language's override for a design's screen that shows the picture its own
 * phone shows, set in the frame the way that phone shows it. Where that is how
 * the screen shows it anyway, the placement stays the design's, so moving or
 * zooming the picture there moves it in the language too.
 */
function placedAs(
  ov: ElementLocaleOverride | undefined,
  own: DeviceFrameElementProps,
  design: DeviceFrameElementProps
): ElementLocaleOverride | undefined {
  const next = { ...ov } as Record<string, unknown>;
  delete next.screenshotRect;
  delete next.screenshotObjectFit;
  const detached = (ov?.detached ?? []).filter((key) => key !== 'screenshotRect' && key !== 'screenshotObjectFit');
  const rect = shownRect(own);
  if (!sameRect(rect, shownRect(design))) {
    detached.push('screenshotRect');
    next.screenshotRect = rect;
  }
  const fit = own.screenshotObjectFit ?? 'cover';
  if (fit !== (design.screenshotObjectFit ?? 'cover')) {
    detached.push('screenshotObjectFit');
    next.screenshotObjectFit = fit;
  }
  if (detached.length > 0) next.detached = detached;
  else delete next.detached;
  return Object.keys(next).length > 0 ? (next as ElementLocaleOverride) : undefined;
}

/** The screen for a place when there are fewer than places: the first keeps its place to itself, and the others come round again. */
function roundAgain<T>(list: T[], index: number): T | undefined {
  if (index < list.length || list.length < 2) return list[index] ?? list[0];
  return list[1 + ((index - 1) % (list.length - 1))];
}

/** A screenshot set in its frame the way a new one is: all of it, filling the screen. */
const WHOLE_SCREEN = { left: 0, top: 0, width: 100, height: 100 };

/**
 * Where the picture sits in the screen of a phone as it is drawn. A 3D phone
 * draws all of its picture whatever it says, so a flat copy of it does too.
 */
function shownRect(device: DeviceFrameElementProps): NonNullable<DeviceFrameElementProps['screenshotRect']> {
  return { ...(isDevice3dStyle(device.styleType) ? WHOLE_SCREEN : device.screenshotRect ?? WHOLE_SCREEN) };
}

/**
 * A language showing the picture another phone shows in it, set in its frame
 * the way it is set there, so a picture zoomed in one phone is not zoomed in
 * the design because another one was.
 */
function shownFrom(phone: Phone, entry: LocaleEntry): ElementLocaleOverride {
  const shown = phoneIn(phone, entry)!;
  const media = withLanguageMedia(undefined, 'screenshotSrc', shown.screenshotSrc ?? '', shown as unknown as Record<string, unknown>);
  const origin = phone.board.localized?.[entry.code]?.[phone.element.id]?.origin;
  return {
    ...media,
    detached: [...(media.detached ?? []), 'screenshotRect', 'screenshotObjectFit'],
    screenshotRect: shownRect(shown),
    screenshotObjectFit: shown.screenshotObjectFit ?? 'cover',
    ...(origin ? { origin } : {}),
  } as ElementLocaleOverride;
}

/**
 * Up to five screens for a design: as many as the first on each screenshot,
 * or all of them when that gives fewer than a row takes. The app's own fill
 * the places first, the first on each screenshot before the others, and stock
 * screens only the places left. They all stand the way the first screenshot
 * of the app does, or the first stock screen in a project with none, because
 * a laptop in a row of phones comes out tiny.
 *
 * Each language picks its own, from what the phones show in it, as that
 * language shows them: a phone a language turns into an iPad is an iPad
 * there. A phone with no picture there is passed over. The pictures a
 * language has of its own come before the ones it shows from the base
 * language, a copy of an old base's that a copy between projects kept among
 * them, and those before stock screens, each in the order of the
 * screenshots. So a phone with a screenshot in German only is German's first
 * screen, and English takes its first from the next screenshot. A design's
 * screen is the base language's, and shows in each other language the first
 * of all that language's screens that fits its frame and no place before it
 * took, in the frame the way it is shown there. Where a language has none
 * that fits, the screen shows what its own phone shows in that language,
 * switched off or empty included, and is switched off where that phone is
 * another shape there. A 3D phone draws all of its picture, so the screen
 * does too.
 */
function screensOn(shots: ArtboardState[], locales: LocaleEntry[]): Sourced<DeviceFrameElementProps>[] {
  const phones: Phone[][] = shots.map((board) =>
    board.elements
      .filter((el): el is DeviceFrameElementProps => el.type === 'device' && !el.hidden)
      .map((element) => ({ board, element }))
  );
  const languages: (LocaleEntry | null)[] = [null, ...locales];
  const shows = (phone: Phone, entry: LocaleEntry | null) => {
    const shown = phoneIn(phone, entry);
    return shown && !pictureOutOfScreen(shown) ? screenOf(shown) : 'none';
  };
  // 0 for a picture the language has of its own, 1 for one of the app's it
  // shows from the base language, 2 for a stock screen. A picture marked a
  // copy of the one it was made from, as a copy into a project with another
  // base keeps for a frame the new base's would not fit, is one from a base.
  const rank = (phone: Phone, entry: LocaleEntry | null) => {
    if (shows(phone, entry) !== 'own') return 2;
    const ov = entry ? phone.board.localized?.[entry.code]?.[phone.element.id] : undefined;
    return ov?.screenshotSrc !== undefined && ov.sourceHash !== hash32(ov.screenshotSrc) ? 0 : 1;
  };
  let first: DeviceFrameElementProps | undefined;
  for (const wanted of [(screen: string) => screen === 'own', (screen: string) => screen !== 'none']) {
    for (const entry of languages) {
      const phone = first ? undefined : phones.flat().find((one) => wanted(shows(one, entry)));
      if (phone) first = phoneIn(phone, entry)!;
    }
  }
  if (!first) return [];
  const wide = isWide(aspectOf(first));
  // Every screen a language shows, best first, and how many of them make a row.
  const ranked = languages.map((entry) => {
    const on = phones.map((board) =>
      board.filter((phone) => {
        const shown = phoneIn(phone, entry);
        return !!shown && shows(phone, entry) !== 'none' && isWide(aspectOf(shown)) === wide;
      })
    );
    const best = (list: Phone[]) => [...list].sort((a, b) => rank(a, entry) - rank(b, entry));
    const firsts = on.flatMap((board) => best(board).slice(0, 1));
    const others = on.flat().filter((phone) => !firsts.includes(phone));
    return {
      all: [0, 1, 2].flatMap((wanted) => [...firsts, ...others].filter((phone) => rank(phone, entry) === wanted)),
      row: Math.min(MAX_ROW, firsts.length < MIN_ROW ? on.flat().length : firsts.length),
    };
  });
  const picks = ranked.map(({ all, row }) => all.slice(0, row));

  const count = Math.max(...picks.map((picked) => picked.length));
  const places = Array.from({ length: count }, (_, index) => {
    const base = roundAgain(picks[0], index);
    if (base) return { base, frame: base, device: base.element };
    // A place no screen of the base language's has takes the frame of another
    // language's, as that language shows it, and the example screen in the
    // base language.
    const at = picks.findIndex((picked) => roundAgain(picked, index));
    const frame = roundAgain(picks[at], index)!;
    return { base, frame, device: phoneIn(frame, languages[at])! };
  });
  const theirs = locales.map((entry, at) => {
    const taken = new Set<Phone>();
    return places.map(({ device }, index) => {
      // Any screen of the language's that fits, those past a row's worth too:
      // a place for an iPad takes the one iPad screen however far down it is.
      const fits = ranked[at + 1].all.filter((phone) => sameShape(phoneIn(phone, entry)!, device));
      const pick = fits.find((phone) => !taken.has(phone)) ?? roundAgain(fits, index);
      if (pick) taken.add(pick);
      return pick;
    });
  });
  return places.map(({ base, frame, device }, index) => {
    const overrides = screenOverrides(frame, locales);
    const {
      screenshotSrc: _src,
      naturalScreenshotWidth: _w,
      naturalScreenshotHeight: _h,
      screenshotRect: _rect,
      screenshotObjectFit: _fit,
      ...bare
    } = device;
    const element = base ? base.element : (bare as DeviceFrameElementProps);
    locales.forEach((entry, at) => {
      const phone = theirs[at][index];
      const own = phoneIn(frame, entry);
      if (phone && (phone !== frame || !base)) {
        overrides[entry.code] = shownFrom(phone, entry);
      } else if (!phone && own && !sameShape(own, device)) {
        overrides[entry.code] = { hidden: true };
      } else if (own) {
        // As its own phone shows it there: all of it where that is 3D.
        const placed = placedAs(overrides[entry.code], own, element);
        if (placed) overrides[entry.code] = placed;
        else delete overrides[entry.code];
      }
    });
    return { element, overrides };
  });
}

/**
 * Read the look off the first screenshot artboard: ground, type, headline and
 * subheadline, plus the screens of the project. A first screenshot with no
 * headline gives its ground, and the next one that has a headline gives the
 * words.
 */
export function readProjectLook(artboards: ArtboardState[], appName: string): ProjectLook {
  const shots = screenshotBoards(artboards);
  const first = shots[0];
  const copy = readProjectCopy(shots.slice(0, 5), appName);
  const locales = getLocalization(artboards)?.locales ?? [];

  const ground = first ? groundOf(first) : FALLBACK_GROUND;
  const pictureGround = !!first?.backgroundImage;
  const tone = groundTone(ground);

  // The app name as the screenshot sets it. It is never the headline, but on a
  // screenshot with no other copy it is the only type there is to go by.
  const wordmarkEl = first ? wordmarkOn(first, appName) : undefined;
  const typeEl = copy?.headline.lead ?? wordmarkEl;

  return {
    appName: appName.trim() || 'Your App',
    ground,
    // A picture can be any colour, so trust the type the user set over it.
    darkGround: pictureGround && typeEl ? !isDark(typeEl.color) : isDark(tone),
    pictureGround,
    fontFamily: typeEl?.fontFamily || FALLBACK_FONT,
    textColors: copy?.headline.colors ?? [typeEl?.color ?? readableOn(tone)],
    lineColor: copy?.subhead?.colors[0] ?? null,
    nameStyle: wordmarkEl
      ? {
          fontFamily: wordmarkEl.fontFamily || typeEl?.fontFamily || FALLBACK_FONT,
          color: wordmarkEl.color,
          ...(wordmarkEl.fontWeight ? { fontWeight: wordmarkEl.fontWeight } : {}),
          ...(wordmarkEl.fontStyle ? { fontStyle: wordmarkEl.fontStyle } : {}),
        }
      : null,
    headline: copy && sourcedPhrase(copy.board, copy.headline),
    subhead: copy?.subhead ? sourcedPhrase(copy.board, copy.subhead) : null,
    devices: screensOn(shots, locales),
    locales,
  };
}

// --- type -------------------------------------------------------------------

/** The name on one line, then over two lines and over three where it has the words for it. */
function nameBreaks(name: string, face: Face): string[] {
  const over = (lines: number) =>
    waysToBreak(name, lines, (line) => roughWidth(line, face))
      .slice(0, 1)
      .map((way) => way.content);
  return [name, ...over(2), ...over(3)];
}

// --- element builders --------------------------------------------------------

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

const round = Math.round;

/**
 * A text layer in the face it was fitted in. The size, the tracking and the
 * box width are rounded here the way typeFit.ts rounds them to measure, so the
 * canvas wraps the copy where the fit said it would.
 */
function textElement(args: {
  id: string;
  name: string;
  box: Box;
  content: string;
  glyph: number;
  color: string;
  face: Face;
  align: 'left' | 'center';
}): TextElementProps {
  const { face } = args;
  const fontSize = storedFontSize(args.glyph);
  return {
    id: args.id,
    type: 'text',
    name: args.name,
    position: { x: round(args.box.x), y: round(args.box.y) },
    size: { width: round(args.box.w), height: Math.ceil(args.box.h) },
    rotation: 0,
    scale: 1,
    content: args.content,
    fontSize,
    color: args.color,
    fontFamily: face.fontFamily,
    fontWeight: face.fontWeight,
    ...(face.fontStyle && face.fontStyle !== 'normal' ? { fontStyle: face.fontStyle } : {}),
    textAlign: args.align,
    lineHeight: face.lineHeight,
    ...(face.tracking ? { letterSpacing: storedTracking(fontSize, face.tracking) } : {}),
  };
}

function deviceElement(
  id: string,
  box: Box,
  source: Sourced<DeviceFrameElementProps> | undefined,
  look: ProjectLook
): DeviceFrameElementProps {
  const from = source?.element;
  return {
    id,
    type: 'device',
    name: 'Phone',
    position: { x: round(box.x), y: round(box.y) },
    size: { width: round(box.w), height: round(box.h) },
    rotation: 0,
    scale: 1,
    deviceType: from?.deviceType ?? FALLBACK_DEVICE,
    // Flat, whatever the screenshots use: a 3D frame spends a WebGL context
    // everywhere it is drawn, and the add dialog draws a dozen of these.
    styleType: 'normal',
    ...(from?.frameColor ? { frameColor: from.frameColor } : {}),
    ...(from?.frameOpacity !== undefined ? { frameOpacity: from.frameOpacity } : {}),
    ...(from?.frameStyle ? { frameStyle: from.frameStyle } : {}),
    ...(from?.notchColor ? { notchColor: from.notchColor } : {}),
    screenshotSrc: from?.screenshotSrc ?? (look.darkGround ? EXAMPLE_SCREENS.dark : EXAMPLE_SCREENS.light),
    screenshotObjectFit: from?.screenshotObjectFit ?? 'cover',
    screenshotRect: from ? shownRect(from) : { ...WHOLE_SCREEN },
    ...(from?.naturalScreenshotWidth
      ? { naturalScreenshotWidth: from.naturalScreenshotWidth, naturalScreenshotHeight: from.naturalScreenshotHeight }
      : {}),
    ...(from?.hidden ? { hidden: true } : {}),
  };
}

// --- composition -------------------------------------------------------------

/** What a composition hands back: elements plus which source each copy came from. */
interface Composed {
  elements: ArtboardElement[];
  /** new element id -> the overrides it inherits */
  inherited: Record<string, Record<string, ElementLocaleOverride>>;
  /** ids of text elements that hold the app name, which reads the same in every language */
  nameIds: string[];
}

interface Ctx {
  kind: CreativeAssetKind;
  look: ProjectLook;
  /** Apple's art safe area, the part every device shows. */
  area: PixelRect;
  /**
   * Where the copy goes: the art safe area, pulled in a little so the type
   * keeps a margin on a screen that shows no more than the safe area. The top
   * of a universal image's safe area shows upside down above the header on an
   * iPhone, so there the copy starts under that part.
   */
  safe: PixelRect;
  /** What an iPhone shows of the board. The screens are sized for this. */
  shown: PixelRect;
  /** Where the side bar of an iPhone Duo starts over a header. Null for search art, which nothing lies over. */
  bar: number | null;
  size: { width: number; height: number };
  /** Smallest glyph that still reads where this board shows smallest. */
  minGlyph: number;
  /** The colours the name and the headline are set in on this ground. */
  nameColor: string;
  textColor: string;
  /** The colour of a small line under type of the colour `over`. */
  lineColor: (over: string) => string;
  /** How many screens a row gets. */
  row: number;
  /**
   * Art that is being laid out again already has its lines. The name or the
   * headline gives up size, and a wide screen starts lower, before a line
   * under it is left out.
   */
  keepLines: boolean;
  id: (part: string) => string;
  out: Composed;
}

const NAME_LINE_HEIGHT = 1.08;
/** A text box is this much taller than its lines, for a browser that draws a face a little further out than it was measured. */
const BOX_SLACK = 1.12;
/** The app name's type at its biggest, as a share of the height the name is given, and the gap under it as a share of its type. */
const NAME_FILL = 0.92;
const NAME_GAP = 0.22;
/** A face whose tails hang further out of a line than this, in ems, is a tall one. Those are script faces, and others stay under a tenth of an em. */
const TALL_FACE = 0.15;
/** How much of its column's height the app name may take when it stands alone. The column on a universal image is a short one. */
const NAME_ALONE_SHARE: Record<CreativeAssetKind, number> = { header: 0.62, search: 0.62, universal: 0.76 };
/** The size, in times the smallest that reads, from which a name or a headline gains less by being bigger: 20pt on an iPhone. */
const GOOD_SIZE = 20 / 11;
/**
 * How far under the size that reads a name or a headline may go, as a share of
 * it, when that is the only way to set it whole.
 */
const LAST_RESORT_SHARE = 0.5;

/** The least height of a text box that holds copy fitted this way: its lines, and their tails at both ends. The box cuts off the rest. */
const leastHeight = ({ glyph, ems, tails }: GlyphFit) => linesHeight(1, glyph, ems) + 2 * tails;

/** The height its box gets: a little more than its lines while `room` allows, and never less than it needs. */
function boxHeight(fit: GlyphFit, room = Infinity): number {
  return Math.max(leastHeight(fit), Math.min(room, fit.glyph * fit.ems * BOX_SLACK));
}

/** The space a line keeps to the tails over it, as a share of their type. */
const UNDER_TAILS = 0.1;

/**
 * The space under a box `h` tall to the line below it, where copy with no
 * tails to speak of gets `share` of its type. A box that is taller for its
 * tails has some of that space inside it already.
 */
function gapUnder(fit: GlyphFit, h: number, share: number): number {
  const inside = Math.max(0, h - fit.glyph * fit.ems * BOX_SLACK) / 2;
  return Math.max(fit.glyph * UNDER_TAILS, fit.glyph * share - inside);
}

/** The face the app name is set in: the screenshots' own wordmark when they have one. */
function nameFace(look: ProjectLook): Face {
  const brand = look.nameStyle;
  return {
    fontFamily: brand?.fontFamily ?? look.fontFamily,
    fontWeight: brand?.fontWeight ?? '700',
    fontStyle: brand?.fontStyle,
    lineHeight: NAME_LINE_HEIGHT,
    tracking: -0.02,
  };
}

/** `fits` is false when the column has no room for the name at a size that reads. */
interface NameFit extends GlyphFit {
  content: string;
  face: Face;
  /** The height of its text box. */
  h: number;
}

/**
 * The app name at the largest size its column takes, on one line, two or
 * three. More lines win only when they set the name clearly bigger, which a
 * name of two or three words needs in a safe area as small as the universal
 * one.
 *
 * The name is never left out and never cut. One with no room at a size that
 * reads wraps over as many lines as `room` holds, and after that it gives up
 * size, down to half of it. Under 10pt on an iPhone the store check says the
 * name is small, and the user can shorten it or move it. A name cut off by its
 * own box reads as a fault in the design. The tails of a script face may go
 * out of the column too, as far as `room`: they need a third of a line above
 * and below it, and inside the column the name would come out small.
 */
function fitName(ctx: Ctx, column: Box, maxGlyph: number, room = column.h): NameFit {
  const own = nameFace(ctx.look);
  const name = ctx.look.appName;
  let best: Omit<NameFit, 'h'> | null = null;
  for (const content of nameBreaks(name, own)) {
    const face = linesApart(content, own);
    const fit = fitGlyph(content, { width: column.w, height: column.h, room }, {
      max: maxGlyph,
      min: ctx.minGlyph,
      maxLines: content.split('\n').length,
      face,
    });
    if (fit.fits && (!best || fit.glyph > best.glyph * 1.15)) best = { ...fit, content, face };
  }
  if (best) return { ...best, h: boxHeight(best) };
  const face = linesApart(name, own, true);
  const last = fitGlyph(name, { width: column.w, height: room }, {
    max: ctx.minGlyph,
    min: ctx.minGlyph * LAST_RESORT_SHARE,
    maxLines: Infinity,
    face,
  });
  return { ...last, fits: false, content: name, face, h: boxHeight(last, room) };
}

/** A text layer as it was added: its box, and how the type was fitted in it. */
type Added = Box & GlyphFit;

/**
 * The app name, set big, centred or left-aligned at the top of a column.
 * `room` is the height its tails may reach into, and that it may wrap into
 * when the column itself is too small.
 */
function addName(ctx: Ctx, column: Box, opts: { align: 'left' | 'center'; maxGlyph: number; room?: number }): Added {
  const fit = fitName(ctx, column, opts.maxGlyph, opts.room);
  const box = { x: column.x, y: column.y, w: column.w, h: fit.h };
  const id = ctx.id('name');
  ctx.out.elements.push(
    textElement({
      id,
      name: 'App name',
      box,
      content: fit.content,
      glyph: fit.glyph,
      color: ctx.nameColor,
      face: fit.face,
      align: opts.align,
    })
  );
  ctx.out.nameIds.push(id);
  return { ...fit, ...box };
}

interface CopyOpts {
  align: 'left' | 'center';
  maxGlyph: number;
  minGlyph: number;
  maxLines: number;
  weight: string;
  /** Set softer, as the line under type of this colour. */
  under?: string;
  /**
   * Never left out. Copy with no room at `minGlyph` takes more lines, and
   * after that goes under it, the way the app name does.
   */
  required?: boolean;
}

/**
 * The face the project's own copy is set in, bold for a headline and regular
 * for the line under it, or the face each of them had on art laid out again.
 */
function copyFace(look: ProjectLook, weight: string): Face {
  const regular = weight === '400';
  const own = look.copyStyles?.[regular ? '400' : '700'];
  return {
    fontFamily: own?.fontFamily || look.fontFamily,
    fontWeight: own?.fontWeight ?? weight,
    ...(own?.fontStyle ? { fontStyle: own.fontStyle } : {}),
    lineHeight: regular ? 1.3 : 1.1,
    tracking: regular ? 0 : -0.015,
  };
}

/** A layer's copy in a language the project exports, and the face it is drawn in there. */
interface Translation extends SetCopy {
  entry: LocaleEntry;
  ov: ElementLocaleOverride;
}

/**
 * The translations of a text layer, in the languages the project exports. A
 * language with a script of its own draws them in another face, and one can
 * have a weight or a line height that was set apart for it.
 */
function translations(ctx: Ctx, text: TextElementProps, overrides: Record<string, ElementLocaleOverride> = {}): Translation[] {
  return ctx.look.locales.flatMap((entry) => {
    const ov = overrides[entry.code];
    if (ov?.content === undefined || ov.hidden) return [];
    const shown = resolveElementForLocale(text, ov, entry, { fit: false }) as TextElementProps;
    return [{ entry, ov, content: shown.content, face: faceOf(shown) }];
  });
}

/** The override of a language that sets its lines further apart than the base copy does. */
function withLineHeight(ov: ElementLocaleOverride, lineHeight: number): ElementLocaleOverride {
  return { ...ov, lineHeight, detached: [...(ov.detached ?? []).filter((key) => key !== 'lineHeight'), 'lineHeight'] };
}

/**
 * Copy in its column, before it is added: a line under the name or the
 * headline, or a headline that fits no other way. Every language shares the
 * box, and a line this small has no size to give up, so it is set at a size at
 * which all of them fit.
 */
function fitCopy(ctx: Ctx, source: Sourced<TextElementProps>, column: Box, opts: CopyOpts) {
  const { content, overrides } = rebroken(source, onOneLine);
  // The box breaks these lines, so any word can come under any other.
  const face = linesApart(content, copyFace(ctx.look, opts.weight), true);
  const draft = textElement({ id: '', name: '', box: column, content, glyph: opts.minGlyph, color: ctx.textColor, face, align: opts.align });
  const others = translations(ctx, draft, overrides).map((one) => ({ ...one, face: linesApart(one.content, one.face, true), drawn: one.face }));
  const box = { width: column.w, height: column.h };
  let fit = fitGlyph(content, box, { max: opts.maxGlyph, min: opts.minGlyph, maxLines: opts.maxLines, face, others });
  if (!fit.fits && opts.required) {
    const last = fitGlyph(content, box, {
      max: opts.minGlyph,
      min: opts.minGlyph * LAST_RESORT_SHARE,
      maxLines: Infinity,
      face,
      others,
    });
    fit = { ...last, fits: false };
  }
  return { face, others, fit };
}

/**
 * The least height a line of copy needs under a name or a headline: its box at
 * the smallest size that reads. Null when it has no room at that size even
 * with the column to itself.
 */
function leastRoom(ctx: Ctx, source: Sourced<TextElementProps>, column: Box, opts: CopyOpts): number | null {
  const least = fitCopy(ctx, source, column, { ...opts, maxGlyph: opts.minGlyph });
  return least.fit.fits ? boxHeight(least.fit, column.h) : null;
}

/**
 * A copied line of the project's own copy (its headline or subheadline), with
 * that element's translations.
 */
function addCopy(ctx: Ctx, source: Sourced<TextElementProps>, part: string, column: Box, opts: CopyOpts): Added {
  const { face, others, fit } = fitCopy(ctx, source, column, opts);
  const faces = new Map(others.map((one) => [one.entry.code, one.face]));
  const { content, overrides } = rebroken(source, (own, locale) => evenLines(own, fit.glyph, column.w, faces.get(locale) ?? face, fit.lines));
  for (const { entry, face: own, drawn } of others) {
    const ov = overrides[entry.code];
    if (own.lineHeight > drawn.lineHeight && linesIn(ov.content!, fit.glyph, column.w, own) > 1) {
      overrides[entry.code] = withLineHeight(ov, own.lineHeight);
    }
  }
  const box = { x: column.x, y: column.y, w: column.w, h: boxHeight(fit, column.h) };
  const id = ctx.id(part);
  ctx.out.elements.push(
    textElement({
      id,
      name: opts.weight === '400' ? 'Subheadline' : 'Headline',
      box,
      content,
      glyph: fit.glyph,
      color: opts.under ? ctx.lineColor(opts.under) : ctx.textColor,
      face,
      align: opts.align,
    })
  );
  if (Object.keys(overrides).length > 0) ctx.out.inherited[id] = overrides;
  return { ...fit, ...box };
}

/**
 * Copy with other line breaks, in every language. `broken` gets the copy and
 * its language, an empty string for the base one, and `content` is the base
 * copy when that is broken already. A translation that was current for the old
 * base text is stamped again against the new one, so other breaks alone never
 * make it read "changed since this was translated"; one that was already
 * behind keeps its old stamp and stays flagged.
 */
function rebroken(
  source: Sourced<TextElementProps>,
  broken: (content: string, locale: string) => string,
  content = broken(source.element.content, '')
): { content: string; overrides: Record<string, ElementLocaleOverride> } {
  const original = source.element.content;
  const was = hash32(original);
  const overrides: Record<string, ElementLocaleOverride> = {};
  for (const [locale, ov] of Object.entries(source.overrides)) {
    overrides[locale] = {
      ...ov,
      ...(ov.content !== undefined ? { content: broken(ov.content, locale) } : {}),
      ...(ov.sourceHash && ov.sourceHash === was ? { sourceHash: hash32(content) } : {}),
    };
  }
  return { content, overrides };
}

/**
 * The screen for a place in a design. With fewer screens than places the first
 * keeps its place to itself, and the others come round again.
 */
function screenAt(look: ProjectLook, index: number): Sourced<DeviceFrameElementProps> | undefined {
  const screens = look.devices;
  if (index < screens.length || screens.length < 2) return screens[index] ?? screens[0];
  return screens[1 + ((index - 1) % (screens.length - 1))];
}

function aspectAt(ctx: Ctx, index: number): number {
  return aspectOf(screenAt(ctx.look, index)?.element);
}

function addDevice(ctx: Ctx, part: string, box: Box, index: number): void {
  const source = screenAt(ctx.look, index);
  const id = ctx.id(part);
  ctx.out.elements.push(deviceElement(id, box, source, ctx.look));
  if (source && Object.keys(source.overrides).length > 0) ctx.out.inherited[id] = source.overrides;
}

/**
 * Stand the stack of copy added since `from`, from the box `first` down to the
 * box `last` and built down from the top of `column`, level with the middle:
 * the safe area's own when it has all of the height the copy may use, and the
 * column's when that is a part of it. Tall copy on a universal image stands
 * lower, because it starts under the top of the column whatever its height.
 *
 * It goes by the lines and not by the room the boxes keep for tails, or a
 * name in a script face would stand low over its tagline.
 */
function centreStack(ctx: Ctx, from: number, column: Box, first: Added, last = first): void {
  const { area, safe } = ctx;
  const middle = column.h < safe.height ? column.y + column.h / 2 : area.y + area.height / 2;
  const height = last.y + last.h - column.y;
  const down = Math.max(0, middle - (height + first.tails - last.tails) / 2 - column.y);
  for (const el of ctx.out.elements.slice(from)) el.position = { x: el.position.x, y: round(el.position.y + down) };
}

/**
 * App name plus, when the project has one and it fits, its headline under it,
 * as one block centred in `column`. `nameShares` are the shares of the column
 * the name may have, tried in turn until the line under it fits. On a safe
 * area too small for a second line at a size that reads, the name takes the
 * column alone. False when there is a line and it had no room.
 */
function nameStack(
  ctx: Ctx,
  column: Box,
  opts: { align: 'left' | 'center'; nameShares: number[]; tagline: boolean; keepLine: boolean }
): boolean {
  const from = ctx.out.elements.length;
  const tagline = opts.tagline ? ctx.look.headline ?? ctx.look.subhead : null;
  if (tagline) {
    const lineBase: CopyOpts = {
      align: opts.align,
      maxGlyph: ctx.minGlyph,
      minGlyph: ctx.minGlyph,
      maxLines: 2,
      weight: '400',
      under: ctx.nameColor,
    };
    /** The name in `share` of the column with the line under it, on up to `lines` lines. False, with nothing added, when they do not both fit. */
    const stack = (share: number, lines = lineBase.maxLines): boolean => {
      const nameColumn = { ...column, h: column.h * share };
      const fitted = fitName(ctx, nameColumn, nameColumn.h * NAME_FILL, column.h);
      const top = column.y + fitted.h + gapUnder(fitted, fitted.h, NAME_GAP);
      const lineColumn = { x: column.x, y: top, w: column.w, h: column.y + column.h - top };
      const lineOpts: CopyOpts = { ...lineBase, maxGlyph: Math.max(fitted.glyph * 0.4, ctx.minGlyph), maxLines: lines };
      // A name that needs more than its share of the column leaves the line no room.
      if (!fitted.fits || lineColumn.h <= 0 || !fitCopy(ctx, tagline, lineColumn, lineOpts).fit.fits) return false;
      const name = addName(ctx, nameColumn, { align: opts.align, maxGlyph: nameColumn.h * NAME_FILL, room: column.h });
      centreStack(ctx, from, column, name, addCopy(ctx, tagline, 'tagline', lineColumn, lineOpts));
      return true;
    };
    if (opts.nameShares.some((share) => stack(share))) return true;
    // A line that has to stay gets its least room, on more rows than a new
    // design gives it, and the name has what that leaves. The tails of a
    // script face take the room of another line, so under one of those a new
    // design does the same, as long as the name is still a good size.
    const { tall } = inkReach(ctx.look.appName, nameFace(ctx.look));
    // The name's box and the gap under it, as a share of the height the name
    // is given: about 1.32 without tails.
    const glyph = ctx.minGlyph * GOOD_SIZE;
    const fit: GlyphFit = { glyph, lines: 1, fits: true, ems: NAME_LINE_HEIGHT, tails: glyph * tall };
    const h = boxHeight(fit);
    const taken = (NAME_FILL * (h + gapUnder(fit, h, NAME_GAP)) * 1.005) / glyph;
    const least = opts.keepLine ? 0 : (GOOD_SIZE * ctx.minGlyph) / NAME_FILL / column.h;
    for (const lines of opts.keepLine ? [2, 3, 4] : tall > TALL_FACE ? [2] : []) {
      const room = leastRoom(ctx, tagline, column, { ...lineBase, maxLines: lines });
      const share = room === null ? 0 : (column.h - room) / taken / column.h;
      if (share > least && share < opts.nameShares[0] && stack(share, lines)) return true;
    }
  }
  const alone = { ...column, h: column.h * NAME_ALONE_SHARE[ctx.kind] };
  centreStack(ctx, from, column, addName(ctx, alone, { align: opts.align, maxGlyph: alone.h * NAME_FILL, room: column.h }));
  return !tagline;
}

/**
 * How big a headline may be set on one line, on two, and on more, as a share
 * of the height the copy may use. One word at the size of three lines looks
 * lost.
 */
const HEADLINE_SHARES = [0.36, 0.32, 0.26];
/** More lines than this is a paragraph. Only a headline that fits no other way gets them. */
const MOST_LINES = 4;

/** A way to break a headline into lines. */
interface Breaking {
  content: string;
  lines: number;
  /** How badly it reads, 0 for even lines (lineBreaks.ts). Breaks someone typed are only judged by where they are. */
  cost: number;
  /** The breaks the words came with. */
  own: boolean;
  /** A short list with a line for each item, and without the dots that were between them. */
  list: boolean;
}

/** Every design breaks the same headline, in every language, and again on each keystroke in the name field. */
const knownBreaks = new Map<string, Breaking[]>();

/**
 * The ways a headline can be broken: as it was typed, and over one line to
 * four where it reads best. A headline that is a short list with dots between
 * the items can also give each item a line, and then the dots go.
 *
 * `again` is for art that is being laid out again. The breaks on it are the
 * ones to keep, and its dots stay.
 */
function headlineBreaks(content: string, face: Face, again: boolean, most = MOST_LINES): Breaking[] {
  const key = [content, face.fontWeight, face.tracking, again, most].join('\u0000');
  const known = knownBreaks.get(key);
  if (known) return known;
  const typed = content.split('\n').map((line) => line.trim());
  const ways: Breaking[] = [];
  if (breaksAnywhere(content)) {
    // The browser wraps it, inside the breaks it came with.
    for (let lines = Math.min(typed.length, most); lines <= most; lines++) {
      ways.push({ content, lines, cost: 0, own: false, list: false });
    }
    return ways;
  }
  if (typed.length > 1 && typed.length <= most && (again || typedInPhrases(content))) {
    ways.push({ content, lines: typed.length, cost: breaksCost(typed), own: true, list: false });
  }
  const items = again ? null : listItems(content);
  if (items && items.length <= most) {
    ways.push({ content: items.join('\n'), lines: items.length, cost: 0, own: false, list: true });
  }
  for (let lines = 1; lines <= most; lines++) {
    for (const way of waysToBreak(content, lines, (line) => roughWidth(line, face)).slice(0, 3)) {
      ways.push({ content: way.content, lines, cost: way.cost, own: false, list: false });
    }
  }
  if (knownBreaks.size > 500) knownBreaks.clear();
  knownBreaks.set(key, ways);
  return ways;
}

/** The face a headline is set in when it is broken this way. */
function headlineFace(look: ProjectLook, way: Breaking): Face {
  return linesApart(way.content, copyFace(look, '700'), breaksAnywhere(way.content));
}

/**
 * What a headline is worth set one way, to choose between them. Size counts
 * most, and above all while it is small. After that come the line under it,
 * the breaks it came with, where it breaks, and having few lines.
 */
function worthOf(way: Breaking, size: number, line: boolean): number {
  const share = size / GOOD_SIZE;
  const bigness = share < 1 ? share ** 2 : 1 + (share - 1) * 0.6;
  const reads = 1 - Math.max(way.cost, -0.2) * 0.55;
  return bigness * reads * (1 - (way.lines - 1) * 0.05) * (way.own ? 1.12 : 1) * (line ? 1.13 : 1);
}

/** A translation can have this many lines. It is drawn smaller than the base copy when it needs them. */
const MOST_TRANSLATED = 6;
/** How much of the tails of a translation its box may cut off, in ems: a little less than the store check lets through. */
const TAILS_LOST = 0.06;
/** How many ways to break a translation are tried in its box before the base copy is set smaller for it. */
const WAYS_TRIED = 5;

/**
 * A translation of the headline, broken for the box of `text`, which is the
 * headline in the base language.
 *
 * One that runs long is drawn smaller there, at the largest size at which its
 * lines fit the height of the box with no word broken in the middle, and they
 * are wrapped again when that lets them be bigger (resolveLocaleFontSize in
 * lib/i18n/project.ts). So each way to break it is judged at the size it would
 * be drawn at, and the ways that would be wrapped again are left out. The best
 * one is often a line longer than the base copy.
 *
 * That size goes by the lines and not by their tails, so a language whose
 * letters need more room than the base copy's gets a line height of its own.
 * An umlaut under a "g" takes a little, and the marks of Thai and Urdu a lot.
 *
 * Returns the few best ways, the best one first.
 */
function translated(ctx: Ctx, text: TextElementProps, base: Breaking, { ov, content, face }: Translation): ElementLocaleOverride[] {
  const glyph = text.fontSize / 0.3;
  const inside = text.size.height - 4;
  /** The type at which `line` fills the width. The space between its letters is the base copy's in px, whatever the size. */
  const across = (line: string) => {
    const spacing = face.tracking * [...line].length;
    return (text.size.width - 4 - spacing * glyph) / (longestLine(line, face) - spacing);
  };
  const biggest = Math.min(glyph, ...unbreakable(content).filter((word) => word.length > 1).map(across));
  const ways = headlineBreaks(content, face, ctx.keepLines, MOST_TRANSLATED).map((way) => {
    const lines = way.content.split('\n');
    const down = (count: number, own: Face) => inside / (count * own.lineHeight);
    const size = (own: Face) => Math.min(biggest, down(way.lines, own), ...lines.map(across));
    let own = linesApart(way.content, face);
    const { tall } = inkReach(way.content, own);
    if (tall - ((down(1, own) / size(own) - way.lines) * own.lineHeight) / 2 > TAILS_LOST) {
      // Set this far apart, the lines that fill a box keep their tails in it.
      own = { ...own, lineHeight: Math.ceil((own.lineHeight + 2 * (tall - TAILS_LOST)) * 100) / 100 };
    }
    // A hair of room, because the page can set a line wider than it was measured.
    const wraps = lines.some(
      (line) => unbreakable(line).length > 1 && across(line) * 0.985 < Math.min(biggest, down(way.lines + 1, own))
    );
    return { way, own, wraps, worth: worthOf(way, size(own) / ctx.minGlyph, false) };
  });
  const alike = ways.filter(({ way }) => way.list === base.list);
  const choices = (alike.length > 0 ? alike : ways).sort((a, b) => Number(a.wraps) - Number(b.wraps) || b.worth - a.worth);
  return choices
    .filter(({ wraps }, index) => index === 0 || (index < WAYS_TRIED && !wraps))
    .map(({ way, own }) => {
      const set = { ...ov, content: way.content };
      return own.lineHeight > face.lineHeight ? withLineHeight(set, own.lineHeight) : set;
    });
}

/** A text layer as a language shows it: in its own words and face, and smaller when they need the room. */
function inLanguage(text: TextElementProps, entry: LocaleEntry, ov: ElementLocaleOverride): TextElementProps {
  const shown = resolveElementForLocale(text, ov, entry) as TextElementProps;
  if (typeof document !== 'undefined' || entry.autoFit === false) return shown;
  // Without a page the size is not worked out there, so it is estimated here.
  for (let share = 1; share >= MIN_RATIO; share -= 0.02) {
    const smaller = { ...shown, fontSize: Math.floor(shown.fontSize * share * 10) / 10 };
    if (showsWhole(smaller)) return smaller;
  }
  return shown;
}

/**
 * Add the headline broken one way, at the largest size up to `most` px at
 * which every language shows whole and at a size that reads. The size and the
 * breaks are the base copy's, and each translation is broken for the box that
 * makes. It is drawn smaller to fit in there, but only down to a share of the
 * base copy's size, so one very long word can need the base copy smaller too.
 * Null, with nothing added, when there is no such size.
 */
function addHeadline(
  ctx: Ctx,
  headline: Sourced<TextElementProps>,
  column: Box,
  way: Breaking,
  most: number,
  align: 'left' | 'center'
): Added | null {
  const id = ctx.id('headline');
  const face = headlineFace(ctx.look, way);
  const stamped = rebroken(headline, (own) => own, way.content).overrides;
  for (let max = most; max >= ctx.minGlyph * 0.999; max *= 0.96) {
    const fit = fitGlyph(way.content, { width: column.w, height: column.h }, { max, min: ctx.minGlyph, maxLines: way.lines, face });
    if (!fit.fits) return null;
    const box = { x: column.x, y: column.y, w: column.w, h: boxHeight(fit, column.h) };
    const text = textElement({ id, name: 'Headline', box, content: way.content, glyph: fit.glyph, color: ctx.textColor, face, align });
    const reads = (entry: LocaleEntry, ov: ElementLocaleOverride) => {
      const shown = inLanguage(text, entry, ov);
      return shown.fontSize / 0.3 >= ctx.minGlyph * 0.99 && showsWhole(shown);
    };
    const overrides = { ...stamped };
    const missing = translations(ctx, text, stamped).some((one) => {
      const ov = translated(ctx, text, way, one).find((tried) => reads(one.entry, tried));
      if (ov) overrides[one.entry.code] = ov;
      return !ov;
    });
    if (missing) continue;
    ctx.out.elements.push(text);
    if (Object.keys(overrides).length > 0) ctx.out.inherited[id] = overrides;
    return { ...fit, ...box };
  }
  return null;
}

/**
 * The headline, and the subheadline under it when it fits at a size that
 * reads, as a block centred in `column`. The app name is left off: a search
 * result prints the name right above this art, and the line it would take is
 * a fifth of the safe area. False when there is a line and it had no room.
 *
 * How it is broken and how big it is set are the base copy's. The translations
 * follow (see addHeadline), so a project does not get another English headline
 * for having a German one.
 */
function headlineStack(
  ctx: Ctx,
  column: Box,
  opts: { align: 'left' | 'center'; subhead: boolean; keepLine?: boolean }
): boolean {
  const from = ctx.out.elements.length;
  const { align, keepLine = false } = opts;
  const caps = HEADLINE_SHARES.map((share) => ctx.safe.height * share);
  const headline = ctx.look.headline;
  const sub = opts.subhead ? ctx.look.subhead : null;
  if (!headline) {
    // No copy in the project yet: the app name is the headline, over the line
    // that art being laid out again may have.
    if (sub && nameStack(ctx, column, { align, nameShares: [0.55, 0.44], tagline: true, keepLine })) return true;
    ctx.out.elements.length = from;
    ctx.out.nameIds.length = 0;
    const alone = { ...column, h: column.h * NAME_ALONE_SHARE[ctx.kind] };
    centreStack(ctx, from, column, addName(ctx, alone, { align, maxGlyph: caps[1], room: column.h }));
    return !sub;
  }

  /** Where the line under a headline fitted this way, in a box `h` tall, would go, and the type it would be set in. */
  const under = (fit: GlyphFit, h: number): { column: Box; opts: CopyOpts } => {
    const top = column.y + h + gapUnder(fit, h, 0.3);
    return {
      column: { x: column.x, y: top, w: column.w, h: column.y + column.h - top },
      opts: {
        align,
        maxGlyph: Math.max(fit.glyph * 0.42, ctx.minGlyph),
        minGlyph: ctx.minGlyph,
        maxLines: 3,
        weight: '400',
        under: ctx.textColor,
      },
    };
  };
  const roomUnder = (fit: GlyphFit, h: number): boolean => {
    const next = under(fit, h);
    return !!sub && next.column.h > 0 && fitCopy(ctx, sub, next.column, next.opts).fit.fits;
  };
  /** The headline broken one way, at up to `max` px, or null when it does not fit. `line` is whether the line under it has room. */
  const setIn = (way: Breaking, max: number) => {
    const face = headlineFace(ctx.look, way);
    const fit = fitGlyph(way.content, { width: column.w, height: column.h }, { max, min: ctx.minGlyph, maxLines: way.lines, face });
    if (!fit.fits) return null;
    const line = roomUnder(fit, boxHeight(fit, column.h));
    return { way, glyph: fit.glyph, line, worth: worthOf(way, fit.glyph / ctx.minGlyph, line) };
  };
  /** Each way at the largest size it fits, and at the largest that leaves the line under it its room. */
  const settings = headlineBreaks(headline.element.content, copyFace(ctx.look, '700'), ctx.keepLines).flatMap((way) => {
    const full = setIn(way, caps[Math.min(way.lines, caps.length) - 1]);
    let smaller = full;
    while (sub && smaller && !smaller.line) {
      smaller = smaller.glyph * 0.96 >= ctx.minGlyph ? setIn(way, smaller.glyph * 0.96) : null;
    }
    return [full, smaller !== full ? smaller : null].filter((one) => one !== null);
  });
  // The best one, and the next when a translation has no room in it. With
  // `keepLine` those that have the line under them all come first.
  settings.sort((a, b) => (keepLine && a.line !== b.line ? Number(b.line) - Number(a.line) : b.worth - a.worth));
  let box: Added | null = null;
  for (const { way, glyph } of settings) {
    box = addHeadline(ctx, headline, column, way, glyph, align);
    if (box) break;
  }
  box ??= addCopy(ctx, headline, 'headline', column, {
    align,
    maxGlyph: caps[2],
    minGlyph: ctx.minGlyph,
    maxLines: MOST_LINES,
    weight: '700',
    required: true,
  });
  const line = under(box, box.h);
  const fits = !!sub && roomUnder(box, box.h);
  centreStack(ctx, from, column, box, fits ? addCopy(ctx, sub, 'subhead', line.column, line.opts) : box);
  return fits || !sub;
}

type Side = 'left' | 'right';

/**
 * A screen beside the copy: the side it stands on, how much of the safe area's
 * width the copy gets, and the screen's width by the shape of the device, as a
 * share of what an iPhone shows.
 *
 * A header's screen is on the left. The share button and the side bar of an
 * iPhone Duo cover parts of the right edge, and nothing covers the left one
 * below the back button. Search art is shown whole everywhere, so its screen
 * is on the right, where the copy leads to it.
 *
 * With all of the safe area the copy would be set a little bigger, and the
 * screen pushed against the edge of the phone.
 */
const BESIDE: Record<CreativeAssetKind, { side: Side; copy: number; phone: number; tablet: number; watch: number }> = {
  header: { side: 'left', copy: 0.7, phone: 0.206, tablet: 0.29, watch: 0.18 },
  search: { side: 'right', copy: 0.75, phone: 0.221, tablet: 0.27, watch: 0.26 },
  universal: { side: 'left', copy: 0.66, phone: 0.27, tablet: 0.37, watch: 0.24 },
};

/** Narrower than this is a phone, and as wide as a watch or wider is nearly square. Tablets are between them. */
const PHONE_ASPECT = 0.55;
const WATCH_ASPECT = 0.8;

/** In shares of the safe area's width: the space between a screen and the copy beside it, and between the copy and the safe area's own edge, where its guide runs. */
const GAP_BESIDE = 0.09;
const INSET = 0.02;
/** The least margin a screen keeps to the edge, as a share of what an iPhone shows. */
const EDGE = 0.035;

/**
 * A screen beside the copy, as far out to its side as the copy needs. Search
 * art shows whole, so there it stands level with the copy. A header is cut
 * low, so there it starts as high as the copy may go, and a phone or a tablet
 * runs off the bottom edge. One of a `pair` goes right out to its edge, and
 * the copy gets what is between.
 */
function besideCopy(ctx: Ctx, side: Side, index: number, pair = false): Box {
  const { shown, safe, area } = ctx;
  const stand = BESIDE[ctx.kind];
  const aspect = aspectAt(ctx, index);
  const share = aspect < PHONE_ASPECT ? stand.phone : aspect < WATCH_ASPECT ? stand.tablet : stand.watch;
  const w = shown.width * (pair ? Math.min(share, 0.25) : share);
  const h = w / aspect;
  const margin = shown.width * EDGE;
  const copy = pair ? Infinity : area.width * (INSET + stand.copy + GAP_BESIDE);
  const x =
    side === 'left'
      ? Math.max(shown.x + margin, area.x + area.width - copy - w)
      : Math.min(shown.x + shown.width - margin - w, area.x + copy);
  return { x, y: ctx.kind === 'search' ? area.y + (area.height - h) / 2 : safe.y, w, h };
}

/** What the safe area has left for the copy beside a screen, or between two. */
function columnBeside(ctx: Ctx, boxes: { left?: Box; right?: Box }, gapShare = GAP_BESIDE): Box {
  const { area, safe } = ctx;
  const gap = area.width * gapShare;
  const inset = area.width * INSET;
  const from = Math.max(area.x + inset, boxes.left ? boxes.left.x + boxes.left.w + gap : 0);
  const to = Math.min(area.x + area.width - inset, boxes.right ? boxes.right.x - gap : Infinity);
  return { x: from, y: safe.y, w: to - from, h: safe.height };
}

/**
 * One screen with the copy beside it, as one group.
 *
 * The copy is fitted into all the room there is with the screen at its edge,
 * and most copy turns out narrower than that, which leaves the group hanging
 * to the screen's side. So the two move toward the middle together, until the
 * copy reaches the far end of the safe area. The screen stops while a little
 * of it is still outside: a group that fits inside comes out small on a phone.
 */
function beside(ctx: Ctx, index: number, copy: (column: Box) => void): void {
  const { area } = ctx;
  const { side } = BESIDE[ctx.kind];
  const box = besideCopy(ctx, side, index);
  const from = ctx.out.elements.length;
  addDevice(ctx, 'phone', box, index);
  const column = columnBeside(ctx, { [side]: box });
  copy(column);

  const [device, ...added] = ctx.out.elements.slice(from);
  const texts = added.filter((el): el is TextElementProps => el.type === 'text');
  // In every language, each at the size it is drawn at.
  const shown = texts.flatMap((text) => [
    text,
    ...translations(ctx, text, ctx.out.inherited[text.id]).map(({ entry, ov }) => inLanguage(text, entry, ov)),
  ]);
  const taken = Math.max(...shown.map((text) => takenWidth(text)));
  const outside = side === 'left' ? area.x - box.x : box.x + box.w - area.x - area.width;
  const shift = round(Math.max(0, Math.min(column.w - taken, outside - box.w * 0.05)));
  device.position = { x: device.position.x + (side === 'left' ? shift : -shift), y: device.position.y };
  for (const text of texts) {
    if (side === 'left') text.position = { x: text.position.x + shift, y: text.position.y };
    text.size = { width: text.size.width - shift, height: text.size.height };
  }
}

/** Where the wide screens start under the copy, as a share of the copy's height, and the width they get of what an iPhone shows. */
const UNDER: Record<CreativeAssetKind, { top: number; width: number }> = {
  header: { top: 0.56, width: 0.62 },
  search: { top: 0.56, width: 0.6 },
  universal: { top: 0.5, width: 0.78 },
};

/** How much lower a wide screen starts to keep a line that the art already has, as a share of the copy's height. */
const LOWER = 0.16;

/** The copy over wide screens, and the top of the room they get. */
function columnOver(ctx: Ctx, lower = 0): { column: Box; top: number } {
  const { safe } = ctx;
  const h = safe.height * (UNDER[ctx.kind].top + lower);
  return { column: { x: safe.x, y: safe.y, w: safe.width, h: h - safe.height * 0.05 }, top: safe.y + h };
}

/** A wide screen under the copy, running off the bottom edge with most of it still on show. */
function underCopy(ctx: Ctx, index: number, lower = 0): Box {
  const { shown } = ctx;
  const { top } = columnOver(ctx, lower);
  const aspect = aspectAt(ctx, index);
  const h = Math.min((shown.width * UNDER[ctx.kind].width) / aspect, (shown.y + shown.height - top) * 1.42);
  return { x: shown.x + (shown.width - h * aspect) / 2, y: top, w: h * aspect, h };
}

/** The shares the app name gets over its tagline on a universal image, whose column is short for its width (see Ctx.safe). */
const SHORT_COLUMN = [0.6, 0.57, 0.54, 0.5, 0.47, 0.44];

/**
 * Copy over one wide screen. `copy` sets it in a column, and is false when its
 * second line had no room. On art that already has that line, the screen then
 * starts lower, and the copy may get smaller for it.
 */
function overScreen(ctx: Ctx, copy: (column: Box, keepLine: boolean) => boolean): void {
  const { out } = ctx;
  const stand = (lower: number): boolean => {
    out.elements.length = 0;
    out.nameIds.length = 0;
    addDevice(ctx, 'phone', underCopy(ctx, 0, lower), 0);
    return copy(columnOver(ctx, lower).column, lower > 0);
  };
  if (!stand(0) && ctx.keepLines && !stand(LOWER)) stand(0);
}

/** The app name and its tagline with one screen: beside it, or under it when the screen is wide. */
function nameWithScreen(ctx: Ctx): void {
  if (isWide(aspectAt(ctx, 0))) {
    overScreen(ctx, (column, keepLine) =>
      nameStack(ctx, column, { align: 'center', nameShares: [0.6, 0.56, 0.52, 0.48, 0.45], tagline: true, keepLine })
    );
    return;
  }
  const nameShares = ctx.kind === 'universal' ? SHORT_COLUMN : [0.55, 0.51, 0.47, 0.44];
  beside(ctx, 0, (column) => nameStack(ctx, column, { align: 'left', nameShares, tagline: true, keepLine: ctx.keepLines }));
}

/**
 * Screens in a row, as wide as each other and each as tall as its own shape
 * makes it. The row keeps clear of the side bar an iPhone Duo has over the
 * right of a header, and it runs off the bottom edge with most of it on show.
 * Three phones have width to spare, so they stand further apart.
 */
function screenRow(ctx: Ctx, top: number): void {
  const { shown } = ctx;
  const width = rowReach(ctx) * 2;
  const room = shown.y + shown.height - top;
  const tallest = 1 / Math.min(...places(ctx).map((index) => aspectAt(ctx, index)));
  // Two screens, left when one of a row was taken out, stand bigger in the room across.
  const reach = ctx.row === 2 ? 1.72 : 1.43;
  let w = Math.min(width / (ctx.row + (ctx.row - 1) * 0.14), (room * reach) / tallest);
  // Watches would end right on the bottom edge, so they stand clear of it.
  if (w * tallest < room * 1.05) w = Math.min(w, (room * 0.9) / tallest);
  const step = w * (1 + Math.min(0.3, (width / w - ctx.row) / (ctx.row - 1)));
  const left = ctx.size.width / 2 - (step * (ctx.row - 1) + w) / 2;
  screenOrder(ctx.row).forEach((index, place) => {
    addDevice(ctx, `phone-${index + 1}`, { x: left + place * step, y: top, w, h: w / aspectAt(ctx, index) }, index);
  });
}

/** How far out from the middle a row of screens goes: up to the side bar of an iPhone Duo. */
function rowReach(ctx: Ctx): number {
  const middle = ctx.size.width / 2;
  return Math.min(ctx.shown.width * 0.45, (ctx.bar ?? Infinity) - middle - 1);
}

const places = (ctx: Ctx) => Array.from({ length: ctx.row }, (_, index) => index);

/** Wide screens in the same width: the first in front, the others behind it and out to the sides. */
function screenFan(ctx: Ctx, top: number): void {
  const { shown } = ctx;
  const room = shown.y + shown.height - top;
  const center = ctx.size.width / 2;
  const reach = rowReach(ctx);
  const front = Math.min(room * 0.95, (reach * 1.22) / aspectAt(ctx, 0));
  const order = screenOrder(ctx.row);
  const middle = order.indexOf(0);
  order
    .map((index, place) => ({ index, steps: place - middle }))
    // From the back to the front, so each is drawn over the one behind it.
    .sort((a, b) => Math.abs(b.steps) - Math.abs(a.steps))
    .forEach(({ index, steps }) => {
      const back = Math.abs(steps);
      const h = front * 0.8 ** back;
      const w = h * aspectAt(ctx, index);
      const furthest = Math.max(middle, order.length - 1 - middle);
      const out = back === 0 ? 0 : (reach - w / 2) * (back / furthest);
      addDevice(ctx, `phone-${index + 1}`, { x: center + Math.sign(steps) * out - w / 2, y: top + (front - h) / 2, w, h }, index);
    });
}

const COMPOSERS: Record<string, (ctx: Ctx) => void> = {
  // Apple's own examples are all this: a brand mark over a scene. On the
  // product page the name and subtitle sit right under the header, so the
  // header one stays a mark; search results show it cold, so it gets a line.
  wordmark(ctx) {
    const s = ctx.safe;
    nameStack(ctx, { x: s.x, y: s.y, w: s.width, h: s.height }, {
      align: 'center',
      nameShares: ctx.kind === 'universal' ? SHORT_COLUMN : [0.5],
      tagline: ctx.kind !== 'header',
      keepLine: ctx.keepLines,
    });
  },

  'name-phone': nameWithScreen,

  // The name over a row of the project's screens, which start lower when the
  // name's tails, or a name with no room for its lines, go further down.
  showcase(ctx) {
    const s = ctx.safe;
    const nameH = s.height * 0.34;
    const name = addName(ctx, { x: s.x, y: s.y, w: s.width, h: nameH }, { align: 'center', maxGlyph: nameH * 0.9, room: s.height * 0.6 });
    const top = s.y + Math.max(nameH, leastHeight(name)) + s.height * 0.07;
    if (places(ctx).every((index) => isWide(aspectAt(ctx, index)))) screenFan(ctx, top);
    else screenRow(ctx, top);
  },

  // Apple's "Plan your hiking expedition" example: say what it does, show it.
  'headline-phone'(ctx) {
    if (isWide(aspectAt(ctx, 0))) {
      overScreen(ctx, (column, keepLine) => headlineStack(ctx, column, { align: 'center', subhead: true, keepLine }));
      return;
    }
    beside(ctx, 0, (column) => headlineStack(ctx, column, { align: 'left', subhead: true, keepLine: ctx.keepLines }));
  },

  // The headline between a screen on each side, or over the two of them when they are wide.
  'two-phones'(ctx) {
    const aspects = [aspectAt(ctx, 0), aspectAt(ctx, 1)];
    if (aspects.some(isWide)) {
      const { shown } = ctx;
      const { column, top } = columnOver(ctx);
      const gap = shown.width * 0.03;
      const room = shown.y + shown.height - top;
      const h = Math.min((shown.width - gap * 3) / (aspects[0] + aspects[1]), room * 1.42);
      // Two that show whole stand in the middle of their room.
      const y = top + Math.max(0, (room - h) / 2);
      const from = shown.x + (shown.width - gap - h * (aspects[0] + aspects[1])) / 2;
      addDevice(ctx, 'phone-2', { x: from, y, w: h * aspects[1], h }, 1);
      addDevice(ctx, 'phone-1', { x: from + h * aspects[1] + gap, y, w: h * aspects[0], h }, 0);
      headlineStack(ctx, column, { align: 'center', subhead: false });
      return;
    }
    const left = besideCopy(ctx, 'left', 1, true);
    const right = besideCopy(ctx, 'right', 0, true);
    addDevice(ctx, 'phone-2', left, 1);
    addDevice(ctx, 'phone-1', right, 0);
    headlineStack(ctx, columnBeside(ctx, { left, right }, 0.06), { align: 'center', subhead: false });
  },
};

// --- boards -------------------------------------------------------------------

/** Copy set in `face`, and every translation of it in the face that language is drawn in. */
function inEveryLanguage({ element, overrides }: Sourced<TextElementProps>, face: Face, locales: LocaleEntry[]): WantedFace[] {
  const { fontFamily, fontWeight, fontStyle } = face;
  const text: TextElementProps = { ...element, fontFamily, fontWeight, fontStyle };
  const translated = locales.flatMap((entry) => {
    const ov = overrides[entry.code];
    return ov?.content ? [resolveElementForLocale(text, ov, entry, { fit: false }) as TextElementProps] : [];
  });
  return [text, ...translated].map((one) => ({ face: faceOf(one), text: one.content }));
}

/**
 * Null when the page already has the faces a design from `look` is set in,
 * else a promise that settles once it does. buildCreativeBoard fits its type
 * by measuring it, so a board that is going into the project is built after
 * this. The cards in the add dialog do not wait: they are built again when a
 * face arrives.
 */
export function lookFacesPending(look: ProjectLook): Promise<void> | null {
  const { headline, subhead, locales } = look;
  return facesPending([
    { face: nameFace(look), text: look.appName },
    // A headline is set bold on search art, and regular as the line under a name.
    ...(headline ? inEveryLanguage(headline, copyFace(look, '700'), locales) : []),
    ...(headline ? inEveryLanguage(headline, copyFace(look, '400'), locales) : []),
    ...(subhead ? inEveryLanguage(subhead, copyFace(look, '400'), locales) : []),
  ]);
}

/**
 * How many screens a Showcase of this project gets: its own, five at most.
 * Three iPads or watches fill the row, and more of them would come out small.
 */
function rowFor(look: ProjectLook): number {
  if (look.devices.length === 0) return MAX_ROW;
  const most = aspectOf(look.devices[0].element) < PHONE_ASPECT ? MAX_ROW : MIN_ROW;
  return Math.max(MIN_ROW, Math.min(most, look.devices.length));
}

/**
 * The design's type in colours that read on what each line lies on, where it
 * landed, which is where the check judges it (check.ts): the ground, or a
 * card under its letters (colorsBehindWords). New art takes the colours
 * picked for all of its safe area while they read there (see bigTypeColor).
 * Art laid out again (`asIs`) keeps the colour of a line that reads where it
 * is, by its outline or its gradient too, and one that can't be made out at
 * all takes a colour that reads there, its look's own first (smallTypeColor
 * for the line under the name or headline). Where none reads on all of what
 * its letters lie on, it takes the one that reads on the most of it, unless
 * its own paint reads on as much. One on a picture is left as it is, because
 * only a page could tell what is under it, and so is one that is switched
 * off. One partly on a picture changes only where the new colour surely reads
 * on more of it, whatever the picture shows (readsOnMore), so a white title
 * on a dark picture keeps its white for the end of it that lies on white.
 * `ours` picks the design's own lines out of the board's layers.
 */
function colorsForGround(board: ArtboardState, look: ProjectLook, asIs: boolean, ours: (el: ArtboardElement) => boolean): ArtboardElement[] {
  if (board.backgroundImage?.trim()) return board.elements;
  const texts = board.elements.filter((el): el is TextElementProps => el.type === 'text' && ours(el));
  // What the letters lie on: the ground, or a card under them, and how much
  // of them lie on a picture or a screen (behindWords).
  const behind = new Map<string, BehindWords>();
  const under = (text: TextElementProps) => {
    if (!behind.has(text.id)) behind.set(text.id, behindWords(board, text));
    return behind.get(text.id)!;
  };
  const judged = (text: TextElementProps | undefined): text is TextElementProps => {
    if (!text || text.hidden) return false;
    const { colors: grounds, unseen } = under(text);
    return grounds !== null && !(asIs && !hardToRead(text, grounds, unseen));
  };
  const safe = asIs ? null : safeAreaFor(board);
  const room = safe ? groundColors(board, safe) : undefined;
  const colors = new Map<string, string>();
  const name = texts.find((text) => text.name === 'App name');
  const headline = texts.find((text) => text.name === 'Headline');
  // Each is judged through its own opacity, the way the check judges it.
  if (judged(name))
    colors.set(name.id, bigTypeColor(look.nameStyle ? [look.nameStyle.color, ...look.textColors] : look.textColors, under(name).colors!, room, name.opacity ?? 1));
  if (judged(headline)) colors.set(headline.id, bigTypeColor(look.textColors, under(headline).colors!, room, headline.opacity ?? 1));
  // A line under the name or the headline is set off from the type over it.
  const top = headline ?? name;
  const over = top ? colors.get(top.id) ?? top.color : look.textColors[0];
  for (const line of texts) {
    if (line.name === 'Subheadline' && judged(line)) colors.set(line.id, smallTypeColor(look.lineColor, over, under(line).colors!, asIs, room, line.opacity ?? 1));
  }
  return board.elements.map((el) => {
    let color = colors.get(el.id);
    const text = el as TextElementProps;
    if (!color) return el;
    if (!asIs && color === text.color && !text.fillGradient) return el;
    const { colors: grounds, unseen } = under(text);
    if (asIs) {
      // No colour reads on all the letters lie on, as where some of them lie
      // on a white card of the user's and the rest on a dark ground, or
      // through a faint opacity. The line takes the colour, black and white
      // among them, that reads on the most of it, also where the colour
      // picked first is its own. The check goes on naming it.
      if (vanishesOn({ ...text, color, fillGradient: undefined }, grounds!)) color = mostReadable(text, [color, '#000000', '#FFFFFF'], grounds!);
      if (color === text.color && !text.fillGradient) return el;
      // It keeps its own paint where the new colour doesn't surely read on
      // more of it, since a change would make nothing easier to read: where
      // part of it lies on a picture or a screen, its own colour may read
      // there and the new one not.
      if (!readsOnMore({ ...text, color, fillGradient: undefined }, text, grounds!, unseen)) return el;
    }
    // A gradient goes with the colour: only one that could not be read was judged.
    const { fillGradient: _faint, ...rest } = text;
    return { ...rest, color } as ArtboardElement;
  });
}

/**
 * One finished creative artboard.
 *
 * `seed` goes into every id. The add dialog builds its cards with a fixed seed
 * so a re-render keeps the same React keys; the boards that land in a project
 * get a fresh one, because element ids have to be unique across the project
 * for the language overrides to stay attached to the right layer.
 *
 * `size` is for art that is already another size Apple takes, such as search
 * art at 1920 x 1280. Everything is laid out from the safe area and the iPhone
 * area, and both scale with the board. `row` is how many screens a Showcase
 * gets, for a board that already has its own. `keepLines` is for art that is
 * being laid out again (see Ctx), and `colorsLater` leaves the type in the
 * look's own colours, for a caller that adds layers of its own first.
 */
export function buildCreativeBoard(
  kind: CreativeAssetKind,
  lookId: string,
  look: ProjectLook,
  seed: string,
  opts: { size?: Size; row?: number; keepLines?: boolean; colorsLater?: boolean } = {}
): ArtboardState {
  const spec = creativeSpec(kind);
  const size = opts.size ?? { width: spec.width, height: spec.height };
  const board = { creativeAsset: kind, size };
  const safe = safeAreaFor(board)!;
  const out: Composed = { elements: [], inherited: {}, nameIds: [] };
  const sideInset = safe.width * 0.06;
  const clear = spec.placements.includes('header') ? headerClearance(board) : null;
  const top = Math.max(safe.y + safe.height * 0.03, clear ? clear.top + safe.height * 0.01 : 0);
  const keepLines = opts.keepLines ?? false;
  // The project's own colours while the design is laid out. Where the words
  // land decides which of them reads (colorsForGround).
  const textColor = look.textColors[0];
  const ctx: Ctx = {
    kind,
    look,
    area: safe,
    safe: {
      x: safe.x + sideInset,
      y: top,
      width: safe.width - sideInset * 2,
      height: safe.y + safe.height * 0.97 - top,
    },
    shown: iphoneAreaFor(board)!,
    bar: clear && clear.right,
    size,
    minGlyph: minReadableGlyph(board),
    nameColor: look.nameStyle?.color ?? textColor,
    textColor,
    lineColor: (over) => look.lineColor ?? over,
    row: opts.row ?? rowFor(look),
    keepLines,
    id: (part) => `cr-${seed}-${kind}-${part}`,
    out,
  };
  const compose = COMPOSERS[CREATIVE_LOOKS[kind].some((entry) => entry.id === lookId) ? lookId : defaultLook(kind)];
  compose(ctx);

  // Every language starts from what the source elements already had. The app
  // name is the same word in all of them, so it is filled in rather than left
  // counting as untranslated in every language the project has.
  const localized: Record<string, Record<string, ElementLocaleOverride>> = {};
  for (const [elementId, overrides] of Object.entries(out.inherited)) {
    for (const [locale, ov] of Object.entries(overrides)) {
      (localized[locale] ??= {})[elementId] = { ...ov };
    }
  }
  const nameHash = hash32(look.appName);
  for (const { code: locale } of look.locales) {
    for (const elementId of out.nameIds) {
      const content = (out.elements.find((el) => el.id === elementId) as TextElementProps | undefined)?.content;
      if (content === undefined) continue;
      (localized[locale] ??= {})[elementId] = {
        content,
        origin: 'manual',
        sourceHash: content === look.appName ? nameHash : hash32(content),
      };
    }
  }

  const made: ArtboardState = {
    id: `artboard_${seed}_${kind}`,
    name: spec.boardName,
    // Derived and overwritten by calculateArtboardPositions (AGENTS rule 4).
    position: { x: 0, y: 0 },
    size,
    elements: out.elements,
    ...look.ground,
    zoom: 1,
    creativeAsset: kind,
    ...(Object.keys(localized).length > 0 ? { localized } : {}),
  };
  return opts.colorsLater ? made : { ...made, elements: colorsForGround(made, look, keepLines, () => true) };
}

// --- art that is already in the project ---------------------------------------
//
// A design made before the art was sized for an iPhone sits small in the
// middle of the phone (issue #46), and one fitted while its face was still
// loading is fitted in the fallback. Both are put right by laying the same
// design out again, from what is on the artboard now: its words as they were
// edited, its translations, its screens, its type and its ground.

/** The layers of a creative artboard that a design put there. */
interface DesignLayers {
  name: TextElementProps | null;
  headline: TextElementProps | null;
  /** The line under the name or under the headline. */
  line: TextElementProps | null;
  /** In the order the design numbers its screens: the first screenshot first. */
  devices: DeviceFrameElementProps[];
  ids: Set<string>;
  /** The seed in the layers' ids, while they still carry one. */
  seed: string | null;
  /** True where the names the layers are given told which they are, as on an older build's copy. */
  byName: boolean;
}

/**
 * Which screen stands at each place in a design, from the left. Two are the
 * second screen and then the first. A row with a middle has the first screen
 * there and the others outwards from it.
 */
function screenOrder(count: number): number[] {
  if (count === 2) return [1, 0];
  if (count === 3) return [2, 0, 1];
  if (count === 5) return [4, 2, 0, 1, 3];
  return Array.from({ length: count }, (_, index) => index);
}

/** How many screens a design of this kind has places for. Only a Showcase has a row. */
const ROOM: Record<CreativeAssetKind, number> = { header: MAX_ROW, search: 2, universal: 1 };

/** How much of the board a layer covers, for telling a design's screen from a small copy of one. */
const coverOf = (el: ArtboardElement) => (el.size?.width ?? 0) * (el.size?.height ?? 0) * (el.scale || 1) ** 2;

/**
 * The layers a design put on the board. Its ids say which they are, and a
 * layer copied from one of them and pasted gets an id of its own, so it is the
 * user's. A copy of the whole artboard keeps the parts in its ids
 * (copiedLayerIds). One copied by an older build has new ids for all of them,
 * and there the names the designs give their layers tell: the one text layer
 * of each name that is no copy of the name the user pasted (copyOfName),
 * a headline only on search art, and of a name and a headline there the one
 * the design it is laid out as sets, a line under them only with one of them
 * there, so a board left with only such a copy, or a headline or a line
 * pasted onto a header, has no design to rebuild, and the
 * biggest screens up to the places the design has,
 * leaving out any much smaller than the biggest. The others are the user's.
 * Where two text layers there have one name, either could be the design's,
 * so the board is not laid out again at all.
 */
function designLayers(board: ArtboardState): DesignLayers | null {
  const byId = board.elements.some((el) => PART.test(el.id));
  const made: DesignLayers = { name: null, headline: null, line: null, devices: [], ids: new Set(), seed: null, byName: !byId };
  const screens: { device: DeviceFrameElementProps; index: number | null }[] = [];
  for (const el of board.elements) {
    const match = byId ? PART.exec(el.id) : null;
    let part = match?.[2] ?? null;
    if (!byId && el.type === 'text') {
      // A copy of the name the user pasted is theirs, whatever they named it.
      if ((el as TextElementProps).copyOfName) continue;
      // Only search art has a headline.
      const headline = el.name === 'Headline' && board.creativeAsset === 'search';
      part = el.name === 'App name' ? 'name' : headline ? 'headline' : el.name === 'Subheadline' ? 'subhead' : null;
    } else if (!byId && el.type === 'device' && el.name === 'Phone') {
      part = 'phone';
    }
    if (!part) continue;
    if (part === 'phone') {
      if (el.type !== 'device') continue;
      screens.push({ device: el as DeviceFrameElementProps, index: match ? Number(match[3] ?? 1) - 1 : null });
      continue;
    }
    if (el.type !== 'text') continue;
    const slot = part === 'name' ? 'name' : part === 'headline' ? 'headline' : 'line';
    if (made[slot]) {
      // Laying out the wrong one would set the user's words over the design's.
      if (!byId) return null;
      continue;
    }
    made[slot] = el as TextElementProps;
    made.ids.add(el.id);
    if (match && !made.seed) made.seed = match[1];
  }

  const room = isCreativeAssetKind(board.creativeAsset) ? ROOM[board.creativeAsset] : MAX_ROW;
  if (byId) {
    screens.sort((a, b) => a.index! - b.index!);
  } else {
    // A design sets its screens about the same size, so one well under half
    // the biggest across and down was pasted in.
    const biggest = [...screens].sort((a, b) => coverOf(b.device) - coverOf(a.device));
    const sides = (device: DeviceFrameElementProps) => ({
      width: (device.size?.width ?? 0) * (device.scale || 1),
      height: (device.size?.height ?? 0) * (device.scale || 1),
    });
    const top = biggest[0] ? sides(biggest[0].device) : null;
    const kept = biggest
      .filter(({ device }) => {
        if (!top || !(top.width > 0 && top.height > 0)) return true;
        const one = sides(device);
        return Math.max(one.width / top.width, one.height / top.height) >= 0.5;
      })
      .slice(0, room);
    screens.splice(0, screens.length, ...screens.filter((screen) => kept.includes(screen)));
    screens.sort((a, b) => a.device.position.x - b.device.position.x);
    const order = screenOrder(screens.length);
    screens.forEach((screen, rank) => (screen.index = order[rank]));
    screens.sort((a, b) => a.index! - b.index!);
  }
  made.devices = screens.slice(0, room).map((screen) => screen.device);
  for (const device of made.devices) {
    made.ids.add(device.id);
    const match = PART.exec(device.id);
    if (match && !made.seed) made.seed = match[1];
  }
  // Where the names tell, search art with both a name and a headline has
  // one the design it is laid out as has no place for, and that one is the
  // user's: a headline design sets its headline, or the name where it has
  // none, and a Wordmark its name. Taken for the design's, Rebuild would
  // drop its words.
  if (!byId && made.name && made.headline && isCreativeAssetKind(board.creativeAsset)) {
    const look = lookOf(board.creativeAsset, made);
    const stray = look === 'headline-phone' || look === 'two-phones' ? 'name' : 'headline';
    made.ids.delete(made[stray]!.id);
    made[stray] = null;
  }
  // Where the names tell, a design's line goes under its name or its
  // headline, so one called Subheadline with neither is the user's, such as
  // one pasted onto a Wordmark whose name was taken away. Taken for the
  // design's, Rebuild would drop its words, translations and all.
  if (!byId && made.line && !made.name && !made.headline) {
    made.ids.delete(made.line.id);
    made.line = null;
  }
  if (made.ids.size === 0) return null;
  return made;
}

/** The look a design was built with, told from the screens it has. */
function lookOf(kind: CreativeAssetKind, made: DesignLayers): string {
  const screens = made.devices.length;
  // Only a Showcase puts more than one screen in a header, and one with a
  // screen taken out is still one.
  if (kind === 'header') return screens >= 2 ? 'showcase' : screens === 1 ? 'name-phone' : 'wordmark';
  if (kind === 'universal') return screens >= 1 ? 'name-phone' : 'wordmark';
  if (screens >= 2) return 'two-phones';
  // A headline with no name over it is a headline design, with or without its screen.
  return screens === 1 || (made.headline && !made.name) ? 'headline-phone' : 'wordmark';
}

/** Copy as one line: a name that a design broke over two lines is still one name. A no-break space stays. */
function oneLine(content: string): string {
  return content.replace(/[^\S\u00a0\u202f]+/g, ' ').trim();
}

/**
 * True when `rebuilt` had no room for the line that `board` has under its
 * name or its headline, and left it out. One that stays as the user's layer,
 * where only its name said it was the design's, was not left out.
 */
export function lineLeftOut(board: ArtboardState, rebuilt: ArtboardState): boolean {
  const line = designLayers(board)?.line;
  return !!line && !designLayers(rebuilt)?.line && !rebuilt.elements.some((el) => el.id === line.id);
}

/** True for an App Store header or search artboard that one of these designs made. */
export function canRebuildCreativeBoard(board: ArtboardState): boolean {
  return isCreativeAssetKind(board.creativeAsset) && designLayers(board) !== null;
}

/**
 * Null when the page has the faces a rebuild of this artboard sets its type
 * in, else a promise that settles once it does: each line in its own face, a
 * headline in bold and the line under it in regular where they have no weight
 * of their own, and their translations in the faces of their languages.
 */
export function boardFacesPending(board: ArtboardState): Promise<void> | null {
  const made = designLayers(board);
  if (!made) return null;
  const locales = getLocalization([board])?.locales ?? [];
  const copyFamily = (made.headline ?? made.line ?? made.name)?.fontFamily ?? '';
  const wanted = (text: TextElementProps | null, face: Partial<Face>): WantedFace[] =>
    text ? inEveryLanguage({ element: text, overrides: carriedOverrides(board, text.id) }, { ...faceOf(text), ...face }, locales) : [];
  // The faces copyFace sets them in, from copyStyles.
  const copy = (text: TextElementProps | null, weight: string): Partial<Face> => ({
    fontFamily: text?.fontFamily || copyFamily,
    fontWeight: text?.fontWeight ?? weight,
  });
  return facesPending([
    ...wanted(made.name, { fontWeight: made.name?.fontWeight ?? '700' }),
    ...wanted(made.headline, copy(made.headline, '700')),
    ...wanted(made.line, copy(made.line, '400')),
  ]);
}

/**
 * True while a face this artboard's text was fitted in is still on its way, in
 * any of its languages. Art built in that state is fitted in the fallback, and
 * is worth fitting again once this turns false.
 */
export function boardFacesMissing(board: ArtboardState): boolean {
  const locales = getLocalization([board])?.locales ?? [];
  const texts = board.elements.filter((el): el is TextElementProps => el.type === 'text');
  return facesOnTheirWay(
    texts.flatMap((text) =>
      inEveryLanguage({ element: text, overrides: carriedOverrides(board, text.id) }, faceOf(text), locales).map(({ face }) => face)
    )
  );
}

/**
 * An App Store header or search artboard laid out again, as the design it was
 * made with. Null for art no design here made.
 *
 * It keeps what is on the artboard: the words as they were edited, their
 * translations, the screens, the type and its colours, the ground, and every
 * layer the user added. Only where things sit and how big they are is new,
 * and a colour the check finds hard to read on its ground where the line now
 * sits. A line under the name or the headline stays whenever it can be set at
 * a size that reads, with the name or the headline smaller to make the room
 * (lineLeftOut tells when it could not). A design that has lost its screens
 * gets the project's back, and one that has lost its name gets `appName`,
 * unless the user put a name of their own in its place.
 *
 * The layers keep their ids while they still carry the design's seed, so a
 * selection and a translation stay on the layer they were on. `seed` is for
 * an artboard an older build duplicated, whose ids are no longer the design's.
 */
export function rebuildCreativeBoard(
  board: ArtboardState,
  artboards: ArtboardState[],
  opts: { seed: string; appName: string }
): ArtboardState | null {
  const kind = board.creativeAsset;
  if (!isCreativeAssetKind(kind)) return null;
  const made = designLayers(board);
  if (!made) return null;
  // A Showcase sets its screens out in an order of its own (screenOrder), so
  // each goes in by the place it stands in. With one taken out or moved, the
  // others keep their order from left to right.
  if (lookOf(kind, made) === 'showcase') {
    const middle = (device: DeviceFrameElementProps) => (device.position?.x ?? 0) + (device.size?.width ?? 0) / 2;
    const standing = [...made.devices].sort((a, b) => middle(a) - middle(b));
    const order = screenOrder(standing.length);
    standing.forEach((device, place) => (made.devices[order[place]] = device));
  }

  const named = made.name ? oneLine(made.name.content) : '';
  const base = readProjectLook(artboards, named || opts.appName);
  const sourced = <T extends ArtboardElement>(element: T): Sourced<T> => ({
    element,
    overrides: carriedOverrides(board, element.id),
  });
  const type = made.headline ?? made.line ?? made.name;
  const look: ProjectLook = {
    ...base,
    ground: groundOf(board),
    darkGround: board.backgroundImage && type ? !isDark(type.color) : isDark(groundTone(board)),
    pictureGround: !!board.backgroundImage,
    fontFamily: type?.fontFamily || base.fontFamily,
    textColors: made.headline ? [made.headline.color] : made.name ? [made.name.color] : base.textColors,
    lineColor: made.line?.color ?? base.lineColor,
    nameStyle: made.name
      ? {
          fontFamily: made.name.fontFamily || base.fontFamily,
          color: made.name.color,
          ...(made.name.fontWeight ? { fontWeight: made.name.fontWeight } : {}),
          ...(made.name.fontStyle ? { fontStyle: made.name.fontStyle } : {}),
        }
      : base.nameStyle,
    copyStyles: {
      ...(made.headline ? { '700': styleOf(made.headline) } : {}),
      ...(made.line ? { '400': styleOf(made.line) } : {}),
    },
    headline: made.headline ? sourced(made.headline) : null,
    subhead: made.line ? sourced(made.line) : null,
    devices: made.devices.length > 0 ? made.devices.map(sourced) : base.devices,
  };
  const built = buildCreativeBoard(kind, lookOf(kind, made), look, made.seed ?? opts.seed, {
    size: board.size,
    row: made.devices.length,
    keepLines: true,
    colorsLater: true,
  });
  // Each screen keeps the id of the layer it was in. A Showcase numbers its
  // screens by where they stand, so the numbers can pass to other screens, and
  // a layer the user put over one of them would end up under another. On an
  // artboard an older build duplicated the design's ids come back, and
  // `tookFrom` says which new layer shows the screen of which old one.
  const renamed = new Map<string, string>();
  const tookFrom = new Map<string, string>();
  const screenWas = new Map<string, DeviceFrameElementProps>();
  for (const el of built.elements) {
    const match = el.type === 'device' ? PART.exec(el.id) : null;
    const source = match ? made.devices[Number(match[3] ?? 1) - 1] : undefined;
    if (!source) continue;
    const id = PART.test(source.id) ? source.id : el.id;
    if (id !== el.id) renamed.set(el.id, id);
    tookFrom.set(source.id, id);
    screenWas.set(el.id, source);
  }
  // A name of the user's in place of the design's stands in for it, so the
  // design adds no name of its own: a copy of it pasted with other words, say,
  // whatever the layer is called now and wherever it was moved. That is a
  // pasted copy of a design's name (copyOfName), a text layer of the user's
  // named as the name is, or one whose words lie where the design would set
  // the name, in any language.
  const builtName = built.elements.find((el): el is TextElementProps => el.type === 'text' && el.name === 'App name');
  const theirTexts = board.elements.filter((el): el is TextElementProps => el.type === 'text' && !made.ids.has(el.id));
  const nameBoard: ArtboardState = { ...board, elements: built.elements, localized: built.localized };
  const onName = (text: TextElementProps) =>
    [null, ...Object.keys(board.localized ?? {})].some((locale) => {
      const theirs = drawnArea(board, text, locale);
      const name = builtName && drawnArea(nameBoard, builtName, locale);
      return !!theirs && !!name && sharedArea(theirs, name) > 0;
    });
  const standIn = !made.name && theirTexts.some((text) => text.copyOfName || text.name === 'App name' || onName(text));
  // A line of the design keeps how it is drawn beyond its face and colour, an
  // outline or a gradient fill on it, say, and stays off when it is switched
  // off. A screen keeps its frame, a 3D one say, and how it is drawn. Each
  // layer stays in the group it was in.
  const lineWas: Record<string, TextElementProps | null> = { 'App name': made.name, Headline: made.headline, Subheadline: made.line };
  const laidScreens: { id: string; was: DeviceFrameElementProps }[] = [];
  const laidOut = built.elements.flatMap((el) => {
    if (standIn && el.type === 'text' && el.name === 'App name') return [];
    const was = el.type === 'text' ? lineWas[el.name ?? ''] : screenWas.get(el.id);
    const look = was?.type === 'text' ? drawnAs(was) : was?.type === 'device' ? framedAs(was) : {};
    const shown = { ...el, ...look, ...(was ? groupOf(was) : {}) } as ArtboardElement;
    const id = renamed.get(el.id) ?? el.id;
    if (was?.type === 'device') laidScreens.push({ id, was });
    return [id !== el.id ? ({ ...shown, id } as ArtboardElement) : shown];
  });
  // The layers of the design stay stacked as they were, so a layer between
  // two of them stays between the same two: a screen another came down over,
  // say, or a name the user brought in front of the screens. A layer the
  // design adds takes the place it gives it.
  const stackOf = new Map<string, number>();
  board.elements.forEach((el, index) => {
    const id = tookFrom.get(el.id);
    if (id) stackOf.set(id, index);
  });
  for (const [layer, was] of Object.entries(lineWas)) {
    const now = was && laidOut.find((el) => el.type === 'text' && el.name === layer);
    if (was && now) stackOf.set(now.id, board.elements.indexOf(was));
  }
  const slots = laidOut.flatMap((el, index) => (stackOf.has(el.id) ? [index] : []));
  const stacked = slots.map((slot) => laidOut[slot]).sort((a, b) => stackOf.get(a.id)! - stackOf.get(b.id)!);
  slots.forEach((slot, rank) => (laidOut[slot] = stacked[rank]));
  // Where only the names told which line was the design's, one the design
  // has no room for now stays as one of the user's layers, with its words and
  // translations: the name a layer has is the user's to change, so it can't
  // say the words are the design's to drop. A line pasted onto an older
  // build's copy of a Wordmark stays.
  if (made.byName && made.line && !laidOut.some((el) => el.type === 'text' && el.name === 'Subheadline')) made.ids.delete(made.line.id);
  const ours = (id: string) => made.ids.has(id);

  // The user's own layers stay where they are. One under the whole design
  // stays under it, and any other stays right under the layer of the design
  // that was over it, such as a card behind a line, or over the design when
  // none was. One that a screen comes down over is brought in front of it
  // afterwards (inFrontOfScreens).
  const counterpart = (el: ArtboardElement) => {
    const id = tookFrom.get(el.id) ?? el.id;
    const same = laidOut.findIndex((one) => one.id === id);
    if (same >= 0) return same;
    return laidOut.findIndex((one) => (el.type === 'device' ? one.type === 'device' : one.type === 'text' && one.name === el.name));
  };
  const first = board.elements.findIndex((el) => ours(el.id));
  const under: ArtboardElement[] = [];
  const over: ArtboardElement[] = [];
  const before = new Map<number, ArtboardElement[]>();
  board.elements.forEach((el, index) => {
    if (ours(el.id)) return;
    if (index < first) return void under.push(el);
    const next = board.elements
      .slice(index + 1)
      .filter((one) => ours(one.id))
      .map(counterpart)
      .find((at) => at >= 0);
    if (next === undefined) over.push(el);
    else before.set(next, [...(before.get(next) ?? []), el]);
  });

  const localized: NonNullable<ArtboardState['localized']> = {};
  for (const [locale, layers] of Object.entries(board.localized ?? {})) {
    const kept = Object.fromEntries(Object.entries(layers ?? {}).filter(([id]) => !ours(id)));
    if (Object.keys(kept).length > 0) localized[locale] = kept;
  }
  const design = new Set(laidOut.map((el) => el.id));
  for (const [locale, layers] of Object.entries(built.localized ?? {})) {
    const moved = Object.entries(layers).flatMap(([id, ov]) => {
      const now = renamed.get(id) ?? id;
      return design.has(now) ? [[now, ov]] : [];
    });
    if (moved.length > 0) localized[locale] = { ...localized[locale], ...Object.fromEntries(moved) };
  }
  languageFrames(board, laidScreens, laidOut, localized);
  // The name keeps what each language had for it: a word of its own, a name
  // switched off, a face and a size picked for that language. One that is the
  // name itself, as it was then or as it is now, follows the name here, line
  // breaks and all, and keeps its own size if it had one. A translation that
  // was up to date stays up to date, and one that is not keeps saying so.
  if (made.name) {
    const was = made.name.content;
    const names = laidOut.filter((el): el is TextElementProps => el.type === 'text' && el.name === 'App name');
    const carried = carriedOverrides(board, made.name.id);
    // A size of its own counts too, though it is all a language has.
    const languages = Object.keys(board.localized ?? {}).filter(
      (locale) => carried[locale] || board.localized?.[locale]?.[made.name!.id]?.detached?.includes('fontSize')
    );
    for (const locale of languages) {
      const ov = carried[locale] ?? {};
      const entry = look.locales.find((one) => one.code === locale);
      for (const name of names) {
        let next: ElementLocaleOverride = { ...localized[locale]?.[name.id], ...ov };
        const itself = ov.content !== undefined && (oneLine(ov.content) === oneLine(was) || ov.sourceHash === hash32(ov.content));
        if (itself) {
          next.content = name.content;
          next.sourceHash = hash32(name.content);
        } else if (ov.sourceHash && ov.sourceHash === hash32(was)) {
          next.sourceHash = hash32(name.content);
        } else if (ov.content !== undefined && !ov.sourceHash) {
          // Nothing says what its words were made from, so nothing says they are up to date.
          delete next.sourceHash;
        }
        const size = ownSize(board, locale, made.name, name);
        // A size of its own stays while the name is switched off, for when it is back on.
        if (entry && (size !== undefined || (!next.hidden && !itself && next.content !== undefined))) {
          next = sizedToShow(name, entry, next, size);
        }
        (localized[locale] ??= {})[name.id] = next;
      }
    }
  }
  // A size a language picked for the headline or the line under it stays the
  // same way, smaller only where its words would not show whole at it.
  for (const [was, layer] of [[made.headline, 'Headline'], [made.line, 'Subheadline']] as const) {
    const now = was && laidOut.find((el): el is TextElementProps => el.type === 'text' && el.name === layer);
    if (!was || !now) continue;
    for (const locale of Object.keys(board.localized ?? {})) {
      const size = ownSize(board, locale, was, now);
      const entry = look.locales.find((one) => one.code === locale);
      if (size === undefined || !entry) continue;
      (localized[locale] ??= {})[now.id] = sizedToShow(now, entry, localized[locale]?.[now.id] ?? {}, size);
    }
  }

  const { localized: _before, ...rest } = board;
  const placed = { ...rest, elements: [...under, ...laidOut.flatMap((el, index) => [...(before.get(index) ?? []), el]), ...over] };
  const rebuilt: ArtboardState = {
    ...placed,
    elements: inTheirOrder(board, placed.elements, (el) => !design.has(el.id)),
    ...(Object.keys(localized).length > 0 ? { localized } : {}),
  };
  const screens = {
    was: new Set(made.devices.map((device) => device.id)),
    now: new Set(laidOut.flatMap((el) => (el.type === 'device' ? [el.id] : []))),
  };
  const userUnder = new Set(under.map((el) => el.id));
  const mine = (el: ArtboardElement) => !design.has(el.id) && !userUnder.has(el.id);
  const lifted = { ...rebuilt, elements: inFrontOfScreens(board, rebuilt, screens, mine) };
  const colored = { ...lifted, elements: colorsForGround(lifted, look, true, (el) => design.has(el.id)) };
  return languageColors(keepLanguagePaints(colored, lifted, design), design);
}

/** What a line of a design is drawn with beyond its words, face, size and colour, which the design leaves as the user set it. */
const DRAWN_KEYS = ['outlineColor', 'outlineWidth', 'fillGradient', 'textDecoration', 'opacity', 'shadow', 'blur', 'hidden'] as const;

function drawnAs(text: TextElementProps): Partial<TextElementProps> {
  return Object.fromEntries(DRAWN_KEYS.flatMap((key) => (text[key] === undefined ? [] : [[key, structuredClone(text[key])]])));
}

/** What a screen of a design is framed in beyond the device, which the design leaves as the user set it: a 3D pose, a body colour. */
const FRAME_KEYS = [
  'customFrameSrc',
  'styleType',
  'matrix3d',
  'pose3d',
  'frameColor3d',
  'rotation3d',
  'lens3d',
  'finish3d',
  'bodyColor3d',
  'light3d',
  'glare3d',
  'fold3d',
  'hinge3d',
  'frameColor',
  'frameOpacity',
  'frameStyle',
  'notchColor',
] as const;

/** A screen's frame, and how it is drawn: faded, with a shadow, blurred. */
function framedAs(device: DeviceFrameElementProps): Partial<DeviceFrameElementProps> {
  return Object.fromEntries(
    [...FRAME_KEYS, ...DRAWN_ONLY].flatMap((key) => (device[key] === undefined ? [] : [[key, structuredClone(device[key])]]))
  );
}

/**
 * The frames each language shows the screens of a design in, where it has
 * one of its own: the device, a 3D style. A frame of another shape than the
 * screen's, an iPad where the design has an iPhone, is set in the place the
 * design gives the screen, as big as fits in it, from its top, so its picture
 * shows whole in it and nothing else moves. A language that shows flat a
 * screen the design shows in 3D keeps the part of the picture it showed: a
 * 3D screen is laid out with all of its picture, and a zoom the language
 * took from the design would be lost.
 */
function languageFrames(
  board: ArtboardState,
  screens: { id: string; was: DeviceFrameElementProps }[],
  laidOut: ArtboardElement[],
  localized: NonNullable<ArtboardState['localized']>
): void {
  for (const { id, was } of screens) {
    const screen = laidOut.find((el): el is DeviceFrameElementProps => el.id === id && el.type === 'device');
    if (!screen) continue;
    for (const [locale, layers] of Object.entries(board.localized ?? {})) {
      const ov = layers?.[was.id] as Record<string, unknown> | undefined;
      const keys = ((ov?.detached as string[] | undefined) ?? []).filter(
        (key) => (key === 'deviceType' || (FRAME_KEYS as readonly string[]).includes(key)) && ov![key] !== undefined
      );
      if (keys.length === 0) continue;
      const next = { ...localized[locale]?.[id] } as Record<string, unknown>;
      for (const key of keys) next[key] = structuredClone(ov![key]);
      const detached = new Set([...((next.detached as string[] | undefined) ?? []), ...keys]);
      const own = { ...screen, ...next } as DeviceFrameElementProps;
      const itsOwn = (ov?.detached as string[] | undefined) ?? [];
      if (!itsOwn.includes('screenshotRect') && !isDevice3dStyle(own.styleType) && isDevice3dStyle(screen.styleType)) {
        const shown = was.screenshotRect ?? WHOLE_SCREEN;
        if (!sameRect(shown, screen.screenshotRect ?? WHOLE_SCREEN)) {
          next.screenshotRect = structuredClone(shown);
          detached.add('screenshotRect');
          if (!itsOwn.includes('screenshotObjectFit')) {
            next.screenshotObjectFit = was.screenshotObjectFit ?? 'cover';
            detached.add('screenshotObjectFit');
          }
        }
      }
      if (!sameShape(own, screen)) {
        const aspect = aspectOf(own);
        const { width, height } = screen.size;
        const size = width / height > aspect ? { width: height * aspect, height } : { width, height: width / aspect };
        next.size = { width: round(size.width), height: round(size.height) };
        next.position = { x: round(screen.position.x + (width - size.width) / 2), y: screen.position.y };
        detached.add('size');
        detached.add('position');
      }
      next.detached = [...detached];
      (localized[locale] ??= {})[id] = next as ElementLocaleOverride;
    }
  }
}

/** The face a line is set in, for copyStyles. */
function styleOf(text: TextElementProps): Pick<TextElementProps, 'fontFamily' | 'fontWeight' | 'fontStyle'> {
  return {
    fontFamily: text.fontFamily,
    ...(text.fontWeight ? { fontWeight: text.fontWeight } : {}),
    ...(text.fontStyle ? { fontStyle: text.fontStyle } : {}),
  };
}

/** The group a layer is in, if any. */
function groupOf(el: ArtboardElement): Partial<ArtboardElement> {
  return {
    ...(el.groupId ? { groupId: el.groupId } : {}),
    ...(el.groupName ? { groupName: el.groupName } : {}),
  };
}

/**
 * Where a layer shows on the board in a language, null where it doesn't. For
 * text only where its words are drawn, not the empty rest of its box.
 */
function drawnArea(board: ArtboardState, el: ArtboardElement, locale: string | null): PixelRect | null {
  const ov = locale ? board.localized?.[locale]?.[el.id] : undefined;
  if (el.hidden || ov?.hidden) return null;
  const shown = ov ? resolveElementForLocale(el, ov, undefined, { fit: false }) : el;
  const box = shown.type === 'text' ? boundsOfPart(shown, wordsArea(shown)) : boundsOf(shown);
  const x = Math.max(0, box.x);
  const y = Math.max(0, box.y);
  const width = Math.min(board.size.width, box.x + box.width) - x;
  const height = Math.min(board.size.height, box.y + box.height) - y;
  return width > 0 && height > 0 ? { x, y, width, height } : null;
}

/**
 * Where the corners of a layer are drawn in this language: for text, of where
 * its words are, each turned with the layer, the way it is drawn, and held on
 * the board, where all that shows of it is. Null for one that is switched
 * off or off the board.
 */
function drawnCorners(board: ArtboardState, el: ArtboardElement, locale: string | null): [number, number][] | null {
  if (!drawnArea(board, el, locale)) return null;
  const ov = locale ? board.localized?.[locale]?.[el.id] : undefined;
  const shown = ov ? resolveElementForLocale(el, ov, undefined, { fit: false }) : el;
  const part = shown.type === 'text' ? wordsArea(shown) : { x: 0, y: 0, width: shown.size?.width ?? 0, height: shown.size?.height ?? 0 };
  const held = (value: number, most: number) => Math.min(Math.max(value, 0), most);
  return cornersOfPart(shown, part).map(([x, y]) => [held(x, board.size.width), held(y, board.size.height)]);
}

/**
 * True when `el` hides all of what lies within `corners` in this language, so
 * nothing of it shows: a rectangle or a round shape filled in solid colours
 * at full opacity, with every corner inside its outline, rounded corners and
 * all, at any angle either is turned to (onShape). A fill that lets the
 * ground show through, a ring, an outline and a picture, which can be clear
 * in places, hide nothing.
 */
function hidesWhole(board: ArtboardState, el: ArtboardElement, locale: string | null, corners: [number, number][]): boolean {
  const ov = locale ? board.localized?.[locale]?.[el.id] : undefined;
  if (el.hidden || ov?.hidden) return false;
  const shape = ov ? resolveElementForLocale(el, ov, undefined, { fit: false }) : el;
  if (shape.type !== 'shape' || (shape.opacity ?? 1) < 1 || (shape.blur ?? 0) > 0) return false;
  const round = shape.shapeType === 'circle';
  if (!(shape.shapeType === 'rectangle' || (round && !((shape.innerRadius ?? 0) > 0)))) return false;
  // The fill's own opacity, the way ShapeElement draws it: 0 and 1 both leave the colour as it is.
  const share = !shape.fillOpacity || shape.fillOpacity === 1 ? 1 : shape.fillOpacity;
  const fill = shape.fillGradient;
  const gradient = !!fill && typeof fill.color1 === 'string' && typeof fill.color2 === 'string' && typeof fill.angle === 'number';
  const paints = gradient ? [fill.color1, fill.color2] : [shape.fillColor];
  if (!paints.every((paint) => (readCssColor(paint)?.a ?? 0) * share >= 1)) return false;
  // The outline is drawn over the fill, so a corner on it is hidden too.
  return corners.every(([x, y]) => {
    const on = onShape(shape, x, y);
    return on === 'fill' || on === 'outline';
  });
}

/**
 * The user's layers in `list` with those that belong together, in one group
 * or lying on one another in any language, in the order they were in on
 * `was` among themselves. Each keeps one of the places the lot was given, so
 * the white of a badge laid out under another layer of the design than its
 * number stays under the number.
 */
function inTheirOrder(was: ArtboardState, list: ArtboardElement[], theirs: (el: ArtboardElement) => boolean): ArtboardElement[] {
  const user = list.filter(theirs);
  const rank = new Map(was.elements.map((el, index) => [el.id, index]));
  const languages = [null, ...Object.keys(was.localized ?? {})];
  const together = (one: ArtboardElement, other: ArtboardElement) =>
    (!!one.groupId && one.groupId === other.groupId) ||
    languages.some((locale) => {
      const a = drawnArea(was, one, locale);
      const b = drawnArea(was, other, locale);
      return !!a && !!b && sharedArea(a, b) > 0;
    });
  const out = [...list];
  const seen = new Set<ArtboardElement>();
  for (const start of user) {
    if (seen.has(start)) continue;
    const lot = [start];
    seen.add(start);
    for (let at = 0; at < lot.length; at++) {
      for (const other of user) {
        if (!seen.has(other) && together(lot[at], other)) {
          seen.add(other);
          lot.push(other);
        }
      }
    }
    const places = lot.map((el) => list.indexOf(el)).sort((a, b) => a - b);
    const ordered = [...lot].sort((a, b) => (rank.get(a.id) ?? 0) - (rank.get(b.id) ?? 0));
    places.forEach((place, index) => (out[place] = ordered[index]));
  }
  return out;
}

/**
 * The user's layers brought in front of the design's screens that would now
 * cover them. A screen that grew or moved can come down over a badge that was
 * on the one beside it, and the badge would be lost under it. Only where the
 * two show on the board counts, in any of its languages, and for text only
 * where its words are drawn, not the empty rest of its box. A layer that a
 * screen was over already, such as a glow tucked behind one, keeps its place
 * in the stack, and so does one under the whole design. A group goes up
 * whole, a part of it a screen was over included, and a layer of the user's
 * lying on one that goes up, such as the number on a pill, goes with it when
 * it was in view in a language. A layer hidden whole under a solid shape of
 * the user's, such as a number under its pill, was in view nowhere, so it
 * stays. One under a see-through or hollow shape shows, so it is in view.
 * What goes up goes over the screen that would cover it, and never lower than
 * it was.
 * Layers brought up stay in the order they were in, so one that was over
 * another is over it still.
 */
function inFrontOfScreens(
  was: ArtboardState,
  now: ArtboardState,
  screens: { was: Set<string>; now: Set<string> },
  mine: (el: ArtboardElement) => boolean
): ArtboardElement[] {
  const languages = [null, ...new Set([...Object.keys(was.localized ?? {}), ...Object.keys(now.localized ?? {})])];
  const drawn = new Map<string, PixelRect | null>();
  const onBoard = (board: ArtboardState, el: ArtboardElement, locale: string | null): PixelRect | null => {
    const key = [board === was ? 'was' : 'now', locale ?? '', el.id].join('\u0000');
    if (!drawn.has(key)) drawn.set(key, drawnArea(board, el, locale));
    return drawn.get(key)!;
  };
  /** The places in `list` of the screens stacked over `el` that cover some of it in this language. */
  const over = (board: ArtboardState, list: ArtboardElement[], ids: Set<string>, el: ArtboardElement, locale: string | null) => {
    const box = onBoard(board, el, locale);
    if (!box) return [];
    const at = list.findIndex((one) => one.id === el.id);
    return list.flatMap((one, index) => {
      if (index <= at || !ids.has(one.id) || one.type !== 'device') return [];
      const screen = onBoard(board, one, locale);
      return screen && sharedArea(box, screen) > 0 ? [index] : [];
    });
  };
  /** True where a solid shape of the user's lies over all of `el`, so none of it shows: a number under its pill (hidesWhole). */
  const hiddenUnder = (el: ArtboardElement, locale: string | null) => {
    const corners = drawnCorners(was, el, locale);
    const at = was.elements.indexOf(el);
    return !!corners && was.elements.slice(at + 1).some((other) => mine(other) && hidesWhole(was, other, locale, corners));
  };
  const wasClear = (el: ArtboardElement, locale: string | null) => {
    const before = was.elements.find((one) => one.id === el.id);
    return !before || (over(was, was.elements, screens.was, before, locale).length === 0 && !hiddenUnder(before, locale));
  };

  const touching = (one: ArtboardElement, other: ArtboardElement) =>
    languages.some((locale) => {
      const a = onBoard(now, one, locale);
      const b = onBoard(now, other, locale);
      return !!a && !!b && sharedArea(a, b) > 0;
    });
  const inView = (el: ArtboardElement) => languages.some((locale) => wasClear(el, locale));

  // The screen each layer that goes up has to be in front of.
  const list = now.elements;
  const floors = new Map<ArtboardElement, number>();
  for (const el of list) {
    if (!mine(el)) continue;
    const coming = languages.flatMap((locale) => (wasClear(el, locale) ? over(now, list, screens.now, el, locale) : []));
    if (coming.length === 0) continue;
    const top = Math.max(...coming);
    const going = [el];
    for (let at = 0; at < going.length; at++) {
      const one = going[at];
      // One in front of the screen already goes too, so the lot keeps its order.
      for (const other of list) {
        if (going.includes(other) || !mine(other)) continue;
        const mate = !!one.groupId && other.groupId === one.groupId;
        const lyingOn = list.indexOf(other) > list.indexOf(one) && touching(one, other);
        if (mate || (lyingOn && inView(other))) going.push(other);
      }
    }
    for (const one of going) floors.set(one, Math.max(floors.get(one) ?? -1, top));
  }
  // Each goes in over its screen and over the ones put back before it, and no
  // lower among the layers that stay than it was.
  const out = list.filter((el) => !floors.has(el));
  let after = -1;
  list.forEach((el, at) => {
    if (!floors.has(el)) return;
    const stays = list.slice(at + 1).find((one) => !floors.has(one));
    const was = stays ? out.indexOf(stays) : out.length;
    after = Math.max(after + 1, out.indexOf(list[floors.get(el)!]) + 1, was);
    out.splice(after, 0, el);
  });
  return out;
}

/**
 * The size a language set a line of the design in, in the same proportion to
 * the line as it was then. A line laid out bigger takes its translations up
 * with it.
 */
function ownSize(board: ArtboardState, locale: string, was: TextElementProps, now: TextElementProps): number | undefined {
  const ov = board.localized?.[locale]?.[was.id];
  if (!ov?.detached?.includes('fontSize') || !(typeof ov.fontSize === 'number' && ov.fontSize > 0) || !(was.fontSize > 0)) return undefined;
  return Math.floor(((ov.fontSize * now.fontSize) / was.fontSize) * 10) / 10;
}

/**
 * A language's own words for a text layer, at a size at which they show whole
 * in its box: `most` when they do there, else the largest under it that does.
 * Without `most` the words take the size the layer has, made smaller where the
 * page would not fit them (inLanguage). Words too long for any size are left
 * as they are, for the check to report.
 */
function sizedToShow(text: TextElementProps, entry: LocaleEntry, ov: ElementLocaleOverride, most?: number): ElementLocaleOverride {
  const sized = (fontSize: number): ElementLocaleOverride => ({
    ...ov,
    fontSize,
    detached: [...(ov.detached ?? []).filter((key) => key !== 'fontSize'), 'fontSize'],
  });
  const start = most === undefined ? ov : sized(most);
  const shown = inLanguage(text, entry, start);
  if (showsWhole(shown)) return start;
  let fits = 0;
  let over = shown.fontSize;
  for (let step = 0; step < 14 && over - fits > 0.1; step++) {
    const middle = (fits + over) / 2;
    if (showsWhole({ ...shown, fontSize: middle })) fits = middle;
    else over = middle;
  }
  return fits > 0 ? sized(Math.floor(fits * 10) / 10) : start;
}

/** True where two lines are painted alike: the same colour, and the same gradient or none. */
function samePaint(one: TextElementProps, other: TextElementProps): boolean {
  return one.color === other.color && JSON.stringify(one.fillGradient ?? null) === JSON.stringify(other.fillGradient ?? null);
}

/**
 * Where Rebuild gave a line of the design a new paint for where the base's
 * words lie (colorsForGround), each language that takes its paint from the
 * base keeps the old one as its own, unless the new paint surely reads on as
 * much of its words as the old one could (readsOnAsMuch). A language's words
 * can lie elsewhere: a short German name all on a dark picture, where the
 * long English one ends on a white ground, stays white rather than taking
 * the dark colour English needs, and so does one only a page could judge.
 * `was` is the board before the new paints, laid out the same.
 */
function keepLanguagePaints(board: ArtboardState, was: ArtboardState, design: Set<string>): ArtboardState {
  const repainted = board.elements.flatMap((el): [TextElementProps, TextElementProps][] => {
    const old = was.elements.find((one) => one.id === el.id);
    return el.type === 'text' && design.has(el.id) && old?.type === 'text' && !samePaint(old, el) ? [[old, el]] : [];
  });
  if (repainted.length === 0) return board;
  let localized = board.localized;
  for (const entry of getLocalization([board])?.locales ?? []) {
    const layers = board.localized?.[entry.code];
    // A layer the language switches off is not on its board (projectArtboards).
    const view = {
      ...board,
      elements: board.elements.flatMap((el) => (layers?.[el.id]?.hidden ? [] : [resolveElementForLocale(el, layers?.[el.id], entry, { fit: false })])),
    };
    for (const [old, now] of repainted) {
      const ov = layers?.[now.id];
      const shown = view.elements.find((el): el is TextElementProps => el.id === now.id && el.type === 'text');
      if (!shown || shown.hidden) continue;
      // The line as the language showed it before, painted as it was.
      const before = resolveElementForLocale(old, ov, entry, { fit: false }) as TextElementProps;
      const asBefore = { ...shown, color: before.color, fillGradient: before.fillGradient };
      if (samePaint(asBefore, shown)) continue;
      const { colors: grounds, unseen } = behindWords(view, shown);
      if (grounds && readsOnAsMuch(shown, asBefore, grounds, unseen)) continue;
      // Null keeps a gradient off where the line had none (resolveElementForLocale).
      const keys = (['color', 'fillGradient'] as const).filter(
        (key) => !ov?.detached?.includes(key) && JSON.stringify(old[key] ?? null) !== JSON.stringify(now[key] ?? null)
      );
      const kept: Record<string, unknown> = { ...(ov ?? {}), detached: [...(ov?.detached ?? []), ...keys] };
      for (const key of keys) kept[key] = old[key] ?? null;
      localized = { ...localized, [entry.code]: { ...localized?.[entry.code], [now.id]: kept as ElementLocaleOverride } };
    }
  }
  return localized === board.localized ? board : { ...board, localized };
}

/**
 * A line of the design that a language's own colour, gradient or opacity
 * leaves impossible to make out on the ground is made to read, the same as
 * the line itself would be (colorsForGround). The language's colour or
 * gradient gives way to the line's own where that reads there and surely
 * reads on more of it. Where it doesn't, as for a line the language set at
 * 90% on a mid-grey, short words at the pale end of the ground, a line whose
 * card the language took away, or a gradient of the line's that could go
 * either way on a picture under a dark veil, the language takes the line's
 * colour, black or white, whichever reads through its opacity, without the
 * line's gradient. So does a line that takes its paint from the base, where
 * the base reads as well as any colour would, or isn't hard to read, and the
 * language doesn't, as when the language hides the card under it, or its
 * words run off a faint picture onto a ground the base's paint is lost on.
 * Where no colour reads on all of what the letters lie on, as through the
 * language's faint opacity, the language takes the one that reads on the
 * most of it, and its paint stays where none reads on more. A line
 * partly on a picture or a screen changes only where the new paint surely
 * reads on more of it, whatever is under that part (readsOnMore). The line
 * is judged as the language shows it, outline and all, the way the check
 * judges it.
 */
function languageColors(board: ArtboardState, design: Set<string>): ArtboardState {
  if (!board.localized || board.backgroundImage?.trim()) return board;
  const entries = getLocalization([board])?.locales ?? [];
  let changed = false;
  const localized = Object.fromEntries(
    Object.entries(board.localized).map(([locale, layers]) => {
      const entry = entries.find((one) => one.code === locale);
      // A layer the language switches off is not on its board (projectArtboards).
      const view = {
        ...board,
        elements: board.elements.flatMap((el) =>
          layers?.[el.id]?.hidden ? [] : [resolveElementForLocale(el, layers?.[el.id], entry, { fit: false })]
        ),
      };
      // Every line of the design, with an override of the language's or not.
      const lines = new Set([
        ...Object.keys(layers ?? {}),
        ...board.elements.filter((el) => el.type === 'text' && design.has(el.id)).map((el) => el.id),
      ]);
      const kept = [...lines].flatMap((id): [string, ElementLocaleOverride][] => {
        const ov = layers?.[id];
        const as = ov ? [[id, ov] as [string, ElementLocaleOverride]] : [];
        const own = board.elements.find((el): el is TextElementProps => el.id === id && el.type === 'text');
        const shown = view.elements.find((el): el is TextElementProps => el.id === id && el.type === 'text');
        const record = (ov ?? {}) as Record<string, unknown>;
        const paints = ['color', 'fillGradient'].filter((key) => ov?.detached?.includes(key) && record[key] !== undefined);
        const faded = !!ov?.detached?.includes('opacity') && typeof record.opacity === 'number';
        if (!own || !shown || !design.has(id)) return as;
        if (shown.hidden) return as;
        // What the letters lie on in this language: the ground, or a card
        // under them, and how much of them lie on a picture or a screen
        // (behindWords). Where only a page could tell, the line is left as it
        // is.
        const { colors: grounds, unseen } = behindWords(view, shown);
        if (!grounds) return as;
        // A line that takes its paint from the base is the language's to
        // change where the base reads as well as black or white would, which
        // Rebuild lays it out to do (colorsForGround), and where the base
        // isn't hard to read, which Rebuild leaves as the user painted it:
        // that paint may read in the base, as on a faint picture, and not
        // where a language's words lie.
        const baseReads = () => {
          const { colors: inBase, unseen: hiddenInBase } = behindWords(board, own);
          if (!inBase || !hardToRead(own, inBase, hiddenInBase)) return true;
          return !['#000000', '#FFFFFF'].some((color) => readsOnMore({ ...own, color, fillGradient: undefined }, own, inBase, hiddenInBase));
        };
        if (paints.length === 0 && !faded && !baseReads()) return as;
        if (!hardToRead(shown, grounds, unseen)) return as;
        const kept: Record<string, unknown> = { ...(ov ?? {}) };
        for (const key of paints) delete kept[key];
        const still = (ov?.detached ?? []).filter((key) => !paints.includes(key));
        // The line's own paint, through the language's opacity and outline.
        // Where it can't be read either, or could go either way and doesn't
        // surely read on more of the line than the language's, as on a
        // picture under a dark veil, black or white may.
        const itsOwn = { ...shown, color: own.color, fillGradient: own.fillGradient };
        if (hardToRead(itsOwn, grounds, unseen) || !readsOnMore(itsOwn, shown, grounds, unseen)) {
          let color = readableAt([own.color, '#000000', '#FFFFFF'], grounds, shown.opacity ?? 1);
          // No colour reads on all the letters lie on in this language, as
          // through its faint opacity, or where they lie partly on a white
          // card and partly on a dark ground. The language takes the one
          // that reads on the most of it.
          if (vanishesOn({ ...shown, color, fillGradient: undefined }, grounds)) color = mostReadable(shown, [own.color, '#000000', '#FFFFFF'], grounds);
          // Its paint stays where the new colour doesn't surely read on more
          // of the line than the paint it shows: taking that away would make
          // nothing easier to read.
          if (!readsOnMore({ ...shown, color, fillGradient: undefined }, shown, grounds, unseen)) return as;
          if (color === own.color && !own.fillGradient && paints.length === 0) return as;
          if (color !== own.color || own.fillGradient) {
            kept.color = color;
            still.push('color');
          }
          // Null leaves the line's gradient off in this language (resolveElementForLocale).
          if (own.fillGradient) {
            kept.fillGradient = null;
            still.push('fillGradient');
          }
        }
        changed = true;
        if (still.length > 0) kept.detached = still;
        else delete kept.detached;
        return [[id, kept as ElementLocaleOverride]];
      });
      return [locale, Object.fromEntries(kept)];
    })
  );
  return changed ? { ...board, localized } : board;
}
