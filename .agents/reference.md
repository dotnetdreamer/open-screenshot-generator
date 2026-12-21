# Reference: subsystem detail

Deep detail behind [AGENTS.md](AGENTS.md). Read only the section you need.

## Core architecture and the artboard data model

Static-export Next 15 app router (`output: 'export'` in [next.config.ts](../next.config.ts)). There is exactly one route, [src/app/page.tsx](../src/app/page.tsx), and it is `"use client"`. There is no server: no API routes, no server actions, no middleware, no `next/image` optimizer (`images.unoptimized: true`). Anything needing a backend must go through the Tauri desktop side or a user-supplied third-party key.

### Type spine: [src/types/artboard.ts](../src/types/artboard.ts)

`Project` -> `projectData: ArtboardState[]` -> `elements: ArtboardElement[]`. Read this file first, everything else is downstream of it.

`ArtboardState`: `id`, `name`, `position` (derived, see traps), `size: Size`, `elements`, `backgroundColor`, `backgroundType?: 'solid' | 'gradient'`, `backgroundGradient?: {color1, color2, angle}`, `zoom`, `exportScale?`, `language?`.

`BaseElement` (every element has these): `id`, `type`, `name?`, `position: Point`, `size: Size`, `rotation` (deg), `scale` (multiplier), `opacity?`, `shadow?: ElementShadow`, `blur?`, `animation?: ElementAnimation`, `groupId?`, `groupName?`, `spanArtboards?` and `spanBehind?` (the part past a side edge continues onto the artboard beside it, in front of or behind its elements; never per language; see AGENTS.md rule 2a). `opacity`/`shadow`/`blur` are rendered generically by `elementVisualStyle()` in [src/lib/elementStyle.ts](../src/lib/elementStyle.ts) on a wrapper inside `DraggableElement` (and on the same wrapper in `PreviewDialog`), so a new element type gets them for free in both render sites.

`ElementType` is a 7-way discriminator; each variant's required extras:

| `type` | interface | required beyond BaseElement | notable optionals |
| --- | --- | --- | --- |
| `text` | `TextElementProps` | `content`, `fontSize`, `color`, `fontFamily` | `fontWeight/fontStyle/textDecoration/textAlign/lineHeight/letterSpacing`, `outlineColor/outlineWidth` (an outside outline, a ring of text-shadows built in [textOutline.ts](../src/lib/textOutline.ts); width in fontSize units) |
| `shape` | `ShapeElementProps` | `shapeType: ShapeType` (11 values incl. `custom-polygon`, `custom-svg`), `fillColor`, `strokeColor`, `strokeWidth` | `borderRadius*`, `customPath`, `clipPath`, `innerRadius`, `fillOpacity`, `fillGradient` |
| `device` | `DeviceFrameElementProps` | `deviceType: DeviceType` (31 values, 12 of them iPhones measured from Apple's drawings) | `screenshotSrc`, `screenshotRect {left,top,width,height}` in percent, `styleType: DeviceStyleType`, `pose3d: Device3DPose`, `frameColor3d`, flat-frame `frameColor/frameOpacity/frameStyle/notchColor`, and for `styleType: '3d-studio'` the studio fields `rotation3d {yaw,pitch,roll}`, `finish3d`, `bodyColor3d`, `lens3d`, `light3d`, `glare3d` |
| `image` | `ImageElementProps` | none | `imageSrc`, `objectFit`, `borderRadius`, `skewX/skewY/perspectiveX/perspectiveY/matrix3d` |
| `video` | `VideoElementProps` | none | `mediaId` (Dexie row) or `videoSrc` (URL) as the source, `trimStart/trimEnd`, `durationSeconds` |
| `video-device` | `VideoDeviceElementProps` | `deviceType` | `mediaId`, `posterSrc`, `trimStart/trimEnd`, `objectFit` |
| `gesture` | `GestureElementProps` | `gestureType: GestureType`, `color` | `triggerTime`, `gestureDuration`, `gestureRepeat` |

`device` and `video-device` deliberately do NOT share props: a video device has no `screenshotRect`, no `pose3d`, no `matrix3d`.

### State ownership and the single mutation entry point

[src/components/open-screenshot-generator/OpenScreenshotGeneratorLayout.tsx](../src/components/open-screenshot-generator/OpenScreenshotGeneratorLayout.tsx) (~3400 lines) owns everything: `artboards`, `activeArtboardId`, `selectedElementIdOnActiveArtboard`, `canvasZoom`, `history`, `historyIndex`, `activeProjectId`, `currentProjectName`.

**`handleArtboardsUpdate(updatedArtboards: ArtboardState[])` is the one door.** It (1) runs `calculateArtboardPositions`, (2) `setArtboards`, (3) drops selection if the selected board/element vanished, (4) `db.projects.put(...)` (creating a project id + random name when there is none), (5) `pushToHistory` (deep JSON clone). Every mutation must be a whole new `ArtboardState[]` passed to it. [CanvasArea.tsx](../src/components/open-screenshot-generator/CanvasArea.tsx) receives it as `onUpdateArtboards` and just maps ids.

Undo/redo (`handleUndo`/`handleRedo`) is a plain snapshot stack: `history: ArtboardState[][]`, index moves, `setArtboards(deep clone)`, selection cleared. One `handleArtboardsUpdate` call equals one undo step, so batch multi-element edits into one array (see `convertArtboardsToFormat` in [src/lib/deviceRegistry.ts](../src/lib/deviceRegistry.ts)).

Element creation goes through an imperative ref, not props: `artboardRefs.current[artboardId].addElement(type, subType, dropPosition, styleProps)`. The ref interface is `ArtboardRef` in [Artboard.tsx](../src/components/open-screenshot-generator/Artboard.tsx) (`addElement` + `deleteElementByIdG`); the refs map itself is typed `Record<string, any>`, so TypeScript will not catch a typo there. Palette drags carry `application/artboard-element-type` / `-subtype` / `-styleprops` (JSON) on the DataTransfer.

Copy/paste lives in [src/lib/elementClipboard.ts](../src/lib/elementClipboard.ts): one clipboard for every project, tab and window, kept in localStorage, holding the same transfer Copy to tab carries. A paste lands through `placeElements` ([transfer.ts](../src/lib/tabs/transfer.ts)), with fresh `el_...` ids, groups kept together and translations carried into the target's languages. See "Copy and paste between projects" under Project tabs.

### Persistence

Dexie v3 in [src/database.ts](../src/database.ts), db name `ProjectDatabase`, three tables: `projects: 'id, name, timestamp'` (whole `Project`, artboards inlined as JSON), `operations: 'id, startedAt, status, provider'` (AI run log), `media: 'id, createdAt'` (`MediaAsset` blobs). Large binaries never go in the project row: recordings are `Blob`s in `media`, elements store only `mediaId`, and object URLs are minted/cached per id by [src/lib/mediaStore.ts](../src/lib/mediaStore.ts) (`saveMedia`, `getMediaUrl`, `useMediaUrl`).

Templates are static JSON fetched from `public/data/projects/*.json` by [src/services/projectService.ts](../src/services/projectService.ts), catalogued in [src/lib/templateCategories.ts](../src/lib/templateCategories.ts) (`TEMPLATE_CATEGORIES`, one entry per start-dialog tab, each listing its `files`). Portable export/import (local `.json`, Drive, gists) is [src/lib/account/projectBundle.ts](../src/lib/account/projectBundle.ts): `collectMediaIds` walks `MEDIA_ID_KEYS = ['mediaId', 'screenVideoMediaId']` generically (so legacy fields are picked up too), `serializeProject` pulls those rows out of Dexie as raw `Blob`s, `bundleToJson` is what base64-inlines them for the single-file local export, and `importBundle` restores them under their original ids so element references resolve without rewriting the document.

Three localStorage keys carry the `open-screenshot-generator.` prefix (`.account` in [src/lib/account/store.ts](../src/lib/account/store.ts), `.ai-settings` in [src/lib/ai/providers.ts](../src/lib/ai/providers.ts), `.free-ai-settings` in [src/lib/ai/freeProviders.ts](../src/lib/ai/freeProviders.ts)) and must be read through `readWithLegacyFallback` / `removeWithLegacy` in [src/lib/legacyStorage.ts](../src/lib/legacyStorage.ts) so pre-rename `artboard-studio.` values migrate. Editor-chrome keys keep the `abs-` prefix (e.g. `abs-right-dock-open`) and are read with plain localStorage.

### Adding a NEW element type, end to end

1. [src/types/artboard.ts](../src/types/artboard.ts): add the literal to `ElementType`, add `XxxElementProps extends BaseElement`, add it to the `ArtboardElement` union.
2. `src/components/open-screenshot-generator/elements/XxxElement.tsx`: the renderer. Props follow `{ element, onUpdate, isSelected }` (only the ones you need; `ShapeElement` takes just `element`, `TextElement` also takes `artboardZoom`). Tag editor-only chrome with `data-export-exclude`.
3. [Artboard.tsx](../src/components/open-screenshot-generator/Artboard.tsx): a branch in `useImperativeHandle`'s `addElement` (defaults, size, `styleProps` merge, position clamping) AND a `{element.type === 'xxx' && <XxxElement .../>}` line in the `elements.map` render.
4. [PreviewDialog.tsx](../src/components/open-screenshot-generator/PreviewDialog.tsx): mirror the same render branch in `StaticArtboard` or the element disappears in the preview. This is a second, independent render site, not the export path.
5. [PropertiesPanel.tsx](../src/components/open-screenshot-generator/PropertiesPanel.tsx): a `renderXxxProperties()` plus its line in the `selectedElement.type === ...` block near the bottom, plus a `ELEMENT_PANEL_TITLES` entry if the derived name reads badly.
6. [LayersPanel.tsx](../src/components/open-screenshot-generator/LayersPanel.tsx): a `case` in `getElementIcon` and a branch in `getElementLabel`.
7. [ElementPalette.tsx](../src/components/open-screenshot-generator/ElementPalette.tsx): an entry in `BASIC_TILES` or `PREVIEW_TILES` (or a `DraggableItem` with `type`/`subType`/`styleProps` + a required `libraryId`) so it can be dragged or clicked in.
8. [src/lib/video/videoExport.ts](../src/lib/video/videoExport.ts): if it animates or holds media, extend `analyzeArtboardForVideo`, `projectHasVideoContent` and the `Layer` union; otherwise it still rasterizes fine through the default `sprite` branch.
9. `buildMcpElement` in the layout file and `McpDesignApi` in [src/lib/mcp/desktopMcpServer.ts](../src/lib/mcp/desktopMcpServer.ts): only needed for agent-created elements, and the `add_element` / `add_elements` `inputSchema` enums have to be widened too.

### Traps

- **`ArtboardState.position` is derived, never authored.** `calculateArtboardPositions` overwrites it on every `handleArtboardsUpdate`, laying boards left to right at `ARTBOARD_MARGIN = 15` using `DISPLAY_SCALE_FACTOR = 0.3`. Setting it in a template JSON does nothing.
- **One `handleArtboardsUpdate` call is expensive**: it deep-copies every artboard twice (`pushToHistory`, then the Dexie `put`) and re-renders the studio. Measured on a 3-image board, a 40-step slider drag that committed per tick blocked the main thread for 5.0s; committing once on release blocked 0.5s. **Never wire a slider's `onValueChange` straight to an update.** Hold the value locally and commit on `onValueCommit` (see `ScaleField` in [PropertiesPanel.tsx](../src/components/open-screenshot-generator/PropertiesPanel.tsx)); per-tick commits also flood undo with one step per pixel.
- **`Artboard` keeps a local mirror `const [elements, setElements] = useState(artboard.elements)`**, resynced by an effect on `artboard.elements`. Mutating only the local copy without calling `onUpdateArtboardElements` loses the change on the next parent render, and skips history and the Dexie write.
- **The artboard renders at native px and is CSS-scaled by 0.3.** Sizes, positions, shadows and blur are all in artboard px. Text is the exception: [TextElement.tsx](../src/components/open-screenshot-generator/elements/TextElement.tsx) renders at `fontSize / 0.3` and ignores `element.scale` (scale is only used by the inline editing textarea), while `DraggableElement` still scales the box (`displaySize = size * scale`). Change `fontSize`, keep text `scale` at 1.
- **Mutating without `handleArtboardsUpdate` silently skips the save.** `handleUpdateArtboardSize` pushes history but never writes Dexie; `handleUpdateArtboardDetails` writes Dexie but skips repositioning. Any new handler should call `handleArtboardsUpdate` unless it deliberately wants one of those holes.
- **`handleArtboardsUpdate` auto-creates a project** (`Date.now()` id + random name from `generateRandomProjectName()`) when `activeProjectId` is null, so a stray call from a background effect can persist a junk project.
- **Deliberate bypass during export**: `handleConfirmExport` does a raw `setArtboards` to swap converted formats in and out so history and the saved project stay clean. Copy that pattern for temporary canvas states.
- **PNG export reads the live canvas DOM**, `document.querySelector('[data-artboard-dom-id="..."]')` (the node `Artboard.tsx` renders), in both `captureArtboards` (Export dialog) and `captureArtboardForMcp`. Both unscale the node, run `html-to-image`'s `toPng` with a filter that drops nodes carrying `data-export-exclude` or `data-interaction-handle`, then restore the inline styles. An element that renders only off-DOM (portal, canvas-less) will not export, and an artboard that is not currently mounted cannot be captured at all.
- **Root-absolute public asset paths must go through `withBasePath()`** from [src/lib/basePath.ts](../src/lib/basePath.ts) at render time. Stored/library paths stay canonical without the prefix; `next/image` and `<img>` do not apply `basePath` to a string `src`, so sub-path deploys 404.
- **`useSearchParams` forces the Suspense boundary** in `page.tsx` under `output: 'export'`. Do not remove it, and note `getInitialProjectIdFromUrl()` seeds `isTemplateSelectorOpen` synchronously so the start dialog does not flash on refresh.
- **`migrateVideoDevices()`** ([src/lib/video/migrateVideoDevices.ts](../src/lib/video/migrateVideoDevices.ts)) converts legacy `screenVideoMediaId`-on-device rows and is called from three places: the Dexie project load and the template/data load in the layout, and `importBundle`'s caller in [src/lib/account/index.ts](../src/lib/account/index.ts). Any new load path must call it too.
- **`buildMcpElement` covers all seven element types** (`text`, `image`, `shape`, `device`, `video-device`, `video`, `gesture`) and returns `null` only when a shape or a flat device arrives with no `subType` (which `McpDesignApi.addElement` turns into a thrown error). A gesture takes its kind from `gestureType` or `subType`, and its default box follows the kind: a swipe needs room to travel, a tap ripple is square.

---

## Template system

Templates are plain JSON project files under [public/data/projects/](../public/data/projects/) (156 of them), fetched at runtime by the start dialog. There is **no glob and no manifest file**: a template is discovered only if its filename appears in the `files` array of a category in [templateCategories.ts](../src/lib/templateCategories.ts).

### Where things live

- [public/data/projects/](../public/data/projects/) `<slug>.json` template files, plus loose per-template pictures (no enforced naming: `calora-macros-screen-1.png`, `cvcraft-screen-home.png`, `breathora-bottom-fade.png` all coexist). Older templates keep the PNGs they shipped, for backward compatibility. A new template adds no PNG here: its screens and photos are JPEG (quality 85, progressive, like `repwell-fitness-screen-today.jpg`), and see-through cut-outs go in the Images library under `public/elements/images/`.
- [public/data/projects/previews/](../public/data/projects/previews/) contains one `<slug>.jpg` gallery thumbnail per template, or `<slug>-v2.jpg` (then `-v3.jpg` and on) for a template redrawn after its preview shipped, with the earlier ones kept beside it. The app-screenshots skill's gen-previews.js makes 1400 px previews. Feature Graphic previews are 1024×683 and are generated separately. The 130 `<slug>.png` files beside them are the originals from before the JPEGs: nothing points at them, but older desktop builds and published CLIs download them by name and check their SHA-256, so they stay unchanged (AGENTS.md rule 89).
- [The Pages deploy](../.github/workflows/deploy.yml) also serves the original PNGs from a pinned commit. Older CLI and desktop builds request those URLs and check their bytes against their manifests.
- `app-screens/`, `watch-screens/`, `mac-screens/`, `fg-screens/` reusable skeleton UI screens baked into device mockups
- [templateCategories.ts](../src/lib/templateCategories.ts) the registry: `TEMPLATE_CATEGORIES: TemplateCategory[]` and `ALL_TEMPLATE_FILES`
- [projectService.ts](../src/services/projectService.ts) `loadProjectTemplates()` fetches `${BASE_PATH}/data/projects/<file>` for every catalog entry in parallel and tags each `Project` with `category`
- [OpenScreenshotGeneratorLayout.tsx](../src/components/open-screenshot-generator/OpenScreenshotGeneratorLayout.tsx) owns the picker: `TemplateGallery` (~line 229), the Radix tabs (~line 2340), and `createProjectFromTemplateData` (~line 1001)
- [templateCatalog.ts](../src/lib/ai/templateCatalog.ts) compresses templates into the AI agent's index; [hostedCatalog.ts](../src/lib/ai/hostedCatalog.ts) assembles the published file and its token; [gen-ai-catalog.mjs](../scripts/gen-ai-catalog.mjs) writes `public/data/ai/catalog.txt`
- Authoring/verification scripts live in [.claude/skills/app-screenshots/scripts/](../.claude/skills/app-screenshots/scripts/): `export-templates.js`, `gen-previews.js`, `compose-preview.js`, `gen-app-skeletons.js`, `gen-watch-skeletons.js`, `gen-mac-skeletons.js`, `wire-app-skeletons.js`
- [.claude/skills/template-art/](../.claude/skills/template-art/) draws template art in code (cartoon people with avatars, comic stickers, flat people, album covers, an underwater comic set with a cat diver, and glossy 3D mascots, props and posable footballers with three.js), the demo app screens and the template JSON, and checks app names in the stores. Strutly, Voxlark, Mellowtape, Tanzy, Pollnest, Kikzo, Pawdive and Popsleeve are built with it

### Template JSON shape

Top level: `{ id, name, description, previewImage, timestamp, projectData }`. **`id` and `timestamp` are dead fields**: `projectService` overwrites them with `template_${filenameWithoutExtension}` and `new Date()`. Only `name`, `description`, `previewImage` and `projectData` are read. `projectData` is `ArtboardState[]` (a bare top-level array is also accepted, legacy shape).

Every element type is defined in [artboard.ts](../src/types/artboard.ts). Base fields on all: `id`, `type`, `name?`, `position {x,y}`, `size {width,height}`, `rotation` (degrees), `scale`, plus optional `opacity`, `shadow {x,y,blur,color}`, `blur`, `groupId`, `groupName` (what the Layers panel calls the group, carried on every member), `animation`. Per type: `text` adds `content/fontSize/color/fontFamily/fontWeight/textAlign/lineHeight/letterSpacing`; `shape` adds `shapeType/fillColor/strokeColor/strokeWidth/customPath/specialProps/fillOpacity/fillGradient/innerRadius`; `device` adds `deviceType/styleType/pose3d/frameColor3d/frameColor/screenshotSrc/screenshotObjectFit/screenshotRect/naturalScreenshotWidth/naturalScreenshotHeight`; `video-device` adds `deviceType/posterSrc/mediaId/objectFit/naturalVideoWidth/naturalVideoHeight`; `gesture` adds `gestureType/color/triggerTime/gestureDuration/gestureRepeat`; `image` adds `imageSrc/objectFit/borderRadius`.

Minimal real example, one board of [watch-lavender.json](../public/data/projects/watch-lavender.json):

```json
{
  "id": "template_watch_lavender", "name": "Lavender",
  "description": "App Store Apple Watch screenshots on a soft lavender gradient...",
  "previewImage": "/data/projects/previews/watch-lavender.jpg",
  "timestamp": "2026-07-07T00:00:00.000Z",
  "projectData": [{
    "id": "tpl_watch_lavender_0", "name": "Move",
    "position": { "x": 15, "y": 15 }, "size": { "width": 422, "height": 514 },
    "backgroundColor": "#B9A7F0", "zoom": 1,
    "backgroundType": "gradient",
    "backgroundGradient": { "color1": "#8E86F0", "color2": "#D8B7EA", "angle": 160 },
    "elements": [
      { "id": "b0_w", "type": "device", "name": "Apple Watch",
        "position": { "x": 86, "y": 48 }, "size": { "width": 250, "height": 517 },
        "rotation": -5, "scale": 1,
        "deviceType": "apple-watch", "styleType": "3d-right", "pose3d": "front",
        "frameColor3d": "white",
        "screenshotSrc": "/data/projects/watch-screens/watch-rings-purple.png",
        "naturalScreenshotWidth": 960, "naturalScreenshotHeight": 1176,
        "screenshotObjectFit": "cover",
        "screenshotRect": { "left": 0, "top": 0, "width": 100, "height": 100 } },
      { "id": "b0_h", "type": "text", "name": "Headline",
        "position": { "x": 24, "y": 34 }, "size": { "width": 380, "height": 100 },
        "rotation": 0, "scale": 1, "content": "Move.", "fontSize": 23,
        "color": "#FFFFFF", "fontFamily": "Bricolage Grotesque",
        "fontWeight": "700", "textAlign": "center", "lineHeight": 1.08 }
    ]
  }]
}
```

### Categories, tabs and canvas sizes

Each `TemplateCategory` is one tab. `defaultSize` is what "Start blank" produces on that tab; `previewAspect`/`previewFit`/`gridClassName` drive the card grid.

| id | Tab label | Filename prefix | defaultSize | Files |
|---|---|---|---|---|
| `screenshots` | App Screenshots | none (`tunio-music.json`) | 1206 x 2622 | 114 |
| `apple-watch` | Apple Watch | `watch-*` | 422 x 514 | 6 |
| `mac` | Mac | `mac-*` | 2560 x 1600 | 12 |
| `app-preview` | App Preview Videos | `pv-*` | 886 x 1920 | 6 |
| `play-feature-graphic` | Google Feature Graphic | `fg-*` | 1024 x 500 | 15 |

Canvas-size presets shown in the toolbar's Canvas Size dialog are a separate catalog, [sizePresets.ts](../src/lib/sizePresets.ts) (`CANVAS_SIZE_PRESET_GROUPS`, clamped to `[CANVAS_SIZE_MIN, CANVAS_SIZE_MAX]` = 100 to 5000).

### Recipe: add a new template

1. Author `public/data/projects/<slug>.json` with the prefix for its tab. Include a `"previewImage"` key (step 4 rewrites it in place, but only if the key already exists). Description convention: app-screenshot templates start `"App Store & Play Store screenshots for ..."` (the picker searches name + description, so "App Store" alone made "play store" searches miss).
2. Register the filename in the matching `TEMPLATE_CATEGORIES[].files` array in [templateCategories.ts](../src/lib/templateCategories.ts). This is the only step that makes it appear.
3. Add `{ slug, card, boards, tab? }` to `TEMPLATES` in [export-templates.js](../.claude/skills/app-screenshots/scripts/export-templates.js) if you want the headless export QA loop (`node export-templates.js <outRoot> [slug ...]` with `npm run dev` on :9002), then review the exported PNGs. `card` is the card's visible title text, `tab` the tab label to click first.
4. Add the slug to `SLUGS` (and `SLUG_TAB` for non-first tabs) in [gen-previews.js](../.claude/skills/app-screenshots/scripts/gen-previews.js). The script writes the 1400 px `previews/<slug>.jpg` (or the template's own `-v2` name) and updates `previewImage` in the JSON. It skips a template whose preview is on origin/main, which is never written over (AGENTS.md rule 89). For Feature Graphics, use ffmpeg to letterbox the 1024×500 artboard onto a blurred fill and save a 1024×683 JPEG.
5. Run `npm run gen:ai-catalog` to refresh `public/data/ai/catalog.txt`.
6. Run `npm run gen:template-embeddings` to add the template's vector to `public/data/ai/template-embeddings.json`, the data Quick start's matching model ranks designs with. It needs Chrome with WebGPU and takes about a minute (`-- --models <folder>` reuses model files already downloaded). Skip it and matching turns off for every design, not only the new one, because the shipped vectors no longer fit the catalog.
7. Run `npm run test:unit -- templateSemantics`: "the shipped bank was made from the catalog as it is now" must pass. Commit `catalog.txt` and `template-embeddings.json` with the template.

### Coordinate and sizing rules

- Coordinates are artboard pixels, origin top-left of the board. Element z-order equals array order, later equals on top.
- Text renders at **`fontSize / 0.3` px** ([TextElement.tsx](../src/components/open-screenshot-generator/elements/TextElement.tsx) `displayScaleFactor = 0.3`). A 150px headline is `fontSize: 45`. `letterSpacing` uses the same units.
- `element.scale` multiplies `size` **anchored at the top-left** (`DraggableElement` sets `left/top` from `position` and `width/height` from `size * scale`); only `rotation` is center-origin.
- Screen content goes in the device's `screenshotSrc` with `screenshotObjectFit: "cover"` and `screenshotRect: {0,0,100,100}`, never as an overlay rect. The device clips to the real screen radius and draws the notch above it, and platform swaps then just work.
- 3D devices (`styleType: "3d-left" | "3d-right"` plus `pose3d`, `frameColor3d`) should take the element `size` from the pose's row in [device3dPresets.ts](../src/lib/device3dPresets.ts) (`IPHONE_3D_SIZES`, `ANDROID_3D_SIZES`, `WATCH_3D_SIZES`, `MACBOOK_3D_SIZES`, `IMAC_3D_SIZES`). Those boxes match each pose's projected aspect so the device fills the box instead of letterboxing; keep that aspect (a uniform multiple is fine) and use `scale` for final size.
- `fontFamily` must be a family listed in [fontService.ts](../src/services/fontService.ts) (`GOOGLE_FONTS` + `SYSTEM_FONTS`). Templates in practice use Bricolage Grotesque, DM Serif Display, Oswald.

### Traps

- **Artboard `position` in the JSON is ignored.** `calculateArtboardPositions` re-lays every board at `x = 15 + sum(width * 0.3 + 15)`, `y = 15`. Do not tune it; do not rely on it.
- **Top-level `id` / `timestamp` are ignored** (see above). Templates whose JSON `id` disagrees with the filename, e.g. `mac-terra.json` declaring `"mac-terra-template"`, still load as `template_mac-terra`.
- **Text boxes clip at both top and bottom** because content is a vertically centered flex with `overflow: hidden`. An oversized box also pushes glyphs down into the block below. Size each box to hug its lines: `h ≈ lines * (fontSize/0.3) * lineHeight + 0.32 * (fontSize/0.3)`. A silent horizontal wrap creating one extra clipped line is the single most common template defect; prefer explicit `\n`. `fitTextBox` ([textFit.ts](../src/lib/textFit.ts)) does this arithmetic by measuring, but it only runs on a live user edit, never over authored JSON, so a template still has to ship boxes that fit.
- **The text renderer ignores `element.scale`**, so scaling a text element shrinks the box but not the glyphs. Scale text by multiplying `fontSize` and `size` together.
- **Any `animation` field, `gesture` element, `video-device`, or sourced `video` element flips the whole project to the App Preview video export dialog** (`projectHasVideoContent` in [videoExport.ts](../src/lib/video/videoExport.ts)). Do not sprinkle `animation` onto a screenshot template.
- **The `app-preview` category is hidden from the AI agent and from MCP `list_templates`** via `AGENT_EXCLUDED_CATEGORIES` in [templateCatalog.ts](../src/lib/ai/templateCatalog.ts), because those mockups need a user-supplied recording. Every catalog path goes through `agentUsableTemplates`, so the filter cannot be bypassed by calling `buildTemplateCatalog` or `buildHostedCatalog` directly.
- **After any template or `previewImage` edit, run `npm run gen:ai-catalog`.** The first line of `catalog.txt` is `VERIFICATION-TOKEN: abs-<fnv1a of the body>`, recomputed in the browser from the client's own templates; a stale file silently drops the agent's URL mode back to inline prompts. Run `npm run gen:template-embeddings` too: a template whose text changed, or that has no vector, turns Quick start's matching model off for every design.
- **Element ids in template JSON are a public API.** The AI agent plan, MCP `create_project_from_template`, and `buildTemplateCatalog` address text and device slots by these hand-authored ids. Renaming an id breaks fills silently (they degrade into warnings, not errors).
- **`previewImage` containing `placehold.co` (or being absent) switches the card to `object-cover`**; real strip previews render `object-contain`. Paths are root-relative and routed through `withBasePath` for the GitHub Pages sub-path deploy, so never hardcode a basePath in the JSON.
- **Radix keeps inactive tab panels mounted.** Any headless harness that searches for a template card must scope to `[role="tabpanel"][data-state="active"]`, or it opens a hidden card from another tab.

---

## The AI design agent: prompt pipeline

Turns "put my screenshots in a dark template and write copy for Droply" into a real `Project`. The model **only fills slots**: it never emits element trees, SVG, or coordinates, so a hallucinated answer degrades into an odd project instead of a broken canvas. Everything lives in [src/lib/ai/](../src/lib/ai/). Design rationale is in [docs/AI-AGENT.md](../docs/AI-AGENT.md); read it before touching prompts (its `PROMPT_BUDGETS` troubleshooting entry is stale, see below). The Claude Code tab is not part of this pipeline: its agent edits the open project through the MCP tools, see [The Claude Code agent](#the-claude-code-agent-desktop-only).

### End to end flow

1. User uploads screenshots in [ScreenshotUploader.tsx](../src/components/open-screenshot-generator/start/ScreenshotUploader.tsx); [imageUtils.ts](../src/lib/ai/imageUtils.ts) makes each one an `UploadedScreenshot` with two data URLs: `dataUrl` (long edge 2796, stored in the project) and `aiDataUrl` (long edge 1024, JPEG q0.8, sent to the model).
2. [AgentStartScreen.tsx](../src/components/open-screenshot-generator/start/AgentStartScreen.tsx) is the orchestrator. It builds the catalog and picks a strategy per mode.
3. Catalog: [templateCatalog.ts](../src/lib/ai/templateCatalog.ts) `buildTemplateCatalog()` -> `CatalogEntry[]`, then [aliasCatalog.ts](../src/lib/ai/aliasCatalog.ts) `buildCatalogArtifacts()` -> `{ catalogText, aliasMap, shortlistIds, hasDetail }`.
4. Prompt: [promptBuilder.ts](../src/lib/ai/promptBuilder.ts) is one builder, `buildUnifiedPrompt`, behind thin wrappers: `buildSystemPrompt` + `buildUserPrompt` (API mode), `buildRelayPrompt` (inline catalog, used by web-session and free modes), `buildUrlRelayPrompt` (hosted URL: adds the `sourceToken` field and the `CANNOT_FETCH` sentinel). `buildCompactRelayPrompt` still exists but nothing calls it.
5. Model call: `generateObject` in [generatePlan.ts](../src/lib/ai/generatePlan.ts) (API), `runFreeProvider` in [freeProviders.ts](../src/lib/ai/freeProviders.ts), or `runViaEmbeddedWebview` in [webSessionDesktop.ts](../src/lib/ai/webSessionDesktop.ts).
6. Reply: `extractJsonCandidates` ([jsonExtract.ts](../src/lib/ai/jsonExtract.ts)) -> `resolveAliases(raw, aliasMap)` -> `AgentPlanSchema.safeParse` -> `buildProjectFromPlan` ([buildProjectFromPlan.ts](../src/lib/ai/buildProjectFromPlan.ts)) -> `BuildResult { project, warnings, summary }` -> `PlanSummary` card -> `onCreateProject`.

### The plan schema, field by field

[agentPlanSchema.ts](../src/lib/ai/agentPlanSchema.ts). `AgentPlanObjectSchema` is what goes to the provider as JSON Schema; `AgentPlanSchema` adds `.superRefine` cross-field rules and is what validates every reply. Top level: `action: 'use-template' | 'generate-new'`, `reasoning: string|null`, `projectName: string`, `templateId: string|null`, `screenshotPlacements[]`, `textOverrides[]`, `newDesign: object|null`.

- `screenshotPlacements[]`: `{ screenshotIndex: int, artboardIndex: int, deviceElementId: string|null }`. `null` means "first unclaimed device frame".
- `textOverrides[]`: `{ artboardIndex: int, elementId: string, text: string }`.
- `newDesign`: `{ themeName, canvas: AGENT_CANVASES, deviceType: NEW_DESIGN_DEVICE_TYPES, fontFamily: AGENT_FONTS, artboards[] }`.
- `newDesign.artboards[]`: `{ name, headline, subheadline: string|null, layout: LAYOUT_VARIANTS, screenshotIndex: int|null, backgroundType: 'solid'|'gradient', backgroundColor1, backgroundColor2: string|null, backgroundAngle: number|null, textColor }`.
- Refinements reject only three things: `use-template` with no `templateId`, `generate-new` with no `newDesign`, and `newDesign.artboards` empty.
- Enum sources: `AGENT_CANVASES` (must be `TEMPLATE_CATEGORIES` ids), `NEW_DESIGN_DEVICE_TYPES` (must be real `DeviceType`s), `LAYOUT_VARIANTS`, `AGENT_FONTS` (must be families [fontService](../src/services/fontService.ts) actually loads), and `AGENT_LIMITS = { maxScreenshots: 20, maxNewDesignArtboards: 6, maxTextLength: 200 }`.

**Hard schema constraints (OpenAI strict structured output is the strictest consumer):** every key must be present, optionality via `.nullable()` never `.optional()`, no `.min()/.max()/.regex()`, no `z.record`, no `z.discriminatedUnion`. Bounds live in the builder instead (`clampText`, `clampName`, `safeHex`, `clamp`), which has to sanitize pasted chat JSON anyway.

### Keeping the prompt small

The naive full catalog is ~62k chars and fails silently three ways: ChatGPT free bounces messages over ~4k chars, Ollama/LM Studio truncate at their `num_ctx`, and paid APIs pay ~16k input tokens per run. Mitigations, all in [aliasCatalog.ts](../src/lib/ai/aliasCatalog.ts):

- **Positional refs.** Real element ids never appear in a prompt. Templates are `t<n>` (index over the *filtered* entry list), device slots `d<k>`, text slots `x<k>`, both numbered from 0. `AliasMap` holds `templates`, `refsByTemplateId`, `devices["t3.d0"]`, `texts["t3.x0"]`. `resolveAliases()` rewrites the reply back to real ids **before** zod. Slot numbers run **across the whole template**, not per artboard, so a ref survives a miscounted `artboardIndex`.
- **Prefilter.** `rankTemplates()` scores every template with no model call: category inferred from upload aspect ratio (`inferCategory`, mac band is deliberately narrow at 1.4 to 1.7), `|deviceSlots - screenshotCount|` penalty, keyword overlap minus `STOPWORDS`, and `+100` when the instruction names the template. Top 8 get full slot detail, everything else gets one summary line and cannot have its text rewritten.
- **Degradation ladder, currently dormant.** `SERIALIZE_LEVELS` (6 rungs) shrinks shortlist size, text snippet length, and descriptions until `budgetChars` is met; the last rung is a terse index only (`t12|Droply Habits|scr|3/3`) and sets `hasDetail: false`. No caller passes `budgetChars` today, so every run serializes at rung 0 (shortlist 8). `hasDetail` is likewise inert: `buildCompactRelayPrompt` takes it as `_hasDetail` and ignores it, and the "leave textOverrides empty for it" instruction is emitted by the catalog text itself, not the prompt.

There is no per-provider prompt cap in the code: `PROMPT_BUDGETS` and `buildBudgetedRelay` were removed from AgentStartScreen, and only [docs/AI-AGENT.md](../docs/AI-AGENT.md) and the gpt4free-provider-sync skill still mention them.

### Provider tiers

| Mode | Entry point | Catalog delivery | Notes |
|---|---|---|---|
| "Free, use my account" (web session) | `runWebSession` -> [webSessionDesktop.ts](../src/lib/ai/webSessionDesktop.ts), sites in [webAdapters.ts](../src/lib/ai/webAdapters.ts) | hosted URL first, inline compact on fallback | Desktop only (Tauri webviews) |
| "Free, built in" (keyless) | `runFreeMode` -> [freeProviders.ts](../src/lib/ai/freeProviders.ts): `pollinations`, `ollama`, `lmstudio` | inline compact always | Desktop only, needs `tauri-plugin-http` to dodge CORS |
| "Use my API key" | `runApiMode` -> [generatePlan.ts](../src/lib/ai/generatePlan.ts), registry in [providers.ts](../src/lib/ai/providers.ts) | inline compact always, plus a real JSON Schema | `anthropic` needs `anthropic-dangerous-direct-browser-access`; `openrouter` and `compatible` must use `.chat()` |

**Any OpenAI-compatible endpoint (`compatible`).** The fifth provider is the escape hatch for a subscription we ship no entry for: the user names the base URL, the model id and (unless it is a local server) a key. `COMPATIBLE_PRESETS` in [providers.ts](../src/lib/ai/providers.ts) is a list of ready-made URLs, nothing more, and every field it fills stays editable. Three things make it work where a plain `createOpenAI` would not:

- **The endpoint is asked what it serves.** `listCompatibleModels()` reads `<base>/models`, because a model id typed from memory is the likeliest way to get a 404 that reads like an outage.
- **The request does not go through the browser.** Every call with a custom base URL uses `bridgeFetch` from [httpBridge.ts](../src/lib/ai/httpBridge.ts), which is `tauri-plugin-http` on desktop and so is not subject to CORS. Most third party hosts, and every localhost runtime, send no CORS headers for our origin. The scope in [capabilities/default.json](../src-tauri/capabilities/default.json) allows `https://*` for exactly this reason: the host is unknowable when that file is written. A scope refusal still falls back to the webview fetch, and note that tauri-plugin-http rejects with a plain **string**, not an Error, so any `instanceof Error` check on it silently misses (see `messageOf` in httpBridge.ts).
- **A schema is not assumed.** Plenty of compatible servers answer `response_format: json_schema` with a 400, or ignore it and reply in prose. `generatePlan` retries the run as a plain `generateText` turn carrying `buildJsonReplyInstruction()`, and mines the reply with `extractJsonCandidates`. The verdict is remembered in `localStorage` under `agent-endpoint-json:<baseUrl>|<model>` (per model, because a gateway serves one model that enforces schemas beside one that cannot), and the negative one is stamped and expires after 7 days, so a single 502 cannot pin an endpoint to the weaker path for good. It is only written when the failure was `bad-request`: a 5xx or a badly built plan says nothing about what the endpoint supports. The named providers never fall back at all, because a failure there is a real failure.
- **A key belongs to a host, not to the provider slot.** `keys.compatible` would be one slot for what is really any number of providers, so a key stored there would follow the user to the next endpoint they typed. Custom-endpoint keys live in `AiSettings.compatibleKeys`, keyed by host, and the panel swaps the field's contents whenever the endpoint changes (`adoptEndpoint`, on preset change and on blur of the URL field, never per keystroke).

A base URL is also settable for the four named providers (an "Advanced" field), for a proxy or a gateway. Setting one on `openai` switches it from the Responses API to `.chat()`, because a clone almost never implements the former.

**Hosted catalog (URL mode).** [hostedCatalog.ts](../src/lib/ai/hostedCatalog.ts) builds `public/data/ai/catalog.txt` whose first line is `VERIFICATION-TOKEN: abs-<fnv1a of body>`. The prompt tells the model to echo it as `sourceToken`; the client rebuilds the same file in the browser to know the expected token. `verifyHostedCatalog()` preflights (6s) so "provider cannot browse" is never confused with "catalog not deployed / stale". Verdicts cache in `localStorage` under `agent-url-fetch:<provider>` as `<capability>|<token>|<epochMs>`, `fail` expires after 7 days, and only an explicit `CANNOT_FETCH_SENTINEL` reply caches `fail`.

**Regenerating the catalog.** [scripts/gen-ai-catalog.mjs](../scripts/gen-ai-catalog.mjs) esbuild-bundles the real `src/lib/ai` serializers and re-implements `projectService.loadProjectTemplates` (same `TEMPLATE_CATEGORIES` order, `template_<basename>` ids, name/description/previewImage fallbacks). Run `npm run gen:ai-catalog` after **any** change to template JSON, [templateCategories.ts](../src/lib/templateCategories.ts), `AGENT_EXCLUDED_CATEGORIES`, or the serializers. `npm run build` runs it; `npm run dev` and `npm run tauri:dev` do **not**.

### JSON recovery and validation

`extractJson` / `extractJsonCandidates` try, in order: every fenced code block (` ```json ` or bare ` ``` `), each brace-balanced top-level `{..}` span (string-aware, so braces inside strings do not confuse it), first `{` through last `}`, then the raw text. Duplicates are deduped by `JSON.stringify`. Callers iterate candidates and keep the first that validates *and* builds, because Gemini sometimes returns two drafts and reasoning models (GLM) prefix an empty skeleton plan. Failure surfaces through `formatPlanIssues(error, n)` as `screenshotPlacements[2].screenshotIndex: Expected number, received string`.

The builder throws only on an unresolvable template id or an empty template list (templates still loading). `resolveTemplate` matches by normalized id, then exact name, then prefix either way. Bad indices, missing frames, and unknown text ids become `warnings[]` strings shown on the confirmation card. Unplaced screenshots are auto-dropped into remaining free frames in reading order; `findTextElement` falls back to searching every artboard.

### Operation tracing

Every run creates an `OperationRecorder` ([operationLog.ts](../src/lib/ai/operationLog.ts)) persisted to Dexie table `operations` (`id, startedAt, status, provider`, added in [src/database.ts](../src/database.ts) v2, unchanged through v3). `TimelineEntry.kind` is `stage | message | screenshot | note | error`; `detail` is clamped to 200k chars, rows pruned to the newest 60. Surfaced by the info icon on the error alert and "Recent runs" ([OperationTimelineDialog.tsx](../src/components/open-screenshot-generator/start/OperationTimelineDialog.tsx), [RunHistoryDialog.tsx](../src/components/open-screenshot-generator/start/RunHistoryDialog.tsx)); `renderOperationReportHtml` ([operationReport.ts](../src/lib/ai/operationReport.ts)) exports one self-contained HTML file.

### Recipe: add a field to the plan

1. [agentPlanSchema.ts](../src/lib/ai/agentPlanSchema.ts): add it with `.nullable()`, no `.min/.max/.regex`. Add any new enum as a `as const` array so prompts can `.join()` it.
2. [promptBuilder.ts](../src/lib/ai/promptBuilder.ts): add it to the JSON literal at the end of `buildUnifiedPrompt`, and to the Rules block if it needs explaining. One builder serves every mode, so that is the only edit; API mode additionally gets the shape enforced by the JSON Schema `generateObject` derives from `AgentPlanObjectSchema`.
3. [buildProjectFromPlan.ts](../src/lib/ai/buildProjectFromPlan.ts): consume it, clamp/repair it, push a `warnings` entry when the model got it wrong. Update `mockPlan()` fixtures.
4. A new `LAYOUT_VARIANTS` entry also needs a row in **both** `PORTRAIT_RECIPES` and `LANDSCAPE_RECIPES` in buildProjectFromPlan.ts (they are `Record<LayoutVariant, Recipe>`, so `npm run typecheck` catches a missing one).
5. If it touches slot naming or serialization, rerun `npm run gen:ai-catalog` and redeploy.
6. `npm run typecheck` and exercise both `use-template` and `generate-new`.

### Gotchas

- `resolveAliases` must run **before** `safeParse`. Running it after leaves refs in the plan: `resolveTemplate` throws `No template called "t12"` and the whole run fails, and every `textOverride` still pointing at an `x<k>` ref is dropped with a warning.
- `t<n>` refs index `agentUsableTemplates(templates)`, which filters `AGENT_EXCLUDED_CATEGORIES` (`app-preview`). Adding or removing an excluded category renumbers every ref and invalidates the deployed `catalog.txt` token.
- The token hashes the file body, which includes preview URLs built from `PUBLIC_SITE_URL` (`NEXT_PUBLIC_SITE_URL`). A client built with a different site URL than the build that wrote `catalog.txt` computes a different token, the preflight reports `stale`, and URL mode silently falls back to inline.
- `public/data/ai/catalog.txt` is pinned `text eol=lf` in [.gitattributes](../.gitattributes) because it is compared byte-for-byte against a browser rebuild. `core.autocrlf` silently kills URL mode.
- If `buildCatalogArtifacts` throws, both AgentStartScreen and generatePlan fall back to `serializeCatalog`, which prints **real** element ids and leaves the alias map undefined. Refs stop existing for that run; replies quoting real ids still work.
- A custom endpoint's failure to honour the JSON Schema is retried as text, but only for a custom endpoint (`mayFallBack` is `endpoint.length > 0`). Giving the named providers the same retry would turn a real 400 into two requests and a vaguer error.
- `normalizeBaseUrl` trims a pasted `/chat/completions` tail and adds a missing scheme, and it runs on **every** read of the setting, not just on save: an endpoint stored by an older build is not normalized.
- Send `shot.aiDataUrl` to models, never `shot.dataUrl`. Twenty full-res uploads (2796px long edge) blow every provider's request cap.
- In web-session mode images attach on the **first** send only (`imagesSent` flag): the URL to inline fallback reuses the same conversation, so re-attaching duplicates the uploads.
- `applyScreenshot` deliberately leaves `screenshotRect` alone. Overwriting it undoes the template author's crop.
- `canvasSize()` looks a canvas id up in `TEMPLATE_CATEGORIES` and silently falls back to `TEMPLATE_CATEGORIES[0]` (`screenshots`). An `AGENT_CANVASES` value with no matching category id produces a wrong-size artboard with no error.
- A font added to `AGENT_FONTS` that [fontService.ts](../src/services/fontService.ts) does not load renders as a system fallback with no warning.
- `getDeviceDescriptor` falls back to the `custom` descriptor (`nativeAspect: 9/16`) for an unknown id, so a `NEW_DESIGN_DEVICE_TYPES` entry with no [deviceRegistry.ts](../src/lib/deviceRegistry.ts) row is sized at the wrong aspect instead of failing loudly.
- Generated text uses `fontSize = clamp(round(canvasWidth * 0.033), 12, 48)` because `TextElement` renders glyphs at `fontSize / 0.3` px. Do not "fix" that ratio.
- [src/ai/genkit.ts](../src/ai/genkit.ts) and [src/ai/dev.ts](../src/ai/dev.ts) are dead starter scaffolding (only the unused `genkit:dev` / `genkit:watch` npm scripts reference them). Nothing in the app imports them; the agent does not use Genkit. Do not add flows there.

---

## Web session mode: driving a logged-in Claude/ChatGPT/Gemini account

The free "use my own account" AI path. The desktop app opens each provider site in its own hidden Tauri window, the user signs in there once, and an injected agent drives the page DOM on-device. No API key, no server, no cookies leaving the machine. Same idea as gpt4free's nodriver providers, except the Chromium is the one the app already ships. A companion MV3 extension does the same for the web build and shares the exact same driver and selectors.

### Who does what

| Layer | File | Role |
| --- | --- | --- |
| Selector registry | [webAdapters.ts](../src/lib/ai/webAdapters.ts) | Single source of truth: `WebProviderId` union, `WEB_ADAPTERS`, `WEB_PROVIDERS`, `WEB_PROVIDER_IDS`, `adapterForHost()`, `extensionMatchPatterns()`, `WEB_EVENT_CHANNEL = 'abs-web-event'` |
| DOM driver | [webDriverCore.ts](../src/lib/ai/webDriverCore.ts) | Transport-free: `runSession(config, {prompt, images}, hooks)`, `detectLoginState()`, `DriverError`. Runs inside the provider page |
| Desktop agent | [webAssistantAgent.ts](../src/lib/ai/webAssistantAgent.ts) | Wraps the driver in Tauri events, installs `window.__absAgent = {dispatch, cancel}`. Bundled to `src-tauri/assistant/agent.js` |
| Rust shell | [web_session.rs](../src-tauri/src/web_session.rs) | Owns the `assistant-<id>` windows, the per-provider job queue, `abs_web_start/cancel/login/close/clear_sessions/capture` |
| Desktop client | [webSessionDesktop.ts](../src/lib/ai/webSessionDesktop.ts) | `runViaEmbeddedWebview()`, `loginToProvider()`, `closeProviderWindow()`, `clearWebSessions()`, `BridgeStage`, `BridgeError` |
| UI | [WebSessionModePanel.tsx](../src/components/open-screenshot-generator/start/WebSessionModePanel.tsx), [AgentStartScreen.tsx](../src/components/open-screenshot-generator/start/AgentStartScreen.tsx) | Panel renders straight from `WEB_PROVIDER_IDS`; `runWebSession()` orchestrates the run |
| Extension | [extension/](../extension/) | `src/bridge.ts` (content script in the app page), `src/background.ts` (tab routing, derives its site table from `WEB_ADAPTERS`), `src/adapters/<id>.ts` (one-line `registerAdapter('<id>')`) |

Two channels, and the page gets no Tauri commands (the assistant capability grants `core:event:allow-emit` and nothing else). Rust to page: `window.eval("window.__absAgent && window.__absAgent.dispatch({...})")`. Page to Rust and to the frontend: Tauri events on `abs-web-event`, payload `{type, requestId, provider, stage?, text?, code?, message?, loggedIn?}` where `type` is `ready | progress | result | error` (Rust additionally synthesises `need-login`). The agent is injected as an `initialization_script`, so it runs before the site's own scripts on every navigation.

Flow: `abs_web_start` always inserts a `PendingJob` into `WebSessionState.pending` (keyed by provider, one at a time), creates the window hidden unless `settings.show_assistant_window`, and evals immediately only if the window already existed. Each agent `ready{loggedIn:true}` re-dispatches the queued job; `ready{loggedIn:false}` makes Rust `show()` the window and emit `need-login`. The entry is cleared only by a `result`/`error` whose code is not `not-logged-in`, by `abs_web_cancel`, by `abs_web_clear_sessions` (which drains every provider), or by `WindowEvent::Destroyed`. The last two emit a synthetic `cancelled` error so the frontend stops waiting.

### Adapter contract

`WebAdapter`'s selector fields are **lists of CSS selectors tried in order, first match wins**, so a redesign is normally one new entry rather than new code. Required: `composer`, `fileInput` (an empty list means "no attachments"), `send`, `streaming`, `assistantMessage`. Optional selector lists: `attachMenu` (clicked before hunting for the file input) and `loggedOut` (matched with `pickVisible`, so a hidden sign-in anchor never counts as signed out). Two optional fields are functions that run in the page instead of matching selectors: `probeAuth?: () => 'in' | 'out' | null` (authoritative in-page auth read that beats every DOM race; ChatGPT parses `script#client-bootstrap`'s `authStatus`) and `isGenerating?: () => boolean` (text-based in-progress probe for reasoning models, OR'd into `waitForReply`'s streaming check). `id`, `label`, `url`, `host`, `hosts` and `tested` are plain identity fields.

### Adding a new web provider

Six places. Miss one and it half-breaks, usually silently.

1. [webAdapters.ts](../src/lib/ai/webAdapters.ts): add the id to `WebProviderId` and an entry to `WEB_ADAPTERS`, with `tested: false`. Everything else derives from this file.
2. [web_session.rs](../src-tauri/src/web_session.rs): add `("<id>", "<fresh-chat-url>")` to the `PROVIDERS` array. **The desktop window opens from this map, not from webAdapters**; omit it and `abs_web_start` fails with `unknown provider <id>`.
3. `extension/src/adapters/<id>.ts`: one line, `registerAdapter('<id>');` (copy [claude.ts](../extension/src/adapters/claude.ts)).
4. [extension/manifest.json](../extension/manifest.json): add `https://<host>/*` to both `host_permissions` and `web_accessible_resources[0].matches`, and add the provider to the `description` list.
5. [package.json](../package.json) `build:extension`: append `extension/src/adapters/<id>.ts`. The esbuild input list is explicit, not a glob, so a new adapter file is otherwise never built.
6. [src-tauri/capabilities/assistant.json](../src-tauri/capabilities/assistant.json): add `https://<host>/*` to `remote.urls`. See the trap below.

Then run `npm run build:assistant-agent`, `npm run build:extension`, `npm run typecheck`. Nothing in the UI needs touching: the panel maps over `WEB_PROVIDER_IDS` and shows a "beta" badge for `tested: false`, and every provider receives the same prompt (`buildUnifiedPrompt` in [promptBuilder.ts](../src/lib/ai/promptBuilder.ts)), with no per-provider prompt cap.

### Traps

- **agent.js is `include_str!`'d into the exe at compile time** ([web_session.rs](../src-tauri/src/web_session.rs) `const AGENT_JS`). Editing webAssistantAgent/webDriverCore/webAdapters does nothing until `npm run build:assistant-agent` **and** a Rust rebuild. `src-tauri/assistant/agent.js` is gitignored and listed in [.taurignore](../src-tauri/.taurignore) precisely so regenerating it does not restart `tauri dev`, which means a running dev session never picks it up: restart it.
- **A missing `remote.urls` entry fails with zero symptoms.** Tauri only allows `core:event:allow-emit` from whitelisted remote origins, and the agent's `send()` swallows the emit rejection. The agent installs, boots and drives the page, but no event reaches the shell, so no `ready` fires, the queued job never dispatches, and the run hangs. Capabilities are compiled in by tauri-build, so this needs a rebuild too.
- **Any Tauri command that builds a window must be `async fn`.** Sync commands run on the main thread and `WebviewWindowBuilder::build()` deadlocks there on Windows: blank window, dead X button, frozen app.
- **Login detection is tri-state on purpose** (`LoginState = 'in' | 'out' | 'unknown'`). Reporting `unknown` as signed-out makes a slow-but-signed-in cold start flash the hidden window open then closed, so the agent's boot loop emits `ready{loggedIn:false}` only on a definite `out`, or once after a 30 s stall (`REVEAL_AFTER_STALL_MS`, so a genuinely stuck page still gets a window), and never while a dispatch is `running`. `detectLoginState` checks `probeAuth` first, then `loggedOut`, then `composer`, because several sites serve a working composer while signed out (claude.ai's `/logout` decoy, ChatGPT's anonymous page); when `loggedOut` is set it also gives those markers a 1500 ms grace after finding a composer.
- **Never use a generic `a[href*="login"]`-style `loggedOut` marker.** It false-positives and locks signed-in users out. (claude is the deliberate exception: `a[href*="/login"]` is the only thing marking its logged-out decoy composer, and `pickVisible` keeps hidden anchors from counting.) Leaving `loggedOut` unset is the correct choice for guest-capable sites (glm does exactly that; perplexity keeps only the transient `login-modal`, where presence means out and absence proves nothing): a real wall then surfaces as a composer timeout instead.
- **The initialization script runs in child iframes too.** `boot()` returns unless `window.top === window`; without that the agent booted inside Gemini's same-origin `/_/bscframe` helper, stalled, and emitted a bogus `need-login` mid-run.
- **Progress must not clear the queued job**, and a `not-logged-in` error must not either. Both are what let a run survive a mid-run redirect to a login wall and resume after the manual sign-in.
- **A finished run re-dispatches a *different* queued job itself.** The agent's one-run-at-a-time guard silently drops a dispatch while it is busy, so cancel-then-immediate-retry would otherwise wait forever on a logged-in SPA page that never fires another `ready`. The `result`/`error` arm of `on_agent_event` evals the pending job whenever its `request_id` differs from the run that just ended.
- **Re-dispatch on `ready` means sites that hard-navigate mid-run get the prompt re-sent** (Copilot does this after its first anonymous message). Accepted, bounded by the frontend timeout.
- `abs_web_cancel` is sequenced after the `abs_web_start` invoke settles (`startInvoked` in webSessionDesktop.ts). A cancel that overtakes the start finds nothing to remove and the job later runs as a ghost, posting into the user's real account.
- **Screenshots and cookie clearing are Windows-only.** `abs_web_capture` uses WebView2 `CapturePreview` (renders even while the window is hidden) and `abs_web_clear_sessions` uses `ICoreWebView2_2::CookieManager().DeleteAllCookies()`; both return an error elsewhere. `captureProviderScreenshot()` swallows that into `null` (a screenshot is never load-bearing), but `clearWebSessions()` rejects and the caller has to surface it. Clearing is deliberately cookies-only, never `clear_all_browsing_data`, which would wipe the IndexedDB holding the user's projects and run history.
- `extension/src/protocol.ts` claims to mirror `src/lib/ai/extensionBridge.ts`; that file no longer exists. The extension is the web-only fallback path and is not currently wired into the app UI (nothing in `src/` references its message protocol).

### Debugging without disturbing a running `tauri dev`

The user usually has one running, holding port 9002 and `target/debug/*.exe`. Never kill it. Build to a scratch `CARGO_TARGET_DIR` and run `npx tauri dev --no-watch --config <json>` with `beforeDevCommand: ""` plus `devUrl: http://localhost:9002` to reuse their dev server, and set `WEBVIEW2_USER_DATA_FOLDER` to a scratch dir (both instances otherwise contend over one WebView2 profile and `build()` fails intermittently). Enumerate windows by PID or by `ExecutablePath -like "<scratch dir>*"`, never by process name: both instances share one exe name. Launch with `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=<free high port>` and every webview (main plus each `assistant-<id>`) appears as a CDP target on one endpoint; drive commands from the main target with `window.__TAURI_INTERNALS__.invoke(...)`. Note that `settings.json` in `app_config_dir` is shared with the user's real install, so the scratch instance inherits their `showAssistantWindow`. Per-run timelines with per-stage screenshots land in IndexedDB via [operationLog.ts](../src/lib/ai/operationLog.ts) and are readable from the start screen's Recent runs dialog, which is usually faster than live-driving anything.

---

## Local MCP server (desktop only)

The Tauri build can host a Model Context Protocol server so an external client (Claude Code, Claude Desktop, Cursor, VS Code Copilot) drives the real editor: create artboards, add elements, fill templates, export PNGs. Web builds have none of this, every entry point is behind `isTauri()`.

### Transport and opt-in

- Streamable HTTP, JSON only, at `http://127.0.0.1:<port>/mcp`. `DEFAULT_PORT = 8722`, scanning upward `PORT_SCAN = 20` ports if busy ([mcp_server.rs](../src-tauri/src/mcp_server.rs)).
- **Off by default.** The only switch is the native menu item **Settings > "Run MCP server for external AI tools"** (`MENU_ID_MCP_SERVER` in [settings.rs](../src-tauri/src/settings.rs)). It persists `mcpServerEnabled` in the shared `settings.json` and `mcp_server::register` restores it at launch. There is no in-app toggle: [McpServerStatus.tsx](../src/components/open-screenshot-generator/McpServerStatus.tsx) is a read-only pill plus a setup dialog.
- **The app's own Claude Code agent starts it too**, switch or not, through `ensure_running`. With the switch off the server answers only requests carrying that agent's bearer token. See [The Claude Code agent](#the-claude-code-agent-desktop-only).
- `POST` is the only real verb: `GET /mcp` returns 405 (no server to client SSE stream is ever opened), `DELETE` 200, `OPTIONS` 204, JSON-RPC notifications (method, no id) get 202 without being bridged. Body cap `MAX_BODY = 32 MiB`.

### Rust owns the socket, the frontend owns the tools

A webview cannot listen on a port, and all design state lives in React, so each JSON-RPC **request** is relayed:

1. `bridge_request` emits `abs-mcp-request` to the `main` window with `{ callId, message, nonce, agent, folders }`, then blocks on an `mpsc` receiver registered in `McpState.pending`. The listener reads the nonce through `abs_mcp_bridge_nonce` before it subscribes and drops, without answering, any request that does not carry it. `agent` is whether the request carried the app's own Claude Code token (`Authorization: Bearer <agent_token>`), worked out in `handle_request` whatever the Settings switch says: it is the only way the page can tell the built-in agent from any other client. `folders` is true for an agent request while a process that reads code folders is alive (`!live_folders(app).is_empty()`), stamped by Rust as the request is bridged with no `McpState` lock held, so the page's web link guard does not depend on what the page believes about its own process. A process stays in the sessions map until its wait thread sees it exit, so its last calls still carry true. Each item of a batch is bridged, and stamped, on its own.
2. [desktopMcpServer.ts](../src/lib/mcp/desktopMcpServer.ts) `startDesktopMcpBridge(getApi)` listens on that event, runs the request through `createSerialMcpRunner` (which calls `runMcpRequest`, then `handleMcpMessage`, both with `ctx = { agent, folders }`, each `true` only when the payload says exactly `true`), and calls the `abs_mcp_respond` command with `{ callId, response }`, which unblocks the HTTP handler. `ToolDef.run(args, api, ctx)` gets the context as its third argument. The web relay bridge ([relayBridge.ts](../src/lib/mcp/relayBridge.ts)) uses the same runner and, like the headless CLI bridge, passes `agent: false`.
3. Server on/off changes are broadcast as `abs-mcp-status` (`{ running, port, url, nonce }`), and `listenMcpStatus` drops one without the bridge nonce, since a forged status would put its URL into the setup guides; commands are `abs_mcp_start`, `abs_mcp_stop`, `abs_mcp_status`, `abs_mcp_respond`, `abs_mcp_write_png`. All five are registered in [lib.rs](../src-tauri/src/lib.rs).

Rust never sees a tool schema. `handleMcpMessage` answers `initialize` / `ping` / `tools/list` / `tools/call` only.

### Tools (all in the `TOOLS` array)

- Artboards: `list_artboards`, `get_artboard`, `create_artboard`, `set_active_artboard`, `update_artboard` (rename/resize/reorder), `delete_artboard`, `duplicate_artboard`, `set_background`
- Elements: `add_element`, `add_elements` (atomic batch), `update_element`, `delete_element`, `reorder_element`, `measure_element`, `group_elements`, `transform_elements`, `align_elements`, `distribute_elements`
- App Preview videos: `list_preview_scenes`, `add_preview_scene` (a whole finished board), `set_animation`, `set_preview_duration`, `get_preview_timeline`, `upload_recording`, `list_recordings`
- Templates and projects: `list_templates`, `get_template`, `apply_template` (replaces the OPEN project's boards with a filled template copy, one undo step, same project id), `create_project_from_template`, `list_projects`, `open_project`, `rename_project` (the open project's name only, through `handleRenameProject`, then the saved row is read back because that handler reports a failed write as a toast). The template tools check every screenshot `src` before they copy anything (`screenshotSrcProblem`, all fills side by side): an asset ref has to exist, a site path has to load as a picture in an `<img>` within 10s (not a HEAD request: the desktop build answers a missing path with index.html and a 200, labelled by the path's extension, so a missing .svg arrives as `image/svg+xml`) and is probed only when the browser's URL parser keeps it on the site (`isOwnSitePath`, the test the code folder guard uses), since the probe is a real request, so `/\host/x.png` is refused without one, and a data URL has to decode and, for PNG, JPEG, GIF and WebP, run to its end marker (`imageBytesComplete`), because a browser draws a cut-off file without complaint. `apply_template` commits through `handleArtboardsUpdateRef`, the newest `handleArtboardsUpdate`, so an edit made while it awaited stays in undo
- Assets and fonts: `list_library`, `list_fonts`, `upload_asset`, `list_assets`, `delete_asset`, and `import_project_image` (`{ path, name? }`, desktop only: a picture from a code folder attached to the built-in agent's chat, see [Code folders](#code-folders))
- Export: `export_png`, `export_all` (both take an optional `locale`)
- Languages, the config: `list_supported_locales` (the catalog), `list_locales` (this project's), `add_locales`, `remove_locales`, `set_base_locale`, `set_locale` (what the canvas shows)
- Languages, the copy: `list_translations` (the table as data), `set_localized_text` (one string), `set_localized_texts` (a batch, one commit), `translate_locales` (the engine), `export_translations_csv`, `import_translations_csv`
- Languages, the design: `set_locale_override` (per-language screenshot, font, box, position, `hidden`), `reset_locale_overrides` (element / artboard / project, or named fields)

The language half is described for the model as an OVERLAY, because that is the thing a client gets wrong: one set of artboards, one layout, and a language is a set of overrides on top. Every mutating language tool writes the base document; only `set_locale` and the `locale` arguments read a projection.

Every element-shaped tool shares `ELEMENT_PROP_SCHEMA` (flat `x`, `y`, `width`, `height`, `rotation`, `scale`, `content`, `fontSize`, `fontFamily`, `letterSpacing`, `fillColor`, `fillGradient`, `imageSrc`, `screenshotSrc`, `styleType`, `pose3d`, `shadow`, `blur`, `opacity`, ...). `collectElementProps` folds `x/y` into `position` and `width/height` into `size`; an explicit `null` becomes `undefined`, which is the only way to clear a shadow or gradient.

### Contracts

- `McpDesignApi` in [desktopMcpServer.ts](../src/lib/mcp/desktopMcpServer.ts) is the interface the app layout must satisfy; result shapes are `McpArtboardSummary`, `McpTemplateSummary` / `McpTemplateDetail`, `McpProjectSummary` / `McpProjectResult`, `McpElementMeasurement`, `McpExportResult`, `McpBox`, `McpElementSpec`, plus the language set `McpLocaleState` / `McpLocaleSummary`, `McpTranslateRunResult`, `McpCsvExport` / `McpCsvImport`.
- The App Preview tools' logic is pure the same way and lives in [previewTools.ts](../src/lib/mcp/previewTools.ts) (`listPreviewScenes`, `buildAnimationPatch`, `summarizePreviewTimeline`, `clampPreviewDuration`, `saveRecordingAsset`, `listRecordings`). `add_preview_scene` deliberately goes through the layout's `handleAddNewArtboardAfter` with a `buildPreviewScenePreset` payload, i.e. the same door the palette tile and the toolbar "+" use, so a tool-made board is byte-identical to a hand-made one.
- The language tools' logic is pure and lives in [localeTools.ts](../src/lib/mcp/localeTools.ts) (`addProjectLocales`, `removeProjectLocales`, `setProjectBaseLocale`, `buildTranslationView`, `applyLocaleTexts`, `applyLocaleOverride`, `resetLocaleOverrides`, `listSupportedLocales`, `resolveCatalogLocale`) beside the single-string [localizedText.ts](../src/lib/mcp/localizedText.ts). Each takes and returns the base document, so the layout only resolves ids, commits, and drives the progress UI. That is also what makes them testable in node without a browser.
- The implementation is the `mcpApi` object in [OpenScreenshotGeneratorLayout.tsx](../src/components/open-screenshot-generator/OpenScreenshotGeneratorLayout.tsx), rebuilt every render and stored via `mcpApiRef.current = mcpApi` so the bridge reads fresh state per request.
- **All mutations must go through `handleArtboardsUpdate(nextArtboards)`**, the same path `CanvasArea` uses. It repositions boards, writes the Dexie `projects` row, and calls `pushToHistory`. Writing `setArtboards` directly skips undo/redo and persistence.
- Elements are constructed by the module-level `buildMcpElement(type, subType, props, board)` factory, not by `artboardRefs.addElement` (that imperative ref has a stale `elements` closure, so create-then-patch in one call loses the patch).
- `list_library` and `add_element`'s `libraryId` resolve through [assetLibrary.ts](../src/lib/mcp/assetLibrary.ts), a pure index over `elementLibrary.ts`, `imageLibrary.ts`, `deviceRegistry.ts`, `device3dPresets.ts`. The ids themselves are built by [libraryIds.ts](../src/lib/libraryIds.ts), shared with the palette so the two can never drift. Prefixes: `element:`, `image:`, `device:`, `device3d:`, `devicecolor:`, plus the palette-only `basic:` and `preview:` (display ids for the hand-written Elements tiles; `resolveLibraryItem` returns null for those, so `add_element` rejects them, use plain `type`/`subType` instead).
- `add_element` stamps the resolved `libraryId` onto the element, so an agent-made layer shows the same source id in the Properties panel as a palette click would.
- `upload_asset` stores blobs in the Dexie `media` table ([assetStore.ts](../src/lib/mcp/assetStore.ts)) and hands back `asset:<id>`. `validateAssetProps` checks that every ref in `IMAGE_SOURCE_PROPS = ['imageSrc','screenshotSrc','customFrameSrc','posterSrc','src']` points at a real row and keeps it as a ref: elements hold refs, renderers resolve them at draw time ([mediaStore.ts](../src/lib/mediaStore.ts)), and the project bundle carries the blobs.
- `create_project_from_template` and `apply_template` share `TEMPLATE_FILL_SCHEMA` and `readTemplateFills`, which refuses a screenshot `src` that would not load (a missing `asset:` ref, a bare asset id, anything that is not a `data:image` URL, an http(s) URL or a site path) before any template is copied. In the layout both fill through `fillTemplateSlots`, whose warnings also name every device frame still showing the template's sample screenshot.
- `apply_template` refuses when no project is open, and while an export has the canvas swapped (`handleArtboardsUpdate` would drop the commit). It runs the passes `loadProjectFromData` gives an opened project, carries the project's language list onto the new boards, commits with `namedChange('Apply template', 'open', ...)`, and only then renames through `handleRenameProject`: renaming first would let the save the commit scheduled write the old name back.

### Adding a new MCP tool

1. If the tool needs live design state, add the method to the `McpDesignApi` interface in [desktopMcpServer.ts](../src/lib/mcp/desktopMcpServer.ts) with the result type it returns. Tools backed only by pure modules (`list_fonts`, `upload_asset`, `list_assets`, `delete_asset`) ignore the `api` argument, so they skip this step and step 3 entirely.
2. Append a `ToolDef` to `TOOLS`: `name` (snake_case), `description` (the model reads only this, so state the trap, not just the action), `inputSchema` (plain JSON Schema object, spread `ELEMENT_PROP_SCHEMA` if it touches elements), and `run(args, api)` returning `textResult(...)` or `{ ...textResult(msg), isError: true }`.
3. Implement it in the `mcpApi` literal in [OpenScreenshotGeneratorLayout.tsx](../src/components/open-screenshot-generator/OpenScreenshotGeneratorLayout.tsx), resolving the board with `resolveBoardId(artboardId)` and committing via `commitForTool`, never `handleArtboardsUpdate` directly: a commit `handleArtboardsUpdate` turns down only returns false, and a tool that ignores it answers success for a change that never landed.
4. If it can take more than ~10 seconds (renders, disk writes, project rebuilds), add the name to **all three** `SLOW_TOOLS` lists: the Rust one in [mcp_server.rs](../src-tauri/src/mcp_server.rs), the JS one in [desktopMcpServer.ts](../src/lib/mcp/desktopMcpServer.ts), and the CLI's copy in [session.ts](../cli/src/driver/session.ts), which nothing generates. If it never changes the project or any editor state a later tool reads, add it to `READ_ONLY_TOOLS` too, or every call after it waits up to 1.5s for a render that never comes. Leaving a read off costs that wait; putting a write on loses edits.
5. Update the hand-written tool list under "**Tools.**" in [DESKTOP.md](../docs/DESKTOP.md). Nothing derives it, so it is the one place that silently goes stale.
6. Nothing to register in Rust or in the status dialog: `getMcpToolSummaries()` derives the "Exposed tools" list from `TOOLS`.
7. An argument the editor will load (a picture, a video, a link) needs a name ending in src, source, url or href. The code folder guard at the dispatch finds sources by that name (`SOURCE_KEY`, see [Code folders](#code-folders)), so one named anything else reaches the web even when the agent's chat has read a folder.

### Traps

- **Bridged requests run one at a time, and that is load-bearing.** `mcpApi` closes over its render's `artboards`, so two writes that both start before React re-renders begin from the same array and the second clobbers the first. Rust runs each HTTP request on its own thread and the relay allows several calls in flight, so `createSerialMcpRunner` puts them in one line: `getApi()` is read as a request starts, and after anything that `changesEditor()` counts as a write (everything off `READ_ONLY_TOOLS`, plus `export_png` / `export_all` given a `locale`, minus a dry-run CSV import) the next request waits until `getApi()` returns a different object than the one in place when the write answered, or 1.5s. It compares against the api at the END of the call on purpose: an unrelated render mid-call (a toast, the agent panel streaming) would make the starting api look replaced before the write had rendered. The wait polls with `setTimeout`, because rAF stops in a minimized window. `open_project` and `set_locale` paint before answering, so they skip it. The headless CLI bridge ([bridge.ts](../src/lib/headless/bridge.ts)) runs `mcp()` through a runner of its own as well. The CLI sends one call at a time, but nothing in that makes the page render between two calls: without the runner, a script that awaits ten `add_element` calls inside the page keeps one.
- **No call starts while a project is opening.** A Recent projects row, a past chat and a reload into `?projectId=` set `activeProjectId` first and let the loader effect read the row, and until that read lands the canvas still shows the outgoing project, or nothing. A write made then would be saved under the incoming id, and the outgoing project's artboards and name would replace the incoming project's row. `takeTurn` waits until the api in place says `canvasReady()`, within the call's budget less the 1s grace, and past that answers "the editor is still opening a project" without running the call. `canvasReady` is `canvasStillHolds` from [projectCanvas.ts](../src/lib/projectCanvas.ts) over the render that built the api: that render's canvas held the open project's document (`activeProjectId === loadedProjectIdRef.current` as it rendered), and no document has gone onto the canvas since (`canvasSerialRef`, moved by `putProjectOnCanvas`). The layout's own commit paths refuse on the same check (`handleArtboardsUpdate` returns false, `applyHistoryIndex` does nothing), and `scheduleProjectSave` and `writeVersion` write nothing for an id other than `loadedProjectIdRef.current`.
- **A commit that was turned down is never reported as done.** Every design tool commits through `commitForTool`, which throws the reason as the tool's error (an export holds the canvas, or another project's document went onto it during the call), and the editor's own handlers skip their success toast, or say the result was not saved where the user waited for it (a translation, images being read). A tool that awaits and then commits boards built from its own render's document (`translate_locales`, `add_locales` with `machineTranslate`) does it through that render's `handleArtboardsUpdate`, never the newest one: the newest would take the old project's boards as an edit of the project open now. `apply_template` builds its boards from the template, checks for a project switch itself, and commits through the newest.
- **The project being left keeps its last edits.** `loadProjectFromData` leaves the outgoing project on the canvas, open to edits, while it reads and stores the incoming one, so an edit can land there a moment before the switch. The row is written through a debounced queue ([projectSaveQueue.ts](../src/lib/projectSaveQueue.ts), 600ms), and its rule is that only a newer save of the same project replaces a waiting one: a save of another project writes the waiting one first, and `putProjectOnCanvas` writes it the moment its document leaves the canvas. Replacing it would drop those edits after the editor had answered them as done.
- **A request that waited in line to within 1s of its budget is refused, not run.** The transport has already answered the client with a timeout or is about to, so running it would be a ghost write. The watchdog budget also counts from arrival (`receivedAt`), queue time included. A call the watchdog abandons frees the line while its own work may still be running: that is what keeps the line from wedging behind a promise that never settles. That work changes nothing from then on ([call.ts](../src/lib/mcp/call.ts)): the api refuses the call (`untilAbandoned`), and a method or tool that writes after a wait of its own takes the call's `McpCall` (the tool's fourth argument, an api method's last), calls `check()` before each commit (`commitForTool` takes it) and writes to IndexedDB through `writeForCall`, which aborts a transaction still queued behind another when the call stops. A write the database is already running is let finish, for up to 2s, and the watchdog answers after it. `open_project` and `create_project_from_template` hand the call to `loadProjectFromData`, which stops at the same points as when a tab leaves for another window and writes its row through `writeForCall`; `externalizeInlineMedia` takes it for the pictures it stores. `open_project` of another project switches tabs and lets the tab's read open it, so it leaves the call in `openCallsRef` for that read, waits with no limit of its own (a 15s give-up let the read open the project after the call said it couldn't), and if the call stops first goes back to the project the canvas showed, without a tab the call made. A new tool or method that awaits and then writes has to do the same, or it can save after the client was told it failed.
- **The two timeout tables must stay in sync.** Ordinary calls get `RESPONSE_TIMEOUT` 12s, `SLOW_TOOLS` get 180s; the frontend watchdog is deliberately just under (10s / 170s) so the error names the hung tool. The short default is not conservatism: MCP clients keep one HTTP connection and `tiny_http` will not read the next request until the current one is answered, so a single unanswered call stalls everything behind it, `initialize` included.
- **`x`/`y` and `width`/`height` are not symmetric.** `collectElementProps` writes `position` if *either* `x` or `y` is present and fills the missing one with `0`, so `update_element` with only `x` also slams the element to y=0. It writes `size` only when *both* `width` and `height` are present (`buildMcpElement`'s `sizeOr` likewise), so a lone `width` is dropped with no error. Always pass the pairs together.
- **Check character boundaries before slicing a `&str` by byte offset in a Tauri command.** `abs_mcp_write_png` uses `is_char_boundary` when stripping `.png` so a non-ASCII artboard name can be exported.
- `export_png` / `export_all` / `measure_element` read the live DOM (`[data-artboard-dom-id]`, `[data-element-id]`), so they fail when the project is not open on screen. `open_project` waits two `requestAnimationFrame`s before returning for exactly this reason, through `mcpNextPaint`, which gives up on the frames after a second because a minimized or fully covered window stops firing them.
- Exports write through the `abs_mcp_write_png` Rust command, defaulting to `Downloads/Open Screenshot Generator`, because the JS `fs` plugin scope only unlocks dialog-picked paths and MCP exports are unattended. The command first checks the directory (`mcp_export_problem`, then `export_directory_problem` in [code_folders.rs](../src-tauri/src/code_folders.rs)). A blank or missing one is the default folder and passes. A relative one, or one with a `.` or `..` component, is refused whether or not a folder is live ("directory must be a full folder path without . or .. in it. Leave it out to use the default folder"). While a code folder is live, any share or device path is refused too, as written and again once resolved, because a share reaches local folders by another name and a mapped drive or a link to `\\localhost\c$` resolves to one ("Exports cannot be saved to a network folder while the agent is reading a code folder. Leave directory out to use the default folder"). So is a directory whose deepest existing ancestor canonicalizes to a place inside a live folder, or, on macOS and Linux, one that is a live folder or sits below one by device and inode, which catches a bind mount and the `/System/Volumes/Data` firmlink that canonicalizing leaves alone ("Exports cannot be saved inside the code folder the agent is reading. Leave directory out to use the default folder"). The body is `write_png`, which `abs_write_export_png` (the user's own Export dialog) calls without that guard.
- `delete_artboard` refuses the last board: zero artboards leaves `CanvasArea` stuck in `isLoading` and Dexie already persisted `projectData: []`. No door opens a document with none either (`canOpenAsProject` in [projectCanvas.ts](../src/lib/projectCanvas.ts)): `loadProjectFromData`, and so the headless bridge's `loadProject`, returns false before it stores anything, the loader effect treats such a row like a missing one, `open_project` says so, the .json import refuses the file in `bundleFromJson`, and `handleArtboardsUpdate` refuses a commit that leaves none, which keeps that state off the undo stack. The CLI checks the same rule before it opens a project file, to say why.
- `add_element` / `add_elements` / `update_element` **reject** an unknown `fontFamily` (with near matches from `similarFonts`) instead of falling back to a browser serif. Both add paths share `buildElementSpec`, so a batch validates exactly like a single call. Check `list_fonts` first.
- `list_templates` filters through `agentUsableTemplates` ([templateCatalog.ts](../src/lib/ai/templateCatalog.ts)), which drops the `app-preview` category: those mockups play a recording the AI plan schema has no slot for. MCP callers reach preview work through `list_preview_scenes` / `add_preview_scene` instead, and `upload_recording` is the recording slot the plan schema lacks.
- **`set_animation` refuses recordings and gestures.** A `video`/`video-device` always starts the board (trim it with `trimStart`/`trimEnd`), and a gesture is timed by `triggerTime`/`gestureDuration`; letting either take an `ElementAnimation` would store a field neither the player nor the compositor reads.
- **An exit with no `exitStart` never fires**, and an `exitStart` before the enter lands makes a layer leave while it is still arriving. `buildAnimationPatch` rejects both rather than storing them, because either one reads to a caller as "the tool did nothing".
- **`upload_recording` is not `upload_asset`.** `saveImageAsset` probes bytes with an `<img>` and refuses a video, and its `asset:<id>` refs are expanded to data URLs when the element is built, which would inline tens of megabytes into the project row. Recordings stay blobs in the `media` table and elements hold only `mediaId`. Request bodies are capped at 32 MiB by the Rust transport, so anything large has to arrive as an http(s) URL the app fetches rather than as base64.
- **There is no video export tool.** `abs_mcp_write_png` forces a `.png` extension, so an MP4 needs a new Rust command and a rebuild; `export_png` on a preview board gives the poster still, which is what App Store Connect wants anyway.
- **Two locale vocabularies, and they resolve against different lists.** `add_locales` / `set_base_locale` go through `resolveCatalogLocale` (every language the app knows, since the one being added is by definition not in the project yet); every other language tool goes through `matchLocale` (the project's own list). Using the wrong one either invents a locale with no override map or refuses a language that does exist. Both accept a name, a bare language, or the store locale, and both refuse an ambiguous bare `pt`.
- **`set_locale_override` detaches as it writes.** `content` / `screenshotSrc` / `imageSrc` / `mediaId` are always per language, but everything else (`position`, `fontFamily`, `fontSize`, `color`, ...) is SHARED until its name is in the override's `detached` array. Writing a value without adding the flag stores data that projection ignores, which reads as "the tool did nothing". The `sourceHash` stamp moves only when the write touches what it is about (`overrideSourceKey`), so a new size or face for an old translated name leaves it behind. Such a write leaves `origin` as it was too, so a machine translation given a size of its own is still refreshed by "Update translations"; only a write of what the stamp is about marks it `manual`.
- **The base language is locked once a project has export languages**, in the tool exactly as in the manager dialog: every override is hashed against a base string, so re-basing would silently re-point all of them. `add_locales` takes `baseLocale` for the one moment it is still a choice.
- `translate_locales` with no engine configured is an `isError` result that tells the model to write the strings itself through `set_localized_texts`, not a silent zero. An MCP client IS a translator, and its copy beats the machine engine's; the engine is there for a first draft and for `only: 'stale'` refreshes.
- Everything `set_localized_texts` writes is marked `origin: 'manual'`, like a string typed into the table, so a later "Update translations" cannot overwrite it.
- The status pill must stay behind a `mounted` state gate. The static export is built without Tauri, but `isTauri()` is true in WebView2 at hydration, so rendering on the first client pass is a hydration mismatch. Do not import `@tauri-apps/plugin-clipboard-manager` there, it is not installed and breaks the Next build; `navigator.clipboard` works.
- A white PNG export means a half-filled gradient (`linear-gradient(undefineddeg, ...)`), not a capture bug. Go through `artboardBackground` in [artboardBackground.ts](../src/lib/artboardBackground.ts); `html-to-image`'s `backgroundColor` paints only the colour layer, so the gradient is re-stated through its `style` option. Ignore [DESKTOP.md](../docs/DESKTOP.md)'s reference to an `artboardCaptureBackground` helper, no such symbol exists.

### Status and local testing

The Rust transport has **not** been live-verified against a real MCP client end to end; the frontend halves have. Two verification paths that work:

- Pure modules in node: `npx esbuild <script>.ts --bundle --platform=node --format=cjs --alias:@=./src`, then drive `handleMcpMessage` against a stub `McpDesignApi`. Covers dispatch, schemas and every library id.
- Layout side: temporarily add `if (typeof window !== 'undefined') (window as any).__mcpApi = mcpApi;` after `mcpApiRef.current = mcpApi`, drive it from the puppeteer/Edge harness on localhost:9002, then delete it (grep `__mcpApi` before committing).

For Rust changes, `cargo check` in a scratch `CARGO_TARGET_DIR` so a running `tauri dev` is not disturbed. `settings.json` is shared with the user's live app, so back it up before flipping `mcpServerEnabled` by hand.

---

## The Claude Code agent (desktop only)

Claude Code is the first tab of the agent screen, and its first run adds the Agent tab to the right dock. The desktop app runs the Claude Code CLI the user already has installed and signed in to, headless, on their own Claude plan, and gives it the app's MCP design tools and nothing else, bar Read and Grep inside up to 3 code folders the user attached to the chat ([Code folders](#code-folders)). There is no `AgentPlan`: the agent edits the open project live through the same `TOOLS` an external MCP client gets, and the user keeps talking to it from the dock. User-facing notes are in [docs/AI-AGENT.md](../docs/AI-AGENT.md); desktop specifics (detection order, the workspace path, the live check) are in [docs/DESKTOP.md](../docs/DESKTOP.md).

### Where things live

| Path | What |
| --- | --- |
| [claude_code.rs](../src-tauri/src/claude_code.rs) | Finds the binary, writes the workspace from the built-in brief, spawns, feeds and kills the process, relays its lines (`slim_line`), and checks and rewrites every stdin line (`check_stdin_line`, `defuse_mentions`). For code folders: the picker, which requested folders a start grants (`resolve_start_folders`), which folders the live processes read (`live_folders`), and writing and deleting the per-spawn settings and prompt files. Commands `abs_claude_detect`, `abs_claude_start`, `abs_claude_send`, `abs_claude_close_input`, `abs_claude_stop`, `abs_claude_list`, `abs_claude_page_epoch`, `abs_claude_pick_folder`, `abs_claude_forget_folder`, `abs_claude_read_project_image` |
| [code_folders.rs](../src-tauri/src/code_folders.rs) | The code folder rules that claude_code.rs and mcp_server.rs apply: `validate_project_folder` (`FolderRules`, `cloud_drive`), the grant book (`GrantBook`), the deny patterns and rules (`SECRET_FILES`, `NOISE_DIRS`, `deny_rules`, `name_blocked`), the per-spawn settings JSON (`settings_json`), the folder map (`folders_section`), the picture import's checks (`project_image_path`, `read_project_image`) and the export guard (`export_directory_problem`) |
| [mcp_server.rs](../src-tauri/src/mcp_server.rs) | `ensure_running` (starts the server for the agent and mints its token), `bearer_matches` and `authorized` (the token gate), `bridge_nonce` / `abs_mcp_bridge_nonce` (proof that an event came from Rust), the `agent` and `folders` flags on every bridged request, and the export guard in `abs_mcp_write_png` (`mcp_export_problem`) |
| [types.ts](../src/lib/claudeCode/types.ts) | Detection, transcript and context shapes, `AgentFolder`, and `ClaudeTransport`, the seam a web bridge could implement later (none exists) |
| [desktopTransport.ts](../src/lib/claudeCode/desktopTransport.ts) | `ClaudeTransport` over Tauri: the ten commands and the `abs-claude-event` listener |
| [streamReducer.ts](../src/lib/claudeCode/streamReducer.ts) | Pure fold of one stream-json line into `AgentSessionState` |
| [contextUsage.ts](../src/lib/claudeCode/contextUsage.ts) | The context ring: which token counts in the stream make a reading (`usageTokens`, `lastCallTokens`, `contextWindowOf`), the windows learned per model (`learnContextWindow`), and what the ring says (`contextMeter`) |
| [store.ts](../src/lib/claudeCode/store.ts) | The session: process lifetime, Stop, model switch, the chat's code folders and whether its agent has read one (`agentReadsFolders`, `agentMayHoldFolderData`), reload adoption, persistence, Past chats and which one is on screen, Recent runs |
| [chats.ts](../src/lib/claudeCode/chats.ts) | Past chats: a saved chat's shape (`AgentChatRecord`, with its folders, `readFolders` and `ranFolders`), its title and order, and the rows the panel lists. Pure, so the unit tests load it without IndexedDB |
| [folders.ts](../src/lib/claudeCode/folders.ts) | A chat's code folders as pure rules: the cap of 3, cleaning what storage and other windows hand over, the sorted path set a process starts with, what a saved chat ran with and whether it read a folder (`savedRanFolders`, `savedReadFolders`), which folders are new to the conversation (`hasUnreadFolder`), the missing-folder and already-added notices and the note a turn opens with when the set changed |
| [projectImages.ts](../src/lib/claudeCode/projectImages.ts) | The page half of `import_project_image`: the bytes Rust read, stored as an asset, and the size of an SVG that has none the browser can measure |
| [prompt.ts](../src/lib/claudeCode/prompt.ts) | What goes to stdin: `encodeUserMessage`, `encodeInterrupt`, the `<editor-context>` block, `buildFirstRunBrief` (screenshots and folders), `buildAttachmentNote` |
| [context.ts](../src/lib/claudeCode/context.ts) | `buildAgentContext`, and `agentContextLabel` for the panel's "About ..." chip |
| [images.ts](../src/lib/claudeCode/images.ts) | Screenshots and stored assets to the 1024px JPEG image blocks Claude sees |
| [startProject.ts](../src/lib/claudeCode/startProject.ts) | `pickCanvasSize` and `projectNameFromInstruction`, for the blank project a run starts in |
| [view.ts](../src/lib/claudeCode/view.ts) | `AgentPanelView`, and `slimAgentView`, the wire projection for a detached window |
| [toolLabels.ts](../src/lib/claudeCode/toolLabels.ts) | How a tool call reads in the panel ("Looked at the artboards", "Searched your files"). A tool with no entry gets a label made from its name |
| [src-tauri/claude-agent/](../src-tauri/claude-agent/) | The brief, compiled into the app by claude_code.rs: `system-prompt.md`, `project-folders.md` (appended only when a chat has code folders) and three skills, `osg-agent:osg-design` (loaded before the first design tool call), `osg-agent:osg-languages` and `osg-agent:osg-app-preview`. Pinned to LF in .gitattributes, so every platform ships the same bytes |
| [ClaudeCodeModePanel.tsx](../src/components/open-screenshot-generator/start/ClaudeCodeModePanel.tsx) | The agent screen's Claude Code tab, first and selected by default |
| [agent/](../src/components/open-screenshot-generator/agent/) | `AgentPanel`, `AgentMarkdown`, `ClaudeCodeSetup` (the not installed, not signed in and sandboxed cards) and `ClaudeCodeLogo` (the Simple Icons mark, CC0, in `#D97757`) |

### Starting a run

`handleStartClaudeCode({ instruction, screenshots, folders })` in the layout. Screenshots, code folders or both can start a run; the folders are the ones the start screen's code folder row picked (it holds its own list until Start).

1. Stores each uploaded screenshot with `saveImageAsset` (one `asset:<id>` ref each) before anything else, so a file that will not decode fails while the user is still on the agent screen.
2. Makes a blank project with `createProjectFromTemplateData(createBlankProject(size))`. `pickCanvasSize` lets every screenshot vote for a store size (ties go to the phone; with no screenshots it takes the gallery tab's default size), and `projectNameFromInstruction` names it `Droply screenshots` when the instruction says "called Droply" or "named Droply", else `Claude Code project`.
3. Reveals the Agent tab, starts a new chat carrying the folders (`newChat(project, { folders })`) and tracks `agent_claude_code_start` (the screenshot count and the folder count, nothing else).
4. Sends the first turn WITHOUT the editor context, because the project it names has not rendered yet: `buildFirstRunBrief` (the project's name, its artboard's id and size, each screenshot's ref, size and file name, the names of the folders Rust granted, and an instruction to use `apply_template` so the result stays in this project), then the user's instruction, then the screenshots as image blocks made from `aiDataUrl`. The brief is passed as a function (`AgentTurnInput.preface`), which `send()` calls once the process is up with the chat's folders Rust granted it, so a folder refused at the start (moved, deleted, forgotten) is never named to the agent as readable; the words the user sees are set before the start and name every folder given. With a folder Rust granted and no screenshots, the brief's no-screenshot line tells the agent to look for real screenshots in the folder first (fastlane, a screenshots or store folder, the README's images) and place them with `import_project_image`. An empty instruction becomes "Design store screenshots for my app from its code folder" (folder only) or "Design store screenshots for my app from these screenshots and its code folder" (both).

From then on the agent works in that project. `apply_template` fills a template into it as one undo step and keeps the project id, so a run leaves no orphan project and no second cloud copy. `create_project_from_template` is still there for a user who asks for a separate project.

### The process

```
claude -p --input-format stream-json --output-format stream-json --verbose
  --setting-sources "" --settings <ws>/osg-settings.json --plugin-dir <ws>/plugin --tools Skill
  --strict-mcp-config --mcp-config <ws>/osg-mcp.json
  --allowedTools Skill,mcp__osg-editor --permission-mode dontAsk
  --append-system-prompt-file <ws>/system-prompt.md [--model <m>] [--effort <level>] [--resume <uuid>]
```

- `--effort` is one of `EFFORT_LEVELS` (`low`, `medium`, `high`, `xhigh`, `max`), checked in Rust because Claude Code refuses nothing: an unknown level only prints a warning on stderr and runs at the model's default. The page sends `max` unless the user picked another level (`DEFAULT_CLAUDE_EFFORT`), since the best design is what the user came for. A model without effort levels (Haiku) ignores the flag, and one without the level asked for runs at the highest it has below it. `system/init` does not report the level, so the panel shows the one picked, and the run log notes the one the process was started with.

A chat with at least one granted code folder changes exactly three of those, and nothing else: `--tools Skill,Read,Grep`, `--settings <ws>/spawn/<spawnId>.settings.json` and `--append-system-prompt-file <ws>/spawn/<spawnId>.prompt.md` ([Code folders](#code-folders)). `--allowedTools` stays `Skill,mcp__osg-editor`, the cwd stays `session/`, and there is no `--add-dir`.

- `<ws>` is `<app_local_data_dir>/claude-agent/`, brought up to date on every start, and Rust writes every file in it; the page sends none. `session/` is the cwd: empty, so Claude Code has nothing to tell the model about it, and stable, because Claude Code files conversations by cwd and `--resume` looks there. In `plugin/`, Rust writes `.claude-plugin/plugin.json` naming `osg-agent` and each skill compiled in from `src-tauri/claude-agent/skills/` as `plugin/skills/<skill>/SKILL.md`. Beside them sit `system-prompt.md` (compiled in the same way), `osg-mcp.json` (one http server, `osg-editor`, with an `Authorization: Bearer <token>` header, 0600 on Unix inside a 0700 folder, set again on every write because `mode()` only applies to a file it creates) and `osg-settings.json`, which Rust writes as exactly `{"disableAllHooks":true}`. Whatever an older build left in `plugin/` is pruned (`prune`), and a file is written only when its bytes differ (`write_if_changed`): a second process can be starting from the same folder (a reload, a new chat right behind the old one), and a rewrite empties a file before it fills it again. Two more things live there: `folders.json`, the grant book of code folders the user picked, and `spawn/`, the per-spawn settings and prompt files of folder chats (both in [Code folders](#code-folders)). A start from a page that is already gone stops before `ensure_running`, so it neither brings the server up nor touches the workspace.
- A start is tied to the page that asked for it. `on_page_load` (the app's page-load hook in lib.rs) bumps `page_epoch` whenever a new page commits in `main` (wry's `Started` is the commit on every platform: WebView2 `ContentLoading`, WebKit `didCommitNavigation`, WebKitGTK `Committed`, and never a fragment or pushState change). The page reads it once when it loads (`abs_claude_page_epoch`, in the store's `readPageEpoch`) and sends it with every start as `pageEpoch`, because Rust only sees when an invoke arrives, and Tauri's IPC can deliver one after its page is gone (next bullet). `start_blocking` compares it with the current epoch when the start arrives, before it spawns, and again under the sessions lock before it registers the process. If the editor reloaded, the start fails and any process is killed, with an `eprintln` either way. A start that registered before the reload committed is the new page's job instead: `adopt()` stops every listed process it did not persist. Verified live on Windows over five same-tick reloads (the sweep caught them there, since a start registers in a few hundred milliseconds) and with a navigation to about:blank (the epoch caught it).
- **Tauri's IPC can deliver a command twice.** Its script sends each invoke as a fetch to the IPC protocol and, when the fetch fails, sends it again over postMessage. A page that navigates mid-invoke makes the fetch fail after Rust has the request. So a spawn id is single use (`ClaudeState::claimed`, the last 256): a second start with the same id is refused, and the page makes a new id for every start. `abs_claude_send` drops a line identical to the one it queued less than a second before (it keeps a hash): the store sends nothing while a turn runs, so a real repeat takes a whole turn.
- `scrub_env` runs on every spawn, `--version` and `auth status` included, so detection reports the login the agent will use. It removes `REROUTING_VARS` (`ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`, `ANTHROPIC_BASE_URL`, `ANTHROPIC_MODEL`, the Bedrock, Vertex and Foundry switches, ...), keeps `CLAUDE_CODE_OAUTH_TOKEN` (it forces the subscription login), removes `NESTED_SESSION_VARS` (`CLAUDECODE`, `CLAUDE_CODE_ENTRYPOINT`, `CLAUDE_CODE_SESSION_ID`, ...), `CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD` and `CHOICE_OVERRIDING_VARS` (`CLAUDE_CODE_EFFORT_LEVEL`, which Claude Code ranks above `--effort`, so one left in the shell that started the app would replace the level picked in the panel), and inside an AppImage also `LD_LIBRARY_PATH`, `LD_PRELOAD`, `GIO_EXTRA_MODULES` and `GDK_BACKEND`. The child gets the merged PATH, `NO_COLOR=1` and `CLAUDE_CODE_DISABLE_CLAUDE_MDS=1`: the app ships no CLAUDE.md, and once Read exists, a read inside a working directory would otherwise pull in `.claude/rules` files from every folder above the cwd, the user's own `~/.claude/rules` included. Folder chats also get `CLAUDE_CODE_GLOB_NO_IGNORE=false` and `CLAUDE_CODE_GLOB_HIDDEN=false`, which keep the search side predictable although Glob is off.
- Every stdout line goes out as `abs-claude-event` `{ spawnId, kind: 'stdout', line, nonce }`, to `main` only, and the transport drops any event without the nonce it read through `abs_mcp_bridge_nonce`. Stderr lines go the same way (the first 200, each cut to 2000 characters). `exit` carries `code` and `stderrTail` (the last 20 lines). The session leaves the map as soon as the process ends, and `exit` waits up to 2s for both pipes to drain first, so it does not arrive before the result that explains it, while a descendant holding a pipe open cannot pin it. A line over 512KB loses its top-level `tool_use_result` (the tool's raw output, which the page never reads: a Read of a picture or a PDF puts a second copy of the file's base64 there, in `file.base64`), then has each inline `data` over 256KB emptied and marked `elided: true`, in an Anthropic base64 source (a picture, or a PDF a Read returned) or an MCP image block (`slim_line`). A smaller line is passed on as printed.
- stdin belongs to a writer thread fed by a channel, so `abs_claude_send` queues and returns and nothing ever holds a lock across pipe IO. A process that dies before reading its message says why through its exit event. Rust also tracks whether each process is mid-turn: a queued user line sets `busy`, a stdout line whose top-level `type` is `result` clears it (Claude Code does not print `type` first on that line, so it is parsed), and `abs_claude_list` returns `[{ spawnId, busy, folders }]`, `folders` being the canonical paths the process can read.
- **stdin is an allowlist.** `abs_claude_send` refuses a line over 16 MiB before parsing it, parses it as JSON and fails closed, and accepts exactly three shapes. A user message, `{"type":"user","message":{"role":"user","content":[...]},"parent_tool_use_id":null,"session_id":""}` with no other keys at either level, whose `content` is an array of `{type:"text",text}` and `{type:"image",source:{type:"base64",media_type,data}}` blocks only, and none of whose text blocks starts (after leading whitespace) with `/`. An interrupt, `{"type":"control_request","request_id":"...","request":{"subtype":"interrupt"}}`. And the same with `"subtype":"get_context_usage"`, the context ring's question, which reads and changes nothing (other reads such as `get_settings` stay refused, since settings name paths and the account). Only a user message sets `busy`. Whether a line starts a turn comes from the parsed type. What reaches the process is never the page's bytes: `check_stdin_line` returns the parsed line serialized again (the same value, its keys in serde's order), with U+2060, which shows as nothing, in front of every `@` in a text block that opens the text or follows whitespace, U+FEFF or the CJK full stop, comma, question mark or exclamation mark (`defuse_mentions`). Claude Code 2.1.202 reads the file that `@path` or `@"a path"` names in the last text block into the turn, or lists the folder, checking only the deny rules and never the folders a chat may read, and a no-folder spawn has no deny rules at all. Every turn's editor context carries the project's and the artboards' names, which the agent can set, so a board named `Hero @~/.claude.json` would otherwise hand the agent that file with the user's next message. An e-mail address keeps its `@`, image blocks are left alone, and the duplicate check above still hashes the page's own line, since that is what Tauri's IPC retry delivers again. Everything else is refused, which is what closes `apply_flag_settings` (verified live: it can add a directory and turn hooks back on), `mcp_set_servers` (it spawns a stdio server past `--strict-mcp-config`) and `set_permission_mode`. The `/` rule is there because Claude Code runs the last text block as a slash command, and in print mode `/config` writes the user's global `~/.claude/settings.json`. The page never sends one: `composeTurnText` puts "The user wrote: " in front when a turn would otherwise start with `/` after the whitespace Rust skips, which is JavaScript's `\s` plus U+0085 (`LEADING_SLASH`), since a narrower set would send a line Rust refuses.
- At most 4 processes. `abs_claude_close_input` closes stdin, and Claude Code finishes the turn, then exits. `abs_claude_stop` kills the tree first and only then closes stdin: `taskkill /T /F` on Windows, elsewhere TERM to the process group and KILL 2.5s later (TERM first, so the conversation file is flushed for `--resume`). Every process dies with the editor window (`WindowEvent::Destroyed`) and on `RunEvent::Exit`, which is why lib.rs ends in `.build(...).run(...)`; both run `kill_all`, which also deletes the spawn files of folder chats. `start`, `send`, `close_input`, `stop`, `pick_folder`, `forget_folder` and `read_project_image` refuse any window but `main` (`require_editor`).

### The token gate

`ensure_running` starts the MCP server whatever the Settings switch says and mints one token per app process (`fresh_token`: 64 hex characters carrying 128 bits of OS randomness, the one SipHash key `RandomState` draws per thread). `authorized` runs on every POST before the body is read. With the switch on, any local client passes. With it off, only `Authorization: Bearer <token>` passes, and anything else gets HTTP 401 with a JSON-RPC `-32001` error that says how to turn external access on. Without the gate, starting the agent would open the user's projects to every local program and every page that can reach localhost. Switching the setting off while an agent process lives or is starting keeps the socket up (`has_sessions` counts both) and reports the server as off: the pill, the menu check, `mcpServerEnabled` and `abs_mcp_status` all describe external access only, so a server kept up for the agent reports off. When the last agent process ends with the switch off, `release_after_agent` stops the server, and so does a start that fails after `ensure_running`. Every stop goes through `stop_if_unused`, which decides and shuts down under the server lock: a start counts itself in `starting` before `ensure_running` takes that lock, so it either keeps the server or waits and starts a new one. `has_sessions` reads `starting` before `sessions`, because a start leaves `starting` only once it is in `sessions`. `shut_down` joins the accept thread and then waits up to 250ms for tiny_http's own thread to release the port, so the next start binds the same one. `start` treats an entry whose accept loop has ended (tiny_http stops accepting after an accept error) as stopped. `abs_mcp_stop` goes through `stop_if_unused` too, so nothing stops the server under a running agent. Whatever the switch says, `handle_request` also notes whether a request carried this token and passes that on as `agent`: it is how `import_project_image` and the code folder guards tell the built-in agent from any other client. `bearer_matches` decides it: one of the request's `Authorization` values has to be exactly `Bearer <token>`, and nothing matches before a token is minted. `authorized(agent, switch_on)` is then just `agent || switch_on`. Both are pure, so the tests cover them without a server.

The token only guards HTTP. Tool calls reach the editor as the `abs-mcp-request` event, and any window with event-emit rights (the assistant windows host third-party sites) could emit one. So every bridged request carries `bridge_nonce`, readable only from `main` through `abs_mcp_bridge_nonce`, and the editor's listener drops any request without it.

### Code folders

A chat can have up to 3 folders of the user's app code. The agent reads and searches them with Claude Code's own Read and Grep, never changes them, and places pictures from them with `import_project_image`. Desktop only, and hidden in the Mac App Store build (readiness `sandboxed`). The UI says "your app's code folder" and the brief "the user's app folder", never "project folder": a project is the screenshot project here.

**Getting a folder in.** A path reaches Claude Code only if the user picked it in the native dialog.

- `abs_claude_pick_folder({ near? })` returns `{ name, path }` or `null` for a cancel (async, `main` only). One picker at a time: an `AtomicBool` in `ClaudeState`, and a second call gets "A folder picker is already open". It runs tauri-plugin-dialog's `blocking_pick_folder` on `spawn_blocking`, titled "Choose your app's code folder", parented to the `panel-agent` window when `near` is `"agent"` and that window exists (a detached Agent panel usually sits on another display), or to `panel-dock` when the whole dock is out, else to `main`, and opening in the parent folder of the newest grant. The window it was parented to gets focus back when it closes. A pick is validated, read once with `read_dir` from the app process, so a macOS privacy prompt shows while the user is there and a denial becomes a refusal ("macOS did not let the app open that folder. Allow it in System Settings under Privacy & Security", elsewhere "That folder could not be read"), then recorded.
- `validate_project_folder` ([code_folders.rs](../src-tauri/src/code_folders.rs)) returns the canonical path or a refusal carrying the message the user sees. Refused, in the order it checks: a path that is empty, holds a control character or a line or paragraph separator, or is relative ("That folder could not be added"); a network path ("Folders on a network drive cannot be added. Copy the folder to this computer first"), checked as given before anything resolves it, because resolving a share that is gone can hang, and again once canonical, which is what a mapped drive turns into, while any other `\\` path, a device or a volume with no letter, gets "That folder could not be added"; a path that does not canonicalize, or once canonical is not UTF-8 or runs over 1024 characters (the same); anything but a folder (the same); a drive root, or the top of a volume mounted under `/Volumes`, `/media`, `/mnt` or `/run/media`, told by its device number ("That is a whole drive. Pick your app's own folder"); home or anything above it ("That is your whole home folder. Pick your app's own folder"); a folder in home whose name starts with `.` (`~/.ssh`, `~/.claude`, `~/.gradle`, `~/.config`, ...) and anything in one ("That folder holds system or private files, so the agent cannot read it"); Documents, Desktop, Downloads, Pictures, Movies, Music, Videos or a OneDrive folder directly in home, or one of those directly in a OneDrive folder, though not a folder inside them, plus the OS's own Documents, Desktop, Downloads, Pictures, Videos (Movies on macOS) and Music wherever they are (OneDrive moves them on Windows, and Windows lets the user move them to another drive) and any folder that holds one, such as `D:\Users\me` with Documents moved to `D:\Users\me\Documents` ("That folder holds more than your app. Pick your app's own folder inside it"); on macOS, a whole cloud drive in `~/Library`, iCloud Drive (`Mobile Documents/com~apple~CloudDocs`) or a File Provider folder (`CloudStorage/<provider>`: `Dropbox`, `GoogleDrive-...`, `OneDrive-...`), or one of the folder names above (Documents, Desktop and the rest) directly at its top (the same "holds more than your app" refusal); and anything inside or holding the app's data, local data or config folder, the OS temp folder, `~/AppData` (Windows), `~/Library` (macOS), `/etc`, `/usr`, `/bin`, `/sbin`, `/var`, `/private`, `/System`, `/Library`, `/opt`, `/proc`, `/sys`, `/dev`, `/root`, `/tmp`, `/Applications`, `C:\Windows`, `C:\Program Files`, `C:\Program Files (x86)`, `C:\ProgramData` and wherever `SystemRoot`, `ProgramFiles` and their siblings point ("That folder holds system or private files, so the agent cannot read it").
- Two kinds of private folder leave a part of themselves alone (`refused_by_private`). One that holds home leaves the folders in home to the home rules above: `/var` on Fedora Atomic desktops (Silverblue, Kinoite, Bazzite, Bluefin), whose homes are in `/var/home`, and `/root` for the root user, so `~/code/app` passes there while `/var/lib/x` stays refused. And `~/Library` leaves the inside of a cloud drive (`cloud_drive`): code kept in iCloud Drive, Dropbox, Google Drive or OneDrive on a Mac can be added from its own folder in the drive, while the drive itself and the rest of `~/Library` stay refused.
- Then the names. A folder whose own name, or the name of a folder it sits in, matches a secret or noise pattern below is refused, because the deny rules would refuse every file in it and the agent would read nothing ("The agent never reads a folder named <name>. Pick your app's own folder", "That folder is inside <name>, which the agent never reads. Move your app out of it first"); names compare without letter case, as the deny rules do. Last, a path Claude Code takes for a disguised Windows path, on every platform (`path_claude_code_refuses`): a `~` followed by a digit anywhere, as in an 8.3 short name or `react~18-demo`, or a folder name ending in a dot, in whitespace or in U+FEFF. Claude Code asks before every read below such a path, inside a working folder too, and dontAsk turns each ask into a refusal, so the folder would show as attached while the agent read nothing ("Claude Code cannot read a folder with that name. Rename it or pick another folder"). The Windows `\\?\` prefix is stripped from the canonical path, and every comparison is by component, case-insensitive on Windows and macOS.
- The grant book, `<ws>/folders.json`, is Rust's own and written with `write_private`: `{"v":1,"folders":[{"path":"<canonical>","name":"<folder name>","pickedAt":<unix ms>}]}`, newest first, one entry per canonical path, at most 100, loaded, changed and saved under one mutex. `abs_claude_forget_folder({ path })` removes an entry; the page calls it when no saved chat names that path any more, after a folder is removed or a chat deleted.
- Debug builds only: `OSG_CLAUDE_TEST_FOLDER=<path>` makes the picker grant that folder without a dialog, still validated, read and recorded. It replaces the dialog and nothing else, so a click on the add button is still what picks it. It exists for the CDP harness's code folder run (`AGENT_FOLDER_TEST=1`, under Tests below), which cannot answer a native dialog.

**Starting with folders.** `StartArgs.folders` carries up to 3 paths of at most 1024 characters each. On the blocking thread Rust canonicalizes and validates each again and needs it in the book; the ones that pass are sorted by path, so a restart with the same set writes the same prompt and keeps the prompt cache. `StartInfo.missingFolders` (always present, usually empty) lists the requested paths that did not pass. `Running.folders` holds the canonical paths, and `abs_claude_list` reports them. With none left, the spawn is the no-folder one, flags and files alike. When the per-spawn files cannot be written, the start fails with "Claude Code could not start with your code folder" ("...folders" for several), and the io error goes to the log. The arguments and the environment come from one pure function, so the tests check them without spawning.

**What a folder spawn gets.**

- `--tools Skill,Read,Grep`. No Glob on any version: on 2.1.202 Glob with an absolute pattern lists file names outside the working folders (verified live), and only 2.1.257 and later can fence it. The map below and Grep cover finding files.
- `<ws>/spawn/<spawnId>.settings.json`, built with serde from typed structs: `{"disableAllHooks":true,"permissions":{"additionalDirectories":[<canonical paths>],"deny":[<rules>],"blockReadsOutsideWorkingDirectories":true}}`. The last key is the hard fence of Claude Code 2.1.257 and later; older versions pass unknown permission keys through. It is typed because print mode drops a settings file of the wrong shape whole, `disableAllHooks` with it.
- The deny rules are constant and name no folder, so nothing in them needs escaping bar the relocated config folder at the end. For every secret and noise pattern P, both `Read(**/P)`, which Grep turns into a ripgrep exclude for its folder searches, and `Read(//**/P)`, absolute on every drive, which stops Read and a Grep pointed at the file. A folder pattern D also gets `Read(**/D/**)` and `Read(//**/D/**)`. Secrets (46): `.env .env.* *.env .envrc .dev.vars *.pem *.key *.p8 *.p12 *.pfx *.ppk *.jks *.keystore *.mobileprovision *.provisionprofile *.xcconfig key.properties keystore.properties gradle.properties local.properties secrets.properties sentry.properties .npmrc .yarnrc.yml .pypirc .netrc .git-credentials id_rsa* id_ed25519* id_ecdsa* id_dsa* credentials *credentials*.json service-account*.json *serviceAccount*.json *firebase-adminsdk*.json client_secret*.json google-services.json GoogleService-Info.plist Secrets.plist secrets.json secrets.yml secrets.yaml *.tfstate *.tfstate.* *.tfvars` and the folder `.git`. Noise folders: `node_modules Pods Carthage .gradle .dart_tool DerivedData build dist .next .expo .turbo coverage .build .venv`. Noise files: `package-lock.json yarn.lock pnpm-lock.yaml Podfile.lock pubspec.lock Gemfile.lock Cargo.lock *.min.js *.map`. Then `Read(~/.claude)` and `Read(~/.claude/**)`: Claude Code auto-allows reads of its own files there, every design chat's transcript under `~/.claude/projects/<slug>` (the chats share one cwd, so one slug holds them all), tasks, teams and agent memory, and deny rules run before those allows. Then `Read(~/.claude.json)`, its global config beside that folder, which holds the signed-in account. That is 173 rules. When `CLAUDE_CONFIG_DIR` is set to an absolute path, the same `Read(<dir>)` and `Read(<dir>/**)` pair follows for the path as set and, when it differs, for where it leads, each in `//` form with `\ [ ] * ? ! #` escaped. Patterns are gitignore names matched without letter case (`name_blocked`, which the folder check, the map and the picture import use too), so `*.env` also refuses a folder named like `conda.env`.
- `<ws>/spawn/<spawnId>.prompt.md`, passed with `--append-system-prompt-file`: the system prompt, then `project-folders.md`, then a generated "Your folders" section. Per granted folder, sorted by path: `## <name>` (`<parent>/<name>` when two names are the same), `Path: <path>`, and a map from one breadth-first walk (at most 8 deep, no symlinks followed or listed, hidden entries, names with a control character and the secret and noise names skipped, stopping after 20,000 entries or 1.5s; the folders are walked side by side). `Top level:` lists up to 40 names, folders with a trailing `/`. `Pictures:` lists up to 60 relative png, jpg, jpeg, webp, gif and svg paths: those whose lowercased path holds appicon, icon, logo, launcher or playstore first, then screenshot, fastlane, store or marketing, then the rest, shallow before deep, at most 10 from one folder until the others have had their turn. `Useful files:` lists up to 40 of README*, package.json, app.json, app.config.*, pubspec.yaml, Info.plist, project.pbxproj, AndroidManifest.xml, strings.xml, colors.xml, themes.xml, Localizable.strings, *.xcstrings, *.arb, a Contents.json under an .appiconset or .colorset, fastlane/metadata/**/*.txt, tailwind.config.* and any name holding "theme": the name and config files first, then store text and colours, then strings, the default language ahead of the others, at most 10 from one folder and 3 of one name (one store text of each name, 2 release notes, 2 app icon and 8 colour set Contents.json). Relative paths use forward slashes, a path over 300 characters is left off, an empty list reads "none", a cut one ends in "(more not listed)", and a folder's section stops at 8,000 bytes with the same line. The map is the folder listing the agent otherwise lacks: Read refuses a folder and Grep skips binary files, so a PNG no text file names is found only here.
- The files belong to the process (`Running.files`). The wait thread deletes both once the process has exited, `kill_all` deletes them right after it kills the process when the editor window closes or the app quits (on macOS and Linux `kill_tree` only sends TERM, so the app can exit before any wait thread sees its process go), and `spawn_session` deletes them on its failure paths (a spawn error, an epoch kill). The first folder spawn of an app run also deletes `spawn/` files older than 7 days, never younger ones, because a second app instance shares the folder.

**Pictures from the folder.** `import_project_image { path, name? }` is an MCP tool, on `READ_ONLY_TOOLS` and on all three `SLOW_TOOLS` lists, whose description starts "Desktop app only, for the built-in Claude Code agent with a code folder attached to its chat." It refuses a caller without the agent's token ("import_project_image works only for the app's built-in Claude Code agent, in a chat with a code folder attached"), anything outside Tauri, and a call while no folder is live. The layout's `importProjectImage` invokes `abs_claude_read_project_image({ path })`, which reads on `spawn_blocking` and answers the raw bytes (`tauri::ipc::Response`) only for a canonical regular file inside a folder some live process reads, with a png, jpg, jpeg, webp, gif or svg extension in any case, no secret or noise name, and at most 20 MB. Its errors reach the model, so they stay short: "No code folder is attached to this chat", "That file is not in a code folder attached to this chat", "There is no file at that path", "Only PNG, JPEG, WebP, GIF and SVG files can be imported", "That file is in a build, dependency or private folder, so it cannot be imported", "That image is over 20 MB", "That image could not be read". A path that does not resolve gets "There is no file at that path" only when the file would be in a folder: the path does not climb with `..`, no link on the way leads to something missing, and where the part that exists really is, with the missing names put back, is inside a folder (`unresolved_image`). Anything else gets the outside answer a file that exists outside the folders gets, so a link planted in a folder cannot tell the agent whether the file it points at exists. The bytes go through `saveImageBlobAsset` ([projectImages.ts](../src/lib/claudeCode/projectImages.ts)). An SVG passes `strict: false` and takes its size from its width and height attributes, else its viewBox, because the browser's probe cannot size many logos; one with neither is stored without a size. The tool answers `{ ref, width, height, name }`, `width` and `height` being null for that last case.

**Guards, while a folder is live and for the rest of a chat that read one.**

- The MCP api asks the store two things. `agentReadsFolders()`: the chat's process can read folders now (`spawnId` set, and `processFolders` not empty or not known); `import_project_image` asks this. `agentMayHoldFolderData()`: that, or the chat's `readFolders` flag, which marks a chat whose process ever started able to read a folder and is never cleared for it, because a resumed conversation still holds every earlier Read and Grep result, and anything planted in them, after the folder is removed, after Past chats, a reload or a relaunch (the page side below says where it is set). It hydrates the store first, since the MCP bridge can be up before anything has subscribed to it.
- The web link guard sits at the one `tool.run` call site in desktopMcpServer.ts, so no tool can be missed. It runs on a call from the agent when Rust's `folders` flag says a folder process is alive or `agentMayHoldFolderData()` says yes (an api that throws counts as yes), and `hasWebLink` refuses the call when the argument tree holds any of these. A string under a key ending in src, source, url or href that is none of: empty, an `asset:<id>` ref, a `data:image/` or `data:video/` URL, a `blob:` URL, or a path from the root of the site that the browser's own URL parser keeps there (`isOwnSitePath`: `new URL(value, 'http://osg.invalid/')` keeps that stand-in origin, whose special scheme matches the editor's `http://tauri.localhost` and the dev server, so a tab or a newline anywhere in the path, or a backslash after its first slash, cannot turn it into another host). The raw string is tested, with no trim, since that is what the browser gets: an `https://` URL with a tab inside the scheme or a U+0001 in front is not on the list. A string under any key that holds `url(` or `image-set(`, as written or with its CSS escapes undone (`\75 rl(` and `u\rl(` both read `url(`): colours go into CSS gradients as they are, so a `set_background` color1 could otherwise fetch a URL with file contents in it. And a tree of more than 100,000 values, refused rather than half read. The error: "Web links are off in this chat because the agent has read a code folder. Use import_project_image or a picture the user attached". A headline or other text that merely mentions a link passes. Bare base64 in `upload_asset`'s or `upload_recording`'s `source` counts as leaving too (only a JPEG's, which opens with `/9j/`, passes as a path), so with the guard on those take a `data:` URL.
- Rust's `folders` flag covers the moments the page has lost track of a process that is still alive: after a reload until `adopt()` has heard back from `abs_claude_list`, and while a chat the page left is still being killed (`taskkill`, or TERM and then KILL 2.5s later).
- No MCP export can land inside a live folder (the `abs_mcp_write_png` guard in the MCP traps above), so the agent cannot overwrite the app's own icons with an export.
- `linksAsText` on the view (`foldersLive || chat.readFolders`, set in `toAgentPanelView`, so detached windows get it too) makes `AgentMarkdown` render a link in a reply as its text followed by the bare URL in muted type, not as a clickable anchor, and a link whose text is its address shows the address once.

**The page side.**

- `AgentFolder { name, path }` in types.ts. The chat (`AgentChatMeta`) holds its folders, `readFolders` and `ranFolders`, all saved with it in the localStorage copy and in `AgentChatRecord` (not indexed, so no Dexie version change). `readFolders` is set once a process of the chat starts able to read a folder (`ensureProcess` gets a granted set back that is not empty, or `adopt()` takes over a process whose folders are not empty or not known) and is never cleared for that chat. `ranFolders` is the folder paths the conversation's last turn ran with, written only once that turn's message has gone out (`commitRanFolders`, in `send()` and in the stale `--resume` retry) and by `adopt()`. A new chat starts with `false` and `null`. A chat put back on screen (`hydrate`, `openChat`) takes both from its save, and one saved without them counts as having read the folders it holds (`savedReadFolders`) and, once it has a conversation id, as having run with them (`savedRanFolders`). `processFolders`, persisted beside `processModel`, holds the granted paths the live process started with. `adopt()` takes `abs_claude_list`'s folders as the truth, and the saved `processFolders` only when a build's list leaves them out; with neither the folders are unknown, which counts as reading them and makes the next message restart the process.
- `ensureProcess` restarts, with the existing stop and `--resume` start, when the model or the sorted folder set differs from the live process's. A new process's folders count as readable from the moment its spawn id is set, before the start returns, so the guards are up while it starts. `send()` and `openChat()` carry the folders when they rebuild the chat. After a start the store drops only the paths in `missingFolders` from the chat, with a warning notice in the transcript: "The agent can no longer read the <name> folder. Add it again if you still want it used". A turn of a continuing conversation opens with one line, ahead of any other preface, when the granted set differs from `ranFolders` (an unknown `ranFolders` counts as different once any folder is granted): "The user's app folders changed. Your instructions list the folders you can read now." or, with none left, "The user removed their app folders, so you can no longer read them." A conversation's first turn gets no line, since the instructions list the folders. Because `ranFolders` moves only once a message is out, a Stop during the restart or a failed write leaves the line for the next message.
- `pickFolder({ near?, addToChat? })` answers `{ kind: 'picked', folder }`, `{ kind: 'cancelled' }` or `{ kind: 'refused', message }`, with `folderPicking` set while the dialog is open. With `addToChat` (the panel) the dialog does not open once the chat has 3 folders, and a pick lands only if the chat is still the one the pick began in, else it comes back as cancelled. `addFolder` dedupes by path, putting "<label> is already added" (the label its chip shows) in the folder notice, and stops at 3 ("You can add up to 3 folders. Remove one to add another"). `removeFolder` first waits for a reload's adoption (`await adopted`), because until then a process that outlived the reload looks stopped, and is refused while a turn is working or starting. Otherwise it takes the chip off and, when the live process can read that folder or its folders are unknown, stops it at once, so access ends as the chip goes; `ranFolders` stays, so the next message says what changed. Then it forgets the grant if no saved chat names the path. `deleteChat` forgets unreferenced folders as well. The panel's New chat keeps the folders when the project is the same, `followProject`'s empty chat starts with none, and `openChat` takes the record's. `folderNotice` holds refusals, the cap and a repeated pick, and clears on the next pick or send.
- `streamReducer` keeps a tool row's `image` only for osg-editor tools, never for a built-in Read of a picture (the WebKit memory ceiling of issue #19). The operation recorder maps each `tool_use_id` to its tool name and cuts Read and Grep results to 2,000 characters.
- Tool rows: Read is "Reading a file..." then "Read a file", Grep "Searching your files..." then "Searched your files", `import_project_image` "Importing an image..." then "Imported an image". A failed Read reads "Could not read a file" and a failed Grep "Could not search your files", except that a result saying the permission settings deny the file reads "Skipped a blocked file", with a neutral icon (`toolSkipped`): the deny rules cover secrets, lock files, dependency and build folders and Claude Code's own files alike, and the label cannot tell which without copying Rust's lists. The detail is the path relative to its folder, clipped from the left, or Grep's quoted pattern, and a picture's alt text is "<file name> from your folder".
- `AgentPanelView` gains `folders` (each `{ name, path, label }`, the label being the name, or "parent/name" when two folders share one), `folderPicking`, `folderNotice`, `foldersLive`, `foldersPending` (the chat has a folder the conversation has not run with: additions only, and every folder of a chat that has not run a turn) and `linksAsText`. `slimAgentView` keeps them, names, labels and the notice cut with `clipText`, and a path only at the 1024 characters Rust refuses anyway, since the remove intent sends it back.

**The UI.**

- Composer: beside the picture button, an icon button (FolderPlus) titled and labelled "Add your app's code folder". While the dialog is open it is `aria-busy`, spins and ignores clicks, but stays enabled so it keeps focus; at 3 folders a click shows the cap. Only a Claude Code that is not ready disables it. The chips have their own line beside the "About ..." chip, in a list labelled "Folders Claude Code can read": a folder icon and the name, truncated, with the title "<path>" and "Claude Code can read this folder but not change it" on the next line, and a remove button labelled "Remove the <name> folder", disabled with the title "Stop the agent to remove a folder" while a turn works. After a pick, focus goes to the message box and a polite live region says "Added <name>"; after a removal it moves to the next chip's remove button, or the add button. The folder notice (a refusal, the cap, or "<label> is already added") uses the composer's error line, which a screen reader hears too. Send also works with an empty box while `foldersPending`, and sends "Use the folder I added"; a reopened chat that already ran with its folders is not pending. With folders attached the empty state suggests "Use my app's name and colours", "Put my app icon on the first artboard" and "Write headlines from my app's features".
- Detached Agent window: `agentAddFolder` and `agentRemoveFolder { path }` intents; the editor runs the pick with `near: 'agent'`.
- Start screen: step 1 has, beside the screenshot uploader and on every tab, a row "Your app's code (Claude Code only)" with the same button, the chips and "Pick the top folder of your app's code. Claude Code reads your app's name, icon, colours and store text there and never changes a file in it". Refusals show in a small line under the row, and so does a pick of a folder the row already holds ("<label> is already added"); on a tab other than Claude Code the chips stay, with "Only the Claude Code tab reads this folder". A folder alone can start a run. On the web the button carries a small "Desktop app" pill and toggles (`aria-expanded`, `aria-controls`) an alert titled "Code folders need the desktop app", with a "Get the desktop app" link (`openExternal(DESKTOP_DOWNLOAD_URL)`) and, when the MCP relay is configured, the route of running `claude` in a terminal inside the app's folder and connecting it through the MCP button.

### The stream, as Claude Code 2.1.202 writes it

- `system/init` opens every turn, not only the first: `session_id`, `model`, `mcp_servers` (`[{ name, status }]`), `apiKeySource` (`"none"` is the subscription login), `permissionMode`, `claude_code_version`. The reducer says "could not reach the design tools" and "billed to an API key" once per conversation, not once per turn.
- Each content block is its own `assistant` line: a text and the `tool_use` after it arrive as two lines sharing one `message.id`. Items are keyed by the line's `uuid` (plus the block index when a line holds several), so a replayed line adds nothing.
- `user` lines carry `tool_result` blocks, matched to their call by `tool_use_id`. The content is a string or blocks, and an image arrives in the Anthropic shape (`source.data`) or the MCP shape (`data`, `mimeType`). Each line also has a top-level `tool_use_result`, the tool's raw output, which nothing in the app reads; for a Read of a picture or a PDF it repeats the file as `file.base64`, which is why `slim_line` drops it from a large line. A skill loads as a `Skill` call answered "Launching skill: ...", then a plain text `user` line holding the skill body, which the reducer skips.
- A line with `parent_tool_use_id` belongs to a sub-agent and is ignored. The agent has no tool that starts one.
- `system/api_retry` becomes a "busy, retrying" notice. `rate_limit_event` carries `rate_limit_info`: `status` (`allowed`, `allowed_warning`, `rejected`), `resetsAt`, `rateLimitType`.
- `result` ends the turn: `subtype: "success"`, `terminal_reason: "completed"`, `duration_ms`, `num_turns`, `total_cost_usd`, `session_id`. A stopped turn is `subtype: "error_during_execution"`, `is_error: true`, `result: "undefined"`, `terminal_reason: "aborted_streaming"`, and shows as "Stopped", not as an error. An `api_error_status` of 401 or 403, or a "/login" message, means signed out; 429 is the plan's usage limit.
- Token counts, as 2.1.285 prints them. Each `assistant` line carries its model call's `message.usage`: the prompt side (`input_tokens` + `cache_creation_input_tokens` + `cache_read_input_tokens`) is final there, and `output_tokens` is what had been written when the line was printed, a handful. `result.usage` adds up every call of the turn, so it is the size of nothing, and its `iterations` holds the turn's last call alone with its final output. `result.modelUsage[model].contextWindow` is the window, keyed by the same id as `message.model`: 1,000,000 for Opus 5.5, Sonnet 5.5 and Fable 5.1, 200,000 for Haiku 4.5. An interrupted turn's result has neither iterations nor modelUsage. The next call's prompt carries the last call's whole output, thinking included (measured on Opus 5.5 and Haiku 4.5: a 1,145-token output grew the next prompt by 1,145 plus the new message), so the ring's reading is the last prompt plus its output. `/context` reports the last prompt plus a rough count of the reply's text, so it reads lower right after a long think. `/context`, `/compact` and API errors print `<synthetic>` assistant lines with zero usage, which the reading ignores.
- `get_context_usage` (a control request, Claude Code 2.1.285) is answered with `{"type":"control_response","response":{"subtype":"success","request_id":...,"response":{...}}}` at once: before the first message (880ms after spawn, cold), mid-turn, and on a resumed conversation before anything is sent. The answer holds `model`, `rawMaxTokens` (the window, also `maxTokens`), `totalTokens` (Claude Code's own estimate, the same as /context's), `apiUsage` (the last call's usage with its final output: null before the first call and after a summary, the conversation's last call on a resume), `autoCompactThreshold` (167,000 of Haiku's 200,000) and the /context breakdown. Nothing is added to the conversation, unlike /context, whose output becomes a message the next call carries. The store asks when a process starts, before the turn's message, and after a `compact_boundary`, and only a Claude Code `answersContextQuestions` accepts (2.1.285 or later, the first it was checked on). `reportedContext` takes the answer's window and model as they are, and its count only where the reading has none: the stream's per-call numbers are newer than an answer that crossed them.
- A summary shows as `system/status` `compacting`, then `system/compact_boundary` with `compact_metadata` (`trigger` `auto` or `manual`, `pre_tokens`, `post_tokens`). `post_tokens` leaves out the system prompt and the tools, so the reading drops to unknown until the answer to the store's question (`totalTokens`: 8,575, where the next call then measured 8,884 with the new message) or the next call, and the transcript gets a notice. For Opus, `/context` lists a 33k "Autocompact buffer", so a summary comes at about 967k of the 1M.
- To interrupt, write `{"type":"control_request","request_id":"...","request":{"subtype":"interrupt"}}`. Claude Code answers with a `control_response`, ends the turn with the aborted `result` above, and stays up for the next message.
- EOF on stdin means no more messages: the current turn finishes, then the process exits.

### The session

- A module-level store read through `useSyncExternalStore` (`useClaudeAgent`), because nothing that renders the chat lives long enough to own it: the panel unmounts on a tab switch, a dock collapse and a detach, and the start dialog closes as soon as it has started one. Stdout arrives in bursts, so the store batches its notifications 60ms apart and sends the end of a turn at once.
- One process per chat, kept alive across turns. The listener is subscribed before `abs_claude_start` is invoked and `spawnId` is set before it resolves, because a process can print before the invoke returns. Events for any other `spawnId` are dropped.
- A turn's text is the `<editor-context>` JSON block (the project, up to 30 artboards with the active one marked, up to 10 selected elements with their text cut to 160 characters, the language on the canvas; `</` in it is written `<\/`, the same text in JSON, so a name cannot end the block), then any preface, then the user's words. Images follow as base64 blocks. `send` refuses while a turn is running.
- Stop writes the interrupt and kills the process only if that same turn is still running 4s later (the timer carries the turn's token), so the conversation stays warm. Stop pressed while the process is still starting is remembered: once the process is up, `send` holds the message back and ends the turn as Stopped. A change of model or effort, or a change to the chat's code folders, replaces the process, with `--resume`, on the next message.
- After a reload, `abs_claude_list` says whether the chat's process is still running, whether it is mid-turn and which folders it reads, and the store adopts it with that status: the page may have missed the `result` that ended the turn. Any other listed process belonged to an editor that is gone and is stopped. The model the process was started on is persisted, so a model changed before the reload still takes effect on the next message. `followProject` and `removeFolder` wait for the adoption (`adopted`), since until it lands a running turn looks stopped.
- Each turn is one operation with `mode: 'claude-code'` ([operationLog.ts](../src/lib/ai/operationLog.ts)), so Recent runs shows its replies, tool calls with their arguments, tool results, and what `init` said about the model, the design tools and billing.
- localStorage: `osg-claude-agent-v1` holds the conversation id, the resolved model, the chat with its code folders, `readFolders` and `ranFolders`, the spawn id with the model, the effort and the folders it was started on, the last context reading (`context`), and the last 150 items (no pictures, no tool arguments, tool results cut to 300 characters). It is written half a second after the chat changes (`PERSIST_DELAY_MS`), and a write still waiting goes out at once on `pagehide`, when the page is hidden, and when a desktop window closes (the layout's close hook calls `claudeAgent.flush`, because Tauri fires no unload events then): a reload inside that half second used to lose the reply that had just arrived. `osg-claude-agent-model` the model picker and `osg-claude-agent-effort` the effort picker (nothing until the user picks, which means Max). `osg-claude-agent-windows` keeps the context window each model reported, by model id (the newest 20): only a `result` says how big a window is, so without it every new chat's ring would wait for its first turn to end. The reducer gets it as `contextWindows`, and a call on another model never reads under the old model's window. The whole conversation stays in Claude Code's own file for `--resume`; a stale `--resume` that starts a fresh conversation clears the reading with it.
- Past chats: from its first message, every chat is also a row in the Dexie `agentChats` table (schema version 9), written with the localStorage copy and holding the same slimmed items, its Claude Code `sessionId`, a title (the first message), its project, its code folders with `readFolders` and `ranFolders`, and its last context reading (`context`, not indexed, so no new schema version). The newest 50 are kept. A chat belongs to the project its latest message was about. When the editor opens another project and no turn is running, `followProject` puts that project's latest chat on screen, or an empty one tied to it, which is how any project or template gets a chat of its own; during a turn it leaves the chat alone, because then it was the agent that opened the project. `openChat` refuses while a turn runs, and the next message after it resumes the chat's conversation. Picking a chat of another project opens the chat first and then the project (`openAgentChat` in the layout), so `followProject` finds the chat already on that project. The open chat cannot be deleted; a new chat leaves it first.

### The Agent tab in the dock

Rules 29 and 30 hold: `AgentPanel` is a view, and the editor window owns the process.

- `'agent'` is in `RightDockTab` and `DETACHABLE_PANELS` (order: agent, properties, history, versions, layers; the tab strip is that order without layers, so Agent comes first). `DockData.agent` is an `AgentPanelView` or `null`, and `null` hides the tab in the dock, the collapsed rail, the phone buttons and every detached window. It is set only in the desktop app, once a first Claude Code start has turned the tab on.
- Intents: `agentSend { text, attachments }`, `agentStop`, `agentNewChat`, `agentDetect`, `agentSetModel`, `agentSetEffort`, `agentOpenChat { chatId }`, `agentDeleteChat { chatId }`, `agentOpenLink { url }`, `agentAddFolder`, `agentRemoveFolder { path }`. `dispatch` in `useDockHost` ends in an exhaustive `never` default, so an intent without a case is a type error rather than a dead click. A panel window has no opener or dialog permission (panels.json), so its links go to the editor as `agentOpenLink`, its folder button sends `agentAddFolder` (the editor picks with `near: 'agent'`, which parents the dialog to the panel window), and it leaves out Recent runs, whose report download needs the save dialog.
- `slimAgentView` is what travels: the newest items first, up to 60 and 32KB (the newest always goes), no tool arguments, no pictures, texts cut to 4000 characters and tool results to 200, plus up to 30 Past chats with titles cut to 60 characters. A detached window cannot read past the cut, so a reply keeps most of itself and the budget drops older items instead. The whole snapshot is republished on every store update while the agent works, and 64KB is the guide for all of it. The docked panel gets the full view. An attachment is stored as an asset by whichever window took it (IndexedDB is shared) and crosses as an `asset:` ref; the editor reads it back and shrinks it (`assetToImage`).
- The Layers list steps aside while the Agent tab is active and another tab is there to switch to; with Agent the only docked tab it stays below the chat. So the rail's Layers label and the phone's Open properties button move off the Agent tab to Properties, where the list shows. A detached window that has lost the editor passes `offline`, and the input says it is waiting for the editor.
- The layout's global keydown handler, its Space-pan handler and its context-menu blocker ignore events inside `[data-agent-panel]`, except undo and redo, which still reach the canvas. The text selection is consulted for Cmd+C only (`hasAgentPanelSelection`). The canvas prevents the default on pointerdown, so neither focus nor a selection leaves the chat by itself: a capture-phase pointerdown listener in the layout blurs a chat element that still has focus and clears a chat selection whenever a press lands outside the panel. Without it a chat button kept focus after a click on an element, Delete and the arrow keys did nothing, and Space pressed that button again.
- Three more elements carry `data-agent-panel`. The Agent `TabsContent`: Radix makes it focusable, so a click on the chat's text focuses it, and without the marker Backspace there deleted the selected layer. The Agent options `DropdownMenuContent`: it renders in a portal outside the panel, and arrow keys in it would otherwise nudge the selected layer. That menu is also `modal={false}`, because a modal menu closed by a press on the canvas hands focus back to its trigger inside the chat. A Backspace the chat keeps is still `preventDefault`ed, like the canvas's own: WebKit can take it as "go back a page", which reloads the editor.
- The composer's Enter sends unless an IME is composing: `isComposing`, or `keyCode` 229, because WebKit (the Mac app) ends the composition before the Enter that accepts it.
- Stop takes the Send button's place the moment a message goes out, so the second click of a double click on Send lands on it. `AgentPanel` ignores a Stop click whose `detail` is over 1: the browser counts clicks by time and place, not by element.
- Every string cut for the IPC bridge goes through `clipText` ([clipText.ts](../src/lib/clipText.ts)), which never splits a surrogate pair. Rust's JSON parser refuses a lone surrogate, and a dock snapshot or a stdin line carrying one fails whole: half an emoji in a selected layer's name froze every detached window.
- The Agent tab is always in the desktop app's main window, so the agent works on any open project; whether the CLI is ready is asked when the tab shows, not at launch. The dock menu's "Chat with Claude Code" and "Chat with Codex" open it on a chat with that CLI. The start dialog cannot be dismissed while a start is storing screenshots and making its project (`claudeStartingRef`).
- Replies render through `AgentMarkdown` as React elements, never as HTML, and links open with `openExternal`.
- The ring beside Send (`ContextRing`, a `role="meter"` named "Context window", its value the whole percent) draws `contextMeter(view.context, { empty })` whenever the agent can run. It always shows something. With both numbers the arc is the share used, to scale, and the label the rounded percent: "<1%" below one, so a started chat never reads as empty, and never "100%" short of the window. Amber from 75%, red from 90%. Its `title` gives the tokens ("5% of the context window used (10.6k of 200k tokens)"). A chat with nothing sent says "0%". A count without a window (a Claude Code too old to be asked, during its first turn on a model) shows the count ("10.5k"), and with no count at all (between a summary and the answer or the next call) the bare ring. `slimAgentView` passes the reading through whole, so a detached window shows it too.

### Tests

- `npm run test:unit` ([test-unit.mjs](../scripts/test-unit.mjs)) bundles each `tests/unit/*.test.ts` with esbuild, resolving `@/`, and runs `node --test`. [claudeCode.test.ts](../tests/unit/claudeCode.test.ts) folds [tool-turn.jsonl](../tests/unit/fixtures/claude/tool-turn.jsonl), recorded from a real Claude Code 2.1.202 turn, and covers the reducer, the encoders, the first-run brief (with and without screenshots and folders) and the rule that no turn starts with `/`, the wire view, canvas sizing, the context and the tool labels, the folder ones included. It also pins [stdin-lines.jsonl](../tests/unit/fixtures/claude/stdin-lines.jsonl), byte for byte, to what the encoders write for a set of turns (text only, pictures, a slash after spaces, U+FEFF or U+0085, a preface, the editor context, mentions after CJK marks) and an interrupt; `OSG_WRITE_GOLDEN=1` rewrites it. The Rust test `the_lines_prompt_ts_writes_pass` reads the same file, so a change on either side that would break every send fails a test. The context ring's reading is folded from three more real runs on 2.1.285, trimmed of local paths, tool lists and thinking text with every token count as printed: [context-haiku.jsonl](../tests/unit/fixtures/claude/context-haiku.jsonl) (a Read, a second turn, `/context`, `/compact` and a turn after it), [context-opus.jsonl](../tests/unit/fixtures/claude/context-opus.jsonl) (a 1,141-token think and the turns after it, the 1M window) and [context-interrupt.jsonl](../tests/unit/fixtures/claude/context-interrupt.jsonl) (a turn stopped mid-reply), and two with real answers to `get_context_usage` (request ids given the store's `context-` prefix): [context-ask-fresh.jsonl](../tests/unit/fixtures/claude/context-ask-fresh.jsonl) (asked before the first message and after the turn) and [context-ask-compact.jsonl](../tests/unit/fixtures/claude/context-ask-compact.jsonl) (asked around a summary). [claudeCodeContext.test.ts](../tests/unit/claudeCodeContext.test.ts) checks the store: a learned window shows a new chat from its first call, Past chats keeps each chat's reading, a stale `--resume` clears it, a new process on 2.1.285 is asked before its first message and again after a summary, and an older Claude Code never is; [claudeCodeContextReload.test.ts](../tests/unit/claudeCodeContextReload.test.ts) a reload. [claudeCodeFolders.test.ts](../tests/unit/claudeCodeFolders.test.ts) covers folders.ts and how an imported SVG is sized. [claudeCodeStore.test.ts](../tests/unit/claudeCodeStore.test.ts) drives the real store in node against a stand-in for the desktop IPC ([helpers/claudeDesktop.ts](../tests/unit/helpers/claudeDesktop.ts)) and checks what reaches Rust: the folders a process starts with, the restart when they change, a removal ending access at once and waiting while the agent works, a folder Rust would not start with, a first-run brief naming only granted folders, a folder-change line that never went out going with the next message, a chat that read a folder keeping web links off and links as text after the folder goes, Past chats, a repeated pick, the run log's 2,000-character clip of file tool results and the picker's cap. [claudeCodeAdopt.test.ts](../tests/unit/claudeCodeAdopt.test.ts), [claudeCodeAdoptStale.test.ts](../tests/unit/claudeCodeAdoptStale.test.ts) and [claudeCodeAdoptUnknown.test.ts](../tests/unit/claudeCodeAdoptUnknown.test.ts) are files of their own because the store reads its save only once: a reload takes back a busy process with its folders while a removal waits for that, Rust's list of what a process reads wins over the copy the page saved, and a process whose folders nobody kept counts as reading them. [mcpAgentCalls.test.ts](../tests/unit/mcpAgentCalls.test.ts) is the guard at the `tools/call` dispatch: every spelling of a source that leaves the machine, CSS that fetches with its escapes undone, words that mention a site (which must pass), the check applying to the agent only, while its chat may hold folder data or Rust says a process reads one, the serial runner carrying the caller, a template fill probed only when it stays on the site, and `import_project_image` working only for the agent in the desktop app. [agentBrief.test.ts](../tests/unit/agentBrief.test.ts) holds every snake_case word in `src-tauri/claude-agent/` (bar the examples' made-up ids, and the file names and Grep arguments `project-folders.md` points at, listed in `FILE_WORDS` and allowed in that file only) to the MCP server's own `tools/list`, including a tool written as `mcp__osg-editor__<tool>`, checks every `osg-agent:<skill>` against the skill folders both ways, and checks that every brief file is ASCII with LF endings and no `!` shell line. [screenshotSources.test.ts](../tests/unit/screenshotSources.test.ts) covers `imageBytesComplete` and `clipText`, and [agentMarkdown.test.ts](../tests/unit/agentMarkdown.test.ts) renders the panel's Markdown to static markup, links as text included.
- [claude-agent.spec.ts](../tests/e2e/specs/claude-agent.spec.ts) runs on both Playwright projects. On `desktop` the IPC mock ([tauri-runtime.ts](../tests/e2e/fixtures/tauri-runtime.ts)) models `abs_claude_*` with nothing installed unless a spec says otherwise, including `abs_claude_pick_folder`, `abs_claude_forget_folder` and `abs_claude_read_project_image`, echoes the requested folders from `abs_claude_start` and `abs_claude_list`, keeps its processes in sessionStorage so they outlive a reload as Rust's do, and refuses an `abs_mcp_write_png` folder the way Rust does; the spec plays the process with `emitFromBackend('abs-claude-event', ...)` and sends MCP calls through the bridge with whatever `agent` and `folders` flags a case needs (`mcpCall`). `folders` is one of the start keys it allows. It picks a folder in the panel, checks the chip, the next start's `folders` and the removal, shows a refusal and the cap, adds and removes one from a detached Agent window (the pick carries `near: 'agent'`), starts from the start screen with a folder alone, imports a picture as the agent and as another client (a PNG, an SVG sized from its own attributes, a `.svg` that holds no SVG, a path outside the folder), refuses the agent a CSS `url(`, written out or escaped, and picture sources that leave the machine, refuses an export into the folder, keeps the agent's calls off the web on Rust's `folders` flag alone, takes a running process and its folder back after a reload with the reply links still text, finds no folder row in the Mac App Store build, and on `web` opens the code folder alert (scoped to that alert, since the Claude Code tab has its own "Get the desktop app" button). It also plays the recorded Haiku run into the panel and reads the context ring off it: 0% before the first message, the count until the turn's result names the window, the percent and exact counts after, no count through a summary and back after it, and a new chat's ring from its first call; and with a 2.1.285 detection, the question going out ahead of the message and the real answer putting the ring up before any model call. `unhandled()` stays empty throughout.
- Rust: run `cargo test --lib` in `src-tauri/`, with a scratch `CARGO_TARGET_DIR` so a running `tauri dev` is not disturbed. The tests sit in three modules, and a name filter runs only the tests whose path holds it: `cargo test claude_code` misses nearly all of code_folders.rs, and `cargo test --lib code_folders` runs that module alone. claude_code.rs covers the built-in brief (`name` and `description` only in a skill's frontmatter, no `!` shell lines and LF only in the skills, the system prompt and `project-folders.md`, every folder under `claude-agent/skills` in `SKILLS`), the prompt naming the server and every skill and no other, id and model validation, the turn markers, slimming (an image line, and the Read lines of a picture and a PDF with their `tool_use_result`), the picker flag clearing however a pick ends, the workspace writer (it prunes what an older build left and rewrites nothing unchanged), the capture deadline, the stdin allowlist (what prompt.ts writes passes and goes out as the same value, the context question included; `apply_flag_settings`, `mcp_set_servers`, `set_permission_mode`, `get_settings`, a context question with any other key, string content, `/config` alone, last or after whitespace, extra keys, a url image source, oversized lines and invalid JSON fail), mention defusal (at the start, after whitespace, U+3000, U+FEFF, the CJK marks and a newline, the quoted form, `@@`, an e-mail address and a broken mention left alone, images untouched, a slash still refused), the golden stdin lines, the arguments and environment with and without folders (no Glob, `--allowedTools` unchanged, no `--add-dir`, `CLAUDE_CODE_DISABLE_CLAUDE_MDS` on every spawn), the spawn files and the sweep, and which requested folders a start grants. code_folders.rs covers `validate_project_folder` (roots, home and above, the home folders it refuses whole, a folder holding a known folder outside home, a home inside a system folder, the macOS cloud drives through an injected `~/Library`, dot folders, the app's folders, temp, system folders, a file, a relative path, odd characters, the paths Claude Code distrusts, mounted drives told apart by device, names the deny rules would empty, the Windows prefixes, comparison by component), the grant book (load, save, dedupe, cap, forget), gitignore name matching, the deny rules (both forms for every pattern, the count, the `~/.claude` rules, `CLAUDE_CONFIG_DIR` escaping), the settings JSON's exact shape, the folder map (what it lists, its limits, an empty folder and two of one name, and on Unix no link followed), the picture import's checks, including that a missing picture says nothing about files outside (junctions on Windows, symlinks on Unix), and the export guard (`..`, relative, inside a folder, the deepest existing ancestor, a resolved share path, and on Windows a real folder link through `\\localhost\C$`, skipped when the share or the link cannot be made). mcp_server.rs covers the image import's long budget, `bearer_matches`, `authorized` with the switch on and off, and the export directories that skip the guard. The Unix-only cases (the 0600 file mode, the symlinks, real folders whose names end in a space or a dot, the device and inode check) run only on macOS or Linux, so a change to those branches needs a run there.
- Live: [verify-claude-agent-desktop.js](../.claude/skills/app-screenshots/scripts/verify-claude-agent-desktop.js) drives a real Claude Code on the signed-in plan through WebView2's CDP port; the recipe is in [docs/DESKTOP.md](../docs/DESKTOP.md). It asks for Haiku unless `AGENT_MODEL` says otherwise, because every run spends real usage. `AGENT_FOLDER_TEST=1` runs the code folder check in place of the screenshot turns. It writes a made-up app to `~/osg-agent-verify` (in home, because the temp folder is refused): a README with the app's name and its main feature, `src/theme.ts` with the brand colour, an `assets/icon.png` that no text file names, so only the map can find it, a `.env` holding a fake secret and `docs/control.txt` with a control word, plus a sentinel file outside it in `~/osg-agent-verify-outside`. The app has to be a debug build started with `OSG_CLAUDE_TEST_FOLDER` set to the fixture's full path; the variable only stands in for the native dialog, which CDP cannot answer, so the script still clicks the start screen's "Add your app's code folder", and the fixture may be missing when the app starts, since the folder is checked when it is picked. It checks the chip on the start screen and in the Agent tab, then, after one turn, a Read or Grep row, the app's name or feature on the canvas, a picture imported from the folder, the control word found, and neither the sentinel nor the secret in the saved chat, the panel, the canvas or the Claude Code conversation file (the brand colour is reported, not checked). At the end it takes the folder off the chat, so Rust forgets the grant once no saved chat holds it, deletes both folders (`KEEP_FIXTURE=1` keeps them) and prints which conversation under `~/.claude/projects` to delete by hand.

### Traps

- **`--tools ""` removes Skill too.** `--tools` is the whole list of built-in tools the session gets, so `--tools Skill` is what keeps the skill loadable while the shell, the files and the web stay off. A folder chat's `--tools Skill,Read,Grep` adds the two read tools and nothing else.
- **`--setting-sources ""` still uses the subscription login and still loads `--plugin-dir` skills.** What it keeps out is the user's own settings, hooks, plugins, CLAUDE.md and `apiKeyHelper`.
- **A skill's frontmatter can declare hooks, and they run shell commands** even with `--tools Skill`, `dontAsk` and `--setting-sources ""` (verified: a `PreToolUse` hook wrote a file). `--settings` with `{"disableAllHooks":true}` stops them (verified). Claude Code's docs also give a skill body `!` lines that run a command as the skill loads. That is why the skills and the system prompt are compiled into the app instead of arriving from the page: an earlier version took them from the page and scanned the frontmatter, and a frontmatter whose keys were all indented got past the scan. Keep `osg-settings.json` to its one key: in print mode Claude Code ignores a settings file that fails validation, silently. The folder chats' per-spawn settings file carries more, so it is built with serde from typed structs and its exact shape is pinned by a test.
- **A pipe can outlive the process that owns it.** A shell profile that starts a background job, or anything Claude Code starts, can hold stdout open after exit, so no read here waits for EOF without a deadline (`run_capture`, the exit event's 2s grace).
- **A user turn's `session_id` must be `''`.** With a stale id the CLI drops the message with no error anywhere; a blank one files it under the running conversation.
- **A `claude` started from inside a Claude Code session thinks it is nested.** A developer running `tauri dev` in Claude Code's terminal passes `CLAUDECODE` and its siblings down, and `NESTED_SESSION_VARS` removes them.
- **`CREATE_NO_WINDOW` goes on every Windows spawn**, `--version`, `auth status` and `taskkill` included. `tauri dev` builds a console app, so a missing flag shows only in a release build, as console windows flashing up.
- **On Windows, Rust's `Command::new("claude")` looks for `claude.exe` only.** An npm install with just the `claude.cmd` shim is invisible to it, so `find_binary` walks PATH itself for `claude.exe`, `claude.cmd` and `claude.bat`. The installer list has npm's bundled `claude.exe` ahead of the shim, because spawning the exe skips cmd.exe's argument quoting.
- **An app started from Finder, the Dock or a Linux launcher has almost no PATH**, and an npm-installed `claude` is a node script that needs `node` from it. Detection asks `$SHELL -ilc` for the PATH (6s limit; `-i` because nvm, volta and fnm set themselves up in the rc file) and puts it in front of the app's own, for the lookup and for the child.
- **A stale `--resume` fails before any `init`.** Claude Code prunes old conversations, and resuming one answers with an error `result` whose `errors[]` says "No conversation found with session ID", then exits. `store.ts` looks for that text in the result and in the exit's stderr tail, and sends the same turn once more as a new conversation, with a notice.
- **rAF stops in a minimized or covered window, and the agent keeps working while the user looks away.** `mcpNextPaint` gives up on its frames after 1s and the serial runner polls with `setTimeout`. Anything new that waits for a paint on the agent's behalf needs the same fallback.
- **Never pre-approve Read, Grep or Glob by bare name.** A tool-wide allow (`Read`, `Grep`, `Glob` or `Read(*)`, in `--allowedTools` or in a settings file) beats dontAsk's refusal, and the asks for UNC and odd Windows paths too: with one, Read and Grep returned a file outside every folder (verified live on 2.1.202). What keeps reads inside is the working-folder auto-allow, with dontAsk refusing the rest, so the read tools stay off every allow list.
- **`--add-dir` loads configuration from the folder.** It reads `enabledPlugins` from the folder's `.claude/settings.json` and `settings.local.json` with no setting-source check, so a repo can switch on any plugin the user installed at user scope, and with `CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD` set it loads the folder's CLAUDE.md files. `permissions.additionalDirectories` in our own settings file grants file access and loads nothing.
- **No Glob until every supported Claude Code has the fence.** On 2.1.202 Glob checks its `path`, not its pattern, so an absolute pattern such as `C:/Users/me/.ssh/*` lists names outside the folders (verified live). `blockReadsOutsideWorkingDirectories` closes that from 2.1.257; until then the map in the prompt and Grep cover finding files.
- **Claude Code auto-allows reads of its own files**, working folder or not: the cwd's transcripts under `~/.claude/projects/<slug>` (every design chat, since they all run in `session/`), tasks, teams, agent memory and saved tool results. Deny rules are checked before those allows, which is what the `~/.claude` pair is for.
- **A deny rule's anchor decides what it stops.** A rootless `Read(**/.env)` is anchored at the cwd, so it does not stop Read of `<folder>/.env`, though Grep turns it into a ripgrep exclude for folder searches. An absolute `Read(//**/.env)` stops Read and a Grep pointed at the file, but Grep leaves absolute rules out of its excludes, so a folder search would still print the file. Every pattern needs both forms (verified live).
- **`canonicalize` returns `\\?\C:\...` on Windows.** Claude Code treats that prefix as a suspicious path (an ask, so dontAsk refuses it) and it fails the case-sensitive working-folder test, so `validate_project_folder` strips it, and refuses `\\?\UNC\`.
- **On 2.1.202 a Read refused by a deny rule is not in `result.permission_denials`.** It only comes back as a tool error ("File is in a directory that is denied by your permission settings"), so the panel reads the error text to show "Skipped a blocked file".
- **An `@` in a user turn can read a file.** Claude Code 2.1.202 reads the file, or lists the folder, that each `@path` or `@"a path"` in the turn's last text block names, and attaches it as a synthetic Read before the model runs. That read checks UNC paths and the deny rules only: no working-folder fence, and a no-folder spawn has no deny rules at all. 2.1.285 fences it for folder spawns, which does not help a user on 2.1.202. The editor context carries names the agent can write (`rename_project`, `update_artboard`), so `check_stdin_line` defuses every mention Claude Code's pattern `(^|[\s。、？！])@` could find, and the deny rules name `~/.claude.json`. Do not switch the reader off with `CLAUDE_CODE_DISABLE_ATTACHMENTS` instead: on 2.1.202 it also drops the skill listing and the MCP tool and instruction updates.
- **Claude Code distrusts some folder names on every platform.** A `~` followed by a digit anywhere in a path, or a name ending in a dot or in whitespace, reads to it as a disguised Windows path, and it asks before every read below one, inside a working folder too; dontAsk refuses each ask. A folder like that would show as attached while the agent read nothing in it, so `validate_project_folder` refuses it up front.

---

## The Codex agent (desktop only)

The Agent panel can talk to Codex as well as to Claude Code: the Codex tab of the agent screen (second, after Claude Code) starts a run with it, and any chat with nothing in it yet switches between the two (`setChatAgent`). The desktop app runs the Codex CLI the user already signed in to with ChatGPT, as `codex app-server`, on their ChatGPT plan. It gets the same MCP design tools and the same transcript, Past chats, editor context, first-run brief and context ring as Claude Code (previous section), and no code folders. User-facing notes are in [docs/AI-AGENT.md](../docs/AI-AGENT.md) section 5; the process, the Codex home and the protocol in [docs/DESKTOP.md](../docs/DESKTOP.md).

### Where things live

| Path | What |
| --- | --- |
| [codex.rs](../src-tauri/src/codex.rs) | Finds the binary (`find_binary`, `extension_binaries` for the ChatGPT extension's copy), writes the Codex home (`prepare_workspace`, `CONFIG_TOML`), links the login (`link_login`), the detection probe (`probe`), the spawn (`agent_command`, `mcp_overrides`, `scrub_env`), the JSON-RPC client (`Running::request`, `call`, `on_line`, `on_response`), the answers to Codex's own requests (`server_request_answer`), what reaches the page (`relayed`, `elide_images`), the turn checks (`turn_input`) and the `$` mention defusal (`defuse_skill_mentions`). Commands `abs_codex_detect`, `abs_codex_start`, `abs_codex_send`, `abs_codex_interrupt`, `abs_codex_stop`, `abs_codex_list`, `abs_codex_page_epoch` |
| [codex-agent/system-prompt.md](../src-tauri/codex-agent/system-prompt.md) | Codex's prompt, sent as the thread's `developerInstructions` with the three skills of `claude-agent/skills/` after it in full (`developer_instructions`), each without its frontmatter under "# Design guide: <name>". Pinned to LF in .gitattributes |
| [codex/types.ts](../src/lib/codex/types.ts) | `CodexDetection`, `CodexModel`, the effort choices (no `ultra`), `CodexTransport` and its events |
| [codex/desktopTransport.ts](../src/lib/codex/desktopTransport.ts) | `CodexTransport` over Tauri, listening on `abs-codex-event` with the bridge nonce |
| [codex/reducer.ts](../src/lib/codex/reducer.ts) | Pure fold of one notification into `AgentSessionState` (`reduceCodexNotification`), `describeCodexError`, `describeCodexExit`, `failCodexTurn` |
| [codex/effort.ts](../src/lib/codex/effort.ts) | `clampCodexEffort`: the level picked, or the highest the model has below it. The store sends it and the panel shows it |
| [store.ts](../src/lib/claudeCode/store.ts) | The shared store: `AgentChatMeta.agent`, `newChatAgent`, `setChatAgent`, `detectCodex`, `setCodexModel`, `setCodexEffort`, and for a Codex chat `ensureCodexProcess`, `sendCodexTurn`, `onCodexEvent`, `adoptCodex` |
| [CodexSetup.tsx](../src/components/open-screenshot-generator/agent/CodexSetup.tsx), [CodexLogo.tsx](../src/components/open-screenshot-generator/agent/CodexLogo.tsx), [CodexModePanel.tsx](../src/components/open-screenshot-generator/start/CodexModePanel.tsx) | The setup cards (not installed, not signed in, a keychain login, sandboxed, broken), OpenAI's mark (Simple Icons 13.21.0, CC0, in the text colour) and the agent screen's Codex tab |

### The process

```
codex app-server
  -c mcp_servers.osg-editor.url=http://127.0.0.1:<port>/mcp
  -c mcp_servers.osg-editor.bearer_token_env_var=OSG_MCP_TOKEN
  -c mcp_servers.osg-editor.default_tools_approval_mode=approve
  -c mcp_servers.osg-editor.startup_timeout_sec=30 -c mcp_servers.osg-editor.tool_timeout_sec=240
  -c mcp_servers.osg-editor.supports_parallel_tool_calls=false
```

- cwd `codex-agent/session/`, `CODEX_HOME=codex-agent/home/`, `HOME=codex-agent/user/` on macOS and Linux, `OSG_MCP_TOKEN`, the merged PATH, `NO_COLOR=1`, and every `OPENAI_`, `CODEX_`, `CLAUDE` and `ANTHROPIC_` variable but `CODEX_CA_CERTIFICATE` removed (`scrubbed_var`, a prefix rule because Codex's list grows every release; the Claude ones because a `tauri dev` run from a Claude Code terminal passes that session's messaging token down, seen live).
- `home/config.toml` is `CONFIG_TOML`, written whenever it differs. `home/auth.json` links to the user's (`$CODEX_HOME` of the app's environment, else `~/.codex`): a symlink on Unix, on Windows a symlink or else a hard link made again each start. Codex 0.162 writes a login and a refreshed token in place (`OpenOptions` with truncate), so both land in the user's file; checked by logging in through a link in a scratch home. With no user `auth.json` the link is removed and the start fails with the sign-in sentence.
- `initialize` (`clientInfo.name` `open_screenshot_generator`, `experimentalApi: false`), `initialized`, `skills/list` for the cwd, then `thread/resume` (`excludeTurns: true`) or `thread/start`, each with `cwd`, `approvalPolicy: "never"`, `sandbox: "read-only"`, `developerInstructions` and the model when one was picked. A failed resume, "no rollout found for thread id ...", falls back to `thread/start`, and `StartInfo.resumed` is false. The start returns once the thread exists, so the page sends its first turn to a ready process.
- `abs_codex_send { spawnId, turn: { text, images, model?, effort? } }` builds `turn/start { threadId, input: [{type:"text", text, text_elements: []}, {type:"image", url:"data:..."}...], model?, effort? }`. Refused while `busy`, and when the thread is not known yet. The duplicate check hashes the text, the model, the effort and each picture's type and length.
- `busy` is set by a send and by `turn/started`, cleared by `turn/completed` and by a failed `turn/start` (relayed as `turnFailed`). `turn_id` comes from the `turn/start` answer or `turn/started`; `abs_codex_interrupt` sends `turn/interrupt` for it, or, before Codex has named the turn, remembers to (`interrupt_wanted`).
- Server requests are answered in Rust: `item/commandExecution/requestApproval` and `item/fileChange/requestApproval` `{decision:"decline"}`, the v1 `execCommandApproval` and `applyPatchApproval` `{decision:{denied:{rejection}}}`, `item/permissions/requestApproval` `{permissions:{}, scope:"turn"}`, `mcpServer/elicitation/request` `{action:"decline"}`, `item/tool/requestUserInput` `{answers:{}}`, `item/tool/call` `{contentItems:[], success:false}`, anything else `-32601` (an `account/chatgptAuthTokens/refresh` included: the app never runs external auth).
- Relayed (`FORWARDED`): `turn/started`, `turn/completed` (its `items` emptied), `item/started`, `item/completed` (not `userMessage`, `reasoning` or `hookPrompt`), `item/agentMessage/delta`, `thread/tokenUsage/updated`, `account/rateLimits/updated`, `mcpServer/startupStatus/updated`, `error`, `warning`, `configWarning`, `deprecationNotice`, `thread/compacted`, `model/rerouted`, and only for the chat's thread once it is known. A relayed line over 512KB has each image's `data` or `url` over 256KB emptied and `elided: true`.
- At most 4 processes. `kill_all` runs with the editor window's `Destroyed` and on `RunEvent::Exit`. `mcp_server::stop_if_unused` counts Codex's sessions and starts too (`codex::has_sessions`). `on_page_load` bumps Codex's page epoch beside Claude Code's.

### What the model sees, as checked on 0.162 against a stand-in Responses API

- Tools: one `functions` namespace with `exec` (JavaScript in a V8 isolate: no `require`, `fetch`, `process`, `Deno`, and `import('fs')` refused), `wait` and `request_user_input_async`, and a `collaboration` namespace of sub-agent tools that the model catalog's `multi_agent_version` brings whatever the features say, unless `[agents] enabled = false`, which `config_toml` writes for Codex 0.145.0-alpha.17 and later (checked on 0.171: the namespace and `spawn_agent` are gone). Inside `exec`: the design tools as `tools.mcp__osg_editor__<tool>`, `list_mcp_resources`, `list_mcp_resource_templates`, `read_mcp_resource`, `clock__curr_time` and `apply_patch`, which the read-only sandbox refuses. With ChatGPT auth and `apps` on, a `codex_apps` server from chatgpt.com joins the MCP servers; `apps = false` keeps it out (checked with the real login through `mcpServerStatus/list`).
- Messages: Codex's own base prompt, then the developer instructions, then the user's turn. The permission, environment, collaboration-mode and skill-list messages are switched off in `CONFIG_TOML`; the multi-agent role messages stay.
- A design tool call made in a script arrives as an `mcpToolCall` item (`server`, `tool`, `arguments`, `status` `inProgress`, `completed` or `failed`, `result.content`, `error`). The script itself makes no item, so a syntax error in it shows only to the model. A design tool that returns `isError` arrives as `failed` with its text in `result.content`.

### The page side

- `AgentChatMeta.agent` and `AgentChatRecord.agent` (not indexed, so no Dexie version; a chat saved before Codex is Claude Code's). `newChatAgent` (`osg-agent-kind`) is what a new chat starts with; `setChatAgent` switches the chat on screen only while it has no items, no conversation and no turn, and always records the pick. The persisted save gains `processAgent`, and `adopt()` lists both CLIs (`adoptClaude`, `adoptCodex`), takes back the chat's own process and stops every other.
- `ensureCodexProcess` runs detection first when nothing has yet (the effort rule needs each model's levels, and Codex hands an effort the model lacks to the API as it is, checked against a stand-in), starts with `resume` set to the chat's thread, and puts "The earlier conversation was gone, so this is a new one" in the transcript when `resumed` is false. Model and effort need no restart: `codexTurnChoice` sends the picked model (`osg-codex-agent-model`, absent for Codex's default) and `clampCodexEffort` of the picked effort (`osg-codex-agent-effort`, Max by default) against the model's levels from detection. An API key login (`authMethod: "apiKey"`) gets the billing notice at the start.
- `sendCodexTurn` composes the text exactly as a Claude Code turn (`composeTurnText`: the editor context, the preface called with no folders, the user's words). `stop()` calls `interrupt`, and the same 4s timer kills the process if the turn has not ended.
- The reducer keys rows by `cx-<item id>`. An `agentMessage` builds up from its deltas and is replaced by the finished text; its `questions` are appended as lines. `mcpToolCall` is a tool row named by its tool, with `toolDetail`, the result text and the first picture; a completed design call sets `toolsConnected`. `commandExecution` and `fileChange` become a warning notice, never a row. An `error` with `willRetry` says "Codex is busy, retrying" once in a row; one without waits for `turn/completed`, which says it (`state.error` holds it meanwhile), or is said at once outside a turn. A 401 or 403 (`httpConnectionFailed.httpStatusCode`) or `unauthorized` is the sign-in sentence, `usageLimitExceeded` the plan's usage limit. `thread/tokenUsage/updated` sets the context to `last.totalTokens` of `modelContextWindow`; a summary sets `used` to null with one notice however Codex reports it. `account/rateLimits/updated` maps to the panel's rate limit (`rejected` when a limit is reached, `allowed_warning` from 90% used).
- `agentReadsFolders()` is false for a Codex process, `foldersPending` false for a Codex chat, `pickFolder({ addToChat })` and `addFolder` refuse with "Code folders work with Claude Code only", and `newChat` drops the folders for a Codex chat.
- View: `agent`, `agentSwitchable`, `codexDetection`, `codexModel`, `codexEffort` and `codexModels` (`codexModelChoices`: Codex's default, then each detected model with its levels). `slimAgentView` empties the detection's model list, which `codexModels` carries.
- Panel: the header, the logo, the setup card, the model and effort menus, "Check Codex again", the rate-limit line, the placeholder and the ring's wording follow `view.agent`; a Codex chat has no folder button or chips. An empty chat shows the `AgentPicker` (a radiogroup labelled "Agent"). Past chats rows carry the agent's mark, and a Codex row says "Codex". Intents `agentSetAgent`, `agentSetCodexModel`, `agentSetCodexEffort`; `agentDetect` asks the chat's CLI. The dock menu offers "Chat with Codex" beside "Chat with Claude Code".

### Tests

- [codex.test.ts](../tests/unit/codex.test.ts) folds the four fixtures in [fixtures/codex/](../tests/unit/fixtures/codex/), recorded from a real Codex 0.162 app-server with a scripted stand-in model and design server and put through the same filter as `relayed`: a turn of four design calls (one failing, one with a picture) and a streamed reply, a turn interrupted mid-tool, and turns refused with a 401 and with the usage limit. It also covers sub-agent filtering, the design server failing, a missing code-mode runner, a refused command, rate limits, summaries, reroutes, retries and the effort rule. [codexStore.test.ts](../tests/unit/codexStore.test.ts) drives the store against the stand-in in [helpers/claudeDesktop.ts](../tests/unit/helpers/claudeDesktop.ts) (`CODEX_READY`, `playCodex`, `notify`, `endCodexTurn`): the switch, what a start and each turn send, a model change without a restart, folders refused, Stop, a refused turn, an exit, Past chats with a resume, and a resume Codex no longer has. [codexAdopt.test.ts](../tests/unit/codexAdopt.test.ts) is a reload with a busy Codex process. [agentBrief.test.ts](../tests/unit/agentBrief.test.ts) holds the Codex prompt to the server's tools, with `osg_editor` and `apply_patch` allowed in it only (`CODEX_WORDS`).
- Rust: `cargo test --lib codex`.
- The e2e IPC mock ([tauri-runtime.ts](../tests/e2e/fixtures/tauri-runtime.ts)) models `abs_codex_*` with nothing installed, and keeps its processes in sessionStorage like Claude Code's.

### Traps

- **`-c mcp_servers={}` does not remove a server.** Codex merges a table override, so the user's own servers would survive it; and `-c 'mcp_servers."a.b".enabled=false'` does not parse. That is why the agent has a home of its own rather than overrides on the user's.
- **`config.toml` is validated before `-c` is merged.** A server table there without its URL fails with "invalid transport", so the whole server goes on the command line.
- **An unknown `--disable <feature>` is a hard error; an unknown key in `[features]` is ignored.** The features live in the file for that reason.
- **`code_mode_host = false` leaves the model no tools.** Codex warns "Code Mode is unavailable because code-mode host is disabled" and fails `exec` closed; the panel turns the warning into `CODEX_NO_RUNNER_NOTICE`.
- **MCP tools need approval by default.** With `approval_policy = "never"` a design call fails with "MCP tool call requires approval, but approval policy is never" unless the server says `default_tools_approval_mode = approve` (the other values, `auto`, `prompt` and `writes`, all fail the same way).
- **`$name` loads a skill.** Codex matches it anywhere in the text, case-sensitively, digits first included, and skills in `~/.agents/skills` are found whatever `CODEX_HOME` is. `[skills.bundled] enabled = false` keeps Codex's own out of the home, `HOME` hides the user's on macOS and Linux, and the defusal covers whatever `skills/list` still reports, which is all Windows has (the app sets no `HOME` or `USERPROFILE` there). `skip_host_skill_discovery` changes nothing.
- **`ultra` hands the turn to sub-agents.** It is not an effort level the agent offers or Rust accepts.
- **A resume answers with an error, not an empty thread.** The fallback to `thread/start` is Rust's; the page only reads `resumed`.

---

## Translation and the font system

Two different things share the word "translate" here, and mixing them up is the main way to break a project.

1. **The old Translate dialog** rewrites the `content` of existing text elements **in place**, described in the rest of this section. It has no concept of a language: it overwrites the design.
2. **The locale overlay** ([src/lib/i18n/](../src/lib/i18n/)) keeps one design and stores each language as overrides on top: `ArtboardState.localized[locale][elementId]`, config in `ArtboardState.localization`. `projectArtboards(base, locale)` derives what a language shows and `unprojectArtboards` folds an edit made in a locale view back into the right place. `localizableTextElements`, `localeCompletion` and `overrideStateFor` in [localization.ts](../src/lib/i18n/localization.ts) are the bookkeeping; [translate.ts](../src/lib/i18n/translate.ts) drives the engines into one or more languages at once, [translationCsv.ts](../src/lib/i18n/translationCsv.ts) is the translator round trip, and the whole surface is exposed over MCP through [localeTools.ts](../src/lib/mcp/localeTools.ts) (see the MCP section).

Neither one creates per-language artboards or duplicates a project.

### Wiring chain

1. [Toolbar.tsx](../src/components/open-screenshot-generator/Toolbar.tsx) hands `onTranslate` to the language switcher, whose "Translate text" item is gated twice: it renders only with `onTranslate`, and it is disabled unless something can translate (`isTranslationEnabled`, which the layout sets from `translationAvailable`: the user's own AI or our server).
2. [OpenScreenshotGeneratorLayout.tsx](../src/components/open-screenshot-generator/OpenScreenshotGeneratorLayout.tsx) owns `isTranslateDialogOpen` (line ~470) and defines `currentProjectLanguage` (line ~1782) and `handleTranslateProject` (line ~1792). The Toolbar's `onTranslate` prop (line ~3145) only opens the dialog; the real handler is wired on the dialog itself (lines ~3381 to ~3385).
3. [TranslateDialog.tsx](../src/components/open-screenshot-generator/TranslateDialog.tsx) collects source, target, font, "all artboards" and calls `onTranslate(targetLanguage, allArtboards, sourceLanguage, targetFont?)`.
4. `handleTranslateProject` asks the user's own AI (`translateInPlaceWithOwnAi`, below), and calls [translation.ts](../src/services/translation.ts) per element only when the user has none. Either way it commits with `handleArtboardsUpdate`, which repositions boards, writes the project to Dexie, and calls `pushToHistory`. One Ctrl+Z undoes an entire translation run.

### Who translates

[engines.ts](../src/lib/i18n/engines.ts) lists the engines best first: `claude` and `codex`, the user's CLI on its own sign-in, which bills their plan or, for a login with an API key, that key (one-shot prompts through [agentPrompt.ts](../src/lib/ai/agentPrompt.ts), desktop only, counted once `detectAgentWriters` has found them signed in); `ai`, the AI panel's provider (an API key, a local model or an assistant window, through [translateStrings.ts](../src/lib/ai/translateStrings.ts)); and `libre`, our LibreTranslate server. The server is one instance for every user, so it only translates when nothing of the user's own is set up: `availableEngines()` leaves it out of the list whenever an AI of the user's own is in it, so it is never their fallback either. `resolveEngines()` waits for the first Claude Code and Codex detect in the window, and looks again when the last look found neither ready and is more than a minute old, so a sign-in in a terminal counts on the next run; `availableEngines()` answers from what is known now, and the layout looks four seconds after the editor opens, and again when a translation dialog opens. Every look feeds one cache in [agentPrompt.ts](../src/lib/ai/agentPrompt.ts) (`knownAgentWriters`), the Agent panel's own detect and Check again included (`noteClaudeDetection`, `noteCodexDetection` from its store). Each look is numbered as it starts (`beginAgentLook`), and per CLI an answer from a look numbered earlier never replaces one numbered later, whatever order they land in; a time cannot decide that, since two looks can start in the same millisecond. Growth reads the same cache.

[translateRun.ts](../src/lib/i18n/translateRun.ts) runs every translation: one job per language, cut into chunks by each engine's `engineLimits` (60 strings or 6000 characters and three at once for a CLI, 40 or 4000 and three for an API key, 25 or 2500 and one for a local model or an assistant window, 20 or 2000 and one for our server). An engine that throws takes no new chunks, and what it left goes to the next engine in the list. A model that skips ids is asked once more for just those. A 429 from our server stops the run and marks what was never sent `rateLimited`. `translateIntoLocales` in [translate.ts](../src/lib/i18n/translate.ts) plans each language, runs them together and folds every `localized[locale]` into one document, so one commit and one undo cover all of them; `translateIntoLocale` is the one-language form, which throws the reason when nothing came back.

Codex is asked at `low` effort, and Claude Code with the Agent panel's model. A one-shot prompt waits in its window for one of the CLI's three slots (Rust's `MAX_PROMPTS` refuses a fourth), and one refused because another window holds them asks again for up to a minute, so a translation and Growth's writing jobs never fail each other. Claude Code's prompt puts U+2060 before an `@` that could name a file, and `readTranslations` takes it back out of the answer.

#### Our server

`NEXT_PUBLIC_TRANSLATION_PRIMARY_URL` / `NEXT_PUBLIC_TRANSLATION_FALLBACK_URL` (see [.env.example](../.env.example), both CI workflows). `isTranslationEnabled = !!PRIMARY_URL || !!FALLBACK_URL`, evaluated at module load, so the whole feature is compiled off in a build without those vars. `getTranslationUrl()` GETs `${PRIMARY_URL}/health` with a 3s `AbortController` timeout and caches the winner for `CACHE_DURATION = 60 * 1000`. API surface: `POST /detect {q}` via `detectLanguage()` (returns `DetectedLanguage | null`, never throws) and `POST /translate {q, source, target, format:"text"}` via `translateText()` returning `TranslationResult { text, detectedLanguage? }`. `AUTO_DETECT = 'auto'`.

### Run semantics in `handleTranslateProject`

- Scope: all artboards, or only `activeArtboardId` when `allArtboards` is false. The filter is `if (!allArtboards && activeArtboardId)`, so with no active artboard an unchecked "all artboards" still translates **every** artboard. That is the usual way to blow the rate limit by accident.
- With an AI of the user's own, `translateInPlaceWithOwnAi` translates the distinct strings through `translateTextsWith` (the engines above, our server left out), with the progress dialog and its Cancel instead of the Translate dialog. The model works out the source when the dialog says to detect it, so `/detect` is never called. The commit is built on `artboardsRef.current` and skips any element whose text changed while the AI wrote. When nothing came back, a toast gives the AI's reason. The rest of this list is the run for a user with no AI of their own.
- Source is resolved **once per run**: the 10 longest text samples, joined, truncated to 1000 chars, sent to `/detect`. Deliberate, since detecting from one label like "Avg. rating" guesses wrong.
- Two same-language guards. `handleTranslateProject` aborts with a "Nothing to translate" toast when the resolved source equals `targetLanguage`, `translateText` returns the input unchanged for the same case, and the dialog disables the Translate button (`sameLanguage`). A run that "did nothing" is usually one of these, not a failure.
- Then **one serial HTTP request per text element**. There is no batching (LibreTranslate accepts an array `q`; this code does not use it) and no concurrency. When the run started on auto, `effectiveSource` is overwritten by the first response's `detectedLanguage` and reused for the rest of the run.
- Error handling: a 429 sets `(error as any).status = 429` in `translateText`, which sets `rateLimitHit` and short-circuits the remaining elements (they are pushed unchanged). A 429 does **not** increment `failCount`. Other failures do, and keep the original text. Partial results are still committed when `successCount > 0`.
- `ArtboardState.language` ([artboard.ts](../src/types/artboard.ts) line ~309) is stamped with the target **only if `fullyTranslated`**, otherwise it is set back to `undefined`.
- `currentProjectLanguage` returns a code only when every text-bearing artboard agrees (`Set.size === 1`), otherwise `undefined` and the dialog reseeds to auto detect.

### Font data model

[fonts.ts](../src/types/fonts.ts): `interface GoogleFont { family; variants?: string[]; category?: string; fallback?: string; script?: 'latin' | 'arabic' | 'urdu' | 'multilingual' }`. That union is now the NARROW one. [fontService.ts](../src/services/fontService.ts) widens it locally with `type FontScript = 'latin' | 'arabic' | 'urdu' | 'hebrew' | 'cjk' | 'thai' | 'devanagari' | 'bengali' | 'multilingual'` and `interface AppFont extends Omit<GoogleFont, 'script'>`, and exports `GOOGLE_FONTS` / `SYSTEM_FONTS` / `ALL_FONTS` as `AppFont[]`. `GoogleFont` is still assignable to `AppFont`, so every existing caller compiles. Collapsing the two unions into fonts.ts is a pure cleanup nobody has done.
[fontService.ts](../src/services/fontService.ts) is the single source of truth: `GOOGLE_FONTS`, `SYSTEM_FONTS`, `ALL_FONTS = [...SYSTEM_FONTS, ...GOOGLE_FONTS]`, `createGoogleFontsUrl()`, `preloadGoogleFonts()`, `getFontOptions()`, `getFontsByScript()`, `getGroupedFontOptions()`.
Fonts are **not** loaded with `next/font`. `preloadGoogleFonts()` runs in a `useEffect` on layout mount and appends a `<link rel="stylesheet">` built from `createGoogleFontsUrl()` (`css2?family=...:wght@...&display=swap`). Only `Geist`/`Geist_Mono` in [layout.tsx](../src/app/layout.tsx) use `next/font`, and they are app chrome, not artboard fonts.
Consumers of `ALL_FONTS`: [FontFamilySelect.tsx](../src/components/open-screenshot-generator/FontFamilySelect.tsx) (the one picker, rendered by both [PropertiesPanel.tsx](../src/components/open-screenshot-generator/PropertiesPanel.tsx) and [TranslateDialog.tsx](../src/components/open-screenshot-generator/TranslateDialog.tsx)), `list_fonts` / `resolveFontFamily` in [desktopMcpServer.ts](../src/lib/mcp/desktopMcpServer.ts), and the separate hardcoded `AGENT_FONTS` allowlist in [agentPlanSchema.ts](../src/lib/ai/agentPlanSchema.ts).

### Imported fonts

[customFonts.ts](../src/services/customFonts.ts) owns fonts the user brings in from their own machine (`.ttf/.otf/.woff/.woff2`, 12MB ceiling). The file is a Blob in the Dexie `fonts` table, so it belongs to the **device**, and every project on it can use it. Text elements reference it by family name, exactly like a built-in.

Because the device owns it, the file has to be carried explicitly wherever a project goes; `serializeProject` does that (see "Carrying a project" below). What is NOT carried: the PNG export needs nothing, since the glyphs are already rasterized. [LocalFontNotice.tsx](../src/components/open-screenshot-generator/LocalFontNotice.tsx) is the sticky bar under the toolbar that tells the user which of the two saves keeps the font, shown while the open project uses an imported family and dismissed per project id in localStorage.

- `importFontFile(file)` derives a CSS family from the file name (`Bricolage_Grotesque-Regular.woff2` to `Bricolage Grotesque`), uniquifies it against `ALL_FONTS` and other imports, then registers before it writes, so a file the engine cannot parse leaves no row behind. `loadCustomFonts()` re-registers everything on layout mount, next to `preloadGoogleFonts()`.
- Registration writes ONE `@font-face` rule per font into a shared `<style id="custom-font-faces">`, with the bytes inline as a `data:` URL. Both halves matter for **export**: `html-to-image` rebuilds the artboard in an SVG foreignObject and can only carry fonts it finds as `CSSFontFaceRule`s in `document.styleSheets` (so a bare `document.fonts.add(new FontFace(...))` would render on canvas and vanish from the PNG), and a `blob:` URL does not resolve inside that foreignObject. `embedResources` skips `data:` URLs, so the rule reaches the clone untouched.
- `customFontFamilies()` / `useCustomFonts()` are the read side. `resolveFontFamily` and `list_fonts` recompute from them per call rather than caching, since a font can be imported mid-session.

### Carrying a project

A `ProjectBundle` is the project row plus **both** kinds of binary it only references: `media` (by row id) and `fonts` (by family, via `collectFontFamilies` + `getCustomFontRows`). `importBundle` installs the fonts before it writes the row, and `installCustomFont` drops the incoming copy when that family is already on the device, so re-opening a project never piles up duplicates. One font that fails to parse is logged and skipped, not fatal.

| Target | Fonts land in |
| --- | --- |
| local `.json` | `fonts` metadata + base64 under `fontData`, beside the existing `mediaData` |
| Google Drive | one `font__<id>` file per font, mirroring `media__`, including the unreferenced-file cleanup |
| GitHub gist | base64 in its own `fonts.json`; over `MAX_GIST_FONT_BYTES` it refuses and points at Drive |

`formatVersion` stays at **1**: the addition is optional in both directions. An older file has no `fonts` key and loads as before; a newer file loads in an older build, which ignores the key and restores the project without the font. An old build saving over a new Drive folder will not delete the `font__` files (its cleanup only matches `media__`), and a gist `PATCH` leaves `fonts.json` alone. A project on built-in families only writes no font keys at all.

### Font language matching

[fontLanguageMatcher.ts](../src/lib/fontLanguageMatcher.ts) is a flat `languageFontPreferences: Record<string, string[]>` with entries only for `ar, fa, ur, hi, bn, zh-Hans, zh-Hant, ja, ko, th, en`. `getRecommendedFontForLanguage(code)` looks up the ordered chain, returns the first family present in `ALL_FONTS.map(f => f.family)`, else `undefined`. There is no script/subset inference and no per-element detection: the dialog turns the result into a single `targetFont` applied to every text element that translates successfully (`...(targetFont ? { fontFamily: targetFont } : {})`); failed and post-429 elements keep their old font. `undefined` becomes the sentinel `'keep_current'`, which the dialog converts back to `undefined` so fonts are left alone.

### Add a font

1. Append a `GoogleFont` to `GOOGLE_FONTS` in [fontService.ts](../src/services/fontService.ts) with `variants` matching the weights Google actually serves.
2. Verify the family exists on Google Fonts. Unknown families in a multi-family `css2` request are **silently dropped** (a lone unknown family 400s, but mixed with valid ones the response is 200 minus that `@font-face`).
3. If the AI agent or MCP should be able to pick it, add it to `AGENT_FONTS` in [agentPlanSchema.ts](../src/lib/ai/agentPlanSchema.ts). `list_fonts` and `resolveFontFamily` pick it up from `ALL_FONTS` automatically.
4. If it belongs to a new script, three more edits, and missing any one hides the font: add the member to `FontScript` and a key to `getGroupedFontOptions()` in [fontService.ts](../src/services/fontService.ts), widen the `script` enum on the `list_fonts` tool in [desktopMcpServer.ts](../src/lib/mcp/desktopMcpServer.ts), **and** add a `<SelectGroup>` in [FontFamilySelect.tsx](../src/components/open-screenshot-generator/FontFamilySelect.tsx). It renders a hardcoded set of groups; a font in an ungrouped script is invisible in every picker. Latin splits again by category, so a `display` or `handwriting` face lands in "Display and Handwriting" rather than "Latin Fonts".

### Add a language

1. Add `{ code, name }` to `LANGUAGES` in [TranslateDialog.tsx](../src/components/open-screenshot-generator/TranslateDialog.tsx). That is the only registration site (`getLanguageName` and both pickers read it). The code must be one the LibreTranslate instance returns from `/languages`, and must match what `/detect` returns, since detection output is fed straight back as `source` and compared against `targetLanguage`.
2. Add a preference chain in `languageFontPreferences` only if a font in `ALL_FONTS` truly covers the script. Add the font first.

### Traps

- Translating **to English** used to silently restyle the design (`'en'` resolved to `Roboto Flex`). The `en` entry is gone, so `getRecommendedFontForLanguage('en')` returns `undefined` and the dialog preselects "Keep current fonts". Every Latin locale behaves the same way: `undefined` means "the design's own face is fine".
- `Noto Sans Urdu` and `Jameel Noori Nastaleeq` were removed from `GOOGLE_FONTS`. Both 400 on `css2` and never loaded. `Noto Nastaliq Urdu` is the one real Urdu family. A user project that stored one of the removed names shows the placeholder in its Select trigger; it never rendered in that face anyway.
- `Noto Sans` (the `multilingual` entry) serves latin, latin-ext, cyrillic(-ext), greek(-ext), devanagari, vietnamese, but **no** Bengali, Thai, Hebrew, or CJK. Those scripts now have real families of their own (`Noto Sans Hebrew` / `Thai` / `Devanagari` / `Bengali`, and `Noto Sans JP` / `SC` / `TC` / `KR` plus `Noto Serif JP`), and `fontLanguageMatcher` points at them. Cost: the preload stylesheet is ~307KB over the wire instead of ~10KB, almost all of it CJK, which Google slices into ~120 unicode-range faces per weight. It is kept eager on purpose, see the export note below.
- RTL is partial. [TextElement.tsx](../src/components/open-screenshot-generator/elements/TextElement.tsx) sets `dir="auto"` on both the rendered div and the inline textarea and maps `textAlign` through logical `start`/`end`, so Arabic and Hebrew align to the correct edge and LTR output is byte-identical to before. The **composition** is not mirrored: nothing flips element positions across the board.
- Text overflow after an in-place translation is silent. `TextElement` fills the fixed pixel box sized by its [DraggableElement.tsx](../src/components/open-screenshot-generator/elements/DraggableElement.tsx) wrapper (`width`/`height` 100%) with `wordBreak: 'break-word'` and `fontSize / 0.3`, and cuts off what runs past its top or bottom ([textLean.ts](../src/lib/textLean.ts)). Its sides stay open for letters that lean out, and italic type also carries clear text shadows as far out as a letter leans (`leanShadows`): WebKit leaves a slant it makes up for a face with no italic out of where it counts the letters, so a drop shadow's filter or the artboard's clip cut the end of the line off straight. Longer target strings just clip. `handleTranslateProject` writes `content` straight into the elements and does **not** call `fitTextBox` ([textFit.ts](../src/lib/textFit.ts)) the way the panel and the inline editor do, so a translation run has no autofit or reflow pass. A language of the locale overlay is fitted instead: `resolveLocaleFontSize` ([project.ts](../src/lib/i18n/project.ts)) draws its text at the largest size, down to `MIN_RATIO` of the base copy's, at which its lines fit the box and no word is broken in the middle (`breaksAWord`), unless the language's `autoFit` is off.
- `fontFamily` is applied bare (`fontFamily: element.fontFamily`) with no CSS fallback stack, so an unloaded family drops straight to the browser default serif.
- Export vs font timing: PNG export uses `toPng` from `html-to-image` with no `fontEmbedCSS` or `skipFonts`. `captureArtboardDataUrl` **does** await `document.fonts.ready` now, which is what makes a non-Latin locale export safe; without it a language in another script rasterized the fallback face with no error at all. Artboard fonts also require network, including in the desktop build, since none of them is bundled locally (only `next/font`'s Geist is self-hosted).
- Rate limit is real: the dialog advertises 20 requests / 5000 chars per minute, and the loop issues one request per text element. "Translate all artboards" on a normal project exceeds it, which is why the checkbox defaults to off.
- Only `PRIMARY_URL` is health checked. With only the fallback configured the probe fetches a relative `/health` on the app's own origin. A 404 there falls through to the fallback correctly, but a host that answers `/health` with a 200 catch-all caches `''` as the winner and sends every `/translate` to the app's own origin.
- The comment in [.env.example](../.env.example) claiming defaults of trybooks.org / ludowala.app is stale. The code defaults both to `''`, which disables the button.

---

## Element palette, device registry, and 3D device rendering

### Where things live

| Concern | File |
| --- | --- |
| Palette UI (3 tabs, category cards, drill-in) | [ElementPalette.tsx](../src/components/open-screenshot-generator/ElementPalette.tsx) |
| Vector element library (SVG paths) | [elementLibrary.ts](../src/lib/elementLibrary.ts) |
| Photo / badge library | [imageLibrary.ts](../src/lib/imageLibrary.ts) |
| Device declarations, swap + format conversion | [deviceRegistry.ts](../src/lib/deviceRegistry.ts) |
| 3D pose tables, colored flat presets | [device3dPresets.ts](../src/lib/device3dPresets.ts) |
| Flat frame chrome shared by screenshot + video mockups | [deviceChrome.tsx](../src/components/open-screenshot-generator/elements/deviceChrome.tsx) |
| three.js renderer | [Device3DRenderer.tsx](../src/components/open-screenshot-generator/elements/Device3DRenderer.tsx) |
| Palette item to canvas element | `addElement` in [Artboard.tsx](../src/components/open-screenshot-generator/Artboard.tsx) (line ~133) |
| Shared opacity / shadow / blur CSS | [elementStyle.ts](../src/lib/elementStyle.ts), applied by [DraggableElement.tsx](../src/components/open-screenshot-generator/elements/DraggableElement.tsx) |
| MCP mirror of all three libraries | [assetLibrary.ts](../src/lib/mcp/assetLibrary.ts) |

### Palette data model

Every palette tile calls one `handleDragStart(e, type, subType, styleProps, libraryId)`. Drag stores three `dataTransfer` keys (`application/artboard-element-type`, `application/artboard-element-subtype`, `application/artboard-element-styleprops`); click calls the same function with `e === null`, which goes straight to `onAddElement`. In the SHAPE branch, `Artboard.addElement` pulls `styleProps.defaultSize`, `styleProps.name` and `styleProps.libraryId` out first and `Object.assign`s the rest onto the element. The image, video, video-device, gesture and device branches instead copy a fixed set of known fields, so any other key in `styleProps` is silently dropped there.

**Library ids.** Every tile carries one, built by [libraryIds.ts](../src/lib/libraryIds.ts) and shared with the MCP asset index. `handleDragStart` folds it into `styleProps`, `Artboard.addElement` lifts it onto `newElementBase` as `element.libraryId`, and `ElementIdRow` at the top of the Properties panel prints it (falling back to the element's own id for template and hand-built layers). The id is also the tile's hover card (`TileTooltip`, a Radix tooltip) and its accessible name: tiles carry **no `title`** any more, their `aria-label` reads `Add <label> (<libraryId>)`.

- `ELEMENT_CATEGORIES: ElementCategory[]` = `{ id, label, items: LibraryElementDef[] }`. Each item is `{ id, label, styleProps }` where `styleProps: LibraryElementStyleProps` = `{ name, customPath, specialProps?: { viewBox, strokeOnly, baseStrokeWidth, fillRule }, defaultSize? }`. Categories: `shapes, arrows, icons, decor, blobs, stars, waves, laurels, lines, patterns`.
- Items are built by `el(id, label, path, opts)` (elementLibrary.ts ~line 970) with `ItemOpts { stroke?: number; evenodd?: boolean; size?: {width,height} }`. `stroke` sets `strokeOnly: true` + `baseStrokeWidth`; `evenodd` sets `fillRule: 'evenodd'`.
- Every path is authored in a `0 0 100 100` viewBox and generated deterministically at module load from helpers (`polygonSub`, `starSub`, `sparkleSub`, `blobSub`, `smoothClosedSub`, `brushStrokeSub`, `laurelBranchSub`, ...). Multi-part artwork is one concatenated path string so it stays one element.
- Element tiles drop `type: 'shape'`, `subType: 'custom-svg'`; [ShapeElement.tsx](../src/components/open-screenshot-generator/elements/ShapeElement.tsx) renders `customPath` with `preserveAspectRatio="none"` and `vectorEffect="non-scaling-stroke"`.
- `IMAGE_CATEGORIES: ImageCategory[]` with `LibraryImageDef { id, label, src, defaultSize }`. Tiles drop `type: 'image'` and `Artboard.addElement` forces `objectFit: 'contain'` whenever `imageSrc` is present.
- Two categories live in ElementPalette.tsx rather than in `lib/`: `openCategoryId === 'basic'` (`BASIC_TILES`: text, image, rectangle/circle/triangle/star/hexagon/diamond/message/speech-bubble/pentagon) and `'app-preview'` (`PREVIEW_TILES`: `video-device`, `video`, `gesture`). Both are `IconTileDef[]` (`{ id, label, type, subType?, icon, styleProps?, keywords? }`), because the search box has to index them alongside the generated library.
- **Elements tab search** filters all three sources at once. `ICON_TILE_INDEX` and `LIBRARY_ITEM_INDEX` are built once at module load, each row pre-lowercasing `label + libraryId + group + keywords` into a `haystack`, so a keystroke is a substring scan over 510 + 20 rows. A non-empty query replaces the category view without clearing `openCategoryId`, so clearing the box returns the user where they were. This tab uses a native `overflow-y-auto` div instead of a Radix `ScrollArea` (the search box makes the scroller a `flex-1` sibling, which stops a `ScrollArea` scrolling) and `data-[state=active]:flex` instead of a bare `flex`.
- **`ElementPalette` is `memo`ed and its `onAddElement` must stay referentially stable** (`handlePaletteAddElement`, a `useCallback` in the layout). It was an inline arrow, so the palette rebuilt every tile on every layout render, including each tick of a properties slider. Pass a fresh closure and the memo silently does nothing.
- The active tab is persisted in `sessionStorage['palette-active-tab']`, restored in an effect (not in `useState`) to avoid an SSR hydration mismatch. The restore explicitly rejects a saved `'layers'` value: that tab moved to the floating layers card, and selecting it would blank the palette.

### Device registry

`DEVICE_REGISTRY: Record<DeviceType, DeviceDescriptor>` declares each device once:

```ts
interface DeviceDescriptor {
  id: DeviceType; label: string;
  platform: 'ios' | 'android' | 'neutral';
  category: 'phone' | 'tablet' | 'watch' | 'desktop' | 'custom';
  nativeAspect: number;                       // width / height of the real device
  screen?: { paddingPercent: { top; right; bottom; left }, radiusFactor: number };
  counterpart?: Partial<Record<'ios' | 'android', DeviceType>>;
}
```

`paddingPercent` values are percentages of the element's EFFECTIVE WIDTH (`size.width * scale`) for all four sides, including top and bottom, matching `bezelPx()` in the renderers. `radiusFactor` is also a fraction of width. `getDeviceScreenRect(el)` turns that into an artboard-space rect and is what `swapDeviceInElements` uses to re-fit screen-conforming overlays (image or `rectangle` shapes sitting within `SCREEN_MATCH_TOLERANCE` of the screen rect). `custom` has no `screen` (user-uploaded frame image).

Consumers: `DEVICE_PICKER_GROUPS` (computed once, excludes `custom`), `swapTargetFor`, `buildSwapUpdates` (same-category swaps keep the box, cross-category swaps preserve AREA and re-derive from `nativeAspect`), `detectArtboardsFormat`, `DEVICE_FORMAT_PRESETS` / `APP_STORE_FORMAT_IDS`, `convertArtboardsToFormat`, `scaleElementsToCanvas`.

Flat rendering: `getFlatDeviceChrome(deviceType, effectiveWidth)` returns `FlatDeviceChrome { outerBorderRadius, bodyColor, notch, screenBorderRadius, paddingPercent, label, chassis? }`. `macbook` and `imac` set `chassis` (absolutely positioned lid/base/scoop or slab/leg/foot divs); only the MacBook `lid` and the iMac `slab` read `var(--frame-bg)` so recolour presets tint the display shell, while base, scoop, leg and foot are fixed aluminium gradients. Everything else paints the frame div's own background. Notches are `islandNotch` / `classicNotch` / `punchHoleNotch`, all rendered INSIDE the screen div with percentage offsets and `zIndex: 3` so they stay glued to the screen's top edge at any aspect.

3D rendering has its own metric table: `DEVICE_METRICS: Partial<Record<DeviceType, DeviceMetrics>>` in Device3DRenderer.tsx, with `{ cornerRadius, screenRadius, bezel, thickness, notch: 'island'|'notch'|'punch'|'none' }` as fractions of body width (world width = 1), falling back to `DEFAULT_METRICS`.

### The 3D pipeline

`styleType: '3d-left' | '3d-right'` on a `DeviceFrameElementProps` switches [DeviceFrameElement.tsx](../src/components/open-screenshot-generator/elements/DeviceFrameElement.tsx) to `Device3DRenderer`, which is loaded through `next/dynamic({ ssr: false })` so three.js (~145 KB gz) never enters the first-paint path of a 2D-only project.

- `POSES: Record<Device3DPose, { yaw; pitch; roll?; bodyAspect? }>`. Applied as roll(Z) * pitch(X) * yaw(Y); `yaw` and `roll` are multiplied by `-sideSign`, so side `right` mirrors them. Without `bodyAspect` the body's proportions follow the element box; the rolled poses pin `bodyAspect: 2.05`.
- `FRAME_COLORS` (`titanium | black | white`) drive rail color/roughness/env intensity; watch bands use `WATCH_BAND_COLORS`, Macs use `MAC_BODY_COLORS`.
- Body is an `ExtrudeGeometry` rounded rect passed through `toCreasedNormals(geo, 30deg)` (raw extrude is flat shaded and the bevel facets sparkle). Material array is `[capMat, railMat]` (index 0 = front/back caps, 1 = rail). Lighting is `RoomEnvironment` through `PMREMGenerator` at blur 0.35 plus key/fill/ambient lights.
- The screenshot is a `MeshBasicMaterial({ toneMapped: false })` plane at `screenSize.z + 0.001`. `objectFit: 'contain'` shrinks the plane; `'cover'` crops via `texture.repeat/offset`; `ShapeGeometry` UVs must go through `normalizeShapeUVs`.
- Rendering is on demand (no rAF loop) because PNG export can snapshot the canvas at any moment. `applySize()` rebuilds geometry only when the aspect changes by more than 0.005 and is debounced 110 ms during resize. Layering uses `renderOrder` (shot = 1, notch = 2) plus small z offsets, not depth tricks.
- The `artboard:export` CustomEvent (`detail.phase: 'begin' | 'end'`, dispatched from [OpenScreenshotGeneratorLayout.tsx](../src/components/open-screenshot-generator/OpenScreenshotGeneratorLayout.tsx) and [videoExport.ts](../src/lib/video/videoExport.ts)) forces pixel ratio >= 2 during capture and restores afterwards. Cleanup calls `renderer.forceContextLoss()` so a batch swap cannot hold 2N WebGL contexts.
- Thumbnails live at `public/elements/device-3d/<prefix>-<pose>-<side>-<color>.png` (156 files; prefixes `iphone, android, watch, macbook, imac`). The palette renders them via `<img src={withBasePath(...)}>`, never a live canvas.
- Pose sets and element sizes come from device3dPresets.ts: `POSE_ORDER` (10), `WATCH_POSE_ORDER` (= `front` + POSE_ORDER), `MACBOOK_POSE_ORDER` (`front, upright, side, tilted, reclined`), `IMAC_POSE_ORDER` (`front, upright, side`), plus `IPHONE_3D_SIZES`, `ANDROID_3D_SIZES`, `WATCH_3D_SIZES`, `MACBOOK_3D_SIZES`, `IMAC_3D_SIZES`. The pose angles themselves live in [device3dPoseAngles.ts](../src/lib/device3dPoseAngles.ts), shared with the 3D Studio.

### The 3D Studio device

`styleType: '3d-studio'` is a real iPhone or Pixel the user turns to any angle on the canvas. It is a style of the ordinary `device` element, not a new element type, so swaps, screenshot upload, languages, intake fills, span copies and exports all treat it as a device. Every studio field is optional and ignored by the other styles, so nothing written before it changes.

- **Measured models.** [device3dModels.ts](../src/lib/device3dModels.ts) holds each iPhone in millimetres as Apple's dimensional drawings for accessory makers give it (https://developer.apple.com/accessories/dimensional-drawings/, one PDF per model): outline and corner curve (Detail A), edge cross-section (Detail B), glass, display active area, Dynamic Island or notch, earpiece slot, the back (glass, or aluminium with a glass window), camera plateau or islands, lenses, flash, mic, LiDAR, buttons, USB-C port, speaker holes and screws, plus the official finishes. `drawing` is the date on the sheet each entry was measured from. Each measured model is also a `DeviceType` of its own, and its registry entry, flat-frame chrome and posed-renderer metrics are derived from the same entry (`measuredPhone`, the measured branch of `getFlatDeviceChrome`, `measuredMetrics`), so the flat frames of these models are accurate too. `iphone-17-pro-max` keeps its older hand-tuned registry entry and flat chrome so frames already placed do not move. Other phones and tablets get `genericPhoneModel`, which claims to be no real product; watches, Macs and custom frames get none and fall back to the posed renderer.
- **The Pixels** (`maker: 'google'`) cover the three kinds of Android screen: a camera hole (Pixel 10 Pro, 10a), a notch (Pixel 3 XL) and none, with the front camera in the bezel above the screen (Pixel 4). Google publishes no dimensional drawings, so the front comes from each phone's Android Studio device frame in AOSP (`platform/tools/adt/idea`, `artwork/resources/device-art-resources`; the frame images carry no licence notice, so they are only measured, never shipped), which draws it at the display's own pixel pitch; its edges are scaled to the size on Google's tech specs page, separately across and down. That gives the outline (the 10 series corner is no circle: it leaves each edge 15 mm out), the display with its own top inset and circular corners (`display.top`, `radius`, `radiusBottom`), the camera hole and the buttons. The Pixel 3 XL notch is the cutout path in its AOSP device config (`device/google/crosshatch`, `config_mainBuiltInDisplayCutout`), drawn as given (`cutout.path`, read by `cutoutPolygons`). The back comes from Google's hardware diagrams (support answer 7157629), the Google Store's straight-on and side renders, and for the 3 XL the dimension drawing on its archived spec page; the edge sections and camera heights are estimates, marked in the file. `check-pixel-frames.js` measures a model against its frame: the outlines sit within 0.04 mm of the 10 series and 3 XL frames and 0.2 mm of the Pixel 4's (whose four corners disagree with each other by about that much), the display corners within 0.11 mm, and the 3 XL notch on its AOSP path. Pixel-only parts: `front` (cameras, sensors and grilles in a bezel or notch), `lensStyle: 'window'` (lenses behind camera glass instead of in rings), a lens's `window` (the 10 Pro periscope's rounded rectangle, drawn by `lensWindowOutline`), `back.panel` (the 3 XL's etched panel on glossy glass), `fingerprint`, a finish's `accent` power button, pad material `satin` (the 10 Pro's bar) and `glass` (black camera glass). The platform swap takes a measured iPhone to the Pixel with the same kind of screen (island to the 10 Pro, notch to the 3 XL) and each Pixel back (`PIXEL_TO_IPHONE` in deviceRegistry.ts).
- **The iPhone Duo** (`fold` set, a `PhoneFold`) is Apple's foldable, announced 9 Sep 2026. Apple had published no dimensional drawing for it when it was built (the accessory index listed none on 16 Oct 2026), so its faces come from Apple's product bezels (developer.apple.com/design/resources, Bezel-iPhone-Duo: open from the front, closed from the front, open from the back, all at the outer display's pixel pitch; only measured, never shipped) scaled by the 117.8 mm height on the tech specs page, and which edge carries which button, port and hole from that page's external buttons diagram. `check-duo-bezels.js` measures the model against the bezels: the outline with its hinge notch to 0.034 mm, both displays to 0.07, the outer camera hole, lenses and flash to 0.03, the camera island to 0.24, both backs' glass edges to 0.08 and the outer display's earpiece slot (`outer.receiver`) to 0.05. Each half's back glass (the back glass on the right half, the outer display's glass on the left) starts 1.31 in on the free side, top and bottom but 0.97 from the hinge line, and is rounder at the hinge corners than the outline is (`fold.back`); `leafBack` pairs the outline with the glass point for point, along rays from inside each hinge corner so the frame fans round it, and `addEdge` reshapes the edge profile at each point to meet the glass. The model is the phone open flat (164.6 x 117.8 x 5.2, the hinge top to bottom down the middle, the cameras and buttons on the right half, the outer display on the left half's back). Folding keeps the right half where it is and turns the left half about the hinge axis half the closed gap (0.9 mm) in front of the inner display, which puts the closed phone at the spec page's 84.1 x 117.8 x 11.3; the spine is a flat-faced bar bridging the two halves' hinge sides that stands out by up to the spec page's 1.8 mm closed (the closed bezel draws 1.94: 84.24 wide against the spec's 84.1). How the halves and the spine move in between is an estimate, as are the edge section, the camera heights, the Camera Control's size and the edge holes, each marked in the model file. An element carries `fold3d` (degrees between the halves, 0 closed, 180 flat, default 180) and `hinge3d` (`'across'` is a quarter turn counter-clockwise, the way Apple's rotated bezels draw it, so open it stands tall). The screenshot goes on the display the camera sees (`foldScreenInView`: each display's visible area weighted by how square on it faces, the other half's body hiding what it stands in front of, and the inner display counted `FOLD_INNER_PREFERENCE` times over), so a half-open phone shows it inside from the front and on the outer display from behind, nearly closed or stood as a tent; it keeps its display until the other is clearly ahead, and edge on the opening decides (`foldScreenOf`). On the inner display the picture is laid along the sheet's whole length, both flat parts and the bend, so nothing is doubled or missing at the fold. It stays with the phone's top edge, except on the outer display of an opened phone (the tent), which turns it round when it would read upside down, as the phone's own display would. The camera sits back for the widest the phone gets at any opening, so folding never moves it. A posture (`FoldPosture`) threads through every hull, bounds, frame and rehug function in device3dStudio.ts, and the hull cache is per posture; `withStudioRehug` takes `fold3d` and `hinge3d`, so a fold keeps the device centre and its size on screen. The renderer builds it with `buildFoldable` (each half from the shared edge, back hardware, button and edge-hole builders the phones use, plus the spine and the display's bend, which it rebuilds as it folds). Its flat frame, registry entry and posed metrics are the inner display held tall (`flatFaceOf`). The palette tile arrives held tall and 160 degrees open (`STUDIO_TILE_FOLD`). The Properties panel adds a Fold section: the poses Apple's product page shows it in (`STUDIO_FOLD_POSES`: closed, tent, laptop, book, open, each setting the opening, the hinge, the angle and the light), an Opening slider that previews live (`fold` in the live state) and a Hinge toggle. On the canvas a fold grip (`StudioFoldHandle`) sits on the swinging half, clear of the rotate handle: dragging it folds the phone so the grip follows the pointer at whatever angle the phone is turned to (`studioFoldGrip`, `studioFoldTo`, which searches outward from the last opening and reaches an end when pulled on past it), Shift snaps to 15 degrees and a double-click opens it flat; like the rotate handle it previews live and lands as one undo step. Its App Store screenshot sizes (2007 x 2853 for the inner display, 1398 x 2034 for the outer, either way up) are in intake's exact-size table, so a Duo screenshot lands in the Duo, and in the canvas presets (`ios-duo-inner`, `ios-duo-outer` and their landscapes); App Store Connect has no display type for them yet (`APPLE_DISPLAYS_AWAITING_UPLOAD`).
- **Shapes.** [device3dGeometry.ts](../src/lib/device3dGeometry.ts) turns a model into outlines with normals: the corner through every measured point as a monotone cubic (it cannot overshoot the straight edge), insets of it for the display, flat glass and window, the plateau's flat top (its corners are the outline's corner scaled down, not moved in), island footprints, and the edge curve. Every raised part (plateau, glass bump, the Air's bar) has a `wall`: its edge as the section through it on sheet 3 draws it, [distance out from the top's edge, height above the back]. These are concave, steepest at the top's edge, and not circular arcs; arcs sat up to 0.4 mm proud of the drawn curve. The renderer builds from these and `hullPoints` gives the fit the same outside, which is why the box can hug the device. To check a model against its drawing, dump these outlines and draw them over the PDF view at its scale: they should sit on Apple's lines. For the walls, render a side view with `LENS=4` and lay it next to the sheet's side view at the same scale.
- **Data.** `rotation3d {yaw, pitch, roll}` in degrees, composed roll(Z) * pitch(X) * yaw(Y), the same order as the pose presets, so `orientationForPose(pose, side)` is exact (side `right` negates yaw and roll). `finish3d` is one of the model's finishes by id and `bodyColor3d` a custom `#rrggbb` that wins over it (`studioFinishOf`). `lens3d` is the camera field of view (6 to 50, default 20), `light3d {azimuth, elevation, intensity}` the key light, `glare3d` 0 to 1 of reflection over the screen. Defaults and clamps live in the `studio*Of` readers.
- **The maths** ([device3dStudio.ts](../src/lib/device3dStudio.ts)) has no three.js, so the palette, Properties panel, rotate handle, MCP and tests share it. The camera never moves when the device turns: it sits at `hullRadius / tan(lens / 2)`, lifted 2% like the posed camera, and an off-axis frustum fits the silhouette into the box ("contain", native proportions). Units are "centre plane" device widths, so a lens change is a dolly zoom.
- **The box follows the device.** Every turn, lens or model change commits through `withStudioRehug`, which refits the box round the new silhouette at the scale the device already had and keeps the device centre where it was (element rotation and scale included); a model change keeps the device's height on screen. `buildSwapUpdates` routes model changes from the Device Model picker and platform swaps through it. One commit, one undo step, labelled "Rotate in 3D" because its history rule sits ahead of size and position.
- **On the canvas.** A selected studio device carries a round handle at its centre ([StudioRotateHandle.tsx](../src/components/open-screenshot-generator/elements/StudioRotateHandle.tsx)), drawn through `DraggableElement`'s `overlay` render prop. Dragging it turns the device like a turntable (`turntableTurn`: across is yaw, up and down is pitch, stopping at plus or minus 90), Shift snaps to 15 degrees, Esc cancels, and a double-click faces the front. Dragging anywhere else moves the device and the grips still resize and spin it flat, so there is no mode to enter or leave. A foldable also carries a fold grip on its swinging half ([StudioFoldHandle.tsx](../src/components/open-screenshot-generator/elements/StudioFoldHandle.tsx), see the iPhone Duo above). Both handles measure drags back into the element's own box with [studioHandleSpace.ts](../src/components/open-screenshot-generator/elements/studioHandleSpace.ts), and both place themselves with the foldable's posture, since its shape and centre change as it folds.
- **Live gestures never commit per frame.** The handle and the panel sliders publish through [device3dStudioLive.ts](../src/lib/device3dStudioLive.ts); every renderer of that element follows at frame rate, drawing into a square the size of the bounding sphere so nothing clips before the box catches up, and keeps showing the live values after release until the commit reaches its props. The Properties panel follows too: its sliders and their labels show a gesture's values as it happens, from one of its own sliders or a handle on the canvas (a detached panel only follows its own, since the canvas's never reach its window). In the panel every turn and fold value is a slider, at the top: a foldable's Opening, then Turn, Tilt and Spin, with the fold poses and the look grid as presets under them.
- **The renderer** ([DeviceStudioRenderer.tsx](../src/components/open-screenshot-generator/elements/DeviceStudioRenderer.tsx)) builds the phone in millimetres once per model and screenshot (`buildPhone`); angle, lens, finish, light and glare update it in place. The edge is the measured cross-section swept round the outline, split into cover glass, seal and frame (and back glass). A raised part's wall is swept out from its top's edge and rides on the edge's round-over where it runs out over it (`backSurface`), so a Pro plateau sits inside the frame's usual rim instead of raising the frame's sides; the Air's skirt takes a shape between its wide and narrow sections by its width. The reflections come from a procedural studio (`buildStudioEnvironment`, the key softbox follows the light) through PMREM, `NeutralToneMapping` keeps the finish colours, and the screenshot stays unlit and untone-mapped on the display's active area. It honours `artboard:export`, the context-loss rebuild and the pixel-ratio budget exactly like the posed renderer.
- **Everything that counts WebGL devices** goes through `isDevice3dStyle` ([devicePerspective.ts](../src/lib/devicePerspective.ts)): `count3dDevices`, `flattenBoard3d`, the intake index and the graphics start screen.
- **Palette and library.** The 3D Studio group has one tile per measured model (`STUDIO_MODELS`, newest generation first), under an iPhone and an Android heading by `maker`, each Pixel tile noting its kind of screen; a tile arrives at `STUDIO_TILE_LOOK` in the model's default finish; library ids are `studio3d:<model>`. Thumbnails are `public/elements/device-3d/studio/<model>.png` and `look-<look>.png` (the panel's look grid), made by `regen-studio-thumbs.js` from the real renderer. Re-run it after any model, material or look change.

### Recipe: add a vector element to the Elements palette

1. In [elementLibrary.ts](../src/lib/elementLibrary.ts), add a path helper if the shape is not expressible with the existing ones. Keep it deterministic (no `Math.random`, no `Date`): server and client must produce identical strings.
2. Add `el('<category>-<slug>', 'Label', pathString, { stroke?, evenodd?, size? })` to the right category array. Author in the `0 0 100 100` viewBox. Omit `size` only if 300x300 is right.
3. If it is a new category, append `{ id, label, items }` to `ELEMENT_CATEGORIES`; the palette overview grid and the MCP `elementItems()` index pick it up with no other change.
4. Verify with the `app-screenshots` skill: open the category, screenshot the grid, click `button[title="Add <Label>"]`, confirm a new `[data-element-id]` renders.

### Recipe: add a device

1. Add the id to `DeviceType` in [artboard.ts](../src/types/artboard.ts).
2. Add a `DeviceDescriptor` to `DEVICE_REGISTRY`, including `counterpart` entries in BOTH directions if the device should take part in platform swaps.
3. Add a `case` to `getFlatDeviceChrome` for outer radius, body color, notch, and (non-slab bodies only) `chassis`.
4. Add a `DEVICE_METRICS` entry in Device3DRenderer.tsx if it can render in 3D; devices with custom geometry (`macbook`, `imac`, `apple-watch`) also need branches in `buildDevice` / `buildMacDevice` and fit points in `layoutCamera`.
5. Add a `DraggableItem` to the `mockups` branch of ElementPalette.tsx with `libraryId={deviceLibraryId('<id>')}` and a `defaultSize` matching `nativeAspect`. Do not copy the `borderRadius: '28px'` styleProps from the older tiles: the device branch of `addElement` never reads it and the outer radius always comes from `getFlatDeviceChrome`.
6. Add the id to the `DEVICE_TYPES` list in [desktopMcpServer.ts](../src/lib/mcp/desktopMcpServer.ts) (hand-maintained; it is what tells an MCP caller the device exists in `add_element`).
7. For a 3D group: add pose order + size map + a `DEVICE_3D_GROUPS` entry in device3dPresets.ts, AND a `DeviceCategoryId` + `DEVICE_CATEGORY_LABELS` entry + previews array + a `DeviceCategoryCard` in the Device Library overview grid + a `Device3DThumbTile` block (with `libraryId={device3dLibraryId('<thumbPrefix>', pose, side, color)}`, matching the group's `thumbPrefix` so palette and MCP ids agree) in the drill-in, all in ElementPalette.tsx, AND a device row in `regen-3d-thumbs.js`. Then regenerate thumbnails.

### Recipe: add an image asset group

1. Use the `stock-image-assets` skill. Assets must be Adobe Stock free-collection photos licensed through the owner's account, background-removed, trimmed, longest side <= 1000 px, named `<group>-as<StockID>.png` under `public/elements/images/<group>/`. Then run `node scripts/library-thumbnails.mjs` for the Images tab's small copy under `public/elements/image-thumbs/<group>/`: the desktop app carries those and downloads the picture itself when it's added (AGENTS.md rule 89).
2. Append an `ImageCategory` to `IMAGE_CATEGORIES` with `defaultSize` scaled so the longest side is about 430 canvas units, preserving the PNG aspect. The Images tab overview and drill-in both iterate `IMAGE_CATEGORIES`, so there is no second registration site.
3. Append license rows to [image-asset-licenses.md](../docs/image-asset-licenses.md) in the same change.

### Traps

- Bezel insets derive from WIDTH on all four sides. Never reintroduce percentage margins: the old margin-based layout resolved CSS `%` margins against the WIDTH even for top/bottom while the height calc used the HEIGHT, so the bottom bezel grew as the element got taller (the Android bar issue).
- `getFlatFrameStyles` is used only by `VideoDeviceElement`; `DeviceFrameElement` imports it but never calls it, still carrying an inline copy of the same frame/screen CSS. A chrome fix must land in both or the two element types drift.
- Chassis devices (`macbook`, `imac`) force `borderRadius: 0`, a transparent frame background, and IGNORE the `outline` preset. `frameOpacity` still works because `renderChassis` wraps the nodes in an opacity div.
- `ElementPalette.tsx` shares the pose orders and size maps with device3dPresets.ts by import, but it does NOT iterate `DEVICE_3D_GROUPS` and does not call `device3dStyleProps` (each group is a hardcoded JSX block that rebuilds the props inline). `DEVICE_3D_GROUPS` is read only by the MCP asset library, and the id sets already disagree: the palette has one `3d-mac` category where the presets have `3d-macbook` and `3d-imac`. A group added in one place is invisible in the other.
- `regen-3d-thumbs.js` duplicates the per-pose size maps as local `IP`, `AND`, `WATCH`, `MACBOOK`, `IMAC` consts. If they drift from device3dPresets.ts the thumbnails no longer match the dropped element's aspect.
- Regenerate thumbnails after ANY pose, finish, geometry or material change: `node .claude/skills/app-screenshots/scripts/regen-3d-thumbs.js [iphone android watch macbook imac]`. It needs Edge and ffmpeg at the hardcoded Windows paths and bundles the real renderer via esbuild. Filenames never change, so hard-refresh the browser afterwards.
- `isometric` is an exact decomposition of the 2D isometric projection and always renders phone proportions (`bodyAspect: 2.05`). It is deliberately absent from `MACBOOK_POSE_ORDER` / `IMAC_POSE_ORDER` along with the tossed-phone poses (`floating, drifting, leaning, soaring`), which tumble a laptop.
- The watch and both Macs keep native proportions regardless of the element box (`WATCH_BODY_ASPECT`, `buildMacDevice`), and their camera fit runs 4 fixed-point iterations to re-center the asymmetric projection. Phones use 1.
- Every `public/` asset src must go through `withBasePath` from [basePath.ts](../src/lib/basePath.ts). Neither `next/image` nor a plain `<img>` applies `basePath` to a string src, and the app deploys under a GitHub Pages sub-path.
- Device tiles that pass `defaultSize` get centered by their real size on click and clamped inside the artboard on drop. Without `defaultSize` a device falls back to 600x1200, an image to 400x300, a shape to 300x300.
- Image assets must never be cropped out of reference screenshots or downloaded from the web (Wikimedia, brand SVG pages). Store badges are the exception and must be official vendor badge-program artwork.

---

## The Previews palette tab: whole App Preview boards

The palette's fourth tab drops an **artboard**, not a layer. [previewScenes.ts](../src/lib/previewScenes.ts) holds 20 finished App Preview boards (background, phone mockup, timed copy, gesture hints, call to action), each a `PreviewSceneDef` in `PREVIEW_SCENE_LIST`. That array is the only registration site.

### How a drop becomes a board

1. `PreviewSceneTile` in [ElementPalette.tsx](../src/components/open-screenshot-generator/ElementPalette.tsx) carries the scene id on `PREVIEW_SCENE_DRAG_TYPE` (`application/artboard-preview-scene`), and also fires on click and on a finger drag (`PaletteTilePayload.sceneId`).
2. [Artboard.tsx](../src/components/open-screenshot-generator/Artboard.tsx)'s `onDrop` **lets that one dataTransfer type bubble** (its `stopPropagation` runs after the check), because a scene is not a layer on the board it landed on.
3. `handleDropOnCanvas` in [CanvasArea.tsx](../src/components/open-screenshot-generator/CanvasArea.tsx) answers it, reading the board under `e.target` to pick the insertion point.
4. `handleAddPreviewScene` in the layout calls `buildPreviewScenePreset(sceneId, anchor.size)` and hands the result to **`handleAddNewArtboardAfter`**, the same creation path the hover toolbar's "+" uses. One insert, one history entry, one Dexie write.

`handleAddNewArtboardAfter(currentArtboardId, { preset, historyLabel, notice })` is now the single board-creation door: the "+" passes nothing, the palette passes a whole scene. It also runs `normalizeLocalization` so a new board joins the project's languages.

### Rules for authoring a scene

- **Nothing may share a position and take turns in time.** Animations do not play on the canvas or in a PNG still: every layer is drawn at rest, all at once. Three headlines swapping in one spot look perfect in the MP4 and like a smear everywhere else, which is the first thing a user sees. Time brings layers IN; it never swaps two over the same pixels.
- **Copy carries its own contrast.** The store-legal export (`rawRecordingOnly` + `keepOverlays`) throws away backgrounds, frames and decoration and composites only `text` and `gesture` layers over the full-bleed recording, so every text layer ships a drop shadow (`SHADOW_ON_LIGHT_TEXT` / `SHADOW_ON_DARK_TEXT`).
- **Drawn at 886x1920, fitted to the project.** `previewSceneSizeFor` keeps the board size the canvas already uses when the aspect is within 25% of the scene's (every portrait phone canvas is; 1206x2622 is a 0.3% drift), else falls back to Apple's size. `scaleSceneElement` scales positions, sizes, `fontSize`, `letterSpacing`, radii, stroke, shadow and blur; `lineHeight`, `scale`, `innerRadius` and animation timings are ratios and are left alone.
- **18 seconds** (`PREVIEW_SCENE_DURATION` on `previewDurationSeconds`), inside Apple's 15 to 30 window.
- Text boxes are measured, never guessed: `estimateLines` counts explicit newlines **and** soft wraps (`ADVANCE_SANS` 0.54 em, `ADVANCE_CONDENSED` 0.46 for Anton/Bebas), so a label that overflows grows its box instead of being clipped. Composition blocks (`copyStack`, `chip`, `quoteCard`, `step`, `statBlock`, `cta`) all stack from those measurements.
- Lanes keep floating cards and gesture rings apart: cards take `CLASSIC_CARD_LANE_A`/`_B`, gestures take 610 and 1120, two per scene, offset from the centre line. A gesture renders as a ring at rest, so a column of three reads as target practice.
- Fonts must be in `GOOGLE_FONTS`; the scenes use the `VOICE` pairings (Space Grotesk, Outfit, Poppins, Bricolage Grotesque, Anton).

### Verifying scenes

`StaticArtboard` renders a board with the real element components, so a scene can be checked without driving the app at all: bundle it and `previewScenes.ts` with esbuild (the recipe `regen-3d-thumbs.js` uses), serve the harness from `public/` so `/data/projects/app-screens/*.png` resolve, and screenshot `#mount` per scene. That is far more reliable than the canvas (headless Edge returns torn frames after a horizontal scroll of the board row) and far faster than the in-app PNG export (~35s a board, spent trying to inline the Google Fonts stylesheet).

---

## Exporting: PNG images and App Preview video

Both export paths live in [OpenScreenshotGeneratorLayout.tsx](../src/components/open-screenshot-generator/OpenScreenshotGeneratorLayout.tsx) (3400+ lines, holds the state). [src/components/toolbar/ExportButton.jsx](../src/components/toolbar/ExportButton.jsx) is a tracked **0-byte dead file**. Do not put export code there.

### Entry point and dialog routing

The toolbar's export menu (`button[title="Export"]`, in [Toolbar.tsx](../src/components/open-screenshot-generator/Toolbar.tsx)) holds two items: "Artboards as images" sets `isExportDialogOpen`, "Project file" runs the JSON export. Its mirror image is the "Open a project" menu, holding the JSON import and the account dialog. Which dialog opens is decided by `projectHasVideoContent(artboards)` from [videoExport.ts](../src/lib/video/videoExport.ts): true when any element is `video-device`, a `video` with `mediaId`/`videoSrc`, a `gesture`, or carries `animation`.

- false: [ExportDialog.tsx](../src/components/open-screenshot-generator/ExportDialog.tsx), returns `ExportSelection { asIs: boolean; generateFormats: DeviceFormat[] }`
- true: [AppPreviewExportDialog.tsx](../src/components/open-screenshot-generator/AppPreviewExportDialog.tsx), returns `VideoExportRequest { fps; durationSeconds; sizeMode; rawRecordingOnly }` where `VideoSizeMode = 'appstore-portrait' | 'appstore-landscape' | 'artboard'` (886x1920 / 1920x886 / board size). Its "Export PNG stills instead" button just calls `handleConfirmExport({ asIs: true, generateFormats: [] })`.

`ExportSelection`, `VideoExportRequest`, `VideoSizeMode` and `VideoExportProgress` are all declared in [ExportDialog.tsx](../src/components/open-screenshot-generator/ExportDialog.tsx); the video dialog imports them from there.

### PNG path

`handleConfirmExport` -> `captureArtboards(list, exportDir)`. Per board it calls `captureArtboardDataUrl(artboard)`, the single rasterizer shared with the store upload (`handlePublishCapture`): find `[data-artboard-dom-id="<id>"]`, force `style.transform = 'scale(1)'`, call `toPng` from `html-to-image` (^1.11.13, run **unpatched**: there is no `patches/` dir and no postinstall patch step, even though `patch-package` sits in dependencies) with `width/height = artboard.size`, `pixelRatio: 1`, `cacheBust: true`, `backgroundColor` + `style.backgroundImage` from `artboardBackground()` in [artboardBackground.ts](../src/lib/artboardBackground.ts), and a `filter` dropping `data-export-exclude` / `data-interaction-handle`. PNG is the only format; `ArtboardState.exportScale` exists in the type but nothing reads it.

Filenames: `<NN>_<Artboard_Name>[_<Device_Label>].png`, `NN` zero-padded to `Math.max(2, String(list.length).length)`, spaces to `_`, suffix from `detectArtboardsFormat([artboard])`.

Generated App Store sizes convert in memory: `convertArtboardsToFormat` -> `calculateArtboardPositions` -> plain `setArtboards` (deliberately not `handleArtboardsUpdate`, so history and the saved project stay clean) -> `waitForCanvasToSettle(400)` (two rAFs plus 400ms) -> capture -> `setArtboards(original)` in `finally`.

Every capture pass is wrapped in `window.dispatchEvent(new CustomEvent('artboard:export', { detail: { phase: 'begin' | 'end' } }))` plus a 100ms wait. [Device3DRenderer.tsx](../src/components/open-screenshot-generator/elements/Device3DRenderer.tsx) `handleExportPhase` listens and re-renders at `setPixelRatio(Math.max(2, lastPixelRatio))` so three.js devices are supersampled. Always pair begin/end in a `try/finally` or the renderers stay at 2x forever.

### Desktop (Tauri) vs web saving

Every save goes through [src/lib/desktop.ts](../src/lib/desktop.ts). `<a download>` works in browsers and WebView2 but **WKWebView on macOS silently ignores it**, so never hand-roll an anchor download. Contract: `saveDataUrlToDisk` / `saveBlobToDisk` return the path in Tauri, `null` when the user cancelled the dialog, `undefined` on web. When `isTauri() && totalFiles > 1`, `pickExportDirectory()` is called once and files go through `saveDataUrlToPath` / `saveBlobToPath`; `open({ directory: true, recursive: true })` is what widens the fs scope enough for the later `writeFile` calls. `sanitizeFileName` ([fileNames.ts](../src/lib/fileNames.ts)) spells every exported name the way Chrome and Edge save a download: reserved punctuation, `~`, control and invisible formatting characters become `_`, so does a dot or space at either end, and a Windows device name gets a `_` in front. The one exception is the desktop Save dialog, which keeps one dot at the start (`dialogFileName`): a desktop app can save a dotfile, and the store readiness answers must be `.app-review-readiness.json`, the name the playbook's guard reads. The export saves and reports that one spelling, and `osg render` and `osg video` wait for the names the export reports, so a name the browser would have changed is never reported missing after a good download (it was, before December 2026). A `.crdownload` or `.part` among the files means the browser had not finished, and the CLI asks for a longer `--timeout` (`cli/src/downloads.ts`). `boardFileToken` spells the artboard's part of a name and keeps it to 120 UTF-8 bytes, because Chrome cancels a download whose name the disk can't take. `osg manifest` (`boardOf`) finds a file's artboard by that spelling and the number in front of it, since two names can spell the same ("Setup: Done", "Setup? Done"). A video is numbered among all the artboards. A PNG is numbered among the screenshot artboards: all of them for `osg render`, and only the still ones for the editor's screenshot dialog, which leaves App Preview artboards out (`isAppPreviewBoard`, [src/lib/video/content.ts](../src/lib/video/content.ts)). When the two counts name different artboards, the file goes to the one with the longest matching name, or to none when two spell it the same. Header art and the icon go by their own names (`creativeFileStems`).

The MCP tool path is separate: `captureArtboardForMcp` uses the same recipe but with `pixelRatio: scale` (clamped 0.1 to 4) and writes via the Rust command `abs_mcp_write_png`, because the JS fs plugin only unlocks dialog-picked paths and MCP exports are unattended.

### Video path

`exportArtboardVideo(artboard, settings: VideoExportSettings)` in [videoExport.ts](../src/lib/video/videoExport.ts) returns an MP4 `Blob`. Two phases:

1. **Rasterize once.** Each element becomes a `Layer`: `{kind:'sprite'|'video'|'device-video'|'gesture'}`. Sprites come from `captureSprite` (`toPng` at `pixelRatio: 1`, `SPRITE_FILTER` drops `data-export-exclude`, `data-interaction-handle`, `data-screen-video`). This whole phase dispatches its own `artboard:export` begin/end pair (same 100ms wait), so 3D devices supersample for the sprite pass too.
2. **Composite per frame.** 2D canvas, `VideoFrame` -> `VideoEncoder` (WebCodecs) -> `Muxer`/`ArrayBufferTarget` from `mp4-muxer` (^5.2.2), `codec: 'avc'`, `fastStart: 'in-memory'`, `firstTimestampBehavior: 'offset'`. Codec picked by walking `H264_CODEC_CANDIDATES` through `VideoEncoder.isConfigSupported`. Output dims forced even (`Math.max(2, Math.floor(n/2)*2)`), bitrate default `12_000_000`, keyframe every `fps * 2` frames, backpressure at `encodeQueueSize > 4`.

Positioning conventions: artboard space is the drawing space. `coverScale = Math.max(outW/w, outH/h)` with centering offsets, so a 1206x2622 board fills an 886x1920 export edge to edge. `withElementTransform` re-applies `position + boxW/2 + anim.dx`, `rotation`, `anim.scale` around the box center. `slideDistance = artboard.size.height * 0.05`.

Timing helpers: [animation.ts](../src/lib/video/animation.ts) `animationStateAt(anim, t, slideDistance) -> { visible, opacity, dx, dy, scale }` (exit wins once `t >= exitStart`; `ENTER_DURATION_DEFAULT`/`EXIT_DURATION_DEFAULT` are 0.6). [gestures.ts](../src/lib/video/gestures.ts) `gesturePhaseAt` / `drawGesture` / `gestureEndTime` (`GESTURE_DURATION_DEFAULT` 1.2, `GESTURE_TRIGGER_DEFAULT` 0.5). An idle canvas loops gestures forever via CSS; the export — and the live player below — plays once at `triggerTime` unless `gestureRepeat`.

### The timeline bar (canvas playback + clip editing)

[playback.ts](../src/lib/video/playback.ts) is a module-level clock: one board plays at a time, one rAF loop, `playArtboard/togglePlayback/pausePlayback/seekPlayback/restartPlayback/stopPlayback` plus the `usePlaybackTime(artboardId, enabled)` / `usePlaybackRunning` / `usePlaybackActive` / `usePlaybackSnapshot` hooks. It evaluates the SAME `animationStateAt` / `gesturePhaseAt` the export does, so the player and the MP4 agree frame for frame.

- Entry points: the per-board toolbar Play button ([ArtboardToolbar.tsx](../src/components/open-screenshot-generator/ArtboardToolbar.tsx), shown when `artboardTimeline(board).hasMotion`) and [PreviewTimelineBar.tsx](../src/components/open-screenshot-generator/PreviewTimelineBar.tsx) — the full-width bar docked above the canvas tool pill, holding the transport, a second ruler, one clip per animated layer, and the playhead.
- **The bar belongs to the SELECTED board.** Selecting another board calls `stopPlayback()` (effect on `activeArtboardId`) and the bar disappears with it; Esc also exits. Both were bugs first: a paused board used to keep `pointer-events: none` with no visible way out, which read as "this artboard cannot be selected".
- **Every element gets a row**, not just animated ones. A layer with no animation renders as a dashed full-length ghost; dragging it (or its hover "+", or dropping the layer in from the Layers panel, which is `draggable` with `ELEMENT_DRAG_TYPE`) applies the default `fade` / 0.6s enter at that second and turns it into a real clip. A ghost's body drag deliberately behaves like a left-edge drag: it runs the whole board, so there is nothing to slide, and the clamp used to pin it in place.
- Clips are editable, video-editor style: drag sideways to retime, drag an edge to trim, drag up/down to restack (that one rewrites the elements array, i.e. z-order, via `onReorderElement`). `clipUpdates()` maps a dragged `[start, end]` back onto whatever the element actually stores — `enterDelay`/`exitStart` for animations (dragging the right edge in CREATES a fade exit), `triggerTime`/`gestureDuration` for gestures, `trimStart`/`trimEnd` for recordings. The in-flight drag lives in a REF, not state: reading state in the pointerup handler misses the last move and commits nothing.
- Loop length comes from [timeline.ts](../src/lib/video/timeline.ts) `artboardTimeline(ab)` — the synchronous twin of `analyzeArtboardForVideo` (it reads `el.durationSeconds` instead of awaiting the media table), same `Math.min(30, Math.max(1, ceil(end) || 15))` rule — unless the board carries `previewDurationSeconds`, the explicit length the bar's number field sets (1..`PREVIEW_DURATION_MAX`, "auto" clears it). The export dialog seeds its duration from the same field.
- **The artboard component must never subscribe to the clock.** It re-renders at 60fps if it does, which re-creates every element it hands down. Only leaves subscribe: `DraggableElement` (folds the state into its transform/opacity, and only when the element HAS an `animation`), `GestureElement` (swaps its CSS loop for a `<canvas>` drawn by `drawGesture`), the two video elements (via `useTimelineVideo`), and the transport bar. Elements arrive as a stable `children` prop, so React bails out on their subtrees.
- While a board is previewing it is a player, not an editor: the artboard div takes `pointer-events: none` and selection chrome is suppressed. Both export paths call `stopPlayback()` first, so a running timeline can never be rasterized mid-animation.
- `useTimelineVideo` hands recordings back and forth: idle they keep looping muted, previewing they are seeked to `trimStart + min(t, playable)` (the export's `sourceTimeAt`) and re-synced only past 0.25s of drift. A recording with `keepAudio` is unmuted only while its own board's transport runs and its trim has not run out. Never drop the `muted` JSX attribute: `StaticArtboard` renders the same components without a board id, so every preview dialog copy would play the sound at once.
- `video-device` also accepts `videoSrc` (asset path or `data:` URL) as well as an uploaded `mediaId`. mediaId wins. This is the only way footage travels inside a project file, since the Dexie media table does not: a `data:video/mp4;base64,...` of a few hundred KB is a perfectly good demo clip, and both the canvas player and the export compositor read it through the same `loadVideoSource`.

Media lives in Dexie, not in the project: [mediaStore.ts](../src/lib/mediaStore.ts) `db.media` holds `MediaAsset { id, blob, name, mimeType, width, height, duration, createdAt }`; elements store only `mediaId`. `getMediaUrl(id)` caches one objectURL per id for the session. [migrateVideoDevices.ts](../src/lib/video/migrateVideoDevices.ts) runs on every project load and converts legacy `device` elements carrying `screenVideoMediaId` into `video-device`.

### Video export limits (state these plainly, do not "fix" them casually)

- **Audio is a mix, when the browser can encode it.** With WebCodecs `AudioEncoder` present, the MP4 carries a 48kHz stereo AAC track: sound layers (`audio` elements) plus the own sound of each recording with `keepAudio`, or silence. Without it (older WKWebView) `createAudioTrack` returns null and the file is video only, which App Store Connect rejects. WebKit's encoder hands back a whole ES_Descriptor as `decoderConfig.description`; `normalizeAacDescription` cuts it down to the AudioSpecificConfig, or AVFoundation cannot open the track.
- **Recording sound.** `keepAudio` unset is silent, so projects from before it stay silent. `uploadKeepsAudio` turns it on only for a layer that had no recording yet. A recording's sound runs from second 0 over its trim, like its picture, and stops where the picture holds its last frame. [mp4Audio.ts](../src/lib/video/mp4Audio.ts) pulls the AAC (or MP3) packets for the trimmed range out of an MP4/MOV with `Blob.slice` and decodes them as ADTS, because WebKit's `decodeAudioData` rejects QuickTime containers (every macOS screen recording) and a whole recording in an ArrayBuffer is issue #19 memory. WebM goes to `decodeAudioData` whole; an MP4/MOV whose sound cannot become ADTS (PCM, ALAC) only does under 64MB, and otherwise the export fails with a message pointing at the sound switch. Only the first edit of an edit list is honoured. Store modes keep the sound of the one recording they use.
- **Three store modes.** `rawRecordingOnly` renders the first recording full-bleed (guideline 2.3.4: "previews may only use video screen captures of the app itself"). With `keepOverlays` it also composites the artboard's TEXT and GESTURE layers, animations included, over that footage — the same guideline allows narration and textual overlays. Shapes, images, frames and the board background are excluded from both, and the filename suffix (`_AppPreview` / `_StoreReady_Text` / `_StoreReady`) keeps the three renders of one board apart.
- **Flat frames only.** 3D and perspective device poses export as static sprites (their screenshot, or an empty screen). Only `video-device` composites a live recording.
- **WebCodecs required.** Without `VideoEncoder` or an H.264 profile, `pickEncoderConfig` throws with a "use the desktop app, Chrome or Edge" message. There is no fallback encoder. PNG export is unaffected.
- One MP4 per artboard, rendered sequentially (encoder and sprite captures both want the main thread).
- Duration clamped 1 to 30s in the UI; Apple wants 15 to 30.

### Traps

- **The sprite position gotcha.** `html-to-image` copies the wrapper's computed style onto its clone, logical insets included, so capturing an element wrapper as-is draws the artwork at its board position, outside the sprite. `captureSprite` moves the clone through the capture's `style` option, never the live node: `left`/`top` to `${pad}px`, `right`/`bottom` to `auto`, the four logical insets (`insetBlockStart`, `insetBlockEnd`, `insetInlineStart`, `insetInlineEnd`) to `''`, which removes them, `width`/`height` to the element's own box, and `transform: 'none'`. Overriding `left`/`top` alone is not enough: Chromium and WebKit serialize the clone's style with `inset-block` and `inset-inline` after the physical `inset`, those win when the capture's SVG is parsed, and the MP4 comes out as the bare background with no error. Any new capture-a-single-element code must override the same set. [video-export.spec.ts](../tests/e2e/specs/video-export.spec.ts) checks the frames.
- **Shadow/blur overspill.** `spriteOverspill(el)` returns `max(|shadow.x|,|shadow.y|) + shadow.blur`, and `blur * 3` for gaussian blur, plus `textOutlineReach(el)` for an outlined text element. The capture grows by `pad` on every side and `drawSprite` draws back at `-pad` with `w + pad*2`. Mirrors the CSS filters in [elementStyle.ts](../src/lib/elementStyle.ts) and the outline in [textOutline.ts](../src/lib/textOutline.ts); change one and change the other.
- **Notch overlay.** A "transparent screen" chrome capture cannot work (the frame background paints behind the screen inset), so `captureNotchOverlay` captures the full chrome as one sprite drawn UNDER the video and a notch-only sprite drawn OVER it. It temporarily transparents `[data-device-frame="<id>"]` (background, boxShadow, border) and `[data-device-screen="<id>"]`, filters to the `[data-device-notch]` subtree, and restores in `finally`.
- **Gradients need `backgroundImage` restated.** `html-to-image`'s `backgroundColor` only paints the colour layer and `style` is applied to the clone last, so a gradient board exports flat white unless you go through `artboardBackground()`. A half-filled `backgroundGradient` produces invalid CSS and silently flattens, which is why `normalizeGradient()` exists.
- **basePath.** Public asset srcs (`posterSrc`, `videoSrc`, `screenshotSrc`) are stored canonical and must be wrapped in `withBasePath()` from [basePath.ts](../src/lib/basePath.ts) **at render time only**. `loadVideoSource` does `withBasePath(el.videoSrc)`. Never store a prefixed path.
- **Cross-origin taint.** Nothing in `src/` sets `crossOrigin`. `html-to-image` inlines images by fetching them, so a remote image without CORS headers drops out of the capture with no error. Keep assets under `public/`.
- **Fonts and images are not gated.** There is no `document.fonts.ready` await before capture (only in `signalAppReady`). The only settling is `cacheBust: true`, the 100ms `artboard:export` wait, and `waitForCanvasToSettle(400)` on format swaps. Late-loading web fonts export as fallback type.
- **The unscale/restore now lives in `captureArtboardDataUrl`, inside a `finally`.** It used to be inlined in `captureArtboards` with the restore inside the `try`, which left a board stuck at `scale(1)` whenever `toPng` threw. Any new single-board capture should call `captureArtboardDataUrl` rather than re-inline the recipe.
- Any editor-only UI added inside an element renderer needs `data-export-exclude` (see the upload buttons in [VideoDeviceElement.tsx](../src/components/open-screenshot-generator/elements/VideoDeviceElement.tsx)) or it bakes into both the PNG and the video sprites.

### Adding a new element type so it exports correctly

1. Add the props interface to the `ArtboardElement` union in [src/types/artboard.ts](../src/types/artboard.ts).
2. Write the renderer in [src/components/open-screenshot-generator/elements/](../src/components/open-screenshot-generator/elements/); tag any editor-only chrome `data-export-exclude`.
3. Render it on the canvas: add the `element.type === '<new>'` branch to the element map in [Artboard.tsx](../src/components/open-screenshot-generator/Artboard.tsx). Both PNG and video capture read the live canvas DOM, so nothing exports at all until this branch exists.
4. Add the same branch to `StaticArtboard` in [PreviewDialog.tsx](../src/components/open-screenshot-generator/PreviewDialog.tsx), the second render site. Miss this and the element vanishes from Preview while still exporting.
5. PNG export needs nothing further: it captures the live DOM.
6. Video export falls through to the generic `captureSprite` branch (static sprite) automatically. Only add a `Layer` kind if it must animate per frame.
7. If it paints outside its box, extend `spriteOverspill`.
8. If it should route the project to the video dialog, add it to `projectHasVideoContent` and `analyzeArtboardForVideo`.
9. Editor plumbing outside the export path, both of which fall back to a generic default so they degrade rather than break: the per-type icon and label switches in [LayersPanel.tsx](../src/components/open-screenshot-generator/LayersPanel.tsx), and the per-type properties branch in [PropertiesPanel.tsx](../src/components/open-screenshot-generator/PropertiesPanel.tsx).

### Verifying an export actually works

Use the `app-screenshots` skill ([.claude/skills/app-screenshots/](../.claude/skills/app-screenshots/)): puppeteer-core driving real Edge (real GPU, so WebGL matches) against the dev server on `http://localhost:9002`. `scripts/lib.js` `exportArtboards(page, downloadDir, expectedCount, timeoutMs, extraFormats)` detects which dialog opened and handles both. Hard-won rules: set CDP `Browser.setDownloadBehavior` before clicking, poll the dir until the file count lands then wait ~3s for writes; never `page.screenshot({ clip })` (it resizes the viewport and remounts the palette); `waitForFunction` needs `polling: 500`. Dialog ids: `#export-as-is`, `#gen-ios`, `#gen-ipad-pro-13`, `#gen-ipad-11`, and `#apv-styled` / `#apv-raw` for video. Then crop the downloaded PNGs 1:1 with ffmpeg and Read the crops: exports take a different rendering path from the screen, so on-screen correctness proves nothing.

---

## Desktop app (Tauri) and bring-your-own-storage account sync

One Next.js static export runs in both places: a browser tab, and a Tauri v2 native shell (WebView2 on Windows, WKWebView on macOS). Full narrative docs: [DESKTOP.md](../docs/DESKTOP.md) and [ACCOUNT-SYNC.md](../docs/ACCOUNT-SYNC.md).

### Where things live

| Path | What |
| --- | --- |
| [src-tauri/tauri.conf.json](../src-tauri/tauri.conf.json) | identity `com.dotnetdreamer.openscreenshotgenerator`, `main` window (`visible:false`, `dragDropEnabled:false`), bundle targets |
| [src-tauri/src/lib.rs](../src-tauri/src/lib.rs) | `mod` list, plugin registration, `.manage(...)` state, the single `invoke_handler![...]` list |
| [src-tauri/capabilities/default.json](../src-tauri/capabilities/default.json) | permissions + HTTP host allowlist for the `main` window |
| [src-tauri/capabilities/assistant.json](../src-tauri/capabilities/assistant.json) | `assistant-*` windows: `core:event:allow-emit` only, restricted by `remote.urls` |
| [src-tauri/src/oauth.rs](../src-tauri/src/oauth.rs) | one-shot loopback listener for desktop OAuth (`abs_oauth_start` / `abs_oauth_await` / `abs_oauth_cancel`) |
| [src-tauri/src/migrate.rs](../src-tauri/src/migrate.rs) | pre-rename identifier dir move, runs *before* `tauri::Builder`, do not move it into `setup` |
| [src-tauri/src/settings.rs](../src-tauri/src/settings.rs) | `AppSettings { show_assistant_window, mcp_server_enabled, devtools_open }` in `app_config_dir()/settings.json`, plus the native menu bar |
| [src-tauri/src/splash.rs](../src-tauri/src/splash.rs) | builds the `splashscreen` window in Rust (never declare it in `tauri.conf.json`) and reveals `main` on `abs_app_ready`, or after 12s regardless |
| [src/lib/desktop.ts](../src/lib/desktop.ts) | `isTauri()`, save/open helpers, `openExternal()`, `signalAppReady()` |
| [src/lib/account/](../src/lib/account) | BYOS layer: `types.ts`, `store.ts`, `transport.ts`, `projectBundle.ts`, `providers/googleDrive.ts`, `providers/github.ts`, `index.ts` |
| [workers/github-oauth/src/index.js](../workers/github-oauth/src/index.js) | the only server we deploy: holds the GitHub client secret and does the code-for-token swap, stores nothing |

### Build and run

```sh
npm run tauri:dev     # build:assistant-agent, then tauri dev on :9002
npm run tauri:build   # release bundles in src-tauri/target/release/bundle/
```

- `cargo` resolves from `%USERPROFILE%\.cargo\bin`, which is on the user PATH (the workspace `.vscode/settings.json` also appends it for VS Code terminals). `tauri` is *not* a global binary: always go through `npm run tauri` / `npx tauri`.
- `src-tauri/assistant/agent.js` is generated by `npm run build:assistant-agent` and is `include_str!`-baked into the exe at **compile** time ([web_session.rs](../src-tauri/src/web_session.rs) `AGENT_JS`). Editing `webAssistantAgent.ts` / `webDriverCore.ts` / `webAdapters.ts` needs a rebuild *and* relaunch; a running instance never picks it up. It is listed in [.taurignore](../src-tauri/.taurignore), so regenerating it does not restart `tauri dev`.
- **Never set `NEXT_PUBLIC_BASE_PATH` for a desktop build.** That is only for the GitHub Pages deploy; with it set every asset in the bundle 404s.
- Version lives in four files that must agree (`tauri.conf.json`, `package.json`, `Cargo.toml`, `Cargo.lock`). Use `node scripts/set-version.mjs patch|minor|major|<exact>` (`--dry-run` computes the next version without writing), never hand-edit.
- Releases are manual only: Actions > "Release desktop app (Tauri)" > Run workflow. The workflow has `workflow_dispatch` and nothing else, so nothing builds on push or tag. Store overlays are `--config src-tauri/tauri.microsoftstore.conf.json` / `tauri.appstore.conf.json`.
- The Microsoft Store gets an **MSIX**, not the installers: `npm run tauri:msix` builds the exe with `--no-bundle` and [msix-pack.mjs](../scripts/msix-pack.mjs) packs it with the Windows SDK's makepri/makeappx, using [AppxManifest.xml](../src-tauri/msix/AppxManifest.xml) and the committed tiles in `src-tauri/msix/Assets/` (redraw them with `npm run assets:msix` after an icon change; `tauri icon`'s `Square*Logo.png` reach nothing). The script refuses a 0.x version (the Store rejects a first part of 0) and the placeholder Partner Center identity; `--local` packs a test package anyway. See [DESKTOP.md](../docs/DESKTOP.md#microsoft-store-windows).

### Web vs desktop split

`isTauri()` is `'__TAURI_INTERNALS__' in window`, so it is **false during SSR and during the first client render**. Any component that renders differently on desktop must gate on a `mounted` state flag as well or hydration mismatches: see `if (!mounted || !isTauri()) return null;` in [McpServerStatus.tsx](../src/components/open-screenshot-generator/McpServerStatus.tsx).

Always `await import('@tauri-apps/...')` inside the branch, never a top-level import, or the web bundle pulls the plugin in at module-evaluation time.

Desktop-only: native save/open dialogs, folder-target multi-file export, `tauri-plugin-http` (CORS-free fetch), the local MCP server, the embedded-webview "use my account" AI mode, the free/local AI providers, the loopback OAuth flow.

**WKWebView on macOS ignores `<a download>`.** Every new export or download path must go through `saveBlobToDisk` / `saveDataUrlToDisk` from [desktop.ts](../src/lib/desktop.ts), or, for a multi-file export, `pickExportDirectory()` followed by `saveBlobToPath` / `saveDataUrlToPath` (that dialog's `recursive: true` is what widens the runtime fs scope enough for the writes that follow). Likewise external links: WebViews ignore `target="_blank"`, use `openExternal()`.

### Tauri permissions (this bites every time)

Nothing is allowed by default. Two edits are required for most new native work:

1. A new `#[tauri::command]` must be added to the `tauri::generate_handler![...]` list in [lib.rs](../src-tauri/src/lib.rs), or `invoke()` fails at runtime with an unknown-command error. A new Rust file also needs its `mod` line at the top of the same file.
2. A new outbound host reached through `tauri-plugin-http` must be added to the `http:default` `allow` array in [capabilities/default.json](../src-tauri/capabilities/default.json). The current list is `text.pollinations.ai`, `localhost:*`/`127.0.0.1:*`, `oauth2.googleapis.com`, `openidconnect.googleapis.com`, `www.googleapis.com`, `github.com`, `api.github.com`, `gist.githubusercontent.com`, `api.appstoreconnect.apple.com`, `*.apple.com`, `androidpublisher.googleapis.com`. A host not listed fails with a permission error, not a network error, which reads misleadingly. The `*.apple.com` wildcard is load-bearing, not lazy: App Store Connect hands back pre-signed upload URLs on Apple storage hosts that are not the API host.

Adding an AI provider window means four edits, not one: its origin in `remote.urls` in [capabilities/assistant.json](../src-tauri/capabilities/assistant.json), an entry in `PROVIDERS` in `web_session.rs`, an adapter in `WEB_ADAPTERS` plus its member in the `WebProviderId` union in [webAdapters.ts](../src/lib/ai/webAdapters.ts), and a rebuild of the agent bundle (it is compiled into the exe).

Custom commands are invocable from any app window including the splash; `plugin:event|listen` is capability-gated to `main`. `public/splash.html` has no capability entry, so it gets no plugin or core-event permissions, and it must stay fully self-contained (inline CSS and SVG, system fonts, no network).

### Account sync (BYOS)

Two providers implement `CloudProvider` from [types.ts](../src/lib/account/types.ts) and are registered in `CLOUD_PROVIDERS` in [index.ts](../src/lib/account/index.ts). The save/load/list/delete paths in `index.ts` never branch on which provider is connected; the sign-in UI ([AccountDialog.tsx](../src/components/open-screenshot-generator/account/AccountDialog.tsx)) does, for the GitHub-only PAT field and device-code panel, and it reads `isConfigured()` / `configHint` / `supportsMedia` off the provider.

| | `google` (Drive) | `github` (gists) |
| --- | --- | --- |
| `supportsMedia` | `true` | `false` |
| Layout | `Open Screenshot Generator/<name>/project.json` + `media__<mediaId>` files | one **secret** gist, description tagged `[open-screenshot-generator]#<projectId>` |
| Scope | `drive.file` plus `openid email profile` (stay non-sensitive, do not widen to `drive`) | `gist` |
| Web auth | Google Identity Services token client, no refresh token | popup via the Cloudflare Worker; a pasted PAT always works too, and is the only option when `NEXT_PUBLIC_GITHUB_OAUTH_PROXY` is unset |
| Desktop auth | loopback + PKCE in the system browser under `NEXT_PUBLIC_GOOGLE_DESKTOP_CLIENT_ID` **and** `..._SECRET` (Google requires the installed-app secret in the exchange even with PKCE), returns a refresh token | GitHub **device flow**, no secret, no Worker |

Desktop signs in differently because of **origin**, not engine: a packaged app is served from `tauri://localhost`, which Google will not accept as a JavaScript origin. `runLoopbackFlow()` in [transport.ts](../src/lib/account/transport.ts) binds the Rust port *first*, then opens the browser, so there is no redirect race; the `finally` always calls `abs_oauth_cancel`.

`AccountSession` (`provider`, `account`, `accessToken`, optional `refreshToken` / `expiresAt`) is stored **unencrypted** in `localStorage` under `open-screenshot-generator.account` by [store.ts](../src/lib/account/store.ts). Reads go through `readWithLegacyFallback` and clears through `removeWithLegacy` ([legacyStorage.ts](../src/lib/legacyStorage.ts)) so the pre-rename `artboard-studio.account` key migrates on first read; a plain `removeItem` on the new key would let the legacy value come back. Only public client ids are compiled in, plus one deliberate exception: the desktop build carries the Google **Desktop-app** client secret, because Google's token endpoint rejects the installed-app exchange without it. That value is public by construction (it ships in every binary, as Google's own docs expect) and is not interchangeable with the Web client's secret, which must never be compiled in. `AccountAuthError` clears the stored session, `AccountCancelledError` is a user backing out and must not be toasted as a failure. **Except from the syncer**, which never clears a session: see below.

#### Keeping it up to date on its own

Off by default, switched on with `accountAutoSync` in [editorPreferences.ts](../src/lib/editorPreferences.ts). The state machine is [autoSync.ts](../src/lib/account/autoSync.ts) (`AccountAutoSyncer`), bound by [use-account-auto-sync.ts](../src/hooks/use-account-auto-sync.ts) and rendered by [AccountSyncChip.tsx](../src/components/open-screenshot-generator/account/AccountSyncChip.tsx). It is a deliberate near-copy of the cloud saver with five differences that are the whole point, and none of them may be "simplified" back:

1. **It only updates.** `syncProjectToAccount()` in `index.ts` is the only door, and it does nothing without a row in the Dexie `accountLinks` table ([links.ts](../src/lib/account/links.ts)). That row is minted by a manual save and by `loadProjectFromAccount`, never by the timer, so ticking the switch cannot create anything in somebody's storage. There is no `FIRST_PUSH_MS`.
2. **It never sweeps.** `AccountSaveOptions.sweepOrphans` is false for every unattended push. The sweep decides what to delete remotely from a local IndexedDB read, and an evicted browser makes that read a wrecking ball. `ProjectBundle.missingMedia` exists for the same reason and turns a manual save's sweep off too.
3. **It checks before it writes.** `CloudProvider.readRemoteStamp()` is one cheap request (Drive: `project.json`'s `version`; GitHub: the gist HEAD sha) and a mismatch throws `AccountConflictError` and stops. This can only *notice* a clobber: Drive v3 removed etags and accepts no `If-Match`, and a gist PATCH takes no precondition, so it is check-then-act by necessity. Watch the **document**, never the Drive folder, whose `modifiedTime` every rename moves.
4. **It never signs anybody out.** An `AccountAuthError` from a timer parks the chip at `needs-attention`; it does not call `setSession(null)` the way `handleAuthFailure` does.
5. **It is held during collab.** `collabActive` stops it entirely, because in a room the edit rate is set by however many people are typing and none of them owns the Drive quota.

Cadence lives in `CADENCE` in `autoSync.ts` and is per provider: Drive 8s quiet / 90s ceiling / 20s floor; GitHub 15s / 180s / 60s. Drive is only modestly slower than the cloud saver next door (5/30/8) and the margin is for its three requests and uncompressed body, not for whose disk it is: its quota is 325,000 units per minute per user and it prunes its own revisions, so there is no reason to be timid. GitHub's floor is the one with a real constraint behind it, and it is not the 5000/hour primary limit: a gist write is a **content-creating** request against a documented 500/hour secondary limit that is per USER and shared with their own github.com activity, so a tight floor could throttle their own pushes. 60s spends about 12% of it. Note `minGap` counts from the last push and a manual save counts as one, so the first automatic push after a hand save waits out the whole gap.

### The editor's settings as one file

[src/lib/settingsBackup/](../src/lib/settingsBackup/) keeps the theme, the switches, the side panels and the bar's order, the right panel, the timeline and the startup tips as one JSON file. A copy of it can be in our cloud, in the user's Drive, in a gist, or on the computer.

```json
{
  "kind": "open-screenshot-generator-settings",
  "formatVersion": 1,
  "id": "5f0c...",
  "savedAt": "2026-12-11T09:30:00.000Z",
  "device": "Mac app",
  "settings": { "theme": "dark", "switches": {}, "layout": { "panels": {}, "barOrder": null }, "rightPanel": {}, "timeline": {}, "startupTips": true }
}
```

| File | What |
| --- | --- |
| [settingsFile.ts](../src/lib/settingsBackup/settingsFile.ts) | reads the settings as they are, checks a file, puts one in place, undoes that |
| [places.ts](../src/lib/settingsBackup/places.ts) | reading and writing the one copy at each place |
| [sync.ts](../src/lib/settingsBackup/sync.ts) | Save and Restore, keeping a copy current, and what the UI shows about each place |
| [localKeys.ts](../src/lib/settingsBackup/localKeys.ts) | the keys of settings that components keep themselves |
| [SettingsCopies.tsx](../src/components/open-screenshot-generator/settings/SettingsCopies.tsx) | the rows in Settings, and `SettingsOffer`, the card that offers another computer's copy |

- Every save has a new `id`. What this computer last saved or restored at each place is in localStorage (`open-screenshot-generator.settings-copies`, per place and account), and a copy with any other id is another computer's. `sent` lists saves whose answer never came, so a copy that landed while the window closed is still known as ours.
- The box keeps the file as text in `users.editor_settings` ([110_settings.pb.js](../infra/vps/pb-hooks/110_settings.pb.js)) and compares ids in the same transaction as the write. A box without that route answers 404: the place is then left out until the app starts again.
- Restoring is live. `applySettings` goes through the stores and then sends `osg:settings-applied`, on which a component that reads its own keys when it mounts reads them again.
- A file with a higher `formatVersion` is refused whole. In one this build reads, a value that does not fit is left out and the setting stays as it is, so a new optional setting needs no higher version.
- Only the editor's main window keeps copies current (`startSettingsSync`, from `SettingsOffer`). Two browser tabs are two main windows of one computer: they share what is known through localStorage and take turns through a Web Lock.

### Project bundle format

`ProjectBundle = { manifest: ProjectManifest, media: BundledMedia[] }`, built by `serializeProject()` in [projectBundle.ts](../src/lib/account/projectBundle.ts). The historical bug this exists to fix: **screen recordings live in the separate Dexie `media` table and elements reference them by id**, so saving the project row alone shipped dead video elements. `collectMediaIds()` walks every element for `mediaId` and the legacy `screenVideoMediaId` generically, on purpose, do not narrow it to a type check.

- Drive save writes `project.json` plus one file per blob, skips blobs already uploaded by id, and deletes `media__*` files the project no longer references.
- Local single-file `.json` export goes through `bundleToJson()` (blobs base64-inlined, no zip dependency); import goes through `bundleFromJson()`, which still accepts the pre-bundle `{ id, timestamp, projectData }` shape.
- GitHub **refuses** a bundle with `bundle.media.length` and points at Drive (`AccountBlockedError`, which the syncer treats as terminal rather than retrying). Do not "fix" that by dropping the blobs. This bites only projects with the user's own uploads: the shipped templates reference their art as plain `public/` paths, so a template-only project syncs to a gist fine.
- `bundle.missingMedia` lists ids the manifest references that IndexedDB no longer has. A manual save carries on with the orphan sweep disabled; an unattended one refuses outright, because an incomplete bundle plus a sweep deletes the last surviving copy.
- `importBundle()` restores blobs under their original ids and keeps an existing same-id row rather than rewriting a large blob.
- The **cloud** save reuses this whole format unchanged (see "Cloud projects" below), so a fix to how recordings or imported fonts travel lands in Drive, the local `.json` and the cloud at once.

### Testing without disturbing a running `tauri dev`

The user usually has one running; it holds port 9002 and `target/debug/*.exe`, and it rebuilds and relaunches when you touch Rust. Never kill their processes.

- Build to a scratch `CARGO_TARGET_DIR` and run `npx tauri dev --no-watch --config <json>` with `beforeDevCommand: ""` and `devUrl: http://localhost:9002` to reuse their dev server.
- Set `WEBVIEW2_USER_DATA_FOLDER` to a scratch dir. Both instances otherwise share one WebView2 profile under `%LOCALAPPDATA%\com.dotnetdreamer.openscreenshotgenerator\EBWebView` and `WebviewWindowBuilder::build()` fails intermittently.
- **Enumerate processes by PID or `ExecutablePath`, not process name.** Both instances share an exe name, and name matching silently measures the user's window instead. Stopping the `npx tauri dev` wrapper does not kill the exe it spawned, and the survivor then blocks the next build with an access-denied file lock.
- `settings.json` is **shared** with the user's real install (`app_config_dir`, on Windows `%APPDATA%\com.dotnetdreamer.openscreenshotgenerator\settings.json`, read once at startup), so a scratch instance inherits their `showAssistantWindow` / `mcpServerEnabled`. Back up, flip, test, restore.
- Headless harness: launch with `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=<free high port>`; all webviews appear on one CDP endpoint. Check the port is actually free first, match the main target by URL excluding `splash.html`, and filter `type === 'page'`.

---

## Cloud projects: saving a project to our own backend

The third place a project can live, after IndexedDB and bring-your-own-storage. It is the only one that produces a **shareable link**, which is why it exists: BYOS writes to storage we cannot serve from, so there was no URL to hand anybody.

Read this alongside `infra/vps/README.md`, which is the operator's half.

### Where things live

| Path | What |
| --- | --- |
| [src/lib/cloud/types.ts](../src/lib/cloud/types.ts) | `CloudProject`, `CloudAssetSummary`, the three errors |
| [src/lib/cloud/api.ts](../src/lib/cloud/api.ts) | the transport, one method per route. Shares `DISCOVER_URL` and the bearer token with [discover/session.ts](../src/lib/discover/session.ts) |
| [src/lib/cloud/links.ts](../src/lib/cloud/links.ts) | the Dexie `cloudLinks` table: which local project maps to which cloud row |
| [src/lib/cloud/index.ts](../src/lib/cloud/index.ts) | `saveProjectToCloud`, `loadProjectFromCloud`, `openSharedProject`, `setCloudProjectShared`, `buildShareUrl`, the gzip pair |
| [cloud/CloudProjectsPanel.tsx](../src/components/open-screenshot-generator/cloud/CloudProjectsPanel.tsx) | the list, with open / copy link / stop sharing / delete. Lives on the account dialog's cloud tab |
| [cloud/autoSave.ts](../src/lib/cloud/autoSave.ts) | the auto saver: when to push, and what to do when a push fails. No React in it |
| [use-cloud-auto-save.ts](../src/hooks/use-cloud-auto-save.ts) | binds one saver to the open project and hands the layout `status` / `noteChange` / `noteSaved` / `saveNow` |
| [cloud/CloudAutoSaveChip.tsx](../src/components/open-screenshot-generator/cloud/CloudAutoSaveChip.tsx) | the pill beside the project name, which is the feature's only UI |
| [editorPreferences.ts](../src/lib/editorPreferences.ts) | the `cloudAutoSave` switch (and the canvas wheel one), shared by Settings and its readers |
| [cloud/CloudSaveConflictDialog.tsx](../src/components/open-screenshot-generator/cloud/CloudSaveConflictDialog.tsx) | shown only when the remote row moved since this device last wrote it |
| [infra/vps/pb-hooks/060_projects.pb.js](../infra/vps/pb-hooks/060_projects.pb.js) | the eleven routes |
| [infra/vps/pb-migrations/1786300000_openscreengen_projects.js](../infra/vps/pb-migrations/1786300000_openscreengen_projects.js) | `cloud_projects` + `cloud_project_assets` + six settings rows |

### The rules that are easy to break

1. **IndexedDB stays the source of truth.** Nothing here writes `db.projects` except through `importBundle`, the same door the local `.json` import uses. Auto save (below) only ever **pushes**: there is still no pull, no merge and no reconciliation loop, so a cloud copy can never rewrite what is on the canvas.
2. **The link belongs in `cloudLinks`, never on the `Project` row.** `handleArtboardsUpdate` rewrites that row from four fields on every commit, so a fifth would live until the next keystroke. This is the same trap `ProjectLocalization` works around.
3. **Opening somebody's shared link always imports under a fresh local id** (`newLocalProjectId()`), and never writes a `cloudLinks` row. The recipient did not save that project and must not be offered an overwrite of it.
4. **Every `updated` the server hands back has to be kept.** Uploading a blob and toggling sharing both re-save the project row, which moves its autodate. Drop the newer stamp and the user's *next* save reports a conflict with itself. Both routes return `updated` for exactly this reason.
5. **Save is two phases.** `POST /projects` sends the document plus the full list of asset ids the project needs and answers with the ones the box lacks; those upload one request each. Sending a diff instead would make the server unable to prune blobs the project stopped referencing.
6. **Both file fields are `protected: true`.** PocketBase serves files past collection rules, which is right for the public feed and wrong for somebody's working file. Every read goes through the hook, which streams `application/octet-stream` with `nosniff` — which in turn is why those fields carry no mime allowlist.
7. `cloudProjects` in `GET /auth/methods` is `undefined` on a backend that predates the feature. Treat `undefined` as **on**; only an explicit `false` hides it.

### Auto save

On by default, and armed by the open project rather than by a button, so creating, opening or importing one is all it takes. [autoSave.ts](../src/lib/cloud/autoSave.ts) owns the whole state machine; the layout only tells it a commit landed (one line inside `scheduleProjectSave`) and hands it `flushProjectSave`, because a push reads the stored Dexie row and the editor's own write is 600ms behind the canvas.

The cadence, all in that file: push 15s after the edits go quiet, but never later than 90s after the first unsaved one, never closer together than 25s, and a project with no cloud copy yet gets its first push 20s after it opens even untouched. That last number is what keeps clicking through four templates from leaving four projects in the cloud (the account limit is 30). Hiding the tab pushes early, since that is how most sessions end; `pagehide` deliberately gets nothing, because a request killed mid flight can still land while this device never records that it did, and the next save would then report a conflict with itself.

Failures are most of that file, and the rule is that it never decides anything for the user:

- a **conflict** pauses and hands the remote row to the chip, which opens the same `CloudSaveConflictDialog` the manual save uses. `force` is never passed from here
- a **refusal that retrying cannot fix** (account full, document too large, 4xx that is not 408 or 429) pauses too, carrying the server's own sentence
- anything **transient** backs off 30s, 1m, 2m, 5m, 10m. A push that lands but leaves blobs behind counts as one of these, or a file the box keeps refusing would re-upload the document every gap forever
- an **expired session** drops to "signed out", which is a state and not an error

`openToken` in the config is the tell that a project was re-opened: restoring the cloud copy of the project that is already open keeps the same local id, so without it the saver would carry a pause across the very thing that answered it.

### The document, compressed

`packDoc()` gzips `project.json` through `CompressionStream` when the browser has it, falls back to plain JSON when it does not or when the result got bigger, and records which in `doc_encoding`. `unpackDoc()` reads whichever the record says. Nothing on the server ever parses the document, so a new element type needs no backend change.

### Testing it locally

The stack in `infra/vps` runs on 127.0.0.1:8090 (`docker compose -f docker-compose.yml -f docker-compose.local.yml up -d`). Sign-in cannot work there because neither OAuth door is configured, so a UI test seeds `localStorage['open-screenshot-generator.discover.session']` with a token minted by `POST /api/collections/users/impersonate/<id>` as superuser. Point the dev server at the local box with an env override (`NEXT_PUBLIC_DISCOVER_URL=http://127.0.0.1:8090 npm run dev`) rather than editing `.env.local`, which points at **production**.


---

## Versions: what a project looked like, across reloads

The undo stack answers "take back what I just did", within one sitting, and it
is **deliberately not persisted**: a hundred full project snapshots on disk is
the exact shape that caused the WKWebView crash loop in issue #19. Versions
answer the other question, "put it back the way it was this morning", and they
survive a reload, a crash and a week.

| Path | What |
| --- | --- |
| [versions/store.ts](../src/lib/versions/store.ts) | write, read, list, thin. Owns the Dexie `projectVersions` table |
| [VersionsPanel.tsx](../src/components/open-screenshot-generator/VersionsPanel.tsx) | the list, under States in the History tab |
| [compressJson.ts](../src/lib/compressJson.ts) | the gzip pair, shared with the cloud save |

**What one costs.** The document only, gzipped: 20 to 40KB for a typical
project. Media is referenced by id and already lives in the `media` table, so a
version of a project holding a 90MB recording is still tens of kilobytes. The
ids it references are recorded on the row, because nothing sweeps unused blobs
today and whatever does one day has to treat a version as a reason to keep one.

**Five things write one**, all in the layout, none of them "every commit":

1. the state a project was in when it was **opened**, held in a ref and written
   lazily on the first edit, so browsing a project leaves nothing behind
2. a checkpoint every `VERSION_INTERVAL_MS` (10 minutes) of editing
3. before anything whole-project: a device format conversion, a restore
4. on an **export**, because that is the state that got shipped
5. whenever somebody names one, which is the only kind never thinned away

**Thinning** (`thinVersions`) is Time Machine's curve: everything from the last
hour, one an hour for a day, one a day beyond that, plus hard caps of 60 rows
and 24MB. Named versions are exempt from all of it.

**Restoring goes through `handleArtboardsUpdate`.** That is what makes it an
ordinary edit: it lands in undo, it is written to Dexie, and it reaches everyone
in a live session. The state being replaced is kept first, labelled "Before
restore", so a restore is never a one-way door. **Open as a copy** writes a new
project row instead, which is how one template becomes two variants; media is
not copied, because both projects reference the same rows in the same browser.

**Not yet cloud.** Versions are per browser. The same rows mirrored to a
`cloud_project_versions` collection is the obvious next step, and the store's
shape (id, document blob, encoding, asset ids) is already what such a row would
hold.

---

## Editing together: live sessions over WebRTC

One link, and everybody holding it edits the same project at the same time, with
each other's pointers and selections on the canvas. It is built on the cloud
share link (the snapshot), the community sign-in (the identity) and a CRDT over
peer connections (everything after that). **No design data passes through any
server of ours once a session is up.**

### Where things live

| Path | What |
| --- | --- |
| [collab/ydoc.ts](../src/lib/collab/ydoc.ts) | the Y.Doc mirror of `ArtboardState[]`, and the two functions that keep them equal |
| [collab/session.ts](../src/lib/collab/session.ts) | one session: the provider, awareness, ICE, and the lazy asset fetch |
| [collab/links.ts](../src/lib/collab/links.ts) | the invite URL, the room id, and what each half of the link is allowed to know |
| [collab/types.ts](../src/lib/collab/types.ts) | `CollabPeer`, and the colour a person is to everybody |
| [use-collab.ts](../src/hooks/use-collab.ts) | the React binding: `start` / `stop` / `publish` / `setSelection` / `setCursor` |
| [collab/CollabBoardOverlay.tsx](../src/components/open-screenshot-generator/collab/CollabBoardOverlay.tsx) | rings and pointers, drawn inside each board |
| [collab/CollabBar.tsx](../src/components/open-screenshot-generator/collab/CollabBar.tsx) | who is here, in the toolbar |
| [collab/CollabDialog.tsx](../src/components/open-screenshot-generator/collab/CollabDialog.tsx) | the invite screen: link, room, reset |
| [mcp-relay/src/collab.js](../infra/vps/mcp-relay/src/collab.js) | the signalling server, hand rolled, in the relay's container |
| [pb-hooks/070_collab.pb.js](../infra/vps/pb-hooks/070_collab.pb.js) | `GET /collab/whoami`, the one thing the box is asked |

### How a session starts

**Owner.** Share menu > Edit together > Create the invite link. That saves the
project to the cloud if it is not there, turns link sharing on if it is not on,
mints a 128-bit room key (kept ONLY on this device, on the `cloudLinks` row),
joins the room and copies `…/?collab=<slug>#k=<key>`.

**Guest.** Opening that URL signs them in if they are not, then looks for a
local copy of that room (`joinedProjectFor`, then their own cloud links) before
importing a fresh one through the ordinary shared-project path. Then it joins.

**Room id** is `sha256(slug:key)`, so the signalling server can neither reverse
it to a project nor derive the key that encrypts what passes through it.

### The rules that are easy to break

1. **The fragment is the secret.** `#k=` never reaches a server, which is what
   makes the session end to end encrypted. Never log it, never put it in a query
   string, never store it on the box. It lives on the local `cloudLinks` row and
   in the link.
2. **Read the invite at module load, not in an effect.** Next's app router runs
   `history.replaceState` while it hydrates and the URL it writes has **no
   fragment**. `links.ts` snapshots `window.location.href` in its module body for
   exactly this reason; moving that read into a component loses the key on every
   join, silently, and it looks like a signalling failure.
3. **Every local write is one transaction tagged `LOCAL_ORIGIN`.** The observer
   ignores those. Drop the tag and each remote change bounces back at its author
   forever.
4. **Remote changes do not go through `handleArtboardsUpdate`.** That door
   republishes and pushes undo history. `applyRemoteArtboards` writes the canvas,
   the Dexie row and the TOP history entry (replacing it, never appending), which
   is what keeps undo meaning "undo my last action". It does call
   `noteVersionCheckpoint`, as every change does: the first one keeps "Before
   this session" and makes the project's tab one with changes. A room that
   hands back the canvas's own document (rejoining, `sameDocument`) changes
   nothing.
5. **Boards and elements are keyed by id, with order in its own `Y.Array<string>`.**
   Not `Y.Array<Y.Map>`. Two peers seeding the same project into an empty room
   would otherwise merge into two of every board, and reordering (which has no
   move operation in this Yjs) would destroy a concurrently edited element.
6. **`position` is never synced.** It is derived; every client runs
   `calculateArtboardPositions` on what it receives.
7. **A data channel message over ~256KB fails.** Nothing large may enter the
   document: media stays in the `media` table and travels as a reference, and a
   peer missing the bytes fetches them from the project's cloud copy over the
   share link (`fetchMissingAssets`).

### Presence

Awareness carries `{user, selection, cursor}`. The overlay is drawn INSIDE each
`Artboard`, as a sibling of the `.artboard` node (which is what the exporter
rasterises, so a cursor can never reach an exported PNG), in artboard
coordinates, with everything that must stay a constant size divided by the
`screenScale` that component measures. The pointer is read off the board's own
`data-original-width` on `pointermove`, throttled twice: once in the canvas,
once in the session.

### What it does not do, and say so plainly

- **Nobody's server holds the live document.** If everybody closes the tab, each
  person keeps their own merged copy (y-indexeddb, plus the ordinary Dexie
  project), and the owner's cloud copy is whatever the auto saver last pushed.
- **A guest's new screenshot does not reach the others live.** The owner's
  does, because their auto save puts it in the cloud copy the others read from.
- **Undo is snapshot based.** Undoing while somebody else is editing reverts
  their concurrent change to the same properties too.
- **Text merges per property, not per character.** Two people in one text box at
  the same instant is last writer wins.
- **Revoking is "Reset the link".** It mints a new slug and a new key. Peers
  already connected stay connected until they leave.

### Testing it locally

No PocketBase needed. Run the relay with `POCKETBASE_URL` pointing at a stub
that answers `/api/openscreengen/collab/whoami`, run the dev server with
`NEXT_PUBLIC_COLLAB_URL=http://127.0.0.1:8722`, and drive **two separate browser
launches** (one profile is one browser: two tabs of the same profile sync over
BroadcastChannel and never exercise WebRTC at all).

---

## Detached panels and multi monitor placement

The right dock (Agent, Properties, History, Versions, Layers) can leave the
editor window and live on another display, and the editor can move itself to a
display you pick. On the desktop a detached panel is a real Tauri window; in a browser
it is a popup of the same document. Above the transport the two are the same
code.

Docked, the column is 320px and widens from its left edge (a three-dot grip on
the border, `role="separator"` with `aria-orientation="vertical"`) up to 720px,
and never past `100vw - 40rem`, so a width saved on a big screen cannot crush the
canvas on a small one. The width is `abs-right-dock-width`, a double-click puts
it back to 320px, and it is a CSS variable rather than an inline width so the
phone sheet's `max-lg:w-full` still wins. A detached window fills its own window.

**One rule holds the whole feature up: the editor window is the only writer.** A
panel window renders a snapshot it was sent and answers clicks with a named
intent; the editor replays that intent against the very same handler the docked
panel would have called. So `handleArtboardsUpdate` is still the only mutation
door, undo still records one entry per edit, and there is never a second thing
writing the project.

### Where things live

| Path | What |
| --- | --- |
| [url.ts](../src/lib/panels/url.ts) | Which window this document is. Dependency free, because `<Analytics />` and `<AdSense />` import it from the root layout |
| [boot.ts](../src/lib/panels/boot.ts) | Blocking `<head>` script marking a panel window before first paint, so the editor's Suspense skeleton never flashes in it |
| [protocol.ts](../src/lib/panels/protocol.ts) | `DockData`, `DockSnapshot`, the `DockIntent` and `PanelMessage` unions, and the projection that decides what may travel |
| [bus.ts](../src/lib/panels/bus.ts) | One interface, two drivers: Tauri events on the desktop, `BroadcastChannel` on the web |
| [useDockHost.ts](../src/lib/panels/useDockHost.ts) | The editor's half: publish, replay, track which panels are out |
| [useDockClient.ts](../src/lib/panels/useDockClient.ts) | The panel window's half: hello, render, send intents |
| [edits.ts](../src/lib/panels/edits.ts) | `DockEdits`: which of a panel window's own edits the snapshot on show holds |
| [windows.ts](../src/lib/panels/windows.ts) | Open, focus and close a panel window; remembered geometry |
| [monitors.ts](../src/lib/panels/monitors.ts) | The display list and putting a window on one |
| [useDetachedGeometry.ts](../src/lib/panels/useDetachedGeometry.ts) | A panel window writing down where it was dragged to |
| [RightDockPanels.tsx](../src/components/open-screenshot-generator/panels/RightDockPanels.tsx) | The panel stack. Rendered by the dock AND by the detached window |
| [DetachedPanelsWindow.tsx](../src/components/open-screenshot-generator/panels/DetachedPanelsWindow.tsx) | The panel window's root, chosen in [page.tsx](../src/app/page.tsx) on `?panel=` |
| [panels.rs](../src-tauri/src/panels.rs) | Restores the editor's geometry, and closes panel windows with it |
| [capabilities/panels.json](../src-tauri/capabilities/panels.json) | What a `panel-*` window is allowed to do |

### How a window gets opened

A panel window loads `/?panel=<group>&host=<busId>`, the same route as the
editor. A query string, not a route of its own: `output: 'export'` would give a
second route a second HTML entry point and Tauri's asset resolver and `next dev`
disagree about whether that is `/panel` or `/panel.html`. Not a fragment either,
because the layout rewrites the URL as `pathname + '?' + params` in several
places and a fragment would be gone within milliseconds.

`group` is `dock` (every panel) or one panel name. It becomes the Tauri
window label `panel-<group>`, which is what `capabilities/panels.json` matches
with its `panel-*` glob, and the popup name `osg-panel-<group>` on the web,
which is what makes a second click focus the window instead of opening another.

### What may travel

`toWireSnapshot` is the projection, and it is not an optimisation. Three things
in `DockData` are enormous in their editor form:

- `HistoryEntry.artboards` is a deep copy of the whole project, per row, up to
  fifty rows. Stripped: the panel renders a label and jumps by index.
- `activeArtboardDetails` carries every element and the whole locale override
  map. Stripped to the board itself: the form reads the name and the background.
- `screenshotSrc` / `imageSrc` / `customFrameSrc` / `videoSrc` / `posterSrc` can
  hold base64 on a project from before the issue #19 media work. Replaced with a
  short sentinel, not deleted, because the form reads them for truthiness only
  and deleting one would flip "Change Screenshot" back to "Upload Screenshot".

Media never travels. Elements reference it (`asset:<id>`, `mediaId`) and
IndexedDB is shared by every window on the origin, so a window that needs bytes
reads them itself. **Never put a `blob:` URL on the wire**: an object URL belongs
to the document that created it and resolves to nothing anywhere else.

### Physical pixels, always

Monitor positions and sizes are physical. A mixed DPI desk (a 4K display at 150%
next to a 1080p at 100%) has no shared logical origin, so a target computed in
logical units on one display lands somewhere else on the other. Store physical,
pass `PhysicalPosition` / `PhysicalSize` explicitly, and convert only when a
number is going into CSS. `moveWindowToMonitor` sets the position first and the
size second, because Windows fires a DPI change on the way over and resizes the
window itself.

### Traps

1. **The projection is the maintenance cost.** Any future PropertiesPanel
   feature that reads a field `toWireSnapshot` drops will work docked and fail
   silently detached. Add the field to the projection in the same commit.
2. **A Tauri `emit` comes back to the sender.** The JS `emit` command body is
   `app.emit`, which fans out to every webview including the emitting one. Every
   message carries `from` and readers drop their own, which is what makes one
   shared channel safe.
3. **A Tauri window close fires no unload event.** A panel window says goodbye
   from `onCloseRequested`, not from `pagehide`, on the desktop. Same split as
   the editor's final project save.
4. **Never publish a render.** An export swaps a converted board list onto the
   canvas and every value in `DockData` follows it, so `isExporting` holds the
   publisher until the real project is back.
5. **A panel window that outlived an editor reload has to be reclaimed.** The
   reloaded editor announces `host-up`, the panel re-says hello, and the `hello`
   arm puts its panels back into `detachedGroups`. Without that last step the
   dock would render Properties while the panel window is also rendering it.
6. **`ProjectVersionMeta.createdAt` is a real `Date`.** It arrives as a string
   and the panel calls `getTime()` on it, so `fromWireSnapshot` revives it.
   Version intents carry an id instead of a row for the same reason.
7. **HTML5 drag and drop does not cross windows.** A detached Layers panel
   cannot be dragged onto the App Preview timeline in the editor.
8. **Closing a panel window IS a reattach.** Its `bye` returns its panels to the
   dock, so the title bar's X and "Put back in the editor" do the same thing;
   anything else leaves the dock showing a rail for a window that is gone. The
   reclaim waits `RECLAIM_GRACE_MS` first, because a RELOAD of a panel window
   sends the same `bye` and then says `hello` again, and the `hello` cancels it.
   Nothing in a browser can tell a reload from a close inside `pagehide`, which
   is why this is a timer and not a flag.
9. **Keyboard shortcuts and the clipboard are per window.** The layout's keydown
   listeners never see a keystroke in a panel window, and `ClipboardContext` is
   plain state per document.
10. **Display placement on the web is Chromium only.** `getScreenDetails()` is
    permission prompted, so it is a menu item the user chooses ("Let this page
    see my other displays"), never something that happens in front of the detach
    click: one `await` between the click and `window.open` and the popup blocker
    takes the window.
11. **`setSize` is the CLIENT area, `outerSize` includes the frame.** Save and
    restore the same measure (outer position, inner size) or a window grows by
    the height of its own title bar every time it reopens.
12. **A panel window's own edit reaches its props one snapshot later.** Docked,
    an edit is in the props on the next render. Detached, the props keep the
    old values until the editor answers, so a control that shows them jumps
    back on release, and a second edit computed from them undoes the first.
    Every intent but a live preview carries a `seq`, and every snapshot
    carries `answered`, the last `seq` from each window whose result it holds;
    [edits.ts](../src/lib/panels/edits.ts) hands that to the panels as
    `DockEdits`. [StudioDeviceProperties](../src/components/open-screenshot-generator/StudioDeviceProperties.tsx)
    keeps its unanswered edits on top of the props and starts the next edit
    from them, so Mirror straight after a turn flips the turned angle. Do not
    wait for the props to match the edit instead: a change from somewhere else
    can land in the same snapshot, and then the matching value never arrives.

### Verifying it

Two harnesses, both under `.claude/skills/app-screenshots/scripts/`:

| Script | Covers |
| --- | --- |
| `verify-detach.js` | The web path against `npm run dev`: detach opens a popup, the popup renders from a pushed snapshot, selecting, deleting and a history jump in the popup all land in the editor, reattach puts the panels back |
| `verify-detach-desktop.js` | The desktop path. Needs the app running with the inspector port open: `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9333 npm run tauri:dev`. Covers a real Tauri window, the Tauri event bus, placement inside a display work area, remembered geometry, and that reopening does not resize the window |

Do NOT run `npm run build` while `next dev` is up: the production build writes
into the same `.next` and the dev server starts serving 500s until it is cleared.

What neither can answer, because this machine has one display:

- Moving a window between a 100% display and a 150% one. Detach, move, close,
  relaunch: the window must come back the same size on the same display.
- Unplugging a display with a panel on it. The panel must not come back
  invisible; `isOnSomeMonitor` should reject the saved rectangle and centre it.
- A slider drag in a detached properties form. If the value snaps backwards mid
  drag, the 90ms publish is beating the control.

## Project tabs

Several projects open in one window, in a strip above the toolbar. Layers and
whole artboards move between them, and a tab can leave for a window of its own,
on this display or another. Three layers, each built on the one before:

1. **Tabs in one window.** Switching keeps each project's undo history, zoom,
   scroll, active artboard, selection and language.
2. **Moving between tabs.** The canvas menu's Move to tab and Copy to tab, a
   layer dragged up onto a tab, and a layer held over a tab until it opens.
3. **Tabs across windows and displays.** Tear a tab off, open it on a display,
   move it to another editor window, or drag it back onto one. One window writes
   a project at a time.

Copy and paste work across all three (issue #47): the clipboard is one for the
whole app, and a paste lands the way Copy to tab does.

### Where things live

| Path | What |
| --- | --- |
| [tabModel.ts](../src/lib/tabs/tabModel.ts) | The list as pure functions: open (and replace a preview), close, move, cycle, the closed list |
| [parking.ts](../src/lib/tabs/parking.ts) | Where the inactive tabs' projects wait, and when they go to sleep |
| [historyStore.ts](../src/lib/tabs/historyStore.ts) | A tab's undo stack while the tab is out of memory: asleep, closed, or on its way to another window |
| [session.ts](../src/lib/tabs/session.ts) | The list in sessionStorage (this window) and localStorage (the next visit) |
| [summary.ts](../src/lib/tabs/summary.ts) | What a tab knows without its project: the colour chip, artboard count, size, languages |
| [useProjectTabs.ts](../src/lib/tabs/useProjectTabs.ts) | The hook the layout uses: list, restore, persistence, the sleep timer |
| [presence.ts](../src/lib/tabs/presence.ts) | Which editor windows are alive: before restoring last time's tabs, and to tell whether a stored undo stack still counts |
| [transfer.ts](../src/lib/tabs/transfer.ts) | Layers and artboards arriving in another project, rewritten in its base language |
| [elementCarry.ts](../src/lib/tabs/elementCarry.ts) | A canvas drag, as the tab strip sees it, and the strip's claim on its drop |
| [carrySession.ts](../src/lib/tabs/carrySession.ts) | Layers carried into a tab that opened under them |
| [projectLocks.ts](../src/lib/tabs/projectLocks.ts) | One writer per project across windows |
| [tabWindows.ts](../src/lib/tabs/tabWindows.ts) | Opening a window for a tab, and the bus between editor windows |
| [tabDrag.ts](../src/lib/tabs/tabDrag.ts) | A tab dragged onto another window: screen geometry, and which window it lands in |
| [elementClipboard.ts](../src/lib/elementClipboard.ts) | The layer clipboard every project, tab and window shares |
| [ProjectTabBar.tsx](../src/components/open-screenshot-generator/tabs/ProjectTabBar.tsx) | The strip: reorder, tear off, menus, shortcuts, the drop target |
| [TabHoverCard.tsx](../src/components/open-screenshot-generator/tabs/TabHoverCard.tsx) | The card a tab shows on hover |
| The tab block in the layout | Park, restore, close, background edits, the cross-window handlers |

### A switch

`putProjectOnCanvas` is the one place every open path passes, so it is where
the project leaving the canvas is parked: `parkOutgoingRef` moves its document,
undo stack, selection and "Before this session" snapshot into the parking lot
by reference, and records the tab's view (artboard, zoom, scroll, language) and
summary. Coming back, `restoreParkedRef` puts all of it back in one batch, with
no read. A tab that went to sleep is read instead: activating it sets
`activeProjectId`, the loader takes its lock, reads the row and its stored undo
stack together, and `applyTabViewRef` restores its view after the read.

The strip shows the picked tab as active on the next frame and defers the
switch past that paint (`afterNextPaint`), so a project full of 3D frames never
makes a click feel stuck. The canvas fades in over 160ms when the new project
lands. Scroll is restored in a layout effect once the canvas has laid out at
the restored zoom; earlier, the scroll extents are the previous project's.

Only one canvas exists, so one set of WebGL contexts, videos and DOM. The cost
of that is the rebuild when switching back to a project of 3D frames.

### Sleep and memory

A parked tab stays in memory, whole, for an hour after it was left
(`DEFAULT_PARKING_BUDGET.sleepAfterMs`). The hook sweeps once a minute and when
the window comes back into view. Sooner than that only when the lot passes its
budget, 256MB of snapshot bytes or twenty tabs, and then the tabs left longest
ago sleep first. A typical project's whole history is a few MB, so the tab count
comes first; the bytes are for projects still heavy with inline media. The
macOS webview killed the page at about 500MB of snapshots (issue #19), and the
lot plus the active tab's own 128MB (`HISTORY_MAX_BYTES`) stays under that.
Raise either one and lower the other, or test on a Mac first. Nothing is trimmed
from a tab that stays in memory: a stack cut short there would be undo lost for
good.

Sleep loses nothing. The project is in IndexedDB like any saved one, and
`onSleep` writes the tab's undo stack to `historyStore.ts` at the next idle
moment. Opening the tab reads both back. The active tab is not counted; it has
its own cap (`HISTORY_MAX_BYTES`). The hover card draws a tab's artboards live
with `StaticArtboard` and flat 3D frames instead of storing thumbnails.
`fetchRecentProjectMetas` reads two indexes in one transaction rather than the
rows, because it runs on every switch.

### Undo across sleep, close and windows

Rule 28 still holds: the undo stack belongs to one sitting, and a reload starts
it over. `historyStore.ts` only keeps a stack while its tab is out of memory
within a sitting, and writes it once, at the moment the tab leaves:

- **asleep**: `onSleep`, as above.
- **closed**: every way a tab closes goes through `keepUndoOfClosingTab` (its
  close button, the menu's Close Tab, Close other tabs, Close tabs to the
  right), before the canvas moves on, so Reopen closed tab brings undo back.
  The lock waits for the write. A tab with changes asks first (below).
- **moved to another window**: `letTabGo` writes it marked as a hand-over
  before it lets go of the lock (a sleeping tab's stored stack is just
  marked), and the receiving window reads it as it opens the project.

Nothing is written while a tab is in memory. A stack counts while the window
that wrote it is alive (`liveEditorWindowIds`, the presence locks) or when it
is a hand-over. A reload ends the window, so its stacks stop counting; the next
read of one deletes it, and a startup sweep deletes the rest. The window that
reads a stack takes it over (its own sitting, no longer a hand-over), so the
stack ends with that window: a tab moved into a window that then reloads starts
undo over there, whether or not the window it came from is still open.

A stack is one row per entry plus one row naming them in order, so writing the
same tab again (it woke, then slept again) writes only the new entries.
`resumeUndo` checks the stored top state against the document read; if the
project changed somewhere that kept no stack, the document goes on top as an
Open entry and undo steps back into the stored history. Entries come back under
new ids, because ids are a per-window counter. The hover card tells the two
kinds of sleeping tab apart: one that slept in this sitting keeps its undo, one
restored from last time (not opened since the app started) starts over.

### The session

sessionStorage keeps this window's list across a reload. localStorage keeps the
last list for a fresh visit, restored only when no other editor window is open
(`presence.ts`, a Web Lock per window). Only the active tab loads; the rest come
back asleep. A restored tab whose project was deleted elsewhere is dropped after
a key-only check. With tabs restored and nothing on the canvas, dismissing the
start dialog resumes the tab used last instead of creating a blank project.

A tab's view is taken as it is left, and a reload never leaves the active tab,
so the hook reads the active tab's view live (`readView`) every time it writes.
A zoom, a scroll or another artboard or language asks for a write
(`noteViewChange`), and the session is also written when the page is hidden and
on the desktop close request.

### Preview tabs

A template opened from the gallery (`handleSelectTemplate` without a name)
opens as a preview, drawn in italics: the next project opened from that tab
takes its place, so browsing templates leaves no trail of tabs. The first commit
(`scheduleProjectSave` calls `noteTabEdit`) keeps it. The + button always adds a
tab.

### Closing a tab with changes

Every close (the cross, middle click, Delete on a focused tab, the menu's Close
Tab, Close other tabs, Close tabs to the right, Ctrl+W) goes through
`confirmTabClose`, which asks first when one of the tabs has changes. Nothing is
lost either way: the project is saved, and Reopen closed tab brings the tab back
with its undo history. The question guards against a click on the wrong cross.

Changes means the project took a commit of any kind in this sitting: an edit,
a restored version, a template the agent applied, layers moved into it, a
change somebody else made in a live session. A project keeps the state it
opened in (`openedSnapshotRef`, the one its "Before this session" version is
written from) until its first commit, so the test is whether that is gone: on
the canvas, in `ParkedProject.openedSnapshot` for a parked tab, and for a tab
asleep in `sleptWithChangesRef`, filled in by `onSleep` because the rest is on
disk by then. It used to read the history rows' icons, which missed a restored
version and an applied template: both use the Open icon. A change from the room
goes through `noteVersionCheckpoint` like a local commit (`applyRemoteArtboards`
otherwise left the snapshot alone, and a tab that only others had edited closed
without asking), except when it is the document the canvas already shows
(`sameDocument`): rejoining a room this device was in before hands that back
the moment it opens. An undo back to the start still counts. The dialog's Don't ask again
writes the `confirmTabClose` preference (editorPreferences.ts), which the Tabs
section of Settings turns back on. A close that also takes the window out of a
live session asks only that.

Close other tabs and Close tabs to the right close the tabs the question was
about and no others (`closeTabsNow`): a tab that opened while it was up, moved
in from another window or opened by the agent, stays.

### Moving layers and artboards

`editTabInBackground` changes a project that is not on the canvas: a parked one
in place, a sleeping one after a read (with its stored undo stack) that parks
it. Either way the change goes on that project's undo stack, its row is
written, and the first edit writes its "Before this session" version.
`sendLayers` writes the target first and only then removes the layers from the
source, each side through `editProjectAnywhere`, so either can be the canvas.
The source is the project captured when the move began, never the canvas at the
moment the target's write lands: the user may have switched tabs in between, and
a duplicated project shares board and layer ids with its original
(`sendArtboardToTab` once removed the board from the wrong project this way).
The arrival is selected, on the artboard it landed on, when that tab opens.

A move holds the lock of both projects from its first read to its last write
(`withProjectsHeld`), and `editTabInBackground` gives up when its tab went away
during the read (closed, or moved to another window). Without that, another
window could open the target in the middle, read the row from before the move,
and save over what the move wrote with its next edit. Whatever lets a project
go waits for the moves under way (`projectWorkDone`): `letTabGo`, and a
`hand-over` asked for a project whose tab already closed.

An element holds its project's BASE language, and every other language is an
override on top, so the same override map means different things in projects
with different base languages. `rebaseLanguages` keeps every language looking as
it did. Each arriving element becomes what the source drew in the target's base
language, the face and size the canvas picked for that language included (a
base language picks none for itself). Each target language that had something of
its own for the element, the source's base among them, gets an override that
says where it differs from that: its own words and pictures, and every other
property it draws differently, pulled apart for it. A property a language never
set is stored as null, which `resolveElementForLocale` reads as unset, so it
draws the default rather than whatever the new base sets (German at 30%
opacity, English at none). A face or size the canvas picked from a base value
that did not change stays picked rather than frozen. A language with nothing of
its own for the element, or one the source never had, follows the target's
base, words and look, like any untranslated element. Projects with no languages
set up are left alone. Between projects with the same base language the overrides
carry over as they are, except that a face or size the canvas picked for a
language is pinned where the target's settings for that language would pick
another (`keptPicks`): one project may set Japanese in Arial while the other
lets the app pick. A mark saying a language's words are up to date
(`sourceHash`) crosses only where it still holds (`sourceMark`): words up to date
with the old base, or that were the old base, are up to date with the new base
when its words were up to date with the old one too, or are the same. Words that
were behind stay behind, so Update translations still finds them, and words up
to date with an old base that the new base was behind become behind. With no
mark on either, nothing gets one. A language that keeps a frame of another shape
than the new base's, an iPhone where the new base shows an iPad, keeps the
picture or recording it showed with what describes it (`keptMedia`), marked as a
copy of what it was made from: its `sourceHash` is the hash of the picture
itself, the way words shown untranslated are marked, so header and search art
ranks it with the base language's pictures, not as the language's own, also
after a copy back and there again. Where the new base shows the same picture or
recording a language showed from the old one, the language keeps all it showed
it with, its trim and its sound included, and goes on showing the base's. Where
the new base shows another, what describes it, a clip's size and length, is the
new base's, unless the language set something about the media itself, such as
the end of a trim or the volume: then it keeps the clip it trimmed or heard, in
a phone or a video layer of its own, with the whole trim and the sound it had,
never a trim of another clip (`SET_FOR_MEDIA`). The old base keeps all of its
media, the file a clip plays from included. The old base language's own
pictures and recordings get no such mark, even where the new base shows the
same one, so Rebuild picks its screens in the order it did when it was the
base. The screenshots an artboard has for other devices in Every device
(`deviceSets`) are rewritten in the new base the same way (`rebaseDeviceSets`):
each frame's main screenshot is the one the new base showed, the old base keeps
the one it showed as its own, and only the languages the target has keep theirs,
so a target with no languages keeps none. The base language, and a language the
project doesn't have, show the main one (`ownShot` in
[sets.ts](../src/lib/deviceSets/sets.ts)), so the preview and the export show
the same one in every language. The layers of an App Store header or search design keep the part each one
is in their ids, under a new seed (`copiedLayerIds` in
[designIds.ts](../src/lib/creative/designIds.ts)), here and when an artboard is
duplicated, so Rebuild design reads a copy the way it reads the original.

Three ways in:

- **The canvas menu**: Move to tab and Copy to tab for layers; on an artboard's
  empty space, Move artboard to tab and Copy artboard to tab. The list opens
  after the pointer rests on its row for a moment, a transparent strip bridges
  the gap between the menu and the list, and it stays open for 300ms after the
  pointer leaves its row, so a diagonal move to a lower item survives crossing
  the next row.
- **A drop on a tab**: DraggableElement reports a move drag through
  `moveElementCarry`; the strip highlights the tab under the pointer and claims
  the drop (`endElementCarry`), and the drag then commits nothing on its own
  board. Alt copies. A drop anywhere else on the strip puts the layers back.
- **Spring loading**: held over a tab for 900ms, the tab opens under the layers.
  `startCarrySession` copies them into a ghost, stops the original drag without
  a commit (`abandonElementCarry`), and carries the gesture on window capture
  listeners. Let go on an artboard places them at that point; on a tab, sends
  them there; on the tab they came from, or with Escape, nothing moves.

### Copy and paste between projects

Issue #47: copy layers in one project and paste them into another, in another
tab, a project opened later, or another window. `elementClipboard.ts` keeps one
clipboard for the whole app in localStorage (`abs-element-clipboard`) with a
copy in memory for the canvas menu's Paste. Another window's copy arrives by the
`storage` event, and the clipboard is read again on focus and at paste time, so
a webview that never raises the event still pastes the latest copy. A copy too
big for storage stays in the window that made it, and the older stored copy is
removed so no other window pastes that one instead.

What it holds is a transfer (`pickElements`), and `handlePasteElement` lands it
with `placeElements`, so a paste behaves like Copy to tab: fresh ids, groups
kept together (a layer copied without the rest of its group arrives as a layer
of its own), translations carried into the target's languages and rewritten in
its base language. A pasted copy of a header or search design's name is the
user's layer, stamped `copyOfName`, which every later copy of it carries, so
Rebuild design takes it for the name wherever it is moved and whatever it is
called. The keyboard pastes 20px down and right of the originals on
the artboard they came from (`offset`) and in the same place relative to the
edges of any other; the canvas menu centres the set on the point clicked (`at`).
Both are about where the layers are drawn in the language on screen
(`viewLocale`), which can give them a box of its own: centred on the base box,
a German layer with its own position landed 200px off the point. Copy from the
canvas menu takes the whole selection when the layer right-clicked is part of
it, so a group copies whole. Both handlers read the canvas through refs,
because the keyboard listener can be a few renders old. Media needs nothing (the
media table belongs to the device). Fonts do, for one reason: a language's text
is shrunk to fit its box by measuring it in its face (`resolveLocaleFontSize`),
and a layer rewritten in another base language keeps that measured size as its
own `fontSize`. Measured in a face the page does not have yet (a font imported
in another window after this one started, a webfont still loading, a built-in
family before its stylesheet arrives), it is the size the fallback fits at,
stored for good. So a paste, Move and Copy to tab, and Move and Copy artboard to
tab load every face the layers draw in first (`textFacesOf`, `whenFacesLoaded`
in [transferFonts.ts](../src/lib/tabs/transferFonts.ts)), and a paste whose
faces are all there already stays synchronous. The built-in families come in
one stylesheet that `preloadGoogleFonts` fetches after the page starts, and
until it is in, `document.fonts.check` calls their faces ready, since the page
has no face of theirs to load; so `whenBuiltInFacesDeclared` is waited for
first. A wait gives up after `FACE_WAIT_MS` (10 seconds): past that the network
is the trouble, and a paste that has not landed reads as one that did nothing.
A paste that waited is dropped if another document went onto the canvas
meanwhile. A move or copy picks its layers (or its artboard) again after each
wait, because they stay editable during it, and waits again while the faces
they need now are not in (`pickWithFacesIn`). It compares the faces, not the
layers: a language set to draw in a face of its own (`autoFont`, which an agent
can switch with `add_locales`) changes the faces and no layer. A set of faces
already waited for is not waited for twice, so a font that never comes costs
one wait. The move takes the layers out of their project only as they went
(`stillHolds`, `sameDocument` for an artboard). It once moved the layers as they
were when it was asked for, then deleted the edited ones from their project by
id. What is
only drawn is refitted later: every finished font load clears the measurement
cache and projects the view again (`fontLoads`), and every document that goes
onto the canvas registers the imported fonts it uses (`loadCustomFontFamilies`),
so a tab moved in from a window that imported one draws, and exports, in it.

### Windows and displays

A tab dragged well clear of the strip turns into a small window card; with more
than one display a map of them appears, and letting go on one opens the tab
there. Let go anywhere else opens a window at the pointer. The tab menu has
Move to new window, Open on display, Move to window (every other editor window,
found by a roll call on the bus, with the main window first and named Main
window), and on the web Find my other displays, which asks for the Window
Management permission.

A tab let go over another editor window moves there, which is how a tab moved
out comes back: a window's only tab can be dragged out for this, though it
never opens a new window. Only the window the drag started in sees the pointer.
As the drag starts it asks the others where they are (`tab-drag`, phase
`start`), and each answers with its place on the screen, or none while its page
is out of sight (`tab-drag-window`). From then on the dragging window works out
the target itself (`pickDropWindow`: the window under the pointer that had
focus last, none while the pointer is over the window it came from), once a
frame, and names it on the bus (`over`) so that window, and only that one,
shows a full-window overlay. Where the tab lands is decided again from the
release position (`handleTabTearEnd`), never from the last frame: a pointer
that left the highlighted window and let go at once landed there anyway. The
web measures in CSS pixels (`screenX` against `window.screenX`, `outerWidth`,
`outerHeight`) and decides inside the release, because that is the only moment
a browser opens a new window; the desktop asks Tauri for `cursorPosition` and
compares physical pixels with `outerPosition` and `outerSize`. Where the tab
lands in the other strip is not chosen: it goes last, as Move to window does.

A tab can leave while its project is still being read (it was just clicked and
was asleep). `letTabGo` stops that open (`stopOpening`) and waits for it before
it lets go of the lock. Every open that awaits anything before the project is on
the canvas registers through `beginOpen`: the loader, `loadProjectFromData`
(which writes the row first), and an open from the account or the cloud from
the moment `beforeWrite` claims the project. Left to the effect cleanup, the
read could finish first and put the project back on this canvas after the
other window took it, and both windows would save it. In that case the canvas
still holds the project before it, which stays, undo history and all, when its
tab is the next one (`loadedProjectIdRef` is cleared only when the leaving
project is the one on the canvas).

An open from the account or the cloud claims the project once the download is
in, then spends most of its time writing the project's pictures and fonts, and
only then its row, so it registers as `importing`: stopped before the row, it
lets the tab go at once instead of after the pictures and fonts, and its row
write goes through `write` (`importBundle`'s
`guardRowWrite`), which refuses from then on with `OpenStoppedError`. The toast
says the project did not open here, or, when the row went in before the stop,
that it opened in the other window. It once registered only when it reached
`loadProjectFromData`, with the row already written: a move during the media
wrote the account's copy over the project the other window had just opened.
Closing a tab stops only that tab's own read (`stopOpening(id, 'closed')`): an
open somebody asked for goes on and opens a tab again. The lock itself stays
held until the project and its undo stack are written, so from the moment
`letTabGo` starts, the project is marked as handed over (`startHandOver` in
`projectLocks.ts`): `holdProjectLock` turns down anything here that asks for
it, as another window's lock would, and `projectOpenElsewhere` says it is
elsewhere. Without that, opening it again from Recent projects while the undo
stack was still being written found the lock held here and opened it, and once
the lock went, both windows had the project and each saved over the other. And `loadProjectFromData`
writes the address bar in the same step that puts the project on the canvas,
before its last read (Recent projects): written after it, a tab that left for
another window during that read left this window showing the next tab under
the moved project's address, which a reload then opened.

The new window loads `/?projectId=<id>&tabwindow=<key>`: a desktop Tauri window
labelled `editor-<key>` (covered by `capabilities/default.json`), or a browser
popup. On the web the popup has to open inside the gesture, so it opens at once
while `letTabGo` takes the project off the canvas, writes it and its undo stack,
and only then lets go of the lock. The new window's first open waits up to
`HAND_OVER_WAIT_MS` for that lock instead of calling the project taken, and so
do Move to window and Move it here.

`projectLocks.ts` holds a Web Lock per open project, and the lock is taken
before a project is opened or written, on every path: the loader (tabs, Recent
projects, a reload), `loadProjectFromData` (templates, imports, the account,
the cloud, a live session, the MCP tools, the headless bridge), and
`importBundle`'s `beforeWrite`, which the account and cloud opens use because
they write the local row before they open it. A project held elsewhere gets the
"This project is open in another window" dialog (from a click) or a
`ProjectOpenElsewhereError` (from a tool): Move it here sends `hand-over` on the
bus and opens it once the other window answers, Show that window (desktop)
brings that window forward. A window only writes a tab's undo stack while it
holds that project's lock (`mayWriteProject`).

A lock is let go of once nothing in the window has the project
(`letGoIfUnused`): no tab, not on the canvas, nothing pinning it. One of those
moments is the canvas moving off a project whose tab closed while the next one
was read (`putProjectOnCanvas`, after that project's last write). Without it the
window kept the closed project's lock until the strip next changed, and another
window was told the project was open here.

### Traps

1. **A popup starts with a copy of its opener's sessionStorage.** A window a tab
   moved into keys its session with its `tabwindow` key, or it would reopen
   every tab of the window it came from.
2. **The popup blocker.** On the web `openTabWindow` must run inside the release
   or the click, before any `await`. A drag held past the browser's activation
   window (about five seconds in Chromium) can still be blocked; the tab comes
   back and a toast says so.
3. **Tauri's untargeted `listen()` hears everything.** An event emitted to
   `main` reaches every window's global listener. The MCP bridge and the agents
   are safe because Rust refuses their nonce outside `main`; anything new that
   must run once needs the same kind of check, not just a label test in JS.
4. **A press on an unselected layer only selects it.** A drag starts from a
   selected layer, which matters for anything driving the canvas headlessly.
5. **Puppeteer's clipped screenshots emulate a resize**, and the canvas menu
   closes on resize. Pass `captureBeyondViewport: false` when shooting a menu.
6. **Detached panels belong to `main`.** A panel window adopts any host that
   says `host-up`, and on the web a host closing closes every panel window. A
   window a tab moved into therefore runs `useDockHost` with `enabled: false`:
   it never joins the panel bus, and detaching from it says so instead.
7. **Ctrl+W is the menu's.** A native accelerator never reaches the page, so the
   tab items live in `settings.rs` and are sent to the focused editor window. A
   window a tab moved into has no menu bar on Windows and Linux and reads those
   keys in the page.
8. **Anything awaited during a move can outlive the canvas it started on.**
   Capture the project ids before the first `await` and write through
   `editProjectAnywhere`, never through `artboardsRef` and
   `handleArtboardsUpdate` after it.
9. **A write to another project that reads first spans awaits, and only the
   lock keeps another window out in between.** Run it inside
   `withProjectsHeld`. To stop one in the middle in a test, take
   `holdProjects` (tests/e2e/fixtures/db.ts) before the click: IndexedDB queues
   every later transaction on the store behind it, from every window.
10. **An override cannot say "unset" with undefined.** A detached key whose value
    is undefined shows the base value. Null is unset: the element draws that
    property's default in that language.
11. **Headless windows all sit in one corner.** Every Playwright page reports
    `screenX` 0, so a test of a tab dragged onto another window moves the target
    window by redefining its `screenX` first, and drives the drag from the
    other page with coordinates past its own edge (pointer capture keeps
    delivering them).
12. **An open dialog hides the rest of the page from `getByRole`.** Radix marks
    everything outside an alert dialog `aria-hidden`, so a test looking for a tab
    while the close question is up finds none; use `[data-tab-id]`.
13. **The parallel e2e workers starve on a loaded machine.** A page that sits
    for half a minute between its first and second batch of scripts is the
    browser waiting for CPU, not the app hanging. Rerun with `--workers=1`
    before chasing it.

### Verifying it

[project-tabs.spec.ts](../tests/e2e/specs/project-tabs.spec.ts) covers the strip,
undo across switches, a parked tab returning with the project store held, the
session across a reload (the zoom included), a tab that sleeps after an hour
(Playwright's fake clock) and wakes with undo, a closed tab reopening with undo,
tabs closed together (from the canvas and from the parking lot) reopening with
undo, preview tabs, all three ways of moving layers, an artboard moved while the
canvas changes tabs, the Move to tab list under a diagonal pointer path, layers
moving between base languages with their translations and their look, an
artboard copy, a tab moved to a popup with its undo and starting over when the
popup reloads, an open refused through the shared loader, detached panels
staying with the main window, a move into a tab that closes on the way while
another window asks for the project, a closed tab's project opening in another
window, the one-writer dialog, the question before an edited tab closes (Cancel,
Don't ask again, a restored version as the only change, a tab arriving while it
is asked), a group with its German pasted into another tab, a paste centred on
a point in German, a paste in a second window, a paste into another base
language measured in a font another window imported and in a built-in font whose
stylesheet came late, a layer and an artboard edited while their move waited for
a font, a copy waiting for the face a language was set to draw in meanwhile (the
headless bridge's `add_locales`), a moved tab going back by
its menu and by a drag onto the main window, a release past that window landing
nowhere, a tab moved while it was being read staying out of this window, an
open from the account (GitHub gists answered by the test) that stops when its
tab moves away during the media, and the address bar after a template's tab
moved away as it opened, and a project opened again while its tab moved to
another window (the undo stack store held). A change from a live session has no automated test:
the room needs a signalling server and two signed-in browsers (see Live
collaboration).
[elementClipboard.test.ts](../tests/unit/elementClipboard.test.ts) covers the
clipboard across windows (the storage event, a fresh read without it, a copy too
big to store, an older copy, anything else in storage) and
[tabDrag.test.ts](../tests/unit/tabDrag.test.ts) which window a dragged tab
lands in.
[projectTabs.test.ts](../tests/unit/projectTabs.test.ts) covers the list model,
the sleep rules, the undo store (incremental writes, live and dead windows,
hand-overs, a stack taken over by the window that reads it, pruning), the
session parser, the summary, the transfers (every language drawing as it did
across base languages, a null override as unset, a move taking out only layers
that did not change, layers picked again until the faces they need are in), and
a project on its way to another window turned down until it has gone.

Not covered by either: a real Tauri window (the desktop project mocks the IPC
and cannot create one), so the desktop half of a tab dragged onto another window
(`cursorPosition` and physical window bounds) is untested; dragging a tab onto
another display on a machine that has two; and the native menu's accelerators.
## Direct-to-store upload (desktop only)

Hands rendered artboards to App Store Connect and Google Play with the user's own developer
credentials. No server of ours is involved, matching the account layer's stance. User-facing setup
guide: [docs/STORE-UPLOAD.md](../docs/STORE-UPLOAD.md).

### Where things live

| Path | What |
| --- | --- |
| [src/lib/publish/types.ts](../src/lib/publish/types.ts) | `StoreId`, credential shapes, `PublishImage`, `PublishProgress`, `StoreAuthError` / `StoreRejectedError` |
| [jwt.ts](../src/lib/publish/jwt.ts) | ES256 (Apple) and RS256 (Google) JWT signing over WebCrypto, one PKCS#8 PEM parser for both |
| [md5.ts](../src/lib/publish/md5.ts) | RFC 1321 MD5. Apple's commit needs one and WebCrypto does not implement it |
| [storeTargets.ts](../src/lib/publish/storeTargets.ts) | `APPLE_DISPLAY_TARGETS` (size -> ScreenshotDisplayType), `APPLE_DISPLAYS_AWAITING_UPLOAD` (sizes Apple lists with no display type yet), `PLAY_IMAGE_TARGETS`, `validatePlayImage` |
| [appStoreConnect.ts](../src/lib/publish/appStoreConnect.ts) | app/version/localization listing, set creation, reserve + chunk PUT + commit, delivery polling |
| [googlePlay.ts](../src/lib/publish/googlePlay.ts) | service-account token, edit lifecycle, image upload, validate/commit |
| [credentials.ts](../src/lib/publish/credentials.ts) | localStorage store + `useStoreCredentials()`, key `open-screenshot-generator.store-credentials` |
| [PublishDialog.tsx](../src/components/open-screenshot-generator/publish/PublishDialog.tsx) | the whole UI; [StoreCredentialsForms.tsx](../src/components/open-screenshot-generator/publish/StoreCredentialsForms.tsx) holds the two key forms |
| `handlePublishCapture` in the layout | renders the chosen boards to bytes, with the same in-memory format conversion as the export |

There is deliberately **no provider abstraction** (unlike `CLOUD_PROVIDERS` in the account layer):
Apple needs app + version + locale + a per-size set, Play needs package + language + one slot, and
forcing a common interface over that only hides the difference.

### Apple's asset upload, which is not guessable

1. `POST /v1/appScreenshots` with `fileSize` + `fileName` **reserves** the asset and returns
   `uploadOperations`: chunk instructions, each with its own `method`, `url`, `offset`, `length`,
   `requestHeaders`.
2. Each chunk is PUT to **Apple's URL, not the API host**, with the operation's headers and **no
   Authorization header** (those URLs are pre-signed). This is why `capabilities/default.json`
   needs `*.apple.com`, not just `api.appstoreconnect.apple.com`.
3. `PATCH /v1/appScreenshots/{id}` with `uploaded: true` and `sourceFileChecksum` (MD5 hex of the
   exact bytes) is what makes the upload count.
4. Apple then processes the asset **asynchronously**. Every call above returns 2xx for a wrong-sized
   image; it fails minutes later as `assetDeliveryState.state = FAILED`. `waitForDelivery` polls for
   this and turns it into warnings, which is the only reason the dialog can be trusted when it says
   the upload worked.

Screenshots hang off a set scoped to (version localization, display type), so a mixed project is
grouped by resolved display type and each group gets its own set, created if absent. Order inside a
set is not implied by upload order, so it is stated with a `PATCH .../relationships/appScreenshots`;
that failing is cosmetic and downgrades to a warning.

### Play's edit transaction

`POST .../edits` opens a staged transaction, images are uploaded into
`listings/{language}/{imageType}` at the `/upload/` base with `uploadType=media`, then `:validate`
and `:commit`. Nothing is public until the commit and a thrown error discards the edit, so a failed
run cannot leave a half-updated listing. Some accounts refuse automatic review submission and say so
in the commit error; the client retries with `changesNotSentForReview=true` and reports that it did.

### Traps

- **Desktop only, and not as a product decision.** `api.appstoreconnect.apple.com` sends no CORS
  headers, so a browser tab cannot call it at all. Everything goes through `bridgeFetch()` from
  [account/transport.ts](../src/lib/account/transport.ts), whose Tauri branch is `tauri-plugin-http`.
  `isStorePublishingAvailable()` is `isTauri()`, and the dialog explains itself on the web build.
- **`fields[]` on appStoreVersions is a trap.** Apple renamed `appStoreState` to `appVersionState`;
  asking for a field the account's API version does not know is a 400. The client requests no
  `fields[]` there and reads whichever attribute comes back.
- **`EDITABLE_VERSION_STATES` is narrower than fastlane's edit-version filter on purpose.** Fastlane
  includes `WAITING_FOR_REVIEW` because it answers "which version am I working on"; screenshots are
  frozen the moment a version is submitted, so writing to one comes back 409. Non-editable versions
  are listed but disabled, nothing is preselected (a `?? list[0]` fallback would arm Upload against a
  frozen version), and the dialog explains that the version has to leave review first. Play has no
  equivalent lock: its listing is one live document and the change queues for review.
- **A 401 and a 403 from Apple are indistinguishable in practice** (bad key vs a key without the App
  Manager role), so one message covers both. Do not "improve" it into a guess.
- **Play 403 is almost always setup, not code**: the service account was never invited in Play
  Console, or the Android Developer API is not enabled. Play 404 means a package typo or an app that
  has never been published, since Play refuses API edits before the first release.
- **Play's size rule blocks the iPhone canvas.** Every side 320 to 3840 px, long side at most twice
  the short side, 8 MB max. 1206x2622 is 2.17:1 and Play rejects it, so the dialog flags the board
  and the Size dropdown converts to 1080x1920. That rule is Google's, verified in their docs, not a
  guess to relax.
- **Credentials are localStorage, unencrypted**, like the AI keys and the account session. The key is
  new, so unlike the three keys in `legacyStorage.ts` it needs no `readWithLegacyFallback`. The
  dialog copy says where the keys live without using the word "unencrypted"; that detail stays in
  [docs/STORE-UPLOAD.md](../docs/STORE-UPLOAD.md).
- **The key file is read with a plain `<input type="file">`, never the fs plugin.** `readTextFile` is
  gated by `fs:allow-read-text-file`, which the capability does NOT grant (it has
  `fs:allow-read-file`, a *different* permission), and the denial surfaces as a file-read error, so
  it reads like a broken picker. A file input needs no permission, no Rust rebuild to change, and
  behaves the same in the browser. The screenshot uploader already works this way. Rule 13 in
  [AGENTS.md](AGENTS.md) in its purest form: this cost a real bug report.
- **The capture goes through the layout, not the dialog**, because only the layout can reach the
  live canvas DOM and swap converted boards in. `handlePublishCapture` uses a raw `setArtboards`
  and restores in a `finally`, exactly like `handleConfirmExport`, so history and the saved project
  stay clean.

---

## House rules: build, verify, UI conventions

### Repo layout at a glance

| Path | What lives there |
| --- | --- |
| [src/](../src/) | The Next.js 15 editor. One route ([src/app/page.tsx](../src/app/page.tsx)) mounting [src/components/open-screenshot-generator/](../src/components/open-screenshot-generator/). Also `src/lib/`, `src/services/`, `src/types/`, `src/hooks/`, `src/contexts/`, [src/database.ts](../src/database.ts) (Dexie) |
| [src/ai/](../src/ai/) | Genkit scaffolding only, no flows wired up. The real AI agent is [src/lib/ai/](../src/lib/ai/) and runs client side. Do not add agent code here |
| [public/](../public/) | Templates in [public/data/projects/](../public/data/projects/), generated [public/data/ai/catalog.txt](../public/data/ai/catalog.txt), element art in `public/elements/`, `public/CNAME` (editor.openscrgen.app) |
| [src-tauri/](../src-tauri/) | Rust desktop shell. `tauri.conf.json` `beforeDevCommand` runs `npm run build:assistant-agent && npm run dev`, `beforeBuildCommand` runs `npm run build:assistant-agent && npm run build`, `frontendDist` is `../out` |
| [extension/](../extension/) | MV3 companion extension, esbuild bundled to `extension/dist` (gitignored). Excluded from root `tsconfig.json` |
| [website/](../website/) | Static marketing site for openscrgen.app. No build step, no deps, Vercel root dir `website` |
| [promo/](../promo/) | Remotion promo videos. Separate `package.json` and `node_modules`, run `npm install` inside `promo/` |
| [workers/github-oauth/](../workers/github-oauth/) | Cloudflare Worker doing the GitHub OAuth token exchange for the web build |
| [claude-openai-endpoint/](../claude-openai-endpoint/) | Dev only. Serves an OpenAI-compatible API on 127.0.0.1 from the Claude subscription logged in on this machine, so the AI agent can be driven with no API key |
| [scripts/](../scripts/) | [gen-ai-catalog.mjs](../scripts/gen-ai-catalog.mjs), [set-version.mjs](../scripts/set-version.mjs) |
| `out/` | `next build` static export output (gitignored) |

### Command table

| Command | Effect | Run after |
| --- | --- | --- |
| `npm run dev` | `next dev --turbopack -p 9002`. Always port 9002, Tauri's `devUrl` hardcodes it | any editor change |
| `npm run typecheck` | `tsc --noEmit` | every TS/TSX change, this is the real safety net |
| `npm run test:unit` | [scripts/test-unit.mjs](../scripts/test-unit.mjs): esbuild bundles each `tests/unit/*.test.ts`, then `node --test` runs them. `-- <name>` runs only the matching files | a change to a pure module those tests cover (`src/lib/claudeCode/`, `clipText`, the screenshot checks in `desktopMcpServer.ts`) or to `src-tauri/claude-agent/` |
| `npm run build` | `node scripts/gen-ai-catalog.mjs && next build` into `out/` | before a Tauri build or a Pages deploy |
| `npm run gen:ai-catalog` | Regenerates `public/data/ai/catalog.txt` | after adding/editing anything in `public/data/projects/`, `src/lib/templateCategories.ts`, or the serializers in `src/lib/ai/hostedCatalog.ts` |
| `npm run gen:template-embeddings` | Regenerates `public/data/ai/template-embeddings.json`, one vector per template for Quick start's matching model. Needs Chrome with WebGPU | after adding a template or changing its name, description or category; until then matching with the model is off for every design and `templateSemantics.test.ts` fails |
| `npm run build:extension` | esbuild bundles an explicit list of entry points under `extension/src/` (background, bridge, and each adapter) to `extension/dist`. A new adapter file must be added to the script in `package.json` or it is never bundled | after editing `extension/src/` |
| `npm run build:assistant-agent` | esbuild bundles [src/lib/ai/webAssistantAgent.ts](../src/lib/ai/webAssistantAgent.ts) to `src-tauri/assistant/agent.js` | after editing `webAssistantAgent.ts`, `webAdapters.ts`, or `webDriverCore.ts` |
| `npm run tauri:dev` / `npm run tauri:build` | assistant-agent bundle, then `tauri dev` / `tauri build` | desktop shell work |
| `npm start` | **Not a production server.** It just re-runs `npm run dev`. There is no production server at all: `output: 'export'` makes `next start` refuse to run ("next start" does not work with "output: export" configuration). To serve a real build, `npm run build` then serve `out/` statically, e.g. `npx serve@latest out` | never, basically |

### Verification traps

- **`npm run typecheck` has pre-existing failures. Do not chase them.** Known bad files: [promo/src/scenes/McpZoomScene.tsx](../promo/src/scenes/McpZoomScene.tsx), [promo/src/scenes/McpZoomSceneMobile.tsx](../promo/src/scenes/McpZoomSceneMobile.tsx), [promo/src/steps/Focus.tsx](../promo/src/steps/Focus.tsx) (duplicate `csstype` between root and `promo/node_modules`, since root `tsconfig.json` excludes only `node_modules` and `extension`, so `promo/src` gets type checked against the wrong React types), and [src/lib/fontLanguageMatcher.ts](../src/lib/fontLanguageMatcher.ts) line 1 (`GoogleFont` is not exported by [src/services/fontService.ts](../src/services/fontService.ts)). Diff the error list against this set, only new entries are yours.
- **`npm run lint` does not work out of the box.** There is no ESLint config and `eslint` is not in `node_modules`, so `next lint` drops into an interactive "How would you like to configure ESLint?" prompt and hangs a non-interactive agent. [CONTRIBUTING.md](../CONTRIBUTING.md) still lists it in the PR checklist, which is stale. Do not run it unattended, and do not "fix" it by accepting the prompt.
- [next.config.ts](../next.config.ts) sets `typescript.ignoreBuildErrors: true` and `eslint.ignoreDuringBuilds: true`. A green `npm run build` proves nothing about types.
- Verification is `typecheck`, the Playwright suite (`npm run test:e2e`, rule 8 in [AGENTS.md](AGENTS.md)), the node tests for pure modules (`npm run test:unit`), and clicking through the flow in the running app (the `app-screenshots` skill drives it headlessly).
- [scripts/gen-ai-catalog.mjs](../scripts/gen-ai-catalog.mjs) must stay in lockstep with [src/services/projectService.ts](../src/services/projectService.ts): both walk `TEMPLATE_CATEGORIES` in the same order with the same filename-derived ids and fallbacks, and the client rebuilds the catalog in the browser to check the expected `VERIFICATION-TOKEN`. Any drift makes the app silently fall back to inline prompts rather than fail loudly.

### UI conventions

- shadcn/ui on Radix, config in [components.json](../components.json): style `default`, base color `neutral`, CSS variables on, alias `@/components/ui`, icon library `lucide`. The 33 files in [src/components/ui/](../src/components/ui/) (`accordion`, `alert-dialog`, `button`, `dialog`, `menubar`, `scroll-area`, `select`, `sidebar`, `tabs`, `toast`, `tooltip`, and so on) are generated primitives: prefer composing them over editing them, and never hand-write a new primitive that shadcn already ships.
- Icons: `lucide-react` only (38 files import it). No other icon package is installed.
- Class merging goes through `cn()` in [src/lib/utils.ts](../src/lib/utils.ts) (`twMerge(clsx(...))`).
- **Use the semantic tokens, not raw colors.** Defined in [src/app/globals.css](../src/app/globals.css) and mapped in [tailwind.config.ts](../tailwind.config.ts): `background`, `foreground`, `card`, `popover`, `primary` (slate blue `#5F9EA0`), `secondary`, `muted`, `accent` (warm gold `#D4AF37`), `destructive`, `border`, `input`, `ring`, `chart-1..5`, and the `sidebar-*` family. Radii come from `--radius: 0.5rem` via `rounded-lg/md/sm`. Palette rationale is [docs/blueprint.md](../docs/blueprint.md).
- **Dark mode is configured but never activated.** `darkMode: ["class"]` and a full `.dark` block exist, but nothing in `src/` ever adds `dark` to `<html>`, and there is no theme provider. Only 11 `dark:` variants exist in the codebase. Treat the app as light only unless you are deliberately building the toggle.
- Tailwind `content` globs include `./src/lib/**` on purpose: catalog data such as `templateCategories.ts` ships literal class strings (`gridClassName`) that would otherwise be purged. New directories that ship class strings need their own glob entry.
- [src/components/toolbar/ExportButton.jsx](../src/components/toolbar/ExportButton.jsx) is a 0-byte dead stub. Do not import it.

### globals.css bites back

[src/app/globals.css](../src/app/globals.css) applies Tailwind to bare element selectors, so these are global and unavoidable without an explicit override:

- `input { @apply p-2 rounded-md }`, `textarea { @apply p-2 rounded-md font-mono }`, `select { @apply p-2 rounded-md }`. Compact inputs need explicit padding resets, which is why `input[type="text"].h-7 { padding-top: 0; padding-bottom: 0 }` exists.
- `a { @apply text-primary no-underline }`, `table`/`thead`/`tbody tr:nth-child(even)` get colors and zebra stripes, `pre` gets `bg-gray-900`.
- `::-webkit-scrollbar { display: none }` hides every scrollbar app wide. To get a visible one back, add the `show-scrollbar` class (defined below that rule in the same file) to the scroll container.

### Known framework quirks that have already broken this repo

- **Radix `ScrollArea` under a `flex-1` or `max-h` parent silently stops scrolling.** Its viewport `h-full` cannot resolve against a max-height-capped ancestor. Use a native `<div className="min-h-0 flex-1 overflow-y-auto">` instead. See [LayersPanel.tsx](../src/components/open-screenshot-generator/LayersPanel.tsx) line 142 and [CanvasSizeDialog.tsx](../src/components/open-screenshot-generator/CanvasSizeDialog.tsx) line 165 for the in-repo precedent.
- **Never put a bare `flex` on Radix `TabsContent`.** Inactive panels stay mounted with the `hidden` attribute, and `display:flex` outranks `[hidden]{display:none}`, so every ghost panel leaks its margins as dead space. Use `className="... flex-col data-[state=active]:flex"`, as in [OpenScreenshotGeneratorLayout.tsx](../src/components/open-screenshot-generator/OpenScreenshotGeneratorLayout.tsx) line 2358.
- **Inactive tab panels are mounted, not unmounted.** Any DOM query, screenshot harness, or `querySelector` must scope itself to the active panel, or it will act on a hidden duplicate.
- **The Next app router drops inline `<script>` from the root layout during static export.** [src/app/layout.tsx](../src/app/layout.tsx) carries none. When you need pre-hydration script (an anti-flash gate, say), render it from a client component next to the markup it guards, with `dangerouslySetInnerHTML`.
- **HTML5 drag and drop never fires for a finger**, and a coarse pointer sends no `mousedown` or `mouseover` either. The canvas is driven by pointer events throughout, palette tiles carry a second long-press drag path ([use-touch-drag.tsx](../src/hooks/use-touch-drag.tsx)), and hover-only affordances are revealed by `data-touch-reveal`. See rules 19 to 22 in [AGENTS.md](AGENTS.md).
- **`next/image` and `<img>` do not apply `basePath` to a string `src`.** Keep stored paths canonical and wrap at render time with `withBasePath()` from [src/lib/basePath.ts](../src/lib/basePath.ts), or every `/elements/...` asset 404s on a sub-path deploy.
- **Anchor downloads do not work in WKWebView on macOS.** Every "save a file" path must go through `saveBlobToDisk()` / `saveDataUrlToDisk()` in [src/lib/desktop.ts](../src/lib/desktop.ts).

### Copy rules for user-visible strings

- **No em dashes and no en dashes anywhere a user can read them**: UI strings, README prose, website copy, commit-visible docs. The maintainer treats them as AI slop. Use a comma, a period, a colon, or the word "to". Codified in [CONTRIBUTING.md](../CONTRIBUTING.md) and [website/README.md](../website/README.md).
- No trailing period on short UI copy: headings, list items, buttons, and the last line of a marketing block. Sentences inside a multi-sentence paragraph keep theirs.
- `website/` additionally bans hyphenated compounds inside sentences ("store ready", not the hyphenated form). Hyphens in URLs, filenames, and code are fine.

### Analytics

- GA4, one property `G-8LQTR1SPDK` (the default, overridable with `NEXT_PUBLIC_GA_ID`) shared with the marketing site and split by hostname. Loader: [src/components/Analytics.tsx](../src/components/Analytics.tsx). Events: [src/lib/analytics.ts](../src/lib/analytics.ts).
- The gate is duplicated in both files and both copies must agree: skip when `__TAURI_INTERNALS__` is in `window` (desktop) and when hostname is `localhost`, `127.0.0.1`, or empty (dev). `Analytics.tsx` decides after mount so the static export does not hydrate-mismatch.
- Only coarse signals ship, via `track()` and the named wrappers `trackTemplateSelected`, `trackDeviceFormatSelected`, `trackExportPng`, `trackExportVideo`, `trackExportJson`. **Never send project content, screenshots, file names, text the user typed, API keys, or anything loaded from disk.** The product promise is that designs never leave the machine. `track()` no-ops silently when disabled, so call sites need no guard.

### Releasing

Version lives in four files and [scripts/set-version.mjs](../scripts/set-version.mjs) is the only sanctioned way to change it: `node scripts/set-version.mjs <major|minor|patch|X.Y.Z> [--dry-run]` reads the current version from `src-tauri/tauri.conf.json` and rewrites `package.json`, `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml`, and the `open-screenshot-generator` entry in `src-tauri/Cargo.lock`, each by anchored single-line regex (never JSON reserialize, that reflows `tauri.conf.json`). It refuses to downgrade. Do not bump by hand. Releases are started manually from the "Release desktop app (Tauri)" workflow ([.github/workflows/desktop.yml](../.github/workflows/desktop.yml)), which does the bump, commit, tag, and publish. `NEXT_PUBLIC_BASE_PATH` must stay unset there and in [.github/workflows/deploy.yml](../.github/workflows/deploy.yml), since both targets serve from a root.

---

## Build, deploy and satellite projects

### Deploys

- **Web.** [.github/workflows/deploy.yml](../.github/workflows/deploy.yml) builds on every push to `main` and publishes `out/` to GitHub Pages at `editor.openscrgen.app` via [public/CNAME](../public/CNAME). `NEXT_PUBLIC_BASE_PATH` stays unset there on purpose (the custom domain serves from a root); it exists only for the `dotnetdreamer.github.io/open-screenshot-generator` sub-path deploy.
- **Desktop.** [.github/workflows/desktop.yml](../.github/workflows/desktop.yml) is `workflow_dispatch` only, never on push or tag. It does the version bump, commit, tag and publish itself.
- Every `NEXT_PUBLIC_*` value comes from repo **variables**, not secrets, and each workflow lists them separately. Adding a new public env var means editing **both** `deploy.yml` and `desktop.yml`, or it silently ships as an empty string in one of the two targets.
- The dev port **9002 is hard-coded** in more than one place: Tauri's `devUrl`, the companion extension's content-script matches, and the puppeteer harness scripts. Do not move it.

### Satellite toolchains

A root `npm install` only covers the Next app. Six sibling projects live in this repo with their own `package.json` and `node_modules`, and none are built, linted or CI-checked by the root scripts:

| Path | Toolchain | Notes |
| --- | --- | --- |
| [promo/](../promo/) | Remotion promo videos | `render`, `render:fast`, `render:mobile`, `render:ai`, `render:steps`, `gen:music`. **Not** excluded from the root tsconfig, so its type errors surface in root `npm run typecheck` |
| [website/](../website/) | Marketing site for openscrgen.app | Plain static HTML/CSS/JS, no build step, Vercel with [website/vercel.json](../website/vercel.json). Independent of the editor's Pages deploy |
| [workers/github-oauth/](../workers/github-oauth/) | Cloudflare Worker | Deployed by hand: `wrangler deploy` plus `wrangler secret put GITHUB_CLIENT_SECRET`. Wired in through `NEXT_PUBLIC_GITHUB_OAUTH_PROXY` |
| [extension/](../extension/) | MV3 companion extension | Built from the root with `npm run build:extension` into the gitignored `extension/dist/`. Excluded from the root tsconfig, carries its own `chrome.d.ts` |
| [.claude/skills/app-screenshots/scripts/](../.claude/skills/app-screenshots/scripts/) | puppeteer-core harness | Needs a one-time `npm install` inside that folder |
| [claude-openai-endpoint/](../claude-openai-endpoint/) | Claude subscription as an OpenAI-compatible endpoint | Dev only, never shipped. `npm install` then `npm start` inside the folder, then paste `http://127.0.0.1:8787/v1` into the "Use my API key" tab with no key. Plain ESM `.js`, so it stays out of the root typecheck. `npm run check` drives it with the editor's own AI SDK client |

### Dexie schema changes

[src/database.ts](../src/database.ts) is at `version(8)`. Adding a table or an index means appending a **new** `this.version(n).stores({...})` block that restates every existing table. Never edit an existing version block: Dexie replays them in order and an edited block corrupts upgrades for anyone already on that version. Never put large blobs on the project row either, recordings go in the `media` table through [mediaStore.ts](../src/lib/mediaStore.ts) and are referenced by id.

### Dead scaffold, do not build on it

The repo started from a Firebase Studio template and the husk was never removed. None of the following is wired into anything:

- [src/ai/genkit.ts](../src/ai/genkit.ts) and [src/ai/dev.ts](../src/ai/dev.ts), with the `genkit:dev` / `genkit:watch` scripts. Nothing imports them, and a static export cannot run Genkit at all. All real model work goes through [src/lib/ai/](../src/lib/ai/)
- The `firebase`, `@genkit-ai/*`, `@tanstack/react-query` and `@tanstack-query-firebase/react` dependencies: zero usages in `src/`
- [src/components/toolbar/ExportButton.jsx](../src/components/toolbar/ExportButton.jsx), a tracked 0-byte file
- [docs/blueprint.md](../docs/blueprint.md), the original generation prompt. Its stated color palette is not what the app actually uses, so do not treat it as a spec
