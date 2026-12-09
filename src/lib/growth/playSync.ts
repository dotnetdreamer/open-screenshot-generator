// Fetching everything for one Google Play app and folding it into the local
// database, the counterpart of sync.ts for the App Store.
//
// Three sources, each failing on its own like Apple's feeds:
//
//   listing    the store page, read through an edit that is never committed
//   reviews    the Reviews API: reviews written or changed in the last week
//   reports    the monthly report files in the account's Cloud Storage
//              bucket: installs, store listing visitors and acquisitions,
//              ratings, and every month's reviews. These need the bucket's
//              address (Setup) and a permission on the service account.
//
// The report files are rewritten as a month fills, so each one is read again
// only when Cloud Storage says it changed since the last read. A month's
// numbers replace what that month had before (records.ts), so reading a file
// twice never doubles anything.

import type { PlayCredentials } from '@/lib/publish/types';
import { combineBatches } from './analyticsReport';
import { syncPlayHealth } from './healthSync';
import { addDays, formatDay, today, windowEndingAt } from './dates';
import { announceGrowthChange, readDays, readMeta, readRatings, readReviews, writeListing, writeMeta, writeRatings, writeReviews } from './db';
import { formatRating } from './format';
import {
  PlayAuthError,
  PlayForbiddenError,
  PlayNotFoundError,
  downloadReportObject,
  fetchPlayListing,
  fetchPlayReviews,
  listReportObjects,
  type ReportObject,
} from './play';
import {
  fillMonthDays,
  parseInstallsReport,
  parseRatingsHistory,
  parseRatingsReport,
  parseReviewsReport,
  parseStorePerformanceByCountry,
  parseStorePerformanceBySource,
  parseSearchTerms,
  playReportText,
  reportFile,
  reportPrefix,
  type PlayReportKind,
} from './playReports';
import { dropOldParts, dropParts, hasPart, readPart, type PartRef } from './keptParts';
import type { FeedBatch } from './records';
import { packageOf } from './stores';
import { SEARCH_TERMS_VERSION, searchTermKeys, writeSearchTermMonths } from './searchTerms';
import { recordRatings, todaysReadings } from './ratingHistory';
import { canReadGooglePlay, fetchPlayPage } from './playPage';
import { byTerritory, indexRecords } from './metrics';
import { carryAll, reviewsFromFile } from './reviewInbox';
import { noteNewReviews } from './reviewAlerts';
import { IDLE_STATUS, describe, exclusiveSync, isAbort, mergeAndWrite, metaKeys, type LiveListing } from './sync';
import type { FeedId, FeedStatus, GrowthApp, GrowthFeed, RatingPoint, SyncProgress, SyncStatus, TerritoryRating } from './types';

export interface PlaySyncOptions {
  credentials: PlayCredentials;
  /** The Google Play app, `play:` and its package name (stores.ts). */
  app: GrowthApp;
  /** The reports bucket's name, from the Cloud Storage URI under Setup. */
  bucket?: string | null;
  historyDays: number;
  feeds?: GrowthFeed[];
  signal?: AbortSignal;
  onStatus?: (status: SyncStatus) => void;
  onProgress?: (progress: SyncProgress | null) => void;
  /** As in SyncOptions: the monitor's sync, or Growth's when the numbers are old. */
  onItsOwn?: boolean;
}

/** Sync one Google Play app. One at a time per app, as syncApp does for the App Store. */
export function syncPlayApp(options: PlaySyncOptions): Promise<SyncStatus> {
  return exclusiveSync(options.app.id, options.signal, (signal) => runPlaySync({ ...options, signal }), options.onItsOwn);
}

const NO_BUCKET = 'Add your Cloud Storage URI under Setup to see downloads, page visits and ratings';
/** Raised when the ratings history starts keeping something new from the files, so they are read once more. */
const RATINGS_HISTORY_VERSION = 1;
const ratingsHistoryKey = (appId: string) => `play:ratings-history:${appId}`;
/** Review files read before Growth kept a review's build are read again once for it (app health names builds by it). */
const REVIEW_BUILDS_VERSION = 1;
const reviewBuildsKey = (appId: string) => `play:review-builds:${appId}`;
/**
 * The files each one-time pass (search terms, ratings history, review builds)
 * has read while it is not done, with the pass's version. A pass was marked
 * done only at its end, so after a refresh stopped or failed partway the next
 * one read every file of the pass again (the eleventh audit's sweep).
 */
