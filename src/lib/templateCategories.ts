import type { Size } from '@/types/artboard';
import { DEFAULT_CANVAS_SIZE } from '@/lib/sizePresets';

// Categories for the "Start a New Project" template picker. Each category is a
// tab in that dialog: its `files` are the template JSONs under
// public/data/projects, and `defaultSize` is the canvas size used when the user
// clicks "Start Blank" while this tab is active (so a blank Feature Graphic is
// 1024×500, not a phone screenshot).
//
// Adding a surface later (e.g. Apple marketing) means appending one entry here;
// the dialog builds its tabs, count badges, and panels from this catalog, so no
// component edits are needed to grow the tab set.

export interface TemplateCategory {
  // Stable id, unique across the catalog. Tagged onto every loaded Project so
  // the dialog can filter templates into their tab.
  id: string;
  label: string;
  // Optional sub-copy shown in the empty state when this category has no
  // templates yet.
  blurb?: string;
  // Canvas size for "Start Blank" while this tab is active.
  defaultSize: Size;
  // Template JSON filenames (in public/data/projects) belonging to this tab.
  files: string[];
  // How the picker renders this category's preview thumbnails. App-screenshot
  // previews are a wide strip of several phone screens, so the box is wide and
  // the image is contained (never cropped) so every screen stays readable;
  // banner previews are a single ~1024×500 frame, so the box matches that ratio
  // and the image covers it edge to edge.
  previewAspect: string; // CSS aspect-ratio, e.g. '3 / 1' or '1024 / 683'
  previewFit: 'cover' | 'contain';
  // Tailwind grid-template-columns utilities for this category's card grid.
  // Wide strips want fewer, wider columns; banners pack more per row.
  gridClassName: string;
}

