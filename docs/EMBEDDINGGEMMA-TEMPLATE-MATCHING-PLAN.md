# Optional EmbeddingGemma 2 template matching

Implementation handoff, prepared 30 November 2026.

Repository inspected: `dotnetdreamer/open-screenshot-generator`, branch `main`, commit `ac12d20b8c11a96c2f8ae5d23f5c6a90af697ebd`. The worktree was clean before this document was added. Check the current revision and worktree before implementing.

This session researched the approach and wrote this plan. It did not download model weights, install dependencies, implement matching, or measure recommendation quality or inference performance.

## 1. What the user wants

Improve the editor's existing "Drop your screenshots" experience and template recommendations using EmbeddingGemma 2.

The user explicitly narrowed the scope:

- Focus on the editor, not Growth, reviews, Website, SEO, or other workspaces.
- Ignore MiniMind.
- Improve the recommendations rather than replacing working device detection, image placement, or layout code.
- Make the feature optional.
- Download the model lazily in the background without interrupting or slowing normal use of the app.

The earlier conversation also discussed automatic captions. EmbeddingGemma 2 returns embeddings, not generated text. Caption generation is outside this implementation. Do not introduce a writing model, chatbot, API key requirement, or caption-writing feature under this plan.

The intended result is straightforward: keep showing the current filled template previews immediately, and offer better matches using the user's description and uploaded screenshots when the optional model is available.

Whether those matches are better still needs testing against this catalog. Upstream embedding benchmarks do not prove that our template recommendations improve.

## 2. Required behavior

Treat these as requirements, not later optimizations.

| Situation | Required behavior |
| --- | --- |
| Feature never enabled | Current ordering and behavior remain unchanged. No model download, model-runtime import, worker creation, embedding-bank fetch, or inference |
| Enabled, model missing | Explain the download size before consent. Download in the background only when permitted by the scheduling rules below. Existing results remain usable |
| Download in progress | Show progress without a modal or blocking overlay. Allow pause and cancel. Do not create a model session just to download files |
| User starts interacting | Give editor work priority. Stop scheduling background work and pause the download at a safe checkpoint |
| Model downloaded | Keep files cached, but do not load the runtime or allocate GPU memory until a matching request needs them |
| Model ready | Run matching outside the main thread. Preserve a usable results grid while the request runs |
| Unsupported device or runtime failure | Show the reason, retain ordinary matching, and offer a deliberate retry where appropriate |
| Feature switched off | Cancel scheduled work and requests, invalidate late results, dispose sessions, and terminate the worker. Keep downloaded files until the user chooses removal |
| Model removed | Delete this feature's files and cached embeddings only. Do not delete screenshots, projects, fonts, or cutout models |

No background download can use literally zero bandwidth, CPU, or memory. Implement the user's performance requirement through a zero-work disabled path, bounded background activity, and measured release checks. If a target device cannot meet those checks, leave model matching unavailable on that device instead of forcing it to run.

### Conservative scheduling for the first version

- Opt-in must precede every first download. Do not interpret opening the editor, signing in, uploading a screenshot, or opening Settings as consent.
- A remembered enabled preference must not trigger a download during application startup.
- After consent, schedule downloads when the quick-start screen is active, the document is visible, and uploads and project creation are idle.
- Wait for a short quiet period after input. Use `requestIdleCallback` where available; the timer fallback must recheck the same conditions rather than force work onto a busy editor.
- Pause when the quick-start screen becomes inactive or the user continues into the canvas. This keeps the first version from needing a new application-wide activity scheduler.
- Dispose inference sessions and release GPU resources when leaving quick start. Keep verified files on disk, not a loaded model competing with canvas rendering or export.
- Cancel idle callbacks and timers when their conditions change.
- Download one file at a time. Stream, hash, and persist bounded chunks in the worker.
- Use low-priority fetch hints where supported, but do not rely on those hints for correctness.
- A paused fetch must actually stop consuming network resources. Resume from verified stored pieces when the server supports range requests.
- Respect offline state and data-saving preferences where the platform exposes them. Do not retry in a tight loop.
- Do not run idle model warm-up, GPU compilation, or embedding inference while ordinary editing or export is in progress.
- Do not reorder cards under a pointer, keyboard focus, or an active selection. When a result arrives after the user has started browsing, offer to apply the updated order rather than moving the target of an impending click.

