// The cards on the Insights screen: what changed, what is wrong, what to do.
//
// Every rule is computed here, on this machine, from the stored numbers; no AI
// is involved, so the cards appear with no provider set up and say the same
// thing every time for the same data. A rule fires only on enough volume to
// mean something (a 40% jump from 10 impressions to 14 is noise), and the
// rate-based ones only once a significance test agrees.
//
// Ids are stable for as long as the condition they describe: trend cards are
// keyed by the week of the newest data, so dismissing one hides it for that
// week and a new week's trend is a new card.
//
// A Google Play app has no times seen, so its download rate is from page
// visits (rateOf), and the cards name Google and Play Console where an App
// Store app's name Apple and App Store Connect.

import { addDays, daysBetween, formatDay, weekStart, type DayWindow } from './dates';
import { formatCount, formatMoney, formatRate, formatRating, plural } from './format';
import {
  confidenceBar,
  describeEvents,
  eventImpact,
  formatChange,
  isFeatureSpike,
  proportionConfidence,
  CONFIDENT,
  MIN_DAYS_AFTER,
} from './impact';
import {
  byTerritory,
  bySource,
  compareWindows,
  completeThrough,
  dailySeries,
  indexRecords,
  proceedsCurrency,
  relativeChange,
  totalsFor,
  type Totals,
} from './metrics';
import {
  REVIEW_TOPIC_LABELS,
  averageRating,
  recentReviews,
  reviewDay,
  reviewsIn,
  topicCounts,
  unansweredLow,
} from './reviewTopics';
import { storeOf, type GrowthStore } from './stores';
import { languageCovers, listingLanguageFor, listingLanguageName, territoryName } from './territories';
import {
  sourceLabel,
  type DayRecord,
  type DayString,
  type Insight,
  type ListingIssue,
  type ListingSnapshot,
  type SourceType,
  type StoreReview,
  type TerritoryRating,
  type TimelineEvent,
} from './types';

export interface InsightInput {
  appId: string;
  records: DayRecord[];
  reviews: StoreReview[];
  ratings: TerritoryRating[];
  events: TimelineEvent[];
  listing: ListingSnapshot | null;
  listingIssues: ListingIssue[];
  /** Today, for the reviews, which arrive faster than the numbers. */
  today: DayString;
}

/** Below this many prior impressions, a percentage change in them is noise. */
const MIN_IMPRESSIONS = 500;
const MIN_DOWNLOADS = 50;
/** A language card needs this much traffic in the app overall... */
const LOCALIZE_MIN_BASE_VIEWS = 500;
const LOCALIZE_MIN_BASE_DOWNLOADS = 150;
/** ...and this much from the language itself. At most three such cards show. */
const LOCALIZE_MIN_VIEWS = 40;
const LOCALIZE_MIN_DOWNLOADS = 15;
const MILESTONES = [1_000, 5_000, 10_000, 25_000, 50_000, 100_000, 250_000, 500_000, 1_000_000, 5_000_000, 10_000_000];

export function buildInsights(input: InsightInput): Insight[] {
  const out: Insight[] = [];
  const byDate = indexRecords(input.records);
  const latest = completeThrough(input.records);
  if (latest) {
    const window: DayWindow = { from: addDays(latest, -13), to: latest };
    const week = weekStart(latest);
    const ctx: Ctx = { input, byDate, latest, window, week, out, store: storeOf(input.appId) };
    discovery(ctx);
    featured(ctx);
    conversion(ctx);
    downloads(ctx);
    milestones(ctx);
    revenue(ctx);
    markets(ctx);
    screenshots(ctx);
  }
  reviewInsights(input, out);
  ratingInsights(input, out);
  listingInsights(input, out);
  return out.sort((a, b) => b.weight - a.weight || b.date.localeCompare(a.date));
}

interface Ctx {
  input: InsightInput;
  byDate: Map<DayString, DayRecord>;
  latest: DayString;
  window: DayWindow;
  week: DayString;
  out: Insight[];
  store: GrowthStore;
}

/**
 * The store's download rate and what it is made of: from times seen on the
 * App Store, from page visits on Google Play.
 */
function rateOf(totals: Totals, store: GrowthStore): { rate: number | null; downloads: number; trials: number } {
  return store === 'playstore'
    ? { rate: totals.pageConversion, downloads: totals.pageConversionBase.downloads, trials: totals.pageConversionBase.uniquePageViews }
    : { rate: totals.conversion, downloads: totals.conversionBase.downloads, trials: totals.conversionBase.uniqueImpressions };
}

