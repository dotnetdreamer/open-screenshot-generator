// What each store suggests while someone types in its search box, and how
// early it suggests a phrase. A store suggests what people search often, and
// the more people search a phrase, the fewer letters it takes before the store
// offers it. That reach is the strongest public sign of how popular a keyword
// is (keywordScores.ts), and the suggestions are keyword ideas of their own.
//
// Measured on 2026-12-04:
//
//   App Store: search.itunes.apple.com/WebObjects/MZSearchHints.woa/wa/hints
//   with clientApplication=Software and the typed text in `term`. The country
//   comes only from the X-Apple-Store-Front header, "<store id>-1,29": `cc=` or
//   `country=` in the address change nothing, and without the header the
//   answer has no suggestion at all. The answer is a plist with up to ten
//   terms in Apple's order and no number beside them. No CORS header, so the
//   desktop app asks (bridgeFetch). The store ids are the ones the
//   app-store-scraper package publishes (ISC licence) for 115 countries;
//   spot-checked that day in Japan, Germany, Brazil, France, Korea, Pakistan,
//   India and Russia, each answering in its own language. The other 60
//   countries have no known id, and Growth says so rather than guess one: no
//   answer names its country, so a wrong id could not be caught.
//
//   Google Play: the store's own suggestion call, a POST to
//   play.google.com/_/PlayStoreUi/data/batchexecute with rpcids=IJ4APc and
//   the typed text in `f.req`. The answer starts with )]}' and holds the
//   suggestions as JSON inside a JSON string (readPlaySuggestions): five for
//   "lud" in the US. No CORS header either, so desktop only.
//
// Every answer for a typed text is kept for SUGGEST_FRESH_MS, so the many
// keywords that start with the same letters ask once between them.

import { bridgeFetch } from '@/lib/account/transport';
import { isTauri } from '@/lib/desktop';
import { readMeta, writeMeta } from './db';
import { pause, throwIfAborted } from './http';
import { normalizeTerm } from './keywords';
import { playLanguage } from './playPage';
import type { GrowthStore } from './stores';

/** Answers for a typed text are used again for a week. */
export const SUGGEST_FRESH_MS = 7 * 86_400_000;
/** A reach is worked out again after a week. */
export const REACH_FRESH_MS = 7 * 86_400_000;
/** Letters typed one by one before Growth types the whole phrase at once. */
export const TYPED_STEPS = 8;
/** Spacing between two suggestion requests to the same store. */
const SUGGEST_PACE_MS = 1_200;

// --- the App Store's store ids -------------------------------------------------------

const FRONTS = `
AE 143481|AI 143538|AM 143524|AO 143564|AR 143505|AT 143445|AU 143460|AZ 143568|BB 143541|BE 143446
BG 143526|BH 143559|BM 143542|BN 143560|BO 143556|BR 143503|BW 143525|BY 143565|BZ 143555|CA 143455
CH 143459|CL 143483|CN 143465|CO 143501|CR 143495|CY 143557|CZ 143489|DE 143443|DK 143458|DM 143545
DZ 143563|EC 143509|EE 143518|EG 143516|ES 143454|FI 143447|FR 143442|GB 143444|GD 143546|GH 143573
GR 143448|GT 143504|GY 143553|HK 143463|HN 143510|HR 143494|HU 143482|ID 143476|IE 143449|IL 143491
IN 143467|IS 143558|IT 143450|JM 143511|JO 143528|JP 143462|KE 143529|KR 143466|KW 143493|KY 143544
LB 143497|LK 143486|LT 143520|LU 143451|LV 143519|MG 143531|MK 143530|ML 143532|MO 143515|MS 143547
MT 143521|MU 143533|MX 143468|MY 143473|NE 143534|NG 143561|NI 143512|NL 143452|NO 143457|NP 143484
NZ 143461|OM 143562|PA 143485|PE 143507|PH 143474|PK 143477|PL 143478|PT 143453|PY 143513|QA 143498
RO 143487|RU 143469|SA 143479|SE 143456|SG 143464|SI 143499|SK 143496|SN 143535|SR 143554|SV 143506
TH 143475|TN 143536|TR 143480|TW 143470|TZ 143572|UA 143492|UG 143537|US 143441|UY 143514|UZ 143566
VE 143502|VG 143543|VN 143471|YE 143571|ZA 143472
`;

const FRONT_IDS = new Map(
  FRONTS.split(/[|\n]/)
    .map((cell) => cell.trim())
    .filter(Boolean)
    .map((cell) => {
      const [code, id] = cell.split(/\s+/);
      return [code, Number(id)] as const;
    })
);

