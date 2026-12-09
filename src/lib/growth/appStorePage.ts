// The App Store's web page of an app (apps.apple.com/<cc>/app/id<id>), for
// what Apple's lookup leaves out: the subtitle, the in-app events and the
// stories the page shows, the Editors' Choice badge, the app's place in its
// category's chart, and the apps the page lists under You Might Also Like.
// Competitors reads it for the user's App Store app and each followed one
// (rivalWatch.ts).
//
// Measured on 2026-12-04 (Ludo King, Pokémon GO, Duolingo, Peacock TV):
//
//   - /<cc>/app/id<id> answers 301 to an address with the app's name in it,
//     then 200 with about 0.8 MB of HTML. An app that does not exist, or is
//     not sold in that country, answers 404 (Ludo Wala in China).
//   - The page comes with no CORS header, so only the desktop app can read
//     it, and not through its HTTP plugin: the plugin adds an Origin header
//     to every request, and apps.apple.com answers any request with one 403
//     (measured on 20 pages outside Apple's cache, whatever the TLS stack, the
//     HTTP version or the other headers; a page in the cache answers either
//     way). The page is fetched by the Rust command abs_app_store_page
//     (src-tauri/src/store_page.rs), which sends no Origin. A 403 is still
//     reported as a refusal (AppStorePageRefused) and the check leaves the App
//     Store's pages alone until the next one.
//   - The data is the JSON in <script id="serialized-server-data">.
//     data[0].intent names the app and the storefront asked for, and
//     data[0].data is the page ($kind ShelfBasedProductPage):
//       lockup.title, lockup.subtitle      the name and the subtitle
//       shelfMapping.description           items[0].paragraph.text
//       shelfMapping.informationRibbon     badges by key: editorsChoice
//                                          (heading "Awards") and
//                                          chartPosition (content.position
//                                          "18", caption the category)
//       shelfMapping.appEvents             AppEvent items: appEventId, title,
//                                          subtitle, kind, startDate, endDate
//       shelfMapping.featuredIn            TodayCard items: heading, title,
//                                          the story in clickAction
//       shelfMapping.similarItems          You Might Also Like: Lockup items
//                                          with adamId, title, subtitle
//       shelfMapping.product_media_phone_  ProductMediaItem items, each a
//                                          screenshot or a preview video, with
//                                          an address template {w}x{h}{c}.{f}
//     A shelf the app has nothing for is left out of shelfMapping: Ludo King's
//     page has no appEvents, no featuredIn and no Editors' Choice badge.
//   - When the page or the app's lockup is not where Growth reads them, the
//     reader throws AppStorePageUnreadable rather than report an app with no
//     subtitle and no events.

import { isTauri } from '@/lib/desktop';
import { pause, throwIfAborted, untilStopped } from './http';

/** Spacing between two App Store web pages. Apple publishes no limit for them; this keeps a check at a person's pace. */
export const APP_STORE_PAGE_PACE_MS = 2_000;

/**
 * How long a page that answered 403 waits before Growth asks for it once more.
 * When anyone's request for a page carries an Origin header (a fetch made in a
 * browser does), apps.apple.com refuses it with a 403 if the page isn't in
 * its cache, and its edge then gives that 403 to every request for the page
 * for a second or two. Measured 2026-12-05: still 403 at 0.9 s, 200 at 2 s.
 */
export const APP_STORE_PAGE_RETRY_MS = 3_000;

/** An in-app event the page shows. */
export interface AppStoreEvent {
  id: string;
  title: string;
  subtitle: string;
  /** As Apple labels it: "SPECIAL EVENT", "CHALLENGE", "LIVE EVENT". */
  kind: string;
  /** ISO timestamps. */
  start: string | null;
  end: string | null;
}

/** A story on the App Store that features the app ("Featured In"). */
export interface AppStoreStory {
  id: string;
  /** The line above the title: "GAMES WE LOVE", "APP OF THE DAY". */
  heading: string;
  title: string;
  url: string | null;
}

/** An app the page lists under You Might Also Like. */
export interface RecommendedApp {
  id: string;
  name: string;
  subtitle: string;
}

