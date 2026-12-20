// When a font that text was measured without has arrived.
//
// Text is measured in whatever face is loaded at the time, so everything that
// measures has to hear when a face arrives: the locale font fit, the App Store
// check, the header and search designs. Browsers have an event for that,
// `loadingdone`, and WebKit does not fire it. WebKit is what the desktop app
// runs in, and its other signals are no better:
//
//   - It fires `loading` over and over with nothing loading, and
//     `document.fonts.ready` then settles at once, so a listener that measures
//     again on it starts the next round itself. Tried on a blank project, that
//     came to more than 200 rounds in 8 seconds.
//   - `document.fonts.check` says a face is there while it is still loading.
//
// What works in both engines is asking for the face by name:
// `document.fonts.load` settles when that face has arrived. So the probe in
// textFit.ts names each face it measures in (watchFace), this file asks for
// it once, and what it keeps is its own record of which of those have arrived.
// The one thing that settles too soon is a family the page has no rule for yet,
// so whoever puts rules on the page says so (facesDeclared).

type FaceName = { fontFamily?: string; fontWeight?: string; fontStyle?: string };

const listeners = new Set<() => void>();
let telling = false;

/** Tell every listener, once, however many faces arrived in the same moment. */
function tell(): void {
  if (telling) return;
  telling = true;
  setTimeout(() => {
    telling = false;
    for (const listener of [...listeners]) listener();
  }, 0);
}

let hooked = false;

/**
 * Call `listener` each time a font that matters to measured text has arrived.
 * Returns the way to stop listening.
 *
 * Listeners are told in the order they were added. A module that keeps a cache
 * of measurements adds its own when it loads, which is before any component
 * can, so the cache is empty by the time a component measures again.
 */
export function onFontsSettled(listener: () => void): () => void {
  listeners.add(listener);
  // Chromium and Firefox say when a load has finished, whoever asked for it.
  if (!hooked && typeof document !== 'undefined' && document.fonts?.addEventListener) {
    hooked = true;
    document.fonts.addEventListener('loadingdone', tell);
  }
  return () => {
    listeners.delete(listener);
  };
}

/**
 * The CSS font shorthand that asks the page for a face. `family` is already
 * quoted for CSS. The size means nothing to the page, and a canvas draws at it.
 */
export function faceSpec(face: FaceName, family: string, px = 16): string {
  const style = face.fontStyle === 'italic' || face.fontStyle === 'oblique' ? `${face.fontStyle} ` : '';
  return `${style}${face.fontWeight || '400'} ${px}px ${family || 'Arial'}`;
}

/**
 * Which parts of Unicode a string draws on, coarsely. A family is served as
 * one file per script, so a face can be on the page for Latin and still be on
 * its way for Cyrillic.
 */
function scriptsOf(text: string): string {
  if (/^[\u0000-\u007f]*$/.test(text)) return '';
  const blocks = new Set<number>();
  for (const char of text) blocks.add((char.codePointAt(0) ?? 0) >> 8);
  return [...blocks].sort((a, b) => a - b).join(',');
}

/** A face that was asked for: with what text, whether the page has answered, and what settles when it does. */
interface Asked {
  text: string;
  arrived: boolean;
  answer: Promise<void>;
}

/** Every face asked for, by shorthand and then by script. */
const asked = new Map<string, Map<string, Asked>>();

/** Ask the page for a face. The listeners are told when it arrives, unless the page had it at once. */
function ask(spec: string, text: string): Asked {
  let atOnce = true;
  const face: Asked = {
    text,
    arrived: false,
    answer: document.fonts.load(spec, text).then(
      () => {
        face.arrived = true;
        if (!atOnce) tell();
      },
      () => {
        // A face that failed stays in its fallback, which is what was measured,
        // and a shorthand the page cannot read has nothing to wait for.
        face.arrived = true;
      }
    ),
  };
  // A face that is there, or that the page has no rule for, is answered before
  // anything queued after the question. One that is loading never is.
  queueMicrotask(() => {
    atOnce = false;
  });
  return face;
}

/**
 * Note that `text` is being measured in this face, and ask the page for the
 * face if nobody has. When it was not there yet, the listeners are told once
 * it arrives. `spec` is the face as a CSS font shorthand (faceSpec).
 *
 * Returns null once the page has answered, else a promise that settles when it
 * does. It goes by that answer and not by `check`, which is wrong twice: WebKit
 * says yes to a face that is still loading, and Chromium says yes to any family
 * this computer has too, while the page still draws its own.
 */
export function watchFace(spec: string, text: string): Promise<void> | null {
  if (typeof document === 'undefined' || !document.fonts?.load) return null;
  const scripts = scriptsOf(text);
  let byScript = asked.get(spec);
  if (!byScript) asked.set(spec, (byScript = new Map()));
  const known = byScript.get(scripts);
  if (known) return known.arrived ? null : known.answer;
  const face = ask(spec, text);
  byScript.set(scripts, face);
  return face.answer;
}

/**
 * Say that @font-face rules have come onto the page: the built-in families'
 * stylesheet, or the one for an imported `family`. A page with no rule for a
 * family calls it ready, since there is nothing of it to load, so every face of
 * it that was asked for is asked for again, and counts as on its way until the
 * page answers. Art waiting to be fitted in one of them goes on waiting. The
 * listeners measure again now, and once more when a face arrives.
 */
export function facesDeclared(family?: string): void {
  const named = family && `"${family.toLowerCase()}"`;
  const stale = [...asked].filter(([spec]) => !named || spec.toLowerCase().includes(named));
  if (stale.length === 0) return;
  for (const [spec, byScript] of stale) {
    for (const [scripts, { text }] of byScript) byScript.set(scripts, ask(spec, text));
  }
  tell();
}

/**
 * True while a face that text was measured in has been asked for and has not
 * arrived. False for a face nothing has measured in. `spec` is the face as a
 * CSS font shorthand (faceSpec).
 */
export function faceOnItsWay(spec: string): boolean {
  const byScript = asked.get(spec);
  if (!byScript) return false;
  for (const { arrived } of byScript.values()) if (!arrived) return true;
  return false;
}
