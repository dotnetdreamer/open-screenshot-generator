// Elements moving from one project to another.
//
// Pure functions over artboards, so the same transfer serves every way it is
// asked for (dropped on a tab, Move to and Copy to in the canvas menu, a drop
// on another tab's canvas, a paste from the clipboard) and can be tested
// without a browser.
//
// Three things make this more than copying elements over:
//
//   - translations travel with the element, because a move or a paste that
//     left the German behind would lose work. Only the languages the target
//     project has come along, because an override for a language the project
//     lacks is one nothing would ever show.
//   - the base language is the target's. An element holds its project's BASE
//     language and every other language is an override on top, so an element
//     from an English project arriving in a German one is rebuilt with the
//     German as its base and the English as an override (rebaseLanguages).
//   - groups stay groups. Members that move together get one new group id
//     between them, so they arrive grouped and cannot merge with a group the
//     target already has. A member that travels without the rest arrives as a
//     layer of its own.
//
// Media needs nothing: elements carry `asset:<id>` and `mediaId`, and the media
// table is shared by every project.

import type {
  ArtboardElement,
  ArtboardState,
  BoardDeviceSet,
  DeviceFrameElementProps,
  DeviceSetShot,
  ElementLocaleOverride,
  LocaleEntry,
  Point,
  Size,
  TextElementProps,
} from '@/types/artboard';
import { copiedLayerIds, newDesignSeed, PART } from '@/lib/creative/designIds';
import { sameScreenShape } from '@/lib/deviceRegistry';
import { unionBounds } from '@/lib/elementGeometry';
import { hash32 } from '@/lib/i18n/hash';
import {
  dropElementOverrides,
  getLocalization,
  getProjectLocales,
  isOverrideEmpty,
  overrideSourceKey,
  overrideSourceValue,
} from '@/lib/i18n/localization';
import { acceptsKey, ALWAYS_LOCAL_KEYS, isDetachableKey, MEDIA_DETAILS, resolveElementForLocale, withLanguageMedia } from '@/lib/i18n/project';
import { DEFAULT_BASE_LOCALE } from '@/lib/i18n/locales';
import { sameContent } from '@/lib/projectCanvas';

/** Translations, locale first, then element id. */
type LocalizedMap = Record<string, Record<string, ElementLocaleOverride>>;

export interface ElementTransfer {
  /** Deep copies, in the source artboard's stacking order. */
  elements: ArtboardElement[];
  /** Their translations, locale then the ORIGINAL element id. */
  localized: LocalizedMap;
  sourceArtboardId: string;
  /** The source artboard's size, to place the set proportionally on another size. */
  sourceSize: Size;
  /** The source project's base language. Absent when it has no languages set up. */
  baseLocale?: string;
  /** The source project's other languages, with the font and fit settings they draw with there. */
  locales?: LocaleEntry[];
}

/** A project's base language, or undefined for a project with no languages set up. */
export function baseLocaleOf(boards: readonly ArtboardState[]): string | undefined {
  const localization = getLocalization(boards as ArtboardState[]);
  return localization ? localization.baseLocale || DEFAULT_BASE_LOCALE : undefined;
}

/** The elements `ids` names on `board`, copied, with their translations. Null when none are there. */
export function pickElements(board: ArtboardState, ids: readonly string[]): ElementTransfer | null {
  const wanted = new Set(ids);
  const elements = board.elements.filter((element) => wanted.has(element.id));
  if (elements.length === 0) return null;
  const localized: LocalizedMap = {};
  for (const [locale, overrides] of Object.entries(board.localized ?? {})) {
    for (const element of elements) {
      const override = overrides?.[element.id];
      if (!override) continue;
      (localized[locale] ??= {})[element.id] = JSON.parse(JSON.stringify(override));
    }
  }
  return {
    elements: JSON.parse(JSON.stringify(elements)),
    localized,
    sourceArtboardId: board.id,
    sourceSize: { width: board.size.width, height: board.size.height },
    baseLocale: baseLocaleOf([board]),
    locales: getProjectLocales([board]),
  };
}

/** The board without the elements, and without their translations. */
export function removeElements(board: ArtboardState, ids: readonly string[]): ArtboardState {
  const doomed = new Set(ids);
  const kept = board.elements.filter((element) => !doomed.has(element.id));
  if (kept.length === board.elements.length) return board;
  return dropElementOverrides({ ...board, elements: kept }, [...doomed]);
}

/**
 * Whether `board` still has the layers `picked` took from it, as they were
 * then: the same elements, with the same translations, none of them gone. A
 * move takes layers out of their project only then, so one edited while its
 * copy was written stays where it is rather than going with a copy that
 * lacks the edit.
 */
