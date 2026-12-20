/**
 * What App Review and an iPhone screen would say about a creative artboard,
 * before anything is uploaded.
 *
 * The rules are App Review guideline 2.3.14 and the "General policies" on
 * Apple's asset best practices page: no specific or discounted prices, no web
 * addresses, no copyright symbols, no Apple recognitions, nothing about other
 * platforms or stores, no claims Apple cannot verify, and short text. Three more
 * come from the placement itself: keep text inside the art safe area, out from
 * under the back and share buttons iOS floats over a header, and big enough to
 * read at the size an iPhone shows it. The rest are about what comes out on a
 * phone: every line has to fit inside its text box and stand out from the
 * ground, small screens that all sit inside the safe area make a design that
 * looks small, and a screen that is mostly cut off shows nothing of the app.
 *
 * Text is matched with patterns, so this is a lint and not a verdict: it can
 * miss a price written out in words, and "sale" in an app about garage sales
 * is a false alarm. That is why the softer rules are warnings. App Review has
 * the last word either way.
 *
 * Text that runs out of its box is measured the way textFit.ts measures it,
 * because TextElement clips at the box. Without a DOM (a unit test, a script)
 * the line count is estimated instead, by typeFit.ts, the way the designs
 * estimate theirs. Nothing else here reads the page, so a board can be checked
 * on every render.
 */

import type { ArtboardState, TextElementProps } from '@/types/artboard';
import { projectArtboards } from '@/lib/i18n/project';
import { getBaseLocale, getProjectLocales, localizableTextElements } from '@/lib/i18n/localization';
import { localeName } from '@/lib/i18n/locales';
import { onFontsSettled } from '@/lib/fontsSettled';
import { isDevice3dStyle } from '@/lib/devicePerspective';
import { measureTextHeight } from '@/lib/textFit';
import { boundsOf, sharedArea } from './bounds';
import { behindWords, colorsUnknown, hardToRead } from './legible';
import { estimatedHeight, tailsOf } from './typeFit';
import {
  acceptsSize,
  creativeSpec,
  iphoneAreaFor,
  iphoneCropFor,
  iphoneHeaderButtonsFor,
  iphonePointsPerPixel,
  isCreativeAssetKind,
  MIN_READABLE_POINTS,
  safeAreaFor,
  showsNoScreenshot,
  type PixelRect,
} from './specs';

export type CreativeIssueLevel = 'error' | 'warning';

export interface CreativeIssue {
  /** Stable across renders, for React keys. */
  key: string;
  /** An error is something App Review rejects. A warning is worth a look. */
  level: CreativeIssueLevel;
  title: string;
  detail?: string;
  elementId?: string;
}

interface TextRule {
  id: string;
  level: CreativeIssueLevel;
  title: string;
  pattern: RegExp;
}