function weightFor(change: number, base: number): number {
  return Math.min(90, Math.round(35 + Math.abs(change) * 60 + Math.log10(Math.max(10, base)) * 4));
}

/** The source whose change explains most of a movement in `field`. */
function biggestMover(ctx: Ctx, field: 'impressions' | 'downloads'): { source: SourceType; delta: number } | null {
  const rows = bySource(ctx.byDate, ctx.window);
  const prior = new Map(
    bySource(ctx.byDate, { from: addDays(ctx.window.from, -14), to: addDays(ctx.window.from, -1) }).map((row) => [row.key, row.totals])
  );
  let best: { source: SourceType; delta: number } | null = null;
  for (const row of rows) {
    const before = prior.get(row.key);
    const delta = row.totals[field] - (before ? before[field] : 0);
    if (!best || Math.abs(delta) > Math.abs(best.delta)) best = { source: row.key as SourceType, delta };
  }
  return best;
}

function discovery(ctx: Ctx): void {
  const { current, previous } = compareWindows(ctx.byDate, ctx.window);
  if (!current.hasEngagement || !previous.hasEngagement || previous.impressions < MIN_IMPRESSIONS) return;
  const change = relativeChange(current.impressions, previous.impressions);
  if (change === null || Math.abs(change) < 0.25) return;
  const mover = biggestMover(ctx, 'impressions');
  const because =
    mover && Math.abs(mover.delta) > Math.abs(current.impressions - previous.impressions) * 0.4
      ? `, with ${formatCount(Math.abs(mover.delta))} ${mover.delta > 0 ? 'more' : 'fewer'} views from ${sourceLabel(mover.source, ctx.store)}`
      : '';
  ctx.out.push({
    id: `impressions:${ctx.week}`,
    appId: ctx.input.appId,
    kind: 'impressions',
    category: 'discovery',
    tone: change > 0 ? 'good' : 'warning',
    title: `Your app was seen ${formatChange(Math.abs(change)).replace('+', '')} ${change > 0 ? 'more' : 'less'} often in the last two weeks`,
    body: `People saw your app ${formatCount(current.impressions)} times compared with ${formatCount(previous.impressions)} in the previous two weeks${because}`,
    date: ctx.latest,
    weight: weightFor(change, previous.impressions),
    metric: { label: 'Times seen', value: formatCount(current.impressions), delta: change },
    action: { kind: 'ask', question: `Why was my app seen ${change > 0 ? 'more' : 'less'} often in the last two weeks?` },
  });
}

/** A day of browse impressions far above the usual is what a feature placement looks like. */
function featured(ctx: Ctx): void {
  const window: DayWindow = { from: addDays(ctx.latest, -41), to: ctx.latest };
  const series = dailySeries(ctx.byDate, window, 'impressions', { source: 'browse' });
  const values = series.map((point) => point.value);
  if (values.filter((value) => value !== null).length < 21) return;
  const baseline = median(values.slice(0, 28).filter((value): value is number => value !== null));
  if (baseline === null) return;
  let spike: { date: DayString; value: number } | null = null;
  for (const point of series.slice(-10)) {
    if (point.value === null) continue;
    if (isFeatureSpike(point.value, baseline) && (!spike || point.value > spike.value)) {
      spike = { date: point.date, value: point.value };
    }
  }
  if (!spike) return;
  const known = ctx.input.events.some(
    (event) => event.kind === 'featured' && Math.abs(daysBetween(event.date, spike!.date)) <= 3
  );
  if (known) return;
  ctx.out.push({
    id: `featured:${weekStart(spike.date)}`,
    appId: ctx.input.appId,
    kind: 'featured',
    category: 'discovery',
    tone: 'good',
    title: 'The App Store may have featured your app',
    body: `On ${formatDay(spike.date)}, people browsing the App Store saw your app ${formatCount(spike.value)} times, ${Math.round(
      spike.value / Math.max(1, baseline)
    )} times the usual number`,
    date: spike.date,
    weight: 80,
    metric: { label: 'Times seen while browsing', value: formatCount(spike.value) },
    action: { kind: 'timeline' },
  });
}

