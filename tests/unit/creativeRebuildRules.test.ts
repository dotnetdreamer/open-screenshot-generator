// Rules that hold for every header and search design, on projects made up at
// random: screenshots in several languages, phones a language switches off,
// turns into an iPad or shows in 3D, layers of the user's grouped, stacked and
// pasted, styles a language picked for itself, artboards copied between
// projects. Each test makes its cases from a fixed seed, so a failure names
// one that can be made again. RULES_CASES sets how many (the suite runs a
// few dozen; run thousands before calling a change done).

import { writeFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildCreativeBoard, canRebuildCreativeBoard, CREATIVE_LOOKS, readProjectLook, rebuildCreativeBoard } from '@/lib/creative/layouts';
import { boundsOf, boundsOfPart, layerUnder, onShape, sharedArea } from '@/lib/creative/bounds';
import { checkCreativeBoard, checkCreativeView } from '@/lib/creative/check';
import { colorsBehindWords } from '@/lib/creative/legible';
import { EXAMPLE_SCREENS } from '@/lib/creative/specs';
import { wordsArea } from '@/lib/creative/typeFit';
import { getDeviceDescriptor, swapDeviceInElements } from '@/lib/deviceRegistry';
import { isDevice3dStyle } from '@/lib/devicePerspective';
import { parseCssColor, perceivedLightness, rgbToHex } from '@/lib/graphics/color';
import { hash32 } from '@/lib/i18n/hash';
import { isStaleOverride } from '@/lib/i18n/localization';
import { projectArtboards, resolveElementForLocale, unprojectArtboards } from '@/lib/i18n/project';
import { applyLocaleOverride } from '@/lib/mcp/localeTools';
import { pickElements, placeArtboard, placeElements, rebaseLanguages, removeElements } from '@/lib/tabs/transfer';
import type {
  ArtboardElement,
  ArtboardState,
  CreativeAssetKind,
  DeviceFrameElementProps,
  DeviceType,
  ElementLocaleOverride,
  LocaleEntry,
  ShapeElementProps,
  TextElementProps,
} from '@/types/artboard';

const CASES = Number(process.env.RULES_CASES ?? 30);
const SEED = Number(process.env.RULES_SEED ?? 1);

/** mulberry32: the same seed gives the same cases on every machine. */
function random(seed: number) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    chance: (share: number) => next() < share,
    pick: <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)],
    between: (low: number, high: number) => low + next() * (high - low),
  };
}
type Random = ReturnType<typeof random>;

const LANGUAGES: LocaleEntry[] = [{ code: 'de-DE' }, { code: 'ja' }];
const LOCALIZATION = { baseLocale: 'en-US', locales: LANGUAGES };
/** A project the art is copied into, with German as its base language. */
const GERMAN_BASE = { baseLocale: 'de-DE', locales: [{ code: 'en-US' }, { code: 'ja' }] };
const KINDS: CreativeAssetKind[] = ['header', 'search', 'universal'];
/** Words as one line, the way a name set over two lines is still one name. */
const oneLine = (content: string) => content.replace(/[^\S  ]+/g, ' ').trim();
const PHONES: DeviceType[] = ['iphone-16-pro', 'iphone-15', 'ipad-pro-13'];
const WHOLE = { left: 0, top: 0, width: 100, height: 100 };

/** True where a picture made for one device shows the same way in the other (layouts.ts sameShape). */
function fitsShape(one: DeviceType, other: DeviceType): boolean {
  if (one === other) return true;
  const a = getDeviceDescriptor(one);
  const b = getDeviceDescriptor(other);
  return a.category === b.category && Math.abs(a.nativeAspect / b.nativeAspect - 1) < 0.02;
}

/** The pictures here are named for the language and the device they were made for: asset:de:ipad-pro-13:4. */
function madeFor(src: string | undefined): { language: string; device: DeviceType } | null {
  const match = /^asset:([^:]+):([^:]+):/.exec(src ?? '');
  return match ? { language: match[1], device: match[2] as DeviceType } : null;
}

const short = (code: string | null) => (code ? code.slice(0, 2) : 'en');

/** The case being checked. RULES_DUMP=<file> writes it there when a rule fails, to look at. */
let current: unknown = null;
function keep(check: () => void): void {
  try {
    check();
  } catch (error) {
    if (process.env.RULES_DUMP) writeFileSync(process.env.RULES_DUMP, JSON.stringify(current, null, 1));
    throw error;
  }
}

// --- a project made up at random ----------------------------------------------

interface Made {
  project: ArtboardState[];
  /** Where each picture is shown: its phone and the language it is shown in. */
  shownBy: Map<string, { board: ArtboardState; phone: DeviceFrameElementProps }>;
}

function madeUpProject(rng: Random, index: number): Made {
  let picture = 0;
  const shownBy = new Map<string, { board: ArtboardState; phone: DeviceFrameElementProps }>();
  const boards = Array.from({ length: 1 + Math.floor(rng.next() * 4) }, (_, at) => {
    const board: ArtboardState = {
      id: `shot-${index}-${at}`,
      name: `Shot ${at + 1}`,
      position: { x: 0, y: 0 },
      size: { width: 1206, height: 2622 },
      backgroundColor: rng.pick(['#101827', '#F7EFE6', '#356348', '#FFFFFF']),
      zoom: 1,
      elements: [],
      localization: LOCALIZATION,
      localized: {},
    };
    if (at === 0) {
      board.elements.push({
        id: `head-${index}`,
        type: 'text',
        name: 'Headline',
        position: { x: 100, y: 200 },
        size: { width: 1000, height: 400 },
        rotation: 0,
        scale: 1,
        content: rng.pick(['Plan your day your own way', 'Track every habit', 'Notes that stay in sync']),
        fontSize: 60,
        color: board.backgroundColor === '#101827' || board.backgroundColor === '#356348' ? '#FFFFFF' : '#111111',
        fontFamily: 'Arial',
        fontWeight: '700',
      } as TextElementProps);
      if (rng.chance(0.5)) {
        board.elements.push({
          id: `sub-${index}`,
          type: 'text',
          name: 'Subheadline',
          position: { x: 100, y: 620 },
          size: { width: 1000, height: 200 },
          rotation: 0,
          scale: 1,
          content: rng.pick(['Gentle reminders every morning', 'Everything in one place']),
          fontSize: 30,
          color: rng.pick(['#9CA3AF', '#FFFFFF', '#111111']),
          fontFamily: rng.pick(['Arial', 'Times New Roman']),
          ...(rng.chance(0.3) ? { fontStyle: 'italic' } : {}),
        } as TextElementProps);
      }
    }
    const phones = 1 + Math.floor(rng.next() * 2);
    for (let one = 0; one < phones; one++) {
      const deviceType = rng.chance(0.25) ? 'ipad-pro-13' : rng.pick(PHONES);
      const id = `phone-${index}-${at}-${one}`;
      const own = rng.next();
      const src = own < 0.8 ? `asset:en:${deviceType}:${++picture}` : own < 0.9 ? EXAMPLE_SCREENS.light : undefined;
      const threeD = rng.chance(0.15);
      // A 3D phone draws all of its picture, whatever this says, so it can be
      // moved out of the screen, or zoomed for a language that shows it flat.
      const zoomed = { left: -25, top: -25, width: 150, height: 150 };
      const phone: DeviceFrameElementProps = {
        id,
        type: 'device',
        name: 'Phone',
        deviceType,
        position: { x: 150 + one * 500, y: 800 },
        size: { width: 900, height: 1700 },
        rotation: 0,
        scale: 1,
        styleType: threeD ? '3d-left' : 'normal',
        ...(src ? { screenshotSrc: src } : {}),
        screenshotRect: threeD
          ? rng.pick([{ left: 100, top: 0, width: 100, height: 100 }, zoomed])
          : rng.chance(0.3)
            ? { left: -20, top: -10, width: 140, height: 130 }
            : { ...WHOLE },
        screenshotObjectFit: rng.pick(['cover', 'contain'] as const),
        ...(rng.chance(0.05) ? { hidden: true } : {}),
      };
      board.elements.push(phone);
      if (src) shownBy.set(src, { board, phone });
      for (const { code } of LANGUAGES) {
        const roll = rng.next();
        let ov: ElementLocaleOverride | null = null;
        if (roll < 0.15) ov = { hidden: true };
        else if (roll < 0.45) {
          ov = {
            screenshotSrc: `asset:${short(code)}:${deviceType}:${++picture}`,
            origin: 'manual',
          };
          if (rng.chance(0.3))
            Object.assign(ov, {
              detached: ['screenshotRect'],
              screenshotRect: { left: -30, top: 0, width: 160, height: 120 },
            });
        } else if (roll < 0.55) {
          const other = deviceType === 'ipad-pro-13' ? rng.pick(['iphone-16-pro', 'iphone-15'] as const) : 'ipad-pro-13';
          ov = {
            screenshotSrc: `asset:${short(code)}:${other}:${++picture}`,
            origin: 'manual',
            detached: ['deviceType'],
          };
          (ov as Record<string, unknown>).deviceType = other;
        } else if (roll < 0.62) {
          ov = {
            detached: ['styleType', 'screenshotRect'],
            screenshotRect: { left: 100, top: 0, width: 100, height: 100 },
          } as ElementLocaleOverride;
          (ov as Record<string, unknown>).styleType = '3d-left';
        } else if (roll < 0.68 && threeD && phone.screenshotRect!.width === 150) {
          // Flat in this language, where the zoom it has shows.
          ov = { detached: ['styleType'] } as ElementLocaleOverride;
          (ov as Record<string, unknown>).styleType = 'normal';
        } else if (roll < 0.72) {
          // See-through in this language.
          ov = { detached: ['opacity'], opacity: 0 } as ElementLocaleOverride;
        }
        if (!ov) continue;
        (board.localized![code] ??= {})[id] = ov;
        if (ov.screenshotSrc) shownBy.set(ov.screenshotSrc, { board, phone });
      }
    }
    return board;
  });
  return { project: boards, shownBy };
}

/** A layer as a language shows it, or null where the language switches it off or draws it see-through. */
function inLanguage<T extends ArtboardElement>(board: ArtboardState, el: T, code: string | null): T | null {
  const ov = code ? board.localized?.[code]?.[el.id] : undefined;
  if (ov?.hidden || el.hidden) return null;
  const shown = code ? (resolveElementForLocale(el, ov, { code }, { fit: false }) as T) : el;
  return (shown.opacity ?? 1) > 0 ? shown : null;
}

/** Every design of every kind, made from `project`. */
function designsOf(project: ArtboardState[], localization: ArtboardState['localization'] = LOCALIZATION): ArtboardState[] {
  const look = readProjectLook(project, 'Daily Notes');
  return KINDS.flatMap((kind) =>
    CREATIVE_LOOKS[kind].map((entry) => ({
      ...buildCreativeBoard(kind, entry.id, look, 'rules'),
      localization,
    })),
  );
}

/** `project` copied board by board into a project with German as its base. */
function copiedToGerman(project: ArtboardState[], index: number): ArtboardState[] {
  const start: ArtboardState = { ...project[0], id: `german-${index}`, elements: [], localization: GERMAN_BASE, localized: {} };
  let boards = [start];
  let id = 0;
  for (const board of project) {
    boards = placeArtboard(boards, board, { newSeed: () => `g${index}`, newId: () => `g_${index}_${++id}`, newBoardId: () => `g-${board.id}` }).boards;
  }
  return boards.filter((board) => board !== start);
}

const viewIn = (board: ArtboardState, code: string | null) => (code ? projectArtboards([board], code)[0] : board);
const devicesOf = (board: ArtboardState) => board.elements.filter((el): el is DeviceFrameElementProps => el.type === 'device' && !el.hidden);

test('each language shows in every screen of a design a picture made for that screen, placed the way its own phone shows it', () =>
  keep(() => {
    const rng = random(SEED);
    for (let index = 0; index < CASES; index++) {
      const { project, shownBy } = madeUpProject(rng, index);
      for (const design of designsOf(project)) {
        current = { index, project, design };
        const checks = checkCreativeBoard([design], design.id);
        for (const code of [null, ...LANGUAGES.map((entry) => entry.code)]) {
          const view = viewIn(design, code);
          const offscreen = checks.find((one) => one.locale === code)?.issues.some((issue) => issue.key === 'offscreen');
          assert.ok(!offscreen, `case ${index}, ${code ?? 'base'}: a phone shows none of its screenshot`);
          const where = `case ${index}, ${design.creativeAsset} ${design.elements.length} layers, ${code ?? 'base'}`;
          for (const device of devicesOf(view)) {
            const rect = device.screenshotRect ?? WHOLE;
            // A screen shows, or it is switched off: never there and see-through.
            assert.ok((device.opacity ?? 1) > 0, `${where}: a screen is see-through`);
            // One that shows the base language's picture, placed the way the
            // base language shows it, keeps the base language's placement, so
            // a picture moved or zoomed there moves in this language too.
            const ov = code ? design.localized?.[code]?.[device.id] : undefined;
            const base = design.elements.find((el) => el.id === device.id) as DeviceFrameElementProps;
            if (ov && ov.screenshotSrc === undefined && JSON.stringify(rect) === JSON.stringify(base.screenshotRect ?? WHOLE)) {
              assert.ok(!ov.detached?.includes('screenshotRect'), `${where}: the same placement as the base language is not linked to it`);
            }
            assert.ok(
              rect.left < 100 && rect.left + rect.width > 0 && rect.top < 100 && rect.top + rect.height > 0,
              `${where}: the picture is out of the screen`,
            );
            const made = madeFor(device.screenshotSrc);
            if (!made) continue;
            assert.ok(fitsShape(made.device, device.deviceType), `${where}: a ${made.device} picture in a ${device.deviceType}`);
            const from = shownBy.get(device.screenshotSrc!)!;
            const source = inLanguage(from.board, from.phone, code);
            assert.ok(source, `${where}: ${device.screenshotSrc} comes from a phone this language switches off`);
            const placed = isDevice3dStyle(source.styleType) ? WHOLE : (source.screenshotRect ?? WHOLE);
            assert.deepEqual(rect, placed, `${where}: ${device.screenshotSrc} is not placed as its phone shows it`);
            assert.equal(device.screenshotObjectFit ?? 'cover', source.screenshotObjectFit ?? 'cover', `${where}: fit`);
          }
        }
      }
    }
  }));

test("a design shows a language's own picture before one it shows from the base language, and the app's before stock", () =>
  keep(() => {
    const rng = random(SEED + 1);
    for (let index = 0; index < CASES; index++) {
      const madeUp = madeUpProject(rng, index);
      // As made, and copied into a project with German as its base, where a
      // phone a language keeps in a frame of its own keeps the old base's
      // picture, which is no picture of the language's own.
      const projects = [
        { project: madeUp.project, localization: LOCALIZATION, where: '' },
        { project: copiedToGerman(madeUp.project, index), localization: GERMAN_BASE, where: ', German base' },
      ];
      for (const { project, localization, where } of projects) {
        for (const design of designsOf(project, localization)) {
          current = { index, project, design };
          for (const code of [null, ...localization.locales.map((entry) => entry.code)]) {
            const view = viewIn(design, code);
            const devices = devicesOf(view);
            const shown = new Set(devices.map((device) => device.screenshotSrc));
            // What each phone of the project shows in this language.
            const offered = project.flatMap((board) =>
              board.elements.flatMap((el) => {
                if (el.type !== 'device') return [];
                const phone = inLanguage(board, el as DeviceFrameElementProps, code);
                return phone?.screenshotSrc ? [{ phone, src: phone.screenshotSrc }] : [];
              }),
            );
            const rankOf = (src: string | undefined) => {
              const made = madeFor(src);
              return !made ? 2 : made.language === short(code) && code ? 0 : 1;
            };
            for (const device of devices) {
              const rank = rankOf(device.screenshotSrc);
              const better = offered.find(({ phone, src }) => !shown.has(src) && rankOf(src) < rank && fitsShape(phone.deviceType, device.deviceType));
              assert.ok(!better, `case ${index}${where}, ${design.creativeAsset}, ${code ?? 'base'}: shows ${device.screenshotSrc} while ${better?.src} is not shown`);
            }
          }
        }
      }
    }
  }));

// --- layers of the user's, and Rebuild ----------------------------------------

/** Where a layer is drawn: for text only where its words are. */
function drawn(el: ArtboardElement) {
  return el.type === 'text' ? boundsOfPart(el, wordsArea(el)) : boundsOf(el);
}

/**
 * The colours a gradient paints the letters in, where they lie in the box the
 * gradient runs over (CSS: 0 degrees to the top): nine of them, evenly from
 * where the words start along it to where they end, and the stops between,
 * the colours the check tries. A line in a gradient reads where one of its
 * colours does, and how finely to look for that one is the check's to say:
 * tried at 21 colours, a band of them two hundredths wide that read where
 * the nine didn't made the two judge the same line two ways.
 * Each is a colour a page can show, its red, green and blue whole numbers
 * from 0 to 255, as the check reads them too (parseCssColor), so the two
 * judge the same colours: read in fractions, the end of a dark red line on
 * near black came out a hair under the gap the check asks for, and rounded a
 * hair over it.
 */
function gradientOnWords(text: TextElementProps): { r: number; g: number; b: number; a?: number }[] {
  const fill = text.fillGradient!;
  const stops = [fill.color1, ...(fill.via ?? []), fill.color2].map((color) => parseCssColor(color)!);
  const { width, height } = text.size;
  const area = wordsArea(text);
  const turn = (fill.angle * Math.PI) / 180;
  const run = Math.abs(width * Math.sin(turn)) + Math.abs(height * Math.cos(turn));
  const along = (x: number, y: number) => Math.max(0, Math.min(1, 0.5 + ((x - width / 2) * Math.sin(turn) - (y - height / 2) * Math.cos(turn)) / run));
  const corners = [area.x, area.x + area.width].flatMap((x) => [area.y, area.y + area.height].map((y) => along(x, y)));
  const [first, last] = [Math.min(...corners), Math.max(...corners)];
  const shares = [
    ...Array.from({ length: 9 }, (_, step) => first + ((last - first) * step) / 8),
    ...stops.map((_, at) => at / (stops.length - 1)).filter((share) => share > first && share < last),
  ];
  return shares.map((share) => {
    const place = share * (stops.length - 1);
    const from = Math.min(Math.floor(place), stops.length - 2);
    const [a, b] = [stops[from], stops[from + 1]];
    const part = place - from;
    // Weighed by how opaque each stop is, the way CSS mixes them.
    const [alphaA, alphaB] = [a.a ?? 1, b.a ?? 1];
    const alpha = alphaA + (alphaB - alphaA) * part;
    const mix = (one: number, other: number) => (alpha > 0 ? Math.round((one * alphaA * (1 - part) + other * alphaB * part) / alpha) : 0);
    return { r: mix(a.r, b.r), g: mix(a.g, b.g), b: mix(a.b, b.b), a: alpha };
  });
}

