"use client";

import type React from 'react';
import { useState, useEffect, useMemo, useRef, useImperativeHandle, forwardRef } from 'react';
import { DraggableElement, type SpanBinding } from './elements/DraggableElement';
import { TextElement } from './elements/TextElement';
import { ShapeElement } from './elements/ShapeElement';
import { DeviceFrameElement } from './elements/DeviceFrameElement';
import { StudioFoldHandle } from './elements/StudioFoldHandle';
import { StudioRotateHandle } from './elements/StudioRotateHandle';
import { ImageElement } from './elements/ImageElement';
import { VideoElement } from './elements/VideoElement';
import { VideoDeviceElement } from './elements/VideoDeviceElement';
import { GestureElement } from './elements/GestureElement';
import { AudioElement } from './elements/AudioElement';
import type { ArtboardState as ArtboardType, ArtboardElement, Point, ElementType, ShapeType, DeviceType, DeviceFrameElementProps, ImageElementProps, ShapeElementProps, TextElementProps, VideoElementProps, VideoDeviceElementProps, GestureElementProps, GestureType, AudioElementProps, ElementSelectModifiers } from '@/types/artboard';
import { useToast } from '@/hooks/use-toast';
import { artboardBacking, artboardPaint } from '@/lib/artboardBackground';
import { ArtboardBackgroundImage } from './ArtboardBackgroundImage';
import { measureTextHeight } from '@/lib/textFit';
import { cn } from '@/lib/utils';
import { artboardTimeline } from '@/lib/video/timeline';
import { PREVIEW_SCENE_DRAG_TYPE } from '@/lib/previewScenes';
import { CREATIVE_LOOK_DRAG_TYPE } from '@/lib/creative/paletteDrag';
import { getPlayback, stopPlayback, togglePlayback, usePlaybackRunning, usePlaybackTransport } from '@/lib/video/playback';
import { ArtboardToolbar } from './ArtboardToolbar'; // Import the new toolbar
import { CreativeSafeAreaOverlay } from './creative/CreativeSafeAreaOverlay';
import { AppIconGuidesOverlay } from './appIcon/AppIconGuidesOverlay';
import { AppIconBoardBadge } from './appIcon/AppIconBoardBadge';
import { isIconBoard } from '@/lib/appIcon/specs';
import { CreativeBoardBadge } from './creative/CreativeBoardBadge';
import { Input } from '@/components/ui/input';
import { EditIcon } from 'lucide-react';
import {
  boundsIntersect,
  elementVisualBounds,
  expandGroups,
  hasCanvasBox,
  moveElements,
} from '@/lib/elementGeometry';
import { NO_SPILL, paintLayers, spansArtboards, type BoardSpill, type SpanCopy } from '@/lib/spanArtboards';
import { isStudioStyle, studioModelFor } from '@/lib/device3dStudio';

/**
 * What a span copy needs from the canvas. The copy is drawn here, but its
 * element lives on another artboard, so selecting, moving and editing it all
 * go to that artboard instead (see src/lib/spanArtboards.ts).
 */
export interface SpanHost {
  /** The selection, which a copy shows whenever its element is part of it. */
  activeArtboardId: string | null;
  selectedElementIds: string[];
  /**
   * Every artboard each continuing element shows on, its own first. Such an
   * element plays to whichever of them is previewing, so its halves move
   * together.
   */
  spanBoards: ReadonlyMap<string, string[]>;
  /** The pointer in one artboard's pixels, with the gaps between artboards taken out. */
  pointerToBoard: (boardId: string, clientX: number, clientY: number) => Point | null;
  select: (copy: SpanCopy, modifiers: ElementSelectModifiers) => void;
  /** A finished drag, resize or rotate of the copy, in the drawing artboard's coordinates. */
  update: (copy: SpanCopy, element: ArtboardElement) => void;
  /** An edit made inside the copy (inline text, an upload), in the drawing artboard's coordinates. */
  patch: (copy: SpanCopy, updates: Partial<ArtboardElement>) => void;
  remove: (copy: SpanCopy) => void;
  /** The copy is leading a drag of several layers selected on its own artboard. */
  dragDelta: (copy: SpanCopy, dx: number, dy: number) => void;
  dragCommit: (copy: SpanCopy, dx: number, dy: number) => void;
}

/**
 * How far a press has to travel before it is a marquee rather than a click on
 * empty board. Matches the drag threshold DraggableElement uses, so the two
 * gestures arm at the same distance.
 */
const MARQUEE_THRESHOLD_PX = 3;

interface ArtboardProps {
  artboard: ArtboardType;
  /**
   * A palette tile dropped on this board, handed to the layout so a drop adds
   * the way a click does (handleAddElementToArtboard, which waits for a library
   * picture to download first). Without it the board adds the element itself.
   */
  onDropPaletteElement?: (type: ElementType, subType: ShapeType | DeviceType | undefined, point: { x: number; y: number }, styleProps?: Record<string, any>) => void;
  isSelected: boolean; 
  onUpdateArtboardElements: (elements: ArtboardElement[]) => void;
  onUpdateArtboardDetails: (updatedDetails: Partial<ArtboardType>) => void;
  onSelectArtboard: () => void;
  globalZoom: number;
  selectedElementId: string | null;
  setSelectedElementId: (id: string | null, modifiers?: ElementSelectModifiers) => void;
  /** Every selected layer on this board, when it is the active one. */
  selectedElementIds: string[];
  /** Replace the selection with exactly these layers, which is what a marquee reports. */
  onSetSelection: (ids: string[]) => void;
  // Props for the ArtboardToolbar
  onAddNewArtboard: () => void;
  onDuplicateArtboard: (artboardId: string) => void;
  onDeleteArtboard: (artboardId: string) => void;
  onMoveArtboard: (artboardId: string, direction: 'left' | 'right') => void;
  onTranslateArtboard?: (artboardId: string) => void;
  onExportArtboard?: (artboardId: string) => void;
  canDeleteArtboard: boolean;
  canMoveArtboardLeft: boolean;
  canMoveArtboardRight: boolean;
  /**
   * What the other people in a live session are doing on this board.
   *
   * A render function rather than a node, because the only sane place to draw a
   * peer's ring is inside the board's own coordinate space, and how big a
   * screen pixel is in there is something only this component measures
   * (`screenScale` below). Absent outside a session, which is the usual case.
   */
  renderCollabOverlay?: (context: { screenScale: number }) => React.ReactNode;
  /**
   * Elements of other artboards that continue onto this one. Drawn here and
   * clipped here, in front of or behind this artboard's own elements.
   */
  spill?: BoardSpill;
  /**
   * Present when there is more than one artboard, which is when an element can
   * continue onto another. Absent, every element stays on its own artboard.
   */
  spanHost?: SpanHost;
  /**
   * The language the canvas is showing, null for the base one. An App Store
   * header or search artboard checks itself in it.
   */
  activeLocale?: string | null;
}