function conversion(ctx: Ctx): void {
  const totals = compareWindows(ctx.byDate, ctx.window);
  const current = rateOf(totals.current, ctx.store);
  const previous = rateOf(totals.previous, ctx.store);
  if (current.rate === null || previous.rate === null) return;
  const confidence = proportionConfidence(previous.downloads, previous.trials, current.downloads, current.trials);
  const change = relativeChange(current.rate, previous.rate);
  if (change === null || confidence === null || confidence < CONFIDENT || Math.abs(change) < 0.1) return;
  const up = change > 0;
  const play = ctx.store === 'playstore';
  ctx.out.push({
    id: `conversion:${ctx.week}`,
    appId: ctx.input.appId,
    kind: 'conversion',
    category: 'conversion',
    tone: up ? 'good' : 'problem',
    title: `Download rate ${up ? 'up' : 'down'} from ${formatRate(previous.rate)} to ${formatRate(current.rate)}`,
    body: play
      ? up
        ? 'A larger share of Google Play visitors now install your app'
        : 'Check the first screenshots, icon, short description and recent ratings on your Google Play page'
      : up
        ? 'Your app got more downloads per person who saw it in the App Store'
        : 'Check how your first three screenshots, icon, subtitle and rating look in search results',
    date: ctx.latest,
    weight: up ? weightFor(change, current.trials) : Math.min(98, weightFor(change, current.trials) + 10),
    metric: { label: 'Download rate', value: formatRate(current.rate), delta: change },
    action: up ? { kind: 'timeline' } : { kind: 'ask', question: 'Why did my download rate fall and what should I try first?' },
  });
}

function downloads(ctx: Ctx): void {
  const { current, previous } = compareWindows(ctx.byDate, ctx.window);
  if (previous.downloads < MIN_DOWNLOADS) return;
  const change = relativeChange(current.downloads, previous.downloads);
  if (change === null || Math.abs(change) < 0.2) return;
  const mover = current.hasDownloads ? biggestMover(ctx, 'downloads') : null;
  const because =
    mover && Math.abs(mover.delta) > Math.abs(current.downloads - previous.downloads) * 0.4
      ? `, with the biggest change in ${sourceLabel(mover.source, ctx.store)}`
      : '';
  ctx.out.push({
    id: `downloads:${ctx.week}`,
    appId: ctx.input.appId,
    kind: 'downloads',
    category: 'downloads',
    tone: change > 0 ? 'good' : 'warning',
    title: `New downloads ${change > 0 ? 'up' : 'down'} ${formatChange(Math.abs(change)).replace('+', '')} in the last two weeks`,
    body: `You got ${formatCount(current.downloads)} new downloads, compared with ${formatCount(previous.downloads)} in the previous two weeks${because}`,
    date: ctx.latest,
    weight: weightFor(change, previous.downloads),
    metric: { label: 'New downloads', value: formatCount(current.downloads), delta: change },
    action: { kind: 'ask', question: `Why did my downloads go ${change > 0 ? 'up' : 'down'} in the last two weeks?` },
  });
}

function milestones(ctx: Ctx): void {
  const sorted = [...ctx.input.records].sort((a, b) => a.date.localeCompare(b.date));
  let running = 0;
  let before = 0;
  const cutoff = addDays(ctx.latest, -13);
  for (const record of sorted) {
    const totals = totalsFor(ctx.byDate, { from: record.date, to: record.date });
    if (record.date < cutoff) before += totals.downloads;
    running += totals.downloads;
  }
  const passed = MILESTONES.filter((mark) => before < mark && running >= mark).pop();
  if (passed) {
    ctx.out.push({
      id: `milestone:${passed}`,
      appId: ctx.input.appId,
      kind: 'milestone',
      category: 'milestones',
      tone: 'good',
      title: `Your app passed ${formatCount(passed)} new downloads`,
      body: `Your app has ${formatCount(running)} new downloads since the first available report`,
      date: ctx.latest,
      weight: 60,
    });
  }

  // The best day in the data, if it is a recent one.
  const window: DayWindow = { from: sorted[0]?.date ?? ctx.latest, to: ctx.latest };
  const series = dailySeries(ctx.byDate, window, 'downloads');
  let best: { date: DayString; value: number } | null = null;
  for (const point of series) {
    if (point.value !== null && (!best || point.value > best.value)) best = { date: point.date, value: point.value };
  }
  if (best && series.length >= 60 && best.value >= 20 && daysBetween(best.date, ctx.latest) <= 6) {
    ctx.out.push({
      id: `best-day:${best.date}`,
      appId: ctx.input.appId,
      kind: 'best-day',
      category: 'milestones',
      tone: 'good',
      title: `${formatCount(best.value)} downloads on ${formatDay(best.date)}`,
      body: `That was your best day for downloads in ${series.length} days of tracking`,
      date: best.date,
      weight: 58,
    });
  }
}