const firstReadsKey = (appId: string) => `play:first-reads:${appId}`;
type FirstPass = 'terms' | 'history' | 'builds';
type FirstReads = Partial<Record<FirstPass, { v: number; files: Record<string, string> }>>;
const NO_REPORT_ACCESS =
  'Your service account cannot read the report files. In Play Console, under Users and permissions, give the service account the View app information permission for the whole account. The permission can take a day or more to work';

async function runPlaySync(options: PlaySyncOptions): Promise<SyncStatus> {
  const appId = options.app.id;
  const wanted = new Set<GrowthFeed>(options.feeds ?? ['listing', 'reviews', 'analytics', 'ratings', 'health']);
  // Google Play has no Sales and Trends: that line stays as it is.
  wanted.delete('sales');
  const status: SyncStatus = { ...IDLE_STATUS, ...((await readMeta<SyncStatus>(metaKeys.status(appId))) ?? {}) };
  for (const feed of wanted) status[feed] = { ...status[feed], state: 'syncing' };
  const emit = () => options.onStatus?.({ ...status });
  emit();
  const setProgress = (value: SyncProgress | null) => options.onProgress?.(value);

  let authFailure: string | null = null;
  const settle = (feed: GrowthFeed, value: FeedStatus) => {
    status[feed] = { ...value, updatedAt: Date.now() };
    emit();
  };
  const failure = (error: unknown): FeedStatus => {
    if (isAbort(error, options.signal)) return { state: 'idle', message: 'The refresh was stopped' };
    if (error instanceof PlayAuthError) {
      authFailure = error.message;
      return { state: 'error', message: error.message };
    }
    console.error('Growth sync of a Google Play app failed', error);
    return { state: 'error', message: describe(error) };
  };
  const run = async (feed: GrowthFeed, task: () => Promise<FeedStatus>) => {
    if (!wanted.has(feed)) return;
    if (authFailure) return settle(feed, { state: 'error', message: authFailure });
    try {
      settle(feed, await task());
    } catch (error) {
      settle(feed, failure(error));
    } finally {
      setProgress(null);
    }
    announceGrowthChange(appId);
  };

  await run('listing', () => syncListing(options));
  await run('reviews', () => syncReviews(options, setProgress));

  if (wanted.has('analytics') || wanted.has('ratings')) {
    const bucket = options.bucket?.trim();
    if (authFailure) {
      if (wanted.has('analytics')) settle('analytics', { state: 'error', message: authFailure });
      if (wanted.has('ratings')) settle('ratings', { state: 'error', message: authFailure });
    } else if (!bucket) {
      if (wanted.has('analytics')) settle('analytics', { state: 'needs-setup', message: NO_BUCKET });
      if (wanted.has('ratings')) settle('ratings', { state: 'needs-setup', message: NO_BUCKET });
    } else {
      try {
        const result = await syncReports(options, bucket, setProgress);
        if (wanted.has('analytics')) settle('analytics', result.numbers);
        if (wanted.has('ratings')) settle('ratings', result.ratings);
        // Reviews from the monthly files fill in what the Reviews API no
        // longer hands out, so the reviews line counts them too.
        if (result.reviewsAdded > 0 && status.reviews.state !== 'error' && status.reviews.state !== 'forbidden') {
          const total = (await readReviews(appId)).length;
          settle('reviews', { state: 'ok', message: `${total} written review${total === 1 ? '' : 's'}` });
        }
      } catch (error) {
        const reason =
          error instanceof PlayForbiddenError
            ? { state: 'forbidden' as const, message: NO_REPORT_ACCESS }
            : error instanceof PlayNotFoundError
              ? { state: 'error' as const, message: 'Google could not find that Cloud Storage bucket. Copy the Cloud Storage URI again in Play Console, under Manage account, then Play apps reports' }
              : failure(error);
        if (wanted.has('analytics')) settle('analytics', reason);
        if (wanted.has('ratings')) settle('ratings', reason);
      } finally {
        setProgress(null);
      }
      announceGrowthChange(appId);
    }
  }
  // Android vitals, from their own API (healthSync.ts), before the ratings pages that end a refresh.
  await run('health', () => syncPlayHealth(options, setProgress));

  if (wanted.has('ratings') && !authFailure) {
    try {
      await readOwnPlayPages(options, setProgress);
    } catch (error) {
      if (!isAbort(error, options.signal)) console.error('Growth sync: reading the Google Play page of the app failed', error);
    } finally {
      setProgress(null);
    }
  }

  options.onProgress?.(null);
  await writeMeta(metaKeys.status(appId), status);
  if (!options.signal?.aborted) await writeMeta(metaKeys.lastSync(appId), Date.now());
  if (wanted.has('reviews')) await noteNewReviews(appId, options.app.name).catch((error) => console.error('Looking for new reviews failed', error));
  announceGrowthChange(appId);
  return status;
}

