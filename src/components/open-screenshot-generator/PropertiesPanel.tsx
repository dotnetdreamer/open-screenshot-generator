"use client";

import type React from 'react';
import { useCallback, useEffect, useState, useRef } from 'react';
import type { ArtboardElement, TextElementProps, ShapeElementProps, DeviceFrameElementProps, ImageElementProps, DeviceType, DeviceStyleType, ArtboardState, VideoElementProps, VideoDeviceElementProps, GestureElementProps, AudioElementProps, GestureType, ElementAnimation, ElementAnimationPreset, ElementLocaleOverride, Point, Size } from '@/types/artboard';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Slider } from '@/components/ui/slider';
import { Textarea } from '@/components/ui/textarea';
import { Button } from '@/components/ui/button';
import { Popover, PopoverTrigger, PopoverContent } from '@/components/ui/popover';
import { Switch } from '@/components/ui/switch';
import { CaptureFromDeviceButton } from './capture/CaptureFromDeviceButton';
import { UploadCloudIcon, ScissorsIcon, PaintbrushIcon, Palette, Blend, Plus, Minus, Bold, Italic, Underline, Strikethrough, AlignLeft, AlignCenter, AlignRight, ClapperboardIcon, Trash2Icon, Languages, CheckIcon, CopyIcon, RotateCcw, LinkIcon, UnlinkIcon, MoreHorizontalIcon, BringToFront, SendToBack } from 'lucide-react';
import type { SpanChange } from '@/lib/spanArtboards';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { AUDIO_ACCEPT, saveAudio, saveMedia, useImageSrc, useMediaUrl, VIDEO_ACCEPT } from '@/lib/mediaStore';
import { saveImageBlobAsset } from '@/lib/mcp/assetStore';
import { DEFAULT_GRADIENT, normalizeGradient } from '@/lib/artboardBackground';
import { withBasePath } from '@/lib/basePath';
import { fitTextBox } from '@/lib/textFit';
import { soundLayerName } from '@/lib/video/audio';
import { uploadKeepsAudio, useRecordingHasSound } from '@/lib/video/recordingAudio';
import { useToast } from '@/hooks/use-toast';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { cn } from '@/lib/utils';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  SelectGroup,
  SelectLabel
} from "@/components/ui/select";
import { FontFamilySelect } from './FontFamilySelect';
import { StudioDeviceProperties } from './StudioDeviceProperties';
import { studioConversionPatch, studioModelFor } from '@/lib/device3dStudio';
import { isDevice3dStyle } from '@/lib/devicePerspective';
import type { StudioLiveHandler } from '@/lib/device3dStudioLive';
import { DEVICE_PICKER_GROUPS } from '@/lib/deviceRegistry';
import { trackScreenshotUploaded } from '@/lib/analytics';
import { DEFAULT_BASE_LOCALE, localeLabel, localeName } from '@/lib/i18n/locales';
import type { DetachableKey } from '@/lib/i18n/project';
import {
  groupCommandState,
  groupLabel,
  groupMembers,
  hasCanvasBox,
  resizeElementBox,
  unionBounds,
  type AlignEdge,
  type DistributeAxis,
} from '@/lib/elementGeometry';
import {
  AlignStartVertical,
  AlignCenterVertical,
  AlignEndVertical,
  AlignStartHorizontal,
  AlignCenterHorizontal,
  AlignEndHorizontal,
  AlignHorizontalDistributeCenter,
  AlignVerticalDistributeCenter,
  Group as GroupIcon,
  Ungroup as UngroupIcon,
} from 'lucide-react';

/** Length of the uploaded sound, or a note when its file is missing here. */
function SoundFileStatus({ element }: { element: AudioElementProps }) {
  const url = useMediaUrl(element.mediaId);
  if (!element.mediaId) return null;
  if (url === null) {
    return <p className="text-xs text-destructive">This sound file is missing from this browser. Upload it again</p>;
  }
  return element.durationSeconds ? (
    <p className="text-xs text-muted-foreground">{element.durationSeconds.toFixed(1)}s long</p>
  ) : null;
}

/** A note when the recording has no sound track to keep. */
function RecordingSoundStatus({ mediaId }: { mediaId: string | undefined }) {
  const hasSound = useRecordingHasSound(mediaId);
  if (hasSound !== false) return null;
  return <p className="text-[11px] text-muted-foreground">This recording has no sound</p>;
}

// Panel headings. Derived names read badly for the compound types
// ("Video-device Properties"), so the user-facing ones are spelled out.
const ELEMENT_PANEL_TITLES: Partial<Record<ArtboardElement['type'], string>> = {
  'video-device': 'Recording Mockup',
  video: 'Recording Properties',
  gesture: 'Gesture Hint',
  audio: 'Sound',
};

/**
 * Scale slider with 1% steppers and a top-left / center anchor.
 *
 * Committing is expensive: `handleArtboardsUpdate` deep-copies every artboard
 * twice (undo history, then a whole-project Dexie write) and re-renders the
 * studio, so one commit per slider tick pegs the main thread for the length of
 * a drag (measured: 5.0s of blocked main thread over a 40-step drag, against
 * 0.5s committing once). So the drag stays local, driving only the label and
 * the slider itself, and the element is resized when the pointer is released.
 * The steppers commit straight away: one discrete change is cheap.
 *
 * Anchor: scale multiplies the element box, which keeps the top-left pinned and
 * grows down and right. `center` compensates by moving the position half the
 * size delta, so the element grows evenly around its middle instead.
 */
/**
 * One number in the geometry row, in artboard pixels.
 *
 * A text input rather than `type="number"`, for the reason the preview length
 * field already records: the spinners are unclickable at this size and a
 * clamped controlled value fights every keystroke, so clearing the box to
 * retype it snaps straight back. The draft is a string while it is being typed
 * and commits on blur or Enter; Escape puts the committed value back.
 *
 * Committing per keystroke would be one whole-project write and one undo entry
 * per character, so nothing leaves here until the edit is finished.
 */
const GeometryField: React.FC<{
  id: string;
  label: string;
  ariaLabel: string;
  value: number;
  /** Drops a half-typed number when the selection moves to another layer. */
  elementId: string;
  onCommit: (next: number) => void;
}> = ({ id, label, ariaLabel, value, elementId, onCommit }) => {
  const [draft, setDraft] = useState<string | null>(null);
  useEffect(() => { setDraft(null); }, [elementId]);

  const commit = (raw: string | null) => {
    setDraft(null);
    if (raw === null) return;
    const next = Number.parseFloat(raw);
    // A field left empty or holding only a minus sign means "no change", not 0.
    if (!Number.isFinite(next) || next === Math.round(value)) return;
    onCommit(next);
  };

  return (
    <div className="space-y-1">
      <Label htmlFor={id} className="text-[11px] text-muted-foreground">{label}</Label>
      <Input
        id={id}
        type="text"
        inputMode="numeric"
        aria-label={ariaLabel}
        // Negatives are allowed on purpose: a layer can sit off the edge of the
        // board, and dragging has never clamped it back.
        value={draft ?? String(Math.round(value))}
        onChange={(e) => setDraft(e.target.value.replace(/[^\d.-]/g, ''))}
        onBlur={() => commit(draft)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            // Blur and nothing else. Blurring commits, so committing here too
            // would write the same number twice: two project copies, two
            // history entries and, in a live session, two published edits.
            (e.target as HTMLInputElement).blur();
          } else if (e.key === 'Escape') {
            setDraft(null);
          } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
            e.preventDefault();
            const base = draft !== null ? Number.parseFloat(draft) : value;
            if (!Number.isFinite(base)) return;
            const step = e.shiftKey ? 10 : 1;
            onCommit(Math.round(base) + (e.key === 'ArrowUp' ? step : -step));
            setDraft(null);
          }
        }}
        className="h-8 text-xs tabular-nums"
      />
    </div>
  );
};

/**
 * What the group is called, shown whenever the selection is one whole group.
 *
 * Drafted while it is typed and committed on blur or Enter, for the reason the
 * geometry fields give: a commit is a whole-project write and an undo entry, so
 * one per keystroke would fill the history with half-typed names. Remounted per
 * group by its key, which is what drops a draft when the selection moves on.
 */
const GroupNameField: React.FC<{
  name: string;
  onCommit: (next: string) => void;
}> = ({ name, onCommit }) => {
  const [draft, setDraft] = useState<string>(name);

  const commit = () => {
    const next = draft.trim();
    if (!next || next === name) {
      setDraft(name);
      return;
    }
    onCommit(next);
  };

  return (
    <Input
      id="groupName"
      aria-label="Group name"
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          // The blur handler is what commits; see GeometryField.
          (e.target as HTMLInputElement).blur();
        } else if (e.key === 'Escape') {
          setDraft(name);
        }
      }}
      className="h-8 text-xs"
      placeholder="Group name"
    />
  );
};

const SCALE_MIN = 10;
const SCALE_MAX = 500;

type ScaleAnchor = 'top-left' | 'center';

const ScaleField: React.FC<{
  id: string;
  /** Drops a half-finished drag when the selection moves to another layer. */
  elementId: string;
  scale: number | undefined;
  size: Size;
  position: Point;
  onCommit: (updates: { scale: number; position?: Point }) => void;
}> = ({ id, elementId, scale, size, position, onCommit }) => {
  const committed = Math.round((scale ?? 1) * 100);
  // Non-null only while the user is dragging this slider.
  const [draft, setDraft] = useState<number | null>(null);
  const [anchor, setAnchor] = useState<ScaleAnchor>('top-left');
  const percent = draft ?? committed;

  useEffect(() => { setDraft(null); }, [elementId]);

  const commit = (nextPercent: number) => {
    const nextScale = nextPercent / 100;
    if (anchor === 'top-left') {
      onCommit({ scale: nextScale });
      return;
    }
    const delta = (scale ?? 1) - nextScale;
    onCommit({
      scale: nextScale,
      position: { x: position.x + (size.width * delta) / 2, y: position.y + (size.height * delta) / 2 },
    });
  };

  const step = (delta: number) => {
    const next = Math.min(SCALE_MAX, Math.max(SCALE_MIN, percent + delta));
    if (next === percent) return;
    setDraft(null);
    commit(next);
  };

  return (
    <>
      <div className="flex items-center justify-between gap-1">
        <Label htmlFor={id} className="text-xs">Scale: {percent}%</Label>
        <div className="flex items-center gap-0.5">
          <Button
            type="button"
            variant="outline"
            size="icon"
            className="h-5 w-5"
            onClick={() => step(-1)}
            disabled={percent <= SCALE_MIN}
            title="Scale down 1%"
            aria-label="Scale down 1 percent"
          >
            <Minus className="h-3 w-3" />
          </Button>
          <Button
            type="button"
            variant="outline"
            size="icon"
            className="h-5 w-5"
            onClick={() => step(1)}
            disabled={percent >= SCALE_MAX}
            title="Scale up 1%"
            aria-label="Scale up 1 percent"
          >
            <Plus className="h-3 w-3" />
          </Button>
        </div>
      </div>
      <Slider
        id={id}
        min={SCALE_MIN}
        max={SCALE_MAX}
        step={1}
        value={[percent]}
        onValueChange={(value) => setDraft(value[0])}
        onValueCommit={(value) => {
          setDraft(null);
          commit(value[0]);
        }}
        className="my-2"
      />
      <div className="flex items-center gap-1">
        <span className="text-[10px] text-muted-foreground">Grow from</span>
        <div className="flex rounded-md border p-0.5">
          {(['top-left', 'center'] as ScaleAnchor[]).map((option) => (
            <button
              key={option}
              type="button"
              onClick={() => setAnchor(option)}
              aria-pressed={anchor === option}
              title={option === 'center' ? 'Scale evenly around the center' : 'Keep the top left corner in place'}
              className={cn(
                'rounded px-1.5 py-0.5 text-[10px] leading-none transition-colors',
                anchor === option ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground'
              )}
            >
              {option === 'center' ? 'Center' : 'Top left'}
            </button>
          ))}
        </div>
      </div>
    </>
  );
};

/**
 * The selected layer's id, at the top of the panel.
 *
 * Prefers the palette tile it came from (`libraryId`, the same id the tile shows
 * on hover and MCP's add_element accepts), so a designer can tell which library
 * item is on the board. Hand-built and template layers have no library id, so
 * those fall back to the element's own id, which is what the MCP tools address.
 */
const ElementIdRow: React.FC<{ element: ArtboardElement }> = ({ element }) => {
  const [copied, setCopied] = useState(false);
  const value = element.libraryId || element.id;
  const label = element.libraryId ? 'Library ID' : 'Element ID';

  // Clear the tick when the selection moves to another layer.
  useEffect(() => { setCopied(false); }, [value]);

  const copy = async () => {
    try {
      await navigator.clipboard?.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard blocked (insecure context or denied permission): the id is
      // still on screen and selectable, so there is nothing to report.
    }
  };

  return (
    <div className="mt-1 flex items-center gap-1.5">
      <span className="shrink-0 text-[10px] uppercase tracking-wide text-muted-foreground">{label}</span>
      <code className="min-w-0 flex-1 truncate rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-foreground/80" title={value}>
        {value}
      </code>
      <Button
        variant="ghost"
        size="icon"
        className="h-5 w-5 shrink-0 text-muted-foreground hover:text-foreground"
        onClick={copy}
        title={copied ? 'Copied' : `Copy ${label.toLowerCase()}`}
        aria-label={copied ? 'Copied' : `Copy ${label.toLowerCase()}`}
      >
        {copied ? <CheckIcon className="h-3 w-3" /> : <CopyIcon className="h-3 w-3" />}
      </Button>
    </div>
  );
};

/**
 * The keys that are ALWAYS a language's own, because they are the language.
 * Mirrors ALWAYS_LOCAL_KEYS. Everything else that can differ is shared until
 * the user detaches it, which is a different control (see LocaleDetachToggle).
 */
type LocalizableField = 'content' | 'screenshotSrc' | 'imageSrc' | 'mediaId';

/**
 * Short tag for a locale chip: 'de-DE' reads DE, because the region repeats the
 * language and the chip has room for two characters. A script subtag is kept,
 * since it is the only thing telling 'zh-Hans' and 'zh-Hant' apart.
 */
function localeChipTag(code: string): string {
  const [primary, second] = code.split('-');
  return second && second.length === 4
    ? `${primary.toUpperCase()}-${second}`
    : primary.toUpperCase();
}

/**
 * Marks a row that can differ per language, while a translated language is on
 * screen. Filled means this language holds a value of its own; outline means
 * the row is still showing the base language and follows every base edit. The
 * reset button exists only when there is something to give back.
 */
const LocaleFieldChip: React.FC<{
  locale: string;
  baseLanguageName: string;
  overridden: boolean;
  onReset?: () => void;
}> = ({ locale, baseLanguageName, overridden, onReset }) => (
  <span className="inline-flex items-center gap-0.5">
    <span
      className={cn(
        'rounded border px-1 py-px text-[9px] font-medium uppercase leading-none tracking-wide',
        overridden
          ? 'border-primary bg-primary text-primary-foreground'
          : 'border-border text-muted-foreground'
      )}
      title={
        overridden
          ? `${localeLabel(locale)} has its own value here`
          : `Showing ${baseLanguageName}, shared with every language`
      }
    >
      {localeChipTag(locale)}
    </span>
    {overridden && onReset && (
      <Button
        variant="ghost"
        size="icon"
        className="h-4 w-4 shrink-0 text-muted-foreground hover:text-foreground"
        onClick={onReset}
        title={`Reset to ${baseLanguageName}`}
        aria-label={`Reset to ${baseLanguageName}`}
      >
        <RotateCcw className="h-3 w-3" />
      </Button>
    )}
  </span>
);

/**
 * One line under a group of properties no language can hold on its own, so a
 * translator is told before the edit rather than after it lands everywhere.
 */
const SharedLanguagesNote: React.FC<{ className?: string }> = ({ className }) => (
  <p className={cn('text-[10px] text-muted-foreground', className)}>Shared across all languages</p>
);

/**
 * What the geometry rows cover. Geometry is one decision, not three: a language
 * that needs its own box has to move and resize it on the canvas as well, and
 * those edits land on position and size rather than on the scale slider. Half
 * of it detached would move the element in every language the moment the user
 * dragged it, which is exactly the surprise the toggle exists to prevent.
 */
const GEOMETRY_KEYS: DetachableKey[] = ['position', 'size', 'scale'];

/**
 * The rest of the groups, for the same reason geometry is one: a toggle has to
 * cover every key its control can write, or the user detaches what the label
 * names and the next drag of the slider beside it still lands on every language.
 */

/** A gradient wins over the flat colour, so the fill is one decision. */
const SHAPE_FILL_KEYS: DetachableKey[] = ['fillColor', 'fillGradient'];

/** Uniform and per corner are two faces of the same control. */
const CORNER_RADIUS_KEYS: DetachableKey[] = [
  'borderRadiusType',
  'borderRadius',
  'borderRadiusTopLeft',
  'borderRadiusTopRight',
  'borderRadiusBottomRight',
  'borderRadiusBottomLeft',
];

/** The presets and the Reset Transform button write all five at once. */
const IMAGE_TRANSFORM_KEYS: DetachableKey[] = [
  'skewX',
  'skewY',
  'perspectiveX',
  'perspectiveY',
  'matrix3d',
];

/** The four screenshot sliders write one rect, and the fit frames the same image. */
const SCREENSHOT_PLACEMENT_KEYS: DetachableKey[] = ['screenshotRect', 'screenshotObjectFit'];

/** Custom Matrix3D only means anything while the perspective is set to custom. */
const DEVICE_PERSPECTIVE_KEYS: DetachableKey[] = ['styleType', 'matrix3d'];

/** Start and end are one trim. */
const TRIM_KEYS: DetachableKey[] = ['trimStart', 'trimEnd'];

/** The volume means nothing while the recording's sound is off. */
const RECORDING_SOUND_KEYS: DetachableKey[] = ['keepAudio', 'volume'];

/** Looping decides whether the trigger time means anything, so it goes with it. */
const GESTURE_TIMING_KEYS: DetachableKey[] = ['gestureRepeat', 'triggerTime', 'gestureDuration'];

/** One row of buttons, so one toggle: bold, italic and the two decorations. */
const TEXT_STYLE_KEYS: DetachableKey[] = ['fontWeight', 'fontStyle', 'textDecoration'];

/** A text outline is its colour and its width, one control. */
const TEXT_OUTLINE_KEYS: DetachableKey[] = ['outlineColor', 'outlineWidth'];

/** A text gradient wins over its colour, so the fill is one decision, as for shapes. */
const TEXT_FILL_KEYS: DetachableKey[] = ['color', 'fillGradient'];

/** Where a new text gradient ends: orange, or blue when the text already is that orange. */
const textGradientEnd = (start: string) => (start.trim().toLowerCase() === '#ff7a1f' ? '#3b82f6' : '#ff7a1f');

/**
 * The colour a text outline gets when only its width is set. The outline's
 * colour field shows a black swatch while it is empty, so this is the colour
 * the panel was already showing.
 */
const DEFAULT_OUTLINE_COLOR = '#000000';

/**
 * The width a text outline gets when only its colour is set: about 8% of the
 * type, in steps of 0.5. Same units as fontSize.
 */
const defaultOutlineWidth = (fontSize: number) => Math.max(0.5, Math.round(fontSize * 0.16) / 2);

/**
 * The BaseElement properties this panel has no field for. Geometry comes from
 * dragging on the canvas, and shadow and blur are written by the AI agent and
 * the MCP tools, so without this list there would be no way to say "the icon
 * sits on the other side in Arabic", which is the whole reason detaching stopped
 * being an allowlist.
 */
type BaseDetachGroupId = 'position' | 'size' | 'scale' | 'rotation' | 'opacity' | 'shadow' | 'blur';

const BASE_DETACH_GROUPS: { id: BaseDetachGroupId; label: string; keys: DetachableKey[] }[] = [
  // Split, not one "Position and size" row. Dragging in a translated language
  // detaches `position` on its own, so a combined row would claim the whole
  // group was shared while it was not, and there would be no way to hand back
  // just the position of one mockup without losing its size with it.
  { id: 'position', label: 'Position', keys: ['position'] },
  { id: 'size', label: 'Size', keys: ['size'] },
  { id: 'scale', label: 'Scale', keys: ['scale'] },
  { id: 'rotation', label: 'Rotation', keys: ['rotation'] },
  { id: 'opacity', label: 'Opacity', keys: ['opacity'] },
  { id: 'shadow', label: 'Shadow', keys: ['shadow'] },
  { id: 'blur', label: 'Blur', keys: ['blur'] },
];