/**
 * The greys a layer whose colours only a page could tell is stood in for.
 * Whatever a picture, a screen or a video shows at a point lies between
 * black and white, so type that reads on all of these greys there reads
 * whatever it shows, and type lost on all of them is lost whatever it shows.
 */
const SHADES = [0, 64, 128, 192, 255];

/** True for a shape the check paints as it is drawn: a rectangle or a round one, in colours that can be read. */
function knownShape(el: ArtboardElement): boolean {
  if (el.type !== 'shape') return false;
  const box = boundsOf(el);
  if (onShape(el, box.x + box.width / 2, box.y + box.height / 2) === null) return false;
  const fill = el.fillGradient;
  return [el.fillColor, el.strokeColor, ...(fill ? [fill.color1, fill.color2] : [])].every((color) => !!parseCssColor(color));
}

/**
 * The board with every layer whose colours only a page could tell stood in
 * for by a card in the grey of `shade` over all of its box, as opaque as the
 * layer is.
 */
function standIn(board: ArtboardState, shade: number): ArtboardState {
  return {
    ...board,
    elements: board.elements.map((el) => {
      if (el.type === 'text' || el.type === 'audio' || knownShape(el)) return el;
      const box = boundsOf(el);
      return {
        id: el.id,
        type: 'shape',
        shapeType: 'rectangle',
        position: { x: box.x, y: box.y },
        size: { width: box.width, height: box.height },
        rotation: 0,
        scale: 1,
        fillColor: `rgb(${shade}, ${shade}, ${shade})`,
        strokeColor: 'transparent',
        strokeWidth: 0,
        opacity: el.opacity ?? 1,
        ...(el.hidden ? { hidden: true } : {}),
      } as ShapeElementProps;
    }),
  };
}

/**
 * Where each colour a line is painted in, or its outline, stands on the
 * points read under its words (colorsBehindWords), with every picture,
 * screen and video stood in for by each of SHADES: on how many it reads at
 * every grey and on how many it is lost at every grey. `points` counts them
 * all, and `wide` those under a layer that could show black or white there,
 * where no colour reads at every grey nor is lost at every one, as only a
 * page could judge.
 */
function oracleStandings(board: ArtboardState, text: TextElementProps): { points: number; wide: number; colors: { reads: number; lost: number }[] } {
  const letters = boundsOfPart(text, wordsArea(text));
  const unknown = board.elements.some(
    (el) => el.type !== 'text' && el.type !== 'audio' && !el.hidden && !knownShape(el) && sharedArea(boundsOf(el), letters) > 0,
  );
  const grounds = (unknown ? SHADES : [0]).map((shade) => colorsBehindWords(standIn(board, shade), text) ?? []);
  const points = grounds[0].length;
  assert.ok(
    grounds.every((one) => one.length === points),
    'the points read under the words are the same whatever grey stands in for a picture',
  );
  const lightness = (one: { r: number; g: number; b: number }) => perceivedLightness(one);
  const wide = Array.from({ length: points }, (_, at) => lightness(grounds[0][at]) < 25 && lightness(grounds[grounds.length - 1][at]) > 75);
  const opacity = text.opacity ?? 1;
  const inks = text.fillGradient
    ? gradientOnWords(text)
    : [text.color, ...(text.outlineColor && (text.outlineWidth ?? 0) > 0 ? [text.outlineColor] : [])].map((color) => parseCssColor(color));
  const colors = inks.map((ink) => {
    if (!ink) return { reads: points, lost: 0 };
    const alpha = (ink.a ?? 1) * opacity;
    let reads = 0;
    let lost = 0;
    for (let at = 0; at < points; at++) {
      if (wide[at]) continue;
      // How much lighter the type is than the ground at each grey.
      const gaps = grounds.map((one) => {
        const ground = one[at];
        const mixed = {
          r: ink.r * alpha + ground.r * (1 - alpha),
          g: ink.g * alpha + ground.g * (1 - alpha),
          b: ink.b * alpha + ground.b * (1 - alpha),
        };
        return perceivedLightness(mixed) - perceivedLightness(ground);
      });
      if (gaps.every((gap) => Math.abs(gap) >= 25) && new Set(gaps.map(Math.sign)).size === 1) reads++;
      else if (gaps.every((gap) => Math.abs(gap) < 25)) lost++;
    }
    return { reads, lost };
  });
  return { points, wide: wide.filter(Boolean).length, colors };
}

/**
 * How much of what a line's words lie on, the ground, a card or a picture
 * (oracleStandings), the line surely reads on: the most of it one colour it
 * is painted in where the words are, or its outline, reads on whatever a
 * picture there shows. One where nothing could be read.
 */
function readsOn(board: ArtboardState, text: TextElementProps): number {
  const { points, colors } = oracleStandings(board, text);
  return points > 0 ? Math.max(...colors.map(({ reads }) => reads)) / points : 1;
}

/**
 * Readable the way the check reads it: unless, in every colour it is
 * painted in and in its outline, the line is surely lost on more of its
 * words than could go either way, which is where a picture could show
 * anything and where the line reads on some of what a picture could show
 * and not on the rest.
 */
function reads(board: ArtboardState, text: TextElementProps): boolean {
  const { points, colors } = oracleStandings(board, text);
  return !colors.every(({ reads: sure, lost }) => lost > points - sure - lost);
}

/**
 * True where `after` surely reads on more of a line than `before` could,
 * whatever a picture or a screen under its words shows: `after` reads on
 * more of them for sure than `before` isn't surely lost on. The two differ
 * only in how they are painted, so their letters lie on the same things.
 */
function surelyMore(board: ArtboardState, after: TextElementProps, before: TextElementProps): boolean {
  const surely = oracleStandings(board, after);
  const could = oracleStandings(board, before);
  return Math.max(...surely.colors.map(({ reads: sure }) => sure)) > Math.max(...could.colors.map(({ lost }) => could.points - lost));
}

/** True where `after` surely reads on as much of a line as `before` could, the same way as surelyMore. */
function surelyAsMuch(board: ArtboardState, after: TextElementProps, before: TextElementProps): boolean {
  const surely = oracleStandings(board, after);
  const could = oracleStandings(board, before);
  return Math.max(...surely.colors.map(({ reads: sure }) => sure)) >= Math.max(...could.colors.map(({ lost }) => could.points - lost));
}

const designPart = /^cr-[a-z0-9]+-(header|search|universal)-(name|tagline|headline|subhead|phone)(?:-\d+)?$/;
const LINES = ['App name', 'Headline', 'Subheadline'];

/** A design edited the ways people edit one. */
function edited(rng: Random, design: ArtboardState, index: number): ArtboardState {
  // Edits added later come from a sequence of their own, so every case is
  // still the one its seed made before them, and the ones added after those
  // from another.
  const more = random(SEED * 7919 + index);
  const newer = random(SEED * 15485863 + index);
  const board: ArtboardState = structuredClone(design);
  board.localized ??= {};
  // A screen taken out of a row of them.
  if (devicesOf(board).length > 1 && rng.chance(0.2)) {
    const gone = rng.pick(devicesOf(board));
    board.elements = board.elements.filter((el) => el !== gone);
  }
  const phones = devicesOf(board);
  const texts = board.elements.filter((el): el is TextElementProps => el.type === 'text');
  // A screen in another frame in a language, with a picture made for that
  // frame, the way switching the device there leaves it; or in 3D there, its
  // picture moved out of the screen, which 3D shows all of; or in 3D in all.
  for (const phone of phones) {
    if (rng.chance(0.1)) phone.styleType = '3d-left';
    for (const { code } of LANGUAGES) {
      const roll = rng.next();
      const had = board.localized[code]?.[phone.id] ?? {};
      if (roll < 0.12) {
        const other: DeviceType = phone.deviceType === 'ipad-pro-13' ? 'iphone-16-pro' : 'ipad-pro-13';
        const own = {
          ...had,
          screenshotSrc: `asset:${short(code)}:${other}:header-${index}`,
          origin: 'manual',
          deviceType: other,
          size: { width: phone.size.height * getDeviceDescriptor(other).nativeAspect, height: phone.size.height },
          position: { x: phone.position.x - 100, y: phone.position.y },
          detached: [...(had.detached ?? []), 'deviceType', 'size', 'position'],
        };
        (board.localized[code] ??= {})[phone.id] = own as ElementLocaleOverride;
      } else if (roll < 0.2) {
        const own = {
          ...had,
          styleType: '3d-left',
          screenshotRect: { left: 100, top: 0, width: 100, height: 100 },
          detached: [...(had.detached ?? []), 'styleType', 'screenshotRect'],
        };
        (board.localized[code] ??= {})[phone.id] = own as ElementLocaleOverride;
      }
    }
  }
  // Badges: a white pill with a number on it, grouped or not, lying on a
  // screen, and one group for the numbers on two screens. Some pills let what
  // is under them show: a faint tint with a white edge, or only the edge.
  for (let badge = 0; badge < Math.floor(rng.next() * 3); badge++) {
    const look = (['solid', 'tint', 'solid', 'outline'] as const)[(index + badge) % 4];
    const on = phones.length > 0 ? rng.pick(phones) : null;
    const x = on ? on.position.x + rng.between(-100, on.size.width - 100) : rng.between(0, board.size.width - 300);
    const y = on ? on.position.y + rng.between(0, on.size.height / 2) : rng.between(0, board.size.height - 200);
    const groupId = rng.chance(0.6) ? `group-${index}-${badge > 0 && rng.chance(0.4) ? 0 : badge}` : undefined;
    const pill: ShapeElementProps = {
      id: `pill-${index}-${badge}`,
      type: 'shape',
      shapeType: 'rectangle',
      position: { x, y },
      size: { width: 240, height: 140 },
      rotation: 0,
      scale: 1,
      fillColor: look === 'outline' ? 'transparent' : '#FFFFFF',
      ...(look === 'tint' ? { fillOpacity: 0.1 } : {}),
      strokeColor: look === 'solid' ? 'transparent' : '#FFFFFF',
      strokeWidth: look === 'solid' ? 0 : 6,
      ...(groupId ? { groupId } : {}),
    } as ShapeElementProps;
    const number: TextElementProps = {
      id: `number-${index}-${badge}`,
      type: 'text',
      position: { x: x + 20, y: y + 10 },
      size: { width: 200, height: 120 },
      rotation: 0,
      scale: 1,
      content: '24',
      fontSize: 24,
      color: '#000000',
      fontFamily: 'Arial',
      textAlign: 'center',
      ...(groupId ? { groupId } : {}),
    };
    const at = () => Math.floor(rng.next() * (board.elements.length + 1));
    board.elements.splice(at(), 0, pill);
    board.elements.splice(Math.max(at(), board.elements.indexOf(pill) + 1), 0, number);
  }
  const name = texts.find((text) => text.name === 'App name');
  // The name translated in German, from the name as it is, and then renamed.
  if (name && rng.chance(0.3)) {
    (board.localized['de-DE'] ??= {})[name.id] = {
      content: 'Notizen',
      origin: rng.pick(['auto', 'manual'] as const),
      sourceHash: hash32(name.content),
    };
  }
  if (name && rng.chance(0.3)) name.content = 'Memo Pad';
  // A copy of the name pasted with words of its own, the way paste makes it
  // (copyOfName), maybe called something else in Layers and moved off where
  // the name was, and the name maybe taken away.
  if (name && rng.chance(0.3)) {
    const label = rng.pick(['App name', 'Custom title', undefined]);
    const away = more.chance(0.5) ? -Math.max(200, name.size.height * name.scale + 40) : 20;
    board.elements.push({
      ...structuredClone(name),
      id: `pasted-${index}`,
      copyOfName: true,
      content: 'My Notes',
      position: { x: name.position.x + 20, y: name.position.y + away },
      ...(label ? { name: label } : { name: undefined }),
    });
    if (rng.chance(0.6)) board.elements = board.elements.filter((el) => el.id !== name.id);
  }
  // A short German name set from the left of its wide box, in a gradient
  // from the ground's colour that only reaches a dark one far past the words.
  if (name && board.elements.includes(name) && rng.chance(0.1)) {
    const had = board.localized['de-DE']?.[name.id] ?? {};
    (board.localized['de-DE'] ??= {})[name.id] = {
      ...had,
      content: 'Go',
      origin: 'manual',
      textAlign: 'left',
      fillGradient: { color1: board.backgroundColor ?? '#FFFFFF', color2: '#525252', angle: 90 },
      detached: [...(had.detached ?? []), 'textAlign', 'fillGradient'],
    } as ElementLocaleOverride;
  }
  // The lines grouped, and in faces of their own.
  const lines = texts.filter((text) => LINES.includes(text.name ?? '') && board.elements.includes(text));
  if (lines.length > 1 && rng.chance(0.3)) for (const line of lines) line.groupId = `lines-${index}`;
  for (const line of lines) {
    if (rng.chance(0.3))
      Object.assign(line, {
        fontFamily: rng.pick(['Arial', 'Times New Roman']),
        fontStyle: 'italic',
        fontWeight: '500',
      });
    // A style for German alone, or a gradient on the line itself.
    const roll = rng.next();
    if (roll < 0.15) {
      const own = rng.chance(0.7)
        ? { color1: '#550011', color2: '#990033', angle: 90 }
        : {
            color1: board.backgroundColor ?? '#FFFFFF',
            color2: board.backgroundColor ?? '#FFFFFF',
            angle: 90,
          };
      (board.localized['de-DE'] ??= {})[line.id] = {
        ...board.localized['de-DE']?.[line.id],
        detached: [...(board.localized['de-DE']?.[line.id]?.detached ?? []), 'fillGradient', ...(rng.chance(0.5) ? ['opacity'] : [])],
        fillGradient: own,
        opacity: 0.9,
      } as ElementLocaleOverride;
    } else if (roll < 0.25) {
      line.fillGradient = {
        color1: board.backgroundColor ?? '#FFFFFF',
        color2: board.backgroundColor ?? '#FFFFFF',
        angle: 90,
      };
    } else if (roll < 0.32) {
      line.outlineColor = '#111111';
      line.outlineWidth = 2;
    }
  }
  // The layers in another order.
  if (rng.chance(0.25)) {
    for (let at = board.elements.length - 1; at > 0; at--) {
      const other = Math.floor(rng.next() * (at + 1));
      [board.elements[at], board.elements[other]] = [board.elements[other], board.elements[at]];
    }
  }
  // A ground that runs from white to black across the board, with a short
  // German name set from the left of its box in a dark gradient that reads
  // where its words are; or a German line in a gradient from a clear white to
  // the colour of a solid ground, which shows nothing.
  if (!board.backgroundImage?.trim() && more.chance(0.15)) {
    board.backgroundType = 'gradient';
    board.backgroundGradient = { color1: '#FFFFFF', color2: '#000000', angle: 90 };
    if (name && board.elements.includes(name) && more.chance(0.7)) {
      const had = board.localized['de-DE']?.[name.id] ?? {};
      (board.localized['de-DE'] ??= {})[name.id] = {
        ...had,
        content: 'Go',
        origin: 'manual',
        textAlign: 'left',
        fillGradient: { color1: '#222222', color2: '#FFFFFF', angle: 90 },
        detached: [...(had.detached ?? []), 'textAlign', 'fillGradient'],
      } as ElementLocaleOverride;
    }
  } else if (!board.backgroundImage?.trim() && board.backgroundType !== 'gradient' && lines.length > 0 && more.chance(0.15)) {
    const line = more.pick(lines);
    const had = board.localized['de-DE']?.[line.id] ?? {};
    (board.localized['de-DE'] ??= {})[line.id] = {
      ...had,
      fillGradient: { color1: '#FFFFFF00', color2: board.backgroundColor ?? '#FFFFFF', angle: more.pick([90, 270]) },
      detached: [...(had.detached ?? []), 'fillGradient'],
    } as ElementLocaleOverride;
  }
  // A picture of the user's under part of a line of the design, from the
  // line's left end or its right one, with the line maybe in the colour of
  // the ground, so the part of it off the picture can't be read; or a black
  // card at 85% under a line, written in the short ways CSS has, which the
  // editor paints and the check reads alike (shapeFillColor), or at 0%, which
  // paints nothing. The picture can be faded, down to nothing, or behind a
  // veil of white or black that lets a little of it through, with the line
  // maybe in the veil's colour.
  const shown = lines.filter((line) => board.elements.includes(line));
  if (!board.backgroundImage?.trim() && shown.length > 0 && more.chance(0.15)) {
    const line = more.pick(shown);
    const ink = boundsOfPart(line, wordsArea(line));
    const width = ink.width * (0.3 + more.next() * 0.7) + 60;
    const fade = newer.pick([1, 1, 1, 0, 0.05, 0.12, 0.5, 0.9]);
    const picture = {
      id: `picture-${index}`,
      type: 'image',
      name: 'Picture',
      imageSrc: 'asset:charcoal',
      objectFit: 'cover',
      position: { x: more.chance(0.5) ? ink.x - 60 : ink.x + ink.width + 60 - width, y: ink.y - 60 },
      size: { width, height: ink.height + 120 },
      rotation: 0,
      scale: 1,
      ...(fade < 1 ? { opacity: fade } : {}),
    } as ArtboardElement;
    board.elements.splice(board.elements.indexOf(line), 0, picture);
    if (board.backgroundType !== 'gradient' && more.chance(0.5)) {
      line.color = board.backgroundColor ?? '#FFFFFF';
      delete line.fillGradient;
    }
    if (newer.chance(0.25)) {
      const tone = newer.pick(['#FFFFFF', '#000000']);
      const through = Math.round(newer.between(0.9, 0.99) * 100) / 100;
      const veil: ShapeElementProps = {
        id: `veil-${index}`,
        type: 'shape',
        shapeType: 'rectangle',
        name: 'Veil',
        fillColor: tone,
        strokeColor: tone,
        strokeWidth: 0,
        position: { ...picture.position },
        size: { ...picture.size },
        rotation: 0,
        scale: 1,
        ...(newer.chance(0.5) ? { fillOpacity: through } : { opacity: through }),
      };
      board.elements.splice(board.elements.indexOf(line), 0, veil);
      if (newer.chance(0.5)) {
        line.color = tone;
        delete line.fillGradient;
      }
    }
  } else if (!board.backgroundImage?.trim() && shown.length > 0 && more.chance(0.1)) {
    const line = more.pick(shown);
    const ink = boundsOfPart(line, wordsArea(line));
    const fillColor = more.pick(['#000', 'rgb(0 0 0)', '#000000']);
    const card: ShapeElementProps = {
      id: `card-${index}`,
      type: 'shape',
      shapeType: 'rectangle',
      name: 'Card',
      fillColor,
      fillOpacity: newer.chance(0.3) ? 0 : 0.85,
      strokeColor: fillColor,
      strokeWidth: 0,
      position: { x: ink.x - 40, y: ink.y - 40 },
      size: { width: ink.width + 80, height: ink.height + 80 },
      rotation: 0,
      scale: 1,
    };
    board.elements.splice(board.elements.indexOf(line), 0, card);
    if (more.chance(0.5)) {
      line.color = '#000000';
      delete line.fillGradient;
    }
  }
  // Search art's headline, the line under it or both, pasted onto a header
  // with German words of their own, the name maybe taken away first.
  if (board.creativeAsset === 'header' && more.chance(0.12)) {
    if (name && board.elements.includes(name) && more.chance(0.5)) board.elements = board.elements.filter((el) => el !== name);
    const which = more.pick([['Headline'], ['Subheadline'], ['Headline', 'Subheadline']]);
    which.forEach((label, at) => {
      const id = `pasted-line-${index}-${at}`;
      const headline = label === 'Headline';
      board.elements.push({
        id,
        type: 'text',
        name: label,
        content: headline ? PASTED_WORDS[0] : PASTED_WORDS[1],
        position: { x: 400 + 200 * at, y: 300 + 300 * at },
        size: { width: 1600, height: 260 },
        rotation: 0,
        scale: 1,
        fontFamily: 'Arial',
        fontSize: headline ? 60 : 30,
        fontWeight: '700',
        textAlign: 'center',
        color: '#FFFFFF',
      } as TextElementProps);
      // `localized` is set at the top of edited().
      (board.localized!['de-DE'] ??= {})[id] = { content: headline ? PASTED_WORDS[2] : PASTED_WORDS[3], origin: 'manual' };
    });
  }
  // A short German name set from the left of its box, all on a dark picture
  // of the user's, with its paint taken from the base, where the base's
  // longer name runs past the picture onto a ground of its own colour.
  if (name && board.elements.includes(name) && !board.backgroundImage?.trim() && board.backgroundType !== 'gradient' && newer.chance(0.1)) {
    const had: Record<string, unknown> = { ...board.localized['de-DE']?.[name.id] };
    delete had.color;
    delete had.fillGradient;
    const kept = ((had.detached as string[] | undefined) ?? []).filter((key) => key !== 'color' && key !== 'fillGradient' && key !== 'textAlign');
    const german = { ...had, content: 'Go', origin: 'manual', textAlign: 'left', detached: [...kept, 'textAlign'] } as ElementLocaleOverride;
    (board.localized['de-DE'] ??= {})[name.id] = german;
    const shownIn = resolveElementForLocale(name, german, LANGUAGES[0], { fit: false }) as TextElementProps;
    const ink = boundsOfPart(shownIn, wordsArea(shownIn));
    const picture = {
      id: `dark-${index}`,
      type: 'image',
      name: 'Picture',
      imageSrc: 'asset:charcoal',
      objectFit: 'cover',
      position: { x: ink.x - 60, y: ink.y - 60 },
      size: { width: ink.width + 120, height: ink.height + 120 },
      rotation: 0,
      scale: 1,
    } as ArtboardElement;
    board.elements.splice(board.elements.indexOf(name), 0, picture);
    name.color = board.backgroundColor ?? '#FFFFFF';
    delete name.fillGradient;
  }
  return board;
}