// --- stars from the app's page ---------------------------------------------------

/** Countries whose Google Play page a refresh reads for the stars, every RATINGS_PAGES_EVERY_MS. */
const STAR_PAGE_COUNTRIES = 3;
const RATINGS_PAGES_EVERY_MS = 12 * 3_600_000;
const pagesReadKey = (appId: string) => `play:pages:${appId}`;

/**
 * The app's own Google Play page in its busiest countries (desktop only): the
 * count of ratings and the ratings per star, which the report files do not
 * have, go into the ratings history. Twice a day at most, since a page is
 * about 220 KB.
 */
async function readOwnPlayPages(options: PlaySyncOptions, setProgress: (value: SyncProgress | null) => void): Promise<void> {
  if (!canReadGooglePlay()) return;
  const appId = options.app.id;
  const packageName = packageOf(appId);
  if (!packageName) return;
  const last = (await readMeta<number>(pagesReadKey(appId))) ?? 0;
  if (Date.now() - last < RATINGS_PAGES_EVERY_MS) return;
  const records = await readDays(appId);
  const latest = records.reduce((max, record) => (record.date > max ? record.date : max), '');
  const busiest = latest ? byTerritory(indexRecords(records), windowEndingAt(latest, 90)).sort((a, b) => b.totals.downloads - a.totals.downloads).map((row) => row.key) : [];
  const countries = Array.from(new Set([...busiest.filter((code) => /^[A-Z]{2}$/.test(code) && code !== 'ZZ'), 'US'])).slice(0, STAR_PAGE_COUNTRIES);
  const readings: Record<string, RatingPoint> = {};
  try {
    for (const [index, territory] of countries.entries()) {
      setProgress({ label: 'Google Play ratings', done: index, total: countries.length });
      const page = await fetchPlayPage(packageName, territory, { signal: options.signal });
      const storefront = page?.storefront;
      if (storefront?.rating !== null && storefront?.rating !== undefined && storefront.ratingCount !== null) {
        readings[territory] = { average: storefront.rating, count: storefront.ratingCount, ...(storefront.stars ? { stars: storefront.stars } : {}), at: Date.now() };
      }
    }
  } finally {
    // The countries read before a Stop or a failure are kept. They waited in
    // memory for the last country, so a Stop lost all of them (the tenth
    // audit's sweep). Only a full round counts as read.
    await recordRatings(appId, todaysReadings(readings));
  }
  await writeMeta(pagesReadKey(appId), Date.now());
}

// --- the store page ----------------------------------------------------------------

async function syncListing(options: PlaySyncOptions): Promise<FeedStatus> {
  try {
    const result = await fetchPlayListing(options.credentials, options.app.id, options.signal);
    if (!result) return { state: 'empty', message: 'Your app has no store page on Google Play yet' };
    await writeListing(result.listing);
    const live: LiveListing = {
      version: '',
      releaseDate: null,
      screenshotUrls: result.images.screenshotUrls,
      ipadScreenshotUrls: [],
      storeUrl: result.images.storeUrl,
      iconUrl: result.images.iconUrl,
      checkedAt: Date.now(),
    };
    await writeMeta(metaKeys.live(options.app.id), live);
    const primary = result.listing.locales.find((entry) => entry.locale === result.listing.primaryLocale);
    await writeMeta(metaKeys.playApp(options.app.id), { name: primary?.name || options.app.name, iconUrl: result.images.iconUrl });
    const count = result.listing.locales.length;
    return { state: 'ok', message: `${count} language${count === 1 ? '' : 's'}` };
  } catch (error) {
    if (error instanceof PlayForbiddenError) {
      return { state: 'forbidden', message: 'Your service account cannot load the store page. In Play Console, give the service account access to this app' };
    }
    if (error instanceof PlayNotFoundError) {
      return {
        state: 'error',
        message: `Google Play does not know the package ${packageOf(options.app.id) ?? ''}. Check the package name under Setup`,
      };
    }
    throw error;
  }
}

