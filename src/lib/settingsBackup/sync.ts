"use client";

// Keeping the copies of the settings file: saving one by hand, restoring one,
// and keeping them current as settings change.
//
// Kept current on their own, they follow the two savers' rules (AGENTS.md rule
// 25a). The copy in our cloud is kept unless "settingsCloudSync" is off, and
// the first one is made without asking. A copy in the user's own storage is
// kept only with "settingsAccountSync" on, and only once this computer saved
// one there by hand or restored from it: that record in `known` is its
// permission, so nothing ever creates a file in somebody's Drive unasked.
// Neither writes over a copy it has read from another computer: it stops and
// the place shows the other copy, with Restore and Save for the person to
// choose. Our cloud checks that in the same transaction as the write. Drive
// and gists cannot refuse a write, so two computers that read the same copy
// and then both save leave the later save there. Each save to them is read
// back a few seconds later, in the window that made it, a copy kept current
// is read again every few minutes, in our cloud too and after the person
// turned one down, and every place that needs no sign-in window is read once
// at each start. So the computer whose save was replaced finds the other copy
// and offers it, kept current or not. A copy the person turned down is not
// offered again, and a newer one is.
//
// An expired sign-in stops the updates too, and the session is left as it is.
// While a change waits for that sign-in, the place and the Settings button say
// to sign in again, whatever met it first: an update, a look or a save. That
// lasts until a sign-in works again, the switch goes off, or nothing is left
// to send.
//
// Only the editor's main window keeps copies current (`startSettingsSync`),
// the one writer. A project's own window saves and restores by hand only. Two
// browser tabs are two main windows of one computer. They share `known`
// through localStorage and take turns through a lock, so neither takes the
// other's save for another computer's.

import { useSyncExternalStore } from 'react';
import { subscribe as subscribeAccount } from '@/lib/account/store';
import { AccountAuthError, AccountCancelledError } from '@/lib/account/types';
import { CloudRequestError, CloudSignInRequiredError, cloudSentence } from '@/lib/cloud/types';
import { subscribeDiscoverSession } from '@/lib/discover/session';
import { readPreference, subscribePreferences } from '@/lib/editorPreferences';
import { subscribeLayout } from '@/lib/workspaceLayout';
import {
  applySettings,
  backToUndoPoint,
  collectSettings,
  makeSettingsFile,
  readSettingsFile,
  settingsFingerprint,
  undoPoint,
  type SettingsFile,
  type UndoPoint,
} from './settingsFile';
import {
  SettingsConflictError,
  SettingsPlaceMissingError,
  placeAccess,
  type PlaceAccess,
  type SettingsPlace,
} from './places';

export const SETTINGS_PLACES: readonly SettingsPlace[] = ['cloud', 'google', 'github'];

/** A copy at a place, as the UI describes it. */
export interface CopySummary {
  id: string;
  savedAt: string;
  device: string;
}

export interface PlaceStatus {
  /** The copy there as last read or written: undefined until looked at, null when there is none. */
  copy?: CopySummary | null;
  /** The copy there is not one this computer saved or restored. Keeping it current waits for the person. */
  other?: boolean;
  /** That copy is to be offered to the person, who has not answered yet. */
  offer?: boolean;
  busy?: 'reading' | 'saving' | 'restoring';
  /**
   * Why the last attempt did not work, in words. `signIn` when signing in
   * again is the way out, and `waiting` when a change waits for that sign-in
   * to be sent, which the Settings button shows as a dot.
   */
  problem?: { text: string; signIn?: boolean; waiting?: boolean };
}

/** Places found unable to keep settings, until the app starts again. */
const missing = new Set<SettingsPlace>();

function accessTo(place: SettingsPlace): PlaceAccess | null {
  return missing.has(place) ? null : placeAccess(place);
}

// --- what this computer knows of each copy ------------------------------------------

const KNOWN_KEY = 'open-screenshot-generator.settings-copies';

