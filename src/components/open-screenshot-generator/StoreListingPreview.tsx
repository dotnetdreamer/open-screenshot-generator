"use client";
import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { PanelTopIcon } from 'lucide-react';
import { cn } from '@/lib/utils';
import { StaticArtboard, getArtboardBackgroundStyle } from './StaticArtboard';
import { AppIconArt } from './appIcon/AppIconArt';
import { projectIconBoard } from '@/lib/appIcon/specs';
import { artboardBackground } from '@/lib/artboardBackground';
import { detectArtboardsFormat, type DeviceFormat } from '@/lib/deviceRegistry';
import { computeSpill, NO_SPILL, spillFor, type BoardSpill } from '@/lib/spanArtboards';
import { boardForPlacement, creativeSpec, isCreativeAssetKind, screenshotBoards } from '@/lib/creative/specs';
import { checkCreativeView } from '@/lib/creative/check';
import { CreativeIssueList, useFontsLoaded } from './creative/CreativeBoardBadge';
import { AppStorePlayButton, AppStorePreview, POSTER_CLASS, type AppStoreListingText, type ShotBox } from './storePreview/AppStorePreview';
import { Still3DContext } from './elements/Still3D';
import { useAutoplay } from './storePreview/useAutoplay';
import { deviceSetView, useFontsVersion } from './devices/useDeviceSets';
import { isStoreVideoBoard, posterFrameTime, storeCut, storeCutAt } from '@/lib/storePreview/posterFrame';
import { artboardTimeline } from '@/lib/video/timeline';
import {
  DUO_SET,
  firstDevice,
  hasOwnScreenshots,
  listingEntries,
  listingFor,
  videoLeavesOut,
  previewLengthFits,
  setSizeName,
  standInSet,
  type ListingBoard,
  type ListingShot,
} from '@/lib/storePreview/listingMedia';
import { defaultAppStoreUploadSize, uploadSizeApplies } from '@/lib/publish/storeTargets';
import { projectHasVideoContent } from '@/lib/video/content';
import { StillRunningContext, StillTimeContext } from '@/lib/video/playback';
import { projectSetFormats } from '@/lib/deviceSets/sets';
import { deviceSetTarget } from '@/lib/deviceSets/targets';
import {
  APP_STORE_DEVICES,
  appStoreLayout,
  canRotate,
  deviceOuterSize,
  MEDIA_PLATFORMS,
  searchSlots,
  shelfPlatform,
  type AppStoreDevice,
  type DuoScreen,
  type MediaPlatform,
  type Orientation,
} from '@/lib/storePreview/appStoreDevice';
import type { ArtboardState } from '@/types/artboard';

/**
 * What each board shows of its neighbours' elements that cross an edge,
 * worked out once over the whole set. A context because every surface below
 * reaches the shots through a different component.
 */
const SpillContext = createContext<Map<string, BoardSpill> | null>(null);

/**
 * The screenshots inside a mock store listing, at the size the store shows them.
 *
 * The point is scale, not decoration. A board is designed at 1206×2622 on a
 * desktop canvas and looks great there; in the actual App Store carousel it is
 * about 229pt wide, and in a search result about 112pt, which is where a
 * 40px headline stops being readable. This surface is the only place in the
 * app that shows that.
 *
 * The App Store side is laid out the way App Store Connect's device preview
 * lays it out, for every device it offers (storePreview/AppStorePreview.tsx).
 * The Google Play side is a sketch of a Pixel 9 listing.
 *
 * Everything except the screenshots, the icon and the creative art (the iOS 27
 * header and search result) is a placeholder: the ratings, counts and chart
 * position are not data about anyone's app.
 */

export type StoreKind = 'appstore' | 'play';
type StoreSurface = 'product' | 'search';
type ThemeKind = 'light' | 'dark';

// The phone the Play listing is drawn on, in dp, the unit Play lays its listing out in.
const PLAY_PHONE = { label: 'Pixel 9', width: 412, height: 915, radius: 44 };

const BEZEL = 11;

interface StoreTheme {
  page: string;
  text: string;
  subtext: string;
  hairline: string;
  chip: string;
  /** The buy/install button fill. */
  accent: string;
  accentText: string;
  /** Tappable text (developer name, icons). */
  link: string;
  skeleton: string;
  shotBorder: string;
  statusIcon: string;
}

const PLAY_THEMES: Record<ThemeKind, StoreTheme> = {
  light: {
    page: '#ffffff',
    text: '#1f1f1f',
    subtext: '#5f6368',
    hairline: 'rgba(31,31,31,0.14)',
    chip: '#f1f3f4',
    accent: '#01875f',
    accentText: '#ffffff',
    link: '#01875f',
    skeleton: 'rgba(31,31,31,0.1)',
    shotBorder: 'rgba(0,0,0,0.12)',
    statusIcon: '#1f1f1f',
  },
  dark: {
    page: '#131314',
    text: '#e3e3e3',
    subtext: '#a8abaf',
    hairline: 'rgba(227,227,227,0.16)',
    chip: '#1f2023',
    accent: '#a8c7fa',
    accentText: '#062e6f',
    link: '#a8c7fa',
    skeleton: 'rgba(227,227,227,0.12)',
    shotBorder: 'rgba(255,255,255,0.14)',
    statusIcon: '#e3e3e3',
  },
};

const PLAY_FONT = 'Roboto, "Segoe UI", "Helvetica Neue", Arial, sans-serif';

// --- screenshot sizing -------------------------------------------------------

const PLAY_PAD = 16;
const SHOT_GAP = 8;
// Play scales a listing's screenshots to a fixed row height, so a taller
// aspect ends up narrower. That is the whole reason Play shots read smaller.
const PLAY_ROW_HEIGHT = 240;

/**
 * How wide one screenshot is in a Play listing, in dp. The row is height
 * driven, so a taller aspect comes out narrower, which is why 9:19.5 art reads
 * smaller on Play than the same art on iOS. Search results pack three across.
 */
function shotBox(surface: StoreSurface, viewportWidth: number, board: ArtboardState): { width: number; height: number } {
  const aspect = board.size.width / board.size.height;
  const content = viewportWidth - PLAY_PAD * 2;
  if (surface === 'search') {
    const width = (content - SHOT_GAP * 2) / 3;
    return { width, height: width / aspect };
  }
  // Fixed row height, width follows the aspect, capped so a wide shot still
  // leaves the next one peeking.
  const height = PLAY_ROW_HEIGHT;
  const width = height * aspect;
  if (width > content) return { width: content, height: content / aspect };
  return { width, height };
}

