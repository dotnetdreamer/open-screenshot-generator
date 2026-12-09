# Matching designs with EmbeddingGemma 2: decisions and evidence

Quick start's matching by meaning, on by default ([TEMPLATE-MATCHING.md](TEMPLATE-MATCHING.md) is the guide for users). This file records why it is built the way it is, how its settings were chosen, what was measured, and what has not been checked yet. Everything here was measured in November 2026 on one Windows 11 laptop (Intel Core i7-13620H, Intel UHD Graphics gen-12lp, 64 GB), in Chrome 158 headless unless it says otherwise.

## Where the code is

| What | File |
| --- | --- |
| The model's files, pinned by commit and SHA-256 | [semanticModel.ts](../src/lib/intake/semanticModel.ts) |
| Template descriptions, the vector bank and its checks, fusion | [templateSemantics.ts](../src/lib/intake/templateSemantics.ts) |
| On or off, the download schedule, the worker's life, requests | [semanticMatching.ts](../src/lib/intake/semanticMatching.ts) |
| The files on the device (own IndexedDB database, 8 MB pieces) | [semanticStore.ts](../src/lib/intake/semanticStore.ts) |
| The worker (download, then the runtime on demand) | [worker/semanticMatchingWorker.ts](../src/lib/intake/worker/semanticMatchingWorker.ts) |
| The runtime: tokenizer, image processing, the two ONNX sessions | [worker/semanticRuntime.ts](../src/lib/intake/worker/semanticRuntime.ts) |
| The row in Quick start, and the Settings rows (the only switch) | [MatchingControl.tsx](../src/components/open-screenshot-generator/start/quickstart/MatchingControl.tsx), `MatchingSection` in [SettingsDialog.tsx](../src/components/open-screenshot-generator/SettingsDialog.tsx) |
| Builds the worker and runtime into `public/template-matching/` | [scripts/build-template-matching.mjs](../scripts/build-template-matching.mjs) |
| Writes the vector bank | [scripts/gen-template-embeddings.mjs](../scripts/gen-template-embeddings.mjs), output [public/data/ai/template-embeddings.json](../public/data/ai/template-embeddings.json) |
| Tests | [templateSemantics.test.ts](../tests/unit/templateSemantics.test.ts), [semanticMatching.test.ts](../tests/unit/semanticMatching.test.ts), [template-matching.spec.ts](../tests/e2e/specs/template-matching.spec.ts) |

## Decisions

**The model and its files.** `onnx-community/embeddinggemma-2-ONNX` at commit daa72c51, 4-bit (`q4`), text model and vision encoder only: `tokenizer.json`, `tokenizer_config.json`, `onnx/model_q4.onnx(_data)`, `onnx/vision_encoder_q4.onnx(_data)`, 315,808,747 bytes (301 MB as the app shows sizes). Nothing else is fetched: no audio encoder, no `config.json`. The few numbers the runtime needs from the configs (16 pixel patches pooled 3 by 3, a hidden width of 512, the image tokens in `tokenizer_config.json`) are written into the runtime, which the pinned commit keeps true.

**WebGPU only.** The 4-bit text model reads its word table with `GatherBlockQuantized`, which onnxruntime-web's WebAssembly backend does not have, in 1.31.1 and in the 1.31.0 build Transformers.js 4.3.2 pins. A CPU fallback would need another export and another download, so a computer without WebGPU keeps ordinary matching.

**No Transformers.js.** The runtime is `@huggingface/tokenizers` 0.2.0 (the tokenizer Transformers.js 4 uses, 361 KB, no dependencies) plus the onnxruntime-web 1.31.1 the background remover already ships, with EmbeddingGemma2Processor and the model's forward pass written out in `semanticRuntime.ts`. As a dependency, Transformers.js 4.3.2 would have installed `onnxruntime-node` (301 MB unpacked, with an install script) and a second `sharp` for every developer and CI run, a second onnxruntime-web build (a dev build, with its own 27 MB WebAssembly), and it points that WebAssembly at a CDN by default. The port matches it: on the model card's own examples the text scores are identical to three decimals (0.684, 0.854, 0.752, 0.783 at 768 dimensions, 0.706, 0.871, 0.775, 0.807 at 256) and the image scores are within 0.002 (0.741, 0.460, 0.508 against 0.740, 0.462, 0.508). Images are resized with Pillow's antialiased bicubic in plain JavaScript, so every browser gives the same pixels, which a canvas resize does not.

