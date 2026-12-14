/**
 * How a result card sizes and simplifies the boards it shows.
 *
 * Both problems here come from the same place: the deck mixes five different
 * canvas shapes and an unknown number of WebGL contexts, and neither can be
 * handled with a constant.
 */

import type { ArtboardElement, ArtboardState, DeviceFrameElementProps, Size } from '@/types/artboard';
import { isDevice3dStyle } from '@/lib/devicePerspective';
import type { BoardSpill } from '@/lib/spanArtboards';

/**
 * Every card's boards are this tall, so the deck reads as one row of cards.
 *
 * Sized backwards from the dialog: three phone boards at this height plus the
 * card's own padding is about 428px, and three of those cards fit across the
 * 1400px start dialog with room for the gaps. Any taller and the deck drops to
 * two cards a row, which halves how much of the catalog is visible at once.
 */
const DECK_BOARD_HEIGHT = 280;
/**
 * The widest strip of boards a card will show.
 *
 * Two constraints meet here. A phone card has to fit THREE boards, because two
 * reads as a fragment of a design rather than a design. And the widest card,
 * which is a single Mac or feature graphic board, still has to leave three
 * cards across the 1400px dialog. At 280 tall a phone board is 129 wide, so
 * three plus two gaps is 404, and a 406 cap puts every card between 234 and
 * 430px.
 */
const DECK_STRIP_WIDTH = 406;
const BOARD_GAP = 8;
/** A card's padding around its boards (p-3 on both sides). */
const CARD_PADDING = 24;
/** The space between two cards in the deck (gap-4). */
const CARD_GAP = 16;
/**
 * The smallest a card's boards are drawn to keep three cards across. Smaller
 * than this and the copy on a phone board stops reading, so the deck drops
 * to two.
 */
const MIN_SCALE = 0.75;

export interface DeckBoardBox {
  boardHeight: number;
  boardWidth: number;
  boardsShown: number;
}

/**
 * How much smaller than full size the cards are drawn so that three fit
 * across a deck this wide, then two, then one; never larger than full size.
 *
 * Full size assumes the 1400px start dialog, and the dialog is narrower in
 * most windows: in the desktop app's own 1440px window the deck is about
 * 1310px wide, a few pixels short of three full cards, and it showed two a
 * row.
 *
 * Only the boards shrink; the gaps between them and the card's padding keep
 * their size. So the widest a card can be at a scale is its strip less two
 * board gaps, scaled, plus those gaps and the padding: 430px at full size,
 * which a three-board phone card (428px) and a one-board Mac card (430px)
 * both stay within. Two pixels are kept spare, so a card's fractional width
 * never wraps the third one onto the next row.
 */
export function deckScale(deckWidth: number): number {
  if (!(deckWidth > 0)) return 1;
  const fixed = 2 * BOARD_GAP + CARD_PADDING;
  const scaled = DECK_STRIP_WIDTH - 2 * BOARD_GAP;
  for (const columns of [3, 2, 1]) {
    const scale = (deckWidth - 2 - CARD_GAP * (columns - 1) - fixed * columns) / (scaled * columns);
    if (scale >= MIN_SCALE || columns === 1) return Math.max(0.1, Math.min(1, scale));
  }
  return 1;
}

/**
 * Size a card's boards from its own canvas.
 *
 * Sizing by WIDTH, which is the obvious thing, is wrong here: at a fixed 116px
 * wide a phone board is 251px tall and a Mac board is 72px, so a deck holding
 * both looks broken. Height is the shared dimension, so every card lines up and
 * flex-wrap absorbs the differing widths.
 *
 * Checked against the five canvas shapes actually in the catalog: a phone
 * (0.461) gives 138 by 300 and three boards, a Mac (1.6) gives 430 by 269 and
 * one, a watch (0.821) gives 246 by 300 and one, a feature graphic (2.048)
 * gives 430 by 210 and one.
 *
 * `scale` (from deckScale) shrinks the boards, not how many there are: the
 * count is worked out at full size, so a narrower deck shows the same three
 * phone boards, smaller.
 */
export function deckBoardBox(canvas: Size, scale = 1): DeckBoardBox {
  const aspect = canvas.height > 0 ? canvas.width / canvas.height : 0.4614;
  let boardHeight = DECK_BOARD_HEIGHT;
  let boardWidth = boardHeight * aspect;
  if (boardWidth > DECK_STRIP_WIDTH) {
    boardWidth = DECK_STRIP_WIDTH;
    boardHeight = boardWidth / aspect;
  }
  const boardsShown = Math.max(
    1,
    Math.min(3, Math.floor((DECK_STRIP_WIDTH + BOARD_GAP) / (boardWidth + BOARD_GAP)))
  );
  return { boardHeight: boardHeight * scale, boardWidth: boardWidth * scale, boardsShown };
}

/**
 * The same board with its 3D device frames rendered flat.
 *
 * A 3D frame builds its own THREE.WebGLRenderer, and the browser evicts the
 * oldest context once roughly sixteen are alive, blanking whatever it evicted.
 * So a deck has a budget. The important part is what happens to a card that
 * cannot have one: showing it the shipped stock preview instead would hide the
 * user's own screenshots, which is the entire point of the card. Downgrading
 * the frame to the flat renderer keeps the screenshot, the background, the copy
 * and the composition, and gives up only the perspective on the phone body.
 *
 * The test matches `count3dDevices` in StaticArtboard exactly, so the two can
 * never disagree about what costs a context.
 */
export function flattenBoard3d(board: ArtboardState): ArtboardState {
  let changed = false;
  const elements = board.elements.map((element) => {
    const flat = flattenElement3d(element);
    if (flat !== element) changed = true;
    return flat;
  });
  return changed ? { ...board, elements } : board;
}

/** One element for flattenBoard3d: a 3D device frame drawn flat, anything else as it is. */
export function flattenElement3d(element: ArtboardElement): ArtboardElement {
  if (element.type !== 'device') return element;
  const device = element as DeviceFrameElementProps;
  return isDevice3dStyle(device.styleType) ? { ...device, styleType: 'normal' as const } : element;
}

/** What a board drawn with flattenBoard3d shows of its neighbours' elements, their 3D frames drawn flat as well. */
export function flattenSpill3d(spill: BoardSpill): BoardSpill {
  const flat = (copies: BoardSpill['behind']) =>
    copies.map((copy) => ({ ...copy, element: flattenElement3d(copy.element), source: flattenElement3d(copy.source) }));
  return { behind: flat(spill.behind), front: flat(spill.front) };
}