// --- shared bits -------------------------------------------------------------

/**
 * A board drawn at store size, or its flat background while it waits its turn.
 * An app preview is drawn at its poster frame, the still the App Store shows
 * until the video plays, and plays as the App Store plays it once most of it
 * is on screen (useAutoplay), under its play button.
 */
function Shot({
  board,
  video = false,
  spill: ownSpill,
  width,
  height,
  radius,
  border,
  turned = false,
  live,
  index,
  observer,
  children,
}: {
  board: ArtboardState;
  /** An app preview (isStoreVideoBoard). */
  video?: boolean;
  /** What it shows of its neighbours. Read from SpillContext when absent. */
  spill?: BoardSpill;
  width: number;
  height: number;
  /** Points, or any CSS border-radius. */
  radius: number | string;
  /** A hairline colour around the shot, or none. */
  border?: string;
  /** Lies on its side and is drawn a quarter turn anticlockwise to stand upright. */
  turned?: boolean;
  live: boolean;
  index: number;
  observer: IntersectionObserver | null;
  /** Drawn over the shot. */
  children?: React.ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const spillMap = useContext(SpillContext);
  const across = turned ? height : width;
  const down = turned ? width : height;
  // A video's place has the shape it is encoded at. Read as a ratio, so a
  // place that only grows or shrinks keeps the same cut and its recording.
  const shape = Math.round((across / down) * 10_000) / 10_000;
  // What the upload of an app preview plays, with the second it shows.
  const cut = useMemo(
    () => (video ? storeCut(board, shape > 0 ? { width: shape, height: 1 } : undefined) : null),
    [board, video, shape]
  );
  const length = useMemo(() => (cut ? artboardTimeline(board).duration : 0), [cut, board]);
  const autoplay = useAutoplay(ref, length, !!cut);
  const second = autoplay.time ?? posterFrameTime(board, length);
  const shown = useMemo(() => (cut ? storeCutAt(cut, second) : board), [cut, second, board]);
  const neighbours = ownSpill ?? spillFor(spillMap, board.id);
  // The upload's cut of a video has nothing of the neighbours in it.
  const boardSpill = cut ? NO_SPILL : neighbours;

  useEffect(() => {
    const node = ref.current;
    if (!observer || !node) return;
    observer.observe(node);
    return () => observer.unobserve(node);
  }, [observer]);

  // The board fills its place and is centred in it, as the video encoder
  // fills its output (videoExport.ts). A video is encoded at Apple's size,
  // whose shape can differ from the board's, so its poster loses the same
  // edges the video does. A screenshot's place has the board's own shape.
  const fill = Math.max(across / board.size.width, down / board.size.height);
  const drawn = (
    <div
      style={{
        position: 'absolute',
        left: `${(across - board.size.width * fill) / 2}px`,
        top: `${(down - board.size.height * fill) / 2}px`,
      }}
    >
      <StaticArtboard artboard={shown} scale={fill} spill={boardSpill} />
    </div>
  );
  const art = live ? (
    cut ? (
      <StillTimeContext.Provider value={second}>
        <StillRunningContext.Provider value={autoplay.running}>{drawn}</StillRunningContext.Provider>
      </StillTimeContext.Provider>
    ) : (
      drawn
    )
  ) : (
    <div className="h-full w-full" style={getArtboardBackgroundStyle(shown)} />
  );

  return (
    <div
      ref={ref}
      data-shot-index={index}
      className={cut ? POSTER_CLASS : undefined}
      style={{
        position: 'relative',
        width: `${width}px`,
        height: `${height}px`,
        borderRadius: typeof radius === 'number' ? `${radius}px` : radius,
        overflow: 'hidden',
        flexShrink: 0,
        boxShadow: border ? `inset 0 0 0 1px ${border}` : undefined,
        scrollSnapAlign: 'start',
      }}
    >
      {turned ? (
        <div
          style={{
            position: 'absolute',
            left: '50%',
            top: '50%',
            width: `${height}px`,
            height: `${width}px`,
            transform: 'translate(-50%, -50%) rotate(-90deg)',
          }}
        >
          {art}
        </div>
      ) : (
        art
      )}
      {cut && <AppStorePlayButton playing={autoplay.playing} onPlay={autoplay.play} />}
      {children}
    </div>
  );
}

/** Grey bars standing in for the body copy below the fold. */
function SkeletonLines({ theme, widths }: { theme: StoreTheme; widths: string[] }) {
  return (
    <div className="flex flex-col gap-2">
      {widths.map((w, i) => (
        <div
          key={i}
          style={{ width: w, height: '9px', borderRadius: '4px', background: theme.skeleton }}
        />
      ))}
    </div>
  );
}

/**
 * The results that would sit under the user's own. They are deliberately blank:
 * the page has to keep going past the fold to read as a real listing, but
 * nothing here should look like data about a real app.
 */
function SkeletonResults({
  theme,
  count,
  iconSize,
  radius,
  padding,
}: {
  theme: StoreTheme;
  count: number;
  iconSize: number;
  radius: number;
  padding: number;
}) {
  return (
    <div className="flex flex-col gap-5" style={{ padding: `22px ${padding}px 0` }}>
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="flex items-center gap-3" style={{ opacity: 0.75 - i * 0.18 }}>
          <div
            style={{
              width: iconSize,
              height: iconSize,
              borderRadius: radius,
              background: theme.skeleton,
              flexShrink: 0,
            }}
          />
          <div className="flex flex-1 flex-col gap-2">
            <div style={{ width: `${52 - i * 8}%`, height: 10, borderRadius: 5, background: theme.skeleton }} />
            <div style={{ width: `${34 - i * 6}%`, height: 9, borderRadius: 5, background: theme.skeleton }} />
          </div>
        </div>
      ))}
    </div>
  );
}

function AppIcon({
  size,
  radius,
  initials,
  background,
  foreground,
  board,
  play = false,
}: {
  size: number;
  radius: number;
  initials: string;
  background: React.CSSProperties;
  foreground: string;
  /** The project's own app icon, when it has one, drawn in the store's shape. */
  board?: ArtboardState | null;
  play?: boolean;
}) {
  if (board) return <AppIconArt board={board} size={size} shape={play ? 'play' : 'apple'} label="App icon" />;
  return (
    <div
      className="flex flex-shrink-0 items-center justify-center"
      style={{
        width: `${size}px`,
        height: `${size}px`,
        borderRadius: `${radius}px`,
        boxShadow: 'inset 0 0 0 1px rgba(0,0,0,0.08)',
        ...background,
      }}
    >
      <span
        style={{
          fontSize: `${Math.round(size * 0.42)}px`,
          fontWeight: 700,
          letterSpacing: '-0.02em',
          color: foreground,
        }}
      >
        {initials}
      </span>
    </div>
  );
}

