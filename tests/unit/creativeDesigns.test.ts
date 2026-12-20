// What the Header tab makes out of a project, over every template the app
// ships: the headline it reads off the screenshots, the colours it sets it in,
// and how much of each screen every device in App Store Connect shows.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { boundsOf, layerUnder, sharedArea } from '@/lib/creative/bounds';
import { checkCreativeView } from '@/lib/creative/check';
import {
  buildCreativeBoard,
  CREATIVE_LOOKS,
  lineLeftOut,
  readProjectLook,
  rebuildCreativeBoard,
  suggestedAppName,
  type ProjectLook,
} from '@/lib/creative/layouts';
import { bigTypeColor, groundColors, groundTone, smallTypeColor, vanishesOn } from '@/lib/creative/legible';
import { readProjectCopy, readScreenshotCopy } from '@/lib/creative/screenshotCopy';
import { estimatedHeight, fitGlyph, takenWidth, type Face } from '@/lib/creative/typeFit';
import { creativeSpec, iphoneAreaFor, iphoneHeaderButtonsFor, minReadableGlyph, safeAreaFor, screenOf, type PixelRect } from '@/lib/creative/specs';
import { getDeviceDescriptor } from '@/lib/deviceRegistry';
import { hash32 } from '@/lib/i18n/hash';
import { projectArtboards } from '@/lib/i18n/project';
import { parseCssColor, perceivedLightness, wcagLuminance, type Rgb } from '@/lib/graphics/color';
import {
  appStoreLayout,
  headerClearance,
  heroView,
  placementView,
  searchCardWidth,
  type AppStoreLayout,
  type AppStoreView,
} from '@/lib/storePreview/appStoreDevice';
import type {
  ArtboardElement,
  ArtboardState,
  CreativeAssetKind,
  DeviceFrameElementProps,
  DeviceType,
  ElementLocaleOverride,
  ShapeElementProps,
  TextElementProps,
} from '@/types/artboard';

const KINDS: CreativeAssetKind[] = ['header', 'search', 'universal'];
const DIR = path.join(process.cwd(), 'public', 'data', 'projects');

const oneLine = (content: string | undefined | null) => (content ? content.replace(/\s+/g, ' ') : null);

// --- every template the app ships ------------------------------------------------

interface Template {
  id: string;
  name: string;
  boards: ArtboardState[];
}

function templates(): Template[] {
  return readdirSync(DIR)
    .filter((file) => file.endsWith('.json'))
    .sort()
    .map((file) => {
      const raw = JSON.parse(readFileSync(path.join(DIR, file), 'utf8'));
      return { id: file.slice(0, -5), name: raw.name ?? '', boards: raw.projectData ?? raw.artboards ?? raw };
    })
    .filter((template) => Array.isArray(template.boards) && template.boards.length > 0);
}

const ALL = templates();
const LOOKS = new Map(ALL.map((template) => [template.id, readProjectLook(template.boards, suggestedAppName(template.name))]));

/** Every design of every template, built once. */
function* designs(): Generator<{ label: string; kind: CreativeAssetKind; lookId: string; look: ProjectLook; board: ArtboardState }> {
  for (const [id, look] of LOOKS) {
    for (const kind of KINDS) {
      for (const entry of CREATIVE_LOOKS[kind]) {
        yield { label: `${id}: ${kind}/${entry.id}`, kind, lookId: entry.id, look, board: buildCreativeBoard(kind, entry.id, look, 't') };
      }
    }
  }
}

test('there are templates to go over', () => {
  assert.ok(ALL.length > 140, `${ALL.length} templates`);
});

test('the headline and its line are read off a template as whole phrases', () => {
  const wanted: Record<string, [string | null, string | null]> = {
    // One phrase over layers of several sizes, colours and families.
    'amoura-dating': ['Meet Someone Real', 'Every profile verified by a human'],
    'askadeck-questions': ['Every Hangout Needs a Spark', null],
    'cvcraft-resume': ['Build Your Perfect CV', 'Designed by Career Experts'],
    'gildpop-ai-art': ['Turn AI art into a game', null],
    'hoppi-screen-time': ['Turn Your Life into a Game', null],
    'jetpeek-flights': ['Every flight in sight', null],
    'loopmate-gigs': ['Get paid to help AI agents', null],
    'luxe-glow': ['PREMIUM BEAUTY PICKS', null],
    'orlume-portraits': ['Strike your pose in bold lights', null],
    'pv-forest-wellness': ['Breathe a little slower', null],
    'signsy-asl': ['Learn ASL The Easy Way', null],
    'strutly-steps': ['Outwalk your friends', 'Daily step races with your crew'],
    'tenpost-ai-photos': ['Make viral posts in seconds', null],
    'traceberry-drawing': ['Draw With Your Camera', null],
    'formpal-forms': ['Creating Forms, made simple', 'Finally, forms without the hassle'],
    'pixara-ai': ['Fix Blurry Photos Fast', 'One tap, no skills needed'],
    'umdo-voice-todo': ['The Smartest Laziest, Simplest To Do App!', null],
    // The app name is a word of the headline here, and a wordmark over it there.
    'fg-trading-app': ['Your new go-to trading app', null],
    'roamo-esim': ['travel eSIM', 'WITH YOUR UK NUMBER'],
    'connectly-chat': ['SERIOUS CHAT ENERGY AT YOUR FINGERTIPS!', null],
    'paylark-benefits': ['Get rewarded for your work', null],
    nexmind: ['Understand complex topics through simple AI explanations', null],
    // One big word over the real line.
    'kicksy-sneakers': ['Elevate your style!', null],
    'zenfit-yoga': ['Best workouts for you', 'Fitness Yoga App'],
    // A rating, a ticker, a letter tile and a chat bubble are not copy.
    'pv-sunrise-fitness': ['TURN EFFORT INTO REAL RESULTS', null],
    'trackio-fitness': ['CONNECT WITH ATHLETES WORLDWIDE', null],
    'puzzlo-word': ['One word a day. Can you crack it?', 'A fresh daily mystery you can finish in minutes.'],
    'runzo-coach': ['Meet Your Running Coach', null],
    'stepjam-clubs': ['Every step earns you POINTS', null],
    'budgetly-finance': ["A finance app you'll actually use", null],
    'peakready-training': ['Serious tool for serious athletes', null],
    'textferry-sms': ['SMS ON AUTOPILOT', 'Texts land in your inbox and chat'],
    // A line drawn twice, once as its own shadow.
    'lotus-calm': ['Your Intro Text', null],
    // The first screenshot is a cover, so a later one has the words.
    'blogio-articles': ['Achieve Your Goals One Step at a Time', 'Save the stories that move you'],
    'snugmallow-meditation': ['pick your kind of calm', 'Daily calm that fits your day'],
  };
  for (const [id, [headline, subhead]] of Object.entries(wanted)) {
    const look = LOOKS.get(id);
    assert.ok(look, `${id} is a template`);
    assert.equal(oneLine(look.headline?.element.content), headline, `${id}: headline`);
    assert.equal(oneLine(look.subhead?.element.content), subhead, `${id}: the line under it`);
  }
});

test('a design from any template starts with nothing for the check to say, but a stock screen in a phone', () => {
  const examples = new Set<string>();
  for (const { label, board } of designs()) {
    const issues = checkCreativeView(board, null);
    // A template whose screens are pictures or recordings, not phones, gives
    // the designs that have phones the example screen, and some templates have
    // the stock screens they share in theirs. Neither is the app. A phone with
    // no picture at all is never a design's screen.
    const shown = screensOf(board).map(screenOf);
    assert.ok(!shown.includes('none'), label);
    const example = issues.filter((issue) => issue.key === 'example');
    assert.equal(example.length, shown.includes('stock') ? 1 : 0, label);
    if (example.length > 0) examples.add(label.split(':')[0]);
    assert.deepEqual(
      issues.filter((issue) => issue.key !== 'example').map((issue) => `${issue.title}: ${issue.detail ?? ''}`),
      [],
      label
    );
  }
  // The reported cases among them: Hummi's screens are pictures, and AlertLab
  // has a stock list in its phones.
  assert.ok(examples.has('hummi-cash-gifts') && examples.has('fg-alertlab'), [...examples].join(' '));
});

test("a template's stock screens come with the phones they are in, and a phone with no picture is passed over", () => {
  const phones = (id: string, kind: CreativeAssetKind, lookId: string) =>
    screensOf(buildCreativeBoard(kind, lookId, LOOKS.get(id)!, 't')).map((device) => [device.deviceType, device.frameColor ?? null]);
  // Crypto Portfolio's phones are Android ones in a dark frame, with a stock screen in each.
  assert.deepEqual(phones('fg-crypto-portfolio', 'header', 'showcase'), Array(3).fill(['android-punch-hole', '#12141C']));
  assert.deepEqual(phones('fg-crypto-portfolio', 'search', 'headline-phone'), [['android-punch-hole', '#12141C']]);
  // Darzi Studio's first phone is a picture one pixel across, with its screen
  // drawn in layers over it. The Showcase takes the screens of the others.
  const darzi = screensOf(buildCreativeBoard('header', 'showcase', LOOKS.get('darzi-studio')!, 't'));
  assert.deepEqual(darzi.map(screenOf), ['own', 'own', 'own']);
  // Askadeck has one phone. Switched off in German, it is off in German in
  // every design, and no other language's screen takes its place there.
  const askadeck = ALL.find((template) => template.id === 'askadeck-questions')!;
  const localization = { baseLocale: 'en-US', locales: [{ code: 'de-DE' }] };
  const phone = askadeck.boards.flatMap((board) => board.elements).find((el) => el.type === 'device' && !el.hidden)!;
  const german = askadeck.boards.map((board) => ({
    ...board,
    localization,
    ...(board.elements.includes(phone) ? { localized: { 'de-DE': { [phone.id]: { hidden: true } } } } : {}),
  }));
  const shown = (board: ArtboardState) => screensOf(projectArtboards([board], 'de-DE')[0]);
  assert.deepEqual(german.flatMap((board) => shown(board)), []);
  for (const kind of KINDS) {
    for (const entry of CREATIVE_LOOKS[kind]) {
      const art = { ...buildCreativeBoard(kind, entry.id, readProjectLook(german, 'Askadeck'), 't'), localization };
      assert.deepEqual(shown(art), [], `${kind}/${entry.id}`);
    }
  }
});