/** The words of the lines pasted onto headers (edited), English and German. */
const PASTED_WORDS = ['Write it down', 'Keep all your thoughts in one place', 'Schreib es auf', 'Alles an einem Ort'];

const named = (board: ArtboardState, name: string) => board.elements.filter((el): el is TextElementProps => el.type === 'text' && el.name === name);

test('Rebuild keeps what the user made: one name, groups, faces, the order of layers that touch, and badges in front of screens', () =>
  keep(() => {
    const rng = random(SEED + 2);
    for (let index = 0; index < CASES; index++) {
      const { project } = madeUpProject(rng, index);
      for (const design of designsOf(project)) {
        let board: ArtboardState = edited(rng, design, index);
        let all: ArtboardState[] = [board, ...project];
        // Copied, in this project or into one whose base language is German.
        const roll = rng.next();
        const crossBase = roll < 0.2;
        if (roll < 0.6) {
          let id = 0;
          const target = crossBase ? project.map((one) => ({ ...one, localization: GERMAN_BASE, localized: {} })) : all;
          const placed = placeArtboard(target, board, {
            newSeed: () => `copy${index}`,
            newId: () => `el_${index}_${++id}`,
            newBoardId: () => `copy-${index}`,
          });
          all = placed.boards;
          board = all.find((one) => one.id === placed.boardId)!;
        }
        const again: ArtboardState | null = rebuildCreativeBoard(board, all, {
          seed: `again${index}`,
          appName: 'Daily Notes',
        });
        if (!again) continue;
        current = { index, project, design, board, again };
        const where = `case ${index}, ${design.creativeAsset}${crossBase ? ', German base' : ''}`;
        const mine = (el: ArtboardElement) => !designPart.test(el.id) && !(el.type === 'device' && el.name === 'Phone');
        const ids = new Set(again.elements.map((el) => el.id));
        const codes = [null, ...(crossBase ? GERMAN_BASE : LOCALIZATION).locales.map((entry) => entry.code)];
        const issuesIn = (one: ArtboardState, code: string | null) =>
          new Set(
            checkCreativeBoard([one], one.id)
              .find((check) => check.locale === code)
              ?.issues.map((issue) => issue.key),
          );
        const designName = (one: ArtboardState) =>
          one.elements.find((el): el is TextElementProps => el.type === 'text' && /-name$/.test(el.id) && designPart.test(el.id));

        for (const code of codes) {
          const before = viewIn(board, code);
          const after = viewIn(again, code);
          // Each screen keeps the frame it is in in each language, and its
          // picture, which is made for that frame. One in another frame than
          // the base language's stays in the place the design gives the screen.
          for (const was of devicesOf(before)) {
            const now = devicesOf(after).find((el) => el.id === was.id);
            if (mine(was) || !now) continue;
            const label = `${where}, ${code ?? 'base'}: ${was.id}`;
            assert.equal(now.deviceType, was.deviceType, `${label} changed device`);
            assert.equal(now.styleType ?? 'normal', was.styleType ?? 'normal', `${label} changed style`);
            assert.equal(now.screenshotSrc, was.screenshotSrc, `${label} changed picture`);
            const made = madeFor(now.screenshotSrc);
            if (made) assert.ok(fitsShape(made.device, now.deviceType), `${label}: a ${made.device} picture in a ${now.deviceType}`);
            const base = again.elements.find((el) => el.id === was.id) as DeviceFrameElementProps;
            if (code && !fitsShape(now.deviceType, base.deviceType)) {
              const a = boundsOf(now);
              const b = boundsOf(base);
              const inside = a.x >= b.x - 1 && a.y >= b.y - 1 && a.x + a.width <= b.x + b.width + 1 && a.y + a.height <= b.y + b.height + 1;
              assert.ok(inside, `${label}: its own frame is out of the place the design gives the screen`);
            }
          }
          // Rebuild makes no phone black.
          if (issuesIn(again, code).has('offscreen')) assert.ok(issuesIn(board, code).has('offscreen'), `${where}, ${code ?? 'base'}: a phone shows none of its screenshot`);
          // A name the design adds back sets no words over the user's own. One
          // called the name in Layers, on art with no layer of the design's
          // left, is laid out as the name, the way an older build's copy is.
          // A pasted copy of the name stands in for it wherever it was moved:
          // Rebuild adds no text, though one called the name may be laid out
          // as the name itself.
          if (!designName(board) && board.elements.some((el) => el.type === 'text' && el.copyOfName)) {
            const texts = (one: ArtboardState) => one.elements.filter((el) => el.type === 'text').length;
            assert.ok(texts(again) <= texts(board), `${where}: a name was added beside the user's copy of it`);
          }
          const added: TextElementProps | false | undefined = !designName(board) && named(board, 'App name').length === 0 && designName(again);
          if (added) {
            const name: ArtboardElement | undefined = after.elements.find((el) => el.id === added.id);
            for (const text of after.elements) {
              if (!name || text.type !== 'text' || !mine(text)) continue;
              assert.equal(sharedArea(drawn(text), drawn(name)), 0, `${where}, ${code ?? 'base'}: a name was added over ${text.id}`);
            }
          }
          // A language's own words for the name stay as they are, and stay up
          // to date or behind. Those that were the name itself, the app's name
          // shown untranslated, follow the name, but only in the project they
          // were made in: in one with another base language they are words
          // of their own.
          const nameWas = designName(board);
          const nameNow = designName(again);
          if (code && nameWas && nameNow) {
            const shownWas = before.elements.find((el) => el.id === nameWas.id) as TextElementProps | undefined;
            const shownNow = after.elements.find((el) => el.id === nameNow.id) as TextElementProps | undefined;
            if (shownWas && shownNow) {
              const followed = !crossBase && oneLine(shownWas.content) === 'Daily Notes';
              const wanted = followed ? oneLine(nameNow.content) : oneLine(shownWas.content);
              assert.equal(oneLine(shownNow.content), wanted, `${where}, ${code}: the name's words`);
              const ovWas = board.localized?.[code]?.[nameWas.id];
              const ovNow: ElementLocaleOverride | undefined = again.localized?.[code]?.[nameNow.id];
              if (!followed && ovWas?.content !== undefined && ovNow) {
                assert.equal(isStaleOverride(nameNow, ovNow), isStaleOverride(nameWas, ovWas), `${where}, ${code}: the name's mark`);
              }
            }
          }
        }

        // No second name over one the user put in its place.
        assert.ok(named(again, 'App name').length <= Math.max(1, named(board, 'App name').length), `${where}: a name was added`);
        // Lines pasted onto a header keep their words in every language.
        for (const code of codes) {
          const pasted = (one: ArtboardState) =>
            viewIn(one, code)
              .elements.filter((el): el is TextElementProps => el.type === 'text' && PASTED_WORDS.includes(oneLine(el.content)))
              .map((el) => `${el.id} ${oneLine(el.content)}`)
              .sort();
          assert.deepEqual(pasted(again), pasted(board), `${where}, ${code ?? 'base'}: words pasted onto the art`);
        }

        // Every layer stays in its group.
        for (const el of board.elements) {
          const now: ArtboardElement | undefined = again.elements.find((one) => one.id === el.id);
          if (now) assert.equal(now.groupId, el.groupId, `${where}: ${el.id} left its group`);
        }
        // The lines keep their faces.
        for (const name of LINES) {
          const [was] = named(board, name).filter((el) => !mine(el));
          const [now]: (TextElementProps | undefined)[] = named(again, name).filter((el) => !mine(el));
          if (!was || !now) continue;
          for (const code of codes) {
            const a = inLanguage(board, was, code);
            const b: TextElementProps | null = inLanguage(again, now, code);
            if (!a || !b) continue;
            assert.deepEqual(
              [b.fontStyle ?? 'normal', b.fontWeight],
              [a.fontStyle ?? 'normal', a.fontWeight],
              `${where}: ${name} in ${code ?? 'base'} changed its face`,
            );
            if (!code) assert.equal(b.fontFamily, a.fontFamily, `${where}: ${name} changed its face`);
            // How it is drawn stays too, where it could be read and still
            // could be where the line is now. Laid out again, a line can move
            // to where the ground is another colour. A language that takes
            // the line's paint from the base takes the colour Rebuild gives a
            // line the base can't read, where it was or where it is now, too.
            const viewA = viewIn(board, code);
            const viewB = viewIn(again, code);
            const shownA = viewA.elements.find((el) => el.id === was.id) as TextElementProps | undefined;
            const shownB = viewB.elements.find((el) => el.id === now.id) as TextElementProps | undefined;
            const paint = (text: TextElementProps) => ({
              color: text.color,
              fillGradient: text.fillGradient,
              outlineColor: text.outlineColor,
              outlineWidth: text.outlineWidth,
              opacity: text.opacity,
            });
            const base = viewIn(board, null);
            const inBase = base.elements.find((el) => el.id === was.id) as TextElementProps | undefined;
            const nowInBase = viewIn(again, null).elements.find((el) => el.id === now.id) as TextElementProps | undefined;
            const itsOwn = (board.localized?.[code ?? '']?.[was.id]?.detached ?? []).some((key) => Object.keys(paint(was)).includes(key));
            const followsBase =
              !!code &&
              !itsOwn &&
              !!inBase &&
              !!nowInBase &&
              !!colorsBehindWords(base, inBase) &&
              (!reads(base, inBase) || !reads(viewIn(again, null), { ...nowInBase, ...paint(inBase) }));
            if (shownA && shownB && !followsBase && !!colorsBehindWords(viewA, shownA) && reads(viewA, shownA) && reads(viewB, { ...shownB, ...paint(shownA) })) {
              const style = (text: TextElementProps) =>
                JSON.stringify([text.fillGradient, text.outlineColor, text.outlineWidth, text.opacity, text.shadow, text.blur]);
              assert.equal(style(shownB), style(shownA), `${where}: ${name} in ${code ?? 'base'} is drawn another way`);
            }
          }
        }

        for (const code of codes) {
          const before = viewIn(board, code);
          const after = viewIn(again, code);
          const user = before.elements.filter((el) => mine(el) && ids.has(el.id));
          // Under a screen of the design in every language, as a glow tucked
          // behind one is.
          const tucked = (el: ArtboardElement) =>
            codes.every((one) => {
              const view = viewIn(board, one);
              const at = view.elements.findIndex((layer) => layer.id === el.id);
              const box = at >= 0 ? drawn(view.elements[at]) : null;
              return !!box && view.elements.slice(at + 1).some((layer) => layer.type === 'device' && !mine(layer) && sharedArea(drawn(layer), box) > 0);
            });
          // Layers of the user's that touch, or share a group, keep their
          // order. One that a screen was over in every language keeps its
          // place, and one under it that was in view can go up past it.
          for (const one of user) {
            for (const other of user) {
              if (one === other) continue;
              const together = (!!one.groupId && one.groupId === other.groupId) || sharedArea(drawn(one), drawn(other)) > 0;
              if (!together) continue;
              const was = before.elements.indexOf(one) < before.elements.indexOf(other);
              const now = after.elements.findIndex((el) => el.id === one.id) < after.elements.findIndex((el) => el.id === other.id);
              const [lower, upper] = was ? [one, other] : [other, one];
              if (now !== was && !(!!one.groupId && one.groupId === other.groupId) && tucked(upper) && !tucked(lower)) continue;
              assert.equal(now, was, `${where}, ${code ?? 'base'}: ${one.id} and ${other.id} swapped`);
            }
          }
          // A layer no screen was over is under none now, but for one under
          // the whole design, a backdrop the screens stay in front of, and one
          // that did not show, hidden whole under a solid shape of the user's,
          // such as a number under its pill. A tinted or hollow pill hides
          // nothing.
          const covered = (view: ArtboardState, el: ArtboardElement) => {
            const at = view.elements.findIndex((one) => one.id === el.id);
            return view.elements.slice(at + 1).some((one) => one.type === 'device' && !mine(one) && sharedArea(drawn(one), drawn(el)) > 0);
          };
          const solid = (el: ArtboardElement) =>
            el.type === 'shape' && (el.opacity ?? 1) >= 1 && (el.fillOpacity ?? 1) >= 1 && (parseCssColor(el.fillColor)?.a ?? 0) >= 1;
          const held = (el: ArtboardElement) => {
            const box = drawn(el);
            return user.some((other) => {
              if (!solid(other) || before.elements.indexOf(other) < before.elements.indexOf(el)) return false;
              const cover = drawn(other);
              return cover.x <= box.x && cover.y <= box.y && cover.x + cover.width >= box.x + box.width && cover.y + cover.height >= box.y + box.height;
            });
          };
          const firstOfDesign = board.elements.findIndex((el) => !mine(el));
          for (const el of user) {
            const now = after.elements.find((one) => one.id === el.id);
            if (board.elements.findIndex((one) => one.id === el.id) < firstOfDesign) continue;
            if (now && !covered(before, el) && !held(el)) assert.ok(!covered(after, now), `${where}, ${code ?? 'base'}: ${el.id} went under a screen`);
          }
          // Before Rebuild the check names every line of the design that can't
          // be read, and after it every one reads, but for one whose letters
          // lie on colours neither black nor white reads on all of, such as
          // partly on a white card of the user's and partly on a dark ground,
          // and one partly on a picture that no colour surely reads on more
          // of. That one reads on as much of them as it did, black and white
          // don't surely read on more of it, and the check goes on naming it.
          const issues = new Set(
            checkCreativeBoard([board], board.id)
              .find((one) => one.locale === code)
              ?.issues.map((issue) => issue.key),
          );
          for (const line of before.elements) {
            if (line.type !== 'text' || mine(line) || reads(before, line)) continue;
            assert.ok(issues.has(`faint:${line.id}`), `${where}, ${code ?? 'base'}: ${line.name} can't be read and the check is quiet`);
          }
          for (const line of after.elements) {
            if (line.type !== 'text' || mine(line) || reads(after, line)) continue;
            for (const color of ['#000000', '#FFFFFF']) {
              assert.ok(!surelyMore(after, { ...line, color, fillGradient: undefined }, line), `${where}, ${code ?? 'base'}: ${line.name} can't be read after Rebuild, and ${color} surely reads on more of it`);
            }
            assert.ok(issuesIn(again, code).has(`faint:${line.id}`), `${where}, ${code ?? 'base'}: ${line.name} can't be read after Rebuild and the check is quiet`);
            const was = before.elements.find((el): el is TextElementProps => el.id === line.id && el.type === 'text');
            // Laid out again, the letters may lie on other colours: what it
            // did read on is judged where they lie now.
            if (was) assert.ok(readsOn(after, line) >= readsOn(after, { ...line, color: was.color, fillGradient: was.fillGradient }) - 1e-9, `${where}, ${code ?? 'base'}: ${line.name} reads on less than it did`);
          }
          // A line Rebuild painted another way surely reads on more of what
          // its letters lie on now than its paint did, whatever the part of
          // them on a picture or a screen shows. In a language, that is a
          // paint of the language's own Rebuild changed.
          for (const line of after.elements) {
            if (line.type !== 'text' || mine(line)) continue;
            const was = before.elements.find((el): el is TextElementProps => el.id === line.id && el.type === 'text');
            if (!was || (was.color === line.color && JSON.stringify(was.fillGradient) === JSON.stringify(line.fillGradient))) continue;
            const ownWas = board.localized?.[code ?? '']?.[line.id] as Record<string, unknown> | undefined;
            const ownNow = again.localized?.[code ?? '']?.[line.id] as Record<string, unknown> | undefined;
            if (code && JSON.stringify([ownWas?.color, ownWas?.fillGradient]) === JSON.stringify([ownNow?.color, ownNow?.fillGradient])) {
              // A language that takes the line's paint from the base takes the
              // new one only where it surely reads on as much of its words as
              // the old one could, whatever a picture under them shows: the base
              // was painted for where its own words lie.
              assert.ok(
                surelyAsMuch(after, line, { ...line, color: was.color, fillGradient: was.fillGradient }),
                `${where}, ${code}: ${line.name} took ${line.color} from the base over ${was.color}, which may read on less of its words`,
              );
              continue;
            }
            assert.ok(
              surelyMore(after, line, { ...line, color: was.color, fillGradient: was.fillGradient }),
              `${where}, ${code ?? 'base'}: ${line.name} was painted ${line.color} over ${was.color}, which doesn't surely read on more of it`,
            );
          }
        }
      }
    }
  }));

