// Which artboards are App Preview artboards, kept out of the video export so
// that code with no browser asks the same question the editor does: `osg
// manifest` reads the numbers in exported file names by it.

import { isCreativeBoard } from '@/lib/creative/specs';
import type { ArtboardState } from '@/types/artboard';

/**
 * True when the project is an App Preview video project: it carries a
 * recording mockup, a raw recording, a gesture hint, an animation or a sound
 * layer. Drives which export dialog the toolbar opens.
 */
export function projectHasVideoContent(artboards: Pick<ArtboardState, 'elements'>[]): boolean {
  return artboards.some((ab) =>
    ab.elements.some(
      (el) =>
        el.type === 'video-device' ||
        (el.type === 'video' && (el.mediaId || el.videoSrc)) ||
        el.type === 'gesture' ||
        el.type === 'audio' ||
        !!el.animation
    )
  );
}

/**
 * An artboard whose output is a video: it moves or plays a sound, and it is
 * not header or search art, which exports as a still even when animated. The
 * screenshot export dialog leaves these out, and out of the numbers it puts in
 * front of the file names.
 */
export function isAppPreviewBoard(board: Pick<ArtboardState, 'elements' | 'creativeAsset'>): boolean {
  return projectHasVideoContent([board]) && !isCreativeBoard(board);
}