// --- what each device shows ------------------------------------------------------

const VIEWS: Record<string, AppStoreView> = {
  iPhone: { device: 'iphone', screen: 'outer', orientation: 'portrait' },
  'Duo outer, upright': { device: 'duo', screen: 'outer', orientation: 'portrait' },
  'Duo outer, sideways': { device: 'duo', screen: 'outer', orientation: 'landscape' },
  'Duo inner, upright': { device: 'duo', screen: 'inner', orientation: 'portrait' },
  'Duo inner, sideways': { device: 'duo', screen: 'inner', orientation: 'landscape' },
  'iPad, upright': { device: 'ipad', screen: 'outer', orientation: 'portrait' },
  'iPad, sideways': { device: 'ipad', screen: 'outer', orientation: 'landscape' },
};

/** The part of the art each screen of App Store Connect's preview shows, everywhere the art is used. */
function windowsOf(board: ArtboardState): { label: string; layout: AppStoreLayout; crop: PixelRect; points: number }[] {
  return Object.entries(VIEWS).flatMap(([label, view]) => {
    const layout = appStoreLayout(view);
    return creativeSpec(board.creativeAsset!).placements.map((placement) => {
      if (placement === 'header') {
        const { box, crop } = heroView(layout, board);
        return { label: `${label}, header`, layout, crop, points: box.width };
      }
      const width = searchCardWidth(layout);
      return { label: `${label}, search`, layout, crop: placementView(board, 'search', { width, height: width / 1.5 }), points: width };
    });
  });
}

const screensOf = (board: ArtboardState) => board.elements.filter((el): el is DeviceFrameElementProps => el.type === 'device');
const textsOf = (board: ArtboardState) => board.elements.filter((el): el is TextElementProps => el.type === 'text');

/** Where the lines of a design's copy end on the right. */
const copyEnd = (board: ArtboardState) => Math.max(...textsOf(board).map((one) => one.position.x + takenWidth(one)));

const share = (layer: ArtboardElement, crop: PixelRect) => {
  const box = boundsOf(layer);
  return sharedArea(box, crop) / (box.width * box.height);
};

function project(device: DeviceType | DeviceType[], count = 5): ArtboardState[] {
  const types = Array.isArray(device) ? device : [device];
  const lines = ['Track every habit in one place', 'See your streak grow', 'Reminders that really help', 'Share it with your friends', 'Your whole year in one view'];
  return Array.from({ length: count }, (_, index) =>
    shot(`s${index}`, [
      text(`t${index}`, lines[index % lines.length], 60),
      text(`u${index}`, 'Simple daily plans that stick', 24, { position: { x: 60, y: 620 } }),
      screen(`d${index}`, types[index % types.length], `asset:${index}`),
    ])
  );
}

function shot(id: string, elements: ArtboardElement[] = [], extra: Partial<ArtboardState> = {}): ArtboardState {
  return {
    id,
    name: id,
    position: { x: 0, y: 0 },
    size: { width: 1206, height: 2622 },
    elements,
    backgroundColor: '#1E1B4B',
    backgroundType: 'solid',
    zoom: 1,
    ...extra,
  };
}

function text(id: string, content: string, fontSize: number, extra: Partial<TextElementProps> = {}): TextElementProps {
  return {
    id,
    type: 'text',
    position: { x: 60, y: 200 },
    size: { width: 1086, height: (fontSize / 0.3) * 1.3 * content.split('\n').length },
    rotation: 0,
    scale: 1,
    content,
    fontSize,
    color: '#FFFFFF',
    fontFamily: 'Bricolage Grotesque',
    fontWeight: '700',
    textAlign: 'left',
    ...extra,
  };
}

function screen(id: string, deviceType: DeviceType = 'iphone-16-pro', screenshotSrc = 'asset:shot'): DeviceFrameElementProps {
  return {
    id,
    type: 'device',
    position: { x: 180, y: 900 },
    size: { width: 846, height: 1800 },
    rotation: 0,
    scale: 1,
    deviceType,
    styleType: 'normal',
    screenshotSrc,
    screenshotObjectFit: 'cover',
    screenshotRect: { left: 0, top: 0, width: 100, height: 100 },
  };
}

function card(id: string, box: Box, extra: Partial<ShapeElementProps> = {}): ShapeElementProps {
  return {
    id,
    type: 'shape',
    shapeType: 'rectangle',
    position: { x: box.x, y: box.y },
    size: { width: box.w, height: box.h },
    rotation: 0,
    scale: 1,
    fillColor: '#FFFFFF',
    strokeColor: '#FFFFFF',
    strokeWidth: 0,
    ...extra,
  };
}

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

const PROJECTS: Record<string, ArtboardState[]> = {
  'nothing in it': [shot('blank')],
  'one iPhone': project('iphone-16-pro', 1),
  'two iPhones': project('iphone-16-pro', 2),
  'three iPhones': project('iphone-16-pro', 3),
  'four iPhones': project('iphone-16-pro', 4),
  'five iPhones': project('iphone-16-pro', 5),
  'older iPhones': project('iphone', 5),
  iPads: project('ipad-pro-13'),
  'one iPad': project('ipad-11', 1),
  watches: project('apple-watch'),
  MacBooks: project('macbook'),
  'two iMacs': project('imac', 2),
  'a MacBook and an iMac': project(['macbook', 'imac']),
  'a watch, then iPhones': project(['apple-watch', 'iphone-16-pro']),
  'iPhones and iPads': project(['iphone-16-pro', 'ipad-pro-13']),
};

/** The designs of every template, and of the projects above. */
function* everyDesign(): Generator<{ label: string; kind: CreativeAssetKind; lookId: string; board: ArtboardState }> {
  yield* designs();
  for (const [name, boards] of Object.entries(PROJECTS)) {
    const look = readProjectLook(boards, 'Habit Garden');
    for (const kind of KINDS) {
      for (const entry of CREATIVE_LOOKS[kind]) {
        yield { label: `${name}: ${kind}/${entry.id}`, kind, lookId: entry.id, board: buildCreativeBoard(kind, entry.id, look, 'p') };
      }
    }
  }
}

test('every device App Store Connect previews shows all of the copy and a good part of a screen', () => {
  for (const { label, lookId, board } of everyDesign()) {
    const screens = screensOf(board);
    assert.equal(screens.length > 0, lookId !== 'wordmark', `${label} has its screens`);
    for (const { label: where, crop } of windowsOf(board)) {
      for (const el of board.elements) {
        if (el.type === 'text') assert.ok(share(el, crop) > 0.999, `${label} on ${where}: "${(el as TextElementProps).content}" is cut`);
      }
      if (screens.length === 0) continue;
      const best = Math.max(...screens.map((one) => share(one, crop)));
      assert.ok(best >= 0.4, `${label} on ${where}: ${Math.round(best * 100)}% of the best screen shows`);
    }
  }
});

test("nothing is under the header's buttons, behind the side bar of an iPhone Duo, or upside down in the strip above", () => {
  for (const { label, kind, board } of everyDesign()) {
    if (kind === 'search') continue;
    const layers = board.elements.map(boundsOf);
    for (const button of iphoneHeaderButtonsFor(board)) {
      assert.ok(layers.every((box) => sharedArea(box, button) === 0), `${label} under a button`);
    }
    for (const { label: where, layout, crop, points } of windowsOf(board).filter((one) => one.label.endsWith('header'))) {
      const pixels = crop.width / points;
      // The bar of buttons down the right edge, as wide as the page keeps clear of it.
      const bar = layout.sideBar ? crop.x + crop.width - layout.sideBar.clearance * pixels : Infinity;
      assert.ok(layers.every((box) => box.x + box.width <= bar + 1), `${label} behind the side bar on ${where}`);
      // The strip mirrors the top of the part this screen shows.
      const { mirror } = heroView(layout, board).box;
      assert.ok(layers.every((box) => box.y >= crop.y + mirror * pixels), `${label} in the strip on ${where}`);
    }
  }
});

test('copy stands level with the middle of the safe area, and lower only where it would reach the strip', () => {
  for (const { label, kind, board } of everyDesign()) {
    const screens = screensOf(board);
    // Over a row or under a wide screen the copy has only the top part of the safe area.
    if (screens.length > 2 || screens.some((one) => one.size.width > one.size.height)) continue;
    const copy = board.elements.filter((el) => el.type === 'text').map(boundsOf);
    const top = Math.min(...copy.map((box) => box.y));
    const middle = (top + Math.max(...copy.map((box) => box.y + box.height))) / 2;
    const safe = safeAreaFor(board)!;
    const off = middle - (safe.y + safe.height / 2);
    if (Math.abs(off) <= 2) continue;
    assert.ok(kind === 'universal' && off > 0, `${label}: the copy is ${Math.round(off)} px off the middle`);
    assert.ok(top < headerClearance(board).top + 12, `${label}: the copy stands low with room over it`);
  }
});