Continuing a download after leaving quick start can be considered later, with performance evidence and an explicit scheduling design. It is not necessary for the first version.

## 3. Read these repository instructions first

Read [the agent guide](../.agents/AGENTS.md) in the new session. Its architecture and UI requirements still apply.

Relevant constraints:

- Next.js 15 produces a static export. The same bundle runs inside Tauri v2. Do not add a Next.js API route or require a hosted inference backend.
- Keep ranking and filling as pure, offline transforms. Separate optional asynchronous embedding work from those transforms.
- Browser APIs must not execute during SSR or module initialization.
- Public assets and worker URLs need [base-path handling](../src/lib/basePath.ts).
- Shared preferences belong in [editorPreferences.ts](../src/lib/editorPreferences.ts), including live updates and safe server snapshots.
- Before writing UI copy, load the `ui-text` skill. Use `humanizer` for comments, docstrings, and related prose.
- Preserve pointer and touch behavior, existing control labels, and test locators.
- Existing project commits must keep using the normal editor handlers. Recommendation updates must not mutate a project or add undo entries.
- Never run `npm run lint`; it opens an interactive setup prompt in this repository.
- Stop any helper processes started for validation. Do not stop a user's existing server.

The guide describes existing type-check errors under the promotional sites. Capture a fresh baseline rather than assuming that description still matches the checkout.

## 4. Current implementation and integration points

| Existing file | What it does and what to preserve |
| --- | --- |
| [QuickStartScreen.tsx](../src/components/open-screenshot-generator/start/quickstart/QuickStartScreen.tsx) | Owns screenshots, app name, search query, selection, and project creation. Builds the template index and intake profile, calls `rankTemplates`, then keeps 36 results |
| [templateIndex.ts](../src/lib/intake/templateIndex.ts) | Pure catalog indexing, screenshot profiling, scoring, and ordering. Keep the existing baseline API and results intact |
| [screenshotAnalysis.ts](../src/lib/intake/screenshotAnalysis.ts) | Offline device, palette, luminance, framed-image, and fingerprint analysis. This is not semantic image understanding |
| [intakeFiles.ts](../src/lib/intake/intakeFiles.ts) | File ingestion, ordering, analysis, and duplicate handling. Currently accepts up to 20 screenshots |
| [intakeAssets.ts](../src/lib/intake/intakeAssets.ts) | Stores uploaded images once and passes `asset:<id>` references |
| [intakeMemory.ts](../src/lib/intake/intakeMemory.ts) | Remembers the previous upload set and restores its model-sized image copies |
| [imageUtils.ts](../src/lib/ai/imageUtils.ts) | Provides `aiDataUrl`, a JPEG with a maximum long edge of 1024 pixels. The storage copy is separate |
| [autoFill.ts](../src/lib/intake/autoFill.ts) | Places shots, preserves crop geometry, optionally recolors or changes frames, and copies template data rather than mutating it |
| [TemplateMatchCard.tsx](../src/components/open-screenshot-generator/start/quickstart/TemplateMatchCard.tsx) | Renders the user's screenshots inside templates. Defers live artboards until visible and respects the existing 3D rendering budget |
| [projectService.ts](../src/services/projectService.ts) | Loads registered templates with filename-derived IDs, category IDs, and metadata fallbacks |
| [templateCategories.ts](../src/lib/templateCategories.ts) | Authoritative list of template files and categories. Do not discover production templates with a directory glob |
| [gen-ai-catalog.mjs](../scripts/gen-ai-catalog.mjs) | Existing example of bundling shared TypeScript helpers for a Node generator and loading catalog entries consistently |
| [SettingsDialog.tsx](../src/components/open-screenshot-generator/SettingsDialog.tsx) | Existing settings UI. Use the same preference for any controls exposed here and in quick start |

Important details:

- The quick-start component has an `active` prop. Inactive screens can remain mounted. Use this flag to stop model work, not only component unmount.
- The app name is `nameHint`, not the search query. Keep that distinction. Do not turn a brand name into a strong semantic instruction.
- Store import can populate the current query from the listing category. Preserve that existing behavior.
- There is another function called `rankTemplates` in [aliasCatalog.ts](../src/lib/ai/aliasCatalog.ts). It serves the generative AI agent's prompt shortlist and is outside this change.
- Semantic matching must run before the final 36-result slice. Otherwise a template excluded by lexical matching can never be recovered.
- Selecting a recommendation must still use the existing `fillTemplate` and `onCreateProject` path.
- Do not replace live previews with the catalog's shipped PNGs. The user must continue seeing their own screenshots in the candidates.
- A change in the first recommendation also affects the current format suggestion. Test that suggestion when the result order changes.