function revenue(ctx: Ctx): void {
  const { current, previous } = compareWindows(ctx.byDate, ctx.window);
  if (!current.hasSales || !previous.hasSales) return;
  const currency = proceedsCurrency(current, previous);
  const now = current.proceeds[currency] ?? 0;
  const then = previous.proceeds[currency] ?? 0;
  if (then < 50) return;
  const change = relativeChange(now, then);
  if (change === null || Math.abs(change) < 0.2) return;
  ctx.out.push({
    id: `proceeds:${ctx.week}`,
    appId: ctx.input.appId,
    kind: 'proceeds',
    category: 'revenue',
    tone: change > 0 ? 'good' : 'warning',
    title: `Earnings ${change > 0 ? 'up' : 'down'} ${formatChange(Math.abs(change)).replace('+', '')} in the last two weeks`,
    body: `You earned ${formatMoney(now, currency)} in the last two weeks, compared with ${formatMoney(then, currency)} in the previous two weeks (earnings in ${currency} only)`,
    date: ctx.latest,
    weight: weightFor(change, then),
    metric: { label: 'Earnings', value: formatMoney(now, currency), delta: change },
  });
}

function markets(ctx: Ctx): void {
  const window28: DayWindow = { from: addDays(ctx.latest, -27), to: ctx.latest };
  const rows = byTerritory(ctx.byDate, window28);
  const all = totalsFor(ctx.byDate, window28);
  const listing = ctx.input.listing;
  const languages = listing?.locales.map((locale) => locale.locale) ?? [];

  // Growing markets: downloads doubled with real volume.
  const recent = byTerritory(ctx.byDate, ctx.window);
  for (const row of recent.slice(0, 15)) {
    if (row.change === null || row.change < 1 || row.totals.downloads < MIN_DOWNLOADS) continue;
    ctx.out.push({
      id: `market-growth:${row.key}:${ctx.week}`,
      appId: ctx.input.appId,
      kind: 'market-growth',
      category: 'markets',
      tone: 'good',
      title: `Downloads ${row.change >= 2 ? 'tripled' : 'doubled'} in ${territoryName(row.key)}`,
      body: `${territoryName(row.key)} had ${formatCount(row.totals.downloads)} new downloads in the last two weeks, ${Math.round(row.share * 100)}% of all your new downloads`,
      date: ctx.latest,
      weight: Math.min(75, 45 + Math.round(row.share * 100)),
      metric: { label: territoryName(row.key), value: formatCount(row.totals.downloads), delta: row.change },
      action: { kind: 'markets', territory: row.key },
    });
  }

  // A new storefront: real downloads now, none in the eight weeks before.
  for (const row of recent.slice(0, 25)) {
    if (row.totals.downloads < 20) continue;
    const before = totalsFor(ctx.byDate, { from: addDays(ctx.window.from, -56), to: addDays(ctx.window.from, -1) }, { territory: row.key });
    if (before.days < 28 || before.downloads > 0) continue;
    ctx.out.push({
      id: `market-new:${row.key}`,
      appId: ctx.input.appId,
      kind: 'market-new',
      category: 'markets',
      tone: 'good',
      title: `People in ${territoryName(row.key)} started downloading your app`,
      body: `${territoryName(row.key)} had ${formatCount(row.totals.downloads)} new downloads in the last two weeks, after none in the previous eight weeks`,
      date: ctx.latest,
      weight: 50,
      action: { kind: 'markets', territory: row.key },
    });
  }

  if (!listing || languages.length === 0) return;

  // Shoppers reading a listing in another language. Page views say who is
  // looking at the product page; downloads stand in when there are none.
  // Both need volume: on an app with 16 downloads a month, one download from
  // Greece is "6% of downloads" and says nothing about Greek shoppers.
  const pageViews = all.hasPageViews;
  const base = pageViews ? all.pageViews : all.downloads;
  if (base < (pageViews ? LOCALIZE_MIN_BASE_VIEWS : LOCALIZE_MIN_BASE_DOWNLOADS)) return;
  const missing = new Map<string, { territories: string[]; share: number; count: number }>();
  for (const row of rows) {
    const count = pageViews ? row.totals.pageViews : row.totals.downloads;
    const language = listingLanguageFor(row.key);
    if (languages.some((locale) => languageCovers(locale, language))) continue;
    const entry = missing.get(language) ?? { territories: [], share: 0, count: 0 };
    entry.territories.push(row.key);
    entry.share += count / base;
    entry.count += count;
    missing.set(language, entry);
  }
  const worthIt = Array.from(missing.entries())
    .filter(([, entry]) => entry.share >= 0.04 && entry.count >= (pageViews ? LOCALIZE_MIN_VIEWS : LOCALIZE_MIN_DOWNLOADS))
    .sort((a, b) => b[1].share - a[1].share)
    .slice(0, 3);
  for (const [language, entry] of worthIt) {
    const where = entry.territories.slice(0, 3).map(territoryName).join(', ');
    ctx.out.push({
      id: `localize:${language}`,
      appId: ctx.input.appId,
      kind: 'localize',
      category: 'markets',
      tone: 'warning',
      title: `${Math.round(entry.share * 100)}% of your ${pageViews ? 'page visits' : 'downloads'} come from countries where ${listingLanguageName(language)} is the main language`,
      body: `To reach more people in ${where}, translate your screenshots in the editor and add ${listingLanguageName(language)} to your store page`,
      date: ctx.latest,
      weight: Math.min(92, 55 + Math.round(entry.share * 150)),
      metric: { label: 'Share', value: `${Math.round(entry.share * 100)}%` },
      action: { kind: 'localize', locales: [language] },
    });
  }

  // A big market converting far below the rest. Google Play's rate is from
  // page visits, of which a country has fewer than times seen, so it needs fewer.
  const overall = rateOf(all, ctx.store);
  const minimum = ctx.store === 'playstore' ? 500 : 2000;
  if (overall.rate !== null) {
    for (const row of rows.slice(0, 10)) {
      const here = rateOf(row.totals, ctx.store);
      if (here.rate === null || here.trials < minimum) continue;
      if (here.rate > overall.rate * 0.55) continue;
      const confidence = proportionConfidence(overall.downloads - here.downloads, overall.trials - here.trials, here.downloads, here.trials);
      if (confidence === null || confidence < CONFIDENT) continue;
      const language = listingLanguageFor(row.key);
      const localized = languages.some((locale) => languageCovers(locale, language));
      ctx.out.push({
        id: `market-conversion:${row.key}:${ctx.week}`,
        appId: ctx.input.appId,
        kind: 'market-conversion',
        category: 'conversion',
        tone: 'warning',
        title: `Download rate in ${territoryName(row.key)} is ${formatRate(here.rate)}, compared with ${formatRate(overall.rate)} overall`,
        body: localized
          ? `Check whether your screenshots in ${listingLanguageName(language)} show what people in ${territoryName(row.key)} use the app for`
          : `Try translating your store page and screenshots into ${listingLanguageName(language)} for visitors in ${territoryName(row.key)}`,
        date: ctx.latest,
        weight: 62,
        metric: { label: 'Download rate', value: formatRate(here.rate) },
        action: localized ? { kind: 'markets', territory: row.key } : { kind: 'localize', locales: [language] },
      });
    }
  }
}