// --- words that are up to date, behind, or of unknown origin -----------------

test('copied to a project with another base language, words that were behind stay behind, and no mark is made up', () => {
  const rng = random(SEED + 3);
  const codes = ['en-US', 'de-DE', 'fr-FR', 'ja'];
  for (let index = 0; index < CASES * 10; index++) {
    const english = rng.pick(['Save 30%', 'Save 20%', 'Go']);
    const element = {
      id: 't',
      type: 'text',
      position: { x: 0, y: 0 },
      size: { width: 400, height: 100 },
      rotation: 0,
      scale: 1,
      content: english,
      fontSize: 30,
      color: '#000',
      fontFamily: 'Arial',
    } as TextElementProps;
    const kinds = new Map<string, string>();
    const localized: Record<string, Record<string, ElementLocaleOverride>> = {};
    for (const code of codes.slice(1)) {
      const kind = rng.pick(['none', 'current', 'behind', 'unmarked', 'face']);
      kinds.set(code, kind);
      const words = `${code} ${rng.pick(['30', '20'])}`;
      if (kind === 'current')
        localized[code] = {
          t: { content: words, sourceHash: hash32(english) },
        };
      else if (kind === 'behind')
        localized[code] = {
          t: { content: words, sourceHash: hash32('Save 10%') },
        };
      else if (kind === 'unmarked') localized[code] = { t: { content: words } };
      else if (kind === 'face')
        localized[code] = {
          t: { fontFamily: 'Helvetica', detached: ['fontFamily'] },
        };
    }
    const to = rng.pick(codes.slice(1));
    const out = rebaseLanguages([element], localized, { baseLocale: 'en-US' }, { baseLocale: to, locales: new Set(codes.filter((code) => code !== to)) });
    const base = out.elements[0] as TextElementProps;
    const newBaseWords = base.content;
    const newBaseKind = kinds.get(to)!;
    for (const code of codes.filter((one) => one !== to)) {
      const kind = code === 'en-US' ? 'source' : kinds.get(code)!;
      const ov = out.localized[code]?.t;
      const where = `case ${index}: ${code} was ${kind}, ${to} (${newBaseKind}) is the base`;
      if (!ov?.content) continue;
      const stale = isStaleOverride(base, ov);
      // Only words that are the new base's own may say they are a copy of it,
      // which Rebuild reads as the app's name shown untranslated.
      if (ov.content !== newBaseWords) assert.notEqual(ov.sourceHash, hash32(ov.content), `${where}: says its words are a copy of the base`);
      if (kind === 'behind') assert.ok(stale || ov.sourceHash === hash32(newBaseWords), `${where}: lost its need for a look`);
      if (kind === 'unmarked') assert.equal(ov.sourceHash, undefined, `${where}: got a mark it never had`);
      if ((kind === 'current' || kind === 'source') && newBaseKind === 'behind' && newBaseWords !== english) {
        assert.ok(stale, `${where}: made from words the new base was not made from, and not marked`);
      }
      if ((kind === 'current' || kind === 'source') && (newBaseKind === 'current' || newBaseKind === 'none' || newBaseKind === 'face')) {
        assert.ok(!stale, `${where}: marked as behind`);
      }
    }
  }
});

test('a new size or face for a language, from the editor or an agent, never says old words are up to date, nor who wrote them', () => {
  const rng = random(SEED + 4);
  for (let index = 0; index < CASES * 5; index++) {
    const element = {
      id: 't',
      type: 'text',
      name: 'App name',
      position: { x: 0, y: 0 },
      size: { width: 400, height: 100 },
      rotation: 0,
      scale: 1,
      content: 'Go',
      fontSize: 30,
      color: '#000',
      fontFamily: 'Arial',
    } as TextElementProps;
    const stamp = rng.pick([hash32('Go'), hash32('Old'), undefined]);
    const origin = rng.pick(['auto', 'manual', undefined] as const);
    const board: ArtboardState = {
      id: 'b',
      name: 'b',
      position: { x: 0, y: 0 },
      size: { width: 1000, height: 1000 },
      zoom: 1,
      backgroundColor: '#fff',
      elements: [{ ...element, content: 'Memo' }],
      localization: LOCALIZATION,
      localized: {
        'de-DE': {
          t: {
            content: rng.pick(['Go', 'Los']),
            ...(origin ? { origin } : {}),
            ...(stamp ? { sourceHash: stamp } : {}),
            ...(rng.chance(0.5) ? { detached: ['fontSize'], fontSize: 40 } : {}),
          },
        },
      },
    };
    const before = isStaleOverride(board.elements[0], board.localized!['de-DE'].t);
    // One to three edits of the look, from an agent or in the editor with this
    // language only, the way the canvas writes them.
    const edits = Array.from({ length: 1 + Math.floor(rng.next() * 3) }, () =>
      rng.pick([{ fontSize: rng.pick([33, 42, 43]) }, { fontFamily: 'Helvetica' }, { color: '#ff0000' }, { letterSpacing: 1 }]),
    );
    const agent = rng.chance(0.5);
    let boards: ArtboardState[] = [board];
    for (const props of edits) {
      if (agent) {
        const out = applyLocaleOverride(boards, { elementId: 't', locale: 'de-DE', props });
        assert.ok(!('error' in out));
        boards = out.artboards;
      } else {
        const view = projectArtboards(boards, 'de-DE');
        const edited = view.map((one) => ({ ...one, elements: one.elements.map((el) => ({ ...el, ...props }) as ArtboardElement) }));
        boards = unprojectArtboards(boards, 'de-DE', edited, { autoDetach: true });
      }
    }
    const after = boards[0].localized?.['de-DE']?.t;
    const label = `case ${index}: ${agent ? 'agent' : 'editor'} ${JSON.stringify(edits)} on ${stamp}, ${origin}`;
    assert.equal(!!after && isStaleOverride(boards[0].elements[0], after), before, label);
    // Words a machine wrote stay the machine's, so Update translations still
    // refreshes them; words with no one named as writer count as a person's.
    assert.equal(after?.content, board.localized!['de-DE'].t.content, label);
    assert.equal(after?.origin ?? 'manual', origin ?? 'manual', `${label}: who wrote the words`);
  }
});

// --- cases the rules above found, kept as they are -----------------------------

/** A screenshot artboard with phones, and their pictures in Japanese. */
function shot(id: string, phones: [string, DeviceType, string | undefined, ElementLocaleOverride?][]): ArtboardState {
  return {
    id,
    name: id,
    position: { x: 0, y: 0 },
    size: { width: 1206, height: 2622 },
    backgroundColor: '#101827',
    zoom: 1,
    localization: LOCALIZATION,
    elements: phones.map(([phone, deviceType, src], at) => ({
      id: phone,
      type: 'device',
      name: 'Phone',
      deviceType,
      position: { x: 150 + at * 500, y: 800 },
      size: { width: 900, height: 1700 },
      rotation: 0,
      scale: 1,
      ...(src ? { screenshotSrc: src } : {}),
    })),
    localized: {
      ja: Object.fromEntries(phones.flatMap(([phone, , , ov]) => (ov ? [[phone, ov]] : []))),
    },
  };
}

test("a place for an iPad takes a language's one iPad screen, however many of its screens come first", () => {
  const project = [
    shot('a', [
      ['a1', 'iphone-16-pro', 'asset:en:iphone-16-pro:1', { screenshotSrc: 'asset:ja:iphone-16-pro:2' }],
      ['a2', 'ipad-pro-13', 'asset:en:ipad-pro-13:3', { screenshotSrc: 'asset:ja:ipad-pro-13:5' }],
    ]),
    // Japanese turns this iPad into an iPhone.
    shot('b', [
      [
        'b1',
        'ipad-pro-13',
        'asset:en:ipad-pro-13:6',
        {
          screenshotSrc: 'asset:ja:iphone-16-pro:8',
          detached: ['deviceType'],
          deviceType: 'iphone-16-pro',
        } as ElementLocaleOverride,
      ],
    ]),
    shot('c', [
      ['c1', 'ipad-pro-13', 'asset:en:ipad-pro-13:9'],
      ['c2', 'iphone-15', 'asset:en:iphone-15:10', { screenshotSrc: 'asset:ja:iphone-15:12' }],
    ]),
  ];
  const showcase = {
    ...buildCreativeBoard('header', 'showcase', readProjectLook(project, 'Daily Notes'), 'ipad'),
    localization: LOCALIZATION,
  };
  const japanese = devicesOf(viewIn(showcase, 'ja')).map((device) => [device.deviceType, device.screenshotSrc]);
  // Three Japanese screens fill a row before the iPad one, and the row has an iPad place.
  assert.ok(
    japanese.some(([, src]) => src === 'asset:ja:ipad-pro-13:5'),
    JSON.stringify(japanese),
  );
  for (const [device, src] of japanese) assert.ok(!madeFor(src) || fitsShape(madeFor(src)!.device, device as DeviceType), `${src} in ${device}`);
});

test('a number lifted in front of a screen stays on its pill when the pill is in front of the screen already', () => {
  const project = ['a', 'b', 'c'].map((id, at) => shot(id, [[`${id}1`, 'iphone-16-pro', `asset:en:iphone-16-pro:${at + 1}`]]));
  const design = buildCreativeBoard('header', 'showcase', readProjectLook(project, 'Daily Notes'), 'lift');
  const phones = devicesOf(design).sort((a, b) => a.position.x - b.position.x);
  const name = design.elements.find((el) => el.type === 'text')!;
  const badge = (on: DeviceFrameElementProps, group: string): [TextElementProps, ShapeElementProps] => {
    const x = on.position.x + on.size.width - 130;
    const y = on.position.y + 500;
    return [
      {
        id: `number-${group}`,
        type: 'text',
        position: { x: x + 20, y: y + 10 },
        size: { width: 200, height: 120 },
        rotation: 0,
        scale: 1,
        content: '24',
        fontSize: 24,
        color: '#000000',
        fontFamily: 'Arial',
        textAlign: 'center',
        groupId: group,
      },
      {
        id: `pill-${group}`,
        type: 'shape',
        shapeType: 'rectangle',
        position: { x, y },
        size: { width: 240, height: 140 },
        rotation: 0,
        scale: 1,
        fillColor: '#FFFFFF',
        strokeColor: 'transparent',
        groupId: group,
      } as ShapeElementProps,
    ];
  };
  const [leftNumber, leftPill] = badge(phones[0], 'left');
  const [rightNumber, rightPill] = badge(phones[2], 'right');
  // Back to front: a number under everything, the right screen, the other
  // number, the other two screens, both pills, and the name in front.
  const middle = phones[1];
  const board: ArtboardState = {
    ...design,
    localization: LOCALIZATION,
    elements: [leftNumber, phones[2], rightNumber, middle, phones[0], leftPill, rightPill, name],
  };
  const again = rebuildCreativeBoard(board, [board, ...project], {
    seed: 'lift',
    appName: 'Daily Notes',
  })!;
  const at = (id: string) => again.elements.findIndex((el) => el.id === id);
  assert.ok(at('number-right') < at('pill-right'), again.elements.map((el) => el.id).join(', '));
  assert.ok(at('number-left') < at('pill-left'));
});

test('the check names a flat phone whose screenshot is moved out of its screen, and no 3D one', () => {
  const project = [shot('a', [['a1', 'iphone-16-pro', 'asset:en:iphone-16-pro:1']])];
  const design = {
    ...buildCreativeBoard('header', 'name-phone', readProjectLook(project, 'Daily Notes'), 'off'),
    localization: LOCALIZATION,
  };
  const keys = (board: ArtboardState) =>
    checkCreativeBoard([board], board.id).map((one) => [one.locale, one.issues.some((issue) => issue.key === 'offscreen')]);
  const moved = (rect: DeviceFrameElementProps['screenshotRect'], extra: Partial<DeviceFrameElementProps> = {}) => ({
    ...design,
    elements: design.elements.map((el) => (el.type === 'device' ? { ...el, screenshotRect: rect, ...extra } : el)),
  });
  assert.deepEqual(keys(moved({ left: 100, top: 0, width: 100, height: 100 })), [
    [null, true],
    ['de-DE', true],
    ['ja', true],
  ]);
  assert.deepEqual(keys(moved({ left: 0, top: -100, width: 100, height: 100 }))[0], [null, true]);
  // Part of it still shows.
  assert.deepEqual(keys(moved({ left: 90, top: 0, width: 100, height: 100 }))[0], [null, false]);
  // A 3D phone draws all of it.
  assert.deepEqual(keys(moved({ left: 100, top: 0, width: 100, height: 100 }, { styleType: '3d-left' }))[0], [null, false]);
  // Moved out in German only.
  const phone = design.elements.find((el) => el.type === 'device')!;
  const german = {
    ...design,
    localized: {
      ...design.localized,
      'de-DE': {
        ...design.localized?.['de-DE'],
        [phone.id]: {
          detached: ['screenshotRect'],
          screenshotRect: { left: 100, top: 0, width: 100, height: 100 },
        },
      },
    },
  };
  assert.deepEqual(keys(german), [
    [null, false],
    ['de-DE', true],
    ['ja', false],
  ]);
});

// --- the cases of the sixth audit, as it set them up ---------------------------

/** Screenshots with one phone each, its picture in English and in German. */
function germanShots(count: number): ArtboardState[] {
  return Array.from({ length: count }, (_, at) => {
    const board = shot(`s${at}`, [[`s${at}-phone`, 'iphone-16-pro', `asset:en:iphone-16-pro:${at + 1}`]]);
    return { ...board, localized: { 'de-DE': { [`s${at}-phone`]: { screenshotSrc: `asset:de:iphone-16-pro:${at + 11}` } } } };
  });
}

test('copied into a project with German as its base, an English name renamed before the copy keeps its words through Rebuild', () => {
  const project = germanShots(2);
  const made = { ...buildCreativeBoard('header', 'name-phone', readProjectLook(project, 'Daily Notes'), 'rebase'), localization: LOCALIZATION };
  const name = made.elements.find((el) => el.type === 'text') as TextElementProps;
  // German made from "Daily Notes", then the English renamed.
  const source: ArtboardState = {
    ...made,
    elements: made.elements.map((el) => (el.id === name.id ? { ...el, content: 'My Notes' } : el)),
    localized: { ...made.localized, 'de-DE': { ...made.localized?.['de-DE'], [name.id]: { content: 'Notizen', origin: 'manual', sourceHash: hash32('Daily Notes') } } },
  };
  const target = project.map((one) => ({ ...one, localization: GERMAN_BASE, localized: {} }));
  const placed = placeArtboard(target, source, { newSeed: () => 'copy' });
  const moved = placed.boards.find((one) => one.id === placed.boardId)!;
  const again = rebuildCreativeBoard(moved, placed.boards, { seed: 'again', appName: 'Notizen' })!;
  const english = (board: ArtboardState) => {
    const el = board.elements.find((one) => one.type === 'text' && one.name === 'App name') as TextElementProps;
    const own = board.localized?.['en-US']?.[el.id];
    return { base: el.content, words: own?.content, behind: !!own && isStaleOverride(el, own) };
  };
  assert.deepEqual(english(moved), { base: 'Notizen', words: 'My Notes', behind: true });
  assert.deepEqual(english(again), { base: 'Notizen', words: 'My Notes', behind: true });
});

test('two numbers grouped across two screens stay in front of them through Rebuild', () => {
  const project = germanShots(3);
  const made = buildCreativeBoard('header', 'showcase', readProjectLook(project, 'Daily Notes'), 'pair');
  const [gone, left, right] = devicesOf(made).sort((a, b) => a.position.x - b.position.x);
  const name = made.elements.find((el) => el.type === 'text')!;
  const number = (id: string, content: string, x: number): TextElementProps => ({
    id,
    type: 'text',
    name: 'Number',
    position: { x, y: 920 },
    size: { width: 254, height: 140 },
    rotation: 0,
    scale: 1,
    content,
    fontSize: 35,
    color: '#101010',
    fontFamily: 'Arial',
    textAlign: 'center',
    groupId: 'g1',
    groupName: 'Badge',
  });
  // "01" behind both screens, to the left of them, and "02" over the right one.
  const board: ArtboardState = {
    ...made,
    elements: [name, number('n1', '01', 1300), left, right, number('n2', '02', 2420)],
  };
  assert.ok(gone);
  let now = board;
  for (let time = 0; time < 2; time++) {
    now = rebuildCreativeBoard(now, [now, ...project], { seed: 'pair', appName: 'Daily Notes' })!;
    const at = (id: string) => now.elements.findIndex((el) => el.id === id);
    const two = now.elements[at('n2')];
    const over = now.elements.slice(at('n2') + 1).filter((el) => el.type === 'device' && sharedArea(boundsOf(el), boundsOfPart(two as TextElementProps, wordsArea(two as TextElementProps))) > 0);
    assert.deepEqual(over.map((el) => el.id), [], `Rebuild ${time + 1}: ${now.elements.map((el) => el.id).join(', ')}`);
  }
});