/**
 * Type-specific properties with no field here either. Tracking is the one that
 * earns its row: the AI agent and the MCP tools set it, and spacing that suits
 * Latin is wrong for Arabic or Thai at the same size.
 */
const EXTRA_DETACH_GROUPS: Partial<
  Record<ArtboardElement['type'], { id: string; label: string; keys: DetachableKey[] }[]>
> = {
  text: [{ id: 'letterSpacing', label: 'Letter spacing', keys: ['letterSpacing'] }],
};

/**
 * Groups that already have a toggle sitting beside the control that edits them,
 * per element type. Anything listed here is left out of the catch-all section so
 * the same keys are not offered twice, two inches apart, in the same panel.
 */
const BASE_GROUPS_WITH_A_CONTROL: Record<ArtboardElement['type'], BaseDetachGroupId[]> = {
  // Position and size are claimed on every drawn type by the X/Y/W/H row,
  // which carries its own pair of toggles. They stay two groups rather than
  // one: a drag in a translated language detaches `position` on its own, so a
  // combined row would claim the size was detached too.
  text: ['position', 'size'],
  shape: ['position', 'size'],
  gesture: ['position', 'size'],
  device: ['position', 'size', 'scale', 'rotation'],
  'video-device': ['position', 'size', 'scale', 'rotation'],
  image: ['position', 'size', 'scale', 'opacity'],
  video: ['position', 'size', 'scale', 'opacity'],
  // Never drawn, so none of the visual properties mean anything for a sound.
  audio: ['position', 'size', 'scale', 'rotation', 'opacity', 'shadow', 'blur'],
};

/**
 * Reset, at the two scopes a single property toggle cannot reach.
 *
 * The per-property way back is the detach toggle itself: re-attaching drops the
 * stored value, so a second control for one property would be a second way to
 * do the same thing. What has no other route is "undo the whole afternoon",
 * which is what these are, and why both of the wide ones ask first: they throw
 * away translations the user may have paid for.
 */
