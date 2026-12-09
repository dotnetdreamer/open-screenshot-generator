// The public lookup service: star ratings per storefront, the live version and
// its release date, the icon, and the screenshots shoppers actually see.
//
// No key and no account, which is why it is the source for ratings: App Store
// Connect lists written reviews but has no endpoint for the star average.
// Apple asks callers to keep to about 20 requests a minute, so a sweep across
// storefronts is paced (RATING_PACE_MS) and runs in the background, busiest
// storefronts first.

import { bridgeFetch, dropBody } from '@/lib/account/transport';
import { pause } from './http';

export interface LookupResult {
  name: string;
  version: string;
  /** The day the current version came out, as Apple dates it. */
  currentVersionReleaseDate: string | null;
  averageUserRating: number | null;
  userRatingCount: number | null;
  averageUserRatingForCurrentVersion: number | null;
  userRatingCountForCurrentVersion: number | null;
  iconUrl: string | null;
  screenshotUrls: string[];
  ipadScreenshotUrls: string[];
  releaseNotes: string | null;
  storeUrl: string | null;
}

/** Spacing between lookups: 20 a minute. */
export const RATING_PACE_MS = 3_100;

let nextTurnAt = 0;

/**
 * Wait for this window's next turn at the lookup service. The ratings sweep
 * and the competitors check (rivalWatch.ts) both ask Apple, and they can run
 * at the same time, so they take turns here and keep to 20 a minute together.
 * The first lookup after a quiet spell goes at once.
 */
export async function lookupTurn(signal?: AbortSignal): Promise<void> {
  const now = Date.now();
  const at = Math.max(now, nextTurnAt);
  nextTurnAt = at + RATING_PACE_MS;
  if (at > now) await pause(at - now, signal);
}

function numberOrNull(value: unknown): number | null {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/** An answer from Apple's search or lookup that isn't the list of results Growth reads. */
export class AppleAnswerUnreadable extends Error {
  constructor(what: 'search' | 'lookup') {
    super(`The App Store ${what} answered in a form Growth can't read`);
    this.name = 'AppleAnswerUnreadable';
  }
}

/**
 * The rows of an answer from Apple's search or lookup. An answer of another
 * shape is refused, never read as an empty list: one with no list of results
 * (an error Apple sends as JSON has errorMessage instead), or a count that
 * isn't the number of rows. Read as no apps, it would show every app as not
 * found in a search, and as not sold in a lookup (eighth audit). Checked on
 * 6 December 2026: in every search and lookup answer the count matched the
 * rows, and an empty one said 0. A country or id Apple doesn't know got
 * errorMessage and no results.
 */
export function appleRows(body: unknown, what: 'search' | 'lookup'): unknown[] {
  const answer = body !== null && typeof body === 'object' ? (body as { resultCount?: unknown; results?: unknown }) : null;
  if (!answer || !Array.isArray(answer.results) || answer.resultCount !== answer.results.length) throw new AppleAnswerUnreadable(what);
  return answer.results;
}

/** An app's row: an object with Apple's id for it, a whole number. */
export function isAppleAppRow(row: unknown): row is Record<string, unknown> {
  if (!row || typeof row !== 'object') return false;
  const id = (row as { trackId?: unknown }).trackId;
  return (typeof id === 'number' && Number.isInteger(id) && id > 0) || (typeof id === 'string' && /^\d+$/.test(id));
}

export function readLookup(body: unknown): LookupResult | null {
  const results = appleRows(body, 'lookup') as Array<Record<string, unknown>>;
  const row = results.find((entry) => entry?.kind === 'software' || entry?.wrapperType === 'software') ?? results[0];
  if (!row || typeof row !== 'object') return null;
  const strings = (value: unknown) => (Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []);
  return {
    name: String(row.trackName ?? ''),
    version: String(row.version ?? ''),
    currentVersionReleaseDate: typeof row.currentVersionReleaseDate === 'string' ? row.currentVersionReleaseDate : null,
    averageUserRating: numberOrNull(row.averageUserRating),
    userRatingCount: numberOrNull(row.userRatingCount),
    averageUserRatingForCurrentVersion: numberOrNull(row.averageUserRatingForCurrentVersion),
    userRatingCountForCurrentVersion: numberOrNull(row.userRatingCountForCurrentVersion),
    iconUrl: typeof row.artworkUrl512 === 'string' ? row.artworkUrl512 : typeof row.artworkUrl100 === 'string' ? row.artworkUrl100 : null,
    screenshotUrls: strings(row.screenshotUrls),
    ipadScreenshotUrls: strings(row.ipadScreenshotUrls),
    releaseNotes: typeof row.releaseNotes === 'string' ? row.releaseNotes : null,
    storeUrl: typeof row.trackViewUrl === 'string' ? row.trackViewUrl : null,
  };
}

/**
 * The app as one storefront sees it. Null when the app is not sold there,
 * which is a normal answer, not an error.
 */
export async function lookupApp(appId: string, territory: string, signal?: AbortSignal): Promise<LookupResult | null> {
  if (signal?.aborted) throw new DOMException('The sync was stopped', 'AbortError');
  await lookupTurn(signal);
  const doFetch = await bridgeFetch();
  const url = `https://itunes.apple.com/lookup?id=${encodeURIComponent(appId)}&country=${territory.toLowerCase()}&entity=software`;
  // The signal goes in, so Stop cancels a lookup Apple hasn't answered. It
  // was kept out while the desktop app used the HTTP plugin's own fetch,
  // which left listeners on a signal after the request finished;
  // desktopFetch.ts takes them off.
  const response = await doFetch(url, { method: 'GET', signal });
  if (!response.ok) {
    dropBody(response);
    throw new Error(`The App Store lookup answered HTTP ${response.status}`);
  }
  return readLookup(await response.json());
}
