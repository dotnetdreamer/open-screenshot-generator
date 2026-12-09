// The Discover sign-in: where the community token lives, and how it is got.
//
// There is no second password to remember. The editor already signs people in
// to Google or GitHub for "save to your own storage" (src/lib/account), and this
// module takes the access token that sign-in already produced and swaps it for a
// PocketBase one at /api/openscreengen/auth/{google,github}. The server verifies the token
// with the provider and checks it was issued to this app before it mints
// anything: see infra/vps/pb-hooks/040_auth.pb.js.
//
// Somebody with neither account signs in with a code sent by email instead
// (infra/vps/pb-hooks/045_email_auth.pb.js). That session has no storage
// account behind it, so it stands on its own: connecting or dropping storage
// leaves it alone, and the token is traded for a fresh one once a day while it
// still works, because there is no provider token to mint it again from. When
// the box stops taking it, the address is kept as a lapsed sign-in, so storage
// connected beside it cannot quietly become the account (LapsedEmailSignIn).
//
// Three consequences worth stating, because they are the whole shape of the
// feature:
//
//   1. **Signed out is a supported state, not an error.** Every read works
//      without a token. Guests browse, search, open posts and read comments;
//      they cannot post, comment, like, save or follow. That split is enforced
//      on the server — this module only decides which buttons to show.
//   2. **Connecting storage is what signs you in.** Somebody who has connected
//      Drive or GitHub gets a community session on their next visit to Discover
//      without being asked anything.
//   3. **With no backend configured, Discover is simply off.** The whole feature
//      keys off NEXT_PUBLIC_DISCOVER_URL, so a fork of this repo with no VPS
//      builds and runs exactly as before, minus one dialog.

import { useCallback, useEffect, useState } from 'react';
import { getSession as getAccountSession, subscribe as subscribeAccount } from '@/lib/account/store';
import type { AccountSession } from '@/lib/account/types';
import type { DiscoverAuthor } from '@/types/discover';
import { momentAfter, msUntil, readClocks, type Moment } from './clocks';
import { readChallenge, type HumanCheckChallenge, type HumanCheckProof } from './humanCheck';

/**
 * Where the community backend lives. Empty means the feature is off.
 *
 * A build-time value, like every other NEXT_PUBLIC_ here, because a static
 * export has nothing to read at runtime. Trailing slashes are stripped so
 * `${BASE}/api/...` cannot become a double slash, which PocketBase's router
 * treats as a different (missing) route.
 */
export const DISCOVER_URL = (process.env.NEXT_PUBLIC_DISCOVER_URL ?? '').trim().replace(/\/+$/, '');

/** True when this build has a backend to talk to at all. */
export function isDiscoverConfigured(): boolean {
  return !!DISCOVER_URL;
}

const STORAGE_KEY = 'open-screenshot-generator.discover.session';
const LAPSED_KEY = 'open-screenshot-generator.discover.lapsed';

export interface DiscoverSession {
  token: string;
  viewer: DiscoverAuthor;
  /**
   * Where the token came from.
   *
   * `google` and `github` were swapped for the connected storage account, so a
   * change of account re-swaps and signing out of storage ends them. `email`
   * came from a code and has no storage account behind it.
   */
  provider: 'google' | 'github' | 'email';
  /**
   * The provider account id this token was minted from, or the account id on
   * the box for an `email` session.
   *
   * Signing out of Drive and into somebody else's GitHub has to drop this
   * session rather than keep posting as the first person, and comparing ids is
   * how that is noticed without a round trip.
   */
  accountId: string;
  /** The address an `email` session signed in with, for the account view. */
  email?: string;
  /** An `email` account with no name yet. The account view offers to add one. */
  needsName?: boolean;
  /** When an `email` token was minted or last refreshed, in epoch ms. */
  issuedAt?: number;
}

/**
 * An email account whose session the box stopped taking, kept until the person
 * signs in again or signs out.
 *
 * An email session has no storage account behind it, but somebody signed in by
 * email can still have Drive or GitHub connected for saving. When the email
 * token dies, nothing would otherwise be left to say who this person is on the
 * box, and the next reconcile would swap the storage token for a session: a
 * different account, with other cloud projects, that nobody chose. While this
 * is set, storage signs nobody in to the box, and the account view offers a
 * new code for this address.
 */
