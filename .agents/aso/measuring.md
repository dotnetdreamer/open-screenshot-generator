# Stream M: charts, featuring readiness, product pages, ratings goal

Notes for the integration step: the user guide text for docs/GROWTH.md, the rule text for
.agents/AGENTS.md, the map rows, and what stream K still has to wire.

## Files

New: `src/lib/growth/charts.ts`, `src/lib/growth/chartWatch.ts`, `src/lib/growth/useChartWatch.ts`,
`src/lib/growth/featuring.ts`, `src/lib/growth/productPages.ts`, `src/lib/growth/ratingsGoal.ts`,
`src/components/open-screenshot-generator/growth/GrowthTopCharts.tsx`, `GrowthFeaturing.tsx`,
`GrowthProductPages.tsx`, `GrowthRatingsGoal.tsx`, `tests/unit/growthCharts.test.ts`,
`tests/unit/growthMeasuring.test.ts`, `tests/unit/fixtures/charts/` (Apple's PK top free feed and
Google Play's US free board games answer of 2026-12-04, cut to 3 apps each),
`tests/e2e/specs/growth-measuring.spec.ts`.

Changed, small: `analyticsReport.ts` (`isProductPagesReport`, `pageTitleKey`, `parseProductPagesReport`),
`sync.ts` (the Detailed engagement report read into the per-page record), `db.ts` (`clearApp` keeps
`charts:` keys), `GrowthShared.tsx` (`'charts'` in `GrowthTab`), `GrowthWorkspace.tsx` (the Charts
NAV entry after Competitors, its render line, and `tab !== 'charts'` on the no-app bar, since Charts
works without an app), `OpenScreenshotGeneratorLayout.tsx` (`useChartWatch`), `GrowthListing.tsx`
(mounts `FeaturingReadiness` under the checks, App Store only), `GrowthOverview.tsx` (mounts
`ProductPagesCard` at the foot), `GrowthRatings.tsx` (mounts `RatingsGoalCard` under the three
summary panels).

## User guide paragraphs (docs/GROWTH.md)

### For "The sections of Growth"

**Charts.** The top 100 apps in any country and category, on the App Store and on Google Play, in
the free, paid and grossing charts. Pick the store, the country, the category and the chart at the
top. Each app shows how many places it moved since Growth last read the chart on an earlier day,
and New when it wasn't in the chart then. Apps that dropped out are listed under the chart. Your app
and the apps you follow on Competitors are marked. **Your app** on the right shows your app's place
in this chart and in its own charts: its category, and All games or All apps over it, in the free
or paid chart its price puts it in, and in the grossing chart. Growth works those out from the App
Store, or from your app's Google Play page. **Follow this chart** to have Growth check a chart once a
day and keep a record of your app's place in it. You can follow 12 charts. **Your place over time**
draws that record. App Store charts work in the web version too. Google Play charts need the desktop
app. Growth checks your charts and the charts you follow once a day while the app is open, and the
stores keep no past charts, so **Remove the data** keeps the record.

### For "Store page"

**Featuring readiness.** For an App Store app, a checklist of what Apple's editors can see before
they choose apps to feature: a featuring nomination, in-app events, promotional text in every
language, your rating, a recent update, the number of languages, your iPhone screenshots and an app
preview video. Each line says Pass, Needs work, Fail or Not measured, with the reason. Apple asks for
a nomination at least 3 weeks before a launch or an update, and only the Account Holder, Admin, App
Manager and Marketing roles can read nominations, so with another key that line says Not measured.
The checklist is not a score, and no checklist can promise that Apple features an app. Growth reads
it from App Store Connect when you open the Store page, at most every six hours; **Check again**
reads it now.

### For "Overview"

**Product pages.** For an App Store app, your default product page and each custom product page over
the last 28 days your numbers cover: page views, taps on Get, Buy or Pre-order, the conversion (taps
divided by page views), and how each custom page converts against the default page. The split comes
from Apple's detailed App Analytics report, which Growth reads with the other report files. Apple
leaves small numbers out of that report to protect people's privacy, so the pages can add up to less
than your totals.

### For "Ratings"

**Ratings goal.** Type the average you want the store to show and the number of days, and Growth says
how many five-star ratings that takes and how fast they need to come. The store shows the average
with one decimal, so showing 4.5 means reaching 4.45. Growth counts every new rating as five stars,
so the answer is the fewest it can take. With **All countries** picked, it works on your ratings in
every country together, while each country's page shows its own average; pick a country for that
country's page. Google Play gives recent ratings more weight in its average, so on Google Play the
answer is a rough guide, and Google's report files give no number of ratings, so the desktop app
needs your Google Play page's number first.

## Rules (.agents/AGENTS.md), for a new block "Growth's charts and measuring"

58r. Charts come from Apple's RSS feed (`itunes.apple.com/<cc>/rss/<kind>/limit=100/genre=<id>/json`,
`appStoreChartUrl` in [charts.ts](../src/lib/growth/charts.ts)), which answers any web page and waits
in `lookupTurn` (it is the lookup's server), and from Google Play's own chart request (batchexecute rpc
`vyAe2`, `playChartRequest`), desktop only, in `playTurn`. Both give 100 apps at most. Measured
2026-12-04: the feed with no genre is the App Store's Apps chart (no game among the US free 100), and
four genres answer with no apps (6022, 6025, 7007, 7008), so they are not listed; Play's `gl` picks the
country. A Google Play answer's list is found by its shape (`findPlayList`), never by a path, since the
search page holds it at another one, and an answer with no list is `ChartUnreadable`, never an empty
chart; an RSS answer with no `feed` is unreadable, one with a feed and no `entry` is a chart with no
apps. A chart key is `store|COUNTRY|category|kind` with no colon, so `clearApp`'s app id test cannot
match it.

58s. Each chart keeps two captures in meta ([chartWatch.ts](../src/lib/growth/chartWatch.ts)):
`charts:latest:<key>` and `charts:previous:<key>`, the newest capture from an EARLIER day
(`nextCaptures`), so a move always compares with another day and a second look the same day never turns
every move to same; an older answer than the one kept changes nothing. With no earlier capture, moves are
`unknown`, never `entered`. A rank is kept (`charts:ranks:<appId>`, one point a day, `withRank`, null
for not in the top 100) only for a chart that is one of the app's own (`charts:own:<appId>`: its genre
and the chart over it, free or paid by price, and grossing; App Store from the lookup's
`primaryGenreId`/`genreIds`, Google Play from the page's category id or, failing that, an unambiguous
English category name, `playCategoryFromName`) or a chart the user follows in the app's store
(`charts:follows`, 12 at most). The daily pass (`useChartWatch`, main window only, three minutes after
start and hourly) works out the own charts of every app Growth has refreshed (`sync:last:` rows) and of
the app named on Competitors, then captures what has no capture from today, one request at a time;
three failures in a row end it and the next pass waits an hour (`charts:state`). One pass per browser
(`osg-growth-chart-pass`, `ifAvailable`); writes go through `osg-growth-charts`. A chart nobody owns or
follows is forgotten two weeks after its last capture. "Remove the data" keeps every `charts:` key: no
store keeps past chart places.