/** The App Store's numeric id for a country, or null for one Growth has no id for. */
export function appStoreFront(country: string): number | null {
  return FRONT_IDS.get(country.toUpperCase()) ?? null;
}

/** Whether the store's suggestions can be read here: the desktop app, and on the App Store a country with a known id. */
export function canSuggest(store: GrowthStore, country: string): boolean {
  if (!isTauri()) return false;
  return store === 'playstore' || appStoreFront(country) !== null;
}

/** Why a store's suggestions can't be read here, in words for the screen. Null when they can. */
export function suggestBlocked(store: GrowthStore, country: string): string | null {
  if (!isTauri()) return 'The stores send their suggestions to the desktop app only';
  if (store === 'appstore' && appStoreFront(country) === null) return "Growth doesn't know the App Store's id for this country, so it can't ask for its suggestions there";
  return null;
}

// --- reading the answers ---------------------------------------------------------------

const XML_ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function xmlText(value: string): string {
  return value.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, name: string) => {
    if (name[0] === '#') {
      const code = name[1] === 'x' || name[1] === 'X' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    }
    return XML_ENTITIES[name.toLowerCase()] ?? '';
  });
}

/**
 * The terms of an MZSearchHints plist, in Apple's order. Throws for an answer
 * without the hints list: an error page read as "no hints" would be kept for
 * a week as a phrase nobody searches. Throws too when any hint in the list has
 * no term Growth reads: passed over, a list Apple changed would read as fewer
 * hints, or none (the eighth audit's review). On 2026-12-06, 27 answers (9
 * inputs in the US, Germany and Japan) held only hints with a term and a url.
 */
export function readAppleHints(plist: string): string[] {
  const unreadable = () => new Error("The App Store answered its suggestions in a shape Growth does not read");
  const start = /<key>hints<\/key>\s*<array\s*(\/?)>/.exec(plist);
  if (!start) throw unreadable();
  if (start[1] === '/') return [];
  const end = plist.indexOf('</array>', start.index + start[0].length);
  if (end < 0) throw unreadable();
  const list = plist.slice(start.index + start[0].length, end);
  const hints = list.match(/<dict\s*\/?>/g)?.length ?? 0;
  const out: string[] = [];
  let read = 0;
  for (const match of list.matchAll(/<key>term<\/key>\s*<string>([\s\S]*?)<\/string>/g)) {
    const term = xmlText(match[1]).trim();
    if (!term) continue;
    read += 1;
    if (!out.includes(term)) out.push(term);
  }
  if (read !== hints) throw unreadable();
  return out;
}

/**
 * The terms of a Google Play suggestion answer, in Google's order. The answer
 * is lines of JSON after a )]}' guard; the IJ4APc entry carries the payload
 * as a JSON string whose [0][0] is the suggestions, each with its term first,
 * and null when there is nothing to suggest. Throws when no line holds that
 * entry, and when the entry has no payload string: a refused request answers
 * 200 with `["wrb.fr","IJ4APc",null,null,null,[3],"generic"]` (measured
 * 2026-12-04), which must never be kept as a week of "no suggestions".
 */
export function readPlaySuggestions(answer: string): string[] {
  for (const line of answer.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('[[')) continue;
    let rows: unknown;
    try {
      rows = JSON.parse(trimmed);
    } catch {
      continue;
    }
    if (!Array.isArray(rows)) continue;
    for (const row of rows) {
      if (!Array.isArray(row) || row[0] !== 'wrb.fr' || row[1] !== 'IJ4APc') continue;
      if (typeof row[2] !== 'string') throw new Error('Google Play refused its suggestions request');
      let payload: unknown;
      try {
        payload = JSON.parse(row[2]);
      } catch {
        throw new Error('Google Play answered its suggestions in a shape Growth does not read');
      }
      if (!Array.isArray(payload) || !Array.isArray(payload[0])) throw new Error('Google Play answered its suggestions in a shape Growth does not read');
      const entries = payload[0][0];
      // Nothing to suggest for what was typed.
      if (entries === null || entries === undefined) return [];
      if (!Array.isArray(entries)) throw new Error('Google Play answered its suggestions in a shape Growth does not read');
      const out: string[] = [];
      for (const entry of entries) {
        const term = Array.isArray(entry) && typeof entry[0] === 'string' ? entry[0].trim() : '';
        // An entry with no term Growth reads is a list Google changed, never
        // fewer suggestions (the eighth audit's review). On 2026-12-06, 27
        // answers held 5 entries each, every one with its term first.
        if (!term) throw new Error('Google Play answered its suggestions in a shape Growth does not read');
        if (!out.includes(term)) out.push(term);
      }
      return out;
    }
  }
  throw new Error('Google Play answered its suggestions in a shape Growth does not read');
}