export function stillHolds(board: ArtboardState, picked: ElementTransfer): boolean {
  const now = pickElements(board, picked.elements.map((element) => element.id));
  return !!now && sameContent(now.elements, picked.elements) && sameContent(now.localized, picked.localized);
}

/**
 * Pick layers, or an artboard, again until the faces their text is measured
 * in are on the page. `waitFor` answers null when they are, or a promise that
 * settles once they have loaded or been given up on (whenFacesLoaded).
 *
 * What a pick needs can change while it waits: an edit, or one of its
 * project's languages set to draw in a face of its own, which changes no layer
 * at all. So after each wait it is picked again and its faces asked about
 * again, a few times at most, and a set of faces already waited for is not
 * waited for twice: still missing, it could not load. `waited` holds those
 * sets, and passed on to the next call, it keeps that one from waiting again
 * for faces this one gave up on. `pickAgain` answers null when what was
 * picked is gone, and undefined when it cannot have changed (its tab is
 * asleep).
 */
export async function pickWithFacesIn<T>(
  first: T,
  pickAgain: () => T | null | undefined,
  facesOf: (picked: T) => TextFace[],
  waitFor: (faces: readonly TextFace[]) => Promise<void> | null,
  waited: Set<string> = new Set()
): Promise<T | null> {
  let picked = first;
  for (let round = 0; round < 3; round += 1) {
    const faces = facesOf(picked);
    const key = faces
      .map((face) => `${face.font}\n${face.text}`)
      .sort()
      .join('\n\n');
    if (waited.has(key)) break;
    const loading = waitFor(faces);
    if (!loading) break;
    waited.add(key);
    await loading;
    const now = pickAgain();
    if (now === null) return null;
    if (now !== undefined) picked = now;
  }
  return picked;
}

function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === undefined || b === undefined || a === null || b === null) return false;
  return typeof a === 'object' && typeof b === 'object' && JSON.stringify(a) === JSON.stringify(b);
}

const copyOf = <T,>(value: T): T => (value && typeof value === 'object' ? JSON.parse(JSON.stringify(value)) : value);

/** The face and size the canvas picks for a language on its own (resolveElementForLocale). */
const DERIVED_KEYS = new Set(['fontFamily', 'fontSize']);

/**
 * What one language needs on top of `base` to draw `view`: its own words and
 * pictures, and every other property it draws differently, pulled apart for
 * it. `own` is what the language said for itself; absent, it is the old base
 * language, whose words are all its own. `entry` is the language's settings
 * in the project the elements go to, which decide the face it picks there.
 */
function overrideAgainst(
  base: ArtboardElement,
  view: ArtboardElement,
  own: ElementLocaleOverride | undefined,
  entry: LocaleEntry | undefined
): ElementLocaleOverride {
  const override: ElementLocaleOverride = {};
  const values = override as unknown as Record<string, unknown>;
  const viewValues = view as unknown as Record<string, unknown>;
  const baseValues = base as unknown as Record<string, unknown>;
  const ownValues = own as unknown as Record<string, unknown> | undefined;

  for (const key of ALWAYS_LOCAL_KEYS) {
    if (!acceptsKey(base, key)) continue;
    // Not translated there: it shows the new base's, like any untranslated element.
    if (own && ownValues?.[key] === undefined) continue;
    const value = viewValues[key];
    if (value === undefined && baseValues[key] === undefined) continue;
    // An empty string is how a language says it has none (unprojectArtboards).
    values[key] = value ?? '';
  }

  // The face goes before the size it is fitted at, and both after what they are picked from.
  const after = (key: string) => (key === 'fontFamily' ? 1 : key === 'fontSize' ? 2 : 0);
  const keys = [...new Set([...Object.keys(viewValues), ...Object.keys(baseValues)])].sort((a, b) => after(a) - after(b));
  // What describes a picture or a recording the language shows from the base,
  // its size and length, describes the new base's now where the new base
  // shows another one, unless the language set it itself, such as a trim.
  // Held, it would describe media it no longer shows: an English clip's
  // length on the German one. Where the new base shows the same one, the
  // language keeps all it showed it with, its trim and its sound included.
  const fromBase = new Set(
    (Object.entries(MEDIA_DETAILS) as [keyof typeof MEDIA_DETAILS, readonly string[]][]).flatMap(([media, details]) =>
      acceptsKey(base, media) && values[media] === undefined && mediaShown(view, media) !== mediaShown(base, media) ? details : []
    )
  );
  for (const key of keys) {
    if (!isDetachableKey(key)) continue;
    if (fromBase.has(key) && !own?.detached?.includes(key)) continue;
    // What the language pulled apart itself stays its own, even where it now
    // matches the base.
    if (!own?.detached?.includes(key)) {
      if (DERIVED_KEYS.has(key)) {
        // Picked by the canvas, so left to the target where it picks the same
        // face and size, and goes on picking. Words that are the base's keep the
        // base face, and the base words change with the base language.
        const drawn = resolveElementForLocale(base, override, entry) as unknown as Record<string, unknown>;
        if (sameValue(drawn[key], viewValues[key])) continue;
      } else if (sameValue(viewValues[key], baseValues[key])) continue;
    }
    (override.detached ??= []).push(key);
    // A property it had no value for is stored as null, unset, so it keeps
    // drawing the default rather than whatever the new base sets.
    values[key] = viewValues[key] === undefined ? null : copyOf(viewValues[key]);
  }

  // A screenshot or recording of its own holds what describes it, the size
  // and length matching the new base's included, so a later change to the
  // base's never redescribes it (withLanguageMedia).
  for (const [media, details] of Object.entries(MEDIA_DETAILS)) {
    if (values[media] === undefined) continue;
    for (const key of details) {
      if (override.detached?.includes(key)) continue;
      (override.detached ??= []).push(key);
      values[key] = viewValues[key] === undefined ? null : copyOf(viewValues[key]);
    }
  }
  return override;
}