### Current ranking

The baseline rewards screenshot capacity, matching devices and platforms, dark/light appearance, color similarity, and matching search words. It gives the app name a smaller influence and demotes feature graphics unless the query asks for them.

Search currently uses Latin-word extraction and exact or short-prefix matches against template names and descriptions. It does not understand paraphrases or compare screenshot content with template previews.

The scoring terms are not probabilities, and the total can exceed 100. Do not normalize the baseline by assuming a maximum of 100.

Preserve the current deterministic tie-breaking: score, slot count, then template ID. Some apparent incompatibilities are intentionally demotions rather than exclusions. Do not introduce broad hard filters that make mixed-device templates, larger templates, or feature graphics unreachable.

## 5. Verified model starting point

These are references checked while writing this plan, not results from running the model here.

| Item | Verified reference |
| --- | --- |
| Official model | [`google/embeddinggemma-2`](https://huggingface.co/google/embeddinggemma-2) |
| Official revision observed | `f9972ac22e696a105c482202646979e33e4b5a1e` |
| Browser-targeted export | [`onnx-community/embeddinggemma-2-ONNX`](https://huggingface.co/onnx-community/embeddinggemma-2-ONNX) |
| ONNX revision observed | `daa72c51243991dfcaf9f9137d2c573d8f7790c0` |
| Browser library candidate | `@huggingface/transformers` version `4.3.2`, observed in the [npm registry](https://registry.npmjs.org/@huggingface%2Ftransformers/4.3.2) |
| License stated by the model cards | Apache-2.0. Preserve required notices and verify the actual selected artifacts before redistribution |

Recheck revisions and compatibility before implementation. Pin the revision actually tested; do not silently follow `main` or `latest`.

The observed official revision does not establish which checkpoint produced the ONNX export. Record export provenance separately instead of assuming those two revisions identify the same weights.

The model maps text and images into a shared 768-dimensional space. It supports reducing vectors to 256 dimensions followed by normalization. Start there, then compare against full dimensions in the evaluation. Avoid 128 dimensions for the initial image implementation.

For this feature, load text and vision only. Remove `audio_config` before loading. The ONNX card warns that the general `feature-extraction` pipeline loads every encoder, so use the documented `AutoConfig`, `AutoProcessor`, and `AutoModel` path for selective loading.

Start with the documented `q4` WebGPU export. The pinned file metadata lists:

| Required weight component | Bytes |
| --- | ---: |
| `onnx/model_q4.onnx` | 490,742 |
| `onnx/model_q4.onnx_data` | 174,028,800 |
| `onnx/vision_encoder_q4.onnx` | 159,400 |
| `onnx/vision_encoder_q4.onnx_data` | 108,957,696 |

These four files total 283,636,638 bytes, approximately 284 MB in decimal units. Tokenizer, processor, configuration, library, and runtime files add more. Determine the complete verified download size before writing consent copy. Download size is not peak RAM or GPU memory.

Obtain each file's size and SHA-256 from the [pinned artifact metadata](https://huggingface.co/api/models/onnx-community/embeddinggemma-2-ONNX/tree/daa72c51243991dfcaf9f9137d2c573d8f7790c0/onnx). LFS object IDs are content SHA-256 values; ordinary Git file IDs are not interchangeable with them. Include external `.onnx_data` files in validation and caching.

The upstream Python guide warns against float16 activations, while the converted ONNX card documents its own precision choices. Do not casually switch to `fp16` or `q4f16` to reduce memory. Test the actual export and compare its output with the reference.

### Runtime conflict to resolve early

The app currently depends on `onnxruntime-web` `1.31.1` for cutout. The inspected Transformers.js `4.3.2` package declares `onnxruntime-web` `1.31.0-dev.20260914-8d85527a0`.

Do not force a global dependency override or upgrade the cutout runtime to make embedding inference work. Verify the browser package export, worker bundle, and exact matching WASM assets for each runtime. Node-only dependencies must not enter the editor bundle.

## 6. First milestone: prove the runtime and recommendation benefit

Do this before adding download UI or changing application ranking.

1. Capture the ordinary matcher on a small, rights-cleared evaluation set.
2. Run the pinned ONNX export on representative text and images in a minimal local worker prototype.
3. Confirm that disabling audio actually prevents its files from downloading.
4. Confirm the native output is finite, has the expected dimensions, and is normalized as documented.
5. Test Chromium and actual target WebKit/WKWebView hardware. Playwright's injected desktop environment is not proof of GPU capability or physical memory behavior.
6. Measure loading, peak memory, warm inference time, and responsiveness with a realistic template-results grid.
7. Test a cached offline restart and disposal of the model.
8. Compare actual template recommendations with the baseline, not just model loading success.

The browser export and a [static WebGPU demonstration](https://huggingface.co/spaces/webml-community/embeddinggemma-2-webgpu) exist. Their existence does not prove that this application's WebKit, 3D previews, or export workload can share resources safely.

Use local fixtures for the prototype. Do not upload screenshots or project data to that public demonstration.

If a target browser cannot run the feature within the performance budget, keep ordinary matching there with a clear unavailable state. Ask the user before changing the scope to a desktop sidecar or remote inference service. Do not substitute EmbeddingGemma 1 and call it the same implementation.

## 7. Catalog descriptors and generated embeddings

### Use shared, derived input

Create a small pure descriptor helper from the actual registered templates. It should include:

- Template ID, category, name, and description.
- Device families, slot count, artboard count, and canvas shape.
- Background colors, dark/light appearance, and existing layout facts that can be derived reliably.

Use the same helper during generation and runtime freshness checks. Follow the loading rules in the existing catalog generator. Avoid copying and then gradually changing its ID and metadata fallback rules.

Do not add a hand-maintained style-tag file. Do not embed serialized artboard JSON, base64 media, or the entire hosted AI catalog as a single document.

Existing template names and demo copy can bias matching toward a fictional app category. Evaluate descriptions with derived layout facts rather than assuming the template's app name describes its only suitable use.

### Image representation needs a separate experiment

Start with existing local template preview images. Confirm their coverage and paths; skip known placeholder-service images instead of fetching arbitrary remote previews.

Compare these representations before choosing one:

- Description plus derived design facts.
- Existing preview image.
- Both signals, scored separately.

A raw app screenshot and a finished marketing template are different kinds of image. Image similarity may favor the demo app inside a device rather than the surrounding design. If that happens, lower or remove the image contribution. Do not assume that visually similar always means suitable.

Do not rasterize every template on the user's device to create the catalog. If better design-only previews are required, generate them offline with the existing rendering tools and make that a separately justified task.

### Artifact identity

Generate a small static manifest, provisionally `public/data/ai/template-embeddings.json`. Include:

- Schema and descriptor versions.
- Model and ONNX export IDs and immutable revisions.
- Precision, pooling/output method, dimensions, normalization, processor settings, and runtime version used for generation.
- The exact text-prefix convention.
- A catalog fingerprint and per-template content hashes.
- Template IDs and their text vectors; image vectors are nullable when a valid local preview is unavailable.

Generate vectors with the deployed export and preprocessing. A Python full-precision model can be a reference check, but do not mix its vectors with quantized browser vectors without measuring parity.

Use the documented query prefix, `task: search result | query: ...`, and document format, `title: ... | text: ...`. Avoid applying prefixes twice. Images do not take a text task prefix.

If truncating to 256 dimensions, truncate both sides identically and L2-normalize again. Validate dimensions, finite numbers, nonzero norms, duplicate IDs, and the fingerprint before accepting the bank.

A missing, stale, or incompatible bank must disable semantic matching with a visible reason while ordinary results remain available. Do not silently attach an old vector to a changed template or discard mismatched IDs and pretend the whole bank is current.

Do not place model weights in Git, the static export, an installer, or the project database. A small generated vector manifest can be committed if it fits the repository's asset conventions.

Embedding generation must be an explicit maintainer command. Normal `npm install`, `dev`, `build`, tests, and CI must not download weights or recompute embeddings. Normal builds may check a committed manifest's freshness without running inference.

Keep the existing hosted AI catalog and its verification token unchanged.

## 8. Download, cache, and worker lifecycle

### Reuse existing patterns carefully

Read these before building model delivery:

- [cutout model definitions](../src/lib/cutout/models.ts)
- [chunked model storage](../src/lib/cutout/modelStore.ts)
- [incremental SHA-256 helper](../src/lib/cutout/sha256.ts)
- [cutout controller and worker lifecycle](../src/lib/cutout/engine.ts)
- [worker build script](../scripts/build-cutout.mjs)

The model store explains an earlier WebKit memory failure involving large copies. Do not make a whole-file buffer, a second Blob, and another runtime copy on the main thread.

The cutout store's IDs and schema are specific to cutout models. Do not put Gemma artifacts into it through type casts or change cutout behavior to support this feature. Reuse an existing generic helper where appropriate; extract shared storage logic only if that is smaller and safer than the alternatives.

### Delivery rules

- Use a dedicated namespace for this feature's verified files and partial downloads.
- Pin the complete file set, exact sizes, hashes, and permitted source URLs.
- Keep completion metadata atomic. A partial download or failed hash is never a usable model.
- Handle cancellation, range support, storage quota failures, corruption, and cache eviction explicitly.
- Bound retry counts. Retry must not turn a user cancellation into another download.
- Prevent duplicate downloads from multiple editor windows. Prefer a supported locking/cache mechanism over inventing a broad cross-window service.
- Do not initialize anything in detached panels.
- Show progress from bytes actually received. Do not claim completion at the end of the network request if verification or persistence is still pending.
- A new model revision or larger model pack must not cause an undisclosed background download.
- Keep user screenshots and their embeddings on the device. Do not log image data or query contents.

### Separate download from loading

The lightweight controller and worker bootstrap must not eagerly import Transformers.js. Dynamically load the heavy runtime only for the first permitted matching operation after the files are ready.

Verify the actual bundle output. A dynamic import that the bundler inlines into the initial chunk does not satisfy this requirement.

Follow the existing prebuilt-worker approach if that is the supported path through Turbopack, static export, and Tauri. Use base-path-aware URLs and matching local WASM/module files. Do not load executable runtime JavaScript from an unpinned CDN.

Configure the library to read verified cached artifacts. Audit its fetch behavior so model construction cannot bypass consent, hashes, download limits, or the audio exclusion.

Keep one inference request in flight. Before switching off or disposing the worker, reject pending requests with a distinct cancelled state and invalidate their result tokens.

## 9. Query embedding and result lifetime

- Preserve the current `query` and `nameHint` distinction. Do not add app names to the semantic query by default.
- For image input, reuse the existing `aiDataUrl` or decode the corresponding local asset. Do not use the 64-pixel analysis canvas, fetch an `asset:` reference as a URL, or alter the export-quality image.
- Begin with at most three distinct screenshots per request, sampled deterministically across the upload set. The user may upload 20; that must not mean 20 simultaneous model calls.
- Start with the export's documented image token budget. Record that budget in the manifest and cache identity.
- The ONNX card warns about a roughly 2,700-token WebGPU batch limit. Keep batches comfortably below the limit and measure them instead of relying on the model's larger context window.
- Debounce text input and reuse image embeddings when only the query changes.
- Keep screenshot embeddings in a bounded in-memory cache for the active intake session. Do not persist them in projects or upload them for telemetry.
- Cache by model fingerprint and image identity/content signals, not filename alone.
- Invalidate work on screenshot changes, query changes, feature changes, catalog changes, inactive views, and disposal.
- Tag every request with a monotonically increasing identity. Late results must not overwrite the current request's ranking.
- Preserve selection by template ID, never by result-array position.

Use separate text and image scores initially. For several screenshot vectors, start with the mean of per-shot similarities and evaluate that choice. Do not assume averaging arbitrary inputs produces a useful combined embedding.

## 10. Add semantic ranking without rewriting the baseline

Keep `rankTemplates` unchanged. Add a pure fusion helper that consumes its complete results and a map of semantic scores keyed by template ID.

Required behavior:

- Disabled, not ready, cancelled, failed, or stale model state returns the exact baseline ordering, IDs, `fits`, and reasons.
- Semantic scores cannot introduce an unknown template or resurrect a candidate whose baseline score is zero.
- Missing or invalid vectors do not produce NaN scores or fabricated matching reasons.
- Keep slot, device, platform, and deliverable signals. Do not let similarity alone promote an unsuitable device or empty template.
- Preserve explicit template-name searches and deliberate banner requests.
- Keep name hints weak, and preserve behavior when device detection confidence is low.
- Preserve deterministic ties.

A bounded additive bonus is a reasonable starting implementation. Do not hard-code an untested percentage blend between baseline points and raw cosine similarity: they have different scales, and unrelated items can still have high cosine similarity.

Use the evaluation set to choose the score mapping and bounded weight. Include a zero-weight candidate so the experiment can conclude that the model adds no benefit. Only normalize or calibrate similarities using a documented rule that behaves sensibly for flat or weak matches.

Add guard cases where a suitable phone template competes with a Watch, video, or feature-graphic template with a higher semantic similarity. Prefer suppressing an inappropriate semantic bonus over changing which catalog entries ordinary matching makes reachable.

Do not claim calibrated confidence percentages or show an invented explanation. Existing capacity and device badges should still describe facts from the baseline.

The current card checks the exact reason string `Matches your words` for its icon. Do not reuse that reason for an unrelated image-only match. Coordinate any new semantic reason with the copy rules and tests.

## 11. UI and proposed file changes

Expose the optional feature in quick start, close to the query/results controls. Use the shared preference in Settings if the existing preferences pattern requires a corresponding row.

The UI needs an enabled state, actual download size, progress, pause/resume, retry, and removal. These controls can be compact and should not become a separate workspace.

Differentiate files being downloaded, files ready on disk, runtime loading, and matching. Never call ordinary results "Gemma matches" when the model did not run.

Keep current results interactive during every state. If applying a ready result would disturb browsing, show an update action instead. Keep the selected template selected and preserve the existing project-creation path.

Suggested implementation locations, to refine after the runtime spike:

| Proposed change | Responsibility |
| --- | --- |
| New `src/lib/intake/templateSemantics.ts` | Pure descriptors, manifest validation, vector operations, fusion, and shared data types |
| New `src/lib/intake/semanticMatching.ts` | Lazy controller, observable state, scheduling, request identities, and bounded cache |
| New `src/lib/intake/worker/semanticMatchingWorker.ts` | Download/hash/cache operations and lazily imported inference runtime |
| New feature-specific model store, if needed | Verified chunk storage without changing cutout's schema |
| New `scripts/build-template-matching.mjs` | Worker and split-runtime assets with the correct runtime dependencies |
| New `scripts/gen-template-embeddings.mjs` | Explicit, reproducible catalog embedding generation |
| Existing quick-start screen and shared preferences | Optional controls, status, result application, and lifecycle |
| Existing package manifest and lockfile | Only the runtime dependency and scripts required by the proven approach |

Keep the number of modules small. Do not add a provider framework, vector database, approximate-nearest-neighbor service, queue package, or application-wide task scheduler. A direct scan of this template catalog's cached vectors is sufficient to begin.

Document source attribution in [THIRD-PARTY-ASSETS.md](../THIRD-PARTY-ASSETS.md) and update the [README](../README.md) only when the feature actually works. Do not change project schemas, templates, localization overlays, or existing AI-provider selection for this feature.

## 12. Tests that should accompany implementation

Use [the existing Node runner](../scripts/test-unit.mjs) and [Playwright fixtures](../tests/e2e/README.md).

### Focused unit tests

Add proposed `templateSemantics.test.ts` and `semanticMatching.test.ts` cases for:

- Paraphrase scoring using controlled vectors, without downloading a model.
- Exact baseline output when disabled, loading, cancelled, failed, or stale.
- Stable IDs and ties, weak/flat similarity, unknown template IDs, and invalid vectors.
- Fingerprint mismatches for catalog, preprocessing, model revision, precision, and dimensions.
- Physical-fit guard cases and existing named-template/banner behavior.
- Late query/image results being discarded and selection retained by ID.
- Disabled state creating no worker or scheduled download.
- Pause, cancellation, retry, incomplete cache, failed integrity check, and quota errors.
- Disabling during download or inference disposing resources and stopping work.

Small descriptor or ranking fixtures can be synthetic. Avoid snapshotting the entire catalog as the only assertion.

### Browser behavior

Add a focused `template-matching.spec.ts` using deterministic worker/model responses. Keep [templates.spec.ts](../tests/e2e/specs/templates.spec.ts) passing.

Test:

1. Default-off startup, including with previously cached files, sends zero model or model-runtime requests.
2. Consent precedes the first download and ordinary filled previews remain usable while it runs.
3. Pausing, closing quick start, switching views, or disabling stops background work.
4. A late result cannot replace a newer query or change the selected template.
5. Unsupported hardware, download failures, corrupt files, and inference failures leave ordinary matching usable and explain the state.
6. A cached offline run needs no external requests.
7. Using a recommendation creates the expected project and preserves screenshots after reload.
8. Model removal leaves projects, screenshot media, and cutout data intact.
9. No audio files download, and the heavy runtime stays unloaded during download-only states.

The E2E suite normally blocks requests leaving the origin. Serve tiny deterministic test assets locally; CI should not fetch hundreds of megabytes from Hugging Face.

Run real-model hardware checks separately. Mocked worker tests cannot establish embedding correctness, ranking quality, memory safety, or GPU responsiveness.

## 13. Evaluation and proposed release checks

Prepare at least 30 rights-cleared screenshot/query cases. Include image-only requests, text-only requests, combined requests, paraphrases, non-English queries, resized screenshots, dark and light interfaces, different devices, and misleading template demo content.

Keep a development subset for choosing representations and weights. Hold out different apps/queries for the final comparison. Do not tune on every case and then report the same cases as independent evidence.

For each case, compare the top three baseline and candidate recommendations without telling the reviewer which system produced them. Record acceptable templates, preference, ties, device/capacity problems, and the reason for the judgment.

Proposed quality checks, to confirm before release:

- No new device, deliverable, or screenshot-capacity regressions in the judged set.
- The candidate wins at least 60% of non-tied held-out comparisons.
- The image-assisted variant must improve over text-only matching on image-only cases before it is advertised as an image-matching improvement.
- Keep baseline behavior where the semantic signal is weak or inconsistent.

These are pilot criteria, not a statistically conclusive quality claim.

### Performance checks

Measure with the feature disabled, during the background download, during runtime loading, during matching, and after disabling. Use the same machine, catalog, project, network profile, and rendering workload.

Proposed initial targets:

| Measurement | Target |
| --- | --- |
| Feature disabled | Zero model/runtime/bank requests, zero worker creation, zero inference |
| Initial ordinary results | Never wait for Gemma. No more than 100 ms additional p95 latency against the same-build baseline |
| Input and canvas responsiveness | No more than 10% p95 regression during permitted background activity; investigate model-attributable main-thread tasks over 50 ms |
| Warm text matching | At most 1 second p95 on an agreed supported reference device |
| Warm matching for up to three screenshots | At most 3 seconds p95 on that device |
| Pure fusion over the catalog | Under one frame on the reference device |
| Switching off | Cancel scheduled work immediately; dispose or terminate model resources without leaving an active download |
| Memory | No WebKit reload, GPU-device loss, or accumulating retained sessions after repeated enable/use/disable cycles |

These targets are proposed budgets, not measured facts. Record hardware, browser/runtime versions, model artifact identity, sample counts, cold/warm state, and memory observations.

A worker does not make resource use free: WebGPU inference can contend with the 3D editor, and downloads can compete with fonts or screenshot loading. If the budget cannot be met, restrict when the model runs or leave the feature unavailable. Do not lower existing preview quality, export quality, or interaction responsiveness to make the benchmark pass.

Do not advertise support on Mac based only on Windows Chromium results.

## 14. Implementation order and stop conditions

1. **Baseline and runtime spike:** verify the pinned browser export, selective loading, memory use, responsiveness, and an initial quality comparison. Stop before UI integration if the runtime is unsuitable.
2. **Descriptors and vector bank:** create shared derived descriptors, explicit generation, immutable artifact identity, and lightweight freshness validation. Check real catalog ID coverage.
3. **Optional lazy delivery:** add the default-off preference, consent, idle scheduling, streaming cache, pause/cancel/removal, and disposal. Prove the disabled path creates no model work.
4. **Pure semantic fusion:** add the tested helper without changing the baseline matcher or AI-agent catalog.
5. **Editor integration:** connect quick-start inputs and lifecycle, retain baseline previews and selection, and apply ready matches without moving interaction targets.
6. **Cross-platform validation and quality review:** run targeted automated tests and real-model checks. Keep unsupported devices on ordinary matching.
7. **Documentation and limited release:** describe the download, storage, offline behavior, supported devices, removal, and the model's limitations. Keep the feature optional.

Do not train or fine-tune the model during these phases. Consider fine-tuning only after a working pretrained comparison identifies a specific ranking failure and there are suitable positive/negative template examples.

Stop and ask the user before introducing remote screenshot processing, an inference server, installer-bundled weights, a desktop-only replacement for the shared feature, or a different model family.

## 15. Validation commands for the implementation session

Use PowerShell-compatible commands. Install dependencies only after the relevant manifest changes or an actual missing-dependency failure.

Capture the baseline before editing application code:

```powershell
git --no-pager status --short
git rev-parse HEAD
npm run typecheck
```

After adding the proposed tests:

```powershell
npm run test:unit -- templateSemantics semanticMatching deviceRegistry
npx playwright test template-matching.spec.ts templates.spec.ts --project=web --project=desktop --workers=2
npm run typecheck
npm run build
```

Run the new worker-build and explicit embedding-generation commands once those commands exist. A normal build must succeed from the committed small artifact without fetching model weights.

Check the actual static export as well as dev mode:

```powershell
$env:E2E_TARGET = 'static'
npx playwright test template-matching.spec.ts templates.spec.ts --project=web --project=desktop --workers=2
```

Also test the supported Windows desktop path with `--project=desktop-chromium`. If worker packaging or shared ONNX dependencies change, run the focused cutout tests too:

```powershell
npm run test:unit -- cutoutEngine
npx playwright test cutout.spec.ts --project=web --project=desktop --workers=2
```

Run the UI-copy checker after production UI strings change:

```powershell
node .claude\skills\ui-text\copy.mjs check
```

Before rewording an existing label, use the same checker's `locked` command and update dependent locators together. Use the `app-screenshots` skill for actual visual verification.

The Playwright desktop project injects Tauri IPC into WebKit. It does not replace actual macOS hardware validation. If native commands are added despite the preferred browser-worker approach, update capabilities and IPC fixtures and test the Rust code concerned.

## 16. Fresh-session starting prompt

Paste this into a new session:

```text
Read .agents\AGENTS.md and docs\EMBEDDINGGEMMA-TEMPLATE-MATCHING-PLAN.md.

Implement optional EmbeddingGemma 2 template recommendations for the editor's
existing Drop your screenshots flow. Ignore MiniMind and unrelated workspaces.
Do not add caption generation.

The feature must be off by default. It must create no model downloads, heavy
runtime imports, workers, embedding-bank requests, or inference while disabled.
After explicit consent, download the verified model lazily in the background,
with progress, pause/cancel, idle scheduling, and no blocking of ordinary results.
Do not load the model into memory just because its download finished.

Start with the baseline and runtime spike in the plan. Verify the pinned
EmbeddingGemma 2 ONNX export, selective text/image loading, and target-browser
performance before changing the user-facing ranking.

Preserve current device/capacity/color ranking, live filled previews, project
creation, screenshot assets, selection, and ordinary matching on failure.
Keep screenshots on the device. Do not introduce remote inference.

Follow the phased plan, add focused tests, measure actual recommendation quality
and performance, and keep a record of what is verified versus still untested.
Ask before changing the deployment scope or model family.
```

## Sources

- [Official EmbeddingGemma 2 model card](https://gemma.ai/models/embeddinggemma/model-card-v2/)
- [Official multimodal inference guide](https://gemma.ai/models/embeddinggemma/multimodal/)
- [Official text inference guide](https://gemma.ai/models/embeddinggemma/inference/)
- [Official fine-tuning guide, for a later decision only](https://gemma.ai/models/embeddinggemma/fine-tuning/)
- [Pinned ONNX export documentation](https://huggingface.co/onnx-community/embeddinggemma-2-ONNX/blob/daa72c51243991dfcaf9f9137d2c573d8f7790c0/README.md)
- [Official model metadata](https://huggingface.co/api/models/google/embeddinggemma-2)
- [ONNX export metadata](https://huggingface.co/api/models/onnx-community/embeddinggemma-2-ONNX)
- [Transformers.js documentation](https://huggingface.co/docs/transformers.js/en/index)
- [Transformers.js 4.3.2 package metadata](https://registry.npmjs.org/@huggingface%2Ftransformers/4.3.2)