test('a screen and the copy beside it stand as near the middle of a phone as the safe area lets them', () => {
  const look = readProjectLook(project('iphone-16-pro', 1), 'Go');
  const short = { label: 'a short name', board: buildCreativeBoard('header', 'name-phone', { ...look, headline: null, subhead: null }, 's') };
  for (const { label, board } of [...everyDesign(), short]) {
    const screens = screensOf(board);
    if (screens.length !== 1 || screens[0].size.width > screens[0].size.height) continue;
    const screen = boundsOf(screens[0]);
    const safe = safeAreaFor(board)!;
    const start = Math.min(...textsOf(board).map((one) => one.position.x));
    const onLeft = screen.x < start;
    // Inside the safe area, a design looks small on a phone.
    const outside = onLeft ? safe.x - screen.x : screen.x + screen.width - safe.x - safe.width;
    assert.ok(outside >= screen.width * 0.05 - 2, `${label}: the screen reaches ${Math.round(outside)} px out of the safe area`);
    // Further in only until the copy is at the other end of the safe area, or the screen nearly inside it.
    const room = onLeft ? safe.x + safe.width * 0.98 - copyEnd(board) : screen.x - safe.width * 0.09 - copyEnd(board);
    assert.ok(room <= 3 || outside <= screen.width * 0.05 + 2, `${label}: ${Math.round(room)} px to move and ${Math.round(outside)} px outside`);
  }
  // A name of two letters leaves room to spare, so its screen goes as far in as it may.
  const [screen] = screensOf(short.board);
  assert.ok(Math.abs(safeAreaFor(short.board)!.x - screen.position.x - screen.size.width * 0.05) <= 2, `${screen.position.x}`);
});

test('a phone or a tablet comes up from the bottom edge of a header, a watch shows whole, and on search art each stands level with the copy', () => {
  for (const { label, kind, lookId, board } of everyDesign()) {
    if (kind === 'search') {
      const safe = safeAreaFor(board)!;
      for (const box of screensOf(board).map(boundsOf)) {
        if (box.width > box.height) continue;
        assert.ok(Math.abs(box.y + box.height / 2 - safe.y - safe.height / 2) <= 1, `${label}: a screen is not level with the copy`);
      }
    }
    if (kind === 'search' || lookId !== 'name-phone') continue;
    const [one] = screensOf(board);
    const { nativeAspect } = getDeviceDescriptor(one.deviceType);
    if (nativeAspect > 1) continue;
    const views = windowsOf(board).filter((view) => view.label.endsWith('header'));
    if (nativeAspect > 0.8) {
      for (const { label: where, crop } of views) assert.ok(share(one, crop) > 0.999, `${label} on ${where}: the watch is cut`);
    } else {
      const bottom = Math.max(...views.map(({ crop }) => crop.y + crop.height));
      assert.ok(one.position.y + one.size.height > bottom, `${label}: ${one.deviceType} ends above the bottom edge`);
    }
  }
});

test('a row of screens stands clear of the bottom edge of an iPhone or runs well past it, and laptops stand in front of each other', () => {
  for (const { label, lookId, board } of everyDesign()) {
    if (lookId !== 'showcase') continue;
    const shown = iphoneAreaFor(board)!;
    const screens = screensOf(board);
    const front = screens[screens.length - 1];
    if (front.size.width > front.size.height) {
      assert.ok(share(front, shown) > 0.999, `${label}: the front screen is cut`);
      continue;
    }
    for (const box of screens.map(boundsOf)) {
      const past = (box.y + box.height - shown.y - shown.height) / box.height;
      assert.ok(Math.abs(past) > 0.05, `${label}: a screen ends ${Math.round(past * 100)}% of its height from the edge`);
    }
  }
});

test('two screens leave the headline more than half of the safe area between them', () => {
  for (const { label, lookId, board } of everyDesign()) {
    if (lookId !== 'two-phones' || screensOf(board).some((one) => one.size.width > one.size.height)) continue;
    const [headline] = textsOf(board);
    const share = headline.size.width / safeAreaFor(board)!.width;
    assert.ok(share > 0.6, `${label}: ${Math.round(share * 100)}%`);
  }
});

test('a name gives up some of its size to keep the line under it', () => {
  // The name takes two lines here, and at its full size the line under it has no room at 11pt.
  for (const id of ['budgetly-finance', 'coinly-crypto']) {
    const board = buildCreativeBoard('header', 'name-phone', LOOKS.get(id)!, 'n');
    const [name, line] = textsOf(board);
    assert.equal(line?.name, 'Subheadline', id);
    assert.ok(line.fontSize / 0.3 >= minReadableGlyph(board) * 0.99, id);
    assert.ok(name.fontSize > line.fontSize * 1.2, `${id}: ${name.fontSize} over ${line.fontSize}`);
  }
});

test('a headline of one or two lines is set bigger than a longer one, unless that costs the line under it', () => {
  const art = (headline: string, line?: string) => {
    const layers = [text('h', headline, 60), ...(line ? [text('l', line, 24, { position: { x: 60, y: 900 } })] : [])];
    const look = readProjectLook([shot('s', [...layers, screen('d')])], 'Habit Garden');
    const board = buildCreativeBoard('search', 'headline-phone', look, 'h');
    const [head, under] = board.elements.filter((el): el is TextElementProps => el.type === 'text');
    return { glyph: head.fontSize / 0.3, lines: head.content.split('\n').length, line: under?.content ?? null, board };
  };
  const one = art('Move');
  const two = art('Move more every day');
  const three = art('Move\na bit\nmore');
  assert.deepEqual([one, two, three].map(({ lines }) => lines), [1, 2, 3]);
  assert.ok(one.glyph > two.glyph && two.glyph > three.glyph, `${one.glyph}, ${two.glyph}, ${three.glyph}`);
  // At its full size it would leave this line no room, so it gives up as much as the line needs.
  const both = art('Move more every day', 'Daily plans that stick');
  assert.equal(both.line, 'Daily plans that stick');
  assert.equal(both.lines, 2);
  assert.ok(both.glyph < two.glyph && both.glyph > three.glyph, `${both.glyph} with a line under it, ${two.glyph} without`);
  // Laid out again, each is the size it was.
  for (const { board } of [one, two, three, both]) {
    assert.deepEqual(rebuildCreativeBoard(board, [board], { seed: 'x', appName: 'Other' })!.elements, board.elements);
  }
});

test('a screen keeps the shape of its own device, next to one of another shape too', () => {
  for (const [name, boards] of Object.entries(PROJECTS)) {
    const look = readProjectLook(boards, 'Habit Garden');
    for (const kind of KINDS) {
      for (const entry of CREATIVE_LOOKS[kind]) {
        for (const one of screensOf(buildCreativeBoard(kind, entry.id, look, 'a'))) {
          const { nativeAspect } = getDeviceDescriptor(one.deviceType);
          assert.ok(
            Math.abs(one.size.width / one.size.height - nativeAspect) < 0.01,
            `${name}: ${kind}/${entry.id} draws ${one.deviceType} ${one.size.width} x ${one.size.height}`
          );
        }
      }
    }
  }
});

test('the check counts the lines of a piece of type the way the fit did', () => {
  // A layer stores its tracking rounded. In these boxes the name fits on one
  // line by the tracking as it was asked for, and not by the rounded one.
  const face: Face = { fontFamily: 'Arial', fontWeight: '700', lineHeight: 1.08, tracking: -0.02 };
  for (const [size, width] of [[21.2, 469], [33.1, 730], [36.7, 809]]) {
    const { glyph } = fitGlyph('Gildpop AI Art', { width, height: 900 }, { max: size / 0.3, min: 20, maxLines: 1, face });
    const fontSize = Math.round(glyph * 3) / 10;
    const stored = { fontFamily: 'Arial', lineHeight: 1.08, letterSpacing: Math.round(fontSize * -2) / 100, size: { width, height: 900 } };
    const needed = estimatedHeight({ ...text('t', 'Gildpop AI Art', fontSize), ...stored });
    assert.ok(needed < glyph * 1.08 * 1.5, `${width} px wide: ${needed} px tall at ${glyph}`);
  }
});

// --- which screens a design gets --------------------------------------------------

const sources = (board: ArtboardState) =>
  screensOf(board)
    .sort((a, b) => a.position.x - b.position.x)
    .map((one) => one.screenshotSrc);

test('a Showcase sets as many screens as the project has, and repeats one only when there are fewer than three', () => {
  const row = (boards: ArtboardState[]) => sources(buildCreativeBoard('header', 'showcase', readProjectLook(boards, 'Habit Garden'), 'r'));
  // The first screenshot is in the middle, and the others go outwards from it.
  assert.deepEqual(row(project('iphone-16-pro', 7)), ['asset:4', 'asset:2', 'asset:0', 'asset:1', 'asset:3']);
  // With an even number there is no middle, so they read from the left.
  assert.deepEqual(row(project('iphone-16-pro', 4)), ['asset:0', 'asset:1', 'asset:2', 'asset:3']);
  assert.deepEqual(row(project('iphone-16-pro', 3)), ['asset:2', 'asset:0', 'asset:1']);
  // The first is never the one that comes round again.
  assert.deepEqual(row(project('iphone-16-pro', 2)), ['asset:1', 'asset:0', 'asset:1']);
  assert.deepEqual(row(project('iphone-16-pro', 1)), ['asset:0', 'asset:0', 'asset:0']);
  // Three iPads fill the row. Five would come out small.
  assert.deepEqual(row(project('ipad-pro-13')), ['asset:2', 'asset:0', 'asset:1']);
  assert.deepEqual(row(project('macbook')), ['asset:2', 'asset:0', 'asset:1']);
  // A project with no screens yet gets five samples.
  assert.equal(row([shot('blank')]).length, 5);
});