test('a German iPad switched in on a header stays an iPad with its picture through Rebuild, and a German 3D phone stays 3D', () => {
  const project = germanShots(1);
  const made = { ...buildCreativeBoard('header', 'name-phone', readProjectLook(project, 'Daily Notes'), 'swap'), localization: LOCALIZATION };
  const phone = devicesOf(made)[0];
  const edit = (board: ArtboardState, change: (el: ArtboardElement) => ArtboardElement) =>
    unprojectArtboards([board], 'de-DE', projectArtboards([board], 'de-DE').map((one) => ({ ...one, elements: one.elements.map(change) })), { autoDetach: true })[0];
  // Switched the way the device menu does it, then given its German picture.
  const swapped = unprojectArtboards(
    [made],
    'de-DE',
    projectArtboards([made], 'de-DE').map((one) => ({ ...one, elements: swapDeviceInElements(one.elements, phone.id, 'ipad-pro-13') ?? one.elements })),
    { autoDetach: true },
  )[0];
  const ipad = edit(swapped, (el) => (el.id === phone.id ? ({ ...el, screenshotSrc: 'asset:de:ipad-pro-13:1', naturalScreenshotWidth: 2064, naturalScreenshotHeight: 2752 } as ArtboardElement) : el));
  const threeD = edit(made, (el) => (el.id === phone.id ? ({ ...el, styleType: '3d-left', screenshotRect: { left: 100, top: 0, width: 100, height: 100 } } as ArtboardElement) : el));
  for (const [label, board, wanted] of [
    ['iPad', ipad, { deviceType: 'ipad-pro-13', styleType: 'normal', screenshotSrc: 'asset:de:ipad-pro-13:1' }],
    ['3D', threeD, { deviceType: 'iphone-16-pro', styleType: '3d-left', screenshotSrc: 'asset:de:iphone-16-pro:11' }],
  ] as const) {
    const again = rebuildCreativeBoard(board, [board, ...project], { seed: 'swap', appName: 'Daily Notes' })!;
    const german = devicesOf(viewIn(again, 'de-DE'))[0];
    assert.deepEqual({ deviceType: german.deviceType, styleType: german.styleType, screenshotSrc: german.screenshotSrc }, wanted, label);
    const base = devicesOf(again)[0];
    const [a, b] = [boundsOf(german), boundsOf(base)];
    assert.ok(a.x >= b.x && a.x + a.width <= b.x + b.width + 1 && a.y >= b.y, `${label}: the German frame stays in the place of the screen`);
    // Drawn its own shape, not stretched to the iPhone's.
    const shape = german.size.width / german.size.height / getDeviceDescriptor(german.deviceType).nativeAspect;
    assert.ok(Math.abs(shape - 1) < 0.02, `${label}: the German frame is ${shape} times as wide as it should be`);
    assert.ok(!checkCreativeView(viewIn(again, 'de-DE'), 'de-DE').some((issue) => issue.key === 'offscreen'), `${label}: black`);
  }
});

test('a copy of the name renamed in Layers stands in for the name it replaced through Rebuild', () => {
  const project = germanShots(1);
  for (const style of ['name-phone', 'showcase']) {
    const made = { ...buildCreativeBoard('header', style, readProjectLook(project, 'Daily Notes'), 'named'), localization: LOCALIZATION };
    const name = made.elements.find((el) => el.type === 'text') as TextElementProps;
    const copy = { ...name, id: 'el_copied', name: 'Custom title', content: 'My Notes', position: { x: name.position.x + 20, y: name.position.y + 20 } };
    const replaced = { ...made, elements: [...made.elements.filter((el) => el !== name), copy] };
    let id = 0;
    const placed = placeArtboard([replaced, ...project], replaced, { newSeed: () => 'dup', newId: () => `el_${++id}` });
    const duplicate = placed.boards.find((one) => one.id === placed.boardId)!;
    const again = rebuildCreativeBoard(duplicate, placed.boards, { seed: 'named', appName: 'Daily Notes' });
    if (!again) continue;
    const titles = again.elements.filter((el) => el.type === 'text').map((el) => (el as TextElementProps).content);
    assert.deepEqual(titles, ['My Notes'], style);
  }
});

test('a short German name at the pale end of a gradient across its wide box is named by the check, and reads after Rebuild', () => {
  const project = germanShots(1).map((one) => ({ ...one, backgroundColor: '#F7EFE6' }));
  const made = { ...buildCreativeBoard('header', 'wordmark', readProjectLook(project, 'Amoura'), 'pale'), localization: LOCALIZATION };
  const name = made.elements.find((el) => el.type === 'text') as TextElementProps;
  const board: ArtboardState = {
    ...made,
    localized: {
      'de-DE': {
        [name.id]: {
          content: 'Go',
          origin: 'manual',
          detached: ['fillGradient', 'fontFamily', 'textAlign', 'fontSize'],
          fillGradient: { color1: '#F7EFE6', color2: '#525252', angle: 90 },
          fontFamily: 'Arial',
          textAlign: 'left',
          fontSize: 45,
        } as ElementLocaleOverride,
      },
    },
  };
  const faint = (one: ArtboardState) => checkCreativeView(viewIn(one, 'de-DE'), 'de-DE').some((issue) => issue.key === `faint:${name.id}`);
  assert.equal(faint(board), true);
  const again = rebuildCreativeBoard(board, [board, ...project], { seed: 'pale', appName: 'Amoura' })!;
  assert.equal(faint(again), false);
  const shown = viewIn(again, 'de-DE').elements.find((el) => el.id === name.id) as TextElementProps;
  assert.ok(reads(viewIn(again, 'de-DE'), shown));
});

test('a 3D phone shown in 3D in every language keeps one placement for all of them, and a language that shows it flat keeps its zoom', () => {
  const zoomed = { left: -25, top: -25, width: 150, height: 150 };
  const phone = (extra: Partial<DeviceFrameElementProps>) => ({ ...shot('a', [['a1', 'iphone-16-pro', 'asset:en:iphone-16-pro:1']]).elements[0], styleType: '3d-left', screenshotRect: zoomed, ...extra }) as DeviceFrameElementProps;
  const board = (localized: ArtboardState['localized']): ArtboardState[] => [{ ...shot('a', []), elements: [phone({})], localized }];
  const placement = (project: ArtboardState[]) => {
    const design = { ...buildCreativeBoard('header', 'name-phone', readProjectLook(project, 'Verda'), 'zoom'), localization: LOCALIZATION };
    const screen = devicesOf(design)[0];
    return LANGUAGES.map(({ code }) => [design.localized?.[code]?.[screen.id]?.detached ?? [], devicesOf(viewIn(design, code))[0].screenshotRect]);
  };
  // In 3D everywhere: the base language's placement, linked.
  assert.deepEqual(placement(board({})), [
    [[], WHOLE],
    [[], WHOLE],
  ]);
  // Flat in German, where the zoom shows.
  const flat = { detached: ['styleType'], styleType: 'normal' } as ElementLocaleOverride;
  assert.deepEqual(placement(board({ 'de-DE': { a1: flat } })), [
    [['screenshotRect'], zoomed],
    [[], WHOLE],
  ]);
});

test('a phone drawn see-through in German gives no German screen of it, and no screen is see-through', () => {
  const project = germanShots(2);
  project[0].localized!['de-DE']['s0-phone'] = { ...project[0].localized!['de-DE']['s0-phone'], detached: ['opacity'], opacity: 0 } as ElementLocaleOverride;
  for (const style of ['name-phone', 'showcase']) {
    const design = { ...buildCreativeBoard('header', style, readProjectLook(project, 'Daily Notes'), 'clear'), localization: LOCALIZATION };
    const german = devicesOf(viewIn(design, 'de-DE'));
    assert.ok(german.length > 0, style);
    for (const device of german) {
      assert.ok((device.opacity ?? 1) > 0, `${style}: see-through`);
      assert.notEqual(device.screenshotSrc, 'asset:de:iphone-16-pro:11', `${style}: the see-through phone's picture`);
    }
  }
});

test('a phone faded or blurred in German gives screens drawn plainly', () => {
  const project = germanShots(2);
  project[0].localized!['de-DE']['s0-phone'] = {
    ...project[0].localized!['de-DE']['s0-phone'],
    detached: ['opacity', 'blur'],
    opacity: 0.5,
    blur: 6,
  } as ElementLocaleOverride;
  for (const style of ['name-phone', 'showcase']) {
    const design = { ...buildCreativeBoard('header', style, readProjectLook(project, 'Daily Notes'), 'plain'), localization: LOCALIZATION };
    const german = devicesOf(viewIn(design, 'de-DE'));
    assert.ok(german.some((device) => device.screenshotSrc === 'asset:de:iphone-16-pro:11'), style);
    for (const device of german) assert.deepEqual([device.opacity ?? 1, device.blur ?? 0], [1, 0], style);
  }
});

test('a phone whose picture German moved out of its screen gives way to a German picture that shows', () => {
  const project = germanShots(2);
  project[0].localized!['de-DE']['s0-phone'] = {
    ...project[0].localized!['de-DE']['s0-phone'],
    detached: ['screenshotRect'],
    screenshotRect: { left: 100, top: 0, width: 100, height: 100 },
  } as ElementLocaleOverride;
  const design = { ...buildCreativeBoard('header', 'name-phone', readProjectLook(project, 'Daily Notes'), 'out'), localization: LOCALIZATION };
  assert.equal(devicesOf(viewIn(design, 'de-DE'))[0].screenshotSrc, 'asset:de:iphone-16-pro:12');
  assert.ok(!checkCreativeView(viewIn(design, 'de-DE'), 'de-DE').some((issue) => issue.key === 'offscreen'));
});

test('a phone kept an iPhone in Japanese, copied where the new base shows an iPad, keeps the picture it showed', () => {
  const project = germanShots(1);
  const made = { ...buildCreativeBoard('header', 'name-phone', readProjectLook(project, 'Daily Notes'), 'kept'), localization: LOCALIZATION };
  const phone = devicesOf(made)[0];
  const edit = (board: ArtboardState, code: string, change: (el: ArtboardElement) => ArtboardElement) =>
    unprojectArtboards([board], code, projectArtboards([board], code).map((one) => ({ ...one, elements: one.elements.map(change) })), { autoDetach: true })[0];
  const swapped = edit(made, 'de-DE', (el) => (el.id === phone.id ? (swapDeviceInElements([el], el.id, 'ipad-pro-13')?.[0] ?? el) : el));
  const pictured = edit(swapped, 'de-DE', (el) => (el.id === phone.id ? ({ ...el, screenshotSrc: 'asset:de:ipad-pro-13:1' } as ArtboardElement) : el));
  // Japanese shows the English picture in 3D, a frame of its own.
  const source = edit(pictured, 'ja', (el) => (el.id === phone.id ? ({ ...el, styleType: '3d-left' } as ArtboardElement) : el));
  const japanese = devicesOf(viewIn(source, 'ja'))[0];
  assert.deepEqual([japanese.deviceType, japanese.styleType, japanese.screenshotSrc], ['iphone-16-pro', '3d-left', 'asset:en:iphone-16-pro:1']);
  const target = project.map((one) => ({ ...one, localization: GERMAN_BASE, localized: {} }));
  const placed = placeArtboard(target, source, { newSeed: () => 'kept' });
  const moved = placed.boards.find((one) => one.id === placed.boardId)!;
  for (const code of [null, 'en-US', 'ja']) {
    const before = devicesOf(viewIn(source, code === 'en-US' ? null : code === null ? 'de-DE' : code))[0];
    const after = devicesOf(viewIn(moved, code))[0];
    assert.deepEqual([after.deviceType, after.screenshotSrc], [before.deviceType, before.screenshotSrc], code ?? 'base');
  }
});

test('a number under its pill stays under it through Rebuild when German moves a screen over the number', () => {
  const project = [
    shot('a', [
      ['a1', 'ipad-pro-13', 'asset:en:ipad-pro-13:1'],
      ['a2', 'iphone-16-pro', 'asset:en:iphone-16-pro:2'],
    ]),
    shot('b', [['b1', 'ipad-pro-13', 'asset:en:ipad-pro-13:3']]),
  ];
  const made = { ...buildCreativeBoard('header', 'showcase', readProjectLook(project, 'Daily Notes'), 'held'), localization: LOCALIZATION };
  const ipad = devicesOf(made).find((device) => device.deviceType === 'ipad-pro-13')!;
  const { x, y } = ipad.position;
  // German shows it as an iPhone, off to the left of the iPad's place.
  const iphone = { width: Math.round(ipad.size.height * getDeviceDescriptor('iphone-16-pro').nativeAspect), height: ipad.size.height };
  const right = x - 100 + iphone.width;
  const pill: ShapeElementProps = {
    id: 'pill',
    type: 'shape',
    shapeType: 'rectangle',
    position: { x: right - 9, y: y + 40 },
    size: { width: 240, height: 140 },
    rotation: 0,
    scale: 1,
    fillColor: '#FFFFFF',
    strokeColor: 'transparent',
  } as ShapeElementProps;
  const number: TextElementProps = {
    id: 'number',
    type: 'text',
    position: { x: right + 11, y: y + 50 },
    size: { width: 200, height: 120 },
    rotation: 0,
    scale: 1,
    content: '24',
    fontSize: 24,
    color: '#000000',
    fontFamily: 'Arial',
    textAlign: 'center',
  };
  const at = made.elements.indexOf(ipad);
  const board: ArtboardState = {
    ...made,
    elements: [...made.elements.slice(0, at), number, pill, ...made.elements.slice(at)],
    localized: {
      ...made.localized,
      'de-DE': {
        ...made.localized?.['de-DE'],
        [ipad.id]: {
          ...made.localized?.['de-DE']?.[ipad.id],
          detached: [...(made.localized?.['de-DE']?.[ipad.id]?.detached ?? []), 'deviceType', 'size', 'position'],
          deviceType: 'iphone-16-pro',
          size: iphone,
          position: { x: x - 100, y },
        } as ElementLocaleOverride,
      },
    },
  };
  const again = rebuildCreativeBoard(board, [board, ...project], { seed: 'held', appName: 'Daily Notes' })!;
  const order = again.elements.map((el) => el.id);
  assert.ok(order.indexOf('number') < order.indexOf('pill'), order.join(', '));
});

test('a name brought in front of the screens stays in front of them through Rebuild', () => {
  const project = germanShots(3);
  for (const style of ['name-phone', 'showcase']) {
    const made = { ...buildCreativeBoard('header', style, readProjectLook(project, 'Daily Notes'), 'front'), localization: LOCALIZATION };
    const name = made.elements.find((el) => el.type === 'text')!;
    const board: ArtboardState = { ...made, elements: [...made.elements.filter((el) => el !== name), name] };
    const again = rebuildCreativeBoard(board, [board, ...project], { seed: 'front', appName: 'Daily Notes' })!;
    assert.equal(again.elements.at(-1)?.id, name.id, `${style}: ${again.elements.map((el) => el.id).join(', ')}`);
  }
});

test('a German name in a dark gradient that reads where its words are keeps it through Rebuild, on a ground from white to black', () => {
  const project = germanShots(1);
  const made = { ...buildCreativeBoard('header', 'wordmark', readProjectLook(project, 'Amoura'), 'ground'), localization: LOCALIZATION };
  const name = made.elements.find((el) => el.type === 'text') as TextElementProps;
  const fill = { color1: '#222222', color2: '#FFFFFF', angle: 90 };
  const board: ArtboardState = {
    ...made,
    backgroundType: 'gradient',
    backgroundGradient: { color1: '#FFFFFF', color2: '#000000', angle: 90 },
    elements: made.elements.map((el) => (el.id === name.id ? { ...el, color: '#FFFFFF' } : el)),
    localized: {
      'de-DE': {
        [name.id]: {
          content: 'Go',
          origin: 'manual',
          detached: ['fillGradient', 'fontFamily', 'textAlign', 'fontSize'],
          fillGradient: fill,
          fontFamily: 'Arial',
          textAlign: 'left',
          fontSize: 45,
        } as ElementLocaleOverride,
      },
    },
  };
  const faint = (one: ArtboardState) => checkCreativeView(viewIn(one, 'de-DE'), 'de-DE').some((issue) => issue.key === `faint:${name.id}`);
  assert.equal(faint(board), false);
  const again = rebuildCreativeBoard(board, [board, ...project], { seed: 'ground', appName: 'Amoura' })!;
  const shown = viewIn(again, 'de-DE').elements.find((el) => el.id === name.id) as TextElementProps;
  assert.deepEqual(shown.fillGradient, fill);
  assert.equal(faint(again), false);
});

test('a German name in a gradient from a clear white to black, on black, is named by the check and reads after Rebuild', () => {
  const project = germanShots(1);
  const made = { ...buildCreativeBoard('header', 'wordmark', readProjectLook(project, 'Amoura'), 'clear'), localization: LOCALIZATION };
  const name = made.elements.find((el) => el.type === 'text') as TextElementProps;
  const board: ArtboardState = {
    ...made,
    backgroundType: 'solid',
    backgroundColor: '#000000',
    elements: made.elements.map((el) => (el.id === name.id ? { ...el, color: '#FFFFFF' } : el)),
    localized: {
      'de-DE': {
        [name.id]: {
          detached: ['color', 'fillGradient'],
          color: '#FFFFFF00',
          fillGradient: { color1: '#FFFFFF00', color2: '#000000', angle: 90 },
        } as ElementLocaleOverride,
      },
    },
  };
  const faint = (one: ArtboardState) => checkCreativeView(viewIn(one, 'de-DE'), 'de-DE').some((issue) => issue.key === `faint:${name.id}`);
  assert.equal(faint(board), true);
  const again = rebuildCreativeBoard(board, [board, ...project], { seed: 'clear', appName: 'Amoura' })!;
  assert.equal(faint(again), false);
  const shown = viewIn(again, 'de-DE').elements.find((el) => el.id === name.id) as TextElementProps;
  assert.ok(reads(viewIn(again, 'de-DE'), shown));
});