function screenshots(ctx: Ctx): void {
  const shots = ctx.input.events
    .filter((event) => event.kind === 'screenshots')
    .sort((a, b) => b.date.localeCompare(a.date));
  const latestShot = shots[0];
  if (latestShot) {
    const impact = eventImpact(ctx.byDate, latestShot, { latest: ctx.latest, events: ctx.input.events });
    const what = latestShot.projectName ? `the screenshots from "${latestShot.projectName}"` : 'your new screenshots';
    const rate = impact.measure !== 'downloads';
    const measure = rate ? 'download rate' : 'downloads per day';
    const play = ctx.store === 'playstore';
    let insight: Omit<Insight, 'id' | 'appId' | 'kind' | 'category' | 'date'> | null = null;
    if (impact.verdict === 'better' || impact.verdict === 'worse') {
      const better = impact.verdict === 'better';
      const size = formatChange(impact.change).replace(/^[+-]/, '');
      // Before and after, not a controlled test: say what moved, never that
      // the screenshots moved it, and name whatever else changed meanwhile.
      const others =
        impact.others.length > 0
          ? `Other events may have affected these results · ${describeEvents(impact.others)}`
          : `Sales and seasonal changes can affect downloads too`;
      insight = {
        tone: better ? 'good' : 'problem',
        title: `${rate ? 'Your download rate is' : 'Daily downloads are'} ${better ? 'up' : 'down'} ${size} since your new screenshots went live`,
        body: [
          `In the ${plural(impact.daysAfter, 'day')} after ${what} went live on ${formatDay(impact.liveDate ?? latestShot.date)}, ${rate ? `your download rate went from ${formatRate(impact.beforeRate)} to ${formatRate(impact.afterRate)}` : `daily downloads went from ${formatCount(impact.beforeRate)} to ${formatCount(impact.afterRate)}`}`,
          confidenceSentence(impact.confidence, confidenceBar(impact.daysAfter)),
          others,
          better ? '' : 'You can restore your previous design from the project history',
        ].filter(Boolean).join(' · '),
        weight: better ? 85 : 95,
        metric: { label: measure, value: rate ? formatRate(impact.afterRate) : formatCount(impact.afterRate), delta: impact.change ?? undefined },
        action: { kind: 'timeline', eventId: latestShot.id },
      };
    } else if (impact.verdict === 'not-live') {
      insight = play
        ? {
            tone: 'neutral',
            title: 'Send your screenshots for review in Play Console',
            body: 'When your screenshots appear on Google Play, enter that date in Overview to start the comparison',
            weight: 40,
            action: { kind: 'timeline', eventId: latestShot.id },
          }
        : {
            tone: 'neutral',
            title: `Your new screenshots go live with ${latestShot.version ? `version ${latestShot.version}` : 'the next release'}`,
            body: 'The comparison starts on the release date',
            weight: 40,
            action: { kind: 'timeline', eventId: latestShot.id },
          };
    } else if (impact.verdict === 'too-early' && impact.liveDate) {
      insight = {
        tone: 'neutral',
        title: `Screenshot comparison (${impact.daysAfter} of 14 days)`,
        body:
          impact.change !== null
            ? `The change in ${measure} so far is ${formatChange(impact.change)}, with ${plural(impact.daysToWait, 'day')} left to measure`
            : play
              ? `Still waiting for reports since ${formatDay(impact.liveDate)} because Google can take about a week to send them`
              : `Still waiting for reports since ${formatDay(impact.liveDate)} because Apple usually takes a day or two to send them`,
        weight: 45,
        action: { kind: 'timeline', eventId: latestShot.id },
      };
    } else if (impact.verdict === 'flat') {
      insight = {
        tone: 'neutral',
        title: `${rate ? 'Your download rate has' : 'Daily downloads have'} changed little since the screenshot update`,
        body: `The change of ${formatChange(impact.change)} over ${impact.daysAfter} days could be due to chance · ${
          play
            ? 'Compare two sets of screenshots with a store listing experiment in Play Console'
            : 'Compare two sets of screenshots with product page optimization in App Store Connect'
        }`,
        weight: 42,
        action: { kind: 'timeline', eventId: latestShot.id },
      };
    }
    if (insight) {
      ctx.out.push({
        id: `screenshots-impact:${latestShot.id}:${impact.verdict}`,
        appId: ctx.input.appId,
        kind: 'screenshots-impact',
        category: 'screenshots',
        date: impact.liveDate ?? latestShot.date,
        ...insight,
      });
    }
  }

  const sorted = [...ctx.input.records].sort((a, b) => a.date.localeCompare(b.date));
  const span = sorted.length > 1 ? daysBetween(sorted[0].date, ctx.latest) : 0;
  const lastShot = latestShot ? latestShot.date : null;
  if (span >= 60 && (!lastShot || daysBetween(lastShot, ctx.latest) > 90)) {
    ctx.out.push({
      id: `screenshots-stale:${ctx.week}`,
      appId: ctx.input.appId,
      kind: 'screenshots-stale',
      category: 'screenshots',
      tone: 'neutral',
      title: lastShot ? `Your screenshots have not changed in ${daysBetween(lastShot, ctx.latest)} days` : 'No new screenshots on the timeline yet',
      body: 'Upload screenshots from the editor to compare downloads before and after the update',
      date: ctx.latest,
      weight: 30,
      action: { kind: 'publish' },
    });
  }
}