export interface ArtboardRef {
  /**
   * Adds an element at `dropPosition`, a point on the screen, or at
   * `boardPosition`, a point on this artboard (boardPointAt), which wins.
   */
  addElement: (type: ElementType, subType?: ShapeType | DeviceType, dropPosition?: Point, styleProps?: Record<string, any>, boardPosition?: Point) => string | undefined;
  /**
   * A point on the screen as a point on this artboard, at the zoom and scroll
   * of this moment. An add that waits for its picture keeps the drop this way,
   * so zooming or scrolling meanwhile doesn't move where it lands.
   */
  boardPointAt: (clientPoint: Point) => Point | null;
  deleteElementByIdG: (elementId: string) => void;
  /**
   * Move the rest of this artboard's selection while a copy drawn on another
   * artboard leads the drag. The same calls a leader on this artboard makes.
   */
  followSelectionDrag: (dx: number, dy: number, leaderId: string) => void;
  commitSelectionDrag: (dx: number, dy: number, leaderId: string) => void;
}

/**
 * A board's toolbar or name, kept sharp at any canvas zoom. Both sit in the
 * zoomed layer the boards are in, which WebKit (the Mac app and Safari) draws
 * at 100% and then stretches by the zoom. This box is a layer of its own
 * (will-change), shrunk by the zoom so that the board layer's scale brings it
 * back to 1:1 on screen. Inside it, CSS zoom lays the content out at the
 * zoomed size, so it is drawn at the size it is shown at. The box stays where
 * its content is in the board's markup, which keeps the page order, and with
 * it the Tab order, board by board. WebKit does not zoom a gap or a corner
 * radius written in rem inside CSS zoom, so globals.css gives the ones used in
 * here in px.
 */
function SharpAtZoom({
  boardId,
  zoom,
  width,
  className,
  children,
}: {
  boardId: string;
  zoom: number;
  /** The board's width on the canvas at 100%: the box the content is laid out against. */
  width: number;
  /** Where the box sits in the board's wrapper, as positioning classes. */
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div
      data-artboard-chrome={boardId}
      className={cn('absolute left-0 z-10', className)}
      style={{ transform: `scale(${1 / zoom})`, transformOrigin: 'top left', willChange: 'transform' }}
    >
      <div className="relative" style={{ zoom, width: `${width}px` }}>
        {children}
      </div>
    </div>
  );
}

