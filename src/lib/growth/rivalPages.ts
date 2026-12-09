// Competitors' second look at each App Store app, through the App Store's web
// page (appStorePage.ts), and at every app's screenshots, through the caption
// text on them (captions.ts): what is kept, what counts as a change, which
// pages a check still owes, and where the user's app shows under You Might
// Also Like. The parts without storage; rivalWatch.ts runs them.
//
// How often, decided for this feature: a page is about 0.8 MB, so a check
// reads each app's page in the list's first country once a day, and in the
// other countries Keywords tracks once a week, at most PAGES_PER_CHECK pages
// a check. The rest wait for the next check, twelve hours later.

import type { AppStoreEvent, AppStorePage, AppStoreStory } from './appStorePage';
import { captionText } from './captions';
import { assetKey, sameText, type CountryChange, type RivalStorefront } from './rivals';

/** What one app's App Store web page showed in each country: null where the App Store does not sell it. */
export interface StorePageRecord {
  id: string;
  countries: Record<string, AppStorePage | null>;
  /** When each country's page last answered, in ms. A page that failed is asked again at the next check. */
  askedAt: Record<string, number>;
}

/** A page read this long ago is due again in the list's first country: once a day, for checks twelve hours apart. */
export const PAGE_HOME_EVERY_MS = 20 * 3_600_000;
/** And in the other countries Keywords tracks: once a week. */
export const PAGE_OTHER_EVERY_MS = 6.5 * 86_400_000;
/** Pages one check reads at most, two seconds apart. */
export const PAGES_PER_CHECK = 40;

/**
 * The pages a check owes, the list's first country of every app before any
 * other country, oldest first within each, up to `limit`.
 */
export function pagesDue(
  ids: string[],
  records: Map<string, StorePageRecord>,
  home: string,
  others: string[],
  now: number,
  limit = PAGES_PER_CHECK
): Array<{ id: string; territory: string }> {
  const asked = (id: string, territory: string) => records.get(id)?.askedAt?.[territory] ?? 0;
  const due = (id: string, territory: string, every: number) => now - asked(id, territory) >= every;
  const first = ids.filter((id) => due(id, home, PAGE_HOME_EVERY_MS)).map((id) => ({ id, territory: home }));
  const rest = others
    .filter((territory) => territory !== home)
    .flatMap((territory) => ids.filter((id) => due(id, territory, PAGE_OTHER_EVERY_MS)).map((id) => ({ id, territory })));
  const byAge = (a: { id: string; territory: string }, b: { id: string; territory: string }) => asked(a.id, a.territory) - asked(b.id, b.territory);
  return [...first.sort(byAge), ...rest.sort(byAge)].slice(0, limit);
}

function eventNote(event: AppStoreEvent): string | undefined {
  return [event.kind, event.subtitle].filter(Boolean).join(': ') || undefined;
}

function storyLabel(story: AppStoreStory): string {
  return story.title || story.heading;
}

/**
 * What changed between two readings of an app's page in one country. The
 * first reading only sets what later ones compare with. A page with no badges
 * at all says nothing about Editors' Choice, and the description is the
 * lookup's to compare (rivals.ts), so it is left out here.
 */
export function diffAppStorePage(previous: AppStorePage | null | undefined, next: AppStorePage): CountryChange[] {
  if (!previous) return [];
  const territory = next.territory;
  const changes: CountryChange[] = [];
  if (!sameText(previous.subtitle, next.subtitle)) changes.push({ territory, kind: 'subtitle', before: [previous.subtitle], after: [next.subtitle] });

  const before = new Map(previous.events.map((event) => [event.id, event]));
  const after = new Map(next.events.map((event) => [event.id, event]));
  for (const event of next.events) {
    if (!before.has(event.id)) changes.push({ territory, kind: 'event-started', before: [], after: [event.title], notes: eventNote(event) });
  }
  for (const event of previous.events) {
    if (!after.has(event.id)) changes.push({ territory, kind: 'event-ended', before: [event.title], after: [], notes: eventNote(event) });
  }

  // A story is news when it starts featuring the app. Stories leave the page
  // as the App Store moves on, which is no change the developer made.
  const told = new Set(previous.stories.map((story) => story.id));
  for (const story of next.stories) {
    if (!told.has(story.id)) changes.push({ territory, kind: 'featured', before: [], after: [storyLabel(story)], notes: story.heading || undefined });
  }

  if (previous.editorsChoice !== null && next.editorsChoice !== null && previous.editorsChoice !== next.editorsChoice) {
    changes.push({ territory, kind: 'editors-choice', before: [String(previous.editorsChoice)], after: [String(next.editorsChoice)] });
  }
  return changes;
}