function reviewInsights(input: InsightInput, out: Insight[]): void {
  const reviews = input.reviews;
  if (reviews.length === 0) return;
  const week = weekStart(input.today);

  const waiting = unansweredLow(recentReviews(reviews, input.today, 30));
  if (waiting.length > 0) {
    const oldest = waiting[0];
    out.push({
      id: `unanswered:${week}`,
      appId: input.appId,
      kind: 'unanswered',
      category: 'reviews',
      tone: 'warning',
      title: `${plural(waiting.length, 'low rating')} waiting for a reply`,
      body: `The oldest unanswered review with 1 or 2 stars in the last 30 days is from ${formatDay(reviewDay(oldest))} · ${
        storeOf(input.appId) === 'playstore'
          ? 'Replies are public and reviewers can update their ratings'
          : 'Apple notifies reviewers when you reply publicly, and they can update their ratings'
      }`,
      date: input.today,
      weight: Math.min(88, 50 + waiting.length * 4),
      metric: { label: 'Waiting', value: String(waiting.length) },
      action: { kind: 'reviews', rating: 2, unanswered: true },
    });
  }

  // A burst: three or more low ratings in three days, well above the usual pace.
  const lastThree = recentReviews(reviews, input.today, 3).filter((review) => review.rating <= 2);
  const before = reviewsIn(reviews, { from: addDays(input.today, -33), to: addDays(input.today, -3) }).filter((review) => review.rating <= 2);
  const usual = (before.length / 30) * 3;
  if (lastThree.length >= 3 && lastThree.length >= usual * 3) {
    out.push({
      id: `low-burst:${input.today}`,
      appId: input.appId,
      kind: 'low-burst',
      category: 'reviews',
      tone: 'problem',
      title: `${lastThree.length} low ratings in three days`,
      body: `Low ratings are coming in ${usual > 0 ? `${Math.round(lastThree.length / usual)} times faster` : 'much faster'} than usual, so check recent reviews for problems with the latest version`,
      date: input.today,
      weight: 94,
      action: { kind: 'reviews', rating: 2 },
    });
  }

  const recent = recentReviews(reviews, input.today, 14);
  for (const entry of topicCounts(recent.filter((review) => review.rating <= 2))) {
    if (entry.topic === 'praise' || entry.count < 3) continue;
    out.push({
      id: `topic:${entry.topic}:${week}`,
      appId: input.appId,
      kind: 'review-topic',
      category: 'reviews',
      tone: entry.topic === 'request' ? 'neutral' : 'warning',
      title: `${entry.count} low ratings in two weeks mention ${REVIEW_TOPIC_LABELS[entry.topic].toLowerCase()}`,
      body: 'Compare these reviews to see if people are reporting the same problem',
      date: input.today,
      weight: Math.min(85, 45 + entry.count * 5),
      action: { kind: 'reviews', topic: entry.topic },
    });
    if (out.filter((insight) => insight.kind === 'review-topic').length >= 2) break;
  }
}

