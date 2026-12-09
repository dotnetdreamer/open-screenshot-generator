# ASO features: plan, measured facts, and who owns what

Branch `feat/aso`, worktree `.claude/worktrees/aso`, from origin/main ebb7817 (2026-12-04).
The user asked for every ASO feature AsoBeast (github.com/AsoBeast/asobeast, AGPL-3.0)
has and Growth lacks, and said to ignore robots.txt and similar store wishes. Rules 58h
and 58l (Google Play search, MZSearchHints and apps.apple.com "not used on purpose") are
rewritten at the end of this work to match.

**Licence.** This repo is MIT, AsoBeast is AGPL. Never copy its code, its fitted weights,
its tables or its wording. Every parser here is written from our own live measurements
(below), and every score uses our own formula.

## Measured live on 2026-12-04 (curl unless said)

| Source | What it gives | CORS | Notes |
| --- | --- | --- | --- |
| `https://apps.apple.com/{cc}/app/id{id}` | 301 to the slug URL, then 200, ~0.8 MB. `<script id="serialized-server-data">` JSON, page at `data[0].data` | none: desktop only | `lockup.title`, `lockup.subtitle`; `shelfMapping.description.items[0].paragraph.text`; `informationRibbon.items[]` with `key` `editorsChoice` (heading "Awards") and `chartPosition` (`content.position` "18", `caption` = category name "Family"); `appEvents.items[]` ($kind AppEvent: `appEventId`, `title`, `subtitle`, `kind` "SPECIAL EVENT", `detail`, `startDate`, `endDate`); `featuredIn.items[]` ($kind TodayCard: `heading` "GAMES WE LOVE", `title`, story URL in `clickAction.actionMetrics.data[].fields.actionUrl`); `similarItems` (title "You Might Also Like", 10 Lockups with `adamId`, `title`, `subtitle`); `product_media_phone_.items[]` screenshots; `editorsChoiceProductReviews` shelf when the app has the badge. Checked on Ludo King (no badge, no events), Pokémon GO, Duolingo, Peacock (badge, events, featured). Later the same day the 403 was found: apps.apple.com refuses any request with an `Origin` header when the page is not in its CDN cache, and tauri-plugin-http always sends `Origin: tauri://localhost`. A cached page answers either way, which is why the first probes passed. Live in the desktop app on 2026-12-05: after one request with `Origin` for a fresh page, the edge served that 403 to the Rust command too (10 ms, from cache) until about 2 s later, so the reader asks once more 3 s after a 403. The page is read through the Rust command `abs_app_store_page` ([store_page.rs](../src-tauri/src/store_page.rs)), which sends no `Origin`, never through `bridgeFetch`. |
| `https://apps.apple.com/{cc}/charts/iphone/top-free-apps/36` | 200 | none | not needed: the RSS feed below covers charts |
| `https://search.itunes.apple.com/WebObjects/MZSearchHints.woa/wa/hints?clientApplication=Software&term=` with header `X-Apple-Store-Front: <id>-1,29` | plist, up to 10 `<key>term</key><string>…</string>`, in Apple's order. No popularity number in the answer. | none: desktop only | Only the header picks the country (`cc=`, `country=` do nothing; no header = 0 hints). 115 storefront ids published in app-store-scraper (ISC) `lib/constants.js` `markets`, spot-checked on JP, DE, BR, FR, KR, PK, IN, RU (each answered in its language). 60 of our 175 countries have no known id: say so, never guess. |
| `https://play.google.com/store/search?q=&c=apps&hl=&gl=` | 1.3 MB HTML. The `ds:4` AF_initDataCallback block: `data[0][1][0][22][0]` is the result list, 30 entries | none | Entry `e = list[i][0]`: `e[0][0]` package, `e[3]` name, `e[4][1]` rating (float), `e[14]` developer, `e[15]` installs text ("1,000,000,000+"), `e[5]` genre, `e[1][3][2]` icon, `e[2][k][3][2]` screenshots, `e[13][1]` description start. Find the list by shape, not only by block key. |
| `POST https://play.google.com/_/PlayStoreUi/data/batchexecute?rpcids=IJ4APc&hl=&gl=&authuser&soc-app=121&soc-platform=1&soc-device=1&rt=c`, form `f.req=[[["IJ4APc","[[null,[\"<prefix>\"],[10],[2],4]]",null,"generic"]]]` | Play's typed suggestions, 5 for "lud" | none | Answer starts `)]}'`, then length-prefixed chunks; `["wrb.fr","IJ4APc","<json string>"]`, inner `[[[ [term, …], … ]]]`. |
| same endpoint, `rpcids=vyAe2`, inner `[[null,[[8,[20,100]],true,null,[96,108,72,100,27,183,222,8,57,169,110,11,184,16,1,139,152,194,165,68,163,211,9,71,31,195,12,64,151,150,148,113,104,55,56,145,32,34,10,122]],[2,"topselling_free","GAME_BOARD"]]]` | Google Play top chart, 100 apps | none | kinds `topselling_free`, `topselling_paid`, `topgrossing`; category ids as Play names them (`GAME_BOARD`, `APPLICATION`, `GAME`, …). Our own minimal request; check the answer's shape before trusting it. Measured again on 2026-12-05: `[20,200]` returns 200 distinct apps, and its first 100 are the 100-app chart in the same order; `[20,500]` still returns 200; a smaller chart returns what it has (DE paid `APPLICATION` 28, PK grossing `GAME` 87). Growth asks for 200 (`CHART_SIZES` in charts.ts). |
| `https://itunes.apple.com/{cc}/rss/{topfreeapplications,toppaidapplications,topgrossingapplications}/limit=100/genre={id}/json` | 100 entries (`limit=200` still gives 100), `feed.entry[].id.attributes['im:id']` | `*`: web and desktop | `rss.marketingtools.apple.com` answered 504. |
| `GET /v1/nominations?filter[state]=SUBMITTED&filter[relatedApps]=<appId>` (App Store Connect API 3.8+) | featuring nominations | n/a | `filter[state]` is required (DRAFT, SUBMITTED, ARCHIVED). Attributes: name, type (APP_LAUNCH, APP_ENHANCEMENTS, NEW_CONTENT), description, createdDate, lastModifiedDate, submittedDate, state, publishStartDate, publishEndDate, deviceFamilies, locales, hasInAppEvents, launchInSelectMarketsFirst, preOrderEnabled, notes, supplementalMaterialsUris. Read from Apple's doc data (`developer.apple.com/tutorials/data/documentation/appstoreconnectapi/…json`). |
| App Store Discovery and Engagement **Detailed** report | `Page Title` column (Detailed only): "the name you set for your page in App Store Connect, default product page, no page, or null"; Engagement Type `Get` = taps on Get, Buy or Pre-order | n/a | Apple's doc data, `analytics-reports/app-store-discovery-and-engagement.json`. Standard and Detailed hold the same counts split differently: read Detailed only for the per-page split, never add it to totals. |
| Google Play `stats/store_performance/store_performance_<pkg>_<YYYYMM>_traffic_source.csv` | header `Date,Package name,Traffic source,Search term,UTM source,UTM campaign,Store listing acquisitions,Store listing visitors,Store listing conversion rate` | n/a | Real files, Ludo Wala Aug to Nov 2026 (test key), all four read in the desktop app on 2026-12-05. Sources seen: `Google Play explore`, `Ads and referrals` and `Other`, and no `Google Play search` row in four months. Explore rows carry only the placeholders `Other` and `No search terms specified`; the one named term (`1234 player games`, 126 visitors in August) is under Ads and referrals. Google files a search for the app's name or brand as Google Play search and every other search (a category, an autocomplete suggestion) as Google Play explore (Play Console Help 9859173), so `parseSearchTerms` reads both and leaves ads out (`SEARCH_TERMS_VERSION` 2). Google's doc for this file (Play Console Help 6135870, read through a summary) says the Search term is "Only available for Google Play search" and can be Other below a minimum, so the guide promises names only there; named Explore rows are still read in case. |
| macOS Vision | `objc2-vision` 0.3 is already a dependency (cutout.rs); `VNRecognizeTextRequest` needs its feature | n/a | Built for macOS only: on Windows and Linux `abs_ocr_available` answers false (ocr.rs), so captions are never read there. `Windows.Media.Ocr` through the `windows` crate would be the way to add it; not built. Web build: no OCR. |