/** One app's App Store web page in one country. */
export interface AppStorePage {
  id: string;
  territory: string;
  /** When the page was read, in ms. */
  readAt: number;
  name: string;
  /** Empty for an app with no subtitle. */
  subtitle: string;
  /** Null when the page has no description where Growth reads it. */
  description: string | null;
  /** Null when the page has no badges at all, so it says nothing either way. */
  editorsChoice: boolean | null;
  /** The app's place in its category's chart, as the page shows it ("#18 in Family"). */
  chart: { category: string; position: number } | null;
  events: AppStoreEvent[];
  stories: AppStoreStory[];
  /** You Might Also Like, in the page's order. Null when the page shows no such list. */
  recommends: RecommendedApp[] | null;
  /** The iPhone screenshots, in the page's order, without the preview videos. */
  screenshots: string[];
}

/** Whether this build can read App Store web pages: the desktop app only (no CORS header). */
export function canReadAppStorePages(): boolean {
  return isTauri();
}

/** An App Store web page that came back without the app's details where Growth reads them. */
export class AppStorePageUnreadable extends Error {
  constructor(appId: string) {
    super(`The App Store web page of app ${appId} did not have the app's details where Growth reads them`);
    this.name = 'AppStorePageUnreadable';
  }
}

/** The App Store answered HTTP 403 for a web page: it refused to show it to this app. */
export class AppStorePageRefused extends Error {
  constructor() {
    super('The App Store refused to show its web pages to Growth');
    this.name = 'AppStorePageRefused';
  }
}

let nextTurnAt = 0;

/** Wait for this window's turn at apps.apple.com: one page every APP_STORE_PAGE_PACE_MS. */
export async function appStorePageTurn(signal?: AbortSignal): Promise<void> {
  const now = Date.now();
  const at = Math.max(now, nextTurnAt);
  nextTurnAt = at + APP_STORE_PAGE_PACE_MS;
  if (at > now) await pause(at - now, signal);
}

/** The page of an app as a shopper in `territory` sees it. */
export function appStorePageUrl(appId: string, territory: string): string {
  return `https://apps.apple.com/${territory.toLowerCase()}/app/id${encodeURIComponent(appId)}`;
}

// --- reading ----------------------------------------------------------------------

type Json = Record<string, unknown>;

const DATA_SCRIPT = /<script\b[^>]*\bid=["']serialized-server-data["'][^>]*>([\s\S]*?)<\/script>/i;

function record(value: unknown): Json | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : null;
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : typeof value === 'number' ? String(value) : '';
}

/** The items of a shelf, the ones that are objects. */
function itemsOf(shelf: unknown): Json[] {
  const items = record(shelf)?.items;
  return Array.isArray(items) ? items.map(record).filter((item): item is Json => !!item) : [];
}

function cleanLine(value: unknown): string {
  return text(value).replace(/\s+/g, ' ').trim();
}

function hash(value: string): string {
  let result = 5381;
  for (let index = 0; index < value.length; index += 1) result = ((result << 5) + result + value.charCodeAt(index)) | 0;
  return (result >>> 0).toString(36);
}

/** The page's JSON, or null when the page has none that parses. */
function pageData(html: string): Json | null {
  const raw = DATA_SCRIPT.exec(html)?.[1];
  if (!raw) return null;
  try {
    return record(JSON.parse(raw));
  } catch {
    return null;
  }
}

function eventOf(item: Json): AppStoreEvent | null {
  const id = text(item.appEventId);
  const title = cleanLine(item.title);
  if (!id || !title) return null;
  return {
    id,
    title,
    subtitle: cleanLine(item.subtitle),
    kind: cleanLine(item.kind),
    start: text(item.startDate) || null,
    end: text(item.endDate) || null,
  };
}

function storyOf(item: Json): AppStoreStory | null {
  const heading = cleanLine(item.heading);
  const title = cleanLine(item.title);
  if (!heading && !title) return null;
  const action = record(item.clickAction);
  const url = text(action?.pageUrl) || null;
  const id = text(record(action?.destination)?.id) || (url ? /\/id(\d+)/.exec(url)?.[1] ?? '' : '') || hash(`${heading}|${title}`);
  return { id, heading, title, url };
}