function ratingInsights(input: InsightInput, out: Insight[]): void {
  const reviews = input.reviews;
  const recent = recentReviews(reviews, input.today, 14);
  const older = reviewsIn(reviews, { from: addDays(input.today, -56), to: addDays(input.today, -14) });
  const now = averageRating(recent);
  const then = averageRating(older);
  if (now !== null && then !== null && recent.length >= 8 && older.length >= 8 && then - now >= 0.5) {
    out.push({
      id: `rating-drop:${weekStart(input.today)}`,
      appId: input.appId,
      kind: 'rating-drop',
      category: 'ratings',
      tone: 'problem',
      title: `Recent reviews average ${formatRating(now)} stars, down from ${formatRating(then)}`,
      body: `This compares ${plural(recent.length, 'review')} from the past two weeks with the previous six weeks`,
      date: input.today,
      weight: 90,
      action: { kind: 'reviews', rating: 2 },
    });
  }

  // A release that people liked less than the one before it.
  const release = input.events
    .filter((event) => event.kind === 'release' && daysBetween(event.date, input.today) <= 45 && daysBetween(event.date, input.today) >= 5)
    .sort((a, b) => b.date.localeCompare(a.date))[0];
  if (release) {
    const after = reviewsIn(reviews, { from: release.date, to: input.today });
    const beforeRelease = reviewsIn(reviews, { from: addDays(release.date, -45), to: addDays(release.date, -1) });
    const a = averageRating(after);
    const b = averageRating(beforeRelease);
    if (a !== null && b !== null && after.length >= 5 && beforeRelease.length >= 5 && b - a >= 0.5) {
      out.push({
        id: `release-rating:${release.id}`,
        appId: input.appId,
        kind: 'release-rating',
        category: 'ratings',
        tone: 'problem',
        title: `Reviews since ${release.version ? `version ${release.version}` : release.title} average ${formatRating(a)} stars, down from ${formatRating(b)}`,
        body: 'Check reviews since the release for problems with the new version',
        date: release.date,
        weight: 92,
        action: { kind: 'reviews', rating: 2 },
      });
    }
  }

  // The storefront with the most ratings sliding below 4.5.
  const top = [...input.ratings].sort((a, b) => b.count - a.count)[0];
  if (top && top.count >= 50 && top.average < 4.5) {
    const all = input.ratings.reduce((acc, rating) => acc + rating.count, 0);
    const weighted = all > 0 ? input.ratings.reduce((acc, rating) => acc + rating.average * rating.count, 0) / all : top.average;
    out.push({
      id: `rating-below:${top.territory}:${formatRating(top.average)}`,
      appId: input.appId,
      kind: 'rating-below',
      category: 'ratings',
      tone: top.average < 4 ? 'problem' : 'warning',
      title: `${formatRating(top.average)} stars in ${territoryName(top.territory)}, where you have the most ratings`,
      body: `Your worldwide average is ${formatRating(weighted)} stars from ${formatCount(all)} ratings`,
      date: input.today,
      weight: top.average < 4 ? 80 : 55,
      action: { kind: 'reviews' },
    });
  }
}