export interface LapsedEmailSignIn {
  email: string;
  /** The account on the box, for telling a sign-in back to it apart. */
  accountId: string;
  name: string;
}

/** What the server says the box will accept right now. */
export interface DiscoverCapabilities {
  enabled: boolean;
  writes: boolean;
  signin: boolean;
  google: boolean;
  github: boolean;
  githubPat: boolean;
  /**
   * Whether this box will also store editable projects (src/lib/cloud).
   *
   * Its own switch on the server rather than a facet of `enabled`: the feed and
   * cloud projects are separate features that happen to share a box and an
   * account. Absent from an older backend's answer, which is why every reader
   * treats `undefined` as "on" rather than as "off" — a box that predates the
   * feature answers 404 on the routes anyway, and defaulting to off would hide
   * the feature on a box that has it.
   */
  cloudProjects?: boolean;
  /**
   * Sign-in by emailed code. True only when the box can send mail, and absent
   * from a backend that predates it, so `undefined` hides the form.
   */
  email?: boolean;
  /**
   * Seconds until the email door opens again, while it is shut because the box
   * could not send mail. The answer is asked for again then.
   */
  emailRetryAfter?: number | null;
  /**
   * When that pause ends, on both of this device's clocks (clocks.ts), worked
   * out from `emailRetryAfter` when the answer came in. The box is asked again
   * then. Only sending codes waits for it: the box still takes a code that was
   * already sent.
   */
  emailPausedUntil?: Moment;
  /** How many projects one account may keep in the cloud. Absent when cloud saving is off. */
  cloudProjectLimit?: number;
  note?: string;
}

let current: DiscoverSession | null = null;
let lapsed: LapsedEmailSignIn | null = null;
let hydrated = false;
const listeners = new Set<() => void>();

/**
 * Make the viewer's picture something an `<img>` can actually load.
 *
 * The box hands back a server-relative path (`/api/files/users/...`), which is
 * right: the same record then renders against a local box and the live one
 * without either side rewriting anything. Every OTHER consumer resolves it on
 * the way in (see api.ts), but the viewer on the session was going out raw, so
 * anything that rendered it pointed at the EDITOR's origin and got a 404 and a
 * broken-image glyph. Resolved here, once, so nobody has to remember.
 */
function normalizeViewer(viewer: DiscoverAuthor): DiscoverAuthor {
  if (!viewer?.avatarUrl) return viewer;
  const resolved = discoverUrl(viewer.avatarUrl);
  return resolved === viewer.avatarUrl ? viewer : { ...viewer, avatarUrl: resolved };
}

function read(): DiscoverSession | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<DiscoverSession>;
    if (!parsed.token || !parsed.viewer?.id) return null;
    // Sessions stored before this was fixed hold the raw path, so the repair
    // happens on the way out rather than only at sign-in.
    return { ...parsed, viewer: normalizeViewer(parsed.viewer) } as DiscoverSession;
  } catch {
    return null;
  }
}

function write(session: DiscoverSession | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (session) window.localStorage.setItem(STORAGE_KEY, JSON.stringify(session));
    else window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Private mode or a full quota: the sign-in holds for this tab only.
  }
}

function readLapsed(): LapsedEmailSignIn | null {
  if (typeof window === 'undefined') return null;
  try {
    const parsed = JSON.parse(window.localStorage.getItem(LAPSED_KEY) ?? 'null') as Partial<LapsedEmailSignIn> | null;
    if (!parsed?.email) return null;
    return { email: String(parsed.email), accountId: String(parsed.accountId ?? ''), name: String(parsed.name ?? '') };
  } catch {
    return null;
  }
}

function writeLapsed(value: LapsedEmailSignIn | null): void {
  lapsed = value;
  if (typeof window === 'undefined') return;
  try {
    if (value) window.localStorage.setItem(LAPSED_KEY, JSON.stringify(value));
    else window.localStorage.removeItem(LAPSED_KEY);
  } catch {
    // As with the session: it holds for this tab only.
  }
}

function hydrate(): void {
  if (hydrated) return;
  hydrated = true;
  current = read();
  lapsed = readLapsed();
}

export function getDiscoverSession(): DiscoverSession | null {
  hydrate();
  return current;
}