// --- reviews ------------------------------------------------------------------------

async function syncReviews(options: PlaySyncOptions, setProgress: (value: SyncProgress | null) => void): Promise<FeedStatus> {
  const appId = options.app.id;
  setProgress({ label: 'reviews', done: 0, total: 1 });
  try {
    // Each page is stored as it comes, so a Stop or a failure on a later page
    // keeps the ones before it (twelfth audit). Google hands out the whole
    // last week on every refresh, so the next one reads what was left.
    await fetchPlayReviews(options.credentials, appId, {
      signal: options.signal,
      onPage: async (page) => writeReviews(carryAll(await readReviews(appId), page)),
    });
    const total = (await readReviews(appId)).length;
    if (total === 0) return { state: 'empty', message: 'No written reviews in the last 7 days' };
    return { state: 'ok', message: `${total} written review${total === 1 ? '' : 's'}` };
  } catch (error) {
    if (error instanceof PlayForbiddenError) {
      return { state: 'forbidden', message: 'Your service account cannot load reviews. In Play Console, give the service account the permission to reply to reviews' };
    }
    throw error;
  }
}

// --- the report files ----------------------------------------------------------------

interface ReportsResult {
  numbers: FeedStatus;
  ratings: FeedStatus;
  reviewsAdded: number;
}

interface ReportGroup {
  feed: FeedId;
  month: string;
  files: ReportObject[];
}

function monthOf(day: string): string {
  return day.slice(0, 7).replace('-', '');
}