test('a name set at 90% on a ground from white to black reads after Rebuild, in the base and where German has its own gradient or opacity', () => {
  const project = germanShots(1);
  const made = { ...buildCreativeBoard('header', 'name-phone', readProjectLook(project, 'Amoura'), 'faded'), localization: LOCALIZATION };
  const name = made.elements.find((el) => el.type === 'text' && el.name === 'App name') as TextElementProps;
  // #111111 reads on the mid-greys under the name, and at 90% it doesn't.
  const dark = { color1: '#111111', color2: '#111111', angle: 90 };
  const cases: [string, Partial<TextElementProps>, ElementLocaleOverride | null][] = [
    ['the base at 90%', { color: '#111111', opacity: 0.9 }, null],
    [
      'a German gradient at 90%',
      { color: '#111111' },
      { detached: ['fillGradient', 'opacity'], fillGradient: { color1: '#550011', color2: '#990033', angle: 90 }, opacity: 0.9 } as ElementLocaleOverride,
    ],
    ['German at 90%', { color: '#111111' }, { detached: ['opacity'], opacity: 0.9 } as ElementLocaleOverride],
    ['German at 90% over a gradient of the base', { color: '#111111', fillGradient: dark }, { detached: ['opacity'], opacity: 0.9 } as ElementLocaleOverride],
  ];
  for (const [label, base, german] of cases) {
    const board: ArtboardState = {
      ...made,
      backgroundType: 'gradient',
      backgroundGradient: { color1: '#FFFFFF', color2: '#000000', angle: 90 },
      elements: made.elements.map((el) => (el.id === name.id ? ({ ...el, ...base } as TextElementProps) : el)),
      localized: german ? { 'de-DE': { [name.id]: german } } : {},
    };
    const code = german ? 'de-DE' : null;
    const faint = (one: ArtboardState) => checkCreativeView(viewIn(one, code), code).some((issue) => issue.key === `faint:${name.id}`);
    assert.equal(faint(board), true, label);
    const again = rebuildCreativeBoard(board, [board, ...project], { seed: 'faded', appName: 'Amoura' })!;
    assert.equal(faint(again), false, label);
    const shown = viewIn(again, code).elements.find((el) => el.id === name.id) as TextElementProps;
    assert.ok(reads(viewIn(again, code), shown), label);
    assert.equal(shown.opacity, 0.9, `${label}: the opacity stays`);
    // The base keeps its own look where German has the line's paint of its own.
    if (german) assert.equal((again.elements.find((el) => el.id === name.id) as TextElementProps | undefined)?.color, '#111111', label);
    const twice = rebuildCreativeBoard(again, [again, ...project], { seed: 'faded', appName: 'Amoura' })!;
    assert.deepEqual(twice.localized, again.localized, `${label}: laid out again, nothing changes`);
  }
});

test('a number under a see-through or hollow badge shows, so it goes in front of a screen that comes over it', () => {
  const project: ArtboardState[] = ['A', 'B'].map((id) => ({
    id,
    name: id,
    position: { x: 0, y: 0 },
    size: { width: 1290, height: 2796 },
    backgroundColor: '#356348',
    zoom: 1,
    localization: LOCALIZATION,
    elements: [
      {
        id: `dev-${id}`,
        type: 'device',
        deviceType: 'iphone-16-pro',
        name: 'Phone',
        scale: 1,
        rotation: 0,
        position: { x: 24, y: 200 },
        size: { width: 946, height: 1940 },
        screenshotSrc: `asset:${id}`,
      } as DeviceFrameElementProps,
    ],
    localized: { 'de-DE': { [`dev-${id}`]: { screenshotSrc: `asset:${id}-de` } } },
  }));
  const made = { ...buildCreativeBoard('header', 'showcase', readProjectLook(project, 'Daily Notes'), 'test'), localization: LOCALIZATION };
  const [, kept, next] = devicesOf(made).sort((a, b) => a.position.x - b.position.x);
  const name = made.elements.find((el) => el.type === 'text')!;
  const label: TextElementProps = {
    id: 'number',
    type: 'text',
    name: 'Number',
    position: { x: 2130, y: 880 },
    size: { width: 254, height: 140 },
    rotation: 0,
    scale: 1,
    fontFamily: 'Arial',
    fontSize: 35,
    textAlign: 'center',
    content: '24',
    color: '#101010',
    groupId: 'badge',
  };
  const badge = (look: Partial<ShapeElementProps>) =>
    ({
      id: 'badge',
      type: 'shape',
      shapeType: 'rectangle',
      name: 'Badge',
      position: { x: 2140, y: 860 },
      size: { width: 230, height: 180 },
      rotation: 0,
      scale: 1,
      fillColor: '#FFFFFF',
      strokeColor: '#FFFFFF',
      strokeWidth: 6,
      groupId: 'badge',
      ...look,
    }) as ShapeElementProps;
  const looks = [
    ['tinted', { fillOpacity: 0.1 }],
    ['hollow', { fillColor: 'transparent' }],
    ['faded', { opacity: 0.5 }],
  ] as const;
  // The number on its own under the badge, or grouped with a badge that is
  // in front of the screen already, between the two phones.
  const stacks = [
    (shape: ShapeElementProps): ArtboardElement[] => [name, kept, { ...label, groupId: undefined }, { ...shape, groupId: undefined }, next],
    (shape: ShapeElementProps): ArtboardElement[] => [name, kept, label, next, shape],
  ];
  for (const [what, look] of looks) {
    for (const [at, stack] of stacks.entries()) {
      const board: ArtboardState = { ...made, elements: stack(badge(look)) };
      const again = rebuildCreativeBoard(board, [board, ...project], { seed: 'newseed', appName: 'Daily Notes' })!;
      const order = again.elements.map((el) => el.id);
      const where = `${what}, stack ${at}: ${order.join(', ')}`;
      // The screen comes over the number.
      const screen = again.elements.find((el) => el.id === next.id)!;
      assert.ok(sharedArea(boundsOf(screen), drawn(label)) > 0, where);
      assert.ok(order.indexOf('number') > order.indexOf(next.id), where);
      assert.ok(order.indexOf('number') < order.indexOf('badge'), where);
    }
  }
});

test('copied into a project with German as its base, Japanese search art takes its own picture before the one a kept iPhone shows from the old base, after a copy back and there again too', () => {
  const edit = (board: ArtboardState, code: string, change: (el: ArtboardElement) => ArtboardElement) =>
    unprojectArtboards([board], code, projectArtboards([board], code).map((one) => ({ ...one, elements: one.elements.map(change) })), { autoDetach: true })[0];
  const english = shot('a', [['a1', 'iphone-16-pro', 'asset:en:iphone-16-pro:1']]);
  const swapped = edit(english, 'de-DE', (el) => (el.id === 'a1' ? (swapDeviceInElements([el], el.id, 'ipad-pro-13')?.[0] ?? el) : el));
  const pictured = edit(swapped, 'de-DE', (el) => (el.id === 'a1' ? ({ ...el, screenshotSrc: 'asset:de:ipad-pro-13:1' } as ArtboardElement) : el));
  let source = edit(pictured, 'ja', (el) => (el.id === 'a1' ? ({ ...el, styleType: '3d-left' } as ArtboardElement) : el));
  const own = shot('b', [['b1', 'iphone-16-pro', 'asset:de:iphone-16-pro:2']]);
  const target = [{ ...own, localization: GERMAN_BASE, localized: { ja: { b1: { screenshotSrc: 'asset:ja:iphone-16-pro:2' } } } }];
  for (const pass of ['the first copy', 'a copy back and there again']) {
    const { boards } = placeArtboard(target, source, { index: 0, newSeed: () => 'ja' });
    // The copy still shows Japanese the English picture in its iPhone.
    assert.equal(devicesOf(viewIn(boards[0], 'ja'))[0].screenshotSrc, 'asset:en:iphone-16-pro:1', pass);
    const design = { ...buildCreativeBoard('search', 'two-phones', readProjectLook(boards, 'Runzo'), 'ja'), localization: GERMAN_BASE };
    const japanese = devicesOf(viewIn(design, 'ja')).map((device) => device.screenshotSrc);
    assert.equal(japanese[0], 'asset:ja:iphone-16-pro:2', `${pass}: ${japanese.join(', ')}`);
    // Back into a project with English as its base, to be copied there again.
    source = placeArtboard([{ ...shot('e', []), localization: LOCALIZATION, localized: {} }], boards[0], { index: 0 }).boards[0];
  }
});

test('copied into a project with German as its base, a recording shows with what describes it in every language', () => {
  const edit = (board: ArtboardState, code: string, change: (el: ArtboardElement) => ArtboardElement) =>
    unprojectArtboards([board], code, projectArtboards([board], code).map((one) => ({ ...one, elements: one.elements.map(change) })), { autoDetach: true })[0];
  const recording = {
    id: 'p',
    name: 'Recording Mockup',
    type: 'video-device',
    deviceType: 'iphone-16-pro',
    position: { x: 100, y: 200 },
    size: { width: 900, height: 1900 },
    scale: 1,
    rotation: 0,
    mediaId: 'EN-phone',
    naturalVideoWidth: 886,
    naturalVideoHeight: 1920,
    durationSeconds: 17,
  } as unknown as ArtboardElement;
  const english: ArtboardState = { ...shot('v', []), elements: [recording], localized: {} };
  const clip = (el: ArtboardElement) => {
    const one = el as unknown as Record<string, unknown>;
    return [one.deviceType, one.mediaId, one.naturalVideoWidth, one.naturalVideoHeight, one.durationSeconds];
  };
  const target = [{ ...shot('t', []), localization: GERMAN_BASE, localized: {} }];
  // German in an iPad, with a recording made for it: Japanese keeps its iPhone and the English recording.
  const ipad = edit(english, 'de-DE', (el) => ({ ...el, deviceType: 'ipad-pro-13' }) as ArtboardElement);
  const german = edit(ipad, 'de-DE', (el) => ({ ...el, mediaId: 'DE-iPad', naturalVideoWidth: 1200, naturalVideoHeight: 1600, durationSeconds: 27 }) as ArtboardElement);
  const framed = edit(german, 'ja', (el) => ({ ...el, frameColor: '#BB0000' }) as ArtboardElement);
  let placed = placeArtboard(target, framed, {});
  let moved = placed.boards.find((one) => one.id === placed.boardId)!;
  assert.deepEqual(clip(viewIn(moved, 'ja').elements[0]), ['iphone-16-pro', 'EN-phone', 886, 1920, 17]);
  assert.deepEqual(clip(viewIn(moved, 'en-US').elements[0]), ['iphone-16-pro', 'EN-phone', 886, 1920, 17]);
  assert.deepEqual(clip(viewIn(moved, null).elements[0]), ['ipad-pro-13', 'DE-iPad', 1200, 1600, 27]);
  // German in the same iPhone with a recording of its own: Japanese shows it, described as it is.
  const phone = edit(english, 'de-DE', (el) => ({ ...el, mediaId: 'DE-phone', naturalVideoWidth: 1170, naturalVideoHeight: 2532, durationSeconds: 30 }) as ArtboardElement);
  placed = placeArtboard(target, edit(phone, 'ja', (el) => ({ ...el, frameColor: '#BB0000' }) as ArtboardElement), {});
  moved = placed.boards.find((one) => one.id === placed.boardId)!;
  assert.deepEqual(clip(viewIn(moved, 'ja').elements[0]), ['iphone-16-pro', 'DE-phone', 1170, 2532, 30]);
});

test('a pasted copy of the name, renamed and moved off where the name was, stands in for it through a copy and Rebuild', () => {
  const project = germanShots(1);
  // Named anything, a design's names for its lines included: on a Wordmark
  // with the name taken out, no layer has a design's id left to go by.
  for (const label of ['Custom title', 'Headline', 'App name', 'Subheadline']) {
    for (const style of ['wordmark', 'name-phone', 'showcase']) {
      const made = { ...buildCreativeBoard('header', style, readProjectLook(project, 'Daily Notes'), 'moved'), localization: LOCALIZATION };
      const name = made.elements.find((el) => el.type === 'text' && el.name === 'App name') as TextElementProps;
      const pasted = placeElements(made, pickElements(made, [name.id])!, {
        baseLocale: 'en-US',
        locales: new Set(['de-DE', 'ja']),
        offset: { x: 20, y: -180 },
        newId: () => 'el_copied',
      }).board;
      const copy = pasted.elements.find((el) => el.id === 'el_copied') as TextElementProps;
      const renamed = {
        ...pasted,
        elements: pasted.elements.map((el) =>
          el === copy ? ({ ...el, content: 'My Notes', name: label, fontSize: 35, size: { width: 1080, height: 144 } } as TextElementProps) : el
        ),
      };
      const removed = removeElements(renamed, [name.id]);
      const german = applyLocaleOverride([removed], { elementId: 'el_copied', locale: 'de-DE', props: { content: 'Meine Notizen' } });
      assert.ok(!('error' in german));
      const replaced = german.artboards[0];
      let id = 0;
      const placed = placeArtboard([replaced, ...project], replaced, { newSeed: () => 'dup', newId: () => `el_${++id}` });
      const duplicate = placed.boards.find((one) => one.id === placed.boardId)!;
      for (const board of [replaced, duplicate]) {
        const again = rebuildCreativeBoard(board, [board, ...project], { seed: 'moved', appName: 'Daily Notes' });
        if (!again) continue;
        const words = (code: string | null) => viewIn(again, code).elements.filter((el) => el.type === 'text').map((el) => (el as TextElementProps).content);
        assert.deepEqual(words(null), ['My Notes'], `${label}, ${style}`);
        assert.deepEqual(words('de-DE'), ['Meine Notizen'], `${label}, ${style}`);
      }
    }
  }
});

test('a phone shown in 3D that German shows flat keeps the zoom German showed through Rebuild', () => {
  const zoomed = { left: -25, top: -25, width: 150, height: 150 };
  const project = germanShots(1);
  const made = { ...buildCreativeBoard('header', 'name-phone', readProjectLook(project, 'Runzo'), 'flat'), localization: LOCALIZATION };
  const phone = devicesOf(made)[0];
  const board: ArtboardState = {
    ...made,
    elements: made.elements.map((el) => (el.id === phone.id ? ({ ...el, styleType: '3d-left', screenshotRect: zoomed } as DeviceFrameElementProps) : el)),
    localized: {
      ...made.localized,
      'de-DE': {
        ...made.localized?.['de-DE'],
        [phone.id]: {
          ...made.localized?.['de-DE']?.[phone.id],
          detached: [...(made.localized?.['de-DE']?.[phone.id]?.detached ?? []), 'styleType'],
          styleType: 'normal',
        } as ElementLocaleOverride,
      },
    },
  };
  const german = (one: ArtboardState) => devicesOf(viewIn(one, 'de-DE'))[0];
  assert.deepEqual([german(board).styleType, german(board).screenshotRect], ['normal', zoomed]);
  const again = rebuildCreativeBoard(board, [board, ...project], { seed: 'flat', appName: 'Runzo' })!;
  assert.deepEqual([german(again).styleType, german(again).screenshotRect], ['normal', zoomed]);
  assert.ok(isDevice3dStyle(devicesOf(again)[0].styleType));
});

test('copied into a project with German as its base, every language plays the recording it played, with all of the trim and the sound it gave it', () => {
  const edit = (board: ArtboardState, code: string, change: Partial<Record<string, unknown>>) =>
    unprojectArtboards([board], code, projectArtboards([board], code).map((one) => ({ ...one, elements: one.elements.map((el) => ({ ...el, ...change }) as ArtboardElement) })), {
      autoDetach: true,
    })[0];
  // A recording in a phone, a video layer of its own, and a phone that plays
  // a file of the app's, which no upload stored.
  const kinds: [string, Record<string, unknown>][] = [
    ['a phone', { type: 'video-device', name: 'Recording Mockup', deviceType: 'iphone-16-pro', mediaId: 'shared' }],
    ['a video layer', { type: 'video', name: 'Video', objectFit: 'cover', borderRadius: 0, mediaId: 'shared' }],
    ['a phone playing a file', { type: 'video-device', name: 'Recording Mockup', deviceType: 'iphone-16-pro', videoSrc: '/data/recording.mp4' }],
  ];
  // The recording, the seconds of it that play, and how loud.
  const plays = (el: ArtboardElement) => {
    const one = el as unknown as { mediaId?: string; videoSrc?: string; durationSeconds: number; trimStart?: number; trimEnd?: number; keepAudio?: boolean; volume?: number };
    const end = Math.min(one.trimEnd ?? one.durationSeconds, one.durationSeconds);
    return [one.mediaId || one.videoSrc, one.durationSeconds, one.trimStart ?? 0, end, one.keepAudio ? (one.volume ?? 1) : 0];
  };
  const target = [{ ...shot('t', []), localization: GERMAN_BASE, localized: {} }];
  for (const [kind, fields] of kinds) {
    const recording = {
      id: 'p',
      position: { x: 100, y: 200 },
      size: { width: 900, height: 1900 },
      scale: 1,
      rotation: 0,
      naturalVideoWidth: 886,
      naturalVideoHeight: 1920,
      durationSeconds: 30,
      keepAudio: true,
      ...fields,
    } as unknown as ArtboardElement;
    const english: ArtboardState = { ...shot('v', []), elements: [recording], localized: {} };
    const cases: [string, ArtboardState][] = [
      // German, the new base, starts at 15 s, and Japanese ends at 15 s.
      ['a start and an end', edit(edit(english, 'de-DE', { trimStart: 15 }), 'ja', { trimEnd: 15 })],
      // German has a 15 s recording of its own, and Japanese plays 15 to 30 s of the English one.
      ['another recording', edit(edit(english, 'de-DE', { mediaId: 'DE-clip', durationSeconds: 15 }), 'ja', { trimStart: 15, trimEnd: 30 })],
      // German plays the recording without its sound, and Japanese at a quarter of it.
      ['the sound', edit(edit(english, 'de-DE', { keepAudio: false }), 'ja', { volume: 0.25 })],
      // German plays a 15 s file of its own, and Japanese 15 to 30 s of the English recording.
      ['another file', edit(edit(english, 'de-DE', { videoSrc: '/data/de.mp4', durationSeconds: 15 }), 'ja', { trimStart: 15, trimEnd: 30 })],
      // German plays a recording or a file of its own without its sound, and
      // Japanese the English recording at a quarter of its sound, which it
      // set and nothing else.
      ['the sound of another recording', edit(edit(english, 'de-DE', { mediaId: 'DE-clip', durationSeconds: 21, keepAudio: false }), 'ja', { volume: 0.25 })],
      ['the sound of another file', edit(edit(english, 'de-DE', { videoSrc: '/data/de.mp4', durationSeconds: 21, keepAudio: false }), 'ja', { volume: 0.25 })],
    ];
    for (const [label, source] of cases) {
      const placed = placeArtboard(target, source, {});
      const moved = placed.boards.find((one) => one.id === placed.boardId)!;
      for (const [code, was] of [[null, 'de-DE'], ['en-US', null], ['ja', 'ja']] as const) {
        const before = plays(viewIn(source, was).elements[0]);
        assert.ok((before[3] as number) > (before[2] as number), `${kind}, ${label}: ${was ?? 'en-US'} plays before the copy`);
        assert.deepEqual(plays(viewIn(moved, code).elements[0]), before, `${kind}, ${label}: ${code ?? 'de-DE'}`);
      }
      // Where German shows the same recording, Japanese still plays the
      // base's, as it did: a recording put in German later reaches it.
      if (label === 'a start and an end' || label === 'the sound') {
        const japanese = moved.localized?.ja?.[moved.elements[0].id];
        assert.ok(japanese, `${kind}, ${label}: Japanese has nothing of its own`);
        assert.equal(japanese.mediaId, undefined, `${kind}, ${label}: Japanese holds a recording of its own`);
      }
    }
  }
});