const TEXT_RULES: TextRule[] = [
  {
    id: 'price',
    level: 'error',
    title: 'No prices or discounts',
    pattern:
      /[$€£¥₹₩₽₺]\s?\d|\d(?:[.,]\d{1,2})?\s?(?:[$€£¥₹₩₽₺]|\b(?:usd|eur|gbp)\b)|\b\d{1,3}\s?%\s?off\b|\bpercent off\b|\bhalf price\b/iu,
  },
  {
    // "Ad-free" and "stress free" are fine; "free download" is a price.
    id: 'offer',
    level: 'warning',
    title: 'Reads like a price or an offer',
    pattern:
      /\bfree (?:download|trial|to (?:play|use|download)|forever|for)\b|\bfor free\b|\bdiscounts?\b|\bsales?\b|\bdeals?\b|\bcoupons?\b|\bpromo codes?\b/iu,
  },
  {
    id: 'url',
    level: 'error',
    title: 'No web addresses',
    pattern: /\bhttps?:\/\/|\bwww\.|\b[a-z0-9-]+\.(?:com|net|org|io|app|co|dev|ai|me|gg|tv|xyz|store|shop)\b/iu,
  },
  {
    id: 'copyright',
    level: 'error',
    title: 'No copyright symbols',
    pattern: /©|\(c\)|\bcopyright\b/iu,
  },
  {
    id: 'apple-recognition',
    level: 'error',
    title: 'No Apple recognitions',
    pattern: /editors?['’]?\s*choice|\b(?:app|game) of the (?:day|week|month|year)\b|\bapple design award|\bapps we love\b|\bfeatured (?:by apple|on the app store|in the app store)/iu,
  },
  {
    id: 'other-platform',
    level: 'error',
    title: 'No other platforms or stores',
    pattern: /\bandroid\b|\bgoogle play\b|\bplay store\b|\bmicrosoft store\b|\bgalaxy store\b|\bappgallery\b|\bamazon appstore\b|\bf-droid\b/iu,
  },
  {
    // Ordinary words too ("clean your windows"), so only worth a look.
    id: 'other-platform-maybe',
    level: 'warning',
    title: 'Mentions another platform',
    pattern: /\bwindows\b|\bsteam\b|\bxbox\b|\bplaystation\b|\bnintendo\b/iu,
  },
  {
    // Rankings, awards, user counts, star ratings, and press logos or "as seen
    // in", none of which a reviewer can check.
    id: 'claim',
    level: 'warning',
    title: 'A claim Apple cannot verify',
    pattern:
      /#\s?1\b|\bno\.?\s?1\b|\bnumber one\b|\bthe best\b|\bbest (?:app|game|tool|way)\b|\bawards?\b|\baward[- ]winning\b|\bfinalist\b|\btop[- ]rated\b|\bmost popular\b|\bworld['’]?s (?:best|first|leading|most)\b|\b\d+(?:[.,]\d+)?\s?(?:k|m|million|thousand)?\+?\s+(?:users|downloads|people|players|reviews)\b|\d\s?(?:k|m|million|thousand|\+|,\d{3})\+?\s+(?:app (?:store )?)?(?:installs|ratings|customers|investors|makers|creators|members|fans|teams|families|students|athletes|artists)\b|\b(?:thousands|millions|billions) of (?:users|downloads|people|players|customers|investors|fans|families|students)\b|\bratings? (?:on|in)\b|\b[1-5](?:[.,]\d)?\s?(?:★|stars?\b)|\bas seen (?:in|on)\b|\bfeatured (?:in|by)\b|\bforbes\b|\bnew york times\b|\btechcrunch\b|\bthe verge\b|\bwall street journal\b|\bwired\b/iu,
  },
];

/**
 * Copy as one line. A screenshot's headline is often broken mid phrase
 * ("APP OF / THE DAY"), and a rule has to see the phrase.
 */
function flat(content: string): string {
  return content.replace(/\s+/g, ' ');
}

/** More words than this stops being "a short phrase". */
const MAX_WORDS = 10;

/**
 * True when copy would draw a rule from this check: an error, or with
 * `strict`, any warning too. The design builder uses it to pass over a
 * screenshot's "App of the day" badge rather than set it as a tagline.
 */
export function breaksStoreRules(content: string, strict = false): boolean {
  const line = flat(content);
  return TEXT_RULES.some((rule) => (strict || rule.level === 'error') && rule.pattern.test(line));
}

/** Short enough for Apple's "short phrase": what the long-copy rule lets through. */
export function isShortPhrase(content: string): boolean {
  return wordCount(content) <= MAX_WORDS;
}

/** A text element's copy, cut to something that fits a list row. */
function snippet(content: string): string {
  const flat = content.replace(/\s+/g, ' ').trim();
  return flat.length > 36 ? `${flat.slice(0, 34).trimEnd()}...` : flat;
}

function overlaps(a: PixelRect, b: PixelRect): boolean {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
}

/** True when `inner` sits inside `outer`, with a little slack for rounding. */
function within(inner: PixelRect, outer: PixelRect): boolean {
  const slack = 2;
  return (
    inner.x >= outer.x - slack &&
    inner.y >= outer.y - slack &&
    inner.x + inner.width <= outer.x + outer.width + slack &&
    inner.y + inner.height <= outer.y + outer.height + slack
  );
}

const neededHeights = new Map<string, number>();

// Measured against a fallback face, a line breaks somewhere else. Forget every
// measurement once a font arrives; the chip checks again at the same moment.
onFontsSettled(() => neededHeights.clear());

function neededHeight(text: TextElementProps): number {
  const key = [
    text.content,
    text.fontFamily,
    text.fontWeight,
    text.fontStyle,
    text.fontSize,
    text.lineHeight,
    text.letterSpacing,
    text.size.width,
    text.scale,
  ].join('\u0000');
  const known = neededHeights.get(key);
  if (known !== undefined) return known;
  // measureTextHeight answers in element units, before scale.
  const measured = measureTextHeight(text, text.content) * (text.scale || 1);
  const needed = measured > 0 ? measured : estimatedHeight(text);
  // Every keystroke in a text layer is a new key.
  if (neededHeights.size > 500) neededHeights.clear();
  neededHeights.set(key, needed);
  return needed;
}

function wordCount(content: string): number {
  return content.trim().split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word)).length;
}

