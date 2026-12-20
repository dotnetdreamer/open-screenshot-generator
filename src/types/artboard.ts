import type { DeviceFormat } from '@/lib/deviceRegistry';

export interface Point {
  x: number;
  y: number;
}

export interface Size {
  width: number;
  height: number;
}

// 'device' is the screenshot mockup; 'video-device' is its App Preview sibling
// that plays a screen recording inside the same frame (see VideoDeviceElement).
// They share the frame chrome (elements/deviceChrome.tsx) but nothing else:
// a video device has no screenshot rect, no 3D pose, and its own properties.
// 'audio' is a sound layer on an App Preview board: it has a place on the
// timeline and in the Layers panel, but nothing on the canvas.
export type ElementType = 'text' | 'shape' | 'device' | 'image' | 'video' | 'video-device' | 'gesture' | 'audio';

// Enter/exit animation presets for App Preview video exports. On the canvas
// elements render static; the presets only play in the exported MP4 (and the
// gesture overlays' looping editor preview). Times are in seconds from the
// start of the video.
export type ElementAnimationPreset =
  | 'fade'
  | 'slide-up'
  | 'slide-down'
  | 'slide-left'
  | 'slide-right'
  | 'scale-up'
  | 'pop';

export interface ElementAnimation {
  enter?: ElementAnimationPreset;
  enterDelay?: number; // seconds; default 0
  enterDuration?: number; // seconds; default 0.6
  exit?: ElementAnimationPreset; // played in reverse (element leaves)
  exitStart?: number; // absolute second the exit begins; default: never
  exitDuration?: number; // seconds; default 0.6
}

// A drop shadow cast by an element's actual silhouette (rendered as a CSS
// drop-shadow filter, so a star casts a star and transparent PNG edges are
// respected). Offsets and blur are in artboard pixels, like position and size.
export interface ElementShadow {
  x: number;
  y: number;
  blur: number;
  /** Any CSS colour, alpha included, e.g. 'rgba(0,0,0,0.35)'. */
  color: string;
}

// A two-stop linear fill, same shape as ArtboardState['backgroundGradient'].
export interface LinearGradient {
  color1: string;
  color2: string;
  angle: number; // degrees
}

// A text fill can run through more colours than two: `via` lists the ones
// between color1 and color2, in order, spaced evenly.
export interface TextFillGradient extends LinearGradient {
  via?: string[];
}