interface KnownCopy {
  /** The copy this computer last saved there or restored from. */
  copy?: CopySummary;
  /** The settings as they were then, to tell whether anything changed since. */
  fingerprint?: string;
  /**
   * Saves sent since, whose answer never came, by id: a window closed in the
   * middle of one, or a connection lost. One of them may be the copy there.
   */
  sent?: string[];
  /**
   * The copy from another computer that the person turned down there, by id.
   * That one is not offered again. A newer copy is, and a save or restore
   * here forgets it.
   */
  declined?: string;
}

/** Per place and account: `cloud:<id>`, `google:<id>`. */
type KnownCopies = Record<string, KnownCopy>;

const knownKey = (access: Pick<PlaceAccess, 'place' | 'account'>) => `${access.place}:${access.account}`;

function parseKnown(raw: string | null): KnownCopies {
  try {
    const parsed = JSON.parse(raw ?? '{}');
    return parsed && typeof parsed === 'object' ? (parsed as KnownCopies) : {};
  } catch {
    return {};
  }
}

function readKnown(): KnownCopies {
  try {
    return parseKnown(window.localStorage.getItem(KNOWN_KEY));
  } catch {
    return {};
  }
}

function remember(access: PlaceAccess, copy: KnownCopy | undefined): void {
  const known = readKnown();
  if (copy) known[knownKey(access)] = copy;
  else delete known[knownKey(access)];
  try {
    window.localStorage.setItem(KNOWN_KEY, JSON.stringify(known));
  } catch {
    // Kept for this window only: the next save asks again.
  }
}

function knownCopy(access: PlaceAccess): KnownCopy | undefined {
  return readKnown()[knownKey(access)];
}

/** Whether a copy is one this computer saved or restored. */
function isOurs(access: PlaceAccess, id: string): boolean {
  const known = knownCopy(access);
  return !!id && !!known && (known.copy?.id === id || !!known.sent?.includes(id));
}

/** Notes something about a copy and keeps the rest of what is known of it. */
function note(access: PlaceAccess, patch: Partial<KnownCopy>): void {
  remember(access, { ...knownCopy(access), ...patch });
}

/** One save or restore at a time across this browser's windows. */
function inTurn<T>(job: () => Promise<T>): Promise<T> {
  const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
  return locks ? locks.request('osg-settings-copies', job) : job();
}

// --- status, for the UI -----------------------------------------------------------------

/** The account each status is about, so a status from before a switch of accounts is not shown for the new one. */
let statuses: Partial<Record<SettingsPlace, PlaceStatus & { account: string }>> = {};
const listeners = new Set<() => void>();

function patchStatus(access: PlaceAccess, patch: Partial<PlaceStatus>): void {
  const next: PlaceStatus = { ...statusOf(access), ...patch };
  // A key set to undefined is taken out, so a status reads the same as the JSON that settingsPlaces compares.
  for (const key of Object.keys(next) as Array<keyof PlaceStatus>) if (next[key] === undefined) delete next[key];
  statuses = { ...statuses, [access.place]: { ...next, account: access.account } };
  listeners.forEach((listener) => listener());
}

function statusOf(access: PlaceAccess): PlaceStatus {
  const status = statuses[access.place];
  if (!status || status.account !== access.account) return {};
  const { account: _account, ...rest } = status;
  return rest;
}

const summaryOf = (file: SettingsFile): CopySummary => ({ id: file.id, savedAt: file.savedAt, device: file.device });

const needsSignIn = (error: unknown) => error instanceof AccountAuthError || error instanceof CloudSignInRequiredError;

function problemOf(error: unknown): PlaceStatus['problem'] {
  // Closing the sign-in window is an answer, not a failure.
  if (error instanceof AccountCancelledError) return undefined;
  if (needsSignIn(error)) return { text: 'Sign in again to reach this copy', signIn: true };
  if (error instanceof CloudRequestError) return { text: cloudSentence(error.message) };
  if (error instanceof Error && error.message) return { text: error.message };
  return { text: "That didn't work. Try again in a moment" };
}

