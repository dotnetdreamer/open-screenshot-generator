"use client";
import React from 'react';
import { artboardBacking, artboardPaint } from '@/lib/artboardBackground';
import { ArtboardBackgroundImage } from './ArtboardBackgroundImage';
import { elementVisualStyle } from '@/lib/elementStyle';
import { TextElement } from './elements/TextElement';
import { ShapeElement } from './elements/ShapeElement';
import { DeviceFrameElement } from './elements/DeviceFrameElement';
import { ImageElement } from './elements/ImageElement';
import { VideoElement } from './elements/VideoElement';
import { VideoDeviceElement } from './elements/VideoDeviceElement';
import { GestureElement } from './elements/GestureElement';
import type {
  ArtboardElement,
  ArtboardState,
  ImageElementProps,
  DeviceFrameElementProps,
  TextElementProps,
  ShapeElementProps,
  VideoElementProps,
  VideoDeviceElementProps,
  GestureElementProps,
} from '@/types/artboard';
import { NO_SPILL, paintLayers, type BoardSpill } from '@/lib/spanArtboards';
import { isDevice3dStyle } from '@/lib/devicePerspective';

// The read-only render site, shared by every "show me what this looks like"
// surface (the preview dialog, the language proof sheet, the store listing
// mockup). It deliberately uses the same element components as the editor
// canvas, so none of those surfaces can drift from what actually exports.

const noop = () => {};

// Shared with the canvas and the PNG export so the preview cannot disagree
// with what actually renders (including for a half-filled gradient). Laid
// over white, as the export lays it, except an app icon (artboardBacking).
// The white is this box's bottom layer, not a parent's colour, so the edge of
// a scaled board can't show a white line.
export const getArtboardBackgroundStyle = (artboard: ArtboardState): React.CSSProperties => {
  const { backgroundColor, backgroundImage } = artboardPaint(artboard);
  const layers = [backgroundImage, backgroundColor === 'transparent' ? 'none' : `linear-gradient(${backgroundColor}, ${backgroundColor})`];
  return {
    backgroundColor: artboardBacking(artboard),
    backgroundImage: layers.filter((layer) => layer !== 'none').join(', ') || 'none',
  };
};

/**
 * How many WebGL contexts a board costs. Every 3D device element builds its own
 * THREE.WebGLRenderer and Chrome keeps roughly 16 alive before it starts
 * evicting the oldest one, which blanks whatever it evicted — so any surface
 * that mounts many boards at once budgets with this rather than mounting all
 * of them.
 */
export function count3dDevices(board: ArtboardState, spill: BoardSpill = NO_SPILL): number {
  let total = 0;
  // A copy of a neighbour's 3D device builds a renderer of its own as well.
  for (const element of paintLayers(board.elements, spill).map((layer) => layer.element)) {
    if (element.type !== 'device') continue;
    if (isDevice3dStyle((element as DeviceFrameElementProps).styleType)) total += 1;
  }
  return total;
}

/**
 * One element, read-only, wrapped the way the canvas wraps it. Memoised: an
 * app preview playing in the store listing redraws its board every frame, and
 * only the layers that move get new objects (storeCutAt).
 */
const StaticElement = React.memo(function StaticElement({ element, zoom }: { element: ArtboardElement; zoom: number }) {
  return (
    <div
      style={{
        position: 'absolute',
        left: `${element.position.x}px`,
        top: `${element.position.y}px`,
        width: `${element.size.width * element.scale}px`,
        height: `${element.size.height * element.scale}px`,
        transform: `rotate(${element.rotation}deg)`,
        transformOrigin: 'center center',
        // The same shadow, blur and opacity the canvas applies through
        // DraggableElement. This is the other render site, and it is meant to
        // show exactly what exports.
        ...elementVisualStyle(element),
      }}
    >
      {element.type === 'text' && (
        <TextElement
          element={element as TextElementProps}
          onUpdate={noop}
          isSelected={false}
          artboardZoom={zoom * element.scale}
        />
      )}
      {element.type === 'image' && (
        <ImageElement
          element={element as ImageElementProps}
          onUpdate={noop}
          isSelected={false}
        />
      )}
      {element.type === 'shape' && <ShapeElement element={element as ShapeElementProps} />}
      {element.type === 'device' && (
        <DeviceFrameElement
          element={element as DeviceFrameElementProps}
          onUpdate={noop}
          isSelected={false}
        />
      )}
      {element.type === 'video' && (
        <VideoElement
          element={element as VideoElementProps}
          onUpdate={noop}
          isSelected={false}
        />
      )}
      {element.type === 'video-device' && (
        <VideoDeviceElement
          element={element as VideoDeviceElementProps}
          onUpdate={noop}
          isSelected={false}
        />
      )}
      {element.type === 'gesture' && (
        <GestureElement element={element as GestureElementProps} isSelected={false} />
      )}
    </div>
  );
});

// Renders an artboard exactly as it exports: same element components as the
// editor canvas, but read-only and clipped to the artboard bounds. `spill` is
// what neighbouring artboards continue onto this one (computeSpill over the
// same list the artboard came from); without it the artboard shows only its
// own elements.
export function StaticArtboard({
  artboard,
  scale,
  spill = NO_SPILL,
}: {
  artboard: ArtboardState;
  scale: number;
  spill?: BoardSpill;
}) {
  return (
    <div
      style={{
        width: `${artboard.size.width * scale}px`,
        height: `${artboard.size.height * scale}px`,
        overflow: 'hidden',
        flexShrink: 0,
      }}
    >
      <div
        // The canvas marks its own board with `.artboard`; this is the other
        // render site and needs the same marker, so the dark editor palette
        // stops at the artboard edge here too (see globals.css).
        data-artboard-surface=""
        style={{
          width: `${artboard.size.width}px`,
          height: `${artboard.size.height}px`,
          transform: `scale(${scale})`,
          transformOrigin: 'top left',
          position: 'relative',
          overflow: 'hidden',
          pointerEvents: 'none',
          ...getArtboardBackgroundStyle(artboard),
        }}
      >
        <ArtboardBackgroundImage artboard={artboard} />
        {/* Sound layers have nothing to show. Back to front, as the canvas
            stacks them: neighbours' copies set behind, this artboard's own
            elements, neighbours' copies set in front. */}
        {paintLayers(artboard.elements, spill)
          .filter((layer) => layer.element.type !== 'audio')
          .map((layer) => (
            <StaticElement
              key={layer.kind === 'span' ? `span:${layer.copy.key}` : layer.element.id}
              element={layer.element}
              zoom={artboard.zoom}
            />
          ))}
      </div>
    </div>
  );
}
