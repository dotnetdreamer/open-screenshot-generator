"use client";

// The editor switches that are read from more than one place.
//
// A preference here has to be readable by a plain module (the cloud auto saver),
// by a component that renders on every wheel event (CanvasArea), and by the
// settings dialog that writes it, with all three agreeing the moment one of them
// changes. localStorage alone gives none of that: it is synchronous but silent,
// so a toggle in Settings would not reach an already mounted canvas until the
// next reload, and a `storage` event only fires in the OTHER tabs.
//
// So: one cache, one listener set, one place that knows the key names. Reads are
// served from the cache, which is what makes `useEditorPreference` safe to call
// from a component that re-renders constantly. Writes update the cache, write
// through to localStorage, and tell everybody.
//
// Adding one: a line in KEYS, a line in DEFAULTS, and a row in SettingsDialog.

import { useCallback, useSyncExternalStore } from 'react';

export type EditorPreference =
  /** Keep the open project in our cloud without anybody clicking Save. */
  | 'cloudAutoSave'
  /**
   * Keep projects already saved to the user's OWN storage up to date there:
   * their Google Drive folder, their gists. A different destination from
   * `cloudAutoSave`, with a different default, for the reason in DEFAULTS.
   */
  | 'accountAutoSync'
  /** Turn a mouse wheel over the canvas into zoom rather than scroll. */
  | 'wheelZoom'
  /** Draw Apple's art safe area over App Store header and search artboards. */
  | 'creativeSafeArea'
  /** Draw Apple's shape and Android's safe circle over the app icon artboard. */
  | 'appIconGuides'
  /** Ask before closing a tab whose project was edited since it opened. */
  | 'confirmTabClose'
  /** Desktop: look for a new version of the app in the background. */
  | 'updatesAutoCheck'
  /** Desktop: take beta versions of the app as well as stable ones. */
  | 'updatesBeta'
  /**
   * Quick start: rank designs with an on-device model as well, by what the
   * screenshots and the search are about (src/lib/intake/semanticMatching.ts).
   */
  | 'templateMatching'
  /** Keep a copy of the editor's settings in our cloud, updated as they change (lib/settingsBackup). */
  | 'settingsCloudSync'
  /** Keep the copy of the editor's settings already in the user's own storage updated as they change. */
  | 'settingsAccountSync';

const KEYS: Record<EditorPreference, string> = {
  cloudAutoSave: 'open-screenshot-generator.cloud-auto-save',
  accountAutoSync: 'open-screenshot-generator.account-auto-sync',
  wheelZoom: 'open-screenshot-generator.wheel-zoom',
  creativeSafeArea: 'open-screenshot-generator.creative-safe-area',
  appIconGuides: 'open-screenshot-generator.app-icon-guides',
  confirmTabClose: 'open-screenshot-generator.confirm-tab-close',
  updatesAutoCheck: 'open-screenshot-generator.updates-auto-check',
  updatesBeta: 'open-screenshot-generator.updates-beta',
  templateMatching: 'open-screenshot-generator.template-matching',
  settingsCloudSync: 'open-screenshot-generator.settings-cloud-sync',
  settingsAccountSync: 'open-screenshot-generator.settings-account-sync',
};

/** Every switch, for the settings file that carries them all. */
export const EDITOR_PREFERENCES = Object.freeze(Object.keys(KEYS)) as readonly EditorPreference[];

/**
 * What each switch does before anybody has an opinion.
 *
 * Cloud auto save is ON, and is the whole point of that feature: a copy in the
 * cloud that only exists once somebody remembers to ask for one is a copy most
 * people never have. Wheel zoom is on because a wheel is the control people
 * reach for to zoom, and a trackpad is never treated as one (see CanvasArea).
 *
 * Syncing to the user's own storage is OFF, and the asymmetry is deliberate
 * rather than cautious. Our cloud is ours to fill; a person's Drive quota,
 * their bandwidth and their permanent gist commit history are theirs, and
 * writing to them unattended is a thing to be asked for rather than assumed.
 *
 * The app icon's guides are on for the same reason: a corner Apple rounds off
 * and the part an Android circle cuts look like part of the icon on the canvas.
 *
 * The safe area guide is on: some devices show far less of a header than an
 * iPhone does, and the guide is the only place that says so while you design.
 *
 * Asking before an edited tab closes is on. Nothing is lost when one closes,
 * but a click on the wrong cross should not end a working session unasked.
 *
 * Checking for updates is on: an update that waits for somebody to remember
 * to look for it is one most people never get. It only ever downloads; the
 * restart is still the user's to choose. Beta versions are off, because they
 * are the ones that have not been through everybody's hands yet.
 *
 * Matching with the on-device model is on: designs made for apps like yours
 * are the point of Quick start, so the model downloads (about 300 MB) the
 * first time Quick start is open, and Settings turns it off.
 *
 * The copy of the settings follows the two savers above: kept in our cloud
 * unless turned off, and in the user's own storage only once asked for there.
 */
const DEFAULTS: Record<EditorPreference, boolean> = {
  cloudAutoSave: true,
  accountAutoSync: false,
  wheelZoom: true,
  creativeSafeArea: true,
  appIconGuides: true,
  confirmTabClose: true,
  updatesAutoCheck: true,
  updatesBeta: false,
  templateMatching: true,
  settingsCloudSync: true,
  settingsAccountSync: false,
};

const cache = new Map<EditorPreference, boolean>();
const listeners = new Set<() => void>();
let watchingStorage = false;

/** Cross-tab: a change in another tab fires `storage` here, never our own event. */
function watchStorage(): void {
  if (watchingStorage || typeof window === 'undefined') return;
  watchingStorage = true;
  window.addEventListener('storage', (event) => {
    if (!event.key) return;
    const name = (Object.keys(KEYS) as EditorPreference[]).find((key) => KEYS[key] === event.key);
    if (!name) return;
    cache.delete(name);
    listeners.forEach((listener) => listener());
  });
}

export function readPreference(name: EditorPreference): boolean {
  const cached = cache.get(name);
  if (cached !== undefined) return cached;
  if (typeof window === 'undefined') return DEFAULTS[name];
  watchStorage();
  let value = DEFAULTS[name];
  try {
    const stored = window.localStorage.getItem(KEYS[name]);
    if (stored === '1') value = true;
    else if (stored === '0') value = false;
  } catch {
    // Private mode, or storage switched off. The default holds for this session.
  }
  cache.set(name, value);
  return value;
}

export function writePreference(name: EditorPreference, value: boolean): void {
  cache.set(name, value);
  try {
    window.localStorage.setItem(KEYS[name], value ? '1' : '0');
  } catch {
    // As above: the choice holds for this tab and is forgotten on reload.
  }
  listeners.forEach((listener) => listener());
}

/** Every reader is told, including the ones that are not React components. */
export function subscribePreferences(listener: () => void): () => void {
  listeners.add(listener);
  watchStorage();
  return () => {
    listeners.delete(listener);
  };
}

/**
 * One switch, live.
 *
 * `useSyncExternalStore` rather than state plus an effect because the value is
 * read during the FIRST client render (the canvas wheel handler wants it) while
 * a static export has no localStorage at build time: the third argument is what
 * keeps the server snapshot and the hydrating one identical, so the default is
 * rendered, then corrected in the same commit rather than mismatching.
 */
export function useEditorPreference(
  name: EditorPreference
): [boolean, (value: boolean) => void] {
  const value = useSyncExternalStore(
    subscribePreferences,
    () => readPreference(name),
    () => DEFAULTS[name]
  );
  const set = useCallback((next: boolean) => writePreference(name, next), [name]);
  return [value, set];
}
