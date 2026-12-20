/**
 * What the top edge of a header is made of.
 *
 * On iPhone and iPad, App Store Connect fills the strip above the header,
 * behind the status bar and the buttons, with a mirror image of the art's top
 * edge. The store listing preview draws that part of the art a second time,
 * flipped, and only the layers that reach it need drawing again, apart from
 * the ones that cost too much to draw twice (costly).
 *
 * The ground alone is not enough. A picture laid over a white artboard as a
 * layer is the top edge of that art, and a strip cut from the ground would
 * come out white above it. A layer counts by where it paints, which for a
 * skewed picture is well above where its box starts.
 */

import type { ArtboardElement, ArtboardState, DeviceFrameElementProps } from '@/types/artboard';
import { isDevice3dStyle } from '@/lib/devicePerspective';
import { paintRect } from '@/lib/spanArtboards';
import type { PixelRect } from './specs';

/**
 * Layers that cost too much to draw a second time for a few rows of pixels: a
 * 3D device spends a WebGL context, a video a decoder. A sound has nothing to draw.
 */
function costly(layer: ArtboardElement): boolean {
  if (layer.type === 'video' || layer.type === 'video-device' || layer.type === 'audio') return true;
  return layer.type === 'device' && isDevice3dStyle((layer as DeviceFrameElementProps).styleType);
}

export interface HeaderTopEdge {
  /** The board with only the layers that reach the top rows of the part on show. */
  board: ArtboardState;
}

/**
 * The top `depth` pixels of `shown`, the part of a header a device shows. A
 * universal image loses some of its top on an iPhone, so the edge starts at
 * `shown.y`, not at the top of the artboard.
 */
export function headerTopEdge(board: ArtboardState, shown: PixelRect, depth: number): HeaderTopEdge {
  const reaching = board.elements.filter((layer) => {
    // A file made elsewhere can leave a layer's size or place out. Such a layer covers nothing.
    if (costly(layer) || !layer.size || !layer.position) return false;
    const paint = paintRect(layer, 0);
    return paint.top < shown.y + depth && paint.bottom > shown.y && paint.left < shown.x + shown.width && paint.right > shown.x;
  });
  return { board: { ...board, elements: reaching } };
}
