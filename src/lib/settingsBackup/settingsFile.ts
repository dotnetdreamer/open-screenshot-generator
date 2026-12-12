"use client";

// The editor's settings as one file, the same on every computer: the theme,
// the switches in Settings, the side panels and the activity bar's order, the
// right panel and the timeline, and whether tips open at startup. It holds no
// sign-in, key or project, so a copy can go anywhere the user keeps things
// (places.ts) and come back on any computer.
//
// `collectSettings` reads every one of them as it is now, a setting nobody
// changed included at its default, and `applySettings` puts a file's in
// place, live. `readSettingsFile` checks a file before anything is applied:
// one from a newer version of the app is refused whole, and in one from this
// version a value that does not fit is left out, so the setting keeps what it
// has.

import { isTauri } from '@/lib/desktop';
import { EDITOR_PREFERENCES, readPreference, writePreference, type EditorPreference } from '@/lib/editorPreferences';
import { isThemePreference, persistTheme, readStoredTheme, type ThemePreference } from '@/lib/theme';
import { getLayout, parseLayout, setLayout, type WorkspaceLayout } from '@/lib/workspaceLayout';
import {
  RIGHT_PANEL_DEFAULTS,
  RIGHT_PANEL_KEYS,
  SETTINGS_APPLIED_EVENT,
  STARTUP_TIPS_DEFAULT,
  STARTUP_TIPS_KEY,
  TIMELINE_DEFAULTS,
  TIMELINE_KEYS,
} from './localKeys';

export const SETTINGS_KIND = 'open-screenshot-generator-settings';
/** The format this build writes. A file with a higher one is refused. */
export const SETTINGS_FORMAT = 1;
/** Far more than a real file needs, and what our cloud keeps at most. */
export const SETTINGS_MAX_CHARS = 32 * 1024;

const RIGHT_PANEL_TABS = ['properties', 'history', 'versions', 'agent'] as const;
export type RightPanelTab = (typeof RIGHT_PANEL_TABS)[number];

export interface EditorSettings {
  theme?: ThemePreference;
  switches?: Partial<Record<EditorPreference, boolean>>;
  layout?: WorkspaceLayout;
  /** Widths and heights in pixels. The panel keeps them within its own limits when it reads them. */
  rightPanel?: { open?: boolean; tab?: RightPanelTab; width?: number; layersHeight?: number };
  timeline?: { open?: boolean; height?: number };
  startupTips?: boolean;
}

export interface SettingsFile {
  kind: typeof SETTINGS_KIND;
  formatVersion: number;
  /** New for every save, so a place can tell which copy a computer last saw. */
  id: string;
  /** ISO time of the save. */
  savedAt: string;
  /** Where it was saved, in words: "Mac app", "Chrome on Windows". */
  device: string;
  settings: EditorSettings;
}

/** A file that cannot be used, with the sentence to show for it. */
export class SettingsFileError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SettingsFileError';
  }
}

// --- reading what is stored -----------------------------------------------------