function listingInsights(input: InsightInput, out: Insight[]): void {
  const issues = input.listingIssues;
  if (!input.listing || issues.length === 0) return;
  const problems = issues.filter((entry) => entry.severity === 'problem');
  const warnings = issues.filter((entry) => entry.severity === 'warning');
  if (problems.length + warnings.length > 0) {
    const fixable = issues.filter((entry) => entry.fix).length;
    const parts = [
      problems.length > 0 ? plural(problems.length, 'problem') : null,
      warnings.length > 0 ? plural(warnings.length, 'warning') : null,
    ].filter(Boolean);
    out.push({
      id: `listing:${input.listing.versionId}:${problems.length}:${warnings.length}`,
      appId: input.appId,
      kind: 'listing',
      category: 'listing',
      tone: problems.length > 0 ? 'problem' : 'warning',
      title: input.listing.versionString
        ? `Your store page for version ${input.listing.versionString} has ${parts.join(' and ')}`
        : `Your store page has ${parts.join(' and ')}`,
      body: `${(problems[0] ?? warnings[0]).title}${
        fixable === 1 ? ' · One fix is ready to apply' : fixable > 1 ? ` · ${fixable} fixes are ready to apply` : ''
      }`,
      date: input.today,
      weight: problems.length > 0 ? 76 : 52,
      action: { kind: 'listing' },
    });
  }
  for (const entry of issues.filter((candidate) => candidate.id.endsWith(':screenshots-borrowed')).slice(0, 2)) {
    out.push({
      id: `borrowed:${entry.locale}`,
      appId: input.appId,
      kind: 'borrowed-screenshots',
      category: 'screenshots',
      tone: 'warning',
      title: entry.title,
      body: entry.detail,
      date: input.today,
      weight: 64,
      action: { kind: 'localize', locales: [entry.locale] },
    });
  }
}

/**
 * A test never proves a difference outright, so the figure is capped at 99%:
 * "100% confidence" would claim more than the statistics can.
 */
export function confidenceSentence(confidence: number | null, bar: number | null = CONFIDENT): string {
  if (confidence === null) return '';
  const percent = Math.min(99, Math.round(confidence * 100));
  if (bar === null) return `Check back after at least ${MIN_DAYS_AFTER} days of data`;
  if (confidence >= bar) return `The difference is unlikely to be due to chance (${percent}% confidence)`;
  // While the window fills it is read again every day, so the bar is higher.
  if (bar > CONFIDENT) return 'A few more days of data will help confirm the result';
  return `The difference could be due to chance (${percent}% confidence)`;
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/** The headline numbers the overview tiles and the AI digest share. */
export function headline(byDate: Map<DayString, DayRecord>, window: DayWindow): { current: Totals; previous: Totals } {
  const { current, previous } = compareWindows(byDate, window);
  return { current, previous };
}