function StatusBar({ theme }: { theme: StoreTheme }) {
  const color = theme.statusIcon;
  return (
    <div className="flex flex-shrink-0 items-center justify-between" style={{ height: 34, padding: '0 26px', color }}>
      <span style={{ fontSize: '15px', fontWeight: 600, letterSpacing: '0.01em' }}>12:30</span>
      <div className="flex items-center gap-1.5">
        {/* signal */}
        <svg width="17" height="11" viewBox="0 0 17 11" fill={color} aria-hidden="true">
          <rect x="0" y="7.5" width="3" height="3.5" rx="1" />
          <rect x="4.6" y="5.5" width="3" height="5.5" rx="1" />
          <rect x="9.2" y="3" width="3" height="8" rx="1" />
          <rect x="13.8" y="0.5" width="3" height="10.5" rx="1" />
        </svg>
        {/* wifi */}
        <svg width="16" height="11" viewBox="0 0 16 11" fill={color} aria-hidden="true">
          <path d="M8 10.6 5.6 7.9a3.6 3.6 0 0 1 4.8 0L8 10.6Z" />
          <path
            d="M3.4 5.6a6.8 6.8 0 0 1 9.2 0"
            stroke={color}
            strokeWidth="1.6"
            fill="none"
            strokeLinecap="round"
          />
          <path
            d="M1 3a10.2 10.2 0 0 1 14 0"
            stroke={color}
            strokeWidth="1.6"
            fill="none"
            strokeLinecap="round"
          />
        </svg>
        {/* battery */}
        <svg width="25" height="12" viewBox="0 0 25 12" aria-hidden="true">
          <rect
            x="0.5"
            y="0.5"
            width="21"
            height="11"
            rx="3.2"
            fill="none"
            stroke={color}
            strokeOpacity="0.4"
          />
          <rect x="2" y="2" width="15" height="8" rx="2" fill={color} />
          <path d="M23 4.2v3.6a2 2 0 0 0 0-3.6Z" fill={color} fillOpacity="0.5" />
        </svg>
      </div>
    </div>
  );
}

// --- App Store art panel ------------------------------------------------------

/**
 * Beside the phone: what the store check finds in the creative art in this
 * language, or, when the project has none, what it is missing.
 */