58t. Featuring readiness ([featuring.ts](../src/lib/growth/featuring.ts)) is a checklist, never a
score, and never says an app will be featured. `GET /v1/nominations` takes ONE `filter[state]`: a list
answered 400 "Expect one of DRAFT,SUBMITTED,ARCHIVED" on 2026-12-04, so SUBMITTED and DRAFT are two
requests. Each part is read on its own (`part`): a 403 makes its row Not measured with the role Apple
names, and the other rows still answer. Facts are kept in `featuring:<appId>` and read again after six
hours or on Check again, one read per app at a time (`refreshFeaturingFacts`). Every threshold that is
Growth's own (4 stars, 90 days, 5 languages, 3 iPhone screenshots) is said in the row's words. Apple's
facts the rows quote: a nomination "a minimum lead time of 3 weeks" and the roles Account Holder,
Admin, App Manager or Marketing (help page "Nominate your app for featuring"); "the first one to three
images will appear in search results when no app preview is available" and app previews "autoplay with
muted audio" on the product page (developer.apple.com/app-store/product-page/).

58u. Conversion per product page reads the Detailed App Store Discovery and Engagement report, the only
one with `Page Title` ([analyticsReport.ts](../src/lib/growth/analyticsReport.ts)
`parseProductPagesReport`, [productPages.ts](../src/lib/growth/productPages.ts)), for that split
alone: its counts are never added to totals (rule 49), and Apple's extra privacy measures can make the
pages add up to less. Page views are Page view rows of Page Type Product page; Get taps are Tap rows
with Engagement Type Get on a product page; "no page" and empty titles name no page. The report's ref
is `pages` in `analytics:reports:<requestId>`, an empty string when a request lists none so it is not
looked for again. Its instances have ids of their own, so they are read on the next sync without
raising `ANALYTICS_IMPORT_VERSION`; they go into the same `analytics:done` list, and the record
(`pages:days:<appId>`) is saved with it, read again whole whenever `done` is. A file REPLACES its days
(rule 48) and its covered days without rows are empty only where nothing is stored. The Overview card
shows the 28 days ending at `completeThrough`, the default page first.

