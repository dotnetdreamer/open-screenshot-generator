# Stream C: competitors (notes for the integration step)

Built in `feat/aso` (uncommitted). What to merge into docs/GROWTH.md and
.agents/AGENTS.md, and what stream K reads.

## For docs/GROWTH.md, under "## Competitors"

Add after the paragraph that starts **What changed.**:

**What the App Store page shows.** In the desktop app, Growth also opens the App Store's web page of your app and of each App Store app you follow. The page shows what Apple's lookup leaves out: the subtitle, the **Editors' Choice** badge, the app's place in its category's chart (such as **#18 in Family**), the stories on the App Store that feature the app, and its in-app events. Each app shows its subtitle under its name, and its badges under its rating. Growth reads each page in the first country of your list once a day, and in the countries you track on **Keywords** once a week. Each page is about 0.8 MB, so Growth reads at most 40 pages in one check, and the rest in the next check.

A new subtitle, a new in-app event, an event that ended, a new story about the app and the Editors' Choice badge coming or going show under **What changed**. A new description shows there too, on the App Store and on Google Play, and on Google Play a new short description. Click **Show before and after** to see the old and the new text.

**Pages that recommend your app.** Under **You Might Also Like**, each App Store page lists up to 10 other apps. On the right, Growth says on how many of the pages of the apps you follow the App Store lists your app, at which place, and since when. **Not listed** says when the page listed your app last. Growth reads the pages in the first country of your list, so the counts are about the apps you follow and that country, never the whole App Store.

**The words on screenshots.** On a Mac, the desktop app reads the big words on each screenshot, the caption, with the Mac's own text recognition, and shows them under the screenshot. Growth reads the screenshots of the first country of your list. Nothing but the screenshots themselves is downloaded, and nothing leaves your computer. When an app you follow puts up new screenshots with other words, **What changed** says so, and **Show the words before and after** lists the words of each screenshot. Growth keeps only big text: the words inside the phone's screen are left out. Event art or a logo drawn as large as a caption can be read as one. Apple has not said that it searches the words on screenshots, so Keywords shows them beside your store page, never as part of it.

In the web version, and on Windows and Linux, Competitors reads no App Store pages and no words on screenshots, and says so.

Add to "## Your data", after the paragraph about Competitors:

In the desktop app, Competitors also opens the App Store's web page of your App Store app and of each App Store app you follow, the page anyone sees in a web browser, in the first country of your list and in the countries you track on Keywords. On a Mac it reads the words on the screenshots with the Mac's own text recognition, on your computer.

## For .agents/AGENTS.md

Replace rule 58h's sentence about apps.apple.com ("The App Store web page has the stars ... nothing should try to get past that refusal.") with:

> The App Store web page (`apps.apple.com/<cc>/app/id<id>`, [appStorePage.ts](../src/lib/growth/appStorePage.ts)) is read in the desktop app for what the lookup leaves out (rule 58r); it has the stars too (`$kind` "Ratings", `ratingCounts` five first), which nothing reads yet. In November 2026 the desktop app's HTTP plugin got 403 for app pages; on 2026-12-04 curl and plain reqwest (rustls and native-tls) got 200, and the real desktop app was not tried again. A 403 is `AppStorePageRefused`: the check stops asking for pages and the screen says the App Store refused, never retried around.

New rule 58r, after 58h:

> 58r. Competitors reads the App Store web page of the user's App Store app and each followed one in the desktop app only (no CORS header), after the lookups of a check, so a refusal or a slow page never holds back screenshots and prices (`readPages` in rivalWatch.ts). The page's data is the JSON in `<script id="serialized-server-data">` (measured on 2026-12-04, the shapes are in the file header); a page with no app lockup, no name, another app or another storefront is `AppStorePageUnreadable`, and a 404 is "not sold there". Due pages (`pagesDue` in [rivalPages.ts](../src/lib/growth/rivalPages.ts)): the list's first country once a day (`PAGE_HOME_EVERY_MS`, 20 hours, for checks 12 hours apart), the countries of the same owner's Keywords list once a week, `PAGES_PER_CHECK` (40) at most, oldest first, two seconds apart (`appStorePageTurn`). The Keywords countries are read from the `keywords:list:<owner>` meta row itself, since keywordWatch.ts imports rivalWatch.ts. A page is kept per app and country (`rivals:page:<appId>`, with `askedAt`, written only when the page answered, so a failure asks again at the next check), and the first reading only sets what later ones compare with (`diffAppStorePage`): subtitle, `event-started`, `event-ended`, `featured` (a story that starts featuring the app; one leaving the page is not news) and `editors-choice` (never against a page with no badge ribbon, `editorsChoice: null`). Descriptions are compared from the lookup (App Store) and the page (Google Play) in `diffStorefront`, only between two answers that both carried the text, with spaces evened out (`sameText`); an answer without it keeps the last one. The user's app under You Might Also Like (`rivals:shelf:<ownId>`, `nextPresence`) is read on each followed App Store app's page in the list's first country; a reading in another country starts the record again, and "not listed" keeps the day it was last listed. Page trouble (`RivalList.pageTrouble`) is cleared only by a check of every App Store app that got every page.

New rule 58s:

> 58s. The caption text on screenshots is read on a Mac in the desktop app only, by Vision's `VNRecognizeTextRequest` at its accurate level ([ocr.rs](../src-tauri/src/ocr.rs), `abs_ocr_available`, `abs_ocr_text`: raw RGBA in the body with its size and up to four language tags in headers, like cutout.rs; boxes come back from the top left). Windows and Linux answer false. Which lines are a caption is the page's call (`captionLines` in [captions.ts](../src/lib/growth/captions.ts)), from what Vision read on ten real screenshots on 2026-12-04: at least 3% of the picture's height, confidence 0.8 or more, the tallest line as the anchor, lines near its height in blocks, and another block only when centred and in the top or bottom band. A change to that rule raises `CAPTION_READER_VERSION`, so every picture is read again. Captions are kept per app and picture (`rivals:captions:<appId>`, by `assetKey`), for the list's first country, the user's app first, `CAPTIONS_PER_CHECK` (60) at most; a set is compared only once every picture of it is read, and the same words in another order are no change (`captionSetChange`). Apple has not confirmed it searches screenshot text, so nothing counts caption words as store page coverage.

## For stream K (Keywords)

From [rivalWatch.ts](../../src/lib/growth/rivalWatch.ts), as the plan's contract says:

- `readStorePageText(appId, country): Promise<StorePageText | null>` with
  `StorePageText = { title, subtitle, shortDescription, description, at }` (in
  rivalPages.ts). App Store: null until the app's web page was read in that
  country (the subtitle is only on the page); the description is the lookup's
  when it carried one. Google Play: from the page the check reads, every
  country of the list. Works for the user's app and every followed app.
- `readCaptions(appId, country): Promise<Array<{ url: string; text: string }> | null>`:
  each screenshot of that country's iPhone (or Google Play) set that has been
  read, in store order, `text` its caption as one line ('' for a picture with
  none). Null when no picture of that set was read. Captions are read in the
  list's first country, but a picture shown in another country under the same
  address (`assetKey`) counts there too.
- Pages are read in the Keywords countries weekly only when the owner's
  Keywords list names them (`keywords:list:<owner>` meta). Nothing to wire.

## Tests

- `tests/unit/growthCompetitorPages.test.ts`: 10 tests (fixtures in
  `tests/unit/fixtures/appStorePages/`, cut from the real pages of 2026-12-04).
- `tests/e2e/specs/growth-competitor-pages.spec.ts`: 3 desktop tests, 1 web test.
- Rust: `cargo test --lib ocr` (4 tests; set `OSG_OCR_FIXTURE` to a
  `<name>_<w>x<h>.rgba` file with a `.txt` word beside it to read a real
  screenshot).