/**
 * One creative artboard as one language shows it. `board` is already projected
 * for `locale` (null for the base language); its `localized` map is still the
 * base board's, which is how a missing translation is told apart from one that
 * happens to read the same.
 */
function checkProjected(board: ArtboardState, locale: string | null, baseLocale: string): CreativeIssue[] {
  if (!isCreativeAssetKind(board.creativeAsset)) return [];
  const spec = creativeSpec(board.creativeAsset);
  const issues: CreativeIssue[] = [];

  if (!acceptsSize(spec.kind, board.size)) {
    issues.push({
      key: 'size',
      level: 'error',
      title: 'Not a size App Store Connect takes',
      detail:
        spec.kind === 'search'
          ? 'Search results art is any 3:2 size from 1920 x 1280 to 3840 x 2560'
          : `${spec.label} art is exactly ${spec.width} x ${spec.height}`,
    });
  }

  const safe = safeAreaFor(board);
  const iphone = iphoneAreaFor(board);
  const buttons = iphoneHeaderButtonsFor(board);
  const pointsPerPixel = iphonePointsPerPixel(board);
  // A layer switched off in the Layers panel is drawn nowhere.
  const texts = board.elements.filter(
    (el): el is TextElementProps => el.type === 'text' && !el.hidden && !!el.content && el.content.trim().length > 0
  );

  for (const text of texts) {
    const quoted = `"${snippet(text.content)}"`;

    const line = flat(text.content);
    for (const rule of TEXT_RULES) {
      if (rule.pattern.test(line)) {
        issues.push({ key: `${rule.id}:${text.id}`, level: rule.level, title: rule.title, detail: quoted, elementId: text.id });
      }
    }

    if (wordCount(text.content) > MAX_WORDS) {
      issues.push({
        key: `long:${text.id}`,
        level: 'warning',
        title: 'Long for a header or search card',
        detail: `${quoted} has ${wordCount(text.content)} words. Apple asks for a short phrase`,
        elementId: text.id,
      });
    }

    // The box rather than the glyphs, which is what the language overlay keeps
    // the text inside, turned the way the canvas turns it.
    const box = boundsOf(text);
    if (safe && !within(box, safe)) {
      // An iPhone shows far more than the safe area, so most text outside it
      // is only at risk on other devices.
      issues.push({
        key: `safe:${text.id}`,
        level: 'warning',
        title: 'Text outside the safe area',
        detail:
          iphone && within(box, iphone)
            ? `${quoted} shows on an iPhone, but other devices can cut it off`
            : `${quoted} is cut off on an iPhone`,
        elementId: text.id,
      });
    }

    // TextElement clips at the top and the bottom of its box, so lines past it
    // never show anywhere. A fifth of a line is let through: that much is the
    // gap between lines. So is a tail that loses less than a fifteenth of an
    // em, which is a stroke's thickness and shows as a flat end at most.
    const glyph = text.fontSize / 0.3;
    const shown = text.size.height * (text.scale || 1);
    const needed = neededHeight(text);
    const tailsCut = (needed - shown) / 2 + tailsOf(text);
    if (needed > shown + Math.max(2, glyph * 0.2) || tailsCut > Math.max(2, glyph / 15)) {
      issues.push({
        key: `clipped:${text.id}`,
        level: 'warning',
        title: 'Text cut off by its box',
        detail: `${quoted} needs a taller box or smaller type`,
        elementId: text.id,
      });
    }

    // iOS floats the back and share buttons over the top corners of what an
    // iPhone shows of a header. Both are clear of the safe area, so this is
    // about text that was moved out of it.
    if (buttons.some((button) => overlaps(box, button))) {
      issues.push({
        key: `button:${text.id}`,
        level: 'warning',
        title: 'Under a button on an iPhone',
        detail: `${quoted} sits where iOS puts the back or share button`,
        elementId: text.id,
      });
    }

    // Against what the letters lie on, rather than all of the box: the
    // ground, and a card or a ring under them, through its hole too. What a
    // picture under the text looks like, only a page could tell, so a line
    // on one is hard to read only where more of it surely can't be read than
    // could go either way (hardToRead). A faint picture, or one behind a
    // see-through card, still shows mostly what is over it or under it, so
    // white type on a white ground over a picture at 5% is lost all the same
    // (colorsBehindWords). A colour that can't be read here is said so,
    // rather than taken to be fine.
    const { colors: behind, unseen } = behindWords(board, text);
    if (behind && hardToRead(text, behind, unseen)) {
      issues.push({
        key: `faint:${text.id}`,
        level: 'warning',
        title: 'Hard to read on this background',
        detail: `${quoted} is almost the same colour as the background`,
        elementId: text.id,
      });
    } else if (behind && colorsUnknown(text, behind)) {
      issues.push({
        key: `colour:${text.id}`,
        level: 'warning',
        title: "Colours can't be checked",
        detail: `${quoted} or the background behind it uses a colour this check can't read. Make sure it stands out`,
        elementId: text.id,
      });
    }

    if (pointsPerPixel) {
      const points = (text.fontSize / 0.3) * pointsPerPixel;
      if (points < MIN_READABLE_POINTS - 1) {
        issues.push({
          key: `small:${text.id}`,
          level: 'warning',
          title: 'Too small to read on an iPhone',
          detail: `${quoted} shows at about ${Math.max(1, Math.round(points))}pt`,
          elementId: text.id,
        });
      }
    }
  }

  // A design drawn to fit the safe area leaves the rest of what an iPhone
  // shows bare, which is how the first designs of this editor came out (issue
  // #46). A screen between the safe area's sides is fine when it is big.
  const screens = board.elements.filter((el) => (el.type === 'device' || el.type === 'video-device') && !el.hidden).map(boundsOf);
  if (safe && iphone && screens.length > 0) {
    const slack = 2;
    const across = screens.every((box) => box.x >= safe.x - slack && box.x + box.width <= safe.x + safe.width + slack);
    const startsInside = screens.some((box) => box.y >= safe.y - slack && box.y < safe.y + safe.height);
    const small = screens.every((box) => sharedArea(box, iphone) < (iphone.width * iphone.height) / 10);
    if (across && startsInside && small) {
      issues.push({
        key: 'screens',
        level: 'warning',
        title: 'Looks small on an iPhone',
        detail:
          screens.length === 1
            ? 'The screen sits inside the safe area. An iPhone shows much more, so there is empty space around the design'
            : 'Every screen sits inside the safe area. An iPhone shows much more, so there is empty space around the design',
      });
    }
  }

  // A screen that only looks in at the edge of the art says nothing about the
  // app. One is enough: the others in a row may run off the sides. A small
  // part of a very big screen can still fill the art.
  const cut = screens.length > 0 && spec.placements.find((placement) => {
    const crop = iphoneCropFor(board, placement)!;
    return screens.every((box) => {
      const onShow = sharedArea(box, crop);
      return onShow < (box.width * box.height) / 3 && onShow < (crop.width * crop.height) / 10;
    });
  });
  if (cut) {
    issues.push({
      key: 'cut',
      level: 'warning',
      title: screens.length === 1 ? 'Screen mostly cut off' : 'Screens mostly cut off',
      detail: `An iPhone shows only a small part of ${screens.length === 1 ? 'it' : 'them'} in ${cut === 'header' ? 'the header' : 'search results'}`,
    });
  }

  // A design puts an example screen in a phone when the project has none of
  // its own, and that is not the app.
  const bare = board.elements.filter((el) => el.type === 'device' && !el.hidden && showsNoScreenshot(el));
  if (bare.length > 0) {
    issues.push({
      key: 'example',
      level: 'warning',
      title: bare.length === 1 ? 'A phone shows no screenshot of your app' : `${bare.length} phones show no screenshot of your app`,
      detail: bare.length === 1 ? 'Put a screenshot of your app in it' : 'Put screenshots of your app in them',
      elementId: bare[0].id,
    });
  }

  // A screenshot moved all the way out of its screen leaves the phone black.
  // A 3D phone draws all of its picture, wherever it is moved.
  const blank = board.elements.filter((el) => {
    if (el.type !== 'device' || el.hidden || showsNoScreenshot(el) || isDevice3dStyle(el.styleType) || !el.screenshotRect) return false;
    const { left, top, width, height } = el.screenshotRect;
    return !(left < 100 && left + width > 0 && top < 100 && top + height > 0);
  });
  if (blank.length > 0) {
    issues.push({
      key: 'offscreen',
      level: 'warning',
      title: blank.length === 1 ? 'A phone shows none of its screenshot' : `${blank.length} phones show none of their screenshots`,
      detail: 'The screenshot is moved out of the screen. Set Screenshot Left and Top back toward 0%',
      elementId: blank[0].id,
    });
  }

  // A language can switch off every line of a design, and a design laid out
  // again can drop the one line a language had left, as a Wordmark has no
  // place for a tagline. The art then shows its background and nothing else.
  const shows = board.elements.some(
    (el) => !el.hidden && (el.type === 'device' || el.type === 'video-device' || el.type === 'image' || el.type === 'video')
  );
  if (texts.length === 0 && !shows) {
    issues.push({
      key: 'empty',
      level: 'warning',
      title: 'Only the background shows',
      detail: 'No words or screens are left in this language. Switch a text layer back on or add a screen',
    });
  }

  // A language that has nothing of its own for a text layer shows the base
  // language's words.
  if (locale && locale !== baseLocale) {
    const own = board.localized?.[locale] ?? {};
    const missing = localizableTextElements(board).filter((el) => !el.hidden && !own[el.id]?.content?.trim());
    if (missing.length > 0) {
      issues.push({
        key: `untranslated:${locale}`,
        level: 'warning',
        title: `Not translated into ${localeName(locale)}`,
        detail:
          missing.length === 1
            ? `${`"${snippet(missing[0].content)}"`} shows in ${localeName(baseLocale)}`
            : `${missing.length} text layers show in ${localeName(baseLocale)}`,
      });
    }
  }

  return issues.sort((a, b) => (a.level === b.level ? 0 : a.level === 'error' ? -1 : 1));
}

