/**
 * Generates real card-thumbnail previews for the App Screenshots templates —
 * a wide 3:1 phone-carousel strip per template (previewAspect '3 / 1',
 * previewFit 'contain') — the app-screenshot counterpart to the fg-* previews.
 * Replaces the placehold.co / empty previewImage with /data/projects/previews/<slug>.jpg,
 * a 1400 px wide JPEG (compose-preview.js says why that size). A template that already
 * points at a preview of its own keeps that name: <slug>.jpg, or <slug>-v2.jpg, -v3.jpg
 * and on after a redraw.
 *
 * A preview on origin/main has shipped, and is never written over: desktop builds and
 * published CLIs download it by name and refuse one whose SHA-256 is not the one they hold
 * (AGENTS.md rule 89). Such a template is skipped; point its previewImage (in its generator,
 * for a template-art template) at the next -v name and run again. The old picture stays.
 *
 * Pass A: open each template, export its artboards (clean, chrome-free PNGs).
 * Pass B: compose the strip on the template's own background, write the preview,
 *         and rewrite previewImage in the JSON.
 *
 * Usage (dev server on :9002 must be running):
 *   node gen-previews.js                 # all 41 app-screenshot templates
 *   node gen-previews.js tunio-music ...  # subset (for testing)
 *   node gen-previews.js --compose-only   # skip export (reuse cached src PNGs)
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const puppeteer = require('puppeteer-core');
const { launch, exportArtboards, sleep, clickTab, dismissTipsDialog, projectFontsLoaded, APP_URL } = require('./lib');
const { renderOnPage, EDGE, CW, CH } = require('./compose-preview');

const REPO = path.resolve(__dirname, '../../../..');
const PROJ = path.join(REPO, 'public/data/projects');
const PREVIEWS = path.join(PROJ, 'previews');
const SRC = path.resolve(process.env.TEMP || require('os').tmpdir(), 'artboard-previews-src');
// Every board, up to 8 (the most any template has): the strip makes the cards
// smaller to fit. The 7 and 8 board templates that shipped before this showed 6,
// and their previews stay as they are (AGENTS.md rule 89).
const MAX_SCREENS = 8;

// The App Screenshots category, in gallery order.
const SLUGS = [
  'hmmwise-tutor',
  'bluffjam-trivia',
  'tapveil-vpn',
  'gildpop-ai-art',
  'verbivy-language',
  'daisynap-screen-time', 'kelpwell-glp1', 'orlume-portraits', 'larderbee-pantry', 'textferry-sms', 'jetpeek-flights', 'tickrow-tasks', 'stepjam-clubs', 'medlark-study', 'popsleeve-covers', 'pawdive-focus', 'kikzo-football', 'pollnest-surveys', 'tanzy-tan', 'strutly-steps', 'voxlark-voices', 'mellowtape-music',
  'clacksum-calculator', 'propfern-props', 'snugmallow-meditation', 'lullquilt-sleep',
  'repwell-fitness', 'peakready-training', 'dingly-reminders',
  'ringnote-calls', 'plumfolio-invest', 'echoline-recorder', 'lulu-wingwoman', 'hushwave-sleep', 'loopmate-gigs',
  'parsnap-golf', 'tenpost-ai-photos', 'askadeck-questions',
  'gabwise-skills', 'owedly-settlements', 'kinloom-family', 'kanapon-japanese',
  'umdo-voice-todo', 'paylark-benefits', 'signsy-asl', 'traceberry-drawing',
  'wishmint-wishlist', 'lavish-creator-wishlist', 'postie-cards', 'hummi-cash-gifts',
  'hoppi-screen-time', 'roamo-esim', 'formpal-forms',
  'sunup-missions', 'sunup-alarm',
  'somnia-sleep', 'kassa-money', 'pixara-ai', 'amoura-dating', 'scrappi-journal',
  'plannio-student',
  'calora-macros', 'puzzlo-word', 'sproutly-parenting',
  'zapio-remote', 'runzo-coach', 'nookly-focus',
  'playpop-intro', 'lotus-calm', 'cvcraft-resume', 'nutrio-fitness',
  'breathora-breathing', 'vowly-wedding',
  'connectly-chat', 'budgetly-finance', 'listly-tasks', 'inboxly-mail', 'darzi-studio',
  'beauty-glam', 'castique-podcast', 'inquira', 'zyluxe-beauty', 'nexmind',
  'endless-communities', 'kicksy-sneakers', 'endless-podcasts', 'answerly-ai', 'lumina-search',
  'streamio-movies', 'readly-books', 'luxe-glow', 'cryptix', 'feasto',
  'storybuzz-kids', 'trackio-fitness', 'streamio-binge', 'roomora-home', 'playverse-games',
  'voyago-travel', 'finexa-crypto', 'flixio-kids', 'listenly-audio', 'tripora-travel',
  'tunio-music', 'coinly-crypto', 'stockio-invest', 'threadly-social', 'beatforge-studio',
  'podly-podcasts', 'cinevault-stream', 'sereno-mind', 'droply-habits', 'zeeb-fashion',
  'lingua-learn', 'verda-eco', 'zenfit-yoga', 'blogio-articles',
  // Apple Watch category (behind the "Apple Watch" tab).
  'watch-smart-appscreens', 'watch-editors-choice', 'watch-dark-aso',
  'watch-ultra-showcase', 'watch-lavender', 'watch-sunset',
  // Mac category (behind the "Mac" tab).
  'mac-flowdesk', 'mac-pulseform',
  'mac-skyfit', 'mac-inkpress', 'mac-everglade', 'mac-festivo', 'mac-terra',
  'mac-loopchat', 'mac-ledgerly', 'mac-boardly', 'mac-postbox', 'mac-atelier',
  // App Preview Videos category (behind the "App Preview Videos" tab).
  'pv-midnight-launch', 'pv-sunrise-fitness', 'pv-minimal-light',
  'pv-ocean-social', 'pv-royal-shop', 'pv-forest-wellness',
];

// Slugs whose card lives behind a non-default Radix tab; the value is the tab
// label to click before searching for the card.
const SLUG_TAB = {
  'watch-smart-appscreens': 'Apple Watch', 'watch-editors-choice': 'Apple Watch',
  'watch-dark-aso': 'Apple Watch', 'watch-ultra-showcase': 'Apple Watch',
  'watch-lavender': 'Apple Watch', 'watch-sunset': 'Apple Watch',
  'mac-flowdesk': 'Mac', 'mac-pulseform': 'Mac',
  'mac-skyfit': 'Mac', 'mac-inkpress': 'Mac', 'mac-everglade': 'Mac',
  'mac-festivo': 'Mac', 'mac-terra': 'Mac', 'mac-loopchat': 'Mac',
  'mac-ledgerly': 'Mac', 'mac-boardly': 'Mac', 'mac-postbox': 'Mac',
  'mac-atelier': 'Mac',
  'pv-midnight-launch': 'App Preview Videos', 'pv-sunrise-fitness': 'App Preview Videos',
  'pv-minimal-light': 'App Preview Videos', 'pv-ocean-social': 'App Preview Videos',
  'pv-royal-shop': 'App Preview Videos', 'pv-forest-wellness': 'App Preview Videos',
};

// The template's own preview: <slug>.jpg, or <slug>-v2.jpg, -v3.jpg and on. Returns the
// version (1 for <slug>.jpg), or 0 for anything else (placehold.co, empty, another name).
function previewVersion(slug, rel) {
  const esc = slug.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = new RegExp(`^/data/projects/previews/${esc}(?:-v([2-9]|[1-9][0-9]+))?\\.jpg$`).exec(rel || '');
  return m ? Number(m[1] || 1) : 0;
}
const previewName = (slug, v) => `/data/projects/previews/${slug}${v > 1 ? `-v${v}` : ''}.jpg`;

/** Where this template's preview goes: the name it points at when that is its own, else <slug>.jpg. */
function previewPath(slug) {
  const { previewImage } = JSON.parse(fs.readFileSync(path.join(PROJ, `${slug}.json`), 'utf8'));
  return previewVersion(slug, previewImage) ? previewImage : previewName(slug, 1);
}