58v. The ratings goal ([ratingsGoal.ts](../src/lib/growth/ratingsGoal.ts)) counts every new rating as
five stars, so its answer is the fewest it can take; showing T means reaching T − 0.05
(`neededFor`). The count is the formula's, then checked against the average both ways, so float
rounding neither adds a rating nor falls a hair short. With every country picked it works on the
average across countries and says no single page shows that; on Google Play it is a rough guide,
since Google weights recent ratings, and with no count (the report files) it says so rather than guess.

## Map rows (.agents/AGENTS.md "Map")

| Growth's Charts (the top 100 in any store, country, category and kind, moves since an earlier day, the user's own charts and the charts followed, a record of the app's place) | [charts.ts](../src/lib/growth/charts.ts) (sources, readers, moves), [chartWatch.ts](../src/lib/growth/chartWatch.ts) (follows, captures, ranks, the daily pass), [useChartWatch.ts](../src/lib/growth/useChartWatch.ts) + [GrowthTopCharts.tsx](../src/components/open-screenshot-generator/growth/GrowthTopCharts.tsx) |
| Featuring readiness, conversion per product page, ratings goal | [featuring.ts](../src/lib/growth/featuring.ts) + [GrowthFeaturing.tsx](../src/components/open-screenshot-generator/growth/GrowthFeaturing.tsx) (Store page), [productPages.ts](../src/lib/growth/productPages.ts) + [GrowthProductPages.tsx](../src/components/open-screenshot-generator/growth/GrowthProductPages.tsx) (Overview), [ratingsGoal.ts](../src/lib/growth/ratingsGoal.ts) + [GrowthRatingsGoal.tsx](../src/components/open-screenshot-generator/growth/GrowthRatingsGoal.tsx) (Ratings) |

## For stream K

- Stream C: add `genreId` to Google Play storefronts in playPage.ts (`FIELD.genreId = [79, 0, 0, 2]`,
  "GAME_BOARD" on Ludo King's page on 2026-12-04) and to `RivalStorefront`. `playCategoryOf` in
  chartWatch.ts already reads it when present; until then a Google Play app's own charts come from an
  English page's category name, and anything else says "Growth doesn't know your app's Google Play
  category yet".
- Agent tools (agentTools.ts, yours): nothing is exposed yet. Candidates, read only and from storage
  like `list_store_keywords`: the app's own charts with today's place and the last 30 points
  (`readOwnCharts`, `readRankBook`), the featuring checklist (`readFeaturingFacts` + `readinessRows`),
  and the product pages rows (`productPageRows` over `pageWindow(completeThrough)`).
- e2e: `growth-measuring.spec.ts` passed on `web` (2 passed, 4 skipped) and `desktop-chromium`
  (4 passed, 2 skipped) against `next dev -p 9122`. Not run on `desktop` (WebKit): see the
  e2e-webkit-memory-crash note; run it under the guard if you run the WebKit suite.