// --- asking ----------------------------------------------------------------------------

const nextTurnAt: Record<GrowthStore, number> = { appstore: 0, playstore: 0 };

async function suggestTurn(store: GrowthStore, signal?: AbortSignal): Promise<void> {
  const now = Date.now();
  const at = Math.max(now, nextTurnAt[store]);
  nextTurnAt[store] = at + SUGGEST_PACE_MS;
  if (at > now) await pause(at - now, signal);
}

async function askApple(typed: string, country: string, signal?: AbortSignal): Promise<string[]> {
  const front = appStoreFront(country);
  if (front === null) throw new Error(`Growth has no App Store id for ${country}`);
  const url = `https://search.itunes.apple.com/WebObjects/MZSearchHints.woa/wa/hints?clientApplication=Software&term=${encodeURIComponent(typed)}`;
  const doFetch = await bridgeFetch();
  // The signal ends the request in flight and the reading of its answer, so Stop waits for neither.
  const response = await doFetch(url, { method: 'GET', cache: 'no-store', headers: { 'X-Apple-Store-Front': `${front}-1,29` }, signal });
  const text = await response.text();
  throwIfAborted(signal);
  if (!response.ok) throw new Error(`The App Store's suggestions answered HTTP ${response.status}`);
  return readAppleHints(text);
}

async function askPlay(typed: string, country: string, signal?: AbortSignal): Promise<string[]> {
  const params = new URLSearchParams({ rpcids: 'IJ4APc', hl: playLanguage(country), gl: country.toUpperCase(), authuser: '', 'soc-app': '121', 'soc-platform': '1', 'soc-device': '1', rt: 'c' });
  const inner = JSON.stringify([[null, [typed], [10], [2], 4]]);
  const body = new URLSearchParams({ 'f.req': JSON.stringify([[['IJ4APc', inner, null, 'generic']]]) });
  const doFetch = await bridgeFetch();
  const response = await doFetch(`https://play.google.com/_/PlayStoreUi/data/batchexecute?${params.toString()}`, {
    method: 'POST',
    cache: 'no-store',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
    body: body.toString(),
    signal,
  });
  const text = await response.text();
  throwIfAborted(signal);
  if (!response.ok) throw new Error(`Google Play's suggestions answered HTTP ${response.status}`);
  return readPlaySuggestions(text);
}

interface StoredSuggestions {
  at: number;
  terms: string[];
}

export const suggestKeys = {
  answer: (store: GrowthStore, country: string, typed: string) => `keywords:suggest:${store}:${country}:${typed}`,
  reach: (store: GrowthStore, country: string, term: string) => `keywords:reach:${store}:${country}:${term}`,
};

/**
 * What the store suggests for `typed` in `country`: a stored answer under a
 * week old, else a new one after this window's turn. Lowercased and trimmed
 * the way keywords are kept, so they compare with tracked keywords.
 */
export async function storeSuggestions(store: GrowthStore, typed: string, country: string, options: { signal?: AbortSignal; now?: number } = {}): Promise<string[]> {
  const text = typed.normalize('NFC').toLowerCase().replace(/\s+/g, ' ').replace(/^ /, '');
  if (!text) return [];
  const key = suggestKeys.answer(store, country, text);
  // Stop ends the call with a stored answer too, or a stopped look-up would
  // go on through every letter the store answered before.
  throwIfAborted(options.signal);
  const stored = await readMeta<StoredSuggestions>(key);
  throwIfAborted(options.signal);
  const now = options.now ?? Date.now();
  if (stored && Array.isArray(stored.terms) && now - stored.at < SUGGEST_FRESH_MS) return stored.terms;
  await suggestTurn(store, options.signal);
  const asked = store === 'appstore' ? await askApple(text, country, options.signal) : await askPlay(text, country, options.signal);
  throwIfAborted(options.signal);
  const terms = Array.from(new Set(asked.map(normalizeTerm).filter(Boolean)));
  await writeMeta(key, { at: now, terms } satisfies StoredSuggestions);
  return terms;
}

// --- reach -----------------------------------------------------------------------------