// --- You Might Also Like ----------------------------------------------------------

/** Where the user's app was in one followed app's You Might Also Like list, as the list's first country shows it. */
export interface ShelfPresence {
  territory: string;
  /** When the page was last read, in ms. */
  readAt: number;
  /** The user's app's place in the list, 1 first. Null when the list did not show it. */
  place: number | null;
  /** How many apps the list showed. Null when the page showed no such list. */
  size: number | null;
  /** The first and the last reading that showed the user's app, in ms. */
  firstSeen: number | null;
  lastSeen: number | null;
}

/** Presence by followed app id, for one app of the user's. */
export type ShelfRecord = Record<string, ShelfPresence>;

/** The presence after a new reading of a followed app's page. A reading in another country starts again. */
export function nextPresence(previous: ShelfPresence | undefined, page: AppStorePage, ownId: string): ShelfPresence {
  const earlier = previous?.territory === page.territory ? previous : undefined;
  const index = page.recommends ? page.recommends.findIndex((app) => app.id === ownId) : -1;
  const place = index >= 0 ? index + 1 : null;
  return {
    territory: page.territory,
    readAt: page.readAt,
    place,
    size: page.recommends ? page.recommends.length : null,
    firstSeen: place !== null ? earlier?.firstSeen ?? page.readAt : earlier?.firstSeen ?? null,
    lastSeen: place !== null ? page.readAt : earlier?.lastSeen ?? null,
  };
}

/**
 * A followed app's reading in `territory`, the country the panel names. The
 * record keeps one reading per app, from the list's first country at the
 * time, so after the user puts another country first, the old reading is
 * left out until that page is read in the new country.
 */
export function presenceIn(shelf: ShelfRecord | null | undefined, id: string, territory: string): ShelfPresence | undefined {
  const presence = shelf?.[id];
  return presence?.territory === territory ? presence : undefined;
}

/** How many of the followed apps' pages list the user's app in `territory`, out of the pages read there. */
export function presenceCount(shelf: ShelfRecord | null | undefined, followedIds: string[], territory: string): { listed: number; read: number } {
  const readings = followedIds.map((id) => presenceIn(shelf, id, territory)).filter((entry): entry is ShelfPresence => !!entry && entry.size !== null);
  return { listed: readings.filter((entry) => entry.place !== null).length, read: readings.length };
}

// --- the text on a store page, for Keywords -----------------------------------------

/** The words of an app's store page in one country, for stream K's "why does it rank above you". */
export interface StorePageText {
  title: string;
  /** App Store only: empty on Google Play. */
  subtitle: string;
  /** Google Play only: empty on the App Store. */
  shortDescription: string;
  description: string;
  /** When the words were read, in ms. */
  at: number;
}

/**
 * The words of an app's store page in one country. An App Store app needs its
 * web page read in that country, since only the page has the subtitle; its
 * description comes from the lookup when the lookup carried one. A Google
 * Play app's words are all on the page its check reads. Null when nothing was
 * read there.
 */
export function storePageText(
  store: 'appstore' | 'playstore',
  storefront: RivalStorefront | null | undefined,
  page: AppStorePage | null | undefined
): StorePageText | null {
  if (store === 'playstore') {
    if (!storefront) return null;
    return { title: storefront.name, subtitle: '', shortDescription: storefront.shortDescription ?? '', description: storefront.description ?? '', at: storefront.seenAt };
  }
  if (!page) return null;
  return {
    title: page.name,
    subtitle: page.subtitle,
    shortDescription: '',
    description: storefront?.description ?? page.description ?? '',
    at: page.readAt,
  };
}

