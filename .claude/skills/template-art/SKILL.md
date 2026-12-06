---
name: template-art
description: Build an original App Screenshots template whose art is drawn in code. Outlined cartoon people with round avatars, comic stickers, flat illustrated people, album covers, an underwater comic set (a cat diver, fish, corals), glossy 3D mascots and props and posable 3D footballers (three.js) go to the Images palette, demo app screens become 1206 x 2622 JPEGs, and the template JSON is built from named, grouped, editable layers. Also checks app names in the App Store and Google Play, marks sample data, and catches unused pictures. Use when making a template from reference images, adding drawn or 3D pictures to the Images palette, or changing the Strutly, Voxlark, Mellowtape, Tanzy, Pollnest, Kikzo, Pawdive or Popsleeve templates.
metadata:
  # Contributor tooling for this repository, not a skill anyone installs.
  # `npx skills add` walks .claude/skills as a priority container, so without
  # this flag every person installing the published skills would be offered
  # our internal harnesses too. Set INSTALL_INTERNAL_SKILLS=1 to see them anyway.
  internal: true
---

# Template art

Everything here runs with Node from the repository root and uses the repository's own
Playwright, sharp and three. Previews, screen HTML and test output go to the git-ignored
`tests/e2e/.tmp/template-art/`. Open those pages in any browser (file:// URLs); on the
office machine, the office browser shows them.

## What is here

| Script (in `scripts/`) | What it does |
| --- | --- |
| `art/walkers.js`, `art/walker-specs.js` | A posable figure built from joints: thick ink outline, flat colour, one shade. `walker-specs.js` holds the poses (joint angles) and the cast (skin, hair, outfit, shoes, face, accessories, file names). `spec.avatar = '<colour>'` draws the head and shoulders in a round badge instead. |
| `art/stickers.js` | Comic stickers: outlined flat objects with a white die-cut border. |
| `art/flat.js` | Flat people with no outlines, front view, flat bottom edge so they sit on a card. |
| `art/covers.js` | Square album covers, abstract and landscape art, no photos. |
| `art/reef.js` | The underwater comic set: a cat in a brass diving helmet posed by limb angles (`DIVER_POSES`: sit, swim, wave, cheer), fish, a jellyfish, an octopus, a crab, a starfish, corals, seaweed, rocks, a pearl, a clam, a chest, a dive log and a phone on a hook. Its renderer adds `clip` (stripes inside a body, a face inside a helmet window) and `tf` (a tilted helmet) to the sticker layers. |
| `art/preview.js <kind> [id ...]` | All of one kind on an HTML page, sized to fit, to look at before exporting. |
| `art/export.js <kind or all> [file ...] [--out dir]` | Trimmed transparent PNGs into `public/elements/images/<group>/` (walkers and avatars `cartoon/`, stickers `comic/`, flat people `flat/`, covers `covers/`, the reef set `reef/`). |
| `art3d/scenes.js`, `art3d/stage.html`, `art3d/render3d.js <scene[:key=value,...]> ... [--size 1600] [--max 1200] [--out dir]` | Glossy 3D art modelled in code with three.js: the apricot mascot (`mascot`, options `face`, `extra`, `lookx`, `looky`, `turn`, `tilt`) and props (`sunscreen`, `juice`, `sunglasses`, `sunhat`, `beachball`). Each scene renders in Playwright's Chromium on a transparent canvas, served from a local server, then is trimmed; `file=<name>` names the PNG. Without `--out` it writes to the scratch folder. |
| `art3d/football.js` | The football scenes: `footballer` (a chibi player posed by joint directions; `pose` point, cheer, fist, ready, wave; `kit` blue, red, green, white; `skin`, `hair` spiky, curly, buzz; `haircolor`; `face` grin, shout, happy, smile; `turn`; `mirror`), `soccerball` (panels computed from an icosahedron), `goldboot`, `refcards`, `whistle`. |
| `art3d/party.js` | Popsleeve's playlist props: `poolring` (`color`, `stripe`), `watermelon`, `lollipop` (`color`, `light`, `bow`), `discoball` (`tints`), `cassette` (`color`, `label`, `text`), `headphones` (`color`, `pad`), `kettlebell` (`color`), `microphone` (`color`, `trim`), `icecream` (`color`, `top`). |
| `screens/popsleeve-covers.js` | Popsleeve's playlist covers as data: colour, title font and the pictures on each. The screens draw them as HTML (`coverHTML`) and `templates/popsleeve.mjs` builds the same covers as grouped layers, so a cover popping out of a phone matches the one inside it. |
| `screens/common.js`, `screens/<app>.js`, `screens/shoot.js <app> [name ...] [--out dir]` | Demo app screens written as HTML at 402 x 874 CSS px and shot at 3x: 1206 x 2622 JPEGs (quality 85, progressive, like every JPEG screen in that folder) into `public/data/projects/<slug>-screen-<name>.jpg`. The file name in the module picks the format; the apps before Popsleeve keep the PNG screens they shipped. |
| `templates/lib.mjs`, `templates/<slug>.mjs [--out dir]` | Layer builders (text, rect, circle, vec for Elements palette shapes, image, art, device, board, group) and one generator per template, writing `public/data/projects/<slug>.json`. |
| `tools/check-names.mjs <name ...>` | Looks names up in the App Store (Apple's search API, four countries) and Google Play's search. |
| `tools/validate-template.mjs <slug ...>` | Unique ids, pictures exist, nothing wholly off a board, known fonts, no en or em dashes, every layer named, a JPEG preview, no unused `<slug>-*` picture, no PNG in `public/data/projects` that is not on origin/main already; lists text with digits not marked "(sample)". |
| `tools/contact-sheet.js <groups>` | Images palette groups on a checkerboard: what the library has, and whether new pictures are clean cut-outs. |
| `tools/preview-elements.mjs <id-prefixes>` | Elements palette shapes, outlined and filled. |
| `tools/register-image-group.js` | Adds a group (or new files) to `src/lib/imageLibrary.ts` with sizes from the PNGs. |
| `tools/view.js`, `tools/crop.js`, `tools/compare-exports.js` | Boards side by side, a full-size crop of one board, and a pixel comparison of two export folders. |
| `tools/check-palette.js "<Group label>" ...` | Headless check that groups show in the Images tab and a tile adds a layer (needs `npm run dev`). |

## Making a template

1. **Name it.** Make up a name and run `node .claude/skills/template-art/scripts/tools/check-names.mjs <name> [more ...]`. Use only a name with no listing in either store. A web search is not enough: two names it called free were live apps.
2. **Read the references for kind, not content.** Take the mood, palette, type and kinds of art from the user's images. Draw every character, sticker and screen anew and write your own headlines. If a reference is a real app's listing, nothing of its art or copy goes in.
3. **See what exists.** Run `contact-sheet.js` on the Images groups and `preview-elements.mjs` on the Elements categories you might use. Reuse first.
4. **Draw what is missing.** Add to `art/*.js` (a new cast member, pose, sticker, flat person or cover) or, for glossy 3D, to `art3d/scenes.js`; preview, look, adjust, then export. Register new files with `tools/register-image-group.js` and describe them in section 5 of `docs/image-asset-licenses.md`. Vector shapes that should take any colour go in `src/lib/elementLibrary.ts` (recipe in `.agents/reference.md`), checked with `preview-elements.mjs`.
5. **Screens.** Write `screens/<app>.js` with the shared status bar and home indicator from `common.js`, then `screens/shoot.js <app>`. Phone screens ship as JPEG, so name their files `.jpg`. Shoot only screens a board uses. A font added to `common.js` must leave the other apps' screens byte-identical: shoot them with `--out` and compare.
6. **Boards.** Write `templates/<slug>.mjs` with `lib.mjs`, run it, then `tools/validate-template.mjs <slug>`.
7. **Register** the file at the top of the App Screenshots `files` in `src/lib/templateCategories.ts`, and add the slug to `export-templates.js` and `gen-previews.js` in the app-screenshots skill.
8. **Look at every board.** With `npm run dev` on :9002: `node .claude/skills/app-screenshots/scripts/export-templates.js tests/e2e/.tmp/template-art/exports <slug>`, then `tools/view.js` for the set and `tools/crop.js` for full-size details. Fix and export again until nothing clips, overlaps by accident or floats.
9. **Ship steps:** `gen-previews.js <slug>` (1400 px JPEG preview), `npm run gen:ai-catalog`, `npm run gen:template-embeddings`, `npm run test:unit`, `npm run typecheck` (compare with main: errors outside `src/` are older), `node .claude/skills/ui-text/copy.mjs check`, and `tools/check-palette.js` for new image groups.

## Rules these templates were audited against

- **Sample data is marked.** Every text layer holding a name, handle, place, count, time, price, quote or other made-up data has "(sample)" in its layer name, and the description says which parts are samples. Headlines, labels and feature copy are not samples.
- **Say what is a picture.** Cards, waveforms, chips, buttons, sliders, podiums and backgrounds are shapes and text, so their colours and words change in the editor. Characters, stickers, covers and 3D objects are PNG cut-outs and the screens in the phones are JPEGs: they can be swapped, not edited inside. The description says so.
- **No unused pictures.** Every `<slug>-*` file in `public/data/projects` is used by a board; `validate-template.mjs` fails otherwise.
- **New templates have no PNGs.** A template's own pictures in `public/data/projects` (phone screens, photos) are JPEG: quality 85, progressive. A picture that needs a see-through background is a cut-out for the Images library (`public/elements/images/`), where every template can use it. Older templates keep the PNGs they shipped, for backward compatibility. `validate-template.mjs` fails on a PNG in `public/data/projects` that is not on origin/main already.
- **A shipped picture never changes** (AGENTS.md rule 89): desktop apps and published CLIs fetch template pictures by name and check their SHA-256. After the first push, save new art under a new name. Before it, renaming is fine.
- **Previews are JPEG only.** Point `previewImage` at `/data/projects/previews/<slug>.jpg`; `tests/unit/templatePreviews.test.ts` refuses new PNG previews.
- **Embeddings follow the catalog.** `npm run gen:template-embeddings` needs a browser with WebGPU. It launches Chrome and falls back to Playwright's Chromium, which may find no WebGPU adapter in headless mode; Microsoft Edge (`channel: 'msedge'`) found one on an Intel laptop. It rewrites every template's row, and a different GPU rounds some vectors and their `scale` differently. Put back the committed row (vector and `scale`) of every template whose descriptor hash did not change, and write the file in the generator's layout (the header, then one template per line), so the diff holds only real changes.

## Layout notes

- Text renders at `fontSize / 0.3` px; `lib.mjs` takes the display size and sizes the box to its lines. Width is the trap: a headline that wraps one more line is clipped. Allow about 0.55 em a character for Plus Jakarta Sans 800, Lilita One and Fredoka 700, and about 0.5 em for Inter Tight 800 with -2.2 tracking, and keep a 1100 px box for 1206 px boards. When a line comes close, measure it: load the font in a page and read `measureText` from a canvas.
- Big Plus Jakarta Sans with negative tracking leaves a gap before "," and "."; leave punctuation out of those headlines.
- Sticker headlines: Lilita One in white, a 9 px ink outline, and a hard shadow (`{ x: 0, y: 14, blur: 0, color: ink }`).
- `phoneH(w)` gives the box of a flat `iphone-17-pro-max` whose screen keeps the 1206 x 2622 shape, so screenshots fill it exactly.
- A cut-out portrait with a flat bottom edge sits inside a rounded card when the image box matches the card's width and bottom and has the card's `radius`: the head can rise above the card while the shoulders follow its corners.
- Scenery that should continue from one board to the next is drawn from one function of the global x (board index x 1206 + x), so neighbouring edges meet. An element with `span: true` carries on across the edge onto the next board.
- Soft glows are circles with `blur` (around 120); they export.
- A stage for a mascot is three shapes: a base ellipse, a rectangle from the top ellipse's middle to the base's middle, and the top ellipse, with a blurred contact shadow under the mascot. A speech bubble is a rounded rectangle and a `vec` tail path in the same group.
- Floating cards over a phone should hide the parts of the screen that repeat them, not the screen's hero (Tanzy's reminders sit low so the UV gauge shows).
- A card that pops out of a phone (Pollnest's slider row, its survey row) is placed from the screen's own CSS pixels: on a flat `iphone-17-pro-max` at (x, y) w wide, screen point (sx, sy) lands at (x + 0.028w + k sx, y + 0.024w + k sy) with k = 0.944w / 402. Keep that phone unrotated.
- `spin(layers, cx, cy, deg)` in `lib.mjs` tilts a built card as one piece, so its words and buttons stay on it; rotating each layer alone drifts them apart.
- Every device (`src/lib/deviceSets/layout.ts`) treats a shape at least 92% of the board's width and under 80% of its height as a band, and stretches it on its own, away from the words on it. Keep a panel behind a headline narrower and put both in one group so they move together: Popsleeve's hero panel is 1106 px on a 1206 px board.
- An outline-only ring needs a clear fill colour (`rgba(255,255,255,0)`): the shape renderer reads `fillOpacity: 0` as unset and paints the fill solid.
- A hand or a player that points at something in a screen is placed last, after reading where the finger falls in its own picture (Kikzo's player points at the right answer, Pollnest's finger presses Start but leaves the word readable).
- Screen HTML must not reuse the shared status bar's class names (`status`, `sicons`, `time`, `homebar`): a `.time` style of your own restyles the clock.
- Each app's own web fonts go in through its module (`page(css, body).replace('</head>', link + '</head>')`), so `common.js` and the older screens stay byte-identical.

## Making art

- **Figures:** a pose is a lean, a head tilt and angles for each thigh, shin, upper arm and forearm (0 points down, positive swings forward). Parts draw back to front: far arm, far leg, near leg, torso, head, near arm. Each part draws its outline as a thick ink stroke under its fill, so overlaps read as separate shapes, and shades with a copy of itself shifted toward the light. Hair styles: curls, afro, bun, pony, buzz, spiky, long; extras: cap, headphones, sweatband, watch, race bib, sunglasses.
- **Sizes:** walkers render about 1400 px tall, avatars 440 px, stickers 720 px, flat people 1200 px, covers 800 x 800. Flat colour art uses sharp's 256-colour PNG; flat people and covers keep full colour for their gradients.
- **Check cut-outs** on `contact-sheet.js`: the checkerboard must show around every picture, with no box and no halo.
- **Reef set:** `node .claude/skills/template-art/scripts/art/export.js reef` writes the Under the sea group. Its pieces are drawn about 400 to 1000 units tall with a 9 unit outline; a union of overlapping capsules (`chain`) outlines as one shape, so tails, tentacles and coral branches need no hand-made outline. The cat's face is clipped to its helmet window, so ears and whiskers stop at the glass.
- **3D players:** `footballer` poses are joint directions in the torso's frame (x is the player's left). Fierce brows lower their inner ends; hair spikes aimed at the camera read as blobs, so the fringe is flattened blades swept across the forehead; gold needs `env=1.4` to look like metal.
- **3D:** ACES tone mapping at exposure 0.82 with a room environment at 0.35 keeps the oranges saturated; brighter settings wash them out to pastel. `onBody(theta, phi)` and `placeOn` put eyes, cheeks and mouths on the mascot's surface; a hat sits where the head is as wide as its crown, or it floats or sinks in. Words in a texture use a Google Font that `scenes.js` loads first (`FONTS`), never a system font. The palette files come from:

  ```
  node .claude/skills/template-art/scripts/art3d/render3d.js --size 2000 --out public/elements/images/mascots mascot:face=happy,file=mascot-apricot-happy mascot:face=wink,file=mascot-apricot-wink mascot:extra=shades,file=mascot-apricot-shades mascot:face=grin,extra=hat,file=mascot-apricot-hat mascot:lookx=0.6,looky=1,file=mascot-apricot-look-up
  node .claude/skills/template-art/scripts/art3d/render3d.js --size 2000 --out public/elements/images/objects sunscreen:file=object-sunscreen juice:file=object-juice sunglasses:file=object-sunglasses sunhat:file=object-sun-hat beachball:file=object-beach-ball
  node .claude/skills/template-art/scripts/art3d/render3d.js --size 2000 --out public/elements/images/mascots footballer:pose=point,file=mascot-footballer-point footballer:pose=cheer,face=shout,file=mascot-footballer-cheer footballer:pose=fist,face=shout,turn=15,file=mascot-footballer-fist footballer:pose=ready,face=grin,turn=22,file=mascot-footballer-ready footballer:pose=ready,kit=red,hair=curly,skin=brown,haircolor=black,face=grin,turn=-22,file=mascot-footballer-rival footballer:pose=wave,kit=red,hair=curly,skin=brown,haircolor=black,face=smile,turn=-12,file=mascot-footballer-rival-wave
  node .claude/skills/template-art/scripts/art3d/render3d.js --size 2000 --out public/elements/images/objects soccerball:file=object-soccer-ball goldboot:env=1.4,exp=0.95,file=object-golden-boot refcards:file=object-referee-cards whistle:file=object-whistle
  node .claude/skills/template-art/scripts/art3d/render3d.js --size 2000 --out public/elements/images/objects poolring:file=object-pool-ring watermelon:file=object-watermelon lollipop:file=object-heart-lollipop discoball:env=1.1,file=object-disco-ball cassette:file=object-cassette headphones:file=object-headphones kettlebell:file=object-kettlebell kettlebell:color=#26262E,file=object-kettlebell-black microphone:env=1.0,file=object-microphone icecream:file=object-ice-cream
  ```