/**
 * Leaves what a failed try has to say on the place's row. `doing` is for the
 * log: "Saving". A sign-in that ran out while a change waits to be sent there
 * is the ask to sign in again, whatever the try was, so the dot stays on.
 */
function showFailure(access: PlaceAccess, doing: string, error: unknown): void {
  if (error instanceof SettingsPlaceMissingError) missing.add(access.place);
  else console.error(`${doing} the settings copy failed`, access.place, error);
  if (needsSignIn(error) && waitsToSend(access)) {
    lapsed.add(knownKey(access));
    patchStatus(access, { busy: undefined, problem: SIGN_IN_TO_UPDATE });
    return;
  }
  // Closing the sign-in window says nothing about the copy, so an ask that stood stays.
  patchStatus(access, { busy: undefined, problem: problemOf(error) ?? askKept(access) });
}

/** The ask to sign in, kept while a place is busy, so the dot does not blink off while it works. */
function askKept(access: PlaceAccess): PlaceStatus['problem'] {
  const { problem } = statusOf(access);
  return problem?.waiting ? problem : undefined;
}

/** Follows this computer's other windows: a copy saved or restored in one, or an offer turned down, shows in all. */
function followOtherWindows(event: StorageEvent): void {
  if (event.key !== KNOWN_KEY) return;
  const before = parseKnown(event.oldValue);
  for (const place of SETTINGS_PLACES) {
    const access = accessTo(place);
    const known = access && knownCopy(access);
    if (!known) continue;
    if (known.copy && known.copy.id !== before[knownKey(access)]?.copy?.id) {
      patchStatus(access, { copy: known.copy, other: false, offer: undefined, problem: undefined });
    } else if (known.declined && known.declined === statusOf(access).copy?.id && statusOf(access).offer) {
      patchStatus(access, { offer: undefined });
    }
  }
}

export interface PlaceView {
  place: SettingsPlace;
  /** Signed in there, so it can be used. */
  available: boolean;
  /** Whether it can keep settings at all, signed in or not. */
  supported: boolean;
  status: PlaceStatus;
}

function snapshotPlaces(): PlaceView[] {
  return SETTINGS_PLACES.map((place) => {
    const access = accessTo(place);
    return { place, available: !!access, supported: !missing.has(place), status: access ? statusOf(access) : {} };
  });
}

let placesCache: { key: string; value: PlaceView[] } | null = null;

/** Every place, whether it can be used and what it holds. */
export function settingsPlaces(): PlaceView[] {
  const value = snapshotPlaces();
  const key = JSON.stringify(value);
  if (placesCache?.key !== key) placesCache = { key, value };
  return placesCache.value;
}

function subscribePlaces(listener: () => void): () => void {
  listeners.add(listener);
  const offAccount = subscribeAccount(listener);
  const offCloud = subscribeDiscoverSession(listener);
  window.addEventListener('storage', followOtherWindows);
  return () => {
    listeners.delete(listener);
    offAccount();
    offCloud();
    if (!listeners.size) window.removeEventListener('storage', followOtherWindows);
  };
}

const NO_PLACES: PlaceView[] = [];

/** The same, live. */
export function useSettingsPlaces(): PlaceView[] {
  return useSyncExternalStore(subscribePlaces, settingsPlaces, () => NO_PLACES);
}

const signInNeeded = () => settingsPlaces().some((view) => view.available && !!view.status.problem?.waiting);

/** Whether a change to a copy waits for the person to sign in again, for the mark on the Settings button. */
export function useSettingsSignInNeeded(): boolean {
  return useSyncExternalStore(subscribePlaces, signInNeeded, () => false);
}

// --- by hand ------------------------------------------------------------------------------

/**
 * Reads what a place holds now, and offers a copy another computer saved
 * there unless the person turned that one down. Leaves alone a place that
 * could open a sign-in window, which only a click may do.
 */