// Whether origin/main has the picture, that is, whether it has shipped. Without git or an
// origin/main to ask, nothing counts as shipped, and the run says so.
const HAS_MAIN = (() => {
  try {
    execFileSync('git', ['rev-parse', '--verify', '--quiet', 'origin/main'], { cwd: REPO, stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
})();
function shipped(rel) {
  if (!HAS_MAIN) return false;
  try {
    execFileSync('git', ['cat-file', '-e', `origin/main:public${rel}`], { cwd: REPO, stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

function meta(slug) {
  const j = JSON.parse(fs.readFileSync(path.join(PROJ, `${slug}.json`), 'utf8'));
  const ab = j.projectData[0];
  let bg = ab.backgroundColor || '#111';
  if (ab.backgroundType === 'gradient' && ab.backgroundGradient) {
    const g = ab.backgroundGradient;
    bg = `linear-gradient(${g.angle || 180}deg, ${g.color1}, ${g.color2})`;
  }
  const ratio = ab.size ? ab.size.width / ab.size.height : undefined;
  return { name: j.name, boards: j.projectData.length, bg, ratio };
}

async function openTemplate(page, cardTitle, tab) {
  await page.goto(APP_URL, { waitUntil: 'domcontentloaded', timeout: 120000 });
  // First-run Tips dialog blocks the start dialog on every fresh profile.
  await dismissTipsDialog(page);
  // Always click the template's own tab (default: App Screenshots, the tab
  // the dialog opens on), so templates in the other tabs are found too.
  const targetTab = tab || 'App Screenshots';
  await page.waitForFunction(
    `[...document.querySelectorAll('[role="tab"]')].some((b) => (b.textContent || '').includes(${JSON.stringify(targetTab)}))`,
    { timeout: 90000, polling: 500 }
  );
  await clickTab(page, targetTab);
  // Radix keeps inactive tab panels mounted (hidden), so scope the card search
  // to the active panel or a title substring can match a hidden card in another
  // tab and open the wrong project.
  const CARDS = '[role="dialog"] [role="tabpanel"][data-state="active"] .cursor-pointer';
  await page.waitForFunction(
    `[...document.querySelectorAll('${CARDS}')].some((c) => (c.textContent || '').includes(${JSON.stringify(cardTitle)}))`,
    { timeout: 90000, polling: 500 }
  );
  await page.evaluate((t, sel) => {
    [...document.querySelectorAll(sel)].find((c) => (c.textContent || '').includes(t)).click();
  }, cardTitle, CARDS);
  await page.waitForFunction("location.search.includes('projectId')", { timeout: 30000, polling: 500 });
  await page.waitForFunction("document.querySelectorAll('[data-element-id]').length > 3", { timeout: 60000, polling: 500 });
  // Wait for the webfonts the project actually uses. A fixed sleep is not
  // enough: if Google Fonts is slow, the export captures a serif fallback,
  // whose wider glyphs wrap the headlines and wreck the layout.
  await page.waitForFunction(projectFontsLoaded, { timeout: 60000, polling: 500 });
  await sleep(4000); // skeleton images + first paint settle
}

(async () => {
  const args = process.argv.slice(2);
  const composeOnly = args.includes('--compose-only');
  const only = args.filter((a) => !a.startsWith('--'));
  const wanted = only.length ? SLUGS.filter((s) => only.includes(s)) : SLUGS;
  // Leave out, before exporting anything, every template whose preview has shipped.
  if (!HAS_MAIN) console.log('No origin/main here, so no preview counts as shipped: check rule 89 by hand.');
  const list = wanted.filter((slug) => {
    const rel = previewPath(slug);
    if (!shipped(rel)) return true;
    const next = previewName(slug, previewVersion(slug, rel) + 1);
    console.log(`SKIP ${slug}: ${path.basename(rel)} has shipped and is never written over (AGENTS.md rule 89). Point previewImage at ${next} and run again.`);
    return false;
  });
  fs.mkdirSync(PREVIEWS, { recursive: true });
  fs.mkdirSync(SRC, { recursive: true });

  // ---- Pass A: export artboards (one browser per template, proven flow) ----
  if (!composeOnly) {
    for (const slug of list) {
      const dir = path.join(SRC, slug);
      const have = fs.existsSync(dir) && fs.readdirSync(dir).filter((f) => /\.png$/i.test(f)).length;
      const { name, boards } = meta(slug);
      if (have >= Math.min(boards, MAX_SCREENS)) { console.log(`A cache ${slug} (${have} pngs)`); continue; }
      fs.rmSync(dir, { recursive: true, force: true });
      const { browser, page } = await launch({ downloadDir: dir });
      try {
        await openTemplate(page, name, SLUG_TAB[slug]);
        const files = await exportArtboards(page, dir, boards);
        console.log(`A export ${slug} -> ${files.length} boards`);
      } catch (e) {
        console.log(`A FAIL ${slug}: ${String(e).slice(0, 160)}`);
      } finally {
        await browser.close();
      }
    }
  }

  // ---- Pass B: compose strips + rewrite previewImage (one shared browser) ----
  // lib.launch has the spawn+connect fallback for Edge 150's broken
  // puppeteer.launch; a direct launch here dies on that Edge build.
  const { browser, page } = await launch({ width: CW, height: CH, dpr: 2 });
  let done = 0;
  for (const slug of list) {
    const dir = path.join(SRC, slug);
    const { bg, ratio, boards } = meta(slug);
    // A part export would make a preview with boards missing: keep the old preview instead.
    const have = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => /\.png$/i.test(f)).length : 0;
    const want = Math.min(boards, MAX_SCREENS);
    if (have < want) {
      console.log(`B SKIP ${slug} (${have} of ${want} screens exported)`); continue;
    }
    const rel = previewPath(slug);
    const out = path.join(REPO, 'public', rel);
    const n = await renderOnPage(page, dir, bg, out, MAX_SCREENS, ratio);
    // rewrite previewImage (handles placehold.co and empty "")
    const file = path.join(PROJ, `${slug}.json`);
    let text = fs.readFileSync(file, 'utf8');
    text = text.replace(/("previewImage":\s*)"[^"]*"/, `$1"${rel}"`);
    fs.writeFileSync(file, text);
    console.log(`B compose ${slug} -> ${path.basename(out)} (${n} screens), previewImage set`);
    done++;
  }
  await browser.close();
  console.log(`\nDONE: ${done}/${list.length} previews generated`);
})();