/**
 * Elements written in one base language, rewritten in another's.
 *
 * Every language looks the way it did. Each element becomes what the source
 * drew in the target's base language, the face and size the canvas picked for
 * that language included, because a base language picks none for itself. Each
 * of the target's other languages that had something of its own for the
 * element, the source's base among them, gets an override that says where it
 * differs from that.
 *
 * A language with nothing of its own for the element follows the new base,
 * words and look, the way any untranslated element of that project does. So
 * does a language the source never had.
 *
 * A hidden-in-this-language flag on the language that becomes the base cannot
 * cross: a base element has no such flag, so it shows. A mark saying words are
 * up to date crosses only where it still holds (sourceMark). A project with no
 * languages set up: nothing changes. The same base language: nothing changes
 * but where the target's settings for a language would pick another face or
 * size for it (keptPicks).
 */
export function rebaseLanguages(
  elements: ArtboardElement[],
  localized: LocalizedMap,
  source: { baseLocale?: string; locales?: readonly LocaleEntry[] },
  target: { baseLocale?: string; locales: ReadonlySet<string>; entries?: readonly LocaleEntry[] }
): { elements: ArtboardElement[]; localized: LocalizedMap } {
  const from = source.baseLocale;
  const to = target.baseLocale;
  const entryOf = (code: string) => source.locales?.find((entry) => entry.code === code);
  // What a language picks is up to the project it is in: the source's
  // settings say how it looked, the target's how it will look. A language
  // with no settings there has the ones every language starts with.
  const targetEntryOf = (code: string): LocaleEntry => target.entries?.find((entry) => entry.code === code) ?? { code };
  if (!from || !to || from === to) {
    const kept: LocalizedMap = {};
    for (const [locale, overrides] of Object.entries(localized)) {
      if (!target.locales.has(locale)) continue;
      // Without the source's settings there is nothing to tell how it looked.
      if (!from || !to || !source.locales) {
        kept[locale] = overrides;
        continue;
      }
      kept[locale] = Object.fromEntries(
        Object.entries(overrides).map(([id, own]) => {
          const element = elements.find((one) => one.id === id);
          return [id, element ? keptPicks(element, own, entryOf(locale), targetEntryOf(locale)) : own];
        })
      );
    }
    return { elements, localized: kept };
  }

  const out: LocalizedMap = {};
  const rebased = elements.map((element) => {
    const asBase = localized[to]?.[element.id];
    const base = asBase
      ? copyOf(resolveElementForLocale(element, { ...asBase, hidden: undefined }, entryOf(to)))
      : element;

    for (const locale of target.locales) {
      if (locale === to) continue;
      const own = locale === from ? undefined : localized[locale]?.[element.id];
      if (locale !== from && isOverrideEmpty(own)) continue;
      const view = own ? resolveElementForLocale(element, own, entryOf(locale)) : element;
      const against = overrideAgainst(base, view, own, targetEntryOf(locale));
      const override = keptMedia(base, view, against, own);
      if (own?.hidden) override.hidden = true;
      if (isOverrideEmpty(override)) continue;
      // The source's base text was written by a person, so "Update
      // translations" must never replace it with a machine's.
      if (locale === from) override.origin = 'manual';
      else if (own?.origin) override.origin = own.origin;
      // A picture or a recording a language shows as a copy of the base it
      // was made from is marked one, the way words shown untranslated are, so
      // it never counts as the language's own (screensOn): one kept here from
      // the old base (keptMedia), and one marked a copy already, as that one
      // is when it is copied on again.
      const key = overrideSourceKey(base, override);
      const value = key ? (override as unknown as Record<string, unknown>)[key] : undefined;
      const ownMedia = key === 'screenshotSrc' || key === 'imageSrc' || key === 'mediaId';
      const had = key ? (own as unknown as Record<string, unknown> | undefined)?.[key] : undefined;
      const copied =
        ownMedia &&
        typeof value === 'string' &&
        locale !== from &&
        (override !== against || (had === value && own?.sourceHash === hash32(value)));
      let mark = copied ? hash32(value as string) : sourceMark(element, base, override, own, asBase);
      // The old base's own picture or recording is its own, even where the new
      // base shows the same one, so it never gets the mark of a copy: Rebuild
      // picks its screens in the order it did when it was the base.
      if (locale === from && ownMedia && typeof value === 'string' && mark === hash32(value)) mark = undefined;
      if (mark) override.sourceHash = mark;
      (out[locale] ??= {})[element.id] = override;
    }
    return base;
  });
  return { elements: rebased, localized: out };
}

