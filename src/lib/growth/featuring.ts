// Featuring readiness for an App Store app: the things Apple's editors can
// see before they pick an app to feature, as a checklist. Each row passes,
// needs work, fails, or could not be measured, with one line of evidence. The
// checklist is never a score, and it never says an app will be featured.
//
// Read from App Store Connect with the key Growth already has (`ascCollect`
// in asc.ts), on the desktop. Endpoints read from Apple's documentation data
// and answered for the account's apps on 2026-12-04 (GET only):
//
//   GET /v1/nominations?filter[state]=<one state>&filter[relatedApps]=<app>
//     API 3.8 and later. `filter[state]` is required and takes ONE state: a
//     list ("DRAFT,SUBMITTED") answers 400 "Expect one of DRAFT,SUBMITTED,
//     ARCHIVED". So drafts and submitted nominations are two requests.
//     Apple's help page names the roles: Account Holder, Admin, App Manager
//     or Marketing, and asks for "a minimum lead time of 3 weeks".
//   GET /v1/apps/{id}/appEvents
//     `eventState` (DRAFT to PUBLISHED, PAST, ARCHIVED) and
//     `territorySchedules` with `eventStart`, `eventEnd` and `publishStart`.
//   GET /v1/appStoreVersionLocalizations/{id}/appPreviewSets
//     Deprecated in API 4.5 and still answering. A failure only leaves the
//     previews row unmeasured.
//   GET /v1/appStoreVersionLocalizations/{id}/appScreenshotSets
//     The live version's screenshots in its main language.
//
// Promotional text, languages, screenshots and previews come from the LIVE
// version, the one Apple's editors and shoppers see. The store page Growth
// keeps is the version being prepared when there is one (asc.ts
// fetchListing), so the rows use it only to say what that version changes
// when it comes out.
//
// Every one of the account's six apps answered 200 with no nominations and
// no events, so a real nomination or event has not been read yet; the fields
// come from Apple's documentation.

import type { AppStoreCredentials } from '@/lib/publish/types';
import { AscForbiddenError, ascCollect, listVersions } from './asc';
import { daysBetween, formatDay } from './dates';
import { readMeta, writeMeta } from './db';
import { formatRating } from './format';
import { shownAverage } from './ratingsGoal';
import { listingLanguageName } from './territories';
import type { DayString, ListingSnapshot } from './types';

/** Facts this old are read again when the card shows. */
export const FEATURING_FRESH_MS = 6 * 3_600_000;

export const featuringKey = (appId: string) => `featuring:${appId}`;

export const NOMINATE_URL = 'https://developer.apple.com/help/app-store-connect/manage-featuring-nominations/nominate-your-app-for-featuring';
export const EVENTS_URL = 'https://developer.apple.com/app-store/in-app-events/';
export const PREVIEWS_URL = 'https://developer.apple.com/app-store/app-previews/';

export type NominationType = 'APP_LAUNCH' | 'APP_ENHANCEMENTS' | 'NEW_CONTENT';

export interface Nomination {
  id: string;
  name: string;
  type: string;
  state: 'DRAFT' | 'SUBMITTED';
  submittedDate: string | null;
  publishStartDate: string | null;
  publishEndDate: string | null;
}

export interface AppEventSummary {
  id: string;
  name: string;
  /** App Store Connect's eventState: DRAFT, READY_FOR_REVIEW, WAITING_FOR_REVIEW, IN_REVIEW, REJECTED, ACCEPTED, APPROVED, PUBLISHED, PAST, ARCHIVED. */
  state: string;
  badge: string | null;
  eventStart: string | null;
  eventEnd: string | null;
}

/** A part App Store Connect would not give, in words for the row. */
export interface Unread {
  error: string;
}

export interface FeaturingFacts {
  appId: string;
  at: number;
  nominations: Nomination[] | Unread;
  events: AppEventSummary[] | Unread;
  /** The live version's languages and which of them have promotional text. Null when no version is live. */
  promo: { version: string; total: number; missing: string[] } | Unread | null;
  /** App previews in the live version's main language. Null when no version is live. */
  previews: { locale: string; count: number } | Unread | null;
  /** The live version's languages. Null when no version is live; absent from facts stored before Growth read them. */
  languages?: { version: string; locales: string[] } | Unread | null;
  /** Screenshots per display type in the live version's main language. Null when no version is live; absent as above. */
  screenshots?: { locale: string; counts: Record<string, number> } | Unread | null;
}