## Parity gaps the audit named, built on 2026-12-05

An audit of this branch named three AsoBeast features Growth still lacked. AsoBeast's docs
were read for scope only (no code, no wording):

- **Keywords from a file**: [keywordImport.ts](../src/lib/growth/keywordImport.ts) and
  [GrowthKeywordImport.tsx](../src/components/open-screenshot-generator/growth/GrowthKeywordImport.tsx),
  rule 58o9. Our own design: a preview before anything changes, nothing cut to fit, countries
  added to the list rather than kept per keyword, Growth's Export CSV reads back in.
- **Seed expansion across the alphabet**: [deepSuggest.ts](../src/lib/growth/deepSuggest.ts),
  the Ideas tab "A to z", rule 58o10. Russian and Greek alphabets for those scripts.
- **Google Play charts to 200**: measured above, rule 58q1.

## Second audit, fixed on 2026-12-05

Logs and mutation runs are in the session scratchpad (`audit2-logs/`); every fix has a unit or
e2e test that failed with the fix taken out.

- **Google Play ratings** (rule 58f, 58q5). Ludo King's pages on 2026-12-05:

  | Page | Count | Average | Category |
  | --- | --- | --- | --- |
  | US | 10,345,284 | 4.1258793 | Board, GAME_BOARD |
  | GB | 10,345,284 | 3.5957918 | Board, GAME_BOARD |
  | IN | 10,345,286 | 3.9615333 | Board, GAME_BOARD |
  | DE | 10,345,283 | 3.962867 | Brettspiele, GAME_BOARD |

  The count is the whole app's on every page, the average and the stars are the country's.
  Counts were added up across countries before, and the ratings goal ran on about 31 million.
  Now the count and new ratings are the whole app's, a country has no count, and the goal is
  App Store only. A reading with no count never wipes a day's page count.
- **Keyword import** (58o9): a first line of "search" stays a keyword, a table cell is one
  keyword ("sudoku, offline"), the preview names the columns, and the export keeps keywords
  not checked yet.
- **Charts** (58q1, 58q2): the category comes from the page's id (`app[79][0][0][2]`), so a
  German page works; a 100-app capture is read again and says "Not in the top 100".
- **Product pages** (58q4): Standard page views only on the days the split covers.
- **A to z** (58o10): on the start screen before any keyword, Stop cancels the request in
  flight, and Cyrillic follows the country (ё ъ ы ь in Russian). The audit measured 65 to 66 s
  a look; the desktop app took 33 s on the App Store (28 steps) and 41 s on Google Play in
  Russian (35 steps).
- **Live re-test in the desktop app** (same day): every finding above checked in the real app.
  It found one more bug: a Google Play page's star bars don't add up to its count, and a Play
  step counted new ratings from star deltas, so the whole app's new ratings read 5,763 where
  the counts rose 5,764. `stepsOf` now counts a Play step from the count alone (rule 58f); the
  unit test uses Ludo King's Japan readings, where star deltas give 194 and the count 195.

## Third audit, fixed on 2026-12-05

Logs, mutation runs and the live session are in the session scratchpad (`audit3-logs/`). Each
fix has a unit or e2e test that failed with the fix taken out, and each was checked in the
desktop test copy, with the old code put back for findings 1 and 2 to show the bug first.

- **Google Play new ratings** (58f). Ludo King's pages don't always agree, and a page's count
  can fall:

  | Read at (UTC) | Pages | Count |
  | --- | --- | --- |
  | 14:38 | US, GB, IN, DE | 10,345,284, 10,345,284, 10,345,286, 10,345,283 |
  | 18:03, and again 20 s later | IN, JP, US, GB, asked at the same moment | 10,345,178 on every page |

  The audit read India's and Japan's pages 144 apart. Each day's newest page gave the count,
  so the gap counted as new ratings every time the newest page switched back. With India 144
  above Japan's measured page and the newest page switching each day, the desktop app showed
  288 new ratings with the old rule and 0 with `playSteps` (one country's page at a time, the
  highest count that page has shown, no overlap). The Countries table's star tooltip now gives
  shares on Google Play (India: 64%, 9%, 5%, 4%, 18%), not the bars' counts.
- **A to z Stop** (58o10). tauri-plugin-http never takes its abort listeners off a signal, so
  Stop closed every finished answer's body again. In the desktop app, Stop after three answers
  sent `fetch_cancel_body` for the three finished bodies and raised three uncaught "The
  resource id N is invalid." With `stopUntilAnswered` in `bridgeFetch`, Stop sent one
  `fetch_cancel`, for the request in flight, and nothing went uncaught. The e2e fake now opens
  and closes resource ids as the Rust side does.
- **Keyword import** (58o9). In a file with no column names, two and three letter codes in
  small letters stay keywords ("ai", "ar", "id"), codes in capitals, names, flags and locales
  are countries, and the preview says how it read the column with a button that reads it the
  other way. Checked in the desktop app both ways, then closed without tracking.
- **Ideas tab**: tracking the first A to z idea on the start screen keeps A to z open below
  the table (`ideaTabs` in GrowthKeywords.tsx). Checked in the desktop app on Google Play.

## Fourth audit, fixed on 2026-12-05

Logs and mutation runs are in the session scratchpad (`audit4-logs/`, listed in its
`INDEX.md`). Each fix has unit and e2e tests that fail with the fix taken out.

- **Google Play new ratings counted twice** (58f). India's page rose by 144, Japan's caught up
  the next day, and the Ratings screen showed 288. Each page's own high-water mark stopped a
  page from counting its own catch-up, not another page's. `playSteps` now cuts every step, in
  date order, to what goes past the highest count any page had shown by its day. The audit's
  replay gives 144 in a unit test and in growth-play.spec.ts, which gets 288 with the cut
  taken out.
- **Stop while an answer's body comes** (58o10). The third audit's signal per request followed
  Stop only until the headers came: a look a to z waited for the whole body, and Website
  sign-in saved a token after Cancel. The plugin's own fetch can't be used instead: its body
  stream reads ahead, and a close at Stop races the Rust side's own close at the end of the
  body (with the plugin's fetch put back, the e2e test saw `fetch_cancel_body` on a closed id
  and the held body closed early). `desktopFetch` is now our own fetch over the plugin's
  commands, and `signInForWebsite` looks at Cancel after reading GitHub's answer.
- **Headerless keyword files** (58o9). "2048,US" and "1111,GB" were read as the keywords "us"
  and "gb", because a column of numbers never counted. Beside a column of countries, a column
  of numbers is now the keywords (games such as 2048 are searched for by number). Any filled
  column left out is named in the preview with a button that reads it as keywords too
  (`leftOut`, `readKeywordFile(text, { added })`). Lines of keywords take every column with
  words.
- Not explained: the audit's first discovery error. Nothing ties it to this call path.
- Not checked in the desktop app yet. The Mac ran out of compressor space during the e2e
  sweep, and Growth Today's "Refresh all" test failed three times while it did (also with the
  third audit's transport put back). Both wait for a recovered Mac.

## Fifth audit, fixed on 2026-12-06

The auditor ran the fourth audit's open checks: Growth Today's "Refresh all" passed, and in
the desktop app the Play replay gave 144, Stop failed a body that was coming in 1 ms, and the
two-line keyword file read right. Why "Refresh all" failed before is not known. Logs and
mutation runs are in the session scratchpad (`audit5-logs/`, listed in its `INDEX.md`).