/**
 * The picture or the recording an element shows: its screenshot, or its
 * stored recording, else the file a clip with none plays from (videoSrc).
 * Undefined for none.
 */
function mediaShown(el: ArtboardElement, media: keyof typeof MEDIA_DETAILS): string | undefined {
  const values = el as unknown as Record<string, unknown>;
  if (media === 'screenshotSrc') return typeof values.screenshotSrc === 'string' && values.screenshotSrc ? values.screenshotSrc : undefined;
  if (typeof values.mediaId === 'string' && values.mediaId) return `media:${values.mediaId}`;
  return typeof values.videoSrc === 'string' && values.videoSrc ? `file:${values.videoSrc}` : undefined;
}

/**
 * What a language can set about the picture or the recording it shows that
 * holds it to that one: what describes it, such as a trim, and for a
 * recording how loud it plays. A volume set for one clip is how that clip is
 * heard, so a language that set one keeps its clip, and its sound with it,
 * where the new base shows another.
 */
const SET_FOR_MEDIA: Readonly<Record<keyof typeof MEDIA_DETAILS, readonly string[]>> = {
  screenshotSrc: MEDIA_DETAILS.screenshotSrc,
  mediaId: [...MEDIA_DETAILS.mediaId, 'volume'],
};

/**
 * A screen a language keeps a frame of its own for, that the new base's
 * picture or recording would not fit, keeps the one it showed in it, and what
 * describes it: an iPhone in a language whose new base shows an iPad keeps
 * its iPhone screenshot, or its iPhone recording with that clip's length. So
 * does a language that set something about the media itself, such as the end
 * of a recording's trim, where the new base shows another picture or
 * recording, in a phone or in a video layer of its own: it keeps the clip it
 * trimmed with the whole trim it showed, never a trim of another clip, and
 * one it set the volume of with its sound as it was heard (SET_FOR_MEDIA). So
 * does the old base, all of whose media is its own, the file a clip plays
 * from included. A language with media of its own has it already.
 */
function keptMedia(
  base: ArtboardElement,
  view: ArtboardElement,
  override: ElementLocaleOverride,
  own: ElementLocaleOverride | undefined
): ElementLocaleOverride {
  if (base.type !== view.type) return override;
  type Frame = Pick<DeviceFrameElementProps, 'deviceType' | 'customFrameSrc'>;
  const framed = base.type === 'device' || base.type === 'video-device';
  const otherShape = framed && !sameScreenShape(view as Frame, base as Frame);
  const values = view as unknown as Record<string, unknown>;
  let kept = override;
  for (const media of Object.keys(MEDIA_DETAILS) as (keyof typeof MEDIA_DETAILS)[]) {
    if (!acceptsKey(base, media) || (override as unknown as Record<string, unknown>)[media] !== undefined) continue;
    // Without an override of its own, the language was the old base.
    const setItself = !own || SET_FOR_MEDIA[media].some((key) => own.detached?.includes(key));
    const another = mediaShown(view, media) !== mediaShown(base, media);
    if (!otherShape && !(setItself && another)) continue;
    kept = withLanguageMedia(kept, media, (values[media] as string | undefined) ?? '', values);
  }
  return kept;
}