/** Any session at all means the person is signed in again, so a lapsed email sign-in is forgotten. */
export function setDiscoverSession(session: DiscoverSession | null): void {
  hydrate();
  current = session;
  write(session);
  if (session && lapsed) writeLapsed(null);
  listeners.forEach((fn) => fn());
}

/**
 * Drop a session the box no longer takes.
 *
 * An email session leaves its address behind as a lapsed sign-in (see
 * LapsedEmailSignIn), so storage connected beside it cannot quietly become the
 * account. Signing out on purpose is signOutOfDiscover.
 */
export function clearDiscoverSession(): void {
  hydrate();
  const ending = current;
  if (ending?.provider === 'email' && ending.email) {
    writeLapsed({ email: ending.email, accountId: ending.accountId, name: ending.viewer?.name ?? '' });
  }
  setDiscoverSession(null);
}

/**
 * Drop the session a request was refused with, if it is still the one signed in.
 *
 * A request can come back after somebody switched accounts. Its 401 is about
 * the account it went out as, and clearing whatever is signed in by then would
 * sign out the account that replaced it.
 */
export function clearRefusedSession(refused: DiscoverSession | null): void {
  if (refused && getDiscoverSession()?.token === refused.token) clearDiscoverSession();
}

/** Sign out on purpose: the session and any lapsed email sign-in both go. */
export function signOutOfDiscover(): void {
  hydrate();
  writeLapsed(null);
  setDiscoverSession(null);
}

/** The email account whose sign-in ended, while nobody has signed in or out since. */
export function getLapsedEmailSignIn(): LapsedEmailSignIn | null {
  hydrate();
  return lapsed;
}

/** Let storage sign in to the box again, for somebody who chose a different way in. */
export function forgetLapsedEmailSignIn(): void {
  hydrate();
  if (!lapsed) return;
  writeLapsed(null);
  listeners.forEach((fn) => fn());
}

export function subscribeDiscoverSession(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The Authorization header, or nothing at all when signed out. */
export function authHeaders(): Record<string, string> {
  return authHeadersFor(getDiscoverSession());
}

/** The Authorization header of one session, so a run of requests all go out as the same account. */
export function authHeadersFor(session: DiscoverSession | null): Record<string, string> {
  return session ? { Authorization: `Bearer ${session.token}` } : {};
}

/**
 * Join a server-relative path to the backend.
 *
 * Every image the API hands back is a path (`/api/files/posts/...`) rather than
 * an absolute URL, so the same record renders against a box running on
 * localhost and against the live one without either side rewriting anything.
 */
export function discoverUrl(path: string): string {
  if (!path) return '';
  if (/^(https?:|blob:|data:)/i.test(path)) return path;
  return `${DISCOVER_URL}${path.startsWith('/') ? path : `/${path}`}`;
}

// ---------------------------------------------------------------------------
// Signing in
// ---------------------------------------------------------------------------

/** Raised when the backend refuses the exchange for a reason worth showing. */
export class DiscoverAuthError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'DiscoverAuthError';
    this.status = status;
  }
}

const NO_CAPABILITIES: DiscoverCapabilities = {
  enabled: false,
  writes: false,
  signin: false,
  google: false,
  github: false,
  githubPat: false,
};

let capabilitiesPromise: Promise<DiscoverCapabilities> | null = null;
let capabilitiesAskedAt: Moment | null = null;
let lastCapabilities: DiscoverCapabilities | null = null;
let capabilitiesRecheck: ReturnType<typeof setTimeout> | null = null;
const capabilityListeners = new Set<(value: DiscoverCapabilities) => void>();

/**
 * Which doors the box has open.
 *
 * Cached in a module promise rather than per component, so the dialog, the start
 * panel and the toolbar all share one request. A failure resolves to everything
 * off rather than rejecting: a backend that is down should render as "Discover
 * is unavailable", not as an unhandled rejection in three components.
 *
 * Asked again by refreshDiscoverCapabilities, and by itself when the box says
 * the email door is shut for a while (`emailRetryAfter`), so a tab opened during
 * a mail outage offers the form once the outage is over.
 */
export function discoverCapabilities(): Promise<DiscoverCapabilities> {
  if (!isDiscoverConfigured()) return Promise.resolve({ ...NO_CAPABILITIES });
  return capabilitiesPromise ?? askForCapabilities();
}