- **The guide's "2048,US"** (58o9). A file of one line was a typed list, so the preview
  offered the keywords 2048 and us. A file of one line is now a table for its countries, and
  the rest of its cells are keywords, split as a typed list's are. Every column of nothing but
  countries is read, as long as one filled column is left for the keywords, so "2048,US,GB" is
  2048 in two countries (`countryColumns`, `columnsWords`). In the desktop app: "2048,US" gave
  the one keyword 2048 with "Growth read the second column as countries"; "2048,GB,DE" read
  both columns, said Germany doesn't fit (the list had 4 of 5 countries), and turned both
  columns into keywords and back. The list was the same afterwards.
- **Stop left a stalled answer's connection open** (58o10). In tauri-plugin-http 2.5.9 a body
  read that waits for the server holds the response, and closing the body only took its id out
  of the table, so the connection stayed until the server sent the rest. The fourth audit's
  wrapper also held its close until that read came back. The app now builds the plugin from
  `src-tauri/vendor/tauri-plugin-http`: 2.5.9 with 2.10.0's close, which ends a waiting read
  (`[patch.crates-io]`; 2.10.0 itself needs Tauri 2.13). `desktopFetch` sends the close at
  Stop even with a read out. A close of a body that is gone is no error, as 2.5.9's own fetch
  sends one after a cancelled read. Not done: a default read deadline, which would change every
  request.
- Checked in the desktop test copy against a local server that sent headers and held the body
  20 s, with the app built both ways. On 2.5.9, Stop failed the read at once, but the native
  read returned and the connection closed only when the body came, 20 s later, through
  `desktopFetch` and through the AI bridge's fetch; a second close of a finished body failed
  with "The resource id N is invalid.". Patched, on both paths the read ended within 6 ms of Stop
  and the server saw the client leave at Stop, before any body. The plugin's own fetch sent its
  second close and nothing went uncaught; called directly, a second close was answered with no
  error. With the fourth audit's wrapper put back on the patched build, the close waited 20 s
  again.
- An e2e test I didn't change, "a kept look-up shows the rank of the app picked now", failed
  its first 3 runs this morning (its Look up click left Your keywords selected) and once more,
  at an earlier step, with the fourth audit's wrapper put back. Then it passed 4 runs in a row
  as written, and once with a probe that saw no remount. What reset the tab is not known.
- Still not explained: the first audit's discovery error.

## Sixth audit, fixed on 2026-12-06

The auditor confirmed the fifth audit's fixes in the desktop app and made no source changes.
Logs, live runs and mutation runs are in the session scratchpad (`audit6-logs/`, listed in its
`INDEX.md`).

- **The tabs moved when a check started or ended** (GrowthKeywords.tsx). The check's progress
  bar sat between the header and the tabs, so Look up was at 135 px, then 155 px while a check
  ran, and back at 135 px when it ended: a click on Look up as the check ended landed 20 px
  below the tab. This is the likeliest cause of the kept look-up failures the fifth audit
  couldn't explain. The bar now sits in the gap under the header, and in the desktop app Look
  up stayed at 135 px before, during and after a check. The new e2e test fails with the bar put
  back (155 against 135).
- **"global" and "worldwide" were dropped from a keyword field** (58o9). A one-line file
  "photo editor,global,worldwide" offered only "photo editor", with no way to get the other two
  back. Words for every country are now no country only where a country goes; elsewhere they
  are keywords. In the desktop app the same file now offers 3 keywords. A two-line file with a
  column of nothing but "Global" lost that column silently. Now the preview names it and can
  add it. The tracked list's keywords and countries were the same before and after.
- **An answer dropped unread kept its body open on the Rust side** (58o10). With the fifth
  audit's `highWaterMark: 0`, nothing was read until the caller read, so an upload's good
  answer, which the code drops, stayed in the plugin's table. `desktopFetch` now reads up to
  64 KB ahead, as a browser does. In the desktop app, an empty PUT's body was still open 1.5 s
  later before the fix and is now closed at 11 ms; a 2-byte GET's was open 6 s later and is now
  closed at 5 ms. A dropped body over 64 KB still stays open until read or cancelled. A close
  when the Response is garbage collected was tried and dropped: in WebKit, a FinalizationRegistry
  reported a body's stream collected while that Response's own text() was still reading it.
- **Stop on a rank check waited for the store's answer** (found while testing the tabs).
  `searchKeyword` (from main) and `searchPlay` (this branch) didn't pass the signal into the
  fetch. In the desktop app, with the old code, Stop took 2.6 s, 4.1 s and 0.2 s to end an App
  Store search and 86 to 246 ms for Google Play, with no cancel sent, and every answer's body
  stayed open. Fixed, all six searches ended 3 to 14 ms after Stop, the cancel went out at once,
  and no body was left behind.
- Six tests in the keywords spec clicked below the summary while the opening check ran. When
  the check found ranks, the summary grew a Share of voice row and moved the click target (the
  a to z test failed once this way). They now wait for the check to finish first (`checked`).
- Still not explained: the first audit's discovery error.

## Seventh audit, fixed on 2026-12-06

The auditor made no source changes. Logs, live runs and mutation runs are in the session
scratchpad (`audit7-logs/`, listed in its `INDEX.md`). Every fix has a test that fails with
the old code put back (15 mutations, all caught).

- **The A to z button moved as a check ended** (58o3). Share of voice appeared in the summary
  when the first ranks came, and a brand label wrapped under its keyword, so the Ideas panel
  moved down under the pointer. `VoiceBar` now shows from the first render, every app in its
  legend with "not checked yet" until a reading has it, and the brand is a 16 px slot every
  row has (`KindMark`: the app's icon, or its first letter). In the desktop app with the old
  code, a first check of a new country grew the summary from 174 to 216 px as it ended and
  moved A to z from 1459 to 1501 px. With the fix the summary stayed at 216 px from start to
  end in five checks, and A to z held still in four. In the first of them it moved 50 px
  mid-check with the summary unchanged: the test window went from the 2560 point display to
  the 1512 point one during that run (every screenshot before it is 2560 pixels wide, and the
  window is on the 1512 point display now). At the width a 2560 point window gives the screen,
  A to z sits at 1499 px, where that run started, against 1549 px at 1512 points.
- **A failed import saved the countries and hid the error** (58o9). The import wrote the
  countries, then the keywords, and the error showed behind the open preview. Now it is one
  write (`importKeywords`), and the preview shows the error. In the desktop app, with every
  save of the new keyword refused as a full disk would: before, the list gained New Zealand
  with no keyword and the preview said nothing; after, the list was unchanged and the preview
  said "Growth couldn't save the keywords, so nothing changed. Try again".
- **"photo editor,US,global,worldwide" could never be three keywords** (58o9). The file was
  read as three columns of countries, and the only switch turned all three into keywords. Now
  the second column is the country, and the third and fourth are left out and named, each with
  a button that reads it as keywords. In the desktop app, with both pressed, the preview
  offered "photo editor", "global" and "worldwide" in the United States.
- **A Google Play list with an unfamiliar row lost its ranks** (58o1). The parser passed over a
  list where some entries didn't read as apps, which left only the featured app, and the check
  counted that as a search of one app. Such a list is now unreadable. On the live US page for
  "ludo king" (20 apps), one row of another shape left 1 app before the fix; after, the page
  is `PlaySearchUnreadable`.
- **Stop after the first rank said "Not checked yet"** (58o10). `runCheck` threw before writing
  the list, so `checkedAt` stayed empty beside the new rank. Now the list is written when
  something answered, before the check's state is cleared. The first fix still showed "Not
  checked yet" for a moment, because `useKeywords` dropped the count before it read the list
  again; it now keeps the count until that read lands. In the desktop app, before: "Not
  checked yet" beside Rank 117. After: every status text after Stop was "Checked just now"
  (two runs, recorded with a MutationObserver). The e2e saw that moment only with fresh store
  suggestions seeded, since the suggestions line filled it otherwise.
- **Dropped bodies stayed open in the Rust table** (58o10). Both rank searches dropped a 503
  page unread, and a body of exactly 64 KB stopped one read short of its end. `dropBody` now
  cancels the dropped error pages, and the read-ahead holds `READ_AHEAD_BYTES + 1`. In the
  desktop app, against a local server: before, a 503 with a 65 KiB body was still open 1.5 s
  later for both stores, and so was an unread 64 KiB body. After, both 503 bodies were
  cancelled as the search failed (5 and 7 ms in), the 64 KiB body was read to its end, and all
  three were gone 1.5 s later.
- Still not explained: the first audit's discovery error.

## Eighth audit, fixed on 2026-12-06

The auditor made no source changes. An independent review of the fixes found nine more
problems, fixed here too. Logs, live runs and mutation runs are in the session scratchpad
(`audit8-logs/`, listed in its `INDEX.md`). The live runs were in the desktop test copy with
every fix taken out, then put back: the old plugin binary for before, a rebuild for after.
Mutations: the audit's 41 of 44 caught (the 3 that live are each one of several overlapping
Stop checks, and taking them all out is caught); the review's 50 of 52 (a stored opportunity
nothing reads, and a plugin change only a webview shows, proven live below).