/**
 * The mark saying a language's words are up to date, for words moving onto a
 * new base language. Words that were up to date with the old base, or were
 * the old base, are up to date with the new one when its words were up to
 * date with the old base too, or are the same. Words that were behind stay
 * behind, so Update translations still picks them up, and words up to date
 * with an old base that the new one was behind become behind. Where nothing
 * says what the words or the new base were made from, they get no mark.
 *
 * A mark that is the hash of the words themselves says they are a copy of
 * the base they were made from, which Rebuild reads as the app's name shown
 * untranslated, to follow the name when it changes. Words that are not the
 * new base's words are no copy of it, so words behind get a mark that is
 * neither theirs nor the new base's.
 */
function sourceMark(
  element: ArtboardElement,
  base: ArtboardElement,
  override: ElementLocaleOverride,
  own: ElementLocaleOverride | undefined,
  asBase: ElementLocaleOverride | undefined
): string | undefined {
  const was = overrideSourceValue(element, override);
  const now = overrideSourceValue(base, override);
  if (was === undefined || now === undefined) return undefined;
  const upToDate = (ov: ElementLocaleOverride | undefined) => !!ov?.sourceHash && ov.sourceHash === hash32(was);
  const mark = (() => {
    // Without an override of its own, the language was the old base.
    if ((!own || upToDate(own)) && (now === was || upToDate(asBase))) return hash32(now);
    if (own && !upToDate(own)) return own.sourceHash;
    // Made from the old base, which the new base says was not what it was made from.
    return asBase?.sourceHash ? hash32(was) : undefined;
  })();
  const words = overrideSourceKey(base, override) === 'content' ? override.content : undefined;
  if (mark && words !== undefined && words !== now && mark === hash32(words)) return behindMark(words, now);
  return mark;
}

/** A mark saying `words` are behind `base` that is the hash of neither. */
function behindMark(words: string, base: string): string {
  for (let salt = 0; ; salt++) {
    const mark = hash32(`${words}\u0000${base}\u0000${salt}`);
    if (mark !== hash32(words) && mark !== hash32(base)) return mark;
  }
}

/**
 * A language's override for an element moving to a project with the same base
 * language, with the face and size the canvas picked for the language there
 * kept wherever this project's settings for it would pick others. A project
 * that sets Japanese in Arial and one that lets the app pick its face draw
 * the same words differently.
 */
function keptPicks(
  element: ArtboardElement,
  own: ElementLocaleOverride,
  from: LocaleEntry | undefined,
  to: LocaleEntry
): ElementLocaleOverride {
  if (element.type !== 'text' || isOverrideEmpty(own)) return own;
  const drawn = resolveElementForLocale(element, own, from) as unknown as Record<string, unknown>;
  let next = own;
  // The face first, since the size is fitted in it.
  for (const key of DERIVED_KEYS) {
    if (next.detached?.includes(key)) continue;
    const there = resolveElementForLocale(element, next, to) as unknown as Record<string, unknown>;
    if (sameValue(drawn[key], there[key])) continue;
    next = {
      ...next,
      detached: [...(next.detached ?? []), key],
      [key]: drawn[key] === undefined ? null : copyOf(drawn[key]),
    } as ElementLocaleOverride;
  }
  return next;
}

/** A face text is drawn in, and what is drawn in it. */
export interface TextFace {
  /** The CSS font shorthand, the way `document.fonts` takes it. */
  font: string;
  family: string;
  /** Every character drawn in it, which picks the parts of a split webfont it needs. */
  text: string;
}

/**
 * The faces the text of `elements` is drawn in: in the language they are
 * written in, and in each language that has words of its own for them, where
 * the face can be another one (picked there, or the one the language uses for
 * its script). rebaseLanguages measures text in these faces, so they have to
 * be on the page before it runs (transferFonts.ts).
 */
export function textFacesOf(
  elements: readonly ArtboardElement[],
  localized: Readonly<LocalizedMap> | undefined,
  locales: readonly LocaleEntry[] = []
): TextFace[] {
  const faces = new Map<string, { family: string; chars: Set<string> }>();
  const take = (element: ArtboardElement) => {
    if (element.type !== 'text') return;
    const { fontFamily, fontStyle, fontWeight, content } = element as TextElementProps;
    if (!content) return;
    // The canvas measures an element with no face in Arial (textFit.ts).
    const family = fontFamily || 'Arial';
    // Quoted, unless it is a list of families already.
    const css = family.includes(',') ? family : `"${family.replace(/"/g, '')}"`;
    const font = `${fontStyle || 'normal'} ${fontWeight || 'normal'} 16px ${css}`;
    const face = faces.get(font) ?? { family, chars: new Set<string>() };
    for (const char of content) face.chars.add(char);
    faces.set(font, face);
  };
  for (const element of elements) {
    take(element);
    for (const [code, overrides] of Object.entries(localized ?? {})) {
      const override = overrides?.[element.id];
      if (!override) continue;
      const entry = locales.find((candidate) => candidate.code === code);
      take(resolveElementForLocale(element, override, entry, { fit: false }));
    }
  }
  return [...faces].map(([font, face]) => ({ font, family: face.family, text: [...face.chars].join('') }));
}