function screenshotOf(item: Json): string | null {
  const shot = record(item.screenshot);
  const template = text(shot?.template);
  const width = Number(shot?.width);
  const height = Number(shot?.height);
  if (!template.startsWith('https://') || !Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return null;
  return template.replace('{w}', String(Math.round(width))).replace('{h}', String(Math.round(height))).replace('{c}', 'bb').replace('{f}', 'jpg');
}

/**
 * The app's page in `territory`, from the HTML apps.apple.com sends. Throws
 * AppStorePageUnreadable when the page data, the app's lockup or its name is
 * not where Growth reads them, or the page is about another app or another
 * storefront.
 */
export function readAppStorePage(html: string, appId: string, territory: string, readAt: number): AppStorePage {
  const data = pageData(html);
  const entries = Array.isArray(data?.data) ? (data.data as unknown[]).map(record).filter((entry): entry is Json => !!entry) : [];
  const entry = entries.find((candidate) => {
    const page = record(candidate.data);
    return page?.$kind === 'ShelfBasedProductPage' && text(record(page.lockup)?.adamId) === appId;
  });
  const page = record(entry?.data);
  const lockup = record(page?.lockup);
  const shelves = record(page?.shelfMapping);
  const name = cleanLine(lockup?.title) || cleanLine(page?.title);
  const storefront = text(record(entry?.intent)?.storefront).toLowerCase();
  if (!page || !lockup || !shelves || !name || (storefront && storefront !== territory.toLowerCase())) throw new AppStorePageUnreadable(appId);

  const ribbon = record(shelves.informationRibbon) ? itemsOf(shelves.informationRibbon) : null;
  const chartBadge = ribbon?.find((item) => item.key === 'chartPosition');
  const position = Number.parseInt(text(record(chartBadge?.content)?.position), 10);
  const category = cleanLine(chartBadge?.caption);
  const descriptionItem = itemsOf(shelves.description)[0];
  const description = record(descriptionItem?.paragraph) ? text(record(descriptionItem!.paragraph)!.text).trim() : null;

  return {
    id: appId,
    territory: territory.toUpperCase(),
    readAt,
    name,
    subtitle: cleanLine(lockup.subtitle),
    description,
    editorsChoice: ribbon ? ribbon.some((item) => item.key === 'editorsChoice') : null,
    chart: Number.isFinite(position) && position > 0 && category ? { category, position } : null,
    events: itemsOf(shelves.appEvents)
      .map(eventOf)
      .filter((event): event is AppStoreEvent => !!event),
    stories: itemsOf(shelves.featuredIn)
      .map(storyOf)
      .filter((story): story is AppStoreStory => !!story),
    recommends: record(shelves.similarItems)
      ? itemsOf(shelves.similarItems)
          .map((item) => ({ id: text(item.adamId), name: cleanLine(item.title), subtitle: cleanLine(item.subtitle) }))
          .filter((app) => /^\d+$/.test(app.id))
      : null,
    screenshots: itemsOf(shelves.product_media_phone_)
      .map(screenshotOf)
      .filter((url): url is string => !!url),
  };
}

/**
 * An app's App Store web page in `territory`, after this window's turn. Null
 * when the App Store has no such app there (404). A 403 is asked once more
 * after `retryMs` (APP_STORE_PAGE_RETRY_MS, tests pass less); a second 403
 * throws AppStorePageRefused.
 */
export async function fetchAppStorePage(
  appId: string,
  territory: string,
  options: { signal?: AbortSignal; now?: number; retryMs?: number } = {}
): Promise<AppStorePage | null> {
  await appStorePageTurn(options.signal);
  throwIfAborted(options.signal);
  const { invoke } = await import('@tauri-apps/api/core');
  // The desktop command has no cancel: Stop ends the wait, and a page that comes after is dropped.
  const ask = () => untilStopped(invoke<{ status: number; body: string }>('abs_app_store_page', { url: appStorePageUrl(appId, territory) }), options.signal);
  let answer = await ask();
  throwIfAborted(options.signal);
  if (answer.status === 403) {
    await pause(options.retryMs ?? APP_STORE_PAGE_RETRY_MS, options.signal);
    answer = await ask();
    throwIfAborted(options.signal);
    // The second ask counts as this window's next page.
    nextTurnAt = Math.max(nextTurnAt, Date.now() + APP_STORE_PAGE_PACE_MS);
  }
  if (answer.status === 404) return null;
  if (answer.status === 403) throw new AppStorePageRefused();
  if (answer.status !== 200) throw new Error(`The App Store web page answered HTTP ${answer.status}`);
  return readAppStorePage(answer.body, appId, territory, options.now ?? Date.now());
}