**The worker's two files.** `template-matching-worker.js` (11.4 KB) downloads and stores; `template-matching-runtime.js` (166 KB) holds onnxruntime and the tokenizer and is loaded only for the first match. The build fails if the worker ever bundles either. The runtime uses `public/cutout/ort/`, the background remover's copy of the same onnxruntime WebAssembly, so the desktop app carries one copy. The static export's Next chunks contain none of it (checked with grep on `out/_next`).

**Screenshots are read at 70 soft tokens.** The vision encoder's own default is 280. On the evaluation cases 70 matched as well as 140 and 280, and it is the only one that meets the budget of three screenshots in 3 seconds on this GPU:

| Budget (tokens used) | One screenshot | Three, one at a time | Three in one batch | GPU shared memory, one at a time / batch |
| --- | --- | --- | --- | --- |
| 280 (253) | 3.35 s | 10.5 to 11.2 s | 10.3 s | 778 / 1,614 MB |
| 140 (128) | 1.45 s | 4.4 to 4.6 s | 4.6 s | 623 / 1,007 MB |
| 70 (55) | 0.87 s | 2.6 s | 2.8 s | 537 / 712 MB |

Screenshots go one at a time: no slower than a batch, and the GPU peak is much lower. At most three are read (first, middle, last).

**What a screenshot is compared with.** Each template's text vector, never its preview picture. Screenshot against preview scored 20 to 22 suitable designs in the top three on the cases used to choose, against 30 for screenshot against description: the preview's demo app counts for more than the design around it. So the bank holds text vectors only and the generator needs no vision encoder.

**The text a template is embedded as.** `title: <name> | text: <description> <facts>`, where the facts are read off the artboards (surface, artboard count and shape, frames and devices, light or dark). Name plus description plus facts placed 42 suitable designs in the top three on the cases used to choose, against 40 for name plus description and 43 (with a loss) for the description alone. All 768 dimensions: the first 256 placed 32.

**Fusion.** `rankTemplates` is untouched. `fuseSemantic` adds a bonus to its score and sorts again with its tie-breaks: up to 60 points from a typed search (what `rankTemplates` gives words it finds) and up to 45 from the screenshots (what a perfect fit gets). Each similarity counts by how far it is above the average of the candidates for that request, from nothing at 0.01 above to everything at 0.05 above, so a request that matches nothing in particular earns nearly nothing. No bonus goes to a design for another kind of device, to a Play feature graphic nobody asked for, or to a design with fewer frames than there are screenshots. Without the last of those, two designs that drop screenshots reached the top three on the evaluation cases. The bonus is capped, so the template a request names and its closest neighbours get the same points and the plain score orders them.

**A search that names a design keeps it in front.** A search names a design when it spells out the whole name, in any order ("Endless Podcasts", "trading app"); failing that, when it holds the first word of a design's name and no other design uses that word in its name or description ("Postbox", or "Endless" for both Endless designs). Such a design never ends lower than the plain score put it: if the fused order would move it down, it goes back to its plain place, and no higher, since a first version that moved it to the front put a Mac design first for iPhone screenshots that the plain score had ranked below the top five. The rest is fused as above. Without that rule, with the real model and the shipped bank, searching each of the 129 names in full moved the named design down in 28 searches and out of first place in 2 ("Inkpress Writer" to ninth, "Wallet Your App" to seventh), "Postbox" moved Postbox Mail from first to eleventh, and with the evaluation's screenshots added the named design lost first place in 365 of the 2,467 searches where the plain score had it first. With the rule: none in each case. Words for a kind of app ("wallet", "food", "podcasts", "fitness") name nothing, because other designs use them; "trading" names Trading App because no other design mentions trading. No evaluation case's search names a design, so the evaluation below is unchanged.

**The bank.** One 768 dimension vector per template, as signed bytes with a scale, base64: 142 KB. Each entry carries a hash of the exact text it was made from. Any template being ranked whose text changed, or that is not in the bank, turns matching off with a note, because an old vector on a changed template ranks it on what it used to say. `templateSemantics.test.ts` fails when the shipped bank no longer fits the catalog, so a template change that forgets `npm run gen:template-embeddings` is caught by the unit tests. The bank's vectors match the evaluation's at cosine 0.99979 to 0.99985 (the difference is the byte encoding).