// Ensure our element types are properly defined for copy/paste operations
export interface BaseElement {
  id: string;
  type: ElementType;
  name?: string; // Optional custom name for the element
  position: Point;
  size: Size; // Base size, actual display size is base * scale
  rotation: number; // degrees
  scale: number; // multiplier, 1 = 100%
  animation?: ElementAnimation; // App Preview video enter/exit animation
  // Shared visual treatment, applied by DraggableElement around whatever the
  // per-type renderer draws (see src/lib/elementStyle.ts), so every element
  // type gets the same shadow/blur/opacity behaviour on canvas and in exports.
  opacity?: number; // 0..1; 1 (or unset) is fully opaque
  shadow?: ElementShadow;
  blur?: number; // gaussian blur radius in artboard px
  // Tag shared by elements that move together: picking one of them up on the
  // canvas brings the rest, and the editor's Group command and the MCP
  // group_elements tool write the same thing. Purely an id: the elements stay
  // independent layers and nothing nests. Membership is resolved WITHIN one
  // artboard, because duplicating a board copies the tag verbatim while
  // re-minting element ids, so the same string legitimately appears on two
  // boards that have nothing to do with each other.
  groupId?: string;
  // What the Layers panel calls that group, on every member of it, so a board
  // carries its own names and a duplicated board keeps them. Renaming writes
  // the string to each member; an unnamed group (one the MCP tool made) reads
  // as "Group" in the panel.
  groupName?: string;
  /**
   * Switched off with the eye in the Layers panel. The layer keeps its place
   * in the project, in its group and in the stack, and is drawn nowhere: not
   * on the canvas, not on a neighbouring artboard it would have carried on
   * across, not in an export, a preview or a video. Absent means shown. Every
   * place that draws an artboard takes its list from paintLayers
   * (src/lib/spanArtboards.ts), which is where a hidden layer is left out, so
   * no renderer has to know the word. A group is hidden by hiding each of its
   * layers, since a group is only a tag they share.
   */
  hidden?: boolean;
  // The palette tile this element came from, e.g. 'image:touch-as451105828'
  // (see lib/libraryIds.ts). Stamped by the palette and by MCP add_element,
  // shown at the top of the Properties panel so a layer traces back to the
  // library item that made it. Absent on template and hand-built elements.
  libraryId?: string;
  /**
   * True on a copy the user pasted of a header or search design's name, and
   * on every copy of that copy. Rebuild takes it for the user's own name in
   * place of the design's, wherever it is moved and whatever it is called,
   * so it adds no name of its own beside it (rebuildCreativeBoard). Stamped
   * by placeElements.
   */
  copyOfName?: boolean;
  /**
   * What happens to the part of the element that crosses the left or right
   * edge of its artboard.
   *
   *   absent or false  cut off at the edge
   *   true             it carries on across the artboard beside it, as if the
   *                    artboards sat edge to edge with their tops level, so
   *                    one mockup can straddle two screenshots
   *
   * Absent means cut off, so projects and templates saved without the flag
   * keep the look they were designed with, and the AI agent's layouts and the
   * MCP tools can still hang an element off an edge on purpose. Elements added
   * from the palette, and images dropped onto the canvas, start with it on.
   *
   * Position stays relative to the element's own artboard. Where it lands on a
   * neighbour is worked out at render time (src/lib/spanArtboards.ts) from the
   * artboard order and widths, so nothing needs updating when artboards are
   * added, deleted, reordered or resized.
   */
  spanArtboards?: boolean;
  /**
   * Where the continuation sits on the other artboard: true draws it behind
   * every element of that artboard, absent or false in front of them all.
   * Ignored unless spanArtboards is on.
   */
  spanBehind?: boolean;
  /**
   * On the app icon artboard only (ArtboardState.appIcon): 'back' puts the
   * element in the icon's background layer with the board's own colour,
   * gradient and picture. Unset is the front layer, which is what an Android
   * icon moves on its own, what iOS shows alone on its dark home screen, and
   * what a themed or tinted icon is drawn from. See src/lib/appIcon/specs.ts.
   * Ignored on every other artboard.
   */
  iconLayer?: 'back';
}

export interface TextElementProps extends BaseElement {
  type: 'text';
  content: string;
  // Drawn at fontSize / 0.3, the display scale, and NOT multiplied by
  // element.scale: the box follows scale, the glyphs do not. Resize type by
  // this number.
  fontSize: number;
  color: string;
  // Linear gradient painted across the letters. Wins over `color`, which stays
  // the solid colour the text shows while it is being edited and the one it
  // goes back to when the gradient is removed. No outline is drawn while a
  // gradient is set: the outline is a ring of text shadows, and those paint
  // over the letters' clipped background.
  fillGradient?: TextFillGradient;
  fontFamily: string;
  fontWeight?: string; // 'normal', 'bold', etc.
  fontStyle?: string; // 'normal', 'italic'
  textDecoration?: string; // 'none', 'underline', 'line-through'
  textAlign?: string; // 'left', 'center', 'right', 'justify'
  lineHeight?: number; // Line height in pixels or as a multiplier
  // Tracking, in the same units as fontSize (both are divided by the 0.3
  // display scale when rendered), so it stays proportional to the type.
  letterSpacing?: number;
  // A band of colour around every glyph, drawn outside the letter so the fill
  // keeps its full weight (see src/lib/textOutline.ts). Any CSS colour, and
  // meant to be opaque: the outline is built from overlapping copies, so a
  // see-through colour comes out darker where they overlap. Unset or empty
  // means no outline.
  outlineColor?: string;
  // Thickness, in the same units as fontSize and letterSpacing: it renders at
  // outlineWidth / 0.3 px. 0 or unset means no outline.
  outlineWidth?: number;
}

export type ShapeType =
  | 'rectangle'
  | 'circle'
  | 'triangle'
  | 'message'
  | 'speech-bubble'
  | 'star'
  | 'hexagon'
  | 'pentagon'
  | 'diamond'
  | 'custom-polygon'
  | 'custom-svg';