test('copied into a project with German as its base, the English header takes the screen it took before, where German shows the same picture', () => {
  // English has two pictures. German shows the first and has its own second.
  const source = [
    shot('a', [['a1', 'iphone-16-pro', 'asset:en:iphone-16-pro:1']]),
    { ...shot('b', [['b1', 'iphone-16-pro', 'asset:en:iphone-16-pro:2']]), localized: { 'de-DE': { b1: { screenshotSrc: 'asset:de:iphone-16-pro:2' } } } },
  ];
  const header = (boards: ArtboardState[], code: string | null, localization: ArtboardState['localization']) =>
    devicesOf(viewIn({ ...buildCreativeBoard('header', 'name-phone', readProjectLook(boards, 'Runzo'), 'en'), localization }, code)).map((device) => device.screenshotSrc);
  const before = header(source, null, LOCALIZATION);
  assert.deepEqual(before, ['asset:en:iphone-16-pro:1']);
  let boards: ArtboardState[] = [{ ...shot('t', []), localization: GERMAN_BASE, localized: {} }];
  for (const board of source) boards = placeArtboard(boards, board, {}).boards;
  assert.deepEqual(header(boards, 'en-US', GERMAN_BASE), before);
});

/** One language's change to the layer `id`, as the canvas makes it. */
function changedIn(board: ArtboardState, code: string, id: string, ...changes: Record<string, unknown>[]): ArtboardState {
  return changes.reduce((one, change) => {
    const view = projectArtboards([one], code)[0];
    return unprojectArtboards([one], code, [{ ...view, elements: view.elements.map((el) => (el.id === id ? ({ ...el, ...change } as ArtboardElement) : el)) }], {
      autoDetach: true,
    })[0];
  }, board);
}

test('a short German name on a small card is judged on the card, where the card ends before the middle of its box', () => {
  const project = germanShots(1);
  const made = { ...buildCreativeBoard('header', 'wordmark', readProjectLook(project, 'Amoura'), 'card'), localization: LOCALIZATION };
  const name = made.elements.find((el) => el.type === 'text') as TextElementProps;
  // A dark name on a white card on black, and a light one on a black card on white.
  const looks = [
    { ground: '#000000', card: '#FFFFFF', german: { color1: '#222222', color2: '#383838', angle: 90 } },
    { ground: '#FFFFFF', card: '#111111', german: { color1: '#EEEEEE', color2: '#FFFFFF', angle: 90 } },
  ];
  for (const look of looks) {
    const start: ArtboardState = {
      ...made,
      backgroundType: 'solid',
      backgroundColor: look.ground,
      elements: made.elements.map((el) =>
        el.id === name.id ? ({ ...el, color: '#FFFFFF', fillGradient: { color1: '#111111', color2: '#FFFFFF', angle: 90 }, textAlign: 'right', fontFamily: 'Arial' } as TextElementProps) : el
      ),
    };
    const german = changedIn(start, 'de-DE', name.id, { content: 'Go' }, { textAlign: 'left' }, { fontSize: 45, fontFamily: 'Arial' }, { fillGradient: look.german });
    const shown = viewIn(german, 'de-DE').elements.find((el) => el.id === name.id) as TextElementProps;
    const letters = boundsOfPart(shown, wordsArea(shown));
    const card: ShapeElementProps = {
      id: 'card',
      type: 'shape',
      shapeType: 'rectangle',
      name: 'Card',
      fillColor: look.card,
      position: { x: letters.x - 26, y: letters.y - 60 },
      size: { width: letters.width + 52, height: letters.height + 120 },
      rotation: 0,
      scale: 1,
    } as ShapeElementProps;
    const board: ArtboardState = { ...german, elements: [card, ...german.elements] };
    const view = viewIn(board, 'de-DE');
    const text = view.elements.find((el) => el.id === name.id) as TextElementProps;
    // The card is under the words, and not under the middle of the box, and
    // the words are judged on its colour.
    const on = (one: ArtboardState, line: TextElementProps) => [...new Set(colorsBehindWords(one, line)?.map(rgbToHex))];
    assert.equal(layerUnder(view, text), null, look.card);
    assert.deepEqual(on(view, text), [look.card], look.card);
    const faint = (one: ArtboardState) => checkCreativeView(viewIn(one, 'de-DE'), 'de-DE').some((issue) => issue.key === `faint:${name.id}`);
    assert.equal(faint(board), false, look.card);
    const again = rebuildCreativeBoard(board, [board, ...project], { seed: 'card', appName: 'Amoura' })!;
    const after = viewIn(again, 'de-DE').elements.find((el) => el.id === name.id) as TextElementProps;
    assert.deepEqual(on(viewIn(again, 'de-DE'), after), [look.card], look.card);
    assert.deepEqual([after.color, after.fillGradient], [text.color, look.german], look.card);
  }
});

test('a white card turned a few degrees over a number still hides it, so Rebuild keeps the number under it', () => {
  const project: ArtboardState[] = ['A', 'B'].map((id) => ({
    id,
    name: id,
    position: { x: 0, y: 0 },
    size: { width: 1290, height: 2796 },
    backgroundColor: '#356348',
    zoom: 1,
    localization: LOCALIZATION,
    elements: [
      {
        id: `dev-${id}`,
        type: 'device',
        deviceType: 'iphone-16-pro',
        name: 'Phone',
        scale: 1,
        rotation: 0,
        position: { x: 24, y: 200 },
        size: { width: 946, height: 1940 },
        screenshotSrc: `asset:${id}`,
      } as DeviceFrameElementProps,
    ],
    localized: { 'de-DE': { [`dev-${id}`]: { screenshotSrc: `asset:${id}-de` } } },
  }));
  const made = { ...buildCreativeBoard('header', 'showcase', readProjectLook(project, 'Daily Notes'), 'test'), localization: LOCALIZATION };
  const [, kept, next] = devicesOf(made).sort((a, b) => a.position.x - b.position.x);
  const name = made.elements.find((el) => el.type === 'text')!;
  const number: TextElementProps = {
    id: 'number',
    type: 'text',
    name: 'Number',
    position: { x: 2130, y: 880 },
    size: { width: 254, height: 140 },
    rotation: 0,
    scale: 1,
    fontFamily: 'Arial',
    fontSize: 35,
    textAlign: 'center',
    content: '24',
    color: '#101010',
  };
  for (const rotation of [0, 5, -5, 15, 90]) {
    const cover = {
      id: 'cover',
      type: 'shape',
      shapeType: 'rectangle',
      name: 'Cover',
      position: { x: 2110, y: 840 },
      size: { width: 300, height: 220 },
      rotation,
      scale: 1,
      fillColor: '#FFFFFF',
      strokeWidth: 0,
      borderRadius: 15,
    } as ShapeElementProps;
    const board: ArtboardState = { ...made, elements: [name, kept, number, cover, next] };
    const again = rebuildCreativeBoard(board, [board, ...project], { seed: 'newseed', appName: 'Daily Notes' })!;
    const order = again.elements.map((el) => el.id);
    assert.ok(order.indexOf('number') < order.indexOf('cover'), `${rotation}: ${order.join(', ')}`);
  }
  // The number turned with a card that fits it closely, and a new number
  // over both: the card hides the words where their turned corners lie,
  // which the square around them would reach past.
  for (const rotation of [10, 15, 20]) {
    const cover = {
      id: 'cover',
      type: 'shape',
      shapeType: 'rectangle',
      name: 'Cover',
      position: { x: 2117, y: 865 },
      size: { width: 280, height: 170 },
      rotation,
      scale: 1,
      fillColor: '#FFFFFF',
      strokeWidth: 0,
      borderRadius: 0,
    } as ShapeElementProps;
    const turned = { ...number, rotation };
    const fresh: TextElementProps = { ...number, id: 'new', name: 'New number', content: '12', color: '#0055FF' };
    const board: ArtboardState = { ...made, elements: [name, kept, turned, cover, next, fresh] };
    const again = rebuildCreativeBoard(board, [board, ...project], { seed: 'newseed', appName: 'Daily Notes' })!;
    const order = again.elements.map((el) => el.id);
    assert.ok(order.indexOf('number') < order.indexOf('cover'), `turned with its card ${rotation}: ${order.join(', ')}`);
  }
});

test('a German title too faint at any colour keeps its own colour and gradient through Rebuild, and so does the base', () => {
  const project = germanShots(1);
  const made = { ...buildCreativeBoard('header', 'wordmark', readProjectLook(project, 'Amoura'), 'faint'), localization: LOCALIZATION };
  const name = made.elements.find((el) => el.type === 'text') as TextElementProps;
  // A dark name that reads on a light ground.
  const start: ArtboardState = {
    ...made,
    backgroundType: 'solid',
    backgroundColor: '#F7EFE6',
    elements: made.elements.map((el) => (el.id === name.id ? ({ ...el, color: '#23181B', fillGradient: undefined } as TextElementProps) : el)),
  };
  const blue = { color1: '#24558D', color2: '#001155', angle: 90 };
  const cases: [string, ArtboardState, string | null][] = [
    ['a German colour at 15%', changedIn(start, 'de-DE', name.id, { color: '#24558D' }, { opacity: 0.15 }), 'de-DE'],
    ['a German gradient at 15%', changedIn(start, 'de-DE', name.id, { fillGradient: blue }, { opacity: 0.15 }), 'de-DE'],
    ['a German gradient at 0%', changedIn(start, 'de-DE', name.id, { fillGradient: blue }, { opacity: 0 }), 'de-DE'],
    ['the base in a gradient at 15%', { ...start, elements: start.elements.map((el) => (el.id === name.id ? ({ ...el, fillGradient: blue, opacity: 0.15 } as TextElementProps) : el)) }, null],
  ];
  for (const [label, board, code] of cases) {
    const paint = (one: ArtboardState) => {
      const text = viewIn(one, code).elements.find((el) => el.id === name.id) as TextElementProps;
      return [text.color, text.fillGradient ?? null, text.opacity];
    };
    const faint = (one: ArtboardState) => checkCreativeView(viewIn(one, code), code).some((issue) => issue.key === `faint:${name.id}`);
    assert.equal(faint(board), true, label);
    const again = rebuildCreativeBoard(board, [board, ...project], { seed: 'faint', appName: 'Amoura' })!;
    assert.deepEqual(paint(again), paint(board), label);
  }
  // A base too faint at any colour stays as it is, and German, which shows
  // the line at full opacity, takes a colour that reads.
  const pale: ArtboardState = {
    ...start,
    elements: start.elements.map((el) => (el.id === name.id ? ({ ...el, color: '#EEEEEE', opacity: 0.15 } as TextElementProps) : el)),
  };
  const full = changedIn(pale, 'de-DE', name.id, { opacity: 1 });
  const faintIn = (one: ArtboardState, code: string | null) => checkCreativeView(viewIn(one, code), code).some((issue) => issue.key === `faint:${name.id}`);
  assert.deepEqual([faintIn(full, null), faintIn(full, 'de-DE')], [true, true]);
  const again = rebuildCreativeBoard(full, [full, ...project], { seed: 'faint', appName: 'Amoura' })!;
  const base = again.elements.find((el) => el.id === name.id) as TextElementProps;
  assert.deepEqual([base.color, base.opacity], ['#EEEEEE', 0.15]);
  assert.equal(faintIn(again, 'de-DE'), false);
  assert.ok(reads(viewIn(again, 'de-DE'), viewIn(again, 'de-DE').elements.find((el) => el.id === name.id) as TextElementProps));
});

test('a name that takes its paint from the base reads after Rebuild where German hides the card it is on', () => {
  const project = germanShots(1);
  const made = { ...buildCreativeBoard('header', 'wordmark', readProjectLook(project, 'Amoura'), 'hide'), localization: LOCALIZATION };
  const name = made.elements.find((el) => el.type === 'text') as TextElementProps;
  const card = {
    id: 'card',
    type: 'shape',
    shapeType: 'rectangle',
    name: 'Card',
    fillColor: '#111111',
    position: { ...name.position },
    size: { ...name.size },
    rotation: 0,
    scale: 1,
  } as ShapeElementProps;
  const base: ArtboardState = {
    ...made,
    backgroundType: 'solid',
    backgroundColor: '#FFFFFF',
    elements: [card, ...made.elements.map((el) => (el.id === name.id ? ({ ...el, color: '#FFFFFF', fillGradient: undefined, fontFamily: 'Arial' } as TextElementProps) : el))],
  };
  const cases: [string, ElementLocaleOverride][] = [
    ['the base colour', { content: 'Los', origin: 'manual' }],
    ['a German colour', { content: 'Los', origin: 'manual', color: '#FFFFFF', detached: ['color'] } as ElementLocaleOverride],
  ];
  for (const [label, german] of cases) {
    const board: ArtboardState = { ...base, localized: { 'de-DE': { [name.id]: german, card: { hidden: true } } } };
    const faint = (one: ArtboardState) => checkCreativeView(viewIn(one, 'de-DE'), 'de-DE').some((issue) => issue.key === `faint:${name.id}`);
    assert.equal(faint(board), true, label);
    const again = rebuildCreativeBoard(board, [board, ...project], { seed: 'hide', appName: 'Amoura' })!;
    assert.equal(faint(again), false, label);
    const shown = viewIn(again, 'de-DE').elements.find((el) => el.id === name.id) as TextElementProps;
    assert.ok(reads(viewIn(again, 'de-DE'), shown), label);
    // The base keeps its white on the card, and laid out again nothing changes.
    assert.equal((again.elements.find((el) => el.id === name.id) as TextElementProps).color, '#FFFFFF', label);
    const twice = rebuildCreativeBoard(again, [again, ...project], { seed: 'hide', appName: 'Amoura' })!;
    assert.deepEqual(twice.localized, again.localized, label);
  }
});

test('a line is judged on the card or the ring its letters lie on, by the check and by Rebuild, and a card shown again is seen', () => {
  const project = germanShots(1);
  const made = { ...buildCreativeBoard('header', 'wordmark', readProjectLook(project, 'Amoura'), 'paint'), localization: LOCALIZATION };
  const name = made.elements.find((el) => el.type === 'text') as TextElementProps;
  const german = (one: ArtboardState) => viewIn(one, 'de-DE').elements.find((el) => el.id === name.id) as TextElementProps;
  const faint = (one: ArtboardState) => checkCreativeView(viewIn(one, 'de-DE'), 'de-DE').some((issue) => issue.key === `faint:${name.id}`);
  const again = (one: ArtboardState) => rebuildCreativeBoard(one, [one, ...project], { seed: 'paint', appName: 'Amoura' })!;
  const shape = (id: string, fields: Partial<ShapeElementProps>) =>
    ({ id, type: 'shape', shapeType: 'rectangle', name: id, fillColor: '#000000', strokeColor: '#000000', strokeWidth: 0, rotation: 0, scale: 1, ...fields }) as ShapeElementProps;

  // A white name on a black card on white. German hides the card, and
  // Rebuild makes the German name black. Shown again, the card is under black
  // words, which the check names and Rebuild puts right.
  const card = shape('card', { position: { ...name.position }, size: { ...name.size } });
  const onCard: ArtboardState = {
    ...made,
    backgroundType: 'solid',
    backgroundColor: '#FFFFFF',
    elements: [card, ...made.elements.map((el) => (el.id === name.id ? ({ ...el, color: '#FFFFFF', fillGradient: undefined, fontFamily: 'Arial' } as TextElementProps) : el))],
  };
  const withGerman = applyLocaleOverride([onCard], { elementId: name.id, locale: 'de-DE', props: { content: 'Los' } });
  assert.ok(!('error' in withGerman));
  const shown = (one: ArtboardState, hidden: boolean) => {
    const next = applyLocaleOverride([one], { elementId: 'card', locale: 'de-DE', props: { hidden } });
    assert.ok(!('error' in next));
    return next.artboards[0];
  };
  const hidden = shown(withGerman.artboards[0], true);
  assert.equal(faint(hidden), true);
  const first = again(hidden);
  assert.deepEqual([faint(first), german(first).color], [false, '#000000']);
  const restored = shown(first, false);
  assert.equal(faint(restored), true, 'black words on the black card shown again');
  const second = again(restored);
  assert.equal(faint(second), false);
  assert.ok(reads(viewIn(second, 'de-DE'), german(second)));
  assert.equal((second.elements.find((el) => el.id === name.id) as TextElementProps).color, '#FFFFFF');

  // A short white German name set left, on white, its letters in the hole of
  // a black ring, on a white card, or on a phone.
  const start: ArtboardState = {
    ...made,
    backgroundType: 'solid',
    backgroundColor: '#FFFFFF',
    elements: made.elements.map((el) => (el.id === name.id ? ({ ...el, color: '#000000', fillGradient: undefined, fontFamily: 'Arial' } as TextElementProps) : el)),
  };
  const go = changedIn(start, 'de-DE', name.id, { content: 'Go' }, { textAlign: 'left' }, { fontSize: 45, fontFamily: 'Arial' }, { color: '#FFFFFF' });
  const letters = boundsOfPart(german(go), wordsArea(german(go)));
  const middle = { x: letters.x + letters.width / 2, y: letters.y + letters.height / 2 };
  // CSS sizes a ring's hole to the farthest corner of its box: 60% of that
  // is about 0.43 of the side of a square one.
  const side = 1.3 * Math.hypot(letters.width, letters.height);
  const ring = shape('ring', {
    shapeType: 'circle',
    innerRadius: 60,
    position: { x: middle.x - side / 2, y: middle.y - side / 2 },
    size: { width: side, height: side },
  });
  const around = { position: { x: letters.x - 60, y: letters.y - 60 }, size: { width: letters.width + 120, height: letters.height + 120 } };
  const whiteCard = shape('white', { fillColor: '#FFFFFF', strokeWidth: 6, ...around });
  for (const [label, layer] of [
    ['in the hole of a black ring', ring],
    ['on a white card', whiteCard],
  ] as const) {
    const board: ArtboardState = { ...go, elements: [layer, ...go.elements] };
    assert.deepEqual([...new Set(colorsBehindWords(viewIn(board, 'de-DE'), german(board))?.map(rgbToHex))], ['#FFFFFF'], label);
    assert.equal(faint(board), true, label);
    const after = again(board);
    assert.equal(faint(after), false, label);
    assert.ok(reads(viewIn(after, 'de-DE'), german(after)), label);
  }
  // What a phone shows under the letters, only a page could tell.
  const phone = { id: 'phone', type: 'device', deviceType: 'iphone-16-pro', name: 'Phone', rotation: 0, scale: 1, screenshotSrc: 'asset:x', ...around } as DeviceFrameElementProps;
  const onPhone: ArtboardState = { ...go, elements: [phone, ...go.elements] };
  assert.equal(colorsBehindWords(viewIn(onPhone, 'de-DE'), german(onPhone)), null);
  assert.equal(faint(onPhone), false);
  assert.equal(german(again(onPhone)).color, '#FFFFFF');
});