export async function lookAt(place: SettingsPlace): Promise<void> {
  const access = accessTo(place);
  if (!access?.quiet) return;
  patchStatus(access, { busy: 'reading', problem: askKept(access) });
  try {
    const text = await access.read();
    signedInAgain(access);
    lastRead.set(place, Date.now());
    // A copy a newer version saved throws here, and the problem says so.
    const file = text ? readSettingsFile(text) : null;
    const other = !!file && !isOurs(access, file.id);
    patchStatus(access, { busy: undefined, copy: file ? summaryOf(file) : null, other, offer: undefined, problem: undefined });
    offerOther(access);
  } catch (error) {
    showFailure(access, 'Reading', error);
  }
}

/**
 * Writes the settings to a place as they are now. `sent` names the save
 * before it goes, so a copy that landed without its answer coming back is
 * known for this computer's own the next time it is met.
 */
async function writeTo(access: PlaceAccess, replace = false): Promise<void> {
  const settings = collectSettings();
  const file = makeSettingsFile(settings);
  const text = JSON.stringify(file, null, 2);
  const known = knownCopy(access);
  note(access, { sent: [...(known?.sent ?? []), file.id].slice(-5) });
  try {
    await access.write(text, replace ? null : known?.copy?.id ?? '');
  } catch (error) {
    const there = error instanceof SettingsConflictError ? error.copy?.id : undefined;
    if (!there || !known?.sent?.includes(there)) throw error;
    await access.write(text, there);
  }
  const copy = summaryOf(file);
  remember(access, { copy, fingerprint: settingsFingerprint(settings) });
  signedInAgain(access);
  patchStatus(access, { copy, other: false, offer: undefined, problem: undefined });
  if (access.place !== 'cloud') readBackLater(access.place, known?.copy?.id);
}

/**
 * Marks a place as holding another computer's copy, which the person decides
 * about. Finding it took a sign-in that works, and nothing is sent over it,
 * so no sign-in is waited for there any more.
 */
function showOther(access: PlaceAccess, error: SettingsConflictError): void {
  signedInAgain(access);
  const copy = error.copy ? summaryOf(error.copy) : statusOf(access).copy;
  patchStatus(access, { busy: undefined, other: true, copy, problem: undefined });
}

/**
 * Saves the settings to a place by hand. Without `replace`, a copy another
 * computer saved there stops it with SettingsConflictError, for the UI to ask.
 */
export async function saveSettingsTo(place: SettingsPlace, options: { replace?: boolean } = {}): Promise<void> {
  const access = accessTo(place);
  if (!access) return;
  patchStatus(access, { busy: 'saving', problem: askKept(access) });
  try {
    await inTurn(() => writeTo(access, options.replace));
    patchStatus(access, { busy: undefined });
  } catch (error) {
    if (error instanceof SettingsConflictError) {
      showOther(access, error);
      offerOther(access);
    } else showFailure(access, 'Saving', error);
    throw error;
  }
}

export interface Restored {
  file: SettingsFile;
  /** Puts back the settings as they were before, and the place as this computer knew it. */
  undo: () => void;
}

/** Puts a file's settings in place and returns how things were. */
function restoreFile(file: SettingsFile): UndoPoint {
  const point = undoPoint();
  applySettings(file.settings);
  return point;
}

/** Restores the copy at a place. Null when there is none. */
export async function restoreSettingsFrom(place: SettingsPlace): Promise<Restored | null> {
  const access = accessTo(place);
  if (!access) return null;
  patchStatus(access, { busy: 'restoring', problem: askKept(access) });
  try {
    return await inTurn(async () => {
      const text = await access.read();
      signedInAgain(access);
      if (!text) {
        patchStatus(access, { busy: undefined, copy: null, other: false, offer: undefined, problem: undefined });
        return null;
      }
      const file = readSettingsFile(text);
      const before = knownCopy(access);
      const point = restoreFile(file);
      const copy = summaryOf(file);
      remember(access, { copy, fingerprint: settingsFingerprint(collectSettings()) });
      patchStatus(access, { busy: undefined, copy, other: false, offer: undefined, problem: undefined });
      return {
        file,
        undo: () => {
          backToUndoPoint(point);
          // The copy there is still the restored one, which this computer did
          // not save: keeping it current waits again, so the undo is not sent
          // over it. And it was turned down.
          remember(access, before);
          note(access, { declined: file.id });
          patchStatus(access, { other: !isOurs(access, file.id) });
        },
      };
    });
  } catch (error) {
    showFailure(access, 'Restoring', error);
    throw error;
  }
}