export interface ShapeElementProps extends BaseElement {
  type: 'shape';
  shapeType: ShapeType;
  fillColor: string;
  strokeColor: string;
  strokeWidth: number;
  // New properties for customizing corners
  borderRadius?: number | string; // For rounded corners (px or %)
  borderRadiusType?: 'uniform' | 'individual'; // Whether to apply same radius to all corners
  borderRadiusTopLeft?: number;
  borderRadiusTopRight?: number;
  borderRadiusBottomRight?: number;
  borderRadiusBottomLeft?: number;
  // For custom shape properties
  customPath?: string; // SVG path for custom shapes
  customPoints?: number; // Number of points (for stars, etc)
  clipPath?: string; // CSS clip-path value
  specialProps?: Record<string, any>; // Additional properties for special shapes
  // For circle inner radius (creates ring/donut effect)
  innerRadius?: number; // Percentage of the outer radius (0-95)
  // For fill color opacity
  fillOpacity?: number; // Opacity value from 0 to 1 (0 = transparent, 1 = opaque)
  // Two-stop linear gradient fill. Wins over fillColor when set; fillOpacity
  // still applies through the element's own opacity.
  fillGradient?: LinearGradient;
}

export type DeviceType =
  | 'iphone'
  | 'iphone-x'
  | 'iphone-13'
  | 'iphone-14'
  | 'iphone-15'
  | 'iphone-15-pro'
  | 'iphone-17-pro-max'
  | 'iphone-duo'
  | 'iphone-18-pro-max'
  | 'iphone-18-pro'
  | 'iphone-17-pro'
  | 'iphone-air'
  | 'iphone-17'
  | 'iphone-17e'
  | 'iphone-16-pro-max'
  | 'iphone-16-pro'
  | 'iphone-16-plus'
  | 'iphone-16'
  | 'iphone-16e'
  | 'ipad-pro-13'
  | 'ipad-11'
  | 'apple-watch'
  | 'android-bar'
  | 'android-notch'
  | 'android-punch-hole'
  | 'pixel-10-pro'
  | 'pixel-10a'
  | 'pixel-4'
  | 'pixel-3-xl'
  | 'tablet'
  | 'tablet-7'
  | 'tablet-10'
  | 'desktop'
  | 'macbook'
  | 'imac'
  | 'custom';

export type DeviceStyleType =
  | 'normal'
  | '3d-left'
  | '3d-right'
  // The 3D Studio device: drawn in three.js like the two above, but turned to
  // any angle with rotation3d instead of picked from the pose presets. See
  // src/lib/device3dStudio.ts.
  | '3d-studio'
  | 'perspective-left'
  | 'perspective-right'
  | 'perspective-slight-right'
  | 'perspective-slight-left'
  | 'perspective-front'
  | 'custom';

// Pose presets for the true-3D (three.js) device styles. 'classic' is the
// original near-frontal product shot; 'front' is dead-on (no yaw at all — the
// watch group's straight-on look); the rest recline the device toward the
// camera in increasing steps (matching common mockup panels). 'floating' and
// 'drifting' add an in-image diagonal roll for tossed-phone hero collages;
// 'leaning' is a gentle diagonal rest (screen ~90% visible) and 'soaring' a
// dramatic opposite-lean float with the camera above the face.
export type Device3DPose = 'classic' | 'front' | 'upright' | 'side' | 'tilted' | 'reclined' | 'laying' | 'floating' | 'drifting' | 'leaning' | 'soaring' | 'isometric';

// Body finish for the true-3D device styles. 'titanium' is the original look
// and remains the default for existing projects.
export type Device3DFrameColor = 'titanium' | 'black' | 'white';

/**
 * How a 3D Studio device is turned, in degrees. Applied as roll(Z) after
 * pitch(X) after yaw(Y), the order the pose presets use, so a preset converts
 * to one of these exactly:
 *
 *   yaw    spin about the device's own long axis (positive shows its left side)
 *   pitch  tip about the horizontal axis (positive leans the top toward you)
 *   roll   turn in the picture plane
 */
export interface Device3DOrientation {
  yaw: number;
  pitch: number;
  roll: number;
}

/**
 * Where the key light of a 3D Studio device comes from. Azimuth is degrees
 * around the device from straight ahead (positive is from the right),
 * elevation is degrees above it, and intensity multiplies the default
 * brightness (1).
 */