// --- caption text ------------------------------------------------------------------

/** What the computer read on one screenshot. */
export interface CaptionRecord {
  /** The caption's lines, top to bottom. Empty when the screenshot has no caption text Growth could read. */
  lines: string[];
  readAt: number;
  /** CAPTION_READER_VERSION when it was read. */
  v: number;
}

/** One app's caption text, by picture (assetKey), and the set each country showed when its captions were last all read. */
export interface AppCaptions {
  pictures: Record<string, CaptionRecord>;
  sets: Record<string, { keys: string[]; at: number }>;
}

/** Screenshots read per app and country: the store shows a set of ten at most. */
export const CAPTION_SHOTS = 10;
/** Pictures one check reads at most. */
export const CAPTIONS_PER_CHECK = 60;
/** A caption no current set shows any more is forgotten after this long. */
const CAPTION_KEEP_MS = 45 * 86_400_000;

export function emptyCaptions(): AppCaptions {
  return { pictures: {}, sets: {} };
}

function current(record: CaptionRecord | undefined, version: number): record is CaptionRecord {
  return !!record && Array.isArray(record.lines) && record.v === version;
}

/** The screenshots of a set whose caption text is not read yet, under this version of the reader. */
export function captionsDue(urls: string[], captions: AppCaptions, version: number): string[] {
  const seen = new Set<string>();
  return urls.slice(0, CAPTION_SHOTS).filter((url) => {
    const key = assetKey(url);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return !current(captions.pictures[key], version);
  });
}

/** Each screenshot of a set with the caption text read from it, in order. Null when none of them has been read. */
export function captionsOf(urls: string[], captions: AppCaptions | null | undefined, version: number): Array<{ url: string; text: string }> | null {
  if (!captions) return null;
  const out = urls.slice(0, CAPTION_SHOTS).flatMap((url) => {
    const record = captions.pictures[assetKey(url)];
    return current(record, version) ? [{ url, text: captionText(record.lines) }] : [];
  });
  return out.length > 0 ? out : null;
}

/**
 * A change of caption text between the set a country showed when its
 * captions were last all read and the set it shows now. Null when the sets
 * are the same pictures, when either set is not all read, or when the new
 * pictures carry the same words (a set put in another order is a screenshots
 * change, not a captions one).
 */
export function captionSetChange(
  previousKeys: string[] | undefined,
  keys: string[],
  captions: AppCaptions,
  territory: string,
  version: number
): CountryChange | null {
  if (!previousKeys || previousKeys.length === 0 || keys.length === 0) return null;
  if (previousKeys.length === keys.length && previousKeys.every((key, index) => key === keys[index])) return null;
  const textOf = (key: string) => {
    const record = captions.pictures[key];
    return current(record, version) ? captionText(record.lines) : null;
  };
  const before = previousKeys.map(textOf);
  const after = keys.map(textOf);
  if (before.some((text) => text === null) || after.some((text) => text === null)) return null;
  const sorted = (texts: Array<string | null>) => (texts as string[]).filter(Boolean).sort().join('\n');
  if (sorted(before) === sorted(after)) return null;
  return { territory, kind: 'captions', before: before as string[], after: after as string[] };
}

/** The captions kept: every picture a set or a country shows now, and anything read lately. */
export function pruneCaptions(captions: AppCaptions, showing: Set<string>, now: number): AppCaptions {
  const keep = new Set(showing);
  for (const set of Object.values(captions.sets)) set.keys.forEach((key) => keep.add(key));
  const pictures = Object.fromEntries(Object.entries(captions.pictures).filter(([key, record]) => keep.has(key) || now - record.readAt < CAPTION_KEEP_MS));
  return { ...captions, pictures };
}