/** Restores settings from a file the person picked. Throws SettingsFileError for one that cannot be used. */
export function restoreSettingsFromText(text: string): Restored {
  const file = readSettingsFile(text);
  const point = restoreFile(file);
  return { file, undo: () => backToUndoPoint(point) };
}

/** The settings as a file to keep on the computer. */
export function settingsFileText(): string {
  return JSON.stringify(makeSettingsFile(), null, 2);
}

// --- kept current ---------------------------------------------------------------------------

/** After the last change, before a copy is written. */
const SETTLE_MS = 4_000;
/** Settings changed in another window, or by a component that keeps its own, are noticed by looking this often. */
const LOOK_MS = 30_000;
/** A gist keeps every write in its history, and Drive counts requests: own storage is written at most this often. */
const OWN_STORAGE_GAP_MS = 60_000;
/** After a failure that may pass (offline, a busy server), longer each time. */
const RETRY_MS = [60_000, 120_000, 300_000, 600_000];
/** After the start, before looking for a copy another computer saved. */
const FIRST_LOOK_MS = 10_000;
/** After a save to the user's own storage, before it is read back. */
const READ_BACK_MS = 5_000;
/** How often a copy that is kept current is read again, for one another computer saved there since. */
const RECHECK_MS = 5 * 60_000;
/** The same, after a sign-in. */
const SIGN_IN_LOOK_MS = 2_000;

const lastWrite = new Map<SettingsPlace, number>();
const failures = new Map<SettingsPlace, { count: number; until: number }>();
/** Places whose sign-in lapsed. Nothing is tried there again until somebody signs in or a save there works. */
const lapsed = new Set<string>();
let running = false;

const SIGN_IN_TO_UPDATE: NonNullable<PlaceStatus['problem']> = {
  text: 'Sign in again to keep this copy up to date',
  signIn: true,
  waiting: true,
};

/** When each place was last read. One never read yet is left to the look at the start. */
const lastRead = new Map<SettingsPlace, number>();
/** The read back each place waits for, and the copy that save replaced. */
const readBacks = new Map<SettingsPlace, number>();
const replacedBy = new Map<SettingsPlace, string | undefined>();

/**
 * Reads a save back a few seconds later, in whichever window made it: a
 * project's own window saves from its Settings too, and any copy found is
 * offered there.
 */
function readBackLater(place: SettingsPlace, replaced: string | undefined): void {
  window.clearTimeout(readBacks.get(place));
  replacedBy.set(place, replaced);
  readBacks.set(
    place,
    window.setTimeout(() => {
      readBacks.delete(place);
      void readBack(place);
    }, READ_BACK_MS)
  );
}

/**
 * Reads a copy back, after a save or every few minutes. One from another
 * computer is a save that replaced this computer's, or a newer one than the
 * copy the person turned down: the place shows it and offers it. The copy
 * this computer's last save replaced means the read came before that save
 * could be seen, and changes nothing. Under the lock, so a save from another
 * window of this computer is never taken for another computer's.
 */
async function readBack(place: SettingsPlace): Promise<void> {
  const access = accessTo(place);
  if (!access?.quiet) return;
  lastRead.set(place, Date.now());
  try {
    await inTurn(async () => {
      if (statusOf(access).busy) return;
      const text = await access.read();
      const file = text ? readSettingsFile(text) : null;
      if (!file || isOurs(access, file.id) || file.id === replacedBy.get(place)) return;
      patchStatus(access, { other: true, copy: summaryOf(file), problem: undefined });
      offerOther(access);
    });
  } catch (error) {
    // Nothing else changes on a failed read. The next one is a few minutes away.
    if (error instanceof SettingsPlaceMissingError) showFailure(access, 'Reading back', error);
    else console.error('Reading back the settings copy failed', place, error);
  }
}