test("the screens come from every artboard, then from the others on one, and all stand the first one's way", () => {
  const devices = (boards: ArtboardState[]) => readProjectLook(boards, 'Habit Garden').devices.map((one) => one.element.screenshotSrc);
  // Two covers with no screen do not cost the project two of its five.
  assert.deepEqual(devices([shot('c1'), shot('c2'), ...project('iphone-16-pro', 6)]), ['asset:0', 'asset:1', 'asset:2', 'asset:3', 'asset:4']);
  // One artboard with three phones on it has three screens to give.
  const three = [screen('a', 'iphone-16-pro', 'asset:a'), screen('b', 'iphone-16-pro', 'asset:b'), screen('c', 'iphone-16-pro', 'asset:c')];
  assert.deepEqual(devices([shot('one', three)]), ['asset:a', 'asset:b', 'asset:c']);
  // With enough artboards, the second phone on one is left where it is.
  assert.deepEqual(devices([shot('one', three), ...project('iphone-16-pro', 2)]), ['asset:a', 'asset:0', 'asset:1']);
  // A laptop in a row of phones would come out tiny.
  assert.deepEqual(devices(project(['iphone-16-pro', 'macbook'], 5)), ['asset:0', 'asset:2', 'asset:4']);
  assert.deepEqual(devices(project(['macbook', 'iphone-16-pro'], 5)), ['asset:0', 'asset:2', 'asset:4']);
  // A stock screen from a template does not decide that over a screenshot of
  // the app. The reported case: a stock phone first, then the app on a Mac.
  const stock = '/data/projects/fg-screens/fg-cards-light.png';
  assert.deepEqual(devices([shot('a', [screen('a', 'iphone-16-pro', stock)]), shot('b', [screen('b', 'macbook', 'asset:mac')])]), ['asset:mac']);
  // With no screenshot of the app, the first stock screen does.
  assert.deepEqual(devices([shot('a', [screen('a', 'iphone-16-pro', stock)]), shot('b', [screen('b', 'macbook', '')])]), [stock]);
});

// --- reading the copy -------------------------------------------------------------

const read = (elements: ArtboardElement[], name = 'Habit Garden') => {
  const { headline, subhead } = readScreenshotCopy(shot('s', elements), name);
  return [headline?.content ?? null, subhead?.content ?? null];
};
const at = (x: number, y: number, extra: Partial<TextElementProps> = {}) => ({ position: { x, y }, ...extra });

test('small words set among the big ones are part of the headline, and a longer line is the one under it', () => {
  assert.deepEqual(
    read([
      text('a', 'Turn', 60, at(60, 200)),
      text('b', 'Your Life', 30, at(60, 440)),
      text('c', 'into a', 24, at(60, 560)),
      text('d', 'Game', 60, at(60, 640)),
      text('e', 'Less scrolling, more doing', 18, at(60, 960)),
    ]),
    // Breaks between big words and small ones mean nothing in one size.
    ['Turn Your Life into a Game', 'Less scrolling, more doing']
  );
  // The line under a headline is not swallowed, however close it is.
  assert.deepEqual(
    read([text('a', 'Sleep deeper\ntonight', 60), text('b', 'Sounds that fade as you do', 24, at(60, 730))]),
    ['Sleep deeper\ntonight', 'Sounds that fade as you do']
  );
  // Another typeface is a badge or a label, not a word of the headline.
  assert.deepEqual(
    read([text('a', 'Sleep deeper', 60), text('b', 'New', 40, at(60, 470, { fontFamily: 'Caveat' }))]),
    ['Sleep deeper', null]
  );
});

test('a layer that is switched off is not read, not set on the art and not checked', () => {
  const off = { hidden: true };
  assert.deepEqual(
    read([text('old', 'Winter is coming', 90, { ...at(60, 60), ...off }), text('a', 'Plan your week', 60, at(60, 400))]),
    ['Plan your week', null]
  );
  const look = readProjectLook(
    [shot('s', [text('a', 'Plan your week', 60), { ...screen('x', 'iphone-16-pro', 'asset:off'), ...off }, screen('y', 'iphone-16-pro', 'asset:on')])],
    'Habit Garden'
  );
  assert.deepEqual(look.devices.map((one) => one.element.screenshotSrc), ['asset:on']);
  const art = { creativeAsset: 'header' as const, size: { width: 3840, height: 1646 } };
  // Nothing is said of the layer. With nothing else on it, the art shows
  // only its background, and the check says that.
  assert.deepEqual(
    checkCreativeView(shot('h', [text('sale', '50% off today', 12, { ...at(0, 0), ...off })], art), null).map((issue) => issue.key),
    ['empty']
  );
});

test("the app name is left out of the headline, unless it is one of the headline's words", () => {
  // A wordmark of another size, over the line and under it.
  assert.deepEqual(read([text('n', 'Somnia', 30, at(60, 60)), text('a', 'Sleep deeper\ntonight', 60)], 'Somnia Sleep'), ['Sleep deeper\ntonight', null]);
  assert.deepEqual(read([text('a', 'Sleep deeper\ntonight', 60), text('n', 'Somnia', 60, at(60, 760))], 'Somnia'), ['Sleep deeper\ntonight', null]);
  // The sentence runs on into it.
  assert.deepEqual(
    read([text('a', 'Your new go-to', 60), text('n', 'trading app', 56, at(60, 460))], 'Trading App'),
    ['Your new go-to\ntrading app', null]
  );
  // A word of the name that says what the app is can be in a headline too.
  assert.deepEqual(
    read([text('a', 'Every', 60, at(60, 200, { size: { width: 560, height: 260 } })), text('f', 'flight', 36, at(700, 260)), text('b', 'in sight', 66, at(60, 420))], 'Jetpeek Flight Tracker'),
    ['Every flight in sight', null]
  );
  // The name in two layers is still the name.
  assert.deepEqual(read([text('a', 'Habit', 90, at(60, 200)), text('b', 'Garden', 50, at(60, 620))]), [null, null]);
});

test('what stands far off on a card is a picture of the app, and what is cut short is not a line', () => {
  const headline = text('a', 'Run further\nevery week', 60);
  const bubble = card('bubble', { x: 60, y: 1500, w: 800, h: 200 });
  // A chat bubble down the screenshot, over the line on the open ground.
  assert.deepEqual(
    read([headline, bubble, text('q', 'Can I run 5K today?', 30, at(90, 1530)), text('b', 'A coach that knows you', 20, at(60, 2300))]),
    ['Run further\nevery week', 'A coach that knows you']
  );
  // The same words in a pill right under the headline are its line.
  assert.deepEqual(
    read([headline, card('pill', { x: 60, y: 740, w: 700, h: 110 }), text('p', 'A coach that knows you', 20, at(90, 750))]),
    ['Run further\nevery week', 'A coach that knows you']
  );
  // A line as big as the headline at the other end of the screenshot is another headline.
  assert.deepEqual(read([headline, text('z', 'Recover well', 60, at(60, 1300))]), ['Run further\nevery week', null]);
  // Three labels in one style say what is on a picture, not what the app does.
  assert.deepEqual(
    read([headline, text('l1', 'Your morning route', 20, at(60, 900)), text('l2', 'Your evening route', 20, at(60, 1300)), text('l3', 'Your weekend route', 20, at(60, 1700))]),
    ['Run further\nevery week', null]
  );
  // "Made by an" / "award-winning team", "2M+" / "people run with it", small print.
  assert.deepEqual(read([headline, text('m', 'Made by an', 20, at(60, 800))]), ['Run further\nevery week', null]);
  assert.deepEqual(read([headline, text('n', '2M+', 30, at(60, 800)), text('p', 'runners with a plan', 20, at(60, 900))]), ['Run further\nevery week', null]);
  assert.deepEqual(read([headline, text('s', 'Prices vary. Other terms may apply.', 20, at(60, 800))]), ['Run further\nevery week', null]);
});

test('a first screenshot with nothing to say leaves the words to the next one that has them', () => {
  const cover = shot('cover', [text('n', 'Habit Garden', 80), text('b', 'App of the Year', 40, at(60, 900))]);
  // A name on a review is two words, so a later screenshot needs three.
  const review = shot('review', [text('r', 'Lily Loren', 60)]);
  const real = shot('real', [text('h', 'Build habits that stick', 60)], { backgroundColor: '#FFFFFF' });
  const copy = readProjectCopy([cover, review, real], 'Habit Garden');
  assert.equal(copy?.headline.content, 'Build habits that stick');
  assert.equal(copy?.board.id, 'real');
  const look = readProjectLook([cover, review, real], 'Habit Garden');
  assert.equal(look.headline?.element.content, 'Build habits that stick');
  // The ground is still the first screenshot's.
  assert.equal(look.ground.backgroundColor, '#1E1B4B');
  // The words come with the translations of the artboard they are on.
  real.localized = { 'de-DE': { h: { content: 'Gewohnheiten, die bleiben', origin: 'manual' } } };
  assert.equal(readProjectLook([cover, review, real], 'Habit Garden').headline?.overrides['de-DE']?.content, 'Gewohnheiten, die bleiben');
});

