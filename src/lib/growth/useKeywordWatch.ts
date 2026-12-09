"use client";

// Keeps the tracked keywords checked while the editor is open, in the web
// build as much as in the desktop app: Apple's search needs no key.
//
// The first pass waits a minute after the editor opens, after the competitors'
// first pass has had its turn, then a pass runs every 30 minutes. A pass asks
// only for the searches that have no rank for today yet (keywordWatch.ts), so
// most passes ask Apple nothing. After the ranks, the desktop app with Apple
// Ads connected refreshes the popularity scores older than a day
// (popularityWatch.ts), and then works out again, once a week, how early each
// store suggests the keywords Apple Ads gives no score for (storeSuggest.ts),
// which the popularity estimate reads, and once a week per country looks up
// phrases the app may already rank for (keywordDiscovery.ts).

import { useEffect } from 'react';
import { runDiscoveryPass } from './keywordDiscovery';
import { allKeywordLists, refreshReaches, runKeywordPass } from './keywordWatch';
import { latestPoint } from './popularity';
import { readPopularity, refreshPopularityForLists } from './popularityWatch';

const FIRST_PASS_MS = 60_000;
const PASS_EVERY_MS = 30 * 60_000;

/** Every list's keywords without a reach under a week old get one, keywords Apple Ads scores left out. */
export async function refreshReachesForLists(options: { signal?: AbortSignal } = {}): Promise<void> {
  for (const list of await allKeywordLists()) {
    if (options.signal?.aborted) return;
    if (list.keywords.length === 0) continue;
    const countries = list.countries.length > 0 ? list.countries : ['US'];
    const scored = await readPopularity(countries, list.keywords.map((keyword) => keyword.term));
    try {
      await refreshReaches(list.owner, { signal: options.signal, skip: (country, term) => !!latestPoint(scored.get(`${country}|${term}`)) });
    } catch (error) {
      if ((error as Error)?.name === 'AbortError' || options.signal?.aborted) return;
      console.error("Reading the stores' suggestions failed", error);
    }
  }
}

/** `enabled` is off in the desktop app's tab windows: the main window checks for them. */
export function useKeywordWatch({ enabled }: { enabled: boolean }): void {
  useEffect(() => {
    if (!enabled) return;
    const stop = new AbortController();
    const pass = () => void runPass(stop.signal);
    const first = window.setTimeout(pass, FIRST_PASS_MS);
    const interval = window.setInterval(pass, PASS_EVERY_MS);
    return () => {
      stop.abort();
      window.clearTimeout(first);
      window.clearInterval(interval);
    };
  }, [enabled]);
}

async function runPass(signal: AbortSignal): Promise<void> {
  await runKeywordPass({ signal }).catch((error) => console.error('The keywords check failed', error));
  await refreshPopularityForLists({ signal }).catch((error) => console.error('Refreshing keyword popularity failed', error));
  await refreshReachesForLists({ signal }).catch((error) => console.error("Reading the stores' suggestions failed", error));
  // Once a week per country: where the app ranks for phrases it doesn't track yet (keywordDiscovery.ts).
  await runDiscoveryPass({ signal }).catch((error) => console.error('Discovering keywords failed', error));
}