export function isUnread(value: unknown): value is Unread {
  return !!value && typeof value === 'object' && typeof (value as Unread).error === 'string';
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function dateOrNull(value: unknown): string | null {
  return typeof value === 'string' && value ? value : null;
}

/** Why a part could not be read: the role, in Apple's own terms, or Apple's message. */
function unread(error: unknown, role: string): Unread {
  if (error instanceof AscForbiddenError) return { error: role };
  return { error: error instanceof Error && error.message ? error.message : 'App Store Connect did not answer' };
}

const NOMINATION_ROLE = "Your key's role can't read featuring nominations. Apple gives them to the Account Holder, Admin, App Manager and Marketing roles";
const EVENTS_ROLE = "Your key's role can't read in-app events";
const VERSION_ROLE = "Your key's role can't read the live version's languages";

async function readNominations(credentials: AppStoreCredentials, appId: string, signal?: AbortSignal): Promise<Nomination[]> {
  const out: Nomination[] = [];
  // One state a request: App Store Connect refuses a list of them.
  for (const state of ['SUBMITTED', 'DRAFT'] as const) {
    const { data } = await ascCollect<Record<string, unknown>>(
      credentials,
      `/v1/nominations?filter[state]=${state}&filter[relatedApps]=${encodeURIComponent(appId)}&limit=50`,
      { signal, maxPages: 2 }
    );
    for (const row of data) {
      const attributes = row.attributes ?? {};
      out.push({
        id: row.id,
        name: text(attributes.name),
        type: text(attributes.type),
        state,
        submittedDate: dateOrNull(attributes.submittedDate),
        publishStartDate: dateOrNull(attributes.publishStartDate),
        publishEndDate: dateOrNull(attributes.publishEndDate),
      });
    }
  }
  return out;
}

async function readEvents(credentials: AppStoreCredentials, appId: string, signal?: AbortSignal): Promise<AppEventSummary[]> {
  const { data } = await ascCollect<Record<string, unknown>>(
    credentials,
    `/v1/apps/${encodeURIComponent(appId)}/appEvents?limit=50&fields[appEvents]=referenceName,badge,eventState,territorySchedules`,
    { signal, maxPages: 2 }
  );
  return data.map((row) => {
    const attributes = row.attributes ?? {};
    const schedules = Array.isArray(attributes.territorySchedules) ? (attributes.territorySchedules as Array<Record<string, unknown>>) : [];
    const starts = schedules.map((entry) => dateOrNull(entry.eventStart)).filter((value): value is string => !!value).sort();
    const ends = schedules.map((entry) => dateOrNull(entry.eventEnd)).filter((value): value is string => !!value).sort();
    return {
      id: row.id,
      name: text(attributes.referenceName),
      state: text(attributes.eventState),
      badge: dateOrNull(attributes.badge),
      eventStart: starts[0] ?? null,
      eventEnd: ends[ends.length - 1] ?? null,
    };
  });
}

async function readLiveVersion(
  credentials: AppStoreCredentials,
  appId: string,
  primaryLocale: string,
  signal?: AbortSignal
): Promise<Pick<FeaturingFacts, 'promo' | 'previews' | 'languages' | 'screenshots'>> {
  const versions = await listVersions(credentials, appId, signal);
  const live = versions.find((version) => version.live && version.platform === 'IOS') ?? versions.find((version) => version.live);
  if (!live) return { promo: null, previews: null, languages: null, screenshots: null };
  const { data } = await ascCollect<{ locale?: string; promotionalText?: string }>(
    credentials,
    `/v1/appStoreVersions/${live.id}/appStoreVersionLocalizations?limit=200&fields[appStoreVersionLocalizations]=locale,promotionalText`,
    { signal }
  );
  const locales = data.map((row) => ({ id: row.id, locale: row.attributes?.locale ?? '', promo: (row.attributes?.promotionalText ?? '').trim() }));
  const promo = { version: live.versionString, total: locales.length, missing: locales.filter((entry) => !entry.promo).map((entry) => entry.locale) };
  const languages = { version: live.versionString, locales: locales.map((entry) => entry.locale) };
  const main = locales.find((entry) => entry.locale === primaryLocale) ?? locales[0];
  if (!main) return { promo, previews: null, languages, screenshots: null };
  let previews: FeaturingFacts['previews'];
  try {
    const sets = await ascCollect<Record<string, unknown>>(
      credentials,
      `/v1/appStoreVersionLocalizations/${main.id}/appPreviewSets?limit=50&include=appPreviews&limit[appPreviews]=3`,
      { signal, maxPages: 1 }
    );
    previews = { locale: main.locale, count: sets.data.reduce((sum, set) => sum + linkedCount(set.relationships?.appPreviews), 0) };
  } catch (error) {
    if ((error as Error)?.name === 'AbortError') throw error;
    previews = unread(error, "Your key's role can't read app previews");
  }
  let screenshots: FeaturingFacts['screenshots'];
  try {
    const sets = await ascCollect<{ screenshotDisplayType?: string }>(
      credentials,
      `/v1/appStoreVersionLocalizations/${main.id}/appScreenshotSets?limit=50&include=appScreenshots&limit[appScreenshots]=10`,
      { signal, maxPages: 1 }
    );
    const counts: Record<string, number> = {};
    for (const set of sets.data) counts[set.attributes?.screenshotDisplayType ?? set.id] = linkedCount(set.relationships?.appScreenshots);
    screenshots = { locale: main.locale, counts };
  } catch (error) {
    if ((error as Error)?.name === 'AbortError') throw error;
    screenshots = unread(error, "Your key's role can't read the live version's screenshots");
  }
  return { promo, previews, languages, screenshots };
}

/** How many items a set links to: Apple's paging total, else the ids it sent. */
function linkedCount(linked: { data?: unknown; meta?: { paging?: { total?: number } } } | undefined): number {
  const total = linked?.meta?.paging?.total ?? (Array.isArray(linked?.data) ? linked.data.length : 0);
  return Number(total) || 0;
}

/** Everything the checklist reads from App Store Connect. A part the key cannot read says why, and the rest is still read. */
export async function fetchFeaturingFacts(
  credentials: AppStoreCredentials,
  app: { id: string; primaryLocale?: string },
  options: { signal?: AbortSignal; now?: number } = {}
): Promise<FeaturingFacts> {
  const { signal } = options;
  const part = async <T>(read: () => Promise<T>, role: string): Promise<T | Unread> => {
    try {
      return await read();
    } catch (error) {
      if ((error as Error)?.name === 'AbortError') throw error;
      return unread(error, role);
    }
  };
  const nominations = await part(() => readNominations(credentials, app.id, signal), NOMINATION_ROLE);
  const events = await part(() => readEvents(credentials, app.id, signal), EVENTS_ROLE);
  const version = await part(() => readLiveVersion(credentials, app.id, app.primaryLocale ?? 'en-US', signal), VERSION_ROLE);
  return {
    appId: app.id,
    at: options.now ?? Date.now(),
    nominations,
    events,
    promo: isUnread(version) ? version : version.promo,
    previews: isUnread(version) ? version : version.previews,
    languages: isUnread(version) ? version : version.languages,
    screenshots: isUnread(version) ? version : version.screenshots,
  };
}

export async function readFeaturingFacts(appId: string): Promise<FeaturingFacts | null> {
  const value = await readMeta<FeaturingFacts>(featuringKey(appId));
  return value && value.appId === appId && typeof value.at === 'number' ? value : null;
}

const running = new Map<string, Promise<FeaturingFacts>>();

/**
 * The facts for the card: read again from App Store Connect and stored. One
 * read per app at a time; a card that mounts during one waits for it, so a
 * read never starts twice when the user goes back and forth.
 */
export function refreshFeaturingFacts(credentials: AppStoreCredentials, app: { id: string; primaryLocale?: string }): Promise<FeaturingFacts> {
  const existing = running.get(app.id);
  if (existing) return existing;
  const work = fetchFeaturingFacts(credentials, app)
    .then(async (facts) => {
      await writeMeta(featuringKey(app.id), facts);
      return facts;
    })
    .finally(() => running.delete(app.id));
  running.set(app.id, work);
  return work;
}

export function isRefreshingFeaturing(appId: string): boolean {
  return running.has(appId);
}

// --- the rows ------------------------------------------------------------------------------

export type ReadinessState = 'pass' | 'work' | 'fail' | 'unknown';

export const READINESS_LABELS: Record<ReadinessState, string> = {
  pass: 'Pass',
  work: 'Needs work',
  fail: 'Fail',
  unknown: 'Not measured',
};

export interface ReadinessRow {
  id: 'nominations' | 'events' | 'promo' | 'rating' | 'update' | 'languages' | 'screenshots' | 'previews';
  title: string;
  state: ReadinessState;
  evidence: string;
  link?: { label: string; url: string };
}

/** What the rows read besides App Store Connect's answers. */
export interface ReadinessInput {
  facts: FeaturingFacts | null;
  /** Why App Store Connect cannot be read here at all (the web build, no key), else null. */
  blocked: string | null;
  rating: { average: number | null; count: number | null };
  /** The day the newest version came out. */
  lastRelease: DayString | null;
  /**
   * The store page Growth keeps: the version being prepared when there is one.
   * The rows read the live version from `facts`, and this only to say what the
   * version being prepared changes.
   */
  listing: (Pick<ListingSnapshot, 'locales' | 'primaryLocale'> & Partial<Pick<ListingSnapshot, 'versionString' | 'editable'>>) | null;
  today: DayString;
}

const TYPE_WORDS: Record<string, string> = {
  APP_LAUNCH: 'app launch',
  APP_ENHANCEMENTS: 'app update',
  NEW_CONTENT: 'new content',
};

function dayOfIso(value: string | null): DayString | null {
  return value ? value.slice(0, 10) : null;
}

function quote(name: string): string {
  return name ? `"${name}"` : 'one with no name';
}

function nominationsRow(input: ReadinessInput): ReadinessRow {
  const base = { id: 'nominations' as const, title: 'Featuring nomination', link: { label: 'How to nominate', url: NOMINATE_URL } };
  const facts = input.facts;
  if (!facts) return { ...base, state: 'unknown', evidence: input.blocked ?? 'Not read yet' };
  if (isUnread(facts.nominations)) return { ...base, state: 'unknown', evidence: facts.nominations.error };
  const submitted = facts.nominations.filter((entry) => entry.state === 'SUBMITTED');
  const open = submitted.filter((entry) => {
    const end = dayOfIso(entry.publishEndDate ?? entry.publishStartDate);
    return !end || end >= input.today;
  });
  if (open.length > 0) {
    const next = open[0];
    const start = dayOfIso(next.publishStartDate);
    const end = dayOfIso(next.publishEndDate);
    const when = start && end && start !== end ? ` for ${formatDay(start)} to ${formatDay(end, { withYear: true })}` : start ? ` for ${formatDay(start, { withYear: true })}` : '';
    const lead = start && next.submittedDate ? daysBetween(dayOfIso(next.submittedDate)!, start) : null;
    const early = lead !== null && lead < 21 ? `. It went in ${lead === 1 ? '1 day' : `${lead} days`} before its date, and Apple asks for 3 weeks` : '';
    return { ...base, state: lead !== null && lead < 21 ? 'work' : 'pass', evidence: `Submitted: ${quote(next.name)}, ${TYPE_WORDS[next.type] ?? 'nomination'}${when}${early}` };
  }
  const drafts = facts.nominations.filter((entry) => entry.state === 'DRAFT');
  if (drafts.length > 0) return { ...base, state: 'work', evidence: `${quote(drafts[0].name)} is a draft. Submit it at least 3 weeks before its date` };
  if (submitted.length > 0) return { ...base, state: 'work', evidence: 'The dates of your last nomination have passed. Nominate your next update at least 3 weeks ahead' };
  return { ...base, state: 'work', evidence: 'No nomination. Apple asks for one at least 3 weeks before a launch or an update' };
}

const LIVE_EVENT = new Set(['PUBLISHED']);
const COMING_EVENT = new Set(['APPROVED', 'ACCEPTED']);
const WAITING_EVENT = new Set(['READY_FOR_REVIEW', 'WAITING_FOR_REVIEW', 'IN_REVIEW']);

function eventsRow(input: ReadinessInput): ReadinessRow {
  const base = { id: 'events' as const, title: 'In-app events', link: { label: 'About in-app events', url: EVENTS_URL } };
  const facts = input.facts;
  if (!facts) return { ...base, state: 'unknown', evidence: input.blocked ?? 'Not read yet' };
  if (isUnread(facts.events)) return { ...base, state: 'unknown', evidence: facts.events.error };
  const live = facts.events.filter((event) => LIVE_EVENT.has(event.state) && (!event.eventEnd || dayOfIso(event.eventEnd)! >= input.today));
  if (live.length > 0) return { ...base, state: 'pass', evidence: `${live.length === 1 ? '1 event' : `${live.length} events`} on your page now: ${quote(live[0].name)}` };
  const coming = facts.events.filter((event) => COMING_EVENT.has(event.state) || (LIVE_EVENT.has(event.state) && !!event.eventStart && dayOfIso(event.eventStart)! > input.today));
  if (coming.length > 0) {
    const start = dayOfIso(coming[0].eventStart);
    return { ...base, state: 'pass', evidence: `${quote(coming[0].name)} is approved${start ? ` and starts ${formatDay(start, { withYear: true })}` : ''}` };
  }
  const waiting = facts.events.filter((event) => WAITING_EVENT.has(event.state));
  if (waiting.length > 0) return { ...base, state: 'work', evidence: `${quote(waiting[0].name)} is waiting for Apple's review` };
  return { ...base, state: 'work', evidence: 'No event live or coming up. Apple can show an in-app event on your page and in search' };
}

function promoRow(input: ReadinessInput): ReadinessRow {
  const base = { id: 'promo' as const, title: 'Promotional text' };
  const facts = input.facts;
  if (!facts) return { ...base, state: 'unknown', evidence: input.blocked ?? 'Not read yet' };
  if (facts.promo === null) return { ...base, state: 'unknown', evidence: 'No version of your app is on the App Store yet' };
  if (isUnread(facts.promo)) return { ...base, state: 'unknown', evidence: facts.promo.error };
  const { total, missing, version } = facts.promo;
  if (total === 0) return { ...base, state: 'unknown', evidence: `Version ${version} has no languages` };
  if (missing.length === 0) return { ...base, state: 'pass', evidence: `Every language of version ${version} has some (${total})` };
  const names = missing.slice(0, 3).map(listingLanguageName).join(', ');
  const more = missing.length > 3 ? ` and ${missing.length - 3} more` : '';
  const evidence =
    missing.length < total
      ? `${missing.length} of ${total} languages ${missing.length === 1 ? 'has' : 'have'} none: ${names}${more}`
      : total === 1
        ? `None in ${names}`
        : `None in any of your ${total} languages`;
  return { ...base, state: missing.length === total ? 'fail' : 'work', evidence: `${evidence}. You can change it at any time` };
}

function ratingRow(input: ReadinessInput): ReadinessRow {
  const base = { id: 'rating' as const, title: 'Rating' };
  const { average, count } = input.rating;
  if (average === null) return { ...base, state: 'unknown', evidence: 'No rating loaded yet. Refresh to read it' };
  // The row prints the average to one decimal, as the store shows it, and is
  // judged on that same number: 3.96 shows as 4.0, so it passes.
  const shown = shownAverage(average);
  const stars = `${formatRating(shown)} stars${count !== null ? ` from ${count.toLocaleString('en-US')} ratings` : ''}`;
  if (shown >= 4) return { ...base, state: 'pass', evidence: stars };
  if (shown >= 3.5) return { ...base, state: 'work', evidence: `${stars}. Growth counts 4 stars and up as a pass` };
  return { ...base, state: 'fail', evidence: `${stars}. Growth counts 4 stars and up as a pass` };
}

function updateRow(input: ReadinessInput): ReadinessRow {
  const base = { id: 'update' as const, title: 'Recent update' };
  if (!input.lastRelease) return { ...base, state: 'unknown', evidence: 'Growth has no release date for your app yet' };
  const days = Math.max(0, daysBetween(input.lastRelease, input.today));
  const when = `Your newest version came out ${formatDay(input.lastRelease, { withYear: true })}`;
  if (days <= 90) return { ...base, state: 'pass', evidence: when };
  return { ...base, state: days <= 180 ? 'work' : 'fail', evidence: `${when}, ${days} days ago. Growth counts an update in the last 90 days as a pass` };
}

/** The version being prepared, when the store page Growth keeps is one other than the live version. */
function nextVersion(input: ReadinessInput, liveVersion: string): string | null {
  const listing = input.listing;
  return listing?.editable && listing.versionString && listing.versionString !== liveVersion ? listing.versionString : null;
}

function names(locales: string[]): string {
  const more = locales.length > 3 ? ` and ${locales.length - 3} more` : '';
  return `${locales.slice(0, 3).map(listingLanguageName).join(', ')}${more}`;
}

function languagesRow(input: ReadinessInput): ReadinessRow {
  const base = { id: 'languages' as const, title: 'Languages' };
  const facts = input.facts;
  if (!facts || facts.languages === undefined) return { ...base, state: 'unknown', evidence: input.blocked ?? 'Not read yet' };
  if (facts.languages === null) return { ...base, state: 'unknown', evidence: 'No version of your app is on the App Store yet' };
  if (isUnread(facts.languages)) return { ...base, state: 'unknown', evidence: facts.languages.error };
  const live = facts.languages.locales;
  const count = live.length;
  const next = nextVersion(input, facts.languages.version);
  const added = next ? (input.listing?.locales ?? []).map((entry) => entry.locale).filter((locale) => !live.includes(locale)) : [];
  const coming = next && added.length > 0 ? `. Version ${next} adds ${added.length} more when it comes out: ${names(added)}` : '';
  if (count >= 5) return { ...base, state: 'pass', evidence: `Your page is in ${count} languages: ${names(live)}${coming}` };
  return {
    ...base,
    state: 'work',
    evidence: `Your page is in ${count === 1 ? '1 language' : `${count} languages`}: ${names(live)}. Growth counts 5 or more as a pass${coming}`,
  };
}

/** The most screenshots any iPhone size has. */
function iphoneShots(counts: Record<string, number>): number {
  return Object.entries(counts)
    .filter(([type]) => type.startsWith('APP_IPHONE'))
    .reduce((most, [, count]) => Math.max(most, count), 0);
}

function screenshotsRow(input: ReadinessInput): ReadinessRow {
  const base = { id: 'screenshots' as const, title: 'iPhone screenshots' };
  const facts = input.facts;
  if (!facts || facts.screenshots === undefined) return { ...base, state: 'unknown', evidence: input.blocked ?? 'Not read yet' };
  if (facts.screenshots === null) return { ...base, state: 'unknown', evidence: 'No version of your app is on the App Store yet' };
  if (isUnread(facts.screenshots)) return { ...base, state: 'unknown', evidence: facts.screenshots.error };
  const { locale, counts } = facts.screenshots;
  const iphone = iphoneShots(counts);
  const language = listingLanguageName(locale);
  // What the version being prepared holds in the same language, when it differs.
  const liveVersion = facts.languages && !isUnread(facts.languages) ? facts.languages.version : null;
  const next = liveVersion ? nextVersion(input, liveVersion) : null;
  const prepared = next ? input.listing?.locales.find((entry) => entry.locale === locale)?.screenshotCounts : undefined;
  const nextCount = prepared ? iphoneShots(prepared) : null;
  const coming = next && nextCount !== null && nextCount !== iphone ? `. Version ${next} has ${nextCount === 0 ? 'none' : nextCount} when it comes out` : '';
  if (iphone >= 3) return { ...base, state: 'pass', evidence: `${iphone} in ${language}${coming}` };
  if (iphone > 0) return { ...base, state: 'work', evidence: `${iphone} in ${language}. Search shows up to the first 3 when there is no app preview video${coming}` };
  return { ...base, state: 'fail', evidence: `None in ${language}${coming}` };
}

function previewsRow(input: ReadinessInput): ReadinessRow {
  const base = { id: 'previews' as const, title: 'App preview video', link: { label: 'About app previews', url: PREVIEWS_URL } };
  const facts = input.facts;
  if (!facts) return { ...base, state: 'unknown', evidence: input.blocked ?? 'Not read yet' };
  if (facts.previews === null) return { ...base, state: 'unknown', evidence: 'No version of your app is on the App Store yet' };
  if (isUnread(facts.previews)) return { ...base, state: 'unknown', evidence: facts.previews.error };
  const language = listingLanguageName(facts.previews.locale);
  if (facts.previews.count > 0) return { ...base, state: 'pass', evidence: `${facts.previews.count === 1 ? '1 video' : `${facts.previews.count} videos`} in ${language}` };
  return { ...base, state: 'work', evidence: `None in ${language}. A video plays on your product page with the sound off` };
}

/** The checklist, in the order the card shows it. */
export function readinessRows(input: ReadinessInput): ReadinessRow[] {
  return [nominationsRow(input), eventsRow(input), promoRow(input), ratingRow(input), updateRow(input), languagesRow(input), screenshotsRow(input), previewsRow(input)];
}

export function readinessCounts(rows: ReadinessRow[]): Record<ReadinessState, number> {
  const counts: Record<ReadinessState, number> = { pass: 0, work: 0, fail: 0, unknown: 0 };
  for (const row of rows) counts[row.state] += 1;
  return counts;
}