test('a part of a headline that one language leaves out does not leave its translation unfinished', () => {
  const parts = [text('a', 'Turn', 60, at(60, 200)), text('b', 'AI', 60, at(420, 200)), text('c', 'art into a game', 60, at(60, 460))];
  const look = readProjectLook(
    [
      shot('s', parts, {
        localized: {
          ja: { a: { content: 'アートを' }, b: { hidden: true }, c: { content: 'ゲームに' } },
          fr: { a: { content: 'Faites' }, b: { hidden: true } },
          ko: { a: { hidden: true }, b: { hidden: true }, c: { hidden: true } },
        },
      }),
    ],
    'Gildpop'
  );
  assert.equal(look.headline?.element.content, 'Turn AI\nart into a game');
  assert.equal(look.headline?.overrides.ja?.content, 'アートを\nゲームに');
  assert.equal(look.headline?.overrides.ja?.hidden, undefined);
  // One part has no French at all, so the line is not translated.
  assert.equal(look.headline?.overrides.fr, undefined);
  // Every part is off in Korean, and so is the line.
  assert.equal(look.headline?.overrides.ko?.hidden, true);
});

// --- setting the headline -------------------------------------------------------------

test('a headline in two faces is set in the one most of it wears', () => {
  // "Home Space" is in a script face there, and so is "game".
  for (const [id, family] of [['roomora-home', 'Adamina'], ['gildpop-ai-art', 'Plus Jakarta Sans']] as const) {
    const look = LOOKS.get(id)!;
    assert.equal(look.headline?.element.fontFamily, family, id);
    const [headline] = textsOf(buildCreativeBoard('search', 'headline-phone', look, 'f'));
    assert.equal(headline.fontFamily, family, id);
  }
});

test('a short list gets a line for each item and loses the dots between them, until someone types them', () => {
  const look = LOOKS.get('castique-podcast')!;
  assert.equal(look.headline?.element.content, 'LISTEN · LEARN · RELAX');
  const art = buildCreativeBoard('search', 'headline-phone', look, 'l');
  const [headline] = textsOf(art);
  assert.equal(headline.content, 'LISTEN\nLEARN\nRELAX');
  const typed = { ...art, elements: art.elements.map((el) => (el.id === headline.id ? { ...headline, content: 'LISTEN · LEARN · RELAX' } : el)) };
  const [again] = textsOf(rebuildCreativeBoard(typed, [typed], { seed: 'x', appName: 'Other' })!);
  assert.equal(oneLine(again.content), 'LISTEN · LEARN · RELAX');
});

test('a break typed between two phrases is kept, and a break after every word is not', () => {
  const broken = (content: string) =>
    textsOf(buildCreativeBoard('search', 'headline-phone', readProjectLook([shot('s', [text('h', content, 60), screen('d')])], 'Habit Garden'), 'b'))[0].content;
  assert.equal(broken('Sleep deeper\ntonight'), 'Sleep deeper\ntonight');
  assert.equal(broken('Notes\nthat find you'), 'Notes\nthat find you');
  // Without one it is broken where it can be set biggest.
  assert.equal(broken('Notes that find you'), 'Notes that\nfind you');
  assert.equal(broken('Plan\nyour\nwhole\nweek'), broken('Plan your whole week'));
});

// --- translations -------------------------------------------------------------------

/** The headline of a template and the line under it, in languages that run long, are written without spaces, or get a face of their own. */
const TRANSLATED: Record<string, Record<string, [headline: string, line?: string]>> = {
  'zenfit-yoga': {
    'de-DE': ['Die besten Workouts\nfür dich', 'Fitness-Yoga-App'],
    'fr-FR': ['Les meilleurs exercices\npour vous', 'Appli de yoga et fitness'],
    ru: ['Лучшие тренировки\nдля вас', 'Приложение для фитнес-йоги'],
    'ar-SA': ['أفضل التمارين\nلك', 'تطبيق يوغا ولياقة'],
    ur: ['آپ کے لیے\nبہترین ورزشیں', 'فٹنس یوگا ایپ'],
    hi: ['आपके लिए\nबेहतरीन वर्कआउट', 'फ़िटनेस योगा ऐप'],
    ja: ['あなたに最適な\nワークアウト', 'フィットネスヨガアプリ'],
    'zh-Hans': ['最适合你的\n锻炼', '健身瑜伽应用'],
    ko: ['나에게 딱 맞는\n운동', '피트니스 요가 앱'],
    th: ['ท่าออกกำลังที่ดีที่สุด\nสำหรับคุณ', 'แอปโยคะและฟิตเนส'],
    vi: ['Bài tập tốt nhất\ncho bạn', 'Ứng dụng yoga thể hình'],
  },
  'blogio-articles': {
    'de-DE': ['Erreiche deine Ziele\nSchritt für Schritt', 'Speichere Geschichten, die dich bewegen'],
    'fr-FR': ['Atteignez vos objectifs\nun pas à la fois', 'Enregistrez les histoires qui vous émeuvent'],
    ru: ['Достигайте целей\nшаг за шагом', 'Сохраняйте истории, которые вас трогают'],
    'ar-SA': ['حقق أهدافك\nخطوة بخطوة', 'احفظ القصص التي تؤثر فيك'],
    ur: ['اپنے مقاصد حاصل کریں\nایک وقت میں ایک قدم', 'وہ کہانیاں محفوظ کریں جو آپ کو چھو جائیں'],
    hi: ['अपने लक्ष्य पाएँ\nएक समय में एक कदम', 'वे कहानियाँ सहेजें जो आपको छू जाएँ'],
    ja: ['一歩ずつ\n目標を達成', '心に残る物語を保存'],
    'zh-Hans': ['实现你的目标\n一步一个脚印', '收藏打动你的故事'],
    ko: ['목표를 이루세요\n한 번에 한 걸음씩', '마음을 움직이는 이야기를 저장하세요'],
    th: ['บรรลุเป้าหมาย\nทีละก้าว', 'บันทึกเรื่องราวที่ประทับใจ'],
    vi: ['Đạt mục tiêu của bạn\nTừng bước một', 'Lưu những câu chuyện chạm đến bạn'],
  },
  'mac-pulseform': {
    'de-DE': ['Baue echte Kraft auf', 'Klügere Workouts, bessere Ergebnisse'],
    'fr-FR': ['Développez une vraie force', 'Des séances plus malignes, de meilleurs résultats'],
    ru: ['Развивайте настоящую силу', 'Умнее тренировки, лучше результаты'],
    ja: ['本物の強さをつくる', '賢いトレーニング、確かな成果'],
  },
  'castique-podcast': {
    'de-DE': ['HÖREN · LERNEN · ENTSPANNEN'],
    'fr-FR': ['ÉCOUTER · APPRENDRE · SE DÉTENDRE'],
    ru: ['СЛУШАЙТЕ · УЧИТЕСЬ · ОТДЫХАЙТЕ'],
    ja: ['聴く · 学ぶ · くつろぐ'],
    'zh-Hans': ['聆听 · 学习 · 放松'],
    ko: ['듣기 · 배우기 · 쉬기'],
  },
  nexmind: {
    'de-DE': ['Verstehe komplexe Themen\ndurch einfache KI-Erklärungen'],
    'fr-FR': ['Comprenez des sujets complexes\ngrâce à des explications IA simples'],
    ru: ['Понимайте сложные темы\nс простыми объяснениями ИИ'],
    ja: ['AIのシンプルな説明で\n複雑なテーマを理解'],
    'zh-Hans': ['用简单的AI讲解\n理解复杂话题'],
    ko: ['간단한 AI 설명으로\n복잡한 주제를 이해하세요'],
  },
};

/** A template with its headline and the line under it translated, stored the way the editor stores that. */
function inLanguages(id: string): { boards: ArtboardState[]; appName: string } {
  const template = ALL.find((one) => one.id === id)!;
  const words = TRANSLATED[id];
  const { headline, subhead } = LOOKS.get(id)!;
  const localization = { baseLocale: 'en-US', locales: Object.keys(words).map((code) => ({ code })) };
  const boards = template.boards.map((board) => {
    const localized: NonNullable<ArtboardState['localized']> = {};
    [headline, subhead].forEach((source, part) => {
      if (!source || !board.elements.some((el) => el.id === source.element.id)) return;
      for (const [code, copy] of Object.entries(words)) {
        if (!copy[part]) continue;
        (localized[code] ??= {})[source.element.id] = { content: copy[part], origin: 'auto', sourceHash: hash32(source.element.content) };
      }
    });
    return { ...board, localization, localized };
  });
  return { boards, appName: suggestedAppName(template.name) };
}

/** Every design of the templates above, in all their languages. */
function* translatedDesigns(): Generator<{ label: string; id: string; kind: CreativeAssetKind; lookId: string; board: ArtboardState; boards: ArtboardState[] }> {
  for (const id of Object.keys(TRANSLATED)) {
    const { boards, appName } = inLanguages(id);
    const look = readProjectLook(boards, appName);
    for (const kind of KINDS) {
      for (const entry of CREATIVE_LOOKS[kind]) {
        yield { label: `${id}: ${kind}/${entry.id}`, id, kind, lookId: entry.id, board: buildCreativeBoard(kind, entry.id, look, 't'), boards };
      }
    }
  }
}

test('translations follow the base headline: its words and where they are broken stay as they are without them', () => {
  let smaller = 0;
  for (const { label, id, kind, lookId, board } of translatedDesigns()) {
    const alone = buildCreativeBoard(kind, lookId, LOOKS.get(id)!, 't');
    const lead = textsOf(board)[0];
    const was = textsOf(alone)[0];
    if (lead.name !== 'Headline') continue;
    assert.equal(lead.content, was.content, label);
    // One long word, or a line under it that runs long, can need it a little smaller.
    assert.ok(lead.fontSize <= was.fontSize && lead.fontSize > was.fontSize * 0.85, `${label}: ${was.fontSize} became ${lead.fontSize}`);
    if (lead.fontSize < was.fontSize) smaller += 1;
  }
  assert.ok(smaller <= 2, `${smaller} headlines are smaller for a translation`);
});