- **Stop could finish a check that read kept searches** (A, keywordWatch.ts). `searchFor`
  read a kept search with no Stop check around it, so a check answered from storage ran on.
  In the desktop app, with Stop pressed while the second kept search was being read: before,
  59 more ranks were saved after Stop; after, none (the one rank before Stop stays).
- **Google Play took the featured card's app for the whole search** (B, playSearch.ts). A list
  whose rows had all changed shape was passed over, and a card with no list it could read
  became a search of one app. A row or a card Growth can't read, and a card with no list, now
  make the page unreadable. On the live US page for "ludo king" (20 apps), with the pre-fix
  reader: every row reshaped gave 1 app, an unreadable card gave 19 apps without Ludo King,
  and a card with no list gave 1 app. After: all three are `PlaySearchUnreadable`. The live
  swap first took out only the new throw, which still refused the page; the run used the true
  pre-fix reader, and two unit tests fail against it.
- **Share of voice said 0% when there was nothing to share** (C, keywordScores.ts). Mounted in
  the desktop app: with no keyword covering every app, each app said 0%, now "nothing to
  compare yet"; with no app ranking, 0% each, now "not found"; a share far down one search of
  twenty said 0%, now "under 1%".
- **A file whose first keyword spans two lines merged the countries** (D, keywordImport.ts).
  The separator and the country column came from the first physical line. In the desktop app,
  for `"ludo<newline>king",us` then `ludo star,gb`: before, 3 keywords ("ludo king,us", "ludo
  star", "gb"); after, "ludo king" is one keyword, the preview offers the second column as
  the United States and the United Kingdom, and then tracks 2 keywords. The list was
  unchanged both times.
- **Error pages stayed open in the plugin's table** (E, appleAds.ts, seo/google.ts,
  seo/fetch.ts). Apple Ads 429, PageSpeed 429, CrUX 404, and a redirect's own page (found in
  the sweep). Against a local server in the desktop app: before, each 65 KB body was still
  open 1.5 s later, the redirect's with 16 KB unread; after, each is read once and closed 3 to
  6 ms after its answer, and its id is gone 1.5 s later.
- **Waits for another window's lock ignored Stop** (review). The keyword check, competitors
  check, discovery, Apple Ads popularity and the reach refresh now pass the signal into the
  lock wait (`lockOptions`; WebKit refuses a signal together with `ifAvailable`, measured).
  With the lock held elsewhere in the desktop app: the keyword check ended 154 ms after Stop
  (before: it finished at 2037 ms, once the lock was let go), the competitors check at 153 ms
  (before: 2009 ms), and discovery's Look now came back at 373 ms with the lock still held
  (before: 2420 ms, after it was let go, saying "Nothing new to look up this week"). A reach
  refresh stopped while waiting returns 0 and logs no error.
- **Queued checks ran after Stop** (review). A keyword or competitors check waiting its turn
  ends with the running one, and a caller stopped before its turn never starts.
- **Native calls ignored Stop** (review). The App Store page, the text of a picture and the
  captions are raced against Stop (`untilStopped`). In the desktop app: a page stopped 10 ms in
  ended 12 ms after it was sent (before: 294 ms, the whole answer); picture text stopped
  120 ms in ended at 136 ms (before: it finished at 540 ms with 24 lines).
- **Changed answers read as empty ones** (review). Apple Ads popularity rows, Apple's search
  hints, Google Play's suggestions, App Store chart rows (bad ids, the same app twice), chart
  facts with no genre, rival look-up and search rows with no name, Apple Ads accounts with no
  id, and Google Play pages that say nothing was found: each changed shape is now an error
  that says so. The Play chart fetch also carries Stop now, with a test.
- **Difficulty made from nothing** (review, keywordScores.ts and the tiles). With no app of
  the first ten of known size, difficulty was 1 and opportunity 10. Both now say Not known
  and why. In the desktop app, for a local answer of three apps with no rating counts:
  before, "1 Very easy" and "10"; after, "Not known" for both. Look up's "None" and "Not
  known" are now small and grey, like the Keywords tiles.