export interface Device3DLight {
  azimuth: number;
  elevation: number;
  intensity: number;
}

export interface DeviceFrameElementProps extends BaseElement {
  type: 'device';
  deviceType: DeviceType;
  screenshotSrc?: string; // URL or base64 data
  screenshotObjectFit?: 'contain' | 'cover' | 'fill'; // How screenshot fits
  customFrameSrc?: string; // URL or base64 for user-uploaded mockup for 'custom' type
  // For ALL device types, to define the screenshot's viewport using percentages (0-100)
  // relative to the device's screen area (for predefined) or element bounds (for custom with mask)
  screenshotRect?: { left: number; top: number; width: number; height: number };
  naturalScreenshotWidth?: number;
  naturalScreenshotHeight?: number;
  /**
   * How Capture (src/lib/capture/) reaches the screen this frame shows in the
   * user's app, so it can take that screen in every language on its own: `{}`
   * is the screen the app opens on, `{ link }` the screen a link opens once
   * the app is open. Unset means the user goes to the screen by hand. Written
   * on the base element only, since the way to a screen is the same in every
   * language.
   */
  captureScreen?: CaptureScreen;
  styleType?: DeviceStyleType;
  matrix3d?: string; // Custom CSS matrix3d transform
  pose3d?: Device3DPose; // Pose preset when styleType is '3d-left' / '3d-right'
  frameColor3d?: Device3DFrameColor; // Body finish for the 3D styles
  // The 3D Studio device (styleType '3d-studio'). Every field is optional and
  // read only by that style, so the other styles ignore them; the defaults live
  // in src/lib/device3dStudio.ts.
  rotation3d?: Device3DOrientation; // unset is straight on
  lens3d?: number; // camera field of view in degrees: small is flat, large is dramatic
  finish3d?: string; // one of the model's own finishes by id, e.g. 'deep-blue'; unset is the model's default
  bodyColor3d?: string; // a custom finish, any #rrggbb; wins over finish3d
  light3d?: Device3DLight;
  glare3d?: number; // 0..1 reflection on the screen glass; unset or 0 is none
  // A foldable (the iPhone Duo) only. fold3d is how far open it is, in degrees
  // between its halves: 0 closed, 180 flat; unset is the model's default.
  // hinge3d 'across' turns it a quarter so the hinge runs side to side (held
  // tall when open, lying on its side when closed); unset is the hinge upright,
  // as Apple's specs measure it. The screenshot shows on the display the
  // camera sees: the inner one while it is open, the outer one closed, stood
  // as a tent or seen from behind.
  fold3d?: number;
  hinge3d?: 'upright' | 'across';
  // Colored-device presets for the flat (non-3D) frames:
  frameColor?: string; // any CSS color; overrides the per-device default body color
  frameOpacity?: number; // 0..1 alpha applied to the flat frame color (transparent devices)
  frameStyle?: 'solid' | 'outline'; // outline = colored ring around a hollow frame
  notchColor?: string; // overrides the notch / island / punch-hole fill
}

// Phone/tablet mockup with a SCREEN RECORDING playing inside its screen — the
// centrepiece of an App Preview video. Deliberately separate from
// DeviceFrameElementProps: no screenshotRect, no 3D pose, no perspective
// matrix, because a recording only composites into a flat, front-facing frame.
// The recording blob lives in the Dexie `media` table (recordings are tens or
// hundreds of MB; inlining them as base64 in the project row would break it) —
// the element stores only the row id.
export interface VideoDeviceElementProps extends BaseElement {
  type: 'video-device';
  deviceType: DeviceType;
  mediaId?: string; // Dexie media row id of the recording
  // Recording carried by the project itself: a public asset path or a data:
  // URL. Uploads (mediaId) win over it, so dropping your own capture onto a
  // template's demo footage replaces it. Unlike mediaId this survives a project
  // export/import, since the media table does not travel with the JSON.
  videoSrc?: string;
  trimStart?: number; // seconds into the recording playback starts
  trimEnd?: number; // seconds into the recording playback stops
  // The recording's own sound, heard while the board previews and mixed into
  // the export. Unset is silent: every recording made before this existed was
  // exported without it. An upload turns it on.
  keepAudio?: boolean;
  volume?: number; // 0..1 of the recording's sound; unset is 1
  objectFit?: 'contain' | 'cover' | 'fill'; // how the recording fills the screen
  // Placeholder shown on the canvas (and in exports) until a recording is
  // uploaded, so templates read as designs instead of black rectangles.
  posterSrc?: string;
  naturalVideoWidth?: number;
  naturalVideoHeight?: number;
  durationSeconds?: number;
  // Same colored-device presets as the flat screenshot frames.
  frameColor?: string;
  frameOpacity?: number;
  frameStyle?: 'solid' | 'outline';
  notchColor?: string;
}

