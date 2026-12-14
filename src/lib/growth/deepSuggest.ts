"use client";

// A deeper look at what a store suggests for one word: the word, the word and
// a space, then the word followed by each letter of its alphabet, "photo a" to
// "photo z". Every answer comes through storeSuggestions (storeSuggest.ts), so
// the requests are paced like the others and each answer is kept for a week:
// a second look at the same word asks only for the answers gone stale. Words
// in Latin, Cyrillic or Greek letters go through their own alphabet, and a
// word of digits through a to z. Cyrillic goes by the country: Russian's 33
// letters, ё, ъ, ы and ь included (Google Play suggests searches for "фото ё"
// and "фото ы"), or the alphabet of the country's own language. Other scripts
// have too many letters to type one by one, so they get the word and the word
// with a space.
//
// The job lives here rather than on the Keywords screen, which is mounted
// afresh for each section, since a look takes about a minute (28 texts 1.2
// seconds apart, and the store's answers: 65 seconds for Google Play and 66
// for the App Store in an audit's runs on 2026-12-05). The newest
// look per list and country is kept in the growth database
// (`keywords:deep:<owner>:<country>`), so its ideas are still there after a
// restart.

import { useEffect, useSyncExternalStore } from 'react';
import { readMeta, writeMeta } from './db';
import { normalizeTerm } from './keywords';
import { storeSuggestions } from './storeSuggest';
import type { GrowthStore } from './stores';

/** One thing the store suggested, with what was typed when it did. */
export interface DeepSuggestion {
  term: string;
  /** The text typed, the word and a letter, say. */
  typed: string;
  /** Its place in that answer, 0 first. */
  place: number;
}

export interface DeepSearchState {
  /** The word looked into, as keywords are kept. */
  seed: string | null;
  /** Most suggested first: see deepSuggestions. */
  suggestions: DeepSuggestion[];
  /** Texts asked so far, and in all. */
  done: number;
  total: number;
  /** Texts the store didn't answer. */
  failed: number;
  /** When the look finished or was stopped, in ms. */
  at: number | null;
  running: boolean;
  error: string | null;
}

const LATIN = 'abcdefghijklmnopqrstuvwxyz';
const RUSSIAN = 'абвгдеёжзийклмнопрстуфхцчшщъыьэюя';
/** Cyrillic alphabets other than Russian, by the country whose language writes them. */
const CYRILLIC: Record<string, string> = {
  UA: 'абвгґдеєжзиіїйклмнопрстуфхцчшщьюя',
  BY: 'абвгдеёжзійклмнопрстуўфхцчшыьэюя',
  BG: 'абвгдежзийклмнопрстуфхцчшщъьюя',
  KZ: 'аәбвгғдеёжзийкқлмнңоөпрстуұүфхһцчшщъыіьэюя',
};

function alphabetFor(word: string, country: string): string {
  if (!/\p{L}/u.test(word)) return LATIN;
  if (/\p{Script=Cyrillic}/u.test(word)) return CYRILLIC[country.toUpperCase()] ?? RUSSIAN;
  if (/\p{Script=Greek}/u.test(word)) return 'αβγδεζηθικλμνξοπρστυφχψω';
  if (/\p{Script=Latin}/u.test(word)) return LATIN;
  return '';
}

/** The texts typed for a look at `seed` in `country`: the word, the word and a space, then the word and each letter. */
export function deepSteps(seed: string, country = 'US'): string[] {
  const word = normalizeTerm(seed);
  if (!word) return [];
  return [word, `${word} `, ...Array.from(alphabetFor(word, country)).map((letter) => `${word} ${letter}`)];
}

/**
 * Every answer's suggestions, each once, the seed itself left out. A term
 * keeps its best place, and the list runs best place first: what the store
 * puts at the top for several letters comes before what it lists tenth.
 * Within a place, the order the texts were typed in.
 */
export function deepSuggestions(seed: string, answers: Array<{ typed: string; terms: string[] }>): DeepSuggestion[] {
  const word = normalizeTerm(seed);
  const best = new Map<string, DeepSuggestion & { step: number }>();
  answers.forEach((answer, step) => {
    answer.terms.forEach((term, place) => {
      if (!term || term === word) return;
      const known = best.get(term);
      if (!known || place < known.place) best.set(term, { term, typed: answer.typed, place, step });
    });
  });
  return Array.from(best.values())
    .sort((a, b) => a.place - b.place || a.step - b.step)
    .map(({ term, typed, place }) => ({ term, typed, place }));
}

