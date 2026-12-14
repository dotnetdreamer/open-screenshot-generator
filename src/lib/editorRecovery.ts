// What the editor does after its page died or threw, so the next start does not
// walk back into whatever did it.
//
// Three ways in.
//
// The page stopped while a project was opening. WebKit ends a page that goes
// past its memory ceiling, the desktop and iOS shells reload it
// (src-tauri/src/webview_crash.rs), and the address still named the project
// that was too big, so the new page opened it again and died again. On an
// iPhone that went round three times before iOS closed the app. A mark in
// sessionStorage names the project while it opens. A reload or a close fires
// pagehide, which clears the mark. A page that was killed fires nothing, so a
// mark found at start-up means the page before died with that project on its
// way in. sessionStorage outlives the page that wrote it: WebKit keeps it in
// the network process, Chromium in the browser process.
//
// The page stopped twice in a row with the same project open, after it had
// opened. The first time the project opens again, as it always did, and the
// second time it does not. Only a page that was on screen counts: iOS ends
// pages in the background to free memory for other apps, which says nothing
// about the project. A page ended out of sight while its project was still
// opening is counted the same way, rather than taken as the project's doing,
// so it opens again the first time.
//
// React met an error it could not draw past. src/app/error.tsx leaves a note
// here and loads the page again at a clean address. Without it Next.js showed
// "Application error: a client-side exception has occurred" and nothing else.
//
// Each way, the new page takes the project out of the address and its tab off
// the strip, and the editor opens a blank project and says what happened
// (OpenScreenshotGeneratorLayout). The keys are per window, like the tab
// strip's own (tabs/session.ts): a window opened for a tab starts with a copy
// of its opener's sessionStorage.

import { PANEL_HOST_PARAM, PANEL_PARAM } from '@/lib/panels/url';
import { forgetWindowTab, readWindowSession } from '@/lib/tabs/session';
import { TAB_WINDOW_PARAM, tabWindowKey } from '@/lib/tabs/tabWindows';

/**
 * `stopped`: the page died while the project opened, on screen once or out of
 * sight twice in a row. `stopped-again`: it died twice in a row with the
 * project open. `error`: React could not draw.
 */
export type RecoveryReason = 'stopped' | 'stopped-again' | 'error';

export interface StartupRecovery {
  reason: RecoveryReason;
  projectId: string | null;
  name: string | null;
}

const OPENING_KEY = 'open-screenshot-generator.opening';
const ALIVE_KEY = 'open-screenshot-generator.page-alive';
const DEATHS_KEY = 'open-screenshot-generator.page-deaths';
const NOTE_KEY = 'open-screenshot-generator.recovery';
const RESTARTS_KEY = 'open-screenshot-generator.recovery-restarts';

/**
 * How long a project counts as opening once it is on the canvas. Its pictures
 * are decoded after that moment, as the artboards draw, and that is where a
 * big project runs a phone out of memory.
 */
export const OPENING_SETTLE_MS = 20_000;
/**
 * Pages in a row that died with one project open, on screen or out of sight
 * while it opened, before it stops opening by itself.
 */
export const DEATHS_IN_A_ROW = 2;
/** Restarts after an error within RESTART_WINDOW_MS before the page stops trying. */
export const MAX_RESTARTS = 2;
export const RESTART_WINDOW_MS = 120_000;
/** A note older than this is not from the restart that just happened. */
const NOTE_MAX_AGE_MS = 60_000;

/** Kept on a restart: they say which window this is, not what it opens. */
const WINDOW_PARAMS = [PANEL_PARAM, PANEL_HOST_PARAM, TAB_WINDOW_PARAM];
/** Each opens something as the page arrives, so a recovery takes them off. */
const OPENING_PARAMS = ['projectId', 'post', 'template', 'shared', 'collab'];

interface OpeningMark {
  projectId: string;
  name: string | null;
}

function store(): Storage | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.sessionStorage;
  } catch {
    // A sandboxed frame or a locked down profile throws on the getter itself.
    return null;
  }
}

function keyOf(base: string, windowKey: string | null): string {
  return windowKey ? `${base}:${windowKey}` : base;
}