export interface ImageElementProps extends BaseElement {
  type: 'image';
  imageSrc?: string;
  imageAlt?: string;
  objectFit?: 'contain' | 'cover' | 'fill' | 'none' | 'scale-down';
  opacity?: number;
  borderRadius?: number;
  /**
   * A colour laid over the picture, for legibility behind text (issue #33).
   * Any CSS colour; unset means no tint.
   *
   * Applied to the PAINTED PIXELS only, through an SVG filter, so it follows
   * whatever objectFit draws and leaves a cut-out PNG's transparent ground
   * alone instead of turning it into a coloured rectangle. See imageTint in
   * src/lib/elementStyle.ts.
   */
  tintColor?: string;
  /** How strongly the tint covers the picture. 0..1; 0 or unset is no tint. */
  tintOpacity?: number;
  // Transform properties
  skewX?: number; // Skew along X-axis in degrees
  skewY?: number; // Skew along Y-axis in degrees
  perspectiveX?: number; // Perspective tilt along X-axis
  perspectiveY?: number; // Perspective tilt along Y-axis
  matrix3d?: string; // Custom CSS matrix3d transform
}

// A standalone video layer (frameless recordings, full-bleed clips). Source is
// either a media-table blob (user uploads) or a URL (template/demo assets).
export interface VideoElementProps extends BaseElement {
  type: 'video';
  mediaId?: string; // Dexie media table row id (user-uploaded recording)
  videoSrc?: string; // URL source (public asset) — used when mediaId is unset
  objectFit?: 'contain' | 'cover' | 'fill';
  borderRadius?: number;
  opacity?: number;
  trimStart?: number; // seconds into the recording playback starts
  trimEnd?: number; // seconds into the recording playback stops
  keepAudio?: boolean; // play and export the recording's own sound; unset is silent
  volume?: number; // 0..1 of the recording's sound; unset is 1
  naturalVideoWidth?: number;
  naturalVideoHeight?: number;
  durationSeconds?: number; // source duration, probed on upload
}

// Animated gesture hints (tap ripples, swipe trails) for App Preview videos.
// On the canvas they loop forever so the designer can see them; in the export
// they play once at triggerTime (or loop when gestureRepeat is set).
export type GestureType =
  | 'tap'
  | 'double-tap'
  | 'swipe-left'
  | 'swipe-right'
  | 'swipe-up'
  | 'swipe-down';

export interface GestureElementProps extends BaseElement {
  type: 'gesture';
  gestureType: GestureType;
  color: string;
  triggerTime?: number; // seconds into the video the gesture plays; default 0.5
  gestureDuration?: number; // seconds one play lasts; default 1.2
  gestureRepeat?: boolean; // loop for the whole video instead of playing once
}

// A sound on an App Preview board: music, a voiceover, a tap click. It plays
// with the editor preview and is mixed into the exported MP4's audio track.
// Like a recording, the file lives in the Dexie `media` table and the element
// keeps only the row id, which is also what carries it through project.json
// and every storage provider (see lib/account/projectBundle.ts). Position and
// size are unused; the element is never drawn.
export interface AudioElementProps extends BaseElement {
  type: 'audio';
  mediaId?: string; // Dexie media row id of the uploaded sound
  startTime?: number; // second of the preview the sound comes in at; default 0
  trimStart?: number; // seconds into the file playback starts
  trimEnd?: number; // seconds into the file playback stops
  volume?: number; // 0..1; unset is 1
  durationSeconds?: number; // source duration, probed on upload
}