- **The vendored tauri-plugin-http 2.5.9 kept requests** (review). A sent request now leaves
  the table once its answer comes (as upstream 2.8.1, #3669), a second cancel is no error, and
  a cancel closes a request not yet sent. On the rebuilt test copy: a second send fails on
  the request's own id (before: on the receiver's), a second cancel answers ok (before: an
  error), and the send of a cancelled request fails on its own id (before: "Request
  canceled"). `desktopFetch` sends the cancel on Stop and waits for the send to settle.
- Still not explained: the first audit's discovery error. It came back only with plugin
  2.5.9's own fetch closed from outside (`probe-discovery-error.log`).

## Ninth audit, fixed on 2026-12-08

Four findings. Logs are in the session scratchpad (`audit9-logs/`, listed in its `INDEX.md`).
Each was run live in the desktop test copy on the code before the fix, then on the fix.
Mutations: 20 of 20 caught (11 by unit tests, 9 by e2e tests), each failing at the line meant
to catch it, and every file put back byte for byte.

- **Stop hidden while a check waited for another window** (keywordWatch.ts, rivalWatch.ts,
  http.ts). The screen's progress came only from inside the check, after it had the lock, and
  one shared state held one list's progress. `requestLock` now tries the lock at once; only
  when another holds it does the check say it waits, then it waits with Stop. Each list keeps
  its own state. Keywords and Competitors show "Waiting for another check to finish" with Stop
  and no progress bar. In the desktop app, with the lock held: before, "Check now" and the last
  check time at 300 ms and 1.5 s, no Stop; after, Stop and the waiting line at both times, and
  Stop ended the run 65 ms (Keywords) and 45 ms (Competitors) later. No search or look-up went
  out once the lock was held, and the day's 60 ranks were unchanged, before and after.
  Discovery already showed Stop while it waited (it registers before the lock); the reach and
  popularity reads have no Stop of their own.
- **Commas inside quotes picked the separator** (keywordImport.ts). The audit-eight rule took
  the separator that gave the first row the most cells. Now each separator reads up to 20 rows
  and the one with the fewest stray quotes wins (a quote in a cell's middle, text after a
  closing quote, a quote never closed), then even rows, then the most cells, then tab, comma,
  semicolon, bar. In the desktop app: `US;"photo, editor, camera"` and `GB;"video, editor,
  filters"` gave 7 keywords, "us" and "gb" among them, with no country column; the tab file 5
  (`us "photo`, ...). After, both give the 2 quoted keywords, with the first column read as
  countries and a button to read it as keywords. The two-line file of the eighth audit reads as
  before. The list was unchanged every time.
- **SEO Stop between the headers and the page** (seo/fetch.ts). The crawler used the HTTP
  plugin's own fetch, which never looks at Stop once the headers come, and whose body listens
  only for a Stop still to come. It now uses `bridgeFetch` (desktopFetch), with the same
  redirect and timeout settings, now checked by the unit test. Against a local server that
  sends the page 6 s after its headers: before, Stop at 20 ms and HTTP 200 with the whole page
  at 6028 ms, the body never closed; after, "stopped" 53 ms after Stop, no status and no text,
  the body closed unread, and the server saw the app go away before the page. Same pattern left
  alone: `src/lib/ai/httpBridge.ts` (on main, not changed by this branch) streams AI answers
  through the plugin's fetch.
- **Opportunity 10 beside a difficulty of None** (keywordScores.ts and its readers). A search
  with no apps had difficulty 0. The tracked keyword skipped it, Look up made an opportunity of
  10 from it. `difficultyOf` now gives no number for it, and Keywords, Look up, the score
  tiles, what moved since the last look-up, the CSV export and the agent tools all read
  `difficultyValue` and `opportunityFrom`, so a look-up kept from before with its 0 reads the
  same. Sorted by difficulty, such a keyword now goes last (its 0 put it first). In the desktop
  app, "zz osg none" in India: before, Opportunity "10" in 18 px bold; after, "Not known" in
  small grey, beside Difficulty "None".
- The eighth audit's report said 165 e2e tests passed. The logs give 147 passed and 5 skipped
  in 14 specs, plus a rerun of 4 Look up tests: the 165 was my addition error.
- Still not explained: the first audit's discovery error.

## Tenth audit, fixed on 2026-12-08

Three findings, all about Stop. Logs are in the session scratchpad (`audit10-logs/`, listed
in its `INDEX.md`). Each finding was run live in the desktop test copy on the code before the
fix (the 14 changed source files swapped back, checked by digest), then on the fix. Mutations:
28 of 28 caught (13 by unit tests, 15 by e2e tests), each failing at the line meant to catch
it, and every file put back byte for byte.

- **SEO asked for more after Stop** (seo/fetch.ts, seo/run.ts). An abort listener hears only
  a Stop still to come, and `fetchUrl` sent its request even with a signal stopped already,
  so after a Stop during robots.txt the run read both sitemaps, each with a fresh 20 s
  timeout. `fetchUrl` now asks for nothing once stopped, not even a redirect's next hop, and
  the run's pause between pages ends on a Stop that came first. On the SEO view, with a local
  site whose robots.txt answers 10 s late and whose sitemaps answer after 3 s, Stop 500 ms into
  robots.txt: before, `/app/sitemap.xml` 83 ms after Stop and `/sitemap.xml` 3.1 s after, and
  Stop stayed on screen 6,123 ms; after, no request and "Check now" back 106 ms after the
  click. The site list and the chosen site were the same after both runs.
- **Competitors lost an App Store answer at a Stop** (rivalWatch.ts). A country was saved
  only once both stores had answered, so a Stop on the Google Play read threw the App Store's
  answer away. A Stop now ends the asking, the answers in are saved, then the Stop goes on.
  The caption step got the same change. A throwaway list (a made-up owner id following
  TestFlight and Google's Calculator in the US), checked for real with the Google Play answer
  held and Stop 327 ms into it: before, no row for TestFlight; after, TestFlight's US row
  (version 4.4.1, 5 screenshots, rating 4.75) and its rating for the day. Every row of those
  ids was deleted after each run.
- **Keywords wrote a rank after Stop, at the lock handoff** (keywordWatch.ts, http.ts and the
  two screens). The check filled in followed apps' ranks from today's searches before it
  looked for a Stop, and the screen said "Waiting for another check to finish" until the
  first count. `fillRivalRanks` now checks the signal before it writes, and `requestLock`
  calls `started` when the wait ends, so Keywords and Competitors say "Starting the check".
  Throwaway list with today's row short of a followed app, lock held, the list read held,
  Stop: before, the state still said waiting and the rank (3) was written; after, the state
  said starting and nothing was written. On Ludo Wala's Keywords screen 400 ms after the lock
  went: "Waiting for another check to finish" before, "Starting the check" after; Stop ended
  the run in under 150 ms both times, no search went out, and the 60 ranks of the day did not
  change.
- **The same cause elsewhere** (the sweep): keyword discovery and the review summary started
  with a signal stopped already (the summary also went on to the AI step after a Stop during
  the review read); the Ask AI assistant pressed a control, or put a question on screen that then waited
  forever, after a Stop during its look at the control. Answers lost at a Stop: the ratings
  sweep (and it was marked swept), the App Analytics files read (noted every ten files only),
  and the app's own Google Play star pages. All keep what came back now.
- **Stop did not stick** (GrowthWorkspace.tsx, autoSync.ts), found by my own e2e test. A
  stopped sync forgot its attempt, so Today started the app again within two seconds, and the
  app view did so when Growth showed again. Every Stop of a sync now goes through `stopSync`,
  which notes the attempt, so Growth waits an hour before it starts that app on its own; a
  sync stopped because its view went away is still forgotten. On Ludo Wala's Overview with the
  setting at an hour (put back exactly after): before, Growth shown again started a refresh at
  once and 6 App Store Connect requests went out; after, Refresh stayed and none went out. On
  main since ea457d03, not from this branch.
- Two mutations (the app view's Stop) survived the first e2e version, which waited 4 s on the
  same screen; the test now leaves Growth and comes back. The assistant test now declines a
  question left open, so its failure no longer times out the five tests after it.
- Same pattern, on main and not changed here: `WebsiteWorkspace.tsx:869`,
  `src/lib/ai/agentPrompt.ts:195`, `src/lib/ai/webSessionDesktop.ts:311`,
  `src/lib/account/providers/github.ts:379`, `src/services/translation.ts:203`.
- Tests: 1,407 unit tests pass (1,400 before, 7 new); the typecheck has its 152 known errors
  (cli 13, promo 121, promo-i18n 18).
- E2E: the 16 Growth and SEO specs on desktop-chromium, one spec per run under the memory
  guard: 182 passed, 5 skipped, none failed. The guard stopped `growth.spec.ts` once, after 5
  of its 15 tests, because swap grew by 2 GB; run again alone, all 15 passed.
- Still not explained: the first audit's discovery error.

## Eleventh audit, fixed on 2026-12-08

Five findings, all about work that went on or came back after Stop. Logs are in the session
scratchpad (`audit11-logs/`, listed in its `INDEX.md`). Each finding was run live in the
desktop test copy on the code before the fix (the 11 changed source files swapped back,
checked by digest), then on the fix. Mutations: 19 of 19 caught (8 by unit tests, 11 by e2e
tests), each failing at the line meant to catch it, and every file put back byte for byte.

- **Competitors checked again after Stop** (rivalWatch.ts, new userStops.ts). A stopped check
  saved what it had read, which reloaded the list on screen. The list still looked due, so the
  screen started the check again at once. A Stop is now noted for an hour, at once in the
  window and in the database for other windows and a reload. The screen and the background
  pass leave the list alone; Check now still checks. A throwaway list (TestFlight, an id that
  doesn't exist and Google's Calculator), the Play page held, then Stop: before, nothing
  stored, the list still due, and the lookup and the Play page went out again 1.5 s and 1.8 s
  after Stop; after, the Stop stored, the list not due, the next look skipped, no request.
- **Growth's Stop didn't reach a refresh it had joined** (sync.ts, playSync.ts,
  GrowthWorkspace.tsx). A refresh the background monitor started ran on the monitor's signal,
  and Growth's Stop ended only Growth's own wait. Each app's sync now has its own Stop, which
  the starter's signal and `stopAppSync` both reach, and feeds after a Stop don't start. On
  Ludo Wala, the monitor's sync held on its reviews request, Refresh to join it, then Stop:
  before, no cancel, and 10 s later Stop still showed and the sync still ran; once the request
  was let go, 16 more App Store Connect requests went out. After: the request cancelled 0 ms
  after Stop, Refresh back 64 ms after Stop, no request after.
- **A stopped first App Analytics import downloaded its files again** (sync.ts). The import's
  version was written only after the whole batch, so the next refresh threw away the note of
  files read and read them all again, and a Stop early in that one could save an empty split by
  product page over the kept one. The version now goes with every save. Ludo Wala with the
  version deleted, two refreshes each stopped on a file, every row put back exactly after:
  before, the version stayed missing, the second refresh began with the first one's file
  again, and its Stop left the note of files read empty; after, the version was stored at the
  first Stop, the second refresh began with the next file, and the note kept its file. The
  split read 0 days after the first refresh both times (a forced first import starts it anew),
  so the kept split is proven by e2e and a mutation only.
- **Ask AI and the review summary went on after Stop** (setup/assistant.ts, ai.ts,
  reviewSummary.ts). A refresh the assistant started that ended after Stop woke it, so it asked
  the AI and answered on its own. It now waits for the user's next message, and that message
  carries the refresh. Every Growth AI task now drops an answer that arrives after Stop (Claude
  Code and Codex stopped at once already; a provider can still finish), and the summary looks
  for a Stop again after reading the kept ones. A scripted assistant stopped during its second
  prompt, then the refresh ended: before, a third prompt and an answer; after, none, and the
  next message's prompt carried the refresh. Real Claude Code summarizing Ludo King's reviews
  (Ludo Wala has fewer than 3), the summaries' read held after the answer, then Stop: before,
  the summary was kept and shown; after, not kept, and "Write summary" came back. Every
  summary row was put back after each run.
- **Keywords wrote a rival rank after Stop, during the row read** (db.ts, keywordWatch.ts).
  `updateKeywordDays` looked for a Stop only before its transaction. It now looks after each
  row it reads and writes nothing once stopped. Throwaway ids, the row read held, Stop: before,
  the rival's rank 4 was written; after, not. A check that wasn't stopped wrote its rank (3)
  both times.
- **The same cause elsewhere** (the sweep): Keywords checked a stopped list again the next time
  it showed, and the background pass carried a stopped look for new keywords on. Both now keep
  the hour through the same note (GrowthKeywords.tsx, keywordWatch.ts, keywordDiscovery.ts).
  Google Play's one-time passes (search terms, ratings history, review builds) were marked
  done only at their end, so a refresh stopped partway read every file of the pass again; each
  pass now notes the files it read (playSync.ts). These three were tested by e2e only. Looked
  at and left: scheduled review summaries wait a day after any try, the chart, popularity and
  SEO knowledge reads have no Stop, and SEO site checks start only from a click. The ratings
  sweep still asks its up to 20 countries again after a Stop, as the tenth audit chose.
- Tests: 1,412 unit tests pass (1,407 before, 5 new); 8 new e2e tests; the typecheck has its
  152 known errors (cli 13, promo 121, promo-i18n 18).
- E2E: the 16 Growth and SEO specs on desktop-chromium, one spec per run under the memory
  guard: 190 passed, 5 skipped, none failed (182 in the tenth audit, plus the 8 new).
- Still not explained: the first audit's discovery error.

## Twelfth audit, fixed on 2026-12-08

Four findings: work that started or went on after Stop, and work a Stop threw away. Logs are
in the session scratchpad (`audit12-logs/`, listed in its `INDEX.md`). Each finding was run
live in the desktop test copy on the code before the fix (the 17 changed source files swapped
back, checked by digest), then on the fix. Every probe that could write first copied every row
of the Growth database and both settings, and put them back exactly after (each store's digest
equal). Mutations: 37 of 37 caught (12 by unit tests, 25 by e2e tests), and every file put back
byte for byte.

- **A Competitors check started in another window after Stop** (rivalWatch.ts). A check that
  starts on its own (the screen's when the list is due, the background pass's) looked for a
  Stop and at the list's due time only before it asked for the lock. A Stop in another window
  while it waited for the lock was missed, and it went ahead. It now looks again once it holds
  the lock (`stillWanted`); Check now is not affected. The Mac's screen was locked, and WebKit
  suspends a window made then, so the second copy of the app ran in a same-origin frame in the
  main window (the same database and locks). The frame's check held at the lock, the main
  window's own check running, Stop, then the frame's check let through: before, it went ahead
  and sent 3 lookups in 8 s; after, it skipped 5 ms after it got the lock, no request. The main
  window sent 8 lookups before Stop and none after, both times.
- **The same cause elsewhere** (the sweep): Keywords' and Found for you's runs that start on
  their own look for a Stop again under their lock (keywordWatch.ts, keywordDiscovery.ts). A
  stopped Growth refresh was held only in its own window, so the main window's monitor
  refreshed again an app stopped in a tab window. That Stop is now stored for an hour too
  (userStops.ts, 'sync'): the monitor, Growth's view and Today leave the app alone, and a sync
  that starts on its own looks again under the sync's lock (sync.ts, playSync.ts, monitor.ts,
  GrowthWorkspace.tsx, GrowthToday.tsx, GrowthShared.tsx). Refresh still refreshes. Tested by
  unit and e2e tests and mutations, not live.
- **Google Play downloaded a ratings file again after a Stop** (playSync.ts, new keptParts.ts).
  The two newest months of ratings are written only once all their files are read, so a Stop
  partway threw away the files read, and the next refresh downloaded them again. Each file's
  reading is now kept in the database under the file and its version until the batch is
  written; a batch no refresh comes back to goes after a week. Ludo Wala on Google Play, the
  two newest months (2026-12 and 2026-11) marked unread, the second file held, Stop, then
  another refresh: before, it downloaded November's overview again (4 ratings downloads);
  after, it used the kept reading (3 downloads, none twice). The same now holds for a month of
  Play visits (two files) and the parts of one App Analytics file (sync.ts), tested by e2e
  only.
- **Ask AI sent a prompt after a Stop during a page read** (setup/assistant.ts, ai.ts,
  webSessionDesktop.ts). The assistant's read of the page in its browser can't be cancelled,
  and the turn went on once the read came back. Stop now ends the wait for the read and for the
  page's copied text, and nothing after it runs. A Growth AI prompt asked for after Stop is not
  sent, and the in-app AI window starts nothing when the Stop came first. A scripted turn opened
  App Store Connect's keys page, the page read held for 3 s, Stop during it: before, the turn
  still ran 2.5 s after Stop, then read the copied text and sent the AI another prompt; after,
  the turn ended 1 ms after Stop, with no read and no prompt after it.
- **The review summary's AI request** (httpBridge.ts). The audit said the summary stayed busy
  until the AI's answer came. Against a local server that sends the headers at once and the
  answer after 20 s, Stop 2 s in: before, the request ended at Stop too (the server saw the app
  go at once), but as an answer the AI SDK could not read, not as a Stop: tauri-plugin-http
  2.5.9 ends its body with a bare string on abort. The summary ignores errors after Stop, so
  nothing showed. After, it ends 6 ms after Stop as a Stop and the body is let go. So the busy
  summary did not show up live. AI requests in the desktop app now go through desktopFetch, as
  Growth's and SEO's requests do.
- **Review pages read before a Stop were thrown away** (asc.ts, sync.ts, play.ts, playSync.ts,
  publicReviews.ts). Reviews from App Store Connect and Google Play are now stored page by page.
  A cut-short App Store read leaves a note of how far back it was going, so the next refresh
  reads down to there, not only two weeks before the newest review it has now. Competitor
  reviews keep the pages read before a Stop or a failure; a read from the newest page that
  hasn't met the kept reviews yet keeps its reviews but not its depth or date, so the next read
  starts at the newest page again and fills the gap. Ludo King's US reviews, the kept 213 (4
  pages) taken out, page 2 held, Stop: before, nothing kept; after, page 1's 50 reviews kept.
  Own-app review pages could not be run live: Apple has no written reviews for any of the six
  App Store apps, and Google none in the Play app's last 7 days. Tested by e2e and mutations.
- **The eleventh audit's joined-refresh probe** (the auditor's note): its restore record
  covered only the rows the probe meant to change. The refresh it joined on the old code also
  stored Sales and Analytics days, and no copy from before that run exists. Those rows hold the
  same real numbers any refresh of Ludo Wala stores. This round copies every row first and puts
  it back exactly, as above.