export const Artboard = forwardRef<ArtboardRef, ArtboardProps>(({ 
  artboard, 
  onDropPaletteElement,
  isSelected, 
  onUpdateArtboardElements,
  onUpdateArtboardDetails,
  onSelectArtboard, 
  globalZoom,
  selectedElementId,
  setSelectedElementId,
  selectedElementIds,
  onSetSelection,
  onAddNewArtboard,
  onDuplicateArtboard,
  onDeleteArtboard,
  onMoveArtboard,
  onTranslateArtboard,
  onExportArtboard,
  canDeleteArtboard,
  canMoveArtboardLeft,
  canMoveArtboardRight,
  renderCollabOverlay,
  spill = NO_SPILL,
  spanHost,
  activeLocale = null,
}, ref) => {
  const [elements, setElements] = useState<ArtboardElement[]>(artboard.elements);
  const artboardDivRef = useRef<HTMLDivElement>(null);
  const { toast } = useToast();
  
  // State for artboard renaming
  const [isEditingName, setIsEditingName] = useState(false);
  const [editingName, setEditingName] = useState(artboard.name);
  const nameInputRef = useRef<HTMLInputElement>(null);

  // Use a ref to track client-side initialization
  const isClientInitialized = useRef(false);

  /**
   * The rubber band, in artboard pixels, while one is being dragged.
   *
   * Mouse and pen only. The board deliberately sets no `touch-action`, because
   * that is what lets one finger scroll the canvas over a board, and claiming
   * the gesture here would cost that everywhere. The Layers panel is the way to
   * pick several layers with a finger.
   */
  const [marquee, setMarquee] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  // Set once a band has travelled far enough to count, and read by the click
  // that follows the release.
  const suppressNextClickRef = useRef(false);
  const selectedIdsRef = useRef(selectedElementIds);
  selectedIdsRef.current = selectedElementIds;
  
  // Focus input when editing starts
  useEffect(() => {
    if (isEditingName && nameInputRef.current) {
      nameInputRef.current.focus();
      nameInputRef.current.select();
    }
  }, [isEditingName]);

  // Update local editing name when artboard name changes
  useEffect(() => {
    setEditingName(artboard.name);
  }, [artboard.name]);

  const handleDoubleClickName = () => {
    setIsEditingName(true);
    setEditingName(artboard.name);
  };

  const handleNameSubmit = () => {
    if (editingName.trim() && editingName.trim() !== artboard.name) {
      onUpdateArtboardDetails({ name: editingName.trim() });
    }
    setIsEditingName(false);
  };

  const handleNameCancel = () => {
    setEditingName(artboard.name);
    setIsEditingName(false);
  };

  const handleNameKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      handleNameSubmit();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      handleNameCancel();
    }
  };

  // Function to get background style that handles CSS variables properly.
  // artboardPaint also repairs a half-filled gradient: an incomplete one
  // computes to background-image:none, which is how a board ends up rendering
  // (and exporting) flat white with nothing reporting an error.
  const getBackgroundStyle = (): React.CSSProperties => artboardPaint(artboard);

  const [backgroundStyle, setBackgroundStyle] = useState<React.CSSProperties>(getBackgroundStyle());

  useEffect(() => {
    // Mark as initialized on client-side
    isClientInitialized.current = true;
    
    setElements(artboard.elements);

    // Compute background style based on artboard settings
    setBackgroundStyle(artboardPaint(artboard));
  }, [artboard.elements, artboard.backgroundType, artboard.backgroundColor, artboard.backgroundGradient]);

  // Our own handle on the API below. The drop handler needs it, and it cannot
  // read `ref`: CanvasArea passes a CALLBACK ref (it files each board into a
  // map by id), so `ref` here is a function and `ref.current` is forever
  // undefined. A drop used to test exactly that and silently do nothing, which
  // is why a tile could only be added by clicking it.
  const selfRef = useRef<ArtboardRef | null>(null);

  useImperativeHandle(ref, () => {
    const api: ArtboardRef = {
    boardPointAt: (clientPoint: Point) => {
      // The board's box on screen carries the 0.3 display scale and every
      // canvas zoom above it, so its size against the artboard's is the scale.
      const artboardRect = artboardDivRef.current?.getBoundingClientRect();
      if (!artboardRect || artboardRect.width <= 0 || artboardRect.height <= 0) return null;
      return {
        x: ((clientPoint.x - artboardRect.left) * artboard.size.width) / artboardRect.width,
        y: ((clientPoint.y - artboardRect.top) * artboard.size.height) / artboardRect.height,
      };
    },
    addElement: (type: ElementType, subType?: ShapeType | DeviceType, dropPosition?: Point, styleProps?: Record<string, any>, boardPosition?: Point) => {
      let newElementX = artboard.size.width / 2 - 50;
      let newElementY = artboard.size.height / 2 - 25;
      const at = boardPosition ?? (dropPosition ? api.boardPointAt(dropPosition) : null);
      if (at) {
        newElementX = at.x - 50;
        newElementY = at.y - 25;
      }
      
      newElementX = Math.max(0, Math.min(newElementX, artboard.size.width - 100));
      newElementY = Math.max(0, Math.min(newElementY, artboard.size.height - 50));

      // Which palette tile this came from (see lib/libraryIds.ts). Rides in with
      // styleProps and sticks to the element so the Properties panel can name
      // the library item behind the layer.
      const libraryId = typeof styleProps?.libraryId === 'string' ? styleProps.libraryId : undefined;

      const newElementBase = {
        id: `el_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`,
        position: { x: newElementX, y: newElementY },
        rotation: 0,
        scale: 1,
        ...(libraryId ? { libraryId } : {}),
        // Whatever the user pushes past a side edge carries on onto the
        // artboard beside it. Stamped on the element rather than read as a
        // default, because an element without the flag (a template's, an
        // agent's, one from an older project) stays cut off at its edge. A
        // sound has no box to carry anywhere.
        ...(type !== 'audio' ? { spanArtboards: true } : {}),
      };

      let newElementToAdd: ArtboardElement | null = null;

      if (type === 'text') {
        // Increase default font size to account for scaling
        const textDefaults = {
          content: 'New Text',
          fontSize: 48, // Increased from 16 to be more visible at 0.3 scale
          fontFamily: 'Arial',
          scale: 1,
          lineHeight: 1.2,
        };
        // 48pt renders at 160px (fontSize / 0.3), so the old 400x100 box clipped
        // its own placeholder. Measure instead of guessing again: the box is
        // whatever one line of the default text actually needs.
        const textWidth = 700;
        const measured = measureTextHeight(
          { ...textDefaults, size: { width: textWidth, height: 0 } },
          textDefaults.content
        );
        const textSize = { width: textWidth, height: Math.ceil(measured) || 200 };
        newElementToAdd = {
          ...newElementBase,
          position: {
            x: Math.max(0, Math.min(newElementBase.position.x, artboard.size.width - textSize.width)),
            y: Math.max(0, Math.min(newElementBase.position.y, artboard.size.height - textSize.height)),
          },
          type: 'text',
          content: textDefaults.content,
          fontSize: textDefaults.fontSize,
          color: '#333333',
          fontFamily: textDefaults.fontFamily,
          size: textSize,
        } as TextElementProps;
      } else if (type === 'image') {
        const imageProps: ImageElementProps = {
          ...newElementBase,
          type: 'image',
          size: { width: 400, height: 300 },  // Default image size
          objectFit: 'cover' as const,
          opacity: 1,
          borderRadius: 0,
          // Transform properties with default values
          skewX: 0,
          skewY: 0,
          perspectiveX: 0,
          perspectiveY: 0,
          matrix3d: '',
        };
        // Palette presets (Images library) provide a ready-made asset
        if (styleProps) {
          if (typeof styleProps.imageSrc === 'string') {
            imageProps.imageSrc = styleProps.imageSrc;
            imageProps.objectFit = 'contain';
          }
          if (typeof styleProps.imageAlt === 'string') {
            imageProps.imageAlt = styleProps.imageAlt;
          }
          if (typeof styleProps.name === 'string' && styleProps.name) {
            imageProps.name = styleProps.name;
          }
          if (styleProps.defaultSize?.width && styleProps.defaultSize?.height) {
            imageProps.size = { width: styleProps.defaultSize.width, height: styleProps.defaultSize.height };
          }
        }
        newElementToAdd = imageProps;
      } else if (type === 'video') {
        const videoProps: VideoElementProps = {
          ...newElementBase,
          type: 'video',
          size: { width: 500, height: 900 }, // portrait recording footprint
          objectFit: 'cover' as const,
          opacity: 1,
          borderRadius: 0,
        };
        if (styleProps) {
          if (typeof styleProps.videoSrc === 'string') videoProps.videoSrc = styleProps.videoSrc;
          if (typeof styleProps.name === 'string' && styleProps.name) videoProps.name = styleProps.name;
          if (styleProps.defaultSize?.width && styleProps.defaultSize?.height) {
            videoProps.size = { width: styleProps.defaultSize.width, height: styleProps.defaultSize.height };
          }
        }
        newElementToAdd = videoProps;
      } else if (type === 'video-device') {
        const videoDevice: VideoDeviceElementProps = {
          ...newElementBase,
          type: 'video-device',
          deviceType: (subType as DeviceType) || 'iphone-15-pro',
          size: { width: 520, height: 1040 }, // 0.5-aspect box, like the screenshot mockups
          objectFit: 'cover',
        };
        if (typeof styleProps?.frameColor === 'string') videoDevice.frameColor = styleProps.frameColor;
        if (typeof styleProps?.notchColor === 'string') videoDevice.notchColor = styleProps.notchColor;
        if (typeof styleProps?.frameOpacity === 'number') videoDevice.frameOpacity = styleProps.frameOpacity;
        if (styleProps?.frameStyle === 'solid' || styleProps?.frameStyle === 'outline') {
          videoDevice.frameStyle = styleProps.frameStyle;
        }
        if (typeof styleProps?.name === 'string' && styleProps.name) videoDevice.name = styleProps.name;
        if (styleProps?.defaultSize?.width && styleProps?.defaultSize?.height) {
          videoDevice.size = { width: styleProps.defaultSize.width, height: styleProps.defaultSize.height };
        }
        // Center devices by their real size (click) or clamp fully inside the
        // artboard (drop) — the generic drop position assumes small elements.
        if (!dropPosition) {
          videoDevice.position = {
            x: Math.max(0, (artboard.size.width - videoDevice.size.width) / 2),
            y: Math.max(0, (artboard.size.height - videoDevice.size.height) / 2),
          };
        } else {
          videoDevice.position = {
            x: Math.max(0, Math.min(videoDevice.position.x, artboard.size.width - videoDevice.size.width)),
            y: Math.max(0, Math.min(videoDevice.position.y, artboard.size.height - videoDevice.size.height)),
          };
        }
        newElementToAdd = videoDevice;
      } else if (type === 'gesture') {
        const gestureProps: GestureElementProps = {
          ...newElementBase,
          type: 'gesture',
          gestureType: (styleProps?.gestureType as GestureType) || 'tap',
          color: typeof styleProps?.color === 'string' ? styleProps.color : '#ffffff',
          size: { width: 160, height: 160 },
          gestureRepeat: true,
        };
        if (typeof styleProps?.name === 'string' && styleProps.name) gestureProps.name = styleProps.name;
        if (styleProps?.defaultSize?.width && styleProps?.defaultSize?.height) {
          gestureProps.size = { width: styleProps.defaultSize.width, height: styleProps.defaultSize.height };
        }
        newElementToAdd = gestureProps;
      } else if (type === 'audio') {
        // Nothing is drawn, so there is no box to place. The file, when the
        // caller already has one, rides in with styleProps.
        const audioProps: AudioElementProps = {
          ...newElementBase,
          type: 'audio',
          position: { x: 0, y: 0 },
          size: { width: 0, height: 0 },
          name: typeof styleProps?.name === 'string' && styleProps.name ? styleProps.name : 'Sound',
        };
        if (typeof styleProps?.mediaId === 'string') audioProps.mediaId = styleProps.mediaId;
        if (typeof styleProps?.durationSeconds === 'number') audioProps.durationSeconds = styleProps.durationSeconds;
        if (typeof styleProps?.startTime === 'number' && styleProps.startTime > 0) audioProps.startTime = styleProps.startTime;
        newElementToAdd = audioProps;
      } else if (type === 'shape' && subType) {
        const shapeProps: Partial<ShapeElementProps> = {
          type: 'shape',
          shapeType: subType as ShapeType,
          fillColor: '#5F9EA0',
          strokeColor: '#333333',
          strokeWidth: 0,
          size: { width: 300, height: 300 },  // Increased from 100x100
          fillOpacity: 1, // Initialize with full opacity
        };

        // Add shape-specific properties based on subType
        if (subType === 'rectangle') {
          shapeProps.borderRadius = 0;
          shapeProps.borderRadiusType = 'uniform';
        } else if (subType === 'star') {
          shapeProps.customPoints = 5;
        } else if (subType === 'circle') {
          shapeProps.innerRadius = 0; // Initialize inner radius for circle
        } else if (subType === 'diamond') {
          shapeProps.innerRadius = 0; // Initialize inner radius for diamond
        }

        // Merge palette-provided props (library elements: customPath, clipPath, specialProps, ...)
        if (styleProps) {
          // libraryId is already on newElementBase; keep it out of the shape props.
          const { defaultSize, name, libraryId: _libraryId, ...restStyleProps } = styleProps;
          if (defaultSize?.width && defaultSize?.height) {
            shapeProps.size = { width: defaultSize.width, height: defaultSize.height };
          }
          if (typeof name === 'string' && name) {
            shapeProps.name = name;
          }
          Object.assign(shapeProps, restStyleProps);
        }

        newElementToAdd = {
          ...newElementBase,
          ...shapeProps
        } as ShapeElementProps;
      } else if (type === 'device' && subType) {
        const deviceElement: DeviceFrameElementProps = {
          ...newElementBase,
          type: 'device',
          deviceType: subType as DeviceType,
          // Increase device size to make it more visible with scaling
          size: { width: 600, height: 1200 }, // Increased from 150x300
        };
        if (subType === 'custom') {
          deviceElement.screenshotRect = { left: 5, top: 5, width: 90, height: 90 };
        } else {
           deviceElement.screenshotRect = { left: 0, top: 0, width: 100, height: 100 };
        }
        // Palette presets (e.g. the 3D device tiles) can pre-select a style
        if (styleProps?.styleType) {
          deviceElement.styleType = styleProps.styleType as DeviceFrameElementProps['styleType'];
        }
        if (styleProps?.pose3d) {
          deviceElement.pose3d = styleProps.pose3d as DeviceFrameElementProps['pose3d'];
        }
        if (styleProps?.frameColor3d) {
          deviceElement.frameColor3d = styleProps.frameColor3d as DeviceFrameElementProps['frameColor3d'];
        }
        // 3D Studio tiles: the angle, finish and light the tile shows.
        if (styleProps?.rotation3d && typeof styleProps.rotation3d === 'object') {
          deviceElement.rotation3d = { ...(styleProps.rotation3d as DeviceFrameElementProps['rotation3d'])! };
        }
        if (typeof styleProps?.lens3d === 'number') {
          deviceElement.lens3d = styleProps.lens3d;
        }
        if (typeof styleProps?.finish3d === 'string') {
          deviceElement.finish3d = styleProps.finish3d;
        }
        if (typeof styleProps?.bodyColor3d === 'string') {
          deviceElement.bodyColor3d = styleProps.bodyColor3d;
        }
        if (styleProps?.light3d && typeof styleProps.light3d === 'object') {
          deviceElement.light3d = { ...(styleProps.light3d as DeviceFrameElementProps['light3d'])! };
        }
        if (typeof styleProps?.glare3d === 'number') {
          deviceElement.glare3d = styleProps.glare3d;
        }
        // A foldable's tile also says how far open it is and which way its hinge runs.
        if (typeof styleProps?.fold3d === 'number') {
          deviceElement.fold3d = styleProps.fold3d;
        }
        if (styleProps?.hinge3d === 'upright' || styleProps?.hinge3d === 'across') {
          deviceElement.hinge3d = styleProps.hinge3d;
        }
        // Colored-device presets (flat frames)
        if (typeof styleProps?.frameColor === 'string') {
          deviceElement.frameColor = styleProps.frameColor;
        }
        if (typeof styleProps?.frameOpacity === 'number') {
          deviceElement.frameOpacity = styleProps.frameOpacity;
        }
        if (styleProps?.frameStyle === 'solid' || styleProps?.frameStyle === 'outline') {
          deviceElement.frameStyle = styleProps.frameStyle;
        }
        if (typeof styleProps?.notchColor === 'string') {
          deviceElement.notchColor = styleProps.notchColor;
        }
        // Palette presets can request a device-accurate aspect ratio
        if (styleProps?.defaultSize?.width && styleProps?.defaultSize?.height) {
          deviceElement.size = { width: styleProps.defaultSize.width, height: styleProps.defaultSize.height };
        }
        // The generic drop position assumes small elements; center devices by
        // their real size (click) or clamp fully inside the artboard (drop) so
        // wide presets don't hang past the edge and export clipped.
        if (!dropPosition) {
          deviceElement.position = {
            x: Math.max(0, (artboard.size.width - deviceElement.size.width) / 2),
            y: Math.max(0, (artboard.size.height - deviceElement.size.height) / 2),
          };
        } else {
          deviceElement.position = {
            x: Math.max(0, Math.min(deviceElement.position.x, artboard.size.width - deviceElement.size.width)),
            y: Math.max(0, Math.min(deviceElement.position.y, artboard.size.height - deviceElement.size.height)),
          };
        }
        newElementToAdd = deviceElement as ArtboardElement;
      }

      if (newElementToAdd) {
        const updatedElements = [...elements, newElementToAdd];
        setElements(updatedElements);
        onUpdateArtboardElements(updatedElements);
        setSelectedElementId(newElementToAdd.id);
        toast({ title: "Element Added", description: `${type} element created.`, variant: "default" });
        return newElementToAdd.id;
      }
      return undefined;
    },
    deleteElementByIdG: (elementId: string) => {
      // Fix to ensure deletion works correctly
      if (elements.find(el => el.id === elementId)) {
        const newElements = elements.filter(el => el.id !== elementId);
        setElements(newElements);
        onUpdateArtboardElements(newElements);
        // The selection is NOT cleared here. handleArtboardsUpdate drops ids
        // that no longer exist, which leaves the rest of a multi-selection
        // alone; clearing outright would queue an empty selection that lands
        // before the caller's own filter and take the other layers with it.
        // It would also reach across boards, since this can be called for a
        // board that is not the active one.
        console.log(`Element deleted: ${elementId}`);
        return true;
      }
      return false;
    },
    followSelectionDrag: (dx: number, dy: number, leaderId: string) => {
      applyFollowerOffset.current(dx, dy, leaderId);
    },
    commitSelectionDrag: (dx: number, dy: number, leaderId: string) => {
      commitSelectionMove.current(dx, dy, leaderId);
    },
    };
    selfRef.current = api;
    return api;
  });

  const handleUpdateElement = (updatedElementData: ArtboardElement) => {
    const newElements = elements.map(el =>
      el.id === updatedElementData.id ? { ...el, ...updatedElementData } as ArtboardElement : el
    );
    setElements(newElements);
    onUpdateArtboardElements(newElements);
  };
  
  /**
   * Offset the rest of the selection while one of its members is being dragged.
   *
   * Written straight onto the DOM rather than through state: no element
   * renderer is memoized and a 3D device holds a live WebGL context, so putting
   * the live delta in React state would re-render every layer on the board on
   * every pointermove. `translate` rather than `transform`, because the
   * wrapper's transform already carries the element's rotation and, during App
   * Preview playback, its animation; the separate property composes with them
   * instead of replacing them.
   */
  const applyFollowerOffset = useRef((dx: number, dy: number, leaderId: string) => {});
  applyFollowerOffset.current = (dx, dy, leaderId) => {
    const root = artboardDivRef.current;
    if (!root) return;
    const translate = dx === 0 && dy === 0 ? '' : `${dx}px ${dy}px`;
    for (const id of selectedIdsRef.current) {
      if (id === leaderId) continue;
      const node = root.querySelector<HTMLElement>(`[data-element-id="${CSS.escape(id)}"]`);
      if (node) node.style.translate = translate;
      // The copies neighbouring artboards draw of it go with it. Every
      // artboard shares one scale, so the offset is the same number there.
      for (const copy of document.querySelectorAll<HTMLElement>(`[data-span-of="${CSS.escape(id)}"]`)) {
        copy.style.translate = translate;
      }
    }
  };

  /**
   * Wipe any live drag offset whenever the selection changes.
   *
   * The offsets above are written straight onto the DOM, so React will not
   * clear them. If the selection is emptied while a drag is in flight (Escape
   * is the reflex for cancelling one), the leader stops reporting and the
   * followers would otherwise keep the offset they had reached, drawn somewhere
   * their data does not put them until something else happened to re-create
   * those nodes.
   */
  useEffect(() => {
    const root = artboardDivRef.current;
    if (!root) return;
    for (const node of root.querySelectorAll<HTMLElement>('[data-element-id]')) {
      if (node.style.translate) node.style.translate = '';
    }
    // And the copies of this artboard's elements drawn by its neighbours.
    for (const node of document.querySelectorAll<HTMLElement>(`[data-span-source="${CSS.escape(artboard.id)}"]`)) {
      if (node.style.translate) node.style.translate = '';
    }
  }, [selectedElementIds, artboard.id]);

  /** Move every selected layer by the same offset, in one commit. */
  const commitSelectionMove = useRef((dx: number, dy: number, leaderId: string) => {});
  commitSelectionMove.current = (dx, dy, leaderId) => {
    applyFollowerOffset.current(0, 0, leaderId);
    if (dx === 0 && dy === 0) return;
    const members = new Set(selectedIdsRef.current);
    const newElements = moveElements(elements, members, dx, dy);
    if (newElements === elements) return;
    // Both together, the way every other writer here does it: the local mirror
    // is what the board paints until the props come back round.
    setElements(newElements);
    onUpdateArtboardElements(newElements);
  };

  /**
   * One stable pair of drag callbacks per layer.
   *
   * DraggableElement lists these in the dep array of the effect that registers
   * its document listeners, and that array deliberately leaves out the live
   * transform so the listeners survive a whole drag. A fresh closure per render
   * would put the teardown back.
   */
  const dragCallbacks = useRef(
    new Map<string, { delta: (dx: number, dy: number) => void; commit: (dx: number, dy: number) => void }>()
  );
  const dragCallbacksFor = (id: string) => {
    let entry = dragCallbacks.current.get(id);
    if (!entry) {
      entry = {
        delta: (dx, dy) => applyFollowerOffset.current(dx, dy, id),
        commit: (dx, dy) => commitSelectionMove.current(dx, dy, id),
      };
      dragCallbacks.current.set(id, entry);
    }
    return entry;
  };
  const makeDragDelta = (id: string) => dragCallbacksFor(id).delta;
  const makeDragCommit = (id: string) => dragCallbacksFor(id).commit;

  const partialUpdateElement = (elementId: string, updates: Partial<ArtboardElement>) => {
    const newElements = elements.map(el =>
      el.id === elementId ? { ...el, ...updates } as ArtboardElement : el
    );
    setElements(newElements);
    onUpdateArtboardElements(newElements);
  }

  const handleDeleteElement = (elementId: string) => {
    const newElements = elements.filter(el => el.id !== elementId);
    setElements(newElements);
    onUpdateArtboardElements(newElements);
    if (selectedElementId === elementId) {
      setSelectedElementId(null);
    }
  };

  const handleSelectElement = (elementId: string, e: React.PointerEvent) => {
    e.stopPropagation();
    setSelectedElementId(elementId, { toggle: e.shiftKey, single: e.altKey });
  };

  /**
   * Drag a band across bare board to pick everything it touches.
   *
   * The press has to land on the board itself: DraggableElement stops the
   * propagation of a press on a layer, and the background picture takes no
   * pointer events, so anything reaching here with the board as its target is
   * on empty space. The pan tool never gets this far either, because
   * CanvasArea claims the press in the capture phase while the hand is up.
   */
  const handleArtboardPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    if (e.pointerType === 'touch') return;
    if (e.target !== artboardDivRef.current) return;

    const node = artboardDivRef.current;
    if (!node) return;
    const rect = node.getBoundingClientRect();
    // Measured, never the 0.3 constant: the canvas zoom stacks another
    // transform above this board and a fixed divisor would be wrong the moment
    // anybody touched the zoom control.
    const scale = node.offsetWidth > 0 ? rect.width / node.offsetWidth : 1;
    const toBoard = (clientX: number, clientY: number) => ({
      x: (clientX - rect.left) / (scale || 1),
      y: (clientY - rect.top) / (scale || 1),
    });

    const origin = toBoard(e.clientX, e.clientY);
    const pointerId = e.pointerId;
    const startX = e.clientX;
    const startY = e.clientY;
    const additive = e.shiftKey;
    let armed = false;

    const handleMove = (move: PointerEvent) => {
      if (move.pointerId !== pointerId) return;
      if (!armed) {
        if (
          Math.abs(move.clientX - startX) < MARQUEE_THRESHOLD_PX &&
          Math.abs(move.clientY - startY) < MARQUEE_THRESHOLD_PX
        ) {
          return;
        }
        armed = true;
      }
      const current = toBoard(move.clientX, move.clientY);
      setMarquee({ x0: origin.x, y0: origin.y, x1: current.x, y1: current.y });
    };

    const finish = (up: PointerEvent) => {
      if (up.pointerId !== pointerId) return;
      document.removeEventListener('pointermove', handleMove);
      document.removeEventListener('pointerup', finish);
      document.removeEventListener('pointercancel', finish);
      setMarquee(null);
      // Never travelled: leave it to the click handler, which deselects.
      if (!armed) return;
      // Swallow the click this release is about to produce, and only that one.
      // A band let go past the edge of the board lands its click on the canvas
      // instead, where handleArtboardClick never runs, so the flag is cleared
      // here rather than left for a handler that may not be called: otherwise
      // it stays set and eats an unrelated click much later.
      suppressNextClickRef.current = true;
      // Bubble phase, not capture: React dispatches onClick from its root
      // container, so a capture listener on window would clear the flag before
      // handleArtboardClick ever read it, and the marquee's own trailing click
      // would go on to wipe the selection it had just made.
      window.addEventListener(
        'click',
        () => { suppressNextClickRef.current = false; },
        { once: true }
      );

      const end = toBoard(up.clientX, up.clientY);
      const band = {
        x: Math.min(origin.x, end.x),
        y: Math.min(origin.y, end.y),
        width: Math.abs(end.x - origin.x),
        height: Math.abs(end.y - origin.y),
      };
      const hits = elements
        // A hidden layer is not on the canvas to be swept up.
        .filter((element) => hasCanvasBox(element) && !element.hidden)
        .filter((element) => boundsIntersect(band, elementVisualBounds(element)))
        .map((element) => element.id);
      const withGroups = [...expandGroups(elements, hits)];
      onSetSelection(
        additive ? [...new Set([...selectedIdsRef.current, ...withGroups])] : withGroups
      );
    };

    document.addEventListener('pointermove', handleMove);
    document.addEventListener('pointerup', finish);
    document.addEventListener('pointercancel', finish);
  };

  const handleArtboardClick = (e: React.MouseEvent<HTMLDivElement>) => {
    // The click that ends a marquee lands here. Without this it would wipe the
    // selection the band had just made.
    if (suppressNextClickRef.current) {
      suppressNextClickRef.current = false;
      return;
    }
    // Only deselect element if the click is directly on the artboard background,
    // not on the toolbar or other child elements within the artboard wrapper.
    // Also check if the target is a DraggableElement or its children, a span
    // copy included: clicking one selected its element on another artboard,
    // and making this artboard active would drop that selection again.
    const target = e.target as HTMLElement;
    const isDraggableElement = target.closest('[data-element-id], [data-span-of]');
    const isHandle = target.closest('[data-interaction-handle]');

    if (e.target === artboardDivRef.current && !isDraggableElement && !isHandle) {
      setSelectedElementId(null);
    }

    // Only select artboard if we're not clicking on an element
    if (!isDraggableElement && !isHandle) {
      onSelectArtboard();
    }
  };

  // Define display scale factor
  const displayScaleFactor = 0.3;

  // Calculate container dimensions
  const containerWidth = artboard.size.width * displayScaleFactor;
  const containerHeight = artboard.size.height * displayScaleFactor;

  // How much of a screen pixel one artboard pixel is worth right now: the 0.3
  // display scale times every canvas zoom transform stacked above this board.
  // Measured rather than derived, because the canvas applies its zoom in more
  // than one place and a drag handle sized off a stale guess is a handle a
  // finger cannot hit. Re-measured whenever the zoom or the window changes;
  // ResizeObserver is no use here, since a CSS transform leaves the layout box
  // exactly as it was.
  const [screenScale, setScreenScale] = useState(displayScaleFactor);
  useEffect(() => {
    const measure = () => {
      const node = artboardDivRef.current;
      if (!node || artboard.size.width <= 0) return;
      const width = node.getBoundingClientRect().width;
      if (width > 0) setScreenScale(width / artboard.size.width);
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [globalZoom, artboard.size.width, artboard.zoom]);

  // App Preview playback. The timeline is read off the elements as they stand,
  // so adding an animation or dropping in a recording changes the preview
  // length straight away.
  // Copies of neighbours' elements play here too, so a board whose only moving
  // part continues in from next door still gets a timeline.
  const shownSpill = spanHost ? spill : NO_SPILL;
  const timeline = useMemo(
    () => artboardTimeline({ ...artboard, elements }, shownSpill),
    [artboard, elements, shownSpill]
  );
  const isPlaying = usePlaybackRunning(artboard.id);
  // Which board is previewing, for the elements that show on more than this one.
  const transport = usePlaybackTransport(!!spanHost);

  // A board that goes away (deleted, project swapped, language switched) must
  // not leave the clock running against an id nothing renders any more.
  useEffect(() => {
    const id = artboard.id;
    return () => {
      if (getPlayback().artboardId === id) stopPlayback();
    };
  }, [artboard.id]);

  // --- elements continuing across artboards ---------------------------------
  //
  // Read through refs by callbacks that keep one identity for the life of the
  // board. A span copy is a new object after every commit, and DraggableElement
  // registers its document listeners against its callbacks, so fresh closures
  // would tear those listeners down whenever the canvas re-rendered mid-drag,
  // which is exactly when an element reaching a new artboard makes it render.
  const spanHostRef = useRef(spanHost);
  spanHostRef.current = spanHost;
  const artboardIdRef = useRef(artboard.id);
  artboardIdRef.current = artboard.id;
  const spanCopiesRef = useRef(new Map<string, SpanCopy>());
  spanCopiesRef.current = new Map([...spill.behind, ...spill.front].map((copy) => [copy.key, copy]));

  const pointerToThisBoard = useRef((clientX: number, clientY: number) =>
    spanHostRef.current?.pointerToBoard(artboardIdRef.current, clientX, clientY) ?? null
  ).current;

  type SpanCopyCallbacks = {
    select: (elementId: string, e: React.PointerEvent) => void;
    update: (element: ArtboardElement) => void;
    patch: (updates: Partial<ArtboardElement>) => void;
    remove: () => void;
    delta: (dx: number, dy: number) => void;
    commit: (dx: number, dy: number) => void;
  };
  const spanCallbacks = useRef(new Map<string, SpanCopyCallbacks>());
  const spanCallbacksFor = (key: string): SpanCopyCallbacks => {
    let entry = spanCallbacks.current.get(key);
    if (!entry) {
      const withCopy = (run: (host: SpanHost, copy: SpanCopy) => void) => {
        const host = spanHostRef.current;
        const copy = spanCopiesRef.current.get(key);
        if (host && copy) run(host, copy);
      };
      entry = {
        select: (_elementId, e) => withCopy((host, copy) => host.select(copy, { toggle: e.shiftKey, single: e.altKey })),
        update: (element) => withCopy((host, copy) => host.update(copy, element)),
        patch: (updates) => withCopy((host, copy) => host.patch(copy, updates)),
        remove: () => withCopy((host, copy) => host.remove(copy)),
        delta: (dx, dy) => withCopy((host, copy) => host.dragDelta(copy, dx, dy)),
        commit: (dx, dy) => withCopy((host, copy) => host.dragCommit(copy, dx, dy)),
      };
      spanCallbacks.current.set(key, entry);
    }
    return entry;
  };

  /**
   * The artwork inside a DraggableElement, by type. Shared by this artboard's
   * own elements and the copies it draws of its neighbours', so a copy can
   * never render differently from the element it continues.
   */
  const renderArtwork = (
    element: ArtboardElement,
    onUpdate: (updates: Partial<ArtboardElement>) => void,
    selected: boolean,
    clock: string
  ) => (
    <>
      {element.type === 'text' && (
        <TextElement
          element={element}
          onUpdate={onUpdate}
          isSelected={selected}
          artboardZoom={artboard.zoom * element.scale}
        />
      )}
      {element.type === 'image' && (
        <ImageElement
          element={element as ImageElementProps}
          onUpdate={onUpdate}
          isSelected={selected}
        />
      )}
      {element.type === 'shape' && <ShapeElement element={element} />}
      {element.type === 'device' && (
        <DeviceFrameElement
          element={element}
          onUpdate={onUpdate}
          isSelected={selected}
        />
      )}
      {element.type === 'video' && (
        <VideoElement
          element={element as VideoElementProps}
          onUpdate={onUpdate}
          isSelected={selected}
          artboardId={clock}
        />
      )}
      {element.type === 'video-device' && (
        <VideoDeviceElement
          element={element as VideoDeviceElementProps}
          onUpdate={onUpdate}
          isSelected={selected}
          artboardId={clock}
        />
      )}
      {element.type === 'gesture' && (
        <GestureElement
          element={element as GestureElementProps}
          isSelected={selected}
          artboardId={clock}
        />
      )}
    </>
  );

  /**
   * The board whose timeline an element plays to. An element that shows on
   * several artboards follows whichever of them is previewing, on every one of
   * them, so its halves never split mid-animation; each artboard's own export
   * plays it to that artboard's timeline, which is what previewing that board
   * shows. Everything else plays to this board.
   */
  const clockFor = (elementId: string): string => {
    const loaded = transport.artboardId;
    if (!loaded || loaded === artboard.id) return artboard.id;
    return spanHost?.spanBoards.get(elementId)?.includes(loaded) ? loaded : artboard.id;
  };
  /** Whether that timeline is running, which takes the selection chrome away. */
  const clockRunning = (clock: string): boolean =>
    clock === artboard.id ? isPlaying : transport.playing && transport.artboardId === clock;
  /**
   * A recording's sound belongs to the export of the artboard it lives on, so
   * it is heard only while that artboard previews. Playing to any other
   * board's timeline, and on every copy, the picture plays without it.
   * Rendering only: the element handed back on an edit is never this one.
   */
  const silencedFor = (element: ArtboardElement, ownAndOnOwnClock: boolean): ArtboardElement =>
    !ownAndOnOwnClock && (element.type === 'video' || element.type === 'video-device') && element.keepAudio
      ? ({ ...element, keepAudio: false } as ArtboardElement)
      : element;

  const renderOwnElement = (element: ArtboardElement) => {
    // A sound layer has nothing to draw or drag: just its <audio>,
    // following the board's timeline.
    if (element.type === 'audio') {
      return <AudioElement key={element.id} element={element} artboardId={artboard.id} />;
    }
    const clock = clockFor(element.id);
    // Selection chrome (outlines, handles, upload overlays) is editing
    // furniture; while the timeline runs the board shows only what will
    // be in the exported video.
    const isElementSelected = selectedElementIds.includes(element.id) && !clockRunning(clock);
    // Only a real multi-selection takes the group-drag path, so a
    // single layer keeps committing exactly as it always has.
    const dragsTogether = isElementSelected && selectedElementIds.length > 1;
    // Bound to its copies on the neighbouring artboards. Only when there is a
    // neighbour: a lone artboard has nothing to bind it to.
    const span: SpanBinding | undefined =
      spanHost && spansArtboards(element)
        ? { shiftX: 0, boardId: artboard.id, pointerToBoard: pointerToThisBoard }
        : undefined;
    // A 3D Studio device carries its rotate handle with the grips.
    const studio =
      element.type === 'device' && isStudioStyle(element.styleType) && !!studioModelFor(element.deviceType);
    return (
      <DraggableElement
        key={element.id}
        element={element}
        isSelected={isElementSelected}
        onSelect={handleSelectElement}
        onUpdateElement={handleUpdateElement}
        onDeleteElement={handleDeleteElement}
        artboardZoom={artboard.zoom}
        screenScale={screenScale}
        boundary={{width: artboard.size.width, height: artboard.size.height}}
        artboardId={clock}
        onDragDelta={dragsTogether ? makeDragDelta(element.id) : undefined}
        onDragCommit={dragsTogether ? makeDragCommit(element.id) : undefined}
        showHandles={!dragsTogether}
        span={span}
        overlay={
          studio
            ? (chrome) => (
                <>
                  <StudioRotateHandle
                    element={element as DeviceFrameElementProps}
                    chrome={chrome}
                    onCommit={(updates) => partialUpdateElement(element.id, updates)}
                  />
                  {studioModelFor((element as DeviceFrameElementProps).deviceType)?.fold && (
                    <StudioFoldHandle
                      element={element as DeviceFrameElementProps}
                      chrome={chrome}
                      onCommit={(updates) => partialUpdateElement(element.id, updates)}
                    />
                  )}
                </>
              )
            : undefined
        }
      >
        {renderArtwork(
          silencedFor(element, clock === artboard.id),
          (updates) => partialUpdateElement(element.id, updates),
          isElementSelected,
          clock
        )}
      </DraggableElement>
    );
  };

  /**
   * Another artboard's element, where it continues onto this one. It looks and
   * handles like one of this artboard's own, but every click, drag and edit
   * goes to the artboard it belongs to, which is also where it gets selected.
   */
  const renderSpanCopy = (copy: SpanCopy) => {
    if (!spanHost || copy.element.type === 'audio') return null;
    const callbacks = spanCallbacksFor(copy.key);
    const clock = clockFor(copy.source.id);
    const sourceSelected =
      !clockRunning(clock) &&
      spanHost.activeArtboardId === copy.sourceBoardId &&
      spanHost.selectedElementIds.includes(copy.source.id);
    const dragsTogether = sourceSelected && spanHost.selectedElementIds.length > 1;
    return (
      <DraggableElement
        key={`span:${copy.key}`}
        element={copy.element}
        isSelected={sourceSelected}
        onSelect={callbacks.select}
        onUpdateElement={callbacks.update}
        onDeleteElement={callbacks.remove}
        artboardZoom={artboard.zoom}
        screenScale={screenScale}
        // Its own artboard's size: that height sets how far its slides travel,
        // and both halves have to travel the same distance.
        boundary={copy.sourceSize}
        artboardId={clock}
        onDragDelta={dragsTogether ? callbacks.delta : undefined}
        onDragCommit={dragsTogether ? callbacks.commit : undefined}
        showHandles={!dragsTogether}
        span={{
          shiftX: copy.shiftX,
          boardId: artboard.id,
          sourceBoardId: copy.sourceBoardId,
          pointerToBoard: pointerToThisBoard,
        }}
      >
        {renderArtwork(silencedFor(copy.element, false), callbacks.patch, sourceSelected, clock)}
      </DraggableElement>
    );
  };

  return (
    <div className="relative mt-4" suppressHydrationWarning>
      <SharpAtZoom boardId={artboard.id} zoom={globalZoom} width={containerWidth} className="top-0">
        <ArtboardToolbar
          artboardId={artboard.id}
          onAddNew={() => onAddNewArtboard()}
          onDuplicate={onDuplicateArtboard}
          onDelete={onDeleteArtboard}
          onMove={onMoveArtboard}
          onTranslate={onTranslateArtboard}
          onExport={onExportArtboard}
          onTogglePlayback={() => togglePlayback(artboard.id, timeline.duration)}
          canPlay={timeline.hasMotion}
          isPlaying={isPlaying}
          canDelete={canDeleteArtboard}
          canMoveLeft={canMoveArtboardLeft}
          canMoveRight={canMoveArtboardRight}
        />
      </SharpAtZoom>
      <div
        className={cn(
          "relative rounded-sm transition-shadow duration-150",
          isSelected
            ? "ring-2 ring-primary ring-offset-2 ring-offset-background shadow-[0_0_0_6px_hsl(var(--primary)/0.25),0_4px_16px_hsl(var(--primary)/0.35)]"
            : "ring-1 ring-border"
        )}
        style={{
          width: `${containerWidth}px`,
          height: `${containerHeight}px`,
          position: 'relative',
          overflow: 'hidden', // Clip to artboard bounds so canvas matches the exported result
          marginTop: '1.25rem',
          // What a see-through background exports over. An app icon's
          // see-through parts stay see-through, so its board shows the canvas.
          backgroundColor: artboardBacking(artboard),
        }}
      >
        <div
          ref={artboardDivRef}
          data-artboard-dom-id={artboard.id}
          data-original-width={artboard.size.width}
          data-original-height={artboard.size.height}
          data-display-scale={displayScaleFactor}
          data-export-width={artboard.size.width} // Add explicit export dimensions
          data-export-height={artboard.size.height} // Add explicit export dimensions
          className="artboard relative shadow-lg bg-white"
          style={{
            width: `${artboard.size.width}px`,
            height: `${artboard.size.height}px`,
            transform: `scale(${displayScaleFactor})`,
            transformOrigin: 'top left',
            position: 'absolute',
            top: 0,
            left: 0,
            marginTop: '0', // Keep this at 0
            overflow: 'hidden', // Clip to artboard bounds so canvas matches the exported result
            // NOTE: the board itself always takes pointer events, even mid
            // playback — locking it made a previewing board impossible to
            // select. Only its elements go inert while the timeline runs (see
            // DraggableElement), so the artwork cannot be dragged out from
            // under a moving animation.
            ...backgroundStyle,
          }}
          onClick={handleArtboardClick}
          onPointerDown={handleArtboardPointerDown}
          onDrop={(e) => {
            e.preventDefault();
            // A preview scene or a Header tile becomes its own artboard, not a
            // layer on this one, so it is deliberately left to bubble up to the
            // canvas handler (which is why stopPropagation runs after this
            // check and not before it).
            if (e.dataTransfer.types.includes(PREVIEW_SCENE_DRAG_TYPE)) return;
            if (e.dataTransfer.types.includes(CREATIVE_LOOK_DRAG_TYPE)) return;
            // Files from the desktop bubble for the same reason: the canvas
            // handler places them across EVERY board's empty device frames, not
            // just this one, so answering here would strand the rest of a
            // dropped folder on the board that happened to be under the cursor.
            if (e.dataTransfer.types.includes('Files')) return;
            e.stopPropagation();
            const type = e.dataTransfer.getData('application/artboard-element-type') as ElementType;
            const subType = e.dataTransfer.getData('application/artboard-element-subtype') as ShapeType | DeviceType | undefined;
            const rawStyleProps = e.dataTransfer.getData('application/artboard-element-styleprops');
            let styleProps: Record<string, any> | undefined;
            if (rawStyleProps) {
              try { styleProps = JSON.parse(rawStyleProps); } catch { styleProps = undefined; }
            }
            if (type) {
              // Client coords: addElement converts them against the board's own
              // rect and display scale.
              const point = { x: e.clientX, y: e.clientY };
              if (onDropPaletteElement) onDropPaletteElement(type, subType || undefined, point, styleProps);
              else selfRef.current?.addElement(type, subType || undefined, point, styleProps);
            }
          }}
          onDragOver={(e) => {
            e.preventDefault();
            // Same exception as the drop above, so the canvas can say "copy"
            // and the cursor stops claiming a file cannot be dropped here.
            if (e.dataTransfer.types.includes('Files')) return;
            e.stopPropagation();
          }}
          suppressHydrationWarning
        >
          <ArtboardBackgroundImage artboard={artboard} />
          {/* Back to front: copies of neighbouring artboards' elements set
              behind, this artboard's own elements, then copies set in front. */}
          {paintLayers(elements, spanHost ? spill : NO_SPILL).map((layer) =>
            layer.kind === 'span' ? renderSpanCopy(layer.copy) : renderOwnElement(layer.element)
          )}
        </div>

        {/* Live session marks: peers' selections and pointers.
            A SIBLING of the .artboard node above, never a child, because that
            node is exactly what the exporter rasterises. Same geometry and the
            same scale, so everything inside is drawn in artboard pixels. */}
        {renderCollabOverlay && (
          <div
            data-export-exclude
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              width: `${artboard.size.width}px`,
              height: `${artboard.size.height}px`,
              transform: `scale(${displayScaleFactor})`,
              transformOrigin: 'top left',
              pointerEvents: 'none',
              // Above the board, below the canvas chrome.
              zIndex: 5,
            }}
          >
            {renderCollabOverlay({ screenScale })}
          </div>
        )}

        {artboard.creativeAsset && (
          <CreativeSafeAreaOverlay
            board={artboard}
            screenScale={screenScale}
            displayScale={displayScaleFactor}
          />
        )}

        {isIconBoard(artboard) && (
          <AppIconGuidesOverlay board={artboard} screenScale={screenScale} displayScale={displayScaleFactor} />
        )}

        {/* The rubber band. A sibling of the board for the same reason the
            collab marks are, so it can never reach an exported PNG, and drawn
            in artboard pixels with a stroke divided by the screen scale so it
            stays one pixel wide at any zoom. The colour is literal: out here
            the forced light palette of .artboard does not apply, and a
            semantic token would shift between themes. */}
        {marquee && (
          <div
            data-export-exclude
            aria-hidden
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              width: `${artboard.size.width}px`,
              height: `${artboard.size.height}px`,
              transform: `scale(${displayScaleFactor})`,
              transformOrigin: 'top left',
              pointerEvents: 'none',
              zIndex: 6,
            }}
          >
            <div
              style={{
                position: 'absolute',
                left: `${Math.min(marquee.x0, marquee.x1)}px`,
                top: `${Math.min(marquee.y0, marquee.y1)}px`,
                width: `${Math.abs(marquee.x1 - marquee.x0)}px`,
                height: `${Math.abs(marquee.y1 - marquee.y0)}px`,
                border: `${1 / (screenScale || displayScaleFactor)}px solid #2563eb`,
                backgroundColor: 'rgba(37, 99, 235, 0.12)',
              }}
            />
          </div>
        )}
      </div>
      
      {/* Artboard name label below the artboard on main canvas */}
      <SharpAtZoom boardId={artboard.id} zoom={globalZoom} width={containerWidth}>
        <div className="absolute left-0 text-xs text-muted-foreground mt-1 flex items-center gap-1">
          {isEditingName ? (
            <Input
              ref={nameInputRef}
              value={editingName}
              onChange={(e) => setEditingName(e.target.value)}
              onBlur={handleNameSubmit}
              onKeyDown={handleNameKeyDown}
              className="w-full p-1 text-center text-sm"
              placeholder="Artboard name"
            />
          ) : (
            <>
              <span
                className="cursor-pointer p-0.5 rounded hover:bg-accent transition-colors"
                onClick={handleDoubleClickName}
                title="Click to rename artboard"
              >
                <EditIcon className="w-3 h-3 text-muted-foreground hover:text-primary transition-colors" />
              </span>
              <span
                onDoubleClick={handleDoubleClickName}
                className={cn(
                  "cursor-pointer text-center text-sm transition-colors",
                  isSelected
                    ? "font-semibold text-primary"
                    : "font-medium text-muted-foreground hover:text-primary"
                )}
                title="Double-click to rename artboard"
              >
                {artboard.name}
              </span>
              {artboard.creativeAsset && <CreativeBoardBadge board={artboard} locale={activeLocale} />}
              {isIconBoard(artboard) && <AppIconBoardBadge board={artboard} />}
            </>
          )}
        </div>
      </SharpAtZoom>
    </div>
  );
});

Artboard.displayName = "Artboard";

