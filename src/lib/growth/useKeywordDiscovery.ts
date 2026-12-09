"use client";

// What keyword discovery found for one list in one country, read again when a
// run or the screen writes, with the run's progress in this window. The run
// itself lives in keywordDiscovery.ts, outside the screen (rule 54), so a
// Keywords screen mounted halfway through a run shows it.

import { useEffect, useState } from 'react';
import { discoveryProgress, onDiscoveryChange, readDiscovery, type DiscoveryProgress, type DiscoveryRecord } from './keywordDiscovery';

export interface KeywordDiscoveryData {
  loaded: boolean;
  record: DiscoveryRecord | null;
  /** The run of this list and country in this window. */
  progress: DiscoveryProgress | null;
}

const EMPTY: KeywordDiscoveryData = { loaded: false, record: null, progress: null };

/** `owner` is null while it is not known yet which app Growth shows; nothing is read then. */
export function useKeywordDiscovery(owner: string | null, country: string): KeywordDiscoveryData {
  const [data, setData] = useState<KeywordDiscoveryData>(EMPTY);
  useEffect(() => {
    setData(EMPTY);
    if (owner === null) return;
    let cancelled = false;
    let reads = 0;
    const ours = (state: DiscoveryProgress | null) => (state && state.owner === owner && state.country === country ? { ...state } : null);
    const read = () => {
      const ticket = ++reads;
      void readDiscovery(owner, country).then(
        (record) => {
          if (!cancelled && ticket === reads) setData((current) => ({ ...current, loaded: true, record }));
        },
        (error) => console.error('The keyword discovery could not be read', error)
      );
    };
    read();
    setData((current) => ({ ...current, progress: ours(discoveryProgress()) }));
    const off = onDiscoveryChange((event) => {
      if (event === 'progress') setData((current) => ({ ...current, progress: ours(discoveryProgress()) }));
      else read();
    });
    return () => {
      cancelled = true;
      off();
    };
  }, [owner, country]);
  return data;
}