function StoreArtPanel({
  header,
  search,
  locale,
  onAddStoreArt,
}: {
  header: ArtboardState | undefined;
  search: ArtboardState | undefined;
  locale: string | null;
  onAddStoreArt?: () => void;
}) {
  // Re-renders, and so re-checks, once the project's fonts have loaded.
  useFontsLoaded();
  const boards = Array.from(new Set([header, search].filter((board): board is ArtboardState => !!board)));

  if (boards.length === 0) {
    return (
      <div className="rounded-xl border border-white/10 bg-white/[0.04] p-4">
        <PanelTopIcon className="h-5 w-5 text-white/70" />
        <p className="mt-3 text-sm font-semibold text-white">New in iOS 27</p>
        <p className="mt-1 text-xs leading-relaxed text-white/60">
          A product page can open with a header, and a search result can show art of its own instead of three
          screenshots. This listing has neither, so it falls back to the screenshots.
        </p>
        {onAddStoreArt && (
          <button
            type="button"
            onClick={onAddStoreArt}
            className="mt-4 w-full rounded-full bg-white px-3 py-2 text-xs font-semibold text-black transition-colors hover:bg-white/85"
          >
            Add header and search art
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {boards.map((board) => {
        const spec = isCreativeAssetKind(board.creativeAsset) ? creativeSpec(board.creativeAsset) : null;
        const issues = checkCreativeView(board, locale);
        return (
          <div key={board.id} className="rounded-xl border border-white/10 bg-white/[0.04] p-4">
            <p className="text-sm font-semibold text-white">{board.name}</p>
            {spec && <p className="text-[11px] text-white/45">{spec.sizeLabel}</p>}
            <CreativeIssueList issues={issues} tone="inverse" className="mt-3 text-white" />
          </div>
        );
      })}
      {!search && onAddStoreArt && (
        <button
          type="button"
          onClick={onAddStoreArt}
          className="w-full rounded-full bg-white/10 px-3 py-2 text-xs font-medium text-white transition-colors hover:bg-white/20"
        >
          Add search result art
        </button>
      )}
      <p className="px-1 text-[11px] leading-relaxed text-white/40">
        Laid out like the device preview in App Store Connect, on each device it offers
      </p>
    </div>
  );
}

/** The name, subtitle and developer the App Store listing shows in one language. */
interface ListingText {
  name?: string;
  subtitle?: string;
  developer?: string;
}

/**
 * A project's listing text as kept on this device: one developer, and a name
 * and subtitle for each language, under its code ('' for the main one).
 */
interface StoredListingText {
  developer?: string;
  languages?: Record<string, { name?: string; subtitle?: string }>;
}

function readListingText(key: string): StoredListingText {
  const field = (from: Record<string, unknown>, name: string) => (typeof from[name] === 'string' ? (from[name] as string) : undefined);
  try {
    const raw = window.localStorage.getItem(key);
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    if (!parsed || typeof parsed !== 'object') return {};
    const stored = parsed as Record<string, unknown>;
    const languages: NonNullable<StoredListingText['languages']> = {};
    if (stored.languages && typeof stored.languages === 'object') {
      for (const [code, value] of Object.entries(stored.languages as Record<string, unknown>)) {
        if (!value || typeof value !== 'object') continue;
        const entry = value as Record<string, unknown>;
        languages[code] = { name: field(entry, 'name'), subtitle: field(entry, 'subtitle') };
      }
    }
    return { developer: field(stored, 'developer'), languages };
  } catch {
    return {};
  }
}

function writeListingText(key: string, text: StoredListingText) {
  try {
    window.localStorage.setItem(key, JSON.stringify(text));
  } catch {
    // Storage full or blocked: the preview still shows what was typed.
  }
}

/** Beside the phone: the words the App Store shows next to the screenshots, which the project does not hold. */
function ListingTextPanel({
  text,
  defaults,
  onChange,
}: {
  text: ListingText;
  defaults: { name: string; developer: string };
  onChange: (text: ListingText) => void;
}) {
  const input =
    'mt-1 w-full rounded-md border border-white/10 bg-white/[0.06] px-2 py-1.5 text-xs text-white placeholder:text-white/30 focus:border-white/30 focus:outline-none';
  return (
    <div className="rounded-xl border border-white/10 bg-white/[0.04] p-4">
      <p className="text-sm font-semibold text-white">Listing text</p>
      <p className="mt-1 text-[11px] leading-relaxed text-white/45">
        Shown in this preview only, so you can see how the name and subtitle fit. Each language keeps its own
      </p>
      <label className="mt-3 block text-[11px] font-medium text-white/60">
        App name
        <input
          className={input}
          value={text.name ?? ''}
          maxLength={30}
          placeholder={defaults.name}
          onChange={(event) => onChange({ ...text, name: event.target.value })}
        />
      </label>
      <label className="mt-2 block text-[11px] font-medium text-white/60">
        Subtitle
        <input
          className={input}
          value={text.subtitle ?? ''}
          maxLength={30}
          placeholder="Up to 30 characters"
          onChange={(event) => onChange({ ...text, subtitle: event.target.value })}
        />
      </label>
      <label className="mt-2 block text-[11px] font-medium text-white/60">
        Developer
        <input
          className={input}
          value={text.developer ?? ''}
          placeholder={defaults.developer}
          onChange={(event) => onChange({ ...text, developer: event.target.value })}
        />
      </label>
    </div>
  );
}

// --- Google Play -------------------------------------------------------------

function PlayProduct({
  artboards,
  appName,
  developerName,
  theme,
  icon,
  drawn,
  observer,
  width,
}: SurfaceProps) {
  return (
    <>
      <div style={{ padding: `0 ${PLAY_PAD}px` }}>
        <div className="flex gap-4">
          <AppIcon
            play
            size={72}
            radius={16}
            initials={icon.initials}
            background={icon.background}
            foreground={icon.foreground}
            board={icon.board}
          />
          <div className="flex min-w-0 flex-1 flex-col justify-center gap-1">
            <span
              style={{ fontSize: '22px', lineHeight: '26px', fontWeight: 500, color: theme.text }}
            >
              {appName}
            </span>
            <span style={{ fontSize: '14px', fontWeight: 500, color: theme.link }}>
              {developerName}
            </span>
            <span style={{ fontSize: '12px', color: theme.subtext }}>Contains ads · In-app purchases</span>
          </div>
        </div>

        <div className="mt-6 flex items-stretch" style={{ height: '46px' }}>
          {[
            { value: '4.6 ★', sub: '12K reviews' },
            { value: '100K+', sub: 'Downloads' },
            { value: '3+', sub: 'Rated for 3+' },
          ].map((cell, i) => (
            <div
              key={cell.sub}
              className="flex flex-1 flex-col items-center justify-center gap-1"
              style={i > 0 ? { borderLeft: `1px solid ${theme.hairline}` } : undefined}
            >
              <span style={{ fontSize: '14px', fontWeight: 500, color: theme.text }}>{cell.value}</span>
              <span style={{ fontSize: '11px', color: theme.subtext }}>{cell.sub}</span>
            </div>
          ))}
        </div>

        <div
          className="mt-5 flex items-center justify-center"
          style={{ height: '40px', borderRadius: '20px', background: theme.accent }}
        >
          <span style={{ fontSize: '15px', fontWeight: 500, color: theme.accentText }}>Install</span>
        </div>
      </div>

      <ShotRow
        artboards={artboards}
        surface="product"
        theme={theme}
        radius={8}
        padding={PLAY_PAD}
        marginTop={24}
        drawn={drawn}
        observer={observer}
        width={width}
      />

      <div style={{ padding: `24px ${PLAY_PAD}px 32px` }}>
        <span style={{ fontSize: '18px', fontWeight: 500, color: theme.text }}>About this app</span>
        <div className="mt-3">
          <SkeletonLines theme={theme} widths={['100%', '92%', '70%']} />
        </div>
        <div className="mt-7" style={{ borderTop: `1px solid ${theme.hairline}`, paddingTop: '18px' }}>
          <span style={{ fontSize: '18px', fontWeight: 500, color: theme.text }}>Data safety</span>
          <div className="mt-3">
            <SkeletonLines theme={theme} widths={['88%', '64%']} />
          </div>
        </div>
      </div>
    </>
  );
}

function PlaySearch({
  artboards,
  appName,
  developerName,
  theme,
  icon,
  drawn,
  observer,
  width,
}: SurfaceProps) {
  return (
    <>
      <div style={{ padding: `0 ${PLAY_PAD}px` }}>
        <div
          className="flex items-center gap-3"
          style={{ height: '48px', borderRadius: '24px', background: theme.chip, padding: '0 16px' }}
        >
          <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true">
            <path d="M15 9H3M3 9l5-5M3 9l5 5" stroke={theme.subtext} strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          <span style={{ fontSize: '16px', color: theme.text }}>{appName}</span>
        </div>

        <div className="mt-5 flex items-center gap-3">
          <AppIcon
            play
            size={56}
            radius={13}
            initials={icon.initials}
            background={icon.background}
            foreground={icon.foreground}
            board={icon.board}
          />
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="truncate" style={{ fontSize: '16px', color: theme.text }}>
              {appName}
            </span>
            <span className="truncate" style={{ fontSize: '13px', color: theme.subtext }}>
              {developerName}
            </span>
            <span style={{ fontSize: '12px', color: theme.subtext }}>4.6 ★ · 24 MB</span>
          </div>
          <div
            className="flex items-center justify-center"
            style={{ height: '32px', padding: '0 18px', borderRadius: '16px', background: theme.accent }}
          >
            <span style={{ fontSize: '14px', fontWeight: 500, color: theme.accentText }}>Install</span>
          </div>
        </div>
      </div>

      <ShotRow
        artboards={artboards.slice(0, 3)}
        surface="search"
        theme={theme}
        radius={8}
        padding={PLAY_PAD}
        marginTop={14}
        drawn={drawn}
        observer={observer}
        width={width}
      />

      <SkeletonResults theme={theme} count={3} iconSize={56} radius={13} padding={PLAY_PAD} />
    </>
  );
}

// --- the row every Play surface shares ---------------------------------------

interface SurfaceProps {
  artboards: ArtboardState[];
  appName: string;
  developerName: string;
  theme: StoreTheme;
  icon: { initials: string; background: React.CSSProperties; foreground: string; board?: ArtboardState | null };
  drawn: DrawnShots;
  observer: IntersectionObserver | null;
  width: number;
}

/** Which shots on screen are drawn. */
interface DrawnShots {
  live: Set<number>;
}

function ShotRow({
  artboards,
  surface,
  theme,
  radius,
  padding,
  marginTop,
  drawn,
  observer,
  width,
}: {
  artboards: ArtboardState[];
  surface: StoreSurface;
  theme: StoreTheme;
  radius: number;
  padding: number;
  marginTop: number;
  drawn: DrawnShots;
  observer: IntersectionObserver | null;
  width: number;
}) {
  return (
    <div
      className="flex overflow-x-auto [&::-webkit-scrollbar]:hidden"
      style={{
        gap: `${SHOT_GAP}px`,
        padding: `0 ${padding}px`,
        marginTop: `${marginTop}px`,
        scrollbarWidth: 'none',
        scrollSnapType: surface === 'product' ? 'x mandatory' : undefined,
        // Without this the snap point sits under the row's own left padding.
        scrollPaddingLeft: `${padding}px`,
      }}
    >
      {artboards.map((board, index) => {
        const box = shotBox(surface, width, board);
        return (
          <Shot
            key={board.id}
            board={board}
            width={box.width}
            height={box.height}
            radius={radius}
            border={theme.shotBorder}
            live={drawn.live.has(index)}
            index={index}
            observer={observer}
          />
        );
      })}
    </div>
  );
}

// --- icon derivation ---------------------------------------------------------

function initialsFrom(name: string): string {
  const words = name.replace(/[^\p{L}\p{N} ]/gu, ' ').split(/\s+/).filter(Boolean);
  if (words.length === 0) return 'A';
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[1][0]).toUpperCase();
}

/** Rough perceived lightness of a hex colour, or null when it is not hex. */
function hexLightness(color: string): number | null {
  const hex = color.trim().replace('#', '');
  const full =
    hex.length === 3
      ? hex.split('').map((c) => c + c).join('')
      : hex.length === 6
        ? hex
        : null;
  if (!full || !/^[0-9a-f]{6}$/i.test(full)) return null;
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255;
}

/**
 * A stand-in app icon built from the first board's own background, so the mock
 * listing reads as the user's app rather than as a generic grey tile. A board
 * that is basically white would make an invisible icon, so that falls back to a
 * neutral slate.
 */
function deriveIcon(board: ArtboardState | undefined, name: string) {
  const initials = initialsFrom(name);
  const fallback = { background: { background: '#3f4a5a' }, foreground: '#ffffff' };
  if (!board) return { initials, ...fallback };

  const { backgroundColor, backgroundImage } = artboardBackground(board);
  const light = hexLightness(backgroundColor);
  if (light !== null && light > 0.9 && backgroundImage === 'none') {
    return { initials, ...fallback };
  }
  return {
    initials,
    background: {
      backgroundColor,
      backgroundImage,
    } as React.CSSProperties,
    foreground: light !== null && light > 0.62 ? '#1f2430' : '#ffffff',
  };
}

// --- the surface itself ------------------------------------------------------

/**
 * How many shots are drawn at once, the ones on screen first. Their 3D
 * devices are drawn once and kept as pictures (Still3DContext), so they
 * hold no WebGL contexts, and any number of them can show.
 */
const MAX_LIVE_SHOTS = 12;
const NO_SHOTS_SEEN: ReadonlySet<number> = new Set();

const WHO_SHOWS: Record<AppStoreDevice, string> = { iphone: 'An iPhone', duo: 'An iPhone Duo', ipad: 'An iPad' };
const COUNT_WORDS = ['no', 'one', 'two', 'three'];

export function StoreListingPreview({
  artboards,
  baseArtboards,
  projectId = null,
  appName,
  developerName = 'Your Company',
  activeLocale = null,
  onAddStoreArt,
}: {
  /** Every artboard, already in the language on screen. */
  artboards: ArtboardState[];
  /** The same artboards as stored, in the main language, which the Every device sets are laid out from. */
  baseArtboards?: ArtboardState[];
  /** The open project, which the listing text is kept under. Null keeps it for this visit only. */
  projectId?: string | null;
  appName: string;
  developerName?: string;
  /** The language on screen, null for the base one. */
  activeLocale?: string | null;
  /** Opens the header and search dialog. Absent hides the invitation. */
  onAddStoreArt?: () => void;
}) {
  const detected = useMemo(() => detectArtboardsFormat(artboards), [artboards]);
  // The carousels are screenshots; the creative art has places of its own.
  const screens = useMemo(() => screenshotBoards(artboards), [artboards]);
  const spill = useMemo(() => computeSpill(artboards), [artboards]);
  const bases = baseArtboards ?? artboards;
  // Whether a board is an app preview is read from the main language, as the
  // publish dialog reads it: a recording that only a translation has goes up
  // as a screenshot.
  const isVideo = useMemo(() => {
    const baseOf = new Map(bases.map((board) => [board.id, board]));
    return (board: ArtboardState) => isStoreVideoBoard(baseOf.get(board.id) ?? board);
  }, [bases]);
  // A video's length as the upload counts it in the language on screen: the
  // length set on the board, else what its layers run to there. A language's
  // own recording can be shorter than the main one.
  const lengthOf = useMemo(() => {
    const baseOf = new Map(bases.map((board) => [board.id, board]));
    return (board: ArtboardState) => {
      const base = baseOf.get(board.id) ?? board;
      return base.previewDurationSeconds ?? artboardTimeline(board).duration;
    };
  }, [bases]);
  // Google Play takes a video as a YouTube link, never an upload, so its row is the other boards in canvas order.
  const playShots = useMemo(() => screens.filter((board) => !isVideo(board)), [screens, isVideo]);

  // The size the publish dialog uploads at unless someone picks another
  // (PublishDialog.tsx): iPhone boards go up at 6.3 inches when the project
  // has none at that size.
  const uploadsAt63 = useMemo(() => {
    const stills = screenshotBoards(bases).filter((board) => !projectHasVideoContent([board]));
    return defaultAppStoreUploadSize(stills.map((board) => board.size), detectArtboardsFormat(stills)) === 'ios';
  }, [bases]);

  // Each board in the App Store set it would go up to, at the size Publish
  // uploads it at. A platform the project has no screenshots of shows the
  // Every device set the project makes for it, the one its export would write.
  const fonts = useFontsVersion(bases);
  const entries = useMemo(() => {
    const listed = (board: ArtboardState, boardSpill: BoardSpill): ListingBoard => {
      const video = isVideo(board);
      return { board, spill: boardSpill, video, ...(video ? { seconds: lengthOf(board) } : {}) };
    };
    /**
     * The project on one device as Publish captures it at that size, by
     * artboard, each with what it shows of its neighbours there. The boards
     * outside the set's layouts are in it too: a landscape screenshot at the
     * device's landscape size.
     */
    const onDevice = (format: DeviceFormat): Map<string, ListingBoard> => {
      const target = deviceSetTarget(format);
      if (!target) return new Map();
      const boards = deviceSetView(bases, artboards, target, false, activeLocale).every;
      const neighbours = computeSpill(boards);
      return new Map(boards.map((board) => [board.id, listed(board, spillFor(neighbours, board.id))]));
    };
    const at63 = uploadsAt63 ? onDevice('ios') : null;
    // The boards the iPhone size applies to, as Publish picks them: the
    // iPad, Watch and iPhone Duo ones keep their own size, and so does a
    // recording at an iPad App Preview size.
    const sizes = screens.map((board) => ({ ...board.size, video: isVideo(board) }));
    const own = listingEntries(
      screens.map(
        (board) =>
          (uploadSizeApplies({ ...board.size, video: isVideo(board) }, 'iphone', sizes) ? at63?.get(board.id) : undefined) ??
          listed(board, spillFor(spill, board.id))
      )
    );
    const makes = projectSetFormats(artboards);
    const standIns = (['iphone', 'ipad'] as const).flatMap((platform) => {
      const format = hasOwnScreenshots(own, platform) ? null : standInSet(platform, makes);
      if (!format) return [];
      // The boards Publish makes into this device's screenshots, a landscape
      // one included, at the size Publish takes them at.
      const converted = onDevice(format);
      const stills = screens
        .filter((board) => !isVideo(board) && uploadSizeApplies({ ...board.size, video: false }, platform, sizes))
        .map((board) => converted.get(board.id))
        .filter((item): item is ListingBoard => !!item);
      return listingEntries(stills).filter((entry) => entry.platform === platform);
    });
    return [...own, ...standIns];
    // `fonts` is in the list so a face that arrives lays the sets out again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [artboards, screens, bases, spill, activeLocale, fonts, isVideo, lengthOf, uploadsAt63]);

  const headerBoard = useMemo(() => boardForPlacement(artboards, 'header'), [artboards]);
  const searchBoard = useMemo(() => boardForPlacement(artboards, 'search'), [artboards]);
  const [store, setStore] = useState<StoreKind>(() =>
    detected === 'android' || detected === 'tablet-7' || detected === 'tablet-10'
      ? 'play'
      : 'appstore'
  );
  const [surface, setSurface] = useState<StoreSurface>('product');
  const [themeKind, setThemeKind] = useState<ThemeKind>('light');
  // App Store Connect's devices. A set of iPad screenshots opens on the iPad,
  // and a listing with nothing for the iPhone on the device that has some.
  const [device, setDevice] = useState<AppStoreDevice>(() =>
    detected === 'ipad-pro-13' || detected === 'ipad-11' ? 'ipad' : firstDevice(entries)
  );
  const [orientation, setOrientation] = useState<Orientation>('portrait');
  const [duoScreen, setDuoScreen] = useState<DuoScreen>('outer');
  const view = useMemo(
    () => ({ device, screen: duoScreen, orientation: canRotate(device) ? orientation : ('portrait' as Orientation) }),
    [device, duoScreen, orientation]
  );
  const viewKey = `${view.device}-${view.screen}-${view.orientation}`;
  const appLayout = useMemo(() => appStoreLayout(view), [view]);
  // What this device shows: one set of screenshots per platform, the videos
  // of one set, and what search leads with (listingMedia.ts).
  const { media, search: searchMedia, closerLook, videoSets } = useMemo(() => listingFor(entries, device), [entries, device]);

  // The name, subtitle and developer are not part of the project, so they are
  // kept on this device under the project's id. App Store Connect has a name
  // and subtitle for each language, so each language keeps its own.
  const textKey = projectId ? `osg.storeListingText.${projectId}` : null;
  const [stored, setStored] = useState<StoredListingText>({});
  useEffect(() => setStored(textKey ? readListingText(textKey) : {}), [textKey]);
  const language = activeLocale ?? '';
  const text: ListingText = { ...stored.languages?.[language], developer: stored.developer };
  const updateText = (next: ListingText) => {
    const updated: StoredListingText = {
      developer: next.developer,
      languages: { ...stored.languages, [language]: { name: next.name, subtitle: next.subtitle } },
    };
    setStored(updated);
    if (textKey) writeListingText(textKey, updated);
  };
  const listing: AppStoreListingText = {
    name: text.name?.trim() ? text.name : appName,
    subtitle: text.subtitle ?? '',
    developer: text.developer?.trim() ? text.developer : developerName,
  };

  const boxRef = useRef<HTMLDivElement>(null);
  const screenRef = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ width: 0, height: 0 });
  const [observer, setObserver] = useState<IntersectionObserver | null>(null);
  // The shots on screen, for the page they were seen on. Shots on two pages
  // share numbers, so a set kept for another page would draw the new page's
  // shots for a frame and then blank them.
  const [seen, setSeen] = useState<{ page: string; shots: Set<number> }>(() => ({ page: '', shots: new Set() }));

  const theme = PLAY_THEMES[themeKind];

  useEffect(() => {
    const node = boxRef.current;
    if (!node) return;
    const ro = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect) setBox({ width: rect.width, height: rect.height });
    });
    ro.observe(node);
    return () => ro.disconnect();
  }, []);

  const deviceSize =
    store === 'appstore'
      ? deviceOuterSize(appLayout)
      : { width: PLAY_PHONE.width + BEZEL * 2, height: PLAY_PHONE.height + BEZEL * 2 };
  const scale =
    box.width > 0 && box.height > 0
      ? Math.min(1, (box.height - 16) / deviceSize.height, (box.width - 16) / deviceSize.width)
      : 0;
  // The phone only renders once the box has been measured, so the observer has
  // to wait for it or it would bind to the viewport instead of the screen.
  const phoneMounted = scale > 0;

  // Which shots are on screen. The row scrolls horizontally and the page
  // scrolls vertically, so this watches the screen as the root and lets
  // whatever is off to the right stay a flat background until it arrives.
  const pageKey = `${store}-${surface}-${viewKey}`;
  useEffect(() => {
    if (!phoneMounted) return;
    const io = new IntersectionObserver(
      (entries) => {
        setSeen((prev) => {
          const next = new Set(prev.page === pageKey ? prev.shots : []);
          let changed = prev.page !== pageKey;
          for (const entry of entries) {
            const raw = (entry.target as HTMLElement).dataset.shotIndex;
            if (raw === undefined) continue;
            const index = Number(raw);
            if (entry.isIntersecting) {
              if (!next.has(index)) {
                next.add(index);
                changed = true;
              }
            } else if (next.delete(index)) {
              changed = true;
            }
          }
          return changed ? { page: pageKey, shots: next } : prev;
        });
      },
      { root: screenRef.current, rootMargin: '200px' }
    );
    setObserver(io);
    return () => io.disconnect();
    // Rebound when the store, surface or device changes: the rows are new
    // nodes each time, and the screen may be too.
  }, [pageKey, phoneMounted]);
  const visible = seen.page === pageKey ? seen.shots : NO_SHOTS_SEEN;

  const showsHeader = store === 'appstore' && surface === 'product' && !!headerBoard;
  const showsSearchArt = store === 'appstore' && surface === 'search' && !!searchBoard;

  // Every shot on the page shown, in reading order: the App Store's numbered
  // across its platforms with "A Closer Look" below them, Play's by place in its row.
  const ordered = useMemo<Pick<ListingShot, 'index'>[]>(
    () =>
      store === 'appstore'
        ? surface === 'search'
          ? MEDIA_PLATFORMS.flatMap((platform) => searchMedia[platform])
          : [...MEDIA_PLATFORMS.flatMap((platform) => media[platform]), ...closerLook]
        : playShots.map((_, index) => ({ index })),
    [store, surface, media, searchMedia, closerLook, playShots]
  );

  // Reading order, so a shot left undrawn is always at the far end of the
  // row rather than a different one on every scroll.
  const drawn = useMemo<DrawnShots>(() => {
    const live = new Set<number>();
    for (const shot of ordered) {
      if (!visible.has(shot.index)) continue;
      if (live.size >= MAX_LIVE_SHOTS) break;
      live.add(shot.index);
    }
    return { live };
  }, [ordered, visible]);

  // The project's own icon when it has one (src/lib/appIcon/), else initials on the screenshots' colours.
  const iconBoard = useMemo(() => projectIconBoard(artboards) ?? null, [artboards]);
  const icon = useMemo(() => ({ ...deriveIcon(screens[0], appName), board: iconBoard }), [screens, appName, iconBoard]);

  const surfaceProps: SurfaceProps = {
    artboards: playShots,
    appName,
    developerName,
    theme,
    icon,
    drawn,
    observer,
    width: PLAY_PHONE.width,
  };

  const renderShot = (shot: ListingShot, box: ShotBox) => (
    <Shot
      board={shot.board}
      video={shot.video}
      spill={shot.spill}
      width={box.width}
      height={box.height}
      radius={box.radius}
      turned={box.turned}
      live={drawn.live.has(shot.index)}
      index={shot.index}
      observer={observer}
    />
  );

  // How many screenshots the search art stands in for on this device.
  const artSlots = useMemo(() => {
    const platform = shelfPlatform(device, { ipad: media.ipad.length > 0 });
    return searchSlots(device, searchMedia[platform].map((shot) => shot.size)) || (device === 'ipad' ? 2 : 3);
  }, [media, searchMedia, device]);

  // Where the store's copy differs from the canvas, said under the phone.
  const notes = useMemo(() => {
    if (store !== 'appstore') return [];
    const platform = shelfPlatform(device, { ipad: media.ipad.length > 0 });
    const shown = surface === 'search' ? (searchBoard ? [] : searchMedia[platform]) : media[platform];
    const list: string[] = [];
    if (uploadsAt63 && shown.some((shot) => !shot.video && shot.set === 'APP_IPHONE_61')) {
      list.push("The screenshots are shown at 6.3 inches, the size they're uploaded at.");
    }
    const videoSet = videoSets[platform];
    if (surface === 'search' && !searchBoard && videoSet && !shown.some((shot) => shot.video)) {
      // The Duo looks in its own set first, so screenshots of another size
      // would not bring an iPhone video back there.
      const size = videoSet === DUO_SET ? 'iPhone Duo' : setSizeName(videoSet);
      list.push(
        shown.some((shot) => shot.set === DUO_SET)
          ? "On the iPhone Duo, search leads with a video only when it's made on an iPhone Duo artboard."
          : size
            ? `Search leads with the video only when there are ${size} screenshots too.`
            : 'Search leads with the video only when there are screenshots of its size too.'
      );
    }
    // A recording on an iPhone Duo artboard goes up in the Duo's own set, which no other iPhone looks in.
    const duoOnly = device === 'iphone' ? entries.find((entry) => entry.video && entry.set === DUO_SET) : undefined;
    if (duoOnly) list.push(`"${duoOnly.board.name}" goes up in the iPhone Duo set, so only the iPhone Duo shows it.`);
    // Publish leaves out a video Apple would turn down for its length, so the listing does too.
    const offLength = screens.find((board) => isVideo(board) && !previewLengthFits(lengthOf(board)));
    if (offLength) {
      list.push(
        `"${offLength.name}" runs ${Math.round(lengthOf(offLength))} seconds, so it's left out. Apple takes App Previews between 15 and 30 seconds.`
      );
    }
    const videos = surface === 'product' ? [...shown, ...closerLook] : shown;
    const cut = videos.find((shot) => shot.video && videoLeavesOut(shot.board, shot.size));
    if (cut) {
      const left = videoLeavesOut(cut.board, cut.size);
      list.push(
        left === 'sides'
          ? `"${cut.board.name}" is wider than an App Store video, so the video cuts off its sides.`
          : left === 'top and bottom'
            ? `"${cut.board.name}" is taller than an App Store video, so the video cuts off its top and bottom.`
            : `Text on "${cut.board.name}" goes past the edges of the App Store video and gets cut off. Move it toward the middle.`
      );
    }
    return list;
  }, [store, surface, device, entries, media, searchMedia, closerLook, searchBoard, uploadsAt63, videoSets, screens, isVideo, lengthOf]);

  const label =
    store === 'play'
      ? `${PLAY_PHONE.label}, ${PLAY_PHONE.width} × ${PLAY_PHONE.height}pt`
      : `${device === 'duo' ? `iPhone Duo, ${duoScreen} screen` : device === 'ipad' ? 'iPad' : 'iPhone'}, ${appLayout.width} × ${appLayout.height}pt`;
  const hint =
    store === 'play'
      ? surface === 'search'
        ? 'Search results are where small text disappears first.'
        : 'Scroll the phone. The row swipes sideways.'
      : showsHeader
        ? `${WHO_SHOWS[device]} shows this much of the header. Keep text in the safe area, which every device shows.`
        : showsSearchArt
          ? `Your search art takes the place of ${COUNT_WORDS[artSlots] ?? artSlots} ${artSlots === 1 ? 'screenshot' : 'screenshots'} here.`
          : surface === 'search'
            ? 'Search results are where small text disappears first.'
            : 'Scroll the screen. The screenshots swipe sideways.';

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      {/* Controls */}
      <div className="flex flex-wrap items-center justify-center gap-2 px-4 pb-3">
        <Segmented
          options={[
            { value: 'appstore', label: 'App Store' },
            { value: 'play', label: 'Google Play' },
          ]}
          value={store}
          onChange={(v) => setStore(v as StoreKind)}
        />
        <Segmented
          options={[
            { value: 'product', label: 'Listing' },
            { value: 'search', label: 'Search results' },
          ]}
          value={surface}
          onChange={(v) => setSurface(v as StoreSurface)}
        />
        <Segmented
          options={[
            { value: 'light', label: 'Light' },
            { value: 'dark', label: 'Dark' },
          ]}
          value={themeKind}
          onChange={(v) => setThemeKind(v as ThemeKind)}
        />
        {store === 'appstore' && (
          <>
            <Segmented
              options={APP_STORE_DEVICES.map((option) => ({ value: option.id, label: option.label }))}
              value={device}
              onChange={(v) => setDevice(v as AppStoreDevice)}
            />
            {device === 'duo' && (
              <Segmented
                options={[
                  { value: 'outer', label: 'Outer screen' },
                  { value: 'inner', label: 'Inner screen' },
                ]}
                value={duoScreen}
                onChange={(v) => setDuoScreen(v as DuoScreen)}
              />
            )}
            {canRotate(device) && (
              <Segmented
                options={[
                  { value: 'portrait', label: 'Portrait' },
                  { value: 'landscape', label: 'Landscape' },
                ]}
                value={orientation}
                onChange={(v) => setOrientation(v as Orientation)}
              />
            )}
          </>
        )}
      </div>

      <div className="flex min-h-0 flex-1 overflow-hidden">
      <div ref={boxRef} className="flex flex-1 items-center justify-center overflow-hidden px-4">
        {scale > 0 && store === 'appstore' && (
          <div
            style={{
              width: `${deviceSize.width}px`,
              height: `${deviceSize.height}px`,
              transform: `scale(${scale})`,
              transformOrigin: 'center center',
              flexShrink: 0,
            }}
          >
            <SpillContext.Provider value={spill}>
              <Still3DContext.Provider value>
                <AppStorePreview
                  view={view}
                  page={surface}
                  theme={themeKind}
                  listing={listing}
                  icon={iconBoard}
                  header={headerBoard}
                  search={searchBoard}
                  media={media}
                  searchMedia={searchMedia}
                  closerLook={closerLook}
                  renderShot={renderShot}
                  screenRef={screenRef}
                  zoom={scale}
                />
              </Still3DContext.Provider>
            </SpillContext.Provider>
          </div>
        )}
        {scale > 0 && store === 'play' && (
          <div
            style={{
              width: `${deviceSize.width}px`,
              height: `${deviceSize.height}px`,
              transform: `scale(${scale})`,
              transformOrigin: 'center center',
              borderRadius: `${PLAY_PHONE.radius + BEZEL}px`,
              padding: `${BEZEL}px`,
              background: '#0b0b0d',
              boxShadow: '0 0 0 1px rgba(255,255,255,0.14), 0 30px 60px rgba(0,0,0,0.55)',
              flexShrink: 0,
            }}
          >
            <div
              ref={screenRef}
              className="relative overflow-y-auto overscroll-contain [&::-webkit-scrollbar]:hidden"
              style={{
                width: `${PLAY_PHONE.width}px`,
                height: `${PLAY_PHONE.height}px`,
                borderRadius: `${PLAY_PHONE.radius}px`,
                background: theme.page,
                color: theme.text,
                fontFamily: PLAY_FONT,
                scrollbarWidth: 'none',
              }}
            >
              <StatusBar theme={theme} />
              <SpillContext.Provider value={spill}>
                <Still3DContext.Provider value>
                  {surface === 'product' && <PlayProduct {...surfaceProps} />}
                  {surface === 'search' && <PlaySearch {...surfaceProps} />}
                </Still3DContext.Provider>
              </SpillContext.Provider>
            </div>
          </div>
        )}
      </div>
      {store === 'appstore' && (
        <aside className="hidden w-72 shrink-0 space-y-3 overflow-y-auto py-2 pr-6 lg:block" aria-label="App Store header and search">
          <ListingTextPanel text={text} defaults={{ name: appName, developer: developerName }} onChange={updateText} />
          <StoreArtPanel header={headerBoard} search={searchBoard} locale={activeLocale} onAddStoreArt={onAddStoreArt} />
        </aside>
      )}
      </div>

      <div className="flex flex-col items-center gap-0.5 px-4 pb-4 pt-3 text-center">
        <span className="text-xs text-white/60">
          {label}
          {scale > 0 && scale < 0.999 ? `, shown at ${Math.round(scale * 100)}%` : ''}
          {'. '}
          {hint}
        </span>
        {notes.length > 0 && (
          <span className="text-xs text-amber-400" data-listing-notes>
            {notes.join(' ')}
          </span>
        )}
        {store === 'appstore' && !headerBoard && !searchBoard && onAddStoreArt && (
          // The side panel is hidden on narrow windows, and this is its way in.
          <button
            type="button"
            onClick={onAddStoreArt}
            className="mt-1 text-xs font-medium text-white underline underline-offset-2 lg:hidden"
          >
            Add App Store header and search art
          </button>
        )}
        <span className="text-[11px] text-white/35">
          {store === 'play'
            ? 'Ratings, downloads and chart position are placeholders.'
            : 'Ratings, age rating and the text under the screenshots are placeholders.'}
        </span>
      </div>
    </div>
  );
}

function Segmented({
  options,
  value,
  onChange,
}: {
  options: { value: string; label: string }[];
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <div className="flex rounded-full bg-white/10 p-0.5">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={option.value === value}
          onClick={() => onChange(option.value)}
          className={cn(
            'rounded-full px-3 py-1 text-xs font-medium transition-colors',
            option.value === value
              ? 'bg-white text-black'
              : 'text-white/70 hover:bg-white/10 hover:text-white'
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