function keepingCurrent(access: PlaceAccess): boolean {
  if (access.place === 'cloud') return readPreference('settingsCloudSync');
  return readPreference('settingsAccountSync') && !!knownCopy(access)?.copy;
}

/** The settings changed since the copy there was saved or restored. */
const behind = (access: PlaceAccess) => knownCopy(access)?.fingerprint !== settingsFingerprint(collectSettings());

/**
 * A change waits to be sent to a copy kept current. Not while another
 * computer's copy there waits for the person: nothing is sent over it.
 */
const waitsToSend = (access: PlaceAccess) => keepingCurrent(access) && behind(access) && !statusOf(access).other;

/** A read or a write there went through, so its sign-in works again: what waits there is sent at the next round. */
function signedInAgain(access: PlaceAccess): void {
  if (lapsed.delete(knownKey(access))) schedule();
}

/** Writes each place whose copy is behind the settings. Returns the delay after which to look again, if any. */
async function keepCurrent(): Promise<number | null> {
  let again: number | null = null;
  const lookAgainIn = (ms: number) => {
    again = again === null ? ms : Math.min(again, ms);
  };
  for (const place of SETTINGS_PLACES) {
    const access = accessTo(place);
    if (!access) continue;
    const status = statusOf(access);
    const lapsedHere = lapsed.has(knownKey(access));
    const kept = keepingCurrent(access);
    // Nothing is sent with the switch off, with nothing changed, or over
    // another computer's copy, which waits for the person: no sign-in is
    // waited for then. A copy kept current is still read every few minutes,
    // for a newer one another computer saved there.
    if (!kept || !behind(access) || status.other) {
      if (status.problem?.waiting) patchStatus(access, { problem: undefined });
      const read = lastRead.get(place);
      if (kept && access.quiet && !lapsedHere && read !== undefined && Date.now() - read >= RECHECK_MS) await readBack(place);
      continue;
    }
    if (status.busy) continue;
    if (lapsedHere || !access.quiet) {
      // The sign-in ran out, or a browser's Google sign-in needs renewing,
      // which may open a window. Only a click may do that, so the place asks
      // for one.
      if (!status.problem?.waiting) patchStatus(access, { problem: SIGN_IN_TO_UPDATE });
      continue;
    }
    const now = Date.now();
    const wait = Math.max(
      (failures.get(place)?.until ?? 0) - now,
      place === 'cloud' ? 0 : (lastWrite.get(place) ?? 0) + OWN_STORAGE_GAP_MS - now
    );
    if (wait > 0) {
      lookAgainIn(wait);
      continue;
    }
    const previous = lastWrite.get(place);
    lastWrite.set(place, now);
    try {
      await inTurn(async () => {
        // Another window may have sent these while this one waited its turn.
        if (behind(access)) await writeTo(access);
      });
      failures.delete(place);
    } catch (error) {
      if (error instanceof SettingsConflictError) {
        showOther(access, error);
        offerOther(access);
        continue;
      }
      if (needsSignIn(error)) {
        // Nothing is tried there again until somebody signs in. The sign-in
        // turned this write away, so nothing was sent, and the first write
        // after the next sign-in need not wait out the gap.
        lapsed.add(knownKey(access));
        if (previous === undefined) lastWrite.delete(place);
        else lastWrite.set(place, previous);
      }
      if (!keepingCurrent(access) && !(error instanceof SettingsPlaceMissingError)) {
        // Turned off while it was under way: the row says nothing of an update nobody wants now.
        console.error('Updating the settings copy failed', place, error);
        continue;
      }
      // With a change waiting, a sign-in that ran out is the ask to sign in again.
      showFailure(access, 'Updating', error);
      if (!needsSignIn(error) && !(error instanceof SettingsPlaceMissingError)) {
        const count = (failures.get(place)?.count ?? 0) + 1;
        const delay = RETRY_MS[Math.min(count, RETRY_MS.length) - 1];
        failures.set(place, { count, until: Date.now() + delay });
        lookAgainIn(delay);
      }
    }
  }
  return again;
}