**Chromium only.** Loading the model adds 600 to 900 MB to the page's process in Chromium for a moment (the tokenizer alone is about 350 MB while it is built and 122 MB after; it has 262,144 tokens and 514,906 merges), and the Mac app's web view was killed at about 500 MB more than usual once (issue #19), by the system's own memory pressure.

Measured 2 December 2026 in Playwright's WebKit 26.5 (the WebKit of Safari 26) on an Apple silicon Mac, with the app's own worker and the pinned files: the 134 template vectors came out at cosine 0.9998 or more to the shipped ones Chrome made (int8, so that is their rounding), the same nearest template for 133 of 134, and a screenshot's vector at cosine 1.0000 to Chrome's. The page's footprint (`ri_phys_footprint`, sampled every 50 ms) peaked at about 1.5 GB loading the model and 2.0 to 2.5 GB reading the first screenshot (the vision encoder loads then), and dropped to about 20 MB once the worker ended, which the app does when Quick start closes or the page goes to the background. WebKit ends a page only past 7 GB plus 1 GB a page while it's in front, or 3 GB plus 1 GB a page behind other windows (`thresholdForMemoryKill` in WTF's MemoryPressureHandler.cpp). A search took about 0.2 s and a screenshot 2 to 3.5 s; Chrome 142 took 1.7 s a screenshot, and 5.7 s against WebKit's 34 s for all 134 templates at once, which the app never does. graphOptimizationLevel 'basic', 'disabled' or no CPU arena didn't lower the screenshot peak.

The same day in the Mac app itself (a test copy of this build, its window behind a locked screen, so WebKit counted the page as inactive and slowed it down a lot): the model downloaded from Hugging Face in 29 s, the template vectors came out at cosine 0.9998 to Chrome's and a screenshot's at 1.0000, and the footprint peaked at 1.5 GB loading and 1.9 to 2.8 GB on the first screenshot. In two of three runs it fell to 235 to 549 MB within two minutes of the worker ending. In the first run, the page's first download and a 342 s load, it kept growing after the worker ended until WebKit killed it at 4,116 MB, its limit for a page behind other windows being 4,096 MB (WebKit's own log: "Unable to shrink memory footprint of process (4118 MB) below the kill thresold (4096 MB). Killed"). The background remover did worse in that state: one cut with its downloaded model took the page to 8,556 MB before WebKit killed it.

So Safari and the Mac app ran it for a day (a `macWebKit` check in `engineMeasured`), until the Mac app was measured with its window in front (3 December 2026, macOS 26.6, WebKit 21624.4.5.11.5, the window on a display of its own so nothing covered it). Quick start matched in 11 s with the page at 3.4 GB, and then the page kept growing, about 90 MB/s with Quick start open and nothing running, and on after Quick start closed and its worker ended: WebKit ended it at 8,500 MB ("kill thresold (8192 MB)"). A second run stopped growing at 7.46 GB and never came down. The background remover's downloaded model did the same, faster: one cut took the page from 267 MB to 7.3 GB in 19 s.

The cause, from macOS's `sample` of the page's process: WebKit's optimizing WebAssembly compiler. Every sample of one `Wasm Worklist Helper Thread` (three of them during a cut) was in `JSC::Wasm::OMGPlan::work`, in the register allocator (`B3::Air::Greedy::GreedyAllocator::allocateRegisters`), at full speed for minutes, after the worker had ended too. WebKit's own log at the kill: 6,702 MB of bmalloc (the compiler's memory), most of it compressed, against a JavaScript heap of 51 MB. It starts with the first inference: loading the model alone settled at about 1 GB. A WebGPU device in a worker with nothing else, even writing and reading back 64 MB, didn't grow the page at all. onnxruntime-web 1.31.1's WebAssembly has functions of 1.5 and 1.3 MB (asyncify), 1.0 MB (jspi, which WebKit can't run: no `WebAssembly.Suspending`) and 0.9 MB (the plain CPU build), and nothing in a page can turn the optimizing compiler off. Playwright's WebKit 26.5 above never showed it.

So the model is Chromium only again: Safari, the Mac app, iPads, Firefox and WebKitGTK say "The model isn't available in this browser yet", and `osg.template-matching.any-engine` set to `1` in localStorage lets it run anyway, for a measurement. The background remover doesn't run its model in Apple's WebKit either (`onnxRunsHere` in onnxEngine.ts).

**On by default (30 Nov 2026).** The first build was off until the user turned it on, with a switch in Quick start, and asked again when the files changed. After trying it in the desktop app the owner made it on by default: Quick start has no switch, the model downloads in the background (at first the first time Quick start was open, then, at the owner's next request, from the moment the app opens), and the row where the switch was shows the download's progress (with Pause) and then the state. The row is left out while there is nothing to say: turned off, still checking the device, or a browser or GPU that can't run the model, which keeps size and colour matching as before. Design data that no longer fits the catalog is still said, since matching is on and stopped. The switch lives in Settings only, and Remove there turns matching off too, or the model would download again. An update that changes the files downloads them like the first time. The e2e fixture turns matching off for every spec but the matching ones, with the Settings switch's own key, or every Quick start test would start the download. On the web this means a visitor in Chrome or Edge downloads 301 MB from Hugging Face once the editor has opened, whether or not they use Quick start, with Data Saver still respected.

**Three designs across.** The same trial showed the results two to a row. The cards were sized for three across a 1400px dialog, and in the desktop app's own 1440px window the deck is about 1310px wide, a few pixels short. Quick start now measures the deck and `deckScale` draws the boards up to a quarter smaller to keep three across (the gaps and padding keep their size, and a card shows as many boards as before), dropping to two only below that ([deckLayout.test.ts](../tests/unit/deckLayout.test.ts)).

**When things happen.** Off means nothing: no worker, no fetch, no IndexedDB opened (unit test and e2e test). On, the model downloads from the moment the app opens (the owner's follow-up the same day, so nobody waits for it in Quick start): the editor's layout reports the app open once its designs have loaded, with their bank hashes (`setMatchingApp`, `matchingCatalogOf`), and the bank is checked against them before anything downloads, as before. Turning it on in Settings starts the same check a moment after the click; turning it off ends the worker and its download, and ends the check too if it is still waiting on the design data, the look at the files or the GPU, so nothing after that wait runs. `osg.template-matching.stored` marks that a download started here, so Settings still finds the files to remove once matching is off without opening the database for anyone who never downloaded. A look at what is stored never creates the database: opening one creates it, so the look asks for no version and stops the upgrade a missing database would need (`existingDb`).

The question to the GPU and every request to the model (loading it, a search, a screenshot) wait for the same moment: the page visible, no files being read and no project built, 1.5 s after the last click, key or mouse wheel anywhere on the page, then the browser's next idle moment; the GPU question needs the app open, the model needs Quick start on screen. A request to the model still running when the page goes to the background stops there: the worker ends, the only way to stop onnxruntime in the middle of loading the model or reading a screenshot, which also frees the model's memory, and the request runs again, the model's load included, once the page is back in front. An answer the ended worker would have given never arrives, so the designs never move while the page is hidden. Files being read and input in Quick start only delay the next request; one already running finishes. The download itself runs wherever the user is in the app, minimized too, because it is a worker's network and disk and the point is to have it done before Quick start. Only Quick start holds it still: while Quick start reads files or builds a project, and for a moment after input there, where the designs are drawn live (holding it on every click in the editor would stop it all through an editing session). A held download is held rather than ended: the store stops reading the response, so the transfer stops once the browser's buffer is full, and it carries on over the same connection. A hold longer than 20 s lets the connection go and asks for the rest from the last whole 8 MB piece, which costs no download attempt. The app closing, going offline, Data Saver or Pause end the download instead; it carries on from the last whole piece next time. One window downloads at a time (a Web Lock). The worker ends once neither a download nor Quick start needs it, or when the page goes to the background with the model in it, loaded or in the middle of a request, which frees the model's memory, and the next match loads it again. Until 3 December 2026 a loaded model waiting for the next match stayed while the page was hidden, where WebKit holds a page to its lower limit (an audit found it). The model loads for the first match only, never because a download finished.

**Checks before and after a download.** The shipped vectors are checked against the catalog before anything downloads, so a stale bank says so instead of fetching 301 MB it cannot use. The bank is fetched fresh when the server answers and from the browser's stored copy when it does not, so a session that starts offline keeps a bank it already has; one that cannot be read at all says so and is tried again when the browser is back online. Every stored model file is checked against its SHA-256 each time the model loads (the browser's own SHA-256, or the app's on a page without one): a piece that changed on the device without changing length is caught, the file is forgotten and downloaded again.

**Two things found by running it in the editor.**
- Progress was posted for every network chunk, and each message drew Quick start again with its live designs: frames took 135 ms instead of 17 for the whole download, and the download itself took 147 s from a local mirror. Posting progress at most every 300 ms, and keeping the progress out of the screen's own state (`MatchingControl` reads it), brought frames back to 17 ms and the download to 5 s.
- The first `navigator.gpu.requestAdapter()` of a browser session holds the browser's frames for about 1.7 s (measured on an empty page too; the second call takes no time). The page asks for an adapter only before a download, so nobody fetches 300 MB for a GPU that cannot run it. With the files already here it does not ask: loading the model asks anyway, and waits 1.5 s after the last click or key so the pause does not land in the middle of a drag.

## Fixed after an outside review

An outside review (30 November 2026) ran the real model in Chrome and Edge on Windows, including a static export under a sub-path, and held the release on four findings. All four were real:

- **The schedule.** Input only delayed a download that had not started; once running, it kept transferring while the user typed. A request to the model could start in a hidden page, and turning the switch on in Settings asked the GPU at once, with Quick start closed. Now every step waits for the same moment (see "When things happen"), input anywhere on the page holds a running download, and Settings only records the choice.
- **The order under the user.** One flag stood for both the pointer and the focus, so the pointer leaving the designs released the order while a card still had the keyboard focus. The deck was always the first 36, so showing a new order could push the picked design out, and its Use button with it. Now the pointer and the focus are tracked apart, and the picked design stays in the deck wherever the order puts it.
- **Failure and recovery.** When the model failed with a design picked, its last order stayed on screen with no way back, while the line said the designs were matched by size and colour. A stale bank was noticed only after the 301 MB download. A session that started offline treated a bank the browser had kept as stale. A stored file changed on the device without changing its length passed the read checks. Now a failure goes back to the plain order like any other change (offered while held, with a line that says so), the bank is checked before the download and read from the browser's copy when offline, "could not read" is told apart from "stale", and every file is checked against its SHA-256 when the model loads.
- **A search that names a design** could lose first place to a design whose name the model reads as close. See "A search that names a design keeps it in front".

Checking the fixes in the real editor found three more, now fixed too: a worker whose script could not load offline said "The model stopped working" and never tried again; a stored file found changed or missing never got the page to download it again (the runtime's error class was not the worker's, see below); and a first version of the named-design rule could lift a design the plain score ranked low to the front.

Each fix was checked against the behaviour it replaces. The old behaviour was put back, one at a time, in a private copy of the app, and the tests written for it were run against it: 18 in all, and every one failed on the finding's own effect. The failures were:

- a download that never held;
- a hold never sent while the page was hidden;
- a request made from Settings, and with the old check as well, the GPU asked from there;
- the GPU asked while hidden;
- a model request while hidden;
- a stored file read back with a changed byte;
- a third long hold that failed the download;
- a download that read on while held;
- the order applied under a focused card;
- the picked design missing after the new order;
- a failure kept on screen with no button;
- a download that started for a stale bank;
- a bank refused offline;
- an unreadable bank called stale;
- an offline worker failure called a stopped model;
- a named design moved down;
- a named design lifted to the front.

## Fixed after a second review

A second outside review (1 December 2026) found the download at the app's start working and named three gaps. All three were real, and looking for the same thing elsewhere found a fourth:

- **A request under way went on in the background.** A request to the model waited for the page to be in front before it started, but one already in the worker carried on once the page was hidden: a model load finished in the background, and a screenshot's answer reordered the designs there. Now the page going to the background ends the worker in the middle of a request (`interruptModel`; ending it is the only way to stop onnxruntime mid-load or mid-reading), and the request runs again, the model's load included, once the page is back (`modelStep`). Coming back costs that load again: 2.1 to 2.4 s on this laptop.
- **Turned off during the startup check, the check went on.** With the design data held and matching turned off, the check went on to look at the files once the data arrived, and that look created the model's database. Each wait in the check now ends it once matching is off or the app has closed.
- **A look at what is stored created the database** (the fourth, found while checking the second). Opening Settings with matching on, before any download, created an empty model database, and so did the startup check in a browser without WebGPU. In the review's own steps it was Settings, not the check, that created it first. A look no longer creates it (`existingDb`).
- **The line could name a button that was not there.** After the model failed with a design picked, the line said "Show the new order" whenever the model's order was in use. The button shows only when the plain order would change the deck, so a model order equal to the plain one gave the words and no button. The line now follows the button.

Each fix was checked against the behaviour it replaces, in a private copy of the app as before, one at a time, after the same tests had passed on the unchanged copy. Every one failed on the finding's own effect:

- hiding the page during a load or a reading: the worker was not ended (two unit tests), and the designs moved while the page was hidden (e2e);
- the stop without the request running again: both unit tests failed with "The page went to the background", and the e2e never got the model's order back;
- no stop after the design data: the files were looked at after matching was turned off (unit);
- a look that creates: a database after a look in the store's own test, after the check without WebGPU, and after turning off during the check (e2e);
- both halves of the second finding together: the unit test and the e2e;
- the line: "Show the new order" with no button (e2e).

The same steps in Chrome, with the real model from Hugging Face and a tab really in the background (Chrome started by hand; the page's workers, their messages and the designs' order recorded with the page's visibility):

| | Old behaviour | Now |
| --- | --- | --- |
| Hidden while the model loads (three screenshots) | The load went on and finished 3.7 s after the tab was hidden | The worker ended at once and nothing ran for 12 s. Back in front, a new worker loaded the model in 2.1 s, and the order was Hushwave Sleep, Breathora Breathing, Echoline Call Recorder 6 s later |
| Hidden while the last screenshot is read (one screenshot) | The answer came 1.5 s after the tab was hidden, and the designs reordered while it was hidden | The worker ended at once and the plain order stayed for 8 s. Back in front, the model's order 5.2 s later |
| Turned off in Settings while the design data was held | The model's database was there as soon as Settings opened, and still there after | No database, no question to the GPU, no request for the worker or the model |

The line with no button is checked by the e2e only, with the stand-in worker: the real model can't be made to give the plain order and then fail on cue.

The review's other points are decisions rather than defects. It would keep the web build off until the user turns it on; the owner made it on by default, and that stands. It notes that a changed set of model files downloads without asking, which follows from the same decision (see "When things happen"). The packaged Windows app is still untested (see "Not yet").

## The evaluation

47 cases written before any model output was seen, split before tuning into 21 to choose with and 26 held back. The screenshots are this repository's own template demo screens, used leave one out: a template's screens stand in for the user's app and that template is left out of every ranking. "Suitable" is a list per case of the templates whose description names the same kind of app. The cases cover typed searches (paraphrases, French, Spanish, German, Japanese, Portuguese), screenshots alone, both, screenshots contradicted by the search, screenshots resized off the store sizes, an Apple Watch set, a Mac set and an Android set, and a request for a feature graphic.

Suitable designs in the top three, summed over the cases. "Evaluation vectors" are the template vectors the evaluation made in floating point; "shipped bank" is the same with the vectors as the app ships them (signed bytes), which is what users get:

| | Baseline | Evaluation vectors | Shipped bank |
| --- | --- | --- | --- |
| Cases used to choose (21) | 16 | 40, better in 16, worse in 1 | 40, better in 17, worse in 1 |
| Held back (26) | 16 | 45, better in 21, worse in 4 | 46, better in 22, worse in 3 |
| Held back, a suitable design first | 6 | 17 | 16 |
| Held back, screenshots only (13) | 4 | 14, better in 9, worse in 4 | |
| Held back, designs in the top three that miss the device, drop screenshots or are an unasked banner | 0 | 0 | 0 |

Every typed search was better or the same. The four held back cases that got worse with the evaluation vectors are all screenshots alone (an eSIM app, an AI photo app, a sleep app and a tailoring app), where the screenshot signal read the app as something else; three of them had no suitable design in the top three with or without the model. The figures come from the app's own `fuseSemantic` on the baselines the app computed in the browser; an outside review reproduced 16 to 45 and, with the shipped bank, 16 to 46 and 6 to 16.

A blind reviewer (a separate model instance, given the request, the screenshots and the two top three lists as A and B in a random order, never told which was which) preferred the model's list in 22 held back cases and the baseline's in 2, with 2 ties.

Six of the 26 held back cases reuse screenshots of an app a development case also used: five the same files (H4-runzo, C3-calora-diet, C4-runzo-marathon, C5-kanapon-flashcards, M2-puzzlo-meditation) and one resized copies of them (R2-kassa-resized). Without those six the reviewer preferred the model's list in 16 of the 18 cases that were not ties.

What this does not show: 47 cases is a pilot, the screenshots are demo screens made for this catalog rather than users' own apps, and the reviewer is a model, not a person. The settings were chosen on the 21 and checked once on the 26. Quality on real apps is still open.

## Measured in the editor

The real model, the real editor, headless Chrome 158 with WebGPU, three 1206 by 2622 screenshots of a sleep app:

- Off: no request for the worker, the runtime, the vectors or the model.
- Download from Hugging Face: the six files and nothing else, 316 MB in 30 s on this connection, with frames at 17.2 ms p95 throughout. Hugging Face's CDN is uneven: the same 109 MB file came at 2.5 to 11.9 MB/s in back to back tests. From a local copy through the same store: 4.4 to 5 s.
- First match after the download (runtime, tokenizer, both sessions, three screenshots): 7 to 15 s over five runs. A new search after that: about 60 ms of model time.
- The baseline's top three for those screenshots: Parsnap Golf Scores, Dingly Reminders, Traceberry AR Drawing. With the model: Hushwave Sleep, Breathora Breathing, Echoline Call Recorder. With *méditation guidée* typed: the baseline's stayed the same, the model's became Hushwave Sleep, Breathora Breathing, Sereno Mind.
- Frames in the static export, p95: 17.2 ms with matching off, 17.2 during the download, 17.2 while matching, with no long tasks in either. Applying a new order redraws the deck once (a 186 ms frame), as typing a search does today.
- Memory: the renderer went from about 530 MB to 1,180 MB while the model loaded, the GPU process from about 600 to 1,500 MB, GPU shared memory from about 440 to 970 MB. Closing Quick start brought GPU shared memory back to its level before (890 to 240 MB in one run). Five rounds of switching off and on with a new search each time (a new worker and a new model load each round) showed no steady growth; the GPU process stays 400 to 600 MB above a session that never used the model, which is WebGPU's own.

After the review's fixes, the same editor and the real worker, with the files served from a local copy at a set speed:

- Typing during a download: the server sent about 4 MB every half second until 2.5 s after the first key (the browser and the system took about 19 MB into their buffers), then nothing until 1.5 s after the last key, then carried on over the same six connections, one per file, none resumed.
- Turned on in Settings with Quick start closed (in the first build, where it was off by default): no question to the GPU and no request in 6 s.
- A tab in the background (Chrome started by hand and driven without Playwright, which keeps the pages it drives "visible"): nothing was asked of the worker for 12 s; the model loaded 3.8 s after the tab came back, then read the three screenshots.
- A session that started offline: the bank came from the browser's copy and matching reached ready; the worker's own script could not load offline, which the line now says ("The model couldn't start while you're offline"), and the model started by itself back online.
- One byte of a stored piece changed: caught when the model loaded, that file alone downloaded again, then the match. This run found that the code for a missing file never reached the page, because the runtime is a bundle of its own whose `MissingFileError` the worker's `instanceof` did not know; errors now cross by name (`failureCode`).
- Searches for "Endless Podcasts" with the sleep screenshots kept Endless Podcasts first.

After moving the download to the app's start, with the real worker and the real files from Hugging Face:

- The web editor in Chrome (a fresh profile, Quick start never opened): the start window was on screen at 3.1 s, the bank was read at 4.1 s and the first Hugging Face request went at 6.3 s. Clicking and pressing keys in the editor for 5 s did not stop it (31 MB stored before, 143 MB after), and it was done at 30.5 s, 301 MB in 12 requests. Opening Quick start then, with the sleep screenshots, gave the model's order 10.5 s later (starting the model and reading three screenshots, no download): Hushwave Sleep, Breathora Breathing, Echoline Call Recorder.
- Frames over that run, p95 31.7 ms with a worst of 937 ms; the same steps in a profile that already had the model, so nothing downloaded and the GPU was not asked: p95 31.8 ms with frames of 812, 688 and 657 ms, which are the editor's own (its startup and closing the start window). The first `requestAdapter()` of that Chrome session took 1.7 s and held no frame longer than 32 ms.
- The Windows desktop app (WebView2, the debug build on the dev server, the user's own profile with the model removed): 55 MB stored 2 s after the page loaded, Quick start never opened; minimized at that point, the page reported `hidden` and the download went on, 55 to 151 MB in 11 s; done at 26 s, all six files.

## Verified, and not yet

Verified:

- Unit tests: 49 for these modules (3 of them for the three-across deck), all 1,191 in the repository passing. Four guards from the first build were each removed in turn (the startup gate, the consent check since removed with the Quick start switch, the capacity guard, the stale bank check), 18 behaviours from the first review were each put back alone (see "Fixed after an outside review"), and 6 from the second (see "Fixed after a second review"); every one made its own tests fail.
- e2e: `template-matching.spec.ts` (18 cases, a stand-in worker, rewritten for on by default and the download at the app's start) and `template-matching-store.spec.ts` (4 cases, the store in a real browser), 66 of 66 on `web`, `desktop` (WebKit) and `desktop-chromium`, on the dev server; `templates.spec.ts` and `quick-start.spec.ts` pass on `web` and `desktop` (12 of 12) with the fixture turning matching off. The first build's 9 cases also ran on the static export.
- The real model in the editor, in Chrome with WebGPU (see "Measured in the editor"), and in the Windows desktop app's own WebView2 (the debug build on the dev server, Edge 158): WebGPU present, the six files downloaded, and the sleep screenshots matched to Hushwave Sleep, Breathora Breathing and Echoline Call Recorder, the same as in Chrome, 12.5 s after the download.
- The type check: 62 errors, the same 62 as the last commit without this work (checked on a `git archive HEAD` copy): 56 in `promo/` and 4 in `promo-i18n/` (duplicate `csstype` packages, which AGENTS.md rule 6 describes, now more than the 24 it counts) and 2 in `src/lib/exportRaster.ts` (an `html-to-image` patch this checkout's `node_modules` had not applied yet). None come from this feature. The first report of this work counted only the last 2.

- The production web build, after the second review's fixes (1 December): `npm run build`'s static export, the files editor.openscrgen.app serves, built in a private copy and served at the root by a local server that answers as GitHub Pages does (types by extension, `max-age=600`, no cross-origin isolation). In Chrome with a fresh profile and the real model, the download started 3 s after the page opened with Quick start never opened; Quick start showed it going from 2% to 33% of 301 MB over 8 s, and all six files were in 28 s after the page opened. The sleep screenshots matched to Hushwave Sleep, Breathora Breathing and Echoline Call Recorder. A tab hidden while the model loaded, and again while a screenshot was read, ended the worker at once and ran nothing for 12 s and 8 s; back in front, the match finished 8.7 s and 3.7 s later. With the design data held, matching turned off in Settings: no request, no question to the GPU, no database. In WebKit (Playwright's build, no `userAgentData` and no WebGPU): no request for the design data, the worker or the model, no database, no status line, the plain order. Every file the feature needs (the worker, the runtime, onnxruntime's WebAssembly, the design data) came from the export, and no request answered 404. Both matching specs against it on `web`: 22 of 22.

Reported by the outside review, not run here: off makes no requests in a static export served under a sub-path, and the live Hugging Face download took 94 s there, then 12 s to the first match.

Not yet:

- **A Mac.** Measured, and off (above): the model runs again there only once WebKit's compiler copes with onnxruntime's code, or once it runs outside the web view.
- Firefox and Linux: never measured.
- **Android phones.** Chrome on Android is Chromium and has WebGPU on many recent phones (Chrome 121 and later, on Android 12 and later), so it passes both checks and the download starts there on its own as it does on a computer, on mobile data too. Nothing looks at the kind of device or at whether the connection is mobile data; the only check on the connection, besides being offline, is the browser's data saver. Loading the model adds 600 to 900 MB to the page's process, and it has never been run on a phone. Whether phones get the model at all is a decision for the owner.
- The packaged Windows app (the check above used the debug build, which loads the dev server, not the app's own files).
- Other GPUs. Every number above is one Intel UHD laptop; a slower GPU will be slower, and the 3 s budget for three screenshots may not hold.
- A partly downloaded file resumed against Hugging Face (range requests worked from a local copy and the CDN answers `Accept-Ranges: bytes`), a full disk, and two editor windows downloading at once (the Web Lock).
- Recommendation quality beyond the 47 cases, and with users' own screenshots.

## Keeping it working

- **After changing a template, its description or `templateCategories.ts`:** `npm run gen:template-embeddings` (with `npm run gen:ai-catalog`). It needs Chrome with WebGPU and the model's text files: `-- --models <folder>` uses a folder that has them, otherwise they are downloaded once into `node_modules/.cache/osg-template-matching/`. It runs the app's own worker and runtime, so the vectors come from the code users run. Until it is run, the app turns matching off with a note and the unit tests fail.
- **Moving to another model commit or export:** new paths, sizes and SHA-256 in `semanticModel.ts`, run the generator, run the unit and e2e tests, and measure in the editor again. Users with matching on download the changed files in the background the next time the app opens, as they did the first ones, without being asked.
- **The e2e tests never fetch the model.** `template-matching.spec.ts` serves a stand-in worker that answers with the shipped vectors of named templates, and the suite's fixture turns matching off for every other spec. The real model is checked by hand: open Quick start in the editor and watch the status line, or drive it with a script that records requests, frames and process memory.