// --- the job ---------------------------------------------------------------------------

/** Failed answers in a row, with none answered, that end a look early: the store isn't answering. */
const GIVE_UP_AFTER = 3;

const EMPTY: DeepSearchState = { seed: null, suggestions: [], done: 0, total: 0, failed: 0, at: null, running: false, error: null };
const states = new Map<string, DeepSearchState>();
const jobs = new Map<string, AbortController>();
const loaded = new Set<string>();
const listeners = new Set<() => void>();

const keyOf = (owner: string, country: string) => `${owner}|${country}`;
export const deepSearchKey = (owner: string, country: string) => `keywords:deep:${owner}:${country}`;

type Stored = Pick<DeepSearchState, 'seed' | 'suggestions' | 'done' | 'total' | 'failed' | 'at'>;

function emit(): void {
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function set(key: string, patch: Partial<DeepSearchState>): void {
  states.set(key, { ...(states.get(key) ?? EMPTY), ...patch });
  emit();
}

async function loadStored(owner: string, country: string): Promise<void> {
  const key = keyOf(owner, country);
  if (loaded.has(key)) return;
  loaded.add(key);
  const stored = await readMeta<Stored>(deepSearchKey(owner, country));
  if (!stored || typeof stored.seed !== 'string' || !Array.isArray(stored.suggestions) || typeof stored.at !== 'number') return;
  const current = states.get(key);
  if (current?.running || (current?.at ?? 0) >= stored.at) return;
  set(key, { seed: stored.seed, suggestions: stored.suggestions, done: stored.done, total: stored.total, failed: stored.failed, at: stored.at, error: null });
}

export function useDeepSearch(owner: string, country: string): DeepSearchState {
  const key = keyOf(owner, country);
  const value = useSyncExternalStore(subscribe, () => states.get(key) ?? EMPTY, () => EMPTY);
  useEffect(() => {
    void loadStored(owner, country).catch((error) => console.error('Reading the last look a to z failed', error));
  }, [owner, country]);
  return value;
}

/** Look into `seed` in `country`, unless a look is running for this list and country already. */
export function startDeepSearch(owner: string, store: GrowthStore, country: string, seed: string): void {
  const key = keyOf(owner, country);
  const steps = deepSteps(seed, country);
  if (jobs.has(key) || steps.length === 0) return;
  const stop = new AbortController();
  jobs.set(key, stop);
  const word = normalizeTerm(seed);
  set(key, { seed: word, suggestions: [], done: 0, total: steps.length, failed: 0, at: null, running: true, error: null });
  void (async () => {
    const answers: Array<{ typed: string; terms: string[] }> = [];
    let failed = 0;
    for (const typed of steps) {
      if (stop.signal.aborted) break;
      try {
        answers.push({ typed, terms: await storeSuggestions(store, typed, country, { signal: stop.signal }) });
      } catch (error) {
        if (stop.signal.aborted) break;
        console.error(`The store's suggestions for "${typed}" failed`, error);
        failed += 1;
        if (answers.length === 0 && failed >= GIVE_UP_AFTER) throw error;
      }
      set(key, { done: answers.length + failed, failed, suggestions: deepSuggestions(word, answers) });
    }
    const at = Date.now();
    const result: Stored = { seed: word, suggestions: deepSuggestions(word, answers), done: answers.length + failed, total: steps.length, failed, at };
    set(key, { ...result, running: false });
    await writeMeta(deepSearchKey(owner, country), result);
  })()
    .catch((error) => {
      console.error('The look a to z failed', error);
      set(key, { running: false, error: store === 'playstore' ? "Google Play isn't responding, so try again later" : "The App Store isn't responding, so try again later" });
    })
    .finally(() => {
      if (jobs.get(key) === stop) jobs.delete(key);
    });
}

/** Stop the look running for this list and country. What came back so far is kept. */
export function stopDeepSearch(owner: string, country: string): void {
  jobs.get(keyOf(owner, country))?.abort();
}