const LocaleResetControls: React.FC<{
  languageName: string;
  baseLanguageName: string;
  /** The element reset only appears when there is something of its own to drop. */
  hasElementOverrides: boolean;
  onReset: (scope: 'element' | 'artboard' | 'project') => void;
}> = ({ languageName, baseLanguageName, hasElementOverrides, onReset }) => {
  const [pending, setPending] = useState<'artboard' | 'project' | null>(null);

  const confirmations = {
    artboard: {
      title: `Reset this artboard to ${baseLanguageName}?`,
      body: `Every element on this artboard gives up what it holds in ${languageName}, translated text included, and goes back to the shared design.`,
      action: 'Reset artboard',
    },
    project: {
      title: `Reset every element in ${languageName}?`,
      body: `Every element on every artboard gives up what it holds in ${languageName}, translated text included, and goes back to the shared design.`,
      action: 'Reset language',
    },
  } as const;

  const confirmation = pending ? confirmations[pending] : null;

  return (
    <div className="border-t pt-3 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <Label className="text-xs font-medium">{languageName} overrides</Label>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              className="h-6 w-6 shrink-0 text-muted-foreground hover:text-foreground"
              title="More reset options"
              aria-label="More reset options"
            >
              <MoreHorizontalIcon className="h-4 w-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={() => setPending('artboard')}>
              Reset this artboard to base
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setPending('project')}>
              Reset every element in this language
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {hasElementOverrides && (
        <Button
          variant="outline"
          size="sm"
          className="h-7 w-full justify-start gap-1.5 text-xs"
          title={`Give up everything this element holds in ${languageName}, translated text included`}
          onClick={() => onReset('element')}
        >
          <RotateCcw className="h-3 w-3" />
          Reset this element to base
        </Button>
      )}
      <AlertDialog
        open={pending !== null}
        onOpenChange={(open) => {
          if (!open) setPending(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{confirmation?.title}</AlertDialogTitle>
            <AlertDialogDescription>{confirmation?.body}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                const scope = pending;
                setPending(null);
                if (scope) onReset(scope);
              }}
            >
              {confirmation?.action}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};

/**
 * Says where one shared property stands in the language on screen, and flips it.
 *
 * Shared is the default and is the whole point of the feature, so the control
 * stays quiet until the user pulls the property apart. The chip carries the
 * STATE and the icon carries the ACTION, which is why a detached row shows a
 * link icon beside the words "This language only": the words say where the
 * property stands, the icon says what the click will do. Detached, this button
 * is also the way back, so there is no second control doing the same job.
 */
const LocaleDetachToggle: React.FC<{
  locale: string;
  /** Names the property in the tooltip, e.g. "Line height". */
  what: string;
  languageName: string;
  detached: boolean;
  onToggle: (detach: boolean) => void;
}> = ({ locale, what, languageName, detached, onToggle }) => {
  const action = detached ? 'Back to shared' : `Set ${what.toLowerCase()} for ${languageName} only`;
  // Detached, this button IS the reset for the property, so the tooltip says
  // what the click costs rather than leaving the user hunting for a bin icon.
  const hint = detached ? `Back to shared, drops the ${what.toLowerCase()} ${languageName} kept` : action;
  return (
    <span className="inline-flex items-center gap-1">
      {detached && (
        <span
          className="rounded border border-primary bg-primary px-1 py-px text-[9px] font-medium uppercase leading-none tracking-wide text-primary-foreground"
          title={`${localeLabel(locale)} has its own ${what.toLowerCase()}`}
        >
          {localeChipTag(locale)}
        </span>
      )}
      <Button
        type="button"
        variant="ghost"
        size="sm"
        aria-pressed={detached}
        title={hint}
        aria-label={action}
        onClick={() => onToggle(!detached)}
        className="h-5 shrink-0 gap-1 px-1 text-[10px] font-normal text-muted-foreground hover:text-foreground [&_svg]:size-3"
      >
        {detached ? <LinkIcon /> : <UnlinkIcon />}
        {detached ? 'This language only' : 'Shared'}
      </Button>
    </span>
  );
};

interface PropertiesPanelProps {
  selectedElement: ArtboardElement | null;
  onUpdateElement: (updates: Partial<ArtboardElement>) => void;
  /**
   * Update an element by id even when it is no longer selected. Used to
   * commit pending text edits when the input never fires blur (e.g. the
   * user clicks the artboard, which deselects the element and unmounts
   * the input before blur is delivered).
   */
  onUpdateElementById?: (elementId: string, updates: Partial<ArtboardElement>) => void;
  onStudioLive?: StudioLiveHandler;
  /**
   * Open the translate dialog scoped to a single text element. Omitted when
   * the host has no translation flow to offer.
   */
  onTranslateElement?: (elementId: string) => void;
  /** Something can translate: the user's own AI or the app's free translator. */
  translationAvailable?: boolean;
  /**
   * Take a screenshot from the running simulator or emulator into a frame, or
   * open Capture on it (src/components/open-screenshot-generator/capture/).
   * Omitted when the host has no Capture to offer.
   */
  onCaptureScreenshot?: (elementId: string) => void;
  /**
   * Cut an image element's subject out in place, keeping its frame
   * (src/lib/cutout). Omitted when the host has no background remover.
   */
  onRemoveImageBackground?: (elementId: string) => void;
  activeArtboardDetails?: ArtboardState | null;
  /** The selected element is on the app icon artboard, so its form offers the icon's two layers. */
  onIconBoard?: boolean;
  /**
   * Board-level form edits. `scope: 'all'` writes every board in one commit,
   * which is what a background picture shared across the strip needs.
   */
  onUpdateArtboardDetails?: (updates: Partial<ArtboardState>, scope?: 'board' | 'all') => void;
  /**
   * The language on screen, or null for the base language. Only text, fonts
   * and screenshots can ever differ per language, so when this is set the
   * panel marks those rows and says out loud that the rest is shared. Absent
   * means the panel behaves exactly as it does for a single-language project.
   */
  activeLocale?: string | null;
  /** The language the document is written in. Named in every reset control. */
  baseLocale?: string;
  /** The selected element's overrides in `activeLocale`, when it has any. */
  localeOverride?: ElementLocaleOverride;
  /**
   * The selected element BEFORE projection, so the panel can show what the
   * base language says next to a translation that replaced it.
   */
  baseElement?: ArtboardElement;
  /** Drops one override key, handing the row back to the base language. */
  onResetLocaleField?: (field: LocalizableField) => void;
  /**
   * The property names the selected element keeps its own copy of in
   * `activeLocale`. Anything absent follows the shared design.
   */
  localeDetached?: string[];
  /**
   * Pulls one shared property apart for `activeLocale`, or hands it back.
   * Omitted when the host has no detach flow, which falls back to the plain
   * "Shared across all languages" note.
   */
  onToggleLocaleDetach?: (keys: DetachableKey[], detach: boolean) => void;
  /**
   * Hands everything back to the base design at one of three scopes: the
   * selected element, every element on the active artboard, or every element in
   * the active language. Omitted when the host has no reset flow, which hides
   * the controls rather than offering a button that does nothing.
   */
  onResetLocaleOverrides?: (scope: 'element' | 'artboard' | 'project') => void;
  /**
   * Every selected layer. With two or more the panel shows the arrange section
   * instead of a single element's form, because none of the per-element
   * controls could say which of them it was about.
   */
  selectedElementIds?: string[];
  /** Line the selection up on one edge of the box it already spans. */
  onAlignElements?: (edge: AlignEdge) => void;
  /** Even out the gaps between three or more selected layers. */
  onDistributeElements?: (axis: DistributeAxis) => void;
  onGroupElements?: () => void;
  onUngroupElements?: () => void;
  /**
   * Whether the selected layers carry on across the side edges of their
   * artboard, and in front of or behind the other artboard's layers. Omitted
   * when the host has no such setting, which hides the control.
   */
  onUpdateSpan?: (change: SpanChange) => void;
  /** Name the group the selection is, which writes the name to every member. */
  onRenameGroup?: (groupId: string, name: string) => void;
  /** Put the selection's bounding box at an exact spot on the board. */
  onMoveSelectionTo?: (x: number | null, y: number | null) => void;
  /** Every layer on the active board, used to tell whether Ungroup has work to do. */
  layerElements?: ArtboardElement[];
  className?: string;
}

// Transform presets for quick application
const transformPresets = [
  {
    name: 'None',
    description: 'No transform',
    values: { skewX: 0, skewY: 0, perspectiveX: 0, perspectiveY: 0, matrix3d: '' }
  },
  {
    name: 'Slight Tilt',
    description: 'Slight perspective tilt',
    values: { skewX: 0, skewY: 0, perspectiveX: 5, perspectiveY: 2, matrix3d: '' }
  },
  {
    name: 'Left Perspective',
    description: 'Strong left perspective',
    values: { skewX: 0, skewY: 0, perspectiveX: 0, perspectiveY: 25, matrix3d: '' }
  },
  {
    name: 'Right Perspective',
    description: 'Strong right perspective',
    values: { skewX: 0, skewY: 0, perspectiveX: 0, perspectiveY: -25, matrix3d: '' }
  },
  {
    name: 'Skew Right',
    description: 'Skew to the right',
    values: { skewX: 15, skewY: 0, perspectiveX: 0, perspectiveY: 0, matrix3d: '' }
  },
  {
    name: 'Skew Left',
    description: 'Skew to the left',
    values: { skewX: -15, skewY: 0, perspectiveX: 0, perspectiveY: 0, matrix3d: '' }
  },
  {
    name: 'App Store Style',
    description: 'Popular app store preview style',
    values: { skewX: 0, skewY: 0, perspectiveX: 0, perspectiveY: 0, matrix3d: 'matrix3d(1.11397, -0.175046, 0, 6.13e-05, 0.536454, 0.828959, 0, -5.99e-05, 0, 0, 1, 0, -76.0176, 64.4342, 0, 1)' }
  }
];

// Predefined solid colors
const solidColorPalette = [
  '#E97451', // Burnt Sienna
  '#FF8C00', // Dark Orange
  '#FF0000', // Red
  '#FF69B4', // Hot Pink
  '#9370DB', // Medium Purple
  '#4169E1', // Royal Blue
  '#0000FF', // Blue
  '#40E0D0', // Turquoise
  '#00CED1', // Dark Turquoise
  '#3CB371', // Medium Sea Green
  '#32CD32', // Lime Green
  '#006400', // Dark Green
  '#FFD700', // Gold
  '#D4AF37', // Metallic Gold
  '#8B4513', // Saddle Brown
  '#A52A2A', // Brown
  '#800000', // Maroon
  '#FFFFFF', // White
  '#808080', // Gray
  '#000000', // Black
];

// Expanded gradient presets with more modern and stylish options
const gradientPresets = [
  // Original aesthetically pleasing gradients
  { color1: '#00F260', color2: '#0575E6', angle: 45 },  // Green to Blue
  { color1: '#1A2980', color2: '#26D0CE', angle: 45 },  // Deep Blue to Cyan
  { color1: '#FC5C7D', color2: '#6A82FB', angle: 45 },  // Pink to Purple
  { color1: '#FFAFBD', color2: '#ffc3a0', angle: 45 },  // Light Pink to Light Orange
  
  // New modern vibrant gradients (inspired by your image)
  { color1: '#00FFCC', color2: '#00FF85', angle: 0 },   // Aqua to Mint
  { color1: '#00FFAA', color2: '#42A6FF', angle: 90 },  // Mint to Blue
  { color1: '#4158D0', color2: '#C850C0', angle: 45 },  // Royal Blue to Magenta
  { color1: '#0093E9', color2: '#80D0C7', angle: 160 }, // Azure to Turquoise
  { color1: '#00DBDE', color2: '#FC00FF', angle: 90 },  // Turquoise to Pink
  { color1: '#08AEEA', color2: '#2AF598', angle: 0 },   // Blue to Green
  
  // Vibrant color transitions
  { color1: '#FF9A8B', color2: '#FF6A88', angle: 45 },  // Coral to Pink
  { color1: '#FBAB7E', color2: '#F7CE68', angle: 0 },   // Orange to Yellow
  { color1: '#85FFBD', color2: '#FFFB7D', angle: 45 },  // Mint to Yellow
  { color1: '#FA8BFF', color2: '#2BD2FF', angle: 90 },  // Pink to Blue
  { color1: '#FF3CAC', color2: '#784BA0', angle: 135 }, // Magenta to Purple
  
  // Subtle professional gradients
  { color1: '#D4FC79', color2: '#96E6A1', angle: 45 },  // Lime to Green
  { color1: '#E2B0FF', color2: '#9F44D3', angle: 90 },  // Lavender to Purple
  { color1: '#F9D423', color2: '#FF4E50', angle: 45 },  // Yellow to Red
  { color1: '#A1C4FD', color2: '#C2E9FB', angle: 180 }, // Blue to Light Blue
  { color1: '#FFECD2', color2: '#FCB69F', angle: 0 },   // Cream to Peach
  
  // Dark mode friendly gradients
  { color1: '#434343', color2: '#000000', angle: 90 },  // Dark Gray to Black
  { color1: '#4B1248', color2: '#F0C27B', angle: 45 },  // Dark Purple to Gold
  { color1: '#093028', color2: '#237A57', angle: 45 },  // Dark Green to Forest Green
  { color1: '#1e3c72', color2: '#2a5298', angle: 180 }, // Navy Blue shades
  { color1: '#5D4157', color2: '#A8CABA', angle: 135 }, // Mauve to Pastel Green
];

/**
 * How often a control being dragged is allowed to reach the project.
 *
 * A colour panel and a slider both fire an event per animation frame, and every
 * one of those is a whole commit: an undo entry, a re-render of every board and
 * a scheduled save. Committing all of them made dragging crawl. ~8 a second is
 * still live to the eye and roughly an eighth of the work.
 */
const DRAG_COMMIT_MS = 120;

/**
 * Show every change immediately, commit at most one per DRAG_COMMIT_MS.
 *
 * The control renders from `draft` while a drag is in flight and goes back to
 * the committed prop the moment the two agree, so there is no mirror to go
 * stale when the selection changes underneath it. The last value always lands:
 * every change with no timer pending schedules one.
 */
function useThrottledCommit<T>(value: T, commit: (next: T) => void) {
  const [draft, setDraft] = useState<T | null>(null);
  const latest = useRef(value);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const commitRef = useRef(commit);
  commitRef.current = commit;

  useEffect(() => {
    if (draft !== null && Object.is(draft, value)) setDraft(null);
  }, [draft, value]);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  const push = useCallback((next: T) => {
    latest.current = next;
    setDraft(next);
    if (timer.current) return;
    timer.current = setTimeout(() => {
      timer.current = null;
      commitRef.current(latest.current);
    }, DRAG_COMMIT_MS);
  }, []);

  return [draft === null ? value : draft, push] as const;
}

/** Colour swatch plus hex field, throttled. `''` means "not set". */
function ColorField({
  id,
  value,
  placeholder,
  onCommit,
}: {
  id?: string;
  value: string;
  placeholder?: string;
  onCommit: (next: string) => void;
}) {
  const [shown, push] = useThrottledCommit(value, onCommit);
  // A colour input rejects anything that is not #rrggbb, and rejecting it
  // silently resets the swatch to black, so an empty or half-typed value gets a
  // stand-in rather than being handed over.
  const swatch = /^#[0-9a-fA-F]{6}$/.test(shown) ? shown : '#000000';
  return (
    <div className="flex items-center">
      <Input
        id={id}
        type="color"
        className="w-8 h-8 p-1 cursor-pointer"
        value={swatch}
        onChange={(e) => push(e.target.value)}
      />
      <Input
        type="text"
        className="flex-1 h-8 ml-2 text-xs font-mono"
        value={shown}
        placeholder={placeholder}
        onChange={(e) => push(e.target.value)}
      />
    </div>
  );
}

/** A slider whose drag does not commit on every frame. */
function ThrottledSlider({
  id,
  value,
  min,
  max,
  step,
  disabled,
  className,
  onCommit,
}: {
  id?: string;
  value: number;
  min: number;
  max: number;
  step: number;
  disabled?: boolean;
  className?: string;
  onCommit: (next: number) => void;
}) {
  const [shown, push] = useThrottledCommit(value, onCommit);
  return (
    <Slider
      id={id}
      min={min}
      max={max}
      step={step}
      value={[shown]}
      disabled={disabled}
      className={className}
      onValueChange={(next) => push(next[0])}
    />
  );
}

/**
 * The board's background picture, small. Its own component because the artboard
 * form is a conditional return inside PropertiesPanel and a hook cannot live
 * there. Resolves an `asset:<id>` the same way every other surface does.
 */
function BackgroundImageThumb({ src }: { src: string }) {
  const resolved = useImageSrc(src);
  return (
    <div className="h-12 w-12 shrink-0 overflow-hidden rounded border border-border bg-muted">
      {resolved ? (
        <img src={withBasePath(resolved)} alt="" className="h-full w-full object-cover" draggable={false} />
      ) : null}
    </div>
  );
}

// DEFAULT_GRADIENT / normalizeGradient live in @/lib/artboardBackground so the
// panel, the canvas renderer and the PNG export all repair a half-filled
// gradient the same way. See the note there on why that matters.

export function PropertiesPanel({
  selectedElement, 
  onUpdateElement, 
  onUpdateElementById,
  onStudioLive,
  selectedElementIds,
  onAlignElements,
  onDistributeElements,
  onGroupElements,
  onUngroupElements,
  onUpdateSpan,
  onRenameGroup,
  onMoveSelectionTo,
  layerElements,
  onTranslateElement,
  translationAvailable = false,
  onCaptureScreenshot,
  onRemoveImageBackground,
  activeArtboardDetails,
  onIconBoard = false,
  onUpdateArtboardDetails,
  activeLocale,
  baseLocale,
  localeOverride,
  baseElement,
  onResetLocaleField,
  localeDetached,
  onToggleLocaleDetach,
  onResetLocaleOverrides,
  className
}: PropertiesPanelProps) {
  // Use a ref to track client-side initialization
  const isClient = useRef(false);
  const { toast } = useToast();
  const [isClientSide, setIsClientSide] = useState(false);

  // A translated language is on screen only when it is a real one and not the
  // base. Everything locale-aware below hangs off this single flag, so a
  // project without languages renders the panel it has always rendered.
  const baseLanguageCode = baseLocale || DEFAULT_BASE_LOCALE;
  const localeActive = !!activeLocale && activeLocale !== baseLanguageCode;
  const baseLanguageName = localeName(baseLanguageCode);
  const localeLanguageName = localeActive && activeLocale ? localeName(activeLocale) : '';

  const localeChip = (field: LocalizableField) =>
    localeActive && activeLocale ? (
      <LocaleFieldChip
        locale={activeLocale}
        baseLanguageName={baseLanguageName}
        overridden={localeOverride?.[field] !== undefined}
        onReset={onResetLocaleField ? () => onResetLocaleField(field) : undefined}
      />
    ) : null;

  const sharedNote = (className?: string) =>
    localeActive ? <SharedLanguagesNote className={className} /> : null;

  const isKeyDetached = (key: DetachableKey) => !!localeDetached?.includes(key);

  /**
   * The affordance that replaces the "Shared across all languages" note on rows
   * a language IS allowed to hold its own copy of. Renders nothing outside a
   * translated language, and the plain note when the host offers no detach
   * flow, so both of those keep the panel they have always had.
   */
  const detachToggle = (keys: DetachableKey | DetachableKey[], what: string) => {
    if (!localeActive || !activeLocale) return null;
    if (!onToggleLocaleDetach) return <SharedLanguagesNote />;
    const group = Array.isArray(keys) ? keys : [keys];
    // ANY key detached reads as detached. Editing in a translated language pulls
    // apart only the property that actually changed, so a partly detached group
    // is now the normal case, and `every` would have claimed a group was shared
    // while one of its keys was not. Clicking hands the whole group back, which
    // is what "reset this control to base" means.
    const detached = group.some(isKeyDetached);
    return (
      <LocaleDetachToggle
        locale={activeLocale}
        what={what}
        languageName={localeLanguageName}
        detached={detached}
        // One call for the whole group, not one per key: a geometry toggle
        // covers three keys, and three separate commits in one click would all
        // start from the same artboards snapshot and only the last would land.
        onToggle={(next) => {
          const changing = group.filter((key) => isKeyDetached(key) !== next);
          if (changing.length > 0) onToggleLocaleDetach(changing, next);
        }}
      />
    );
  };

  /**
   * A control's label with its detach affordance beside it. Returns the label
   * UNTOUCHED outside a translated language, so a project with no languages
   * renders the same DOM it rendered before any of this existed.
   */
  const detachLabelRow = (
    label: React.ReactNode,
    keys: DetachableKey | DetachableKey[],
    what: string
  ) =>
    localeActive ? (
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
        {label}
        {detachToggle(keys, what)}
      </div>
    ) : (
      label
    );

  /**
   * Detaching the family or the size is how the user says "I am choosing this
   * myself", so the automatic helpers stand down (see resolveElementForLocale).
   * That is invisible from the canvas, so the row says it.
   */
  const detachNote = (key: DetachableKey, text: string) =>
    localeActive && isKeyDetached(key) ? (
      <p className="text-[10px] text-muted-foreground">{text}</p>
    ) : null;

  /**
   * The base properties with no field in this panel (see BASE_DETACH_GROUPS).
   * They still get a toggle, because the edit that needs them per language is
   * made on the canvas or by the agent, and there would otherwise be nowhere to
   * say so beforehand. Nothing here without a translated language on screen, and
   * nothing here without a host to take the toggle.
   */
  /**
   * Position and size, in artboard pixels, measured from the board's top left.
   *
   * X and Y are `position` exactly as the data holds it, so the field round
   * trips what a drag writes. W and H are the RENDERED size, `size * scale`,
   * which is what a pixel on the board measures; the commit writes `size` and
   * leaves `scale` alone, matching the edge resize handles, so the Scale slider
   * beside it does not jump to a number that means nothing.
   *
   * For a rotated layer these are its upright box, which is why X can disagree
   * with where "Align to left edges" puts it.
   */
  const renderGeometryProperties = (element: ArtboardElement) => {
    const scale = element.scale || 1;
    const commit = (next: Partial<{ x: number; y: number; width: number; height: number }>) => {
      // No fitting while a translated language is on screen: fitTextBox
      // measures what is rendered and writes a shared size, so a long headline
      // in one language would resize every other language's box with it.
      onUpdateElement(resizeElementBox(element, next, !localeActive));
    };
    return (
      <div className="space-y-2">
        <Label className="text-xs font-medium">Position and size</Label>
        <div className="grid grid-cols-4 gap-2">
          <GeometryField
            id="elementX"
            label="X"
            ariaLabel="X position in pixels"
            elementId={element.id}
            value={element.position.x}
            onCommit={(x) => commit({ x })}
          />
          <GeometryField
            id="elementY"
            label="Y"
            ariaLabel="Y position in pixels"
            elementId={element.id}
            value={element.position.y}
            onCommit={(y) => commit({ y })}
          />
          <GeometryField
            id="elementWidth"
            label="W"
            ariaLabel="Width in pixels"
            elementId={element.id}
            value={element.size.width * scale}
            onCommit={(width) => commit({ width })}
          />
          <GeometryField
            id="elementHeight"
            label="H"
            ariaLabel="Height in pixels"
            elementId={element.id}
            value={element.size.height * scale}
            onCommit={(height) => commit({ height })}
          />
        </div>
        {/* Two toggles, not one. A drag in a translated language detaches
            `position` on its own, so a single control would claim the size was
            per-language too. */}
        {localeActive ? (
          <div className="space-y-1">
            {detachLabelRow(<span className="text-[11px] text-muted-foreground">Position</span>, ['position'], 'Position')}
            {detachLabelRow(<span className="text-[11px] text-muted-foreground">Size</span>, ['size'], 'Size')}
          </div>
        ) : null}
        <p className="text-[10px] text-muted-foreground">Measured from the top left of the artboard</p>
      </div>
    );
  };

  /**
   * Whether the selection carries on across the left and right edges of its
   * artboard onto the one beside it, and which side of that artboard's own
   * elements it lands on (BaseElement.spanArtboards and spanBehind). Takes the
   * whole selection, so one control serves a single layer and several.
   */
  /**
   * On the app icon artboard: which of the icon's two layers a layer is in
   * (src/lib/appIcon/specs.ts). The canvas keeps the background ones under
   * the front ones, so the board looks the way its layers export.
   */
  const renderIconLayerControl = (element: ArtboardElement) => {
    if (!onIconBoard || element.type === 'audio') return null;
    const back = element.iconLayer === 'back';
    return (
      <div className="space-y-2 border-t pt-3" data-testid="icon-layer-control">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-medium">Icon layer</span>
          <div className="inline-flex rounded-md bg-muted p-0.5" role="radiogroup" aria-label="Icon layer">
            {(
              [
                { value: 'front', label: 'Front' },
                { value: 'back', label: 'Back' },
              ] as const
            ).map((option) => (
              <button
                key={option.value}
                type="button"
                role="radio"
                aria-checked={(option.value === 'back') === back}
                onClick={() => onUpdateElement({ iconLayer: option.value === 'back' ? 'back' : undefined } as Partial<ArtboardElement>)}
                className={cn(
                  'rounded px-2.5 py-1 text-[11px] font-medium transition-colors',
                  (option.value === 'back') === back ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'
                )}
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>
        <p className="text-[10px] text-muted-foreground">
          {back
            ? 'Behind your logo. In dark mode, iPhone hides the back'
            : 'Your logo or letter. In dark mode, iPhone shows only the front'}
        </p>
      </div>
    );
  };

  const renderSpanControls = (elements: ArtboardElement[]) => {
    const boxed = elements.filter((el) => el.type !== 'audio');
    // The app icon is one board; nothing on it continues onto another.
    if (onIconBoard) return null;
    if (!onUpdateSpan || boxed.length === 0) return null;
    const on = boxed.every((el) => el.spanArtboards === true);
    const mixed = !on && boxed.some((el) => el.spanArtboards === true);
    const behind = on && boxed.every((el) => el.spanBehind === true);
    const front = on && boxed.every((el) => !el.spanBehind);
    return (
      <div className="space-y-2 border-t pt-3">
        <div className="flex items-center justify-between gap-2">
          <Label htmlFor="spanArtboards" className="text-xs font-medium">
            Continue across artboards
          </Label>
          <Switch
            id="spanArtboards"
            checked={on}
            onCheckedChange={(checked) => onUpdateSpan({ spanArtboards: checked })}
          />
        </div>
        <p className="text-[10px] text-muted-foreground">
          {on
            ? 'The part past a side edge shows on the artboard beside it'
            : mixed
              ? 'Some of these continue and some are cut off at the edge'
              : 'Cut off at the edge of this artboard'}
        </p>
        {on ? (
          <div className="space-y-1">
            <Label className="text-[11px] text-muted-foreground">On the other artboard</Label>
            <div className="flex gap-2">
              <Button
                variant={front ? 'default' : 'outline'}
                size="sm"
                className="flex-1"
                aria-pressed={front}
                title="Draw it over that artboard's own elements"
                onClick={() => onUpdateSpan({ spanBehind: false })}
              >
                <BringToFront className="mr-1 h-3.5 w-3.5" />
                In front
              </Button>
              <Button
                variant={behind ? 'default' : 'outline'}
                size="sm"
                className="flex-1"
                aria-pressed={behind}
                title="Draw it under that artboard's own elements"
                onClick={() => onUpdateSpan({ spanBehind: true })}
              >
                <SendToBack className="mr-1 h-3.5 w-3.5" />
                Behind
              </Button>
            </div>
          </div>
        ) : null}
        {sharedNote()}
      </div>
    );
  };

  const renderLocaleBaseProperties = (element: ArtboardElement) => {
    if (!localeActive || !onToggleLocaleDetach) return null;
    const covered = BASE_GROUPS_WITH_A_CONTROL[element.type] || [];
    const groups = [
      ...BASE_DETACH_GROUPS.filter((group) => !covered.includes(group.id)),
      ...(EXTRA_DETACH_GROUPS[element.type] || []),
    ];
    if (groups.length === 0) return null;
    return (
      <div className="border-t pt-3 flex flex-col space-y-2">
        <Label className="text-xs font-medium">Other properties</Label>
        <p className="text-[11px] text-muted-foreground">
          No field for these here: they come from the canvas, the AI agent or the
          MCP tools. Detach one to give {localeLanguageName} its own value
        </p>
        {groups.map((group) => (
          <div key={group.id} className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
            <span className="text-xs">{group.label}</span>
            {detachToggle(group.keys, group.label)}
          </div>
        ))}
      </div>
    );
  };

  /**
   * Bookkeeping, not a value: an override carrying only these says nothing about
   * this language and must not light up a reset button.
   */
  const OVERRIDE_BOOKKEEPING_KEYS = new Set(['origin', 'sourceHash', 'detached']);

  const selectedHasLocaleOverrides =
    (localeDetached?.length ?? 0) > 0 ||
    Object.entries((localeOverride ?? {}) as Record<string, unknown>).some(
      ([key, value]) => value !== undefined && !OVERRIDE_BOOKKEEPING_KEYS.has(key)
    );

  /**
   * The way back at element, artboard and project scope. Absent outside a
   * translated language and absent without a host to run the reset, so both of
   * those render the panel they always rendered.
   */
  const renderLocaleResetControls = (hasElementOverrides: boolean) =>
    localeActive && onResetLocaleOverrides ? (
      <LocaleResetControls
        languageName={localeLanguageName}
        baseLanguageName={baseLanguageName}
        hasElementOverrides={hasElementOverrides}
        onReset={onResetLocaleOverrides}
      />
    ) : null;

  // Background state for artboard
  const [solidColor, setSolidColor] = useState('#FFFFFF');
  const [gradientColor1, setGradientColor1] = useState(DEFAULT_GRADIENT.color1);
  const [gradientColor2, setGradientColor2] = useState(DEFAULT_GRADIENT.color2);
  const [gradientAngle, setGradientAngle] = useState(DEFAULT_GRADIENT.angle);
  const [activeBackgroundTab, setActiveBackgroundTab] = useState<'solid' | 'gradient'>('solid');

  const [localContent, setLocalContent] = useState('');
  // Uncommitted text-content edit, keyed by element id so it can still be
  // committed after the element is deselected (blur may never fire).
  const pendingTextEditRef = useRef<{ elementId: string; content: string } | null>(null);
  const hiddenFileInputRef = useRef<HTMLInputElement>(null);
  const [uploadPurpose, setUploadPurpose] = useState<'customFrame' | 'screenshot' | 'image' | null>(null);

  const [screenshotLeft, setScreenshotLeft] = useState(5);
  const [screenshotTop, setScreenshotTop] = useState(5);
  const [screenshotWidth, setScreenshotWidth] = useState(90);
  const [screenshotHeight, setScreenshotHeight] = useState(90);

  // Text element states for styling options
  const [fontWeight, setFontWeight] = useState<string>('normal');
  const [fontStyle, setFontStyle] = useState<string>('normal');
  const [textDecoration, setTextDecoration] = useState<string>('none');
  const [textAlign, setTextAlign] = useState<string>('left');
  const [lineHeight, setLineHeight] = useState<number>(1.2);

  // Add state for shape corner controls
  const [borderRadiusType, setBorderRadiusType] = useState<'uniform' | 'individual'>('uniform');
  const [uniformBorderRadius, setUniformBorderRadius] = useState<number>(0);
  const [cornerTopLeft, setCornerTopLeft] = useState<number>(0);
  const [cornerTopRight, setCornerTopRight] = useState<number>(0);
  const [cornerBottomRight, setCornerBottomRight] = useState<number>(0);
  const [cornerBottomLeft, setCornerBottomLeft] = useState<number>(0);
  const [customPoints, setCustomPoints] = useState<number>(5);
  
  // Add state for circle inner radius
  const [innerRadius, setInnerRadius] = useState<number>(0);
  
  // Add state for fill opacity
  const [fillOpacity, setFillOpacity] = useState<number>(1);

  // Function to convert CSS variables to hex color
  const cssVarToHex = (cssVar: string): string => {
    // Check if it's a CSS variable format like 'hsl(var(--card))'
    if (cssVar?.toLowerCase().includes('var(--') || cssVar?.toLowerCase().includes('hsl')) {
      // Return a default color that matches the theme
      return '#FFFFFF'; // Default white to match light theme card color
    }
    return cssVar || '#FFFFFF';
  };

  useEffect(() => {
    // Mark as client-side rendered to avoid hydration issues
    isClient.current = true;
    setIsClientSide(true);

    // Commit any text edit left pending for a different (deselected) element
    // before syncing local state to the new selection.
    const pending = pendingTextEditRef.current;
    if (pending && pending.elementId !== selectedElement?.id) {
      pendingTextEditRef.current = null;
      onUpdateElementById?.(pending.elementId, { content: pending.content });
    }
    
    if (selectedElement?.type === 'text') {
      const textElement = selectedElement as TextElementProps;
      // Don't clobber an in-progress edit of the same element (e.g. the
      // element moved while the input still holds unsaved text).
      if (!pendingTextEditRef.current || pendingTextEditRef.current.elementId !== textElement.id) {
        setLocalContent(textElement.content);
      }
      // Set text styling states with default values if not present
      setFontWeight(textElement.fontWeight || 'normal');
      setFontStyle(textElement.fontStyle || 'normal');
      setTextDecoration(textElement.textDecoration || 'none');
      setTextAlign(textElement.textAlign || 'left');
      setLineHeight(textElement.lineHeight || 1.2);
    }
    if (selectedElement?.type === 'device') {
      const deviceElement = selectedElement as DeviceFrameElementProps;
      if (deviceElement.screenshotRect) { // Applies to all device types if rect exists
        setScreenshotLeft(deviceElement.screenshotRect.left);
        setScreenshotTop(deviceElement.screenshotRect.top);
        setScreenshotWidth(deviceElement.screenshotRect.width);
        setScreenshotHeight(deviceElement.screenshotRect.height);
      } else {
        // Default values if no rect (e.g. before screenshot upload)
        setScreenshotLeft(5);
        setScreenshotTop(5);
        setScreenshotWidth(90);
        setScreenshotHeight(90);
      }
    }
    if (selectedElement?.type === 'shape') {
      const shapeElement = selectedElement as ShapeElementProps;
      // Initialize shape-specific states
      setCustomPoints(shapeElement.customPoints || 5);
      setInnerRadius(shapeElement.innerRadius || 0);
      // 0 is a clear fill, so only a shape with none set shows 100%.
      setFillOpacity(shapeElement.fillOpacity ?? 1);
      
      // Initialize corner radius states
      setBorderRadiusType(shapeElement.borderRadiusType || 'uniform');
      setUniformBorderRadius(typeof shapeElement.borderRadius === 'number' ? shapeElement.borderRadius : 0);
      setCornerTopLeft(shapeElement.borderRadiusTopLeft || 0);
      setCornerTopRight(shapeElement.borderRadiusTopRight || 0);
      setCornerBottomRight(shapeElement.borderRadiusBottomRight || 0);
      setCornerBottomLeft(shapeElement.borderRadiusBottomLeft || 0);
    }

    // Initialize background controls when artboard is selected and after client-side rendering
    if (isClient.current && !selectedElement && activeArtboardDetails) {
      // Convert CSS variables to hex if needed
      const backgroundColor = cssVarToHex(activeArtboardDetails.backgroundColor);
      setSolidColor(backgroundColor);
      setActiveBackgroundTab(activeArtboardDetails.backgroundType || 'solid');
      
      if (activeArtboardDetails.backgroundGradient) {
        const gradient = normalizeGradient(activeArtboardDetails.backgroundGradient);
        setGradientColor1(gradient.color1);
        setGradientColor2(gradient.color2);
        setGradientAngle(gradient.angle);
      }
    }
  }, [selectedElement, activeArtboardDetails]);

  // Handle background tab change
  const handleBackgroundTabChange = (value: string) => {
    if (!onUpdateArtboardDetails) return;
    
    const tabValue = value as 'solid' | 'gradient';
    setActiveBackgroundTab(tabValue);
    
    // When switching tabs, update the background type
    const updates: Partial<ArtboardState> = {
      backgroundType: tabValue
    };
    
    // Initialize gradient settings when switching to gradient, and repair any
    // half-filled gradient that came in with the project.
    if (tabValue === 'gradient' && activeArtboardDetails) {
      updates.backgroundGradient = normalizeGradient(
        activeArtboardDetails.backgroundGradient || {
          color1: gradientColor1,
          color2: gradientColor2,
          angle: gradientAngle
        }
      );
    }
    
    onUpdateArtboardDetails(updates);
  };

  // Handle solid color change
  const handleSolidColorChange = (color: string) => {
    if (!onUpdateArtboardDetails) return;
    
    // Don't allow setting CSS variables through the color picker
    if (color?.toLowerCase().includes('var(') || color?.toLowerCase().includes('hsl(var')) {
      color = '#FFFFFF';
    }
    
    setSolidColor(color);
    onUpdateArtboardDetails({ backgroundColor: color });
  };

  // Handle gradient color or angle change
  const handleGradientChange = (
    property: 'color1' | 'color2' | 'angle',
    value: string | number
  ) => {
    if (!onUpdateArtboardDetails || !activeArtboardDetails) return;
    
    const updates = normalizeGradient(
      activeArtboardDetails.backgroundGradient || {
        color1: gradientColor1,
        color2: gradientColor2,
        angle: gradientAngle
      }
    );
    
    if (property === 'color1') {
      setGradientColor1(value as string);
      updates.color1 = value as string;
    } else if (property === 'color2') {
      setGradientColor2(value as string);
      updates.color2 = value as string;
    } else if (property === 'angle') {
      setGradientAngle(value as number);
      updates.angle = value as number;
    }
    
    onUpdateArtboardDetails({ backgroundGradient: updates });
  };

  // Apply a gradient preset
  const applyGradientPreset = (preset: { color1: string; color2: string; angle: number }) => {
    if (!onUpdateArtboardDetails) return;
    
    setGradientColor1(preset.color1);
    setGradientColor2(preset.color2);
    setGradientAngle(preset.angle);
    
    onUpdateArtboardDetails({
      backgroundType: 'gradient',
      backgroundGradient: preset
    });
  };

  // --- board background picture (issue #32) --------------------------------
  // The picture is a layer over the colour or gradient, not a third background
  // type, so switching the ground colour never throws the artwork away.

  const backgroundImage = activeArtboardDetails?.backgroundImage;
  const backgroundImageApply = activeArtboardDetails?.backgroundImageApply || 'board';
  // Both shared modes write every board, so every board is one commit and one
  // undo, and none of them is left holding a picture the others dropped.
  const backgroundImageScope = backgroundImageApply === 'board' ? 'board' : 'all';

  const handleBackgroundImageFitChange = (fit: 'cover' | 'contain' | 'fill') => {
    onUpdateArtboardDetails?.({ backgroundImageFit: fit }, backgroundImageScope);
  };

  // Through the same scope as the picture itself: a shared picture tinted on
  // one board only would leave the rest of the strip untinted for good, since
  // normalizeBackgroundImage fills an empty board but never overwrites one.
  const handleBackgroundImageTintChange = (updates: Partial<ArtboardState>) => {
    onUpdateArtboardDetails?.(updates, backgroundImageScope);
  };

  /**
   * How far the picture reaches: this board, every board, or every board with
   * its own slice. The two shared modes are written to all boards at once, and
   * normalizeBackgroundImage keeps artboards made later on the same picture.
   */
  const handleBackgroundImageApplyChange = (apply: 'board' | 'all' | 'span') => {
    if (!backgroundImage) return;
    if (apply === 'board') {
      // Unlink, rather than delete: every board keeps the picture it already
      // has and simply stops following the others, so stepping back from a
      // shared background can never throw somebody's artwork away. Removing it
      // board by board is one click each, and it is undoable.
      onUpdateArtboardDetails?.({ backgroundImageApply: 'board' }, 'all');
      return;
    }
    onUpdateArtboardDetails?.(
      {
        backgroundImage,
        backgroundImageFit: activeArtboardDetails?.backgroundImageFit || 'cover',
        // The tint rides along, or the boards that pick the picture up here
        // would show it untinted next to the one that has it. Defaulted rather
        // than passed through: undefined does not survive the JSON hop to the
        // editor window, so an untinted board would leave the others' tints in
        // place and the strip would come out half tinted.
        backgroundImageTintColor: activeArtboardDetails?.backgroundImageTintColor ?? '',
        backgroundImageTintOpacity: activeArtboardDetails?.backgroundImageTintOpacity ?? 0,
        backgroundImageApply: apply,
      },
      'all'
    );
  };

  /**
   * Its own file input, deliberately. `hiddenFileInputRef` is attached at three
   * render sites (the element branch, the device form inside it, and this
   * form), and React nulls a shared ref whenever any one of them unmounts, so
   * sharing it left this button dead after a device had ever been selected.
   */
  const boardBackgroundInputRef = useRef<HTMLInputElement>(null);

  const handleBoardBackgroundFileSelected = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (boardBackgroundInputRef.current) boardBackgroundInputRef.current.value = '';
    if (!file) return;
    try {
      // Stored once and referenced, like every other upload: every board of a
      // shared picture holds the same asset:<id>, so the media table keeps one
      // row and the browser one decoded copy (see mediaStore's url cache).
      const asset = await saveImageBlobAsset(file, { name: file.name });
      onUpdateArtboardDetails?.(
        {
          backgroundImage: asset.ref,
          backgroundImageFit: activeArtboardDetails?.backgroundImageFit || 'cover',
          backgroundImageTintColor: activeArtboardDetails?.backgroundImageTintColor ?? '',
          backgroundImageTintOpacity: activeArtboardDetails?.backgroundImageTintOpacity ?? 0,
          backgroundImageApply,
        },
        backgroundImageScope
      );
    } catch (error) {
      toast({
        title: 'Could not load image',
        description: error instanceof Error ? error.message : 'The file could not be read.',
        variant: 'destructive',
      });
    }
  };

  const handleRemoveBackgroundImage = () => {
    // Cleared with an empty string, never by leaving the key out: an intent
    // from a detached panel travels as JSON and JSON drops undefined.
    onUpdateArtboardDetails?.(
      {
        backgroundImage: '',
        backgroundImageApply: 'board',
        backgroundImageTintColor: '',
        backgroundImageTintOpacity: 0,
      },
      backgroundImageScope
    );
  };

  // Text lays out from more than its content: the family, the size, the weight
  // and the line height all change how much room it needs, and the box clips.
  // Anything that moves one of those goes through here, which folds the box fix
  // into the SAME update so the change stays one undo.
  const TEXT_LAYOUT_KEYS: Array<keyof TextElementProps> = [
    'content',
    'fontSize',
    'fontFamily',
    'fontWeight',
    'fontStyle',
    'lineHeight',
    'letterSpacing',
  ];

  const applyTextUpdate = async (updates: Partial<TextElementProps>) => {
    const element = selectedElement?.type === 'text' ? (selectedElement as TextElementProps) : null;
    // Growing the box is a base-language operation. fitTextBox grows only and
    // splits the growth above and below, so it moves position.y, and position
    // is shared: fitting a long German headline here would drag the English
    // one down too. In a translated language the overflow is answered by
    // shrinking the type at projection time instead.
    if (!element || localeActive || !TEXT_LAYOUT_KEYS.some((key) => key in updates)) {
      onUpdateElement(updates);
      return;
    }
    // A family picked a second ago can still be downloading, and measuring
    // then would size the box for the fallback face.
    if (typeof updates.fontFamily === 'string') {
      try {
        await document.fonts.load(`16px "${updates.fontFamily}"`);
      } catch {
        // Unknown family: fall through and measure whatever renders.
      }
    }
    const next = { ...element, ...updates } as TextElementProps;
    const fit = fitTextBox(next, next.content);
    onUpdateElement(fit ? { ...updates, ...fit } : updates);
  };

  // Text element handlers
  const handleTextContentChange = (elementId: string, content: string) => {
    setLocalContent(content);
    pendingTextEditRef.current = { elementId, content };
  };

  const handleTextContentBlur = () => {
    const pending = pendingTextEditRef.current;
    if (!pending) return;
    pendingTextEditRef.current = null;
    if (selectedElement?.type === 'text' && selectedElement.id === pending.elementId) {
      const element = selectedElement as TextElementProps;
      if (pending.content !== element.content) {
        void applyTextUpdate({ content: pending.content });
      }
    } else {
      // Selection already moved on; commit to the original element.
      onUpdateElementById?.(pending.elementId, { content: pending.content });
    }
  };

  // Device element handlers
  const handleImageUploadButtonClick = (purpose: 'customFrame' | 'screenshot' | 'image') => {
    setUploadPurpose(purpose);
    hiddenFileInputRef.current?.click();
  };

  // App Preview recordings (device screen video + standalone video element)
  const videoFileInputRef = useRef<HTMLInputElement>(null);
  const handleRecordingSelected = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (videoFileInputRef.current) videoFileInputRef.current.value = '';
    if (!file || !selectedElement) return;
    try {
      const { id, probe } = await saveMedia(file, file.name);
      const keepAudio = selectedElement.type === 'video-device' || selectedElement.type === 'video'
        ? uploadKeepsAudio(selectedElement)
        : undefined;
      if (selectedElement.type === 'video-device') {
        onUpdateElement({
          mediaId: id,
          naturalVideoWidth: probe.width,
          naturalVideoHeight: probe.height,
          durationSeconds: probe.duration,
          trimStart: undefined,
          trimEnd: undefined,
          keepAudio,
        });
      } else if (selectedElement.type === 'video') {
        onUpdateElement({
          mediaId: id,
          videoSrc: undefined,
          naturalVideoWidth: probe.width,
          naturalVideoHeight: probe.height,
          durationSeconds: probe.duration,
          trimStart: undefined,
          trimEnd: undefined,
          keepAudio,
        });
      }
    } catch (error) {
      toast({
        title: 'Could not load recording',
        description: error instanceof Error ? error.message : 'The file could not be read.',
        variant: 'destructive',
      });
    }
  };

  // Sound layers. Same media table as recordings, probed as audio.
  const audioFileInputRef = useRef<HTMLInputElement>(null);
  const handleSoundSelected = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (audioFileInputRef.current) audioFileInputRef.current.value = '';
    if (!file || selectedElement?.type !== 'audio') return;
    try {
      const { id, duration } = await saveAudio(file, file.name);
      onUpdateElement({
        mediaId: id,
        durationSeconds: duration,
        trimStart: undefined,
        trimEnd: undefined,
        // A layer still on its default name takes the file's.
        ...(!selectedElement.name || selectedElement.name === 'Sound'
          ? { name: soundLayerName(file.name) }
          : {}),
      });
    } catch (error) {
      toast({
        title: 'Could not load sound',
        description: error instanceof Error ? error.message : 'The file could not be read.',
        variant: 'destructive',
      });
    }
  };

  const secondsInput = (value: number | undefined, onChange: (v: number | undefined) => void, id: string, placeholder: string) => (
    <Input
      id={id}
      type="number"
      min={0}
      step={0.1}
      className="h-8 text-xs"
      value={value ?? ''}
      placeholder={placeholder}
      onChange={(e) => {
        const raw = e.target.value;
        if (raw === '') return onChange(undefined);
        const v = parseFloat(raw);
        if (!Number.isNaN(v) && v >= 0) onChange(v);
      }}
    />
  );

  // Uploads land in the Dexie media table and the element keeps only an
  // asset:<id> reference — inlining the file as a data URL made every undo
  // snapshot and autosave duplicate it (issue #19).
  const handleFileSelected = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    const purpose = uploadPurpose;
    if (hiddenFileInputRef.current) {
      hiddenFileInputRef.current.value = "";
    }
    setUploadPurpose(null);
    if (!file || !purpose) return;
    try {
      const asset = await saveImageBlobAsset(file, { name: file.name });
      if (purpose === 'customFrame' && selectedElement && selectedElement.type === 'device' && (selectedElement as DeviceFrameElementProps).deviceType === 'custom') {
        onUpdateElement({ customFrameSrc: asset.ref, screenshotSrc: undefined, screenshotRect: undefined, naturalScreenshotHeight: undefined, naturalScreenshotWidth: undefined });
      } else if (purpose === 'screenshot') {
        // Predefined devices already carry a padded screen area, so the
        // screenshot should FILL it (0,0,100,100); insetting reveals the
        // black screen background as a fake bezel and hides the notch /
        // punch-hole (black on black). Only the 'custom' frame needs the
        // 5% inset. Mirrors DeviceFrameElement's own upload handler.
        const isCustomFrame =
          selectedElement?.type === 'device' &&
          (selectedElement as DeviceFrameElementProps).deviceType === 'custom';
        onUpdateElement({
          screenshotSrc: asset.ref,
          naturalScreenshotWidth: asset.width,
          naturalScreenshotHeight: asset.height,
          screenshotRect: isCustomFrame
            ? { left: 5, top: 5, width: 90, height: 90 }
            : { left: 0, top: 0, width: 100, height: 100 },
        });
        trackScreenshotUploaded({
          source: 'properties_panel',
          deviceType:
            selectedElement?.type === 'device'
              ? (selectedElement as DeviceFrameElementProps).deviceType
              : undefined,
        });
      } else if (purpose === 'image') {
        onUpdateElement({
          imageSrc: asset.ref,
          imageAlt: file.name,
        });
      }
    } catch (error) {
      toast({
        title: 'Could not load image',
        description: error instanceof Error ? error.message : 'The file could not be read.',
        variant: 'destructive',
      });
    }
  };

  const handleScreenshotRectChange = (type: 'left' | 'top' | 'width' | 'height', value: number) => {
    const currentRect = (selectedElement as DeviceFrameElementProps)?.screenshotRect || { left: 5, top: 5, width: 90, height: 90 };
    const newRect = { ...currentRect };

    if (type === 'left') { setScreenshotLeft(value); newRect.left = value; }
    if (type === 'top') { setScreenshotTop(value); newRect.top = value; }
    if (type === 'width') { setScreenshotWidth(value); newRect.width = value; }
    if (type === 'height') { setScreenshotHeight(value); newRect.height = value; }

    onUpdateElement({ screenshotRect: newRect });
  };

  // Add device style type handler
  const handleDeviceStyleTypeChange = (styleType: string) => {
    if (selectedElement?.type === 'device') {
      if (styleType === '3d-studio' && selectedElement.styleType !== '3d-studio') {
        // Starts from the angle the device already shows, in a box fitted to it.
        onUpdateElement(studioConversionPatch(selectedElement as DeviceFrameElementProps));
        return;
      }
      onUpdateElement({ styleType: styleType as DeviceStyleType });
    }
  };
  
  // Add custom matrix3d handler
  const handleCustomMatrix3dChange = (matrix3d: string) => {
    if (selectedElement?.type === 'device') {
      onUpdateElement({ matrix3d });
    }
  };

  // Fix: Define the renderDeviceProperties function here
  const renderDeviceProperties = (element: DeviceFrameElementProps) => {
    // The upload writes to whichever element the panel was handed, so in a
    // translated language it lands in that language's override map on its own.
    // All this row owes the user is the chip saying which language it hits.
    const screenshotUploadButton = (
      <div className="flex flex-wrap gap-2">
        <Button
          variant="outline"
          size="sm"
          onClick={() => handleImageUploadButtonClick('screenshot')}
          className="text-xs h-8"
        >
          <UploadCloudIcon className="w-3 h-3 mr-1.5" />
          {element.screenshotSrc ? 'Change Screenshot' : 'Upload Screenshot'}
        </Button>
        {onCaptureScreenshot && (
          <CaptureFromDeviceButton
            deviceType={element.deviceType}
            kind="screenshot"
            onClick={() => onCaptureScreenshot(element.id)}
          />
        )}
      </div>
    );

    return (
    <>
      {element.deviceType !== 'custom' && (
        <div className="flex flex-col space-y-1 min-w-[150px]">
          <Label htmlFor="deviceModel" className="text-xs">
            Device Model
          </Label>
          <Select
            value={element.deviceType}
            onValueChange={(v) => {
              if (v !== element.deviceType) {
                // The layout routes deviceType changes through the
                // screen-aware swap (bounds refit + overlay adaptation).
                onUpdateElement({ deviceType: v as DeviceType });
              }
            }}
          >
            <SelectTrigger id="deviceModel" className="h-8 text-xs">
              <SelectValue placeholder="Select Device" />
            </SelectTrigger>
            <SelectContent>
              {DEVICE_PICKER_GROUPS.map((group) => (
                <SelectGroup key={group.label}>
                  <SelectLabel>{group.label}</SelectLabel>
                  {group.devices.map((d) => (
                    <SelectItem key={d.id} value={d.id}>{d.label}</SelectItem>
                  ))}
                </SelectGroup>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}
      {element.deviceType === 'custom' && (
        <Button
          variant="outline"
          size="sm"
          onClick={() => handleImageUploadButtonClick('customFrame')}
          className="text-xs h-8"
        >
          <UploadCloudIcon className="w-3 h-3 mr-1.5" />
          {element.customFrameSrc ? 'Change Mockup' : 'Upload Mockup'}
        </Button>
      )}
      {localeActive ? (
        <div className="flex flex-col space-y-1.5 items-start">
          <div className="flex items-center gap-1.5">
            <Label className="text-xs">Screenshot</Label>
            {localeChip('screenshotSrc')}
          </div>
          {screenshotUploadButton}
        </div>
      ) : (
        screenshotUploadButton
      )}

      <div className="flex flex-col space-y-1 min-w-[150px]">
        <ScaleField
          id="deviceScale"
          elementId={element.id}
          scale={element.scale}
          size={element.size}
          position={element.position}
          onCommit={onUpdateElement}
        />
        {detachToggle(['scale'], 'scale')}
      </div>
      <div className="flex flex-col space-y-1 min-w-[150px]">
        {detachLabelRow(
          <Label htmlFor="deviceRotation" className="text-xs">
            Rotation: {Math.round(element.rotation || 0)}°
          </Label>,
          'rotation',
          'Rotation'
        )}
        <Slider
          id="deviceRotation"
          min={-180}
          max={180}
          step={1}
          value={[element.rotation || 0]}
          onValueChange={(value) => onUpdateElement({ rotation: value[0] })}
          className="my-2"
        />
      </div>

      {/* Device style type selector with the new perspective options */}
      <div className="flex flex-col space-y-1 min-w-[150px]">
        {detachLabelRow(
          <Label htmlFor="deviceStyleType" className="text-xs">
            Device Perspective
          </Label>,
          // The custom matrix below is only reachable through this select, so
          // the two travel together.
          DEVICE_PERSPECTIVE_KEYS,
          'Perspective'
        )}
        <Select
          value={element.styleType || 'normal'}
          onValueChange={handleDeviceStyleTypeChange}
        >
          <SelectTrigger id="deviceStyleType" className="h-8 text-xs">
            <SelectValue placeholder="Select Perspective" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="normal">Normal</SelectItem>
            {/* Only devices with a studio model can be turned freely. */}
            {(studioModelFor(element.deviceType) || element.styleType === '3d-studio') && (
              <SelectItem value="3d-studio">3D Studio (any angle)</SelectItem>
            )}
            <SelectItem value="3d-left">3D Left Side</SelectItem>
            <SelectItem value="3d-right">3D Right Side</SelectItem>
            <SelectItem value="perspective-left">Left Angle</SelectItem>
            <SelectItem value="perspective-slight-left">Slight Left</SelectItem>
            <SelectItem value="perspective-right">Right Angle</SelectItem>
            <SelectItem value="perspective-slight-right">Slight Right</SelectItem>
            <SelectItem value="perspective-front">Front Angle</SelectItem>
            <SelectItem value="custom">Custom Matrix3D</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {/* 3D pose + body finish (only for the true-3D styles) */}
      {(element.styleType === '3d-left' || element.styleType === '3d-right') && (
        <>
          <div className="flex flex-col space-y-1 min-w-[150px]">
            {detachLabelRow(
              <Label htmlFor="devicePose3d" className="text-xs">3D Pose</Label>,
              'pose3d',
              'Pose'
            )}
            <Select
              value={element.pose3d || 'classic'}
              onValueChange={(v) => onUpdateElement({ pose3d: v as DeviceFrameElementProps['pose3d'] })}
            >
              <SelectTrigger id="devicePose3d" className="h-8 text-xs">
                <SelectValue placeholder="Select Pose" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="classic">Classic</SelectItem>
                <SelectItem value="front">Front</SelectItem>
                <SelectItem value="upright">Upright</SelectItem>
                <SelectItem value="side">Side</SelectItem>
                <SelectItem value="tilted">Tilted</SelectItem>
                <SelectItem value="reclined">Reclined</SelectItem>
                <SelectItem value="laying">Laying</SelectItem>
                <SelectItem value="floating">Floating</SelectItem>
                <SelectItem value="drifting">Drifting</SelectItem>
                <SelectItem value="isometric">Isometric</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="flex flex-col space-y-1 min-w-[150px]">
            {detachLabelRow(
              <Label htmlFor="deviceFinish3d" className="text-xs">Body Finish</Label>,
              'frameColor3d',
              'Body finish'
            )}
            <Select
              value={element.frameColor3d || 'titanium'}
              onValueChange={(v) => onUpdateElement({ frameColor3d: v as DeviceFrameElementProps['frameColor3d'] })}
            >
              <SelectTrigger id="deviceFinish3d" className="h-8 text-xs">
                <SelectValue placeholder="Select Finish" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="titanium">Titanium</SelectItem>
                <SelectItem value="black">Black</SelectItem>
                <SelectItem value="white">White</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </>
      )}

      {/* 3D Studio: free angle, lens, finish and light */}
      {element.styleType === '3d-studio' && studioModelFor(element.deviceType) && (
        <StudioDeviceProperties
          element={element}
          onUpdateElement={onUpdateElement}
          onUpdateElementById={onUpdateElementById}
          onStudioLive={onStudioLive}
          labelRow={(label, keys, what) => detachLabelRow(label, keys, what)}
        />
      )}

      {/* Colored-frame controls for the flat styles */}
      {!isDevice3dStyle(element.styleType) && element.deviceType !== 'custom' && (
        <>
          <div className="grid grid-cols-2 gap-2 min-w-[100%]">
            <div>
              {detachLabelRow(
                <Label htmlFor="deviceFrameColor" className="text-xs">Frame Color</Label>,
                'frameColor',
                'Frame color'
              )}
              <div className="flex mt-1.5">
                <Input
                  id="deviceFrameColor"
                  type="color"
                  className="w-8 h-8 p-1 cursor-pointer"
                  value={element.frameColor || '#111111'}
                  onChange={(e) => onUpdateElement({ frameColor: e.target.value })}
                />
                <Input
                  type="text"
                  className="flex-1 h-8 ml-2 text-xs"
                  value={element.frameColor || ''}
                  placeholder="default"
                  onChange={(e) => onUpdateElement({ frameColor: e.target.value || undefined })}
                />
              </div>
            </div>
            <div>
              {detachLabelRow(
                <Label htmlFor="deviceNotchColor" className="text-xs">Notch Color</Label>,
                'notchColor',
                'Notch color'
              )}
              <div className="flex mt-1.5">
                <Input
                  id="deviceNotchColor"
                  type="color"
                  className="w-8 h-8 p-1 cursor-pointer"
                  value={element.notchColor || '#000000'}
                  onChange={(e) => onUpdateElement({ notchColor: e.target.value })}
                />
                <Input
                  type="text"
                  className="flex-1 h-8 ml-2 text-xs"
                  value={element.notchColor || ''}
                  placeholder="default"
                  onChange={(e) => onUpdateElement({ notchColor: e.target.value || undefined })}
                />
              </div>
            </div>
          </div>
          <div className="flex flex-col space-y-1 min-w-[150px]">
            {detachLabelRow(
              <Label htmlFor="deviceFrameOpacity" className="text-xs">
                Frame Opacity: {Math.round((element.frameOpacity ?? 1) * 100)}%
              </Label>,
              'frameOpacity',
              'Frame opacity'
            )}
            <Slider
              id="deviceFrameOpacity"
              min={0}
              max={100}
              step={1}
              value={[(element.frameOpacity ?? 1) * 100]}
              onValueChange={(v) => onUpdateElement({ frameOpacity: v[0] / 100 })}
              className="my-2"
            />
          </div>
          <div className="flex flex-col space-y-1 min-w-[150px]">
            {detachLabelRow(
              <Label htmlFor="deviceFrameStyle" className="text-xs">Frame Style</Label>,
              'frameStyle',
              'Frame style'
            )}
            <Select
              value={element.frameStyle || 'solid'}
              onValueChange={(v) => onUpdateElement({ frameStyle: v as DeviceFrameElementProps['frameStyle'] })}
            >
              <SelectTrigger id="deviceFrameStyle" className="h-8 text-xs">
                <SelectValue placeholder="Frame Style" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="solid">Solid</SelectItem>
                <SelectItem value="outline">Outline</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </>
      )}

      {/* Show custom matrix3d input when custom style is selected */}
      {element.styleType === 'custom' && (
        <div className="flex flex-col space-y-1 min-w-[100%]">
          <Label htmlFor="customMatrix3d" className="text-xs">
            Custom Matrix3D
          </Label>
          <Input
            id="customMatrix3d"
            value={element.matrix3d || ''}
            onChange={(e) => handleCustomMatrix3dChange(e.target.value)}
            placeholder="matrix3d(1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1)"
            className="text-xs h-8 font-mono"
          />
          <p className="text-xs text-muted-foreground">
            Example: matrix3d(1.04438, 0.150877, 0, -5.73e-05, -1.65196, 2.31898, 0, -0.0001854, 0, 0, 1, 0, 64.9858, -3.12602, 0, 1)
          </p>
        </div>
      )}
      
      {/* Screenshot adjustment sliders for ALL device types if screenshotSrc and screenshotRect exist */}
      {element.screenshotSrc && element.screenshotRect && (
        <>
          {/* One toggle for the four sliders, because they write one rect. The
              header only exists to carry it, so it stays out of the panel a
              single-language project renders. */}
          {localeActive && (
            <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 min-w-[120px]">
              <Label className="text-xs">Screenshot Placement</Label>
              {detachToggle(SCREENSHOT_PLACEMENT_KEYS, 'Screenshot placement')}
            </div>
          )}
          <div className="flex flex-col space-y-1 min-w-[120px]">
            <Label htmlFor="ssLeft" className="text-xs">Screenshot Left: {screenshotLeft}%</Label>
            <Slider id="ssLeft" min={-50} max={150} step={0.5} value={[screenshotLeft]} onValueChange={(val) => handleScreenshotRectChange('left', val[0])} />
          </div>
          <div className="flex flex-col space-y-1 min-w-[120px]">
            <Label htmlFor="ssTop" className="text-xs">Screenshot Top: {screenshotTop}%</Label>
            <Slider id="ssTop" min={-50} max={150} step={0.5} value={[screenshotTop]} onValueChange={(val) => handleScreenshotRectChange('top', val[0])} />
          </div>
          <div className="flex flex-col space-y-1 min-w-[120px]">
            <Label htmlFor="ssWidth" className="text-xs">Screenshot Width: {screenshotWidth}%</Label>
            <Slider id="ssWidth" min={10} max={200} step={0.5} value={[screenshotWidth]} onValueChange={(val) => handleScreenshotRectChange('width', val[0])} />
          </div>
          <div className="flex flex-col space-y-1 min-w-[120px]">
            <Label htmlFor="ssHeight" className="text-xs">Screenshot Height: {screenshotHeight}%</Label>
            <Slider id="ssHeight" min={10} max={200} step={0.5} value={[screenshotHeight]} onValueChange={(val) => handleScreenshotRectChange('height', val[0])} />
          </div>
        </>
      )}
      <Input
        type="file"
        ref={hiddenFileInputRef}
        onChange={handleFileSelected}
        className="hidden"
        accept="image/*"
      />
    </>
    );
  };

  // Phone/tablet mockup playing a screen recording. Deliberately NOT the
  // screenshot device panel: no screenshot upload, no screenshot rect sliders,
  // no 3D pose or perspective (a recording only composites into a flat frame).
  // The recording's own sound. Shared by the mockup and the frameless recording.
  const renderRecordingSound = (element: VideoElementProps | VideoDeviceElementProps, idPrefix: string) => {
    const soundSwitch = (
      <div className="flex items-center gap-2">
        <input
          id={`${idPrefix}KeepAudio`}
          type="checkbox"
          className="h-4 w-4 accent-primary"
          checked={element.keepAudio ?? false}
          onChange={(e) => onUpdateElement({ keepAudio: e.target.checked })}
        />
        <Label htmlFor={`${idPrefix}KeepAudio`} className="text-xs">Play the recording's sound</Label>
      </div>
    );
    return (
      <>
        {localeActive ? (
          <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 pt-1">
            {soundSwitch}
            {detachToggle(RECORDING_SOUND_KEYS, 'Sound')}
          </div>
        ) : (
          <div className="pt-1">{soundSwitch}</div>
        )}
        <RecordingSoundStatus mediaId={element.mediaId} />
        {element.keepAudio && (
          <div className="flex flex-col space-y-1 min-w-[150px]">
            <Label htmlFor={`${idPrefix}Volume`} className="text-xs">
              Volume: {Math.round((element.volume ?? 1) * 100)}%
            </Label>
            <Slider
              id={`${idPrefix}Volume`}
              min={0}
              max={100}
              step={1}
              value={[(element.volume ?? 1) * 100]}
              onValueChange={(value) => onUpdateElement({ volume: value[0] / 100 })}
              className="my-2"
            />
          </div>
        )}
      </>
    );
  };

  const renderVideoDeviceProperties = (element: VideoDeviceElementProps) => (
    <>
      <div className="flex flex-col space-y-1 min-w-[150px]">
        <Label htmlFor="vdDeviceModel" className="text-xs">Device Model</Label>
        <Select
          value={element.deviceType}
          onValueChange={(v) => onUpdateElement({ deviceType: v as DeviceType })}
        >
          <SelectTrigger id="vdDeviceModel" className="h-8 text-xs">
            <SelectValue placeholder="Select Device" />
          </SelectTrigger>
          <SelectContent>
            {DEVICE_PICKER_GROUPS.filter((g) => g.platform !== 'neutral').map((group) => (
              <SelectGroup key={group.label}>
                <SelectLabel>{group.label}</SelectLabel>
                {group.devices
                  // Watches can't host an App Preview video (Apple takes
                  // screenshots only for watchOS), so they're left out.
                  .filter((d) => d.category !== 'watch')
                  .map((d) => (
                    <SelectItem key={d.id} value={d.id}>{d.label}</SelectItem>
                  ))}
              </SelectGroup>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="flex flex-col space-y-1.5 border rounded-md p-2 bg-muted/30">
        <div className="flex items-center gap-1.5">
          <Label className="text-xs font-medium flex items-center gap-1">
            <ClapperboardIcon className="w-3.5 h-3.5" />
            Screen Recording
          </Label>
          {localeChip('mediaId')}
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => videoFileInputRef.current?.click()}
            className="text-xs h-8"
          >
            <UploadCloudIcon className="w-3 h-3 mr-1.5" />
            {element.mediaId ? 'Change Recording' : 'Upload Recording'}
          </Button>
          {onCaptureScreenshot && (
            <CaptureFromDeviceButton
              deviceType={element.deviceType}
              kind="recording"
              onClick={() => onCaptureScreenshot(element.id)}
            />
          )}
          {element.mediaId && (
            <Button
              variant="ghost"
              size="sm"
              className="text-xs h-8"
              onClick={() =>
                onUpdateElement({
                  mediaId: undefined,
                  trimStart: undefined,
                  trimEnd: undefined,
                  durationSeconds: undefined,
                  naturalVideoWidth: undefined,
                  naturalVideoHeight: undefined,
                })
              }
            >
              <Trash2Icon className="w-3 h-3 mr-1" />
              Remove
            </Button>
          )}
        </div>
        {element.mediaId ? (
          <>
            {element.durationSeconds ? (
              <p className="text-[11px] text-muted-foreground">
                {element.naturalVideoWidth}×{element.naturalVideoHeight}, {element.durationSeconds.toFixed(1)}s
              </p>
            ) : null}
            {/* Start and end are one trim, so one toggle above the pair rather
                than a cramped one in each half. Gated, like every affordance
                here, so a project with no languages sees the panel it had. */}
            {localeActive && (
              <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                <Label className="text-xs">Trim</Label>
                {detachToggle(TRIM_KEYS, 'Trim')}
              </div>
            )}
            <div className="grid grid-cols-2 gap-2">
              <div className="grid gap-1">
                <Label htmlFor="vdTrimStart" className="text-xs">Trim start (s)</Label>
                {secondsInput(element.trimStart, (v) => onUpdateElement({ trimStart: v }), 'vdTrimStart', '0')}
              </div>
              <div className="grid gap-1">
                <Label htmlFor="vdTrimEnd" className="text-xs">Trim end (s)</Label>
                {secondsInput(element.trimEnd, (v) => onUpdateElement({ trimEnd: v }), 'vdTrimEnd', 'full length')}
              </div>
            </div>
          </>
        ) : (
          <p className="text-[11px] text-muted-foreground">
            Record your app on the phone, then drop the MP4 or MOV in here. It
            plays inside the screen and renders into the exported video.
          </p>
        )}
        {(element.mediaId || element.videoSrc) && renderRecordingSound(element, 'vd')}
      </div>

      <div className="flex flex-col space-y-1 min-w-[150px]">
        {detachLabelRow(
          <Label htmlFor="vdFit" className="text-xs">Recording Fit</Label>,
          'objectFit',
          'Recording fit'
        )}
        <Select
          value={element.objectFit || 'cover'}
          onValueChange={(v) => onUpdateElement({ objectFit: v as VideoDeviceElementProps['objectFit'] })}
        >
          <SelectTrigger id="vdFit" className="h-8 text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="cover">Cover (fill the screen)</SelectItem>
            <SelectItem value="contain">Contain (show all of it)</SelectItem>
            <SelectItem value="fill">Stretch</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <div className="flex flex-col space-y-1 min-w-[150px]">
        <ScaleField
          id="vdScale"
          elementId={element.id}
          scale={element.scale}
          size={element.size}
          position={element.position}
          onCommit={onUpdateElement}
        />
        {detachToggle(['scale'], 'scale')}
      </div>
      <div className="flex flex-col space-y-1 min-w-[150px]">
        {detachLabelRow(
          <Label htmlFor="vdRotation" className="text-xs">
            Rotation: {Math.round(element.rotation || 0)}°
          </Label>,
          'rotation',
          'Rotation'
        )}
        <Slider
          id="vdRotation"
          min={-180}
          max={180}
          step={1}
          value={[element.rotation || 0]}
          onValueChange={(value) => onUpdateElement({ rotation: value[0] })}
          className="my-2"
        />
      </div>

      <div className="grid grid-cols-2 gap-2 min-w-[100%]">
        <div>
          {detachLabelRow(
            <Label htmlFor="vdFrameColor" className="text-xs">Frame Color</Label>,
            'frameColor',
            'Frame color'
          )}
          <div className="flex mt-1.5">
            <Input
              id="vdFrameColor"
              type="color"
              className="w-8 h-8 p-1 cursor-pointer"
              value={element.frameColor || '#1e1e1e'}
              onChange={(e) => onUpdateElement({ frameColor: e.target.value })}
            />
            <Input
              type="text"
              className="flex-1 h-8 ml-2 text-xs"
              value={element.frameColor || ''}
              placeholder="default"
              onChange={(e) => onUpdateElement({ frameColor: e.target.value || undefined })}
            />
          </div>
        </div>
        <div>
          {detachLabelRow(
            <Label htmlFor="vdNotchColor" className="text-xs">Notch Color</Label>,
            'notchColor',
            'Notch color'
          )}
          <div className="flex mt-1.5">
            <Input
              id="vdNotchColor"
              type="color"
              className="w-8 h-8 p-1 cursor-pointer"
              value={element.notchColor || '#000000'}
              onChange={(e) => onUpdateElement({ notchColor: e.target.value })}
            />
            <Input
              type="text"
              className="flex-1 h-8 ml-2 text-xs"
              value={element.notchColor || ''}
              placeholder="default"
              onChange={(e) => onUpdateElement({ notchColor: e.target.value || undefined })}
            />
          </div>
        </div>
      </div>
      <div className="flex flex-col space-y-1 min-w-[150px]">
        {detachLabelRow(
          <Label htmlFor="vdFrameOpacity" className="text-xs">
            Frame Opacity: {Math.round((element.frameOpacity ?? 1) * 100)}%
          </Label>,
          'frameOpacity',
          'Frame opacity'
        )}
        <Slider
          id="vdFrameOpacity"
          min={0}
          max={100}
          step={1}
          value={[(element.frameOpacity ?? 1) * 100]}
          onValueChange={(v) => onUpdateElement({ frameOpacity: v[0] / 100 })}
          className="my-2"
        />
      </div>
      <div className="flex flex-col space-y-1 min-w-[150px]">
        {detachLabelRow(
          <Label htmlFor="vdFrameStyle" className="text-xs">Frame Style</Label>,
          'frameStyle',
          'Frame style'
        )}
        <Select
          value={element.frameStyle || 'solid'}
          onValueChange={(v) => onUpdateElement({ frameStyle: v as VideoDeviceElementProps['frameStyle'] })}
        >
          <SelectTrigger id="vdFrameStyle" className="h-8 text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="solid">Solid</SelectItem>
            <SelectItem value="outline">Outline</SelectItem>
          </SelectContent>
        </Select>
      </div>
    </>
  );

  const renderVideoProperties = (element: VideoElementProps) => (
    <>
      <div className="flex items-center gap-2">
        <Button
          variant="outline"
          size="sm"
          onClick={() => videoFileInputRef.current?.click()}
          className="text-xs h-8"
        >
          <UploadCloudIcon className="w-3 h-3 mr-1.5" />
          {element.mediaId || element.videoSrc ? 'Change Recording' : 'Upload Recording'}
        </Button>
        {localeChip('mediaId')}
      </div>
      {element.durationSeconds ? (
        <p className="text-xs text-muted-foreground">
          {element.naturalVideoWidth}×{element.naturalVideoHeight}, {element.durationSeconds.toFixed(1)}s
        </p>
      ) : null}
      {/* One toggle above the pair: start and end are one trim. */}
      {localeActive && (
        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
          <Label className="text-xs">Trim</Label>
          {detachToggle(TRIM_KEYS, 'Trim')}
        </div>
      )}
      <div className="grid grid-cols-2 gap-2">
        <div className="grid gap-1">
          <Label htmlFor="vTrimStart" className="text-xs">Trim start (s)</Label>
          {secondsInput(element.trimStart, (v) => onUpdateElement({ trimStart: v }), 'vTrimStart', '0')}
        </div>
        <div className="grid gap-1">
          <Label htmlFor="vTrimEnd" className="text-xs">Trim end (s)</Label>
          {secondsInput(element.trimEnd, (v) => onUpdateElement({ trimEnd: v }), 'vTrimEnd', 'full length')}
        </div>
      </div>
      {(element.mediaId || element.videoSrc) && renderRecordingSound(element, 'v')}
      <div className="flex flex-col space-y-1 min-w-[150px]">
        {detachLabelRow(
          <Label htmlFor="videoObjectFit" className="text-xs">Fit</Label>,
          'objectFit',
          'Fit'
        )}
        <Select
          value={element.objectFit || 'cover'}
          onValueChange={(value) => onUpdateElement({ objectFit: value as VideoElementProps['objectFit'] })}
        >
          <SelectTrigger id="videoObjectFit" className="h-8 text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="cover">Cover</SelectItem>
            <SelectItem value="contain">Contain</SelectItem>
            <SelectItem value="fill">Fill</SelectItem>
          </SelectContent>
        </Select>
      </div>
      <div className="flex flex-col space-y-1 min-w-[150px]">
        {detachLabelRow(
          <Label htmlFor="videoOpacity" className="text-xs">
            Opacity: {Math.round((element.opacity ?? 1) * 100)}%
          </Label>,
          'opacity',
          'Opacity'
        )}
        <Slider
          id="videoOpacity"
          min={0}
          max={100}
          step={1}
          value={[(element.opacity ?? 1) * 100]}
          onValueChange={(value) => onUpdateElement({ opacity: value[0] / 100 })}
          className="my-2"
        />
      </div>
      <div className="flex flex-col space-y-1 min-w-[150px]">
        {detachLabelRow(
          <Label htmlFor="videoRadius" className="text-xs">
            Corner Radius: {element.borderRadius || 0}px
          </Label>,
          'borderRadius',
          'Corner radius'
        )}
        <Slider
          id="videoRadius"
          min={0}
          max={200}
          step={1}
          value={[element.borderRadius || 0]}
          onValueChange={(value) => onUpdateElement({ borderRadius: value[0] })}
          className="my-2"
        />
      </div>
      <div className="flex flex-col space-y-1 min-w-[150px]">
        {detachLabelRow(
          <Label htmlFor="videoScale" className="text-xs">
            Scale: {Math.round((element.scale || 1) * 100)}%
          </Label>,
          ['scale'],
          'scale'
        )}
        <Slider
          id="videoScale"
          min={10}
          max={500}
          step={1}
          value={[(element.scale || 1) * 100]}
          onValueChange={(value) => onUpdateElement({ scale: value[0] / 100 })}
          className="my-2"
        />
      </div>
    </>
  );

  const renderAudioProperties = (element: AudioElementProps) => (
    <>
      <div className="flex items-center gap-2">
        <Button
          variant="outline"
          size="sm"
          onClick={() => audioFileInputRef.current?.click()}
          className="text-xs h-8"
        >
          <UploadCloudIcon className="w-3 h-3 mr-1.5" />
          {element.mediaId ? 'Replace sound' : 'Upload sound'}
        </Button>
      </div>
      <SoundFileStatus element={element} />
      <div className="grid gap-1">
        <Label htmlFor="soundStart" className="text-xs">Starts at (s)</Label>
        {secondsInput(element.startTime, (v) => onUpdateElement({ startTime: v }), 'soundStart', '0')}
      </div>
      <div className="grid grid-cols-2 gap-2">
        <div className="grid gap-1">
          <Label htmlFor="soundTrimStart" className="text-xs">Trim start (s)</Label>
          {secondsInput(element.trimStart, (v) => onUpdateElement({ trimStart: v }), 'soundTrimStart', '0')}
        </div>
        <div className="grid gap-1">
          <Label htmlFor="soundTrimEnd" className="text-xs">Trim end (s)</Label>
          {secondsInput(element.trimEnd, (v) => onUpdateElement({ trimEnd: v }), 'soundTrimEnd', 'full length')}
        </div>
      </div>
      <div className="flex flex-col space-y-1 min-w-[150px]">
        <Label htmlFor="soundVolume" className="text-xs">
          Volume: {Math.round((element.volume ?? 1) * 100)}%
        </Label>
        <Slider
          id="soundVolume"
          min={0}
          max={100}
          step={1}
          value={[(element.volume ?? 1) * 100]}
          onValueChange={(value) => onUpdateElement({ volume: value[0] / 100 })}
          className="my-2"
        />
      </div>
      <p className="text-[11px] text-muted-foreground">
        Plays with the preview and is mixed into the exported video
      </p>
    </>
  );

  const renderGestureProperties = (element: GestureElementProps) => {
    // The padding belongs to whichever element ends up being the row: the
    // switch alone today, the switch plus its toggle in a translated language.
    const repeatSwitch = (
      <div className={cn('flex items-center gap-2', !localeActive && 'pt-1')}>
        <input
          id="gestureRepeat"
          type="checkbox"
          className="h-4 w-4 accent-primary"
          checked={element.gestureRepeat ?? false}
          onChange={(e) => onUpdateElement({ gestureRepeat: e.target.checked })}
        />
        <Label htmlFor="gestureRepeat" className="text-xs">Loop for the whole video</Label>
      </div>
    );

    return (
    <>
      <div className="flex flex-col space-y-1 min-w-[150px]">
        {detachLabelRow(
          <Label htmlFor="gestureType" className="text-xs">Gesture</Label>,
          'gestureType',
          'Gesture'
        )}
        <Select
          value={element.gestureType}
          onValueChange={(value) => onUpdateElement({ gestureType: value as GestureType })}
        >
          <SelectTrigger id="gestureType" className="h-8 text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="tap">Tap</SelectItem>
            <SelectItem value="double-tap">Double Tap</SelectItem>
            <SelectItem value="swipe-left">Swipe Left</SelectItem>
            <SelectItem value="swipe-right">Swipe Right</SelectItem>
            <SelectItem value="swipe-up">Swipe Up</SelectItem>
            <SelectItem value="swipe-down">Swipe Down</SelectItem>
          </SelectContent>
        </Select>
      </div>
      <div>
        {detachLabelRow(
          <Label htmlFor="gestureColor" className="text-xs">Color</Label>,
          'color',
          'Color'
        )}
        <div className="flex mt-1.5">
          <Input
            id="gestureColor"
            type="color"
            className="w-8 h-8 p-1 cursor-pointer"
            value={element.color || '#ffffff'}
            onChange={(e) => onUpdateElement({ color: e.target.value })}
          />
          <Input
            type="text"
            className="flex-1 h-8 ml-2 text-xs"
            value={element.color || ''}
            onChange={(e) => onUpdateElement({ color: e.target.value })}
          />
        </div>
      </div>
      {/* Looping, the trigger time and the length are one timing decision, so
          the toggle beside the switch covers all three. Outside a translated
          language the switch is the whole row, exactly as it was. */}
      {localeActive ? (
        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 pt-1">
          {repeatSwitch}
          {detachToggle(GESTURE_TIMING_KEYS, 'Timing')}
        </div>
      ) : (
        repeatSwitch
      )}
      <div className="grid grid-cols-2 gap-2">
        {!element.gestureRepeat && (
          <div className="grid gap-1">
            <Label htmlFor="gestureTrigger" className="text-xs">Plays at (s)</Label>
            {secondsInput(element.triggerTime, (v) => onUpdateElement({ triggerTime: v }), 'gestureTrigger', '0.5')}
          </div>
        )}
        <div className="grid gap-1">
          <Label htmlFor="gestureDuration" className="text-xs">Length (s)</Label>
          {secondsInput(element.gestureDuration, (v) => onUpdateElement({ gestureDuration: v }), 'gestureDuration', '1.2')}
        </div>
      </div>
      <p className="text-[11px] text-muted-foreground">
        Loops on the canvas as a preview. In the exported video it plays at the
        time set above.
      </p>
    </>
    );
  };

  // Enter/exit animation for the exported App Preview video. Available on
  // every visual element type; gestures carry their own timing instead.
  const updateAnimation = (patch: Partial<ElementAnimation>) => {
    if (!selectedElement) return;
    const next: ElementAnimation = { ...(selectedElement.animation || {}), ...patch };
    if (!next.enter) {
      next.enterDelay = undefined;
      next.enterDuration = undefined;
    }
    if (!next.exit) {
      next.exitStart = undefined;
      next.exitDuration = undefined;
    }
    onUpdateElement({ animation: next.enter || next.exit ? next : undefined });
  };

  const ANIMATION_OPTIONS: { value: ElementAnimationPreset; label: string }[] = [
    { value: 'fade', label: 'Fade' },
    { value: 'slide-up', label: 'Slide Up' },
    { value: 'slide-down', label: 'Slide Down' },
    { value: 'slide-left', label: 'Slide Left' },
    { value: 'slide-right', label: 'Slide Right' },
    { value: 'scale-up', label: 'Scale Up' },
    { value: 'pop', label: 'Pop' },
  ];

  const renderAnimationProperties = (element: ArtboardElement) => (
    <div className="border-t pt-3 flex flex-col space-y-2">
      <Label className="text-xs font-medium flex items-center gap-1">
        <ClapperboardIcon className="w-3.5 h-3.5" />
        Video Animation
      </Label>
      <p className="text-[11px] text-muted-foreground">
        Plays in the exported App Preview video. The canvas stays static.
      </p>
      {/* The one group with no toggle, and the only remaining home for the
          static note: `animation` is never detachable, because a timeline that
          differed per language would desynchronise the video export. */}
      {sharedNote()}
      <div className="grid grid-cols-3 gap-2">
        <div className="grid gap-1">
          <Label htmlFor="animEnter" className="text-xs">Enter</Label>
          <Select
            value={element.animation?.enter ?? 'none'}
            onValueChange={(value) =>
              updateAnimation({ enter: value === 'none' ? undefined : (value as ElementAnimationPreset) })
            }
          >
            <SelectTrigger id="animEnter" className="h-8 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="none">None</SelectItem>
              {ANIMATION_OPTIONS.map((o) => (
                <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {element.animation?.enter && (
          <>
            <div className="grid gap-1">
              <Label htmlFor="animEnterDelay" className="text-xs">Delay (s)</Label>
              {secondsInput(element.animation?.enterDelay, (v) => updateAnimation({ enterDelay: v }), 'animEnterDelay', '0')}
            </div>
            <div className="grid gap-1">
              <Label htmlFor="animEnterDuration" className="text-xs">Length (s)</Label>
              {secondsInput(element.animation?.enterDuration, (v) => updateAnimation({ enterDuration: v }), 'animEnterDuration', '0.6')}
            </div>
          </>
        )}
      </div>
      <div className="grid grid-cols-3 gap-2">
        <div className="grid gap-1">
          <Label htmlFor="animExit" className="text-xs">Exit</Label>
          <Select
            value={element.animation?.exit ?? 'none'}
            onValueChange={(value) =>
              updateAnimation({ exit: value === 'none' ? undefined : (value as ElementAnimationPreset) })
            }
          >
            <SelectTrigger id="animExit" className="h-8 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="none">None</SelectItem>
              {ANIMATION_OPTIONS.map((o) => (
                <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {element.animation?.exit && (
          <>
            <div className="grid gap-1">
              <Label htmlFor="animExitStart" className="text-xs">Starts at (s)</Label>
              {secondsInput(element.animation?.exitStart, (v) => updateAnimation({ exitStart: v }), 'animExitStart', 'never')}
            </div>
            <div className="grid gap-1">
              <Label htmlFor="animExitDuration" className="text-xs">Length (s)</Label>
              {secondsInput(element.animation?.exitDuration, (v) => updateAnimation({ exitDuration: v }), 'animExitDuration', '0.6')}
            </div>
          </>
        )}
      </div>
    </div>
  );

  // Update text styling - simplified to directly update element
  const toggleFontStyle = (property: 'fontWeight' | 'fontStyle' | 'textDecoration', value: string) => {
    if (!selectedElement || selectedElement.type !== 'text') return;
    
    let newValue = value;
    
    // Toggle logic
    if (property === 'fontWeight') {
      newValue = fontWeight === 'bold' ? 'normal' : 'bold';
      setFontWeight(newValue);
    }
    else if (property === 'fontStyle') {
      newValue = fontStyle === 'italic' ? 'normal' : 'italic';
      setFontStyle(newValue);
    }
    else if (property === 'textDecoration') {
      // Handle multiple text decorations (underline, line-through)
      const currentDecoration = textDecoration || 'none';
      if (value === 'underline') {
        newValue = currentDecoration.includes('underline')
          ? currentDecoration.replace('underline', '').trim()
          : `${currentDecoration === 'none' ? '' : currentDecoration} underline`.trim();
      } else if (value === 'line-through') {
        newValue = currentDecoration.includes('line-through')
          ? currentDecoration.replace('line-through', '').trim()
          : `${currentDecoration === 'none' ? '' : currentDecoration} line-through`.trim();
      }
      
      // If empty after removing decorations, set to 'none'
      if (!newValue) newValue = 'none';
      setTextDecoration(newValue);
    }
    
    // Direct update to the element
    const updates: Partial<TextElementProps> = {};
    updates[property] = newValue;
    void applyTextUpdate(updates);
  };

  // Update text alignment - simplified direct update
  const setTextAlignment = (alignment: string) => {
    if (!selectedElement || selectedElement.type !== 'text') return;
    setTextAlign(alignment);
    onUpdateElement({ textAlign: alignment });
  };

  // Update line height - handle direct update
  const handleLineHeightChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!selectedElement || selectedElement.type !== 'text') return;
    const value = parseFloat(e.target.value) || 1.2;
    setLineHeight(value);
    void applyTextUpdate({ lineHeight: value });
  };

  // An outline needs a colour and a width. Whichever one is set first brings a
  // default for the other, so either field on its own shows an outline.
  // Neither goes through applyTextUpdate: the outline paints outside the
  // glyphs and never changes how much room the text needs.
  //
  // Clearing writes '' and 0, never undefined. Both mean "no outline" to the
  // renderer, and a detached panel on the desktop sends its edits through a
  // Tauri event as JSON, which drops a key whose value is undefined.
  const handleOutlineColorCommit = (element: TextElementProps, next: string) => {
    if (!next.trim()) {
      onUpdateElement({ outlineColor: '' });
      return;
    }
    const hasWidth = typeof element.outlineWidth === 'number' && element.outlineWidth > 0;
    onUpdateElement(
      hasWidth
        ? { outlineColor: next }
        : { outlineColor: next, outlineWidth: defaultOutlineWidth(element.fontSize) }
    );
  };

  const handleOutlineWidthChange = (element: TextElementProps, input: HTMLInputElement) => {
    // A number field reports "" when it is cleared, and also while what has
    // been typed is not a number yet, like the "." that starts ".5". Only the
    // cleared field means "no outline".
    if (input.validity.badInput) return;
    const width = parseFloat(input.value);
    if (!(width > 0)) {
      onUpdateElement({ outlineWidth: 0 });
      return;
    }
    const hasColor = typeof element.outlineColor === 'string' && element.outlineColor.trim() !== '';
    onUpdateElement(
      hasColor ? { outlineWidth: width } : { outlineWidth: width, outlineColor: DEFAULT_OUTLINE_COLOR }
    );
  };

  // Render text properties in a more compact horizontal layout
  const renderTextProperties = (element: TextElementProps) => {
    const contentOverridden = localeOverride?.content !== undefined;
    const baseContent = baseElement?.type === 'text' ? (baseElement as TextElementProps).content : '';
    return (
      <div className="space-y-4">
        {/* Content */}
        <div className="space-y-2">
          <div className="flex items-center gap-1.5">
            <Label htmlFor="textContent" className="text-xs font-medium">Content</Label>
            {localeChip('content')}
          </div>
          <div className="flex items-start gap-1.5">
            {/* A textarea, not an input: text elements keep their newlines
                (the canvas renders them with white-space: pre-wrap), and a
                single-line input silently swallowed every one of them. */}
            <Textarea
              id="textContent"
              value={localContent}
              onChange={(e) => handleTextContentChange(element.id, e.target.value)}
              onBlur={handleTextContentBlur}
              rows={Math.min(6, Math.max(2, localContent.split('\n').length))}
              // Nothing written for this language yet, so what is in the box is
              // the base string on loan: muted so it reads as a prompt.
              className={cn(
                'min-h-[60px] resize-y text-sm',
                localeActive && !contentOverridden && 'text-muted-foreground'
              )}
            />
            {onTranslateElement && (
              <Button
                variant="outline"
                size="icon"
                className="h-10 w-10 shrink-0"
                disabled={!translationAvailable || !localContent.trim()}
                title={translationAvailable ? 'Translate this text' : 'Add an AI in the AI panel to translate'}
                aria-label="Translate this text"
                onClick={() => {
                  // Flush an edit the blur may not have committed yet, so the
                  // dialog translates what is in the box, not the stale value.
                  handleTextContentBlur();
                  onTranslateElement(element.id);
                }}
              >
                <Languages className="h-4 w-4" />
              </Button>
            )}
          </div>
          {localeActive && !contentOverridden && (
            <p className="text-[11px] text-muted-foreground">
              Showing {baseLanguageName}. Type to write the {localeLanguageName} version
            </p>
          )}
          {localeActive && contentOverridden && baseContent && (
            <p className="text-[11px] text-muted-foreground line-clamp-2" title={baseContent}>
              {baseLanguageName}: {baseContent}
            </p>
          )}
          <p className="text-[11px] text-muted-foreground">Press Enter for a line break</p>
        </div>

        {/* Font Family */}
        <div className="space-y-2">
          <div className="flex items-center gap-1.5">
            <Label htmlFor="fontFamily" className="text-xs font-medium">Font Family</Label>
            {detachToggle('fontFamily', 'Font family')}
          </div>
          <FontFamilySelect
            id="fontFamily"
            value={element.fontFamily || 'Arial'}
            onValueChange={(value) => void applyTextUpdate({ fontFamily: value })}
            allowImport
          />
          {detachNote('fontFamily', 'Automatic script matching is off for this element')}
        </div>

        {/* Font Size and Line Height */}
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-2">
            {detachLabelRow(
              <Label htmlFor="fontSize" className="text-xs font-medium">Font Size</Label>,
              'fontSize',
              'Font size'
            )}
            <Input
              id="fontSize"
              type="number"
              value={element.fontSize}
              onChange={(e) => void applyTextUpdate({ fontSize: parseInt(e.target.value, 10) || 16 })}
              className="text-sm"
            />
            {detachNote('fontSize', 'Automatic shrinking is off for this element')}
          </div>

          <div className="space-y-2">
            {detachLabelRow(
              <Label htmlFor="lineHeight" className="text-xs font-medium">Line Height</Label>,
              'lineHeight',
              'Line height'
            )}
            <Input
              id="lineHeight"
              type="number"
              value={lineHeight}
              onChange={handleLineHeightChange}
              className="text-sm"
              step="0.1"
            />
          </div>
        </div>

        {/* Font Color: one colour, or a two-stop gradient across the letters,
            which wins over the colour while it is set. */}
        <div className="space-y-2">
          {detachLabelRow(
            <Label htmlFor="fontColor" className="text-xs font-medium">Color</Label>,
            TEXT_FILL_KEYS,
            'Color'
          )}
          {element.fillGradient ? (
            <div className="flex items-center gap-2">
              <Input
                id="fontColor"
                type="color"
                value={element.fillGradient.color1}
                onChange={(e) => onUpdateElement({ fillGradient: { ...element.fillGradient!, color1: e.target.value } })}
                className="w-10 h-10 p-1"
                title="Gradient start color"
                aria-label="Gradient start color"
              />
              {(element.fillGradient.via ?? []).map((middle, index) => (
                <Input
                  key={index}
                  type="color"
                  value={middle}
                  onChange={(e) => {
                    const via = [...(element.fillGradient!.via ?? [])];
                    via[index] = e.target.value;
                    onUpdateElement({ fillGradient: { ...element.fillGradient!, via } });
                  }}
                  className="w-10 h-10 p-1"
                  title={`Gradient color ${index + 2}`}
                  aria-label={`Gradient color ${index + 2}`}
                />
              ))}
              <Input
                type="color"
                value={element.fillGradient.color2}
                onChange={(e) => onUpdateElement({ fillGradient: { ...element.fillGradient!, color2: e.target.value } })}
                className="w-10 h-10 p-1"
                title="Gradient end color"
                aria-label="Gradient end color"
              />
              <Input
                type="number"
                min={0}
                max={360}
                step={15}
                value={element.fillGradient.angle}
                onChange={(e) => {
                  const angle = Number.parseFloat(e.currentTarget.value);
                  if (Number.isFinite(angle)) onUpdateElement({ fillGradient: { ...element.fillGradient!, angle } });
                }}
                className="h-8 w-16 text-xs"
                title="Gradient angle in degrees"
                aria-label="Gradient angle in degrees"
              />
              <Button
                variant="outline"
                size="sm"
                className="h-8 text-xs"
                onClick={() => onUpdateElement({ fillGradient: undefined, color: element.fillGradient!.color1 })}
              >
                Use one color
              </Button>
            </div>
          ) : (
            <div className="flex items-center gap-2">
              <Input
                id="fontColor"
                type="color"
                value={element.color}
                onChange={(e) => onUpdateElement({ color: e.target.value })}
                className="w-10 h-10 p-1"
              />
              <Input
                type="text"
                value={element.color}
                onChange={(e) => onUpdateElement({ color: e.target.value })}
                className="flex-1 text-xs font-mono"
              />
              <Button
                variant="outline"
                size="icon"
                className="h-8 w-8 shrink-0"
                onClick={() => onUpdateElement({ fillGradient: { color1: element.color, color2: textGradientEnd(element.color), angle: 90 } })}
                title="Fill with a gradient"
                aria-label="Fill with a gradient"
              >
                <Blend className="h-3.5 w-3.5" />
              </Button>
            </div>
          )}
        </div>

        {/* Outline: a band of colour outside the letters, the way game titles
            are lettered. An empty colour or a width of 0 is no outline. */}
        <div className="space-y-2">
          {detachLabelRow(
            <Label htmlFor="textOutlineColor" className="text-xs font-medium">Outline</Label>,
            TEXT_OUTLINE_KEYS,
            'Outline'
          )}
          <div className="flex items-center gap-2">
            <div className="min-w-0 flex-1">
              <ColorField
                id="textOutlineColor"
                value={element.outlineColor ?? ''}
                placeholder="None"
                onCommit={(next) => handleOutlineColorCommit(element, next)}
              />
            </div>
            <Input
              id="textOutlineWidth"
              type="number"
              min={0}
              step={0.5}
              // Empty for no outline, so the placeholder shows. Rounded for
              // display: a resized canvas scales the width with the type and
              // can leave a long decimal behind.
              value={typeof element.outlineWidth === 'number' && element.outlineWidth > 0 ? Math.round(element.outlineWidth * 100) / 100 : ''}
              placeholder="0"
              onChange={(e) => handleOutlineWidthChange(element, e.currentTarget)}
              className="h-8 w-16 text-xs"
              title="Outline width"
              aria-label="Outline width"
            />
          </div>
          {element.fillGradient && (
            <div className="text-xs text-muted-foreground">Outlines don't show on gradient text</div>
          )}
        </div>

        {/* Font Style. One toggle for the four buttons: a language that wants
            its own weight almost always wants the italic that goes with it, and
            a half-detached row would send the next click to every language. */}
        <div className="space-y-2">
          {detachLabelRow(
            <Label className="text-xs font-medium">Text Style</Label>,
            TEXT_STYLE_KEYS,
            'Text style'
          )}
          <div className="flex items-center space-x-1 flex-wrap gap-1">
            <Button
              variant={fontWeight === 'bold' ? 'default' : 'outline'}
              size="icon"
              className="h-8 w-8"
              onClick={() => toggleFontStyle('fontWeight', 'bold')}
              title="Bold"
            >
              <Bold className="h-3.5 w-3.5" />
            </Button>
            <Button
              variant={fontStyle === 'italic' ? 'default' : 'outline'}
              size="icon"
              className="h-8 w-8"
              onClick={() => toggleFontStyle('fontStyle', 'italic')}
              title="Italic"
            >
              <Italic className="h-3.5 w-3.5" />
            </Button>
            <Button
              variant={textDecoration?.includes('underline') ? 'default' : 'outline'}
              size="icon"
              className="h-8 w-8"
              onClick={() => toggleFontStyle('textDecoration', 'underline')}
              title="Underline"
            >
              <Underline className="h-3.5 w-3.5" />
            </Button>
            <Button
              variant={textDecoration?.includes('line-through') ? 'default' : 'outline'}
              size="icon"
              className="h-8 w-8"
              onClick={() => toggleFontStyle('textDecoration', 'line-through')}
              title="Strikethrough"
            >
              <Strikethrough className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>
          
        {/* Text Alignment */}
        <div className="space-y-2">
          {detachLabelRow(
            <Label className="text-xs font-medium">Text Alignment</Label>,
            'textAlign',
            'Alignment'
          )}
          <div className="flex items-center space-x-1">
            <Button
              variant={textAlign === 'left' ? 'default' : 'outline'}
              size="icon"
              className="h-8 w-8"
              onClick={() => setTextAlignment('left')}
              title="Align Left"
            >
              <AlignLeft className="h-3.5 w-3.5" />
            </Button>
            <Button
              variant={textAlign === 'center' ? 'default' : 'outline'}
              size="icon"
              className="h-8 w-8"
              onClick={() => setTextAlignment('center')}
              title="Align Center"
            >
              <AlignCenter className="h-3.5 w-3.5" />
            </Button>
            <Button
              variant={textAlign === 'right' ? 'default' : 'outline'}
              size="icon"
              className="h-8 w-8"
              onClick={() => setTextAlignment('right')}
              title="Align Right"
            >
              <AlignRight className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>
      </div>
    );
  };

  // Add handlers for corner controls
  const handleBorderRadiusTypeChange = (type: 'uniform' | 'individual') => {
    setBorderRadiusType(type);
    if (type === 'uniform') {
      onUpdateElement({
        borderRadiusType: 'uniform',
        borderRadius: uniformBorderRadius,
        borderRadiusTopLeft: undefined,
        borderRadiusTopRight: undefined,
        borderRadiusBottomRight: undefined,
        borderRadiusBottomLeft: undefined
      });
    } else {
      onUpdateElement({
        borderRadiusType: 'individual',
        borderRadius: undefined,
        borderRadiusTopLeft: cornerTopLeft,
        borderRadiusTopRight: cornerTopRight,
        borderRadiusBottomRight: cornerBottomRight,
        borderRadiusBottomLeft: cornerBottomLeft
      });
    }
  };

  const handleUniformBorderRadiusChange = (radius: number) => {
    setUniformBorderRadius(radius);
    onUpdateElement({
      borderRadius: radius
    });
  };

  const handleIndividualCornerChange = (
    corner: 'topLeft' | 'topRight' | 'bottomRight' | 'bottomLeft',
    value: number
  ) => {
    switch (corner) {
      case 'topLeft':
        setCornerTopLeft(value);
        onUpdateElement({ borderRadiusTopLeft: value });
        break;
      case 'topRight':
        setCornerTopRight(value);
        onUpdateElement({ borderRadiusTopRight: value });
        break;
      case 'bottomRight':
        setCornerBottomRight(value);
        onUpdateElement({ borderRadiusBottomRight: value });
        break;
      case 'bottomLeft':
        setCornerBottomLeft(value);
        onUpdateElement({ borderRadiusBottomLeft: value });
        break;
    }
  };

  // Add the missing handleCustomPointsChange function
  const handleCustomPointsChange = (points: number) => {
    setCustomPoints(points);
    onUpdateElement({
      customPoints: points
    });
  };

  // Add handler for circle inner radius
  const handleInnerRadiusChange = (radius: number) => {
    setInnerRadius(radius);
    onUpdateElement({
      innerRadius: radius
    });
  };

  // Add handler for fill opacity
  const handleFillOpacityChange = (opacity: number) => {
    setFillOpacity(opacity);
    onUpdateElement({
      fillOpacity: opacity
    });
  };

  // Function to render image properties
  const renderImageProperties = (element: ImageElementProps) => {
    return (
    <div className="space-y-4">
      {/* Image Upload and Basic Properties */}
      <div className="w-full flex flex-wrap gap-2 items-start">
        {/* Image Upload Button, with the size multiplier right under it */}
        <div className="flex-shrink-0 w-[172px]">
          <div className="flex items-center gap-1.5 mb-1">
            <Label className="text-xs">Image</Label>
            {localeChip('imageSrc')}
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={() => handleImageUploadButtonClick('image')}
            className="text-xs h-8 w-full"
          >
            <UploadCloudIcon className="w-3 h-3 mr-1.5" />
            {element.imageSrc ? 'Change Image' : 'Upload Image'}
          </Button>
          {onRemoveImageBackground && element.imageSrc && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => onRemoveImageBackground(element.id)}
              className="mt-1.5 h-8 w-full text-xs"
              title="Keeps the person or product and drops the background, which undo brings back"
            >
              <ScissorsIcon className="mr-1.5 h-3 w-3" />
              Remove background
            </Button>
          )}

          {/* Scale. Multiplies the element box, same as the corner handles and
              the device panel's slider, so it carries into exports too. */}
          <div className="mt-2">
            <ScaleField
              id="imageScale"
              elementId={element.id}
              scale={element.scale}
              size={element.size}
              position={element.position}
              onCommit={onUpdateElement}
            />
            {detachToggle(['scale'], 'scale')}
          </div>
        </div>

        {/* Object Fit */}
        <div className="w-[120px]">
          {detachLabelRow(
            <Label htmlFor="objectFit" className="text-xs mb-1 block">Object Fit</Label>,
            'objectFit',
            'Object fit'
          )}
          <Select
            value={element.objectFit || 'cover'}
            onValueChange={(value) => onUpdateElement({ objectFit: value as 'contain' | 'cover' | 'fill' | 'none' | 'scale-down' })}
          >
            <SelectTrigger id="objectFit" className="h-8 text-xs">
              <SelectValue placeholder="Object Fit" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="cover">Cover</SelectItem>
              <SelectItem value="contain">Contain</SelectItem>
              <SelectItem value="fill">Fill</SelectItem>
              <SelectItem value="none">None</SelectItem>
              <SelectItem value="scale-down">Scale Down</SelectItem>
            </SelectContent>
          </Select>
        </div>

        {/* Opacity */}
        <div className="w-[120px]">
          {detachLabelRow(
            <Label htmlFor="opacity" className="text-xs mb-1 block">
              Opacity: {Math.round((element.opacity || 1) * 100)}%
            </Label>,
            'opacity',
            'Opacity'
          )}
          <Slider
            id="opacity"
            min={0}
            max={1}
            step={0.01}
            value={[element.opacity || 1]}
            onValueChange={(value) => onUpdateElement({ opacity: value[0] })}
            className="my-2"
          />
        </div>

        {/* Border Radius */}
        <div className="w-[120px]">
          {detachLabelRow(
            <Label htmlFor="imageBorderRadius" className="text-xs mb-1 block">
              Border Radius: {element.borderRadius || 0}px
            </Label>,
            'borderRadius',
            'Border radius'
          )}
          <Slider
            id="imageBorderRadius"
            min={0}
            max={50}
            step={1}
            value={[element.borderRadius || 0]}
            onValueChange={(value) => onUpdateElement({ borderRadius: value[0] })}
            className="my-2"
          />
        </div>

        {/* Tint. Sits over the painted pixels only, so a contained picture's
            empty bars and a cut-out PNG's transparent ground stay clear. */}
        <div className="w-[172px]">
          {/* One toggle for both keys: a language editing the tint auto-detaches
              whichever key changed (isDetachableKey is a deny list), and without
              a control beside it there would be no way to hand it back. */}
          {detachLabelRow(
            <Label htmlFor="imageTint" className="text-xs mb-1 block">Tint</Label>,
            ['tintColor', 'tintOpacity'],
            'Tint'
          )}
          <ColorField
            id="imageTint"
            value={element.tintColor || ''}
            placeholder="none"
            onCommit={(next) =>
              onUpdateElement({
                // Cleared with '' and 0, never by leaving the keys out: a
                // detached panel's intent travels as JSON over the Tauri bus,
                // and JSON drops an undefined value, so the clear would arrive
                // as an empty update and the tint would stay on.
                tintColor: next || '',
                // A colour with no strength would do nothing at all, so picking
                // one turns the tint on at a visible default. `||` not `??`:
                // switching the tint off stores a real 0, and `??` would keep
                // that 0 and make the next colour pick look like it did nothing.
                tintOpacity: next ? element.tintOpacity || 0.35 : 0,
              })
            }
          />
        </div>

        <div className="w-[120px]">
          <Label htmlFor="imageTintStrength" className="text-xs mb-1 block">
            Tint Strength: {Math.round((element.tintOpacity ?? 0) * 100)}%
          </Label>
          <ThrottledSlider
            id="imageTintStrength"
            min={0}
            max={100}
            step={1}
            value={(element.tintOpacity ?? 0) * 100}
            onCommit={(next) => onUpdateElement({ tintOpacity: next / 100 })}
            disabled={!element.tintColor}
            className="my-2"
          />
        </div>

        {/* Image Alt Text */}
        <div className="flex-1 min-w-[150px]">
          {detachLabelRow(
            <Label htmlFor="imageAlt" className="text-xs mb-1 block">Alt Text</Label>,
            'imageAlt',
            'Alt text'
          )}
          <Input
            id="imageAlt"
            value={element.imageAlt || ''}
            onChange={(e) => onUpdateElement({ imageAlt: e.target.value })}
            placeholder="Describe the image"
            className="text-xs h-8"
          />
        </div>
      </div>

      {/* Transform Properties */}
      <div className="space-y-3">
        <div className="text-sm font-medium text-foreground border-b pb-1">Transform</div>
        {/* One toggle for the whole group: the presets and the Reset Transform
            button write all five keys at once, so anything finer would leave
            half the transform reaching every language. */}
        {detachToggle(IMAGE_TRANSFORM_KEYS, 'Transform')}

        {/* Transform Presets */}
        <div>
          <Label className="text-xs mb-2 block">Transform Presets</Label>
          <div className="grid grid-cols-2 gap-2">
            {transformPresets.map((preset) => (
              <Button
                key={preset.name}
                variant="outline"
                size="sm"
                onClick={() => {
                  onUpdateElement(preset.values);
                }}
                className="text-xs h-8 justify-start"
                title={preset.description}
              >
                {preset.name}
              </Button>
            ))}
          </div>
        </div>

        {/* Skew Controls */}
        <div className="grid grid-cols-2 gap-3">
          <div>
            <Label htmlFor="skewX" className="text-xs mb-1 block">
              Skew X: {element.skewX || 0}°
            </Label>
            <Slider
              id="skewX"
              min={-45}
              max={45}
              step={1}
              value={[element.skewX || 0]}
              onValueChange={(value) => {
                onUpdateElement({ skewX: value[0] });
              }}
              className="my-2"
            />
          </div>
          
          <div>
            <Label htmlFor="skewY" className="text-xs mb-1 block">
              Skew Y: {element.skewY || 0}°
            </Label>
            <Slider
              id="skewY"
              min={-45}
              max={45}
              step={1}
              value={[element.skewY || 0]}
              onValueChange={(value) => {
                onUpdateElement({ skewY: value[0] });
              }}
              className="my-2"
            />
          </div>
        </div>

        {/* Perspective Controls */}
        <div className="grid grid-cols-2 gap-3">
          <div>
            <Label htmlFor="perspectiveX" className="text-xs mb-1 block">
              Perspective X: {element.perspectiveX || 0}°
            </Label>
            <Slider
              id="perspectiveX"
              min={-60}
              max={60}
              step={1}
              value={[element.perspectiveX || 0]}
              onValueChange={(value) => {
                onUpdateElement({ perspectiveX: value[0] });
              }}
              className="my-2"
            />
          </div>
          
          <div>
            <Label htmlFor="perspectiveY" className="text-xs mb-1 block">
              Perspective Y: {element.perspectiveY || 0}°
            </Label>
            <Slider
              id="perspectiveY"
              min={-60}
              max={60}
              step={1}
              value={[element.perspectiveY || 0]}
              onValueChange={(value) => {
                onUpdateElement({ perspectiveY: value[0] });
              }}
              className="my-2"
            />
          </div>
        </div>

        {/* Custom Matrix3D */}
        <div>
          <Label htmlFor="matrix3d" className="text-xs mb-1 block">
            Custom Matrix3D
          </Label>
          <Textarea
            id="matrix3d"
            value={element.matrix3d || ''}
            onChange={(e) => onUpdateElement({ matrix3d: e.target.value })}
            placeholder="matrix3d(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1)"
            className="text-xs h-20 resize-none"
          />
          <p className="text-xs text-muted-foreground mt-1">
            Enter a custom CSS matrix3d transform. Leave blank to use individual controls above.
          </p>
        </div>

        {/* Reset Transform Button */}
        <div className="flex justify-end">
          <Button
            variant="outline"
            size="sm"
            onClick={() => onUpdateElement({ 
              skewX: 0, 
              skewY: 0, 
              perspectiveX: 0, 
              perspectiveY: 0,
              matrix3d: '' 
            })}
            className="text-xs"
          >
            Reset Transform
          </Button>
        </div>
      </div>
    </div>
  );
  };

  // Function to render shape-specific controls
  const renderShapeProperties = (element: ShapeElementProps) => {
    
    return (
    <div className="space-y-4">
      {/* Shape Fill and Stroke controls - horizontal layout */}
      <div className="grid grid-cols-2 gap-2">
        <div>
          {detachLabelRow(
            <Label htmlFor="fillColor">Fill Color</Label>,
            // A gradient fill wins over this colour, so the two are one choice.
            SHAPE_FILL_KEYS,
            'Fill'
          )}
          <div className="flex mt-1.5">
            <Input
              id="fillColor"
              type="color"
              className="w-10 h-10 p-1 cursor-pointer"
              value={element.fillColor}
              onChange={(e) => onUpdateElement({ fillColor: e.target.value })}
            />
            <Input
              type="text"
              className="flex-1 h-10 ml-2"
              value={element.fillColor}
              onChange={(e) => onUpdateElement({ fillColor: e.target.value })}
            />
          </div>
        </div>
        <div>
          {detachLabelRow(
            <Label htmlFor="strokeColor">Stroke Color</Label>,
            'strokeColor',
            'Stroke color'
          )}
          <div className="flex mt-1.5">
            <Input
              id="strokeColor"
              type="color"
              className="w-10 h-10 p-1 cursor-pointer"
              value={element.strokeColor}
              onChange={(e) => onUpdateElement({ strokeColor: e.target.value })}
            />
            <Input
              type="text"
              className="flex-1 h-10 ml-2"
              value={element.strokeColor}
              onChange={(e) => onUpdateElement({ strokeColor: e.target.value })}
            />
          </div>
        </div>
      </div>

      <div>
        {detachLabelRow(
          <Label htmlFor="strokeWidth">Stroke Width</Label>,
          'strokeWidth',
          'Stroke width'
        )}
        <div className="flex items-center gap-2">
          <Input
            id="strokeWidth"
            type="range"
            min="0"
            max="20"
            step="1"
            className="flex-1"
            value={element.strokeWidth || 0}
            onChange={(e) => onUpdateElement({ strokeWidth: parseInt(e.target.value) })}
          />
          <div className="w-10 text-center">{element.strokeWidth || 0}px</div>
        </div>
      </div>

      {/* Shape-specific controls */}
      {element.shapeType === 'star' && (
        <div>
          {detachLabelRow(
            <Label htmlFor="customPoints">Star Points</Label>,
            'customPoints',
            'Star points'
          )}
          <div className="flex items-center gap-2">
            <Input
              id="customPoints"
              type="range"
              min="3"
              max="12"
              step="1"
              className="flex-1"
              value={customPoints}
              onChange={(e) => handleCustomPointsChange(parseInt(e.target.value))}
            />
            <div className="w-10 text-center">{customPoints}</div>
          </div>
        </div>
      )}

      {/* Circle and Diamond inner radius control */}
      {(element.shapeType === 'circle' || element.shapeType === 'diamond') && (
        <div>
          {detachLabelRow(
            <Label htmlFor="innerRadius">Inner Radius</Label>,
            'innerRadius',
            'Inner radius'
          )}
          <div className="flex items-center gap-2">
            <Input
              id="innerRadius"
              type="range"
              min="0"
              max="95"
              step="1"
              className="flex-1"
              value={innerRadius}
              onChange={(e) => handleInnerRadiusChange(parseInt(e.target.value))}
            />
            <div className="w-12 text-center">{innerRadius}%</div>
          </div>
          <div className="text-xs text-muted-foreground mt-1">
            Creates a ring/donut shape when {'>'}0
          </div>
        </div>
      )}

      {/* Fill Opacity control for all shapes */}
      <div>
        {detachLabelRow(
          <Label htmlFor="fillOpacity">Fill Opacity</Label>,
          'fillOpacity',
          'Fill opacity'
        )}
        <div className="flex items-center gap-2">
          <Input
            id="fillOpacity"
            type="range"
            min="0"
            max="1"
            step="0.01"
            className="flex-1"
            value={fillOpacity}
            onChange={(e) => handleFillOpacityChange(parseFloat(e.target.value))}
          />
          <div className="w-12 text-center">{Math.round(fillOpacity * 100)}%</div>
        </div>
        <div className="text-xs text-muted-foreground mt-1">
          Adjust transparency of the fill color
        </div>
      </div>

      {/* Only show corner controls for rectangle shape - with improved horizontal layout */}
      {element.shapeType === 'rectangle' && (
        <>
          <div>
            {/* One toggle for the whole corner section: uniform and per corner
                are two faces of the same control, and switching between them
                rewrites all six keys. */}
            {detachLabelRow(<Label>Corner Type</Label>, CORNER_RADIUS_KEYS, 'Corners')}
            <div className="flex gap-2 mt-1.5">
              <Button
                variant={borderRadiusType === 'uniform' ? 'default' : 'outline'}
                size="sm"
                onClick={() => handleBorderRadiusTypeChange('uniform')}
                className="flex-1"
              >
                Uniform
              </Button>
              <Button
                variant={borderRadiusType === 'individual' ? 'default' : 'outline'}
                size="sm"
                onClick={() => handleBorderRadiusTypeChange('individual')}
                className="flex-1"
              >
                Individual
              </Button>
            </div>
          </div>

          {borderRadiusType === 'uniform' ? (
            <div>
              <Label htmlFor="uniformRadius">Corner Radius</Label>
              <div className="flex items-center gap-2">
                <Input
                  id="uniformRadius"
                  type="range"
                  min="0"
                  max="100"
                  step="1"
                  className="flex-1"
                  value={uniformBorderRadius}
                  onChange={(e) => handleUniformBorderRadiusChange(parseInt(e.target.value))}
                />
                <div className="w-12 text-center">{uniformBorderRadius}px</div>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex justify-between items-center">
                <Label className="text-sm">Individual Corners</Label>
                <div className="flex items-center space-x-2">
                  <div className="text-xs text-muted-foreground">Preview:</div>
                  <div className="w-10 h-10 border border-dashed border-muted-foreground rounded-md overflow-hidden">
                    <div 
                      className="w-full h-full bg-primary/20"
                      style={{
                        borderTopLeftRadius: `${cornerTopLeft}px`,
                        borderTopRightRadius: `${cornerTopRight}px`,
                        borderBottomRightRadius: `${cornerBottomRight}px`,
                        borderBottomLeftRadius: `${cornerBottomLeft}px`,
                      }}
                    />
                  </div>
                </div>
              </div>
              
              {/* Enhanced horizontal layout for corner controls */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <div className="flex justify-between">
                    <Label htmlFor="cornerTL" className="text-xs">Top Left</Label>
                    <div className="text-xs">{cornerTopLeft}px</div>
                  </div>
                  <Input
                    id="cornerTL"
                    type="range"
                    min="0"
                    max="100"
                    step="1"
                    className="w-full h-6"
                    value={cornerTopLeft}
                    onChange={(e) => handleIndividualCornerChange('topLeft', parseInt(e.target.value))}
                  />
                </div>
                
                <div>
                  <div className="flex justify-between">
                    <Label htmlFor="cornerTR" className="text-xs">Top Right</Label>
                    <div className="text-xs">{cornerTopRight}px</div>
                  </div>
                  <Input
                    id="cornerTR"
                    type="range"
                    min="0"
                    max="100"
                    step="1"
                    className="w-full h-6"
                    value={cornerTopRight}
                    onChange={(e) => handleIndividualCornerChange('topRight', parseInt(e.target.value))}
                  />
                </div>
                
                <div>
                  <div className="flex justify-between">
                    <Label htmlFor="cornerBL" className="text-xs">Bottom Left</Label>
                    <div className="text-xs">{cornerBottomLeft}px</div>
                  </div>
                  <Input
                    id="cornerBL"
                    type="range"
                    min="0"
                    max="100"
                    step="1"
                    className="w-full h-6"
                    value={cornerBottomLeft}
                    onChange={(e) => handleIndividualCornerChange('bottomLeft', parseInt(e.target.value))}
                  />
                </div>
                
                <div>
                  <div className="flex justify-between">
                    <Label htmlFor="cornerBR" className="text-xs">Bottom Right</Label>
                    <div className="text-xs">{cornerBottomRight}px</div>
                  </div>
                  <Input
                    id="cornerBR"
                    type="range"
                    min="0"
                    max="100"
                    step="1"
                    className="w-full h-6"
                    value={cornerBottomRight}
                    onChange={(e) => handleIndividualCornerChange('bottomRight', parseInt(e.target.value))}
                  />
                </div>
              </div>
            </div>
          )}
        </>
      )}
    </div>
    );
  };

  // Several layers at once. Exclusive with the board form below, because the
  // editor sends activeArtboardDetails only when nothing at all is selected.
  const multiSelectionCount = selectedElementIds?.length ?? 0;
  if (!selectedElement && multiSelectionCount >= 2) {
    const chosen = new Set(selectedElementIds);
    const boardLayers = layerElements ?? [];
    // Group goes dead once the selection is already exactly one group, where
    // pressing it would mint a second id for the same set of layers. The whole
    // group is also what the name field needs to know about.
    const { canGroup, canUngroup, wholeGroupId } = groupCommandState(boardLayers, chosen);
    const selectedLayers = boardLayers.filter((el) => chosen.has(el.id));
    const selectionBounds = unionBounds(selectedLayers);
    // Only layers with a box on the canvas can be spread out. Counting a sound
    // towards the three would leave the button enabled on a selection
    // distributeElements then declines to touch, which reads as a dead control.
    const distributableCount = selectedLayers.filter(hasCanvasBox).length;
    // Re-keys the draft in the geometry fields whenever the selection changes,
    // so a half-typed number does not carry over to a different arrangement.
    const selectionKey = (selectedElementIds ?? []).join(',');
    const alignButtons: { edge: AlignEdge; title: string; Icon: typeof AlignStartVertical }[] = [
      { edge: 'left', title: 'Align to left edges', Icon: AlignStartVertical },
      { edge: 'center-h', title: 'Align to horizontal centers', Icon: AlignCenterVertical },
      { edge: 'right', title: 'Align to right edges', Icon: AlignEndVertical },
      { edge: 'top', title: 'Align to top edges', Icon: AlignStartHorizontal },
      { edge: 'middle-v', title: 'Align to vertical centers', Icon: AlignCenterHorizontal },
      { edge: 'bottom', title: 'Align to bottom edges', Icon: AlignEndHorizontal },
    ];
    return (
      <div className={cn("w-full h-full bg-card border-l shadow-md flex flex-col overflow-hidden", className)} suppressHydrationWarning>
        <div className="px-4 py-3 border-b bg-card">
          <div className="font-medium text-foreground">{multiSelectionCount} elements selected</div>
        </div>
        <div className="flex-1 overflow-y-auto px-4 py-3 space-y-4 text-sm">
          {selectionBounds ? (
            <div className="space-y-2">
              <Label className="text-xs font-medium">Position and size</Label>
              <div className="grid grid-cols-4 gap-2">
                {/* X and Y move the whole arrangement, keeping every layer
                    where it sits relative to the others. W and H are a readout:
                    resizing several layers at once is not the same question as
                    moving them, and there is no one answer for a row that mixes
                    a device mockup with a badge. */}
                <GeometryField
                  id="selectionX"
                  label="X"
                  ariaLabel="X position in pixels"
                  elementId={selectionKey}
                  value={selectionBounds.x}
                  onCommit={(x) => onMoveSelectionTo?.(x, null)}
                />
                <GeometryField
                  id="selectionY"
                  label="Y"
                  ariaLabel="Y position in pixels"
                  elementId={selectionKey}
                  value={selectionBounds.y}
                  onCommit={(y) => onMoveSelectionTo?.(null, y)}
                />
                <div className="space-y-1">
                  <Label className="text-[11px] text-muted-foreground">W</Label>
                  <div className="flex h-8 items-center px-1 text-xs tabular-nums text-muted-foreground">
                    {Math.round(selectionBounds.width)}
                  </div>
                </div>
                <div className="space-y-1">
                  <Label className="text-[11px] text-muted-foreground">H</Label>
                  <div className="flex h-8 items-center px-1 text-xs tabular-nums text-muted-foreground">
                    {Math.round(selectionBounds.height)}
                  </div>
                </div>
              </div>
              <p className="text-[10px] text-muted-foreground">Moves everything selected together</p>
            </div>
          ) : null}

          {renderSpanControls(selectedLayers)}

          <div className="space-y-2">
            <Label className="text-xs font-medium">Align</Label>
            <div className="grid grid-cols-6 gap-1">
              {alignButtons.map(({ edge, title, Icon }) => (
                <Button
                  key={edge}
                  variant="ghost"
                  size="icon"
                  className="h-8 w-8"
                  title={title}
                  onClick={() => onAlignElements?.(edge)}
                >
                  <Icon className="h-4 w-4" />
                </Button>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <Label className="text-xs font-medium">Distribute</Label>
            <div className="flex gap-1">
              {/* Under three layers there is no gap to even out. */}
              <Button
                variant="ghost"
                size="icon"
                className="h-8 w-8"
                title="Distribute horizontally"
                disabled={distributableCount < 3}
                onClick={() => onDistributeElements?.('horizontal')}
              >
                <AlignHorizontalDistributeCenter className="h-4 w-4" />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                className="h-8 w-8"
                title="Distribute vertically"
                disabled={distributableCount < 3}
                onClick={() => onDistributeElements?.('vertical')}
              >
                <AlignVerticalDistributeCenter className="h-4 w-4" />
              </Button>
            </div>
            {distributableCount < 3 ? (
              <p className="text-[10px] text-muted-foreground">Select three or more to spread them out</p>
            ) : null}
          </div>

          <div className="space-y-2">
            <Label className="text-xs font-medium">Group</Label>
            {wholeGroupId ? (
              <GroupNameField
                key={wholeGroupId}
                name={groupLabel(groupMembers(boardLayers, wholeGroupId))}
                onCommit={(next) => onRenameGroup?.(wholeGroupId, next)}
              />
            ) : null}
            <div className="flex gap-2">
              <Button
                variant="outline"
                size="sm"
                className="flex-1"
                title="Group elements (Ctrl+G)"
                disabled={!canGroup}
                onClick={() => onGroupElements?.()}
              >
                <GroupIcon className="mr-1 h-3.5 w-3.5" />
                Group
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="flex-1"
                title="Ungroup elements (Ctrl+Shift+G)"
                disabled={!canUngroup}
                onClick={() => onUngroupElements?.()}
              >
                <UngroupIcon className="mr-1 h-3.5 w-3.5" />
                Ungroup
              </Button>
            </div>
            <p className="text-[10px] text-muted-foreground">
              {wholeGroupId ? 'These layers move together. Rename the group above' : 'Grouped elements move together'}
            </p>
          </div>
        </div>
      </div>
    );
  }

  // No element or artboard selected
  if (!selectedElement && !activeArtboardDetails) {
    return (
      <div className={cn("w-full h-full bg-card border-l shadow-md flex flex-col overflow-hidden", className)} suppressHydrationWarning>
        <div className="px-4 py-3 border-b bg-card">
          <div className="font-medium text-foreground">Properties</div>
        </div>
        <div className="flex-1 overflow-y-auto px-4 py-3">
          <div className="text-sm text-muted-foreground">Select an element or artboard to see its properties.</div>
        </div>
      </div>
    );
  }

  // Artboard background properties
  if (!selectedElement && activeArtboardDetails && isClientSide) {
    // Ensure we display a proper hex color, not CSS variables
    const displayColor = cssVarToHex(solidColor);
    // Never render straight from the colour state: a partial gradient (or a
    // value kept across a Fast Refresh) would otherwise blow up the panel.
    const displayGradient = normalizeGradient({
      color1: gradientColor1,
      color2: gradientColor2,
      angle: gradientAngle,
    });

    return (
      <div className={cn("w-full h-full bg-card border-l shadow-md flex flex-col overflow-hidden", className)} suppressHydrationWarning>
        <div className="px-4 py-3 border-b bg-card">
          <div className="font-medium text-foreground">Artboard Background</div>
        </div>
        <div className="flex-1 overflow-y-auto px-4 py-3 space-y-4 text-sm">
          {/* Artboard Name */}
          <div className="space-y-2">
            <Label htmlFor="artboardName" className="text-xs font-medium">Artboard Name</Label>
            <Input
              id="artboardName"
              value={activeArtboardDetails.name || ''}
              onChange={(e) => onUpdateArtboardDetails?.({ name: e.target.value })}
              placeholder="Enter artboard name"
              className="text-sm"
            />
          </div>
          
          <div className="space-y-2">
            <Label htmlFor="bgType" className="text-xs font-medium">Background Type</Label>
            <RadioGroup 
              id="bgType"
              value={activeBackgroundTab}
              onValueChange={handleBackgroundTabChange}
              className="flex flex-col space-y-2"
            >
              <div className="flex items-center space-x-2">
                <RadioGroupItem value="solid" id="solid" />
                <Label htmlFor="solid" className="text-xs cursor-pointer">Solid Color</Label>
              </div>
              <div className="flex items-center space-x-2">
                <RadioGroupItem value="gradient" id="gradient" />
                <Label htmlFor="gradient" className="text-xs cursor-pointer">Gradient</Label>
              </div>
            </RadioGroup>
          </div>

          {activeBackgroundTab === 'solid' ? (
            <div className="space-y-2">
              <Label htmlFor="bgColor" className="text-xs font-medium">Background Color</Label>
              <ColorField id="bgColor" value={displayColor} onCommit={handleSolidColorChange} />
            </div>
          ) : (
            <div className="space-y-4">
              <div className="space-y-2">
                <Label className="text-xs font-medium">First Color</Label>
                <ColorField
                  value={displayGradient.color1}
                  onCommit={(next) => handleGradientChange('color1', next)}
                />
              </div>
              
              <div className="space-y-2">
                <Label className="text-xs font-medium">Second Color</Label>
                <ColorField
                  value={displayGradient.color2}
                  onCommit={(next) => handleGradientChange('color2', next)}
                />
              </div>
              
              <div className="space-y-2">
                <Label htmlFor="gradientAngle" className="text-xs font-medium">
                  Angle: {displayGradient.angle}°
                </Label>
                <ThrottledSlider
                  id="gradientAngle"
                  min={0}
                  max={360}
                  step={1}
                  value={displayGradient.angle}
                  onCommit={(next) => handleGradientChange('angle', next)}
                  className="w-full"
                />
              </div>
            </div>
          )}

          {/* A picture behind the elements, over whichever ground is set
              above. Kept separate from the type radio on purpose: the colour
              still shows through a transparent PNG and around a contained fit. */}
          <div className="space-y-2 border-t pt-3">
            <Label className="text-xs font-medium">Background Image</Label>
            {backgroundImage ? (
              <div className="space-y-3">
                <div className="flex items-center gap-2">
                  <BackgroundImageThumb src={backgroundImage} />
                  <div className="flex flex-1 flex-col gap-1">
                    <Button
                      variant="outline"
                      size="sm"
                      className="w-full"
                      onClick={() => boardBackgroundInputRef.current?.click()}
                    >
                      <UploadCloudIcon className="w-3 h-3 mr-1" />
                      Replace
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="w-full text-destructive hover:text-destructive"
                      onClick={handleRemoveBackgroundImage}
                    >
                      <Trash2Icon className="w-3 h-3 mr-1" />
                      Remove
                    </Button>
                  </div>
                </div>

                <div className="space-y-1">
                  <Label htmlFor="bgImageFit" className="text-xs font-medium">Fit</Label>
                  <Select
                    value={activeArtboardDetails.backgroundImageFit || 'cover'}
                    onValueChange={(value) =>
                      handleBackgroundImageFitChange(value as 'cover' | 'contain' | 'fill')
                    }
                  >
                    <SelectTrigger id="bgImageFit" className="h-8 text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="cover">Cover</SelectItem>
                      <SelectItem value="contain">Contain</SelectItem>
                      <SelectItem value="fill">Stretch</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1">
                  <Label htmlFor="bgImageTint" className="text-xs font-medium">Tint</Label>
                  <ColorField
                    id="bgImageTint"
                    value={activeArtboardDetails.backgroundImageTintColor || ''}
                    placeholder="none"
                    onCommit={(next) =>
                      handleBackgroundImageTintChange({
                        // Emptied with '' rather than a missing key, because an
                        // intent from a detached panel travels as JSON.
                        backgroundImageTintColor: next || '',
                        // `||` not `??`: switching the tint off stores a real
                        // 0, and `??` would keep it, so picking a colour again
                        // would look like it did nothing.
                        backgroundImageTintOpacity: next
                          ? activeArtboardDetails.backgroundImageTintOpacity || 0.35
                          : 0,
                      })
                    }
                  />
                  <Label htmlFor="bgImageTintStrength" className="text-xs font-medium">
                    Strength: {Math.round((activeArtboardDetails.backgroundImageTintOpacity ?? 0) * 100)}%
                  </Label>
                  <ThrottledSlider
                    id="bgImageTintStrength"
                    min={0}
                    max={100}
                    step={1}
                    value={(activeArtboardDetails.backgroundImageTintOpacity ?? 0) * 100}
                    onCommit={(next) =>
                      handleBackgroundImageTintChange({ backgroundImageTintOpacity: next / 100 })
                    }
                    disabled={!activeArtboardDetails.backgroundImageTintColor}
                    className="my-2"
                  />
                  <p className="text-[11px] text-muted-foreground">
                    Hold the picture back so text on top of it stays readable
                  </p>
                </div>

                <div className="space-y-1">
                  <Label htmlFor="bgImageApply" className="text-xs font-medium">Use on</Label>
                  <Select
                    value={backgroundImageApply}
                    onValueChange={(value) =>
                      handleBackgroundImageApplyChange(value as 'board' | 'all' | 'span')
                    }
                  >
                    <SelectTrigger id="bgImageApply" className="h-8 text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="board">This artboard</SelectItem>
                      <SelectItem value="all">All artboards</SelectItem>
                      <SelectItem value="span">All artboards, split</SelectItem>
                    </SelectContent>
                  </Select>
                  <p className="text-[11px] text-muted-foreground">
                    {backgroundImageApply === 'span'
                      ? 'Each artboard shows its own slice, so the set reads as one picture. Artboards you add later join it'
                      : backgroundImageApply === 'all'
                        ? 'Every artboard shows the whole picture, the ones you add later too'
                        : 'Other artboards keep whatever they already have'}
                  </p>
                </div>
              </div>
            ) : (
              <Button
                variant="outline"
                size="sm"
                className="w-full"
                onClick={() => boardBackgroundInputRef.current?.click()}
              >
                <UploadCloudIcon className="w-3 h-3 mr-1" />
                Upload Image
              </Button>
            )}
          </div>

          <Popover>
            <PopoverTrigger asChild>
              <Button variant="outline" size="sm" className="w-full">
                <Palette className="w-3 h-3 mr-1" />
                <span>{activeBackgroundTab === 'solid' ? 'Color Presets' : 'Gradient Presets'}</span>
              </Button>
            </PopoverTrigger>
            <PopoverContent className="w-72 p-2">
              <div className="space-y-2">
                <Label className="text-xs">
                  {activeBackgroundTab === 'solid' ? 'Color Palette' : 'Gradient Presets'}
                </Label>
                
                {activeBackgroundTab === 'solid' ? (
                  <div className="grid grid-cols-5 gap-1">
                    {solidColorPalette.slice(0, 20).map((color, index) => (
                      <button
                        key={`solid-${index}`}
                        className="w-8 h-8 rounded border border-border hover:opacity-80 focus:ring-2 focus:ring-primary"
                        style={{ backgroundColor: color }}
                        onClick={() => handleSolidColorChange(color)}
                        title={color}
                      />
                    ))}
                  </div>
                ) : (
                  <div className="grid grid-cols-3 gap-1">
                    {gradientPresets.map((preset, index) => (
                      <button
                        key={`gradient-${index}`}
                        className="h-10 rounded border border-border hover:opacity-80 focus:ring-2 focus:ring-primary"
                        style={{
                          background: `linear-gradient(${preset.angle}deg, ${preset.color1}, ${preset.color2})`
                        }}
                        onClick={() => applyGradientPreset(preset)}
                      />
                    ))}
                  </div>
                )}
              </div>
            </PopoverContent>
          </Popover>

          {/* Nothing is selected here, so only the wider scopes apply: without
              this the artboard reset would be unreachable until the user picked
              an element first. */}
          {renderLocaleResetControls(false)}
        </div>

        <Input
          type="file"
          ref={boardBackgroundInputRef}
          onChange={handleBoardBackgroundFileSelected}
          className="hidden"
          accept="image/*"
        />
      </div>
    );
  }

  // Element properties
  if (selectedElement) {
    return (
      <div className={cn("w-full h-full bg-card border-l shadow-md flex flex-col overflow-hidden", className)} suppressHydrationWarning>
        <div className="px-4 py-3 border-b bg-card">
          <div className="font-medium text-foreground">
            {ELEMENT_PANEL_TITLES[selectedElement.type] ??
              `${selectedElement.type.charAt(0).toUpperCase() + selectedElement.type.slice(1)} Properties`}
          </div>
          <ElementIdRow element={selectedElement} />
        </div>
        <div className="flex-1 overflow-y-auto px-4 py-3 space-y-4 text-sm">
          {/* A sound has a place on the timeline and none on the canvas, so it
              is the one type with no box to give numbers for. */}
          {selectedElement.type !== 'audio' && renderGeometryProperties(selectedElement)}
          {renderSpanControls([selectedElement])}
          {renderIconLayerControl(selectedElement)}
          {selectedElement.type === 'text' && renderTextProperties(selectedElement as TextElementProps)}
          {selectedElement.type === 'shape' && renderShapeProperties(selectedElement as ShapeElementProps)}
          {selectedElement.type === 'device' && renderDeviceProperties(selectedElement as DeviceFrameElementProps)}
          {selectedElement.type === 'image' && renderImageProperties(selectedElement as ImageElementProps)}
          {selectedElement.type === 'video' && renderVideoProperties(selectedElement as VideoElementProps)}
          {selectedElement.type === 'video-device' && renderVideoDeviceProperties(selectedElement as VideoDeviceElementProps)}
          {selectedElement.type === 'gesture' && renderGestureProperties(selectedElement as GestureElementProps)}
          {selectedElement.type === 'audio' && renderAudioProperties(selectedElement as AudioElementProps)}
          {/* "Other properties" belongs with the rest of the element's
              properties, above the video timeline block: it is the per-language
              detach list for base properties, not part of the animation. */}
          {renderLocaleBaseProperties(selectedElement)}
          {selectedElement.type !== 'gesture' && selectedElement.type !== 'audio' && renderAnimationProperties(selectedElement)}
          {renderLocaleResetControls(selectedHasLocaleOverrides)}
        </div>

        {/* Move the hidden file input outside of device-specific rendering */}
        <Input
          type="file"
          ref={hiddenFileInputRef}
          onChange={handleFileSelected}
          className="hidden"
          accept="image/*"
        />
        <Input
          type="file"
          ref={videoFileInputRef}
          onChange={handleRecordingSelected}
          className="hidden"
          accept={VIDEO_ACCEPT}
        />
        <Input
          type="file"
          ref={audioFileInputRef}
          onChange={handleSoundSelected}
          className="hidden"
          accept={AUDIO_ACCEPT}
        />
      </div>
    );
  }

  // Default fallback
  return (
    <div className={cn("w-full h-full bg-card border-l shadow-md flex flex-col overflow-hidden", className)} suppressHydrationWarning>
      <div className="px-4 py-3 border-b bg-card">
        <div className="font-medium text-foreground">Properties</div>
      </div>
      <div className="flex-1 overflow-y-auto px-4 py-3">
        <div className="text-sm text-muted-foreground">Select an element to view properties</div>
      </div>
    </div>
  );
}