export interface LanguageCheck {
  /** null is the base language. */
  locale: string | null;
  label: string;
  issues: CreativeIssue[];
}

/**
 * One creative artboard, checked in every language the project has, base
 * first. A project with no languages gets one entry.
 */
export function checkCreativeBoard(base: ArtboardState[], boardId: string): LanguageCheck[] {
  const baseBoard = base.find((board) => board.id === boardId);
  if (!baseBoard || !isCreativeAssetKind(baseBoard.creativeAsset)) return [];
  const baseLocale = getBaseLocale(base);
  const locales: (string | null)[] = [null, ...getProjectLocales(base).map((entry) => entry.code)];
  return locales.map((locale) => {
    const projected = locale ? projectArtboards(base, locale).find((board) => board.id === boardId) ?? baseBoard : baseBoard;
    return {
      locale,
      label: localeName(locale ?? baseLocale),
      issues: checkProjected(projected, locale, baseLocale),
    };
  });
}

/**
 * The artboard the canvas is drawing, already in the language on screen. It
 * carries its project's language list (mirrored onto every artboard), so the
 * canvas can check it without the rest of the project.
 */
export function checkCreativeView(board: ArtboardState, locale: string | null): CreativeIssue[] {
  if (!isCreativeAssetKind(board.creativeAsset)) return [];
  return checkProjected(board, locale, getBaseLocale([board]));
}

/** Errors and warnings across every language, for a badge. */
export function countIssues(checks: LanguageCheck[]): { errors: number; warnings: number } {
  let errors = 0;
  let warnings = 0;
  for (const check of checks) {
    for (const issue of check.issues) {
      if (issue.level === 'error') errors += 1;
      else warnings += 1;
    }
  }
  return { errors, warnings };
}