test('every language has its own words on the art, broken for the box, and none of them counts as out of date', () => {
  // A list that gets a line for each item loses the dots between them.
  const flat = (content: string) => content.replace(/[\s·]+/g, '');
  for (const { label, id, board } of translatedDesigns()) {
    for (const [code, [headline, line]] of Object.entries(TRANSLATED[id])) {
      const copy = textsOf(board).filter((one) => one.name !== 'App name');
      for (const one of copy) {
        const own = board.localized?.[code]?.[one.id];
        assert.ok(own?.content, `${label}: no ${code}`);
        assert.ok([headline, line ?? ''].map(flat).includes(flat(own.content)), `${label}: ${code} says ${JSON.stringify(own.content)}`);
        assert.equal(own.sourceHash, hash32(one.content), `${label}: ${code} reads as changed since it was translated`);
        assert.ok(own.content.split('\n').length <= 6, `${label}: ${code} has ${own.content.split('\n').length} lines`);
      }
    }
  }
});

test('laying a design out again changes nothing in a project with eleven languages', () => {
  for (const { label, board, boards } of translatedDesigns()) {
    const inProject = { ...board, localization: boards[0].localization };
    const again = rebuildCreativeBoard(inProject, [inProject, ...boards], { seed: 'x', appName: 'Other' })!;
    assert.deepEqual(again, inProject, label);
  }
});

test('a language that leaves the headline out has no say in its size', () => {
  const long = 'Donaudampfschifffahrtsgesellschaftskapitänsmütze';
  const glyph = (ov: ElementLocaleOverride) => {
    const shots = [
      shot('s', [text('h', 'Plan your week', 60), screen('d')], {
        localization: { baseLocale: 'en-US', locales: [{ code: 'de-DE' }] },
        localized: { 'de-DE': { h: ov } },
      }),
    ];
    const board = buildCreativeBoard('search', 'headline-phone', readProjectLook(shots, 'Habit Garden'), 'h');
    return { size: textsOf(board)[0].fontSize, own: board.localized?.['de-DE']?.[textsOf(board)[0].id] };
  };
  const usual = glyph({ content: 'Plane deine Woche' }).size;
  assert.ok(glyph({ content: long }).size < usual * 0.9, 'one that shows it has to fit');
  const off = glyph({ content: long, hidden: true });
  assert.equal(off.size, usual);
  assert.equal(off.own?.hidden, true);
});

test('a language keeps the weight and the colour set for it, and not how far apart its letters and lines were', () => {
  const own = (extra: Partial<ElementLocaleOverride>) => {
    const shots = [
      shot('s', [text('h', 'Plan your week', 60, { letterSpacing: -2 }), screen('d')], {
        localization: { baseLocale: 'en-US', locales: [{ code: 'ar-SA' }] },
        localized: { 'ar-SA': { h: { content: 'خطط لأسبوعك', ...extra } } },
      }),
    ];
    const board = buildCreativeBoard('search', 'headline-phone', readProjectLook(shots, 'Habit Garden'), 'h');
    return board.localized?.['ar-SA']?.[textsOf(board)[0].id];
  };
  const typed = own({ detached: ['fontWeight', 'color', 'lineHeight', 'fontSize'], fontWeight: '400', color: '#FDE68A', lineHeight: 2, fontSize: 80 });
  assert.deepEqual([typed?.detached, typed?.fontWeight, typed?.color], [['fontWeight', 'color'], '400', '#FDE68A']);
  assert.equal(typed?.lineHeight, undefined, 'the design sets its lines itself');
  assert.equal(typed?.fontSize, undefined);
  // Tracking goes by the size of the type it was set for. None is none at any size, and joined letters need that.
  assert.deepEqual(own({ detached: ['letterSpacing'], letterSpacing: 0 })?.detached, ['letterSpacing']);
  assert.equal(own({ detached: ['letterSpacing'], letterSpacing: 3 })?.detached, undefined);
});

/** One design of a project whose one screenshot says `headline` in `fontFamily`, with its words in other languages. */
function translatedHeadline(design: string, headline: string, fontSize: number, fontFamily: string, words: Record<string, string> = {}) {
  const codes = Object.keys(words);
  const languages: Partial<ArtboardState> = codes.length
    ? {
        localization: { baseLocale: 'en-US', locales: codes.map((code) => ({ code })) },
        localized: Object.fromEntries(codes.map((code) => [code, { h: { content: words[code], origin: 'auto' as const } }])),
      }
    : {};
  const [kind, id] = design.split('/') as [CreativeAssetKind, string];
  const look = readProjectLook([shot('s', [text('h', headline, fontSize, { fontFamily }), screen('d')], languages)], 'Habit Garden');
  const board = buildCreativeBoard(kind, id, look, 'h');
  const lead = textsOf(board)[0];
  return { size: lead.fontSize, content: lead.content, in: (code: string) => board.localized?.[code]?.[lead.id]?.content };
}

test('a translation is broken the way that reads best at the size it is drawn, and the box keeps those lines', () => {
  // On two lines the page would draw "Trouvez votre" smaller than three lines let it be, and wrap it again where it likes.
  const calm = { 'de-DE': 'Finde jede Gewohnheit', 'fr-FR': 'Trouvez votre calme pas à pas', ru: 'Найдите свою неделю каждый день' };
  assert.equal(translatedHeadline('search/headline-phone', 'Plan your week', 70, 'Oswald', calm).in('fr-FR'), 'Trouvez\nvotre calme\npas à pas');
  // One long word sets the size, and at that size the words after it fit on one line.
  const care = { 'de-DE': 'Gesundheitsversorgung für die ganze Familie' };
  assert.equal(translatedHeadline('search/headline-phone', 'Sleep better tonight', 40, 'Inter', care).in('de-DE'), 'Gesundheitsversorgung\nfür die ganze Familie');
  // The space between the letters stays the base copy's in px, so a line drawn smaller is a little wider than its size alone says.
  const friends = { 'de-DE': 'Teile jede Gewohnheit', 'fr-FR': 'Partagez votre semaine entre amis', ru: 'Найдите свои цели с друзьями' };
  assert.equal(translatedHeadline('search/two-phones', 'Serious talk at your fingertips', 60, 'Inter', friends).in('fr-FR'), 'Partagez votre\nsemaine entre amis');
});

test('dots between the items of a list stay in a translation when the base copy keeps them', () => {
  const dots = translatedHeadline('search/headline-phone', 'Scan · Split ·\nSettle', 40, 'Inter', {
    'de-DE': 'Scannen · Teilen · Begleichen',
    'fr-FR': 'Scanner · Partager · Régler',
  });
  assert.equal(dots.content, 'Scan · Split ·\nSettle');
  assert.deepEqual([dots.in('de-DE'), dots.in('fr-FR')], ['Scannen ·\nTeilen ·\nBegleichen', 'Scanner ·\nPartager · Régler']);
});

test('the ways to break a translation are tried in turn before the base copy is set smaller', () => {
  const words = { 'de-DE': 'Teile mehr Bücher Schritt für Schritt', 'fr-FR': 'Suivez de grandes idées en toute simplicité', ru: 'Найдите свои деньги за минуты' };
  const long = translatedHeadline('search/two-phones', 'Find your calm', 50, 'Oswald', words);
  const short = translatedHeadline('search/two-phones', 'Find your calm', 50, 'Oswald', { ...words, 'fr-FR': 'Trouvez votre calme' });
  // The long French needs the base copy a size smaller. There the way it would look best in does not fit at a size
  // that reads, and another one does, so it costs no more than that one size.
  assert.equal(long.content, short.content);
  assert.ok(long.size < short.size && long.size > short.size * 0.95, `${long.size} next to ${short.size}`);
  assert.equal(long.in('fr-FR'), 'Suivez\nde grandes idées\nen toute simplicité');
});

// --- colours ------------------------------------------------------------------------

const rgb = (value: string) => parseCssColor(value)!;