export type ArtboardElement =
  | TextElementProps
  | ShapeElementProps
  | DeviceFrameElementProps
  | ImageElementProps
  | VideoElementProps
  | VideoDeviceElementProps
  | GestureElementProps
  | AudioElementProps;

/**
 * One locale's overrides for one element. Every field is optional and anything
 * absent falls back to the base element, which is what makes "change the design
 * once" true: only the keys listed here can ever differ between languages.
 *
 * Deliberately NOT here: position, size, rotation, scale, opacity, shadow,
 * blur, colours, alignment, device model, 3D pose, animation. Once every
 * property can differ, nothing is shared and the propagation guarantee is gone,
 * which is the duplicate model with extra steps.
 *
 * Also deliberately NOT here: fontSize. Auto-shrink for a long translation is
 * DERIVED at projection time (see resolveLocaleFontSize), never stored, so a
 * later change to the base fontSize cannot leave one language behind.
 */
export interface ElementLocaleOverride {
  /** Text elements only. */
  content?: string;
  /** Script substitution, or a hand-picked face for this language. */
  fontFamily?: string;
  /** Device / image / video: the app UI inside the frame is itself localized. */
  screenshotSrc?: string;
  imageSrc?: string;
  mediaId?: string;
  /** Illustrator's Visibility variable: drop a badge in this language only. */
  hidden?: boolean;
  // --- detachable properties -------------------------------------------------
  // Shared with every other language UNTIL the user pulls one apart for this
  // element (see `detached`). Held here so a language that genuinely needs its
  // own metrics or its own box can have them: Nastaliq Urdu and Arabic need
  // more leading than Latin at the same size, and a German compound can overrun
  // a box that English fits. A value present here does nothing while its key is
  // absent from `detached`.
  fontSize?: number;
  lineHeight?: number;
  letterSpacing?: number;
  fontWeight?: string;
  textAlign?: string;
  color?: string;
  position?: Point;
  size?: Size;
  rotation?: number;
  scale?: number;
  /**
   * The property names this element keeps its own copy of in THIS language.
   * Anything not listed follows the shared design, which is what keeps "change
   * it once and every language gets it" true for everything the user has not
   * deliberately taken manual control of. Re-attaching drops both the name and
   * the stored value, so the element snaps back to the base design. A detached
   * key whose value is null is unset in this language: the element draws that
   * property's default here, whatever the base sets.
   */
  detached?: string[];
  /**
   * 'auto' means a machine wrote it, so "Update translations" may refresh it.
   * 'manual' means a person did, so nothing ever overwrites it without an
   * explicit opt-in. Set to 'manual' the moment the user types in the field.
   */
  origin?: 'auto' | 'manual';
  /**
   * hash32 of the BASE value this was derived from. When the base text is
   * edited the hash stops matching and the cell reads "English changed since
   * this was translated". Never auto-propagates; every reference tool makes
   * refreshing an explicit action because silent propagation destroys reviewed
   * human translations.
   */
  sourceHash?: string;
}

/** One language the project exports. `code` is a STORE locale, see LOCALES. */
export interface LocaleEntry {
  code: string; // 'de-DE', 'zh-Hans', 'pt-BR'
  /** Substitute a script-appropriate family at projection time. Default true. */
  autoFont?: boolean;
  /** Shrink overflowing text rather than clipping it. Default true. */
  autoFit?: boolean;
}

/**
 * Project-scoped config, MIRRORED onto every artboard. It belongs on Project,
 * but the four db.projects.put sites write exactly {id, name, timestamp,
 * projectData} and bundleFromJson drops every top-level key it does not know,
 * so a Project field is destroyed by the first edit after load. This lives
 * where projectData goes instead. getLocalization() reads the first board that
 * has it and normalizeLocalization() re-stamps every board on load, so a board
 * that arrives from an import or a duplicate cannot cause drift.
 */
export interface ProjectLocalization {
  /** The language the base document is written in. Defaults to 'en-US'. */
  baseLocale: string;
  /** Export languages in order. Never contains baseLocale. */
  locales: LocaleEntry[];
}

/**
 * App Store creative art, new in iOS 27: the product page header, the image a
 * search result shows, or one universal image that App Store Connect can use
 * for both. Specs and Apple's safe areas live in src/lib/creative/specs.ts.
 */
export type CreativeAssetKind = 'header' | 'search' | 'universal';