/** Ask the box again, unless the last answer is younger than `maxAgeMs`. */
export function refreshDiscoverCapabilities(maxAgeMs = 0): Promise<DiscoverCapabilities> {
  if (!isDiscoverConfigured()) return discoverCapabilities();
  const fresh = capabilitiesAskedAt !== null && askedWithin(capabilitiesAskedAt, maxAgeMs);
  if (capabilitiesPromise && fresh) return capabilitiesPromise;
  return askForCapabilities();
}

/**
 * Less than `ms` ago on both clocks (clocks.ts). A clock set back can make an
 * old answer look a second old, or seem to come from the future, which counts
 * as old too.
 */
function askedWithin(askedAt: Moment, ms: number): boolean {
  const now = readClocks();
  return [now.wall - askedAt.wall, now.page - askedAt.page].every((age) => age >= 0 && age < ms);
}

/** Every new answer about the box's doors, after the first. */
export function subscribeDiscoverCapabilities(listener: (value: DiscoverCapabilities) => void): () => void {
  capabilityListeners.add(listener);
  return () => capabilityListeners.delete(listener);
}

/** A fresh answer, with the end of its email pause on this device's clocks. */
function withPauseEnd(value: DiscoverCapabilities): DiscoverCapabilities {
  const wait = Number(value.emailRetryAfter);
  return value.email === false && wait > 0 ? { ...value, emailPausedUntil: momentAfter(wait * 1000) } : value;
}

/** Once a pause should be over and the box was not reached: soonest and latest next check. */
const OVERDUE_RECHECK_MS = { soonest: 5_000, latest: 60_000 };

/**
 * How long until the box is asked again about a pause in sending codes, or null
 * when there is none.
 *
 * Timed from the end of the pause, never from `emailRetryAfter` again: a check
 * that fails keeps the last answer, and that wait would start over from the
 * failure. A check that fails after the end means the box was not reached when
 * it should be back, so the next one is soon, then further apart (half the time
 * since the end) while it stays out of reach. Read on both clocks (clocks.ts),
 * so a clock set back during the pause cannot hold a check for an hour.
 */
function pauseRecheckDelay(value: DiscoverCapabilities): number | null {
  const end = value.emailPausedUntil;
  if (value.email !== false || !end) return null;
  const left = msUntil(end);
  if (left > 0) return Math.min(left, 3_600_000) + 1_000;
  return Math.min(OVERDUE_RECHECK_MS.latest, Math.max(OVERDUE_RECHECK_MS.soonest, -left / 2));
}

function askForCapabilities(): Promise<DiscoverCapabilities> {
  capabilitiesAskedAt = readClocks();
  const promise: Promise<DiscoverCapabilities> = fetch(`${DISCOVER_URL}/api/openscreengen/auth/methods`)
    .then((response) => (response.ok ? response.json() : Promise.reject(new Error('unavailable'))))
    .then(withPauseEnd)
    // A box that answered before and not now keeps its last answer, so one
    // failed check does not take the sign-in buttons away.
    .catch(() => lastCapabilities ?? { ...NO_CAPABILITIES })
    .then((value: DiscoverCapabilities) => {
      if (capabilitiesPromise !== promise) return value;
      lastCapabilities = value;
      if (capabilitiesRecheck) clearTimeout(capabilitiesRecheck);
      capabilitiesRecheck = null;
      const delay = pauseRecheckDelay(value);
      if (delay !== null) capabilitiesRecheck = setTimeout(() => void askForCapabilities(), delay);
      capabilityListeners.forEach((listener) => listener(value));
      return value;
    });
  capabilitiesPromise = promise;
  return promise;
}

/**
 * The exchange in flight, keyed on the storage account it is for.
 *
 * Every mounted useDiscoverSession hears the same storage sign-in and calls
 * signInToDiscover at the same moment. Sharing one request keeps a first sign-in
 * from sending two or three: the first would create the account and the others
 * would fail the server's unique email check with a 500.
 */
let pendingExchange: { key: string; promise: Promise<DiscoverSession> } | null = null;

/**
 * Swap the connected storage account for a community session.
 *
 * Returns null when there is nothing to swap — no backend, or nobody connected —
 * which is the ordinary signed-out case and not a failure. Throws only when the
 * exchange was attempted and refused, so a caller can tell "you are a guest"
 * from "the door said no". Callers that ask for the same account while an
 * exchange is in flight share it.
 */