export interface PlaceOptions {
  /**
   * Where the middle of the set lands, in the target artboard's pixels. Absent:
   * the same place relative to the artboard, so a headline at the top of one
   * screen arrives at the top of the other whatever their sizes.
   */
  at?: Point;
  /** Instead of `at`: this far from where the set was, as a paste beside what it copied lands. */
  offset?: Point;
  /**
   * The language the target's canvas is showing, when it is not the base one.
   * `at` and `offset` are about where the set is drawn there, which is not
   * where the base puts it when that language has a box of its own.
   */
  viewLocale?: string | null;
  /** The target project's languages beyond its base one. */
  locales: ReadonlySet<string>;
  /** The target project's base language. Absent when it has no languages set up. */
  baseLocale?: string;
  /** Mints an element id. Injected so tests can be deterministic. */
  newId?: () => string;
}

/** The keys that place an element's box, which a language can hold its own of. */
const BOX_KEYS = ['position', 'size', 'rotation', 'scale'] as const;

/** Where `element` is drawn in a language with this override: the box it detached there, else the base one. */
function boxIn(element: ArtboardElement, override: ElementLocaleOverride | undefined): ArtboardElement {
  if (!override?.detached?.length) return element;
  const values = override as unknown as Record<string, unknown>;
  let box = element;
  for (const key of BOX_KEYS) {
    const value = values[key];
    if (!override.detached.includes(key) || value === undefined || value === null) continue;
    box = { ...box, [key]: value } as ArtboardElement;
  }
  return box;
}

let mintedIds = 0;
function defaultId(): string {
  mintedIds += 1;
  return `el_${Date.now()}_${mintedIds}_${Math.random().toString(36).slice(2, 7)}`;
}

/**
 * Put a transfer onto `board`, on top of what is there. Returns the new board
 * and the ids the elements arrived under, which is what the target selects.
 */
export function placeElements(
  board: ArtboardState,
  transfer: ElementTransfer,
  options: PlaceOptions
): { board: ArtboardState; placedIds: string[] } {
  const newId = options.newId ?? defaultId;
  const languages = rebaseLanguages(
    transfer.elements,
    transfer.localized,
    { baseLocale: transfer.baseLocale, locales: transfer.locales },
    // Every board carries its project's language settings.
    { baseLocale: options.baseLocale, locales: options.locales, entries: getLocalization([board])?.locales }
  );
  // Measured where the set is drawn in the language on screen: a box of its
  // own there, and without the layers that language hides.
  const shown = options.viewLocale ? languages.localized[options.viewLocale] : undefined;
  const drawn = languages.elements
    .filter((element) => !shown?.[element.id]?.hidden)
    .map((element) => boxIn(element, shown?.[element.id]));
  const bounds = unionBounds(drawn.length > 0 ? drawn : languages.elements);
  const width = bounds?.width ?? 0;
  const height = bounds?.height ?? 0;
  const left = bounds?.x ?? languages.elements[0]?.position.x ?? 0;
  const top = bounds?.y ?? languages.elements[0]?.position.y ?? 0;

  const center =
    options.at ??
    (options.offset
      ? { x: left + width / 2 + options.offset.x, y: top + height / 2 + options.offset.y }
      : {
          x: ((left + width / 2) / Math.max(1, transfer.sourceSize.width)) * board.size.width,
          y: ((top + height / 2) / Math.max(1, transfer.sourceSize.height)) * board.size.height,
        });
  // Kept on the artboard: a set wider than the board stays centred on it, and
  // anything smaller cannot be pushed off an edge.
  const clampAxis = (middle: number, span: number, room: number) =>
    span >= room ? room / 2 : Math.max(span / 2, Math.min(room - span / 2, middle));
  const shiftX = clampAxis(center.x, width, board.size.width) - (left + width / 2);
  const shiftY = clampAxis(center.y, height, board.size.height) - (top + height / 2);

  const members = new Map<string, number>();
  for (const element of languages.elements) {
    if (element.groupId) members.set(element.groupId, (members.get(element.groupId) ?? 0) + 1);
  }
  const ids = new Map<string, string>();
  const groups = new Map<string, string>();
  const placed = languages.elements.map((element) => {
    const id = newId();
    ids.set(element.id, id);
    const position = { x: element.position.x + shiftX, y: element.position.y + shiftY };
    // A copy of a design's name is the user's, and Rebuild knows it for a
    // name wherever it goes and whatever it is called (copyOfName).
    const lineage = PART.exec(element.id)?.[2] === 'name' ? { copyOfName: true } : {};
    if (element.groupId && (members.get(element.groupId) ?? 0) < 2) {
      // Not a group of one. The keys are dropped rather than set to undefined,
      // which Dexie would store as keys all the same.
      const { groupId: _ungrouped, groupName: _unnamed, ...loose } = element;
      return { ...loose, ...lineage, id, position } as ArtboardElement;
    }
    const copy = { ...element, ...lineage, id, position };
    if (element.groupId) {
      let group = groups.get(element.groupId);
      if (!group) {
        group = `group_${id}`;
        groups.set(element.groupId, group);
      }
      copy.groupId = group;
    }
    return copy as ArtboardElement;
  });

  let localized = board.localized;
  for (const [locale, overrides] of Object.entries(languages.localized)) {
    const next = { ...(localized?.[locale] ?? {}) };
    for (const [oldId, override] of Object.entries(overrides)) {
      const id = ids.get(oldId);
      if (!id) continue;
      // A language with a box of its own moves by the same amount, or its copy
      // of the element would stay behind where the set used to be.
      next[id] = override.position
        ? { ...override, position: { x: override.position.x + shiftX, y: override.position.y + shiftY } }
        : override;
    }
    localized = { ...(localized ?? {}), [locale]: next };
  }

  return {
    board: {
      ...board,
      elements: [...board.elements, ...placed],
      ...(localized ? { localized } : {}),
    },
    placedIds: placed.map((element) => element.id),
  };
}