export const TEMPLATE_CATEGORIES: TemplateCategory[] = [
  {
    id: 'screenshots',
    label: 'App Screenshots',
    blurb: 'Portrait App Store and Play Store screenshot layouts.',
    defaultSize: { ...DEFAULT_CANVAS_SIZE },
    previewAspect: '3 / 1',
    previewFit: 'contain',
    gridClassName: 'grid-cols-1 lg:grid-cols-2',
    files: [
      'hmmwise-tutor.json',
      'bluffjam-trivia.json',
      'tapveil-vpn.json',
      'gildpop-ai-art.json',
      'verbivy-language.json',
      'daisynap-screen-time.json',
      'kelpwell-glp1.json',
      'orlume-portraits.json',
      'larderbee-pantry.json',
      'textferry-sms.json',
      'jetpeek-flights.json',
      'tickrow-tasks.json',
      'stepjam-clubs.json',
      'medlark-study.json',
      'popsleeve-covers.json',
      'pawdive-focus.json',
      'kikzo-football.json',
      'pollnest-surveys.json',
      'tanzy-tan.json',
      'strutly-steps.json',
      'voxlark-voices.json',
      'mellowtape-music.json',
      'clacksum-calculator.json',
      'propfern-props.json',
      'snugmallow-meditation.json',
      'lullquilt-sleep.json',
      'repwell-fitness.json',
      'peakready-training.json',
      'dingly-reminders.json',
      'loopmate-gigs.json',
      'ringnote-calls.json',
      'plumfolio-invest.json',
      'echoline-recorder.json',
      'lulu-wingwoman.json',
      'hushwave-sleep.json',
      'parsnap-golf.json',
      'tenpost-ai-photos.json',
      'askadeck-questions.json',
      'gabwise-skills.json',
      'owedly-settlements.json',
      'kinloom-family.json',
      'kanapon-japanese.json',
      'umdo-voice-todo.json',
      'paylark-benefits.json',
      'signsy-asl.json',
      'traceberry-drawing.json',
      'wishmint-wishlist.json',
      'lavish-creator-wishlist.json',
      'postie-cards.json',
      'hummi-cash-gifts.json',
      'hoppi-screen-time.json',
      'roamo-esim.json',
      'formpal-forms.json',
      'sunup-missions.json',
      'sunup-alarm.json',
      'somnia-sleep.json',
      'kassa-money.json',
      'pixara-ai.json',
      'amoura-dating.json',
      'scrappi-journal.json',
      'plannio-student.json',
      'calora-macros.json',
      'puzzlo-word.json',
      'sproutly-parenting.json',
      'zapio-remote.json',
      'runzo-coach.json',
      'nookly-focus.json',
      'playpop-intro.json',
      'lotus-calm.json',
      'cvcraft-resume.json',
      'nutrio-fitness.json',
      'zenfit-yoga.json',
      'blogio-articles.json',
      'breathora-breathing.json',
      'vowly-wedding.json',
      'verda-eco.json',
      'connectly-chat.json',
      'budgetly-finance.json',
      'listly-tasks.json',
      'inboxly-mail.json',
      'darzi-studio.json',
      'beauty-glam.json',
      'castique-podcast.json',
      'inquira.json',
      'zyluxe-beauty.json',
      'nexmind.json',
      'endless-communities.json',
      'kicksy-sneakers.json',
      'endless-podcasts.json',
      'answerly-ai.json',
      'lumina-search.json',
      'streamio-movies.json',
      'readly-books.json',
      'luxe-glow.json',
      'cryptix.json',
      'feasto.json',
      'storybuzz-kids.json',
      'trackio-fitness.json',
      'streamio-binge.json',
      'roomora-home.json',
      'playverse-games.json',
      'voyago-travel.json',
      'finexa-crypto.json',
      'flixio-kids.json',
      'listenly-audio.json',
      'tripora-travel.json',
      'tunio-music.json',
      'coinly-crypto.json',
      'stockio-invest.json',
      'threadly-social.json',
      'beatforge-studio.json',
      'podly-podcasts.json',
      'cinevault-stream.json',
      'sereno-mind.json',
      'droply-habits.json',
      'zeeb-fashion.json',
      'lingua-learn.json',
    ],
  },
  {
    id: 'apple-watch',
    label: 'Apple Watch',
    blurb: 'App Store Apple Watch screenshot layouts with 3D watch mockups.',
    // Apple Watch Ultra 3 (49mm) — the required App Store baseline watch size;
    // the store auto-scales it down to the smaller watch tiers.
    defaultSize: { width: 422, height: 514 },
    // Watch screens are near-square portraits, so a template's card shows a wide
    // strip of several watch mockups (contained, never cropped), same treatment
    // as the App Screenshots tab.
    previewAspect: '3 / 1',
    previewFit: 'contain',
    gridClassName: 'grid-cols-1 lg:grid-cols-2',
    files: [
      'watch-smart-appscreens.json',
      'watch-editors-choice.json',
      'watch-dark-aso.json',
      'watch-ultra-showcase.json',
      'watch-lavender.json',
      'watch-sunset.json',
    ],
  },
  {
    id: 'mac',
    label: 'Mac',
    blurb: 'Mac App Store screenshot layouts with 3D MacBook mockups.',
    // Mac App Store screenshots must be 16:10 — 2560×1600 is the standard
    // high-resolution tier (1280×800, 1440×900 and 2880×1800 also accepted).
    defaultSize: { width: 2560, height: 1600 },
    // Mac boards are wide 16:10 frames, so a template's card shows a strip of
    // a few boards (contained, never cropped), like the other screenshot tabs.
    previewAspect: '3 / 1',
    previewFit: 'contain',
    gridClassName: 'grid-cols-1 lg:grid-cols-2',
    files: [
      'mac-flowdesk.json',
      'mac-pulseform.json',
      'mac-skyfit.json',
      'mac-inkpress.json',
      'mac-everglade.json',
      'mac-festivo.json',
      'mac-terra.json',
      'mac-loopchat.json',
      'mac-ledgerly.json',
      'mac-boardly.json',
      'mac-postbox.json',
      'mac-atelier.json',
    ],
  },
  {
    id: 'app-preview',
    label: 'App Preview Videos',
    blurb: 'App Store preview video layouts. Drop your screen recording into the phone, then export an MP4 from Export > App Preview Video.',
    // Apple's preview video size for all modern iPhones (886x1920). Boards
    // designed here export 1:1 to the store spec.
    defaultSize: { width: 886, height: 1920 },
    previewAspect: '3 / 1',
    previewFit: 'contain',
    gridClassName: 'grid-cols-1 lg:grid-cols-2',
    files: [
      'pv-midnight-launch.json',
      'pv-sunrise-fitness.json',
      'pv-minimal-light.json',
      'pv-ocean-social.json',
      'pv-royal-shop.json',
      'pv-forest-wellness.json',
    ],
  },
  {
    id: 'play-feature-graphic',
    label: 'Google Feature Graphic',
    blurb: 'Google Play 1024×500 feature banner.',
    defaultSize: { width: 1024, height: 500 },
    previewAspect: '1024 / 683',
    previewFit: 'cover',
    gridClassName: 'grid-cols-1 sm:grid-cols-2 xl:grid-cols-3',
    files: [
      'fg-wallet-protected.json',
      'fg-expense-tracking.json',
      'fg-fitness-all-in-one.json',
      'fg-trading-app.json',
      'fg-alertlab.json',
      'fg-wallet-your-app.json',
      'fg-work-play-happy.json',
      'fg-paws-hearts.json',
      'fg-chat-connect.json',
      'fg-music-stream.json',
      'fg-food-delivery.json',
      'fg-habit-tracker.json',
      'fg-travel-explore.json',
      'fg-crypto-portfolio.json',
      'fg-productivity-tasks.json',
    ],
  },
];

// Flat filename list for callers that just want every template file.
export const ALL_TEMPLATE_FILES: string[] =
  TEMPLATE_CATEGORIES.flatMap((c) => c.files);