export async function signInToDiscover(): Promise<DiscoverSession | null> {
  if (!isDiscoverConfigured()) return null;

  // Signed in with a code already. That session is the one to keep.
  const existing = getDiscoverSession();
  if (existing?.provider === 'email') return existing;
  // Signed in with a code before, and that sign-in ran out. The person is that
  // account until they sign in again or sign out; the storage connected beside
  // it may be somebody else's account on the box.
  if (getLapsedEmailSignIn()) return null;

  const account = getAccountSession();
  if (!account?.accessToken) return null;

  const key = `${account.provider}:${account.account.id}`;
  if (pendingExchange && pendingExchange.key === key) return pendingExchange.promise;

  const promise = exchangeAccountToken(account).finally(() => {
    if (pendingExchange?.promise === promise) pendingExchange = null;
  });
  pendingExchange = { key, promise };
  return promise;
}

async function exchangeAccountToken(account: AccountSession): Promise<DiscoverSession> {
  const response = await fetch(`${DISCOVER_URL}/api/openscreengen/auth/${account.provider}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ accessToken: account.accessToken }),
  }).catch(() => null);

  if (!response) {
    throw new DiscoverAuthError('The community backend could not be reached.', 0);
  }

  const payload = await response.json().catch(() => ({}) as Record<string, unknown>);
  if (!response.ok) {
    throw new DiscoverAuthError(
      typeof payload.error === 'string' ? payload.error : 'That sign-in was refused.',
      response.status
    );
  }

  const session: DiscoverSession = {
    token: String(payload.token ?? ''),
    viewer: normalizeViewer(payload.record as DiscoverAuthor),
    provider: account.provider,
    accountId: account.account.id,
  };
  if (!session.token || !session.viewer?.id) {
    throw new DiscoverAuthError('That sign-in came back incomplete.', response.status);
  }

  // A code sign-in that finished while this was on its way wins.
  const meanwhile = getDiscoverSession();
  if (meanwhile?.provider === 'email') return meanwhile;
  // So does one that ended meanwhile: this account was never chosen over it.
  if (getLapsedEmailSignIn()) {
    throw new DiscoverAuthError('Sign in again with your email code', 401);
  }

  setDiscoverSession(session);
  return session;
}

// ---------------------------------------------------------------------------
// Signing in with a code sent by email
// ---------------------------------------------------------------------------

/**
 * Why the code door said no, for the sign-in screen to put in its own words.
 *
 * The server's `reason` where it gives one, plus `network` for a box that could
 * not be reached and `unknown` for everything else. `captcha` is the human
 * check (humanCheck.ts): the box wants a solved puzzle with the next try.
 */
export type EmailSignInReason =
  | 'invalid'
  | 'wait'
  | 'address'
  | 'ip'
  | 'busy'
  | 'off'
  | 'send'
  | 'format'
  | 'expired'
  | 'locked'
  | 'wrong'
  | 'used'
  | 'github_account'
  | 'google_account'
  | 'banned'
  | 'captcha'
  | 'network'
  | 'unknown';

const EMAIL_REASONS = new Set<EmailSignInReason>([
  'invalid', 'wait', 'address', 'ip', 'busy', 'off', 'send', 'format',
  'expired', 'locked', 'wrong', 'used', 'github_account', 'google_account', 'captcha',
]);

/** Why the box did not take a solved check it was sent. */
export type HumanCheckRefusal = 'invalid' | 'expired' | 'weak' | 'spent';
const CHECK_REFUSALS = new Set<HumanCheckRefusal>(['invalid', 'expired', 'weak', 'spent']);

export class EmailSignInError extends Error {
  readonly reason: EmailSignInReason;
  readonly status: number;
  /** Seconds until another code can be sent, from a 429. Zero when not given. */
  readonly retryAfter: number;
  /** Tries left on the code after a wrong one. Null when not given. */
  readonly attemptsLeft: number | null;
  /** The puzzle to solve before trying again, with reason `captcha`. */
  readonly challenge: HumanCheckChallenge | null;
  /** Why a solved check sent with this try was not taken. Null when none was sent. */
  readonly check: HumanCheckRefusal | null;
  constructor(
    message: string,
    reason: EmailSignInReason,
    status: number,
    extra: {
      retryAfter?: number;
      attemptsLeft?: number | null;
      challenge?: HumanCheckChallenge | null;
      check?: HumanCheckRefusal | null;
    } = {}
  ) {
    super(message);
    this.name = 'EmailSignInError';
    this.reason = reason;
    this.status = status;
    this.retryAfter = Math.max(0, Math.ceil(extra.retryAfter ?? 0));
    this.attemptsLeft = extra.attemptsLeft ?? null;
    this.challenge = extra.challenge ?? null;
    this.check = extra.check ?? null;
  }
}

/** The address the way the box keys on it: trimmed and in lower case. */
export function normalizeEmailAddress(value: string): string {
  return String(value ?? '').trim().toLowerCase();
}

/**
 * A quick look before the box is asked: something@something.tld, no spaces.
 * The server's check is stricter and has the last word.
 */
export function looksLikeEmail(value: string): boolean {
  const email = normalizeEmailAddress(value);
  return email.length <= 254 && /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/.test(email) && /\.[a-z0-9-]{2,}$/.test(email);
}

async function postToCodeDoor(path: string, body: Record<string, unknown>): Promise<Record<string, unknown>> {
  if (!isDiscoverConfigured()) {
    throw new EmailSignInError('Email sign-in is unavailable in this version of the app', 'off', 0);
  }

  const response = await fetch(`${DISCOVER_URL}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }).catch(() => null);
  if (!response) throw new EmailSignInError('Could not reach the sign-in service', 'network', 0);

  const payload = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (response.ok) return payload;

  const given = typeof payload.reason === 'string' ? (payload.reason as EmailSignInReason) : null;
  let reason: EmailSignInReason = given && EMAIL_REASONS.has(given) ? given : 'unknown';
  if (reason === 'unknown' && payload.error === 'banned') reason = 'banned';
  // Feed or sign-in switched off as a whole answers 503 with no reason.
  if (reason === 'unknown' && response.status === 503) reason = 'off';

  const header = Number(response.headers.get('Retry-After'));
  const retryAfter = typeof payload.retryAfter === 'number' ? payload.retryAfter : Number.isFinite(header) ? header : 0;
  const attemptsLeft = typeof payload.attemptsLeft === 'number' ? payload.attemptsLeft : null;
  // A 428 carries the puzzle. One this device cannot read is no use to it, and
  // the screen treats that as any other refusal.
  const challenge = reason === 'captcha' ? readChallenge(payload.challenge) : null;
  if (reason === 'captcha' && !challenge) reason = 'unknown';
  const givenCheck = typeof payload.check === 'string' ? (payload.check as HumanCheckRefusal) : null;
  const check = givenCheck && CHECK_REFUSALS.has(givenCheck) ? givenCheck : null;
  throw new EmailSignInError(
    typeof payload.error === 'string' ? payload.error : 'Could not sign in with email',
    reason,
    response.status,
    { retryAfter, attemptsLeft, challenge, check }
  );
}