- Tests: 1,419 unit tests pass (1,412 before, 7 new); 11 new e2e tests; the typecheck has its
  152 known errors (cli 13, promo 121, promo-i18n 18). GROWTH.md says where Stop now holds.
- E2E: the 16 Growth and SEO specs on desktop-chromium, one spec per run under the memory
  guard: 200 passed, 1 failed, 5 skipped. The failure was in growth-competitors' 3D phones test,
  before Growth opens: the start dialog was still up 30 s after the template click (the same
  helper did this once on 2026-11-26). Run alone right after, the spec passed (13 passed, 1
  skipped), so 201 pass: 190 in the eleventh audit, plus the 11 new.
- Still not explained: the first audit's discovery error.

## Thirteenth audit, fixed on 2026-12-09

Four findings. Logs are in the session scratchpad (`audit13-logs/`, listed in its `INDEX.md`). The
auditor's header-handoff probe (simulated IPC) confirmed the twelfth audit's httpBridge.ts fix:
the old bridge waited for the body after Stop, the new one lets it go unread. Each finding was
run live in the desktop test copy on the code before the fix (the 8 changed source files swapped
back, checked by digest), then on the fix. Every probe that could write first copied every row of
the Growth database and both settings and put them back; 9 of 10 restores came out exact, and the
tenth differs only by 2 keyword days and their 2 search rows that the app's own Keywords pass
wrote during it. Mutations: 22 of 22 caught (6 by unit tests, 16 by e2e tests), each at the
assertion it was written for, and every file put back byte for byte.