/** How early a store suggests a phrase, the one public sign of how much people search it. */
export interface SuggestReach {
  store: GrowthStore;
  country: string;
  term: string;
  /** When it was worked out, in ms. */
  at: number;
  /**
   * Letters typed when the store first suggested the exact phrase: 1 after the
   * first letter. The phrase's own length when it came up only typed in
   * full, and null when the store never suggested it.
   */
  typed: number | null;
  /** Its place in that list of suggestions, 0 first. Null with `typed`. */
  place: number | null;
  /** Suggestions that carry on from the phrase with more words, when the phrase and a space are typed. */
  continuations: string[];
  /** Some answers failed, so `typed` may be later than the store would say. */
  partial?: boolean;
}

function letters(term: string): string[] {
  return Array.from(term);
}

/** The texts typed to find a phrase's reach: its first letters one by one, then the phrase whole. */
export function typedSteps(term: string): string[] {
  const chars = letters(term);
  const steps: string[] = [];
  for (let count = 1; count <= Math.min(TYPED_STEPS, chars.length); count += 1) {
    const step = chars.slice(0, count).join('');
    // A step ending in a space asks the same as the one before it.
    if (!step.endsWith(' ')) steps.push(step);
  }
  if (chars.length > TYPED_STEPS) steps.push(term);
  return steps;
}

/** A suggestion that carries on from `term` with more words. */
export function continues(term: string, suggestion: string): boolean {
  return suggestion !== term && suggestion.startsWith(`${term} `);
}

/**
 * Work out how early the store suggests `term`: type its first letters one by
 * one, then the whole phrase, and stop at the first answer that lists the
 * phrase itself. Then type the phrase and a space, and count the suggestions
 * that carry on from it. Answers come from the shared week-long store, so a
 * second keyword with the same first letters asks only for its own.
 */
export async function measureReach(store: GrowthStore, term: string, country: string, options: { signal?: AbortSignal; now?: number } = {}): Promise<SuggestReach> {
  const now = options.now ?? Date.now();
  const steps = typedSteps(term);
  let typed: number | null = null;
  let place: number | null = null;
  let failures = 0;
  for (const step of steps) {
    let terms: string[];
    try {
      terms = await storeSuggestions(store, step, country, options);
    } catch (error) {
      if ((error as Error)?.name === 'AbortError' || options.signal?.aborted) throw error;
      failures += 1;
      if (failures >= 2) throw error;
      continue;
    }
    const index = terms.indexOf(term);
    if (index >= 0) {
      typed = letters(step).length;
      place = index;
      break;
    }
  }
  let continuations: string[] = [];
  try {
    continuations = (await storeSuggestions(store, `${term} `, country, options)).filter((suggestion) => continues(term, suggestion));
  } catch (error) {
    if ((error as Error)?.name === 'AbortError' || options.signal?.aborted) throw error;
    failures += 1;
  }
  return { store, country, term, at: now, typed, place, continuations, ...(failures > 0 ? { partial: true } : {}) };
}

/** A stored reach, or null when there is none or it is older than a week. */
export async function readReach(store: GrowthStore, term: string, country: string, now = Date.now()): Promise<SuggestReach | null> {
  const stored = await readMeta<SuggestReach>(suggestKeys.reach(store, country, term));
  if (!stored || typeof stored.at !== 'number' || now - stored.at >= REACH_FRESH_MS) return null;
  return stored;
}

/** Every stored reach of these terms, fresh or not, by `${country}|${term}`, for the screens. */
export async function readReaches(store: GrowthStore, countries: string[], terms: string[]): Promise<Map<string, SuggestReach>> {
  const pairs = countries.flatMap((country) => terms.map((term) => ({ country, term })));
  const rows = await Promise.all(pairs.map((pair) => readMeta<SuggestReach>(suggestKeys.reach(store, pair.country, pair.term))));
  const out = new Map<string, SuggestReach>();
  rows.forEach((row, index) => {
    if (row && typeof row.at === 'number') out.set(`${pairs[index].country}|${pairs[index].term}`, row);
  });
  return out;
}

/** The reach of `term`: the stored one under a week old, else a new one, stored. */
export async function reachOf(store: GrowthStore, term: string, country: string, options: { signal?: AbortSignal; now?: number } = {}): Promise<SuggestReach> {
  throwIfAborted(options.signal);
  const fresh = await readReach(store, term, country, options.now);
  throwIfAborted(options.signal);
  if (fresh) return fresh;
  const reach = await measureReach(store, term, country, options);
  // A reach worked out from stored answers after a Stop is not kept.
  throwIfAborted(options.signal);
  await writeMeta(suggestKeys.reach(store, country, term), reach);
  return reach;
}