/**
 * Ask the box to mail a sign-in code.
 *
 * The answer is the same whether or not the address has an account, so the
 * screen can only say a code is on its way if the address can get mail.
 * `proof` is a solved human check, sent when the box asked for one.
 */
export async function requestEmailCode(
  email: string,
  proof?: HumanCheckProof | null
): Promise<{ resendAfter: number; expiresIn: number; digits: number }> {
  const payload = await postToCodeDoor('/api/openscreengen/auth/email/code', {
    email: normalizeEmailAddress(email),
    ...(proof ? { captcha: proof } : {}),
  });
  return {
    resendAfter: Math.max(0, Number(payload.resendAfter) || 0),
    expiresIn: Math.max(0, Number(payload.expiresIn) || 0),
    digits: Number(payload.digits) || 6,
  };
}

/**
 * Trade the code for a session, and keep it.
 *
 * `isNew` is true when this address had no account until now; `needsName`
 * when the account has no name yet, which is the cue to ask for one. `proof`
 * is a solved human check, sent when the box asked for one.
 */
export async function signInWithEmailCode(
  email: string,
  code: string,
  proof?: HumanCheckProof | null
): Promise<{ session: DiscoverSession; isNew: boolean; needsName: boolean }> {
  const address = normalizeEmailAddress(email);
  const payload = await postToCodeDoor('/api/openscreengen/auth/email', {
    email: address,
    code: String(code ?? '').replace(/\D+/g, ''),
    ...(proof ? { captcha: proof } : {}),
  });

  const viewer = payload.record as DiscoverAuthor | undefined;
  const session: DiscoverSession = {
    token: String(payload.token ?? ''),
    viewer: normalizeViewer(viewer as DiscoverAuthor),
    provider: 'email',
    accountId: String(viewer?.id ?? ''),
    email: address,
    needsName: payload.needsName === true,
    issuedAt: Date.now(),
  };
  if (!session.token || !session.viewer?.id) {
    throw new EmailSignInError('Could not finish signing in', 'unknown', 200);
  }

  setDiscoverSession(session);
  return { session, isNew: payload.isNew === true, needsName: session.needsName === true };
}