/** WCAG 2 contrast ratio, 1 to 21. */
function wcagContrast(a: Rgb, b: Rgb): number {
  const [light, dark] = [wcagLuminance(a), wcagLuminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

test('a gradient is read where the copy sits, and a picture is not guessed at', () => {
  const size = { width: 1000, height: 1000 };
  const board = (angle: number) => ({
    size,
    backgroundColor: '#FFFFFF',
    backgroundType: 'gradient' as const,
    backgroundGradient: { color1: '#000000', color2: '#FFFFFF', angle },
  });
  const ends = (angle: number, area: PixelRect) => {
    const colors = groundColors(board(angle), area).map((color) => Math.round(color.r));
    return [colors[0], colors[colors.length - 1]];
  };
  // 180 degrees runs down, 90 to the right, 0 up.
  assert.deepEqual(ends(180, { x: 0, y: 0, width: 1000, height: 200 }), [0, 51]);
  assert.deepEqual(ends(90, { x: 800, y: 0, width: 200, height: 1000 }), [204, 255]);
  assert.deepEqual(ends(0, { x: 0, y: 0, width: 1000, height: 200 }), [204, 255]);
  assert.equal(groundTone(board(45)), '#808080');
  // A see-through colour lies on white, as it does in the exported picture.
  assert.equal(groundTone({ backgroundColor: 'rgba(0, 0, 0, 0.5)', backgroundType: 'solid' }), '#808080');
  const area = { x: 0, y: 0, width: 1000, height: 1000 };
  assert.deepEqual(groundColors({ size, backgroundColor: '#FFFFFF', backgroundImage: '/photo.jpg' }, area), []);
  assert.deepEqual(groundColors({ size, backgroundColor: 'oklch(0.7 0.1 200)' }, area), []);
});

test('a colour that reads is kept, and one that vanishes gives way to another of the same headline first', () => {
  const white = [rgb('#FFFFFF')];
  const navy = [rgb('#0B1437')];
  // The brand's orange reads well enough on white to keep.
  assert.equal(bigTypeColor(['#EA580C'], white), '#EA580C');
  assert.equal(bigTypeColor(['#FFFFFF', '#EA580C'], white), '#EA580C');
  assert.ok(wcagContrast(rgb(bigTypeColor(['#FFFFFF'], white)), white[0]) > 10);
  assert.ok(wcagContrast(rgb(bigTypeColor(['#0B1437'], navy)), navy[0]) > 10);
  // The small line takes the side of the type over it.
  const underLight = smallTypeColor(null, '#FFFFFF', navy);
  assert.ok(wcagContrast(rgb(underLight), navy[0]) >= 3);
  assert.ok(rgb(underLight).r > 120, underLight);
  const underDark = smallTypeColor('#E5E7EB', '#111827', white);
  assert.ok(wcagContrast(rgb(underDark), white[0]) >= 3, underDark);
  // A mid-tone gives dark type a better ratio than light type that is easier to
  // read: 4 for this brown on orange, 3.2 for white.
  const orange = [rgb('#F05936')];
  assert.ok(wcagContrast(rgb('#491C11'), orange[0]) > wcagContrast(rgb('#FFFFFF'), orange[0]));
  assert.ok(rgb(smallTypeColor(null, '#FFFFFF', orange)).b > 240);
  assert.ok(rgb(smallTypeColor('#FFE7DC', '#FFFFFF', orange)).b > 240);
  assert.ok(rgb(smallTypeColor(null, '#1C0A05', orange)).r < 80);
  // An orange name over tan has a ratio of 2 and melts into it all the same.
  assert.equal(bigTypeColor(['#E4572E', '#3B2A1A'], [rgb('#DCBE94')]), '#3B2A1A');
  // On art that is already there, a soft colour someone chose stays.
  assert.equal(smallTypeColor('#A3A3A3', '#111827', white, true), '#A3A3A3');
  assert.notEqual(smallTypeColor('#A3A3A3', '#111827', white), '#A3A3A3');
  // Nothing to go by over a picture, so nothing is changed.
  assert.equal(bigTypeColor(['#FFFFFF'], []), '#FFFFFF');
  assert.equal(smallTypeColor(null, '#FFFFFF', []), '#FFFFFF');
});

test('type takes the colour that reads on all of the safe area, while that reads where the type is', () => {
  // CV Craft's ground runs from near black at the top to lavender. Its first
  // colour, near black, reads only on the middle, where a name sits, and white
  // reads on all of it.
  const look = LOOKS.get('cvcraft-resume')!;
  assert.deepEqual(look.textColors, ['#17161C', '#FFFFFF']);
  let big = 0;
  for (const kind of KINDS) {
    for (const entry of CREATIVE_LOOKS[kind]) {
      for (const el of buildCreativeBoard(kind, entry.id, look, 't').elements) {
        if (el.type !== 'text' || (el.name !== 'App name' && el.name !== 'Headline')) continue;
        big += 1;
        assert.equal(el.color, '#FFFFFF', `${kind}/${entry.id} ${el.name}`);
      }
    }
  }
  assert.equal(big, 8);
  // Daisynap's blue is lighter at the top of the safe area than under the
  // line below the name, and the line takes a tint that reads on all of it.
  const daisy = buildCreativeBoard('header', 'name-phone', LOOKS.get('daisynap-screen-time')!, 't');
  const tagline = daisy.elements.find((el): el is TextElementProps => el.type === 'text' && el.name === 'Subheadline')!;
  const across = groundColors(daisy, safeAreaFor(daisy)!).map(perceivedLightness);
  assert.ok(Math.min(...across.map((ground) => Math.abs(perceivedLightness(rgb(tagline.color)) - ground))) >= 38, tagline.color);
  // Black to white has no colour for all of it, and type on the dark side takes one for where it is.
  const room = [rgb('#000000'), rgb('#808080'), rgb('#FFFFFF')];
  assert.equal(bigTypeColor(['#F4F5F7'], [rgb('#000000'), rgb('#1A1A1A')], room), '#F4F5F7');
  assert.equal(smallTypeColor('#E5E7EB', '#F4F5F7', [rgb('#000000'), rgb('#1A1A1A')], false, room), '#E5E7EB');
  // Type that reaches past the room onto a ground its colour can't be read on takes one for where it is.
  assert.equal(bigTypeColor(['#FFFFFF', '#111827'], [rgb('#FFFFFF')], [rgb('#0B1437')]), '#111827');
});

test('the line under a name or a headline is on the same side of the ground as that type, and stands out as far as the ground allows', () => {
  const lightness = (color: string) => perceivedLightness(rgb(color));
  let lines = 0;
  for (const { label, board } of designs()) {
    const named = (name: string) => board.elements.find((el): el is TextElementProps => el.type === 'text' && el.name === name);
    const line = named('Subheadline');
    const over = named('Headline') ?? named('App name');
    if (!line || !over) continue;
    // Each where it sits, as the check judges it.
    const below = groundColors(board, boundsOf(line)).map(perceivedLightness);
    const above = groundColors(board, boundsOf(over)).map(perceivedLightness);
    if (below.length === 0) continue;
    lines += 1;
    const least = (color: string) => Math.min(...below.map((ground) => Math.abs(lightness(color) - ground)));
    const middle = (grounds: number[]) => grounds[Math.floor(grounds.length / 2)];
    assert.equal(lightness(line.color) > middle(below), lightness(over.color) > middle(above), `${label}: ${line.color} under ${over.color}`);
    assert.ok(least(line.color) >= 38 || least(line.color) >= least(over.color), `${label}: ${line.color}`);
  }
  assert.ok(lines > 400, `${lines} lines`);
});

test('type that melts into the background is reported, unless something else carries it', () => {
  const art = (elements: ArtboardElement[], extra: Partial<ArtboardState> = {}) =>
    shot('h', elements, { creativeAsset: 'header', size: { width: 3840, height: 1646 }, backgroundColor: '#FFFFFF', ...extra });
  const line = (extra: Partial<TextElementProps> = {}) =>
    text('t', 'Plan your week', 45, { position: { x: 1300, y: 700 }, size: { width: 1200, height: 220 }, color: '#FDFDFD', ...extra });
  const keys = (board: ArtboardState) => checkCreativeView(board, null).map((issue) => issue.key);

  assert.deepEqual(keys(art([line()])), ['faint:t']);
  assert.deepEqual(keys(art([line({ color: '#1F2937' })])), []);
  assert.deepEqual(keys(art([line()], { backgroundColor: '#1E1B4B' })), []);
  // Faded with its own opacity.
  assert.deepEqual(keys(art([line({ color: '#1F2937', opacity: 0.15 })])), ['faint:t']);
  // On a card, over a picture, outlined, or filled with a gradient: only a page could tell.
  const behind = { x: 1200, y: 600, w: 1400, h: 420 };
  assert.deepEqual(keys(art([card('c', behind, { fillColor: '#111827' }), line()])), []);
  assert.deepEqual(keys(art([line(), card('c', behind, { fillColor: '#111827' })])), ['faint:t'], 'a card over the text does not carry it');
  assert.deepEqual(keys(art([card('c', behind, { hidden: true }), line()])), ['faint:t'], 'nor does one that is switched off');
  assert.deepEqual(keys(art([line()], { backgroundImage: '/photo.jpg' })), []);
  assert.deepEqual(keys(art([line({ outlineColor: '#111827', outlineWidth: 3 })])), []);
  assert.deepEqual(keys(art([line({ outlineColor: '#FFFFFF', outlineWidth: 3 })])), ['faint:t']);
  assert.deepEqual(keys(art([line({ fillGradient: { color1: '#111827', color2: '#EA580C', angle: 90 } })])), []);
  // A gradient is judged where the words are: white on its dark end is fine.
  const ground = { backgroundType: 'gradient' as const, backgroundGradient: { color1: '#111827', color2: '#FFFFFF', angle: 180 } };
  assert.deepEqual(keys(art([line({ position: { x: 1300, y: 500 } })], ground)), []);
  assert.deepEqual(keys(art([line({ position: { x: 1300, y: 930 } })], ground)), ['faint:t']);
  assert.equal(vanishesOn(line(), []), false);
});

test('the layer under a line is the one right behind it, not its neighbour and not the text', () => {
  const line = text('t', 'Plan your week', 45, { position: { x: 100, y: 100 }, size: { width: 400, height: 200 } });
  const under = card('under', { x: 50, y: 50, w: 600, h: 400 });
  const back = card('back', { x: 0, y: 0, w: 2000, h: 2000 });
  const beside = card('beside', { x: 700, y: 50, w: 600, h: 400 });
  assert.equal(layerUnder(shot('b', [back, under, beside, line]), line)?.id, 'under');
  assert.equal(layerUnder(shot('b', [back, beside, line, under]), line)?.id, 'back');
  assert.equal(layerUnder(shot('b', [beside, text('other', 'x', 45), line]), line), null);
});

// --- screens that are cut off, and laying a design out again -------------------------

/** The universal design as it was until December 2026: the screen rises under the name, below what any device shows. */
function oldUniversal(look: ProjectLook): ArtboardState {
  const made = buildCreativeBoard('universal', 'name-phone', look, 'old');
  return {
    ...made,
    elements: made.elements.map((el) => (el.type === 'device' ? { ...el, position: { x: 1991, y: 1701 }, size: { width: 1262, height: 2743 } } : el)),
  };
}

test('a screen that only looks in at the edge is reported, and Rebuild design puts it right', () => {
  const boards = project('iphone-16-pro');
  const look = readProjectLook(boards, 'Habit Garden');
  const old = oldUniversal(look);
  const issue = checkCreativeView(old, null).find((one) => one.key === 'cut');
  assert.equal(issue?.title, 'Screen mostly cut off');
  const rebuilt = rebuildCreativeBoard(old, [old, ...boards], { seed: 'n', appName: 'Habit Garden' })!;
  assert.deepEqual(checkCreativeView(rebuilt, null), []);
  assert.deepEqual(rebuilt.elements, buildCreativeBoard('universal', 'name-phone', look, 'old', { keepLines: true }).elements);

  const art = (screens: ArtboardElement[]) => shot('h', screens, { creativeAsset: 'header', size: { width: 3840, height: 1646 } });
  const placed = (id: string, box: Box) => ({ ...screen(id), position: { x: box.x, y: box.y }, size: { width: box.w, height: box.h } });
  const keys = (board: ArtboardState) => checkCreativeView(board, null).map((one) => one.key);
  // One screen on show is enough: the others in a row may run off the sides.
  const peeking = placed('a', { x: 100, y: 1500, w: 600, h: 1300 });
  const showing = placed('b', { x: 1600, y: 700, w: 600, h: 1300 });
  assert.deepEqual(keys(art([peeking])), ['cut']);
  assert.deepEqual(keys(art([peeking, showing])), []);
  assert.deepEqual(keys(art([peeking, { ...showing, hidden: true }])), ['cut'], 'a screen that is switched off shows nothing');
  // A screen far bigger than the header still fills it.
  assert.deepEqual(keys(art([placed('c', { x: -1500, y: -3000, w: 7000, h: 15000 })])), []);
});

test('laying a design out again keeps its screens, its colours and what is switched off', () => {
  for (const [name, boards] of Object.entries(PROJECTS)) {
    const look = readProjectLook(boards, 'Habit Garden');
    for (const kind of KINDS) {
      for (const entry of CREATIVE_LOOKS[kind]) {
        const made = buildCreativeBoard(kind, entry.id, look, 'again');
        const again = rebuildCreativeBoard(made, [made, ...boards], { seed: 'x', appName: 'Other' })!;
        assert.deepEqual(again.elements, made.elements, `${name}: ${kind}/${entry.id}`);
        for (const key of ['backgroundColor', 'backgroundType', 'backgroundGradient', 'backgroundImage'] as const) {
          assert.deepEqual(again[key], made[key], `${name}: ${kind}/${entry.id} ${key}`);
        }
      }
    }
  }

  const boards = project('iphone-16-pro');
  const look = readProjectLook(boards, 'Habit Garden');
  const again = (board: ArtboardState) => rebuildCreativeBoard(board, [board, ...boards], { seed: 'x', appName: 'Other' })!;

  // A row someone took a screen out of keeps the ones that are left, in their order.
  const row = buildCreativeBoard('header', 'showcase', look, 'row');
  const fewer = { ...row, elements: row.elements.filter((el) => !el.id.endsWith('phone-4')) };
  assert.equal(screensOf(again(fewer)).length, 4);
  // A row of five iPads, as the first designs had it, is not cut to the three a new one gets.
  const tablets = readProjectLook(project('ipad-pro-13'), 'Habit Garden');
  assert.equal(screensOf(again(buildCreativeBoard('header', 'showcase', tablets, 'five', { row: 5 }))).length, 5);

  // The eye stays shut on every part, and the part stays where the design has it.
  for (const [kind, lookId] of [['header', 'name-phone'], ['header', 'showcase'], ['search', 'headline-phone'], ['universal', 'wordmark']] as const) {
    const made = buildCreativeBoard(kind, lookId, look, 'eye');
    for (const el of made.elements) {
      const shut = { ...made, elements: made.elements.map((one) => (one.id === el.id ? { ...one, hidden: true } : one)) };
      assert.deepEqual(again(shut).elements, shut.elements, `${kind}/${lookId}: ${el.name} switched off`);
    }
  }

  // Type that vanished when the ground was changed comes back in a colour that shows.
  const header = buildCreativeBoard('header', 'name-phone', look, 'pale');
  const pale = { ...header, backgroundColor: '#FFFFFF' };
  assert.ok(checkCreativeView(pale, null).some((issue) => issue.key.startsWith('faint:')));
  assert.deepEqual(checkCreativeView(again(pale), null), []);
  // A line that is switched off is not checked, so its colour stays as it was.
  const quiet = { ...pale, elements: pale.elements.map((el) => (el.name === 'Subheadline' ? { ...el, hidden: true } : el)) };
  const lineColor = (board: ArtboardState) => textsOf(board).find((el) => el.name === 'Subheadline')!.color;
  assert.deepEqual(checkCreativeView(quiet, null).map((issue) => issue.key), ['faint:cr-pale-header-name']);
  assert.equal(lineColor(again(quiet)), lineColor(quiet));
  assert.notEqual(lineColor(again(pale)), lineColor(pale));
  // On a card of the user's own the colours are theirs to judge.
  const safe = safeAreaFor(pale)!;
  const carried = { ...pale, elements: [card('mine', { x: safe.x, y: safe.y, w: safe.width, h: safe.height }, { fillColor: '#111827' }), ...pale.elements] };
  const colors = (board: ArtboardState) => board.elements.filter((el): el is TextElementProps => el.type === 'text').map((el) => el.color);
  assert.deepEqual(colors(again(carried)), colors(header));
  // A colour the check passes stays, though the gradient comes close to it at
  // the far side of the safe area, away from the words: they are on its dark side.
  const across = { backgroundType: 'gradient' as const, backgroundGradient: { color1: '#111827', color2: '#FFFFFF', angle: 270 } };
  const white = { ...header, ...across, elements: header.elements.map((el) => (el.type === 'text' ? { ...el, color: '#FFFFFF' } : el)) };
  assert.deepEqual(checkCreativeView(white, null), []);
  assert.ok(colors(white).length >= 2);
  assert.deepEqual(colors(again(white)), colors(white));
  // A name tied with a no-break space keeps it, and so its translations.
  const tied = { ...header, elements: header.elements.map((el) => (el.name === 'App name' ? { ...el, content: 'Habit\u00a0Garden' } : el)) };
  assert.equal(textsOf(again(tied)).find((el) => el.name === 'App name')?.content, 'Habit\u00a0Garden');
});

test('laying a design out again keeps the line under the name or the headline, and tells when it could not', () => {
  const again = (board: ArtboardState) => rebuildCreativeBoard(board, [board], { seed: 'x', appName: 'Other' })!;
  const lineOf = (board: ArtboardState) => textsOf(board).find((one) => one.name === 'Subheadline');
  const leadOf = (board: ArtboardState) => textsOf(board).find((one) => one.name !== 'Subheadline')!;
  const content = 'Plan the whole week with your family in one place';
  const without: string[] = [];
  let overWide = 0;
  for (const { label, kind, lookId, board } of designs()) {
    if (lookId === 'showcase' || lookId === 'two-phones' || (kind === 'header' && lookId === 'wordmark')) continue;
    const line = lineOf(board) ?? { ...leadOf(board), id: `cr-t-${kind}-tagline`, name: 'Subheadline', fontWeight: '400' };
    const art = { ...board, localized: undefined, elements: [...board.elements.filter((el) => el !== line), { ...line, content }] };
    const rebuilt = again(art);
    const kept = lineOf(rebuilt);
    assert.equal(lineLeftOut(art, rebuilt), !kept, label);
    if (!kept) {
      without.push(label);
      continue;
    }
    assert.equal(oneLine(kept.content), content, label);
    assert.deepEqual(checkCreativeView(rebuilt, null).filter((issue) => issue.key !== 'example'), [], label);
    assert.deepEqual(again(rebuilt), rebuilt, label);
    const [screen] = screensOf(rebuilt);
    if (!screen || screen.size.width < screen.size.height) continue;
    // Over a wide screen there is less room. The screen starts lower for it.
    overWide += 1;
    const lead = leadOf(rebuilt);
    assert.ok(lead.fontSize > kept.fontSize, `${label}: ${lead.fontSize} over ${kept.fontSize}`);
    assert.ok(kept.position.y + kept.size.height <= screen.position.y, label);
  }
  // A headline that fills the safe area by itself leaves no room for a line.
  assert.ok(without.length <= 4 && without.every((label) => label.endsWith('search/headline-phone')), without.join(', '));
  assert.ok(overWide > 20, `${overWide} over a wide screen`);
});

test('the copy stands beside its screen with room between them, and never over it', () => {
  for (const { label, board } of designs()) {
    const shown = iphoneAreaFor(board)!;
    const copy = board.elements.filter((el) => el.type === 'text').map(boundsOf);
    for (const one of screensOf(board).map(boundsOf)) {
      assert.ok(one.x >= shown.x - 1 && one.x + one.width <= shown.x + shown.width + 1, `${label}: a screen runs off a side`);
      for (const box of copy) assert.equal(sharedArea(one, box), 0, `${label}: a screen over the copy`);
    }
  }
});