/** A board's choices for other devices, with screenshots and template boxes keyed by the new ids. */
export function remapDeviceSets(
  sets: ArtboardState['deviceSets'],
  ids: ReadonlyMap<string, string>
): ArtboardState['deviceSets'] {
  if (!sets) return undefined;
  const remap = <T>(entries: Record<string, T> | undefined) => {
    if (!entries) return undefined;
    const moved: Record<string, T> = {};
    for (const [elementId, value] of Object.entries(entries)) {
      const id = ids.get(elementId);
      if (id && value) moved[id] = value;
    }
    return Object.keys(moved).length > 0 ? moved : undefined;
  };
  const out: NonNullable<ArtboardState['deviceSets']> = {};
  for (const [format, set] of Object.entries(sets) as Array<[keyof NonNullable<ArtboardState['deviceSets']>, NonNullable<ArtboardState['deviceSets']>[keyof NonNullable<ArtboardState['deviceSets']>]]>) {
    if (!set) continue;
    const next = { ...set, screens: remap(set.screens), templateLayout: remap(set.templateLayout) };
    if (!next.screens) delete next.screens;
    if (!next.templateLayout) delete next.templateLayout;
    if (next.layout || next.screens || next.templateLayout) out[format] = next;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/**
 * A board's screenshots for other devices, rewritten in another base
 * language the way rebaseLanguages rewrites its layers. Each screen's main
 * screenshot is the one the new base language showed, and the old base
 * language keeps the one it showed as its own, all of whose pictures are its
 * own there too: also where the new base shows the same one, which the new
 * base can change later. A language with none of its own shows the main one,
 * now the new base's, as an untranslated layer does. Between projects with
 * the same base language, or where either has none set, the main screenshot
 * stays. Only the languages the target has keep theirs, as only their
 * translations come along: a target with no languages keeps none, and one
 * kept for a language added later would show there, and in the export of the
 * base language set later, where nothing else of that language does.
 */
export function rebaseDeviceSets(
  sets: ArtboardState['deviceSets'],
  from: string | undefined,
  to: string | undefined,
  locales: ReadonlySet<string>
): ArtboardState['deviceSets'] {
  if (!sets) return sets;
  const rebased = !!from && !!to && from !== to;
  const out: NonNullable<ArtboardState['deviceSets']> = {};
  for (const [format, set] of Object.entries(sets) as Array<[keyof NonNullable<ArtboardState['deviceSets']>, NonNullable<ArtboardState['deviceSets']>[keyof NonNullable<ArtboardState['deviceSets']>]]>) {
    if (!set?.screens) {
      if (set) out[format] = set;
      continue;
    }
    const screens: NonNullable<BoardDeviceSet['screens']> = {};
    for (const [elementId, screen] of Object.entries(set.screens)) {
      if (!screen) continue;
      const { localized: own = {}, ...was } = screen;
      const main: DeviceSetShot = (rebased && own[to!]) || was;
      const localized: Record<string, DeviceSetShot> = {};
      for (const [code, shot] of Object.entries(own)) if (code !== to && locales.has(code)) localized[code] = shot;
      // The old base language showed the old main screenshot.
      if (rebased && locales.has(from!)) localized[from!] = was;
      screens[elementId] = Object.keys(localized).length > 0 ? { ...main, localized } : { ...main };
    }
    out[format] = { ...set, screens };
  }
  return out;
}

/** The devices a project exports, as its first board that says has them. */
function projectSetFormatsOf(boards: readonly ArtboardState[]): ArtboardState['deviceSetFormats'] {
  const holder = boards.find((board) => Array.isArray(board.deviceSetFormats));
  return holder?.deviceSetFormats ? [...holder.deviceSetFormats] : undefined;
}

/**
 * A whole artboard arriving in another project, as a copy with ids of its own.
 * A header or search design's layers stay the parts they are, under a seed of
 * their own (copiedLayerIds), so Rebuild there knows them from the user's.
 *
 * Three things about the board belong to the project it lands in rather than
 * to the board:
 *
 *   - `localization`, the project's language list, mirrored onto every board.
 *     The arriving board takes the target's, its elements and its screenshots
 *     for other devices are rewritten in the target's base language
 *     (rebaseLanguages, rebaseDeviceSets), and only the translations for
 *     languages the target has come along.
 *   - a SHARED background picture. `all` and `span` are sticky by design
 *     (normalizeBackgroundImage puts every board without a picture onto the
 *     shared one), so a board arriving with one would repaint the whole target
 *     project. It keeps its picture for itself.
 *   - position and the background slice, which are derived on every commit.
 */
export function placeArtboard(
  boards: readonly ArtboardState[],
  source: ArtboardState,
  options: { index?: number; newId?: () => string; newBoardId?: () => string; newSeed?: () => string }
): { boards: ArtboardState[]; boardId: string } {
  const newId = options.newId ?? defaultId;
  const boardId = options.newBoardId?.() ?? `artboard_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const copy: ArtboardState = JSON.parse(JSON.stringify(source));
  const localization = getLocalization(boards as ArtboardState[]);
  const locales = new Set((localization?.locales ?? []).map((entry) => entry.code));
  const languages = rebaseLanguages(
    copy.elements,
    (copy.localized ?? {}) as LocalizedMap,
    { baseLocale: baseLocaleOf([source]), locales: getProjectLocales([copy]) },
    { baseLocale: baseLocaleOf(boards), locales, entries: localization?.locales }
  );

  const ids = new Map<string, string>();
  const groups = new Map<string, string>();
  const copied = copiedLayerIds(
    languages.elements.map((element) => element.id),
    () => newId(),
    options.newSeed?.() ?? newDesignSeed()
  );
  copy.elements = languages.elements.map((element) => {
    const id = copied.get(element.id)!;
    ids.set(element.id, id);
    const next = { ...element, id };
    if (element.groupId) {
      let group = groups.get(element.groupId);
      if (!group) {
        group = `group_${id}`;
        groups.set(element.groupId, group);
      }
      next.groupId = group;
    }
    return next as ArtboardElement;
  });

  const localized: NonNullable<ArtboardState['localized']> = {};
  for (const [locale, overrides] of Object.entries(languages.localized)) {
    const kept: Record<string, ElementLocaleOverride> = {};
    for (const [oldId, override] of Object.entries(overrides ?? {})) {
      const id = ids.get(oldId);
      if (id) kept[id] = override;
    }
    if (Object.keys(kept).length > 0) localized[locale] = kept;
  }

  const placed: ArtboardState = {
    ...copy,
    id: boardId,
    localized: Object.keys(localized).length > 0 ? localized : undefined,
    localization,
    backgroundImageApply: copy.backgroundImage ? 'board' : copy.backgroundImageApply,
    backgroundImageSlice: undefined,
    // The screenshots added for other devices follow their frames' new ids,
    // and the target's base language (rebaseDeviceSets).
    deviceSets: rebaseDeviceSets(remapDeviceSets(copy.deviceSets, ids), baseLocaleOf([source]), baseLocaleOf(boards), locales),
    // Which devices the project exports is the target project's choice.
    deviceSetFormats: projectSetFormatsOf(boards),
  };
  if (!placed.localized) delete placed.localized;
  if (!placed.localization) delete placed.localization;
  if (!placed.backgroundImageSlice) delete placed.backgroundImageSlice;
  if (!placed.deviceSets) delete placed.deviceSets;
  if (!placed.deviceSetFormats) delete placed.deviceSetFormats;

  const at = Math.max(0, Math.min(boards.length, options.index ?? boards.length));
  return { boards: [...boards.slice(0, at), placed, ...boards.slice(at)], boardId };
}