- **Competitor reviews could hide a gap after a Stop** (publicReviews.ts). A read stopped on page
  2 kept page 1. The next read met those reviews on its first page, called the set read and new,
  and the second page's reviews stayed missing. Reviews kept from a read that hadn't met the kept
  ones yet are now marked loose: they don't count as met, and a set with loose reviews is never
  new, so the next read starts at the newest page and reads on until it meets the reviews below
  the gap. Ludo King's US reviews, the kept set made to hold only page 3 (read 7 hours ago), read
  1 stopped on page 2: before, read 2 asked for page 1 only, marked the set read just now, and
  page 2's 50 reviews stayed missing (100 kept); after, read 2 asked for pages 1, 2 and 3 and
  filled them in (150 kept). Apple's feed answered 502 on page 1 for several minutes first, so the
  before run waited for it.
- **Ask AI could ask the browser for more after a Stop** (setup/assistant.ts, setup/browser.ts).
  Only the page reads gave way to Stop. A look at a control, a click, typing, a choice, a scroll
  and a pointer each waited for the page's answer (up to 10 s), and opening a page waited too;
  then the turn went on. Every call into the page in a turn now gives way to Stop, and so does
  the wait for a page to settle. A step that was stopped says Stopped, not that a sync was. A scripted turn
  picked in a list on App Store Connect's Users page, the look at the list held for 3 s, Stop
  during it: before, the turn ended 4,013 ms after Stop, once the look came back, and the option
  preview and a page read started after Stop; after, the turn ended 1 ms after Stop and nothing
  reached the browser after it.
- **Opening Growth or Today made a held refresh wait a second hour** (GrowthWorkspace.tsx,
  GrowthToday.tsx, userStops.ts). A refresh held for a Stop in another window counted as this
  window's attempt, so when the Stop's hour was up the app waited another hour. A held refresh is
  no attempt now, and the view and Today look again when the hour is up (`stopHeldUntil`).
  Ludo Wala with 6-hour-old numbers and a Stop stored 59 minutes earlier, Growth opened: before,
  the app was already marked tried 3 s before the hour was up, and no refresh came in the 45 s
  after; after, the refresh started 1.4 s after the hour (app view) and 1.1 s after (Today).
  Competitors, Keywords and Found for you note no attempt for a held run, and their passes run
  every 30 minutes, so they were not affected.
- **Google Play downloaded a kept ratings file again when a new month came out** (playSync.ts,
  keptParts.ts). A file the newest-ratings batch read before a Stop put its days into the history
  as it was read. When a newer month appeared before the next refresh, the file left the batch for
  the history pass, which downloaded it again. The history pass now uses the kept reading and
  drops it. Ludo Wala on Google Play, run 1 listing the files without December, October marked
  unread, the second file held, Stop; run 2 with December back: before, October's overview was
  downloaded again and its kept reading stayed; after, it was not, and the reading was dropped.
- Tests: 1,429 unit tests pass (1,419 before, 10 new); 5 new e2e tests; the typecheck has its
  152 known errors (cli 13, promo 121, promo-i18n 18). GROWTH.md says where Stop now holds in Ask
  AI, that Growth refreshes on its own when a Stop's hour is up, and that competitor reviews fill
  in a gap.
- E2E: the 16 Growth and SEO specs on desktop-chromium, one spec per run under the memory
  guard: 206 passed, 5 skipped, none failed (201 in the twelfth audit, plus the 5 new).
- Still not explained: the first audit's discovery error.

## Fourteenth audit, fixed on 2026-12-09

Three findings, and a sweep that found a fourth. Logs are in the session scratchpad
(`audit14-logs/`, listed in its `INDEX.md`). The auditor confirmed the four thirteenth-audit
fixes. Each finding was run live in the desktop test copy on the code before the fix (the 6
changed source files swapped back, checked by digest), then on the fix. Every probe that could
write first copied every row of the Growth database and both settings and put them back: 11 of
11 restores came out exact. Mutations: 18 of 18 caught (8 by unit tests, 10 by e2e tests), each
at the assertion it was written for, and every file put back byte for byte.

- **Competitor reviews could still drop the mark of a gap** (publicReviews.ts). A read stopped
  at the depth the set already had: a set of one page read a week ago, or one whose read stopped
  on its second page, read only its first page again, called itself read and dropped the mark of
  the gap. A read with kept reviews to meet now goes on until it meets them, as deep as the feed
  goes, then stops at the pages wanted. Ludo King's US reviews, the kept set made to hold only
  page 3, as one page read a week ago, and the review summary's 4-page read stopped on page 2:
  before, reopening Competitor reviews asked for page 1 only, dropped the mark on the 50 loose
  reviews and dated the set now, and the next reopen asked for nothing, with page 2's 50 reviews
  missing (100 kept); after, the reopen asked for pages 1, 2 and 3 and filled them in (150 kept),
  and the next reopen asked for nothing.
- **Ask AI could still open the browser after Stop** (setup/browser.ts, setup/assistant.ts). The
  first open waits for the browser's events to be set up with Rust, and an open stopped during
  that wait went out once it was over. The browser now gets the Stop: a page asked for before a
  Stop is not sent after it, for an open and for a change of page. A scripted turn opening App
  Store Connect's Users page, the answer of the event setup held for 3 s, Stop during it: before,
  the chat said Stopped 1 ms after Stop, but the open went out 3,001 ms later and the browser
  came up; after, the turn ended 1 ms after Stop, nothing reached the browser after it, and the
  browser stayed closed.
- **A refresh could wait past the end of a Stop's hour** (autoSync.ts, GrowthWorkspace.tsx,
  GrowthToday.tsx). The app view looked again only at a refresh that was due or held, so after a
  Stop in the same window, which counts as a try, nothing looked when the hour was up. Today
  dropped its look at the end of the hour when another app was refreshing then. Both now look
  again at the moment a refresh comes due (`autoSyncDueAt`, `waitUntil`), and Today also looks
  again when a refresh ends. Every refresh that starts now counts as a try, the user's own too:
  Today looks again the moment a refresh ends, before it has read the new numbers, and the app
  the user had just refreshed looked due again then. So a refresh of the user's own that fails
  also waits an hour before Growth tries it again on its own. Ludo Wala with 7-hour-old numbers,
  Growth opened on Overview, its refresh held and stopped in the same window, the hour cut to
  45 s by moving this window's notes back, the user in the editor and back: before, no refresh
  in the 45 s after the hour; after, the refresh started 1.6 s after it. Today, with the other
  App Store app still refreshing when a Stop's hour ended: before, nothing started for Ludo Wala
  in the 45 s after the other refresh ended; after, its refresh started in the same 250 ms check
  that saw the other one end.