function readKey(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeKey(key: string, value: string | null): void {
  try {
    if (value === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, value);
  } catch {
    // Storage blocked: the setting holds for this window only, as it does when set by hand.
  }
}

const flagOf = (raw: string | null): boolean | undefined => (raw === '1' ? true : raw === '0' ? false : undefined);

function numberOf(raw: string | null): number | undefined {
  const value = raw === null ? NaN : parseInt(raw, 10);
  return Number.isFinite(value) ? value : undefined;
}

/** Drops the keys whose value is undefined, so a section with nothing stored is left out. */
function defined<T extends object>(value: T): T | undefined {
  const entries = Object.entries(value).filter(([, entry]) => entry !== undefined);
  return entries.length ? (Object.fromEntries(entries) as T) : undefined;
}

/** Every setting as it is on this computer now. One nobody changed is there at its default, so a restore puts that back too. */
export function collectSettings(): EditorSettings {
  const switches: Partial<Record<EditorPreference, boolean>> = {};
  for (const name of EDITOR_PREFERENCES) switches[name] = readPreference(name);
  const tab = readKey(RIGHT_PANEL_KEYS.tab);
  return {
    theme: readStoredTheme(),
    switches,
    layout: parseLayout(getLayout()),
    rightPanel: {
      open: flagOf(readKey(RIGHT_PANEL_KEYS.open)) ?? RIGHT_PANEL_DEFAULTS.open,
      tab: (RIGHT_PANEL_TABS as readonly string[]).includes(tab ?? '') ? (tab as RightPanelTab) : RIGHT_PANEL_DEFAULTS.tab,
      width: numberOf(readKey(RIGHT_PANEL_KEYS.width)) ?? RIGHT_PANEL_DEFAULTS.width,
      layersHeight: numberOf(readKey(RIGHT_PANEL_KEYS.layersHeight)) ?? RIGHT_PANEL_DEFAULTS.layersHeight,
    },
    timeline: {
      open: flagOf(readKey(TIMELINE_KEYS.open)) ?? TIMELINE_DEFAULTS.open,
      height: numberOf(readKey(TIMELINE_KEYS.height)) ?? TIMELINE_DEFAULTS.height,
    },
    startupTips: flagOf(readKey(STARTUP_TIPS_KEY)) ?? STARTUP_TIPS_DEFAULT,
  };
}

// --- checking a file --------------------------------------------------------------

const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const flag = (value: unknown): boolean | undefined => (typeof value === 'boolean' ? value : undefined);
/** A whole number of pixels in a range any panel could use, or undefined. */
const pixels = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 10_000 ? Math.round(value) : undefined;

/** A file's settings with every value that does not fit left out. */
export function cleanSettings(value: unknown): EditorSettings {
  if (!isRecord(value)) return {};
  const settings: EditorSettings = {};
  if (isThemePreference(value.theme)) settings.theme = value.theme;
  if (isRecord(value.switches)) {
    const switches: Partial<Record<EditorPreference, boolean>> = {};
    for (const name of EDITOR_PREFERENCES) {
      const on = flag(value.switches[name]);
      if (on !== undefined) switches[name] = on;
    }
    if (Object.keys(switches).length) settings.switches = switches;
  }
  if (isRecord(value.layout)) settings.layout = parseLayout(value.layout);
  if (isRecord(value.rightPanel)) {
    const panel = value.rightPanel;
    settings.rightPanel = defined({
      open: flag(panel.open),
      tab: (RIGHT_PANEL_TABS as readonly unknown[]).includes(panel.tab) ? (panel.tab as RightPanelTab) : undefined,
      width: pixels(panel.width),
      layersHeight: pixels(panel.layersHeight),
    });
  }
  if (isRecord(value.timeline)) {
    settings.timeline = defined({ open: flag(value.timeline.open), height: pixels(value.timeline.height) });
  }
  const tips = flag(value.startupTips);
  if (tips !== undefined) settings.startupTips = tips;
  return defined(settings) ?? {};
}

const NOT_A_SETTINGS_FILE = "That file isn't a settings file from Open Screenshot Generator";

/** A settings file from its text or its parsed JSON, checked. Throws SettingsFileError with the reason. */
export function readSettingsFile(value: unknown): SettingsFile {
  let data = value;
  if (typeof value === 'string') {
    if (value.length > SETTINGS_MAX_CHARS) throw new SettingsFileError(NOT_A_SETTINGS_FILE);
    try {
      data = JSON.parse(value);
    } catch {
      throw new SettingsFileError(NOT_A_SETTINGS_FILE);
    }
  }
  if (!isRecord(data) || data.kind !== SETTINGS_KIND) throw new SettingsFileError(NOT_A_SETTINGS_FILE);
  const format = data.formatVersion;
  if (typeof format !== 'number' || !Number.isInteger(format) || format < 1) throw new SettingsFileError(NOT_A_SETTINGS_FILE);
  if (format > SETTINGS_FORMAT) {
    throw new SettingsFileError('These settings were saved by a newer version of Open Screenshot Generator. Update the app to use them');
  }
  const savedAt = typeof data.savedAt === 'string' && Number.isFinite(Date.parse(data.savedAt)) ? data.savedAt : '';
  return {
    kind: SETTINGS_KIND,
    formatVersion: format,
    id: typeof data.id === 'string' ? data.id.slice(0, 64) : '',
    savedAt,
    device: typeof data.device === 'string' ? data.device.replace(/\s+/g, ' ').trim().slice(0, 80) : '',
    settings: cleanSettings(data.settings),
  };
}

// --- writing a file and putting one in place ----------------------------------------

/** Where this copy of the app runs, in words. */
export function deviceName(): string {
  if (typeof navigator === 'undefined') return 'Open Screenshot Generator';
  const agent = navigator.userAgent;
  const system = /Windows/.test(agent)
    ? 'Windows'
    : /iPhone/.test(agent)
      ? 'iPhone'
      : /iPad/.test(agent)
        ? 'iPad'
        : /Macintosh|Mac OS X/.test(agent)
          ? 'Mac'
          : /Android/.test(agent)
            ? 'Android'
            : /Linux|CrOS/.test(agent)
              ? 'Linux'
              : '';
  if (isTauri()) return system ? `${system} app` : 'Desktop app';
  const browser = /Edg\//.test(agent)
    ? 'Edge'
    : /Firefox\//.test(agent)
      ? 'Firefox'
      : /Chrome\//.test(agent)
        ? 'Chrome'
        : /Safari\//.test(agent)
          ? 'Safari'
          : 'A browser';
  return system ? `${browser} on ${system}` : browser;
}

function newFileId(): string {
  const random = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID().replace(/-/g, '')
    : Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
  return random.slice(0, 24);
}

export function makeSettingsFile(settings: EditorSettings = collectSettings()): SettingsFile {
  return {
    kind: SETTINGS_KIND,
    formatVersion: SETTINGS_FORMAT,
    id: newFileId(),
    savedAt: new Date().toISOString(),
    device: deviceName(),
    settings,
  };
}

/** The same JSON for the same settings, whatever order their keys were added in. */
export function settingsFingerprint(settings: EditorSettings): string {
  const sort = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(sort);
    if (!isRecord(value)) return value;
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, sort(value[key])]));
  };
  return JSON.stringify(sort(settings));
}