async function syncReports(options: PlaySyncOptions, bucket: string, setProgress: (value: SyncProgress | null) => void): Promise<ReportsResult> {
  const appId = options.app.id;
  const packageName = packageOf(appId) ?? options.credentials.packageName.trim();
  const kinds: PlayReportKind[] = ['installs', 'visits-country', 'ratings-overview', 'reviews'];
  // One listing per folder: the two store performance files share one, as do the two ratings files.
  const listed: ReportObject[] = [];
  for (const kind of kinds) listed.push(...(await listReportObjects(options.credentials, bucket, reportPrefix(kind, packageName), options.signal)));

  const files = listed
    .map((object) => ({ object, info: reportFile(object.name, packageName) }))
    .filter((entry): entry is { object: ReportObject; info: NonNullable<ReturnType<typeof reportFile>> } => !!entry.info);
  if (files.length === 0) {
    const none = { state: 'pending' as const, message: 'Google has not made report files for your app yet. New apps get the first files after a few days' };
    return { numbers: none, ratings: none, reviewsAdded: 0 };
  }

  const read = { ...((await readMeta<Record<string, string>>(metaKeys.playFiles(appId))) ?? {}) };
  await dropOldParts(appId).catch(() => undefined);
  const firstMonth = monthOf(addDays(today(), -Math.max(30, options.historyDays)));
  const changed = (object: ReportObject) => read[object.name] !== object.updated;
  const passes: Record<FirstPass, { version: number; key: string }> = {
    terms: { version: SEARCH_TERMS_VERSION, key: searchTermKeys.read(appId) },
    history: { version: RATINGS_HISTORY_VERSION, key: ratingsHistoryKey(appId) },
    builds: { version: REVIEW_BUILDS_VERSION, key: reviewBuildsKey(appId) },
  };
  const firstReads: FirstReads = (await readMeta<FirstReads>(firstReadsKey(appId))) ?? {};
  /** Whether a pass not done yet has read this file, as it is now. */
  const readFor = (pass: FirstPass, object: ReportObject) =>
    firstReads[pass]?.v === passes[pass].version && firstReads[pass]?.files?.[object.name] === object.updated;
  const noteReadFor = async (pass: FirstPass, object: ReportObject) => {
    const kept = (firstReads[pass]?.v === passes[pass].version && firstReads[pass]?.files) || {};
    firstReads[pass] = { v: passes[pass].version, files: { ...kept, [object.name]: object.updated } };
    await writeMeta(firstReadsKey(appId), firstReads);
  };
  const passDone = async (pass: FirstPass) => {
    await writeMeta(passes[pass].key, passes[pass].version);
    if (!firstReads[pass]) return;
    delete firstReads[pass];
    await writeMeta(firstReadsKey(appId), firstReads);
  };

  // Numbers: a month is read again when any of its files changed.
  const groups = new Map<string, ReportGroup>();
  for (const { object, info } of files) {
    const feed: FeedId | null = info.kind === 'installs' ? 'installs' : info.kind.startsWith('visits') ? 'visits' : null;
    if (!feed || info.month < firstMonth) continue;
    const key = `${feed}:${info.month}`;
    const group = groups.get(key) ?? { feed, month: info.month, files: [] };
    group.files.push(object);
    groups.set(key, group);
  }
  const numberWork = Array.from(groups.values())
    .filter((group) => group.files.some(changed))
    .sort((a, b) => a.month.localeCompare(b.month));
  // Ratings: only the newest two months matter, since the newest day wins.
  const ratingFiles = files
    .filter((entry) => entry.info.kind === 'ratings-overview' || entry.info.kind === 'ratings-country')
    .sort((a, b) => b.info.month.localeCompare(a.info.month));
  const ratingMonths = Array.from(new Set(ratingFiles.map((entry) => entry.info.month))).slice(0, 2);
  const ratingWork = ratingFiles.filter((entry) => ratingMonths.includes(entry.info.month));
  const ratingsChanged = ratingWork.some((entry) => changed(entry.object));
  // The ratings history takes every day of every month, read once. Files read
  // before the history was kept are read again once for it.
  const historyRead = ((await readMeta<number>(ratingsHistoryKey(appId))) ?? 0) >= RATINGS_HISTORY_VERSION;
  const historyWork = ratingFiles.filter(
    (entry) =>
      ((!historyRead && !readFor('history', entry.object)) || changed(entry.object)) && !(ratingsChanged && ratingMonths.includes(entry.info.month))
  );
  const buildsRead = ((await readMeta<number>(reviewBuildsKey(appId))) ?? 0) >= REVIEW_BUILDS_VERSION;
  // The search terms of the traffic source files: read with the month's numbers when those change, and every file
  // once more when the terms were never read from it (files read before Keywords used them).
  const termsRead = ((await readMeta<number>(searchTermKeys.read(appId))) ?? 0) >= SEARCH_TERMS_VERSION;
  const termWork = files.filter(
    (entry) => entry.info.kind === 'visits-source' && entry.info.month >= firstMonth && ((!termsRead && !readFor('terms', entry.object)) || changed(entry.object))
  );
  // A file's terms are kept as soon as it is read, before the file counts as
  // read: a refresh that stops or fails later on would otherwise mark the
  // month read with its terms lost, and the next refresh would skip it.
  const keepTerms = (month: string, text: string) => writeSearchTermMonths(appId, parseSearchTerms(text), [month]);
  const reviewWork = files.filter(
    (entry) => entry.info.kind === 'reviews' && entry.info.month >= firstMonth && ((!buildsRead && !readFor('builds', entry.object)) || changed(entry.object))
  );

  const inNumbers = new Set(numberWork.flatMap((group) => group.files.map((object) => object.name)));
  const termOnly = termWork.filter((entry) => !inNumbers.has(entry.object.name));
  const total =
    numberWork.reduce((sum, group) => sum + group.files.length, 0) +
    (ratingsChanged ? ratingWork.length : 0) +
    historyWork.length +
    reviewWork.length +
    termOnly.length;
  let done = 0;
  const step = () => {
    done += 1;
    setProgress({ label: 'Google Play reports', done, total });
  };
  setProgress({ label: 'Google Play reports', done, total });

  const download = async (object: ReportObject) => {
    const text = await playReportText(await downloadReportObject(options.credentials, bucket, object.name, options.signal));
    step();
    return text;
  };

  // A file of a batch, read once: the reading kept from a refresh stopped
  // partway (keptParts.ts), or the download.
  const partOf = (object: ReportObject): PartRef => ({ file: object.name, version: object.updated });

  for (const group of numberWork) {
    const batches: FeedBatch[] = [];
    for (const object of group.files) {
      const info = reportFile(object.name, packageName);
      const batch = await readPart(
        appId,
        partOf(object),
        async (): Promise<FeedBatch> => {
          const text = await download(object);
          if (info?.kind === 'installs') return parseInstallsReport(text);
          if (info?.kind === 'visits-country') return parseStorePerformanceByCountry(text);
          if (info?.kind !== 'visits-source') return new Map();
          await keepTerms(info.month, text);
          if (!termsRead) await noteReadFor('terms', object);
          return parseStorePerformanceBySource(text);
        },
        { keep: group.files.length > 1, onKept: step }
      );
      batches.push(batch);
    }
    const combined = fillMonthDays(combineBatches(batches));
    await mergeAndWrite(Array.from(combined, ([date, day]) => ({ appId, date, feed: group.feed, day })));
    for (const object of group.files) read[object.name] = object.updated;
    await writeMeta(metaKeys.playFiles(appId), read);
    if (group.files.length > 1) await dropParts(appId, group.files.map(partOf));
    announceGrowthChange(appId);
  }

  for (const entry of termOnly) {
    await keepTerms(entry.info.month, await download(entry.object));
    if (!termsRead) await noteReadFor('terms', entry.object);
  }
  if (!termsRead) await passDone('terms');

  if (ratingsChanged) {
    const now = Date.now();
    const newest = new Map<string, TerritoryRating>();
    // Oldest month first, so the newest month's averages win. A file read by
    // a refresh that stopped before the last one is not downloaded again: its
    // averages were kept, and its days went into the history when it was read.
    for (const entry of [...ratingWork].reverse()) {
      const ratings = await readPart(
        appId,
        partOf(entry.object),
        async () => {
          const text = await download(entry.object);
          await recordRatings(appId, parseRatingsHistory(text, now));
          if (!historyRead) await noteReadFor('history', entry.object);
          return parseRatingsReport(text, appId, now);
        },
        { keep: ratingWork.length > 1, onKept: step }
      );
      for (const rating of ratings) newest.set(rating.territory, { ...rating, checkedAt: now });
    }
    await writeRatings(Array.from(newest.values()));
    for (const entry of ratingWork) read[entry.object.name] = entry.object.updated;
    await writeMeta(metaKeys.playFiles(appId), read);
    if (ratingWork.length > 1) await dropParts(appId, ratingWork.map((entry) => partOf(entry.object)));
  }
  for (const entry of historyWork) {
    // A ratings file a refresh read whole and then stopped before the newest
    // two months were written put its days into the history as it was read
    // (above). A month that came out since moves the file here, out of the
    // newest two, and it was downloaded again (the thirteenth audit).
    const kept = await hasPart(appId, partOf(entry.object));
    if (kept) step();
    else await recordRatings(appId, parseRatingsHistory(await download(entry.object), Date.now()));
    read[entry.object.name] = entry.object.updated;
    await writeMeta(metaKeys.playFiles(appId), read);
    if (!historyRead) await noteReadFor('history', entry.object);
    if (kept) await dropParts(appId, [partOf(entry.object)]);
  }
  if (!historyRead) await passDone('history');

  let reviewsAdded = 0;
  if (reviewWork.length > 0) {
    // A review the Reviews API sent is newer than the month's file, so it is kept as it is.
    const known = new Map((await readReviews(appId)).map((review) => [review.id, review]));
    for (const entry of reviewWork) {
      const { write, added } = reviewsFromFile(known, parseReviewsReport(await download(entry.object), appId));
      reviewsAdded += added;
      for (const review of write) known.set(review.id, review);
      await writeReviews(write);
      read[entry.object.name] = entry.object.updated;
      await writeMeta(metaKeys.playFiles(appId), read);
      if (!buildsRead) await noteReadFor('builds', entry.object);
    }
  }
  if (!buildsRead) await passDone('builds');

  const hasNumberFiles = files.some((entry) => entry.info.kind === 'installs' || entry.info.kind.startsWith('visits'));
  const newest = (await readDays(appId))
    .filter((record) => record.feeds.installs !== undefined || record.feeds.visits !== undefined)
    .reduce((max, record) => (record.date > max ? record.date : max), '');
  const ratings = await readRatings(appId);
  return {
    numbers: !hasNumberFiles
      ? { state: 'pending', message: 'Google has not made the download and page visit files for your app yet' }
      : { state: 'ok', message: newest ? `Numbers up to ${formatDay(newest, { withYear: true })}` : 'Up to date' },
    ratings: ratings.length === 0 ? { state: 'empty', message: 'No ratings yet' } : { state: 'ok', message: ratingsMessage(ratings) },
    reviewsAdded,
  };
}

function ratingsMessage(ratings: TerritoryRating[]): string {
  const overall = ratings.find((rating) => rating.territory === 'ZZ');
  const countries = ratings.filter((rating) => rating.territory !== 'ZZ').length;
  const average = overall ? `${formatRating(overall.average)} stars on average` : 'Ratings loaded';
  return countries > 0 ? `${average}, ratings from ${countries} ${countries === 1 ? 'country' : 'countries'}` : average;
}
