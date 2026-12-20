// Room for letters that lean out past the end of their line: a slanted "k", the
// tail of a "j", the bowl of an "R" in a handwritten face.
//
// A line ends where the width of its last letter does, and the ink of that
// letter can go on for up to half an em. A text box cuts off copy that has
// grown too tall for it, so it clips. Clipping all four sides also cut those
// letters wherever a line came up to the edge, which a left-aligned one always
// does. Text wraps, so a letter that leans is all that ever gets out at a side,
// and only the top and the bottom have to clip.

import type React from 'react';
import type { TextElementProps } from '@/types/artboard';
import { textGradientCss } from '@/lib/elementStyle';
import { ALL_FONTS } from '@/services/fontService';

/** Matches TextElement: type renders at fontSize / 0.3. */
const DISPLAY_SCALE_FACTOR = 0.3;
/** The farthest a letter leans out, in ems: the "T" of Great Vibes. */
const FARTHEST = 0.5;
/** The same for type in a gradient, whose box grows with it and takes clicks there. Only a few script faces go past it. */
const FARTHEST_IN_A_GRADIENT = 0.25;

const ITALIC = /^(?:italic|oblique)\b/i;

const reachOf = (element: Pick<TextElementProps, 'fontSize'>, ems: number) =>
  element.fontSize > 0 ? Math.ceil((element.fontSize / DISPLAY_SCALE_FACTOR) * ems) : 0;

/**
 * True for type whose letters can lean out past the end of a line: italic or
 * oblique type, a handwritten or script face, and a face the app has no record
 * of, which can be either. The letters of an upright face keep to their lines.
 */
export function typeLeans(element: Pick<TextElementProps, 'fontFamily' | 'fontStyle'>): boolean {
  if (ITALIC.test(element.fontStyle?.trim() ?? '')) return true;
  const family = element.fontFamily?.trim();
  if (!family) return false;
  const font = ALL_FONTS.find((one) => one.family === family);
  return !font || font.category === 'handwriting' || font.fallback === 'cursive';
}

/** How far past the sides of its box a text layer can paint, in artboard px. None for type that does not lean. */
export function textLeanReach(element: Pick<TextElementProps, 'fontSize' | 'fontFamily' | 'fontStyle'>): number {
  return typeLeans(element) ? reachOf(element, FARTHEST) : 0;
}

/**
 * Room to leave around a text layer when it is drawn on its own, in artboard
 * px: as far as a letter of any face can get out of its line, upright or not.
 * The "j" of Georgia hooks back past the start of its line, and the "f" of
 * Times goes on past the end. Room is not reach: what the layer paints on
 * other artboards is textLeanReach's to say.
 */
export function letterRoom(element: Pick<TextElementProps, 'fontSize'>): number {
  return reachOf(element, FARTHEST);
}

/**
 * Text shadows nobody sees, as far out to each side as a letter can lean, for
 * italic type, or null for upright type. A face with no italic of its own is
 * slanted by the browser, and WebKit leaves the slant out of where it counts a
 * line's letters: inside an artboard, which clips, it cut the top of a slanted
 * "k" off straight at the end of its line. A shadow counts, so the slant is
 * painted. Shadows go after an outline's, which paint the same with these.
 */
export function leanShadows(element: Pick<TextElementProps, 'fontSize' | 'fontStyle'>): string | null {
  if (!ITALIC.test(element.fontStyle?.trim() ?? '')) return null;
  const reach = reachOf(element, FARTHEST);
  return reach > 0 ? `${reach}px 0 0 transparent, -${reach}px 0 0 transparent` : null;
}

/**
 * How a text box clips. Safari before 16 cannot clip two sides and leave the
 * others, so there all four do. So does a box while it is edited, because it
 * has to scroll to the caret and one that clips this way does not.
 */
export function textClip(isEditing: boolean): React.CSSProperties {
  const clipsTwoSides = typeof CSS !== 'undefined' && !!CSS.supports?.('overflow-y', 'clip');
  return isEditing || !clipsTwoSides ? { overflowX: 'hidden', overflowY: 'hidden' } : { overflowX: 'visible', overflowY: 'clip' };
}

/**
 * What TextElement adds for type filled with a gradient, or null when it has
 * none. The gradient shows through the letters (background-clip: text), and a
 * background ends where the box does, so letters that lean out would have no
 * colour there. The box reaches out to both sides and its padding grows by the
 * same amount, which leaves the text where it was, and so do the colours
 * (textGradientCss).
 */
export function gradientTextStyle(
  element: Pick<TextElementProps, 'fillGradient' | 'fontSize' | 'size' | 'scale'>,
  padding: number
): React.CSSProperties | null {
  const reach = reachOf(element, FARTHEST_IN_A_GRADIENT);
  const scale = element.scale || 1;
  const fill = textGradientCss(element.fillGradient, {
    width: element.size.width * scale,
    height: element.size.height * scale,
    past: reach,
  });
  if (!fill) return null;
  return {
    backgroundImage: fill,
    WebkitBackgroundClip: 'text',
    backgroundClip: 'text',
    color: 'transparent',
    WebkitTextFillColor: 'transparent',
    margin: `0 -${reach}px`,
    width: `calc(100% + ${reach * 2}px)`,
    padding: `${padding}px ${padding + reach}px`,
  };
}