/** Puts a file's settings in place, live. A section the file does not have keeps what this computer has. */
export function applySettings(settings: EditorSettings): void {
  if (settings.theme) persistTheme(settings.theme);
  if (settings.switches) {
    for (const name of EDITOR_PREFERENCES) {
      const on = settings.switches[name];
      if (typeof on === 'boolean' && on !== readPreference(name)) writePreference(name, on);
    }
  }
  if (settings.layout) setLayout(settings.layout);
  const panel = settings.rightPanel;
  if (panel) {
    if (panel.open !== undefined) writeKey(RIGHT_PANEL_KEYS.open, panel.open ? '1' : '0');
    if (panel.tab !== undefined) writeKey(RIGHT_PANEL_KEYS.tab, panel.tab);
    if (panel.width !== undefined) writeKey(RIGHT_PANEL_KEYS.width, String(panel.width));
    if (panel.layersHeight !== undefined) writeKey(RIGHT_PANEL_KEYS.layersHeight, String(panel.layersHeight));
  }
  const timeline = settings.timeline;
  if (timeline) {
    if (timeline.open !== undefined) writeKey(TIMELINE_KEYS.open, timeline.open ? '1' : '0');
    if (timeline.height !== undefined) writeKey(TIMELINE_KEYS.height, String(timeline.height));
  }
  if (settings.startupTips !== undefined) writeKey(STARTUP_TIPS_KEY, settings.startupTips ? '1' : '0');
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(SETTINGS_APPLIED_EVENT));
}

/** The keys the components keep themselves, which a file may add and an undo has to take out again. */
const OWN_KEYS = [...Object.values(RIGHT_PANEL_KEYS), ...Object.values(TIMELINE_KEYS), STARTUP_TIPS_KEY];

export interface UndoPoint {
  settings: EditorSettings;
  own: Record<string, string | null>;
}

/** Everything a restore changes, as it is before the restore. */
export function undoPoint(): UndoPoint {
  return { settings: collectSettings(), own: Object.fromEntries(OWN_KEYS.map((key) => [key, readKey(key)])) };
}

/** Back to how things were at an undo point, a key that was not there taken out again. */
export function backToUndoPoint(point: UndoPoint): void {
  for (const [key, value] of Object.entries(point.own)) writeKey(key, value);
  // Those three were just put back key by key, a missing key included.
  const rest = { ...point.settings };
  delete rest.rightPanel;
  delete rest.timeline;
  delete rest.startupTips;
  applySettings(rest);
}