test("a name partly on a white card of the user's and partly on a dark ground takes the colour that reads on the most of it, and the check goes on naming it", () => {
  const project = germanShots(1);
  const made = { ...buildCreativeBoard('header', 'wordmark', readProjectLook(project, 'Daily Notes'), 'part'), localization: LOCALIZATION };
  const name = made.elements.find((el) => el.type === 'text') as TextElementProps;
  const inView = (one: ArtboardState, code: string | null) => viewIn(one, code).elements.find((el) => el.id === name.id) as TextElementProps;
  const faint = (one: ArtboardState, code: string | null) => checkCreativeView(viewIn(one, code), code).some((issue) => issue.key === `faint:${name.id}`);
  const again = (one: ArtboardState) => rebuildCreativeBoard(one, [one, ...project], { seed: 'part', appName: 'Daily Notes' })!;
  const on = (one: ArtboardState, code: string | null) => [...new Set(colorsBehindWords(viewIn(one, code), inView(one, code))?.map(rgbToHex))].sort();
  const painted = (color: string): ArtboardState => ({
    ...made,
    backgroundType: 'solid',
    backgroundColor: '#101827',
    elements: made.elements.map((el) => (el.id === name.id ? ({ ...el, color, fillGradient: undefined, fontFamily: 'Arial' } as TextElementProps) : el)),
    localized: { 'de-DE': { [name.id]: { content: 'Notizen', origin: 'manual' } } },
  });
  // A white pill under the end of the English name, past the end of the
  // shorter German one.
  const letters = boundsOfPart(name, wordsArea(inView(painted('#FFFFFF'), null)));
  const pill = {
    id: 'pill',
    type: 'shape',
    shapeType: 'rectangle',
    name: 'Pill',
    fillColor: '#FFFFFF',
    strokeColor: '#FFFFFF',
    strokeWidth: 0,
    rotation: 0,
    scale: 1,
    position: { x: letters.x + letters.width * 0.85, y: letters.y + letters.height * 0.2 },
    size: { width: 240, height: 140 },
  } as ShapeElementProps;
  const withPill = (board: ArtboardState): ArtboardState => ({ ...board, elements: [pill, ...board.elements] });

  // A white name stays white, which reads on the most of it, and the check
  // goes on naming the part on the pill.
  const white = withPill(painted('#FFFFFF'));
  assert.deepEqual(on(white, null), ['#101827', '#FFFFFF']);
  assert.equal(faint(white, null), true);
  const whiteAgain = again(white);
  assert.deepEqual(on(whiteAgain, null), ['#101827', '#FFFFFF'], 'the pill is still under the name');
  assert.equal(inView(whiteAgain, null).color, '#FFFFFF');
  assert.equal(faint(whiteAgain, null), true);
  assert.equal(faint(whiteAgain, 'de-DE'), false);

  // A name painted the ground's colour, which reads only on the pill, turns
  // white: in English the check still names the part on the pill, and the
  // German name, clear of it, reads.
  const navy = withPill(painted('#101827'));
  assert.equal(faint(navy, 'de-DE'), true);
  const navyAgain = again(navy);
  assert.equal(inView(navyAgain, null).color, '#FFFFFF');
  assert.ok(readsOn(viewIn(navyAgain, null), inView(navyAgain, null)) > readsOn(viewIn(navy, null), inView(navy, null)));
  assert.equal(faint(navyAgain, null), true);
  assert.deepEqual([faint(navyAgain, 'de-DE'), inView(navyAgain, 'de-DE').color], [false, '#FFFFFF']);

  // A navy name with a white outline reads by its outline where the pill
  // isn't, as much as any colour would, so it keeps its paint.
  const outlined = withPill({
    ...painted('#101827'),
    elements: painted('#101827').elements.map((el) => (el.id === name.id ? ({ ...el, outlineColor: '#FFFFFF', outlineWidth: 6 } as TextElementProps) : el)),
  });
  assert.equal(faint(outlined, null), true);
  assert.equal(inView(again(outlined), null).color, '#101827');

  // German's own navy, on the pill under its end and on the ground, gives way
  // to the white that reads on the most of it.
  const germanLetters = boundsOfPart(inView(white, 'de-DE'), wordsArea(inView(white, 'de-DE')));
  const germanPill = { ...pill, position: { x: germanLetters.x + germanLetters.width * 0.8, y: germanLetters.y + germanLetters.height * 0.2 } };
  const ownNavy = changedIn({ ...painted('#FFFFFF'), elements: [germanPill, ...painted('#FFFFFF').elements] }, 'de-DE', name.id, { color: '#101827' });
  assert.equal(faint(ownNavy, 'de-DE'), true);
  assert.equal(inView(again(ownNavy), 'de-DE').color, '#FFFFFF');

  // German takes the base's white and moves a white card, far off in the
  // base, under all of its name. The base reads on as much as any colour
  // would with the pill under it, so German takes the black that reads on
  // the card.
  const card = { ...pill, id: 'card', name: 'Card', position: { x: 40, y: 40 }, size: { width: 100, height: 100 } } as ShapeElementProps;
  const cardUnder = { position: { x: germanLetters.x - 40, y: germanLetters.y - 40 }, size: { width: germanLetters.width + 80, height: germanLetters.height + 80 } };
  const moved = changedIn(withPill({ ...painted('#FFFFFF'), elements: [card, ...painted('#FFFFFF').elements] }), 'de-DE', 'card', cardUnder);
  assert.deepEqual(on(moved, 'de-DE'), ['#FFFFFF']);
  const movedAgain = again(moved);
  assert.deepEqual([inView(movedAgain, null).color, faint(movedAgain, null)], ['#FFFFFF', true]);
  assert.deepEqual([inView(movedAgain, 'de-DE').color, faint(movedAgain, 'de-DE')], ['#000000', false]);
});

test("a headline or the line under it pasted where a header's name was stays the user's, words and translation, through Rebuild and an older build's copy", () => {
  const project = germanShots(2);
  const look = readProjectLook(project, 'Daily Notes');
  // Search art whose headline says what the app does.
  const copy: TextElementProps = {
    id: 'copy',
    type: 'text',
    name: 'Headline',
    content: 'Write it down',
    position: { x: 0, y: 0 },
    size: { width: 1000, height: 200 },
    rotation: 0,
    scale: 1,
    fontFamily: 'Arial',
    fontSize: 60,
    textAlign: 'center',
    color: '#FFFFFF',
  };
  // And the line under it.
  const under: TextElementProps = { ...copy, id: 'under', name: 'Subheadline', content: 'Keep all your thoughts in one place', fontSize: 30 };
  const search = {
    ...buildCreativeBoard('search', 'headline-phone', { ...look, headline: { element: copy, overrides: {} }, subhead: { element: under, overrides: {} } }, 'find'),
    localization: LOCALIZATION,
  };
  const headline = search.elements.find((el) => el.type === 'text' && el.name === 'Headline') as TextElementProps;
  const line = search.elements.find((el) => el.type === 'text' && el.name === 'Subheadline') as TextElementProps;
  assert.equal(oneLine(headline.content), 'Write it down');
  assert.equal(oneLine(line.content), 'Keep all your thoughts in one place');
  let worded: ArtboardState[] = [search];
  for (const [id, content] of [[headline.id, 'Schreib es auf'], [line.id, 'Alles an einem Ort']]) {
    const one = applyLocaleOverride(worded, { elementId: id, locale: 'de-DE', props: { content } });
    assert.ok(!('error' in one));
    worded = one.artboards;
  }
  // The reported cases: the line pasted alone, and with the headline.
  const pastes: [string, string[], string[]][] = [
    ['the headline', [headline.id], ['Write it down', 'Schreib es auf']],
    ['the line', [line.id], ['Keep all your thoughts in one place', 'Alles an einem Ort']],
    ['both', [headline.id, line.id], ['Write it down', 'Schreib es auf', 'Keep all your thoughts in one place', 'Alles an einem Ort']],
  ];
  // A copy of an artboard an older build made: every layer has a new id.
  const older = (board: ArtboardState): ArtboardState => {
    const ids = new Map(board.elements.map((el, at) => [el.id, `old_${at}`]));
    return {
      ...board,
      id: `${board.id}-older`,
      elements: board.elements.map((el) => ({ ...el, id: ids.get(el.id)! })),
      localized: Object.fromEntries(
        Object.entries(board.localized ?? {}).map(([code, layers]) => [code, Object.fromEntries(Object.entries(layers ?? {}).map(([id, ov]) => [ids.get(id) ?? id, ov]))])
      ),
    };
  };
  const words = (board: ArtboardState, code: string | null) =>
    viewIn(board, code)
      .elements.filter((el): el is TextElementProps => el.type === 'text')
      .map((el) => oneLine(el.content));
  for (const style of ['wordmark', 'name-phone', 'showcase']) {
    const made = { ...buildCreativeBoard('header', style, look, 'mark'), localization: LOCALIZATION };
    const name = made.elements.find((el) => el.type === 'text' && el.name === 'App name')!;
    for (const [what, ids, [english, german, englishLine, germanLine]] of pastes) {
      let minted = 0;
      const pasted = placeElements(removeElements(made, [name.id]), pickElements(worded[0], ids)!, {
        baseLocale: 'en-US',
        locales: new Set(['de-DE', 'ja']),
        offset: { x: 0, y: 0 },
        newId: () => `el_pasted_${minted++}`,
      }).board;
      for (const board of [pasted, older(pasted)]) {
        const where = `${style}, ${what}${board === pasted ? '' : ', an older copy'}`;
        // Each pasted line's words, English and German.
        const kept = (one: ArtboardState) => [
          words(one, null).includes(english) && words(one, 'de-DE').includes(german),
          !englishLine || (words(one, null).includes(englishLine) && words(one, 'de-DE').includes(germanLine)),
        ];
        assert.deepEqual(kept(board), [true, true], where);
        const again = rebuildCreativeBoard(board, [board, ...project], { seed: 'mark', appName: 'Daily Notes' });
        if (!again) {
          // Nothing of the design is left to lay out again.
          assert.equal(canRebuildCreativeBoard(board), false, where);
          continue;
        }
        assert.deepEqual(kept(again), [true, true], `${where}: ${words(again, null).join(' | ')} / ${words(again, 'de-DE').join(' | ')}`);
      }
    }
  }
  // Search art with two screens an older build copied, and a line of the
  // user's called what a name is: the design has no name, so the line stays.
  const two = { ...buildCreativeBoard('search', 'two-phones', { ...look, headline: { element: copy, overrides: {} } }, 'two'), localization: LOCALIZATION };
  const mine: TextElementProps = {
    id: 'mine',
    type: 'text',
    name: 'App name',
    content: 'Daily Notes Pro',
    position: { x: 40, y: 40 },
    size: { width: 600, height: 120 },
    rotation: 0,
    scale: 1,
    fontFamily: 'Arial',
    fontSize: 30,
    textAlign: 'left',
    color: '#FFFFFF',
  };
  const copiedTwo = older({ ...two, elements: [...two.elements, mine] });
  const rebuilt = rebuildCreativeBoard(copiedTwo, [copiedTwo, ...project], { seed: 'two', appName: 'Daily Notes' })!;
  assert.ok(words(rebuilt, null).includes('Daily Notes Pro'), words(rebuilt, null).join(' | '));
});

test('what the letters of a line lie on: the ground, a card through its opacity and its outline, a turned card, a picture no check can see, and no line or dot too thin to hide them', () => {
  const words: TextElementProps = {
    id: 't',
    type: 'text',
    name: 'Line',
    content: 'Hello',
    position: { x: 800, y: 400 },
    size: { width: 400, height: 200 },
    rotation: 0,
    scale: 1,
    fontFamily: 'Arial',
    fontSize: 30,
    textAlign: 'center',
    color: '#000000',
  };
  const letters = boundsOfPart(words, wordsArea(words));
  const middle = { x: letters.x + letters.width / 2, y: letters.y + letters.height / 2 };
  const card = (fields: Partial<ShapeElementProps>) =>
    ({
      id: 'card',
      type: 'shape',
      shapeType: 'rectangle',
      name: 'Card',
      fillColor: '#000000',
      strokeColor: '#000000',
      strokeWidth: 0,
      position: { x: letters.x - 10, y: letters.y - 10 },
      size: { width: letters.width + 20, height: letters.height + 20 },
      rotation: 0,
      scale: 1,
      ...fields,
    }) as ShapeElementProps;
  const behind = (...layers: ArtboardElement[]) =>
    colorsBehindWords({ size: { width: 2000, height: 1000 }, backgroundType: 'solid', backgroundColor: '#FFFFFF', elements: [...layers, words] }, words);
  const on = (...layers: ArtboardElement[]) => [...new Set(behind(...layers)?.map(rgbToHex) ?? ['none'])].sort();
  assert.deepEqual(on(), ['#FFFFFF']);
  assert.deepEqual(on(card({})), ['#000000']);
  // Half see-through, by its fill or by the layer: grey over white.
  for (const half of [{ fillOpacity: 0.5 }, { opacity: 0.5 }]) {
    const greys = behind(card(half))!.map((color) => Math.round(color.r));
    assert.ok(greys.every((grey) => grey === 127 || grey === 128), JSON.stringify([half, greys]));
  }
  // A clear card with an outline: one wider than the card is all outline,
  // and a thin one around the words leaves them on the ground.
  assert.deepEqual(on(card({ fillColor: 'transparent', strokeColor: '#FF0000', strokeWidth: 2000 })), ['#FF0000']);
  assert.deepEqual(on(card({ fillColor: 'transparent', strokeColor: '#FF0000', strokeWidth: 2 })), ['#FFFFFF']);
  // An outline running down through the letters: a thin one, as thin as a
  // stroke of them, hides nothing wherever it runs, and one half a letter
  // wide does. The type is drawn at 100px, so the outline has to be over
  // 20px. Every 2px across the words, so one runs over each point read.
  const through = (strokeWidth: number, x: number) =>
    card({ fillColor: 'transparent', strokeColor: '#FF0000', strokeWidth, position: { x: x - strokeWidth / 2, y: letters.y - 10 } });
  const across = Array.from({ length: Math.ceil(letters.width / 2) }, (_, step) => letters.x + step * 2);
  assert.deepEqual(across.filter((x) => on(through(6, x)).join() !== '#FFFFFF'), []);
  assert.deepEqual(on(through(50, middle.x)), ['#FF0000', '#FFFFFF']);
  // So does a dot under the words: a small one hides nothing wherever it is,
  // 2px apart across and 8px down, closer than its 6px reach to every point.
  const dot = (size: number, x = middle.x, y = middle.y) =>
    card({ shapeType: 'circle', position: { x: x - size / 2, y: y - size / 2 }, size: { width: size, height: size } });
  const spots = across.flatMap((x) => Array.from({ length: Math.ceil(letters.height / 8) }, (_, step) => [x, letters.y + step * 8]));
  assert.deepEqual(spots.filter(([x, y]) => on(dot(12, x, y)).join() !== '#FFFFFF'), []);
  assert.deepEqual(on(dot(60)), ['#000000', '#FFFFFF']);
  // A card as wide as a letter under a long line, between the points a short
  // word is read at (a tenth, three tenths and so on across it), is found.
  const long = { ...words, content: 'Hello there, world', size: { width: 1400, height: 200 } };
  const line = boundsOfPart(long, wordsArea(long));
  assert.ok(line.width > 800, `${line.width}`);
  const between = card({ position: { x: line.x + line.width * 0.6 - 50, y: line.y - 10 }, size: { width: 100, height: line.height + 20 } });
  const onLong = colorsBehindWords({ size: { width: 2000, height: 1000 }, backgroundType: 'solid', backgroundColor: '#FFFFFF', elements: [between, long] }, long);
  assert.deepEqual([...new Set(onLong?.map(rgbToHex))].sort(), ['#000000', '#FFFFFF']);
  // A card as tall as the words are wide covers them only when turned on its side.
  const upright = card({
    position: { x: middle.x - (letters.height + 20) / 2, y: middle.y - (letters.width + 20) / 2 },
    size: { width: letters.height + 20, height: letters.width + 20 },
  });
  assert.deepEqual(on(upright), ['#000000', '#FFFFFF']);
  assert.deepEqual(on({ ...upright, rotation: 90 }), ['#000000']);
  // A picture under the words: only a page could tell.
  const picture = { id: 'picture', type: 'image', name: 'Picture', imageSrc: 'asset:x', position: card({}).position, size: card({}).size, rotation: 0, scale: 1 } as ArtboardElement;
  assert.deepEqual(on(picture), ['none']);
  // A card under the words lets nothing under it count.
  assert.deepEqual(on(picture, card({})), ['#000000']);
});