/**
 * Put a name on the signed-in account, the one shown on posts and to people
 * editing alongside.
 */
export async function setDiscoverName(name: string): Promise<DiscoverAuthor> {
  const session = getDiscoverSession();
  if (!session) throw new DiscoverAuthError('Sign in to add your name', 401);

  const response = await fetch(`${DISCOVER_URL}/api/openscreengen/me`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.token}` },
    body: JSON.stringify({ name: String(name ?? '').trim() }),
  }).catch(() => null);
  if (!response) throw new DiscoverAuthError('Could not reach Discover', 0);

  const payload = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (response.status === 401) {
    if (getDiscoverSession()?.token === session.token) clearDiscoverSession();
  }
  if (!response.ok) {
    throw new DiscoverAuthError(
      typeof payload.error === 'string' ? payload.error : 'Could not save your name',
      response.status
    );
  }

  const viewer = normalizeViewer(payload.record as DiscoverAuthor);
  const current = getDiscoverSession();
  if (viewer?.id && current && current.token === session.token) {
    setDiscoverSession({ ...current, viewer, needsName: false });
  }
  return viewer;
}

/**
 * How long a code session's token is used before it is traded for a fresh one.
 *
 * Well inside the token's own life on the box (days), so somebody who opens the
 * editor every few days never meets a dead session.
 */
const EMAIL_REFRESH_AFTER_MS = 24 * 60 * 60 * 1000;

let pendingRefresh: Promise<DiscoverSession | null> | null = null;

/**
 * Trade a code session's token for a fresh one once it is a day old.
 *
 * Returns the session as it stands afterwards. A token the box no longer
 * accepts (401) or an account that was banned (403) ends the session; anything
 * else, a box that is down included, keeps it, because the token may well
 * still work and dropping it would sign somebody out for a hiccup.
 */
export async function keepEmailSessionFresh(): Promise<DiscoverSession | null> {
  const session = getDiscoverSession();
  if (!session || session.provider !== 'email' || !isDiscoverConfigured()) return session;
  // A negative age is a clock that moved back, and refreshing is the safe answer.
  const age = Date.now() - (session.issuedAt ?? 0);
  if (session.issuedAt && age >= 0 && age < EMAIL_REFRESH_AFTER_MS) return session;
  if (pendingRefresh) return pendingRefresh;

  const promise = (async (): Promise<DiscoverSession | null> => {
    const response = await fetch(`${DISCOVER_URL}/api/openscreengen/auth/refresh`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${session.token}` },
    }).catch(() => null);
    if (!response) return getDiscoverSession();

    if (response.status === 401 || response.status === 403) {
      if (getDiscoverSession()?.token === session.token) clearDiscoverSession();
      return getDiscoverSession();
    }
    if (!response.ok) return getDiscoverSession();

    const payload = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    const token = String(payload.token ?? '');
    const viewer = payload.record as DiscoverAuthor | undefined;
    const current = getDiscoverSession();
    // Signed out, or signed in again, while this was out.
    if (!current || current.token !== session.token) return current;
    if (!token || !viewer?.id) return current;

    const next: DiscoverSession = {
      ...current,
      token,
      viewer: normalizeViewer(viewer),
      needsName: payload.needsName === true,
      issuedAt: Date.now(),
    };
    setDiscoverSession(next);
    return next;
  })().finally(() => {
    if (pendingRefresh === promise) pendingRefresh = null;
  });
  pendingRefresh = promise;
  return promise;
}