/**
 * What the app icon artboard keeps of its own (src/lib/appIcon/). The board is
 * the icon as iOS shows it, 1024 x 1024; every other size and store is made
 * from it when it is exported.
 */
export interface AppIconSettings {
  /**
   * How the front layer shows in iOS's dark icons, where the system draws its
   * own dark background behind it. 'light' turns it white, for a design whose
   * front is too dark to see there. Unset is as designed.
   */
  dark?: 'light';
  /**
   * The app's name under the icon in the previews, and in the export's
   * folder and README, as the user typed it. Unset follows the project name.
   */
  appName?: string;
}

/** See DeviceFrameElementProps.captureScreen. */
export interface CaptureScreen {
  /** A link the app opens, such as `myapp://settings`. Absent: the screen the app opens on. */
  link?: string;
}

export interface ArtboardState {
  id: string;
  name: string;
  position: Point;
  size: Size;
  elements: ArtboardElement[];
  /**
   * Set when this artboard is App Store creative art rather than a screenshot.
   * Its size is Apple's and stays that way: the Canvas Size dialog, the device
   * format conversion and the export's extra App Store sizes all leave it
   * alone. It never takes part in a shared background picture or in an
   * element continuing across artboard edges, and it exports under its
   * placement's name instead of a screenshot number. Unset is a screenshot.
   */
  creativeAsset?: CreativeAssetKind;
  /**
   * Set when this artboard is the app's icon rather than a screenshot. Like
   * header art it keeps its own size (1024 x 1024), never joins a shared
   * background picture or an element crossing artboard edges, takes no part
   * in the device sets, and exports under its own name. Its elements are the
   * front layer unless marked `iconLayer: 'back'`. See src/lib/appIcon/.
   */
  appIcon?: AppIconSettings;
  backgroundColor: string;
  backgroundType?: 'solid' | 'gradient';
  backgroundGradient?: {
    color1: string;
    color2: string;
    angle: number;
  };
  /**
   * A picture drawn behind the elements and over backgroundColor /
   * backgroundGradient, so a board can have both a ground colour and art.
   *
   * Deliberately NOT another backgroundType: it renders as a real <img> layer
   * inside the board, never as a CSS background-image. WebKit paints an
   * SVG-as-image without waiting for a CSS background to decode, so a board
   * whose art came through CSS would export a PNG with the picture missing and
   * nothing reporting it (see the header of src/lib/exportRaster.ts).
   *
   * Same source shapes an image element takes: `asset:<id>`, a public path, an
   * http(s) URL or a data: URL.
   */
  backgroundImage?: string;
  /** How the picture fills its box. Defaults to 'cover'. */
  backgroundImageFit?: 'cover' | 'contain' | 'fill';
  /**
   * A colour laid over the background picture, the usual way to hold a photo
   * back so text on top of it stays readable (issue #33). Same rules as an
   * image element's tintColor: painted pixels only, unset means none.
   */
  backgroundImageTintColor?: string;
  /** How strongly the tint covers the picture. 0..1; 0 or unset is no tint. */
  backgroundImageTintOpacity?: number;
  /**
   * How far the picture reaches (issue #32).
   *
   *   'board' (or absent) only this artboard
   *   'all'              every artboard, each showing the whole picture
   *   'span'             every artboard, each showing its own SLICE, so the
   *                      set reads as sections of one larger image
   *
   * Both shared modes are sticky: normalizeBackgroundImage puts any board that
   * has no picture of its own onto the shared one, which is how an artboard
   * added later joins without the code that made it knowing this exists.
   * Slice geometry is derived, see backgroundImageSlice.
   */
  backgroundImageApply?: 'board' | 'all' | 'span';
  /**
   * Where this board sits inside a spanned picture, in artboard pixels.
   *
   * DERIVED and overwritten on every update, exactly like `position`:
   * normalizeBackgroundImage() re-stamps it from the board order, which is what
   * keeps a span correct after a board is added, deleted, duplicated, reordered
   * or resized. Authoring it does nothing.
   *
   * Canvas gaps are not part of it. The width it measures is the sum of the
   * boards' own widths, so the exported PNGs laid edge to edge rebuild the
   * picture, which is how a store listing shows them. `totalHeight` is the
   * tallest board in the group, and it is there so that every board resolves
   * the SAME cover/contain scale: sized against its own height instead, two
   * boards of different heights would crop the picture differently and the
   * slices would not line up.
   */
  backgroundImageSlice?: { offsetX: number; totalWidth: number; totalHeight: number };
  zoom: number; // Zoom level for the artboard's content itself
  exportScale?: number; // Optional export scale for higher resolution exports
  // App Preview boards: how long the timeline runs, in seconds. Unset means
  // "as long as the content needs" (the length the animations and the
  // recording add up to). Set from the timeline bar, and it is what both the
  // canvas player and the video export use.
  previewDurationSeconds?: number;
  // App Preview boards: the second the App Store shows as the video's poster
  // before it plays, set from the timeline bar. Unset means Apple's own
  // choice, 5 seconds in. The upload sends it as the preview frame time code.
  previewPosterSeconds?: number;
  // Language its text elements were last translated into (a code from the
  // translate dialog's list). Set only when a whole artboard translated
  // cleanly, so the next run knows what to use as the source instead of
  // assuming English. Unset means "unknown, detect it".
  //
  // NOT the multi-language key: it is cleared on any partial run, so keying
  // overrides off it would silently drop boards out of their language. Its one
  // job in the locale overlay is seeding a default baseLocale.
  language?: string;
  /**
   * Per-locale overrides for this board, keyed locale -> element id.
   * Absent means every language inherits this board verbatim.
   */
  localized?: Record<string, Record<string, ElementLocaleOverride>>;
  /** Project-level config, mirrored onto every board. See ProjectLocalization. */
  localization?: ProjectLocalization;
  /**
   * What was chosen for this board on other devices (the Every device view,
   * src/lib/deviceSets/), keyed by device format. Absent means the board is
   * laid out for each device on its own.
   */
  deviceSets?: Partial<Record<DeviceFormat, BoardDeviceSet>>;
  /**
   * The devices the project makes beside its own size, which the Export
   * dialog ticks. Project-level, so mirrored onto every board like
   * `localization`; read it with projectSetFormats.
   */
  deviceSetFormats?: DeviceFormat[];
}