- **The sweep: your own App Store reviews stopped at 25 pages on a refresh too** (sync.ts). A
  refresh reads back to two weeks before the newest stored review, but stopped at 25 pages (5,000
  reviews), called the read done, and left the reviews under those pages unread for good. A
  refresh now reads until it gets there (at most 500 pages, in case Apple's pages never end);
  only a first read stops at 25 pages. Not run live: no app of this account has that many
  reviews. Checked and left alone: the text-reading and App Store page commands (the Stop check
  and the send happen in the same task, so a Stop can't come between them), Google Play reviews
  and popularity (no page limit of this kind), and the hour holds of Competitors, Keywords and
  Found for you (they end at the next 30-minute pass, as GROWTH.md says).
- Tests: 1,433 unit tests pass (1,429 before, 4 new); 7 new e2e tests; the typecheck has its 152
  known errors (cli 13, promo 121, promo-i18n 18). A unit test that holds a native call now lets
  it go in `finally`, so a failure no longer hangs the tests after it. The reviews e2e data has a
  fourth page, so a Refresh that reads past the pages wanted fails. GROWTH.md says that a page
  Ask AI was about to open doesn't open after Stop, when a refresh starts after a Stop's hour,
  that a failed refresh waits an hour too, how far a refresh reads your App Store reviews, and
  that competitor reviews read on until they reach the reviews read before.
- E2E: the 16 Growth and SEO specs on desktop-chromium, one spec file per run under the memory
  guard: 213 passed, 5 skipped, none failed (206 in the thirteenth audit, plus the 7 new). The
  guard stopped growth-sync three times on swap growth, while other projects' servers, a Gradle
  daemon and a Simulator ran on the Mac, each time with no failure before the stop. Its 28 tests
  passed in five shorter runs picked by test line. Its tests ran evenly 5 to 8 s slower each
  than in the thirteenth audit, and no fake review feed pages forever, so the sweep's 500-page
  cap played no part.
- Live notes: the memory watchdog stopped the test copy once (24% free while another session's
  iOS Simulator started). That probe was restored from the backup's file copy and run again. The
  database ended as the first backup had it, except `charts:state.checkedAt` (the app's own chart
  check) and values JSON can't carry in the rows restored from the file (a review without a reply
  had `response: undefined`, now absent).
- Still not explained: the first audit's discovery error.

## Who owns which files

Helpers work in this same worktree on their own files. Touch a file you don't own only
when this table says so, and keep the edit small. No Dexie version bump: new data goes in
`meta` rows (rule 58k, the e2e helper's version 30) or in fields of existing rows.
No one edits `docs/GROWTH.md`, `.agents/AGENTS.md` or `agentTools.ts`: write the user
guide text and the rule text you would add into `.agents/aso/<stream>.md`, and the
integration step merges them.

| Stream | Owns | Builds |
| --- | --- | --- |
| **K** (main session) | keywords.ts, keywordWatch.ts, keywordIdeas.ts, popularity.ts, popularityWatch.ts, GrowthKeywords.tsx, GrowthPopularity.tsx, useKeywords.ts, useKeywordWatch.ts, playReports.ts, playSync.ts; new playSearch.ts, storeSuggest.ts, keywordScores.ts, keywordInspect.ts and their screens | Google Play ranks, store suggestions, estimated popularity, difficulty, opportunity, keyword types, visibility and share of voice, volatility, the keyword look-up (top 50, suggestions, scores, change since last run), Play installs per search term, "why they rank above you", caption words beside coverage; mounting stream D's screens; the final integration (nav, agent tools, docs, rules, e2e, live check) |
| **C** competitors | rivals.ts, rivalWatch.ts, playPage.ts, useRivals.ts, useRivalWatch.ts, GrowthCompetitors.tsx, GrowthRivalReviews.tsx; new appStorePage.ts, the OCR Rust module and its registration in lib.rs, capabilities, the e2e Tauri runtime's answers for new commands | App Store page reading (own app and followed apps), new change kinds (subtitle, description, in-app events, featured stories, Editors' Choice, caption text; on Play the short and long description), "You Might Also Like" presence, caption text under each screenshot (OCR on desktop), and the read functions stream K needs (below) |
| **M** measuring | charts.ts and chartWatch.ts (new), GrowthTopCharts.tsx (new), featuring.ts (new), GrowthListing.tsx (the featuring card only), analyticsReport.ts and sync.ts (the per-page split), GrowthOverview.tsx, GrowthRatings.tsx, ratings goal code; one NAV entry and one render line in GrowthWorkspace.tsx; one `useChartWatch` line in OpenScreenshotGeneratorLayout.tsx | Top charts (both stores, any country and category, movement since the last capture, follow a category) and the user's daily category rank; featuring readiness (nominations, in-app events from App Store Connect, promotional text, rating, update recency, languages, screenshots); Get tap rate per custom product page; ratings goal |
| **D** discovery | new keywordDiscovery.ts, seasonal.ts, reviewPhrases.ts, keywordGaps.ts, rankImpact.ts and screens GrowthKeywordDiscovery.tsx, GrowthKeywordGaps.tsx, GrowthRankImpact.tsx | Weekly discovery of phrases the app already ranks for (combinations of listing words, review phrases, competitor names, store suggestions), seasonal ideas, review-mined ideas, gap analysis against followed apps, rank impact of each listing change at 7, 14 and 28 days. Takes the search as a parameter so it works for both stores once K wires Google Play in; exports components with plain props that K mounts in GrowthKeywords.tsx |

## Contracts between streams

- C exports from rivalWatch.ts (or a new file it owns):
  `readStorePageText(appId: string, country: string): Promise<StorePageText | null>` where
  `StorePageText = { title: string; subtitle: string; shortDescription: string; description: string; at: number }`
  (App Store: subtitle filled, shortDescription empty; Play: subtitle empty), for the user's
  app and every followed app, and
  `readCaptions(appId: string, country: string): Promise<Array<{ url: string; text: string }> | null>`.
- K exports from keywords.ts: `coverageOf` (exists), and from keywordWatch.ts
  `searchFor(store, term, country, signal)` returning a `KeywordSearch` whose ids are App
  Store ids or `play:<package>` ids. D uses it once it lands; until then D takes a
  `search` function parameter.
- K exports from keywordScores.ts `popularityFor(…)` (popularity.ts already has a `popularityOf`) with `{ value, source: 'apple-ads' | 'estimate', confidence }`; D and M read it, never compute their own.

## Rules every stream keeps

- AGENTS.md rules 48 to 58q stand except where this plan replaces them. In particular:
  growth shows real apps only (51), screens draw empty with a `Gated` reason in the web build
  when a source is desktop only, the AI never writes a number (58i, 58n), work that must
  outlive a section change lives outside the screen (54), and every pace and lock pattern of
  keywordWatch.ts and rivalWatch.ts (one check per browser, Web Locks, failures in a row).
- Pace every store host: `lookupTurn` (itunes.apple.com, 20 a minute shared), `playTurn`
  (play.google.com, 2 s), and a new turn of the same shape for apps.apple.com and for
  search.itunes.apple.com.
- A parser that cannot find what it reads throws a named "unreadable" error (as
  `PlayPageUnreadable` does) and the screen says so, rather than showing empty data as real.
- Words: load the `ui-text` skill before any string a user reads, run `copy.mjs check` on
  the diff, and run every comment past the `humanizer` skill. Scores are estimates and the
  screens say what they are built from.
- Tests: unit tests in `tests/unit/` (node runner, `npm run test:unit -- <name>`), new e2e
  specs only in new files, run with `--workers=1` against your own dev server:
  `npx next dev -p <port>` in this worktree (K 9120, C 9121, M 9122, D 9123) and
  `E2E_BASE_URL=http://localhost:<port> E2E_NO_SERVER=1 npx playwright test <spec> --project=web`
  (or `--project=desktop`). Port 9002 is the user's own server: never touch it. Check
  `memory_pressure` before starting a server, and kill every process you started when done.
- `npm run typecheck`: the baseline has errors only under cli/, promo/ and promo-i18n/.
  Any error under src/ or tests/ is new.
- Commit nothing. The user commits.