/** Has another computer's copy offered to the person, unless they turned that copy down. */
function offerOther(access: PlaceAccess): void {
  const { other, copy } = statusOf(access);
  if (other && copy && knownCopy(access)?.declined !== copy.id) patchStatus(access, { offer: true });
}

/** The person wants the settings they have here, not the copy they were offered. A newer one is offered again. */
export function declineOffer(place: SettingsPlace): void {
  const access = accessTo(place);
  if (!access) return;
  note(access, { declined: statusOf(access).copy?.id });
  patchStatus(access, { offer: undefined });
}

let timer: number | undefined;
let busy = false;
let pending = false;

function schedule(delay = SETTLE_MS): void {
  if (!running) return;
  window.clearTimeout(timer);
  timer = window.setTimeout(() => void run(), delay);
}

async function run(): Promise<void> {
  if (busy) {
    pending = true;
    return;
  }
  busy = true;
  try {
    const again = await keepCurrent();
    if (again !== null) schedule(again);
  } finally {
    busy = false;
    if (pending) {
      pending = false;
      schedule();
    }
  }
}

/**
 * Looks once at each place for a copy another computer saved: one on a new
 * computer after signing in, or one saved over this computer's while it was
 * off. lookAt offers it. A place already read is looked at again only while
 * its row asks for a sign-in, so the ask ends once a new sign-in works: with
 * nothing to send there, no update would try it, and the next look of the
 * loop's own can be minutes away.
 */
async function lookForOtherCopies(): Promise<void> {
  for (const place of SETTINGS_PLACES) {
    const access = accessTo(place);
    if (!access || !access.quiet) continue;
    const { copy, problem } = statusOf(access);
    if (copy !== undefined && !problem?.signIn) continue;
    await lookAt(place);
  }
}

/** Takes the ask to sign in off a place whose copy is no longer kept current, as soon as its switch goes off. */
function dropAsks(): void {
  for (const place of SETTINGS_PLACES) {
    const access = accessTo(place);
    if (access && statusOf(access).problem?.waiting && !keepingCurrent(access)) patchStatus(access, { problem: undefined });
  }
}

/**
 * Starts keeping the copies current, in the editor's main window. Returns the
 * stop.
 */
export function startSettingsSync(): () => void {
  if (running || typeof window === 'undefined') return () => {};
  running = true;
  const lookForOthers = () => void lookForOtherCopies().catch((error) => console.error('Looking for settings copies failed', error));
  const changed = () => {
    dropAsks();
    schedule();
  };
  const signedIn = () => {
    lapsed.clear();
    schedule();
    window.setTimeout(lookForOthers, SIGN_IN_LOOK_MS);
  };
  const hidden = () => {
    if (document.visibilityState === 'hidden') void run();
  };
  const offPreferences = subscribePreferences(changed);
  const offLayout = subscribeLayout(changed);
  const offAccount = subscribeAccount(signedIn);
  const offCloud = subscribeDiscoverSession(signedIn);
  const look = window.setInterval(() => schedule(0), LOOK_MS);
  document.addEventListener('visibilitychange', hidden);
  const first = window.setTimeout(lookForOthers, FIRST_LOOK_MS);
  return () => {
    running = false;
    window.clearTimeout(timer);
    window.clearTimeout(first);
    readBacks.forEach((id) => window.clearTimeout(id));
    readBacks.clear();
    window.clearInterval(look);
    document.removeEventListener('visibilitychange', hidden);
    offPreferences();
    offLayout();
    offAccount();
    offCloud();
  };
}
