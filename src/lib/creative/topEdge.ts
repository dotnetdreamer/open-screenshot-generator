/**
 * What the top edge of a header is made of.
 *
 * On iPhone and iPad, App Store Connect fills the strip above the header,
 * behind the status bar and the buttons, with a mirror image of the art's top
 * edge. The store listing preview draws it with -webkit-box-reflect. A browser
 * without that draws the art a second time, flipped, and only the layers that
 * reach the top of the part on show need drawing again.
 *
 * The ground alone is not enough. A picture laid over a white artboard as a
 * layer is the top edge of that art, and a strip cut from the ground would
 * come out white above it.
 */

import type { ArtboardElement, ArtboardState, DeviceFrameElementProps } from '@/types/artboard';
import { isDevice3dStyle } from '@/lib/devicePerspective';
import { boundsOf } from './check';
import type { PixelRect } from './specs';

/**
 * Layers that cost too much to draw a second time for one row of pixels: a 3D
 * device spends a WebGL context, a video a decoder. A sound has nothing to draw.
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
    if (costly(layer)) return false;
    const box = boundsOf(layer);
    return (
      box.y < shown.y + depth &&
      box.y + box.height > shown.y &&
      box.x < shown.x + shown.width &&
      box.x + box.width > shown.x
    );
  });
  return { board: { ...board, elements: reaching } };
}