/**
 * Make the community session agree with the storage account, quietly.
 *
 * Called when Discover opens. Three cases, and the third is the one worth
 * having: the storage account changed underneath a stale community session, so
 * the old token is dropped and a new one fetched rather than leaving somebody
 * posting under the account they signed out of an hour ago.
 *
 * Never throws. A backend that is down leaves the viewer as a guest, which is a
 * working state, rather than putting an error in front of a feed they could
 * otherwise read.
 */
export async function reconcileDiscoverSession(): Promise<DiscoverSession | null> {
  if (!isDiscoverConfigured()) return null;

  const account = getAccountSession();
  const session = getDiscoverSession();

  // A code session is not tied to storage. Connecting Drive under it must not
  // swap the person into whichever account that Drive belongs to.
  if (session?.provider === 'email') return keepEmailSessionFresh();

  if (!account) {
    // Signed out of storage: the community session goes with it.
    if (session) clearDiscoverSession();
    return null;
  }

  if (session && session.provider === account.provider && session.accountId === account.account.id) {
    return session;
  }

  try {
    return await signInToDiscover();
  } catch {
    if (session) clearDiscoverSession();
    return null;
  }
}

/**
 * The community session, re-rendering on change, plus what the box allows.
 *
 * Starts signed out on the server and on the first client render, so a static
 * export hydration pass never sees a value the server could not produce — the
 * same treatment the account store and the theme use.
 */
export function useDiscoverSession(): {
  session: DiscoverSession | null;
  viewer: DiscoverAuthor | null;
  isSignedIn: boolean;
  /** True once the first reconcile has settled, so the UI can wait to judge. */
  isReady: boolean;
  capabilities: DiscoverCapabilities | null;
  /** An email sign-in that ran out, while nobody has signed in or out since. */
  lapsed: LapsedEmailSignIn | null;
  signIn: () => Promise<DiscoverSession | null>;
  signOut: () => void;
} {
  const [session, setLocal] = useState<DiscoverSession | null>(null);
  const [lapsedSignIn, setLapsedSignIn] = useState<LapsedEmailSignIn | null>(null);
  const [capabilities, setCapabilities] = useState<DiscoverCapabilities | null>(null);
  const [isReady, setIsReady] = useState(false);

  useEffect(() => {
    let cancelled = false;

    setLocal(getDiscoverSession());
    setLapsedSignIn(getLapsedEmailSignIn());
    const unsubscribeSession = subscribeDiscoverSession(() => {
      setLocal(getDiscoverSession());
      setLapsedSignIn(getLapsedEmailSignIn());
    });
    // A storage sign-in or sign-out has to move the community session with it,
    // so this listens to both stores rather than only its own.
    const unsubscribeAccount = subscribeAccount(() => {
      void reconcileDiscoverSession().then(() => {
        if (!cancelled) setLocal(getDiscoverSession());
      });
    });

    void discoverCapabilities().then((value) => {
      if (!cancelled) setCapabilities(value);
    });
    const unsubscribeCapabilities = subscribeDiscoverCapabilities((value) => {
      if (!cancelled) setCapabilities(value);
    });
    void reconcileDiscoverSession().then(() => {
      if (cancelled) return;
      setLocal(getDiscoverSession());
      setIsReady(true);
    });

    // An editor left open for days keeps a code session alive too. Both are
    // free until the token is a day old: keepEmailSessionFresh returns early.
    const freshen = () => void keepEmailSessionFresh();
    window.addEventListener('focus', freshen);
    const timer = window.setInterval(freshen, 60 * 60 * 1000);

    return () => {
      cancelled = true;
      unsubscribeSession();
      unsubscribeAccount();
      unsubscribeCapabilities();
      window.removeEventListener('focus', freshen);
      window.clearInterval(timer);
    };
  }, []);

  const signIn = useCallback(async () => {
    const next = await signInToDiscover();
    setLocal(getDiscoverSession());
    return next;
  }, []);

  const signOut = useCallback(() => signOutOfDiscover(), []);

  return {
    session,
    viewer: session?.viewer ?? null,
    isSignedIn: !!session,
    isReady,
    capabilities,
    lapsed: lapsedSignIn,
    signIn,
    signOut,
  };
}