/** The ways a board can be laid out again for another device. See src/lib/deviceSets/layout.ts. */
export type DeviceSetLayout = 'template' | 'stacked' | 'beside' | 'beside-flipped' | 'scaled';

/** A screenshot a frame shows on one device only, such as an iPad screenshot for the iPad set. */
export interface DeviceSetShot {
  screenshotSrc: string;
  naturalScreenshotWidth?: number;
  naturalScreenshotHeight?: number;
}

/** A frame's screenshot on one device: the main language's, and other languages' own. */
export interface DeviceSetScreen extends DeviceSetShot {
  /** Keyed by store locale code. A language without one shows the main language's. */
  localized?: Record<string, DeviceSetShot>;
}

/** What was chosen for one board on one device. */
export interface BoardDeviceSet {
  /** Unset is the layout picked for the board automatically. */
  layout?: DeviceSetLayout;
  /** The template's boxes for this device, by element id, in target pixels before rotation. */
  templateLayout?: Record<string, Point & Size>;
  /** Screenshots for this device only, by device element id. */
  screens?: Record<string, DeviceSetScreen>;
}



export interface Project {
  id: string;
  name: string;
  timestamp: Date;
  projectData: ArtboardState[];
  description?: string; // For template projects
  previewImage?: string; // For template projects
  category?: string; // Template category id (see TEMPLATE_CATEGORIES); groups templates into dialog tabs
  /**
   * The id written inside the template JSON, which is NOT `id` above.
   *
   * `id` is derived from the filename (`template_fg-alertlab`), the field in
   * the file is its own thing (`template_alertlab`), and for 89 of the 96
   * bundled templates the two disagree. Anything that recorded a template by
   * the file's own id has to be able to find it again, which is what this is
   * for: see handleUseDiscoverPost.
   */
  sourceId?: string;
}

/**
 * How a click asked for the selection to change.
 *
 * `toggle` is shift-click, which adds the layer to the selection or takes it
 * out again. `single` is alt-click, the way to reach one member of a group
 * without bringing the rest of it along.
 */
export type ElementSelectModifiers = { toggle?: boolean; single?: boolean };
