# Stream D: discovery, seasonal and review ideas, gaps, rank impact

Built 2026-12-04 in `feat/aso` (uncommitted). Nothing here asks a store anything except
discovery's weekly searches, which go through `searchFor` and its pacing.

## Files

| File | What it is |
| --- | --- |
| [src/lib/growth/reviewPhrases.ts](../../src/lib/growth/reviewPhrases.ts) | Phrases of 1 to 3 words repeated in reviews of 3 stars or fewer, counted once per review, in 11 space-separated languages plus Japanese, Chinese, Thai (Intl.Segmenter), Korean and Arabic. Pure. |
| [src/lib/growth/seasonal.ts](../../src/lib/growth/seasonal.ts) | 20 events (19 yearly, plus the 2026 World Cup) with dates worked out per year and country, keywords in en, es, de, fr, pt, it (and ar for Ramadan, Mother's Day in Arab countries, the World Cup), regional wording (es-ES, es-MX, pt-PT, pt-BR, en-GB, en-AU, en-US). Pure. |
| [src/lib/growth/keywordDiscovery.ts](../../src/lib/growth/keywordDiscovery.ts) | The weekly discovery job: candidates, budget, states (pure parts), the meta row, the run, the background pass, `phraseReviewsFor`, `combinationIdeas`. |
| [src/lib/growth/keywordGaps.ts](../../src/lib/growth/keywordGaps.ts) | Gap lists from stored `keywordDays` rows. Pure. |
| [src/lib/growth/rankImpact.ts](../../src/lib/growth/rankImpact.ts) | Ranks 7, 14 and 28 days after each change to the user's page. Pure. |
| [src/lib/growth/useKeywordDiscovery.ts](../../src/lib/growth/useKeywordDiscovery.ts) | Hook: the discovery record and the run's progress for one list and country. |
| [src/lib/growth/useReviewPhrases.ts](../../src/lib/growth/useReviewPhrases.ts) | Hook: review phrases and review ideas for one country, re-read after a refresh or a competitors check. |
| [GrowthKeywordDiscovery.tsx](../../src/components/open-screenshot-generator/growth/GrowthKeywordDiscovery.tsx) | "Found for you" panel. |
| [GrowthKeywordGaps.tsx](../../src/components/open-screenshot-generator/growth/GrowthKeywordGaps.tsx) | "Gaps" panel. |
| [GrowthRankImpact.tsx](../../src/components/open-screenshot-generator/growth/GrowthRankImpact.tsx) | "After your changes" panel. |
| [tests/unit/growthKeywordIdeas.test.ts](../../tests/unit/growthKeywordIdeas.test.ts) | 15 tests: review phrases, seasonal dates and ideas. |
| [tests/unit/growthKeywordDiscovery.test.ts](../../tests/unit/growthKeywordDiscovery.test.ts) | 16 tests: combinations, candidates, budget, states, gaps, CSV, rank impact. |

## How K mounts them in GrowthKeywords.tsx

All three panels read `useGrowthView()` only for `goTo`, so they work inside the
Growth provider as the screen is. Their `data-testid`s are `growth-keyword-discovery`,
`growth-keyword-gaps` and `growth-rank-impact`.

1. `KeywordSource` in keywords.ts gains `'discovery' | 'reviews' | 'seasonal' | 'combinations'`.
2. Gaps, under the keyword table `Panel` (left column):

   ```tsx
   <GrowthKeywordGaps
     appName={ownName}
     country={country}
     terms={terms}
     history={history.get(country)}
     followed={followed}            // the apps followed that this store's search lists
     onSelect={setSelected}
   />
   ```

3. Found for you, under `IdeasPanel` (left column):

   ```tsx
   <GrowthKeywordDiscovery
     owner={owner}
     appId={appId}
     country={country}
     tracked={terms}
     blocked={fullReason}
     onTrack={(term) => void track([term], 'discovery')}
   />
   ```

   `search` is optional: by default the run uses `searchFor(storeOf(appId), ...)`, so a
   Google Play app searches Google Play with no extra prop.

4. After your changes, also in the left column (each card has three columns, which wrap
   at the right column's 380 px):

   ```tsx
   <GrowthRankImpact
     country={country}
     events={view.data.events}
     terms={terms}
     history={history.get(country)}
     visibility={(keywords) => visibilityOf(keywords.map((keyword) => ({ ...keyword, weight: weightOf(keyword.term) })))}
     onSelect={setSelected}
   />
   ```

   `weightOf(term)` is the keyword's popularity value in that country, from
   `popularityFor` (the same weights the screen's visibility uses). Leave `visibility`
   out to hide the line.

5. Ideas tabs in `IdeasPanel`: add `'reviews' | 'seasonal' | 'combinations'` to `IdeaTab`,
   the three toggle options (`Reviews`, `Seasonal`, `Your words`), and in the `ideas` memo:

   ```ts
   const reviews = useReviewPhrases(appId, followed.map((app) => app.id), country, rows.map((row) => row.term));
   // ...
   if (tab === 'reviews') return reviews.ideas.map((idea) => ({ term: idea.term, why: idea.why, source: 'reviews' as const }));
   if (tab === 'seasonal') return seasonalIdeas(country, today(), { exclude: tracked, limit: 12 }).map((idea) => ({ term: idea.term, why: idea.why, source: 'seasonal' as const }));
   if (tab === 'combinations') return pageLocale ? combinationIdeas(pageLocale, store, tracked).map((idea) => ({ ...idea, source: 'combinations' as const })) : [];
   ```

   Hints: `REVIEW_IDEAS_HINT` (reviewPhrases.ts), `SEASONAL_IDEAS_HINT` (seasonal.ts), and
   for combinations "Phrases the words on your store page make, which you don't track yet".
   Empty states: reviews "No phrase comes up in more than one review of 3 stars or fewer yet",
   seasonal `No event in ${territoryName(country)} starts in the next 3 weeks`, combinations
   "Combinations show once Growth has your store page".

6. Background pass, in useKeywordWatch.ts `runPass`, after the keyword pass:

   ```ts
   await runDiscoveryPass({ signal }).catch((error) => console.error('Discovering keywords failed', error));
   ```

   It runs a country once a week (a new week, or a run cut short with searches left),
   never within an hour of a failure, and skips while another window runs one. Keep it
   in the hook, not in keywordWatch.ts: keywordDiscovery.ts imports keywordWatch.ts.

7. GrowthKeywordDiscovery, GrowthKeywordGaps and GrowthRankImpact import `RankPill` and
   `RankText` from GrowthKeywords.tsx, which imports them back: a cycle that only touches
   render time. Moving `RankPill`, `RankText` and `BUCKET_STYLE` into a small shared file
   (say `GrowthKeywordRanks.tsx`) would end it.

## User guide text for docs/GROWTH.md (Keywords section)

**Found for you.** Once a week, Growth looks for phrases your app already ranks for that
you don't track yet. It tries words from your store page and pairs of them, what the App
Store or Google Play suggests as your keywords are typed (in the desktop app), phrases
people repeat in reviews of 3 stars or fewer, and words in the names of the apps you
follow. Each phrase is one search, and Growth uses at most 30 searches a week in each
country. **Ranks** lists the phrases search found your app for, with the rank and the app
that comes first. Click **Track** to track a phrase, or the cross to dismiss it. Growth
never looks a dismissed phrase up again, and **Dismissed** brings it back. **Look now**
uses the week's searches left in the country on screen. Growth looks up a phrase found
before again after 4 weeks.

**Gaps.** How your ranks compare with the apps you follow, from the same daily checks.
**Only competitors rank** lists the keywords where an app you follow is in the top 30 and
your app is below 100 or not found. **Competitors ahead**: your app is found, and an app
you follow ranks higher. **You're ahead**: your app ranks above every app you follow that
search found. **No one ranks**: neither your app nor any app you follow is found. A keyword
can be in more than one list. Pick an app under **Every app you follow** to compare with
that app alone. **Export CSV** saves the list with every app's rank. An app you started
following after the latest check has no rank for that day, which Growth never counts as
not found.

**After your changes.** For each new version, new screenshots, store page change, price
change or in-app event, how your keywords moved 7, 14 and 28 days after the change went
live. New screenshots and store page text count from the day their version came out.
Growth compares each keyword's last check in the week before the change with its first
check on or after the 7th, 14th and 28th day, up to 3 days later. Each column shows the
middle move of the keywords found both times, how many went up and down, how many search
found or lost, and your visibility before and after when popularity is known. When another
change went live in the same days, the column says so, because the numbers cover both.
Other things move ranks too, like a competitor's update, so this shows what moved after a
change, not what the change did. Without a check in the week before a change, Growth can't
measure it, and the change says so.

**Ideas: Reviews.** Phrases people repeat in reviews of 3 stars or fewer, of your app and
the apps you follow, in the country on screen. Each says whose reviews it comes from.

**Ideas: Seasonal.** Searches that come back every year around events the country keeps,
like Christmas, Black Friday, back to school, Ramadan or Mother's Day, in the country's
store language, from 3 weeks before each event to its end. A new keyword needs a new
version and App Review takes days, so add seasonal keywords early. Ramadan's dates follow
the moon and can be a day out.

**Ideas: Your words.** Phrases the words on your store page make, including pairs of words
from two fields, which the App Store matches too.

## Rule text for .agents/AGENTS.md (Growth's Keywords)

The links are written for AGENTS.md's own folder.


58r. Discovery ([keywordDiscovery.ts](../src/lib/growth/keywordDiscovery.ts)) spends at most `DISCOVERY_WEEKLY_SEARCHES` store searches per list and country per week (Monday to Sunday, `weekStart`), through `searchFor` and its pacing, under the browser-wide Web Lock `osg-growth-keyword-discovery`: Look now waits for a run in another window, the background pass skips. A list's record is one meta row per country (`keywords:discovery:<owner>:<country>`), changed on the stored row under its own lock (`changeDiscovery`), never from a copy read before an await, and kept by Remove the data with every `keywords:` row. Candidates take turns by source (two new ones from the store page, two suggestions, one review phrase, one competitor phrase) so no source fills the week. A dismissed phrase is never searched again, a search that lands after a dismiss or a track keeps the user's choice (`withSearch`), and the screen reads Tracked from the list as it is now (`shownState`), never from the record alone. A run that fails or is cut short marks `unfinished` (and `failedAt` when nothing answered), and the pass waits an hour after a failure (`isDiscoveryDue`).
58s. Review phrases ([reviewPhrases.ts](../src/lib/growth/reviewPhrases.ts)) read reviews of 1 to `LOW_STARS` stars only and count a phrase once per review (a review read twice, by app and id, counts once). A phrase never crosses punctuation, the title into the text, or a number or version, and never starts or ends on a function word, filler or opinion word of the review's language: guessed from its function words, the store language breaking ties; Chinese, Japanese and Thai need Intl.Segmenter and are left out without it. A weak word (app, game, update) can end a phrase but never start one. A phrase whose every review also holds a longer listed phrase containing it is dropped. No AI is involved, so every count on screen is counted.
58t. Seasonal ideas ([seasonal.ts](../src/lib/growth/seasonal.ts)) come from a fixed calendar worked out per year and country, offered from `SEASONAL_LEAD_DAYS` before an event starts to its end, in the country's store language only (`listingLanguageFor`), regional wording first. Dates that follow the moon say "about". A new event needs its countries, its date rule and its keywords per language, and its dates checked in growthKeywordIdeas.test.ts against a published calendar; the date tables run to 2030.
58u. Gaps ([keywordGaps.ts](../src/lib/growth/keywordGaps.ts)) and rank impact ([rankImpact.ts](../src/lib/growth/rankImpact.ts)) read stored rows and never ask a store. A followed app missing from a row's `rivals` was not checked and is left out of every list, never counted as not found (58m). Rank impact measures a change from its live day (`liveDateFor`, rule 50), compares each keyword's last reading at most `BASELINE_DAYS` before it with the first reading at most `AFTER_SLACK_DAYS` after each window's day, names the other changes live inside a window, and with no reading before the change says so rather than measure. Its words say what moved after a change, never that the change moved it.

## Checks run

- `npm run test:unit -- growthKeywordIdeas growthKeywordDiscovery`: 31 passed, 0 failed.
- Each rule was broken in the code one at a time and the tests run again (a scratch script,
  restoring the file after each): all 17 changes made a test fail, after three rules that
  first had no test (a weak word starting a phrase, a review read twice, regional wording)
  got one, and the no-reading-before-a-change order got one.
- `npm run typecheck`: no error in any of the files above.
- `node .claude/skills/ui-text/copy.mjs check --all` on each file: only two flags, both
  "Growth" read as Title Case, which is the section's name.
- Visual check outside src/: the three panels bundled with esbuild into a scratch page
  with sample rows, events and a discovery record written to IndexedDB, styled with the
  app's own Tailwind build, and screenshot in Chromium in light and dark, with Show
  keywords and Dismissed opened: no console errors. Not checked in WebKit, and not yet
  inside the real Keywords screen: that waits for K to mount them.
