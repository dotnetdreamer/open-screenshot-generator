"use client";

// The phrases repeated in bad reviews of the user's app and the apps followed,
// in one country, for the Keywords screen's review ideas. Read from the growth
// database (the user's reviews from the store's key, the followed apps' public
// reviews from Competitors) and worked out again when a refresh or a
// competitors check writes new ones.

import { useEffect, useMemo, useState } from 'react';
import { onGrowthChange } from './db';
import { phraseReviewsFor } from './keywordDiscovery';
import { reviewIdeas, reviewPhrases, type ReviewIdea, type ReviewPhrase } from './reviewPhrases';
import { onRivalsChange } from './rivalWatch';

export interface ReviewPhraseData {
  loaded: boolean;
  phrases: ReviewPhrase[];
  /** As keyword ideas, the tracked keywords left out. */
  ideas: ReviewIdea[];
}

/** `appId` is the app the list ranks; null reads only the followed apps' reviews. */
export function useReviewPhrases(appId: string | null, rivalIds: string[], country: string, tracked: string[], limit = 12): ReviewPhraseData {
  const rivalsKey = rivalIds.join(',');
  const trackedKey = tracked.join('\n');
  const [phrases, setPhrases] = useState<ReviewPhrase[] | null>(null);
  useEffect(() => {
    setPhrases(null);
    let cancelled = false;
    let timer: number | undefined;
    const read = () => {
      void phraseReviewsFor(appId ?? '', rivalsKey ? rivalsKey.split(',') : [], country)
        .then((reviews) => {
          if (cancelled) return;
          setPhrases(reviewPhrases(reviews, { exclude: new Set(trackedKey ? trackedKey.split('\n') : []), limit: 40 }));
        })
        .catch((error) => console.error('The review phrases could not be worked out', error));
    };
    // A refresh writes reviews in bursts: one read after the burst.
    const later = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(read, 400);
    };
    read();
    const offGrowth = onGrowthChange((changed) => {
      if (changed === null || changed === appId) later();
    });
    const offRivals = onRivalsChange((event) => {
      if (event === 'data') later();
    });
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      offGrowth();
      offRivals();
    };
  }, [appId, rivalsKey, country, trackedKey]);
  return useMemo(
    () => ({ loaded: phrases !== null, phrases: phrases ?? [], ideas: reviewIdeas(phrases ?? [], appId, limit) }),
    [phrases, appId, limit]
  );
}