function read(key: string): unknown {
  try {
    const raw = store()?.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function write(key: string, value: unknown): boolean {
  const target = store();
  if (!target) return false;
  try {
    target.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

function remove(key: string): void {
  try {
    store()?.removeItem(key);
  } catch {}
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value ? value : null;
}

function readMark(key: string): OpeningMark | null {
  const raw = read(key) as Partial<OpeningMark> | null;
  const projectId = text(raw?.projectId);
  return projectId ? { projectId, name: text(raw?.name) } : null;
}

// --- this page, alive and opening -------------------------------------------

/** The open this page has marked, put back if the page returns from the back-forward cache. */
let opening: (OpeningMark & { windowKey: string | null }) | null = null;
/** This page's alive key, once start-up has run. Removed by pagehide. */
let aliveKey: string | null = null;
let gone = false;
let watching = false;

function noteAlive(): void {
  if (!aliveKey || gone) return;
  write(aliveKey, { hidden: typeof document !== 'undefined' && document.visibilityState === 'hidden' });
}

function watchPage(): void {
  if (watching || typeof window === 'undefined') return;
  watching = true;
  // A reload or a close: nothing died, so the next page opens the project as usual.
  window.addEventListener('pagehide', () => {
    gone = true;
    if (opening) remove(keyOf(OPENING_KEY, opening.windowKey));
    if (aliveKey) remove(aliveKey);
  });
  // Back from the back-forward cache: alive again, and maybe still opening.
  window.addEventListener('pageshow', (event) => {
    if (!event.persisted) return;
    gone = false;
    if (opening) write(keyOf(OPENING_KEY, opening.windowKey), { projectId: opening.projectId, name: opening.name });
    noteAlive();
  });
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', noteAlive);
}

/**
 * `projectId` is on its way to the canvas. A name left out keeps the one an
 * earlier mark of the same project gave.
 */
export function markOpening(projectId: string, name: string | null | undefined, windowKey: string | null): void {
  const kept = opening?.projectId === projectId ? opening.name : null;
  opening = { projectId, name: name || kept, windowKey };
  write(keyOf(OPENING_KEY, windowKey), { projectId, name: opening.name });
  watchPage();
}

/** `projectId` opened, or gave up. A mark of another project stays. */
export function markOpened(projectId: string, windowKey: string | null): void {
  if (opening && opening.projectId !== projectId) return;
  opening = null;
  remove(keyOf(OPENING_KEY, windowKey));
}

// --- start-up ---------------------------------------------------------------

let startup: { windowKey: string | null; recovery: StartupRecovery | null } | null = null;

function find(windowKey: string | null, now: number): StartupRecovery | null {
  const noteKey = keyOf(NOTE_KEY, windowKey);
  const markKey = keyOf(OPENING_KEY, windowKey);
  const deathsKey = keyOf(DEATHS_KEY, windowKey);
  const note = read(noteKey) as { projectId?: unknown; name?: unknown; at?: unknown } | null;
  const mark = readMark(markKey);
  const alive = read(keyOf(ALIVE_KEY, windowKey)) as { hidden?: unknown } | null;
  remove(noteKey);
  remove(markKey);

  if (note && typeof note.at === 'number' && note.at <= now && now - note.at < NOTE_MAX_AGE_MS) {
    remove(deathsKey);
    return { reason: 'error', projectId: text(note.projectId), name: text(note.name) };
  }
  const hidden = alive?.hidden === true;
  // Killed on screen while the project opened.
  if (mark && !hidden) {
    remove(deathsKey);
    return { reason: 'stopped', ...mark };
  }
  // The page before left the usual way, or this window just opened.
  if (!mark && !alive) {
    remove(deathsKey);
    return null;
  }
  // Killed out of sight after the project opened: the count stays where it was.
  if (!mark && hidden) return null;
  // Killed on screen with the project open, or out of sight while it opened.
  // The second needs a count too: the timer that clears the mark does not run
  // while iOS has the app suspended, so a project opened just before the user
  // went to another app is still marked when iOS ends the page to free memory.
  const projectId = mark?.projectId ?? text(new URL(window.location.href).searchParams.get('projectId'));
  if (!projectId) {
    remove(deathsKey);
    return null;
  }
  const before = read(deathsKey) as { projectId?: unknown; count?: unknown } | null;
  const count = before?.projectId === projectId && typeof before.count === 'number' ? before.count + 1 : 1;
  if (count >= DEATHS_IN_A_ROW) {
    remove(deathsKey);
    return mark ? { reason: 'stopped', ...mark } : { reason: 'stopped-again', projectId, name: null };
  }
  write(deathsKey, { projectId, count });
  return null;
}

/**
 * Change the address without telling Next.js's router. Its own replaceState
 * also updates the router, and from inside a render, where start-up runs, that
 * is an update to another component, which React warns about. Nothing reads
 * the address through the router, and the editor's next replaceState brings
 * the router up to date.
 */
function replaceAddress(url: string): void {
  const native = typeof History === 'undefined' ? window.history.replaceState : History.prototype.replaceState;
  native.call(window.history, window.history.state, '', url);
}

/**
 * Whether the page before this one died with a project on its way in or twice
 * with it open, or threw. When it did, that project is gone from the address
 * and from this window's saved tabs by the time this returns, so it has to run
 * before anything reads either. Asked again in the same page, it gives the
 * same answer.
 */
export function takeStartupRecovery(windowKey: string | null, now = Date.now()): StartupRecovery | null {
  if (typeof window === 'undefined') return null;
  if (startup && startup.windowKey === windowKey) return startup.recovery;
  const recovery = find(windowKey, now);
  startup = { windowKey, recovery };
  // Alive from here until pagehide, so the next page can tell whether this one was killed.
  aliveKey = keyOf(ALIVE_KEY, windowKey);
  noteAlive();
  watchPage();
  if (!recovery) return null;

  const url = new URL(window.location.href);
  const opens = OPENING_PARAMS.filter((name) => url.searchParams.has(name));
  if (opens.length > 0) {
    for (const name of opens) url.searchParams.delete(name);
    // The fragment goes too: the only one the editor uses is a live session's key.
    replaceAddress(`${url.pathname}${url.search}`);
  }
  if (recovery.projectId) {
    const tabName = forgetWindowTab(recovery.projectId, windowKey);
    recovery.name = recovery.name ?? tabName;
  }
  return recovery;
}

// --- after an error ---------------------------------------------------------

/** The address with only what says which window this is. */
export function restartUrl(href: string): string {
  const url = new URL(href);
  const kept = new URLSearchParams();
  for (const name of WINDOW_PARAMS) {
    const value = url.searchParams.get(name);
    if (value !== null) kept.set(name, value);
  }
  const query = kept.toString();
  return `${url.pathname}${query ? `?${query}` : ''}`;
}

let restarting = false;

/**
 * Load the page again after an error React could not draw past, leaving a
 * note for the editor to open a blank project with. `stuck` when it has
 * restarted MAX_RESTARTS times in RESTART_WINDOW_MS already, or cannot count
 * the restarts at all: going round again would only loop.
 */
export function restartAfterError(now = Date.now()): 'restarting' | 'stuck' {
  if (typeof window === 'undefined') return 'stuck';
  if (restarting) return 'restarting';
  const windowKey = tabWindowKey();
  const restartsKey = keyOf(RESTARTS_KEY, windowKey);
  const before = read(restartsKey);
  const recent = (Array.isArray(before) ? before : []).filter(
    (at): at is number => typeof at === 'number' && at <= now && now - at < RESTART_WINDOW_MS
  );
  if (recent.length >= MAX_RESTARTS || !write(restartsKey, [...recent, now])) return 'stuck';

  const href = window.location.href;
  // A panel window has no project of its own, and no editor to read a note.
  if (!new URL(href).searchParams.has(PANEL_PARAM)) {
    write(keyOf(NOTE_KEY, windowKey), { ...projectAtError(href, windowKey), at: now });
  }
  restarting = true;
  window.location.replace(restartUrl(href));
  return 'restarting';
}

/** The project a note after an error names: the one on its way in, else the one in the address. */
export function projectAtError(href: string, windowKey: string | null): { projectId: string | null; name: string | null } {
  const projectId = opening?.projectId ?? text(new URL(href).searchParams.get('projectId'));
  if (!projectId) return { projectId: null, name: null };
  const name =
    (opening?.projectId === projectId ? opening.name : null) ??
    readWindowSession(windowKey)?.tabs.find((tab) => tab.projectId === projectId)?.name;
  return { projectId, name: name || null };
}

/** "Try again" on the page that stopped restarting: a fresh count and a clean address. */
export function startAgain(): void {
  if (typeof window === 'undefined') return;
  remove(keyOf(RESTARTS_KEY, tabWindowKey()));
  window.location.replace(restartUrl(window.location.href));
}

// --- what the editor says ---------------------------------------------------

/** The page that stopped restarting (src/app/error.tsx and global-error.tsx). */
export const STUCK_COPY = {
  title: 'The editor keeps stopping',
  body: 'Your projects are still saved on this device.',
  action: 'Try again',
} as const;

/** The toast for a recovery. `opened`: the blank project is on the canvas. */
export function recoveryMessage(recovery: StartupRecovery, opened: boolean): { title: string; description: string } {
  const quoted = recovery.name ? `"${recovery.name}"` : null;
  const instead = opened ? 'A blank project is open instead. ' : '';
  if (recovery.reason === 'error') {
    return {
      title: 'The editor hit an error and started over',
      description: `${instead}${quoted ? `${quoted} is still in Recent projects.` : 'Your projects are still in Recent projects.'}`,
    };
  }
  const title =
    recovery.reason === 'stopped'
      ? quoted ? `The editor stopped while opening ${quoted}` : 'The editor stopped while opening a project'
      : quoted ? `The editor stopped twice with ${quoted} open` : 'The editor stopped twice with a project open';
  return {
    title,
    description: `${instead}${quoted ?? 'The project'} is still in Recent projects, but it may need more memory than this device has.`,
  };
}
